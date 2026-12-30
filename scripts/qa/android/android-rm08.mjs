import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomInt } from 'node:crypto';
import { PNG } from 'pngjs';
import { checkRun, clean, delay, Missing, need, plain, sha256, themes } from '../shared/common.mjs';
import { qaPkg } from './android-host.mjs';
import { verifyQaAvd } from './android-adbd.mjs';
import { goHome } from './android-home.mjs';
import { closeIme } from './android-ime.mjs';
import { imeFrame } from '../shared/ime-measure.mjs';
import { ivoryHint } from './android-v9.mjs';
import { installHelper } from './ax-hold.mjs';
import { parse } from '../shared/measure.mjs';
import { activeQuestion } from './android-v5.mjs';

const now = () => new Date().toISOString();
const norm = s => (s ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
const hashText = s => createHash('sha256').update(norm(s)).digest('hex').slice(0, 32);
export function examChoiceText(n) {
  if (!n.visible || !n.clickable) return;
  const text = norm(n.label);
  if (n.parent === 'Các lựa chọn trả lời') return text.match(/^(?:[A-D] |Phương án [A-D]: )(.+)$/)?.[1];
  const legacy = text.match(/^[A-D] (.+)$/);
  if (legacy) return legacy[1];
}
const rows = [
  ['Đường thở', '0/1 câu đúng (0,0%)'],
  ['Hồi sức cấp cứu', '1/2 câu đúng (50,0%)'],
  ['Dược lý gây mê', '1/1 câu đúng (100,0%)'],
];
const expected = 'Yếu nhất: ' + rows[0].join(' · ');
// SHA-256 rút gọn của stem và lựa chọn theo planFromFixture của RM08-CHECK.
// Không phụ thuộc thứ tự câu, chữ cái của phương án, hoặc mã câu bị ẩn trên phoneL.
const plan = [
  ['QA-Q002', 'a0a4c5d376a59ffbfba77c57e9fc9e2f', 'a4bfff3ba755a781e131982f7ce243f1', 'sai'],
  ['QA-Q010', 'a5c7f4ae73fc87c052ae9a84bec3d5c4', 'cd11bf0d7cb9eae2d2d41529e2204d25', 'đúng'],
  ['QA-Q018', 'f971107b0949131b1c655396e3862ebc', '3930a536f71dde769dac1d783e8e3945', 'đúng'],
  ['QA-Q021', 'e4525bebc062fb35be182ea5aad76d4f', null, 'trống'],
].map(([id, stem, choice, outcome]) => ({ id, stem, choice, outcome }));

const named = (n, rx) => [n.label, n.desc, n.hint].some(s => s && rx.test(norm(s)));
const has = (nodes, rx) => nodes.some(n => n.visible && rx.test(norm(n.label)));
const button = (nodes, rx) => nodes.find(n => n.visible && n.clickable && rx.test(norm(n.label)));
const pause = (a, ms) => (a.pause ?? delay)(ms);
const press = async (a, n, wait = 600) => {
  need(n?.visible, 'Nút nằm ngoài màn hình');
  a.tapXY(n.b);
  await pause(a, wait);
};
async function swipe(a, up = false, span = .37, xFraction = .55) {
  const { width, height } = a.info;
  const x = Math.round(width * xFraction);
  const dy = (up ? -1 : 1) * span / 2;
  a.shell('input', 'swipe', x, Math.round(height * (.54 + dy)), x, Math.round(height * (.54 - dy)), 510);
  await pause(a,560);
}

// Chỉ lấy cạnh thanh hệ thống nằm sát mép của màn dọc đã xác minh.
export function systemInsets(windows, { width, height, dpi }) {
  let top = Math.ceil(32 * dpi / 160), bottom = Math.ceil(20 * dpi / 160);
  for (const line of windows.split(/\r?\n/)) {
    const type = line.match(/\b(?:mType|type)=(statusBars|navigationBars)\b/i)?.[1];
    if (!type || /\b(?:mVisible|visible)=false\b/i.test(line)) continue;
    const rect = line.match(/\b(?:mFrame|frame)=\[(\d+),\s*(\d+)\]\[(\d+),\s*(\d+)\]/i);
    if (!rect) continue;
    const [l,t,r,b] = rect.slice(1).map(Number);
    if (l !== 0 || r !== width || b <= t || b - t > height / 4) continue;
    if (/status/i.test(type) && t === 0) top = Math.max(top, b);
    if (/navigation/i.test(type) && b === height) bottom = Math.max(bottom, height - t);
  }
  return { top, bottom };
}

export function touchArea(a, nodes) {
  const { width, height, dpi } = a.info;
  const px = dp => Math.ceil(dp * dpi / 160);
  const inset = a.insets ?? systemInsets('', a.info);
  const chrome = name => nodes.filter(n => n.visible && [n.parent, n.label, n.desc].includes(name));
  const bars = chrome('Thanh tiêu đề di động').filter(n => n.b[3] <= height * .3);
  const docks = chrome('Điều hướng di động').filter(n => n.b[1] >= height * .7);
  // Chỉ bỏ khoảng dự phòng trên màn Kết quả toàn trang, nơi không có topbar và dock.
  const results = has(nodes,/^Kết quả Thi thử$/) && nodes.some(n => n.label === 'Về Thiết lập');
  const top = Math.max(inset.top, ...(bars.length || results ? bars.map(n => n.b[3]) : [inset.top + px(56)])) + px(4);
  const bottom = Math.min(height - inset.bottom, ...(docks.length || results ? docks.map(n => n.b[1]) :
    [height - inset.bottom - px(72)])) - px(4);
  const inside = n => n?.visible && n.b[0] >= 0 && n.b[2] <= width &&
    Math.floor(yCenter(n)) >= top && Math.floor(yCenter(n)) < bottom;
  return { top, bottom, inside };
}

// AxDump có thể giữ node ngoài viewport với [0,0][0,0]. Dùng thứ tự AX
// để tìm lại phần tử đã cuộn qua, không lấy dock làm mốc nội dung.
export async function reveal(a, label, select, { up = false, limit = 16, start, x = .55 } = {}) {
  let previous;
  for (let i = 0; i <= limit; i++) {
    const nodes = i === 0 && start ? start : await a.dump();
    const n = select(nodes);
    const { top, bottom, inside } = touchArea(a, nodes);
    if (inside(n)) return { n, nodes, scrolls: i };
    if (i === limit) {
      const error = new Missing('Không đưa được vào vùng chạm · ' + label + ' · ' + limit + ' lần cuộn');
      error.touch = { top, bottom, scrolls: i, bounds: n?.b ?? null };
      throw error;
    }
    const content = nodes.filter(t => inside(t) && t.label && t.cls !== 'WebView' &&
      t.b[3] - t.b[1] < (bottom - top) / 2);
    const signature = content.map(t => t.label + t.b.join()).join('|');
    if (n?.visible) up = yCenter(n) < top;
    else if (n && content.length) up = nodes.indexOf(n) < nodes.indexOf(content[0]);
    else if (signature === previous) up = !up;
    previous = signature;
    const cx = Math.round(a.info.width * x);
    const mid = (top + bottom) / 2;
    const span = (bottom - top) * (n?.visible ? .14 : .235) * (up ? -1 : 1);
    a.shell('input', 'swipe', cx, Math.round(mid + span), cx, Math.round(mid - span), 510);
    await pause(a, 560);
  }
}
async function tapInPage(a, rx, opts) {
  const { n } = await reveal(a, rx.source, ns => button(ns, rx), opts);
  await press(a, n);
}
async function waitNodes(a, predicate, reason, tries = 4) {
  for (let i = 0; i < tries; i++) {
    if (i) await pause(a,450);
    const nodes = await a.dump();
    if (predicate(nodes)) return nodes;
  }
  throw new Missing(reason);
}

const hints = {
  ivory: ivoryHint,
  hybrid: 'Đề bài, lời giải và nội dung đọc dùng giấy ngà. Các bảng điều khiển vẫn tối.',
  obsidian: 'Nền giấy ngà đã tắt để giảm chói khi trực đêm.',
};
const surfaceLabel = mode => mode === 'hybrid' ? /^Giấy ngà$/ : /^Thuần tối$/;
function readMode(nodes) {
  const matches = themes.filter(k => nodes.some(n => n.visible && norm(n.label) === hints[k]));
  return matches.length === 1 ? matches[0] : null;
}
async function openGeneral(a, c) {
  let ns = await a.dump();
  if (has(ns, /^Kết quả Thi thử$|^Theo chuyên đề$|^Đúng \/ tổng$|^Danh sách câu$|^Yếu nhất:?|^Tạo thẻ và ôn cấp tốc|^Xem lại bài thi$|^Cả bài · Lượt thi này$/)) {
    await tapInPage(a, /^Về Thiết lập$/, { up: true, start: ns, limit: 8 });
    ns = await a.dump();
  }
  if (!button(ns, /^Chung$/)) {
    const home = await goHome(a, c, a.pause, closeIme);
    if (!button(home, /^Cài đặt$/)) await a.tap(/^Thêm$/, home);
    await a.tap(/^Cài đặt$/);
  }
  await a.tap(/^Chung$/);
  const { nodes } = await reveal(a, 'Nền khi dùng giao diện tối', list =>
    readMode(list) && button(list, /^Thuần tối$/), { limit: 4 });
  return nodes;
}
async function setMode(a, mode, surface = mode) {
  need(themes.includes(mode), 'Theme ngoài phạm vi');
  if (mode === 'ivory' && surface === 'ivory') {
    await a.tap(/^Sáng$/);
  } else {
    need(['hybrid','obsidian'].includes(surface), 'Chưa biết tùy chọn nền tối');
    await a.tap(/^Tối$/);
    await pause(a,350);
    await a.tap(surfaceLabel(surface));
    await waitNodes(a, ns => readMode(ns) === surface, 'Chưa xác nhận nền tối đã chọn');
    if (mode === 'ivory') await a.tap(/^Sáng$/);
  }
  await pause(a,750);
  await waitNodes(a, ns => readMode(ns) === mode, 'Chưa xác minh giao diện ' + mode);
}
async function rememberMode(a, ns, restore) {
  const mode = restore.original = need(readMode(ns), 'Không nhận diện được theme ban đầu');
  if (mode !== 'ivory') { restore.surface = mode; return; }
  // Sáng vẫn giữ lựa chọn nền tối. Nếu WebView không phát checked, đọc dòng mô tả khi bật tối.
  const checked = ['hybrid','obsidian'].filter(k => button(ns, surfaceLabel(k))?.checked);
  if (checked.length === 1) { restore.surface = checked[0]; return; }
  try {
    await a.tap(/^Tối$/, ns);
    const dark = await waitNodes(a, list => ['hybrid','obsidian'].includes(readMode(list)), 'Thiếu nền tối gốc');
    restore.surface = readMode(dark);
  } catch (e) {
    await a.failure(e);
    throw e;
  } finally {
    await setMode(a, 'ivory');
  }
}

async function study(a, c) {
  const ns = await goHome(a, c, a.pause, closeIme);
  await a.tap(/^(?:Học|Bàn học)(?:$|\s+\d+\+?(?:,\s*\d+)?\s+đến hạn(?:,\s*Bàn học)?$)/, ns);
  await waitNodes(a, list => has(list, /^Thiết lập phiên học$|^Phiên nhanh 5–10 phút$|^Bộ lọc$/),
    'Chưa mở Thiết lập phiên học');
}

// StudySetupPanel đặt radio Gia sư → Thi thử trước nút Xem tóm tắt.
// Trên WebView nhãn có thể ở content-desc, TextView con hoặc nhóm bao ngoài.
export function examMode(ns) {
  const radio = n => n.cls === 'RadioButton';
  const inGroup = n => norm(n.parent) === 'Chế độ làm bài';
  const labels = ns.filter(n => named(n, /^Thi thử$/));
  const unique = list => {
    const visible = list.filter(n => n.visible);
    return visible.length === 1 ? visible[0] : list.length === 1 ? list[0] : null;
  };
  const direct = unique(labels.filter(radio));
  if (direct?.visible) return direct;
  const radios = ns.filter(radio);
  const pair = radios.filter(inGroup);
  // Từ #282 màn này có thêm các nhóm radio khác, nên tìm đúng một cặp Gia sư rồi exam liền nhau.
  const exams = radios.filter((n, i) => i && named(radios[i - 1], /^(Gia sư|tutor)$/i) && named(n, /^exam$/i));
  if (exams.length === 1 && exams[0].visible) return exams[0];
  const second = pair.length === 2 && !named(pair[1], /^Gia sư$/) &&
    (named(pair[0], /^Gia sư$/) || pair.every(n => !n.label && !n.desc)) ? pair[1] : null;
  if (second?.visible) return second;
  const tutor = ns.find(n => n.visible && named(n, /^Gia sư$/));
  const caption = unique(labels.filter(n => n.visible && (inGroup(n) ||
    (tutor && touches(n, tutor, 0) && n.b[0] >= tutor.b[2]))));
  return caption ?? direct ?? second ?? unique(labels.filter(n => n.clickable));
}

const durationHeading = /^Thời lượng bài thi \(phút\)$/;
const titleName = /^Tên phiên học \(tùy chọn\)$/;
const minuteName = /Số phút thi thử/i;
const presets = [15, 30, 45, 60, 90, 120];
const numericText = s => norm(s).normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/gu, '');

