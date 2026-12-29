import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { need, plain } from './common.mjs';
import { deltaE2000 } from './sysbar-measure.mjs';
import { digest, now, opaquePng, outputDir, PNG, write } from './baseline-common.mjs';
import { maskChange, validMask } from './masks.mjs';
import { alignPalette } from './palette-shift.mjs';

// linear và lab không export. Công thức D65 từ scripts/qa/shared/sysbar-measure.mjs,
// lập bảng tuyến tính 256 mức để dùng lại trên ảnh lớn.
const linear = Array.from({ length: 256 }, (_, channel) => {
  const x = channel / 255;
  return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4;
});
const f = t => t > (6/29)**3 ? Math.cbrt(t) : t*(29/6)**2/3 + 4/29;
export function lab(r, g, b) {
  r = linear[r]; g = linear[g]; b = linear[b];
  const x = f((.4124564*r + .3575761*g + .1804375*b)/.95047);
  const y = f(.2126729*r + .7151522*g + .072175*b);
  const z = f((.0193339*r + .119192*g + .9503041*b)/1.08883);
  return [116*y-16, 500*(x-y), 200*(y-z)];
}

// 0 = so bình thường, 1 = đã che, 2 = vượt ngưỡng. Hai hình chữ nhật
// giao nhau chỉ bỏ một lần, kể cả khi đến từ hai manifest khác nhau.
function unionMask(width, height, lists) {
  const flags = new Uint8Array(width * height);
  for (const rects of lists) {
    need(Array.isArray(rects), 'Sai vùng che trong manifest');
    for (const rect of rects) {
      need(validMask(rect, width, height), 'Sai vùng che trong manifest');
      const { x, y, width: w, height: h } = rect;
      for (let row = y; row < y + h; row++) {
        const start = row * width + x;
        flags.fill(1, start, start + w);
      }
    }
  }
  return flags;
}

function measure(base, head, { threshold, maxRatio, inclusive }, pair) {
  const { width, height, data: a } = base;
  const b = head.data, pixels = width * height;
  let count = 0, changed = 0, max = 0, left = width, top = height, right = -1, bottom = -1;
  const flags = unionMask(width, height, pair.map(({ cell }) => cell.masks));
  const change = maskChange(...pair, width, height);
  let scrollbarPixels = 0, outsideScrollbar = false;
  let deltas, maskedPixels = 0;
  const cache = new Map();
  for (let i = 0, p = 0; i < a.length; i += 4, p++) {
    if (flags[p] === 1) { maskedPixels++; continue; }
    const x = a.readUIntBE(i, 3), y = b.readUIntBE(i, 3);
    if (x === y && !(inclusive && threshold === 0)) continue;
    const pair = x * 16777216 + y;
    let de = cache.get(pair);
    if (de === undefined) {
      de = deltaE2000(lab(a[i],a[i+1],a[i+2]), lab(b[i],b[i+1],b[i+2]));
      if (cache.size < 32768) cache.set(pair, de);
    }
    if (x !== y) {
      deltas ??= new Float64Array(pixels);
      deltas[changed++] = de;
      max = Math.max(max, de);
    }
    // Điều kiện FSRS luôn xét ΔE ≥ 2 ngoài hợp mask, kể cả khi CLI đổi
    // ngưỡng đối chứng. Không trừ thanh cuộn khỏi số đếm hay bản đồ.
    if (change?.mode && de >= 2) {
      if (p % width >= change.left && p < change.bottom * width) scrollbarPixels++;
      else outsideScrollbar = true;
    }
    if (inclusive ? de < threshold : de <= threshold) continue;
    flags[p] = 2;
    count++;
    const col = p % width, row = Math.floor(p / width);
    left = Math.min(left, col); right = Math.max(right, col);
    top = Math.min(top, row); bottom = Math.max(bottom, row);
  }
  // Nearest rank chỉ tính các pixel được so, kể cả số 0 không lưu trong deltas.
  const comparedPixels = pixels - maskedPixels, maskedRatio = maskedPixels / pixels;
  const index = Math.ceil(99 * comparedPixels / 100) - 1 - (comparedPixels - changed);
  const p99 = index < 0 ? 0 : deltas.subarray(0, changed).sort()[index];
  const ratio = comparedPixels ? count / comparedPixels : null;
  let fsrsWrapRejected = change?.rejected;
  if (change?.mode === 'cross-commit') {
    if (outsideScrollbar) fsrsWrapRejected = 'pixels-outside-scrollbar';
    else if (ratio > maxRatio) fsrsWrapRejected = 'ratio';
  }
  const fsrsWrap = change?.mode && !fsrsWrapRejected
    ? { mode: change.mode, dy: change.dy, scrollbarPixels } : undefined;
  const maskWarning = !change ? null : fsrsWrap ? 'FSRS_LINE_WRAP' : 'MASK_CHANGED';
  const status = !comparedPixels ? 'NO_UNMASKED_PIXELS'
    : maskWarning === 'MASK_CHANGED' || ratio > maxRatio ? 'DIFF' : changed || count ? 'WITHIN' : 'SAME';
  const bbox = count ? { left, top, right, bottom } : null;
  return { metrics: { status, width, height, pixels, maskedPixels, maskedRatio, comparedPixels,
    changed, count, ratio, max: comparedPixels ? max : null, p99: comparedPixels ? p99 : null, bbox,
    fsrsWrap, fsrsWrapRejected }, maskWarning, flags };
}

