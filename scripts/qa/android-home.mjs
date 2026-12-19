import { clean, delay, Missing } from './common.mjs';
import { find } from './measure.mjs';

const nav = 'Điều hướng di động';
const bar = 'Thanh tiêu đề di động';
const maxSteps = 7;
const highlight = /^Tạo hoặc chỉnh sửa highlight và ghi chú lề$/;
const close = /^Đóng(?:\s|$|…)/;
const button = (nodes, rx, parent) => nodes.find(n => n.visible && n.clickable &&
  (!parent || n.parent === parent) && (rx.test(n.label) || rx.test(n.desc)));

export function dashboard(nodes) {
  const title = nodes.find(n => n.visible && n.cls === 'TextView' && n.parent === bar);
  if (title) return title.label === 'Tổng quan';
  return nodes.some(n => n.visible && n.cls !== 'Button' && n.parent !== nav &&
    /^(Tổng quan học tập|Hàng đợi ôn tập FSRS hôm nay)$/.test(n.label));
}

// Chỉ lưu trường cấu trúc và nhãn điều hướng cố định của gói đã lọc trong parse().
function navigationXml(nodes) {
  const safe = /^(Tổng quan|Tổng quan học tập|Hàng đợi ôn tập FSRS hôm nay|Cài đặt|Đóng Cài đặt|Điều hướng di động|Thanh tiêu đề di động|Thêm|Thêm mục điều hướng|Đóng điều hướng|Về tủ sách|Về kho thẻ|Thiết lập|Đóng khung ghi chú highlight|Hủy|Lưu và rời|Bỏ thay đổi|Đã khôi phục 7 tệp\.?)$/;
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

// Không dùng Back để dò màn. Chỉ lùi khi cây hiện tại xác nhận có lớp phủ.
export async function goHome(a, c, pause = delay, closeKeyboard) {
  let nodes, openedMore = false, backed = false, dismissingNote = false;
  try {
    if (closeKeyboard) await closeKeyboard(a,pause);
    for (let step = 0; step <= maxSteps; step++) {
      nodes = await readScreen(a);
      const dialog = nodes.findLast(n => n.visible && n.cls === 'Dialog');
      const note = find(nodes,highlight) || nodes.some(n => n.label === 'Đóng khung ghi chú highlight');
      const more = find(nodes,/^Thêm mục điều hướng$|^Đóng điều hướng$/);
      const home = button(nodes,/^Tổng quan$/,nav) ?? button(nodes.filter(n => n.cls === 'Button'),/^Tổng quan$/);
      let hit = button(nodes,/^(Lưu và rời|Tạm dừng và rời)$/);
      if (dismissingNote && find(nodes,/^Bỏ thay đổi chưa lưu\?$/) && find(nodes,/^Ở lại$/)) {
        hit = button(nodes,/^Bỏ thay đổi$/);
      } else if (more && home && home.parent !== nav) {
        hit = home;
      } else if (note && (!dialog || highlight.test(dialog.label))) {
        // Trên phoneS đầu sheet có thể đã cuộn khỏi màn hình khi nhập ghi chú.
        hit = button(nodes,/^Đóng khung ghi chú highlight$/) ?? button(nodes,/^Hủy$/);
        // Chỉ xác nhận bỏ chính nháp synthetic do IME vừa nhập.
        dismissingNote = !!closeKeyboard && nodes.some(n => n.cls === 'EditText' && n.label === 'qaime');
      } else {
        hit ??= button(nodes,/^Đóng Cài đặt$/) ?? button(nodes,close);
      }
      if (!hit && !dialog && !note && !more) {
        if (dashboard(nodes)) return nodes;
        hit = home ?? button(nodes,/^(Về tủ sách|Về kho thẻ|Về Thiết lập|Thiết lập)$/);
        if (!hit && !openedMore) {
          hit = button(nodes,/^Thêm$/);
          openedMore = !!hit;
        }
      }
      if (step === maxSteps) break;
      if (hit) a.tapXY(hit.b);
      else if (dialog && !backed) {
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
