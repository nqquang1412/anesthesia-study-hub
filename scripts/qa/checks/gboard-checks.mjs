import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Missing } from '../shared/common.mjs';
import { assertDeviceCommand, qaPkg } from '../android/android-host.mjs';
import { evaluateViField, runImeVi, viLayouts, viTargetText } from '../android/android-ime-vi.mjs';
import { buildGboardActions, checkGboardCalibration, gboardProfile, typeGboard } from '../android/gboard-typer.mjs';

const info = { api: 36, width: 1504, height: 2400, dpi: 360 };
const keyboard = 'com.google.android.inputmethod.latin/.LatinIME';
const frame = { open: true, imeTopPx: 1743 };
const ready = { keyboard, frame, value: '' };
const pause = async () => {};

test('Gboard · Telex chỉ chạm chữ và dấu cách theo imeTopPx, VNI giữ đúng phím số hàng đầu', () => {
  assert.equal(gboardProfile.id, 'np05j-gboard-qwerty-portrait');
  const telex = buildGboardActions(viLayouts.telex, 'telex', 1743);
  assert.equal(telex.map(op => op.key).join(''), viLayouts.telex);
  assert.ok(telex.every(op => op.type === 'tap'));
  assert.deepEqual(telex.slice(0, 5).map(({ x, y }) => [x, y]),
    [[750, 2034], [168, 2034], [168, 2034], [822, 1910], [822, 2286]]);
  assert.deepEqual(telex.at(-2), { type: 'tap', key: 'c', x: 604, y: 2160 });
  const vni = buildGboardActions(viLayouts.vni, 'vni', 1720);
  assert.equal(vni.map(op => op.key).join(''), viLayouts.vni);
  assert.deepEqual(vni.filter(op => op.type === 'long-press').map(({ x, y }) => [x, y]),
    [[822, 1887], [822, 1887], [822, 1887], [240, 1887], [968, 1887], [94, 1887]]);
  assert.deepEqual(buildGboardActions('1234567890', 'vni', 1743).map(op => op.x),
    [94, 240, 386, 530, 676, 822, 968, 1114, 1260, 1406]);
  assert.throws(() => buildGboardActions('a1', 'telex', 1743), Missing);
  assert.throws(() => buildGboardActions('Gây', 'vni', 1743), Missing);
});

test('Gboard · chỉ nhận NP05J dọc, IME mở trong ±24 px, đúng gói, ô xác nhận rỗng', () => {
  for (const imeTopPx of [1719, 1767]) {
    assert.equal(checkGboardCalibration(info, { ...ready, frame: { ...frame, imeTopPx } }), imeTopPx);
  }
  for (const change of [{ width: 2400, height: 1504 }, { dpi: 440 }, { width: 1080 }]) {
    assert.throws(() => checkGboardCalibration({ ...info, ...change }, ready), Missing);
  }
  for (const change of [
    { frame: { ...frame, open: false } }, { frame: { open: true } },
    { frame: { ...frame, imeTopPx: 1718 } }, { frame: { ...frame, imeTopPx: 1768 } },
    { keyboard: 'com.google.android.inputmethod.latin.fake/.Ime' }, { keyboard: 'other/.Ime' },
    { value: ' ' }, { value: 'có nháp' }, { value: undefined },
  ]) assert.throws(() => checkGboardCalibration(info, { ...ready, ...change }), Missing);
});

function fakeKeys(values) {
  const calls = [];
  const waits = [];
  const host = {
    info,
    tapXY([x, y]) { this.shell('input', 'tap', x, y); },
    shell(...args) {
      assertDeviceCommand(['shell', ...args]);
      calls.push(args.join(' '));
    },
  };
  const read = async () => ({ ...ready, value: values.shift() });
  return { calls, waits, type: (sequence, options) => typeGboard(host, sequence, 'vni', read,
    { pause: async ms => waits.push(ms), ...options }) };
}

