import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Missing, old } from '../shared/common.mjs';
import { pkg } from '../android/android-host.mjs';
import { parse } from '../shared/measure.mjs';
import { goHome, openResources } from '../android/android-home.mjs';

const node = (label,cls = 'Button',parent = '') => ({
  label, cls, parent, visible:true, clickable:cls === 'Button', b:[0,20,100,50],
});
const title = label => node(label,'TextView','Thanh tiêu đề di động');
test('Matrix và IME · chọn đúng OSCE hoặc Sổ tay trên thanh riêng, tab hẹp và menu Thêm cũ', async () => {
  async function visit(section, ...pages) {
    const taps = [];
    const a = {
      dump: () => pages[taps.length],
      tapXY: b => taps.push(pages[taps.length].find(n => n.b === b).label),
      tap: rx => a.tapXY(pages[taps.length].find(n => rx.test(n.label)).b),
    };
    await openResources(a, () => {}, section);
    return taps;
  }
  const badge = 'OSCE 99+, 119 đến hạn';
  const tabs = [node('Sổ tay'), node(badge)];
  assert.deepEqual(await visit('osce', tabs), [badge]);
  assert.deepEqual(await visit('handbook', tabs), ['Sổ tay']);
  const narrow = [{ ...node('Sổ tay'), visible:false }, { ...node('Trạm'), desc:'OSCE 2 đến hạn' }];
  assert.deepEqual(await visit('handbook', narrow, [node('Sổ tay')]), ['Trạm', 'Sổ tay']);
  const old = 'OSCE 2 đến hạn, OSCE & Sổ tay';
  assert.deepEqual(await visit('handbook', [node('Thêm')], [node(old)], [node('Sổ tay')]),
    ['Thêm', old, 'Sổ tay']);
  await assert.rejects(visit('osce', [node('Thêm')], [node('Sổ tay')]), Missing);
});
const tab = node('Tổng quan','Button','Điều hướng di động');
const home = [title('Tổng quan'),tab];
const settings = [title('Cài đặt'),node('Cài đặt'),tab,node('Thêm')];
const sheet = 'Tạo hoặc chỉnh sửa highlight và ghi chú lề';
const confirm = [node('Bỏ thay đổi chưa lưu?','Dialog'),node('Ở lại'),node('Bỏ thay đổi')];
const draft = value => [node(sheet,'Dialog'),node('Đóng khung ghi chú highlight'),
  { ...node(value.trim(),'EditText'),value },node('','EditText'),node('Hủy'),node('Lưu highlight')];

function fixture(...pages) {
  let i = 0, stopped = false;
  const actions = [], evidence = {}, foreground = [];
  const next = action => {
    actions.push(action);
    if (i + 1 < pages.length) i++;
  };
  const a = {
    info:{ width:2400, height:1504 },
    dump:() => pages[i],
    tapXY(b) {
      const hit = pages[i].find(n => n.b === b);
      assert.ok(hit?.visible && hit.clickable);
      next(hit.label);
    },
    back:() => next('Back'),
    shell(...args) { next(args); },
    stopped:() => stopped,
    assertForeground() {
      foreground.push(i);
      if (!pages[i]) { stopped = true; throw new Error('Sai foreground'); }
    },
    png:() => 'png',
  };
  const c = {
    shot(key,data) { evidence[key + '.png'] = data; },
    xml(key,data) { evidence[key + '.xml'] = data; },
  };
  return { actions, evidence, foreground, run:closeKeyboard => goHome(a,c,() => {},closeKeyboard) };
}

