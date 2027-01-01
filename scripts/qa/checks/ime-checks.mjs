import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PNG } from 'pngjs';
import { artifacts, Missing, old } from '../shared/common.mjs';
import { ForegroundError } from '../android/android-foreground.mjs';
import { displayState, setDisplay, withDisplay } from '../android/android-display.mjs';
import { adjustedClosedBlank, blankBand, editorExampleTab, forms, geometry, imeCsv, imeFrame, imeReport, imeSummary, inputNodes, profiles } from '../shared/ime-measure.mjs';
import { parse } from '../shared/measure.mjs';
import { closeIme, enableSave, findEditorVerifyCheckbox, reveal, runIme, selectEditorExample, switchField } from '../android/android-ime.mjs';

const pause = async () => {};
const large = profiles[2];
const method = 'mInputShown=true';
const inset = 'InsetsSource id=3 type=ime frame=[0,1630][1080,2400] visible=true';

test('IME · chỉ Back khi IME mở, kiểm foreground hai phía và dừng ngay khi mất app',async () => {
  for (const fail of ['trước','sau',null]) {
    let open = true;
    const calls = [];
    const a = {
      info:large,
      shell:(_,key) => key === 'input_method' ? 'mInputShown=' + open : '',
      assertForeground() {
        const when = open ? 'trước' : 'sau';
        calls.push(when);
        if (fail === when) throw new ForegroundError('Sai foreground');
      },
      back() { calls.push('Back'); open = false; },
    };
    if (fail) await assert.rejects(closeIme(a,pause),ForegroundError);
    else {
      await closeIme(a,pause);
      await closeIme(a,pause);
    }
    assert.deepEqual(calls,fail === 'trước' ? ['trước'] : ['trước','Back','sau']);
  }
});

const baseline = artifacts + '/2026-12-19/baseline/726f1db/130dde05-fe22-4c37-87e7-b2053e0054ad/IME-avd.json';
test('IME · baseline c3bde5e có đủ 88 số đo, tách lỗi nút và chuyển ô', { skip:!fs.existsSync(baseline) }, () => {
  const { ime } = JSON.parse(fs.readFileSync(baseline,'utf8'));
  assert.equal(ime.rows.length,88);
  for (const row of ime.rows) {
    assert.equal(row.source,'InsetsSource ime');
    assert.equal(row.gapDp,(row.imeTopPx-row.bounds[3])*160/row.densityDpi);
    assert.equal(row.fieldPass,row.fullyVisible && row.gapDp >= 8);
    assert.equal(typeof row.clickable,'boolean');
  }
  assert.equal(ime.rows.filter(r => !r.fieldPass).length,47);
  assert.equal(ime.rows.filter(r => r.reason?.startsWith('Thiếu bounds nút')).length,72);
  assert.equal(ime.rows.filter(r => r.reason?.startsWith('Chưa đổi được ô')).length,5);
});

test('IME · chỉ nhận mép đang mở khớp màn hình, thiếu hoặc mâu thuẫn thì bỏ số đo', () => {
  for (const s of [inset,'mType=ime mFrame=[0,1630][1080,2400] mVisible=true',
    'mImeFrame=Rect(0, 1630 - 1080, 2400)','mImeFrame=[0,1630][1080,2400]']) {
    assert.equal(imeFrame(method,s,large).imeTopPx,1630);
  }
  assert.equal(imeFrame('',inset,large).imeTopPx,1630);
  assert.equal(imeFrame('mInputShown=false',inset.replace('true','false'),large).open,false);
  assert.equal(imeFrame('mInputShown=false',inset,large).open,null);
  for (const s of ['',inset.replace('true','false'),inset.replace('1080','720'),inset.replace('2400','2300'),
    inset.replace('1630','0'),inset.replace('type=ime','type=statusBars'),inset+'\nmImeFrame=[0,1600][1080,2400]']) {
    assert.equal(imeFrame(method,s,large).imeTopPx,undefined);
  }
});

test('IME · đo chính xác 8 dp, ô bị cắt, nút dưới IME và mất focus', () => {
  const row = { ...large, flow:'devine', index:0, action:'Tính kết quả' };
  const field = { cls:'EditText', b:[60,1473,1010,1608], focused:true };
  const nodes = [{ label:'Chiều cao' },field,{ label:row.action, cls:'Button', b:[20,1630,280,1750], clickable:true }];
  const frame = imeFrame(method,inset,row);
  const check = (args = row, initial = field.b) => geometry(args,nodes,frame,initial);
  assert.equal(check().gapDp,8);
  assert.equal(check().fieldPass,true);
  assert.equal(check().buttonAbove,false);
  const action = nodes.pop();
  assert.equal(check().buttonAbove,null);
  nodes.push({ ...action,visible:false,b:[0,0,0,0] });
  assert.deepEqual(check().buttonBounds,[0,0,0,0]);
  assert.equal(check().buttonState,'ngoài màn hình');
  assert.equal(check().buttonAbove,false);
  nodes.at(-1).b = [0,0,0,12];
  assert.equal(check().buttonAbove,null);
  nodes.pop();
  nodes.push(action);
  assert.equal(check(row,[60,1400,1010,1608]).fullyVisible,false);
  // Làm tròn subpixel WebView ở 440 dpi (tol = ceil(440/160) = 3 px): lệch 3 px đạt, cắt 4 px trượt.
  assert.equal(check(row,[60,1470,1010,1608]).fullyVisible,true);
  assert.equal(check(row,[60,1469,1010,1608]).fullyVisible,false);
  field.b[3]++;
  assert.equal(check().fieldPass,false);
  field.b[3] = 2079;
  assert.equal(check().gapDp,(1630-2079)*160/440);
  assert.equal(check().fullyVisible,false);
  assert.throws(() => check({ ...row,densityDpi:null }),Missing);
  assert.throws(() => geometry(row,nodes,{open:true},field.b),Missing);
  field.focused = false;
  assert.throws(() => check(),Missing);
  field.focused = true;
  field.b = [0,0,0,0];
  assert.throws(() => check(),Missing);
});

