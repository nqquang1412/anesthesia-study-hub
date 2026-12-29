// Matrix Windows dùng cùng bản sao seed, hồ sơ WebView2 và vòng đời EXE với Axe.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { checkRun, command, Missing, need, plain, qa, themes, watchSignals } from '../shared/common.mjs';
import { acceptDesktop, captureMatrix, marker, withWindowsSeed } from './windows.mjs';
import { pdfiumHash, readQaBuild } from './qa-exe.mjs';
import { digest, dryRun, finish, missing, newRun, opaquePng, outputDir, plan, savePng, verifySeed, write } from '../shared/baseline-common.mjs';
import { maskExpression, projectMasks } from '../shared/masks.mjs';
import { captureDifference } from '../shared/qa-diff.mjs';

const playwright = createRequire(import.meta.url)('playwright-core/package.json').version;
const metrics = { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false };
const media = { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] };

export function verifyWindowsInputs(build) {
  marker(build.dir, qa + '/qa-root', build.exeSha256);
  verifySeed();
}

async function bounded(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Missing('timeout')), ms);
    })]);
  } finally { clearTimeout(timer); }
}

// Chỉ trả về kích thước, cờ trạng thái và số animation. Không thu DOM hay văn bản.
async function layout(theme, screen) {
  await document.fonts.ready;
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));
  await frame();
  await frame();
  // Focus vẫn ở input khi kết quả về muộn hoặc toolbar dịch chuyển.
  // Chỉ lấy số đo, không lấy truy vấn, nội dung hay định danh của kết quả.
  function measurePalette() {
    const dialog = document.querySelector('dialog[open][data-palette]');
    if (!dialog?.querySelector('.cmd-meta [aria-busy="false"]')) return null;
    const toolbar = dialog.querySelector('.cb-toolbar');
    const chips = [...dialog.querySelectorAll('.cb-controls button')];
    const results = dialog.querySelector('#cmd-results');
    const books = dialog.querySelector('#cb-results');
    const options = [...dialog.querySelectorAll('[role="option"]')];
    if (!toolbar || chips.length < 2 || !results || !options.length) return null;
    const rect = el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    };
    const box = el => ({ ...rect(el), scrollTop: el.scrollTop, scrollHeight: el.scrollHeight });
    const { clientHeight, clientWidth, scrollLeft, scrollWidth } = toolbar;
    return { toolbar: { ...box(toolbar), clientHeight, clientWidth, scrollLeft, scrollWidth },
      chips: chips.map(rect), results: box(results),
      books: books ? box(books) : null, options: options.map(rect) };
  }
  let paletteLayout;
  const sample = () => {
    const parts = [];
    for (const el of document.querySelectorAll('*')) {
      if (el.scrollTop || el.scrollLeft) parts.push(el.scrollTop, el.scrollLeft);
    }
    const r = document.activeElement?.getBoundingClientRect();
    if (r) parts.push(r.x, r.y, r.width, r.height);
    if (screen === 'palette') {
      paletteLayout = measurePalette();
      if (!paletteLayout) return null;
      parts.push(JSON.stringify(paletteLayout));
    }
    return parts.join(',');
  };
  let last = sample(), same = 0;
  const start = performance.now();
  while (same < 3 && performance.now() - start < 1500) {
    await frame();
    const now = sample();
    same = now !== null && now === last ? same + 1 : 0;
    last = now;
  }
  const d = document.documentElement.dataset;
  const mode = d.theme === 'light' ? 'ivory' : d.theme === 'dark'
    ? (d.surfaceMode === 'uniform' ? 'obsidian' : 'hybrid') : null;
  const choices = [...document.querySelectorAll('button.option-btn')];
  const state = screen === 'question' ? choices.length > 0 && choices.every(b => !b.disabled && b.ariaChecked !== 'true')
    : screen === 'explanation' ? choices.length > 0 && choices.every(b => b.disabled) &&
      choices.some(b => b.ariaChecked === 'true') &&
      !!document.querySelector('.option-card.is-done .option-rationale') &&
      !!document.querySelector('[data-testid="study-verdict"]') : true;
  return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, scrollUnstable: same < 3, paletteLayout,
    ready: last !== null && mode === theme && state && document.visibilityState === 'visible' && document.fonts.status === 'loaded',
    reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
    runningAnimations: document.getAnimations().filter(a => a.playState === 'running').length };
}

