import path from 'node:path';
import { checkRun, delay, Missing, need, runDelay, seedHash, themes } from '../shared/common.mjs';
import { listTargets } from '../shared/cdp.mjs';
import { CdpUnavailable, evaluateCdp, selectPage, withWebView } from './android-preflight-dom.mjs';
import { UiError } from './android-home.mjs';
import { visitPortraitTheme } from './android-matrix.mjs';
import { verifyTarget, withObsidian } from './android-rm07.mjs';
import { AxeMissing, axeFailed, deviceReason, loadAxe, recordAxe, scan } from '../shared/axe-common.mjs';

export function verifyAxeApk(apk) {
  need(apk?.apkAbi === 'x86_64' && apk.nativeAbis?.includes('x86_64') &&
    /^[a-f0-9]{40}$/.test(apk.apkRefSha) && !apk.apkBuildWarning &&
    apk.apkBuild && path.basename(apk.apkBuild) === 'build-' + apk.apkRefSha.slice(0, 7) + '.json',
    'Axe-avd cần APK QA x86_64 có SHA-256 khớp build-<sha7>.json');
}

// Chạy trong WebView. Một PID có thể chứa vài trang Tauri. Chỉ trả boolean,
// không chuyển văn bản, URL hay HTML về host lúc nhận dạng màn.
export function atScreen(theme, screen) {
  if (!/^https?:\/\/tauri\.localhost$/.test(location.origin) || document.visibilityState !== 'visible' ||
      !document.documentElement) return false;
  const { theme: color, surfaceMode } = document.documentElement.dataset;
  if (theme === 'ivory' ? color !== 'light' :
    color !== 'dark' || surfaceMode !== (theme === 'hybrid' ? 'hybrid' : 'uniform')) return false;
  const markers = {
    general: '#settings-panel-general .settings-display',
    backup: '#settings-sync-backup:not([hidden])',
    dashboard: '.today-hero',
    palette: 'dialog[open] #cmdSearchInput',
    setup: '[data-testid="study-setup-panel"]',
    question: 'button.option-btn:enabled[aria-checked="false"]',
    explanation: '.option-card.is-done .option-rationale',
    shelf: '.library-shelf',
    reader: '[role="region"][aria-label^="Nội dung PDF:"]',
    front: '.swipe-front-card:not(.is-revealed), [data-testid="flashcard-reveal-btn"]',
    back: '[role="group"][aria-label="Chấm mức độ nhớ FSRS-5"]',
    osce: '.rs-tabs button:first-child[aria-checked="true"]',
  };
  const overlays = [...document.querySelectorAll('dialog[open]:not(.is-docked)')];
  return !!markers[screen] && [...document.querySelectorAll(markers[screen])].some(el =>
    el.getClientRects().length > 0 && !el.closest('[inert], [hidden], [aria-hidden="true"]') &&
    overlays.every(dialog => dialog.contains(el)));
}

export async function measure(a, cell, source, list = listTargets, read = evaluateCdp) {
  need(!a.usb, deviceReason);
  verifyTarget(a, 'avd');
  checkRun(a.run);
  return withWebView(a, async (port, checkPid) => {
    const expression = '(' + atScreen + ')(' + JSON.stringify(cell.theme) + ',' + JSON.stringify(cell.screen) + ')';
    const probe = async (port, id) => {
      checkRun(a.run);
      const hit = await read(port, id, { expression, returnByValue: true, silent: true, timeout: 3000 });
      need(typeof hit === 'boolean', 'Chưa xác minh được màn Tauri');
      return hit ? true : null;
    };
    const { id } = await selectPage(port, list, probe, checkPid, cell.screen);
    verifyTarget(a, 'avd');
    checkPid();
    checkRun(a.run);
    return scan(params => read(port, id, params), cell, source, expression);
  });
}

export async function collect(a, c, source, audit = measure, pause = ms => runDelay(a.run, ms)) {
  const { cells } = c.result.axe;
  for (const theme of themes) {
    checkRun(a.run);
    verifyTarget(a, 'avd');
    const snap = async (screen, open) => {
      checkRun(a.run);
      const row = cells.find(r => r.theme === theme && r.screen === screen);
      try { await open(); }
      catch (e) {
        if (!(e instanceof Missing || e instanceof UiError)) throw e;
        row.reason = 'Không mở được màn theo Matrix';
        return;
      }
      checkRun(a.run);
      try { recordAxe(c, row, await audit(a, row, source)); }
      catch (e) {
        if (!(e instanceof CdpUnavailable || e instanceof AxeMissing)) {
          if (e instanceof Missing) throw new Error('Mất xác minh đích, PID hoặc cổng CDP của AVD');
          throw e;
        }
        row.reason = e.message;
      }
    };
    try { await visitPortraitTheme(a, c, theme, pause, snap); }
    catch (e) {
      if (!(e instanceof Missing || e instanceof UiError)) throw e;
      for (const row of cells.filter(r => r.theme === theme && !r.counts)) {
        if (row.reason === 'Chưa đến mốc đo') row.reason = 'Không hoàn tất điều hướng Matrix';
      }
    }
  }
}

export async function runAxeAndroid(a, c, work = collect, pause = delay) {
  need(!a.usb && c.result.target === 'avd', deviceReason);
  verifyTarget(a, 'avd');
  const { run } = a;
  need(run.seedRestored && run.seedSha256 === seedHash && run.seedAdbd?.uidBefore === 2000 &&
    run.seedAdbd.uidAfter === run.seedAdbd.uidBefore, 'Axe-avd chưa xác minh được seed và UID adbd');
  if (!a.active()) await a.start();
  const restore = {};
  try {
    await withObsidian(a, c, restore, () => work(a, c, loadAxe()), pause);
  } finally {
    run.themeRestored = restore.themeRestored;
    if (!run.themeRestored) run.cleanupError = [run.cleanupError, 'Không xác nhận được đã khôi phục Obsidian']
      .filter(Boolean).join(' · ');
  }
  return axeFailed(c.result.axe);
}
