import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { qaDir } from '../shared/common.mjs';
import { analyzeHeap, rootsMarkdown, writeRoots } from '../android/hprof-roots.mjs';
import { pullHeap } from '../android/android-heap.mjs';
import { qaPkg } from '../android/android-host.mjs';

function fixture(width, { contextOnly = false, ambiguous = false, directRoot = false, android = false } = {}) {
  const pack = (...items) => Buffer.concat(items.flat().map(v => typeof v === 'number' ? Buffer.of(v) : v));
  function number(n, size) {
    const buf = Buffer.alloc(size);
    buf.writeUIntBE(n,0,size);
    return buf;
  }
  const u2 = n => number(n,2), u4 = n => number(n,4);
  const id = n => width === 4 ? u4(n) : pack(u4(n ? 0x200001 : 0),u4(n));
  const record = (tag, data) => pack(tag,u4(0),u4(data.length),data);
  const strings = [], loads = [], classes = [];
  function string(text) {
    const key = id(1000 + strings.length);
    strings.push(record(1,pack(key,Buffer.from(text))));
    return key;
  }
  function cls(key, name, parent, fields = [], statics = []) {
    loads.push(record(2,pack(u4(key),id(key),u4(0),string(name))));
    classes.push(pack(0x20,id(key),u4(0),id(parent),Buffer.alloc(width * 5),u4(0),
      u2(1),u2(7),10,u4(42),u2(statics.length),statics.map(([f,v]) => pack(string(f),2,id(v))),
      u2(fields.length),fields.map(([f,type]) => pack(string(f),type))));
  }
  cls(1,'java/lang/Object',0);
  cls(2,'android/app/Activity',1,[['mDestroyed',4],['mResumed',4]]);
  cls(3,'app.anesthesiastudyhub.rs.WryActivity',2,[['counter',11],['mWebView',2]]);
  cls(4,'Lapp/anesthesiastudyhub/rs/MainActivity;',3,[['flag',8]]);
  cls(5,'android.view.View',1,[['mContext',2]]);
  cls(6,'android.webkit.WebView',5);
  cls(7,'app.anesthesiastudyhub.rs.RustWebView',6);
  cls(8,'java.lang.ref.Reference',1,[['referent',2]]);
  cls(9,'java.lang.ref.WeakReference',8);
  cls(10,'java.lang.ref.SoftReference',8);
  cls(11,'java.lang.ref.FinalizerReference',8);
  cls(12,'qa.SubWeak',9);
  cls(13,'qa.Holder',1,[],[['list',80]]);
  cls(14,'[Ljava/lang/Object;',1);
  cls(15,'qa.Link',1,[['next',2]]);
  cls(16,'android.content.ContextWrapper',1,[['mBase',2]]);
  const instance = (key,type,...values) => {
    const bytes = pack(...values);
    return pack(0x21,id(key),u4(0),id(type),u4(bytes.length),bytes);
  };
  const activity = (key,view,live = false) =>
    instance(key,4,42,Buffer.alloc(8),id(view),live ? 0 : 1,live ? 1 : 0);
  const root = (tag,key,extra) => pack(tag,id(key),Buffer.alloc(extra));
  const extra = android ? pack(0xfe,u4(65),string('app'),root(0x90,104,0),root(0x8d,35,0)) : Buffer.alloc(0);
  const first = pack(extra,root(1,30,width),root(2,31,8),root(3,32,8),root(4,33,4),root(5,13,0),
    root(6,34,4),root(7,35,0),root(8,36,8),root(0xff,directRoot ? 100 : 37,0),
    instance(30,12,id(100)),instance(31,10,id(101)),instance(32,11,id(104)),
    instance(33,15,id(40)),instance(40,15,id(41)),instance(41,15,id(100)),
    instance(34,15,id(34)),instance(35,15,id(0)),instance(36,15,id(0)),
    instance(37,15,id(102)),instance(38,16,id(102)),
    pack(0x22,id(80),u4(0),u4(3),id(14),id(100),id(0),id(101)),
    pack(0x23,id(81),u4(0),u4(2),11,Buffer.alloc(16)));
  // Lớp đứng sau instance. Hai đường ngắn cùng đi qua một mảng.
  const last = pack(activity(100,110),activity(101,111,ambiguous),activity(102,contextOnly ? 0 : 112,true),
    activity(104,0),instance(110,7,id(100)),instance(111,7,id(101)),instance(112,7,id(38)),classes);
  const body = width === 4 ? pack(record(0x1c,first),record(0x1c,last),record(0x2c,Buffer.alloc(0)))
    : record(0x0c,pack(first,last));
  return pack(Buffer.from(android ? 'JAVA PROFILE 1.0.3\0' : 'JAVA PROFILE 1.0.2\0'),
    u4(width),Buffer.alloc(8),strings,loads,record(5,u4(0)),body);
}

