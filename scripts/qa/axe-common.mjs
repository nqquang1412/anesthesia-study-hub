import fs from 'node:fs';
import path from 'node:path';
import { Missing, need, plain, save, screens, seedHash, themes } from './common.mjs';

export const axeVersion = '4.14.1';
export const deviceReason = 'NP05J: NOT_TESTED (allowlist không có CDP)';
const groups = {
  A: ['wcag2a', 'wcag21a', 'wcag22a'],
  AA: ['wcag2aa', 'wcag21aa', 'wcag22aa'],
  'best-practice': ['best-practice'],
};
const levels = Object.keys(groups);
export const options = {
  runOnly: { type: 'tag', values: Object.values(groups).flat() },
  resultTypes: ['violations', 'incomplete'],
};

export function loadAxe() {
  const dir = path.join(import.meta.dirname, 'node_modules/axe-core');
  const { version } = JSON.parse(fs.readFileSync(plain(path.join(dir, 'package.json')), 'utf8'));
  const source = fs.readFileSync(plain(path.join(dir, 'axe.min.js')), 'utf8');
  need(version === axeVersion && source.startsWith('/*! axe v' + version + '\n'), 'Cần axe-core 4.14.1 cục bộ trong scripts/qa');
  return source;
}

// Chạy trong WebView. Chỉ trả số liệu và mẫu giới hạn, không trả HTML, node hay lỗi thô.
export async function auditDocument(theme, screen, version, config, hash) {
  const viewport = () => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio });
  const before = viewport();
  const correctState = () => {
    const d = document.documentElement.dataset;
    const mode = d.theme === 'light' ? 'ivory' : d.theme === 'dark'
      ? (d.surfaceMode === 'uniform' ? 'obsidian' : 'hybrid') : null;
    if (mode !== theme || !before.width || !before.height || !before.dpr) return false;
    const choices = [...document.querySelectorAll('button.option-btn')];
    if (screen === 'question') return choices.length > 0 && choices.every(b => !b.disabled && b.ariaChecked !== 'true');
    if (screen === 'explanation') return choices.length > 0 && choices.every(b => b.disabled)
      && choices.some(b => b.ariaChecked === 'true')
      && !!document.querySelector('.option-card.is-done .option-rationale')
      && !!document.querySelector('[data-testid="study-verdict"]');
    return true;
  };
  if (!correctState()) return { error: 'state' };
  if (window.axe?.version !== version) return { error: 'version' };
  let body, overflow;
  if (screen === 'empty-preflight') {
    const dialogs = document.querySelectorAll('dialog.restore-preflight[open]');
    if (dialogs.length !== 1) return { error: 'empty', dialogs: dialogs.length };
    const dialog = dialogs[0];
    body = dialog.querySelector('[data-testid="restore-preflight-body"]');
    const meta = dialog.querySelector('[data-testid="restore-preflight-meta"]')?.textContent ?? '';
    const checks = {
      visible: !!body?.getClientRects().length, empty: !!body?.textContent.includes('Kho hiện tại trống'),
      noCheckbox: !dialog.querySelector('input[type="checkbox"]'),
      zip: meta.includes('ash_ui_audit_seed.zip'), hash: meta.includes(hash),
    };
    if (!Object.values(checks).every(Boolean)) return { error: 'empty', checks };
    const { scrollHeight, clientHeight } = body;
    overflow = { scrollHeight, clientHeight };
    if (!(scrollHeight > clientHeight && clientHeight > 0)) return { error: 'overflow', overflow };
    // Chỉ giữ tham chiếu trong WebView để phân biệt vùng cuộn với các phần tử khác.
    config = { ...config, elementRef: true, resultTypes: [...config.resultTypes, 'passes'] };
  }
  const result = await window.axe.run(document, config);
  if (!correctState() || JSON.stringify(before) !== JSON.stringify(viewport())) return { error: 'state' };
  const short = value => {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (/<[^>]*>|(?:bearer|token|password|client[_ -]?secret)/i.test(text)) return '[đã ẩn]';
    return text.length <= 200 ? text : text.slice(0, 199).replace(/[\uD800-\uDBFF]$/, '') + '…';
  };
  const data = {
    viewport: before,
    violations: result.violations.map(({ id, tags, nodes }) => ({
      id, tags, nodeCount: nodes.length,
      samples: nodes.slice(0, 3).map(n => ({
        selector: short(n.target.flat(Infinity).join(' >>> ')), failureSummary: short(n.failureSummary),
      })),
    })),
    incomplete: result.incomplete.map(({ id, nodes }) => ({ id, nodeCount: nodes.length })),
  };
  if (body) {
    if (!body.isConnected || body.scrollHeight !== overflow.scrollHeight || body.clientHeight !== overflow.clientHeight)
      return { error: 'state' };
    const rule = 'scrollable-region-focusable';
    const status = ['violations', 'incomplete', 'passes'].find(group =>
      result[group]?.some(r => r.id === rule && r.nodes.some(n => n.element === body)));
    data.preflight = { ...overflow, rule, ruleStatus: status ?? 'NOT_TESTED' };
  }
  return data;
}

