import { readdirSync, readFileSync } from 'node:fs';
import postcss from 'postcss';
import stylelint from 'stylelint';
import ts from 'typescript';
import config from '../../stylelint.config.mjs';

export const imeFile = 'src/app/useImeSafeFocus.ts';
export const imeNames = ['--android-inset-top', '--android-inset-bottom', '--ime-inset', '--visible-height', '--visible-top'];
export const settings = 'src/features/settings/';
export const deck = 'src/features/flashcards/';
const strictRule = 'scale-unlimited/declaration-strict-value';
const compact = value => value.trim().replace(/\s+/g, ' ');
const testHelpers = new Set(['src/app/appSmokeFixture.ts', 'src/styles/testCss.ts']);

export function productFile(file) {
  return /\.(css|tsx?)$/i.test(file) && !testHelpers.has(file) &&
    !/(?:^|\/)(?:__)?(?:tests?|specs?|fixtures?)(?:__)?\/|\.(?:test|spec|fixture)\./i.test(file);
}

export function readSources(dir = 'src', files = new Map()) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const file = `${dir}/${entry.name}`;
    if (entry.isDirectory()) readSources(file, files);
    else if (entry.isFile() && productFile(file)) files.set(file, readFileSync(file, 'utf8').replaceAll('\r\n', '\n'));
  }
  return files;
}

// Dấu phân cách chỉ có hiệu lực ngoài selector, hàm, chuỗi và ký tự escape.
export function splitTopLevel(text, separator) {
  const items = [], stack = [];
  let from = 0, quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (quote) { if (quote === c) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '[' || c === '(') stack.push(c === '[' ? ']' : ')');
    else if (c === ']' || c === ')') {
      if (stack.pop() !== c) return [];
    } else if (!stack.length && c === separator) {
      items.push(text.slice(from, i));
      from = i + 1;
    }
  }
  return stack.length || quote ? [] : [...items, text.slice(from)];
}

function cssContext(node) {
  const parts = [];
  for (let p = node.parent; p && p.type !== 'root'; p = p.parent) {
    parts.unshift(compact(p.type === 'rule' ? p.selector : `@${p.name} ${p.params}`));
  }
  return parts.join(' > ');
}

function cssScope(node) {
  const conditions = [], selectors = [];
  for (let p = node.parent; p && p.type !== 'root'; p = p.parent) {
    if (p.type === 'rule') selectors.unshift(compact(p.selector));
    else {
      const name = p.name.toLowerCase();
      if (['media', 'supports', 'container', 'scope', 'starting-style'].includes(name)) {
        conditions.unshift(`@${name} ${compact(p.params)}`);
      }
    }
  }
  const selector = selectors.reduce((acc, sel) => {
    if (!acc) return sel;
    const parents = splitTopLevel(acc, ',').map(s => s.trim()).filter(Boolean);
    const kids = splitTopLevel(sel, ',').map(s => s.trim()).filter(Boolean);
    return parents.flatMap(p => kids.map(k => k.includes('&') ? k.replaceAll('&', p) : `${p} ${k}`)).join(', ');
  }, '');
  return { conditions, selector };
}

async function css(file, code, out) {
  const root = postcss.parse(code, { from: file });
  const declarations = new Map();
  root.walkDecls(d => {
    const prop = d.prop.startsWith('--') ? d.prop : d.prop.toLowerCase();
    const site = { file, line: d.source.start.line, context: cssContext(d), scope: cssScope(d), prop, value: compact(d.value), kind: 'css' };
    out.decls.push(site);
    declarations.set(`${site.line}:${d.source.start.column}`, site);
    out.text.push(site);
  });
  root.walkAtRules(rule => {
    const rawName = rule.name;
    const prop = '@' + rawName.toLowerCase();
    const rawParams = rule.params;
    const site = { file, line: rule.source.start.line, context: cssContext(rule), prop, value: compact(rawParams), kind: 'css' };
    if (prop === '@media' || prop === '@container') {
      const selectors = (rule.nodes ?? []).filter(n => n.type === 'rule').map(n => compact(n.selector));
      const ancestors = [];
      for (let p = rule.parent; p && p.type !== 'root'; p = p.parent) {
        if (p.type === 'atrule') {
          const pLower = p.name.toLowerCase();
          if (pLower === 'media' || pLower === 'container') {
            ancestors.push({ prop: '@' + pLower, rawName: p.name, rawParams: p.params });
          }
        }
      }
      out.widths.push({
        ...site,
        rawName,
        rawParams,
        context: site.context + ' ' + selectors.sort().join('|'),
        ...(ancestors.length ? { ancestorWidths: ancestors } : {}),
      });
    }
    if (prop === '@import') {
      const mediaPart = rawParams.replace(/^(?:url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)|"[^"]*"|'[^']*')\s*/i, '');
      if (/(?<![\w-])(?:min-|max-)?(?:width|inline-size)(?![\w-])/i.test(mediaPart)) {
        out.widths.push({
          ...site,
          prop: '@media',
          rawName,
          rawParams: mediaPart,
          value: compact(mediaPart),
        });
      }
    }
    if (prop === '@apply' || prop === '@source' || prop === '@utility') out.classes.push(site);
    out.text.push(site);
  });

  // Truyền đúng nội dung đã đo. Không cho chú thích stylelint-disable che lỗi mới.
  const { results: [result] } = await stylelint.lint({ code, config, ignoreDisables: true });
  if (result.invalidOptionWarnings.length || result.parseErrors.length) throw Error(`Stylelint lỗi tại ${file}`);
  for (const warning of result.warnings) {
    const site = declarations.get(`${warning.line}:${warning.column}`);
    if (warning.rule !== strictRule || !site) throw Error(`${file}:${warning.line} ${warning.text}`);
    out.lint.push(site);
  }
}

