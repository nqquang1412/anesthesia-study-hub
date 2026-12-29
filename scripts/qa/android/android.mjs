import { randomUUID } from 'node:crypto';
import { delay, runDelay, need, Missing, clean } from '../shared/common.mjs';
import { DeviceGuardError, diagnostic, parseDisplayMetrics, qaPkg, startActivity } from './android-host.mjs';
import { verifyQaAvd } from './android-adbd.mjs';
import { ForegroundError, guarded, safPickerPackages } from './android-foreground.mjs';
import { goHome } from './android-home.mjs';
import { find, bounds, parse, classifyTheme, flashcardNavRx } from '../shared/measure.mjs';
import { diagExit } from './android-exit.mjs';
import { installHelper } from './ax-hold.mjs';
import { runV9 } from './android-v9.mjs';
import { runV11 } from './android-v11.mjs';
import { runV5 } from './android-v5.mjs';
import { retention } from './retention.mjs';
import { runDka } from './android-dka.mjs';
import { runHeap } from './android-heap.mjs';
import { runIme } from './android-ime.mjs';
import { runImeVi } from './android-ime-vi.mjs';
import { runColdStart } from './android-cold-start.mjs';
import { runPredictiveBack } from './android-pback.mjs';
import { runAndroidMatrix } from './android-matrix.mjs';
import { runSysbar } from './android-sysbar.mjs';
import { runV10 } from './android-v10.mjs';
import { runAxeAndroid } from './axe-android.mjs';
import { deviceReason } from '../shared/axe-common.mjs';
import { runAndroidRm08 } from './android-rm08.mjs';

// uiautomator có thể trả 0 dù WebView chưa idle. Chỉ đọc tệp của lần dump đã xác nhận.
export async function dumpUi(adb, name, pause = delay) {
  let last, stderr = '<trống>';
  const capture = line => { stderr = line; };
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt > 1) await pause(1500);
    const file = `/sdcard/ash_ui_${randomUUID()}.xml`;
    let failure, killed = false;
    try {
      try {
        const out = adb(['shell','uiautomator','dump',file], false, 60000, capture);
        need(/\bdumped\s+to\b/i.test(out), 'Chưa dump được UI · ' + diagnostic(out));
      } catch (e) {
        if (e.status !== 137 || e.adbCode) throw e;
        need(e.dumped, clean(e));
        killed = true;
      }
      const xml = adb(['exec-out','cat',file], true, 60000, capture);
      const nodes = parse(xml.toString('utf8'), name);
      need(nodes.some(n => n.visible && n.label && n.cls !== 'WebView'), 'WebView chưa có nội dung');
      return nodes;
    } catch (e) {
      failure = clean(e);
      const failedRead = killed && e.status && !e.adbCode;
      if (!failedRead && !(e instanceof Missing) && !/could not get idle state|null root node/i.test(e.message)
          && e.adbCode !== 'ETIMEDOUT') throw e;
      last = failure.includes(' · stderr:') ? failure : `${failure} · stderr: ${stderr}`;
    } finally {
      try { adb(['shell','rm','-f',file]); }
      catch (e) {
        throw new Error((failure ? failure + ' · ' : '') + 'Không dọn được XML tạm · ' + clean(e));
      }
    }
  }
  throw new Missing(`uiautomator dump sau 3 lần · ${last}`);
}

export async function manageCards({ tap, dump }) {
  await tap(flashcardNavRx);
  const nodes = await dump();
  if (find(nodes, /^Danh sách thẻ ghi nhớ$/)) return nodes;
  // "Quản lý thẻ này" đặt focusedCardId và cuộn tới một hàng, che bộ đếm.
  const open = /^(Về kho thẻ|Quản lý thẻ \(\d+\)|Xem kho thẻ)$/;
  await tap(open, nodes.filter(n => n.clickable));
  return dump();
}

