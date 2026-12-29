import { createHash, randomBytes } from 'node:crypto';
import { clean, runDelay, Missing, need } from '../shared/common.mjs';
import { appPid, captureDeviceExitEvidence, captureLog, deviceClock, deviceLogdDisabled, eventsOnly, markLog } from './android-exit.mjs';
import { goHome } from './android-home.mjs';
import { qaPkg } from './android-host.mjs';
import { installHelper } from './ax-hold.mjs';
import { alert, retentionForm, verifyRetention } from './retention.mjs';
import { bounds, classifyTheme, find, flashcardNavRx, logEntry, settingsTheme, v9Summary } from '../shared/measure.mjs';

// SettingsView chỉ hiện dòng này khi isLightTheme. WebView không luôn xuất aria-pressed.
export const ivoryHint = 'Lựa chọn này có hiệu lực khi chuyển sang giao diện tối.';

export function v9Target(flags) {
  const args = flags.filter(f => f.startsWith('--valid-target'));
  if (!args.length) return;
  need(args.length === 1 && /^--valid-target=(?:[1-9]\d?|100)$/.test(args[0]), 'Sai ValidTarget (1–100)');
  return Number(args[0].split('=')[1]);
}

export function v9Operations(flags, repeat) {
  const args = flags.filter(f => f.startsWith('--v9-ops='));
  const ops = (args[0]?.slice('--v9-ops='.length) ?? 'theme').toLowerCase().split(',');
  need(args.length <= 1 && ops.length === new Set(ops).size &&
    ops.every(op => ['theme','highlight','fsrs'].includes(op)), 'Sai hoặc trùng V9Ops');
  need(repeat >= ops.length, 'Repeat hoặc ValidTarget phải đủ một vòng cho mỗi thao tác V9Ops');
  return ops;
}

export function v9Timing(ms, strict = false) {
  if (!Number.isFinite(ms) || ms <= 0) return 'chưa đo';
  if (strict && ms > 500) return 'không hợp lệ';
  return ms > 1000 ? 'không hợp lệ' : ms > 500 ? 'ngoài ngưỡng nhắm' : 'đạt ngưỡng nhắm';
}

// Giữ ns gốc dạng chuỗi. Trừ trước khi chuyển sang Number để không mất độ chính xác.
export function parseFast(output) {
  const rows = output.split(/\r?\n/).filter(s => s.startsWith('ASH_V9_AX '));
  need(rows.length === 1 && /^ASH_V9_AX (?:\d+ ){5}(?:-1|\d+) \d+$/.test(rows[0]), 'Thiếu hoặc sai mốc V9');
  const [, tap, probe, observed, back, done, hits, attempt] = rows[0].split(' ');
  const [t, p, o, k, d] = [tap,probe,observed,back,done].map(BigInt);
  const timeout = p === 0n && o === 0n && hits === '-1' && attempt === '0';
  need(t < k && k <= d && (timeout || (t < p && p < o && o < k && o - t <= 440000000n &&
    Number(hits) >= 0 && Number(attempt) > 0)), 'Tín hiệu AX V9 không nằm trước Back trong 440 ms');
  const ms = n => Number(n - t) / 1e6;
  return { elapsedRealtimeNs: { tap, probe, observed, back, done },
    probeStartMs: timeout ? null : ms(p), attempt: Number(attempt),
    observedMs: timeout ? null : ms(o), lastActionToBackMs: ms(k),
    backDoneMs: ms(d), hits: Number(hits) };
}

function coordinates(a, save) {
  const [l,t,r,b] = save;
  const x = Math.floor((l+r)/2), y = Math.floor((t+b)/2);
  need(x >= 0 && x < a.info.width && y >= 0 && y < a.info.height, 'Sai tọa độ V9');
  return [x,y];
}

const backPauseMs = 800;

