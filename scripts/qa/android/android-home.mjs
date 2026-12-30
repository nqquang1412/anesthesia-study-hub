import { clean, delay, Missing, need } from '../shared/common.mjs';
import { find, osceNavRx } from '../shared/measure.mjs';

const nav = 'Điều hướng di động';
const bar = 'Thanh tiêu đề di động';
export const homeLabel = /^(?:Hôm nay|Tổng quan)$/;
export const homeTitleLabel = /^(?:ASH|Hôm nay|Tổng quan)$/;
const maxSteps = 7;
const highlight = /^Tạo hoặc chỉnh sửa highlight và ghi chú lề$/;
const closeNote = /^Đóng khung ghi chú highlight$/;
const close = /^Đóng(?:\s|$|…)/;
const button = (nodes, rx, parent) => nodes.find(n => n.visible && n.clickable && n.cls !== 'EditText' &&
  (!parent || n.parent === parent) && (rx.test(n.label) || rx.test(n.desc)));

export async function openResources(a, pause, section) {
  const handbook = /^Sổ tay$/;
  const target = nodes => (section === 'handbook' && button(nodes, handbook)) || button(nodes, osceNavRx);
  const nodes = await a.dump();
  let item = target(nodes);
  if (!item) {
    await a.tap(/^Thêm$/, nodes);
    item = target(await a.dump());
  }
  need(item, 'Thiếu mục điều hướng học liệu');
  a.tapXY(item.b);
  await pause(650);
  // Trên màn hình hẹp hoặc bản cũ, Sổ tay là tab nằm trong OSCE.
  if (section === 'handbook' && !handbook.test(item.label) && !handbook.test(item.desc)) {
    await a.tap(handbook);
  }
}

export function dashboard(nodes) {
  const title = nodes.find(n => n.visible && n.cls === 'TextView' && n.parent === bar);
  if (title) return homeTitleLabel.test(title.label);
  return nodes.some(n => n.visible && n.cls !== 'Button' && n.parent !== nav &&
    /^(Hôm nay|Việc hôm nay|Tổng quan học tập|Hàng đợi ôn tập FSRS hôm nay)$/.test(n.label));
}

// Chỉ lưu trường cấu trúc và nhãn điều hướng cố định của gói đã lọc trong parse().
function navigationXml(nodes) {
  const safe = /^(ASH|Hôm nay|Việc hôm nay|Tổng quan|Tổng quan học tập|Hàng đợi ôn tập FSRS hôm nay|Cài đặt|Đóng Cài đặt|Điều hướng di động|Thanh điều hướng chính|Thanh tiêu đề di động|Hiển thị|Thêm|Thêm mục điều hướng|Đóng điều hướng|Về tủ sách|Về kho thẻ|Thiết lập|Đóng khung ghi chú highlight|Hủy|Lưu và rời|Bỏ thay đổi|Rời phiên Gia sư\?|Ở lại|Về thiết lập|Đã khôi phục 7 tệp\.?)$/;
  const label = s => safe.test(s) ? s : '[ẩn]';
  return ['<hierarchy>', ...nodes.map(n => {
    const cls = /^\w+$/.test(n.cls) ? n.cls : 'View';
    const b = Array.isArray(n.b) && n.b.every(Number.isFinite) ? n.b.join(',') : '';
    return `  <node class="${cls}" text="${label(n.label)}" parent="${label(n.parent)}" bounds="${b}" clickable="${!!n.clickable}"/>`;
  }), '</hierarchy>', ''].join('\n');
}

export class UiError extends Error {}

async function readScreen(a) {
  try { return await a.dump(); }
  catch (e) {
    if (!(e instanceof Missing)) throw e;
    return a.dump();
  }
}

export async function uiFailure(a, c, key, reason, nodes) {
  if (!a.stopped?.()) {
    try {
      a.assertForeground();
      c.shot(key,a.png());
    } catch (e) { reason += ' · Không lưu được ảnh · ' + clean(e); }
    try {
      a.assertForeground();
      c.xml(key,navigationXml(nodes ?? await readScreen(a)));
    } catch (e) { reason += ' · Không lưu được XML · ' + clean(e); }
  }
  return new UiError(reason);
}

