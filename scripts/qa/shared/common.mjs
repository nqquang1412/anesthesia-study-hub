import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { PNG } from 'pngjs';

export const qaDir = path.resolve(import.meta.dirname, '..');
export const root = path.resolve(qaDir, '../..');
export const qa = 'D:/Dev/ash-local-archives/ui-audit-20261217';
export const artifacts = 'D:/Dev/anesthesia-study-hub/artifacts';
export const old = artifacts + '/ui-audit-2026-12-17/08_SCREENSHOTS';
export const seed = qa + '/fixtures/ash_ui_audit_seed.zip';
export const seedHash = 'aa998af8998133225416255783107a8e9e81386b3c7a2fbc44db722280e3e1b2';
export const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export { delay };

export class Missing extends Error {}

// Chỉ hủy khoảng chờ của ca đo. Các finally dùng delay riêng để khôi phục cài đặt.
const interrupts = new WeakMap();
export const runDelay = (run, ms) => delay(ms, undefined, { signal:interrupts.get(run)?.signal });

export function watchSignals(run, source = process) {
  const controller = new AbortController();
  interrupts.set(run,controller);
  const handlers = ['SIGINT','SIGTERM'].map(signal => {
    const stop = () => {
      if (run.interrupted) {
        run.forceExitRequested = true;
        controller.abort();
      } else run.interrupted = signal;
    };
    source.on(signal,stop);
    return [signal,stop];
  });
  return () => {
    for (const [signal,stop] of handlers) source.off(signal,stop);
    interrupts.delete(run);
  };
}

export async function runWithSignals(run, work, flush, source = process) {
  const unwatch = watchSignals(run,source);
  try {
    await work();
  } finally {
    unwatch();
    run.finished = new Date().toISOString();
    const { results, device } = run;
    if (results.some(r => r.p0)) source.exitCode = 3;
    else if (run.interrupted || run.cleanupError || results.some(r => r.status === 'HARNESS_ERROR' || r.harnessError)) source.exitCode = 2;
    else if (results.some(r => r.status === 'NOT_TESTED' ||
      (r.id === 'Axe' && r.status === 'PRODUCT_BUG_REPRODUCED'))) source.exitCode = 1;
    await flush();
    // Chỉ thoát cưỡng bức sau khi các finally đã chạy và đã đọc lại cài đặt.
    if (run.forceExitRequested && (!device || (device.restored && (!device.rotationSettings || device.rotationSettings.restored)))) {
      // Callback của lần ghi cuối chỉ chạy sau khi các khối trước đã ra khỏi hàng đợi pipe.
      await Promise.all([source.stdout,source.stderr].filter(s => s?.writable && !s.isTTY)
        .map(s => new Promise(resolve => s.write('',resolve))));
      source.exit(source.exitCode);
    }
  }
}

export function checkRun(run) {
  if (run?.interrupted) throw new Error('Dừng lượt QA theo ' + run.interrupted);
}
export function need(value, reason) {
  if (!value) throw new Missing(reason);
  return value;
}

// Nhận cả tên trường trong JSON lồng, chuỗi JSON đã escape và XML dump.
export function hasSecret(text) {
  const decoded = text.replace(/\\+u([a-f\d]{4})|&#(?:x([a-f\d]+)|(\d+));/gi,
    (_, unicode, hex, decimal) => String.fromCharCode(decimal ? Number(decimal) : parseInt(unicode || hex, 16)));
  return /token|authorization|bearer|ya29\.|AIza|client[_ -]?secret|password/i.test(decoded);
}

export function clean(err) {
  if (hasSecret(String(err.message || err))) return '[REDACTED]';
  let s = String(err.message || err).trim().split(/\r?\n/)[0];
  for (const id of [process.env.ASH_QA_DEVICE, process.env.ANDROID_SERIAL]) {
    if (id) s = s.replaceAll(id, '<target>');
  }
  return s.replace(/(?<![\w.])[a-z]:[\\/].*/i, '<path>').replace(/emulator-\d+/gi, '<avd>')
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]+/gi, '<account>').slice(0, 700);
}

