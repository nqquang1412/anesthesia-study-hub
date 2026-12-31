import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { d2, measure } from './ds-measure.mjs';
import { productFile } from './ds-source.mjs';

export const debtFile = 'scripts/ds-debt.json';
const lockVersion = 6;
const bootstrapTree = '4fbbdc5d1d3ccbc2b5bb3e84b8d30fd7dee25d62';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const ordered = obj => Object.fromEntries(Object.keys(obj).sort().map(k => [k, obj[k]]));
const dim = '(?:\\d*\\.)?\\d+(?:[a-z]+|%)';
const mediaRange = new RegExp(
  `\\(\\s*${dim}\\s*(?:<=?\\s*width\\s*<=?|>=?\\s*width\\s*>=?)\\s*${dim}\\s*\\)`,
  'gi',
);
const mediaUpper = new RegExp(
  `\\(\\s*(?:max-width\\s*:\\s*${dim}|width\\s*<=?\\s*${dim}|${dim}\\s*>=?\\s*width)\\s*\\)`,
  'gi',
);
const mediaLower = new RegExp(
  `\\(\\s*(?:min-width\\s*:\\s*${dim}|width\\s*>=?\\s*${dim}|${dim}\\s*<=?\\s*width)\\s*\\)`,
  'gi',
);
const mediaExact = new RegExp(
  `\\(\\s*(?:width\\s*[:=]\\s*${dim}|${dim}\\s*=\\s*width)\\s*\\)`,
  'gi',
);

function normalizeMediaParams(params) {
  return params
    .replace(mediaRange, '(width:range)')
    .replace(mediaUpper, '(width:upper)')
    .replace(mediaLower, '(width:lower)')
    .replace(mediaExact, '(width:eq)');
}

