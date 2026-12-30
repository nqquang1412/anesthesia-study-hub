// Fixture tổng hợp và transport giả. Không cần ứng dụng, WebView hay Android SDK.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import timers from 'node:timers/promises';
import { runInNewContext, Script } from 'node:vm';
import { artifacts, Missing, newRun, qaDir, root, runWithSignals, seed, seedHash } from '../shared/common.mjs';
import { pageIds } from '../android/android-preflight-dom.mjs';
import { guarded, ForegroundError, restoreAvdTheme } from '../android/android-foreground.mjs';
import { atScreen, collect, measure, runAxeAndroid, verifyAxeApk } from '../android/axe-android.mjs';
import { axeFailed, axeFailure, axeReport, axeSummary, finishAxe, loadAxe, options, recordAxe, scan } from '../shared/axe-common.mjs';
import { cleanupWorkDir, closeWindowsQA, stageEmptyBackup, waitDesktopNavReady } from '../windows/windows.mjs';
import { emptyPreflight, runAxeWin } from '../windows/axe-win.mjs';
import { checkRole, radiogroups } from '../fixtures/ui-roles.mjs';

const pkg = 'app.anesthesiastudyhub.rs.w4qa';
const page = (id, url = 'http://tauri.localhost/') => ({ id, url, type: 'page' });
const pages = async () => [page('hidden'), page('qa'), page('other', 'about:blank')];

const cell = { platform: 'A', theme: 'ivory', screen: 'dashboard' };
const axe = { version: '4.14.1', source: 'window.axe = mockAxe;' };
const forward = ['forward tcp:0 localabstract:webview_devtools_remote_423', 'forward --remove tcp:31000'];

function mockAvd() {
  const actions = [];
  const a = {
    run: {}, name: pkg, info: { appId: pkg, api: 35 }, ownsPort: () => true, assertForeground() {},
    shell(cmd, name) {
      assert.deepEqual([cmd, name], ['pidof', pkg]);
      return '423';
    },
    adb(args) {
      if (args[0] === 'emu') return 'ash_audit_v030';
      if (args[1] === 'getprop') return '35';
      assert.equal(args[0], 'forward');
      actions.push(args.join(' '));
      return '31000';
    },
  };
  return { a, actions };
}

function documentMock() {
  const el = { getClientRects: () => [{}], closest: () => null };
  return {
    visibilityState: 'visible', documentElement: { dataset: { theme: 'light' } },
    querySelectorAll: sel => sel === '.today-hero' ? [el] : [],
  };
}

test('Chỉ lấy ID từ page/webview Tauri, bỏ host giả, ID nguy hiểm, worker và bản lặp', () => {
  assert.deepEqual(pageIds([
    page(7), page('7'), page('other', 'about:blank'), page('bad', 'http://tauri.localhost.example'),
    page('bad', 'https://tauri.localhost@other/'), page('bad', 'file://tauri.localhost/'), page('../bad'),
    { ...page('bad'), type: 'worker' }, page('valid-2', 'https://tauri.localhost/#/settings'),
    { type: 'webview', url: 'tauri.localhost', webSocketDebuggerUrl: 'ws://other:9333/devtools/page/valid_3' },
  ]), ['7', 'valid-2', 'valid_3']);
});

test('Probe không nhận sai origin, nền ẩn, lớp phủ, màn hoặc theme', () => {
  const document = documentMock();
  const location = { origin: 'http://tauri.localhost' };
  const probe = (theme = 'ivory', screen = 'dashboard') =>
    runInNewContext('(' + atScreen.toString() + ')(theme, screen)', { document, location, theme, screen });
  assert.equal(probe(), true);
  assert.equal(probe('ivory', 'palette'), false);
  assert.equal(probe('hybrid'), false);
  location.origin += '.example';
  assert.equal(probe(), false);
  location.origin = 'https://tauri.localhost';
  document.visibilityState = 'hidden';
  assert.equal(probe(), false);
  document.visibilityState = 'visible';
  document.documentElement.dataset = { theme: 'dark', surfaceMode: 'hybrid' };
  assert.equal(probe('hybrid'), true);
  assert.equal(probe('obsidian'), false);
  document.documentElement.dataset.surfaceMode = 'uniform';
  assert.equal(probe('obsidian'), true);
  const original = document.querySelectorAll;
  document.querySelectorAll = sel => sel.startsWith('dialog') ? [{ contains: () => false }] : original(sel);
  assert.equal(probe('obsidian'), false);
});

