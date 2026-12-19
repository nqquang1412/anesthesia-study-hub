import { clean, delay, Missing, need } from './common.mjs';
import { pkg, qaPkg } from './android-host.mjs';
import { appPid, captureLog, markLog } from './android-exit.mjs';
import { dashboard, goHome } from './android-home.mjs';
import { find } from './measure.mjs';

export function isNonAppActivity(topComponent) {
  if (!topComponent || typeof topComponent !== 'string') return false;
  const owner = topComponent.split('/')[0];
  return owner !== qaPkg && owner !== pkg;
}

export async function swipeBackFromLeftEdge(a, c, tag, pause, report = null) {
  const { width, height } = a.info;
  const y = Math.round(height * 0.5);
  const xStart = 2;
  const xEnd = Math.max(80, Math.round(width * 0.35));
  const steps = 5;
  return a.withPredictiveBackGesture(async () => {
    a.shell('input', 'motionevent', 'DOWN', xStart, y);
    try {
      for (let i = 1; i <= steps; i++) {
        const x = Math.round(xStart + ((xEnd - xStart) * i) / steps);
        await pause(45);
        a.shell('input', 'motionevent', 'MOVE', x, y);
      }
      await pause(120);
      c.shot(tag + '-mid-gesture', a.png());
    } finally {
      try {
        // Dùng rawAdb (vẫn qua assertDeviceCommand, bỏ qua foreground guard) để luôn nhả UP, tránh kẹt DOWN.
        a.rawAdb(['shell', 'input', 'motionevent', 'UP', xEnd, y]);
      } catch (upErr) {
        if (report) report.upError = clean(upErr);
      }
    }
  });
}

export async function runPredictiveBack(a, c, { pause = delay } = {}) {
  need(
    a.usb && a.name === qaPkg && a.info?.api === 36 && typeof a.verifyDevice === 'function',
    'PBACK (ASH-UX-074) chỉ chạy trên thiết bị thật NP05J Android 16 (API 36) gói .w4qa',
  );
  a.verifyDevice();
  const navMode = String(a.shell('settings', 'get', 'secure', 'navigation_mode') ?? '').trim();
  need(navMode === '2', `Thiết bị không bật điều hướng cử chỉ (navigation_mode=${navMode || '<trống>'}, cần 2)`);

  const report = c.result.pback = {
    navigationMode: navMode,
    previewVisual: 'MANUAL_REVIEW',
    home: { status: 'NOT_TESTED' },
    overlay: { status: 'NOT_TESTED' },
  };

  if (!a.active()) await a.start();
  await goHome(a, c, pause);

  // (a) Tại Tổng quan không có lớp phủ: vuốt Back mép trái kỳ vọng rời app về launcher, không crash.
  const homeNodes = await a.dump();
  need(dashboard(homeNodes) && !find(homeNodes, /./, 'Dialog'), 'Tổng quan còn lớp phủ trước bước home-exit');
  c.shot('home-before', a.png());
  const homePidBefore = appPid(a);
  const homeMark = markLog(a, 'ASH_QA_PBACK');
  await swipeBackFromLeftEdge(a, c, 'home', pause, report);
  await pause(1500);
  const homeTopAfter = a.top();
  const homeExited = !a.active() && isNonAppActivity(homeTopAfter);
  if (!a.active()) await a.start();
  const homePidAfter = appPid(a);
  captureLog(a, c, 'pback-home', report.home, homeMark, homePidBefore, homePidAfter);
  const homeLc = report.home.logcat;
  const homeCrash = Boolean(homeLc?.FORTIFY || homeLc?.fatal || homeLc?.died || homeLc?.ANR);
  Object.assign(report.home, {
    pidBefore: homePidBefore,
    pidAfter: homePidAfter,
    topAfter: homeTopAfter,
    exitedToLauncher: homeExited,
    crash: homeCrash,
    status: homeExited && !homeCrash ? 'PASS' : 'PRODUCT_BUG_REPRODUCED',
  });
  c.step('pback-home', {
    exitedToLauncher: homeExited,
    crash: homeCrash,
    topAfter: homeTopAfter,
    previewVisual: 'MANUAL_REVIEW',
    status: report.home.status,
  });

  // (b) Khi có lớp phủ (sheet Điểm yếu hoặc dialog Cài đặt topbar): vuốt Back chỉ đóng lớp phủ, ở lại Tổng quan.
  await goHome(a, c, pause);
  const beforeOverlay = await a.dump();
  let overlayKind = 'weakspots';
  if (find(beforeOverlay, /^Điểm yếu$/)) {
    await a.tap(/^Điểm yếu$/, beforeOverlay, 800);
  } else {
    overlayKind = 'settings-dialog';
    await a.tap(/^Cài đặt$/, beforeOverlay, 800);
  }
  const openNodes = await a.dump();
  need(find(openNodes, /./, 'Dialog'), 'Chưa mở được lớp phủ cho bước overlay-dismiss');
  c.shot('overlay-before', a.png());
  const overlayPidBefore = appPid(a);
  const overlayMark = markLog(a, 'ASH_QA_PBACK');
  await swipeBackFromLeftEdge(a, c, 'overlay', pause, report);
  await pause(1200);
  const stayedInApp = a.active();
  let overlayDismissed = false;
  let returnedDashboard = false;
  if (stayedInApp) {
    const afterNodes = await a.dump();
    c.shot('overlay-after', a.png());
    overlayDismissed = !find(afterNodes, /./, 'Dialog');
    returnedDashboard = dashboard(afterNodes);
  } else {
    await a.start();
  }
  const overlayPidAfter = appPid(a);
  captureLog(a, c, 'pback-overlay', report.overlay, overlayMark, overlayPidBefore, overlayPidAfter);
  const ovLc = report.overlay.logcat;
  const overlayCrash = Boolean(ovLc?.FORTIFY || ovLc?.fatal || ovLc?.died || ovLc?.ANR);
  Object.assign(report.overlay, {
    kind: overlayKind,
    stayedInApp,
    overlayDismissed,
    returnedDashboard,
    crash: overlayCrash,
    status: stayedInApp && overlayDismissed && returnedDashboard && !overlayCrash ? 'PASS' : 'PRODUCT_BUG_REPRODUCED',
  });
  c.step('pback-overlay', {
    kind: overlayKind,
    stayedInApp,
    overlayDismissed,
    returnedDashboard,
    crash: overlayCrash,
    previewVisual: 'MANUAL_REVIEW',
    status: report.overlay.status,
  });

  try { await goHome(a, c, pause); }
  catch (e) { report.cleanupNote = clean(e); }

  return report.home.status !== 'PASS' || report.overlay.status !== 'PASS';
}
