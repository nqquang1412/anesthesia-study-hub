import { PNG } from 'pngjs';
import { clean, delay, Missing, need } from '../shared/common.mjs';
import { pkg } from './android-host.mjs';
import { verifyAvdTarget } from './android-display.mjs';
import { appPid, captureLog, markLog, readLog } from './android-exit.mjs';
import { find, logEntry } from '../shared/measure.mjs';

export async function withDka(a, setting, run) {
  need(!a.usb, 'DKA chỉ chạy trên AVD');
  setting.restored = false;
  const change = (op, ...args) => {
    verifyAvdTarget(a, 'always_finish_activities');
    return a.shell('settings', op, 'global', 'always_finish_activities', ...args);
  };
  const original = change('get');
  need(/^(?:null|-?\d+)$/.test(original), 'Không đọc được always_finish_activities');
  setting.original = original;
  try {
    change('put', '1');
    setting.enabled = change('get');
    need(setting.enabled === '1', 'Không bật được always_finish_activities');
    setting.amAlwaysFinish = /\bmAlwaysFinishActivities=true\b/.test(a.shell('dumpsys','activity','processes'));
    setting.homeMethod = 'FLAG_ACTIVITY_NEW_TASK | FLAG_ACTIVITY_NO_HISTORY';
    return await run();
  } finally {
    if (original === 'null') change('delete');
    else change('put', original);
    setting.after = change('get');
    if (setting.after !== original) throw new Error('Khôi phục always_finish_activities không khớp');
    setting.restored = true;
  }
}

const gcMethod = 'API 35 · dumpsys meminfo PID ×2 · ActivityThread.dumpMemInfo → Runtime.gc()';

const memory = { totalPssKiB: 'TOTAL PSS', javaHeapKiB: 'Java Heap', nativeHeapKiB: 'Native Heap', graphicsKiB: 'Graphics' };
const objects = { views: 'Views', webViews: 'WebViews', viewRootImpl: 'ViewRootImpl', appContexts: 'AppContexts', activities: 'Activities' };
const fields = { ...memory, ...objects };

export function parseMeminfo(text) {
  const hasRss = /Pss\(KB\)[ \t]+Rss\(KB\)/.test(text);
  return Object.fromEntries(Object.entries(fields).map(([key, label]) => {
    // Khi có hai cột phải thấy cả hai số, tránh đọc nhầm RSS nếu thiếu PSS.
    const rss = hasRss && key in memory && key !== 'totalPssKiB' ? String.raw`[ \t]+\d+` : '';
    const match = text.match(new RegExp(String.raw`\b${label}:[ \t]*(\d+)${rss}(?=\s|$)`));
    need(match && Number.isSafeInteger(Number(match[1])), 'Mẫu meminfo thiếu hoặc sai ' + label);
    return [key, Number(match[1])];
  }));
}

async function sample(a, pause) {
  const pid = appPid(a);
  // API 35 gọi GC trong app trước khi đếm. Đợi finalizer giữa hai lượt, không lưu heap.
  const dump = () => a.shell('dumpsys','meminfo',pid);
  need(/\bActivities:[ \t]*\d+\b/.test(dump()), 'Không xác nhận được GC trong app QA');
  await pause(500);
  const metrics = parseMeminfo(dump());
  // Đếm ngay trên host để bỏ header và phát hiện ps trả về rỗng.
  const rows = a.shell('ps','-T','-p',pid,'-o','PID,TID').split(/\r?\n/);
  const threads = rows.filter(line => line.trim().split(/\s+/)[0] === pid).length;
  need(threads && appPid(a) === pid, 'Thiếu mẫu luồng/Activity ổn định');
  return { pid, threads, ...metrics };
}

