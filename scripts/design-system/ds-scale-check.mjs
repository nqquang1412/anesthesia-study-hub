import postcss from 'postcss';
import parseValue from 'postcss-value-parser';
import ts from 'typescript';
import { isMainEntry } from '../check-tracked-secrets.mjs';
import { parseSources, readSources, splitTopLevel } from './ds-source.mjs';
import { resolveForSite, tokens } from './ds-tokens.mjs';

export const TYPE_ROLES = [
  { name: 'caption', sizeToken: '--type-caption', lhToken: '--type-caption-lh', size: '0.75rem', lh: '1rem', px: 12 },
  { name: 'label', sizeToken: '--type-label', lhToken: '--type-label-lh', size: '0.8125rem', lh: '1.125rem', px: 13 },
  { name: 'body', sizeToken: '--type-body', lhToken: '--type-body-lh', size: '0.9375rem', lh: '1.5rem', px: 15 },
  { name: 'reading', sizeToken: '--type-reading', lhToken: '--type-reading-lh', size: '1rem', lh: '1.625rem', px: 16 },
  { name: 'title', sizeToken: '--type-title', lhToken: '--type-title-lh', size: '1.0625rem', lh: '1.5rem', px: 17 },
  { name: 'subhead', sizeToken: '--type-subhead', lhToken: '--type-subhead-lh', size: '1.25rem', lh: '1.75rem', px: 20 },
  { name: 'headline', sizeToken: '--type-headline', lhToken: '--type-headline-lh', size: '1.375rem', lh: '1.75rem', px: 22 },
  { name: 'display', sizeToken: '--type-display', lhToken: '--type-display-lh', size: '1.75rem', lh: '2.125rem', px: 28 },
  { name: 'hero', sizeToken: '--type-hero', lhToken: '--type-hero-lh', size: 'clamp(2.25rem, 4.6875vw - 0.75rem, 3rem)', lh: '1.14', px: 48 },
];

export const SETTINGS_SURFACES = [
  'src/features/settings/SettingsView.tsx',
  'src/features/settings/SyncAndBackupPanel.tsx',
  'src/features/settings/RestorePreflightDialog.tsx',
  'src/features/settings/BuiltinQBankRow.tsx',
  'src/styles/components/settings.css',
  'src/styles/components/settings-controls.css',
  'src/styles/components/settings-layout.css',
];

export const STUDIO_SURFACES = [
  'src/features/studio/Studio.tsx',
  'src/features/studio/ImageEditor.tsx',
  'src/features/studio/ImageEditorCanvas.tsx',
  'src/features/studio/ImageReview.tsx',
  'src/features/studio/ReviewPicture.tsx',
  'src/features/studio/studio.css',
  'src/features/studio/image.css',
];

export const STUDY_SETUP_SURFACES = [
  'src/features/workbench/StudySetupPanel.tsx',
  'src/features/workbench/studySetup.css',
  'src/styles/components/study-mobile.css',
  'src/styles/components/study-presets.css',
  'src/styles/components/study-setup.css',
];

export const ENFORCED_SURFACES = [
  ...SETTINGS_SURFACES,
  ...STUDIO_SURFACES,
  ...STUDY_SETUP_SURFACES,
];

// Nợ shorthand `font:` toàn kho đã sạch từ RM-17d (0 mục).
export const EXISTING_FONT_SHORTHAND_DEBT = [];

export const VIETNAMESE_DIACRITIC_RE = /[À-ÃÈ-ÊÌ-ÍÒ-ÕÙ-ÚÝà-ãè-êì-íò-õù-úýĂăĐđĨĩŨũƠơƯưẠ-ỹ\u0300-\u0303\u0306\u0309\u031B\u0323]/;