test('Chọn duy nhất một trang hiển thị rồi mới tiêm. Cấu hình, mẫu và nhóm rule như Windows', async () => {
  const { a, actions } = mockAvd();
  const calls = [];
  const raw = {
    violations: ['wcag22a', 'wcag21aa', 'best-practice'].map((tag, i) => ({
      id: 'rule-' + i, impact: 'minor', tags: ['cat.name-role-value', tag], help: 'help',
      nodes: Array.from({ length: 5 }, () => ({
        target: ['.row', ['x'.repeat(220)]], failureSummary: 'y'.repeat(220), html: 'KHONG_LUU',
      })),
    })),
    incomplete: [{ id: 'rule-1', nodes: [{ html: 'KHONG_LUU' }] }],
  };
  const read = async (port, id, params) => {
    assert.equal(port, 31000);
    const audit = params.expression.includes(axe.source);
    calls.push([id, audit]);
    const document = documentMock();
    if (id === 'hidden') document.visibilityState = 'hidden';
    const mockAxe = { version: axe.version, run: async (doc, config) => {
      assert.equal(doc, document);
      assert.deepEqual(JSON.parse(JSON.stringify(config)), options);
      return raw;
    } };
    const value = await runInNewContext(params.expression, { document, location: { origin: 'https://tauri.localhost' },
      window: {}, mockAxe, innerWidth: 393, innerHeight: 873, devicePixelRatio: 2.75 });
    return JSON.parse(JSON.stringify(value));
  };
  const result = await measure(a, cell, axe.source, pages, read);
  assert.deepEqual(actions, forward);
  assert.deepEqual(calls, [['hidden', false], ['qa', false], ['qa', true]]);
  assert.deepEqual(result.counts, { A: 1, AA: 1, 'best-practice': 1 });
  assert.deepEqual(result.viewport, { width: 393, height: 873, dpr: 2.75 });
  assert.equal(result.violations[0].nodeCount, 5);
  assert.equal(result.violations[0].samples.length, 3);
  const first = result.violations[0].samples[0];
  assert.equal(first.selector.length, 200);
  assert.equal(first.failureSummary.length, 200);
  assert.doesNotMatch(JSON.stringify(result), /KHONG_LUU|tauri\.localhost/);
  assert.deepEqual(result.incomplete, [{ id: 'rule-1', nodeCount: 1 }]);
});

test('Thiếu hoặc trùng trang, lỗi khám phá, đổi PID hay lỗi evaluate đều gỡ đúng forward', async () => {
  for (const [list, read, expected] of [
    [pages, async () => true, /đúng một trang/],
    [pages, async () => false, /đúng một trang/],
    [async () => { throw new Error('private'); }, assert.fail, /cung cấp CDP/],
    [async () => [page('qa')], async (_, __, p) => p.awaitPromise ? null : true, /kết quả axe/],
  ]) {
    const { a, actions } = mockAvd();
    await assert.rejects(measure(a, cell, axe.source, list, read), expected);
    assert.deepEqual(actions, forward);
  }
  const { a, actions } = mockAvd();
  await assert.rejects(measure(a, cell, axe.source, async () => {
    a.shell = () => '424';
    return [page('qa')];
  }, assert.fail), /PID QA/);
  assert.deepEqual(actions, forward);
});

test('Chặn USB, gói production và sai PID AVD trước cả forward. Không nuốt lỗi dọn cổng', async () => {
  for (const change of [{ usb: true }, { name: pkg.slice(0, -5) }, { ownsPort: () => false }]) {
    const { a, actions } = mockAvd();
    await assert.rejects(measure({ ...a, ...change }, cell, axe.source, assert.fail, assert.fail), /NOT_TESTED|w4qa|AVD/);
    assert.deepEqual(actions, []);
  }
  const { a } = mockAvd();
  const adb = a.adb;
  a.adb = args => {
    if (args[1] === '--remove') throw new Error('private');
    return adb(args);
  };
  await assert.rejects(measure(a, cell, axe.source, pages, async () => true), /gỡ forward/);
});

const pass = () => ({ viewport: { width: 393, height: 873, dpr: 2.75 },
  counts: { A: 0, AA: 0, 'best-practice': 0 }, violations: [], incomplete: [] });