test('IME · nhận đúng ô trong XML audit, tách số trang, ghi chú, thẻ và hệ số Devine',
  { skip:!fs.existsSync(old) }, () => {
    const load = key => parse(fs.readFileSync(old+'/_data/android/ui-phoneL-'+key+'-port-obsidian.xml','utf8'),
      'app.anesthesiastudyhub.rs');
    const editor = load('resources-notebook-editor');
    assert.equal(inputNodes(editor,'editor').length,19);
    assert.deepEqual(inputNodes(editor,'editor')[3].b,[82,1944,981,2079]);
    assert.throws(() => inputNodes(editor.filter(n => n.label !== 'Tác giả hoặc tổ chức'),'editor'),Missing);
    const reader = inputNodes(load('reader-highlight-create'),'reader');
    assert.deepEqual(reader[1].b,[44,1782,1023,1845]);
    assert.equal(reader.length,2);
    const devine = load('resources-notebook-formula-keyboard');
    const [field] = inputNodes(devine,'devine');
    assert.equal(field.focused,true);
    const row = imeReport().rows.find(r => r.key === large.key && r.flow === 'devine');
    assert.equal(geometry(row,devine,imeFrame(method,inset,row),field.b).fieldPass,false);
  });

// Thứ tự DOM của Editor.tsx. Tọa độ x nhận diện ô theo chỉ số báo cáo, kể cả khi đổi ca.
function editorNodes(active, focused = null, checked = false) {
  const node = (label,cls,x,clickable = true) => ({ label,cls,clickable,visible:true,b:[x,500,x+15,590] });
  const text = label => node(label,'TextView',5,false);
  const field = (index,...labels) => [
    ...(labels.length ? labels : [forms.editor.fields[index]]).map(text),
    { ...node('','EditText',100+20*index),focused:focused === index },
  ];
  const first = active === 1 ? 15 : 17;
  return [
    ...[0,2,1,4,3,5,6,8,7,9,10].flatMap(i => field(i)), ...field(11,'Tên biến'),
    ...field(12), ...field(13), ...field(14),
    ...[1,2].map(i => ({ ...node('Ca '+i,'ToggleButton',80+i),checked:active === i })),
    text('Ví dụ kiểm chứng '+active+' / 2'),
    ...field(first,'x','· 1'), ...field(first+1,'Kết quả mong đợi · 1'),
    node('','CheckBox',50), text('Tôi đã đối chiếu nội dung với nguồn.'),
    node('Kiểm tra','Button',60), node(forms.editor.action,'Button',70,checked),
  ];
}

test('IME · giữ 19 chỉ số qua hai ca, từ chối đo ô của ca chưa mở', () => {
  for (const active of [1,2]) {
    const hidden = active === 1 ? [17,18] : [15,16];
    const nodes = editorNodes(active,active === 1 ? 15 : 17);
    const fields = inputNodes(nodes,'editor');
    assert.equal(fields.length,19);
    assert.equal(fields.filter(Boolean).length,17);
    for (const [i,field] of fields.entries()) {
      if (hidden.includes(i)) assert.equal(field,null);
      else assert.equal(field.b[0],100+20*i);
      if (i >= 15) assert.equal(editorExampleTab(nodes,i),hidden.includes(i)
        ? nodes.find(n => n.label === 'Ca '+(3-active)) : null);
    }
    const row = { ...large,flow:'editor',index:hidden[0],action:forms.editor.action };
    assert.throws(() => geometry(row,nodes,imeFrame(method,inset,row),fields[0].b),Missing);
  }
});

test('IME · không đo khi thiếu nhãn, sai thứ tự, lẫn ca hoặc thiếu bằng chứng chọn ca', () => {
  const nodes = editorNodes(1);
  const replace = (label,props) => nodes.map(n => n.label === label ? { ...n,...props } : n);
  for (const invalid of [
    replace('Tên nguồn',{ label:'Tác giả hoặc tổ chức' }), replace('Tên biến',{ label:'Biến khác' }),
    replace('x',{ label:'y' }), replace('Kết quả mong đợi · 1',{ label:'Kết quả' }),
    replace('Ca 2',{ label:'Ca 1' }), replace('Ca 1',{ cls:'TextView' }),
    replace('Ví dụ kiểm chứng 1 / 2',{ label:'Ví dụ kiểm chứng 1 / 3' }),
    replace('Ví dụ kiểm chứng 1 / 2',{ label:'Ví dụ kiểm chứng 2 / 2' }),
    replace(forms.editor.action,{ cls:'TextView' }), nodes.filter(n => n.label !== forms.editor.action),
  ]) assert.throws(() => editorExampleTab(invalid,17),Missing);
});

test('IME · chỉ chuyển ca khi đã đóng IME, xác minh ca mới sau chạm', async () => {
  const row = { ...large,flow:'editor',index:15 };
  for (const state of ['đã chọn','IME mở','IME mở lại','vô hiệu','không chuyển','đổi ca']) {
    let active = state === 'đã chọn' ? 1 : 2;
    let reads = 0, taps = 0;
    const a = {
      info:large,
      dump() {
        const nodes = editorNodes(active);
        if (state === 'vô hiệu') nodes.find(n => n.label === 'Ca 1').clickable = false;
        return nodes;
      },
      shell(cmd,key) {
        assert.equal(cmd,'dumpsys');
        if (key === 'window') return '';
        reads++;
        return 'mInputShown='+(state === 'IME mở' || (state === 'IME mở lại' && reads > 1));
      },
      tapXY([x]) {
        assert.equal(x,81);
        taps++;
        if (state === 'đổi ca') active = 1;
      },
    };
    if (state === 'đã chọn' || state === 'đổi ca') await selectEditorExample(a,row,pause);
    else await assert.rejects(selectEditorExample(a,row,pause),Missing);
    assert.equal(taps,state === 'đổi ca' || state === 'không chuyển' ? 1 : 0);
  }
});

