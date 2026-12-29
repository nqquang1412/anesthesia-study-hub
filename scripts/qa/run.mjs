import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import { artifacts, checkRun, clean, command, matrix, Missing, need, newRun, record, root, save, seedHash, runWithSignals } from './shared/common.mjs';
import { windows } from './windows/windows.mjs';
import { readQaBuild } from './windows/qa-exe.mjs';
import { avdOptions, deviceDisabled, deviceSession, emulator, qaPkg, readApk } from './android/android-host.mjs';
import { restoreSeed, restoreSeedDevice } from './android/android-seed.mjs';
import { android, androidGroup, init, requireAvdSeed, screen } from './android/android.mjs';
import { parseImeLayout } from './android/android-ime-vi.mjs';
import { v9ImagesComplete, v9Operations, v9Target } from './android/android-v9.mjs';
import { v11ImagesComplete } from './android/android-v11.mjs';
import { dkaTrendRows } from './android/android-dka.mjs';
import { runAx } from './android/android-ax.mjs';
import { imeReport, imeCsv, imeSummary } from './shared/ime-measure.mjs';
import { sysbarReport, sysbarSummary } from './android/android-sysbar.mjs';
import { v10Report, v10Summary } from './android/android-v10.mjs';
import { alert, trialSummary } from './android/retention.mjs';
import { axeFailure, axeReason, axeReport, axeSummary, deviceReason, finishAxe } from './shared/axe-common.mjs';
import { runAxeWin } from './windows/axe-win.mjs';
import { verifyAxeApk } from './android/axe-android.mjs';

const reference = {
  Axe: '#172 · axe-core 4.14.1 · 36 ô Matrix',
  RM08: 'RM-08 · Kết quả Thi thử, chuyên đề yếu nhất và bảng tỷ lệ',
  SYSBAR: 'RM-07 · 36 ô Matrix + Studio, preflight và sau đóng palette',
  IME: 'RM-03 · khoảng hở ô nhập ≥ 8 dp trên AVD/NP05J',
  'IME-VI': 'RM-03 · Telex/VNI trên Gboard NP05J (Laban Key NOT_TESTED)',
  PBACK: 'ASH-UX-074 · predictive Back Android 16 trên NP05J (Tổng quan + lớp phủ)',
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
  'H-006': 'RM-06 (#144) · xác minh màn vật lý riêng',
  'H-020': 'V1 máy có digitizer, nút 48 px · V1-compare.json',
  'COLD-START': 'RM-02 · khởi động lạnh (force-stop gói QA) giữ theme, phông đọc, mục tiêu ôn',
  'H-002': 'Lưu bền highlight, ghi chú, thẻ sau thoát nhanh (Back lặp + mở lại lạnh QA)',
  Matrix: '08_SCREENSHOTS/windows và android',
};
const platform = {
  win: ['V2','V5','H-020','H-006','Matrix','Axe','RM08'],
  avd: ['V5','V9','V10','V11','SYSBAR','RM08','H-002','COLD-START','DIAG-EXIT','DKA','HEAP','AX','AXPRIME','IME','Axe'],
  device: ['V5','V9','V10','V11','SYSBAR','RM08','IME','IME-VI','H-002','COLD-START','PBACK','Matrix'],
};
const [cases, targets, repeatText, output = artifacts, ...flags] = process.argv.slice(2);
const selected = new Set(targets.toLowerCase().split(','));
const chosen = cases.split(',').map(s => need(Object.keys(reference).find(k => k.toLowerCase() === s.toLowerCase()), 'Sai ca'));
const axe = chosen.includes('Axe');
const isDevice = selected.has('device');
const deviceConfirmed = flags.includes('--device-confirmed');
if (isDevice) {
  need(!axe, deviceReason);
  need(selected.size === 1, 'Target device phải chạy riêng, không gộp cùng win hoặc avd');
  need(deviceConfirmed, 'Target device bắt buộc truyền -DeviceConfirmed / --device-confirmed');
  need(process.env.ASH_QA_DEVICE, 'Target device bắt buộc đặt biến môi trường ASH_QA_DEVICE');
}
const repeat = Number(repeatText);
need(Number.isInteger(repeat) && repeat > 0 && repeat <= 100, 'Sai Repeat');
need([...selected].every(t => Object.hasOwn(platform, t)), 'Sai target');
const qaArg = flags.find(f => f.startsWith('--qa-exe='));
need(!qaArg || (selected.has('win') && !flags.includes('--cdp-via-policy')),
  'QaExe cần target win và không dùng cùng CdpViaPolicy');
