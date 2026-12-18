import { createHash, randomBytes } from 'node:crypto';
import { clean, delay, Missing, need } from './common.mjs';
import { appPid, captureLog, markLog } from './android-exit.mjs';
import { installHelper } from './ax-hold.mjs';
import { alert, retentionForm, verifyRetention } from './retention.mjs';
import { bounds, classifyTheme, find, settingsTheme, v9Summary } from './measure.mjs';

export function v9Operations(flags, repeat) {
  const args = flags.filter(f => f.startsWith('--v9-ops='));
  const ops = (args[0]?.slice('--v9-ops='.length) ?? 'theme').toLowerCase().split(',');
  need(args.length <= 1 && ops.length === new Set(ops).size &&
    ops.every(op => ['theme','highlight','fsrs'].includes(op)), 'Sai hoặc trùng V9Ops');
  need(repeat >= ops.length, 'Repeat phải đủ một vòng cho mỗi thao tác V9Ops');
  return ops;
}

function timing(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 'chưa đo';
  return ms > 1000 ? 'không hợp lệ' : ms > 500 ? 'ngoài ngưỡng nhắm' : 'đạt ngưỡng nhắm';
}

// Giữ ns gốc dạng chuỗi. Trừ trước khi chuyển sang Number để không mất độ chính xác.
export function parseFast(output) {
  const rows = output.split(/\r?\n/).filter(s => s.startsWith('ASH_V9 '));
  need(rows.length === 1 && /^ASH_V9 (?:\d+ ){6}(?:-1|\d+)$/.test(rows[0]), 'Thiếu hoặc sai mốc V9');
  const [, tap, capture, captured, observed, back, done, hits] = rows[0].split(' ');
  const [t, a, b, o, k, d] = [tap,capture,captured,observed,back,done].map(BigInt);
  const timeout = a === 0n && b === 0n && o === 0n && hits === '-1';
  need(t < k && k <= d && (timeout || (t < a && a < b && b <= o && o < k)),
    'Ảnh hoặc tín hiệu V9 không nằm trước Back');
  const ms = n => Number(n - t) / 1e6;
  return { elapsedRealtimeNs: { tap, capture, captured, observed, back, done },
    captureStartMs: timeout ? null : ms(a), capturedMs: timeout ? null : ms(b),
    observedMs: timeout ? null : ms(o), lastActionToBackMs: ms(k),
    backDoneMs: ms(d), hits: Number(hits) };
}

function fastBack(a, helper, trial, { save, label }) {
  const [l,t,r,b] = save;
  const x = Math.floor((l+r)/2), y = Math.floor((t+b)/2);
  need(x >= 0 && x < a.info.width && y >= 0 && y < a.info.height, 'Sai tọa độ V9');
  const file = helper.remote + '/frame.png';
  try {
    const output = helper.run(a.name, x, y, file, trial.op, Buffer.from(label ?? 'theme').toString('base64url'));
    Object.assign(trial, parseFast(output));
    if (trial.capturedMs === null) return null;
    return a.adb(['exec-out','cat',file], true);
  } finally { a.shell('rm','-f',file); }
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
    const save = bounds(await a.dump(), /^Sáng$/);
    const before = a.png();
    trial.original = settingsTheme(before).theme;
    need(trial.original === 'dark', 'Thiếu nền tối ban đầu');
    trial.chosen = 'ivory';
    return { save, before };
  }
  const id = 'qav' + randomBytes(5).toString('hex');
  if (trial.op === 'highlight') {
    const { save, count, pinsBefore, label } = await retentionForm(a, 'highlight', id);
    Object.assign(trial, { id, count, pinsBefore });
    return { save, label, before: a.png() };
  }
  let nodes = await review(a);
  // Seed audit chỉ có bốn thẻ đến hạn. Khi hết, tạo đúng một thẻ Basic qua UI.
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

