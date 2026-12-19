import { clean, delay, Missing, need } from './common.mjs';
import { qaPkg } from './android-host.mjs';
import { appPid } from './android-exit.mjs';
import { withAvdRoot } from './android-adbd.mjs';
import { goHome } from './android-home.mjs';
import { ivoryHint } from './android-v9.mjs';
import { bounds, find, settingsTheme } from './measure.mjs';

const targetGoal = 42;
const goalPattern = new RegExp(`Mục tiêu ${targetGoal} mục/ngày`);
const prefsSuffix = '/' + qaPkg + '/files/ash_data/ui-prefs.json';

async function scrollAndTap(a, rx, pause, maxSwipes = 8) {
  const { width, height } = a.info;
  const top = Math.round(height * 0.14);
  const bottom = Math.round(height * 0.86);
  for (let i = 0; i <= maxSwipes; i++) {
    const nodes = await a.dump();
    const hit = nodes.find(n => n.visible && n.clickable && rx.test(n.label));
    if (hit && hit.b[1] >= top && hit.b[3] <= bottom) {
      a.tapXY(hit.b);
      await pause(650);
      return nodes;
    }
    need(i < maxSwipes, 'Thiếu nút ' + rx.source);
    const above = hit ? hit.b[1] < top : false;
    const x = Math.round(width * 0.55);
    a.shell('input', 'swipe', x, Math.round(height * (above ? 0.3 : 0.72)),
      x, Math.round(height * (above ? 0.72 : 0.3)), 420);
    await pause(500);
  }
}

async function scrollUntilVisible(a, rx, pause, maxSwipes = 8) {
  const { width, height } = a.info;
  for (let i = 0; i <= maxSwipes; i++) {
    const nodes = await a.dump();
    const hit = find(nodes, rx);
    if (hit) return { hit, nodes };
    if (i === maxSwipes) return { hit: null, nodes };
    const x = Math.round(width * 0.55);
    a.shell('input', 'swipe', x, Math.round(height * 0.72), x, Math.round(height * 0.3), 420);
    await pause(500);
  }
}

export async function readUiPrefsFile(a, state, pause = delay) {
  if (a.usb) {
    if (state && typeof state === 'object') state.note = 'Không có quyền root trên thiết bị thật';
    return 'NOT_TESTED';
  }
  if (a.name !== qaPkg || !a.ownsPort?.()) return 'NOT_TESTED';
  try {
    let raw = null;
    await withAvdRoot(a, state, pause, () => {
      if (state.uidDump !== 0) return;
      const file = a.shell('realpath', '/data/user/0' + prefsSuffix);
      need(['/data/user/0' + prefsSuffix, '/data/data' + prefsSuffix].includes(file), 'Sai đường dẫn ui-prefs.json w4qa');
      raw = a.shell('cat', file);
    });
    if (raw === null) return 'NOT_TESTED';
    return JSON.parse(raw);
  } catch (e) {
    state.note = clean(e);
    return 'NOT_TESTED';
  }
}

async function dismissIme(a, pause) {
  if (/mInputShown=true|isInputViewShown=true/.test(a.shell('dumpsys', 'input_method'))) {
    a.back();
    await pause(500);
  }
}

export async function readReadingFontUi(a, pause = delay) {
  await a.tap(/^(Tìm nhanh|Mở bảng lệnh nhanh)$/);
  const openNodes = await a.dump();
  const search = openNodes.find(n => n.visible && n.cls === 'EditText');
  need(search, 'Thiếu ô tìm kiếm trong bảng lệnh nhanh');
  await a.type(search, 'serif');
  await pause(450);
  const filtered = await a.dump();
  const isSerif = Boolean(find(filtered, /Chuyển sang chữ không chân|Đang dùng:\s*Có chân/));
  const isSans = Boolean(find(filtered, /Chuyển sang chữ có chân|Đang dùng:\s*Không chân/));
  // Đóng bảng lệnh nhanh trước khi tiếp tục.
  const close = filtered.find(n => n.visible && n.clickable && /^Đóng/.test(n.label));
  if (close) { a.tapXY(close.b); await pause(450); }
  else { a.back(); await pause(550); }
  need(isSerif !== isSans, 'Không xác định được trạng thái phông chữ đọc qua UI');
  return isSerif;
}

async function scrollInputVisible(a, pause, maxSwipes = 3) {
  const { width, height } = a.info;
  const bottom = Math.round(height * 0.86);
  for (let i = 0; i <= maxSwipes; i++) {
    const nodes = await a.dump();
    const input = nodes.find(n => n.visible && n.cls === 'EditText');
    if (input && input.b[3] <= bottom) return input;
    need(i < maxSwipes, 'Thiếu ô nhập mục tiêu ôn');
    const x = Math.round(width * 0.55);
    a.shell('input', 'swipe', x, Math.round(height * 0.72), x, Math.round(height * 0.3), 420);
    await pause(500);
  }
}