const build = qaArg ? readQaBuild(qaArg.slice('--qa-exe='.length)) : null;
if (flags.includes('--baseline')) chosen.push('H-006','H-020','Matrix','H-002');
const requested = [...new Set(chosen)];
const emptyPreflight = flags.includes('--axe-empty-preflight');
need(!emptyPreflight || (axe && selected.has('win')), '-AxeEmptyPreflight cần -Cases Axe -Targets win');
if (axe && selected.has('win')) need(build, 'Axe-win cần -QaExe <thư mục EXE QA có CDP>');
if (isDevice) {
  const unsupported = requested.filter(id => !platform.device.includes(id));
  need(!unsupported.length, 'Ca không chạy trên target device: ' + unsupported.join(', '));
}
const imeAutoType = flags.includes('--ime-auto-type');
const autoRotate = flags.includes('--auto-rotate');
need(!imeAutoType || (isDevice && requested.includes('IME-VI')), '--ime-auto-type chỉ dùng với -Cases IME-VI -Targets device');
need(!autoRotate || isDevice, '--auto-rotate chỉ dùng với -Targets device');
const imeLayout = parseImeLayout(flags, requested.includes('IME-VI'));
if (requested.includes('IME-VI') || requested.includes('PBACK')) {
  need(isDevice, 'IME-VI và PBACK chỉ chạy với -Targets device -DeviceConfirmed');
}
const strict = flags.includes('--v9-strict'), forceStop = flags.includes('--v9-force-stop');
need(!flags.some(f => /^--v9-(strict|force-stop).+/.test(f)), 'V9Strict và V9ForceStop không nhận giá trị');
need(!forceStop || strict, 'V9ForceStop cần V9Strict');
const validTarget = v9Target(flags) ?? (strict ? repeat : undefined);
const v9Ops = v9Operations(flags, validTarget ?? repeat);
need(!(validTarget || flags.some(f => f.startsWith('--v9-ops='))) || (requested.includes('V9') && (selected.has('avd') || isDevice)),
  'V9Ops và ValidTarget cần ca V9 trên AVD hoặc device');
