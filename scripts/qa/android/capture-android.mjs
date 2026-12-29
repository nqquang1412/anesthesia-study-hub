// CDP xác minh màn và đo DOM trên AVD. Ảnh lấy từ screencap.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import {
  checkRun, Missing, need, plain, qa, runDelay, seedHash, sha256, themes, watchSignals,
} from '../shared/common.mjs';
import { avdOptions, emulator, qaPkg, readApk, readApkBuildMeta } from './android-host.mjs';
import { avd } from './android-display.mjs';
import { init, screen } from './android.mjs';
import { restoreSeed } from './android-seed.mjs';
import { androidMatrixOrder, visitPortraitTheme } from './android-matrix.mjs';
import { verifyTarget, withObsidian } from './android-rm07.mjs';
import { UiError } from './android-home.mjs';
import { atScreen } from './axe-android.mjs';
import { CdpUnavailable, evaluateCdp, pageIds, selectPage, withWebView } from './android-preflight-dom.mjs';
import { listTargets } from '../shared/cdp.mjs';
import { imeFrame } from '../shared/ime-measure.mjs';
import { dryRun, finish, missing, newRun, outputDir, plan, savePng, verifySeed } from '../shared/baseline-common.mjs';
import { maskExpression, projectMasks, validRect } from '../shared/masks.mjs';

function checkBuild(apk) {
  need(!apk.apkBuildWarning && apk.apkRefSha && apk.apkAbi === 'x86_64' &&
    path.basename(apk.apkBuild) === 'build-' + apk.apkRefSha.slice(0, 7) + '.json',
    'Cần build-<sha7>.json khớp SHA-256 của APK x86_64 và refSha đầy đủ');
  verifySeed();
}

function verifyFiles(file) {
  file = plain(path.resolve(file));
  need(path.extname(file).toLowerCase() === '.apk' && !/[\\/]data[\\/]secrets[\\/]/i.test(file), 'Cần tệp APK QA');
  const prefix = need(path.basename(file).match(/^([0-9a-f]{7})-/i)?.[1], 'Thiếu mã build APK QA');
  plain(path.join(path.dirname(file), 'build-' + prefix + '.json'));
  plain(path.join(path.dirname(file), 'build.json'));
  const apkSha256 = sha256(file);
  const meta = readApkBuildMeta(file, apkSha256);
  checkBuild(meta);
  return { refSha: meta.apkRefSha, apkSha256 };
}

class Unmeasured extends Missing {}

function guardAvd(a) {
  try { verifyTarget(a, 'avd'); }
  catch { throw new Error('avd-guard'); } // Không hạ lỗi xác minh đích thành thiếu một ô.
}

// Không dùng đồng hồ hệ thống. Luôn kiểm đích lại, kể cả từng bước dọn.
export async function withDemoMode(a, work) {
  const key = 'sysui_demo_allowed';
  const shell = (...args) => { guardAvd(a); return a.shell(...args); };
  const get = () => {
    const value = shell('settings', 'get', 'global', key).trim();
    if (!/^(?:null|0|1)$/.test(value)) throw new Error('demo-setting');
    return value;
  };
  const original = get();
  const demo = a.run.systemUiDemo = { original, commands: [], configured: false, exited: false, restored: false };
  const broadcast = (command, ...extras) => {
    if (command !== 'exit') checkRun(a.run);
    const reply = shell('am', 'broadcast', '-a', 'com.android.systemui.demo', '-e', 'command', command, ...extras);
    if (!/Broadcast completed:\s*result=0\b/.test(reply)) throw new Error('demo-broadcast');
    demo.commands.push({ command, extras });
  };
  try {
    checkRun(a.run);
    shell('settings', 'put', 'global', key, '1');
    if (get() !== '1') throw new Error('demo-setting');
    broadcast('enter');
    broadcast('clock', '-e', 'hhmm', '1200');
    broadcast('battery', '-e', 'level', '100', '-e', 'plugged', 'false');
    broadcast('network', '-e', 'wifi', 'show', '-e', 'level', '4', '-e', 'mobile', 'show',
      '-e', 'level', '4', '-e', 'datatype', 'none');
    broadcast('notifications', '-e', 'visible', 'false');
    demo.configured = true;
    checkRun(a.run);
    return await work();
  } finally {
    try { broadcast('exit'); demo.exited = true; }
    catch { /* Vẫn phải trả khóa cũ nếu broadcast thất bại. */ }
    try {
      if (original === 'null') shell('settings', 'delete', 'global', key);
      else shell('settings', 'put', 'global', key, original);
      demo.after = get();
      demo.restored = demo.after === original;
    } catch { /* Không đưa lỗi transport hay nội dung shell vào manifest. */ }
    if (!demo.exited || !demo.restored) {
      a.run.cleanupError = [a.run.cleanupError, 'Không xác nhận được exit hoặc khôi phục sysui_demo_allowed']
        .filter(Boolean).join(' · ');
    }
  }
}

