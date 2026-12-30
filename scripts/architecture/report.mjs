import { appendFileSync } from 'node:fs';
import { commit, measure, mergeBase, renames } from './snapshot.mjs';

const feature = path => path.match(/^src\/features\/([^/]+)\//)?.[1];
const cross = ({ from, to }) => feature(from) && feature(to) && feature(from) !== feature(to);
const key = ({ from, to }) => from + '\0' + to;
const label = path => path.replace(/[^\p{L}\p{M}\d./_-]/gu, '_');
const describe = e => label(e.from) + ' → ' + label(e.to);

const REASON_LABELS = {
  circular: 'vòng import giá trị mới',
  reverse: 'import mới Thẻ ghi nhớ → Bàn học',
  'missing-base': 'PR thiếu SHA nền',
  'ipc-contract': 'lệch đăng ký Tauri IPC giữa src/ và src-tauri/',
};

export function compare(base, head, renamed = new Map()) {
  // Chỉ đổi tên trong cùng nghiệp vụ mới được coi là giữ nguyên ranh giới.
  const current = path => {
    const next = renamed.get(path);
    return next && feature(path) === feature(next) ? next : path;
  };
  const prior = base.edges.map(e => ({ ...e, from: current(e.from), to: current(e.to) }));
  const old = new Map(prior.map(e => [key(e), e]));
  const now = new Set(head.edges.map(key));
  const added = head.edges.filter(e => cross(e) && !old.has(key(e)));
  return {
    added,
    removed: prior.filter(e => cross(e) && !now.has(key(e))),
    circular: head.edges.filter(e => e.circular && !old.get(key(e))?.circular),
    reverse: added.filter(e => feature(e.from) === 'flashcards' && feature(e.to) === 'workbench'),
  };
}

export function verdict(base, head, renamed, { requireBase = false } = {}) {
  if (!base) return { block: requireBase, reasons: requireBase ? ['missing-base'] : [] };
  const diff = compare(base, head, renamed);
  const reasons = [];
  if (diff.circular.length) reasons.push('circular');
  if (diff.reverse.length) reasons.push('reverse');
  return { block: reasons.length > 0, reasons, diff };
}

export function report(head, base, renamed, result) {
  const rows = [
    '### ASH Architecture',
    '',
    'Chặn: vòng import giá trị mới · import mới Thẻ ghi nhớ → Bàn học · PR thiếu SHA nền. Import chéo khác chỉ để rà soát.',
    '',
  ];
  if (result) {
    const line = result.block
      ? `**Kết luận:** ⛔ Chặn — ${result.reasons.map(r => REASON_LABELS[r] ?? r).join(', ')}`
      : '**Kết luận:** ✅ Đạt luật bắt buộc';
    rows.push(line, '');
  }
  if (base && result?.baseTip && result.baseTip !== base.sha) {
    rows.push(`So sánh theo gốc chung (merge-base) \`${label(base.sha)}\` thay cho đầu nhánh nền \`${label(result.baseTip)}\`.`, '');
  }
  rows.push(
    '| SHA | Tệp TS/TSX | Import giá trị | Chéo nghiệp vụ | Vòng giá trị | Vòng khi tính cả kiểu |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
  );
  for (const g of [base, head].filter(Boolean)) {
    rows.push(`| ${label(g.sha)} | ${g.files} | ${g.edges.length} | ${g.edges.filter(cross).length} | ${g.cycles} | ${g.cyclesWithTypes} |`);
  }
  if (!base) {
    rows.push('', 'Thiếu SHA nền. Chỉ đo một phiên bản, chưa thể kết luận thay đổi.');
  } else {
    const diff = result?.diff ?? compare(base, head, renamed);
    for (const [title, group] of [
      ['Cạnh mới tham gia vòng giá trị', diff.circular],
      ['Import mới từ Thẻ ghi nhớ sang Bàn học', diff.reverse],
      ['Import chéo thêm để rà soát', diff.added],
      ['Import chéo đã bỏ', diff.removed],
    ]) {
      rows.push('', `**${title}** · ${group.length}`);
      for (const item of group.slice(0, 20)) rows.push('- ' + describe(item));
      if (group.length > 20) rows.push(`… còn ${group.length - 20} cạnh.`);
    }
  }
  rows.push('', 'Chỉ xét mã ứng dụng trong src. Import chéo có thể hợp lệ. Không cộng hai cột vòng.');
  const ipcCheck = head?.ipc;
  if (ipcCheck && !ipcCheck.skipped) {
    const dupList = (ipcCheck.duplicateRegistrations ?? []).map(label);
    const missingList = (ipcCheck.missingRustDefinitions ?? []).map(label);
    const unknownList = (ipcCheck.unknownStaticInvokes ?? []).map(
      (u) => `${label(String(u.file ?? ''))}:${Number(u.line) || 0}(${label(String(u.command ?? ''))})`,
    );
    const ipcLine = ipcCheck.ok
      ? `**Cầu nối Tauri IPC:** ✅ \`${Number(ipcCheck.registeredCount) || 0}\` lệnh đã đăng ký khớp handler Rust (\`${Number(ipcCheck.tsCoveredCount) || 0}\` lệnh gọi tĩnh từ \`src/\`, \`0\` lệnh mồ côi).`
      : `**Cầu nối Tauri IPC:** ⛔ Lỗi hợp đồng — trùng: \`${dupList.join(', ') || '0'}\`, thiếu Rust handler: \`${missingList.join(', ') || '0'}\`, gọi IPC không tồn tại: \`${unknownList.join(', ') || '0'}\`.`;
    rows.push('', ipcLine);
  }
  rows.push('');
  return rows.join('\n');
}

function publish(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
}

function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

if (import.meta.main) {
  const { ARCH_HEAD_SHA, ARCH_BASE_SHA, ARCH_REQUIRE_BASE } = process.env;
  const requireBase = ARCH_REQUIRE_BASE === 'true';
  try {
    const sha = commit(ARCH_HEAD_SHA || 'HEAD');
    const head = { sha, ...measure(sha) };
    const tip = ARCH_BASE_SHA && !/^0+$/.test(ARCH_BASE_SHA) ? commit(ARCH_BASE_SHA) : null;
    const baseSha = tip ? mergeBase(tip, sha) : null;
    const base = baseSha ? { sha: baseSha, ...measure(baseSha) } : null;
    const renamed = base ? renames(baseSha, sha) : undefined;
    const result = verdict(base, head, renamed, { requireBase });
    const ipcCheck = head.ipc ?? { skipped: true, ok: true };
    if (!ipcCheck.skipped && !ipcCheck.ok) {
      result.block = true;
      result.reasons = [...result.reasons, 'ipc-contract'];
    }
    publish(
      report(
        head,
        base,
        renamed,
        tip && tip !== baseSha ? { ...result, baseTip: tip } : result,
      ),
    );
    setOutput('verdict', result.block ? 'block' : 'pass');
    if (result.block) {
      console.log('::error::ASH Architecture chặn: có vi phạm luật bắt buộc. Xem phần tóm tắt.');
      process.exitCode = 2;
    } else if (!base) {
      console.log('::warning::Thiếu SHA nền để so sánh.');
    }
  } catch (error) {
    // Không in stdout, stderr hay mã nguồn do tiến trình con trả về.
    setOutput('verdict', 'error');
    publish(error.unresolved
      ? `**ASH Architecture chưa đo được.** Không phân giải được import nội bộ tại \`${label(error.sha)}\` · \`${describe(error.unresolved)}\`.`
      : '**ASH Architecture chưa đo được.** Kiểm tra SHA, lịch sử Git, tsconfig và bước cài công cụ.');
    console.error('Lỗi phân tích', error.code ?? error.status ?? error.name);
    process.exitCode = 1;
  }
}
