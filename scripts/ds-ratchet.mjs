import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { d2, measure } from './ds-measure.mjs';
import { productFile } from './ds-source.mjs';

export const debtFile = 'scripts/ds-debt.json';
const bootstrapTree = '4fbbdc5d1d3ccbc2b5bb3e84b8d30fd7dee25d62';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ordered = obj => Object.fromEntries(Object.keys(obj).sort().map(k => [k, obj[k]]));

function id(site) {
  // Cho phép sửa giá trị style tại chỗ. Các luật còn lại khóa cả giá trị.
  const value = ['style', 'style-expression'].includes(site.rule) ? null : site.value;
  return hash([site.file, site.rule, site.context, site.prop, site.name, value]).slice(0, 24);
}

export function snapshot(result, started = ['RM-15']) {
  const styles = {}, sites = {};
  for (const site of result.debts) {
    if (site.rule === 'style') styles[site.file] = (styles[site.file] ?? 0) + 1;
    const group = sites[site.file] ??= {};
    (group[site.rule] ??= []).push(id(site));
  }
  for (const file of Object.keys(sites)) {
    sites[file] = ordered(sites[file]);
    for (const ids of Object.values(sites[file])) ids.sort();
  }
  return {
    version: 2, started, caps: { ...result.counts, easing: d2.easing },
    styles: ordered(styles), exceptions: result.exceptions, sites: ordered(sites),
  };
}

export function serialize(lock) {
  return JSON.stringify(lock, null, 2).replace(/\[\n( +"[0-9a-f]{24}",?\n)+ +\]/g, list => list.replace(/\s+/g, '')) + '\n';
}

// W3 có thể thực hiện các RM không theo thứ tự. Chỉ ghi thêm đợt có hạn tương ứng.
export function advance(previous, signals) {
  const started = new Set(previous.started);
  for (const { expires } of previous.exceptions) if (signals.has(expires)) started.add(expires);
  return [...started];
}

export function check(result, lock, previous, signals = new Set()) {
  const issues = [...result.issues];
  const fail = value => issues.push({ file: debtFile, rule: 'mốc nợ', value });
  const started = Array.isArray(lock.started) ? lock.started : [];
  const actual = snapshot(result, started);
  if (new Set(started).size !== started.length || started.some(id => !/^RM-[1-9]\d*$/.test(id))) fail('Danh sách RM không hợp lệ');
  for (const required of advance(previous, signals)) {
    if (!started.includes(required)) fail(`Thiếu mốc đã bắt đầu ${required}`);
  }
  for (const key of Object.keys(actual)) {
    if (!isDeepStrictEqual(lock[key], actual[key])) fail(`${key} không khớp nguồn`);
  }
  if (Object.keys(lock).length !== Object.keys(actual).length) fail('Thừa trường');
  for (const [key, value] of Object.entries(actual.caps)) {
    if (value > previous.caps[key]) fail(`${key} tăng ${previous.caps[key]} → ${value}`);
  }
  for (const [file, count] of Object.entries(actual.styles)) {
    if (count > (previous.styles[file] ?? 0)) fail(`${file} tăng style lên ${count}`);
  }
  for (const entry of actual.exceptions) {
    if (started.includes(entry.expires) || signals.has(entry.expires) || previous.started.includes(entry.expires)) {
      fail(`Đã đến ${entry.expires} · ${entry.context}`);
    }
    if (!previous.exceptions.some(old => isDeepStrictEqual(entry, old))) fail(`Tái xuất hiện ${entry.context}`);
  }
  // Mỗi dấu vết chỉ được dùng một lần, không bù từ nơi khác.
  const allowed = structuredClone(previous.sites);
  for (const site of result.debts) {
    const group = allowed[site.file]?.[site.rule];
    const index = group?.indexOf(id(site)) ?? -1;
    if (index < 0) issues.push(site);
    else group.splice(index, 1);
  }
  return issues;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', windowsHide: true }).trim();
}

