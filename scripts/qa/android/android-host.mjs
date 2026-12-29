import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { avd, withDisplay, writeDisplay, assertAvd } from './android-display.mjs';
import {
  DeviceGuardError,
  assertDeviceCommand,
  deviceProfile,
  deviceSeedRemote,
  deviceSerialSha256,
  parseDisplayMetrics,
  parseWakefulness,
  readDeviceFontScale,
  serialHash,
  setDeviceFontScale,
  verifyDeviceIdentity,
  waitDeviceOrientation,
  withDeviceRotation,
} from './android-device.mjs';
import { checkRun, need, plain, qa, delay, runDelay, command, clean, Missing, ps, sha256, hasSecret } from '../shared/common.mjs';

export const pkg = 'app.anesthesiastudyhub.rs';
export const qaPkg = pkg + '.w4qa';
const debugCert = '01bdc24d332e52e6830bac31fcec2890cbdab641777d2b85c7971deed4b8e5a8';
export {
  assertAvd,
  DeviceGuardError,
  assertDeviceCommand,
  deviceProfile,
  deviceSeedRemote,
  deviceSerialSha256,
  parseDisplayMetrics,
  parseWakefulness,
  readDeviceFontScale,
  serialHash,
  setDeviceFontScale,
  verifyDeviceIdentity,
};
export const deviceDisabled = 'Chưa chọn -Targets device';
const port = 5560;
const home = path.resolve(qa, 'android-avd');
const serial = 'emulator-' + port;

export function diagnostic(buf, target) {
  if (!buf?.length) return '<trống>';
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return '<PNG>';
  let s = buf.toString('utf8').replace(/<(?:\?xml|hierarchy\b|node\b)[\s\S]*/i, '<UI>');
  if (hasSecret(s) || /secret/i.test(s)) return '<đã ẩn>';
  for (const id of [target, process.env.ASH_QA_DEVICE, process.env.ANDROID_SERIAL]) {
    if (id) s = s.replaceAll(id, '<target>');
  }
  return s.split(/[\r\n]+/).map(clean).filter(Boolean)
    .map(line => /^\d+\.\d+\s+\d+\s+\d+\s+/.test(line) ? '<logcat>' : line)
    .join(' · ').slice(0, 230) || '<trống>';
}

function sensitiveDump(args) {
  return args[0] === 'logcat' || ['ps','debuggerd'].includes(args[1]) || args[3] === 'exit-info' || args[2] === 'dropbox';
}

export function adbFailure(args, target, { error, status, stderr, stdout }) {
  if (args[2] === 'app_process' && [stderr,stdout].some(buf => buf?.includes('ASH_FOREGROUND_ERROR'))) {
    return new Error('ASH_FOREGROUND_ERROR');
  }
  // Không ghi tham số input hoặc serial vào tên bước.
  let count = ['emu','exec-out','shell'].includes(args[0]) ? 2 : 1;
  if (args[0] === 'shell' && ['-tt','getprop','pm','dumpsys'].includes(args[1])) count = 3;
  const action = args.slice(0, count).join(' ');
  const code = error?.code || `exit ${status}`;
  const stack = args[1] === 'debuggerd' && !error;
  const sensitive = sensitiveDump(args);
  const output = sensitive ? '<log>' : diagnostic(stdout, target);
  const errorText = sensitive ? '<log>' : diagnostic(stderr, target);
  const reason = `adb.exe ${action} ${code} · stderr: ${errorText} · stdout: ${output}`;
  // Giữ tín hiệu từ stdout riêng, không suy diễn từ stderr hay chuỗi chẩn đoán đã lọc.
  const dumped = args[1] === 'uiautomator' && /\bdumped\s+to\b/i.test(stdout?.toString('utf8'));
  return Object.assign(new Error(reason), { adbCode: error?.code, status, dumped, empty: !stderr?.length && !stdout?.length,
    ...(stack && { debuggerd: Buffer.concat([Buffer.from(stdout || ''), Buffer.from(stderr || '')]) }) });
}

