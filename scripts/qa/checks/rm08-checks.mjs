// Mô phỏng ngoại tuyến. Không khởi tạo host, tiến trình Android hoặc runner CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import os from 'node:os';
import { qaDir } from '../shared/common.mjs';
import { parse } from '../shared/measure.mjs';
import { qaPkg } from '../android/android-host.mjs';
import {
  configure, confirmLaunch, examChoiceText, examMode, failureRecorder, inspectFrame, minuteField, readMinutes, reveal, runAndroidRm08, systemInsets, touchArea,
} from '../android/android-rm08.mjs';
import { assess, contrast } from '../windows/rm08-win.mjs';

test('RM08 · nhận dạng nội dung phương án trên WebView trước khi đối chiếu seed', () => {
  const n = { visible:true, clickable:true, parent:'Các lựa chọn trả lời', label:'Phương án D: QA synthetic' };
  assert.equal(examChoiceText(n),'QA synthetic');
  assert.equal(examChoiceText({ ...n,label:'D QA synthetic' }),'QA synthetic');
  assert.equal(examChoiceText({ ...n,label:'A   QA synthetic' }),'QA synthetic');
  for (const wrong of [{ parent:'' },{ label:'Phương án D' },{ label:'Phương án D: ' },{ label:'D' },{ label:'D ' },{ visible:false },{ clickable:false }]) {
    assert.equal(examChoiceText({ ...n,...wrong }),undefined);
  }
});

const avd = { width: 1080, height: 2400, dpi: 440 };
const tablet = { width: 1504, height: 2400, dpi: 360 };
const node = (cls, text, b, attrs = '', children = '') =>
  '<node package="' + qaPkg + '" class="android.widget.' + cls + '" text="' + text +
  '" bounds="[' + b.slice(0,2) + '][' + b.slice(2) + ']" ' + attrs + '>' + children + '</node>';
const text = (s, y) => node('TextView', s, [40,y,840,y+40]);
const button = (s, y) => node('Button', s, [60,y,310,y+70], 'clickable="true"');
const choice = (s, y) => node('RadioButton', s, [60,y,310,y+70], 'clickable="true"');
const tree = body => {
  const xml = '<hierarchy>' + node('WebView','',[0,0,1080,2400],'',
    text('Thiết lập phiên học',250) + choice('Mẫu đề',310) + choice('Bộ lọc',400) + body) + '</hierarchy>';
  return parse(xml, qaPkg);
};
const group = (box, attrs = 'content-desc="Thi thử"', value = 'exam') =>
  node('View','',[30,500,1020,640],'container-title="Chế độ làm bài"',
    node('RadioButton','Gia sư',[70,530,270,590],'clickable="true"') +
    node('RadioButton',value,box,'clickable="true" ' + attrs));
const minBox = [650,1220,940,1320];
const input = (s, attrs) => node('EditText',s,minBox,attrs);
const setup = body => tree(input('10','content-desc="Số câu tùy chỉnh"') +
  text('Thời lượng bài thi (phút)',910) + button('90',1040) + button('120',1120) + body +
  input('','content-desc="Tên phiên học (tùy chọn)"'));

// Trích nhãn và tọa độ đã lọc từ obsidian-initial, obsidian-scroll-1 và error-02 của #169.
const frames = [
  [avd,[33,121,374,253],187,[71,393,387,676],[[1707,1908],[1905,2106],[2101,2299]]],
  [avd,[0,0,0,0],null,[71,393,387,676],[[990,1190],[1188,1386],[1383,1581]]],
  [tablet,[29,101,310,211],156,[63,540,537,965],[[1050,1174],[1172,1293],[1289,1413]]],
];
const topics = ['Đường thở','Hồi sức cấp cứu','Dược lý gây mê'];
const rates = ['0/1 câu đúng (0,0%)','1/2 câu đúng (50,0%)','1/1 câu đúng (100,0%)'];
// Các dòng xmlFor nguyên bản của #169, chỉ giữ phần Kết quả và bảng.
// XML rút gọn đã lọc gói tại nguồn nên không có thuộc tính package.
test('RM08 · đọc ba mẫu XML đã lọc từ AVD và NP05J, kể cả sau cuộn', () => {
  for (const [i,file] of ['obsidian-initial.xml','obsidian-scroll-1.xml','error-02.xml'].entries()) {
    const [info,,y] = frames[i];
    const nodes = parse(fs.readFileSync(path.join(qaDir,'fixtures','rm08',file),'utf8'));
    const result = inspectFrame(nodes,info.height,info.dpi);
    assert.equal(result.mismatch,null);
    assert.equal(result.summary.split,true);
    assert.deepEqual(result.found.map(r => [r.name,r.score,r.badge]),topics.map((s,j) => [s,rates[j],j === 0]));
    const back = nodes.find(n => n.label === 'Về Thiết lập');
    assert.equal(back.visible,y !== null);
    if (y !== null) {
      assert.equal((back.b[1]+back.b[3])/2,y);
      assert.ok(touchArea({ info },nodes).inside(back));
    }
  }
});

