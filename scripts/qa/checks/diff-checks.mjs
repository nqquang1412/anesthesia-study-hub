import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { digest, here, PNG, plan, write } from '../shared/baseline-common.mjs';
import { fixtureDir } from './baseline-fixture.mjs';
import { lab } from '../shared/qa-diff.mjs';
import { maskGeometryWarning } from '../shared/masks.mjs';
import { deltaE2000 } from '../shared/sysbar-measure.mjs';

const black = [0, 0, 0, 255], white = [255, 255, 255, 255];
function png(width = 1, height = 1, edits = []) {
  const image = new PNG({ width, height });
  image.data.fill(Buffer.from(black));
  for (const [pixel, rgba] of edits) image.data.set(rgba, pixel * 4);
  return PNG.sync.write(image);
}

function fixture(t, entry = [path.join(here, 'shared', 'qa-diff.mjs')]) {
  const root = fixtureDir(t);
  const base = path.join(root, 'base'), head = path.join(root, 'head');
  fs.mkdirSync(base); fs.mkdirSync(head);
  let index = 0;
  function pair(a, b, file = 'p.png') {
    if (a) write(base, file, a);
    if (b) write(head, file, b);
  }
  function run(code, ...args) {
    const out = path.join(root, 'out-' + (++index));
    const child = spawnSync(process.execPath, [...entry, '--base', base, '--head', head,
      '--out', out, ...args], { encoding: 'utf8', cwd: here });
    assert.equal(child.status, code, child.stderr || String(child.error));
    if (!fs.existsSync(out)) return null;
    const report = JSON.parse(fs.readFileSync(path.join(out, 'diff.json'), 'utf8'));
    assert.equal(report.exitCode, code);
    const md = fs.readFileSync(path.join(out, 'diff.md'), 'utf8');
    assert.equal(report.markdownSha256, digest(md));
    return { ...report, out, md, stdout: child.stdout, row: report.rows[0] };
  }
  return { base, head, pair, run };
}

test('sRGB D65 · Lab đỏ và ΔE2000 đỏ so với xanh lá', t => {
  const [l, a, b] = lab(255,0,0);
  assert.ok(Math.abs(l - 53.2408) < .0001 && Math.abs(a - 80.0925) < .0001 && Math.abs(b - 67.2032) < .0001);
  const { pair, run } = fixture(t);
  pair(png(1,1,[[0,[255,0,0,255]]]), png(1,1,[[0,[0,255,0,255]]]));
  const { row } = run(1);
  assert.ok(Math.abs(row.max - 86.6082) < .0001);
  assert.equal(row.p99, row.max);
});

test('72 ô trùng màu, ghép theo tên trong win/avd, không ghi bản đồ', t => {
  const { base, head, run } = fixture(t);
  for (const platform of ['win', 'avd']) {
    for (const dir of [base, head]) {
      const folder = path.join(dir, platform);
      fs.mkdirSync(folder);
      for (const cell of plan(platform)) write(folder, cell.file, png());
    }
  }
  const { row, totals, md, out } = run(0);
  assert.equal(totals.SAME, 72);
  assert.equal(md.match(/^\| (?:win|avd)-.*\.png \|/gm).length, 72);
  assert.deepEqual([row.max, row.p99, row.count, row.ratio, row.bbox], [0,0,0,0,null]);
  assert.equal(fs.existsSync(path.join(out, 'maps')), false);
});

test('ΔE đúng ngưỡng được tính mặc định, --strict chỉ tính khi vượt ngưỡng', t => {
  const { pair, run } = fixture(t);
  const d = deltaE2000(lab(0,0,0), lab(255,255,255));
  assert.ok(Math.abs(d - 100) < .0001);
  pair(png(), png(1,1,[[0, white]]));
  const { row, out } = run(0, '--threshold', String(d), '--strict');
  assert.equal(row.status, 'WITHIN');
  assert.deepEqual([row.max, row.p99, row.count, row.changed], [d,d,0,1]);
  assert.equal(fs.existsSync(path.join(out, 'maps')), false);
  assert.equal(run(1, '--threshold', String(d)).row.count, 1);
  assert.equal(run(1, '--threshold', String(d), '--inclusive').row.count, 1);
  assert.equal(run(1, '--threshold', String(d - 1e-9)).row.status, 'DIFF');
});

test('1/1000 đúng biên tỷ lệ, bản đồ nền mờ và đúng pixel đỏ', t => {
  const { pair, run } = fixture(t);
  pair(png(40,25), png(40,25,[[82, white]]));
  const { row, out } = run(0);
  assert.deepEqual([row.status, row.count, row.ratio, row.p99], ['WITHIN',1,.001,0]);
  assert.deepEqual(row.bbox, { left: 2, top: 2, right: 2, bottom: 2 });
  const map = fs.readFileSync(path.join(out, row.map));
  assert.equal(row.mapSha256, digest(map));
  const { data } = PNG.sync.read(map);
  assert.deepEqual([...data.subarray(0,4)], [170,170,170,255]);
  assert.deepEqual([...data.subarray(328,332)], [255,0,0,255]);
  assert.equal(run(1, '--max-ratio', '0.000999').row.status, 'DIFF');
});

test('vượt 0,1% ở một ảnh, p99 tính cả pixel trùng và hộp bao đúng hai đầu', t => {
  const { pair, run } = fixture(t);
  pair(png(10,10), png(10,10,[[18,white],[71,[140,140,140,255]]]));
  pair(png(100,100), png(100,100), 'z.png');
  const { row, totals } = run(1);
  assert.deepEqual([totals.DIFF, totals.SAME, row.count, row.ratio], [1,1,2,.02]);
  assert.ok(row.p99 > 0 && row.p99 < row.max);
  assert.deepEqual(row.bbox, { left: 1, top: 1, right: 8, bottom: 7 });
});

test('thiếu bất kỳ phía nào, kể cả ô chỉ có trong manifest, ưu tiên mã 3', t => {
  const { base, pair, run } = fixture(t);
  pair(png(), null, 'left.png');
  pair(null, png(), 'right.png');
  pair(png(), png(1,1,[[0,white]]));
  write(base, 'manifest.json', { cells: [{ file: 'none.png' }] });
  const { totals, rows } = run(3);
  assert.equal(totals.MISSING, 3);
  assert.equal(totals.DIFF, 1);
  assert.deepEqual(rows.find(r => r.file === 'none.png').missing, ['base', 'head']);
});