function adbCommand(target, args, binary = false, timeout = 60000, onStderr, opts = null) {
  if (target === serial) {
    return command('adb.exe', ['-s', serial, ...args.map(String)], {
      binary, timeout, failure: result => adbFailure(args, target, result),
      onStderr: buf => onStderr?.(sensitiveDump(args) ? '<log>' : diagnostic(buf, target)),
    });
  }
  if (!opts?.deviceCtx) {
    throw new DeviceGuardError('Target adb không được ủy quyền');
  }
  assertDeviceCommand(args, opts.deviceCtx);
  return command('adb.exe', ['-s', target, ...args.map(String)], {
    binary, timeout, failure: result => adbFailure(args, target, result),
    onStderr: buf => onStderr?.(sensitiveDump(args) ? '<log>' : diagnostic(buf, target)),
  });
}

function adbGlobalDevice(args, timeout = 30000) {
  assertDeviceCommand(args, {});
  return command('adb.exe', args.map(String), {
    timeout, failure: result => adbFailure(args, 'global', result),
  });
}

const transport = (target, opts = null) =>
  (args, binary = false, timeout = 60000, onStderr) => adbCommand(target, args, binary, timeout, onStderr, opts);

function checkPackage(shell, name) {
  let output = '';
  try {
    output = shell('pm','list','packages',name);
  } catch (e) {
    // Giữ nguyên lỗi transport/pm có chẩn đoán.
    if (e.status !== 1 || e.adbCode || !e.empty) throw e;
  }
  const packages = output.split(/\r?\n/).map(s => s.trim())
    .filter(s => /^package:[\w.]*anesthesiastudyhub[\w.]*$/.test(s));
  need(packages.includes('package:' + name),
    `Thiếu gói QA ${name} v0.3.0/3000 · pm list packages (anesthesiastudyhub) · ${packages.join(', ') || '<trống>'}`);
}

export function startActivity(shell, name, usb = false, { noHistory = false } = {}) {
  need(!usb || !noHistory, 'NO_HISTORY chỉ dùng trên AVD');
  need(!usb || name === qaPkg, 'Thiết bị thật chỉ khởi chạy gói QA .w4qa');
  checkPackage(shell, name);
  const args = [...(!usb && noHistory ? ['-f','0x50000000'] : []), '-n', name + '/' + pkg + '.MainActivity'];
  need(shell('am','start','-W',...args).includes('Status: ok'), 'Không mở được app QA');
}

export function app(adb, name, installed) {
  const shell = (...args) => adb(['shell', ...args]);
  checkPackage(shell, name);
  const build = shell('dumpsys', 'package', name);
  const version = build.match(/versionName=(\S+)/)?.[1];
  const code = build.match(/versionCode=(\d+)/)?.[1];
  if (installed) {
    need(name === qaPkg && version && Number(code) === installed.versionCode, 'Sai versionCode sau cài APK QA');
  } else {
    need(version === '0.3.0' && code === '3000', `Sai phiên bản gói QA ${name} · cần v0.3.0/3000`);
  }
  const info = {
    build: version, versionCode: Number(code), api: Number(shell('getprop', 'ro.build.version.sdk')),
    input: 'adb input · chạm và Back hệ thống', appId: name, seed: 'ash_ui_audit_seed.zip · kiểm qua UI',
  };
  return { adb, name, shell, info };
}

export function device(confirmed, deps = {}) {
  need(confirmed, 'Target thiết bị thật bắt buộc truyền -DeviceConfirmed / --device-confirmed');
  const target = deps.serial ?? process.env.ASH_QA_DEVICE;
  need(target && /^[a-zA-Z0-9_-]+$/.test(target) && !target.startsWith('emulator-'),
    'Target thiết bị thật bắt buộc đặt biến môi trường ASH_QA_DEVICE hợp lệ');
  const deviceCtx = deps.deviceCtx ?? { verifiedApkFile: null, pushedSeed: false };
  const runGlobal = deps.runGlobal ?? adbGlobalDevice;
  const runScoped = deps.runScoped ?? transport(target, { deviceCtx });
  const verifyDevice = () => verifyDeviceIdentity(target, runGlobal, runScoped);
  const deviceMeta = verifyDevice();
  const installed = deps.apk ?? null;
  const host = app(runScoped, qaPkg, installed);
  return { ...host, usb: true, verifyDevice, deviceCtx, deviceMeta };
}

// Chỉ ghi kết quả kiểm tra gói QA, không lưu danh sách package hay mã thiết bị.
export function checkSysbarInstall(adb,run,target) {
  const test = run?.results?.find(r => r.sysbar && r.target === target);
  if (!test) return;
  const before = adb(['shell','pm','list','packages','-u',qaPkg]).trim();
  test.sysbar.freshInstall = before === '' ? true :
    before.split(/\r?\n/).includes('package:' + qaPkg) ? false : null;
}

