import { PNG } from 'pngjs';
import { SaxesParser } from 'saxes';
import { Missing, need } from './common.mjs';

export function parse(xml, pkg) {
  const nodes = [];
  const parser = new SaxesParser();
  let root;
  parser.on('opentag', ({ name, attributes: attr }) => {
    root ??= name;
    if (name !== 'node' || attr.package !== pkg || !attr.class) return;
    const b = attr.bounds?.match(/-?\d+/g)?.map(Number);
    if (b?.length !== 4) return;
    nodes.push({
      label: (attr.text || attr['content-desc'] || '').trim(),
      desc: (attr['content-desc'] || '').trim(), checked: attr.checked === 'true',
      cls: attr.class.split('.').at(-1), b,
      visible: b[2] > b[0] && b[3] > b[1],
      clickable: attr.clickable === 'true' && attr.enabled !== 'false',
    });
  });
  try { parser.write(xml).close(); }
  catch { throw new Missing('XML UI Android không hợp lệ'); }
  need(root === 'hierarchy', 'Thiếu cây UI Android');
  need(nodes.length > 4, 'Không đủ node của gói QA');
  return nodes;
}

export function find(nodes, regex, cls) {
  return nodes.find(n => n.visible && (!cls || n.cls === cls) && regex.test(n.label));
}
export function bounds(nodes, regex, cls) {
  return need(find(nodes, regex, cls), 'Thiếu node ' + regex.source).b;
}

export function overlap(a, b) {
  return Math.min(a[2], b[2]) > Math.max(a[0], b[0])
    ? Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])) : 0;
}

export function measure(nodes, windowDump) {
  const frame = windowDump.match(/(?:type|mType)=statusBars\b[^\n]*?frame=\[(\d+),(\d+)\]\[(\d+),(\d+)\]/i);
  const status = need(frame, 'Thiếu frame statusBars').slice(1).map(Number);
  const sheet = bounds(nodes, /^Điểm yếu$/, 'Dialog');
  const filters = [/^Chuyên đề$/, /^Bài$/].map(rx => bounds(nodes, rx));
  const summary = bounds(nodes, /^\d+ mục · .*câu/);
  const chips = [/^Chuyên đề yếu$/, /^Đúng nhưng chậm$/, /^Hay sai$/].map(rx => bounds(nodes, rx));
  const first = bounds(nodes, /^Đường thở · /, 'TextView');
  const px = {
    status: overlap(status, sheet),
    filterSummary: filters.map(b => overlap(b, summary)),
    chipSummary: chips.map(b => overlap(b, summary)),
    chipFirst: chips.map(b => overlap(b, first)),
  };
  return { sheet, status, filters, summary, chips, first, px,
    bug: Object.values(px).flat().some(v => v > 0) };
}

// Nền chính trên phoneL. Bỏ thanh hệ thống và lấy trung vị nhiều vùng.
export function brightness(buf) {
  const { width, height, data } = PNG.sync.read(buf);
  const samples = [];
  for (let y = Math.floor(height * .12); y < height * .86; y += 18) {
    for (let x = 4; x < width; x += 17) {
      const k = (y * width + x) * 4;
      samples.push(Math.round((data[k] + data[k + 1] + data[k + 2]) / 3));
    }
  }
  return samples.sort((a,b) => a-b)[Math.floor(samples.length / 2)];
}

export function classifyTheme(buf) {
  const v = brightness(buf);
  need(v > 185 || v < 85, 'Chưa xác định nền Android');
  return v > 185 ? 'ivory' : 'dark';
}

// Lề trái Cài đặt trên phoneL, x=18. Màu đối chiếu từ V9-t2 và ảnh baseline.
export function settingsTheme(buf) {
  const { width, height, data } = PNG.sync.read(buf);
  const x = Math.round(width / 60);
  const votes = { ivory: 0, dark: 0 };
  for (let i = 1; i <= 8; i++) {
    const k = (Math.round(height * i / 10) * width + x) * 4;
    const matches = rgb => rgb.every((v, j) => Math.abs(data[k + j] - v) <= 4);
    if (matches([251,249,245])) votes.ivory++;
    if (matches([22,26,32])) votes.dark++;
  }
  return { theme: votes.ivory >= 6 ? 'ivory' : votes.dark >= 6 ? 'dark' : null, votes };
}

