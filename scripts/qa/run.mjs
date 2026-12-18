import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { artifacts, clean, command, matrix, Missing, need, newRun, record, root, save, seedHash } from './common.mjs';
import { windows } from './windows.mjs';
import { readQaBuild } from './qa-exe.mjs';
import { avdOptions, device, emulator, readApk } from './android-host.mjs';
import { restoreSeed } from './android-seed.mjs';
import { android, init, screen } from './android.mjs';
import { v9ImagesComplete, v9Operations, v9Target } from './android-v9.mjs';
import { dkaTrendRows } from './android-dka.mjs';
import { runAx } from './android-ax.mjs';
import { imeReport, imeCsv } from './ime-measure.mjs';
import { alert, trialSummary } from './retention.mjs';

const reference = {
  IME: 'RM-03 · khoảng hở ô nhập ≥ 8 dp trên AVD',
  AX: 'RM-02 · cây UI khi mở lại',
  AXPRIME: 'RM-02 · cây UI sau --windows đầu lượt',
  HEAP: 'RM-02 · đường GC root sau tái tạo Activity',
  DKA: 'RM-02 · Home với NO_HISTORY và 2 lượt Back thường',
  'DIAG-EXIT': 'RM-02 · luồng, stack và lý do thoát sau Back',
  V2: 'A/C lỗi Enter, BODY nộp được · V2-enter-focus.json',
  V5: 'QA-Q001 Tốt 4 tháng → 49 ngày, thẻ 3 ngày khớp · V5-fsrs-labels-run1-QA-Q001.json',
  V9: 'Abort 8/8, theme mất khi Back nhanh, giữ sau 15 s · android/V9-t2,t3,t8',
  V10: 'Ô chọn 39 px, chip 44/30 px, status bar 33 px · android/V10-nodes.txt',
  V11: 'Về launcher 5/5 · android/V11-results.txt',
  'H-006': 'V7 chỉ mô phỏng · V7-overflow.json',
  'H-020': 'V1 máy có digitizer, nút 48 px · V1-compare.json',
  'H-002': 'Chưa đo ba loại bản ghi',
  Matrix: '08_SCREENSHOTS/windows và android',
};
const platform = { win: ['V2','V5','H-020','H-006','Matrix'], avd: ['V5','V9','V10','V11','H-002','DIAG-EXIT','DKA','HEAP','AX','AXPRIME','IME'], device: ['H-002'] };
const [cases, targets, repeatText, output = artifacts, ...flags] = process.argv.slice(2);
const repeat = Number(repeatText);
need(Number.isInteger(repeat) && repeat > 0 && repeat <= 100, 'Sai Repeat');
const chosen = cases.split(',').map(s => need(Object.keys(reference).find(k => k.toLowerCase() === s.toLowerCase()), 'Sai ca'));
const selected = new Set(targets.toLowerCase().split(','));
need([...selected].every(t => Object.hasOwn(platform, t)), 'Sai target');
const qaArg = flags.find(f => f.startsWith('--qa-exe='));
need(!qaArg || (selected.has('win') && !flags.includes('--cdp-via-policy')),
  'QaExe cần target win và không dùng cùng CdpViaPolicy');
const build = qaArg ? readQaBuild(qaArg.slice('--qa-exe='.length)) : null;
if (flags.includes('--baseline')) chosen.push('H-006','H-020','Matrix','H-002');
const requested = [...new Set(chosen)];
const validTarget = v9Target(flags);
const v9Ops = v9Operations(flags, validTarget ?? repeat);
need(!(validTarget || flags.some(f => f.startsWith('--v9-ops='))) || (requested.includes('V9') && selected.has('avd')),
  'V9Ops và ValidTarget cần ca V9 trên AVD');
const avd = avdOptions(flags, selected);
// Baseline win,avd chạy V5 trên Windows. Android cần lượt riêng có APK w4qa và seed.
const v5Avd = requested.includes('V5') && selected.has('avd') && !selected.has('win');
if (v5Avd) need(avd.seed && flags.some(f => f.startsWith('--apk=')), 'V5 AVD cần -AppId app.anesthesiastudyhub.rs.w4qa -Apk <APK QA> -Seed');
const ax = requested.some(id => id === 'AX' || id === 'AXPRIME');
if (ax) {
  need(requested.length === 1 && repeat <= 25 && avd.seed && flags.some(f => f.startsWith('--apk=')),
    'Chạy riêng AX hoặc AXPRIME với AVD, APK w4qa, seed và tối đa 25 Home');
}
if (requested.includes('HEAP')) {
  need(avd.seed && flags.some(f => f.startsWith('--apk=')),
    'HEAP cần -Targets avd -AppId app.anesthesiastudyhub.rs.w4qa -Apk <APK QA> -Seed');
}
const apk = readApk(flags, selected);
need(!avd.seed || apk, 'Seed cần -Apk w4qa đã xác minh trên AVD');
need(!(apk || avd.seed) || requested.some(id => platform.avd.includes(id)), 'Apk và Seed cần ca chạy trên AVD');

