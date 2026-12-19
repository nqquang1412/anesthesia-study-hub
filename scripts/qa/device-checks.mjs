import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { clean, Missing } from './common.mjs';
import {
  DeviceGuardError,
  assertDeviceCommand,
  deviceProfile,
  deviceSeedRemote,
  deviceSerialSha256,
  deviceSession,
  parseDisplayMetrics,
  parseWakefulness,
  pkg,
  qaPkg,
  readApk,
  serialHash,
  verifyDeviceIdentity,
} from './android-host.mjs';
import { withDeviceFontScale } from './android-device.mjs';
import { ForegroundError, guarded } from './android-foreground.mjs';
import { exitAppForRetention } from './retention.mjs';
import { readUiPrefsFile, runColdStart } from './android-cold-start.mjs';
import { deviceProfiles, imeReport } from './ime-measure.mjs';
import { evaluateViField, parseImeLayout, viFields, viTargetText } from './android-ime-vi.mjs';
import { isNonAppActivity, runPredictiveBack, swipeBackFromLeftEdge } from './android-pback.mjs';
import { installHelper } from './ax-hold.mjs';

const sampleUuid = '12345678-1234-4123-8123-123456789abc';
const sampleXml = `/sdcard/ash_ui_${sampleUuid}.xml`;
const sampleAxDir = `/data/local/tmp/ash_ax_${sampleUuid}`;
const sampleAxJar = `${sampleAxDir}/ax.jar`;
const verifiedApk = 'D:\\Dev\\ash-local-archives\\ui-audit-20261217\\qa-apks\\7381d7b-w4qa-arm64-v8a.apk';
const mainComp = `${qaPkg}/${pkg}.MainActivity`;

test('device allowlist · cho phép đúng các lệnh đọc và thao tác tối thiểu hợp lệ', () => {
  const ctx = { verifiedApkFile: verifiedApk, pushedSeed: false };
  const allowed = [
    ['devices'],
    ['devices', '-l'],
    ['get-serialno'],
    ['install', '-r', verifiedApk],
    ['push', 'D:\\seed\\ash_ui_audit_seed.zip', deviceSeedRemote],
    ['push', 'C:\\Temp\\ax.jar', sampleAxJar],
    ['exec-out', 'screencap', '-p'],
    ['exec-out', 'cat', sampleXml],
    ['logcat', '-b', 'main', '-b', 'system', '-b', 'crash', '-b', 'events', '-d', '-v', 'threadtime', '-v', 'epoch', '-T', '1734600000.000'],
    ['shell', 'getprop', 'ro.product.model'],
    ['shell', 'dumpsys', 'window'],
    ['shell', 'dumpsys', 'window', '-a'],
    ['shell', 'dumpsys', 'window', 'displays'],
    ['shell', 'dumpsys', 'activity', 'activities'],
    ['shell', 'dumpsys', 'activity', 'exit-info', qaPkg],
    ['shell', 'dumpsys', 'input_method'],
    ['shell', 'dumpsys', 'power'],
    ['shell', 'dumpsys', 'display'],
    ['shell', 'dumpsys', 'package', qaPkg],
    ['shell', 'settings', 'get', 'system', 'font_scale'],
    ['shell', 'settings', 'get', 'secure', 'default_input_method'],
    ['shell', 'settings', 'get', 'secure', 'navigation_mode'],
    ['shell', 'settings', 'put', 'system', 'font_scale', '1.3'],
    ['shell', 'settings', 'put', 'system', 'font_scale', '1.0'],
    ['shell', 'settings', 'delete', 'system', 'font_scale'],
    ['shell', 'wm', 'size'],
    ['shell', 'wm', 'density'],
    ['shell', 'pm', 'list', 'packages'],
    ['shell', 'pm', 'list', 'packages', 'anesthesiastudyhub'],
    ['shell', 'pm', 'list', 'packages', '-u', pkg],
    ['shell', 'uiautomator', 'dump', sampleXml],
    ['shell', 'input', 'tap', '500', '800'],
    ['shell', 'input', 'swipe', '500', '1800', '500', '900', '450'],
    ['shell', 'input', 'text', 'qaime'],
    ['shell', 'input', 'keyevent', '4'],
    ['shell', 'input', 'motionevent', 'DOWN', '2', '1200'],
    ['shell', 'input', 'motionevent', 'MOVE', '420', '1200'],
    ['shell', 'input', 'motionevent', 'UP', '420', '1200'],
    ['shell', 'rm', '-f', sampleXml],
    ['shell', 'rm', '-f', sampleAxJar],
    ['shell', 'mkdir', '-m', '700', sampleAxDir],
    ['shell', 'rmdir', sampleAxDir],
    ['shell', 'chmod', '400', sampleAxJar],
    ['shell', 'am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-p', qaPkg],
    ['shell', 'am', 'start', '-W', '-n', mainComp],
    ['shell', 'am', 'force-stop', qaPkg],
    ['shell', 'pidof', qaPkg],
    ['shell', 'date', '+%s'],
    ['shell', 'date', '+%Y-%m-%d'],
    ['shell', 'log', '-t', 'ASH_QA_V9', sampleUuid],
    ['shell', 'sha256sum', deviceSeedRemote],
    ['shell', 'ls', deviceSeedRemote],
    ['shell', 'stat', '-c', '%s', deviceSeedRemote],
    ['shell', `CLASSPATH=${sampleAxJar}:/system/framework/uiautomator.jar`, 'app_process', '/system/bin', 'V9Back', qaPkg, '200', '400'],
  ];
  for (const args of allowed) {
    assert.doesNotThrow(() => assertDeviceCommand(args, ctx), 'Lẽ ra cho phép: ' + args.join(' '));
  }
  // Chỉ cho phép rm -f seed ZIP khi chính lượt chạy đã push.
  assert.throws(() => assertDeviceCommand(['shell', 'rm', '-f', deviceSeedRemote], { pushedSeed: false }), DeviceGuardError);
  assert.doesNotThrow(() => assertDeviceCommand(['shell', 'rm', '-f', deviceSeedRemote], { pushedSeed: true }));
});

