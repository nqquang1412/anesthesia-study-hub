import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { chromium } from 'playwright-core';
import { checkPortFlag, freePort, launchOptions, tauriPage, waitForTauri, withCdpPolicy } from '../shared/cdp.mjs';
import { artifacts, checkRun, command, delay, Missing, need, ps, qa, seed, seedHash, sha256, plain, themes, clean } from '../shared/common.mjs';
import { checkPdfium } from './qa-exe.mjs';
import { osceNavRx } from '../shared/measure.mjs';
import { runRm08Win } from './rm08-win.mjs';

export const exeHash = '3cf264971d1fec886411ccd2f73bf3d36c5c13aa06aae3d9df79bef21ea85e33';
export function marker(dir, expected, expectedHash = exeHash) {
  const raw = fs.readFileSync(plain(path.join(dir, 'ash-project-root.txt')), 'utf8');
  need(!raw.startsWith('\ufeff') && raw.trim() === path.resolve(expected), 'Marker không trỏ đúng hồ sơ QA');
  plain(expected);
  need(sha256(plain(path.join(dir, 'ash-app.exe'))) === expectedHash, 'Sai SHA-256 EXE QA');
  checkPdfium(dir);
}

const workRoot = path.resolve(artifacts, 'qa-work');
function checkWork(work) {
  need(path.dirname(path.resolve(work)) === workRoot && /^rm00-[0-9a-f-]{36}$/.test(path.basename(work)),
    'DB phải thuộc bản sao riêng của lượt QA');
  plain(work);
}