export async function deviceSession(use, apk, { confirmed = false, run = null, autoRotate = false, pause = delay, deps = {} } = {}) {
  need(confirmed, 'Target thiết bị thật bắt buộc truyền -DeviceConfirmed / --device-confirmed');
  const target = deps.serial ?? process.env.ASH_QA_DEVICE;
  need(target && /^[a-zA-Z0-9_-]+$/.test(target) && !target.startsWith('emulator-'),
    'Target thiết bị thật bắt buộc đặt biến môi trường ASH_QA_DEVICE hợp lệ');
  const deviceCtx = deps.deviceCtx ?? { verifiedApkFile: apk?.file ?? null, pushedSeed: false };
  const runGlobal = deps.runGlobal ?? adbGlobalDevice;
  const adb = deps.runScoped ?? transport(target, { deviceCtx });
  const verifyDevice = () => verifyDeviceIdentity(target, runGlobal, adb);
  const meta = verifyDevice();

  if (apk) {
    need(apk.applicationId === qaPkg && apk.certificateSha256 === debugCert,
      'Chỉ cài APK w4qa ký Android Debug lên thiết bị thật');
    need(apk.apkAbi === deviceProfile.abi && apk.nativeAbis?.includes(deviceProfile.abi),
      'Thiết bị thật NP05J yêu cầu APK ABI ' + deviceProfile.abi);
    need(sha256(apk.file) === apk.apkSha256, 'APK QA đã đổi sau khi kiểm tra');
    verifyDevice();
    checkSysbarInstall(adb,run,'device');
    const out = adb(['install', '-r', apk.file], false, 120000);
    need(/^Success\s*$/m.test(out), 'Cài APK QA lên thiết bị thật thất bại');
  }

  const host = app(adb, qaPkg, apk);
  host.usb = true;
  host.run = run;
  host.verifyDevice = verifyDevice;
  host.deviceCtx = deviceCtx;
  host.deviceMeta = meta;
  host.info.input = 'Thiết bị thật NP05J · adb input & chạm thật';
  host.info.width = meta.width;
  host.info.height = meta.height;
  host.info.dpi = meta.physicalDensity;

  const originalFont = readDeviceFontScale(host.shell);
  const originalIme = host.shell('settings', 'get', 'secure', 'default_input_method').trim();
  const originalNav = host.shell('settings', 'get', 'secure', 'navigation_mode').trim();
  const originalWake = parseWakefulness(host.shell('dumpsys', 'power'));
  const original = {
    fontScale: originalFont,
    defaultInputMethod: originalIme,
    rotation: meta.rotation,
    orientation: meta.orientation,
    navigationMode: originalNav,
    wakefulness: originalWake,
  };
  const deviceReport = {
    serialHashPrefix: meta.serialHashPrefix,
    model: meta.model,
    api: meta.api,
    abi: meta.abi,
    physicalSize: meta.physicalSize,
    physicalDensity: meta.physicalDensity,
    original,
    restored: false,
    rotationAtEnd: null,
  };
  if (run) run.device = deviceReport;

  const originalNum = originalFont === 'null' ? 1.0 : Number(originalFont);
  let fontChanged = false;
  let primary;
  let cleanup;
  try {
    if (Math.abs(originalNum - 1.0) >= 0.001) {
      fontChanged = true;
      await setDeviceFontScale(host, '1.0', pause);
    }
    host.info.fontScale = 1.0;
    if (autoRotate) {
      host.autoRotate = true;
      host.deviceReport = deviceReport;
      await withDeviceRotation(host, async () => {
        need(await waitDeviceOrientation(host, 'portrait', 60000, pause, console.log, 'NP05J'),
          'Hết thời gian chờ xoay dọc trước khi khởi tạo NP05J');
        await use(host);
      }, pause);
    } else {
      await use(host);
    }
  } catch (e) {
    primary = e;
  } finally {
    try {
      const needsRestore = fontChanged || readDeviceFontScale(host.shell) !== originalFont;
      if (needsRestore) {
        await setDeviceFontScale(host, originalFont, pause);
      }
      const afterFont = readDeviceFontScale(host.shell);
      need(afterFont === originalFont, `Khôi phục font_scale thất bại (gốc ${originalFont}, sau ${afterFont})`);
      const endMetrics = parseDisplayMetrics(
        host.shell('dumpsys', 'window', 'displays'),
        host.shell('wm', 'size'),
        host.shell('wm', 'density'),
      );
      deviceReport.rotationAtEnd = endMetrics.rotation;
      deviceReport.orientationAtEnd = endMetrics.orientation;
      deviceReport.restored = true;
    } catch (e) {
      cleanup = clean(e);
    }
  }
  if (cleanup) {
    const ErrorClass = primary instanceof DeviceGuardError ? DeviceGuardError : Error;
    throw new ErrorClass((primary ? clean(primary) + ' · ' : '') + 'Dọn dẹp thiết bị thật · ' + cleanup);
  }
  if (primary) throw primary;
}