for (const width of [4,8]) {
  test('HPROF · ID ' + width + ' byte, đa nguồn, kế thừa, static, mảng, chu trình và referent', () => {
    const r = analyzeHeap(fixture(width,{ contextOnly:width === 8 }));
    const prefix = width === 4 ? '0x' : '0x200001000000';
    assert.deepEqual(r.current,{ activity:prefix + '66', webView:prefix + '70' });
    assert.deepEqual(r.counts,{ activities:4, webViews:3, paths:4, unreachable:1 });
    assert.deepEqual(r.groups.map(g => g.count),[2,2]);
    assert.deepEqual(r.instances.map(t => t.path?.map(p => p.via) ?? null),[
      ['ROOT_STICKY_CLASS','static list','[0]'],['ROOT_STICKY_CLASS','static list','[2]'],null,
      ['ROOT_STICKY_CLASS','static list','[0]','mWebView'],['ROOT_STICKY_CLASS','static list','[2]','mWebView'],
    ]);
    assert.equal(r.instances[0].className,'app.anesthesiastudyhub.rs.MainActivity');
    assert.ok(r.instances.slice(0,3).every(t => t.destroyed));
    assert.match(rootsMarkdown(r),/2 × .*qa\.Holder.*\[\].*MainActivity.*mWebView.*RustWebView/);
    assert.doesNotThrow(() => JSON.stringify(r));
  });
}

test('HPROF · không đoán ID hiện hành, phân biệt gốc trực tiếp và thiếu đường, chỉ in 5 nhóm', () => {
  const report = analyzeHeap(fixture(4,{ ambiguous:true, directRoot:true }));
  assert.deepEqual(report.current,{ activity:null, webView:null });
  assert.equal(report.instances[0].path.length,1);
  assert.equal(report.instances[0].path[0].via,'ROOT_UNKNOWN');
  assert.match(rootsMarkdown(report),/chưa xác định/);
  assert.match(rootsMarkdown(report),/ROOT_UNKNOWN có thể là UNREACHABLE/);
  report.groups = Array.from({ length:7 }, (_,i) => ({ count:8-i, chain:'chuỗi-' + i }));
  assert.doesNotMatch(rootsMarkdown(report),/chuỗi-[56]/);
});

test('HPROF · từ chối header sai, record bị cắt hoặc thiếu HEAP_DUMP_END', () => {
  const buf = fixture(4);
  for (const bytes of [Buffer.alloc(20),buf.subarray(0,-10),buf.subarray(0,-9)]) {
    assert.throws(() => analyzeHeap(bytes),/HPROF/);
  }
});

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ash-heap-'));
  t.after(() => {
    for (const name of ['ash.hprof','ash.android.hprof','hprof-roots.json','hprof-roots.md']) {
      const file = path.join(dir,name);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    fs.rmdirSync(dir);
  });
  return path.join(dir,'ash.hprof');
}

test('HPROF · ghi JSON đầy đủ và Markdown cùng thư mục', t => {
  const file = temporary(t);
  fs.writeFileSync(file,fixture(4));
  const report = writeRoots(file);
  const read = ext => fs.readFileSync(path.join(path.dirname(file),'hprof-roots.' + ext),'utf8');
  assert.deepEqual(JSON.parse(read('json')),report);
  assert.equal(read('md'),rootsMarkdown(report));
});

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA ?? '', 'Android','Sdk');
const converter = path.join(sdk,'platform-tools','hprof-conv.exe');
test('HEAP · hprof-conv của SDK và CLI Node chạy trên heap tổng hợp', { skip: !fs.existsSync(converter) }, t => {
  const standard = temporary(t);
  const raw = path.join(path.dirname(standard),'ash.android.hprof');
  fs.writeFileSync(raw,fixture(4,{ android:true }));
  execFileSync(converter,[raw,standard],{ windowsHide:true });
  const output = execFileSync(process.execPath,[path.join(qaDir,'android','hprof-roots.mjs'),standard,raw],{ windowsHide:true });
  assert.match(output.toString(),/2 × .*MainActivity.*mWebView.*RustWebView/);
  const json = JSON.parse(fs.readFileSync(path.join(path.dirname(standard),'hprof-roots.json'),'utf8'));
  assert.deepEqual(json,{ ...analyzeHeap(fixture(4)), androidRootsChecked:true });
});

