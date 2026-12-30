import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Missing, old } from '../shared/common.mjs';
import { pkg, qaPkg } from '../android/android-host.mjs';
import { ForegroundError } from '../android/android-foreground.mjs';
import { parse } from '../shared/measure.mjs';
import { manageCards } from '../android/android.mjs';
import { destination, runV11, selectCard, settingsInTopbar, v11ImagesComplete } from '../android/android-v11.mjs';

test('V11 · bỏ qua hai tóm tắt trùng, không chạm khi hết thẻ duy nhất', async () => {
  const list = [node('Danh sách thẻ ghi nhớ'),node('Quản lý thẻ (3)'),
    node('Xóa thẻ: trùng'),node('Xóa thẻ: trùng'),node('Xóa thẻ: khác')];
  const taps = [], row = {};
  const a = { info:{ width:1080, height:2400 }, manage:() => list, dump:() => list,
    shell() {}, tapXY:b => taps.push(b) };
  await selectCard(a,row,() => {},() => {});
  assert.equal(row.card,'khác');
  assert.equal(taps[0],list.pop().b);
  await assert.rejects(selectCard(a,{},() => {},() => {}),/duy nhất/);
  assert.equal(taps.length,1);
});

const product = 'PRODUCT_BUG_REPRODUCED';
const launcher = 'com.google.android.apps.nexuslauncher/com.google.android.apps.nexuslauncher.NexusLauncherActivity';
const bar = 'Thanh tiêu đề di động';
const node = (label, cls = 'Button', parent = '') => ({
  label, cls, parent, visible:true, clickable:cls === 'Button', b:[0,400,500,560],
});
const text = label => node(label,'TextView');
const edit = (value, parent) => ({ ...node(value,'EditText',parent), value });
const title = label => node(label,'TextView',bar);
test('V11 · nhận cặp Cài đặt và Tìm nhanh của Bàn học khi WebView bỏ tên thanh trên', () => {
  const heading = { ...text('Bàn học'), b:[70,99,340,160] };
  const settings = { ...node('Cài đặt'), b:[1251,81,1361,189] };
  const search = { ...node('Tìm nhanh'), b:[1368,81,1478,189] };
  assert.equal(settingsInTopbar([heading,settings,search]),settings);
  for (const items of [[heading,settings],[settings,search],[heading,settings,settings,search],
    [heading,settings,search,search],[heading,{ ...settings,b:[100,550,200,658] },search],
    [heading,{ ...settings,parent:'Điều hướng di động' },search],
    [heading,{ ...settings,b:[1300,81,1400,189] },search]]) {
    assert.equal(settingsInTopbar(items),undefined);
  }
});
test('V11 · phân biệt tiêu đề học liệu với nhãn nút điều hướng', () => {
  for (const label of ['OSCE & Sổ tay', 'Lưu đồ OSCE', 'Sổ tay']) {
    assert.equal(destination([title(label)]), 'resources');
    assert.equal(destination([node(label)]), null);
  }
});
const book = 'Giáo trình (QA synthetic)';
const dialog = 'Tạo hoặc chỉnh sửa highlight và ghi chú lề';
const settings = node('Cài đặt','Button',bar);
const audit = old + '/_data/android/ui-phoneL-';