test('device allowlist · chặn tuyệt đối lệnh phá hủy, root, wm ghi, settings ngoài font_scale và gói production', () => {
  const ctx = { verifiedApkFile: verifiedApk, pushedSeed: true };
  const forbidden = [
    ['uninstall', qaPkg],
    ['uninstall', pkg],
    ['root'],
    ['unroot'],
    ['reboot'],
    ['remount'],
    ['pull', '/sdcard/Download/a.zip', 'a.zip'],
    ['shell', 'run-as', qaPkg, 'ls'],
    ['shell', 'pm', 'clear', qaPkg],
    ['shell', 'pm', 'clear', pkg],
    ['shell', 'pm', 'uninstall', qaPkg],
    ['shell', 'pm', 'disable-user', qaPkg],
    ['shell', 'pm', 'grant', qaPkg, 'android.permission.CAMERA'],
    ['shell', 'cmd', 'package', 'list', 'packages'],
    ['shell', 'wm', 'size', '1080x2400'],
    ['shell', 'wm', 'size', 'reset'],
    ['shell', 'wm', 'density', '440'],
    ['shell', 'wm', 'density', 'reset'],
    ['shell', 'settings', 'put', 'system', 'user_rotation', '1'],
    ['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'],
    ['shell', 'settings', 'put', 'secure', 'default_input_method', 'com.other/.Ime'],
    ['shell', 'settings', 'put', 'global', 'stay_on_while_plugged_in', '3'],
    ['shell', 'settings', 'put', 'global', 'always_finish_activities', '1'],
    ['shell', 'settings', 'put', 'system', 'font_scale', '3.0'],
    ['shell', 'settings', 'put', 'system', 'font_scale', '0.2'],
    ['shell', 'settings', 'delete', 'secure', 'default_input_method'],
    ['shell', 'am', 'force-stop', pkg],
    ['shell', 'am', 'start', '-W', '-p', pkg],
    ['shell', 'am', 'start', '-W', '-f', '0x50000000', '-n', mainComp],
    ['shell', 'am', 'dumpheap', '1234', '/data/local/tmp/a.hprof'],
    ['shell', 'dumpsys', 'package', pkg],
    ['shell', 'dumpsys', 'activity', 'exit-info', pkg],
    ['shell', 'pidof', pkg],
    ['shell', 'debuggerd', '-b', '1234'],
    ['logcat', '-c'],
    ['logcat', '-b', 'main'],
    ['shell', 'rm', '-f', '/sdcard/Download/user.pdf'],
    ['shell', 'rm', '-rf', '/sdcard/Download'],
    ['push', 'D:\\a.zip', '/sdcard/other.zip'],
    ['push', 'D:\\repo\\data\\secrets\\k.txt', deviceSeedRemote],
    ['install', '-r', 'D:\\other.apk'],
    ['shell', 'input', 'keyevent', '26'],
    ['shell', 'input', 'text', 'foo;rm'],
    ['shell', 'getprop', 'ro.product.model;id'],
    ['shell', `CLASSPATH=${sampleAxJar}:/system/framework/uiautomator.jar`, 'app_process', '/system/bin', 'V9Back', pkg],
  ];
  for (const args of forbidden) {
    assert.throws(
      () => assertDeviceCommand(args, ctx),
      DeviceGuardError,
      'Phải chặn: ' + args.join(' '),
    );
  }
});