for (const [name,pages,expected] of [
  ['đã ở Tổng quan',[home],[]],
  ['trang Cài đặt',[settings,home],['Tổng quan']],
  ['ưu tiên tiêu đề hiện tại khi còn nội dung cũ',[[...settings,node('Tổng quan học tập','TextView')],home],['Tổng quan']],
  ['dialog Cài đặt ẩn thanh dưới',[[node('Cài đặt','Dialog'),node('Đóng Cài đặt')],settings,home],
    ['Đóng Cài đặt','Tổng quan']],
  ['sheet che tiêu đề Tổng quan',[[...home,node('Điểm yếu','Dialog'),node('Đóng phân tích')],home],['Đóng phân tích']],
  ['dialog có Hủy',[[node('Điểm yếu','Dialog'),node('Hủy')],home],['Hủy']],
  ['Thêm khi thiếu tab',[[node('Thêm')],[node('Thêm mục điều hướng','Dialog'),node('Đóng điều hướng'),
    node('Tổng quan','Button','Thêm mục điều hướng')],home],['Thêm','Tổng quan']],
  ['IME · đầu sheet ngoài viewport',[[node('Về tủ sách'),node(sheet,'Dialog'),
    { ...node('Đóng khung ghi chú highlight'),visible:false },node('','EditText'),node('','EditText'),node('Hủy'),node('Lưu highlight')],
    [node('Về tủ sách')],[tab],[node('Hàng đợi ôn tập FSRS hôm nay','View')]],['Hủy','Về tủ sách','Tổng quan']],
  ['Matrix · rời phiên Gia sư về Thiết lập',[[node('Rời phiên Gia sư?','Dialog'),node('Ở lại'),node('Về thiết lập')],
    [node('Thiết lập')],home],['Về thiết lập','Thiết lập']],
  ['Matrix · rời phiên Gia sư (AlertDialog WebView 159)',[[node('Rời phiên Gia sư?','AlertDialog'),node('Ở lại'),node('Về thiết lập')],
    [node('Thiết lập')],home],['Về thiết lập','Thiết lập']],
  ['Matrix · tiêu đề Gia sư xuống dòng trong TextView con',[[node('','AlertDialog'),
    node('Rời phiên\nGia\u00a0sư?','TextView'),node('Bạn có thể mở lại phiên từ Bàn học.','TextView'),
    node('Ở lại'),node('Về thiết lập')],home],['Về thiết lập']],
  ['IME · lưu nháp trước khi rời',[[tab],[node('Lưu nháp và rời trình sửa?','Dialog'),node('Lưu và rời')],home],
    ['Tổng quan','Lưu và rời']],
]) {
  test('Tổng quan · ' + name, async () => {
    const h = fixture(...pages);
    assert.equal(await h.run(),pages.at(-1));
    assert.deepEqual(h.actions,expected);
    assert.deepEqual(h.evidence,{});
  });
}

test('Tổng quan · Astra ngang cuộn để lộ nút giữ nháp dưới thanh điều hướng rồi đọc lại',async () => {
  const today = { ...node('Hôm nay'), b:[175,72,387,180] };
  const editor = b => [today, { ...node('Đóng và giữ nháp'), b }, node('Lưu và kích hoạt')];
  const clipped = editor([72,0,432,24]);
  const h = fixture(clipped, editor([72,308,432,418]), [today], home);
  await h.run(() => {});
  assert.deepEqual(h.actions,[
    ['input','swipe',720,526,720,1128,450], 'Đóng và giữ nháp', 'Hôm nay',
  ]);
  const stuck = fixture(clipped);
  await assert.rejects(stuck.run(() => {}), /Không về được Tổng quan/);
  assert.ok(stuck.actions.length > 0 && stuck.actions.every(a => a[1] === 'swipe'));
});

test('Tổng quan · phoneS không back-stack, nút đóng có bounds nhưng ở trên sheet',async () => {
  const page = draft('qaime');
  page[0].b = [0,812,720,1560];
  page[1].b = [580,634,676,732];
  page[4].b = [318,1272,422,1368];
  const h = fixture(page,[node('Về tủ sách'),tab],[tab],home);
  await h.run(() => {});
  assert.deepEqual(h.actions,['Hủy','Về tủ sách','Tổng quan']);
});

test('Tổng quan · cuộn trong sheet khi cả hai nút ở ngoài, đọc lại trước khi chạm',async () => {
  const page = draft('qaime');
  page[0].b = [0,800,720,1500];
  page[1].b = [580,634,676,732];
  page[4].b = [318,1510,422,1606];
  const h = fixture(page,draft('qaime'),[node('Về tủ sách')],[tab],home);
  await h.run(() => {});
  assert.deepEqual(h.actions,[['input','swipe',360,1360,360,1010,450],'Hủy','Về tủ sách','Tổng quan']);
});

test('Tổng quan · hiện lại thanh công cụ của PDF synthetic và dùng mũi tên Reader',async () => {
  const pdf = node('Nội dung PDF: QA synthetic','View');
  const h = fixture([{ ...pdf,clickable:true }],[pdf,node('←'),tab],[tab],home);
  await h.run();
  assert.deepEqual(h.actions,[pdf.label,'←','Tổng quan']);
});

test('Tổng quan · có back-stack, ưu tiên UI và chỉ Back khi dialog hết nút',async () => {
  const h = fixture([node('Điểm yếu','Dialog')],settings,home);
  await h.run();
  assert.deepEqual(h.actions,['Back','Tổng quan']);
  assert.deepEqual(h.foreground,[0,1]);
});

test('Tổng quan · chỉ bỏ nháp synthetic khi xác nhận ngay sau Hủy',async () => {
  for (const value of ['qaime','QA-RM01-1']) {
    const h = fixture(draft(value),confirm,[node('Về tủ sách')],[tab],home);
    await h.run(() => {});
    assert.deepEqual(h.actions,['Hủy','Bỏ thay đổi','Về tủ sách','Tổng quan']);
  }
});

