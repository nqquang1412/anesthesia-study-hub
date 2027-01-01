import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { matchesGlob } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { catalog, verifyCatalog } from './ds-catalog.mjs';
import { css, dialog, fixture, panel, primitive, tsx } from './ds-fixtures.mjs';
import { measure } from './ds-measure.mjs';
import { advance, allowedSites, check, debtFile, milestoneSignals, selectBase, serialize, snapshot } from './ds-ratchet.mjs';
import { analyzeTypography, ENFORCED_SURFACES, EXISTING_FONT_SHORTHAND_DEBT, SETTINGS_SURFACES, STUDIO_SURFACES, STUDY_SETUP_SURFACES, TYPE_ROLES } from './ds-scale-check.mjs';
import { deck, imeFile, imeNames, productFile, readSources } from './ds-source.mjs';

const original = await measure(fixture());
const lock = snapshot(original);

function changed(file, transform) {
  const files = fixture();
  const source = files.get(file);
  const next = transform(source);
  assert.notEqual(next, source);
  files.set(file, next);
  return measure(files);
}

function rejects(result, rule) {
  // Dùng chính kết quả vi phạm làm mốc mới cũng phải trượt.
  const wrong = snapshot(result);
  const issues = check(result, wrong, lock);
  assert.ok(issues.some(d => d.rule === rule), JSON.stringify(issues));
}

test('nguồn hợp lệ, token xuyên CSS/TSX, IME, utility, số theo tệp và ngoại lệ 4+1', () => {
  assert.deepEqual(check(original, JSON.parse(serialize(lock)), lock), []);
  assert.equal(original.z.length, 3);
  assert.equal(original.heights[0].name, 'min-h-touch');
  assert.equal(original.counts.media, 1);
  assert.equal(original.counts.container, 2);
  assert.equal(lock.styles[dialog], 4);
  assert.equal(lock.styles[panel], 1);
  assert.equal(lock.exceptions.length, 5);
  assert.equal(original.uses.get('--deck-teal')[0].file, deck + 'FlashcardsView.tsx');
  for (const name of imeNames) assert.equal(original.defs.get(name)[0].kind, 'runtime');
});

test('phạm vi bao gồm src/features và tách test, helper, fixture', () => {
  for (const file of [css, tsx, imeFile, 'src/testimonials.ts']) assert.ok(productFile(file));
  for (const file of ['src/__tests__/a.ts', 'src/a.spec.tsx', 'src/test/s.css', 'src/x.test.ts',
    'src/fixtures/f.ts', 'src/app/appSmokeFixture.ts', 'src/styles/testCss.ts']) assert.ok(!productFile(file));
});

test('v4 → v5 chỉ chuyển đúng hai style PDF sang nhóm có tên, vẫn khóa vị trí khác', async () => {
  const pdf = 'src/features/library/PdfPageCanvas.tsx';
  const old = ['6aad564562b2105bf93ec891', '8e2f48ed2dca4e6a1c132cfd'];
  const current = ['9fd3c875fe9888469ed77354', '2c45572bb53dbb1f660340b8'];
  const other = '117251ac049c05934cfaf3dc';
  const sites = {
    [pdf]: { style: [...old, other], 'style-expression': old },
    [tsx]: { style: old },
  };
  const migrated = allowedSites({ version: 4, sites });
  assert.deepEqual(migrated[pdf].style, [...current, other]);
  assert.deepEqual(migrated[pdf]['style-expression'], old);
  assert.deepEqual(migrated[tsx].style, old);
  assert.deepEqual(sites[pdf].style, [...old, other]);
  assert.deepEqual(allowedSites({ version: 5, sites }), sites);
  assert.deepEqual(allowedSites({ version: 4, sites: { [pdf]: { style: [old[0]] } } })[pdf].style, [current[0]]);

  const moved = await changed(tsx, s => s.replace('className="min-h-touch', 'role="group" className="min-h-touch'));
  for (const version of [4, 5]) {
    const issues = check(moved, snapshot(moved), snapshot(original, ['RM-15'], version));
    assert.ok(issues.some(d => d.rule === 'style'));
  }
});

test('v5 → v6 chỉ chuyển đúng hai style khung trang PDF khi bọc .pdf-reader-body/.pdf-reader-stage', () => {
  const reader = 'src/features/library/PdfReaderPane.tsx';
  const old = ['7627b5848cfaf1ede1f0c6b1', '991ac28b0122c5a940f11581'];
  const current = ['6a5cc1ff728312fa3ce2cebd', 'df3d91f839a2b983c40eafef'];
  const other = '117251ac049c05934cfaf3dc';
  const sites = {
    [reader]: { style: [...old, other] },
    [tsx]: { style: old },
  };
  const migrated = allowedSites({ version: 5, sites });
  assert.deepEqual(migrated[reader].style, [...current, other]);
  assert.deepEqual(migrated[tsx].style, old);
  assert.deepEqual(sites[reader].style, [...old, other]);
  assert.deepEqual(allowedSites({ version: 6, sites }), sites);
});

test('đổi thứ tự đọc, import, dòng và chú thích không chuyển nợ', async () => {
  const files = fixture();
  files.set(css, '@import "demo.css";\n/* z-index: 45; color: #abc */\n' + files.get(css));
  files.set(dialog, "import { X } from './X';\n\n// var(--missing) #abc\n" + files.get(dialog));
  const next = await measure(new Map([...files].reverse()));
  assert.deepEqual(check(next, lock, lock), []);
  assert.equal(catalog(next), catalog(original));
});

for (const [file, snippet, rule] of [
  [css, '.new { fill: #abcdef; }', 'hex'],
  [primitive, '.new { color:#f1f1f1; }', 'hex'],
  [primitive, '.new { --shade: #ffee0099; }', 'hex'],
  [tsx, 'const colors = ["#abc", "#abcf"];', 'hex'],
  [tsx, 'const cls = "hover:text-[#ff00aa]";', 'hex'],
  [css, '.new { z-index: -1 !important; }', 'z-index'],
  [css, '.new { Z-INDEX: 0; }', 'z-index'],
  [css, '.new { z-index: calc(var(--z-overlay) + 1); }', 'z-index'],
  [css, '.new { z-index: var(--z-overlay, 2); }', 'z-index'],
  [css, '.new { @apply md:z-40; }', 'z-index'],
  [css, '@source inline("z-50");', 'z-index'],
  [tsx, 'const item = <Box zIndex={8} />;', 'z-index'],
  [tsx, 'el.style["setProperty"]("z-index", "0");', 'z-index'],
  [tsx, 'const s = { zIndex: 12 };', 'z-index'],
  [tsx, 'const s = { "zIndex": "35" };', 'z-index'],
  [tsx, 'const s = { ["z-index"]: -8 };', 'z-index'],
  [tsx, 'const s = { ["z" + "Index"]: 30 };', 'z-index'],
  [tsx, 'el.style.zIndex = "1";', 'z-index'],
  [tsx, 'el.style["zIndex"] = "1";', 'z-index'],
  [tsx, 'el.style.setProperty("z-index", "1");', 'z-index'],
  [tsx, 'el.style.cssText = "position:absolute; z-index:4";', 'z-index'],
  [tsx, 'const s = <b style={{ zIndex: ok ? 10 : 20 }} />;', 'z-index'],
  ...['z-10', 'z-0', '-z-20', '!z-30', 'z-50!', 'z-[999]', 'z-[-1]', 'z-[calc(1+2)]', 'hover:!z-[9]',
    '[z-index:80]', 'md:[z-index:-2]', '[&>div]:focus:z-50', 'hover:-z-10!', 'z-(--ink)'].map(cls =>
    [tsx, `const s = <div className="${cls}" />;`, 'z-index']),
  [tsx, 'const cls = `sm:z-${level}`;', 'z-index'],
  [tsx, 'const cls = "z-" + "99";', 'z-index'],
  [css, '.new { inset: var(--missing, 4px); }', 'var() thiếu'],
  [tsx, 'const s = "var(--missing)";', 'var() thiếu'],
  [tsx, 'const s = "bg-(--missing)";', 'var() thiếu'],
  [css, '.new { --unused: var(--ink); }', 'unused'],
  [css, '.new { --dead-a: var(--dead-b); --dead-b: var(--dead-a); }', 'unused'],
  [css, '.new { /* stylelint-disable */ color: red; }', 'stylelint'],
  [css, '.new { border-radius: 9px; }', 'stylelint'],
  [css, '.new { font-size: 12px; }', 'stylelint'],
  [tsx, 'const s = { color: "white" };', 'strict-inline'],
  [tsx, 'const s = "text-[11px]";', 'strict-utility'],
  [tsx, 'const s = "rounded-[18px]";', 'strict-utility'],
  [tsx, 'const s = "md:mt-[3px]";', 'spacing'],
  [tsx, 'const s = "min-[369px]:hidden";', '@media'],
  [tsx, 'const s = "@max-[16rem]:block";', '@container'],
  [css, '.new { transition: opacity 500ms ease-in; }', 'motion'],
  [css, '.new { padding: 0 16px; }', 'spacing'],
  [css, '.new { padding: var(--space-4) 16px; }', 'spacing-mixed'],
  [css, '.new { padding: var(--space-4, 16px); }', 'spacing-mixed'],
  [css, '.new { gap: min(var(--space-4), calc(0px + .5rem)); }', 'spacing-mixed'],
  [css, '.new { margin: env(safe-area-inset-left, max(0px, 2px)); }', 'spacing'],
  [css, '.new { margin: auto 0 -4px; }', 'spacing'],
  [tsx, 'const cls = "data-[open]:[padding:0_16px]";', 'spacing'],
  [tsx, 'const cls = "md:p-[var(--space-4)_16px]";', 'spacing-mixed'],
  [css, '@media (width >= 820px) { .x { display: grid; } }', '@media'],
  [css, '@container test (width < 32rem) { .x { display: grid; } }', '@container'],
  [tsx, 'const cls = "min-h-12";', 'min-height-48'],
  [dialog, 'const fifth = <div style={{ background: "var(--bg-surface)" }} />;', 'var() thiếu'],
  [panel, 'const fake = "var(--bg-surface)";', 'var() thiếu'],
]) {
  test(`chặn ${rule} · ${snippet}`, async () => rejects(await changed(file, s => s + '\n' + snippet), rule));
}

test('chặn đổi ngữ cảnh trong cùng tệp, kể cả cùng số lượng', async () => {
  rejects(await changed(dialog, s => s.replace('restore-preflight-meta', 'other')), 'var() thiếu');
  rejects(await changed(dialog, s => s.replace('data-testid=', 'id=')), 'var() thiếu');
  rejects(await changed(dialog, s => s.replace('div data-testid=', 'div id=')), 'var() thiếu');
  rejects(await changed(panel, s => s.replace('backup-kind-', 'backup-row-')), 'var() thiếu');
  rejects(await changed(tsx, s => s.replace('"old"', '"new"')), 'style');
  rejects(await changed(css, s => s.replace('.old', '.new')), 'stylelint');
});

test('không bù bằng cách xóa lần dùng cũ rồi nhân đôi một lần dùng còn nợ', async () => {
  const extra = await changed(dialog, s => s.replace('restore-preflight-meta', 'restore-preflight-disk-info'));
  rejects(extra, 'var() thiếu');
  rejects(extra, 'style');
});

test('trần D2 vẫn áp dụng khi mọi khai báo đều dùng token và mốc đã bị thay', async () => {
  for (const [rule, prefix, prop, n, unit] of [
    ['layers', 'z', 'z-index', 9, ''], ['radius', 'r', 'border-radius', 7, 'px'],
    ['duration', 'time', 'transition-duration', 5, 'ms'],
  ]) {
    const added = Array.from({ length: n }, (_, i) =>
      `.item${i} { --${prefix}-${i}: ${i + 1000}${unit}; ${prop}: var(--${prefix}-${i}); }`
    ).join('\n');
    rejects(await changed(css, s => s + added), rule);
  }
  const extraEase = '.new { transition-timing-function: ease-in, ease-out, steps(2); }';
  rejects(await changed(css, s => s + extraEase), 'easing');
  rejects(await changed(css, s => s + '.new { gap: 2rem; }'), 'spacing > 20%');
});

test('stylelint kiểm độc lập cả bốn nhóm thuộc tính', async () => {
  const r = await changed(css, s => s + '.new { color:red; z-index:2; border-radius:1px; font-size:15px; }');
  const warnings = r.debts.filter(d => d.rule === 'stylelint' && d.context === '.new');
  assert.deepEqual(warnings.map(d => d.prop).sort(), ['border-radius', 'color', 'font-size', 'z-index']);
});

test('chặn chuyển nợ sang tệp khác và đổi cả mốc để bù', async () => {
  const files = fixture();
  files.set('src/features/Other.tsx', files.get(tsx));
  files.delete(tsx);
  rejects(await measure(files), 'style');
  files.set('src/features/Other.tsx', files.get(dialog));
  files.delete(dialog);
  rejects(await measure(files), 'var() thiếu');
});

test('không công nhận token không có nguồn runtime hoặc chỉ có trong chú thích', async () => {
  for (const name of imeNames) {
    rejects(await changed(imeFile, s => s.replace(`root.style.setProperty('${name}'`, `// root.style.setProperty('${name}'`)), 'IME.setProperty');
  }
  rejects(await changed(imeFile, s => s.replace('document.documentElement', 'other')), 'IME.setProperty');
  rejects(await changed(deck + 'FlashcardsView.tsx', s => '//' + s), 'CSS → TSX');
  rejects(await changed(deck + 'clozeReview.css', () => ''), 'var() thiếu');
});

test('từ chối nới trần, sửa dấu vết, thêm ngoại lệ, đổi chủ hoặc kéo hạn', () => {
  for (const tamper of [
    x => x.version++, x => x.started.pop(), x => x.started.push('RM-15'), x => x.styles[dialog]++, x => x.caps.radius++, x => x.caps.easing++,
    x => x.exceptions.push(x.exceptions[0]), x => x.exceptions[0].owner = 'other',
    x => x.exceptions[0].expires = 'RM-32', x => x.sites[dialog].style.pop(), x => x.extra = true,
  ]) {
    const modified = structuredClone(lock);
    tamper(modified);
    assert.ok(check(original, modified, lock).length);
  }
});

for (const [label, env, local = ''] of [
  ['PR có mã nhánh', { GITHUB_HEAD_REF: 'ds/rm-31_preflight' }],
  ['PR chỉ có số Issue', { GITHUB_HEAD_REF: 'fix/215-restore', DS_PR_TITLE: '[DS] RM-31a · sửa' }],
  ['push', { GITHUB_REF_NAME: 'main', DS_PUSH_TITLE: 'fix(settings): RM-31 · sửa\nmô tả' }],
  ['workflow_dispatch', { GITHUB_REF_NAME: 'fix/RM-31a' }],
  ['cục bộ', {}, 'fix/rm-31_restore'],
  ['mốc chỉ định', { DS_MILESTONE: '31' }],
  ['tín hiệu xung đột', { GITHUB_HEAD_REF: 'ds/rm-31_preflight', DS_PR_TITLE: 'RM-32', DS_MILESTONE: 'RM-15' }],
]) {
  test(`chặn đúng hạn trên ${label} dù mốc chưa cập nhật`, () => {
    const signals = milestoneSignals(env, local);
    const issues = check(original, lock, lock, signals);
    assert.equal(issues.filter(d => d.value.includes('Đã đến RM-31')).length, 5);
    assert.deepEqual(advance(lock, signals), ['RM-15', 'RM-31']);
  });
}

test('nhắc hạn, số Issue, RM khác và thiếu metadata không tự kích hoạt RM-31', () => {
  for (const env of [
    {}, { GITHUB_HEAD_REF: 'fix/215-restore-preflight' },
    { GITHUB_HEAD_REF: 'ds/181-ci-ratchet', DS_PR_TITLE: 'chore(ds): khóa nợ CSS và ngoại lệ hạn RM-31 (#181)' },
    { DS_PR_TITLE: '[DS] RM-15c · khóa nợ trước RM-31' },
    { GITHUB_REF_NAME: 'main', DS_PUSH_TITLE: 'RM-32 · sửa\nRM-31' },
    { GITHUB_REF_NAME: 'fix/RM-310' }, { GITHUB_HEAD_REF: 'fix/215', DS_MILESTONE: 'RM-35' },
  ]) assert.deepEqual(check(original, lock, lock, milestoneSignals(env)), []);
  assert.throws(() => milestoneSignals({ DS_MILESTONE: 'invalid' }), /DS_MILESTONE/);
});