test('verifyDeviceIdentity · chặn sai hash serial, model, API, ABI hoặc có wm override', () => {
  assert.throws(
    () => verifyDeviceIdentity('WRONG_SERIAL_123', () => '', () => ''),
    DeviceGuardError,
  );
  assert.throws(
    () => verifyDeviceIdentity('emulator-5560', () => '', () => ''),
    Missing,
  );
  // Kiểm tra hàm parseDisplayMetrics từ chối wm override và đọc đúng dọc/ngang.
  assert.throws(
    () => parseDisplayMetrics('cur=1504x2400 rotation=0', 'Physical size: 1504x2400\nOverride size: 1080x2400', 'Physical density: 360'),
    DeviceGuardError,
  );
  assert.throws(
    () => parseDisplayMetrics('cur=1504x2400 rotation=0', 'Physical size: 1504x2400', 'Physical density: 360\nOverride density: 440'),
    DeviceGuardError,
  );
  const port = parseDisplayMetrics('mCurrentRotation=ROTATION_0 cur=1504x2400', 'Physical size: 1504x2400', 'Physical density: 360');
  assert.equal(port.orientation, 'portrait');
  assert.equal(port.width, 1504);
  assert.equal(port.height, 2400);
  assert.equal(port.rotation, 0);
  const land = parseDisplayMetrics('mCurrentRotation=ROTATION_90 cur=2400x1504', 'Physical size: 1504x2400', 'Physical density: 360');
  assert.equal(land.orientation, 'landscape');
  assert.equal(land.width, 2400);
  assert.equal(land.height, 1504);
  assert.equal(land.rotation, 1);
  assert.equal(parseWakefulness('Display Power: state=ON\n  mWakefulness=Awake\n'), 'Awake');
  assert.equal(serialHash('test-serial').length, 64);
  assert.equal(deviceSerialSha256.length, 64);
  assert.equal(deviceProfile.api, 36);
  assert.equal(deviceProfile.abi, 'arm64-v8a');
});

