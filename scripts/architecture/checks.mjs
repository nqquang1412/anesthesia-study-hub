import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, matchesGlob, resolve } from 'node:path';
import test from 'node:test';
import { enrichGraphData } from './ash-graph-enricher.mjs';
import {
  scanIpcBridge,
  scanMarkdownCodeLinks,
  scanSqliteTables,
  scanTsStaticIpcCalls,
  stripCommentsPreservingNewlines,
  verifyIpcIntegrity,
} from './ipc-bridge.mjs';
import { compare, report, verdict } from './report.mjs';
import { commit } from './snapshot.mjs';

const a = 'src/features/flashcards/a.ts';
const a2 = 'src/features/flashcards/a2.ts';
const b = 'src/features/workbench/b.ts';
const b2 = 'src/features/workbench/b2.ts';
const b3 = 'src/features/workbench/b3.ts';
const b4 = 'src/features/workbench/b4.ts';
const b5 = 'src/features/workbench/b5.ts';
const b6 = 'src/features/workbench/b6.ts';
const c = 'src/features/resources/c.ts';
const edge = (from, to, circular = false) => ({ from, to, circular });
const graph = (...edges) => ({ sha: 'abc', files: 3, edges, cycles: 0, cyclesWithTypes: 0 });

test('đánh dấu cả cạnh cũ vừa tham gia vòng, không nhắc lại vòng có sẵn', () => {
  const base = graph(edge(b, a));
  const head = graph(edge(b, a, true), edge(a, b, true));
  assert.deepEqual(compare(base, head).circular, head.edges);
  assert.deepEqual(compare(head, head).circular, []);
});

test('một import mới thay cho một import cũ vẫn cần đánh giá', () => {
  const change = compare(graph(edge(a, c)), graph(edge(a, b)));
  assert.deepEqual(change.reverse, [edge(a, b)]);
  assert.deepEqual(change.removed, [edge(a, c)]);
  const valid = compare(graph(), graph(edge(b, c)));
  assert.equal(valid.added.length, 1);
  assert.deepEqual(valid.reverse, []);
});

test('đổi tên trong cùng miền không phát sinh cảnh báo, chuyển miền phải hiện ra', () => {
  const old = graph(edge(a, b));
  const next = a.replace('a.ts', 'new.ts');
  assert.deepEqual(compare(old, graph(edge(next, b)), new Map([[a, next]])).added, []);
  assert.deepEqual(compare(old, graph(edge(c, b)), new Map([[a, c]])).added, [edge(c, b)]);
});

test('thiếu mốc chỉ báo số đo hiện tại, SHA sai không được coi là đồ thị rỗng', () => {
  const summary = report(graph(edge(a, b)), null);
  assert.match(summary, /Thiếu SHA nền/);
  assert.doesNotMatch(summary, /Import chéo thêm/);
  assert.throws(() => commit('--all'));
  assert.throws(() => commit('0'.repeat(40)));
});

