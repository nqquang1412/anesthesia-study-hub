import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { old, Missing, command, qaDir } from '../shared/common.mjs';
import { adbFailure, pkg, qaPkg } from '../android/android-host.mjs';
import { ForegroundError } from '../android/android-foreground.mjs';
import { dumpUi, screen } from '../android/android.mjs';
import { exitAppForRetention, observeSave } from '../android/retention.mjs';
import { readReadingFontUi, runColdStart } from '../android/android-cold-start.mjs';
import { parse } from '../shared/measure.mjs';
import { activeQuestion, firstAnswer, fsrsDock, runV5, savedSchedule, setupButton } from '../android/android-v5.mjs';

const main = qaPkg + '/' + pkg + '.MainActivity';
const fullscreen = [
  'Display: mDisplayId=0', '  init=1080x2400 cur=1080x2400 app=1080x2240',
  '  * Task{123 #7 type=standard visible=true visibleRequested=true mode=fullscreen}',
  '  Window #2 Window{abc u0 ' + main + '}:',
  '    mDisplayId=0 rootTaskId=7',
  '    Frames: parent=[0,0][1080,2400] display=[0,0][1080,2400] frame=[0,0][1080,2400]',
].join('\n');
function mockScreen(usb, onCall = () => {}) {
  const state = { top:main, focus:main, app:main, user:0, calls:[], windows:fullscreen };
  const a = screen({
    name:qaPkg, usb, info:{ width:1080, height:2400 },
    shell(cmd, kind) {
      assert.equal(cmd,'dumpsys');
      if (kind === 'activity') return '  topResumedActivity=ActivityRecord{a123 u0 ' + state.top + ' t7}';
      assert.equal(kind,'window');
      return state.noFocus ? 'mCurrentFocus=null' :
        ' mCurrentFocus=Window{abc u' + state.user + ' ' + state.focus + '}\n' +
        ' mFocusedApp=ActivityRecord{a123 u0 ' + state.app + ' t7}\n' + state.windows;
    },
    adb(args) {
      state.calls.push(args);
      return onCall(state,args);
    },
  });
  return { a, state };
}

test('AVD và USB · chặn sai Activity, package, user hoặc thiếu focus trước từng thao tác', async () => {
  for (const usb of [true,false]) {
    for (const change of [{ focus:'other/.Main' }, { top:qaPkg + '/.MainActivity' },
      { app:main + 'Overlay' }, { noFocus:true }, { user:10 }, { top:'null' }]) {
      for (const act of [a => a.png(), a => a.tapXY([0,0,10,10]), a => a.back(),
        a => a.shell('input','swipe',0,0,1,1,200), a => a.shell('input','text','test'),
        a => a.dump(), a => a.adb(['shell','uiautomator','dump','--windows','test.xml']),
        a => a.adb(['shell','am','dumpheap','123','test']), a => a.adb(['shell','CLASSPATH=x','app_process'])]) {
        const { a, state } = mockScreen(usb);
        Object.assign(state,change);
        await assert.rejects(async () => act(a), ForegroundError);
        assert.ok(state.calls.every(args => args[1] === 'rm'));
        state.focus = state.top = state.app = main;
        assert.throws(() => a.back(),ForegroundError);
        assert.ok(a.stopped());
      }
    }
  }
});

const unsafeWindows = ['', fullscreen.replace('cur=', 'old='), fullscreen.replace('#7','#17'),
    fullscreen.replace('mode=fullscreen',''), fullscreen.replace('frame=', 'last='),
    fullscreen.replace('frame=[0,0]', 'frame=[20,0]'), fullscreen.replace('Window{abc','Window{def'),
    fullscreen.replace('frame=[0,0][1080,2400]', 'frame=[0,0][1080,1200]'),
    fullscreen + '\n * Task{456 #8 visible=true mode=pinned}', fullscreen + '\ninMultiWindowMode=true',
    fullscreen + '\nrootPinnedTask=Task{456 #8}', fullscreen + '\n * Task{456 #8 visible=true mode=fullscreen}',
    fullscreen + '\n  mWindowingMode=multi-window', fullscreen + '\n  windowingMode=2',
    ...['split-screen-primary','multi-window','pinned','freeform'].map(m => fullscreen.replace('fullscreen',m))];

