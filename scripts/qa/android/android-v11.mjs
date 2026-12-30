import { clean, delay, Missing, need } from '../shared/common.mjs';
import { pkg, qaPkg } from './android-host.mjs';
import { closeIme } from './android-ime.mjs';
import { dashboard, goHome } from './android-home.mjs';
import { imeFrame, inputNodes } from '../shared/ime-measure.mjs';
import { setupButton } from './android-v5.mjs';
import { find } from '../shared/measure.mjs';

const bug = 'PRODUCT_BUG_REPRODUCED';
const targets = {
  reader: 'shelf', draft: 'confirm', menu: 'shelf', delete: 'cards', settings: 'workbench',
};
const initial = { draft:'empty', menu:'shelf', delete:'list', settings:'session' };
const launcher = /^(?:com\.google\.android\.apps\.nexuslauncher|com\.android\.launcher3|cn\.nubia\.launcher|com\.zte\.mifavor\.launcher)\/[\w.$]*Launcher[\w.$]*$/i;
const pdf = /^Nội dung PDF: Giáo trình.*QA synthetic/;
// RM-12 (#155): tên bìa sách theo label-in-name có thể chèn huy hiệu trang "Tr. N" trước tên sách.
const book = /^Mở sách (?:Tr\. [\d.]+ )?Giáo trình.*QA synthetic/;
const menu = /^(Thao tác với|Sửa thông tin|Xóa sách) /;
const sheet = /^Tạo hoặc chỉnh sửa highlight và ghi chú lề$/;
const confirm = /^Xác nhận xóa thẻ:? /;
// RM-12 (#155): nhãn thao tác thẻ theo mặt trước ("Xóa thẻ: <tóm tắt>") thay cho UUID; vẫn nhận dạng cũ cho bản trước RM-12.
const remove = /^Xóa thẻ(?:: .+| [\w-]+)$/;
const cardOf = label => label.replace(/^Xóa thẻ:? /, '');
const stay = /^Ở lại$/;
const discard = /^Bỏ thay đổi$/;
// RM-11 (#148) bỏ chế độ khỏi nhãn ("Xem tóm tắt · 10 câu"); #85 chuyển sang thanh ghim "Tóm tắt · 10 câu" hoặc dòng tóm tắt hợp nhất.
const summary = /^(?:(?:Xem )?[Tt]óm tắt · (?:(?:Gia sư|Thi thử) · )?|(?:Tất cả câu hỏi|Chưa làm|Đến hạn FSRS-5|Làm sai gần nhất|Đã gắn cờ|Đã thành thạo) · .+ · )(?:[\d.]+ câu|Tất cả câu (?:đến hạn|phù hợp)|Chưa chọn số câu)$/;
export function title(nodes) {
  const direct = nodes.find(n => n.visible && n.parent === 'Thanh tiêu đề di động' && n.cls === 'TextView')?.label;
  if (direct) return direct;
  const maxH = Math.max(1600, ...nodes.map(n => n.b?.[3] || 0));
  const searchBtn = nodes.find(n => n.visible && n.clickable && n.label === 'Tìm nhanh' && n.b[3] <= maxH * 0.15);
  if (!searchBtn) return undefined;
  return nodes.find(n => {
    if (!n.visible || n.cls !== 'TextView' || !n.label || n.b[2] > searchBtn.b[0]) return false;
    const midY = (n.b[1] + n.b[3]) / 2;
    return midY >= searchBtn.b[1] && midY <= searchBtn.b[3];
  })?.label;
}

export function settingsInTopbar(nodes) {
  const buttons = nodes.filter(n => n.visible && n.clickable && n.label === 'Cài đặt');
  if (buttons.length !== 1) return;
  const [button] = buttons;
  if (button.parent === 'Thanh tiêu đề di động') return button;
  // WebView trên NP05J có thể bỏ nhãn của header. Xác nhận cùng hàng với
  // Tìm nhanh ở đầu Bàn học, không dùng nút trong nội dung hay thanh dưới.
  if (button.parent || button.cls !== 'Button' || !button.b || title(nodes) !== 'Bàn học') return;
  const search = nodes.filter(n => n.visible && n.clickable && !n.parent && n.cls === 'Button' &&
    n.label === 'Tìm nhanh' && n.b);
  if (search.length !== 1) return;
  const [,top,right,bottom] = button.b;
  const [left,y1,,y2] = search[0].b;
  if (right <= left && top >= 0 && top < bottom && top === y1 && bottom === y2) return button;
}