export function dkaSummary(trials, repeat, start, middle, end) {
  const samePid = end ? start.pid === middle?.pid && start.pid === end.pid && !trials.some(t => t.pidChanged) : null;
  const recreated = trials.filter(t => t.destroyed && t.activityRequested && t.reopenedPid).length;
  const trend = key => {
    const delta = samePid ? end[key] - start[key] : null;
    return { start: start[key], middle: middle?.[key] ?? null, end: end?.[key] ?? null,
      delta, perRound: samePid && recreated === trials.length && recreated ? delta / recreated : null,
      increased: samePid ? delta > 0 : null, samePid };
  };
  const passed = mode => trials.filter(t => t.mode === mode && t.status === 'PASS').length;
  const count = key => trials.reduce((n,t) => n + (t.logcat?.[key] ?? 0), 0);
  return {
    repeat, recreated, homePassed: passed('home'), backPassed: passed('back'),
    missingControl: trials.filter(t => t.missingControl).length,
    gcMethod, samples: { start, middle: middle ?? null, end: end ?? null },
    failedRounds: trials.filter(t => t.status === 'PRODUCT_BUG_REPRODUCED').map(t => t.mode + '-' + t.round),
    notTestedRounds: trials.filter(t => t.status === 'NOT_TESTED').map(t => t.mode + '-' + t.round),
    pidChanged: trials.filter(t => t.pidChanged).length, blank: trials.filter(t => t.blank).length,
    FORTIFY: count('FORTIFY'), fatal: count('fatal'), died: count('died'), ANR: count('ANR'),
    threads: trend('threads'), ...Object.fromEntries(Object.keys(fields).map(key => [key, trend(key)])),
  };
}

export function dkaTrendRows(dka) {
  const signed = n => (n > 0 ? '+' : '') + n;
  const rows = [`| ↳ Sau GC | Đầu → mốc Home ${Math.ceil(dka.repeat / 2)} → cuối | ${dka.gcMethod} · xác nhận tái tạo ${dka.recreated}/${dka.repeat + 2} vòng |`];
  for (const [key, label] of Object.entries({ threads: 'Luồng', ...fields })) {
    const m = dka[key];
    const values = [m.start, m.middle, m.end].map(v => v ?? 'chưa đo').join(' → ');
    const change = !m.samePid ? 'không đủ mẫu cùng PID' : m.perRound == null
      ? `${signed(m.delta)} · thiếu vòng tái tạo` : `${signed(m.delta)} · ${signed(m.perRound.toFixed(3))}/vòng`;
    rows.push(`| ↳ ${label}${key in memory ? ' (KiB)' : ''} | ${values} | ${change} |`);
  }
  return rows;
}

// Bỏ thanh trạng thái và điều hướng. Cây accessibility có thể còn nội dung khi khung hình đã trắng.
function hasContent(frame) {
  const { width, height, data } = PNG.sync.read(frame);
  let min = 255, max = 0;
  for (let y = Math.floor(height * .12); y < height * .86; y += 6) {
    for (let x = 0; x < width; x += 6) {
      const i = (y * width + x) * 4;
      const v = (data[i] + data[i+1] + data[i+2]) / 3;
      min = Math.min(min, v);
      max = Math.max(max, v);
      if (max - min >= 32) return true;
    }
  }
  return false;
}

async function webView(a, c, key, t, phase, pause) {
  let control, nodes, treeError;
  try {
    for (let i = 0; i < 3; i++) {
      nodes = await a.dump();
      control = nodes.some(n => n.visible && n.cls === 'WebView') &&
        find(nodes, /^(Thư viện( PDF)?|Hôm nay|Tổng quan|Cài đặt)$/, 'Button');
      if (control) break;
      if (i < 2) await pause(700);
    }
  } catch (e) {
    if (!(e instanceof Missing) || !/Không đủ node của gói QA|WebView chưa có nội dung/.test(e.message)) throw e;
    treeError = clean(e);
  }
  const frame = a.png();
  const rendered = hasContent(frame);
  t[phase] = { control: control?.label ?? null, rendered, treeError };
  if (phase === 'reopened' || !control || !rendered) t[phase].image = c.shot(key + '-' + phase, frame);
  t.blank = !rendered;
  if (!control) t.missingControl = phase;
  await a.observeWebView?.({ key, phase, frame, nodes, trial: t });
  need(rendered, 'Ảnh WebView thiếu tương phản · ' + phase);
  need(control, 'Thiếu nút điều hướng trong cây UI · ' + phase);
}