test('RM08 · không đếm đôi badge con nằm trong ô gộp, vẫn bắt badge thứ hai', () => {
  const child = node('TextView','Yếu nhất',[80,1820,320,1880]);
  const nodes = resultNodes(frames[0],[0],false,child);
  const badge = nodes.find(n => n.label === 'Yếu nhất');
  assert.equal(badge.parent,'Đường thở Yếu nhất');
  const read = (...extra) => inspectFrame([...nodes,...extra],2400,avd.dpi);
  assert.equal(read().badgeCount,1);
  assert.equal(read().mismatch,null);
  assert.equal(read().found[0].badge,true);
  assert.match(read({ ...badge,b:[80,1750,320,1810] }).mismatch,/Nhiều badge/);
  assert.match(read({ ...badge,b:[80,1940,320,2000] }).mismatch,/Nhiều badge/);
});

function resultNodes([info,back,,[l,r,x,right],ys],badges = [0],split = false,child = '') {
  const top = ys[0][0]-80;
  const xml = node('View','Kết quả Thi thử',[0,info === avd ? 88 : 72,info.width,info === avd ? 2348 : 2313]) +
    node('Button','Về Thiết lập',back,'clickable="true"') +
    node('View','Chuyên đề',[l,top,r,top+83]) + node('View','Đúng / tổng',[x,top,right,top+83]) +
    ys.map(([y,b],i) => {
      const badge = badges.includes(i);
      return node('View',topics[i] + (badge && !split ? ' Yếu nhất' : ''),[l,y,r,b],'',badge ? child : '') +
        (badge && split ? node('TextView','Yếu nhất',[l,y+52,r,b-5]) : '') +
        node('View',rates[i],[x,y,right,b]);
    }).join('');
  return parse('<hierarchy>'+xml+'</hierarchy>',qaPkg);
}

test('RM08 · đủ ba hàng dù biên chồng 2–5 px, badge gộp hoặc tách và bắt sai hàng', () => {
  for (const frame of frames) for (const split of [true,false]) {
    const read = badges => inspectFrame(resultNodes(frame,badges,split),2400,frame[0].dpi);
    const result = read([0]);
    assert.equal(result.mismatch,null);
    assert.equal(result.badgeCount,1);
    assert.deepEqual(result.found.map(r => [r.name,r.score,r.badge]),topics.map((s,i) => [s,rates[i],i === 0]));
    assert.equal(read([1]).mismatch,'Badge ở sai hàng');
    assert.match(read([0,1]).mismatch,/Nhiều badge/);
    assert.equal(read([]).badgeCount,0);
  }
});

test('RM08 · Về Thiết lập ở y=187 và 156 chạm được ngay, vẫn tránh status bar và topbar thật', async () => {
  for (const f of frames.filter(f => f[2])) {
    const [info,,y] = f, nodes = resultNodes(f);
    const a = { info,dump:() => nodes,shell:assert.fail };
    const { n,scrolls } = await reveal(a,'Về Thiết lập',ns => ns.find(x => x.label === 'Về Thiết lập'));
    assert.equal(scrolls,0);
    assert.equal((n.b[1]+n.b[3])/2,y);
    assert.ok(!touchArea(a,nodes).inside({...n,b:[22,0,220,88]}));
    assert.ok(!touchArea(a,[...nodes,{ visible:true,label:'Thanh tiêu đề di động',b:[0,80,info.width,240] }]).inside(n));
  }
});

