import { clean, delay, Missing, need } from '../shared/common.mjs';
import { pkg, qaPkg } from './android-host.mjs';
import { appPid, captureDeviceExitEvidence, deviceClock, deviceLogdDisabled, eventsOnly, markLog } from './android-exit.mjs';
import { dashboard, goHome } from './android-home.mjs';
import { find } from '../shared/measure.mjs';

async function waitNextDeviceSecond(a, pause) {
  const startSec = a.shell('date', '+%s').match(/^\d+$/)?.[0];
  if (!startSec) return;
  for (let i = 0; i < 15; i++) {
    await pause(100);
    const curSec = a.shell('date', '+%s').match(/^\d+$/)?.[0];
    if (curSec && curSec !== startSec) return;
  }
}

export function evaluatePbackPhase(conditionOk, ev, trial, { allowStableOverlay = false } = {}) {
  if (ev.logdDisabled || ev.eventsOnly) {
    const crash = Boolean(
      ev.exitCrash ||
      ev.eventsCrash ||
      ev.pidChanged ||
      trial.crashEvidence?.status === 'PRODUCT_BUG_REPRODUCED',
    );
    if (crash || !conditionOk) {
      return { crash, status: 'PRODUCT_BUG_REPRODUCED', reason: null };
    }
    const eventsVerified = Boolean(ev.eventsOnly || (allowStableOverlay && !trial.eventsError));
    if (eventsVerified && trial.crashEvidence?.status === 'PASS') {
      return { crash: false, status: 'PASS', reason: null };
    }
    return {
      crash: false,
      status: 'NOT_TESTED',
      reason: trial.eventsError || trial.crashEvidence?.reason || 'Thiếu đối chứng events/DropBox khi logd tắt',
    };
  }
  const lc = trial.logcat;
  const crash = Boolean(lc?.FORTIFY || lc?.fatal || lc?.died || lc?.ANR);
  return {
    crash,
    status: conditionOk && !crash ? 'PASS' : 'PRODUCT_BUG_REPRODUCED',
    reason: null,
  };
}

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
  // Chờ qua ranh giới giây đồng hồ thiết bị để cửa sổ [mark.since, end] không nuốt sự kiện chuẩn bị trước đó.
  await waitNextDeviceSecond(a, pause);
  const homeSince = deviceClock(a);
  const homeMark = markLog(a, 'ASH_QA_PBACK');
  report.home.gestureEpochMs = Number(homeMark.since.split('.')[0]) * 1000;
  await swipeBackFromLeftEdge(a, c, 'home', pause, report);
  await pause(1500);
  const homeTopAfter = a.top();
  const homeExited = !a.active() && isNonAppActivity(homeTopAfter);
  if (!a.active()) await a.start();
  const homePidAfter = appPid(a);
  const homeEv = captureDeviceExitEvidence(a, c, 'pback-home', report.home, homeMark, homePidBefore, homePidAfter, homeSince);
  if (homeEv.logdDisabled) report.logcatStatus = deviceLogdDisabled;
  else if (homeEv.eventsOnly && !report.logcatStatus) report.logcatStatus = eventsOnly;
  const homeEval = evaluatePbackPhase(homeExited, homeEv, report.home);
  Object.assign(report.home, {
    pidBefore: homePidBefore,
    pidAfter: homePidAfter,
    topAfter: homeTopAfter,
    exitedToLauncher: homeExited,
    crash: homeEval.crash,
    status: homeEval.status,
    ...(homeEval.reason && { reason: homeEval.reason }),
  });
  c.step('pback-home', {
    exitedToLauncher: homeExited,
    crash: homeEval.crash,
    topAfter: homeTopAfter,
    previewVisual: 'MANUAL_REVIEW',
    ...((homeEv.logdDisabled || homeEv.eventsOnly) && {
      logcatStatus: report.home.logcatStatus,
      exitReason: report.home.exitReason ?? null,
      crashEvidence: report.home.crashEvidence?.status ?? null,
    }),
    ...(homeEval.reason && { reason: homeEval.reason }),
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
  await waitNextDeviceSecond(a, pause);
  const overlaySince = deviceClock(a);
  const overlayMark = markLog(a, 'ASH_QA_PBACK');
  report.overlay.gestureEpochMs = Number(overlayMark.since.split('.')[0]) * 1000;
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
  const allowStableOverlay = Boolean(homeEv.eventsOnly);
  const overlayEval = evaluatePbackPhase(
    stayedInApp && overlayDismissed && returnedDashboard,
    overlayEv,
    report.overlay,
    { allowStableOverlay },
  );
  if (overlayEv.logdDisabled && !(allowStableOverlay && overlayEval.status === 'PASS')) {
    report.logcatStatus = deviceLogdDisabled;
  } else if (allowStableOverlay && overlayEval.status === 'PASS') {
    report.overlay.logcatStatus = eventsOnly;
    if (!report.logcatStatus) report.logcatStatus = eventsOnly;
  } else if (overlayEv.eventsOnly && !report.logcatStatus) {
    report.logcatStatus = eventsOnly;
  }
  Object.assign(report.overlay, {
    kind: overlayKind,
    stayedInApp,
    overlayDismissed,
    returnedDashboard,
    crash: overlayEval.crash,
    status: overlayEval.status,
    ...(overlayEval.reason && { reason: overlayEval.reason }),
  });
  c.step('pback-overlay', {
    kind: overlayKind,
    stayedInApp,
    overlayDismissed,
    returnedDashboard,
    crash: overlayEval.crash,
    previewVisual: 'MANUAL_REVIEW',
    ...((overlayEv.logdDisabled || overlayEv.eventsOnly) && {
      logcatStatus: report.overlay.logcatStatus,
      exitReason: report.overlay.exitReason ?? null,
      crashEvidence: report.overlay.crashEvidence?.status ?? null,
    }),
    ...(overlayEval.reason && { reason: overlayEval.reason }),
    status: report.overlay.status,
  });

  try { await goHome(a, c, pause); }
  catch (e) { report.cleanupNote = clean(e); }

  if (report.home.status === 'PRODUCT_BUG_REPRODUCED' || report.overlay.status === 'PRODUCT_BUG_REPRODUCED') {
    return true;
  }
  need(
    report.home.status === 'PASS' && report.overlay.status === 'PASS',
    report.home.reason || report.overlay.reason || 'PBACK thiếu bằng chứng xác minh khi logd tắt',
  );
  return false;
}