export class AxeMissing extends Missing {}
const errors = {
  state: 'Màn, theme hoặc viewport không ổn định',
  version: 'Phiên bản axe trong WebView không khớp',
  empty: 'Chưa xác minh được kho trống, ZIP và SHA-256',
  overflow: 'Vùng cuộn preflight chưa tràn dọc',
};

export async function scan(evaluate, cell, source, probe = 'true') {
  const args = [cell.theme, cell.screen, axeVersion, options, seedHash.slice(0, 12)].map(x => JSON.stringify(x));
  // Kiểm lại ngay trong lệnh tiêm để tránh trang đổi giữa lúc chọn và lúc đo.
  const expression = 'if (' + probe + ') {\n' + source + '\n;(' + auditDocument + ')(' + args.join(',') +
    ')\n} else { ({ error: "state" }) }';
  let value, timer;
  try {
    value = await Promise.race([
      evaluate({ expression, awaitPromise: true, returnByValue: true, silent: true, timeout: 45000 }),
      new Promise((_, reject) => { timer = setTimeout(reject, 50000); }),
    ]);
  } catch {
    throw new AxeMissing('Không chạy được axe qua CDP hoặc đã hết thời gian chờ');
  } finally { clearTimeout(timer); }
  if (value?.error && Object.hasOwn(errors, value.error)) {
    const details = [errors[value.error]];
    if (value.error === 'empty') {
      if (Number.isSafeInteger(value.dialogs)) details.push('dialogs=' + value.dialogs);
      for (const k of ['visible', 'empty', 'noCheckbox', 'zip', 'hash']) {
        if (typeof value.checks?.[k] === 'boolean') details.push(k + '=' + value.checks[k]);
      }
    }
    const { scrollHeight, clientHeight } = value.overflow ?? {};
    const overflow = value.error === 'overflow' && [scrollHeight, clientHeight].every(Number.isSafeInteger);
    if (overflow) details.push('scrollHeight=' + scrollHeight, 'clientHeight=' + clientHeight);
    const error = new AxeMissing(details.join(' · '));
    if (overflow) error.overflow = { scrollHeight, clientHeight };
    throw error;
  }
  const { width, height, dpr } = value?.viewport ?? {};
  if (![width, height, dpr].every(n => Number.isFinite(n) && n > 0) ||
      !Array.isArray(value.violations) || !Array.isArray(value.incomplete))
    throw new AxeMissing('Runtime.evaluate không trả kết quả axe hợp lệ');
  const { violations, incomplete, preflight } = value;
  const counts = { A: 0, AA: 0, 'best-practice': 0 };
  for (const rule of [...violations, ...incomplete]) {
    if (!/^[\w-]+$/.test(rule?.id ?? '') || !Number.isSafeInteger(rule.nodeCount) || rule.nodeCount < 1)
      throw new AxeMissing('Rule thiếu ID hoặc số node hợp lệ');
  }
  for (const rule of violations) {
    if (!Array.isArray(rule.tags)) throw new AxeMissing('Rule thiếu tag phân loại');
    const level = levels.find(g => groups[g].some(t => rule.tags.includes(t)));
    if (!level) throw new AxeMissing('Rule thiếu tag phân loại');
    counts[level]++;
    rule.level = level;
  }
  return { viewport: { width, height, dpr }, counts, violations, incomplete, ...(preflight && { preflight }) };
}

