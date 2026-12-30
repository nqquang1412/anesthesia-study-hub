import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { clean, Missing, qaDir, runDelay, runWithSignals, seedHash, watchSignals } from '../shared/common.mjs';
import { EventEmitter } from 'node:events';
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
  startActivity,
  verifyDeviceIdentity,
} from '../android/android-host.mjs';
import { setDeviceOrientation, waitDeviceOrientation, withDeviceFontScale, withDeviceRotation } from '../android/android-device.mjs';
import './gboard-checks.mjs';
import { ForegroundError, guarded } from '../android/android-foreground.mjs';
import { exitAppForRetention, observeSave } from '../android/retention.mjs';
import { readUiPrefsFile, runColdStart } from '../android/android-cold-start.mjs';
import { findEditorVerifyCheckbox } from '../android/android-ime.mjs';
import { deviceProfiles, imeReport } from '../shared/ime-measure.mjs';
import { evaluateViField, parseImeLayout, viFields, viTargetText } from '../android/android-ime-vi.mjs';
import { evaluatePbackPhase, isNonAppActivity, runPredictiveBack, swipeBackFromLeftEdge } from '../android/android-pback.mjs';
import { findSafFileNode, restoreSeedDevice, seedPreflight } from '../android/android-seed.mjs';
import { destination, findBookMenuButton, title, v11ImagesComplete } from '../android/android-v11.mjs';
import { requireAvdSeed, screen, stopQaIfRunning } from '../android/android.mjs';
import { installHelper } from '../android/ax-hold.mjs';
import { measure, parse, v9Summary } from '../shared/measure.mjs';
import { captureDeviceExitEvidence, deviceCrashEvidence, deviceLogdDisabled, eventsOnly, hasRealLogcatLines, parseExitEvents } from '../android/android-exit.mjs';

test('Seed NP05J · WebView 159 tách nhãn CheckBox trong preflight ZIP ngoài', () => {
  const header = ['Kiểm tra & xác nhận khôi phục dữ liệu','Tệp ZIP ngoài:', 'ash_ui_audit_seed.zip',
    'SHA-256:', seedHash.slice(0,12)].map(label => ({ label }));
  const box = { cls:'CheckBox', visible:true, clickable:true, label:'', b:[117,1759,164,1806] };
  const ack = { cls:'TextView', visible:true, label:'Tôi đã đối chiếu số liệu và hiểu rằng…', b:[189,1759,1332,1838] };
  assert.equal(seedPreflight([...header,box,ack]),box);
  assert.equal(seedPreflight([header[0],{ label:'Tệp ZIP ngoài: ash_ui_audit_seed.zip' },header[4],box,ack]),box);
  for (const nodes of [[...header,box], [...header,box,ack,box], [...header,box,{ ...ack,b:[189,1840,1332,1880] }],
    [...header,box,{ ...ack,label:'nhãn khác' }], [...header.slice(0,-1),box,ack],
    [...header.filter(n => !n.label.endsWith('.zip')),box,ack]]) assert.equal(seedPreflight(nodes),undefined);
});

test('Seed NP05J · SAF đến xác nhận có kiểm lại hash và nút bật dù checked vẫn false', async () => {
  const node = (label,extra = {}) => ({ label, cls:'Button', visible:true, clickable:true, b:label, ...extra });
  const home = [
    node('ASH', { cls: 'TextView', parent: 'Thanh tiêu đề di động', clickable: false }),
    node('Cài đặt', { parent: 'Thanh tiêu đề di động' }),
  ];
  const box = node('',{ cls:'CheckBox',checked:false,b:[117,1759,164,1806] });
  const pre = [node('Kiểm tra & xác nhận khôi phục dữ liệu'),node('Tệp ZIP ngoài: ash_ui_audit_seed.zip'),
    node(seedHash.slice(0,12)),box,node('Tôi đã đối chiếu số liệu',{ cls:'TextView',b:[189,1759,1332,1838] })];
  for (const mismatch of [false,true]) {
    const pages = [home,[node('Đồng bộ & Sao lưu')],[node('Sao lưu')],
      [node('Khôi phục từ tệp ZIP'),node('Khôi phục…')],null,
      [...pre,node('Xác nhận khôi phục',{clickable:false})],
      [...pre.map((n,i) => i === 2 && mismatch ? node('sai hash') : n),node('Xác nhận khôi phục')],
      [node('Cài đặt', { cls: 'Dialog', clickable: false }), node('Đóng Cài đặt'), node('Đã khôi phục 7 tệp.')],
      home];
    let i = 0;
    const taps = [], run = {};
    const a = { usb:true,name:qaPkg,verifyDevice() {},info:{width:1504,height:2400},
      shell:cmd => cmd === 'sha256sum' ? seedHash : '', active:() => !!pages[i],
      dump:() => pages[i], withSafPicker:fn => fn(), assertForeground() {}, png() {},
      dumpSaf:() => [node('ash_ui_audit_seed.zip',{cls:'TextView'})],
      tapXY(b) { taps.push(b); i++; } };
    const result = restoreSeedDevice(a,run,{ shot() {},xml() {} },{ hash:() => seedHash,pause:() => {} });
    if (mismatch) await assert.rejects(result,/preflight/);
    else await result;
    assert.equal(taps.includes('Xác nhận khôi phục'),!mismatch);
    assert.equal(taps.filter(b => b === box.b).length,1);
    assert.equal(!!run.seedRestored,!mismatch);
  }
});

test('NP05J · chỉ dừng đúng gói QA đang chạy sau xác minh, kể cả chạy nền', async () => {
  const calls = [];
  let running = true;
  const a = { name:qaPkg, usb:true, verifyDevice:() => calls.push('verify'), active:() => false,
    shell(...args) {
      assertDeviceCommand(['shell',...args]);
      calls.push(args.join(' '));
      if (args[0] === 'am') { running = false; return; }
      if (running) return '123';
      throw Object.assign(new Error(),{status:1,empty:true});
    } };
  await stopQaIfRunning(a,() => {});
  await stopQaIfRunning(a,() => {});
  assert.deepEqual(calls,['verify','pidof '+qaPkg,'am force-stop '+qaPkg,'pidof '+qaPkg,'verify','pidof '+qaPkg]);
  for (const change of [{ name:pkg }, { verifyDevice:null }, { usb:false }]) {
    await assert.rejects(stopQaIfRunning({ ...a,...change }),Missing);
  }
  assert.equal(calls.length,6);
  const avd = { ...a,usb:false, ownsPort:() => true, adb(args) {
    if (args[0] === 'emu') return 'ash_audit_v030';
    if (args[1] === 'getprop') return '35';
    assert.fail('Lệnh AVD ngoài dự kiến');
  } };
  running = true;
  await stopQaIfRunning(avd,() => {});
  assert.deepEqual(calls.slice(6),['pidof '+qaPkg,'am force-stop '+qaPkg,'pidof '+qaPkg]);
  for (const id of ['V11','V9','V10','SYSBAR','RM08','H-002','IME']) {
    assert.throws(() => requireAvdSeed([id],false),/cần -Seed/);
    requireAvdSeed([id],true);
  }
  requireAvdSeed(['DIAG-EXIT'],false);
});

test('SIGINT/SIGTERM · chặn thao tác mới, vẫn cho phép finally trả font', async () => {
  for (const signal of ['SIGINT','SIGTERM']) {
    const run = {}, source = new EventEmitter();
    const unwatch = watchSignals(run,source);
    let font = '1.0';
    const host = { run, name:qaPkg, usb:true, verifyDevice() {},
      shell(cmd,op,ns,key,value) { if (op === 'put') font = value; return font; } };
    await assert.rejects(withDeviceFontScale(host,1.3,() => {
      source.emit(signal,signal);
      guarded(host).shell('input','tap',1,1);
    },() => {}),new RegExp(signal));
    assert.equal(font,'1.0');
    unwatch();
    assert.equal(source.listenerCount(signal),0);
  }
});

test('SIGINT lần hai · hủy chờ đo, đọc lại font và xoay, ghi báo cáo rồi mới thoát, giữ mã P0', async () => {
  for (const p0 of [false,true]) {
    const host = rotationHost(), source = new EventEmitter(), order = [];
    host.settings.font_scale = '1.0';
    const original = { ...host.settings };
    const run = { results:[{ p0 }], device:host.deviceReport };
    source.exit = code => {
      assert.equal(run.device.rotationSettings.restored,true);
      assert.deepEqual(host.settings,original);
      assert.equal(source.listenerCount('SIGINT'),0);
      order.push(code);
    };
    await runWithSignals(run,async () => {
      await assert.rejects(withDeviceFontScale(host,1.3,() => withDeviceRotation(host,async () => {
        setDeviceOrientation(host,'landscape');
        const waiting = runDelay(run,15000);
        source.emit('SIGINT');
        source.emit('SIGINT');
        assert.deepEqual(order,[]);
        await waiting;
      },() => {}),() => {}),{ name:'AbortError' });
      run.device.restored = host.settings.font_scale === original.font_scale;
      order.push('restored');
    },() => {
      assert.equal(run.interrupted,'SIGINT');
      assert.ok(run.forceExitRequested && run.finished);
      order.push('flush');
    },source);
    assert.deepEqual(order,['restored','flush',p0 ? 3 : 2]);
    assert.equal(source.listenerCount('SIGTERM'),0);
  }
});

test('SIGTERM · tháo handler khi lỗi, không ép thoát nếu chưa xác nhận khôi phục', async () => {
  for (const twice of [false,true]) {
    const source = new EventEmitter(), run = { results:[], device:{ restored:true, rotationSettings:{ restored:false } } };
    source.exit = () => assert.fail('Chưa trả góc xoay');
    await assert.rejects(runWithSignals(run,async () => {
      source.emit('SIGTERM');
      if (twice) source.emit('SIGINT');
      throw new Error('lỗi khi khôi phục');
    },() => {},source),/lỗi khi khôi phục/);
    assert.equal(run.interrupted,'SIGTERM');
    assert.equal(source.exitCode,2);
    assert.equal(source.listenerCount('SIGINT') + source.listenerCount('SIGTERM'),0);
  }
});

test('SIGINT lần hai · đợi callback stdout và stderr đang pipe trước khi thoát', async () => {
  const source = new EventEmitter(), order = [];
  for (const name of ['stdout','stderr']) source[name] = { writable:true, write(s,done) {
    assert.equal(s,'');
    setImmediate(() => { order.push(name); done(); });
  } };
  source.exit = code => order.push(code);
  await runWithSignals({ results:[] },async () => {
    source.emit('SIGINT');
    source.emit('SIGINT');
  },() => order.push('flush'),source);
  assert.deepEqual(order,['flush','stdout','stderr',2]);
});

