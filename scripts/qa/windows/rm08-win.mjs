import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { PNG } from 'pngjs';
import { checkRun, clean, Missing, need, plain } from '../shared/common.mjs';
import { desktopNavButton, desktopNavSelector } from './windows.mjs';

const results = '.exam-results[aria-label="Kết quả Thi thử"]';
const expected = 'Yếu nhất: Đường thở · 0/1 câu đúng (0,0%)';
const scores = [
  ['Đường thở', '0/1 câu đúng (0,0%)'],
  ['Hồi sức cấp cứu', '1/2 câu đúng (50,0%)'],
  ['Dược lý gây mê', '1/1 câu đúng (100,0%)'],
];
const themes = {
  ivory: { colorScheme: 'light', surfaceMode: 'hybrid' },
  hybrid: { colorScheme: 'dark', surfaceMode: 'hybrid' },
  obsidian: { colorScheme: 'dark', surfaceMode: 'uniform' },
};
const matrix = () => Object.keys(themes).flatMap(theme => [820, 720].map(height => ({
  id: theme + '-1280x' + height, theme, target: { width: 1280, height }, status: 'NOT_TESTED',
})));

// Chỉ mở DB bản sao seed đã xác thực, trước khi mở EXE. Không ghi lựa chọn ra báo cáo.
function planFromFixture(work) {
  const db = new DatabaseSync(plain(path.join(work, 'data/db/anesthesia.sqlite')), { readOnly: true });
  try {
    db.exec('PRAGMA query_only = ON');
    need(db.prepare('PRAGMA user_version').get().user_version === 1, 'Schema');
    need(!db.prepare("SELECT 1 FROM study_sessions WHERE status IN ('in_progress','paused')").get(), 'Phiên dở');
    const rows = db.prepare([
      'SELECT q.external_id AS id, m.name, r.case_revision_id AS caseId, o.is_correct AS ok, o.option_text AS choice',
      'FROM questions q JOIN question_heads h ON h.question_id=q.id',
      'JOIN question_revisions r ON r.id=h.active_revision_id',
      'JOIN qbank_modules m ON m.external_id=r.module_external_id AND m.release_id=r.origin_release_id',
      'JOIN answer_options o ON o.revision_id=r.id',
      "WHERE h.availability='active' AND r.difficulty=1 ORDER BY q.external_id, o.ordinal",
    ].join(' ')).all();
    const outcomes = new Map([
      ['Đường thở', ['wrong']], ['Dược lý gây mê', ['correct']], ['Hồi sức cấp cứu', ['correct', 'blank']],
    ]);
    const plan = new Map();
    for (const [id, options] of Map.groupBy(rows, row => row.id)) {
      const { name, caseId } = options[0];
      const outcome = outcomes.get(name)?.shift();
      need(outcome && /^QA-Q\d+$/.test(id) && caseId == null && options.filter(o => o.ok).length === 1, 'Câu seed');
      const choice = outcome === 'blank' ? null : need(options.find(o => !!o.ok === (outcome === 'correct')), 'Lựa chọn').choice;
      plan.set(id, { name, outcome, choice });
    }
    need(plan.size === 4, 'Phân bố seed');
    return plan;
  } finally { db.close(); }
}