// Chỉ dùng cho PR đưa bộ kiểm vào kho. Đọc đúng các blob sản phẩm của cây
// RM-15b đã xác minh, không lấy mốc từ mã hoặc JSON trong worktree.
async function bootstrap(base) {
  if (git('rev-parse', `${base}:src`) !== bootstrapTree) throw Error('Thiếu mốc tin cậy sau RM-15b');
  const files = git('ls-tree', '-r', '--name-only', base, '--', 'src').split('\n').filter(productFile);
  const blobs = execFileSync('git', ['cat-file', '--batch'], {
    input: files.map(file => `${base}:${file}\n`).join(''), maxBuffer: 16 * 1024 * 1024, windowsHide: true,
  });
  const sources = new Map();
  let offset = 0;
  for (const file of files) {
    const end = blobs.indexOf(10, offset);
    const size = blobs.toString('ascii', offset, end).match(/ blob (\d+)$/)?.[1];
    if (!size) throw Error(`Không đọc được ${file} ở mốc RM-15b`);
    offset = end + 1 + Number(size);
    sources.set(file, blobs.toString('utf8', end + 1, offset).replaceAll('\r\n', '\n'));
    offset++;
  }
  return snapshot(await measure(sources));
}

const bootstrapCommit = 'ff75a659d30d2889fdddf407bba30513dc98ac99';
const oid = /^[a-f0-9]{40}$/;
const zero = '0'.repeat(40);

export function selectBase(env, run = git) {
  const head = run('rev-parse', '--verify', 'HEAD');
  const explicit = env.DS_BASE_SHA;
  if (explicit && !oid.test(explicit)) throw Error('DS_BASE_SHA không hợp lệ');
  if (explicit && explicit !== zero && explicit !== head) {
    const commit = run('rev-parse', '--verify', `${explicit}^{commit}`);
    if (commit !== explicit) throw Error('Không có SHA nền tin cậy');
    return commit;
  }
  // Riêng worktree chưa commit của #181 chỉ có cây RM-15b bất biến, chưa có JSON.
  if (head === bootstrapCommit) return bootstrapCommit;
  const base = run('merge-base', 'HEAD', 'refs/remotes/origin/main');
  // Dispatch trên main cần trạng thái trước HEAD. Thiếu lịch sử thì Git báo lỗi.
  const trusted = base === head ? run('rev-parse', '--verify', 'HEAD^1') : base;
  if (!oid.test(trusted) || trusted === zero || trusted === head) throw Error('Không có SHA nền tin cậy');
  return trusted;
}

export async function trustedLock() {
  const base = selectBase(process.env);
  if (git('ls-tree', '--name-only', base, '--', debtFile)) {
    return JSON.parse(git('show', `${base}:${debtFile}`));
  }
  return bootstrap(base);
}

export function milestoneSignals(env, localBranch = '') {
  const signals = new Set();
  const record = match => { if (match) signals.add(`RM-${match[1]}`); };
  const branchPattern = /(?:^|\/)(?:\d+[-_])?rm[-_](\d+)[a-z]?(?=$|[-_/])/i;
  const titlePattern = /^(?:\w+(?:\([^)]+\))?!?:\s*)?(?:\[(?:DS|W\d+)\]\s*)?\[?rm[-_ ](\d+)[a-z]?(?![a-z0-9])/i;
  const mergeHeader = /^Merge pull request #\d+ from [^/\s]+\/(\S+)$/;
  if (env.DS_MILESTONE) {
    const explicit = env.DS_MILESTONE.match(/^(?:RM-)?([1-9]\d*)[a-z]?$/i);
    if (!explicit) throw Error('DS_MILESTONE không hợp lệ');
    record(explicit);
  }
  // Chỉ lấy mã công việc chính, không quét hạn nhắc trong phần mô tả.
  for (const branch of [env.GITHUB_HEAD_REF, env.GITHUB_REF_NAME, localBranch]) {
    record(branch?.match(branchPattern));
  }
  if (env.DS_PR_TITLE) {
    const line = env.DS_PR_TITLE.split(/\r?\n/, 1)[0].trim();
    record(line.match(titlePattern));
  }
  if (env.DS_PUSH_TITLE) {
    const lines = env.DS_PUSH_TITLE.replace(/\r\n?/g, '\n').split('\n');
    const first = lines[0].trim();
    const merged = first.match(mergeHeader);
    if (merged) {
      record(merged[1].match(branchPattern));
      if (lines[1]?.trim() === '' && lines[2]?.trim()) record(lines[2].trim().match(titlePattern));
    } else {
      record(first.match(titlePattern));
    }
  }
  return signals;
}

export function currentMilestones() {
  return milestoneSignals(process.env, git('branch', '--show-current'));
}