test('RM08 Windows · cần đủ tỷ lệ, chú thích sắp xếp, tóm tắt không cuộn và tương phản cả hai phía viền', () => {
  const color = { foreground:'rgb(0, 0, 0)',layers:['rgb(255, 255, 255)'] };
  assert.equal(contrast(color).ratio,21);
  const dom = {
    rows:topics.map((name,i) => ({ name,rate:rates[i],badges:i ? [] : ['Yếu nhất'] })),
    totals:['Đúng: 2 câu','Sai: 1 câu','Bỏ trống: 1 câu'],heading:'Theo chuyên đề',
    sortNote:'Xếp theo tỷ lệ đúng từ thấp đến cao. Thời gian chỉ tính trên các câu có ghi nhận.',
    summary:{ count:1,afterHeading:true,text:'Yếu nhất: Đường thở · ' + rates[0],area:{ fullyVisible:true,scrolled:[] } },
    scroll:{ top:0,left:0 },badge:{ count:1,text:'Yếu nhất',rendered:true,inFirstHeader:true },
    bar:{ rendered:true,borderWidth:'1px',borderStyle:'solid',fillWidth:0 },
    colors:{ summary:color,badge:color,barTrack:color,barPaper:color },
  };
  assert.equal(assess(dom).status,'PASS');
  assert.equal(assess({...dom,sortNote:''}).status,'FAIL');
  assert.equal(assess({...dom,scroll:{top:1}}).status,'FAIL');
  dom.colors.barPaper = { ...color,foreground:'rgb(220, 220, 220)' };
  assert.equal(assess(dom).checks.barContrast,false);
  dom.colors.barPaper = null;
  assert.equal(assess(dom).status,'NOT_TESTED');
});

test('RM08 NP05J · rời Kết quả, xem lại đúng phiên trên Ivory và Hybrid, luôn trả Obsidian', async () => {
  for (const interrupted of [false,true]) {
    const hints = {
      ivory:'Lựa chọn này có hiệu lực khi chuyển sang giao diện tối.',
      hybrid:'Đề bài, lời giải và nội dung đọc dùng giấy ngà. Các bảng điều khiển vẫn tối.',
      obsidian:'Nền giấy ngà đã tắt để giảm chói khi trực đêm.',
    };
    const c = { result:{},step() {} }, visited = [];
    let page = 'home', mode = 'obsidian', title;
    const item = (label,clickable = false) => ({ label,visible:true,clickable,cls:clickable ? 'Button' : 'TextView',b:[10,450,420,550] });
    const home = item('Tổng quan',true), view = item('Xem lại',true);
    home.b = [100,2200,260,2300];
    view.b = [1100,1800,1340,1910];
    const a = {
      name:qaPkg,usb:true,info:tablet,run:{},pause() {},active:() => true,verifyDevice() {},assertForeground() {},
      stopped:() => false,isSafPickerActive:() => false,
      shell(cmd,sub) { assert.equal(cmd,'dumpsys'); return sub === 'input_method' ? 'mInputShown=false' : ''; },
      dump() {
        if (page === 'results') return resultNodes(frames[2]);
        if (page === 'home') return [item('Tổng quan học tập'),item('Cài đặt',true),item('Học',true)];
        if (page === 'setup') return [home,item('Thiết lập phiên học'),item(title),
          item('Thi thử · Đã nộp · Xem lại'),item('50%'),item('3 / 4 câu'),view];
        return [home,item('Chung',true),item('Thuần tối',true),item(hints[mode])];
      },
      tapXY(b) {
        if (b === home.b) page = 'home';
        else if (b === view.b) page = 'results';
        else { assert.deepEqual(b,frames[2][1]); page = 'setup'; }
      },
      tap(rx) {
        if (rx.test('Cài đặt')) page = 'general';
        else if (rx.test('Học')) page = 'setup';
        else if (rx.test('Sáng')) mode = 'ivory';
        else if (rx.test('Giấy ngà')) mode = 'hybrid';
        else if (rx.test('Thuần tối')) mode = 'obsidian';
        else assert.ok(rx.test('Tối') || rx.test('Chung'));
      },
    };
    const run = runAndroidRm08(a,c,(_a,_c,r) => { title = r.title; page = 'results'; },(_a,_c,cell) => {
      assert.equal(page,'results');
      assert.equal(cell.theme,mode);
      visited.push(mode);
      if (interrupted && mode === 'hybrid') throw new Error('Dừng trong Hybrid');
      cell.status = 'PASS';
    });
    if (interrupted) await assert.rejects(run,/Dừng trong Hybrid/);
    else assert.equal(await run,false);
    assert.deepEqual(visited,['obsidian','ivory','hybrid']);
    assert.equal(c.result.rm08.themeRestore.restored,true);
    assert.equal(mode,'obsidian');
    assert.equal(page,'home');
  }
});

