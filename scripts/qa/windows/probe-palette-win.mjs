// Thí nghiệm riêng Windows. Mỗi mẫu đóng rồi mở lại Palette từ OSCE.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { checkRun, delay, need, sha256, themes, watchSignals } from '../shared/common.mjs';
import { digest, newRun, now, outputDir, PNG, savePng, write } from '../shared/baseline-common.mjs';
import { captureCell, emulate, readLayout, screenshot, verifyWindowsInputs, webViewVersion } from './capture-win.mjs';
import { readQaBuild } from './qa-exe.mjs';
import { chooseTheme, desktopNavButton, palette, withWindowsSeed } from './windows.mjs';

// Băm toàn dải ngang, kể cả viền. Băm riêng cả PNG để phát hiện thay đổi
// ở caret hoặc phần khác. Không dùng vùng này làm mask hay chọn ảnh.
export function bandHash(bytes, toolbar) {
  const { width, height, data } = PNG.sync.read(bytes);
  const top = Math.floor(toolbar.y), end = Math.ceil(toolbar.y + toolbar.height);
  need(top >= 0 && end > top && end <= height, 'Sai tọa độ toolbar');
  return digest(data.subarray(top * width * 4, end * width * 4));
}

export function frequencies(cells) {
  const counts = {};
  for (const { theme, phase, sha256, bandSha256 } of cells) {
    const group = (counts[theme] ??= {})[phase] ??= { png: {}, band: {} };
    group.png[sha256] = (group.png[sha256] ?? 0) + 1;
    group.band[bandSha256] = (group.band[bandSha256] ?? 0) + 1;
  }
  return counts;
}

// Chỉ lưu chuyển trạng thái hình học, không thu truy vấn hay văn bản.
function traceOpen() {
  const frames = [];
  let id, last;
  function sample() {
    const dialog = document.querySelector('dialog[open][data-palette]');
    const toolbar = dialog?.querySelector('.cb-toolbar');
    const state = [dialog?.getBoundingClientRect().y, toolbar?.getBoundingClientRect().y,
      toolbar?.querySelector('button')?.getBoundingClientRect().y,
      dialog?.querySelectorAll('[role="option"]').length,
      !!dialog?.querySelector('.cmd-meta [aria-busy="false"]')];
    const key = JSON.stringify(state);
    if (key !== last) frames.push(state);
    last = key;
    if (frames.length < 100) id = requestAnimationFrame(sample);
  }
  sample();
  return () => { cancelAnimationFrame(id); return frames; };
}

async function layers(cdp, tree) {
  const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
  const result = { count: tree.length };
  for (const selector of ['.cb-toolbar', '.cb-controls button']) {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId,
      selector: 'dialog[open][data-palette] ' + selector });
    const { node } = await cdp.send('DOM.describeNode', { nodeId, depth: 0 });
    const { model } = await cdp.send('DOM.getBoxModel', { nodeId });
    const own = tree.filter(l => l.backendNodeId === node.backendNodeId);
    result[selector] = { border: model.border, layers: [] };
    for (const { layerId, width, height, drawsContent, paintCount } of own) {
      const reasons = await cdp.send('LayerTree.compositingReasons', { layerId }).catch(() => null);
      result[selector].layers.push({ width, height, drawsContent, paintCount, reasons: reasons?.compositingReasonIds });
    }
  }
  return result;
}

async function trial(page, cdp, run, out, theme, index, inspect) {
  const sample = { theme, index };
  run.samples.push(sample);
  const cell = phase => {
    const c = { theme, screen: 'palette', phase, index, file: theme + '-' + index + '-' + phase + '.png' };
    run.cells.push(c);
    return c;
  };
  const control = async phase => {
    const c = cell(phase);
    const state = await readLayout(cdp, theme, 'palette');
    need(!state.scrollUnstable && state.reducedMotion && Math.abs(state.dpr - 1) < 1e-6 &&
      state.width === 1280 && state.height === 820, 'Sai trạng thái đối chứng');
    const { width, height, dpr, reducedMotion, scrollUnstable, paletteLayout, runningAnimations } = state;
    Object.assign(c, { viewport: { width, height, dpr }, reducedMotion, scrollUnstable, paletteLayout, runningAnimations });
    const bytes = await screenshot(cdp);
    savePng(out, c, bytes, 1280, 820);
    c.bandSha256 = bandHash(bytes, c.paletteLayout.toolbar);
    return c;
  };
  const trace = run.mode === 'probe' ? await page.evaluateHandle(traceOpen) : null;
  let first;
  try {
    await palette(page, false);
    await delay(450);
    if (trace) first = await control('before');
  } finally {
    if (trace) {
      try { sample.frames = await trace.evaluate(stop => stop()); }
      finally { await trace.dispose(); }
    }
  }
  if (trace) {
    sample.layersBefore = await inspect();
    // Đối chứng thứ hai giữ nguyên CSS và chờ thêm để kiểm tra caret và raster.
    await delay(600);
    const waited = await control('wait');
    sample.sameLayout = JSON.stringify(first.paletteLayout) === JSON.stringify(waited.paletteLayout);
    sample.sameBand = first.bandSha256 === waited.bandSha256;
  }
  const fixed = cell('fixed');
  need(await captureCell(cdp, fixed, out), 'Chụp Palette không đạt');
  fixed.bandSha256 = bandHash(fs.readFileSync(path.join(out, fixed.file)), fixed.paletteLayout.toolbar);
  if (trace) sample.layersAfter = await inspect();
  await page.keyboard.press('Escape');
  await page.locator('dialog[open][data-palette]').waitFor({ state: 'hidden' });
}

