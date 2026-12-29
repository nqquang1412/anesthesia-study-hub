// Đóng băng chỉ sau khi đối chiếu hai lượt của cả hai nền tảng.
// Toàn bộ đường dẫn con lấy từ Matrix hoặc danh sách tệp cố định.
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { clean, Missing, need, plain, seedHash, themes } from './shared/common.mjs';
import { qaPkg } from './android/android-host.mjs';
import { avd } from './android/android-display.mjs';
import { digest, opaquePng, outputDir, plan } from './shared/baseline-common.mjs';
import { maskGeometryWarning, validMask, validRect } from './shared/masks.mjs';
import { runDiff } from './shared/qa-diff.mjs';

const platforms = ['win', 'avd'];
const dimensions = { win: [1280, 820], avd: [1080, 2400] };
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const read = file => fs.readFileSync(plain(file));
const positive = n => Number.isFinite(n) && n > 0;

function directory(arg) {
  const dir = plain(path.resolve(arg));
  need(!/[\\/]data[\\/]secrets(?:[\\/]|$)/i.test(dir), 'Sai thư mục QA');
  return dir;
}

function inventory(dir, files, folders = [], optional = []) {
  const required = new Set([...files, ...folders]);
  for (const entry of fs.readdirSync(plain(dir), { withFileTypes: true })) {
    const name = entry.name;
    need(!entry.isSymbolicLink() && (folders.includes(name) ? entry.isDirectory() : entry.isFile()),
      'Từ chối liên kết hoặc sai loại tệp trong bộ ảnh');
    need(required.delete(name) || optional.includes(name), 'Thừa tệp trong bộ ảnh');
  }
  need(!required.size, 'Thiếu tệp trong bộ ảnh · ' + [...required][0]);
}

function checkEnvironment(m) {
  need(m.inputsVerified === true && /^[a-f0-9]{40}$/.test(m.refSha) && m.seedSha256 === seedHash &&
    m.seed && m.node && m.host && m.appVersion && m.input &&
    (m.harnessSha256?.['shared/common.mjs'] || m.harnessSha256?.['common.mjs']) &&
    Object.values(m.harnessSha256).every(hash), 'Thiếu thông tin nguồn, seed hoặc harness');
  if (m.platform === 'win') {
    need(hash(m.exeSha256) && hash(m.pdfiumSha256) && m.inputProfile && m.webView2Version &&
      themes.every(theme => {
        const e = m.environment?.[theme];
        return positive(e?.dpi) && positive(e.fontScale) && positive(e.native?.dpr) &&
          e.webView2Version === m.webView2Version;
      }), 'Thiếu môi trường Windows');
  } else {
    const { avd: a, systemUiDemo: demo } = m;
    need(hash(m.apkSha256) && m.apkAbi === 'x86_64' && m.applicationId === qaPkg &&
      m.webViewVersion && a?.name === avd && a.api === 35 && a.readOnly === true &&
      a.width === 1080 && a.height === 2400 && a.dpi === 440 && a.fontScale === 1, 'Sai môi trường AVD');
    need([m.themeRestored, m.avdDisplay?.restored, m.seedRestored, demo?.configured, demo?.exited, demo?.restored]
      .every(flag => flag === true) && ['null','0','1'].includes(demo.original) && demo.after === demo.original &&
      m.seedAdbd?.uidBefore === 2000 && m.seedAdbd.uidAfter === 2000, 'Thiếu bằng chứng khôi phục AVD');
  }
}

function manifest(file, platform) {
  const bytes = read(file);
  const m = JSON.parse(bytes);
  need(m.platform === platform && m.status === 'PASS' && m.exitCode === 0 && !m.cleanupError && !m.interrupted &&
    !m.error && m.captured === 36 && Array.isArray(m.cells) && m.cells.length === 36, 'Cần 36/36 PASS · ' + platform);
  checkEnvironment(m);
  const [width, height] = dimensions[platform];
  const cells = new Map(m.cells.map(c => [c.file, c]));
  for (const item of plan(platform)) {
    const c = cells.get(item.file);
    need(c?.theme === item.theme && c.screen === item.screen && c.status === 'PASS' && hash(c.sha256) &&
      c.width === width && c.height === height, 'Thiếu hoặc sai ô · ' + item.file);
    const v = c.viewport, g = c.maskGeometry;
    need(positive(v?.width) && positive(v.height) && positive(v.dpr) && positive(g?.scale) &&
      Number.isFinite(g.visualX) && Number.isFinite(g.visualY) && positive(g.dpr) &&
      Math.abs(v.dpr - g.dpr) < 1e-6 && validRect(g.frame, width, height) &&
      Math.abs(v.width * g.dpr - g.frame.width) <= g.dpr && Math.abs(v.height * g.dpr - g.frame.height) <= g.dpr &&
      (platform !== 'win' || (v.width === width && v.height === height && Math.abs(v.dpr - 1) < 1e-6 && c.reducedMotion)),
      'Sai viewport hoặc hình học · ' + item.file);
    need(Array.isArray(c.masks) && c.masks.every(rect => validMask(rect, width, height)), 'Sai vùng che · ' + item.file);
  }
  return { m, cells, sha256: digest(bytes) };
}

