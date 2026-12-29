import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { PNG } from 'pngjs';
import { Missing, screens, themes, seedHash } from '../shared/common.mjs';
import { checkSysbarInstall, pkg, qaPkg, DeviceGuardError } from '../android/android-host.mjs';
import { previewSeedDevice } from '../android/android-seed.mjs';
import { ForegroundError } from '../android/android-foreground.mjs';
import { displayState } from '../android/android-display.mjs';
import { appearance, barFrames, contrast, deltaE2000, measureBars, surfaceTone } from '../shared/sysbar-measure.mjs';
import { calibrateAppearance, probeWindow, readerState, sysbarReport, sysbarSummary, usableFlags, runSysbar } from '../android/android-sysbar.mjs';
import { bug, cellVerdict, collect, preflightBounds, verdict, verifyTarget, withObsidian } from '../android/android-rm07.mjs';
import { actualProfile, insetGap, runV10, v10Report, v10Summary } from '../android/android-v10.mjs';
import { measurePreflightWidths, preflightBoundsResult, preflightWidths, readWidths, widthResult } from '../android/android-preflight-dom.mjs';
import { measure, parse } from '../shared/measure.mjs';
import { androidGroup } from '../android/android.mjs';

test('SYSBAR · lọc đúng đích và đo lần đổi đầu trước V10 dù chọn V10,SYSBAR', () => {
  const results = ['avd','device'].flatMap(target => [
    { id:'V10',target },{ id:'SYSBAR',target,sysbar:sysbarReport() },
  ]);
  checkSysbarInstall(() => '',{results},'device');
  checkSysbarInstall(() => 'package:' + qaPkg,{results},'avd');
  for (const target of ['avd','device']) {
    const group = androidGroup(results,target);
    assert.deepEqual(group.map(r => r.id),['SYSBAR','V10']);
    assert.equal(group[0].sysbar.freshInstall,target === 'device');
  }
  assert.equal(results[0].id,'V10');
});

const pause = () => {};
const info = { width:100,height:200 };
const main = 'Window{aaa u0 ' + qaPkg + '/' + pkg + '.MainActivity}';
const windowFrame = '    Frames: parent=[0,0][100,200] display=[0,0][100,200] frame=[0,0][100,200]';
const dump = (fields,focus = main) => [
  '  mCurrentFocus=' + focus,
  '  Window #0 Window{123 u0 other}:',
  '    appearance=0x18',
  '  Window #1 ' + main + ':',
  '    mAttrs={type=1',
  '      ' + fields + '}',
  windowFrame,
  '  Window #2 Window{456 u0 other}:',
  '    appearance=0x0',
  '  InsetsSource mType=statusBars mFrame=[0,0][100,12] mVisible=true',
  '  type=navigationBars frame=Rect(0, 180 - 100, 200) visible=true',
].join('\n');

test('SYSBAR · tên đầy đủ, apr, hai trường riêng và bitmask đúng cửa sổ QA', () => {
  for (const [raw,status,nav] of [
    ['apr=LIGHT_STATUS_BARS LIGHT_NAVIGATION_BARS',true,true],
    ['appearance=APPEARANCE_LIGHT_NAVIGATION_BARS',false,true],
    ['mAppearance=0x108',true,false],
    ['appearance=0',false,false],
    ['statusBarAppearance=0x8 navigationBarAppearance=0x10',true,true],
    ['statusBarAppearance=false navigationBarAppearance=true',false,true],
    ['APPEARANCE_LIGHT_STATUS_BARS=true APPEARANCE_LIGHT_NAVIGATION_BARS=false',true,false],
  ]) {
    const flags = appearance(dump(raw));
    assert.deepEqual([flags.status,flags.navigation,flags.available],[status,nav,true]);
  }
  assert.throws(() => appearance(dump('apr=0',main.replace(qaPkg,pkg))),ForegroundError);
  assert.throws(() => appearance(''),ForegroundError);
});

test('SYSBAR · cờ ẩn, không rõ hoặc mâu thuẫn không suy diễn từ cửa sổ khác hay Bước 0', () => {
  for (const raw of ['','appearance=ROM_UNKNOWN','apr=0x18 appearance=0','mAppearance=0xzz']) {
    assert.equal(appearance(dump(raw)).available,false);
  }
  const flags = appearance(dump('apr=0x18'));
  const unknown = appearance(dump('statusBarAppearance=0'));
  assert.deepEqual(usableFlags({ obsidian:{flags:unknown},ivory:{flags} },flags),{ status:true,navigation:null });
  assert.deepEqual(usableFlags({},flags),{status:null,navigation:null});
});