export function cleanupWorkDir(work, { env = process.env, rm = fs.rmSync } = {}) {
  if (!work || env?.ASH_QA_KEEP_WORK === '1') return false;
  checkWork(work);
  try {
    rm(plain(work), { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    return true;
  } catch {
    return false;
  }
}

export function prepare(build, empty = false, stage = () => {}) {
  marker(build?.dir ?? qa + '/app', qa + '/qa-root', build?.exeSha256);
  need(sha256(plain(seed)) === seedHash, 'Sai SHA-256 seed');
  const id = randomUUID();
  const work = plain(path.join(workRoot, 'rm00-' + id));
  fs.mkdirSync(workRoot, { recursive: true });
  ps('windows/prepare.ps1', id, ...(build ? ['-Build', path.basename(build.dir), '-Version', build.version] : []),
    ...(empty ? ['-EmptyStore'] : []));
  marker(work, work, build?.exeSha256);
  const db = plain(path.join(work, 'data/db/anesthesia.sqlite'));
  if (empty) {
    const before = { db: fs.existsSync(db), backups: fs.existsSync(plain(path.join(work, 'data/backups'))) };
    stage('Xác minh kho trước khởi chạy', before);
    need(!before.db && !before.backups, 'Cần kho mới chưa có DB và bản sao lưu');
  } else need(fs.statSync(db).isFile(), 'Thiếu DB seed');
  return work;
}

export const desktopNavSelector = 'header.top-nav nav';
export const desktopNavButton = (p, name) => {
  const labels = name === 'Hôm nay' || name === 'Tổng quan' ? ['Hôm nay', 'Tổng quan']
    : name === 'Thư viện' || name === 'Thư viện PDF' ? ['Thư viện', 'Thư viện PDF']
    : [name];
  return p.locator(labels.flatMap(l => [
    `header.top-nav button[aria-label="${l}"]`,
    `header.top-nav button[aria-label^="${l}, "]`,
    `header.top-nav button[aria-label^="${l} "]`,
    `header.top-nav button[aria-label$=", ${l}"]`,
  ]).join(', ')).first();
};

export async function waitDesktopNavReady(page) {
  await page.locator(desktopNavSelector).waitFor();
  need((await page.locator('aside.sidebar').count()) === 0, 'Còn sót aside.sidebar trong DOM');
}

// T55: ZIP có sẵn khi chưa có DB khiến ứng dụng vào cứu hộ (missing_live_database).
// Như stageBackup trên AVD, chỉ đặt ZIP sau khi ứng dụng tự khởi tạo kho.
export async function stageEmptyBackup(page, work, stage) {
  checkWork(work);
  // Màn cứu hộ thay toàn bộ AppShell, nên không chờ hết hạn khi đã thấy nó.
  const readyScreen = page.locator(`${desktopNavSelector}, [data-testid="app-rescue-mode"]`);
  stage('Chờ thanh điều hướng', { timeoutMs: 6500 });
  await readyScreen.waitFor().catch(e => { if (e.name !== 'TimeoutError') throw e; });
  const nav = await page.locator(desktopNavSelector).isVisible();
  const rescue = await page.getByTestId('app-rescue-mode').isVisible();
  const sidebarLoc = page.locator('aside.sidebar');
  if (typeof sidebarLoc.count === 'function') {
    need((await sidebarLoc.count()) === 0, 'Còn sót aside.sidebar trong DOM');
  }
  const db = plain(path.join(work, 'data/db/anesthesia.sqlite'));
  const ready = fs.statSync(db, { throwIfNoEntry: false })?.isFile() === true;
  stage('Kiểm tra kho sau khởi chạy', { nav, rescue, db: ready });
  need(nav && !rescue, 'Không vào được kho trống');
  need(ready, 'Ứng dụng chưa tạo DB');
  const zip = plain(path.join(work, 'data/backups', path.basename(seed)));
  stage('Đặt ZIP nội bộ', { zip: fs.existsSync(zip) });
  fs.copyFileSync(plain(seed), zip, fs.constants.COPYFILE_EXCL);
  const matches = sha256(zip) === seedHash;
  stage('Kiểm SHA-256 của ZIP', { matches });
  need(matches, 'Sai SHA-256 ZIP nội bộ');
}

export function lastReview(work, kind = null, question = null) {
  checkWork(work);
  const db = 'anesthesia.sqlite';
  const copy = fs.mkdtempSync(path.join(work, 'snapshot-'));
  for (const suffix of ['', '-wal', '-shm']) {
    const src = plain(path.join(work, 'data/db', db + suffix));
    if (!suffix || fs.existsSync(src)) fs.copyFileSync(src, path.join(copy, db + suffix));
  }
  const con = new DatabaseSync(path.join(copy, db), { readOnly: true });
  try {
    con.exec('PRAGMA query_only = ON');
    need(con.prepare('PRAGMA user_version').get().user_version === 1, 'Sai Schema v1');
    const row = con.prepare(`SELECT l.rowid AS seq, prior.rowid AS supersedes,
      q.external_id AS question, c.card_kind AS kind,
      l.rating, l.rating_source AS source, l.state_before AS prior, l.state_after AS state,
      l.scheduled_days AS days, c.scheduled_days AS cardDays, c.due_epoch_ms AS due,
      l.review_epoch_ms AS reviewed, l.due_epoch_ms_after AS logDue,
      (l.due_epoch_ms_after-l.review_epoch_ms)/60000.0 AS minutes
      FROM srs_review_logs l JOIN srs_cards c ON c.card_id=l.card_id
      LEFT JOIN questions q ON q.id=c.question_id
      LEFT JOIN srs_review_logs prior ON prior.id=l.supersedes_log_id
      WHERE (? IS NULL OR c.card_kind=?) AND (? IS NULL OR q.external_id=?)
        AND NOT EXISTS (SELECT 1 FROM srs_review_logs newer WHERE newer.supersedes_log_id=l.id)
      ORDER BY l.rowid DESC LIMIT 1`).get(kind, kind, question, question);
    return need(row, 'Không có review log');
  } finally { con.close(); }
}

export function probe(...args) {
  try { return JSON.parse(ps('windows/probe.ps1', ...args)); }
  catch (e) { throw new Error(`Đo môi trường Windows · ${clean(e)}`, { cause: e }); }
}

export async function windows(c, run, blocked, build) {
  const withSeed = (visit, beforeLaunch) => withWindowsSeed(c, run, blocked, build, visit, { beforeLaunch });
  const { result: r } = c;
  if (r.id === 'RM08') return runRm08Win(c,run,withSeed);
  const bug = r.id === 'Matrix' ? await captureMatrix(c, run, withSeed)
    : await withSeed(({ V2: enter, V5: fsrs, 'H-020': pointer })[r.id]);
  if (r.id === 'Matrix' || r.id === 'H-020') acceptDesktop(r);
  return bug;
}

// Lưu cả ba lần khởi chạy Matrix. Một lần báo coarse cũng loại mẫu nghiệm thu.
export function acceptDesktop(r) {
  const samples = r.pointerSamples ?? [];
  need(samples.length && samples.every(s => Number.isInteger(s.SM_DIGITIZER) && typeof s.anyCoarse === 'boolean'),
    'Thiếu số đo digitizer hoặc any-pointer:coarse');
  r.collection = { status: 'PASS', images: r.images.length };
  const reported = samples.find(s => s.SM_DIGITIZER !== 0 || s.anyCoarse);
  if (!reported) return;
  const { SM_DIGITIZER: flags, SM_MAXIMUMTOUCHES: touches, anyCoarse } = reported;
  // Hồ sơ máy chạy QA do PO xác nhận (Parsec/MuMu). Vẫn loại khỏi PC không cảm ứng.
  r.env.profile = flags === 193 && touches === 10 ? 'desktop-virtual-digitizer' : 'digitizer-reported';
  throw new Missing('máy báo digitizer: SM_DIGITIZER=' + flags + ', SM_MAXIMUMTOUCHES=' + touches +
    ', any-pointer:coarse=' + anyCoarse + ' · ' + r.env.profile);
}

function pointerSample(r, anyCoarse) {
  const { SM_DIGITIZER, SM_MAXIMUMTOUCHES } = r.env;
  (r.pointerSamples ??= []).push({ SM_DIGITIZER, SM_MAXIMUMTOUCHES, anyCoarse });
}

export function ownsWebviewProfile(exe) {
  return fs.readFileSync(exe).includes('legacy-prefs');
}

export async function withWindowsSeed(c, run, blocked, build, visit, { empty = false, stage = () => {}, beforeLaunch } = {}) {
  const { result: r } = c;
  const isolated = r.axe || r.id === 'Capture';
  checkRun(run);
  Object.assign(r.env, probe(), { input: 'Win32 thật · chưa khởi chạy WebView' });
  const initial = { SM_DIGITIZER:r.env.SM_DIGITIZER, SM_MAXIMUMTOUCHES:r.env.SM_MAXIMUMTOUCHES };
  if (r.id === 'H-020') r.hybrid = { status: 'NOT_TESTED', reason: 'Thiếu mẫu máy lai thật trước RM-44' };
  c.step('Win32 trước khởi chạy', { digitizer: r.env.SM_DIGITIZER, touches: r.env.SM_MAXIMUMTOUCHES });
  if (r.id === 'H-006') throw new Missing('Lượt này chỉ ghi thông số Win32. Đối chiếu phép đo màn vật lý riêng của RM-06 (#144)');
  if (blocked) throw new Missing(blocked);
  stage('Kiểm tra cổng CDP', { port: build?.port });
  const port = await freePort(build?.port, !build);
  stage('Tạo kho trống', { port });
  const work = prepare(build, empty, stage);
  let child, browser;
  try {
    // Chỉ ghi UUID của bản sao QA để nhận diện đúng hồ sơ tạm sau khi đóng EXE.
    if (r.id === 'Capture') (run.profiles ??= []).push(path.basename(work));
    const exe = path.join(work, 'ash-app.exe');
    // Bản có #123 (chuỗi `legacy-prefs` trong EXE) tự quản profile tại data/webview: không ép WEBVIEW2_USER_DATA_FOLDER.
    const ownsProfile = ownsWebviewProfile(exe);
    if (isolated && ownsProfile) {
      // Đánh dấu hồ sơ mới để WebView2 bỏ qua bước tìm tùy chọn cũ của người dùng.
      fs.writeFileSync(plain(path.join(work, 'data/ui-prefs.json')),
        JSON.stringify({ version: 1, webview2LegacyMigration: 'empty' }), { flag: 'wx' });
    }
    beforeLaunch?.(work, ownsProfile);
    const profile = ownsProfile ? path.join(work, 'data', 'webview') : path.join(work, 'webview');
    c.step('Đã kiểm tra bản sao EXE, PDFium, marker và seed', { port, ...(empty && { empty: true }) });
    const viaPolicy = r.cdpMethod === 'policy-hkcu';
    const launch = async () => {
      stage('Khởi chạy EXE QA', { ownsProfile });
      child = spawn(exe, [], launchOptions(work, ownsProfile ? null : profile, port, process.env, r.cdpMethod));
      await once(child, 'spawn');
      stage('Kiểm tra WebView2 con', { port });
      const status = ps('windows/probe.ps1', '-CheckPort', '-AppId', child.pid, '-Port', port, '-Exe', exe);
      checkPortFlag(status, r.cdpMethod);
    };
    if (viaPolicy) await withCdpPolicy(port, launch);
    else await launch();
    c.step('WebView2 con có đúng --remote-debugging-port', { port });
    const url = `http://127.0.0.1:${port}`;
    stage('Chờ WebView Tauri', { port });
    await waitForTauri(child, port);
    c.step('CDP /json/list có WebView Tauri', { port });
    stage('Xác minh PID, listener và profile', { port, ownsProfile });
    Object.assign(r.env, probe('-AppId', child.pid, '-Port', port, '-Exe', exe, '-Profile', profile));
    stage('Kiểm tra marker và EXE', { port });
    marker(work, work, build?.exeSha256);
    stage('Kết nối CDP', { port, timeoutMs: 10000 });
    browser = await chromium.connectOverCDP(url, { timeout: 10000 });
    const pages = browser.contexts().flatMap(ctx => ctx.pages()).filter(p => tauriPage(p.url()));
    stage('Chọn trang Tauri', { pages: pages.length });
    need(pages.length === 1, 'Không xác định được đúng WebView Tauri');
    const page = pages[0];
    page.setDefaultTimeout(6500);
    if (empty) await stageEmptyBackup(page, work, stage);
    else await waitDesktopNavReady(page);
    stage('Đọc viewport và theme', { pages: pages.length });
    Object.assign(r.env, await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio })),
      { theme: await theme(page), build: build?.version ?? '0.3.0', exeHash: build?.exeSha256 ?? exeHash,
        seedHash, input: 'PC thật · chuột và phím CDP, media mặc định' });
    c.step(empty ? 'Đã khởi tạo DB mới và kiểm ZIP nội bộ' : 'Đúng tiến trình, marker, WebView và seed QA');
    if (r.id === 'Matrix' || r.id === 'H-020') {
      const coarse = await page.evaluate(() => matchMedia('(any-pointer:coarse)').matches);
      if (initial.SM_DIGITIZER !== r.env.SM_DIGITIZER) {
        (r.pointerSamples ??= []).push({ ...initial, anyCoarse:coarse });
      }
      pointerSample(r, coarse);
    }
    return await visit(page, c, work, run, { pid: child.pid, initial });
  } finally {
    let closedCleanly = false;
    if (isolated) {
      try {
        await closeWindowsQA(browser, child);
        closedCleanly = true;
      } catch {
        run.cleanupError = 'Không xác nhận được đã đóng WebView2 và cây tiến trình EXE QA';
        stage('Đóng WebView2 và EXE QA', { closed: false });
        throw new Error(run.cleanupError);
      }
    } else {
      await browser?.close().catch(() => {});
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill();
        await exited;
      }
      closedCleanly = true;
    }
    if (closedCleanly) {
      cleanupWorkDir(work);
    }
  }
}

