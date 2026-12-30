import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { verifyIpcIntegrity } from './ipc-bridge.mjs';

const git = (args, input) => execFileSync('git', args, {
  input, maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'],
});

export function commit(ref) {
  if (!/^(HEAD|[0-9a-f]{40})$/.test(ref)) throw new Error('Cần SHA đầy đủ hoặc HEAD');
  return git(['rev-parse', '--verify', ref + '^{commit}']).toString().trim();
}

export function mergeBase(a, b) {
  const sha = git(['merge-base', commit(a), commit(b)]).toString().trim();
  return commit(sha);
}

export function renames(base, head) {
  const fields = git(['diff', '--name-status', '-z', '-M', '--diff-filter=R', base, head, '--', 'src/'])
    .toString().split('\0');
  const names = new Map();
  for (let i = 0; i < fields.length - 1; i += 3) {
    names.set(fields[i + 1], fields[i + 2]);
  }
  return names;
}

// Đọc blob đã commit, không checkout toàn repo và không chạy mã từ bản nền.
function extract(sha, dir) {
  const entries = git(['ls-tree', '-rz', sha, '--', 'tsconfig.json', 'src/', 'src-tauri/src/'])
    .toString().split('\0').filter(p => /[.](?:tsx?|rs)$|\ttsconfig[.]json$/.test(p));
  const files = entries.map(line => {
    const match = /^100(?:644|755) blob ([a-f0-9]{40})\t(tsconfig[.]json|(?:src|src-tauri\/src)\/[^\0\\:\r\n]+)$/.exec(line);
    if (!match || match[2].split('/').some(s => s === '..' || s === '.')) {
      throw new Error('Đường dẫn hoặc loại tệp không được hỗ trợ');
    }
    return { id: match[1], path: join(dir, match[2]) };
  });
  const blobs = git(['cat-file', '--batch'], files.map(f => f.id + '\n').join(''));
  let pos = 0;
  for (const file of files) {
    const end = blobs.indexOf(10, pos);
    const [id, type, size] = blobs.toString('ascii', pos, end).split(' ');
    if (id !== file.id || type !== 'blob' || !/^\d+$/.test(size)) throw new Error('Thiếu Git blob');
    pos = end + 1;
    mkdirSync(dirname(file.path), { recursive: true });
    writeFileSync(file.path, blobs.subarray(pos, pos + Number(size)), { flag: 'wx' });
    pos += Number(size) + 1;
  }
}

export function measure(sha) {
  const root = resolve(tmpdir());
  const dir = mkdtempSync(join(root, 'ash-architecture-'));
  try {
    extract(sha, dir);
    const json = execFileSync(process.execPath, [join(import.meta.dirname, 'scan.mjs')], {
      cwd: dir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: 'pipe',
    });
    const result = JSON.parse(json);
    if (result.unresolved) {
      throw Object.assign(new Error('Không phân giải được import nội bộ'), { sha, unresolved: result.unresolved });
    }
    return { ...result, ipc: verifyIpcIntegrity(dir) };
  } finally {
    if (dirname(resolve(dir)) === root) rmSync(dir, { recursive: true, force: true });
  }
}