// /json/list của Android WebView trả kích thước và vị trí màn hình vật lý.
// Chỉ lấy bốn số của đúng target đã qua atScreen, bỏ toàn bộ description.
function targetFrame(target) {
  try {
    const d = JSON.parse(target.description);
    const frame = { source: 'CDP target', x: d.screenX, y: d.screenY, width: d.width, height: d.height };
    if (d.attached !== false && d.visible !== false && validRect(frame, 1080, 2400)) return frame;
  } catch { /* Một số WebView không công bố hình học qua CDP. */ }
  return null;
}

async function axFrame(a) {
  const frames = new Map();
  for (const node of await a.dump()) {
    if (node.cls !== 'WebView' || !node.visible) continue;
    const [x, y, r, b] = node.b;
    const frame = { source: 'AX WebView', x, y, width: r - x, height: b - y };
    if (validRect(frame, 1080, 2400)) frames.set(node.b.join(), frame);
  }
  if (frames.size !== 1) throw new Unmeasured('Không xác định được một khung WebView qua CDP/AX');
  return frames.values().next().value;
}

// innerWidth/Height làm tròn theo CSS px. Nếu target công bố một khung
// không khớp, đo lại bằng AX rồi đọc DOM lần cuối sau khi dump kết thúc.
function matchesViewport(frame, { width, height, dpr }) {
  return [width, height, dpr].every(n => Number.isFinite(n) && n > 0) &&
    Math.abs(width * dpr - frame.width) <= dpr && Math.abs(height * dpr - frame.height) <= dpr;
}

function paletteIme(a) {
  try {
    const { open, imeTopPx, source } = imeFrame(a.shell('dumpsys', 'input_method'), a.shell('dumpsys', 'window'), a.info);
    if (open && Number.isInteger(imeTopPx)) return { status: 'MEASURED', source, imeTopPx };
  } catch {
    // Lỗi mất foreground vẫn phải dừng trước screencap.
    a.assertForeground();
  }
  return { status: 'NOT_MEASURED' };
}

// Xóa đúng tệp tên ngẫu nhiên trên chính AVD sở hữu cổng, kể cả nếu pull lỗi.
export function pullPng(a, out, checkPid) {
  const id = randomUUID();
  const remote = '/data/local/tmp/ash_0d_' + id + '.png';
  const temp = plain(path.join(out, '.pull-' + id + '.part'));
  need(!fs.existsSync(temp), 'Tệp tạm đã tồn tại');
  guardAvd(a);
  checkPid();
  try {
    a.shell('screencap', '-p', remote);
    guardAvd(a);
    checkPid();
    a.adb(['pull', remote, temp]);
    guardAvd(a);
    checkPid();
    return fs.readFileSync(plain(temp));
  } finally {
    try {
      guardAvd(a);
      a.shell('rm', '-f', remote);
    } catch {
      a.run.cleanupError = 'Không xác nhận được đã dọn ảnh tạm trên AVD';
      throw new Error('png-cleanup');
    } finally {
      if (fs.existsSync(plain(temp))) fs.unlinkSync(temp);
    }
  }
}