test('không đủ bằng chứng khi hai thư mục trống hoặc sai cỡ', t => {
  const { pair, run } = fixture(t);
  assert.equal(run(3).rows.length, 0);
  pair(png(2,3), png(3,2));
  const { row } = run(3);
  assert.deepEqual([row.status, row.baseSize, row.headSize], ['SIZE',[2,3],[3,2]]);
  assert.equal(row.map, undefined);
});

test('alpha khác 255 kể cả hai ảnh giống hệt, tệp hỏng hoặc sai SHA đều trả 2', t => {
  const { base, pair, run } = fixture(t);
  const alpha = png(1,1,[[0,[0,0,0,254]]]);
  pair(alpha, alpha);
  pair(png(), Buffer.from('bad png'), 'bad.png');
  pair(png(), png(), 'hash.png');
  write(base, 'manifest.json', { cells: [{ file: 'hash.png', sha256: '0'.repeat(64) }] });
  const { errors, totals } = run(2);
  assert.equal(errors.length, 3);
  assert.match(errors.find(e => e.file === 'p.png').reason, /Alpha/);
  assert.match(errors.find(e => e.file === 'hash.png').reason, /SHA-256/);
  assert.equal(totals.SAME, 0);
});

test('từ chối tham số sai và ghi đè đầu ra', t => {
  const { pair, run, base } = fixture(t);
  pair(png(), png());
  assert.equal(run(2, '--threshold', '-1'), null);
  assert.equal(run(2, '--max-ratio', '1.1'), null);
  assert.equal(run(2, '--strict', '--inclusive'), null);
  assert.equal(run(2, '--out', base), null);
  assert.deepEqual(fs.readdirSync(base), ['p.png']);
});

test('PNG · từ chối gamma tuyến tính và ưu tiên lỗi 2 trước ảnh thiếu', t => {
  const { pair, run } = fixture(t);
  const linear = PNG.sync.read(png());
  linear.gamma = 1;
  pair(png(), PNG.sync.write(linear));
  pair(png(), null, 'missing.png');
  const report = run(2);
  assert.match(report.errors[0].reason, /sRGB/);
  assert.equal(report.totals.MISSING, 1);
});

function manifest(dir, masks) {
  write(dir, 'manifest.json', { cells: [{ file: 'p.png', masks }] });
}

// Nét chữ có cả hàng ngang và dọc. Dịch một hàng khiến trên 0,1% pixel
// khác màu nhưng đổi một nét nhỏ sau khi căn vẫn phải bị phát hiện.
function palettePair(t, { dy = 1, dx = 0, secondDy = dy, cross = false, change, both,
  file = 'win-ivory-palette.png', legacy = false, masks = [] } = {}) {
  const f = fixture(t);
  const toolbar = { x: 320.5, y: 201.5, width: 620, height: 57, scrollTop: 0, scrollLeft: 0,
    scrollHeight: 56, clientHeight: 56, scrollWidth: 620, clientWidth: 620 };
  const chips = [335, 490].map(x => ({ x, y: 206, width: 140, height: 48 }));
  const capture = head => {
    const img = new PNG({ width: 1280, height: 820 });
    img.data.fill(Buffer.from(black));
    const paint = (x,y,color = white) => img.data.set(color, (1280 * y + x) * 4);
    for (const c of chips) for (let y = 221; y < 239; y++) for (let x = c.x + 10; x < c.x + 130; x++) {
      const shift = c === chips[0] ? dy : secondDy;
      if (y % 3 === 0 || x % 4 === 0) paint(x + (head ? dx : 0), y + (head ? shift : 0));
    }
    const cell = { theme: 'ivory', screen: 'palette', file, status: 'PASS', masks,
      viewport: { width: 1280, height: 820, dpr: 1 }, reducedMotion: true, runningAnimations: 0,
      paletteLayout: { toolbar: { ...toolbar }, chips: structuredClone(chips) } };
    const m = { platform: 'win', refSha: 'a'.repeat(40), exeSha256: 'b'.repeat(64),
      environment: { ivory: { native: { dpr: 1 } } },
      seedSha256: 'c'.repeat(64), inputsVerified: true, webView2Version: '159.0.0.1', cells: [cell] };
    if (head && cross) Object.assign(m, { refSha: 'd'.repeat(40), exeSha256: 'e'.repeat(64) });
    both?.({ m, cell, paint, head });
    if (head) change?.({ m, cell, paint });
    const bytes = PNG.sync.write(img);
    cell.sha256 = digest(bytes);
    return { bytes, m };
  };
  const a = capture(false), b = capture(true);
  f.pair(a.bytes, b.bytes, file);
  const donor = path.join(f.base, 'donor');
  if (legacy) {
    fs.mkdirSync(donor);
    write(donor, file, a.bytes);
    write(donor, 'manifest.json', a.m);
    for (const side of [a,b]) delete side.m.cells[0].paletteLayout;
  }
  write(f.base, 'manifest.json', a.m);
  write(f.head, 'manifest.json', b.m);
  return { ...f, donor };
}

test('Palette · cùng hướng ±1 px cho cả hai chip, số gốc và cảnh báo còn trong cả hai báo cáo', t => {
  for (const dy of [-1,1]) {
    const { run } = palettePair(t, { dy });
    const { row, md, stdout } = run(0);
    assert.deepEqual(row.warnings, ['PALETTE_SUBPIXEL_SHIFT']);
    assert.match(md, /PALETTE_SUBPIXEL_SHIFT/);
    assert.match(stdout, /PALETTE_SUBPIXEL_SHIFT/);
    assert.equal(row.status, 'WITHIN');
    assert.equal(row.paletteShift.headSampleDy, dy);
    assert.deepEqual(row.paletteShift.band, { left: 320, top: 201, right: 941, bottom: 259 });
    assert.equal(row.paletteShift.raw.status, 'DIFF');
    assert.ok(row.paletteShift.raw.ratio > .001);
    assert.deepEqual([row.maskedPixels, row.count, row.ratio], [0,0,0]);
    assert.equal(run(1, '--no-masks').row.count, row.paletteShift.raw.count);
    assert.equal(run(1, '--max-ratio', '0').row.status, 'DIFF');
  }
});

