import postcss from 'postcss';
import ts from 'typescript';
import { isMainEntry } from './check-tracked-secrets.mjs';
import { parseSources, readSources, splitTopLevel } from './ds-source.mjs';
import { resolveForSite, tokens } from './ds-tokens.mjs';

export const TYPE_ROLES = [
  { name: 'caption', sizeToken: '--type-caption', lhToken: '--type-caption-lh', size: '0.75rem', lh: '1rem', px: 12 },
  { name: 'label', sizeToken: '--type-label', lhToken: '--type-label-lh', size: '0.8125rem', lh: '1.125rem', px: 13 },
  { name: 'body', sizeToken: '--type-body', lhToken: '--type-body-lh', size: '0.9375rem', lh: '1.5rem', px: 15 },
  { name: 'reading', sizeToken: '--type-reading', lhToken: '--type-reading-lh', size: '1rem', lh: '1.625rem', px: 16 },
  { name: 'title', sizeToken: '--type-title', lhToken: '--type-title-lh', size: '1.0625rem', lh: '1.5rem', px: 17 },
  { name: 'headline', sizeToken: '--type-headline', lhToken: '--type-headline-lh', size: '1.375rem', lh: '1.75rem', px: 22 },
  { name: 'display', sizeToken: '--type-display', lhToken: '--type-display-lh', size: '1.75rem', lh: '2.125rem', px: 28 },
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

export const ENFORCED_SURFACES = [
  ...SETTINGS_SURFACES,
  ...STUDIO_SURFACES,
];

export const VIETNAMESE_DIACRITIC_RE = /[À-ÃÈ-ÊÌ-ÍÒ-ÕÙ-ÚÝà-ãè-êì-íò-õù-úýĂăĐđĨĩŨũƠơƯưẠ-ỹ\u0300-\u0303\u0306\u0309\u031B\u0323]/;

const scalesFile = 'src/styles/tokens/scales.css';
const baseFile = 'src/styles/components/base.css';
const roleByUtility = new Map(TYPE_ROLES.map(r => [`text-${r.name}`, r]));
const allowedCssSizeTokens = new Set([
  ...TYPE_ROLES.map(r => r.sizeToken),
  '--control-label',
  '--reading-size',
]);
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
  const base = parts.at(-1) ?? '';
  return base.replace(/^!|!$/g, '').split('/')[0];
}