const namedLight = 'apr=LIGHT_STATUS_BARS LIGHT_NAVIGATION_BARS';
test('SYSBAR · Bước 0 chấm lại Obsidian chỉ sau khi thấy apr/name sáng trên cùng đích', () => {
  const report = sysbarReport();
  const dark = appearance(dump(''),info);
  report.probe.obsidian = { flags:dark };
  calibrateAppearance(report,dark);
  assert.equal(dark.available,false);
  const ivory = appearance(dump(namedLight),info);
  assert.deepEqual(ivory.formats,['apr/name']);
  report.probe.ivory = { flags:ivory };
  calibrateAppearance(report,ivory);
  assert.deepEqual(usableFlags(report.probe,dark),{ status:false,navigation:false,flagSource:'apr-omitted-zero' });
  assert.equal(dark.available,true);
  assert.deepEqual(usableFlags(report.probe,ivory),{status:true,navigation:true});
  for (const raw of ['', 'apr=0x18','apr=24','apr=NONE','appearance=LIGHT_STATUS_BARS']) {
    const other = sysbarReport();
    const missing = appearance(dump(''),info);
    calibrateAppearance(other,appearance(dump(raw),info));
    calibrateAppearance(other,missing);
    assert.equal(missing.available,false);
    assert.equal(missing.flagSource,undefined);
  }
});

test('SYSBAR · không mượn frame của thanh, cửa sổ khác hay suy 0 từ cờ lỗi', () => {
  const report = sysbarReport();
  calibrateAppearance(report,appearance(dump(namedLight),info));
  for (const raw of [
    dump('').replace('Window #1 ' + main,'Window #1 Window{xyz u0 other}'),
    dump('').replace(windowFrame,''), dump('').replace(windowFrame,windowFrame + '\n' + windowFrame),
    dump('').replace('frame=[0,0][100,200]','frame=[0,0][100,0]'),
    dump('').replace('frame=[0,0][100,200]','frame=[0,0][90,200]'),
    dump('apr=???'),dump('apr=ROM_UNKNOWN'),dump('appearance=0xzz'),dump('statusBarAppearance=true'),
    dump('apr=0x18 appearance=0'),
  ]) {
    const flags = appearance(raw,info);
    calibrateAppearance(report,flags);
    assert.equal(flags.available,false);
    assert.equal(flags.flagSource,undefined);
  }
  const { flags } = probeWindow({ info,shell:(_cmd,_key,all) => dump(all ? '' : 'apr=ROM_UNKNOWN') });
  calibrateAppearance(report,flags);
  assert.equal(flags.available,false);
});

test('SYSBAR · hai inset hiển thị, frame lặp, mâu thuẫn, rỗng và cutout', () => {
  const raw = dump('') + '\ntype=statusBars frame=[0,0][100,12]\ntype=displayCutout frame=[31,0][42,11]';
  assert.deepEqual(barFrames(raw,info),{ status:[0,0,100,12],navigation:[0,180,100,200],cutouts:[[31,0,42,11]] });
  assert.equal(barFrames(raw + '\nmType=statusBars mFrame=[0,0][100,13]',info).status,null);
  assert.equal(barFrames('type=statusBars frame=[0,0][100,0]',info).status,null);
  assert.equal(barFrames('type=navigationBars frame=[0,180][100,200] visible=false',info).navigation,null);
});

test('SYSBAR · CIEDE2000 cặp chuẩn Sharma và WCAG đen/trắng', () => {
  assert.ok(Math.abs(deltaE2000([50,2.6772,-79.7751],[50,0,-82.7485])-2.0425)<.0001);
  assert.ok(Math.abs(deltaE2000([50,0,0],[50,-1,2])-2.3669)<.0001);
  assert.equal(deltaE2000([20,0,0],[20,0,0]),0);
  assert.equal(contrast([0,0,0],[255,255,255]),21);
  assert.equal(contrast([31,31,31],[31,31,31]),1);
});

function png(color,edit = () => {}) {
  const image = new PNG(info);
  for (let y=0; y<info.height; y++) for (let x=0; x<info.width; x++) {
    image.data.set([...(edit(x,y) ?? color),255],(y*info.width+x)*4);
  }
  return PNG.sync.write(image);
}
const white = [255,255,255], black = [0,0,0];
const frames = barFrames(dump(''),info);
const dark = {status:false,navigation:false}, light = {status:true,navigation:true};