export async function closeWindowsQA(browser, child, kill = command) {
  const timeout = async (promise, ms) => {
    let timer;
    try {
      await Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Hết hạn dọn tiến trình QA')), ms);
      })]);
    } finally { clearTimeout(timer); }
  };
  try {
    if (browser) await timeout(browser.close(), 5000);
  } finally {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      try { kill('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { timeout: 8000 }); }
      catch (e) {
        child.kill();
        await timeout(exited, 10000);
        throw e;
      }
      await timeout(exited, 10000);
    }
  }
}

const byRole = role => (p, name) => p.getByRole(role, { name, exact: typeof name === 'string' }).first();
const button = byRole('button');
const radio = byRole('radio');
async function click(loc, ms = 500) { await loc.click(); await delay(ms); }
export const nav = (p, name) => click(desktopNavButton(p, name), 750);
export async function openDesktopOsce(p) {
  await click(p.locator(desktopNavSelector).getByRole('button', { name: osceNavRx }), 750);
  // Tab "Lưu đồ OSCE" bị ẩn khi đã có mục riêng trên thanh điều hướng.
  return p.locator('main input[aria-label="Tìm trong Lưu đồ OSCE"]');
}
const shot = async (p, c, id) => c.shot(id, await p.screenshot());
const theme = p => p.evaluate(() => {
  const d = document.documentElement.dataset;
  return d.theme === 'light' ? 'ivory' : d.theme === 'dark' ? (d.surfaceMode === 'uniform' ? 'obsidian' : 'hybrid') : null;
});