const key = row => row.screen === 'empty-preflight' ? row.screen + '-' + row.theme : row.theme + '-' + row.screen;
const pending = (theme, screen) => ({ theme, screen, status: 'NOT_TESTED', reason: 'Chưa đến mốc đo' });
export function axeReport(target, empty = false) {
  const cells = themes.flatMap(theme => Object.keys(screens).map(screen => pending(theme, screen)));
  need(cells.length === 36 && new Set(cells.map(key)).size === 36, 'Matrix phải có 36 ô khác nhau');
  return { version: axeVersion, cells, tested: 0, counts: null, rules: [],
    ...(target === 'avd' && { NP05J: { status: 'NOT_TESTED', reason: 'allowlist không có CDP' } }),
    ...(target === 'win' && empty && { preflight: pending('ivory', 'empty-preflight') }) };
}

export function recordAxe(c, row, data) {
  const report = c.result.axe;
  need(row && !row.counts && (row === report.preflight || report.cells.includes(row)), 'Ô Axe không hợp lệ hoặc đã ghi');
  const missingRule = row === report.preflight && (!data.preflight?.ruleStatus || data.preflight.ruleStatus === 'NOT_TESTED');
  const reason = 'Đo preflight · ruleStatus=NOT_TESTED · Chưa xác nhận được rule trên chính vùng cuộn';
  save(path.join(c.folder, key(row) + '.json'), missingRule ? { ...data, status: 'NOT_TESTED', reason } : data);
  row.status = 'TESTED';
  delete row.reason;
  row.counts = { ...data.counts, incomplete: data.incomplete.length };
  if (row === report.preflight) {
    Object.assign(row, data.preflight);
    if (missingRule) Object.assign(row, { status: 'NOT_TESTED', reason });
  } else {
    report.tested++;
    report.counts ??= { A: 0, AA: 0, 'best-practice': 0, incomplete: 0 };
    for (const level of Object.keys(report.counts)) report.counts[level] += row.counts[level];
    for (const rule of [...data.violations, ...data.incomplete]) {
      const level = rule.level ?? 'incomplete';
      let total = report.rules.find(r => r.id === rule.id && r.level === level);
      if (!total) {
        total = { id: rule.id, level, cells: 0, nodes: 0 };
        report.rules.push(total);
      }
      total.cells++;
      total.nodes += rule.nodeCount;
    }
  }
  c.step(key(row), { status: row.status });
}

const violationsA = report => (report.counts?.A ?? 0) + (report.preflight?.counts?.A ?? 0);

export function axeFailed(report) {
  if (violationsA(report)) return true;
  need(report.tested === 36 && report.cells.every(row => row.status === 'TESTED'), 'Axe chỉ đo được ' + report.tested + '/36 ô');
  need(report.preflight?.status !== 'NOT_TESTED', report.preflight?.reason);
  return false;
}

// Giữ bằng chứng mức A ngay cả khi preflight hoặc bước khôi phục sau đó lỗi.
export function axeFailure(r, status, reason) {
  const count = violationsA(r.axe);
  if (!count) return Object.assign(r, { status, reason });
  if (status === 'HARNESS_ERROR') r.harnessError = reason;
  r.status = 'PRODUCT_BUG_REPRODUCED';
  r.reason = reason + ' · Đã có ' + count + ' lượt vi phạm mức A';
}

