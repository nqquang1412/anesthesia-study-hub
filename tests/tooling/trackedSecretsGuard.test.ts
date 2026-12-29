import { describe, expect, it } from 'vitest';
import {
  findForbiddenTrackedPaths,
  isForbiddenTrackedPath,
  parseGitLsFilesZ,
  runTrackedSecretsGuard,
} from '../../scripts/check-tracked-secrets.mjs';

interface NodeProcessLike {
  cwd: () => string;
  execPath: string;
}

const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);

function getNodeProcess(): NodeProcessLike {
  const proc = (globalThis as unknown as { process?: NodeProcessLike }).process;
  if (!proc) {
    throw new Error('Node process runtime is required for trackedSecretsGuard tests.');
  }
  return proc;
}

describe('scripts/check-tracked-secrets guard', () => {
  it('parses_nul_delimited_git_ls_files_z_with_spaces_and_utf8', () => {
    const raw =
      'README.md\0data/library/books/Giáo trình GMHS (9e).pdf\0.env.local\0';

    expect(parseGitLsFilesZ(raw)).toEqual([
      'README.md',
      'data/library/books/Giáo trình GMHS (9e).pdf',
      '.env.local',
    ]);
    expect(parseGitLsFilesZ('')).toEqual([]);
  });

  it('blocks_files_nested_inside_data_directory_and_case_variants', () => {
    const nestedForbidden = [
      'data/db/anesthesia.sqlite',
      'data/library/books/Miller 9e.pdf',
      'data/qa/test file.txt',
      'data/',
      'data',
      'DATA/nested/secret.txt',
      './data/backups/daily.zip',
      'data\\db\\win-path.txt',
    ];

    for (const candidate of nestedForbidden) {
      expect(isForbiddenTrackedPath(candidate), candidate).toBe('production-data-dir');
    }
  });

  it('blocks_env_keystore_jks_and_sqlite_paths_case_insensitively', () => {
    expect(isForbiddenTrackedPath('.env')).toBe('env-secret-file');
    expect(isForbiddenTrackedPath('.env.local')).toBe('env-secret-file');
    expect(isForbiddenTrackedPath('nested/.env.production')).toBe('env-secret-file');
    expect(isForbiddenTrackedPath('src-tauri/gen/android/keystore.properties')).toBe(
      'android-keystore-properties',
    );
    expect(isForbiddenTrackedPath('KEYSTORE.PROPERTIES')).toBe(
      'android-keystore-properties',
    );
    expect(isForbiddenTrackedPath('src-tauri/gen/android/release-upload.jks')).toBe(
      'android-keystore-binary',
    );
    expect(isForbiddenTrackedPath('signing/debug.keystore')).toBe(
      'android-keystore-binary',
    );
    expect(isForbiddenTrackedPath('backups/anesthesia.sqlite')).toBe(
      'sqlite-database-file',
    );
    expect(isForbiddenTrackedPath('cache/pdf_search_cache.sqlite-wal')).toBe(
      'sqlite-database-file',
    );
  });

  it('allows_safe_lookalike_paths_and_env_example', () => {
    const allowedPaths = [
      '.env.example',
      'nested/.env.example',
      'src/data/fixtures.ts',
      'docs/data-model.md',
      'my-data/sample.json',
      'src/lib/metadata.ts',
      'src-tauri/gen/android/gradle.properties',
      'src/features/settings/keystoreHelp.ts',
      'docs/guides/google-drive-oauth-setup.md',
      'crates/ash-storage/tests/secrets_and_atomic_tests.rs',
      'scripts/check-tracked-secrets.mjs',
    ];

    expect(findForbiddenTrackedPaths(allowedPaths)).toEqual([]);
  });

  it('reports_violations_to_stderr_and_passes_clean_simulated_lists', () => {
    const errChunks: string[] = [];
    const outChunks: string[] = [];

    const failCode = runTrackedSecretsGuard({
      paths: [
        '.env.example',
        'src/data/mock.ts',
        'data/library/books/Miller.pdf',
        'src-tauri/gen/android/keystore.properties',
      ],
      stdout: { write: (chunk: string) => outChunks.push(chunk) },
      stderr: { write: (chunk: string) => errChunks.push(chunk) },
    });

    expect(failCode).toBe(1);
    expect(outChunks).toEqual([]);
    const stderrText = errChunks.join('');
    expect(stderrText).toContain('data/library/books/Miller.pdf (production-data-dir)');
    expect(stderrText).toContain(
      'src-tauri/gen/android/keystore.properties (android-keystore-properties)',
    );

    const passOut: string[] = [];
    const passErr: string[] = [];
    const passCode = runTrackedSecretsGuard({
      paths: ['.env.example', 'src/data/mock.ts', 'README.md'],
      stdout: { write: (chunk: string) => passOut.push(chunk) },
      stderr: { write: (chunk: string) => passErr.push(chunk) },
    });

    expect(passCode).toBe(0);
    expect(passErr).toEqual([]);
    expect(passOut.join('')).toContain('TRACKED_SECRETS_GUARD_PASS=True checked=3');
  });

  it('passes_live_repository_git_ls_files_z_check', async () => {
    const proc = getNodeProcess();
    const childProcessMod = await loadBuiltin('child_process');
    const pathMod = await loadBuiltin('path');
    const repoRoot = pathMod.resolve(proc.cwd());
    const scriptPath = pathMod.resolve(repoRoot, 'scripts', 'check-tracked-secrets.mjs');

    const result = childProcessMod.spawnSync(proc.execPath, [scriptPath], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('TRACKED_SECRETS_GUARD_PASS=True checked=');
  });
});