test('IME · checkbox không nhãn chỉ chấp nhận đúng một câu xác nhận không bấm được', () => {
  const nodes = editorNodes(1);
  const box = nodes.find(n => n.cls === 'CheckBox');
  const label = nodes[nodes.indexOf(box)+1];
  assert.equal(findEditorVerifyCheckbox(nodes),box);
  for (const invalid of [
    { ...label,clickable:true }, { ...label,cls:'Button' }, { ...label,label:'Nhãn khác' },
  ]) assert.equal(findEditorVerifyCheckbox(nodes.map(n => n === label ? invalid : n)),undefined);
  assert.equal(findEditorVerifyCheckbox(nodes.flatMap(n => n === label ? [n,n] : n)),undefined);
  assert.equal(findEditorVerifyCheckbox([...nodes,nodes.at(-1)]),undefined);
});

test('IME · từ chối thao tác lưu với tiêu đề có sẵn, kể cả khi nút đã bật', async () => {
  for (const checked of [true,false]) {
    const nodes = editorNodes(2,null,checked);
    nodes.find(n => n.cls === 'EditText').value = 'QA synthetic';
    const a = { dump:() => nodes, tapXY:() => assert.fail('Không được chạm') };
    await assert.rejects(enableSave(a,{ ...large,flow:'editor',index:18 },pause),/Không phải mục QA trống/);
  }
});

test('IME · ảnh cùng hệ px, so dải trống mới trong viewport và loại vùng bàn phím', () => {
  const p = { width:160,height:320,densityDpi:160 };
  const img = new PNG(p);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = (i/4)%p.width;
    img.data[i+3] = 255;
  }
  const original = PNG.sync.write(img);
  img.data.fill(255,160*180*4);
  const after = PNG.sync.write(img);
  assert.equal(blankBand(original,after,p,180),0);
  assert.equal(blankBand(original,after,p,320),140);
  assert.equal(blankBand(after,after,p,320),0);
  assert.throws(() => blankBand(original,after,large,320),Missing);
});

test('IME · nền cũ 240 px (~107 dp) cuộn theo nhãn, khe mới đúng 96 dp vẫn bị bắt', () => {
  const p = { width:160, height:1600, densityDpi:360 };
  const draw = (start, length, label = 1) => {
    const img = new PNG(p);
    for (let y = 0; y < p.height; y++) {
      for (let x = 0; x < p.width; x++) {
        const i = (y*p.width+x)*4;
        img.data[i] = y >= start && y < start+length ? 20 : (x*7 + (y-start)*label) & 255;
        img.data[i+3] = 255;
      }
    }
    return PNG.sync.write(img);
  };
  const before = draw(987,240);
  for (const offset of [75,151,203,284,777]) {
    assert.equal(blankBand(before,draw(987-offset,240),p,p.height),0);
  }
  assert.equal(blankBand(before,draw(836,240,2),p,p.height),240/2.25);
  assert.equal(blankBand(draw(0,0),draw(836,216),p,p.height),96);
  assert.equal(blankBand(before,draw(1384,216),p,p.height),96);
});

for (const [sha, id, expected] of [['2ead82c','4a92dede-9875-4379-bbd7-ce473465c844',6],
  ['fe4148a','9d469820-2496-46c6-8e0e-fb7d7280148d',2]]) {
  const dir = artifacts + '/2026-12-20/baseline/' + sha + '/' + id;
  test('IME · đọc lại ảnh NP05J ' + id.slice(0,8), { skip: !fs.existsSync(dir + '/IME-device.json') }, () => {
    const { ime } = JSON.parse(fs.readFileSync(dir + '/IME-device.json'));
    const rows = ime.rows.filter(r => r.flow === 'editor' && r.blankDpAdjusted >= 96);
    assert.equal(rows.length,expected);
    for (const r of rows) {
      const read = key => fs.readFileSync(dir + '/' + r[key]);
      for (const key of ['open','closed']) {
        assert.ok(blankBand(read('before'),read(key),r,key === 'open' ? r.imeTopPx : r.height) < 96);
      }
    }
  });
}

function display(size, density, font) {
  const state = { size,density,font };
  const calls = [];
  const shell = (cmd,key,value,setting,v) => {
    calls.push([cmd,key,value,setting,v]);
    if (cmd === 'wm') {
      if (value) { state[key] = value === 'reset' ? null : value; return ''; }
      return 'Physical '+key+': '+(key === 'size' ? '1080x2400' : '440') +
        (state[key] ? '\nOverride '+key+': '+state[key] : '');
    }
    assert.equal(cmd,'settings');
    if (setting === 'default_input_method') return 'qa.ime/.LatinIME';
    assert.equal(setting,'font_scale');
    if (key === 'get') return state.font;
    state.font = key === 'delete' ? 'null' : v;
  };
  return { shell, calls, ownsPort:() => true, adb:args => args[0] === 'emu' ? 'ash_audit_v030' : '35', info:{ width:1080,height:2400,dpi:440,fontScale:1,api:35 }, assertForeground() {} };
}

test('IME · finally giữ override trùng giá trị vật lý, khóa vắng và chuỗi scale khi mất foreground',async () => {
  for (const initial of [[null,null,'null'],['1080x2400','440','1.00'],['900x1800','410','1.15']]) {
    const a = display(...initial);
    const before = displayState(a.shell);
    const info = { ...a.info };
    await assert.rejects(withDisplay(a,async () => {
      await setDisplay(a,profiles[1],pause);
      assert.equal(a.info.width,720);
      assert.equal(a.info.fontScale,1.3);
      throw new ForegroundError('Dừng');
    },pause),ForegroundError);
    assert.deepEqual(displayState(a.shell),before);
    assert.deepEqual(a.info,info);
  }
});

test('IME · lỗi giữa cấu hình vẫn thử khôi phục cả ba, từ chối kết quả sai khi đọc lại',async () => {
  const a = display(null,null,'1.0');
  const shell = a.shell;
  a.shell = (...args) => {
    if (args.join(' ') === 'wm density 320') throw new Error('lỗi density');
    if (args.join(' ') === 'wm size reset') return '';
    return shell(...args);
  };
  await assert.rejects(withDisplay(a,() => setDisplay(a,profiles[0],pause),pause),/Không khôi phục/);
  assert.ok(a.calls.some(args => args[2] === 'reset'));
  assert.ok(a.calls.some(args => args[4] === '1.0'));
});

