import { parse } from 'postcss';
import { compile } from 'tailwindcss';
import { expect, it } from 'vitest';
import { cssSection, tokensCss } from './testCss';

const sheet = parse(tokensCss);

it('biên dịch min-h-touch từ @theme inline và giữ kích thước chạm 48px', async () => {
  const inline = cssSection(tokensCss, '@theme inline', ':where(:root)');
  const compiler = await compile(inline + '\n@tailwind utilities;');
  const utilities = parse(compiler.build([]));
  const heights: string[] = [];
  utilities.walkDecls('min-height', d => {
    if (d.parent?.type === 'rule' && d.parent.selector === '.min-h-touch') heights.push(d.value);
  });
  expect(heights).toEqual(['var(--control-touch)']);
  expect(tokensCss).toContain('--control-touch: 48px;');
});

it('giữ thứ tự các lớp trong Reader và vỏ ứng dụng', () => {
  const levels = new Map<string, number>();
  sheet.walkDecls(/^--z-/, d => { levels.set('var(' + d.prop + ')', Number(d.value)); });
  expect(new Set(levels.values()).size).toBeLessThanOrEqual(9);
  const layers = new Map<string, number>();
  sheet.walkDecls('z-index', d => {
    expect(levels.has(d.value)).toBe(true);
    if (d.parent?.type === 'rule') {
      for (const selector of d.parent.selectors) layers.set(selector, levels.get(d.value)!);
    }
  });
  const reader = '.pdf-reader[data-immersive="true"]';
  const hud = layers.get(reader + ' .pdf-hud-top');
  expect(hud).toBe(levels.get('var(--z-toolbar)'));
  expect(layers.get(reader + ' .pdf-scrubber-bar')).toBe(hud);
  const increasing = (...values: (number | undefined)[]) => {
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeGreaterThan(values[i - 1]!);
  };
  increasing(
    levels.get('var(--z-base)'), levels.get('var(--z-content)'),
    layers.get(reader + '::before'), hud,
    layers.get(reader + ' :is(.pdf-search-bar, .pdf-bookmark-form)'),
    layers.get(reader + ' .pdf-status-banner'), levels.get('var(--z-popover)'), levels.get('var(--z-modal)'),
  );
  increasing(
    layers.get('.mobile-topbar'), layers.get('.floating-pill'), levels.get('var(--z-popover)'),
    layers.get('.sheet-backdrop'), layers.get('.bottom-sheet'),
  );
});

it('giữ reduced motion cho HUD, lớp chuyển màn và bìa sách', () => {
  const disabled = new Set<string>();
  sheet.walkAtRules('media', rule => {
    if (rule.params !== '(prefers-reduced-motion: reduce)') return;
    rule.walkDecls(/^(transition|animation)$/, d => {
      if (d.value !== 'none' || d.parent?.type !== 'rule') return;
      for (const selector of d.parent.selectors) disabled.add(selector + '/' + d.prop);
    });
  });
  expect(disabled).toContain('.pdf-reader[data-immersive="true"] .pdf-hud-top/transition');
  expect(disabled).toContain('.ash-view-stage/animation');
  expect(disabled).toContain('.book-cover-frame/transition');
});