// Chỉ một số nguyên, kể cả khi WebView ghép tên ô, đơn vị và phần thập phân ,0.
export function readMinutes(n) {
  for (const [source, raw] of [['text', n?.value], ['content-desc', n?.desc], ['hint', n?.hint], ['label', n?.label]]) {
    const s = numericText(raw).replace(minuteName, '').trim().toLocaleLowerCase('vi')
      .replace(/mười lăm/u, '15').replace(/ba mươi/u, '30').replace(/một/u, '1');
    const match = s.match(/^[,:·\s]*(\d{1,3})(?:[,.]0+)?(?:\s*phút)?[,:·\s]*$/iu);
    if (match) return { value: Number(match[1]), source };
  }
  return { value: null, source: null };
}

export function minuteField(ns) {
  const fields = ns.filter(n => n.cls === 'EditText' && !named(n, /Số câu|Tên phiên học/i));
  const exact = fields.filter(n => named(n, minuteName) || minuteName.test(n.parent));
  if (exact.length) return exact.length === 1 ? exact[0] : null;
  // Ô số câu nằm trước Độ khó. Ô phút đứng ngay sau preset 120, trước tên phiên.
  const end = ns.findLastIndex(n => n.clickable && named(n, /^120$/));
  if (end < 0 || !ns.slice(0, end).some(n => named(n, durationHeading) || n.clickable && named(n, /^90$/))) return null;
  const next = ns.slice(end + 1).find(n => n.cls === 'EditText' || n.clickable || n.label);
  return fields.includes(next) ? next : null;
}

