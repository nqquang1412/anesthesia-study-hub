import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findForbiddenTrackedPaths,
  isForbiddenTrackedPath,
  parseGitLsFilesZ,
} from './check-tracked-secrets.mjs';

export const ZERO_OID = '0'.repeat(40);
export const MAX_ALLOWED_IMAGE_BYTES = 512 * 1024;
export const MAX_QA_TEXT_DUMP_BYTES = 512 * 1024;
export const MAX_GENERIC_STAGED_BLOB_BYTES = 2 * 1024 * 1024;
export const MAX_GITLEAKS_NOT_REFS = 64;

const ALLOWED_IMAGE_PREFIXES = [
  'src/assets/',
  'src-tauri/icons/',
  'src-tauri/gen/android/app/src/main/res/',
  'docs/design/github/',
];

const LARGE_TEXT_EXCEPTIONS = new Set(['package-lock.json']);
const LARGE_BLOB_EXCEPTIONS = new Set(['package-lock.json', 'Cargo.lock']);
const HEX_OID_RE = /^[0-9a-f]{40,64}$/i;

function normalizeRepoPath(repoRelPath) {
  return repoRelPath.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Resolve the canonical Git worktree/repository root from `cwd`.
 *
 * @param {string} [cwd]
 * @returns {string}
 */
export function resolveRepoRoot(cwd = process.cwd()) {
  return execFileSync('git', ['rev-parse', '--show-toplevel'], {
    cwd,
    encoding: 'utf8',
  }).trim();
}

/**
 * Enforce the new QA artifact & heavy binary policy ONLY on non-historical
 * added/modified blobs (approved baseline blobs under `docs/design/` are preserved).
 *
 * @param {string} repoRelPath
 * @param {number} blobSizeBytes
 * @returns {string | null}
 */
export function checkQaArtifactPath(repoRelPath, blobSizeBytes) {
  const normalized = normalizeRepoPath(repoRelPath);
  if (normalized.length === 0) {
    return null;
  }

  if (/^artifacts(?:\/|$)/i.test(normalized)) {
    return 'qa-artifacts-dir';
  }
  if (/\.(?:wav|mp3|mp4|mov|avi|mkv|pdf|zip|apk|aab|exe|dll|so)$/i.test(normalized)) {
    return 'forbidden-qa-or-binary-artifact';
  }
  if (/\.(?:png|jpg|jpeg|webp)$/i.test(normalized)) {
    const lower = normalized.toLowerCase();
    const inAllowlist = ALLOWED_IMAGE_PREFIXES.some((prefix) => lower.startsWith(prefix));
    if (!inAllowlist) {
      return 'disallowed-screenshot-artifact';
    }
    if (blobSizeBytes > MAX_ALLOWED_IMAGE_BYTES) {
      return 'oversized-app-image';
    }
    return null;
  }
  if (
    /\.(?:json|log|txt|csv|ndjson|jsonl)$/i.test(normalized) &&
    !LARGE_TEXT_EXCEPTIONS.has(normalized) &&
    blobSizeBytes > MAX_QA_TEXT_DUMP_BYTES
  ) {
    return 'oversized-qa-dump';
  }
  if (!LARGE_BLOB_EXCEPTIONS.has(normalized) && blobSizeBytes > MAX_GENERIC_STAGED_BLOB_BYTES) {
    return 'oversized-staged-blob';
  }

  return null;
}

const HIGH_CONFIDENCE_SECRET_PATTERNS = [
  {
    name: 'private-key-header',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
  },
  {
    name: 'github-classic-pat',
    regex: /\bghp_[A-Za-z0-9]{36}\b/,
  },
  {
    name: 'github-fine-grained-pat',
    regex: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/,
  },
  {
    name: 'google-oauth-client-secret',
    regex: /\bGOCSPX-[A-Za-z0-9_-]{20,}\b/,
  },
  {
    name: 'aws-access-key-id',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
  },
];

function decodeQuotedGitPath(rawPath) {
  let cleaned = rawPath.replace(/\t$/, '');
  if (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2) {
    const inner = cleaned.slice(1, -1);
    const bytes = [];
    for (let i = 0; i < inner.length; i += 1) {
      if (inner[i] === '\\' && i + 1 < inner.length) {
        const octMatch = inner.slice(i + 1, i + 4).match(/^[0-7]{3}/);
        if (octMatch) {
          bytes.push(Number.parseInt(octMatch[0], 8));
          i += 3;
          continue;
        }
        const escMap = { n: 10, r: 13, t: 9, b: 8, f: 12, a: 7, v: 11, '\\': 92, '"': 34 };
        const nextChar = inner[i + 1];
        if (nextChar in escMap) {
          bytes.push(escMap[nextChar]);
          i += 1;
          continue;
        }
      }
      const encoded = Buffer.from(inner[i], 'utf8');
      for (const byte of encoded) {
        bytes.push(byte);
      }
    }
    cleaned = Buffer.from(bytes).toString('utf8');
  }
  return cleaned.replace(/^b\//, '');
}

/**
 * Scan added lines (`+...`, or ` +...` in combined merge diffs, excluding `+++ `)
 * in a unified Git diff for high-confidence secret material.
 *
 * @param {string} diffText
 * @returns {Array<{ rule: string; file: string }>}
 */
export function findHighConfidenceSecretsInDiff(diffText) {
  const findings = [];
  let currentFile = '<unknown>';
  const seen = new Set();

  for (const rawLine of diffText.split(/\r?\n/)) {
    if (rawLine.startsWith('+++ ')) {
      const target = rawLine.slice(4).trimEnd();
      if (target === '/dev/null') {
        currentFile = '<deleted>';
      } else {
        currentFile = decodeQuotedGitPath(target);
      }
      continue;
    }
    if (!rawLine.startsWith('+') && !rawLine.startsWith(' +')) {
      continue;
    }

    const addedLine = rawLine.startsWith(' +') ? rawLine.slice(2) : rawLine.slice(1);
    for (const pattern of HIGH_CONFIDENCE_SECRET_PATTERNS) {
      if (pattern.regex.test(addedLine)) {
        const key = `${pattern.name}:${currentFile}`;
        if (!seen.has(key)) {
          seen.add(key);
          findings.push({ rule: pattern.name, file: currentFile });
        }
      }
    }
  }

  return findings;
}

/**
 * Parse lines passed by Git to `pre-push` hook stdin:
 * `<local_ref> <local_oid> <remote_ref> <remote_oid>`
 *
 * @param {string} stdinText
 * @returns {Array<{ localRef: string; localOid: string; remoteRef: string; remoteOid: string }>}
 */
export function parsePrePushStdin(stdinText) {
  const refs = [];
  for (const rawLine of stdinText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length < 4) {
      continue;
    }
    const [localRef, localOid, remoteRef, remoteOid] = parts;
    refs.push({ localRef, localOid, remoteRef, remoteOid });
  }
  return refs;
}

/**
 * Locate the Gitleaks binary if available (or overridden via `ASH_GITLEAKS_BIN`).
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {string | null}
 */
export function detectGitleaksBinary(env = process.env) {
  const override = env.ASH_GITLEAKS_BIN?.trim();
  if (override) {
    return override;
  }
  const probe = spawnSync('gitleaks', ['version'], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  return probe.status === 0 ? 'gitleaks' : null;
}

/**
 * Batch-resolve Git object metadata (`oid`, `type`, `size`) via `git cat-file --batch-check`.
 * Checks `line.endsWith(' missing')` before parsing so paths with spaces/UTF-8 remain safe.
 *
 * @param {string} repoRoot
 * @param {readonly string[]} objectSpecs
 * @returns {Map<string, { oid: string; type: string; size: number } | null>}
 */
export function getObjectsMetaBatch(repoRoot, objectSpecs) {
  const uniqueSpecs = [...new Set(objectSpecs)];
  const result = new Map();
  if (uniqueSpecs.length === 0) {
    return result;
  }

  const res = spawnSync(
    'git',
    ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'],
    {
      cwd: repoRoot,
      input: `${uniqueSpecs.join('\n')}\n`,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    },
  );

  const lines = (res.stdout ?? '').split(/\r?\n/);
  for (let i = 0; i < uniqueSpecs.length; i += 1) {
    const spec = uniqueSpecs[i];
    const line = lines[i] ?? '';
    if (!line || line.endsWith(' missing')) {
      result.set(spec, null);
      continue;
    }
    const match = line.match(/^([0-9a-f]{40,64}) (blob|tree|commit|tag) (\d+)$/i);
    if (!match) {
      result.set(spec, null);
      continue;
    }
    result.set(spec, {
      oid: match[1].toLowerCase(),
      type: match[2].toLowerCase(),
      size: Number.parseInt(match[3], 10),
    });
  }

  return result;
}

/**
 * Keep only candidate OIDs that actually exist locally as commit objects.
 *
 * @param {string} repoRoot
 * @param {readonly string[]} candidateOids
 * @returns {string[]}
 */
export function filterExistingLocalCommits(repoRoot, candidateOids) {
  const unique = [];
  const seen = new Set();
  for (const raw of candidateOids) {
    const oid = String(raw).trim().toLowerCase();
    if (!oid || oid === ZERO_OID || !HEX_OID_RE.test(oid) || seen.has(oid)) {
      continue;
    }
    seen.add(oid);
    unique.push(oid);
  }
  if (unique.length === 0) {
    return [];
  }

  const res = spawnSync(
    'git',
    ['cat-file', '--batch-check=%(objectname) %(objecttype)'],
    {
      cwd: repoRoot,
      input: unique.map((oid) => `${oid}^{commit}\n`).join(''),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    },
  );

  const verified = [];
  const verifiedSet = new Set();
  for (const line of (res.stdout ?? '').split(/\r?\n/)) {
    if (!line || line.endsWith(' missing')) {
      continue;
    }
    const match = line.match(/^([0-9a-f]{40,64}) commit$/i);
    if (match) {
      const oid = match[1].toLowerCase();
      if (!verifiedSet.has(oid)) {
        verifiedSet.add(oid);
        verified.push(oid);
      }
    }
  }
  return verified;
}

/**
 * Determine commit OIDs verified to already exist on the ACTUAL target remote
 * being pushed to (using push stdin `remoteOid`s + `git ls-remote` against the
 * target remote, NEVER blind `--remotes` or stale `refs/remotes/*`).
 *
 * @param {string} repoRoot
 * @param {readonly { localRef: string; localOid: string; remoteRef: string; remoteOid: string }[]} refs
 * @param {string | undefined} remoteName
 * @param {string | undefined} remoteUrl
 * @param {Record<string, string | undefined>} [env]
 * @param {{ write: (chunk: string) => unknown }} [stderr]
 * @returns {string[]}
 */
export function resolveVerifiedTargetRemoteCommits(
  repoRoot,
  refs,
  remoteName,
  remoteUrl,
  env = process.env,
  stderr = process.stderr,
) {
  const candidateOids = new Set();
  for (const refSpec of refs) {
    if (refSpec.remoteOid && refSpec.remoteOid !== ZERO_OID) {
      candidateOids.add(refSpec.remoteOid.toLowerCase());
    }
  }

  const target = (remoteUrl && remoteUrl.trim()) || (remoteName && remoteName.trim()) || '';
  if (target) {
    const lsRes = spawnSync('git', ['ls-remote', '--heads', '--tags', '--', target], {
      cwd: repoRoot,
      env: { ...env, GIT_TERMINAL_PROMPT: '0' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    });
    if (lsRes.status === 0) {
      for (const line of (lsRes.stdout ?? '').split(/\r?\n/)) {
        const match = line.match(/^([0-9a-f]{40,64})\t/i);
        if (match) {
          candidateOids.add(match[1].toLowerCase());
        }
      }
    } else {
      stderr.write(
        `[pre-push] WARN: failed to query target remote via git ls-remote (${target}); using only verified stdin remote OIDs.\n`,
      );
    }
  }

  return filterExistingLocalCommits(repoRoot, [...candidateOids]);
}

/**
 * List commits reachable from `localOid` excluding `verifiedRemoteCommits` via `git rev-list --stdin`.
 *
 * @param {string} repoRoot
 * @param {string} localOid
 * @param {readonly string[]} verifiedRemoteCommits
 * @returns {string[]}
 */
export function listOutgoingCommits(repoRoot, localOid, verifiedRemoteCommits) {
  const stdinLines = [localOid, ...verifiedRemoteCommits.map((oid) => `^${oid}`)];
  const res = spawnSync('git', ['rev-list', '--stdin'], {
    cwd: repoRoot,
    input: `${stdinLines.join('\n')}\n`,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(
      `git rev-list --stdin failed (${res.status}): ${(res.stderr ?? '').trim()}`,
    );
  }
  return (res.stdout ?? '').trim().split(/\r?\n/).filter(Boolean);
}

/**
 * Build `--log-opts` invocations for `gitleaks git` using `-m` so merge commits
 * are scanned per parent, keeping command lines bounded.
 *
 * @param {string} localOid
 * @param {readonly string[]} commits
 * @param {readonly string[]} verifiedRemoteCommits
 * @returns {string[]}
 */
export function buildGitleaksLogOptsList(localOid, commits, verifiedRemoteCommits) {
  if (commits.length === 0) {
    return [];
  }
  if (verifiedRemoteCommits.length === 0) {
    return [`-m ${localOid}`];
  }
  if (verifiedRemoteCommits.length <= MAX_GITLEAKS_NOT_REFS) {
    return [`-m ${localOid} --not ${verifiedRemoteCommits.join(' ')}`];
  }
  const chunks = [];
  for (let i = 0; i < commits.length; i += MAX_GITLEAKS_NOT_REFS) {
    const slice = commits.slice(i, i + MAX_GITLEAKS_NOT_REFS);
    chunks.push(`-m --no-walk=unsorted ${slice.join(' ')}`);
  }
  return chunks;
}

/**
 * Load exact `(normalizedPath -> Set<blobOid>)` mapping for approved historical QA artifacts
 * under `docs/design` anchored at `refs/tags/v0.2.1^{commit}` (or parent(s) of the earliest
 * commit introducing `.githooks/pre-commit` when `v0.2.1` does not exist in a synthetic test repo).
 *
 * Applies ONLY to `checkQaArtifactPath` (NEVER exempts secrets or forbidden paths).
 *
 * @param {string} repoRoot
 * @returns {Map<string, Set<string>>}
 */
export function loadApprovedHistoricalQaBlobs(repoRoot) {
  const anchorOids = [];
  const tagRes = spawnSync(
    'git',
    ['rev-parse', '--verify', '--quiet', 'refs/tags/v0.2.1^{commit}'],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  if (tagRes.status === 0 && (tagRes.stdout ?? '').trim()) {
    anchorOids.push((tagRes.stdout ?? '').trim().toLowerCase());
  } else {
    // Do NOT combine `--reverse` with `-n 1`; Git applies `-n 1` before `--reverse`.
    const hookAddRes = spawnSync(
      'git',
      ['log', '--diff-filter=A', '--format=%P', '--', '.githooks/pre-commit'],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 16 * 1024 * 1024,
      },
    );
    if (hookAddRes.status === 0) {
      const parentLines = (hookAddRes.stdout ?? '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (parentLines.length > 0) {
        const earliestParents = parentLines[parentLines.length - 1].split(/\s+/);
        for (const p of earliestParents) {
          if (HEX_OID_RE.test(p)) {
            anchorOids.push(p.toLowerCase());
          }
        }
      }
    }
  }

  const approved = new Map();
  for (const anchorOid of [...new Set(anchorOids)]) {
    const treeRes = spawnSync(
      'git',
      ['ls-tree', '-r', '-z', anchorOid, '--', 'docs/design'],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    if (treeRes.status !== 0) {
      continue;
    }
    for (const entry of (treeRes.stdout ?? '').split('\0')) {
      if (!entry) {
        continue;
      }
      const tabIdx = entry.indexOf('\t');
      if (tabIdx === -1) {
        continue;
      }
      const metaParts = entry.slice(0, tabIdx).split(' ');
      const relPath = normalizeRepoPath(entry.slice(tabIdx + 1));
      if (metaParts[1] === 'blob' && metaParts[2]) {
        let oidSet = approved.get(relPath);
        if (!oidSet) {
          oidSet = new Set();
          approved.set(relPath, oidSet);
        }
        oidSet.add(metaParts[2].toLowerCase());
      }
    }
  }

  return approved;
}

/**
 * Return `true` iff `blobOid` at `repoRelPath` matches an approved historical QA artifact blob.
 *
 * @param {ReadonlyMap<string, ReadonlySet<string>>} approvedMap
 * @param {string} repoRelPath
 * @param {string | undefined} blobOid
 * @returns {boolean}
 */
export function isApprovedHistoricalQaBlob(approvedMap, repoRelPath, blobOid) {
  if (!blobOid || approvedMap.size === 0) {
    return false;
  }
  const allowedOids = approvedMap.get(normalizeRepoPath(repoRelPath));
  return Boolean(allowedOids && allowedOids.has(blobOid.toLowerCase()));
}

/**
 * Execute `pre-commit` checks on the Git index and newly staged blobs/diffs.
 *
 * @param {{
 *   cwd?: string;
 *   env?: Record<string, string | undefined>;
 *   stdout?: { write: (chunk: string) => unknown };
 *   stderr?: { write: (chunk: string) => unknown };
 * }} [options]
 * @returns {number}
 */
export function runPreCommit(options = {}) {
  const {
    cwd = process.cwd(),
    env = process.env,
    stdout = process.stdout,
    stderr = process.stderr,
  } = options;

  const repoRoot = resolveRepoRoot(cwd);
  const violations = [];

  // 1. Full Git index check reusing scripts/check-tracked-secrets.mjs (no rule duplication).
  const indexRaw = execFileSync('git', ['ls-files', '-z'], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const indexPaths = parseGitLsFilesZ(indexRaw);
  for (const item of findForbiddenTrackedPaths(indexPaths)) {
    violations.push(`[index] ${item.path} (${item.reason})`);
  }

  // 2. Inspect ONLY newly added/modified staged blobs using index object size (`:<path>`),
  //    ignoring unstaged working-tree edits and preserving exact historical baseline blobs.
  const stagedRaw = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR'],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const stagedPaths = parseGitLsFilesZ(stagedRaw);
  const nonForbiddenStaged = [];
  for (const relPath of stagedPaths) {
    const forbiddenReason = isForbiddenTrackedPath(relPath);
    if (forbiddenReason !== null) {
      const entry = `[staged] ${relPath} (${forbiddenReason})`;
      if (!violations.includes(`[index] ${relPath} (${forbiddenReason})`)) {
        violations.push(entry);
      }
      continue;
    }
    nonForbiddenStaged.push(relPath);
  }

  if (nonForbiddenStaged.length > 0) {
    const stagedMeta = getObjectsMetaBatch(
      repoRoot,
      nonForbiddenStaged.map((p) => `:${p}`),
    );
    const approvedHistoricalQaBlobs = loadApprovedHistoricalQaBlobs(repoRoot);
    for (const relPath of nonForbiddenStaged) {
      const meta = stagedMeta.get(`:${relPath}`) ?? null;
      if (
        meta?.type === 'blob' &&
        !isApprovedHistoricalQaBlob(approvedHistoricalQaBlobs, relPath, meta.oid)
      ) {
        const qaReason = checkQaArtifactPath(relPath, meta.size);
        if (qaReason !== null) {
          violations.push(`[qa-policy] ${relPath} (${qaReason}, ${meta.size} bytes)`);
        }
      }
    }
  }

  // 3. Built-in high-confidence secret scan on staged diff (`core.quotePath=false` for UTF-8).
  const stagedDiff = execFileSync(
    'git',
    ['-c', 'core.quotePath=false', 'diff', '--cached', '--unified=0', '--no-color', '--no-ext-diff'],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  for (const secretHit of findHighConfidenceSecretsInDiff(stagedDiff)) {
    violations.push(`[diff-secret] ${secretHit.file} (${secretHit.rule})`);
  }

  // 4. Run Gitleaks protect --staged when available (fail closed if ASH_REQUIRE_GITLEAKS=1).
  if (env.ASH_HOOKS_SKIP_GITLEAKS !== '1') {
    const gitleaksBin = detectGitleaksBinary(env);
    if (gitleaksBin) {
      const glRes = spawnSync(
        gitleaksBin,
        ['protect', '--staged', '--no-banner', '--redact'],
        {
          cwd: repoRoot,
          encoding: 'utf8',
          stdio: 'pipe',
        },
      );
      if (glRes.status !== 0) {
        const redactedDetail = `${glRes.stdout ?? ''}\n${glRes.stderr ?? ''}`.trim();
        violations.push('[gitleaks] staged diff failed gitleaks protect --staged check');
        if (redactedDetail) {
          stderr.write(`[pre-commit] gitleaks (--redact) details:\n${redactedDetail}\n`);
        }
      }
    } else if (env.ASH_REQUIRE_GITLEAKS === '1') {
      violations.push('[gitleaks] binary not found while ASH_REQUIRE_GITLEAKS=1');
    } else {
      stderr.write(
        '[pre-commit] WARN: gitleaks binary not found on PATH; ran built-in secret & QA policy guards.\n',
      );
    }
  }

  if (violations.length > 0) {
    stderr.write('[pre-commit] BLOCKED commit by local repository policy:\n');
    for (const v of violations) {
      stderr.write(` - ${v}\n`);
    }
    stderr.write(
      '[pre-commit] Move QA screenshots/recordings/dumps to untracked /artifacts/ or external archive (see docs/RUNBOOK.md).\n',
    );
    return 1;
  }

  stdout.write(
    `HOOK_PRE_COMMIT_PASS=True staged=${stagedPaths.length} index=${indexPaths.length}\n`,
  );
  return 0;
}

/**
 * Execute `pre-push` checks on actual pushed refs (`stdin`), target remote commits,
 * and outgoing commits (including per-parent merge inspection via `diff-tree -m`).
 *
 * @param {{
 *   cwd?: string;
 *   stdinText?: string;
 *   remoteName?: string;
 *   remoteUrl?: string;
 *   env?: Record<string, string | undefined>;
 *   stdout?: { write: (chunk: string) => unknown };
 *   stderr?: { write: (chunk: string) => unknown };
 * }} [options]
 * @returns {number}
 */
export function runPrePush(options = {}) {
  const {
    cwd = process.cwd(),
    stdinText,
    remoteName,
    remoteUrl,
    env = process.env,
    stdout = process.stdout,
    stderr = process.stderr,
  } = options;

  const repoRoot = resolveRepoRoot(cwd);
  const rawStdin = stdinText ?? fs.readFileSync(0, 'utf8');
  const refs = parsePrePushStdin(rawStdin);
  const violations = [];
  let inspectedCommits = 0;

  // 1. Block direct push or deletion on refs/heads/main regardless of checked-out branch.
  for (const refSpec of refs) {
    if (refSpec.remoteRef === 'refs/heads/main') {
      violations.push(
        `[branch-policy] direct push/delete to refs/heads/main is blocked (from ${refSpec.localRef}); push a feature branch and merge via PR.`,
      );
    }
  }

  // 2. Query ONLY the actual push target remote once (never blind --remotes / stale refs/remotes).
  const hasNonDeletePush = refs.some((refSpec) => refSpec.localOid !== ZERO_OID);
  const verifiedRemoteCommits = hasNonDeletePush
    ? resolveVerifiedTargetRemoteCommits(repoRoot, refs, remoteName, remoteUrl, env, stderr)
    : [];

  let approvedHistoricalQaBlobs = null;
  const scannedRanges = [];
  const seenCommitOids = new Set();

  for (const refSpec of refs) {
    if (refSpec.localOid === ZERO_OID) {
      continue;
    }

    const treeRaw = execFileSync(
      'git',
      ['ls-tree', '-r', '--name-only', '-z', refSpec.localOid],
      {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      },
    );
    for (const item of findForbiddenTrackedPaths(parseGitLsFilesZ(treeRaw))) {
      violations.push(`[push-tree:${refSpec.remoteRef}] ${item.path} (${item.reason})`);
    }

    const commits = listOutgoingCommits(repoRoot, refSpec.localOid, verifiedRemoteCommits);
    const logOptsList = buildGitleaksLogOptsList(
      refSpec.localOid,
      commits,
      verifiedRemoteCommits,
    );
    for (const logOpts of logOptsList) {
      scannedRanges.push({ logOpts, remoteRef: refSpec.remoteRef });
    }

    if (commits.length > 0 && approvedHistoricalQaBlobs === null) {
      approvedHistoricalQaBlobs = loadApprovedHistoricalQaBlobs(repoRoot);
    }

    for (const commitOid of commits) {
      if (seenCommitOids.has(commitOid)) {
        continue;
      }
      seenCommitOids.add(commitOid);
      inspectedCommits += 1;

      // `-m` compares a merge commit against EACH parent individually so violations
      // inherited cleanly from any non-remote parent are caught along with evil merges.
      const changedRaw = execFileSync(
        'git',
        [
          '-c',
          'core.quotePath=false',
          'diff-tree',
          '-m',
          '--no-commit-id',
          '--name-only',
          '-r',
          '-z',
          '--diff-filter=ACMR',
          '--root',
          commitOid,
        ],
        {
          cwd: repoRoot,
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
        },
      );
      const uniqueChangedPaths = [...new Set(parseGitLsFilesZ(changedRaw))];
      const nonForbiddenPaths = [];
      for (const relPath of uniqueChangedPaths) {
        const forbiddenReason = isForbiddenTrackedPath(relPath);
        if (forbiddenReason !== null) {
          violations.push(
            `[commit:${commitOid.slice(0, 7)}] ${relPath} (${forbiddenReason})`,
          );
          continue;
        }
        nonForbiddenPaths.push(relPath);
      }

      if (nonForbiddenPaths.length > 0) {
        const commitMeta = getObjectsMetaBatch(
          repoRoot,
          nonForbiddenPaths.map((p) => `${commitOid}:${p}`),
        );
        for (const relPath of nonForbiddenPaths) {
          const meta = commitMeta.get(`${commitOid}:${relPath}`) ?? null;
          if (
            meta?.type === 'blob' &&
            !isApprovedHistoricalQaBlob(approvedHistoricalQaBlobs, relPath, meta.oid)
          ) {
            const qaReason = checkQaArtifactPath(relPath, meta.size);
            if (qaReason !== null) {
              violations.push(
                `[commit-qa:${commitOid.slice(0, 7)}] ${relPath} (${qaReason}, ${meta.size} bytes)`,
              );
            }
          }
        }
      }

      const commitDiff = execFileSync(
        'git',
        [
          '-c',
          'core.quotePath=false',
          'diff-tree',
          '-m',
          '--no-commit-id',
          '-p',
          '--unified=0',
          '--no-color',
          '--no-ext-diff',
          '--root',
          commitOid,
        ],
        {
          cwd: repoRoot,
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
        },
      );
      const seenCommitSecrets = new Set();
      for (const secretHit of findHighConfidenceSecretsInDiff(commitDiff)) {
        const entry = `[commit-secret:${commitOid.slice(0, 7)}] ${secretHit.file} (${secretHit.rule})`;
        if (!seenCommitSecrets.has(entry)) {
          seenCommitSecrets.add(entry);
          violations.push(entry);
        }
      }
    }
  }

  // 3. Run Gitleaks on outgoing commit range(s) when available.
  if (scannedRanges.length > 0 && env.ASH_HOOKS_SKIP_GITLEAKS !== '1') {
    const gitleaksBin = detectGitleaksBinary(env);
    if (gitleaksBin) {
      for (const range of scannedRanges) {
        const glRes = spawnSync(
          gitleaksBin,
          ['git', '--log-opts', range.logOpts, '--redact', '--no-banner'],
          {
            cwd: repoRoot,
            encoding: 'utf8',
            stdio: 'pipe',
          },
        );
        if (glRes.status !== 0) {
          const redactedDetail = `${glRes.stdout ?? ''}\n${glRes.stderr ?? ''}`.trim();
          violations.push(
            `[gitleaks:${range.remoteRef}] outgoing commits (${range.logOpts}) failed gitleaks git scan`,
          );
          if (redactedDetail) {
            stderr.write(`[pre-push] gitleaks (--redact) details:\n${redactedDetail}\n`);
          }
        }
      }
    } else if (env.ASH_REQUIRE_GITLEAKS === '1') {
      violations.push('[gitleaks] binary not found while ASH_REQUIRE_GITLEAKS=1');
    } else {
      stderr.write(
        '[pre-push] WARN: gitleaks binary not found on PATH; ran built-in commit tree & diff secret guards.\n',
      );
    }
  }

  if (violations.length > 0) {
    stderr.write('[pre-push] BLOCKED push by local repository policy:\n');
    for (const v of violations) {
      stderr.write(` - ${v}\n`);
    }
    return 1;
  }

  stdout.write(
    `HOOK_PRE_PUSH_PASS=True refs=${refs.length} commits=${inspectedCommits}\n`,
  );
  return 0;
}

/**
 * CLI dispatcher for `.githooks/pre-commit` and `.githooks/pre-push`.
 *
 * @param {string[]} [argv]
 * @returns {number}
 */
export function runGitHooksCli(argv = process.argv.slice(2)) {
  const hookName = argv[0];
  if (hookName === 'pre-commit') {
    return runPreCommit();
  }
  if (hookName === 'pre-push') {
    return runPrePush({
      remoteName: argv[1],
      remoteUrl: argv[2],
    });
  }
  process.stderr.write(
    `Usage: node scripts/git-hooks.mjs <pre-commit|pre-push> (got: ${String(hookName)})\n`,
  );
  return 2;
}

function isMainEntry(metaUrl, argv1) {
  if (!argv1) {
    return false;
  }
  const pathImpl = process.platform === 'win32' ? path.win32 : path.posix;
  const metaPath = pathImpl.normalize(fileURLToPath(metaUrl));
  const entryPath = pathImpl.normalize(pathImpl.resolve(argv1));
  if (process.platform === 'win32') {
    return metaPath.toLowerCase() === entryPath.toLowerCase();
  }
  return metaPath === entryPath;
}

if (isMainEntry(import.meta.url, process.argv[1])) {
  process.exit(runGitHooksCli());
}