export async function captureCell(a, cell, out, list = listTargets, read = evaluateCdp) {
  guardAvd(a);
  checkRun(a.run);
  return withWebView(a, async (port, verifyPid) => {
    const checkPid = () => { checkRun(a.run); verifyPid(); };
    const probe = '(' + atScreen + ')(' + JSON.stringify(cell.theme) + ',' + JSON.stringify(cell.screen) + ')';
    // Lấy hình học từ chính lượt liệt kê chọn được trang, kể cả khi phải thử lần hai.
    let targets;
    const discover = async (...args) => (targets = await list(...args));
    const match = async (port, id) => {
      const hit = await read(port, id, { expression: probe, returnByValue: true, silent: true, timeout: 3000 });
      need(typeof hit === 'boolean', 'Chưa xác minh được màn Tauri');
      return hit ? true : null;
    };
    const { id, cdp } = await selectPage(port, discover, match, checkPid, cell.screen);
    const cdpFrame = targetFrame(targets.find(t => pageIds([t]).includes(id)));
    guardAvd(a);
    checkPid();
    let frame = cdpFrame ?? await axFrame(a);
    if (cell.screen === 'palette') cell.ime = paletteIme(a);
    const measure = async () => {
      guardAvd(a);
      checkPid();
      let sample;
      try {
        sample = await read(port, id, {
          expression: '(' + probe + ') ? ' + maskExpression + ' : null',
          returnByValue: true, silent: true, timeout: 3000,
        });
      } catch (error) {
        // Chỉ hạ lỗi đọc DOM của ô này. withWebView vẫn kiểm PID và dọn forward.
        if (!(error instanceof Missing)) throw error;
        throw new CdpUnavailable('Không đọc được vùng che DOM qua CDP', cdp);
      }
      if (!sample) throw new Unmeasured('Trang Tauri đã đổi trước khi đo vùng che');
      return sample;
    };
    let sample = await measure();
    if (cdpFrame && !matchesViewport(frame, sample)) {
      guardAvd(a);
      checkPid();
      frame = await axFrame(a);
      sample = await measure();
    }
    if (!matchesViewport(frame, sample)) throw new Unmeasured('Viewport không khớp khung WebView');
    const { width, height, dpr } = sample;
    cell.viewport = { width, height, dpr };
    cell.cdp = { candidates: cdp.candidates, matched: 1 };
    try { Object.assign(cell, projectMasks(sample, frame, dpr)); }
    catch { throw new Unmeasured('Không quy đổi được vùng che WebView'); }
    if (cell.ime?.status === 'MEASURED') {
      const y = cell.ime.imeTopPx;
      cell.masks.push({ kind: 'ime', x: 0, y, width: 1080, height: 2400 - y });
    }
    const bytes = pullPng(a, out, checkPid);
    try { savePng(out, cell, bytes, 1080, 2400); }
    catch { throw new Unmeasured('Không ghi được PNG đục 1080×2400'); }
  });
}

function environmentReason(error, stage) {
  const msg = String(error?.message);
  if (msg.includes('Dừng AVD')) return 'Không xác nhận được đã đóng AVD';
  if (msg.includes('khôi phục được màn hình AVD')) return 'Không khôi phục được màn hình AVD';
  if (msg.includes('Cổng AVD đang dùng')) return 'Cổng 5560 hoặc 5561 đang bận';
  if (msg.includes('Không xác minh được Activity')) return 'Mất foreground toàn màn hình của .w4qa';
  return new Map([
    ['avd-guard', 'Không xác minh được AVD QA do runner mở'],
    ['png-cleanup', 'Không xác nhận được đã dọn ảnh tạm trên AVD'],
  ]).get(msg) ?? stage;
}