test('Palette · lệch ngang, một chip, ngược chiều, 2 px, đổi màu, chữ hay chạm biên vẫn DIFF', t => {
  const cases = [
    { dx: 1, dy: 0 }, { dx: -1, dy: 0 }, { secondDy: 0 }, { secondDy: -1 },
    { dy: 2 },
    { change: ({ paint }) => paint(350, 223, [255,0,0,255]) },
    { change: ({ paint }) => { for (let x = 351; x < 355; x++) paint(x, 223, black); } },
    { change: ({ paint }) => { for (let x = 0; x < 1100; x++) paint(x, 262); } },
    { change: ({ paint }) => paint(350, 201) },
    { change: ({ paint }) => paint(350, 258) },
  ];
  for (const options of cases) {
    const { row } = palettePair(t, options).run(1);
    assert.equal(row.status, 'DIFF');
    assert.equal(row.paletteShift, undefined);
  }
});

test('Palette · giữ số và bản đồ sau căn, kể cả viền và pixel ngoài toolbar', t => {
  const { run } = palettePair(t, { change: ({ paint }) => { paint(350, 208); paint(100, 100); } });
  const { row, out } = run(0);
  assert.equal(row.paletteShift.outsideCount, 1);
  assert.equal(row.count, 2);
  assert.deepEqual(row.bbox, { left: 100, top: 100, right: 350, bottom: 207 });
  const map = PNG.sync.read(fs.readFileSync(path.join(out, row.map)));
  assert.equal(map.data.readUIntBE((207 * 1280 + 350) * 4, 3), 0xff0000);
});

test('Palette · sai màn, hình học, cuộn, kích thước không hữu hạn hoặc mask chạm toolbar không được căn', t => {
  for (const options of [
    { file: 'win-ivory-osce.png' },
    { change: ({ cell }) => { cell.paletteLayout.toolbar.scrollWidth = null; } },
    { change: ({ cell }) => { cell.paletteLayout.toolbar.scrollHeight = '56'; } },
    { change: ({ cell }) => { cell.paletteLayout.toolbar.y++; } },
    { change: ({ cell }) => { cell.scrollUnstable = true; } },
    { masks: [{ kind: 'time', x: 400, y: 222, width: 10, height: 10 }] },
  ]) assert.equal(palettePair(t, options).run(1).row.paletteShift, undefined);
});

test('Palette · cross-commit cần hai số đo trong 0,01 px và 0 pixel lệch trong hộp sau căn', t => {
  for (const dy of [-1, 1]) {
    const { row, md } = palettePair(t, { cross: true, dy, change: ({ cell, paint }) => {
      cell.paletteLayout.chips[0].width += .01;
      paint(100, 100);
    } }).run(0);
    assert.equal(row.paletteShift.mode, 'cross-commit');
    assert.equal(row.paletteShift.headSampleDy, dy);
    assert.equal(row.paletteShift.layoutSource, 'both');
    assert.equal(row.paletteShift.outsideCount, 1);
    assert.equal(row.count, 1);
    assert.match(md, /cross-commit/);
  }
  for (const change of [
    ({ m }) => { m.exeSha256 = 'e'.repeat(64); },
    ({ m }) => { m.refSha = 'd'.repeat(40); },
  ]) assert.equal(palettePair(t, { change }).run(0).row.paletteShift.mode, 'cross-commit');
});

test('Palette · cross-commit từ chối đổi chip 0,5 px, màu, chữ, WebView2 hoặc thiếu bằng chứng', t => {
  for (const change of [
    ({ cell }) => { cell.paletteLayout.chips[1].x += .5; },
    ({ cell }) => { cell.paletteLayout.toolbar.width += .011; },
    ({ paint }) => paint(350, 223, [255,0,0,255]),
    ({ paint }) => { for (let x = 351; x < 355; x++) paint(x, 223, black); },
    ({ m }) => { m.webView2Version = '159.0.0.2'; },
    ({ cell }) => { cell.viewport.dpr += 1e-7; },
    ({ cell }) => { cell.viewport.height++; },
    ({ cell }) => { delete cell.paletteLayout; },
    ({ paint }) => paint(350, 208), // Mép chip, dù chỉ một pixel.
    ({ paint }) => paint(334, 257), // Dải phân cách dưới chip.
  ]) {
    const { row, md } = palettePair(t, { cross: true, change }).run(1);
    assert.equal(row.status, 'DIFF');
    assert.equal(row.paletteShift, undefined);
    assert.equal(row.paletteShiftRejected, 'cross-commit');
    assert.match(md, /cross-commit · giữ DIFF/);
  }
  const { run, donor } = palettePair(t, { legacy: true, cross: true });
  assert.equal(run(1, '--palette-layout', donor).row.status, 'DIFF');
  const missingBase = palettePair(t, { cross: true, both: ({ cell, head }) => {
    if (!head) delete cell.paletteLayout;
  } });
  assert.equal(missingBase.run(1).row.status, 'DIFF');
});

test('Palette · thiếu environment hai phía không được xem là cùng môi trường', t => {
  for (const cross of [false, true]) {
    const { row } = palettePair(t, { cross, both: ({ m }) => { delete m.environment; } }).run(1);
    assert.equal(row.status, 'DIFF');
    assert.equal(row.paletteShift, undefined);
  }
});

test('Palette · báo đúng lý do khi ngưỡng tùy chỉnh tắt căn xuyên commit', t => {
  const { run } = palettePair(t, { cross: true });
  for (const args of [['--strict'], ['--max-ratio', '0'], ['--threshold', '3']]) {
    const { row, md } = run(1, ...args);
    assert.equal(row.paletteShiftRejected, 'custom-threshold');
    assert.match(md, /ngưỡng tùy chỉnh/);
    assert.doesNotMatch(md, /cross-commit/);
  }
});

function edges120(dy) {
  return ({ m, paint, head }) => {
    m.environment.ivory.native.dpr = 1.25;
    const bg = [251,249,245,255], line = [239,236,233,255];
    for (let y = 201; y < 259; y++) paint(650, y, bg);
    const lower = head === (dy > 0);
    const colors = lower ? [bg,[233,231,228,255],[248,246,242,255]] : [line,line,[249,247,243,255]];
    colors.forEach((v, i) => paint(650, 256 + i, v));
    // Màu một cột ở mép trên chip thứ hai trong ảnh Hybrid 120 DPI.
    const fill = [42,47,57,255], dark = [30,34,43,255];
    const top = lower ? [dark,dark,[50,54,62,255],[49,54,64,255]] : [dark,[43,47,57,255],[56,61,70,255],fill];
    for (let y = 201; y < 259; y++) paint(550, y, y < 207 ? dark : top[y - 207] ?? fill);
    // Dải phân cách Hybrid có độ tương phản thấp hơn Ivory.
    const separator = lower ? [dark,[39,43,51,255],[32,36,45,255]] : [[36,40,49,255],[36,40,49,255],[31,35,44,255]];
    for (let y = 201; y < 259; y++) paint(670, y, separator[y - 256] ?? dark);
  };
}