test('NP05J · giới hạn settings get và phục hồi ngay cả khi verify sau ghi lỗi', async () => {
  for (const [ns,key] of [['secure','android_id'],['global','font_scale'],['system','navigation_mode']]) {
    assert.throws(() => assertDeviceCommand(['shell','settings','get',ns,key]),DeviceGuardError);
  }
  let font = '1.0', failed = false;
  const host = {
    verifyDevice() { if (font === '1.3' && !failed) { failed = true; throw new Error('verify'); } },
    shell(cmd,op,ns,key,value) { if (op === 'put') font = value; return font; },
  };
  await assert.rejects(withDeviceFontScale(host,1.3,assert.fail,() => {}),/verify/);
  assert.equal(font,'1.0');
});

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
    ['shell', 'settings', 'get', 'secure', 'selected_input_method_subtype'],
    ['shell', 'settings', 'get', 'secure', 'navigation_mode'],
    ['shell', 'settings', 'put', 'system', 'font_scale', '1.3'],
    ['shell', 'settings', 'put', 'system', 'font_scale', '1.0'],
    ...['0', '1'].map(v => ['shell', 'settings', 'put', 'system', 'accelerometer_rotation', v]),
    ...['0', '1', '2', '3'].map(v => ['shell', 'settings', 'put', 'system', 'user_rotation', v]),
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
    ['shell', `CLASSPATH=${sampleAxJar}:/system/framework/uiautomator.jar`, 'app_process', '/system/bin', 'AxDump', qaPkg],
  ];
  for (const args of allowed) {
    assert.doesNotThrow(() => assertDeviceCommand(args, ctx), 'Lẽ ra cho phép: ' + args.join(' '));
  }
  // Chỉ cho phép rm -f seed ZIP khi chính lượt chạy đã push.
  assert.throws(() => assertDeviceCommand(['shell', 'rm', '-f', deviceSeedRemote], { pushedSeed: false }), DeviceGuardError);
  assert.doesNotThrow(() => assertDeviceCommand(['shell', 'rm', '-f', deviceSeedRemote], { pushedSeed: true }));
});

test('device allowlist · chặn lệnh phá hủy, root, wm ghi, settings ngoài phạm vi và gói production', () => {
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
    ...['4', '-1', '01', '1.0', 'null'].map(v => ['shell', 'settings', 'put', 'system', 'user_rotation', v]),
    ['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '2'],
    ['shell', 'settings', 'put', 'secure', 'accelerometer_rotation', '0'],
    ['shell', 'settings', 'put', 'global', 'user_rotation', '1'],
    ['shell', 'settings', 'put', 'system', 'user_rotation', '0', 'extra'],
    ['shell', 'settings', 'delete', 'system', 'user_rotation'],
    ['shell', 'settings', 'delete', 'system', 'accelerometer_rotation'],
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
    ['shell', `CLASSPATH=${sampleAxJar}:/system/framework/uiautomator.jar`, 'app_process', '/system/bin', 'AxDump', pkg],
    ['shell', `CLASSPATH=${sampleAxJar}:/system/framework/uiautomator.jar`, 'app_process', '/system/bin', 'AxDump', qaPkg, 'extra'],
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
  const runScript = path.join(qaDir, 'run.mjs');
  const psScript = path.join(qaDir, 'run-qa.ps1');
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

  for (const [target, flags, reason] of [
    ['device', [], /NP05J: NOT_TESTED \(allowlist không có CDP\)/],
    ['win', [], /Axe-win cần -QaExe/],
    ['avd', ['--app-id=' + qaPkg, '--apk=dummy.apk'], /Axe-avd.*-Seed/],
    ['avd', ['--axe-empty-preflight'], /AxeEmptyPreflight/],
  ]) {
    const result = spawnSync(process.execPath, [runScript, 'Axe', target, '1', 'invalid', ...flags],
      { windowsHide: true, encoding: 'utf8', env: envBase });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, reason);
  }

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

  for (const [id, target, flag] of [
    ['IME', 'device', '--ime-auto-type'],
    ['IME-VI', 'avd', '--ime-auto-type'],
    ['Matrix', 'win', '--auto-rotate'],
  ]) {
    const bad = spawnSync(process.execPath, [runScript, id, target, '1', 'invalid', flag, '--device-confirmed', '--ime-layout=telex'], {
      windowsHide: true, encoding: 'utf8', env: { ...envBase, ASH_QA_DEVICE: 'DUMMY' },
    });
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, new RegExp(flag + ' chỉ dùng'));
  }

  // 7. PowerShell run-qa.ps1 từ chối trộn target, thiếu -DeviceConfirmed, và AppId production.
  for (const [args, expectRe] of [
      ['-Cases Axe -Targets device -OutDir invalid', /NP05J: NOT_TESTED \(allowlist không có CDP\)/],
    [`-Targets win,device -DeviceConfirmed -OutDir invalid`, /chạy riêng/],
    [`-Targets device -OutDir invalid`, /DeviceConfirmed/],
    [`-Targets device -DeviceConfirmed -AppId ${pkg} -OutDir invalid`, /\.w4qa/],
    [`-Cases IME-VI -Targets device -DeviceConfirmed -OutDir invalid`, /ImeLayout/],
    ['-Cases IME-VI -Targets avd -ImeLayout telex -ImeAutoType -OutDir invalid', /ImeAutoType/],
    ['-Cases IME -Targets device -DeviceConfirmed -ImeAutoType -OutDir invalid', /ImeAutoType/],
    ['-Cases Matrix -Targets win -AutoRotate -OutDir invalid', /AutoRotate/],
  ]) {
    const ps = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `[Console]::OutputEncoding = [Text.Encoding]::UTF8; $env:ASH_QA_DEVICE='DUMMY'; try { & '${psScript.replaceAll("'", "''")}' ${args} } catch { [Console]::WriteLine($_.Exception.Message); exit 7 }`,
    ], { windowsHide: true, encoding: 'utf8' });
    assert.equal(ps.status, 7, args);
    assert.match(ps.stdout, expectRe, args);
  }
});

test('PowerShell · chuyển đúng cờ tự gõ và tự xoay xuống Node, mặc định đều tắt', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-device-flags-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'run-qa.ps1');
  fs.copyFileSync(path.join(qaDir, 'run-qa.ps1'), script);
  fs.writeFileSync(path.join(dir, 'run.mjs'), 'console.log(JSON.stringify(process.argv.slice(2)));');
  for (const [id, switches, flags] of [
    ['IME-VI', ['-ImeLayout', 'telex', '-ImeAutoType'], ['--ime-layout=telex', '--ime-auto-type']],
    ['Matrix', ['-AutoRotate'], ['--auto-rotate']],
    ['SYSBAR', [], []],
    ['IME-VI', ['-ImeLayout', 'vni'], ['--ime-layout=vni']],
  ]) {
    const ps = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-File', script, '-Cases', id, '-Targets', 'device',
      '-DeviceConfirmed', '-AppId', qaPkg, ...switches,
    ], { windowsHide: true, encoding: 'utf8', env: { ...process.env, ASH_QA_DEVICE: 'DUMMY' } });
    assert.equal(ps.status, 0, ps.stderr);
    const args = JSON.parse(ps.stdout);
    assert.deepEqual(args.slice(0, 2), [id, 'device']);
    assert.deepEqual(args.slice(4), ['--app-id=' + qaPkg, ...flags, '--device-confirmed']);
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

function rotationHost({ restoreFails = false, displays = [] } = {}) {
  const settings = { accelerometer_rotation: '1', user_rotation: '3' };
  const calls = [];
  return {
    settings, calls, info: {}, deviceReport: {},
    verifyDevice() { calls.push('verify'); },
    shell(...args) {
      assertDeviceCommand(['shell', ...args]);
      calls.push(args.join(' '));
      const [cmd, op, , key, value] = args;
      if (cmd === 'wm') return op === 'size' ? 'Physical size: 1504x2400' : 'Physical density: 360';
      if (cmd === 'dumpsys') return displays.shift() ?? assert.fail('Đọc thừa hướng màn hình');
      if (op === 'get') return settings[key];
      assert.equal(op, 'put');
      if (restoreFails && key === 'user_rotation' && value === '3') return;
      settings[key] = value;
    },
  };
}

test('withDeviceRotation · khôi phục cả hai khóa, ghi giá trị đọc lại và giữ kết quả hoặc lỗi của work', async () => {
  for (const fail of [false, true]) {
    const host = rotationHost();
    const before = { ...host.settings };
    const result = withDeviceRotation(host, async () => {
      setDeviceOrientation(host, 'landscape');
      assert.deepEqual(host.settings, { accelerometer_rotation: '0', user_rotation: '1' });
      setDeviceOrientation(host, 'portrait');
      assert.equal(host.settings.user_rotation, '0');
      if (fail) throw new Error('lỗi giữa ca');
      return 'ok';
    }, async () => {});
    if (fail) await assert.rejects(result, /lỗi giữa ca/);
    else assert.equal(await result, 'ok');
    assert.equal(host.calls[0], 'verify');
    assert.deepEqual(host.settings, before);
    assert.deepEqual(host.deviceReport.rotationSettings, { original: before, after: before, restored: true });
  }
});

test('withDeviceRotation · lỗi khôi phục ưu tiên DeviceGuardError có cả giá trị gốc và lỗi giữa ca', async () => {
  const host = rotationHost({ restoreFails: true });
  await assert.rejects(withDeviceRotation(host, async () => {
    setDeviceOrientation(host, 'landscape');
    throw new Missing('lỗi giữa ca');
  }, async () => {}), e => e instanceof DeviceGuardError &&
    /khôi phục.*accelerometer_rotation.*1.*user_rotation.*3.*lỗi giữa ca/.test(e.message));
  assert.equal(host.settings.accelerometer_rotation, '1');
  assert.equal(host.deviceReport.rotationSettings.restored, false);
  assert.equal(host.deviceReport.rotationSettings.after.user_rotation, '1');
});

test('withDeviceRotation · từ chối trước khi ghi nếu mất xác minh, thiếu khóa gốc hoặc hướng không hợp lệ', async () => {
  const host = rotationHost();
  host.settings.user_rotation = 'null';
  await assert.rejects(withDeviceRotation(host, () => assert.fail()), DeviceGuardError);
  assert.throws(() => setDeviceOrientation(host, 'reverse'), DeviceGuardError);
  delete host.verifyDevice;
  assert.throws(() => setDeviceOrientation(host, 'landscape'), DeviceGuardError);
  await assert.rejects(withDeviceRotation(host, () => assert.fail()), DeviceGuardError);
  assert.ok(!host.calls.some(line => line.includes('put')));
});

