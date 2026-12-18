import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { matrix, old, newRun, clean, Missing, qa, command } from './common.mjs';
import { device, pkg, allowDevice, adbFailure, app, waitForBoot } from './android-host.mjs';
import { measure, parse, classifyTheme, overlap, logSummary } from './measure.mjs';
import { marker, matches } from './windows.mjs';
import { closed } from './retention.mjs';

const read = file => fs.readFileSync(old + '/' + file);
const offline = { skip: !fs.existsSync(old) };

test('PowerShell 5.1 · chỉ mặc định 100% khi thiếu khóa hoặc giá trị', { skip: process.platform !== 'win32' }, () => {
  // Thay cmdlet trong tiến trình con, không đọc registry hoặc mở cửa sổ.
  const output = command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    function Get-ItemProperty {
      switch ($sample) {
        'no-key' { throw [System.Management.Automation.ItemNotFoundException]::new() }
        'no-value' { return [pscustomobject]@{} }
        'denied' { throw [UnauthorizedAccessException]::new() }
        default { return [pscustomobject]@{ TextScaleFactor = $sample } }
      }
    }
    $rows = foreach ($sample in 'no-key','no-value',125,0,'denied') {
      try { & .\\text-scale.ps1 } catch { $_.Exception.GetType().Name }
    }
    ConvertTo-Json -InputObject $rows -Compress
  `], { cwd: import.meta.dirname });
  const absent = { fontScale: 1, textScaleSource: 'default-absent' };
  assert.deepEqual(JSON.parse(output), [absent, absent, { fontScale: 1.25, textScaleSource: 'registry' },
    'RuntimeException', 'UnauthorizedAccessException']);
});

test('adb lỗi · giữ cả hai luồng, xóa serial trước khi giới hạn độ dài', () => {
  const target = 'usb-test-001';
  const fake = String.raw`
    console.error('\r\nadb: usb-test-001 offline\r\nretry emulator-9999');
    console.log('detail usb-test-001 D:\\Users\\qa\\file');
    process.exitCode = 1;
  `;
  assert.throws(() => command(process.execPath, ['-e', fake], {
    failure: result => adbFailure(['shell','getprop','sys.boot_completed'], target, result),
  }), err => {
    assert.ok(!(err instanceof Missing));
    const reason = clean(err);
    assert.match(reason, /exit 1 · stderr: adb: <target> offline · retry <avd> · stdout: detail <target> <path>/);
    assert.doesNotMatch(reason, /usb-test|9999|Users|[\r\n]/);
    return true;
  });
  const failed = stdout => clean(adbFailure(['wait-for-device'], target, { status: 1, stdout }));
  assert.match(failed('only stdout'), /stderr: <trống> · stdout: only stdout/);
  assert.match(failed(''), /wait-for-device exit 1 · stderr: <trống> · stdout: <trống>/);
});

test('AVD · hết hạn cold boot vẫn giữ lý do adb, lỗi khởi tạo dừng ngay', async t => {
  const target = 'emulator-9999';
  const fail = args => { throw adbFailure(args, target, { error: { code: 'ENOENT' } }); };
  await assert.rejects(waitForBoot(fail, () => {}), /wait-for-device ENOENT/);
  t.mock.timers.enable({ apis: ['Date'], now: 1 });
  const timeout = args => { throw adbFailure(args, target, { error: { code: 'ETIMEDOUT' }, stderr: 'waiting' }); };
  await assert.rejects(waitForBoot(timeout, () => {}, async ms => t.mock.timers.tick(ms)),
    /240 s .*wait-for-device ETIMEDOUT · stderr: waiting/);
  assert.ok(Date.now() >= 240000);
});

test('AVD · đợi lại sau offline, chỉ sẵn sàng khi boot_completed là 1', async () => {
  const calls = [];
  const adb = (args, binary, timeout) => {
    assert.ok(timeout > 0 && timeout <= 10000);
    calls.push(args.join(' '));
    if (calls.length === 1) throw adbFailure(args, 'emulator-9999', { status: 1, stderr: 'offline' });
    return calls.length === 4 ? '1' : '0';
  };
  await waitForBoot(adb, () => {}, async () => {});
  assert.deepEqual(calls, ['wait-for-device','wait-for-device','shell getprop sys.boot_completed','shell getprop sys.boot_completed']);
});

test('AVD · thiếu đúng gói QA là NOT_TESTED, không nhầm với w4qa', () => {
  assert.throws(() => app(() => 'package:' + pkg + '.w4qa', pkg),
    e => e instanceof Missing && e.message.includes('Thiếu gói QA ' + pkg));
});

test('không gọi adb khi chưa xác nhận, chặn production và đích trống', () => {
  assert.throws(() => device(false), Missing);
  const qaPkg = 'package:' + pkg + '.w4qa';
  assert.throws(() => allowDevice('package:' + pkg + '\n' + qaPkg), Missing);
  assert.throws(() => allowDevice(''), Missing);
  assert.doesNotThrow(() => allowDevice(qaPkg));
});
test('từ chối đích audit cũ, kể cả bên dưới thư mục ảnh', () => {
  assert.throws(() => newRun(old, '1'.repeat(40), 'abcdef', '2026-12-18'), Missing);
  assert.throws(() => newRun(old + '/sub', '1'.repeat(40), 'abcdef', '2026-12-18'), Missing);
});
test('marker phải trỏ đúng thư mục QA', offline, () => {
  assert.throws(() => marker(qa + '/app', qa + '/app'), Missing);
  marker(qa + '/app', qa + '/qa-root');
});
test('ẩn đích, tài khoản, giữ tỷ lệ màn hình', () => {
  assert.equal(clean('emulator-9999 768@100% D:\\Users\\qa\\x'), '<avd> 768@100% <path>');
});
test('FSRS đối chiếu lịch thật và đơn vị hiển thị', () => {
  const row = { minutes: 49 * 1440, due: 1, logDue: 1, days: 49, cardDays: 49 };
  assert.equal(matches('Tốt 4 tháng', row), false);
  assert.equal(matches('Tốt 2 tháng', row), true);
  assert.equal(matches('Tốt 2 tháng', { ...row, due: 2 }), false);
  assert.throws(() => matches('Tốt', row), Missing);
});
test('không tính giao nếu hai vùng tách theo trục x', () => {
  assert.equal(overlap([1,1,2,4], [3,1,4,4]), 0);
});
test('ma trận đủ ba theme và 3 ô Sao lưu', () => {
  const cells = matrix();
  assert.equal(cells.length, 36);
  assert.equal(cells.filter(x => x.screen === 'backup').length, 3);
  assert.ok(cells.every(x => !x.win));
});
test('V10 đối chiếu XML phoneL cũ, status bar từ nhật ký cũ', offline, () => {
  const xml = read('_data/android/ui-phoneL-dashboard-weakness-port-obsidian.xml');
  const nodes = parse(xml.toString(), pkg);
  assert.throws(() => measure(nodes, ''), Missing);
  assert.throws(() => parse(xml.toString(), pkg + '.w4qa'), Missing);
  const { px } = measure(nodes, 'mType=statusBars mFrame=[0,0][1080,66]');
  assert.deepEqual(px, { status: 33, filterSummary: [39,39], chipSummary: [44,44,44], chipFirst: [30,30,30] });
});
test('V9 nhận diện cặp ảnh cũ và đối chứng 15 s', offline, () => {
  for (const [name, expected] of [['t2-theme-ivory-applied-before-back','ivory'], ['t2-b-relaunch','dark'],
    ['t3-b-relaunch','ivory'], ['t8-theme-dark-async-before-back','dark']]) {
    assert.equal(classifyTheme(read('_verify/V9-' + name + '.png')), expected);
  }
});
test('logcat không xuất dòng thô, không tính crash gói khác', () => {
  const rec = logSummary('100.001 442 441 F libc: FORTIFY\n100.100 443 443 F libc: Fatal signal', pkg, '442');
  assert.deepEqual(rec, { package: pkg, lines: 1, FORTIFY: 1, fatal: 0, died: 0, ANR: 0 });
});
test('chưa đóng form thì không xác nhận lưu', offline, () => {
  const base = read('android/A-reader-open-phoneL-port-obsidian.png');
  const form = read('android/A-reader-highlight-create-phoneL-port-obsidian.png');
  assert.equal(closed(base,form,form).confirmed, false);
  assert.equal(closed(base,form,base).confirmed, true);
});