const hasHighlightSheet = nodes =>
  Boolean(find(nodes, sheet) || (find(nodes, /^Đóng khung ghi chú highlight$/) && nodes.some(n => n.label === 'Lưu highlight')));

export function destination(nodes) {
  if (find(nodes,/^(Nhóm cài đặt|Đóng Cài đặt)$/) || title(nodes) === 'Cài đặt') return 'settings';
  if (hasHighlightSheet(nodes)) return 'draft';
  if (dashboard(nodes)) return 'dashboard';
  if (find(nodes,pdf)) return 'reader';
  if (find(nodes,/^Tủ sách của bạn$/) && find(nodes,book)) return 'shelf';
  if (find(nodes,/^Danh sách thẻ ghi nhớ$/) || find(nodes,/^Quản lý thẻ \(0\)$/)) return 'cards';
  if ((title(nodes) === 'Bàn học' || title(nodes) === 'Luyện câu hỏi') && find(nodes,/^Thiết lập phiên học$/)) return 'workbench';
  if (['OSCE & Sổ tay', 'Lưu đồ OSCE', 'Sổ tay'].includes(title(nodes))) return 'resources';
  return null;
}

function page(nodes) {
  need(destination(nodes) === 'reader' && find(nodes,/^Về tủ sách$/) &&
    !nodes.some(n => n.visible && (n.cls === 'Dialog' || /^(Tạo highlight|Lưu highlight|Đóng mục lục|Đóng tìm kiếm)$/.test(n.label))),
  'Chưa xác minh Reader không lớp phủ');
  const fields = nodes.filter(n => n.visible && n.cls === 'EditText' && n.parent === 'Điều hướng trang PDF');
  need(fields.length === 1 && /^[1-9]\d*$/.test(fields[0].label), 'Thiếu số trang Reader');
  return Number(fields[0].label);
}

function note(nodes) {
  need(hasHighlightSheet(nodes) && nodes.some(n => n.label === 'Lưu highlight'), 'Thiếu sheet highlight');
  const field = inputNodes(nodes,'reader')[1];
  need(field.visible && typeof field.value === 'string', 'Thiếu giá trị ô ghi chú lề');
  return field;
}

function count(nodes) {
  // WebView vẫn xuất nhãn bộ đếm ngoài viewport với bounds toàn 0.
  const value = nodes.find(n => /^Quản lý thẻ \(\d+\)$/.test(n.label))?.label;
  return value ? Number(value.match(/\d+/)[0]) : null;
}

export async function selectCard(a, row, shot, pause) {
  let list = await a.manage();
  const { width, height } = a.info;
  const x = Math.round(width * .5);
  let button;
  for (let i = 0; i <= 4; i++) {
    row.listScrolls = i;
    row.countBefore = count(list) ?? row.countBefore ?? null;
    if (destination(list) !== 'cards' || row.countBefore === 0 || list.some(n => confirm.test(n.label))) break;
    const bottom = find(list,/^Điều hướng di động$/)?.b[1] ?? height * .9;
    // Trên phoneL cặp Xác nhận/Hủy xuống dòng, cần chừa chỗ trên thanh điều hướng.
    const visible = list.filter(n => n.visible && remove.test(n.label));
    const byCard = Object.groupBy(visible, n => cardOf(n.label));
    button = visible.find(n => n.clickable && byCard[cardOf(n.label)].length === 1 &&
      n.b[1] >= height * .12 && n.b[3] + height * .08 <= bottom);
    if ((row.countBefore && button) || i === 4) break;
    const [from,to] = row.countBefore ? [.74,.45] : [.35,.75];
    a.shell('input','swipe',x,Math.round(height * from),x,Math.round(height * to),450);
    await pause(550);
    list = await a.dump();
  }
  shot('list');
  need(destination(list) === 'cards', 'Chưa mở Danh sách thẻ ghi nhớ');
  need(!list.some(n => confirm.test(n.label)), 'Đã có xác nhận xóa trước khi chọn thẻ');
  need(row.countBefore !== null, 'Thiếu bộ đếm Quản lý thẻ');
  need(row.countBefore > 0, 'Kho thẻ trống');
  need(button, 'Không thấy nút Xóa thẻ trong vùng chạm có tóm tắt duy nhất');
  row.card = cardOf(button.label);
  a.tapXY(button.b);
  await pause(750);
}