test('báo cáo không chèn Markdown hoặc lệnh Actions từ tên tệp', () => {
  const dirtyHead = {
    ...graph(edge(a, b + '\n::warning::[x](url)')),
    ipc: {
      skipped: false,
      ok: false,
      registeredCount: 1,
      tsCoveredCount: 0,
      duplicateRegistrations: ['dup`\r::error::[pwn](https://evil.invalid)'],
      missingRustDefinitions: ['miss`<img src=x>'],
      unknownStaticInvokes: [
        { file: 'src/bad`\n::warning::[y](url)', line: 9, command: 'cmd\r##[error]inject' },
      ],
    },
  };
  const msg = report(dirtyHead, graph());
  assert.doesNotMatch(msg, /::warning::|::error::|##\[error\]|\[x\]|\[y\]|\[pwn\]|<img|\r/);
});

test('phân tích thực tách vòng kiểu, vòng giá trị và tệp kiểm thử', () => {
  const root = resolve(tmpdir());
  const dir = mkdtempSync(join(root, 'ash-architecture-test-'));
  const write = (name, content) => {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  const scan = () => JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, 'scan.mjs')], {
    cwd: dir, encoding: 'utf8',
  }));
  try {
    write('tsconfig.json', '{"compilerOptions":{"target":"ES2022"},"include":["src"]}');
    write(a, "import type { B } from '../workbench/b'; export type A = B;");
    write(b, "import '../flashcards/a'; export type B = string;");
    write('src/ignored.test.ts', "import './features/workbench/b';");
    const typed = scan();
    assert.equal(typed.files, 2);
    assert.equal(typed.cycles, 0);
    assert.ok(typed.cyclesWithTypes > 0);
    write(a, "import '../workbench/b';");
    const runtime = scan();
    assert.ok(runtime.cycles > 0);
    assert.equal(compare(typed, runtime).circular.length, 2);
  } finally {
    if (dirname(resolve(dir)) === root) rmSync(dir, { recursive: true, force: true });
  }
});

test('ca 1: tạo vòng import giá trị mới giữa hai tệp trước đó không có vòng thì chặn', () => {
  const base = graph(edge(b, c));
  const head = graph(edge(b, c, true), edge(c, b, true));
  const res = verdict(base, head);
  assert.equal(res.block, true);
  assert.ok(res.reasons.includes('circular'));
});

test('ca 2: đưa lại import giá trị từ Thẻ ghi nhớ sang Bàn học sau đợt 2 thì chặn', () => {
  const res = verdict(graph(), graph(edge(a, b)));
  assert.equal(res.block, true);
  assert.deepEqual(res.reasons, ['reverse']);
});

test('ca 3: xóa một phụ thuộc bị cấm và thêm một phụ thuộc bị cấm khác vẫn chặn chỗ thêm', () => {
  const res = verdict(graph(edge(a, b)), graph(edge(a2, b)));
  assert.equal(res.block, true);
  assert.deepEqual(res.reasons, ['reverse']);
  assert.deepEqual(res.diff.reverse, [edge(a2, b)]);
  assert.deepEqual(res.diff.removed, [edge(a, b)]);
});

test('ca 4: chỉ còn 7 vòng chứa cạnh kiểu và không có vòng giá trị thì cho qua', () => {
  const base = { ...graph(edge(b, c)), cycles: 0, cyclesWithTypes: 7 };
  const head = { ...graph(edge(b, c)), cycles: 0, cyclesWithTypes: 7 };
  const res = verdict(base, head);
  assert.equal(res.block, false);
  assert.deepEqual(res.reasons, []);
});

test('ca 5: quan hệ hợp lệ từ Bàn học sang Học liệu cho qua và ghi để rà soát', () => {
  const head = graph(edge(b2, c), edge(b3, c), edge(b4, c), edge(b5, c), edge(b6, c));
  const res = verdict(graph(), head);
  assert.equal(res.block, false);
  assert.equal(res.diff.added.length, 5);
  assert.deepEqual(res.diff.reverse, []);
});

test('ca 6: đổi tên tệp thuần túy trong cùng miền cho qua và không thêm cạnh mới', () => {
  const next = a.replace('a.ts', 'renamed.ts');
  const res = verdict(graph(edge(a, b)), graph(edge(next, b)), new Map([[a, next]]));
  assert.equal(res.block, false);
  assert.deepEqual(res.diff.added, []);
});

test('ca 7: thiếu SHA nền chỉ chặn khi bắt buộc có mốc nền như trên PR', () => {
  assert.deepEqual(verdict(null, graph(edge(a, b)), undefined, { requireBase: true }), {
    block: true,
    reasons: ['missing-base'],
  });
  assert.deepEqual(verdict(null, graph(edge(a, b)), undefined, { requireBase: false }), {
    block: false,
    reasons: [],
  });
});