async function measureBack(a, c, key, trial, pause, fast) {
  if (a.active()) await a.exit();
  await a.start();
  const action = await prepare(a, trial, pause);
  c.shot(key + '-before', action.before);
  need(a.active(), 'App không ở foreground trước thao tác V9');
  const pid = appPid(a), mark = markLog(a);
  let reopenedPid;
  try {
    let frame;
    if (trial.mode === 'fast') {
      frame = fast(trial, action);
      if (!frame) {
        trial.reason = 'Không thu đủ ảnh và tín hiệu trước Back trong 440 ms';
        trial.signal = { confirmed: false };
      } else if (trial.op === 'theme') {
        const sample = settingsTheme(frame);
        trial.samples = [{ ...sample, ms: trial.capturedMs }];
        trial.appliedTheme = sample.theme;
      } else {
        const expected = trial.op === 'highlight' ? trial.pinsBefore + 1 : 1;
        trial.signal = { expected, hits: trial.hits, confirmed: trial.hits === expected, ms: trial.observedMs };
      }
    } else {
      const start = performance.now();
      a.tapXY(action.save);
      await pause(trial.wait);
      const sample = captureTheme(a, start);
      trial.lastActionToBackMs = performance.now() - start;
      a.back();
      trial.backDoneMs = performance.now() - start;
      frame = sample.frame;
      trial.samples = sample.samples;
      trial.appliedTheme = sample.appliedTheme;
    }
    if (frame) c.shot(key + '-applied', frame);
    await pause(2400);
    trial.backExited = !a.active();
    need(trial.backExited, 'Sau một Back app vẫn ở foreground, có thể chỉ đóng overlay');
    await a.start();
    reopenedPid = appPid(a);
    c.shot(key + '-reopened', await verify(a, trial));
  } finally {
    captureLog(a,c,key,trial,mark,pid,reopenedPid);
    const { logcat } = trial;
    logcat.pidChanged = !!reopenedPid && reopenedPid !== pid;
    trial.abort = !!(logcat.FORTIFY || logcat.fatal || logcat.died || logcat.pidChanged);
  }
  need(!trial.reason, trial.reason);
  if (trial.op === 'theme') {
    need(trial.appliedTheme === trial.chosen, 'Không xác minh được đổi theme trước Back');
    need(trial.reopened, 'Không xác minh được nền Cài đặt khi mở lại');
    if (trial.reopened === 'ivory') {
      await a.tap(/^Tối$/);
      await pause(15000);
    }
  } else {
    need(trial.signal.confirmed, 'Thiếu tín hiệu lưu ' + trial.op + ' trước Back');
    need(trial.lostChange !== null, 'Thiếu bằng chứng mở lại ' + trial.op);
  }
}

export async function runV9(a, c, repeat, ops = ['theme'], pause = delay, fast) {
  const trials = [];
  let helper;
  if (!fast) {
    fast = (trial, action) => fastBack(a, helper ??= installHelper(a, 'V9Back'), trial, action);
  }
  try {
    for (let round = 1; round <= repeat; round++) {
      const op = ops[(round-1) % ops.length];
      for (const mode of op === 'theme' ? ['fast','control'] : ['fast']) {
        const key = (op === 'theme' ? '' : op + '-') + mode + '-' + round;
        const trial = { round, op, mode, wait: mode === 'fast' ? 300 : 15000,
          abort: null, lostChange: null, backExited: null };
        try {
          await measureBack(a, c, key, trial, pause, fast);
        } catch (e) {
          trial.reason = clean(e);
          if (!(e instanceof Missing)) throw e;
        } finally {
          trial.toBackMs = trial.lastActionToBackMs;
          if (mode === 'fast') {
            trial.timing = timing(trial.lastActionToBackMs);
            if (trial.timing !== 'đạt ngưỡng nhắm') trial.reason ??= 'Back nhanh · ' + trial.timing;
          }
          trial.status = trial.abort || trial.lostChange || trial.logcat?.ANR ? 'PRODUCT_BUG_REPRODUCED'
            : trial.reason || trial.abort !== false || trial.lostChange !== false ? 'NOT_TESTED' : 'PASS';
          trials.push(trial);
          c.result.v9 = v9Summary(trials, repeat, ops);
          if (op === 'highlight' && trial.lostChange) c.result.p0 = true;
          c.step(key, trial);
        }
        if (c.result.p0) {
          c.step(alert, { key, id: trial.id });
          return true;
        }
      }
    }
  } finally { helper?.close(); }
  if (trials.some(t => t.status === 'PRODUCT_BUG_REPRODUCED')) return true;
  const missing = trials.find(t => t.status !== 'PASS');
  need(!missing, missing?.reason ?? 'Thiếu bằng chứng V9');
  return false;
}
