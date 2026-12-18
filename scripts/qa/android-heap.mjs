import fs from 'node:fs';
import path from 'node:path';
import { clean, command, delay, Missing, need, plain } from './common.mjs';
import { assertAvd, qaPkg } from './android-host.mjs';
import { appPid } from './android-exit.mjs';
import { recreateForHeap } from './android-dka.mjs';
import { writeRoots } from './hprof-roots.mjs';

const remote = '/data/local/tmp/ash.hprof';

function verify(a) {
  need(!a.usb && a.name === qaPkg && a.ownsPort?.(), 'HEAP chỉ dùng AVD w4qa do harness mở');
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
      verify(a);
      const current = uid(a);
      if (current === expected || i === 9) return current;
    } catch (e) {
      if (e instanceof Missing || i === 9) throw e;
    }
  }
}

async function stableSize(a, pause) {
  let last = 0, stable = 0;
  for (let i = 0; i < 120; i++) {
    await pause(1000);
    const size = Number(a.shell('if [ -f ' + remote + ' ]; then stat -c %s ' + remote + '; else echo 0; fi'));
    need(Number.isSafeInteger(size) && size >= 0, 'Sai kích thước heap trên AVD');
    stable = size > 0 && size === last ? stable + 1 : 0;
    if (stable === 2) return size;
    last = size;
  }
  throw new Missing('Không thấy heap ổn định sau 120 lần kiểm tra');
}

export async function pullHeap(a, c, pid, raw, pause = delay) {
  verify(a);
  const heap = c.result.heap = { pid, uidBefore: uid(a), rootRequested: false, unrooted: false };
  c.step('UID trước HEAP', { uid: heap.uidBefore });
  let attempted = false, primary;
  const cleanup = [];
  try {
    if (heap.uidBefore !== 0) {
      verify(a);
      heap.rootRequested = true;
      try { heap.rootReply = clean(a.adb(['root'])); }
      catch (e) { heap.rootError = clean(e); }
      heap.uidDump = await reconnect(a, 0, pause);
    } else heap.uidDump = heap.uidBefore;
    heap.direct = heap.uidDump !== 0;
    verify(a);
    need(a.active() && appPid(a) === pid, 'Mất foreground hoặc đổi PID trước dumpheap');
    // Không ghi đè hoặc xóa tệp đã tồn tại, kể cả liên kết hỏng.
    need(a.shell('if [ -e ' + remote + ' ] || [ -L ' + remote + ' ]; then echo busy; else echo free; fi') === 'free',
      'Đã có ash.hprof trên AVD');
    attempted = true;
    try {
      let stderr = '';
      const reply = a.adb(['shell','am','dumpheap',pid,remote], false, 120000, line => { stderr = line; });
      const failure = (reply + '\n' + stderr).split(/\r?\n/).find(line =>
        /error|exception|denied|not debuggable|failed|unknown process|no process/i.test(line));
      if (failure) throw new Error(clean(failure));
      heap.rawBytes = await stableSize(a, pause);
    } catch (e) {
      throw new Missing((heap.direct ? 'Không có root · am dumpheap trực tiếp thất bại' : 'am dumpheap thất bại') +
        ' · ' + clean(e));
    }
    verify(a);
    need(appPid(a) === pid, 'Đổi PID trong khi dumpheap');
    a.adb(['pull',remote,raw], false, 180000);
    need(fs.statSync(raw).size === heap.rawBytes, 'Kích thước adb pull không khớp');
  } catch (e) {
    primary = e;
  } finally {
    if (attempted) {
      try {
        verify(a);
        a.shell('rm','-f',remote);
        heap.tempRemoved = true;
      } catch (e) { cleanup.push('Không dọn được ash.hprof · ' + clean(e)); }
    }
    // Ngay cả khi mất kết nối giữa lệnh root và lần đọc UID đầu tiên.
    try {
      if (heap.rootRequested && heap.uidDump === undefined) a.adb(['wait-for-device'], false, 15000);
      verify(a);
      heap.uidAfter = uid(a);
      if (heap.rootRequested && heap.uidAfter === 0) {
        a.adb(['unroot']);
        heap.uidAfter = await reconnect(a, heap.uidBefore, pause);
        heap.unrooted = heap.uidAfter === heap.uidBefore;
      }
      need(heap.uidAfter === heap.uidBefore, 'UID adbd chưa khôi phục');
    } catch (e) { cleanup.push('Khôi phục adbd · ' + clean(e)); }
  }
  if (cleanup.length) throw new Error([...(primary ? [clean(primary)] : []), ...cleanup].join(' · '));
  if (primary) throw primary;
}

export async function runHeap(a, c, repeat = 5) {
  verify(a);
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA,'Android','Sdk');
  const converter = path.join(sdk,'platform-tools','hprof-conv.exe');
  need(fs.existsSync(converter), 'Thiếu hprof-conv.exe trong platform-tools');
  const raw = plain(path.join(c.folder,'ash.android.hprof'));
  const standard = plain(path.join(c.folder,'ash.hprof'));
  const pid = await recreateForHeap(a,c,repeat);
  await pullHeap(a,c,pid,raw);
  c.step('Đã kéo heap và khôi phục adbd');
  command(converter, [raw,standard], { timeout: 180000 });
  c.result.heap.standardBytes = fs.statSync(standard).size;
  const report = writeRoots(standard,raw);
  c.result.heap.counts = report.counts;
  c.step('hprof-roots.json · hprof-roots.md', report.counts);
  need(report.current.activity && report.current.webView, 'Không xác định đủ cặp Activity/WebView hiện hành · xem hprof-roots.md');
  return false;
}