function fakeAdb({ before = 2000, name = 'ash_audit_v030', owned = true, api = '35', deny, fail, busy, pid = '42' } = {}) {
  let current = before;
  const calls = [], sizes = [0,1,1,3,3,3];
  const remote = '/data/local/tmp/ash.hprof';
  const c = { result:{}, step() {} };
  function adb(args, binary, timeout, onStderr) {
    const cmd = args.join(' ');
    calls.push(cmd);
    if (cmd === 'emu avd name') return name + '\nOK';
    if (cmd === 'shell getprop ro.build.version.sdk') return api;
    if (cmd === 'shell id -u') return String(current);
    if (cmd === 'root') {
      if (deny === 'throw') throw new Error('root denied');
      if (deny) return 'adbd cannot run as root in production builds';
      current = 0;
      return 'restarting adbd as root';
    }
    if (cmd === 'unroot') {
      if (fail !== 'unroot') current = 2000;
      return '';
    }
    if (cmd === 'wait-for-device') {
      if (fail === 'reconnect' && timeout === 10000 && current === 0) throw new Error('transport offline');
      return '';
    }
    if (cmd === 'shell pidof ' + qaPkg) return pid;
    if (cmd.startsWith('shell if [ -e ')) return busy ? 'busy' : 'free';
    if (cmd === 'shell am dumpheap 42 ' + remote) {
      if (fail === 'stderr') onStderr('SecurityException: not debuggable');
      return fail === 'dump' ? 'Error: not debuggable' : '';
    }
    if (cmd.includes('stat -c %s')) return fail === 'timeout' ? '0' : String(sizes.shift());
    if (args[0] === 'pull') {
      assert.equal(sizes.length,0);
      assert.equal(args[1],remote);
      if (fail === 'pull') throw new Error('pull failed');
      fs.writeFileSync(args[2],Buffer.alloc(fail === 'size' ? 2 : 3));
      return '';
    }
    if (cmd === 'shell rm -f ' + remote) {
      if (fail === 'rm') throw new Error('rm failed');
      return '';
    }
    assert.fail(cmd);
  }
  const a = { name:qaPkg, ownsPort:() => owned, active:() => true, adb, shell:(...args) => adb(['shell',...args]) };
  return { calls, c, a, run:file => pullHeap(a,c,'42',file,() => {}) };
}

test('HEAP · từ chối thiếu APK, thiếu seed hoặc chọn sai target trước khi tạo lượt', () => {
  for (const [target, flags, reason] of [
    ['avd',['--seed'],/HEAP cần/],['avd',['--apk=qa.apk'],/HEAP cần/],
    ['device',['--seed','--apk=qa.apk'],/device-confirmed/i],
  ]) {
    const r = spawnSync(process.execPath,[path.join(qaDir,'run.mjs'),'HEAP',target,'5',
      'invalid-outdir','--app-id=' + qaPkg,...flags],{ windowsHide:true });
    assert.notEqual(r.status,0);
    assert.match(r.stderr.toString(),reason);
  }
});

test('HEAP · xác minh chủ cổng, tên, API, USB và w4qa trước root', async () => {
  for (const options of [{ name:'other' },{ owned:false },{ api:'34' },{ usb:true },{ production:true }]) {
    const h = fakeAdb(options);
    h.a.usb = options.usb;
    if (options.production) h.a.name = 'app.anesthesiastudyhub.rs';
    await assert.rejects(h.run(),/AVD/);
    assert.ok(!h.calls.includes('root'));
    assert.ok(!h.calls.some(s => s.includes('dumpheap')));
  }
});