function noteExit(nodes, dialog, allowDraft) {
  const start = nodes.findIndex(n => highlight.test(n.label) || closeNote.test(n.label));
  if (start < 0 || (dialog && nodes.indexOf(dialog) > start)) return;
  const sheet = nodes.slice(start);
  // Ô ghi chú đứng trước ô thẻ. Không dùng mã ở ô khác hoặc nhãn đã trim để cho phép bỏ nháp.
  const fields = sheet.filter(n => n.cls === 'EditText');
  const [note, tag] = fields;
  const save = sheet.findIndex(n => n.label === 'Lưu highlight');
  const add = sheet.findIndex(n => n.label === 'Thêm thẻ');
  if (fields.length !== 2 || save < sheet.indexOf(tag) || (add >= 0 && add < sheet.indexOf(tag)) ||
      (note.visible && tag.visible && note.b[1] > tag.b[1]) ||
      /thẻ thuật ngữ/i.test(note.desc || '') || /ghi chú lề/i.test(tag.desc || '')) {
    throw new Error('Chưa xác minh thứ tự hai ô ghi chú và thẻ');
  }
  const value = note.value ?? note.label;
  const synthetic = allowDraft && /^(?:qaime|QA-[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*)$/.test(value);
  if ((value && !synthetic) || (tag.value ?? tag.label)) throw new Error('Chưa xác minh nháp ghi chú QA');
  // WebView có thể báo bounds khác 0 cho nút đã cuộn ra ngoài sheet.
  const inside = sheet.filter(n => !dialog || (n.b[0] >= dialog.b[0] && n.b[1] >= dialog.b[1] &&
    n.b[2] <= dialog.b[2] && n.b[3] <= dialog.b[3]));
  const hit = button(inside,/^Hủy$/) ?? button(inside,closeNote);
  return { hit, synthetic };
}

// Không dùng Back để dò màn. Chỉ lùi khi lớp phủ không còn nút UI.
export async function goHome(a, c, pause = delay, closeKeyboard) {
  let nodes, openedMore = false, backed = false, dismissingNote = false, revealedReader = false;
  try {
    if (closeKeyboard) await closeKeyboard(a,pause);
    for (let step = 0; step <= maxSteps; step++) {
      nodes = await readScreen(a);
      const dialog = nodes.findLast(n => n.visible && n.cls === 'Dialog');
      const justDismissed = dismissingNote;
      dismissingNote = false;
      const overlay = dialog ? nodes.slice(nodes.indexOf(dialog)) : nodes;
      const prompt = find(overlay,/^Bỏ thay đổi chưa lưu\?$/);
      const discard = button(overlay,/^Bỏ thay đổi$/);
      const note = !prompt && !discard && noteExit(nodes,dialog,!!closeKeyboard);
      const more = find(nodes,/^Thêm mục điều hướng$|^Đóng điều hướng$/);
      const home = button(nodes,homeLabel,nav) ?? button(nodes.filter(n => n.cls === 'Button'),homeLabel);
      let hit = button(nodes,/^(Lưu và rời|Tạm dừng và rời)$/);
      if (prompt || discard) {
        if (!justDismissed || !prompt || !button(overlay,/^Ở lại$/) || !discard) {
          throw new Error('Chưa xác minh yêu cầu bỏ nháp QA');
        }
        hit = discard;
      } else if (note) {
        hit = note.hit;
        dismissingNote = !!hit && note.synthetic;
      } else if (more && home && home.parent !== nav) {
        hit = home;
      } else {
        hit ??= button(nodes,/^Đóng Cài đặt$/) ?? button(nodes,close);
        if (!hit && dialog) hit = button(overlay,/^Hủy$/);
        // WorkbenchView chỉ xác nhận rời Gia sư. Chấp nhận khoảng trắng khi AX ngắt dòng tiêu đề.
        // WebView 159 có thể đặt tiêu đề trên AlertDialog hoặc TextView con.
        if (!hit && find(overlay,/^Rời\s+phiên\s+Gia\s+sư\s*\?$/) && button(overlay,/^Ở lại$/)) {
          hit = button(overlay,/^Về thiết lập$/);
        }
      }
      if (!hit && !dialog && !note && !more) {
        if (dashboard(nodes)) return nodes;
        const pdf = find(nodes,/^Nội dung PDF:.*QA synthetic/);
        hit = button(nodes,/^Về tủ sách$/) ?? button(nodes,/^←$/,pdf ? undefined : 'Công cụ đọc PDF');
        if (!hit && !home && pdf && !revealedReader && !find(nodes,/^Công cụ đọc PDF$/)) {
          // Chạm trang synthetic một lần để hiện lại thanh công cụ Reader.
          hit = pdf;
          revealedReader = true;
        }
        hit ??= home ?? button(nodes,/^(Về kho thẻ|Về Thiết lập|Thiết lập)$/);
        if (!hit && !openedMore) {
          hit = button(nodes,/^Thêm$/);
          openedMore = !!hit;
        }
      }
      if (step === maxSteps) break;
      // Astra ngang sau khi đóng IME có thể còn 24 px của nút Editor ở mép
      // trên, phía sau thanh hệ thống. Cuộn cột nhập rồi đọc lại bounds.
      if (hit?.label === 'Đóng và giữ nháp' && home && !dialog &&
          home.b[3] < a.info.height / 2 && hit.b[1] < home.b[3]) {
        const { width, height } = a.info;
        const x = Math.round(width * .3);
        a.shell('input','swipe',x,Math.round(height * .35),x,Math.round(height * .75),450);
      } else if (hit) a.tapXY(hit.b);
      else if (note && dialog) {
        const [l,t,r,b] = dialog.b;
        const x = Math.floor((l+r)/2);
        a.shell('input','swipe',x,Math.floor(t+.8*(b-t)),x,Math.floor(t+.3*(b-t)),450);
      } else if (dialog && !backed && !nodes.some(n => n.visible && n.clickable && n.cls === 'Button')) {
        a.assertForeground();
        a.back();
        backed = true;
        await pause(800);
        a.assertForeground();
        continue;
      }
      await pause(750);
    }
    throw new Error(`Chưa xác minh tiêu đề hoặc nội dung sau ${maxSteps} bước`);
  } catch (e) {
    throw await uiFailure(a,c,'home-error','Không về được Tổng quan · ' + clean(e),nodes);
  }
}
