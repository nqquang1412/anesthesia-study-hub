import { pkg, qaPkg } from './android-host.mjs';
import { checkRun } from '../shared/common.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';

// Sau tín hiệu dừng, chỉ cho luồng trả theme tiếp tục đi qua các chốt foreground của AVD.
const restoringTheme = new AsyncLocalStorage();
export const restoreAvdTheme = (run, work) => restoringTheme.run(run, work);

export class ForegroundError extends Error {}

export const safPickerPackages = new Set([
  'com.google.android.documentsui',
  'com.android.documentsui',
]);

// Chuẩn hóa tên rút gọn Android. Với w4qa, .MainActivity của chính w4qa
// khác app.anesthesiastudyhub.rs.MainActivity trong manifest.
function component(value) {
  const [owner, activity] = value.split('/');
  return owner + '/' + (activity.startsWith('.') ? owner : '') + activity;
}

function readComponent(text, field) {
  const rows = text.split(/\r?\n/).filter(line => line.trimStart().startsWith(field + '='));
  const match = rows.length === 1 && rows[0].match(/\bu(\d+)\s+([\w.]+\/[\w.$]+)(?=[\s}])/);
  if (!match) throw new ForegroundError('Không xác minh được ' + field);
  return { user: match[1], component: component(match[2]), task: rows[0].match(/\bt(\d+)\b/)?.[1] };
}

// Chỉ dùng frame của chính Window có focus. Display và task cha có thể vẫn
// fullscreen khi cửa sổ con bị thu nhỏ hoặc một task PiP đang phủ lên trên.
function fullscreen(windows, task, info) {
  const size = [...windows.matchAll(/\bcur=(\d+)x(\d+)\b/g)];
  if (!task || size.length !== 1 || !info?.width || !info.height ||
      Number(size[0][1]) !== info.width || Number(size[0][2]) !== info.height) return false;
  const focus = windows.match(/^\s*mCurrentFocus=(Window\{[^}\r\n]+\})\s*$/m)?.[1];
  if (!focus) return false;
  let taskVisible = false, frames = 0, focused = false, display = false;
  for (const line of windows.split(/\r?\n/)) {
    if (/\brootPinnedTask=|\bm?(?:inMultiWindowMode|inPictureInPictureMode|isInPipMode)=true\b/i.test(line)) return false;
    if (/\bTask\{/.test(line) && /\bvisible(?:Requested)?=true\b/.test(line)) {
      if (!/\bmode=fullscreen\b/.test(line) || line.match(/#(\d+)\b/)?.[1] !== task) return false;
      if (/\bvisible=true\b/.test(line)) taskVisible = true;
    }
    const header = line.match(/^\s*Window #\d+ (Window\{[^}]+\}):/);
    if (header) focused = header[1] === focus;
    if (!focused) continue;
    if (/\bm?windowingMode=(?:multi-window|split-screen|pinned|freeform|pip|[2-6])\b/i.test(line)) return false;
    if (/^\s*mDisplayId=/.test(line)) {
      if (!/^\s*mDisplayId=0\b/.test(line)) return false;
      display = true;
    }
    const frame = line.match(/^\s*Frames:.*\sframe=(\S+)/);
    if (frame) {
      if (frame[1] !== '[0,0][' + info.width + ',' + info.height + ']') return false;
      frames++;
    }
  }
  return taskVisible && display && frames === 1;
}

export function guarded(host) {
  const { name } = host;
  const main = name + '/' + pkg + '.MainActivity';
  let failure;
  let safActive = false;
  let pbackActive = false;
  const stop = () => {
    failure ??= new ForegroundError('Không xác minh được Activity và cửa sổ QA toàn màn hình. Dừng thao tác.');
    throw failure;
  };
  const resumed = () => readComponent(host.shell('dumpsys','activity','activities'), 'topResumedActivity');
  const top = () => {
    if (failure) throw failure;
    try { return resumed().component; } catch { stop(); }
  };
  const allowedComponent = comp => {
    if (comp === main) return true;
    if (!safActive || !host.usb) return false;
    const owner = comp.split('/')[0];
    return safPickerPackages.has(owner);
  };
  const assertForeground = () => {
    if (failure) throw failure;
    try {
      if (name !== qaPkg && (host.usb || name !== pkg)) stop();
      const current = resumed();
      const windows = host.shell('dumpsys','window','-a');
      const focus = readComponent(windows, 'mCurrentFocus');
      const okSame = current.component === focus.component && allowedComponent(current.component);
      if (!okSame || current.user !== focus.user) stop();
      const app = readComponent(windows, 'mFocusedApp');
      if (app.component !== current.component || app.user !== current.user || app.task !== current.task) stop();
      if (!pbackActive && !fullscreen(windows, current.task, host.info)) stop();
    } catch { stop(); }
  };
  async function withSafPicker(fn) {
    if (!host.usb || name !== qaPkg) throw new ForegroundError('Chỉ cho phép ngoại lệ DocumentsUI trên thiết bị thật gói .w4qa');
    if (failure) throw failure;
    safActive = true;
    try { return await fn(); }
    finally { safActive = false; }
  }
  async function withPredictiveBackGesture(fn) {
    if (!host.usb || name !== qaPkg) throw new ForegroundError('Chỉ cho phép cử chỉ predictive Back trên thiết bị thật gói .w4qa');
    if (failure) throw failure;
    assertForeground();
    pbackActive = true;
    try { return await fn(); }
    finally { pbackActive = false; }
  }
  // Tất cả đường gọi shell, exec-out, kể cả retry dump và AX --windows,
  // đều qua đây. Sau lỗi vẫn cho phép dọn XML, JAR và khôi phục settings.
  const adb = (args, ...rest) => {
    const [, cmd, op, sub] = args;
    const helper = args[2] === 'app_process';
    const restoring = !host.usb && name === qaPkg && host.run && restoringTheme.getStore() === host.run &&
      (cmd === 'input' || cmd === 'uiautomator' || cmd === 'screencap');
    if (!restoring && (helper || cmd === 'input' || cmd === 'uiautomator' || cmd === 'screencap' ||
        (cmd === 'am' && ['start','force-stop'].includes(op)))) checkRun(host.run);
    const capture = cmd === 'screencap' || (cmd === 'cat' && /^\/sdcard\/ash_(ui|ax)_/.test(op));
    const displaysRead = cmd === 'dumpsys' && op === 'window' && sub === 'displays';
    if (cmd === 'input' || cmd === 'keyevent' || capture || helper || cmd === 'debuggerd' ||
        (!displaysRead && cmd === 'dumpsys' && ['window','input_method'].includes(op)) ||
        (cmd === 'uiautomator' && op === 'dump') || (cmd === 'am' && op === 'dumpheap')) assertForeground();
    try {
      const out = host.adb(args, ...rest);
      if (helper && out?.includes('ASH_FOREGROUND_ERROR')) stop();
      if (capture) assertForeground();
      return out;
    } catch (e) {
      if (helper && /ASH_FOREGROUND_ERROR/.test(e.message)) stop();
      throw e;
    }
  };
  const shell = (...args) => adb(['shell', ...args]);
  return { adb, shell, top, active: () => top() === main, assertForeground, withSafPicker, withPredictiveBackGesture, isSafPickerActive: () => safActive, stopped: () => !!failure };
}