test('device CLI (run.mjs & run-qa.ps1) · chặn thiếu xác nhận, thiếu env, trộn target, production AppId và sai ca', () => {
  const runScript = path.join(import.meta.dirname, 'run.mjs');
  const psScript = path.join(import.meta.dirname, 'run-qa.ps1');
  const envBase = { ...process.env };
  delete envBase.ASH_QA_DEVICE;

  // 1. Thiếu --device-confirmed trên run.mjs.
  const noConfirm = spawnSync(process.execPath, [runScript, 'V10', 'device', '1', 'invalid'], {
    windowsHide: true, encoding: 'utf8', env: { ...envBase, ASH_QA_DEVICE: 'DUMMY' },
  });
  assert.notEqual(noConfirm.status, 0);
  assert.match(noConfirm.stderr, /device-confirmed/i);

  // 2. Thiếu ASH_QA_DEVICE trên run.mjs.
  const noEnv = spawnSync(process.execPath, [runScript, 'V10', 'device', '1', 'invalid', '--device-confirmed'], {
    windowsHide: true, encoding: 'utf8', env: envBase,
  });
  assert.notEqual(noEnv.status, 0);
  assert.match(noEnv.stderr, /ASH_QA_DEVICE/);

  // 3. Trộn device với avd trên run.mjs.
  const mixed = spawnSync(process.execPath, [runScript, 'V10', 'avd,device', '1', 'invalid', '--device-confirmed'], {
    windowsHide: true, encoding: 'utf8', env: { ...envBase, ASH_QA_DEVICE: 'DUMMY' },
  });
  assert.notEqual(mixed.status, 0);
  assert.match(mixed.stderr, /chạy riêng/);

  // 4. AppId production bị từ chối trên device.
  const prodId = spawnSync(process.execPath, [runScript, 'V10', 'device', '1', 'invalid', '--device-confirmed', '--app-id=' + pkg], {
    windowsHide: true, encoding: 'utf8', env: { ...envBase, ASH_QA_DEVICE: 'DUMMY' },
  });
  assert.notEqual(prodId.status, 0);
  assert.match(prodId.stderr, /\.w4qa/);

  // 5. Ca AVD-only (DKA/HEAP) bị từ chối trên device.
  const avdOnly = spawnSync(process.execPath, [runScript, 'DKA', 'device', '1', 'invalid', '--device-confirmed'], {
    windowsHide: true, encoding: 'utf8', env: { ...envBase, ASH_QA_DEVICE: 'DUMMY' },
  });
  assert.notEqual(avdOnly.status, 0);
  assert.match(avdOnly.stderr, /không chạy trên target device/i);

  // 6. IME-VI thiếu --ime-layout bị từ chối; PBACK trên AVD bị từ chối.
  const noLayout = spawnSync(process.execPath, [runScript, 'IME-VI', 'device', '1', 'invalid', '--device-confirmed'], {
    windowsHide: true, encoding: 'utf8', env: { ...envBase, ASH_QA_DEVICE: 'DUMMY' },
  });
  assert.notEqual(noLayout.status, 0);
  assert.match(noLayout.stderr, /ImeLayout/);

  const pbackAvd = spawnSync(process.execPath, [runScript, 'PBACK', 'avd', '1', 'invalid'], {
    windowsHide: true, encoding: 'utf8', env: envBase,
  });
  assert.notEqual(pbackAvd.status, 0);
  assert.match(pbackAvd.stderr, /chỉ chạy với -Targets device/);

  // 7. PowerShell run-qa.ps1 từ chối trộn target, thiếu -DeviceConfirmed, và AppId production.
  for (const [args, expectRe] of [
    [`-Targets win,device -DeviceConfirmed -OutDir invalid`, /chạy riêng/],
    [`-Targets device -OutDir invalid`, /DeviceConfirmed/],
    [`-Targets device -DeviceConfirmed -AppId ${pkg} -OutDir invalid`, /\.w4qa/],
    [`-Cases IME-VI -Targets device -DeviceConfirmed -OutDir invalid`, /ImeLayout/],
  ]) {
    const ps = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `[Console]::OutputEncoding = [Text.Encoding]::UTF8; $env:ASH_QA_DEVICE='DUMMY'; try { & '${psScript.replaceAll("'", "''")}' ${args} } catch { [Console]::WriteLine($_.Exception.Message); exit 7 }`,
    ], { windowsHide: true, encoding: 'utf8' });
    assert.equal(ps.status, 7, args);
    assert.match(ps.stdout, expectRe, args);
  }
});

test('withDeviceFontScale · luôn khôi phục font_scale gốc (kể cả null) khi work ném lỗi và báo lỗi nếu đọc lại lệch', async () => {
  const pause = async () => {};
  // Trường hợp gốc là null: đổi sang 1.3 → ném lỗi → delete khôi phục null.
  let font = 'null';
  const calls = [];
  const host = {
    verifyDevice() { calls.push('verify'); },
    shell(...args) {
      calls.push(args.join(' '));
      if (args[1] === 'get') return font;
      if (args[1] === 'put') { font = args[4]; return ''; }
      if (args[1] === 'delete') { font = 'null'; return ''; }
      throw new Error('unexpected');
    },
  };
  await assert.rejects(
    withDeviceFontScale(host, 1.3, async () => {
      assert.equal(font, '1.3');
      throw new Error('boom');
    }, pause),
    /boom/,
  );
  assert.equal(font, 'null');
  assert.ok(calls.includes('settings put system font_scale 1.3'));
  assert.ok(calls.includes('settings delete system font_scale'));

  // Trường hợp đọc lại sau khôi phục bị lệch → báo lỗi DeviceGuardError.
  let stuckFont = '1.1';
  const badHost = {
    verifyDevice() {},
    shell(...args) {
      if (args[1] === 'get') return stuckFont;
      if (args[1] === 'put' && args[4] === '1.3') { stuckFont = '1.3'; return ''; }
      // Giả lập khôi phục không có tác dụng (vẫn giữ 1.3 thay vì 1.1).
      return '';
    },
  };
  await assert.rejects(
    withDeviceFontScale(badHost, 1.3, async () => 'ok', pause),
    DeviceGuardError,
  );
});