function createGitFixture() {
  const root = resolve(tmpdir());
  const dir = mkdtempSync(join(root, 'ash-git-test-'));
  // Không kế thừa Git index hoặc worktree của repo đang gọi bài kiểm thử.
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=disabled', '-c', 'core.autocrlf=false', ...args], {
    cwd: dir, encoding: 'utf8', env: { ...clean, GITHUB_STEP_SUMMARY: '', GITHUB_OUTPUT: '' },
  }).trim();
  const runReport = (env = {}) => spawnSync(process.execPath, [join(import.meta.dirname, 'report.mjs')], {
    cwd: dir, encoding: 'utf8', env: { ...clean, GITHUB_STEP_SUMMARY: '', GITHUB_OUTPUT: '', ...env },
  });
  const write = (name, content) => {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  const cleanup = () => {
    if (dirname(resolve(dir)) === root) rmSync(dir, { recursive: true, force: true });
  };
  return { dir, git, runReport, write, cleanup };
}

test('đọc đúng SHA đã commit kể cả khi cây làm việc thay đổi', () => {
  const { git, runReport, write, cleanup } = createGitFixture();
  try {
    git('init', '-q');
    write('tsconfig.json', '{"include":["src"]}');
    for (const file of [a, b]) write(file, 'export const value = 1;');
    git('add', 'src', 'tsconfig.json');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    write(a, "import '../workbench/b';");
    git('commit', '-qam', 'head');
    write(a, 'export const value = 2;');
    const proc = runReport({ ARCH_BASE_SHA: base, ARCH_HEAD_SHA: git('rev-parse', 'HEAD') });
    assert.equal(proc.status, 2);
    const summary = proc.stdout;
    assert.match(summary, /Import mới từ Thẻ ghi nhớ sang Bàn học\*\* · 1/);
    assert.ok(summary.includes(a + ' → ' + b));
    assert.match(summary, /Kết luận:\*\* ⛔ Chặn/);
  } finally {
    cleanup();
  }
});

test('báo lỗi khi import nội bộ thiếu đích, kể cả kiểu và alias, trước khi lọc đồ thị', () => {
  const { git, runReport, write, cleanup } = createGitFixture();
  try {
    git('init', '-q');
    write('tsconfig.json', JSON.stringify({
      compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } }, include: ['src'],
    }));
    write(a, [
      "import 'react'; import '@tauri-apps/api/core';",
      "import './styles.css'; import '../assets/icon.svg?raw'; import './fixture.json';",
      "export { value } from '@/features/resources/c';",
    ].join('\n'));
    write(c, 'export const value = 1;');
    write('src/ignored.test.ts', "import './missing';");
    git('add', 'src', 'tsconfig.json');
    git('commit', '-qm', 'valid');
    const base = git('rev-parse', 'HEAD');
    const valid = runReport({ ARCH_BASE_SHA: '', ARCH_HEAD_SHA: base, ARCH_REQUIRE_BASE: 'false' });
    assert.equal(valid.status, 0, valid.stdout);
    assert.ok(valid.stdout.includes('| 2 | 1 | 1 | 0 | 0 |'));

    for (const specifier of ['../workbench/missing', './missing.ts', './missing.tsx', '@/missing']) {
      write(a, specifier.startsWith('@')
        ? `import type { T } from '${specifier}'; export type U = T;`
        : `export { value } from '${specifier}';`);
      git('commit', '-qam', 'missing');
      const proc = runReport({ ARCH_BASE_SHA: base, ARCH_HEAD_SHA: git('rev-parse', 'HEAD'), ARCH_REQUIRE_BASE: 'true' });
      assert.equal(proc.status, 1, proc.stdout);
      assert.match(proc.stdout, /Không phân giải được import nội bộ/);
      assert.ok(proc.stdout.includes(a + ' → ' + specifier.replace('@', '_')), proc.stdout);
      assert.doesNotMatch(proc.stdout, /Đạt luật bắt buộc/);
    }
  } finally {
    cleanup();
  }
});