async function setup(p) {
  await nav(p, 'Bàn học');
  for (const label of ['Về Thiết lập', 'Thiết lập']) {
    if (await button(p, label).isVisible()) {
      await click(button(p, label));
      // RM-01 mở hộp xác nhận "Rời phiên Gia sư?" khi rời phiên đang có tiến độ.
      const dialog = p.locator('dialog[open]').filter({ hasText: 'Rời phiên Gia sư?' }).first();
      const confirm = dialog.getByRole('button', { name: 'Về thiết lập', exact: true }).first();
      if (await confirm.isVisible()) await click(confirm);
      break;
    }
  }
  const tutor = p.getByText('Gia sư', { exact: true }).first();
  if (await tutor.isVisible()) await click(tutor);
  await button(p, 'Bắt đầu phiên Gia sư').waitFor();
}
async function session(p) {
  await setup(p);
  await click(button(p, 'Bắt đầu phiên Gia sư'), 1000);
  await p.locator('button.option-btn:enabled').first().waitFor();
}
export async function palette(p, open) {
  await p.keyboard.press('Control+k');
  await p.locator('dialog[open] input').first().fill(open ? 'Bệnh nhân nam 58 tuổi' : 'propofol');
  const hits = p.locator('dialog[open] [role=option]');
  if (open) await click(hits.filter({ hasText: /QA-Q001|58 tuổi/ }).first(), 1100);
  else { await hits.first().waitFor(); await delay(500); }
}
async function review(p) {
  await nav(p, 'Thẻ ghi nhớ');
  await click(radio(p, /^Ôn tập/));
  await button(p, /Hiện đáp án/).waitFor();
}

const state = p => p.evaluate(() => {
  const el = document.activeElement;
  const opts = [...document.querySelectorAll('button.option-btn')];
  return {
    focus: el.tagName + '.' + (el.classList[0] || '') + ' ' + (el.closest('header.top-nav, aside') ? el.ariaLabel : ''),
    visible: el.matches(':focus-visible'),
    section: document.querySelector('header.top-nav button[aria-current=page]')?.ariaLabel,
    selected: opts.findIndex(o => o.ariaChecked === 'true'),
    count: opts.length, submitted: opts.length > 0 && opts.every(o => o.disabled),
  };
});

const isWorkbenchSection = section =>
  typeof section === 'string' && /^Bàn học(?:$|\s+\d+\+?(?:,\s*\d+)?\s+đến hạn$)/.test(section);

export function negativeEnterStatus(start, end, event, kind) {
  const ime = kind !== 'unselected';
  const composing = kind === 'ime-composing';
  if (!event || event.key !== 'Enter' || event.trusted !== !composing ||
      event.isComposing !== composing || event.keyCode !== (kind === 'ime-229' ? 229 : 13) ||
      !start.count || start.submitted || !isWorkbenchSection(start.section) ||
      (ime ? start.selected !== 0 || !start.focus?.startsWith('BODY.') : start.selected !== -1) ||
      !end.section) return 'NOT_TESTED';
  const sameSection = isWorkbenchSection(start.section) ? isWorkbenchSection(end.section) : end.section === start.section;
  if (end.submitted || !sameSection) return 'PRODUCT_BUG_REPRODUCED';
  return end.count === start.count && end.selected === start.selected ? 'PASS' : 'NOT_TESTED';
}

export async function sendImeEnter(page) {
  const session = await page.context().newCDPSession(page);
  const key = { key:'Enter', code:'Enter', windowsVirtualKeyCode:229, nativeVirtualKeyCode:229 };
  try {
    await session.send('Input.dispatchKeyEvent',{ type:'rawKeyDown', ...key });
    await session.send('Input.dispatchKeyEvent',{ type:'keyUp', ...key });
  } finally { await session.detach(); }
}