test('readApk trên target device · bắt buộc build meta arm64-v8a và native-code arm64-v8a, từ chối x86_64', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-dev-apk-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const apkFile = path.join(dir, '7381d7b-w4qa-arm64-v8a.apk');
  fs.writeFileSync(apkFile, Buffer.from('fake-arm64-apk'));
  const hash = createHash('sha256').update(fs.readFileSync(apkFile)).digest('hex');
  const refSha = '7381d7b7b9b1f45915f666b775db8122c563b0be';
  const cert = '01bdc24d332e52e6830bac31fcec2890cbdab641777d2b85c7971deed4b8e5a8';
  const mockInspect = nativeCode => (file) => {
    if (file.endsWith('aapt2.exe')) {
      return `package: name='${qaPkg}' versionCode='3000' versionName='0.3.0'\nnative-code: '${nativeCode}'\n`;
    }
    return `Signer #1 certificate SHA-256 digest: ${cert}\n`;
  };

  // Thiếu build-7381d7b.json → bị từ chối trên device.
  assert.throws(
    () => readApk(['--app-id=' + qaPkg, '--apk=' + apkFile], new Set(['device']), mockInspect('arm64-v8a')),
    /arm64-v8a/,
  );

  // Meta ghi x86_64 → bị từ chối trên device.
  fs.writeFileSync(path.join(dir, 'build-7381d7b.json'), JSON.stringify([{ refSha, apkSha256: hash, abi: 'x86_64' }]));
  assert.throws(
    () => readApk(['--app-id=' + qaPkg, '--apk=' + apkFile], new Set(['device']), mockInspect('arm64-v8a')),
    /arm64-v8a/,
  );

  // Meta đúng arm64-v8a nhưng aapt2 báo x86_64 → bị từ chối.
  fs.writeFileSync(path.join(dir, 'build-7381d7b.json'), JSON.stringify([{ refSha, apkSha256: hash, abi: 'arm64-v8a' }]));
  assert.throws(
    () => readApk(['--app-id=' + qaPkg, '--apk=' + apkFile], new Set(['device']), mockInspect('x86_64')),
    /native-code arm64-v8a/,
  );

  // Cả meta và native-code đều arm64-v8a → ĐẠT.
  const ok = readApk(['--app-id=' + qaPkg, '--apk=' + apkFile], new Set(['device']), mockInspect('arm64-v8a'));
  assert.equal(ok.apkAbi, 'arm64-v8a');
  assert.equal(ok.apkRefSha, refSha);
  assert.deepEqual(ok.nativeAbis, ['arm64-v8a']);
});

