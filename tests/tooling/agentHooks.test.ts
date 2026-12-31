import { describe, expect, it } from 'vitest';
import {
  buildSessionStartResult,
  evaluatePreToolUse,
  extractCandidateCommands,
  extractCandidatePaths,
  formatCodexPreToolUseResult,
  normalizeCandidatePath,
  runAgentHooksCli,
} from '../../scripts/agent-hooks.mjs';

interface NodeProcessLike {
  cwd: () => string;
  platform: string;
  env: Record<string, string | undefined>;
}

const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);

const MAX_SESSION_START_TIMEOUT_SEC = 10;

function resolveSessionStartTimeoutMs(hooksConfig: unknown): number {
  if (typeof hooksConfig !== 'object' || hooksConfig === null || Array.isArray(hooksConfig)) {
    throw new Error('Invalid .agents/hooks.json config: expected a top-level object.');
  }
  const sessionGroup = (hooksConfig as Record<string, unknown>)['ash-session-start'];
  if (typeof sessionGroup !== 'object' || sessionGroup === null || Array.isArray(sessionGroup)) {
    throw new Error('Invalid .agents/hooks.json config: missing "ash-session-start" entry.');
  }
  const sessionStartEntries = (sessionGroup as Record<string, unknown>).SessionStart;
  if (!Array.isArray(sessionStartEntries) || sessionStartEntries.length === 0) {
    throw new Error(
      'Invalid .agents/hooks.json config: missing "ash-session-start.SessionStart[0]".',
    );
  }
  const firstHook = sessionStartEntries[0];
  if (typeof firstHook !== 'object' || firstHook === null || Array.isArray(firstHook)) {
    throw new Error('Invalid .agents/hooks.json config: invalid SessionStart[0] hook entry.');
  }
  const timeoutSec = (firstHook as Record<string, unknown>).timeout;
  if (
    typeof timeoutSec !== 'number' ||
    !Number.isFinite(timeoutSec) ||
    timeoutSec <= 0 ||
    timeoutSec > MAX_SESSION_START_TIMEOUT_SEC
  ) {
    throw new Error(
      `Invalid SessionStart timeout in .agents/hooks.json: expected finite number > 0 and <= ${MAX_SESSION_START_TIMEOUT_SEC}s, got ${String(timeoutSec)}.`,
    );
  }
  return timeoutSec * 1000;
}

function getNodeProcess(): NodeProcessLike {
  const proc = (globalThis as unknown as { process?: NodeProcessLike }).process;
  if (!proc) {
    throw new Error('Node process runtime is required for agentHooks tests.');
  }
  return proc;
}

