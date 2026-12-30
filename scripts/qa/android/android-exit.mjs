import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { need, Missing, command, plain, delay, clean, hasSecret } from '../shared/common.mjs';
import { logEntry, logSummary, scopedLog } from '../shared/measure.mjs';
import { evidenceMessage, exitRecord, nativeFrame, stackRows, threadRows } from './android-evidence.mjs';
import { DeviceGuardError, qaPkg } from './android-host.mjs';

export function appPid(a) {
  try { return need(a.shell('pidof', a.name).match(/^\d+$/)?.[0], 'Thiếu PID QA'); }
  catch (e) {
    if (e.status === 1 && e.empty) throw new Missing('Không còn PID QA');
    throw e;
  }
}

export function redactLog(value) {
  let continuation = false;
  let text = value.toString().replace(/[^\r\n]+/g, line => {
    if (!continuation && !hasSecret(line)) return line;
    // Giá trị có thể bắt đầu ở dòng kế tiếp hoặc là cả một object nhiều dòng.
    if (/[:=]\s*[\[{]?\s*$/.test(line)) continuation = true;
    return '[REDACTED]';
  });
  for (const id of [process.env.ASH_QA_DEVICE, process.env.ANDROID_SERIAL]) {
    if (id) text = text.replaceAll(id, '<serial>');
  }
  return text.replace(/emulator-\d+/gi, '<avd>')
    .replace(/(\bserial(?:no|number)?\b[\t :=\]\["']+)[\w.-]+/gi, '$1<serial>')
    .replace(/(?:[a-z]:[\\/]+(?:Users|Documents and Settings)|\/(?:Users|home))[\\/]+[^\\/\r\n]+/gi, '<user>')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]+/gi, '<account>');
}

export function symbols(log, symDir, inspect = command) {
  if (!/\*\*\* \*\*\* \*\*\*/.test(log)) return { status: 'Không có crash dump' };
  if (!symDir) return { status: 'Không có -SymDir để đối chiếu Build ID' };
  const ndk = process.env.NDK_HOME || process.env.ANDROID_NDK_HOME;
  if (!ndk) return { status: 'Thiếu NDK_HOME để kiểm Build ID' };
  try {
    const dir = plain(path.resolve(symDir));
    need(!/[\\/]data[\\/]secrets(?:[\\/]|$)/i.test(dir), 'SymDir không hợp lệ');
    const llvm = path.join(ndk,'toolchains','llvm','prebuilt','windows-x86_64');
    const libs = new Map();
    for (const line of log.split(/\r?\n/)) {
      const frame = line.match(/#\d+\s+pc\s+[\da-f]+\s+(?:\S*[\/!])?([\w.+-]+\.so)\b(.*)$/i);
      if (!frame) continue;
      const file = plain(path.join(dir,frame[1]));
      if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
      const id = frame[2].match(/Build\s*Id:\s*([a-f\d]+)/i)?.[1].toLowerCase();
      if (!libs.has(file)) {
        const report = inspect(path.join(llvm,'bin','llvm-readelf.exe'), ['-n','-S',file]);
        if (!/\.(?:symtab|debug_info)\b/.test(report)) return { status: 'Thiếu symbol chưa strip · ' + frame[1] };
        libs.set(file, report.match(/Build ID:\s*([a-f\d]+)/i)?.[1].toLowerCase());
      }
      if (!id || libs.get(file) !== id) return { status: 'Thiếu hoặc sai Build ID · ' + frame[1] };
    }
    if (!libs.size) return { status: 'Không có .so khớp Build ID trong -SymDir' };
    // Cùng entry point với ndk-stack.cmd của NDK r28, không nội suy đường dẫn vào cmd.exe.
    const stack = path.join(ndk,'prebuilt','windows-x86_64','bin','ndkstack.pyz');
    const output = inspect(path.join(llvm,'python3','python.exe'), ['-u',stack,'-sym',dir],
      { input: log, timeout: 60000 });
    need(output, 'ndk-stack không trả kết quả');
    const frames = output.split(/\r?\n/).map(line => {
      const frame = nativeFrame(line);
      if (frame) return frame + ' [omitted]';
      const source = line.match(/\b(lib\.rs|main\.rs|mod\.rs):(\d{1,7})\b/);
      return source ? source[0] + ' [omitted]' : '[omitted]';
    });
    return { status: 'ndk-stack', buildIds: [...libs.values()], output: redactLog(frames.join('\n')) };
  } catch { return { status: 'Không chạy được ndk-stack' }; }
}

export function markLog(a, tag = 'ASH_QA_V9') {
  const since = need(a.shell('date','+%s').match(/^\d+$/)?.[0], 'Thiếu mốc logcat') + '.000';
  const marker = randomUUID();
  a.shell('log','-t',tag,marker);
  return { since, marker, tag };
}

export function readLog(a, mark, pid, reopenedPid, extra = [], stop) {
  // Cần cả system_server và crash_dump, không lọc --pid ở nguồn.
  const all = a.adb(['logcat','-b','main','-b','system','-b','crash','-b','events',
    '-d','-v','threadtime', ...(mark.tag === 'ASH_QA_V9' ? ['-v','epoch'] : []), '-T',mark.since], true).toString();
  const { rows, started } = scopedLog(all, a.name, pid, reopenedPid, [mark, ...extra]);
  if (started && stop?.tap) {
    // LOGCAT cũng chứa events. Đọc hết lượt mở lạnh, kể cả khi mở lại thất bại.
    stop.events = parseExitEvents(all,stop.tap.epochMs,Number.MAX_SAFE_INTEGER,pid,reopenedPid,stop.epochMs);
  }
  const safe = [];
  for (const row of rows) {
    if (row.tag === 'ActivityManager' && Number.isSafeInteger(stop?.epochMs) &&
        row.message.match(/^Process \S+ \(pid (\d+)\) has died\b/)?.[1] === pid &&
        epochMs(row.line) >= stop.epochMs) {
      stop.intentionalDeaths++;
      continue;
    }
    const message = evidenceMessage(row, a.name);
    if (!message) continue;
    // logEntry chỉ nhận header logcat có cấu trúc. Không sao chép phần payload.
    const prefix = row.line.slice(0, row.line.length - row.message.length);
    const omitted = row.message !== message && !message.includes('[omitted]') ? ' [omitted]' : '';
    safe.push(prefix + message + omitted);
  }
  return redactLog(safe.join('\n'));
}

export const deviceLogdDisabled = 'DEVICE_LOGD_DISABLED_NOT_TESTED';
export const eventsOnly = 'EVENTS_ONLY';
export const crashExitReasons = Object.freeze([2, 3, 4, 5, 6, 7, 8, 9, 12, 14]);

export function hasRealLogcatLines(raw) {
  if (raw == null) return false;
  return String(raw)
    .split(/\r?\n/)
    .some(line => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !/^-{3,}\s*beginning of\b/i.test(trimmed);
    });
}

export function deviceClock(a) {
  const time = a.shell('date', '+%Y-%m-%dT%H:%M:%S').replace('T', ' ');
  return need(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(time) && time, 'Thiếu mốc thời gian thiết bị thật');
}

export function captureLog(a, c, key, trial, mark, pid, reopenedPid, extra) {
  const stop = trial.forceStop ? { tap:trial.tap, epochMs:trial.forceStopEpochMs, intentionalDeaths:0 } : null;
  const log = readLog(a, mark, pid, reopenedPid, extra, stop);
  trial.rawLog = c.log(key + '-logcat', log);
  const { output, ...meta } = symbols(log, a.symDir);
  if (output) meta.file = c.log(key + '-ndk-stack', output);
  trial.symbols = meta;
  trial.logcat = logSummary(log, a.name, pid, reopenedPid, mark.marker, mark.tag);
  if (stop?.events) {
    trial.logcat.events = stop.events.counts;
    trial.logcat.intentionalDeaths = stop.intentionalDeaths;
    if (stop.events.lines) trial.eventsLog = c.log(key + '-events',stop.events.log);
  }
  trial.logcatStatus = 'LOGCAT';
  return log;
}

function epochMs(line) {
  const time = line.match(/^\s*(\d+)\.(\d{3})\d*\s/);
  return time ? Number(time[1])*1000 + Number(time[2]) : NaN;
}

function qaAnchor({ tag, sender, message }, pids, pid, reopenedPid, time, stop) {
  if (!message.startsWith('[') || !message.endsWith(']')) return false;
  const fields = message.slice(1,-1).split(',').map(s => s.trim());
  if (tag === 'am_proc_start') {
    // [user, pid, uid, process, ...] khi mở lại lạnh.
    return fields[0] === '0' && fields[1] === reopenedPid && pid !== reopenedPid &&
      fields[3] === qaPkg && (stop == null || time >= stop);
  }
  const activity = 'app.anesthesiastudyhub.rs.MainActivity';
  const component = value => value === qaPkg + '/' + activity || value === qaPkg + '/.MainActivity';
  if (tag === 'wm_on_resume_called' || tag === 'wm_on_paused_called') {
    // Tên lớp không có applicationIdSuffix. Khi chỉ có tên lớp, buộc PID gửi thuộc QA.
    return component(fields[1]) || (fields[1] === activity && pids.has(sender));
  }
  return (tag === 'am_focused_activity' || tag === 'wm_set_resumed_activity') &&
    fields[0] === '0' && component(fields[1]);
}

// Dùng epoch mili giây của thiết bị cho cả chạm, force-stop và events, không
// chuyển qua giờ máy chạy harness. PID nạn nhân khác PID gửi của system_server.
export function parseExitEvents(raw, since, until, pid, reopenedPid, stop) {
  const counts = { anchors:0, am_proc_died:0, am_crash:0, am_anr:0, am_kill:0, forceStopDeaths:0, forceStopKills:0 };
  const pids = new Set([pid,reopenedPid].filter(Boolean).map(String));
  const rows = [];
  let readable = false;
  if (!Number.isSafeInteger(since) || !Number.isSafeInteger(until) || until < since) return null;
  for (const line of String(raw).split(/\r?\n/)) {
    const time = epochMs(line);
    if (!Number.isSafeInteger(time) || time < since || time > until) continue;
    const entry = logEntry(line);
    if (!entry) continue;
    readable = true;
    const { tag, message } = entry;
    if (qaAnchor(entry,pids,pid,reopenedPid,time,stop)) {
      counts.anchors++;
      rows.push(time + ' ' + tag + ' ' + qaPkg);
      continue;
    }
    if (!['am_proc_died','am_crash','am_anr','am_kill'].includes(tag)) continue;
    const match = message.match(/^\[\s*0\s*,\s*([1-9]\d*)\s*,\s*([\w.:-]+)\s*(?:,.*)?\]$/);
    if (!match) continue;
    const [, victim, processName] = match;
    const child = processName.startsWith(qaPkg + ':') && /^[\w.-]+(?::[\w.-]+)*$/.test(processName.slice(qaPkg.length+1));
    if (!child && processName !== qaPkg) continue;
    // Chỉ miễn đúng PID chính đã kiểm ngay trước lệnh thành công. Không miễn
    // PID thứ ba, tiến trình con, crash/ANR hay sự kiện trước mốc gửi.
    const intentional = !child && victim === pid && Number.isSafeInteger(stop) && time >= stop &&
      (tag === 'am_proc_died' || tag === 'am_kill');
    const counter = intentional ? (tag === 'am_proc_died' ? 'forceStopDeaths' : 'forceStopKills') : tag;
    counts[counter]++;
    rows.push(time + ' ' + tag + ' [0,' + victim + ',' + processName + ']' + (intentional ? ' force-stop' : ''));
  }
  if (!readable) return null;
  // Không có đối chứng vẫn giữ lỗi thấy được, nhưng không suy ra số 0.
  if (!counts.anchors) {
    for (const tag of Object.keys(counts)) if (tag !== 'anchors' && counts[tag] === 0) counts[tag] = null;
  }
  return { counts, lines:rows.length, log:redactLog(rows.join('\n')) };
}

// Chỉ dùng chỉ mục DropBox. Không đọc nội dung crash của ứng dụng khác.
// Nếu có bản ghi trùng cửa sổ, metadata không đủ để quy lỗi cho gói QA.
export function deviceCrashEvidence(a, since, until, pid, reopenedPid, exitCrash, stopped = false) {
  const result = { source:'DropBox + PID + exit-info', since, until, status:'NOT_TESTED', counts:{} };
  if (exitCrash || (!stopped && reopenedPid && pid !== reopenedPid)) {
    return { ...result, status:'PRODUCT_BUG_REPRODUCED', reason:exitCrash ? 'exit-info báo lỗi' : 'PID QA đổi' };
  }
  if (!reopenedPid || !since || until < since || since.slice(0,10) !== until.slice(0,10)) {
    return { ...result, reason:'Thiếu PID mở lại hoặc cửa sổ thời gian DropBox không hợp lệ' };
  }
  need(a.usb && a.name === qaPkg && typeof a.verifyDevice === 'function', 'DropBox chỉ dùng với thiết bị QA');
  a.verifyDevice();
  const date = since.slice(0,10);
  for (const tag of ['data_app_native_crash','data_app_crash']) {
    let raw;
    try { raw = String(a.shell('dumpsys','dropbox',date,tag)); }
    catch (e) {
      if (e instanceof DeviceGuardError) throw e;
      return { ...result, reason:'Không đọc được chỉ mục DropBox · ' + tag };
    }
    const lines = raw.split(/\r?\n/).map(s => s.trim());
    const rows = lines.filter(s => /^\d{4}-/.test(s));
    const entries = rows.map(s => s.match(/^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)(?:\.\d+)?\s+(\S+)\s+\(/));
    if (!/^Drop box contents:\s*\d+ entries\b/im.test(raw) ||
        !lines.includes('Searching for: ' + date + ' ' + tag) ||
        /denied|exception|error|timed out|disabled|truncated/i.test(raw) ||
        (!entries.length && !lines.includes('(No entries found.)')) ||
        entries.some(m => !m || !m[1].startsWith(date) || m[2] !== tag)) {
      return { ...result, reason:'DropBox thiếu quyền hoặc không xác minh được phản hồi · ' + tag };
    }
    result.counts[tag] = entries.filter(([,time]) => time >= since && time <= until).length;
  }
  if (Object.values(result.counts).some(Boolean)) {
    return { ...result, reason:'Có crash trong cửa sổ DropBox, chưa xác định được gói từ metadata' };
  }
  return { ...result, status:'PASS' };
}

// ROM thiết bị thật (ví dụ ZTE NP05J persist.sys.ztelog.enable=0) có thể trả 0 byte hoặc chỉ có header cho logcat -b main.
// Chỉ xét nguồn thay thế khi đã xác minh main không có dòng log thật trên máy thật. AVD giữ nguyên lỗi.
export function captureDeviceExitEvidence(a, c, key, trial, mark, pid, reopenedPid, since, extra) {
  const stopped = Number.isSafeInteger(trial.forceStopEpochMs);
  const pidChanged = Boolean(!stopped && reopenedPid && reopenedPid !== pid);
  try {
    const log = captureLog(a, c, key, trial, mark, pid, reopenedPid, extra);
    return { log, logdDisabled: false, eventsOnly: false, exitCrash: false, eventsCrash: false, pidChanged };
  } catch (e) {
    const isDevice = Boolean(a.usb && typeof a.verifyDevice === 'function');
    if (!isDevice || !(e instanceof Missing) || !/^Thiếu mốc .+ trong logcat$/.test(e.message)) throw e;
    const mainRaw = a.adb(['logcat', '-b', 'main', '-d', '-v', 'threadtime', '-T', mark.since], true);
    if (mainRaw == null || hasRealLogcatLines(mainRaw)) throw e;
    const until = deviceClock(a);
    const supportsEventsFallback = mark.tag === 'ASH_QA_V9' || mark.tag === 'ASH_QA_PBACK';
    let events;
    if (supportsEventsFallback) {
      need(a.name === qaPkg, 'Chỉ đọc events của gói QA');
      a.verifyDevice();
      const start = trial.tap?.epochMs ?? trial.gestureEpochMs;
      if (Number.isSafeInteger(start)) {
        const from = (start/1000).toFixed(3);
        try {
          const raw = a.adb(['logcat','-b','events','-d','-v','threadtime','-v','epoch','-T',from],true);
          const end = Number(a.shell('date','+%s'))*1000 + 999;
          events = parseExitEvents(raw,start,end,pid,reopenedPid,trial.forceStopEpochMs);
        } catch (failure) {
          if (failure instanceof DeviceGuardError ||
              (!(failure instanceof Missing) && failure.status === undefined && !failure.adbCode)) throw failure;
          trial.eventsError = 'Không đọc được buffer events hoặc mốc kết thúc';
        }
      }
    }
    let exitRaw;
    try { exitRaw = a.adb(['shell', 'dumpsys', 'activity', 'exit-info', a.name], true); }
    catch (failure) {
      if (failure instanceof DeviceGuardError || !supportsEventsFallback) throw failure;
      exitRaw = '';
    }
    const exitReadable = /ACTIVITY MANAGER PROCESS EXIT INFO|ApplicationExitInfo/i.test(String(exitRaw)) &&
      !/permission deni|securityexception|timed out/i.test(String(exitRaw));
    const records = [...new Set([pid,reopenedPid].filter(Boolean))]
      .map(id => exitRecord(exitRaw,id,a.name,since,until)).filter(Boolean);
    const crash = records.find(r => crashExitReasons.includes(r.reason));
    const exitCrash = !!crash;
    const eventsCrash = Boolean(
      events && (
        events.counts.am_crash ||
        events.counts.am_anr ||
        events.counts.am_kill ||
        (!stopped && events.counts.am_proc_died)
      ),
    );
    const anchored = events?.counts.anchors > 0;
    trial.logcatStatus = anchored ? eventsOnly : deviceLogdDisabled;
    trial.exitInfo = c.log(key + '-exit-info', redactLog(records.map(r => r.text).join('\n') || (exitReadable
      ? '[không có ApplicationExitInfo cho PID trong cửa sổ]' : '[không đọc được exit-info]')));
    trial.exitReason = (crash ?? records[0])?.reason ?? null;
    trial.exitInfoCrash = exitCrash;
    trial.logcat = {
      package:a.name, lines:events?.lines ?? null, FORTIFY:null, fatal:null,
      died:null, ANR:null,
      status:trial.logcatStatus, pidChanged,
    };
    if (events) {
      if (events.lines) trial.rawLog = c.log(key + '-events',events.log);
      trial.logcat.events = events.counts;
      trial.logcat.died = events.counts.am_proc_died;
      trial.logcat.ANR = events.counts.am_anr;
    }
    if (supportsEventsFallback) {
      trial.crashEvidence = deviceCrashEvidence(a,since,until,pid,reopenedPid,exitCrash,stopped);
      if (!exitReadable && trial.crashEvidence.status === 'PASS') {
        Object.assign(trial.crashEvidence,{ status:'NOT_TESTED', reason:'Không xác minh được exit-info' });
      }
    }
    return { log:events?.log ?? null, logdDisabled:!anchored, eventsOnly:anchored, exitCrash, eventsCrash, pidChanged };
  }
}

function avdClock(a) {
  const time = a.shell('date','+%Y-%m-%dT%H:%M:%S').replace('T',' ');
  return need(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(time) && time, 'Thiếu mốc Back trên AVD');
}

export async function diagExit(a, c, repeat, pause = delay) {
  let bug = false, incomplete;
  for (let round = 1; round <= repeat; round++) {
    const key = 'exit-' + round;
    const trial = { round };
    try {
      if (!a.active()) await a.start();
      const pid = trial.pid = appPid(a);
      const mark = markLog(a, 'ASH_QA_EXIT');
      const threads = a.adb(['shell','ps','-T','-p',pid,'-o','PID,TID,NAME'], true);
      const rows = threadRows(threads, pid);
      trial.threads = c.log(key + '-threads', redactLog(rows.join('\n') || '[omitted]'));
      need(rows.length, 'ps thiếu luồng của PID QA');
      let stack;
      try { stack = a.adb(['shell','debuggerd','-b',pid], true); }
      catch (e) {
        if (!e.debuggerd) throw e;
        stack = e.debuggerd;
        trial.debuggerdError = 'debuggerd exit ' + e.status;
      }
      const frames = stackRows(stack, pid, a.name);
      trial.debuggerd = c.log(key + '-debuggerd', redactLog(frames.join('\n') || '[omitted]'));
      if (!frames.length) trial.debuggerdError ??= 'Không lấy được stack debuggerd hợp lệ';
      const since = avdClock(a);
      need(appPid(a) === pid, 'Đổi PID trước Back');
      a.back();
      await pause(5000);
      try { captureLog(a,c,key,trial,mark,pid); }
      finally {
        let exit;
        try { exit = a.adb(['shell','dumpsys','activity','exit-info',a.name], true); }
        catch (e) {
          if (e.status === undefined && !e.adbCode) throw e;
          trial.exitInfoError = 'Không đọc được exit-info';
        }
        const record = exit && exitRecord(exit, pid, a.name, since, avdClock(a));
        trial.exitInfo = c.log(key + '-exit-info', redactLog(record?.text ?? '[omitted]'));
        trial.exitReason = record?.reason ?? null;
        if (!record) trial.exitInfoError ??= 'Thiếu exit-info của PID và gói QA sau Back';
      }
      trial.backExited = !a.active();
      const { FORTIFY, fatal, died, ANR } = trial.logcat;
      // ApplicationExitInfo: signal, thiếu bộ nhớ, crash, ANR, khởi tạo, quyền,
      // tài nguyên, tiến trình phụ thuộc hoặc freezer.
      trial.crash = !!(FORTIFY || fatal || died || ANR || [2,3,4,5,6,7,8,9,12,14].includes(trial.exitReason));
      bug ||= trial.crash;
      need(!trial.debuggerdError, trial.debuggerdError);
      need(!trial.exitInfoError, trial.exitInfoError);
      need(trial.crash || [1,10,11].includes(trial.exitReason), 'Mã thoát chưa kết luận · ' + trial.exitReason);
      need(trial.backExited, 'Back chưa thoát');
      need(trial.logcat.lines > 0, 'Thiếu dòng logcat thuộc gói hoặc PID QA');
    } catch (e) {
      trial.reason = clean(e);
      if (!(e instanceof Missing)) throw e;
      incomplete ??= trial.reason;
    } finally { c.step(key, trial); }
  }
  need(!incomplete, incomplete);
  return bug;
}