async function setGoal(a, value, pause) {
  await scrollAndTap(a, /^Dự báo & Nhịp$/, pause, 8);
  await scrollAndTap(a, /^(Đặt|Sửa) mục tiêu$/, pause, 6);
  await dismissIme(a, pause);
  let nodes = await a.dump();
  // Nếu đã có mục tiêu cũ, bỏ mục tiêu rồi mở lại để ô nhập trống sạch.
  const clearBtn = find(nodes, /^Bỏ mục tiêu$/, 'Button');
  if (clearBtn?.clickable) {
    await scrollAndTap(a, /^Bỏ mục tiêu$/, pause, 3);
    await scrollAndTap(a, /^Đặt mục tiêu$/, pause, 4);
    await dismissIme(a, pause);
  }
  const input = await scrollInputVisible(a, pause, 3);
  await a.type(input, String(value));
  await pause(400);
  await scrollAndTap(a, /^Lưu$/, pause, 4);
  let after = await a.dump();
  if (!find(after, goalPattern)) {
    const { width, height } = a.info;
    const x = Math.round(width * 0.55);
    for (let i = 0; i < 2; i++) {
      a.shell('input', 'swipe', x, Math.round(height * 0.3), x, Math.round(height * 0.72), 420);
      await pause(500);
      after = await a.dump();
      if (find(after, goalPattern)) break;
    }
  }
  return { found: Boolean(find(after, goalPattern)), nodes: after };
}

async function restoreDefaults(a, c, pause) {
  let goalRestoreWarning = null;
  if (!a.active()) await a.start();
  await goHome(a, c, pause);
  try {
    const homeNodes = await a.dump();
    if (!find(homeNodes, /^Sửa mục tiêu$/)) {
      const { width, height } = a.info;
      const x = Math.round(width * 0.55);
      for (let i = 0; i < 2; i++) {
        a.shell('input', 'swipe', x, Math.round(height * 0.3), x, Math.round(height * 0.78), 420);
        await pause(450);
      }
      await scrollAndTap(a, /^Dự báo & Nhịp$/, pause, 8);
    }
    await scrollAndTap(a, /^Sửa mục tiêu$/, pause, 6);
    await dismissIme(a, pause);
    const nodes = await a.dump();
    const clearBtn = find(nodes, /^Bỏ mục tiêu$/, 'Button');
    if (clearBtn?.clickable) {
      await scrollAndTap(a, /^Bỏ mục tiêu$/, pause, 4);
    }
  } catch (e) {
    // Vẫn tiếp tục khôi phục giao diện và phông chữ đọc, đồng thời ghi cảnh báo trung thực.
    goalRestoreWarning = clean(e);
  }
  await goHome(a, c, pause);
  await a.tap(/^Cài đặt$/);
  await a.tap(/^Chung$/);
  await scrollAndTap(a, /^Tối$/, pause, 4);
  await scrollAndTap(a, /^Thuần tối$/, pause, 4);
  await scrollAndTap(a, /^Không chân$/, pause, 6);
  await pause(800);
  await goHome(a, c, pause);
  return { goalRestoreWarning };
}

