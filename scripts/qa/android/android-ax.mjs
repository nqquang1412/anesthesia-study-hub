import { createHash, randomUUID } from 'node:crypto';
import { PNG } from 'pngjs';
import { SaxesParser } from 'saxes';
import { clean, delay, need } from '../shared/common.mjs';
import { assertAvd, qaPkg, pkg } from './android-host.mjs';
import { appPid, redactLog } from './android-exit.mjs';
import { screen } from './android.mjs';
import { ForegroundError } from './android-foreground.mjs';
import { recreateForHeap } from './android-dka.mjs';
import { holdTree } from './ax-hold.mjs';

const nav = /^(Thư viện( PDF)?|Hôm nay|Tổng quan|Cài đặt)$/;
const library = /^Thư viện( PDF)?$/;

// Đếm trên XML gốc trước khi measure.parse lọc. Chỉ lưu cấu trúc và nhãn điều hướng.
// Vùng thân là container của Tổng quan trên phoneL, không dùng cho bố cục khác.
export function inspectAx(xml) {
  const m = { nodes: 0, app: 0, webViews: 0, descendants: 0, nav: 0, qaBooks: 0 };
  let win, depth = 0, web, body;
  const parser = new SaxesParser();
  parser.on('opentag', ({ name, attributes: a }) => {
    m.root ??= name;
    if (name === 'window') win = a;
    if (name !== 'node') return;
    depth++;
    m.nodes++;
    if (a.package !== qaPkg) return;
    m.app++;
    if (win?.type === 'TYPE_APPLICATION' && win.active === 'true' && win.focused === 'true') {
      m.focusedWindow = win.id;
    }
    if (web) m.descendants++;
    if (a.class?.endsWith('.WebView')) { m.webViews++; web ??= depth; }
    if (body) m.bodyChildren++;
    if (web && a.bounds === '[0,242][1080,2178]' && !body) {
      body = depth;
      m.bodyChildren = 0;
      m.bodyButtons = [];
    }
    if (body && a.class?.endsWith('.Button')) {
      const [x, y, right, bottom] = a.bounds?.match(/-?\d+/g)?.map(Number) ?? [];
      if (0 <= x && x < right && right <= 1080 && 242 <= y && y < bottom && bottom <= 2178) {
        m.bodyButtons.push([x, y, right, bottom]);
      }
    }
    const label = (a.text || a['content-desc'] || '').trim();
    if (a.class?.endsWith('.Button') && nav.test(label)) m.nav++;
    if (/^Mở sách (?:Tr\. [\d.]+ )?Giáo trình.*QA synthetic/.test(label)) m.qaBooks++;
  });
  parser.on('closetag', ({ name }) => {
    if (name === 'window') win = undefined;
    if (name !== 'node') return;
    if (body === depth) body = undefined;
    if (web === depth) web = undefined;
    depth--;
  });
  try { parser.write(xml).close(); }
  catch { m.invalid = true; }
  return m;
}