const scalesFile = 'src/styles/tokens/scales.css';
const baseFile = 'src/styles/components/base.css';
const roleByUtility = new Map(TYPE_ROLES.map(r => [`text-${r.name}`, r]));
const typeRoleNames = new Set(TYPE_ROLES.map(r => r.name));
const TYPE_SIZE_ALIASES = new Map([
  ['--control-label', { file: 'src/styles/tokens/primitives.css', value: 'var(--type-label)' }],
  ['--reading-size', { file: 'src/styles/tokens/primitives.css', value: 'var(--type-reading)' }],
  ['--today-heading-lg', { file: 'src/features/dashboard/dashboard.css', value: 'var(--type-hero)' }],
]);
const allowedCssSizeTokens = new Set([
  ...TYPE_ROLES.map(r => r.sizeToken),
  ...TYPE_SIZE_ALIASES.keys(),
]);
const decodeTwValue = raw => raw.replace(/--[\w-]+|\\_|_/g, s => s.startsWith('--') ? s : s === '_' ? ' ' : '_');
function isProtectedTypeToken(prop) {
  if (/^--type-/.test(prop)) return true;
  const m = prop.match(/^--text-([a-z-]+?)(?:--line-height)?$/);
  return Boolean(m && typeRoleNames.has(m[1]));
}
const legacyTwSizePx = new Map([
  ['text-xs', 12],
  ['text-sm', 14],
  ['text-base', 16],
  ['text-lg', 18],
  ['text-xl', 20],
  ['text-2xl', 24],
  ['text-3xl', 30],
  ['text-4xl', 36],
  ['text-5xl', 48],
  ['text-6xl', 60],
  ['text-7xl', 72],
  ['text-8xl', 96],
  ['text-9xl', 128],
]);
const minBodyPx = TYPE_ROLES.find(r => r.name === 'body').px;
const headingCssRe = /(?:^|[\s>+~,(])(?:h[1-6]|\.settings-title|\.settings-section-title)(?=$|[\s.#:[>+~),])/;
const cssWideKeywordRe = /^(?:inherit|initial|unset|revert|revert-layer)$/i;
const fontSizeUnitRe = /^(?:\d*\.)?\d+(?:px|rem|em|pt|pc|in|cm|mm|q|ex|ch|lh|rlh|[sdl]?v(?:w|h|min|max)|cq(?:w|h|i|b|min|max)|%)$/i;
const fontSizeKeywordRe = /^(?:xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)$/i;
const fontPrefixKeywordRe = /^(?:normal|italic|oblique|small-caps|bold|bolder|lighter|ultra-condensed|extra-condensed|condensed|semi-condensed|semi-expanded|expanded|extra-expanded|ultra-expanded)$/i;
const angleRe = /^-?(?:\d*\.)?\d+(?:deg|rad|grad|turn)$/i;

function normCssText(raw) {
  return String(raw ?? '').trim().replace(/\s+/g, ' ');
}

function weightKind(raw) {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === 'bolder') return 'over700';
  if (v === 'bold') return '700';
  if (!/^\d+(?:\.\d+)?$/.test(v)) return null;
  const n = Number.parseFloat(v);
  if (n > 700) return 'over700';
  if (n > 600) return '700';
  return null;
}

function twWeightKind(base) {
  if (base === 'font-bold') return '700';
  if (base === 'font-extrabold' || base === 'font-black') return 'over700';
  const m = base.match(/^font-\[(.+)\]$/);
  if (!m) return null;
  const raw = m[1].trim().replaceAll('_', ' ');
  const hinted = raw.match(/^(?:number|weight):([\s\S]+)$/);
  return weightKind(hinted ? hinted[1] : raw);
}

function parseFontShorthand(raw) {
  const val = String(raw ?? '').trim();
  if (!val || cssWideKeywordRe.test(val)) return null;
  const nodes = parseValue(val).nodes.filter(n => n.type !== 'space' && n.type !== 'comment');
  const slashIdx = nodes.findIndex(n => n.type === 'div' && n.value === '/');
  let prefixNodes = [];
  let sizeNode = null;
  let familyNodes = [];

  if (slashIdx > 0) {
    prefixNodes = nodes.slice(0, slashIdx - 1);
    sizeNode = nodes[slashIdx - 1];
    familyNodes = nodes.slice(slashIdx + 2);
  } else {
    let sizeIdx = -1;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      const text = parseValue.stringify(n);
      if (n.type === 'word' && (fontPrefixKeywordRe.test(text) || /^\d+(?:\.\d+)?$/.test(text) || angleRe.test(text))) {
        continue;
      }
      const isSizeFn = n.type === 'function' && /^(?:var|calc|clamp|min|max)$/i.test(n.value);
      const isSizeWord = n.type === 'word' && (fontSizeUnitRe.test(text) || fontSizeKeywordRe.test(text));
      if ((isSizeWord || isSizeFn) && i < nodes.length - 1) {
        sizeIdx = i;
        break;
      }
    }
    if (sizeIdx >= 0) {
      prefixNodes = nodes.slice(0, sizeIdx);
      sizeNode = nodes[sizeIdx];
      familyNodes = nodes.slice(sizeIdx + 1);
    }
  }

  let weight = null;
  for (const n of prefixNodes) {
    if (n.type !== 'word') continue;
    if (weightKind(n.value)) {
      weight = n.value;
      break;
    }
  }

  return {
    weight,
    size: sizeNode ? parseValue.stringify(sizeNode).trim() : null,
    family: familyNodes.map(n => parseValue.stringify(n)).join(' ').trim(),
  };
}

export function toPx(raw) {
  const match = String(raw ?? '').trim().match(/^(\d*\.?\d+)(px|rem)$/i);
  if (!match) return null;
  const n = Number.parseFloat(match[1]);
  const unit = match[2].toLowerCase();
  const px = unit === 'rem' ? n * 16 : n;
  return Math.round(px * 1000) / 1000;
}

function normSizeKey(raw) {
  const px = toPx(raw);
  return px !== null ? `${px}px` : String(raw).trim().replace(/\s+/g, ' ');
}

function stripVariants(term) {
  const parts = splitTopLevel(term, ':');
  const base = (parts.at(-1) ?? '').replace(/^!|!$/g, '');
  const slash = splitTopLevel(base, '/');
  return (slash[0] ?? base).replace(/^!|!$/g, '');
}

function isCssLengthOrSize(raw) {
  const s = String(raw ?? '').trim();
  return Boolean(s) && (
    toPx(s) !== null ||
    fontSizeUnitRe.test(s) ||
    fontSizeKeywordRe.test(s) ||
    /^(?:clamp|min|max|calc)\(/i.test(s)
  );
}

function parseArbitraryCssProp(base) {
  const decoded = decodeTwValue(base);
  const m = decoded.match(/^\[(--[\w-]+|[a-z-]+):([\s\S]+)\]$/i);
  if (!m) return null;
  const prop = m[1].startsWith('--') ? m[1] : m[1].toLowerCase();
  return { prop, value: m[2].trim() };
}

function parseArbitraryTextSize(base, resolveCssValue) {
  const shorthandLen = base.match(/^text-\(length:(.+)\)$/);
  if (shorthandLen) {
    const inner = shorthandLen[1].trim();
    return inner.startsWith('--') ? `var(${inner})` : inner;
  }
  const shorthandVar = base.match(/^text-\((--[\w-]+(?:,[\s\S]*)?)\)$/);
  if (shorthandVar) {
    const varExpr = `var(${decodeTwValue(shorthandVar[1].trim())})`;
    const resolved = resolveCssValue ? resolveCssValue(varExpr) : [];
    return resolved.some(isCssLengthOrSize) ? varExpr : null;
  }
  const m = base.match(/^text-\[(.+)\]$/);
  if (m) {
    const raw = decodeTwValue(m[1].trim());
    const hinted = raw.match(/^([a-z-]+):([\s\S]+)$/);
    if (hinted) {
      return hinted[1] === 'length' ? hinted[2].trim() : null;
    }
    if (isCssLengthOrSize(raw)) return raw;
    if (/^var\(/i.test(raw)) {
      const resolved = resolveCssValue ? resolveCssValue(raw) : [];
      return resolved.some(isCssLengthOrSize) ? raw : null;
    }
    return null;
  }
  const arbProp = parseArbitraryCssProp(base);
  if (arbProp?.prop === 'font-size') return arbProp.value;
  return null;
}

function staticPropName(name) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  if (ts.isComputedPropertyName(name)) return staticLiteralValue(name.expression);
  return null;
}

function resolveConstExpr(ident, visited = new Set()) {
  if (!ident || !ts.isIdentifier(ident)) return null;
  const name = ident.text;
  if (visited.has(name)) return null;
  for (let p = ident.parent; p; p = p.parent) {
    if (!ts.isBlock(p) && !ts.isSourceFile(p) && !ts.isModuleBlock(p)) continue;
    for (const stmt of p.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      if ((stmt.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.name.text === name && decl.initializer && decl.pos < ident.pos) {
          return decl.initializer;
        }
      }
    }
  }
  return null;
}

function staticLiteralValue(expr, visited = new Set()) {
  if (!expr) return null;
  if (ts.isStringLiteralLike(expr) || ts.isNumericLiteral(expr)) return expr.text;
  if (ts.isNoSubstitutionTemplateLiteral(expr)) return expr.text;
  if (ts.isIdentifier(expr)) {
    const init = resolveConstExpr(expr, visited);
    if (!init) return null;
    const nextVisited = new Set(visited);
    nextVisited.add(expr.text);
    return staticLiteralValue(init, nextVisited);
  }
  if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) {
    return staticLiteralValue(expr.expression, visited);
  }
  if (ts.isPrefixUnaryExpression(expr) && (expr.operator === ts.SyntaxKind.MinusToken || expr.operator === ts.SyntaxKind.PlusToken)) {
    const inner = staticLiteralValue(expr.operand, visited);
    if (inner !== null && /^\d+(?:\.\d+)?$/.test(inner)) {
      return expr.operator === ts.SyntaxKind.MinusToken ? `-${inner}` : inner;
    }
  }
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = staticLiteralValue(expr.left, visited);
    const b = staticLiteralValue(expr.right, visited);
    if (a !== null && b !== null) return a + b;
  }
  return null;
}