// Hai khung trong cùng lần mở dùng chung vùng che. Luôn so pixel gốc,
// không căn toolbar và không dùng dung sai tỷ lệ của báo cáo Matrix.
export function captureDifference(base, head, cell) {
  need(base.width === head.width && base.height === head.height && base.iccSha256 === head.iccSha256, 'png');
  const { metrics } = measure(base, head, { threshold: 2, inclusive: true, maxRatio: 0 }, [{ cell }, { cell }]);
  need(metrics.comparedPixels > 0, 'mask');
  return metrics.count;
}

function compare(base, head, report, pair, donor) {
  const { width, height, data: a } = base;
  const sample = (a, b) => measure(a, b, report, pair);
  const raw = sample(base, head);
  const standard = report.inclusive && report.threshold === 2 && report.maxRatio === .001;
  const sameProfile = base.iccSha256 === head.iccSha256 &&
    pair.every(({ cell }) => cell.iccSha256 === undefined || cell.iccSha256 === base.iccSha256);
  const aligned = report.useMasks && standard && sameProfile && alignPalette(pair, donor, raw, base, head, sample);
  const { metrics, maskWarning, flags } = aligned || raw;
  if (!aligned && metrics.status === 'DIFF' && pair.every(e => e.manifest?.platform === 'win' && e.cell.screen === 'palette') &&
      ['refSha','exeSha256'].some(k => pair[0].manifest[k] !== pair[1].manifest[k])) {
    metrics.paletteShiftRejected = !standard ? 'custom-threshold' : !sameProfile ? 'icc-mismatch' : 'cross-commit';
  }
  let map;
  if (metrics.count) {
    const data = Buffer.allocUnsafe(a.length);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      if (flags[p] === 1) {
        const stripe = (p % width + Math.floor(p / width)) % 8 < 4 ? 115 : 185;
        data[i] = data[i+1] = data[i+2] = stripe;
      } else if (flags[p] === 2) {
        data[i] = 255;
        data[i+1] = data[i+2] = 0;
      } else {
        for (let c = 0; c < 3; c++) data[i+c] = 170 + Math.round(a[i+c]/3);
      }
      data[i+3] = 255;
    }
    map = PNG.sync.write({ width, height, data });
  }
  return { metrics, maskWarning, map };
}

