import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { need, Missing, command, plain, delay, clean, hasSecret } from './common.mjs';
import { logSummary, scopedLog } from './measure.mjs';
import { evidenceMessage, exitRecord, nativeFrame, stackRows, threadRows } from './android-evidence.mjs';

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

export function readLog(a, mark, pid, reopenedPid, extra = []) {
  // Cần cả system_server và crash_dump, không lọc --pid ở nguồn.
  const all = a.adb(['logcat','-b','main','-b','system','-b','crash','-b','events',
    '-d','-v','threadtime', ...(mark.tag === 'ASH_QA_V9' ? ['-v','epoch'] : []), '-T',mark.since], true).toString();
  const { rows } = scopedLog(all, a.name, pid, reopenedPid, [mark, ...extra]);
  const safe = [];
  for (const row of rows) {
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
export const crashExitReasons = Object.freeze([2, 3, 4, 5, 6, 7, 8, 9, 12, 14]);

export function deviceClock(a) {
  const time = a.shell('date', '+%Y-%m-%dT%H:%M:%S').replace('T', ' ');
  return need(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(time) && time, 'Thiếu mốc thời gian thiết bị thật');
}

export function captureLog(a, c, key, trial, mark, pid, reopenedPid, extra) {
  const log = readLog(a, mark, pid, reopenedPid, extra);
  trial.rawLog = c.log(key + '-logcat', log);
  const { output, ...meta } = symbols(log, a.symDir);
  if (output) meta.file = c.log(key + '-ndk-stack', output);
  trial.symbols = meta;
  trial.logcat = logSummary(log, a.name, pid, reopenedPid, mark.marker, mark.tag);
  return log;
}

// ROM thiết bị thật (ví dụ ZTE NP05J persist.sys.ztelog.enable=0) có thể trả 0 byte cho logcat -b main.
// Chỉ fallback sang dumpsys activity exit-info khi đã xác minh main buffer rỗng trên thiết bị thật; AVD giữ nguyên lỗi.
export function captureDeviceExitEvidence(a, c, key, trial, mark, pid, reopenedPid, since, extra) {
  try {
    const log = captureLog(a, c, key, trial, mark, pid, reopenedPid, extra);
    return { log, logdDisabled: false, exitCrash: false, pidChanged: Boolean(reopenedPid && reopenedPid !== pid) };
  } catch (e) {
    const isDevice = Boolean(a.usb && typeof a.verifyDevice === 'function');
    if (!isDevice || !(e instanceof Missing) || !/^Thiếu mốc .+ trong logcat$/.test(e.message)) throw e;
    const mainRaw = String(a.adb(['logcat', '-b', 'main', '-d', '-v', 'threadtime'], true) ?? '').trim();
    if (mainRaw.length > 0) throw e;
    const until = deviceClock(a);
    const exitRaw = a.adb(['shell', 'dumpsys', 'activity', 'exit-info', a.name], true);
    const rec = exitRecord(exitRaw, pid, a.name, since, until);
    const pidChanged = Boolean(reopenedPid && reopenedPid !== pid);
    const exitCrash = Boolean(rec && crashExitReasons.includes(rec.reason));
    trial.logcatStatus = deviceLogdDisabled;
    trial.exitInfo = c.log(key + '-exit-info', redactLog(rec?.text ?? '[không có ApplicationExitInfo cho PID trong cửa sổ]'));
    trial.exitReason = rec?.reason ?? null;
    trial.exitInfoCrash = exitCrash;
    trial.logcat = {
      package: a.name, lines: 0, FORTIFY: 0, fatal: 0, died: 0, ANR: 0,
      status: deviceLogdDisabled, pidChanged,
    };
    return { log: null, logdDisabled: true, exitCrash, pidChanged };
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