test('HEAP · mất kết nối ngay sau root vẫn kiểm UID và unroot khi kết nối lại', async () => {
  const h = fakeAdb({ fail:'reconnect' });
  await assert.rejects(h.run(),/transport offline/);
  assert.equal(h.c.result.heap.unrooted,true);
  assert.equal(h.c.result.heap.uidAfter,2000);
  assert.ok(!h.calls.some(s => s.includes('dumpheap')));
});

test('HEAP · root báo closed, bỏ mẫu UID cũ và chờ kết nối ổn định trước dump', async t => {
  const h = fakeAdb();
  const { adb } = h.a;
  let attempts = 0, samples = 0;
  h.a.adb = args => {
    if (args[0] === 'root' && ++attempts === 1) throw new Error('unable to connect for root: closed');
    if (args[0] === 'shell' && args[1] === 'am') assert.ok(samples >= 5);
    return adb(args);
  };
  h.a.shell = (...args) => {
    if (args[0] === 'id' && attempts === 2 && !h.calls.includes('unroot')) {
      samples++;
      if (samples === 2) throw new Error('transport offline');
      if (samples === 3) return '2000';
    }
    return adb(['shell',...args]);
  };
  await h.run(temporary(t));
  assert.equal(attempts,2);
  assert.equal(h.c.result.heap.direct,false);
  assert.equal(h.c.result.heap.uidAfter,2000);
});

test('HEAP · không gửi lại unroot nếu đổi AVD, dừng sau ba lần nếu vẫn closed', async t => {
  for (const changed of ['name','api','port',null]) {
    const h = fakeAdb();
    const { adb } = h.a;
    let attempts = 0;
    h.a.ownsPort = () => !attempts || changed !== 'port';
    h.a.adb = args => {
      if (args[0] === 'unroot') {
        attempts++;
        throw new Error('unable to connect for unroot: closed');
      }
      if (attempts && changed === 'name' && args[0] === 'emu') return 'other';
      if (attempts && changed === 'api' && args[1] === 'getprop') return '34';
      return adb(args);
    };
    await assert.rejects(h.run(temporary(t)),changed ? /Khôi phục adbd.*AVD/ : /Khôi phục adbd.*closed/);
    assert.equal(attempts,changed ? 1 : 3);
    assert.equal(h.c.result.heap.unrooted,false);
  }
});

test('HEAP · chờ kích thước ổn định, dọn tệp, chỉ unroot khi đã đổi UID, hỗ trợ root bị từ chối', async t => {
  for (const options of [{},{ before:0 },{ deny:true },{ deny:'throw' }]) {
    const h = fakeAdb(options);
    await h.run(temporary(t));
    const heap = h.c.result.heap;
    assert.equal(heap.uidBefore,options.before ?? 2000);
    assert.equal(heap.uidAfter,heap.uidBefore);
    assert.equal(heap.direct,!!options.deny);
    assert.equal(heap.rawBytes,3);
    assert.equal(heap.tempRemoved,true);
    assert.equal(h.calls.includes('root'),options.before !== 0);
    assert.equal(h.calls.includes('unroot'),options.before !== 0 && !options.deny);
    assert.equal(heap.unrooted,h.calls.includes('unroot'));
  }
});

test('HEAP · khôi phục sau lỗi, không đụng tệp cũ hoặc PID khác, ghi rõ lỗi dump trực tiếp', async t => {
  for (const [options,pattern] of [
    [{ fail:'pull' },/pull failed/],[{ fail:'size' },/không khớp/],[{ fail:'timeout' },/ổn định/],
    [{ fail:'rm' },/Không dọn/],[{ fail:'unroot' },/Khôi phục adbd/],[{ fail:'dump' },/dumpheap thất bại/],
    [{ busy:true },/Đã có/],[{ pid:'99' },/PID/],[{ deny:true,fail:'dump' },/trực tiếp thất bại/],
    [{ deny:'throw',fail:'stderr' },/trực tiếp thất bại.*SecurityException/],
  ]) {
    const h = fakeAdb(options);
    await assert.rejects(h.run(temporary(t)),pattern);
    assert.equal(h.calls.includes('unroot'),!options.deny);
    assert.equal(h.calls.some(s => s.startsWith('shell rm')),!options.busy && !options.pid);
    assert.equal(h.calls.some(s => s.includes('dumpheap')),!options.busy && !options.pid);
  }
});
