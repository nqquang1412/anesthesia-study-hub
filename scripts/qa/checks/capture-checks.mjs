// Transport mô phỏng hoàn toàn trong RAM. Không mở EXE, socket, tiến trình hay AVD.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { EventEmitter } from 'node:events';
import { checkRun, Missing, sha256, watchSignals } from '../shared/common.mjs';
import { digest, finish, here, newRun, plan, PNG } from '../shared/baseline-common.mjs';
import { captureCell as windows, readLayout, webViewVersion } from '../windows/capture-win.mjs';
import { bandHash, frequencies } from '../windows/probe-palette-win.mjs';
import { captureCell as android, withDemoMode } from '../android/capture-android.mjs';
import { maskExpression, projectMasks } from '../shared/masks.mjs';
import { qaPkg } from '../android/android-host.mjs';
import { CdpUnavailable } from '../android/android-preflight-dom.mjs';
import { fixtureDir as fixture } from './baseline-fixture.mjs';

function image(width, height) {
  const png = new PNG({ width, height });
  png.data.fill(255);
  return PNG.sync.write(png);
}

function domFixture() {
  const text = [], selectors = new Map();
  const element = (selector, value, rect, parentElement = null, style = {}) => {
    const el = {
      parentElement, textContent: value,
      getClientRects: () => rect ? [rect] : [],
      getBoundingClientRect: () => rect,
      closest: () => null,
      style: { display: 'block', visibility: 'visible', overflowX: 'visible', overflowY: 'visible', ...style },
    };
    if (selector) selectors.set(selector, [...selectors.get(selector) ?? [], el]);
    if (value) text.push({ data: value, parentElement: el });
    return el;
  };
  const document = {
    body: {}, documentElement: { dataset: { theme: 'light' } }, visibilityState: 'visible',
    querySelectorAll: selector => selectors.get(selector) ?? [],
    createTreeWalker() {
      const nodes = text.values();
      return { nextNode: () => nodes.next().value };
    },
  };
  return { element, env: { document, NodeFilter: { SHOW_TEXT: 4 }, getComputedStyle: el => el.style,
    innerWidth: 1280, innerHeight: 820, devicePixelRatio: 1 } };
}