function minutePreset(ns, value) {
  const heading = ns.findIndex(n => named(n, durationHeading));
  const candidates = ns.filter((n, i) => i > heading && n.clickable && n.cls !== 'EditText' &&
    numericText(n.label) === String(value));
  const grouped = heading >= 0 || ns.some(n => n.clickable && named(n, /^120$/)) ||
    ns.some(n => named(n, minuteName));
  return grouped && candidates.length === 1 ? candidates[0] : null;
}

async function fallbackMinutes(a, info, error, closeKeyboard = false) {
  info.fallback = true;
  info.reason = clean(error);
  await a.failure(error, { fallback: true });
  if (closeKeyboard) await closeIme(a, ms => pause(a, ms));
  // 15 là preset nhỏ nhất và mặc định trong mã. Nếu WebView ẩn cả dãy
  // preset, chỉ giữ thời lượng khi tóm tắt sau đó xác nhận 1, 15 hoặc 30.
  const pick = ns => {
    const choices = [minutePreset(ns, 15), minutePreset(ns, 30)];
    return choices.find(touchArea(a, ns).inside) ?? choices.find(n => n?.visible) ??
      ns.find(n => n.visible && (named(n, titleName) || named(n, /^Lưu kết quả\s*·\s*(?:1|15|30) phút$/))) ??
      choices.find(Boolean);
  };
  const { n } = await reveal(a, 'Mức phút dự phòng', pick, { limit: 6, up: true });
  if (n.clickable && /^(15|30)$/.test(numericText(n.label))) {
    info.preset = Number(numericText(n.label));
    await press(a, n);
  } else {
    info.kept = true;
  }
}