export function screen(host, { installAx = installHelper } = {}) {
  const { name, info } = host;
  const guard = guarded(host);
  const { adb, shell, active, assertForeground } = guard;
  const png = () => adb(['exec-out','screencap','-p'], true);
  let axHelper;
  const closeHelpers = () => {
    const h = axHelper;
    axHelper = undefined;
    h?.close();
  };
  const dumpAx = async () => {
    assertForeground();
    axHelper ??= installAx({ ...host, adb, shell }, 'AxDump');
    let last;
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (attempt > 1) await delay(1500);
      try {
        const raw = String(axHelper.run(name) ?? '');
        const start = raw.indexOf('<?xml') >= 0 ? raw.indexOf('<?xml') : raw.indexOf('<hierarchy');
        const end = raw.lastIndexOf('</hierarchy>');
        need(start >= 0 && end > start, 'AxDump thiếu cây XML hợp lệ');
        const xml = raw.slice(start, end + '</hierarchy>'.length);
        const nodes = parse(xml, name);
        need(nodes.some(n => n.visible && n.label && n.cls !== 'WebView'), 'WebView chưa có nội dung');
        return nodes;
      } catch (e) {
        const retryable = e instanceof Missing || e.adbCode === 'ETIMEDOUT' || e.status === 137 ||
          /Missing window|AX clearCache|IllegalStateException|NullPointerException/i.test(e.message);
        if (e instanceof DeviceGuardError || e instanceof ForegroundError ||
          /ASH_FOREGROUND_ERROR/.test(e.message) || !retryable) throw e;
        last = clean(e);
      }
    }
    throw new Missing(`AxDump sau 3 lần · ${last}`);
  };
  const dump = () => (host.usb && typeof host.verifyDevice === 'function') ? dumpAx() : dumpUi(adb, name);
  const dumpSaf = () => dumpUi(adb, [name, ...safPickerPackages]);
  const tapXY = ([l,t,r,b]) => shell('input','tap', Math.floor((l+r)/2), Math.floor((t+b)/2));
  const tap = async (rx, nodes, ms = 650) => {
    nodes ??= await dump();
    const hits = nodes.filter(n => rx.test(n.label) && n.visible);
    tapXY(need(hits.find(n => n.clickable) || hits[0], 'Thiếu nút ' + rx.source).b);
    await delay(ms);
  };
  const start = async options => {
    if (guard.stopped()) assertForeground();
    startActivity(shell, name, host.usb, options);
    await delay(1700);
    assertForeground();
  };
  const back = () => shell('input','keyevent','4');
  const exit = async () => {
    for (let i = 0; i < 6 && active(); i++) { back(); await delay(800); }
    need(!active(), 'Chưa thoát bằng Back');
    await delay(1600);
  };
  const library = async () => {
    const nodes = await dump();
    if (find(nodes, /^Về tủ sách$/)) await tap(/^Về tủ sách$/, nodes);
    else await tap(/^Thư viện( PDF)?$/, nodes);
    const shelf = await dump();
    bounds(shelf, /^Mở sách (?:Tr\. [\d.]+ )?Giáo trình.*QA synthetic/);
    return shelf;
  };
  const reader = async () => {
    await tap(/^Mở sách (?:Tr\. [\d.]+ )?Giáo trình/, await library(), 1800);
    const nodes = await dump();
    bounds(nodes, /^Nội dung PDF:.*QA synthetic/);
    return nodes;
  };
  const manage = () => manageCards({ tap, dump });
  const draft = async ({ allowScroll = false, pause = delay } = {}) => {
    if (host.usb && typeof host.verifyDevice === 'function') {
      const initNodes = await dump();
      const toolbar = find(initNodes, /^Công cụ đọc PDF$/);
      const scrubber = find(initNodes, /^Điều hướng trang PDF$/);
      let minY = toolbar ? toolbar.b[3] + 24 : Math.round(info.height * .12);
      let maxY = scrubber ? scrubber.b[1] - 24 : Math.round(info.height * .88);
      if (maxY <= minY) {
        minY = Math.round(info.height * .12);
        maxY = Math.round(info.height * .88);
      }
      const xs = [.46, .30, .62].map(f => Math.round(info.width * f));
      const ys = Array.from({ length: 6 }, (_, row) => Math.round(minY + ((maxY - minY) * (row + 0.5)) / 6));
      const points = ys.flatMap(y => xs.map(x => [x, y]));
      for (const [x, y] of points) {
        shell('input', 'motionevent', 'DOWN', x, y);
        try {
          await pause(900);
        } finally {
          host.adb(['shell', 'input', 'motionevent', 'UP', x, y]);
        }
        await pause(700);
        const nodes = await dump();
        if (find(nodes, /^Tạo highlight$/)) {
          await tap(/^Tạo highlight$/, nodes);
          const editor = await dump();
          if (allowScroll) need(editor.some(n => n.label === 'Lưu highlight'), 'Thiếu form highlight');
          else bounds(editor, /^Lưu highlight$/);
          return editor;
        }
      }
      throw new Missing(`Không chọn được văn bản PDF (lưới ${points.length} điểm)`);
    }
    for (const y of [.41, .54, .34, .62]) {
      const x = Math.round(info.width * .46), top = Math.round(info.height * y);
      shell('input','swipe',x,top,x,top,800);
      await pause(400);
      const nodes = await dump();
      if (find(nodes, /^Tạo highlight$/)) {
        await tap(/^Tạo highlight$/,nodes);
        const editor = await dump();
        if (allowScroll) need(editor.some(n => n.label === 'Lưu highlight'), 'Thiếu form highlight');
        else bounds(editor, /^Lưu highlight$/);
        return editor;
      }
    }
    throw new Missing('Không chọn được văn bản PDF');
  };
  const type = async (node, value) => {
    need(node?.cls === 'EditText' && node.visible && /^[a-z0-9]+$/i.test(value), 'Sai ô nhập QA');
    tapXY(node.b);
    await delay(650);
    shell('input','text',value);
    await delay(350);
    if (/mInputShown=true|isInputViewShown=true/.test(shell('dumpsys','input_method'))) {
      back();
      await delay(500);
    }
    const nodes = await dump();
    if (!nodes.some(n => n.cls === 'EditText' && n.label.includes(value))) {
      const mutated = nodes.find(n => n.visible && n.cls === 'EditText' && n.label && n.label !== value && /[^\x00-\x7F]/.test(n.label));
      if (mutated) {
        throw new Missing(`Gboard đang ở bố cục gõ tiếng Việt (Telex/VNI) làm biến đổi mã QA ("${value}" → "${mutated.label}"); chuyển Gboard sang English rồi chạy lại`);
      }
      throw new Missing('Chưa nhập được mã QA');
    }
    return nodes;
  };
  return { ...host, ...guard, rawAdb: host.adb, png, dump, dumpSaf, closeHelpers, tapXY, tap, start, back, exit, library, reader, manage, draft, type };
}

