import { clean, delay, Missing, need, screens, themes } from '../shared/common.mjs';
import { qaPkg } from './android-host.mjs';
import { waitDeviceOrientation } from './android-device.mjs';
import { closeIme } from './android-ime.mjs';
import { goHome } from './android-home.mjs';
import { setupButton } from './android-v5.mjs';
import { find } from '../shared/measure.mjs';

export const androidMatrixOrder = Object.freeze(Object.keys(screens));

export async function applyTheme(a, c, mode, pause) {
  await goHome(a, c, pause, closeIme);
  await a.tap(/^Cài đặt$/);
  await a.tap(/^Chung$/);
  if (mode === 'ivory') {
    await a.tap(/^Sáng$/);
  } else {
    await a.tap(/^Tối$/);
    await pause(350);
    await a.tap(mode === 'hybrid' ? /^Giấy ngà$/ : /^Thuần tối$/);
  }
  await pause(750);
}

async function capturePortraitTheme(a, c, run, mode, pause) {
  const cells = {};
  const recordCell = (screen, file, reason = null) => {
    cells[screen] = file ? { status: 'PASS', file } : { status: 'NOT_TESTED', reason };
    const row = run.matrix?.find(m => m.theme === mode && m.screen === screen);
    if (row) row.device = file ?? null;
  };
  const snap = async (screen, fn) => {
    try {
      await fn();
      const file = c.shot(`device-${mode}-${screen}-port`, a.png());
      recordCell(screen, file);
    } catch (e) {
      if (!(e instanceof Missing)) throw e;
      recordCell(screen, null, clean(e));
    }
  };

  await visitPortraitTheme(a, c, mode, pause, snap);
  return cells;
}

export async function openBackup(a, c, pause) {
  await goHome(a, c, pause, closeIme);
  const navNodes = await a.dump();
  const directCfg = navNodes.find(n => n.visible && n.clickable && n.parent !== 'Thanh tiêu đề di động' && /^Cài đặt$/.test(n.label));
  const moreBtn = navNodes.find(n => n.visible && n.clickable && /^Thêm$/.test(n.label));
  const topbarCfg = navNodes.find(n => n.visible && n.clickable && /^Cài đặt$/.test(n.label));
  if (directCfg) {
    a.tapXY(directCfg.b);
    await pause(650);
  } else if (moreBtn) {
    a.tapXY(moreBtn.b);
    const more = await a.dump();
    const cfg = more.find(n => n.visible && n.clickable && n.parent === 'Thêm mục điều hướng' && /^Cài đặt$/.test(n.label));
    need(cfg, 'Thiếu Cài đặt trong Thêm');
    a.tapXY(cfg.b);
    await pause(650);
  } else {
    need(topbarCfg, 'Thiếu nút Cài đặt');
    a.tapXY(topbarCfg.b);
    await pause(650);
  }
  await a.tap(/^Đồng bộ & Sao lưu$/);
  await a.tap(/^Sao lưu$/);
  await pause(600);
}