function output(t, target = 'avd', empty = false) {
  const files = new Map(), key = 'Axe-' + target;
  t.mock.method(fs, 'writeFileSync', (file, data) => files.set(path.basename(file), data));
  t.mock.method(fs, 'mkdirSync', () => {});
  const result = { id: 'Axe', key, target, axe: axeReport(target, empty) };
  return { result, files, folder: key, step() {} };
}

test('visitPortraitTheme chạy 36 mốc thật trên UI giả, vẫn đi tiếp khi một ô thiếu CDP', async t => {
  const { a } = mockAvd();
  const pidof = a.shell;
  a.shell = (cmd, arg) => cmd === 'dumpsys' ? (arg === 'input_method' ? 'mInputShown=false' : '') : pidof(cmd, arg);
  let mode, current = 'dashboard', picked = false;
  const start = [0, 400, 100, 500];
  const node = (label, b, extra) => ({ label, visible: true, clickable: true, cls: 'Button', b, ...extra });
  a.dump = () => {
    switch (current) {
      case 'dashboard': return [node('Tổng quan học tập', null, { cls: 'TextView' }),
        node('Cài đặt', 'general'), node('OSCE', 'osce')];
      case 'setup': return [node('Bắt đầu phiên Gia sư', start)];
      case 'question': return [node('Câu 1/5'), node('A QA', 'pick', { parent: 'Các lựa chọn trả lời' })];
      case 'front': return [node('Hiện đáp án')];
      default: return [node('Tổng quan', 'dashboard')];
    }
  };
  a.tapXY = b => {
    if (b === start) { current = 'question'; picked = false; }
    else if (b === 'pick') picked = true;
    else current = b;
  };
  a.tap = rx => {
    if (rx.test('Sáng')) mode = 'ivory';
    if (rx.test('Giấy ngà')) mode = 'hybrid';
    if (rx.test('Thuần tối')) mode = 'obsidian';
    for (const [name, screen] of Object.entries({ 'Cài đặt': 'general', 'Sao lưu': 'backup',
      'Tìm nhanh': 'palette', 'Bàn học': 'setup', 'Kiểm tra': 'explanation', 'Thẻ': 'front', 'Hiện đáp án': 'back' })) {
      if (rx.test(name)) current = screen;
    }
  };
  a.library = () => { current = 'shelf'; };
  a.reader = () => { current = 'reader'; };
  const c = output(t);
  const audit = async (host, item) => {
    assert.equal(item.theme, mode);
    assert.equal(item.screen, current);
    if (current === 'question') assert.equal(picked, false);
    if (current === 'explanation') assert.equal(picked, true);
    if (mode === 'hybrid' && current === 'question') {
      return measure(host, item, axe.source, async () => { throw new Error('KHONG_LUU'); }, assert.fail);
    }
    return pass();
  };
  await collect(a, c, axe.source, audit, async () => {});
  finishAxe('.', c.result);
  const { md } = axeSummary(c.result);
  assert.equal(c.files.size, 37);
  assert.equal(c.result.axe.tested, 35);
  assert.throws(() => axeFailed(c.result.axe), /35\/36/);
  assert.match(md.join('\n'), /hybrid-question · WebView QA không cung cấp CDP/);
  assert.doesNotMatch(md.join('\n'), /KHONG_LUU/);
});

async function exitCode(result, extra = {}) {
  const source = new EventEmitter();
  await runWithSignals({ results: [result], ...extra }, () => {
    if (!result.axe) return;
    try { result.status = axeFailed(result.axe) ? 'PRODUCT_BUG_REPRODUCED' : 'PASS'; }
    catch (e) {
      assert.ok(e instanceof Missing);
      result.status = 'NOT_TESTED';
    }
  }, () => {}, source);
  return source.exitCode ?? 0;
}