test('nhánh cũ tách trước khi dọn import ngược so theo merge-base nên không bị chặn nhầm', () => {
  const { git, runReport, write, cleanup } = createGitFixture();
  try {
    git('init', '-q');
    write('tsconfig.json', '{"include":["src"]}');
    write(b, 'export const value = 1;');
    write(a, "import '../workbench/b';");
    git('add', 'src', 'tsconfig.json');
    git('commit', '-qm', 'b0-before-cleanup');
    const b0 = git('rev-parse', 'HEAD');
    write(a, 'export const value = 1;');
    git('commit', '-qam', 'b1-main-cleaned');
    const b1 = git('rev-parse', 'HEAD');
    git('checkout', '-q', '-b', 'side', b0);
    write(b, 'export const value = 2;');
    git('commit', '-qam', 'h-side-change');
    const head = git('rev-parse', 'HEAD');
    const proc = runReport({ ARCH_BASE_SHA: b1, ARCH_HEAD_SHA: head, ARCH_REQUIRE_BASE: 'true' });
    assert.equal(proc.status, 0);
    assert.match(proc.stdout, /Import mới từ Thẻ ghi nhớ sang Bàn học\*\* · 0/);
    assert.match(proc.stdout, /Kết luận:\*\* ✅ Đạt luật bắt buộc/);
    assert.match(proc.stdout, /merge-base/);
  } finally {
    cleanup();
  }
});

test('thiếu SHA nền với ARCH_REQUIRE_BASE=true thoát mã 2 và kết luận chặn', () => {
  const { git, runReport, write, cleanup } = createGitFixture();
  try {
    git('init', '-q');
    write('tsconfig.json', '{"include":["src"]}');
    write(a, 'export const value = 1;');
    git('add', 'src', 'tsconfig.json');
    git('commit', '-qm', 'only-commit');
    const proc = runReport({ ARCH_BASE_SHA: '', ARCH_HEAD_SHA: git('rev-parse', 'HEAD'), ARCH_REQUIRE_BASE: 'true' });
    assert.equal(proc.status, 2);
    assert.match(proc.stdout, /Kết luận:\*\* ⛔ Chặn — PR thiếu SHA nền/);
  } finally {
    cleanup();
  }
});

test('CI nhận thay đổi đơn lẻ của mã, luật, script QA và tài liệu đội', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8').replaceAll('\r\n', '\n');
  const filters = ci.split('filters: |\n')[1].split('\n\n')[0];
  function globsFor(name) {
    const block = filters.split(`            ${name}:\n`)[1].split(/\n            \w+:/)[0];
    return [...block.matchAll(/- '([^']+)'/g)].map(m => m[1]);
  }
  function covers(name, files) {
    const globs = globsFor(name);
    for (const file of files) assert.ok(globs.some(g => matchesGlob(file, g)), file);
  }
  function misses(name, files) {
    const globs = globsFor(name);
    for (const file of files) assert.equal(globs.some(g => matchesGlob(file, g)), false, file);
  }
  covers('architecture', [a, 'package.json', 'package-lock.json', 'tsconfig.json',
    '.github/workflows/ci.yml', 'scripts/architecture/report.mjs', 'src-tauri/src/lib.rs']);
  misses('architecture', ['README.md', 'docs/PRODUCT.md', 'docs/RUNBOOK.md']);
  covers('qa', ['scripts/qa/checks/checks.mjs', 'scripts/qa/package-lock.json']);
  covers('frontend', ['.agents/agents/ash-po.md', 'docs/team/TEAM_CHARTER.md', 'tests/tooling/agentHooks.test.ts', 'scripts/design-system/ds-test.mjs']);
});

