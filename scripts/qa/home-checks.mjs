import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Missing, old } from './common.mjs';
import { pkg } from './android-host.mjs';
import { parse } from './measure.mjs';
import { goHome } from './android-home.mjs';

const node = (label,cls = 'Button',parent = '') => ({
  label, cls, parent, visible:true, clickable:cls === 'Button', b:[0,20,100,50],
});
const title = label => node(label,'TextView','Thanh tiêu đề di động');
const tab = node('Tổng quan','Button','Điều hướng di động');
const home = [title('Tổng quan'),tab];
const settings = [title('Cài đặt'),node('Cài đặt'),tab,node('Thêm')];
const sheet = 'Tạo hoặc chỉnh sửa highlight và ghi chú lề';

function fixture(...pages) {
  let i = 0, stopped = false;
  const actions = [], evidence = {};
  const next = action => {
    actions.push(action);
    if (i + 1 < pages.length) i++;
  };
  const a = {
    dump:() => pages[i],
    tapXY(b) {
      const hit = pages[i].find(n => n.b === b);
      assert.ok(hit?.visible && hit.clickable);
      next(hit.label);
    },
    back:() => next('Back'),
    stopped:() => stopped,
    assertForeground() {
      if (!pages[i]) { stopped = true; throw new Error('Sai foreground'); }
    },
    png:() => 'png',
  };
  const c = {
    shot(key,data) { evidence[key + '.png'] = data; },
    xml(key,data) { evidence[key + '.xml'] = data; },
  };
  return { actions, evidence, run:closeKeyboard => goHome(a,c,() => {},closeKeyboard) };
}

for (const [name,pages,expected] of [
  ['đã ở Tổng quan',[home],[]],
  ['trang Cài đặt',[settings,home],['Tổng quan']],
  ['ưu tiên tiêu đề hiện tại khi còn nội dung cũ',[[...settings,node('Tổng quan học tập','TextView')],home],['Tổng quan']],
  ['dialog Cài đặt ẩn thanh dưới',[[node('Cài đặt','Dialog'),node('Đóng Cài đặt')],settings,home],
    ['Đóng Cài đặt','Tổng quan']],
  ['sheet che tiêu đề Tổng quan',[[...home,node('Điểm yếu','Dialog'),node('Đóng phân tích')],home],['Đóng phân tích']],
  ['sheet không nút đóng',[[node('Điểm yếu','Dialog')],home],['Back']],
  ['Thêm khi thiếu tab',[[node('Thêm')],[node('Thêm mục điều hướng','Dialog'),node('Đóng điều hướng'),
    node('Tổng quan','Button','Thêm mục điều hướng')],home],['Thêm','Tổng quan']],
  ['IME · đầu sheet ngoài viewport',[[node('Về tủ sách'),node(sheet,'Dialog'),
    { ...node('Đóng khung ghi chú highlight'),visible:false },node('Hủy'),node('Lưu highlight')],
    [node('Về tủ sách')],[tab],[node('Hàng đợi ôn tập FSRS hôm nay','View')]],['Hủy','Về tủ sách','Tổng quan']],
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

test('Tổng quan · chỉ bỏ nháp IME có đúng mã do QA nhập',async () => {
  for (const value of ['qaime','khác']) {
    const h = fixture([node(sheet,'Dialog'),node('Hủy'),node(value,'EditText')],
      [node('Bỏ thay đổi chưa lưu?','Dialog'),node('Ở lại'),node('Bỏ thay đổi')],home);
    await h.run(() => h.actions.push('IME'));
    assert.deepEqual(h.actions,['IME','Hủy',value === 'qaime' ? 'Bỏ thay đổi' : 'Back']);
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
      [['reader-highlight-create','reader-open','library-shelf-seeded'],['Đóng khung ghi chú highlight','Về tủ sách','Tổng quan']],
      [['more-sheet-open','restore-result-after-confirm'],['Đóng điều hướng','Tổng quan']],
      [['flashcards-seeded','flashcards-manage-list'],['Về kho thẻ','Tổng quan']],
      [['workbench-tutor-question','workbench-setup'],['Thiết lập','Tổng quan']],
    ]) {
      const h = fixture(...screens.map(xml),xml('dashboard-seeded'));
      await h.run();
      assert.deepEqual(h.actions,actions);
    }
  });