export function readPoll(lines, sent, done) {
  const polls = lines.filter(s => s.startsWith('ASH_V9_POLL '));
  if (polls.length !== 1) return;
  const [, back, count, ...times] = polls[0].split(' ');
  if (back !== sent || times.length < 2 || count !== String(times.length) ||
      !times.every(t => /^\d+$/.test(t))) return;
  const ns = times.map(BigInt);
  if (ns[0] < BigInt(done) || ns.at(-1) - BigInt(done) > BigInt(backPauseMs) * 1000000n) return;
  // Khoảng lớn nhất giữa hai lần đọc xong, kể cả khi dumpsys chậm hơn chu kỳ nhắm tới.
  let max = ns[0] - BigInt(done);
  for (let i = 1; i < ns.length; i++) {
    const gap = ns[i] - ns[i-1];
    if (gap <= 0n) return;
    if (gap > max) max = gap;
  }
  return { observed:times.at(-2), confirmed:times.at(-1), samples:times.length, periodMs:Number(max)/1e6 };
}

function strictBacks(lines, trial) {
  const rows = lines.filter(s => s.startsWith('ASH_V9_BACK '));
  const backs = trial.backs = rows.map(row => stamp(row,'BACK'));
  const last = backs.at(-1);
  if (last) last.poll = readPoll(lines,last.sent,last.done);
  trial.backCount = backs.length;
  need(backs.every((b,i) => !i || BigInt(b.sent) > BigInt(backs[i-1].done)), 'Mốc Back không tăng');
  trial.backGapsMs = backs.slice(1).map((b,i) => Number(BigInt(b.sent) - BigInt(backs[i].done))/1e6);
  const early = lines.filter(s => s.startsWith('ASH_V9_EARLY_EXIT '));
  if (early.length) {
    need(early.length === 1 && early[0] === 'ASH_V9_EARLY_EXIT ' + (backs.length+1), 'Sai mốc thoát sớm V9');
    trial.earlyExit = true;
    trial.backExited = true;
    throw new Missing('App rời foreground sớm sau ' + backs.length + ' Back');
  }
}

function readForceStop(lines, trial) {
  if (lines.includes('ASH_V9_PID_GONE') || lines.includes('ASH_V9_PID_CHANGED')) {
    trial.pidGone = lines.includes('ASH_V9_PID_GONE');
    trial.pidChanged = !trial.pidGone;
    trial.abort = true;
    throw new Missing(trial.pidGone ? 'Không còn PID QA trước force-stop' : 'PID QA đổi trước force-stop');
  }
  const poll = trial.backs.at(-1)?.poll;
  const rows = lines.filter(s => /^ASH_V9_(?:FORCE_STOP|PID_|STOP_)/.test(s));
  const stop = rows[0]?.match(/^ASH_V9_FORCE_STOP (\d+) (\d+) 0$/);
  need(poll && rows.length === 1 && stop, 'Thiếu mốc thoát hoặc chưa xác nhận force-stop thành công');
  const sent = BigInt(stop[2]), epoch = Number(stop[1]);
  const elapsed = Number(sent - BigInt(trial.tap.sent))/1e6;
  need(sent >= BigInt(poll.confirmed) && Number.isSafeInteger(epoch) &&
    Math.abs(epoch - trial.tap.epochMs - elapsed) <= 5, 'Mốc force-stop không khớp đồng hồ thiết bị');
  trial.forceStopEpochMs = epoch;
  trial.elapsedRealtimeNs.forceStop = stop[2];
  trial.exitToForceStopMs = Number(sent - BigInt(poll.observed))/1e6;
}

function stamp(output, type) {
  const rows = output.split(/\r?\n/).filter(s => s.startsWith('ASH_V9_' + type + ' '));
  const values = rows[0]?.split(' ').slice(1);
  need(rows.length === 1 && values.length === (type === 'TAP' ? 2 : 3) &&
    values.every(v => /^\d+$/.test(v)) && Number.isSafeInteger(Number(values[0])), 'Sai mốc V9 ' + type);
  const [epoch, sent, done] = values;
  if (done) need(BigInt(done) >= BigInt(sent), 'Sai thứ tự nhả Back');
  const result = { epochMs:Number(epoch), sent, done };
  if (type === 'BACK') {
    const lines = output.split(/\r?\n/);
    const waits = lines.filter(s => s.startsWith('ASH_V9_WAIT '));
    if (waits.length === 1 && waits[0] === `ASH_V9_WAIT ${sent} ${backPauseMs}`) result.waitedMs = backPauseMs;
    const poll = readPoll(lines,sent,done);
    if (poll) result.poll = poll;
  }
  return result;
}