export function findBookMenuButton(shelf) {
  const labeled = shelf.find(n => n.visible && n.clickable && /^Tùy chọn cho Giáo trình.*QA synthetic/.test(n.label));
  if (labeled) return { node: labeled, kind: 'label' };
  const cards = shelf.filter(n => n.visible && book.test(n.label));
  need(cards.length === 1, 'Thiếu nút Tùy chọn của sách QA synthetic');
  const card = cards[0];
  const cardIdx = shelf.indexOf(card);
  const [cl, ct, cr, cb] = card.b;
  const candidates = shelf.slice(cardIdx + 1).filter(n => {
    if (n.cls !== 'Button' || !n.visible || !n.clickable || n.label !== '') return false;
    const [l, t, r, b] = n.b;
    if (l < cl || t < ct || r > cr || b > cb) return false;
    const cx = (l + r) / 2, cy = (t + b) / 2;
    return cx > (cl + cr) / 2 && cy < ct + (cb - ct) * 0.25;
  });
  const nextBtn = shelf.slice(cardIdx + 1).find(n => n.cls === 'Button' && n.visible);
  need(candidates.length === 1 && candidates[0] === nextBtn, 'Thiếu nút Tùy chọn của sách QA synthetic');
  return { node: candidates[0], kind: 'fallback-unlabeled' };
}

async function prepare(a, row, shot, pause) {
  const { mode, round } = row;
  if (mode === 'reader') {
    const reader = await a.reader();
    row.pageBefore = page(reader);
    row.book = find(reader,pdf).label.slice('Nội dung PDF: '.length);
  } else if (mode === 'draft') {
    await a.reader();
    const field = note(await a.draft({ allowScroll:true }));
    need(field.value === '', 'Ô ghi chú không trống');
    shot('empty');
    a.tapXY(field.b);
    await pause(850);
    need(inputNodes(await a.dump(),'reader')[1].focused, 'Chưa focus ghi chú lề');
    row.marker = 'QA-RM01-' + round;
    a.shell('input','text',row.marker);
    await pause(500);
    await closeIme(a,pause);
  } else if (mode === 'menu') {
    const shelf = await a.library();
    need(destination(shelf) === 'shelf' && !find(shelf,menu), 'Thiếu Tủ sách');
    shot('shelf');
    const { node: menuBtn, kind } = findBookMenuButton(shelf);
    row.menuButton = kind;
    if (kind === 'label') await a.tap(/^Tùy chọn cho Giáo trình.*QA synthetic/, shelf);
    else { a.tapXY(menuBtn.b); await pause(650); }
  } else if (mode === 'delete') {
    await selectCard(a,row,shot,pause);
  } else {
    // phoneL ẩn topbar trong câu hỏi. Đổi số câu tại Thiết lập để nhận ra phiên bị đặt lại.
    await a.tap(/^(?:Học|Bàn học)(?:$|\s+\d+\+?(?:,\s*\d+)?\s+đến hạn(?:,\s*Bàn học)?$)/);
    const setup = await a.dump();
    const summaryNode = find(setup,summary);
    need(destination(setup) === 'workbench' && summaryNode, 'Thiếu Thiết lập phiên học');
    const limit = summaryNode.label.endsWith('· 5 câu') ? 10 : 5;
    shot('setup');
    await a.tap(/^Bộ lọc$/,setup);
    await setupButton(a,limit === 5 ? /^5$/ : /^10$/,pause,'Số lượng câu');
    let session = await a.dump();
    const sx = Math.round((a.info?.width || 1080) * 0.5);
    for (let i = 0; i < 12 && !find(session,/^Thiết lập phiên học$/); i++) {
      a.shell('input','swipe',sx,800,sx,1900,450);
      await pause(550);
      session = await a.dump();
    }
    row.sessionBefore = find(session,summary)?.label;
    need(destination(session) === 'workbench' && row.sessionBefore?.endsWith('· ' + limit + ' câu'),
      'Chưa xác nhận số câu đã đổi');
    const topbarSettings = settingsInTopbar(session);
    const navSettings = topbarSettings
      ? null
      : session.find(n => n.visible && n.clickable && n.label === 'Cài đặt' && n.parent === 'Điều hướng di động');
    const settings = topbarSettings ?? navSettings;
    need(settings, 'Thiếu Cài đặt trên topbar hoặc thanh điều hướng di động');
    row.settingsMode = topbarSettings ? 'topbar-dialog' : 'nav-tab';
    shot('session');
    a.tapXY(settings.b);
    await pause(750);
  }
  const before = await a.dump();
  if (mode === 'reader') need(page(before) === row.pageBefore && find(before,pdf).label === 'Nội dung PDF: ' + row.book,
    'Sách hoặc trang chưa ổn định');
  if (mode === 'draft') {
    need(note(before).value === row.marker, 'Chưa nhập đúng mã vào ghi chú lề');
    row.draftEntered = true;
  }
  if (mode === 'menu') need(destination(before) === 'shelf' && find(before,/^Sửa thông tin Giáo trình.*QA synthetic/), 'Thiếu menu sách');
  if (mode === 'delete') {
    const inline = find(before,confirm);
    need(destination(before) === 'cards' && inline?.clickable &&
      [`Xác nhận xóa thẻ: ${row.card}`, `Xác nhận xóa thẻ ${row.card}`].includes(inline.label), 'Thiếu xác nhận đúng thẻ');
  }
  if (mode === 'settings') need(destination(before) === 'settings' && find(before,/^Chung$/), 'Thiếu màn Cài đặt');
  const ime = imeFrame(a.shell('dumpsys','input_method'),a.shell('dumpsys','window'),a.info);
  need(ime.open === false, 'Chưa xác minh IME đã đóng');
  row.imeClosed = true;
  shot('before');
}