test('SYSBAR · trung vị loại camera, rìa và gesture, ghi độ phân tán và ngưỡng đồng hồ', () => {
  const image = png(white,(x,y) => (y<12 && (x<46 || x>68)) || (y>=180 && x>30 && x<70) ? black : white);
  const bars = measureBars(image,{ ...frames,cutouts:[[30,0,46,12]] },light,'light','general',info);
  for (const b of Object.values(bars)) {
    assert.equal(b.status,'PASS');
    assert.deepEqual(b.bg.rgb,white);
    assert.equal(b.deltaE2000,0);
    assert.ok(b.bg.n > 0 && b.bg.spread >= 0);
  }
  assert.equal(bars.status.clock45,true);
});

test('SYSBAR · lỗi pixel vẫn hiện khi không có cờ, pixel đạt không thay được cờ', () => {
  const image = png(white);
  const unknown = measureBars(image,{...frames,navigation:null},{status:null,navigation:null},'light','general',info);
  assert.equal(unknown.status.status,'NOT_TESTED');
  assert.equal(unknown.status.flags,'NOT_TESTED');
  assert.equal(unknown.status.pixels,'PASS');
  assert.equal(unknown.status.iconSource,'expected');
  assert.equal(unknown.navigation.pixels,'NOT_TESTED');
  const failed = measureBars(image,frames,{status:null,navigation:null},'dark','studio',info);
  assert.equal(failed.navigation.flags,'NOT_TESTED');
  assert.equal(failed.navigation.pixels,bug);
  assert.equal(failed.navigation.status,bug);
  assert.equal(measureBars(image,frames,dark,'light','dashboard',info).status.flags,bug);
  assert.equal(measureBars(image,frames,dark,'dark','dashboard',info).navigation.status,bug);
  assert.throws(() => measureBars(Buffer.from('bad'),frames,dark,'dark','studio',info));
});

test('SYSBAR · sai khác màu chỉ bắt buộc ở status ngoài dialog, CR vẫn bắt buộc', () => {
  const image = png(black,(_,y) => y>=12 && y<180 ? white : black);
  const normal = measureBars(image,frames,dark,'dark','dashboard',info);
  assert.equal(normal.status.status,bug);
  assert.equal(normal.navigation.uniform,false);
  assert.equal(normal.navigation.status,'PASS');
  assert.equal(measureBars(image,frames,dark,'dark','studio',info).status.status,'PASS');
});

test('SYSBAR · Matrix 36 ô, 12 ô RM-07, ba lần đóng palette và tone từ Reader', () => {
  const report = sysbarReport();
  const matrix = report.cells.filter(r => r.matrix);
  assert.equal(new Set(matrix.map(r => r.theme + r.screen)).size,36);
  assert.equal(report.cells.filter(r => r.rm07).length,12);
  assert.equal(report.cells.filter(r => r.screen === 'paletteClosed').length,3);
  for (const theme of themes) {
    const rows = matrix.filter(r => r.theme === theme);
    assert.deepEqual(rows.map(r => r.screen).sort(),Object.keys(screens).sort());
    assert.equal(rows.filter(r => surfaceTone(theme,r.screen) === 'light').length,{ivory:11,hybrid:1,obsidian:0}[theme]);
    for (const screen of ['palette','studio','preflight']) assert.equal(surfaceTone(theme,screen),'dark');
  }
  const node = label => ({ label,visible:true });
  const pdf = node('Nội dung PDF: QA synthetic');
  assert.equal(surfaceTone('hybrid','reader',readerState([pdf,node('Thanh tiêu đề di động')])),'dark');
  assert.equal(surfaceTone('hybrid','reader',readerState([pdf,node('Giấy ấm · 120%. Hiển thị trang PDF')])),'light');
  assert.equal(surfaceTone('ivory','reader',readerState([pdf,node('Đêm OLED · 120%')])),'dark');
  assert.throws(() => readerState([pdf]),Missing);
  assert.match(sysbarSummary(report).join('\n'),/0\/36 · RM-07 0\/12/);
});

test('RM-07 · không nuốt lỗi chốt và không nâng thiếu bằng chứng thành đạt', async () => {
  assert.equal(verdict([]),'NOT_TESTED');
  assert.equal(verdict(['PASS','NOT_TESTED']),'NOT_TESTED');
  assert.equal(verdict(['PASS',bug]),bug);
  assert.equal(cellVerdict([bug,'NOT_TESTED']),bug);
  assert.equal(cellVerdict(['NOT_TESTED',bug,'HARNESS_ERROR']),'HARNESS_ERROR');
  assert.equal(cellVerdict(['PASS','NOT_TESTED']),'NOT_TESTED');
  assert.equal(verdict([bug,'NOT_TESTED']),bug);
  assert.equal(verdict(['PASS',bug,'HARNESS_ERROR']),'HARNESS_ERROR');
  const row = {};
  await collect(row,async () => { throw new Missing('không có thẻ'); });
  assert.equal(row.status,'NOT_TESTED');
  await assert.rejects(collect(row,async () => { throw new DeviceGuardError('guard'); }),DeviceGuardError);
  assert.equal(row.status,'HARNESS_ERROR');
  assert.throws(() => verifyTarget({ name:pkg },'avd'),Missing);
});