function mock(fault, xml = false) {
  const screens = {
    home:[title('Tổng quan'),node('Học'),node('Thẻ')],
    overlay:[node('Cài đặt','Dialog'),node('Đóng Cài đặt')],
    review:[node('Quản lý thẻ này'),node('Về kho thẻ')],
    reader:[node('Về tủ sách'),text('Nội dung PDF: ' + book),edit('13','Điều hướng trang PDF')],
    shelf:[text('Tủ sách của bạn'),node('Mở sách ' + book),node('Tùy chọn cho ' + book)],
    form:[node(dialog,'Dialog'),node('Đóng khung ghi chú highlight'),edit('',dialog),edit('',dialog),node('Lưu highlight')],
    confirm:[text('Bỏ thay đổi chưa lưu?'),node('Ở lại'),node('Bỏ thay đổi')],
    cards:[text('Danh sách thẻ ghi nhớ'),node('Quản lý thẻ (2)'),node('Xóa thẻ qa-1'),node('Xóa thẻ qa-2')],
    inline:[text('Danh sách thẻ ghi nhớ'),node('Xác nhận xóa thẻ qa-1')],
    setup:[title('Bàn học'),text('Thiết lập phiên học'),node('Bộ lọc'),node('Xem tóm tắt · Gia sư · 10 câu'),settings],
    settings:[title('Cài đặt'),node('Chung')],
    filters:[node('5','Button','Số lượng câu')],
    unknown:[node('Thư viện'),node('Tổng quan'),node('Học')],
  };
  screens.menu = [...screens.shelf,node('Sửa thông tin ' + book)];
  if (xml) {
    for (const [name,file] of Object.entries({
      home:'dashboard-seeded', reader:'reader-open', shelf:'library-shelf-seeded', menu:'library-book-options',
      form:'reader-highlight-create', review:'flashcards-seeded', cards:'flashcards-manage-list', inline:'flashcards-delete-confirm',
      setup:'workbench-setup', settings:'settings-content-from-workbench',
    })) screens[name] = parse(fs.readFileSync(audit + file + '-port-obsidian.xml','utf8'),pkg);
  }
  if (fault === 'scrolled') {
    screens.cards[1].visible = false;
    screens.cards[1].b = [0,0,0,0];
  }
  if (fault === 'below' || fault === 'stuck') {
    screens.review = [node('Quản lý thẻ này'),node('Quản lý thẻ (2)')];
    for (const n of screens.cards.slice(2)) n.visible = false;
  }
  if (fault === 'empty') screens.cards = [text('Danh sách thẻ ghi nhớ'),node('Quản lý thẻ (0)')];
  if (fault === 'wrong-confirm') screens.inline[1].label = 'Xác nhận xóa thẻ qa-2';
  screens.session = screens.setup.map(n => ({ ...n, label:n.label.replace('· 10 câu','· 5 câu') }));
  const note = screens.form.filter(n => n.cls === 'EditText' && n.parent === dialog)[0];
  const go = name => { state = name; return screens[name]; };
  let state = 'launcher', ime = false, reopened = false;
  const backs = [], typed = [];
  const result = { key:'V11-avd', env:{ appId:qaPkg }, steps:[], images:[] };
  const c = { result, shot(name) { result.images.push(result.key + '/' + name + '.png'); },
    step(name,data) { result.steps.push({ name, ...data }); } };
  const a = {
    name:qaPkg, info:{ width:1080, height:2400 },
    active:() => state !== 'launcher',
    top:() => state === 'foreign' ? 'other.launcher/other.launcher.Activity'
      : a.active() ? qaPkg + '/' + pkg + '.MainActivity' : launcher,
    assertForeground() {
      if (state === 'foreign' || !a.active()) throw new ForegroundError('Sai foreground');
    },
    start:() => go(fault === 'restored' ? 'overlay' : 'home'), exit:() => go('launcher'),
    png:() => assert.ok(a.active()),
    dump:() => { assert.ok(a.active()); return screens[state]; },
    reader:() => { reopened = false; return go('reader'); },
    draft:() => { note.value = ''; note.focused = false; return go('form'); },
    manage:() => manageCards(a), library:() => go('shelf'),
    shell(cmd,op,value) {
      if (cmd === 'dumpsys') return op === 'input_method' && fault !== 'ime' ? 'mInputShown=' + ime : '';
      if (op === 'swipe') {
        assert.equal(state,'cards');
        if (fault === 'stuck') return;
        const button = screens.cards.find(n => /^Xóa thẻ /.test(n.label));
        button.visible = true;
        button.b = [555,706,723,841];
        screens.cards = screens.cards.filter(n => !/^Quản lý thẻ /.test(n.label));
        return;
      }
      assert.equal(op,'text');
      assert.ok(note.focused);
      typed.push(value);
      note.value = value;
    },
    tapXY(b) {
      if (state === 'overlay') { assert.equal(b,screens.overlay[1].b); return go('home'); }
      if (state === 'form') { assert.equal(b,note.b); note.focused = true; ime = true; }
      else if (state === 'cards') {
        assert.equal(b,screens.cards.find(n => n.visible && /^Xóa thẻ /.test(n.label)).b);
        go('inline');
      }
      else if (state === 'filters') go('session');
      else { assert.equal(state,'session'); go('settings'); }
    },
    tap(rx, nodes = a.dump()) {
      const hit = nodes.find(n => n.visible && n.clickable && rx.test(n.label));
      assert.ok(hit,rx.source);
      assert.doesNotMatch(hit.label,/^Xác nhận xóa/);
      if (state === 'shelf') {
        if (/^Tùy chọn/.test(hit.label)) return go('menu');
        reopened = true;
        if (fault === 'page') screens.reader.at(-1).label = '1';
        return go('reader');
      }
      if (state === 'home') return go(/^(?:Học|Bàn học)(?:$|\s+\d)/.test(hit.label) ? 'setup' : 'review');
      if (state === 'review') {
        assert.match(hit.label,/^(Về kho thẻ|Quản lý thẻ \(2\))$/);
        return go('cards');
      }
      if (state === 'setup') return go('filters');
      if (state === 'form') return go('confirm');
      assert.equal(state,'confirm');
      if (hit.label === 'Bỏ thay đổi') return go('reader');
      assert.equal(hit.label,'Ở lại');
      if (fault === 'lost') note.value = '';
      if (fault === 'extra') note.value += ' ';
      if (fault === 'sheet') return go('reader');
      return go('form');
    },
    back() {
      if (ime) { ime = false; return; }
      backs.push(state);
      if (['launcher','home','foreign'].includes(fault)) return go(fault);
      switch (state) {
        case 'reader': assert.ok(!reopened); return go(fault === 'unknown' ? 'unknown' : 'shelf');
        case 'form': return go(fault === 'no-confirm' ? 'form' : 'confirm');
        case 'menu': return go(fault === 'menu' ? 'menu' : 'shelf');
        case 'inline':
          if (fault === 'still-inline') return go('inline');
          if (fault === 'deleted') screens.cards = [text('Danh sách thẻ ghi nhớ'),node('Quản lý thẻ (1)'),node('Xóa thẻ qa-2')];
          if (fault === 'missing-id') screens.cards.splice(-2);
          if (fault === 'replaced') screens.cards[2] = node('Xóa thẻ qa-3');
          return go('cards');
        case 'settings': return go(fault === 'reset' ? 'setup' : 'session');
        default: assert.fail(state);
      }
    },
  };
  return { result, backs, typed, run:(repeat = 1) => runV11(a,c,repeat,async () => {}) };
}