async function negativeEnter(p, c, mode, kind) {
  const name = mode + '-' + kind;
  const start = await state(p);
  const t = performance.now();
  // Ghi đúng sự kiện tới trang, phân biệt phím CDP và ca mô phỏng trong DOM.
  await p.evaluate(() => {
    window.__ashQaEnter = e => {
      window.__ashQaEnterSample = { trusted:e.isTrusted, key:e.key === 'Enter' ? 'Enter' : null,
        keyCode:e.keyCode, isComposing:e.isComposing };
    };
    window.addEventListener('keydown',window.__ashQaEnter,{ capture:true, once:true });
  });
  let event, error;
  try {
    if (kind === 'ime-229') await sendImeEnter(p);
    else if (kind === 'ime-composing') {
      // Không phát compositionstart vì cờ riêng của ứng dụng sẽ che nhánh isComposing.
      await p.evaluate(() => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {
        key:'Enter', code:'Enter', keyCode:13, isComposing:true, bubbles:true, cancelable:true,
      })));
    } else await p.keyboard.press('Enter');
    await delay(350);
  } catch (e) { error = clean(e); }
  finally {
    event = await p.evaluate(() => {
      window.removeEventListener('keydown',window.__ashQaEnter,true);
      const sample = window.__ashQaEnterSample ?? null;
      delete window.__ashQaEnterSample;
      delete window.__ashQaEnter;
      return sample;
    });
  }
  const end = await state(p);
  const status = error ? 'NOT_TESTED' : negativeEnterStatus(start,end,event,kind);
  c.step(name,{ start, event, end, source:kind === 'ime-composing' ? 'synthetic-dom' : 'cdp',
    ms:Math.round(performance.now()-t), status,
    ...(status === 'NOT_TESTED' && { reason:error || 'Chưa xác minh được keydown hoặc trạng thái câu hỏi' }) });
  await shot(p,c,name);
  return status;
}

async function imeEnter(p, c, mode, kind) {
  // Tránh click mặc định của button. Mỗi ca trả focus cho chính phần tử cũ kể cả khi CDP lỗi.
  const previous = await p.evaluateHandle(() => {
    const el = document.activeElement;
    el.blur();
    return el;
  });
  try { return await negativeEnter(p,c,mode,kind); }
  finally {
    try { await previous.evaluate(el => { if (el.isConnected) el.focus({ preventScroll:true }); }); }
    finally { await previous.dispose(); }
  }
}

async function startEnter(p, mode) {
  if (mode === 'palette') {
    await nav(p, 'Hôm nay');
    await palette(p, true);
  } else {
    await session(p);
    await nav(p, 'Bàn học');
    if (mode === 'body') await p.evaluate(() => document.activeElement.blur());
  }
  const start = await state(p);
  need(start.count && start.selected === -1 && !start.submitted && isWorkbenchSection(start.section), 'Thiếu câu chưa chọn đáp án');
  need(mode !== 'body' || start.focus.startsWith('BODY'), 'Đối chứng chưa focus BODY');
  // Audit: focus nằm trên nút điều hướng. Sau RM-05 (#133) điều hướng/palette đưa focus về <main>;
  // chấp nhận cả hai, `start.focus` ghi lại trạng thái thực tế.
  need(mode === 'body' || start.focus.startsWith('MAIN') ||
    (mode === 'sidebar' ? start.focus.includes('Bàn học') : /Hôm nay|Tổng quan/.test(start.focus)),
    'Focus khác điều kiện của audit');
  return start;
}

// AC 005 (07_CONFIRMED_FINDINGS.md, dòng 97 · RM-05). Đo trong WebView, không cộng thời gian CDP.
export function positiveEnterStatus(start, end, event, ms) {
  const sameSection = isWorkbenchSection(start.section) ? isWorkbenchSection(end.section) : end.section === start.section;
  if (!event?.trusted || event.key !== 'Enter' || event.isComposing !== false || event.keyCode !== 13 ||
      !event.sameFocus || !end.section || (!end.count && sameSection)) return 'NOT_TESTED';
  if (!end.submitted || !sameSection) return 'PRODUCT_BUG_REPRODUCED';
  if (!Number.isFinite(ms) || ms < 0) return 'NOT_TESTED';
  return ms > 200 ? 'PRODUCT_BUG_REPRODUCED' : 'PASS';
}

async function measureEnter(p, ready) {
  await p.evaluate(expectedFocus => {
    const focused = document.activeElement;
    const sample = { event:null, ms:null };
    const capture = e => {
      const t = performance.now();
      const el = document.activeElement;
      const focus = el.tagName + '.' + (el.classList[0] || '') + ' ' + (el.closest('header.top-nav, aside') ? el.ariaLabel : '');
      sample.event = { trusted:e.isTrusted, key:e.key === 'Enter' ? 'Enter' : null,
        keyCode:e.keyCode, isComposing:e.isComposing, focus, sameFocus:el === focused && focus === expectedFocus };
      const observer = new MutationObserver(() => {
        const options = [...document.querySelectorAll('button.option-btn')];
        if (options.length && options.every(o => o.disabled)) {
          sample.ms = performance.now() - t;
          observer.disconnect();
        }
      });
      sample.observer = observer;
      observer.observe(document.body, { subtree:true, childList:true, attributes:true, attributeFilter:['disabled'] });
    };
    window.__ashQaMeasure = { sample, capture };
    window.addEventListener('keydown',capture,{ capture:true, once:true });
  },ready.focus);
  let measurement;
  try {
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => window.__ashQaMeasure.sample.ms !== null, null, { timeout:2000 })
      .catch(e => { if (e.name !== 'TimeoutError') throw e; });
  } finally {
    measurement = await p.evaluate(() => {
      const { sample, capture } = window.__ashQaMeasure;
      window.removeEventListener('keydown',capture,true);
      sample.observer?.disconnect();
      delete window.__ashQaMeasure;
      return { event:sample.event, ms:sample.ms };
    });
  }
  return measurement;
}