test('NP05J và AVD · giữ focus QA vẫn chặn chia màn hình, PiP, freeform và thiếu bằng chứng', async () => {
  for (const windows of unsafeWindows) {
    for (const usb of [true,false]) {
      for (const act of [a => a.png(), a => a.draft(), a => a.back(), a => a.dump(),
        a => a.tapXY([0,0,1,1]), a => a.adb(['shell','CLASSPATH=x','app_process']),
        a => a.shell('dumpsys','window'), a => a.shell('dumpsys','input_method'), a => a.shell('debuggerd','-b','123')]) {
        const { a, state } = mockScreen(usb);
        state.windows = windows;
        await assert.rejects(async () => act(a), ForegroundError);
        assert.ok(state.calls.every(args => args[1] === 'rm'));
      }
    }
  }
  const { a } = mockScreen(true, s => { s.windows = ''; return Buffer.from('frame'); });
  assert.throws(() => a.png(),ForegroundError);
});

test('Java · kiểm tra lại cùng các dump giả trước thao tác trong app_process',
  { skip:!process.env.JAVA_HOME || process.platform !== 'win32' }, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ash-window-'));
    const bin = path.join(process.env.JAVA_HOME,'bin');
    t.after(() => {
      for (const file of ['Probe.java','Probe.class','QaForeground.class']) fs.rmSync(path.join(dir,file),{ force:true });
      fs.rmdirSync(dir);
    });
    const src = path.join(dir,'Probe.java');
    fs.writeFileSync(src,[
      'import java.util.*;',
      'class Probe { public static void main(String[] args) {',
      '  Scanner in = new Scanner(System.in, "UTF-8");',
      '  List<String> lines = new ArrayList<>();',
      '  while (in.hasNextLine()) {',
      '    String line = in.nextLine().trim();',
      '    if (!line.equals("---")) { lines.add(line); continue; }',
      '    try { QaForeground.check(args[0], lines); System.out.print("1"); }',
      '    catch (IllegalStateException e) { System.out.print("0"); }',
      '    lines.clear();',
      '  }',
      '} }',
    ].join('\n'));
    command(path.join(bin,'javac.exe'),['--release','8','-encoding','UTF-8','-proc:none','-d',dir,
      path.join(qaDir,'android','QaForeground.java'),src]);
    const input = [fullscreen,...unsafeWindows].map(dump => 'mCurrentFocus=Window{abc u0 ' + main +
      '}\nmFocusedApp=ActivityRecord{a123 u0 ' + main + ' t7}\n' + dump + '\n---\n').join('');
    assert.equal(command(path.join(bin,'java.exe'),['-cp',dir,'Probe',qaPkg],{input}), '1' + '0'.repeat(unsafeWindows.length));
  });

test('H-002 · đổi focus sau lưu, giữa dump, khi chụp hoặc ngay trước Back thì dừng', async () => {
  for (const lost of ['input','uiautomator','cat','screencap','back']) {
    const { a, state } = mockScreen(true,(s,args) => {
      if (args[1] === lost) s.focus = 'other/.Window';
      if (args[1] === 'uiautomator') return 'UI hierchary dumped to: ' + args.at(-1);
      if (args[1] === 'cat') return '<hierarchy>' +
        ('<node package="' + qaPkg + '" class="Button" text="QA" bounds="[1,1][3,3]"/>').repeat(5) + '</hierarchy>';
      if (args[1] === 'screencap') return Buffer.from('frame');
    });
    const shot = a.png;
    if (lost === 'back') a.png = () => { const frame = shot(); state.focus = 'other/.Window'; return frame; };
    await assert.rejects(observeSave(a,{},[1,1,3,3],() => ({ confirmed:true })), ForegroundError);
    assert.equal(state.calls.filter(args => args[2] === 'keyevent').length,0);
    assert.equal(state.calls.filter(args => args[1] === 'screencap').length, ['screencap','back'].includes(lost) ? 1 : 0);
  }
});

test('AVD · retry uiautomator cũng phải xác minh lại focus', async () => {
  const { a, state } = mockScreen(false, () => '');
  await assert.rejects(dumpUi(a.adb,qaPkg,() => { state.focus = 'other/.Window'; }), ForegroundError);
  assert.equal(state.calls.filter(args => args[1] === 'uiautomator').length,1);
});

test('AVD · lỗi focus trong Java khóa mọi thao tác tiếp theo kể cả khi app trở lại', () => {
  const { a, state } = mockScreen(false,(_,args) => {
    throw adbFailure(args,'avd',{ status:1,stderr:Buffer.from('x'.repeat(300) + 'ASH_FOREGROUND_ERROR') });
  });
  assert.throws(() => a.adb(['shell','CLASSPATH=x','app_process']), ForegroundError);
  assert.throws(() => a.png(), ForegroundError);
  assert.equal(state.calls.length,1);
});