function inventory(arg) {
  const root = plain(path.resolve(arg)), files = new Map(), expected = new Set(), hashes = new Map(), sources = [];
  const masks = new Map(), scrollUnstable = new Set();
  need(!/[\\/]data[\\/]secrets(?:[\\/]|$)/i.test(root), 'Sai thư mục ảnh');
  for (const sub of ['', 'win', 'avd']) {
    const dir = plain(path.join(root, sub));
    if (sub && !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!/\.png$/i.test(item.name)) continue;
      need(item.isFile() && !files.has(item.name), 'Tên PNG trùng hoặc tệp liên kết');
      files.set(item.name, plain(path.join(dir, item.name)));
    }
    const manifest = plain(path.join(dir, 'manifest.json'));
    if (!fs.existsSync(manifest)) continue;
    const bytes = fs.readFileSync(manifest);
    const source = JSON.parse(bytes);
    const { refSha, cells } = source;
    const manifestSha256 = digest(bytes);
    sources.push({ folder: sub || '.', refSha: /^[a-f0-9]{40}$/.test(refSha) ? refSha : null, manifestSha256 });
    need(Array.isArray(cells), 'Sai manifest');
    for (const c of cells) {
      need(typeof c.file === 'string' && /^[\w.-]+\.png$/i.test(c.file) && !expected.has(c.file), 'Sai manifest');
      expected.add(c.file);
      if (Object.hasOwn(c, 'sha256') || c.status === 'PASS') hashes.set(c.file, c.sha256);
      if (Object.hasOwn(c, 'masks')) {
        // inventory ghép tên ở cả thư mục gốc, win/ và avd/. Không cho
        // manifest ở một thư mục cung cấp mask FSRS cho PNG ở thư mục khác.
        const localPng = files.get(c.file) === path.join(dir, c.file);
        masks.set(c.file, { manifest: source, cell: c, manifestSha256, localPng });
      }
      if (c.scrollUnstable === true) scrollUnstable.add(c.file);
    }
  }
  return { files, expected, hashes, sources, masks, scrollUnstable };
}

function read(input, name, row, side) {
  const bytes = fs.readFileSync(input.files.get(name));
  const hash = row[side + 'Sha256'] = digest(bytes);
  need(!input.hashes.has(name) || input.hashes.get(name) === hash, 'Sai SHA-256 so với manifest');
  const image = opaquePng(bytes);
  row[side + 'Size'] = [image.width, image.height];
  return image;
}

function layoutDonor(input, file) {
  const entry = input?.masks.get(file);
  if (!entry?.cell.paletteLayout || !input.files.has(file)) return;
  if (digest(fs.readFileSync(input.files.get(file))) === entry.cell.sha256) return entry;
}