const confirmation = nodes => find(nodes,/^Bỏ thay đổi chưa lưu\?$/) &&
  find(nodes,stay)?.clickable && find(nodes,discard)?.clickable;

async function verify(a, row, shot, pause) {
  const nodes = await a.dump();
  row.destination = confirmation(nodes) ? 'confirm' : destination(nodes);
  if (row.mode === 'draft' && !confirmation(nodes) && find(nodes,/^(Ở lại|Bỏ thay đổi|Bỏ thay đổi chưa lưu\?)$/))
    throw new Missing('Thiếu bằng chứng hộp xác nhận nháp');
  need(row.destination, 'Chưa nhận diện màn sau Back');
  const expected = row.mode === 'settings' && row.settingsMode === 'nav-tab' ? 'dashboard' : targets[row.mode];
  if (row.destination !== expected) return 'Sai màn sau Back · ' + row.destination;
  if (row.mode !== 'draft' && find(nodes,/./,'Dialog')) return 'Còn hộp thoại sau Back';
  switch (row.mode) {
    case 'reader': {
      if (find(nodes,menu)) return 'Back mở menu sách';
      const matches = nodes.filter(n => n.visible && n.clickable && n.label.startsWith('Mở sách ') && (n.label + ' ').includes(' ' + row.book + ' '));
      need(matches.length === 1, 'Không xác định được đúng sách để mở lại');
      await a.tap(book,matches,1800);
      const reopened = await a.dump();
      shot('reopened');
      row.pageAfter = page(reopened);
      if (find(reopened,pdf).label !== 'Nội dung PDF: ' + row.book) return 'Mở lại sai sách';
      if (row.pageAfter !== row.pageBefore) return 'Mất vị trí đọc';
      break;
    }
    case 'draft': {
      await a.tap(stay,nodes);
      await closeIme(a,pause);
      const editor = await a.dump();
      shot('stay');
      if (find(editor,stay)) return 'Ở lại chưa đóng xác nhận';
      const screen = destination(editor);
      if (screen && screen !== 'draft') return 'Mất sheet sau Ở lại';
      row.draftRetained = note(editor).value === row.marker;
      if (!row.draftRetained) return 'Mất hoặc đổi ghi chú sau Ở lại';
      break;
    }
    case 'menu':
      if (find(nodes,menu) || find(nodes,/^Đóng biểu mẫu sửa sách$/)) return 'Menu sách chưa đóng đúng';
      break;
    case 'delete': {
      if (nodes.some(n => confirm.test(n.label)) || find(nodes,/^Hủy$/)) return 'Chưa hủy xác nhận xóa';
      row.countAfter = count(nodes);
      const matches = nodes.filter(n => n.visible && remove.test(n.label) && cardOf(n.label) === row.card);
      if (row.countAfter !== null && row.countAfter < row.countBefore) return 'Giảm số thẻ';
      need(matches.length <= 1, 'Trùng tóm tắt thẻ sau Back');
      row.cardRetained = matches.length === 1;
      const ids = new Set(nodes.filter(n => n.visible && remove.test(n.label)).map(n => n.label));
      if (!row.cardRetained && ids.size === row.countAfter) return 'Mất thẻ đã chọn';
      need(row.cardRetained && (row.countAfter === null || row.countAfter === row.countBefore),
        'Chưa xác minh lại đúng thẻ');
      break;
    }
    case 'settings':
      if (row.settingsMode === 'nav-tab') break;
      row.sessionAfter = find(nodes,summary)?.label;
      need(row.sessionAfter, 'Thiếu tóm tắt phiên sau Back');
      if (row.sessionAfter !== row.sessionBefore) return 'Thay đổi thiết lập phiên';
      break;
  }
}