for (const [field, change] of [
  ['viewport.width', ({ cell }) => { cell.viewport.width++; }],
  ['seedSha256', ({ m }) => { m.seedSha256 = 'f'.repeat(64); }],
  ['native.dpr', ({ m }) => { m.environment.ivory.native.dpr = 1; }],
  ['iccSha256', ({ cell }) => { cell.iccSha256 = 'e'.repeat(64); }],
]) test('Palette · cross-commit từ chối khác ' + field, t => {
  const { row } = palettePair(t, { cross: true, both: edges120(1), change }).run(1);
  assert.equal(row.status, 'DIFF');
  assert.equal(row.paletteShift, undefined);
  assert.equal(row.paletteShiftRejected, field === 'iccSha256' ? 'icc-mismatch' : 'cross-commit');
});

test('Palette · 120 DPI căn viền hai chiều, giữ số dịch nguyên và hai hàng biên', t => {
  for (const dy of [-1,1]) {
    for (const cross of [false,true]) {
      const { row, md } = palettePair(t, { dy, both: edges120(dy), cross }).run(0);
      assert.equal(row.status, 'WITHIN');
      assert.equal(row.paletteShift.mode, cross ? 'cross-commit+edges' : 'same-build');
      assert.equal(row.paletteShift.edgeDy, dy * .8);
      assert.ok(row.paletteShift.integer.count > 0);
      assert.equal(row.count, 0);
      assert.match(md, /căn viền/);
      assert.ok(md.includes(row.paletteShift.mode));
    }
  }
});

test('Palette · cross-commit 120 DPI từ chối đổi màu, thêm 1 px viền, lệch chip và sai ngoài viền', t => {
  for (const change of [
    ({ paint }) => paint(550, 209, [86,42,56,255]),
    ({ paint }) => paint(550, 211, [49,54,64,255]), // Lặp hàng 210, nội suy đơn thuần sẽ làm mờ.
    ({ paint }) => paint(670, 256, [39,43,51,255]), // Dày thêm một hàng ở dải phân cách.
    ({ cell }) => { cell.paletteLayout.chips[1].x += .5; },
    ({ paint }) => paint(350, 223, [255,0,0,255]),
    ({ paint }) => paint(480, 215),
    ({ paint }) => paint(650, 258),
    ({ paint }) => paint(350, 208),
  ]) {
    const { row } = palettePair(t, { cross: true, both: edges120(1), change }).run(1);
    assert.equal(row.status, 'DIFF');
    assert.equal(row.paletteShift, undefined);
    assert.equal(row.paletteShiftRejected, 'cross-commit');
  }
});

test('Palette · phần dư khử răng cưa Hybrid chỉ được ở góc bo, không ở viền thẳng', t => {
  for (const [x, code] of [[340,0], [390,1]]) {
    const both = args => {
      edges120(1)(args);
      const { paint, head } = args;
      const dark = [30,34,43,255], fill = [180,82,63,255];
      const colors = head ? [[32,35,43,255],[161,76,59,255],[181,82,63,255]] : [[135,66,57,255],[181,82,63,255]];
      for (let y = 201; y < 259; y++) paint(x, y, y < 208 ? dark : colors[y - 208] ?? fill);
    };
    const { row } = palettePair(t, { cross: true, both }).run(code);
    if (code) assert.equal(row.status, 'DIFF');
    else {
      assert.equal(row.paletteShift.mode, 'cross-commit+edges');
      assert.equal(row.count, 1);
      assert.deepEqual(row.bbox, { left: x, top: 208, right: x, bottom: 208 });
    }
  }
});

test('Palette · hai manifest cũ cần số đo của đúng PNG trong cùng môi trường', t => {
  const { run, donor } = palettePair(t, { legacy: true });
  assert.equal(run(1).row.status, 'DIFF');
  const file = path.join(donor, 'manifest.json'), bytes = fs.readFileSync(file);
  assert.equal(run(0, '--palette-layout', donor).row.paletteShift.layoutSource, digest(bytes));
  const m = JSON.parse(bytes);
  for (const changes of [{ webView2Version: '158.0.0.1' }, { exeSha256: 'd'.repeat(64) }, { refSha: 'd'.repeat(40) }]) {
    fs.writeFileSync(file, JSON.stringify({ ...m, ...changes }));
    const report = run(1, '--palette-layout', donor);
    assert.equal(report.row.status, 'DIFF');
    assert.equal(report.paletteLayout[0].manifestSha256, digest(fs.readFileSync(file)));
    assert.equal(report.paletteLayout[0].refSha, changes.refSha ?? m.refSha);
  }
  m.cells[0].sha256 = 'f'.repeat(64);
  fs.writeFileSync(file, JSON.stringify(m));
  assert.equal(run(1, '--palette-layout', donor).row.status, 'DIFF');
  fs.writeFileSync(file, bytes);
  fs.writeFileSync(path.join(donor, m.cells[0].file), png());
  assert.equal(run(1, '--palette-layout', donor).row.status, 'DIFF');
});

const mask = (x, width, kind = 'today') => ({ kind, x, y: 0, width, height: 1 });

test('PLAN-W3 · mặc định ΔE ≥ 2 và tỷ lệ 0,001, cảnh báo khi che hơn 10%', t => {
  const { base, head, pair, run } = fixture(t);
  pair(png(100, 1), png(100, 1, [[99, [13,13,13,255]]]));
  for (const dir of [base, head]) manifest(dir, [mask(0, 11)]);
  const { threshold, inclusive, maxRatio, row } = run(1);
  assert.deepEqual([threshold, inclusive, maxRatio], [2, true, .001]);
  assert.ok(row.max >= 2 && row.max < 2.3 && row.count === 1);
  assert.deepEqual(row.warnings, ['MASK_LARGE']);
});

