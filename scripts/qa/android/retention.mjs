import { randomBytes } from 'node:crypto';
import { clean, delay, need, Missing } from '../shared/common.mjs';
import { appPid } from './android-exit.mjs';
import { qaPkg } from './android-host.mjs';
import { bounds, find, overlap } from '../shared/measure.mjs';

export const alert = 'ĐỀ XUẤT NÂNG ASH-UX-002 LÊN P0';

// PdfPageCanvas tạo một nút lề cho mỗi highlight sau libraryCreateHighlight.
// Đếm cả nút ngoài viewport ở mốc trước để tránh nhầm khi reader đổi chiều cao.
function highlightTarget(reader, editor) {
  const close = editor.findIndex(n => n.label === 'Đóng khung ghi chú highlight');
  const quote = editor[close + 1];
  need(close >= 0 && quote?.cls === 'TextView' && quote.label, 'Thiếu đoạn trích highlight');
  const label = 'Mở highlight: ' + quote.label.slice(0, 48).trim();
  const pins = nodes => nodes.filter(n => n.cls === 'Button' && n.label === label);
  const before = pins(reader).length;
  const probe = nodes => {
    const after = pins(nodes);
    return { source: 'Mở highlight · cùng đoạn trích', before, after: after.length,
      confirmed: after.length === before + 1 && after.some(n => n.visible) };
  };
  return { label, pinsBefore: before, probe };
}

export function highlightProbe(reader, editor) {
  return highlightTarget(reader, editor).probe;
}

export function cardProbe(before, id) {
  return nodes => {
    const title = find(nodes, /^Quản lý thẻ \(\d+\)/);
    const after = title ? cards(nodes) : null;
    const front = nodes.some(n => n.cls === 'TextView' && n.label.toLowerCase() === id);
    return { source: 'Quản lý thẻ · số lượng và mã mặt trước', before, after, front,
      confirmed: after === before + 1 && front };
  };
}

export async function highlightSave(a, nodes) {
  for (let i = 0; i < 3; i++) {
    const bar = find(nodes, /^Điều hướng trang PDF$/);
    const save = find(nodes, /^Lưu highlight$/, 'Button');
    if (save?.clickable && (!bar || !overlap(save.b, bar.b))) return save.b;
    if (i === 2) break;
    // Thanh tua PDF nằm đè lên cuối sheet. Cuộn bên trong dialog rồi đọc lại bounds.
    const [l,t,r,b] = bounds(nodes, /^Tạo hoặc chỉnh sửa highlight và ghi chú lề$/, 'Dialog');
    const x = Math.round(l + (r-l) * .85);
    a.shell('input','swipe',x,Math.round(t + (b-t)*.7),x,Math.round(t + (b-t)*.25),350);
    await delay(450);
    nodes = await a.dump();
  }
  throw new Missing('Không thấy nút Lưu highlight ngoài thanh điều hướng PDF');
}