function markdown(report) {
  const { threshold, maxRatio, inclusive, rows, errors, exitCode, base, head } = report;
  const refs = list => list.map(s => s.refSha ?? '?').join(', ') || 'không có manifest';
  const fmt = n => n == null ? '—' : Number(n.toPrecision(7));
  const lines = ['# So ảnh ΔE2000', '', 'Nền ' + refs(base) + ' → đối chiếu ' + refs(head), '',
    'ΔE ' + (inclusive ? '≥ ' : '> ') + threshold + ' · tỷ lệ tối đa ' + maxRatio + ' mỗi ảnh · mã thoát ' + exitCode,
    report.useMasks ? 'Che hợp vùng nền và đích. Tỷ lệ lệch tính trên phần còn lại.' : 'Tắt vùng che (--no-masks).',
    '', '| PNG | Trạng thái | Cỡ nền → đích | Pixel che | Tỷ lệ che | Pixel vượt ngưỡng | Tỷ lệ lệch | Max | p99 | Hộp (x,y) | Bản đồ | Ghi chú |',
    '|---|---|---|---:|---:|---:|---:|---:|---:|---|---|---|'];
  for (const row of rows) {
    const { file, status, baseSize, headSize, count, ratio, max, p99, bbox: b, map } = row;
    const box = b ? [b.left,b.top].join(',') + ' → ' + [b.right,b.bottom].join(',') : '—';
    const sizes = [baseSize, headSize].map(s => s?.join('×') ?? '—').join(' → ');
    const link = map ? '[PNG](maps/' + encodeURIComponent(file).replaceAll(')', '%29') + ')' : '—';
    lines.push('| ' + [file.replaceAll('|','\\|'), status ?? 'Lỗi đọc', sizes, row.maskedPixels ?? '—',
      fmt(row.maskedRatio), count ?? '—', fmt(ratio), fmt(max), fmt(p99), box, link,
      row.warnings.join(', ') || '—'].join(' | ') + ' |');
  }
  for (const row of rows.filter(r => r.fsrsWrap)) {
    const { mode, dy, scrollbarPixels } = row.fsrsWrap;
    lines.push('', '- **FSRS_LINE_WRAP** · ' + row.file + ' · mode ' + mode + ' · dy ' + dy +
      ' px · thanh cuộn ' + scrollbarPixels + ' px. Cần rà thanh FSRS trên PNG gốc và đối chứng --no-masks.');
  }
  for (const row of rows.filter(r => r.fsrsWrapRejected)) {
    lines.push('', '- ' + row.file + ' · từ chối FSRS_LINE_WRAP · ' + row.fsrsWrapRejected +
      (row.ratio > maxRatio ? ' · tỷ lệ vượt max-ratio' : '') + '.');
  }
  for (const row of rows.filter(r => r.paletteShift)) {
    const { raw, mode, headSampleDy, outsideCount, layoutSource, integer, edgeDy } = row.paletteShift;
    const edges = integer ? integer.count + ' → ' + row.count + ' px (căn viền ' + edgeDy + ' px)' : row.count + ' px';
    lines.push('', '- **PALETTE_SUBPIXEL_SHIFT** · ' + row.file + ' · ' + mode + ' · lấy mẫu head tại y' +
      (headSampleDy > 0 ? '+1' : '-1') + ' trong toolbar · ' + raw.count + ' → ' + edges +
      ' · ngoài toolbar ' + outsideCount + ' px · nguồn hình học ' + layoutSource +
      '. Bảng và bản đồ dùng số sau khi căn. Cần rà chữ và viền trên PNG gốc.');
  }
  for (const row of rows.filter(r => r.paletteShiftRejected)) {
    const reason = row.paletteShiftRejected === 'custom-threshold' ? 'ngưỡng tùy chỉnh tắt căn Palette'
      : row.paletteShiftRejected === 'icc-mismatch' ? 'hồ sơ ICC không khớp' : 'chưa đủ điều kiện căn Palette';
    lines.push('', '- ' + row.file + ' · ' + row.paletteShiftRejected + ' · giữ DIFF gốc vì ' + reason + '.');
  }
  for (const e of errors) lines.push('', '- ' + (e.file ?? '') + ' ' + e.reason);
  return lines.join('\n') + '\n';
}