test('V5 AVD · từ chối thiếu APK hoặc seed trước khi tạo lượt và mở AVD', () => {
  for (const flags of [[],['--app-id=' + qaPkg,'--seed'],['--app-id=' + qaPkg,'--apk=qa.apk']]) {
    const r = spawnSync(process.execPath,[path.join(qaDir,'run.mjs'),'V5','avd','1','unused',...flags],
      { windowsHide:true, encoding:'utf8' });
    assert.notEqual(r.status,0);
    assert.match(r.stderr,/V5 AVD cần/);
  }
});

test('V5 AVD · đọc ToggleButton đúng nhóm và nhận lựa chọn trong XML phoneL', {skip:!fs.existsSync(old)}, () => {
  const xml = type => parse(fs.readFileSync(old + '/_data/android/ui-phoneL-workbench-tutor-' + type + '-port-ivory.xml','utf8'), pkg);
  const nodes = xml('explanation');
  assert.deepEqual(fsrsDock(nodes).labels,['Lại 10 phút','Khó 2 ngày','Tốt 4 ngày','Dễ 6 ngày']);
  assert.ok(xml('question').some(n => n.parent === 'Các lựa chọn trả lời' && n.clickable && /^A\s/.test(n.label)));
  assert.throws(() => fsrsDock(nodes.filter(n => !n.label.startsWith('Dễ '))), Missing);
});

test('V5 · chấp nhận một thông báo trợ năng giống lịch đã lưu, chặn lịch xung đột', () => {
  const parent = 'Mức nhớ FSRS-5 cho câu này';
  const nodes = [{ label:parent,visible:true }, ...['Lại 10 phút','Khó 2 ngày','Tốt 4 ngày','Dễ 6 ngày']
    .map(label => ({ parent,label,cls:'Button',visible:true,clickable:true }))];
  const saved = { visible:true,label:'Đã lưu, ôn lại 5/2/2027' };
  assert.equal(fsrsDock([...nodes,saved,saved]).status,saved.label);
  assert.throws(() => fsrsDock([...nodes,saved,{ ...saved,label:'Đã lưu, ôn lại 6/2/2027' }]),Missing);
  assert.throws(() => fsrsDock([...nodes,saved,saved,saved]),Missing);
});

test('V5 AVD · theo ngày AVD qua năm mới, sai số tối đa một đơn vị và đúng mức vừa chấm', () => {
  const status = 'Đã lưu: Tốt, ôn lại sau 49 ngày — Thứ Sáu, 05/02/2027';
  const check = (label, s = status) => savedSchedule(label,s,'2026-12-18');
  assert.equal(check('Tốt 3 tháng').labelMatch,true);
  assert.equal(check('Tốt 4 tháng').labelMatch,false);
  assert.equal(check('Tốt 49 ngày').dateMatch,true);
  assert.equal(check('Tốt 49 ngày',status.replace('05/02','06/02')).dateMatch,false);
  assert.equal(check('Tốt 49 ngày', 'Đã lưu, ôn lại 5/2/2027').labelMatch, true);
  assert.equal(check('Tốt 8 ngày', 'Đã lưu, ôn lại 26/12').labelMatch, true);
  assert.equal(check('Tốt 49 ngày', 'Đã lưu, ôn lại 26/12').labelMatch, false);
  for (const bad of [null, 'Đang lưu…', status.replace('Tốt','Dễ'), status.replace('Đã lưu','Đã lưu (tự chấm)')]) {
    assert.throws(() => check('Tốt 49 ngày',bad), Missing);
  }
});

test('Thiết lập Android · thanh ghim không đảo hướng cuộn khi tìm số lượng câu', async () => {
  const all = { label:'Tất cả',parent:'Số lượng câu',clickable:true,visible:false,b:[0,0,0,0] };
  const footer = { label:'Thiết lập phiên học mới',visible:true,b:[0,1820,1080,2170] };
  const button = { label:'Bắt đầu phiên Gia sư',visible:true,clickable:true,b:[470,2013,987,2150] };
  const other = { ...all,visible:true,parent:'Độ khó',b:[30,650,120,760] };
  const ready = { ...all,visible:true,b:[250,1050,470,1180] };
  for (const above of [false,true]) {
    const pages = [[all,...(above ? [other] : []),footer,button],[ready,other,footer,button]];
    const taps=[],swipes=[];
    await setupButton({ dump:() => pages.shift(),tapXY:b => taps.push(b),
      shell:(_cmd,_op,_x,y1,_x2,y2) => swipes.push(y1 < y2) },/^Tất cả$/,()=>{},'Số lượng câu');
    assert.deepEqual(swipes,[above]);
    assert.deepEqual(taps,[ready.b]);
  }
});

