import postcss from 'postcss';
import parseValue from 'postcss-value-parser';
import { parseSources, settings, splitTopLevel } from './ds-source.mjs';
import { namesIn, resolve, resolveForSite, themes, tokens, variant, widthFeature } from './ds-tokens.mjs';

export const d2 = { media: 6, container: 24, radius: 7, duration: 5, easing: 3, layers: 9 };
export const containerScale = new Set(['17rem', '36rem', '50rem']);
export const mediaScale = new Set(['375px', '480px', '600px', '768px', '900px', '1024px']);
const primitive = 'src/styles/tokens/primitives.css';
const spacing = /^(?:margin|padding)(?:-|$)|^(?:row-|column-)?gap$/;
const radius = /^border(?:-[a-z-]+)?-radius$/;
const motion = /^(?:transition|animation)(?:-(?:duration|timing-function))?$/;
const layoutTransitionProp = /^(?:(?:min-|max-)?height|top|margin(?:-[a-z-]+)?)$/i;
const globalValues = /^(?:inherit|initial|unset|revert|revert-layer|none)$/;
const dimToken = '(?:\\d*\\.)?\\d+(?:[a-z]+|%)';
const dimension = new RegExp(`(?<![\\w.-])-?${dimToken}(?![\\w-])`, 'gi');
const trimCssWs = value => value.replace(/^[ \t\r\n\f]+|[ \t\r\n\f]+$/g, '');
const standardWidthSingle = /^width[ \t\r\n\f]*(?:<|>=)[ \t\r\n\f]*(\d+(?:px|rem))$/;
const standardWidthRange = /^(\d+(?:px|rem))[ \t\r\n\f]*<=[ \t\r\n\f]*width[ \t\r\n\f]*<[ \t\r\n\f]*(\d+(?:px|rem))$/;
const containerParamsRe = /^(?:([a-z][a-z0-9_-]*)[ \t\r\n\f]+)?\([ \t\r\n\f]*([^()]+?)[ \t\r\n\f]*\)$/;
const forbiddenContainerNames = new Set([
  'not', 'and', 'or', 'none', 'style',
  'initial', 'inherit', 'unset', 'revert', 'revert-layer', 'default',
]);
const allowedMediaFeature = /^(?:pointer|any-pointer|hover|any-hover|orientation|prefers-[a-z-]+)(?:[ \t\r\n\f]*:[ \t\r\n\f]*[a-z0-9-]+)?$/;
const graphicOnlyToken = /^--(?:coral|monitor-[\w-]+)$/;
const contrastContexts = [...themes, 'paper'];
const contrastSurfaces = ['--bg-page', '--bg-card', '--bg-recessed', '--bg-raised'];
const contrastTextTokens = [
  '--text-primary', '--text-secondary', '--text-muted',
  '--accent', '--accent-hover', '--accent-on-soft',
  '--ok', '--warn', '--info', '--danger',
];
const contrastSoftTextTokens = ['--accent-on-soft', '--text-primary', '--text-secondary', '--text-muted'];
const monitorGraphicTokens = ['--monitor-ecg', '--monitor-capno', '--monitor-spo2', '--monitor-alert'];
const softStatusPairs = [
  ['--ok', '--ok-soft'],
  ['--warn', '--warn-soft'],
  ['--info', '--info-soft'],
  ['--danger', '--danger-soft'],
  ['--text-primary', '--ok-soft'],
  ['--text-primary', '--warn-soft'],
  ['--text-primary', '--info-soft'],
  ['--text-primary', '--danger-soft'],
];
const pdfPageTones = [
  ['white', '#FFFFFF'],
  ['sepia', '#F4ECD8'],
  ['night', '#14171C'],
];
const inputCssTarget = /\b(?:input|select|textarea)\b|\.(?:field-input|field-textarea|settings-input|split-size|pdf-zoom-select|setup-check-box)\b/i;
const inputStateGuard = /:(?:focus|focus-visible|focus-within|hover|active|disabled|checked|invalid|placeholder)\b|\[(?:disabled|aria-pressed\s*=\s*["']?true|aria-invalid\s*=\s*["']?true|aria-selected\s*=\s*["']?true|data-active\s*=\s*["']?true)/i;

// Tách cách đếm D2 khỏi dấu vết nợ. Vẫn xét mọi nhánh fallback của var/env.
function resetSpacing(value) {
  return parseValue(value).nodes.every(function allowed(node) {
    if (node.type === 'function') {
      if (!/^(?:calc|min|max|clamp|var|env)$/i.test(node.value)) return false;
      const args = node.nodes.filter(n => n.type !== 'space' && n.type !== 'comment');
      if (/^(?:var|env)$/i.test(node.value)) {
        if (args[0]?.type !== 'word' || (args.length > 1 && args[1].value !== ',')) return false;
        return args.slice(1).every(allowed);
      }
      return args.every(allowed);
    }
    if (['space', 'comment', 'div'].includes(node.type)) return true;
    if (node.type !== 'word') return false;
    if (/^(?:auto|inherit|initial|unset|revert|revert-layer|[+*-])$/i.test(node.value)) return true;
    const dimension = parseValue.unit(node.value);
    return dimension && Number(dimension.number) === 0 && /^[a-z%]*$/i.test(dimension.unit);
  });
}

function missingContext(site) {
  if (site.value !== 'var(--bg-surface)' || !site.context.endsWith(' > background')) return;
  if (site.file === settings + 'RestorePreflightDialog.tsx' &&
      site.context.startsWith('RestorePreflightDialog > dialog data-testid=restore-preflight-dialog ')) {
    const match = site.context.match(/ > div data-testid=(restore-preflight-(?:meta|disk-info))\b[^>]* > background$/);
    if (match) return match[1] + ' > background';
    if (/table data-testid=restore-preflight-comparison\b[^>]* > thead > tr > background$/.test(site.context)) {
      return 'restore-preflight-comparison > thead > tr > background';
    }
    if (/ > preflight\.requiresOverwriteAck > label [^>]+ > background$/.test(site.context)) {
      return 'preflight.requiresOverwriteAck > label > background';
    }
  }
  if (site.file === settings + 'SyncAndBackupPanel.tsx' &&
      site.context.startsWith('SyncAndBackupPanel > ') &&
      site.context.includes('div data-testid=verified-backups-list > ') &&
      / > span data-testid=\{`backup-kind-\$\{entry\.fileName\}`\}[^>]* > background$/.test(site.context)) {
    return 'verified-backups-list > span backup-kind-${entry.fileName} > background';
  }
}

function motionValues(prop, value, add, unresolved) {
  // Trong shorthand, thời gian thứ hai là delay, không phải duration.
  for (const part of postcss.list.comma(value)) {
    if (globalValues.test(part)) continue;
    if (/\bvar\s*\(/i.test(part)) { unresolved(part); continue; }
    const words = parseValue(part).nodes.filter(n => n.type === 'word' || n.type === 'function').map(n => parseValue.stringify(n));
    const time = words.find(t => /^-?(?:\d*\.)?\d+m?s$/i.test(t));
    const ease = words.find(t => /^(?:ease(?:-in|-out|-in-out|-linear)?|linear|step-start|step-end)$|^(?:cubic-bezier|linear|steps)\(/.test(t));
    if (!prop.endsWith('timing-function')) {
      if (time) add('duration', Number.parseFloat(time) * (/ms$/i.test(time) ? 1 : 1000) + 'ms');
      else if (prop.endsWith('duration')) unresolved(part);
      else add('duration', '0ms');
    }
    if (!prop.endsWith('duration')) {
      if (ease) add('easing', ease);
      else if (prop.endsWith('timing-function')) unresolved(part);
      else add('easing', 'ease');
    }
  }
}

function stripCssComments(text) {
  let out = '', unclosed = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) {
        unclosed = true;
        break;
      }
      out += ' ';
      i = end + 1;
    } else {
      out += text[i];
    }
  }
  return { text: out, unclosed };
}

function splitMediaBranches(text) {
  const parts = [];
  let depth = 0, from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') depth = Math.max(0, depth - 1);
    else if (!depth && text[i] === ',') {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts;
}

function leafConditions(rawText) {
  const { text, unclosed } = stripCssComments(rawText);
  const out = [];
  let outside = '';
  let unbalanced = unclosed;
  function walk(str, negated, isRoot) {
    let found = false;
    let last = 0;
    let localOutside = '';
    for (let i = 0; i < str.length; i++) {
      if (str[i] === ')') {
        unbalanced = true;
        continue;
      }
      if (str[i] !== '(') continue;
      const isFunc = i > 0 && /[\w-]/.test(str[i - 1]);
      let depth = 1, j = i + 1;
      for (; j < str.length && depth > 0; j++) {
        if (str[j] === '(') depth++;
        else if (str[j] === ')') depth--;
      }
      if (depth !== 0) {
        unbalanced = true;
        localOutside += str.slice(last);
        last = str.length;
        break;
      }
      if (!isFunc) {
        const prefix = str.slice(last, i);
        localOutside += prefix;
        found = true;
        const inner = str.slice(i + 1, j - 1).trim();
        const childNegated = negated || /(?:^|[\s(,])not\s*$/i.test(prefix);
        if (!walk(inner, childNegated, false)) out.push({ text: inner, negated: childNegated });
        last = j;
      }
      i = j - 1;
    }
    if (last < str.length) localOutside += str.slice(last);
    if (isRoot || found) outside += ' ' + localOutside;
    return found;
  }
  for (const branch of splitMediaBranches(text)) {
    const trimmed = branch.trim();
    const branchNegated = /^not(?=\s|\()/i.test(trimmed);
    walk(branch, branchNegated, true);
  }
  return { out, outside, unbalanced };
}

function isStandardWidthExpr(expr, scale) {
  const single = expr.match(standardWidthSingle);
  if (single) return scale.has(single[1]);
  const range = expr.match(standardWidthRange);
  if (!range) return false;
  return scale.has(range[1]) && scale.has(range[2]) &&
    Number.parseFloat(range[1]) < Number.parseFloat(range[2]);
}

function isStandardAtRule(prop, rawName, rawParams) {
  if (typeof rawName !== 'string' || typeof rawParams !== 'string') return false;
  if (rawName !== prop.slice(1)) return false;
  if (rawParams.includes('/*') || rawParams.includes('*/')) return false;
  if (rawParams !== rawParams.toLowerCase()) return false;
  const trimmed = trimCssWs(rawParams);
  if (!trimmed) return false;

  if (prop === '@container') {
    const match = trimmed.match(containerParamsRe);
    if (!match) return false;
    const [, name, inner] = match;
    if (name && forbiddenContainerNames.has(name)) return false;
    return isStandardWidthExpr(trimCssWs(inner), containerScale);
  }

  if (prop === '@media') {
    const branches = trimmed.split(',');
    let widthBranches = 0;
    for (const rawBranch of branches) {
      const branch = trimCssWs(rawBranch);
      if (!branch) return false;
      const clauses = branch.split(/[ \t\r\n\f]+and[ \t\r\n\f]+/);
      let branchWidthCount = 0;
      for (const rawClause of clauses) {
        const match = trimCssWs(rawClause).match(/^\([ \t\r\n\f]*([^()]+?)[ \t\r\n\f]*\)$/);
        if (!match) return false;
        const inner = trimCssWs(match[1]);
        if (isStandardWidthExpr(inner, mediaScale)) {
          branchWidthCount++;
          if (branchWidthCount > 1) return false;
        } else if (!allowedMediaFeature.test(inner)) {
          return false;
        }
      }
      if (branchWidthCount === 1) widthBranches++;
    }
    return widthBranches >= 1;
  }

  return false;
}

function hasNonStandardWidthAncestor(site) {
  for (const anc of site.ancestorWidths ?? []) {
    const hasWidth = widthFeature.test(anc.rawParams);
    const hasContainerStyle = anc.prop === '@container' && /\bstyle\s*\(/i.test(anc.rawParams);
    if (!hasWidth && !hasContainerStyle) continue;
    if (!isStandardAtRule(anc.prop, anc.rawName, anc.rawParams)) return true;
  }
  return false;
}

function widthValues(site, record, issues) {
  const rule = site.prop.slice(1);
  const containerStyle = site.prop === '@container' && /\bstyle\s*\(/i.test(site.value);
  const { out, outside, unbalanced } = leafConditions(site.value);
  const outsideCheck = site.prop === '@container'
    ? outside.replace(/^\s*[\w-]+\s+(?=\(|not\b)/i, '')
    : outside;
  const conditions = out.filter(c => widthFeature.test(c.text));
  const outsideHasWidth = widthFeature.test(outsideCheck);
  if ((unbalanced && widthFeature.test(site.value)) || outsideHasWidth) {
    issues.push({ ...site, rule: 'width chưa phân giải' });
    return { hasWidth: true, standard: false };
  }
  if (!conditions.length) {
    return containerStyle ? { hasWidth: true, standard: false } : { hasWidth: false, standard: false };
  }
  let unresolved = false;
  for (const { text: condition } of conditions) {
    const hasFn = /\b[a-z-]+\s*\(/i.test(condition);
    const values = condition.match(dimension) ?? [];
    if (hasFn || !values.length) {
      issues.push({ ...site, rule: 'width chưa phân giải' });
      unresolved = true;
    } else {
      for (const value of values) record(rule, site, value);
    }
  }
  const standard = !unresolved && !containerStyle && site.kind === 'css' &&
    isStandardAtRule(site.prop, site.rawName, site.rawParams) &&
    !hasNonStandardWidthAncestor(site);
  return { hasWidth: true, standard };
}

function checkTokens(input, data, issues, debt) {
  const exceptions = [];
  for (const [name, sites] of data.uses) {
    if (data.defs.has(name)) continue;
    for (const site of sites) {
      const context = name === '--bg-surface' && missingContext(site);
      if (!context || exceptions.some(e => e.context === context)) {
        issues.push({ ...site, rule: 'var() thiếu', value: name });
        continue;
      }
      exceptions.push({ name, file: site.file, context, count: 1, owner: 'Frontend', expires: 'RM-31' });
      debt('RM-31', site);
    }
  }
  for (const site of input.text) {
    // Chỉ nhận màu nguyên thủy ở khai báo custom property của khối gốc đã duyệt.
    if (site.file === primitive && site.prop.startsWith('--') && site.context === ':where(:root), [data-theme]') continue;
    for (const [hex] of site.value.matchAll(/#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\w-])/gi)) {
      debt('hex', { ...site, value: hex });
    }
  }
  const touch = data.defs.get('--spacing-touch');
  if (!touch?.some(d => d.context === '@theme inline' && d.value === 'var(--control-touch)') ||
      !input.classes.some(d => d.prop === '@source' && /^inline\(["']min-h-touch["']\)$/.test(d.value)) ||
      resolve(data.defs, 'var(--control-touch)') !== '48px') {
    issues.push({ rule: 'min-h-touch', file: 'src/styles/tokens/scales.css', value: '48px' });
  }
  return exceptions.sort((a, b) => a.context < b.context ? -1 : 1);
}

function parseColor(raw) {
  if (!raw) return null;
  const s = raw.trim();
  const hex = s.match(/^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i);
  if (hex) {
    const h = hex[1];
    if (h.length === 3 || h.length === 4) {
      return {
        r: Number.parseInt(h[0] + h[0], 16),
        g: Number.parseInt(h[1] + h[1], 16),
        b: Number.parseInt(h[2] + h[2], 16),
        a: h.length === 4 ? Number.parseInt(h[3] + h[3], 16) / 255 : 1,
      };
    }
    return {
      r: Number.parseInt(h.slice(0, 2), 16),
      g: Number.parseInt(h.slice(2, 4), 16),
      b: Number.parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? Number.parseInt(h.slice(6, 8), 16) / 255 : 1,
    };
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
  if (!rgb) return null;
  const alphaRaw = rgb[4];
  const a = alphaRaw == null ? 1 : alphaRaw.endsWith('%') ? Number.parseFloat(alphaRaw) / 100 : Number.parseFloat(alphaRaw);
  return { r: Number.parseFloat(rgb[1]), g: Number.parseFloat(rgb[2]), b: Number.parseFloat(rgb[3]), a };
}

function compositeOver(fg, bg) {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}

function contrastParsed(fg, bg) {
  if (!fg || !bg || bg.a < 1) return null;
  const over = fg.a < 1 ? compositeOver(fg, bg) : fg;
  const lum = c => [c.r, c.g, c.b].reduce((sum, v, i) => {
    const n = v / 255;
    return sum + (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i];
  }, 0);
  const [low, high] = [lum(over), lum(bg)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

function contrastRatio(fgRaw, bgRaw) {
  return contrastParsed(parseColor(fgRaw), parseColor(bgRaw));
}

function themeColor(defs, name, theme) {
  if (theme === 'paper') {
    const local = (defs.get(name) ?? []).find(d => d.context.includes('.ash-paper-surface') && variant(d) === 'Ivory');
    if (local) return resolve(defs, local.value, 'Ivory');
    theme = 'Hybrid';
  }
  return resolve(defs, `var(${name})`, theme);
}

function checkInputBorders(input, data, issues) {
  for (const site of data.decls) {
    if (site.kind === 'css' && (site.prop === 'border' || site.prop === 'border-color')) {
      if (/^(?:0|none|transparent)$/i.test(site.value)) continue;
      const selector = site.scope?.selector ?? site.context;
      const branches = splitTopLevel(selector, ',').map(s => s.trim()).filter(Boolean);
      const targetsNormalInput = branches.some(br => inputCssTarget.test(br) && !inputStateGuard.test(br));
      if (targetsNormalInput && !site.value.includes('var(--border-input)')) {
        issues.push({ ...site, rule: 'viền ô nhập', value: `${site.context} → ${site.prop}: ${site.value}` });
      }
    }
    if (site.kind === 'inline' && (site.prop === 'border-color' || site.prop === 'border')) {
      const el = site.context.split(' > ').slice(-2, -1)[0] ?? '';
      if (/^(?:input|select|textarea)\b/i.test(el) && !/\btype=(?:checkbox|radio|range|file|hidden)\b/i.test(el)) {
        if (!site.value.includes('var(--border-input)')) {
          issues.push({ ...site, rule: 'viền ô nhập', value: `${site.prop}: ${site.value}` });
        }
      }
    }
  }
  for (const site of input.styles) {
    const el = site.context.split(' > ').at(-1) ?? '';
    if (!/^(?:input|select|textarea)\b/i.test(el) || /\btype=(?:checkbox|radio|range|file|hidden)\b/i.test(el)) continue;
    const hasTwBorder = /\bborder\b/.test(el) && !/\bborder-0\b/.test(el) && !/\b(?:field-input|field-textarea|settings-input|pdf-zoom-select|split-size)\b/.test(el);
    if ((/\bborder(?:Color)?\s*:/.test(site.value) || hasTwBorder) && !site.value.includes('--border-input')) {
      issues.push({ ...site, rule: 'viền ô nhập', value: site.value });
    }
  }
}

function checkGraphicAndZoom(input, data, issues) {
  const seen = new Set();
  for (const site of data.decls) {
    if (site.prop === 'color') {
      for (const token of namesIn(site.value)) {
        if (!graphicOnlyToken.test(token)) continue;
        const key = `${site.file}:${site.line}:${site.context}:${token}`;
        if (seen.has(key)) continue;
        seen.add(key);
        issues.push({ ...site, rule: 'màu đồ họa làm chữ', value: token });
      }
    }
    if (site.kind === 'css' && site.prop === 'opacity' && /\.pdf-tone-zoom-badge\b/.test(site.context) && Number.parseFloat(site.value) < 1) {
      issues.push({ ...site, rule: 'tương phản chữ', value: `.pdf-tone-zoom-badge opacity ${site.value}` });
    }
  }
  for (const site of data.classes) {
    if (!/^text-(?:\[(?!length:)[^\]]*var\(|(?:\((?!length:)))/i.test(site.name)) continue;
    for (const [, token] of site.name.matchAll(/(--(?:coral|monitor-[\w-]+))\b/g)) {
      const key = `${site.file}:${site.line}:${site.context}:${token}`;
      if (seen.has(key)) continue;
      seen.add(key);
      issues.push({ ...site, rule: 'màu đồ họa làm chữ', value: token });
    }
  }
  for (const site of input.classes) {
    if (/\bpdf-tone-zoom-badge\b/.test(site.value) && /\bopacity-(?:(?:[0-9]|[1-9][0-9])(?:\b|$)|\[(?:0?\.\d+|[1-9]?\d%)\])/.test(site.value)) {
      issues.push({ ...site, rule: 'tương phản chữ', value: '.pdf-tone-zoom-badge không được gắn opacity < 100' });
    }
  }
}

function checkPdfLinkFocus(data, issues) {
  const { defs } = data;
  const focusDecls = data.decls.filter(d => d.kind === 'css' && /\.pdf-link-hotspot:focus-visible\b/.test(d.scope?.selector ?? d.context));
  if (!focusDecls.length) return;
  const loc = focusDecls[0];
  const controlOverride = data.decls.find(d =>
    d.kind === 'css' && d.file === 'src/styles/components/control-states.css' &&
    d.prop === 'outline' && /:focus-visible\b/.test(d.scope?.selector ?? d.context) &&
    !/not\([^)]*\.pdf-link-hotspot/.test(d.scope?.selector ?? d.context));
  if (controlOverride) {
    issues.push({
      ...controlOverride,
      rule: 'tương phản viền',
      prop: 'outline',
      value: 'control-states.css ghi đè viền focus của .pdf-link-hotspot bằng --focus-ring',
    });
  }
  const outlineDecl = focusDecls.find(d => d.prop === 'outline' || d.prop === 'outline-color');
  const shadowDecl = focusDecls.find(d => d.prop === 'box-shadow');
  const bgDecl = focusDecls.find(d => d.prop === 'background' || d.prop === 'background-color');
  const usedNames = [outlineDecl?.value ?? '', shadowDecl?.value ?? ''].flatMap(v => namesIn(v));
  if (usedNames.includes('--focus-ring')) {
    issues.push({ ...loc, rule: 'tương phản viền', prop: 'outline', value: '.pdf-link-hotspot:focus-visible không được phụ thuộc --focus-ring giao diện' });
  }
  const extractRingColors = (value, theme) => {
    if (!value) return [];
    const out = [];
    for (const name of namesIn(value)) {
      const c = parseColor(themeColor(defs, name, theme));
      if (c) out.push(c);
    }
    for (const [lit] of value.matchAll(/#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})\b|rgba?\([^)]+\)/gi)) {
      const c = parseColor(lit);
      if (c) out.push(c);
    }
    return out;
  };
  const hotspotColor = parseColor(bgDecl?.value ?? '');
  for (const theme of contrastContexts) {
    const rings = [
      ...extractRingColors(outlineDecl?.value, theme),
      ...extractRingColors(shadowDecl?.value, theme),
    ];
    if (!rings.length) {
      issues.push({ ...loc, rule: 'tương phản viền', prop: 'outline', value: `${theme} · .pdf-link-hotspot:focus-visible thiếu màu viền hợp lệ` });
      continue;
    }
    if (rings.length >= 2) {
      const pairContrast = contrastParsed(rings[0], rings[1]);
      if (pairContrast == null || pairContrast < 3.0) {
        issues.push({ ...loc, rule: 'tương phản viền', prop: 'outline', value: `${theme} · hai lớp viền focus PDF chỉ đạt ${pairContrast?.toFixed(2) ?? '0'}:1 < 3.0:1` });
      }
    }
    for (const [toneName, pageHex] of pdfPageTones) {
      const pageBg = parseColor(pageHex);
      const bgs = [[toneName, pageBg]];
      if (hotspotColor && hotspotColor.a > 0) bgs.push([`${toneName}+hotspot`, compositeOver(hotspotColor, pageBg)]);
      for (const [bgLabel, bgColor] of bgs) {
        const best = Math.max(...rings.map(r => contrastParsed(r, bgColor) ?? 0));
        if (best < 3.0) {
          issues.push({
            ...loc,
            rule: 'tương phản viền',
            prop: 'outline',
            value: `${theme} · .pdf-link-hotspot:focus-visible trên trang PDF ${bgLabel} = ${best.toFixed(2)}:1 < 3.0:1`,
          });
        }
      }
    }
  }
}

function checkContrast(input, data, issues) {
  const { defs } = data;
  if (!defs.has('--bg-page') || !defs.has('--bg-card')) return;
  const siteOf = name => defs.get(name)?.[0] ?? { file: 'src/styles/tokens/semantic.css', line: 1 };
  const requireRatio = (rule, theme, fgName, bgName, min) => {
    const fgVal = themeColor(defs, fgName, theme);
    const bgVal = themeColor(defs, bgName, theme);
    const ratio = contrastRatio(fgVal, bgVal);
    if (ratio == null || ratio < min) {
      const loc = siteOf(fgName);
      issues.push({
        file: loc.file,
        line: loc.line,
        rule,
        prop: fgName,
        value: `${theme} · ${fgName} (${fgVal}) / ${bgName} (${bgVal}) = ${ratio == null ? 'không phân giải' : ratio.toFixed(2) + ':1'} < ${min.toFixed(1)}:1`,
      });
    }
  };
  const textTokens = defs.has('--due') ? [...contrastTextTokens, '--due'] : contrastTextTokens;
  const surfaces = defs.has('--bg-sidebar') ? [...contrastSurfaces, '--bg-sidebar'] : contrastSurfaces;
  for (const theme of contrastContexts) {
    for (const bg of surfaces) {
      for (const fg of textTokens) requireRatio('tương phản chữ', theme, fg, bg, 4.5);
      requireRatio('tương phản viền', theme, '--border-input', bg, 3.0);
      if (defs.has('--focus-ring')) requireRatio('tương phản viền', theme, '--focus-ring', bg, 3.0);
      for (const mon of monitorGraphicTokens) {
        if (defs.has(mon)) requireRatio('tương phản đồ họa', theme, mon, bg, 3.0);
      }
    }
    for (const bg of surfaces) {
      const baseColor = parseColor(themeColor(defs, bg, theme));
      if (!baseColor || baseColor.a < 1) continue;
      for (const [fgName, softName] of softStatusPairs) {
        if (!defs.has(fgName) || !defs.has(softName)) continue;
        const fgColor = parseColor(themeColor(defs, fgName, theme));
        const softColor = parseColor(themeColor(defs, softName, theme));
        if (!fgColor || !softColor) {
          const loc = siteOf(softName);
          issues.push({ file: loc.file, line: loc.line, rule: 'tương phản chữ', prop: fgName, value: `${theme} · không phân giải ${fgName}/${softName}` });
          continue;
        }
        const comp1 = compositeOver(softColor, baseColor);
        const comp2 = compositeOver(softColor, comp1);
        for (const [layers, comp] of [[1, comp1], [2, comp2]]) {
          const ratio = contrastParsed(fgColor, comp);
          if (ratio == null || ratio < 4.5) {
            const loc = siteOf(fgName);
            issues.push({
              file: loc.file,
              line: loc.line,
              rule: 'tương phản chữ',
              prop: fgName,
              value: `${theme} · ${fgName} trên ${layers}×${softName} (${bg}) = ${ratio?.toFixed(2) ?? '0'}:1 < 4.5:1`,
            });
          }
        }
      }
    }
    if (defs.has('--border')) {
      const inputVal = themeColor(defs, '--border-input', theme);
      const borderVal = themeColor(defs, '--border', theme);
      if (inputVal === borderVal) {
        const loc = siteOf('--border-input');
        issues.push({
          file: loc.file,
          line: loc.line,
          rule: 'tương phản viền',
          prop: '--border-input',
          value: `${theme} · --border-input trùng --border (${inputVal})`,
        });
      }
    }
    if (defs.has('--accent-soft')) {
      for (const fg of contrastSoftTextTokens) requireRatio('tương phản chữ', theme, fg, '--accent-soft', 4.5);
      if (defs.has('--focus-ring')) requireRatio('tương phản viền', theme, '--focus-ring', '--accent-soft', 3.0);
    }
    if (defs.has('--accent-soft-active')) {
      for (const fg of contrastSoftTextTokens) requireRatio('tương phản chữ', theme, fg, '--accent-soft-active', 4.5);
      if (defs.has('--focus-ring')) requireRatio('tương phản viền', theme, '--focus-ring', '--accent-soft-active', 3.0);
    }
    if (defs.has('--surface-active')) {
      requireRatio('tương phản chữ', theme, '--text-primary', '--surface-active', 4.5);
      requireRatio('tương phản chữ', theme, '--text-secondary', '--surface-active', 4.5);
      if (defs.has('--focus-ring')) requireRatio('tương phản viền', theme, '--focus-ring', '--surface-active', 3.0);
    }
    if (defs.has('--btn-primary-fg') && defs.has('--btn-primary-bg')) {
      requireRatio('tương phản chữ', theme, '--btn-primary-fg', '--btn-primary-bg', 4.5);
      if (defs.has('--accent-hover')) requireRatio('tương phản chữ', theme, '--btn-primary-fg', '--accent-hover', 4.5);
      if (defs.has('--accent-active')) requireRatio('tương phản chữ', theme, '--btn-primary-fg', '--accent-active', 4.5);
    }
    if (defs.has('--danger-action-fg') && defs.has('--danger-action')) {
      requireRatio('tương phản chữ', theme, '--danger-action-fg', '--danger-action', 4.5);
      if (defs.has('--danger-hover')) requireRatio('tương phản chữ', theme, '--danger-action-fg', '--danger-hover', 4.5);
      if (defs.has('--danger-active')) requireRatio('tương phản chữ', theme, '--danger-action-fg', '--danger-active', 4.5);
    }
  }
  // Kiểm các nền rgba(...) cứng viết trực tiếp cùng màu chữ trạng thái trong inline style (như PdfReaderToolbar.tsx).
  for (const site of input.styles) {
    const bgMatches = [...site.value.matchAll(/background(?:Color)?\s*:[^,}]*?(rgba\([^)]+\))/gi)];
    const fgMatches = [...site.value.matchAll(/\bcolor\s*:[^,}]*?var\(\s*(--(?:ok|warn|info|danger|accent))\b/gi)];
    if (!bgMatches.length || !fgMatches.length) continue;
    for (const [, rgbaRaw] of bgMatches) {
      const alphaBg = parseColor(rgbaRaw);
      if (!alphaBg) continue;
      for (const [, fgToken] of fgMatches) {
        for (const theme of contrastContexts) {
          const fgColor = parseColor(themeColor(defs, fgToken, theme));
          for (const bg of contrastSurfaces) {
            const base = parseColor(themeColor(defs, bg, theme));
            const ratio = fgColor && base ? contrastParsed(fgColor, compositeOver(alphaBg, base)) : null;
            if (ratio == null || ratio < 4.5) {
              issues.push({
                ...site,
                rule: 'tương phản chữ',
                prop: fgToken,
                value: `${theme} · ${fgToken} trên ${rgbaRaw} (${bg}) = ${ratio?.toFixed(2) ?? '0'}:1 < 4.5:1`,
              });
            }
          }
        }
      }
    }
  }
  checkPdfLinkFocus(data, issues);
}

export async function measure(files, { includeStandardContainer = false, includeStandardMedia = false } = {}) {
  const input = await parseSources(files);
  const issues = [], debts = [], z = [], heights = [];
  const data = tokens(input, issues);
  const records = Object.fromEntries(Object.keys(d2).map(k => [k, []]));
  const debt = (rule, site) => debts.push({ ...site, rule });
  const record = (rule, site, value) => records[rule].push({ ...site, rule, value });
  const exceptions = checkTokens(input, data, issues, debt);
  checkInputBorders(input, data, issues);
  checkGraphicAndZoom(input, data, issues);
  checkContrast(input, data, issues);
  const spaces = { literal: 0, mixed: 0, total: 0 };
  let radiusDeclarations = 0;
  for (const site of input.lint) debt('stylelint', site);
  for (const site of input.styles) debt(site.prop, site);
  for (const site of input.widths) {
    const { hasWidth, standard } = widthValues(site, record, issues);
    const include = site.prop === '@container' ? includeStandardContainer : includeStandardMedia;
    if (hasWidth && (include || !standard)) debt(site.prop, site);
  }
  for (const site of data.decls) {
    const { prop, value, kind } = site;
    if (prop === 'z-index') {
      const token = value.match(/^var\(\s*(--z-[\w-]+)\s*\)$/)?.[1];
      const valid = token && data.defs.get(token)?.every(d => d.kind === 'css' && /^-?\d+$/.test(d.value));
      if (!valid) issues.push({ ...site, rule: 'z-index' });
      z.push({ ...site, valid: Boolean(valid) });
      continue;
    }
    if (prop.startsWith('--z-')) {
      if (kind !== 'css' || !/^-?\d+$/.test(value)) issues.push({ ...site, rule: 'lớp z-index' });
      else record('layers', site, String(Number(value)));
    }
    if (kind !== 'css' && !site.named && (/(?:^|-)color$|^font-size$/.test(prop) || radius.test(prop)) &&
        !/^(?:var\(|inherit$|currentColor$|transparent$|0$)/.test(value)) debt('strict-' + kind, site);
    if (spacing.test(prop)) {
      const literal = !namesIn(value).length;
      const mixed = !literal && /\d/.test(value.replaceAll(/--[\w-]+/g, ''));
      if (kind === 'css') {
        spaces.total++;
        if (literal) spaces.literal++;
        if (mixed) spaces.mixed++;
      }
      if ((literal || mixed) && !resetSpacing(value)) debt(literal ? 'spacing' : 'spacing-mixed', site);
    }
    if (prop === 'min-height' && /^(?:48px|3rem|48)$/.test(resolve(data.defs, value))) {
      heights.push(site);
      if (site.name !== 'min-h-touch') debt('min-height-48', site);
    }
    if (prop === 'transition' || prop === 'transition-property') {
      for (const part of postcss.list.comma(value)) {
        for (const node of parseValue(part).nodes) {
          if (node.type === 'word' && layoutTransitionProp.test(node.value)) {
            issues.push({ ...site, rule: 'chuyển động bố cục', value: node.value.toLowerCase() });
          }
        }
      }
    }
    if (!radius.test(prop) && !motion.test(prop)) continue;
    if (radius.test(prop)) radiusDeclarations++;
    const values = resolveForSite(data.defs, site);
    for (const resolved of values) {
      if (globalValues.test(resolved)) continue;
      if (radius.test(prop)) {
        if (/\bvar\s*\(/i.test(resolved)) { issues.push({ ...site, rule: 'giá trị chưa phân giải', value: resolved }); continue; }
        for (const part of postcss.list.space(resolved.replaceAll('/', ' '))) record('radius', site, part);
      } else {
        motionValues(prop, resolved, (rule, v) => record(rule, site, v), v => issues.push({ ...site, rule: 'giá trị chưa phân giải', value: v }));
      }
    }
    if (motion.test(prop)) {
      const outside = parseValue.stringify(parseValue(value).nodes, node =>
        node.type === 'function' && node.value.toLowerCase() === 'var' ? '' : undefined);
      if (/\d(?:ms|s)\b|\b(?:ease|linear|steps|cubic-bezier)\b/.test(outside)) debt('motion', site);
    }
  }
  const counts = {};
  for (const [key, entries] of Object.entries(records)) {
    counts[key] = new Set(entries.map(e => e.value)).size;
    if (counts[key] > d2[key]) issues.push(...entries);
  }
  if (spaces.literal * 5 > spaces.total) issues.push({ rule: 'spacing > 20%', value: `${spaces.literal}/${spaces.total}` });
  return { ...data, files: input.files, issues, debts, exceptions, counts, records, z, heights, spaces, radiusDeclarations };
}