export function deviceBackTiming(tap, backs) {
  const last = backs?.at(-1);
  if (!tap || !last?.poll || !(last.poll.periodMs > 0)) return null;
  const exit = BigInt(last.poll.observed);
  const ms = event => Number(exit - BigInt(event.sent)) / 1e6;
  if (ms(last) <= 0 || ms(backs[0]) < ms(last) || ms(tap) <= ms(backs[0]) ||
      backs.slice(0,-1).some(back => back.poll)) return null;
  return { timingSource:'topResumedActivity', lastActionToExitMs:ms(tap),
    firstBackToExitMs:ms(backs[0]), lastBackToExitMs:ms(last), lastBackToExitErrorMs:last.poll.periodMs };
}

function recordExitTiming(trial) {
  const measured = deviceBackTiming(trial.tap, trial.backs);
  if (!measured) return;
  Object.assign(trial, measured);
  if (trial.signal?.confirmed) {
    const { observed, confirmed } = trial.backs.at(-1).poll;
    Object.assign(trial.elapsedRealtimeNs, { exit:observed, exitConfirmed:confirmed });
    trial.appliedToExitMs = Number(BigInt(observed) - BigInt(trial.elapsedRealtimeNs.observed))/1e6;
  }
}

// Ghi cả mốc đã kiểm được vào vòng đang đo nếu phần sau bị thiếu (ví dụ PID
// biến mất). Không lấy thời điểm adb trả về để điền bất kỳ mốc nào.
export function parseStrictResult(output, trial, source) {
  trial.tap = stamp(output, 'TAP');
  const lines = output.split(/\r?\n/);
  const rows = lines.filter(s => s.startsWith('ASH_V9_SIGNAL '));
  need(rows.length === 1 && /^ASH_V9_SIGNAL (?:\d+ ){4}(?:-1|\d+) \d+$/.test(rows[0]),
    'Thiếu hoặc sai tín hiệu AX V9 nghiêm');
  const [,tap,tapDone,probe,observed,hitsText,attemptText] = rows[0].split(' ');
  const [t,u,p,o] = [tap,tapDone,probe,observed].map(BigInt);
  const hits = Number(hitsText), attempt = Number(attemptText);
  const expected = trial.op === 'highlight' ? trial.pinsBefore + 1 : 1;
  const timeout = p === 0n && o === 0n && hits === -1 && attempt === 0;
  need(tap === trial.tap.sent && t < u && Number.isSafeInteger(hits) && Number.isSafeInteger(attempt) &&
    (timeout || (u <= p && p < o && o - t <= 300000000n && hits >= 0 && attempt > 0)),
    'Mốc AX V9 nghiêm không khớp lần chạm hoặc vượt 300 ms');
  const ms = n => Number(n - t)/1e6;
  const ns = trial.elapsedRealtimeNs = { tap, tapDone, probe, observed };
  trial.tap.done = tapDone;
  const confirmed = !timeout && hits === expected && expected > 0;
  Object.assign(trial, { hits, attempt, probeStartMs:timeout ? null : ms(p), observedMs:timeout ? null : ms(o) });
  trial.signal = { source, expected, hits, confirmed, ms:trial.observedMs, attempt };
  strictBacks(lines, trial);
  need(confirmed, timeout ? 'Không đọc được tín hiệu AX V9 nghiêm trong 300 ms'
    : `Thiếu tín hiệu lưu ${trial.op} trong 300 ms (${hits}/${expected} node)`);
  const nested = trial.op === 'highlight' || (trial.op === 'fsrs' && trial.count > 1);
  need(trial.backCount === (nested ? 3 : 2), 'Sai số Back theo ngữ cảnh V9 nghiêm');
  const first = trial.backs[0];
  need(o < BigInt(first.sent), 'Tín hiệu AX phải có trước Back đầu');
  Object.assign(ns, { back:first.sent, done:first.done });
  trial.lastActionToBackMs = ms(BigInt(first.sent));
  trial.backDoneMs = ms(BigInt(first.done));
  recordExitTiming(trial);
  if (ns.exit) trial.backExited = true;
  if (trial.forceStop) readForceStop(lines, trial);
  else need(!lines.some(s => /^ASH_V9_(?:FORCE_STOP|PID_|STOP_)/.test(s)), 'Có lệnh dừng ngoài yêu cầu V9');
  need(ns.exit, 'Thiếu hai mẫu Activity sau Back cuối');
}