function extractClassStrings(node) {
  const out = [];
  function walk(expr, visited = new Set()) {
    if (!expr) return;
    if (ts.isStringLiteralLike(expr)) {
      out.push(expr.text);
      return;
    }
    if (ts.isIdentifier(expr)) {
      const init = resolveConstExpr(expr, visited);
      if (init) {
        const nextVisited = new Set(visited);
        nextVisited.add(expr.text);
        walk(init, nextVisited);
      }
      return;
    }
    if (ts.isTemplateExpression(expr)) {
      out.push(expr.head.text);
      for (const span of expr.templateSpans) {
        walk(span.expression, visited);
        out.push(span.literal.text);
      }
      return;
    }
    if (ts.isJsxExpression(expr)) {
      walk(expr.expression, visited);
      return;
    }
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) {
      walk(expr.expression, visited);
      return;
    }
    if (ts.isConditionalExpression(expr)) {
      walk(expr.whenTrue, visited);
      walk(expr.whenFalse, visited);
      return;
    }
    if (ts.isBinaryExpression(expr)) {
      walk(expr.left, visited);
      walk(expr.right, visited);
      return;
    }
    if (ts.isArrayLiteralExpression(expr)) {
      for (const el of expr.elements) walk(el, visited);
      return;
    }
    if (ts.isCallExpression(expr)) {
      for (const arg of expr.arguments) walk(arg, visited);
    }
  }
  walk(node);
  return out;
}

function classTokensOf(opening) {
  const attr = opening.attributes.properties.find(
    p => ts.isJsxAttribute(p) && p.name.text === 'className',
  );
  if (!attr?.initializer) return [];
  return extractClassStrings(attr.initializer)
    .flatMap(str => str.split(/\s+/))
    .filter(Boolean);
}

function hasMonoOptOut(opening) {
  const rawTokens = classTokensOf(opening);
  return rawTokens.some(t => t === 'num' || t === 'font-sans' || t === 'font-serif');
}

function collectStaticRenderedText(node) {
  const parts = [];
  function collectValueText(expr, env, visited = new Set()) {
    const local = [];
    function gather(e) {
      if (!e) return;
      if (ts.isStringLiteralLike(e)) { local.push(e.text); return; }
      if (ts.isIdentifier(e)) {
        if (env.has(e.text)) { local.push(env.get(e.text)); return; }
        const init = resolveConstExpr(e, visited);
        if (init) {
          const nextVisited = new Set(visited);
          nextVisited.add(e.text);
          local.push(collectValueText(init, env, nextVisited));
        }
        return;
      }
      if (ts.isTemplateExpression(e)) {
        local.push(e.head.text);
        for (const span of e.templateSpans) {
          gather(span.expression);
          local.push(span.literal.text);
        }
        return;
      }
      if (ts.isArrayLiteralExpression(e)) {
        for (const el of e.elements) gather(el);
        return;
      }
      if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e)) {
        gather(e.expression);
        return;
      }
      if (ts.isCallExpression(e) && ts.isPropertyAccessExpression(e.expression) &&
          ['filter', 'slice', 'concat'].includes(e.expression.name.text)) {
        gather(e.expression.expression);
      }
    }
    gather(expr);
    return local.filter(Boolean).join(' ');
  }
  function walkChildren(children, env) {
    for (const child of children) {
      if (ts.isJsxText(child)) {
        const text = child.getText().trim();
        if (text) parts.push(text);
        continue;
      }
      if (ts.isJsxElement(child)) {
        if (hasMonoOptOut(child.openingElement)) continue;
        walkChildren(child.children, env);
        continue;
      }
      if (ts.isJsxFragment(child)) {
        walkChildren(child.children, env);
        continue;
      }
      if (ts.isJsxExpression(child) && child.expression) {
        walkExpr(child.expression, env);
      }
    }
  }
  function walkFnBody(fn, env) {
    if (ts.isBlock(fn.body)) {
      const walkStmt = (stmt) => {
        if (!stmt) return;
        if (ts.isReturnStatement(stmt)) {
          walkExpr(stmt.expression, env);
          return;
        }
        if (ts.isBlock(stmt)) {
          for (const s of stmt.statements) walkStmt(s);
          return;
        }
        if (ts.isIfStatement(stmt)) {
          walkStmt(stmt.thenStatement);
          walkStmt(stmt.elseStatement);
          return;
        }
        if (ts.isVariableStatement(stmt)) {
          for (const decl of stmt.declarationList.declarations) {
            if (decl.initializer && (ts.isJsxElement(decl.initializer) || ts.isJsxFragment(decl.initializer))) {
              walkExpr(decl.initializer, env);
            }
          }
        }
      };
      walkStmt(fn.body);
    } else {
      walkExpr(fn.body, env);
    }
  }
  function walkExpr(expr, env) {
    if (!expr) return;
    if (ts.isStringLiteralLike(expr)) {
      parts.push(expr.text);
      return;
    }
    if (ts.isIdentifier(expr)) {
      if (env.has(expr.text)) parts.push(env.get(expr.text));
      return;
    }
    if (ts.isTemplateExpression(expr)) {
      parts.push(expr.head.text);
      for (const span of expr.templateSpans) {
        walkExpr(span.expression, env);
        parts.push(span.literal.text);
      }
      return;
    }
    if (ts.isJsxElement(expr)) {
      if (!hasMonoOptOut(expr.openingElement)) {
        walkChildren(expr.children, env);
      }
      return;
    }
    if (ts.isJsxFragment(expr)) {
      walkChildren(expr.children, env);
      return;
    }
    if (ts.isConditionalExpression(expr)) {
      walkExpr(expr.whenTrue, env);
      walkExpr(expr.whenFalse, env);
      return;
    }
    if (ts.isBinaryExpression(expr)) {
      if (expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        walkExpr(expr.right, env);
      } else {
        walkExpr(expr.left, env);
        walkExpr(expr.right, env);
      }
      return;
    }
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr) || ts.isNonNullExpression(expr)) {
      walkExpr(expr.expression, env);
      return;
    }
    if (ts.isArrayLiteralExpression(expr)) {
      for (const el of expr.elements) walkExpr(el, env);
      return;
    }
    if (ts.isCallExpression(expr)) {
      if (ts.isPropertyAccessExpression(expr.expression) &&
          (expr.expression.name.text === 'map' || expr.expression.name.text === 'flatMap')) {
        const cb = expr.arguments[0];
        if (cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb))) {
          const nextEnv = new Map(env);
          const firstParam = cb.parameters[0]?.name;
          if (firstParam && ts.isIdentifier(firstParam)) {
            const receiverText = collectValueText(expr.expression.expression, env);
            if (receiverText) nextEnv.set(firstParam.text, receiverText);
            else nextEnv.delete(firstParam.text);
          }
          walkFnBody(cb, nextEnv);
          return;
        }
      }
      for (const arg of expr.arguments) {
        if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) walkFnBody(arg, env);
        else if (ts.isJsxElement(arg) || ts.isJsxFragment(arg)) walkExpr(arg, env);
      }
      return;
    }
    if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
      walkFnBody(expr, env);
    }
  }
  if (ts.isJsxElement(node)) walkChildren(node.children, new Map());
  return parts.join(' ');
}