export async function enter(p, c) {
  let bug = false;
  let missing = false;
  const modes = ['sidebar', 'palette', 'body'];
  // Chạy trọn V2 gốc trước khi ca âm có thể đổi focus hoặc nộp câu hỏi.
  for (const mode of modes) {
    const start = await startEnter(p,mode);
    await shot(p, c, mode + '-before');
    await p.keyboard.press('1');
    await delay(350);
    const selected = await state(p);
    need(selected.selected === 0 && !selected.submitted, 'Phím 1 chưa chọn A');
    const ready = await state(p);
    need(ready.selected === 0 && !ready.submitted && ready.section === start.section &&
      ready.focus === selected.focus, 'Mất trạng thái trước Enter đối chứng');
    const { event, ms } = await measureEnter(p,ready);
    await delay(350);
    const end = await state(p);
    const status = positiveEnterStatus(start,end,event,ms);
    c.step(mode, { start, selected, ready, event, end, ms, timeout:ms === null, status });
    await shot(p, c, mode + '-after');
    bug ||= status === 'PRODUCT_BUG_REPRODUCED';
    missing ||= status === 'NOT_TESTED';
  }
  for (const mode of modes) {
    await startEnter(p,mode);
    const unselected = await negativeEnter(p,c,mode,'unselected');
    if (unselected === 'PRODUCT_BUG_REPRODUCED') { bug = true; continue; }
    missing ||= unselected === 'NOT_TESTED';
    await p.keyboard.press('1');
    await delay(350);
    for (const kind of ['ime-229','ime-composing']) {
      const status = await imeEnter(p,c,mode,kind);
      if (status === 'PRODUCT_BUG_REPRODUCED') { bug = true; break; }
      missing ||= status === 'NOT_TESTED';
    }
  }
  need(bug || !missing, 'Thiếu bằng chứng Enter · xem steps');
  return bug;
}

async function pointer(p, c) {
  await session(p);
  for (const mode of ['before', 'after']) {
    if (mode === 'after') { await p.keyboard.press('1'); await delay(450); }
    const data = await p.evaluate(() => {
      const mq = ['pointer:coarse','pointer:fine','any-pointer:coarse','any-pointer:fine','hover:hover',
        'hover:none','any-hover:hover','any-hover:none'];
      const keys = [...document.querySelectorAll('.keycap,.touch-hide-hint,.fsrs-key-prefix,.fsrs-dock-prefix')];
      const visible = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
      return {
        media: Object.fromEntries(mq.map(k => [k, matchMedia('(' + k + ')').matches])),
        keycapCount: keys.length, keycapVisible: keys.filter(visible).map(e => e.textContent.trim().slice(0, 12)),
        buttons: [...document.querySelectorAll('button')].filter(visible).map(b => {
          const { width, height } = b.getBoundingClientRect();
          return { className: b.classList[0], width, height };
        }),
      };
    });
    need(data.buttons.length && (mode === 'before' || (await state(p)).selected === 0), 'Thiếu phép đo bàn phím');
    pointerSample(c.result, data.media['any-pointer:coarse']);
    c.step(mode, data);
    await shot(p, c, mode);
  }
  return false;
}

const ratings = ['Lại', 'Khó', 'Tốt', 'Dễ'];
const minutesPerUnit = { phút: 1, giờ: 60, ngày: 1440, tháng: 30 * 1440, năm: 365 * 1440 };

export function matches(label, row, tolerance = 0) {
  const m = label.match(/(?:^|\s)(\d+)\s*(phút|giờ|ngày|tháng|năm)$/);
  need(m, 'Thiếu khoảng ôn hoặc không đọc được đơn vị FSRS');
  const rounded = Math.round(row.minutes / minutesPerUnit[m[2]]);
  return Math.abs(rounded - Number(m[1])) <= tolerance &&
    row.due === row.logDue && row.days === row.cardDays;
}

export function matchesStatus(status, row) {
  if (status?.state !== 'idle' || !status.text || row.due !== row.logDue || row.days !== row.cardDays) return false;
  const due = new Date(row.due);
  const date = due.toLocaleDateString('vi-VN', {
    weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric',
  });
  const schedule = row.cardDays > 0
    ? `${row.cardDays} ngày — ${date}`
    : `10 phút — ${due.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}, ${date}`;
  const prefix = row.source === 'auto' ? 'Đã lưu (tự chấm)' : 'Đã lưu';
  const expected = `${prefix}: ${ratings[row.rating - 1]}, ôn lại sau ${schedule}`;
  return row.minutes === (row.cardDays ? row.cardDays * 1440 : 10) &&
    status.text.toLocaleLowerCase('vi-VN') === expected.toLocaleLowerCase('vi-VN');
}

async function tutorQuestion(p, c, tag, question) {
  await setup(p);
  await radio(p, 'Bộ lọc').click();
  await radio(p.getByRole('radiogroup', { name: 'Số lượng câu' }), 'Tất cả').click();
  await button(p, 'Bắt đầu phiên Gia sư').click();
  const visited = await seekTutorQuestion(p, question);
  c.step(tag + '-question', { question, visited });
  await submitTutorAnswer(p, p.locator(`.study-desk[data-question-code="${question}"]`));
}

