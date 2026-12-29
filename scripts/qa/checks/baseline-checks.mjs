import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { freezeBaseline, verifyBaseline } from '../baseline.mjs';
import { digest, newRun, plan, PNG, write } from '../shared/baseline-common.mjs';
import { fixtureDir } from './baseline-fixture.mjs';
import { qaDir, seed, sha256, themes } from '../shared/common.mjs';
import { qaPkg } from '../android/android-host.mjs';
import { avd } from '../android/android-display.mjs';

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
    const md = 'Kết quả mô phỏng';
    write(out, 'diff.md', md);
    write(out, 'diff.json', {
      markdownSha256: digest(md),
      base: sources[0], head: sources[1], exitCode: 0, errors: [], threshold: 2, inclusive: true,
      maxRatio: .001, useMasks: true, totals: { SAME: 36, WITHIN: 0, DIFF: 0, MISSING: 0, SIZE: 0, NO_UNMASKED_PIXELS: 0 },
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
  change(win2, m => { m.cells[0].masks = [{ kind: 'today', x: 1280, y: 0, width: 1, height: 1 }]; },
    () => reject(/vùng che/));
  change(win2, m => { m.startedAt = 'đã sửa'; }, () => reject(/manifest không khớp/));
  change(path.join(args['diff-win'], 'diff.json'), d => { d.exitCode = 1; }, () => reject(/không đạt/));
  change(path.join(args['diff-win'], 'diff.json'), d => { d.threshold = 2.3; }, () => reject(/ngưỡng/));
  change(path.join(args.avd2, 'manifest.json'), m => { m.systemUiDemo.exited = false; }, () => reject(/khôi phục/));
  fs.appendFileSync(path.join(args.avd2, plan('avd')[0].file), 'x');
  reject(/SHA-256/);
});

test('freeze · kiểm lại hình học dù báo cáo ghi SAME và hash manifest khớp', t => {
  const args = fixture(t), win2 = path.join(args.win2, 'manifest.json');
  change(win2, m => { m.cells[0].masks = [{ kind: 'today', x: 0, y: 0, width: 1, height: 1 }]; }, () => {
    change(path.join(args['diff-win'], 'diff.json'), d => { d.head[0].manifestSha256 = sha256(win2); }, () => {
      assert.throws(() => freezeBaseline(args), /MASK_CHANGED/);
      assert.equal(fs.existsSync(args.dest), false);
    });
  });
});