export async function runColdStart(a, c, pause = delay, deps = {}) {
  need(
    a.name === qaPkg && a.name.endsWith('.w4qa') && (!a.usb || typeof a.verifyDevice === 'function'),
    'COLD-START chỉ chạy trên AVD hoặc thiết bị thật đã xác minh với gói QA .w4qa',
  );
  if (a.usb) a.verifyDevice();
  const getPid = deps.appPid ?? appPid;
  const readPrefs = deps.readUiPrefsFile ?? readUiPrefsFile;
  const home = deps.goHome ?? goHome;
  const readFont = deps.readReadingFontUi ?? readReadingFontUi;
  const writeGoal = deps.setGoal ?? setGoal;
  const restore = deps.restoreDefaults ?? restoreDefaults;
  const themeOf = deps.settingsTheme ?? settingsTheme;

  const report = c.result.coldStart = {
    appId: a.name,
    pidBefore: null,
    pidAfter: null,
    pidChanged: false,
    expected: { theme: 'ivory', readingSerif: true, dailyReviewGoal: targetGoal },
    uiAfter: { theme: null, ivoryHint: false, readingSerif: null, goalVisible: false },
    uiPrefsBefore: 'NOT_TESTED',
    uiPrefsAfter: 'NOT_TESTED',
    uiPrefsFile: 'NOT_TESTED',
    restored: false,
  };
  let primaryError = null;
  let bug = false;
  try {
    if (!a.active()) await a.start();
    await home(a, c, pause);
    report.pidBefore = getPid(a);

    // 1. Đổi theme sang Sáng và phông đọc sang Có chân qua UI.
    await a.tap(/^Cài đặt$/);
    await a.tap(/^Chung$/);
    await scrollAndTap(a, /^Sáng$/, pause, 4);
    await scrollAndTap(a, /^Có chân$/, pause, 6);
    await pause(800);
    const beforeSettingsFrame = a.png();
    c.shot('before-settings', beforeSettingsFrame);
    const beforeTheme = themeOf(beforeSettingsFrame).theme;
    need(beforeTheme === 'ivory', 'Chưa chuyển được giao diện sang Sáng trước force-stop');

    // 2. Đặt mục tiêu ôn 42 mục/ngày ở Dự báo & Nhịp.
    await home(a, c, pause);
    const setGoalRes = await writeGoal(a, targetGoal, pause);
    c.shot('before-goal', a.png());
    need(setGoalRes.found, 'Chưa xác nhận mục tiêu 42 mục/ngày trước force-stop');
    await pause(1200);

    // 3. Bằng chứng phụ: đọc ui-prefs.json trước force-stop (chỉ đọc qua withAvdRoot; từ chối root thì NOT_TESTED).
    const beforeState = {};
    report.uiPrefsBefore = await readPrefs(a, beforeState, pause);
    c.step('before-force-stop', { pidBefore: report.pidBefore, theme: beforeTheme, goal: targetGoal, uiPrefsBefore: report.uiPrefsBefore });

    // 4. Khởi động lạnh: am force-stop CHỈ trên gói QA .w4qa.
    need(a.name === qaPkg && a.name.endsWith('.w4qa'), 'Chỉ cho phép force-stop gói QA .w4qa');
    if (a.usb) a.verifyDevice();
    else if (a.ownsPort) need(a.ownsPort(), 'Mất PID giữ cổng AVD trước force-stop');
    a.shell('am', 'force-stop', a.name);
    await pause(1500);
    need(!a.active(), 'force-stop chưa dừng gói QA');

    // 5. Mở lại app và xác minh đổi PID.
    await a.start();
    report.pidAfter = getPid(a);
    report.pidChanged = Boolean(report.pidBefore && report.pidAfter && report.pidAfter !== report.pidBefore);
    need(report.pidChanged, 'PID không đổi sau force-stop — không phải khởi động lạnh');

    // 6. Bằng chứng chính qua UI sau khởi động lạnh.
    await home(a, c, pause);
    await scrollAndTap(a, /^Dự báo & Nhịp$/, pause, 6);
    const afterGoalSearch = await scrollUntilVisible(a, goalPattern, pause, 5);
    report.uiAfter.goalVisible = Boolean(afterGoalSearch.hit);
    c.shot('after-goal', a.png());

    report.uiAfter.readingSerif = await readFont(a, pause);

    await home(a, c, pause);
    await a.tap(/^Cài đặt$/);
    await a.tap(/^Chung$/);
    const afterSettingsNodes = await a.dump();
    bounds(afterSettingsNodes, /^Sáng$/);
    const afterSettingsFrame = a.png();
    c.shot('after-settings', afterSettingsFrame);
    report.uiAfter.theme = themeOf(afterSettingsFrame).theme;
    report.uiAfter.ivoryHint = Boolean(find(afterSettingsNodes, new RegExp('^' + ivoryHint.replace('.', '\\.') + '$')));

    // 7. Bằng chứng phụ: đọc ui-prefs.json sau khởi động lạnh.
    const afterState = {};
    report.uiPrefsAfter = await readPrefs(a, afterState, pause);
    const fileOk = report.uiPrefsAfter === 'NOT_TESTED' ? null : (
      report.uiPrefsAfter?.version === 1 &&
      report.uiPrefsAfter?.colorScheme === 'light' &&
      report.uiPrefsAfter?.readingSerif === true &&
      report.uiPrefsAfter?.dailyReviewGoal === targetGoal
    );
    report.uiPrefsFile = fileOk === null ? 'NOT_TESTED' : fileOk ? 'PASS' : 'MISMATCH';

    const themeOk = report.uiAfter.theme === 'ivory' && report.uiAfter.ivoryHint;
    const serifOk = report.uiAfter.readingSerif === true;
    const goalOk = report.uiAfter.goalVisible === true;
    bug = !(themeOk && serifOk && goalOk && (fileOk ?? true));
    c.step('after-cold-start', {
      pidAfter: report.pidAfter, pidChanged: report.pidChanged,
      uiAfter: report.uiAfter, uiPrefsFile: report.uiPrefsFile, bug,
    });
  } catch (e) {
    primaryError = e;
    throw e;
  } finally {
    try {
      const res = await restore(a, c, pause);
      if (res?.goalRestoreWarning) report.goalRestoreWarning = res.goalRestoreWarning;
      report.restored = !res?.goalRestoreWarning;
    } catch (e) {
      report.restoreError = clean(e);
      if (!primaryError) throw new Error('Khôi phục sau COLD-START · ' + clean(e));
    }
  }
  return bug;
}
