import { pkg, qaPkg } from './android-host.mjs';

export class ForegroundError extends Error {}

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
  return { user: match[1], component: component(match[2]) };
}

export function guarded(host) {
  const { name } = host;
  const main = name + '/' + pkg + '.MainActivity';
  let failure;
  const stop = () => {
    failure ??= new ForegroundError('Không xác minh được package, Activity và focus QA. Dừng thao tác.');
    throw failure;
  };
  const resumed = () => readComponent(host.shell('dumpsys','activity','activities'), 'topResumedActivity');
  const top = () => {
    if (failure) throw failure;
    try { return resumed().component; } catch { stop(); }
  };
  const assertForeground = () => {
    if (failure) throw failure;
    try {
      if (name !== qaPkg && (host.usb || name !== pkg)) stop();
      const current = resumed();
      const windows = host.shell('dumpsys','window');
      const focus = readComponent(windows, 'mCurrentFocus');
      if (current.component !== main || focus.component !== main || current.user !== focus.user) stop();
      if (/^\s*mFocusedApp=/m.test(windows)) {
        const app = readComponent(windows, 'mFocusedApp');
        if (app.component !== main || app.user !== current.user) stop();
      }
    } catch { stop(); }
  };
  // Tất cả đường gọi shell, exec-out, kể cả retry dump và AX --windows,
  // đều qua đây. Sau lỗi vẫn cho phép dọn XML, JAR và khôi phục settings.
  const adb = (args, ...rest) => {
    const [, cmd, op] = args;
    const helper = args[2] === 'app_process';
    const capture = cmd === 'screencap' || (cmd === 'cat' && /^\/sdcard\/ash_(ui|ax)_/.test(op));
    if (cmd === 'input' || cmd === 'keyevent' || capture || helper ||
        (cmd === 'uiautomator' && op === 'dump') || (cmd === 'am' && op === 'dumpheap')) assertForeground();
    try {
      const out = host.adb(args, ...rest);
      if (helper && out?.includes('ASH_FOREGROUND_ERROR')) stop();
      if (cmd === 'screencap') assertForeground();
      return out;
    } catch (e) {
      if (helper && /ASH_FOREGROUND_ERROR/.test(e.message)) stop();
      throw e;
    }
  };
  const shell = (...args) => adb(['shell', ...args]);
  return { adb, shell, top, active: () => top() === main, assertForeground, stopped: () => !!failure };
}