test('mốc đã ghi có hiệu lực khi mất metadata, không lùi được và không thể khôi phục ngoại lệ', async () => {
  const started = advance(lock, new Set(['RM-31']));
  assert.ok(check(original, snapshot(original, started), lock).length);
  const files = fixture();
  for (const file of [dialog, panel]) files.set(file, files.get(file).replaceAll('--bg-surface', '--ink'));
  const clean = await measure(files);
  const next = snapshot(clean, started);
  assert.deepEqual(check(clean, next, lock, new Set(['RM-31'])), []);
  assert.deepEqual(check(clean, next, next), []);
  assert.ok(check(clean, snapshot(clean), next).length);
  assert.ok(check(original, lock, next).length);
  assert.ok(check(original, snapshot(original, started), next).length);
});

test('hạn được đối chiếu riêng trên từng ngoại lệ, không suy diễn thứ tự số RM', () => {
  const split = structuredClone(original);
  split.exceptions[0].expires = 'RM-20';
  const before = snapshot(split);
  const after = snapshot(split, ['RM-15', 'RM-20']);
  assert.equal(check(split, after, before).length, 1);
  assert.equal(check(split, snapshot(split, ['RM-15', 'RM-31']), before).length, 4);
});

test('nguồn mốc CI phải khác HEAD chứa PR, kể cả dispatch và push đầu nhánh', () => {
  const head = 'a'.repeat(40), base = 'b'.repeat(40), parent = 'c'.repeat(40);
  const fakeGit = common => (...args) => {
    if (args[0] === 'merge-base') return common;
    if (args.at(-1) === 'HEAD') return head;
    if (args.at(-1) === 'HEAD^1') return parent;
    if (args.at(-1) === base + '^{commit}') return base;
    throw Error('Thiếu lịch sử');
  };
  assert.equal(selectBase({ DS_BASE_SHA: base }, fakeGit(head)), base);
  for (const env of [{}, { DS_BASE_SHA: '' }, { DS_BASE_SHA: '0'.repeat(40) }, { DS_BASE_SHA: head }]) {
    assert.equal(selectBase(env, fakeGit(base)), base);
    assert.equal(selectBase(env, fakeGit(head)), parent);
  }
  assert.throws(() => selectBase({}, fakeGit('')), /tin cậy/);
  assert.throws(() => selectBase({}, () => head), /tin cậy/);
  assert.throws(() => selectBase({ DS_BASE_SHA: base }, () => head), /tin cậy/);
  assert.throws(() => selectBase({ DS_BASE_SHA: 'f'.repeat(40) }, fakeGit(head)), /Thiếu lịch sử/);
  assert.throws(() => selectBase({ DS_BASE_SHA: 'HEAD' }, fakeGit(head)), /không hợp lệ/);
});

test('xóa nợ phải thu hẹp mốc, không thể phục hồi nợ cũ bằng mốc cũ', async () => {
  const reduced = await changed(dialog, s => s.replace('var(--bg-surface)', 'var(--ink)'));
  const next = snapshot(reduced);
  assert.ok(check(reduced, lock, lock).length);
  assert.deepEqual(check(reduced, next, lock), []);
  assert.ok(check(original, lock, next).some(d => d.rule === 'RM-31'));
  const smaller = await changed(tsx, s => s.replace(/style=\{\{.*?\}\}/, ''));
  assert.deepEqual(check(smaller, snapshot(smaller), lock), []);
  assert.ok(check(original, lock, snapshot(smaller)).some(d => d.rule === 'style'));
});

test('dùng token z-index, primitive có người dùng và ba theme hợp lệ', async () => {
  const files = fixture();
  files.set(primitive, files.get(primitive).replace('--ink:', '--paper: #fff; --ink:'));
  files.set(css, files.get(css) + '.demo { background: var(--paper); }');
  files.set(tsx, files.get(tsx) + '\nconst s = "md:z-[var(--z-overlay)] [z-index:var(--z-overlay)]";');
  const valid = await measure(files);
  assert.deepEqual(check(valid, lock, lock), []);
  assert.equal(valid.z.length, 5);
  const doc = catalog(valid);
  for (const name of valid.defs.keys()) assert.ok(doc.includes('`' + name + '`'));
  assert.match(doc, /Ivory \| Hybrid \| Obsidian/);
  assert.doesNotThrow(() => verifyCatalog(valid, doc));
  assert.throws(() => verifyCatalog(valid, catalog(original)), /đã cũ/);
  assert.throws(() => verifyCatalog(valid, doc.replace('--deck-teal', '')), /đã cũ/);
});

test('catalog tra đúng alias theo theme, variant cục bộ và tỉ số màu nền đục', async () => {
  const themed = await changed(css, s => s + `
    :root { --fg: #000000; --bg: #ffffff; --alias: var(--fg); }
    [data-theme="light"] { --fg: #112233; }
    [data-theme="dark"][data-surface-mode="uniform"] { --fg: #222222; }
    @media (forced-colors: active) { :root { --fg: Highlight; } }
    .button { color: var(--alias); background: var(--bg); }
  `);
  const doc = catalog(themed);
  assert.match(doc, /--alias.*#112233.*#000000.*#222222/);
  assert.match(doc, /--alias.*--bg.*21,00:1/);
  assert.match(doc, /--fg.*forced-colors.*Highlight/);
  assert.match(doc, /--z-overlay.*md:z-\(--z-overlay\)/);
  assert.match(doc, /--control-touch.*min-h-touch/);
});

test('chỉ đổi một tệp của bộ kiểm, mốc, cấu hình hoặc catalog cũng chạy job frontend', () => {
  const ci = readFileSync('.github/workflows/ci.yml', 'utf8');
  const block = ci.split('            frontend:')[1].split('            kotlin:')[0];
  const patterns = [...block.matchAll(/- '([^']+)'/g)].map(m => m[1]);
  for (const file of ['scripts/design-system/ds-metrics.mjs', 'scripts/design-system/ds-scale-check.mjs', 'scripts/design-system/ds-test.mjs', 'scripts/design-system/ds-fixtures.mjs', debtFile,
    'stylelint.config.mjs', 'docs/design/TOKENS.md', 'package.json', 'package-lock.json']) {
    assert.ok(patterns.some(p => matchesGlob(file, p)), file);
  }
  const job = ci.split('\n  frontend:')[1].split('\n  kotlin-android-bridge:')[0];
  assert.match(job, /fetch-depth: 0[\s\S]*npm ci[\s\S]*DS_BASE_SHA: .*base.sha.*before[\s\S]*npm run ds:check/);
  assert.doesNotMatch(job, /DS_BASE_SHA:.*github\.sha/);
});

test('CLI kiểm catalog kể cả khi Node không cấp import.meta.main, import không chạy CLI', () => {
  // Giả lập catalog cũ ở tiến trình con, không ghi vào catalog của worktree.
  const setup = `
    import fs from 'node:fs';
    import { registerHooks, syncBuiltinESMExports } from 'node:module';
    registerHooks({ load(url, context, next) {
      const result = next(url, context);
      if (url.endsWith('/ds-catalog.mjs')) {
        result.source = String(result.source).replaceAll('import.meta.main', 'undefined');
      }
      return result;
    }});
    const read = fs.readFileSync;
    fs.readFileSync = (file, ...args) => file === 'docs/design/TOKENS.md' ? 'cũ' : read(file, ...args);
    fs.writeFileSync = () => { throw new Error('Import không được ghi tệp'); };
    syncBuiltinESMExports();
  `;
  const run = (...args) => spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(setup), ...args], { encoding: 'utf8' });
  const imported = run('--input-type=module', '-e', "await import('./scripts/design-system/ds-catalog.mjs')");
  assert.equal(imported.status, 0, imported.stderr);
  assert.equal(imported.stdout, '');
  const stale = run('scripts/design-system/ds-catalog.mjs', '--check');
  assert.equal(stale.status, 1, stale.stderr);
  assert.match(stale.stderr, /Danh mục token đã cũ/);
});

test('variant lồng nhau không che z literal, thiếu biến, spacing, chiều cao và strict', async () => {
  const r = await changed(tsx, s => s + `
    const view = <div className="data-[open]:z-50 aria-[expanded=true]:[z-index:80] has-[>svg]:-z-10 min-[767px]:z-[999]
      group-data-[state=open]/item:focus:!z-[5] dark:supports-[selector(:has([open]))]:z-40!
      data-[open]:bg-(--missing-tok) data-[open]:rounded-[18px] data-[open]:text-[11px] data-[open]:min-h-12 data-[open]:p-[13px]" />;
  `);
  assert.equal(r.issues.filter(d => d.rule === 'z-index').length, 6);
  rejects(r, 'var() thiếu');
  rejects(r, 'min-height-48');
  rejects(r, 'spacing');
  assert.deepEqual(r.debts.filter(d => d.rule === 'strict-utility').map(d => d.prop), ['border-radius', 'font-size']);
});

test('utility hợp lệ có variant, modifier và arbitrary property được ghi đúng vào catalog', async () => {
  const files = fixture();
  files.set(css, files.get(css) + ':root { --only: 12px; }');
  const terms = [
    'group-data-[stage=one]/card:has-[>svg]:p-(--only)', 'aria-[expanded=true]:z-(--z-overlay)',
    'supports-[selector(:has([open]))]:[z-index:var(--z-overlay)]!', '[&:is(:hover,:focus)]:text-(color:--ink)/50',
  ];
  files.set(tsx, files.get(tsx) + `\nconst other = <b className="${terms.join(' ')}" />;`);
  const r = await measure(files);
  assert.deepEqual(check(r, lock, lock), []);
  const doc = catalog(r);
  for (const term of terms) assert.ok(doc.includes(term), term);
});

test('không dùng selector và lời nhắc làm lớp Tailwind', async () => {
  const r = await changed(tsx, s => s + `
    document.querySelector('[data-title="z-20"] [z-index:123]');
    element.matches('button:hover, z-40');
    const note = "Không sử dụng z-50 hay p-[12px] trong ví dụ.";
    const helperLabel = "Avoid the z-20 utility";
    const demo = <b title="data-[open]:z-50" />;
  `);
  assert.deepEqual(check(r, lock, lock), []);
  assert.equal(r.z.length, original.z.length);
});

test('mỗi var trong arbitrary property tạo đúng một tham chiếu, kể cả sau nhiều variant', async () => {
  const r = await changed(tsx, s => s + `
    const option = <b className="group-data-[mode='a:b']/list:hover:[color:var(--unknown)]! @min-[24rem]/main:focus:min-h-(--control-touch)" />;
  `);
  assert.equal(r.uses.get('--unknown').length, 1);
  assert.equal(r.issues.filter(d => d.rule === 'var() thiếu').length, 1);
  assert.equal(r.heights.length, original.heights.length + 1);
  assert.ok(r.records.container.some(d => d.value === '24rem'));
});

test('reset spacing hợp lệ vẫn tham gia mẫu số và trần 20%', async () => {
  const r = await changed(css, s => s + '.reset { margin:0; padding:0px; margin-inline:auto; padding:env(safe-area-inset-top, 0px); margin:inherit; }' +
    '.mixed { padding: 0 var(--space-4); margin: var(--space-4) auto; }' +
    '.pad { gap:var(--space-4); }'.repeat(25));
  assert.deepEqual(check(r, lock, lock), []);
  assert.equal(r.spaces.literal, 5);
  assert.equal(r.spaces.mixed, 1);
  rejects(await changed(css, s => s + '.reset { padding:0; }'), 'spacing > 20%');
  const moved = await changed(css, s => s + '.a { margin: 0 16px; }' + '.b { gap:var(--space-4); }'.repeat(5));
  const movedAgain = await changed(css, s => s + '.b { margin: 0 16px; }' + '.b { gap:var(--space-4); }'.repeat(5));
  assert.ok(check(movedAgain, snapshot(movedAgain), snapshot(moved)).some(d => d.rule === 'spacing'));
});

test('fallback lồng hàm không che trần easing, duration và radius', async () => {
  const r = await changed(css, s => s + `
    :root { --e1: ease-in; --e2: ease-out; --e3: linear; }
    .fade { transition-timing-function: var(--e1, cubic-bezier(0,0,1,1)), var(--e2, steps(2)), var(--e3, var(--e1, steps(3))); }
  `);
  assert.equal(r.counts.easing, 4);
  rejects(r, 'easing');
  for (const [rule, prop, unit, cap] of [['radius', 'border-radius', 'px', 7], ['duration', 'animation-duration', 'ms', 5]]) {
    const next = await changed(css, s => s + Array.from({ length: cap }, (_, i) =>
      `.n${i} { --d${i}: ${100 + i}${unit}; ${prop}:var(--d${i}, calc(0${unit} + var(--d${i}))); }`).join('\n'));
    assert.equal(next.counts[rule], cap + 1);
    rejects(next, rule);
  }
});

test('fallback lồng sâu không tạo thêm duration hay nợ khi token chính tồn tại', async () => {
  const next = await changed(css, s => s +
    '.x { transition-duration:var(--motion-short, calc(var(--motion-short) + 10ms)); }');
  assert.deepEqual(check(next, lock, lock), []);
  assert.equal(next.counts.duration, 1);
  assert.equal(next.records.duration.at(-1).value, '120ms');
});

test('vòng alias dùng thật bị chặn, biến thiếu có fallback vẫn được báo', async () => {
  const r = await changed(css, s => s + ':root { --a:var(--b); --b:var(--a, red); } .x { color:var(--a); background:var(--missing,rgba(0,0,0,.5)); }');
  rejects(r, 'var() thiếu');
  rejects(r, 'var() vòng');
});