test('Tổng quan · R7 Hủy → Về tủ sách → Bỏ thay đổi không được dùng lại quyền bỏ nháp',async () => {
  const h = fixture(draft('qaime'),[node('Về tủ sách')],confirm,home);
  await assert.rejects(h.run(() => {}),/Chưa xác minh yêu cầu bỏ nháp/);
  assert.deepEqual(h.actions,['Hủy','Về tủ sách']);
});

test('Tổng quan · không xác nhận khi thiếu nút Ở lại hoặc sau khi đã bỏ nháp một lần',async () => {
  for (const pages of [[confirm.filter(n => n.label !== 'Ở lại')],[confirm,confirm]]) {
    const h = fixture(draft('qaime'),...pages,home);
    await assert.rejects(h.run(() => {}),/Chưa xác minh yêu cầu bỏ nháp/);
    assert.deepEqual(h.actions,pages.length === 1 ? ['Hủy'] : ['Hủy','Bỏ thay đổi']);
  }
});

test('Tổng quan · không hủy ghi chú khác, mã ở ô thẻ hoặc mã chỉ khớp sau trim',async () => {
  const tag = draft('');
  tag[3] = node('qaime','EditText');
  for (const page of [draft('khác'),draft('qaime '),draft('QA-1 ghi chú'),tag]) {
    const h = fixture(page,confirm,home);
    await assert.rejects(h.run(() => {}),/Chưa xác minh nháp ghi chú/);
    assert.deepEqual(h.actions,[]);
  }
});

test('Tổng quan · không hủy khi thiếu, thừa hoặc đảo ô và không tự rời phiên lạ', async () => {
  const reversed = draft('qaime');
  reversed[2].b = [0,80,50,100];
  for (const page of [draft('').filter((_,i) => i !== 2), [...draft(''),node('','EditText')], reversed,
    [node('Rời phiên khác?','Dialog'),node('Ở lại'),node('Về thiết lập')],
    [node('Rời phiên Gia sư khác?','AlertDialog'),node('Ở lại'),node('Về thiết lập')],
    [node('Rời phiên Gia sư?','Dialog'),node('Về thiết lập')]]) {
    const h = fixture(page,home);
    await assert.rejects(h.run(() => {}),/Không về được Tổng quan/);
    assert.deepEqual(h.actions,[]);
  }
});

test('Tổng quan · không gửi Back khi chưa nhận diện được màn',async () => {
  const h = fixture([node('Đang tải','TextView')]);
  await assert.rejects(h.run(),/Không về được Tổng quan/);
  assert.deepEqual(h.actions,[]);
});

test('Tổng quan · kẹt ở tab, không Back mò, lỗi harness kèm PNG và XML ẩn dữ liệu nhập',async () => {
  const h = fixture([tab,node('private<&>','EditText'),{ ...title('Tổng quan'),visible:false }]);
  await assert.rejects(h.run(),e => !(e instanceof Missing) && /Không về được Tổng quan/.test(e.message));
  assert.deepEqual(h.actions,Array(7).fill('Tổng quan'));
  assert.equal(h.evidence['home-error.png'],'png');
  assert.match(h.evidence['home-error.xml'],/<hierarchy>.*Tổng quan.*<\/hierarchy>/s);
  assert.doesNotMatch(h.evidence['home-error.xml'],/private/);
});

test('Tổng quan · mất foreground sau Back thì dừng, không chụp ngoài app',async () => {
  const h = fixture([node('Điểm yếu','Dialog')],null);
  await assert.rejects(h.run(),/Sai foreground/);
  assert.deepEqual(h.actions,['Back']);
  assert.deepEqual(h.evidence,{});
});

test('Tổng quan · XML audit thật qua sheet, Reader, tủ sách và trang Cài đặt',
  { skip:!fs.existsSync(old) },async () => {
    const xml = name => parse(fs.readFileSync(old + '/_data/android/ui-phoneL-' + name + '-port-obsidian.xml','utf8'),pkg);
    for (const [screens,actions] of [
      [['reader-highlight-create','reader-open','library-shelf-seeded'],['Hủy','Về tủ sách','Tổng quan']],
      [['more-sheet-open','restore-result-after-confirm'],['Đóng điều hướng','Tổng quan']],
      [['flashcards-seeded','flashcards-manage-list'],['Về kho thẻ','Tổng quan']],
      [['workbench-tutor-question','workbench-setup'],['Thiết lập','Tổng quan']],
    ]) {
      const h = fixture(...screens.map(xml),xml('dashboard-seeded'));
      await h.run();
      assert.deepEqual(h.actions,actions);
    }
  });