test('V11 · đóng Cài đặt khi khởi động, kiểm từng ảnh và đúng một Back ngoài IME mỗi ngữ cảnh ×10', async () => {
  const { result, backs, typed, run } = mock('restored');
  assert.equal(await run(10),false);
  assert.equal(backs.length,50);
  assert.deepEqual(typed,Array.from({ length:10 },(_,i) => 'QA-RM01-' + (i+1)));
  assert.ok(result.steps.every(t => t.status === 'PASS'));
  assert.ok(v11ImagesComplete(result,10));
  for (const field of ['pageAfter','draftRetained','cardRetained','sessionAfter','topResumedActivity']) {
    const steps = result.steps.map(t => ({ ...t, [field]:undefined }));
    assert.equal(v11ImagesComplete({ ...result,steps },10),false);
  }
  for (const stage of ['draft-2-stay','reader-9-reopened','menu-4-after','delete-10-list','settings-1-session']) {
    const images = result.images.filter(f => !f.endsWith('/' + stage + '.png'));
    images.push(result.images[0]);
    assert.equal(v11ImagesComplete({ ...result,images },10),false);
  }
});

test('V11 · các node thật từ XML audit phoneL, mô phỏng Back và nháp', { skip:!fs.existsSync(old) }, async () => {
  const { result,run } = mock(null,true);
  assert.equal(await run(),false);
  assert.ok(v11ImagesComplete(result,1));
  assert.equal(result.steps.find(t => t.mode === 'delete').listScrolls,1);
});

