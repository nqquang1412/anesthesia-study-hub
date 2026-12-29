import { describe, expect, it, vi } from 'vitest';
import {
  buildSpawnOptions,
  canonicalizeWorkingDir,
  isMainEntry,
  resolveVitestBin,
} from '../../scripts/run-vitest.mjs';

interface NodeProcessLike {
  cwd: () => string;
  execPath: string;
  platform: string;
  env: Record<string, string | undefined>;
}

const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);

function getNodeProcess(): NodeProcessLike {
  const proc = (globalThis as unknown as { process?: NodeProcessLike }).process;
  if (!proc) {
    throw new Error('Node process runtime is required for vitestRunner tests.');
  }
  return proc;
}

function lowercaseWindowsDrive(targetPath: string): string {
  return targetPath.replace(/^[A-Z]:/, (drive: string) => drive.toLowerCase());
}

function stripAnsi(text: string): string {
  const esc = String.fromCharCode(27);
  return text.replace(new RegExp(`${esc}\\[[0-9;]*[A-Za-z]`, 'g'), '');
}

describe('scripts/run-vitest launcher helpers', () => {
  it('canonicalizes_lowercase_windows_drive_and_segment_case_via_realpath_native', () => {
    const realpathNative = vi.fn(() => 'd:\\Dev\\anesthesia-study-hub-rs');

    const result = canonicalizeWorkingDir('d:\\dev\\anesthesia-study-hub-rs', {
      platform: 'win32',
      realpathNative,
    });

    expect(realpathNative).toHaveBeenCalledWith('d:\\dev\\anesthesia-study-hub-rs');
    expect(result).toBe('D:\\Dev\\anesthesia-study-hub-rs');
  });

  it('falls_back_to_uppercase_drive_letter_when_realpath_native_throws_on_windows', () => {
    const realpathNative = vi.fn(() => {
      throw new Error('ENOENT');
    });

    const result = canonicalizeWorkingDir('d:\\missing\\workspace', {
      platform: 'win32',
      realpathNative,
    });

    expect(result).toBe('D:\\missing\\workspace');
  });

  it('leaves_posix_working_directories_unchanged_on_linux_and_macos', () => {
    const realpathNative = vi.fn(() => '/SHOULD/NOT/RUN');

    expect(
      canonicalizeWorkingDir('/home/runner/work/anesthesia-study-hub-rs', {
        platform: 'linux',
        realpathNative,
      }),
    ).toBe('/home/runner/work/anesthesia-study-hub-rs');

    expect(
      canonicalizeWorkingDir('/Users/dev/anesthesia-study-hub-rs', {
        platform: 'darwin',
        realpathNative,
      }),
    ).toBe('/Users/dev/anesthesia-study-hub-rs');

    expect(realpathNative).not.toHaveBeenCalled();
  });

  it('preserves_ci_env_variables_unmodified_in_spawn_options', () => {
    const envWithOne: Record<string, string | undefined> = {
      CI: '1',
      CUSTOM_FLAG: 'keep',
    };
    const envWithTrue: Record<string, string | undefined> = {
      CI: 'true',
      CUSTOM_FLAG: 'keep',
    };
    const envUnset: Record<string, string | undefined> = {
      CUSTOM_FLAG: 'keep',
    };

    const optsOne = buildSpawnOptions({
      cwd: 'd:\\Dev\\anesthesia-study-hub-rs',
      env: envWithOne,
      platform: 'win32',
      realpathNative: (p) => p,
    });
    const optsTrue = buildSpawnOptions({
      cwd: 'd:\\Dev\\anesthesia-study-hub-rs',
      env: envWithTrue,
      platform: 'win32',
      realpathNative: (p) => p,
    });
    const optsUnset = buildSpawnOptions({
      cwd: 'D:\\Dev\\anesthesia-study-hub-rs',
      env: envUnset,
      platform: 'win32',
      realpathNative: (p) => p,
    });

    expect(optsOne.cwd).toBe('D:\\Dev\\anesthesia-study-hub-rs');
    expect(optsOne.env).toBe(envWithOne);
    expect(optsOne.env.CI).toBe('1');
    expect(optsOne.stdio).toBe('inherit');

    expect(optsTrue.env).toBe(envWithTrue);
    expect(optsTrue.env.CI).toBe('true');

    expect(optsUnset.env).toBe(envUnset);
    expect('CI' in optsUnset.env).toBe(false);
  });

  it('resolves_vitest_entrypoint_under_canonical_project_root', () => {
    expect(
      resolveVitestBin('d:\\dev\\anesthesia-study-hub-rs', {
        platform: 'win32',
        realpathNative: () => 'd:\\Dev\\anesthesia-study-hub-rs',
      }),
    ).toBe('D:\\Dev\\anesthesia-study-hub-rs\\node_modules\\vitest\\vitest.mjs');

    expect(
      resolveVitestBin('/home/runner/work/anesthesia-study-hub-rs', {
        platform: 'linux',
        realpathNative: (p) => p,
      }),
    ).toBe('/home/runner/work/anesthesia-study-hub-rs/node_modules/vitest/vitest.mjs');
  });

  it('detects_main_entry_accurately_and_ignores_worker_or_missing_argv', async () => {
    const proc = getNodeProcess();
    const pathMod = await loadBuiltin('path');
    const urlMod = await loadBuiltin('url');

    const launcherPath = pathMod.resolve(proc.cwd(), 'scripts', 'run-vitest.mjs');
    const metaUrl = urlMod.pathToFileURL(launcherPath).href;
    const otherEntry = pathMod.resolve(proc.cwd(), 'node_modules', 'vitest', 'vitest.mjs');

    expect(isMainEntry(metaUrl, launcherPath)).toBe(true);
    expect(isMainEntry(metaUrl, undefined)).toBe(false);
    expect(isMainEntry(metaUrl, otherEntry)).toBe(false);

    if (proc.platform === 'win32') {
      const lowerDriveArgv = lowercaseWindowsDrive(launcherPath);
      const lowerMetaUrl = metaUrl.replace(/^file:\/\/\/[A-Z]:/, (prefix: string) =>
        prefix.toLowerCase(),
      );
      expect(isMainEntry(lowerMetaUrl, lowerDriveArgv)).toBe(true);
      expect(isMainEntry(metaUrl, lowerDriveArgv)).toBe(true);
    }
  });
});