test('Gia sư · nhận bộ đếm hoặc option hiện tại, bỏ qua nút của các câu khác', () => {
  const item = { label:'Câu 1: Chưa trả lời', cls:'View', visible:true, clickable:true };
  const other = { ...item, label:'Câu 2: Chưa trả lời' };
  const old = { ...item, label:'Câu 1/50, Chưa trả lời', cls:'Spinner' };
  assert.equal(activeQuestion([item,{ ...other,cls:'Button' }],1),item);
  assert.equal(activeQuestion([old],1,50),old);
  assert.equal(activeQuestion([old],1,4),undefined);
  assert.equal(activeQuestion([other],1),undefined);
  for (const nodes of [[item,other],[{ ...item,visible:false }],[{ ...item,clickable:false }],
      [{ ...item,label:'Câu 1: đề bài' }],[{ ...item,cls:'Button' }]]) {
    assert.equal(activeQuestion(nodes,1),undefined);
  }
});

test('Gia sư · chỉ chọn duy nhất phương án A thuộc nhóm trả lời', () => {
  const a = { visible:true, clickable:true, label:'Phương án A: synthetic', parent:'Các lựa chọn trả lời' };
  const b = { ...a,label:'Phương án B: synthetic' };
  const old = { ...a,label:'A synthetic' };
  assert.equal(firstAnswer([b,a]),a);
  assert.equal(firstAnswer([old,b]),old);
  for (const nodes of [[a,old],[b],[{ ...a,parent:'Câu hỏi khác' }],[{ ...a,visible:false }],
      [{ ...a,clickable:false }]]) assert.equal(firstAnswer(nodes),undefined);
});

function tutor({ baseline, drift, missing, wrongDate, wrongLabel, badWarmup, confirmLeave } = {}) {
  const group = baseline ? 'Đánh giá FSRS-5 sau câu hỏi' : 'Mức nhớ FSRS-5 cho câu này';
  const node = (label, parent, cls = 'ToggleButton') => ({ label, parent, visible:true, clickable:true, cls, b:[0,300,300,450] });
  const bar = (status, good = 'Tốt 2 tháng') => [node(group), ...['Lại 10 phút','Khó 1 tháng',good,'Dễ 3 tháng']
    .map(label => node(label,group)), ...(!baseline && status ? [node(status)] : [])];
  const setup = [node('Bộ lọc'),node('Tất cả','Số lượng câu'),node('Bắt đầu phiên Gia sư')];
  const leaveDialog = [node('Rời phiên Gia sư?', undefined, 'TextView'), node('Ở lại', undefined, 'Button'), node('Về thiết lập', undefined, 'Button')];
  const question = [node('Câu 1/50'),node('Gia sư · Đã làm 0/50'),node('QA-Q001'),node('A synthetic','Các lựa chọn trả lời')];
  const easy = 'Đã lưu: Dễ, ôn lại sau 82 ngày — Thứ Tư, 10/03/2027';
  const good = 'Đã lưu: Tốt, ôn lại sau 49 ngày — Thứ Sáu, ' + (wrongDate ? '04' : '05') + '/02/2027';
  const pages = [setup,setup,setup,setup,question,bar(),bar(badWarmup ? easy.replace('10/03','11/03') : easy),
    [node('Về Thiết lập')], ...(confirmLeave ? [leaveDialog] : []),
    setup,setup,setup,question,bar(null,wrongLabel ? 'Tốt 4 tháng' : undefined),
    bar(missing ? null : good,drift ? 'Tốt 1 tháng' : undefined),bar(easy)];
  const tapped = [];
  const result = { steps:[], images:[] };
  const c = { result, step:(name, data) => result.steps.push({name,...data}), shot:key => result.images.push(key) };
  const a = { name:qaPkg, active:() => true, dump:() => pages.shift(), tap() {}, tapXY(b) { tapped.push(b); }, png:() => 'QA',
    shell(...args) { assert.deepEqual(args,['date','+%Y-%m-%d']); return '2026-12-18'; } };
  return { a, result, tapped, run:() => runV5(a,c,() => {}) };
}