for (const fault of ['scrolled','below']) {
  test('V11 · đúng thẻ khi bộ đếm hoặc hàng nằm ngoài màn hình · ' + fault, async () => {
    const { result,run,backs } = mock(fault);
    assert.equal(await run(),false);
    const row = result.steps.find(t => t.mode === 'delete');
    assert.equal(row.countBefore,2);
    assert.equal(row.listScrolls,fault === 'below' ? 1 : 0);
    assert.equal(row.card,'qa-1');
    assert.equal(row.cardRetained,true);
    assert.equal(backs.filter(s => s === 'inline').length,1);
    assert.ok(v11ImagesComplete(result,1));
  });
}

for (const fault of ['empty','stuck','wrong-confirm']) {
  test('V11 · dừng trước Back nếu chưa có xác nhận đúng thẻ · ' + fault, async () => {
    const { result,run,backs } = mock(fault);
    await assert.rejects(run(),Missing);
    const row = result.steps.find(t => t.mode === 'delete');
    assert.equal(row.status,'NOT_TESTED');
    assert.equal(row.listScrolls,fault === 'stuck' ? 4 : 0);
    assert.ok(result.images.includes('V11-avd/delete-1-list.png'));
    assert.ok(!backs.includes('inline'));
  });
}

test('V11 · gói khác có chữ launcher vẫn bị chặn trước ảnh hoặc thao tác kế tiếp', async () => {
  const { result,run,backs } = mock('foreign');
  await assert.rejects(run(),ForegroundError);
  assert.deepEqual(backs,['reader']);
  assert.deepEqual(result.images,['V11-avd/reader-1-before.png']);
});

for (const fault of ['home','launcher']) {
  test('V11 · cả 5 Back về ' + fault + ' đều là lỗi sản phẩm', async () => {
    const { result,run } = mock(fault);
    assert.equal(await run(),true);
    assert.equal(result.steps.filter(t => t.status === product).length,5);
    assert.ok(v11ImagesComplete(result,1));
    assert.equal(result.images.filter(f => f.endsWith('-after.png')).length,fault === 'home' ? 5 : 0);
  });
}

for (const [fault,mode] of Object.entries({ lost:'draft', extra:'draft', sheet:'draft', 'no-confirm':'draft',
  deleted:'delete', replaced:'delete', 'still-inline':'delete', reset:'settings', page:'reader', menu:'menu' })) {
  test('V11 · ' + fault + ' không PASS', async () => {
    const { result,run } = mock(fault);
    assert.equal(await run(),true);
    assert.deepEqual(result.steps.filter(t => t.status === product).map(t => t.mode),[mode]);
    assert.ok(v11ImagesComplete(result,1));
  });
}

for (const fault of ['unknown','missing-id','ime']) {
  test('V11 · thiếu bằng chứng ' + fault + ' trả NOT_TESTED', async () => {
    const { result,run,backs } = mock(fault);
    await assert.rejects(run(),Missing);
    assert.ok(result.steps.some(t => t.status === 'NOT_TESTED'));
    assert.equal(v11ImagesComplete(result,1),false);
    if (fault === 'ime') assert.equal(backs.length,0);
  });
}