async function minutes(a, report) {
  const info = report.minutes = { requested: 1, confirmed: null, fallback: false, attempts: 0 };
  const controls = ns => {
    const field = minuteField(ns);
    // Khi cả dãy preset và tên phiên cùng hiện, ô rỗng bounds ở giữa
    // không phải đích nằm dưới trang. Tránh cuộn qua luôn các preset.
    if (!field?.visible && ns.some(n => n.visible && named(n, titleName))) {
      const preset = [minutePreset(ns,15), minutePreset(ns,30)].find(touchArea(a,ns).inside);
      if (preset) return preset;
    }
    return field ?? minutePreset(ns, 15) ?? minutePreset(ns, 30);
  };
  let view;
  try { view = await reveal(a, 'Số phút thi thử', controls); }
  catch (e) {
    if (!(e instanceof Missing) || !e.touch) throw e;
    return fallbackMinutes(a, info, e);
  }
  const field = minuteField(view.nodes);
  info.initial = readMinutes(field);
  if (info.initial.value === 1) return;
  if (!field?.visible || field !== view.n) {
    return fallbackMinutes(a, info, new Missing('Không nhận diện duy nhất ô phút'));
  }
  await press(a, field, 850);
  const focused = await a.dump();
  const edits = focused.filter(n => n.cls === 'EditText' && n.focused);
  const current = minuteField(focused);
  const read = info.focused = readMinutes(current);
  const ime = imeFrame(a.shell('dumpsys', 'input_method'), a.shell('dumpsys', 'window'), a.info);
  const unique = edits.length === 1 && current === edits[0] && current.visible;
  const stable = read.value != null && (info.initial.value == null || read.value === info.initial.value);
  if (!unique || !stable || !ime.open || !ime.imeTopPx || !touchArea(a, focused).inside(current) ||
      current.b[3] > ime.imeTopPx) {
    const reason = !unique ? 'Không xác minh được focus ô phút' : !stable ?
      'Không đọc được số phút ổn định từ text, content-desc hoặc hint' : 'Chưa xác minh ô phút nằm trên IME';
    return fallbackMinutes(a, info, new Missing(reason), true);
  }
  // Sau khi IME mở phải đo lại vị trí. Không dùng phím xóa ngoài allowlist.
  const [l,t,r,b] = current.b;
  const x = Math.floor(l + Math.min((r-l)/2, 20 * a.info.dpi / 160));
  const y = Math.floor((t + b) / 2);
  a.shell('input','swipe',x,y,x,y,850);
  await pause(a, 250);
  a.shell('input','text','1');
  info.attempts++;
  await pause(a, 450);
  await closeIme(a, ms => pause(a, ms));
  info.afterEdit = readMinutes(minuteField(await a.dump()));
  if (info.afterEdit.value === 1) return;
  return fallbackMinutes(a, info, new Missing('Không xác nhận được 1 phút sau khi nhập'));
}

export function confirmLaunch(ns, info) {
  const visible = ns.filter(n => n.visible).map(n => numericText(n.label)).join(' ');
  // Không bao giờ chấp nhận giá trị nối chuỗi như 151 do nhấn giữ không chọn hết.
  const durations = [...visible.matchAll(/Lưu kết quả\s*·\s*(\d{1,3})\s*phút\b/gu)].map(m => Number(m[1]));
  const actual = durations[0];
  info.summary = actual ?? null;
  need(durations.length > 0 && durations.every(m => m === actual) &&
    (info.preset ? actual === info.preset : actual === 1 || info.kept && [15, 30].includes(actual)),
    'Thời lượng trong tóm tắt không khớp mức đã chọn');
  need(/Khớp 4 câu\b/u.test(visible) && /Dự kiến 4 câu\b/u.test(visible),
    'Cần đúng 4 câu khớp và dự kiến trước khi bắt đầu');
  info.confirmed = actual;
}

export async function configure(a, report) {
  const title = report.title;
  report.stage = 'Chọn chế độ Thi thử';
  const mode = await reveal(a, 'Thi thử', examMode);
  report.mode = { bounds: mode.n.b, scrolls: mode.scrolls, role: safeClass(mode.n.cls) };
  if (!mode.n.checked) await press(a, mode.n);
  report.stage = 'Bộ lọc · Độ khó 1';
  await tapInPage(a, /^Bộ lọc$/, { up: true });
  const level = await reveal(a, 'Độ khó 1', ns => ns.find(n => n.visible && n.clickable &&
    n.label === '1' && (n.parent === 'Độ khó' || (has(ns, /^Độ khó$/) && has(ns, /^2$/)))));
  await press(a, level.n);
  report.stage = 'Số phút thi thử';
  await minutes(a, report);
  report.stage = 'Tên phiên học';
  const titleField = ns => {
    const fields = ns.filter(n => n.visible && n.cls === 'EditText' &&
      (!n.value || titleName.test(n.value)) && !named(n, /Số phút|Số câu/));
    const index = ns.findIndex(n => named(n, titleName));
    return fields.find(n => named(n, titleName)) ??
      (index >= 0 ? fields.find(n => ns.indexOf(n) > index) : null);
  };
  const adv = await reveal(a, 'Tùy chọn nâng cao', ns =>
    titleField(ns) ?? ns.find(n => n.visible && n.clickable && /^Tùy chọn nâng cao\b/u.test(n.label)));
  if (!titleField(adv.nodes)) await press(a, adv.n);
  const field = await reveal(a, 'Tên phiên học', titleField);
  await press(a, field.n);
  const focused = await a.dump();
  const fields = focused.filter(n => n.cls === 'EditText' && n.focused);
  need(fields.length === 1 && (!fields[0].value || titleName.test(fields[0].value)) &&
    (titleField(focused)?.focused || fields[0].b[0] === field.n.b[0] && fields[0].b[2] === field.n.b[2]),
  'Sai focus ô tên phiên');
  a.shell('input','text',title);
  await pause(a, 450);
  await closeIme(a, ms => pause(a, ms));
  const typed = await a.dump();
  need(typed.some(n => n.cls === 'EditText' && [n.value, n.desc].some(s =>
    norm(s).replace('Tên phiên học (tùy chọn)', '').replace(/^[,:\s]+|[,:\s]+$/gu, '') === title)),
  'Không xác nhận được tên phiên QA');
  report.stage = 'Xác minh tóm tắt và nút Bắt đầu thi thử';
  const launch = await reveal(a, 'Bắt đầu thi thử', ns =>
    ns.find(n => n.visible && n.clickable && named(n, /^Bắt đầu thi thử$/)), { start: typed });
  confirmLaunch(launch.nodes, report.minutes);
  return launch.n;
}