async function collect(a, c, run, out) {
  const pause = async ms => { await runDelay(run, ms); checkRun(run); };
  for (const theme of themes) {
    checkRun(run);
    guardAvd(a);
    const subset = run.cells.filter(cell => cell.theme === theme);
    const snap = async (name, open) => {
      checkRun(run);
      const cell = subset.find(x => x.screen === name);
      if (!cell || cell.status) throw new Error('matrix-order');
      let stage = 'Không mở được màn ' + name + ' theo Matrix';
      try {
        await open();
        checkRun(run);
        stage = 'Không xác minh hoặc chụp được màn ' + name;
        try { await captureCell(a, cell, out); }
        catch (error) {
          if (error instanceof Missing && !(error instanceof CdpUnavailable || error instanceof Unmeasured)) {
            throw new Error('Mất xác minh đích, PID hoặc cổng CDP');
          }
          throw error;
        }
      } catch (error) {
        if (!(error instanceof Missing || error instanceof UiError)) throw error;
        missing([cell], error instanceof Unmeasured || error instanceof CdpUnavailable ? error.message : stage);
      }
      console.log(cell.file, cell.status, cell.reason ?? '');
    };
    let reason = 'Matrix chưa tới mốc chụp';
    try { await visitPortraitTheme(a, c, theme, pause, snap); }
    catch (error) {
      if (!(error instanceof Missing || error instanceof UiError)) throw error;
      reason = 'Không hoàn tất đổi theme hoặc điều hướng Matrix · ' + theme;
    }
    missing(subset, reason);
  }
}

