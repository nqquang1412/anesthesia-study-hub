import { appendFileSync } from 'node:fs';
import { commit, measure, renames } from './snapshot.mjs';

const feature = path => path.match(/^src\/features\/([^/]+)\//)?.[1];
const cross = ({ from, to }) => feature(from) && feature(to) && feature(from) !== feature(to);
const key = ({ from, to }) => from + '\0' + to;
const label = path => path.replace(/[^\p{L}\p{M}\d./_-]/gu, '_');
const describe = e => label(e.from) + ' → ' + label(e.to);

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

export function report(head, base, renamed) {
  const rows = [
    '### ASH Architecture · Chỉ cảnh báo',
    '',
    '| SHA | Tệp TS/TSX | Import giá trị | Chéo nghiệp vụ | Vòng giá trị | Vòng khi tính cả kiểu |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const g of [base, head].filter(Boolean)) {
    rows.push(`| ${g.sha} | ${g.files} | ${g.edges.length} | ${g.edges.filter(cross).length} | ${g.cycles} | ${g.cyclesWithTypes} |`);
  }
  if (!base) {
    rows.push('', 'Thiếu SHA nền. Chỉ đo một phiên bản, chưa thể kết luận thay đổi.');
  } else {
    const diff = compare(base, head, renamed);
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
  rows.push('', 'Chỉ xét mã ứng dụng trong src. Import chéo có thể hợp lệ. Không cộng hai cột vòng.', '');
  return rows.join('\n');
}

function publish(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
}

if (import.meta.main) {
  const { ARCH_HEAD_SHA, ARCH_BASE_SHA } = process.env;
  try {
    const sha = commit(ARCH_HEAD_SHA || 'HEAD');
    const head = { sha, ...measure(sha) };
    const baseSha = ARCH_BASE_SHA && !/^0+$/.test(ARCH_BASE_SHA) ? commit(ARCH_BASE_SHA) : null;
    const base = baseSha && { sha: baseSha, ...measure(baseSha) };
    const renamed = base && renames(baseSha, sha);
    publish(report(head, base, renamed));
    if (!base) console.log('::warning::Thiếu SHA nền để so sánh.');
    else {
      const diff = compare(base, head, renamed);
      if (diff.circular.length || diff.reverse.length) {
        console.log('::warning::Có phụ thuộc mới cần rà soát. Xem ASH Architecture.');
      }
    }
  } catch (error) {
    // Không in stdout, stderr hay mã nguồn do tiến trình con trả về.
    publish('**ASH Architecture chưa đo được.** Kiểm tra SHA, lịch sử Git, tsconfig và bước cài công cụ.');
    console.error('Lỗi phân tích', error.code ?? error.status ?? error.name);
    process.exitCode = 1;
  }
}