test('V10 · đúng 8 dp trên phoneL, hụt một px, NP05J và thiếu frame', () => {
  const box = y => [0,y,1080,2300], frame = [0,0,1080,66];
  assert.equal(insetGap(box(88),frame,440).gapDp,8);
  assert.equal(insetGap(box(88),frame,440).status,'PASS');
  assert.equal(insetGap(box(87),frame,440).status,bug);
  assert.equal(insetGap(box(87),[0,0,1504,68],360).gapDp.toFixed(2),'8.44');
  assert.throws(() => insetGap(box(88),null,440),Missing);
});

test('V10 · bắt cả giao ô chọn với chip khi không chạm dòng tóm tắt', () => {
  const node = (label,b,cls='View') => ({ label,cls,b,visible:true });
  const nodes = [node('Điểm yếu',[0,32,360,700],'Dialog'),node('Chuyên đề',[0,50,170,102]),node('Bài',[180,50,360,100]),
    node('Chuyên đề yếu',[0,100,90,150]),node('Đúng nhưng chậm',[92,100,210,150]),node('Hay sai',[212,100,300,150]),
    node('9 mục · 10 câu',[0,150,360,180]),node('Đường thở · QA',[0,200,360,220],'TextView')];
  const result = measure(nodes,[0,0,360,24]);
  assert.equal(result.pairs.length,15);
  assert.equal(result.bug,true);
  assert.deepEqual(result.pairs.filter(x => x.px > 0),[{i:0,j:2,px:2},{i:0,j:3,px:2}]);
  nodes[1].b[3] = 100;
  assert.equal(measure(nodes,[0,0,360,24]).bug,false);
  assert.throws(() => measure(nodes.slice(0,-1),[0,0,360,24]),Missing);
});

test('V10 · hình học preflight và DOM cần đủ dialog và body', () => {
  const box = [0,32,360,700];
  const nodes = [{ cls:'AlertDialog',label:'',visible:true,b:box },
    ...['Kiểm tra & xác nhận khôi phục dữ liệu','Giữ dữ liệu hiện tại'].map(label => ({ label,visible:true }))];
  assert.deepEqual(preflightBounds(nodes),box);
  assert.throws(() => preflightBounds(nodes.slice(0,1)),Missing);
  const dialog = { clientWidth:320,scrollWidth:320 };
  assert.equal(widthResult({dialog,body:dialog}).status,'PASS');
  assert.equal(widthResult({dialog,body:{ ...dialog,scrollWidth:321 }}).status,bug);
  for (const sample of [null,{dialog},{dialog,body:{...dialog,clientWidth:0}}]) assert.throws(() => widthResult(sample),Missing);
});

function mockAvd() {
  const state = { size:null,density:null,font:'null' };
  const actions = [];
  const a = { info:{ ...info,api:35,appId:qaPkg },name:qaPkg,ownsPort:() => true,active:() => true,
    assertForeground() {}, adb(args) {
      if (args[0] === 'emu') return 'ash_audit_v030';
      if (args[1] === 'getprop') return '35';
      assert.equal(args[0],'forward');
      actions.push(args.join(' '));
      return '31000';
    },
    shell(cmd,key,value,property,v) {
      if (cmd === 'pidof') { assert.equal(key,qaPkg); return '423'; }
      if (cmd === 'dumpsys') return key === 'input_method' ? 'mInputShown=false' : dump('apr=0');
      if (cmd === 'wm') {
        if (value) { state[key] = value === 'reset' ? null : value; return ''; }
        return 'Physical '+key+': '+(key === 'size' ? '1504x2400' : '360') +
          (state[key] ? '\nOverride '+key+': '+state[key] : '');
      }
      assert.equal(cmd,'settings');
      assert.equal(property,'font_scale');
      if (key === 'get') return state.font;
      state.font = key === 'delete' ? 'null' : v;
    },
    dump:() => [{visible:true,cls:'TextView',label:'Tổng quan học tập'},
      {visible:true,label:'Nền giấy ngà đã tắt để giảm chói khi trực đêm.'}],
    tap:rx => actions.push(rx.source),
  };
  return { a,actions,c:{ result:{target:'avd'},step() {} } };
}

