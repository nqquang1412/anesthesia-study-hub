import { delay, need } from '../shared/common.mjs';
import { qaPkg } from './android-host.mjs';
import { find } from '../shared/measure.mjs';

// phoneL không hiện mã câu. Khớp toàn bộ stem duy nhất trong ZIP synthetic đã ghim SHA.
const stem = 'Bệnh nhân nam 58 tuổi, BMI 36, ngáy to, cổ ngắn, há miệng 2,5 cm. Yếu tố nào gợi ý khó thông khí qua mask rõ nhất?';
const original = 'Đánh giá FSRS-5 sau câu hỏi';
const current = 'Mức nhớ FSRS-5 cho câu này';
const names = ['Lại','Khó','Tốt','Dễ'];
const normalize = text => text.replace(/\s+/g, ' ').trim();
const interval = /^(Lại|Khó|Tốt|Dễ) (\d+) (phút|giờ|ngày|tháng|năm)$/;

// Trên WebView mới, ô chọn câu có thể chỉ xuất text của option đang chọn.
// Không dùng một nút bất kỳ của thanh điều hướng làm vị trí hiện tại.
export function activeQuestion(nodes, ordinal, total) {
  const hits = nodes.filter(n => n.visible && (
    /^Câu [1-9]\d*\/[1-9]\d*(?:$|, )/.test(n.label) ||
    (n.clickable && ['View','Spinner','ComboBox'].includes(n.cls) &&
      /^Câu [1-9]\d*: (?:Chưa trả lời|Đã trả lời(?: \(nháp\))?|Đang nháp|Đúng|Sai|Bỏ trống|Đã khóa)(?:, Đã gắn cờ)?$/.test(n.label))
  ));
  if (hits.length !== 1) return;
  const hit = hits[0];
  const [, position, count] = hit.label.match(/^Câu (\d+)(?:\/(\d+))?/);
  if ((ordinal && Number(position) !== ordinal) || (count && total && Number(count) !== total)) return;
  return hit;
}

export function firstAnswer(nodes) {
  const matches = nodes.filter(n => n.visible && n.clickable && n.parent === 'Các lựa chọn trả lời' &&
    /^(?:A\s|Phương án A:\s)/.test(n.label));
  return matches.length === 1 ? matches[0] : undefined;
}

export function fsrsDock(nodes) {
  const groups = nodes.filter(n => n.visible && [original,current].includes(n.label));
  need(groups.length === 1, 'Thiếu hoặc trùng nhóm FSRS-5 Gia sư');
  const group = groups[0].label;
  const buttons = nodes.filter(n => n.visible && n.clickable && n.parent === group &&
    ['Button','ToggleButton'].includes(n.cls));
  const labels = buttons.map(n => normalize(n.label).replace(/^[1-4]\s*·?\s*/, ''));
  need(labels.length === 4 && names.every((name,i) => labels[i].match(interval)?.[1] === name),
    'Thiếu bốn nhãn và khoảng ôn FSRS-5');
  const status = nodes.filter(n => n.visible && /^Đã lưu/.test(n.label)).map(n => normalize(n.label));
  // SavedRatingAnnouncement lặp lại nguyên văn lịch cho trình đọc màn hình trong 3 giây.
  need(status.length <= 2 && new Set(status).size <= 1, 'Nhiều dòng lịch đã lưu không nhất quán');
  return { group, labels, buttons, status: status[0] ?? null };
}