test('Gboard · tự bật Shift ở đầu ô, sửa chữ hoa tiếp theo bằng Backspace + Shift và giữ số 700 ms', async () => {
  const fake = fakeKeys(['', 'G', 'G m', 'G M']);
  await fake.type('G M6');
  assert.deepEqual(fake.calls, [
    'input tap 750 2034', 'input tap 822 2286', 'input tap 1188 2160',
    'input tap 1368 2160', 'input tap 132 2160', 'input tap 1188 2160',
    'input swipe 822 1910 822 1910 700',
  ]);
  assert.deepEqual(fake.waits, Array(7).fill(150));
});

test('Gboard · sửa G đầu ô đúng một lần, dừng nếu còn sai hoặc giá trị đã đổi trước khi xóa', async () => {
  const fake = fakeKeys(['', 'g', 'g']);
  await assert.rejects(fake.type('Ga', { keyDelayMs: 50 }), /Không sửa được chữ hoa G/);
  assert.deepEqual(fake.calls, ['input tap 750 2034', 'input tap 1368 2160', 'input tap 132 2160', 'input tap 750 2034']);
  assert.deepEqual(fake.waits, [50, 50, 50, 50]);
  const changed = fakeKeys(['khác']);
  await assert.rejects(changed.type('G', { previous: 'Ga' }), Missing);
  assert.deepEqual(changed.calls, []);
});

test('IME-VI · lệch chữ khi tự gõ chưa kết luận hình học, vẫn bắt phím tắt hoặc đổi IME', () => {
  const sample = {
    imeAutoType: true, observed: viLayouts.vni, beforeMarker: 'card', afterMarker: 'card',
    fullyVisible: true, gapDp: 8, hasAction: true, buttonAbove: true, clickable: true,
    keyboardBefore: keyboard, keyboardAfter: keyboard,
  };
  assert.equal(evaluateViField(sample).status, 'NOT_TESTED');
  assert.equal(evaluateViField({ ...sample, observed: viTargetText.normalize('NFD') }).status, 'PASS');
  for (const change of [
    { imeAutoType: false }, { paletteUnexpected: true }, { afterMarker: 'other' }, { keyboardAfter: 'other/.Ime' },
  ]) assert.equal(evaluateViField({ ...sample, ...change }).status, 'PRODUCT_BUG_REPRODUCED');
  for (const change of [{ gapDp: 7.9 }, { fullyVisible: false }, { buttonAbove: false }, { clickable: false }]) {
    assert.equal(evaluateViField({ ...sample, ...change }).status, 'NOT_TESTED');
  }
});

// Chỉ dựng màn Tìm nhanh. Các luồng khác trả Missing để kiểm tra harness vẫn đo ô tiếp theo.
async function runPalette(t, outputs, imeAutoType, { coveredFirst = false, draft = '' } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-gboard-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const c = { folder, result: { key: 'IME-VI-device' }, step() {}, shot: id => id + '.png' };
  let palette = false, open = false, value = draft, taps = 0, deletes = 0, subtypeReads = 0;
  const unavailable = () => { throw new Missing('Ngoài màn giả'); };
  const a = {
    usb: true, name: qaPkg, info, verifyDevice() {}, active: () => true,
    reader: unavailable, manage: unavailable, png() {}, assertForeground() {},
    back() { open = false; },
    shell(...args) {
      assertDeviceCommand(['shell', ...args]);
      if (args[3] === 'default_input_method') return keyboard;
      if (args[3] === 'selected_input_method_subtype') return String(++subtypeReads);
      if (args[1] === 'input_method') return 'mInputShown=' + open;
      if (args[1] === 'window') return open ? 'mImeFrame=[0,1743][1504,2400]' : '';
      assert.fail('Lệnh ngoài dự kiến ' + args.join(' '));
    },
    async dump() {
      if (!palette) return [{ label: 'Tổng quan học tập', visible: true, cls: 'TextView' }];
      return [
        { label: 'Đóng bảng lệnh nhanh', visible: true, clickable: true, b: [20, 40, 50, 80] },
        { cls: 'EditText', value, visible: true, focused: open,
          b: [10, 100, 1000, coveredFirst && taps === viLayouts.telex.length ? 1740 : 240] },
      ];
    },
    async tap(rx) {
      if (!rx.test('Tìm nhanh')) unavailable();
      palette = true;
    },
    tapXY([x]) {
      if (x === 20) { palette = false; return; }
      if (x === 10) { open = true; if (!imeAutoType) value = outputs.shift(); return; }
      if (x === 1368) { deletes++; value = value.slice(0, -1); return; }
      taps++;
      value = taps % viLayouts.telex.length ? 'G' : outputs.shift();
    },
  };
  const expectBug = coveredFirst && outputs.at(-1) === viTargetText;
  const result = runImeVi(a, c, 'telex', { imeAutoType, pause, log() {}, stableMs: 0, pollMs: 0 });
  if (expectBug) assert.equal(await result, true);
  else await assert.rejects(result, /ô IME-VI/);
  const report = c.result.imeVi;
  const row = report.fields.find(f => f.id === 'palette-search');
  const prompts = fs.readFileSync(path.join(folder, 'IME-VI-prompts.md'), 'utf8');
  return { report, row, prompts, taps, deletes };
}