const avd = avdOptions(flags, selected);
if (axe && selected.has('avd')) {
  need(avd.appId === qaPkg && avd.seed && flags.some(f => f.startsWith('--apk=')),
    'Axe-avd cần -AppId ' + qaPkg + ' -Apk <APK QA x86_64> -Seed');
}
need(!strict || avd.appId === qaPkg, 'V9 nghiêm chỉ dùng với .w4qa');
if (requested.includes('RM08')) {
  if (selected.has('win')) need(build,'RM08 Windows cần -QaExe của bản QA CDP');
  if (isDevice || selected.has('avd')) need(avd.appId === qaPkg,'RM08 chỉ dùng gói .w4qa');
}
if (requested.includes('SYSBAR')) {
  need((selected.has('avd') || isDevice) && avd.appId === qaPkg, 'SYSBAR cần AVD hoặc NP05J và -AppId ' + qaPkg);
}
// Baseline win,avd chạy V5 trên Windows. Android AVD cần lượt riêng có APK w4qa và seed.
const v5Avd = requested.includes('V5') && selected.has('avd') && !selected.has('win');
if (v5Avd) need(avd.seed && flags.some(f => f.startsWith('--apk=')), 'V5 AVD cần -AppId app.anesthesiastudyhub.rs.w4qa -Apk <APK QA> -Seed');
const ax = requested.some(id => id === 'AX' || id === 'AXPRIME');
if (ax) {
  need(selected.has('avd') && requested.length === 1 && repeat <= 25 && avd.seed && flags.some(f => f.startsWith('--apk=')),
    'Chạy riêng AX hoặc AXPRIME với AVD, APK w4qa, seed và tối đa 25 Home');
}
if (requested.includes('HEAP')) {
  need(selected.has('avd') && avd.seed && flags.some(f => f.startsWith('--apk=')),
    'HEAP cần -Targets avd -AppId app.anesthesiastudyhub.rs.w4qa -Apk <APK QA> -Seed');
}
if (requested.includes('COLD-START')) {
  if (selected.has('avd')) {
    need(avd.appId === qaPkg && avd.seed && flags.some(f => f.startsWith('--apk=')),
      'COLD-START cần -Targets avd -AppId app.anesthesiastudyhub.rs.w4qa -Apk <APK QA> -Seed');
  } else {
    need(isDevice && avd.appId === qaPkg, 'COLD-START trên device cần -AppId ' + qaPkg);
  }
}
const apk = readApk(flags, selected);
if (selected.has('avd')) {
  if (axe) verifyAxeApk(apk);
  need(!avd.seed || apk, 'Seed cần -Apk w4qa đã xác minh trên AVD');
  need(!(apk || avd.seed) || requested.some(id => platform.avd.includes(id)), 'Apk và Seed cần ca chạy trên AVD');
}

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
const winCdp = build ? 'tauri-config' : flags.includes('--cdp-via-policy') ? 'policy-hkcu' : 'env';
const avdCdp = 'webview_devtools_remote_<pid>';
for (const id of requested) {
  const eligible = [...selected].filter(t => platform[t].includes(id) && (id !== 'V5' || t !== 'avd' || v5Avd));
  if (id === 'H-002' && flags.includes('--baseline') && !eligible.includes('device')) eligible.push('device');
  for (const target of eligible.length ? eligible : ['none']) {
    const env = { type: target === 'win' ? 'win-real' : target, build: null, api: null, theme: null,
      input: null, dpi: null, fontScale: null, width: null, height: null };
    if (target === 'win') env.os = 'Windows ' + os.release();
    results.push({ id, target, key: id + '-' + target, status: 'NOT_TESTED',
      ...(target === 'win' && id !== 'H-006' && { cdpMethod: winCdp }),
      ...(target === 'avd' && ['Axe', 'V10'].includes(id) && { cdpMethod: avdCdp }),
      ...(id === 'Axe' && { axe: axeReport(target, emptyPreflight) }),
      ...(id === 'V2' && target === 'win' && { physicalIme:{ Telex:'NOT_TESTED', VNI:'NOT_TESTED',
        reason:'Cần gõ bằng bộ gõ thật trên Windows' } }),
      ...(id === 'IME' && (target === 'avd' || target === 'device') && { ime: imeReport(target) }),
      ...(id === 'SYSBAR' && { sysbar:sysbarReport() }),
      ...(id === 'V10' && target !== 'none' && { v10:v10Report(target) }),
      reason: target === 'device' && !selected.has('device') ? deviceDisabled : !selected.has(target) ? 'Chưa chọn môi trường phù hợp' : 'Chưa chạy', env, steps: [], images: [] });
  }
}
const run = { sha, runId, date, started: new Date().toISOString(), repeat, results,
  ...(requested.includes('V9') && { v9Ops, validTarget, v9Strict:strict, v9ForceStop:forceStop }),
  ...(selected.size === 1 && { cdpMethod: results.find(r => r.cdpMethod)?.cdpMethod }),
  ...(build && { exeKind: build.exeKind, refSha: build.refSha, exeSha256: build.exeSha256, port: build.port }),
  ...((selected.has('avd') || isDevice) && { appId: avd.appId, apkSha256: apk?.apkSha256 ?? null, seedSha256: null, seedRestored: false }),
  ...(imeLayout && { imeLayout }),
  ...(isDevice && { imeAutoType, autoRotate }),
  ...(apk && {
    applicationId: apk.applicationId, versionCode: apk.versionCode, certificateSha256: apk.certificateSha256,
    apkRefSha: apk.apkRefSha ?? null, apkBuild: apk.apkBuild ?? null,
    ...(apk.apkAbi && { apkAbi: apk.apkAbi }),
    ...(apk.apkBuildWarning && { apkBuildWarning: apk.apkBuildWarning }),
  }),
  appBaseline: axe || apk || avd.appId.endsWith('.w4qa') ? null : 'v0.3.0 · c3bde5e', seed: { file: 'ash_ui_audit_seed.zip', expectedSha256: seedHash },
  matrix: requested.includes('Matrix') ? matrix() : [], reference: 'ui-audit-2026-12-17/08_SCREENSHOTS/_verify/data' };