test('36 ô · tách AA, best-practice và incomplete trùng ID, cộng toàn bộ node', async t => {
  const c = output(t);
  const report = c.result.axe;
  for (const row of report.cells) {
    const data = pass();
    if (report.tested < 2) {
      data.counts = { A: 0, AA: 1, 'best-practice': 1 };
      data.violations.push({ id: 'color-contrast', level: 'AA', nodeCount: 7 },
        { id: 'region', level: 'best-practice', nodeCount: 4 });
      data.incomplete.push({ id: 'color-contrast', nodeCount: 3 });
    }
    recordAxe(c, row, data);
  }
  finishAxe('.', c.result);
  assert.equal(await exitCode(c.result), 0);
  assert.equal(await exitCode(c.result, { cleanupError: 'Lỗi khôi phục' }), 2);
  assert.equal(report.tested, 36);
  assert.deepEqual(report.counts, { A: 0, AA: 2, 'best-practice': 2, incomplete: 2 });
  const csv = c.files.get('summary.csv');
  assert.equal((csv.match(/^"cell",/gm) ?? []).length, 36);
  assert.match(csv, /"color-contrast","AA","2","14"/);
  assert.match(csv, /"color-contrast","incomplete","2","6"/);
  const md = axeSummary(c.result).md.join('\n');
  assert.equal((md.match(/\]\(Axe-avd\/[a-z]+-[a-z]+\.json\)/g) ?? []).length, 36);
  assert.match(md, /NP05J: NOT_TESTED \(allowlist không có CDP\)/);
  assert.deepEqual(Object.keys(JSON.parse(c.files.get('ivory-dashboard.json'))),
    ['viewport','counts','violations','incomplete']);
  assert.throws(() => recordAxe(c, report.cells[0], pass()), /đã ghi/);
});

test('0/36 và 35/36 · ô thiếu có lý do, số đếm trống và mã thoát khác 0', async t => {
  const c = output(t, 'win');
  const { axe } = c.result;
  assert.equal(await exitCode(c.result), 1);
  assert.equal(axe.counts, null);
  for (const row of axe.cells.slice(0, -1)) recordAxe(c, row, pass());
  finishAxe('.', c.result);
  assert.equal(await exitCode(c.result), 1);
  assert.equal(c.files.size, 37);
  assert.equal(JSON.parse(c.files.get('obsidian-palette.json')).status, 'NOT_TESTED');
  assert.match(c.files.get('summary.csv'), /"NOT_TESTED","","","","","Chưa đến mốc đo"/);
  assert.equal(await exitCode({ id: 'V9', status: 'PRODUCT_BUG_REPRODUCED' }), 0);
});

test('Đầu ra phải nằm trong artifacts của harness, từ chối ghi ra ngoài hoặc vào node_modules', () => {
  for (const dir of [qaDir, path.join(qaDir, 'node_modules'), path.dirname(qaDir)]) {
    assert.throws(() => newRun(dir, 'a'.repeat(40), 'abc', '2026-12-21'), /OutDir/);
  }
});

for (const tag of ['wcag2a', 'wcag21a', 'wcag22a']) {
  test(tag + ' · chặn cả lượt thiếu ô và lượt đủ 36 ô, kể cả khi impact minor', async t => {
    const c = output(t);
    const { cells } = c.result.axe;
    const data = await scan(async () => ({ ...pass(), violations: [
      { id: 'label', tags: ['cat.forms', tag], impact: 'minor', nodeCount: 3, samples: [] },
    ] }), cell, axe.source);
    recordAxe(c, cells[0], data);
    assert.equal(await exitCode(c.result), 1);
    assert.equal(c.result.status, 'PRODUCT_BUG_REPRODUCED');
    for (const row of cells.slice(1)) recordAxe(c, row, pass());
    assert.equal(await exitCode(c.result), 1);
    assert.equal(c.result.axe.counts.A, 1);
  });
}

test('Chặn thay trang sau khi chọn, trước khi tiêm, vẫn gỡ cổng CDP', async () => {
  const { a, actions } = mockAvd();
  const read = async (_, id, params) => {
    if (!params.awaitPromise) return id === 'qa';
    const window = {};
    const value = runInNewContext(params.expression, { location: { origin: 'https://other' }, window });
    assert.equal(window.axe, undefined);
    return value;
  };
  await assert.rejects(measure(a, cell, axe.source, pages, read), /không ổn định/);
  assert.deepEqual(actions, forward);
});

test('Ghim đúng axe-core, kiểm biểu thức thật và từ chối sai phiên bản, tag lạ hoặc phản hồi rỗng', async () => {
  const source = loadAxe();
  assert.ok(source.startsWith('/*! axe v4.14.1\n'));
  await scan(async ({ expression }) => { new Script(expression); return pass(); }, cell, source);
  await assert.rejects(scan(async () => ({ error: 'version' }), cell, source), /Phiên bản/);
  await assert.rejects(scan(async () => ({ ...pass(), violations: [
    { id: 'label', nodeCount: 1, tags: ['wcag2aaa'] },
  ] }), cell, source), /tag/);
  await assert.rejects(scan(async () => null, cell, source), /kết quả axe/);
});