export function avdOptions(flags, targets) {
  const ids = flags.filter(f => f.startsWith('--app-id='));
  const dirs = flags.filter(f => f.startsWith('--sym-dir='));
  const seed = flags.includes('--seed');
  const install = flags.some(f => f.startsWith('--apk='));
  const isAvd = targets.size === 1 && targets.has('avd');
  const isDevice = targets.size === 1 && targets.has('device');
  if (ids.length || dirs.length || seed || install) {
    need(isAvd || isDevice, 'AppId, Apk, Seed, SymDir chỉ dùng với -Targets avd hoặc -Targets device riêng lẻ');
  }
  const appId = ids[0]?.slice('--app-id='.length) ?? (isDevice ? qaPkg : pkg);
  if (isDevice) {
    need(ids.length <= 1 && appId === qaPkg, 'Target device chỉ cho phép AppId ' + qaPkg);
  } else {
    need(ids.length <= 1 && [pkg,qaPkg].includes(appId), 'Sai AppId AVD');
    need(!(seed || install) || appId === qaPkg, 'Apk và Seed cần -AppId ' + qaPkg);
  }
  need(dirs.length <= 1 && dirs[0] !== '--sym-dir=', 'Sai SymDir');
  return { appId, seed, symDir: dirs[0]?.slice('--sym-dir='.length) };
}