test('IME · mất PID, sai tên hoặc API trước từng lệnh ghi thì dừng cả hai lớp khôi phục',async () => {
  for (const fail of ['PID','name','api']) {
    for (let limit = 0; limit < 6; limit++) {
      const a = display(null,null,'null');
      const writes = () => a.calls.filter(([cmd,key,v]) => cmd === 'wm' ? v : key !== 'get').length;
      let failed = false, checked = [];
      const failNow = field => {
        checked.push(field);
        if (failed || field !== fail || writes() !== limit) return false;
        failed = true;
        return true;
      };
      a.ownsPort = () => !failNow('PID');
      a.adb = args => args[0] === 'emu' ? (failNow('name') ? 'other' : 'ash_audit_v030')
        : failNow('api') ? '34' : '35';
      const shell = a.shell;
      a.shell = (...args) => {
        if (args[0] === 'wm' ? args[2] : args[1] !== 'get') {
          assert.deepEqual(checked.slice(-3),['PID','name','api']);
          checked = [];
        }
        return shell(...args);
      };
      await assert.rejects(withDisplay(a, () => withDisplay({...a},
        () => setDisplay(a,profiles[0],pause),pause),pause),/Claude.*thủ công/);
      assert.equal(writes(),limit);
      assert.ok(failed);
    }
  }
});

test('IME · mất cổng trong lúc đo thì finally không gửi lệnh khôi phục nào',async () => {
  const a = display(null,null,'null');
  await assert.rejects(withDisplay(a,async () => {
    a.calls.length = 0;
    a.ownsPort = () => false;
  },pause),/Claude.*thủ công/);
  assert.deepEqual(a.calls,[]);
});

test('IME · CSV và JSON có đủ 88 dòng kể cả khi chưa chạy, không kết luận cho máy thật',async () => {
  const ime = imeReport();
  assert.deepEqual(profiles.map(p => Math.round(p.width*160/p.densityDpi)),[360,360,393,393]);
  assert.equal(ime.rows.length,88);
  assert.ok(ime.rows.every(r => r.status === 'NOT_TESTED'));
  assert.ok(Object.values(ime.realDevice).every(x => x === 'NOT_TESTED'));
  const csv = imeCsv(ime.rows);
  assert.equal(csv.trim().split('\r\n').length,89);
  assert.match(csv,/"Chương, mục, trang in hoặc trang PDF"/);
  await assert.rejects(runIme({ usb:true },{ result:{ ime,target:'device' } },pause),Missing);
});