test('APK Axe bắt buộc khớp build-<sha7>.json và ABI x86_64 của cả metadata lẫn APK', () => {
  const ok = { apkAbi: 'x86_64', nativeAbis: ['x86_64'], apkBuild: 'build-abcdef0.json',
    apkRefSha: 'abcdef0' + '1'.repeat(33) };
  verifyAxeApk(ok);
  for (const bad of [{ apkAbi: 'arm64-v8a' }, { nativeAbis: [] }, { apkBuild: 'build.json' },
    { apkRefSha: null }, { apkBuildWarning: 'Sai SHA-256' }]) {
    assert.throws(() => verifyAxeApk({ ...ok, ...bad }), Missing);
  }
});

test('Lỗi giữa lượt AVD · trả Obsidian, giữ lỗi khôi phục và từ chối UID adbd chưa trả', async t => {
  const c = output(t);
  const { a, actions } = mockAvd();
  a.run = { seedRestored: true, seedSha256: seedHash, seedAdbd: { uidBefore: 2000, uidAfter: 0 } };
  a.active = () => true;
  a.tap = rx => actions.push(rx.source);
  a.shell = () => 'mInputShown=false';
  a.dump = () => [{ visible: true, cls: 'TextView', label: 'Tổng quan học tập' },
    { visible: true, label: 'Nền giấy ngà đã tắt' }];
  const pause = async () => {};
  await assert.rejects(runAxeAndroid(a, c, assert.fail, pause), /UID/);
  a.run.seedAdbd.uidAfter = 2000;
  await assert.rejects(runAxeAndroid(a, c, () => { throw new Error('dừng giữa lượt'); }, pause), /giữa lượt/);
  assert.ok(actions.includes('^Thuần tối$'));
  assert.equal(a.run.themeRestored, true);
  a.tap = () => { throw new Error('KHONG_LUU'); };
  await assert.rejects(runAxeAndroid(a, c, () => {}, pause), /Obsidian/);
  assert.equal(a.run.themeRestored, false);
  assert.doesNotMatch(a.run.cleanupError, /KHONG_LUU/);
});

test('Windows · đóng WebView lỗi vẫn dừng đúng cây PID QA', async () => {
  const child = Object.assign(new EventEmitter(), { pid: 421, exitCode: null, signalCode: null });
  let stopped = false;
  await assert.rejects(closeWindowsQA({ close() { throw new Error('lỗi đóng'); } }, child, (file, args) => {
    assert.equal(file, 'taskkill.exe');
    assert.deepEqual(args, ['/PID', '421', '/T', '/F']);
    stopped = true;
    child.emit('exit');
  }), /lỗi đóng/);
  assert.ok(stopped);
});

test('SIGINT · chỉ cho phép trả theme AVD, vẫn giữ chốt foreground và chặn USB', async () => {
  const run = { interrupted: 'SIGINT' };
  const host = { name: pkg, run, shell: () => '', adb: assert.fail };
  const input = usb => guarded({ ...host, usb }).shell('input', 'tap', 1, 1);
  assert.throws(() => input(false), /SIGINT/);
  await restoreAvdTheme(run, async () => {
    assert.throws(() => input(false), ForegroundError);
    assert.throws(() => input(true), /SIGINT/);
  });
  assert.throws(() => input(false), /SIGINT/);
});

test('SIGINT · ngoại lệ trả theme không cho phép gói production trên AVD', async () => {
  const run = { interrupted: 'SIGINT' };
  const host = guarded({ name: 'app.anesthesiastudyhub.rs', run, shell: assert.fail, adb: assert.fail });
  await restoreAvdTheme(run, async () => {
    for (const cmd of ['input', 'uiautomator', 'screencap']) assert.throws(() => host.shell(cmd), /SIGINT/);
  });
});