// Chỉ dọn nháp synthetic sau khi đã ghi kết quả. Không bao giờ chạm nút xóa thẻ.
async function dismissDraft(a, pause) {
  await closeIme(a,pause);
  let nodes = await a.dump();
  if (hasHighlightSheet(nodes) && !confirmation(nodes)) {
    await a.tap(/^Đóng khung ghi chú highlight$/,nodes);
    nodes = await a.dump();
  }
  if (confirmation(nodes)) await a.tap(discard,nodes);
}

export function v11ImagesComplete({ key, images, steps, env }, repeat) {
  const files = new Set(images);
  if (![pkg,qaPkg].includes(env?.appId)) return false;
  const main = env.appId + '/' + pkg + '.MainActivity';
  const rows = new Map(steps.map(t => [t.name,t]));
  for (let round = 1; round <= repeat; round++) {
    for (const mode of Object.keys(targets)) {
      const name = mode + '-' + round;
      const row = rows.get(name);
      const has = stage => files.has(key + '/' + name + '-' + stage + '.png');
      if (row?.mode !== mode || row.round !== round || row.previous !== main || !row.imeClosed ||
          !has('before') || (initial[mode] && !has(initial[mode])) || (mode === 'settings' && !has('setup'))) return false;
      if (mode === 'draft' && (!row.draftEntered || row.marker !== 'QA-RM01-' + round)) return false;
      if (row.inApp === false && row.status === bug && launcher.test(row.topResumedActivity)) continue;
      if (!row.inApp || row.topResumedActivity !== main || !has('after')) return false;
      if (row.destination === 'confirm' && mode === 'draft' && !has('stay')) return false;
      if (row.pageAfter && !has('reopened')) return false;
      if (row.status === bug) continue;
      const expectedDest = mode === 'settings' && row.settingsMode === 'nav-tab' ? 'dashboard' : targets[mode];
      if (row.status !== 'PASS' || row.destination !== expectedDest) return false;
      if (mode === 'reader' && (!row.book || !row.pageBefore || row.pageBefore !== row.pageAfter)) return false;
      if (mode === 'draft' && !row.draftRetained) return false;
      if (mode === 'delete' && (!row.card || !row.cardRetained || !row.countBefore)) return false;
      if (mode === 'settings' && row.settingsMode !== 'nav-tab' && (!row.sessionBefore || row.sessionBefore !== row.sessionAfter)) return false;
    }
  }
  return true;
}

export async function runV11(a, c, repeat, pause = delay) {
  const main = a.name + '/' + pkg + '.MainActivity';
  const rows = [];
  for (let round = 1; round <= repeat; round++) {
    for (const mode of Object.keys(targets)) {
      const name = mode + '-' + round;
      const row = { mode, round, status:'NOT_TESTED' };
      const shot = stage => c.shot(name + '-' + stage,a.png());
      try {
        if (a.active()) await a.exit();
        await a.start();
        await goHome(a,c,pause);
        await prepare(a,row,shot,pause);
        row.previous = a.top();
        need(row.previous === main, 'Sai Activity trước Back');
        a.back();
        await pause(1500);
        row.topResumedActivity = a.top();
        row.inApp = row.topResumedActivity === main;
        if (row.inApp) {
          shot('after');
          row.reason = await verify(a,row,shot,pause);
        } else {
          if (!launcher.test(row.topResumedActivity)) a.assertForeground();
          need(launcher.test(row.topResumedActivity), 'Chưa xác minh launcher');
          row.reason = 'Back về launcher';
        }
        row.status = row.reason ? bug : 'PASS';
      } catch (e) {
        if (!(e instanceof Missing)) throw e;
        row.reason = clean(e);
      }
      rows.push(row);
      c.step(name,row);
      if (mode === 'draft' && row.marker && a.active()) await dismissDraft(a,pause);
    }
  }
  if (a.active()) await a.exit();
  const missing = rows.find(t => t.status === 'NOT_TESTED');
  need(!missing,missing?.reason);
  return rows.some(t => t.status === bug);
}