// Lỗi Playwright và adb có thể chứa HTML, trích đoạn câu hỏi hoặc thông tin thiết bị.
export function axeReason(r, error) {
  if (error instanceof AxeMissing) return error.message;
  if (r.axe.tested < 36) return 'Axe chỉ đo được ' + r.axe.tested + '/36 ô · kiểm tra môi trường QA và bước cuối';
  return r.axe.preflight?.reason ?? 'Không hoàn tất kiểm tra hoặc dọn dẹp Axe';
}

export function axeSummary({ key: folder, axe }) {
  const md = ['', '## ' + folder + ' · axe-core ' + axe.version + ' · ' + axe.tested + '/36 ô', '',
    'Số rule **A / AA / best-practice / incomplete**. Các mục incomplete cần rà thủ công.', '',
    '| Màn | ' + themes.join(' | ') + ' |', '|---|' + '---:|'.repeat(themes.length)];
  const rows = [['type','theme','screen','status',...levels,'incomplete','reason','ruleId','level','cells','nodes']];
  const link = (row, label) => '[' + label + '](' + folder + '/' + key(row) + '.json)';
  for (const [screen, [title]] of Object.entries(screens)) {
    const columns = themes.map(theme => {
      const row = axe.cells.find(c => c.theme === theme && c.screen === screen);
      const counts = [...levels, 'incomplete'].map(k => row.counts?.[k]);
      rows.push(['cell',theme,screen,row.status,...counts,row.reason,'','','','']);
      return link(row, row.counts ? counts.join(' / ') : 'NOT_TESTED');
    });
    md.push('| ' + [title, ...columns].join(' | ') + ' |');
  }
  md.push('', '### Tổng theo rule', '', '| Rule | Nhóm | Số ô | Số node |', '|---|---|---:|---:|');
  for (const r of axe.rules) {
    md.push('| ' + [r.id, r.level, r.cells, r.nodes].join(' | ') + ' |');
    rows.push(['rule','','','','','','','','',r.id,r.level,r.cells,r.nodes]);
  }
  if (!axe.tested) md.push('', 'Chưa có số liệu vi phạm.');
  else md.push('', 'Số lượt vi phạm mức A trên các ô đã đo · ' + axe.counts.A);
  for (const row of axe.cells.filter(r => r.reason)) md.push('', '- ' + key(row) + ' · ' + row.reason);
  if (axe.NP05J) {
    md.push('', deviceReason);
    rows.push(['scope','','NP05J','NOT_TESTED','','','','',axe.NP05J.reason,'','','','']);
  }
  const p = axe.preflight;
  if (p) md.push('', '### Preflight kho trống · ngoài 36 ô', '',
    link(p, 'scrollable-region-focusable') + ' · ' + (p.ruleStatus ?? p.status) + (p.reason ? ' · ' + p.reason : '') +
    (p.scrollHeight != null ? ' · scrollHeight ' + p.scrollHeight + ' / clientHeight ' + p.clientHeight : '') +
    (p.counts ? ' · ' + p.counts.A + ' rule mức A trên toàn trang' : ''));
  const csv = rows.map(row => row.map(v => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(',')).join('\r\n');
  return { md, csv: '\ufeff' + csv + '\r\n' };
}

export function finishAxe(dir, result, csv = axeSummary(result).csv) {
  const folder = path.join(dir, result.key);
  fs.mkdirSync(folder, { recursive: true });
  const { cells, preflight } = result.axe;
  for (const row of preflight ? [...cells, preflight] : cells) {
    if (!row.counts) save(path.join(folder, key(row) + '.json'), row);
  }
  fs.writeFileSync(path.join(folder, 'summary.csv'), csv);
}