test('IME · chạy ngoại tuyến đủ ba luồng, 12 lần chạm có phản hồi, đổi ô và khôi phục',async t => {
  const a = display('1080x2400','440','1.0');
  const shell = a.shell;
  const before = displayState(shell);
  const ime = imeReport();
  const shots = new Set();
  const exits = [];
  const c = { result:{ target:'avd',ime }, step() {}, shot(key) {
    assert.ok(!shots.has(key));
    shots.add(key);
    return key+'.png';
  } };
  // So ảnh PNG thật đã kiểm riêng. Ở đây dùng bộ đệm dùng chung cho cả 88 ô.
  const pixels = Buffer.alloc(1080*2400*4);
  t.mock.method(PNG.sync,'read',image => image);
  let flow, focused, text, checked, response, taps = 0, scrolled, hidden = false, swipes = 0;
  let active, tabTaps = 0;
  const open = name => { flow = name; focused = null; text = ''; checked = response = scrolled = false; };
  const node = (label,cls,x) => ({ label,cls,visible:true,clickable:true,b:[x,500,x+15,590] });
  Object.assign(a,{
    active:() => true, png:() => ({ ...a.info,data:pixels }),
    shell(cmd,...args) {
      if (cmd === 'dumpsys') {
        if (args[0] === 'input_method') return 'mInputShown='+(focused !== null);
        return 'type=ime frame=[0,1000]['+a.info.width+','+a.info.height+'] visible='+(focused !== null);
      }
      if (cmd === 'input') {
        if (args[0] === 'swipe') {
          assert.equal(focused,0);
          assert.ok(args[2] < 1000 && args[4] < 1000);
          swipes++;
          scrolled = flow === 'editor';
          return;
        }
        assert.equal(args[0],'text');
        text = args[1];
        return;
      }
      return shell(cmd,...args);
    },
    back() { assert.notEqual(focused,null); focused = null; },
    reader() {}, draft() { open('reader'); },
    tap(rx) {
      if (rx.test('Sổ tay')) {
        assert.equal(flow, 'osce');
        open('handbook');
      }
      if (rx.test('Thêm mục')) {
        assert.equal(flow, 'handbook');
        active = 1;
        open('editor');
      }
    },
    tapXY([x]) {
      if (x === 10) {
        assert.ok(!['reader','confirm'].includes(flow));
        if (flow === 'shelf') exits.push('Tổng quan');
        return open(null);
      }
      if (x === 12) {
        assert.equal(focused,null);
        assert.equal(text,'qaime');
        exits.push('Hủy');
        if (a.info.fontScale === 1.3) return open('confirm');
        response = true;
        return;
      }
      if (x === 14) {
        assert.equal(flow,'confirm');
        exits.push('Bỏ thay đổi');
        open('reader');
        response = true;
        return;
      }
      if (x === 16) {
        assert.equal(response,true);
        exits.push('Về tủ sách');
        return open('shelf');
      }
      if (x === 18) return open('osce');
      if (x === 30) {
        assert.equal(flow, 'handbook');
        return open('devine');
      }
      if (x === 50) { checked = true; return; }
      if (x === 81 || x === 82) {
        assert.equal(flow,'editor');
        assert.equal(focused,null);
        assert.equal(x,82);
        active = x - 80;
        tabTaps++;
        return;
      }
      if (x === 70) {
        assert.notEqual(focused,null);
        assert.ok(flow !== 'editor' || checked);
        taps++;
        response = true;
        focused = null;
        return;
      }
      focused = (x-100)/20;
      if (flow === 'editor' && !hidden && focused >= 15) assert.equal(active,focused < 17 ? 1 : 2);
    },
    dump() {
      const nodes = [node('Tổng quan','Button',10),node('Cân nặng lý tưởng theo Devine','Button',30)];
      if (!flow) return [...nodes,node('Tổng quan học tập','TextView',5),node('OSCE 2 đến hạn','Button',18)];
      if (flow === 'handbook') return nodes;
      if (flow === 'shelf') return nodes;
      if (flow === 'confirm') return [node('Bỏ thay đổi chưa lưu?','Dialog',1),
        node('Ở lại','Button',2),node('Bỏ thay đổi','Button',14)];
      if (response && flow === 'reader') return [...nodes,node('Nội dung PDF: QA synthetic','View',20),
        node('Về tủ sách','Button',16)];
      if (flow === 'reader') nodes.push(node('Đóng khung ghi chú highlight','Button',8));
      // Lượt đầu đo Editor theo ca, lượt sau kiểm lại form cũ có đủ 19 ô.
      if (flow === 'editor' && !hidden) return [...nodes,...editorNodes(active,focused,checked),
        ...(response ? [node('Còn thiếu · b','TextView',90)] : [])];
      const { fields,action } = forms[flow];
      const inputs = fields.map((name,i) => [
        node(name,'TextView',5),{ ...node(i === fields.length-1 ? text : '','EditText',100+i*20),focused:focused === i },
      ]);
      if (hidden && focused === 0 && inputs[1] && !scrolled) inputs[1][1].b = [120,950,135,1040];
      nodes.push(...(flow === 'reader' ? inputs.reverse() : inputs).flat(),
        { ...node('Tôi đã đối chiếu nội dung với nguồn.','CheckBox',50),checked },
        { ...node(action,'Button',70), clickable: flow !== 'editor' || checked });
      if (hidden && focused !== null) Object.assign(nodes.at(-1),{visible:false,b:[0,0,0,0]});
      if (flow === 'reader') nodes.push(node('Hủy','Button',12));
      if (response) nodes.push(node('Còn thiếu · b','TextView',90));
      return nodes;
    },
  });
  assert.equal(await runIme(a,c,pause),false);
  assert.equal(taps,12);
  assert.equal(tabTaps,profiles.length);
  for (const row of ime.rows.filter(r => r.flow === 'editor' && r.index === 0)) {
    assert.equal(row.switchMeasurement.field,'Viết tắt và thẻ chủ đề');
    assert.equal(row.switchMeasurement.bounds[0],140);
  }
  assert.deepEqual(exits,profiles.flatMap(() => ['Về tủ sách','Tổng quan']));
  exits.length = 0;
  assert.equal(ime.rows.filter(row => row.switched).length,8);
  assert.equal(ime.rows.filter(row => row.tapStatus === 'PASS').length,12);
  assert.ok(ime.rows.every(row => row.status === 'PASS' && row.before && row.open && row.closed));
  assert.deepEqual(displayState(shell),before);
  hidden = true;
  shots.clear();
  c.result.ime = imeReport();
  assert.equal(await runIme(a,c,pause),true);
  const { rows } = c.result.ime;
  assert.equal(tabTaps,profiles.length);
  for (const row of rows.filter(r => r.flow === 'editor' && r.index === 0)) {
    assert.equal(row.switchMeasurement.field,'Phạm vi và tình huống giả định');
  }
  assert.ok(rows.every(row => row.fieldStatus === 'PASS' && row.status === 'PRODUCT_BUG_REPRODUCED' &&
    row.buttonState === 'ngoài màn hình' && row.buttonAbove === false));
  assert.equal(taps,12);
  assert.equal(swipes,16);
  assert.deepEqual(exits,profiles.flatMap(p => ['Hủy',...(p.fontScale === 1.3 ? ['Bỏ thay đổi'] : []),
    'Về tủ sách','Tổng quan']));
  assert.equal(rows.filter(r => r.switchStatus === 'PASS' && r.switched).length,4);
  assert.equal(rows.filter(r => r.switchStatus === 'NOT_TESTED' && r.switchReason).length,4);
  assert.deepEqual(displayState(shell),before);
});