async function configure(page, cdp, cell, owns) {
  await page.locator(desktopNavSelector).waitFor();
  cell.nativeViewport = await page.evaluate(() => ({ width:innerWidth, height:innerHeight, dpr:devicePixelRatio }));
  const { width, height } = cell.target;
  cell.viewportMode = 'native';
  if (cell.nativeViewport.width !== width || cell.nativeViewport.height !== height) {
    cell.viewportMode = 'cdp-override';
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 0, mobile: false });
  }
  await page.waitForFunction(v => innerWidth === v.width && innerHeight === v.height, cell.target);
  await page.locator('[data-testid=dashboard-view]').waitFor();
  if (!owns) {
    // Các build trước #123 lưu tùy chọn trong WebView nên phải chọn qua UI.
    // Bản đó còn dùng role=group và button, chưa phải radiogroup của #282.
    await desktopNavButton(page, 'Cài đặt').click();
    await page.getByRole('tab', { name: 'Chung' }).click();
    const choose = (group, name) => page.getByRole('group', { name: group, exact: true })
      .getByRole('button', { name, exact: true }).click();
    await choose('Chọn giao diện', cell.theme === 'ivory' ? 'Sáng' : 'Tối');
    if (cell.theme !== 'ivory') await choose('Nền khi dùng giao diện tối', cell.theme === 'hybrid' ? 'Giấy ngà' : 'Thuần tối');
  }
  await page.waitForFunction(prefs => {
    const d = document.documentElement.dataset;
    return d.theme === prefs.colorScheme && (d.theme === 'light' || d.surfaceMode === prefs.surfaceMode);
  }, themes[cell.theme]);
}

// Đường RM-08 từ KIT-5P. Khớp mã câu và nội dung lựa chọn ngay cả khi app trộn thứ tự.
async function submit(page, plan, stage) {
  const clean = s => s.replace(/\s+/g, ' ').trim();
  stage('Chọn Thi thử, Độ khó 1 và bốn câu');
  await desktopNavButton(page, 'Bàn học').click();
  await page.locator('label.setup-mode:has(input[value="exam"])').click();
  await page.locator('.setup-switch button:text-is("Bộ lọc")').click();
  const level = page.locator('.setup-filters [aria-label="Độ khó"] button:text-is("1")');
  await level.click();
  await level.and(page.locator('[aria-pressed=true]')).waitFor();
  await page.locator('.setup-launch-summary').filter({ hasText: /Khớp\s+4 câu/ }).waitFor();
  const minutes = page.locator('.setup-launch input[aria-label="Số phút thi thử"]');
  await minutes.fill('1');
  await page.locator('.setup-launch-summary strong').filter({ hasText: /Lưu kết quả · 1 phút$/ }).waitFor();
  await page.locator('.setup-launch button.ash-btn[data-variant="primary"]:enabled').filter({ hasText: 'Bắt đầu thi thử' }).click();
  await page.locator('.workbench-action-bar.is-strict-exam').waitFor();
  const seen = new Set();
  const answers = [];
  for (let i = 1; i <= plan.size; i++) {
    stage('Đối chiếu và trả lời câu ' + i);
    await page.locator(`.workbench-subbar .study-qs [aria-current="step"][aria-label^="Câu ${i}:"]`).waitFor();
    await page.locator('button.option-btn:enabled').first().waitFor();
    const id = clean(await page.locator('.study-desk[data-question-code]').getAttribute('data-question-code') ?? '');
    const q = need(plan.get(id), 'Mã câu');
    need(!seen.has(id) && !await page.locator('button.option-btn[aria-checked=true]').count(), 'Trạng thái câu');
    seen.add(id);
    if (q.outcome !== 'blank') {
      const choices = await page.locator('button.option-btn .option-text').allTextContents();
      const indices = choices.flatMap((s, j) => clean(s) === clean(q.choice) ? [j] : []);
      need(indices.length === 1, 'Lựa chọn không duy nhất');
      const choice = page.locator('button.option-btn').nth(indices[0]);
      await choice.click();
      await choice.and(page.locator('[aria-checked=true]')).waitFor();
    }
    answers.push({ topic: q.name, outcome: q.outcome });
    if (i < plan.size) await page.locator('.workbench-action-bar button:has(.next-label)').click();
  }
  stage('Nộp bài và chờ Kết quả Thi thử');
  await page.locator('.workbench-subbar button:has(span:text-is("Nộp bài thi"))').click();
  await page.locator('dialog.ash-confirm[open] button[data-confirm="accept"]:text-is("Xác nhận nộp bài")').click();
  await page.locator(results).waitFor();
  await page.locator('dialog.ash-confirm[open]').waitFor({ state: 'hidden' });
  return answers;
}