function tree(c, key, xml) {
  const m = inspectAx(xml);
  if (!m.invalid) {
    const safe = xml.replace(/ ([\w:-]+)=(["'])(.*?)\2/gs, (attr, name, quote, value) => {
      if (!value || /^(?:class|package|bounds|id|type|index|active|focused|clickable|enabled|rotation|accessibility-focused)$/.test(name)) return attr;
      return /^(?:text|content-desc)$/.test(name) && nav.test(value) ? attr : ' ' + name + '="[ẩn]"';
    });
    m.xml = c.log(key + '-xml', redactLog(safe));
  }
  return m;
}

// Không thêm kết nối UiAutomation cho các lần đo bình thường, kể cả retry trong dumpUi.
export function traceAx(adb, c) {
  const dumps = c.result.dumps = [];
  let file;
  return (args, ...rest) => {
    if (args[0] === 'shell' && args[1] === 'uiautomator' && args[2] === 'dump') {
      file = args.at(-1);
      const item = { key: 'dump-' + (dumps.length + 1), at: Date.now() };
      dumps.push(item);
      try {
        const out = adb(args, ...rest);
        item.confirmed = /\bdumped\s+to\b/i.test(out);
        return out;
      } catch (e) {
        item.exit = e.adbCode ?? e.status;
        throw e;
      } finally { item.ms = Date.now() - item.at; }
    }
    const out = adb(args, ...rest);
    if (file && args[0] === 'exec-out' && args[1] === 'cat' && args[2] === file) {
      const item = dumps.at(-1);
      Object.assign(item, tree(c, item.key, out.toString('utf8')));
      file = undefined;
    }
    return out;
  };
}

function windows(a, c, key) {
  const file = '/sdcard/ash_ax_' + randomUUID() + '.xml';
  try {
    try {
      const out = a.adb(['shell','uiautomator','dump','--windows',file], false, 20000);
      need(/\bdumped\s+to\b/i.test(out), 'Không có XML --windows');
    } catch (e) {
      if (e.status !== 137 || e.adbCode || !e.dumped) throw e;
    }
    const m = tree(c, key, a.adb(['exec-out','cat',file], true).toString('utf8'));
    need(m.root === 'displays' && !m.invalid, 'Sai XML --windows');
    return m;
  } finally { a.shell('rm','-f',file); }
}

function pixels(frame) {
  const { width, height, data } = PNG.sync.read(frame);
  need(width === 1080 && height === 2400, 'Sai kích thước phoneL');
  return data;
}

const stride = 1080 * 4;
const content = frame => pixels(frame).subarray(100 * stride, 2300 * stride);

export function contentHash(frame) {
  return createHash('sha256').update(content(frame)).digest('hex');
}

// Chỉ đánh dấu nút mất khỏi XML khi chính vùng ảnh của nó còn nguyên.
// Bỏ qua dịch chuyển nhỏ của bounds nếu vẫn có nút phủ tâm cũ.
export function missingButtons(before, current, frame) {
  const missing = before.buttons.filter(([x, y, r, b]) => {
    const cx = (x + r) / 2, cy = (y + b) / 2;
    return !current.some(([l, t, right, bottom]) => l <= cx && cx < right && t <= cy && cy < bottom);
  });
  if (!missing.length) return [];
  const a = pixels(before.frame), z = pixels(frame);
  return missing.filter(([x, y, right, bottom]) => {
    for (let row = y; row < bottom; row++) {
      const start = row * stride + x * 4, end = row * stride + right * 4;
      if (!a.subarray(start, end).equals(z.subarray(start, end))) return false;
    }
    return true;
  });
}

export function shelfPixelDiff(reference, after) {
  const a = content(reference), b = content(after);
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a.readUInt32LE(i) !== b.readUInt32LE(i)) count++;
  }
  return count;
}