const flush = () => {
  const p0 = results.some(r => r.p0);
  const apkMetaLine = apk ? (
    apk.apkRefSha
      ? `APK QA: \`refSha=${apk.apkRefSha.slice(0,7)}\` (\`${apk.apkRefSha}\`) · \`apkSha256=${apk.apkSha256.slice(0,12)}…\` · \`${path.basename(apk.apkBuild)}\``
      : `**Cảnh báo truy vết APK:** ${apk.apkBuildWarning} · \`apkSha256=${apk.apkSha256.slice(0,12)}…\``
  ) : null;
  const deviceMetaLine = run.device
    ? `NP05J thật: \`model=${run.device.model}\` · \`API ${run.device.api}\` · \`${run.device.abi}\` · \`serialHash=${run.device.serialHashPrefix}…\` · \`fontRestored=${run.device.restored}\`` +
      (run.device.rotationSettings ? ` · \`rotationRestored=${run.device.rotationSettings.restored}\`` : '')
    : null;
  const lines = [p0 ? '**' + alert + '**\n' : '', '# RM-00 · ' + sha.slice(0,7), '',
    ...(run.interrupted ? ['**Đã ngắt lượt** · ' + run.interrupted, ''] : []),
    ...(run.cleanupError ? ['**Cảnh báo khi dọn dẹp** · ' + run.cleanupError, ''] : []),
    ...(apkMetaLine ? [apkMetaLine, ''] : []),
    ...(deviceMetaLine ? [deviceMetaLine, ''] : []),
    'Đối chiếu ' + run.reference, '', '| Ca | Audit 17–18/12 | Lượt này |', '|---|---|---|'];
  for (const r of results) {
    if (r.trials) r.byKind = trialSummary(r.trials);
    save(path.join(dir,r.key + '.json'),r);
    if (r.ime) fs.writeFileSync(path.join(dir,r.key + '.csv'), imeCsv(r.ime.rows));
    let displayStatus = r.status;
    let displayReason = r.reason || '';
    if (r.ime) {
      const s = imeSummary(r.ime.rows);
      if (s.measured > 0 && r.status === 'NOT_TESTED' && r.reason === 'Chưa chạy') {
        displayReason = `${s.pass}/${s.total} đạt · ${s.bug} PRODUCT_BUG_REPRODUCED · ${s.notTested} NOT_TESTED (đang chạy)`;
      }
    }
    const detail = [displayStatus, displayReason].filter(Boolean).join(' ');
    lines.push(`| [${r.key}](${r.key}.json) | ${reference[r.id]} | ${detail} · ${r.images.length} ảnh |`);
    if (r.rm08) {
      const { cells,themeRestore,axe } = r.rm08;
      const note = themeRestore ? 'Khôi phục theme ' + (themeRestore.restored ? 'PASS' : 'chưa xác nhận')
        : 'axe ' + axe.status;
      lines.push(`| ↳ RM08 · ${r.target} | ${cells.filter(t => t.status === 'PASS').length}/${cells.length} ô đạt | ${note} |`);
      for (const t of cells) lines.push(`| ↳ ${t.id ?? t.theme} | ${t.status} | ${t.reason || '—'} |`);
    }
    if (r.physicalIme) lines.push('| ↳ V2 · gõ tay Windows | Telex và VNI | NOT_TESTED · cần bộ gõ thật |');
    if (r.ime) {
      const s = imeSummary(r.ime.rows);
      const envNote = r.target === 'device'
        ? 'Thiết bị thật NP05J · Gboard · Laban Key NOT_TESTED · Telex/VNI xem IME-VI'
        : 'Giả lập · Gboard/Laban Key và Telex/VNI thật NOT_TESTED';
      lines.push(`| ↳ [CSV theo ô](${r.key}.csv) | ${envNote} | ` +
        `${s.pass}/${s.total} đạt · ${s.bug} PRODUCT_BUG_REPRODUCED · ${s.notTested} NOT_TESTED |`);
    }
    if (r.imeVi) {
      const vi = r.imeVi;
      const appFields = vi.fields.filter(f => f.applicable !== false);
      const passed = appFields.filter(f => f.status === 'PASS').length;
      const bugs = appFields.filter(f => f.status === 'PRODUCT_BUG_REPRODUCED').length;
      const nt = appFields.filter(f => f.status === 'NOT_TESTED').length;
      lines.push(`| ↳ IME-VI (${vi.layout.toUpperCase()}) | Gboard · ${vi.inputMode} · Laban Key NOT_TESTED | ${passed}/${appFields.length} đạt · ${bugs} lỗi · ${nt} NOT_TESTED (Devine NOT_APPLICABLE) |`);
    }
    if (r.pback) {
      const pb = r.pback;
      const logNote = pb.logcatStatus === 'DEVICE_LOGD_DISABLED_NOT_TESTED' ? ' · logcat=NOT_TESTED (logd tắt)' : '';
      lines.push(`| ↳ Predictive Back (API 36) | nav_mode=${pb.navigationMode} · preview=${pb.previewVisual}${logNote} | home=${pb.home?.status ?? 'NOT_TESTED'} · overlay=${pb.overlay?.status ?? 'NOT_TESTED'} |`);
    }
    if (r.coldStart) {
      const cs = r.coldStart;
      lines.push(`| ↳ Khởi động lạnh | PID ${cs.pidBefore ?? '—'} → ${cs.pidAfter ?? '—'} (pidChanged=${cs.pidChanged}) | theme=${cs.uiAfter.theme ?? '—'} · serif=${cs.uiAfter.readingSerif ?? '—'} · goal=${cs.uiAfter.goalVisible} · ui-prefs.json=${cs.uiPrefsFile} |`);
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
      const sources = Object.entries(r.v9.logSources).map(([k,n]) => k + ' × ' + n).join(' · ');
      lines.push(`| ↳ V9 ${r.target} · ${strict ? 'nghiêm' : 'thường'} · ${repeat}${cap} vòng | ${validRounds}${target} hợp lệ · ${passedRounds} đạt · log ${sources} | ${abort} vòng xác nhận abort · ${lostChange} vòng xác nhận mất thay đổi · ${notTested} vòng chưa kết luận |`);
      if (r.v9.events) {
        const counts = Object.entries(r.v9.events).map(([tag,n]) => tag + '=' + (n ?? 'NOT_TESTED')).join(' · ');
        lines.push(`| ↳ ${r.target} · EVENTS_ONLY | ${counts} | FORTIFY và fatal trực tiếp chưa đo |`);
      }
      for (const op of byOp) {
        const threshold = strict ? 'thao tác cuối → thoát > 500 ms' + (forceStop ? ' hoặc thoát → force-stop > 200 ms' : '')
          : `ngoài ngưỡng nhắm (500 < ms ≤ 1.000) vòng ${op.outsideTarget.join(', ') || '—'} · Back cuối → thoát > 1.000 ms`;
        lines.push(`| ↳ ${op.op} · ${op.total} vòng | ${op.validRounds} hợp lệ · ${op.passedRounds} đạt | ${threshold} · không hợp lệ vòng ${op.invalid.join(', ') || '—'} |`);
      }
      for (const m of byMode) {
        const range = times => times.length ? `${Math.min(...times)}–${Math.max(...times)} ms (n=${times.length})` : 'chưa đo';
        if (strict) {
          const early = r.v9.rounds.filter(t => t.earlyExit).map(t => t.round);
          lines.push(`| ↳ V9 · Back liên tiếp | Nhả → nhấn tiếp ${range(m.backGapsMs)} · AX xác nhận → thoát ${range(m.appliedToExitMs)} | Thoát sớm ở vòng ${early.join(', ') || '—'} |`);
          if (forceStop) {
            const late = r.v9.rounds.filter(t => t.exitToForceStopMs > 200).map(t => t.round);
            lines.push(`| ↳ V9 · thoát → force-stop | ${range(m.exitToForceStopMs)} · ngưỡng ≤ 200 ms | Vượt ngưỡng ở vòng ${late.join(', ') || '—'} · thiếu mốc ${m.total-m.exitToForceStopMs.length} vòng |`);
          }
        }
        lines.push(`| ↳ ${m.mode} | Back đầu → thoát ${range(m.firstBackToExitMs)} · Back cuối → thoát ${range(m.lastBackToExitMs)} · thao tác cuối → thoát ${range(m.lastActionToExitMs)} | abort ${m.abort} (chưa rõ ${m.abortUnknown}) · mất thay đổi ${m.lostChange} (chưa rõ ${m.lossUnknown}) · chưa kết luận ${m.notTested} |`);
      }
      const fallback = r.steps.map(t => t.crashEvidence).filter(Boolean);
      if (fallback.length) {
        const unknown = fallback.filter(x => x.status === 'NOT_TESTED');
        lines.push(`| ↳ V9 · DropBox + PID + exit-info | ${fallback.filter(x => x.status === 'PASS').length}/${fallback.length} đạt kiểm tra bổ sung | ${unknown.length} NOT_TESTED · ${[...new Set(unknown.map(x => x.reason))].join(' · ')} |`);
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
  for (const r of results) {
    if (r.axe) {
      const { md, csv } = axeSummary(r);
      lines.push(...md);
      if (run.finished) finishAxe(dir, r, csv);
    }
    if (r.sysbar) lines.push(...sysbarSummary(r.sysbar));
    if (r.v10) lines.push(...v10Summary(r.v10));
  }
  if (run.matrix.length) {
    lines.push('', '## Ma trận theo theme', '', 'Android chỉ đối chiếu ảnh phoneL dọc của audit và ảnh NP05J (khi chạy -Targets device). Ô trống bằng chứng ghi NOT_TESTED.',
      '', '| Theme | Màn | Windows lượt này | NP05J lượt này | Android 17–18/12 |','|---|---|---|---|---|');
    for (const cell of run.matrix) {
      lines.push(`| ${cell.theme} | ${cell.title} | ${cell.win || 'NOT_TESTED'} | ${cell.device || 'NOT_TESTED'} | ${cell.auditPhoneL || 'NOT_TESTED'} |`);
    }
  }
  fs.writeFileSync(path.join(dir,'summary.md'), lines.join('\n') + '\n');
  save(path.join(dir,'run.json'),run);
};
const minimum = { SYSBAR: 36, IME: 1, 'IME-VI': 1, PBACK: 2, 'COLD-START': 4, AX: repeat, AXPRIME: repeat, HEAP: repeat, DKA: repeat+2, V2: 6, V5: 9, V10: 1, Matrix: 36, 'H-020': 2, 'H-002': 120, 'DIAG-EXIT': 0 };
async function execute(r, fn, c = record(dir, r, flush, run)) {
  try {
    const bug = await fn(c);
    checkRun(run);
    need(typeof bug === 'boolean' && r.steps.length, 'Thiếu kết quả');
    // Một abort đã xác nhận vẫn là bằng chứng khi app chết trước ảnh mở lại.
    const confirmedV9 = r.id === 'V9' && bug && r.v9.rounds.some(t => t.status === 'PRODUCT_BUG_REPRODUCED');
    const failedDka = r.id === 'DKA' && bug && r.dka.failedRounds.length > 0;
    const required = r.id === 'RM08' ? (bug ? 1 : r.target === 'win' ? 6 : 3)
      : (r.key === 'V5-avd' || r.key === 'V5-device') ? 5
      : r.key === 'H-002-device' ? 90 : minimum[r.id];
    const enough = r.axe ? bug || r.axe.tested === 36 : r.id === 'V9' ? v9ImagesComplete(r)
      : r.id === 'V11' ? v11ImagesComplete(r, repeat) : r.images.length >= required;
    need(r.p0 || (r.env.theme && r.env.build && (confirmedV9 || failedDka || enough) &&
      r.images.every(file => fs.statSync(path.join(dir,file)).size > 0)), 'Thiếu metadata hoặc ảnh');
    r.status = bug ? 'PRODUCT_BUG_REPRODUCED' : 'PASS';
    delete r.reason;
  } catch (e) {
    const status = e instanceof Missing || e.name === 'TimeoutError' || ['EPERM','EACCES','ENOENT'].includes(e.code)
      ? 'NOT_TESTED' : 'HARNESS_ERROR';
    if (r.axe) axeFailure(r, status, axeReason(r, e));
    else Object.assign(r, { status, reason: clean(e) });
  }
  flush();
  console.log(r.key, r.status, r.reason || '');
}

await runWithSignals(run, async () => {
  console.log(date + '/baseline/' + sha.slice(0,7) + '/' + runId);
  flush();
  for (const r of results.filter(x => x.target === 'win')) {
    if (run.interrupted) break;
    await execute(r, c => (r.axe ? runAxeWin : windows)(c, run, process.env.ASH_QA_WIN_BLOCKED, build));
  }
  const target = 'avd';
  const group = androidGroup(results,target);
  if (!run.interrupted && group.length && !results.some(r => r.p0)) {
    const use = async host => {
      host.run = run;
      const a = screen(host);
      a.symDir = avd.symDir;
      const first = record(dir, group[0], flush, run);
      const restore = avd.seed ? () => restoreSeed(a, run, first) : null;
      try { await init(a, target, restore, first); }
      finally {
        if (axe && run.seedAdbd) run.seedAdbd = Object.fromEntries(Object.entries(run.seedAdbd)
          .filter(([, v]) => typeof v === 'number' || typeof v === 'boolean'));
      }
      if (group.some(r => r.id === 'RM08')) need(run.seedRestored && run.seedSha256 === seedHash,'RM08 thiếu seed synthetic');
      if (group.some(r => r.sysbar || r.v10)) need(run.seedRestored && run.seedSha256 === seedHash, 'RM-07 thiếu seed synthetic');
      if (v5Avd) need(run.seedRestored && run.seedSha256 === seedHash, 'V5 thiếu seed synthetic');
      if (group.some(r => r.id === 'HEAP')) need(run.seedRestored && run.seedSha256 === seedHash, 'HEAP thiếu seed synthetic');
      if (ax) need(run.seedRestored && run.seedSha256 === seedHash, 'AX thiếu seed synthetic');
      if (group.some(r => r.id === 'COLD-START')) need(run.seedRestored && run.seedSha256 === seedHash, 'COLD-START thiếu seed synthetic');
      for (const r of group) {
        if (run.interrupted) break;
        Object.assign(r.env, host.info);
        if (r.id === 'V9') r.env.input = 'UiAutomation · chạm và Back trên AVD, adb input · chuẩn bị và kiểm lại';
        await execute(r, c => ax ? runAx(host, c, repeat, Date.parse(run.started))
          : android(a, c, repeat, v9Ops, validTarget, { betweenCases:r !== group[0], strict, forceStop }),
          r === group[0] ? first : undefined);
        if (r.p0 || r.status === 'HARNESS_ERROR' || r.harnessError) break;
      }
    };
    try {
      requireAvdSeed(group.map(r => r.id), avd.seed);
      if (process.env.ASH_QA_AVD_BLOCKED) throw new Missing(process.env.ASH_QA_AVD_BLOCKED);
      await emulator(use, apk, avd.appId, requested.some(id => ['IME','SYSBAR','V10','Axe','RM08'].includes(id)), run);
    } catch (e) {
      const safeReason = 'Không hoàn tất khởi tạo, khôi phục hoặc đóng AVD QA';
      for (const r of group) {
        if (r.reason === 'Chưa chạy') {
          r.reason = r.axe ? safeReason : clean(e);
          if (!(e instanceof Missing)) r.status = 'HARNESS_ERROR';
        } else {
          run.cleanupError = axe ? safeReason : clean(e);
          if (r.axe) axeFailure(r, 'HARNESS_ERROR', safeReason);
        }
      }
      console.log(target, axe ? safeReason : clean(e));
    }
    flush();
  }
  const deviceGroup = isDevice ? androidGroup(results,'device') : [];
  if (!run.interrupted && deviceGroup.length && !results.some(r => r.p0)) {
    const useDevice = async host => {
      const a = screen(host);
      a.symDir = avd.symDir;
      const first = record(dir, deviceGroup[0], flush, run);
      const restore = avd.seed ? () => restoreSeedDevice(a, run, first) : null;
      try {
        await init(a, 'device', restore, first);
        if (avd.seed) need(run.seedRestored && run.seedSha256 === seedHash, 'Seed thiết bị thật chưa hoàn tất');
        for (const r of deviceGroup) {
          if (run.interrupted) break;
          Object.assign(r.env, host.info, {
            deviceModel: host.deviceMeta?.model,
            abi: host.deviceMeta?.abi,
            serialHashPrefix: host.deviceMeta?.serialHashPrefix,
          });
          if (r.id === 'V9') r.env.input = 'UiAutomation · chạm và Back trên NP05J, adb input · chuẩn bị và kiểm lại';
          if (r.id === 'IME-VI') r.env.input = imeAutoType ? 'Gboard · auto-tap-gboard' : 'Gboard · gõ tay';
          await execute(
            r,
            c => android(a, c, repeat, v9Ops, validTarget, { imeLayout, imeAutoType, run, strict, forceStop }),
            r === deviceGroup[0] ? first : undefined,
          );
          if (r.p0 || r.status === 'HARNESS_ERROR') break;
        }
      } finally {
        try {
          a.closeHelpers?.();
        } catch (e) {
          run.deviceHelperCleanup = clean(e);
        }
      }
    };
    try {
      await deviceSession(useDevice, apk, {
        confirmed: deviceConfirmed, run,
        autoRotate: autoRotate && deviceGroup.some(r => ['IME','Matrix','RM08'].includes(r.id)),
      });
    } catch (e) {
      for (const r of deviceGroup) {
        if (r.reason === 'Chưa chạy') {
          r.reason = clean(e);
          if (!(e instanceof Missing)) r.status = 'HARNESS_ERROR';
        } else run.cleanupError = clean(e);
      }
      console.log('device', clean(e));
    }
    flush();
  }
}, () => {
  flush();
  if (results.some(r => r.p0)) console.error(alert);
});