test('Kho trống · dừng ở màn cứu hộ, chỉ đặt ZIP sau khi có DB, không ghi đè và kiểm lại hash', async t => {
  const work = path.resolve(artifacts, 'qa-work', 'rm00-' + 'a'.repeat(36));
  const zip = path.join(work, 'data/backups', path.basename(seed));
  const observations = [];
  const stage = (_, values) => observations.push(values);
  let ready = false, rescue = true;
  const page = {
    locator: () => ({ waitFor: async () => {}, isVisible: () => !rescue }),
    getByTestId: id => ({ isVisible: () => id === 'app-rescue-mode' && rescue }),
  };
  t.mock.method(fs, 'statSync', file => {
    assert.equal(file, path.join(work, 'data/db/anesthesia.sqlite'));
    return ready ? { isFile: () => true } : undefined;
  });
  t.mock.method(fs, 'existsSync', () => false);
  const copy = t.mock.method(fs, 'copyFileSync', () => {});
  t.mock.method(fs, 'readFileSync', file => { assert.equal(file, zip); return 'ZIP sai'; });
  await assert.rejects(stageEmptyBackup(page, path.dirname(work), stage), /bản sao riêng/);
  await assert.rejects(stageEmptyBackup(page, work, stage), /Không vào được kho trống/);
  assert.deepEqual(observations.at(-1), { nav: false, rescue: true, db: false });
  rescue = false;
  await assert.rejects(stageEmptyBackup(page, work, stage), /chưa tạo DB/);
  assert.equal(copy.mock.callCount(), 0);
  ready = true;
  await assert.rejects(stageEmptyBackup(page, work, stage), /SHA-256/);
  assert.deepEqual(copy.mock.calls[0].arguments, [seed, zip, fs.constants.COPYFILE_EXCL]);
  assert.deepEqual(observations.slice(-3), [{ nav: true, rescue: false, db: true }, { zip: false }, { matches: false }]);
});

test('Kho trống · báo lỗi nếu aside.sidebar còn sót trong DOM', async () => {
  const work = path.resolve(artifacts, 'qa-work', 'rm00-' + 'b'.repeat(36));
  const page = {
    locator: sel => ({
      waitFor: async () => {},
      isVisible: async () => true,
      count: async () => (sel === 'aside.sidebar' ? 1 : 0),
    }),
    getByTestId: () => ({ isVisible: async () => false }),
  };
  await assert.rejects(stageEmptyBackup(page, work, () => {}), /Còn sót aside\.sidebar/);
});

test('Kho có seed (empty=false) · waitDesktopNavReady chặn aside.sidebar còn sót và qua khi sạch', async () => {
  let sidebarCount = 1;
  const page = {
    locator: sel => ({
      waitFor: async () => {},
      count: async () => (sel === 'aside.sidebar' ? sidebarCount : 1),
    }),
  };
  await assert.rejects(waitDesktopNavReady(page), /Còn sót aside\.sidebar/);
  sidebarCount = 0;
  await waitDesktopNavReady(page);
});

test('Axe-avd · lỗi dọn dẹp giữ trạng thái vi phạm A và mã lỗi harness', async t => {
  const c = output(t, 'avd', true);
  assert.equal(c.result.axe.preflight, undefined);
  const data = pass();
  data.counts.A = 2;
  recordAxe(c, c.result.axe.cells[0], data);
  const source = new EventEmitter();
  await runWithSignals({ results: [c.result] }, () => {
    axeFailure(c.result, 'HARNESS_ERROR', 'Lỗi dọn AVD');
  }, () => {}, source);
  assert.equal(source.exitCode, 2);
  assert.equal(c.result.status, 'PRODUCT_BUG_REPRODUCED');
  assert.match(c.result.reason, /Lỗi dọn AVD.*2 lượt vi phạm mức A/);
});

test('Bảng role của mock khớp mã giao diện và mốc OSCE chỉ nhận mục đang chọn', () => {
  const read = file => fs.readFileSync(path.join(root, 'src', 'features', file), 'utf8');
  for (const [label, file] of Object.entries(radiogroups)) {
    assert.match(read(file), new RegExp('<RadioGroup\\b[^>]*aria-label="' + label + '"'), label);
  }
  assert.throws(() => checkRole('group', 'Chọn giao diện'), /Sai role/);
  assert.throws(() => checkRole('button', 'Sao lưu'), /Sai role/);
  const document = documentMock();
  document.querySelectorAll = sel => sel === '.rs-tabs button:first-child[aria-checked="true"]'
    ? [{ getClientRects: () => [{}], closest: () => null }] : [];
  assert.equal(runInNewContext('(' + atScreen + ')("ivory", "osce")',
    { document, location: { origin: 'https://tauri.localhost' } }), true);
});