test('IME/Matrix · chờ kích thước thật sau lệnh xoay, cập nhật lại hướng dọc, mặc định chỉ nhắc người xoay', async () => {
  const portrait = 'cur=1504x2400 rotation=0';
  const landscape = 'cur=2400x1504 rotation=1';
  for (const autoRotate of [true, false]) {
    const host = rotationHost({ displays: [portrait, landscape, portrait] });
    host.autoRotate = autoRotate;
    const logs = [];
    const wait = wanted => waitDeviceOrientation(host, wanted, 1000, async () => {}, line => logs.push(line), 'IME');
    assert.equal((await wait('landscape')).rotation, 1);
    assert.equal(host.info.width, 2400);
    assert.equal((await wait('portrait')).rotation, 0);
    assert.deepEqual(host.info, { width: 1504, height: 2400, dpi: 360 });
    assert.equal(logs.length, 1);
    assert.match(logs[0], autoRotate ? /tự xoay/ : /Vui lòng xoay/);
    assert.equal(host.calls.some(line => line.includes('put')), autoRotate);
  }
});

test('IME/Matrix · không suy diễn đã xoay dọc từ kích thước vật lý hoặc khi góc còn lệch', async () => {
  const host = rotationHost({ displays: ['', 'cur=1504x2400 rotation=1', 'cur=1504x2400 rotation=0'] });
  host.autoRotate = true;
  const waits = [];
  const metrics = await waitDeviceOrientation(host, 'portrait', 1000, async ms => waits.push(ms), () => {}, 'Matrix');
  assert.equal(metrics.rotation, 0);
  assert.deepEqual(waits, [1500, 1500, 800]);
});