// Đồng hồ đếm ngược có thể ngăn uiautomator dump đợi idle. Trên AVD, chỉ giữ
// helper UiAutomation của harness trong bài thi. NP05J đã có AxDump trong screen().
async function exam(a, launch, report) {
  const helper = a.usb ? null : installHelper(a, 'AxDump');
  const read = async () => {
    if (!helper) return a.dump();
    const raw = helper.run(qaPkg);
    const xml = raw.match(/<hierarchy\b[\s\S]*<\/hierarchy>/)?.[0];
    return a.lastNodes = parse(need(xml, 'AxDump thiếu XML trong bài thi'), qaPkg);
  };
  const live = { ...a, dump: read };
  const seen = new Set();
  try {
    await press(a, launch, 850);
    for (let i = 1; i <= plan.length; i++) {
      report.stage = 'Đối chiếu câu ' + i;
      // confirmLaunch đã kiểm tra đủ bốn câu, kể cả khi ô chọn chỉ đọc vị trí.
      let ns = await waitNodes(live, nodes => activeQuestion(nodes,i,plan.length) && !!button(nodes, /^Nộp bài thi$/),
        'Thiếu số thứ tự hoặc nút Nộp bài thi');
      const codes = ns.filter(n => n.visible && /^QA-Q\d+$/.test(n.label)).map(n => n.label);
      const fingerprints = new Set(ns.filter(n => n.visible && n.label).map(n => hashText(n.label)));
      const hits = plan.filter(q => codes.includes(q.id) || fingerprints.has(q.stem));
      need(hits.length === 1 && !seen.has(hits[0].id), 'Không nhận diện duy nhất câu synthetic hoặc câu bị lặp');
      const q = hits[0];
      seen.add(q.id);
      if (q.choice) {
        const choice = list => {
          need(activeQuestion(list,i,plan.length), 'Đã chuyển câu khi tìm phương án');
          const matches = list.filter(n => {
            const text = examChoiceText(n);
            return text && hashText(text) === q.choice;
          });
          need(matches.length <= 1, 'Phương án synthetic không duy nhất');
          return matches[0];
        };
        const found = await reveal(live, 'Phương án synthetic', choice, { start: ns, limit: 3 });
        ns = found.nodes;
        need(!found.n.checked, 'Phương án đã được chọn từ trước');
        await press(a, found.n, 440);
      }
      report.answers.push({ id: q.id, outcome: q.outcome, by: codes.includes(q.id) ? 'id' : 'stem' });
      if (i < plan.length) await a.tap(/^Câu tiếp$/, ns, 460);
      else await a.tap(/^Nộp bài thi$/, ns, 580);
    }
    report.stage = 'Xác nhận nộp bài';
    const dialog = await waitNodes(live, ns => button(ns, /^Xác nhận nộp bài$/), 'Thiếu hộp xác nhận nộp');
    const text = dialog.filter(n => n.visible).map(n => norm(n.label)).join(' ');
    need(/Đã làm 3\/4\s*·\s*Bỏ trống 1/.test(text), 'Chưa xác nhận 3 câu đã làm và 1 câu bỏ trống');
    await a.tap(/^Xác nhận nộp bài$/, dialog, 950);
    report.submitted = true;
  } catch (e) {
    // Giữ AxDump tới khi đã chụp lỗi, kể cả khi đồng hồ làm uiautomator không idle.
    await a.failure(e, { read, ax: 'AxDump · UiAutomation' });
    throw e;
  } finally { helper?.close(); }
}

function resultScreen(ns, title) {
  return has(ns, /^Kết quả Thi thử$/) && has(ns, /^Về Thiết lập$/) &&
    ns.some(n => n.visible && norm(n.label) === title) && !has(ns, /^Xác nhận nộp bài$/);
}
async function reopen(a, c, title) {
  await study(a, c);
  // Chỉ mở thẻ mang tên riêng của lượt này trong danh sách cuộn lồng nhau.
  const select = ns => {
    const index = ns.findIndex(n => n.visible && norm(n.label) === title);
    if (index < 0) return;
    const part = ns.slice(index + 1);
    const end = part.findIndex(n => n.clickable && /^(Xem lại|Mở phiên|Tiếp tục)$/.test(n.label));
    if (end < 0) return;
    const card = part.slice(0, end + 1);
    const text = card.filter(n => n.visible).map(n => norm(n.label)).join(' ');
    if (!/Thi thử\s*·\s*Đã nộp\s*·\s*Xem lại/.test(text) || !/3\s*\/\s*4 câu/.test(text) ||
      !/50\s*%/.test(text)) return;
    return button(card, /^Xem lại$/);
  };
  const { n } = await reveal(a, 'Xem lại đúng phiên RM08 đã nộp', select, { x: .085 });
  await press(a, n, 850);
}

// Dùng cùng dạng XML rút gọn với navigationXml. Chỉ giữ nhãn cố định của báo cáo,
// không lưu dump gốc, tên phiên, nội dung câu hỏi, thông báo hệ thống hoặc nhãn tài khoản.
const safeLabels = new Set(['Kết quả Thi thử','Về Thiết lập','Theo chuyên đề','Yếu nhất:', 'Yếu nhất',
  'Thiết lập phiên học','Bàn học','Học','Thêm','ASH','Hôm nay','Tổng quan','Cài đặt','Hiển thị','Chung','Sáng','Tối','Thuần tối','Giấy ngà',
  'Thanh tiêu đề di động','Thanh điều hướng chính','Điều hướng di động','Mẫu đề','Bộ lọc','Cách chọn câu hỏi','Chế độ làm bài',
  'Gia sư','Thi thử','Độ khó','Số câu tùy chỉnh','Tên phiên học (tùy chọn)','Tóm tắt phiên học',
  'Thời lượng bài thi (phút)','Số phút thi thử','Bắt đầu thi thử','Bắt đầu phiên Gia sư','Chỉnh bộ lọc',
  'Luyện nháp','Nộp bài thi','Xác nhận nộp bài','Kiểm tra','Câu tiếp','Xem lại','Khớp 4 câu','Dự kiến 4 câu',
  '1','2','3','4','5', ...presets.map(String), ...[1,15,30].map(m => 'Lưu kết quả · ' + m + ' phút'),
  'Chuyên đề','Đúng / tổng','Đúng / tổng ↑','Trung bình mỗi câu', 'Danh sách câu', 'Đúng: 2 câu','Sai: 1 câu',
  'Bỏ trống: 1 câu','2/4','50%', ...rows.flat(), ...rows.flatMap(([name, score]) =>
    [name + ' · ' + score, 'Yếu nhất: ' + name + ' · ' + score, name + ' Yếu nhất'])]);