function signedNumber(n) {
  if (!n) return;
  if (ts.isNumericLiteral(n)) return n.text;
  if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) return signedNumber(n.expression);
  if (ts.isPrefixUnaryExpression(n) && (n.operator === ts.SyntaxKind.MinusToken || n.operator === ts.SyntaxKind.PlusToken)) {
    const inner = signedNumber(n.operand);
    if (inner == null) return;
    if (Number(inner) === 0) return '0';
    if (n.operator === ts.SyntaxKind.PlusToken) return inner;
    return inner.startsWith('-') ? inner.slice(1) : '-' + inner;
  }
}

function literal(n) {
  if (!n) return;
  if (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n)) return n.text;
  if (ts.isPrefixUnaryExpression(n)) return signedNumber(n);
  if (ts.isJsxExpression(n)) return literal(n.expression);
  if (ts.isComputedPropertyName(n)) return literal(n.expression);
  if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) return literal(n.expression);
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = literal(n.left), b = literal(n.right);
    if (a != null && b != null) return a + b;
  }
}

const nameOf = n => n && (ts.isIdentifier(n) ? n.text : literal(n));
const jsxOpen = n => ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n);
const attr = (n, name) => n.attributes.properties.find(p => ts.isJsxAttribute(p) && p.name.text === name)?.initializer;
const codeOf = n => n ? compact(n.getText()) : '';

// Phân biệt chuỗi CSS, class và nội dung hiển thị trước khi tách utility.
function stringRole(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isJsxAttribute(p)) {
      if (/^(?:class|className)$/.test(p.name.text)) return 'class';
      if (/^(?:title|alt|placeholder|aria-label|data-testid)$/.test(p.name.text)) return 'text';
      return 'value';
    }
    if (ts.isCallExpression(p)) {
      const method = nameOf(p.expression.name ?? p.expression);
      if (/^(?:querySelector(?:All)?|closest|matches|getElementById)$/.test(method)) return 'text';
      if (/^(?:clsx|classNames|cn|twMerge)$/.test(method)) return 'class';
    }
    if (ts.isVariableDeclaration(p) || ts.isPropertyAssignment(p)) {
      const key = nameOf(p.name);
      if (/selector$/i.test(key)) return 'text';
      if (/(?:title|message|note|description|tooltip|prose|hint|label)$/i.test(key)) return 'value';
      if (/^(?:cls|.*class(?:es|name|names)?)$/i.test(key)) return 'class';
    }
    if (ts.isStatement(p)) break;
  }
  return 'unknown';
}

function context(node) {
  // Không lấy số dòng, thứ tự import hay vị trí anh em làm định danh.
  const parts = [];
  let child;
  for (let p = node; p; child = p, p = p.parent) {
    if (jsxOpen(p) || ts.isJsxElement(p)) {
      const el = ts.isJsxElement(p) ? p.openingElement : p;
      if (!parts.includes(el)) parts.unshift(el);
    } else if ((ts.isFunctionLike(p) || ts.isVariableDeclaration(p) || ts.isClassDeclaration(p)) && p.name) {
      parts.unshift(codeOf(p.name));
    } else if (ts.isPropertyAssignment(p)) parts.unshift(codeOf(p.name));
    else if (ts.isConditionalExpression(p)) parts.unshift(codeOf(p.condition) + (p.whenTrue === child ? '?' : ':'));
    else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
      parts.unshift(codeOf(p.left));
    }
  }
  return parts.map(p => {
    if (typeof p === 'string') return p;
    const key = [];
    for (const name of ['data-testid', 'id', 'key', 'name', 'role', 'type', 'onClick', 'value', 'aria-label']) {
      const value = attr(p, name);
      if (value) key.push(name + '=' + (literal(value) ?? codeOf(value)));
    }
    if (!key.length && ts.isJsxElement(p.parent) && p === parts.findLast(jsxOpen)) {
      const labels = p.parent.children.filter(c => ts.isJsxText(c) || (ts.isJsxExpression(c) &&
        c.expression && (ts.isIdentifier(c.expression) || ts.isPropertyAccessExpression(c.expression))));
      key.push(...labels.map(codeOf).filter(Boolean));
    }
    // Đổi riêng chiều cao sang min-h-touch vẫn ở cùng vị trí.
    const cls = (literal(attr(p, 'className')) ?? '').replace(/\bmin-h-(?:12|touch|\[48px\])(?=\s|$)/g, '');
    return [codeOf(p.tagName), ...key, ...compact(cls).split(' ').sort()].join(' ').trim();
  }).join(' > ');
}

