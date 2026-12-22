import postcss from 'postcss';
import parseValue from 'postcss-value-parser';
import { parseSources, settings } from './ds-source.mjs';
import { namesIn, resolve, resolveForSite, tokens, widthFeature } from './ds-tokens.mjs';

export const d2 = { media: 6, container: 24, radius: 19, duration: 10, easing: 3, layers: 9 };
export const containerScale = new Set(['17rem', '36rem', '50rem']);
export const mediaScale = new Set(['375px', '480px', '600px', '768px', '900px', '1024px']);
const primitive = 'src/styles/tokens/primitives.css';
const spacing = /^(?:margin|padding)(?:-|$)|^(?:row-|column-)?gap$/;
const radius = /^border(?:-[a-z-]+)?-radius$/;
const motion = /^(?:transition|animation)(?:-(?:duration|timing-function))?$/;
const globalValues = /^(?:inherit|initial|unset|revert|revert-layer|none)$/;
const dimToken = '(?:\\d*\\.)?\\d+(?:[a-z]+|%)';
const dimension = new RegExp(`(?<![\\w.-])-?${dimToken}(?![\\w-])`, 'gi');
const standardWidthSingle = /^width\s*(?:<|>=)\s*(\d+(?:px|rem))$/;
const standardWidthRange = /^(\d+(?:px|rem))\s*<=\s*width\s*<\s*(\d+(?:px|rem))$/;
const containerParamsRe = /^(?:([a-z][a-z0-9_-]*)\s+)?\(\s*([^()]+?)\s*\)$/;
const forbiddenContainerNames = new Set(['not', 'and', 'or', 'none', 'style']);
const allowedMediaFeature = /^(?:pointer|any-pointer|hover|any-hover|orientation|prefers-[a-z-]+)(?:\s*:\s*[a-z0-9-]+)?$/;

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
  const trimmed = rawParams.trim();
  if (!trimmed) return false;

  if (prop === '@container') {
    const match = trimmed.match(containerParamsRe);
    if (!match) return false;
    const [, name, inner] = match;
    if (name && forbiddenContainerNames.has(name)) return false;
    return isStandardWidthExpr(inner.trim(), containerScale);
  }

  if (prop === '@media') {
    const branches = trimmed.split(',');
    let widthBranches = 0;
    for (const rawBranch of branches) {
      const branch = rawBranch.trim();
      if (!branch) return false;
      const clauses = branch.split(/\s+and\s+/);
      let branchWidthCount = 0;
      for (const rawClause of clauses) {
        const match = rawClause.trim().match(/^\(\s*([^()]+?)\s*\)$/);
        if (!match) return false;
        const inner = match[1].trim();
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

export async function measure(files, { includeStandardContainer = false, includeStandardMedia = false } = {}) {
  const input = await parseSources(files);
  const issues = [], debts = [], z = [], heights = [];
  const data = tokens(input, issues);
  const records = Object.fromEntries(Object.keys(d2).map(k => [k, []]));
  const debt = (rule, site) => debts.push({ ...site, rule });
  const record = (rule, site, value) => records[rule].push({ ...site, rule, value });
  const exceptions = checkTokens(input, data, issues, debt);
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
    if (kind !== 'css' && (/(?:^|-)color$|^font-size$/.test(prop) || radius.test(prop)) &&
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