function environment({ m, cells }) {
  const fields = ['platform','refSha','node','host','seed','seedSha256','harnessSha256','exeSha256','pdfiumSha256',
    'apkSha256','webView2Version','webViewVersion','appVersion','playwright','input','inputProfile','pointerSamples',
    'environment','avd','method','metrics','media','viewport'];
  return { ...Object.fromEntries(fields.map(k => [k, m[k]])),
    viewports: plan(m.platform).map(({ file }) => {
      const { viewport, iccSha256 } = cells.get(file);
      return { viewport, iccSha256 };
    }) };
}

function checkPng(dir, cells) {
  const decoded = new Set();
  for (const c of cells.values()) {
    const bytes = read(path.join(dir, c.file));
    need(digest(bytes) === c.sha256, 'Sai SHA-256 · ' + c.file);
    if (decoded.has(c.sha256)) continue;
    const image = opaquePng(bytes);
    need(!c.iccSha256 || c.iccSha256 === image.iccSha256, 'Sai hồ sơ màu · ' + c.file);
    need(image.width === c.width && image.height === c.height, 'Sai kích thước PNG · ' + c.file);
    decoded.add(c.sha256);
  }
}

function checkDiff(dir, first, second, { legacy, frozen }) {
  const bytes = read(path.join(dir, 'diff.json'));
  const d = JSON.parse(bytes);
  need(d.exitCode === 0 && d.errors?.length === 0 && d.rows?.length === 36 &&
    d.totals?.DIFF === 0 && d.totals.MISSING === 0 && d.totals.SIZE === 0 &&
    (d.totals.NO_UNMASKED_PIXELS ?? 0) === 0 && d.totals.SAME + d.totals.WITHIN === 36, 'Diff không đạt 36/36');
  need(d.useMasks === true && d.maxRatio === .001 && ((d.threshold === 2 && d.inclusive === true) ||
    (legacy && d.threshold === 2.3 && d.inclusive === false)), 'Sai ngưỡng diff của bộ ảnh');
  for (const [side, run] of [[d.base, first], [d.head, second]]) {
    need(side?.length === 1 && side[0].manifestSha256 === run.sha256 && side[0].refSha === run.m.refSha,
      'SHA-256 manifest không khớp diff');
  }
  // Chỉ đọc tương thích các mốc đã đóng băng trước khi có hash báo cáo.
  // Mọi lượt freeze mới đều phải dùng kết quả diff có hash.
  const oldReport = frozen && !Object.hasOwn(d.totals, 'NO_UNMASKED_PIXELS') &&
    !Object.hasOwn(d, 'markdownSha256') && d.rows.every(r => !Object.hasOwn(r, 'mapSha256'));
  if (oldReport) console.log(first.m.platform + ' · Báo cáo cũ chưa có SHA-256 của diff.md và bản đồ.');
  else need(d.markdownSha256 === digest(read(path.join(dir, 'diff.md'))), 'Sai SHA-256 · diff.md');
  const rows = new Map(d.rows.map(row => [row.file, row]));
  const maps = [];
  for (const [file, c] of first.cells) {
    const r = rows.get(file);
    const warning = maskGeometryWarning({ manifest: first.m, cell: c },
      { manifest: second.m, cell: second.cells.get(file) }, c.width, c.height);
    need(warning !== 'MASK_CHANGED', 'MASK_CHANGED · ' + file);
    if (warning) need(r?.warnings?.includes(warning), 'Thiếu cảnh báo ' + warning + ' · ' + file);
    need(r?.baseSha256 === c.sha256 && r.headSha256 === second.cells.get(file).sha256 &&
      ['SAME','WITHIN'].includes(r.status) && r.comparedPixels > 0 && Number.isSafeInteger(r.count) && r.count >= 0 &&
      r.ratio === r.count / r.comparedPixels && r.ratio <= d.maxRatio, 'Diff không khớp ô · ' + file);
    if (r.count) {
      need(r.map === 'maps/' + file, 'Thiếu bản đồ · ' + file);
      if (!oldReport) need(r.mapSha256 === digest(read(path.join(dir, 'maps', file))), 'Sai SHA-256 bản đồ · ' + file);
      maps.push(file);
    }
  }
  return { maps, diffSha256: digest(bytes) };
}