test('H-002 và COLD-START trên thiết bị thật · force-stop chỉ sau verifyDevice() và chỉ .w4qa; ui-prefs.json trả NOT_TESTED', async () => {
  const pause = async () => {};
  const calls = [];
  const trial = {};
  const devHost = {
    name: qaPkg,
    usb: true,
    verifyDevice() { calls.push('verifyDevice'); },
    active: () => false,
    assertForeground() {},
    back() {},
    shell(...args) { calls.push(args.join(' ')); return ''; },
  };
  await exitAppForRetention(devHost, trial, pause);
  assert.equal(trial.reopenMode, 'cold');
  assert.deepEqual(calls, ['verifyDevice', 'am force-stop ' + qaPkg]);

  // Thiếu verifyDevice() trên usb=true → KHÔNG được force-stop.
  const unverifiedCalls = [];
  const trialUnverified = {};
  await assert.rejects(
    exitAppForRetention({
      name: qaPkg, usb: true, active: () => false, assertForeground() {}, back() {},
      shell(...args) { unverifiedCalls.push(args.join(' ')); return ''; },
    }, trialUnverified, pause),
    Missing,
  );
  assert.equal(trialUnverified.reopenMode, 'warm');
  assert.deepEqual(unverifiedCalls, []);

  // readUiPrefsFile trên thiết bị thật trả NOT_TESTED kèm lý do không root, không gọi adb root.
  const state = {};
  assert.equal(await readUiPrefsFile({ usb: true, name: qaPkg }, state, pause), 'NOT_TESTED');
  assert.match(state.note, /Không có quyền root/);

  // COLD-START chạy đạt trên thiết bị thật có verifyDevice().
  let running = true, pid = '501';
  const csCalls = [];
  const cCs = { result: {}, step() {}, shot() {} };
  const aCs = {
    name: qaPkg, usb: true, info: { width: 1504, height: 2400 },
    verifyDevice() { csCalls.push('verifyDevice'); },
    active: () => running,
    async start() { running = true; pid = '602'; },
    async tap() {},
    tapXY() {},
    png: () => Buffer.from('ivory'),
    shell(...args) {
      csCalls.push(args.join(' '));
      if (args[0] === 'am' && args[1] === 'force-stop') running = false;
      return '';
    },
    async dump() {
      return [
        { label: 'Sáng', cls: 'Button', visible: true, clickable: true, b: [100, 500, 300, 600] },
        { label: 'Có chân', cls: 'Button', visible: true, clickable: true, b: [100, 700, 300, 800] },
        { label: 'Dự báo & Nhịp', cls: 'Button', visible: true, clickable: true, b: [100, 500, 300, 600] },
        { label: 'Mục tiêu 42 mục/ngày', cls: 'TextView', visible: true, clickable: false, b: [100, 700, 400, 760] },
        { label: 'Lựa chọn này có hiệu lực khi chuyển sang giao diện tối.', cls: 'TextView', visible: true, clickable: false, b: [50, 900, 800, 950] },
      ];
    },
  };
  const bug = await runColdStart(aCs, cCs, pause, {
    appPid: () => pid,
    goHome: async () => {},
    readReadingFontUi: async () => true,
    setGoal: async () => ({ found: true }),
    restoreDefaults: async () => {},
    settingsTheme: () => ({ theme: 'ivory' }),
  });
  assert.equal(bug, false);
  assert.equal(cCs.result.coldStart.pidChanged, true);
  assert.equal(cCs.result.coldStart.uiPrefsFile, 'NOT_TESTED');
  const fsIdx = csCalls.indexOf('am force-stop ' + qaPkg);
  assert.ok(fsIdx > 0 && csCalls[fsIdx - 1] === 'verifyDevice');
});