function splitContext(context) {
  const parts = [];
  let depth = 0, from = 0;
  for (let i = 0; i < context.length; i++) {
    const c = context[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (!depth && context.startsWith(' > ', i)) {
      parts.push(context.slice(from, i));
      from = i + 3;
      i += 2;
    }
  }
  parts.push(context.slice(from));
  return parts;
}

function normalizeContext(context) {
  if (!context || !context.includes('@media ')) return context;
  return splitContext(context)
    .map(part => part.startsWith('@media ') ? normalizeMediaParams(part) : part)
    .join(' > ');
}

function id(site) {
  // Cho phép sửa giá trị style tại chỗ. Các luật còn lại khóa chính xác ngữ cảnh và giá trị.
  const value = ['style', 'style-expression'].includes(site.rule) ? null : site.value;
  return hash([site.file, site.rule, site.context, site.prop, site.name, value]).slice(0, 24);
}

// Chỉ dùng khi so khớp nền phiên bản 2 lên 3: bỏ riêng trị số width trong @media nhưng giữ nguyên chiều biên.
function migrationId(site) {
  const value = ['style', 'style-expression'].includes(site.rule)
    ? null
    : site.kind === 'css' && site.rule === '@media' && site.prop === '@media'
      ? normalizeMediaParams(site.value)
      : site.value;
  return hash([site.file, site.rule, normalizeContext(site.context), site.prop, site.name, value]).slice(0, 24);
}

// Chỉ dùng khi so khớp nền phiên bản 3 lên 4: đổi riêng rounded-md sang rounded-sm/rounded-lg và bọc .oc-stage quanh img ở ImageEditorCanvas.
function normalizeV3Context(site) {
  let ctx = site.context;
  if (!ctx) return ctx;
  if (site.file === 'src/features/studio/ImageEditorCanvas.tsx') {
    ctx = ctx.replace(' > div oc-stage > ', ' > ');
  }
  if (!/\brounded-(?:md|lg|sm)\b/.test(ctx)) return ctx;
  return splitContext(ctx)
    .map(part => {
      if (!/\brounded-(?:md|lg|sm)\b/.test(part)) return part;
      const tokens = part.split(' ');
      const head = tokens.shift();
      const normalized = tokens.map(t => /^rounded-(?:md|lg|sm)$/.test(t) ? 'rounded-scale' : t).sort();
      return [head, ...normalized].join(' ');
    })
    .join(' > ');
}

function migrationIdV3(site) {
  const value = ['style', 'style-expression'].includes(site.rule) ? null : site.value;
  return hash([site.file, site.rule, normalizeV3Context(site), site.prop, site.name, value]).slice(0, 24);
}

export function snapshot(result, started = ['RM-15'], version = lockVersion) {
  const siteId = version === 2 ? migrationId : version === 3 ? migrationIdV3 : id;
  const styles = {}, sites = {};
  for (const site of result.debts) {
    if (site.rule === 'style') styles[site.file] = (styles[site.file] ?? 0) + 1;
    const group = sites[site.file] ??= {};
    (group[site.rule] ??= []).push(siteId(site));
  }
  for (const file of Object.keys(sites)) {
    sites[file] = ordered(sites[file]);
    for (const ids of Object.values(sites[file])) ids.sort();
  }
  return {
    version, started, caps: { ...result.counts, easing: d2.easing },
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

// #454 · v4 → v5 chỉ đổi định danh hai style con khi lớp chữ và lớp
// liên kết PDF nhận role="group". Không cộng thêm suất, không bỏ role khỏi context.
const pdfGroupSites = new Map([
  ['6aad564562b2105bf93ec891', '9fd3c875fe9888469ed77354'],
  ['8e2f48ed2dca4e6a1c132cfd', '2c45572bb53dbb1f660340b8'],
]);

// #497 · v5 → v6 chỉ đổi định danh hai style kích thước khung trang khi bọc
// .pdf-reader-body > .pdf-reader-stage quanh .ash-paper-surface. Không cộng suất, không nới ngữ cảnh.
const pdfStageSites = new Map([
  ['7627b5848cfaf1ede1f0c6b1', '6a5cc1ff728312fa3ce2cebd'],
  ['991ac28b0122c5a940f11581', 'df3d91f839a2b983c40eafef'],
]);

export function allowedSites(previous) {
  const allowed = structuredClone(previous.sites);
  const pdf = allowed['src/features/library/PdfPageCanvas.tsx'];
  if (previous.version === 4 && pdf?.style) {
    pdf.style = pdf.style.map(key => pdfGroupSites.get(key) ?? key);
  }
  const reader = allowed['src/features/library/PdfReaderPane.tsx'];
  if ((previous.version === 4 || previous.version === 5) && reader?.style) {
    reader.style = reader.style.map(key => pdfStageSites.get(key) ?? key);
  }
  return allowed;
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
  // v2 và v3 giữ cách đối chiếu lịch sử. Từ v5 mỗi vị trí phải khớp chính xác (v5→v6 chỉ đổi 2 site PDF stage).
  const siteId = previous.version === 2 ? migrationId : previous.version === 3 ? migrationIdV3 : id;
  const allowed = allowedSites(previous);
  for (const site of result.debts) {
    const group = allowed[site.file]?.[site.rule];
    const index = group?.indexOf(siteId(site)) ?? -1;
    if (index < 0) issues.push(site);
    else group.splice(index, 1);
  }
  return issues;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', windowsHide: true }).trim();
}

function readGitSources(base) {
  const files = git('ls-tree', '-r', '--name-only', base, '--', 'src').split('\n').filter(productFile);
  const blobs = execFileSync('git', ['cat-file', '--batch'], {
    input: files.map(file => `${base}:${file}\n`).join(''), maxBuffer: 16 * 1024 * 1024, windowsHide: true,
  });
  const sources = new Map();
  let offset = 0;
  for (const file of files) {
    const end = blobs.indexOf(10, offset);
    const size = blobs.toString('ascii', offset, end).match(/ blob (\d+)$/)?.[1];
    if (!size) throw Error(`Không đọc được ${file} tại ${base}`);
    offset = end + 1 + Number(size);
    sources.set(file, blobs.toString('utf8', end + 1, offset).replaceAll('\r\n', '\n'));
    offset++;
  }
  return sources;
}

function sameSiteShape(a, b) {
  const filesA = Object.keys(a).sort(), filesB = Object.keys(b).sort();
  if (!isDeepStrictEqual(filesA, filesB)) return false;
  for (const file of filesA) {
    const rulesA = Object.keys(a[file]).sort(), rulesB = Object.keys(b[file]).sort();
    if (!isDeepStrictEqual(rulesA, rulesB)) return false;
    for (const rule of rulesA) {
      if (a[file][rule].length !== b[file][rule].length) return false;
    }
  }
  return true;
}

// Chỉ dùng cho PR đưa bộ kiểm vào kho. Đọc đúng các blob sản phẩm của cây
// RM-15b đã xác minh, không lấy mốc từ mã hoặc JSON trong worktree.
async function bootstrap(base) {
  if (git('rev-parse', `${base}:src`) !== bootstrapTree) throw Error('Thiếu mốc tin cậy sau RM-15b');
  return snapshot(await measure(readGitSources(base)));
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
    const saved = JSON.parse(git('show', `${base}:${debtFile}`));
    if (saved.version === lockVersion || saved.version === 5 || saved.version === 4) return saved;
    if (saved.version === 3) {
      const rebuilt = snapshot(await measure(readGitSources(base)), saved.started, 3);
      if (!sameSiteShape(saved.sites, rebuilt.sites)) throw Error('Mốc nền phiên bản 3 không khớp mã nguồn Git');
      return { ...saved, version: 3, sites: rebuilt.sites };
    }
    if (saved.version === 2) {
      const rebuilt = snapshot(
        await measure(readGitSources(base), { includeStandardContainer: true, includeStandardMedia: true }),
        saved.started,
        2,
      );
      if (!sameSiteShape(saved.sites, rebuilt.sites)) throw Error('Mốc nền phiên bản 2 không khớp mã nguồn Git');
      return { ...saved, version: 2, sites: rebuilt.sites };
    }
    throw Error(`Phiên bản mốc nợ không hỗ trợ: ${saved.version}`);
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
