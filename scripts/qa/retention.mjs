import { randomBytes } from 'node:crypto';
import { PNG } from 'pngjs';
import { clean, delay, need, Missing } from './common.mjs';
import { bounds, find } from './measure.mjs';

export const alert = 'ĐỀ XUẤT NÂNG ASH-UX-002 LÊN P0';

// Chỉ nhận tín hiệu đóng form khi các điểm ảnh từng thay đổi bởi form
// đã trở về màn nền. Không tính thời gian giải mã PNG vào thao tác Back.
export function closed(base, editor, saved) {
  const [a,b,c] = [base,editor,saved].map(x => PNG.sync.read(x));
  need([b,c].every(x => x.width === a.width && x.height === a.height), 'Đổi kích thước khi lưu');
  let changed = 0, restored = 0;
  for (let y = Math.floor(a.height * .53); y < a.height * .94; y += 4) {
    for (let x = 4; x < a.width; x += 4) {
      const k = (y * a.width + x) * 4;
      const diff = other => Math.max(...[0,1,2].map(i => Math.abs(a.data[k+i] - other.data[k+i])));
      if (diff(b) > 25) {
        changed++;
        if (diff(c) < 15) restored++;
      }
    }
  }
  return { changed, restored, confirmed: changed > 500 && restored > changed * .8 };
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

async function form(a, kind, id) {
  if (kind === 'card') {
    const list = await a.manage();
    const count = cards(list);
    const base = a.png();
    await a.tap(/^Tạo thẻ mới$/,list);
    await a.tap(/^Thẻ cơ bản$/);
    const fields = n => n.filter(x => x.cls === 'EditText' && x.visible);
    const edited = await a.type(fields(await a.dump())[0], id);
    const ready = await a.type(fields(edited)[1], id + 'back');
    return { base, count, save: bounds(ready, /^Lưu thẻ$/) };
  }
  await a.reader();
  const { count, nodes } = await notes(a);
  await a.tap(/^Đóng mục lục$/,nodes);
  const base = a.png();
  const editor = await a.draft();
  const edits = editor.filter(n => n.cls === 'EditText' && n.visible && !n.label.match(/^\d+$/));
  need(edits.length === 2, 'Thiếu ô ghi chú hoặc thẻ thuật ngữ');
  const updated = await a.type(edits[kind === 'note' ? 0 : 1], id);
  if (kind === 'highlight') await a.tap(/^Thêm thẻ$/, updated);
  const ready = await a.dump();
  need(ready.some(n => n.label.toLowerCase().includes(id)), 'Chưa gắn mã QA');
  return { base, count, save: bounds(ready, /^Lưu highlight$/) };
}

async function verify(a, kind, id) {
  if (kind === 'card') {
    const list = await a.manage();
    const count = cards(list);
    await a.type(list.find(n => n.cls === 'EditText' && n.visible), id);
    await delay(600);
    const matches = await a.dump();
    const hit = matches.some(n => n.cls !== 'EditText' && n.label.toLowerCase().includes(id));
    if (hit) {
      await a.tap(/^Sửa thẻ /, matches);
      const fields = (await a.dump()).filter(n => n.cls === 'EditText').map(n => n.label.toLowerCase());
      return { count, found: fields.includes(id) && fields.includes(id + 'back'), complete: true };
    }
    return { count, found: false, complete: matches.some(n => /Không (tìm thấy|có thẻ)/.test(n.label)) };
  }
  await a.reader();
  const { count, rows } = await notes(a);
  return { count, found: rows.some(n => n.label.toLowerCase().includes(id)), complete: rows.length === count };
}

export async function retention(a, c) {
  const prefix = 'qa' + randomBytes(4).toString('hex');
  const trials = c.result.trials = ['highlight','note','card'].flatMap(kind =>
    Array.from({ length: 10 }, (_, i) => ({ kind, n: i + 1, status: 'NOT_TESTED', reason: 'Chưa chạy' })));
  for (const trial of trials) {
    const { kind, n } = trial;
    const key = kind + '-' + n;
    const id = prefix + kind + n;
    try {
      if (a.active()) await a.exit();
      await a.start();
      const { base, count, save } = await form(a, kind, id);
      const editor = a.png();
      c.shot(key + '-base', base);
      c.shot(key + '-editor', editor);
      const start = performance.now();
      a.tapXY(save);
      await delay(220);
      const frame = a.png();
      const observed = performance.now();
      a.back();
      const done = performance.now();
      c.shot(key + '-signal', frame);
      const signal = closed(base, editor, frame);
      Object.assign(trial, { id, count, signal, signalToBackMs: Math.ceil(done - observed),
        tapToBackMs: Math.ceil(done - start), aim500ms: done - start <= 500 });
      c.step(key + '-back', { signal, signalToBackMs: trial.signalToBackMs, tapToBackMs: trial.tapToBackMs });
      await delay(1400);
      need(!a.active(), 'Back chưa thoát ứng dụng');
      await a.start();
      const read = trial.reopened = await verify(a, kind, id);
      c.shot(key + '-reopened', a.png());
      c.step(key + '-reopened', read);
      need(signal.confirmed, 'Chưa xác nhận được tín hiệu đóng form sau lưu');
      if (!read.found && read.complete && read.count <= count) {
        trial.status = 'PRODUCT_BUG_REPRODUCED';
        trial.reason = alert;
        c.result.p0 = true;
        c.step(alert, { key, id });
        return true;
      }
      need(read.found && read.count === count + 1, 'Không đủ bằng chứng đối chiếu từng bản ghi');
      need(trial.tapToBackMs <= 1000, 'Cận trên từ Lưu tới Back > 1 s');
      trial.status = 'PASS';
      delete trial.reason;
    } catch (e) {
      trial.reason = clean(e);
      if (!(e instanceof Missing)) throw e;
      c.step(key + '-incomplete', { reason: trial.reason });
      // Không tạo tiếp bản ghi nếu chưa thể kiểm chứng thao tác lưu.
      if (!trial.reopened?.found) throw e;
    }
  }
  need(trials.every(t => t.status === 'PASS'), 'Chưa đủ 30 lượt đạt ngưỡng');
  return false;
}