export async function seekTutorQuestion(p, question) {
  const desk = p.locator('.study-desk[data-question-code]');
  const next = button(p.locator('footer.workbench-action-bar'), 'Câu tiếp');
  const visited = [];
  for (;;) {
    await desk.waitFor();
    const id = ((await desk.getAttribute('data-question-code')) ?? '').trim();
    need(/^QA-Q\d+$/.test(id) && !visited.includes(id), `Mã câu không hợp lệ hoặc lặp khi tìm ${question}`);
    visited.push(id);
    if (id === question) return visited;
    if (await next.isVisible()) {
      await next.click();
    } else {
      // Gia sư ẩn Câu tiếp khi chưa trả lời. Duyệt tuần tự, không chấm các câu đi qua.
      const picker = p.locator('.workbench-subbar select.study-qpick');
      const ordinal = visited.length + 1;
      const missing = `Không tới được câu ${ordinal}, thiếu ${question}`;
      if (await picker.isVisible()) {
        need(await picker.inputValue() === String(ordinal - 1), 'Sai vị trí Gia sư');
        need(await picker.locator(`option[value="${ordinal}"]`).count() === 1, missing);
        await picker.selectOption(String(ordinal));
      } else {
        const strip = p.locator('.workbench-subbar .study-qs');
        need(await strip.locator(`button.study-qs-btn[aria-current="step"][aria-label^="Câu ${ordinal - 1}:"]`).isVisible(),
          'Sai vị trí Gia sư');
        const jump = strip.locator(`button.study-qs-btn[aria-label^="Câu ${ordinal}:"], ` +
          `button.study-qs-gap[aria-label="Tới nhóm câu sau (câu ${ordinal})"]`);
        need(await jump.isVisible(), missing);
        await jump.click();
      }
    }
    await p.locator(`.study-desk[data-question-code="${id}"]`).waitFor({ state: 'hidden' });
  }
}

async function submitTutorAnswer(p, question = p) {
  await question.locator('button.option-btn:enabled').first().click();
  if (question !== p) need(await question.isVisible(), 'Đã đổi câu trước khi kiểm tra');
  await button(p, /^Kiểm tra$/).click();
}

async function labels(buttons) {
  const list = await buttons.evaluateAll(nodes => nodes.map(b => {
    const spans = b.querySelectorAll(':scope > span');
    const name = (spans[0]?.innerText ?? '').replace(/^\s*[1-4]?\s*·?\s*/, '').trim();
    const interval = spans[1]?.checkVisibility({ visibilityProperty: true }) ? spans[1].innerText.trim() : '';
    return { name, label: (name + ' ' + interval).trim(), pressed: b.getAttribute('aria-pressed') === 'true' };
  }));
  need(list.length === 4 && ratings.every(name => list.some(b => b.name === name)), 'Thiếu bốn mức FSRS');
  return {
    labels: ratings.map(name => list.find(b => b.name === name).label),
    pressed: list.filter(b => b.pressed).map(b => b.name),
  };
}

async function fsrs(p, c, work, run) {
  let prev = lastReview(work);
  let bug = false;
  const read = (kind, question, rating) => {
    const r = lastReview(work, kind, question);
    need(r.seq > prev.seq && (!rating || r.rating === rating), 'Thiếu review log mới khớp thao tác');
    if (kind === 'qbank' && rating) {
      need(r.source === 'user_override' && r.supersedes === prev.seq && r.reviewed === prev.reviewed,
        'Log đổi mức không thay thế đúng lượt ôn');
    } else need(r.source === (rating ? 'manual' : 'auto'), 'Sai nguồn review log');
    prev = r;
    return r;
  };
  const dock = p.locator('footer.workbench-action-bar');
  const group = dock.getByRole('group').filter({ has: p.locator('button.rate-btn') });
  const buttons = group.locator('button.rate-btn');
  const line = dock.getByTestId('fsrs-saved-status');
  // Bản RM-04 vẫn phải kiểm tra trạng thái nếu dòng này biến mất hoàn toàn.
  let requireStatus = run.refSha?.startsWith('b9a98e9') ?? false;
  const captureDock = async name => {
    await group.locator('button.rate-btn:enabled').first().waitFor();
    const bar = await labels(buttons);
    const status = await line.isVisible() ? {
      text: (await line.innerText()).replace(/\s+/g, ' ').trim(),
      state: await line.getAttribute('data-state'),
    } : null;
    requireStatus ||= (await line.count()) > 0;
    c.shot(name, await dock.screenshot());
    if (status && status.state !== 'idle') {
      c.step(name, { ...bar, status });
      throw new Missing(`Không xác nhận được lịch đã lưu · ${status.state}`);
    }
    return { ...bar, status };
  };

  // ZIP có QA-Q001 ở relearning. Chỉ thay đổi qua UI trên hồ sơ riêng.
  for (const [tag, question] of [['warmup', 'QA-Q001'], ['review', 'QA-Q001'], ['learning', 'QA-Q007']]) {
    await tutorQuestion(p, c, tag, question);
    let bar = await captureDock(tag + '-auto');
    const auto = read('qbank', question);
    const autoStatus = requireStatus ? matchesStatus(bar.status, auto) : null;
    c.step(tag + '-auto', { before: bar.labels, auto, pressed: bar.pressed, status: bar.status, statusMatch: autoStatus });
    if (tag !== 'warmup') {
      need(auto.prior === tag, `${question} cần trạng thái ${tag}, thấy ${auto.prior}`);
      bug ||= autoStatus === false;
    }
    for (const rating of tag === 'warmup' ? [4] : [3, 4]) {
      if (rating === auto.rating && tag === 'warmup') break;
      const before = bar.labels;
      const name = `${tag}-${rating}`;
      await click(buttons.filter({ hasText: ratings[rating - 1] }));
      bar = await captureDock(name);
      const saved = read('qbank', question, rating);
      const complete = before.every((label, i) => label !== ratings[i]);
      const match = complete ? matches(before[rating - 1], saved, requireStatus ? 0 : 1) : null;
      const statusMatch = requireStatus ? matchesStatus(bar.status, saved) : null;
      const selected = bar.pressed.length === 1 && bar.pressed[0] === ratings[rating - 1];
      c.step(name, { before, after: bar.labels, saved, match, pressed: bar.pressed, selected,
        status: bar.status, statusMatch });
      if (tag !== 'warmup') {
        need(complete, `${question} thiếu khoảng ôn trước khi chọn ${ratings[rating - 1]}`);
        bug ||= !match || statusMatch === false || (requireStatus && !selected);
      }
    }
    if (tag === 'warmup') need(prev.state === 'review', 'QA-Q001 chưa chuyển sang review');
  }
  await review(p);
  await click(button(p, /Hiện đáp án/));
  const cardButtons = p.locator('main button:is(.rate-btn,.mobile-rate-btn):visible');
  const { labels: before } = await labels(cardButtons);
  await shot(p, c, 'card-front-rating');
  await click(cardButtons.filter({ hasText: 'Tốt' }), 1100);
  const saved = read('flashcard', null, 3);
  const match = matches(before[2], saved);
  c.step('Ôn thẻ', { before, saved, match });
  await shot(p, c, 'card-after');
  return bug || !match;
}

