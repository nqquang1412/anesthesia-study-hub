import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Parse raw NUL-delimited output from `git ls-files -z`.
 * Using `-z` avoids Git's octal path escaping and preserves spaces/UTF-8 paths verbatim.
 *
 * @param {string | Uint8Array} raw
 * @returns {string[]}
 */
export function parseGitLsFilesZ(raw) {
  const text = typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8');
  return text.split('\0').filter((entry) => entry.length > 0);
}

/**
 * Check whether a repository-relative tracked path violates Phase 4B secret or
 * production data tracking policies.
 *
 * @param {string} repoRelPath
 * @returns {string | null}
 */
export function isForbiddenTrackedPath(repoRelPath) {
  const normalized = repoRelPath.replace(/\\/g, '/').replace(/^\.\//, '');
  if (normalized.length === 0) {
    return null;
  }

  if (/^data(?:\/|$)/i.test(normalized)) {
    return 'production-data-dir';
  }
  if (
    /(?:^|\/)\.env(?:\..+)?$/i.test(normalized) &&
    !/(?:^|\/)\.env\.example$/i.test(normalized)
  ) {
    return 'env-secret-file';
  }
  if (/(?:^|\/)keystore\.properties$/i.test(normalized)) {
    return 'android-keystore-properties';
  }
  if (/\.(?:jks|keystore)$/i.test(normalized)) {
    return 'android-keystore-binary';
  }
  if (/\.sqlite(?:-(?:wal|shm|journal))?$/i.test(normalized)) {
    return 'sqlite-database-file';
  }

  return null;
}

/**
 * Find all forbidden paths in a list of tracked repository paths.
 *
 * @param {readonly string[]} paths
 * @returns {Array<{ path: string; reason: string }>}
 */
export function findForbiddenTrackedPaths(paths) {
  const violations = [];
  for (const repoPath of paths) {
    const reason = isForbiddenTrackedPath(repoPath);
    if (reason !== null) {
      violations.push({ path: repoPath, reason });
    }
  }
  return violations;
}

/**
 * List tracked repository files via `git ls-files -z`.
 *
 * @param {string} [cwd]
 * @returns {string[]}
 */
export function listTrackedFiles(cwd = process.cwd()) {
  const raw = execFileSync('git', ['ls-files', '-z'], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return parseGitLsFilesZ(raw);
}

/**
 * Run the tracked secrets/data guard and report findings cleanly.
 *
 * @param {{
 *   cwd?: string;
 *   paths?: readonly string[];
 *   stdout?: { write: (chunk: string) => unknown };
 *   stderr?: { write: (chunk: string) => unknown };
 * }} [options]
 * @returns {number}
 */
export function runTrackedSecretsGuard(options = {}) {
  const {
    cwd = process.cwd(),
    paths,
    stdout = process.stdout,
    stderr = process.stderr,
  } = options;

  const trackedPaths = paths ?? listTrackedFiles(cwd);
  const violations = findForbiddenTrackedPaths(trackedPaths);

  if (violations.length > 0) {
    stderr.write('Forbidden secret or production data path(s) tracked in Git:\n');
    for (const violation of violations) {
      stderr.write(` - ${violation.path} (${violation.reason})\n`);
    }
    return 1;
  }

  stdout.write(`TRACKED_SECRETS_GUARD_PASS=True checked=${trackedPaths.length}\n`);
  return 0;
}

/**
 * Determine whether this script is invoked directly as the CLI entrypoint.
 *
 * @param {string} metaUrl
 * @param {string | undefined} argv1
 * @param {string} [platform]
 * @returns {boolean}
 */
export function isMainEntry(metaUrl, argv1, platform = process.platform) {
  if (!argv1) {
    return false;
  }
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const metaPath = pathImpl.normalize(fileURLToPath(metaUrl));
  const entryPath = pathImpl.normalize(pathImpl.resolve(argv1));

  if (platform === 'win32') {
    return metaPath.toLowerCase() === entryPath.toLowerCase();
  }
  return metaPath === entryPath;
}

if (isMainEntry(import.meta.url, process.argv[1])) {
  process.exit(runTrackedSecretsGuard());
}