test('V5 AVD · riêng ngày warmup sai cũng là lỗi dù hai lịch review đều đúng', async () => {
  const h = tutor({ badWarmup:true });
  assert.equal(await h.run(),true);
  assert.deepEqual(h.result.steps.filter(s => s.days).map(s => s.dateMatch),[false,true,true]);
});

test('V5 AVD · warmup Dễ rồi Tốt và Dễ trong phiên mới, không PASS khi thiếu lịch', async () => {
  const h = tutor();
  assert.equal(await h.run(),false);
  assert.equal(h.result.images.length,5);
  assert.deepEqual(h.result.steps.filter(s => s.rating).map(s => s.rating),['Dễ','Tốt','Dễ']);
  for (const options of [{ wrongDate:true },{ wrongLabel:true },{ baseline:true,drift:true }]) {
    assert.equal(await tutor(options).run(),true);
  }
  for (const options of [{ missing:true },{ baseline:true }]) await assert.rejects(tutor(options).run(),Missing);
  for (const change of [{ usb:true },{ name:pkg }]) {
    const blocked = tutor();
    Object.assign(blocked.a,change);
    await assert.rejects(blocked.run(),Missing);
    assert.equal(blocked.result.images.length,0);
  }
  // Xác nhận hộp thoại RM-01 "Rời phiên Gia sư?" → bấm "Về thiết lập" để vào vòng review.
  const withDialog = tutor({ confirmLeave: true });
  assert.equal(await withDialog.run(), false);
  assert.equal(withDialog.result.images.length, 5);
});

test('H-002 · Back lặp tối đa 6 lần rồi chỉ force-stop trên gói .w4qa; gói khác giữ warm và không kết luận', async () => {
  const pause = async () => {};
  // 1. Gói QA .w4qa: cần 3 Back để rời foreground, sau đó chạy am force-stop đúng gói QA.
  let remaining = 2;
  const calls = [];
  const trialQa = {};
  const aQa = {
    name: qaPkg, usb: false,
    active: () => remaining > 0,
    assertForeground() { calls.push('fg'); },
    back() { calls.push('back'); remaining--; },
    shell(...args) { calls.push(args.join(' ')); return ''; },
  };
  await exitAppForRetention(aQa, trialQa, pause);
  assert.equal(trialQa.backs, 3);
  assert.equal(trialQa.backExited, true);
  assert.equal(trialQa.reopenMode, 'cold');
  assert.ok(trialQa.activityExitedAt > 0);
  assert.deepEqual(calls, ['fg', 'back', 'fg', 'back', 'am force-stop ' + qaPkg]);

  // 2. Gói production (không phải .w4qa): tuyệt đối KHÔNG gọi force-stop, ghi warm và báo Missing.
  const callsProd = [];
  const trialProd = {};
  const aProd = {
    name: pkg, usb: false,
    active: () => false,
    assertForeground() {},
    back() {},
    shell(...args) { callsProd.push(args.join(' ')); return ''; },
  };
  await assert.rejects(exitAppForRetention(aProd, trialProd, pause), Missing);
  assert.equal(trialProd.reopenMode, 'warm');
  assert.deepEqual(callsProd, []);
});