async function settings(p) {
  await nav(p, 'Cài đặt');
  await click(p.getByRole('tab', { name: 'Chung' }));
}

export async function chooseTheme(p, mode) {
  await settings(p);
  const group = name => p.getByRole('radiogroup', { name, exact: true });
  await click(radio(group('Chọn giao diện'), mode === 'ivory' ? 'Sáng' : 'Tối'));
  if (mode !== 'ivory') await click(radio(group('Nền khi dùng giao diện tối'), mode === 'hybrid' ? 'Giấy ngà' : 'Thuần tối'));
  return group('Chọn giao diện');
}

export async function openBackup(p) {
  await settings(p);
  await click(p.getByRole('tab', { name: 'Đồng bộ & Sao lưu' }));
  await click(radio(p, 'Sao lưu'));
}

export async function captureMatrix(c, run, withSeed, measure) {
  // Nộp trong phiên Gia sư ghi tiến độ. Mỗi theme bắt đầu từ một bản sao seed mới.
  for (const mode of themes) await withSeed(async p => {
    const snap = async (id, ready) => {
      await ready.waitFor({ state: 'visible' });
      need(await theme(p) === mode, 'Sai theme');
      await delay(450);
      if (measure) return measure(p, mode, id);
      const cell = run.matrix.find(x => x.theme === mode && x.screen === id);
      cell.win = await shot(p, c, mode + '-' + id);
      c.step(mode + '-' + id);
    };
    const section = async (label, fn) => {
      checkRun(run);
      try { await fn(); return true; }
      catch (e) {
        checkRun(run);
        c.step(mode + '-' + label + '-incomplete', { reason: measure ? 'Chưa đến mốc đo Matrix' : clean(e) });
        await p.reload();
        await p.locator(desktopNavSelector).waitFor();
        return false;
      }
    };
    await section('general', async () => {
      await snap('general', await chooseTheme(p, mode));
    });
    if (await theme(p) !== mode) return;
    await section('backup', async () => {
      await openBackup(p);
      await snap('backup', button(p, /Xuất bản sao/));
    });
    await section('dashboard', async () => {
      await nav(p, 'Hôm nay');
      await snap('dashboard', button(p, /Điểm yếu/));
    });
    await section('library', async () => {
      await nav(p, 'Thư viện');
      const backToShelf = button(p, /^(?:Về tủ sách|Tủ sách \(\d+\))$/);
      if (await backToShelf.isVisible()) await click(backToShelf);
      const book = button(p, /Mở sách.*Giáo trình/);
      await snap('shelf', book);
      await click(book);
      const input = p.locator('input[aria-label="Nhảy tới số trang hoặc nhãn trang in"]');
      await input.fill('5');
      await input.press('Enter');
      await delay(1300);
      await snap('reader', p.locator('.pdf-text-span').first());
    });
    await section('cards', async () => {
      await review(p);
      await snap('front', button(p, /Hiện đáp án/));
      await click(button(p, /Hiện đáp án/));
      await snap('back', button(p, /Tốt/));
    });
    await section('osce', async () => {
      await snap('osce', await openDesktopOsce(p));
    });
    await section('palette', async () => {
      await palette(p, false);
      await snap('palette', p.locator('dialog[open] input').first());
      await p.keyboard.press('Escape');
    });
    const setupReady = await section('setup', async () => {
      await setup(p);
      await snap('setup', button(p, 'Bắt đầu phiên Gia sư'));
    });
    if (!setupReady) return;
    const questionReady = await section('question', async () => {
      await button(p, 'Bắt đầu phiên Gia sư').click();
      await button(p, /^Kiểm tra$/).waitFor();
      await snap('question', p.locator('button.option-btn:enabled').first());
    });
    if (!questionReady) return;
    await section('explanation', async () => {
      await submitTutorAnswer(p);
      await snap('explanation', p.locator('.option-card.is-done .option-rationale').first());
    });
  });
  if (!measure) need(run.matrix.every(cell => cell.win), 'Thiếu ô trong ma trận Windows');
  return false;
}