test('job ASH Architecture ở chế độ chặn và yêu cầu SHA nền trên PR', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8').replaceAll('\r\n', '\n');
  const arch = ci.split('\n  architecture:\n')[1].split('\n  qa:\n')[0];
  assert.doesNotMatch(arch, /^    continue-on-error:/m);
  assert.ok(arch.includes("ARCH_REQUIRE_BASE: ${{ github.event_name == 'pull_request' }}"));
  assert.ok(arch.includes('exit 1'));
  assert.ok(arch.includes('steps.report.outputs.verdict'));
});

test('cầu nối 155 lệnh Tauri IPC khớp 100% với Rust handlers, không có invoke tĩnh mồ côi và làm giàu đồ thị idempotent', () => {
  const ipc = verifyIpcIntegrity(process.cwd());
  assert.equal(ipc.skipped, false);
  assert.equal(ipc.ok, true);
  assert.equal(ipc.registeredCount, 155);
  assert.deepEqual(ipc.duplicateRegistrations, []);
  assert.deepEqual(ipc.missingRustDefinitions, []);
  assert.deepEqual(ipc.unknownStaticInvokes, []);

  const bridge = scanIpcBridge(process.cwd());
  assert.ok(bridge.rustDefinitions.has('study_create_session'));
  assert.ok(bridge.rustDefinitions.has('flashcard_counts_by_questions'));
  assert.ok(bridge.rustDefinitions.has('knowledge_list_book_study_links'));
  assert.ok(bridge.rustDefinitions.has('resource_pin'));
  assert.ok(bridge.rustDefinitions.has('studio_report'));
  assert.ok(bridge.rustDefinitions.has('studio_exam_missed_cards_cram'));
  assert.ok((bridge.tsCallers.get('study_create_session') ?? []).length > 0);
  assert.ok((bridge.tsCallers.get('flashcard_counts_by_questions') ?? []).length > 0);
  assert.ok((bridge.tsCallers.get('knowledge_list_book_study_links') ?? []).length > 0);
  assert.ok((bridge.tsCallers.get('studio_report') ?? []).length > 0);
  assert.ok((bridge.tsCallers.get('studio_exam_missed_cards_cram') ?? []).length > 0);

  const tables = scanSqliteTables(process.cwd());
  assert.ok(tables.length >= 46);

  const mockGraph = { nodes: [], links: [] };
  const pass1 = enrichGraphData(mockGraph, process.cwd());
  const pass2 = enrichGraphData(mockGraph, process.cwd());
  assert.equal(pass1.ipcCommands, 155);
  assert.equal(pass1.totalNodes, pass2.totalNodes);
  assert.equal(pass1.totalEdges, pass2.totalEdges);
});

test('cổng ASH Architecture chặn theo đúng SHA đã commit khi lệnh invoke tĩnh không khớp generate_handler!', () => {
  const { git, runReport, write, cleanup } = createGitFixture();
  try {
    git('init', '-q');
    write('tsconfig.json', '{"include":["src"]}');
    write('src-tauri/src/lib.rs', 'fn app() { tauri::generate_handler![commands::demo::ok_cmd]; }');
    write('src-tauri/src/commands/demo.rs', '#[tauri::command]\npub fn ok_cmd() {}');
    write(a, "function invoke(_c: string) {}\ninvoke('ok_cmd');");
    git('add', 'src', 'src-tauri', 'tsconfig.json');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');

    write(a, "function invoke(_c: string) {}\ninvoke('missing_ipc_cmd');");
    git('commit', '-qam', 'head-broken-ipc');
    const head = git('rev-parse', 'HEAD');

    // Sửa lại cây làm việc chưa commit để chứng minh report.mjs chỉ xét đúng blob tại SHA đã commit
    write(a, "function invoke(_c: string) {}\ninvoke('ok_cmd');");

    const proc = runReport({ ARCH_BASE_SHA: base, ARCH_HEAD_SHA: head, ARCH_REQUIRE_BASE: 'true' });
    assert.equal(proc.status, 2, proc.stdout);
    assert.match(proc.stdout, /lệch đăng ký Tauri IPC/);
    assert.match(proc.stdout, /missing_ipc_cmd/);
  } finally {
    cleanup();
  }
});