export function command(file, args, { binary, failure, onStderr, ...options } = {}) {
  const r = spawnSync(file, args, {
    windowsHide: true, timeout: 30000, maxBuffer: 16 * 1024 * 1024, ...options,
  });
  if (failure && (r.error || r.status !== 0)) throw failure(r);
  if (r.error) throw new Missing(clean(r.error));
  if (r.status !== 0) throw new Missing(`${file} exit ${r.status} · ${clean(r.stderr.toString())}`);
  if (r.stderr.length) onStderr?.(r.stderr);
  return binary ? r.stdout : r.stdout.toString('utf8').trim();
}

export const ps = (file, ...args) => command('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-File', path.join(qaDir, file), ...args.map(String),
]);

// Chặn cả junction ở thư mục cha. Chỉ xét metadata, không mở nội dung đích liên kết.
export function plain(file) {
  for (let p = path.resolve(file); p !== path.dirname(p); p = path.dirname(p)) {
    need(!fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink(), 'Từ chối symlink/junction');
  }
  return file;
}

export function newRun(out, sha, id, date) {
  const base = path.resolve(out);
  need([artifacts, path.join(root, 'artifacts')].some(x => path.relative(x, base) === ''),
    'OutDir chỉ nhận thư mục artifacts của repo hoặc worktree');
  need(/^[0-9a-f]{40}$/.test(sha) && /^[\da-f-]+$/.test(id) && /^\d{4}-\d\d-\d\d$/.test(date), 'Sai mã lượt');
  const dir = plain(path.join(base, date, 'baseline', sha.slice(0, 7), id));
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.mkdirSync(dir);
  return dir;
}

export function save(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

export function record(dir, result, flush, run) {
  const folder = path.join(dir, result.key);
  fs.mkdirSync(folder);
  return {
    result, folder,
    xml(name, text) {
      if (result.axe) return;
      need(/^[\w-]+$/.test(name), 'Sai tên XML QA');
      const file = `${result.key}/${name}.xml`;
      fs.writeFileSync(path.join(dir, file), text, { flag: 'wx' });
      (result.xml ??= []).push(file);
      flush();
    },
    log(name, text) {
      need(/^[\w-]+$/.test(name), 'Sai tên log QA');
      const file = `${result.key}/${name}.txt`;
      fs.writeFileSync(path.join(dir, file), text, { flag: 'wx' });
      return file;
    },
    step(name, data = {}) {
      result.steps.push({ name, ...data });
      flush();
    },
    shot(name, buf) {
      if (result.axe) return;
      checkRun(run);
      const { width, height } = PNG.sync.read(buf);
      need(width > 0 && height > 0, 'Ảnh rỗng');
      const file = `${result.key}/${name}.png`;
      fs.writeFileSync(path.join(dir, file), buf, { flag: 'wx' });
      result.images.push(file);
      flush();
      return file;
    },
  };
}

export const themes = ['ivory', 'hybrid', 'obsidian'];
export const screens = {
  dashboard: ['Hôm nay', 'dashboard-seeded'],
  setup: ['Thiết lập', 'workbench-setup'],
  question: ['Câu hỏi', 'workbench-tutor-question'],
  explanation: ['Giải thích', 'workbench-tutor-explanation'],
  shelf: ['Tủ sách', 'library-shelf-seeded'],
  reader: ['Reader', 'reader-open'],
  front: ['Mặt trước thẻ', 'flashcards-cloze-front'],
  back: ['Mặt sau thẻ', 'flashcards-cloze-revealed'],
  osce: ['OSCE', 'resources-osce-list'],
  general: ['Cài đặt chung', 'settings-general-themesel'],
  backup: ['Sao lưu', 'settings-sync-backup-seeded'],
  palette: ['Palette', 'palette-typed-keyboard'],
};
export function matrix() {
  return themes.flatMap(theme => Object.entries(screens).map(([screen, [title, stem]]) => {
    const ref = `android/A-${stem}-phoneL-port-${theme}.png`;
    return { theme, screen, title, win: null, device: null, auditPhoneL: fs.existsSync(path.join(old, ref)) ? ref : null };
  }));
}