async function main(argv) {
  const { values: args } = parseArgs({ args: argv, options: {
    'qa-exe': { type: 'string' }, out: { type: 'string' }, n: { type: 'string', default: '10' },
    mode: { type: 'string', default: 'probe' }, 'dry-run': { type: 'boolean' },
  } });
  const n = Number(args.n), mode = args.mode;
  need(Number.isInteger(n) && n >= 10 && n <= 100 && ['probe','verify'].includes(mode), 'Sai tham số');
  const build = readQaBuild(args['qa-exe']);
  need(build.port === 9333 && build.refSha.startsWith('7bc9f36'), 'Sai bản QA hoặc cổng');
  verifyWindowsInputs(build);
  if (args['dry-run']) {
    console.log('DRY RUN ·', build.refSha, mode, n, '×', themes.join(', '), '· chưa mở EXE');
    return 0;
  }
  need(process.platform === 'win32' && !process.env.ASH_QA_WIN_BLOCKED, 'Windows QA bị chặn');
  const out = outputDir(args.out);
  const run = Object.assign(newRun('win', []), { mode, n, samples: [], inputsVerified: true,
    refSha: build.refSha, exeSha256: build.exeSha256, port: build.port,
    frameFields: ['dialogY','toolbarY','chipY','optionCount','ready'] });
  run.harnessSha256['windows/probe-palette-win.mjs'] = sha256(import.meta.filename);
  const unwatch = watchSignals(run);
  const context = { result: { id: 'Capture', env: {}, cdpMethod: 'tauri-config' }, step() {} };
  try {
    for (const theme of themes) {
      await withWindowsSeed(context, run, false, build, async (page, _c, _work, _r, { pid }) => {
        const version = webViewVersion(build.port, pid);
        run.webView2Version ??= version;
        need(run.webView2Version === version, 'WebView2 đã đổi');
        const cdp = await page.context().newCDPSession(page);
        await emulate(cdp);
        await chooseTheme(page, theme);
        await desktopNavButton(page, 'OSCE & Sổ tay').click();
        await page.getByText('Lưu đồ OSCE', { exact: true }).first().waitFor();
        await delay(1200);
        let tree = [];
        if (mode === 'probe') {
          cdp.on('LayerTree.layerTreeDidChange', event => { tree = event.layers ?? []; });
          await cdp.send('LayerTree.enable').catch(() => { run.layerTreeUnavailable = true; });
        }
        for (let i = 1; i <= n; i++) {
          checkRun(run);
          run.stage = theme + ' · Palette ' + i;
          await trial(page, cdp, run, out, theme, i, () => layers(cdp, tree));
        }
      }, { stage: name => { run.stage = name; } });
    }
    checkRun(run);
    run.frequencies = frequencies(run.cells);
    const stable = themes.every(theme => {
      const counts = Object.values(run.frequencies[theme].fixed.png);
      return counts.length === 1 && counts[0] === n;
    });
    run.exitCode = stable ? 0 : 1;
    console.log(JSON.stringify(run.frequencies, null, 2));
    return run.exitCode;
  } catch (error) {
    // Lỗi Playwright có thể chứa nội dung DOM. Chỉ ghi giai đoạn đã biết.
    run.error = run.interrupted ? 'Đã nhận yêu cầu dừng' : 'Lỗi đo · ' + (run.stage ?? 'Chuẩn bị probe');
    throw error;
  } finally {
    unwatch();
    run.exitCode ??= 2;
    run.finishedAt = now();
    write(out, 'manifest.json', run);
  }
}

if (import.meta.main) {
  try { process.exitCode = await main(process.argv.slice(2)); }
  catch {
    console.error('Vui lòng kiểm tra manifest, EXE QA, cổng 9333 và tham số --qa-exe <dir> --out <dir> --mode probe|verify --n 10.');
    process.exitCode = 2;
  }
}