const send = (cdp, method, params) => bounded(cdp.send(method, params), 15000);
export async function emulate(cdp) {
  await send(cdp, 'Emulation.setDeviceMetricsOverride', metrics);
  await send(cdp, 'Emulation.setEmulatedMedia', media);
}

export async function readLayout(cdp, theme, screen) {
  const { result, exceptionDetails } = await send(cdp, 'Runtime.evaluate', {
    expression: '(' + layout.toString() + ')(...' + JSON.stringify([theme, screen]) + ')',
    awaitPromise: true, returnByValue: true, silent: true, timeout: 12000,
  });
  need(!exceptionDetails && result?.value?.ready, 'state');
  return result.value;
}

export async function screenshot(cdp) {
  const { data } = await send(cdp, 'Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: false,
  });
  return Buffer.from(data, 'base64');
}

// Chỉ ẩn caret trong lúc chụp bằng CSSOM (CSP chặn thẻ <style>). Không làm mất focus, không thu giá trị input.
async function paletteCaret(cdp, hide) {
  function toggle(enabled) {
    const selector = 'dialog[open][data-palette] #cmdSearchInput';
    if (!enabled) {
      const input = document.querySelector(selector) ?? document.querySelector('#cmdSearchInput');
      input?.style.removeProperty('caret-color');
      return true;
    }
    const input = document.querySelector(selector);
    if (!input) return false;
    input.style.setProperty('caret-color', 'transparent', 'important');
    return ['transparent', 'rgba(0, 0, 0, 0)'].includes(getComputedStyle(input).caretColor);
  }
  const result = await send(cdp, 'Runtime.evaluate', {
    expression: '(' + toggle.toString() + ')(' + hide + ')', returnByValue: true, silent: true, timeout: 3000,
  });
  need(!result.exceptionDetails && result.result?.value === true, 'caret');
}

async function stablePalette(cdp, cell, attempts) {
  let previous;
  cell.captureAttempts = 0;
  cell.captureDiffPixels = [];
  while (attempts.length < 5) {
    if (previous) {
      // Hai lần đọc cùng surface có thể trả cùng một khung. Chờ qua các
      // frame mới và xác nhận hình học vẫn khớp với lần đo mask.
      const next = await readLayout(cdp, cell.theme, cell.screen);
      need(next.runningAnimations === 0 && next.reducedMotion === true && !next.scrollUnstable &&
        next.width === cell.viewport.width && next.height === cell.viewport.height && next.dpr === cell.viewport.dpr &&
        JSON.stringify(next.paletteLayout) === JSON.stringify(cell.paletteLayout), 'geometry');
    }
    const bytes = await screenshot(cdp);
    cell.captureAttempts = attempts.push(bytes);
    const image = opaquePng(bytes);
    need(image.width === metrics.width && image.height === metrics.height, 'png');
    if (previous) {
      const count = captureDifference(previous, image, cell);
      cell.captureDiffPixels.push(count);
      if (count === 0) return bytes;
    }
    previous = image;
  }
  return null;
}

function saveAttempts(out, cell, attempts) {
  const dir = plain(path.join(out, 'attempts'));
  fs.mkdirSync(dir, { recursive: true });
  cell.attemptFiles = attempts.map((bytes, i) => {
    const name = path.basename(cell.file, '.png') + '-' + (i + 1) + '.png';
    write(dir, name, bytes);
    return { file: 'attempts/' + name, sha256: digest(bytes) };
  });
}