export function requireAvdSeed(ids, seeded) {
  const required = ids.filter(id => ['V9','V10','V11','SYSBAR','RM08','H-002','IME','Axe'].includes(id));
  need(seeded || !required.length, required.join(', ') + ' trên AVD -read-only cần -Seed -Apk <APK QA> -AppId ' + qaPkg);
}

// Chỉ ở ranh giới ca. Không can thiệp giữa thao tác lưu, Back và mở lại.
export async function stopQaIfRunning(a, pause = delay) {
  need(a.name === qaPkg, 'Chỉ dừng gói QA .w4qa');
  if (a.usb) {
    need(typeof a.verifyDevice === 'function', 'Thiếu verifyDevice trước khi dừng QA');
    a.verifyDevice();
  } else verifyQaAvd(a);
  const running = () => {
    try {
      const pid = a.shell('pidof', qaPkg);
      need(/^\d+$/.test(pid), 'PID QA không xác định');
      return true;
    } catch (e) {
      if (e.status === 1 && e.empty && !e.adbCode) return false;
      throw e;
    }
  };
  if (!running()) return;
  a.shell('am','force-stop',qaPkg);
  await pause(400);
  need(!running() && !a.active(), 'Gói QA chưa dừng trước ca');
}

// Phải đo lần chuyển đầu trước mọi ca có thể đổi giao diện, kể cả V10.
export function androidGroup(results,target) {
  return results.filter(r => r.target === target).sort((a,b) => Number(!!b.sysbar) - Number(!!a.sysbar));
}