const safeClass = cls => /^(?:Button|RadioButton|EditText|TextView|WebView|CheckBox|Dialog|AlertDialog|ScrollView|NumberPicker|Spinner|SeekBar|Switch)$/.test(cls) ? cls : 'View';
const safeLabel = s => safeLabels.has(norm(s)) ? norm(s) : '[ẩn]';
export function xmlFor(nodes) {
  return ['<hierarchy>', ...nodes.map(n => {
    return '  <node class="' + safeClass(n.cls) + '" text="' + safeLabel(n.value ?? n.label) +
      '" content-desc="' + safeLabel(n.desc) + '" hint="' + safeLabel(n.hint) + '" parent="' + safeLabel(n.parent) +
      '" bounds="[' + n.b.slice(0,2) + '][' + n.b.slice(2) + ']" visible="' + !!n.visible +
      '" clickable="' + !!n.clickable + '" checked="' + !!n.checked + '" focused="' + !!n.focused + '"/>';
  }), '</hierarchy>', ''].join('\n');
}

export function nearestNodes(nodes, { width, height }, bounds) {
  const target = bounds && bounds[2] > bounds[0] && bounds[3] > bounds[1] ? bounds : [0,0,width,height];
  const distance = n => Math.hypot(n.b[0] + n.b[2] - target[0] - target[2], n.b[1] + n.b[3] - target[1] - target[3]);
  return nodes.filter(n => n.visible && [n.label,n.desc,n.hint,n.value].some(s => norm(s)))
    .sort((l,r) => distance(l) - distance(r)).slice(0,30).map(n => ({
      label: [n.label,n.desc,n.hint,n.value].map(safeLabel).find(s => s !== '[ẩn]') ?? '[ẩn]',
      class: safeClass(n.cls), bounds: n.b, clickable: n.clickable, focused: n.focused, checked: n.checked,
    }));
}

const rate = /^\d+\/\d+ câu đúng \(\d+,\d%\)$/;
const topicOf = s => rows.findIndex(([name]) => s.replace(/ Yếu nhất$/u,'') === name);
const yCenter = n => (n.b[1] + n.b[3]) / 2;
const touches = (n, m, tolerance) => n.b[1] <= m.b[3] + tolerance && m.b[1] <= n.b[3] + tolerance;
const sameRow = ({ b:a },{ b:b }) =>
  Math.min(a[3],b[3]) - Math.max(a[1],b[1]) >= Math.min(a[3]-a[1],b[3]-b[1])/2;

// Phải thấy tỷ lệ và tên chuyên đề cạnh nhau trong cùng một lần dump.
// Không lấy tỷ lệ trong dòng tóm tắt làm bằng chứng cho ô đầu bảng.
export function inspectFrame(nodes, height, dpi) {
  const ns = nodes.filter(n => n.visible && n.b[1] >= 0 && n.b[3] <= height && norm(n.label))
    .map(n => ({ ...n, label: norm(n.label) }));
  const px = dp => Math.ceil(dp * dpi / 160);
  const heading = ns.find(n => n.label === 'Theo chuyên đề');
  const prefix = ns.findIndex(n => n.label.startsWith('Yếu nhất:'));
  const start = ns[prefix];
  let summary = null, mismatch = null;
  if (start && heading && heading.b[1] < start.b[1] && start.b[1] - heading.b[3] <= px(42)) {
    let line = start.label, bottom = start.b[3];
    // WebView có thể tách <strong> thành TextView riêng.
    for (const n of ns.slice(prefix + 1, prefix + 5)) {
      if (line === expected || !expected.startsWith(line) || n.b[1] > bottom + px(10) ||
          n.b[1] < start.b[1] - px(5) || n.label === 'Chuyên đề') break;
      line += ' ' + n.label;
      bottom = Math.max(bottom, n.b[3]);
    }
    if (line === expected) {
      summary = { text: expected, split: start.label !== expected, y: start.b[1], bottom, height,
        yOverHeight: +(start.b[1] / height).toFixed(4), yMinusHeight: start.b[1] - height };
    } else if (/^Yếu nhất: .+ · \d+\/\d+ câu đúng \(\d+,\d%\)/.test(line)) {
      mismatch = 'Dòng Yếu nhất khác kết quả dự kiến';
    }
  }
  const header = ns.find(n => /^Đúng\s*\/\s*tổng(?: ↑)?$/.test(n.label));
  const headers = !!header && ns.some(n => n.label === 'Chuyên đề' && touches(n, header, px(12)));
  const names = ns.filter(n => topicOf(n.label) >= 0 && (!header || n.b[1] > header.b[1]));
  const scores = ns.filter(n => rate.test(n.label));
  const merged = ns.filter(n => topicOf(n.label) >= 0 && n.label.endsWith(' Yếu nhất'));
  // WebView có thể xuất đồng thời ô gộp và TextView con. Mỗi ô chỉ
  // thay thế một nhãn nằm trọn trong nó, vẫn phát hiện hai badge thật.
  const badges = [...merged];
  const paired = new Set();
  for (const n of ns.filter(n => n.label === 'Yếu nhất')) {
    const parent = merged.find(m => !paired.has(m) && sameRow(m,n) &&
      m.b[0] <= n.b[0] && m.b[1] <= n.b[1] && m.b[2] >= n.b[2] && m.b[3] >= n.b[3]);
    if (parent) paired.add(parent);
    else badges.push(n);
  }
  const found = [];
  for (const name of names) {
    const index = topicOf(name.label);
    const options = scores.filter(n => n.b[0] > name.b[0] && sameRow(n,name));
    if (index !== 0 && badges.includes(name)) mismatch = 'Badge ở sai hàng';
    if (options.length !== 1) continue;
    const score = options[0];
    if (score.label !== rows[index][1]) {
      if (headers) mismatch = 'Sai tỷ lệ ở hàng ' + name.label;
      continue;
    }
    // Badge có thể xuống dòng ở cột thứ nhất trên phoneL.
    const near = badges.filter(b => b === name || (b.label === 'Yếu nhất' &&
      b.b[0] < score.b[0] && sameRow(b,score)));
    if (index !== 0 && near.length) mismatch = 'Badge ở sai hàng';
    found.push({ index, name:rows[index][0], score: score.label, nameBounds: name.b, scoreBounds: score.b,
      badge:near.length === 1,
      badgeBounds: near.length === 1 ? near[0].b : null });
  }
  if (badges.length > 1) mismatch = 'Nhiều badge cho một chuyên đề yếu nhất';
  if (found.some((row, i) => i && row.index < found[i-1].index)) mismatch = 'Thứ tự hàng khác 0% → 50% → 100%';
  return { headers, summary, found, mismatch, heading: !!heading, prefix: !!start, prefixY: start?.b[1] ?? null,
    badgeCount: badges.length, below: has(ns, /^Tạo thẻ và ôn cấp tốc|^Danh sách câu$/) };
}