export async function captureCell(cdp, cell, out) {
  const palette = cell.screen === 'palette', attempts = [];
  let stage = 'Không áp dụng được viewport hoặc media CDP';
  async function acquire() {
    // Viewport đã đặt trước Matrix. Không kích hoạt layout lại trên Palette đang mở.
    if (!palette) await emulate(cdp);
    else {
      stage = 'Không ẩn được caret của ô tìm kiếm Palette';
      await paletteCaret(cdp, true);
      cell.caret = 'caret-color: transparent';
    }
    stage = 'Không xác minh được layout, theme hoặc trạng thái Matrix';
    const state = await readLayout(cdp, cell.theme, cell.screen);
    const { width, height, dpr, reducedMotion, runningAnimations, scrollUnstable } = state;
    cell.viewport = { width, height, dpr };
    Object.assign(cell, { reducedMotion, runningAnimations, scrollUnstable });
    if (palette) {
      cell.paletteLayout = state.paletteLayout;
      stage = 'Palette chưa ổn định hoặc toolbar có cuộn';
      const t = cell.paletteLayout?.toolbar;
      need(!scrollUnstable && runningAnimations === 0 && t && t.scrollTop === 0 && t.scrollLeft === 0 &&
        [t.scrollHeight,t.scrollWidth,t.clientHeight,t.clientWidth].every(n => Number.isFinite(n) && n > 0) &&
        t.scrollHeight <= t.clientHeight && t.scrollWidth <= t.clientWidth, 'geometry');
    }
    stage = 'Viewport CDP khác 1280×820 CSS px, DPR 1';
    // WebView2 trả DPR float32 (1.0000000149…) sau override. Chấp nhận sai số dấu phẩy động.
    need(width === metrics.width && height === metrics.height && Number.isFinite(dpr) && Math.abs(dpr - 1) < 1e-6, 'viewport');
    stage = 'CDP không xác nhận prefers-reduced-motion: reduce';
    need(reducedMotion === true, 'media');
    stage = 'Không đo được vùng che DOM trong viewport Windows';
    const probe = await send(cdp, 'Runtime.evaluate', {
      expression: maskExpression, returnByValue: true, silent: true, timeout: 3000,
    });
    const sample = probe.result?.value;
    need(!probe.exceptionDetails && sample?.width === width && sample.height === height &&
      Math.abs(sample.dpr - 1) < 1e-6 && sample.scale === 1, 'mask-viewport');
    Object.assign(cell, projectMasks(sample, { source: 'CDP viewport', x: 0, y: 0, width, height }, 1));
    stage = palette ? 'Không xác minh được ảnh hoặc hình học Palette giữa các lần chụp'
      : 'Page.captureScreenshot không trả PNG hợp lệ';
    const bytes = palette ? await stablePalette(cdp, cell, attempts) : await screenshot(cdp);
    if (!bytes) {
      stage = 'Palette chưa có hai khung liên tiếp với 0 pixel ΔE ≥ 2 ngoài mask sau 5 lần chụp';
      throw new Missing('raster');
    }
    return bytes;
  }
  try {
    let bytes, acquisitionFailed = false;
    try { bytes = await acquire(); }
    catch (error) { acquisitionFailed = true; throw error; }
    finally {
      if (palette) {
        try { await paletteCaret(cdp, false); }
        catch (error) {
          const reason = 'Không gỡ được CSS caret của Palette';
          if (acquisitionFailed) cell.cleanupError = reason;
          else { stage = reason; throw error; }
        }
      }
    }
    stage = 'Không ghi được PNG đục 1280×820';
    savePng(out, cell, bytes, metrics.width, metrics.height);
  } catch (e) {
    missing([cell], stage + (e.message === 'timeout' ? ' · hết thời gian chờ' : ''));
    if (attempts.length) {
      try { saveAttempts(out, cell, attempts); }
      catch { cell.reason += ' · không ghi đủ PNG trong attempts/'; }
    }
  }
  console.log(cell.file, cell.status, cell.reason ?? '');
  return cell.status === 'PASS' ? cell.file : null;
}

// Đọc version từ đúng tiến trình giữ cổng đã được probe.ps1 xác minh.
export function webViewVersion(port, pid, invoke = command) {
  const version = invoke('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
    "$ErrorActionPreference = 'Stop'",
    '$listener = @(Get-NetTCPConnection -State Listen -LocalPort ' + port + ')',
    "if ($listener.Count -ne 1 -or $listener[0].LocalAddress -ne '127.0.0.1') { throw 'listener' }",
    '$owner = $listener[0].OwningProcess',
    '$web = Get-CimInstance Win32_Process -Filter "ProcessId=$owner"',
    "if ($web.Name -ne 'msedgewebview2.exe' -or $web.ParentProcessId -ne " + pid + ") { throw 'identity' }",
    // Get-Process VersionInfo trả rỗng với msedgewebview2.exe trên máy QA. Đọc từ tệp thực thi.
    '[Diagnostics.FileVersionInfo]::GetVersionInfo($web.ExecutablePath).ProductVersion',
  ].join('\n')]);
  return need(version.match(/^\d+\.\d+\.\d+\.\d+/)?.[0], 'version');
}

function recordInput(run, theme, before, after, anyCoarse) {
  const samples = [before, after].map(({ SM_DIGITIZER, SM_MAXIMUMTOUCHES }) =>
    ({ SM_DIGITIZER, SM_MAXIMUMTOUCHES, anyCoarse }));
  run.pointerSamples.push(...samples.map(s => ({ theme, ...s })));
  const r = { env: {}, images: [], pointerSamples: run.pointerSamples };
  try { acceptDesktop(r); }
  catch (e) {
    // H-020 loại mẫu digitizer. Vẫn giữ nhãn thật và ảnh làm đối chứng 0d.
    if (!(e instanceof Missing && r.env.profile)) throw e;
  }
  run.inputProfile = r.env.profile ?? 'desktop';
}