export function readApkBuildMeta(file, apkSha256) {
  const dir = path.dirname(file);
  const base = path.basename(file);
  const shaPrefix = base.match(/^([a-f0-9]{7,40})-/i)?.[1];
  const candidates = [...(shaPrefix ? [`build-${shaPrefix}.json`] : []), 'build.json']
    .map(name => path.join(dir, name))
    .filter(p => fs.statSync(p, { throwIfNoEntry: false })?.isFile());
  if (!candidates.length) {
    return {
      apkRefSha: null, apkBuild: null, apkAbi: null,
      apkBuildWarning: 'Thiếu tệp build-<sha7>.json hoặc build.json cạnh APK; không suy đoán refSha',
    };
  }
  for (const metaPath of candidates) {
    let parsed;
    try { parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')); }
    catch {
      return {
        apkRefSha: null, apkBuild: metaPath, apkAbi: null,
        apkBuildWarning: `Tệp ${path.basename(metaPath)} không phải JSON hợp lệ; không suy đoán refSha`,
      };
    }
    const list = Array.isArray(parsed) ? parsed : (parsed && typeof parsed === 'object' ? [parsed] : []);
    const matched = list.find(entry =>
      typeof entry?.apkSha256 === 'string' && entry.apkSha256.toLowerCase() === apkSha256.toLowerCase());
    if (!matched) continue;
    const refSha = typeof matched.refSha === 'string' && /^[a-f0-9]{40}$/i.test(matched.refSha.trim())
      ? matched.refSha.trim().toLowerCase() : null;
    if (!refSha) {
      return {
        apkRefSha: null, apkBuild: metaPath, apkAbi: matched.abi ?? null,
        apkBuildWarning: `Khớp SHA-256 trong ${path.basename(metaPath)} nhưng thiếu refSha 40 ký tự hợp lệ`,
      };
    }
    return { apkRefSha: refSha, apkBuild: metaPath, apkAbi: matched.abi ?? null, apkBuildWarning: null };
  }
  return {
    apkRefSha: null, apkBuild: candidates[0], apkAbi: null,
    apkBuildWarning: `SHA-256 APK không khớp bản ghi nào trong ${path.basename(candidates[0])}; không suy đoán refSha`,
  };
}

export function readApk(flags, targets, inspect = command) {
  const { appId } = avdOptions(flags, targets);
  const args = flags.filter(f => f.startsWith('--apk='));
  if (!args.length) return null;
  need(args.length === 1, 'Chỉ nhận một APK');
  const file = plain(path.resolve(args[0].slice('--apk='.length)));
  need(path.extname(file).toLowerCase() === '.apk' && !/[\\/]data[\\/]secrets[\\/]/i.test(file)
    && fs.statSync(file, { throwIfNoEntry: false })?.isFile(), 'Cần tệp APK QA');
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
    path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk');
  const tools = path.join(sdk, 'build-tools', '35.0.0');
  const apkSha256 = sha256(file);
  const manifest = inspect(path.join(tools,'aapt2.exe'), ['dump','badging',file]);
  const header = manifest.match(/^package: name='([^']+)' versionCode='(\d+)'/m);
  need(header?.[1] === appId, 'Sai applicationId APK QA · cần ' + appId);
  const versionCode = Number(header[2]);
  need(Number.isSafeInteger(versionCode) && versionCode > 0, 'Thiếu versionCode APK QA');
  const nativeLine = manifest.match(/^native-code:\s*(.+)$/m)?.[1] ?? '';
  const nativeAbis = [...nativeLine.matchAll(/'([^']+)'/g)].map(m => m[1]);
  const certs = inspect('java.exe', ['-jar',path.join(tools,'lib','apksigner.jar'),'verify','--print-certs',file]);
  const digests = [...certs.matchAll(/^Signer #\d+ certificate SHA-256 digest:\s*([a-f0-9]+)\s*$/gim)];
  need(digests.length === 1 && digests[0][1].toLowerCase() === debugCert, 'Sai chứng chỉ Android Debug w4qa');
  const meta = readApkBuildMeta(file, apkSha256);
  if (targets.has('device')) {
    need(!meta.apkBuildWarning && meta.apkRefSha && meta.apkAbi === deviceProfile.abi,
      'APK cho NP05J bắt buộc có build metadata khớp SHA-256 với abi=' + deviceProfile.abi);
    need(nativeAbis.includes(deviceProfile.abi),
      'APK cho NP05J bắt buộc có native-code ' + deviceProfile.abi + ' (thực tế: ' + (nativeAbis.join(', ') || '<trống>') + ')');
  }
  return { file, applicationId: appId, versionCode, apkSha256, certificateSha256: debugCert, ...(nativeAbis.length && { nativeAbis }), ...meta };
}

export function avdApp(adb, ownsPort, apk, appId = pkg, run) {
  if (!apk) return app(adb, appId);
  need(appId === qaPkg && apk.applicationId === appId && apk.certificateSha256 === debugCert,
    'Chỉ cài APK w4qa ký Android Debug');
  need(ownsPort(), 'Sai PID AVD trước khi cài');
  assertAvd(adb);
  need(sha256(apk.file) === apk.apkSha256, 'APK QA đã đổi sau khi kiểm tra');
  checkSysbarInstall(adb,run,'avd');
  const output = adb(['install','-r',apk.file], false, 120000);
  need(/^Success\s*$/m.test(output), 'Cài APK QA thất bại');
  return app(adb, appId, apk);
}

export async function waitForBoot(adb, checkChild, pause = delay) {
  const deadline = Date.now() + 240000;
  let connected = false, last = 'wait-for-device';
  while (Date.now() < deadline) {
    checkChild(last);
    const timeout = () => Math.max(1, Math.min(10000, deadline - Date.now()));
    try {
      if (!connected) {
        adb(['wait-for-device'], false, timeout());
        connected = true;
      }
      const boot = adb(['shell','getprop','sys.boot_completed'], false, timeout());
      if (boot === '1') return;
      last = 'sys.boot_completed=' + (boot || '<trống>');
    } catch (e) {
      const transient = e.status === 1 && /offline|not found|still authorizing|closed|no devices|stderr: <trống> · stdout: <trống>/i.test(e.message);
      if (e.adbCode !== 'ETIMEDOUT' && !transient) throw e;
      last = clean(e);
      connected = false;
    }
    await pause(1500);
  }
  throw new Error('AVD chưa boot sau 240 s · ' + last);
}

// Chỉ xét cổng cục bộ còn PID, bỏ kết nối TIME_WAIT của lượt vừa kết thúc.
function ports() {
  return command('netstat.exe', ['-ano','-p','tcp']).split(/\r?\n/)
    .map(line => line.trim().split(/\s+/))
    .filter(([proto, local, , , pid]) => proto === 'TCP' && /:556[01]$/.test(local) && Number(pid) > 0);
}

export async function emulator(use, apk, appId = pkg, preserveDisplay = false, run) {
  const ini = fs.readFileSync(plain(path.join(home, avd + '.ini')), 'utf8');
  const dir = plain(path.join(home, avd + '.avd'));
  need(ini.match(/^path=(.+)$/m)?.[1].trim() === dir && /^target=android-35\s*$/m.test(ini), 'AVD ngoài vùng QA');
  need(!ports().length, 'Cổng AVD đang dùng');
  const adb = transport(serial);
  adb(['start-server']);
  const child = spawn('emulator.exe', ['-avd',avd,'-port',String(port),'-no-window','-no-boot-anim',
    '-no-snapshot','-read-only','-no-audio'], {
    stdio: ['ignore','pipe','pipe'], windowsHide: true, env: { ...process.env, ANDROID_AVD_HOME: home },
  });
  let error = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', b => {
    const fatal = b.toString().split(/\r?\n/).find(s => /ERROR|PANIC|denied|failed/i.test(s));
    if (fatal) error = clean(fatal);
  });
  await once(child, 'spawn');
  const exited = once(child, 'exit');
  let pid, verified = false, primary, cleanup;
  const ownsPort = () => ports().some(([, local, remote, , owner]) =>
    local.endsWith(':' + port) && remote.endsWith(':0') && owner === pid);
  try {
    await waitForBoot(adb, last => {
      checkRun(run);
      if (child.exitCode !== null || child.signalCode) {
        throw new Error(`emulator exit ${child.signalCode || child.exitCode} · ${last} · ${error}`);
      }
    }, ms => runDelay(run,ms));
    pid = ps('android/emulator-pid.ps1', '-Launcher', child.pid);
    need(ownsPort(), 'Sai PID AVD');
    assertAvd(adb);
    verified = true;
    const host = avdApp(adb, ownsPort, apk, appId, run);
    host.ownsPort = ownsPort;
    // -read-only dùng overlay tạm. Không ghi trạng thái mới vào AVD audit.
    writeDisplay(host, 'settings','put','system','accelerometer_rotation','0');
    writeDisplay(host, 'settings','put','system','user_rotation','0');
    const prepare = async () => {
      writeDisplay(host, 'wm','size','1080x2400');
      writeDisplay(host, 'wm','density','440');
      writeDisplay(host, 'settings','put','system','font_scale','1.0');
      await delay(2000);
      await use(host);
    };
    // Chụp trước cả cấu hình phoneL dùng để init/seed.
    if (preserveDisplay) {
      await withDisplay(host, async before => {
        if (run) run.avdDisplay = { before,restored:false };
        await prepare();
      });
      if (run) run.avdDisplay.restored = true;
    } else await prepare();
  } catch (e) {
    primary = e;
  } finally {
    if (child.exitCode === null && !child.signalCode && verified) {
      try {
        need(ownsPort(), 'PID giữ cổng AVD đã đổi');
        assertAvd(adb);
        adb(['emu','kill']);
        await Promise.race([exited, delay(10000, null, { ref: false })]);
      } catch (e) { cleanup = clean(e); }
    }
    if (child.exitCode === null && !child.signalCode) {
      try {
        ps('android/emulator-pid.ps1', '-Launcher', child.pid, '-Stop');
        await Promise.race([exited, delay(10000, null, { ref: false })]);
        if (child.exitCode === null && !child.signalCode) throw new Error('Hết hạn chờ launcher AVD dừng');
      } catch (e) {
        cleanup = [cleanup, clean(e)].filter(Boolean).join(' · ');
        if (child.exitCode === null && !child.signalCode) {
          child.unref();
          child.stdout.destroy();
          child.stderr.destroy();
        }
      }
    }
  }
  if (cleanup) throw new Error((primary ? clean(primary) + ' · ' : '') + 'Dừng AVD · ' + cleanup);
  if (primary) throw primary;
}