describe('scripts/agent-hooks PreToolUse policy & path normalization', () => {
  it('normalizeCandidatePath_resolves_windows_and_unix_repo_paths', () => {
    expect(
      normalizeCandidatePath(
        'D:\\Dev\\anesthesia-study-hub-rs\\src-tauri\\gen\\android\\keystore.properties',
        'd:/Dev/anesthesia-study-hub-rs',
      ),
    ).toBe('src-tauri/gen/android/keystore.properties');

    expect(
      normalizeCandidatePath(
        'd:/Dev/anesthesia-study-hub-rs/data/db/anesthesia.sqlite',
        'D:\\Dev\\anesthesia-study-hub-rs',
      ),
    ).toBe('data/db/anesthesia.sqlite');

    expect(normalizeCandidatePath('./.env.example', 'd:/Dev/anesthesia-study-hub-rs')).toBe(
      '.env.example',
    );

    expect(
      normalizeCandidatePath(
        'd:\\Dev\\anesthesia-study-hub-rs\\docs\\..\\data\\secrets\\oauth.bin',
        'd:\\Dev\\anesthesia-study-hub-rs',
      ),
    ).toBe('data/secrets/oauth.bin');

    expect(
      normalizeCandidatePath(
        '../data/secrets',
        'd:\\Dev\\anesthesia-study-hub-rs',
        'd:\\Dev\\anesthesia-study-hub-rs\\docs',
      ),
    ).toBe('data/secrets');

    expect(normalizeCandidatePath('file:///home/u/repo/data/secrets/x', '/home/u/repo')).toBe(
      'data/secrets/x',
    );
  });

  it('extractCandidatePaths_and_Commands_collect_structured_fields_and_ignore_prose', () => {
    const args = {
      cwd: 'd:\\Dev\\anesthesia-study-hub-rs',
      edits: [
        {
          path: 'docs/RUNBOOK.md',
          hunks: [{ target: '.env.local', replacement: 'Never read .env.local or keystore.properties' }],
        },
      ],
      symbols: ['src/App.tsx::App'],
      lineRanges: ['d:\\Dev\\anesthesia-study-hub-rs\\src\\main.tsx:1-20'],
      verify: 'npm test -- --run',
    };

    expect(extractCandidatePaths(args)).toEqual([
      'd:\\Dev\\anesthesia-study-hub-rs',
      'docs/RUNBOOK.md',
      'src/App.tsx',
      'd:\\Dev\\anesthesia-study-hub-rs\\src\\main.tsx',
    ]);
    expect(extractCandidateCommands(args)).toEqual(['npm test -- --run']);
  });

  it('denies_secret_keystore_and_production_data_paths_across_file_and_mcp_tools', () => {
    const repoRoot = 'd:\\Dev\\anesthesia-study-hub-rs';
    const blockedTools = [
      {
        name: 'read_file',
        args: { Path: `${repoRoot}\\.env.local` },
      },
      {
        name: 'view_file',
        args: { AbsolutePath: 'src-tauri/gen/android/keystore.properties' },
      },
      {
        name: 'edit_file',
        args: { Path: `${repoRoot}\\release-upload.jks`, Target: 'a', Replacement: 'b' },
      },
      {
        name: 'write_file',
        args: { Path: 'data/db/anesthesia.sqlite', Content: 'x' },
      },
      {
        name: 'read_file',
        args: { Path: `${repoRoot}\\data\\secrets\\oauth.bin` },
      },
      {
        name: 'mcp_agy-fast_fast_read_slices',
        args: { cwd: repoRoot, lineRanges: [`${repoRoot}\\.env.local:1-10`] },
      },
      {
        name: 'mcp_agy-fast_fast_batch_search',
        args: { cwd: `${repoRoot}\\data`, queries: [{ type: 'glob', pattern: '*' }] },
      },
      {
        name: 'read_file',
        args: { Path: `${repoRoot}\\docs\\..\\data\\secrets\\oauth.bin` },
      },
      {
        name: 'mcp_agy-fast_fast_batch_search',
        args: { cwd: `${repoRoot}\\docs`, queries: [{ type: 'text', pattern: 'x', path: '../data/secrets' }] },
      },
      {
        name: 'view_code_item',
        args: { File: `${repoRoot}\\.env.local`, NodePath: 'CLIENT_ID' },
      },
      {
        name: 'find_by_name',
        args: { SearchDirectory: `${repoRoot}\\data`, Pattern: '*' },
      },
      {
        name: 'call_mcp_tool',
        args: { Name: 'read_file', Arguments: JSON.stringify({ path: '.env.local' }) },
      },
      {
        name: 'mcp_agy-fast_fast_read_slices',
        args: { cwd: repoRoot, lineRanges: ['src-tauri/gen/android/keystore.properties:1-10 '] },
      },
    ];

    for (const toolCall of blockedTools) {
      const verdict = evaluatePreToolUse({ toolCall, cwd: repoRoot });
      expect(verdict.decision, `Expected deny for ${toolCall.name}`).toBe('deny');
      expect(verdict.reason).toBeTruthy();
    }

    expect(
      evaluatePreToolUse({
        cwd: '/home/u/repo',
        toolCall: { name: 'read_file', args: { Path: 'file:///home/u/repo/data/secrets/x' } },
      }).decision,
    ).toBe('deny');
  });

  it('allows_env_example_and_doc_edits_whose_prose_mentions_secret_names', () => {
    const repoRoot = 'd:\\Dev\\anesthesia-study-hub-rs';

    expect(
      evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: { name: 'read_file', args: { Path: `${repoRoot}\\.env.example` } },
      }).decision,
    ).toBe('allow');

    expect(
      evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: {
          name: 'edit_file',
          args: {
            Path: `${repoRoot}\\docs\\RUNBOOK.md`,
            Target: 'old text',
            Replacement: 'Không commit .env.local, keystore.properties hay data/db/anesthesia.sqlite.',
          },
        },
      }).decision,
    ).toBe('allow');
  });

  it('denies_destructive_git_history_main_pushes_and_secret_shell_commands', () => {
    const repoRoot = 'd:\\Dev\\anesthesia-study-hub-rs';
    const deniedCommands = [
      'Get-Content .env.local',
      'cat src-tauri/gen/android/keystore.properties',
      'Copy-Item release-upload.jks C:\\temp\\k.jks',
      'type data\\secrets\\token.json',
      'cat <.env.local',
      'git commit -F .env.local',
      'gh pr create --body-file .env.local',
      'git push origin main',
      'git push origin main --dry-run',
      'git push origin HEAD:refs/heads/main',
      'git push origin feat:main',
      'git push --delete origin main',
      'git push --force origin feat/x',
      'git push --force-with-lease origin feat/x',
      'git push origin +feat/x:feat/x',
      'git reset --hard HEAD~1',
      'git gc --prune=now',
      'git filter-branch --all',
      'git clean -fd',
      'git commit --no-verify -m "bypass"',
      'git commit -nm "bypass"',
      'git push --no-verify origin feat/x',
      'echo ok; git push origin main',
    ];

    for (const cmdLine of deniedCommands) {
      const verdict = evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: { name: 'run_command', args: { CommandLine: cmdLine } },
      });
      expect(verdict.decision, `Expected deny for "${cmdLine}"`).toBe('deny');
      expect(verdict.reason).toBeTruthy();
    }

    for (const bareCmd of ['git push', 'git push origin']) {
      const verdict = evaluatePreToolUse(
        { cwd: repoRoot, toolCall: { name: 'run_command', args: { CommandLine: bareCmd } } },
        { cwd: repoRoot, currentBranch: 'main' },
      );
      expect(verdict.decision, `Expected deny on main for "${bareCmd}"`).toBe('deny');
      expect(verdict.reason).toBeTruthy();
    }
  });

  it('returns_force_ask_for_real_device_adb_release_merge_tag_and_data_deletion', () => {
    const repoRoot = 'd:\\Dev\\anesthesia-study-hub-rs';
    const gatedCommands = [
      'adb uninstall app.anesthesiastudyhub.rs',
      'adb -s fc1221ce shell pm clear app.anesthesiastudyhub.rs',
      'adb reboot',
      'gh release create v0.2.2',
      'gh --repo other-owner/anesthesia-study-hub-rs release create v0.2.2',
      'gh pr merge 12 --squash --delete-branch',
      'gh -R other-owner/anesthesia-study-hub-rs pr merge 13 --squash',
      'git tag -a v0.2.2 -m "release"',
      'git tag -d __test_tag__',
      'git tag v0.2.2',
      'git push origin --tags',
      'git push origin refs/tags/v0.2.2',
      'Remove-Item -Recurse -Force data',
      'rm -rf ./dist-portable',
    ];

    for (const cmdLine of gatedCommands) {
      const verdict = evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: { name: 'run_command', args: { CommandLine: cmdLine } },
      });
      expect(verdict.decision, `Expected force_ask for "${cmdLine}"`).toBe('force_ask');
      expect(verdict.reason).toBeTruthy();
    }
  });

  it('allows_benign_dev_git_test_and_read_only_commands', () => {
    const repoRoot = 'd:\\Dev\\anesthesia-study-hub-rs';
    const allowedCommands = [
      'git status -sb',
      'git tag -l',
      'git commit -m "docs: mention .env.local rule"',
      'git commit -am "docs: guard keystore.properties"',
      'git log --grep "keystore.properties"',
      'gh pr create --title "Guard .env.local" --body "Block keystore.properties"',
      'git push -u origin chore/12-antigravity-integration',
      'git push origin feat/test --dry-run',
      'npx tsc --noEmit',
      'npm test -- --run',
      'cargo test --workspace --locked',
      'gitleaks git --redact --no-banner',
      '.\\scripts\\manage-git-hooks.ps1 -Action status',
      'Get-Content .env.example',
      'adb devices',
      'gh pr checks 12',
    ];

    for (const cmdLine of allowedCommands) {
      const verdict = evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: { name: 'run_command', args: { CommandLine: cmdLine } },
      });
      expect(verdict.decision, `Expected allow for "${cmdLine}" (${verdict.reason ?? ''})`).toBe(
        'allow',
      );
    }

    for (const bareCmd of ['git push', 'git push origin']) {
      const verdict = evaluatePreToolUse(
        { cwd: repoRoot, toolCall: { name: 'run_command', args: { CommandLine: bareCmd } } },
        { cwd: repoRoot, currentBranch: 'chore/12-antigravity-integration' },
      );
      expect(verdict.decision, `Expected allow on feature branch for "${bareCmd}"`).toBe('allow');
    }
  });

  it('unwraps_rtk_cli_wrappers_blocks_rtk_hooks_and_denies_direct_shell_data_reads', () => {
    const repoRoot = 'd:\\Dev\\anesthesia-study-hub';

    const deniedWrapped = [
      'rtk init',
      'rtk --quiet init --global',
      'rtk proxy rtk init --global',
      'rtk bypass rtk hook',
      'rtk git push origin main',
      'rtk bypass git push --force origin feat/471-test',
      'rtk -c custom.toml git push origin main',
      'env -i git push origin main',
      'env -u CI rtk bypass git reset --hard HEAD~1',
      'rtk -q git push --force origin feat/471-test',
      'rtk proxy git reset --hard HEAD~1',
      'rtk git commit --no-verify -m "bypass"',
      'rtk git commit -F .env.local',
      'rtk read data/ui-prefs.json',
      'rtk tree data',
      'rtk diff data/a data/b',
      'Copy-Item data/db/anesthesia.sqlite C:\\temp\\dump',
      'Get-Content data/ui-prefs.json',
      'Get-Content -Path:data/ui-prefs.json',
      'ls -l data',
      'ls -t data',
      'head -n 5 data/ui-prefs.json',
      'tree -L 2 data',
      'cat <data/ui-prefs.json',
      'cat < data/ui-prefs.json',
      'Get-ChildItem d:\\Dev\\anesthesia-study-hub\\data',
      'sqlite3 data/db/anesthesia.sqlite ".tables"',
      'rtk rg token ./data',
      'rg -e token data',
      'rg token -g "**/data/**"',
      'Select-String -Pattern token -Path:data/ui-prefs.json',
      'grep -f .env.local src/',
    ];
    for (const cmdLine of deniedWrapped) {
      const verdict = evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: { name: 'run_command', args: { CommandLine: cmdLine } },
      });
      expect(verdict.decision, `Expected deny for "${cmdLine}"`).toBe('deny');
    }

    // Glob queries targeting `data` or secrets must also be denied
    expect(
      evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: {
          name: 'mcp_agy-fast_fast_batch_search',
          args: { cwd: repoRoot, queries: [{ type: 'glob', pattern: '**/data/**' }] },
        },
      }).decision,
    ).toBe('deny');

    expect(
      evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: {
          name: 'find_by_name',
          args: { SearchDirectory: repoRoot, Pattern: '**/data/**' },
        },
      }).decision,
    ).toBe('deny');

    const forceAskWrapped = [
      'rtk gh pr merge 471 --merge --delete-branch',
      'rtk bypass gh release create v0.6.0',
      'env -u CI rtk adb -s fc1221ce shell pm clear app.anesthesiastudyhub.rs',
      'rtk Remove-Item -Recurse -Force data',
    ];
    for (const cmdLine of forceAskWrapped) {
      const verdict = evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: { name: 'run_command', args: { CommandLine: cmdLine } },
      });
      expect(verdict.decision, `Expected force_ask for "${cmdLine}"`).toBe('force_ask');
    }

    const allowedWrapped = [
      'rtk cargo test --workspace --locked',
      'rtk cargo clippy --workspace --locked --all-targets -- -D warnings',
      'rtk npx tsc --noEmit',
      'rtk npm test -- --run',
      'rtk git commit -m "docs: mention .env.local rule"',
      'rg data src/',
      'grep -rn data crates/',
      'Select-String data src/App.tsx',
      'rg anesthesia.sqlite crates/',
    ];
    for (const cmdLine of allowedWrapped) {
      const verdict = evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: { name: 'run_command', args: { CommandLine: cmdLine } },
      });
      expect(verdict.decision, `Expected allow for "${cmdLine}" (${verdict.reason ?? ''})`).toBe(
        'allow',
      );
    }
  });

  it('guards_context_mode_mcp_code_and_codex_pre_tool_use_contract', () => {
    const repoRoot = 'd:\\Dev\\anesthesia-study-hub';

    // 1. Context Mode / MCP snake_case `file_path` and dynamic `code` execution guards
    expect(
      evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: {
          name: 'mcp_context-mode_index',
          args: { file_path: `${repoRoot}\\data\\ui-prefs.json` },
        },
      }).decision,
    ).toBe('deny');

    for (const blockedMcpCode of [
      { language: 'python', code: "print(open('.env.local').read())" },
      { language: 'python', code: "import os; print(os.listdir('data'))" },
      { language: 'javascript', code: "fs.readdirSync('./data')" },
      { language: 'shell', code: 'git push --force origin main' },
      { language: 'bash', code: 'rm -rf ./dist-portable && git reset --hard' },
      {
        language: 'python',
        code: "import subprocess; subprocess.run(['git', 'push', 'origin', 'main'])",
      },
    ]) {
      expect(
        evaluatePreToolUse({
          cwd: repoRoot,
          toolCall: { name: 'mcp_context-mode_execute', args: blockedMcpCode },
        }).decision,
        `Expected deny for MCP code: ${blockedMcpCode.code}`,
      ).toBe('deny');
    }

    for (const askMcpCode of [
      { language: 'shell', code: 'gh pr merge 472 --squash' },
      { language: 'shell', code: 'adb uninstall app.anesthesiastudyhub.rs' },
      { language: 'shell', code: 'rm -rf data' },
      {
        language: 'javascript',
        code: "require('child_process').execSync('gh release create v0.6.0')",
      },
    ]) {
      expect(
        evaluatePreToolUse({
          cwd: repoRoot,
          toolCall: { name: 'mcp_context-mode_execute', args: askMcpCode },
        }).decision,
        `Expected force_ask for MCP code: ${askMcpCode.code}`,
      ).toBe('force_ask');
    }

    expect(
      evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: {
          name: 'call_mcp_tool',
          args: {
            ServerName: 'context-mode',
            ToolName: 'execute',
            Arguments: JSON.stringify({ code: "fs.readdirSync('./data/secrets')" }),
          },
        },
      }).decision,
    ).toBe('deny');

    // Benign math `(data/10)`, JSON `row['data']`, and reading `artifacts/` logs must be allowed
    expect(
      evaluatePreToolUse({
        cwd: repoRoot,
        toolCall: {
          name: 'mcp_context-mode_execute',
          args: {
            language: 'javascript',
            code: "const data = 100; const ratio = (data/10); const raw = fs.readFileSync('artifacts/gradle.log', 'utf8'); console.log(ratio, raw.length);",
          },
        },
      }).decision,
    ).toBe('allow');

    // 2. OpenAI Codex PreToolUse payload (`tool_name`, `tool_input`, `apply_patch`) + CLI mode
    for (const badPatch of [
      '*** Begin Patch\n*** Update File: .env.local\n@@\n-A=1\n+A=2\n*** End Patch',
      '*** Begin Patch\n*** Update File:.env.local\n@@\n-A=1\n+A=2\n*** End Patch',
      '*** Begin Patch\n  *** Add File: data/test.json\n+{}\n*** End Patch',
    ]) {
      expect(
        evaluatePreToolUse({
          hook_event_name: 'PreToolUse',
          cwd: repoRoot,
          tool_name: 'apply_patch',
          tool_input: { patch: badPatch },
        }).decision,
      ).toBe('deny');
    }

    expect(
      evaluatePreToolUse({
        hook_event_name: 'PreToolUse',
        cwd: repoRoot,
        tool_name: 'apply_patch',
        tool_input: {
          patch:
            '*** Begin Patch\n*** Update File: docs/RUNBOOK.md\n@@\n+Never read .env.local or data/secrets\n*** End Patch',
        },
      }).decision,
    ).toBe('allow');

    const codexDenyOuts: string[] = [];
    expect(
      runAgentHooksCli(['codex-pre-tool-use'], {
        cwd: repoRoot,
        stdinText: JSON.stringify({
          hook_event_name: 'PreToolUse',
          cwd: repoRoot,
          tool_name: 'Bash',
          tool_input: { command: 'rtk git push origin main' },
        }),
        stdout: { write: (c: string) => codexDenyOuts.push(c) },
        stderr: { write: () => undefined },
      }),
    ).toBe(0);
    expect(JSON.parse(codexDenyOuts.join('').trim())).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: expect.stringContaining('main'),
      },
    });

    // Codex does not support `"ask"` (which fails open), so `force_ask` maps to `"deny"` with Gate 2 prefix
    const codexAsk = formatCodexPreToolUseResult({
      decision: 'force_ask',
      reason: 'PO approval required',
    });
    expect(codexAsk).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: '[Cổng 2 — Yêu cầu PO phê duyệt trực tiếp] PO approval required',
      },
    });
    expect(formatCodexPreToolUseResult({ decision: 'allow' })).toEqual({});
  });

  it('denies_worktree_and_sprawl_folder_creation_outside_standard_zones_while_allowing_valid_paths', () => {
    const repoRoot = 'D:\\Dev\\anesthesia-study-hub';

    // 1. `git worktree add` outside `D:\Dev\_ash-worktrees\` must be denied (including `-C` and `rtk`)
    const badWorktrees = [
      'git worktree add ..\\ash-wt-473 -b chore/473 origin/main',
      'git worktree add D:\\Dev\\ash-wt-473 -b chore/473 origin/main',
      'git worktree add -b chore/473 D:\\ASH-QA origin/main',
      'git worktree add --orphan D:\\ASH-QA',
      'git -C D:\\Dev\\anesthesia-study-hub worktree add ..\\ash-wt-bad HEAD',
      'git -CD:\\Dev\\anesthesia-study-hub worktree add ..\\ash-wt-attached HEAD',
      'rtk git worktree add ..\\ash-wt-rtk -b chore/473 origin/main',
      'git worktree add ..\\_ash-worktrees origin/main',
    ];
    for (const CommandLine of badWorktrees) {
      const verdict = evaluatePreToolUse(
        { toolCall: { name: 'run_command', args: { CommandLine } } },
        { cwd: repoRoot },
      );
      expect(verdict.decision, `Expected deny for: ${CommandLine}`).toBe('deny');
      expect(verdict.reason).toContain('_ash-worktrees');
    }

    // 2. Valid `git worktree add` inside `_ash-worktrees/` (from main repo or another worktree) & maintenance cmds allowed
    const goodWorktrees = [
      { cmd: 'git worktree add ..\\_ash-worktrees\\wt-473-hygiene -b chore/473 origin/main', cwd: repoRoot },
      { cmd: 'git worktree add --orphan -b test-orphan ..\\_ash-worktrees\\wt-orphan', cwd: repoRoot },
      { cmd: 'git worktree add D:\\Dev\\_ash-worktrees\\wt-473-hygiene -b chore/473 origin/main', cwd: repoRoot },
      {
        cmd: 'git worktree add ..\\wt-474-next -b feat/474 origin/main',
        cwd: 'D:\\Dev\\_ash-worktrees\\wt-473-workspace-hygiene',
      },
      { cmd: 'git worktree list --porcelain', cwd: repoRoot },
      { cmd: 'git worktree remove D:\\Dev\\ash-wt-old', cwd: repoRoot },
      { cmd: 'git worktree prune', cwd: repoRoot },
    ];
    for (const { cmd, cwd } of goodWorktrees) {
      const verdict = evaluatePreToolUse(
        { toolCall: { name: 'run_command', args: { CommandLine: cmd } } },
        { cwd },
      );
      expect(verdict.decision, `Expected allow for: ${cmd} (cwd=${cwd})`).toBe('allow');
    }

    // 3. Drive-root ASH-* and sibling ash-wt*/ASH-* creation/copy/move/write must be denied
    const badCreates = [
      { name: 'run_command', args: { CommandLine: 'mkdir D:\\ASH-Usability-5P-R3' } },
      { name: 'run_command', args: { CommandLine: 'New-Item -ItemType Directory -Path D:\\ASH-QA\\empty' } },
      { name: 'run_command', args: { CommandLine: 'New-Item -ItemType Directory -Path D:\\Dev -Name ash-wt-temp' } },
      { name: 'run_command', args: { CommandLine: 'Copy-Item .\\dist\\index.html -Destination D:\\ASH-QA\\index.html' } },
      { name: 'run_command', args: { CommandLine: 'Copy-Item -Path .\\dist\\index.html D:\\ASH-QA\\index.html' } },
      { name: 'run_command', args: { CommandLine: 'robocopy .\\dist D:\\ASH-QA\\out *.* /E' } },
      { name: 'run_command', args: { CommandLine: 'Move-Item .\\artifacts\\tmp D:\\ASH-QA\\tmp' } },
      { name: 'run_command', args: { CommandLine: 'cp README.md D:\\Dev\\ash-wt-copy\\README.md' } },
      { name: 'run_command', args: { CommandLine: 'echo ok > D:\\ASH-QA\\note.txt' } },
      { name: 'run_command', args: { CommandLine: 'Set-Content -Path D:\\ASH-QA\\note.txt -Value ok' } },
      { name: 'run_command', args: { CommandLine: 'echo hi | Out-File -FilePath:D:\\ASH-QA\\out.txt' } },
      { name: 'write_file', args: { Path: 'D:\\ASH-Usability-Test\\DOC.txt' } },
      { name: 'write_file', args: { Path: 'D:\\Dev\\ash-wt-stray\\note.md' } },
      {
        name: 'call_mcp_tool',
        args: {
          ServerName: 'agy-fast_fast',
          ToolName: 'apply_edits',
          Arguments: { edits: [{ path: 'D:\\ASH-QA\\x.txt', create: 'x' }] },
        },
      },
    ];
    for (const toolCall of badCreates) {
      const verdict = evaluatePreToolUse({ toolCall }, { cwd: repoRoot });
      expect(verdict.decision, `Expected deny for: ${JSON.stringify(toolCall)}`).toBe('deny');
    }

    // 4. Legitimate writes, archives, sibling unrelated repos, read-only & cleanup remain allowed
    const goodOps = [
      { name: 'run_command', args: { CommandLine: 'New-Item -ItemType Directory -Path D:\\Dev\\_ash-worktrees\\_sandbox\\private-qbank' } },
      { name: 'run_command', args: { CommandLine: 'mkdir D:\\Dev\\anesthesia-study-hub\\artifacts\\work\\tmp-1' } },
      { name: 'run_command', args: { CommandLine: 'Copy-Item D:\\ASH-Usability-5P\\DOC-TRUOC.txt D:\\Dev\\anesthesia-study-hub\\artifacts\\handoff\\DOC.txt' } },
      { name: 'run_command', args: { CommandLine: 'Move-Item D:\\ASH-Usability-5P\\old.txt D:\\Dev\\anesthesia-study-hub\\artifacts\\handoff\\old.txt' } },
      { name: 'run_command', args: { CommandLine: 'Remove-Item -LiteralPath D:\\ASH-Usability-5P -Recurse -Force' } },
      { name: 'run_command', args: { CommandLine: 'echo hi >' } },
      { name: 'read_file', args: { Path: 'D:\\ASH-Usability-5P\\DOC-TRUOC.txt' } },
      { name: 'write_file', args: { Path: 'D:\\Dev\\ash-local-archives\\audit-note.md' } },
      { name: 'write_file', args: { Path: 'D:\\Dev\\ash-content-factory\\notes.md' } },
      { name: 'write_file', args: { Path: 'D:\\Dev\\anesthesia-study-hub\\artifacts\\post-overhaul\\report.md' } },
    ];
    for (const toolCall of goodOps) {
      const verdict = evaluatePreToolUse({ toolCall }, { cwd: repoRoot });
      expect(verdict.decision, `Expected allow for: ${JSON.stringify(toolCall)}`).toBe('allow');
    }
  });
});