// Chạy trong WebView. Đọc trực tiếp để không cuộn do focus hoặc chụp một locator.
export function readDOM(root) {
  const text = el => el?.innerText?.replace(/\s+/g, ' ').trim() ?? '';
  const topicsSection = root.querySelector('.exam-bento-topics');
  const cards = [...(topicsSection?.querySelectorAll('.exam-topic-card') ?? [])];
  const summaries = [...root.querySelectorAll('.exam-weakest-summary')];
  const summary = summaries[0];
  const badges = [...root.querySelectorAll('.exam-weakest-badge')];
  const badge = badges[0];
  const rows = cards.map(card => {
    const header = card.querySelector('.exam-topic-name');
    const label = header?.cloneNode(true);
    label?.querySelectorAll('.exam-weakest-badge').forEach(b => b.remove());
    return { name: label?.textContent.replace(/\s+/g, ' ').trim() ?? '',
      rate: text(card.querySelector('.exam-topic-score')),
      badges: [...card.querySelectorAll('.exam-weakest-badge')].map(text) };
  });
  const weakCard = cards[rows.findIndex(row => row.name === 'Đường thở')];
  const track = weakCard?.querySelector('.exam-rate-svg');
  const fill = track?.querySelector('.exam-rate-fill');
  const rendered = el => !!el?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
    el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0;
  function geometry(el) {
    if (!el) return null;
    const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
    const clip = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const scrolled = [];
    for (let n = el.parentElement; n; n = n.parentElement) {
      const r = n.getBoundingClientRect(), css = getComputedStyle(n);
      if (css.overflowY !== 'visible') {
        clip.top = Math.max(clip.top, r.top + n.clientTop);
        clip.bottom = Math.min(clip.bottom, r.top + n.clientTop + n.clientHeight);
      }
      if (css.overflowX !== 'visible') {
        clip.left = Math.max(clip.left, r.left + n.clientLeft);
        clip.right = Math.min(clip.right, r.left + n.clientLeft + n.clientWidth);
      }
      if (n.scrollLeft || n.scrollTop) scrolled.push({ tag: n.tagName, x: n.scrollLeft, y: n.scrollTop });
    }
    const inside = left >= clip.left && top >= clip.top && right <= clip.right && bottom <= clip.bottom;
    const uncovered = [0.05, 0.5, 0.95].every(f =>
      el.contains(document.elementFromPoint(left + f * width, top + height / 2)));
    return { left, top, bottom, width, height, clip, scrolled, uncovered,
      yMinusViewportBottom: top - innerHeight, bottomMinusViewportBottom: bottom - innerHeight,
      yMinusClipBottom: top - clip.bottom, bottomMinusClipBottom: bottom - clip.bottom,
      fullyVisible: rendered(el) && inside && uncovered };
  }
  // Dừng khi gặp nền đục. Không giả định nền trắng, nhất là giấy sáng trong Hybrid.
  function colors(el, property = 'color', background = el) {
    if (!el) return null;
    const foreground = getComputedStyle(el)[property];
    const layers = [];
    for (let n = background; n; n = n.parentElement) {
      const css = getComputedStyle(n);
      if (css.backgroundImage !== 'none' || css.opacity !== '1' || css.mixBlendMode !== 'normal') {
        return { foreground, layers, unsupported: true };
      }
      layers.push(css.backgroundColor);
      if (css.backgroundColor.startsWith('rgb(')) break;
    }
    return { foreground, layers };
  }
  const style = track && getComputedStyle(track);
  const trackRect = track?.querySelector('.exam-rate-track');
  const trackFill = trackRect && getComputedStyle(trackRect).fill;
  const sortNote = text(
    topicsSection?.querySelector('.exam-weakest-summary + p') ??
      topicsSection?.querySelector('h3 + p'),
  );
  return {
    heading: text(topicsSection?.querySelector('h3')), rows, sortNote,
    totals: ['correct', 'wrong', 'unanswered'].map(k => text(root.querySelector('[data-testid="summary-' + k + '-count"]'))),
    scroll: { top: root.scrollTop, left: root.scrollLeft, scrollWidth: root.scrollWidth, clientWidth: root.clientWidth,
      noHorizontalOverflow: root.scrollWidth <= root.clientWidth },
    summary: { count: summaries.length, text: text(summary), area: geometry(summary),
      afterHeading: summary?.previousElementSibling === topicsSection?.querySelector('h3') },
    badge: { count: badges.length, text: text(badge), rendered: rendered(badge),
      inFirstHeader: !!badge && badge.closest('.exam-topic-card') === cards[0] },
    bar: { rendered: rendered(track), borderStyle: style?.borderTopStyle, borderWidth: style?.borderTopWidth,
      fillWidth: fill?.getBoundingClientRect().width, fillColor: fill && getComputedStyle(fill).fill },
    colors: { summary: colors(summary), prefix: colors(summary?.querySelector('strong')), badge: colors(badge),
      barTrack: trackFill && /^rgb\(/.test(trackFill)
        ? { foreground: style?.borderTopColor, layers: [trackFill] }
        : colors(track, 'borderTopColor'),
      barPaper: colors(track, 'borderTopColor', track?.parentElement) },
  };
}

// Màu sRGB từ getComputedStyle. Ghép alpha từ nền đục lên lớp trên cùng.
function rgba(css) {
  const m = /^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/.exec(css);
  if (!m) return null;
  const values = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] ?? 1)];
  return values.every((v, i) => Number.isFinite(v) && v >= 0 && v <= (i === 3 ? 1 : 255)) ? values : null;
}