function foreground(a, pid) {
  need(a.ownsPort() && appPid(a) === pid, 'Đổi AVD hoặc PID');
  const top = a.shell('dumpsys','activity','activities').split(/\r?\n/).find(l => l.includes('topResumedActivity='));
  need(top?.includes(qaPkg + '/' + pkg + '.MainActivity'), 'Sai Activity foreground');
  return need(top.match(/ActivityRecord\{([0-9a-f]+)\s/i)?.[1], 'Thiếu token Activity');
}

function attempt(fn) {
  try { return fn(); } catch (e) {
    if (e instanceof ForegroundError) throw e;
    return { error: clean(e) };
  }
}

// Không cho phép kết quả phục hồi sau thăm dò ghi đè lỗi của lần đo gốc.
export async function challenge(a, c, ref, pid, frame, hold = holdTree, pause = delay) {
  const p = c.result.challenge = { pid, hash: contentHash(frame) };
  p.activity = foreground(a, pid);
  p.windows = attempt(() => windows(a, c, 'lost-windows'));
  p.held = attempt(() => hold(a));
  const current = a.png();
  p.preTap = c.shot('pre-tap', current);
  need(ref.button && ref.home === p.hash && contentHash(current) === p.hash,
    'Chưa khớp ảnh Tổng quan với tọa độ đã đo');
  need(p.windows.focusedWindow && foreground(a, pid) === p.activity, 'Không xác nhận được focus và Activity QA');
  a.tapXY(ref.button);
  await pause(1700);
  need(foreground(a, pid) === p.activity, 'Đổi Activity sau khi chạm');
  const after = a.png();
  p.after = c.shot('after-tap', after);
  p.afterHash = contentHash(after);
  p.changed = p.hash !== p.afterHash;
  p.matchesShelf = ref.shelf ? p.afterHash === ref.shelf : null;
  p.afterWindows = attempt(() => windows(a, c, 'after-windows'));
  p.afterHeld = attempt(() => hold(a));
  p.sameActivity = foreground(a, pid) === p.activity;
  if (ref.shelfFrame) p.shelfDifferentPixels = shelfPixelDiff(ref.shelfFrame, after);
}

export async function runAx(host, c, repeat, started) {
  need(!host.usb && host.name === qaPkg && host.ownsPort?.(), 'AX chỉ dùng AVD w4qa do harness mở');
  assertAvd(host.adb);
  const r = c.result;
  const a = screen(host);
  const ref = r.reference = {};
  r.partial = [];
  r.provider = clean(host.shell('dumpsys','webviewupdate').split(/\r?\n/).find(l => /Current WebView package/.test(l)) || 'unknown');
  // Cùng khoảng đợi ban đầu. Chỉ AXPRIME mở thêm một phiên --windows trước Back chuẩn bị.
  const initial = Date.now();
  if (r.id === 'AXPRIME') {
    r.baseline = windows(a, c, 'baseline');
    need(r.baseline.focusedWindow && r.baseline.nav, 'Thiếu cửa sổ QA ở baseline');
  }
  await delay(Math.max(0, 2500 - (Date.now() - initial)));
  r.initialMs = Date.now() - initial;
  const observed = screen({ ...host, adb: traceAx(host.adb, c) });
  const openShelf = observed.library;
  let before, shelfFrame;
  observed.library = async () => {
    const nodes = await openShelf();
    if (!ref.shelf) {
      const frame = a.png();
      shelfFrame = frame;
      ref.shelf = contentHash(frame);
      ref.image = c.shot('reference-shelf', frame);
    }
    return nodes;
  };
  observed.observeWebView = async ({ key, phase, frame, nodes, trial }) => {
    const sample = trial[phase];
    const last = r.dumps.at(-1);
    sample.dump = last?.key;
    if (phase === 'before') before = { buttons: last?.bodyButtons ?? [], frame };
    const missing = phase === 'reopened' && sample.control && before && !last?.invalid
      ? missingButtons(before, last?.bodyButtons ?? [], frame) : [];
    if (last?.bodyChildren === 0 || missing.length) {
      r.partial.push({ key, phase, dump: last.key, missingButtons: missing });
      // Có thể vẫn bấm được thanh điều hướng. Giữ nguyên IPC của cycle sau phép đo này.
      if (sample.control && !r.partialProbe) {
        const pid = trial.previousPid;
        const activity = foreground(a, pid);
        r.partialProbe = { key, phase, activity, hash: contentHash(frame),
          windows: attempt(() => windows(a, c, 'partial-windows')), held: attempt(() => holdTree(a)) };
        need(foreground(a, pid) === activity, 'Đổi Activity khi kiểm tra vùng thân');
      }
    }
    if (sample.control && phase === 'before' && !ref.button) {
      const button = nodes.find(n => n.visible && n.clickable && n.cls === 'Button' &&
        library.test(n.label) && n.b[1] > 2178 && n.b[3] <= 2400);
      if (button) {
        ref.button = button.b;
        ref.home = contentHash(frame);
        ref.homeImage = c.shot('reference-home', frame);
      }
    }
    if (!sample.control && sample.rendered) {
      r.loss = { key, phase, dump: sample.dump, treeError: sample.treeError };
      try { await challenge(a, c, { ...ref, shelfFrame }, trial.previousPid, frame); }
      catch (e) {
        if (e instanceof ForegroundError) throw e;
        r.probeError = clean(e);
      }
    }
  };
  let first = 0;
  await recreateForHeap(observed, { ...c, step(name, t) {
    c.step(name, { ...t, dumps: r.dumps.slice(first).map(d => d.key) });
    first = r.dumps.length;
    need(Date.now() - started < 16 * 60000, 'Hết ngân sách đo AX');
  } }, repeat);
  need(!r.partial.length, 'Vùng thân Tổng quan rỗng hoặc thiếu nút trong XML, xem partial');
  return false;
}
