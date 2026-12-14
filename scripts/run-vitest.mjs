import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Canonicalize the Windows working directory casing (drive letter and path segments)
 * while leaving POSIX working directories untouched.
 *
 * Why: Vitest 5.1.2's `relativeRoot` branch externalizes `/node_modules/vitest/dist/index.js`
 * using Vite's normalized uppercase root, whereas Node.js ESM caches preloaded worker chunks
 * by exact URL case. Starting from a lowercase Windows drive letter splits the module cache
 * and leaves Vitest's runner state uninitialized.
 *
 * @param {string} cwd
 * @param {{ platform?: string; realpathNative?: (targetPath: string) => string }} [options]
 * @returns {string}
 */
export function canonicalizeWorkingDir(cwd, options = {}) {
  const { platform = process.platform, realpathNative = fs.realpathSync.native } = options;
  if (typeof cwd !== 'string' || cwd.length === 0 || platform !== 'win32') {
    return cwd;
  }

  let resolved = cwd;
  try {
    resolved = realpathNative(cwd);
  } catch {
    resolved = cwd;
  }

  return resolved.replace(/^[a-z]:/, (drive) => drive.toUpperCase());
}

/**
 * Resolve the Vitest CLI entrypoint under the canonicalized project root.
 *
 * @param {string} projectRoot
 * @param {{ platform?: string; realpathNative?: (targetPath: string) => string }} [options]
 * @returns {string}
 */
export function resolveVitestBin(projectRoot, options = {}) {
  const { platform = process.platform, realpathNative = fs.realpathSync.native } = options;
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const canonicalRoot = canonicalizeWorkingDir(projectRoot, { platform, realpathNative });
  return pathImpl.resolve(canonicalRoot, 'node_modules', 'vitest', 'vitest.mjs');
}

/**
 * Build `spawnSync` options for invoking Vitest with canonical `cwd`.
 * Environment variables (including `CI`) are intentionally preserved verbatim.
 *
 * @param {{ cwd: string; env?: Record<string, string | undefined>; platform?: string; realpathNative?: (targetPath: string) => string }} input
 * @returns {{ cwd: string; env: Record<string, string | undefined>; stdio: 'inherit' }}
 */
export function buildSpawnOptions({
  cwd,
  env = process.env,
  platform = process.platform,
  realpathNative = fs.realpathSync.native,
}) {
  return {
    cwd: canonicalizeWorkingDir(cwd, { platform, realpathNative }),
    env,
    stdio: 'inherit',
  };
}

/**
 * Determine whether this module is being executed as the CLI entrypoint.
 *
 * @param {string} metaUrl
 * @param {string | undefined} argv1
 * @param {{ platform?: string; realpathNative?: (targetPath: string) => string }} [options]
 * @returns {boolean}
 */
export function isMainEntry(metaUrl, argv1, options = {}) {
  if (!argv1) {
    return false;
  }
  const { platform = process.platform, realpathNative = fs.realpathSync.native } = options;
  const pathImpl = platform === 'win32' ? path.win32 : path.posix;
  const metaPath = pathImpl.normalize(
    canonicalizeWorkingDir(fileURLToPath(metaUrl), { platform, realpathNative }),
  );
  const entryPath = pathImpl.normalize(
    canonicalizeWorkingDir(pathImpl.resolve(argv1), { platform, realpathNative }),
  );

  if (platform === 'win32') {
    return metaPath.toLowerCase() === entryPath.toLowerCase();
  }
  return metaPath === entryPath;
}

/**
 * Execute Vitest using the workspace root and canonicalized working directory.
 *
 * @param {string[]} [argv]
 * @returns {number}
 */
export function runVitestCli(argv = process.argv.slice(2)) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const projectRoot = path.resolve(scriptDir, '..');
  const vitestBin = resolveVitestBin(projectRoot);
  const spawnOptions = buildSpawnOptions({ cwd: process.cwd(), env: process.env });
  const result = spawnSync(process.execPath, [vitestBin, ...argv], spawnOptions);

  if (result.error) {
    process.stderr.write(`Failed to launch Vitest: ${result.error.message}\n`);
    return 1;
  }
  return typeof result.status === 'number' ? result.status : 1;
}

if (isMainEntry(import.meta.url, process.argv[1])) {
  process.exit(runVitestCli());
}
