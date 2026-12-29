import fs from 'node:fs';
import path from 'node:path';
import { clean, command, delay, Missing, need, plain } from '../shared/common.mjs';
import { verifyQaAvd as verify, withAvdRoot } from './android-adbd.mjs';
import { appPid } from './android-exit.mjs';
import { ForegroundError } from './android-foreground.mjs';
import { recreateForHeap } from './android-dka.mjs';
import { writeRoots } from './hprof-roots.mjs';

const remote = '/data/local/tmp/ash.hprof';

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
  const heap = c.result.heap = { pid };
  return withAvdRoot(a, heap, pause, async () => {
    heap.direct = heap.uidDump !== 0;
    need(appPid(a) === pid, 'Đổi PID trước dumpheap');
    // Không ghi đè hoặc xóa tệp đã tồn tại, kể cả liên kết hỏng.
    need(a.shell('if [ -e ' + remote + ' ] || [ -L ' + remote + ' ]; then echo busy; else echo free; fi') === 'free',
      'Đã có ash.hprof trên AVD');
    try {
      await dumpHeap(a,heap,pid,raw,pause);
    } finally {
      verify(a);
      try { a.shell('rm','-f',remote); }
      catch (e) { throw new Error('Không dọn được ash.hprof · ' + clean(e)); }
      heap.tempRemoved = true;
    }
  }, uid => c.step('UID trước HEAP', { uid }));
}

async function dumpHeap(a,heap,pid,raw,pause) {
  try {
    let stderr = '';
    const reply = a.adb(['shell','am','dumpheap',pid,remote], false, 120000, line => { stderr = line; });
    const failure = (reply + '\n' + stderr).split(/\r?\n/).find(line =>
      /error|exception|denied|not debuggable|failed|unknown process|no process/i.test(line));
    if (failure) throw new Error(clean(failure));
    heap.rawBytes = await stableSize(a, pause);
  } catch (e) {
    if (e instanceof ForegroundError) throw e;
    throw new Missing((heap.direct ? 'Không có root · am dumpheap trực tiếp thất bại' : 'am dumpheap thất bại') +
      ' · ' + clean(e));
  }
  verify(a);
  need(appPid(a) === pid, 'Đổi PID trong khi dumpheap');
  a.adb(['pull',remote,raw], false, 180000);
  need(fs.statSync(raw).size === heap.rawBytes, 'Kích thước adb pull không khớp');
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