test('che hết ảnh trả trạng thái riêng và mã 3 kể cả khi ảnh khác DIFF', t => {
  const { base, head, pair, run } = fixture(t);
  pair(png(), png());
  for (const dir of [base, head]) manifest(dir, [mask(0, 1)]);
  const { row, totals, md } = run(3);
  assert.equal(row.status, 'NO_UNMASKED_PIXELS');
  assert.deepEqual([totals.NO_UNMASKED_PIXELS, totals.SAME], [1,0]);
  assert.match(md, /p.png \| NO_UNMASKED_PIXELS/);
  assert.deepEqual(row.warnings, ['MASK_LARGE', 'NO_UNMASKED_PIXELS']);
  assert.deepEqual([row.comparedPixels, row.ratio, row.max, row.p99], [0,null,null,null]);
  assert.equal(run(0, '--no-masks').row.comparedPixels, 1);
  pair(png(), png(1,1,[[0,white]]), 'z.png');
  assert.equal(run(3).totals.DIFF, 1);
  pair(png(), Buffer.from('bad png'), 'zz.png');
  assert.equal(run(2).totals.NO_UNMASKED_PIXELS, 1);
});

test('hợp hai mask khác nhau che hết ảnh vẫn ưu tiên thiếu bằng chứng', t => {
  const { base, head, pair, run } = fixture(t);
  pair(png(2), png(2));
  manifest(base, [mask(0, 1)]);
  manifest(head, [mask(1, 1)]);
  const { row } = run(3);
  assert.equal(row.status, 'NO_UNMASKED_PIXELS');
  assert.ok(row.warnings.includes('MASK_CHANGED'));
});

test('mask dịch chỗ che cả ba pixel đổi, vùng chồng tính một lần, --no-masks so toàn ảnh', t => {
  const { base, head, pair, run } = fixture(t);
  pair(png(10,10), png(10,10,[[0,white],[4,white],[9,white]]));
  manifest(base, [mask(0, 6)]);
  manifest(head, [mask(4, 6)]);
  const { row, out, md, stdout } = run(1);
  assert.deepEqual([row.status, row.maskedPixels, row.maskedRatio, row.comparedPixels], ['DIFF',10,.1,90]);
  assert.deepEqual([row.changed, row.count, row.ratio, row.max, row.p99, row.bbox], [0,0,0,0,0,null]);
  assert.deepEqual(row.warnings, ['MASK_CHANGED']);
  assert.match(md, /MASK_CHANGED/);
  assert.match(stdout, /MASK_CHANGED/);
  assert.equal(fs.existsSync(path.join(out, 'maps')), false);
  const raw = run(1, '--no-masks');
  assert.equal(raw.useMasks, false);
  assert.deepEqual([raw.row.status, raw.row.maskedPixels, raw.row.count], ['DIFF',0,3]);
  assert.deepEqual(raw.row.warnings, []);
});

test('mask phình ra dù mỗi cạnh lệch tối đa 4 px vẫn DIFF khi IoU dưới 0,9', t => {
  const { base, head, pair, run } = fixture(t);
  pair(png(100,10), png(100,10,[[23,white]]));
  manifest(base, [mask(0, 20)]);
  manifest(head, [mask(0, 24)]);
  const { row } = run(1);
  assert.deepEqual([row.status, row.count, row.warnings], ['DIFF',0,['MASK_CHANGED']]);
});

test('mask biến mất, thêm mới, đổi loại hoặc lệch cạnh quá 4 px dù IoU cao đều DIFF', t => {
  const { base, head, pair, run } = fixture(t);
  const cases = [
    [[mask(0, 1)], []], [[], [mask(0, 1)]],
    [[mask(0, 1)], [mask(0, 1, 'ime')]],
    [[mask(0, 120)], [mask(5, 120)]],
    [[mask(0, 120)], [mask(0, 125)]],
    [[mask(0, 1), mask(0, 1)], [mask(0, 1), mask(2, 1)]],
  ];
  const cells = cases.map((_, i) => ({ file: i + '.png' }));
  for (const { file } of cells) pair(png(130,10), png(130,10), file);
  for (const [side, dir] of [base,head].entries()) {
    write(dir, 'manifest.json', { cells: cells.map((c, i) => ({ ...c, masks: cases[i][side] })) });
  }
  const { rows, totals } = run(1);
  assert.equal(totals.DIFF, cases.length);
  for (const r of rows) assert.deepEqual(r.warnings, ['MASK_CHANGED']);
});

test('ghép một-một cùng kind dù đổi thứ tự, chấp nhận đúng biên 4 px và IoU 0,9', t => {
  const { base, head, pair, run } = fixture(t);
  pair(png(100,10), png(100,10));
  manifest(base, [mask(4,76), mask(0,76), mask(0,2,'ime')]);
  manifest(head, [mask(0,2,'ime'), mask(4,76), mask(8,76)]);
  const { row } = run(0);
  assert.deepEqual([row.status, row.maskedPixels, row.warnings], ['SAME',84,[]]);
});

function footer(lines) {
  const dy = (lines - 1) * 44;
  const cell = { file: 'p.png', status: 'PASS', screen: 'explanation', theme: 'ivory',
    maskGeometry: { dpr: 2.75, scale: 1, visualX: 0, visualY: 0, frame: { x: 0, y: 0, width: 1080, height: 2400 } },
    masks: [
      { kind: 'fsrsStatus', x: 22, y: 2131 - dy, width: 1038, height: 45 + dy },
      { kind: 'fsrsDock', x: 0, y: 1964 - dy, width: 1080, height: 157 },
    ] };
  const manifest = { platform: 'avd', inputsVerified: true, apkSha256: 'a'.repeat(64), seedSha256: 'b'.repeat(64),
    refSha: 'c'.repeat(40), webViewVersion: '124.0', cells: [cell] };
  return { manifest, cell };
}

test('FSRS · cùng APK và seed, đúng một dòng hai chiều, không phụ thuộc thứ tự mask', () => {
  const a = footer(2), b = footer(1);
  b.cell.masks.reverse();
  assert.equal(maskGeometryWarning(a, b, 1080, 2400), 'FSRS_LINE_WRAP');
  assert.equal(maskGeometryWarning(b, a, 1080, 2400), 'FSRS_LINE_WRAP');
  assert.equal(maskGeometryWarning(a, b, 1280, 820), 'MASK_CHANGED');
});