function afterMark(log, mark, pid, match) {
  let started = false;
  for (const line of log.split(/\r?\n/)) {
    const entry = logEntry(line);
    if (!entry) continue;
    if (entry.tag === mark.tag && entry.message === mark.marker) started = true;
    else if (started && entry.sender === pid && match(entry)) return true;
  }
  return false;
}

const destroyed = e => e.tag === 'wm_on_destroy_called' && e.message.split(',')[1] === pkg + '.MainActivity';
const prevented = e => e.tag === 'RustStdoutStderr' && /ExitRequested:\s*đã chặn thoát/.test(e.message);
const requested = e => e.tag === 'RustStdoutStderr' && /ActivityRequested:\s*\S+/.test(e.message);
const unmet = 'Điều kiện test chưa đạt · thiếu wm_on_destroy_called trước mở lại';

async function cycle(a, c, key, t, pause, repeat) {
  const home = t.mode === 'home';
  const mark = markLog(a, 'ASH_QA_DKA');
  let action, reopen;
  try {
    if (!a.active()) await a.start({ noHistory: home });
    await webView(a,c,key,t,'before',pause);
    t.pid = appPid(a);
    action = markLog(a, 'ASH_QA_MARK');
    if (home) a.shell('input','keyevent','3');
    else a.back();
    // Chỉ nhận sự kiện xảy ra trước lần am start tiếp theo.
    for (let i = 0; i < 10; i++) {
      await pause(500);
      const log = readLog(a, action, t.pid);
      t.destroyed = afterMark(log, action, t.pid, destroyed);
      t.exitPrevented = afterMark(log, action, t.pid, prevented);
      if ((home ? t.destroyed : t.exitPrevented) && !a.active()) break;
    }
    t.exited = !a.active();
    reopen = markLog(a, 'ASH_QA_DKA_REOPEN');
    await a.start({ noHistory: home && t.round < repeat });
    t.reopenedPid = appPid(a);
    await webView(a,c,key,t,'reopened',pause);
    // Mount lại LibraryView để library_list_books phải trả sách từ kho QA.
    await a.tap(/^(Hôm nay|Tổng quan)$/);
    await a.library();
    t.ipc = 'library_list_books';
    await a.tap(/^(Hôm nay|Tổng quan)$/);
    t.finalPid = appPid(a);
  } finally {
    if (!a.stopped?.()) {
      const log = captureLog(a,c,key,t,mark,t.pid,t.reopenedPid,[action,reopen]);
      const entries = log.split(/\r?\n/).map(logEntry);
      t.markers = [action,reopen].every(m => m && entries.some(e => e?.tag === m.tag && e.message === m.marker));
      t.pidChanged = !!t.pid && [t.previousPid,t.reopenedPid,t.finalPid].some(p => p && p !== t.pid);
      t.activityRequested = !!reopen && afterMark(log, reopen, t.pid, requested);
    }
  }
  need(t.markers, 'Thiếu mốc thao tác hoặc mở lại DKA');
  need(t.exited, 'App vẫn ở foreground');
  if (home) {
    need(t.destroyed, unmet);
    need(t.activityRequested, 'Thiếu ActivityRequested sau mở lại');
  } else need(t.exitPrevented, 'Thiếu ExitRequested đã chặn thoát');
  need(!t.pidChanged, 'PID đã đổi');
  const { FORTIFY, fatal, died, ANR } = t.logcat;
  need(!(FORTIFY || fatal || died || ANR), 'Logcat có lỗi tiến trình QA');
}