function mockPreflight(t, missing) {
  const timeout = t.mock.method(timers, 'setTimeout', async () => {});
  syncBuiltinESMExports();
  t.after(() => { timeout.mock.restore(); syncBuiltinESMExports(); });
  const actions = [];
  const fail = () => { throw Object.assign(new Error('KHONG_LUU'), { name: 'TimeoutError' }); };
  const locator = name => ({
    getByRole(role, opts) { checkRole(role, opts.name); return locator(opts.name); }, getByTestId: locator, locator,
    count: async () => 0, isVisible: async () => false,
    first() { return this; },
    click() { if (name === missing) fail(); actions.push(name); },
    waitFor() { if (name === missing) fail(); },
  });
  const cdp = { send: name => actions.push(name) };
  return { actions, cdp, page: { ...locator('page'), context: () => ({ newCDPSession: () => cdp }) } };
}

test('Preflight chỉ đọc · khi quét lỗi vẫn trả viewport và bấm Giữ dữ liệu hiện tại', async t => {
  const { actions, cdp, page } = mockPreflight(t);
  await assert.rejects(emptyPreflight(page, cdp, () => { throw new Error('dừng'); }), /dừng/);
  assert.deepEqual(actions.slice(-4), ['backup-restore-internal-ash_ui_audit_seed.zip',
    'Emulation.setDeviceMetricsOverride', 'Emulation.clearDeviceMetricsOverride', 'Giữ dữ liệu hiện tại']);
  assert.ok(!actions.includes('Xác nhận khôi phục'));
});

test('Lỗi trả viewport vẫn đóng preflight bằng nút giữ dữ liệu và báo lỗi dọn dẹp', async t => {
  const { actions, page } = mockPreflight(t);
  const cdp = { send(method) { if (method === 'Emulation.clearDeviceMetricsOverride') throw new Error('KHONG_LUU'); } };
  await assert.rejects(emptyPreflight(page, cdp, () => {}), /Không hoàn tất dọn preflight/);
  assert.equal(actions.at(-1), 'Giữ dữ liệu hiện tại');
  assert.ok(!actions.includes('Xác nhận khôi phục'));
});

for (const [missing, label, count] of [
  ['backup-restore-internal-ash_ui_audit_seed.zip', 'Chọn ZIP nội bộ', 0],
  ['dialog.restore-preflight[open]', 'Chờ dialog preflight', 1],
  [null, 'Đo preflight', 0],
]) {
  test('Axe-win · ' + label + ' thất bại có số đo, không che vi phạm A', async t => {
    const c = output(t, 'win', true);
    const { page, cdp } = mockPreflight(t, missing);
    if (!missing) cdp.send = () => ({ result: { value: {
      error: 'overflow', overflow: { scrollHeight: 215, clientHeight: 215 },
    } } });
    const { cells, preflight } = c.result.axe;
    for (const row of cells) {
      const data = pass();
      if (row === cells[0]) data.counts.A = count;
      recordAxe(c, row, data);
    }
    const copy = (c, run, blocked, build, visit, options) => { if (options?.empty) return visit(page); };
    const run = runAxeWin(c, {}, false, { port: 9333 }, copy);
    if (count) assert.equal(await run, true);
    else await assert.rejects(run, e => e instanceof Missing && e.message.startsWith(label));
    finishAxe('.', c.result);
    assert.equal(await exitCode(c.result), 1);
    assert.equal(c.result.status, count ? 'PRODUCT_BUG_REPRODUCED' : 'NOT_TESTED');
    assert.equal(preflight.status, 'NOT_TESTED');
    assert.ok(preflight.reason.startsWith(label));
    assert.match(preflight.reason, missing ? /matches=0.*visible=false.*Hết thời gian/ : /scrollHeight=215.*clientHeight=215/);
    assert.doesNotMatch(c.files.get('empty-preflight-ivory.json'), /KHONG_LUU/);
    assert.equal(JSON.parse(c.files.get('empty-preflight-ivory.json')).reason, preflight.reason);
  });
}