function revision() {
  try { return command('git', ['-C',root,'rev-parse','HEAD']); }
  catch {
    // Hỗ trợ worktree có loose ref khi git.exe ngoài sandbox.
    const link = fs.readFileSync(path.join(root,'.git'), 'utf8').trim();
    const local = path.resolve(root, need(link.match(/^gitdir: (.+)$/), 'Không rõ gitdir')[1]);
    const common = path.resolve(local, fs.readFileSync(path.join(local,'commondir'),'utf8').trim());
    const ref = fs.readFileSync(path.join(local, 'HEAD'), 'utf8').trim();
    need(/^ref: refs\/heads\/[\w/-]+$/.test(ref), 'Không xác định được nhánh');
    return fs.readFileSync(path.join(common,ref.slice(5)),'utf8').trim();
  }
}
const sha = revision();
const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
const runId = randomUUID();
const dir = newRun(output, sha, runId, date);
const results = [];
for (const id of requested) {
  const eligible = [...selected].filter(t => platform[t].includes(id) && (id !== 'V5' || t !== 'avd' || v5Avd));
  if (id === 'H-002' && flags.includes('--baseline') && !eligible.includes('device')) eligible.push('device');
  for (const target of eligible.length ? eligible : ['none']) {
    const env = { type: target === 'win' ? 'win-real' : target, build: null, api: null, theme: null,
      input: null, dpi: null, fontScale: null, width: null, height: null };
    if (target === 'win') env.os = 'Windows ' + os.release();
    results.push({ id, target, key: id + '-' + target, status: 'NOT_TESTED',
      ...(id === 'IME' && target === 'avd' && { ime: imeReport() }),
      reason: !selected.has(target) ? 'Chưa chọn môi trường phù hợp' : 'Chưa chạy', env, steps: [], images: [] });
  }
}
const run = { sha, runId, date, started: new Date().toISOString(), repeat, results,
  ...(requested.includes('V9') && { v9Ops, validTarget }),
  cdpMethod: build ? 'tauri-config' : flags.includes('--cdp-via-policy') ? 'policy-hkcu' : 'env',
  ...(build && { exeKind: build.exeKind, refSha: build.refSha, exeSha256: build.exeSha256, port: build.port }),
  ...(selected.has('avd') && { appId: avd.appId, apkSha256: apk?.apkSha256 ?? null, seedSha256: null, seedRestored: false }),
  ...(apk && { applicationId: apk.applicationId, versionCode: apk.versionCode, certificateSha256: apk.certificateSha256 }),
  appBaseline: apk || avd.appId.endsWith('.w4qa') ? null : 'v0.3.0 · c3bde5e', seed: { file: 'ash_ui_audit_seed.zip', expectedSha256: seedHash },
  matrix: requested.includes('Matrix') ? matrix() : [], reference: 'ui-audit-2026-12-17/08_SCREENSHOTS/_verify/data' };