test('COLD-START · chặn gói không phải .w4qa/USB, kiểm force-stop + pidChanged + root bị từ chối và khôi phục khi lỗi', async () => {
  const pause = async () => {};
  const emptyC = () => ({ result: {}, step() {}, shot() {} });
  // Từ chối production và USB.
  await assert.rejects(runColdStart({ name: pkg, usb: false }, emptyC(), pause), Missing);
  await assert.rejects(runColdStart({ name: qaPkg, usb: true }, emptyC(), pause), Missing);
  // Từ chối thiếu APK hoặc thiếu --seed trên run.mjs.
  const badCli = spawnSync(process.execPath, [path.join(qaDir, 'run.mjs'), 'COLD-START', 'avd', '1', 'unused', '--app-id=' + qaPkg],
    { windowsHide: true, encoding: 'utf8' });
  assert.notEqual(badCli.status, 0);
  assert.match(badCli.stderr, /COLD-START cần/);
  const noSeedCli = spawnSync(process.execPath, [path.join(qaDir, 'run.mjs'), 'COLD-START', 'avd', '1', 'unused', '--app-id=' + qaPkg, '--apk=dummy.apk'],
    { windowsHide: true, encoding: 'utf8' });
  assert.notEqual(noSeedCli.status, 0);
  assert.match(noSeedCli.stderr, /-Seed/);

  // Chạy đạt: root bị từ chối (uiPrefsFile='NOT_TESTED') không làm hỏng ca; force-stop chỉ gói .w4qa; khôi phục ở finally.
  let running = true, pid = '1001', restoredCount = 0;
  const shellCalls = [];
  const cOk = emptyC();
  const aOk = {
    name: qaPkg, usb: false, info: { width: 1080, height: 2400 },
    active: () => running,
    async start() { running = true; pid = '2002'; },
    async tap() {},
    tapXY() {},
    png: () => Buffer.from('ivory'),
    shell(...args) {
      shellCalls.push(args.join(' '));
      if (args[0] === 'am' && args[1] === 'force-stop') {
        assert.equal(args[2], qaPkg);
        running = false;
      }
      return '';
    },
    async dump() {
      return [
        { label: 'Sáng', cls: 'Button', visible: true, clickable: true, b: [100, 500, 300, 600] },
        { label: 'Có chân', cls: 'Button', visible: true, clickable: true, b: [100, 700, 300, 800] },
        { label: 'Lịch ôn', cls: 'Button', visible: true, clickable: true, b: [100, 500, 300, 600] },
        { label: 'Mục tiêu 42 mục/ngày', cls: 'TextView', visible: true, clickable: false, b: [100, 700, 400, 760] },
        { label: 'Lựa chọn này có hiệu lực khi chuyển sang giao diện tối.', cls: 'TextView', visible: true, clickable: false, b: [50, 900, 800, 950] },
      ];
    },
  };
  const bug = await runColdStart(aOk, cOk, pause, {
    appPid: () => pid,
    readUiPrefsFile: async () => 'NOT_TESTED',
    goHome: async () => {},
    readReadingFontUi: async () => true,
    setGoal: async () => ({ found: true }),
    restoreDefaults: async () => { restoredCount++; },
    settingsTheme: () => ({ theme: 'ivory' }),
  });
  assert.equal(bug, false);
  assert.equal(cOk.result.coldStart.pidChanged, true);
  assert.equal(cOk.result.coldStart.uiPrefsFile, 'NOT_TESTED');
  assert.equal(cOk.result.coldStart.restored, true);
  assert.equal(restoredCount, 1);
  assert.ok(shellCalls.includes('am force-stop ' + qaPkg));

  // Khi lỗi giữa chừng (PID không đổi) vẫn phải chạy restoreDefaults trong finally.
  let restoredOnErr = 0;
  const cErr = emptyC();
  await assert.rejects(runColdStart(aOk, cErr, pause, {
    appPid: () => '1001',
    readUiPrefsFile: async () => 'NOT_TESTED',
    goHome: async () => {},
    readReadingFontUi: async () => true,
    setGoal: async () => ({ found: true }),
    restoreDefaults: async () => { restoredOnErr++; },
    settingsTheme: () => ({ theme: 'ivory' }),
  }), /PID không đổi/);
  assert.equal(restoredOnErr, 1);
  assert.equal(cErr.result.coldStart.restored, true);
});

test('COLD-START · readReadingFontUi khớp nút topbar dọc Tìm nhanh và nhãn ghép', async () => {
  const pause = async () => {};
  const tapped = [];
  let stage = 0;
  const a = {
    async tap(rx) {
      assert.ok(rx.test('Tìm nhanh'));
      assert.ok(rx.test('Mở bảng lệnh nhanh'));
      tapped.push(rx.source);
      stage = 1;
    },
    async type(node, value) {
      assert.equal(node.cls, 'EditText');
      assert.equal(value, 'serif');
      stage = 2;
    },
    tapXY(b) { tapped.push('close:' + b.join(',')); },
    back() { tapped.push('back'); },
    async dump() {
      if (stage === 1) {
        return [{ label: '', cls: 'EditText', visible: true, clickable: true, b: [100, 120, 900, 220] }];
      }
      return [
        { label: 'Chuyển sang chữ không chân Chế độ · Đang dùng: Có chân Phông chữ', cls: 'Button', visible: true, clickable: true, b: [80, 320, 980, 440] },
        { label: 'Đóng bảng lệnh nhanh', cls: 'Button', visible: true, clickable: true, b: [920, 120, 1020, 220] },
      ];
    },
  };
  assert.equal(await readReadingFontUi(a, pause), true);
  assert.equal(tapped.length, 2);
  assert.equal(tapped[1], 'close:920,120,1020,220');
});