function verify(a) {
  need(a.name === qaPkg, 'Chỉ thao tác .w4qa');
  if (a.usb) a.verifyDevice();
  else verifyQaAvd(a);
}
function screenshot(a, dir, name) {
  verify(a);
  a.assertForeground();
  const file = plain(path.join(dir, name));
  need(!fs.existsSync(file), 'Ảnh đã tồn tại');
  fs.writeFileSync(file, a.png(), { flag: 'wx' });
  const { data, width, height } = PNG.sync.read(fs.readFileSync(file));
  need(width === a.info.width && height === a.info.height, 'Kích thước PNG lệch màn hình');
  // Khung ngoài và giấy kết quả có thể khác màu ở hybrid.
  function tone(left, right) {
    const values = [];
    for (let x = Math.floor(width * left); x < width * right; x += 15) {
      for (let y = Math.round(height * .24); y < height * .77; y += 19) {
        const i = 4 * (y * width + x);
        values.push((data[i] + data[i+1] + data[i+2]) / 3);
      }
    }
    const v = values.sort((a,b) => a-b)[Math.floor(values.length / 2)];
    return v > 185 ? 'light' : v < 85 ? 'dark' : null;
  }
  const shell = tone(.007, .013), paper = tone(.18, .82);
  const mode = shell === 'light' && paper === 'light' ? 'ivory' :
    shell === 'dark' && paper === 'light' ? 'hybrid' :
    shell === 'dark' && paper === 'dark' ? 'obsidian' : null;
  return { width, height, shell, paper, mode, sha256: sha256(file) };
}

// Ghi tại chỗ trước khi chuyển theme, đóng helper hoặc khôi phục UI.
// Không đưa XML thô, thông tin transport hay nội dung tùy ý vào báo cáo.
export function failureRecorder(a, run, report, dir, flush) {
  const recorded = new WeakSet();
  return async (error, { read = a.dump, ax = report.ax, fallback = false, frame, nodes, stage = report.stage } = {}) => {
    if (recorded.has(error)) return;
    if (error instanceof Error) recorded.add(error);
    const id = 'error-' + String(report.failures.length + 1).padStart(2, '0');
    const item = { id, at: now(), stage, reason: clean(error), fallback, ax, nearby: [] };
    report.failures.push(item);
    if (error.touch) item.touch = error.touch;
    try {
      need(report.display && !run.interrupted && !a.stopped() && !a.isSafPickerActive(),
        'Bỏ chụp khi chưa xác minh màn hình, đang dừng hoặc trong SAF');
      verify(a);
      need(a.active(), 'Gói QA không ở foreground');
      a.assertForeground();
      if (frame) {
        item.png = frame.png;
        item.xml = frame.xml;
      } else {
        try {
          const name = id + '.png';
          item.image = screenshot(a, dir, name);
          item.png = name;
        } catch (e) { item.pngError = clean(e); }
        try {
          verify(a);
          a.assertForeground();
          try { nodes = await read(); }
          catch (e) {
            item.dumpError = clean(e);
            nodes = a.lastNodes;
            item.lastKnown = true;
          }
          need(nodes?.length, 'Thiếu cây AX của gói QA');
          const name = id + '.xml';
          fs.writeFileSync(plain(path.join(dir, name)), xmlFor(nodes), { flag: 'wx' });
          item.xml = name;
        } catch (e) { item.xmlError = clean(e); }
      }
      if (nodes) item.nearby = nearestNodes(nodes, report.display, item.touch?.bounds);
    } catch (e) { item.captureError = clean(e); }
    // Không che lỗi UI ban đầu nếu không ghi được tệp báo cáo trung gian.
    try { flush(); } catch (e) { item.flushError = clean(e); }
    if (fallback) {
      checkRun(run);
      verify(a);
      a.assertForeground();
    }
  };
}