test('FSRS · chặn thay đổi môi trường, chiều rộng, neo đáy, gap, dịch cả cụm hoặc thay đổi khác một dòng', () => {
  const a = footer(2);
  for (const mutate of [
    ({ manifest }) => { manifest.apkSha256 = 'd'.repeat(64); },
    ({ manifest }) => { manifest.seedSha256 = 'd'.repeat(64); },
    ({ manifest }) => { manifest.inputsVerified = false; },
    ({ manifest }) => { manifest.webViewVersion = '125.0'; },
    ({ cell }) => { cell.screen = 'question'; },
    ({ cell }) => { cell.maskGeometry.dpr = 2; },
    ({ cell }) => { cell.masks[0].width++; },
    ({ cell }) => { cell.masks[0].height++; },
    ({ cell }) => { cell.masks[1].height++; },
    ({ cell }) => { cell.masks[1].y--; },
    ({ cell }) => { cell.masks.forEach(r => r.y++); },
    ({ cell }) => { cell.masks[0].kind = 'date'; },
    ({ cell }) => { cell.masks.pop(); },
    ({ cell }) => { cell.masks.push(mask(0, 10)); },
  ]) {
    const b = footer(1);
    mutate(b);
    assert.equal(maskGeometryWarning(a, b, 1080, 2400), 'MASK_CHANGED', String(mutate));
  }
  assert.equal(maskGeometryWarning(a, footer(3), 1080, 2400), 'MASK_CHANGED');
});

test('FSRS · giữ hợp mask, cảnh báo và toàn bộ pixel bên ngoài, kể cả thanh cuộn', t => {
  const { base, head, pair, run } = fixture(t);
  const edits = Array.from({ length: 864 }, (_, i) => [1080 * (1302 + Math.floor(i / 15)) + 1065 + i % 15, white]);
  const a = png(1080, 2400), b = png(1080, 2400, [...edits, [1080 * 1920, white]]);
  pair(a, b);
  for (const [dir, bytes, lines] of [[base, a, 2], [head, b, 1]]) {
    const { manifest, cell } = footer(lines);
    cell.sha256 = digest(bytes);
    write(dir, 'manifest.json', manifest);
  }
  const { row, stdout, md } = run(0);
  assert.deepEqual([row.status, row.maskedPixels, row.count, row.ratio], ['WITHIN',274170,864,864/2317830]);
  assert.deepEqual(row.warnings, ['FSRS_LINE_WRAP','MASK_LARGE']);
  assert.match(stdout, /FSRS_LINE_WRAP/);
  assert.match(md, /FSRS_LINE_WRAP/);
  assert.equal(run(1, '--max-ratio', '0.0003').row.status, 'DIFF');
  const raw = run(0, '--no-masks').row;
  assert.deepEqual([raw.maskedPixels, raw.count, raw.warnings], [0,865,[]]);
});

function wrapPair(t, { change, reverse = false, edits = [[1063, 1919]], same = false, entry } = {}) {
  const f = fixture(t, entry);
  const a = footer(reverse ? 1 : 2), b = footer(reverse ? 2 : 1);
  const file = 'avd-obsidian-explanation.png';
  for (const { cell } of [a, b]) {
    Object.assign(cell, { file, theme: 'obsidian', width: 1080, height: 2400,
      viewport: { width: 393, height: 873, dpr: 2.75 } });
    cell.maskGeometry.frame.source = 'CDP target';
  }
  if (!same) Object.assign(b.manifest, { refSha: 'd'.repeat(40), apkSha256: 'e'.repeat(64) });
  change?.(b, a);
  const base = png(1080, 2400), head = png(1080, 2400, edits.map(([x, y, color]) => [1080 * y + x, color ?? white]));
  f.pair(base, head, file);
  a.cell.sha256 = digest(base);
  b.cell.sha256 = digest(head);
  write(f.base, 'manifest.json', a.manifest);
  write(f.head, 'manifest.json', b.manifest);
  return f;
}

function rejectedWrap({ row, md }, reason) {
  assert.equal(row.status, 'DIFF');
  assert.ok(row.warnings.includes('MASK_CHANGED'));
  assert.ok(!row.warnings.includes('FSRS_LINE_WRAP'));
  assert.equal(row.fsrsWrap, undefined);
  assert.equal(row.fsrsWrapRejected, reason);
  assert.ok(md.includes(reason));
}

test('FSRS · RM-15a, dy +44 và 870 pixel thanh cuộn, giữ nguyên tỷ lệ và hợp mask', t => {
  const edits = Array.from({ length: 870 }, (_, i) => [1065 + i % 15, 1301 + Math.floor(i / 15)]);
  edits.push([0, 1920], [0, 2120]); // Mỗi pixel chỉ nằm trong một trong hai dock.
  const { run } = wrapPair(t, { edits });
  const { row, md } = run(0);
  assert.deepEqual([row.status, row.count, row.maskedPixels, row.ratio], ['WITHIN', 870, 274170, 870 / 2317830]);
  assert.deepEqual(row.warnings, ['FSRS_LINE_WRAP', 'MASK_LARGE']);
  assert.deepEqual(row.fsrsWrap, { mode: 'cross-commit', dy: 44, scrollbarPixels: 870 });
  assert.equal(row.fsrsWrapRejected, undefined);
  assert.match(md, /FSRS_LINE_WRAP.*mode cross-commit/);
  const raw = run(0, '--no-masks').row;
  assert.deepEqual([raw.count, raw.warnings, raw.fsrsWrap, raw.fsrsWrapRejected], [872, [], undefined, undefined]);
});

for (const field of ['apkSha256', 'refSha']) {
  test('FSRS · dy −44, chỉ khác ' + field + ', nhận x=1063 và y=1919', t => {
    const { row } = wrapPair(t, { reverse: true, same: true, change: ({ manifest, cell }) => {
      manifest[field] = 'f'.repeat(manifest[field].length);
      cell.maskGeometry.frame.source = 'AX WebView';
      cell.masks.reverse();
    } }).run(0);
    assert.deepEqual(row.fsrsWrap, { mode: 'cross-commit', dy: -44, scrollbarPixels: 1 });
  });
}

test('FSRS · same-build vẫn cho phép pixel ngoài dải và giữ cảnh báo khi vượt tỷ lệ', t => {
  const { run } = wrapPair(t, { same: true, edits: [[1062, 1919], [1063, 1919], [1079, 2176]] });
  for (const { row, md } of [run(0), run(1, '--max-ratio', '0')]) {
    assert.equal(row.count, 3);
    assert.deepEqual(row.warnings, ['FSRS_LINE_WRAP', 'MASK_LARGE']);
    assert.deepEqual(row.fsrsWrap, { mode: 'same-build', dy: 44, scrollbarPixels: 1 });
    assert.match(md, /FSRS_LINE_WRAP.*mode same-build/);
  }
});