test('IME · adjustedClosedBlank chỉ loại trừ đệm cuối vùng cuộn hợp lệ, giữ lỗi giữa form, che node và >120 dp', () => {
  const p = { width: 160, height: 320, densityDpi: 160, flow: 'editor', action: 'Lưu và kích hoạt' };
  const makeImg = blankRange => {
    const img = new PNG(p);
    for (let y = 0; y < p.height; y++) {
      const isBlank = blankRange && y >= blankRange[0] && y < blankRange[1];
      for (let x = 0; x < p.width; x++) {
        const k = (y * p.width + x) * 4;
        img.data[k] = isBlank ? 20 : (x * 7) % 255;
        img.data[k + 1] = isBlank ? 20 : 120;
        img.data[k + 2] = isBlank ? 20 : 200;
        img.data[k + 3] = 255;
      }
    }
    return PNG.sync.write(img);
  };
  const before = makeImg(null);
  const baseNodes = [
    { label: 'Lưu và kích hoạt', cls: 'Button', visible: true, clickable: true, b: [40, 150, 150, 180] },
    { label: 'Điều hướng di động', cls: 'View', visible: true, clickable: false, b: [0, 285, 160, 320] },
  ];
  // 1. Đệm cuối 100 dp giữa action (180) và bottom nav (285), không có node giao -> loại trừ, adjustedDp = 0.
  const padClosed = makeImg([182, 282]);
  const rPad = adjustedClosedBlank(before, padClosed, baseNodes, p, p.height);
  assert.equal(rPad.rawDp, 100);
  assert.equal(rPad.scrollEndPadDp, 100);
  assert.equal(rPad.adjustedDp, 0);
  assert.match(rPad.note, /resources\.css:888/);
  // 2. Dải 100 dp nằm giữa nội dung (y=40..140, phía trên nút hành động) -> KHÔNG loại trừ.
  const midClosed = makeImg([40, 140]);
  const rMid = adjustedClosedBlank(before, midClosed, baseNodes, p, p.height);
  assert.equal(rMid.scrollEndPadDp, 0);
  assert.equal(rMid.adjustedDp, 100);
  // 3. Dải 100 dp dưới action nhưng có node hiển thị giao với dải -> KHÔNG loại trừ.
  const withChild = [...baseNodes, { label: 'Thông báo lỗi', cls: 'TextView', visible: true, b: [10, 200, 120, 220] }];
  const rCover = adjustedClosedBlank(before, padClosed, withChild, p, p.height);
  assert.equal(rCover.scrollEndPadDp, 0);
  assert.equal(rCover.adjustedDp, 100);
  // 4. Dải 140 dp vượt trần 120 dp (inset IME tồn dư) -> KHÔNG loại trừ.
  const stuckNodes = [
    { label: 'Lưu và kích hoạt', cls: 'Button', visible: true, clickable: true, b: [40, 100, 150, 130] },
    { label: 'Điều hướng di động', cls: 'View', visible: true, clickable: false, b: [0, 285, 160, 320] },
  ];
  const stuckClosed = makeImg([135, 275]);
  const rStuck = adjustedClosedBlank(before, stuckClosed, stuckNodes, p, p.height);
  assert.equal(rStuck.scrollEndPadDp, 0);
  assert.equal(rStuck.adjustedDp, 140);
  // 5. Viền ngang trên phẳng của "Điều hướng di động" khiến blankBands lấn <= 12 dp qua nav.b[1] và sai số DPR <= 1 dp ở action.b[3].
  const navOverlapNodes = [
    { label: 'Lưu và kích hoạt', cls: 'Button', visible: true, clickable: true, b: [40, 150, 150, 183] },
    { label: 'Điều hướng di động', cls: 'View', visible: true, clickable: false, b: [0, 280, 160, 320] },
  ];
  const navOverlapClosed = makeImg([182, 290]);
  const rNavOverlap = adjustedClosedBlank(before, navOverlapClosed, navOverlapNodes, p, p.height);
  assert.equal(rNavOverlap.rawDp, 108);
  assert.equal(rNavOverlap.scrollEndPadDp, 98);
  assert.equal(rNavOverlap.adjustedDp, 0);
  // 5b. Luồng khác editor (devine) dùng ghi chú trung tính, không dẫn resources.css:888.
  const devineRow = { ...p, flow: 'devine', action: 'Tính kết quả' };
  const devineNodes = [
    { label: 'Tính kết quả', cls: 'Button', visible: true, clickable: true, b: [40, 150, 150, 180] },
    { label: 'Điều hướng di động', cls: 'View', visible: true, clickable: false, b: [0, 285, 160, 320] },
  ];
  const rDevine = adjustedClosedBlank(before, padClosed, devineNodes, devineRow, p.height);
  assert.equal(rDevine.scrollEndPadDp, 100);
  assert.doesNotMatch(rDevine.note, /resources\.css:888/);
  // 6. Vượt trần 120 dp dù band.y1 lấn qua nav.b[1] vẫn KHÔNG được loại trừ.
  const stuckNavNodes = [
    { label: 'Lưu và kích hoạt', cls: 'Button', visible: true, clickable: true, b: [40, 100, 150, 140] },
    { label: 'Điều hướng di động', cls: 'View', visible: true, clickable: false, b: [0, 280, 160, 320] },
  ];
  const stuckNavClosed = makeImg([140, 290]);
  const rStuckNav = adjustedClosedBlank(before, stuckNavClosed, stuckNavNodes, p, p.height);
  assert.equal(rStuckNav.scrollEndPadDp, 0);
  assert.equal(rStuckNav.adjustedDp, 150);
  // 7. Dải <= 120 dp phía trên nav.b[1] nhưng phủ sâu (> 12 dp) qua thanh "Điều hướng di động" -> KHÔNG được loại trừ.
  const coverNavClosed = makeImg([182, 320]);
  const rCoverNav = adjustedClosedBlank(before, coverNavClosed, navOverlapNodes, p, p.height);
  assert.equal(rCoverNav.scrollEndPadDp, 0);
  assert.equal(rCoverNav.adjustedDp, 138);
});

test('IME · enableSave không bỏ tick khi gọi lần hai dù WebView báo checked=false, và báo Missing nếu nút vẫn tắt', async () => {
  const row = { ...profiles[0], flow: 'editor', index: 18, action: forms.editor.action };
  let taps = 0, enabled = false, forceDisabled = false;
  const makeNodes = () => {
    const inputs = forms.editor.fields.flatMap((name, i) => [
      { label: name, cls: 'TextView', visible: true, b: [10, 250 + i * 2, 100, 252 + i * 2] },
      { label: '', cls: 'EditText', visible: true, b: [10, 260 + i * 2, 100, 262 + i * 2] },
    ]);
    return [
      ...inputs,
      // Mô phỏng quirk WebView: checked luôn là false kể cả sau khi đã tick.
      { label: 'Tôi đã đối chiếu nội dung với nguồn.', cls: 'CheckBox', visible: true, clickable: true, checked: false, b: [20, 500, 300, 560] },
      { label: forms.editor.action, cls: 'Button', visible: true, clickable: enabled && !forceDisabled, b: [300, 600, 650, 660] },
    ];
  };
  const a = {
    dump: async () => makeNodes(),
    tapXY() { taps++; enabled = !enabled; },
    shell() {},
  };
  await enableSave(a, row, pause);
  assert.equal(taps, 1);
  assert.equal(enabled, true);
  // Gọi lần hai ở ô cuối: nút đã clickable -> KHÔNG được chạm checkbox lần nữa.
  await enableSave(a, row, pause);
  assert.equal(taps, 1);
  assert.equal(enabled, true);
  // Nếu sau khi chạm mà nút vẫn không bật -> báo Missing rõ ràng.
  enabled = false; forceDisabled = true;
  await assert.rejects(enableSave(a, row, pause), /vẫn chưa bật/);
});