test('freeze và verify · chỉ nhận lịch ôn xuống dòng khi báo cáo có cảnh báo FSRS', t => {
  const args = fixture(t);
  const file = 'avd-ivory-explanation.png';
  const report = path.join(args['diff-avd'], 'diff.json');
  const d = JSON.parse(fs.readFileSync(report));
  for (const [folder, source, dy] of [[args.avd1, d.base, 0], [args.avd2, d.head, 44]]) {
    const manifest = path.join(folder, 'manifest.json');
    const m = JSON.parse(fs.readFileSync(manifest));
    m.cells.find(c => c.file === file).masks = [
      { kind: 'fsrsStatus', x: 22, y: 2087 + dy, width: 1038, height: 89 - dy },
      { kind: 'fsrsDock', x: 0, y: 1920 + dy, width: 1080, height: 157 },
    ];
    fs.writeFileSync(manifest, JSON.stringify(m));
    source[0].manifestSha256 = sha256(manifest);
  }
  const row = d.rows.find(r => r.file === file);
  row.comparedPixels -= 274170;
  fs.writeFileSync(report, JSON.stringify(d));
  assert.throws(() => freezeBaseline(args), /Thiếu cảnh báo FSRS_LINE_WRAP/);
  row.warnings = ['FSRS_LINE_WRAP', 'MASK_LARGE'];
  fs.writeFileSync(report, JSON.stringify(d));
  assert.equal(freezeBaseline(args), refSha);
  assert.equal(verifyBaseline(args.dest), refSha);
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

test('verify · từ chối vùng che thiếu kind hoặc kind lạ trước khi dùng hash báo cáo', t => {
  const args = fixture(t);
  freezeBaseline(args);
  const file = path.join(args.dest, 'win', 'manifest.json');
  for (const kind of [undefined, 'unknown']) {
    change(file, m => { m.cells[0].masks = [{ kind, x: 0, y: 0, width: 1, height: 1 }]; },
      () => assert.throws(() => verifyBaseline(args.dest), /vùng che/));
  }
});

test('báo cáo cũ thiếu hash chỉ được đọc ở mốc đã đóng băng', t => {
  const args = fixture(t);
  const old = d => {
    delete d.markdownSha256;
    delete d.totals.NO_UNMASKED_PIXELS;
  };
  change(path.join(args['diff-win'], 'diff.json'), old, () => {
    assert.throws(() => freezeBaseline(args), /SHA-256 · diff.md/);
    assert.equal(fs.existsSync(args.dest), false);
  });
  freezeBaseline(args);
  const report = path.join(args.dest, 'win', 'diff', 'diff.json');
  change(report, old, () => assert.equal(verifyBaseline(args.dest), refSha));
  change(report, d => { delete d.markdownSha256; }, () => {
    assert.throws(() => verifyBaseline(args.dest), /SHA-256 · diff.md/);
  });
});

test('verify · phát hiện thay đổi bản đồ và Markdown sau khi đóng băng', t => {
  const args = fixture(t);
  const dir = args['diff-win'], file = plan('win')[0].file;
  const map = fs.readFileSync(path.join(args.win1, file));
  fs.mkdirSync(path.join(dir, 'maps'));
  write(path.join(dir, 'maps'), file, map);
  change(path.join(dir, 'diff.json'), d => {
    const row = d.rows[0];
    Object.assign(row, { status: 'WITHIN', count: 1, ratio: 1 / row.comparedPixels,
      map: 'maps/' + file, mapSha256: digest(map) });
    Object.assign(d.totals, { SAME: 35, WITHIN: 1 });
  }, () => freezeBaseline(args));
  const frozen = path.join(args.dest, 'win', 'diff');
  fs.appendFileSync(path.join(frozen, 'maps', file), 'x');
  assert.throws(() => verifyBaseline(args.dest), /SHA-256 bản đồ/);
  fs.appendFileSync(path.join(frozen, 'diff.md'), 'x');
  assert.throws(() => verifyBaseline(args.dest), /SHA-256 · diff.md/);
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

test('verify · vẫn đọc được mốc đóng băng cũ có khóa harnessSha256["common.mjs"]', t => {
  const args = fixture(t);
  freezeBaseline(args);
  const winManifest = path.join(args.dest, 'win', 'manifest.json');
  const winManifest2 = path.join(args.dest, 'win', 'diff', 'manifest-run2.json');
  const diffJson = path.join(args.dest, 'win', 'diff', 'diff.json');
  const originals = [winManifest, winManifest2, diffJson].map(f => [f, fs.readFileSync(f)]);
  try {
    for (const file of [winManifest, winManifest2]) {
      const m = JSON.parse(fs.readFileSync(file));
      const commonHash = m.harnessSha256['shared/common.mjs'];
      delete m.harnessSha256['shared/common.mjs'];
      m.harnessSha256['common.mjs'] = commonHash;
      fs.writeFileSync(file, JSON.stringify(m));
    }
    const d = JSON.parse(fs.readFileSync(diffJson));
    d.base[0].manifestSha256 = sha256(winManifest);
    d.head[0].manifestSha256 = sha256(winManifest2);
    fs.writeFileSync(diffJson, JSON.stringify(d));
    assert.equal(verifyBaseline(args.dest), refSha);

    // Xóa cả khóa mới lẫn khóa cũ của common.mjs -> phải bị từ chối
    for (const file of [winManifest, winManifest2]) {
      const m = JSON.parse(fs.readFileSync(file));
      delete m.harnessSha256['common.mjs'];
      fs.writeFileSync(file, JSON.stringify(m));
    }
    d.base[0].manifestSha256 = sha256(winManifest);
    d.head[0].manifestSha256 = sha256(winManifest2);
    fs.writeFileSync(diffJson, JSON.stringify(d));
    assert.throws(() => verifyBaseline(args.dest), /Thiếu thông tin nguồn, seed hoặc harness/);
  } finally {
    for (const [file, bytes] of originals) fs.writeFileSync(file, bytes);
  }
});

test('baseline CLI · nạp động capture-win và capture-avd từ thư mục con mới', t => {
  const cli = path.join(qaDir, 'baseline.mjs');
  const dir = fixtureDir(t);
  for (const args of [
    ['capture-win', '--qa-exe', path.join(dir, 'missing-cdp'), '--dry-run'],
    ['capture-avd', '--apk', path.join(dir, 'aaaaaaa-w4qa-x86_64.apk'), '--dry-run'],
  ]) {
    const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', windowsHide: true });
    assert.equal(r.status, 2);
    assert.doesNotMatch(r.stderr, /ERR_MODULE_NOT_FOUND/);
  }
  if (fs.existsSync(seed)) {
    const sha7 = refSha.slice(0, 7);
    const apk = path.join(dir, sha7 + '-w4qa-x86_64.apk');
    const bytes = Buffer.from('PK\x03\x04qa-dry-run-fixture');
    fs.writeFileSync(apk, bytes);
    write(dir, 'build-' + sha7 + '.json', {
      refSha,
      apkSha256: digest(bytes),
      abi: 'x86_64',
      apkAbi: 'x86_64',
      applicationId: qaPkg,
    });
    const ok = spawnSync(process.execPath, [cli, 'capture-avd', '--apk', apk, '--dry-run'], {
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(ok.status, 0, ok.stderr);
    const lines = ok.stdout.trim().split(/\r?\n/);
    assert.match(lines[0], new RegExp('DRY RUN · refSha ' + refSha));
    assert.equal(lines.filter(line => /^avd-[a-z]+-[a-z]+\.png$/.test(line)).length, 36);
  }
});