test('V10 · CDP chỉ trên AVD QA, dọn forward cả khi thiếu WebView hoặc đổi trang', async () => {
  const {a,actions} = mockAvd();
  await assert.rejects(readWidths({...a,usb:true}),Missing);
  assert.equal(actions.length,0);
  const pages = async () => [{ type:'page',url:'https://tauri.localhost/',id:'123' }];
  const w = { clientWidth:230,scrollWidth:230 };
  assert.equal((await readWidths(a,pages,async () => ({dialog:w,body:w}))).status,'PASS');
  await assert.rejects(readWidths(a,async () => { throw new Error('closed'); }),Missing);
  await assert.rejects(readWidths(a,async () => [{type:'page',url:'https://other/',id:'abc'}],assert.fail),Missing);
  assert.equal(actions.filter(x => x === 'forward --remove tcp:31000').length,3);
  assert.equal(actions.filter(x => x === 'forward tcp:0 localabstract:webview_devtools_remote_423').length,3);
});

test('V10 · giữ lỗi đọc DOM khi PID đổi trong finally, không dùng bounds sau lỗi kiểm đích', async () => {
  const { a,actions } = mockAvd();
  const first = new Error('Lỗi đọc DOM ban đầu');
  const change = () => { a.shell = () => '424'; throw first; };
  await assert.rejects(readWidths(a,async () => [page('a')],change),e =>
    e === first && /PID QA đã đổi/.test(e.cleanupError));
  assert.equal(actions.at(-1),'forward --remove tcp:31000');
  const next = mockAvd().a;
  await assert.rejects(measurePreflightWidths(next,preflightTree(),host => readWidths(host,async () => {
    host.shell = () => '424';
    throw new Missing('Mất CDP');
  })),/không cung cấp CDP/);
});

const page = (id,url = 'http://tauri.localhost/') => ({ id,type:'page',url });
const width = { clientWidth:320,scrollWidth:320 };
const fitting = { dialog:width,body:width };
test('V10 · biểu thức CDP kiểm lại origin, trạng thái hiển thị và đúng một dialog mở có body', () => {
  const element = { ...width,getClientRects:() => [{}] };
  const read = ({ origin = 'http://tauri.localhost',visibilityState = 'visible',count = 1,body = element } = {}) =>
    runInNewContext('(' + preflightWidths.toString() + ')()', {
      location:{ origin },document:{ visibilityState,querySelectorAll(selector) {
        assert.equal(selector,'dialog.restore-preflight[open]');
        return Array(count).fill({ ...element,querySelector(key) {
          assert.equal(key,'[data-testid="restore-preflight-body"]');
          return body;
        } });
      } },
    });
  assert.equal(widthResult(read()).status,'PASS');
  assert.equal(widthResult(read({ origin:'https://tauri.localhost' })).status,'PASS');
  for (const sample of [{ origin:'https://tauri.localhost.example' },{ visibilityState:'hidden' },{ count:0 },{ count:2 },
    { body:null },{ body:{ ...element,getClientRects:() => [] } }]) assert.equal(read(sample),null);
});

test('V10 · bỏ qua about:blank và host giả, chọn đúng WebView hiển thị preflight trong PID QA', async () => {
  const { a,actions } = mockAvd();
  const seen = [];
  const list = async () => [
    page('blank','about:blank'), page('other','https://tauri.localhost.example/'),
    page('auth','https://tauri.localhost@other/'), page('../bad'), { ...page('worker'),type:'worker' },
    page('background','https://tauri.localhost/#/settings'),
    { type:'webview',url:'tauri.localhost',webSocketDebuggerUrl:'ws://other:9333/devtools/page/valid_1' },
  ];
  const result = await readWidths(a,list,async (port,id) => {
    assert.equal(port,31000);
    seen.push(id);
    return id === 'valid_1' ? fitting : null;
  });
  assert.deepEqual(seen,['background','valid_1']);
  assert.equal(result.method,'cdp-dom');
  assert.deepEqual(result.cdp,{ attempts:1,targets:7,blank:1,tauri:3,candidates:2,preflight:1 });
  assert.doesNotMatch(JSON.stringify(result),/localhost|other|valid_1/);
  assert.deepEqual(actions,['forward tcp:0 localabstract:webview_devtools_remote_423','forward --remove tcp:31000']);
});

function preflightTree({ bounds = '[12,40][84,80]', cls = 'TextView', extra = '', malformed = '' } = {}) {
  const node = (type,box,label,attrs = '',children = '') =>
    '<node class="android.widget.' + type + '" package="' + qaPkg + '" bounds="' + box + '" text="' + label + '" ' + attrs + '>' + children + '</node>';
  const box = '[10,20][90,180]';
  return parse('<hierarchy>' + node('Dialog',box,'','',
    node('TextView','[11,23][89,39]','Kiểm tra &amp; xác nhận khôi phục dữ liệu') +
    node('ScrollView','[10,40][90,160]','Khối con','scrollable="true"',node(cls,bounds,'Dòng',extra) + malformed) +
    node('Button','[11,161][89,180]','Giữ dữ liệu hiện tại')) +
    node('HorizontalScrollView','[0,0][99,199]','Ngoài dialog','scrollable="true"') + '</hierarchy>',qaPkg);
}

