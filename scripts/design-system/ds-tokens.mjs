import parseValue from 'postcss-value-parser';
import { deck, imeFile, imeNames, splitTopLevel } from './ds-source.mjs';

export const themes = ['Ivory', 'Hybrid', 'Obsidian'];
export const widthFeature = /(?<![\w-])(?:min-|max-)?(?:width|inline-size)(?![\w-])/i;
export const namesIn = value => [...value.matchAll(/\bvar\s*\(\s*(--[\w-]+)/gi)].map(m => m[1]);
const discreteMedia = new Set([
  'prefers-color-scheme', 'prefers-reduced-motion', 'prefers-contrast', 'forced-colors',
  'orientation', 'hover', 'pointer', 'color-scheme', 'inverted-colors', 'scripting', 'display-mode', 'update',
]);
const mediaTypes = new Set(['screen', 'print', 'speech']);
const rangeFeatures = new Set(['width', 'height', 'inline-size', 'block-size']);
const maxResolveBranches = 64;

// Tách giá trị mặc định của trang khỏi các biến thể cục bộ trong catalog.
export function variant(site) {
  const s = site.context;
  if (site.kind === 'runtime') return 'runtime';
  if (/@(?:media|container|supports)\b|data-ime-open|data-reading-tone|\.dash-wrap/.test(s)) return 'local';
  if (/data-surface-mode=["']uniform/.test(s)) return 'Obsidian';
  if (/data-theme=["']light/.test(s)) return 'Ivory';
  if (s.includes(':where(:root)')) return 'default';
  if (/data-theme=["']dark/.test(s)) return 'dark';
  return 'default';
}

export function definition(defs, name, theme) {
  const entries = defs.get(name) ?? [];
  const variants = theme === 'Ivory' ? ['Ivory'] : [theme, 'dark'];
  for (const mode of [...variants, 'default', 'runtime']) {
    const match = entries.find(d => variant(d) === mode);
    if (match) return match;
  }
}

// Theo chuỗi alias cho bảng catalog mặc định, không chọn khai báo theo thứ tự đọc tệp.
export function resolve(defs, value, theme = 'Hybrid', chain = []) {
  if (!/\bvar\(/i.test(value)) return value;
  return parseValue.stringify(parseValue(value).nodes, node => {
    if (node.type !== 'function' || node.value.toLowerCase() !== 'var') return;
    const name = node.nodes.find(n => n.type === 'word')?.value;
    const d = definition(defs, name, theme);
    if (chain.includes(name) || d?.kind === 'runtime') return parseValue.stringify(node);
    if (d) return resolve(defs, d.value, theme, [...chain, name]);
    const comma = node.nodes.findIndex(n => n.type === 'div' && n.value === ',');
    if (comma < 0) return parseValue.stringify(node);
    return resolve(defs, parseValue.stringify(node.nodes.slice(comma + 1)), theme, chain);
  });
}

// --- Phân giải CSS custom property theo phạm vi tĩnh ---
// Giới hạn phân tích tĩnh: đối chiếu theo cấu trúc selector, theme và điều kiện @media/@supports/@container
// cục bộ (không suy diễn quan hệ cha-con DOM giữa hai selector độc lập, không quy đổi đơn vị động px/rem,
// và không giải SAT biểu thức logic lồng phức tạp). Giá trị không phân giải được báo lỗi thay vì tự nhận mặc định.

function unwrapParens(text) {
  let s = text.trim();
  while (s.startsWith('(') && s.endsWith(')')) {
    let depth = 0, wraps = true;
    for (let i = 0; i < s.length - 1; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') { depth--; if (depth === 0) { wraps = false; break; } }
    }
    if (!wraps) break;
    s = s.slice(1, -1).trim();
  }
  return s;
}

function normExpr(text) {
  return unwrapParens(text).replace(/\s*([:,()])\s*/g, '$1').replace(/\s+/g, ' ').toLowerCase();
}

function splitTopLevelKeyword(text, keyword) {
  const out = [];
  let depth = 0, quote = '', from = 0;
  const lower = text.toLowerCase();
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (quote) { if (quote === c) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (!depth && lower.startsWith(keyword, i)) {
      const before = i === 0 || /[\s)]/.test(text[i - 1]);
      const after = i + keyword.length === text.length || /[\s(]/.test(text[i + keyword.length]);
      if (before && after) {
        out.push(text.slice(from, i).trim());
        from = i + keyword.length;
        i = from - 1;
      }
    }
  }
  out.push(text.slice(from).trim());
  return out.filter(Boolean);
}

function parseDim(raw) {
  const m = raw.trim().match(/^(-?(?:\d*\.)?\d+)([a-z%]+)$/i);
  return m ? { value: Number(m[1]), unit: m[2].toLowerCase() } : null;
}

function extractBounds(clause, scopeKey, bounds) {
  const inner = unwrapParens(clause);
  const addBound = (feat, op, dim) => {
    if (!rangeFeatures.has(feat) || !dim) return;
    bounds.push({ key: `${scopeKey}|${feat}|${dim.unit}`, op, value: dim.value });
  };
  const colon = inner.match(/^(min|max)-(width|height|inline-size|block-size)\s*:\s*([^)]+)$/i);
  if (colon) {
    addBound(colon[2].toLowerCase(), colon[1].toLowerCase() === 'min' ? '>=' : '<=', parseDim(colon[3]));
    return;
  }
  const between = inner.match(/^([^\s<>=]+)\s*(<=?)\s*(width|height|inline-size|block-size)\s*(<=?)\s*([^\s<>=]+)$/i);
  if (between) {
    const feat = between[3].toLowerCase();
    addBound(feat, between[2] === '<=' ? '>=' : '>', parseDim(between[1]));
    addBound(feat, between[4], parseDim(between[5]));
    return;
  }
  const betweenDesc = inner.match(/^([^\s<>=]+)\s*(>=?)\s*(width|height|inline-size|block-size)\s*(>=?)\s*([^\s<>=]+)$/i);
  if (betweenDesc) {
    const feat = betweenDesc[3].toLowerCase();
    addBound(feat, betweenDesc[2] === '>=' ? '<=' : '<', parseDim(betweenDesc[1]));
    addBound(feat, betweenDesc[4], parseDim(betweenDesc[5]));
    return;
  }
  const cmp = inner.match(/^(width|height|inline-size|block-size)\s*(<=|>=|<|>|=)\s*([^\s<>=]+)$/i);
  if (cmp) {
    const feat = cmp[1].toLowerCase(), dim = parseDim(cmp[3]);
    if (cmp[2] === '=') { addBound(feat, '>=', dim); addBound(feat, '<=', dim); }
    else addBound(feat, cmp[2], dim);
    return;
  }
  const rev = inner.match(/^([^\s<>=]+)\s*(<=|>=|<|>|=)\s*(width|height|inline-size|block-size)$/i);
  if (rev) {
    const feat = rev[3].toLowerCase(), dim = parseDim(rev[1]);
    const flip = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' };
    if (rev[2] === '=') { addBound(feat, '>=', dim); addBound(feat, '<=', dim); }
    else addBound(feat, flip[rev[2]], dim);
  }
}

function parseCondition(raw) {
  const m = raw.match(/^@([a-z-]+)\s+([\s\S]+)$/i);
  if (!m) return { kind: 'other', branches: [{ raw: normExpr(raw) }] };
  const kind = m[1].toLowerCase(), body = m[2].trim();
  if (kind === 'attr') {
    const eq = body.match(/^([^=]+)=(.*)$/);
    return { kind: 'attr', branches: [{ attrs: new Map([[eq ? eq[1] : body, eq ? eq[2] : null]]) }] };
  }
  if (kind === 'supports') {
    // Nếu có nhánh OR ở mức đỉnh thì không khẳng định phủ định đơn giản.
    if (splitTopLevelKeyword(body, 'or').length > 1) {
      return { kind: 'supports', branches: [{ pos: new Set([normExpr(body)]), neg: new Set() }] };
    }
    const pos = new Set(), neg = new Set();
    for (const part of splitTopLevelKeyword(body, 'and')) {
      const unp = unwrapParens(part);
      const nm = unp.match(/^not\s+([\s\S]+)$/i);
      if (nm) neg.add(normExpr(nm[1]));
      else pos.add(normExpr(unp));
    }
    return { kind: 'supports', branches: [{ pos, neg }] };
  }
  if (kind === 'container') {
    const cm = body.match(/^(?:(?!not\b)([\w-]+)\s+)?([\s\S]+)$/i);
    const cname = cm?.[1] ?? '';
    const query = (cm?.[2] ?? body).trim();
    const pos = new Set(), neg = new Set(), bounds = [];
    if (splitTopLevelKeyword(query, 'or').length === 1) {
      for (const part of splitTopLevelKeyword(query, 'and')) {
        const unp = unwrapParens(part);
        const nm = unp.match(/^not\s+([\s\S]+)$/i);
        if (nm) neg.add(`${cname}|${normExpr(nm[1])}`);
        else {
          pos.add(`${cname}|${normExpr(unp)}`);
          extractBounds(unp, `container:${cname}`, bounds);
        }
      }
    }
    return { kind: 'container', branches: [{ pos, neg, bounds }] };
  }
  if (kind === 'media') {
    const list = splitTopLevel(body, ',').map(s => s.trim()).filter(Boolean);
    const branches = (list.length ? list : [body]).map(item => {
      const pos = new Set(), neg = new Set(), types = new Set(), discrete = new Map(), bounds = [];
      const wholeUnp = unwrapParens(item);
      const wholeNot = wholeUnp.match(/^not\s+([\s\S]+)$/i);
      if (wholeNot) {
        neg.add(normExpr(wholeNot[1]));
        return { pos, neg, types, discrete, bounds };
      }
      const cleaned = item.replace(/^only\s+/i, '');
      pos.add(normExpr(cleaned));
      for (const part of splitTopLevelKeyword(cleaned, 'and')) {
        const low = part.toLowerCase();
        if (mediaTypes.has(low)) { types.add(low); pos.add(low); continue; }
        const unp = unwrapParens(part);
        const nm = unp.match(/^not\s+([\s\S]+)$/i);
        if (nm) { neg.add(normExpr(nm[1])); continue; }
        pos.add(normExpr(unp));
        const dm = unp.match(/^([a-z-]+)\s*:\s*([^)]+)$/i);
        if (dm && discreteMedia.has(dm[1].toLowerCase())) {
          discrete.set(dm[1].toLowerCase(), dm[2].trim().toLowerCase());
        }
        extractBounds(unp, 'media:', bounds);
      }
      return { pos, neg, types, discrete, bounds };
    });
    return { kind: 'media', branches };
  }
  return { kind, branches: [{ pos: new Set([normExpr(body)]), neg: new Set() }] };
}

const parsedCondCache = new Map();
const getCondition = raw => {
  let c = parsedCondCache.get(raw);
  if (!c) { c = parseCondition(raw); parsedCondCache.set(raw, c); }
  return c;
};

function boundsConflict(list) {
  const limits = new Map();
  for (const b of list) {
    const cur = limits.get(b.key) ?? { min: -Infinity, minInc: true, max: Infinity, maxInc: true };
    if (b.op === '>=' || b.op === '>') {
      if (b.value > cur.min || (b.value === cur.min && b.op === '>')) {
        cur.min = b.value;
        cur.minInc = b.op === '>=';
      }
    } else if (b.op === '<=' || b.op === '<') {
      if (b.value < cur.max || (b.value === cur.max && b.op === '<')) {
        cur.max = b.value;
        cur.maxInc = b.op === '<=';
      }
    }
    limits.set(b.key, cur);
  }
  for (const { min, minInc, max, maxInc } of limits.values()) {
    if (min > max || (min === max && (!minInc || !maxInc))) return true;
  }
  return false;
}

function branchPairConflicts(kind, a, b) {
  if (kind === 'attr') {
    for (const [k, v] of a.attrs) {
      if (v != null && b.attrs.has(k) && b.attrs.get(k) != null && b.attrs.get(k) !== v) return true;
    }
    return false;
  }
  for (const p of a.pos ?? []) if (b.neg?.has(p)) return true;
  for (const p of b.pos ?? []) if (a.neg?.has(p)) return true;
  if (a.types?.size && b.types?.size) {
    for (const t1 of a.types) for (const t2 of b.types) if (t1 !== t2) return true;
  }
  if (a.discrete && b.discrete) {
    for (const [k, v] of a.discrete) if (b.discrete.has(k) && b.discrete.get(k) !== v) return true;
  }
  if (a.bounds?.length && b.bounds?.length && boundsConflict([...a.bounds, ...b.bounds])) return true;
  return false;
}

function pairConflicts(rawA, rawB) {
  const a = getCondition(rawA), b = getCondition(rawB);
  if (a.kind !== b.kind) return false;
  return a.branches.every(ba => b.branches.every(bb => branchPairConflicts(a.kind, ba, bb)));
}

function conditionsConflict(condsA, condsB) {
  if (!condsA.length || !condsB.length) return false;
  for (const a of condsA) for (const b of condsB) if (pairConflicts(a, b)) return true;
  // Kiểm tra tập hợp nhiều điều kiện biên cùng nhóm (ví dụ min-width + max-width ở 2 @media khác nhau).
  const all = [...condsA, ...condsB].map(getCondition);
  const singleMediaBounds = all.filter(c => c.kind === 'media' && c.branches.length === 1).flatMap(c => c.branches[0].bounds);
  if (singleMediaBounds.length > 1 && boundsConflict(singleMediaBounds)) return true;
  const singleContainerBounds = all.filter(c => c.kind === 'container' && c.branches.length === 1).flatMap(c => c.branches[0].bounds);
  if (singleContainerBounds.length > 1 && boundsConflict(singleContainerBounds)) return true;
  return false;
}

function extractExactAttrs(compound) {
  const map = new Map();
  let depth = 0, start = -1;
  for (let i = 0; i < compound.length; i++) {
    const c = compound[i];
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (!depth && c === '[') start = i + 1;
    else if (!depth && c === ']' && start >= 0) {
      const m = compound.slice(start, i).trim().match(/^([\w-]+)\s*=\s*["']?([^"'\]]+)["']?$/);
      if (m) map.set(m[1].toLowerCase(), m[2]);
      start = -1;
    }
  }
  return map;
}

function firstTopCombinator(sel) {
  let depth = 0, quote = '';
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (c === '\\') { i++; continue; }
    if (quote) { if (quote === c) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (!depth && /[\s>+~]/.test(c)) return i;
  }
  return -1;
}

function lastTopCombinator(sel) {
  let depth = 0, quote = '', last = -1;
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (c === '\\') { i++; continue; }
    if (quote) { if (quote === c) quote = ''; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (!depth && /[\s>+~]/.test(c)) last = i;
  }
  return last;
}

function stripRootWrappers(sel) {
  let out = '', i = 0;
  while (i < sel.length) {
    const m = sel.slice(i).match(/^:(?:where|is)\(/i);
    if (m) {
      let depth = 1, j = i + m[0].length, quote = '';
      for (; j < sel.length && depth > 0; j++) {
        const c = sel[j];
        if (c === '\\') { j++; continue; }
        if (quote) { if (quote === c) quote = ''; continue; }
        if (c === '"' || c === "'") quote = c;
        else if (c === '(') depth++;
        else if (c === ')') depth--;
      }
      const chunk = sel.slice(i, j);
      if (!/:root\b/i.test(chunk)) out += chunk;
      i = j;
    } else {
      out += sel[i++];
    }
  }
  return out;
}

function isRootCompound(part) {
  let s = stripRootWrappers(part.trim());
  s = s.replace(/\[(?:data-theme|data-surface-mode|data-ime-open)(?:=[^\]]*)?\]/gi, '');
  s = s.replace(/(?::root|\bhtml\b)/gi, '');
  return s.trim() === '';
}

function extractRootAttrs(part) {
  const attrs = [];
  for (const m of part.matchAll(/\[(data-(?!theme\b|surface-mode\b)[\w-]+)(?:\s*=\s*["']?([^"'\]]+)["']?)?\]/gi)) {
    attrs.push(`@attr ${m[1].toLowerCase()}${m[2] != null ? '=' + m[2] : ''}`);
  }
  return attrs;
}

function parseBranch(rawSel, baseConds) {
  const sel = rawSel.trim() || ':root';
  const hasUniform = /\[data-surface-mode\s*=\s*["']?uniform["']?\]/i.test(sel);
  const hasHybrid = /\[data-surface-mode\s*=\s*["']?hybrid["']?\]/i.test(sel);
  const hasLight = /\[data-theme\s*=\s*["']?light["']?\]|meta\[name=["']color-scheme["']\]\[content=["']light["']\]/i.test(sel);
  const hasDark = /\[data-theme\s*=\s*["']?dark["']?\]|meta\[name=["']color-scheme["']\]\[content=["']dark["']\]/i.test(sel);
  let branchThemes = themes, themeRank = 1;
  if (hasUniform) { branchThemes = ['Obsidian']; themeRank = 3; }
  else if (hasHybrid) { branchThemes = ['Hybrid']; themeRank = 3; }
  else if (hasLight) { branchThemes = ['Ivory']; themeRank = 3; }
  else if (hasDark) { branchThemes = ['Hybrid', 'Obsidian']; themeRank = 2; }
  if (sel.includes(':where(:root)') && !hasLight && !hasDark && !hasUniform && !hasHybrid) themeRank = 0;

  const comb = firstTopCombinator(sel);
  let isRoot = false, target = sel, extraConds = [];
  if (comb < 0) {
    if (isRootCompound(sel)) {
      isRoot = true;
      target = '';
      extraConds = extractRootAttrs(sel);
    }
  } else {
    const head = sel.slice(0, comb).trim();
    const rest = sel.slice(comb).replace(/^[\s>+~]+/, '').trim();
    if (isRootCompound(head) && rest) {
      target = rest;
      extraConds = extractRootAttrs(head);
    }
  }
  const lastComb = target ? lastTopCombinator(target) : -1;
  const lastSegment = target ? target.slice(lastComb + 1) : '';
  return {
    isRoot,
    target,
    themes: branchThemes,
    themeRank,
    conds: [...baseConds, ...extraConds],
    attrs: extractExactAttrs(lastSegment),
  };
}

const branchCache = new WeakMap();
function branchesOf(site) {
  if (site.kind === 'runtime') {
    return [{ isRoot: true, target: '', themes, themeRank: -1, conds: [], attrs: new Map() }];
  }
  let cached = branchCache.get(site);
  if (cached) return cached;
  const baseConds = site.scope?.conditions ?? [];
  const rawSelector = site.scope?.selector ?? '';
  const items = rawSelector ? splitTopLevel(rawSelector, ',').map(s => s.trim()).filter(Boolean) : [':root'];
  cached = (items.length ? items : [':root']).map(sel => parseBranch(sel, baseConds));
  branchCache.set(site, cached);
  return cached;
}

function attrsConflict(a, b) {
  for (const [k, v] of a) if (b.has(k) && b.get(k) !== v) return true;
  return false;
}

function selectorRelation(defBranch, useTarget, useAttrs) {
  if (defBranch.isRoot) return { kind: useTarget ? 'ancestor' : 'same', rank: 1 };
  if (!useTarget) return null;
  if (defBranch.target === useTarget) return { kind: 'same', rank: 4 };
  if (!useTarget.startsWith(defBranch.target)) return null;
  const next = useTarget[defBranch.target.length];
  if (next === '.' || next === ':' || next === '[') {
    if (attrsConflict(defBranch.attrs, useAttrs)) return null;
    return { kind: 'same', rank: 3 };
  }
  if (next === ' ' || next === '>') {
    const tail = useTarget.slice(defBranch.target.length).trimStart();
    if (tail.startsWith('+') || tail.startsWith('~')) return null;
    return { kind: 'ancestor', rank: 2 };
  }
  return null;
}

const condsSubset = (sub, sup) => sub.every(c => sup.includes(c));
const mergeConds = (a, b) => [...new Set([...a, ...b])];

function compareRank(a, b) {
  if (a.selRank !== b.selRank) return a.selRank - b.selRank;
  if (a.targetLen !== b.targetLen) return a.targetLen - b.targetLen;
  if (a.condLen !== b.condLen) return a.condLen - b.condLen;
  if (a.themeRank !== b.themeRank) return a.themeRank - b.themeRank;
  if (a.def.file === b.def.file) return (a.def.line ?? 0) - (b.def.line ?? 0);
  return a.def.file < b.def.file ? -1 : a.def.file > b.def.file ? 1 : 0;
}

function winningDef(defs, name, state) {
  let best = null;
  for (const def of defs.get(name) ?? []) {
    for (const br of branchesOf(def)) {
      if (!br.themes.includes(state.theme)) continue;
      if (!condsSubset(br.conds, state.conds)) continue;
      const rel = selectorRelation(br, state.target, state.attrs);
      if (!rel) continue;
      const cand = { def, br, rel, selRank: rel.rank, targetLen: br.target.length, condLen: br.conds.length, themeRank: br.themeRank };
      if (!best || compareRank(cand, best) > 0) best = cand;
    }
  }
  return best;
}

function conditionalOverrides(defs, name, state, chosen, baseWinner, meta) {
  const out = [];
  const seen = new Set();
  for (const def of defs.get(name) ?? []) {
    for (const br of branchesOf(def)) {
      if (!br.themes.includes(state.theme)) continue;
      if (condsSubset(br.conds, state.conds)) continue;
      const rel = selectorRelation(br, state.target, state.attrs);
      if (!rel) continue;
      if (conditionsConflict(br.conds, state.conds)) continue;
      const nextConds = mergeConds(state.conds, br.conds);
      if (nextConds.length > 6) continue;
      const extState = { ...state, conds: nextConds };
      const win = winningDef(defs, name, extState);
      if (!win || win.def !== def || (baseWinner && win.def === baseWinner.def)) continue;
      // Giữ nhất quán mọi khai báo đã chọn trước đó trên cùng đường đi/biểu thức.
      let consistent = true;
      for (const prev of chosen) {
        if (conditionsConflict(br.conds, prev.state.conds)) { consistent = false; break; }
        const recheck = winningDef(defs, prev.name, { ...prev.state, conds: mergeConds(prev.state.conds, br.conds) });
        if (!recheck || recheck.def !== prev.def) { consistent = false; break; }
      }
      if (!consistent) {
        if (meta) meta.blocked = true;
        continue;
      }
      const sig = `${def.file}:${def.line}:${nextConds.slice().sort().join('&')}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        out.push({ winner: win, state: extState });
      }
    }
  }
  return out;
}

// Kiểm tra vòng cục bộ và xuyên điều kiện tương thích, không ghép điều kiện loại trừ hoặc selector/theme khác nhau.
function checkCycles(defs, issues) {
  const reported = new Set();
  const done = new Set();
  function walk(name, state, pathNames, chosen) {
    let blocked = false;
    const win = winningDef(defs, name, state);
    if (win && win.def.kind !== 'runtime') {
      if (step(name, win, state, pathNames, chosen)) blocked = true;
    }
    const meta = { blocked: false };
    const ovs = conditionalOverrides(defs, name, state, chosen, win, meta);
    if (meta.blocked) blocked = true;
    for (const ov of ovs) {
      if (step(name, ov.winner, ov.state, pathNames, chosen)) blocked = true;
    }
    return blocked;
  }
  function step(name, win, state, pathNames, chosen) {
    const idx = chosen.findIndex(c => c.def === win.def);
    if (idx >= 0) {
      if (!reported.has(win.def)) {
        reported.add(win.def);
        issues.push({ ...win.def, rule: 'var() vòng', value: [...pathNames.slice(idx), name].join(' → ') });
      }
      return false;
    }
    const key = `${state.theme}|${state.target}|${state.conds.slice().sort().join('&')}|${name}`;
    if (done.has(key)) return false;
    const nextTarget = win.rel.kind === 'same' ? state.target : (win.br.isRoot ? '' : win.br.target);
    const nextAttrs = win.rel.kind === 'same' ? state.attrs : win.br.attrs;
    const evalState = { theme: state.theme, target: nextTarget, attrs: nextAttrs, conds: state.conds };
    const nextPath = [...pathNames, name];
    const nextChosen = [...chosen, { name, def: win.def, state }];
    let blocked = false;
    for (const dep of namesIn(win.def.value)) {
      if (walk(dep, evalState, nextPath, nextChosen)) blocked = true;
    }
    if (!blocked) done.add(key);
    return blocked;
  }
  for (const [name, entries] of defs) {
    for (const def of entries) {
      if (def.kind === 'runtime') continue;
      for (const br of branchesOf(def)) {
        for (const theme of br.themes) {
          const state = { theme, target: br.isRoot ? '' : br.target, attrs: br.attrs, conds: br.conds };
          const win = winningDef(defs, name, state);
          if (win && win.def === def) step(name, win, state, [], []);
        }
      }
    }
  }
}

function resolveExpr(defs, value, state, chain, chosen, allowComponentFallback) {
  if (!/\bvar\(/i.test(value)) return [{ text: value, state, chosen }];
  const parsed = parseValue(value);
  let acc = [{ text: '', state, chosen }];
  for (const node of parsed.nodes) {
    const nextAcc = [];
    if (node.type !== 'function') {
      const piece = parseValue.stringify(node);
      for (const item of acc) nextAcc.push({ ...item, text: item.text + piece });
    } else if (node.value.toLowerCase() !== 'var') {
      const inner = parseValue.stringify(node.nodes);
      for (const item of acc) {
        const sub = resolveExpr(defs, inner, item.state, chain, item.chosen, allowComponentFallback);
        for (const s of sub) {
          nextAcc.push({ text: item.text + `${node.value}(${s.text})`, state: s.state, chosen: s.chosen });
          if (nextAcc.length >= maxResolveBranches) break;
        }
        if (nextAcc.length >= maxResolveBranches) break;
      }
    } else {
      const name = node.nodes.find(n => n.type === 'word')?.value;
      const comma = node.nodes.findIndex(n => n.type === 'div' && n.value === ',');
      const fallback = comma >= 0 ? parseValue.stringify(node.nodes.slice(comma + 1)) : null;
      const rawVar = parseValue.stringify(node);
      for (const item of acc) {
        if (!name || chain.includes(name)) {
          nextAcc.push({ ...item, text: item.text + rawVar });
          continue;
        }
        const base = winningDef(defs, name, item.state);
        const extras = conditionalOverrides(defs, name, item.state, item.chosen, base);
        const options = [];
        if (base) options.push({ winner: base, state: item.state });
        for (const ov of extras) options.push(ov);
        if (!options.length && allowComponentFallback && !item.state.target) {
          for (const def of defs.get(name) ?? []) {
            for (const br of branchesOf(def)) {
              if (!br.themes.includes(item.state.theme) || br.isRoot) continue;
              if (conditionsConflict(br.conds, item.state.conds)) continue;
              const nextConds = mergeConds(item.state.conds, br.conds);
              options.push({
                winner: { def, br, rel: { kind: 'same', rank: 4 } },
                state: { theme: item.state.theme, target: br.target, attrs: br.attrs, conds: nextConds },
                restoreTarget: item.state.target,
                restoreAttrs: item.state.attrs,
              });
            }
          }
        }
        if (options.length) {
          for (const opt of options) {
            if (opt.winner.def.kind === 'runtime') {
              nextAcc.push({ text: item.text + rawVar, state: opt.state, chosen: item.chosen });
              continue;
            }
            const evalTarget = opt.winner.rel.kind === 'same' ? opt.state.target : (opt.winner.br.isRoot ? '' : opt.winner.br.target);
            const evalAttrs = opt.winner.rel.kind === 'same' ? opt.state.attrs : opt.winner.br.attrs;
            const evalState = { theme: opt.state.theme, target: evalTarget, attrs: evalAttrs, conds: opt.state.conds };
            const nextChosen = [...item.chosen, { name, def: opt.winner.def, state: opt.state }];
            const sub = resolveExpr(defs, opt.winner.def.value, evalState, [...chain, name], nextChosen, allowComponentFallback);
            const backTarget = opt.restoreTarget ?? opt.state.target;
            const backAttrs = opt.restoreAttrs ?? opt.state.attrs;
            for (const s of sub) {
              nextAcc.push({
                text: item.text + s.text,
                state: { theme: s.state.theme, target: backTarget, attrs: backAttrs, conds: s.state.conds },
                chosen: s.chosen,
              });
              if (nextAcc.length >= maxResolveBranches) break;
            }
            if (nextAcc.length >= maxResolveBranches) break;
          }
          if (!base && fallback != null && nextAcc.length < maxResolveBranches) {
            const sub = resolveExpr(defs, fallback, item.state, chain, item.chosen, allowComponentFallback);
            for (const s of sub) {
              nextAcc.push({ text: item.text + s.text, state: s.state, chosen: s.chosen });
              if (nextAcc.length >= maxResolveBranches) break;
            }
          }
        } else if (fallback != null) {
          const sub = resolveExpr(defs, fallback, item.state, chain, item.chosen, allowComponentFallback);
          for (const s of sub) {
            nextAcc.push({ text: item.text + s.text, state: s.state, chosen: s.chosen });
            if (nextAcc.length >= maxResolveBranches) break;
          }
        } else {
          nextAcc.push({ ...item, text: item.text + rawVar });
        }
        if (nextAcc.length >= maxResolveBranches) break;
      }
    }
    acc = nextAcc;
  }
  return acc;
}

export function resolveForSite(defs, site) {
  if (!/\bvar\(/i.test(site.value)) return new Set([site.value]);
  const results = new Set();
  if (site.kind === 'css') {
    for (const br of branchesOf(site)) {
      for (const theme of br.themes) {
        const state = { theme, target: br.isRoot ? '' : br.target, attrs: br.attrs, conds: br.conds };
        for (const r of resolveExpr(defs, site.value, state, [], [], false)) results.add(r.text);
      }
    }
  } else {
    for (const theme of themes) {
      const state = { theme, target: '', attrs: new Map(), conds: [] };
      for (const r of resolveExpr(defs, site.value, state, [], [], true)) results.add(r.text);
    }
  }
  return results;
}

// Giữ nguyên dấu _ bên trong tên custom property (--a_b), đổi _ còn lại thành khoảng trắng theo Tailwind v4.
const decodeTwValue = raw => raw.replace(/--[\w-]+|\\_|_/g, s => s.startsWith('--') ? s : s === '_' ? ' ' : '_');

function parseShorthandVar(inner, allowHint = false) {
  if (!inner || splitTopLevel(inner, ';').length !== 1) return null;
  let hint = null, expr = inner;
  if (allowHint) {
    const colon = splitTopLevel(inner, ':');
    if (colon.length === 2) {
      if (!/^[a-z-]+$/.test(colon[0])) return null;
      [hint, expr] = colon;
    } else if (colon.length !== 1) return null;
  }
  if (!/^--[\w-]+(?:,[\s\S]*)?$/.test(expr)) return null;
  return { hint, expr };
}

function stripHint(raw) {
  const m = raw.match(/^([a-z-]+):([\s\S]+)$/);
  return m ? { type: m[1], value: m[2] } : { type: null, value: raw };
}

function candidate(term) {
  const parts = splitTopLevel(term, ':');
  const base = parts.pop();
  if (!base || parts.some(v => !/^(?:[\w@*-]+(?:\[.+\]|\(.+\))?|\[.+\])(?:\/[\w-]+)?$/.test(v))) return;
  const slash = splitTopLevel(base.replace(/^!|!$/g, ''), '/');
  if (!slash.length || slash.length > 2) return;
  const [name, modifier] = slash;
  if (!name) return;
  let expanded = name;
  if (name.endsWith(')')) {
    const open = name.indexOf('-(');
    if (open > 0) {
      const prefix = name.slice(0, open);
      if (/^-?[\w-]+$/.test(prefix)) {
        const parsed = parseShorthandVar(name.slice(open + 2, -1), true);
        if (parsed) expanded = `${prefix}-[${parsed.hint ? parsed.hint + ':' : ''}var(${parsed.expr})]`;
      }
    }
  }
  let expandedModifier = modifier;
  if (modifier?.startsWith('(') && modifier.endsWith(')')) {
    const parsed = parseShorthandVar(modifier.slice(1, -1), false);
    if (parsed) expandedModifier = `var(${parsed.expr})`;
  }
  return { variants: parts, name, expanded, modifier, expandedModifier };
}

const typeUtilities = new Set([
  'text-caption', 'text-label', 'text-body', 'text-reading',
  'text-title', 'text-subhead', 'text-headline', 'text-display', 'text-hero',
]);

const namedRadius = {
  '': '4px',
  none: '0',
  xs: '2px',
  sm: '4px',
  md: '6px',
  lg: '8px',
  xl: '12px',
  '2xl': '16px',
  '3xl': '24px',
  '4xl': '32px',
  full: '999px',
};

function utilities(input, use) {
  const declarations = [];
  const classes = [];
  const mapped = new Map();
  for (const site of input.classes) {
    const references = new Set();
    mapped.set(site, references);
    for (const term of site.value.replace(/inline\(["']([^"']*)["']\)/g, '$1').split(/\s+/)) {
      if (!term) continue;
      const parsed = candidate(term);
      if (!parsed) continue;
      const { variants, name, expanded, modifier, expandedModifier } = parsed;
      const item = { ...site, kind: 'utility', value: term, name };
      const add = (prop, value) => declarations.push({ ...item, prop, value });
      const tokenRefs = new Set();
      if (/^(?:[\w-]+-\[|\[[\w-]+:)/.test(expanded)) {
        for (const key of namesIn(decodeTwValue(expanded))) tokenRefs.add(key);
      }
      if (expandedModifier) {
        for (const key of namesIn(decodeTwValue(expandedModifier))) tokenRefs.add(key);
      }
      for (const variant of variants) {
        const vm = variant.match(/^[\w-]+-\((.+)\)(?:\/[\w-]+)?$/);
        if (vm) {
          const vp = parseShorthandVar(vm[1], false);
          if (vp) for (const key of namesIn(decodeTwValue(`var(${vp.expr})`))) tokenRefs.add(key);
        }
      }
      if (name === 'min-h-touch') tokenRefs.add('--spacing-touch');
      if (typeUtilities.has(name)) {
        const role = name.slice(5);
        tokenRefs.add(`--text-${role}`);
        tokenRefs.add(`--text-${role}--line-height`);
      }
      for (const key of tokenRefs) {
        references.add(key);
        use(key, item);
      }
      if (site.prop === '@source' && (name === 'min-h-touch' || typeUtilities.has(name))) continue;
      classes.push(item);
      for (const variant of variants) {
        const namedMedia = variant.match(/^(?:not-)?(?:(?:min|max)-)?(sm|xl|2xl)$/i);
        if (namedMedia) {
          const width = ({ sm: '640px', xl: '1280px', '2xl': '1536px' })[namedMedia[1].toLowerCase()];
          input.widths.push({ ...item, prop: '@media', value: `(width: ${width})` });
          continue;
        }
        const negatedStdMedia = variant.match(/^not-(?:(?:min|max)-)?(md|lg)$/i);
        if (negatedStdMedia) {
          const width = ({ md: '768px', lg: '1024px' })[negatedStdMedia[1].toLowerCase()];
          input.widths.push({ ...item, prop: '@media', value: `not (width >= ${width})` });
          continue;
        }
        const namedContainer = variant.match(/^(?:not-)?@(?:(?:min|max)-)?(3xs|2xs|xs|sm|md|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl)(?:\/[\w-]+)?$/i);
        if (namedContainer) {
          const width = ({
            '3xs': '16rem', '2xs': '18rem', xs: '20rem', sm: '24rem', md: '28rem', lg: '32rem',
            xl: '36rem', '2xl': '42rem', '3xl': '48rem', '4xl': '56rem', '5xl': '64rem', '6xl': '72rem', '7xl': '80rem',
          })[namedContainer[1].toLowerCase()];
          input.widths.push({ ...item, prop: '@container', value: `(width: ${width})` });
          continue;
        }
        const match = variant.match(/^(?:not-)?(?:(@)(?:(?:min|max)-)?|(?:min|max)-)\[([^\]]+)\](?:\/[\w-]+)?$/i);
        if (match) {
          const { value: rawWidth } = stripHint(decodeTwValue(match[2]).trim());
          if (/^(?:(?:\d*\.)?\d+[a-z%]+|(?:calc|min|max|clamp|var|env)\(.+\))$/i.test(rawWidth)) {
            input.widths.push({ ...item, prop: match[1] ? '@container' : '@media', value: `(width: ${rawWidth})` });
          }
          continue;
        }
        const arbAt = variant.match(/^(?:not-)?\[@(media|container)([^\]]+)\](?:\/[\w-]+)?$/i);
        if (arbAt) {
          const val = decodeTwValue(arbAt[2]).trim();
          if (widthFeature.test(val)) {
            input.widths.push({ ...item, prop: '@' + arbAt[1].toLowerCase(), value: val });
          }
        }
      }

      const css = decodeTwValue(expanded);
      const arbitrary = css.match(/^\[([\w-]+):(.+)\]$/);
      const offset = css.match(/^-?(p|m|gap|space)(?:[trblxyse]|-[xy])?-\[(.+)\]$/);
      if (arbitrary) add(arbitrary[1].toLowerCase(), arbitrary[2].trim());
      else if (offset) add(({ p: 'padding', m: 'margin', gap: 'gap', space: 'gap' })[offset[1]], stripHint(offset[2]).value);
      else if (/^-?z-/.test(name)) {
        const token = expanded.match(/^z-\[(?:(?:integer|number):)?var\((--[\w-]+)\)\]$/);
        add('z-index', token ? `var(${token[1]})` : name);
      } else if (/^min-h-(?:12|\[48px\]|\[3rem\]|touch)$/.test(name)) add('min-height', '48px');
      else if (/^duration-\d+$/.test(name)) add('transition-duration', name.slice(9) + 'ms');
      else if (/^ease-(?:linear|in|out|in-out)$/.test(name)) add('transition-timing-function', name);
      else {
        const namedRounded = name.match(/^rounded(?:-(?:s|e|t|r|b|l|ss|se|ee|es|tl|tr|br|bl))?(?:-(none|xs|sm|md|lg|xl|2xl|3xl|4xl|full))?$/);
        if (namedRounded) {
          declarations.push({ ...item, prop: 'border-radius', value: namedRadius[namedRounded[1] ?? ''], named: true });
          continue;
        }
        const custom = css.match(/^(rounded(?:-[a-z]+)?|duration|ease|text|min-h|bg|border)-\[(.+)\]$/);
        if (custom) {
          const [, prefix, raw] = custom;
          const { type, value: val } = stripHint(raw);
          if (prefix.startsWith('rounded')) add('border-radius', val);
          else if (prefix === 'duration') add('transition-duration', val);
          else if (prefix === 'ease') add('transition-timing-function', val);
          else if (prefix === 'min-h') add('min-height', val);
          else if (prefix === 'text' && (type === 'length' || /^(?:\d*\.)?\d+(?:r?em|px|pt|%)$/.test(val))) add('font-size', val);
          else if ((prefix === 'text' && type === 'color') || /^(?:rgba?|hsla?|oklch)\(/i.test(val)) add('color', val);
        }
      }
    }
  }
  return { declarations, classes, mapped };
}

export function tokens(input, issues) {
  const defs = new Map(), uses = new Map(), live = new Set();
  function append(map, name, site) {
    if (!map.has(name)) map.set(name, []);
    map.get(name).push(site);
  }
  function use(name, site) {
    append(uses, name, site);
    if (!site.prop.startsWith('--')) live.add(name);
  }
  for (const site of input.decls) {
    if (site.prop.startsWith('--')) append(defs, site.prop, site);
  }
  for (const name of imeNames) {
    const writes = input.runtime.filter(d => d.prop === name);
    if (writes.length !== 1 || defs.has(name)) issues.push({ rule: 'IME.setProperty', file: imeFile, value: name });
    else append(defs, name, { ...writes[0], kind: 'runtime' });
  }
  checkCycles(defs, issues);
  const { declarations, classes, mapped } = utilities(input, use);
  for (const site of input.text) {
    for (const name of namesIn(site.value)) if (!mapped.get(site)?.has(name)) use(name, site);
  }

  // Chỉ tính token dùng gián tiếp khi có đường dẫn tới nơi tiêu thụ thật.
  for (const name of live) {
    for (const d of defs.get(name) ?? []) for (const dep of namesIn(d.value)) live.add(dep);
  }
  for (const [name, entries] of defs) {
    if (!live.has(name)) issues.push({ ...entries[0], rule: 'unused', value: name });
  }
  if (!defs.get('--deck-teal')?.some(d => d.file === deck + 'clozeReview.css') ||
      !uses.get('--deck-teal')?.some(d => d.file === deck + 'FlashcardsView.tsx' && d.context.endsWith(' > cssVar'))) {
    issues.push({ rule: 'CSS → TSX', file: deck + 'FlashcardsView.tsx', value: '--deck-teal' });
  }
  return { defs, uses, classes, decls: [...input.decls, ...declarations] };
}