describe('scripts/run-vitest subprocess E2E regression', () => {
  it(
    'runs_vitest_from_lowercase_windows_drive_with_ci_unset_1_and_true',
    async () => {
      const proc = getNodeProcess();
      if (proc.env.ASH_VITEST_LAUNCHER_E2E === '1') {
        return;
      }

      const childProcessMod = await loadBuiltin('child_process');
      const pathMod = await loadBuiltin('path');
      const repoRoot = pathMod.resolve(proc.cwd());
      const launcherPath = pathMod.resolve(repoRoot, 'scripts', 'run-vitest.mjs');
      const testCwd =
        proc.platform === 'win32'
          ? lowercaseWindowsDrive(repoRoot)
          : repoRoot;

      if (proc.platform === 'win32') {
        expect(/^[a-z]:/.test(testCwd)).toBe(true);
      }

      for (const ciValue of [undefined, '1', 'true'] as const) {
        const childEnv: Record<string, string | undefined> = {
          ...proc.env,
          ASH_VITEST_LAUNCHER_E2E: '1',
        };
        if (ciValue === undefined) {
          delete childEnv.CI;
        } else {
          childEnv.CI = ciValue;
        }

        const result = childProcessMod.spawnSync(
          proc.execPath,
          [launcherPath, '--run', 'src/features/flashcards/cloze.test.ts'],
          {
            cwd: testCwd,
            env: childEnv,
            encoding: 'utf8',
          },
        );

        const plainOutput = stripAnsi(`${result.stdout ?? ''}\n${result.stderr ?? ''}`);
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(0);
        expect(plainOutput).not.toContain('Vitest failed to find the runner');
        expect(plainOutput).toMatch(/Test Files\s+1 passed/);
        expect(plainOutput).toMatch(/Tests\s+[1-9]\d*\s+passed/);
      }
    },
    60_000,
  );
});