test('V10 · uiautomator chỉ kiểm cây con preflight, bắt tràn bốn cạnh và cuộn ngang', () => {
  const boundsOnly = preflightBoundsResult(preflightTree());
  assert.equal(boundsOnly.status,'NOT_TESTED');
  assert.match(boundsOnly.reason,/scrollWidth/);
  assert.equal(boundsOnly.checked,4);
  for (const bounds of ['[9,40][84,80]','[12,19][84,80]','[12,40][91,80]','[12,40][84,181]']) {
    assert.equal(preflightBoundsResult(preflightTree({ bounds })).status,bug);
  }
  for (const options of [{ cls:'HorizontalScrollView' },{ extra:'scrollable="true" orientation="horizontal"' }]) {
    assert.equal(preflightBoundsResult(preflightTree(options)).horizontal,1);
    assert.equal(preflightBoundsResult(preflightTree(options)).status,bug);
  }
  assert.throws(() => preflightBoundsResult(preflightTree({ malformed:'<node/>' })),Missing);
  const tree = preflightTree();
  tree[0].subtreeEnd = 3;
  assert.throws(() => preflightBoundsResult(tree),Missing);
});

test('V10 · thiếu CDP hoặc nhiều preflight dùng bounds, không thay kết quả DOM lỗi hoặc bỏ qua guard', async () => {
  const { a,actions } = mockAvd();
  const nodes = preflightTree();
  const probe = (list,read = assert.fail,tree = nodes) =>
    measurePreflightWidths(a,tree,host => readWidths(host,list,read));
  const unavailable = async () => { throw new Error('closed'); };
  const fallback = await probe(unavailable);
  assert.equal(fallback.method,'uiautomator-bounds');
  assert.equal(fallback.status,'NOT_TESTED');
  assert.match(fallback.reason,/scrollWidth/);
  assert.match(fallback.cdpReason,/CDP/);
  const missing = await probe(unavailable,assert.fail,[]);
  assert.equal(missing.status,'NOT_TESTED');
  const ambiguous = await probe(async () => [page('a'),page('b')],async () => fitting);
  assert.equal(ambiguous.method,'uiautomator-bounds');
  assert.equal(ambiguous.cdp.preflight,2);
  const found = await probe(async () => [page('a')],async () => ({ dialog:width, body:{ ...width,scrollWidth:321 } }));
  assert.equal(found.method,'cdp-dom');
  assert.equal(found.status,bug);
  const pidof = a.shell;
  let calls = 0;
  a.shell = (...args) => ++calls === 1 ? pidof(...args) : '424';
  await assert.rejects(probe(async () => [page('a')]),/PID QA đã đổi/);
  assert.equal(actions.filter(x => x === 'forward --remove tcp:31000').length,5);
  await assert.rejects(measurePreflightWidths({...a,usb:true},nodes),/allowlist NP05J/);
});

test('V10 · chỉ có about:blank thì đọc lại danh sách, không gửi biểu thức vào trang trống', async () => {
  const { a } = mockAvd();
  let attempt = 0;
  const result = await readWidths(a,async () => ++attempt === 1 ? [page('a','about:blank')] : [page('b')],
    async (_,id) => {
      assert.equal(id,'b');
      return fitting;
    });
  assert.equal(result.cdp.attempts,2);
  assert.equal(result.method,'cdp-dom');
});

test('V10 · bốn cấu hình × ba theme, không gắn nhãn điện thoại cho tablet, trả màn hình sau lượt', async () => {
  const {a,c} = mockAvd();
  const before = displayState(a.shell);
  const tablet = actualProfile(before);
  assert.equal(tablet.profile,'tabletP-fs100');
  assert.equal(actualProfile({...before,font:'1.25'}).profile,null);
  assert.equal(v10Report('device').profiles.length,1);
  const seen = [];
  assert.equal(await runV10(a,c,pause,async (_,ctx,row,x) => {
    seen.push([x.profile,row.theme]);
    row.status = 'PASS';
  }),false);
  assert.deepEqual(seen,['phoneS-fs100','phoneS-fs130','phoneL-fs100','phoneL-fs130'].flatMap(k => themes.map(t => [k,t])));
  assert.deepEqual(displayState(a.shell),before);
  assert.ok(c.result.v10.displayRestored && c.result.v10.profiles.every(p => p.themeRestored));
  assert.match(v10Summary(c.result.v10).join('\n'),/1080×2400 \/ 440 \/ 1.3/);
});