test('withDeviceRotation · lỗi ghi góc giữa chừng vẫn trả lại cảm biến và góc ban đầu', async () => {
  const host = rotationHost();
  const shell = host.shell;
  host.shell = (...args) => {
    if (args[3] === 'user_rotation' && args[4] === '1') throw new Error('lỗi ghi góc');
    return shell(...args);
  };
  await assert.rejects(withDeviceRotation(host, () => setDeviceOrientation(host, 'landscape'), async () => {}), /lỗi ghi góc/);
  assert.deepEqual(host.settings, { accelerometer_rotation: '1', user_rotation: '3' });
  assert.equal(host.deviceReport.rotationSettings.restored, true);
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
        { label: 'Lịch ôn', cls: 'Button', visible: true, clickable: true, b: [100, 500, 300, 600] },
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

test('PBACK · swipeBackFromLeftEdge dùng input swipe nguyên tử trong dải systemGestures và qua withPredictiveBackGesture', async () => {
  const pause = async () => {};
  const calls = [];
  let inGesture = false;
  const a = {
    info: { width: 1504, height: 2400 },
    async withPredictiveBackGesture(fn) {
      inGesture = true;
      try { return await fn(); } finally { inGesture = false; }
    },
    shell(...args) {
      assert.equal(inGesture, true);
      assertDeviceCommand(['shell', ...args], {});
      calls.push(args);
      return '';
    },
    rawAdb() { throw new Error('không cần rawAdb UP khi dùng input swipe nguyên tử'); },
    png() { throw new Error('không nên chụp ảnh giữa cử chỉ Back qua USB'); },
  };
  await swipeBackFromLeftEdge(a, { shot() { throw new Error('không chụp mid-gesture'); } }, 'home', pause, {});
  assert.equal(inGesture, false);
  assert.deepEqual(calls, [['input', 'swipe', 15, 1200, 526, 1200, 220]]);
});

test('startActivity trên thiết bị thật dùng component tường minh .w4qa và chặn gói production', () => {
  const calls = [];
  const shell = (...args) => {
    assertDeviceCommand(['shell', ...args], {});
    calls.push(args.join(' '));
    if (args[0] === 'pm') return 'package:' + qaPkg;
    return 'Status: ok';
  };
  startActivity(shell, qaPkg, true);
  assert.deepEqual(calls, ['pm list packages ' + qaPkg, 'am start -W -n ' + mainComp]);
  assert.throws(() => startActivity(shell, pkg, true), Missing);
});

test('findSafFileNode · bỏ qua preview_icon (ImageView / desc xem trước) và chọn đúng TextView tên tệp', () => {
  const nodes = [
    { cls: 'ImageView', label: 'Xem trước tệp ash_ui_audit_seed.zip', desc: 'Xem trước tệp ash_ui_audit_seed.zip', visible: true, clickable: true, b: [10, 100, 90, 180] },
    { cls: 'ImageButton', label: 'Preview the file ash_ui_audit_seed.zip', desc: 'Preview the file ash_ui_audit_seed.zip', visible: true, clickable: true, b: [100, 100, 180, 180] },
    { cls: 'TextView', label: 'ash_ui_audit_seed.zip', desc: '', visible: true, clickable: false, b: [200, 100, 600, 180] },
  ];
  const picked = findSafFileNode(nodes);
  assert.equal(picked?.cls, 'TextView');
  assert.equal(picked?.label, 'ash_ui_audit_seed.zip');

  // Nếu chỉ có node preview thì trả null (không chạm nhầm preview_icon).
  assert.equal(findSafFileNode(nodes.slice(0, 2)), null);
});

test('v11ImagesComplete · hỗ trợ settingsMode nav-tab về dashboard trên tablet dọc và giữ chuẩn phone topbar-dialog', () => {
  const makeFixture = (settingsStep) => {
    const key = 'V11-device';
    const base = [
      { name: 'reader-1', mode: 'reader', round: 1, previous: mainComp, topResumedActivity: mainComp, inApp: true, imeClosed: true, status: 'PASS', destination: 'shelf', book: 'B', pageBefore: 1, pageAfter: 1 },
      { name: 'draft-1', mode: 'draft', round: 1, previous: mainComp, topResumedActivity: mainComp, inApp: true, imeClosed: true, status: 'PASS', destination: 'confirm', draftEntered: true, marker: 'QA-RM01-1', draftRetained: true },
      { name: 'menu-1', mode: 'menu', round: 1, previous: mainComp, topResumedActivity: mainComp, inApp: true, imeClosed: true, status: 'PASS', destination: 'shelf' },
      { name: 'delete-1', mode: 'delete', round: 1, previous: mainComp, topResumedActivity: mainComp, inApp: true, imeClosed: true, status: 'PASS', destination: 'cards', card: 'C1', cardRetained: true, countBefore: 5 },
      settingsStep,
    ];
    const images = [
      `${key}/reader-1-before.png`, `${key}/reader-1-after.png`, `${key}/reader-1-reopened.png`,
      `${key}/draft-1-empty.png`, `${key}/draft-1-before.png`, `${key}/draft-1-after.png`, `${key}/draft-1-stay.png`,
      `${key}/menu-1-shelf.png`, `${key}/menu-1-before.png`, `${key}/menu-1-after.png`,
      `${key}/delete-1-list.png`, `${key}/delete-1-before.png`, `${key}/delete-1-after.png`,
      `${key}/settings-1-setup.png`, `${key}/settings-1-session.png`, `${key}/settings-1-before.png`, `${key}/settings-1-after.png`,
    ];
    return { key, images, steps: base, env: { appId: qaPkg } };
  };

  // Tablet dọc: nav-tab về dashboard -> PASS.
  assert.equal(v11ImagesComplete(makeFixture({
    name: 'settings-1', mode: 'settings', round: 1, settingsMode: 'nav-tab',
    previous: mainComp, topResumedActivity: mainComp, inApp: true, imeClosed: true,
    status: 'PASS', destination: 'dashboard',
  }), 1), true);

  // Phone topbar-dialog: về dashboard hoặc thiếu sessionBefore/After -> FAIL.
  assert.equal(v11ImagesComplete(makeFixture({
    name: 'settings-1', mode: 'settings', round: 1, settingsMode: 'topbar-dialog',
    previous: mainComp, topResumedActivity: mainComp, inApp: true, imeClosed: true,
    status: 'PASS', destination: 'dashboard',
  }), 1), false);
  assert.equal(v11ImagesComplete(makeFixture({
    name: 'settings-1', mode: 'settings', round: 1,
    previous: mainComp, topResumedActivity: mainComp, inApp: true, imeClosed: true,
    status: 'PASS', destination: 'workbench',
  }), 1), false);
  assert.equal(v11ImagesComplete(makeFixture({
    name: 'settings-1', mode: 'settings', round: 1,
    previous: mainComp, topResumedActivity: mainComp, inApp: true, imeClosed: true,
    status: 'PASS', destination: 'workbench', sessionBefore: 'S1', sessionAfter: 'S1',
  }), 1), true);
});

test('AxDump · parse đọc container-title thành label/parent và screen(usb) dùng AxDump thay vì uiautomator dump', async () => {
  const xml = [
    "<?xml version='1.0' encoding='UTF-8'?>",
    '<hierarchy rotation="0">',
    `<node index="0" text="" class="android.webkit.WebView" package="${qaPkg}" content-desc="" container-title="" clickable="false" enabled="true" bounds="[0,0][1504,2400]">`,
    `<node index="0" text="" class="android.view.View" package="${qaPkg}" content-desc="" container-title="Thanh tiêu đề di động" clickable="false" enabled="true" bounds="[0,0][1504,200]">`,
    `<node index="0" text="Bàn học" class="android.widget.TextView" package="${qaPkg}" content-desc="" container-title="" clickable="false" enabled="true" bounds="[90,110][301,159]"/>`,
    '</node>',
    `<node index="1" text="" class="android.view.View" package="${qaPkg}" content-desc="" container-title="Số lượng câu" clickable="false" enabled="true" bounds="[60,500][1440,620]">`,
    `<node index="0" text="5" class="android.widget.ToggleButton" package="${qaPkg}" content-desc="" container-title="" clickable="true" enabled="true" bounds="[80,520][200,600]"/>`,
    `<node index="1" text="Tất cả" class="android.widget.ToggleButton" package="${qaPkg}" content-desc="" container-title="" clickable="true" enabled="true" bounds="[220,520][400,600]"/>`,
    '</node>',
    `<node index="2" text="" class="android.view.View" package="${qaPkg}" content-desc="" container-title="Điều hướng di động" clickable="false" enabled="true" bounds="[0,2220][1504,2400]">`,
    `<node index="0" text="Cài đặt" class="android.widget.Button" package="${qaPkg}" content-desc="" container-title="" clickable="true" enabled="true" bounds="[1235,2234][1476,2344]"/>`,
    '</node>',
    '</node>',
    '</hierarchy>',
  ].join('');

  const parsed = parse(xml, qaPkg);
  const groupNode = parsed.find(n => n.label === 'Số lượng câu');
  assert.ok(groupNode, 'container-title phải trở thành label của container');
  const allBtn = parsed.find(n => n.cls === 'ToggleButton' && n.label === 'Tất cả');
  assert.equal(allBtn?.parent, 'Số lượng câu');
  const titleNode = parsed.find(n => n.cls === 'TextView' && n.label === 'Bàn học');
  assert.equal(titleNode?.parent, 'Thanh tiêu đề di động');
  const cfgBtn = parsed.find(n => n.cls === 'Button' && n.label === 'Cài đặt');
  assert.equal(cfgBtn?.parent, 'Điều hướng di động');

  // screen({ usb: true }) gọi AxDump, không gọi uiautomator dump, và closeHelpers dọn helper.
  const adbCalls = [];
  let installedType = null;
  let runArgs = null;
  let closed = false;
  const fullWin = [
    ` mCurrentFocus=Window{abc u0 ${mainComp}}`,
    ` mFocusedApp=ActivityRecord{a123 u0 ${mainComp} t7}`,
    'Display: mDisplayId=0',
    '  init=1504x2400 cur=1504x2400 app=1504x2300',
    '  * Task{123 #7 type=standard visible=true visibleRequested=true mode=fullscreen}',
    `  Window #2 Window{abc u0 ${mainComp}}:`,
    '    mDisplayId=0 rootTaskId=7',
    '    Frames: parent=[0,0][1504,2400] display=[0,0][1504,2400] frame=[0,0][1504,2400]',
  ].join('\n');
  const fakeHost = {
    name: qaPkg,
    usb: true,
    info: { width: 1504, height: 2400 },
    verifyDevice() {},
    adb(args) { adbCalls.push(args); return ''; },
    shell(...args) {
      adbCalls.push(['shell', ...args]);
      if (args[0] === 'dumpsys' && args[1] === 'activity') return `  topResumedActivity=ActivityRecord{a123 u0 ${mainComp} t7}`;
      if (args[0] === 'dumpsys' && args[1] === 'window') return fullWin;
      return '';
    },
  };
  const scr = screen(fakeHost, {
    installAx(host, type) {
      installedType = type;
      return {
        run(...args) { runArgs = args; return xml; },
        close() { closed = true; },
      };
    },
  });
  const nodes = await scr.dump();
  assert.equal(installedType, 'AxDump');
  assert.deepEqual(runArgs, [qaPkg]);
  assert.ok(nodes.some(n => n.label === 'Tất cả' && n.parent === 'Số lượng câu'));
  assert.ok(!adbCalls.some(a => a.includes('uiautomator')));
  scr.closeHelpers();
  assert.equal(closed, true);

  // installHelper với AxHold trên usb vẫn bị chặn; với AxDump qua bước verify và chạm bước build/push.
  assert.throws(() => installHelper({ usb: true, name: qaPkg, verifyDevice() {} }, 'AxHold'), /AVD w4qa/);
  const savedJava = process.env.JAVA_HOME;
  try {
    delete process.env.JAVA_HOME;
    assert.throws(
      () => installHelper({ usb: true, name: qaPkg, verifyDevice() {}, shell() {}, adb() {} }, 'AxDump'),
      /scripts\/dev-env\.ps1/,
    );
  } finally {
    if (savedJava !== undefined) process.env.JAVA_HOME = savedJava;
  }
});

test('AxDump · biên dịch JAR bằng SDK 35, kiểm allowlist và dọn tệp trên thiết bị thật giả',
  { skip: !process.env.JAVA_HOME || !process.env.ANDROID_HOME || process.platform !== 'win32' }, () => {
    const calls = [];
    let jarPath, remoteJar;
    const host = {
      usb: true,
      name: qaPkg,
      verifyDevice() { calls.push(['verifyDevice']); },
      shell(...args) {
        assertDeviceCommand(['shell', ...args], {});
        calls.push(['shell', ...args]);
        return '';
      },
      adb(args) {
        assertDeviceCommand(args, {});
        calls.push(args);
        if (args[0] === 'push') {
          [, jarPath, remoteJar] = args;
          assert.ok(fs.readFileSync(jarPath).includes('classes.dex'));
        }
        return "<?xml version='1.0' encoding='UTF-8'?><hierarchy rotation=\"0\"></hierarchy>";
      },
    };
    const helper = installHelper(host, 'AxDump');
    try {
      const out = helper.run(qaPkg);
      assert.match(out, /<hierarchy/);
      assert.ok(calls.some(a => a[0] === 'shell' && a[2] === 'app_process' && a[4] === 'AxDump' && a[5] === qaPkg));
      assert.ok(calls.some(a => a[0] === 'shell' && a[1] === 'chmod' && a[2] === '400' && a[3] === remoteJar));
    } finally {
      helper.close();
    }
    assert.ok(calls.some(a => a[0] === 'shell' && a[1] === 'rm' && a[2] === '-f' && a[3] === remoteJar));
    assert.ok(calls.some(a => a[0] === 'shell' && a[1] === 'rmdir' && a[2] === helper.remote));
  });

test('type · phát hiện Gboard Telex/VNI làm biến đổi mã QA thành ký tự ngoài ASCII', async () => {
  const fullWin = [
    ` mCurrentFocus=Window{abc u0 ${mainComp}}`,
    ` mFocusedApp=ActivityRecord{a123 u0 ${mainComp} t7}`,
    'Display: mDisplayId=0',
    '  init=1504x2400 cur=1504x2400 app=1504x2300',
    '  * Task{123 #7 type=standard visible=true visibleRequested=true mode=fullscreen}',
    `  Window #2 Window{abc u0 ${mainComp}}:`,
    '    mDisplayId=0 rootTaskId=7',
    '    Frames: parent=[0,0][1504,2400] display=[0,0][1504,2400] frame=[0,0][1504,2400]',
  ].join('\n');
  const xmlWith = txt => [
    "<?xml version='1.0' encoding='UTF-8'?><hierarchy rotation=\"0\">",
    `<node index="0" text="" class="android.webkit.WebView" package="${qaPkg}" content-desc="" container-title="" clickable="false" enabled="true" bounds="[0,0][1504,2400]">`,
    `<node index="0" text="${txt}" class="android.widget.EditText" package="${qaPkg}" content-desc="" container-title="" clickable="true" enabled="true" focused="true" bounds="[100,100][900,200]"/>`,
    `<node index="1" text="A" class="android.widget.TextView" package="${qaPkg}" content-desc="" container-title="" clickable="false" enabled="true" bounds="[100,220][300,280]"/>`,
    `<node index="2" text="B" class="android.widget.TextView" package="${qaPkg}" content-desc="" container-title="" clickable="false" enabled="true" bounds="[100,290][300,350]"/>`,
    `<node index="3" text="C" class="android.widget.TextView" package="${qaPkg}" content-desc="" container-title="" clickable="false" enabled="true" bounds="[100,360][300,420]"/>`,
    `<node index="4" text="D" class="android.widget.TextView" package="${qaPkg}" content-desc="" container-title="" clickable="false" enabled="true" bounds="[100,430][300,490]"/>`,
    '</node></hierarchy>',
  ].join('');
  let dumpXml = xmlWith('sẻif');
  const fakeHost = {
    name: qaPkg,
    usb: true,
    info: { width: 1504, height: 2400 },
    verifyDevice() {},
    adb() { return ''; },
    shell(...args) {
      if (args[0] === 'dumpsys' && args[1] === 'activity') return `  topResumedActivity=ActivityRecord{a123 u0 ${mainComp} t7}`;
      if (args[0] === 'dumpsys' && args[1] === 'window') return fullWin;
      if (args[0] === 'dumpsys' && args[1] === 'input_method') return 'mInputShown=false';
      return '';
    },
  };
  const scr = screen(fakeHost, {
    installAx() { return { run: () => dumpXml, close() {} }; },
  });
  await assert.rejects(
    scr.type({ cls: 'EditText', visible: true, b: [100, 100, 900, 200] }, 'serif'),
    e => e instanceof Missing && /Gboard đang ở bố cục gõ tiếng Việt.*serif.*sẻif.*English/.test(e.message),
  );
  dumpXml = xmlWith('other');
  await assert.rejects(
    scr.type({ cls: 'EditText', visible: true, b: [100, 100, 900, 200] }, 'serif'),
    e => e instanceof Missing && e.message === 'Chưa nhập được mã QA',
  );
  scr.closeHelpers();
});

test('H-002 observeSave trên thiết bị thật · bỏ screencap, gọi Back ngay và ghi SKIPPED_REAL_DEVICE_LATENCY', async () => {
  let pngCalls = 0, backCalls = 0, ticks = 0;
  const times = [1000, 1250, 1370];
  const now = () => times[ticks++];
  const trial = { kind: 'card' };
  const a = {
    usb: true,
    verifyDevice() {},
    tapXY() {},
    async dump() { return []; },
    png() { pngCalls++; return Buffer.from('should-not-call'); },
    back() { backCalls++; },
  };
  const frame = await observeSave(a, trial, [10, 10, 50, 50], () => ({ confirmed: true }), now);
  assert.equal(frame, null);
  assert.equal(pngCalls, 0);
  assert.equal(backCalls, 1);
  assert.equal(trial.signalFrame, 'SKIPPED_REAL_DEVICE_LATENCY');
  assert.equal(trial.tapToSignalMs, 250);
  assert.equal(trial.signalToBackMs, 120);
  assert.equal(trial.aim500ms, true);
});

test('draft trên thiết bị thật · dùng motionevent DOWN/UP trong khoảng toolbar–scrubber, luôn gửi UP và dừng ngay khi thấy Tạo highlight', async () => {
  const fullWin = [
    ` mCurrentFocus=Window{abc u0 ${mainComp}}`,
    ` mFocusedApp=ActivityRecord{a123 u0 ${mainComp} t7}`,
    'Display: mDisplayId=0',
    '  init=1504x2400 cur=1504x2400 app=1504x2300',
    '  * Task{123 #7 type=standard visible=true visibleRequested=true mode=fullscreen}',
    `  Window #2 Window{abc u0 ${mainComp}}:`,
    '    mDisplayId=0 rootTaskId=7',
    '    Frames: parent=[0,0][1504,2400] display=[0,0][1504,2400] frame=[0,0][1504,2400]',
  ].join('\n');
  const makeReaderXml = (extra = '') => [
    "<?xml version='1.0' encoding='UTF-8'?><hierarchy rotation=\"0\">",
    `<node index="0" text="" class="android.webkit.WebView" package="${qaPkg}" content-desc="" container-title="" clickable="false" enabled="true" bounds="[0,0][1504,2400]">`,
    `<node index="0" text="" class="android.view.View" package="${qaPkg}" content-desc="" container-title="Công cụ đọc PDF" clickable="false" enabled="true" bounds="[20,90][1482,220]"/>`,
    `<node index="1" text="" class="android.view.View" package="${qaPkg}" content-desc="" container-title="Điều hướng trang PDF" clickable="false" enabled="true" bounds="[29,2200][1473,2333]"/>`,
    `<node index="2" text="Về tủ sách" class="android.widget.Button" package="${qaPkg}" content-desc="" container-title="" clickable="true" enabled="true" bounds="[40,99][153,209]"/>`,
    `<node index="3" text="1" class="android.widget.EditText" package="${qaPkg}" content-desc="" container-title="" clickable="true" enabled="true" bounds="[1134,2211][1244,2322]"/>`,
    `<node index="4" text="43" class="android.widget.TextView" package="${qaPkg}" content-desc="" container-title="" clickable="false" enabled="true" bounds="[1287,2247][1323,2286]"/>`,
    extra,
    '</node></hierarchy>',
  ].join('');
  const highlightBtn = `<node index="5" text="Tạo highlight" class="android.widget.Button" package="${qaPkg}" content-desc="" container-title="" clickable="true" enabled="true" bounds="[100,300][400,380]"/>`;
  const saveBtn = `<node index="5" text="Lưu highlight" class="android.widget.Button" package="${qaPkg}" content-desc="" container-title="" clickable="true" enabled="true" bounds="[100,1900][400,1980]"/>`;

  // Trường hợp 1: trúng Tạo highlight ở điểm thứ 3 -> dừng ngay, tọa độ nằm strictly giữa toolbar (220) và scrubber (2200).
  const motion = [];
  let dumps = 0;
  const host1 = {
    name: qaPkg, usb: true, info: { width: 1504, height: 2400 }, verifyDevice() {},
    adb(args) {
      assertDeviceCommand(args, {});
      if (args[0] === 'shell' && args[1] === 'input' && args[2] === 'motionevent') motion.push(args.slice(3));
      return '';
    },
    shell(...args) {
      if (args[0] === 'dumpsys' && args[1] === 'activity') return `  topResumedActivity=ActivityRecord{a123 u0 ${mainComp} t7}`;
      if (args[0] === 'dumpsys' && args[1] === 'window') return fullWin;
      return '';
    },
  };
  const scr1 = screen(host1, {
    installAx() {
      return {
        run() {
          dumps++;
          if (dumps === 4) return makeReaderXml(highlightBtn);
          if (dumps === 5) return makeReaderXml(saveBtn);
          return makeReaderXml();
        },
        close() {},
      };
    },
  });
  const editor = await scr1.draft({ allowScroll: true, pause: async () => {} });
  assert.ok(editor.some(n => n.label === 'Lưu highlight'));
  assert.equal(motion.length, 6);
  for (let i = 0; i < motion.length; i += 2) {
    assert.equal(motion[i][0], 'DOWN');
    assert.equal(motion[i + 1][0], 'UP');
    const y = Number(motion[i][2]);
    assert.ok(y > 220 && y < 2200, `y=${y} phải nằm giữa toolbar và scrubber`);
  }
  scr1.closeHelpers();

  // Trường hợp 2: dump lỗi sau điểm 1 -> UP vẫn phải được gửi tương ứng với DOWN.
  const motion2 = [];
  let dumps2 = 0;
  const host2 = {
    ...host1,
    adb(args) {
      assertDeviceCommand(args, {});
      if (args[0] === 'shell' && args[1] === 'input' && args[2] === 'motionevent') motion2.push(args.slice(3));
      return '';
    },
  };
  const scr2 = screen(host2, {
    installAx() {
      return {
        run() {
          dumps2++;
          if (dumps2 === 1) return makeReaderXml();
          throw new Error('dump boom');
        },
        close() {},
      };
    },
  });
  await assert.rejects(scr2.draft({ allowScroll: true, pause: async () => {} }), /dump boom/);
  assert.deepEqual(motion2.map(m => m[0]), ['DOWN', 'UP']);
  scr2.closeHelpers();
});

test('AxDump pane-title và V11 fallback title/draft · đọc pane-title và nhận diện topbar/sheet không cần container parent', () => {
  const xml = [
    "<?xml version='1.0' encoding='UTF-8'?><hierarchy rotation=\"0\">",
    `<node index="0" text="" class="android.webkit.WebView" package="${qaPkg}" content-desc="" container-title="" pane-title="" hint-text="" clickable="false" enabled="true" bounds="[0,0][1504,2400]">`,
    `<node index="0" text="" class="android.view.View" package="${qaPkg}" content-desc="" container-title="" pane-title="Tạo hoặc chỉnh sửa highlight và ghi chú lề" hint-text="ignored" clickable="false" enabled="true" bounds="[0,1000][1504,2200]">`,
    `<node index="0" text="Lưu highlight" class="android.widget.Button" package="${qaPkg}" content-desc="" container-title="" pane-title="" hint-text="" clickable="true" enabled="true" bounds="[100,2000][400,2100]"/>`,
    `<node index="1" text="A" class="android.widget.TextView" package="${qaPkg}" content-desc="" container-title="" pane-title="" hint-text="" clickable="false" enabled="true" bounds="[100,1200][300,1260]"/>`,
    `<node index="2" text="B" class="android.widget.TextView" package="${qaPkg}" content-desc="" container-title="" pane-title="" hint-text="" clickable="false" enabled="true" bounds="[100,1270][300,1330]"/>`,
    `<node index="3" text="C" class="android.widget.TextView" package="${qaPkg}" content-desc="" container-title="" pane-title="" hint-text="" clickable="false" enabled="true" bounds="[100,1340][300,1400]"/>`,
    '</node></node></hierarchy>',
  ].join('');
  const parsed = parse(xml, qaPkg);
  assert.ok(parsed.some(n => n.label === 'Tạo hoặc chỉnh sửa highlight và ghi chú lề'));
  assert.equal(parsed.find(n => n.label === 'Lưu highlight')?.parent, 'Tạo hoặc chỉnh sửa highlight và ghi chú lề');

  // Fallback title() không có parent 'Thanh tiêu đề di động': dùng TextView cùng hàng bên trái nút Tìm nhanh.
  const noParentNodes = [
    { cls: 'WebView', label: '', parent: '', visible: true, clickable: false, b: [0, 0, 1504, 2400] },
    { cls: 'TextView', label: 'Bàn học', parent: '', visible: true, clickable: false, b: [90, 110, 301, 159] },
    { cls: 'Button', label: 'Tìm nhanh', parent: '', visible: true, clickable: true, b: [1368, 81, 1478, 189] },
    { cls: 'TextView', label: 'Thiết lập phiên học', parent: '', visible: true, clickable: false, b: [60, 260, 600, 320] },
  ];
  assert.equal(title(noParentNodes), 'Bàn học');
  assert.equal(destination(noParentNodes), 'workbench');

  // Fallback destination() -> 'draft' khi chỉ có nút đóng sheet + Lưu highlight (không có container label).
  const draftOnly = [
    { cls: 'Button', label: 'Đóng khung ghi chú highlight', parent: '', visible: true, clickable: true, b: [1300, 1100, 1450, 1200] },
    { cls: 'Button', label: 'Lưu highlight', parent: '', visible: false, clickable: true, b: [0, 0, 0, 0] },
  ];
  assert.equal(destination(draftOnly), 'draft');
});

test('findBookMenuButton · ưu tiên nhãn AVD, fallback đúng nút góc trên-phải thẻ sách 1 trên WebView 159 và chặn 0/2 ứng viên', () => {
  const book1 = { cls: 'Button', label: 'Mở sách Giáo trình Gây mê Hồi sức tổng hợp (QA synthetic)', visible: true, clickable: true, b: [36, 477, 495, 1271] };
  const opt1 = { cls: 'Button', label: '', visible: true, clickable: true, b: [371, 490, 483, 600] };
  const book2 = { cls: 'Button', label: 'Mở sách Cẩm nang rất dài (QA synthetic)', visible: true, clickable: true, b: [531, 477, 990, 1271] };
  const opt2 = { cls: 'Button', label: '', visible: true, clickable: true, b: [866, 490, 978, 600] };

  // 1. Có nhãn AVD -> ưu tiên 'label'.
  const labeledBtn = { cls: 'Button', label: 'Tùy chọn cho Giáo trình Gây mê (QA synthetic)', visible: true, clickable: true, b: [371, 490, 483, 600] };
  const rLabeled = findBookMenuButton([book1, labeledBtn, book2, opt2]);
  assert.equal(rLabeled.kind, 'label');
  assert.equal(rLabeled.node, labeledBtn);

  // 2. WebView 159 bỏ trống nhãn -> chọn đúng opt1 (bỏ qua opt2 của sách 2).
  const rFallback = findBookMenuButton([book1, opt1, book2, opt2]);
  assert.equal(rFallback.kind, 'fallback-unlabeled');
  assert.equal(rFallback.node, opt1);

  // 3. 0 ứng viên hoặc 2 ứng viên đều ném Missing.
  assert.throws(() => findBookMenuButton([book1, book2, opt2]), Missing);
  const opt1Dup = { cls: 'Button', label: '', visible: true, clickable: true, b: [300, 490, 360, 600] };
  assert.throws(() => findBookMenuButton([book1, opt1, opt1Dup, book2, opt2]), Missing);
});

test('V9 · events theo cửa sổ mili giây, cả PID thứ ba và tiến trình con, loại payload và gói khác', () => {
  const parse = raw => parseExitEvents(raw,100200,105200,'501','502');
  const row = (tag,pid,name,time = '102.200') => `${time} 100 101 I ${tag}: [0,${pid},${name},42,RIENG]`;
  const own = row('am_proc_died',501,qaPkg);
  const other = row('am_proc_died',501,qaPkg+'x');
  const result = parse([own,other,row('am_crash',502,qaPkg),row('am_anr',711,qaPkg+':renderer'),
    row('am_kill',501,qaPkg),row('am_proc_died',888,qaPkg),row('am_crash',501,pkg),
    row('am_proc_died',501,qaPkg,'100.199'),row('am_proc_died',501,qaPkg,'105.201')].join('\n'));
  assert.deepEqual(result.counts,{ anchors:0, am_proc_died:2, am_crash:1, am_anr:1, am_kill:1, forceStopDeaths:null, forceStopKills:null });
  assert.equal(result.lines,5);
  assert.doesNotMatch(result.log,/RIENG|w4qax/);
  assert.match(result.log,/888/);
  assert.equal(parseExitEvents(own,100200,105200).counts.am_proc_died,1);
  assert.equal(parse(other).lines,0);
  assert.equal(parse(other).counts.am_proc_died,null);
  for (const empty of ['', '--------- beginning of events',row('am_crash',501,qaPkg,'100.199')]) assert.equal(parse(empty),null);
  assertDeviceCommand(['logcat','-b','events','-d','-v','threadtime','-v','epoch','-T','1797748502.000'],{});
});

test('V9 · chỉ nhận đối chứng đúng gói, PID gửi cho lớp dùng chung và PID mở lạnh', () => {
  const component = qaPkg + '/' + pkg + '.MainActivity';
  const parse = line => parseExitEvents(line,100200,105200,'501','502',102000).counts.anchors;
  for (const tag of ['wm_on_resume_called','wm_on_paused_called']) {
    const line = '100.200 501 501 I '+tag+': [123,'+pkg+'.MainActivity,reason]';
    assert.equal(parse(line),1);
    assert.equal(parse(line.replace('501 501','999 999')),0);
    assert.equal(parse(line.replace(pkg+'.MainActivity',component)),1);
  }
  for (const tag of ['am_focused_activity','wm_set_resumed_activity']) {
    const line = '105.200 100 101 I '+tag+': [0,'+component+',reason]';
    assert.equal(parse(line),1);
    assert.equal(parse(line.replace(qaPkg,pkg)),0);
    assert.equal(parse(line.replace(qaPkg,qaPkg+'x')),0);
  }
  const start = '102.001 100 101 I am_proc_start: [0,502,10345,'+qaPkg+',activity,reason]';
  assert.equal(parse(start),1);
  assert.equal(parse(start.replace('502','501')),0);
  assert.equal(parse(start.replace('102.001','101.999')),0);
  assert.equal(parse(start.replace(qaPkg,qaPkg+':renderer')),0);
});

test('captureDeviceExitEvidence và v9Summary · chỉ fallback exit-info khi thiết bị thật có main logcat rỗng và giữ nguyên cổng AVD', () => {
  const logs = {};
  const c = { log(k, v) { logs[k] = v; return k + '.txt'; } };
  const mark = { since: '1700000000.000', marker: sampleUuid, tag: 'ASH_QA_PBACK' };
  const makeExitDump = (reason, pid = '501') => [
    'ACTIVITY MANAGER PROCESS EXIT INFO (dumpsys activity exit-info)',
    '  package: ' + qaPkg,
    '        ApplicationExitInfo #0:',
    '          timestamp=2026-12-19 22:35:02.120 pid=' + pid + ' realUid=10809 packageUid=10809 definingUid=10809 user=0',
    '          process=' + qaPkg + ' reason=' + reason + ' (TEST) subreason=0 status=0',
  ].join('\n');

  // 1. thiết bị thật + logcat main rỗng + không có record -> logdDisabled=true, exitCrash=false.
  const trialClean = {};
  const devEmpty = {
    usb: true, name: qaPkg, verifyDevice() {},
    shell(...args) {
      if (args[0] === 'date') return '2026-12-19T22:35:05';
      return '';
    },
    adb(args) {
      assertDeviceCommand(args, {});
      if (args[0] === 'logcat') return '';
      if (args[0] === 'shell' && args[3] === 'exit-info') return makeExitDump(10, '999');
      return '';
    },
  };
  const evClean = captureDeviceExitEvidence(devEmpty, c, 'pback-home', trialClean, mark, '501', '501', '2026-12-19 22:35:00');
  assert.equal(evClean.logdDisabled, true);
  assert.equal(evClean.exitCrash, false);
  assert.equal(evClean.pidChanged, false);
  assert.equal(trialClean.logcatStatus, deviceLogdDisabled);
  assert.equal(trialClean.exitReason, null);

  // 2. thiết bị thật + logcat main rỗng + ApplicationExitInfo reason=4 (CRASH) -> exitCrash=true.
  const trialCrash = {};
  const devCrash = {
    ...devEmpty,
    adb(args) {
      assertDeviceCommand(args, {});
      if (args[0] === 'logcat') return '';
      if (args[0] === 'shell' && args[3] === 'exit-info') return makeExitDump(4, '501');
      return '';
    },
  };
  const evCrash = captureDeviceExitEvidence(devCrash, c, 'v9-fast-1', trialCrash, mark, '501', '602', '2026-12-19 22:35:00');
  assert.equal(evCrash.logdDisabled, true);
  assert.equal(evCrash.exitCrash, true);
  assert.equal(evCrash.pidChanged, true);
  assert.equal(trialCrash.exitReason, 4);

  // 3. thiết bị thật nhưng logcat main CÓ dữ liệu -> vẫn ném Missing, không che lỗi.
  const devNonEmpty = {
    ...devEmpty,
    adb(args) {
      if (args[0] === 'logcat' && args[1] === '-b' && args[2] === 'main' && args[6] === '-T' && args[7] === mark.since && args.length === 8) {
        return '12-19 22:35:01.000 100 100 I Tag: line';
      }
      return '';
    },
  };
  assert.throws(
    () => captureDeviceExitEvidence(devNonEmpty, c, 'pback-main', {}, mark, '501', '501', '2026-12-19 22:35:00'),
    /Thiếu mốc PBACK trong logcat/,
  );

  // 4. AVD (usb=false) -> luôn ném Missing, không gọi exit-info.
  const avdCalls = [];
  const avdHost = {
    usb: false, name: qaPkg,
    shell() { avdCalls.push('shell'); return ''; },
    adb(args) { avdCalls.push(args[0]); return ''; },
  };
  assert.throws(
    () => captureDeviceExitEvidence(avdHost, c, 'avd-v9', {}, mark, '501', '501', '2026-12-19 22:35:00'),
    /Thiếu mốc PBACK trong logcat/,
  );
  assert.ok(!avdCalls.includes('shell'));

  // 5. Tắt logd không miễn thời gian thoát hay bằng chứng crash.
  const devSummary = v9Summary([{
    round: 1, op: 'highlight', mode: 'fast', status: 'PASS', backExited: true,
    logcatStatus: deviceLogdDisabled, timing: 'NOT_TESTED (logd tắt)',
    lastActionToBackMs: 280, lastBackToExitMs: null, lastActionToExitMs: null,
    backs: [{ epochMs: 1 }], abort: false, lostChange: false,
  }], 1, ['highlight']);
  assert.equal(devSummary.logcatStatus, deviceLogdDisabled);
  assert.equal(devSummary.validRounds, 0);
  assert.equal(devSummary.passedRounds, 0);
  assert.equal(devSummary.rounds[0].lastBackToExitMs, null);

  const avdMissingTiming = v9Summary([{
    round: 1, op: 'highlight', mode: 'fast', status: 'PASS', backExited: true,
    timing: 'chưa đo', lastActionToBackMs: 280, lastBackToExitMs: null, lastActionToExitMs: null,
    logcat: { lines: 5, ANR: 0 }, backs: [{ epochMs: 1 }], abort: false, lostChange: false,
  }], 1, ['highlight']);
  assert.equal(avdMissingTiming.validRounds, 0);
});

test('V9 · DropBox chỉ đọc metadata hai tag đúng ngày, cửa sổ đóng và lỗi quyền', () => {
  const date = '2026-12-20';
  const evidence = (reply, pid = '501') => deviceCrashEvidence({
    name:qaPkg, usb:true, verifyDevice() {},
    shell(...args) {
      assertDeviceCommand(['shell',...args]);
      assert.equal(args[2],date);
      const tag = args[3];
      return 'Drop box contents: 5 entries\nSearching for: '+date+' '+tag+'\n'+reply(tag);
    },
  },date+' 09:20:00',date+' 09:20:10','501',pid,false);
  const row = (time,tag) => date+' '+time+' '+tag+' (text, 128 bytes)';
  const good = evidence(tag => row('09:19:59',tag)+'\n'+row('09:20:11',tag));
  assert.equal(good.status,'PASS');
  assert.deepEqual(good.counts,{ data_app_native_crash:0, data_app_crash:0 });
  for (const time of ['09:20:00','09:20:10']) {
    const ambiguous = evidence(tag => row(time,tag));
    assert.equal(ambiguous.status,'NOT_TESTED');
    assert.equal(ambiguous.counts.data_app_native_crash,1);
  }
  for (const reply of [() => '', () => 'Permission Denial', () => { throw new Error('private'); },
    tag => tag === 'data_app_crash' ? 'lỗi' : '(No entries found.)']) {
    const result = evidence(reply);
    assert.equal(result.status,'NOT_TESTED');
    assert.doesNotMatch(JSON.stringify(result),/private/);
  }
  assert.equal(evidence(assert.fail,'502').status,'PRODUCT_BUG_REPRODUCED');
  for (const until of ['2026-12-21 00:00:01','2026-12-20 23:59:58']) {
    const invalid = deviceCrashEvidence({ shell:assert.fail },'2026-12-20 23:59:59',until,'501','501',false);
    assert.equal(invalid.status,'NOT_TESTED');
    assert.match(invalid.reason,/cửa sổ thời gian/);
  }
  for (const args of [['--print',date,'data_app_crash'],[date,'other'],['--file','data_app_crash']]) {
    assert.throws(() => assertDeviceCommand(['shell','dumpsys','dropbox',...args]),DeviceGuardError);
  }
});

test('measure (V10) · hỗ trợ AlertDialog nhãn rỗng và select Mọi chuyên đề/Mọi bài của WebView 159 khi có nút Đóng phân tích', () => {
  const nodes = [
    { cls: 'AlertDialog', label: '', visible: true, clickable: false, b: [0, 33, 1504, 2367] },
    { cls: 'Button', label: 'Đóng phân tích', visible: true, clickable: true, b: [1365, 63, 1476, 171] },
    { cls: 'View', label: 'Mọi chuyên đề', visible: true, clickable: true, b: [27, 335, 744, 445] },
    { cls: 'View', label: 'Mọi bài', visible: true, clickable: true, b: [760, 335, 1476, 445] },
    { cls: 'View', label: '9 mục · 10 câu có đáp án', visible: true, clickable: false, b: [27, 452, 1476, 499] },
    { cls: 'ToggleButton', label: 'Chuyên đề yếu', visible: true, clickable: true, b: [27, 470, 281, 580] },
    { cls: 'ToggleButton', label: 'Đúng nhưng chậm', visible: true, clickable: true, b: [297, 470, 596, 580] },
    { cls: 'ToggleButton', label: 'Hay sai', visible: true, clickable: true, b: [612, 470, 765, 580] },
    { cls: 'TextView', label: 'Đường thở · Đánh giá đường thở', visible: true, clickable: false, b: [96, 549, 1462, 596] },
  ];
  const res = measure(nodes, 'type=statusBars frame=[0,0][1504,68] visible=true');
  assert.equal(res.bug, true);
  assert.equal(res.px.status, 35);
  assert.deepEqual(res.px.filterSummary, [0, 0]);
  assert.deepEqual(res.px.chipSummary, [29, 29, 29]);
  assert.deepEqual(res.px.chipFirst, [31, 31, 31]);

  // Thiếu nút Đóng phân tích thì không khớp AlertDialog rỗng ngẫu nhiên.
  assert.throws(
    () => measure(nodes.filter(n => n.label !== 'Đóng phân tích'), 'type=statusBars frame=[0,0][1504,68] visible=true'),
    /Thiếu node \^Điểm yếu\$/,
  );
});

test('findEditorVerifyCheckbox · ưu tiên nhãn gốc, fallback CheckBox nhãn rỗng duy nhất của WebView 159 trước Kiểm tra/Lưu', () => {
  const labeled = [
    { cls: 'CheckBox', label: 'Tôi đã đối chiếu nội dung với nguồn.', clickable: true, b: [29, 2000, 78, 2050] },
    { cls: 'Button', label: 'Kiểm tra', clickable: true, b: [29, 2100, 200, 2180] },
    { cls: 'Button', label: 'Lưu và kích hoạt', clickable: false, b: [220, 2100, 520, 2180] },
  ];
  assert.equal(findEditorVerifyCheckbox(labeled), labeled[0]);

  const wv159 = [
    { cls: 'EditText', label: '', clickable: true, b: [67, 1900, 1422, 1990] },
    { cls: 'CheckBox', label: '', clickable: true, b: [29, 2000, 78, 2050] },
    { cls: 'Button', label: 'Kiểm tra', clickable: true, b: [29, 2100, 200, 2180] },
    { cls: 'Button', label: 'Lưu và kích hoạt', clickable: false, b: [220, 2100, 520, 2180] },
  ];
  assert.equal(findEditorVerifyCheckbox(wv159), wv159[1]);

  // Chặn fallback khi có nhiều CheckBox hoặc thiếu cặp nút Kiểm tra/Lưu và kích hoạt.
  const multi = [
    { cls: 'CheckBox', label: '', clickable: true, b: [29, 1800, 78, 1850] },
    ...wv159,
  ];
  assert.equal(findEditorVerifyCheckbox(multi), undefined);
  assert.equal(findEditorVerifyCheckbox(wv159.filter(n => n.label !== 'Kiểm tra')), undefined);
  assert.equal(findEditorVerifyCheckbox(wv159.filter(n => n.label !== 'Lưu và kích hoạt')), undefined);

  // Chặn khi có TextView hoặc node có nhãn chen giữa CheckBox và nút Kiểm tra.
  const interposed = [
    wv159[0],
    wv159[1],
    { cls: 'TextView', label: 'Ghi chú lạ', clickable: false, b: [90, 2000, 300, 2050] },
    wv159[2],
    wv159[3],
  ];
  assert.equal(findEditorVerifyCheckbox(interposed), undefined);
});

test('clean và dumpAx · không cắt cụt CLASSPATH ax.jar:/system, retry lỗi AxDump tạm thời nhưng vẫn chặn ASH_FOREGROUND_ERROR', async () => {
  const cpErr = new Error('adb.exe shell CLASSPATH=/data/local/tmp/ash_ax_1/ax.jar:/system/framework/uiautomator.jar exit 137 · stderr: Killed');
  assert.match(clean(cpErr), /exit 137 · stderr: Killed/);
  assert.equal(clean(new Error('Lỗi tại D:\\secret\\file.txt')), 'Lỗi tại <path>');
  assert.equal(clean(new Error('path=C:/Users/demo/a.txt')), 'path=<path>');

  const validXml = '<?xml version="1.0"?><hierarchy><node class="android.widget.FrameLayout" package="app.anesthesiastudyhub.rs.w4qa" text="" content-desc="" bounds="[0,0][1504,2400]">' +
    '<node class="android.widget.TextView" package="app.anesthesiastudyhub.rs.w4qa" text="Tổng quan" bounds="[0,0][100,100]"/>' +
    '<node class="android.widget.View" package="app.anesthesiastudyhub.rs.w4qa" text="" bounds="[0,0][10,10]"/>' +
    '<node class="android.widget.View" package="app.anesthesiastudyhub.rs.w4qa" text="" bounds="[0,0][10,10]"/>' +
    '<node class="android.widget.View" package="app.anesthesiastudyhub.rs.w4qa" text="" bounds="[0,0][10,10]"/>' +
    '<node class="android.widget.View" package="app.anesthesiastudyhub.rs.w4qa" text="" bounds="[0,0][10,10]"/></node></hierarchy>';

  const fullWin = [
    ` mCurrentFocus=Window{abc u0 ${mainComp}}`,
    ` mFocusedApp=ActivityRecord{a123 u0 ${mainComp} t7}`,
    'Display: mDisplayId=0',
    '  init=1504x2400 cur=1504x2400 app=1504x2300',
    '  * Task{123 #7 type=standard visible=true visibleRequested=true mode=fullscreen}',
    `  Window #2 Window{abc u0 ${mainComp}}:`,
    '    mDisplayId=0 rootTaskId=7',
    '    Frames: parent=[0,0][1504,2400] display=[0,0][1504,2400] frame=[0,0][1504,2400]',
  ].join('\n');
  let calls = 0;
  const host = {
    usb: true,
    name: qaPkg,
    info: { api: 36, width: 1504, height: 2400, dpi: 360 },
    verifyDevice() {},
    adb() { return ''; },
    shell(...args) {
      if (args[0] === 'dumpsys' && args[1] === 'activity') return `  topResumedActivity=ActivityRecord{a123 u0 ${mainComp} t7}`;
      if (args[0] === 'dumpsys' && args[1] === 'window') return fullWin;
      return '';
    },
  };
  const s = screen(host, {
    installAx: () => ({
      run() {
        calls++;
        if (calls === 1) throw Object.assign(new Error('adb.exe shell exit 137'), { status: 137 });
        return validXml;
      },
      close() {},
    }),
  });
  const nodes = await s.dump();
  assert.equal(calls, 2);
  assert.ok(nodes.some(n => n.label === 'Tổng quan'));

  const fgHost = { ...host };
  const sFg = screen(fgHost, {
    installAx: () => ({
      run() { throw new Error('ASH_FOREGROUND_ERROR'); },
      close() {},
    }),
  });
  await assert.rejects(() => sFg.dump(), /ASH_FOREGROUND_ERROR/);
});

test('PBACK #458 · fallback events + exit-info + DropBox khi ROM ZTE chỉ trả header logcat và giữ nguyên chốt chặn chặt', () => {
  assert.equal(hasRealLogcatLines(''), false);
  assert.equal(hasRealLogcatLines('--------- beginning of main\n'), false);
  assert.equal(hasRealLogcatLines('--------- beginning of system\r\n--------- beginning of main\r\n  '), false);
  assert.equal(hasRealLogcatLines('--------- beginning of main\n12-30 10:00:00.000 100 100 I Tag: real'), true);

  const logs = {};
  const c = { log(k, v) { logs[k] = v; return k + '.txt'; } };
  const mark = { since: '1700000000.000', marker: '11111111-2222-4333-8444-555555555555', tag: 'ASH_QA_PBACK' };
  const emptyDropbox = (date, tag) =>
    `Drop box contents: 0 entries\nSearching for: ${date} ${tag}\n(No entries found.)\n`;
  const cleanExitDump = [
    'ACTIVITY MANAGER PROCESS EXIT INFO (dumpsys activity exit-info)',
    '  package: ' + qaPkg,
  ].join('\n');
  const anchorEvent = `1700000001.100  1000  1000 I wm_on_paused_called: [0,${qaPkg}/app.anesthesiastudyhub.rs.MainActivity,performPause,0]`;
  const crashEvent = `1700000001.200  1000  1000 I am_crash: [0,501,${qaPkg},0,RuntimeException]`;

  const makeDevice = ({ mainOutput, eventsOutput, dropboxClean = true }) => ({
    usb: true,
    name: qaPkg,
    verifyDevice() {},
    shell(...args) {
      assertDeviceCommand(['shell', ...args], {});
      if (args[0] === 'date' && args[1] === '+%Y-%m-%dT%H:%M:%S') return '2026-12-30T10:00:05';
      if (args[0] === 'date' && args[1] === '+%s') return '1700000005';
      if (args[0] === 'dumpsys' && args[1] === 'dropbox') {
        return dropboxClean ? emptyDropbox(args[2], args[3]) : 'Permission Denial';
      }
      return '';
    },
    adb(args) {
      assertDeviceCommand(args, {});
      if (args[0] === 'logcat' && args[1] === '-b' && args[2] === 'main' && args[6] === '-T' && args[7] === mark.since && args.length === 8) {
        return mainOutput;
      }
      // Nếu thiếu -T mark.since, mô phỏng ROM ZTE giữ >1 MB log boot cũ (02-24) để chặn hồi quy thiếu -T.
      if (args[0] === 'logcat' && args[1] === '-b' && args[2] === 'main' && args.length === 6) {
        return '02-24 12:51:58.517 950 950 W linker : stale boot log';
      }
      if (args[0] === 'logcat' && args[1] === '-b' && args[2] === 'events') return eventsOutput;
      if (args[0] === 'logcat') return mainOutput;
      if (args[0] === 'shell' && args[3] === 'exit-info') return cleanExitDump;
      return '';
    },
  });

  // 1. ROM ZTE chỉ trả header beginning of main + events có anchor + exit-info & DropBox sạch -> EVENTS_ONLY & PASS.
  const trialPass = { gestureEpochMs: 1700000000000 };
  const evPass = captureDeviceExitEvidence(
    makeDevice({ mainOutput: '--------- beginning of main\n', eventsOutput: anchorEvent }),
    c, 'pback-home', trialPass, mark, '501', '501', '2026-12-30 10:00:00',
  );
  assert.equal(evPass.eventsOnly, true);
  assert.equal(evPass.logdDisabled, false);
  assert.equal(evPass.eventsCrash, false);
  assert.equal(trialPass.logcatStatus, eventsOnly);
  assert.equal(trialPass.crashEvidence.status, 'PASS');
  assert.deepEqual(evaluatePbackPhase(true, evPass, trialPass), { crash: false, status: 'PASS', reason: null });

  // 2. Không có anchor events (hoặc DropBox thiếu quyền) -> NOT_TESTED, không tự chấm PASS.
  const trialNoAnchor = { gestureEpochMs: 1700000000000 };
  const evNoAnchor = captureDeviceExitEvidence(
    makeDevice({ mainOutput: '--------- beginning of main\n', eventsOutput: '' }),
    c, 'pback-no-anchor', trialNoAnchor, mark, '501', '501', '2026-12-30 10:00:00',
  );
  assert.equal(evNoAnchor.logdDisabled, true);
  assert.equal(evaluatePbackPhase(true, evNoAnchor, trialNoAnchor).status, 'NOT_TESTED');

  const trialBadDropbox = { gestureEpochMs: 1700000000000 };
  const evBadDropbox = captureDeviceExitEvidence(
    makeDevice({ mainOutput: '--------- beginning of main\n', eventsOutput: anchorEvent, dropboxClean: false }),
    c, 'pback-bad-dropbox', trialBadDropbox, mark, '501', '501', '2026-12-30 10:00:00',
  );
  assert.equal(trialBadDropbox.crashEvidence.status, 'NOT_TESTED');
  assert.equal(evaluatePbackPhase(true, evBadDropbox, trialBadDropbox).status, 'NOT_TESTED');

  // 3. Có am_crash trong events -> eventsCrash=true và PRODUCT_BUG_REPRODUCED.
  const trialEventsCrash = { gestureEpochMs: 1700000000000 };
  const evCrash = captureDeviceExitEvidence(
    makeDevice({ mainOutput: '--------- beginning of main\n', eventsOutput: `${anchorEvent}\n${crashEvent}` }),
    c, 'pback-crash', trialEventsCrash, mark, '501', '501', '2026-12-30 10:00:00',
  );
  assert.equal(evCrash.eventsCrash, true);
  assert.equal(evaluatePbackPhase(true, evCrash, trialEventsCrash).status, 'PRODUCT_BUG_REPRODUCED');

  // 4. Có dòng log thật trong main -> vẫn ném Missing (không che lỗi).
  assert.throws(
    () => captureDeviceExitEvidence(
      makeDevice({ mainOutput: '--------- beginning of main\n12-30 10:00:01.000 100 100 I System: ok', eventsOutput: anchorEvent }),
      c, 'pback-real-main', { gestureEpochMs: 1700000000000 }, mark, '501', '501', '2026-12-30 10:00:00',
    ),
    /Thiếu mốc PBACK trong logcat/,
  );

  // 5. Trên AVD (usb=false), kể cả chỉ có header beginning of main vẫn giữ nguyên ném lỗi.
  const avdHeaderOnly = {
    usb: false, name: qaPkg,
    shell() { return ''; },
    adb() { return '--------- beginning of main\n'; },
  };
  assert.throws(
    () => captureDeviceExitEvidence(avdHeaderOnly, c, 'pback-avd', { gestureEpochMs: 1700000000000 }, mark, '501', '501', '2026-12-30 10:00:00'),
    /Thiếu mốc PBACK trong logcat/,
  );

  // 6. Đường LOGCAT chuẩn của ASH_QA_PBACK giữ nguyên dòng marker (android-evidence.mjs markers có ASH_QA_PBACK).
  const normalLog = [
    `12-30 10:00:01.000  501  501 I ASH_QA_PBACK: ${mark.marker}`,
    `12-30 10:00:01.200 1000 1000 I wm_on_paused_called: [0,${qaPkg}/app.anesthesiastudyhub.rs.MainActivity,performPause,0]`,
  ].join('\n');
  const trialNormal = { gestureEpochMs: 1700000000000 };
  const evNormal = captureDeviceExitEvidence(
    makeDevice({ mainOutput: normalLog, eventsOutput: '' }),
    c, 'pback-normal-logcat', trialNormal, mark, '501', '501', '2026-12-30 10:00:00',
  );
  assert.equal(evNormal.logdDisabled, false);
  assert.equal(evNormal.eventsOnly, false);
  assert.equal(trialNormal.logcatStatus, 'LOGCAT');
  assert.match(logs['pback-normal-logcat-logcat'], new RegExp(mark.marker));
  assert.deepEqual(evaluatePbackPhase(true, evNormal, trialNormal), { crash: false, status: 'PASS', reason: null });

  // 7. am_kill trong events (kể cả tiến trình con :renderer) phải kích hoạt eventsCrash -> PRODUCT_BUG_REPRODUCED.
  const killEvent = `1700000001.250  1000  1000 I am_kill: [0,777,${qaPkg}:renderer,0,oom]`;
  const trialKill = { gestureEpochMs: 1700000000000 };
  const evKill = captureDeviceExitEvidence(
    makeDevice({ mainOutput: '--------- beginning of main\n', eventsOutput: `${anchorEvent}\n${killEvent}` }),
    c, 'pback-kill', trialKill, mark, '501', '501', '2026-12-30 10:00:00',
  );
  assert.equal(evKill.eventsCrash, true);
  assert.equal(evaluatePbackPhase(true, evKill, trialKill).status, 'PRODUCT_BUG_REPRODUCED');

  // 8. exit-info trả Permission Denial hoặc ném lỗi thường -> hạ crashEvidence xuống NOT_TESTED dù DropBox sạch; DeviceGuardError phải ném thẳng lên.
  const exitDeniedDev = {
    ...makeDevice({ mainOutput: '--------- beginning of main\n', eventsOutput: anchorEvent }),
    adb(args) {
      assertDeviceCommand(args, {});
      if (args[0] === 'logcat' && args[1] === '-b' && args[2] === 'events') return anchorEvent;
      if (args[0] === 'logcat') return '--------- beginning of main\n';
      if (args[0] === 'shell' && args[3] === 'exit-info') return 'Permission Denial: cannot dump activity exit-info';
      return '';
    },
  };
  const trialExitDenied = { gestureEpochMs: 1700000000000 };
  const evExitDenied = captureDeviceExitEvidence(exitDeniedDev, c, 'pback-exit-denied', trialExitDenied, mark, '501', '501', '2026-12-30 10:00:00');
  assert.equal(trialExitDenied.crashEvidence.status, 'NOT_TESTED');
  assert.equal(evaluatePbackPhase(true, evExitDenied, trialExitDenied).status, 'NOT_TESTED');

  const exitGuardErrDev = {
    ...exitDeniedDev,
    adb(args) {
      if (args[0] === 'shell' && args[3] === 'exit-info') throw new DeviceGuardError('chặn lệnh exit-info');
      return exitDeniedDev.adb(args);
    },
  };
  assert.throws(
    () => captureDeviceExitEvidence(exitGuardErrDev, c, 'pback-exit-guard', { gestureEpochMs: 1700000000000 }, mark, '501', '501', '2026-12-30 10:00:00'),
    DeviceGuardError,
  );
});

test('PBACK #458 · runPredictiveBack đầu-cuối đạt cả đường LOGCAT chuẩn, đường ZTE EVENTS_ONLY (overlay đứng yên) và fail-closed khi lỗi', async () => {
  const dashNodes = [
    { cls: 'TextView', label: 'Hôm nay', visible: true, clickable: false, b: [0, 0, 200, 80] },
    { cls: 'Button', label: 'Điểm yếu', visible: true, clickable: true, b: [0, 100, 200, 180] },
  ];
  const overlayNodes = [
    ...dashNodes,
    { cls: 'Dialog', label: 'Điểm yếu', visible: true, clickable: false, b: [20, 200, 1480, 2200] },
  ];
  const emptyDropbox = (date, tag) =>
    `Drop box contents: 0 entries\nSearching for: ${date} ${tag}\n(No entries found.)\n`;
  const cleanExitDump = [
    'ACTIVITY MANAGER PROCESS EXIT INFO (dumpsys activity exit-info)',
    '  package: ' + qaPkg,
  ].join('\n');

  async function runScenario({ mode, overlayEventsError = false }) {
    let sec = 1700000000;
    let inApp = true;
    let overlayOpen = false;
    let swipeCount = 0;
    let lastMarker = '';
    const host = {
      usb: true,
      name: qaPkg,
      info: { api: 36, width: 1504, height: 2400 },
      verifyDevice() {},
      active() { return inApp; },
      top() { return inApp ? mainComp : 'cn.nubia.launcher/.Launcher'; },
      async start() { inApp = true; },
      async dump() { return overlayOpen ? overlayNodes : dashNodes; },
      png() { return Buffer.from('png'); },
      async tap(re) {
        if (re.test('Điểm yếu')) overlayOpen = true;
      },
      async withPredictiveBackGesture(fn) { return fn(); },
      shell(...args) {
        assertDeviceCommand(['shell', ...args], {});
        if (args[0] === 'settings' && args[3] === 'navigation_mode') return '2';
        if (args[0] === 'pidof') return '501';
        if (args[0] === 'date' && args[1] === '+%s') {
          sec += 1;
          return String(sec);
        }
        if (args[0] === 'date' && args[1] === '+%Y-%m-%dT%H:%M:%S') return '2026-12-30T10:00:05';
        if (args[0] === 'log' && args[1] === '-t' && args[2] === 'ASH_QA_PBACK') {
          lastMarker = args[3];
          return '';
        }
        if (args[0] === 'input' && args[1] === 'swipe') {
          swipeCount += 1;
          if (swipeCount === 1) inApp = false;
          else overlayOpen = false;
          return '';
        }
        if (args[0] === 'dumpsys' && args[1] === 'dropbox') return emptyDropbox(args[2], args[3]);
        return '';
      },
      adb(args) {
        assertDeviceCommand(args, {});
        if (args[0] === 'logcat' && args[1] === '-b' && args[2] === 'events') {
          if (swipeCount === 2 && overlayEventsError) throw Object.assign(new Error('events denied'), { status: 1 });
          if (swipeCount === 1) {
            return `${sec}.100  1000  1000 I wm_on_paused_called: [0,${qaPkg}/app.anesthesiastudyhub.rs.MainActivity,performPause,0]`;
          }
          // Pha overlay đóng HTML dialog trong cùng WebView: không phát sinh sự kiện vòng đời Activity.
          return '';
        }
        if (args[0] === 'logcat') {
          if (mode === 'logcat') {
            return `12-30 10:00:01.000  501  501 I ASH_QA_PBACK: ${lastMarker}\n`;
          }
          return '--------- beginning of main\n';
        }
        if (args[0] === 'shell' && args[3] === 'exit-info') return cleanExitDump;
        return '';
      },
    };
    const steps = [];
    const ctx = {
      result: {},
      step(name, data) { steps.push({ name, ...data }); },
      shot(name) { return name + '.png'; },
      log(name) { return name + '.txt'; },
    };
    const failed = await runPredictiveBack(host, ctx, { pause: async () => {} });
    return { failed, result: ctx.result.pback, steps };
  }

  // (a) Đường LOGCAT chuẩn trên thiết bị bật logd -> cả 2 pha PASS.
  const normal = await runScenario({ mode: 'logcat' });
  assert.equal(normal.failed, false);
  assert.equal(normal.result.home.status, 'PASS');
  assert.equal(normal.result.overlay.status, 'PASS');
  assert.equal(normal.result.home.logcatStatus, 'LOGCAT');
  assert.equal(normal.result.overlay.logcatStatus, 'LOGCAT');

  // (b) ROM ZTE logd tắt (chỉ trả header) + pha home có anchor events + pha overlay giữ nguyên MainActivity -> cả 2 pha PASS, EVENTS_ONLY.
  const zte = await runScenario({ mode: 'zte-header' });
  assert.equal(zte.failed, false);
  assert.equal(zte.result.home.status, 'PASS');
  assert.equal(zte.result.overlay.status, 'PASS');
  assert.equal(zte.result.logcatStatus, eventsOnly);
  assert.equal(zte.result.overlay.logcatStatus, eventsOnly);

  // (c) Pha overlay gặp lỗi đọc buffer events -> fail-closed ném Missing (NOT_TESTED), không tự chấm PASS.
  await assert.rejects(
    () => runScenario({ mode: 'zte-header', overlayEventsError: true }),
    Missing,
  );
});