const flush = () => {
  const p0 = results.some(r => r.p0);
  const lines = [p0 ? '**' + alert + '**\n' : '', '# RM-00 · ' + sha.slice(0,7), '',
    'Đối chiếu ' + run.reference, '', '| Ca | Audit 17–18/12 | Lượt này |', '|---|---|---|'];
  for (const r of results) {
    if (r.trials) r.byKind = trialSummary(r.trials);
    save(path.join(dir,r.key + '.json'),r);
    if (r.ime) fs.writeFileSync(path.join(dir,r.key + '.csv'), imeCsv(r.ime.rows));
    lines.push(`| [${r.key}](${r.key}.json) | ${reference[r.id]} | ${r.status} ${r.reason || ''} · ${r.images.length} ảnh |`);
    if (r.ime) {
      const rows = r.ime.rows;
      lines.push('| ↳ [CSV theo ô](IME-avd.csv) | Giả lập · Gboard/Laban Key và Telex/VNI thật NOT_TESTED | ' +
        rows.filter(x => x.status === 'PASS').length + '/' + rows.length + ' đạt · ' +
        rows.filter(x => x.status === 'NOT_TESTED').length + ' NOT_TESTED |');
    }
    if (r.heap?.counts) {
      const { activities, webViews, paths, unreachable } = r.heap.counts;
      lines.push(`| ↳ [GC root](${r.key}/hprof-roots.md) | ${repeat} Home · ${activities} Activity · ${webViews} WebView | ${paths} đường · ${unreachable} không tìm thấy đường |`);
    }
    if (r.dka) {
      const { homePassed, backPassed, failedRounds, notTestedRounds, pidChanged, FORTIFY, blank } = r.dka;
      lines.push(`| ↳ DKA | Home ${homePassed}/${repeat} · Back ${backPassed}/2 | Đổi PID ${pidChanged} · FORTIFY ${FORTIFY} · ảnh thiếu tương phản ${blank} · thiếu nút ${r.dka.missingControl} · lỗi ${failedRounds.join(', ') || '—'} · NOT_TESTED ${notTestedRounds.join(', ') || '—'} |`);
      lines.push(...dkaTrendRows(r.dka));
    }
    if (r.v9) {
      const { repeat, abort, lostChange, notTested, byMode, byOp, validRounds, passedRounds } = r.v9;
      const target = r.v9.validTarget ? `/${r.v9.validTarget}` : '';
      const cap = r.v9.maxRounds ? `/${r.v9.maxRounds}` : '';
      lines.push(`| ↳ V9 · ${repeat}${cap} vòng | ${validRounds}${target} hợp lệ · ${passedRounds} đạt | ${abort} vòng abort · ${lostChange} vòng mất thay đổi · ${notTested} vòng chưa kết luận |`);
      for (const op of byOp) {
        lines.push(`| ↳ ${op.op} · ${op.total} vòng | ${op.validRounds} hợp lệ · ${op.passedRounds} đạt | ngoài ngưỡng nhắm (500 < ms ≤ 1.000) vòng ${op.outsideTarget.join(', ') || '—'} · không hợp lệ (> 1.000 ms) vòng ${op.invalid.join(', ') || '—'} |`);
      }
      for (const m of byMode) {
        const times = m.toBackMs;
        const range = times.length ? `${Math.min(...times).toFixed(3)}–${Math.max(...times).toFixed(3)} ms (n=${times.length})` : 'chưa đo';
        lines.push(`| ↳ ${m.mode} | — | abort ${m.abort}/${m.total} · mất thay đổi ${m.lostChange}/${m.total} · thao tác cuối → Back ${range} · chưa kết luận ${m.notTested} |`);
      }
    }
    for (const item of r.byKind ?? []) {
      const detail = item.reason ? `(${item.reason})` : '';
      lines.push(`| ↳ ${item.kind} | — | ${item.status}${detail} · ${item.passed}/${item.total} đạt |`);
    }
    if (r.collection) {
      lines.push('| ↳ Thu mẫu ' + r.id + ' | PC không cảm ứng | ' + r.collection.status + ' · ' +
        r.collection.images + ' ảnh · ' + (r.env.profile ?? 'không báo cảm ứng') + ' |');
    }
    if (r.id === 'H-020' && r.env.monitor) {
      const e = r.env;
      lines.push(`| Win32 thật | Mẫu máy lai riêng còn thiếu | SM_DIGITIZER ${e.SM_DIGITIZER}, SM_MAXIMUMTOUCHES ${e.SM_MAXIMUMTOUCHES}, DPI ${e.dpi} · máy lai NOT_TESTED |`);
    }
  }
  if (run.matrix.length) {
    lines.push('', '## Ma trận theo theme', '', 'Android chỉ đối chiếu ảnh phoneL dọc của audit. Ô trống bằng chứng ghi NOT_TESTED.',
      '', '| Theme | Màn | Windows lượt này | Android 17–18/12 |','|---|---|---|---|');
    for (const cell of run.matrix) lines.push(`| ${cell.theme} | ${cell.title} | ${cell.win || 'NOT_TESTED'} | ${cell.auditPhoneL || 'NOT_TESTED'} |`);
  }
  fs.writeFileSync(path.join(dir,'summary.md'), lines.join('\n') + '\n');
  save(path.join(dir,'run.json'),run);
};
const minimum = { IME: 1, AX: repeat, AXPRIME: repeat, HEAP: repeat, DKA: repeat+2, V2: 6, V5: 9, V10: 1, V11: repeat*10, Matrix: 36, 'H-020': 2, 'H-002': 120, 'DIAG-EXIT': 0 };
async function execute(r, fn) {
  const c = record(dir, r, flush);
  try {
    const bug = await fn(c);
    need(typeof bug === 'boolean' && r.steps.length, 'Thiếu kết quả');
    // Một abort đã xác nhận vẫn là bằng chứng khi app chết trước ảnh mở lại.
    const confirmedV9 = r.id === 'V9' && bug && r.v9.rounds.some(t => t.status === 'PRODUCT_BUG_REPRODUCED');
    const failedDka = r.id === 'DKA' && bug && r.dka.failedRounds.length > 0;
    const skipped = r.id === 'V11' ? r.steps.filter(t => t.inApp === false).length : 0;
    const required = r.key === 'V5-avd' ? 5 : minimum[r.id] - skipped;
    const enough = r.id === 'V9' ? v9ImagesComplete(r) : r.images.length >= required;
    need(r.p0 || (r.env.theme && r.env.build && (confirmedV9 || failedDka || enough) &&
      r.images.every(file => fs.statSync(path.join(dir,file)).size > 0)), 'Thiếu metadata hoặc ảnh');
    r.status = bug ? 'PRODUCT_BUG_REPRODUCED' : 'PASS';
    delete r.reason;
  } catch (e) {
    r.status = e instanceof Missing || e.name === 'TimeoutError' || ['EPERM','EACCES','ENOENT'].includes(e.code)
      ? 'NOT_TESTED' : 'HARNESS_ERROR';
    r.reason = clean(e);
  }
  flush();
  console.log(r.key, r.status, r.reason || '');
}

