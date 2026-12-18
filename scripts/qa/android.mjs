import { randomUUID } from 'node:crypto';
import { delay, need, Missing, clean } from './common.mjs';
import { diagnostic, startActivity } from './android-host.mjs';
import { guarded } from './android-foreground.mjs';
import { find, bounds, measure, parse, classifyTheme } from './measure.mjs';
import { diagExit } from './android-exit.mjs';
import { runV9 } from './android-v9.mjs';
import { runV5 } from './android-v5.mjs';
import { retention } from './retention.mjs';
import { runDka } from './android-dka.mjs';
import { runHeap } from './android-heap.mjs';
import { runIme } from './android-ime.mjs';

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

export function screen(host) {
  const { name, info } = host;
  const guard = guarded(host);
  const { adb, shell, active, assertForeground } = guard;
  const png = () => adb(['exec-out','screencap','-p'], true);
  const dump = () => dumpUi(adb, name);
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
    for (let i = 0; i < 4 && active(); i++) { back(); await delay(800); }
    need(!active(), 'Chưa thoát bằng Back');
    await delay(1600);
  };
  const library = async () => {
    const nodes = await dump();
    if (find(nodes, /^Về tủ sách$/)) await tap(/^Về tủ sách$/, nodes);
    else await tap(/^Thư viện( PDF)?$/, nodes);
    const shelf = await dump();
    bounds(shelf, /^Mở sách Giáo trình.*QA synthetic/);
    return shelf;
  };
  const reader = async () => {
    await tap(/^Mở sách Giáo trình/, await library(), 1800);
    const nodes = await dump();
    bounds(nodes, /^Nội dung PDF:.*QA synthetic/);
    return nodes;
  };
  const manage = async () => {
    await tap(/^(Thẻ|Thẻ ghi nhớ)$/);
    await tap(/^Quản lý thẻ/);
    return dump();
  };
  const draft = async ({ allowScroll = false } = {}) => {
    for (const y of [.41, .54, .34, .62]) {
      const x = Math.round(info.width * .46), top = Math.round(info.height * y);
      shell('input','swipe',x,top,x,top,800);
      await delay(400);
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
    need(nodes.some(n => n.cls === 'EditText' && n.label.includes(value)), 'Chưa nhập được mã QA');
    return nodes;
  };
  return { ...host, ...guard, png, dump, tapXY, tap, start, back, exit, library, reader, manage, draft, type };
}

export async function init(a, target, restore) {
  const { info, shell } = a;
  const size = shell('wm','size').match(/(\d+)x(\d+)/g)?.at(-1);
  const [width, height] = need(size, 'Thiếu wm size').split('x').map(Number);
  Object.assign(info, { width, height, dpi: Number(shell('wm','density').match(/\d+/g)?.at(-1)),
    fontScale: Number(shell('settings','get','system','font_scale')) });
  if (target === 'avd') need(size === '1080x2400' && info.dpi === 440 && info.fontScale === 1, 'Sai phoneL');
  need(!a.active(), 'Ứng dụng đã mở từ trước');
  if (restore) await restore();
  else await a.start();
  info.theme = classifyTheme(a.png());
  await a.library();
  await a.tap(/^Tổng quan$/);
  if (target === 'avd') {
    await a.tap(/^Cài đặt$/);
    await a.tap(/^Chung$/);
    await a.tap(/^Tối$/);
    await a.tap(/^Thuần tối$/);
    await delay(15000);
    need(classifyTheme(a.png()) === 'dark', 'Chưa đặt được nền tối');
    info.theme = 'obsidian';
    await a.tap(/^Tổng quan$/);
  }
}

async function weak(a, c) {
  await a.start();
  await a.tap(/^Điểm yếu$/);
  const nodes = await a.dump();
  c.shot('weakspots', a.png());
  const result = measure(nodes, a.shell('dumpsys','window'));
  c.step('phoneL dọc · px', result);
  a.back();
  await delay(800);
  return result.bug;
}

const layers = {
  reader: /^Về tủ sách$/, draft: /^Lưu highlight$/, menu: /^Sửa thông tin Giáo trình/,
  delete: /^Xác nhận xóa/, settings: /^Chung$/,
};

async function context(a, c, key, mode) {
  await a.start();
  switch (mode) {
    case 'reader': await a.reader(); break;
    case 'draft':
      await a.reader();
      await a.draft();
      break;
    case 'menu': await a.tap(/^Tùy chọn cho Giáo trình/, await a.library()); break;
    case 'delete': await a.tap(/^Xóa thẻ /, await a.manage()); break;
    case 'settings':
      await a.tap(/^(Học|Bàn học)$/);
      bounds(await a.dump(), /^(Duyệt nhanh QBank|Phiên nhanh|Thiết lập|Mở phiên|Bắt đầu phiên|Nộp đáp án)/);
      await a.tap(/^Cài đặt$/);
      break;
  }
  const before = await a.dump();
  bounds(before, layers[mode]);
  c.shot(key + '-before', a.png());
  const previous = a.top();
  a.back();
  await delay(1500);
  const topResumedActivity = a.top();
  const inApp = topResumedActivity === previous;
  if (inApp) c.shot(key + '-after', a.png());
  else if (!/launcher/i.test(topResumedActivity)) a.assertForeground();
  const nodes = inApp ? await a.dump() : [];
  const remaining = Object.keys(layers).filter(k => find(nodes, layers[k]));
  const draft = mode === 'draft' ? { before: 'highlight chưa lưu',
    after: remaining.includes('draft') ? 'còn mở' : 'không còn hiển thị' } : null;
  c.step(key, { previous, topResumedActivity, remaining, draft, inApp });
  if (inApp) await a.exit();
  return !inApp || remaining.includes(mode);
}

export async function android(a, c, repeat, v9Ops, validTarget) {
  const { id } = c.result;
  c.step('Đúng đích, version và sách QA synthetic');
  if (id === 'IME') return runIme(a, c);
  if (id === 'H-002') return retention(a, c);
  if (id === 'DKA') return runDka(a, c, repeat);
  if (id === 'HEAP') return runHeap(a, c, repeat);
  if (id === 'DIAG-EXIT') return diagExit(a, c, repeat);
  if (id === 'V5') return runV5(a, c);
  if (id === 'V9') return runV9(a, c, repeat, v9Ops, { validTarget });
  const failures = [];
  let bug = false;
  const attempt = async (key, fn) => {
    try {
      if (a.active()) await a.exit();
      const observed = await fn();
      bug ||= observed;
    } catch (e) {
      if (!(e instanceof Missing)) throw e;
      failures.push(clean(e));
      c.step(key + '-incomplete', { reason: clean(e) });
    }
  };
  if (id === 'V10') await attempt(id, () => weak(a, c));
  for (let n = 1; n <= repeat; n++) {
    if (id === 'V11') {
      for (const mode of Object.keys(layers)) {
        const key = mode + '-' + n;
        await attempt(key, () => context(a, c, key, mode));
      }
    }
  }
  need(!failures.length, failures.join(' · '));
  return bug;
}
