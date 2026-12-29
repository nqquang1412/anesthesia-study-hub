import fs from 'node:fs';
import path from 'node:path';
import { need, plain, qa, sha256 } from '../shared/common.mjs';

export const pdfiumHash = 'c77f05e64e9f096bf2f1259cb0223510463c895232e4aa4eca210a4f5c972341';
export const builds = path.resolve(qa, 'qa-builds');
// wry 0.58.2, src/webview2/mod.rs:343 và src/lib.rs:882. additionalBrowserArgs
// thay cả nhánh mặc định, gồm cả autoplay (Tauri không tắt tùy chọn này).
const defaults = '--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required';

export function qaOverlay(config, port) {
  need(Number.isInteger(port) && port > 0 && port <= 65535, 'Sai cổng CDP');
  const windows = config.app?.windows;
  need(Array.isArray(windows) && windows.length, 'Thiếu cửa sổ Tauri');
  // JSON Merge Patch thay nguyên mảng, phải sao chép cả create:false, label, scheme...
  return { app: { windows: windows.map(w => {
    need(!w.proxyUrl, 'Cần kiểm tra đối số proxy của wry');
    const args = w.additionalBrowserArgs ?? defaults;
    need(typeof args === 'string' && !args.includes('--remote-debugging-port'), 'Cấu hình CDP đã tồn tại');
    return { ...w, additionalBrowserArgs: (args + ' --remote-debugging-port=' + port).trim() };
  }) } };
}

export function checkPdfium(dir) {
  need(sha256(plain(path.join(dir, 'pdfium.dll'))) === pdfiumHash, 'Sai SHA-256 PDFium QA');
}

export function readQaBuild(directory, base = builds) {
  const dir = path.resolve(directory);
  need(path.relative(base, path.dirname(dir)) === '' && /^[a-f0-9]{7}-cdp$/.test(path.basename(dir)),
    'QaExe phải trỏ tới qa-builds/<sha7>-cdp');
  const manifest = JSON.parse(fs.readFileSync(plain(path.join(dir, 'build.json')), 'utf8'));
  const { exeKind, refSha, port, exeSha256, version, overlay } = manifest;
  need(exeKind === 'qa-cdp-build' && /^[a-f0-9]{40}$/.test(refSha) &&
    path.basename(dir) === refSha.slice(0, 7) + '-cdp', 'Sai refSha của EXE QA');
  need(/^[a-f0-9]{64}$/.test(exeSha256) && manifest.pdfiumSha256 === pdfiumHash &&
    /^\d+\.\d+\.\d+$/.test(version), 'Sai metadata EXE QA');
  const windows = overlay?.app?.windows;
  need(Number.isInteger(port) && port > 0 && port <= 65535 && Array.isArray(windows) && windows.length &&
    windows.every(w => w.additionalBrowserArgs?.endsWith(' --remote-debugging-port=' + port)),
    'Cổng CDP không khớp overlay');
  return { dir, exeKind, refSha, port, exeSha256, version };
}