test('AVD · đọc đúng ô phút khi text rỗng, có đơn vị, dấu phẩy Việt hoặc hint', () => {
  for (const [value, attrs, expected, source] of [
    ['', 'content-desc="Số phút thi thử, １５ phút"', 15, 'content-desc'],
    ['Số phút thi thử', 'content-desc="30"', 30, 'content-desc'],
    ['', 'hint-text="15,0" content-desc="Số phút thi thử"', 15, 'hint'],
    ['', 'hint="１ phút"', 1, 'hint'],
    ['', 'hint="mười lăm phút"', 15, 'hint'],
    ['1, Số phút thi thử', '', 1, 'text'],
    ['10', '', 10, 'text'],
    ['', 'content-desc="Số phút thi thử, 1 đến 240"', null, null],
  ]) {
    const field = minuteField(setup(input(value, attrs)));
    assert.ok(field);
    assert.deepEqual(readMinutes(field), { value: expected, source });
  }
});

test('NP05J · cuộn hai chiều khỏi dock và header, chấp nhận tâm an toàn khi cạnh còn bị cắt', async () => {
  const bars = node('View','',[0,0,1504,230],'container-title="Thanh tiêu đề di động"') +
    node('View','',[0,2170,1504,2350],'pane-title="Điều hướng di động"');
  const boxes = [[530,2190,800,2300], [530,40,800,160], [530,204,800,330]];
  const directions = [];
  let calls = 0;
  const a = {
    info: tablet, pause: async () => {},
    dump: async () => tree(bars + group(boxes[calls++]) + text('Thi thử',700)),
    shell(cmd, action, x, y, x2, y2) {
      assert.deepEqual([cmd,action], ['input','swipe']);
      assert.ok(y > 230 && y < 2170 && y2 > 230 && y2 < 2170);
      directions.push(Math.sign(y2-y));
    },
  };
  const { n, scrolls } = await reveal(a, 'Thi thử', examMode);
  assert.equal(scrolls, 2);
  assert.deepEqual(directions, [-1,1]);
  assert.deepEqual(n.b, boxes[2]);
  assert.equal(n.cls, 'RadioButton');
  assert.deepEqual(systemInsets('mType=statusBars mFrame=[0,0][1504,100]' + '\n' +
    'type=navigationBars frame=[0,2260][1504,2400] visible=true', tablet), { top:100, bottom:140 });
});

test('NP05J · radio thứ hai mất nhãn, bounds rỗng và giới hạn cuộn', async () => {
  let swipes = 0;
  const a = {
    info: tablet, pause: async () => {},
    dump: async () => tree(group([0,0,0,0], '', '') + text('Xem tóm tắt · 10 câu',800)),
    shell() { swipes++; }, tapXY() { assert.fail('Không được chạm khi tâm bị che'); },
  };
  assert.equal(examMode(await a.dump()).visible, false);
  await assert.rejects(reveal(a, 'Thi thử', examMode, { limit: 3 }), /3 lần cuộn/);
  assert.equal(swipes, 3);
  const split = tree(group([0,0,0,0]) + node('TextView','Thi thử',[530,530,720,590]));
  assert.equal(examMode(split).cls, 'TextView');
});

