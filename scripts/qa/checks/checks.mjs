import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { once } from 'node:events';
import { syncBuiltinESMExports } from 'node:module';
import { spawn, spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import timers from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { artifacts, matrix, old, newRun, clean, Missing, qa, qaDir, root, command, save, sha256, seedHash, seed, record, runWithSignals } from '../shared/common.mjs';
import { EventEmitter } from 'node:events';
import { axeReport, finishAxe } from '../shared/axe-common.mjs';
import { runAxeWin } from '../windows/axe-win.mjs';
import { checkRole } from '../fixtures/ui-roles.mjs';
import { restoreSeed } from '../android/android-seed.mjs';
import { captureLog, diagExit, symbols, redactLog } from '../android/android-exit.mjs';
import { dkaTrendRows, parseMeminfo, recreateForHeap, runDka, withDka } from '../android/android-dka.mjs';
import './heap-checks.mjs';
import './ax-checks.mjs';
import './android-checks.mjs';
import './home-checks.mjs';
import './v11-checks.mjs';
import './ime-checks.mjs';
import './rm08-checks.mjs';
import { builds, pdfiumHash, qaOverlay, readQaBuild } from '../windows/qa-exe.mjs';
import { device, pkg, qaPkg, avdOptions, adbFailure, app, diagnostic, startActivity, waitForBoot, readApk, readApkBuildMeta, avdApp, DeviceGuardError } from '../android/android-host.mjs';
import { dumpUi } from '../android/android.mjs';
import { captureTheme, fsrsDue, ivoryHint, parseFast, parseStrictResult, readPoll, runV9, v9ImagesComplete, v9Operations, v9Target, v9Timing } from '../android/android-v9.mjs';
import { checkPortFlag, freePort, launchOptions, listTargets, waitForTauri, withCdpPolicy } from '../shared/cdp.mjs';
import { measure, parse, classifyTheme, flashcardNavRx, overlap, logEntry, logSummary, settingsTheme, v9Summary } from '../shared/measure.mjs';
import { acceptDesktop, captureMatrix, enter, marker, matches, matchesStatus, negativeEnterStatus, ownsWebviewProfile, positiveEnterStatus, seekTutorQuestion, sendImeEnter } from '../windows/windows.mjs';
import { highlightSave, highlightProbe, cardProbe, observeSave, runTrials, trialSummary } from '../android/retention.mjs';
import { PNG } from 'pngjs';

const read = file => fs.readFileSync(old + '/' + file);
const offline = { skip: !fs.existsSync(old) };
// Bản dựng QA có thể đã được dọn trong khi thư mục và biên nhận vẫn còn.
const requiresQaExe = dir => ({
  skip: fs.existsSync(path.join(dir, 'ash-app.exe')) ? false : 'Thiếu bản dựng ash-app.exe để đối chiếu',
});

test('V2 · phân biệt Enter CDP, mã 229 và isComposing mô phỏng với mã 13', async () => {
  const state = { count:4, selected:-1, submitted:false, section:'Bàn học', focus:'BODY. ' };
  const event = { trusted:true, key:'Enter', keyCode:13, isComposing:false };
  for (const kind of ['unselected','ime-229','ime-composing']) {
    const initial = { ...state, selected:kind === 'unselected' ? -1 : 0 };
    const key = { ...event, keyCode:kind === 'ime-229' ? 229 : 13,
      trusted:kind !== 'ime-composing', isComposing:kind === 'ime-composing' };
    const status = (change, e = key) => negativeEnterStatus(initial,{ ...initial,...change },e,kind);
    assert.equal(status({}),'PASS');
    assert.equal(status({ submitted:true }),'PRODUCT_BUG_REPRODUCED');
    assert.equal(status({ section:'Tổng quan' }),'PRODUCT_BUG_REPRODUCED');
    assert.equal(status({ count:0 }),'NOT_TESTED');
    assert.equal(status({},null),'NOT_TESTED');
    assert.equal(status({},{ ...key,trusted:!key.trusted }),'NOT_TESTED');
    assert.equal(status({},{ ...key,isComposing:!key.isComposing }),'NOT_TESTED');
    assert.equal(status({},{ ...key,keyCode:key.keyCode === 229 ? 13 : 229 }),'NOT_TESTED');
    assert.equal(status({},{ ...key,key:'Process' }),'NOT_TESTED');
  }
  const calls = [];
  const session = { send:(method,args) => calls.push([method,args.type,args.key,args.windowsVirtualKeyCode]),
    detach:() => calls.push('detach') };
  const page = { context:() => ({ newCDPSession:p => { assert.equal(p,page); return session; } }) };
  await sendImeEnter(page);
  assert.deepEqual(calls,[['Input.dispatchKeyEvent','rawKeyDown','Enter',229],
    ['Input.dispatchKeyEvent','keyUp','Enter',229],'detach']);
  session.send = () => { throw new Error('CDP'); };
  await assert.rejects(sendImeEnter(page),/CDP/);
  assert.equal(calls.filter(x => x === 'detach').length,2);
});

test('V2 · AC 005 cho phép đúng 200 ms, vượt ngưỡng là lỗi, thiếu phép đo không đạt', () => {
  const start = { section:'Bàn học' }, end = { ...start, count:4, submitted:true };
  const key = { trusted:true, key:'Enter', keyCode:13, isComposing:false, sameFocus:true };
  assert.equal(positiveEnterStatus(start,end,key,200),'PASS');
  assert.equal(positiveEnterStatus(start,end,key,200.1),'PRODUCT_BUG_REPRODUCED');
  assert.equal(positiveEnterStatus(start,end,key,null),'NOT_TESTED');
  assert.equal(positiveEnterStatus(start,end,{ ...key,sameFocus:false },30),'NOT_TESTED');
  assert.equal(positiveEnterStatus(start,{ ...end,submitted:false },key,null),'PRODUCT_BUG_REPRODUCED');
  assert.equal(positiveEnterStatus(start,{ ...end,section:'Tổng quan' },key,30),'PRODUCT_BUG_REPRODUCED');
});

test('V2 · giữ nguyên 1 → Enter từ sidebar, palette và BODY trước các ca IME, trả focus sau khi đo', async t => {
  const timeout = t.mock.method(timers,'setTimeout',async () => {});
  syncBuiltinESMExports();
  t.after(() => { timeout.mock.restore(); syncBuiltinESMExports(); });
  for (const [followOption, failIme] of [[false,false],[true,false],[true,true]]) {
    const steps = [], presses = [], restored = [];
    let options, listener, changed, clock = 0;
    const window = {
      addEventListener(_,fn) { listener = fn; },
      removeEventListener() { listener = null; },
    };
    const document = { querySelector:() => ({ ariaLabel:'Bàn học' }), querySelectorAll:() => options };
    const el = (tagName,cls,ariaLabel) => ({
      tagName, classList:[cls], ariaLabel, closest:() => !!ariaLabel, matches:() => false, isConnected:true,
      blur() { document.activeElement = document.body; },
      focus() { document.activeElement = this; restored.push(this); },
      dispatchEvent(e) { listener(e); },
    });
    document.body = el('BODY');
    const sidebar = el('BUTTON','nav','Bàn học'), main = el('MAIN','main-stage');
    const open = focus => {
      options = [el('BUTTON','option-btn'),el('BUTTON','option-btn')];
      document.activeElement = focus;
    };
    const evaluate = (fn,arg) => runInNewContext('(' + fn + ')(arg)',{
      arg, document, window, performance:{ now:() => clock },
      KeyboardEvent:class { constructor(_,init) { Object.assign(this,init,{ isTrusted:false }); } },
      MutationObserver:class {
        constructor(fn) { this.fn = fn; }
        observe() { changed = this.fn; }
        disconnect() { changed = null; }
      },
    });
    const locator = name => ({
      first() { return this; }, filter() { return this; }, waitFor() {}, fill() {}, isVisible:() => false,
      click() {
        if (name.includes('Bàn học')) open(sidebar);
        if (name.includes('role=option')) open(main);
      },
    });
    const keydown = keyCode => listener({ key:'Enter', keyCode, isTrusted:true, isComposing:false });
    const page = {
      locator, getByRole(role,opts) { checkRole(role,opts.name); return locator(opts.name); }, getByText:locator, evaluate,
      evaluateHandle:fn => {
        const saved = evaluate(fn);
        return { evaluate:f => f(saved), dispose:() => assert.equal(document.activeElement,saved) };
      },
      screenshot() {}, waitForFunction:async fn => assert.ok(evaluate(fn)),
      context:() => ({ newCDPSession:() => ({
        send(_,args) {
          if (failIme) throw new Error('CDP');
          if (args.type === 'rawKeyDown') keydown(args.windowsVirtualKeyCode);
        }, detach() {},
      }) }),
      keyboard:{ press(key) {
        if (key === 'Control+k') return;
        presses.push([key,document.activeElement]);
        if (key === '1') {
          options[0].ariaChecked = 'true';
          if (followOption) document.activeElement = options[0];
        } else {
          keydown(13);
          if (options[0].ariaChecked) {
            for (const option of options) option.disabled = true;
            clock += 175;
            changed();
          }
        }
      } },
    };
    const result = enter(page,{ step:(name,data) => steps.push({ name,...data }), shot() {} });
    if (failIme) await assert.rejects(result,/Thiếu bằng chứng Enter/);
    else assert.equal(await result,false);
    assert.deepEqual(steps.slice(0,3).map(s => s.name),['sidebar','palette','body']);
    for (const [i,focus] of [sidebar,main,document.body].entries()) {
      const [digit,submit] = presses.slice(i*2,i*2+2);
      assert.equal(digit[0],'1');
      assert.equal(digit[1],focus);
      assert.equal(submit[0],'Enter');
      if (followOption) assert.equal(submit[1].classList[0],'option-btn');
      else assert.equal(submit[1],focus);
      assert.equal(steps[i].ready.focus,steps[i].selected.focus);
      assert.equal(steps[i].event.focus,steps[i].ready.focus);
      assert.equal(steps[i].ms,175);
    }
    assert.equal(steps.length,12);
    for (const s of steps) {
      assert.equal(s.status,failIme && s.name.endsWith('-ime-229') ? 'NOT_TESTED' : 'PASS');
    }
    assert.equal(steps.filter(s => s.source === 'synthetic-dom' && s.event.isComposing).length,3);
    assert.equal(restored.length,6);
    for (let i = 0; i < restored.length; i += 2) assert.equal(restored[i],restored[i+1]);
    assert.equal(changed,null);
    assert.equal(listener,null);
  }
});

test('CDP · nhận diện EXE tự quản profile qua dấu legacy-prefs', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'ash-profile-'));
  t.after(() => fs.rmSync(dir,{ recursive:true,force:true }));
  const exe = path.join(dir,'stub.bin');
  for (const [data,expected] of [['legacy',false],['\0legacy-prefs\0',true]]) {
    fs.writeFileSync(exe,data);
    assert.equal(ownsWebviewProfile(exe),expected);
  }
});

test('Windows · dùng cwd bản sao, chỉ đặt cờ CDP và hồ sơ cho tiến trình con', () => {
  const parent = { Path: 'test', WebView2_Additional_Browser_Arguments: 'old', WEBVIEW2_USER_DATA_FOLDER: 'old' };
  const opts = launchOptions('copy', 'copy/webview', 9333, parent);
  assert.equal(opts.cwd, 'copy');
  assert.equal(opts.stdio[2], 'pipe');
  assert.deepEqual(opts.env, { Path: 'test', WEBVIEW2_USER_DATA_FOLDER: 'copy/webview',
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9333' });
  assert.equal(parent.WEBVIEW2_USER_DATA_FOLDER, 'old');
  assert.equal(parent.WebView2_Additional_Browser_Arguments, 'old');
  for (const method of ['policy-hkcu', 'tauri-config']) assert.deepEqual(launchOptions('copy', 'copy/webview', 9333, parent, method).env,
    { Path: 'test', WEBVIEW2_USER_DATA_FOLDER: 'copy/webview' });
  // #123: bản tự quản data/webview + WebView ẩn legacy-prefs — không ép (và xóa) WEBVIEW2_USER_DATA_FOLDER kế thừa.
  assert.deepEqual(launchOptions('copy', null, 9333, parent, 'tauri-config').env, { Path: 'test' });
});

test('QA EXE · chỉ phủ mảng windows, giữ cấu hình và mặc định wry kể cả autoplay', () => {
  const main = { label: 'main', create: false, width: 1280, useHttpsScheme: true };
  const other = { label: 'other', additionalBrowserArgs: '--custom' };
  const config = { identifier: 'test', version: '0.3.0', app: { security: { csp: 'test' }, windows: [main, other] } };
  const before = structuredClone(config);
  assert.deepEqual(qaOverlay(config, 9444), { app: { windows: [
    { ...main, additionalBrowserArgs: '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection ' +
      '--autoplay-policy=no-user-gesture-required --remote-debugging-port=9444' },
    { ...other, additionalBrowserArgs: '--custom --remote-debugging-port=9444' },
  ] } });
  assert.deepEqual(config, before);
  assert.throws(() => qaOverlay(qaOverlay(config, 9444), 9333), Missing);
  for (const port of [0, 65536, 1.5]) assert.throws(() => qaOverlay(config, port), Missing);
});

test('QaExe · ràng buộc thư mục, SHA, cổng và marker của bản sao', t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-qa-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, 'c3bde5e-cdp');
  fs.mkdirSync(dir);
  const exe = path.join(dir, 'ash-app.exe');
  assert.match(requiresQaExe(dir).skip, /Thiếu bản dựng/);
  fs.writeFileSync(exe, 'fixture');
  assert.equal(requiresQaExe(dir).skip, false);
  const build = { exeKind: 'qa-cdp-build', refSha: 'c3bde5e' + 'a'.repeat(33), port: 9444,
    version: '0.3.0', exeSha256: sha256(exe) };
  const manifest = { ...build, pdfiumSha256: pdfiumHash, overlay: qaOverlay({ app: { windows: [{}] } }, 9444) };
  const file = path.join(dir, 'build.json');
  save(file, manifest);
  assert.deepEqual(readQaBuild(dir, base), { dir, ...build });
  assert.throws(() => readQaBuild(dir), /qa-builds/);
  for (const bad of [{ refSha: 'b'.repeat(40) }, { port: 9333 }, { exeSha256: '' }, { pdfiumSha256: '' }]) {
    save(file, { ...manifest, ...bad });
    assert.throws(() => readQaBuild(dir, base), Missing);
  }
  fs.writeFileSync(path.join(dir, 'ash-project-root.txt'), dir);
  assert.throws(() => marker(dir, base, build.exeSha256), /Marker/);
  assert.throws(() => marker(dir, dir), /SHA-256 EXE/);
  fs.writeFileSync(path.join(dir, 'pdfium.dll'), 'wrong');
  assert.throws(() => marker(dir, dir, build.exeSha256), /PDFium/);
  fs.writeFileSync(exe, 'changed');
  assert.throws(() => marker(dir, dir, build.exeSha256), /SHA-256 EXE/);
});

test('PowerShell · -QaExe truyền nguyên thư mục cho V2,V5 trên win, không bật policy',
  { skip: process.platform !== 'win32' }, () => {
    const result = command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', String.raw`
      function node { $global:LASTEXITCODE = 0; $args | ConvertTo-Json -Compress }
      & .\run-qa.ps1 -Cases V2,V5 -Targets win -QaExe 'D:\qa path\c3bde5e-cdp'
    `], { cwd: qaDir });
    const args = JSON.parse(result);
    assert.deepEqual(args.slice(1, 3), ['V2,V5', 'win']);
    assert.deepEqual(args.slice(5), [String.raw`--qa-exe=D:\qa path\c3bde5e-cdp`]);
  });

test('QaExe · prepare chọn EXE và DLL cùng bản, vẫn kiểm marker trước khi sao chép',
  { skip: process.platform !== 'win32' }, () => {
    const output = command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', String.raw`
      function Get-Content { param($LiteralPath, [switch]$Raw, $Encoding)
        if ($LiteralPath -ne "$source\ash-project-root.txt") { throw 'unexpected marker' }
        if ($bad) { return 'wrong' }
        "$qa\qa-root"
      }
      function Get-Process {}
      function Get-Item { [pscustomobject]@{ VersionInfo = @{ ProductVersion = '0.3.0' } } }
      function New-Item {}
      function Copy-Item { param($LiteralPath, $Destination)
        if ($Destination -ne "D:\Dev\anesthesia-study-hub\artifacts\qa-work\rm00-$Id") { throw 'wrong destination' }
        $LiteralPath
        throw 'stop before extracting'
      }
      foreach ($bad in $true,$false) {
        try { & .\prepare.ps1 ('a' * 36) -Build 'c3bde5e-cdp' -Version '0.3.0' }
        catch { $_.Exception.Message }
      }
    `], { cwd: path.join(qaDir, 'windows') });
    const dir = path.join(builds, 'c3bde5e-cdp');
    assert.deepEqual(output.split(/\r?\n/), ['QA marker mismatch', path.join(dir, 'ash-app.exe'),
      path.join(dir, 'pdfium.dll'), 'stop before extracting']);
  });

for (const short of ['c3bde5e', 'b9a98e9']) {
  const dir = path.join(builds, short + '-cdp');
  test('QaExe · xác minh EXE và PDFium đã build ' + short, requiresQaExe(dir), () => {
    const build = readQaBuild(dir);
    marker(dir, qa + '/qa-root', build.exeSha256);
    assert.ok(fs.readFileSync(path.join(dir, 'ash-app.exe')).includes('--remote-debugging-port=' + build.port));
  });
}

test('CDP · chỉ chấp nhận đúng cổng của WebView2 con, gợi ý policy khi env bị bỏ qua',
  { skip: process.platform !== 'win32' }, () => {
    const status = command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', String.raw`
      $ErrorActionPreference = 'Stop'
      function Get-Process { [pscustomobject]@{ Path='stub' } }
      function Get-CimInstance {
        param($Filter)
        if ($Filter -ne "ParentProcessId=17 AND Name='msedgewebview2.exe'") { throw 'wrong filter' }
        foreach ($c in @($cmd)) { [pscustomobject]@{ CommandLine=$c } }
      }
      foreach ($cmd in 'web --remote-debugging-port=93330','web --no-sandbox','web "--remote-debugging-port=9333"') {
        & .\probe.ps1 -CheckPort -AppId 17 -Port 9333 -Exe stub -WaitSeconds 0
      }
      # #123: WebView2 ẩn legacy-prefs (không cổng) đứng trước cửa sổ main có cổng.
      $cmd = @($null, 'web --user-data-dir=legacy', 'web --type=renderer', 'web --user-data-dir=data\webview --remote-debugging-port=9333')
      & .\probe.ps1 -CheckPort -AppId 17 -Port 9333 -Exe stub -WaitSeconds 0
      $cmd = @($null, 'web --type=renderer')
      & .\probe.ps1 -CheckPort -AppId 17 -Port 9333 -Exe stub -WaitSeconds 0
      function Get-Process { return $null }
      & .\probe.ps1 -CheckPort -AppId 17 -Port 9333 -Exe stub -WaitSeconds 0
    `], { cwd: path.join(qaDir, 'windows') });
    assert.deepEqual(status.split(/\r?\n/), ['ignored','ignored','ready','ready','missing','exited']);
    assert.throws(() => checkPortFlag('missing','env'), /sau 15 s/);
    assert.throws(() => checkPortFlag('exited','env'), /thoát trước/);
    assert.throws(() => checkPortFlag('ignored', 'env'), e => e instanceof Missing &&
      e.message === 'webview2 bỏ qua WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS; thử -CdpViaPolicy');
    assert.throws(() => checkPortFlag('ignored', 'policy-hkcu'), /policy HKCU/);
    assert.throws(() => checkPortFlag('ignored', 'tauri-config'), /EXE QA/);
  });

test('CDP · probe quét nhiều lần đến hết hạn hoặc EXE dừng sau khi đã thấy WebView',
  { skip:process.platform !== 'win32' }, () => {
    const out = command('powershell.exe',['-NoProfile','-NonInteractive','-Command',String.raw`
      function Get-Process {
        $global:passes++
        if (!$leave -or $global:passes -eq 1) { [pscustomobject]@{ Path='stub' } }
      }
      function Get-CimInstance {
        if ($leave) { [pscustomobject]@{ CommandLine='web --user-data-dir=legacy' } }
      }
      foreach ($leave in $false,$true) {
        $global:passes = 0
        & .\probe.ps1 -CheckPort -AppId 17 -Port 9333 -Exe stub -WaitSeconds 1
        if ($global:passes -lt 2) { throw 'probe did not retry' }
      }
    `],{ cwd:path.join(qaDir, 'windows') });
    assert.deepEqual(out.split(/\r?\n/),['missing','exited']);
  });

test('CDP · mock HKCU phục hồi khi thành công, lỗi, EOF và chặn ash-app đang chạy',
  { skip: process.platform !== 'win32', timeout: 30000 }, async () => {
    const start = sample => port => spawn('powershell.exe', ['-NoProfile','-NonInteractive','-File',
      './policy-mock.ps1', sample, String(port)], { cwd: path.join(qaDir, 'windows'), windowsHide: true });
    const launch = () => 'launched';
    for (const sample of ['absent','empty','other-value','other-key']) {
      assert.equal(await withCdpPolicy(9333, launch, start(sample)), 'launched');
    }
    await assert.rejects(withCdpPolicy(9333, () => { throw new Error('launch failed'); }, start('existing')),
      /launch failed/);
    await assert.rejects(withCdpPolicy(9333, () => assert.fail('đã mở app'), start('busy')),
      /Đã có ash-app.exe đang chạy/);
    await assert.rejects(withCdpPolicy(9333, launch, start('restore-error')),
      e => !(e instanceof Missing) && /khôi phục policy HKCU/.test(e.message));
    // Mô phỏng Node mất kết nối đột ngột, không chạy finally bên JS.
    const interrupted = start('existing')(9333);
    const closed = once(interrupted, 'close');
    assert.equal((await once(interrupted.stdout, 'data'))[0].toString().trim(), 'READY');
    interrupted.stdin.destroy();
    assert.deepEqual(await closed, [0, null]);
  });

const fakeChild = () => ({ exitCode: null, signalCode: null, stderr: new PassThrough() });
test('CDP · tránh cổng bận, chỉ nhận đúng trang Tauri từ /json/list trên loopback', async t => {
  const calls = [];
  const server = http.createServer((req, res) => {
    calls.push(req.url);
    if (calls.length === 1) return res.writeHead(403).end();
    if (calls.length === 2) return res.end('invalid JSON');
    const url = calls.length === 3 ? 'https://tauri.localhost.example/' : 'https://tauri.localhost/';
    res.end(JSON.stringify([{ url }]));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address();
  assert.notEqual(await freePort(port), port);
  await assert.rejects(freePort(port, false), /cố định/);
  await assert.rejects(listTargets(port, 2000), /HTTP 403/);
  await assert.rejects(listTargets(port, 2000), /Sai JSON CDP/);
  await waitForTauri(fakeChild(), port, listTargets, async () => {});
  assert.deepEqual(calls, Array(4).fill('/json/list'));
});

test('CDP · thoát sớm ghi mã và stderr đã lọc, hết hạn giữ lỗi cuối', async t => {
  const child = fakeChild();
  await assert.rejects(waitForTauri(child, 9333, async () => {
    child.stderr.write('WebView failed D:\\Users\\qa\\test');
    child.exitCode = 7;
    return [];
  }, async () => {}), e => e instanceof Missing && /exit 7 .*stderr: WebView failed <path>/.test(e.message));
  t.mock.timers.enable({ apis: ['Date'], now: 1 });
  const stuck = fakeChild();
  await assert.rejects(waitForTauri(stuck, 9333, async () => {
    stuck.stderr.write('authorization: private');
    throw Object.assign(new Error(), { code: 'ECONNREFUSED' });
  }, async () => t.mock.timers.tick(45000)), /45 s .*9333\/json\/list .*ECONNREFUSED .*stderr: <đã ẩn>/);
});

test('PowerShell 5.1 · lỗi kiểm tra listener và WMI đều dừng trước khi gắn CDP',
  { skip: process.platform !== 'win32' }, () => {
    for (const source of ['Get-NetTCPConnection', 'Get-CimInstance']) {
      const output = command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
        $ErrorActionPreference = 'Stop'
        function Get-Process { [pscustomobject]@{ Path='stub'; MainWindowHandle=[IntPtr]1 } }
        function Get-NetTCPConnection {
          if ('${source}' -eq 'Get-NetTCPConnection') { throw 'denied' }
          [pscustomobject]@{ LocalAddress='127.0.0.1'; OwningProcess=42 }
        }
        function Get-CimInstance { throw 'denied' }
        try { & .\\probe.ps1 -AppId 1 -Port 9333 -Exe stub -Profile fake }
        catch { $_.Exception.Message }
      `], { cwd: path.join(qaDir, 'windows') });
      assert.match(output, new RegExp('^' + source + ' .*denied'));
    }
  });

