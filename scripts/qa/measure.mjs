import { PNG } from 'pngjs';
import { need } from './common.mjs';

export function parse(xml, pkg) {
  const nodes = [];
  need(xml.includes('</hierarchy>'), 'Thiếu cây UI Android');
  for (const m of xml.matchAll(/<node\b([^>]+)>/g)) {
    const attr = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map(x => [x[1], x[2]]));
    if (attr.package !== pkg) continue;
    const b = attr.bounds?.match(/-?\d+/g)?.map(Number);
    if (b?.length !== 4) continue;
    nodes.push({
      label: (attr.text || attr['content-desc'] || '').trim().replaceAll('&amp;', '&'),
      cls: attr.class.split('.').at(-1), b,
      visible: b[2] > b[0] && b[3] > b[1],
      clickable: attr.clickable === 'true' && attr.enabled !== 'false',
    });
  }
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

export function logSummary(text, name, pid) {
  const counts = { FORTIFY: 0, fatal: 0, died: 0, ANR: 0 };
  let lines = 0;
  for (const line of text.split('\n')) {
    if (!line.includes(name) && !new RegExp('^\\S+\\s+' + pid + '\\s+').test(line)) continue;
    lines++;
    if (/FORTIFY/.test(line)) counts.FORTIFY++;
    if (/Fatal signal|FATAL EXCEPTION|Abort message/i.test(line)) counts.fatal++;
    if (/has died|am_proc_died/.test(line)) counts.died++;
    if (/ANR in/.test(line)) counts.ANR++;
  }
  return { package: name, lines, ...counts };
}