function preflightFixture({ scrollHeight = 600, clientHeight = 200, empty = true, status = 'passes' } = {}) {
  const document = documentMock();
  const body = { getClientRects: () => [{}], textContent: empty ? 'Kho hiện tại trống' : 'Đã có dữ liệu',
    isConnected: true, scrollHeight, clientHeight };
  const dialog = { querySelector: selector => selector.includes('preflight-body') ? body :
    selector.includes('preflight-meta') ? { textContent: 'ash_ui_audit_seed.zip ' + seedHash.slice(0, 12) } : null };
  document.querySelectorAll = selector => selector === 'dialog.restore-preflight[open]' ? [dialog] : [];
  let calls = 0;
  const mockAxe = { version: axe.version, run(_, config) {
    calls++;
    assert.equal(config.elementRef, true);
    return { violations: [], incomplete: [], passes: [], [status]: [
      { id: 'scrollable-region-focusable', tags: ['wcag2a'], nodes: [{ element: body, target: ['.body'] }] },
    ] };
  } };
  const evaluate = async ({ expression }) => JSON.parse(JSON.stringify(await runInNewContext(expression,
    { document, window: {}, mockAxe, innerWidth: 1280, innerHeight: 420, devicePixelRatio: 1.25 })));
  return { calls: () => calls, evaluate };
}

test('Kho trống · không quét nếu thiếu tràn, không có chiều cao hoặc thiếu nhãn kho trống', async () => {
  for (const args of [{ scrollHeight: 200 }, { clientHeight: 0 }, { empty: false }]) {
    const f = preflightFixture(args);
    await assert.rejects(scan(f.evaluate, { theme: 'ivory', screen: 'empty-preflight' }, axe.source),
      args.empty === false ? /empty=false.*hash=true/ : /scrollHeight=\d+.*clientHeight=\d+/);
    assert.equal(f.calls(), 0);
  }
});

test('Kho trống · đếm riêng rule trên body và chặn lỗi A ngoài 36 ô', async t => {
  const c = output(t, 'win', true);
  const { cells, preflight } = c.result.axe;
  for (const row of cells) recordAxe(c, row, pass());
  assert.equal(await exitCode(c.result), 1);
  const data = await scan(preflightFixture({ status: 'violations' }).evaluate, preflight, axe.source);
  recordAxe(c, preflight, data);
  assert.equal(await exitCode(c.result), 1);
  assert.equal(c.result.status, 'PRODUCT_BUG_REPRODUCED');
  assert.equal(c.result.axe.counts.A, 0);
  assert.equal(c.result.axe.tested, 36);
  assert.equal(preflight.ruleStatus, 'violations');
  assert.ok(preflight.scrollHeight > preflight.clientHeight);
  assert.match(axeSummary(c.result).md.join('\n'), /scrollable-region-focusable.*violations/);
  assert.ok(c.files.has('empty-preflight-ivory.json'));
});

test('Kho trống · phân biệt passes, incomplete và thiếu kết quả của chính body', async () => {
  for (const status of ['passes', 'incomplete', 'inapplicable']) {
    const data = await scan(preflightFixture({ status }).evaluate, { theme: 'ivory', screen: 'empty-preflight' }, axe.source);
    assert.equal(data.preflight.ruleStatus, status === 'inapplicable' ? 'NOT_TESTED' : status);
    assert.equal(data.counts.A, 0);
    assert.doesNotMatch(JSON.stringify(data), /textContent|element|Kho hiện tại trống/);
  }
});

test('Dọn qa-work · tự xóa rm00-<UUID>, tôn trọng ASH_QA_KEEP_WORK=1 và từ chối ngoài qa-work', () => {
  const work = path.resolve(artifacts, 'qa-work', 'rm00-' + 'c'.repeat(36));
  const calls = [];
  const rm = (dir, opts) => calls.push({ dir, opts });

  assert.equal(cleanupWorkDir(work, { env: { ASH_QA_KEEP_WORK: '1' }, rm }), false);
  assert.equal(calls.length, 0);

  assert.throws(() => cleanupWorkDir(path.dirname(work), { env: {}, rm }), /bản sao riêng/);
  assert.equal(calls.length, 0);

  assert.equal(cleanupWorkDir(work, { env: {}, rm }), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].dir, work);
  assert.deepEqual(calls[0].opts, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });

  assert.equal(cleanupWorkDir(work, { env: {}, rm: () => { throw new Error('EBUSY'); } }), false);
});