// Chỉ đọc log đã được lọc theo mốc và component. Không tính thời gian đợi adb hay mở lại.
function exitTiming(log, tap, backs) {
  const last = backs.at(-1);
  const finishes = [];
  for (const line of log.split(/\r?\n/)) {
    const tag = logEntry(line)?.tag;
    if (tag === 'wm_create_activity') break;
    if (tag !== 'wm_finish_activity') continue;
    const epoch = line.match(/^\s*(\d+)\.(\d{3})\d*\s/);
    if (epoch) finishes.push(Number(epoch[1])*1000 + Number(epoch[2]));
  }
  need(finishes.length === 1, 'Thiếu hoặc trùng wm_finish_activity của gói QA');
  const finishEpochMs = finishes[0];
  const lastBackToExitMs = finishEpochMs - last.epochMs;
  const toLast = Number(BigInt(last.sent) - BigInt(tap.sent)) / 1e6;
  // Đối chiếu hai đồng hồ AVD để loại lượt có bước nhảy giờ giữa chạm và Back.
  need(toLast > 0 && Math.abs(last.epochMs - tap.epochMs - toLast) <= 5 &&
    lastBackToExitMs > 0, 'Mốc Back và Activity finish không khớp');
  return { timingSource:'wm_finish_activity', finishEpochMs, firstBackToExitMs:finishEpochMs - backs[0].epochMs,
    lastBackToExitMs, lastBackToExitErrorMs:null, lastActionToExitMs:finishEpochMs - tap.epochMs };
}

async function exitByBack(a, trial, pause, input) {
  // Back đầu có thể đã đóng Activity (v0.3.0) hoặc chỉ lùi một cấp (#119).
  for (;;) {
    // Trên NP05J, helper đã chờ song song với thăm dò, kể cả khi Back chỉ lùi một cấp.
    if (!a.usb || !trial.backs.at(-1).waitedMs) await pause(backPauseMs);
    trial.backExited = !a.active();
    if (trial.backExited) break;
    need(trial.backs.length < 6, 'Sau 6 Back app vẫn ở foreground');
    a.assertForeground();
    const next = stamp(input(), 'BACK');
    need(BigInt(next.sent) > BigInt(trial.backs.at(-1).done), 'Mốc Back không tăng');
    trial.backs.push(next);
  }
  await pause(1600);
  trial.backExited = !a.active();
  need(trial.backExited, 'App trở lại foreground trước khi mở lại');
}