test('Thi thử · cặp radio tutor/exam mất tên nhóm vẫn nhận đúng giữa các nhóm radio khác', () => {
  const pair = tree(node('RadioButton','tutor',[70,530,270,590],'clickable="true"') +
    node('RadioButton','exam',[530,530,820,610],'clickable="true"') + choice('10',700) + choice('Tất cả',780));
  assert.equal(examMode(pair)?.label, 'exam');
});

// Đi qua configure thật bằng UI giả thay đổi sau từng chạm và sau khi đóng IME.
function form({ unreadable = false, appended = false, keep30 = false, wrongFocus = false, noPresets = false } = {}) {
  let focus = '', value = keep30 ? 30 : 15, typed = '', exam = false, filtered = false, level = false;
  const report = { title: '8rm08123456', failures: [] };
  const inputs = [], taps = [];
  const a = {
    info: avd, pause: async () => {}, assertForeground() {}, back() { focus = ''; },
    async failure(e, opts) { report.failures.push({ message:e.message, focus, ...opts }); },
    async dump() {
      const field = input('', 'content-desc="Số phút thi thử' + (unreadable ? '' : ', ' + value) +
        '" focused="' + (focus === 'minutes') + '"');
      return tree(group([530,530,820,610]) +
        (filtered ? node('View','Độ khó',[30,660,970,810], '', button('1',700) + button('2',780)) : '') +
        (exam && level ? text('Thời lượng bài thi (phút)',900) + (keep30 ? '' : button('15',960)) +
          (noPresets ? '' : button('30',1040) + button('120',1120)) + field +
          node('EditText',typed,[60,1390,920,1490],'content-desc="Tên phiên học (tùy chọn)" focused="' +
            (focus === 'title') + '"') +
          text('Lưu kết quả · ' + value + ' phút',1540) + text('Khớp 4 câu · Yêu cầu 10 câu · Dự kiến 4 câu',1620) +
          button('Bắt đầu thi thử',1810) : ''));
    },
    tapXY([,y]) {
      taps.push(y);
      if (y === 530) exam = true;
      else if (y === 400) filtered = true;
      else if (y === 700) level = true;
      else if (y === 1220) focus = wrongFocus ? 'title' : 'minutes';
      else if (y === 1390) focus = 'title';
      else if (y === 960 || y === 1040) value = y === 960 ? 15 : 30;
      else assert.fail('Chạm nhầm tại y=' + y);
    },
    shell(cmd, op, arg, y, x2, y2) {
      if (cmd === 'dumpsys' && op === 'input_method') return 'mInputShown=' + !!focus;
      if (cmd === 'dumpsys' && op === 'window') return focus ? 'type=ime frame=[0,1743][1080,2400] visible=true' : '';
      assert.equal(cmd, 'input');
      if (op === 'swipe') {
        assert.equal(arg, x2);
        assert.equal(y, y2);
        assert.equal(focus, 'minutes');
      } else {
        assert.equal(op, 'text');
        inputs.push([focus,arg]);
        if (focus === 'minutes') value = appended ? 151 : Number(arg);
        else if (focus === 'title') typed = arg;
        else assert.fail('Gõ khi chưa có focus');
      }
    },
  };
  return { a, report, inputs, taps };
}

test('AVD · đi hết thiết lập với content-desc, kiểm focus và tóm tắt 1 phút', async () => {
  const { a, report, inputs, taps } = form();
  const launch = await configure(a, report);
  assert.equal(launch.label, 'Bắt đầu thi thử');
  assert.deepEqual(taps, [530,400,700,1220,1390]);
  assert.deepEqual(inputs, [['minutes','1'], ['title',report.title]]);
  assert.equal(report.minutes.confirmed, 1);
  assert.equal(report.minutes.fallback, false);
});

test('AVD · thiếu số, sai focus hoặc nối thành 151 thì chọn 15, cho phép 30 khi thiếu 15', async () => {
  for (const opts of [{ unreadable:true }, { wrongFocus:true }, { appended:true }, { unreadable:true, keep30:true },
    { unreadable:true, keep30:true, noPresets:true }]) {
    const { a, report, inputs } = form(opts);
    await configure(a, report);
    assert.equal(report.minutes.confirmed, opts.keep30 ? 30 : 15);
    assert.ok(report.minutes.fallback && report.minutes.reason && report.failures[0].fallback);
    if (opts.noPresets) assert.equal(report.minutes.kept, true);
    if (opts.wrongFocus) assert.equal(report.failures[0].focus, 'title');
    if (!opts.appended) assert.deepEqual(inputs, [['title',report.title]]);
  }
});

