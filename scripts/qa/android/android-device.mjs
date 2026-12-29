import { createHash } from 'node:crypto';
import { checkRun, clean, delay, need } from '../shared/common.mjs';

const prodPkg = 'app.anesthesiastudyhub.rs';
const qaOnlyPkg = prodPkg + '.w4qa';

export const deviceSerialSha256 = '36161c2c487d2524286004d64e1692703623f954aa9ac55f0cfee56022fb57bb';
export const deviceProfile = Object.freeze({
  model: 'NP05J',
  api: 36,
  abi: 'arm64-v8a',
  physicalSize: '1504x2400',
  physicalDensity: 360,
});
export const deviceSeedRemote = '/sdcard/Download/ash_ui_audit_seed.zip';

export class DeviceGuardError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DeviceGuardError';
  }
}

export function serialHash(value) {
  return createHash('sha256').update(String(value ?? '')).digest('hex');
}

const uuidRe = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const tempUiXmlRe = new RegExp(`^/sdcard/ash_ui_${uuidRe}\\.xml$`);
const tempAnyXmlRe = new RegExp(`^/sdcard/ash_(?:ui|ax)_${uuidRe}\\.xml$`);
const axDirRe = new RegExp(`^/data/local/tmp/ash_ax_${uuidRe}$`);
const axJarRe = new RegExp(`^/data/local/tmp/ash_ax_${uuidRe}/ax\\.jar$`);
const axClasspathRe = new RegExp(`^CLASSPATH=/data/local/tmp/ash_ax_${uuidRe}/ax\\.jar:/system/framework/uiautomator\\.jar$`);
const nonNegIntRe = /^\d+$/;
const safePropRe = /^[a-z0-9._-]+$/i;
const safeTextRe = /^[A-Za-z0-9._-]+$/;
const safeBase64UrlRe = /^[A-Za-z0-9_-]{1,256}$/;
const safeShellMetaRe = /[;&|`$<>()\r\n]/;

function guard(cond, reason) {
  if (!cond) throw new DeviceGuardError('Chặn lệnh adb thiết bị thật: ' + reason);
}

function referencesProdOnly(arg) {
  if (!arg.includes(prodPkg)) return false;
  // Cho phép chuỗi có dạng app.anesthesiastudyhub.rs.w4qa hoặc component MainActivity của chính .w4qa.
  const withoutQaComponent = arg
    .replaceAll(qaOnlyPkg + '/' + prodPkg + '.MainActivity', '')
    .replaceAll(qaOnlyPkg, '');
  return withoutQaComponent.includes(prodPkg);
}

function validateLogcat(rest) {
  guard(rest.length >= 1 && rest.includes('-d'), 'logcat bắt buộc chỉ đọc (-d)');
  for (let i = 0; i < rest.length; i++) {
    const tok = rest[i];
    if (tok === '-d') continue;
    if (tok === '-b') {
      guard(['main', 'system', 'crash', 'events'].includes(rest[++i]), 'buffer logcat không hợp lệ');
      continue;
    }
    if (tok === '-v') {
      guard(['threadtime', 'epoch'].includes(rest[++i]), 'định dạng logcat không hợp lệ');
      continue;
    }
    if (tok === '-T') {
      guard(/^\d+(?:\.\d{1,3})?$/.test(rest[++i] ?? ''), 'mốc thời gian logcat không hợp lệ');
      continue;
    }
    guard(false, 'tham số logcat không nằm trong allowlist');
  }
}

function validateDumpsys(rest) {
  // Chỉ metadata theo ngày và đúng một tag. Không cho --print/--file.
  if (rest[0] === 'dropbox') {
    guard(rest.length === 3 && /^\d{4}-\d\d-\d\d$/.test(rest[1]) &&
      ['data_app_native_crash','data_app_crash'].includes(rest[2]), 'dumpsys dropbox ngoài allowlist');
    return;
  }
  const joined = rest.join(' ');
  const allowed = new Set([
    'window',
    'window -a',
    'window displays',
    'activity activities',
    'activity exit-info ' + qaOnlyPkg,
    'input_method',
    'power',
    'display',
    'package ' + qaOnlyPkg,
  ]);
  guard(allowed.has(joined), 'dumpsys ngoài allowlist');
}

function validRotation(key, value) {
  return (key === 'accelerometer_rotation' && /^[01]$/.test(value)) ||
    (key === 'user_rotation' && /^[0-3]$/.test(value));
}

function validateSettings(rest) {
  const [op, ns, key, val] = rest;
  if (op === 'get') {
    guard(rest.length === 3 && (
      (ns === 'system' && ['font_scale', 'accelerometer_rotation', 'user_rotation'].includes(key)) ||
      (ns === 'secure' && ['default_input_method', 'selected_input_method_subtype', 'navigation_mode'].includes(key))),
      'settings get ngoài allowlist');
    return;
  }
  if (op === 'put') {
    const num = Number(val);
    const font = key === 'font_scale' && /^\d+(?:\.\d+)?$/.test(val ?? '') &&
      Number.isFinite(num) && num >= 0.5 && num <= 2.0;
    guard(rest.length === 4 && ns === 'system' && (font || validRotation(key, val)),
      'settings put chỉ cho phép system font_scale 0.5–2.0, accelerometer_rotation 0–1 hoặc user_rotation 0–3');
    return;
  }
  if (op === 'delete') {
    guard(rest.length === 3 && ns === 'system' && key === 'font_scale',
      'settings delete chỉ cho phép khôi phục system font_scale');
    return;
  }
  guard(false, 'thao tác settings ngoài allowlist');
}

function validateInput(rest) {
  const [sub, ...params] = rest;
  if (sub === 'tap') {
    guard(params.length === 2 && params.every(p => nonNegIntRe.test(p)), 'input tap không hợp lệ');
    return;
  }
  if (sub === 'swipe') {
    guard((params.length === 4 || params.length === 5) && params.every(p => nonNegIntRe.test(p)),
      'input swipe không hợp lệ');
    return;
  }
  if (sub === 'text') {
    guard(params.length === 1 && safeTextRe.test(params[0]), 'input text chứa ký tự không cho phép');
    return;
  }
  if (sub === 'keyevent') {
    guard(params.length === 1 && (params[0] === '4' || params[0] === 'KEYCODE_BACK'),
      'input keyevent chỉ cho phép phím Back (4)');
    return;
  }
  if (sub === 'motionevent') {
    guard(
      params.length === 3 && ['DOWN', 'MOVE', 'UP', 'CANCEL'].includes(params[0]) &&
      nonNegIntRe.test(params[1]) && nonNegIntRe.test(params[2]),
      'input motionevent không hợp lệ',
    );
    return;
  }
  guard(false, 'lệnh input ngoài allowlist');
}

function validateAm(rest) {
  const [sub, ...params] = rest;
  if (sub === 'force-stop') {
    guard(params.length === 1 && params[0] === qaOnlyPkg, 'am force-stop chỉ cho phép gói .w4qa');
    return;
  }
  if (sub === 'start') {
    const launcherForm = params.length === 7 &&
      params[0] === '-W' && params[1] === '-a' && params[2] === 'android.intent.action.MAIN' &&
      params[3] === '-c' && params[4] === 'android.intent.category.LAUNCHER' &&
      params[5] === '-p' && params[6] === qaOnlyPkg;
    const explicitForm = params.length === 3 &&
      params[0] === '-W' && params[1] === '-n' && params[2] === qaOnlyPkg + '/' + prodPkg + '.MainActivity';
    guard(launcherForm || explicitForm, 'am start chỉ cho phép khởi chạy gói .w4qa');
    return;
  }
  guard(false, 'lệnh am ngoài allowlist');
}

function validatePm(rest) {
  // Chỉ đọc danh sách gói; tuyệt đối cấm clear/uninstall/disable/grant/revoke.
  if (rest.length === 2 && rest[0] === 'list' && rest[1] === 'packages') return;
  if (rest.length === 3 && rest[0] === 'list' && rest[1] === 'packages' && /^[\w.]+$/.test(rest[2])) return;
  if (rest.length === 4 && rest[0] === 'list' && rest[1] === 'packages' && rest[2] === '-u' && /^[\w.]+$/.test(rest[3])) return;
  guard(false, 'lệnh pm chỉ cho phép pm list packages chỉ-đọc');
}

function validateHelper(rest) {
  // ['CLASSPATH=...', 'app_process', '/system/bin', 'V9Back'|'AxHold'|'AxDump', qaPkg, ...]
  guard(rest.length >= 5, 'lệnh app_process thiếu tham số');
  const [cp, proc, bin, cls, targetPkg, ...extra] = rest;
  guard(axClasspathRe.test(cp), 'CLASSPATH helper ngoài thư mục tạm ash_ax');
  guard(proc === 'app_process' && bin === '/system/bin', 'binary helper không hợp lệ');
  guard(cls === 'V9Back' || cls === 'AxHold' || cls === 'AxDump', 'lớp helper ngoài allowlist');
  guard(targetPkg === qaOnlyPkg, 'helper chỉ được nhắm gói .w4qa');
  if (cls === 'AxHold' || cls === 'AxDump') {
    guard(extra.length === 0, cls + ' không nhận tham số phụ');
    return;
  }
  if (extra.length === 0) return;
  if (extra.length === 2) {
    guard(nonNegIntRe.test(extra[0]) && nonNegIntRe.test(extra[1]), 'tọa độ V9Back không hợp lệ');
    return;
  }
  if (extra.length === 5) {
    guard(
      nonNegIntRe.test(extra[0]) && nonNegIntRe.test(extra[1]) &&
      ['theme', 'highlight', 'fsrs'].includes(extra[2]) &&
      safeBase64UrlRe.test(extra[3]) && nonNegIntRe.test(extra[4]),
      'tham số fast V9Back không hợp lệ',
    );
    return;
  }
  guard(false, 'số tham số V9Back không hợp lệ');
}

function isAllowedInspectPath(target) {
  return target === deviceSeedRemote || tempAnyXmlRe.test(target) || axDirRe.test(target) || axJarRe.test(target);
}

/**
 * Bộ kiểm tra allowlist thuần túy cho mọi lệnh adb gửi tới thiết bị thật NP05J.
 * Sai hoặc ngoài danh sách đều ném DeviceGuardError (HARNESS_ERROR) và dừng lượt chạy.
 */
export function assertDeviceCommand(rawArgs, ctx = {}) {
  guard(Array.isArray(rawArgs) && rawArgs.length > 0, 'danh sách tham số rỗng');
  const args = rawArgs.map(String);
  const isPmList = args[0] === 'shell' && args[1] === 'pm' && args[2] === 'list' && args[3] === 'packages';
  for (const a of args) {
    guard(a.length > 0 && !safeShellMetaRe.test(a), 'tham số chứa ký tự điều khiển shell');
    if (!isPmList) {
      guard(!referencesProdOnly(a), 'cấm mọi lệnh chạm gói production ' + prodPkg);
    }
  }

  const [cmd, ...rest] = args;
  if (cmd === 'devices') {
    guard(rest.length === 0 || (rest.length === 1 && rest[0] === '-l'), 'adb devices ngoài allowlist');
    return;
  }
  if (cmd === 'get-serialno') {
    guard(rest.length === 0, 'get-serialno không nhận tham số');
    return;
  }
  if (cmd === 'install') {
    guard(
      rest.length === 2 && rest[0] === '-r' &&
      Boolean(ctx.verifiedApkFile) && rest[1] === ctx.verifiedApkFile && /\.apk$/i.test(rest[1]),
      'adb install chỉ nhận đúng APK .w4qa đã qua readApk()',
    );
    return;
  }
  if (cmd === 'push') {
    const [localPath, remotePath] = rest;
    guard(
      rest.length === 2 && !/[\\/]data[\\/]secrets(?:[\\/]|$)/i.test(localPath) &&
      (remotePath === deviceSeedRemote || axJarRe.test(remotePath)),
      'adb push chỉ cho phép seed ZIP ở Download hoặc ax.jar tạm',
    );
    return;
  }
  if (cmd === 'exec-out') {
    if (rest.length === 2 && rest[0] === 'screencap' && rest[1] === '-p') return;
    if (rest.length === 2 && rest[0] === 'cat' && tempAnyXmlRe.test(rest[1])) return;
    guard(false, 'exec-out ngoài allowlist');
  }
  if (cmd === 'logcat') {
    validateLogcat(rest);
    return;
  }
  if (cmd === 'shell') {
    guard(rest.length >= 1, 'shell rỗng');
    const [sub, ...subRest] = rest;
    if (sub.startsWith('CLASSPATH=')) {
      validateHelper(rest);
      return;
    }
    if (sub === 'getprop') {
      guard(subRest.length === 1 && safePropRe.test(subRest[0]), 'getprop ngoài allowlist');
      return;
    }
    if (sub === 'dumpsys') {
      validateDumpsys(subRest);
      return;
    }
    if (sub === 'settings') {
      validateSettings(subRest);
      return;
    }
    if (sub === 'wm') {
      guard(subRest.length === 1 && (subRest[0] === 'size' || subRest[0] === 'density'),
        'wm trên thiết bị thật chỉ cho phép đọc size/density không tham số');
      return;
    }
    if (sub === 'pm') {
      validatePm(subRest);
      return;
    }
    if (sub === 'uiautomator') {
      guard(subRest.length === 2 && subRest[0] === 'dump' && tempUiXmlRe.test(subRest[1]),
        'uiautomator chỉ cho phép dump ra XML tạm');
      return;
    }
    if (sub === 'input') {
      validateInput(subRest);
      return;
    }
    if (sub === 'rm') {
      const target = subRest[1];
      const ok = subRest.length === 2 && subRest[0] === '-f' && (
        tempAnyXmlRe.test(target) ||
        axJarRe.test(target) ||
        (target === deviceSeedRemote && ctx.pushedSeed === true)
      );
      guard(ok, 'rm -f chỉ cho phép tệp tạm hoặc seed ZIP do chính lượt chạy đẩy lên');
      return;
    }
    if (sub === 'mkdir') {
      guard(subRest.length === 3 && subRest[0] === '-m' && subRest[1] === '700' && axDirRe.test(subRest[2]),
        'mkdir chỉ cho phép thư mục tạm ash_ax');
      return;
    }
    if (sub === 'rmdir') {
      guard(subRest.length === 1 && axDirRe.test(subRest[0]), 'rmdir chỉ cho phép thư mục tạm ash_ax');
      return;
    }
    if (sub === 'chmod') {
      guard(subRest.length === 2 && subRest[0] === '400' && axJarRe.test(subRest[1]),
        'chmod chỉ cho phép 400 trên ax.jar tạm');
      return;
    }
    if (sub === 'am') {
      validateAm(subRest);
      return;
    }
    if (sub === 'pidof') {
      guard(subRest.length === 1 && subRest[0] === qaOnlyPkg, 'pidof chỉ cho phép gói .w4qa');
      return;
    }
    if (sub === 'date') {
      guard(subRest.length === 1 && ['+%s', '+%Y-%m-%d', '+%Y-%m-%dT%H:%M:%S'].includes(subRest[0]),
        'date ngoài định dạng allowlist');
      return;
    }
    if (sub === 'log') {
      guard(
        subRest.length === 3 && subRest[0] === '-t' &&
        /^ASH_QA_[A-Z0-9_]+$/.test(subRest[1]) && new RegExp(`^${uuidRe}$`).test(subRest[2]),
        'log chỉ cho phép đánh dấu mốc ASH_QA_* với UUID',
      );
      return;
    }
    if (sub === 'sha256sum' || sub === 'ls') {
      guard(subRest.length === 1 && isAllowedInspectPath(subRest[0]), `${sub} chỉ cho phép đường dẫn seed hoặc tạm`);
      return;
    }
    if (sub === 'stat') {
      guard(subRest.length === 3 && subRest[0] === '-c' && subRest[1] === '%s' && isAllowedInspectPath(subRest[2]),
        'stat chỉ cho phép kiểm tra kích thước seed hoặc tệp tạm');
      return;
    }
    guard(false, 'lệnh shell ngoài allowlist: ' + sub);
  }
  guard(false, 'lệnh adb ngoài allowlist: ' + cmd);
}

function parseWmReadOnly(text, key) {
  const lines = String(text ?? '').trim().split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const pattern = key === 'size' ? /^[1-9]\d*x[1-9]\d*$/ : /^[1-9]\d*$/;
  const read = (line, prefix) => {
    const value = line.startsWith(prefix) ? line.slice(prefix.length).trim() : '';
    if (!pattern.test(value)) throw new DeviceGuardError('Không đọc được wm ' + key);
    return value;
  };
  if (!lines.length || lines.length > 2) throw new DeviceGuardError('Định dạng wm ' + key + ' bất thường');
  const physical = read(lines[0], 'Physical ' + key + ': ');
  const override = lines.length === 2 ? read(lines[1], 'Override ' + key + ': ') : null;
  return { physical, override };
}

export function parseDisplayMetrics(displaysOut, wmSizeOut, wmDensityOut) {
  const size = parseWmReadOnly(wmSizeOut, 'size');
  const density = parseWmReadOnly(wmDensityOut, 'density');
  if (size.override !== null) throw new DeviceGuardError('NP05J đang có Override wm size (' + size.override + '); dừng và không sửa');
  if (density.override !== null) throw new DeviceGuardError('NP05J đang có Override wm density (' + density.override + '); dừng và không sửa');
  const [physW, physH] = size.physical.split('x').map(Number);
  const text = String(displaysOut ?? '');
  const curMatch = text.match(/\bcur=(\d+)x(\d+)\b/);
  const rotMatch = text.match(/\bmCurrentRotation=(?:ROTATION_)?(\d+)\b/)
    ?? text.match(/\brotation=(?:ROTATION_)?(\d+)\b/);
  const rawRot = rotMatch ? Number(rotMatch[1]) : null;
  const rotation = rawRot === 90 ? 1 : rawRot === 180 ? 2 : rawRot === 270 ? 3 : rawRot;
  let width = curMatch ? Number(curMatch[1]) : physW;
  let height = curMatch ? Number(curMatch[2]) : physH;
  if (!curMatch && (rotation === 1 || rotation === 3)) {
    [width, height] = [physH, physW];
  }
  const orientation = width > height ? 'landscape' : 'portrait';
  return {
    physicalSize: size.physical,
    physicalDensity: Number(density.physical),
    width,
    height,
    rotation,
    orientation,
  };
}

export function parseWakefulness(powerOut) {
  const match = String(powerOut ?? '').match(/\bmWakefulness=([A-Za-z]+)\b/);
  return match?.[1] ?? 'Unknown';
}

function verifyRotationHost(host) {
  if (typeof host.verifyDevice !== 'function') throw new DeviceGuardError('Thiếu verifyDevice() trước khi đổi hướng NP05J');
  host.verifyDevice();
}

function readRotation(host) {
  const read = key => {
    const value = String(host.shell('settings', 'get', 'system', key)).trim();
    if (!validRotation(key, value)) throw new DeviceGuardError('Không đọc được giá trị hợp lệ của ' + key);
    return value;
  };
  return { accelerometer_rotation: read('accelerometer_rotation'), user_rotation: read('user_rotation') };
}

export function setDeviceOrientation(host, wanted) {
  verifyRotationHost(host);
  if (!['portrait', 'landscape'].includes(wanted)) throw new DeviceGuardError('Hướng NP05J không hợp lệ');
  const rotation = wanted === 'landscape' ? '1' : '0';
  host.shell('settings', 'put', 'system', 'accelerometer_rotation', '0');
  host.shell('settings', 'put', 'system', 'user_rotation', rotation);
  const actual = readRotation(host);
  if (actual.accelerometer_rotation !== '0' || actual.user_rotation !== rotation) {
    throw new DeviceGuardError('Không đặt được hướng NP05J ' + wanted);
  }
}

export async function withDeviceRotation(host, work, pause = delay) {
  verifyRotationHost(host);
  // Không ghi nếu thiếu một trong hai giá trị gốc vì allowlist không cho xóa khóa xoay.
  const original = Object.freeze(readRotation(host));
  const report = { original, after: null, restored: false };
  if (host.deviceReport) host.deviceReport.rotationSettings = report;
  let primary;
  try {
    return await work(original);
  } catch (e) {
    primary = e;
    throw e;
  } finally {
    const errors = [];
    // Khôi phục góc trước khi trả quyền điều khiển cho cảm biến, thử cả hai dù một lệnh lỗi.
    for (const key of ['user_rotation', 'accelerometer_rotation']) {
      try {
        verifyRotationHost(host);
        host.shell('settings', 'put', 'system', key, original[key]);
      } catch (e) { errors.push(clean(e)); }
    }
    try {
      await pause(800);
      verifyRotationHost(host);
      report.after = readRotation(host);
      if (Object.keys(original).some(key => report.after[key] !== original[key])) {
        errors.push('Đọc lại lệch ' + JSON.stringify(report.after));
      }
    } catch (e) { errors.push(clean(e)); }
    if (errors.length) {
      const msg = 'Không khôi phục được hướng NP05J gốc ' + JSON.stringify(original) + ' · ' + errors.join(' · ');
      throw new DeviceGuardError(msg + (primary ? ' · Lỗi khi chạy ca ' + clean(primary) : ''));
    }
    report.restored = true;
  }
}

export async function waitDeviceOrientation(a, wanted, timeoutMs, pause, log, name) {
  checkRun(a.run);
  if (a.autoRotate) setDeviceOrientation(a, wanted);
  const deadline = Date.now() + timeoutMs;
  let first = true;
  do {
    checkRun(a.run);
    const displays = a.shell('dumpsys', 'window', 'displays');
    const metrics = parseDisplayMetrics(displays, a.shell('wm', 'size'), a.shell('wm', 'density'));
    // Khi chỉ có kích thước vật lý, parseDisplayMetrics mặc định dọc. Chưa đủ bằng chứng máy đã xoay.
    const confirmed = metrics.rotation === null ? /\bcur=\d+x\d+\b/.test(displays)
      : metrics.rotation === (wanted === 'landscape' ? 1 : 0);
    if (metrics.orientation === wanted && (!a.autoRotate || confirmed)) {
      Object.assign(a.info, { width: metrics.width, height: metrics.height, dpi: metrics.physicalDensity });
      if (!first || a.autoRotate) await pause(800);
      return metrics;
    }
    if (first) {
      const label = wanted === 'landscape' ? 'NGANG (2400×1504)' : 'DỌC (1504×2400)';
      const action = a.autoRotate ? 'Chờ NP05J tự xoay' : 'Vui lòng xoay NP05J';
      log(`[${name}] ${action} sang màn hình ${label} (hạn ${Math.round(timeoutMs / 1000)} s)...`);
    }
    first = false;
    await pause(1500);
  } while (Date.now() < deadline);
  return null;
}

export function readDeviceFontScale(shell) {
  const raw = String(shell('settings', 'get', 'system', 'font_scale') ?? '').trim();
  if (raw !== 'null' && !/^\d+(?:\.\d+)?$/.test(raw)) {
    throw new DeviceGuardError('Không đọc được font_scale trên thiết bị thật');
  }
  return raw;
}

export async function setDeviceFontScale(host, targetValue, pause = delay) {
  if (typeof host.verifyDevice !== 'function') {
    throw new DeviceGuardError('Thiếu verifyDevice() trước khi đổi font_scale');
  }
  host.verifyDevice();
  const desired = String(targetValue).trim();
  if (desired === 'null') {
    host.shell('settings', 'delete', 'system', 'font_scale');
  } else {
    const num = Number(desired);
    if (!/^\d+(?:\.\d+)?$/.test(desired) || !Number.isFinite(num) || num < 0.5 || num > 2.0) {
      throw new DeviceGuardError('Giá trị font_scale ngoài giới hạn cho phép: ' + desired);
    }
    host.shell('settings', 'put', 'system', 'font_scale', desired);
  }
  await pause(1200);
  host.verifyDevice();
  const actual = readDeviceFontScale(host.shell);
  const ok = desired === 'null'
    ? actual === 'null'
    : (actual !== 'null' && Math.abs(Number(actual) - Number(desired)) < 0.001);
  if (!ok) {
    throw new DeviceGuardError(`font_scale sau ghi không khớp (mong đợi ${desired}, thực tế ${actual})`);
  }
  return actual;
}

export async function withDeviceFontScale(host, targetValue, work, pause = delay) {
  if (typeof host.verifyDevice !== 'function') {
    throw new DeviceGuardError('Thiếu verifyDevice() trước khi bọc font_scale');
  }
  host.verifyDevice();
  const before = readDeviceFontScale(host.shell);
  const targetNum = Number(targetValue);
  const beforeNum = before === 'null' ? 1.0 : Number(before);
  let changed = false;
  let primaryError = null;
  try {
    if (Math.abs(beforeNum - targetNum) >= 0.001) {
      changed = true;
      await setDeviceFontScale(host, targetNum.toFixed(1), pause);
    }
    return await work(before);
  } catch (e) {
    primaryError = e;
    throw e;
  } finally {
    if (changed) {
      try {
        await setDeviceFontScale(host, before, pause);
      } catch (restoreErr) {
        const msg = 'Không khôi phục được font_scale gốc (' + before + ') trên NP05J · ' + clean(restoreErr);
        if (!primaryError) throw new DeviceGuardError(msg);
        primaryError.restoreError = msg;
      }
    }
  }
}

export function verifyDeviceIdentity(serial, runGlobalAdb, runScopedAdb) {
  need(serial && /^[a-zA-Z0-9_-]+$/.test(serial) && !serial.startsWith('emulator-'),
    'Thiếu hoặc sai định dạng ASH_QA_DEVICE cho thiết bị thật');
  const hash = serialHash(serial);
  if (hash !== deviceSerialSha256) {
    throw new DeviceGuardError('Serial ASH_QA_DEVICE không khớp NP05J đã phê duyệt');
  }
  const devicesOut = String(runGlobalAdb(['devices', '-l']) ?? '');
  const lines = devicesOut.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(1);
  const matched = lines.filter(line => {
    const [id] = line.split(/\s+/);
    return id === serial;
  });
  if (matched.length !== 1) {
    throw new DeviceGuardError('Không tìm thấy đúng 1 thiết bị NP05J khớp serial trong adb devices -l');
  }
  const state = matched[0].split(/\s+/)[1];
  if (state !== 'device') {
    throw new DeviceGuardError('Trạng thái adb của NP05J không sẵn sàng: ' + state);
  }
  const reportedSerial = String(runScopedAdb(['get-serialno']) ?? '').trim();
  if (reportedSerial !== serial) {
    throw new DeviceGuardError('adb get-serialno không khớp thiết bị mục tiêu');
  }
  const model = String(runScopedAdb(['shell', 'getprop', 'ro.product.model']) ?? '').trim();
  if (model !== deviceProfile.model) {
    throw new DeviceGuardError('Sai model thiết bị thật (cần ' + deviceProfile.model + ', thực tế ' + model + ')');
  }
  const api = Number(String(runScopedAdb(['shell', 'getprop', 'ro.build.version.sdk']) ?? '').trim());
  if (api !== deviceProfile.api) {
    throw new DeviceGuardError('Sai Android SDK (cần ' + deviceProfile.api + ', thực tế ' + api + ')');
  }
  const abi = String(runScopedAdb(['shell', 'getprop', 'ro.product.cpu.abi']) ?? '').trim();
  if (abi !== deviceProfile.abi) {
    throw new DeviceGuardError('Sai ABI thiết bị thật (cần ' + deviceProfile.abi + ', thực tế ' + abi + ')');
  }
  const wmSize = String(runScopedAdb(['shell', 'wm', 'size']) ?? '');
  const wmDensity = String(runScopedAdb(['shell', 'wm', 'density']) ?? '');
  const displays = String(runScopedAdb(['shell', 'dumpsys', 'window', 'displays']) ?? '');
  const metrics = parseDisplayMetrics(displays, wmSize, wmDensity);
  if (metrics.physicalSize !== deviceProfile.physicalSize) {
    throw new DeviceGuardError('Sai kích thước vật lý NP05J (cần ' + deviceProfile.physicalSize + ', thực tế ' + metrics.physicalSize + ')');
  }
  if (metrics.physicalDensity !== deviceProfile.physicalDensity) {
    throw new DeviceGuardError('Sai mật độ vật lý NP05J (cần ' + deviceProfile.physicalDensity + ', thực tế ' + metrics.physicalDensity + ')');
  }
  return {
    serialHashPrefix: hash.slice(0, 12),
    model,
    api,
    abi,
    ...metrics,
  };
}