export function savedSchedule(label, status, today) {
  const [, rating, amount, unit] = need(label.match(interval), 'Thiếu nhãn trước khi chấm');
  need(/^\d{4}-\d\d-\d\d$/.test(today), 'Sai mốc ngày AVD hoặc khoảng ôn');
  const unitMinutes = { phút:1, giờ:60, ngày:1440, tháng:43200, năm:525600 };
  const full = status?.match(/^Đã lưu: (Tốt|Dễ)(?:, | · )ôn lại sau ([1-9]\d*) ngày — (.+)$/);
  if (full) {
    need(full[1] === rating, 'Thiếu lịch đã lưu đúng mức ' + rating);
    const days = Number(full[2]);
    need(days <= 36500, 'Sai mốc ngày AVD hoặc khoảng ôn');
    const due = new Date(today + 'T00:00:00Z');
    due.setUTCDate(due.getUTCDate() + days);
    const date = due.toLocaleDateString('vi-VN', {
      timeZone: 'UTC', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric',
    });
    const expected = Math.round(days * 1440 / unitMinutes[unit]);
    return { days, today, expectedDate: date, dateMatch: full[3].toLocaleLowerCase('vi-VN') === date.toLocaleLowerCase('vi-VN'),
      labelMatch: Math.abs(expected - Number(amount)) <= 1 };
  }
  const compact = status?.match(/^Đã lưu, ôn lại (\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  need(compact, 'Thiếu lịch đã lưu đúng mức ' + rating);
  const [todayYear] = today.split('-').map(Number);
  const due = new Date(Date.UTC(compact[3] ? Number(compact[3]) : todayYear, Number(compact[2]) - 1, Number(compact[1])));
  const base = new Date(today + 'T00:00:00Z');
  const days = Math.round((due.getTime() - base.getTime()) / 86_400_000);
  need(days >= 1 && days <= 36500, 'Sai mốc ngày AVD hoặc khoảng ôn');
  const expected = Math.round(days * 1440 / unitMinutes[unit]);
  const expectedDate = due.toLocaleDateString('vi-VN', {
    timeZone: 'UTC', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric',
  });
  return { days, today, expectedDate, dateMatch: true, labelMatch: Math.abs(expected - Number(amount)) <= 1 };
}

export async function setupButton(a, rx, pause, parent) {
  for (let i = 0; i <= 14; i++) {
    const nodes = await a.dump();
    // RM-01 mở hộp xác nhận "Rời phiên Gia sư?" khi bấm "Về Thiết lập" trong phiên đã có tiến độ.
    if (find(nodes, /^Rời phiên Gia sư\?$/)) {
      const accept = nodes.find(n => n.visible && n.clickable && n.cls === 'Button' && n.label === 'Về thiết lập')
        ?? nodes.find(n => n.visible && n.clickable && n.label === 'Về thiết lập');
      need(accept, 'Thiếu nút Về thiết lập trong hộp xác nhận Rời phiên Gia sư?');
      a.tapXY(accept.b);
      await pause(750);
      continue;
    }
    const w = a.info?.width ?? 1080;
    const h = a.info?.height ?? 2400;
    const minY = Math.round(h * 0.10);
    const maxY = Math.round(h * 0.9075);
    const wanted = n => rx.test(n.label) && (!parent || n.parent === parent);
    const hit = nodes.find(n => n.clickable && n.visible && wanted(n));
    if (hit && hit.b[1] >= minY && hit.b[3] <= maxY) {
      a.tapXY(hit.b);
      await pause(750);
      return;
    }
    need(i < 14, 'Thiếu nút Thiết lập · ' + rx.source);
    const index = nodes.findIndex(wanted);
    // Thanh tóm tắt luôn ghim dưới màn hình phoneL, kể cả lúc cả nhóm số
    // lượng còn ở dưới vùng nhìn. Chỉ lấy mốc trong phần cuộn của bộ lọc.
    const footer = nodes.findIndex((n,j) => j > index &&
      /^(?:Thiết lập phiên học mới|Tóm tắt phiên học|(?:Xem )?[Tt]óm tắt · |Bắt đầu phiên )/.test(n.label));
    const after = nodes.slice(index+1,footer < 0 ? undefined : footer);
    const above = hit ? hit.b[1] < minY : index >= 0 && after.some(n =>
      n.visible && n.b[1] >= minY && n.b[3] <= maxY && n.label);
    const x = Math.round(w * 0.5);
    const yTop = Math.round(h * 0.383);
    const yBot = Math.round(h * 0.7625);
    a.shell('input','swipe',x,above ? yTop : yBot,x,above ? yBot : yTop,480);
    await pause(550);
  }
}

async function submit(a, c, tag, pause) {
  const setup = await a.dump();
  if (find(setup, /^(Về )?Thiết lập$/)) await a.tap(/^(Về )?Thiết lập$/,setup);
  await setupButton(a,/^Bộ lọc$/,pause);
  await setupButton(a,/^Tất cả$/,pause,'Số lượng câu');
  await setupButton(a,/^Bắt đầu phiên Gia sư$/,pause);
  for (let index = 1; index <= 50; index++) {
    const nodes = await a.dump();
    const counter = activeQuestion(nodes,index)?.label;
    need(counter, 'Không xác nhận được vị trí trong phiên Gia sư');
    const code = find(nodes,/^QA-Q\d+$/);
    const hit = code ? code.label === 'QA-Q001' : nodes.some(n => n.visible && normalize(n.label) === stem);
    if (hit) {
      c.step(tag + '-question', { question:'QA-Q001', counter, identifiedBy:code ? 'external_id' : 'stem synthetic' });
      const option = firstAnswer(nodes);
      a.tapXY(need(option, 'Thiếu lựa chọn A của QA-Q001').b);
      await pause(600);
      const today = a.shell('date','+%Y-%m-%d');
      await a.tap(/^Kiểm tra$/);
      return today;
    }
    await a.tap(/^Câu tiếp$/,nodes);
  }
  need(false, 'Không thấy QA-Q001 trong seed');
}

export async function runV5(a, c, pause = delay) {
  need(a.name === qaPkg && (!a.usb || typeof a.verifyDevice === 'function'), 'V5 Android chỉ dùng w4qa đã xác minh có seed');
  if (a.usb) a.verifyDevice();
  if (!a.active()) await a.start();
  await a.tap(/^(?:Học|Bàn học)(?:$|\s+\d+\+?(?:,\s*\d+)?\s+đến hạn(?:,\s*Bàn học)?$)/);
  let bug = false, group;
  const capture = async key => {
    const bar = fsrsDock(await a.dump());
    group ??= bar.group;
    need(group === bar.group, 'Nhóm FSRS đã đổi');
    c.shot(key, a.png());
    return bar;
  };
  // Seed ở relearning. Dễ đưa thẻ vào review, sau đó mở phiên Gia sư mới.
  for (const tag of ['warmup','review']) {
    const today = await submit(a,c,tag,pause);
    let bar = await capture(tag + '-auto');
    const statusMethod = group === current;
    c.result.method = statusMethod ? 'UI · role=status và ngày AVD' : 'UI · đối chiếu nhãn trước/sau ghi đè';
    c.step(tag + '-auto', { group, labels:bar.labels, status:bar.status });
    for (const i of tag === 'warmup' ? [3] : [2,3]) {
      const before = bar.labels, key = tag + '-' + (i+1);
      a.tapXY(bar.buttons[i].b);
      await pause(850);
      bar = await capture(key);
      const drift = before.some((label,j) => label !== bar.labels[j]);
      const data = { rating:names[i], before, after:bar.labels, drift, status:bar.status };
      c.step(key, data);
      if (statusMethod) {
        need(a.shell('date','+%Y-%m-%d') === today, 'Ngày AVD đổi trong lúc chấm');
        const saved = savedSchedule(before[i],bar.status,today);
        c.step(key + '-saved', saved);
        bug ||= !saved.labelMatch || !saved.dateMatch;
      } else bug ||= drift;
    }
  }
  need(group === current || bug, 'Baseline không có lịch đã lưu và chưa quan sát được nhãn trôi');
  return bug;
}
