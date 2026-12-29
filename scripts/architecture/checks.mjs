import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, matchesGlob, resolve } from 'node:path';
import test from 'node:test';
import { compare, report } from './report.mjs';
import { commit } from './snapshot.mjs';

const a = 'src/features/flashcards/a.ts';
const b = 'src/features/workbench/b.ts';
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
  const msg = report(graph(edge(a, b + '\n::warning::[x](url)')), graph());
  assert.doesNotMatch(msg, /::warning::|\[x\]/);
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

test('đọc đúng SHA đã commit kể cả khi cây làm việc thay đổi', () => {
  const root = resolve(tmpdir());
  const dir = mkdtempSync(join(root, 'ash-git-test-'));
  // Không kế thừa Git index hoặc worktree của repo đang gọi bài kiểm thử.
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  const run = (cmd, args, env = {}) => execFileSync(cmd, args, {
    cwd: dir, encoding: 'utf8', env: { ...clean, GITHUB_STEP_SUMMARY: '', ...env },
  }).trim();
  const git = (...args) => run('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
    '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=disabled', '-c', 'core.autocrlf=false', ...args]);
  try {
    git('init', '-q');
    writeFileSync(join(dir, 'tsconfig.json'), '{"include":["src"]}');
    for (const file of [a, b]) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), 'export const value = 1;');
    }
    git('add', 'src', 'tsconfig.json');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    writeFileSync(join(dir, a), "import '../workbench/b';");
    git('commit', '-qam', 'head');
    writeFileSync(join(dir, a), 'export const value = 2;');
    const summary = run(process.execPath, [join(import.meta.dirname, 'report.mjs')], {
      ARCH_BASE_SHA: base, ARCH_HEAD_SHA: git('rev-parse', 'HEAD'),
    });
    assert.match(summary, /Import mới từ Thẻ ghi nhớ sang Bàn học\*\* · 1/);
    assert.ok(summary.includes(a + ' → ' + b));
  } finally {
    if (dirname(resolve(dir)) === root) rmSync(dir, { recursive: true, force: true });
  }
});

test('CI nhận thay đổi đơn lẻ của mã, luật, script QA và tài liệu đội', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8').replaceAll('\r\n', '\n');
  const filters = ci.split('filters: |\n')[1].split('\n\n')[0];
  function covers(name, files) {
    const block = filters.split(`            ${name}:\n`)[1].split(/\n            \w+:/)[0];
    const globs = [...block.matchAll(/- '([^']+)'/g)].map(m => m[1]);
    for (const file of files) assert.ok(globs.some(g => matchesGlob(file, g)), file);
  }
  covers('architecture', [a, 'package.json', 'package-lock.json', 'tsconfig.json',
    '.github/workflows/ci.yml', 'scripts/architecture/report.mjs']);
  covers('qa', ['scripts/qa/checks.mjs', 'scripts/qa/package-lock.json']);
  covers('frontend', ['.agents/agents/ash-po.md', 'docs/team/TEAM_CHARTER.md', 'tests/tooling/agentHooks.test.ts', 'scripts/design-system/ds-test.mjs']);
});