function webView(bytes, dpr = 1) {
  const calls = [];
  const { env, element } = domFixture();
  element('.today-date', 'CN 20/12 DOM_PRIVATE', { left: 10.1, top: 2, right: 22, bottom: 15.5 });
  Object.assign(env.document, {
    fonts: { get ready() { calls.push('fonts'); return Promise.resolve(); }, status: 'loaded' },
    getAnimations: () => [],
  });
  Object.assign(env, {
    devicePixelRatio: dpr, performance: { now: () => calls.length * 16 },
    matchMedia: query => ({ matches: query === '(prefers-reduced-motion: reduce)' }),
    requestAnimationFrame(callback) { calls.push('frame'); callback(); },
  });
  return { calls, env, async send(name, params) {
    calls.push(name);
    if (name === 'Emulation.setDeviceMetricsOverride') {
      assert.deepEqual(params, { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
    } else if (name === 'Emulation.setEmulatedMedia') {
      assert.deepEqual(params.features, [{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    } else if (name === 'Runtime.evaluate') {
      return { result: { value: await runInNewContext(params.expression, env) } };
    } else if (name === 'Page.captureScreenshot') {
      assert.equal(params.format, 'png');
      return { data: bytes.toString('base64') };
    } else assert.fail(name);
  } };
}

test('harnessSha256 bao gồm module chụp trực tiếp, gián tiếp và script PowerShell', () => {
  for (const [platform, files] of [
    ['avd', ['android/capture-android.mjs','android/android-home.mjs','android/android-ime.mjs','android/android-v5.mjs',
      'android/android-device.mjs','shared/axe-common.mjs','android/android-preflight-dom.mjs','android/emulator-pid.ps1']],
    ['win', ['windows/capture-win.mjs','windows/windows.mjs','windows/qa-exe.mjs','windows/probe.ps1','windows/text-scale.ps1','windows/cdp-policy.ps1']],
  ]) {
    const { harnessSha256 } = newRun(platform, []);
    for (const file of [...files, 'shared/common.mjs','shared/masks.mjs','shared/baseline-common.mjs','shared/cdp.mjs','package-lock.json']) {
      assert.equal(harnessSha256[file], sha256(path.join(here, file)), file);
    }
  }
});

test('Windows mô phỏng · DPR float32, media, fonts, hai frame rồi ổn định, kích thước, SHA-256 và manifest thiếu ô', async t => {
  const out = fixture(t), bytes = image(1280,820), cdp = webView(bytes, 1.0000000149);
  const run = newRun('win', plan('win')), cell = run.cells[0];
  assert.equal(await windows(cdp, cell, out), cell.file);
  assert.deepEqual(cdp.calls, ['Emulation.setDeviceMetricsOverride','Emulation.setEmulatedMedia',
    'Runtime.evaluate','fonts','frame','frame','frame','frame','frame','Runtime.evaluate','Page.captureScreenshot']);
  assert.equal(cell.sha256, digest(bytes));
  assert.equal(finish(out, run), 3);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json')));
  assert.equal(manifest.captured, 1);
  assert.equal(manifest.cells[0].scrollUnstable, false);
  assert.deepEqual(manifest.cells[0].masks, [{ kind: 'today', x: 10, y: 2, width: 12, height: 14 }]);
  assert.equal(manifest.cells[0].maskGeometry.dpr, 1);
  assert.ok(!JSON.stringify(manifest).includes('DOM_PRIVATE'));
  assert.equal(manifest.cells.filter(c => c.status === 'NOT_TESTED' && c.reason).length, 35);
});

test('Windows · chờ đủ bốn mẫu trùng liên tiếp sau cả lần cuộn và lần dịch focus cuối', async t => {
  const cdp = webView(image(1280, 820));
  let samples = 0;
  const doc = cdp.env.document;
  const select = doc.querySelectorAll;
  doc.querySelectorAll = selector => selector === '*'
    ? [{ scrollTop: ++samples >= 3 ? 10 : 5, scrollLeft: 0 }] : select(selector);
  doc.activeElement = { getBoundingClientRect: () => ({ x: samples >= 5 ? 2 : 1, y: 0, width: 10, height: 10 }) };
  const cell = plan('win')[0];
  assert.equal(await windows(cdp, cell, fixture(t)), cell.file);
  assert.equal(samples, 8);
  assert.equal(cell.scrollUnstable, false);
});

function paletteFixture() {
  const cdp = webView(image(1280, 820));
  let samples = 0;
  const box = y => ({ scrollTop: 0, scrollHeight: 60, textContent: 'DOM_PRIVATE',
    getBoundingClientRect: () => ({ x: 10, y, width: 20, height: 48 }) });
  const toolbar = { ...box(203), clientHeight: 60, clientWidth: 100, scrollWidth: 100, scrollLeft: 0,
    style: { overflow: 'auto' } };
  const dialog = {
    querySelector(selector) {
      if (selector === '.cmd-meta [aria-busy="false"]') return ++samples > 4 ? {} : null;
      if (selector === '.cb-toolbar') return toolbar;
      if (selector === '#cmd-results') return box(400);
      if (selector === '#cb-results') return { ...box(260), scrollTop: samples < 9 ? 0 : 2 };
    },
    querySelectorAll(selector) {
      if (selector === '.cb-controls button') return [box(207.5), box(samples < 7 ? 208.5 : 207.5)];
      if (selector === '[role="option"]') return [box(samples < 11 ? 409 : 408)];
      return [];
    },
  };
  const doc = cdp.env.document;
  let caretHidden = false;
  const input = {
    style: {
      setProperty(prop, value, priority) {
        assert.equal(prop, 'caret-color');
        assert.equal(value, 'transparent');
        assert.equal(priority, 'important');
        caretHidden = true;
      },
      removeProperty(prop) {
        assert.equal(prop, 'caret-color');
        caretHidden = false;
      },
      get caretColor() {
        return caretHidden ? 'rgba(0, 0, 0, 0)' : 'auto';
      },
    },
  };
  doc.querySelector = selector => selector === 'dialog[open][data-palette]' ? dialog :
    selector === 'dialog[open][data-palette] #cmdSearchInput' || selector === '#cmdSearchInput' ? input : null;
  doc.createElement = () => { throw new Error('CSP blocks inline style'); };
  return { cdp, dialog, input, toolbar, samples: () => samples, cell: plan('win').find(c => c.screen === 'palette') };
}

test('Windows · Palette chờ hết busy và bốn mẫu ổn định của chip, hai danh sách và hàng kết quả', async t => {
  const { cdp, cell, input, samples } = paletteFixture();
  assert.equal(await windows(cdp, cell, fixture(t)), cell.file);
  assert.equal(samples(), 18); // 14 mẫu để ổn định, bốn mẫu giữa hai PNG.
  assert.equal(cell.captureAttempts, 2);
  assert.deepEqual(cell.captureDiffPixels, [0]);
  assert.equal(cell.caret, 'caret-color: transparent');
  assert.equal(input.style.caretColor, 'auto');
  assert.equal(cell.repaintCss, undefined);
  assert.deepEqual(cdp.calls.slice(cdp.calls.indexOf('Page.captureScreenshot')), ['Page.captureScreenshot',
    'Runtime.evaluate','fonts','frame','frame','frame','frame','frame','Page.captureScreenshot','Runtime.evaluate']);
  assert.equal(cell.scrollUnstable, false);
  assert.equal(cell.paletteLayout.chips[1].y, 207.5);
  assert.equal(cell.paletteLayout.books.scrollTop, 2);
  assert.equal(cell.paletteLayout.options[0].y, 408);
  assert.ok(!JSON.stringify(cell).includes('DOM_PRIVATE'));
  assert.ok(!cdp.calls.includes('Emulation.setDeviceMetricsOverride'));
});

test('Windows · từ chối toolbar có nội dung tràn hoặc đã cuộn theo một trong hai trục', async t => {
  for (const issue of ['scrollHeight', 'scrollWidth', 'scrollTop', 'scrollLeft']) {
    const { cdp, toolbar, cell } = paletteFixture();
    toolbar[issue]++;
    assert.equal(await windows(cdp, cell, fixture(t)), null, issue);
    assert.equal(cell.status, 'NOT_TESTED');
    assert.equal(toolbar.style.overflow, 'auto');
    assert.ok(!cdp.calls.includes('Page.captureScreenshot'));
    assert.ok(!JSON.stringify(cell).includes('DOM_PRIVATE'));
  }
});

test('Windows · Palette nhận thay đổi dưới ΔE 2 ngoài mask và khác màu trong mask', async t => {
  const { cdp, cell } = paletteFixture(), out = fixture(t);
  const send = cdp.send;
  let n = 0;
  cdp.send = async (method, params) => {
    const result = await send(method, params);
    if (method !== 'Page.captureScreenshot' || ++n === 1) return result;
    const img = PNG.sync.read(Buffer.from(result.data, 'base64'));
    img.data[0]--;
    img.data.fill(0, (1280 * 2 + 10) * 4, (1280 * 2 + 10) * 4 + 3);
    return { data: PNG.sync.write(img).toString('base64') };
  };
  assert.equal(await windows(cdp, cell, out), cell.file);
  assert.equal(cell.captureAttempts, 2);
  assert.deepEqual(cell.captureDiffPixels, [0]);
  assert.deepEqual(fs.readdirSync(out), [cell.file]);
});

test('Windows · Palette cần 0 pixel lệch kề nhau, dừng ở lần thứ năm và lưu PNG nếu trượt', async t => {
  const a = image(1280,820);
  const png = PNG.sync.read(a);
  png.data[0] = 0;
  const b = PNG.sync.write(png);
  for (const [shots, pass] of [[[a,b,a,b,b],true], [[a,b,a,b,a],false]]) {
    const { cdp, cell, input } = paletteFixture(), out = fixture(t);
    const send = cdp.send;
    cdp.send = async (method, params) => {
      if (method !== 'Page.captureScreenshot') return send(method, params);
      assert.deepEqual(params, { format: 'png', fromSurface: true, captureBeyondViewport: false });
      return { data: shots[cell.captureAttempts].toString('base64') };
    };
    assert.equal(await windows(cdp, cell, out), pass ? cell.file : null);
    assert.equal(cell.captureAttempts, 5);
    assert.deepEqual(cell.captureDiffPixels, [1,1,1,pass ? 0 : 1]);
    assert.equal(cell.status, pass ? 'PASS' : 'NOT_TESTED');
    assert.equal(fs.existsSync(path.join(out, cell.file)), pass);
    assert.equal(input.style.caretColor, 'auto');
    if (pass) {
      assert.equal(cell.sha256, digest(b));
      assert.ok(!fs.existsSync(path.join(out, 'attempts')));
    } else {
      assert.equal(cell.attemptFiles.length, 5);
      for (const [i, { file, sha256 }] of cell.attemptFiles.entries()) {
        assert.equal(file, 'attempts/' + cell.file.replace('.png', '-' + (i + 1) + '.png'));
        assert.equal(sha256, digest(shots[i]));
        assert.equal(digest(fs.readFileSync(path.join(out, file))), sha256);
      }
    }
  }
});

test('Windows · Palette bỏ ảnh nếu hình học đổi sau lần chụp đầu', async t => {
  const { cdp, toolbar, cell } = paletteFixture(), out = fixture(t);
  const rect = toolbar.getBoundingClientRect;
  toolbar.getBoundingClientRect = () => cdp.calls.includes('Page.captureScreenshot')
    ? { ...rect(), y: 204 } : rect();
  assert.equal(await windows(cdp, cell, out), null);
  assert.equal(cell.captureAttempts, 1);
  assert.equal(cell.status, 'NOT_TESTED');
  assert.deepEqual(fs.readdirSync(out), ['attempts']);
  assert.equal(cell.attemptFiles.length, 1);
});

test('Windows · Palette kiểm lại animation, media, viewport và DPR trước khi chụp tiếp', async t => {
  for (const change of [
    env => { env.document.getAnimations = () => [{ playState: 'running' }]; },
    env => { env.matchMedia = () => ({ matches: false }); },
    env => { env.innerWidth--; }, env => { env.innerHeight++; }, env => { env.devicePixelRatio = 1.25; },
  ]) {
    const { cdp, cell } = paletteFixture(), out = fixture(t);
    const send = cdp.send;
    cdp.send = async (method, params) => {
      const response = await send(method, params);
      if (method === 'Page.captureScreenshot') change(cdp.env);
      return response;
    };
    assert.equal(await windows(cdp, cell, out), null);
    assert.equal(cell.captureAttempts, 1);
    assert.equal(cell.attemptFiles.length, 1);
    assert.equal(cell.status, 'NOT_TESTED');
  }
});

test('Windows · Palette thiếu chip hoặc còn bận hết thời gian thì không chụp', async t => {
  for (const busy of [false, true]) {
    const { cdp, cell, dialog } = paletteFixture();
    if (busy) dialog.querySelector = () => null;
    else dialog.querySelectorAll = () => [];
    assert.equal(await windows(cdp, cell, fixture(t)), null);
    assert.equal(cell.status, 'NOT_TESTED');
    assert.ok(!cdp.calls.includes('Page.captureScreenshot'));
  }
});

test('Windows · Palette không dùng ảnh khi CSS caret bị chặn hoặc không gỡ được', async t => {
  for (const cleanup of [false, true]) {
    const { cdp, cell, input } = paletteFixture(), out = fixture(t);
    if (cleanup) input.style.removeProperty = () => { throw new Error('DOM_PRIVATE'); };
    else cdp.env.getComputedStyle = () => ({ caretColor: 'auto' });
    assert.equal(await windows(cdp, cell, out), null);
    assert.match(cell.reason, /caret/);
    assert.equal(cell.status, 'NOT_TESTED');
    assert.equal(cell.attemptFiles?.length ?? 0, cleanup ? 2 : 0);
    assert.ok(!JSON.stringify(cell).includes('DOM_PRIVATE'));
  }
});

test('Windows · lỗi kép CDP giữ nguyên lỗi chụp và ghi riêng lỗi gỡ caret', async t => {
  const { cdp, cell, input } = paletteFixture(), out = fixture(t);
  const send = cdp.send;
  cdp.send = async (method, params) => {
    if (method === 'Page.captureScreenshot') throw new Missing('timeout');
    return send(method, params);
  };
  input.style.removeProperty = () => { throw new Error('DOM_PRIVATE'); };
  assert.equal(await windows(cdp, cell, out), null);
  assert.equal(cell.status, 'NOT_TESTED');
  assert.match(cell.reason, /ảnh hoặc hình học Palette.*hết thời gian chờ/);
  assert.match(cell.cleanupError, /gỡ được CSS caret/);
  assert.ok(!JSON.stringify(cell).includes('DOM_PRIVATE'));
  assert.ok(!fs.existsSync(path.join(out, cell.file)));
});

test('Windows · đối chứng Palette đo layout gốc, không chèn CSS hay chụp lại', async () => {
  const { cdp, samples } = paletteFixture();
  const state = await readLayout(cdp, 'ivory', 'palette');
  assert.equal(samples(), 14);
  assert.equal(state.repaint, undefined);
  assert.equal(state.paletteLayout.toolbar.clientHeight, 60);
  assert.ok(!cdp.calls.includes('Page.captureScreenshot'));
});

test('Windows · tần suất tách từng theme và giai đoạn, phân biệt toàn PNG với dải toolbar lẻ', () => {
  const png = new PNG({ width: 2, height: 6 });
  png.data.fill(255);
  const toolbar = { y: 2.4, height: 1.8 };
  const cell = (theme, phase) => {
    const bytes = PNG.sync.write(png);
    return { theme, phase, sha256: digest(bytes), bandSha256: bandHash(bytes, toolbar) };
  };
  const first = cell('ivory', 'before');
  png.data[0]--; // Ngoài toolbar.
  const other = cell('ivory', 'before');
  png.data[2 * 2 * 4]--; // Mép trên.
  const top = cell('ivory', 'before');
  png.data[4 * 2 * 4]--; // Mép dưới.
  const bottom = cell('ivory', 'before');
  const f = frequencies([first, other, top, bottom, cell('ivory','fixed'), cell('hybrid','before')]);
  assert.deepEqual(Object.values(f.ivory.before.png), [1,1,1,1]);
  assert.deepEqual(Object.values(f.ivory.before.band), [2,1,1]);
  assert.deepEqual(Object.values(f.ivory.fixed.png), [1]);
  assert.deepEqual(Object.values(f.hybrid.before.png), [1]);
});

test('Windows · cuộn liên tục chỉ chờ tối đa 1.500 ms', async t => {
  const cdp = webView(image(1280, 820));
  let ticks = 0;
  cdp.env.performance.now = () => ticks++ * 100;
  cdp.env.document.activeElement = { getBoundingClientRect: () => ({ x: ticks, y: 0, width: 5, height: 5 }) };
  const out = fixture(t), run = newRun('win', plan('win')), cell = run.cells[0];
  assert.equal(await windows(cdp, cell, out), cell.file);
  assert.equal(ticks, 16);
  assert.equal(finish(out, run), 3);
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json')));
  assert.equal(manifest.cells[0].scrollUnstable, true);
  assert.equal(manifest.cells[0].status, 'PASS');
});

test('Windows · FileVersionInfo đọc ProductVersion của đúng WebView2 con giữ cổng loopback', () => {
  const version = webViewVersion(9333, 712, (exe, args) => {
    assert.equal(exe, 'powershell.exe');
    const script = args.at(-1);
    assert.ok(script.includes('-LocalPort 9333') && script.includes('127.0.0.1'));
    assert.ok(script.includes('msedgewebview2.exe') && script.includes('ParentProcessId -ne 712'));
    assert.ok(script.includes('[Diagnostics.FileVersionInfo]::GetVersionInfo($web.ExecutablePath).ProductVersion'));
    return '159.0.4402.72';
  });
  assert.equal(version, '159.0.4402.72');
  assert.throws(() => webViewVersion(9333, 712, () => ''));
});

test('Windows mô phỏng · từ chối DPR 1,25, sai cỡ và không xuất lỗi DOM', async t => {
  const out = fixture(t), cells = plan('win'), bytes = image(10, 10);
  const wrongDpr = webView(bytes, 1.25);
  assert.equal(await windows(wrongDpr, cells[0], out), null);
  assert.equal(wrongDpr.calls.includes('Page.captureScreenshot'), false);
  assert.equal(await windows(webView(bytes), cells[1], out), null);
  assert.equal(await windows({ send() { throw new Error('DOM_PRIVATE'); } }, cells[2], out), null);
  assert.ok(cells.slice(0,3).every(c => c.status === 'NOT_TESTED' && c.reason));
  assert.ok(!JSON.stringify(cells).includes('DOM_PRIVATE'));
  assert.deepEqual(fs.readdirSync(out), []);
});

function fakeAvd(bytes, failPull = false) {
  const actions = [];
  let remote;
  const a = {
    run: {}, actions, name: qaPkg, info: { api: 35, appId: qaPkg, width: 1080, height: 2400 }, ownsPort: () => true,
    async dump() { return [{ cls: 'WebView', visible: true, b: [0,0,1080,2400], label: 'AX_PRIVATE' }]; },
    assertForeground() { actions.push('foreground'); },
    shell(cmd, arg, file) {
      if (cmd === 'pidof' && arg === qaPkg) return '1234';
      if (cmd === 'screencap') {
        assert.equal(arg, '-p');
        assert.match(file, /^\/data\/local\/tmp\/ash_0d_[a-f0-9-]+\.png$/);
        remote = file;
      } else if (cmd === 'rm') {
        assert.equal(arg, '-f');
        assert.equal(file, remote);
      } else assert.fail(cmd);
      actions.push(cmd);
    },
    adb(args) {
      if (args.join(' ') === 'emu avd name') return 'ash_audit_v030';
      if (args.join(' ') === 'shell getprop ro.build.version.sdk') return '35';
      if (args.join(' ') === 'forward tcp:0 localabstract:webview_devtools_remote_1234') {
        actions.push('forward');
        return '43001';
      }
      if (args.join(' ') === 'forward --remove tcp:43001') return actions.push('remove');
      if (args[0] === 'pull') {
        assert.equal(args[1], remote);
        actions.push('pull');
        fs.writeFileSync(args[2], bytes, { flag: 'wx' });
        if (failPull) throw new Error('pull-failed');
        return '';
      }
      assert.fail('Lệnh ngoài dự kiến');
    },
  };
  return a;
}

const list = async () => [{ type: 'page', url: 'http://tauri.localhost/', id: '1' }];
const viewport = { width: 393, height: 873, dpr: 2.75, visualX: 0, visualY: 0, scale: 1, rects: [] };
const read = async (port, id, params) => params.expression.includes(maskExpression) ? viewport : true;

test('AVD mô phỏng · chụp, pull, dọn đúng tệp và forward, lưu PNG 1080×2400', async t => {
  const out = fixture(t), bytes = image(1080,2400), a = fakeAvd(bytes);
  const cell = plan('avd')[0];
  await android(a, cell, out, list, read);
  assert.equal(cell.status, 'PASS');
  assert.equal(cell.sha256, digest(bytes));
  assert.equal(cell.maskGeometry.frame.source, 'AX WebView');
  assert.deepEqual(cell.masks, []);
  assert.ok(!JSON.stringify(cell).includes('AX_PRIVATE'));
  assert.deepEqual(a.actions.filter(x => x !== 'foreground'), ['forward','screencap','pull','rm','remove']);
  assert.deepEqual(fs.readdirSync(out), [cell.file]);
});

test('AVD mô phỏng · lỗi pull hoặc cỡ sai vẫn dọn tại hai đầu', async t => {
  const out = fixture(t);
  for (const fail of [true, false]) {
    const a = fakeAvd(image(4,4), fail);
    await assert.rejects(android(a, plan('avd')[0], out, list, read), fail ? /pull-failed/ : /1080×2400/);
    assert.deepEqual(a.actions.filter(x => x !== 'foreground').slice(-2), ['rm','remove']);
    assert.deepEqual(fs.readdirSync(out), []);
  }
});

test('AVD mô phỏng · dừng trước lệnh đầu tiên khi sai đích, dừng trước ảnh nếu PID đổi', async t => {
  const out = fixture(t);
  for (const changed of [{ usb: true }, { ownsPort: () => false }, { name: 'other' }]) {
    const a = Object.assign(fakeAvd(), changed);
    await assert.rejects(android(a, plan('avd')[0], out, list, read), /avd-guard/);
    assert.deepEqual(a.actions, []);
  }
  const a = fakeAvd();
  let pid = 1233;
  a.shell = () => String(++pid);
  await assert.rejects(android(a, plan('avd')[0], out, list, read), /PID QA đã đổi/);
  assert.ok(!a.actions.includes('screencap'));
  assert.ok(a.actions.includes('remove'));
});

test('AVD · từ chối hai trang cùng khớp, gỡ forward và không chụp', async t => {
  const a = fakeAvd();
  const pages = async () => ['1','2'].map(id => ({ type: 'webview', url: 'https://tauri.localhost/', id }));
  await assert.rejects(android(a, plan('avd')[0], fixture(t), pages, read), /đúng một trang Tauri/);
  assert.deepEqual(a.actions.filter(x => x !== 'foreground'), ['forward','remove']);
});

test('AVD · mất phản hồi khi đo mask chỉ thiếu ô đó, lỗi PID lúc dọn vẫn phải dừng', async t => {
  for (const changePid of [false, true]) {
    const a = fakeAvd(), out = fixture(t);
    const fail = async (port, id, params) => {
      if (!params.expression.includes(maskExpression)) return true;
      if (changePid) a.shell = () => '5678';
      throw new Missing('DOM_PRIVATE');
    };
    await assert.rejects(android(a, plan('avd')[0], out, list, fail), error => {
      if (changePid) return !(error instanceof CdpUnavailable) && /PID QA đã đổi/.test(error.message);
      return error instanceof CdpUnavailable && error.message === 'Không đọc được vùng che DOM qua CDP';
    });
    assert.deepEqual(a.actions.filter(x => x !== 'foreground'), ['forward','remove']);
    assert.deepEqual(fs.readdirSync(out), []);
  }
});

test('AVD · không lấy khung của trang trống hoặc trang ẩn trong cùng PID', async t => {
  const a = fakeAvd(image(1080,2400)), cell = plan('avd')[0];
  const target = { type: 'page', url: 'http://tauri.localhost/', id: 'hidden' };
  const pages = async () => [{ type: 'page', url: 'about:blank', id: 'blank' }, target, {
    ...target, id: 'hit', description: JSON.stringify({ screenX: 0, screenY: 0, width: 1080, height: 2400 }),
  }];
  await android(a, cell, fixture(t), pages, async (port, id, params) => {
    assert.notEqual(id, 'blank');
    return id === 'hit' ? read(port, id, params) : false;
  });
  assert.equal(cell.maskGeometry.frame.source, 'CDP target');
  assert.equal(cell.cdp.candidates, 2);
});

test('DOM · selector ưu tiên, nhận ngày giờ và khoảng tương đối, không lấy văn bản hay bộ đếm', () => {
  const { env, element } = domFixture();
  const box = { left: 40, top: 10, right: 115, bottom: 35 };
  const row = element('#settings-sync-backup .settings-row:has([data-testid^="backup-kind-ash_backup_auto_"])',
    '', box);
  element(null, 'ash_backup_auto_PRIVATE', box, row);
  element(null, 'Hôm nay, 23:40', box, row);
  element('[data-testid="fsrs-saved-status"]', 'Ôn lại sau 46 ngày — Thứ Năm, 04/02/2027', box);
  element('[role="group"][aria-label="Chấm mức độ nhớ FSRS-5"]', 'PRIVATE', box);
  element('.resumable-card .panel-sub', '1/10 câu · Cập nhật 23:40', box);
  const title = '.resumable-card p[title], [aria-label="Các phiên học gần đây"] article .truncate';
  element(title, 'Phiên PRIVATE', box);
  element(title, 'Phiên 21/12/2026', box);
  const clipped = element(null, '', { ...box, bottom: 21 }, null, { overflowY: 'auto' });
  const block = element(null, '', box, clipped);
  element(null, '12 phút trước', { ...box, right: 66 }, block, { display: 'inline' });
  for (const value of ['12/5','1/2/2027','01:23','T2 1','CN','Thứ Bảy','ash_backup_auto_PRIVATE',
    'Câu 1/10','3/7 bản','1/10 câu','PRIVATE']) element(null, value, box);
  element(null, '0:12', null);
  element(null, '04:15', { ...box, top: 900, bottom: 930 });
  const result = JSON.parse(JSON.stringify(runInNewContext(maskExpression, env)));
  assert.deepEqual(result.rects.map(r => r.kind), ['autoBackup','fsrsStatus','fsrsCards','sessionUpdated',
    'sessionTitle','relative','date','date','time','weekday','weekday','weekday','backupName']);
  assert.deepEqual(result.rects.find(r => r.kind === 'relative'), { kind: 'relative', ...box, bottom: 21 });
  assert.ok(!JSON.stringify(result).includes('PRIVATE'));
});

test('DOM · dải FSRS trọn hàng tính từ mép footer, không che nút điều hướng', () => {
  const { env, element } = domFixture();
  const bar = element(null, '', { left: 0, top: 40, right: 300, bottom: 200 });
  const parent = element(null, '', { left: 8, top: 49, right: 292, bottom: 115 }, bar);
  parent.nextElementSibling = element(null, '', { left: 80, top: 121, right: 220, bottom: 180 }, bar);
  const dock = element('.fsrs-row--dock[role="group"]', '', { left: 8, top: 49, right: 292, bottom: 97 }, parent);
  dock.closest = () => bar;
  const { rects } = runInNewContext(maskExpression, env);
  assert.deepEqual({ ...rects[0] }, { kind: 'fsrsDock', left: 0, top: 40, right: 300, bottom: 97 });
});

test('AVD · đo DOM ngay trước ảnh, đổi DPR và offset từ đúng trang CDP, IME ngoài WebView', async t => {
  const out = fixture(t), a = fakeAvd(image(1080,2400));
  const cell = plan('avd').find(c => c.screen === 'palette');
  const { env, element } = domFixture();
  Object.assign(env, { location: { origin: 'http://tauri.localhost' }, innerWidth: 390, innerHeight: 840,
    devicePixelRatio: 2.75, visualViewport: { offsetLeft: 0, offsetTop: 1, scale: 1 } });
  element('dialog[open] #cmdSearchInput', '', { left: 2, top: 10, right: 380, bottom: 60 });
  element(null, 'PRIVATE 21/12/2026', { left: 1.5, top: 2.5, right: 20, bottom: 15 });
  const targets = async () => [{ ...(await list())[0], description: JSON.stringify({
    screenX: 4, screenY: 66, width: 1072, height: 2310, title: 'PRIVATE',
  }) }];
  const evaluate = async (port, id, params) => {
    assert.equal(id, '1');
    if (params.expression.includes(maskExpression)) a.actions.push('DOM');
    return runInNewContext(params.expression, env);
  };
  const original = a.shell;
  a.shell = (...args) => {
    if (args[0] !== 'dumpsys') return original(...args);
    a.actions.push(args[1]);
    return args[1] === 'input_method' ? 'mInputShown=true' : 'mType=ime mVisible=true mFrame=[0,1600][1080,2400]';
  };
  await android(a, cell, out, targets, evaluate);
  assert.equal(cell.maskGeometry.frame.source, 'CDP target');
  assert.deepEqual(cell.masks, [
    { kind: 'date', x: 8, y: 70, width: 51, height: 35 },
    { kind: 'ime', x: 0, y: 1600, width: 1080, height: 800 },
  ]);
  assert.deepEqual(a.actions.filter(x => x !== 'foreground'),
    ['forward','input_method','window','DOM','screencap','pull','rm','remove']);
  assert.equal(cell.ime.status, 'MEASURED');
  assert.ok(!JSON.stringify(cell).includes('PRIVATE'));
});

test('AVD · IME không rõ để NOT_MEASURED, không đoán bằng chiều cao WebView', async t => {
  const out = fixture(t), a = fakeAvd(image(1080,2400));
  const cell = plan('avd').find(c => c.screen === 'palette');
  const original = a.shell;
  a.shell = (...args) => args[0] === 'dumpsys' ? 'PRIVATE' : original(...args);
  await android(a, cell, out, list, read);
  assert.equal(cell.ime.status, 'NOT_MEASURED');
  assert.deepEqual(cell.masks, []);
  assert.equal(cell.status, 'PASS');
});

test('AVD · khung CDP sai cỡ phải kiểm AX và đo DOM lại trước ảnh', async t => {
  const a = fakeAvd(image(1080,2400)), cell = plan('avd')[0];
  const targets = async () => [{ ...(await list())[0], description: JSON.stringify({
    screenX: 0, screenY: 0, width: 393, height: 873,
  }) }];
  let samples = 0;
  const measure = async (port, id, params) => {
    if (!params.expression.includes(maskExpression)) return read(port, id, params);
    const left = ++samples * 4;
    return { ...viewport, rects: [{ kind: 'today', left, top: 0, right: 12, bottom: 4 }] };
  };
  await android(a, cell, fixture(t), targets, measure);
  assert.equal(samples, 2);
  assert.equal(cell.maskGeometry.frame.source, 'AX WebView');
  assert.deepEqual(cell.masks, [{ kind: 'today', x: 22, y: 0, width: 11, height: 11 }]);
});

test('AVD · không suy đoán offset khi thiếu AX hoặc sai kích thước, vẫn gỡ forward', async t => {
  for (const nodes of [[], [{ cls: 'WebView', visible: true, b: [0,100,1080,2400] }]]) {
    const a = fakeAvd();
    a.dump = async () => nodes;
    await assert.rejects(android(a, plan('avd')[0], fixture(t), list, read), /khung WebView/);
    assert.ok(!a.actions.includes('screencap') && a.actions.includes('remove'));
  }
  const frame = { x: 0, y: 0, width: 1080, height: 2400 };
  const rect = { kind: 'time', left: -5, top: 870, right: 500, bottom: 900, private: 'PRIVATE' };
  assert.deepEqual(projectMasks({ ...viewport, rects: [rect] }, frame, 2.75).masks,
    [{ kind: 'time', x: 0, y: 2392, width: 1080, height: 8 }]);
  assert.throws(() => projectMasks({ ...viewport, rects: [{ ...rect, kind: 'PRIVATE' }] }, frame, 2.75), /mask-rect/);
});

function demoAvd(initial, broken) {
  const a = fakeAvd();
  let setting = initial;
  a.shell = (...args) => {
    a.actions.push(args.join(' '));
    if (args[0] === 'settings') {
      assert.deepEqual(args.slice(2,4), ['global','sysui_demo_allowed']);
      if (args[1] === 'put') setting = args[4];
      else if (args[1] === 'delete') setting = 'null';
      else assert.equal(args[1], 'get');
      return setting;
    }
    assert.deepEqual(args.slice(0,6), ['am','broadcast','-a','com.android.systemui.demo','-e','command']);
    if (args[6] === broken) throw new Error('demo failure');
    return 'Broadcast completed: result=0';
  };
  return a;
}

test('SystemUI · chỉ AVD đã xác minh, đủ broadcast, trả khóa null/0/1 ngay cả khi Matrix lỗi', async () => {
  for (const initial of ['null','0','1']) {
    const a = demoAvd(initial);
    await assert.rejects(withDemoMode(a, async () => {
      assert.ok(a.run.systemUiDemo.configured);
      throw new Error('Matrix');
    }), /Matrix/);
    const demo = a.run.systemUiDemo;
    assert.deepEqual(demo.commands.map(c => c.command), ['enter','clock','battery','network','notifications','exit']);
    assert.equal(demo.commands[1].extras.join(' '), '-e hhmm 1200');
    assert.equal(demo.commands[2].extras.join(' '), '-e level 100 -e plugged false');
    assert.equal(demo.commands[3].extras.join(' '), '-e wifi show -e level 4 -e mobile show -e level 4 -e datatype none');
    assert.equal(demo.commands[4].extras.join(' '), '-e visible false');
    assert.equal(demo.after, initial);
    assert.ok(demo.exited && demo.restored);
    assert.equal(a.actions.at(-2), initial === 'null' ? 'settings delete global sysui_demo_allowed'
      : 'settings put global sysui_demo_allowed ' + initial);
  }
  for (const overrides of [{ usb: true }, { ownsPort: () => false }, { name: 'other' }]) {
    const a = Object.assign(demoAvd('0'), overrides);
    await assert.rejects(withDemoMode(a, () => assert.fail()), /avd-guard/);
    assert.deepEqual(a.actions, []);
  }
});

test('SystemUI · lỗi lúc bật vẫn exit, lỗi exit vẫn trả khóa và đánh dấu lỗi dọn', async () => {
  const setup = demoAvd('0', 'clock');
  await assert.rejects(withDemoMode(setup, () => assert.fail()), /demo failure/);
  assert.ok(setup.run.systemUiDemo.exited && setup.run.systemUiDemo.restored);
  assert.equal(setup.run.systemUiDemo.configured, false);
  const cleanup = demoAvd('null', 'exit');
  await withDemoMode(cleanup, () => {});
  assert.equal(cleanup.run.systemUiDemo.exited, false);
  assert.equal(cleanup.run.systemUiDemo.restored, true);
  assert.match(cleanup.run.cleanupError, /sysui_demo_allowed/);
});

test('SystemUI · nhận SIGINT giữa Matrix vẫn cho phép exit và đọc lại cài đặt', async () => {
  const a = demoAvd('0');
  await withDemoMode(a, () => { a.run.interrupted = 'SIGINT'; });
  assert.ok(a.run.systemUiDemo.exited && a.run.systemUiDemo.restored);
  assert.equal(a.run.systemUiDemo.after, '0');
});

test('SystemUI · tín hiệu dừng của harness và lỗi exit vẫn trả khóa gốc', async () => {
  const source = new EventEmitter();
  const a = demoAvd('1', 'exit');
  const unwatch = watchSignals(a.run, source);
  try {
    await assert.rejects(withDemoMode(a, () => {
      source.emit('SIGINT');
      checkRun(a.run);
    }), /SIGINT/);
    assert.equal(a.run.systemUiDemo.after, '1');
    assert.equal(a.run.systemUiDemo.restored, true);
    assert.match(a.run.cleanupError, /exit/);
  } finally { unwatch(); }
});
