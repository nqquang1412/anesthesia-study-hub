import { clean, Missing, need } from '../shared/common.mjs';
import { assertAvd, qaPkg } from './android-host.mjs';

export function verifyQaAvd(a) {
  need(!a.usb && a.name === qaPkg && a.ownsPort?.(), 'Chỉ dùng AVD w4qa do harness mở');
  assertAvd(a.adb);
}

function uid(a) {
  const value = a.shell('id','-u');
  need(value === '0' || value === '2000', 'Không xác định được UID adbd');
  return Number(value);
}

// Transport cũ có thể còn trả lời sau root/unroot. Đòi hai mẫu liên tiếp
// trên đúng AVD, kể cả khi adb báo "closed" và chưa rõ lệnh đã tới hay chưa.
async function reconnect(a, expected, pause, timeout = 10000) {
  let previous;
  for (let i = 0; i < 10; i++) {
    await pause(500);
    try {
      a.adb(['wait-for-device'], false, timeout);
      verifyQaAvd(a);
      const current = uid(a);
      if (previous === current && (expected === undefined || current === expected || i === 9)) return current;
      previous = current;
    } catch (e) {
      if (e instanceof Missing || i === 9) throw e;
      previous = undefined;
    }
  }
  throw new Error('UID adbd chưa ổn định');
}

async function changeUid(a, state, pause, action, expected) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    verifyQaAvd(a);
    state[action + 'Attempts'] = attempt;
    let reply;
    try { reply = state[action + 'Reply'] = clean(a.adb([action])); }
    catch (e) { reply = state[action + 'Error'] = clean(e); }
    const denied = /cannot run as root|denied|not allowed/i.test(reply);
    const current = await reconnect(a, denied ? undefined : expected, pause);
    if (current === expected || denied) return current;
    // Không gửi lại khi adbd đã đổi UID dù lệnh trước báo lỗi.
    if (attempt === 3) throw new Error(action + ' · UID adbd vẫn là ' + current + ' · ' + reply);
  }
}

export async function withAvdRoot(a, state, pause, run, before) {
  verifyQaAvd(a);
  Object.assign(state, { uidBefore:uid(a), rootRequested:false, unrooted:false });
  before?.(state.uidBefore);
  let primary;
  try {
    if (state.uidBefore !== 0) {
      state.rootRequested = true;
      state.uidDump = await changeUid(a, state, pause, 'root', 0);
    } else state.uidDump = state.uidBefore;
    verifyQaAvd(a);
    return await run();
  } catch (e) {
    primary = e;
    throw e;
  } finally {
    // Ngay cả khi mất kết nối giữa lệnh root và lần đọc UID đầu tiên.
    try {
      state.uidAfter = await reconnect(a, undefined, pause, 15000);
      if (state.rootRequested && state.uidAfter === 0) {
        state.uidAfter = await changeUid(a, state, pause, 'unroot', state.uidBefore);
        state.unrooted = state.uidAfter === state.uidBefore;
      }
      need(state.uidAfter === state.uidBefore, 'UID adbd chưa khôi phục');
    } catch (e) {
      throw new Error((primary ? clean(primary) + ' · ' : '') + 'Khôi phục adbd · ' + clean(e));
    }
  }
}
