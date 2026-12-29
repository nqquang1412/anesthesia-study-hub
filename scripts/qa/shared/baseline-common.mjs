// Tiện ích chung cho bộ ảnh nền 0d.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { PNG } from 'pngjs';
import { artifacts, matrix, need, plain, qa, qaDir, root, seed, seedHash, sha256, themes } from './common.mjs';

export { PNG };
export const here = qaDir;
export const now = () => new Date().toISOString();
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const key = c => c.theme + '-' + c.screen;

export function outputDir(arg, { freeze = false, allowEmpty = false } = {}) {
  const out = plain(path.resolve(arg));
  const roots = [artifacts, path.join(root, 'artifacts')];
  const archive = path.join(qa, 'baselines');
  if (freeze && path.relative(archive, path.dirname(out)) === '') roots.push(archive);
  need(roots.some(base => {
    const rel = path.relative(base, out);
    return rel && !path.isAbsolute(rel) && rel.split(path.sep).every(part =>
      !/^(?:\.{1,2}|node_modules|\.git)$/i.test(part) && !/[. ]$|:/.test(part));
  }), 'Chọn thư mục mới trong artifacts hoặc kho baseline cho freeze');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (allowEmpty && fs.existsSync(out)) need(!fs.readdirSync(out).length, 'Thư mục phải trống');
  else fs.mkdirSync(out);
  return out;
}

export function write(out, name, value) {
  const data = typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2) + '\n';
  fs.writeFileSync(plain(path.join(out, name)), data, { flag: 'wx' });
}

// pngjs không chuyển đổi ICC. Giữ RGB như công cụ 0d và nhận diện hồ sơ
// WebView2 để báo khi hai máy xuất cùng bộ số RGB với hồ sơ khác nhau.
function colorProfile(bytes) {
  for (let i = 8; i + 12 <= bytes.length; i += 12 + bytes.readUInt32BE(i)) {
    const type = bytes.toString('ascii', i + 4, i + 8);
    if (type === 'IDAT') break;
    if (type === 'cHRM') {
      const srgb = [31270,32900,64000,33000,30000,60000,15000,6000];
      need(srgb.every((x, j) => Math.abs(bytes.readUInt32BE(i + 8 + 4 * j) - x) <= 1), 'PNG khác sRGB');
    }
    if (type !== 'iCCP') continue;
    const chunk = bytes.subarray(i + 8, i + 8 + bytes.readUInt32BE(i));
    const end = chunk.indexOf(0);
    need(end > 0 && chunk[end + 1] === 0, 'Sai hồ sơ ICC');
    const icc = inflateSync(chunk.subarray(end + 2), { maxOutputLength: 4 * 1024 * 1024 });
    need(icc.toString('ascii', 16, 20) === 'RGB ' && icc.toString('ascii', 36, 40) === 'acsp', 'Sai hồ sơ ICC');
    // Skia mô tả hàm giải mã sRGB bằng đường cong tham số ICC kiểu 3 hoặc 4.
    const tags = new Map();
    for (let j = 0; j < icc.readUInt32BE(128); j++) {
      const pos = 132 + j * 12;
      tags.set(icc.toString('ascii', pos, pos + 4), icc.readUInt32BE(pos + 4));
    }
    for (const tag of ['rTRC','gTRC','bTRC']) {
      const pos = tags.get(tag);
      const curve = [2.4, 1 / 1.055, .055 / 1.055, 1 / 12.92, .04045];
      need(pos && icc.toString('ascii', pos, pos + 4) === 'para', 'PNG khác sRGB');
      const kind = icc.readUInt16BE(pos + 8);
      if (kind === 4) curve.push(0, 0);
      need((kind === 3 || kind === 4) && curve.every((n, j) =>
        Math.abs(icc.readInt32BE(pos + 12 + 4 * j) / 65536 - n) < .0001), 'PNG khác sRGB');
    }
    return digest(icc);
  }
}