export async function visitPortraitTheme(a, c, mode, pause, snap, extras) {
  await applyTheme(a, c, mode, pause);
  await snap('general', () => a.dump());
  await snap('backup', () => openBackup(a,c,pause));
  if (extras) await extras('preflight');

  await snap('dashboard', async () => {
    await goHome(a, c, pause, closeIme);
  });
  if (extras) await extras('studio');

  await snap('palette', async () => {
    await goHome(a, c, pause, closeIme);
    await a.tap(/^(Tìm nhanh|Mở bảng lệnh nhanh)$/);
    await pause(500);
  });
  await goHome(a, c, pause, closeIme);
  if (extras) await extras('paletteClosed');

  await snap('setup', async () => {
    await a.tap(/^(?:Học|Bàn học)(?:$|\s+\d+\+?(?:,\s*\d+)?\s+đến hạn(?:,\s*Bàn học)?$)/);
    const nodes = await a.dump();
    if (find(nodes, /^(Về )?Thiết lập$/)) await a.tap(/^(Về )?Thiết lập$/, nodes);
    await pause(450);
  });

  await snap('question', async () => {
    await setupButton(a, /^Bắt đầu phiên Gia sư$/, pause);
    await pause(750);
    const nodes = await a.dump();
    need(find(nodes, /^Câu \d+\/\d+(?:$|, )/), 'Chưa vào màn câu hỏi Gia sư');
  });

  await snap('explanation', async () => {
    const nodes = await a.dump();
    const opt = nodes.find(n => n.visible && n.clickable && /^A\s/.test(n.label) && n.parent === 'Các lựa chọn trả lời');
    need(opt, 'Thiếu đáp án A để chụp Giải thích');
    a.tapXY(opt.b);
    await pause(500);
    await a.tap(/^Kiểm tra$/);
    await pause(750);
  });
  await goHome(a, c, pause, closeIme);

  await snap('shelf', async () => {
    await a.library();
  });

  await snap('reader', () => a.reader());
  await goHome(a, c, pause, closeIme);

  await snap('front', async () => {
    await a.tap(/^(?:Thẻ|Thẻ ghi nhớ)(?:$|\s+\d+\+?(?:,\s*\d+)?\s+đến hạn(?:,\s*Thẻ ghi nhớ)?$)/);
    const nodes = await a.dump();
    if (find(nodes, /^Ôn tập \([1-9]\d*\)$/)) await a.tap(/^Ôn tập \(/, nodes);
    await pause(500);
  });

  await snap('back', async () => {
    const nodes = await a.dump();
    if (!find(nodes, /^Hiện đáp án/)) throw new Missing('Không còn thẻ đến hạn để chụp mặt sau');
    await a.tap(/^Hiện đáp án/, nodes);
    await pause(550);
  });
  await goHome(a, c, pause, closeIme);

  await snap('osce', async () => {
    const navNodes = await a.dump();
    const osceRx = /^(?:OSCE|OSCE & Sổ tay)(?:$|\s+\d+\+?(?:,\s*\d+)?\s+đến hạn(?:,\s*OSCE & Sổ tay)?$)/;
    const directOsce = navNodes.find(n => n.visible && n.clickable &&
      (osceRx.test(n.label) || osceRx.test(n.desc || '')));
    if (directOsce) {
      a.tapXY(directOsce.b);
      await pause(600);
    } else {
      await a.tap(/^Thêm$/, navNodes);
      await a.tap(osceRx);
      await pause(600);
    }
  });
  await goHome(a, c, pause, closeIme);
}

export async function runAndroidMatrix(
  a,
  c,
  run,
  { pause = delay, rotationTimeoutMs = 180000, log = console.log } = {},
) {
  need(
    a.usb && a.name === qaPkg && a.info?.api === 36 && typeof a.verifyDevice === 'function',
    'Matrix Android chỉ chạy trên thiết bị thật NP05J gói .w4qa',
  );
  a.verifyDevice();
  if (!a.active()) await a.start();

  const report = c.result.deviceMatrix = {
    portrait: {},
    landscape: {
      dashboard: { status: 'NOT_TESTED', reason: 'Chưa đo' },
      reader: { status: 'NOT_TESTED', reason: 'Chưa đo' },
    },
  };

  try {
    const isPort = await waitDeviceOrientation(a, 'portrait', rotationTimeoutMs, pause, log, 'Matrix');
    need(isPort, 'Hết thời gian chờ xoay dọc trước Matrix');
    for (const mode of themes) {
      report.portrait[mode] = await capturePortraitTheme(a, c, run, mode, pause);
      c.step('matrix-port-' + mode, {
        captured: Object.values(report.portrait[mode]).filter(x => x.status === 'PASS').length,
        total: androidMatrixOrder.length,
      });
    }

    // Sau 3 theme dọc (kết thúc ở obsidian), xoay ngang chụp Tổng quan + Reader.
    const isLand = await waitDeviceOrientation(a, 'landscape', rotationTimeoutMs, pause, log, 'Matrix');
    if (isLand) {
      try {
        await goHome(a, c, pause, closeIme);
        report.landscape.dashboard = { status: 'PASS', file: c.shot('device-obsidian-dashboard-land', a.png()) };
      } catch (e) {
        if (!(e instanceof Missing)) throw e;
        report.landscape.dashboard = { status: 'NOT_TESTED', reason: clean(e) };
      }
      try {
        await a.reader();
        report.landscape.reader = { status: 'PASS', file: c.shot('device-obsidian-reader-land', a.png()) };
      } catch (e) {
        if (!(e instanceof Missing)) throw e;
        report.landscape.reader = { status: 'NOT_TESTED', reason: clean(e) };
      }
      await goHome(a, c, pause, closeIme);
      c.step('matrix-land-obsidian', report.landscape);
      const portrait = await waitDeviceOrientation(a, 'portrait', 60000, pause, log, 'Matrix');
      if (a.autoRotate) need(portrait, 'Chưa xác nhận xoay dọc sau Matrix');
    } else {
      const msg = `Hết thời gian chờ xoay ngang (${Math.round(rotationTimeoutMs / 1000)} s)`;
      report.landscape.dashboard = { status: 'NOT_TESTED', reason: msg };
      report.landscape.reader = { status: 'NOT_TESTED', reason: msg };
      c.step('matrix-land-obsidian', { status: 'NOT_TESTED', reason: msg });
    }
  } finally {
    try {
      await applyTheme(a, c, 'obsidian', pause);
      await goHome(a, c, pause, closeIme);
    } catch (e) {
      report.restoreWarning = clean(e);
    }
  }

  const all = [
    ...Object.values(report.portrait).flatMap(m => Object.values(m)),
    ...Object.values(report.landscape),
  ];
  const missing = all.filter(x => x.status !== 'PASS').length;
  need(missing === 0, `${missing}/${all.length} ô Matrix NP05J chưa chụp đủ (NOT_TESTED)`);
  return false;
}