function typescript(file, code, out) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  if (source.parseDiagnostics.length) throw Error(`Lỗi cú pháp trong ${file}`);
  const at = (n, prop, value) => ({
    file, line: source.getLineAndCharacterOfPosition(n.getStart()).line + 1,
    context: context(n), kind: 'inline', prop, value,
  });
  function declaration(n, name, expr) {
    if (!name || !expr) return;
    const prop = name.startsWith('--') ? name : name.includes('-') ? name.toLowerCase()
      : name.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
    if (!/^(?:--|z-index$|(?:[a-z-]+-)?color$|border(?:-[a-z-]+)?-radius$|font-size$|min-height$|transition|animation|(?:margin|padding|gap|row-gap|column-gap))/.test(prop)) return;
    const value = literal(expr);
    if (value == null && prop !== 'z-index') return;
    out.decls.push(at(n, prop, value ?? codeOf(expr)));
  }
  function visit(n) {
    if (ts.isJsxAttribute(n) && /^z-?index$/i.test(n.name.text)) declaration(n, 'zIndex', n.initializer);
    if (ts.isJsxAttribute(n) && n.name.text === 'style' && n.initializer) {
      const obj = ts.isJsxExpression(n.initializer) && n.initializer.expression;
      const direct = obj && ts.isObjectLiteralExpression(obj);
      out.styles.push(at(n, direct ? 'style' : 'style-expression', codeOf(n.initializer)));
    }
    if (ts.isPropertyAssignment(n)) declaration(n, nameOf(n.name), n.initializer);
    if (ts.isShorthandPropertyAssignment(n) && n.name.text === 'zIndex') declaration(n, 'zIndex', n.name);
    if (ts.isBinaryExpression(n) && ts.isAssignmentOperator(n.operatorToken.kind)) {
      const lhs = n.left;
      if (ts.isPropertyAccessExpression(lhs)) declaration(n, lhs.name.text, n.right);
      if (ts.isElementAccessExpression(lhs)) declaration(n, literal(lhs.argumentExpression), n.right);
    }
    if (ts.isCallExpression(n) &&
        ((ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'setProperty') ||
        (ts.isElementAccessExpression(n.expression) && literal(n.expression.argumentExpression) === 'setProperty'))) {
      const [key, expr] = n.arguments;
      const prop = literal(key);
      if (prop?.startsWith('--')) {
        if (file === imeFile && hasRootBinding(n) && codeOf(n.expression.expression) === 'root.style' &&
            expr && ts.isTemplateExpression(expr) && expr.templateSpans.at(-1).literal.text === 'px') {
          out.runtime.push(at(n, prop, codeOf(expr)));
        }
      } else declaration(n, prop, expr);
    }
    // Quét cả hằng ngoài JSX, gồm bảng màu, canvas và mảng class.
    const concatenation = ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken;
    if (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n) || concatenation) {
      let text = literal(n);
      if (ts.isTemplateExpression(n)) text = n.head.text + n.templateSpans.map(s => '${…}' + s.literal.text).join('');
      if (text != null && /#|var\s*\(|--|z-|rounded|duration-|ease-|min-h-|\[|pdf-tone-zoom-badge|\btext-(?:caption|label|body|reading|title|headline|display)\b|(?:^|[\s:])(?:(?:not-)?(?:(?:min|max)-)?(?:sm|xl|2xl)|not-(?:(?:min|max)-)?(?:md|lg)):|(?:^|[\s:])(?:not-)?@(?:(?:min|max)-)?(?:3xs|2xs|xs|sm|md|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl)(?:\/[\w-]+)?:/i.test(text)) {
        const site = at(n, 'string', text);
        const role = stringRole(n);
        if (role !== 'text') {
          out.text.push(site);
          if (role === 'class' || (role === 'unknown' && !/[.?;,]\s*$/.test(text))) {
            out.classes.push(site);
          }
          for (const match of text.matchAll(/(?:^|[;{])\s*z-index\s*:\s*([^;}]+)/gi)) {
            out.decls.push({ ...site, prop: 'z-index', value: match[1].trim() });
          }
        }
      }
      if (concatenation && text != null) return;
    }
    ts.forEachChild(n, visit);
  }
  visit(source);
}

function hasRootBinding(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (!ts.isBlock(p) && !ts.isSourceFile(p)) continue;
    for (const st of p.statements) {
      if (!ts.isVariableStatement(st)) continue;
      const root = st.declarationList.declarations.find(d => nameOf(d.name) === 'root');
      if (root) return root.pos < node.pos && codeOf(root.initializer) === 'document.documentElement';
    }
  }
  return false;
}

export async function parseSources(files) {
  const out = { files: [...files.keys()], decls: [], text: [], classes: [], lint: [], widths: [], runtime: [], styles: [] };
  for (const [file, code] of files) {
    if (file.endsWith('.css')) await css(file, code, out);
    else typescript(file, code, out);
  }
  return out;
}
