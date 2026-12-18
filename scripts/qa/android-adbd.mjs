import { clean, Missing, need } from './common.mjs';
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

// adbd có thể vừa nhận lệnh nhưng chưa ngắt transport cũ.
async function reconnect(a, expected, pause) {
  for (let i = 0; i < 10; i++) {
    await pause(500);
    try {
      a.adb(['wait-for-device'], false, 10000);
      verifyQaAvd(a);
      const current = uid(a);
      if (current === expected || i === 9) return current;
    } catch (e) {
      if (e instanceof Missing || i === 9) throw e;
    }
  }
}

export async function withAvdRoot(a, state, pause, run, before) {
  verifyQaAvd(a);
  Object.assign(state, { uidBefore:uid(a), rootRequested:false, unrooted:false });
  before?.(state.uidBefore);
  let primary;
  try {
    if (state.uidBefore !== 0) {
      verifyQaAvd(a);
      state.rootRequested = true;
      try { state.rootReply = clean(a.adb(['root'])); }
      catch (e) { state.rootError = clean(e); }
      state.uidDump = await reconnect(a, 0, pause);
    } else state.uidDump = state.uidBefore;
    verifyQaAvd(a);
    return await run();
  } catch (e) {
    primary = e;
    throw e;
  } finally {
    // Ngay cả khi mất kết nối giữa lệnh root và lần đọc UID đầu tiên.
    try {
      if (state.rootRequested && state.uidDump === undefined) a.adb(['wait-for-device'], false, 15000);
      verifyQaAvd(a);
      state.uidAfter = uid(a);
      if (state.rootRequested && state.uidAfter === 0) {
        a.adb(['unroot']);
        state.uidAfter = await reconnect(a, state.uidBefore, pause);
        state.unrooted = state.uidAfter === state.uidBefore;
      }
      need(state.uidAfter === state.uidBefore, 'UID adbd chưa khôi phục');
    } catch (e) {
      throw new Error((primary ? clean(primary) + ' · ' : '') + 'Khôi phục adbd · ' + clean(e));
    }
  }
}