async function notes(a) {
  await a.tap(/^Hiện mục lục$/);
  await a.tap(/^Ghi chú \(/);
  const nodes = await a.dump();
  const count = Number(need(find(nodes, /^Ghi chú \(\d+\)/), 'Thiếu số ghi chú').label.match(/\d+/)[0]);
  const rows = nodes.filter(n => n.cls === 'Button' && / tr\. \d+/.test(n.label));
  return { nodes, rows, count };
}

function cards(nodes) {
  return Number(need(find(nodes, /^Quản lý thẻ \(\d+\)/), 'Thiếu số thẻ').label.match(/\d+/)[0]);
}

export async function retentionForm(a, kind, id, list) {
  if (kind === 'card') {
    list ??= await a.manage();
    const count = cards(list);
    const base = a.png();
    await a.tap(/^Tạo thẻ mới$/,list);
    await a.tap(/^Thẻ cơ bản$/);
    const fields = n => n.filter(x => x.cls === 'EditText' && x.visible);
    const edited = await a.type(fields(await a.dump())[0], id);
    const ready = await a.type(fields(edited)[1], id + 'back');
    return { base, count, save: bounds(ready, /^Lưu thẻ$/), probe: cardProbe(count, id) };
  }
  await a.reader();
  const { count, nodes } = await notes(a);
  await a.tap(/^Đóng mục lục$/,nodes);
  const reader = await a.dump();
  const base = a.png();
  const editor = await a.draft();
  const target = highlightTarget(reader, editor);
  const edits = editor.filter(n => n.cls === 'EditText' && n.visible && !n.label.match(/^\d+$/));
  need(edits.length === 2, 'Thiếu ô ghi chú hoặc thẻ thuật ngữ');
  const updated = await a.type(edits[kind === 'note' ? 0 : 1], id);
  if (kind === 'highlight') await a.tap(/^Thêm thẻ$/, updated);
  const ready = await a.dump();
  const field = kind === 'note' ? 'EditText' : 'Button';
  need(ready.some(n => n.cls === field && n.label.toLowerCase().includes(id)), 'Chưa gắn mã QA');
  return { base, count, save: await highlightSave(a, ready), ...target };
}

export async function verifyRetention(a, kind, id) {
  if (kind === 'card') {
    const list = await a.manage();
    const count = cards(list);
    await a.type(list.find(n => n.cls === 'EditText' && n.visible), id);
    await delay(600);
    const matches = await a.dump();
    const hit = matches.some(n => n.cls !== 'EditText' && n.label.toLowerCase().includes(id));
    if (hit) {
      await a.tap(/^Sửa thẻ:? /, matches); // RM-12: "Sửa thẻ: <tóm tắt>"
      const fields = (await a.dump()).filter(n => n.cls === 'EditText').map(n => n.label.toLowerCase());
      return { count, found: fields.includes(id) && fields.includes(id + 'back'), complete: true };
    }
    return { count, found: false, complete: matches.some(n => /Không (tìm thấy|có thẻ)/.test(n.label)) };
  }
  await a.reader();
  const { count, rows } = await notes(a);
  return { count, found: rows.some(n => n.label.toLowerCase().includes(id)), complete: rows.length === count };
}

export async function observeSave(a, trial, save, probe, now = () => performance.now()) {
  const start = now();
  a.tapXY(save);
  for (let attempt = 1; attempt <= 3; attempt++) {
    const nodes = await a.dump();
    const observed = now();
    const signal = trial.signal = { ...probe(nodes), attempt };
    if (!signal.confirmed) continue;
    const isRealDevice = Boolean(a.usb && typeof a.verifyDevice === 'function');
    let frame = null;
    if (isRealDevice) {
      a.back();
      trial.signalFrame = 'SKIPPED_REAL_DEVICE_LATENCY';
    } else {
      frame = a.png();
      a.back();
    }
    const done = now();
    Object.assign(trial, { tapToSignalMs: Math.ceil(observed - start),
      signalToBackMs: Math.ceil(done - observed), tapToBackMs: Math.ceil(done - start),
      aim500ms: done - observed <= 500 });
    return frame;
  }
  throw new Missing(trial.kind + ': không có tín hiệu lưu quan sát được');
}

export function trialSummary(trials) {
  return Object.entries(Object.groupBy(trials, t => t.kind)).map(([kind, group]) => {
    const passed = group.filter(t => t.status === 'PASS').length;
    const bug = group.find(t => t.status === 'PRODUCT_BUG_REPRODUCED');
    const missing = group.find(t => t.status === 'NOT_TESTED');
    const status = bug?.status ?? missing?.status ?? 'PASS';
    const reason = missing?.reason ?? '';
    const detail = reason.startsWith(kind + ':') ? reason : kind + ': ' + reason;
    return { kind, passed, total: group.length, status,
      ...(status === 'NOT_TESTED' && { reason: detail }) };
  });
}

export async function runTrials(c, runOne) {
  const trials = c.result.trials = ['highlight','note','card'].flatMap(kind =>
    Array.from({ length: 10 }, (_, i) => ({ kind, n: i + 1, status: 'NOT_TESTED', reason: 'Chưa chạy' })));
  const blocked = new Map();
  for (const trial of trials) {
    const { kind, n } = trial;
    const key = kind + '-' + n;
    if (blocked.has(kind)) {
      trial.reason = blocked.get(kind);
      continue;
    }
    try {
      await runOne(trial, key);
      need(trial.signal?.confirmed, kind + ': không có tín hiệu lưu quan sát được');
      need(trial.signalToBackMs <= 1000, 'Từ tín hiệu lưu tới Back > 1 s');
      const { reopened: read, count, id } = trial;
      if (!read.found && read.complete && read.count <= count) {
        trial.status = 'PRODUCT_BUG_REPRODUCED';
        trial.reason = alert;
        c.result.p0 = true;
        c.step(alert, { key, id });
        return true;
      }
      need(read.found && read.count === count + 1, 'Không đủ bằng chứng đối chiếu từng bản ghi');
      trial.status = 'PASS';
      delete trial.reason;
    } catch (e) {
      trial.reason = clean(e);
      if (!(e instanceof Missing)) throw e;
      c.step(key + '-incomplete', { reason: trial.reason });
      // Không tạo thêm bản ghi cùng loại nếu chưa đối chiếu được bản vừa lưu.
      if (!trial.reopened?.found) blocked.set(kind, trial.reason);
    }
  }
  const missing = trialSummary(trials).filter(t => t.status === 'NOT_TESTED').map(t => t.reason);
  need(!missing.length, missing.join(' · '));
  return false;
}

export async function exitAppForRetention(a, trial, pause = delay) {
  // observeSave đã gửi Back đầu tiên (signalToBackMs tính từ Back này).
  // Sau RM-01, Back lùi từng lớp nên lặp tối đa 6 lần như V9 cho tới khi rời Activity.
  trial.backs = 1;
  for (let i = 0; i < 6; i++) {
    await pause(800);
    trial.backExited = !a.active();
    if (trial.backExited) break;
    if (trial.backs >= 6) break;
    a.assertForeground();
    a.back();
    trial.backs++;
  }
  need(trial.backExited, 'Back chưa thoát ứng dụng');
  trial.activityExitedAt = Date.now();
  await pause(1000);
  trial.backExited = !a.active();
  need(trial.backExited, 'App trở lại foreground trước khi mở lại');
  // Sau RM-02 tiến trình vẫn sống sau Back. Chỉ force-stop trên gói QA .w4qa để mở lại lạnh từ đĩa.
  if (a.name === qaPkg && a.name.endsWith('.w4qa') && (!a.usb || typeof a.verifyDevice === 'function')) {
    if (a.usb) a.verifyDevice();
    else if (a.ownsPort) need(a.ownsPort(), 'Mất PID giữ cổng AVD trước force-stop');
    a.shell('am', 'force-stop', a.name);
    await pause(1000);
    need(!a.active(), 'force-stop chưa dừng gói QA');
    trial.reopenMode = 'cold';
    return;
  }
  trial.reopenMode = 'warm';
  throw new Missing('H-002 chỉ force-stop trên gói QA .w4qa; mở lại ấm chưa kết luận độ bền');
}

export async function retention(a, c, pause = delay) {
  const prefix = 'qa' + randomBytes(4).toString('hex');
  return runTrials(c, async (trial, key) => {
    const { kind, n } = trial;
    const id = trial.id = prefix + kind + n;
    if (a.active()) await a.exit();
    await a.start();
    const pidBefore = appPid(a);
    const { base, count, save, probe } = await retentionForm(a, kind, id);
    trial.count = count;
    c.shot(key + '-base', base);
    c.shot(key + '-editor', a.png());
    let frame;
    try {
      frame = await observeSave(a, trial, save, probe);
    } catch (e) {
      if (e instanceof Missing && a.active()) c.shot(key + '-unconfirmed', a.png());
      throw e;
    }
    if (frame) c.shot(key + '-signal', frame);
    await exitAppForRetention(a, trial, pause);
    const { signal, tapToSignalMs, signalToBackMs, tapToBackMs, backs, activityExitedAt, reopenMode } = trial;
    c.step(key + '-back', { signal, tapToSignalMs, signalToBackMs, tapToBackMs, backs, activityExitedAt, reopenMode });
    await a.start();
    const pidAfter = appPid(a);
    trial.pidChanged = Boolean(pidBefore && pidAfter && pidAfter !== pidBefore);
    need(trial.pidChanged, 'PID không đổi sau force-stop — chưa xác minh khởi động lạnh');
    trial.reopened = await verifyRetention(a, kind, id);
    c.shot(key + '-reopened', a.png());
    c.step(key + '-reopened', { ...trial.reopened, reopenMode: trial.reopenMode, pidChanged: trial.pidChanged });
  });
}