test('parser IPC và Markdown chống sibling-prefix traversal, comment block, #[cfg] và phép so sánh < xuyên dòng', () => {
  const root = resolve(tmpdir());
  const baseDir = mkdtempSync(join(root, 'ash-ipc-edge-'));
  const repoDir = join(baseDir, 'repo');
  const siblingDir = join(baseDir, 'repo-secrets');
  try {
    mkdirSync(join(repoDir, 'src-tauri', 'src', 'commands'), { recursive: true });
    mkdirSync(join(repoDir, 'src'), { recursive: true });
    mkdirSync(join(repoDir, 'docs'), { recursive: true });
    mkdirSync(siblingDir, { recursive: true });

    writeFileSync(join(siblingDir, 'leak.rs'), 'pub fn leaked() {}');
    writeFileSync(join(repoDir, 'keystore.properties'), 'storePassword=dummy');
    writeFileSync(
      join(repoDir, 'docs', 'GUIDE.md'),
      [
        '[Ngoài repo anh em](../../repo-secrets/leak.rs)',
        '[Tệp bí mật nội bộ](../keystore.properties)',
        '[Tệp hợp lệ](../src/ok.ts)',
      ].join('\n'),
    );

    writeFileSync(
      join(repoDir, 'src-tauri', 'src', 'lib.rs'),
      [
        '/* tauri::generate_handler![commands::fake::commented_out] */',
        'fn run() {',
        '  tauri::generate_handler![',
        '    // chú thích có ngoặc vuông [docs]',
        '    #[cfg(target_os = "android")]',
        '    commands::demo::android_cmd,',
        '    commands::demo::alpha_cmd, commands::demo::beta_cmd',
        '  ];',
        '}',
      ].join('\n'),
    );

    writeFileSync(
      join(repoDir, 'src-tauri', 'src', 'commands', 'demo.rs'),
      [
        '/* #[tauri::command] pub fn ghost_cmd() {} */',
        '#[tauri::command]',
        '// gọi fn helper_not_a_cmd trước hàm thật',
        'pub async fn android_cmd() {}',
        '#[tauri::command]',
        'pub fn alpha_cmd() {}',
        'command!(beta_cmd);',
      ].join('\n'),
    );

    writeFileSync(
      join(repoDir, 'src', 'ok.ts'),
      [
        "// Legacy: invoke('removed_old_cmd');",
        "/* request('commented_block_cmd'); */",
        "const api = { request: (_x: string) => {} }; api.request('not_tauri_ipc');",
        'const request = 1; const max = 5;',
        "if (request < max) { const fn = () => ('dark_mode'); void fn; }",
        'function invoke<T>(_c: string): T { return undefined as unknown as T; }',
        "invoke<Record<string, Array<{ a: number; cb: () => void }>>>(\n  'alpha_cmd'\n);",
      ].join('\n'),
    );

    const links = scanMarkdownCodeLinks(repoDir);
    assert.deepEqual(
      links.map((l) => l.targetFile),
      ['src/ok.ts'],
    );

    const ipc = verifyIpcIntegrity(repoDir);
    assert.equal(ipc.ok, true, JSON.stringify(ipc));
    assert.equal(ipc.registeredCount, 3);
    assert.equal(ipc.tsCoveredCount, 1);
    assert.deepEqual(ipc.unknownStaticInvokes, []);

    const cleanTs = stripCommentsPreservingNewlines(
      readFileSync(join(repoDir, 'src', 'ok.ts'), 'utf8'),
      'ts',
    );
    const hits = scanTsStaticIpcCalls(cleanTs);
    assert.equal(hits.length, 1);
    assert.equal(hits[0].command, 'alpha_cmd');
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});
