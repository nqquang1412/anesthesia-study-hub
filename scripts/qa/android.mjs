import { randomUUID } from 'node:crypto';
import { delay, need, Missing, clean } from './common.mjs';
import { diagnostic, startActivity } from './android-host.mjs';
import { find, bounds, measure, parse, classifyTheme, settingsTheme, logSummary } from './measure.mjs';
import { retention } from './retention.mjs';

// uiautomator có thể trả 0 dù WebView chưa idle. Chỉ đọc tệp của lần dump đã xác nhận.
export async function dumpUi(adb, name, pause = delay) {
  let last, stderr = '<trống>';
  const capture = line => { stderr = line; };
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt > 1) await pause(1500);
    const file = `/sdcard/ash_ui_${randomUUID()}.xml`;
    let failure;
    try {
      const out = adb(['shell','uiautomator','dump',file], false, 60000, capture);
      need(/\bdumped\b/i.test(out), 'Chưa dump được UI · ' + diagnostic(out));
      const xml = adb(['exec-out','cat',file], true, 60000, capture);
      const nodes = parse(xml.toString('utf8'), name);
      need(nodes.some(n => n.visible && n.label && n.cls !== 'WebView'), 'WebView chưa có nội dung');
      return nodes;
    } catch (e) {
      failure = clean(e);
      if (!(e instanceof Missing) && !/could not get idle state|null root node/i.test(e.message)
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
  const { adb, shell, name, info } = host;
  const top = () => {
    const s = shell('dumpsys','activity','activities');
    return need(s.match(/topResumedActivity=[^\n]*?\s([\w.]+\/[\w.$]+)/)?.[1], 'Thiếu topResumedActivity');
  };
  const active = () => top().startsWith(name + '/');
  const png = () => adb(['exec-out','screencap','-p'], true);
  const dump = () => dumpUi(adb, name);
  const tapXY = ([l,t,r,b]) => shell('input','tap', Math.floor((l+r)/2), Math.floor((t+b)/2));
  const tap = async (rx, nodes, ms = 650) => {
    nodes ??= await dump();
    const hits = nodes.filter(n => rx.test(n.label) && n.visible);
    tapXY(need(hits.find(n => n.clickable) || hits[0], 'Thiếu nút ' + rx.source).b);
    await delay(ms);
  };
  const start = async () => {
    startActivity(shell, name);
    await delay(1700);
    need(active(), 'Sai activity QA');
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
  const draft = async () => {
    for (const y of [.41, .54, .34, .62]) {
      const x = Math.round(info.width * .46), top = Math.round(info.height * y);
      shell('input','swipe',x,top,x,top,800);
      await delay(400);
      const nodes = await dump();
      if (find(nodes, /^Tạo highlight$/)) {
        await tap(/^Tạo highlight$/,nodes);
        const editor = await dump();
        bounds(editor, /^Lưu highlight$/);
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
  return { ...host, top, active, png, dump, tapXY, tap, start, back, exit, library, reader, manage, draft, type };
}

export async function init(a, target) {
  const { info, shell } = a;
  const size = shell('wm','size').match(/(\d+)x(\d+)/g)?.at(-1);
  const [width, height] = need(size, 'Thiếu wm size').split('x').map(Number);
  Object.assign(info, { width, height, dpi: Number(shell('wm','density').match(/\d+/g)?.at(-1)),
    fontScale: Number(shell('settings','get','system','font_scale')) });
  if (target === 'avd') need(size === '1080x2400' && info.dpi === 440 && info.fontScale === 1, 'Sai phoneL');
  need(!a.active(), 'Ứng dụng đã mở từ trước');
  await a.start();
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

export function captureTheme(a, start, now = () => performance.now()) {
  // Chừa thời gian cho screencap cuối. Vẫn kiểm ngưỡng thực sau khi chụp.
  const samples = [];
  let frame, signal;
  do {
    frame = a.png();
    signal = settingsTheme(frame);
    samples.push({ ...signal, ms: Math.ceil(now() - start) });
  } while (signal.theme !== 'ivory' && samples.at(-1).ms < 720 && samples.length < 3);
  return { frame, samples, appliedTheme: signal.theme };
}

async function themeBack(a, c, key, wait) {
  await a.start();
  await a.tap(/^Cài đặt$/);
  await a.tap(/^Chung$/);
  if (classifyTheme(a.png()) === 'ivory') {
    await a.tap(/^Tối$/);
    await delay(15000);
  }
  const nodes = await a.dump(), before = a.png();
  const original = settingsTheme(before).theme;
  need(original === 'dark', 'Thiếu nền tối ban đầu');
  const chosen = 'ivory';
  const b = bounds(nodes, /^Sáng$/);
  c.shot(key + '-before', before);
  const pid = need(a.shell('pidof', a.name).match(/^\d+$/)?.[0], 'Thiếu PID QA');
  const since = need(a.shell('date','+%s').match(/^\d+$/)?.[0], 'Thiếu mốc logcat') + '.000';
  const t = performance.now();
  a.tapXY(b);
  await delay(wait);
  const { frame: applied, samples, appliedTheme } = captureTheme(a, t);
  const toBackMs = Math.ceil(performance.now() - t);
  a.back();
  const backDoneMs = Math.round(performance.now() - t);
  c.shot(key + '-applied', applied);
  await delay(800);
  await a.exit();
  const filter = ['logcat','-d','-v','epoch','-T',since];
  const logs = a.adb([...filter,'--pid=' + pid]);
  const system = a.adb([...filter,'-e',a.name,'ActivityManager:I','*:S']);
  const logcat = logSummary(logs + '\n' + system, a.name, pid);
  await a.start();
  await a.tap(/^Cài đặt$/);
  await a.tap(/^Chung$/);
  bounds(await a.dump(), /^Sáng$/);
  const opened = a.png();
  c.shot(key + '-reopened', opened);
  const reopened = settingsTheme(opened).theme;
  const lost = appliedTheme === chosen && reopened ? reopened !== chosen : null;
  c.step(key, { original, chosen, appliedTheme, samples, reopened, lost, toBackMs, backDoneMs, wait, logcat });
  need(logcat.lines > 0, 'Không có logcat theo PID/gói');
  need(appliedTheme === chosen, 'Không xác minh được đổi theme trước Back');
  need(reopened, 'Không xác minh được nền Cài đặt khi mở lại');
  need(wait >= 15000 || toBackMs <= 1000, 'Back nhanh quá 1 s');
  if (reopened === 'ivory') {
    await a.tap(/^Tối$/);
    await delay(15000);
  }
  return lost || !!(logcat.fatal || logcat.FORTIFY || logcat.ANR);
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
  const inApp = topResumedActivity.startsWith(a.name + '/');
  need(inApp || /launcher/i.test(topResumedActivity), 'Activity khác, bỏ ảnh để bảo vệ PII');
  c.shot(key + '-after', a.png());
  const nodes = inApp ? await a.dump() : [];
  const remaining = Object.keys(layers).filter(k => find(nodes, layers[k]));
  const draft = mode === 'draft' ? { before: 'highlight chưa lưu',
    after: remaining.includes('draft') ? 'còn mở' : 'không còn hiển thị' } : null;
  c.step(key, { previous, topResumedActivity, remaining, draft, inApp });
  if (inApp) await a.exit();
  return !inApp || remaining.includes(mode);
}

export async function android(a, c, repeat) {
  const { id } = c.result;
  c.step('Đúng đích, version và sách QA synthetic');
  if (id === 'H-002') return retention(a, c);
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
    if (id === 'V9') {
      for (const [name, wait] of [['fast', 300], ['control', 15000]]) {
        const key = name + '-' + n;
        await attempt(key, () => themeBack(a, c, key, wait));
      }
    }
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