test('V10 · lỗi giữa lượt vẫn trả font, wm và Obsidian, các ô còn lại chưa đo', async () => {
  const {a,c,actions} = mockAvd();
  const before = displayState(a.shell);
  await assert.rejects(runV10(a,c,pause,async () => { throw new Error('lỗi PNG'); }),/lỗi PNG/);
  assert.deepEqual(displayState(a.shell),before);
  assert.equal(c.result.v10.displayRestored,true);
  assert.ok(actions.includes('^Thuần tối$'));
  const [first,next] = c.result.v10.profiles;
  assert.equal(first.cells[0].status,'HARNESS_ERROR');
  assert.equal(next.status,'NOT_TESTED');
  assert.equal(next.actual,null);
});

test('SYSBAR · finally trả Obsidian khi dừng giữa lượt và nâng lỗi khôi phục thành HARNESS_ERROR', async () => {
  const {a,c,actions} = mockAvd();
  const report = {};
  await assert.rejects(withObsidian(a,c,report,async () => { throw new Missing('dừng'); },pause),Missing);
  assert.equal(report.themeRestored,true);
  assert.ok(actions.includes('^Thuần tối$'));
  a.tap = () => { throw new Missing('mất nút'); };
  await assert.rejects(withObsidian(a,c,report,async () => {},pause),e => !(e instanceof Missing) && /Obsidian/.test(e.message));
  assert.equal(report.themeRestored,false);
  await assert.rejects(runSysbar({...a,name:pkg},c,pause),Missing);
});

test('NP05J · xem preflight qua SAF, không chạm xác nhận và dọn ZIP sau khi đọc', async () => {
  const node = (label,cls = 'Button') => ({label,cls,visible:true,clickable:true,b:label});
  const pages = [
    [node('Tổng quan học tập','TextView'),node('Cài đặt')],[node('Đồng bộ & Sao lưu')],[node('Sao lưu')],
    [node('Khôi phục từ tệp ZIP'),node('Khôi phục…')],null,[node('Xác nhận khôi phục')],
  ];
  const events = [];
  let i = 0;
  const a = { usb:true,name:qaPkg,run:{},verifyDevice() {},active:() => !!pages[i],dump:() => pages[i],
    withSafPicker:fn => fn(),dumpSaf:() => [node('ash_ui_audit_seed.zip','TextView')],
    tapXY(label) { events.push(label); i++; },
    adb(args) { events.push(args[0]); },
    shell(cmd) {
      if (cmd === 'sha256sum') return events.includes('push') ? seedHash : '';
      assert.equal(cmd,'rm');
      events.push('cleanup');
    } };
  await previewSeedDevice(a,{},() => events.push('read'),{ pause,hash:() => seedHash });
  assert.deepEqual(events.slice(-3),['ash_ui_audit_seed.zip','read','cleanup']);
  assert.ok(!events.includes('Xác nhận khôi phục'));
  assert.deepEqual(a.run,{});
});

