import { createHash, randomBytes } from 'node:crypto';
import { clean, runDelay, Missing, need } from './common.mjs';
import { appPid, captureDeviceExitEvidence, captureLog, deviceClock, deviceLogdDisabled, markLog } from './android-exit.mjs';
import { goHome } from './android-home.mjs';
import { installHelper } from './ax-hold.mjs';
import { alert, retentionForm, verifyRetention } from './retention.mjs';
import { bounds, classifyTheme, find, logEntry, settingsTheme, v9Summary } from './measure.mjs';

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

function timing(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 'chưa đo';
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

function readPoll(lines, sent, done) {
  const polls = lines.filter(s => s.startsWith('ASH_V9_POLL '));
  if (polls.length !== 1) return;
  const [, back, count, ...times] = polls[0].split(' ');
  if (back !== sent || times.length < 2 || count !== String(times.length) ||
      !times.every(t => /^\d+$/.test(t))) return;
  const ns = times.map(BigInt);
  if (ns[0] < BigInt(done) || ns.at(-1) - BigInt(done) > BigInt(backPauseMs) * 1000000n) return;
  // Khoảng lớn nhất giữa hai lần đọc xong, kể cả khi dumpsys chậm hơn mục tiêu 50 ms.
  let max = 0n;
  for (let i = 1; i < ns.length; i++) {
    const gap = ns[i] - ns[i-1];
    if (gap <= 0n) return;
    if (gap > max) max = gap;
  }
  return { observed:times.at(-2), confirmed:times.at(-1), samples:times.length, periodMs:Number(max)/1e6 };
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

export function fsrsDue(nodes) {
  const remaining = find(nodes, /^Còn \d+ thẻ$/);
  if (remaining) return Number(remaining.label.match(/\d+/)[0]);
  if (find(nodes, /^Ôn tập \(0\)$/) && find(nodes, /^Đã ôn xong các thẻ đến hạn$/)) return 0;
  throw new Missing('Thiếu số thẻ FSRS đến hạn');
}

async function review(a) {
  await a.tap(/^(Thẻ|Thẻ ghi nhớ)$/);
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
  const label = count === 1 ? 'Đã ôn xong các thẻ đến hạn' : 'Còn ' + (count-1) + ' thẻ';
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
      const output = input(...xy, trial.op, Buffer.from(action.label).toString('base64url'), expected);
      Object.assign(trial, parseFast(output));
      trial.tap = stamp(output, 'TAP');
      trial.backs = [stamp(output, 'BACK')];
      const ns = trial.elapsedRealtimeNs;
      need(ns.tap === trial.tap.sent && ns.back === trial.backs[0].sent && ns.done === trial.backs[0].done,
        'Mốc AX và Back không khớp');
      const { hits, observedMs: ms, attempt } = trial;
      const confirmed = ms != null && hits === expected;
      const source = trial.op === 'highlight' ? 'Mở highlight · cùng đoạn trích' : action.label;
      trial.signal = { source, expected, hits, confirmed, ms, attempt };
      if (!confirmed) trial.reason = ms == null ? 'Không đọc được tín hiệu AX trước Back trong 440 ms'
        : `Thiếu tín hiệu lưu ${trial.op} trước Back (${hits}/${expected} node)`;
      if (trial.op === 'theme' && confirmed) trial.appliedTheme = trial.chosen;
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
    await exitByBack(a, trial, pause, input);
    if (a.usb) {
      const measured = deviceBackTiming(trial.tap,trial.backs);
      if (measured) Object.assign(trial,measured);
    }
    await a.start();
    reopenedPid = appPid(a);
    await goHome(a,c,pause);
    c.shot(key + '-reopened', await verify(a, trial));
  } catch (e) { failure = e; }
  if (!a.stopped?.()) {
    try {
      const ev = a.usb && typeof a.verifyDevice === 'function'
        ? captureDeviceExitEvidence(a, c, key, trial, mark, pid, reopenedPid, since)
        : { log: captureLog(a, c, key, trial, mark, pid, reopenedPid), logdDisabled: false, exitCrash: false, pidChanged: Boolean(reopenedPid && reopenedPid !== pid) };
      if (ev.logdDisabled) {
        const crash = ev.exitCrash || ev.pidChanged;
        trial.abort = crash ? true : trial.crashEvidence?.status === 'PASS' ? false : null;
        if (!trial.lastBackToExitMs) trial.reason ??= 'NOT_TESTED · thiếu hai mẫu Activity sau Back cuối';
        if (!crash && trial.abort === null) trial.reason ??= trial.crashEvidence?.reason ?? 'Thiếu bằng chứng crash';
      } else {
        const { logcat } = trial;
        need(logcat.lines > 0, 'Thiếu dòng logcat thuộc gói hoặc PID QA');
        logcat.pidChanged = !!reopenedPid && reopenedPid !== pid;
        trial.abort = !!(logcat.FORTIFY || logcat.fatal || logcat.died || logcat.pidChanged);
        if (trial.backExited) Object.assign(trial, exitTiming(ev.log, trial.tap, trial.backs));
      }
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

export async function runV9(a, c, repeat, ops = ['theme'], { validTarget, pause = ms => runDelay(a.run,ms), input } = {}) {
  const trials = [];
  const plan = Array.from({ length: validTarget ?? repeat }, (_, i) => ops[i % ops.length]);
  let helper;
  input ??= (...args) => (helper ??= installHelper(a, 'V9Back')).run(a.name, ...args);
  try {
    for (let round = 1; round <= plan.length; round++) {
      const op = plan[round-1];
      for (const mode of op === 'theme' ? ['fast','control'] : ['fast']) {
        const key = (op === 'theme' ? '' : op + '-') + mode + '-' + round;
        const trial = { round, op, mode, wait: mode === 'fast' ? 0 : 15000,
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
            trial.timing = timing(trial.lastBackToExitMs);
            if (trial.timing !== 'đạt ngưỡng nhắm') trial.reason ??= 'Back nhanh · ' + trial.timing;
          }
          if (op === 'highlight' && trial.lostChange) c.result.p0 = true;
          const hasEvidence = trial.logcat?.lines > 0 || trial.crashEvidence?.status === 'PASS';
          const loss = trial.lostChange && (hasEvidence || trial.logcatStatus === deviceLogdDisabled);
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