function exitEvidence(a,c,key,trial,mark,pid,after,since) {
  const ev = a.usb && typeof a.verifyDevice === 'function'
    ? captureDeviceExitEvidence(a,c,key,trial,mark,pid,after,since)
    : { log:captureLog(a,c,key,trial,mark,pid,after) };
  const { logcat } = trial;
  const counts = logcat.events;
  const crash = trial.abort === true || ev.exitCrash || ev.pidChanged ||
    (counts && (counts.am_crash > 0 || counts.am_proc_died > 0 || counts.am_kill > 0 || counts.am_anr > 0));
  if (ev.logdDisabled || ev.eventsOnly) {
    trial.abort = crash ? true : ev.eventsOnly && trial.crashEvidence?.status === 'PASS' ? false : null;
    if (ev.logdDisabled) trial.reason ??= 'Thiếu sự kiện đối chứng của .w4qa trong events';
    if (!trial.lastBackToExitMs) trial.reason ??= 'NOT_TESTED · thiếu hai mẫu Activity sau Back cuối';
    if (trial.abort === null) trial.reason ??= trial.crashEvidence?.reason ?? 'Thiếu bằng chứng crash';
  } else {
    logcat.pidChanged = !trial.forceStopEpochMs && !!after && after !== pid;
    if (crash || logcat.FORTIFY || logcat.fatal || logcat.died || logcat.pidChanged) trial.abort = true;
    need(logcat.lines > 0, 'Thiếu dòng logcat thuộc gói hoặc PID QA');
    trial.abort ??= false;
    if (trial.backExited && !trial.strict) Object.assign(trial, exitTiming(ev.log, trial.tap, trial.backs));
  }
}

export function captureTheme(a, start, now = () => performance.now()) {
  const samples = [];
  let frame, signal;
  do {
    frame = a.png();
    const ms = now() - start;
    signal = settingsTheme(frame);
    samples.push({ ...signal, ms });
  } while (signal.theme !== 'ivory' && samples.at(-1).ms < 720 && samples.length < 3);
  return { frame, samples, appliedTheme: signal.theme };
}

const fsrsProgressRx = /^Thẻ (\d+)\/(\d+)$/;

export function fsrsDue(nodes) {
  const remaining = find(nodes, /^Còn \d+ thẻ$/);
  if (remaining) return Number(remaining.label.match(/\d+/)[0]);
  const progress = find(nodes, fsrsProgressRx, 'TextView');
  if (progress) {
    const [, current, total] = progress.label.match(fsrsProgressRx).map(Number);
    if (current >= 1 && total >= current) return total - current + 1;
  }
  if (find(nodes, /^Ôn tập \(0\)$/) &&
      find(nodes, /^(?:Đã ôn xong các thẻ đến hạn|Không có thẻ đến hạn)$/)) return 0;
  throw new Missing('Thiếu số thẻ FSRS đến hạn');
}

