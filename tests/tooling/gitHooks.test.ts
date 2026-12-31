import { describe, expect, it } from 'vitest';
import {
  checkQaArtifactPath,
  detectGitleaksBinary,
  findHighConfidenceSecretsInDiff,
  MAX_ALLOWED_IMAGE_BYTES,
  MAX_QA_TEXT_DUMP_BYTES,
  parsePrePushStdin,
  runPreCommit,
  ZERO_OID,
} from '../../scripts/git-hooks.mjs';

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
    throw new Error('Node process runtime is required for gitHooks tests.');
  }
  return proc;
}

function buildSyntheticPrivateKeyHeader(): string {
  return ['-----BEGIN ', 'RSA PRIVATE KEY-----'].join('');
}

function buildSyntheticGithubToken(): string {
  return ['ghp_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join('');
}

function buildSyntheticGoogleSecret(): string {
  return ['GOCSPX-', 'A1b2C3d4E5f6G7h8I9j0K1l2'].join('');
}

function sanitizedChildEnv(
  baseEnv: Record<string, string | undefined>,
  extra: Record<string, string> = {},
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...baseEnv, ...extra };
  for (const key of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_OBJECT_DIRECTORY',
    'GIT_COMMON_DIR',
  ]) {
    delete env[key];
  }
  return env;
}

interface TempGitContext {
  rootDir: string;
  workDir: string;
  remoteDir: string;
  runGit: (args: string[], subdir?: string) => { status: number | null; stdout: string; stderr: string };
  writeRel: (relPath: string, content: string | Uint8Array) => void;
  cleanup: () => void;
}