async function measure(a, c, cell, title) {
  const { height, dpi } = a.info;
  let ns = await waitNodes(a, list => resultScreen(list, title), 'Chưa thấy Kết quả của đúng phiên vừa nộp');
  let mismatch;
  const seen = new Map();
  for (let step = 0; step <= 5; step++) {
    const stem = cell.theme + (step ? '-scroll-' + step : '-initial');
    const frame = { step, xml: stem + '.xml', png: stem + '.png' };
    const obs = inspectFrame(ns, height, dpi);
    c.xml(stem,xmlFor(ns));
    frame.image = screenshot(a,c.folder,frame.png);
    c.result.images.push(c.result.key + '/' + frame.png);
    cell.frames.push({ ...frame, ...obs });
    if (!step) {
      cell.observedTheme = frame.image.mode;
      cell.initialY = obs.prefixY;
    }
    if (obs.prefix && !cell.position) {
      cell.position = { y: obs.prefixY, height, yOverHeight: +(obs.prefixY / height).toFixed(4),
        step, scrollRequired: step > 0 };
    }
    if (obs.summary && !cell.summary) {
      cell.summary = { ...obs.summary, step, scrollRequired: step > 0 };
    }
    mismatch ??= obs.mismatch;
    if (cell.summary?.scrollRequired) mismatch ??= 'Chỉ thấy tóm tắt sau khi cuộn';
    if (obs.headers) cell.headerStep ??= step;
    if (cell.headerStep != null) {
      for (const row of obs.found) {
        if (!seen.has(row.index) || row.badgeBounds) seen.set(row.index, { ...row, step });
      }
    }
    cell.table = [...seen.values()].sort((l,r) => l.index - r.index);
    cell.checks = {
      theme: cell.observedTheme === cell.theme,
      summary: cell.summary?.scrollRequired === false,
      badge: !!seen.get(0)?.badgeBounds,
      table: seen.size === rows.length && cell.headerStep != null,
    };
    if (mismatch || Object.values(cell.checks).every(Boolean) || step === 5 || (step >= 2 && obs.below)) break;
    await swipe(a, false, .255);
    ns = await a.dump();
  }
  const missing = Object.entries(cell.checks).filter(([,ok]) => !ok).map(([key]) => key);
  if (mismatch) { cell.status = 'FAIL'; cell.reason = mismatch; }
  else if (missing.length) cell.reason = 'Thiếu bằng chứng · ' + missing.join(', ');
  else { cell.status = 'PASS'; delete cell.reason; }
  if (cell.status !== 'PASS') await a.failure(new Missing(cell.reason), { frame: cell.frames.at(-1), nodes: ns });
}

async function submitExam(a,c,report) {
  report.stage = 'Bàn học · Thiết lập phiên học';
  await study(a,c);
  const launch = await configure(a,report);
  report.stage = 'Bắt đầu thi thử · ' + report.minutes.confirmed + ' phút';
  c.step(report.stage);
  await exam(a,launch,report);
}

export async function runAndroidRm08(screen,c,submit = submitExam,measureCell = measure) {
  const run = screen.run;
  const { width,height,dpi,fontScale,api } = screen.info;
  const report = c.result.rm08 = {
    title:'8rm08' + randomInt(100000,1000000), answers:[], submitted:false, failures:[],
    expected:{ summary:expected, rows }, themeRestore:{ restored:false },
    display:{ width,height,dpi,fontScale,api }, ax:screen.usb ? 'AxDump · UiAutomation' : 'uiautomator dump',
    ariaSort:'NOT_TESTED', cells:themes.map(theme => ({ theme,status:'NOT_TESTED',frames:[] })),
  };
  const a = { ...screen, async dump() { return a.lastNodes = await screen.dump(); } };
  const restore = report.themeRestore;
  const flush = () => c.step(report.stage);
  a.failure = failureRecorder(a,run,report,c.folder,flush);
  try {
    verify(a);
    if (!a.active()) await a.start();
    report.stage = 'Đọc giao diện ban đầu';
    a.insets = report.insets = systemInsets(a.shell('dumpsys','window'), a.info);
    await rememberMode(a, await openGeneral(a,c), restore);
    flush();
    await submit(a,c,report);
    // Đo ngay lượt vừa nộp trước khi rời màn. Mở lại cùng phiên cho hai theme còn lại.
    const order = [restore.original, ...themes.filter(t => t !== restore.original)];
    for (const theme of order) {
      checkRun(run);
      verify(a);
      const cell = report.cells.find(c => c.theme === theme);
      try {
        if (theme !== restore.original) {
          report.stage = 'Cài đặt · ' + theme;
          await openGeneral(a,c);
          await setMode(a, theme);
          report.stage = 'Mở lại bài thi · ' + theme;
          await reopen(a,c,report.title);
        }
        report.stage = 'Đo Kết quả · ' + theme;
        await measureCell(a,c,cell,report.title);
      } catch (e) {
        cell.reason = clean(e);
        await a.failure(e);
        if (!(e instanceof Missing) || a.stopped() || run.interrupted) throw e;
      }
      c.step(report.stage,{ status:cell.status, reason:cell.reason });
    }
    report.stage = 'Đã đo xong';
  } catch (e) {
    await a.failure(e);
    throw e;
  } finally {
    // Chỉ khôi phục khi vẫn xác minh được đúng đích và cửa sổ QA.
    try {
      if (restore.original) {
        verify(a);
        a.assertForeground();
        await openGeneral(a,c);
        await setMode(a, restore.original, restore.surface ?? restore.original);
        restore.after = readMode(await a.dump());
        need(restore.after === restore.original, 'Chưa trả đúng giao diện gốc');
        await goHome(a,c,a.pause);
        restore.restored = true;
      }
    } catch (e) {
      restore.error = clean(e);
      await a.failure(e, { stage: 'Khôi phục giao diện gốc' });
      throw new Error('Không khôi phục được giao diện RM08 · ' + restore.error);
    }
  }
  if (report.cells.some(cell => cell.status === 'FAIL')) return true;
  need(report.cells.every(cell => cell.status === 'PASS'),'RM08 thiếu bằng chứng Android · xem rm08.cells');
  return false;
}