test('IME · imeSummary đếm đủ đạt, PRODUCT_BUG_REPRODUCED và NOT_TESTED khớp CSV', () => {
  const rows = [
    { status: 'PASS' }, { status: 'PASS' },
    { status: 'PRODUCT_BUG_REPRODUCED' },
    { status: 'NOT_TESTED' },
  ];
  assert.deepEqual(imeSummary(rows), { total: 4, pass: 2, bug: 1, notTested: 1, measured: 3 });
});

test('IME · reveal tabletL devine vuốt cột trái .rs-menu (< 0.28w) và giữ fallback 0.62w khi không ở menu', async () => {
  const row = { phone: 'tabletL', width: 2400, height: 1504, densityDpi: 360, fontScale: 1, key: 'tabletL-fs100', flow: 'devine', index: 0, action: 'Tính kết quả' };
  const swipes = [];
  let step = 0;
  const a = {
    dump: async () => [
      { label: 'Chiều cao', cls: 'TextView', visible: true, b: [900, 300, 1200, 360] },
      step++ === 0
        ? { label: 'Cân nặng lý tưởng theo Devine', cls: 'Button', visible: false, clickable: true, b: [100, 1480, 620, 1560] }
        : { label: 'Cân nặng lý tưởng theo Devine', cls: 'Button', visible: true, clickable: true, b: [100, 700, 620, 780] },
    ],
    shell(cmd, ...args) {
      assert.equal(cmd, 'input');
      assert.equal(args[0], 'swipe');
      swipes.push(args.slice(1));
    },
  };
  await reveal(a, row, nodes => nodes.find(n => n.cls === 'Button' && /theo Devine\b/.test(n.label)), pause, { inMenu: true });
  assert.equal(swipes.length, 1);
  assert.ok(swipes[0][0] < row.width * 0.28, `x=${swipes[0][0]} phải nhỏ hơn 0.28w`);
  assert.equal(swipes[0][0], Math.round(row.width * 0.14));
  assert.ok(swipes[0][1] > swipes[0][3], 'phải vuốt lên để lộ nút phía dưới');

  swipes.length = 0; step = 0;
  await reveal(a, row, nodes => nodes.find(n => n.cls === 'Button' && /theo Devine\b/.test(n.label)), pause);
  assert.equal(swipes[0][0], Math.round(row.width * 0.62));
});

test('IME · reveal tabletL editor 2 cột vuốt trên cột phải .rs-editor-rail tránh kẹt textarea/select cột trái', async () => {
  const row = { phone: 'tabletL', width: 2400, height: 1504, densityDpi: 360, fontScale: 1, key: 'tabletL-fs100', flow: 'editor', index: 3, action: 'Lưu và kích hoạt' };
  const swipes = [];
  let step = 0;
  const a = {
    dump: async () => [
      { label: 'Viết tắt và thẻ chủ đề', cls: 'EditText', visible: true, b: [1035, 625, 1503, 735] },
      { label: 'Phạm vi và tình huống giả định', cls: 'EditText', visible: true, b: [126, 980, 1503, 1180] },
      step++ === 0
        ? { label: 'Tác giả hoặc tổ chức', cls: 'EditText', visible: false, b: [0, 0, 0, 0] }
        : { label: 'Tác giả hoặc tổ chức', cls: 'EditText', visible: true, b: [164, 740, 798, 852] },
      { label: 'Lưu và kích hoạt', cls: 'Button', visible: true, clickable: true, b: [1690, 620, 2315, 730] },
    ],
    shell(cmd, ...args) {
      assert.equal(cmd, 'input');
      assert.equal(args[0], 'swipe');
      swipes.push(args.slice(1));
    },
  };
  await reveal(a, row, nodes => nodes.find(n => n.label === 'Tác giả hoặc tổ chức'), pause);
  assert.equal(swipes.length, 1);
  assert.equal(swipes[0][0], Math.round((1690 + 2315) / 2));
});

test('IME · reveal reader trừ chiều cao footer và tính đúng hướng above khi Thẻ thuật ngữ ở trên', async () => {
  // Ca 1: ngăn biên phải tabletL, ô nằm dưới mép trên của .annotation-footer (1380) dù chưa vượt dialog.b[3] (1504).
  const wideRow = { phone: 'tabletL', width: 2400, height: 1504, densityDpi: 360, fontScale: 1, key: 'tabletL-fs100', flow: 'reader', index: 0, action: 'Lưu highlight' };
  const swipes = [];
  let step = 0;
  const makeWideNodes = () => [
    { label: 'Tạo hoặc chỉnh sửa highlight và ghi chú lề', cls: 'Dialog', visible: true, b: [1590, 68, 2400, 1504] },
    { label: 'Đóng khung ghi chú highlight', cls: 'Button', visible: true, clickable: true, b: [2280, 90, 2380, 180] },
    { label: 'Ghi chú lề', cls: 'EditText', visible: true, b: [1620, 400, 2360, 520] },
    step++ === 0
      ? { label: 'Thẻ thuật ngữ', cls: 'EditText', visible: true, b: [1620, 1320, 2360, 1410] }
      : { label: 'Thẻ thuật ngữ', cls: 'EditText', visible: true, b: [1620, 900, 2360, 990] },
    { label: 'Hủy', cls: 'Button', visible: true, clickable: true, b: [1920, 1380, 2080, 1476] },
    { label: 'Lưu highlight', cls: 'Button', visible: true, clickable: true, b: [2100, 1380, 2360, 1476] },
  ];
  const aWide = {
    dump: async () => makeWideNodes(),
    shell(cmd, ...args) { assert.equal(cmd, 'input'); swipes.push(args.slice(1)); },
  };
  await reveal(aWide, wideRow, nodes => inputNodes(nodes, 'reader')[0], pause);
  assert.equal(swipes.length, 1);
  assert.equal(swipes[0][0], Math.round((1590 + 2400) / 2));
  assert.equal(swipes[0][1], Math.round(68 + (1380 - 68) * 0.75));
  assert.equal(swipes[0][3], Math.round(68 + (1380 - 68) * 0.28));

  // Ca 2: sheet đáy portrait, DOM [Ghi chú lề, Thẻ thuật ngữ]; Thẻ thuật ngữ ngoài khung [0,0,0,0] và Ghi chú lề đang hiện -> above = true (vuốt xuống).
  const portRow = { phone: 'phoneL', width: 1080, height: 2400, densityDpi: 440, fontScale: 1, key: 'phoneL-fs100', flow: 'reader', index: 0, action: 'Lưu highlight' };
  swipes.length = 0; step = 0;
  const makePortNodes = () => [
    { label: 'Tạo hoặc chỉnh sửa highlight và ghi chú lề', cls: 'Dialog', visible: true, b: [0, 700, 1080, 2400] },
    { label: 'Đóng khung ghi chú highlight', cls: 'Button', visible: true, clickable: true, b: [940, 720, 1050, 820] },
    { label: 'Ghi chú lề', cls: 'EditText', visible: true, b: [60, 1100, 1020, 1220] },
    step++ === 0
      ? { label: 'Thẻ thuật ngữ', cls: 'EditText', visible: false, b: [0, 0, 0, 0] }
      : { label: 'Thẻ thuật ngữ', cls: 'EditText', visible: true, b: [60, 920, 1020, 1020] },
    { label: 'Lưu highlight', cls: 'Button', visible: true, clickable: true, b: [700, 2240, 1040, 2340] },
  ];
  const aPort = {
    dump: async () => makePortNodes(),
    shell(cmd, ...args) { assert.equal(cmd, 'input'); swipes.push(args.slice(1)); },
  };
  await reveal(aPort, portRow, nodes => inputNodes(nodes, 'reader')[0], pause);
  assert.equal(swipes.length, 1);
  assert.equal(swipes[0][0], Math.round(1080 * 0.62));
  assert.equal(swipes[0][1], Math.round(700 + (2240 - 700) * 0.28));
  assert.equal(swipes[0][3], Math.round(700 + (2240 - 700) * 0.75));
});