export async function init(a, target, restore, c) {
  const { info, shell } = a;
  const wmSize = shell('wm','size');
  const wmDensity = shell('wm','density');
  const fontRaw = shell('settings','get','system','font_scale').trim();
  const fontScale = fontRaw === 'null' ? 1 : Number(fontRaw);
  if (target === 'device') {
    const metrics = parseDisplayMetrics(shell('dumpsys','window','displays'), wmSize, wmDensity);
    need(metrics.width === 1504 && metrics.height === 2400 && metrics.physicalDensity === 360 && fontScale === 1,
      `NP05J cần ở hướng dọc 1504x2400 @360 dpi, font_scale=1.0 (hiện tại ${metrics.width}x${metrics.height}@${metrics.physicalDensity}, font=${fontRaw})`);
    Object.assign(info, { width: metrics.width, height: metrics.height, dpi: metrics.physicalDensity, fontScale });
  } else {
    const size = wmSize.match(/(\d+)x(\d+)/g)?.at(-1);
    const [width, height] = need(size, 'Thiếu wm size').split('x').map(Number);
    Object.assign(info, { width, height, dpi: Number(wmDensity.match(/\d+/g)?.at(-1)), fontScale });
    if (target === 'avd') need(size === '1080x2400' && info.dpi === 440 && info.fontScale === 1, 'Sai phoneL');
  }
  if (target === 'device') await stopQaIfRunning(a);
  else need(!a.active(), 'Ứng dụng đã mở từ trước');
  if (restore) await restore();
  else {
    await a.start();
    await goHome(a,c);
  }
  info.theme = classifyTheme(a.png());
  await a.library();
  await goHome(a,c);
  // RM08 đọc và khôi phục cả lựa chọn nền tối khi người dùng đang ở Ivory.
  if (c?.result?.id === 'RM08') return;
  if (target === 'avd' || target === 'device') {
    await a.tap(/^Cài đặt$/);
    await a.tap(/^Chung$/);
    const sysbar = a.run?.results?.find(r => r.target === target && r.sysbar)?.sysbar ?? c?.result?.sysbar;
    if (sysbar) sysbar.initialObsidian = !!find(await a.dump(),/^Nền giấy ngà đã tắt/);
    if (!sysbar?.initialObsidian) {
      await a.tap(/^Tối$/);
      await a.tap(/^Thuần tối$/);
      await runDelay(a.run,target === 'device' ? 1200 : 15000);
    }
    need(classifyTheme(a.png()) === 'dark', 'Chưa đặt được nền tối');
    info.theme = 'obsidian';
    await goHome(a,c);
  }
}

export async function android(a, c, repeat, v9Ops, validTarget, extra = {}) {
  const { id } = c.result;
  if (id === 'Axe') need(!a.usb, deviceReason);
  if (a.usb || (extra.betweenCases && a.name === qaPkg)) await stopQaIfRunning(a);
  c.step('Đúng đích, version và sách QA synthetic');
  if (id === 'Axe') return runAxeAndroid(a, c);
  if (id === 'IME') return runIme(a, c);
  if (id === 'IME-VI') return runImeVi(a, c, extra.imeLayout, { imeAutoType: extra.imeAutoType });
  if (id === 'PBACK') return runPredictiveBack(a, c);
  if (id === 'Matrix') return runAndroidMatrix(a, c, extra.run);
  if (id === 'SYSBAR') return runSysbar(a,c);
  if (id === 'V10') return runV10(a,c);
  if (id === 'RM08') return runAndroidRm08(a,c);
  if (id === 'COLD-START') return runColdStart(a, c);
  if (id === 'H-002') return retention(a, c);
  if (id === 'DKA') return runDka(a, c, repeat);
  if (id === 'HEAP') return runHeap(a, c, repeat);
  if (id === 'DIAG-EXIT') return diagExit(a, c, repeat);
  if (id === 'V5') return runV5(a, c);
  if (id === 'V9') return runV9(a, c, repeat, v9Ops, { validTarget, strict:extra.strict, forceStop:extra.forceStop });
  if (id === 'V11') return runV11(a, c, repeat);
  throw new Missing('Sai ca Android');
}
