import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { qaDir } from '../shared/common.mjs';
import { challenge, contentHash, inspectAx, missingButtons, shelfPixelDiff, traceAx } from '../android/android-ax.mjs';
import { holdTree, parseAxSamples } from '../android/ax-hold.mjs';
import { qaPkg, pkg } from '../android/android-host.mjs';

const shell = '<node package="' + qaPkg + '" class="android.webkit.WebView">';
const body = '<node package="' + qaPkg + '" class="android.view.View" bounds="[0,242][1080,2178]"/>';
const nav = '<node package="' + qaPkg + '" class="android.widget.Button" text="Thư viện"/>';
const book = '<node package="' + qaPkg + '" class="android.widget.Button" text="Mở sách Giáo trình QA synthetic"/>';
const wrap = (children, focus = true) => '<displays><window type="TYPE_APPLICATION" id="38" active="true" focused="' +
  focus + '"><hierarchy>' + shell + children + '</node></hierarchy></window></displays>';

test('AX · phân biệt container trống, thiếu nút, cửa sổ ngoài gói và XML lỗi', () => {
  const partial = inspectAx(wrap(body + nav));
  assert.equal(partial.focusedWindow,'38');
  assert.equal(partial.nav,1);
  assert.equal(partial.descendants,2);
  assert.equal(partial.bodyChildren,0);
  assert.equal(inspectAx(wrap(body.replace('/>', '>' + book + '</node>'))).bodyChildren,1);
  assert.equal(inspectAx(wrap('')).descendants,0);
  assert.equal(inspectAx(wrap(book, false)).focusedWindow,undefined);
  assert.equal(inspectAx(wrap(book).replaceAll(qaPkg,'other')).app,0);
  assert.equal(inspectAx('<node>').invalid,true);
});

test('AX · thu XML cả khi dump trả 137, lọc nhãn, không tạo thêm phiên', () => {
  const c = {result:{},log(k,v) { assert.doesNotMatch(v,/QA synthetic/); assert.match(v,/Thư viện/); return k; }};
  let calls = 0;
  const adb = traceAx(args => {
    calls++;
    if (args[0] === 'shell') throw Object.assign(new Error(), { status:137 });
    return Buffer.from(wrap(nav + book));
  },c);
  assert.throws(() => adb(['shell','uiautomator','dump','one']));
  adb(['exec-out','cat','one']);
  assert.equal(calls,2);
  assert.equal(c.result.dumps[0].qaBooks,1);
  assert.equal(c.result.dumps[0].exit,137);
});

test('AX · lọc cả chuỗi JSON thoát trong thuộc tính XML được giữ lại', () => {
  const c = { result:{}, log(k,v) { assert.equal(v,'[REDACTED]'); return k; } };
  const xml = wrap(nav.replace('class="android.widget.Button"',
    'class="{&quot;refreshToken&quot;:&quot;fixture-private&quot;}"'));
  const adb = traceAx(args => args[0] === 'shell' ? 'dumped to one' : Buffer.from(xml),c);
  adb(['shell','uiautomator','dump','one']);
  adb(['exec-out','cat','one']);
  assert.equal(c.result.dumps[0].xml,'dump-1-xml');
});

test('AX · chỉ đọc đủ năm mẫu số, chặn USB và AVD không do harness sở hữu', () => {
  const row = 'ASH_AX 1000 38 58 2 52 3 1 2\n';
  assert.equal(parseAxSamples(row.repeat(5))[0].qaBooks,2);
  assert.throws(() => parseAxSamples(row.repeat(4)), /Thiếu mẫu/);
  assert.throws(() => parseAxSamples(row + 'ASH_AX x'), /Sai mẫu/);
  for (const a of [{usb:true,name:qaPkg,ownsPort:()=>true},{name:qaPkg},{name:pkg,ownsPort:()=>true}]) {
    assert.throws(() => holdTree(a),/AVD w4qa/);
  }
});

test('AX · biên dịch JAR bằng SDK 35, dọn tệp cả khi app_process lỗi với adb giả',
  { skip: !process.env.JAVA_HOME || !process.env.ANDROID_HOME || process.platform !== 'win32' }, () => {
    const calls = [];
    let jar, remote;
    const a = {
      name:qaPkg, ownsPort:()=>true, active:()=>true,
      shell(...args) { calls.push(args); },
      adb(args) {
        if (args[0] === 'emu') return 'ash_audit_v030';
        if (args[1] === 'getprop') return '35';
        if (args[0] === 'push') {
          [,jar,remote] = args;
          assert.ok(fs.readFileSync(jar).includes('classes.dex'));
          return;
        }
        assert.equal(args[1], 'CLASSPATH=' + remote + ':/system/framework/uiautomator.jar');
        throw new Error('app_process unavailable');
      },
    };
    assert.throws(() => holdTree(a),/app_process unavailable/);
    assert.equal(fs.existsSync(jar),false);
    assert.match(remote,/^\/data\/local\/tmp\/ash_ax_[a-f0-9-]+\/ax\.jar$/);
    assert.deepEqual(calls.at(-2),['rm','-f',remote]);
    assert.deepEqual(calls.at(-1),['rmdir',path.posix.dirname(remote)]);
  });