test('guarded SAF picker · chỉ cho phép DocumentsUI trong phạm vi withSafPicker và chặn lại ngay sau khi thoát', async () => {
  const docsComp = 'com.google.android.documentsui/com.android.documentsui.picker.PickActivity';
  const otherComp = 'com.android.settings/.Settings';
  const prodComp = `${pkg}/${pkg}.MainActivity`;
  const state = { comp: mainComp };
  const makeWin = comp => [
    ` mCurrentFocus=Window{abc u0 ${comp}}`,
    ` mFocusedApp=ActivityRecord{a123 u0 ${comp} t7}`,
    'Display: mDisplayId=0',
    '  init=1504x2400 cur=1504x2400 app=1504x2300',
    '  * Task{123 #7 type=standard visible=true visibleRequested=true mode=fullscreen}',
    `  Window #2 Window{abc u0 ${comp}}:`,
    '    mDisplayId=0 rootTaskId=7',
    '    Frames: parent=[0,0][1504,2400] display=[0,0][1504,2400] frame=[0,0][1504,2400]',
  ].join('\n');

  const buildGuard = () => guarded({
    name: qaPkg,
    usb: true,
    info: { width: 1504, height: 2400 },
    shell(cmd, kind) {
      if (cmd === 'dumpsys' && kind === 'activity') return `  topResumedActivity=ActivityRecord{a123 u0 ${state.comp} t7}`;
      if (cmd === 'dumpsys' && kind === 'window') return makeWin(state.comp);
      return '';
    },
    adb() { return ''; },
  });

  // 1. Trong withSafPicker: DocumentsUI được phép; ngay sau khi thoát, DocumentsUI bị chặn.
  const g1 = buildGuard();
  await g1.withSafPicker(async () => {
    assert.equal(g1.isSafPickerActive(), true);
    state.comp = docsComp;
    assert.doesNotThrow(() => g1.assertForeground());
  });
  assert.equal(g1.isSafPickerActive(), false);
  assert.throws(() => g1.assertForeground(), ForegroundError);

  // 2. Trong withSafPicker mà ném lỗi vẫn phải tắt cờ safActive trong finally.
  state.comp = mainComp;
  const g2 = buildGuard();
  await assert.rejects(g2.withSafPicker(async () => { throw new Error('abort'); }), /abort/);
  assert.equal(g2.isSafPickerActive(), false);
  state.comp = docsComp;
  assert.throws(() => g2.assertForeground(), ForegroundError);

  // 3. Ngay cả trong withSafPicker, gói khác và gói production vẫn bị chặn.
  for (const forbidden of [otherComp, prodComp]) {
    state.comp = forbidden;
    const g3 = buildGuard();
    await assert.rejects(g3.withSafPicker(async () => { g3.assertForeground(); }), ForegroundError);
  }

  // 4. Trên AVD (usb=false), withSafPicker bị từ chối.
  const gAvd = guarded({ name: qaPkg, usb: false, info: { width: 1080, height: 2400 }, shell() { return ''; }, adb() { return ''; } });
  await assert.rejects(gAvd.withSafPicker(async () => {}), ForegroundError);
});

test('IME thiết bị thật, IME-VI, PBACK, clean redaction và ax-hold trên thiết bị', async () => {
  // 1. imeReport('device') dùng 4 profile tablet (88 dòng), Laban Key NOT_TESTED.
  assert.deepEqual(deviceProfiles.map(p => p.key), ['tabletP-fs100', 'tabletP-fs130', 'tabletL-fs130', 'tabletL-fs100']);
  const rep = imeReport('device');
  assert.equal(rep.rows.length, 88);
  assert.equal(rep.realDevice['Laban Key'], 'NOT_TESTED');
  assert.equal(rep.realDevice.Gboard, 'MEASURED');

  // 2. IME-VI: parseImeLayout, NFC match, shortcut trigger, gapDp, Devine NOT_APPLICABLE.
  assert.equal(parseImeLayout(['--ime-layout=telex'], true), 'telex');
  assert.equal(parseImeLayout(['--ime-layout=VNI'], true), 'vni');
  assert.throws(() => parseImeLayout([], true), Missing);
  assert.throws(() => parseImeLayout(['--ime-layout=qwerty'], true), Missing);
  const devine = viFields.find(f => f.id === 'devine-height');
  assert.equal(devine.applicable, false);
  assert.equal(devine.status, 'NOT_APPLICABLE');

  const nfd = viTargetText.normalize('NFD');
  const passEval = evaluateViField({
    observed: nfd,
    beforeMarker: 'reader-highlight',
    afterMarker: 'reader-highlight',
    paletteUnexpected: false,
    gapDp: 12.5,
    fullyVisible: true,
    buttonAbove: true,
    clickable: true,
    hasAction: true,
    keyboardBefore: 'com.google.android.inputmethod.latin/.LatinIME',
    keyboardAfter: 'com.google.android.inputmethod.latin/.LatinIME',
  });
  assert.equal(passEval.status, 'PASS');
  assert.equal(passEval.textMatch, true);

  const shortcutBug = evaluateViField({
    observed: viTargetText,
    beforeMarker: 'reader-highlight',
    afterMarker: 'reader-highlight',
    paletteUnexpected: true,
    gapDp: 12,
    fullyVisible: true,
    buttonAbove: true,
    clickable: true,
    hasAction: true,
  });
  assert.equal(shortcutBug.status, 'PRODUCT_BUG_REPRODUCED');
  assert.equal(shortcutBug.noShortcutTriggered, false);

  const gapBug = evaluateViField({
    observed: viTargetText,
    beforeMarker: 'handbook-editor',
    afterMarker: 'handbook-editor',
    gapDp: 4,
    fullyVisible: true,
    buttonAbove: true,
    clickable: true,
    hasAction: true,
  });
  assert.equal(gapBug.status, 'PRODUCT_BUG_REPRODUCED');

  // 3. PBACK: navigation_mode !== 2 → NOT_TESTED (Missing); isNonAppActivity phân biệt đúng.
  assert.equal(isNonAppActivity('cn.nubia.launcher/.Launcher'), true);
  assert.equal(isNonAppActivity(mainComp), false);
  assert.equal(isNonAppActivity(`${pkg}/${pkg}.MainActivity`), false);
  await assert.rejects(
    runPredictiveBack({
      usb: true, name: qaPkg, info: { api: 36, width: 1504, height: 2400 },
      verifyDevice() {},
      shell(...args) {
        if (args[0] === 'settings') return '0';
        return '';
      },
    }, { result: {}, step() {}, shot() {} }, { pause: async () => {} }),
    /navigation_mode=0/,
  );

  // 4. ax-hold trên thiết bị thật chặn AxHold và chặn gói production.
  assert.throws(() => installHelper({ usb: true, name: qaPkg, verifyDevice() {} }, 'AxHold'), Missing);
  assert.throws(() => installHelper({ usb: true, name: pkg, verifyDevice() {} }, 'V9Back'), Missing);

  // 5. clean() ẩn serial đặt trong ASH_QA_DEVICE.
  const prev = process.env.ASH_QA_DEVICE;
  try {
    process.env.ASH_QA_DEVICE = 'FAKE_SERIAL_999';
    assert.equal(clean('Lỗi ở FAKE_SERIAL_999'), 'Lỗi ở <target>');
  } finally {
    if (prev === undefined) delete process.env.ASH_QA_DEVICE;
    else process.env.ASH_QA_DEVICE = prev;
  }
  assert.equal(typeof deviceSession, 'function');
});