for (const [name, change] of [
  ['khác seed', ({ manifest }) => { manifest.seedSha256 = 'f'.repeat(64); }],
  ['khác WebView', ({ manifest }) => { manifest.webViewVersion = '125.0'; }],
  ['khác theme', ({ cell }) => { cell.theme = 'ivory'; }],
  ['chưa xác minh base', (_, a) => { a.manifest.inputsVerified = false; }],
  ['thiếu xác minh head', ({ manifest }) => { delete manifest.inputsVerified; }],
  ['ref base thiếu ký tự', (_, a) => { a.manifest.refSha = 'a'.repeat(39); }],
  ['ref head là mảng', ({ manifest }) => { manifest.refSha = [manifest.refSha]; }],
  ['APK head không phải hex', ({ manifest }) => { manifest.apkSha256 = 'z'.repeat(64); }],
  ['mượn hình học', ({ cell }) => { cell.maskGeometry.frame.source = 'donor'; }],
]) test('FSRS · cross-commit từ chối đầu vào ' + name, t => {
  rejectedWrap(wrapPair(t, { change }).run(1), 'inputs');
});

test('FSRS · không mượn manifest từ thư mục con dù SHA-256 của PNG trùng', t => {
  const { head, run } = wrapPair(t);
  const dir = path.join(head, 'avd');
  fs.mkdirSync(dir);
  fs.renameSync(path.join(head, 'manifest.json'), path.join(dir, 'manifest.json'));
  rejectedWrap(run(1), 'inputs');
});

test('FSRS · chỉ có hình học vẫn chặn xuyên commit khi freeze kiểm lại', () => {
  const a = footer(2), b = footer(1);
  for (const entry of [a, b]) {
    entry.localPng = true;
    entry.cell.maskGeometry.frame.source = 'CDP target';
  }
  b.manifest.refSha = 'f'.repeat(40);
  assert.equal(maskGeometryWarning(a, b, 1080, 2400), 'MASK_CHANGED');
});

for (const [name, change] of [
  ['thiếu dock', ({ cell }) => { cell.masks.pop(); }],
  ['thiếu danh sách mask', ({ cell }) => { delete cell.masks; }],
  ['dock cao thêm 1 px', ({ cell }) => { cell.masks[1].height++; }],
  ['dock 157 → 156 px, cả hai vẫn trong dung sai', ({ cell }) => { cell.masks[1].height = 156; }],
  ['đổi status.width', ({ cell }) => { cell.masks[0].width--; }],
  ['đổi status.x', ({ cell }) => { cell.masks[0].x++; }],
  ['dock dịch khác dy', ({ cell }) => { cell.masks[1].y--; }],
  ['đổi đáy trạng thái', ({ cell }) => { cell.masks[0].height--; }],
  ['sai khung ảnh', ({ cell }) => { cell.maskGeometry.frame.width--; }],
  ['sai viewport CSS', ({ cell }) => { cell.viewport.height -= 20; }],
  ['sai DPR', ({ cell }) => { cell.maskGeometry.dpr = 2; }],
  ...[43, 45, 88].map(dy => ['dy ' + dy, ({ cell }) => {
    cell.masks.forEach(r => { r.y += dy - 44; });
    cell.masks[0].height -= dy - 44;
  }]),
]) test('FSRS · cross-commit từ chối hình học ' + name, t => {
  rejectedWrap(wrapPair(t, { change }).run(1), 'geometry');
});

for (const [name, edits] of [
  ['một pixel ngoài dải', [[1063, 0], [1062, 1919]]],
  ['dải rộng 18 px', Array.from({ length: 18 }, (_, i) => [1062 + i, 1200])],
  ['dưới dock', [[1079, 2176]]],
  ['lệch ở góc trên như AVD lượt hai', [[1065, 1301], [936, 16]]],
]) test('FSRS · cross-commit từ chối ' + name, t => {
  rejectedWrap(wrapPair(t, { edits }).run(1), 'pixels-outside-scrollbar');
});

test('FSRS · ngưỡng CLI không được bỏ qua pixel ΔE ≥ 2 ngoài dải', t => {
  const { run } = wrapPair(t, { edits: [[1062, 1919]] });
  rejectedWrap(run(1, '--threshold', '101'), 'pixels-outside-scrollbar');
});

test('FSRS · ngoài dải, ΔE đúng 2 bị tính lệch còn 1,99 thì không', t => {
  // Cố định riêng kết quả ΔE để kiểm đúng biên, tránh làm tròn từ cặp màu RGB 8 bit.
  for (const de of [1.99, 2]) {
    const entry = ['--experimental-test-module-mocks', '--input-type=module', '--eval', `
      import { mock } from 'node:test';
      mock.module('./shared/sysbar-measure.mjs', { exports: { deltaE2000: () => ${de} } });
      const { runDiff } = await import('./shared/qa-diff.mjs');
      process.exitCode = runDiff(process.argv.slice(1));
    `, '--'];
    const result = wrapPair(t, { entry, edits: [[1062, 1919]] }).run(de === 2 ? 1 : 0);
    const { row } = result;
    assert.equal(row.max, de);
    if (de === 2) {
      assert.equal(row.count, 1);
      rejectedWrap(result, 'pixels-outside-scrollbar');
    } else {
      assert.deepEqual([row.status, row.count, row.fsrsWrap.mode], ['WITHIN', 0, 'cross-commit']);
    }
  }
});

test('FSRS · không chặn pixel ΔE < 2 ngoài dải, không trừ thanh cuộn khi xét max-ratio', t => {
  const { run } = wrapPair(t, { edits: [[1062, 1919, [1,1,1,255]], [1063, 1919]] });
  const { row } = run(0, '--max-ratio', String(1 / 2317830));
  assert.deepEqual([row.changed, row.count, row.fsrsWrap.scrollbarPixels], [2, 1, 1]);
  const over = run(1, '--max-ratio', '0');
  rejectedWrap(over, 'ratio');
  assert.match(over.md, /vượt max-ratio/);
});

test('FSRS · vượt tỷ lệ mặc định dù toàn bộ pixel nằm trong 17 cột phải', t => {
  const edits = Array.from({ length: 2318 }, (_, i) => [1063 + i % 17, Math.floor(i / 17)]);
  const result = wrapPair(t, { edits }).run(1);
  assert.equal(result.row.ratio, 2318 / 2317830);
  rejectedWrap(result, 'ratio');
});