function checkFoundation(files, issues) {
  const scalesCode = files.get(scalesFile);
  if (!scalesCode) {
    issues.push({ file: scalesFile, line: 1, rule: 'nền thang chữ', value: 'Thiếu src/styles/tokens/scales.css' });
  } else {
    const root = postcss.parse(scalesCode, { from: scalesFile });
    const rootVars = new Map();
    const themeVars = new Map();
    const sourced = new Set();
    root.walkRules(rule => {
      if (rule.parent?.type !== 'root' || rule.selector.trim() !== ':root') return;
      rule.walkDecls(/^--type-/, d => {
        if (rootVars.has(d.prop)) {
          issues.push({
            file: scalesFile,
            line: d.source?.start?.line ?? 1,
            rule: 'ghi đè --type-*',
            value: `Khai báo trùng ${d.prop}: ${d.value.trim()} trong :root`,
          });
        }
        rootVars.set(d.prop, d.value.trim());
      });
    });
    root.walkAtRules('theme', at => {
      if (at.parent?.type !== 'root' || at.params.trim() !== 'inline') return;
      at.walkDecls(/^--text-/, d => {
        if (themeVars.has(d.prop)) {
          issues.push({
            file: scalesFile,
            line: d.source?.start?.line ?? 1,
            rule: 'ghi đè --type-*',
            value: `Khai báo trùng ${d.prop}: ${d.value.trim()} trong @theme inline`,
          });
        }
        themeVars.set(d.prop, d.value.trim());
      });
    });
    root.walkAtRules('source', at => {
      const m = at.params.trim().match(/^inline\(["']([^"']*)["']\)$/);
      if (!m) return;
      for (const token of m[1].split(/\s+/)) if (token) sourced.add(token);
    });
    for (const role of TYPE_ROLES) {
      if (rootVars.get(role.sizeToken) !== role.size) {
        issues.push({ file: scalesFile, line: 1, rule: 'nền thang chữ', value: `${role.sizeToken} phải là ${role.size}` });
      }
      if (rootVars.get(role.lhToken) !== role.lh) {
        issues.push({ file: scalesFile, line: 1, rule: 'nền thang chữ', value: `${role.lhToken} phải là ${role.lh}` });
      }
      if (themeVars.get(`--text-${role.name}`) !== `var(${role.sizeToken})`) {
        issues.push({ file: scalesFile, line: 1, rule: 'nền thang chữ', value: `@theme inline thiếu --text-${role.name}: var(${role.sizeToken})` });
      }
      if (themeVars.get(`--text-${role.name}--line-height`) !== `var(${role.lhToken})`) {
        issues.push({ file: scalesFile, line: 1, rule: 'nền thang chữ', value: `@theme inline thiếu --text-${role.name}--line-height: var(${role.lhToken})` });
      }
      if (!sourced.has(`text-${role.name}`)) {
        issues.push({ file: scalesFile, line: 1, rule: 'nền thang chữ', value: `@source inline thiếu text-${role.name}` });
      }
    }
  }

  const baseCode = files.get(baseFile);
  if (!baseCode) {
    issues.push({ file: baseFile, line: 1, rule: 'tiện ích .num', value: 'Thiếu src/styles/components/base.css' });
  } else {
    const root = postcss.parse(baseCode, { from: baseFile });
    let hasSans = false;
    let hasTabular = false;
    root.walkRules(rule => {
      if (!rule.selectors.some(sel => sel.trim() === '.num')) return;
      rule.walkDecls('font-family', d => {
        if (d.value.trim() === 'var(--font-sans)') hasSans = true;
      });
      rule.walkDecls('font-variant-numeric', d => {
        if (d.value.trim() === 'tabular-nums') hasTabular = true;
      });
    });
    if (!hasSans || !hasTabular) {
      issues.push({
        file: baseFile,
        line: 1,
        rule: 'tiện ích .num',
        value: '.num phải khai báo font-family: var(--font-sans) và font-variant-numeric: tabular-nums',
      });
    }
  }
}

function emptyStats() {
  return {
    fontSizes: new Set(),
    text10: 0,
    text11: 0,
    cssSub12: 0,
    arbitraryTextSize: 0,
    textXs: 0,
    legacyTwText: 0,
    sub13Total: 0,
    sub13NonCaption: 0,
    cssFontLiterals: 0,
    fontShorthand: 0,
    weight700: 0,
    weightOver700: 0,
    cssMono: 0,
    tsxMono: 0,
    monoWithVi: 0,
    inlineStyle: 0,
    headingBelowBody: 0,
  };
}

