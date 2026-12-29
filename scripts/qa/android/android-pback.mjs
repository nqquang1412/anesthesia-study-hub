import { clean, delay, Missing, need } from '../shared/common.mjs';
import { pkg, qaPkg } from './android-host.mjs';
import { appPid, captureDeviceExitEvidence, deviceClock, deviceLogdDisabled, markLog } from './android-exit.mjs';
import { dashboard, goHome } from './android-home.mjs';
import { find } from '../shared/measure.mjs';

export function isNonAppActivity(topComponent) {
  if (!topComponent || typeof topComponent !== 'string') return false;
  const owner = topComponent.split('/')[0];
  return owner !== qaPkg && owner !== pkg;
}

function hasDialog(nodes) {
  return nodes.some(n => n.visible && (n.cls === 'Dialog' || n.cls === 'AlertDialog'));
}

export async function swipeBackFromLeftEdge(a, c, tag, pause, report = null) {
  const { width, height } = a.info;
  const y = Math.round(height * 0.5);
  // Dùng input swipe nguyên tử (220 ms) bắt đầu trong dải systemGestures (x=15, trong [0,67] trên NP05J):
  // - Tránh độ trễ assertForeground() / USB screencap giữa từng bước motionevent làm Android 16 hủy cử chỉ Back.
  // - Đi trọn qua a.shell() (được assertForeground + assertDeviceCommand kiểm trước), không cần rawAdb UP.
  const xStart = Math.min(15, Math.max(0, width - 1));
  const xEnd = Math.max(80, Math.round(width * 0.35));
  return a.withPredictiveBackGesture(async () => {
    void c; void tag; void report;
    a.shell('input', 'swipe', xStart, y, xEnd, y, 220);
    await pause(0);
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
    previewNote: 'Bỏ chụp mid-gesture qua USB vì screencap ~900 ms giữa MOVE và UP hủy cử chỉ Back Android 16',
    home: { status: 'NOT_TESTED' },
    overlay: { status: 'NOT_TESTED' },
  };

  if (!a.active()) await a.start();
  await goHome(a, c, pause);

  // (a) Tại Tổng quan không có lớp phủ: vuốt Back mép trái kỳ vọng rời app về launcher, không crash.
  const homeNodes = await a.dump();
  need(dashboard(homeNodes) && !hasDialog(homeNodes), 'Tổng quan còn lớp phủ trước bước home-exit');
  c.shot('home-before', a.png());
  const homePidBefore = appPid(a);
  const homeSince = deviceClock(a);
  const homeMark = markLog(a, 'ASH_QA_PBACK');
  await swipeBackFromLeftEdge(a, c, 'home', pause, report);
  await pause(1500);
  const homeTopAfter = a.top();
  const homeExited = !a.active() && isNonAppActivity(homeTopAfter);
  if (!a.active()) await a.start();
  const homePidAfter = appPid(a);
  const homeEv = captureDeviceExitEvidence(a, c, 'pback-home', report.home, homeMark, homePidBefore, homePidAfter, homeSince);
  if (homeEv.logdDisabled) report.logcatStatus = deviceLogdDisabled;
  const homeLc = report.home.logcat;
  const homeCrash = homeEv.logdDisabled
    ? Boolean(homeEv.exitCrash || homeEv.pidChanged)
    : Boolean(homeLc?.FORTIFY || homeLc?.fatal || homeLc?.died || homeLc?.ANR);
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
    ...(homeEv.logdDisabled && { logcatStatus: deviceLogdDisabled, exitReason: report.home.exitReason ?? null }),
    status: report.home.status,
  });

  // (b) Khi có lớp phủ (sheet Điểm yếu hoặc dialog Cài đặt topbar): vuốt Back chỉ đóng lớp phủ, ở lại Tổng quan.
  await goHome(a, c, pause);
  const beforeOverlay = await a.dump();
  let overlayKind = 'weakspots';
  if (find(beforeOverlay, /^Điểm yếu$/)) {
    await a.tap(/^Điểm yếu$/, beforeOverlay, 800);
  } else {
    overlayKind = 'command-palette';
    await a.tap(/^(Tìm nhanh|Mở bảng lệnh nhanh)$/, beforeOverlay, 800);
  }
  const openNodes = await a.dump();
  need(hasDialog(openNodes), 'Chưa mở được lớp phủ cho bước overlay-dismiss');
  c.shot('overlay-before', a.png());
  const overlayPidBefore = appPid(a);
  const overlaySince = deviceClock(a);
  const overlayMark = markLog(a, 'ASH_QA_PBACK');
  await swipeBackFromLeftEdge(a, c, 'overlay', pause, report);
  await pause(1200);
  const stayedInApp = a.active();
  let overlayDismissed = false;
  let returnedDashboard = false;
  if (stayedInApp) {
    const afterNodes = await a.dump();
    c.shot('overlay-after', a.png());
    overlayDismissed = !hasDialog(afterNodes);
    returnedDashboard = dashboard(afterNodes);
  } else {
    await a.start();
  }
  const overlayPidAfter = appPid(a);
  const overlayEv = captureDeviceExitEvidence(a, c, 'pback-overlay', report.overlay, overlayMark, overlayPidBefore, overlayPidAfter, overlaySince);
  if (overlayEv.logdDisabled) report.logcatStatus = deviceLogdDisabled;
  const ovLc = report.overlay.logcat;
  const overlayCrash = overlayEv.logdDisabled
    ? Boolean(overlayEv.exitCrash || overlayEv.pidChanged)
    : Boolean(ovLc?.FORTIFY || ovLc?.fatal || ovLc?.died || ovLc?.ANR);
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
    ...(overlayEv.logdDisabled && { logcatStatus: deviceLogdDisabled, exitReason: report.overlay.exitReason ?? null }),
    status: report.overlay.status,
  });

  try { await goHome(a, c, pause); }
  catch (e) { report.cleanupNote = clean(e); }

  return report.home.status !== 'PASS' || report.overlay.status !== 'PASS';
}