async function prepareDka(a, setting) {
  // singleTask đang chạy sau seed chỉ nhận onNewIntent. Đóng nó trước khi
  // tạo Activity có NO_HISTORY. Không tính Back chuẩn bị vào các vòng đo.
  if (!a.active()) await a.start();
  setting.preparationPid = appPid(a);
  const preparation = markLog(a, 'ASH_QA_DKA_PREP');
  await a.exit();
  setting.preparationDestroyed = afterMark(readLog(a,preparation,setting.preparationPid), preparation, setting.preparationPid, destroyed);
  need(setting.preparationDestroyed, 'Điều kiện test chưa đạt · Activity chuẩn bị chưa bị hủy');
  await a.start({ noHistory: true });
  need(appPid(a) === setting.preparationPid, 'Đổi PID khi chuẩn bị NO_HISTORY');
}

// HEAP chỉ lấy mẫu sau đúng N vòng Home hợp lệ, không thêm hai Back đối chứng.
export async function recreateForHeap(a, c, repeat, pause = delay) {
  const setting = c.result.setting = {};
  return withDka(a, setting, async () => {
    await prepareDka(a, setting);
    for (let round = 1; round <= repeat; round++) {
      const key = 'home-' + round;
      const trial = { mode: 'home', round, previousPid: setting.preparationPid, blank: false };
      try {
        await cycle(a,c,key,trial,pause,repeat);
      } finally {
        c.step(key,trial);
      }
    }
    const end = await sample(a,pause);
    need(end.pid === setting.preparationPid, 'Đổi PID khi lấy mẫu HEAP');
    c.step('GC', { gcMethod, ...end });
    return end.pid;
  });
}

export async function runDka(a, c, repeat = 20, pause = delay) {
  const trials = [];
  const setting = c.result.setting = {};
  return withDka(a, setting, async () => {
    await prepareDka(a, setting);
    const start = await sample(a,pause);
    const checkpoint = async errorKey => {
      try { return await sample(a,pause); }
      catch (e) {
        // Không để PID đã mất che lỗi sản phẩm đã ghi nhận ở vòng trước.
        if (!(e instanceof Missing) || !c.result.dka.failedRounds.length) throw e;
        c.result[errorKey] = clean(e);
      }
    };
    let middle;
    let previousPid = start.pid;
    for (const [mode, total] of [['home',repeat], ['back',2]]) {
      for (let round = 1; round <= total; round++) {
        const key = mode + '-' + round;
        const trial = { mode, round, previousPid, blank: false };
        try {
          await cycle(a,c,key,trial,pause,repeat);
          trial.status = 'PASS';
        } catch (e) {
          const missingDestroy = mode === 'home' && trial.destroyed === false;
          const { FORTIFY, fatal, died, ANR } = trial.logcat ?? {};
          const processFailure = trial.pidChanged || FORTIFY || fatal || died || ANR;
          const blankAfterReopen = trial.markers && trial.exited && trial.reopened?.rendered === false;
          trial.reason = missingDestroy && !processFailure && e instanceof Missing ? unmet : clean(e);
          trial.status = !(e instanceof Missing) ? 'HARNESS_ERROR'
            : processFailure || blankAfterReopen ? 'PRODUCT_BUG_REPRODUCED' : 'NOT_TESTED';
          if (!(e instanceof Missing)) throw e;
        } finally {
          previousPid = trial.finalPid ?? trial.reopenedPid;
          trials.push(trial);
          c.result.dka = dkaSummary(trials,repeat,start,middle);
          c.step(key,trial);
        }
        if (mode === 'home' && round === Math.ceil(repeat / 2)) {
          middle = await checkpoint('middleSampleError');
          c.result.dka = dkaSummary(trials,repeat,start,middle);
        }
      }
    }
    const end = await checkpoint('sampleError');
    c.result.dka = dkaSummary(trials,repeat,start,middle,end);
    if (c.result.dka.failedRounds.length) return true;
    const incomplete = trials.find(t => t.status === 'NOT_TESTED');
    need(!incomplete, incomplete?.reason);
    return false;
  });
}