export function runDiff(argv) {
  const str = { type: 'string' };
  const { values: args } = parseArgs({ args: argv, options: {
    base: str, head: str, out: str, threshold: str, 'max-ratio': str, 'palette-layout': str,
    inclusive: { type: 'boolean' }, strict: { type: 'boolean' },
    'no-masks': { type: 'boolean', default: false },
  } });
  need(!(args.strict && args.inclusive), 'Chỉ chọn một trong --strict và --inclusive');
  const threshold = Number(args.threshold ?? 2), maxRatio = Number(args['max-ratio'] ?? .001);
  need(args.base && args.head && args.out && args.threshold?.trim() !== '' && args['max-ratio']?.trim() !== '' &&
    Number.isFinite(threshold) && threshold >= 0 && maxRatio >= 0 && maxRatio <= 1, 'Sai tham số');
  const base = inventory(args.base), head = inventory(args.head);
  const donor = args['palette-layout'] ? inventory(args['palette-layout']) : null;
  const inputs = { base, head }, sides = Object.keys(inputs);
  const names = new Set([...base.files.keys(), ...head.files.keys(), ...base.expected, ...head.expected]);
  const out = outputDir(args.out);
  const report = { createdAt: now(), threshold, maxRatio, inclusive: !args.strict, base: base.sources, head: head.sources,
    paletteLayout: donor?.sources ?? null,
    useMasks: !args['no-masks'], rows: [], errors: [],
    totals: { SAME: 0, WITHIN: 0, DIFF: 0, MISSING: 0, SIZE: 0, NO_UNMASKED_PIXELS: 0 } };
  const { rows, totals, errors } = report;
  let environmentError = false;
  if (!names.size) errors.push({ reason: 'Không có PNG để so.' });
  for (const file of [...names].sort()) {
    const row = { file, maskedPixels: null, maskedRatio: null, warnings: [] };
    rows.push(row);
    const unstable = sides.filter(side => inputs[side].scrollUnstable.has(file));
    if (unstable.length) {
      row.scrollUnstableSides = unstable;
      row.warnings.push('SCROLL_UNSTABLE');
    }
    const absent = sides.filter(side => !inputs[side].files.has(file));
    if (absent.length) Object.assign(row, { status: 'MISSING', missing: absent });
    else {
      try {
        const a = read(base, file, row, 'base'), b = read(head, file, row, 'head');
        if (a.width !== b.width || a.height !== b.height) row.status = 'SIZE';
        else {
          if (a.iccSha256 !== b.iccSha256) row.warnings.push('COLOR_PROFILE_CHANGED');
          const pair = sides.map(side => {
            const entry = inputs[side].masks.get(file);
            if (report.useMasks && entry) return entry;
            if (report.useMasks) row.warnings.push('MASKS_MISSING_' + side.toUpperCase());
            return { cell: { masks: [] } };
          });
          const { metrics, maskWarning, map } = compare(a, b, report, pair, layoutDonor(donor, file));
          Object.assign(row, metrics);
          if (row.paletteShift) row.warnings.push('PALETTE_SUBPIXEL_SHIFT');
          if (maskWarning) row.warnings.push(maskWarning);
          if (row.maskedRatio > .1) row.warnings.push('MASK_LARGE');
          if (!row.comparedPixels) row.warnings.push('NO_UNMASKED_PIXELS');
          if (map) {
            const folder = path.join(out, 'maps');
            if (!fs.existsSync(folder)) fs.mkdirSync(folder);
            write(folder, file, map);
            row.map = 'maps/' + file;
            row.mapSha256 = digest(map);
          }
        }
      } catch (e) {
        environmentError = true;
        const reason = ['Alpha khác 255', 'Cần PNG 8 bit mỗi kênh', 'Sai SHA-256 so với manifest',
          'PNG khác sRGB', 'Sai hồ sơ ICC', 'Sai vùng che trong manifest'].includes(e.message)
          ? e.message : 'Không đọc, giải mã hoặc ghi được PNG';
        errors.push({ file, reason });
        console.error(file, reason);
      }
    }
    if (row.status) totals[row.status]++;
  }
  report.exitCode = environmentError ? 2
    : !names.size || totals.MISSING || totals.SIZE || totals.NO_UNMASKED_PIXELS ? 3 : totals.DIFF ? 1 : 0;
  const md = markdown(report);
  report.markdownSha256 = digest(md);
  write(out, 'diff.json', report);
  write(out, 'diff.md', md);
  for (const [warning, reason] of [['MASK_LARGE', 'che trên 10%'], ['MASK_CHANGED', 'lệch vùng che'],
    ['FSRS_LINE_WRAP', 'đổi một dòng lịch ôn, cần rà thanh FSRS'],
    ['PALETTE_SUBPIXEL_SHIFT', 'lệch 1 px, cần rà chữ và viền Palette'],
    ['SCROLL_UNSTABLE', 'chưa ổn định cuộn hoặc focus']]) {
    const count = rows.filter(r => r.warnings.includes(warning)).length;
    if (count) console.log(warning + ' · ' + count + ' cặp ' + reason + ' · xem diff.md');
  }
  console.log(rows.length + ' cặp', JSON.stringify(totals), 'exit=' + report.exitCode);
  return report.exitCode;
}

if (import.meta.main) {
  try { process.exitCode = runDiff(process.argv.slice(2)); }
  catch {
    console.error('Cần --base <dir> --head <dir> --out <thư mục mới trong artifacts> [--threshold 2] [--max-ratio 0.001] [--strict|--inclusive] [--no-masks] [--palette-layout <dir>].');
    process.exitCode = 2;
  }
}