// threadtime (có hoặc không có epoch), hoặc time của audit v0.3.0.
export function logEntry(line) {
  return (line.match(/^\s*(?:\d+\.\d+|\d\d-\d\d\s+[\d:.]+)\s+(?<sender>\d+)\s+\d+\s+\w\s+(?<tag>\S+?)\s*:\s*(?<message>.*)$/)
    ?? line.match(/^\d\d-\d\d\s+[\d:.]+\s+\w\/(?<tag>\S+?)\s*\(\s*(?<sender>\d+)\):\s*(?<message>.*)$/))?.groups;
}

export function logSummary(text, name, pid, reopenedPid, marker, markerTag = 'ASH_QA_V9') {
  const app = new Set([pid, reopenedPid].filter(Boolean).map(String));
  const counts = { FORTIFY: 0, fatal: 0, died: 0, ANR: 0 };
  let lines = 0, started = !marker;
  for (const line of text.split(/\r?\n/)) {
    const entry = logEntry(line);
    if (!entry) continue;
    const { sender, tag, message } = entry;
    if (!started) {
      started = tag === markerTag && message === marker;
      continue;
    }
    if (tag === 'am_anr' && message.split(',')[2] === name) {
      counts.ANR++;
    } else if (tag === 'ActivityManager') {
      // Có thể chết ngay khi mở lại, trước lúc pidof chạy được.
      const launch = message.match(/^Start proc (\d+):([^/\s]+)\//);
      if (launch?.[2] === name) app.add(launch[1]);
      const death = message.match(/^Process (\S+) \(pid (\d+)\) has died\b/);
      if (death?.[1] === name && app.has(death[2])) counts.died++;
      else if (message.match(/^ANR in ([^\s(]+)/)?.[1] === name) counts.ANR++;
      else continue;
    } else {
      if (!app.has(sender)) continue;
      if (/\bFORTIFY\b/.test(message)) counts.FORTIFY++;
      if (/\bANR\b/.test(message)) counts.ANR++;
      if (/Fatal signal|\bSIGABRT\b|FATAL EXCEPTION|Abort message/i.test(message)) counts.fatal++;
    }
    lines++;
  }
  need(started, 'Thiếu mốc ' + (markerTag === 'ASH_QA_EXIT' ? 'DIAG-EXIT' : markerTag.replace(/^ASH_QA_/, '')) + ' trong logcat');
  return { package: name, lines, ...counts };
}

// Một vòng -Repeat gồm fast và control. Hai lần chết trong cùng vòng chỉ tính một vòng.
export function v9Summary(trials, repeat) {
  const groups = Object.groupBy(trials, t => t.round);
  const rounds = Array.from({ length: repeat }, (_, i) => {
    const pair = groups[i + 1] ?? [];
    const either = key => pair.some(t => t[key]) ? true
      : pair.length === 2 && pair.every(t => t[key] === false) ? false : null;
    const status = pair.some(t => t.status === 'PRODUCT_BUG_REPRODUCED') ? 'PRODUCT_BUG_REPRODUCED'
      : pair.length === 2 && pair.every(t => t.status === 'PASS') ? 'PASS' : 'NOT_TESTED';
    return { round: i + 1, status, abort: either('abort'), lostChange: either('lostChange') };
  });
  const totals = rows => ({
    abort: rows.filter(t => t.abort).length, lostChange: rows.filter(t => t.lostChange).length,
    notTested: repeat - rows.filter(t => t.status !== 'NOT_TESTED').length,
  });
  const byMode = ['fast','control'].map(mode => {
    const rows = trials.filter(t => t.mode === mode);
    const toBackMs = rows.map(t => t.toBackMs).filter(Number.isFinite);
    return { mode, ...totals(rows), toBackMs };
  });
  return { repeat, ...totals(rounds), rounds, byMode };
}