export function opaquePng(bytes) {
  // Không cho phép alpha 16 bit gần 65535 bị pngjs làm tròn thành 255.
  need(bytes[24] === 8, 'Cần PNG 8 bit mỗi kênh');
  const image = PNG.sync.read(bytes, { checkCRC: true });
  need(!image.gamma || Math.abs(image.gamma - .45455) < .0001, 'PNG khác sRGB');
  image.iccSha256 = colorProfile(bytes);
  for (let i = 3; i < image.data.length; i += 4) {
    need(image.data[i] === 255, 'Alpha khác 255');
  }
  return image;
}

export function plan(platform) {
  const cells = matrix().map(({ theme, screen }) => ({ theme, screen, file: platform + '-' + theme + '-' + screen + '.png' }));
  need(themes.join() === 'ivory,hybrid,obsidian' && cells.length === 36 && new Set(cells.map(key)).size === 36,
    'Matrix khác 12 màn × 3 theme');
  return cells;
}

export function verifySeed() {
  need(sha256(plain(seed)) === seedHash, 'Sai SHA-256 ZIP seed');
}

export function dryRun(cells, refSha, hash) {
  console.log('DRY RUN · refSha ' + refSha + ' · SHA-256 binary ' + hash + ' · seed ' + seedHash);
  console.log('36 ô dự kiến · chưa chụp');
  for (const c of cells) console.log(c.file);
}

// Theo các import .mjs dưới scripts/qa, kể cả gián tiếp và vòng lặp. Các script
// PowerShell chạy qua tiến trình con nên phải kê riêng theo nền tảng.
function harnessHashes(platform) {
  const win = platform === 'win';
  const files = new Set([win ? 'windows/capture-win.mjs' : 'android/capture-android.mjs']);
  const hashes = {};
  for (const file of files) {
    const full = plain(path.join(here, file));
    const bytes = fs.readFileSync(full);
    hashes[file] = digest(bytes);
    for (const [, spec] of bytes.toString('utf8').matchAll(/\b(?:from\s+|import\s*\(?\s*)['"](\.\.?\/[\w./-]+\.mjs)['"]/g)) {
      const resolved = path.resolve(path.dirname(full), spec);
      const rel = path.relative(here, resolved).replaceAll('\\', '/');
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) files.add(rel);
    }
  }
  const scripts = win
    ? ['windows/probe.ps1', 'windows/prepare.ps1', 'windows/text-scale.ps1', 'windows/cdp-policy.ps1']
    : ['android/emulator-pid.ps1'];
  for (const file of ['package-lock.json', 'shared/sysbar-measure.mjs', ...scripts]) {
    hashes[file] ??= sha256(plain(path.join(here, file)));
  }
  return hashes;
}

export function newRun(platform, cells) {
  return { platform, startedAt: now(), node: process.version, harnessSha256: harnessHashes(platform),
    host: { os: os.platform(), version: os.release(), arch: os.arch() },
    seed: path.basename(seed), seedSha256: seedHash, inputsVerified: false, cells };
}

export function savePng(out, cell, bytes, width, height) {
  const png = opaquePng(bytes);
  need(png.width === width && png.height === height, 'Sai kích thước PNG');
  write(out, cell.file, bytes);
  if (png.iccSha256) cell.iccSha256 = png.iccSha256;
  Object.assign(cell, { status: 'PASS', width, height, sha256: digest(bytes), capturedAt: now() });
}

export function missing(cells, reason) {
  for (const cell of cells) if (!cell.status) Object.assign(cell, { status: 'NOT_TESTED', reason });
}

export function finish(out, run) {
  missing(run.cells, run.error ?? run.cleanupError ?? 'Matrix chưa tới mốc chụp');
  run.captured = run.cells.filter(c => c.status === 'PASS').length;
  run.finishedAt = now();
  run.exitCode = run.error || run.cleanupError || run.interrupted ? 2 : run.captured === 36 ? 0 : 3;
  run.status = run.exitCode ? 'NOT_TESTED' : 'PASS';
  write(out, 'manifest.json', run);
  console.log(run.platform, run.status, run.captured + '/36', run.error ?? run.cleanupError ?? '');
  return run.exitCode;
}