async function execute(file, out, cells) {
  const run = Object.assign(newRun('avd', cells), {
    seedRestored: false, method: 'visitPortraitTheme · CDP kiểm trạng thái · screencap -p + adb pull',
    avd: { name: avd, port: 5560, readOnly: true, profile: 'phoneL', orientation: 'portrait' },
  });
  const unwatch = watchSignals(run);
  let stage = 'Không xác minh được APK x86_64, chứng chỉ debug, build-<sha7>.json hoặc ZIP seed';
  try {
    const verified = verifyFiles(file);
    const flags = ['--app-id=' + qaPkg, '--apk=' + file, '--seed'];
    const targets = new Set(['avd']);
    const config = avdOptions(flags, targets);
    const apk = readApk(flags, targets);
    checkBuild(apk);
    need(apk.apkSha256 === verified.apkSha256 && apk.apkRefSha === verified.refSha, 'APK đã đổi');
    need(apk.nativeAbis?.includes('x86_64') && config.seed && config.appId === qaPkg, 'Sai cấu hình APK QA');
    Object.assign(run, { inputsVerified: true, applicationId: apk.applicationId, versionCode: apk.versionCode,
      apkSha256: apk.apkSha256, apkBuild: path.basename(apk.apkBuild), refSha: apk.apkRefSha,
      apkAbi: apk.apkAbi, certificateSha256: apk.certificateSha256 });
    stage = 'Cần Windows với môi trường AVD QA được phép chạy';
    need(process.platform === 'win32' && !process.env.ASH_QA_AVD_BLOCKED, 'blocked');
    checkRun(run);
    stage = 'Không mở được AVD QA, xác minh đích hoặc cài APK';
    console.log('AVD', avd, '· APK', run.refSha);
    await emulator(async host => {
      host.run = run;
      const a = screen(host);
      // Không lưu XML, ảnh lỗi ngoài Matrix hay văn bản lấy từ dump.
      const c = { result: { id: 'Capture', target: 'avd' }, shot() {}, xml() {} };
      const restore = {};
      try {
        stage = 'Không khởi tạo được phoneL hoặc khôi phục seed synthetic';
        guardAvd(a);
        await init(a, 'avd', () => restoreSeed(a, run, c), c);
        need(run.seedRestored && run.seedSha256 === seedHash && run.seedAdbd?.uidBefore === 2000 &&
          run.seedAdbd.uidAfter === 2000, 'Thiếu seed hoặc chưa khôi phục UID adbd');
        const { api, width, height, dpi, fontScale, build } = a.info;
        Object.assign(run.avd, { api, width, height, dpi, fontScale });
        run.appVersion = build;
        run.input = a.info.input;
        guardAvd(a);
        stage = 'Không đọc được phiên bản WebView trên AVD';
        run.webViewVersion = a.shell('dumpsys', 'webviewupdate')
          .match(/Current WebView package[^\r\n]*?,\s*(\d+\.\d+\.\d+\.\d+)\)/i)?.[1] ?? null;
        need(run.webViewVersion, 'Thiếu phiên bản WebView');
        stage = 'Không thiết lập được SystemUI demo trên AVD QA';
        await withDemoMode(a, async () => {
          stage = 'Lỗi harness khi điều hướng Matrix hoặc kết nối WebView';
          console.log('Đã xác minh seed synthetic · bắt đầu Matrix');
          await withObsidian(a, c, restore, () => collect(a, c, run, out));
        });
      } catch (error) {
        run.error = environmentReason(error, stage);
      } finally {
        if (restore.themeRestored != null) run.themeRestored = restore.themeRestored;
        if (restore.restoreError) run.cleanupError = [run.cleanupError, 'Không xác nhận được đã khôi phục Obsidian']
          .filter(Boolean).join(' · ');
        a.closeHelpers();
      }
      stage = 'Không xác nhận được đã khôi phục màn hình hoặc đóng AVD';
    }, apk, config.appId, true, run);
  } catch (error) {
    const reason = environmentReason(error, stage);
    if (run.error || run.avdDisplay) run.cleanupError = [run.cleanupError, reason].filter(Boolean).join(' · ');
    else run.error = reason;
  } finally {
    unwatch();
    if (run.interrupted) run.error = 'Đã nhận yêu cầu dừng · ' + run.interrupted;
    // Chỉ giữ số liệu UID và cờ kiểm chứng, không lưu đầu ra thô của adbd.
    if (run.seedAdbd) run.seedAdbd = Object.fromEntries(Object.entries(run.seedAdbd)
      .filter(([, value]) => typeof value === 'number' || typeof value === 'boolean'));
  }
  if (!run.error && (!run.themeRestored || !run.avdDisplay?.restored || !run.seedRestored ||
      run.seedAdbd?.uidBefore !== run.seedAdbd?.uidAfter)) run.cleanupError ??= 'Thiếu bằng chứng khôi phục AVD';
  return finish(out, run);
}

export async function captureAvd(argv) {
  const { values: args } = parseArgs({ args: argv, options: {
    apk: { type: 'string' }, out: { type: 'string' }, 'dry-run': { type: 'boolean' },
  } });
  const cells = plan('avd');
  need(androidMatrixOrder.length === 12 && cells.every(c => androidMatrixOrder.includes(c.screen)), 'Sai Matrix AVD');
  if (args['dry-run']) {
    const meta = verifyFiles(args.apk ?? path.join(qa, 'qa-apks/7bc9f36-w4qa-x86_64.apk'));
    dryRun(cells, meta.refSha, meta.apkSha256);
    return 0;
  }
  need(args.apk && args.out, 'Thiếu tham số');
  return execute(args.apk, outputDir(args.out, { allowEmpty: true }), cells);
}

if (import.meta.main) {
  try { process.exitCode = await captureAvd(process.argv.slice(2)); }
  catch {
    console.error('Kiểm tra APK QA, seed và thư mục mới. Dùng --apk <x86_64.apk> --out <dir> hoặc --dry-run.');
    process.exitCode = 2;
  }
}
