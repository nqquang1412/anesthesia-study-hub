import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { freezeBaseline, verifyBaseline } from './baseline.mjs';
import { digest, newRun, plan, PNG, write } from './baseline-common.mjs';
import { fixtureDir } from './baseline-fixture.mjs';
import { sha256, themes } from './common.mjs';
import { qaPkg } from './android-host.mjs';
import { avd } from './android-display.mjs';

const refSha = 'a'.repeat(40);
const binary = 'b'.repeat(64);

// Dùng một PNG đục đúng kích thước cho mỗi nền tảng, bốn manifest độc lập.
function fixture(t) {
  const dir = fixtureDir(t);
  const args = { dest: path.join(dir, 'frozen') };
  for (const platform of ['win', 'avd']) {
    const win = platform === 'win';
    const [width, height, dpr] = win ? [1280,820,1] : [1080,2400,2.75];
    const image = new PNG({ width, height });
    image.data.fill(255);
    const bytes = PNG.sync.write(image), hash = digest(bytes);
    const cells = plan(platform).map(cell => ({
      ...cell, status: 'PASS', width, height, sha256: hash, masks: [], reducedMotion: true,
      viewport: { width: Math.round(width / dpr), height: Math.round(height / dpr), dpr },
      maskGeometry: { frame: { x: 0, y: 0, width, height }, visualX: 0, visualY: 0, scale: 1, dpr },
    }));
    const m = { ...newRun(platform, cells), status: 'PASS', exitCode: 0, captured: 36, inputsVerified: true,
      refSha, appVersion: '0.3.0', input: 'Mô phỏng', ...(win ? {
        exeSha256: binary, pdfiumSha256: binary, inputProfile: 'desktop', webView2Version: '159.0.0.1',
        environment: Object.fromEntries(themes.map(theme => [theme,
          { webView2Version: '159.0.0.1', dpi: 96, fontScale: 1, native: { width, height, dpr } }])),
      } : {
        apkSha256: binary, apkAbi: 'x86_64', applicationId: qaPkg, webViewVersion: '124.0.0.1',
        avd: { name: avd, api: 35, readOnly: true, width, height, dpi: 440, fontScale: 1 },
        seedRestored: true, themeRestored: true, seedAdbd: { uidBefore: 2000, uidAfter: 2000 },
        avdDisplay: { restored: true },
        systemUiDemo: { configured: true, exited: true, restored: true, original: '0', after: '0' },
      }) };
    const sources = [1,2].map(i => {
      const folder = args[platform + i] = path.join(dir, platform + i);
      fs.mkdirSync(folder);
      write(folder, 'manifest.json', { ...m, startedAt: new Date(i * 1000).toISOString() });
      for (const c of cells) write(folder, c.file, bytes);
      return [{ refSha, manifestSha256: sha256(path.join(folder, 'manifest.json')) }];
    });
    const out = args['diff-' + platform] = path.join(dir, 'diff-' + platform);
    fs.mkdirSync(out);
    write(out, 'diff.md', 'Kết quả mô phỏng');
    write(out, 'diff.json', {
      base: sources[0], head: sources[1], exitCode: 0, errors: [], threshold: 2, inclusive: true,
      maxRatio: .001, useMasks: true, totals: { SAME: 36, WITHIN: 0, DIFF: 0, MISSING: 0, SIZE: 0 },
      rows: cells.map(c => ({ file: c.file, status: 'SAME', baseSha256: hash, headSha256: hash,
        comparedPixels: width * height, ratio: 0, count: 0 })),
    });
  }
  return args;
}

function change(file, mutate, check) {
  const original = fs.readFileSync(file);
  const value = JSON.parse(original);
  mutate(value);
  fs.writeFileSync(file, JSON.stringify(value));
  try { check(); }
  finally { fs.writeFileSync(file, original); }
}

test('freeze · từ chối cả thư mục đích trống trước khi đọc đầu vào', t => {
  const dest = fixtureDir(t);
  assert.throws(() => freezeBaseline({ dest }), /đã tồn tại/);
  assert.deepEqual(fs.readdirSync(dest), []);
});

test('freeze · kiểm cả hai lượt và báo cáo trước khi tạo đích', t => {
  const args = fixture(t);
  const reject = pattern => {
    assert.throws(() => freezeBaseline(args), pattern);
    assert.equal(fs.existsSync(args.dest), false);
  };
  const win2 = path.join(args.win2, 'manifest.json');
  change(win2, m => { m.environment.hybrid.fontScale = 1.3; }, () => reject(/Môi trường/));
  change(win2, m => { m.cells[0].status = 'NOT_TESTED'; }, () => reject(/sai ô/));
  change(win2, m => { m.cells[0].masks = [{ x: 1280, y: 0, width: 1, height: 1 }]; }, () => reject(/vùng che/));
  change(win2, m => { m.startedAt = 'đã sửa'; }, () => reject(/manifest không khớp/));
  change(path.join(args['diff-win'], 'diff.json'), d => { d.exitCode = 1; }, () => reject(/không đạt/));
  change(path.join(args['diff-win'], 'diff.json'), d => { d.threshold = 2.3; }, () => reject(/ngưỡng/));
  change(path.join(args.avd2, 'manifest.json'), m => { m.systemUiDemo.exited = false; }, () => reject(/khôi phục/));
  fs.appendFileSync(path.join(args.avd2, plan('avd')[0].file), 'x');
  reject(/SHA-256/);
});

test('freeze và verify · đủ 72 ảnh, giữ manifest lượt hai và từ chối ghi đè', t => {
  const args = fixture(t);
  assert.equal(freezeBaseline(args), refSha);
  for (const platform of ['win','avd']) {
    const run2 = path.join(args.dest, platform, 'diff', 'manifest-run2.json');
    assert.equal(sha256(run2), sha256(path.join(args[platform + '2'], 'manifest.json')));
  }
  assert.throws(() => freezeBaseline(args), /đã tồn tại/);
  assert.equal(verifyBaseline(args.dest), refSha);
});

test('verify · phát hiện tệp thừa, sai SHA-256, thiếu PNG và liên kết thư mục', t => {
  const args = fixture(t);
  freezeBaseline(args);
  const dir = path.join(args.dest, 'win');
  const file = path.join(dir, plan('win')[0].file);
  const extra = path.join(dir, 'extra.png');
  fs.copyFileSync(file, extra);
  assert.throws(() => verifyBaseline(args.dest), /Thừa tệp/);
  fs.unlinkSync(extra);
  fs.appendFileSync(file, 'x');
  assert.throws(() => verifyBaseline(args.dest), /SHA-256/);
  fs.unlinkSync(file);
  assert.throws(() => verifyBaseline(args.dest), /Thiếu tệp/);
  const link = path.join(path.dirname(args.dest), 'link');
  fs.symlinkSync(args.dest, link, 'junction');
  assert.throws(() => verifyBaseline(link), /symlink|junction/);
});