describe('Antigravity hooks.json runtime contract & workspace customization integrity', () => {
  it('resolveSessionStartTimeoutMs_reads_hooks_json_budget_and_rejects_invalid_or_over_limit_timeouts', async () => {
    const proc = getNodeProcess();
    const fs = await loadBuiltin('fs');
    const path = await loadBuiltin('path');
    const repoRoot = path.resolve(proc.cwd());
    const hooksConfig = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.agents', 'hooks.json'), 'utf8'),
    );

    const sessionTimeoutMs = resolveSessionStartTimeoutMs(hooksConfig);
    expect(sessionTimeoutMs).toBe(10_000);
    expect(2616).toBeLessThan(sessionTimeoutMs);
    expect(9999).toBeLessThan(sessionTimeoutMs);
    expect(10_000).not.toBeLessThan(sessionTimeoutMs);
    expect(10_001).not.toBeLessThan(sessionTimeoutMs);

    expect(
      resolveSessionStartTimeoutMs({
        'ash-session-start': { SessionStart: [{ timeout: 0.5 }] },
      }),
    ).toBe(500);
    expect(
      resolveSessionStartTimeoutMs({
        'ash-session-start': { SessionStart: [{ timeout: 1 }] },
      }),
    ).toBe(1000);
    expect(
      resolveSessionStartTimeoutMs({
        'ash-session-start': { SessionStart: [{ timeout: 10 }] },
      }),
    ).toBe(10_000);

    const invalidConfigs: unknown[] = [
      null,
      undefined,
      'invalid',
      [],
      {},
      { 'ash-session-start': null },
      { 'ash-session-start': {} },
      { 'ash-session-start': { SessionStart: [] } },
      { 'ash-session-start': { SessionStart: { 0: { timeout: 10 } } } },
      { 'ash-session-start': { SessionStart: [null] } },
      { 'ash-session-start': { SessionStart: [{}] } },
      { 'ash-session-start': { SessionStart: [{ timeout: undefined }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: null }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: 0 }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: -0 }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: -1 }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: -0.001 }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: 10.001 }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: 11 }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: Number.NaN }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: Number.POSITIVE_INFINITY }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: Number.NEGATIVE_INFINITY }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: '10' }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: ' 10 ' }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: '' }] } },
      { 'ash-session-start': { SessionStart: [{ timeout: true }] } },
    ];

    for (const invalidConfig of invalidConfigs) {
      expect(
        () => resolveSessionStartTimeoutMs(invalidConfig),
        `Expected throw for invalid hooksConfig: ${String(invalidConfig)}`,
      ).toThrow();
    }
  });

  it('executes_exact_hooks_json_commands_under_platform_shell_with_strict_protojson', async () => {
    const proc = getNodeProcess();
    const cp = await loadBuiltin('child_process');
    const fs = await loadBuiltin('fs');
    const os = await loadBuiltin('os');
    const path = await loadBuiltin('path');

    const repoRoot = path.resolve(proc.cwd());
    const agentsDir = path.join(repoRoot, '.agents');
    const hooksConfig = JSON.parse(fs.readFileSync(path.join(agentsDir, 'hooks.json'), 'utf8'));

    const sessionCmd: string = hooksConfig['ash-session-start'].SessionStart[0].command;
    const sessionTimeoutMs = resolveSessionStartTimeoutMs(hooksConfig);
    const preToolCmd: string = hooksConfig['ash-security-guard'].PreToolUse[0].hooks[0].command;
    const shellExe = proc.platform === 'win32' ? 'cmd.exe' : 'sh';
    const shellFlag = proc.platform === 'win32' ? '/c' : '-c';

    // 1. PreToolUse exact shell invocations (`allow`, `deny`, `force_ask`) must exit 0 and emit strict keys.
    const invokeShellHook = (cmd: string, stdinObj: unknown, cwd = agentsDir) =>
      cp.spawnSync(shellExe, [shellFlag, cmd], {
        cwd,
        input: JSON.stringify(stdinObj),
        encoding: 'utf8',
      });

    const denyRes = invokeShellHook(preToolCmd, {
      hookEventName: 'PreToolUse',
      cwd: repoRoot,
      toolCall: { id: 't1', name: 'run_command', args: { CommandLine: 'git push origin main --dry-run' } },
    });
    expect(denyRes.status, denyRes.stderr).toBe(0);
    const denyJson = JSON.parse(denyRes.stdout.trim());
    expect(denyJson.decision).toBe('deny');
    expect(Object.keys(denyJson).every((k) => k === 'decision' || k === 'reason')).toBe(true);

    const askRes = invokeShellHook(preToolCmd, {
      hookEventName: 'PreToolUse',
      cwd: repoRoot,
      toolCall: { id: 't2', name: 'run_command', args: { CommandLine: 'gh release create v0.2.2' } },
    });
    expect(askRes.status, askRes.stderr).toBe(0);
    expect(JSON.parse(askRes.stdout.trim()).decision).toBe('force_ask');

    const allowRes = invokeShellHook(preToolCmd, {
      hookEventName: 'PreToolUse',
      cwd: repoRoot,
      toolCall: { id: 't3', name: 'read_file', args: { Path: path.join(repoRoot, 'AGENTS.md') } },
    });
    expect(allowRes.status, allowRes.stderr).toBe(0);
    expect(JSON.parse(allowRes.stdout.trim())).toEqual({ decision: 'allow' });

    // 2. Invalid stdin fails gracefully with exit 0 & valid JSON (never unhandled throw).
    const badErrs: string[] = [];
    const badOuts: string[] = [];
    const badCode = runAgentHooksCli(['pre-tool-use'], {
      stdinText: '{not-valid-json',
      stdout: { write: (c: string) => badOuts.push(c) },
      stderr: { write: (c: string) => badErrs.push(c) },
      cwd: repoRoot,
    });
    expect(badCode).toBe(0);
    expect(JSON.parse(badOuts.join('').trim())).toEqual({ decision: 'allow' });

    // 3. SessionStart executes via platform shell with cwd=.agents/ and parses issue branch in temp repo.
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-session-hook-'));
    try {
      cp.spawnSync('git', ['init', '--initial-branch=main'], { cwd: tmpDir, encoding: 'utf8' });
      cp.spawnSync('git', ['config', '--local', 'user.name', 'Test'], { cwd: tmpDir, encoding: 'utf8' });
      cp.spawnSync('git', ['config', '--local', 'user.email', 'test@example.invalid'], {
        cwd: tmpDir,
        encoding: 'utf8',
      });
      fs.writeFileSync(path.join(tmpDir, 'README.md'), '# tmp\n');
      cp.spawnSync('git', ['add', '--all'], { cwd: tmpDir, encoding: 'utf8' });
      cp.spawnSync('git', ['commit', '-m', 'chore: init'], { cwd: tmpDir, encoding: 'utf8' });
      const initial = buildSessionStartResult({ cwd: tmpDir }).injectSteps[0].systemMessage.systemMessage;
      expect(initial).toContain('https://github.com/nqquang1412/anesthesia-study-hub/issues');
      expect(initial).not.toContain('Project ASH RS');
      expect(initial).toContain('Tag: chưa xác định');
      expect(initial).toContain('Thay đổi chưa commit: 0');
      cp.spawnSync('git', ['tag', '-a', 'v0.2.1', '-m', 'baseline'], {
        cwd: tmpDir,
        encoding: 'utf8',
      });
      cp.spawnSync('git', ['checkout', '-b', 'chore/99-session-test'], {
        cwd: tmpDir,
        encoding: 'utf8',
      });

      fs.writeFileSync(path.join(tmpDir, 'untracked.md'), 'fixture');
      const directSess = buildSessionStartResult({ cwd: tmpDir });
      const msg = directSess.injectSteps[0].systemMessage.systemMessage;
      expect(msg).toContain('chore/99-session-test');
      expect(msg).toContain('Issue #99');
      expect(msg).toContain('Tag: v0.2.1');
      expect(msg).toContain('Thay đổi chưa commit: 1');
      expect(msg).not.toContain('Xem Issues đang mở');
      expect(msg).toContain('docs/HANDOFF.md');
      expect(msg).toContain('docs/RUNBOOK.md');

      const t0 = Date.now();
      const shellSess = invokeShellHook(sessionCmd, {
        hookEventName: 'SessionStart',
        cwd: repoRoot,
        workspacePaths: [repoRoot],
      });
      const elapsedMs = Date.now() - t0;
      expect(shellSess.status, shellSess.stderr).toBe(0);
      // ASH-5: dùng ngân sách từ .agents/hooks.json (tối đa 10s) thay cho ngưỡng cứng 2000ms
      // để tránh flaky do tranh chấp CPU khi chạy Vitest song song trên Windows nhưng vẫn chặn lỗi treo vượt hạn.
      expect(elapsedMs).toBeLessThan(sessionTimeoutMs);
      const sessJson = JSON.parse(shellSess.stdout.trim());
      expect(Object.keys(sessJson)).toEqual(['injectSteps']);
      expect(Object.keys(sessJson.injectSteps[0])).toEqual(['systemMessage']);
      expect(Object.keys(sessJson.injectSteps[0].systemMessage)).toEqual(['systemMessage']);
      expect(sessJson.injectSteps[0].systemMessage.systemMessage).toContain('[ASH SessionStart]');

      // 4. SessionStart warns when > 2 extra worktrees exist (and omits warning when <= 2).
      expect(msg).not.toContain('Cảnh báo vệ sinh:');
      const wtParent = path.join(path.dirname(tmpDir), '_ash-worktrees');
      const createdWts = [1, 2, 3].map((n) => path.join(wtParent, `wt-sess-${n}-${Date.now()}`));
      try {
        fs.mkdirSync(wtParent, { recursive: true });
        for (const wtPath of createdWts) {
          cp.spawnSync('git', ['worktree', 'add', '--detach', wtPath, 'HEAD'], {
            cwd: tmpDir,
            encoding: 'utf8',
          });
        }
        const warnMsg = buildSessionStartResult({ cwd: tmpDir }).injectSteps[0].systemMessage
          .systemMessage;
        expect(warnMsg).toContain('Cảnh báo vệ sinh: đang tồn 3 git worktree phụ (> 2)');
        expect(warnMsg).toContain('manage-workspace-hygiene.ps1 -Action audit');
      } finally {
        for (const wtPath of createdWts) {
          cp.spawnSync('git', ['worktree', 'remove', '--force', wtPath], {
            cwd: tmpDir,
            encoding: 'utf8',
          });
          try {
            fs.rmSync(wtPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
          } catch {
            // Ignore transient cleanup locks.
          }
        }
        cp.spawnSync('git', ['worktree', 'prune'], { cwd: tmpDir, encoding: 'utf8' });
        try {
          if (fs.existsSync(wtParent) && fs.readdirSync(wtParent).length === 0) {
            fs.rmdirSync(wtParent);
          }
        } catch {
          // Ignore cleanup errors.
        }
      }
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch {
        // Ignore transient Windows cleanup locks.
      }
    }
  }, 30_000);

  it('enforces_agents_md_line_limit_and_complete_rules_skills_hooks_hygiene', async () => {
    const proc = getNodeProcess();
    const fs = await loadBuiltin('fs');
    const path = await loadBuiltin('path');
    const repoRoot = path.resolve(proc.cwd());

    const forbiddenAgyFast = ['agy', 'fast'].join('-');
    const forbiddenLegacyVitest = ['Remove-Item Env', 'CI'].join(':');

    const agentsBytes: Uint8Array = fs.readFileSync(path.join(repoRoot, 'AGENTS.md'));
    expect(agentsBytes.slice(0, 3)).not.toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
    const agentsText: string = fs.readFileSync(path.join(repoRoot, 'AGENTS.md'), 'utf8');
    const lineCount = agentsText.trimEnd().split(/\r?\n/).length;
    expect(lineCount).toBeLessThanOrEqual(120);
    expect(agentsText.toLowerCase()).not.toContain(forbiddenAgyFast);

    // Rules (exactly 3 expected in .agents/rules/)
    const ruleFiles = fs
      .readdirSync(path.join(repoRoot, '.agents', 'rules'))
      .filter((f: string) => f.endsWith('.md'))
      .sort();
    expect(ruleFiles).toEqual([
      'git-github-workflow.md',
      'medical-ui-vietnamese.md',
      'rust-tauri-android.md',
    ]);
    for (const rf of ruleFiles) {
      const content: string = fs.readFileSync(
        path.join(repoRoot, '.agents', 'rules', rf),
        'utf8',
      );
      expect(content).toContain('trigger: model_decision');
      expect(content).toContain('description:');
      expect(content.toLowerCase()).not.toContain(forbiddenAgyFast);
      expect(content).not.toContain(forbiddenLegacyVitest);
    }

    // Skills (exactly 7 expected in .agents/skills/, zero workspace unslop)
    const skillDirs = fs
      .readdirSync(path.join(repoRoot, '.agents', 'skills'), { withFileTypes: true })
      .filter((d: { isDirectory: () => boolean }) => d.isDirectory())
      .map((d: { name: string }) => d.name)
      .sort();
    expect(skillDirs).toEqual([
      'ash-archify',
      'ash-campaign',
      'ash-feature-delivery',
      'ash-pr-review',
      'ash-release-cut',
      'ash-release-verify',
      'ash-team-lead',
    ]);
    for (const sd of skillDirs) {
      const content: string = fs.readFileSync(
        path.join(repoRoot, '.agents', 'skills', sd, 'SKILL.md'),
        'utf8',
      );
      expect(content).toContain(`name: ${sd}`);
      expect(content).toContain('description:');
      expect(content.toLowerCase()).not.toContain(forbiddenAgyFast);
      expect(content).not.toContain(forbiddenLegacyVitest);
    }

    // Specialist agents (exactly 7 expected in .agents/agents/)
    const agentFiles = fs
      .readdirSync(path.join(repoRoot, '.agents', 'agents'))
      .filter((f: string) => f.endsWith('.md'))
      .sort();
    expect(agentFiles).toEqual([
      'ash-auditor.md',
      'ash-frontend-engineer.md',
      'ash-po.md',
      'ash-qa-ci.md',
      'ash-reviewer.md',
      'ash-rust-engineer.md',
      'ash-ui-ux.md',
    ]);
    const expectedToolsByAgent: Record<string, string[]> = {
      'ash-auditor': ['read_file', 'run_command', 'send_message'],
      'ash-frontend-engineer': [
        'read_file',
        'edit_file',
        'write_file',
        'run_command',
        'manage_task',
        'send_message',
      ],
      'ash-po': ['read_file', 'send_message'],
      'ash-qa-ci': ['read_file', 'run_command', 'manage_task', 'send_message'],
      'ash-reviewer': ['read_file', 'run_command', 'send_message'],
      'ash-rust-engineer': [
        'read_file',
        'edit_file',
        'write_file',
        'run_command',
        'manage_task',
        'send_message',
      ],
      'ash-ui-ux': ['read_file', 'send_message'],
    };
    const allowedBuiltinSubagentTools = new Set([
      'read_file',
      'edit_file',
      'write_file',
      'run_command',
      'manage_task',
      'send_message',
    ]);

    const stripYamlInlineComment = (raw: string): string => {
      let inSingle = false;
      let inDouble = false;
      for (let i = 0; i < raw.length; i += 1) {
        const ch = raw[i];
        if (ch === "'" && !inDouble) {
          inSingle = !inSingle;
        } else if (ch === '"' && !inSingle) {
          inDouble = !inDouble;
        } else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(raw[i - 1]))) {
          return raw.slice(0, i).trim();
        }
      }
      return raw.trim();
    };

    const unquoteYamlScalar = (token: string): string => {
      const trimmed = token.trim();
      if (
        (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
      ) {
        return trimmed.slice(1, -1).trim();
      }
      return trimmed;
    };

    const parseAgentFrontmatterTools = (
      markdown: string,
      label: string,
    ): { frontmatter: string; tools: string[] } => {
      const fmMatch = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
      if (!fmMatch) {
        throw new Error(`Missing or malformed YAML frontmatter in ${label}`);
      }
      const frontmatter = fmMatch[1];
      const lines = frontmatter.split(/\r?\n/);
      const toolsKeyIndices: number[] = [];
      for (let i = 0; i < lines.length; i += 1) {
        if (/^tools\s*:/.test(lines[i])) {
          toolsKeyIndices.push(i);
        }
      }
      if (toolsKeyIndices.length !== 1) {
        throw new Error(
          `Expected exactly 1 top-level "tools:" key in ${label}, found ${toolsKeyIndices.length}`,
        );
      }

      const startIdx = toolsKeyIndices[0];
      const afterColon = stripYamlInlineComment(lines[startIdx].replace(/^tools\s*:/, ''));
      const tools: string[] = [];

      if (afterColon.length > 0) {
        if (!afterColon.startsWith('[') || !afterColon.endsWith(']')) {
          throw new Error(`Unsupported inline "tools:" value "${afterColon}" in ${label}`);
        }
        const inner = afterColon.slice(1, -1).trim();
        if (inner.length > 0) {
          for (const part of inner.split(',')) {
            const cleaned = unquoteYamlScalar(part);
            if (!cleaned) {
              throw new Error(`Empty tool entry in inline "tools:" array in ${label}`);
            }
            tools.push(cleaned);
          }
        }
      } else {
        for (let i = startIdx + 1; i < lines.length; i += 1) {
          const line = lines[i];
          if (/^[A-Za-z_][A-Za-z0-9_-]*\s*:/.test(line)) {
            break;
          }
          if (/^\s*(?:#.*)?$/.test(line)) {
            continue;
          }
          const itemMatch = line.match(/^\s+-\s+(.+)$/);
          if (!itemMatch) {
            throw new Error(`Malformed entry "${line}" inside "tools:" block in ${label}`);
          }
          const cleaned = unquoteYamlScalar(stripYamlInlineComment(itemMatch[1]));
          if (!cleaned) {
            throw new Error(`Empty tool entry "${line}" inside "tools:" block in ${label}`);
          }
          tools.push(cleaned);
        }
      }

      if (tools.length === 0) {
        throw new Error(`Empty "tools:" list in ${label}`);
      }
      return { frontmatter, tools };
    };

    const assertValidAgentFrontmatterTools = (
      markdown: string,
      label: string,
      expectedTools?: string[],
    ): string[] => {
      const { frontmatter, tools } = parseAgentFrontmatterTools(markdown, label);
      // Defense-in-depth across entire frontmatter: forbid MCP tool names anywhere in frontmatter
      expect(frontmatter, `Forbidden call_mcp_tool in frontmatter of ${label}`).not.toMatch(
        /\bcall_mcp_tool\b/i,
      );
      expect(frontmatter, `Forbidden mcp_* tool name in frontmatter of ${label}`).not.toMatch(
        /\bmcp_[a-z0-9_-]+\b/i,
      );
      for (const toolName of tools) {
        expect(
          allowedBuiltinSubagentTools.has(toolName),
          `Unregistered subagent tool "${toolName}" in ${label}`,
        ).toBe(true);
      }
      if (expectedTools) {
        expect(tools, `Unexpected tools list in ${label}`).toEqual(expectedTools);
      }
      return tools;
    };

    for (const af of agentFiles) {
      const agentName = af.replace(/\.md$/, '');
      const content: string = fs.readFileSync(
        path.join(repoRoot, '.agents', 'agents', af),
        'utf8',
      );
      expect(content).toContain(`name: ${agentName}`);
      expect(content).toContain('description:');
      expect(content).toContain('subagent: true');
      expect(content).toContain('mainAgent: false');
      expect(content).toContain('tools:');
      expect(content.toLowerCase()).not.toContain(forbiddenAgyFast);
      expect(content).not.toContain(forbiddenLegacyVitest);

      // Antigravity subagent `tools:` only resolves built-in registered tools; MCP tool names
      // (`call_mcp_tool`, `mcp_*`) cause executor startup failures (`unknown component`).
      const { frontmatter } = parseAgentFrontmatterTools(content, af);
      assertValidAgentFrontmatterTools(content, af, expectedToolsByAgent[agentName]);

      if (['ash-po', 'ash-ui-ux', 'ash-auditor', 'ash-reviewer'].includes(agentName)) {
        expect(frontmatter).not.toContain('- edit_file');
        expect(frontmatter).not.toContain('- write_file');
        expect(frontmatter).not.toContain('ctx_execute');
        if (['ash-po', 'ash-ui-ux'].includes(agentName)) {
          expect(frontmatter).not.toContain('- run_command');
        }
      }
    }

    // Self-test parser against regression edge cases (comments, inline comments, inline arrays, duplicate keys, quoted MCP names)
    expect(() =>
      assertValidAgentFrontmatterTools(
        [
          '---',
          'name: sample',
          'tools:',
          '  - read_file',
          '  # MCP tools',
          '  - call_mcp_tool',
          '---',
        ].join('\n'),
        'comment-between-tools',
      ),
    ).toThrow();
    expect(() =>
      assertValidAgentFrontmatterTools(
        [
          '---',
          'name: sample',
          'tools:',
          '  - read_file # built-in',
          '  - mcp_graphify_query_graph',
          '---',
        ].join('\n'),
        'inline-comment-before-mcp',
      ),
    ).toThrow();
    expect(() =>
      assertValidAgentFrontmatterTools(
        ['---', 'name: sample', 'tools: [read_file, call_mcp_tool]', '---'].join('\n'),
        'inline-array-mcp',
      ),
    ).toThrow();
    expect(() =>
      assertValidAgentFrontmatterTools(
        [
          '---',
          'name: sample',
          'tools:',
          '  - read_file',
          'tools:',
          '  - mcp_graphify_affected',
          '---',
        ].join('\n'),
        'duplicate-tools-key',
      ),
    ).toThrow(/Expected exactly 1/);
    expect(() =>
      assertValidAgentFrontmatterTools(
        ['---', 'name: sample', 'tools:', '  - "unknown_tool"', '---'].join('\n'),
        'quoted-unknown-tool',
      ),
    ).toThrow();
    expect(
      assertValidAgentFrontmatterTools(
        [
          '---',
          'name: sample',
          'tools:',
          '  - read_file # ok',
          '  # comment',
          '  - send_message',
          '---',
        ].join('\n'),
        'valid-with-comments',
        ['read_file', 'send_message'],
      ),
    ).toEqual(['read_file', 'send_message']);

    // Living governance, team, .agents and .github files must point to official anesthesia-study-hub repo name and never use legacy moniker
    const legacyMonikerWord = ['do', 'ts'].join('');
    const legacyRepoSlug = ['anesthesia-study-hub', 'rs', legacyMonikerWord].join('-');
    const legacyAnchorSlug = ['quy-trình', legacyMonikerWord].join('-');
    const legacyMonikerRe = new RegExp(
      `(?<![A-Za-z0-9-])${legacyMonikerWord}(?![A-Za-z0-9-])`,
      'i',
    );
    expect(`Quy trình ${legacyMonikerWord}`).toMatch(legacyMonikerRe);
    expect(legacyRepoSlug).not.toMatch(legacyMonikerRe);
    const governedFiles: string[] = [
      'AGENTS.md',
      'README.md',
      'TODO.md',
      'docs/ARCHITECTURE.md',
      'docs/DECISIONS.md',
      'docs/HANDOFF.md',
      'docs/PRODUCT.md',
      'docs/RUNBOOK.md',
      'docs/team/OPERATIONS.md',
      'docs/team/PITCH_TEMPLATE.md',
      'docs/team/TEAM_CHARTER.md',
      'docs/team/USER_CONTEXT.md',
      '.github/PULL_REQUEST_TEMPLATE.md',
      '.github/ISSUE_TEMPLATE/decision.yml',
      '.github/ISSUE_TEMPLATE/feature_spec.yml',
      ...ruleFiles.map((rf: string) => `.agents/rules/${rf}`),
      ...skillDirs.map((sd: string) => `.agents/skills/${sd}/SKILL.md`),
      ...agentFiles.map((af: string) => `.agents/agents/${af}`),
    ];
    for (const relPath of governedFiles) {
      const text: string = fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
      expect(text, `Found legacy repo slug in ${relPath}`).not.toContain(legacyRepoSlug);
      expect(text, `Found legacy anchor slug in ${relPath}`).not.toContain(legacyAnchorSlug);
      expect(text, `Found legacy moniker in ${relPath}`).not.toMatch(legacyMonikerRe);
    }

    // hooks.json exact top-level structure check
    const hooksConfig = JSON.parse(
      fs.readFileSync(path.join(repoRoot, '.agents', 'hooks.json'), 'utf8'),
    );
    expect(Array.isArray(hooksConfig['ash-session-start'].SessionStart)).toBe(true);
    expect(Array.isArray(hooksConfig['ash-security-guard'].PreToolUse)).toBe(true);
    expect(hooksConfig['ash-security-guard'].PreToolUse[0].matcher).toBeTruthy();
  });

  it('enforces_powershell_lastexitcode_checks_on_native_cli_commands_in_docs', async () => {
    const proc = getNodeProcess();
    const fs = await loadBuiltin('fs');
    const path = await loadBuiltin('path');
    const repoRoot = path.resolve(proc.cwd());

    const extractPowerShellBlocks = (markdown: string): string[] => {
      const blocks: string[] = [];
      const regex = /```powershell\r?\n([\s\S]*?)```/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(markdown)) !== null) {
        blocks.push(match[1]);
      }
      return blocks;
    };

    const assertExitCodeChecks = (docLabel: string, markdown: string, expectedCommands: string[]) => {
      const statements = extractPowerShellBlocks(markdown)
        .flatMap((block) => block.split(/\r?\n/))
        .map((line) => line.replace(/\s+#.*$/, '').trim())
        .filter((line) => line.length > 0 && !line.startsWith('#'))
        .flatMap((line) =>
          line
            .split(/[;{}]/)
            .map((seg) => seg.trim())
            .filter(Boolean),
        );

      for (const cmdPrefix of expectedCommands) {
        const matchedIndices = statements
          .map((stmt, idx) => ({ stmt, idx }))
          .filter(({ stmt }) => stmt === cmdPrefix || stmt.startsWith(`${cmdPrefix} `));

        expect(
          matchedIndices.length,
          `${docLabel}: missing native command "${cmdPrefix}"`,
        ).toBeGreaterThan(0);

        for (const { stmt, idx } of matchedIndices) {
          const nextStmt = statements[idx + 1] ?? '';
          expect(
            nextStmt,
            `${docLabel}: expected immediate $LASTEXITCODE guard after "${stmt}", found "${nextStmt}"`,
          ).toMatch(/^if\s*\(\s*\$LASTEXITCODE\s+-ne\s+0\s*\)/);
        }
      }
    };

    const agentsMd = fs.readFileSync(path.join(repoRoot, 'AGENTS.md'), 'utf8');
    assertExitCodeChecks('AGENTS.md', agentsMd, [
      'cargo test',
      'cargo clippy',
      'npx tsc',
      'npm test',
      'npm run build',
      'node scripts/check-tracked-secrets.mjs',
      'gitleaks',
    ]);

    const releaseVerifySkill = fs.readFileSync(
      path.join(repoRoot, '.agents', 'skills', 'ash-release-verify', 'SKILL.md'),
      'utf8',
    );
    assertExitCodeChecks('ash-release-verify/SKILL.md', releaseVerifySkill, [
      'cargo test',
      'cargo clippy',
      'npx tsc',
      'npm test',
      'node scripts/check-tracked-secrets.mjs',
      'gitleaks',
      'cargo audit',
      'cargo deny check',
      'npm run build',
    ]);
    expect(releaseVerifySkill).toContain('chỉ dùng `-Qa` trên bản sao QA đã cô lập sẵn `w4qa`');
  });

  it('runs_manage_workspace_hygiene_ps1_audit_and_guards_staged_dist_portable_and_locked_worktrees_on_windows', async () => {
    const proc = getNodeProcess();
    if (proc.platform !== 'win32') return;
    const cp = await loadBuiltin('child_process');
    const fs = await loadBuiltin('fs');
    const os = await loadBuiltin('os');
    const path = await loadBuiltin('path');

    const repoRoot = path.resolve(proc.cwd());
    const scriptPath = path.join(repoRoot, 'scripts', 'manage-workspace-hygiene.ps1');
    const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'ash-hygiene-test-'));
    const mainDir = path.join(sandbox, 'repo');
    const wtStaged = path.join(sandbox, '_ash-worktrees', 'wt-staged');
    const wtPortable = path.join(sandbox, '_ash-worktrees', 'wt-portable');
    const wtLocked = path.join(sandbox, '_ash-worktrees', 'wt-locked');
    const wtClean = path.join(sandbox, '_ash-worktrees', 'wt-clean');

    try {
      fs.mkdirSync(mainDir, { recursive: true });
      cp.spawnSync('git', ['init', '--initial-branch=main'], { cwd: mainDir, encoding: 'utf8' });
      cp.spawnSync('git', ['config', '--local', 'user.name', 'Test'], { cwd: mainDir, encoding: 'utf8' });
      cp.spawnSync('git', ['config', '--local', 'user.email', 'test@example.invalid'], {
        cwd: mainDir,
        encoding: 'utf8',
      });
      fs.writeFileSync(path.join(mainDir, '.gitignore'), '/dist-portable/\n');
      fs.writeFileSync(path.join(mainDir, 'README.md'), '# test\n');
      cp.spawnSync('git', ['add', '--all'], { cwd: mainDir, encoding: 'utf8' });
      cp.spawnSync('git', ['commit', '-m', 'chore: init'], { cwd: mainDir, encoding: 'utf8' });
      cp.spawnSync('git', ['update-ref', 'refs/remotes/origin/main', 'HEAD'], {
        cwd: mainDir,
        encoding: 'utf8',
      });

      fs.mkdirSync(path.dirname(wtStaged), { recursive: true });

      // 1. Staged-only diff (working tree matches HEAD, index differs) -> ineligible
      cp.spawnSync('git', ['worktree', 'add', '-b', 'chore/staged', wtStaged, 'origin/main'], {
        cwd: mainDir,
        encoding: 'utf8',
      });
      fs.writeFileSync(path.join(wtStaged, 'README.md'), '# staged only\n');
      cp.spawnSync('git', ['add', 'README.md'], { cwd: wtStaged, encoding: 'utf8' });
      fs.writeFileSync(path.join(wtStaged, 'README.md'), '# test\n');

      // 2. Gitignored dist-portable/ present -> ineligible (AGENTS.md §3.2)
      cp.spawnSync('git', ['worktree', 'add', '-b', 'chore/portable', wtPortable, 'origin/main'], {
        cwd: mainDir,
        encoding: 'utf8',
      });
      fs.mkdirSync(path.join(wtPortable, 'dist-portable'), { recursive: true });
      fs.writeFileSync(path.join(wtPortable, 'dist-portable', 'keep.txt'), 'keep');

      // 3. Locked worktree -> ineligible
      cp.spawnSync('git', ['worktree', 'add', '-b', 'chore/locked', wtLocked, 'origin/main'], {
        cwd: mainDir,
        encoding: 'utf8',
      });
      cp.spawnSync('git', ['worktree', 'lock', wtLocked], { cwd: mainDir, encoding: 'utf8' });

      // 4. Clean merged worktree -> eligible & branch deleted in same pass
      cp.spawnSync('git', ['worktree', 'add', '-b', 'chore/clean', wtClean, 'origin/main'], {
        cwd: mainDir,
        encoding: 'utf8',
      });

      const auditRes = cp.spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Action', 'audit', '-RepoRoot', mainDir],
        { cwd: mainDir, encoding: 'utf8' },
      );
      expect(auditRes.status, auditRes.stderr).toBe(0);
      expect(auditRes.stdout).toContain('EXTRA_WORKTREE_COUNT=4');
      expect(auditRes.stdout).toContain('wt-staged | standard=True | merged=True | locked=False | diff=True | untracked=0 | data=False | distPortable=False | eligible=False');
      expect(auditRes.stdout).toContain('wt-portable | standard=True | merged=True | locked=False | diff=False | untracked=0 | data=False | distPortable=True | eligible=False');
      expect(auditRes.stdout).toContain('wt-locked | standard=True | merged=True | locked=True | diff=False | untracked=0 | data=False | distPortable=False | eligible=False');
      expect(auditRes.stdout).toContain('wt-clean | standard=True | merged=True | locked=False | diff=False | untracked=0 | data=False | distPortable=False | eligible=True');

      const cleanRes = cp.spawnSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Action', 'clean-worktrees', '-Apply', '-RepoRoot', mainDir],
        { cwd: mainDir, encoding: 'utf8' },
      );
      expect(cleanRes.status, cleanRes.stderr).toBe(0);
      expect(cleanRes.stdout).toContain('CLEAN_WORKTREES_DONE worktrees_removed=1 worktrees_failed=0 branches_deleted=1');
      expect(fs.existsSync(wtClean)).toBe(false);
      expect(fs.existsSync(wtStaged)).toBe(true);
      expect(fs.existsSync(wtPortable)).toBe(true);
      expect(fs.existsSync(wtLocked)).toBe(true);
    } finally {
      cp.spawnSync('git', ['worktree', 'unlock', wtLocked], { cwd: mainDir, encoding: 'utf8' });
      for (const wt of [wtStaged, wtPortable, wtLocked, wtClean]) {
        cp.spawnSync('git', ['worktree', 'remove', '--force', wt], { cwd: mainDir, encoding: 'utf8' });
      }
      try {
        fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      } catch {
        // Ignore transient cleanup locks.
      }
    }
  }, 30_000);
});
