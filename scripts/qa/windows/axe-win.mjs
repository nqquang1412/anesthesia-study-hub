import { checkRun, delay, Missing, need } from '../shared/common.mjs';
import { AxeMissing, axeFailed, loadAxe, recordAxe, scan } from '../shared/axe-common.mjs';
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
    if (e.overflow) Object.assign(row, e.overflow);
    if (row === c.result.axe.preflight) throw e;
    row.reason = e.message;
  }
}

// Chỉ ghi số lượng và trạng thái hiển thị sau khi Playwright đã thử lại.
// Không đưa thông báo lỗi, nội dung trang hay đường dẫn cục bộ vào báo cáo.
export async function emptyPreflight(page, cdp, audit, pause = delay, stage = () => {}) {
  const ui = async (name, locator, action) => {
    stage(name);
    try { await action(); }
    catch (e) {
      const matches = await locator.count().catch(() => null);
      const visible = await locator.isVisible().catch(() => null);
      stage(name, { matches, visible });
      throw e;
    }
  };
  await ui('Mở Cài đặt và chọn Ivory', page.getByRole('radiogroup', { name: 'Chọn giao diện' }),
    () => chooseTheme(page, 'ivory'));
  await ui('Mở Sao lưu', page.getByTestId('backup-latest-summary'), () => openBackup(page));
  const zip = page.getByTestId('backup-restore-internal-ash_ui_audit_seed.zip');
  await ui('Chọn ZIP nội bộ', zip, () => zip.click());
  const dialog = page.locator('dialog.restore-preflight[open]');
  await ui('Chờ dialog preflight', dialog, () => dialog.waitFor());
  const body = dialog.getByTestId('restore-preflight-body');
  let override = false;
  try {
    await ui('Chờ vùng cuộn preflight', body, () => body.waitFor());
    const viewport = { width: 1280, height: 420 };
    stage('Đặt viewport', viewport);
    override = true;
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, deviceScaleFactor: 0, mobile: false });
    await pause(450);
    stage('Đo preflight', { requestedWidth: viewport.width, requestedHeight: viewport.height });
    await audit();
  } finally {
    // Như V10, luôn chọn giữ dữ liệu, kể cả khi lỗi đo hoặc trả viewport.
    let restored = true, closed = true;
    try { if (override) await cdp.send('Emulation.clearDeviceMetricsOverride'); }
    catch { restored = false; }
    try {
      await dialog.getByRole('button', { name: 'Giữ dữ liệu hiện tại', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
    } catch { closed = false; }
    if (!restored || !closed) {
      stage('Trả viewport và giữ dữ liệu hiện tại', { restored, closed });
      throw new Error('Không hoàn tất dọn preflight');
    }
  }
}

export async function runAxeWin(c, run, blocked, build, withSeed = withWindowsSeed) {
  need(build, 'Axe-win cần -QaExe');
  const source = loadAxe();
  const { cells, preflight } = c.result.axe;
  let cdp;
  const withCopy = (visit, options) => withSeed(c, run, blocked, build, async page => {
    options?.stage('Mở phiên CDP', { port: build.port });
    cdp = await page.context().newCDPSession(page);
    await visit(page);
  }, options);
  await captureMatrix(c, run, withCopy, async (_, mode, screen) => {
    checkRun(run);
    const row = cells.find(r => r.theme === mode && r.screen === screen);
    await measure(c, row, cdp, source);
  });
  if (preflight) {
    let last;
    const stage = (name, observed = {}) => {
      last = [name, ...Object.entries(observed).map(([key, value]) => key + '=' + value)].join(' · ');
      c.step('Preflight · ' + name, observed);
    };
    stage('Kiểm tra Windows', { blocked: !!blocked });
    try {
      const audit = () => measure(c, preflight, cdp, source);
      await withCopy(page => emptyPreflight(page, cdp, audit, delay, stage), { empty: true, stage });
    } catch (e) {
      const fileError = ['ENOENT', 'EPERM', 'EACCES', 'EEXIST'].includes(e.code);
      const detail = e instanceof AxeMissing ? e.message : e.name === 'TimeoutError' ? 'Hết thời gian chờ'
        : fileError ? e.code : 'Không hoàn tất';
      preflight.reason = last + ' · ' + detail;
      if (preflight.counts || run.cleanupError || run.interrupted) throw e;
      if (!(e instanceof Missing || e.name === 'TimeoutError' || fileError)) throw e;
    }
  }
  return axeFailed(c.result.axe);
}