console.log(date + '/baseline/' + sha.slice(0,7) + '/' + runId);
flush();
for (const r of results.filter(x => x.target === 'win')) {
  await execute(r, c => windows(c, run, process.env.ASH_QA_WIN_BLOCKED, build));
}
for (const target of ['avd','device']) {
  const group = results.filter(r => r.target === target);
  if (!group.length) continue;
  if (results.some(r => r.p0)) break;
  const use = async host => {
    const a = screen(host);
    try {
      if (target === 'avd') a.symDir = avd.symDir;
      const restore = target === 'avd' && avd.seed ? () => restoreSeed(a, run,
        png => record(dir, group[0], flush).shot('seed-error', png)) : null;
      await init(a, target, restore);
      if (v5Avd) need(run.seedRestored && run.seedSha256 === seedHash, 'V5 thiếu seed synthetic');
      if (group.some(r => r.id === 'HEAP')) need(run.seedRestored && run.seedSha256 === seedHash, 'HEAP thiếu seed synthetic');
      if (ax) need(run.seedRestored && run.seedSha256 === seedHash, 'AX thiếu seed synthetic');
      for (const r of group) {
        Object.assign(r.env, host.info);
        if (r.id === 'V9') r.env.input = 'UiAutomation · fast trên AVD, adb input · điều hướng và control';
        await execute(r, c => ax ? runAx(host, c, repeat, Date.parse(run.started)) : android(a, c, repeat, v9Ops, validTarget));
        if (r.p0 || r.status === 'HARNESS_ERROR') break;
      }
    } finally {
      if (target === 'device' && host.info.theme && !a.stopped() && a.active()) await a.exit();
    }
  };
  try {
    if (target === 'avd') {
      if (process.env.ASH_QA_AVD_BLOCKED) throw new Missing(process.env.ASH_QA_AVD_BLOCKED);
      await emulator(use, apk, avd.appId, requested.includes('IME'));
    } else {
      need(selected.has('device'), 'NP05J chưa sẵn sàng · không thao tác');
      await use(device(flags.includes('--device-confirmed')));
    }
  } catch (e) {
    for (const r of group) {
      if (r.reason === 'Chưa chạy' || !selected.has(target)) {
        r.reason = clean(e);
        if (!(e instanceof Missing)) r.status = 'HARNESS_ERROR';
      } else run.cleanupError = clean(e);
    }
    console.log(target, clean(e));
  }
  flush();
}
run.finished = new Date().toISOString();
flush();
if (results.some(r => r.p0)) { console.error(alert); process.exitCode = 3; }
else if (run.cleanupError || results.some(r => r.status === 'HARNESS_ERROR')) process.exitCode = 2;
else if (results.some(r => r.status === 'NOT_TESTED')) process.exitCode = 1;
