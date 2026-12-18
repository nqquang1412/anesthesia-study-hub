import { delay, need, Missing, clean } from './common.mjs';
import { find, bounds, measure, parse, classifyTheme, logSummary } from './measure.mjs';
import { retention } from './retention.mjs';

export function screen(host) {
  const { adb, shell, name, info } = host;
  const top = () => {
    const s = shell('dumpsys','activity','activities');
    return need(s.match(/topResumedActivity=[^\n]*?\s([\w.]+\/[\w.$]+)/)?.[1], 'Thiếu topResumedActivity');
  };
  const active = () => top().startsWith(name + '/');
  const png = () => adb(['exec-out','screencap','-p'], true);
  const dump = () => parse(adb(['shell','-tt','uiautomator','dump','/dev/tty']), name);
  const tapXY = ([l,t,r,b]) => shell('input','tap', Math.floor((l+r)/2), Math.floor((t+b)/2));
  const tap = async (rx, nodes = dump(), ms = 650) => {
    const hits = nodes.filter(n => rx.test(n.label) && n.visible);
    tapXY(need(hits.find(n => n.clickable) || hits[0], 'Thiếu nút ' + rx.source).b);
    await delay(ms);
  };
  const start = async () => {
    need(shell('am','start','-W','-a','android.intent.action.MAIN','-c','android.intent.category.LAUNCHER',
      '-p', name).includes('Status: ok'), 'Không mở được app QA');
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
    const nodes = dump();
    if (find(nodes, /^Về tủ sách$/)) await tap(/^Về tủ sách$/, nodes);
    else await tap(/^Thư viện( PDF)?$/, nodes);
    const shelf = dump();
    bounds(shelf, /^Mở sách Giáo trình.*QA synthetic/);
    return shelf;
  };
  const reader = async () => {
    await tap(/^Mở sách Giáo trình/, await library(), 1800);
    const nodes = dump();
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
      const nodes = dump();
      if (find(nodes, /^Tạo highlight$/)) {
        await tap(/^Tạo highlight$/,nodes);
        const editor = dump();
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
    const nodes = dump();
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

async function themeBack(a, c, key, wait) {
  await a.start();
  await a.tap(/^Cài đặt$/);
  await a.tap(/^Chung$/);
  if (classifyTheme(a.png()) === 'ivory') {
    await a.tap(/^Tối$/);
    await delay(15000);
  }
  const nodes = a.dump(), before = a.png();
  const original = classifyTheme(before);
  need(original === 'dark', 'Thiếu nền tối ban đầu');
  const chosen = 'ivory';
  const b = bounds(nodes, /^Sáng$/);
  c.shot(key + '-before', before);
  const pid = need(a.shell('pidof', a.name).match(/^\d+$/)?.[0], 'Thiếu PID QA');
  const since = need(a.shell('date','+%s').match(/^\d+$/)?.[0], 'Thiếu mốc logcat') + '.000';
  const t = performance.now();
  a.tapXY(b);
  await delay(wait);
  const applied = a.png();
  const toBackMs = Math.round(performance.now() - t);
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
  bounds(a.dump(), /^Sáng$/);
  const opened = a.png();
  c.shot(key + '-reopened', opened);
  const appliedTheme = classifyTheme(applied), reopened = classifyTheme(opened);
  const lost = reopened !== chosen;
  c.step(key, { original, chosen, appliedTheme, reopened, lost, toBackMs, backDoneMs, wait, logcat });
  need(logcat.lines > 0, 'Không có logcat theo PID/gói');
  need(appliedTheme === chosen, 'Không xác minh được đổi theme trước Back');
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
  const nodes = a.dump();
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
      bounds(a.dump(), /^(Duyệt nhanh QBank|Phiên nhanh|Thiết lập|Mở phiên|Bắt đầu phiên|Nộp đáp án)/);
      await a.tap(/^Cài đặt$/);
      break;
  }
  const before = a.dump();
  bounds(before, layers[mode]);
  c.shot(key + '-before', a.png());
  const previous = a.top();
  a.back();
  await delay(1500);
  const topResumedActivity = a.top();
  const inApp = topResumedActivity.startsWith(a.name + '/');
  need(inApp || /launcher/i.test(topResumedActivity), 'Activity khác, bỏ ảnh để bảo vệ PII');
  c.shot(key + '-after', a.png());
  const nodes = inApp ? a.dump() : [];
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
      for (const [name, wait] of [['fast', 170], ['control', 15000]]) {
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