test('PowerShell 5.1 · chỉ mặc định 100% khi thiếu khóa hoặc giá trị', { skip: process.platform !== 'win32' }, () => {
  // Thay cmdlet trong tiến trình con, không đọc registry hoặc mở cửa sổ.
  const output = command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    function Get-ItemProperty {
      switch ($sample) {
        'no-key' { throw [System.Management.Automation.ItemNotFoundException]::new() }
        'no-value' { return [pscustomobject]@{} }
        'denied' { throw [UnauthorizedAccessException]::new() }
        default { return [pscustomobject]@{ TextScaleFactor = $sample } }
      }
    }
    $rows = foreach ($sample in 'no-key','no-value',125,0,'denied') {
      try { & .\\text-scale.ps1 } catch { $_.Exception.GetType().Name }
    }
    ConvertTo-Json -InputObject $rows -Compress
  `], { cwd: path.join(qaDir, 'windows') });
  const absent = { fontScale: 1, textScaleSource: 'default-absent' };
  assert.deepEqual(JSON.parse(output), [absent, absent, { fontScale: 1.25, textScaleSource: 'registry' },
    'RuntimeException', 'UnauthorizedAccessException']);
});

test('adb lỗi · giữ cả hai luồng, xóa serial trước khi giới hạn độ dài', () => {
  const target = 'usb-test-001';
  const fake = String.raw`
    console.error('\r\nadb: usb-test-001 offline\r\nretry emulator-9999');
    console.log('detail usb-test-001 D:\\Users\\qa\\file');
    process.exitCode = 1;
  `;
  assert.throws(() => command(process.execPath, ['-e', fake], {
    failure: result => adbFailure(['shell','getprop','sys.boot_completed'], target, result),
  }), err => {
    assert.ok(!(err instanceof Missing));
    const reason = clean(err);
    assert.match(reason, /exit 1 · stderr: adb: <target> offline · retry <avd> · stdout: detail <target> <path>/);
    assert.doesNotMatch(reason, /usb-test|9999|Users|[\r\n]/);
    return true;
  });
  const failed = stdout => clean(adbFailure(['wait-for-device'], target, { status: 1, stdout }));
  assert.match(failed('only stdout'), /stderr: <trống> · stdout: only stdout/);
  assert.match(failed(''), /wait-for-device exit 1 · stderr: <trống> · stdout: <trống>/);
});

test('V10 · chờ idle, bỏ cây WebView trống rồi đọc đúng XML mới qua exec-out', async () => {
  const files = [], removed = [], waits = [];
  const node = `<node package="${pkg}" class="android.widget.Button" text="Điểm yếu" bounds="[0,0][1,1]"/>`;
  const adb = args => {
    const file = args.at(-1);
    if (args[1] === 'rm') return removed.push(file);
    if (args[1] === 'uiautomator') {
      assert.deepEqual(args.slice(0, 3), ['shell','uiautomator','dump']);
      assert.match(file, /^\/sdcard\/ash_ui_[\da-f-]+\.xml$/);
      files.push(file);
      if (files.length === 1) throw adbFailure(args, 'emulator-9999',
        { status: 1, stderr: 'ERROR: could not get idle state.' });
      return 'UI hierchary dumped to: ' + file;
    }
    assert.deepEqual(args, ['exec-out','cat',files.at(-1)]);
    return Buffer.from(`<hierarchy>${files.length === 2 ? '' : node.repeat(5)}</hierarchy>`);
  };
  assert.equal((await dumpUi(adb, pkg, ms => waits.push(ms)))[0].label, 'Điểm yếu');
  assert.deepEqual(waits, [1500,1500]);
  assert.equal(new Set(files).size, 3);
  assert.deepEqual(removed, files);
});

test('dump · exit 137 chỉ nhận stdout dumped to và XML hợp lệ từ đúng tệp mới', async () => {
  const node = `<node package="${pkg}" class="Button" text="Lưu thẻ" bounds="[0,0][1,1]"/>`;
  const xml = '<hierarchy>' + node.repeat(5) + '</hierarchy>';
  const files = [], removed = [], waits = [];
  let reads = 0;
  const adb = args => {
    const file = args.at(-1);
    if (args[1] === 'rm') return removed.push(file);
    if (args[1] === 'uiautomator') {
      files.push(file);
      const message = Buffer.from('UI hierchary dumped to: ' + file);
      throw adbFailure(args, 'avd', { status: 137, stderr: message, stdout: files.length === 1 ? '' : message });
    }
    assert.deepEqual(args, ['exec-out','cat',files.at(-1)]);
    assert.ok(files.length > 1, 'Không tin thông báo chỉ có trong stderr');
    reads++;
    return Buffer.from(files.length === 2 ? xml.replace('</hierarchy>', '<node></hierarchy>') : xml);
  };
  assert.equal((await dumpUi(adb, pkg, ms => waits.push(ms)))[0].label, 'Lưu thẻ');
  assert.deepEqual(waits, [1500,1500]);
  assert.equal(reads, 2);
  assert.equal(new Set(files).size, 3);
  assert.deepEqual(removed, files);
});

test('dump · exit 137 nhưng không đọc được XML thì thử ba lần, mã lỗi khác vẫn dừng', async () => {
  let status = 137, removed = 0;
  const adb = args => {
    if (args[1] === 'rm') return removed++;
    if (args[1] === 'cat') throw adbFailure(args, 'avd', { status: 1, stderr: 'No such file' });
    throw adbFailure(args, 'avd', { status, stdout: 'UI hierchary dumped to: ' + args.at(-1) });
  };
  await assert.rejects(dumpUi(adb, pkg, () => {}), e => e instanceof Missing && /3 lần.*No such file/.test(e.message));
  assert.equal(removed, 3);
  status = 2;
  await assert.rejects(dumpUi(adb, pkg, () => {}), /exit 2/);
  assert.equal(removed, 4);
});

test('V10 · exit 0 nhưng thiếu XML, giữ stderr đã lọc và không đọc tệp cũ', async () => {
  let count = 0;
  const adb = (args, binary, timeout, capture) => {
    if (args[1] === 'rm') return;
    assert.equal(args[1], 'uiautomator');
    count++;
    capture(diagnostic('ERROR: could not get idle state. emulator-9999 qa@example.org <node text="private"/>'));
    return '';
  };
  await assert.rejects(dumpUi(adb, pkg, () => {}), e => e instanceof Missing &&
    /3 lần .*stderr: ERROR: could not get idle state/.test(e.message) && !/private|9999|example/.test(e.message));
  assert.equal(count, 3);
});

test('AVD · hết hạn cold boot vẫn giữ lý do adb, lỗi khởi tạo dừng ngay', async t => {
  const target = 'emulator-9999';
  const fail = args => { throw adbFailure(args, target, { error: { code: 'ENOENT' } }); };
  await assert.rejects(waitForBoot(fail, () => {}), /wait-for-device ENOENT/);
  t.mock.timers.enable({ apis: ['Date'], now: 1 });
  const timeout = args => { throw adbFailure(args, target, { error: { code: 'ETIMEDOUT' }, stderr: 'waiting' }); };
  await assert.rejects(waitForBoot(timeout, () => {}, async ms => t.mock.timers.tick(ms)),
    /240 s .*wait-for-device ETIMEDOUT · stderr: waiting/);
  assert.ok(Date.now() >= 240000);
});

test('AVD · đợi lại sau offline, chỉ sẵn sàng khi boot_completed là 1', async () => {
  const calls = [];
  const adb = (args, binary, timeout) => {
    assert.ok(timeout > 0 && timeout <= 10000);
    calls.push(args.join(' '));
    if (calls.length === 1) throw adbFailure(args, 'emulator-9999', { status: 1, stderr: 'offline' });
    return calls.length === 4 ? '1' : '0';
  };
  await waitForBoot(adb, () => {}, async () => {});
  assert.deepEqual(calls, ['wait-for-device','wait-for-device','shell getprop sys.boot_completed','shell getprop sys.boot_completed']);
});

test('PowerShell · DKA mặc định 20, HEAP 5, tôn trọng -Repeat và giữ mặc định V9',
  { skip: process.platform !== 'win32' }, () => {
    for (const [options, expected] of [['IME','1'],['COLD-START','1'],['AX','25'],['AXPRIME','25'],['HEAP','5'],['HEAP -Repeat 7','7'],['DKA','20'],['DKA -Repeat 1','1'],['DKA -Repeat 50','50'],['V9','1']]) {
      const result = command('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
        'function node { $global:LASTEXITCODE = 0; $args | ConvertTo-Json -Compress }; ' +
        '& .\\run-qa.ps1 -Targets avd -Cases ' + options], { cwd: qaDir });
      assert.deepEqual(JSON.parse(result).slice(1,4), [options.split(' ')[0],'avd',expected]);
    }
  });

test('PowerShell · -Apk giữ đường dẫn có khoảng trắng và Repeat 20',
  { skip: process.platform !== 'win32' }, () => {
    const output = command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', String.raw`
      function node { $global:LASTEXITCODE = 0; $args | ConvertTo-Json -Compress }
      & .\run-qa.ps1 -Cases V9,DIAG-EXIT -Targets avd -Repeat 20 -Apk 'D:\qa build\RM-02.apk' -AppId app.anesthesiastudyhub.rs.w4qa -Seed -SymDir 'D:\qa sym'
    `], { cwd: qaDir });
    const args = JSON.parse(output);
    assert.deepEqual(args.slice(1, 4), ['V9,DIAG-EXIT','avd','20']);
    assert.deepEqual(args.slice(5), [String.raw`--apk=D:\qa build\RM-02.apk`, '--app-id=' + qaPkg,
      '--seed', String.raw`--sym-dir=D:\qa sym`]);
  });

test('AVD · APK chỉ cài đè trên AVD audit đúng PID, API, gói, SHA và đối chiếu versionCode', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-qa-'));
  const file = path.join(dir, 'RM 02.apk');
  fs.writeFileSync(file, 'fixture');
  t.after(() => { fs.unlinkSync(file); fs.rmdirSync(dir); });
  const flags = ['--apk=' + file, '--app-id=' + qaPkg], avd = new Set(['avd']);
  const cert = '01bdc24d332e52e6830bac31fcec2890cbdab641777d2b85c7971deed4b8e5a8';
  const signer = 'Signer #1 certificate SHA-256 digest: ' + cert;
  const badging = (name, code) => () => `package: name='${name}' versionCode='${code}' versionName='0.3.1'`;
  assert.equal(readApk([], avd), null);
  for (const target of [['win'],['avd','device'],['win','avd']]) {
    assert.throws(() => readApk(flags, new Set(target)), /Targets avd/);
  }
  assert.equal(avdOptions([], avd).appId, pkg);
  for (const f of [[flags[0]], ['--seed'], ['--app-id=' + pkg, '--seed'], ['--app-id=other'], [flags[1],flags[1]]]) {
    assert.throws(() => avdOptions(f, avd), /AppId/);
  }
  assert.throws(() => avdOptions(['--seed','--app-id=' + pkg], new Set(['device'])), /\.w4qa/);
  assert.throws(() => readApk(flags, avd, badging(pkg,3001)), /applicationId/);
  assert.throws(() => readApk(flags, avd, badging(qaPkg,0)), /versionCode/);
  for (const bad of ['', signer.replace('01bdc24d','b9ed6510'), signer + '\n' + signer]) {
    assert.throws(() => readApk(flags, avd, tool => tool === 'java.exe' ? bad : badging(qaPkg,3000)()), /chứng chỉ/);
  }
  const apk = readApk(flags, avd, (tool,args) => {
    if (tool === 'java.exe') {
      assert.deepEqual(args.slice(-3), ['verify','--print-certs',file]);
      return signer;
    }
    assert.equal(path.basename(tool), 'aapt2.exe');
    assert.deepEqual(args, ['dump','badging',file]);
    return badging(qaPkg,3001)();
  });
  assert.deepEqual(apk, {
    file, applicationId: qaPkg, versionCode: 3001, apkSha256: sha256(file), certificateSha256: cert,
    apkRefSha: null, apkBuild: null, apkAbi: null,
    apkBuildWarning: 'Thiếu tệp build-<sha7>.json hoặc build.json cạnh APK; không suy đoán refSha',
  });
  // Kiểm tra đọc build-<sha7>.json (mảng) và build.json (object), không suy đoán khi lệch SHA.
  const refSha = '7381d7b7b9b1f45915f666b775db8122c563b0be';
  const namedApk = path.join(path.dirname(file), '7381d7b-w4qa-x86_64.apk');
  fs.copyFileSync(file, namedApk);
  const hashNamed = sha256(namedApk);
  const metaArray = path.join(path.dirname(file), 'build-7381d7b.json');
  fs.writeFileSync(metaArray, JSON.stringify([{ refSha, apkSha256: hashNamed, abi: 'x86_64' }]));
  const okArray = readApkBuildMeta(namedApk, hashNamed);
  assert.deepEqual(okArray, { apkRefSha: refSha, apkBuild: metaArray, apkAbi: 'x86_64', apkBuildWarning: null });
  // Lệch SHA-256 -> cảnh báo, không suy đoán refSha.
  const mismatch = readApkBuildMeta(namedApk, '0'.repeat(64));
  assert.equal(mismatch.apkRefSha, null);
  assert.match(mismatch.apkBuildWarning, /không khớp/);
  // Xóa build-<sha7>.json, thử fallback build.json dạng object đơn.
  fs.rmSync(metaArray);
  const metaObj = path.join(path.dirname(file), 'build.json');
  fs.writeFileSync(metaObj, JSON.stringify({ refSha, apkSha256: hashNamed, abi: 'arm64-v8a' }));
  const okObj = readApkBuildMeta(namedApk, hashNamed);
  assert.deepEqual(okObj, { apkRefSha: refSha, apkBuild: metaObj, apkAbi: 'arm64-v8a', apkBuildWarning: null });
  fs.rmSync(metaObj);
  fs.rmSync(namedApk);
  const installs = [];
  function host({ name = 'ash_audit_v030', api = '35', code = 3001, owned = true, result = 'Success', build = apk } = {}) {
    let installed = false;
    return avdApp(args => {
      if (args[0] === 'emu') return name + '\r\nOK';
      if (args[0] === 'install') {
        installs.push(args);
        installed = true;
        return result;
      }
      if (args[1] === 'pm') {
        assert.ok(installed || !build);
        assert.equal(args.at(-1), qaPkg);
        return 'package:' + qaPkg;
      }
      if (args[1] === 'getprop') return api;
      assert.equal(args[1], 'dumpsys');
      return installed ? 'versionName=0.3.1 versionCode=' + code : 'versionName=0.3.0 versionCode=3000';
    }, () => owned, build, qaPkg);
  }
  assert.equal(host({ build: null }).info.versionCode, 3000);
  assert.throws(() => host({ name: 'other' }), /tên AVD/);
  assert.throws(() => host({ api: '36' }), /API AVD/);
  assert.throws(() => host({ owned: false }), /PID AVD/);
  assert.throws(() => host({ build: { ...apk, applicationId: pkg } }), Missing);
  assert.throws(() => host({ build: { ...apk, certificateSha256: 'b9ed6510' } }), Missing);
  assert.throws(() => avdApp(() => assert.fail(), () => true, apk), /w4qa/);
  assert.equal(installs.length, 0);
  assert.equal(host().info.versionCode, 3001);
  assert.deepEqual(installs, [['install','-r',file]]);
  assert.throws(() => host({ code: 3000 }), /versionCode/);
  assert.throws(() => host({ result: 'Failure' }), /thất bại/);
  fs.writeFileSync(file, 'changed');
  assert.throws(() => host(), /đã đổi/);
  assert.equal(installs.length, 3);
});

test('AVD · đúng gói, phiên bản và component audit, kiểm tra lại trước am start', () => {
  const calls = [];
  const adb = args => {
    calls.push(args.join(' '));
    return { pm: 'package:' + pkg + '.w4qa\r\npackage:' + pkg, dumpsys: 'versionName=0.3.0 versionCode=3000',
      getprop: '35', am: 'Status: ok' }[args[1]];
  };
  const host = app(adb, pkg);
  assert.equal(host.info.versionCode, 3000);
  startActivity(host.shell, host.name);
  assert.deepEqual(calls.slice(-2), ['shell pm list packages ' + pkg,
    'shell am start -W -n ' + pkg + '/' + pkg + '.MainActivity']);
  startActivity(host.shell, qaPkg);
  assert.deepEqual(calls.slice(-2), ['shell pm list packages ' + qaPkg,
    'shell am start -W -n ' + qaPkg + '/' + pkg + '.MainActivity']);
  startActivity(host.shell, qaPkg, false, { noHistory: true });
  assert.equal(calls.at(-1), 'shell am start -W -f 0x50000000 -n ' + qaPkg + '/' + pkg + '.MainActivity');
  assert.throws(() => startActivity(host.shell, qaPkg, true, { noHistory: true }), /AVD/);
});

test('AVD · thiếu gói dừng trước am, chỉ báo gói liên quan, không nuốt lỗi adb', () => {
  const wrong = 'package:unrelated\r\npackage:' + pkg + '.w4qa\r\nother output';
  assert.throws(() => app(() => wrong, pkg), e => e instanceof Missing &&
    e.message.includes('Thiếu gói QA ' + pkg) && e.message.endsWith('package:' + pkg + '.w4qa') &&
    !/unrelated|other output/.test(e.message));
  const fail = stderr => (...args) => {
    assert.equal(args[0], 'pm');
    throw adbFailure(['shell', ...args], 'emulator-9999', { status: 1, stderr });
  };
  assert.throws(() => startActivity(fail(''), pkg), e => e instanceof Missing && e.message.endsWith('<trống>'));
  assert.throws(() => startActivity(fail('offline'), pkg), e => !(e instanceof Missing) && /offline/.test(e.message));
});

test('NP05J · từ chối serial giả, trộn target và thiếu cờ xác nhận trên cả CLI lẫn transport', () => {
  const previous = process.env.ASH_QA_DEVICE;
  try {
    process.env.ASH_QA_DEVICE = 'mock-usb';
    assert.throws(() => device(true), DeviceGuardError);
    assert.throws(() => device(false), Missing);
    const run = spawnSync(process.execPath,[path.join(qaDir,'run.mjs'),'H-002','avd,DEVICE','1',
      'invalid-outdir','--device-confirmed'],{ windowsHide:true });
    assert.notEqual(run.status,0);
    assert.match(run.stderr.toString(), /chạy riêng/);
    const script = path.join(qaDir,'run-qa.ps1');
    const wrapper = spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
      "[Console]::OutputEncoding = [Text.Encoding]::UTF8; try { & '" + script.replaceAll("'","''") +
      "' -Targets win,device -DeviceConfirmed -OutDir invalid } catch { [Console]::WriteLine($_.Exception.Message); exit 7 }"],
    { windowsHide:true });
    assert.equal(wrapper.status,7);
    assert.match(wrapper.stdout.toString().trim(), /chạy riêng/);
  } finally {
    if (previous === undefined) delete process.env.ASH_QA_DEVICE;
    else process.env.ASH_QA_DEVICE = previous;
  }
});
test('common · root trỏ đúng gốc repo và qaDir trỏ đúng scripts/qa', () => {
  assert.equal(path.resolve(qaDir), path.join(root, 'scripts', 'qa'));
  assert.ok(fs.existsSync(path.join(root, 'package.json')));
  assert.ok(fs.existsSync(path.join(qaDir, 'run.mjs')));
});
test('PowerShell · build-qa-exe.ps1 gọi đúng windows/build-qa-exe.mjs kèm Port và Ref',
  { skip: process.platform !== 'win32' }, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-build-qa-ps1-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.copyFileSync(path.join(qaDir, 'build-qa-exe.ps1'), path.join(dir, 'build-qa-exe.ps1'));
    fs.mkdirSync(path.join(dir, 'windows'));
    fs.writeFileSync(path.join(dir, 'windows', 'build-qa-exe.mjs'),
      'console.log(JSON.stringify(process.argv.slice(2)));\n');
    const out = command('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
      path.join(dir, 'build-qa-exe.ps1'), '-Port', '9444', '-Ref', 'abc1234']);
    assert.deepEqual(JSON.parse(out), ['9444', 'abc1234']);
  });
test('PowerShell · build-qa-exe.ps1 chọn bản node.exe đầu tiên khi PATH có từ 2 bản trở lên',
  { skip: process.platform !== 'win32' }, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-build-qa-ps1-multi-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    fs.copyFileSync(path.join(qaDir, 'build-qa-exe.ps1'), path.join(dir, 'build-qa-exe.ps1'));
    fs.mkdirSync(path.join(dir, 'windows'));
    fs.writeFileSync(path.join(dir, 'windows', 'build-qa-exe.mjs'),
      'console.log(JSON.stringify({ execPath: process.execPath, args: process.argv.slice(2) }));\n');
    const extraBin = path.join(dir, 'extra-bin');
    fs.mkdirSync(extraBin);
    fs.writeFileSync(path.join(extraBin, 'node.exe'), '');
    const pathKey = Object.keys(process.env).find(k => k.toLowerCase() === 'path') || 'Path';
    const env = {
      ...process.env,
      [pathKey]: [path.dirname(process.execPath), extraBin, process.env[pathKey] || '']
        .filter(Boolean).join(path.delimiter),
    };
    const found = Number(command('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '@(Get-Command node.exe -CommandType Application).Count'], { env }));
    assert.ok(found >= 2, `Cần tối thiểu 2 node.exe trên PATH, nhận ${found}`);
    const out = command('powershell.exe', ['-NoProfile', '-NonInteractive', '-File',
      path.join(dir, 'build-qa-exe.ps1'), '-Port', '9555', '-Ref', 'multi123'], { env });
    const parsed = JSON.parse(out);
    assert.deepEqual(parsed.args, ['9555', 'multi123']);
    assert.equal(
      fs.realpathSync.native(parsed.execPath).toLowerCase(),
      fs.realpathSync.native(process.execPath).toLowerCase(),
    );
  });

test('từ chối đích audit cũ, kể cả bên dưới thư mục ảnh', () => {
  assert.throws(() => newRun(old, '1'.repeat(40), 'abcdef', '2026-12-18'), Missing);
  assert.throws(() => newRun(old + '/sub', '1'.repeat(40), 'abcdef', '2026-12-18'), Missing);
});
test('marker phải trỏ đúng thư mục QA', requiresQaExe(qa + '/app'), () => {
  assert.throws(() => marker(qa + '/app', qa + '/app'), Missing);
  marker(qa + '/app', qa + '/qa-root');
});
test('ẩn đích, tài khoản, giữ tỷ lệ màn hình', () => {
  assert.equal(clean('emulator-9999 768@100% D:\\Users\\qa\\x'), '<avd> 768@100% <path>');
});
test('FSRS đối chiếu lịch thật và đơn vị hiển thị', () => {
  const row = { minutes: 49 * 1440, due: 1, logDue: 1, days: 49, cardDays: 49 };
  assert.equal(matches('Tốt 4 tháng', row), false);
  assert.equal(matches('Tốt 2 tháng', row), true);
  assert.equal(matches('Tốt 2 tháng', { ...row, due: 2 }), false);
  assert.equal(matches('Tốt 2 tháng', { ...row, cardDays: 50 }), false);
  assert.throws(() => matches('Tốt', row), Missing);
  assert.throws(() => matches('3 · Tốt', row), Missing);
  assert.throws(() => matches('Dễ 1,5 năm', row), Missing);
});
test('V5 · chỉ chuyển câu khi tìm theo mã seed, kể cả Gia sư chưa có Câu tiếp', async () => {
  async function seek(layout, ids, offset = 0) {
    let index = 0;
    const advance = () => { index++; };
    const page = {
      locator(selector) {
        const current = index + 1 + offset;
        if (selector === '.study-desk[data-question-code]') return {
          waitFor() {}, getAttribute: key => { assert.equal(key, 'data-question-code'); return ids[index]; },
        };
        if (selector === 'footer.workbench-action-bar') return {
          getByRole(role, { name }) {
            assert.equal(role, 'button');
            assert.equal(name, 'Câu tiếp');
            return { first: () => ({ isVisible: () => layout === 'footer' && index + 1 < ids.length, click: advance }) };
          },
        };
        if (selector === '.workbench-subbar select.study-qpick') return {
          isVisible: () => layout === 'select', inputValue: () => String(current),
          locator: s => ({ count: () => Number(index + 1 < ids.length && s === `option[value="${current + 1}"]`) }),
          selectOption(value) { assert.equal(value, String(current + 1)); advance(); },
        };
        if (selector === '.workbench-subbar .study-qs') return {
          locator(s) {
            if (s.includes('aria-current')) return {
              isVisible: () => s.includes('[aria-current="step"]') && s.includes(`[aria-label^="Câu ${current}:"]`),
            };
            const target = layout === 'gap'
              ? `button.study-qs-gap[aria-label="Tới nhóm câu sau (câu ${current + 1})"]`
              : `button.study-qs-btn[aria-label^="Câu ${current + 1}:"]`;
            return { isVisible: () => index + 1 < ids.length && s.includes(target), click: advance };
          },
        };
        // Không cho phép chọn đáp án, nộp câu hoặc tiếp tục trước khi câu cũ biến mất.
        assert.equal(selector, `.study-desk[data-question-code="${ids[index - 1]}"]`);
        return { waitFor: options => assert.equal(options.state, 'hidden') };
      },
    };
    return seekTutorQuestion(page, 'QA-Q007');
  }
  const ids = ['QA-Q001', 'QA-Q010', 'QA-Q007', 'QA-Q002'];
  for (const layout of ['footer', 'strip', 'gap', 'select']) {
    assert.deepEqual(await seek(layout, ids), ids.slice(0, 3));
  }
  for (const layout of ['strip', 'select']) {
    await assert.rejects(seek(layout, ids, 1), /Sai vị trí/);
    await assert.rejects(seek(layout, ['QA-Q001']), /thiếu QA-Q007/);
    await assert.rejects(seek(layout, ['QA-Q001', 'QA-Q001']), /không hợp lệ hoặc lặp/);
    await assert.rejects(seek(layout, ['ngoài seed']), /không hợp lệ hoặc lặp/);
  }
});

test('V5 · làm tròn phút, giờ, ngày, tháng 30 ngày và năm 365 ngày', () => {
  for (const [minutes, label] of [
    [10, 'Lại 10 phút'], [90, 'Khó 2 giờ'], [1440, '3 · Tốt 1 ngày'],
    [45 * 1440 - 1, 'Tốt 1 tháng'], [45 * 1440, 'Tốt 2 tháng'],
    [547 * 1440, 'Dễ 1 năm'], [548 * 1440, 'Dễ 2 năm'],
  ]) {
    const days = Math.floor(minutes / 1440);
    const due = minutes * 60000;
    assert.equal(matches(label, { minutes, due, logDue: due, days, cardDays: days }), true, label);
  }
});
test('V5 · baseline chỉ báo lệch trên một đơn vị, RM-04 yêu cầu khớp sau làm tròn', () => {
  const saved = days => ({ minutes: days * 1440, days, cardDays: days, due: 1, logDue: 1 });
  assert.equal(matches('Tốt 12 ngày', saved(5), 1), false);
  assert.equal(matches('Dễ 12 ngày', saved(9), 1), false);
  assert.equal(matches('Tốt 4 tháng', saved(49), 1), false);
  assert.equal(matches('Dễ 4 tháng', saved(82), 1), true);
  assert.equal(matches('Dễ 4 tháng', saved(82)), false);
  assert.equal(matches('Tốt 1 ngày', saved(2), 1), true);
  assert.equal(matches('Tốt 1 ngày', saved(3), 1), false);
  assert.equal(matches('Tốt 1 ngày', { ...saved(1), due: 2 }, 1), false);
});
test('V5 · đối chiếu nhãn trước mỗi lần bấm với hai lượt audit Gia sư', offline, () => {
  for (const [file, expected] of [['run1-QA-Q001', [false, true]], ['run2-QA-Q007', [true, true]]]) {
    const { tutor } = JSON.parse(read(`_verify/data/V5-fsrs-labels-${file}.json`));
    const results = [3, 4].map(rating => {
      const before = rating === 3 ? tutor.barAfterSubmit : tutor.barAfterOverride3;
      const [row] = tutor[`dbAfterOverride${rating}`];
      assert.equal(row.ext, tutor.ext);
      assert.equal(row.rating, rating);
      return matches(before[rating - 1].text, {
        minutes: row.due_minus_review_days * 1440, days: row.sched_days, cardDays: row.card_sched,
        due: row.card_due_at, logDue: row.due_after_at,
      }, 1);
    });
    assert.deepEqual(results, expected);
  }
});
test('V5 · trạng thái RM-04 phải khớp mức, ngày ôn cục bộ, khoảng ôn và nguồn', () => {
  const due = new Date(2027, 1, 4, 0, 5).getTime();
  const row = { rating: 3, source: 'user_override', minutes: 5 * 1440, due, logDue: due, days: 5, cardDays: 5 };
  const text = 'Đã lưu: Tốt, ôn lại sau 5 ngày — Thứ Năm, 04/02/2027';
  const status = { state: 'idle', text };
  assert.equal(matchesStatus(status, row), true);
  for (const change of [null, { ...status, state: 'saving' }, { ...status, state: 'error' },
    { ...status, text: text.replace('Tốt', 'Dễ') }, { ...status, text: text.replace('5 ngày', '15 ngày') },
    { ...status, text: text.replace('04/02', '03/02') }]) {
    assert.equal(matchesStatus(change, row), false);
  }
  assert.equal(matchesStatus(status, { ...row, source: 'auto' }), false);
  assert.equal(matchesStatus(status, { ...row, logDue: due + 1 }), false);
  assert.equal(matchesStatus(status, { ...row, minutes: 1440 }), false);
  assert.equal(matchesStatus({ state: 'idle',
    text: 'Đã lưu (tự chấm): Lại, ôn lại sau 10 phút — 00:05, Thứ Năm, 04/02/2027' },
  { ...row, rating: 1, source: 'auto', minutes: 10, days: 0, cardDays: 0 }), true);
});
test('không tính giao nếu hai vùng tách theo trục x', () => {
  assert.equal(overlap([1,1,2,4], [3,1,4,4]), 0);
});
test('H-020 và Matrix · vẫn thu mẫu trên desktop có digitizer, chỉ nghiệm thu khi không cảm ứng', () => {
  const mouse = { SM_DIGITIZER:0, SM_MAXIMUMTOUCHES:0, anyCoarse:false };
  for (const id of ['H-020','Matrix']) {
    for (const sample of [{ ...mouse, anyCoarse:true }, { ...mouse, SM_DIGITIZER:193, SM_MAXIMUMTOUCHES:10 }]) {
      const r = { id, env:{}, images:['ảnh'], pointerSamples:[mouse,sample,mouse] };
      assert.throws(() => acceptDesktop(r), e => e instanceof Missing && /máy báo digitizer/.test(e.message));
      assert.deepEqual(r.collection, { status:'PASS', images:1 });
      if (sample.SM_DIGITIZER) assert.equal(r.env.profile,'desktop-virtual-digitizer');
    }
    assert.doesNotThrow(() => acceptDesktop({ id, images:[], pointerSamples:[mouse] }));
    assert.throws(() => acceptDesktop({ id, images:[], pointerSamples:[] }), Missing);
  }
});

test('ma trận đủ ba theme và 3 ô Sao lưu', () => {
  const cells = matrix();
  assert.equal(cells.length, 36);
  assert.equal(cells.filter(x => x.screen === 'backup').length, 3);
  assert.ok(cells.every(x => !x.win));
});

function matrixHarness(t, missing) {
  // Bỏ thời gian chờ hiệu ứng UI, kể cả binding delay nhập từ common.mjs.
  const timeout = t.mock.method(timers, 'setTimeout', async () => {});
  syncBuiltinESMExports();
  t.after(() => { timeout.mock.restore(); syncBuiltinESMExports(); });
  const run = { matrix: matrix() }, copies = [], errors = [];
  const c = {
    step(name, data) { if (data?.reason) errors.push([name, data.reason]); },
    shot(name, events) { events.push(name); return 'Matrix-win/' + name + '.png'; },
  };
  const withSeed = async visit => {
    const events = [];
    copies.push(events);
    let mode;
    const getByRole = (role, { name }) => { checkRole(role, name); return locator(name); };
    const locator = name => ({
      getByRole(role, opts) {
        if (name === 'header.top-nav nav') {
          assert.equal(role, 'button');
          const label = { ivory:'OSCE', hybrid:'OSCE & Sổ tay', obsidian:'OSCE 99+, 119 đến hạn' }[mode];
          assert.deepEqual(['Sổ tay', label, 'OSCE khác'].filter(s => opts.name.test(s)), [label]);
          events.push('mở ' + label);
        }
        return getByRole(role, opts);
      },
      first() { return this; }, isVisible: () => name === 'Gia sư',
      fill() {}, press() {},
      click() {
        if (name === 'Sáng') mode = 'ivory';
        if (name === 'Giấy ngà') mode = 'hybrid';
        if (name === 'Thuần tối') mode = 'obsidian';
        if (name === 'Bắt đầu phiên Gia sư' || name === 'button.option-btn:enabled') events.push(name);
        if (name instanceof RegExp && name.test('Kiểm tra')) events.push('nộp');
      },
      waitFor() {
        if (name === 'main input[aria-label="Tìm trong Lưu đồ OSCE"]') events.push('đúng danh mục OSCE');
        if (mode === 'hybrid' && name === '.pdf-text-span' && missing === 'reader') throw new Missing('KHONG_LUU');
        if (name === 'button.option-btn:enabled' && missing === 'question') throw new Missing('Thiếu câu hỏi');
        if (name === '.option-card.is-done .option-rationale') {
          if (mode === 'hybrid' && missing === 'explanation') throw new Missing('Thiếu lời giải');
          events.push('thấy lời giải');
        }
      },
    });
    await visit({
      locator, getByRole, getByText: locator, evaluate: () => mode, screenshot: () => events,
      keyboard: { press: key => events.push(key) }, reload() {},
    });
  };
  return { cells: run.matrix, copies, errors, withSeed, step: c.step, capture: () => captureMatrix(c, run, withSeed) };
}

test('Axe-win · lỗi giữa Matrix vẫn đo tiếp, thiếu đúng một ô và trả mã 1', async t => {
  const h = matrixHarness(t, 'reader');
  const result = { key: 'Axe-win', id: 'Axe', axe: axeReport('win') };
  const run = { results: [result] }; // Không có run.matrix, không được kiểm ảnh khi có hàm đo.
  const files = new Map(), signals = new EventEmitter();
  t.mock.method(fs, 'mkdirSync', () => {});
  t.mock.method(fs, 'writeFileSync', (file, text) => files.set(path.basename(file), text));
  const cdp = { send: () => ({ result: { value: {
    viewport: { width: 1280, height: 820, dpr: 1 }, violations: [], incomplete: [],
  } } }) };
  const copy = (c, run, blocked, build, visit) => h.withSeed(page =>
    visit({ ...page, context: () => ({ newCDPSession: () => cdp }) }));
  await runWithSignals(run, async () => {
    await assert.rejects(runAxeWin({ result, folder: result.key, step: h.step }, run, false, {}, copy),
      e => e instanceof Missing && /35\/36/.test(e.message));
    result.status = 'NOT_TESTED';
  }, () => finishAxe('.', result), signals);
  assert.equal(signals.exitCode, 1);
  assert.equal(h.copies.length, 3);
  assert.deepEqual(h.errors, [['hybrid-library-incomplete', 'Chưa đến mốc đo Matrix']]);
  const missing = JSON.parse(files.get('hybrid-reader.json'));
  assert.equal(missing.status, 'NOT_TESTED');
  assert.equal(missing.counts, undefined);
  assert.equal(result.axe.tested, 35);
  assert.equal(JSON.parse(files.get('obsidian-explanation.json')).counts.A, 0);
});

test('Matrix Windows · seed riêng cho mỗi theme, chụp trước khi chọn và sau khi hiện lời giải', async t => {
  const h = matrixHarness(t);
  assert.equal(await h.capture(), false);
  assert.deepEqual(h.errors, []);
  assert.equal(h.copies.length, 3);
  for (const [i, mode] of ['ivory', 'hybrid', 'obsidian'].entries()) {
    const events = h.copies[i];
    assert.equal(events.filter(x => x === 'Control+k').length, 1);
    const osce = events.indexOf(mode + '-osce');
    assert.deepEqual(events.slice(osce - 2, osce), [
      'mở ' + ['OSCE', 'OSCE & Sổ tay', 'OSCE 99+, 119 đến hạn'][i], 'đúng danh mục OSCE',
    ]);
    assert.deepEqual(events.slice(-7), [mode + '-setup', 'Bắt đầu phiên Gia sư', mode + '-question',
      'button.option-btn:enabled', 'nộp', 'thấy lời giải', mode + '-explanation']);
  }
  for (const cell of h.cells) assert.equal(cell.win, `Matrix-win/${cell.theme}-${cell.screen}.png`);
});

test('Matrix Windows · thiếu lời giải không được tính đủ dù đã nộp, giữ các ô khác', async t => {
  const h = matrixHarness(t, 'explanation');
  await assert.rejects(h.capture(), /Thiếu ô trong ma trận Windows/);
  assert.deepEqual(h.errors, [['hybrid-explanation-incomplete', 'Thiếu lời giải']]);
  assert.deepEqual(h.cells.filter(x => !x.win).map(x => [x.theme, x.screen]), [['hybrid', 'explanation']]);
});

test('Matrix Windows · chưa thấy câu hỏi thì không nộp, giữ đủ 30 ô cũ', async t => {
  const h = matrixHarness(t, 'question');
  await assert.rejects(h.capture(), /Thiếu ô trong ma trận Windows/);
  assert.equal(h.cells.filter(x => x.win).length, 30);
  assert.ok(h.copies.every(events => !events.includes('nộp')));
  assert.deepEqual(h.errors, ['ivory', 'hybrid', 'obsidian'].map(mode => [mode + '-question-incomplete', 'Thiếu câu hỏi']));
});

test('V10 đối chiếu XML phoneL cũ, status bar từ nhật ký cũ', offline, () => {
  const xml = read('_data/android/ui-phoneL-dashboard-weakness-port-obsidian.xml');
  const nodes = parse(xml.toString(), pkg);
  assert.throws(() => measure(nodes, ''), Missing);
  assert.throws(() => parse(xml.toString(), pkg + '.w4qa'), Missing);
  const { px } = measure(nodes, 'mType=statusBars mFrame=[0,0][1080,66]');
  assert.deepEqual(px, { status: 33, filterSummary: [39,39], chipSummary: [44,44,44], chipFirst: [30,30,30] });
});
test('V9 nhận diện cặp ảnh cũ và đối chứng 15 s', offline, () => {
  for (const [name, expected] of [['t2-theme-ivory-applied-before-back','ivory'], ['t2-b-relaunch','dark'],
    ['t3-b-relaunch','ivory'], ['t8-theme-dark-async-before-back','dark']]) {
    assert.equal(classifyTheme(read('_verify/V9-' + name + '.png')), expected);
  }
});
function seedHarness({ empty, audit, missing, local = seedHash, remote = seedHash, busy, deny, owner = '10123' } = {}) {
  const run = { seedRestored:false, apkSha256:'a'.repeat(64), applicationId:qaPkg }, calls = [], shots = [];
  const node = (label, extra) => ({ label, visible: true, clickable: true, b: label, ...extra });
  const xml = stem => parse(read('_data/android/ui-phoneL-' + stem + '-port-obsidian.xml').toString(), pkg);
  const ack = node('Tôi đã đối chiếu số liệu', { cls: 'CheckBox' });
  const pre = audit ? xml('restore-preflight-zip-step1') : [
    node('Kiểm tra & xác nhận khôi phục dữ liệu'), node('ash_ui_audit_seed.zip'),
    node(missing === 'hash' ? 'aabbcc' : seedHash.slice(0,12)), empty ? node('Kho hiện tại trống') : ack,
    node('Xác nhận khôi phục', { clickable: !!empty }),
  ];
  const checked = pre.map(n => n.label === 'Xác nhận khôi phục' ? { ...n, clickable: true } : n);
  const home = [
    node('ASH', { cls: 'TextView', parent: 'Thanh tiêu đề di động', clickable: false }),
    node('Cài đặt', { parent: 'Thanh tiêu đề di động' }),
  ];
  const pages = [
    ...(audit ? [xml('settings-content-from-workbench'), xml('dashboard-seeded'), xml('more-sheet-open')] : [home]),
    [node('Đồng bộ & Sao lưu')], [node('Sao lưu')],
    [node('Khôi phục…'), node('other.zip'), node('Khôi phục',{ b:'wrong' }),
      node('ash_ui_audit_seed.zip'), node('Gồm PDF'), node('Khôi phục')],
    pre, ...(!empty ? [checked] : []),
    audit ? xml('restore-result-after-confirm') : [
      node('Cài đặt', { cls: 'Dialog', clickable: false }),
      node('Đóng Cài đặt', { cls: 'Button' }),
      node(missing === 'result' ? 'Đã khôi phục 6 tệp.' : 'Đã khôi phục 7 tệp.'),
    ],
    home,
  ];
  let index = 0, retry = true, uid = '2000';
  const a = {
    name: qaPkg, info: { width: 1080, height: 2400 },
    ownsPort:() => true, stopped:() => false, assertForeground() {},
    adb(args) {
      if (args[0] === 'emu') return 'ash_audit_v030';
      if (args[1] === 'getprop') return '35';
      if (args[0] === 'wait-for-device') return;
      if (args[0] === 'push') { calls.push(args); return; }
      calls.push(args[0]);
      if (args[0] === 'root' && !deny) uid = '0';
      if (args[0] === 'unroot') uid = '2000';
      return 'ok';
    },
    shell(cmd, file, ...args) {
      if (cmd === 'id') return uid;
      if (cmd === 'realpath') return file;
      if (cmd === 'stat') return owner;
      if (cmd === 'pm') return 'package:' + qaPkg + ' uid:10123';
      if (cmd.startsWith('if [ -e ')) return busy ? 'busy' : 'free';
      if (cmd === 'input') { assert.equal(uid,'2000'); return; }
      calls.push([cmd,file,...args]);
      if (cmd === 'sha256sum') return remote + '  ' + file;
    },
    start() { calls.push('start'); },
    dump() {
      assert.equal(uid,'2000');
      if (retry) { retry = false; throw new Missing('Chưa idle'); }
      return pages[index];
    },
    tapXY(b) { calls.push(b); index++; },
    png: () => 'ảnh lỗi',
  };
  const xmls = [];
  const c = { shot: (_,p) => shots.push(p), xml: (_,data) => xmls.push(data) };
  return { run, calls, shots, xmls, a, restore: () => restoreSeed(a, run, c, () => {}, () => local) };
}

test('Seed · chỉ khôi phục ZIP trong w4qa, trả UID trước lần dump đầu, retry và tick nếu cần', async () => {
  for (const empty of [false,true]) {
    const h = seedHarness({ empty });
    await h.restore();
    assert.equal(h.run.seedRestored,true);
    assert.equal(h.run.seedSha256,seedHash);
    assert.equal(h.run.seedAdbd.unrooted,true);
    const remote = '/data/user/0/' + qaPkg + '/files/ash_data/backups/ash_ui_audit_seed.zip';
    assert.deepEqual(h.calls, ['start','root',['push',seed,remote],['sha256sum',remote],
      ['chmod','600',remote],['chown','10123:10123',remote],['restorecon',remote],'unroot',
      'Cài đặt','Đồng bộ & Sao lưu','Sao lưu','Khôi phục', ...(!empty ? ['Tôi đã đối chiếu số liệu'] : []),'Xác nhận khôi phục','Đóng Cài đặt']);
    assert.equal(h.shots.length, 0);
  }
});

test('Seed · XML audit từ trang Cài đặt qua Thêm, preflight, banner rồi về Tổng quan', offline, async () => {
  const h = seedHarness({ audit: true });
  await h.restore();
  assert.deepEqual(h.calls.slice(-3,-1), [[143,1702,200,1760],[528,2167,957,2301]]);
  assert.equal(h.run.seedRestored, true);
});

test('Seed IME · unroot báo closed, kiểm lại UID trước khi thử lại hoặc chạm UI', async () => {
  for (const applied of [false,true]) {
    const h = seedHarness({ empty:true });
    const { adb, shell } = h.a;
    const trace = [];
    let attempts = 0;
    h.a.adb = args => {
      trace.push(args.join(' '));
      if (args[0] === 'unroot' && ++attempts === 1) {
        if (applied) adb(args);
        throw new Error('adb.exe unroot exit 1 · adb: unable to connect for unroot: closed');
      }
      return adb(args);
    };
    h.a.shell = (...args) => {
      trace.push(args.join(' '));
      return shell(...args);
    };
    await h.restore();
    assert.equal(h.run.seedRestored,true);
    assert.equal(h.run.seedAdbd.uidAfter,2000);
    assert.equal(h.run.seedAdbd.unrootAttempts,applied ? 1 : 2);
    assert.match(h.run.seedAdbd.unrootError,/closed/);
    assert.equal(attempts,applied ? 1 : 2);
    for (const [i,cmd] of trace.entries()) {
      if (cmd !== 'root' && cmd !== 'unroot') continue;
      const probe = ['wait-for-device','emu avd name','shell getprop ro.build.version.sdk','id -u'];
      assert.deepEqual(trace.slice(i+1,i+9),[...probe,...probe]);
    }
  }
});

test('Seed · chặn release, sai hash, thiếu preflight hoặc banner, lưu ảnh và trả HARNESS_ERROR', async () => {
  for (const options of [{ release: true }, { local: 'bad' }, { remote: 'bad' }, { missing: 'hash' }, { missing: 'result' }]) {
    const h = seedHarness(options);
    if (options.release) h.a.name = pkg;
    await assert.rejects(h.restore(), e => !(e instanceof Missing) && /^Seed · /.test(e.message));
    assert.deepEqual(h.shots, options.release || options.local ? [] : ['ảnh lỗi']);
    assert.equal(h.xmls.length,h.shots.length);
    assert.equal(h.run.seedRestored, false);
    if (options.release || options.local) assert.ok(!h.calls.includes('start'));
    if (options.remote) assert.equal(h.run.seedAdbd.unrooted,true);
    if (options.missing !== 'result') assert.ok(!h.calls.includes('Xác nhận khôi phục'));
  }
});

test('Seed · từ chối trước push nếu mất quyền, sai chủ, ZIP có sẵn, USB hoặc AVD lạ', async () => {
  for (const options of [{ busy:true },{ deny:true },{ owner:'10124' },{ usb:true },{ lost:true }]) {
    const h = seedHarness(options);
    h.a.usb = options.usb;
    h.a.ownsPort = () => !options.lost;
    await assert.rejects(h.restore(), /Seed ·/);
    assert.ok(!h.calls.some(c => c[0] === 'push'));
    if (options.usb || options.lost) assert.deepEqual(h.calls,[]);
    else assert.equal(h.run.seedAdbd.uidAfter,2000);
  }
});

const diagStack = '----- pid 442 at 2026-12-19 -----\n  #00 pc 0000000000000123 /apex/lib64/libc.so (fixture-private)';
const diagRecord = (name,pid = '442') => 'ApplicationExitInfo #0:\n timestamp=2026-12-19 01:01:01.500 pid=' +
  pid + ' realUid=10001\n process=' + name + ' reason=1 (EXIT_SELF) subreason=0\n description=fixture-private';

test('DIAG-EXIT · log QA vẫn không đủ khi stack sai hoặc không có bản ghi đúng lượt', async () => {
  const valid = diagRecord(qaPkg);
  for (const [stack,exit,reason] of [
    [' \r\n\t',valid,/debuggerd/], ['native stack\n #00 pc',valid,/debuggerd/],
    [diagStack.replace('pid 442','pid 441'),valid,/debuggerd/],
    [diagStack,'No records found',/exit-info/],
    [diagStack,diagRecord(pkg) + '\n' + diagRecord(qaPkg,'4423'),/exit-info/],
    [diagStack,valid.replace('2026-12-19','2026-12-18'),/exit-info/],
    [diagStack,valid.replace('01:01:01','01:01:10'),/exit-info/],
    [diagStack,valid.replace('reason=1','unknown'),/exit-info/],
  ]) {
    let active = true, marker;
    const saved = [];
    const a = {
      name:qaPkg, active:() => active, back() { active = false; },
      shell(cmd,...args) {
        if (cmd === 'date') return args[0] === '+%s' ? '100' : active ? '2026-12-19T01:01:00' : '2026-12-19T01:01:05';
        if (cmd === 'pidof') return '442';
        marker = args.at(-1);
      },
      adb(args) {
        if (args[0] === 'logcat') return '100.001 500 1 I ASH_QA_EXIT: ' + marker +
          '\n100.002 442 1 F libc: FORTIFY fixture-private';
        return ({ ps:'442 442 fixture-private', debuggerd:stack, dumpsys:exit })[args[1]] +
          '\n{"refreshToken":"\nfixture-private"}';
      },
    };
    const c = { log(key,data) { saved.push(data); return key; }, step(key,t) { saved.push(JSON.stringify(t)); } };
    await assert.rejects(diagExit(a,c,1,() => {}),e => e instanceof Missing && reason.test(e.message));
    assert.doesNotMatch(saved.join('\n'),/fixture-private|refreshToken/);
    assert.equal(saved.length,5);
  }
});

test('adb · không chuyển payload log, stack, ps hoặc exit-info lỗi sang lý do lưu trên đĩa', () => {
  for (const args of [['logcat'],['shell','debuggerd'],['shell','ps'],['shell','dumpsys','activity','exit-info',qaPkg]]) {
    const raw = Buffer.from('fixture-private');
    const error = adbFailure(args,'emulator-5560',{ status:1, stderr:raw, stdout:raw });
    assert.doesNotMatch(clean(error),/fixture-private/);
  }
});

test('DIAG-EXIT · mỗi vòng một Back, đủ bốn buffer, tách mốc, giữ stack và exit-info đúng gói', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-diag-'));
  const r = { key: 'DIAG-EXIT-avd', steps: [] };
  const c = record(dir, r, () => {});
  const files = [];
  t.after(() => {
    for (const file of files) fs.unlinkSync(path.join(dir,file));
    fs.rmdirSync(path.join(dir,r.key));
    fs.rmdirSync(dir);
  });
  const write = c.log;
  c.log = (name, data) => { const f = write(name,data); files.push(f); return f; };
  const calls = [];
  let active = false, marker;
  const a = {
    name: qaPkg, active: () => active, start() { active = true; calls.push('start'); },
    shell(cmd,...args) {
      if (cmd === 'pidof') { assert.equal(args[0],qaPkg); return '442'; }
      if (cmd === 'date') return args[0] === '+%s' ? '100' : active ? '2026-12-19T01:01:00' : '2026-12-19T01:01:05';
      assert.equal(cmd,'log');
      marker = args.at(-1);
    },
    back() { active = false; calls.push('Back'); },
    adb(args) {
      calls.push(args.join(' '));
      if (args[1] === 'ps') return Buffer.from('PID TID NAME\n442 453 render\n');
      if (args[1] === 'debuggerd') return Buffer.from(diagStack);
      if (args[1] === 'dumpsys') return Buffer.from(diagRecord(qaPkg));
      assert.equal(args[0], 'logcat');
      return Buffer.from(['12-18 01:01:00.001 442 442 F libc: FORTIFY cũ',
        '12-18 01:01:00.002 500 500 I ASH_QA_EXIT: ' + marker,
        '12-18 01:01:00.003 499 499 F DEBUG   : *** *** *** emulator-5560 C:\\Users\\tester\\trace',
        '12-18 01:01:00.003 499 499 F DEBUG   : pid: 442, tid: 443, name: QA',
        '12-18 01:01:00.004 442 442 F libc    : Fatal signal 6'].join('\n'));
    },
  };
  assert.equal(await diagExit(a,c,2,ms => calls.push(ms)),true);
  const cycle = ['start','shell ps -T -p 442 -o PID,TID,NAME','shell debuggerd -b 442','Back',5000,
    'logcat -b main -b system -b crash -b events -d -v threadtime -T 100.000','shell dumpsys activity exit-info ' + qaPkg];
  assert.deepEqual(calls,[...cycle,...cycle]);
  assert.equal(files.length,8);
  const load = f => fs.readFileSync(path.join(dir,f),'utf8');
  for (const trial of r.steps) {
    assert.equal(trial.logcat.fatal,1);
    assert.match(load(trial.debuggerd),/#00 pc 0000000000000123 libc\.so \[omitted\]/);
    assert.match(load(trial.exitInfo),/pid=442 process=.*w4qa reason=1/);
    assert.match(load(trial.rawLog), /\*\*\* \*\*\* \*\*\*/);
    assert.doesNotMatch(load(trial.rawLog), /cũ|tester|5560/);
    assert.match(trial.symbols.status, /SymDir/);
  }
});

test('DIAG-EXIT · debuggerd bị từ chối vẫn lưu lỗi, Back và exit-info, không báo PASS', async () => {
  const logs = {}, steps = [];
  let marker, active = true;
  const c = { log(key,data) { logs[key] = data; return key; }, step(key,t) { steps.push(t); } };
  const a = {
    name: pkg, active: () => active, back() { active = false; },
    shell(cmd,...args) {
      if (cmd === 'date') return args[0] === '+%s' ? '100' : active ? '2026-12-19T01:01:00' : '2026-12-19T01:01:05';
      if (cmd === 'pidof') return '101';
      marker = args.at(-1);
    },
    adb(args) {
      if (args[1] === 'ps') return '101 101 main';
      if (args[1] === 'debuggerd') throw adbFailure(args,'emulator-5560',
        { status: 1, stderr: Buffer.from('permission denied\n') });
      if (args[0] === 'logcat') return '100.002 500 500 I ASH_QA_EXIT: ' + marker;
      assert.equal(args.at(-1),pkg);
      return 'exit-info';
    },
  };
  await assert.rejects(diagExit(a,c,1,() => {}), /debuggerd exit 1/);
  assert.equal(logs['exit-1-debuggerd'],'[omitted]');
  assert.equal(logs['exit-1-exit-info'],'[omitted]');
  assert.equal(steps[0].backExited,true);
});

test('DIAG-EXIT · stack và exit-info đủ vẫn cần dòng QA sau marker, mọi dump đã lọc', async () => {
  const logs = {}, steps = [];
  const c = { log(key,data) { logs[key] = data; return key; }, step(key,t) { steps.push(t); } };
  let marker, active = true, qaLine = '', reason = 1;
  const secret = JSON.stringify({ extra:JSON.stringify({ accessToken:'fixture-private' }) });
  const a = {
    name:qaPkg, active:() => active, back() { active = false; },
    shell(cmd,...args) {
      if (cmd === 'date') return args[0] === '+%s' ? '100' : active ? '2026-12-19T01:01:00' : '2026-12-19T01:01:05';
      if (cmd === 'pidof') return '442';
      marker = args.at(-1);
    },
    adb(args) {
      if (args[0] === 'logcat') return '100.001 500 1 I ASH_QA_EXIT: ' + marker +
        '\n100.002 4423 1 I app: foreign\n100.003 442 1 I app: ' + secret + qaLine;
      return Buffer.from(({ ps:'442 442 main', debuggerd:diagStack,
        dumpsys:diagRecord(qaPkg).replace('reason=1 (EXIT_SELF)', 'reason=' + reason) })[args[1]] + '\n' + secret);
    },
  };
  await assert.rejects(diagExit(a,c,1,() => {}), e => e instanceof Missing && /Thiếu dòng logcat/.test(e.message));
  assert.equal(steps[0].logcat.lines,0);
  assert.equal(Object.keys(logs).length,4);
  for (const output of Object.values(logs)) {
    assert.doesNotMatch(output,/fixture-private|foreign/);
    if (!output.includes('ASH_QA_EXIT')) assert.match(output,/\[omitted\]/);
  }
  active = true;
  qaLine = '\n100.004 442 1 I AshLifecycle: onDestroy';
  assert.equal(await diagExit(a,c,1,() => {}),false);
  qaLine = '\n100.004 442 1 I AshLifecycle: onPause';
  for (reason of [4,5,6,2,3,7,8,9,12,14]) {
    active = true;
    assert.equal(await diagExit(a,c,1,() => {}),true);
    assert.equal(steps.at(-1).exitReason,reason);
    assert.equal(steps.at(-1).crash,true);
  }
  reason = 0;
  active = true;
  await assert.rejects(diagExit(a,c,1,() => {}),/Mã thoát/);
});

test('NDK · chỉ giải địa chỉ khi .so chưa strip khớp Build ID', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-sym-'));
  const so = path.join(dir,'libash_app.so');
  fs.writeFileSync(so,'fixture');
  const before = process.env.NDK_HOME;
  process.env.NDK_HOME = dir;
  t.after(() => {
    if (before === undefined) delete process.env.NDK_HOME;
    else process.env.NDK_HOME = before;
    fs.unlinkSync(so);
    fs.rmdirSync(dir);
  });
  const log = 'F DEBUG : *** *** ***\nF DEBUG : #01 pc 000a /data/app/base.apk!lib/x86_64/libash_app.so (BuildId: abcd)';
  let count = 0;
  const inspect = (tool,args,opts) => {
    if (tool.endsWith('llvm-readelf.exe')) { assert.equal(args.at(-1),so); return '.symtab\nBuild ID: abcd'; }
    assert.match(args[1], /ndkstack\.pyz$/);
    assert.equal(opts.input,log);
    count++;
    return 'stack\n{"token":"fixture-private"}';
  };
  assert.match(symbols(log.replace('abcd','1234'),dir,inspect).status, /sai Build ID/);
  assert.match(symbols(log,dir,() => 'Build ID: abcd').status, /chưa strip/);
  assert.equal(symbols(log,dir,inspect).output,'[omitted]\n[omitted]');
  assert.equal(count,1);
  assert.doesNotMatch(redactLog('serial=XYZ /home/tester/foo\nAuthorization: Bearer hidden'), /XYZ|tester|hidden/);
});

test('logcat · lọc trước khi ghi, kể cả JSON, PID ngoài QA, component gần giống và crash khác', () => {
  const mark = { since:'100.000', tag:'ASH_QA_V9', marker:'here' };
  const secrets = ['access_token','refresh_token','ID_TOKEN','Bearer ','ya29.','AIza','client_secret','password',
    'accessToken','refreshToken','idToken','token','Authorization','clientSecret','Bearer']
    .flatMap(key => {
      const nested = { session:{ [key]:'bí mật' } };
      return [JSON.stringify(nested), JSON.stringify({ payload:JSON.stringify(nested) })];
    });
  secrets.push('{"access\\u0054oken":"bí mật"}','Authorization: bí mật','Bearer bí mật','ya29.bí mật','AIzabí mật');
  const lines = [
    '442 I AshLifecycle: trước mốc', '100 I ASH_QA_V9: here',
    '900 I other: {"access_token":"ngoài QA"}', '900 I AshLifecycle: ngoài QA',
    '900 I other: ' + qaPkg, '900 F DEBUG: *** *** *** ngoài QA', '900 F DEBUG: pid: 123, tid: 442',
    '900 F DEBUG: #00 pc ngoài QA', '900 F libc: Fatal signal 6 pid 4423',
    '500 I ActivityManager: ANR in ' + qaPkg + '.other',
    '500 I wm_resume_activity: [0,' + qaPkg + '/' + pkg + '.MainActivityFake]',
    '900 I wm_on_destroy_called: [0,' + pkg + '.MainActivity,' + qaPkg + '/' + pkg + '.MainActivity]',
    '500 I wm_finish_activity: [0,1,2,foreign/.MainActivity,' + qaPkg + '/' + pkg + '.MainActivity]',
    '500 I wm_resume_activity: [0,' + qaPkg + '/' + pkg + '.MainActivity]',
    '500 I ActivityManager: Start proc 542:' + qaPkg + '/u0a1',
    '542 I AshLifecycle: resumed', '442 I app: visible', '541 I app: reopened',
    ...secrets.map(s => '442 I AshLifecycle: onResume ' + s),
    '442 I AshLifecycle: {"refreshToken":"', '442 I AshLifecycle: split-value"}',
    '442 I AshLifecycle: onPause {"accessToken":"\ncontinued-private"}',
    '442 I Mistagged: onResume unknown-private', '442 I chromium: overlay-private',
    '442 I chromium: ERR_FAILED overlay-private', '442 I wm_unknown: [' + qaPkg + '/' + pkg + '.MainActivity]',
    '500 I ActivityTaskManager: Displayed overlay.other/.Activity: +5ms',
    '500 I ActivityManager: overlay.other overlaps ' + qaPkg,
    '500 I wm_resume_activity: [0,overlay.other/.Activity]',
    '500 I am_crash: [0,442,' + qaPkg + ',0,overlay-private]',
    '500 I am_crash: [0,442,overlay.other,0,overlay-private]',
  ].map(row => '100.100 ' + row.replace(' ', ' 1 ')).join('\n');
  const files = [];
  const a = { name:qaPkg, adb:() => lines };
  const c = { log(key, data) { files.push(data); return key; } };
  const trial = {};
  captureLog(a,c,'test',trial,mark,'442','541');
  assert.equal(files.length,1);
  assert.doesNotMatch(files[0], /ngoài QA|bí mật|token|trước mốc|Fake|\.other|4423/i);
  assert.doesNotMatch(files[0], /split-value|private|overlay|Mistagged|wm_unknown|visible|reopened/);
  assert.match(files[0], /onPause \[omitted\]/);
  assert.match(files[0], /chromium: ERR_FAILED \[omitted\]/);
  assert.equal(trial.logcat.fatal,1);
  assert.doesNotMatch(redactLog('{"token":\n  "bí mật"}'),/bí mật/);
  for (const raw of secrets) {
    assert.doesNotMatch(clean(new Error(raw)),/bí mật/);
    assert.doesNotMatch(diagnostic(Buffer.from(raw)),/bí mật/);
  }
  assert.match(files[0], /wm_resume_activity.*\n.*Start proc.*\n.*resumed/);
  assert.equal(trial.logcat.lines,secrets.length + 6);
  assert.throws(() => captureLog(a,c,'stale',{}, { ...mark, marker:'lost' },'442'), Missing);
  assert.equal(files[1],'');
});

test('logSummary chỉ đếm tín hiệu đúng PID', () => {
  const rec = logSummary('100.001 442 441 F libc: FORTIFY\n100.100 443 443 F libc: Fatal signal', pkg, '442');
  assert.deepEqual(rec, { package: pkg, lines: 1, FORTIFY: 1, fatal: 0, died: 0, ANR: 0 });
});
test('V9 · lọc PID trước/sau mở lại, tên gói và PID trong bản tin ActivityManager', () => {
  const logs = [
    '100.001 442 443 F libc    : Fatal signal 6 (SIGABRT)',
    '100.002 541 541 F libc    : SIGABRT',
    '100.003 596 601 I ActivityManager: Process ' + pkg + ' (pid 442) has died: cch CRE',
    '100.003 596 601 I ActivityManager: Process ' + pkg + '.w4qa (pid 442) has died',
    '100.003 596 601 I ActivityManager: Process ' + pkg + ' (pid 4423) has died',
    '100.003 596 601 I ActivityManager: Process ' + pkg + ':renderer (pid 442) has died',
    '100.004 4423 442 F libc: FORTIFY SIGABRT ' + pkg,
    '12-18 01:21:02.978 F/libc    (  442): FORTIFY: pthread_mutex_lock',
    '12-18 01:21:03.019 I/ActivityManager(  596): Process com.google.android.webview (pid 3666) has died',
  ];
  assert.deepEqual(logSummary(logs.join('\r\n'), pkg, '442', '541'),
    { package: pkg, lines: 4, FORTIFY: 1, fatal: 2, died: 1, ANR: 0 });
});

function themeFrame(color) {
  const png = new PNG({ width: 60, height: 100 });
  for (let i = 0; i < png.data.length; i += 4) png.data.writeUInt32BE(color, i);
  return PNG.sync.write(png);
}

const avdTarget = { ownsPort:() => true, adb:args => args[0] === 'emu' ? 'ash_audit_v030' : '35' };

test('DKA/HEAP/AX · mất PID, tên hoặc API trước ghi, khôi phục hoặc đọc lại thì khóa đích', async () => {
  for (const fail of ['PID','name','api']) for (const at of [2,4,5]) {
    let check = 0, value = '0';
    const writes = [], setting = {};
    const wrong = field => check === at && field === fail;
    const a = {
      ownsPort() { check++; return !wrong('PID'); },
      adb(args) { return args[0] === 'emu' ? (wrong('name') ? 'other' : 'ash_audit_v030') : wrong('api') ? '34' : '35'; },
      shell(cmd,op,scope,key,next) {
        if (cmd === 'dumpsys') return '';
        if (op !== 'get') writes.push(value = next);
        return value;
      },
    };
    await assert.rejects(withDka(a,setting,() => {}),/always_finish_activities.*thủ công/);
    assert.deepEqual(writes,at === 2 ? [] : at === 4 ? ['1'] : ['1','0']);
    assert.equal(setting.restored,false);
    assert.equal(check,at);
  }
});

test('DKA · khôi phục đúng giá trị hoặc xóa khóa vắng, kể cả khi bật hoặc đo lỗi', async () => {
  for (const original of ['null','0','1']) {
    for (const fail of ['put','readback','run',null]) {
      let value = original;
      const writes = [], setting = {};
      const a = { ...avdTarget, shell(cmd, op, scope, key, next) {
        if (cmd === 'dumpsys') return 'mAlwaysFinishActivities=true';
        assert.deepEqual([cmd,scope,key], ['settings','global','always_finish_activities']);
        if (op === 'get' && writes.length === 1 && fail === 'readback') return '0';
        if (op === 'get') return value;
        writes.push([op,next]);
        value = op === 'delete' ? 'null' : next;
        if (writes.length === 1 && fail === 'put') throw new Error('put');
      } };
      const result = withDka(a, setting, async () => {
        assert.equal(value,'1');
        assert.equal(setting.enabled,'1');
        assert.equal(setting.amAlwaysFinish,true);
        if (fail) throw new Error('run');
        return 42;
      });
      if (fail) await assert.rejects(result, fail === 'readback' ? /Không bật/ : new RegExp(fail));
      else assert.equal(await result,42);
      assert.deepEqual(writes,[['put','1'], original === 'null' ? ['delete',undefined] : ['put',original]]);
      assert.deepEqual([setting.original,setting.after,setting.restored],[original,original,true]);
    }
  }
  await assert.rejects(withDka({ usb: true },{},() => {}), /AVD/);
  let value = '0';
  const broken = { ...avdTarget, shell(cmd, op) { if (op === 'put') value = '1'; return value; } };
  await assert.rejects(withDka(broken,{},() => {}), /Khôi phục/);
});

function meminfo(round) {
  return ` Native Heap    111   222   333
 App Summary
                       Pss(KB)                        Rss(KB)
           Java Heap:     1234                           4444
         Native Heap:     5678                           9999
            Graphics:     ${500 - round}                             999
           TOTAL PSS:    ${8500 + 10 * round}       TOTAL RSS: 12000    TOTAL SWAP PSS: 9
 Objects
               Views:       ${14 + round}         ViewRootImpl: 1
         AppContexts:        3           Activities: ${1 + round}
            WebViews:        ${round}`;
}

test('DKA · meminfo lấy PSS, phân biệt Views/WebViews và từ chối mẫu thiếu hoặc sai', () => {
  const text = meminfo(0).replaceAll('\n','\r\n');
  assert.deepEqual(parseMeminfo(text), { totalPssKiB:8500, javaHeapKiB:1234, nativeHeapKiB:5678,
    graphicsKiB:500, views:14, webViews:0, viewRootImpl:1, appContexts:3, activities:1 });
  assert.throws(() => parseMeminfo(text.replace('Views:', 'OtherViews:')), /Views/);
  assert.throws(() => parseMeminfo(text.replace('8500', '8500x')), /TOTAL PSS/);
  assert.throws(() => parseMeminfo(text.replace('1234', '')), /Java Heap/);
  assert.equal(parseMeminfo(text.replace('Rss(KB)', '').replace('4444', '')).javaHeapKiB,1234);
});

function fakeDka(plan = {}) {
  const result = { steps: [], logs: {}, images: [], starts: [] };
  const c = { result, step(name,t) { result.steps.push({name,...t}); },
    log(key,raw) { result.logs[key] = raw; return key; },
    shot(key) { result.images.push(key); return key; } };
  let setting = 'null', active = true, pid = '442', sample = 0, memCalls = 0, index = 0, reopen = false, item;
  const log = ['100.000 442 442 F libc: FORTIFY cũ'];
  const emit = (text, sender = pid) => log.push('100.001 ' + sender + ' 443 I ' + text);
  const frame = new PNG({ width: 60, height: 100 });
  frame.data.fill(255,frame.data.length / 2);
  const good = PNG.sync.write(frame), white = themeFrame(0xffffffff);
  const a = {
    name: qaPkg, active: () => active, ownsPort:avdTarget.ownsPort,
    shell(cmd,...args) {
      if (cmd === 'settings') {
        if (args[0] === 'put') setting = args.at(-1);
        if (args[0] === 'delete') setting = 'null';
        return setting;
      }
      assert.equal(setting,'1');
      if (cmd === 'date') return '100';
      if (cmd === 'pidof') return pid;
      if (cmd === 'ps') {
        assert.deepEqual(args,['-T','-p',pid,'-o','PID,TID']);
        assert.equal(memCalls,2 * (sample + 1));
        return 'PID TID\n' + (pid + ' 442\n').repeat(++sample);
      }
      if (cmd === 'dumpsys') {
        if (args[0] === 'activity') return 'ACTIVITY MANAGER RUNNING PROCESSES';
        assert.deepEqual(args,['meminfo',pid]);
        return meminfo(++memCalls % 2 ? 99 : index);
      }
      if (cmd === 'log') {
        if (args[1] === 'ASH_QA_DKA') { item = plan[++index] ?? {}; reopen = false; }
        if (args[1] === item?.dropMarker) return;
        if (args[1] === 'ASH_QA_DKA_REOPEN') reopen = true;
        emit(args[1] + ': ' + args[2],'100');
        return;
      }
      assert.deepEqual([cmd,...args],['input','keyevent','3']);
      active = false;
      emit('wm_on_destroy_called: [123,' + pkg + '.MainActivity,performDestroy,1]',item.noDestroy ? '99' : pid);
    },
    back() {
      active = false;
      emit('wm_on_destroy_called: [123,' + pkg + '.MainActivity,performDestroy,1]');
      emit('RustStdoutStderr: ExitRequested: đã chặn thoát tiến trình',item.noExit ? '99' : pid);
    },
    exit() {
      active = false;
      if (!plan.skipPrepDestroy) emit('wm_on_destroy_called: [123,' + pkg + '.MainActivity,performDestroy,1]');
    },
    start({ noHistory }) {
      result.starts.push(noHistory);
      active = true;
      if (reopen && item.crash) {
        emit('libc: FORTIFY: mutex emulator-5560');
        emit('libc: Fatal signal 6');
        emit('ActivityManager: Process ' + qaPkg + ' (pid ' + pid + ') has died','600');
        if (item.failOpen) {
          active = false;
          throw new Missing('Mở lại lỗi');
        }
        pid = '541';
      }
      emit('RustStdoutStderr: ActivityRequested: 8',reopen && item.noRequest ? '99' : pid);
      emit('ActivityManager: ANR in ' + pkg,'600');
      if (reopen && item.anr) emit('ActivityManager: ANR in ' + qaPkg,'600');
    },
    adb(args) { return args[0] === 'logcat' ? log.join('\n') : avdTarget.adb(args); },
    dump() {
      if (!reopen && item.beforeEmpty) throw new Missing('Không đủ node của gói QA');
      if (reopen && item.empty) throw new Missing('WebView chưa có nội dung');
      return [{ visible:true, cls:'WebView' }, { visible:true, cls:'Button', label:'Thư viện' }];
    },
    png: () => reopen && item.blank ? white : good,
    tap() {}, library() {
      if (item.adbError) throw new Error('adb offline');
      if (item.noIpc) throw new Missing('Thiếu sách');
    },
  };
  return { result, run: repeat => runDka(a,c,repeat,() => {}), heap: repeat => recreateForHeap(a,c,repeat,() => {}) };
}

test('HEAP · đúng N Home rồi GC cùng PID, dừng trước dump nếu thiếu destroy hoặc đổi PID', async () => {
  const { result, heap } = fakeDka();
  assert.equal(await heap(5),'442');
  assert.deepEqual(result.starts,[true,true,true,true,true,false]);
  assert.deepEqual(result.steps.map(t => t.name),['home-1','home-2','home-3','home-4','home-5','GC']);
  assert.equal(result.steps.at(-1).pid,'442');
  assert.equal(result.setting.restored,true);
  for (const item of [{ noDestroy:true },{ crash:true }]) {
    const failed = fakeDka({ 2:item });
    await assert.rejects(failed.heap(5),Missing);
    assert.equal(failed.result.setting.restored,true);
    assert.equal(failed.result.steps.length,2);
  }
});

test('DKA · NO_HISTORY chỉ cho Home, đọc lại setting và đo ba mốc sau GC', async () => {
  const { result, run } = fakeDka();
  assert.equal(await run(2),false);
  assert.deepEqual(result.steps.map(t => t.name),['home-1','home-2','back-1','back-2']);
  assert.ok(result.steps.every(t => t.exited && t.ipc === 'library_list_books' && t.reopened.image));
  assert.equal(result.images.length,4);
  assert.equal(Object.keys(result.logs).length,4);
  assert.deepEqual(result.starts,[true,true,false,false,false]);
  assert.equal(result.setting.amAlwaysFinish,false);
  assert.equal(result.setting.enabled,'1');
  const { samples, gcMethod, threads, activities, homePassed, backPassed } = result.dka;
  assert.match(gcMethod,/Runtime.gc/);
  assert.deepEqual(Object.values(samples).map(s => s.pid),['442','442','442']);
  assert.deepEqual([homePassed,backPassed],[2,2]);
  assert.deepEqual(result.dka.failedRounds,[]);
  assert.deepEqual(result.dka.notTestedRounds,[]);
  for (const key of ['pidChanged','blank','FORTIFY','fatal','died','ANR']) assert.equal(result.dka[key],0,key);
  assert.deepEqual(threads,{ start:1, middle:2, end:3, delta:2, perRound:0.5, increased:true, samePid:true });
  assert.deepEqual(activities,{ start:1, middle:2, end:5, delta:4, perRound:1, increased:true, samePid:true });
  assert.equal(result.setting.restored,true);
});

test('DKA · Repeat 50 đo Home 25, tính cả 2 Back và giữ dấu của biến động', async () => {
  const { result, run } = fakeDka();
  assert.equal(await run(50),false);
  const { samples, totalPssKiB, webViews, graphicsKiB } = result.dka;
  assert.deepEqual(Object.values(samples).map(s => s.webViews),[0,25,52]);
  assert.deepEqual([webViews.delta,webViews.perRound,graphicsKiB.perRound],[52,1,-1]);
  assert.deepEqual([totalPssKiB.delta,totalPssKiB.perRound],[520,10]);
  const report = dkaTrendRows(result.dka).join('\n');
  assert.match(report,/Home 25.*52 vòng/);
  assert.ok(report.includes('TOTAL PSS (KiB) | 8500 → 8750 → 9020 | +520 · +10.000/vòng'));
});

test('DKA · thiếu destroy trước mở lại là NOT_TESTED kể cả khi có ActivityRequested', async () => {
  const prep = fakeDka({skipPrepDestroy:true});
  await assert.rejects(prep.run(2), e => e instanceof Missing && /chuẩn bị chưa bị hủy/.test(e.message));
  assert.equal(prep.result.setting.restored,true);
  assert.deepEqual(prep.result.starts,[]);
  const { result, run } = fakeDka({1:{noDestroy:true},2:{noDestroy:true,noRequest:true}});
  await assert.rejects(run(2), e => e instanceof Missing && /Điều kiện test chưa đạt/.test(e.message));
  assert.deepEqual(result.dka.notTestedRounds,['home-1','home-2']);
  assert.deepEqual(result.dka.failedRounds,[]);
  assert.deepEqual(result.steps.map(t => t.status),['NOT_TESTED','NOT_TESTED','PASS','PASS']);
  assert.equal(result.setting.restored,true);
});

test('DKA · mất mốc riêng dù PID ổn định và đã destroy không phải lỗi sản phẩm', async () => {
  for (const dropMarker of ['ASH_QA_DKA','ASH_QA_MARK','ASH_QA_DKA_REOPEN']) {
    const { result, run } = fakeDka({1:{dropMarker},2:{dropMarker}});
    await assert.rejects(run(1), Missing);
    assert.deepEqual(result.dka.notTestedRounds,['home-1','back-1']);
    assert.deepEqual(result.dka.failedRounds,[]);
    assert.equal(result.setting.restored,true);
  }
});

test('DKA · phân biệt thiếu IPC, mốc sự kiện với ảnh trắng, crash và ANR', async () => {
  const { result, run } = fakeDka({1:{noDestroy:true}, 2:{noRequest:true}, 3:{noIpc:true},
    4:{blank:true}, 5:{crash:true}, 6:{anr:true}, 8:{noExit:true}});
  assert.equal(await run(7),true);
  assert.deepEqual(result.dka.notTestedRounds,['home-1','home-2','home-3','back-1']);
  assert.deepEqual(result.dka.failedRounds,['home-4','home-5','home-6']);
  for (const key of ['pidChanged','blank','FORTIFY','fatal','died','ANR','homePassed','backPassed']) {
    assert.equal(result.dka[key],1,key);
  }
  assert.equal(result.dka.activities.samePid,false);
  assert.equal(result.dka.activities.delta,null);
  assert.equal(result.dka.totalPssKiB.perRound,null);
  assert.equal(result.dka.webViews.delta,null);
  assert.equal(result.steps[3].reopened.rendered,false);
  assert.doesNotMatch(result.logs['home-5-logcat'], /cũ|5560/);
  assert.equal(result.setting.restored,true);
});

test('DKA · giữ log khi mở lại lỗi, chụp UI rỗng và khôi phục sau lỗi transport', async () => {
  const { result, run } = fakeDka({1:{crash:true,failOpen:true}, 2:{empty:true}});
  assert.equal(await run(2),true);
  assert.deepEqual(result.dka.failedRounds,['home-1']);
  assert.deepEqual(result.dka.notTestedRounds,['home-2']);
  assert.equal(result.dka.blank,0);
  assert.equal(result.dka.missingControl,1);
  assert.equal(result.dka.died,1);
  assert.match(result.logs['home-1-logcat'],/FORTIFY/);
  assert.deepEqual(result.images,['home-2-reopened','back-1-reopened','back-2-reopened']);
  const broken = fakeDka({1:{adbError:true}});
  await assert.rejects(broken.run(1),/adb offline/);
  assert.equal(broken.result.steps[0].status,'HARNESS_ERROR');
  assert.equal(broken.result.setting.restored,true);
});

test('DKA · thiếu cây khi ảnh có nội dung không được tính là trắng hay đủ vòng đo', async () => {
  const { result, run } = fakeDka({1:{empty:true},2:{beforeEmpty:true},3:{beforeEmpty:true},4:{beforeEmpty:true}});
  await assert.rejects(run(2), /Thiếu nút điều hướng/);
  assert.deepEqual(result.dka.failedRounds, []);
  assert.deepEqual(result.dka.notTestedRounds, ['home-1','home-2','back-1','back-2']);
  assert.equal(result.dka.recreated,1);
  assert.equal(result.dka.blank,0);
  assert.equal(result.dka.missingControl,4);
  assert.equal(result.steps[0].missingControl,'reopened');
  assert.equal(result.steps[1].missingControl,'before');
  assert.equal(result.steps[1].pid,undefined);
  assert.match(result.steps[1].before.treeError,/Không đủ node/);
  assert.equal(result.dka.activities.perRound,null);
  assert.match(dkaTrendRows(result.dka).join('\n'),/1\/4 vòng.*\n.*thiếu vòng tái tạo/);
  assert.equal(result.setting.restored,true);
  const crash = fakeDka({1:{empty:true,crash:true}});
  assert.equal(await crash.run(1),true);
  assert.deepEqual(crash.result.dka.failedRounds,['home-1']);
});

// Lượt cũ có giờ threadtime, chưa có mốc epoch cho Back. Chỉ phát lại bằng chứng
// thoát qua bộ lọc thật, không suy diễn thời gian hoặc gán PASS mới cho lượt cũ.
for (const [apk,subdir,hash,total,exits,valid] of [
  ['f6f884b','845e49f/0c28408d-7dc0-4876-89d9-c82768716266',
    '62d56560ba13d94b56b67bc7ff670fc48e30b0e6db914d0147ca3227cd97c012',34,30,20],
  ['850a35c','a601fda/081fcf10-591c-4623-9965-8abd0c321b95',
    '6488b52b879bc2cd34a74d2b264469c33f91e1a0bb84acda7b181f8829a7176d',54,0,0],
]) {
  const dir = path.join(artifacts,'2026-12-19/baseline',subdir);
  test('V9 · log thật ' + apk + ' qua danh sách cho phép', { skip:!fs.existsSync(dir) }, () => {
    const load = name => fs.readFileSync(path.join(dir,name),'utf8');
    assert.equal(JSON.parse(load('run.json')).apkSha256,hash);
    const { steps,v9 } = JSON.parse(load('V9-avd.json'));
    const trials = steps.filter(t => t.mode);
    assert.equal(trials.length,total);
    const seen = new Set();
    for (const trial of trials) {
      assert.match(trial.rawLog,/^V9-avd\/[\w-]+-logcat\.txt$/);
      const raw = load(trial.rawLog);
      const rows = raw.split(/\r?\n/).map(logEntry).filter(Boolean);
      const { tag,message } = rows.find(r => r.tag === 'ASH_QA_V9');
      const pid = rows.find(r => r.tag === 'wm_on_paused_called')?.sender;
      const replay = {};
      const safe = captureLog({ name:qaPkg,adb:() => raw },{log:() => {}},'offline',replay,
        { tag,marker:message,since:'0.000' },pid);
      assert.equal(replay.logcat.lines > 0,trial.backExited);
      assert.equal(safe.includes('wm_finish_activity'),trial.backExited);
      assert.doesNotMatch(safe,/s_glBindAttribLocation|app-request|performDestroy/);
      if (trial.backExited) {
        for (const signal of ['wm_on_destroy_called','ExitRequested','ActivityRequested']) assert.ok(safe.includes(signal));
        seen.add(trial.name);
      }
    }
    assert.equal(seen.size,exits);
    const rounds = Object.values(Object.groupBy(trials,t => t.round));
    assert.equal(rounds.filter(group => group.every(t => seen.has(t.name) && !t.abort && !t.lostChange &&
      (t.mode === 'fast' ? t.signal.confirmed && t.lastActionToBackMs <= 500 : t.appliedTheme === t.chosen))).length,valid);
    assert.equal(v9.validRounds,valid);
  });
}

const finishLine = (name,ms) => (ms/1000).toFixed(3) + ' 598 1805 I wm_finish_activity: [0,123,40,' +
  name + '/' + pkg + '.MainActivity,app-request]';
const tapLine = 'ASH_V9_TAP 100000 0';
const pausedQa = '100.310 442 442 I wm_on_paused_called: [123,' + pkg + '.MainActivity,onPause,35]';
const backLine = ms => 'ASH_V9_BACK ' + (100000+ms) + ' ' + ms*1e6 + ' ' + (ms*1e6+40000000);

function fakeV9(plan, useJar = false, device = false) {
  const dark = themeFrame(0x161a20ff), light = themeFrame(0xfbf9f5ff);
  const steps = [], result = { steps, key: 'V9-avd', images: [] };
  const c = { result, step: (name, t) => steps.push({ name, ...t }),
    shot(name) { result.images.push('V9-avd/' + name + '.png'); },
    log(name, data) { (result.logs ??= {})[name] = data; return name; } };
  let foreground = false, stage = 'before', marker, item, jar, restored, cold = false;
  const calls = [], pauses = [];
  const a = {
    name: device ? qaPkg : pkg, usb:device, verifyDevice() {},
    stopped: () => !!item?.guardStopped && stage === 'back',
    active() {
      if (stage === 'back' && item.returned) return true;
      return foreground;
    },
    assertForeground: () => assert.ok(foreground),
    ownsPort: () => true, info: { width: 1080, height: 2400 },
    exit() { assert.equal(stage, 'before'); foreground = false; },
    start() {
      foreground = true;
      restored = true;
      if (stage === 'back') {
        if (item.failOpen) throw new Missing('Không mở lại được');
        stage = 'opened';
      }
    },
    tap() { assert.equal(restored,false); },
    dump: () => restored
      ? [node('TextView','Cài đặt'),{ ...node('Button','Tổng quan'),clickable:true,b:[1,1,2,2] }]
      : [node('TextView','Tổng quan học tập'),{ label: 'Sáng', visible: true, b: [0,0,1,1] }],
    png: () => stage === 'before' || (stage === 'opened' && item.lost) ? dark : light,
    tapXY(b) {
      if (restored) { assert.deepEqual(b,[1,1,2,2]); restored = false; return; }
      assert.ok(marker);
      stage = 'applied';
    },
    back() {
      assert.ok(foreground && ['applied','back'].includes(stage));
      stage = 'back';
      item.count = (item.count ?? 0)+1;
      foreground = !!item.overlay || item.count < (item.depth ?? 1);
    },
    shell(cmd, ...args) {
      if (['mkdir','chmod','rm','rmdir'].includes(cmd)) return calls.push([cmd,...args]);
      if (cmd === 'pidof') return stage === 'opened' ? item.newPid ?? (cold ? '443' : '442') : '442';
      if (device && cmd === 'date' && args[0] !== '+%s') return '2026-12-20T12:00:00';
      if (device && cmd === 'dumpsys') return item.dropbox ??
        'Drop box contents: 3 entries\nSearching for: 2026-12-20 '+args.at(-1)+'\n(No entries found.)';
      if (cmd === 'date') return device && marker ? '120' : '100';
      assert.equal(cmd, 'log');
      marker = args.at(-1);
      item = plan.shift();
      cold = false;
    },
    adb(args) {
      if (device) {
        if (args[3] === 'exit-info') {
          stage = 'before';
          marker = null;
          if (item.exitDenied) throw new Error('Permission Denial');
          return 'ACTIVITY MANAGER PROCESS EXIT INFO';
        }
        assert.equal(args[0],'logcat');
        if (args[2] === 'events') {
          assert.ok(args.includes('epoch'));
          if (item.eventsError) throw Object.assign(new Error('logcat'),{status:1});
          if (item.requireReopen) assert.equal(stage,'opened');
          return Object.hasOwn(item,'events') ? item.events : pausedQa;
        }
        if (item.mainLog) {
          assert.equal(stage,'opened');
          stage = 'before';
          return '100.002 100 100 I ASH_QA_V9: ' + marker + '\n' + item.mainLog;
        }
        return '';
      }
      if (args[0] === 'emu') return 'ash_audit_v030';
      if (args[1] === 'getprop') return '35';
      if (args[0] === 'push') {
        assert.ok(fs.readFileSync(args[1]).includes('classes.dex'));
        jar = args[2];
        return;
      }
      if (args[2] === 'app_process') {
        assert.equal(args[1], 'CLASSPATH=' + jar + ':/system/framework/uiautomator.jar');
        assert.deepEqual(args.slice(4,6), ['V9Back',pkg]);
        return input(...args.slice(6));
      }
      assert.equal(stage, item.overlay || item.failOpen ? 'back' : 'opened');
      assert.deepEqual(args.slice(0,9), ['logcat','-b','main','-b','system','-b','crash','-b','events']);
      stage = 'before';
      const logs = ['100.001 442 442 F libc: FORTIFY cũ',
        '100.002 100 100 I ASH_QA_V9: ' + (item.noMarker ? 'cũ' : marker),
        item.log ?? (item.overlay ? '100.003 442 442 I AshLifecycle: onResume'
          : finishLine(pkg,100000+item.last+(item.exitMs ?? 110)))];
      marker = null;
      return logs.join('\n');
    },
  };
  const input = (...args) => {
    if (!args.length) {
      a.back();
      item.last = (item.last ?? 14000) + 1000;
      return backLine(item.last);
    }
    assert.deepEqual(args.slice(0,2),[0,0]);
    a.tapXY();
    if (args.length === 2) return tapLine;
    const label = Buffer.from(args[3],'base64url').toString();
    const strict = label.startsWith('strict\n');
    item.stop = label.startsWith('strict\nforce-stop ');
    assert.equal(label,(strict ? 'strict\n' : '') + (item.stop ? 'force-stop 442\n' : '') + ivoryHint);
    assert.equal(args[2],'theme');
    assert.equal(args[4],1);
    if (strict) {
      const hits = item.hits ?? 1;
      const signal = item.timeout ? '0 0 -1 0' : '80000000 91000000 '+hits+' 3';
      const rows = [tapLine, 'ASH_V9_SIGNAL 0 40000000 '+signal];
      if (item.timeout || hits !== 1) return rows.join('\n');
      a.back();
      rows.push(backLine(item.last = item.ms ?? 365));
      if (item.early) rows.push('ASH_V9_EARLY_EXIT 2');
      else {
        a.back();
        rows.push(backLine(item.last += 60));
      }
      return rows.join('\n');
    }
    a.back();
    item.last = useJar ? 330 : item.timeout ? 441 : item.ms ?? 365;
    if (useJar) return 'ASH_V9_TAP 100000 100\nASH_V9_BACK 100330 330000102 340000100\nASH_V9_AX 100 300000100 330000101 330000102 340000100 1 4';
    const sent = item.last*1e6;
    const signal = item.timeout ? '0 0' : '80000000 91000000';
    const rows = [tapLine,backLine(item.last),`ASH_V9_AX 0 ${signal} ${sent} ${sent+40000000} ${item.timeout ? '-1 0' : (item.hits ?? 1)+' 3'}`];
    return rows.join('\n');
  };
  const withPoll = (...args) => {
    let output = input(...args);
    if (!device || args.length === 2 || item.early || !output.includes('ASH_V9_BACK ')) return output;
    const sent = item.last*1e6, observed = sent + (item.exitMs ?? 90)*1e6;
    if (!item.noWait && !output.includes('ASH_V9_SIGNAL ')) output += '\nASH_V9_WAIT '+sent+' 800';
    if (foreground || item.noPoll) return output;
    const times = item.times?.map(ms => sent + ms*1e6) ?? [observed,observed+63e6];
    const poll = ['ASH_V9_POLL',sent,times.length,...times].join(' ');
    if (item.stop) {
      if (item.stopError) output += '\n' + item.stopError;
      else {
        const at = observed + (item.stopMs ?? 80)*1e6;
        cold = true;
        calls.push(['force-stop',qaPkg]);
        output += '\nASH_V9_FORCE_STOP ' + (100000+Math.floor(at/1e6)) + ' ' + at + ' 0';
      }
    }
    return output+'\n'+poll+(item.duplicate ? '\n'+poll : '');
  };
  return { result, calls, pauses, run: (validTarget,options = {}) => runV9(a, c, plan.length / 2, ['theme'],
    { validTarget, ...options, pause: ms => { pauses.push(ms); }, input: useJar ? undefined : withPoll }) };
}

test('V9 · sai số gồm đoạn từ nhả Back tới mẫu đầu và helper chờ in xong POLL', () => {
  const lines = ['ASH_V9_POLL 1 2 190000000 240000000'];
  assert.equal(readPoll(lines,'1','10000000').periodMs,180);
  assert.equal(readPoll(['ASH_V9_POLL 1 2 190000000'],'1','10000000'),undefined);
  const java = fs.readFileSync(path.join(qaDir,'android','V9Back.java'),'utf8');
  assert.match(java,/reader\.start\(\)[\s\S]*reader\.join\(100\);\s*System\.out\.flush\(\);\s*System\.out\.println\("ASH_V9_WAIT/);
});

test('V9 nghiêm · parse một lượt helper, giữ ns vượt 2^53 và đo từ mẫu thoát đầu tiên', () => {
  const ns = ms => String(9007199254740993n + BigInt(ms)*1000000n);
  const output = [
    `ASH_V9_TAP 100000 ${ns(0)}`,
    `ASH_V9_SIGNAL ${ns(0)} ${ns(40)} ${ns(60)} ${ns(104)} 3 2`,
    ...[130,170,210].map(ms => `ASH_V9_BACK ${100000+ms} ${ns(ms)} ${ns(ms+5)}`),
    `ASH_V9_FORCE_STOP 100700 ${ns(700)} 0`,
    `ASH_V9_POLL ${ns(210)} 3 ${ns(250)} ${ns(500)} ${ns(530)}`,
  ].join('\r\n');
  const trial = { op:'highlight', pinsBefore:2, forceStop:true };
  parseStrictResult(output, trial, 'Mở highlight');
  assert.deepEqual(trial.elapsedRealtimeNs, { tap:ns(0), tapDone:ns(40), probe:ns(60), observed:ns(104),
    back:ns(130), done:ns(135), exit:ns(500), exitConfirmed:ns(530), forceStop:ns(700) });
  assert.deepEqual(trial.signal, { source:'Mở highlight', expected:3, hits:3, confirmed:true, ms:104, attempt:2 });
  assert.equal(trial.lastActionToExitMs,500);
  assert.equal(trial.backExited,true);
  assert.equal(trial.appliedToExitMs,396);
  assert.equal(trial.exitToForceStopMs,200);
  assert.deepEqual(trial.backGapsMs,[35,35]);
  assert.equal(trial.forceStopEpochMs,100700);
});

test('V9 nghiêm · loại tín hiệu trễ, khác lượt, thiếu, trùng hoặc không nằm giữa nhả chạm và Back', () => {
  const signal = 'ASH_V9_SIGNAL 0 40000000 80000000 300000000 1 2';
  const parse = row => parseStrictResult([tapLine,row,backLine(310),backLine(370),
    'ASH_V9_POLL 370000000 2 450000000 490000000'].join('\n'), { op:'theme' }, ivoryHint);
  assert.doesNotThrow(() => parse(signal));
  for (const row of ['', signal+'\n'+signal, signal.replace('SIGNAL 0','SIGNAL 1'),
    signal.replace('300000000','300000001'), signal.replace('80000000','39999999'),
    signal.replace('300000000','80000000'), signal.replace('1 2','1 0'), signal.replace('1 2','-1 0'),
    signal.replace('1 2','2 2'), 'ASH_V9_SIGNAL 0 40000000 0 0 1 0',
    signal+'\nASH_V9_FORCE_STOP 100520 520000000 0']) {
    assert.throws(() => parse(row), Missing);
  }
  assert.throws(() => parseStrictResult([tapLine,signal,backLine(300),backLine(370),
    'ASH_V9_POLL 370000000 2 450000000 490000000'].join('\n'),{op:'theme'},ivoryHint), /trước Back/);
});

test('V9 nghiêm · chỉ nhận cặp mẫu của Back cuối và duy nhất một lệnh dừng đã xác nhận', () => {
  const poll = 'ASH_V9_POLL 260000000 2 350000000 380000000';
  const stop = 'ASH_V9_FORCE_STOP 100400 400000000 0';
  const parse = (p,s) => parseStrictResult([tapLine,'ASH_V9_SIGNAL 0 40000000 80000000 100000000 1 2',
    backLine(200),backLine(260),s,p].join('\n'), { op:'fsrs', count:1, forceStop:true }, 'Đã ôn xong');
  assert.doesNotThrow(() => parse(poll,stop));
  for (const p of ['',poll+'\n'+poll,poll.replace('260','200'),poll.replace('350','299'),
    poll.replace('380','350'),poll.replace(' 2 ',' 3 ')]) assert.throws(() => parse(p,stop), Missing);
  for (const s of ['',stop+'\n'+stop,stop+'\nASH_V9_STOP_FAILED',stop.replace('100400','100410'),
    stop.replace(/0$/,'1'),'ASH_V9_FORCE_STOP 100379 379999999 0']) assert.throws(() => parse(poll,s), Missing);
});

test('V9 nghiêm · hết hạn hoặc sai số node thì không gửi Back hay dừng, ghi NOT_TESTED và chạy bù', async () => {
  for (const first of [{timeout:true},{hits:0},{hits:2}]) {
    const h = fakeV9([first,{depth:2,ms:200}],false,true);
    assert.equal(await h.run(1,{strict:true,forceStop:true}),false);
    const [t] = h.result.steps;
    assert.equal(t.signal.confirmed,false);
    assert.equal(t.lostChange,null);
    assert.equal(t.exitToForceStopMs,null);
    assert.match(t.reason,/300 ms/);
    assert.deepEqual(h.calls,[['force-stop',qaPkg]]);
    assert.deepEqual(h.result.v9.rounds.map(r => [r.status,r.backCount,r.valid]),
      [['NOT_TESTED',0,false],['PASS',2,true]]);
  }
});

test('V9 nghiêm · tính từ chạm, thay vòng quá 500 ms, không chờ giữa hai Back', async () => {
  for (const ms of [null,undefined,NaN,0,-1]) assert.equal(v9Timing(ms,true),'chưa đo');
  assert.equal(v9Timing(500,true),'đạt ngưỡng nhắm');
  assert.equal(v9Timing(500.001,true),'không hợp lệ');
  assert.equal(v9Timing(501),'ngoài ngưỡng nhắm');
  const h = fakeV9([{depth:2,ms:351},{depth:2,ms:350}],false,true);
  assert.equal(await h.run(undefined,{strict:true}),false);
  assert.deepEqual(h.result.v9.invalid,[1]);
  assert.deepEqual(h.result.v9.rounds.map(r => [r.valid,r.lastActionToExitMs,r.backCount]),[[false,501,2],[true,500,2]]);
  assert.equal(h.result.v9.validRounds,1);
  assert.deepEqual(h.result.v9.byMode.map(r => r.mode),['fast']);
  assert.ok(!h.pauses.includes(800));
  await assert.rejects(fakeV9([{},{}]).run(1,{strict:true}),/w4qa/);
  await assert.rejects(fakeV9([{},{}]).run(1,{forceStop:true}),/V9Strict/);
});

test('V9 nghiêm · dòng bất kỳ, thiếu đối chứng hoặc buffer rỗng không cho 0 hay PASS', async () => {
  for (const events of ['100.310 101 102 I wm_on_pause_called: [0,1]', '', null,
    pausedQa.replace('442 442','111 111'),pausedQa.replace('100.310','99.999')]) {
    const item = {depth:2,ms:200,events};
    const h = fakeV9([{...item},{...item}],false,true);
    await assert.rejects(h.run(1,{strict:true,forceStop:true}),/0\/1/);
    const [t] = h.result.steps;
    assert.equal(t.logcatStatus,'DEVICE_LOGD_DISABLED_NOT_TESTED');
    assert.equal(t.abort,null);
    assert.equal(t.logcat.died,null);
    assert.equal(t.logcat.ANR,null);
    assert.equal(t.status,'NOT_TESTED');
    assert.equal(h.result.v9.validRounds,0);
    assert.equal(h.result.v9.rounds[0].anchors,events && events.startsWith('100.') ? 0 : null);
  }
});

test('V9 nghiêm · đối chứng QA, đọc qua mở lạnh, tách cái chết do force-stop khỏi crash', async () => {
  const died = '100.430 101 102 I am_proc_died: [0,442,'+qaPkg+',42]';
  const events = [pausedQa,died,died.replace('am_proc_died','am_kill'),
    '101.000 101 102 I am_proc_start: [0,443,10001,'+qaPkg+',activity,RIENG]'].join('\n');
  const h = fakeV9([{depth:2,ms:200,events,requireReopen:true}],false,true);
  assert.equal(await h.run(1,{strict:true,forceStop:true}),false);
  assert.deepEqual(h.calls,[['force-stop',qaPkg]]);
  const [t] = h.result.steps;
  assert.equal(t.reopenMode,'cold');
  assert.equal(t.abort,false);
  assert.equal(t.logcat.FORTIFY,null);
  assert.equal(t.logcat.fatal,null);
  assert.equal(t.logcat.events.anchors,2);
  assert.equal(t.logcat.events.forceStopDeaths,1);
  assert.equal(t.logcat.events.forceStopKills,1);
  assert.equal(t.logcat.events.am_proc_died,0);
  assert.equal(t.logcat.events.am_kill,0);
  assert.equal(t.forceStopEpochMs,100430);
  assert.equal(t.exitToForceStopMs,80);
  assert.equal(h.result.v9.rounds[0].anchors,2);
  assert.match(h.result.logs['fast-1-events'],/wm_on_paused_called/);
  assert.doesNotMatch(h.result.logs['fast-1-events'],/RIENG/);
  assert.deepEqual(h.result.v9.logSources,{EVENTS_ONLY:1});
  for (const crash of [died.replace('.430','.429'),died.replace('442','999'),died.replace('442','443'),
    died.replace('am_proc_died','am_crash'),died.replace('am_proc_died','am_anr')]) {
    const item = {depth:2,ms:200,events:events+'\n'+crash};
    const fail = fakeV9([{...item},{...item}],false,true);
    assert.equal(await fail.run(1,{strict:true,forceStop:true}),true);
    assert.equal(fail.result.steps[0].abort,true);
  }
});

test('V9 nghiêm · 200 ms được nhận, 200,001 ms phải bù, ghi mốc AX và khoảng nghỉ Back', async () => {
  const h = fakeV9([200.001,200].map(stopMs => ({depth:2,ms:200,stopMs})),false,true);
  assert.equal(await h.run(1,{strict:true,forceStop:true}),false);
  assert.deepEqual(h.result.v9.rounds.map(r => [r.valid,r.exitToForceStopMs,r.appliedToExitMs,r.backGapsMs]),
    [[false,200.001,259,[20]],[true,200,259,[20]]]);
  assert.match(h.result.steps[0].reason,/200 ms/);
  assert.deepEqual(h.result.v9.invalid,[1]);
  assert.deepEqual(h.result.v9.byMode[0].exitToForceStopMs,[200.001,200]);
  assert.equal(h.result.steps[0].status,'NOT_TESTED');
  const accepted = {...h.result.steps[1],round:1};
  for (const exitToForceStopMs of [null,undefined,NaN,-1,200.001]) {
    assert.equal(v9Summary([{...accepted,exitToForceStopMs}],1).validRounds,0);
  }
  for (const fields of [{anchors:0},{anchors:null},{am_proc_died:null},{am_crash:null},{am_kill:null}]) {
    const logcat = {...accepted.logcat,events:{...accepted.logcat.events,...fields}};
    assert.equal(v9Summary([{...accepted,logcat}],1).validRounds,0);
  }
});

test('V9 nghiêm · thoát sớm chỉ loại vòng đó, không gửi thêm Back, vẫn chạy bù', async () => {
  const h = fakeV9([{early:true,ms:200},{depth:2,ms:200}],false,true);
  assert.equal(await h.run(1,{strict:true,forceStop:true}),false);
  assert.deepEqual(h.result.v9.rounds.map(r => [r.valid,r.status,r.backCount,r.earlyExit]),
    [[false,'NOT_TESTED',1,true],[true,'PASS',2,false]]);
  assert.equal(h.calls.length,1);
});

test('V9 nghiêm · mất hoặc đổi PID trước lệnh dừng là abort dù logd tắt', async () => {
  for (const stopError of ['ASH_V9_PID_GONE','ASH_V9_PID_CHANGED']) {
    const h = fakeV9([{depth:2,ms:200,stopError,events:''},{depth:2,ms:200}],false,true);
    assert.equal(await h.run(1,{strict:true,forceStop:true}),true);
    assert.equal(h.result.steps[0].pidGone,stopError.endsWith('GONE'));
    assert.equal(h.result.steps[0].abort,true);
    assert.equal(h.result.steps[0].status,'PRODUCT_BUG_REPRODUCED');
  }
});

test('V9 nghiêm · crash khi mở lạnh vẫn được ghi khi chưa lấy được PID mới và thiếu đối chứng', async () => {
  const events = '101.100 101 102 I am_crash: [0,777,'+qaPkg+',0,RIENG]';
  const h = fakeV9([{depth:2,ms:200,events,failOpen:true,guardStopped:true},{depth:2,ms:200}],false,true);
  assert.equal(await h.run(1,{strict:true,forceStop:true}),true);
  const [t] = h.result.steps;
  assert.equal(t.logcatStatus,'DEVICE_LOGD_DISABLED_NOT_TESTED');
  assert.equal(t.abort,true);
  assert.equal(t.logcat.events.am_crash,1);
  assert.equal(t.logcat.events.am_proc_died,null);
  assert.equal(t.status,'PRODUCT_BUG_REPRODUCED');
  assert.doesNotMatch(h.result.logs['fast-1-events'],/RIENG/);
});

test('V9 · lỗi đọc events giữ bộ đếm chưa đo và chạy bù dù DropBox sạch', async () => {
  const h = fakeV9([{depth:2,ms:200,eventsError:true},{depth:2,ms:200}],false,true);
  assert.equal(await h.run(1,{strict:true}),false);
  const [t] = h.result.steps;
  assert.equal(t.logcatStatus,'DEVICE_LOGD_DISABLED_NOT_TESTED');
  assert.equal(t.logcat.ANR,null);
  assert.equal(t.crashEvidence.status,'PASS');
  assert.equal(t.abort,null);
  assert.equal(t.status,'NOT_TESTED');
  assert.deepEqual(h.result.v9.rounds.map(r => r.valid),[false,true]);
});

test('V9 nghiêm · loại vòng tự trở lại foreground, thiếu lệnh dừng hoặc mở lạnh giữ PID cũ', async () => {
  for (const [forceStop,item] of [[false,{returned:true}],[true,{returned:true}],
    [true,{stopError:'ASH_V9_STOP_FAILED'}],[true,{newPid:'442'}],[true,{stopMs:60}]]) {
    const h = fakeV9([{depth:2,ms:200,...item},{depth:2,ms:200}],false,true);
    assert.equal(await h.run(1,{strict:true,forceStop}),false);
    assert.deepEqual(h.result.v9.rounds.map(r => r.valid),[false,true]);
  }
});

test('V9 nghiêm · LOGCAT giữ chết trước force-stop và crash khi mở lạnh, bỏ đúng PID dừng', async () => {
  const death = '100.430 101 102 I ActivityManager: Process '+qaPkg+' (pid 442) has died';
  for (const [line,abort] of [[death,false],[death.replace('.430','.429'),true],
    [death.replace('442','443'),true],['101.100 101 102 I am_crash: [0,443,'+qaPkg+',0,err]',true]]) {
    const mainLog = finishLine(qaPkg,100310)+'\n'+line;
    const h = fakeV9([{depth:2,ms:200,mainLog}],false,true);
    assert.equal(await h.run(1,{strict:true,forceStop:true}),abort);
    assert.equal(h.result.steps[0].logcatStatus,'LOGCAT');
    assert.equal(h.result.steps[0].abort,abort);
  }
});

test('V9 NP05J · tách Back đầu và cuối, không suy ra PASS từ PID còn sống', async () => {
  const good = fakeV9([{depth:2,times:[80,211.25,410,500,570]},{}],false,true);
  assert.equal(await good.run(),false);
  const [fast,control] = good.result.steps;
  assert.equal(fast.firstBackToExitMs,1500);
  assert.equal(fast.lastBackToExitMs,500);
  assert.equal(fast.lastActionToExitMs,1865);
  assert.equal(fast.backs[1].poll.samples,5);
  assert.equal(fast.backs[1].poll.periodMs,198.75);
  assert.equal(fast.lastBackToExitErrorMs,198.75);
  assert.equal(good.result.v9.rounds[0].lastBackToExitErrorMs,198.75);
  assert.equal(control.lastBackToExitErrorMs,63);
  assert.equal(control.firstBackToExitMs,control.lastBackToExitMs);
  assert.equal(good.result.v9.validRounds,1);
  assert.equal(fast.logcat.FORTIFY,null);
  for (const change of [{noPoll:true},{duplicate:true},{exitMs:10},{exitMs:501},{exitMs:1001},
    {times:[100]},{times:[70,70,140]},{times:[80,60,130]},{times:[90,841]},
    {dropbox:'Permission Denial'},{exitDenied:true}]) {
    const h = fakeV9([change,{}],false,true);
    await assert.rejects(h.run(),Missing);
    assert.equal(h.result.v9.validRounds,0);
    assert.equal(h.result.steps[0].status,'NOT_TESTED');
    if (change.dropbox || change.exitDenied) {
      assert.equal(h.result.steps[0].abort,null);
      assert.equal(h.result.steps[0].lastBackToExitMs,90);
      assert.match(h.result.steps[0].reason,/DropBox|exit-info/);
    }
  }
  const changed = fakeV9([{newPid:'443',noPoll:true},{}],false,true);
  assert.equal(await changed.run(),true);
  assert.equal(changed.result.steps[0].abort,true);
});

test('V9 · mỗi Back chỉ nghỉ 800 ms một lần trên AVD và NP05J, kể cả Back trung gian', async () => {
  for (const [device,noWait] of [[false,false],[true,false],[true,true]]) {
    const h = fakeV9([{depth:3,noWait},{depth:2,noWait}],false,device);
    assert.equal(await h.run(),false);
    const backs = h.result.steps.flatMap(t => t.backs);
    const helperWaits = backs.filter(b => b.waitedMs === 800).length;
    assert.equal(helperWaits,device && !noWait ? 5 : 0);
    assert.equal(h.pauses.filter(ms => ms === 800).length + helperWaits,5);
    assert.equal(backs.filter(b => b.poll).length,device ? 2 : 0);
    assert.equal(h.pauses.filter(ms => ms === 1600).length,2);
  }
});

test('V9 · JDK/D8 SDK 35, adb giả nhận AX trước Back, không truyền PNG, dọn JAR',
  { skip: !process.env.JAVA_HOME || !process.env.ANDROID_HOME || process.platform !== 'win32' }, async () => {
    const h = fakeV9([{},{}], true);
    assert.equal(await h.run(), false);
    assert.equal(h.result.steps[0].lastActionToBackMs, 330.000002);
    assert.ok(h.result.steps[0].signal.ms < h.result.steps[0].lastActionToBackMs);
    assert.equal(h.result.steps[0].signal.attempt, 4);
    assert.deepEqual(h.calls.map(c => c[0]), ['mkdir','chmod','rm','rmdir']);
    assert.match(h.calls[2].at(-1), /\/ax\.jar$/);
  });

test('V9 · chặn AX muộn, mốc lặp, thiếu, đảo thứ tự hoặc timeout kèm tín hiệu', () => {
  const good = 'ASH_V9_AX 10 11 440000010 440000011 440000012 1 3';
  assert.equal(parseFast(good).observedMs, 440);
  for (const row of ['', good + '\n' + good, 'ASH_V9_AX 10 11 15 14 16 1 2',
    'ASH_V9_AX 10 11 14 14 16 1 1', 'ASH_V9_AX 10 12 11 14 15 1 1',
    'ASH_V9_AX 10 0 0 14 15 1 0', 'ASH_V9_AX 10 11 12 14 15 1 0',
    'ASH_V9_AX 10 11 440000011 450000010 460000000 1 4']) {
    assert.throws(() => parseFast(row), Missing);
  }
});

test('V9 · ngưỡng 500 và 1000 ms tính từ Back cuối đến wm_finish_activity', async () => {
  const h = fakeV9([500,501,1000,1001,548,627].flatMap(exitMs => [{ ms:500,exitMs },{}]));
  await assert.rejects(h.run(), /ngoài ngưỡng nhắm/);
  const { rounds, validRounds, passedRounds, outsideTarget, invalid, byMode } = h.result.v9;
  assert.equal(validRounds, 1);
  assert.equal(passedRounds, 1);
  assert.equal(rounds[0].status, 'PASS');
  assert.equal(rounds[0].lastActionToBackMs, 500);
  assert.equal(h.result.steps[0].backDoneMs, 540);
  assert.deepEqual(outsideTarget, [2,3,5,6]);
  assert.deepEqual(invalid, [4]);
  assert.ok(rounds.slice(1).every(r => r.status === 'NOT_TESTED' && !r.valid));
  assert.equal(byMode[1].notTested, 0);
  const crash = fakeV9([{ ms: 1001, log: '100.300 442 442 F libc: FORTIFY' },{}]);
  assert.equal(await crash.run(), true);
  assert.equal(crash.result.v9.validRounds, 0);
  assert.equal(crash.result.v9.abort, 1);
});

test('V9 · mở lại Ivory không đủ khi AX trước Back thiếu hoặc trùng nhãn', async () => {
  for (const hits of [0,2]) {
    const h = fakeV9([{ hits },{}]);
    await assert.rejects(h.run(), /trước Back/);
    assert.equal(h.result.steps[0].lostChange, null);
    assert.equal(h.result.steps[0].signal.confirmed, false);
    assert.equal(h.result.v9.validRounds, 0);
  }
  const timeout = fakeV9([{ timeout: true },{}]);
  await assert.rejects(timeout.run(), /440 ms/);
  assert.equal(timeout.result.steps[0].lastActionToBackMs, 441);
  assert.equal(timeout.result.steps[0].backExited, true);
  assert.equal(timeout.result.steps[0].lostChange, null);
  assert.equal(timeout.result.v9.validRounds, 0);
});

test('V9Ops · chia 20 vòng và không tính nhầm 7 control', () => {
  const ops = v9Operations(['--v9-ops=theme,highlight,FSRS'], 20);
  const plan = v9Summary([], 20, ops);
  assert.deepEqual(plan.byOp.map(t => t.total), [7,7,6]);
  assert.deepEqual(plan.byMode.map(t => t.total), [20,7]);
  assert.equal(plan.validRounds, 0);
  assert.deepEqual(v9Operations([],1), ['theme']);
  for (const spec of ['theme,THEME','ghi-chú','fsrs,','']) {
    assert.throws(() => v9Operations(['--v9-ops=' + spec],20), Missing);
  }
  assert.throws(() => v9Operations(['--v9-ops=theme,fsrs'],1), Missing);
});

test('V9 · ValidTarget giữ vòng thiếu, chạy bù tới đủ 20 và kiểm ảnh theo tên từng lượt', async () => {
  const h = fakeV9([{ timeout: true },{}, {},{ overlay: true }, { exitMs: 501 },{},
    ...Array.from({ length: 40 }, () => ({}))]);
  assert.equal(await h.run(20), false);
  const { repeat, validTarget, maxRounds, validRounds, passedRounds, notTested, rounds } = h.result.v9;
  assert.deepEqual([repeat,validTarget,maxRounds,validRounds,passedRounds,notTested], [23,20,40,20,20,3]);
  assert.ok(rounds.slice(0,3).every(r => !r.valid && r.status === 'NOT_TESTED'));
  assert.equal(v9ImagesComplete(h.result), true);
  for (const name of ['fast-4-before','fast-4-reopened','control-4-applied']) {
    const images = h.result.images.filter(file => file !== 'V9-avd/' + name + '.png');
    assert.equal(v9ImagesComplete({ ...h.result, images }), false);
  }
});

test('V9 · ValidTarget dừng ở 2×N, không xóa lỗi sản phẩm khi chạy bù', async () => {
  const short = fakeV9(Array.from({ length: 8 }, () => ({ hits: 0 })));
  await assert.rejects(short.run(2), /0\/2 vòng hợp lệ sau 4 vòng/);
  assert.equal(short.result.v9.notTested, 4);
  const crash = fakeV9([{ timeout: true, log: '100.300 442 442 F libc: FORTIFY' },{}, {},{}]);
  assert.equal(await crash.run(1), true);
  assert.equal(crash.result.v9.abort, 1);
  assert.equal(crash.result.v9.validRounds, 1);
  const loss = fakeV9([{ lost: true },{}]);
  assert.equal(await loss.run(1), true);
  assert.equal(loss.result.v9.validRounds, 1);
  assert.equal(loss.result.v9.passedRounds, 0);
});

test('V9 · ValidTarget chỉ nhận 1–100 cho V9 trên AVD', () => {
  assert.equal(v9Target([]), undefined);
  assert.equal(v9Target(['--valid-target=100']), 100);
  for (const bad of ['0','-1','1.2','101','','NaN']) {
    assert.throws(() => v9Target(['--valid-target=' + bad]), Missing);
  }
  assert.throws(() => v9Target(['--valid-target=2','--valid-target=3']), Missing);
  for (const [id,target] of [['V9','win'],['V10','avd']]) {
    const child = spawnSync(process.execPath, [path.join(qaDir,'run.mjs'),
      id,target,'1','unused','--valid-target=20'], { encoding: 'utf8', windowsHide: true });
    assert.notEqual(child.status, 0);
    assert.match(child.stderr, /ValidTarget cần ca V9/);
  }
});

test('PowerShell · V9Ops giữ danh sách, mặc định chạy mỗi thao tác một lần',
  { skip: process.platform !== 'win32' }, () => {
    const invoke = extra => JSON.parse(command('powershell.exe', ['-NoProfile','-NonInteractive','-Command',
      'function node { $global:LASTEXITCODE = 0; $args | ConvertTo-Json -Compress }; ' +
      '& .\\run-qa.ps1 -Cases V9 -Targets avd -V9Ops theme,highlight,fsrs ' + extra], { cwd: qaDir }));
    const args = invoke('');
    assert.equal(args[3], '3');
    assert.equal(args.at(-1), '--v9-ops=theme,highlight,fsrs');
    const target = invoke('-ValidTarget 20');
    assert.equal(target[3], '20');
    assert.equal(v9Target(target), 20);
    assert.deepEqual(v9Operations(target,20), ['theme','highlight','fsrs']);
    assert.deepEqual(invoke('-V9Strict -V9ForceStop').slice(-2),['--v9-strict','--v9-force-stop']);
  });

test('V9 · hai lượt abort chỉ tính một vòng, mất theme độc lập, giữ độ trễ theo chế độ', async () => {
  const { result, run } = fakeV9([
    { log: '100.100 596 601 I ActivityManager: Process ' + pkg + ' (pid 442) has died' },
    { log: '100.200 442 445 F libc: SIGABRT' }, { lost: true }, {}, {}, {},
  ]);
  assert.equal(await run(), true);
  assert.equal(result.v9.abort, 1);
  assert.equal(Object.keys(result.logs).length, 6);
  assert.match(result.logs['fast-1-logcat'], /has died/);
  assert.doesNotMatch(result.logs['fast-1-logcat'], /cũ/);
  assert.equal(result.v9.lostChange, 1);
  assert.deepEqual(result.v9.rounds.map(r => r.status), ['PRODUCT_BUG_REPRODUCED','PRODUCT_BUG_REPRODUCED','PASS']);
  assert.deepEqual(result.steps.map(t => [t.abort,t.lostChange]),
    [[true,false],[true,false],[false,true],[false,false],[false,false],[false,false]]);
  for (const m of result.v9.byMode) {
    assert.deepEqual(m.toBackMs, result.steps.filter(t => t.mode === m.mode).map(t => t.toBackMs));
    assert.equal(m.toBackMs.length, 3);
  }
});

test('V9 · am_anr chỉ nhận đúng PID và đúng gói, ANR loại vòng khỏi mẫu hợp lệ', async () => {
  const event = (pid, name) => '100.003 596 601 I am_anr: [0,' + pid + ',' + name + ',42,timeout]';
  const log = [event(4423,pkg),event(442,qaPkg),event(442,pkg + ':renderer'),event(442,pkg)].join('\n');
  const h = fakeV9([{ log },{}]);
  assert.equal(await h.run(),true);
  assert.equal(h.result.steps[0].logcat.ANR,1);
  assert.equal(h.result.steps[0].logcat.lines,1);
  assert.equal(h.result.v9.rounds[0].status,'PRODUCT_BUG_REPRODUCED');
  assert.equal(h.result.v9.validRounds,0);
  assert.equal(h.result.v9.passedRounds,0);
  assert.equal(logSummary(event(541,qaPkg),qaPkg,'442','541').ANR,1);
  assert.equal(logSummary(event(442,pkg),qaPkg,'442').lines,0);
});

test('V9 · chỉ có mốc hoặc PID khác thì cả fast và control đều thiếu bằng chứng', async () => {
  const h = fakeV9([{ log:'', lost:true },{ log:'100.003 4423 4423 I app: unrelated' }]);
  await assert.rejects(h.run(), /Thiếu dòng logcat/);
  assert.deepEqual(h.result.steps.map(t => t.status), ['NOT_TESTED','NOT_TESTED']);
  assert.equal(h.result.v9.validRounds,0);
  const retry = fakeV9([{ log:'' },{}, {},{}]);
  assert.equal(await retry.run(1),false);
  assert.equal(retry.result.v9.repeat,2);
});

test('V9 · một Back chưa thoát hoặc mất mốc log thì không PASS, vẫn giữ bằng chứng chết khi mở lại lỗi', async () => {
  const overlay = fakeV9([{ overlay: true, log:'' }, {}]);
  await assert.rejects(overlay.run(), /foreground/);
  assert.equal(overlay.result.steps[0].backExited, false);
  assert.equal(overlay.result.steps[0].backs.length,6);
  assert.match(overlay.result.steps[0].reason,/foreground.*Thiếu dòng logcat/);
  assert.equal(overlay.result.steps[0].lostChange, null);
  assert.equal(overlay.result.v9.notTested, 1);
  await assert.rejects(fakeV9([{ noMarker: true }, {}]).run(), /mốc V9/);
  assert.equal(await fakeV9([{}, {}]).run(), false);
  const deep = fakeV9([{depth:3},{depth:2}]);
  assert.equal(await deep.run(),false);
  assert.equal(deep.result.v9.validRounds,1);
  assert.equal(deep.result.v9.rounds[0].lastActionToExitMs,2475);
  assert.equal(deep.result.v9.rounds[0].lastBackToExitMs,110);
  assert.deepEqual(deep.result.steps.map(t => t.backs.length),[3,2]);
  for (const log of ['100.600 442 1 I AshLifecycle: onResume',finishLine(qaPkg,100600),
    finishLine(pkg,100200),finishLine(pkg,100600)+'\n'+finishLine(pkg,100601)]) {
    await assert.rejects(fakeV9([{log},{}]).run(),Missing);
  }
  assert.equal(await fakeV9([{ lost: true }, {}]).run(), true);
  assert.equal(await fakeV9([{ newPid: '541' }, {}]).run(), true);
  const crash = fakeV9([{ failOpen: true, log: '100.300 442 442 F libc: FORTIFY' }, {}]);
  assert.equal(await crash.run(), true);
  assert.equal(crash.result.steps[0].abort, true);
  assert.equal(crash.result.steps[0].lostChange, null);
});

test('V9 · chờ nền Ivory, không suy diễn từ thời gian hoặc ảnh mở lại', () => {
  const dark = themeFrame(0x161a20ff), light = themeFrame(0xfbf9f5ff), white = themeFrame(0xffffffff);
  const frames = [dark,light];
  const capture = captureTheme({ png: () => frames.shift() }, 0, () => 550);
  assert.equal(capture.frame, light);
  assert.deepEqual(capture.samples.map(x => x.theme), ['dark','ivory']);
  assert.equal(captureTheme({ png: () => dark }, 0, () => 740).samples.length, 1);
  assert.equal(captureTheme({ png: () => white }, 0, () => 600).appliedTheme, null);
});

test('V9 · hỗ trợ token nền UI v2, nhãn badge Thẻ đến hạn và tiến độ Thẻ x/N', () => {
  assert.deepEqual(settingsTheme(themeFrame(0x10151cff)), { theme: 'dark', votes: { ivory: 0, dark: 8 } });
  assert.deepEqual(settingsTheme(themeFrame(0xfbfcfdff)), { theme: 'ivory', votes: { ivory: 8, dark: 0 } });
  assert.deepEqual(settingsTheme(themeFrame(0xffffffff)), { theme: null, votes: { ivory: 0, dark: 0 } });
  for (const label of ['Thẻ', 'Thẻ ghi nhớ', 'Thẻ 6 đến hạn, Thẻ ghi nhớ', 'Thẻ 100+ đến hạn, Thẻ ghi nhớ']) {
    assert.ok(flashcardNavRx.test(label), label);
  }
  assert.equal(fsrsDue([node('TextView', 'Thẻ 1/6')]), 6);
  assert.equal(fsrsDue([node('TextView', 'Thẻ 2/6')]), 5);
  assert.equal(fsrsDue([node('RadioButton', 'Ôn tập (0)'), node('TextView', 'Không có thẻ đến hạn')]), 0);
  assert.throws(() => fsrsDue([node('TextView', 'Thẻ 1/100+')]), Missing);
});

test('V9 · lề trái Cài đặt của audit t2', offline, () => {
  assert.equal(settingsTheme(read('_verify/V9-t2-theme-ivory-applied-before-back.png')).votes.ivory, 8);
  assert.equal(settingsTheme(read('_verify/V9-t2-b-relaunch.png')).votes.dark, 8);
});

test('V9 · XML phoneL chỉ có nhãn đích ở Ivory, hai nút không cần xuất checked', offline, () => {
  for (const mode of ['hybrid','ivory']) {
    const nodes = parse(read('_data/android/ui-phoneL-settings-general-themesel-port-' + mode + '.xml').toString(), pkg);
    const hits = nodes.filter(n => n.visible && n.cls === 'TextView' && n.label === ivoryHint);
    assert.equal(hits.length, mode === 'ivory' ? 1 : 0);
    assert.equal(nodes.find(n => n.label === 'Sáng').checked, false);
  }
});

const baseline = path.resolve(old, '../../2026-12-18/baseline/0241ca3/dc190c7d-daa6-4c3b-bf4e-6ae40e800cff/V9-avd');
test('V9 · ảnh nhanh cũ còn tối dù mở lại sáng', { skip: !fs.existsSync(baseline) }, () => {
  for (const mode of ['fast','control']) {
    const themes = ['before','applied','reopened'].map(step =>
      settingsTheme(fs.readFileSync(path.join(baseline, mode + '-1-' + step + '.png'))).theme);
    assert.deepEqual(themes, ['dark', mode === 'fast' ? 'dark' : 'ivory', 'ivory']);
  }
});

const node = (cls, label, visible = true) => ({ cls, label, visible });
const editor = [node('Button','Đóng khung ghi chú highlight'), node('TextView','đoạn thử')];
const pin = node('Button','Mở highlight: đoạn thử');
function dataV9(op, { hits = 1, lost = false, incomplete = false, empty = false, overlay = [], log, depth = 1, strict = false } = {}) {
  const result = { steps: [], shots: [] };
  const c = { result, step(name, t) {
    result.steps.push({ name, ...t });
    sent = false;
    id = undefined;
  },
    shot: key => result.shots.push(key), log: key => key };
  const button = label => ({ ...node('Button',label), b: [0,0,20,20], clickable: true });
  const left = count => node('View','Còn ' + count + ' thẻ');
  const done = [button('Ôn tập (0)'), node('TextView','Đã ôn xong các thẻ đến hạn'), button('Quản lý thẻ (7)')];
  const fields = [node('EditText',''),node('EditText','')];
  let foreground = false, marker, id, sent = false, added = false, page, count, checked;
  const stillOpen = () => count < depth || overlay.includes(result.steps.length+1);
  const a = {
    name: qaPkg, info:{width:1080,height:2400}, active: () => foreground,
    assertForeground() { assert.ok(foreground); checked = true; },
    start() { foreground = true; page = 'start'; },
    exit() { foreground = false; },
    shell(cmd, ...args) {
      if (cmd === 'log') marker = args.at(-1);
      else if (cmd === 'date') return '100';
      else if (cmd === 'pidof') return '442';
      else assert.fail(cmd);
    },
    adb(args) {
      assert.equal(args[0], 'logcat');
      if (log === 'error') throw new Error('adb logcat failed');
      if (log === 'empty') return '';
      return '100.002 100 100 I ASH_QA_V9: ' + marker +
        (log === 'marker' || stillOpen() ? '' : '\n' + finishLine(qaPkg,100480 + (count-1)*1000));
    },
    png: () => 'png', reader() { page = 'reader'; },
    draft: () => [...editor,...fields],
    type(field, text) {
      if (!id) id = text;
      return [...fields, button('Lưu thẻ')];
    },
    tapXY() { assert.ok(empty && id); added = true; page = 'cards'; },
    tap(rx) {
      const dest = ['Thẻ','Hiện đáp án','Tạo thẻ mới','Thẻ cơ bản','Hiện mục lục','Ghi chú (','Đóng mục lục','Thêm thẻ']
        .find(label => rx.test(label));
      assert.ok(dest, rx.source);
      page = dest;
    },
    dump() {
      if (page === 'start') return [node('TextView','Tổng quan học tập')];
      if (page === 'Ghi chú (') {
        const found = sent && !lost;
        return [button('Ghi chú (' + (incomplete ? 2 : Number(found)) + ')'), ...(found ? [button(id + ' tr. 1')] : [])];
      }
      if (page === 'Đóng mục lục') return [];
      if (page === 'Thêm thẻ') return [button(id),button('Lưu highlight')];
      if (page === 'Thẻ cơ bản') return fields;
      const count = empty ? 1 : 4;
      if (page === 'Hiện đáp án') return [left(count), button('3 · Tốt 3 ngày')];
      if (sent && !lost) return empty ? done : [left(count-1)];
      if (empty && !added) return done;
      return [left(count),button('Hiện đáp án'),node('TextView',id ?? 'qa')];
    },
  };
  const input = (...args) => {
    assert.ok(checked);
    checked = false;
    if (!args.length) {
      assert.ok(foreground && sent);
      count++;
      foreground = stillOpen();
      return backLine(360 + (count-1)*1000);
    }
    const [x,y,operation,label,expected] = args;
    assert.ok(marker && foreground && !sent);
    assert.equal(expected, 1);
    const target = operation === 'highlight' ? pin.label : empty ? done[1].label : 'Còn 3 thẻ';
    assert.equal(Buffer.from(label,'base64url').toString(), (strict ? 'strict\n' : '') + target);
    assert.deepEqual([x,y], [10,10]);
    sent = true;
    count = strict ? depth : 1;
    foreground = stillOpen();
    if (strict) {
      const last = (180 + (depth-1)*70)*1e6;
      return [tapLine,'ASH_V9_SIGNAL 0 50000000 100000000 150000000 1 2',
        ...Array.from({length:depth},(_,i) => backLine(180+i*70)),
        `ASH_V9_POLL ${last} 2 420000000 510000000`].join('\n');
    }
    return [tapLine,backLine(360),'ASH_V9_AX 0 330000000 350000000 360000000 400000000 ' + hits + ' 5'].join('\n');
  };
  return { result, run: validTarget => runV9(a,c,1,[op].flat(),{ validTarget, strict, pause: () => {}, input }) };
}

test('V9 nghiêm AVD · ba Back từ Reader và phiên ôn, hai Back sau thẻ cuối, dùng mốc rời foreground', async () => {
  for (const [op,empty,depth] of [['highlight',false,3],['fsrs',false,3],['fsrs',true,2]]) {
    const h = dataV9(op,{strict:true,depth,empty});
    assert.equal(await h.run(1),false);
    const [r] = h.result.v9.rounds;
    assert.equal(r.backCount,depth);
    assert.equal(r.timingSource,'topResumedActivity');
    assert.equal(r.lastActionToExitMs,420);
    assert.deepEqual(r.logSources,['LOGCAT']);
    assert.equal(r.valid,true);
  }
});

test('V9 · mất highlight đã xác nhận luôn dừng P0, kể cả khi logcat thiếu hoặc lỗi', async () => {
  for (const log of ['marker','empty','error']) {
    const h = dataV9('highlight',{ lost:true, log });
    assert.equal(await h.run(4),true);
    assert.equal(h.result.p0,true);
    assert.equal(h.result.steps[0].status,'PRODUCT_BUG_REPRODUCED');
    assert.equal(h.result.v9.repeat,1);
    assert.equal(h.result.v9.validRounds,0);
    assert.match(h.result.steps[1].name,/P0/);
  }
  const partial = dataV9('highlight',{ lost:true, log:'marker', incomplete:true });
  await assert.rejects(partial.run(),Missing);
  assert.ok(!partial.result.p0);
});

test('V9 · FSRS đã giảm nhưng Back về kho thẻ vẫn chưa kết luận, chạy bù đúng thao tác', async () => {
  const h = dataV9(['highlight','fsrs'], { overlay: [2] });
  assert.equal(await h.run(2), false);
  const first = h.result.steps[1];
  assert.equal(first.signal.confirmed, true);
  assert.equal(first.backExited, false);
  assert.equal(first.lostChange, null);
  assert.equal(first.status, 'NOT_TESTED');
  assert.deepEqual(h.result.v9.rounds.map(r => r.op), ['highlight','fsrs','fsrs']);
  assert.deepEqual(h.result.v9.byOp.map(r => r.validRounds), [1,1]);
  const p0 = dataV9('highlight', { lost: true });
  assert.equal(await p0.run(20), true);
  assert.equal(p0.result.p0, true);
  assert.equal(p0.result.v9.repeat, 1);
});

test('V9 · lưu highlight và chấm Tốt xác nhận trước Back rồi kiểm lại sau mở', async () => {
  for (const op of ['highlight','fsrs']) {
    const nested = dataV9(op,{depth:4});
    assert.equal(await nested.run(),false);
    assert.equal(nested.result.steps[0].backs.length,4);
    assert.equal(nested.result.steps[0].lastBackToExitMs,120);
    assert.equal(nested.result.steps[0].lastActionToExitMs,3480);
    assert.equal(nested.result.v9.validRounds,1);
    const h = dataV9(op);
    assert.equal(await h.run(), false);
    assert.deepEqual(h.result.shots, [op + '-fast-1-before', op + '-fast-1-reopened']);
    assert.equal(h.result.v9.validRounds, 1);
    assert.equal(h.result.v9.byOp[0].passedRounds, 1);
    assert.equal(h.result.steps[0].signal.ms, 350);
    assert.equal(h.result.steps[0].lastActionToBackMs, 360);
    const missing = dataV9(op, { hits: 0, lost: true });
    await assert.rejects(missing.run(), /tín hiệu lưu/);
    assert.equal(missing.result.steps[0].lostChange, null);
    assert.equal(missing.result.v9.validRounds, 0);
    assert.ok(!missing.result.p0);
    const loss = dataV9(op, { lost: true });
    assert.equal(await loss.run(), true);
    assert.equal(loss.result.v9.lostChange, 1);
    assert.equal(loss.result.v9.passedRounds, 0);
    assert.equal(!!loss.result.p0, op === 'highlight');
  }
  const partial = dataV9('highlight', { lost: true, incomplete: true });
  await assert.rejects(partial.run(), /mở lại/);
  assert.ok(!partial.result.p0);
  const extra = dataV9('fsrs', { empty: true });
  assert.equal(await extra.run(), false);
  assert.match(extra.result.steps[0].addedCard, /^qav/);
  assert.equal(extra.result.steps[0].reopened, 0);
});

test('V9 · hàng đợi FSRS phoneL từ XML audit, kể cả thẻ ảnh và trạng thái đã ôn xong', offline, () => {
  const xml = name => parse(read('_data/android/ui-phoneL-flashcards-' + name + '-port-obsidian.xml').toString(), pkg);
  assert.equal(fsrsDue(xml('flipped')), 4);
  assert.equal(fsrsDue(xml('image-occlusion-revealed')), 3);
  assert.equal(fsrsDue(xml('cloze-revealed')), 1);
  assert.equal(fsrsDue(xml('deck-overview')), 0);
  assert.throws(() => fsrsDue(xml('manage-list')), Missing);
});

test('H-002 · nút lề đúng trích đoạn phải tăng, đóng form hoặc nút cũ chưa đủ', () => {
  const probe = highlightProbe([pin], editor);
  for (const nodes of [[], [pin], [pin, node('Button','Mở highlight: khác')], editor]) {
    assert.equal(probe(nodes).confirmed, false);
  }
  assert.equal(probe([pin, pin]).confirmed, true);
  assert.equal(highlightProbe([], editor)([{ ...pin, visible: false }]).confirmed, false);
  assert.throws(() => highlightProbe([], []), Missing);
});

test('H-002 · XML audit cho thấy nút Lưu bị thanh tua che, đọc bounds mới sau cuộn', offline, async () => {
  const xml = name => parse(read('_data/android/ui-phoneL-reader-' + name + '-port-obsidian.xml').toString(), pkg);
  const draft = xml('highlight-create'), reader = xml('open');
  const probe = highlightProbe(reader, draft);
  assert.equal(probe(reader).confirmed, false);
  assert.equal(probe([...reader, node('Button','Mở highlight: em')]).confirmed, true);
  const b = [594,1800,907,1935];
  const calls = [];
  const host = { shell: (...args) => calls.push(args), dump: () =>
    draft.map(n => n.label === 'Lưu highlight' ? { ...n, b } : n) };
  assert.deepEqual(await highlightSave(host, draft), b);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ['input','swipe']);
});

test('H-002 · thẻ cần tổng tăng và mã mặt trước trong danh sách', () => {
  const probe = cardProbe(7, 'qa123');
  const total = n => node('ToggleButton','Quản lý thẻ (' + n + ')');
  const front = node('TextView','qa123');
  assert.equal(probe([total(8),front]).confirmed, true);
  for (const nodes of [[total(7),front],[total(8)],[total(8),node('EditText','qa123')],[front]]) {
    assert.equal(probe(nodes).confirmed, false);
  }
});

test('H-002 · đo từ cây đầu tiên xác nhận lưu, tính cả thời gian chụp và Back', async () => {
  const trial = { kind: 'note' };
  let ms = 0;
  const a = { tapXY() {}, dump() { ms += 1500; return ms > 1500 ? [pin] : []; },
    png() { ms += 260; return 'ảnh'; }, back() { ms += 40; } };
  assert.equal(await observeSave(a, trial, [], highlightProbe([], editor), () => ms), 'ảnh');
  assert.equal(trial.tapToSignalMs, 3000);
  assert.equal(trial.signalToBackMs, 300);
  assert.equal(trial.tapToBackMs, 3300);
  assert.equal(trial.aim500ms, true);
});

test('H-002 · thiếu tín hiệu riêng highlight vẫn chạy đủ ghi chú và thẻ', async () => {
  const c = { result: {}, step() {} };
  let taps = 0;
  const a = { tapXY() { taps++; }, dump: () => [] };
  await assert.rejects(runTrials(c, async trial => {
    if (trial.kind === 'highlight') return observeSave(a, trial, [], highlightProbe([], editor));
    Object.assign(trial, { count: 7, signal: { confirmed: true }, signalToBackMs: 450,
      reopened: { count: 8, found: true } });
  }), /highlight: không có tín hiệu lưu quan sát được/);
  assert.equal(taps, 1);
  assert.equal(c.result.trials.filter(t => t.status === 'PASS').length, 20);
  const summary = trialSummary(c.result.trials);
  assert.deepEqual(summary.map(t => t.status), ['NOT_TESTED','PASS','PASS']);
  assert.equal(summary[0].reason, 'highlight: không có tín hiệu lưu quan sát được');
  assert.ok(c.result.trials.slice(0,10).every(t => t.status === 'NOT_TESTED' && t.reason.includes('highlight:')));
  assert.ok(!c.result.p0);
});

test('H-002 · chỉ báo P0 sau tín hiệu đã xác nhận, đúng hạn và danh sách đầy đủ', async () => {
  for (const [confirmed, ms, complete] of [[false,300,true],[true,1001,true],[true,300,false],[true,1000,true]]) {
    const c = { result: {}, step() {} };
    const result = runTrials(c, trial => Object.assign(trial, { count: 7, signal: { confirmed }, signalToBackMs: ms,
      reopened: { count: 7, found: false, complete } }));
    if (confirmed && ms <= 1000 && complete) {
      assert.equal(await result, true);
      assert.equal(c.result.p0, true);
    } else {
      await assert.rejects(result, Missing);
      assert.ok(!c.result.p0);
    }
  }
});