async function createTempHookRepo(): Promise<TempGitContext> {
  const proc = getNodeProcess();
  const cp = await loadBuiltin('child_process');
  const fs = await loadBuiltin('fs');
  const os = await loadBuiltin('os');
  const path = await loadBuiltin('path');

  const sourceRoot = path.resolve(proc.cwd());
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-hooks-e2e-'));
  const remoteDir = path.join(rootDir, 'remote.git');
  const workDir = path.join(rootDir, 'work');
  const childEnv = sanitizedChildEnv(proc.env, {
    ASH_HOOKS_SKIP_GITLEAKS: '1',
    GIT_TERMINAL_PROMPT: '0',
  });

  const runGitIn = (
    cwd: string,
    args: string[],
  ): { status: number | null; stdout: string; stderr: string } => {
    const res = cp.spawnSync('git', args, {
      cwd,
      env: childEnv,
      encoding: 'utf8',
    });
    return {
      status: res.status,
      stdout: res.stdout ?? '',
      stderr: res.stderr ?? '',
    };
  };

  const mustGit = (cwd: string, args: string[]) => {
    const res = runGitIn(cwd, args);
    if (res.status !== 0) {
      throw new Error(`git ${args.join(' ')} failed: ${res.stdout}\n${res.stderr}`);
    }
    return res;
  };

  fs.mkdirSync(remoteDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });
  mustGit(remoteDir, ['init', '--bare', '--initial-branch=main']);
  mustGit(workDir, ['init', '--initial-branch=main']);
  mustGit(workDir, ['config', '--local', 'user.name', 'Test Agent']);
  mustGit(workDir, ['config', '--local', 'user.email', 'test-agent@example.invalid']);
  mustGit(workDir, ['config', '--local', 'core.autocrlf', 'false']);
  mustGit(workDir, ['remote', 'add', 'origin', remoteDir]);

  const writeRel = (relPath: string, content: string | Uint8Array) => {
    const full = path.join(workDir, ...relPath.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  };

  // Seed legacy history before enabling hooks: README + existing docs/design/ui-v2.1 screenshot.
  writeRel('README.md', '# Temp Repo\n');
  writeRel('docs/design/ui-v2.1/legacy shot.png', new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
  writeRel('src/.keep', 'ok\n');
  mustGit(workDir, ['add', '--all']);
  mustGit(workDir, ['commit', '-m', 'chore: initial baseline']);
  mustGit(workDir, ['push', '-u', 'origin', 'main']);

  // Copy real repository hooks, attributes + scripts and enable core.hooksPath.
  for (const rel of [
    '.gitattributes',
    '.githooks/pre-commit',
    '.githooks/pre-push',
    'scripts/git-hooks.mjs',
    'scripts/check-tracked-secrets.mjs',
  ]) {
    const src = path.join(sourceRoot, ...rel.split('/'));
    const dst = path.join(workDir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    if (rel.startsWith('.githooks/')) {
      fs.chmodSync(dst, 0o755);
    }
  }
  mustGit(workDir, ['add', '--', '.gitattributes', '.githooks', 'scripts']);
  mustGit(workDir, ['commit', '-m', 'chore: add tracked hooks']);
  mustGit(workDir, ['push', 'origin', 'main']);
  mustGit(workDir, ['config', '--local', 'core.hooksPath', '.githooks']);

  return {
    rootDir,
    workDir,
    remoteDir,
    runGit: (args: string[], subdir?: string) =>
      runGitIn(subdir ? path.join(workDir, subdir) : workDir, args),
    writeRel,
    cleanup: () => {
      try {
        fs.rmSync(rootDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch {
        // Ignore transient Windows file-handle locks during cleanup.
      }
    },
  };
}

describe('scripts/git-hooks unit helpers', () => {
  it('parsePrePushStdin_parses_multiple_ref_lines_and_ignores_blank_lines', () => {
    const sample = [
      `refs/heads/feat/a ${'a'.repeat(40)} refs/heads/feat/a ${ZERO_OID}`,
      '',
      `refs/heads/feat/b ${ZERO_OID} refs/heads/main ${'b'.repeat(40)}`,
      '',
    ].join('\n');

    expect(parsePrePushStdin(sample)).toEqual([
      {
        localRef: 'refs/heads/feat/a',
        localOid: 'a'.repeat(40),
        remoteRef: 'refs/heads/feat/a',
        remoteOid: ZERO_OID,
      },
      {
        localRef: 'refs/heads/feat/b',
        localOid: ZERO_OID,
        remoteRef: 'refs/heads/main',
        remoteOid: 'b'.repeat(40),
      },
    ]);
  });

  it('checkQaArtifactPath_enforces_policy_and_preserves_app_icon_allowlist', () => {
    expect(checkQaArtifactPath('artifacts/ui-check.txt', 120)).toBe('qa-artifacts-dir');
    expect(checkQaArtifactPath('qa/audio 1.wav', 1024)).toBe('forbidden-qa-or-binary-artifact');
    expect(checkQaArtifactPath('docs/manual.pdf', 2048)).toBe('forbidden-qa-or-binary-artifact');
    expect(checkQaArtifactPath('docs/Bằng chứng QA/ảnh chụp 1.png', 1024)).toBe(
      'disallowed-screenshot-artifact',
    );
    expect(checkQaArtifactPath('qa/huge-dump.json', MAX_QA_TEXT_DUMP_BYTES + 1)).toBe(
      'oversized-qa-dump',
    );

    // Allowed app image assets, GitHub landing visuals, lockfiles, and regular code/docs.
    expect(checkQaArtifactPath('src-tauri/icons/icon.png', 6000)).toBeNull();
    expect(checkQaArtifactPath('src/assets/hero.jpg', MAX_ALLOWED_IMAGE_BYTES)).toBeNull();
    expect(checkQaArtifactPath('docs/design/github/overview-preview.png', 120_000)).toBeNull();
    expect(
      checkQaArtifactPath('docs/design/github/too-big.png', MAX_ALLOWED_IMAGE_BYTES + 1),
    ).toBe('oversized-app-image');
    expect(
      checkQaArtifactPath('src/assets/too-big.png', MAX_ALLOWED_IMAGE_BYTES + 1),
    ).toBe('oversized-app-image');
    expect(checkQaArtifactPath('package-lock.json', MAX_QA_TEXT_DUMP_BYTES + 1000)).toBeNull();
    expect(checkQaArtifactPath('Cargo.lock', MAX_QA_TEXT_DUMP_BYTES + 1000)).toBeNull();
    expect(checkQaArtifactPath('docs/RUNBOOK.md', 4096)).toBeNull();
  });

  it('findHighConfidenceSecretsInDiff_detects_added_secrets_only_and_ignores_deletions', () => {
    const keyHdr = buildSyntheticPrivateKeyHeader();
    const ghToken = buildSyntheticGithubToken();
    const diff = [
      'diff --git a/src/config.ts b/src/config.ts',
      '--- a/src/config.ts',
      '+++ b/src/config.ts',
      `-${keyHdr}`,
      ` const safe = "ok";`,
      `+const leaked = "${ghToken}";`,
    ].join('\n');

    expect(findHighConfidenceSecretsInDiff(diff)).toEqual([
      { rule: 'github-classic-pat', file: 'src/config.ts' },
    ]);
  });

  it('findHighConfidenceSecretsInDiff_decodes_unicode_spaced_and_combined_merge_headers', () => {
    const googleSecret = buildSyntheticGoogleSecret();
    const ghToken = buildSyntheticGithubToken();
    // Octal C-quoted UTF-8 path `src/bí mật.ts` + space-suffixed `\t` path + `/dev/null` + combined diff lines.
    const diff = [
      'diff --git a/src/a.ts b/src/a.ts',
      '+++ b/src/a.ts',
      ' context only',
      'diff --git "a/src/b\\303\\255 m\\341\\272\\255t.ts" "b/src/b\\303\\255 m\\341\\272\\255t.ts"',
      '+++ "b/src/b\\303\\255 m\\341\\272\\255t.ts"\t',
      `++export const g = "${googleSecret}";`,
      '+++ /dev/null',
      '-removed',
      'diff --git a/src/space file.ts b/src/space file.ts',
      '+++ b/src/space file.ts\t',
      ` +export const p = "${ghToken}";`,
    ].join('\n');

    expect(findHighConfidenceSecretsInDiff(diff)).toEqual([
      { rule: 'google-oauth-client-secret', file: 'src/bí mật.ts' },
      { rule: 'github-classic-pat', file: 'src/space file.ts' },
    ]);
  });

  it('detectGitleaksBinary_supports_override_and_runPreCommit_enforces_gitleaks_failure_and_require_flag', async () => {
    const proc = getNodeProcess();
    const repo = await createTempHookRepo();
    try {
      expect(detectGitleaksBinary({ ASH_GITLEAKS_BIN: '/custom/bin/gitleaks' })).toBe(
        '/custom/bin/gitleaks',
      );

      // 1. Failing Gitleaks binary override triggers fail-closed pre-commit rejection.
      const failOut: string[] = [];
      const failErr: string[] = [];
      const failCode = runPreCommit({
        cwd: repo.workDir,
        env: { ...proc.env, ASH_GITLEAKS_BIN: proc.execPath },
        stdout: { write: (c: string) => failOut.push(c) },
        stderr: { write: (c: string) => failErr.push(c) },
      });
      expect(failCode).toBe(1);
      expect(failErr.join('')).toContain('[gitleaks] staged diff failed');

      // 2. When ASH_REQUIRE_GITLEAKS=1 and PATH has no gitleaks (only git & node), fail closed.
      const pathMod = await loadBuiltin('path');
      const cp = await loadBuiltin('child_process');
      const gitWhich = cp.spawnSync(
        proc.platform === 'win32' ? 'where.exe' : 'which',
        ['git'],
        { encoding: 'utf8' },
      );
      const gitDir = pathMod.dirname((gitWhich.stdout ?? '').trim().split(/\r?\n/)[0]);
      const isolatedEnv: Record<string, string | undefined> = {
        ...proc.env,
        PATH: gitDir,
        ASH_REQUIRE_GITLEAKS: '1',
      };
      delete isolatedEnv.ASH_GITLEAKS_BIN;
      if (detectGitleaksBinary(isolatedEnv) === null) {
        const reqOut: string[] = [];
        const reqErr: string[] = [];
        const reqCode = runPreCommit({
          cwd: repo.workDir,
          env: isolatedEnv,
          stdout: { write: (c: string) => reqOut.push(c) },
          stderr: { write: (c: string) => reqErr.push(c) },
        });
        expect(reqCode).toBe(1);
        expect(reqErr.join('')).toContain('ASH_REQUIRE_GITLEAKS=1');
      }
    } finally {
      repo.cleanup();
    }
  }, 30_000);
});

describe('local Git hooks integration in isolated temp repository & bare remote', () => {
  it(
    'allows_valid_commits_from_subdirectory_with_unicode_spaces_and_historical_qa_untouched',
    async () => {
      const repo = await createTempHookRepo();
      try {
        expect(repo.runGit(['checkout', '-b', 'feat/valid-unicode']).status).toBe(0);

        repo.writeRel('.env.example', 'ASH_GOOGLE_DESKTOP_CLIENT_ID=\n');
        repo.writeRel(
          'docs/Ghi chú học tập/bài ôn tập 1.md',
          '# Tài liệu hợp lệ\nNội dung tiếng Việt không chứa bí mật.\n',
        );
        repo.writeRel('src/assets/app_banner.png', new Uint8Array(128));

        // Unstaged large file inside gitignored/untracked folder should NOT interfere with commit.
        repo.writeRel('artifacts/local_qa_ignore.png', new Uint8Array(4096));

        expect(
          repo.runGit([
            'add',
            '--',
            '.env.example',
            'docs/Ghi chú học tập/bài ôn tập 1.md',
            'src/assets/app_banner.png',
          ]).status,
        ).toBe(0);

        // Run commit from subdirectory `src` to verify REPO_ROOT resolution.
        const commitRes = repo.runGit(['commit', '-m', 'docs: add Vietnamese notes'], 'src');
        expect(commitRes.status, `${commitRes.stdout}\n${commitRes.stderr}`).toBe(0);

        const pushRes = repo.runGit(['push', '-u', 'origin', 'feat/valid-unicode'], 'src');
        expect(pushRes.status, `${pushRes.stdout}\n${pushRes.stderr}`).toBe(0);
      } finally {
        repo.cleanup();
      }
    },
    60_000,
  );

  it(
    'pre_commit_blocks_forbidden_secrets_data_keystore_and_new_qa_artifacts_with_unicode_spaces',
    async () => {
      const repo = await createTempHookRepo();
      try {
        expect(repo.runGit(['checkout', '-b', 'feat/bad-staged']).status).toBe(0);

        const cases: Array<{ path: string; content: string | Uint8Array; tag: string }> = [
          {
            path: 'data/library/books/Giáo trình GMHS (9e).pdf',
            content: 'dummy-pdf',
            tag: 'production-data-dir',
          },
          { path: '.env.local', content: 'CLIENT_SECRET=dummy\n', tag: 'env-secret-file' },
          {
            path: 'src-tauri/gen/android/keystore.properties',
            content: 'storePassword=dummy\n',
            tag: 'android-keystore-properties',
          },
          {
            path: 'src-tauri/gen/android/release-upload.jks',
            content: new Uint8Array([1, 2, 3, 4]),
            tag: 'android-keystore-binary',
          },
          {
            path: 'docs/Bằng chứng QA/ảnh chụp 1.png',
            content: new Uint8Array([137, 80, 78, 71]),
            tag: 'disallowed-screenshot-artifact',
          },
          {
            path: 'qa/recording 1.wav',
            content: new Uint8Array([82, 73, 70, 70]),
            tag: 'forbidden-qa-or-binary-artifact',
          },
          {
            path: 'qa/large dump.json',
            content: 'x'.repeat(MAX_QA_TEXT_DUMP_BYTES + 16),
            tag: 'oversized-qa-dump',
          },
          {
            path: 'artifacts/run report.txt',
            content: 'qa report\n',
            tag: 'qa-artifacts-dir',
          },
          {
            path: 'src/leaked key.ts',
            content: `export const k = "${buildSyntheticGoogleSecret()}";\n`,
            tag: 'google-oauth-client-secret',
          },
        ];

        for (const item of cases) {
          repo.writeRel(item.path, item.content);
          expect(repo.runGit(['add', '--', item.path]).status).toBe(0);
          const commitRes = repo.runGit(['commit', '-m', `test: block ${item.tag}`]);
          expect(commitRes.status, `Expected commit block for ${item.path}`).not.toBe(0);
          expect(commitRes.stderr).toContain(item.tag);
          expect(repo.runGit(['reset', 'HEAD', '--', item.path]).status).toBe(0);
        }
      } finally {
        repo.cleanup();
      }
    },
    60_000,
  );

  it(
    'pre_commit_evaluates_staged_index_blobs_independently_of_unstaged_working_tree_edits',
    async () => {
      const repo = await createTempHookRepo();
      try {
        expect(repo.runGit(['checkout', '-b', 'feat/staged-vs-unstaged']).status).toBe(0);

        // Part A: Stage clean small JSON, then write oversized/secret unstaged edits on disk -> PASS.
        repo.writeRel('src/notes data.json', '{"ok":true}\n');
        expect(repo.runGit(['add', '--', 'src/notes data.json']).status).toBe(0);
        repo.writeRel('src/notes data.json', 'x'.repeat(MAX_QA_TEXT_DUMP_BYTES + 256));
        repo.writeRel('.env.local', 'UNSTAGED_SECRET=1\n');
        repo.writeRel('src/unstaged leak.ts', `const t = "${buildSyntheticGithubToken()}";\n`);

        const cleanCommitRes = repo.runGit(['commit', '-m', 'feat: commit staged clean blob']);
        expect(
          cleanCommitRes.status,
          `${cleanCommitRes.stdout}\n${cleanCommitRes.stderr}`,
        ).toBe(0);

        // Part B: Stage secret on index, overwrite working tree cleanly without re-staging -> BLOCK.
        repo.writeRel('src/leak staged.ts', `export const s = "${buildSyntheticPrivateKeyHeader()}";\n`);
        expect(repo.runGit(['add', '--', 'src/leak staged.ts']).status).toBe(0);
        repo.writeRel('src/leak staged.ts', 'export const s = "cleaned-on-disk-only";\n');

        const blockedRes = repo.runGit(['commit', '-m', 'feat: staged leak only']);
        expect(blockedRes.status).not.toBe(0);
        expect(blockedRes.stderr).toContain('private-key-header');
      } finally {
        repo.cleanup();
      }
    },
    60_000,
  );

  it(
    'pre_push_blocks_direct_push_to_main_from_main_and_from_feature_branch_refspecs',
    async () => {
      const repo = await createTempHookRepo();
      try {
        // 1. Direct push while checked out on main.
        repo.writeRel('docs/direct main.md', 'direct edit\n');
        expect(repo.runGit(['add', '--', 'docs/direct main.md']).status).toBe(0);
        expect(repo.runGit(['commit', '-m', 'docs: local commit on main']).status).toBe(0);

        const pushOnMain = repo.runGit(['push', 'origin', 'main']);
        expect(pushOnMain.status).not.toBe(0);
        expect(pushOnMain.stderr).toContain('refs/heads/main');

        // Reset local main back to origin/main and switch to a feature branch.
        expect(repo.runGit(['reset', '--hard', 'origin/main']).status).toBe(0);
        expect(repo.runGit(['checkout', '-b', 'feat/sneaky']).status).toBe(0);
        repo.writeRel('docs/feature note.md', 'valid feature note\n');
        expect(repo.runGit(['add', '--', 'docs/feature note.md']).status).toBe(0);
        expect(repo.runGit(['commit', '-m', 'docs: feature commit']).status).toBe(0);

        // 2. Push refspec targeting remote main while checked out on feat/sneaky.
        const refspecMain = repo.runGit(['push', 'origin', 'feat/sneaky:main']);
        expect(refspecMain.status).not.toBe(0);
        expect(refspecMain.stderr).toContain('refs/heads/main');

        const headToMain = repo.runGit(['push', 'origin', 'HEAD:refs/heads/main']);
        expect(headToMain.status).not.toBe(0);
        expect(headToMain.stderr).toContain('refs/heads/main');

        // 3. Pushing the feature branch to its own remote branch succeeds.
        const validPush = repo.runGit(['push', '-u', 'origin', 'feat/sneaky']);
        expect(validPush.status, `${validPush.stdout}\n${validPush.stderr}`).toBe(0);
      } finally {
        repo.cleanup();
      }
    },
    60_000,
  );

  it(
    'pre_push_inspects_actual_pushed_commits_catching_no_verify_bypass_even_if_deleted_later',
    async () => {
      const repo = await createTempHookRepo();
      try {
        expect(repo.runGit(['checkout', '-b', 'feat/bypass-history']).status).toBe(0);

        // Commit 1 bypasses pre-commit using --no-verify and introduces a forbidden file + secret.
        repo.writeRel('.env.local', `SECRET=${buildSyntheticGithubToken()}\n`);
        repo.writeRel('src/history leak.ts', `export const k = "${buildSyntheticGithubToken()}";\n`);
        expect(repo.runGit(['add', '--', '.env.local', 'src/history leak.ts']).status).toBe(0);
        expect(
          repo.runGit(['commit', '--no-verify', '-m', 'chore: bypassed pre-commit']).status,
        ).toBe(0);

        // Commit 2 removes both files so HEAD tree looks clean!
        expect(repo.runGit(['rm', '--', '.env.local', 'src/history leak.ts']).status).toBe(0);
        repo.writeRel('src/clean.ts', 'export const ok = true;\n');
        expect(repo.runGit(['add', '--', 'src/clean.ts']).status).toBe(0);
        expect(repo.runGit(['commit', '-m', 'chore: clean up head']).status).toBe(0);

        const pushBypassRes = repo.runGit(['push', '-u', 'origin', 'feat/bypass-history']);
        expect(pushBypassRes.status).not.toBe(0);
        expect(pushBypassRes.stderr).toContain('.env.local');
        expect(pushBypassRes.stderr).toContain('github-classic-pat');
      } finally {
        repo.cleanup();
      }
    },
    60_000,
  );

  it(
    'pre_push_inspects_merge_commits_blocking_evil_merges_while_allowing_clean_merges',
    async () => {
      const repo = await createTempHookRepo();
      try {
        // Base side branch `feat/merge-right` modifying src/shared.ts cleanly.
        expect(repo.runGit(['checkout', '-b', 'feat/merge-right']).status).toBe(0);
        repo.writeRel('src/shared.ts', 'export const side = "right";\n');
        expect(repo.runGit(['add', '--', 'src/shared.ts']).status).toBe(0);
        expect(repo.runGit(['commit', '-m', 'feat: side right']).status).toBe(0);

        // Main-derived branch `feat/clean-merge` merges cleanly with no evil resolution.
        expect(repo.runGit(['checkout', '-b', 'feat/clean-merge', 'main']).status).toBe(0);
        repo.writeRel('src/left.ts', 'export const left = true;\n');
        expect(repo.runGit(['add', '--', 'src/left.ts']).status).toBe(0);
        expect(repo.runGit(['commit', '-m', 'feat: left clean']).status).toBe(0);
        expect(repo.runGit(['merge', '--no-ff', 'feat/merge-right', '-m', 'merge: clean']).status).toBe(0);
        const cleanMergePush = repo.runGit(['push', '-u', 'origin', 'feat/clean-merge']);
        expect(cleanMergePush.status, `${cleanMergePush.stdout}\n${cleanMergePush.stderr}`).toBe(0);

        // Evil merge branch `feat/evil-merge`: creates merge commit introducing QA screenshot + secret.
        expect(repo.runGit(['checkout', '-b', 'feat/evil-merge', 'main']).status).toBe(0);
        repo.writeRel('src/shared.ts', 'export const side = "left";\n');
        expect(repo.runGit(['add', '--', 'src/shared.ts']).status).toBe(0);
        expect(repo.runGit(['commit', '-m', 'feat: side left']).status).toBe(0);

        // Expect conflict on src/shared.ts, resolve with synthetic secret + QA PNG, bypass commit hook.
        repo.runGit(['merge', '--no-ff', '--no-commit', 'feat/merge-right']);
        repo.writeRel(
          'src/shared.ts',
          `export const leaked = "${buildSyntheticGoogleSecret()}";\n`,
        );
        repo.writeRel('docs/Bằng chứng QA/merge evil.png', new Uint8Array([137, 80, 78, 71]));
        expect(
          repo.runGit(['add', '--', 'src/shared.ts', 'docs/Bằng chứng QA/merge evil.png']).status,
        ).toBe(0);
        expect(
          repo.runGit(['commit', '--no-verify', '-m', 'merge: evil conflict resolution']).status,
        ).toBe(0);

        const evilPushRes = repo.runGit(['push', '-u', 'origin', 'feat/evil-merge']);
        expect(evilPushRes.status).not.toBe(0);
        expect(evilPushRes.stderr).toContain('docs/Bằng chứng QA/merge evil.png');
        expect(evilPushRes.stderr).toContain('disallowed-screenshot-artifact');
        expect(evilPushRes.stderr).toContain('src/shared.ts');
        expect(evilPushRes.stderr).toContain('google-oauth-client-secret');
      } finally {
        repo.cleanup();
      }
    },
    60_000,
  );

  it(
    'pre_push_queries_actual_target_remote_not_blind_remotes_or_stale_tracking_refs',
    async () => {
      const repo = await createTempHookRepo();
      const cp = await loadBuiltin('child_process');
      const fs = await loadBuiltin('fs');
      const path = await loadBuiltin('path');
      try {
        // Seed a second bare remote (`mirror`) with main only, plus a brand-new empty bare remote.
        const mirrorDir = path.join(repo.rootDir, 'mirror.git');
        const emptyMirrorDir = path.join(repo.rootDir, 'empty-mirror.git');
        fs.mkdirSync(mirrorDir, { recursive: true });
        fs.mkdirSync(emptyMirrorDir, { recursive: true });
        expect(
          cp.spawnSync('git', ['init', '--bare', '--initial-branch=main'], {
            cwd: mirrorDir,
            encoding: 'utf8',
          }).status,
        ).toBe(0);
        expect(
          cp.spawnSync('git', ['init', '--bare', '--initial-branch=main'], {
            cwd: emptyMirrorDir,
            encoding: 'utf8',
          }).status,
        ).toBe(0);
        expect(repo.runGit(['remote', 'add', 'mirror', mirrorDir]).status).toBe(0);
        expect(repo.runGit(['remote', 'add', 'empty-mirror', emptyMirrorDir]).status).toBe(0);
        // Bypass local main-push guard when seeding initial baseline to the second bare remote.
        expect(repo.runGit(['push', '--no-verify', 'mirror', 'main']).status).toBe(0);

        // Sub-case A: Secret + disallowed PNG bypassed to `origin`, so local refs/remotes/origin/* has it.
        expect(repo.runGit(['checkout', '-b', 'feat/bad-on-origin', 'main']).status).toBe(0);
        repo.writeRel('src/origin only leak.ts', `export const k = "${buildSyntheticGoogleSecret()}";\n`);
        repo.writeRel('docs/Bằng chứng QA/origin shot.png', new Uint8Array([137, 80, 78, 71]));
        expect(
          repo.runGit(['add', '--', 'src/origin only leak.ts', 'docs/Bằng chứng QA/origin shot.png'])
            .status,
        ).toBe(0);
        expect(repo.runGit(['commit', '--no-verify', '-m', 'chore: bypassed to origin']).status).toBe(0);
        expect(
          repo.runGit(['push', '--no-verify', '-u', 'origin', 'feat/bad-on-origin']).status,
        ).toBe(0);
        expect(repo.runGit(['show-ref', '--verify', 'refs/remotes/origin/feat/bad-on-origin']).status).toBe(
          0,
        );

        // Pushing that commit to `mirror` MUST STILL BE BLOCKED (not excluded via refs/remotes/origin/*).
        expect(repo.runGit(['branch', 'feat/push-to-mirror', 'feat/bad-on-origin']).status).toBe(0);
        const mirrorPushRes = repo.runGit(['push', 'mirror', 'feat/push-to-mirror']);
        expect(mirrorPushRes.status).not.toBe(0);
        expect(mirrorPushRes.stderr).toContain('src/origin only leak.ts');
        expect(mirrorPushRes.stderr).toContain('google-oauth-client-secret');
        expect(mirrorPushRes.stderr).toContain('docs/Bằng chứng QA/origin shot.png');
        expect(mirrorPushRes.stderr).toContain('disallowed-screenshot-artifact');

        // Sub-case B: Delete ref on bare `origin` directly without fetching locally (stale remote-tracking ref).
        expect(
          cp.spawnSync('git', ['--git-dir', repo.remoteDir, 'update-ref', '-d', 'refs/heads/feat/bad-on-origin'], {
            encoding: 'utf8',
          }).status,
        ).toBe(0);
        expect(repo.runGit(['show-ref', '--verify', 'refs/remotes/origin/feat/bad-on-origin']).status).toBe(
          0,
        );
        expect(repo.runGit(['branch', 'feat/stale-repush', 'feat/bad-on-origin']).status).toBe(0);
        const staleOriginPush = repo.runGit(['push', 'origin', 'feat/stale-repush']);
        expect(staleOriginPush.status).not.toBe(0);
        expect(staleOriginPush.stderr).toContain('src/origin only leak.ts');
        expect(staleOriginPush.stderr).toContain('google-oauth-client-secret');
        expect(staleOriginPush.stderr).toContain('docs/Bằng chứng QA/origin shot.png');
        expect(staleOriginPush.stderr).toContain('disallowed-screenshot-artifact');

        // Sub-case C: Clean feature branch pushed to an EMPTY bare remote passes even though
        // full history contains baseline approved `docs/design/ui-v2.1/legacy shot.png`.
        expect(repo.runGit(['checkout', '-b', 'feat/clean-full-history', 'main']).status).toBe(0);
        repo.writeRel('src/clean feature.ts', 'export const clean = true;\n');
        expect(repo.runGit(['add', '--', 'src/clean feature.ts']).status).toBe(0);
        expect(repo.runGit(['commit', '-m', 'feat: clean change on empty mirror']).status).toBe(0);
        const emptyMirrorPush = repo.runGit(['push', 'empty-mirror', 'feat/clean-full-history']);
        expect(
          emptyMirrorPush.status,
          `${emptyMirrorPush.stdout}\n${emptyMirrorPush.stderr}`,
        ).toBe(0);
      } finally {
        repo.cleanup();
      }
    },
    60_000,
  );

  it(
    'pre_push_inspects_each_merge_parent_catching_inherited_violations_while_preserving_approved_historical_qa_blobs',
    async () => {
      const repo = await createTempHookRepo();
      try {
        // Parent branch already pushed to `origin` (simulating historical bypass branch).
        expect(repo.runGit(['checkout', '-b', 'feat/bad-parent', 'main']).status).toBe(0);
        repo.writeRel('src/inherited secret.ts', `export const secret = "${buildSyntheticGoogleSecret()}";\n`);
        repo.writeRel('docs/Bằng chứng QA/inherited shot.png', new Uint8Array([137, 80, 78, 71]));
        expect(
          repo.runGit(['add', '--', 'src/inherited secret.ts', 'docs/Bằng chứng QA/inherited shot.png'])
            .status,
        ).toBe(0);
        expect(repo.runGit(['commit', '--no-verify', '-m', 'chore: bad parent commit']).status).toBe(0);
        expect(repo.runGit(['push', '--no-verify', '-u', 'origin', 'feat/bad-parent']).status).toBe(0);

        // Sub-case A: Clean consumer branch cleanly merges `feat/bad-parent` (inherited from 2nd parent).
        expect(repo.runGit(['checkout', '-b', 'feat/merge-consumer', 'main']).status).toBe(0);
        repo.writeRel('src/consumer.ts', 'export const consumer = 1;\n');
        expect(repo.runGit(['add', '--', 'src/consumer.ts']).status).toBe(0);
        expect(repo.runGit(['commit', '-m', 'feat: clean consumer commit']).status).toBe(0);
        expect(
          repo.runGit(['merge', '--no-ff', '--no-verify', 'feat/bad-parent', '-m', 'merge: inherit bad'])
            .status,
        ).toBe(0);
        const inheritedPush = repo.runGit(['push', '-u', 'origin', 'feat/merge-consumer']);
        expect(inheritedPush.status).not.toBe(0);
        expect(inheritedPush.stderr).toContain('src/inherited secret.ts');
        expect(inheritedPush.stderr).toContain('google-oauth-client-secret');
        expect(inheritedPush.stderr).toContain('docs/Bằng chứng QA/inherited shot.png');
        expect(inheritedPush.stderr).toContain('disallowed-screenshot-artifact');

        // Sub-case B: Reverse direction — branch from `feat/bad-parent` merges clean branch already on `origin`.
        expect(repo.runGit(['checkout', '-b', 'feat/clean-side', 'main']).status).toBe(0);
        repo.writeRel('src/clean-side.ts', 'export const side = true;\n');
        expect(repo.runGit(['add', '--', 'src/clean-side.ts']).status).toBe(0);
        expect(repo.runGit(['commit', '-m', 'feat: clean side branch']).status).toBe(0);
        expect(repo.runGit(['push', '-u', 'origin', 'feat/clean-side']).status).toBe(0);

        expect(repo.runGit(['checkout', '-b', 'feat/reverse-merge', 'feat/bad-parent']).status).toBe(0);
        expect(
          repo.runGit(['merge', '--no-ff', '--no-verify', 'feat/clean-side', '-m', 'merge: reverse side'])
            .status,
        ).toBe(0);
        const reversePush = repo.runGit(['push', '-u', 'origin', 'feat/reverse-merge']);
        expect(reversePush.status).not.toBe(0);
        expect(reversePush.stderr).toContain('src/inherited secret.ts');
        expect(reversePush.stderr).toContain('google-oauth-client-secret');
        expect(reversePush.stderr).toContain('docs/Bằng chứng QA/inherited shot.png');
        expect(reversePush.stderr).toContain('disallowed-screenshot-artifact');

        // Sub-case C: Approved historical QA artifact (`docs/design/ui-v2.1/legacy shot.png`) inherited via merge
        // MUST PASS, whereas new or modified files under `docs/design/ui-v2.1/` MUST BE BLOCKED.
        expect(repo.runGit(['checkout', '--orphan', 'feat/orphan-baseline']).status).toBe(0);
        expect(repo.runGit(['rm', '-rf', '--ignore-unmatch', '.']).status).toBe(0);
        repo.writeRel('docs/orphan note.md', '# Clean orphan branch\n');
        expect(repo.runGit(['add', '--', 'docs/orphan note.md']).status).toBe(0);
        expect(repo.runGit(['commit', '-m', 'docs: orphan root']).status).toBe(0);
        const orphanMergeRes = repo.runGit([
          'merge',
          '--allow-unrelated-histories',
          '--no-ff',
          'main',
          '-m',
          'merge: adopt baseline approved artifacts',
        ]);
        expect(orphanMergeRes.status, `${orphanMergeRes.stdout}\n${orphanMergeRes.stderr}`).toBe(0);
        const orphanPushRes = repo.runGit(['push', '-u', 'origin', 'feat/orphan-baseline']);
        expect(orphanPushRes.status, `${orphanPushRes.stdout}\n${orphanPushRes.stderr}`).toBe(0);

        // New file inside `docs/design/ui-v2.1/` MUST be blocked at pre-commit and pre-push.
        expect(repo.runGit(['checkout', '-b', 'feat/new-design-png', 'main']).status).toBe(0);
        repo.writeRel('docs/design/ui-v2.1/new unapproved.png', new Uint8Array([137, 80, 78, 71, 1, 2]));
        expect(repo.runGit(['add', '--', 'docs/design/ui-v2.1/new unapproved.png']).status).toBe(0);
        const newDesignCommit = repo.runGit(['commit', '-m', 'docs: new png in design dir']);
        expect(newDesignCommit.status).not.toBe(0);
        expect(newDesignCommit.stderr).toContain('disallowed-screenshot-artifact');
        expect(repo.runGit(['commit', '--no-verify', '-m', 'docs: bypass new design png']).status).toBe(0);
        const newDesignPush = repo.runGit(['push', '-u', 'origin', 'feat/new-design-png']);
        expect(newDesignPush.status).not.toBe(0);
        expect(newDesignPush.stderr).toContain('disallowed-screenshot-artifact');

        // Modified bytes of existing historical `docs/design/ui-v2.1/legacy shot.png` MUST be blocked.
        expect(repo.runGit(['checkout', '-b', 'feat/modified-legacy-png', 'main']).status).toBe(0);
        repo.writeRel(
          'docs/design/ui-v2.1/legacy shot.png',
          new Uint8Array([137, 80, 78, 71, 99, 99, 99, 99]),
        );
        expect(repo.runGit(['add', '--', 'docs/design/ui-v2.1/legacy shot.png']).status).toBe(0);
        const modLegacyCommit = repo.runGit(['commit', '-m', 'docs: modify legacy png']);
        expect(modLegacyCommit.status).not.toBe(0);
        expect(modLegacyCommit.stderr).toContain('disallowed-screenshot-artifact');
        expect(repo.runGit(['commit', '--no-verify', '-m', 'docs: bypass modify legacy png']).status).toBe(0);
        const modLegacyPush = repo.runGit(['push', '-u', 'origin', 'feat/modified-legacy-png']);
        expect(modLegacyPush.status).not.toBe(0);
        expect(modLegacyPush.stderr).toContain('disallowed-screenshot-artifact');
      } finally {
        repo.cleanup();
      }
    },
    60_000,
  );

  it(
    'gitattributes_preserves_lf_on_githooks_under_core_autocrlf_true_fresh_clone',
    async () => {
      const repo = await createTempHookRepo();
      const proc = getNodeProcess();
      const cp = await loadBuiltin('child_process');
      const fs = await loadBuiltin('fs');
      const path = await loadBuiltin('path');
      const freshDir = path.join(repo.rootDir, 'fresh-autocrlf');
      const childEnv = sanitizedChildEnv(proc.env, {
        ASH_HOOKS_SKIP_GITLEAKS: '1',
        GIT_TERMINAL_PROMPT: '0',
      });
      const runFresh = (args: string[], cwd = freshDir) =>
        cp.spawnSync('git', args, { cwd, env: childEnv, encoding: 'utf8' });

      try {
        const cloneRes = cp.spawnSync(
          'git',
          ['-c', 'core.autocrlf=true', 'clone', repo.remoteDir, freshDir],
          { cwd: repo.rootDir, env: childEnv, encoding: 'utf8' },
        );
        expect(cloneRes.status, `${cloneRes.stdout}\n${cloneRes.stderr}`).toBe(0);

        for (const hookName of ['pre-commit', 'pre-push']) {
          const hookBytes: Uint8Array = fs.readFileSync(path.join(freshDir, '.githooks', hookName));
          expect(hookBytes.includes(0x0d), `CR byte found in .githooks/${hookName}`).toBe(false);
          expect(hookBytes.includes(0x0a), `LF byte missing in .githooks/${hookName}`).toBe(true);
        }

        const eolRes = runFresh(['ls-files', '--eol', '--', '.githooks']);
        expect(eolRes.status).toBe(0);
        const eolLines = (eolRes.stdout ?? '').trim().split(/\r?\n/);
        expect(eolLines).toHaveLength(2);
        for (const line of eolLines) {
          expect(line).toContain('i/lf');
          expect(line).toContain('w/lf');
          expect(line).toContain('attr/text eol=lf');
        }

        expect(runFresh(['config', '--local', 'user.name', 'Fresh Clone User']).status).toBe(0);
        expect(runFresh(['config', '--local', 'user.email', 'fresh@example.invalid']).status).toBe(0);
        expect(runFresh(['config', '--local', 'core.autocrlf', 'true']).status).toBe(0);
        expect(runFresh(['config', '--local', 'core.hooksPath', '.githooks']).status).toBe(0);
        expect(runFresh(['checkout', '-b', 'feat/autocrlf-ok']).status).toBe(0);

        fs.writeFileSync(path.join(freshDir, 'src', 'ok.ts'), 'export const lf = true;\r\n');
        expect(runFresh(['add', '--', 'src/ok.ts']).status).toBe(0);
        const validCommit = runFresh(['commit', '-m', 'feat: commit under autocrlf']);
        expect(validCommit.status, `${validCommit.stdout}\n${validCommit.stderr}`).toBe(0);

        fs.writeFileSync(path.join(freshDir, '.env.local'), 'SECRET=blocked\n');
        expect(runFresh(['add', '--', '.env.local']).status).toBe(0);
        const blockedCommit = runFresh(['commit', '-m', 'chore: blocked env']);
        expect(blockedCommit.status).not.toBe(0);
        expect(blockedCommit.stderr).toContain('env-secret-file');
        expect(runFresh(['reset', 'HEAD', '--', '.env.local']).status).toBe(0);

        const pushRes = runFresh(['push', '-u', 'origin', 'feat/autocrlf-ok']);
        expect(pushRes.status, `${pushRes.stdout}\n${pushRes.stderr}`).toBe(0);
      } finally {
        repo.cleanup();
      }
    },
    60_000,
  );

  it(
    'manage_git_hooks_ps1_preserves_existing_config_verifies_effective_state_and_rolls_back_safely',
    async () => {
      const repo = await createTempHookRepo();
      const proc = getNodeProcess();
      const cp = await loadBuiltin('child_process');
      const fs = await loadBuiltin('fs');
      const os = await loadBuiltin('os');
      const path = await loadBuiltin('path');

      const sourceRoot = path.resolve(proc.cwd());
      const psScript = path.join(sourceRoot, 'scripts', 'manage-git-hooks.ps1');
      const psCandidates = proc.platform === 'win32' ? ['powershell.exe', 'pwsh'] : ['pwsh'];
      const psExe = psCandidates.find(
        (candidate) =>
          cp.spawnSync(candidate, ['-NoLogo', '-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], {
            encoding: 'utf8',
          }).status === 0,
      );
      expect(psExe, 'PowerShell 5.1 / pwsh runtime is required to test manage-git-hooks.ps1').toBeTruthy();

      const globalConfigFile = path.join(repo.rootDir, 'isolated-global.gitconfig');
      fs.writeFileSync(globalConfigFile, '');
      const psEnv = sanitizedChildEnv(proc.env, {
        ASH_HOOKS_SKIP_GITLEAKS: '1',
        GIT_CONFIG_GLOBAL: globalConfigFile,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_TERMINAL_PROMPT: '0',
      });
      const runPs = (cwd: string, scriptArgs: string[]) => {
        const args = ['-NoLogo', '-NoProfile'];
        if (proc.platform === 'win32' && psExe?.toLowerCase().includes('powershell')) {
          args.push('-ExecutionPolicy', 'Bypass');
        }
        args.push('-File', psScript, ...scriptArgs);
        const res = cp.spawnSync(psExe!, args, {
          cwd,
          env: psEnv,
          encoding: 'utf8',
        });
        return {
          status: res.status,
          stdout: res.stdout ?? '',
          stderr: res.stderr ?? '',
        };
      };
      const readGitConfig = (args: string[]) =>
        cp.spawnSync('git', args, { cwd: repo.workDir, env: psEnv, encoding: 'utf8' });

      try {
        // Start from clean local hooksPath unset state.
        expect(readGitConfig(['config', '--local', '--unset-all', 'core.hooksPath']).status).toBe(0);

        // 1. Fresh install -> status -> rollback -> status.
        const freshStatus = runPs(repo.workDir, ['-Action', 'status']);
        expect(freshStatus.status).toBe(0);
        expect(freshStatus.stdout).toContain('HOOKS_ACTIVE=False');

        const freshInstall = runPs(repo.workDir, ['-Action', 'install']);
        expect(freshInstall.status, `${freshInstall.stdout}\n${freshInstall.stderr}`).toBe(0);
        expect(freshInstall.stdout).toContain('HOOKS_INSTALL_PASS=True');
        expect(freshInstall.stdout).toContain('effectiveScope=local');

        const activeStatus = runPs(repo.workDir, ['-Action', 'status']);
        expect(activeStatus.status).toBe(0);
        expect(activeStatus.stdout).toContain('HOOKS_ACTIVE=True');
        expect(activeStatus.stdout).toContain('managed=True');

        const freshRollback = runPs(repo.workDir, ['-Action', 'rollback']);
        expect(freshRollback.status, `${freshRollback.stdout}\n${freshRollback.stderr}`).toBe(0);
        expect(freshRollback.stdout).toContain('HOOKS_ROLLBACK_PASS=True');
        expect(freshRollback.stdout).toContain('active=False');
        expect(readGitConfig(['config', '--local', '--get', 'core.hooksPath']).status).not.toBe(0);

        // 2. Existing custom local `core.hooksPath`: protect without -Force, preserve & restore with -Force.
        const customHooksDir = path.join(repo.workDir, 'custom-hooks');
        fs.mkdirSync(customHooksDir, { recursive: true });
        expect(readGitConfig(['config', '--local', 'core.hooksPath', 'custom-hooks']).status).toBe(0);

        const unforcedInstall = runPs(repo.workDir, ['-Action', 'install']);
        expect(unforcedInstall.status).not.toBe(0);
        expect(readGitConfig(['config', '--local', '--get', 'core.hooksPath']).stdout.trim()).toBe(
          'custom-hooks',
        );

        const unsafeRollback = runPs(repo.workDir, ['-Action', 'rollback']);
        expect(unsafeRollback.status).not.toBe(0);
        expect(readGitConfig(['config', '--local', '--get', 'core.hooksPath']).stdout.trim()).toBe(
          'custom-hooks',
        );

        const forcedInstall = runPs(repo.workDir, ['-Action', 'install', '-Force']);
        expect(forcedInstall.status, `${forcedInstall.stdout}\n${forcedInstall.stderr}`).toBe(0);
        expect(forcedInstall.stdout).toContain('HOOKS_INSTALL_PASS=True');
        expect(forcedInstall.stdout).toContain('preservedPreviousLocal=True');
        expect(readGitConfig(['config', '--local', '--get', 'core.hooksPath']).stdout.trim()).toBe('.githooks');
        expect(readGitConfig(['config', '--local', '--get', 'ash.hooksPreviousLocalPath']).stdout.trim()).toBe(
          'custom-hooks',
        );

        // Idempotent second install -Force MUST keep original `custom-hooks` backup.
        const secondInstall = runPs(repo.workDir, ['-Action', 'install', '-Force']);
        expect(secondInstall.status, `${secondInstall.stdout}\n${secondInstall.stderr}`).toBe(0);
        expect(secondInstall.stdout).toContain('status=already-active');
        expect(readGitConfig(['config', '--local', '--get', 'ash.hooksPreviousLocalPath']).stdout.trim()).toBe(
          'custom-hooks',
        );

        const restoreRollback = runPs(repo.workDir, ['-Action', 'rollback']);
        expect(restoreRollback.status, `${restoreRollback.stdout}\n${restoreRollback.stderr}`).toBe(0);
        expect(restoreRollback.stdout).toContain('restoredPreviousLocal=True');
        expect(readGitConfig(['config', '--local', '--get', 'core.hooksPath']).stdout.trim()).toBe(
          'custom-hooks',
        );
        expect(readGitConfig(['config', '--local', '--get', 'ash.hooksManaged']).status).not.toBe(0);
        expect(readGitConfig(['config', '--local', '--unset-all', 'core.hooksPath']).status).toBe(0);

        // 3. Global core.hooksPath: detected via effective scope, guarded unless -Force, restored on rollback.
        const globalHooksDir = path.join(repo.rootDir, 'global-hooks');
        fs.mkdirSync(globalHooksDir, { recursive: true });
        expect(
          readGitConfig(['config', '--global', 'core.hooksPath', globalHooksDir]).status,
        ).toBe(0);

        const globalStatus = runPs(repo.workDir, ['-Action', 'status']);
        expect(globalStatus.status).toBe(0);
        expect(globalStatus.stdout).toContain('HOOKS_ACTIVE=False');
        expect(globalStatus.stdout).toContain("HOOKS_EFFECTIVE_SCOPE='global'");

        expect(runPs(repo.workDir, ['-Action', 'install']).status).not.toBe(0);
        expect(readGitConfig(['config', '--local', '--get', 'core.hooksPath']).status).not.toBe(0);

        const shadowGlobalInstall = runPs(repo.workDir, ['-Action', 'install', '-Force']);
        expect(
          shadowGlobalInstall.status,
          `${shadowGlobalInstall.stdout}\n${shadowGlobalInstall.stderr}`,
        ).toBe(0);
        expect(shadowGlobalInstall.stdout).toContain('preservedPreviousLocal=False');

        const shadowedStatus = runPs(repo.workDir, ['-Action', 'status']);
        expect(shadowedStatus.stdout).toContain('HOOKS_ACTIVE=True');
        expect(shadowedStatus.stdout).toContain("HOOKS_EFFECTIVE_SCOPE='local'");

        const globalRollback = runPs(repo.workDir, ['-Action', 'rollback']);
        expect(globalRollback.status, `${globalRollback.stdout}\n${globalRollback.stderr}`).toBe(0);
        expect(globalRollback.stdout).toContain('restoredPreviousLocal=False');
        expect(globalRollback.stdout).toContain("effectiveScope='global'");
        expect(readGitConfig(['config', '--global', '--unset-all', 'core.hooksPath']).status).toBe(0);

        // 4. Worktree config override (`extensions.worktreeConfig=true`): detected & refuses misleading install.
        const wtHooksDir = path.join(repo.rootDir, 'wt-hooks');
        fs.mkdirSync(wtHooksDir, { recursive: true });
        expect(readGitConfig(['config', '--local', 'extensions.worktreeConfig', 'true']).status).toBe(0);
        expect(readGitConfig(['config', '--worktree', 'core.hooksPath', wtHooksDir]).status).toBe(0);

        const wtStatus = runPs(repo.workDir, ['-Action', 'status']);
        expect(wtStatus.status).toBe(0);
        expect(wtStatus.stdout).toContain('HOOKS_ACTIVE=False');
        expect(wtStatus.stdout).toContain("HOOKS_EFFECTIVE_SCOPE='worktree'");

        const wtInstall = runPs(repo.workDir, ['-Action', 'install', '-Force']);
        expect(wtInstall.status).not.toBe(0);
        expect(wtInstall.stdout + wtInstall.stderr).toContain('worktree');
        expect(readGitConfig(['config', '--local', '--get', 'core.hooksPath']).status).not.toBe(0);

        // 5. Outside Git repo fails cleanly.
        const outsideRes = runPs(os.tmpdir(), ['-Action', 'status']);
        expect(outsideRes.status).not.toBe(0);
      } finally {
        repo.cleanup();
      }
    },
    60_000,
  );
});