test('SYSBAR · chạy trọn luồng giả lập, kiểm lần đổi đầu, đóng palette và ROM không xuất cờ', async () => {
  for (const scenario of ['explicit','omitted','hidden','missing-window','bad-pixels','late']) {
    const hidden = ['hidden','missing-window','bad-pixels'].includes(scenario);
    const {a,c} = mockAvd();
    const report = c.result.sysbar = sysbarReport();
    checkSysbarInstall(args => {
      assert.deepEqual(args,['shell','pm','list','packages','-u',qaPkg]);
      return hidden ? 'package:' + qaPkg : '';
    },{ results:[c.result] },'avd');
    report.initialObsidian = true;
    const shots = [];
    c.shot = key => { shots.push(key); return key + '.png'; };
    let mode = 'obsidian', screen = 'dashboard';
    const hints = { ivory:'Lựa chọn này có hiệu lực khi chuyển sang giao diện tối',
      hybrid:'Đề bài, lời giải và nội dung đọc dùng giấy ngà',obsidian:'Nền giấy ngà đã tắt' };
    const node = (label,extra) => ({ label,visible:true,clickable:true,cls:'Button',b:[0,50,30,80],...extra });
    const nodes = () => {
      const home = node('Tổng quan',{b:'home'});
      const pages = {
        dashboard:[node('Tổng quan học tập',{cls:'TextView'}),node('Cài đặt',{b:'settings'}),node('OSCE',{b:'osce'})],
        general:[node(hints[mode]),home],backup:[node('Sao lưu dữ liệu'),node('ash_ui_audit_seed.zip'),node('Khôi phục',{b:[2,100,50,110]}),home],
        preflight:[node('Kiểm tra & xác nhận khôi phục dữ liệu',{cls:'Dialog'}),node('Giữ dữ liệu hiện tại'),
          node('ash_ui_audit_seed.zip'),node(seedHash.slice(0,12))],
        studio:[node('Đóng phân tích')],palette:[node('Đóng bảng lệnh nhanh',{b:'home'})],
        setup:[node('Thiết lập phiên học'),node('Bắt đầu phiên Gia sư',{b:[1,50,80,70]})],
        question:[node('Câu 1/5'),node('A ab',{parent:'Các lựa chọn trả lời',b:'answer'})],
        explanation:[node('Mức nhớ FSRS-5 cho câu này'),home],
        shelf:[node('Mở sách Giáo trình QA synthetic'),home],
        reader:[node('Nội dung PDF: QA synthetic'),node(({ivory:'Gốc',hybrid:'Giấy ấm',obsidian:'Đêm OLED'})[mode]+' · 100%'),home],
        front:[node('Hiện đáp án'),home],back:[node('Chấm mức độ nhớ FSRS-5'),home],osce:[node('Lưu đồ OSCE'),home],
      };
      return pages[screen];
    };
    a.dump = nodes;
    a.reader = () => { screen = 'reader'; return nodes(); };
    a.library = () => { screen = 'shelf'; return nodes(); };
    a.tap = rx => {
      if (rx.test('Sáng')) mode = 'ivory';
      if (rx.test('Giấy ngà')) mode = 'hybrid';
      if (rx.test('Thuần tối')) mode = 'obsidian';
      for (const [name,to] of Object.entries({ 'Cài đặt':'general','Sao lưu':'backup','Giữ dữ liệu hiện tại':'backup',
        'Điểm yếu':'studio','Đóng phân tích':'dashboard','Tìm nhanh':'palette','Bàn học':'setup',
        'Kiểm tra':'explanation','Thẻ':'front','Hiện đáp án':'back' })) {
        if (rx.test(name)) screen = to;
      }
    };
    a.tapXY = b => {
      if (Array.isArray(b)) screen = b[0] === 2 ? 'preflight' : 'question';
      else if (b !== 'answer') screen = { home:'dashboard',settings:'general',osce:'osce' }[b];
    };
    const isLight = () => surfaceTone(mode,screen) === 'light';
    const images = [png(black),png(white)];
    a.png = () => images[Number(isLight() && scenario !== 'bad-pixels')];
    a.shell = (_,key) => {
      if (key === 'input_method') return 'mInputShown=false';
      if (scenario === 'explicit') return dump(isLight() ? 'apr=0x18' : 'apr=0');
      if (scenario === 'missing-window' && !isLight()) return dump('').replace('Window #1 ' + main,'Window #1 Window{xyz u0 other}');
      if (scenario === 'bad-pixels') return dump('').replace('type=navigationBars','type=other');
      return dump(isLight() && scenario !== 'hidden' && !(scenario === 'late' && screen === 'general') ? namedLight : '');
    };
    const fails = ['bad-pixels','late'].includes(scenario);
    if (hidden && !fails) await assert.rejects(runSysbar(a,c,pause),Missing);
    else assert.equal(await runSysbar(a,c,pause),fails);
    assert.equal(shots[0],'ivory-general');
    assert.equal(new Set(shots).size,45);
    assert.equal(report.firstSwitch,fails ? bug : hidden ? 'NOT_TESTED' : 'PASS');
    assert.equal(report.firstAfterInstall,hidden ? 'NOT_TESTED' : report.firstSwitch);
    if (!fails) assert.ok(report.cells.every(r => r.status === (hidden ? 'NOT_TESTED' : 'PASS') && r.bars.status.pixels === 'PASS'));
    if (scenario === 'omitted') {
      assert.equal(report.probe.obsidian.flags.flagSource,'apr-omitted-zero');
      assert.ok(report.cells.filter(r => r.surfaceTone === 'dark').every(r =>
        r.appearance.flagSource === 'apr-omitted-zero' && Object.values(r.bars).every(b => b.isLight === false && b.flagSource === 'apr-omitted-zero')));
    }
    if (scenario === 'bad-pixels') assert.match(sysbarSummary(report).join('\n'),/FAIL .*NOT_TESTED.*PRODUCT_BUG_REPRODUCED/);
    assert.equal(mode,'obsidian');
    assert.equal(report.themeRestored,true);
  }
});