test('PBACK · guard thất bại ở MOVE thứ 2 vẫn gửi đúng 1 lệnh UP qua rawAdb và giữ nguyên lỗi gốc', async () => {
  const pause = async () => {};
  const rawCalls = [];
  let moves = 0;
  let guardFailed = false;
  const report = {};
  const a = {
    info: { width: 1504, height: 2400 },
    async withPredictiveBackGesture(fn) { return fn(); },
    shell(...args) {
      if (guardFailed) throw new ForegroundError('Guard đã khóa');
      if (args[0] === 'input' && args[1] === 'motionevent' && args[2] === 'MOVE') {
        moves++;
        if (moves === 2) {
          guardFailed = true;
          throw new ForegroundError('Mất foreground ở MOVE thứ 2');
        }
      }
      return '';
    },
    rawAdb(args) {
      assertDeviceCommand(args, {});
      rawCalls.push(args);
      return '';
    },
    png() { throw new Error('không nên chụp ảnh sau khi MOVE lỗi'); },
  };
  const c = { shot() { throw new Error('không nên lưu ảnh'); } };
  await assert.rejects(
    swipeBackFromLeftEdge(a, c, 'home', pause, report),
    e => e instanceof ForegroundError && /MOVE thứ 2/.test(e.message),
  );
  assert.equal(rawCalls.length, 1);
  assert.deepEqual(rawCalls[0].slice(0, 4), ['shell', 'input', 'motionevent', 'UP']);
  assert.equal(report.upError, undefined);

  // Nếu rawAdb UP cũng lỗi, ghi report.upError nhưng vẫn ném lỗi ForegroundError gốc.
  const report2 = {};
  let moves2 = 0;
  const a2 = {
    ...a,
    shell(...args) {
      if (args[0] === 'input' && args[1] === 'motionevent' && args[2] === 'MOVE' && ++moves2 === 2) {
        throw new ForegroundError('Mất foreground lần 2');
      }
      return '';
    },
    rawAdb() { throw new Error('usb disconnected'); },
  };
  await assert.rejects(
    swipeBackFromLeftEdge(a2, c, 'home', pause, report2),
    e => e instanceof ForegroundError && /lần 2/.test(e.message),
  );
  assert.match(report2.upError, /usb disconnected/);
});