function parseArbitraryTextSize(base) {
  const shorthand = base.match(/^text-\(length:(.+)\)$/);
  if (shorthand) return shorthand[1].trim();
  const m = base.match(/^text-\[(.+)\]$/);
  if (!m) return null;
  const raw = m[1].trim().replaceAll('_', ' ');
  const hinted = raw.match(/^([a-z-]+):([\s\S]+)$/);
  if (hinted) {
    return hinted[1] === 'length' ? hinted[2].trim() : null;
  }
  return /^(?:\d*\.)?\d+(?:r?em|px|pt|%)|^(?:clamp|min|max|calc)\(/i.test(raw) ? raw : null;
}

function extractClassStrings(node) {
  const out = [];
  function walk(expr) {
    if (!expr) return;
    if (ts.isStringLiteralLike(expr)) {
      out.push(expr.text);
      return;
    }
    if (ts.isTemplateExpression(expr)) {
      out.push(expr.head.text);
      for (const span of expr.templateSpans) {
        walk(span.expression);
        out.push(span.literal.text);
      }
      return;
    }
    if (ts.isJsxExpression(expr)) {
      walk(expr.expression);
      return;
    }
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) {
      walk(expr.expression);
      return;
    }
    if (ts.isConditionalExpression(expr)) {
      walk(expr.whenTrue);
      walk(expr.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(expr)) {
      walk(expr.left);
      walk(expr.right);
      return;
    }
    if (ts.isArrayLiteralExpression(expr)) {
      for (const el of expr.elements) walk(el);
      return;
    }
    if (ts.isCallExpression(expr)) {
      for (const arg of expr.arguments) walk(arg);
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

function collectStaticRenderedText(node) {
  const parts = [];
  function walkChildren(children) {
    for (const child of children) {
      if (ts.isJsxText(child)) {
        const text = child.getText().trim();
        if (text) parts.push(text);
        continue;
      }
      if (ts.isJsxElement(child)) {
        const childTokens = classTokensOf(child.openingElement).map(stripVariants);
        if (childTokens.includes('num') || childTokens.includes('font-sans')) continue;
        walkChildren(child.children);
        continue;
      }
      if (ts.isJsxFragment(child)) {
        walkChildren(child.children);
        continue;
      }
      if (ts.isJsxExpression(child) && child.expression) {
        walkExpr(child.expression);
      }
    }
  }
  function walkExpr(expr) {
    if (!expr) return;
    if (ts.isStringLiteralLike(expr)) {
      parts.push(expr.text);
      return;
    }
    if (ts.isTemplateExpression(expr)) {
      parts.push(expr.head.text);
      for (const span of expr.templateSpans) {
        walkExpr(span.expression);
        parts.push(span.literal.text);
      }
      return;
    }
    if (ts.isJsxElement(expr)) {
      const childTokens = classTokensOf(expr.openingElement).map(stripVariants);
      if (!childTokens.includes('num') && !childTokens.includes('font-sans')) {
        walkChildren(expr.children);
      }
      return;
    }
    if (ts.isJsxFragment(expr)) {
      walkChildren(expr.children);
      return;
    }
    if (ts.isConditionalExpression(expr)) {
      walkExpr(expr.whenTrue);
      walkExpr(expr.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(expr)) {
      if (expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
        walkExpr(expr.right);
      } else {
        walkExpr(expr.left);
        walkExpr(expr.right);
      }
      return;
    }
    if (ts.isParenthesizedExpression(expr)) {
      walkExpr(expr.expression);
    }
  }
  if (ts.isJsxElement(node)) walkChildren(node.children);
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
      if (rule.selector.trim() !== ':root') return;
      rule.walkDecls(/^--type-/, d => { rootVars.set(d.prop, d.value.trim()); });
    });
    root.walkAtRules('theme', at => {
      if (at.params.trim() !== 'inline') return;
      at.walkDecls(/^--text-/, d => { themeVars.set(d.prop, d.value.trim()); });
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
    weight700: 0,
    cssMono: 0,
    tsxMono: 0,
    monoWithVi: 0,
    inlineStyle: 0,
    headingBelowBody: 0,
  };
}

export async function analyzeTypography(files, {
  enforcedFiles = ENFORCED_SURFACES,
  strictAll = false,
} = {}) {
  const issues = [];
  checkFoundation(files, issues);

  const input = await parseSources(files);
  const tokenData = tokens(input, []);
  const enforcedSet = strictAll ? new Set(files.keys()) : new Set(enforcedFiles);
  const settingsSet = new Set(SETTINGS_SURFACES);
  const studioSet = new Set(STUDIO_SURFACES);

  const global = emptyStats();
  const scoped = emptyStats();
  const settingsStats = emptyStats();
  const studioStats = emptyStats();
  const inlineStyleByFile = new Map();
  const record = (file, fn) => {
    fn(global);
    if (enforcedSet.has(file)) fn(scoped);
    if (settingsSet.has(file)) fn(settingsStats);
    if (studioSet.has(file)) fn(studioStats);
  };

  for (const [file, code] of files) {
    const isEnforced = enforcedSet.has(file);

    if (file.endsWith('.css')) {
      const root = postcss.parse(code, { from: file });
      root.walkDecls(d => {
        const prop = d.prop.toLowerCase();
        const val = d.value.trim();
        const line = d.source?.start?.line ?? 1;
        const selector = d.parent?.type === 'rule' ? d.parent.selector.trim() : '';

        if (prop === 'font-size') {
          const site = { file, line, kind: 'css', value: val, scope: { selector, conditions: [] } };
          const resolvedValues = [...resolveForSite(tokenData.defs, site)];
          const isToken = /^var\(\s*(--[\w-]+)\s*\)$/.exec(val);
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
                value: `${selector} { font-size: ${val} } phải dùng var(--type-*)`,
              });
            }
          }

          const firstPx = resolvedValues.map(toPx).find(p => p !== null);
          if (isEnforced && firstPx !== undefined && firstPx < 13 && tokenName !== '--type-caption') {
            issues.push({
              file, line, rule: 'cỡ chữ < 13px',
              value: `${selector} { font-size: ${val} (${firstPx}px) } < 13px chỉ dùng var(--type-caption)`,
            });
          }

          if (headingCssRe.test(selector) && firstPx !== undefined && firstPx < minBodyPx) {
            record(file, s => { s.headingBelowBody++; });
            if (isEnforced) {
              issues.push({
                file, line, rule: 'tiêu đề nhỏ hơn thân',
                value: `${selector} (${firstPx}px) < ${minBodyPx}px`,
              });
            }
          }
        }

        if (prop === 'font-weight' && /^(?:700|bold)$/i.test(val)) {
          record(file, s => { s.weight700++; });
          if (isEnforced) {
            issues.push({
              file, line, rule: 'độ đậm 700',
              value: `${selector} { font-weight: ${val} } phải dùng <= 600`,
            });
          }
        }

        if (prop === 'font-family' && /--font-mono|JetBrains Mono/i.test(val)) {
          record(file, s => { s.cssMono++; });
          if (isEnforced) {
            issues.push({
              file, line, rule: 'mono trong CSS',
              value: `${selector} { font-family: ${val} } bỏ mono khỏi lớp dùng chữ Việt`,
            });
          }
        }

        if (prop === 'font') {
          if (/\b(?:700|bold)\b/i.test(val)) {
            record(file, s => { s.weight700++; });
            if (isEnforced) {
              issues.push({
                file, line, rule: 'độ đậm 700',
                value: `${selector} { font: ${val} } phải tách và dùng font-weight <= 600`,
              });
            }
          }
          if (/--font-mono|JetBrains Mono/i.test(val)) {
            record(file, s => { s.cssMono++; });
            if (isEnforced) {
              issues.push({
                file, line, rule: 'mono trong CSS',
                value: `${selector} { font: ${val} } bỏ mono khỏi lớp dùng chữ Việt`,
              });
            }
          }
          const sizeMatch = val.match(/(?:^|\s)(\d*\.?\d+(?:px|rem))(?:\s*\/|\s|$)/i);
          if (sizeMatch) {
            const px = toPx(sizeMatch[1]);
            record(file, s => {
              s.fontSizes.add(normSizeKey(sizeMatch[1]));
              s.cssFontLiterals++;
              if (px !== null && px < 13) {
                s.sub13Total++;
                s.sub13NonCaption++;
              }
              if (px !== null && px < 12) s.cssSub12++;
            });
            if (isEnforced) {
              issues.push({
                file, line, rule: 'cỡ chữ ngoài thang',
                value: `${selector} { font: ${val} } phải tách và dùng var(--type-*)`,
              });
            }
            if (headingCssRe.test(selector) && px !== null && px < minBodyPx) {
              record(file, s => { s.headingBelowBody++; });
              if (isEnforced) {
                issues.push({
                  file, line, rule: 'tiêu đề nhỏ hơn thân',
                  value: `${selector} (${px}px) < ${minBodyPx}px`,
                });
              }
            }
          } else if (isEnforced && !/var\(\s*--type-/.test(val)) {
            record(file, s => { s.cssFontLiterals++; });
            issues.push({
              file, line, rule: 'cỡ chữ ngoài thang',
              value: `${selector} { font: ${val} } phải tách và dùng var(--type-*)`,
            });
          }
        }
      });
      root.walkAtRules('apply', at => {
        const line = at.source?.start?.line ?? 1;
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
          const arbSize = parseArbitraryTextSize(base);
          if (arbSize !== null) {
            const px = toPx(arbSize);
            record(file, s => {
              s.fontSizes.add(normSizeKey(arbSize));
              s.arbitraryTextSize++;
              if (px === 10) s.text10++;
              if (px === 11) s.text11++;
              if (px !== null && px < 13) {
                s.sub13Total++;
                s.sub13NonCaption++;
              }
            });
            if (isEnforced) issues.push({ file, line, rule: 'cỡ chữ tùy ý', value: `@apply ${raw}` });
          }
          if (base === 'font-bold') {
            record(file, s => { s.weight700++; });
            if (isEnforced) issues.push({ file, line, rule: 'độ đậm 700', value: `@apply ${raw}` });
          }
        }
      });
      continue;
    }

    const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
    const lineOf = n => source.getLineAndCharacterOfPosition(n.getStart()).line + 1;

    function visit(n) {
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

        for (let i = 0; i < rawTokens.length; i++) {
          const raw = rawTokens[i];
          const base = baseTokens[i];

          if (roleByUtility.has(base)) {
            const role = roleByUtility.get(base);
            record(file, s => {
              s.fontSizes.add(`${role.px}px`);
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

          const arbSize = parseArbitraryTextSize(base);
          if (arbSize !== null) {
            const px = toPx(arbSize);
            record(file, s => {
              s.fontSizes.add(normSizeKey(arbSize));
              s.arbitraryTextSize++;
              if (px === 10) s.text10++;
              if (px === 11) s.text11++;
              if (px !== null && px < 13) {
                s.sub13Total++;
                s.sub13NonCaption++;
              }
            });
            if (isEnforced) {
              issues.push({ file, line, rule: 'cỡ chữ tùy ý', value: raw });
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

          if (base === 'font-bold') {
            record(file, s => { s.weight700++; });
            if (isEnforced) {
              issues.push({ file, line, rule: 'độ đậm 700', value: raw });
            }
          }
        }

        if (baseTokens.includes('font-mono') || baseTokens.includes('mono')) {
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
  } else {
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
  }

  return {
    issues,
    enforcedFiles: [...enforcedSet].sort(),
    scoped: { ...scoped, fontSizes: [...scoped.fontSizes].sort() },
    groups: {
      settings: { ...settingsStats, fontSizes: [...settingsStats.fontSizes].sort() },
      studio: { ...studioStats, fontSizes: [...studioStats.fontSizes].sort() },
    },
    global: { ...global, fontSizes: [...global.fontSizes].sort() },
  };
}

if (isMainEntry(import.meta.url, process.argv[1])) {
  const strictAll = process.argv.includes('--strict-all');
  const asJson = process.argv.includes('--json');
  const result = await analyzeTypography(readSources(), { strictAll });
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const st = result.groups.settings;
    const su = result.groups.studio;
    const g = result.global;
    console.log(`RM-17a · Cài đặt (${SETTINGS_SURFACES.length} tệp): cỡ chữ ${st.fontSizes.length} [${st.fontSizes.join(', ')}] · text-[10px]=${st.text10} · text-[11px]=${st.text11} · css<12px=${st.cssSub12} · text-xs=${st.textXs} · legacyTw=${st.legacyTwText} · cssLiteral=${st.cssFontLiterals} · monoCSS=${st.cssMono} · monoVi=${st.monoWithVi} · w700=${st.weight700} · style={{=${st.inlineStyle}`);
    console.log(`RM-17b · Studio (${STUDIO_SURFACES.length} tệp): cỡ chữ ${su.fontSizes.length} [${su.fontSizes.join(', ')}] · text-[10px]=${su.text10} · text-[11px]=${su.text11} · css<12px=${su.cssSub12} · text-xs=${su.textXs} · legacyTw=${su.legacyTwText} · cssLiteral=${su.cssFontLiterals} · monoCSS=${su.cssMono} · monoVi=${su.monoWithVi} · w700=${su.weight700} · style={{=${su.inlineStyle}`);
    console.log(`Toàn kho: cỡ chữ ${g.fontSizes.length} · text-[10px]=${g.text10} · text-[11px]=${g.text11} · css<12px=${g.cssSub12} · text-xs=${g.textXs} · <13px=${g.sub13Total} (ngoài caption=${g.sub13NonCaption}) · w700=${g.weight700} · monoCSS=${g.cssMono} · monoTSX=${g.tsxMono} (chữ Việt=${g.monoWithVi}) · style={{=${g.inlineStyle}`);
    if (result.issues.length) {
      for (const issue of result.issues) {
        console.error(`${issue.file}:${issue.line} [${issue.rule}] ${issue.value}`);
      }
    } else {
      console.log('Đạt kiểm tra thang chữ RM-17a/17b (7 vai trò --type-*, .num, phạm vi Cài đặt & Studio).');
    }
  }
  if (result.issues.length) process.exitCode = 1;
}