export function contrast(sample) {
  if (!sample || sample.unsupported) return null;
  const fg = rgba(sample.foreground), layers = sample.layers.map(rgba);
  if (!fg || layers.some(c => !c) || layers.at(-1)?.[3] !== 1) return null;
  const over = (base, color) => base.map((v, i) => color[i] * color[3] + v * (1 - color[3]));
  const bg = layers.reverse().reduce(over, [0, 0, 0]);
  const ink = over(bg, fg);
  function luminance(rgb) {
    const [r, g, b] = rgb.map(c => c / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const a = luminance(ink), b = luminance(bg);
  return { ink, background: bg, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
}

const labels = {
  scores: 'Điểm hoặc thứ tự ba chuyên đề', summary: 'Nội dung hoặc vị trí tóm tắt',
  visible: 'Tóm tắt bị cắt, bị che hoặc đã cuộn', badge: 'Nhãn Yếu nhất ở hàng Đường thở',
  sort: 'aria-sort của cột Đúng / tổng', bar: 'Viền thanh 0% hoặc phần tô',
  summaryContrast: 'Tương phản chữ tóm tắt', badgeContrast: 'Tương phản badge',
  barContrast: 'Tương phản viền thanh 0%',
};

export function assess(dom) {
  const { rows, summary, badge, sortNote, bar, totals, scroll } = dom;
  const ratios = Object.fromEntries(Object.entries(dom.colors).map(([key, sample]) => [key, contrast(sample)]));
  const meets = (min, ...keys) => keys.some(k => !ratios[k]) ? null : keys.every(k => ratios[k].ratio >= min);
  const checks = {
    scores: rows.length === 3 && scores.every(([name, rate], i) => rows[i].name === name && rows[i].rate === rate) &&
      totals.join('|') === 'Đúng: 2 câu|Sai: 1 câu|Bỏ trống: 1 câu',
    summary: dom.heading === 'Theo chuyên đề' && summary.count === 1 && summary.text === expected && summary.afterHeading,
    visible: !!summary.area?.fullyVisible && !summary.area.scrolled.length && !scroll.top && !scroll.left,
    badge: badge.count === 1 && badge.text === 'Yếu nhất' && badge.rendered && badge.inFirstHeader &&
      rows[0]?.name === 'Đường thở' && rows[0].badges.length === 1,
    sort: typeof sortNote === 'string' && sortNote.includes('Xếp theo tỷ lệ đúng từ thấp đến cao'),
    bar: bar.rendered && parseFloat(bar.borderWidth) > 0 && !['none', 'hidden'].includes(bar.borderStyle) && bar.fillWidth === 0,
    summaryContrast: meets(4.5, 'summary', ...(dom.colors.prefix ? ['prefix'] : [])),
    badgeContrast: meets(4.5, 'badge'),
    barContrast: meets(3, 'barTrack', 'barPaper'),
  };
  const reasons = state => Object.keys(checks).filter(k => checks[k] === state).map(k => labels[k]);
  const failed = reasons(false), missing = reasons(null);
  const status = failed.length ? 'FAIL' : missing.length ? 'NOT_TESTED' : 'PASS';
  const reason = [...failed, ...missing.map(s => 'Chưa đo được · ' + s)].join(' · ');
  return { status, reason, checks, ratios };
}

async function resultState(page, cell) {
  const state = await page.evaluate(selector => {
    const root = document.querySelector(selector);
    const { theme, surfaceMode } = document.documentElement.dataset;
    return { width: innerWidth, height: innerHeight, dpr: devicePixelRatio, theme, surfaceMode,
      visible: document.visibilityState === 'visible' && !!root?.getClientRects().length && !document.querySelector('dialog[open]'),
      top: root?.scrollTop, left: root?.scrollLeft };
  }, results);
  const prefs = themes[cell.theme];
  need(state.visible && state.theme === prefs.colorScheme &&
    (state.theme === 'light' || state.surfaceMode === prefs.surfaceMode) &&
    state.width === cell.target.width && state.height === cell.target.height && state.dpr > 0, 'Trạng thái');
  if (cell.viewport) need(JSON.stringify(cell.viewport) === JSON.stringify(state), 'Màn Kết quả thay đổi');
  return state;
}

async function measure(page, c, cell, stage) {
  stage('Ổn định phông chữ, theme và viewport Kết quả');
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  cell.viewport = await resultState(page, cell);
  stage('Chụp viewport đầu theo CSS px');
  const png = await page.screenshot({ type: 'png', scale: 'css', fullPage: false });
  const { width, height } = PNG.sync.read(png);
  cell.pngSize = { width, height };
  need(width === cell.target.width && height === cell.target.height, 'Kích thước PNG');
  cell.png = c.shot(cell.id,png);
  stage('Đọc bảng, vị trí và màu trước cuộn');
  await resultState(page,cell);
  cell.dom = await page.locator(results).evaluate(readDOM);
  await resultState(page,cell);
  Object.assign(cell,assess(cell.dom));
}

// Mỗi ô dùng bản sao seed riêng vì nộp bài sẽ thay đổi lịch sử học.
export async function runRm08Win(c,run,withSeed) {
  const report = c.result.rm08 = { cells:matrix(), axe:{ status:'NOT_TESTED', reason:'Chưa tích hợp quét axe của #172' } };
  for (const cell of report.cells) {
    checkRun(run);
    let plan, owns;
    const stage = label => { checkRun(run); cell.stage = label; };
    try {
      await withSeed(async page => {
        const cdp = await page.context().newCDPSession(page);
        page.setDefaultTimeout(12000);
        try {
          stage('Chọn theme và kích thước');
          await configure(page,cdp,cell,owns);
          cell.answers = await submit(page,plan,stage);
          await measure(page,c,cell,stage);
        } finally { await cdp.detach(); }
      },(work,ownsProfile) => {
        owns = ownsProfile;
        plan = planFromFixture(work);
        if (owns) fs.writeFileSync(plain(path.join(work,'data/ui-prefs.json')),
          JSON.stringify({ version:1, webview2LegacyMigration:'empty', ...themes[cell.theme] }),{ flag:'wx' });
      });
    } catch (e) {
      cell.reason = clean(e);
      if (!(e instanceof Missing) && e.name !== 'TimeoutError') throw e;
    } finally { c.step(cell.id,{ status:cell.status, reason:cell.reason }); }
  }
  if (report.cells.some(cell => cell.status === 'FAIL')) return true;
  need(report.cells.every(cell => cell.status === 'PASS'),'RM08 thiếu bằng chứng Windows · xem rm08.cells');
  return false;
}
