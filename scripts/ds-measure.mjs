import postcss from 'postcss';
import parseValue from 'postcss-value-parser';
import { parseSources, settings } from './ds-source.mjs';
import { namesIn, resolve, resolveForSite, themes, tokens, variant } from './ds-tokens.mjs';

export const d2 = { media: 6, container: 24, radius: 19, duration: 10, easing: 3, layers: 9 };
const primitive = 'src/styles/tokens/primitives.css';
const spacing = /^(?:margin|padding)(?:-|$)|^(?:row-|column-)?gap$/;
const radius = /^border(?:-[a-z-]+)?-radius$/;
const motion = /^(?:transition|animation)(?:-(?:duration|timing-function))?$/;
const globalValues = /^(?:inherit|initial|unset|revert|revert-layer|none)$/;
const width = /\b(?:min-|max-)?width\b/i;
const dimension = /(?:\d*\.)?\d+(?:[a-z]+|%)\b/gi;
const graphicOnlyToken = /^--(?:coral|monitor-[\w-]+)$/;
const contrastContexts = [...themes, 'paper'];
const contrastSurfaces = ['--bg-page', '--bg-card', '--bg-recessed', '--bg-raised'];
const contrastTextTokens = [
  '--text-primary', '--text-secondary', '--text-muted',
  '--accent', '--accent-hover', '--accent-on-soft',
  '--ok', '--warn', '--info', '--danger',
];
const contrastSoftTextTokens = ['--accent-on-soft', '--text-primary', '--text-secondary', '--text-muted'];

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

function widthValues(site, record, issues) {
  const rule = site.prop.slice(1);
  for (const condition of site.value.split(/[()]/).filter(c => width.test(c))) {
    const values = condition.match(dimension) ?? [];
    if (!values.length) issues.push({ ...site, rule: 'width chưa phân giải' });
    for (const value of values) record(rule, site, value);
  }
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

function contrastRatio(fgRaw, bgRaw) {
  const fg = parseColor(fgRaw);
  const bg = parseColor(bgRaw);
  if (!fg || !bg || bg.a < 1) return null;
  const over = {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
  };
  const lum = c => [c.r, c.g, c.b].reduce((sum, v, i) => {
    const n = v / 255;
    return sum + (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i];
  }, 0);
  const [low, high] = [lum(over), lum(bg)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

function themeColor(defs, name, theme) {
  if (theme === 'paper') {
    const local = (defs.get(name) ?? []).find(d => d.context.includes('.ash-paper-surface') && variant(d) === 'Ivory');
    if (local) return resolve(defs, local.value, 'Ivory');
    theme = 'Hybrid';
  }
  return resolve(defs, `var(${name})`, theme);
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

function checkContrast(data, issues) {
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
  for (const theme of contrastContexts) {
    for (const bg of contrastSurfaces) {
      for (const fg of textTokens) requireRatio('tương phản chữ', theme, fg, bg, 4.5);
      requireRatio('tương phản viền', theme, '--border-input', bg, 3.0);
      if (defs.has('--focus-ring')) requireRatio('tương phản viền', theme, '--focus-ring', bg, 3.0);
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
    if (defs.has('--btn-primary-fg') && defs.has('--btn-primary-bg')) {
      requireRatio('tương phản chữ', theme, '--btn-primary-fg', '--btn-primary-bg', 4.5);
      if (defs.has('--accent-hover')) requireRatio('tương phản chữ', theme, '--btn-primary-fg', '--accent-hover', 4.5);
    }
    if (defs.has('--danger-action-fg') && defs.has('--danger-action')) {
      requireRatio('tương phản chữ', theme, '--danger-action-fg', '--danger-action', 4.5);
      if (defs.has('--danger-hover')) requireRatio('tương phản chữ', theme, '--danger-action-fg', '--danger-hover', 4.5);
    }
  }
}

export async function measure(files) {
  const input = await parseSources(files);
  const issues = [], debts = [], z = [], heights = [];
  const data = tokens(input, issues);
  const records = Object.fromEntries(Object.keys(d2).map(k => [k, []]));
  const debt = (rule, site) => debts.push({ ...site, rule });
  const record = (rule, site, value) => records[rule].push({ ...site, rule, value });
  const exceptions = checkTokens(input, data, issues, debt);
  checkGraphicAndZoom(input, data, issues);
  checkContrast(data, issues);
  const spaces = { literal: 0, mixed: 0, total: 0 };
  let radiusDeclarations = 0;
  for (const site of input.lint) debt('stylelint', site);
  for (const site of input.styles) debt(site.prop, site);
  for (const site of input.widths) {
    widthValues(site, record, issues);
    if (width.test(site.value)) debt(site.prop, site);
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