test('IME · switchField reader ngăn biên phải tabletL vuốt trong tâm dialog và trừ chiều cao footer', async t => {
  const pixels = Buffer.alloc(2400 * 1504 * 4);
  t.mock.method(PNG.sync, 'read', image => image);
  const imeTopPx = 900;
  const footerTop = 780;
  const top = Math.max(1504 * 0.16, 68);
  const swipes = [];
  const taps = [];
  let step = 0;
  let focusedNote = false;
  const makeNodes = (withDialog) => [
    ...(withDialog ? [{ label: 'Tạo hoặc chỉnh sửa highlight và ghi chú lề', cls: 'Dialog', visible: true, b: [1590, 68, 2400, 1504] }] : []),
    { label: 'Đóng khung ghi chú highlight', cls: 'Button', visible: true, clickable: true, b: [2280, 90, 2380, 180] },
    focusedNote
      ? { label: 'Ghi chú lề', cls: 'EditText', visible: true, focused: true, b: [1620, 480, 2360, 560] }
      : step === 0
        ? { label: 'Ghi chú lề', cls: 'EditText', visible: true, focused: false, b: [1620, 740, 2360, 820] }
        : { label: 'Ghi chú lề', cls: 'EditText', visible: true, focused: false, b: [1620, 480, 2360, 560] },
    { label: 'Thẻ thuật ngữ', cls: 'EditText', visible: true, focused: !focusedNote, b: [1620, 320, 2360, 400] },
    { label: 'Hủy', cls: 'Button', visible: true, clickable: true, b: [1920, footerTop, 2080, 876] },
    { label: 'Lưu highlight', cls: 'Button', visible: true, clickable: true, b: [2100, footerTop, 2360, 876] },
  ];
  const makeEnv = (withDialog) => {
    step = 0;
    focusedNote = false;
    swipes.length = 0;
    taps.length = 0;
    const row = { phone: 'tabletL', width: 2400, height: 1504, densityDpi: 360, fontScale: 1, key: 'tabletL-fs100', flow: 'reader', index: 0, action: 'Lưu highlight', imeTopPx };
    const image = { width: 2400, height: 1504, data: pixels };
    const a = {
      info: { width: 2400, height: 1504, dpi: 360, fontScale: 1 },
      shell(cmd, ...args) {
        if (cmd === 'dumpsys') {
          return args[0] === 'input_method'
            ? 'mInputShown=true'
            : `type=ime frame=[0,${imeTopPx}][2400,1504] visible=true`;
        }
        assert.equal(cmd, 'input');
        assert.equal(args[0], 'swipe');
        swipes.push(args.slice(1));
        step++;
      },
      tapXY(b) { taps.push(b); focusedNote = true; },
      dump: async () => makeNodes(withDialog),
      png: () => image,
    };
    const c = { shot: key => `${key}.png` };
    return { a, c, row, second: { nodes: makeNodes(withDialog), image, measured: { imeTopPx } } };
  };

  // Có dialog biên phải: bước 0 ô nằm dưới footerTop (780) dù < imeTopPx (900) nên phải vuốt trong tâm dialog trước khi chạm.
  const wide = makeEnv(true);
  await switchField(wide.a, wide.c, wide.row, wide.second, pause);
  assert.equal(swipes.length, 1);
  assert.equal(swipes[0][0], Math.round((1590 + 2400) / 2));
  assert.equal(swipes[0][1], Math.round(top + (footerTop - top) * 0.8));
  assert.equal(swipes[0][3], Math.round(top + (footerTop - top) * 0.2));
  assert.equal(taps.length, 1);
  assert.equal(wide.row.switchStatus, 'PASS');

  // Không có dialog: giữ fallback x = 0.6 * width và dùng thẳng imeTopPx.
  const fallback = makeEnv(false);
  fallback.second.nodes[1].b = [1620, 860, 2360, 940];
  fallback.a.dump = async () => {
    const list = makeNodes(false);
    if (step === 0 && !focusedNote) list[1].b = [1620, 860, 2360, 940];
    return list;
  };
  await switchField(fallback.a, fallback.c, fallback.row, fallback.second, pause);
  assert.equal(swipes.length, 1);
  assert.equal(swipes[0][0], Math.round(2400 * 0.6));
  assert.equal(fallback.row.switchStatus, 'PASS');
});