async function review(a) {
  await a.tap(flashcardNavRx);
  let nodes = await a.dump();
  if (find(nodes, /^Ôn tập \([1-9]\d*\)$/)) {
    await a.tap(/^Ôn tập \(/, nodes);
    nodes = await a.dump();
  }
  return nodes;
}

// Nếu số thẻ không giảm, chỉ kết luận mất khi mở lại đúng mặt trước cũ.
function reviewFace(nodes) {
  const labels = nodes.filter(n => n.visible && n.cls === 'TextView' && n.label).map(n => n.label);
  return createHash('sha256').update(JSON.stringify(labels)).digest('hex');
}

async function prepare(a, trial, pause) {
  if (trial.op === 'theme') {
    await a.tap(/^Cài đặt$/);
    await a.tap(/^Chung$/);
    if (classifyTheme(a.png()) === 'ivory') {
      await a.tap(/^Tối$/);
      await pause(15000);
    }
    const nodes = await a.dump();
    const save = bounds(nodes, /^Sáng$/);
    need(!nodes.some(n => n.visible && n.label === ivoryHint), 'Đã có tín hiệu Sáng trước khi chạm');
    const before = a.png();
    trial.original = settingsTheme(before).theme;
    need(trial.original === 'dark', 'Thiếu nền tối ban đầu');
    trial.chosen = 'ivory';
    return { save, before, label: ivoryHint };
  }
  const id = 'qav' + randomBytes(5).toString('hex');
  if (trial.op === 'highlight') {
    const { save, count, pinsBefore, label } = await retentionForm(a, 'highlight', id);
    Object.assign(trial, { id, count, pinsBefore });
    return { save, label, before: a.png() };
  }
  let nodes = await review(a);
  // Khi hết thẻ đến hạn, tạo đúng một thẻ Basic qua UI.
  if (fsrsDue(nodes) === 0) {
    trial.addedCard = id;
    const { save } = await retentionForm(a, 'card', id, nodes);
    a.tapXY(save);
    await pause(1200);
    nodes = await a.dump();
    if (find(nodes, /^Ôn tập \(1\)$/)) {
      await a.tap(/^Ôn tập \(1\)$/, nodes);
      nodes = await a.dump();
    }
    need(fsrsDue(nodes) === 1 && nodes.some(n => n.visible && n.label.toLowerCase() === id),
      'Thẻ Basic QA chưa vào hàng đợi FSRS');
  }
  const count = trial.count = fsrsDue(nodes);
  need(count > 0, 'Hết thẻ FSRS');
  trial.face = reviewFace(nodes);
  await a.tap(/^Hiện đáp án/, nodes);
  const ratings = await a.dump();
  need(fsrsDue(ratings) === count, 'Hàng đợi FSRS đã đổi trước khi chấm');
  const good = find(ratings, /^(?:3\s*·\s*)?Tốt\s+\d+/, 'Button');
  need(good?.clickable, 'Thiếu nút Tốt của thẻ FSRS');
  trial.rating = good.label;
  const progress = find(ratings, fsrsProgressRx, 'TextView');
  const nextProgress = progress && progress.label.replace(fsrsProgressRx, (_, c, t) => `Thẻ ${Number(c) + 1}/${t}`);
  const label = count === 1 ? 'Đã ôn xong các thẻ đến hạn' : (nextProgress ?? 'Còn ' + (count-1) + ' thẻ');
  need(!ratings.some(n => n.visible && n.label === label), 'Đã có tín hiệu FSRS trước khi chấm');
  return { save: good.b, label, before: a.png() };
}

async function verify(a, trial) {
  if (trial.op === 'theme') {
    await a.tap(/^Cài đặt$/);
    await a.tap(/^Chung$/);
    bounds(await a.dump(), /^Sáng$/);
    const frame = a.png();
    trial.reopened = settingsTheme(frame).theme;
    if (trial.appliedTheme === trial.chosen && trial.reopened) trial.lostChange = trial.reopened !== trial.chosen;
    return frame;
  }
  if (trial.op === 'highlight') {
    const read = trial.reopened = await verifyRetention(a, 'highlight', trial.id);
    if (trial.signal.confirmed) {
      if (read.found && read.count === trial.count + 1) trial.lostChange = false;
      if (!read.found && read.complete && read.count <= trial.count) trial.lostChange = true;
    }
  } else {
    const nodes = await review(a);
    const count = trial.reopened = fsrsDue(nodes);
    if (trial.signal.confirmed) {
      if (count === trial.count - 1) trial.lostChange = false;
      if (count === trial.count && reviewFace(nodes) === trial.face) trial.lostChange = true;
    }
  }
  return a.png();
}

async function measureBack(a, c, key, trial, pause, input) {
  if (a.active()) await a.exit();
  await a.start();
  await goHome(a,c,pause);
  const action = await prepare(a, trial, pause);
  c.shot(key + '-before', action.before);
  a.assertForeground();
  const pid = appPid(a), mark = markLog(a);
  const since = a.usb && typeof a.verifyDevice === 'function' ? deviceClock(a) : null;
  let reopenedPid, failure;
  try {
    const xy = coordinates(a, action.save);
    if (trial.mode === 'fast') {
      const expected = trial.op === 'highlight' ? trial.pinsBefore + 1 : 1;
      const stop = trial.forceStop ? 'force-stop ' + pid + '\n' : '';
      const label = trial.strict ? 'strict\n' + stop + action.label : action.label;
      const output = input(...xy, trial.op, Buffer.from(label).toString('base64url'), expected);
      const source = trial.op === 'highlight' ? 'Mở highlight · cùng đoạn trích' : action.label;
      if (trial.strict) {
        parseStrictResult(output, trial, source);
      } else {
        trial.tap = stamp(output, 'TAP');
        trial.backs = [stamp(output, 'BACK')];
        Object.assign(trial, parseFast(output));
        const ns = trial.elapsedRealtimeNs;
        need(ns.tap === trial.tap.sent && ns.back === trial.backs[0].sent && ns.done === trial.backs[0].done,
          'Mốc AX và Back không khớp');
        const { hits, observedMs: ms, attempt } = trial;
        const confirmed = ms != null && hits === expected;
        trial.signal = { source, expected, hits, confirmed, ms, attempt };
        if (!confirmed) trial.reason = ms == null ? 'Không đọc được tín hiệu AX trước Back trong 440 ms'
          : `Thiếu tín hiệu lưu ${trial.op} trước Back (${hits}/${expected} node)`;
      }
      if (trial.op === 'theme' && trial.signal.confirmed) trial.appliedTheme = trial.chosen;
    } else {
      const start = performance.now();
      trial.tap = stamp(input(...xy), 'TAP');
      await pause(trial.wait);
      const sample = captureTheme(a, start);
      const back = stamp(input(), 'BACK');
      trial.backs = [back];
      trial.lastActionToBackMs = Number(BigInt(back.sent) - BigInt(trial.tap.sent)) / 1e6;
      trial.backDoneMs = Number(BigInt(back.done) - BigInt(trial.tap.sent)) / 1e6;
      c.shot(key + '-applied', sample.frame);
      trial.samples = sample.samples;
      trial.appliedTheme = sample.appliedTheme;
    }
    if (trial.strict) {
      // Helper đã chốt mốc thoát và gửi lệnh dừng nếu có. Kiểm tra app có tự quay lại.
      need(!a.active(), 'App trở lại foreground trước khi mở lại');
    } else {
      await exitByBack(a, trial, pause, input);
      if (a.usb) recordExitTiming(trial);
    }
    await a.start();
    reopenedPid = appPid(a);
    if (trial.forceStop) {
      trial.pidChanged = reopenedPid !== pid;
      need(trial.pidChanged, 'PID không đổi sau force-stop');
      trial.reopenMode = 'cold';
    }
    await goHome(a,c,pause);
    c.shot(key + '-reopened', await verify(a, trial));
  } catch (e) { failure = e; }
  // Một cửa sổ liên tục từ trước chạm đến sau kiểm tra mở lại, kể cả khi a.start() lỗi.
  // Nếu app chết trong a.start(), guard có thể đã khóa thao tác UI. Vẫn
  // thu bằng chứng chỉ đọc của lần mở lạnh và giữ nguyên lỗi foreground.
  if (!a.stopped?.() || Number.isSafeInteger(trial.forceStopEpochMs)) {
    try {
      exitEvidence(a,c,key,trial,mark,pid,reopenedPid,since);
    } catch (e) {
      const detail = (failure ? clean(failure) + ' · ' : '') + clean(e);
      if (trial.op === 'highlight' && trial.lostChange) throw new Missing('Không thu được logcat · ' + detail);
      if (!failure) throw e;
      if (failure instanceof Missing && e instanceof Missing) throw new Missing(detail);
      throw new Error(detail);
    }
  }
  if (failure) throw failure;
  need(!trial.reason, trial.reason);
  if (trial.op === 'theme') {
    need(trial.appliedTheme === trial.chosen, 'Không xác minh được đổi theme trước Back');
    need(trial.reopened, 'Không xác minh được nền Cài đặt khi mở lại');
    if (trial.reopened === 'ivory') {
      await a.tap(/^Tối$/);
      await pause(15000);
    }
  } else {
    need(trial.lostChange !== null, 'Thiếu bằng chứng mở lại ' + trial.op);
  }
}

// Mỗi lượt đạt cần đúng cặp ảnh của nó. Ảnh của lượt chạy bù không thay thế được.
export function v9ImagesComplete({ key, images, steps }) {
  const files = new Set(images);
  const passed = steps.filter(t => t.mode && t.status === 'PASS');
  return passed.length > 0 && passed.every(t => {
    const stages = t.mode === 'control' ? ['before','applied','reopened'] : ['before','reopened'];
    return stages.every(stage => files.has(`${key}/${t.name}-${stage}.png`));
  });
}

export async function runV9(a, c, repeat, ops = ['theme'], { validTarget, strict = false, forceStop = false,
  pause = ms => runDelay(a.run,ms), input } = {}) {
  need(!forceStop || strict, 'V9ForceStop cần V9Strict');
  need(!strict || a.name === qaPkg, 'V9 nghiêm chỉ dùng với .w4qa');
  if (strict) validTarget ??= repeat;
  const trials = [];
  const plan = Array.from({ length: validTarget ?? repeat }, (_, i) => ops[i % ops.length]);
  let helper;
  input ??= (...args) => (helper ??= installHelper(a, 'V9Back')).run(a.name, ...args);
  try {
    for (let round = 1; round <= plan.length; round++) {
      const op = plan[round-1];
      for (const mode of op === 'theme' && !strict ? ['fast','control'] : ['fast']) {
        const key = (op === 'theme' ? '' : op + '-') + mode + '-' + round;
        const trial = { round, op, mode, strict, forceStop, wait: mode === 'fast' ? 0 : 15000,
          ...(forceStop && { exitToForceStopMs:null }),
          abort: null, lostChange: null, backExited: null };
        try {
          await measureBack(a, c, key, trial, pause, input);
        } catch (e) {
          const reason = clean(e);
          trial.reason = trial.reason && trial.reason !== reason ? trial.reason + ' · ' + reason : reason;
          if (!(e instanceof Missing)) {
            trial.status = 'HARNESS_ERROR';
            throw e;
          }
        } finally {
          trial.toBackMs = trial.lastActionToBackMs;
          if (mode === 'fast') {
            trial.timing = v9Timing(strict ? trial.lastActionToExitMs : trial.lastBackToExitMs,strict);
            if (trial.exitToForceStopMs > 200) trial.reason ??= 'Từ thoát đến force-stop vượt 200 ms';
            if (trial.timing !== 'đạt ngưỡng nhắm') trial.reason ??= 'Back nhanh · ' + trial.timing;
          }
          if (op === 'highlight' && trial.lostChange) c.result.p0 = true;
          const hasEvidence = trial.logcatStatus === 'LOGCAT' ? trial.logcat.lines > 0
            : trial.logcatStatus === eventsOnly && trial.logcat?.events?.anchors > 0 && trial.crashEvidence?.status === 'PASS';
          const loss = trial.lostChange && (hasEvidence || [eventsOnly,deviceLogdDisabled].includes(trial.logcatStatus));
          trial.status ??= c.result.p0 || trial.abort || trial.logcat?.ANR || loss ? 'PRODUCT_BUG_REPRODUCED'
            : !hasEvidence || trial.reason || trial.abort !== false || trial.lostChange !== false ? 'NOT_TESTED' : 'PASS';
          trials.push(trial);
          c.result.v9 = v9Summary(trials, validTarget ? round : repeat, ops);
          if (validTarget) Object.assign(c.result.v9, { validTarget, maxRounds: 2*validTarget });
          c.step(key, trial);
        }
        if (c.result.p0) {
          c.step(alert, { key, id: trial.id });
          return true;
        }
      }
      // Chạy bù đúng thao tác thiếu, sau lượt đã lên lịch. Giữ nguyên mọi kết quả cũ.
      if (validTarget && !c.result.v9.rounds.at(-1).valid && plan.length < 2*validTarget) plan.push(op);
    }
  } finally { helper?.close(); }
  if (trials.some(t => t.status === 'PRODUCT_BUG_REPRODUCED')) return true;
  if (validTarget) {
    const { validRounds } = c.result.v9;
    need(validRounds === validTarget, `Chỉ có ${validRounds}/${validTarget} vòng hợp lệ sau ${plan.length} vòng`);
    return false;
  }
  const missing = trials.find(t => t.status !== 'PASS');
  need(!missing, missing?.reason ?? 'Thiếu bằng chứng V9');
  return false;
}
