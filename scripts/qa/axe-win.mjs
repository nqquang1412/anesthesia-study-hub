import { checkRun, delay, need } from './common.mjs';
import { AxeMissing, axeFailed, loadAxe, recordAxe, scan } from './axe-common.mjs';
import { captureMatrix, chooseTheme, openBackup, withWindowsSeed } from './windows.mjs';

async function measure(c, row, cdp, source) {
  const evaluate = async params => {
    const reply = await cdp.send('Runtime.evaluate', params);
    if (!reply.exceptionDetails) return reply.result?.value;
  };
  try {
    recordAxe(c, row, await scan(evaluate, row, source,
      'location.origin === "https://tauri.localhost" && document.visibilityState === "visible"'));
  } catch (e) {
    if (!(e instanceof AxeMissing)) throw e;
    row.reason = e.message;
    if (e.overflow) Object.assign(row, e.overflow);
  }
}

// Bản sao thứ tư chỉ có ZIP trong data/backups. Không chọn nút xác nhận.
export async function emptyPreflight(page, cdp, audit, pause = delay) {
  await chooseTheme(page, 'ivory');
  await openBackup(page);
  await page.getByTestId('backup-restore-internal-ash_ui_audit_seed.zip').click();
  const dialog = page.locator('dialog.restore-preflight[open]');
  await dialog.getByTestId('restore-preflight-body').waitFor();
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 420, deviceScaleFactor: 0, mobile: false,
    });
    await pause(450);
    await audit();
  } finally {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await dialog.getByRole('button', { name: 'Giữ dữ liệu hiện tại', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  }
}

export async function runAxeWin(c, run, blocked, build) {
  need(build, 'Axe-win cần -QaExe');
  const source = loadAxe();
  const { cells, preflight } = c.result.axe;
  let cdp;
  const withCopy = (visit, empty = false) => withWindowsSeed(c, run, blocked, build, async page => {
    cdp = await page.context().newCDPSession(page);
    await visit(page);
  }, empty);
  await captureMatrix(c, run, withCopy, async (_, mode, screen) => {
    checkRun(run);
    const row = cells.find(r => r.theme === mode && r.screen === screen);
    await measure(c, row, cdp, source);
  });
  if (preflight) {
    preflight.reason = 'Chưa mở được preflight của ZIP seed trên kho trống';
    await withCopy(page => emptyPreflight(page, cdp, () => measure(c, preflight, cdp, source)), true);
  }
  return axeFailed(c.result.axe);
}