async function execute(directory, out, cells) {
  const run = Object.assign(newRun('win', cells), {
    method: 'captureMatrix · CDP Page.captureScreenshot · fonts.ready + 2 khung, chờ cuộn và focus · Palette kiểm hình học và 2 khung liên tiếp có 0 pixel ΔE2000 ≥ 2 ngoài mask',
    viewport: { width: 1280, height: 820, dpr: 1 }, metrics, media, environment: {}, pointerSamples: [],
    input: 'Chuột và bàn phím qua CDP', caret: 'Harness chỉ đặt caret-color: transparent trên ô tìm kiếm khi chụp Palette',
    cdpMethod: 'tauri-config', playwright,
  });
  const unwatch = watchSignals(run);
  let stage = 'Không xác minh được build.json, marker, EXE, PDFium hoặc seed';
  try {
    const build = readQaBuild(directory);
    verifyWindowsInputs(build);
    Object.assign(run, { refSha: build.refSha, exeKind: build.exeKind, exeSha256: build.exeSha256,
      pdfiumSha256: pdfiumHash, port: build.port, appVersion: build.version, inputsVerified: true });
    stage = 'Cần Windows với môi trường QA được phép chạy';
    need(process.platform === 'win32' && !process.env.ASH_QA_WIN_BLOCKED, 'blocked');
    const result = { id: 'Capture', env: {}, cdpMethod: run.cdpMethod };
    const context = { result, step() {} };
    let cdp, index = 0;
    const withSeed = visit => {
      const theme = themes[index++];
      stage = 'Chuẩn bị hồ sơ Windows';
      return withWindowsSeed(context, run, false, build, async (page, _context, _work, _run, { pid, initial }) => {
        checkRun(run);
        stage = 'Không xác định được phiên bản WebView2 hoặc input';
        const { width, height, dpr, dpi, fontScale } = result.env;
        const anyCoarse = await page.evaluate(() => matchMedia('(any-pointer:coarse)').matches);
        recordInput(run, theme, initial, result.env, anyCoarse);
        const version = webViewVersion(build.port, pid);
        run.webView2Version ??= version;
        need(run.webView2Version === version, 'WebView2 đã đổi');
        run.environment[theme] = { native: { width, height, dpr, anyCoarse }, dpi, fontScale, webView2Version: version };
        stage = 'Không áp dụng được viewport CDP trước Matrix';
        page.setDefaultNavigationTimeout(15000);
        cdp = await page.context().newCDPSession(page);
        await emulate(cdp);
        stage = 'Luồng Matrix bị gián đoạn';
        await visit(page);
        missing(cells.filter(c => c.theme === theme), 'Matrix chưa tới mốc chụp của theme ' + theme);
      }, { stage: name => { stage = name; } });
    };
    await captureMatrix(context, run, withSeed, async (_, theme, screen) => {
      checkRun(run);
      const cell = need(cells.find(c => c.theme === theme && c.screen === screen && !c.status), 'Sai mốc Matrix');
      await captureCell(cdp, cell, out);
    });
  } catch { run.error = stage; }
  finally {
    unwatch();
    if (run.interrupted) run.error = 'Đã nhận yêu cầu dừng';
  }
  return finish(out, run);
}

export async function captureWin(argv) {
  const { values: args } = parseArgs({ args: argv, options: {
    'qa-exe': { type: 'string' }, out: { type: 'string' }, 'dry-run': { type: 'boolean' },
  } });
  const cells = plan('win');
  if (args['dry-run']) {
    const build = readQaBuild(args['qa-exe'] ?? path.join(qa, 'qa-builds/7bc9f36-cdp'));
    verifyWindowsInputs(build);
    dryRun(cells, build.refSha, build.exeSha256);
    return 0;
  }
  need(args['qa-exe'] && args.out, 'Thiếu tham số');
  return execute(args['qa-exe'], outputDir(args.out, { allowEmpty: true }), cells);
}

if (import.meta.main) {
  try { process.exitCode = await captureWin(process.argv.slice(2)); }
  catch {
    console.error('Kiểm tra EXE QA, seed và thư mục mới. Dùng --qa-exe <dir> --out <dir> hoặc --dry-run.');
    process.exitCode = 2;
  }
}