export async function analyzeTypography(files, {
  enforcedFiles,
  strictAll = enforcedFiles === undefined,
} = {}) {
  const issues = [];
  checkFoundation(files, issues);

  const input = await parseSources(files);
  const tokenData = tokens(input, []);
  const enforcedSet = strictAll ? new Set(files.keys()) : new Set(enforcedFiles ?? ENFORCED_SURFACES);
  const remainingShorthandDebt = strictAll
    ? []
    : EXISTING_FONT_SHORTHAND_DEBT.map(e => `${e.file}\0${normCssText(e.selector)}\0${normCssText(e.value)}`);
  const existingDebt = [];
  const settingsSet = new Set(SETTINGS_SURFACES);
  const studioSet = new Set(STUDIO_SURFACES);
  const setupSet = new Set(STUDY_SETUP_SURFACES);

  const global = emptyStats();
  const scoped = emptyStats();
  const settingsStats = emptyStats();
  const studioStats = emptyStats();
  const setupStats = emptyStats();
  const inlineStyleByFile = new Map();
  const record = (file, fn) => {
    fn(global);
    if (enforcedSet.has(file)) fn(scoped);
    if (settingsSet.has(file)) fn(settingsStats);
    if (studioSet.has(file)) fn(studioStats);
    if (setupSet.has(file)) fn(setupStats);
  };

  function checkCssFontSize(file, line, selector, sizeVal, isEnforced) {
    const site = { file, line, kind: 'css', value: sizeVal, scope: { selector, conditions: [] } };
    const resolvedValues = [...resolveForSite(tokenData.defs, site)];
    const isToken = /^var\(\s*(--[\w-]+)\s*\)$/.exec(sizeVal);
    const tokenName = isToken?.[1] ?? null;

    for (const rv of resolvedValues) {
      const px = toPx(rv);
      record(file, s => {
        s.fontSizes.add(normSizeKey(rv));
        if (px !== null && px < 13) {
          s.sub13Total++;
          if (tokenName !== '--type-caption') s.sub13NonCaption++;
        }
        if (px !== null && px < 12) s.cssSub12++;
      });
    }

    if (!tokenName || !allowedCssSizeTokens.has(tokenName)) {
      if (!tokenName) record(file, s => { s.cssFontLiterals++; });
      if (isEnforced) {
        issues.push({
          file, line, rule: 'cỡ chữ ngoài thang',
          value: `${normCssText(selector)} { font-size: ${sizeVal} } phải dùng var(--type-*)`,
        });
      }
    }

    const firstPx = resolvedValues.map(toPx).find(p => p !== null);
    if (isEnforced && firstPx !== undefined && firstPx < 13 && tokenName !== '--type-caption') {
      issues.push({
        file, line, rule: 'cỡ chữ < 13px',
        value: `${normCssText(selector)} { font-size: ${sizeVal} (${firstPx}px) } < 13px chỉ dùng var(--type-caption)`,
      });
    }

    if (headingCssRe.test(selector) && firstPx !== undefined && firstPx < minBodyPx) {
      record(file, s => { s.headingBelowBody++; });
      if (isEnforced) {
        issues.push({
          file, line, rule: 'tiêu đề nhỏ hơn thân',
          value: `${normCssText(selector)} (${firstPx}px) < ${minBodyPx}px`,
        });
      }
    }
  }

  function checkCssWeight(file, line, selector, prop, rawVal, isEnforced) {
    const kind = weightKind(rawVal);
    if (!kind) return;
    record(file, s => {
      s.weight700++;
      if (kind === 'over700') s.weightOver700++;
    });
    if (kind === 'over700') {
      issues.push({
        file, line, rule: 'độ đậm > 700',
        value: `${normCssText(selector)} { ${prop}: ${rawVal} } phải dùng <= 600`,
      });
    } else if (isEnforced) {
      issues.push({
        file, line, rule: 'độ đậm 700',
        value: `${normCssText(selector)} { ${prop}: ${rawVal} } phải dùng <= 600`,
      });
    }
  }

  function isBaseMonoUtility(file, selector) {
    if (file !== baseFile || !selector) return false;
    const parts = selector.split(',').map(s => s.trim()).filter(Boolean);
    return parts.length > 0 && parts.every(s => s === '.font-mono' || s === '.mono');
  }

  function checkCssMono(file, line, selector, prop, familyVal, isEnforced) {
    if (!/--font-mono|JetBrains Mono/i.test(familyVal)) return;
    if (isBaseMonoUtility(file, selector)) return;
    record(file, s => { s.cssMono++; });
    if (isEnforced) {
      issues.push({
        file, line, rule: 'mono trong CSS',
        value: `${normCssText(selector)} { ${prop}: ${familyVal} } bỏ mono khỏi lớp dùng chữ Việt`,
      });
    }
  }

  const aliasSeen = new Map();

  for (const [file, code] of files) {
    const isEnforced = enforcedSet.has(file);

    if (file.endsWith('.css')) {
      const root = postcss.parse(code, { from: file });
      root.walkDecls(d => {
        if (d.parent?.type === 'atrule' && d.parent.name.toLowerCase() === 'font-face') return;
        const rawProp = d.prop;
        const prop = rawProp.startsWith('--') ? rawProp : rawProp.toLowerCase();
        const val = d.value.trim();
        const line = d.source?.start?.line ?? 1;
        const selector = d.parent?.type === 'rule' ? d.parent.selector.trim() : '';

        if (prop.startsWith('--')) {
          if (isProtectedTypeToken(prop)) {
            const isCanonicalRoot =
              file === scalesFile &&
              prop.startsWith('--type-') &&
              d.parent?.type === 'rule' &&
              d.parent.parent?.type === 'root' &&
              d.parent.selector.trim() === ':root';
            const isCanonicalTheme =
              file === scalesFile &&
              prop.startsWith('--text-') &&
              d.parent?.type === 'atrule' &&
              d.parent.parent?.type === 'root' &&
              d.parent.name.toLowerCase() === 'theme' &&
              d.parent.params.trim() === 'inline';
            if (!isCanonicalRoot && !isCanonicalTheme) {
              issues.push({
                file,
                line,
                rule: 'ghi đè --type-*',
                value: `${normCssText(selector || `@${d.parent?.name ?? ''}`)} { ${prop}: ${val} } không được ghi đè token thang chữ`,
              });
            }
          }
          const aliasMeta = TYPE_SIZE_ALIASES.get(prop);
          if (aliasMeta) {
            if (file !== aliasMeta.file || val !== aliasMeta.value) {
              issues.push({
                file,
                line,
                rule: 'đổi alias thang chữ',
                value: `${prop}: ${val} phải giữ ${aliasMeta.value} tại ${aliasMeta.file}`,
              });
            } else {
              aliasSeen.set(prop, (aliasSeen.get(prop) ?? 0) + 1);
            }
          }
          return;
        }

        if (prop === 'font-size') {
          checkCssFontSize(file, line, selector, val, isEnforced);
        }

        if (prop === 'font-weight') {
          checkCssWeight(file, line, selector, prop, val, isEnforced);
        }

        if (prop === 'font-family') {
          checkCssMono(file, line, selector, prop, val, isEnforced);
        }

        if (prop === 'font') {
          const parsed = parseFontShorthand(val);
          if (!parsed) return;
          record(file, s => { s.fontShorthand++; });
          const normSel = normCssText(selector);
          const normVal = normCssText(val);
          const debtKey = `${file}\0${normSel}\0${normVal}`;
          const debtIdx = isEnforced ? -1 : remainingShorthandDebt.indexOf(debtKey);
          if (debtIdx >= 0) {
            remainingShorthandDebt.splice(debtIdx, 1);
            existingDebt.push({ file, line, rule: 'shorthand font', selector: normSel, value: normVal });
          } else {
            issues.push({
              file, line, rule: 'shorthand font',
              value: `${normSel} { font: ${val} } phải tách font-size/line-height theo var(--type-*)`,
            });
          }
          if (parsed.size) checkCssFontSize(file, line, selector, parsed.size, isEnforced);
          if (parsed.weight) checkCssWeight(file, line, selector, 'font', parsed.weight, isEnforced);
          if (parsed.family) checkCssMono(file, line, selector, 'font', parsed.family, isEnforced);
        }
      });
      root.walkAtRules('apply', at => {
        const line = at.source?.start?.line ?? 1;
        const resolveApplyVal = val => [...resolveForSite(tokenData.defs, { file, line, kind: 'utility', value: val })];
        for (const raw of at.params.trim().split(/\s+/).filter(Boolean)) {
          const base = stripVariants(raw);
          if (legacyTwSizePx.has(base)) {
            const px = legacyTwSizePx.get(base);
            record(file, s => {
              s.fontSizes.add(`${px}px`);
              s.legacyTwText++;
              if (base === 'text-xs') s.textXs++;
              if (px < 13) {
                s.sub13Total++;
                s.sub13NonCaption++;
              }
            });
            if (isEnforced) issues.push({ file, line, rule: 'cỡ chữ cũ Tailwind', value: `@apply ${raw}` });
          }
          const arbSize = parseArbitraryTextSize(base, resolveApplyVal);
          if (arbSize !== null) {
            const resolvedList = resolveApplyVal(arbSize);
            const firstPx = resolvedList.map(toPx).find(p => p !== null) ?? toPx(arbSize);
            record(file, s => {
              for (const rv of resolvedList.length ? resolvedList : [arbSize]) {
                s.fontSizes.add(normSizeKey(rv));
              }
              s.arbitraryTextSize++;
              if (firstPx === 10) s.text10++;
              if (firstPx === 11) s.text11++;
              if (firstPx !== null && firstPx < 13) {
                s.sub13Total++;
                s.sub13NonCaption++;
              }
            });
            if (isEnforced) issues.push({ file, line, rule: 'cỡ chữ tùy ý', value: `@apply ${raw}` });
          }
          const arbProp = parseArbitraryCssProp(base);
          if (arbProp?.prop.startsWith('--')) {
            if (isProtectedTypeToken(arbProp.prop)) {
              issues.push({ file, line, rule: 'ghi đè --type-*', value: `@apply ${raw}` });
            } else if (TYPE_SIZE_ALIASES.has(arbProp.prop)) {
              issues.push({ file, line, rule: 'đổi alias thang chữ', value: `@apply ${raw}` });
            }
            continue;
          }
          if (arbProp?.prop === 'font') {
            const parsed = parseFontShorthand(arbProp.value);
            if (parsed) {
              record(file, s => { s.fontShorthand++; });
              issues.push({ file, line, rule: 'shorthand font', value: `@apply ${raw}` });
            }
          }
          const arbWeight = arbProp?.prop === 'font-weight' ? weightKind(arbProp.value) : null;
          const twWeight = twWeightKind(base) ?? arbWeight;
          if (twWeight) {
            record(file, s => {
              s.weight700++;
              if (twWeight === 'over700') s.weightOver700++;
            });
            if (twWeight === 'over700') {
              issues.push({ file, line, rule: 'độ đậm > 700', value: `@apply ${raw}` });
            } else if (isEnforced) {
              issues.push({ file, line, rule: 'độ đậm 700', value: `@apply ${raw}` });
            }
          }
        }
      });
      continue;
    }

    const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
    const lineOf = n => source.getLineAndCharacterOfPosition(n.getStart()).line + 1;

    function visit(n) {
      if (ts.isCallExpression(n) &&
          ((ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'setProperty') ||
           (ts.isElementAccessExpression(n.expression) && staticLiteralValue(n.expression.argumentExpression) === 'setProperty'))) {
        const key = staticLiteralValue(n.arguments[0]);
        if (key) {
          const line = lineOf(n);
          if (isProtectedTypeToken(key)) {
            issues.push({ file, line, rule: 'ghi đè --type-*', value: `setProperty(${key})` });
          } else if (TYPE_SIZE_ALIASES.has(key)) {
            issues.push({ file, line, rule: 'đổi alias thang chữ', value: `setProperty(${key})` });
          }
        }
      }

      if (ts.isJsxAttribute(n) && n.name.text === 'style' && n.initializer) {
        const expr = ts.isJsxExpression(n.initializer) && n.initializer.expression;
        if (expr && ts.isObjectLiteralExpression(expr)) {
          inlineStyleByFile.set(file, (inlineStyleByFile.get(file) ?? 0) + 1);
          record(file, s => { s.inlineStyle++; });
        }
      }

      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) {
        const opening = ts.isJsxElement(n) ? n.openingElement : n;
        const tag = opening.tagName.getText();
        const isHeading = /^h[1-6]$/.test(tag);
        const line = lineOf(opening);
        const rawTokens = classTokensOf(opening);
        const baseTokens = rawTokens.map(stripVariants);
        const resolveTwVal = val => [...resolveForSite(tokenData.defs, { file, line, kind: 'utility', value: val })];
        let hasInlineMono = false;

        for (let i = 0; i < rawTokens.length; i++) {
          const raw = rawTokens[i];
          const base = baseTokens[i];

          if (roleByUtility.has(base)) {
            const role = roleByUtility.get(base);
            record(file, s => {
              s.fontSizes.add(normSizeKey(role.size));
              if (role.px < 13) s.sub13Total++;
            });
            if (isHeading && role.px < minBodyPx) {
              record(file, s => { s.headingBelowBody++; });
              if (isEnforced) {
                issues.push({ file, line, rule: 'tiêu đề nhỏ hơn thân', value: `<${tag} className="${raw}"> (${role.px}px < ${minBodyPx}px)` });
              }
            }
            continue;
          }

          const arbSize = parseArbitraryTextSize(base, resolveTwVal);
          if (arbSize !== null) {
            const resolvedList = resolveTwVal(arbSize);
            const firstPx = resolvedList.map(toPx).find(p => p !== null) ?? toPx(arbSize);
            record(file, s => {
              for (const rv of resolvedList.length ? resolvedList : [arbSize]) {
                s.fontSizes.add(normSizeKey(rv));
              }
              s.arbitraryTextSize++;
              if (firstPx === 10) s.text10++;
              if (firstPx === 11) s.text11++;
              if (firstPx !== null && firstPx < 13) {
                s.sub13Total++;
                s.sub13NonCaption++;
              }
            });
            if (isEnforced) {
              issues.push({ file, line, rule: 'cỡ chữ tùy ý', value: raw });
            }
            if (isHeading && firstPx !== null && firstPx < minBodyPx) {
              record(file, s => { s.headingBelowBody++; });
              if (isEnforced) {
                issues.push({ file, line, rule: 'tiêu đề nhỏ hơn thân', value: `<${tag} className="${raw}"> (${firstPx}px < ${minBodyPx}px)` });
              }
            }
            continue;
          }

          if (legacyTwSizePx.has(base)) {
            const px = legacyTwSizePx.get(base);
            record(file, s => {
              s.fontSizes.add(`${px}px`);
              s.legacyTwText++;
              if (base === 'text-xs') s.textXs++;
              if (px < 13) {
                s.sub13Total++;
                s.sub13NonCaption++;
              }
            });
            if (isEnforced) {
              issues.push({ file, line, rule: 'cỡ chữ cũ Tailwind', value: raw });
            }
            if (isHeading && px < minBodyPx) {
              record(file, s => { s.headingBelowBody++; });
              if (isEnforced) {
                issues.push({ file, line, rule: 'tiêu đề nhỏ hơn thân', value: `<${tag} className="${raw}"> (${px}px < ${minBodyPx}px)` });
              }
            }
            continue;
          }

          const arbProp = parseArbitraryCssProp(base);
          if (arbProp?.prop.startsWith('--')) {
            if (isProtectedTypeToken(arbProp.prop)) {
              issues.push({ file, line, rule: 'ghi đè --type-*', value: raw });
            } else if (TYPE_SIZE_ALIASES.has(arbProp.prop)) {
              issues.push({ file, line, rule: 'đổi alias thang chữ', value: raw });
            }
            continue;
          }
          if (arbProp?.prop === 'font') {
            const parsed = parseFontShorthand(arbProp.value);
            if (parsed) {
              record(file, s => { s.fontShorthand++; });
              issues.push({ file, line, rule: 'shorthand font', value: raw });
              if (parsed.weight) {
                const wk = weightKind(parsed.weight);
                if (wk) {
                  record(file, s => {
                    s.weight700++;
                    if (wk === 'over700') s.weightOver700++;
                  });
                  if (wk === 'over700' || isEnforced) {
                    issues.push({ file, line, rule: wk === 'over700' ? 'độ đậm > 700' : 'độ đậm 700', value: raw });
                  }
                }
              }
              if (parsed.family && /--font-mono|JetBrains Mono/i.test(parsed.family)) {
                hasInlineMono = true;
              }
            }
            continue;
          }
          if (arbProp?.prop === 'font-family' && /--font-mono|JetBrains Mono/i.test(arbProp.value)) {
            hasInlineMono = true;
          }

          const arbWeight = arbProp?.prop === 'font-weight' ? weightKind(arbProp.value) : null;
          const twWeight = twWeightKind(base) ?? arbWeight;
          if (twWeight) {
            record(file, s => {
              s.weight700++;
              if (twWeight === 'over700') s.weightOver700++;
            });
            if (twWeight === 'over700') {
              issues.push({ file, line, rule: 'độ đậm > 700', value: raw });
            } else if (isEnforced) {
              issues.push({ file, line, rule: 'độ đậm 700', value: raw });
            }
          }
        }

        const styleAttr = opening.attributes.properties.find(
          p => ts.isJsxAttribute(p) && p.name.text === 'style',
        );
        const styleExpr = styleAttr?.initializer && ts.isJsxExpression(styleAttr.initializer)
          ? styleAttr.initializer.expression
          : null;
        const styleObj = styleExpr && (ts.isAsExpression(styleExpr) || ts.isSatisfiesExpression(styleExpr) || ts.isParenthesizedExpression(styleExpr))
          ? styleExpr.expression
          : styleExpr;
        if (styleObj && ts.isObjectLiteralExpression(styleObj)) {
          let styleColor = null;
          for (const propNode of styleObj.properties) {
            if (!ts.isPropertyAssignment(propNode)) continue;
            const pname = staticPropName(propNode.name);
            if (pname === 'color') styleColor = staticLiteralValue(propNode.initializer);
          }
          const isTransparentPdfLayer = baseTokens.includes('pdf-text-span') && styleColor === 'transparent';

          for (const propNode of styleObj.properties) {
            let pname = null;
            let valueExpr = null;
            if (ts.isPropertyAssignment(propNode)) {
              pname = staticPropName(propNode.name);
              valueExpr = propNode.initializer;
            } else if (ts.isShorthandPropertyAssignment(propNode)) {
              pname = propNode.name.text;
              valueExpr = propNode.name;
            } else {
              continue;
            }
            if (!pname || !valueExpr) continue;
            const pLine = lineOf(propNode);
            const litVal = staticLiteralValue(valueExpr);

            if (pname.startsWith('--')) {
              if (isProtectedTypeToken(pname)) {
                issues.push({ file, line: pLine, rule: 'ghi đè --type-*', value: `style={{ ${pname}: ${litVal ?? valueExpr.getText()} }}` });
              } else if (TYPE_SIZE_ALIASES.has(pname)) {
                issues.push({ file, line: pLine, rule: 'đổi alias thang chữ', value: `style={{ ${pname}: ${litVal ?? valueExpr.getText()} }}` });
              }
              continue;
            }

            const cssProp = pname.includes('-') ? pname.toLowerCase() : pname.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
            if (cssProp === 'font-size') {
              const isPdfCqhTemplate = isTransparentPdfLayer &&
                ts.isTemplateExpression(valueExpr) &&
                valueExpr.templateSpans.at(-1)?.literal.text === 'cqh';
              if (isPdfCqhTemplate) continue;

              const rawStr = litVal !== null ? (/^\d+(?:\.\d+)?$/.test(litVal) ? `${litVal}px` : litVal.trim()) : null;
              const varMatch = rawStr ? /^var\(\s*(--[\w-]+)\s*\)$/.exec(rawStr) : null;
              const tokName = varMatch?.[1] ?? null;

              if (tokName && allowedCssSizeTokens.has(tokName)) {
                const resolvedList = resolveTwVal(rawStr);
                const firstPx = resolvedList.map(toPx).find(p => p !== null);
                for (const rv of resolvedList) {
                  const px = toPx(rv);
                  record(file, s => {
                    s.fontSizes.add(normSizeKey(rv));
                    if (px !== null && px < 13) {
                      s.sub13Total++;
                      if (tokName !== '--type-caption') s.sub13NonCaption++;
                    }
                  });
                }
                if (isHeading && firstPx !== undefined && firstPx < minBodyPx) {
                  record(file, s => { s.headingBelowBody++; });
                  if (isEnforced) {
                    issues.push({ file, line: pLine, rule: 'tiêu đề nhỏ hơn thân', value: `<${tag} style={{ fontSize: ${rawStr} }}> (${firstPx}px < ${minBodyPx}px)` });
                  }
                }
              } else {
                const resolvedList = rawStr ? resolveTwVal(rawStr) : [];
                const firstPx = resolvedList.map(toPx).find(p => p !== null) ?? (rawStr ? toPx(rawStr) : null);
                if (rawStr) {
                  record(file, s => {
                    for (const rv of resolvedList.length ? resolvedList : [rawStr]) {
                      s.fontSizes.add(normSizeKey(rv));
                    }
                    if (firstPx === 10) s.text10++;
                    if (firstPx === 11) s.text11++;
                    if (firstPx !== null && firstPx < 13) {
                      s.sub13Total++;
                      s.sub13NonCaption++;
                    }
                  });
                }
                if (isEnforced) {
                  issues.push({
                    file,
                    line: pLine,
                    rule: 'style={{ fontSize }}',
                    value: `<${tag} style={{ ${pname}: ${litVal ?? valueExpr.getText()} }}> phải dùng thang var(--type-*)`,
                  });
                }
                if (isHeading && firstPx !== null && firstPx < minBodyPx) {
                  record(file, s => { s.headingBelowBody++; });
                  if (isEnforced) {
                    issues.push({ file, line: pLine, rule: 'tiêu đề nhỏ hơn thân', value: `<${tag} style={{ fontSize }}> (${firstPx}px < ${minBodyPx}px)` });
                  }
                }
              }
            } else if (cssProp === 'font-weight' && litVal !== null) {
              const wk = weightKind(litVal);
              if (wk) {
                record(file, s => {
                  s.weight700++;
                  if (wk === 'over700') s.weightOver700++;
                });
                if (wk === 'over700' || isEnforced) {
                  issues.push({ file, line: pLine, rule: wk === 'over700' ? 'độ đậm > 700' : 'độ đậm 700', value: `style={{ ${pname}: ${litVal} }}` });
                }
              }
            } else if (cssProp === 'font' && litVal !== null) {
              const parsed = parseFontShorthand(litVal);
              if (parsed) {
                record(file, s => { s.fontShorthand++; });
                issues.push({ file, line: pLine, rule: 'shorthand font', value: `style={{ font: ${litVal} }}` });
                if (parsed.family && /--font-mono|JetBrains Mono/i.test(parsed.family)) hasInlineMono = true;
              }
            } else if (cssProp === 'font-family' && litVal !== null && /--font-mono|JetBrains Mono/i.test(litVal)) {
              hasInlineMono = true;
            }
          }
        }

        if (baseTokens.includes('font-mono') || baseTokens.includes('mono') || hasInlineMono) {
          record(file, s => { s.tsxMono++; });
          const renderedText = collectStaticRenderedText(n);
          if (VIETNAMESE_DIACRITIC_RE.test(renderedText)) {
            record(file, s => { s.monoWithVi++; });
            if (isEnforced) {
              issues.push({
                file, line, rule: 'mono chữ Việt',
                value: `<${tag}> chứa ký tự tiếng Việt có dấu: ${renderedText.slice(0, 60)}`,
              });
            }
          }
        }
      }

      ts.forEachChild(n, visit);
    }
    visit(source);
  }

  for (const [aliasName, aliasMeta] of TYPE_SIZE_ALIASES) {
    if (files.has(aliasMeta.file) && !aliasSeen.get(aliasName)) {
      issues.push({
        file: aliasMeta.file,
        line: 1,
        rule: 'đổi alias thang chữ',
        value: `Thiếu khai báo chuẩn ${aliasName}: ${aliasMeta.value}`,
      });
    }
  }

  const settingsEnforced = SETTINGS_SURFACES.filter(f => enforcedSet.has(f));
  if (settingsEnforced.length) {
    const settingsInline = settingsEnforced.reduce((sum, f) => sum + (inlineStyleByFile.get(f) ?? 0), 0);
    if (settingsInline > 2) {
      issues.push({ file: 'src/features/settings', line: 1, rule: 'style={{ Cài đặt', value: `${settingsInline} > 2` });
    }
  }
  const studioEnforced = STUDIO_SURFACES.filter(f => enforcedSet.has(f));
  if (studioEnforced.length) {
    const studioMainInline = inlineStyleByFile.get('src/features/studio/Studio.tsx') ?? 0;
    if (enforcedSet.has('src/features/studio/Studio.tsx') && studioMainInline > 0) {
      issues.push({ file: 'src/features/studio/Studio.tsx', line: 1, rule: 'style={{ Studio.tsx', value: `${studioMainInline} > 0` });
    }
    const studioInline = studioEnforced.reduce((sum, f) => sum + (inlineStyleByFile.get(f) ?? 0), 0);
    if (studioInline > 1) {
      issues.push({ file: 'src/features/studio', line: 1, rule: 'style={{ Studio', value: `${studioInline} > 1` });
    }
  }
  const setupEnforced = STUDY_SETUP_SURFACES.filter(f => enforcedSet.has(f));
  if (setupEnforced.length) {
    const setupInline = setupEnforced.reduce((sum, f) => sum + (inlineStyleByFile.get(f) ?? 0), 0);
    if (setupInline > 0) {
      issues.push({ file: 'src/features/workbench/StudySetupPanel.tsx', line: 1, rule: 'style={{ Thiết lập phiên', value: `${setupInline} > 0` });
    }
  }

  if (strictAll) {
    if (global.fontSizes.size > 9) {
      issues.push({ file: 'src', line: 1, rule: 'số cỡ chữ toàn kho', value: `${global.fontSizes.size} > 9 (${[...global.fontSizes].sort().join(', ')})` });
    }
    if (global.sub13Total > 60) {
      issues.push({ file: 'src', line: 1, rule: 'caption < 13px', value: `${global.sub13Total} > 60` });
    }
    if (global.inlineStyle > 60) {
      issues.push({ file: 'src', line: 1, rule: 'style={{ toàn kho', value: `${global.inlineStyle} > 60` });
    }
  }

  return {
    issues,
    enforcedFiles: [...enforcedSet].sort(),
    existingDebt,
    scoped: { ...scoped, fontSizes: [...scoped.fontSizes].sort() },
    groups: {
      settings: { ...settingsStats, fontSizes: [...settingsStats.fontSizes].sort() },
      studio: { ...studioStats, fontSizes: [...studioStats.fontSizes].sort() },
      studySetup: { ...setupStats, fontSizes: [...setupStats.fontSizes].sort() },
    },
    global: { ...global, fontSizes: [...global.fontSizes].sort() },
  };
}