test('alias nhiều tầng có fallback rgba hiển thị theo ba theme và cặp tương phản', async () => {
  const r = await changed(css, s => s + `
    :root { --bg: #ffffff; --a: var(--ink, rgba(0,0,0,.5)); --b: var(--a, var(--ink, rgb(1 2 3))); }
    [data-theme="light"] { --ink: #000000; }
    [data-theme="dark"][data-surface-mode="uniform"] { --ink: #222222; }
    .card { color: var(--b); background: var(--bg); }
  `);
  assert.match(catalog(r), /`--b`.*#000000.*#123456.*#222222/);
  assert.match(catalog(r), /`--b`.*`--bg`.*21,00:1/);
});

test('stylelint và plugin chỉ ở cây dev của lockfile', () => {
  const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  for (const name of ['stylelint', 'stylelint-declaration-strict-value']) {
    assert.equal(packages['node_modules/' + name].dev, true);
    assert.ok(packages[''].devDependencies[name]);
    assert.equal(packages[''].dependencies[name], undefined);
  }
});

test('Major-1 · Tailwind v4 shorthand có fallback, type hint, modifier và lồng hàm/biến', async () => {
  const r = await changed(tsx, s => s + `
    const view = <div className="bg-(--missing,red) data-[open]:text-(color:--missing2,currentColor) bg-(--ink)/(--missing3,50%) p-(--space-4,16px)" />;
  `);
  const missing = r.issues.filter(d => d.rule === 'var() thiếu').map(d => d.value).sort();
  assert.deepEqual(missing, ['--missing', '--missing2', '--missing3']);
  rejects(r, 'var() thiếu');
  rejects(r, 'spacing-mixed');

  const nested = await changed(tsx, s => s + `
    const view = <div className="hover:p-(--space-4,calc(16px_+_var(--missing4))) -m-(length:--space-4,16px) bg-(--ink)/(--missing5,var(--missing6,50%)) z-(--z-overlay,10)" />;
  `);
  const nestedMissing = nested.issues.filter(d => d.rule === 'var() thiếu').map(d => d.value).sort();
  assert.deepEqual(nestedMissing, ['--missing4', '--missing5', '--missing6']);
  assert.equal(nested.debts.filter(d => d.rule === 'spacing-mixed').length, 2);
  rejects(nested, 'z-index');
});

test('Major-1 · token chỉ dùng trong shorthand/fallback/modifier không bị unused và không đếm trùng', async () => {
  const files = fixture();
  files.set(css, files.get(css) + ':root { --only-fb: 12px; --inner-fb: 4px; --only-mod: 50%; }');
  files.set(tsx, files.get(tsx) + `
    const ok = <div className="p-(--only-fb,0px) p-(length:--space-4,0px) p-(--space-4,var(--inner-fb)) bg-(--ink,rgb(0_0_0/50%))/(--only-mod,50%) bg-(--ink,var(--ink))/(--ink,50%) z-(integer:--z-overlay) @container/main" />;
  `);
  const r = await measure(files);
  assert.deepEqual(check(r, lock, lock), []);
  assert.equal(r.uses.get('--only-fb').length, 1);
  assert.equal(r.uses.get('--inner-fb').length, 1);
  assert.equal(r.uses.get('--only-mod').length, 1);
  assert.equal(r.uses.get('--ink').length, original.uses.get('--ink').length + 2);
  assert.equal(r.counts.container, original.counts.container);
  const doc = catalog(r);
  assert.ok(doc.includes('p-(--only-fb,0px)'));
  assert.ok(doc.includes('p-(--space-4,var(--inner-fb))'));
  assert.ok(doc.includes('bg-(--ink,rgb(0_0_0/50%))/(--only-mod,50%)'));
});

test('Major-1 · ngưỡng container @[width]:... và chuỗi variant không lọt trần 24 và không đếm trùng ngưỡng cũ', async () => {
  const c24 = Array.from({ length: 24 }, (_, i) => `@[${400 + i}px]:block`).join(' ');
  const over = await changed(tsx, s => s + `\nconst q = <div className="${c24}" />;`);
  assert.equal(over.counts.container, 26);
  rejects(over, 'container');
  rejects(over, '@container');

  const chained = await changed(tsx, s => s + `
    const q = <div className="hover:@[400px]/card:focus:p-(--space-4,16px) not-@[480px]/main:block [@container(width>=520px)]:flex @[360px]:block" />;
  `);
  assert.deepEqual(chained.records.container.map(d => d.value).slice(-4), ['400px', '480px', '520px', '360px']);
  assert.equal(chained.counts.container, original.counts.container + 3);
  rejects(chained, '@container');
  rejects(chained, 'spacing-mixed');
});

test('Major-2 · phát hiện vòng cục bộ trong @media/@supports và tự tham chiếu ghi đè selector component', async () => {
  const r = await changed(css, s => s + `
    @media screen { :root { --ca: var(--cb); --cb: var(--ca); } .x { color: var(--ca); } }
    .card { --ink: var(--ink); color: var(--ink); }
  `);
  const cycles = r.issues.filter(d => d.rule === 'var() vòng');
  assert.equal(cycles.length, 2, JSON.stringify(cycles));
  assert.ok(cycles.some(d => d.context === '.card' && d.value === '--ink → --ink'));
  assert.ok(cycles.some(d => d.context === '@media screen > :root' && d.value.includes('--ca') && d.value.includes('--cb')));

  const cross = await changed(css, s => s + `
    @media screen { :root { --xa: var(--xb); } }
    @supports (display: grid) { :root { --xb: var(--xa); } }
    .x { color: var(--xa); }
  `);
  rejects(cross, 'var() vòng');

  const rootAndSupports = await changed(css, s => s + `
    :root { --ra: var(--rb); --rb: #111; }
    @supports (display: grid) { :root { --rb: var(--ra); } }
    .x { color: var(--ra); }
  `);
  rejects(rootAndSupports, 'var() vòng');
});

test('Major-2 · ghi đè cùng tên và alias trong selector/@media/@supports tính đủ trần easing/duration/radius', async () => {
  const compEase = await changed(css, s => s + `
    .e1 { --ce: steps(2); transition-timing-function: var(--ce); }
    .e2 { --ce: steps(3); transition-timing-function: var(--ce); }
    .e3 { --ce: steps(4); transition-timing-function: var(--ce); }
    .e4 { --ce: steps(5); transition-timing-function: var(--ce); }
  `);
  assert.equal(compEase.counts.easing, 5);
  rejects(compEase, 'easing');

  const mediaEase = await changed(css, s => s + `
    @media screen {
      :root { --se1: steps(6); --se2: steps(7); --se3: steps(8); --se4: steps(9); }
      .y { transition-timing-function: var(--se1), var(--se2), var(--se3), var(--se4); }
    }
  `);
  assert.equal(mediaEase.counts.easing, 5);
  rejects(mediaEase, 'easing');

  const supportsDur = await changed(css, s => s + Array.from({ length: 5 }, (_, i) =>
    `@supports (display: grid) { .d${i} { --dur: ${200 + i}ms; --dur-alias: var(--dur); transition-duration: var(--dur-alias); } }`
  ).join('\n'));
  assert.equal(supportsDur.counts.duration, 6);
  rejects(supportsDur, 'duration');

  const supportsRad = await changed(css, s => s + `
    :root { --rad: 8px; }
    ${Array.from({ length: 7 }, (_, i) => `.r${i} { --rad: ${100 + i}px; --rad-alias: var(--rad); border-radius: var(--rad-alias); }`).join('\n')}
  `);
  assert.equal(supportsRad.counts.radius, 8);
  rejects(supportsRad, 'radius');

  const rootOverrideOutside = await changed(css, s => s + `
    :root { --oe: ease; }
    @supports (display: grid) { :root { --oe: steps(2); } }
    @media (prefers-reduced-motion: reduce) { :root { --oe: steps(3); } }
    @media (prefers-contrast: more) { :root { --oe: steps(4); } }
    .outside { transition-timing-function: var(--oe); }
  `);
  assert.equal(rootOverrideOutside.counts.easing, 4);
  rejects(rootOverrideOutside, 'easing');
});

test('Major-2 · không lẫn selector/theme độc lập và không tự ghép vòng từ điều kiện loại trừ', async () => {
  const valid = await changed(css, s => s + `
    :root { --shared-ease: ease; --base-a: var(--base-b); --base-b: 8px; }
    .isolated-a { --shared-ease: steps(2); --iso-x: var(--iso-y); --iso-y: var(--ink); color: var(--iso-x); }
    .isolated-b { --iso-y: var(--iso-x); --iso-x: var(--ink); color: var(--iso-y); transition-timing-function: var(--shared-ease); }
    [data-theme="light"] { --tm-a: var(--tm-b); --tm-b: var(--ink); }
    [data-theme="dark"] { --tm-b: var(--tm-a); --tm-a: var(--ink); }
    @supports (color: oklch(0 0 0)) { :root { --sup-a: var(--sup-b); --sup-b: var(--ink); } }
    @supports not (color: oklch(0 0 0)) { :root { --sup-b: var(--sup-a); --sup-a: var(--ink); } }
    @media (prefers-color-scheme: dark) { :root { --mc-a: var(--mc-b); --mc-b: var(--ink); } }
    @media (prefers-color-scheme: light) { :root { --mc-b: var(--mc-a); --mc-a: var(--ink); } }
    @media screen { :root { --mt-a: var(--mt-b); --mt-b: 120ms; } }
    @media print { :root { --mt-b: var(--mt-a); --mt-a: 120ms; } }
    .break-cycle { --base-a: 8px; --base-b: var(--base-a); border-radius: var(--base-b); }
    .parent-scope { --scoped-r: 8px; }
    .parent-scope .child-scope { border-radius: var(--scoped-r); }
    .use-all { color: var(--tm-a); border-color: var(--sup-a); outline-color: var(--mc-a); transition-duration: var(--mt-a); }
  `);
  assert.deepEqual(check(valid, lock, lock), []);
  assert.equal(valid.counts.easing, 1);
  assert.equal(valid.counts.duration, 1);
  assert.equal(valid.counts.radius, 1);

  const disjointRanges = await changed(css, s => s + `
    @media (max-width: 600px) { :root { --rw-a: var(--rw-b); --rw-b: 8px; } }
    @media (min-width: 601px) { :root { --rw-b: var(--rw-a); --rw-a: 8px; } }
    @media (width < 600px) { :root { --rn-a: var(--rn-b); --rn-b: 120ms; } }
    @media (width >= 600px) { :root { --rn-b: var(--rn-a); --rn-a: 120ms; } }
    @media (prefers-reduced-motion: reduce) { :root { --base-a: 8px; --base-b: var(--base-a); } }
    .range-use { border-radius: var(--rw-a); transition-duration: var(--rn-a); }
  `);
  assert.deepEqual(disjointRanges.issues.filter(d => d.rule === 'var() vòng' || d.rule === 'giá trị chưa phân giải'), []);
});

test('Major-2 · không để giá trị chưa phân giải bị gán thành mặc định ease/0ms hợp lệ', async () => {
  for (const snippet of [
    '.only-a { --e-a: steps(2); } .only-b { transition-timing-function: var(--e-a); }',
    '@media print { :root { --p-dur: 200ms; } } @media screen { .s { transition-duration: var(--p-dur); } }',
    '.s { transition: opacity var(--ime-inset); }',
    '.s { border-radius: var(--ime-inset); }',
    '.s { transition-timing-function: invalid-curve; }',
  ]) {
    const r = await changed(css, s => s + '\n' + snippet);
    rejects(r, 'giá trị chưa phân giải');
  }
});

test('Minor-1 · nhận diện RM-31 từ merge commit GitHub chuẩn trên push main, không kích hoạt khi nhắc trong mô tả', () => {
  for (const [label, msg] of [
    ['nhánh và tiêu đề PR', 'Merge pull request #215 from nqquang1412/ds/rm-31-preflight\n\n[DS] RM-31 · Dọn hộp thoại khôi phục'],
    ['chỉ nhánh nguồn', 'Merge pull request #215 from nqquang1412/ds/rm-31_preflight\n\nfix(settings): dọn hộp thoại'],
    ['chỉ tiêu đề PR có cấu trúc', 'Merge pull request #215 from nqquang1412/fix/215-restore\n\nfix(settings): RM-31a · dọn hộp thoại'],
    ['CRLF chuẩn', 'Merge pull request #215 from nqquang1412/fix/215-restore\r\n\r\n[DS] RM-31 · Dọn hộp thoại\r\n\r\nChi tiết'],
    ['merge một dòng', 'Merge pull request #215 from nqquang1412/rm-31-preflight'],
    ['tín hiệu xung đột', 'Merge pull request #215 from nqquang1412/ds/rm-31-preflight\n\n[DS] RM-32 · gộp'],
  ]) {
    const signals = milestoneSignals({ GITHUB_REF_NAME: 'main', DS_PUSH_TITLE: msg });
    assert.ok(signals.has('RM-31'), label);
    assert.equal(check(original, lock, lock, signals).filter(d => d.value.includes('Đã đến RM-31')).length, 5, label);
    assert.deepEqual(advance(lock, signals), ['RM-15', 'RM-31'], label);
  }
  for (const msg of [
    'Merge pull request #181 from nqquang1412/ds/181-ci-ratchet\n\nchore(ds): khóa nợ CSS và ngoại lệ hạn RM-31 (#181)',
    'Merge pull request #181 from nqquang1412/ds/181-ci-ratchet\r\n\r\n[DS] RM-15c · khóa nợ\r\n\r\nRM-31 sẽ dọn ở đợt sau',
    'Merge pull request #215 from nqquang1412/fix/RM-310\n\n[DS] RM-310 · khác',
    'Merge pull request #215 from nqquang1412/fix/215-restore\n\n\nRM-31',
    'fix(ds): sửa lỗi thông thường\r\n\r\nRM-31',
    'Revert "Merge pull request #215 from nqquang1412/ds/rm-31-preflight"',
    '',
  ]) {
    const signals = milestoneSignals({ GITHUB_REF_NAME: 'main', DS_PUSH_TITLE: msg });
    assert.deepEqual(check(original, lock, lock, signals), [], msg);
  }
});

test('Minor-2 · AST TS/TSX bắt số có dấu ở style hiện hữu và style object, bỏ qua động và reset hợp lệ', async () => {
  for (const expr of ['-16', '+16', '16', '-(16)', '-16 as const', "'-16px'", "'16px'"]) {
    const inPlace = await changed(tsx, s => s.replace("zIndex: 'var(--z-overlay)'", `zIndex: 'var(--z-overlay)', marginTop: ${expr}`));
    assert.ok(check(inPlace, lock, lock).some(d => d.rule === 'spacing' && d.prop === 'margin-top'), `in-place ${expr}`);
    const obj = await changed(tsx, s => s + `\nconst st = { marginTop: ${expr} };`);
    rejects(obj, 'spacing');
  }
  rejects(await changed(tsx, s => s + '\nel.style.marginTop = -16;'), 'spacing');
  const valid = await changed(tsx, s => s.replace(
    "zIndex: 'var(--z-overlay)'",
    "zIndex: 'var(--z-overlay)', marginTop: -offset, marginBottom: +delta, paddingLeft: -getPad(), paddingRight: -(a + b), marginLeft: 0, marginRight: -0, paddingTop: +0, paddingBottom: '0 var(--space-4)', gap: 'auto'"
  ) + "\nconst okStyle = { marginTop: -offset, marginBottom: -0, padding: '0', gap: 'inherit' };");
  assert.deepEqual(check(valid, lock, lock), []);
});

test('RM-15d · chỉ bỏ trị số width giữ chiều khi nâng v2→v3, v3→v3 khớp chính xác và khóa trần media <= 6', async () => {
  const lockV2 = snapshot(original, ['RM-15'], 2);

  // 1. Nâng v2→v3: đổi mốc cùng chiều biên trên không báo; v3→v3 đổi mốc vẫn báo.
  for (const nextMedia of ['@media (width < 768px)', '@media (width < 600px)']) {
    const moved = await changed(css, s => s.replace('@media (max-width: 767px)', nextMedia));
    assert.deepEqual(check(moved, snapshot(moved), lockV2), [], `v2->v3 ${nextMedia}`);
    assert.ok(check(moved, snapshot(moved), lock).some(d => d.rule === 'stylelint'), `v3->v3 ${nextMedia} (stylelint)`);
  }
  const movedNonStd = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (max-width: 600px)'));
  assert.deepEqual(check(movedNonStd, snapshot(movedNonStd), lockV2), [], 'v2->v3 non-std @media');
  assert.ok(check(movedNonStd, snapshot(movedNonStd), lock).some(d => d.rule === '@media'), 'v3->v3 non-std @media');
  assert.ok(check(movedNonStd, snapshot(movedNonStd), lock).some(d => d.rule === 'stylelint'), 'v3->v3 non-std stylelint');

  // Ghép điều kiện phi-width: v2→v3 giữ chiều và giữ nguyên điều kiện chiều cao; đổi chiều cao bị chặn ở cả v2→v3 và v3→v3.
  const compoundBefore = await changed(css, s => s.replace(
    '@media (max-width: 767px)',
    '@media (max-width: 859px), (max-height: 540px)',
  ));
  const compoundAfter = await changed(css, s => s.replace(
    '@media (max-width: 767px)',
    '@media (width < 768px), (max-height: 540px)',
  ));
  assert.deepEqual(check(compoundAfter, snapshot(compoundAfter), snapshot(compoundBefore, ['RM-15'], 2)), []);
  assert.ok(check(compoundAfter, snapshot(compoundAfter), snapshot(compoundBefore)).some(d => d.rule === 'stylelint'));
  const heightChanged = await changed(css, s => s.replace(
    '@media (max-width: 767px)',
    '@media (width < 768px), (max-height: 500px)',
  ));
  for (const prev of [snapshot(compoundBefore, ['RM-15'], 2), snapshot(compoundBefore)]) {
    assert.ok(check(heightChanged, snapshot(heightChanged), prev).some(d => d.rule === 'stylelint'));
  }

  // 2. Đổi chiều min thành max: chặn ở cả v2→v3 và v3→v3.
  const minBase = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (min-width: 768px)'));
  const minToMax = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (max-width: 768px)'));
  for (const prev of [snapshot(minBase, ['RM-15'], 2), snapshot(minBase)]) {
    assert.ok(check(minToMax, snapshot(minToMax), prev).some(d => d.rule === '@media'));
    assert.ok(check(minToMax, snapshot(minToMax), prev).some(d => d.rule === 'stylelint'));
  }

  // 3. Đổi chiều >= thành <: chặn ở cả v2→v3 và v3→v3 (cả thang chuẩn lẫn mốc ngoài thang).
  const geBase = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (width >= 768px)'));
  const geToLt = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (width < 768px)'));
  for (const prev of [snapshot(geBase, ['RM-15'], 2), snapshot(geBase)]) {
    assert.ok(check(geToLt, snapshot(geToLt), prev).some(d => d.rule === 'stylelint'));
  }
  const geOddBase = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (width >= 820px)'));
  const geOddToLt = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (width < 820px)'));
  for (const prev of [snapshot(geOddBase, ['RM-15'], 2), snapshot(geOddBase)]) {
    assert.ok(check(geOddToLt, snapshot(geOddToLt), prev).some(d => d.rule === '@media'));
    assert.ok(check(geOddToLt, snapshot(geOddToLt), prev).some(d => d.rule === 'stylelint'));
  }

  // 4. Đổi < 768px thành max-width: 768px: v3→v3 chặn tuyệt đối (v2→v3 chủ đích gộp biên trên cũ/mới khi nâng cấp).
  const ltBase = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (width < 768px)'));
  const ltToMax = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (max-width: 768px)'));
  assert.ok(check(ltToMax, snapshot(ltToMax), snapshot(ltBase)).some(d => d.rule === '@media'));
  assert.ok(check(ltToMax, snapshot(ltToMax), snapshot(ltBase)).some(d => d.rule === 'stylelint'));

  // 5. Đổi biên đơn thành khoảng hai đầu 375–1024 (và bằng chính xác): chặn ở cả v2→v3 và v3→v3.
  for (const target of ['@media (375px <= width <= 1024px)', '@media (width = 768px)']) {
    const ranged = await changed(css, s => s.replace('@media (max-width: 767px)', target));
    for (const prev of [lockV2, lock]) {
      assert.ok(check(ranged, snapshot(ranged), prev).some(d => d.rule === '@media'), target);
      assert.ok(check(ranged, snapshot(ranged), prev).some(d => d.rule === 'stylelint'), target);
    }
  }

  // 6. Dời khối kèm nợ sang mốc khác (< 768px → < 600px): v3→v3 chặn tuyệt đối (v2→v3 chủ đích cho phép đổi mốc cùng chiều).
  const movedBlock = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (width < 600px)'));
  assert.ok(check(movedBlock, snapshot(movedBlock), snapshot(ltBase)).some(d => d.rule === 'stylelint'));
  const movedOddBase = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (width < 820px)'));
  const movedOddNext = await changed(css, s => s.replace('@media (max-width: 767px)', '@media (width < 620px)'));
  assert.ok(check(movedOddNext, snapshot(movedOddNext), snapshot(movedOddBase)).some(d => d.rule === '@media'));
  assert.ok(check(movedOddNext, snapshot(movedOddNext), snapshot(movedOddBase)).some(d => d.rule === 'stylelint'));

  // 7. Chuyển nợ giữa hai @media trùng selector: v3→v3 chặn tuyệt đối; v2→v3 chặn khi khác chiều (cùng chiều trùng selector là giới hạn chủ đích khi nâng v2→v3).
  const twoBlocksBefore = await changed(css, s => s.replace(
    '@media (max-width: 767px) { .old { font-size: 13px; } }',
    '@media (width < 768px) { .old { font-size: 13px; } }\n@media (width < 600px) { .old { display: grid; } }',
  ));
  const twoBlocksSwapped = await changed(css, s => s.replace(
    '@media (max-width: 767px) { .old { font-size: 13px; } }',
    '@media (width < 768px) { .old { display: grid; } }\n@media (width < 600px) { .old { font-size: 13px; } }',
  ));
  assert.ok(check(twoBlocksSwapped, snapshot(twoBlocksSwapped), snapshot(twoBlocksBefore)).some(d => d.rule === 'stylelint'));

  const oppBlocksBefore = await changed(css, s => s.replace(
    '@media (max-width: 767px) { .old { font-size: 13px; } }',
    '@media (width < 768px) { .old { font-size: 13px; } }\n@media (width >= 768px) { .old { display: grid; } }',
  ));
  const oppBlocksSwapped = await changed(css, s => s.replace(
    '@media (max-width: 767px) { .old { font-size: 13px; } }',
    '@media (width < 768px) { .old { display: grid; } }\n@media (width >= 768px) { .old { font-size: 13px; } }',
  ));
  for (const prev of [snapshot(oppBlocksBefore, ['RM-15'], 2), snapshot(oppBlocksBefore)]) {
    assert.ok(check(oppBlocksSwapped, snapshot(oppBlocksSwapped), prev).some(d => d.rule === 'stylelint'));
  }

  // 8. Thêm nợ mới, nhân đôi, đổi selector/giá trị trong @media vẫn báo ở cả v2→v3 và v3→v3.
  const addedInMedia = await changed(css, s => s.replace(
    '@media (max-width: 767px) { .old { font-size: 13px; } }',
    '@media (width < 768px) { .old { font-size: 13px; padding: 12px; } }',
  ));
  assert.ok(check(addedInMedia, snapshot(addedInMedia), lockV2).some(d => d.rule === 'spacing'));
  rejects(addedInMedia, 'spacing');

  const doubled = await changed(css, s => s.replace(
    '@media (max-width: 767px) { .old { font-size: 13px; } }',
    '@media (width < 768px) { .old { font-size: 13px; } }\n@media (width < 600px) { .old { font-size: 13px; } }',
  ));
  assert.ok(check(doubled, snapshot(doubled), lockV2).some(d => d.rule === 'stylelint'));
  rejects(doubled, 'stylelint');

  const changedSelector = await changed(css, s => s.replace(
    '@media (max-width: 767px) { .old { font-size: 13px; } }',
    '@media (width < 768px) { .renamed { font-size: 13px; } }',
  ));
  assert.ok(check(changedSelector, snapshot(changedSelector), lockV2).some(d => d.rule === 'stylelint'));
  rejects(changedSelector, 'stylelint');

  const changedValue = await changed(css, s => s.replace(
    '@media (max-width: 767px) { .old { font-size: 13px; } }',
    '@media (width < 768px) { .old { font-size: 14px; } }',
  ));
  assert.ok(check(changedValue, snapshot(changedValue), lockV2).some(d => d.rule === 'stylelint'));
  rejects(changedValue, 'stylelint');

  // 9. Trị số width thứ 7 trong @media vẫn báo (cả khi 6 trị số đầu nằm trong trần).
  const sixWidths = [375, 480, 600, 768, 900, 1024]
    .map((w, i) => `@media (width < ${w}px) { .w${i} { display: grid; } }`)
    .join('\n');
  const atSix = await changed(css, s => s.replace('@media (max-width: 767px) { .old { font-size: 13px; } }', sixWidths));
  assert.equal(atSix.counts.media, 6);
  assert.equal(atSix.issues.filter(d => d.rule === 'media').length, 0);

  const atSeven = await changed(css, s => s + '\n' + sixWidths);
  assert.equal(atSeven.counts.media, 7);
  rejects(atSeven, 'media');

  // 10. Không chuẩn hóa @container: đổi mốc @container vẫn báo ở cả v2→v3 và v3→v3.
  const movedContainer = await changed(css, s => s.replace('@container (360px < width <= 500px)', '@container (360px < width <= 520px)'));
  assert.ok(check(movedContainer, snapshot(movedContainer), lockV2).some(d => d.rule === '@container'));
  rejects(movedContainer, '@container');
});

test('Danh sách cho phép dùng chung cho @container (3 mốc rem) và @media (6 mốc px) · bảng 70+ ca', async () => {
  // Nền v3 chuẩn có đủ 6 mốc @media và 3 mốc @container trong trần, kèm selector chết để thử xóa.
  const baseCss = s => s.replace('@media (max-width: 767px) { .old { font-size: 13px; } }', `
    @media (width < 375px) { .s375 { display: block; } }
    @media (width < 480px) { .s480 { display: block; } }
    @media (width < 600px) { .s600 { display: block; } }
    @media (width < 768px), (any-pointer: coarse) { .dead { padding-inline: var(--space-4); } .live { display: flex; } }
    @media (width >= 900px) { .s900 { display: block; } }
    @media (width >= 1024px) { .s1024 { display: block; } }
    @container seed (width < 17rem) { .c17 { display: block; } }
    @container seed (width < 36rem) { .c36 { display: block; } }
    @container seed (width < 50rem) { .c50 { display: block; } }
  `);
  const stdBase = await changed(css, baseCss);
  const stdLock = snapshot(stdBase);
  assert.equal(stdBase.counts.media, 6);
  assert.equal(stdBase.counts.container, original.counts.container + 3);
  assert.equal(stdBase.debts.filter(d => d.rule === '@media').length, 0);
  assert.equal(stdBase.debts.filter(d => d.rule === '@container' && d.value.includes('rem')).length, 0);

  // 1. Các ca hợp lệ trong danh sách cho phép (15 ca).
  const allowedCases = [
    '@media (width < 375px) { .ok { display: grid; } }',
    '@media (width < 480px) { .ok { display: grid; } }',
    '@media (width < 600px) { .ok { display: grid; } }',
    '@media (width < 768px) { .ok { display: grid; } }',
    '@media (width >= 900px) { .ok { display: grid; } }',
    '@media (width >= 1024px) { .ok { display: grid; } }',
    '@media (600px <= width < 1024px) { .ok { display: grid; } }',
    '@media (375px <= width < 768px) { .ok { display: grid; } }',
    '@media (width < 768px), (any-pointer: coarse) { .ok { display: grid; } }',
    '@media (width >= 768px) and (pointer: fine) and (hover: hover) { .ok { display: grid; } }',
    '@media (width < 900px) and (any-hover: none) and (orientation: landscape) { .ok { display: grid; } }',
    '@media (width < 1024px) and (prefers-reduced-motion: reduce) { .ok { display: grid; } }',
    '@container (width < 17rem) { .ok { display: flex; } }',
    '@container nav (width >= 36rem) { .ok { display: flex; } }',
    '@container topnav (17rem <= width < 50rem) { .ok { display: flex; } }',
    '@media (width < 768px) { @container nav (width < 36rem) { .ok { display: flex; } } }',
  ];
  for (const snippet of allowedCases) {
    const next = await changed(css, s => baseCss(s) + '\n' + snippet);
    assert.deepEqual(check(next, snapshot(next), stdLock), [], `allowed: ${snippet}`);
  }

  // 2. Xóa selector chết trong @media chuẩn thì đạt; đổi < 768px thành <= 768px bị chặn.
  const deletedDead = await changed(css, s => baseCss(s).replace('.dead { padding-inline: var(--space-4); } ', ''));
  assert.deepEqual(check(deletedDead, snapshot(deletedDead), stdLock), []);
  const widened = await changed(css, s => baseCss(s).replace('@media (width < 768px), (any-pointer: coarse)', '@media (width <= 768px), (any-pointer: coarse)'));
  assert.ok(check(widened, snapshot(widened), stdLock).some(d => d.rule === '@media'));

  // 3. Bảng 70+ ca phá (Blocker 1 @container, Blocker 2 @media tổ hợp/chú thích/hoa/style(), tổ tiên lạ, Tailwind tùy ý).
  const rejectedCases = [
    // --- @container: toán tử cấm, mốc lạ, đơn vị lạ, inline-size, khoảng ngược, phủ định, tổ hợp, chữ hoa, chú thích, style(), tổ tiên lạ ---
    [css, '@container (width <= 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (17rem <= width <= 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (17rem < width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (width > 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (width = 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (width: 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (50rem <= width < 17rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (36rem <= width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (50rem >= width >= 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (36rem > width) { .bad { display: flex; } }', '@container'],
    [css, '@container (max-width: 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (min-width: 17rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (inline-size < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (min-inline-size: 17rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (max-inline-size: 50rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (17rem <= inline-size < 50rem) { .bad { display: flex; } }', '@container'],
    [css, '@container nav (width < 49rem) { .bad { display: flex; } }', '@container'],
    [css, '@container nav (width < 800px) { .bad { display: flex; } }', '@container'],
    [css, '@container nav (width < 36em) { .bad { display: flex; } }', '@container'],
    [css, '@container nav (width < 36REM) { .bad { display: flex; } }', '@container'],
    [css, '@container nav (width < 036rem) { .bad { display: flex; } }', '@container'],
    [css, '@container nav (17rem <= width < 49rem) { .bad { display: flex; } }', '@container'],
    [css, '@container not (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (not (width < 36rem)) { .bad { display: flex; } }', '@container'],
    [css, '@container nav (width >= 17rem) and (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container nav (width < 17rem) or (width >= 50rem) { .bad { display: flex; } }', '@container'],
    [css, '@container nav (width < 36rem) and (height < 20rem) { .bad { display: flex; } }', '@container'],
    [css, '@container TopNav (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@CONTAINER (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (WIDTH < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (width/*c*/</*c*/36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container topnav style(--x: 1) and (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container style(--w: 820px) { .bad { display: flex; } }', '@container'],
    [css, '@container (width < 40rem) { @container nav (width < 36rem) { .bad { display: flex; } } }', '@container'],
    [css, '@media (width < 820px) { @container nav (width < 36rem) { .bad { display: flex; } } }', '@container'],
    // Minor-3 & Minor-4: khoảng trắng Unicode NBSP (\u00a0) và toàn bộ tên container cấm (kể cả từ khóa CSS-wide).
    [css, '@container (width <\u00a036rem) { .bad { display: flex; } }', '@container'],
    [css, '@container \u00a0(width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container nav\u00a0(width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container and (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container or (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container none (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container style (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container initial (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container inherit (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container unset (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container revert (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container revert-layer (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container default (width < 36rem) { .bad { display: flex; } }', '@container'],
    [css, '@container (width < calc(36rem)) { .bad { display: flex; } }', 'width chưa phân giải'],
    // --- @container Tailwind tùy ý ---
    [tsx, 'const tc1 = <div className="@[36rem]:flex" />;', '@container'],
    [tsx, 'const tc2 = <div className="@max-[36rem]:flex" />;', '@container'],
    [tsx, 'const tc3 = <div className="not-@[36rem]:flex" />;', '@container'],
    [tsx, 'const tc4 = <div className="[@container(width<36rem)]:flex" />;', '@container'],
    [tsx, 'const tc5 = <div className="@[49rem]:flex" />;', '@container'],
    [tsx, 'const tc6 = <div className="@max-[800px]:block" />;', '@container'],
    [tsx, 'const tc7 = <div className="[@container(17rem<=inline-size<49rem)]:flex" />;', '@container'],
    [tsx, 'const tc8 = <div className="[@container_nav_(min-inline-size:800px)]:flex" />;', '@container'],
    // --- @media: mốc lạ, toán tử cấm, đơn vị lạ, inline-size, tổ hợp cấm, chữ hoa, chú thích, không phân giải, tổ tiên lạ ---
    [css, '@media (width < 820px) { .bad { display: block; } }', '@media'],
    [css, '@media (600px <= width < 820px) { .bad { display: block; } }', '@media'],
    [css, '@media (max-width: 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (min-width: 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (width: 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (width <= 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (width > 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (width = 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (600px <= width <= 1024px) { .bad { display: block; } }', '@media'],
    [css, '@media (600px < width < 1024px) { .bad { display: block; } }', '@media'],
    [css, '@media (768px <= width < 600px) { .bad { display: block; } }', '@media'],
    [css, '@media (768px <= width < 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (768px > width) { .bad { display: block; } }', '@media'],
    [css, '@media (width < 48rem) { .bad { display: block; } }', '@media'],
    [css, '@media (width < 48em) { .bad { display: block; } }', '@media'],
    [css, '@media (width < 50vw) { .bad { display: block; } }', '@media'],
    [css, '@media (width < 768PX) { .bad { display: block; } }', '@media'],
    [css, '@media (width < 0768px) { .bad { display: block; } }', '@media'],
    [css, '@media (inline-size < 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (min-inline-size: 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (360px <= inline-size < 800px) { .bad { display: block; } }', '@media'],
    [css, '@media only screen and (width < 768px) { .bad { display: block; } }', '@media'],
    [css, '@media screen and (width < 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (width < 480px) or (width >= 900px) { .bad { display: block; } }', '@media'],
    [css, '@media (width >= 600px) and (width < 900px) { .bad { display: block; } }', '@media'],
    [css, '@media (width < 768px), print { .bad { display: block; } }', '@media'],
    [css, '@media (width < 768px), (height < 500px) { .bad { display: block; } }', '@media'],
    [css, '@media (width >= 768px) and (min-height: 600px) { .bad { display: block; } }', '@media'],
    [css, '@media (width < 768px) and (not (hover: hover)) { .bad { display: block; } }', '@media'],
    [css, '@media not (width < 768px) { .bad { display: block; } }', '@media'],
    [css, '@media not screen and (width < 768px) { .bad { display: block; } }', '@media'],
    [css, '@MEDIA (width < 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (WIDTH < 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (width/*c*/</*c*/768px) { .bad { display: block; } }', '@media'],
    [css, '@media (width < 768px) { @media (width < 820px) { .bad { display: block; } } }', '@media'],
    [css, '@media (width < 820px) { @media (width < 768px) { .bad { display: block; } } }', '@media'],
    [css, '@container (width < 40rem) { @media (width < 768px) { .bad { display: block; } } }', '@media'],
    [css, '@media (width <\u00a0768px) { .bad { display: block; } }', '@media'],
    [css, '@media \u00a0(width < 768px) { .bad { display: block; } }', '@media'],
    [css, '@media (width < 768px)\u00a0and\u00a0(pointer: fine) { .bad { display: block; } }', '@media'],
    [css, '@media (width < calc(768px)) { .bad { display: block; } }', 'width chưa phân giải'],
    [css, '@media (width < min(768px, 100vw)) { .bad { display: block; } }', 'width chưa phân giải'],
    [css, '@media (width < var(--space-4)) { .bad { display: block; } }', 'width chưa phân giải'],
    [css, '@media (width) { .bad { display: block; } }', 'width chưa phân giải'],
    [css, '@media (width < 768px { .bad { display: block; } }', 'width chưa phân giải'],
    [css, '@media (width < 768px)) { .bad { display: block; } }', 'width chưa phân giải'],
    [css, '@media width < 768px { .bad { display: block; } }', 'width chưa phân giải'],
    [css, '@media ((width < 768px) and foo(width < 820px)) { .bad { display: block; } }', 'width chưa phân giải'],
  // --- @media Tailwind tùy ý và có tên ngoài 6 mốc (sm/max-sm/xl/2xl, length:, env(), @import) ---
    [tsx, 'const tm1 = <div className="max-[768px]:block" />;', '@media'],
    [tsx, 'const tm2 = <div className="min-[768px]:block" />;', '@media'],
    [tsx, 'const tm3 = <div className="max-[820px]:block" />;', '@media'],
    [tsx, 'const tm4 = <div className="[@media(width<768px)]:block" />;', '@media'],
    [tsx, 'const tm5 = <div className="[@media(max-inline-size:800px)]:flex" />;', '@media'],
    [tsx, 'const tm6 = <div className="[@media(360px<=inline-size<800px)]:flex" />;', '@media'],
    [tsx, 'const tm7 = <div className="max-[var(--space-4)]:block" />;', 'width chưa phân giải'],
    [tsx, 'const tm8 = <div className="sm:flex" />;', '@media'],
    [tsx, 'const tm9 = <div className="max-sm:hidden" />;', '@media'],
    [tsx, 'const tm10 = <div className="not-sm:block" />;', '@media'],
    [tsx, 'const tm11 = <div className="xl:text-5xl" />;', '@media'],
    [tsx, 'const tm12 = <div className="max-xl:hidden" />;', '@media'],
    [tsx, 'const tm13 = <div className="2xl:grid" />;', '@media'],
    [tsx, 'const tm14 = <div className="max-2xl:grid" />;', '@media'],
    [tsx, 'const tm15 = <div className="hover:sm:flex" />;', '@media'],
    [tsx, 'const tm16 = <div className="max-[length:820px]:flex" />;', '@media'],
    [tsx, 'const tm17 = <div className="max-[env(safe-area-inset-left)]:flex" />;', 'width chưa phân giải'],
    [tsx, 'const tc9 = <div className="@md:flex" />;', '@container'],
    [tsx, 'const tc10 = <div className="@lg/topnav:flex" />;', '@container'],
    [tsx, 'const tc11 = <div className="@max-sm:block" />;', '@container'],
    [tsx, 'const tc12 = <div className="@[length:36rem]:flex" />;', '@container'],
    [css, '@import "./x.css" (max-width: 820px);', '@media'],
  ];
  assert.ok(rejectedCases.length >= 70, `expected >=70 adversarial cases, got ${rejectedCases.length}`);
  for (const [file, snippet, expectedRule] of rejectedCases) {
    const files = fixture();
    files.set(css, baseCss(files.get(css)));
    files.set(file, files.get(file) + '\n' + snippet);
    const bad = await measure(files);
    const issues = check(bad, snapshot(bad), stdLock);
    assert.ok(issues.some(d => d.rule === expectedRule), `${snippet} -> ${JSON.stringify(issues)}`);
  }

  // Tổ tiên @container style(...) phải làm cả khối @container/@media chuẩn lồng bên trong rơi về nợ (giết đột biến hasContainerStyle).
  const styleAncestorContainer = await changed(css, s => baseCss(s) + '\n@container style(--x: 1) { @container nav (width < 36rem) { .bad { display: flex; } } }');
  const styleContainerDebts = styleAncestorContainer.debts.filter(d => d.rule === '@container' && (d.value.includes('style(--x: 1)') || d.value.includes('36rem')));
  assert.equal(styleContainerDebts.length, 2, JSON.stringify(styleContainerDebts));
  const styleAncestorMedia = await changed(css, s => baseCss(s) + '\n@container style(--x: 1) { @media (width < 768px) { .bad { display: block; } } }');
  assert.ok(check(styleAncestorMedia, snapshot(styleAncestorMedia), stdLock).some(d => d.rule === '@media'));

  // Hai đầu của @media khoảng inline-size đều được đếm vào trần media.
  const mediaRange = await changed(css, s => s + '\n@media (360px <= inline-size < 800px) { .x { display: flex; } }');
  assert.deepEqual(mediaRange.records.media.map(d => d.value).slice(-2), ['360px', '800px']);

  // 4. Khai báo nợ (hex, spacing, stylelint, style) bên trong @media/@container chuẩn vẫn bị chặn.
  const dirtyInside = await changed(css, s => baseCss(s) + `
    @media (width < 768px) { .dm { color: #abcdef; padding: 13px; } }
    @container nav (width < 50rem) { .dc { color: #123456; padding: 11px; } }
  `);
  const dirtyIssues = check(dirtyInside, snapshot(dirtyInside), stdLock);
  assert.equal(dirtyIssues.filter(d => d.rule === 'hex').length, 2);
  assert.equal(dirtyIssues.filter(d => d.rule === 'spacing').length, 2);
  assert.equal(dirtyIssues.filter(d => d.rule === 'stylelint').length, 2);
  const dirtyStyle = await changed(tsx, s => s + '\nconst badInline = <div style={{ color: "var(--ink)" }} />;');
  assert.ok(check(dirtyStyle, snapshot(dirtyStyle), lock).some(d => d.rule === 'style'));

  // 5. Trần 6 mốc @media và trần 24 mốc @container giữ nguyên; sm:/xl:/2xl: cộng vào trần media còn md:/lg: và @import thường vẫn hợp lệ.
  const over6 = await changed(css, s => baseCss(s) + '\n@media (width < 820px) { .seventh { display: block; } }');
  assert.equal(over6.counts.media, 7);
  assert.ok(check(over6, snapshot(over6), stdLock).some(d => d.rule === 'media'));

  const smFiles = fixture();
  smFiles.set(css, baseCss(smFiles.get(css)));
  smFiles.set(tsx, smFiles.get(tsx) + '\nconst badSm = <div className="sm:flex" />;');
  const overSm = await measure(smFiles);
  assert.equal(overSm.counts.media, 7);
  assert.ok(check(overSm, snapshot(overSm), stdLock).some(d => d.rule === 'media'));
  assert.ok(check(overSm, snapshot(overSm), stdLock).some(d => d.rule === '@media'));

  const okStdTw = fixture();
  okStdTw.set(css, baseCss(okStdTw.get(css)) + '\n@import "./max-width.css";');
  okStdTw.set(tsx, okStdTw.get(tsx) + '\nconst okBp = <div className="md:flex lg:text-4xl" />;');
  const okStdRes = await measure(okStdTw);
  assert.deepEqual(check(okStdRes, snapshot(okStdRes), stdLock), []);

  const over24 = Array.from({ length: 20 }, (_, i) => `@container c${i} (inline-size < ${410 + i}px) { .c${i} { display: block; } }`).join('\n');
  const capped24 = await changed(css, s => baseCss(s) + '\n' + over24);
  assert.equal(capped24.counts.container, 25);
  assert.ok(check(capped24, snapshot(capped24), stdLock).some(d => d.rule === 'container'));

  // 6. Nền v2 dựng lại với includeStandardContainer & includeStandardMedia khớp sameSiteShape.
  const v2Files = fixture();
  v2Files.set(css, baseCss(v2Files.get(css)));
  const rebuiltV2 = snapshot(await measure(v2Files, { includeStandardContainer: true, includeStandardMedia: true }), ['RM-15'], 2);
  assert.equal(rebuiltV2.sites[css]['@media'].length, 6);
  assert.equal(rebuiltV2.sites[css]['@container'].length, 4);
  assert.deepEqual(check(stdBase, stdLock, rebuiltV2), []);
});

test('RM-18 · kiểm dương 100% cặp màu/viền nguồn thật và kiểm âm hạ tương phản hoặc dùng màu đồ họa làm chữ', async () => {
  const realFiles = readSources();
  const realMeasured = await measure(realFiles);
  assert.deepEqual(
    realMeasured.issues.filter(d => ['tương phản chữ', 'tương phản viền', 'màu đồ họa làm chữ'].includes(d.rule)),
    [],
  );

  // Kiểm âm 1: hạ chữ trên --accent-soft xuống dưới 4,5:1 phải trượt.
  const lowSoft = new Map(realFiles);
  lowSoft.set(primitive, lowSoft.get(primitive).replace('--accent-light-hover: #173A87;', '--accent-light-hover: #7390D4;'));
  const lowSoftResult = await measure(lowSoft);
  assert.ok(lowSoftResult.issues.some(d => d.rule === 'tương phản chữ' && d.prop === '--accent-on-soft'), JSON.stringify(lowSoftResult.issues));

  // Kiểm âm 2: hạ --border-input xuống dưới 3,0:1 (kể cả mốc PO06 #7F8DA3 = 2,93:1 trên giấy #F3EFE6) hoặc gộp trùng --border phải trượt.
  const lowBorderLight = new Map(realFiles);
  lowBorderLight.set(primitive, lowBorderLight.get(primitive).replace('--border-input-light: #7A889E;', '--border-input-light: #7F8DA3;'));
  const lowBorderLightResult = await measure(lowBorderLight);
  assert.ok(lowBorderLightResult.issues.some(d => d.rule === 'tương phản viền' && d.prop === '--border-input'));

  const sameBorder = new Map(realFiles);
  sameBorder.set('src/styles/tokens/semantic.css', sameBorder.get('src/styles/tokens/semantic.css').replace('--border-input: var(--border-input-dark);', '--border-input: var(--border);'));
  const sameBorderResult = await measure(sameBorder);
  assert.ok(sameBorderResult.issues.some(d => d.rule === 'tương phản viền' && d.value.includes('trùng --border')));

  // Kiểm âm 3: gắn lại opacity-80 cho .pdf-tone-zoom-badge phải trượt.
  const dimZoom = new Map(realFiles);
  dimZoom.set(
    'src/features/library/PdfReaderToolbar.tsx',
    dimZoom.get('src/features/library/PdfReaderToolbar.tsx').replace('className="pdf-tone-zoom-badge num"', 'className="pdf-tone-zoom-badge num opacity-80"'),
  );
  const dimZoomResult = await measure(dimZoom);
  assert.ok(dimZoomResult.issues.some(d => d.rule === 'tương phản chữ' && d.value.includes('.pdf-tone-zoom-badge')));

  // Kiểm âm 4: dùng --coral hoặc --monitor-* làm màu chữ qua CSS, inline style hoặc Tailwind utility đều bị chặn dù đổi cả mốc nợ.
  const graphicCases = [
    [css, '.bad { color: var(--coral); }'],
    [css, '.bad { color: var(--monitor-ecg); }'],
    [css, '.bad { color: var(--monitor-capno); }'],
    [css, '.bad { color: var(--monitor-spo2); }'],
    [css, '.bad { color: var(--monitor-alert); }'],
    [tsx, "const bad = <span style={{ color: 'var(--coral)' }} />;"],
    [tsx, "const bad = <span style={{ color: 'var(--monitor-alert)' }} />;"],
    [tsx, 'const bad = <span className="text-[var(--coral)]" />;'],
    [tsx, 'const bad = <span className="text-(--monitor-ecg)" />;'],
    [tsx, 'const bad = <span className="hover:text-(color:--monitor-spo2)" />;'],
    [tsx, 'const bad = <span className="[color:var(--coral)]" />;'],
  ];
  for (const [file, snippet] of graphicCases) {
    const files = fixture();
    files.set(primitive, files.get(primitive).replace('--ink:', '--coral: #D9534F; --monitor-ecg: #4CA87A; --monitor-capno: #E09F3E; --monitor-spo2: #4AA3DF; --monitor-alert: #D9534F; --ink:'));
    files.set(file, files.get(file) + '\n' + snippet);
    const res = await measure(files);
    rejects(res, 'màu đồ họa làm chữ');
  }

  // Kiểm âm 5 (M4 · 3a): bất kỳ input/select/textarea/hộp kiểm nào đổi viền thường khỏi --border-input đều bị chặn.
  for (const [targetFile, from, to] of [
    ['src/styles/components/study-setup.css', 'border: 1px solid var(--border-input);', 'border: 1px solid var(--border-strong);'],
    ['src/styles/components/flashcards.css', 'border: 1px solid var(--border-input);', 'border: 1px solid var(--border-strong);'],
    ['src/features/resources/resources.css', 'border-color: var(--border-input);', 'border-color: var(--border-strong);'],
    ['src/styles/components/reader-controls.css', 'input.pdf-search-input {\n  background: var(--bg-card);\n  border-color: var(--border-input);', 'input.pdf-search-input {\n  background: var(--bg-card);\n  border-color: var(--border-strong);'],
    ['src/features/library/PdfSearchBar.tsx', 'className="pdf-search-input min-h-touch', 'style={{ borderColor: \'var(--border-strong)\' }} className="pdf-search-input min-h-touch'],
  ]) {
    const mutated = new Map(realFiles);
    const prev = mutated.get(targetFile);
    assert.ok(prev.includes(from), `${targetFile} thiếu ${from}`);
    mutated.set(targetFile, prev.replace(from, to));
    const res = await measure(mutated);
    assert.ok(res.issues.some(d => d.rule === 'viền ô nhập'), `${targetFile} phải bị chặn khi bỏ --border-input`);
  }

  // Kiểm âm 6 (M6 · 3b & 3c): trộn alpha 1 lớp/2 lớp *-soft < 4,5:1, nền rgba cứng ở PdfReaderToolbar, hoặc --monitor-* < 3:1 trên nền sáng đều bị chặn.
  const lowAlphaOk = new Map(realFiles);
  lowAlphaOk.set(primitive, lowAlphaOk.get(primitive).replace('--ok-dark: #67C796;', '--ok-dark: #4CA87A;'));
  assert.ok((await measure(lowAlphaOk)).issues.some(d => d.rule === 'tương phản chữ' && d.prop === '--ok'));

  const lowAlphaInfo = new Map(realFiles);
  lowAlphaInfo.set(primitive, lowAlphaInfo.get(primitive).replace('--info-dark: #75BDF0;', '--info-dark: #4AA3DF;'));
  assert.ok((await measure(lowAlphaInfo)).issues.some(d => d.rule === 'tương phản chữ' && d.prop === '--info'));

  const hardRgbaPeek = new Map(realFiles);
  hardRgbaPeek.set(
    'src/features/library/PdfReaderToolbar.tsx',
    hardRgbaPeek.get('src/features/library/PdfReaderToolbar.tsx').replace(
      'data-testid="pdf-peek-original-btn"',
      "data-testid=\"pdf-peek-original-btn\" style={{ backgroundColor: 'rgba(76, 168, 122, 0.45)', color: 'var(--ok)' }}",
    ),
  );
  assert.ok((await measure(hardRgbaPeek)).issues.some(d => d.rule === 'tương phản chữ' && d.value.includes('rgba(76, 168, 122, 0.45)')));

  const lowLightMonitor = new Map(realFiles);
  lowLightMonitor.set(primitive, lowLightMonitor.get(primitive).replace('--monitor-capno-light: #A8610D;', '--monitor-capno-light: #E09F3E;'));
  assert.ok((await measure(lowLightMonitor)).issues.some(d => d.rule === 'tương phản đồ họa' && d.prop === '--monitor-capno'));

  // Kiểm âm 7 (M7 · 3d): viền focus liên kết trang PDF quay về --focus-ring, mất lớp halo hoặc bị control-states.css ghi đè đều bị chặn.
  const pdfUsesUiRing = new Map(realFiles);
  pdfUsesUiRing.set(
    'src/styles/components/reader-page.css',
    pdfUsesUiRing.get('src/styles/components/reader-page.css').replace('outline: 2px solid var(--pdf-link-focus-ink);', 'outline: 2px solid var(--focus-ring);'),
  );
  assert.ok((await measure(pdfUsesUiRing)).issues.some(d => d.rule === 'tương phản viền' && d.value.includes('.pdf-link-hotspot')));

  const pdfDropsHalo = new Map(realFiles);
  pdfDropsHalo.set(
    'src/styles/components/reader-page.css',
    pdfDropsHalo.get('src/styles/components/reader-page.css').replace('box-shadow: 0 0 0 2px var(--pdf-link-focus-halo);', ''),
  );
  assert.ok((await measure(pdfDropsHalo)).issues.some(d => d.rule === 'tương phản viền' && d.value.includes('night')));

  const controlClobbersPdf = new Map(realFiles);
  controlClobbersPdf.set(
    'src/styles/components/control-states.css',
    controlClobbersPdf.get('src/styles/components/control-states.css').replace(':not(.pdf-link-hotspot):focus-visible', ':focus-visible'),
  );
  assert.ok((await measure(controlClobbersPdf)).issues.some(d => d.rule === 'tương phản viền' && d.value.includes('control-states.css')));

  // Kiểm âm 8 (Minor 1 #199 · bắt M1): --bg-sidebar phải nằm trong vòng kiểm chính (chữ nền đặc, --border-input và --monitor-*).
  const lowSidebarContrast = new Map(realFiles);
  lowSidebarContrast.set(primitive, lowSidebarContrast.get(primitive).replace('--bg-sidebar-dark: #0C1016;', '--bg-sidebar-dark: #4B5563;'));
  const sidebarIssues = (await measure(lowSidebarContrast)).issues;
  assert.ok(sidebarIssues.some(d => d.rule === 'tương phản chữ' && d.prop === '--text-muted' && d.value.includes('/ --bg-sidebar')), 'phải bắt lỗi chữ nền đặc trên --bg-sidebar');
  assert.ok(sidebarIssues.some(d => d.rule === 'tương phản viền' && d.prop === '--border-input' && d.value.includes('/ --bg-sidebar')), 'phải bắt lỗi --border-input trên --bg-sidebar');
  assert.ok(sidebarIssues.some(d => d.rule === 'tương phản đồ họa' && d.prop === '--monitor-ecg' && d.value.includes('/ --bg-sidebar')), 'phải bắt lỗi --monitor-* trên --bg-sidebar');
});

test('RM-17a · kiểm dương 7 vai trò --type-*, .num, phạm vi Cài đặt và kiểm âm mọi vi phạm thang chữ', async () => {
  const realFiles = readSources();
  const ok = await analyzeTypography(realFiles, { enforcedFiles: SETTINGS_SURFACES });
  assert.deepEqual(ok.issues, [], JSON.stringify(ok.issues));
  assert.equal(ok.scoped.text10, 0);
  assert.equal(ok.scoped.text11, 0);
  assert.equal(ok.scoped.cssSub12, 0);
  assert.equal(ok.scoped.textXs, 0);
  assert.equal(ok.scoped.legacyTwText, 0);
  assert.equal(ok.scoped.cssFontLiterals, 0);
  assert.equal(ok.scoped.fontShorthand, 0);
  assert.equal(ok.scoped.cssMono, 0);
  assert.equal(ok.scoped.monoWithVi, 0);
  assert.equal(ok.scoped.weight700, 0);
  assert.equal(ok.scoped.weightOver700, 0);
  assert.equal(ok.scoped.inlineStyle, 0);
  assert.equal(ok.scoped.headingBelowBody, 0);
  assert.equal(ok.global.fontShorthand, 0);
  assert.equal(ok.global.weightOver700, 0);
  assert.equal(ok.existingDebt.length, 0);
  assert.equal(EXISTING_FONT_SHORTHAND_DEBT.length, 0);
  assert.equal(TYPE_ROLES.length, 9);

  const mutate = (file, fn) => {
    const copy = new Map(realFiles);
    const prev = copy.get(file);
    const next = fn(prev);
    assert.notEqual(next, prev, `Đột biến không đổi ${file}`);
    copy.set(file, next);
    return analyzeTypography(copy);
  };

  // Kiểm âm nền: thiếu token --type-*, thiếu @theme inline, thiếu @source inline, thiếu .num.
  const noCaption = await mutate('src/styles/tokens/scales.css', s => s.replace('--type-caption: 0.75rem;', ''));
  assert.ok(noCaption.issues.some(d => d.rule === 'nền thang chữ' && d.value.includes('--type-caption')));

  const noTheme = await mutate('src/styles/tokens/scales.css', s => s.replace('--text-body: var(--type-body);', ''));
  assert.ok(noTheme.issues.some(d => d.rule === 'nền thang chữ' && d.value.includes('--text-body')));

  const noSource = await mutate('src/styles/tokens/scales.css', s => s.replace('text-display', ''));
  assert.ok(noSource.issues.some(d => d.rule === 'nền thang chữ' && d.value.includes('text-display')));

  const badNum = await mutate('src/styles/components/base.css', s => s.replace('font-family: var(--font-sans);\n  font-variant-numeric: tabular-nums;', 'font-variant-numeric: tabular-nums;'));
  assert.ok(badNum.issues.some(d => d.rule === 'tiện ích .num'));

  // Kiểm âm Cài đặt: cỡ tùy ý, text-xs/sm, literal CSS, <13px ngoài caption, heading < thân, weight 700, mono chữ Việt, >2 style.
  for (const [file, target, replacement, rule] of [
    ['src/features/settings/SyncAndBackupPanel.tsx', 'text-label font-medium', 'text-[11px] font-medium', 'cỡ chữ tùy ý'],
    ['src/features/settings/SyncAndBackupPanel.tsx', 'text-label font-medium', 'text-[10px] font-medium', 'cỡ chữ tùy ý'],
    ['src/features/settings/SyncAndBackupPanel.tsx', 'text-label font-medium', 'text-(length:--type-label) font-medium', 'cỡ chữ tùy ý'],
    ['src/features/settings/RestorePreflightDialog.tsx', 'text-label num', 'text-xs num', 'cỡ chữ cũ Tailwind'],
    ['src/features/settings/RestorePreflightDialog.tsx', 'text-title font-semibold', 'text-lg font-semibold', 'cỡ chữ cũ Tailwind'],
    ['src/features/settings/RestorePreflightDialog.tsx', 'text-title font-semibold', 'text-title font-bold', 'độ đậm 700'],
    ['src/features/settings/RestorePreflightDialog.tsx', 'text-title font-semibold', 'text-label font-semibold', 'tiêu đề nhỏ hơn thân'],
    ['src/styles/components/settings.css', 'font-size: var(--type-body);', 'font-size: 0.875rem;', 'cỡ chữ ngoài thang'],
    ['src/styles/components/settings-controls.css', 'font-size: var(--type-caption);', 'font-size: 0.6875rem;', 'cỡ chữ < 13px'],
    ['src/styles/components/settings.css', 'font-size: var(--type-title);', 'font-size: var(--type-label);', 'tiêu đề nhỏ hơn thân'],
    ['src/styles/components/settings.css', 'font-weight: 600;', 'font-weight: 700;', 'độ đậm 700'],
    ['src/styles/components/settings.css', 'font-weight: 600;', 'font-weight: 800;', 'độ đậm > 700'],
    ['src/styles/components/settings.css', 'font-weight: 600;', 'font-weight: 900;', 'độ đậm > 700'],
    ['src/styles/components/settings.css', 'font-weight: 600;', 'font-weight: bolder;', 'độ đậm > 700'],
    ['src/styles/components/navigation-labels.css', 'color: var(--text-secondary);', 'color: var(--text-secondary); font-weight: 800;', 'độ đậm > 700'],
    ['src/features/settings/RestorePreflightDialog.tsx', 'text-title font-semibold', 'text-title font-extrabold', 'độ đậm > 700'],
    ['src/features/settings/RestorePreflightDialog.tsx', 'text-title font-semibold', 'text-title font-black', 'độ đậm > 700'],
    ['src/features/settings/RestorePreflightDialog.tsx', 'text-title font-semibold', 'text-title font-[800]', 'độ đậm > 700'],
    ['src/styles/components/settings.css', 'font-size: var(--type-body);', 'font: bold 18px/1 system-ui;', 'shorthand font'],
    ['src/styles/components/settings.css', 'font-size: var(--type-body);', 'font: .75rem var(--font-mono);', 'shorthand font'],
    ['src/styles/components/settings.css', 'font-size: var(--type-body);', 'font: 800 var(--type-body)/var(--type-body-lh) var(--font-sans);', 'độ đậm > 700'],
    ['src/styles/components/settings.css', 'font-size: var(--type-body);', 'font: caption;', 'shorthand font'],
    ['src/styles/components/navigation-labels.css', 'color: var(--text-secondary); }', 'color: var(--text-secondary); }\n.extra-short { font: 12px/1.2 var(--font-sans); }', 'shorthand font'],
    ['src/styles/components/settings.css', 'font-family: var(--font-sans);', 'font-family: var(--font-mono);', 'mono trong CSS'],
    ['src/features/settings/SettingsView.tsx', '<span className="settings-row-meta">Thư viện trên máy</span>', '<span className="settings-row-meta font-mono">Thư viện trên máy</span>', 'mono chữ Việt'],
    ['src/features/settings/SyncAndBackupPanel.tsx', 'className="settings-row-meta text-right num"', 'className="settings-row-meta text-right font-mono"', 'mono chữ Việt'],
  ]) {
    const res = await mutate(file, s => s.replace(target, replacement));
    assert.ok(res.issues.some(d => d.rule === rule), `${file} (${replacement}) phải bị chặn bởi ${rule}: ${JSON.stringify(res.issues)}`);
  }

  // Shorthand font: inherit (reset CSS) vẫn hợp lệ; shorthand có bold/mono ở Cài đặt bị bắt đủ cả luật thành phần.
  const inheritReset = await mutate('src/styles/components/settings.css', s => s + '\n.reset-inherit { font: inherit; }\n');
  assert.deepEqual(inheritReset.issues, [], JSON.stringify(inheritReset.issues));

  const shorthandAll = await mutate('src/styles/components/settings.css', s => s.replace('font-size: var(--type-body);', 'font: bold 18px/1 var(--font-mono);'));
  for (const expectedRule of ['shorthand font', 'cỡ chữ ngoài thang', 'độ đậm 700', 'mono trong CSS']) {
    assert.ok(shorthandAll.issues.some(d => d.rule === expectedRule), `Thiếu luật ${expectedRule}: ${JSON.stringify(shorthandAll.issues)}`);
  }

  // Kiểm âm quá 2 style={{ trong nhóm Cài đặt.
  const tooManyStyles = await mutate(
    'src/features/settings/BuiltinQBankRow.tsx',
    s => s.replace('<div id="builtin-qbank-title" className="settings-row-label">', '<div id="builtin-qbank-title" className="settings-row-label" style={{ opacity: 1 }}><span style={{ opacity: 1 }} /><span style={{ opacity: 1 }} />'),
  );
  assert.ok(tooManyStyles.issues.some(d => d.rule === 'style={{ Cài đặt'));
});

test('RM-17b · kiểm dương thang chữ nhóm Studio/Trình sửa ảnh và kiểm âm vi phạm thang chữ, font shorthand và style={{', async () => {
  const realFiles = readSources();
  const okAll = await analyzeTypography(realFiles);
  assert.deepEqual(okAll.issues, [], JSON.stringify(okAll.issues));

  const ok = await analyzeTypography(realFiles, { enforcedFiles: STUDIO_SURFACES });
  assert.deepEqual(ok.issues, [], JSON.stringify(ok.issues));
  assert.equal(ok.scoped.text10, 0);
  assert.equal(ok.scoped.text11, 0);
  assert.equal(ok.scoped.cssSub12, 0);
  assert.equal(ok.scoped.textXs, 0);
  assert.equal(ok.scoped.legacyTwText, 0);
  assert.equal(ok.scoped.cssFontLiterals, 0);
  assert.equal(ok.scoped.cssMono, 0);
  assert.equal(ok.scoped.monoWithVi, 0);
  assert.equal(ok.scoped.weight700, 0);
  assert.equal(ok.scoped.inlineStyle, 1);
  assert.equal(ok.scoped.headingBelowBody, 0);

  const mutate = (file, fn) => {
    const copy = new Map(realFiles);
    const prev = copy.get(file);
    const next = fn(prev);
    assert.notEqual(next, prev, `Đột biến không đổi ${file}`);
    copy.set(file, next);
    return analyzeTypography(copy);
  };

  for (const [file, target, replacement, rule] of [
    ['src/features/studio/Studio.tsx', 'className="ash-btn min-h-touch text-label"', 'className="ash-btn min-h-touch text-xs"', 'cỡ chữ cũ Tailwind'],
    ['src/features/studio/Studio.tsx', 'className="text-caption studio-cram-hint"', 'className="text-[11px] studio-cram-hint"', 'cỡ chữ tùy ý'],
    ['src/features/studio/Studio.tsx', 'className="text-caption studio-cram-hint"', 'className="text-[10px] studio-cram-hint"', 'cỡ chữ tùy ý'],
    ['src/features/studio/Studio.tsx', 'className="studio-summary num"', 'className="studio-summary font-mono"', 'mono chữ Việt'],
    ['src/features/studio/Studio.tsx', '<h2>Điểm yếu</h2>', '<h2 className="text-label">Điểm yếu</h2>', 'tiêu đề nhỏ hơn thân'],
    ['src/features/studio/studio.css', 'font-size: var(--type-body);', 'font-size: 0.875rem;', 'cỡ chữ ngoài thang'],
    ['src/features/studio/studio.css', 'font-size: var(--type-headline);', 'font-size: var(--type-label);', 'tiêu đề nhỏ hơn thân'],
    ['src/features/studio/image.css', 'font-size: var(--type-title);\n  line-height: 1;\n  font-weight: 600;', 'font: bold 18px/1 system-ui;', 'độ đậm 700'],
    ['src/features/studio/image.css', 'font-size: var(--type-title);\n  line-height: 1;\n  font-weight: 600;', 'font: bold 18px/1 system-ui;', 'cỡ chữ ngoài thang'],
    ['src/features/studio/image.css', 'font-size: var(--type-caption);', 'font-size: 0.6875rem;', 'cỡ chữ < 13px'],
    ['src/features/studio/image.css', 'font-family: var(--font-sans);', 'font-family: var(--font-mono);', 'mono trong CSS'],
  ]) {
    const res = await mutate(file, s => s.replace(target, replacement));
    assert.ok(res.issues.some(d => d.rule === rule), `${file} (${replacement}) phải bị chặn bởi ${rule}: ${JSON.stringify(res.issues)}`);
  }

  // Kiểm âm style={{ > 0 trên Studio.tsx và > 1 trên nhóm Studio.
  const studioStaticStyle = await mutate(
    'src/features/studio/Studio.tsx',
    s => s.replace('<h2>Điểm yếu</h2>', '<h2 style={{ margin: 0 }}>Điểm yếu</h2>'),
  );
  assert.ok(studioStaticStyle.issues.some(d => d.rule === 'style={{ Studio.tsx'));
  assert.ok(studioStaticStyle.issues.some(d => d.rule === 'style={{ Studio'));

  const editorExtraStyle = await mutate(
    'src/features/studio/ImageEditor.tsx',
    s => s.replace('<div className="studio-pane">', '<div className="studio-pane" style={{ opacity: 1 }}>'),
  );
  assert.ok(editorExtraStyle.issues.some(d => d.rule === 'style={{ Studio'));
});

test('RM-17c · kiểm dương thang chữ nhóm Thiết lập phiên và kiểm âm vi phạm thang chữ, font shorthand và style={{', async () => {
  const realFiles = readSources();
  assert.equal(STUDY_SETUP_SURFACES.length, 5);
  for (const file of [...STUDIO_SURFACES, ...STUDY_SETUP_SURFACES]) {
    assert.ok(ENFORCED_SURFACES.includes(file), `${file} phải nằm trong ENFORCED_SURFACES`);
  }

  const okAll = await analyzeTypography(realFiles);
  assert.deepEqual(okAll.issues, [], JSON.stringify(okAll.issues));

  const ok = await analyzeTypography(realFiles, { enforcedFiles: STUDY_SETUP_SURFACES });
  assert.deepEqual(ok.issues, [], JSON.stringify(ok.issues));
  assert.equal(ok.scoped.text10, 0);
  assert.equal(ok.scoped.text11, 0);
  assert.equal(ok.scoped.cssSub12, 0);
  assert.equal(ok.scoped.textXs, 0);
  assert.equal(ok.scoped.legacyTwText, 0);
  assert.equal(ok.scoped.cssFontLiterals, 0);
  assert.equal(ok.scoped.fontShorthand, 0);
  assert.equal(ok.scoped.cssMono, 0);
  assert.equal(ok.scoped.monoWithVi, 0);
  assert.equal(ok.scoped.weight700, 0);
  assert.equal(ok.scoped.weightOver700, 0);
  assert.equal(ok.scoped.inlineStyle, 0);
  assert.equal(ok.scoped.headingBelowBody, 0);

  const mutate = (file, fn) => {
    const copy = new Map(realFiles);
    const prev = copy.get(file);
    const next = fn(prev);
    assert.notEqual(next, prev, `Đột biến không đổi ${file}`);
    copy.set(file, next);
    return analyzeTypography(copy);
  };

  for (const [file, target, replacement, rule] of [
    ['src/features/workbench/StudySetupPanel.tsx', 'className="mt-auto text-label font-medium num"', 'className="mt-auto text-xs font-medium num"', 'cỡ chữ cũ Tailwind'],
    ['src/features/workbench/StudySetupPanel.tsx', 'className="setup-text-secondary m-0 text-label"', 'className="setup-text-secondary m-0 text-[11px]"', 'cỡ chữ tùy ý'],
    ['src/features/workbench/StudySetupPanel.tsx', 'className="mt-auto text-label font-medium num"', 'className="mt-auto text-label font-medium font-mono"', 'mono chữ Việt'],
    ['src/features/workbench/StudySetupPanel.tsx', 'className="setup-text-primary m-0 text-title font-semibold"', 'className="setup-text-primary m-0 text-label font-semibold"', 'tiêu đề nhỏ hơn thân'],
    ['src/features/workbench/studySetup.css', 'font-size: var(--type-body);', 'font-size: 0.875rem;', 'cỡ chữ ngoài thang'],
    ['src/styles/components/study-mobile.css', 'font-size: var(--type-caption);', 'font-size: 11px;', 'cỡ chữ ngoài thang'],
    ['src/styles/components/study-presets.css', 'font-weight: 600;', 'font-weight: 700;', 'độ đậm 700'],
    ['src/styles/components/study-setup.css', 'font-size: var(--type-body);', 'font: bold 15px/1.5 var(--font-sans);', 'shorthand font'],
    ['src/styles/components/study-setup.css', '.study-setup h3 {\n  font-size: var(--type-body);', '.study-setup h3 {\n  font-size: var(--type-label);', 'tiêu đề nhỏ hơn thân'],
  ]) {
    const res = await mutate(file, s => s.replace(target, replacement));
    assert.ok(res.issues.some(d => d.rule === rule), `${file} (${replacement}) phải bị chặn bởi ${rule}: ${JSON.stringify(res.issues)}`);
  }

  const extraSetupStyle = await mutate(
    'src/features/workbench/StudySetupPanel.tsx',
    s => s.replace('<h1 className="dash-title">Thiết lập phiên học</h1>', '<h1 className="dash-title" style={{ margin: 0 }}>Thiết lập phiên học</h1>'),
  );
  assert.ok(extraSetupStyle.issues.some(d => d.rule === 'style={{ Thiết lập phiên'));
});

test('RM-17d · khóa thang chữ toàn kho (<= 9 cỡ chữ, <= 60 caption <13px, 0 text-xs/legacy, 0 weight 700, 0 shorthand font, 0 mono chữ Việt, <= 60 style={{)', async () => {
  const realFiles = readSources();
  const ok = await analyzeTypography(realFiles);
  assert.deepEqual(ok.issues, [], JSON.stringify(ok.issues));
  assert.ok(ok.global.fontSizes.length <= 9, `cỡ chữ toàn kho ${ok.global.fontSizes.length} > 9`);
  assert.equal(ok.global.text10, 0);
  assert.equal(ok.global.text11, 0);
  assert.equal(ok.global.cssSub12, 0);
  assert.equal(ok.global.arbitraryTextSize, 0);
  assert.equal(ok.global.textXs, 0);
  assert.equal(ok.global.legacyTwText, 0);
  assert.equal(ok.global.cssFontLiterals, 0);
  assert.equal(ok.global.sub13NonCaption, 0);
  assert.ok(ok.global.sub13Total <= 60, `caption < 13px ${ok.global.sub13Total} > 60`);
  assert.equal(ok.global.fontShorthand, 0);
  assert.equal(ok.global.weight700, 0);
  assert.equal(ok.global.weightOver700, 0);
  assert.equal(ok.global.cssMono, 0);
  assert.equal(ok.global.monoWithVi, 0);
  assert.equal(ok.global.headingBelowBody, 0);
  assert.ok(ok.global.inlineStyle <= 60, `style={{ ${ok.global.inlineStyle} > 60`);

  const mutate = (file, fn) => {
    const copy = new Map(realFiles);
    const prev = copy.get(file);
    const next = fn(prev);
    assert.notEqual(next, prev, `Đột biến không đổi ${file}`);
    copy.set(file, next);
    return analyzeTypography(copy);
  };

  for (const [file, target, replacement, rule] of [
    ['src/features/workbench/WorkbenchQuestionPane.tsx', 'className="study-core-heading text-title"', 'className="study-core-heading text-lg"', 'cỡ chữ cũ Tailwind'],
    ['src/features/workbench/WorkbenchQuestionPane.tsx', 'className="study-tip-heading text-reading font-semibold"', 'className="study-tip-heading text-label font-semibold"', 'tiêu đề nhỏ hơn thân'],
    ['src/features/workbench/WorkbenchQuestionPane.tsx', '<span className="num">Đã có {linkedCards.length} thẻ</span>', '<span className="font-mono">Đã có {linkedCards.length} thẻ</span>', 'mono chữ Việt'],
    ['src/features/workbench/WorkbenchSubbar.tsx', 'className="study-exam-clock num"', 'className="study-exam-clock font-mono"', 'mono chữ Việt'],
    ['src/features/dashboard/TodayHero.tsx', 'className="today-heading text-display"', 'className="today-heading text-[11px]"', 'cỡ chữ tùy ý'],
    ['src/features/resources/resources.css', 'font-weight: 600;', 'font-weight: 700;', 'độ đậm 700'],
    ['src/features/workbench/examResults.css', 'font-weight: 600;', 'font-weight: 650;', 'độ đậm 700'],
    ['src/styles/components/bookshelf.css', 'font-family: var(--font-serif);', 'font: 600 10.5px/1.3 var(--font-mono);', 'shorthand font'],
    ['src/styles/components/workbench.css', 'font-family: var(--font-serif);', 'font-family: var(--font-mono);', 'mono trong CSS'],
  ]) {
    const res = await mutate(file, s => s.replace(target, replacement));
    assert.ok(res.issues.some(d => d.rule === rule), `${file} (${replacement}) phải bị chặn bởi ${rule}: ${JSON.stringify(res.issues)}`);
  }

  // Kiểm âm vượt trần 9 cỡ chữ toàn kho (thêm 1 cỡ ngoài 9 vai trò phải báo).
  const over9Sizes = await mutate(
    'src/styles/components/navigation-labels.css',
    s => s + '\n.x1 { font-size: 14px; }\n',
  );
  assert.ok(over9Sizes.issues.some(d => d.rule === 'số cỡ chữ toàn kho'));

  // Kiểm âm vượt trần 60 caption < 13px toàn kho.
  const extraCaps = Array.from({ length: 25 }, (_, i) => `.cap-extra-${i} { font-size: var(--type-caption); }`).join('\n');
  const over60Caps = await mutate('src/styles/components/navigation-labels.css', s => s + '\n' + extraCaps + '\n');
  assert.ok(over60Caps.issues.some(d => d.rule === 'caption < 13px'));

  // Kiểm âm vượt trần 60 style={{ toàn kho (#497: 40→42, #523: 42→46 sau khi gỡ 4 style={{ ở ExamResults.tsx).
  const extraStyles = Array.from({ length: 46 }, (_, i) => `<span key="${i}" style={{ opacity: 1 }} />`).join('');
  const over60Styles = await mutate(
    'src/features/dashboard/TodayHero.tsx',
    s => s.replace('</section>', `${extraStyles}</section>`),
  );
  assert.ok(over60Styles.issues.some(d => d.rule === 'style={{ toàn kho'));
});

test('RM-19 · khóa duration <= 5, easing <= 3, 0 literal ms ngoài token, 0 transition height/top/margin*', async () => {
  const real = await measure(readSources());
  assert.ok(real.counts.duration <= 5, `duration ${real.counts.duration} > 5`);
  assert.ok(real.counts.easing <= 3, `easing ${real.counts.easing} > 3`);
  assert.equal(real.debts.filter(d => d.rule === 'motion').length, 0);
  assert.equal(real.issues.filter(d => d.rule === 'chuyển động bố cục').length, 0);

  for (const snippet of [
    '.bad { transition: height var(--motion-short) ease; }',
    '.bad { transition: top var(--motion-short) ease; }',
    '.bad { transition: margin-top var(--motion-short) ease; }',
    '.bad { transition-property: opacity, margin-block-start; }',
  ]) {
    const r = await changed(css, s => s + '\n' + snippet);
    rejects(r, 'chuyển động bố cục');
  }
});

test('RM-28 · khóa 3 cỡ token icon lucide-react, 1 strokeWidth, 0 marker <summary>, <Play> đúng ngữ nghĩa và 0 .toFixed( UI', async () => {
  const realFiles = readSources();
  const scales = realFiles.get('src/styles/tokens/scales.css') ?? '';
  const base = realFiles.get('src/styles/components/base.css') ?? '';
  assert.match(scales, /--icon-sm:\s*12px;/);
  assert.match(scales, /--icon-md:\s*16px;/);
  assert.match(scales, /--icon-lg:\s*20px;/);
  assert.match(base, /summary\s*\{[^}]*list-style:\s*none;/);
  assert.match(base, /summary::marker,\s*summary::-webkit-details-marker\s*\{[^}]*display:\s*none;/);
  assert.match(base, /svg\.lucide\[width="12"\]\s*\{[^}]*var\(--icon-sm\)/);
  assert.match(base, /svg\.lucide\[width="16"\]\s*\{[^}]*var\(--icon-md\)/);
  assert.match(base, /svg\.lucide\[width="20"\]\s*\{[^}]*var\(--icon-lg\)/);

  const sizes = new Set();
  const strokeOverrides = [];
  const missingSize = [];
  const badSummary = [];
  const badPlay = [];
  const uiToFixed = [];
  const formatBytesDefs = [];
  const formatMiBDefs = [];
  const allowedInternalToFixed = new Set([
    'src/features/dashboard/DashboardCharts.tsx',
    'src/features/library/PdfPageCanvas.tsx',
  ]);

  for (const [file, code] of realFiles) {
    if (file.endsWith('.css')) {
      assert.doesNotMatch(code, /stroke-width\s*:/, `Không được đặt stroke-width cứng trên CSS icon: ${file}`);
      continue;
    }
    if (file === 'src/features/library/pdfReadingTone.ts') {
      assert.doesNotMatch(code, /Warm Archival Ivory/);
    }
    if (/\bfunction\s+formatBytesVi\b/.test(code)) formatBytesDefs.push(file);
    if (/\bfunction\s+formatMiB\b/.test(code)) formatMiBDefs.push(file);

    const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
    const lucideIcons = new Set();
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && st.moduleSpecifier.text === 'lucide-react') {
        const nb = st.importClause?.namedBindings;
        if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) lucideIcons.add(el.name.text);
      }
    }

    function walk(node) {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'toFixed') {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        const lineText = code.split(/\r?\n/)[line - 1] ?? '';
        const isInternalSvgOrCss = allowedInternalToFixed.has(file) &&
          (/(?:p\.[xy]|padY \+ plotH|seg\[|scaleX)/.test(lineText));
        if (!isInternalSvgOrCss) uiToFixed.push(`${file}:${line}`);
      }
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText(sf) === 'summary') {
        const hasChevron = node.getText(sf).includes('<ChevronDown');
        if (!hasChevron) badSummary.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`);
      }
      if (lucideIcons.size > 0 && (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node))) {
        const tag = node.tagName.getText(sf);
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        if (tag === 'Play' && !file.startsWith('src/features/workbench/')) {
          badPlay.push(`${file}:${line}`);
        }
        const isLocalWrapper = tag === 'SourceIcon' || tag === 'SectionIcon';
        if (lucideIcons.has(tag) || (!isLocalWrapper && /(?:^|[A-Z])Icon$/.test(tag))) {
          let sz = null;
          for (const attr of node.attributes.properties) {
            if (!ts.isJsxAttribute(attr)) continue;
            if (attr.name.text === 'size') sz = attr.initializer?.getText(sf);
            if (attr.name.text === 'strokeWidth') strokeOverrides.push(`${file}:${line} <${tag}>`);
          }
          if (sz == null) missingSize.push(`${file}:${line} <${tag}>`);
          else sizes.add(sz);
        }
      }
      ts.forEachChild(node, walk);
    }
    walk(sf);
  }

  assert.deepEqual([...sizes].sort(), ['{12}', '{16}', '{20}']);
  assert.deepEqual(strokeOverrides, []);
  assert.deepEqual(missingSize, []);
  assert.deepEqual(badSummary, []);
  assert.deepEqual(badPlay, []);
  assert.deepEqual(uiToFixed, []);
  assert.deepEqual(formatBytesDefs, ['src/lib/restoreErrors.ts']);
  assert.deepEqual(formatMiBDefs, []);
});

test('#228 · ds-scale-check bắt text-[var(...)], [font-size:...], đổi alias token, ghi đè --type-*, style={{fontSize}}, font-mono bọc .map() và giữ ca hợp lệ', async () => {
  const realFiles = readSources();
  const mutate = (file, fn) => {
    const copy = new Map(realFiles);
    const prev = copy.get(file);
    const next = fn(prev);
    assert.notEqual(next, prev, `Đột biến không đổi ${file}`);
    copy.set(file, next);
    return analyzeTypography(copy);
  };

  // 1. text-[var(...)] và text-(--...) trỏ cỡ chữ bị bắt; màu chữ vẫn hợp lệ.
  const textVarScale = await mutate(
    'src/features/settings/SyncAndBackupPanel.tsx',
    s => s.replace('text-label font-medium', 'text-[var(--type-caption)] font-medium'),
  );
  assert.ok(textVarScale.issues.some(d => d.rule === 'cỡ chữ tùy ý'), JSON.stringify(textVarScale.issues));

  const textVarCustom = new Map(realFiles);
  textVarCustom.set('src/styles/components/navigation-labels.css', textVarCustom.get('src/styles/components/navigation-labels.css') + '\n:root { --sneaky-size: 11px; }\n');
  textVarCustom.set(
    'src/features/settings/SyncAndBackupPanel.tsx',
    textVarCustom.get('src/features/settings/SyncAndBackupPanel.tsx').replace('text-label font-medium', 'text-[var(--sneaky-size)] font-medium'),
  );
  const textVarCustomRes = await analyzeTypography(textVarCustom);
  assert.ok(textVarCustomRes.issues.some(d => d.rule === 'cỡ chữ tùy ý'), JSON.stringify(textVarCustomRes.issues));

  const textShortVar = new Map(realFiles);
  textShortVar.set('src/styles/components/navigation-labels.css', textShortVar.get('src/styles/components/navigation-labels.css') + '\n:root { --sneaky-size: 11px; }\n');
  textShortVar.set(
    'src/features/settings/SyncAndBackupPanel.tsx',
    textShortVar.get('src/features/settings/SyncAndBackupPanel.tsx').replace('text-label font-medium', 'text-(--sneaky-size) font-medium'),
  );
  const textShortVarRes = await analyzeTypography(textShortVar);
  assert.ok(textShortVarRes.issues.some(d => d.rule === 'cỡ chữ tùy ý'), JSON.stringify(textShortVarRes.issues));

  const textVarColorValid = await mutate(
    'src/features/settings/SyncAndBackupPanel.tsx',
    s => s.replace('text-label font-medium', 'text-label text-[var(--text-primary)] font-medium'),
  );
  assert.deepEqual(textVarColorValid.issues, [], JSON.stringify(textVarColorValid.issues));

  // 2. [font-size:...] bị bắt (cả literal lẫn var(), cả JSX lẫn @apply); arbitrary property khác hợp lệ.
  for (const [file, target, replacement, expectedRule] of [
    ['src/features/settings/SyncAndBackupPanel.tsx', 'text-label font-medium', '[font-size:11px] font-medium', 'cỡ chữ tùy ý'],
    ['src/features/settings/SyncAndBackupPanel.tsx', 'text-label font-medium', 'md:[font-size:var(--type-caption)] font-medium', 'cỡ chữ tùy ý'],
    ['src/features/settings/RestorePreflightDialog.tsx', 'text-title font-semibold', '[font-size:13px] font-semibold', 'tiêu đề nhỏ hơn thân'],
    ['src/features/settings/RestorePreflightDialog.tsx', 'text-title font-semibold', 'text-title [font-weight:700]', 'độ đậm 700'],
    ['src/styles/components/settings.css', 'font-size: var(--type-body);', '@apply [font-size:11px];', 'cỡ chữ tùy ý'],
  ]) {
    const res = await mutate(file, s => s.replace(target, replacement));
    assert.ok(res.issues.some(d => d.rule === expectedRule), `${replacement} -> ${JSON.stringify(res.issues)}`);
  }
  const arbOtherValid = await mutate(
    'src/features/settings/SyncAndBackupPanel.tsx',
    s => s.replace('text-label font-medium', 'text-label [color:var(--text-primary)] font-medium'),
  );
  assert.deepEqual(arbOtherValid.issues, [], JSON.stringify(arbOtherValid.issues));

  // 3. Đổi alias token (--control-label, --reading-size, --today-heading-lg) bị bắt; giữ nguyên hợp lệ.
  for (const [file, from, to] of [
    ['src/styles/tokens/primitives.css', '--control-label: var(--type-label);', '--control-label: 14px;'],
    ['src/styles/tokens/primitives.css', '--control-label: var(--type-label);', '--control-label: var(--type-caption);'],
    ['src/styles/tokens/primitives.css', '--reading-size: var(--type-reading);', '--reading-size: 0.875rem;'],
    ['src/features/dashboard/dashboard.css', '--today-heading-lg: var(--type-hero);', '--today-heading-lg: 2rem;'],
    ['src/styles/components/settings.css', 'font-size: var(--type-body);', '--control-label: 14px; font-size: var(--control-label);'],
  ]) {
    const res = await mutate(file, s => s.replace(from, to));
    assert.ok(res.issues.some(d => d.rule === 'đổi alias thang chữ'), `${file} ${to} -> ${JSON.stringify(res.issues)}`);
  }

  // 4. Ghi đè --type-* hoặc --text-<role> ở bất kỳ tệp CSS, @media, selector hay inline style/setProperty đều bị bắt.
  for (const [file, mutator] of [
    ['src/features/studio/studio.css', s => s + '\n.hack { --type-body: 11px; }\n'],
    ['src/styles/tokens/scales.css', s => s + '\n@media (width < 768px) { :root { --type-title: 14px; } }\n'],
    ['src/styles/tokens/scales.css', s => s + '\n[data-theme="dark"] { --type-label: 12px; }\n'],
    ['src/styles/components/settings.css', s => s + '\n.hack { --text-body: 11px; }\n'],
    ['src/features/dashboard/TodayHero.tsx', s => s.replace('<section', '<section style={{ "--type-body": "11px" } as React.CSSProperties}')],
    ['src/features/dashboard/TodayHero.tsx', s => s + '\nfunction f(el: HTMLElement) { el.style.setProperty("--type-caption", "10px"); }\n'],
  ]) {
    const res = await mutate(file, mutator);
    assert.ok(res.issues.some(d => d.rule === 'ghi đè --type-*'), `${file} -> ${JSON.stringify(res.issues)}`);
  }
  const unrelatedCustomPropValid = await mutate(
    'src/styles/components/settings.css',
    s => s + '\n.ok-prop { --local-offset: 4px; }\n',
  );
  assert.deepEqual(unrelatedCustomPropValid.issues, [], JSON.stringify(unrelatedCustomPropValid.issues));

  // 5. style={{ fontSize }} bị bắt (literal, số, biến ngoài thang, động); var(--type-*) và style không phải fontSize hợp lệ.
  for (const expr of [
    "fontSize: '11px'",
    'fontSize: 14',
    "fontSize: '0.875rem'",
    "['font-size']: '14px'",
    'fontSize: dynamicSize',
    "fontSize: 'var(--custom-size)'",
  ]) {
    const res = await mutate(
      'src/features/dashboard/TodayHero.tsx',
      s => s.replace('<section', `<section style={{ ${expr} }}`),
    );
    assert.ok(res.issues.some(d => d.rule === 'style={{ fontSize }}'), `${expr} -> ${JSON.stringify(res.issues)}`);
  }
  const inlineHeadingSmall = await mutate(
    'src/features/dashboard/TodayHero.tsx',
    s => s.replace('<h1', '<h1 style={{ fontSize: "var(--type-label)" }}'),
  );
  assert.ok(inlineHeadingSmall.issues.some(d => d.rule === 'tiêu đề nhỏ hơn thân'), JSON.stringify(inlineHeadingSmall.issues));
  const inlineWeight700 = await mutate(
    'src/features/dashboard/TodayHero.tsx',
    s => s.replace('<section', '<section style={{ fontWeight: 700 }}'),
  );
  assert.ok(inlineWeight700.issues.some(d => d.rule === 'độ đậm 700'), JSON.stringify(inlineWeight700.issues));
  const inlineTypeTokenValid = await mutate(
    'src/features/dashboard/TodayHero.tsx',
    s => s.replace('<section', '<section style={{ fontSize: "var(--type-body)" }}'),
  );
  assert.deepEqual(inlineTypeTokenValid.issues, [], JSON.stringify(inlineTypeTokenValid.issues));

  // 6. font-mono bọc .map() chứa chữ Việt bị bắt; ASCII hoặc con bọc font-sans/num hợp lệ.
  for (const snippet of [
    '<div className="font-mono">{["a"].map(k => <span key={k}>Đường thở</span>)}</div>',
    '<div className="font-mono">{["a"].map(k => { return <span key={k}>Gây mê</span>; })}</div>',
    '<div className="font-mono">{["Chuyên đề", "Bài"].map(t => <span key={t}>{t}</span>)}</div>',
  ]) {
    const res = await mutate(
      'src/features/dashboard/TodayHero.tsx',
      s => s.replace('</section>', `${snippet}</section>`),
    );
    assert.ok(res.issues.some(d => d.rule === 'mono chữ Việt'), `${snippet} -> ${JSON.stringify(res.issues)}`);
  }
  for (const validSnippet of [
    '<div className="font-mono">{["a", "b"].map(k => <code key={k}>{k}</code>)}</div>',
    '<div className="font-mono">{["a"].map(k => <span key={k} className="font-sans">Đường thở</span>)}</div>',
    '<div className="num">{["a"].map(k => <span key={k}>Đường thở</span>)}</div>',
  ]) {
    const res = await mutate(
      'src/features/dashboard/TodayHero.tsx',
      s => s.replace('</section>', `${validSnippet}</section>`),
    );
    assert.deepEqual(res.issues, [], `${validSnippet} -> ${JSON.stringify(res.issues)}`);
  }

  // 7. Ca bổ sung từ review #309: [--type-body:10px], hover:[--control-label:10px], style={{ fontSize }} viết tắt,
  //    text-[calc(1rem/2)] có md:/!, hằng chuỗi cùng tệp qua className, và 2 ca không bắt nhầm ở font-mono.
  const arbTypeOverride = await mutate(
    'src/features/settings/SyncAndBackupPanel.tsx',
    s => s.replace('text-label font-medium', 'text-label [--type-body:10px] font-medium'),
  );
  assert.ok(arbTypeOverride.issues.some(d => d.rule === 'ghi đè --type-*'), JSON.stringify(arbTypeOverride.issues));

  const arbAliasOverride = await mutate(
    'src/features/settings/SyncAndBackupPanel.tsx',
    s => s.replace('text-label font-medium', 'text-label hover:[--control-label:10px] font-medium'),
  );
  assert.ok(arbAliasOverride.issues.some(d => d.rule === 'đổi alias thang chữ'), JSON.stringify(arbAliasOverride.issues));

  const shorthandFontSize = await mutate(
    'src/features/dashboard/TodayHero.tsx',
    s => s.replace('return (', 'const fontSize = 10;\n  return (').replace('<section', '<section style={{ fontSize }}'),
  );
  assert.ok(shorthandFontSize.issues.some(d => d.rule === 'style={{ fontSize }}'), JSON.stringify(shorthandFontSize.issues));

  const shorthandFontSizeValid = await mutate(
    'src/features/dashboard/TodayHero.tsx',
    s => s.replace('return (', 'const fontSize = "var(--type-body)";\n  return (').replace('<section', '<section style={{ fontSize }}'),
  );
  assert.deepEqual(shorthandFontSizeValid.issues, [], JSON.stringify(shorthandFontSizeValid.issues));

  for (const calcCls of ['text-[calc(1rem/2)]', 'md:!text-[calc(1rem/2)]', 'md:text-[calc(1rem/2)]!']) {
    const res = await mutate(
      'src/features/settings/SyncAndBackupPanel.tsx',
      s => s.replace('text-label font-medium', `${calcCls} font-medium`),
    );
    assert.ok(res.issues.some(d => d.rule === 'cỡ chữ tùy ý'), `${calcCls} -> ${JSON.stringify(res.issues)}`);
  }

  const localConstClsBad = await mutate(
    'src/features/dashboard/TodayHero.tsx',
    s => s.replace('return (', 'const sneakyCls = "text-[11px]";\n  return (').replace('<section', '<section className={sneakyCls}'),
  );
  assert.ok(localConstClsBad.issues.some(d => d.rule === 'cỡ chữ tùy ý'), JSON.stringify(localConstClsBad.issues));

  const localConstClsValid = await mutate(
    'src/features/dashboard/TodayHero.tsx',
    s => s.replace('return (', 'const okCls = "text-body";\n  return (').replace('<section', '<section className={okCls}'),
  );
  assert.deepEqual(localConstClsValid.issues, [], JSON.stringify(localConstClsValid.issues));

  const monoMapLengthValid = await mutate(
    'src/features/dashboard/TodayHero.tsx',
    s => s.replace('</section>', '<div className="font-mono">{["Đường thở", "Gây mê"].map(s => s.length)}</div></section>'),
  );
  assert.deepEqual(monoMapLengthValid.issues, [], JSON.stringify(monoMapLengthValid.issues));

  const monoMapChildSansValid = await mutate(
    'src/features/dashboard/TodayHero.tsx',
    s => s.replace('</section>', '<div className="font-mono">{["Đường thở"].map(t => <span key={t} className="font-sans">{t}</span>)}</div></section>'),
  );
  assert.deepEqual(monoMapChildSansValid.issues, [], JSON.stringify(monoMapChildSansValid.issues));

  const monoChildConstSansValid = await mutate(
    'src/features/dashboard/TodayHero.tsx',
    s => s.replace('return (', 'const sansCls = "font-sans";\n  return (').replace('</section>', '<div className="font-mono"><span className={sansCls}>Đường thở</span></div></section>'),
  );
  assert.deepEqual(monoChildConstSansValid.issues, [], JSON.stringify(monoChildConstSansValid.issues));
});

test('#228 · ds-tokens quy đổi rounded-* có tên và chặn tiền tố not-md:/not-lg:, giữ ca hợp lệ', async () => {
  // Dựng fixture đủ 7 giá trị radius chuẩn (0, 2px, 4px, 8px, 12px, 16px, 999px).
  const sevenRadiiCss = `
    :root { --r2: 2px; --r4: 4px; --r12: 12px; --r16: 16px; --rpill: 999px; }
    .r0 { border-radius: 0; }
    .r2 { border-radius: var(--r2); }
    .r4 { border-radius: var(--r4); }
    .r12 { border-radius: var(--r12); }
    .r16 { border-radius: var(--r16); }
    .rpill { border-radius: var(--rpill); }
  `;
  const rBase = await changed(css, s => s + sevenRadiiCss);
  const rLock = snapshot(rBase);
  assert.equal(rBase.counts.radius, 7);

  // Ca hợp lệ: tất cả rounded-* thuộc thang 7 giá trị đều quy đổi đúng, không tăng counts.radius và không tạo strict-utility.
  const validRoundedFiles = fixture();
  validRoundedFiles.set(css, validRoundedFiles.get(css) + sevenRadiiCss);
  validRoundedFiles.set(
    tsx,
    validRoundedFiles.get(tsx) + '\nconst okRounded = <div className="rounded rounded-none rounded-xs rounded-sm rounded-lg rounded-xl rounded-2xl rounded-full rounded-t-lg md:flex max-md:sr-only" />;',
  );
  const validRounded = await measure(validRoundedFiles);
  assert.deepEqual(check(validRounded, snapshot(validRounded), rLock), []);
  assert.equal(validRounded.counts.radius, 7);
  assert.ok(validRounded.radiusDeclarations >= rBase.radiusDeclarations + 9, `expected named rounded-* to count as border-radius decls (${validRounded.radiusDeclarations} vs ${rBase.radiusDeclarations})`);

  // Ca bị bắt: rounded-md (6px), rounded-t-md (6px), rounded-3xl (24px), rounded-4xl (32px) làm vượt trần 7.
  for (const cls of ['rounded-md', 'hover:rounded-t-md', 'rounded-3xl', 'rounded-4xl']) {
    const badFiles = fixture();
    badFiles.set(css, badFiles.get(css) + sevenRadiiCss);
    badFiles.set(tsx, badFiles.get(tsx) + `\nconst badR = <div className="${cls}" />;`);
    const bad = await measure(badFiles);
    assert.equal(bad.counts.radius, 8, `${cls} phải đẩy số radius từ 7 lên 8`);
    assert.ok(check(bad, snapshot(bad), rLock).some(d => d.rule === 'radius'), `${cls} phải bị chặn bởi radius`);
  }

  // Ca bị bắt: tiền tố not-md:, not-lg:, hover:not-md:, not-max-md: phải bị chặn bởi @media.
  for (const cls of ['not-md:hidden', 'not-lg:block', 'hover:not-md:flex', 'not-max-md:hidden']) {
    const bad = await changed(tsx, s => s + `\nconst badBp = <div className="${cls}" />;`);
    rejects(bad, '@media');
  }

  // Chỉ khi nâng từ v3 mới cho đổi rounded-md sang rounded-lg/sm trên tổ tiên nợ cũ.
  const v3Before = await changed(tsx, s => s.replace('className="min-h-touch', 'className="rounded-md min-h-touch'));
  const v3After = await changed(tsx, s => s.replace('className="min-h-touch', 'className="rounded-lg min-h-touch'));
  assert.deepEqual(check(v3After, snapshot(v3After), snapshot(v3Before, ['RM-15'], 3)), []);
  assert.ok(check(v3After, snapshot(v3After), snapshot(v3Before)).some(d => d.rule === 'style'));

  // Nguồn thật không còn rounded-md (counts.radius <= 7).
  const realMeasured = await measure(readSources());
  assert.ok(realMeasured.counts.radius <= 7, `radius nguồn thật ${realMeasured.counts.radius} > 7`);
});