function inspect(platform, firstDir, secondDir, diffDir, frozen) {
  const names = plan(platform).map(c => c.file);
  const files = ['manifest.json', ...names];
  // Mốc 7bc9f36 đặt manifest lượt hai cạnh manifest lượt đầu.
  const legacy = frozen && fs.existsSync(plain(path.join(firstDir, 'manifest-run2.json')));
  const secondFile = frozen ? 'manifest-run2.json' : 'manifest.json';
  if (frozen) inventory(firstDir, legacy ? [...files, secondFile] : files, ['diff']);
  else {
    for (const dir of [firstDir, secondDir]) inventory(dir, files, [], ['run.log', '.done']);
  }
  const first = manifest(path.join(firstDir, 'manifest.json'), platform);
  const head = path.join(legacy ? firstDir : secondDir, secondFile);
  const second = manifest(head, platform);
  need(first.sha256 !== second.sha256, 'Cần hai lượt chụp độc lập');
  need(isDeepStrictEqual(environment(first), environment(second)), 'Môi trường hai lượt khác nhau · ' + platform);
  checkPng(firstDir, first.cells);
  if (!frozen) checkPng(secondDir, second.cells);
  const { maps, diffSha256 } = checkDiff(diffDir, first, second, { legacy, frozen });
  inventory(diffDir, ['diff.json','diff.md', ...(frozen && !legacy ? [secondFile] : [])], maps.length ? ['maps'] : []);
  if (maps.length) inventory(path.join(diffDir, 'maps'), maps);
  return { refSha: first.m.refSha, platform, firstDir, files, diffDir, maps, head,
    manifestSha256: first.sha256, diffSha256 };
}

function sameRef(sets) {
  need(sets[0].refSha === sets[1].refSha, 'Windows và AVD khác refSha');
  return sets[0].refSha;
}

export function verifyBaseline(arg) {
  const dir = directory(arg);
  inventory(dir, [], platforms, ['README.txt']);
  const sets = platforms.map(platform => {
    const folder = path.join(dir, platform), diff = path.join(folder, 'diff');
    return inspect(platform, folder, diff, diff, true);
  });
  const refSha = sameRef(sets);
  console.log('Đã xác minh 36 Windows + 36 AVD · ' + refSha);
  for (const { platform, manifestSha256, diffSha256 } of sets) {
    console.log('SHA-256', platform + '/manifest.json', manifestSha256);
    console.log('SHA-256', platform + '/diff/diff.json', diffSha256);
  }
  return refSha;
}

function inspectRuns(args) {
  const sets = platforms.map(p => inspect(p, directory(args[p + '1']), directory(args[p + '2']),
    directory(args['diff-' + p]), false));
  sameRef(sets);
  return sets;
}

export function freezeBaseline(args) {
  const dest = directory(args.dest);
  need(!fs.existsSync(dest), 'Mốc đã tồn tại. Không ghi đè.');
  const sets = inspectRuns(args);
  // Tạo độc quyền sau khi kiểm cả bốn lượt. Không chép log, profile hoặc thư mục tùy ý.
  outputDir(dest, { freeze: true });
  const copy = (file, to) => fs.copyFileSync(plain(file), plain(to), fs.constants.COPYFILE_EXCL);
  for (const { platform, firstDir, files, head, diffDir, maps } of sets) {
    const folder = path.join(dest, platform), diff = path.join(folder, 'diff');
    fs.mkdirSync(folder);
    fs.mkdirSync(diff);
    for (const file of files) copy(path.join(firstDir, file), path.join(folder, file));
    for (const file of ['diff.md','diff.json']) copy(path.join(diffDir, file), path.join(diff, file));
    copy(head, path.join(diff, 'manifest-run2.json'));
    if (maps.length) fs.mkdirSync(path.join(diff, 'maps'));
    for (const file of maps) copy(path.join(diffDir, 'maps', file), path.join(diff, 'maps', file));
  }
  return verifyBaseline(dest);
}

async function main([action, ...argv]) {
  if (action === 'diff') return runDiff(argv);
  if (action === 'capture-win') return (await import('./windows/capture-win.mjs')).captureWin(argv);
  if (action === 'capture-avd') return (await import('./android/capture-android.mjs')).captureAvd(argv);
  need(action === 'verify' || action === 'freeze', 'Dùng baseline capture-win|capture-avd|diff|freeze|verify');
  const names = action === 'verify' ? ['dir'] : ['win1','win2','avd1','avd2','diff-win','diff-avd'];
  const options = Object.fromEntries(names.map(name => [name, { type: 'string' }]));
  if (action === 'freeze') Object.assign(options, { dest: { type: 'string' }, 'dry-run': { type: 'boolean' } });
  const { values } = parseArgs({ args: argv, options });
  for (const name of names) need(values[name]?.trim(), 'Thiếu --' + name);
  if (action === 'verify') verifyBaseline(values.dir);
  else if (values['dry-run']) {
    const [first] = inspectRuns(values);
    console.log('Hai lượt ổn định trên Windows và AVD · chưa đóng băng · ' + first.refSha);
  } else {
    need(values.dest?.trim(), 'Thiếu --dest');
    freezeBaseline(values);
  }
  return 0;
}

if (import.meta.main) {
  try { process.exitCode = await main(process.argv.slice(2)); }
  catch (e) {
    console.error(e instanceof Missing ? clean(e) : 'Kiểm tra tham số, quyền truy cập, JSON và PNG của bộ ảnh.');
    process.exitCode = 2;
  }
}