if (isMainEntry(import.meta.url, process.argv[1])) {
  const strictAll = !process.argv.includes('--scoped-only');
  const asJson = process.argv.includes('--json');
  const result = await analyzeTypography(readSources(), { strictAll });
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const st = result.groups.settings;
    const su = result.groups.studio;
    const sp = result.groups.studySetup;
    const g = result.global;
    console.log(`RM-17a · Cài đặt (${SETTINGS_SURFACES.length} tệp): cỡ chữ ${st.fontSizes.length} [${st.fontSizes.join(', ')}] · text-[10px]=${st.text10} · text-[11px]=${st.text11} · css<12px=${st.cssSub12} · text-xs=${st.textXs} · legacyTw=${st.legacyTwText} · cssLiteral=${st.cssFontLiterals} · shorthandFont=${st.fontShorthand} · monoCSS=${st.cssMono} · monoVi=${st.monoWithVi} · w700=${st.weight700} · w>700=${st.weightOver700} · style={{=${st.inlineStyle}`);
    console.log(`RM-17b · Studio (${STUDIO_SURFACES.length} tệp): cỡ chữ ${su.fontSizes.length} [${su.fontSizes.join(', ')}] · text-[10px]=${su.text10} · text-[11px]=${su.text11} · css<12px=${su.cssSub12} · text-xs=${su.textXs} · legacyTw=${su.legacyTwText} · cssLiteral=${su.cssFontLiterals} · shorthandFont=${su.fontShorthand} · monoCSS=${su.cssMono} · monoVi=${su.monoWithVi} · w700=${su.weight700} · w>700=${su.weightOver700} · style={{=${su.inlineStyle}`);
    console.log(`RM-17c · Thiết lập phiên (${STUDY_SETUP_SURFACES.length} tệp): cỡ chữ ${sp.fontSizes.length} [${sp.fontSizes.join(', ')}] · text-[10px]=${sp.text10} · text-[11px]=${sp.text11} · css<12px=${sp.cssSub12} · text-xs=${sp.textXs} · legacyTw=${sp.legacyTwText} · cssLiteral=${sp.cssFontLiterals} · shorthandFont=${sp.fontShorthand} · monoCSS=${sp.cssMono} · monoVi=${sp.monoWithVi} · w700=${sp.weight700} · w>700=${sp.weightOver700} · style={{=${sp.inlineStyle}`);
    console.log(`Toàn kho: cỡ chữ ${g.fontSizes.length} · text-[10px]=${g.text10} · text-[11px]=${g.text11} · css<12px=${g.cssSub12} · text-xs=${g.textXs} · <13px=${g.sub13Total} (ngoài caption=${g.sub13NonCaption}) · shorthandFont=${g.fontShorthand} (nợ hiện có=${result.existingDebt.length}) · w700=${g.weight700} · w>700=${g.weightOver700} · monoCSS=${g.cssMono} · monoTSX=${g.tsxMono} (chữ Việt=${g.monoWithVi}) · style={{=${g.inlineStyle}`);
    if (result.issues.length) {
      for (const issue of result.issues) {
        console.error(`${issue.file}:${issue.line} [${issue.rule}] ${issue.value}`);
      }
    } else {
      console.log(`Đạt kiểm tra thang chữ RM-17a/17b/17c/17d (${TYPE_ROLES.length} vai trò --type-*, .num, toàn kho <= 9 cỡ chữ, <13px <= 60, 0 weight 700, 0 shorthand font, 0 mono chữ Việt).`);
    }
  }
  if (result.issues.length) process.exitCode = 1;
}