test('chỉ một phía có mask thì ghi rõ phía thiếu và chặn PASS', t => {
  for (const side of ['BASE','HEAD']) {
    const { base, head, pair, run } = fixture(t);
    pair(png(4,2), png(4,2,[[6,white]]));
    manifest(side === 'BASE' ? head : base, [{ ...mask(2, 1), y: 1 }]);
    manifest(side === 'BASE' ? base : head, undefined);
    const { row, md } = run(1);
    assert.deepEqual([row.status, row.maskedPixels, row.maskedRatio], ['DIFF',1,.125]);
    assert.deepEqual(row.warnings, ['MASKS_MISSING_' + side, 'MASK_CHANGED', 'MASK_LARGE']);
    assert.ok(md.includes('MASKS_MISSING_' + side) && md.includes('MASK_LARGE'));
  }
});

test('ngoài vùng che vẫn DIFF, p99 và mẫu số bỏ pixel che, bản đồ xám sọc', t => {
  const { base, head, pair, run } = fixture(t);
  pair(png(10,10), png(10,10,[[0,white],[10,[100,100,100,255]]]));
  for (const dir of [base,head]) manifest(dir, [mask(0,10)]);
  const { row, out } = run(1, '--max-ratio', '0.01');
  assert.deepEqual([row.status, row.changed, row.count, row.ratio], ['DIFF',1,1,1/90]);
  assert.deepEqual(row.bbox, { left: 0, top: 1, right: 0, bottom: 1 });
  assert.ok(row.max > 0 && row.max < 100 && row.p99 === row.max);
  const { data } = PNG.sync.read(fs.readFileSync(path.join(out, row.map)));
  const pixel = i => [...data.subarray(i*4, i*4+4)];
  assert.deepEqual(pixel(0), [115,115,115,255]);
  assert.deepEqual(pixel(4), [185,185,185,255]);
  assert.deepEqual(pixel(10), [255,0,0,255]);
  assert.deepEqual(pixel(11), [170,170,170,255]);
});

test('manifest cũ không che, phân biệt thiếu masks và danh sách rỗng', t => {
  const { base, head, pair, run } = fixture(t);
  pair(png(), png(1,1,[[0,white]]));
  manifest(base, undefined);
  manifest(head, undefined);
  const { row, md } = run(1);
  assert.deepEqual([row.maskedPixels, row.maskedRatio, row.count], [0,0,1]);
  assert.deepEqual(row.warnings, ['MASKS_MISSING_BASE','MASKS_MISSING_HEAD']);
  assert.match(md, /MASKS_MISSING_BASE, MASKS_MISSING_HEAD/);
});

test('cuộn chưa ổn định ở nền hoặc đích đều cảnh báo cả khi tắt mask', t => {
  const { base, head, pair, run } = fixture(t);
  for (const file of ['a.png','b.png','c.png']) pair(png(), png(), file);
  for (const [i, dir] of [base, head].entries()) {
    write(dir, 'manifest.json', { cells: ['a.png','b.png','c.png'].map((file, j) =>
      ({ file, masks: [], scrollUnstable: i === j })) });
  }
  for (const { rows, stdout, md } of [run(0), run(0, '--no-masks')]) {
    assert.deepEqual(rows.map(r => r.scrollUnstableSides), [['base'], ['head'], undefined]);
    assert.deepEqual(rows.map(r => r.warnings), [['SCROLL_UNSTABLE'], ['SCROLL_UNSTABLE'], []]);
    assert.match(stdout, /SCROLL_UNSTABLE/);
    assert.match(md, /SCROLL_UNSTABLE/);
  }
});

test('từ chối mask thiếu kind hoặc kind lạ dù hình học hợp lệ', t => {
  const { base, head, pair, run } = fixture(t);
  pair(png(2), png(2));
  pair(png(2), png(2), 'q.png');
  manifest(base, [{ x: 0, y: 0, width: 1, height: 1 }]);
  write(head, 'manifest.json', { cells: [{ file: 'q.png', masks: [mask(0, 1, 'unknown')] }] });
  const { errors } = run(2);
  assert.equal(errors.length, 2);
  for (const e of errors) assert.match(e.reason, /vùng che/);
});

test('vùng che sai không được bỏ qua âm thầm, alpha vẫn kiểm cả vùng che', t => {
  const { base, pair, run } = fixture(t);
  pair(png(), png());
  manifest(base, [mask(0, 2)]);
  assert.match(run(2).errors[0].reason, /vùng che/);
  assert.equal(run(0,'--no-masks').row.status, 'SAME');
  const other = fixture(t);
  other.pair(png(), png(1,1,[[0,[0,0,0,0]]]));
  manifest(other.head, [mask(0, 1)]);
  assert.match(other.run(2).errors[0].reason, /Alpha/);
});

test('PowerShell · luôn so đủ bốn lượt, tổng hợp theo ưu tiên 2, 3, 1, 0', {
  skip: process.platform !== 'win32',
}, t => {
  const root = fixtureDir(t);
  const bytes = png();
  for (const name of ['win','avd','win1','win2','avd1','avd2']) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir);
    write(dir, 'p.png', bytes);
  }
  function check(code, codes) {
    const out = path.join(root, 'out-' + code);
    const child = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
      path.join(here, 'compare-stability.ps1'), '-Base', root, '-Runs', root, '-Out', out], { encoding: 'utf8' });
    assert.equal(child.status, code, child.stderr || String(child.error));
    for (const [i, name] of ['win1','win2','avd1','avd2'].entries()) {
      const report = JSON.parse(fs.readFileSync(path.join(out, 'vs-' + name, 'diff.json')));
      assert.equal(report.exitCode, codes[i]);
      assert.ok(child.stdout.includes('vs-' + name + '=' + codes[i]));
    }
  }
  check(0, [0,0,0,0]);
  fs.writeFileSync(path.join(root, 'win1', 'p.png'), png(1,1,[[0,white]]));
  check(1, [1,0,0,0]);
  fs.writeFileSync(path.join(root, 'avd1', 'p.png'), png(2));
  check(3, [1,0,3,0]);
  fs.writeFileSync(path.join(root, 'win2', 'p.png'), 'bad png');
  check(2, [1,2,3,0]);
});
