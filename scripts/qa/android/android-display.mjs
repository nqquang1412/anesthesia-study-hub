import { clean, delay, need } from '../shared/common.mjs';

export const avd = 'ash_audit_v030';
export function assertAvd(adb) {
  need(adb(['emu','avd','name']).split(/\r?\n/)[0].trim() === avd, 'Sai tên AVD');
  need(adb(['shell','getprop','ro.build.version.sdk']) === '35', 'Sai API AVD');
}

// screen() và host dùng chung info. Khóa cả hai phạm vi finally sau lần sai đích đầu tiên.
const lost = new WeakMap();
export function verifyAvdTarget(host, operation = 'màn hình AVD') {
  const key = host.info ?? host;
  if (lost.has(key)) throw lost.get(key);
  try {
    need(!host.usb && host.ownsPort?.(), 'Sai PID giữ cổng 5560');
    assertAvd(host.adb);
  } catch (e) {
    const error = new Error('Dừng thay đổi và khôi phục ' + operation + '. Claude cần kiểm tra thủ công · ' + clean(e));
    lost.set(key, error);
    throw error;
  }
}

export function writeDisplay(host, ...args) {
  verifyAvdTarget(host);
  host.shell(...args);
}

function wm(shell, key) {
  const lines = shell('wm',key).trim().split(/\r?\n/);
  const pattern = key === 'size' ? /^[1-9]\d*x[1-9]\d*$/ : /^[1-9]\d*$/;
  const read = (line, prefix) => {
    const value = line.slice(prefix.length);
    return need(line.startsWith(prefix) && pattern.test(value) && value, 'Sai wm ' + key);
  };
  need(lines.length <= 2, 'Không rõ override ' + key);
  const physical = read(lines[0], 'Physical ' + key + ': ');
  const override = lines.length === 2 ? read(lines[1], 'Override ' + key + ': ') : null;
  return { physical, override };
}

export function displayState(shell) {
  const font = shell('settings','get','system','font_scale').trim();
  need(font === 'null' || /^\d+(?:\.\d+)?$/.test(font), 'Không rõ font_scale');
  return { size: wm(shell,'size'), density: wm(shell,'density'), font };
}

// Lưu override riêng, kể cả khi nó bằng giá trị vật lý. Không có khóa khác với 1.0.
export async function withDisplay(host, work, pause = delay) {
  const { shell, info } = host;
  verifyAvdTarget(host);
  const before = displayState(shell);
  const original = { ...info };
  try {
    return await work(before);
  } finally {
    const errors = [];
    for (const args of [
      ['wm','size',before.size.override ?? 'reset'],
      ['wm','density',before.density.override ?? 'reset'],
      before.font === 'null' ? ['settings','delete','system','font_scale']
        : ['settings','put','system','font_scale',before.font],
    ]) {
      verifyAvdTarget(host);
      try { shell(...args); } catch (e) { errors.push(clean(e)); }
    }
    await pause(1800);
    verifyAvdTarget(host);
    try {
      need(JSON.stringify(displayState(shell)) === JSON.stringify(before), 'Sai trạng thái sau khi khôi phục');
    } catch (e) { errors.push(clean(e)); }
    if (errors.length) throw new Error('Không khôi phục được màn hình AVD · ' + errors.join(' · '));
    Object.assign(info, original);
  }
}

export async function setDisplay(a, profile, pause = delay) {
  a.assertForeground();
  const { width, height, densityDpi, fontScale } = profile;
  const size = width + 'x' + height;
  writeDisplay(a,'wm','size',size);
  writeDisplay(a,'wm','density',String(densityDpi));
  writeDisplay(a,'settings','put','system','font_scale',fontScale.toFixed(1));
  await pause(2200);
  verifyAvdTarget(a);
  const actual = displayState(a.shell);
  need((actual.size.override ?? actual.size.physical) === size &&
    Number(actual.density.override ?? actual.density.physical) === densityDpi &&
    Number(actual.font) === fontScale, 'AVD chưa áp dụng kích thước, mật độ hoặc font');
  Object.assign(a.info, { width, height, dpi:densityDpi, fontScale });
  a.assertForeground();
  return actual;
}