test('AVD · ô phút luôn có bounds rỗng vẫn có thể chọn mức 15 an toàn', async () => {
  const { a, report, inputs } = form();
  const { dump, shell } = a;
  let swipes = 0;
  a.dump = async () => (await dump()).map(n => n.desc.startsWith('Số phút thi thử') ?
    { ...n, visible:false, b:[0,0,0,0] } : n);
  a.shell = (...args) => {
    if (args[1] === 'swipe') { swipes++; return; }
    return shell(...args);
  };
  await configure(a, report);
  assert.equal(swipes, 0);
  assert.equal(report.minutes.preset, 15);
  assert.equal(report.minutes.confirmed, 15);
  assert.deepEqual(inputs, [['title',report.title]]);
});

test('Không mở bài khi thiếu 4 câu, sai thời lượng, có nhiều thời lượng hoặc đang luyện nháp', () => {
  for (const label of ['Luyện nháp · 1 phút','Lưu kết quả · 151 phút','Lưu kết quả · 30 phút',
    'Lưu kết quả · 1 phút Lưu kết quả · 15 phút']) {
    assert.throws(() => confirmLaunch(tree(text(label,600) + text('Khớp 4 câu · Dự kiến 4 câu',700)), {}));
  }
  assert.throws(() => confirmLaunch(tree(text('Lưu kết quả · 1 phút',600) + text('Khớp 5 câu · Dự kiến 4 câu',700)), {}));
});

test('Bằng chứng · PNG và XML đã lọc, tối đa 30 node, không chụp khi mất foreground', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-rm08-'));
  t.after(() => {
    for (const name of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, name));
    fs.rmdirSync(dir);
  });
  const display = { width:100, height:200, dpi:160 };
  const report = { failures:[], stage:'Chọn chế độ Thi thử', display, ax:'AX giả' };
  const frames = tree(group([20,75,80,125]) + Array.from({length:40}, (_,i) =>
    node('TextView','NHAN_RIENG',[10,10+i*4,40,24+i*4],'hint="HINT_RIENG" content-desc="DESC_RIENG"')).join(''));
  const png = PNG.sync.write(new PNG(display));
  let shots = 0, stopped = false;
  const a = {
    name:qaPkg, usb:true, info:display, active:() => true, assertForeground() {}, verifyDevice() {},
    stopped:() => stopped, isSafPickerActive:() => false,
    png:() => { shots++; return png; }, dump:async () => frames,
  };
  const record = failureRecorder(a, {}, report, dir, () => {});
  const err = new Error('Thiếu nút');
  await record(err);
  await record(err);
  assert.equal(report.failures.length, 1);
  const f = report.failures[0];
  assert.deepEqual(fs.readFileSync(path.join(dir,f.png)), png);
  const xml = fs.readFileSync(path.join(dir,f.xml),'utf8');
  assert.match(xml, /Thi thử/);
  assert.match(xml, /\[ẩn\]/);
  assert.equal(f.nearby.length, 30);
  assert.equal(f.nearby[0].label, 'Thi thử');
  assert.deepEqual(f.nearby[0].bounds, [20,75,80,125]);
  assert.doesNotMatch(xml + JSON.stringify(report), /_RIENG/);
  a.lastNodes = frames;
  a.dump = async () => { throw new Error('XML hỏng'); };
  await record(new Error('Đọc lại thất bại'));
  assert.equal(report.failures[1].lastKnown, true);
  assert.equal(report.failures[1].dumpError, 'XML hỏng');
  assert.equal(report.failures[1].nearby.length, 30);
  assert.notEqual(report.failures[1].png, f.png);
  assert.equal(fs.readFileSync(path.join(dir,report.failures[1].xml),'utf8'), xml);
  stopped = true;
  await record(new Error('Mất foreground'));
  assert.ok(report.failures[2].captureError);
  assert.equal(shots, 2);
});