test('IME-VI · xóa theo observed, thử lại đúng một lần, lưu ảnh và subtype kể cả khi còn lệch', async t => {
  for (const last of ['Gaa', viTargetText]) {
    const { row, prompts, report, taps, deletes } = await runPalette(t, ['Gaa', last], true);
    assert.equal(taps, viLayouts.telex.length * 2);
    assert.equal(deletes, 3);
    assert.equal(row.attempts, 2);
    assert.equal(row.observed, last);
    assert.equal(row.typedImage, 'palette-search-typed.png');
    assert.equal(row.firstAttempt.observed, 'Gaa');
    assert.equal(row.firstAttempt.image, 'palette-search-typed-1.png');
    assert.equal(row.status, last === viTargetText ? 'PASS' : 'NOT_TESTED');
    if (last !== viTargetText) assert.equal(row.reason, 'auto-type lệch kỳ vọng — cần PO gõ tay xác nhận');
    assert.equal(report.inputMode, 'auto-tap-gboard');
    assert.equal(report.calibrationProfile, gboardProfile.id);
    assert.deepEqual(report.selected_input_method_subtype, { before: '1', after: '2' });
    assert.ok(prompts.includes(report.inputNote) && prompts.includes(gboardProfile.id));
    assert.match(prompts, /selected_input_method_subtype sau: `2`/);
    assert.doesNotMatch(prompts, /Hãy gõ/);
  }
});

test('IME-VI · mặc định chờ PO gõ tay, không chạm phím', async t => {
  const { row, report, prompts, taps } = await runPalette(t, [viTargetText], undefined);
  assert.equal(row.status, 'PASS');
  assert.equal(report.inputMode, 'manual');
  assert.equal(taps, 0);
  assert.match(prompts, /Hãy gõ trên Gboard/);
});

test('IME-VI · không chạm Gboard khi có nháp và giữ lỗi khoảng hở dù lần gõ lại đúng chữ', async t => {
  const draft = await runPalette(t, [], true, { draft: 'QA' });
  assert.equal(draft.row.status, 'NOT_TESTED');
  assert.match(draft.row.reason, /chưa rỗng/);
  assert.equal(draft.taps + draft.deletes, 0);
  const { row } = await runPalette(t, ['Gaa', viTargetText], true, { coveredFirst: true });
  assert.equal(row.textMatch, true);
  assert.equal(row.status, 'PRODUCT_BUG_REPRODUCED');
  assert.equal(row.firstAttempt.geometryPass, false);
  assert.match(row.reason, /khoảng hở/);
  const retry = await runPalette(t, ['Gaa', 'Gaa'], true, { coveredFirst: true });
  assert.equal(retry.row.status, 'NOT_TESTED');
  assert.match(retry.row.reason, /PO gõ tay/);
});