function frame(v) {
  const png = new PNG({width:1080,height:2400});
  png.data.fill(v);
  return PNG.sync.write(png);
}

test('AX · đối chiếu nút trong thân, bỏ nút khuất, nút tràn và vùng ảnh đã đổi', () => {
  const button = bounds => nav.replace('/>', ' bounds="' + bounds + '"/>');
  const children = ['[0,0][0,0]', '[88,2167][536,2301]', '[20,300][40,350]', '[50,300][70,350]']
    .map(button).join('');
  const tree = inspectAx(wrap(body.replace('/>', '>' + children + '</node>') + nav));
  const buttons = [[20,300,40,350], [50,300,70,350]];
  assert.deepEqual(tree.bodyButtons,buttons);
  const before = { buttons, frame:frame(12) };
  const after = PNG.sync.read(before.frame);
  after.data[(310 * 1080 + 60) * 4]++;
  assert.deepEqual(missingButtons(before, [], PNG.sync.write(after)), [buttons[0]]);
  assert.deepEqual(missingButtons(before, [[21,301,41,351]], before.frame), [buttons[1]]);
  assert.deepEqual(missingButtons(before, buttons, before.frame), []);
});

test('AX · đếm pixel khác trong ảnh kệ mà vẫn giữ phép so hash tuyệt đối', () => {
  const ref = frame(10);
  const after = PNG.sync.read(ref);
  after.data[0]++;
  after.data.fill(20, 1080 * 400 * 4, (1080 * 400 + 6) * 4);
  after.data[1080 * 2300 * 4]++;
  const changed = PNG.sync.write(after);
  assert.notEqual(contentHash(ref),contentHash(changed));
  assert.equal(shelfPixelDiff(ref,changed),6);
});

test('AX · chỉ chạm khi khớp ảnh, PID, token và focus. Hồi phục vẫn giữ loss', async () => {
  const home = frame(10), shelf = frame(100);
  const ref = {home:contentHash(home),shelf:contentHash(shelf),shelfFrame:shelf,button:[440,2200,640,2334]};
  const c = {result:{loss:{key:'home-11'}},shot:k=>k,log:k=>k};
  let taps = 0, focus = true, token = 'a123', pid = '44';
  const a = {
    ownsPort:()=>true, png:()=>taps ? shelf : home,
    shell(cmd) {
      if (cmd === 'pidof') return pid;
      if (cmd === 'dumpsys') return 'topResumedActivity=ActivityRecord{' + token + ' u0 ' + qaPkg + '/' + pkg + '.MainActivity t9}';
      assert.equal(cmd,'rm');
    },
    adb(args) {
      if (args[0] === 'shell') return 'UI hierchary dumped to: ' + args.at(-1);
      return Buffer.from(wrap(taps ? book : '',focus));
    },
    tapXY(b) { assert.deepEqual(b,ref.button); taps++; },
  };
  const run = (hold = () => [],image = home) => challenge(a,c,ref,'44',image,hold,() => {});
  await assert.rejects(run(undefined,shelf),/tọa độ/);
  focus = false;
  await assert.rejects(run(),/focus/);
  focus = true;
  await assert.rejects(run(() => {token='b234';}),/Activity/);
  await assert.rejects(run(() => {pid='45';}),/PID/);
  assert.equal(taps,0);
  pid = '44';
  await run(() => { throw new Error('hold unavailable'); });
  assert.equal(taps,1);
  assert.equal(c.result.challenge.held.error,'hold unavailable');
  assert.equal(c.result.challenge.changed,true);
  assert.equal(c.result.challenge.matchesShelf,true);
  assert.equal(c.result.challenge.shelfDifferentPixels,0);
  assert.equal(c.result.challenge.afterWindows.qaBooks,1);
  assert.equal(c.result.loss.key,'home-11');
});

test('AX · từ chối thiếu seed, hơn 25 vòng hoặc trộn hai ca trước khi mở AVD', () => {
  for (const [id, repeat, seed] of [['AX',25,false],['AXPRIME',26,true],['AX,AXPRIME',2,true]]) {
    const result = spawnSync(process.execPath,[path.join(qaDir,'run.mjs'),id,'avd',String(repeat),'unused',
      '--apk=qa.apk','--app-id=' + qaPkg,...(seed ? ['--seed'] : [])],{encoding:'utf8',windowsHide:true});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/Chạy riêng AX/);
  }
});
