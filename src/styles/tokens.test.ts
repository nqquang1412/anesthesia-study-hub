import { parse } from 'postcss';
import { compile } from 'tailwindcss';
import { expect, it } from 'vitest';
import { HIGHLIGHT_COLOR_OPTIONS } from '../features/library/PdfPageCanvas';
import { PDF_READING_TONE_OPTIONS } from '../features/library/pdfReadingTone';
import { cssSection, readSourceCss, tokensCss } from './testCss';

const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);
const { readFileSync } = await loadBuiltin('fs');

const dashboardHeroCss = readSourceCss('src/features/dashboard/dashboard.css');
const todayAnalyticsCss = readSourceCss('src/features/dashboard/todayAnalytics.css');
const todayResponsiveCss = readSourceCss('src/features/dashboard/todayResponsive.css');
const clozeReviewCss = readSourceCss('src/features/flashcards/clozeReview.css');
const examResultsCss = readSourceCss('src/features/workbench/examResults.css');
const resourcesCss = readSourceCss('src/features/resources/resources.css');
const studioCss = readSourceCss('src/features/studio/studio.css');
const dashboardComponentsCss = readSourceCss('src/styles/components/dashboard.css');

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
  expect(layers.get(reader + ':not(:has(.pdf-reader-stage))::before')).toBe(levels.get('var(--z-overlay)'));
  increasing(
    levels.get('var(--z-base)'), levels.get('var(--z-content)'),
    layers.get(reader + ' .pdf-reader-stage::before'), hud,
    layers.get(reader + ' :is(.pdf-search-bar, .pdf-bookmark-form)'),
    layers.get(reader + ' .pdf-status-banner'), levels.get('var(--z-popover)'), levels.get('var(--z-modal)'),
  );
  increasing(
    layers.get('.mobile-topbar'), layers.get('.floating-pill'), levels.get('var(--z-popover)'),
    levels.get('var(--z-modal)'), layers.get('.bottom-sheet'),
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
  expect(disabled).toContain('.ash-btn/transition');
  expect(disabled).toContain('.ash-seg/transition');
  expect(disabled).toContain('.ash-chip/transition');
});

it('họ .ash-btn/.ash-seg/.ash-chip, --radius-card, 1 bán kính pill và --disabled-* đạt chuẩn PO06', () => {
  const parseHex = (hex: string): [number, number, number] => {
    const n = Number.parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const relLum = (hex: string) => {
    const [r, g, b] = parseHex(hex);
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const lStar = (hex: string) => {
    const y = relLum(hex);
    return y <= 216 / 24389 ? (24389 / 27) * y : 116 * Math.cbrt(y) - 16;
  };
  const contrast = (a: string, b: string) => {
    const [lo, hi] = [relLum(a), relLum(b)].sort((x, y) => x - y);
    return (hi + 0.05) / (lo + 0.05);
  };

  // Token nền cho RM-16a: --radius-card = 12px, 1 bán kính pill (999px), --disabled-* đủ 3 biến.
  expect(tokensCss).toContain('--radius-card: var(--radius-12);');
  expect(tokensCss).toContain('--radius-pill: 999px;');
  expect(tokensCss).toContain('--radius-round: var(--radius-pill);');
  expect(tokensCss).not.toContain('9999px');
  expect(tokensCss.match(/--disabled-border:\s*var\(--border\);/g)?.length).toBe(2);

  // Đọc token thật từ tokensCss để tự động bắt lệch khi đổi màu trong tương lai.
  const collectVars = (matcher: (sel: string) => boolean) => {
    const map = new Map<string, string>();
    sheet.walkRules(rule => {
      if (rule.parent?.type === 'atrule' && rule.parent.name === 'media') return;
      if (!rule.selectors.some(matcher)) return;
      rule.walkDecls(/^--/, d => { map.set(d.prop, d.value.trim()); });
    });
    return map;
  };
  const baseVars = collectVars(s => s.includes(':where(:root)') && !s.includes('color-scheme'));
  const darkVars = new Map([...baseVars, ...collectVars(s => s.includes('[data-theme="dark"]') && !s.includes('uniform'))]);
  const obsidianVars = new Map([...darkVars, ...collectVars(s => s.includes('[data-surface-mode="uniform"]'))]);
  const lightVars = new Map([...baseVars, ...collectVars(s => s.includes('[data-theme="light"]'))]);
  const resolveVar = (vars: Map<string, string>, raw: string, depth = 0): string => {
    if (depth > 8) throw new Error(`Vòng alias: ${raw}`);
    const m = /^var\((--[\w-]+)\)$/.exec(raw.trim());
    if (!m) return raw.trim();
    const next = vars.get(m[1]);
    if (!next) throw new Error(`Thiếu token ${m[1]}`);
    return resolveVar(vars, next, depth + 1);
  };

  // Kiểm L*(disabled) nằm giữa --bg-page và nút bật, cùng tương phản chữ >= 4,5:1 trên cả 3 theme.
  for (const [, vars] of [['Ivory', lightVars], ['Hybrid', darkVars], ['Obsidian', obsidianVars]] as const) {
    const val = (name: string) => resolveVar(vars, `var(${name})`);
    const lPage = lStar(val('--bg-page'));
    const lDis = lStar(val('--disabled-bg'));
    const lPri = lStar(val('--btn-primary-bg'));
    const [lo, hi] = [lPage, lPri].sort((a, b) => a - b);
    expect(lDis).toBeGreaterThan(lo);
    expect(lDis).toBeLessThan(hi);
    expect(contrast(val('--btn-primary-fg'), val('--btn-primary-bg'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(val('--btn-primary-fg'), val('--accent-hover'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(val('--disabled-fg'), val('--disabled-bg'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(val('--accent-on-soft'), val('--accent-soft'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(val('--text-primary'), val('--bg-card'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(val('--text-primary'), val('--accent-soft'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(val('--danger-action-fg'), val('--danger-action'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(val('--danger-action-fg'), val('--danger-hover'))).toBeGreaterThanOrEqual(4.5);
  }

  // Kiểm cấu trúc họ .ash-btn, .ash-seg, .ash-chip: đủ biến thể/cỡ/trạng thái, không khóa height, không đổ bóng.
  const selectors = new Set<string>();
  const chipBaseRules: string[] = [];
  sheet.walkRules(rule => {
    for (const sel of rule.selectors) selectors.add(sel);
    const inMedia = rule.parent?.type === 'atrule' && rule.parent.name === 'media';
    if (!inMedia && rule.selectors.some(sel => /^\.ash-chip$/.test(sel.trim()))) chipBaseRules.push(rule.selector);
    const isControl = rule.selectors.some(sel => /\.(?:ash-btn|ash-seg|ash-chip)\b/.test(sel));
    if (isControl) {
      rule.walkDecls('height', d => {
        // Chỉ cho phép vạch nhấn 2px trên pseudo-element ::after của .ash-seg.
        const isAfter = rule.selectors.every(sel => sel.includes('::after'));
        if (!isAfter) expect(d.value).toBe('auto');
      });
      rule.walkDecls('box-shadow', d => {
        expect(d.value).toBe('none');
      });
    }
    if (rule.selectors.some(sel => sel.trim() === '.settings-group')) {
      rule.walkDecls('box-shadow', d => expect(d.value).toBe('none'));
      rule.walkDecls('border-radius', d => expect(d.value).toBe('var(--radius-card)'));
    }
  });

  // Chỉ có một bản định nghĩa gốc .ash-chip (mở rộng bản có sẵn, không tạo bản thứ hai).
  expect(chipBaseRules).toHaveLength(1);
  for (const required of [
    '.ash-btn',
    '.ash-btn[data-variant="primary"]',
    '.ash-btn[data-variant="secondary"]',
    '.ash-btn[data-variant="ghost"]',
    '.ash-btn[data-variant="danger"]',
    '.ash-btn[data-size="sm"]',
    '.ash-btn[data-size="md"]',
    '.ash-btn[data-size="lg"]',
    '.ash-btn[data-size="icon"]',
    '.ash-btn:focus-visible',
    '.ash-btn:is(:disabled, [aria-disabled="true"])',
    '.ash-seg-group',
    '.ash-seg',
    '.ash-seg:focus-visible',
    '.ash-seg:is([aria-pressed="true"], [aria-selected="true"], .is-active):not(:disabled, [aria-disabled="true"])',
    '.ash-seg:is([aria-pressed="true"], [aria-selected="true"], .is-active):not(:disabled, [aria-disabled="true"])::after',
    '.ash-seg:is(:disabled, [aria-disabled="true"])',
    '.ash-chip',
    '.ash-chip[data-size="sm"]',
    '.ash-chip:focus-visible',
    '.ash-chip:is([aria-pressed="true"], [aria-selected="true"], .is-active):not(:disabled, [aria-disabled="true"])',
    '.ash-chip:is(:disabled, [aria-disabled="true"])',
  ]) {
    expect(selectors.has(required), `Thiếu selector ${required}`).toBe(true);
  }

  // Đã thu hồi sạch lớp nút/segmented cũ, lớp settings cũ, .preset-badge và .setup-seg-*.
  expect(tokensCss).not.toMatch(/\.(?:primary|secondary|ghost|icon|segmented)-btn\b/);
  expect(tokensCss).not.toMatch(/\.segmented\b/);
  expect(tokensCss).not.toMatch(/\.settings-btn-(?:primary|secondary|ghost)\b/);
  expect(tokensCss).not.toMatch(/\.settings-seg-btn\b/);
  expect(tokensCss).not.toMatch(/\.preset-badge\b/);
  expect(tokensCss).not.toMatch(/\.setup-seg-(?:btn|track)\b/);
  expect(tokensCss).toContain('.settings-group:has(#settings-gmhs-builtin) :is(#settings-gmhs-saf, #settings-gmhs-import):not(:disabled)');

  // .setup-toggle phải bám --control-min để nhận 48px trên tablet cảm ứng (any-pointer: coarse).
  let setupToggleMinHeight: string | null = null;
  let coarseControlMin: string | null = null;
  sheet.walkRules(rule => {
    if (rule.selectors.some(sel => sel.trim() === '.setup-toggle')) {
      rule.walkDecls('min-height', d => { setupToggleMinHeight = d.value; });
    }
    const parentMedia = rule.parent?.type === 'atrule' && rule.parent.name === 'media' ? rule.parent.params.trim() : '';
    if (parentMedia.includes('any-pointer: coarse')) {
      rule.walkDecls('--control-min', d => { coarseControlMin = d.value; });
    }
  });
  expect(setupToggleMinHeight).toBe('var(--control-min)');
  expect(coarseControlMin).toBe('var(--control-touch)');
});

it('Major-1 · .ash-chip cho phép xuống dòng theo max-width: 100%, không ép white-space: nowrap', () => {
  let chipHasMaxWidth = false;
  let chipHasNormalWrap = false;
  const chipNowrapRules: string[] = [];
  sheet.walkRules(rule => {
    const targetsChip = rule.selectors.some(sel => /\.ash-chip\b/.test(sel));
    if (!targetsChip) return;
    rule.walkDecls(d => {
      if (d.prop === 'max-width' && d.value.trim() === '100%') chipHasMaxWidth = true;
      if (d.prop === 'white-space' && d.value.trim() === 'normal') chipHasNormalWrap = true;
      if (d.prop === 'white-space' && d.value.trim() === 'nowrap') chipNowrapRules.push(rule.selector);
    });
  });
  expect(chipHasMaxWidth).toBe(true);
  expect(chipHasNormalWrap).toBe(true);
  expect(chipNowrapRules).toEqual([]);
});

it('Major-2 · hover của .ash-btn/.ash-seg/.ash-chip chỉ trong @media (hover: hover), không đè trạng thái chọn và ::after loại disabled', () => {
  const segHoverRules: { sel: string; inHoverMedia: boolean }[] = [];
  const segAfterRules: string[] = [];
  const chipHoverRules: { sel: string; inHoverMedia: boolean }[] = [];
  const btnHoverRules: { sel: string; inHoverMedia: boolean }[] = [];
  sheet.walkRules(rule => {
    const parentMedia = rule.parent?.type === 'atrule' && rule.parent.name === 'media' ? rule.parent.params.trim() : '';
    const inHoverMedia = parentMedia === '(hover: hover)';
    for (const sel of rule.selectors) {
      if (/\.ash-seg:hover\b/.test(sel)) segHoverRules.push({ sel, inHoverMedia });
      if (/\.ash-seg\b.*::after$/.test(sel)) segAfterRules.push(sel);
      if (/\.ash-chip:hover\b/.test(sel)) chipHoverRules.push({ sel, inHoverMedia });
      if (/\.ash-btn(?:\[data-variant="[^"]+"\])?:hover\b/.test(sel)) btnHoverRules.push({ sel, inHoverMedia });
    }
  });
  expect(segHoverRules.length).toBeGreaterThan(0);
  for (const { sel, inHoverMedia } of segHoverRules) {
    expect(inHoverMedia, `Hover ngoài @media (hover: hover): ${sel}`).toBe(true);
    expect(sel, `Hover .ash-seg thiếu loại trạng thái chọn: ${sel}`).toContain('[aria-pressed="true"]');
    expect(sel, `Hover .ash-seg thiếu loại aria-selected: ${sel}`).toContain('[aria-selected="true"]');
    expect(sel, `Hover .ash-seg thiếu loại .is-active: ${sel}`).toContain('.is-active');
    expect(sel, `Hover .ash-seg thiếu loại disabled: ${sel}`).toContain(':disabled');
    expect(sel, `Hover .ash-seg thiếu loại aria-disabled: ${sel}`).toContain('[aria-disabled="true"]');
  }
  expect(segAfterRules.length).toBeGreaterThan(0);
  for (const sel of segAfterRules) {
    expect(sel, `::after của .ash-seg phải loại :disabled: ${sel}`).toContain(':disabled');
    expect(sel, `::after của .ash-seg phải loại aria-disabled: ${sel}`).toContain('[aria-disabled="true"]');
  }
  expect(chipHoverRules.length).toBeGreaterThan(0);
  for (const { sel, inHoverMedia } of chipHoverRules) {
    expect(inHoverMedia, `Hover .ash-chip ngoài @media (hover: hover): ${sel}`).toBe(true);
    expect(sel).toContain('[aria-pressed="true"]');
    expect(sel).toContain('.is-active');
  }
  expect(btnHoverRules.length).toBeGreaterThanOrEqual(4);
  for (const { sel, inHoverMedia } of btnHoverRules) {
    expect(inHoverMedia, `Hover .ash-btn ngoài @media (hover: hover): ${sel}`).toBe(true);
  }
});

it('Minor-1 · .ash-seg không rò flex-shrink ngoài Cài đặt và container hẹp phủ cả nhóm Phím tắt một phím', () => {
  const leakedBareSeg: string[] = [];
  let narrow36CoversWrapSeg = false;
  let narrow17CoversWrapSeg = false;
  sheet.walkAtRules(at => {
    if (at.name === 'media' && at.params.trim() === '(width < 768px)') {
      at.walkRules(rule => {
        for (const sel of rule.selectors) {
          if (sel.trim() === '.ash-seg') leakedBareSeg.push(rule.selector);
        }
      });
    }
    if (at.name === 'container' && at.params.trim() === 'settings (width < 36rem)') {
      at.walkRules(rule => {
        if (rule.selectors.some(sel => sel.trim() === '.settings-wrap .ash-seg-group')) {
          rule.walkDecls('width', d => { if (d.value.trim() === '100%') narrow36CoversWrapSeg = true; });
        }
      });
    }
    if (at.name === 'container' && at.params.trim() === 'settings (width < 17rem)') {
      at.walkRules(rule => {
        if (rule.selectors.some(sel => sel.trim() === '.settings-wrap .ash-seg-group')) {
          rule.walkDecls('grid-template-columns', d => {
            if (d.value.trim() === 'minmax(0, 1fr)') narrow17CoversWrapSeg = true;
          });
        }
      });
    }
  });
  expect(leakedBareSeg).toEqual([]);
  expect(narrow36CoversWrapSeg).toBe(true);
  expect(narrow17CoversWrapSeg).toBe(true);
});

it('RM-16d1 · quy tắc kích thước tập trung ngoài @layer cho họ .ash-btn/.ash-seg/.ash-chip thắng .min-h-touch/.min-w-12 trên chuột thuần và tự nâng 48px trên cảm ứng', () => {
  const isUnlayered = (node: { parent?: { type?: string; name?: string; parent?: unknown } }): boolean => {
    let cur = node.parent as { type?: string; name?: string; parent?: unknown } | undefined;
    while (cur) {
      if (cur.type === 'atrule' && cur.name === 'layer') return false;
      cur = cur.parent as { type?: string; name?: string; parent?: unknown } | undefined;
    }
    return true;
  };
  const findUnlayeredDecl = (selectorMatch: (sel: string) => boolean, prop: string): string[] => {
    const values: string[] = [];
    sheet.walkRules(rule => {
      if (!isUnlayered(rule)) return;
      if (rule.parent?.type === 'atrule' && rule.parent.name === 'media') return;
      if (!rule.selectors.some(selectorMatch)) return;
      rule.walkDecls(prop, d => { values.push(d.value.trim()); });
    });
    return values;
  };

  // Biến gốc chuột thuần 36/32 px; trên <768px hoặc any-pointer:coarse tự nâng cả hai lên --control-touch (48px).
  expect(tokensCss).toContain('--control-min: 36px;');
  expect(tokensCss).toContain('--control-compact: 32px;');
  let coarseMin: string | null = null;
  let coarseCompact: string | null = null;
  sheet.walkAtRules('media', at => {
    if (!at.params.includes('width < 768px') || !at.params.includes('any-pointer: coarse')) return;
    at.walkDecls('--control-min', d => { coarseMin = d.value.trim(); });
    at.walkDecls('--control-compact', d => { coarseCompact = d.value.trim(); });
  });
  expect(coarseMin).toBe('var(--control-touch)');
  expect(coarseCompact).toBe('var(--control-touch)');

  // Khối tập trung ngoài @layer dùng :where() (đặc hiệu 0,0,0) trong buttons.css:
  // thắng @layer utilities (.min-h-touch/.min-w-12) trên chuột thuần và nhường sạch cho quy tắc ngữ cảnh ngoài @layer (vd. .oc-review button theo ngữ cảnh).
  const expectedWhereRules: [string, string, string][] = [
    [':where(.ash-btn, .ash-seg, .ash-chip)', 'min-height', 'var(--control-min)'],
    [':where(.ash-btn, .ash-seg, .ash-chip)', 'height', 'auto'],
    [':where(.ash-btn, .ash-seg, .ash-chip):where(.min-w-12, .min-w-touch)', 'min-width', 'var(--control-min)'],
    [':where(.ash-btn[data-size="sm"], .ash-chip[data-size="sm"])', 'min-height', 'var(--control-compact)'],
    [':where(.ash-btn[data-size="sm"], .ash-chip[data-size="sm"]):where(.min-w-12, .min-w-touch)', 'min-width', 'var(--control-compact)'],
    [':where(.ash-btn[data-size="lg"])', 'min-height', 'max(2.75rem, var(--control-min))'],
    [':where(.ash-btn[data-size="icon"])', 'min-width', 'var(--control-min)'],
    [':where(.ash-btn[data-size="icon"])', 'min-height', 'var(--control-min)'],
  ];
  for (const [sel, prop, val] of expectedWhereRules) {
    expect(findUnlayeredDecl(s => s.trim() === sel, prop), `Thiếu quy tắc :where() ${sel} { ${prop}: ${val} }`).toContain(val);
  }
  // Chặn quy tắc không :where() trên .ash-btn[data-size="icon"] ngoài @layer (tránh thắng .oc-review button (0,1,1) làm méo 36×48).
  expect(findUnlayeredDecl(s => s.trim() === '.ash-btn[data-size="icon"]', 'min-width')).toEqual([]);
  expect(findUnlayeredDecl(s => s.trim() === '.ash-btn[data-size="icon"]', 'min-height')).toEqual([]);

  // Điều khiển đồng hành ngoài .ash-btn (Thiết lập phiên .setup-toggle, bìa sách .book-cover-more-btn, ô nhập, icon sidebar & quick-pill Reader).
  expect(findUnlayeredDecl(s => s.includes('.setup-toggle'), 'min-height')).toContain('var(--control-min)');
  expect(findUnlayeredDecl(s => s.includes('.book-cover-more-btn'), 'min-width')).toContain('var(--control-min)');
  expect(findUnlayeredDecl(s => s.includes('.book-cover-more-btn'), 'min-height')).toContain('var(--control-min)');
  expect(findUnlayeredDecl(s => s.trim() === '.reader-toc .lib-book-card > button', 'min-height')).toContain('var(--control-min)');
  expect(findUnlayeredDecl(s => s.trim() === '.pdf-search-bar input', 'min-height')).toContain('var(--control-min)');
  expect(findUnlayeredDecl(s => s.trim() === '.reader-toc .lib-compact-btn', 'min-height')).toContain('var(--control-compact)');
  expect(findUnlayeredDecl(s => s.trim() === '.reader-toc .lib-compact-btn[data-size="icon"]', 'min-width')).toContain('var(--control-compact)');
  expect(findUnlayeredDecl(s => s.trim() === '.pdf-quick-pill .ash-btn[data-size="icon"]', 'min-height')).toContain('var(--control-compact)');
  expect(findUnlayeredDecl(s => s.trim() === '.pdf-quick-pill .ash-btn[data-size="icon"]', 'min-width')).toContain('var(--control-compact)');
});

it('RM-16d1 · chống tràn thẻ Tủ sách, bo góc .pdf-quick-pill nhiều hàng và không ngắt số .setup-session-score ở font_scale 2.0', () => {
  const declsOf = (selector: string): Map<string, string> => {
    const map = new Map<string, string>();
    sheet.walkRules(rule => {
      if (rule.parent?.type === 'atrule' && rule.parent.name === 'media') return;
      if (!rule.selectors.some(s => s.trim() === selector)) return;
      rule.walkDecls(d => { map.set(d.prop, d.value.trim()); });
    });
    return map;
  };

  // (3) Tủ sách: .book-cover-card / .book-cover-trigger / .book-museum-caption giữ đúng bề rộng cột; .shelf-progress-label không tách 21/%.
  const card = declsOf('.book-cover-card');
  expect(card.get('min-width')).toBe('0');
  expect(card.get('max-width')).toBe('100%');
  const trigger = declsOf('.book-cover-trigger');
  expect(trigger.get('min-width')).toBe('0');
  expect(trigger.get('max-width')).toBe('100%');
  const caption = declsOf('.book-museum-caption');
  expect(caption.get('width')).toBe('100%');
  expect(caption.get('max-width')).toBe('100%');
  expect(caption.get('min-width')).toBe('0');
  expect(caption.get('overflow')).toBe('hidden');
  const metaRow = declsOf('.book-card-meta');
  expect(metaRow.get('min-width')).toBe('0');
  expect(metaRow.get('flex-wrap')).toBe('wrap');
  const metaTruncate = declsOf('.book-card-meta > .truncate');
  expect(metaTruncate.get('min-width')).toBe('0');
  expect(metaTruncate.get('max-width')).toBe('100%');
  const progress = declsOf('.shelf-progress-label');
  expect(progress.get('flex-shrink')).toBe('0');
  expect(progress.get('white-space')).toBe('nowrap');

  // (4) .pdf-quick-pill dùng bo góc có trần (--radius-16), không dùng --radius-pill làm lòi góc nút khi xuống 2 hàng.
  const pill = declsOf('.pdf-quick-pill');
  expect(pill.get('border-radius')).toBe('var(--radius-16)');

  // (5) Thiết lập phiên: .setup-session-score không ngắt giữa số (10|0, 2|0) khi chữ 200%.
  const score = declsOf('.setup-session-score');
  expect(score.get('flex-shrink')).toBe('0');
  expect(score.get('white-space')).toBe('nowrap');
  expect(score.get('overflow-wrap')).toBe('normal');
});

it('RM-16d1 · bảo toàn màu đỏ Xóa sách trên ghost và chặn faux-bold JetBrains Mono', () => {
  // 1) Major-2: .shelf-menu-danger và .shelf-text-primary trong .book-card-popover thắng .ash-btn[data-variant="ghost"] (0,2,0) và loại disabled.
  let hasDangerRule = false;
  let hasPrimaryMenuRule = false;
  let monoWeight500 = false;
  const jetBrainsWeights = new Set<number>();

  sheet.walkAtRules('font-face', at => {
    let family = '';
    let weight = 0;
    at.walkDecls('font-family', d => { family = d.value.replace(/['"]/g, '').trim(); });
    at.walkDecls('font-weight', d => { weight = Number(d.value.trim()); });
    if (family === 'JetBrains Mono' && Number.isFinite(weight)) jetBrainsWeights.add(weight);
  });

  sheet.walkRules(rule => {
    for (const sel of rule.selectors) {
      const s = sel.trim();
      if (s.includes('.ash-btn.shelf-menu-danger') && !s.includes(':hover') && s.includes(':not(:disabled, [aria-disabled="true"])')) {
        rule.walkDecls('color', d => { if (d.value.trim() === 'var(--danger)') hasDangerRule = true; });
      }
      if (s.includes('.book-card-popover') && s.includes('.ash-btn.shelf-text-primary') && !s.includes(':hover') && s.includes(':not(:disabled, [aria-disabled="true"])')) {
        rule.walkDecls('color', d => { if (d.value.trim() === 'var(--text-primary)') hasPrimaryMenuRule = true; });
      }
      if (s.includes('.font-mono') && s.includes('.ash-btn') && s.includes('[aria-pressed="true"]')) {
        rule.walkDecls('font-weight', d => { if (d.value.trim() === '500') monoWeight500 = true; });
      }
    }
  });

  expect(hasDangerRule).toBe(true);
  expect(hasPrimaryMenuRule).toBe(true);
  expect([...jetBrainsWeights].sort((a, b) => a - b)).toEqual([400, 500]);
  expect(monoWeight500).toBe(true);
});

it('RM-16d5 · .keycap và .cmd-row .keycap không khóa height hay line-height px cố định để không tràn dọc ở font_scale 2.0', () => {
  const fixedHeights: string[] = [];
  const fixedLineHeights: string[] = [];
  let keycapMinHeight: string | null = null;
  let keycapLineHeight: number | null = null;
  let cmdRowKeycapWraps = false;
  let cmdRowKeycapBreaksWord = false;

  sheet.walkRules(rule => {
    const targetsKeycap = rule.selectors.some(sel => /\.keycap\b/.test(sel));
    if (!targetsKeycap) return;
    rule.walkDecls('height', d => {
      if (d.value.trim() !== 'auto') fixedHeights.push(`${rule.selector}: ${d.value.trim()}`);
    });
    rule.walkDecls('line-height', d => {
      const val = d.value.trim();
      if (/^\d+(?:\.\d+)?$/.test(val)) {
        if (rule.selectors.some(sel => sel.trim() === '.keycap')) keycapLineHeight = Number(val);
      } else {
        fixedLineHeights.push(`${rule.selector}: ${val}`);
      }
    });
    if (rule.selectors.some(sel => sel.trim() === '.keycap')) {
      rule.walkDecls('min-height', d => { keycapMinHeight = d.value.trim(); });
    }
    if (rule.selectors.some(sel => sel.trim() === '.cmd-row .keycap')) {
      rule.walkDecls('white-space', d => { if (d.value.trim() === 'normal') cmdRowKeycapWraps = true; });
      rule.walkDecls('overflow-wrap', d => { if (d.value.trim() === 'break-word') cmdRowKeycapBreaksWord = true; });
    }
  });

  expect(fixedHeights).toEqual([]);
  expect(fixedLineHeights).toEqual([]);
  expect(keycapMinHeight).toBe('20px');
  expect(keycapLineHeight).toBeGreaterThanOrEqual(1.25);
  expect(cmdRowKeycapWraps).toBe(true);
  expect(cmdRowKeycapBreaksWord).toBe(true);
});

it('RM-17a/17d · biên dịch đủ 9 vai trò --type-* qua @theme inline, giữ .num Inter tabular-nums và chuẩn hóa CSS Cài đặt', async () => {
  const expectedRoles = [
    ['caption', '0.75rem', '1rem'],
    ['label', '0.8125rem', '1.125rem'],
    ['body', '0.9375rem', '1.5rem'],
    ['reading', '1rem', '1.625rem'],
    ['title', '1.0625rem', '1.5rem'],
    ['subhead', '1.25rem', '1.75rem'],
    ['headline', '1.375rem', '1.75rem'],
    ['display', '1.75rem', '2.125rem'],
    ['hero', 'clamp(2.25rem, 4.6875vw - 0.75rem, 3rem)', '1.14'],
  ] as const;

  // 1) Kiểm khai báo :root và biên dịch Tailwind v4 @theme inline + @source inline cho cả 9 vai trò.
  for (const [role, size, lh] of expectedRoles) {
    expect(tokensCss).toContain(`--type-${role}: ${size};`);
    expect(tokensCss).toContain(`--type-${role}-lh: ${lh};`);
  }
  const inline = cssSection(tokensCss, '@theme inline', ':where(:root)');
  const compiler = await compile(inline + '\n@tailwind utilities;');
  const utilities = parse(compiler.build([]));
  for (const [role] of expectedRoles) {
    let fontSize: string | null = null;
    let lineHeight: string | null = null;
    utilities.walkRules(rule => {
      if (rule.selector.trim() !== `.text-${role}`) return;
      rule.walkDecls('font-size', d => { fontSize = d.value.trim(); });
      rule.walkDecls('line-height', d => { lineHeight = d.value.trim(); });
    });
    expect(fontSize, `Thiếu .text-${role} font-size`).toBe(`var(--type-${role})`);
    expect(lineHeight, `Thiếu .text-${role} line-height`).toContain(`var(--type-${role}-lh)`);
  }

  // 2) Kiểm lớp tiện ích .num = Inter + tabular-nums và placeholder input mono dùng Inter.
  let numFont: string | null = null;
  let numTabular: string | null = null;
  let placeholderSans = false;
  let settingsMonoCount = 0;
  let sectionTitleSize: string | null = null;
  let rowLabelSize: string | null = null;
  let kindTagSize: string | null = null;
  sheet.walkRules(rule => {
    for (const sel of rule.selectors.map(s => s.trim())) {
      if (sel === '.num') {
        rule.walkDecls('font-family', d => { numFont = d.value.trim(); });
        rule.walkDecls('font-variant-numeric', d => { numTabular = d.value.trim(); });
      }
      if (sel === '.settings-input.font-mono::placeholder') {
        rule.walkDecls('font-family', d => { if (d.value.trim() === 'var(--font-sans)') placeholderSans = true; });
      }
      if (sel.startsWith('.settings-')) {
        rule.walkDecls('font-family', d => {
          if (d.value.includes('--font-mono')) settingsMonoCount++;
        });
      }
      if (sel === '.settings-section-title') {
        rule.walkDecls('font-size', d => { sectionTitleSize = d.value.trim(); });
      }
      if (sel === '.settings-row-label') {
        rule.walkDecls('font-size', d => { rowLabelSize = d.value.trim(); });
      }
      if (sel === '.settings-kind-tag') {
        rule.walkDecls('font-size', d => { kindTagSize = d.value.trim(); });
      }
    }
  });
  expect(numFont).toBe('var(--font-sans)');
  expect(numTabular).toBe('tabular-nums');
  expect(placeholderSans).toBe(true);
  expect(settingsMonoCount).toBe(0);
  expect(sectionTitleSize).toBe('var(--type-title)');
  expect(rowLabelSize).toBe('var(--type-body)');
  expect(kindTagSize).toBe('var(--type-caption)');
});

it('RM-17d · giữ --today-heading-lg 48px, đồng bộ heatmap/forecast fs200, không gãy từ FSRS/EvidenceSheet và line-height đọc Cloze ~1.6', () => {
  // 1) Hôm nay hero >= 1024px khôi phục --today-heading-lg trỏ --type-hero (48px tại >= 1280px).
  const dashHero = parse(dashboardHeroCss);
  let heroToken: string | null = null;
  let heroSize: string | null = null;
  dashHero.walkAtRules('media', at => {
    if (!at.params.includes('width >= 1024px')) return;
    at.walkRules(rule => {
      if (rule.selector.trim() !== '.today-heading') return;
      rule.walkDecls('--today-heading-lg', d => { heroToken = d.value.trim(); });
      rule.walkDecls('font-size', d => { heroSize = d.value.trim(); });
    });
  });
  expect(heroToken).toBe('var(--type-hero)');
  expect(heroSize).toBe('var(--today-heading-lg)');

  // 2) .heat-weekdays và .heat-grid svg đồng bộ chiều cao theo grid/rem ở fs200 (không khóa 126px/18px cứng).
  let heatDisplay: string | null = null;
  let weekdayRows: string | null = null;
  let weekdayLh: string | null = null;
  let svgHeight: string | null = null;
  let svgMinHeight: string | null = null;
  sheet.walkRules(rule => {
    const sel = rule.selector.trim();
    if (sel === '.heat-grid') rule.walkDecls('display', d => { heatDisplay = d.value.trim(); });
    if (sel === '.heat-weekdays') {
      rule.walkDecls('grid-template-rows', d => { weekdayRows = d.value.trim(); });
      rule.walkDecls('line-height', d => { weekdayLh = d.value.trim(); });
    }
    if (sel === '.heat-grid svg') {
      rule.walkDecls('height', d => { svgHeight = d.value.trim(); });
      rule.walkDecls('min-height', d => { svgMinHeight = d.value.trim(); });
    }
  });
  expect(heatDisplay).toBe('grid');
  expect(weekdayRows).toContain('repeat(7, minmax(1.125rem, 1fr))');
  expect(weekdayLh).toBe('var(--type-caption-lh)');
  expect(svgHeight).toBe('100%');
  expect(svgMinHeight).toBe('7.875rem');

  // 3) Nhãn 'Hôm nay' trong forecast không gãy giữa từ Hô|m ở khung hẹp < 36rem.
  expect(todayAnalyticsCss).toMatch(/\.today-plan-col\s+\.forecast-day\s*\{[^}]*overflow-wrap:\s*break-word;\s*word-break:\s*normal;/s);
  expect(todayResponsiveCss).toMatch(/@container\s*\(width\s*<\s*36rem\)[\s\S]*\.today-plan-col\s+\.forecast-strip\s*\{[^}]*grid-template-columns:\s*minmax\(min-content,\s*1\.5fr\)\s+repeat\(6,\s*minmax\(0,\s*1fr\)\)/);

  // 4) Nút FSRS và tiêu đề MobileEvidenceSheet dùng break-word (không overflow-wrap: anywhere).
  expect(tokensCss).toMatch(/\.fsrs-row--dock\s+\.rate-btn\s+span\s*\{[^}]*overflow-wrap:\s*break-word;\s*word-break:\s*normal;/);
  expect(tokensCss).not.toMatch(/\.fsrs-row--dock\s+\.rate-btn\s+span\s*\{[^}]*overflow-wrap:\s*anywhere/);
  expect(tokensCss).toMatch(/\.evidence-title\s+h2\s*\{[^}]*overflow-wrap:\s*break-word;\s*word-break:\s*normal;/);
  expect(tokensCss).toMatch(/\.evidence-sheet-title-wrap\s*\{[^}]*min-width:\s*min\(100%,\s*13rem\)/);

  // 5) Minor: clozeReview.css giữ line-height đọc ~1.6 trên thân thẻ ôn tập.
  const clozeCss = parse(clozeReviewCss);
  let clozeSessionLh: string | null = null;
  clozeCss.walkRules(rule => {
    if (rule.selector.trim() === '.cloze-session .cloze-content > :first-child') {
      rule.walkDecls('line-height', d => { clozeSessionLh = d.value.trim(); });
    }
  });
  expect(Number.parseFloat(clozeSessionLh ?? '0')).toBeGreaterThanOrEqual(1.55);
});

it('RM-19 · gom <= 5 thời lượng, <= 3 easing, phản hồi :active khác :hover, 0 layout transition và phủ reduced motion', () => {
  // 1) Token thời lượng (5) & đường cong (2 <= 3), bỏ sạch các biến cũ.
  const durations = new Map<string, number>();
  const easings = new Map<string, string>();
  sheet.walkDecls(/^--motion-/, d => { durations.set(d.prop, Number.parseFloat(d.value)); });
  sheet.walkDecls(/^--ease-/, d => { easings.set(d.prop, d.value.trim()); });
  expect(new Set(durations.values()).size).toBeLessThanOrEqual(5);
  expect(easings.size).toBeLessThanOrEqual(3);
  expect(durations.get('--motion-ui')).toBeLessThanOrEqual(160);
  expect(durations.get('--motion-sheet')).toBeGreaterThanOrEqual(220);
  expect(durations.get('--motion-sheet')).toBeLessThanOrEqual(280);
  expect(durations.get('--motion-exit')).toBeLessThanOrEqual(210);
  for (const legacy of ['--motion-press', '--motion-hover', '--motion-control', '--motion-fade', '--motion-bar', '--motion-slide', '--motion-scrim']) {
    expect(durations.has(legacy), `Biến cũ chưa dọn: ${legacy}`).toBe(false);
  }

  // 2) Không còn selector chuyển động chết và 0 height/top/margin* trong transition.
  expect(tokensCss).not.toContain('.sb-active-indicator');
  expect(tokensCss).not.toContain('.sheet-backdrop');
  const layoutProps: string[] = [];
  let floatingPillHasTransition = false;
  let activeUsesScale = false;
  sheet.walkRules(rule => {
    if (rule.selectors.some(s => s.trim() === '.floating-pill')) {
      rule.walkDecls(/^transition/, () => { floatingPillHasTransition = true; });
    }
    if (rule.selectors.some(s => s.includes(':active'))) {
      rule.walkDecls('transform', d => {
        if (/\bscale\s*\(/i.test(d.value)) activeUsesScale = true;
      });
    }
    rule.walkDecls(/^transition(?:-property)?$/, d => {
      if (/\b(?:(?:min-|max-)?height|top|margin(?:-[a-z-]+)?)\b/i.test(d.value)) {
        layoutProps.push(`${rule.selector}: ${d.prop}: ${d.value}`);
      }
    });
  });
  expect(floatingPillHasTransition).toBe(false);
  expect(activeUsesScale).toBe(false);
  expect(layoutProps).toEqual([]);

  // 3) Màu :active tách biệt hẳn màu :hover ở cả 3 theme.
  const collectVars = (matcher: (sel: string) => boolean) => {
    const map = new Map<string, string>();
    sheet.walkRules(rule => {
      if (rule.parent?.type === 'atrule' && rule.parent.name === 'media') return;
      if (!rule.selectors.some(matcher)) return;
      rule.walkDecls(/^--/, d => { map.set(d.prop, d.value.trim()); });
    });
    return map;
  };
  const baseVars = collectVars(s => s.includes(':where(:root)') && !s.includes('color-scheme'));
  const darkVars = new Map([...baseVars, ...collectVars(s => s.includes('[data-theme="dark"]') && !s.includes('uniform'))]);
  const lightVars = new Map([...baseVars, ...collectVars(s => s.includes('[data-theme="light"]'))]);
  const resolveVar = (vars: Map<string, string>, raw: string, depth = 0): string => {
    if (depth > 8) throw new Error(`Vòng alias: ${raw}`);
    const m = /^var\((--[\w-]+)\)$/.exec(raw.trim());
    if (!m) return raw.trim();
    return resolveVar(vars, vars.get(m[1])!, depth + 1);
  };
  for (const vars of [lightVars, darkVars]) {
    expect(resolveVar(vars, 'var(--accent-active)')).not.toBe(resolveVar(vars, 'var(--accent-hover)'));
    expect(resolveVar(vars, 'var(--accent-soft-active)')).not.toBe(resolveVar(vars, 'var(--accent-soft)'));
    expect(resolveVar(vars, 'var(--surface-active)')).not.toBe(resolveVar(vars, 'var(--bg-raised)'));
    expect(resolveVar(vars, 'var(--danger-active)')).not.toBe(resolveVar(vars, 'var(--danger-hover)'));
  }

  // 4) Phủ prefers-reduced-motion: reduce cho dialog, sheet, chrome di động và pill.
  const disabled = new Set<string>();
  sheet.walkAtRules('media', rule => {
    if (rule.params !== '(prefers-reduced-motion: reduce)') return;
    rule.walkDecls(/^(transition|animation)$/, d => {
      if (d.value !== 'none' || d.parent?.type !== 'rule') return;
      for (const selector of d.parent.selectors) disabled.add(selector.trim() + '/' + d.prop);
    });
  });
  for (const sel of [
    '.ash-btn:active:not(:disabled, [aria-disabled="true"])/transition',
    '.ash-seg:active:not(:disabled, [aria-disabled="true"])/transition',
    '.ash-chip:active:not(:disabled, [aria-disabled="true"])/transition',
    '.mobile-topbar/transition',
    '.pill-tab/transition',
    '.bottom-sheet/transition',
    'dialog.evidence-sheet/transition',
    'dialog.evidence-sheet::backdrop/transition',
    '.toc-sheet/transition',
    'dialog.toc-sheet::backdrop/transition',
    '.pdf-col-snap-bar/transition',
    '.pdf-scrubber-nav-back/transition',
    '.pdf-quick-swatch/transition',
    '.pdf-hl-pin-bar/transition',
    '.cmd-row/transition',
    'dialog:not(.is-docked, .bottom-sheet, .toc-sheet)/transition',
  ]) {
    expect(disabled.has(sel), `Thiếu reduced-motion cho ${sel}`).toBe(true);
  }

  // 5) Nút secondary trên Hôm nay và mục Xóa sách trên Tủ sách có :active tách khỏi :hover ngoài @layer.
  expect(dashboardHeroCss).toMatch(/\.today-page\s+\.ash-btn\[data-variant="secondary"\]:active:not\(:disabled,\s*\[aria-disabled="true"\]\)\s*\{[^}]*background:\s*var\(--surface-active\)/s);
  expect(tokensCss).toMatch(/\.book-card-popover\s+\.ash-btn\.shelf-menu-danger:active:not\(:disabled,\s*\[aria-disabled="true"\]\)\s*\{[^}]*background:\s*var\(--surface-active\)/s);
});

it('RM-28 · định nghĩa đủ 3 token icon --icon-{sm,md,lg}, ẩn marker <summary>, giảm chuyển động chevron và bỏ Warm Archival Ivory', () => {
  expect(tokensCss).toContain('--icon-sm: 12px;');
  expect(tokensCss).toContain('--icon-md: 16px;');
  expect(tokensCss).toContain('--icon-lg: 20px;');

  const disabled = new Set<string>();
  sheet.walkAtRules('media', rule => {
    if (rule.params !== '(prefers-reduced-motion: reduce)') return;
    rule.walkDecls('transition', d => {
      if (d.value !== 'none' || d.parent?.type !== 'rule') return;
      for (const selector of d.parent.selectors) disabled.add(selector.trim());
    });
  });
  expect(disabled.has('.ash-summary-chevron')).toBe(true);
  expect(tokensCss).toMatch(/summary::marker,\s*summary::-webkit-details-marker\s*\{[^}]*display:\s*none;/);
  expect(examResultsCss).toContain('.exam-legend svg { width: var(--icon-md); height: var(--icon-md); }');
  expect(examResultsCss).not.toContain('stroke-width');
  for (const option of PDF_READING_TONE_OPTIONS) {
    expect(option.label).not.toContain('Warm Archival Ivory');
    expect(option.hint).not.toContain('Warm Archival Ivory');
  }
});

it('RM-28 AVD · chống vỡ cột Ghi chú cá nhân fs200, chống dính chevron Xem lại/Lịch sử trên máy và chống tách ngoặc tỷ lệ Kết quả Thi thử', () => {
  const declsOf = (cssText: string, selector: string, containerQuery?: string): Map<string, string> => {
    const map = new Map<string, string>();
    parse(cssText).walkRules(rule => {
      const parentAt = rule.parent?.type === 'atrule' ? rule.parent : null;
      if (containerQuery) {
        if (!parentAt || parentAt.name !== 'container' || parentAt.params.trim() !== containerQuery) return;
      } else if (parentAt && (parentAt.name === 'media' || parentAt.name === 'container')) {
        return;
      }
      if (!rule.selectors.some(s => s.trim() === selector)) return;
      rule.walkDecls(d => { map.set(d.prop, d.value.trim()); });
    });
    return map;
  };

  // 1) Ghi chú cá nhân: cho phép xuống hàng ở phone fs200, không để .rs-note-meta ép cột tiêu đề thành 1 ký tự
  const noteSummary = declsOf(resourcesCss, '.rs-note-details > summary');
  expect(noteSummary.get('display')).toBe('flex');
  expect(noteSummary.get('flex-wrap')).toBe('wrap');
  const noteTitle = declsOf(resourcesCss, '.rs-note-details > summary > :first-child');
  expect(noteTitle.get('min-width')).toBe('0');
  expect(noteTitle.get('word-break')).toBe('normal');
  const noteMeta = declsOf(resourcesCss, '.rs-note-meta');
  expect(noteMeta.get('flex-shrink')).toBe('1');
  expect(noteMeta.get('min-width')).toBe('0');
  expect(noteMeta.get('max-width')).toBe('100%');
  expect(noteMeta.get('margin-inline-start')).toBe('auto');

  // 2) Studio 'Xem lại' & OSCE 'Lịch sử trên máy' & Thiết lập bài học: summary phải là block-level flex (không inline-flex) để nội dung/nút luôn nằm dưới chevron
  const studioSummary = declsOf(studioCss, '.studio-list summary');
  expect(studioSummary.get('display')).toBe('flex');
  const osceSummary = declsOf(resourcesCss, '.rs-root details:not(.rs-note-details) > summary');
  expect(osceSummary.get('display')).toBe('flex');
  expect(osceSummary.get('justify-content')).toBe('flex-start');
  const setupSummary = declsOf(dashboardComponentsCss, '.setup-lessons summary');
  expect(setupSummary.get('display')).toBe('flex');

  // 3) Kết quả Thi thử: giữ nguyên ngoặc tỷ lệ '(11,1%)' trên một dòng, bỏ hẳn bảng <table> 3 cột và dùng Bento 12 cột ở >= 50rem (#523)
  const scorePct = declsOf(examResultsCss, '.exam-score-pct');
  expect(scorePct.get('display')).toBe('inline-block');
  expect(scorePct.get('white-space')).toBe('nowrap');
  expect(scorePct.get('overflow-wrap')).toBe('normal');
  expect(examResultsCss).not.toContain('thead');
  expect(examResultsCss).not.toContain('table-layout');
  expect(declsOf(examResultsCss, '.exam-bento-hero', '(width >= 50rem)').get('grid-column')).toBe('span 7');
  expect(declsOf(examResultsCss, '.exam-bento-topics', '(width >= 50rem)').get('grid-column')).toBe('span 7');
  expect(declsOf(examResultsCss, '.exam-topic-name').get('overflow-wrap')).toBe('break-word');
  // #524 review fixes: badge tương phản trên cả Dark Hybrid & viền thanh 0% yếu nhất
  expect(declsOf(examResultsCss, '.exam-weakest-badge').get('color')).toBe('var(--btn-primary-fg)');
  expect(declsOf(examResultsCss, '.exam-topic-card.is-weakest .exam-rate-svg').get('border')).toBe('1px solid var(--warn)');
  expect(declsOf(examResultsCss, '.exam-score-ring-label').get('position')).toBe('absolute');
});

it('RM-35 · .ash-btn[data-state="busy"], .ash-progressbar và skeleton Tài liệu giữ 0 motion khi reduced-motion và không dùng màu cứng', () => {
  const busyCss = readSourceCss('src/styles/components/busy-status.css');
  expect(tokensCss).toContain('.ash-btn[data-state="busy"]');
  expect(tokensCss).toContain('.ash-progressbar');
  expect(busyCss).toContain('cursor: progress;');
  expect(resourcesCss).toContain('.rs-skeleton-list');
  expect(resourcesCss).toContain('.rs-skeleton-entry');
  expect(resourcesCss).not.toMatch(/\.rs-skeleton-[^{]*\{[^}]*animation\s*:/s);

  const disabled = new Set<string>();
  sheet.walkAtRules('media', rule => {
    if (rule.params !== '(prefers-reduced-motion: reduce)') return;
    rule.walkDecls(/^(transition|animation)$/, d => {
      if (d.value !== 'none' || d.parent?.type !== 'rule') return;
      for (const selector of d.parent.selectors) disabled.add(selector.trim() + '/' + d.prop);
    });
  });
  for (const sel of [
    '.ash-btn[data-state="busy"]/animation',
    '.ash-btn[data-state="busy"]/transition',
    '.ash-btn[data-state="busy"]::after/animation',
    '.ash-progressbar-fill/animation',
    '.ash-progressbar-fill/transition',
  ]) {
    expect(disabled.has(sel), `Thiếu reduced-motion cho ${sel}`).toBe(true);
  }
});

it('#241 · giữ cố định ô tìm Bảng lệnh, co hộp Tạo thẻ khi :root[data-ime-open] và đưa ghim highlight Khử lề vào trong trang', () => {
  const declsOf = (cssText: string, selector: string, parentAt?: { name: string; params: string }): Map<string, string> => {
    const map = new Map<string, string>();
    parse(cssText).walkRules(rule => {
      const at = rule.parent?.type === 'atrule' ? rule.parent : null;
      if (parentAt) {
        if (!at || at.name !== parentAt.name || at.params.trim() !== parentAt.params) return;
      } else if (at && (at.name === 'media' || at.name === 'container')) {
        return;
      }
      if (!rule.selectors.some(s => s.trim() === selector)) return;
      rule.walkDecls(d => { map.set(d.prop, d.value.trim()); });
    });
    return map;
  };

  // A: :root[data-ime-open] co cả Bảng lệnh và Tạo thẻ không phụ thuộc @media (width < 768px)/(max-height: 520px).
  const imeCmd = declsOf(tokensCss, ':root[data-ime-open] dialog.cmd-dialog');
  expect(imeCmd.get('position')).toBe('fixed');
  expect(imeCmd.get('overflow')).toBe('clip');
  expect(imeCmd.get('--dialog-limit')).toContain('--visible-height');
  expect(imeCmd.get('max-height')).toBe('var(--dialog-limit)');
  const imeEditor = declsOf(tokensCss, ':root[data-ime-open] dialog.flashcard-editor');
  expect(imeEditor.get('height')).toBe('var(--dialog-limit)');
  const imePalette = declsOf(tokensCss, ':root[data-ime-open] dialog.cmd-dialog[data-palette]');
  expect(imePalette.get('inset')).toContain('--visible-top');
  expect(imePalette.get('max-height')).toBe('var(--dialog-limit)');
  const imePaletteList = declsOf(tokensCss, ':root[data-ime-open] dialog.cmd-dialog[data-palette] .cmd-list');
  expect(imePaletteList.get('flex')).toBe('1 1 auto');
  expect(imePaletteList.get('min-height')).toBe('0');
  const imeCbBody = declsOf(tokensCss, ':root[data-ime-open] dialog.cmd-dialog[data-palette]:not(.cb-expanded) > .cb-body');
  expect(imeCbBody.get('flex-shrink')).toBe('1');
  const paletteBase = declsOf(tokensCss, 'dialog.cmd-dialog[data-palette]');
  expect(paletteBase.get('overflow')).toBe('clip');

  // C: Reader Khử lề đưa dải ghim highlight vào trong vùng trang đang hiển thị.
  const trimPinRail = declsOf(tokensCss, '.pdf-reader[data-fit-mode="trim"] .pdf-page-surface > :has(> [data-highlight-pin])');
  expect(trimPinRail.get('right')).toBe('8%');
});

it('#253 · #243 · giữ nguyên 100% và áp dụng quy tắc data-text-zoom="large" + màn ngang thấp dùng chuẩn token/mốc có sẵn', () => {
  const declsOf = (cssText: string, selector: string, parentAt?: { name: string; params: string }): Map<string, string> => {
    const map = new Map<string, string>();
    parse(cssText).walkRules(rule => {
      const at = rule.parent?.type === 'atrule' ? rule.parent : null;
      if (parentAt) {
        if (!at || at.name !== parentAt.name || at.params.trim() !== parentAt.params) return;
      } else if (at && (at.name === 'media' || at.name === 'container')) {
        return;
      }
      if (!rule.selectors.some(s => s.trim() === selector)) return;
      rule.walkDecls(d => { map.set(d.prop, d.value.trim()); });
    });
    return map;
  };

  // #243 · #521 Tổng quan Bento: ở @container (width < 50rem) giữ lưới học phần 2 cột ở 100%, chỉ hạ xuống 1 cột khi :root[data-text-zoom="large"] hoặc < 36rem (không bọc overflow-x: auto và không còn .today-table).
  expect(declsOf(todayResponsiveCss, '.today-mod-grid', { name: 'container', params: '(width < 50rem)' }).get('grid-template-columns')).toBe('repeat(2, minmax(0, 1fr))');
  expect(declsOf(todayResponsiveCss, ':root[data-text-zoom="large"] .today-mod-grid', { name: 'container', params: '(width < 50rem)' }).get('grid-template-columns')).toBe('minmax(0, 1fr)');
  expect(declsOf(todayResponsiveCss, ':root[data-text-zoom="large"] .today-bento-forecast', { name: 'container', params: '(width < 50rem)' }).get('grid-column')).toBe('span 12');
  expect(declsOf(todayResponsiveCss, '.today-mod-grid', { name: 'container', params: '(width < 36rem)' }).get('grid-template-columns')).toBe('minmax(0, 1fr)');
  expect(todayResponsiveCss).not.toContain('overflow-x: auto');
  expect(todayResponsiveCss).not.toContain('.today-table');

  // #243 Huy hiệu thanh dưới: không thêm margin-inline-start ở 100%, chỉ xếp cột và ẩn nhãn tràn trên :root[data-text-zoom="large"] trong pillnav < 36rem.
  expect(declsOf(tokensCss, '.pill-tab-badge').has('margin-inline-start')).toBe(false);
  expect(declsOf(tokensCss, ':root[data-text-zoom="large"] .pill-tab-icon', { name: 'container', params: 'pillnav (width < 36rem)' }).get('flex-direction')).toBe('column-reverse');
  expect(declsOf(tokensCss, ':root[data-text-zoom="large"] .pill-tab-label', { name: 'container', params: 'pillnav (width < 36rem)' }).get('display')).toBe('none');

  // RM-23: hộp Hiển thị có max-height + overflow-y: auto; Reader ẩn HUD rút padding; Gia sư ngang thấp co padding và giữ min-height theo --control-min.
  const displayPop = declsOf(tokensCss, '.top-nav-display-popover');
  expect(displayPop.get('max-height')).toContain('--visible-height');
  expect(displayPop.get('overflow-y')).toBe('auto');

  const readerHiddenPad = declsOf(tokensCss, '.pdf-reader[data-immersive="true"][data-hud-hidden="true"] .ash-paper-surface');
  expect(readerHiddenPad.get('padding')).toBe('var(--space-6) var(--space-8) var(--space-20)');
  expect(declsOf(tokensCss, '.reader-hud-restore:not(:focus, :focus-visible)').get('clip-path')).toBe('inset(50%)');

  const landscapeOpts = declsOf(tokensCss, '.study-desk .option-btn', { name: 'media', params: '(max-height: 520px) and (orientation: landscape)' });
  expect(landscapeOpts.get('min-height')).toBe('var(--control-min)');
  expect(landscapeOpts.get('padding')).toBe('var(--space-8) var(--space-12)');

  // RM-24: dock FSRS ở chữ lớn khóa <= 25dvh, 4 cột màn rộng và 2×2 ở < 50rem; #523: Bàn học gập 1 cột ở < 50rem cho Astra dọc (668px).
  expect(declsOf(tokensCss, '.study-desk', { name: 'container', params: 'study-stage (width < 50rem)' }).get('flex-direction')).toBe('column');
  expect(declsOf(tokensCss, '.desk-content').get('overflow-wrap')).toBe('break-word');
  const largeDock = declsOf(tokensCss, ':root[data-text-zoom="large"] .workbench-action-bar.study-dock');
  expect(largeDock.get('max-height')).toContain('25dvh');
  expect(largeDock.get('overflow-y')).toBe('auto');
  expect(declsOf(tokensCss, ':root[data-text-zoom="large"] .study-dock .fsrs-row--dock').get('grid-template-columns')).toBe('repeat(4, minmax(0, 1fr))');
  expect(declsOf(tokensCss, ':root[data-text-zoom="large"] .study-dock .fsrs-row--dock', { name: 'container', params: 'study-stage (width < 50rem)' }).get('grid-template-columns')).toBe('repeat(2, minmax(0, 1fr))');
});

it('RM-30 · token highlight 5 màu và tông đọc: ΔE2000 tại mọi ô chọn thật, Màu gốc, vạch lề, forced-colors, prefers-contrast và 0 màu cứng', () => {
  const parseColor = (raw: string): [number, number, number, number] => {
    const s = raw.trim();
    const hex = /^#([\da-f]{6})$/i.exec(s);
    if (hex) {
      const n = Number.parseInt(hex[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
    }
    const rgba = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i.exec(s);
    if (!rgba) throw new Error(`Không phân tích được màu: ${raw}`);
    return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), rgba[4] === undefined ? 1 : Number(rgba[4])];
  };
  const compositeOver = (fgRaw: string, bgRaw: string): [number, number, number] => {
    const [fr, fg, fb, fa] = parseColor(fgRaw);
    const [br, bg, bb] = parseColor(bgRaw);
    return [fr * fa + br * (1 - fa), fg * fa + bg * (1 - fa), fb * fa + bb * (1 - fa)];
  };
  const srgbToLab = ([r, g, b]: [number, number, number]): [number, number, number] => {
    const lin = [r, g, b].map(v => {
      const c = v / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    const x = (lin[0] * 0.4124564 + lin[1] * 0.3575761 + lin[2] * 0.1804375) / 0.95047;
    const y = (lin[0] * 0.2126729 + lin[1] * 0.7151522 + lin[2] * 0.0721750) / 1.00000;
    const z = (lin[0] * 0.0193339 + lin[1] * 0.1191920 + lin[2] * 0.9503041) / 1.08883;
    const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (841 / 108) * t + 4 / 29);
    const fx = f(x), fy = f(y), fz = f(z);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
  };
  const deltaE2000Lab = ([L1, a1, b1]: [number, number, number], [L2, a2, b2]: [number, number, number]) => {
    const rad = (d: number) => (d * Math.PI) / 180;
    const deg = (r: number) => (r * 180) / Math.PI;
    const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2);
    const Cbar = (C1 + C2) / 2;
    const G = 0.5 * (1 - Math.sqrt(Cbar ** 7 / (Cbar ** 7 + 25 ** 7)));
    const a1p = (1 + G) * a1, a2p = (1 + G) * a2;
    const C1p = Math.hypot(a1p, b1), C2p = Math.hypot(a2p, b2);
    const h1p = C1p === 0 ? 0 : (deg(Math.atan2(b1, a1p)) + 360) % 360;
    const h2p = C2p === 0 ? 0 : (deg(Math.atan2(b2, a2p)) + 360) % 360;
    const dLp = L2 - L1, dCp = C2p - C1p;
    let dhp = 0;
    if (C1p * C2p !== 0) {
      const d = h2p - h1p;
      dhp = Math.abs(d) <= 180 ? d : d > 180 ? d - 360 : d + 360;
    }
    const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(rad(dhp / 2));
    const Lbarp = (L1 + L2) / 2, Cbarp = (C1p + C2p) / 2;
    let hbarp = h1p + h2p;
    if (C1p * C2p !== 0) {
      hbarp = Math.abs(h1p - h2p) <= 180
        ? (h1p + h2p) / 2
        : h1p + h2p < 360 ? (h1p + h2p + 360) / 2 : (h1p + h2p - 360) / 2;
    }
    const T = 1 - 0.17 * Math.cos(rad(hbarp - 30)) + 0.24 * Math.cos(rad(2 * hbarp))
      + 0.32 * Math.cos(rad(3 * hbarp + 6)) - 0.20 * Math.cos(rad(4 * hbarp - 63));
    const dTheta = 30 * Math.exp(-(((hbarp - 275) / 25) ** 2));
    const RC = 2 * Math.sqrt(Cbarp ** 7 / (Cbarp ** 7 + 25 ** 7));
    const L50 = (Lbarp - 50) ** 2;
    const SL = 1 + (0.015 * L50) / Math.sqrt(20 + L50);
    const SC = 1 + 0.045 * Cbarp;
    const SH = 1 + 0.015 * Cbarp * T;
    const RT = -Math.sin(rad(2 * dTheta)) * RC;
    return Math.sqrt((dLp / SL) ** 2 + (dCp / SC) ** 2 + (dHp / SH) ** 2 + RT * (dCp / SC) * (dHp / SH));
  };
  const deltaE2000 = (a: [number, number, number], b: [number, number, number]) =>
    deltaE2000Lab(srgbToLab(a), srgbToLab(b));
  const relLum = (rgb: [number, number, number]) => rgb.reduce((sum, v, i) => {
    const c = v / 255;
    return sum + (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i];
  }, 0);
  const contrastRgb = (a: [number, number, number], b: [number, number, number]) => {
    const [lo, hi] = [relLum(a), relLum(b)].sort((x, y) => x - y);
    return (hi + 0.05) / (lo + 0.05);
  };

  // Kiểm chuẩn hàm CIEDE2000 theo cặp tham chiếu Sharma-Wu-Dalal (2005).
  expect(deltaE2000Lab([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 4);

  // 1) Giữ nguyên 5 khóa SQLite, nhãn tiếng Việt và bỏ trường chết swatchVar.
  const keys = ['amber', 'teal', 'emerald', 'cobalt', 'rose'] as const;
  expect(HIGHLIGHT_COLOR_OPTIONS.map(o => o.key)).toEqual(keys);
  expect(HIGHLIGHT_COLOR_OPTIONS.map(o => o.label)).toEqual([
    'Vàng hổ phách', 'Xanh ngọc', 'Lục bảo', 'Xanh lam', 'San hô',
  ]);
  for (const opt of HIGHLIGHT_COLOR_OPTIONS) {
    expect(opt.className).toBe(`pdf-hl-${opt.key}`);
    expect('swatchVar' in opt).toBe(false);
  }

  // 2) Nạp CSS thật vào DOM (jsdom) và đo trực tiếp ở nơi từng ô chọn, lớp tô và vạch lề thật sự nằm
  // trên đủ 9 tổ hợp (3 giao diện × 3 tông đọc) + 3 ca Đêm bật "Màu gốc" (data-peek-original="true").
  const readerStyle = document.createElement('style');
  readerStyle.textContent = [
    readSourceCss('src/styles/tokens/primitives.css'),
    readSourceCss('src/styles/tokens/semantic.css'),
    readSourceCss('src/styles/tokens/modes.css'),
    readSourceCss('src/styles/components/reader-page.css'),
    readSourceCss('src/styles/components/reader-controls.css'),
    readSourceCss('src/styles/components/reader-highlights.css'),
  ].join('\n');
  const host = document.createElement('div');
  document.head.appendChild(readerStyle);
  document.body.appendChild(host);

  try {
    const resolveProp = (el: Element, prop: string): string => {
      const style = getComputedStyle(el);
      let raw = style.getPropertyValue(prop).trim();
      for (let depth = 0; depth < 8; depth++) {
        const m = /^var\(\s*(--[\w-]+)\s*\)$/.exec(raw);
        if (!m) break;
        raw = style.getPropertyValue(m[1]).trim();
      }
      return raw;
    };

    const themeConfigs = [
      { name: 'Ivory', theme: 'light', surfaceMode: 'hybrid' },
      { name: 'Hybrid', theme: 'dark', surfaceMode: 'hybrid' },
      { name: 'Obsidian', theme: 'dark', surfaceMode: 'uniform' },
    ] as const;

    const toneCases = [
      {
        label: 'original',
        readingTone: 'original',
        peekOriginal: false,
        expectedInkToken: '--reader-tone-original-fg',
        papers: [{ label: 'white', bg: '#FFFFFF', ink: '#000000' }],
      },
      {
        label: 'sepia',
        readingTone: 'sepia',
        peekOriginal: false,
        expectedInkToken: '--reader-tone-sepia-fg',
        papers: [
          { label: 'sepia', bg: '#F4ECD8', ink: '#14100C' },
          { label: 'sepia-raster', bg: '#F5F5F1', ink: '#000000' },
        ],
      },
      {
        label: 'night',
        readingTone: 'night',
        peekOriginal: false,
        expectedInkToken: '--reader-tone-night-fg',
        papers: [
          { label: 'night', bg: '#14171C', ink: '#E3DFD6' },
          { label: 'night-raster', bg: '#0F0F0F', ink: '#E2E2E2' },
        ],
      },
      {
        label: 'night+peek-original',
        readingTone: 'night',
        peekOriginal: true,
        expectedInkToken: '--reader-tone-original-fg',
        papers: [{ label: 'peek-white', bg: '#FFFFFF', ink: '#000000' }],
      },
    ] as const;

    for (const tc of themeConfigs) {
      for (const tone of toneCases) {
        host.innerHTML = `
          <div class="ash-shell" data-theme="${tc.theme}" data-surface-mode="${tc.surfaceMode}">
            <div class="library-layout">
              <aside class="reader-toc">
                ${keys.map(k => `
                  <article class="lib-hl-card" data-selected="true" data-hl-color="${k}">
                    <span class="lib-hl-swatch" data-loc="sidebar" data-hl-color="${k}"></span>
                    <p class="lib-hl-note" data-hl-color="${k}"></p>
                  </article>
                `).join('')}
              </aside>
              <section class="pdf-reader" data-reading-tone="${tone.readingTone}"${tone.peekOriginal ? ' data-peek-original="true"' : ''}>
                <div class="ash-paper-surface">
                  <div class="pdf-page-surface" data-reading-tone="${tone.readingTone}"${tone.peekOriginal ? ' data-peek-original="true"' : ''}>
                    ${keys.map(k => `<div class="pdf-hl-rect pdf-hl-${k}" data-hl-rect="${k}"></div>`).join('')}
                    ${keys.map(k => `<span class="pdf-hl-pin-bar lib-hl-swatch" data-pin-idle="${k}" data-hl-color="${k}"></span>`).join('')}
                    ${keys.map(k => `<span class="pdf-hl-pin-bar lib-hl-swatch" data-pin-active="${k}" data-hl-color="${k}" data-active="true"></span>`).join('')}
                  </div>
                </div>
                <div class="pdf-quick-pill">
                  ${keys.map(k => `
                    <button type="button" class="pdf-quick-swatch" data-preferred="true" data-hl-color="${k}">
                      <span class="lib-hl-swatch" data-loc="pill" data-hl-color="${k}"></span>
                    </button>
                  `).join('')}
                </div>
                <div class="pdf-annotation">
                  ${keys.map(k => `
                    <button type="button" class="lib-hl-color-btn" aria-pressed="true" data-hl-color="${k}">
                      <span class="lib-hl-swatch" data-loc="drawer" data-hl-color="${k}"></span>
                    </button>
                  `).join('')}
                </div>
              </section>
            </div>
          </div>
        `;

        const tag = `${tc.name}/${tone.label}`;
        const shellEl = host.querySelector('.ash-shell')!;
        const chromeBgs = {
          card: parseColor(resolveProp(shellEl, '--bg-card')).slice(0, 3) as [number, number, number],
          raised: parseColor(resolveProp(shellEl, '--bg-raised')).slice(0, 3) as [number, number, number],
          recessed: parseColor(resolveProp(shellEl, '--bg-recessed')).slice(0, 3) as [number, number, number],
          sidebar: parseColor(resolveProp(shellEl, '--bg-sidebar')).slice(0, 3) as [number, number, number],
        };
        const swatchesByLoc: Record<string, [number, number, number][]> = { sidebar: [], pill: [], drawer: [] };

        for (const k of keys) {
          const sidebarEl = host.querySelector(`[data-loc="sidebar"][data-hl-color="${k}"]`)!;
          const pillEl = host.querySelector(`[data-loc="pill"][data-hl-color="${k}"]`)!;
          const drawerEl = host.querySelector(`[data-loc="drawer"][data-hl-color="${k}"]`)!;
          const cardEl = host.querySelector(`.lib-hl-card[data-hl-color="${k}"]`)!;
          const noteEl = host.querySelector(`.lib-hl-note[data-hl-color="${k}"]`)!;
          const colorBtnEl = host.querySelector(`.lib-hl-color-btn[data-hl-color="${k}"]`)!;
          const quickBtnEl = host.querySelector(`.pdf-quick-swatch[data-hl-color="${k}"]`)!;
          const rectEl = host.querySelector(`[data-hl-rect="${k}"]`)!;
          const pinIdleEl = host.querySelector(`[data-pin-idle="${k}"]`)!;
          const pinActiveEl = host.querySelector(`[data-pin-active="${k}"]`)!;

          const swSidebar = resolveProp(sidebarEl, `--hl-${k}-swatch`);
          const swPill = resolveProp(pillEl, `--hl-${k}-swatch`);
          const swDrawer = resolveProp(drawerEl, `--hl-${k}-swatch`);
          const swPin = resolveProp(pinIdleEl, `--hl-${k}-swatch`);
          expect(swPill, `${tag}: pill khác sidebar (${k})`).toBe(swSidebar);
          expect(swDrawer, `${tag}: drawer khác sidebar (${k})`).toBe(swSidebar);
          expect(swPin, `${tag}: pin khác sidebar (${k})`).toBe(swSidebar);

          const swColor = parseColor(swSidebar);
          expect(parseColor(resolveProp(sidebarEl, 'background-color')), `${tag}: nền sidebar ${k}`).toEqual(swColor);
          expect(parseColor(resolveProp(pillEl, 'background-color')), `${tag}: nền pill ${k}`).toEqual(swColor);
          expect(parseColor(resolveProp(drawerEl, 'background-color')), `${tag}: nền drawer ${k}`).toEqual(swColor);

          const swRgb = swColor.slice(0, 3) as [number, number, number];
          swatchesByLoc.sidebar.push(swRgb);
          swatchesByLoc.pill.push(parseColor(swPill).slice(0, 3) as [number, number, number]);
          swatchesByLoc.drawer.push(parseColor(swDrawer).slice(0, 3) as [number, number, number]);

          // Kiểm tương phản >= 3:1 cho cả 4 viền trong khung giao diện trên nền thật của giao diện.
          const chromeBorders: [string, Element, [number, number, number][]][] = [
            ['.lib-hl-card[data-selected]', cardEl, [chromeBgs.raised, chromeBgs.sidebar]],
            ['.lib-hl-note', noteEl, [chromeBgs.raised, chromeBgs.recessed]],
            ['.lib-hl-color-btn[aria-pressed]', colorBtnEl, [chromeBgs.card, chromeBgs.sidebar]],
            ['.pdf-quick-swatch[data-preferred]', quickBtnEl, [chromeBgs.recessed, chromeBgs.card]],
          ];
          for (const [elLabel, el, bgs] of chromeBorders) {
            const borderRgb = parseColor(resolveProp(el, 'border-color')).slice(0, 3) as [number, number, number];
            for (const bgRgb of bgs) {
              const cr = contrastRgb(borderRgb, bgRgb);
              expect(cr, `${tag}: viền ${elLabel} (${k}) = ${cr.toFixed(2)}:1 < 3.0:1`).toBeGreaterThanOrEqual(3.0);
            }
          }

          const fill = resolveProp(rectEl, `--hl-${k}-fill`);
          expect(parseColor(resolveProp(rectEl, 'background-color')), `${tag}: nền lớp tô ${k}`).toEqual(parseColor(fill));

          const pinIdleBorder = resolveProp(pinIdleEl, 'border-color');
          const expectedEdge = resolveProp(pinIdleEl, `--hl-${k}-edge`);
          expect(parseColor(pinIdleBorder), `${tag}: viền vạch lề ${k} phải dùng --hl-${k}-edge`).toEqual(parseColor(expectedEdge));

          const pinActiveBorder = resolveProp(pinActiveEl, 'border-color');
          const expectedPageInk = resolveProp(pinActiveEl, tone.expectedInkToken);
          expect(parseColor(pinActiveBorder), `${tag}: viền vạch lề đang chọn phải bám tông trang`).toEqual(parseColor(expectedPageInk));

          const edgeRgb = parseColor(expectedEdge).slice(0, 3) as [number, number, number];
          const activeInkRgb = parseColor(expectedPageInk).slice(0, 3) as [number, number, number];

          for (const paper of tone.papers) {
            const paperRgb = parseColor(paper.bg).slice(0, 3) as [number, number, number];
            const visibleBg = compositeOver(fill, paper.bg);
            const dE = deltaE2000(swRgb, visibleBg);
            expect(dE, `${tag}/${paper.label}: ΔE2000(${k}) = ${dE.toFixed(2)} > 10`).toBeLessThanOrEqual(10);

            const visibleInk = compositeOver(fill, paper.ink);
            const textCr = contrastRgb(visibleInk, visibleBg);
            expect(textCr, `${tag}/${paper.label}: tương phản chữ ${k} = ${textCr.toFixed(2)} < 4.5`).toBeGreaterThanOrEqual(4.5);

            const edgeCr = contrastRgb(edgeRgb, paperRgb);
            expect(edgeCr, `${tag}/${paper.label}: viền vạch lề ${k} = ${edgeCr.toFixed(2)} < 3.0`).toBeGreaterThanOrEqual(3.0);

            const activeCr = contrastRgb(activeInkRgb, paperRgb);
            expect(activeCr, `${tag}/${paper.label}: viền vạch lề đang chọn = ${activeCr.toFixed(2)} < 3.0`).toBeGreaterThanOrEqual(3.0);
          }
        }

        for (const [loc, list] of Object.entries(swatchesByLoc)) {
          for (let i = 0; i < list.length; i++) {
            for (let j = i + 1; j < list.length; j++) {
              const pairDe = deltaE2000(list[i], list[j]);
              expect(pairDe, `${tag}/${loc}: ΔE2000 đôi ${keys[i]}-${keys[j]} = ${pairDe.toFixed(2)} < 20`).toBeGreaterThanOrEqual(20);
            }
          }
        }
      }
    }

    // 3) pdfReadingTone.ts dùng lại --surface-paper-card và --reader-tone-*, không còn hex, đạt tương phản >= 4,5:1.
    const readingToneSrc = readFileSync('src/features/library/pdfReadingTone.ts', 'utf8');
    expect(readingToneSrc).not.toMatch(/#[\da-f]{3,8}\b|rgba?\(/i);
    const probeRoot = host.querySelector('.ash-shell')!;
    for (const option of PDF_READING_TONE_OPTIONS) {
      expect(option.swatchBg).toBe(
        option.value === 'original' ? 'var(--surface-paper-card)' : `var(--reader-tone-${option.value}-bg)`,
      );
      expect(option.swatchFg).toBe(`var(--reader-tone-${option.value}-fg)`);
      const bgName = /^var\((--[\w-]+)\)$/.exec(option.swatchBg)![1];
      const fgName = /^var\((--[\w-]+)\)$/.exec(option.swatchFg)![1];
      const bg = parseColor(resolveProp(probeRoot, bgName)).slice(0, 3) as [number, number, number];
      const fg = parseColor(resolveProp(probeRoot, fgName)).slice(0, 3) as [number, number, number];
      expect(contrastRgb(fg, bg)).toBeGreaterThanOrEqual(4.5);
    }

    // 4) Không lặp --hl-*-fill/--hl-*-swatch trên .pdf-page-surface (chỉ đặt --hl-*-edge theo nền giấy);
    // hỗ trợ prefers-contrast: more và forced-colors: active.
    const hlCss = readSourceCss('src/styles/components/reader-highlights.css');
    const hlSheet = parse(hlCss);
    const pageSurfaceProps: string[] = [];
    hlSheet.walkRules(rule => {
      if (rule.selector.includes('.pdf-page-surface')) {
        rule.walkDecls(d => { pageSurfaceProps.push(d.prop); });
      }
    });
    expect(pageSurfaceProps.length).toBeGreaterThan(0);
    expect(pageSurfaceProps.every(p => /^--hl-[a-z]+-edge$/.test(p))).toBe(true);
    const moreContrastBorders = new Map<string, string>();
    const forcedColorDecls: string[] = [];
    hlSheet.walkAtRules('media', rule => {
      if (rule.params.trim() === '(prefers-contrast: more)') {
        rule.walkDecls('border', d => {
          if (d.parent?.type === 'rule') moreContrastBorders.set(d.parent.selector.trim(), d.value.trim());
        });
      }
      if (rule.params.trim() === '(forced-colors: active)') {
        rule.walkDecls(d => {
          if (d.parent?.type === 'rule') forcedColorDecls.push(`${d.parent.selector.replace(/\s+/g, ' ').trim()} => ${d.prop}: ${d.value.trim()}`);
        });
      }
    });
    for (const k of keys) {
      expect(moreContrastBorders.get(`.pdf-hl-${k}`)).toBe(`1px solid var(--hl-${k}-edge)`);
    }
    expect(forcedColorDecls).toContain('.pdf-hl-rect, .lib-hl-swatch => forced-color-adjust: none');
    expect(forcedColorDecls).toContain('.pdf-hl-rect => border: 1px solid currentColor');
    expect(forcedColorDecls).toContain('.pdf-hl-rect.is-active => outline-color: var(--focus-ring)');
    expect(forcedColorDecls).toContain('.pdf-hl-pin-bar[data-hl-color] => border-color: currentColor');
    expect(forcedColorDecls).toContain('.pdf-hl-pin-bar[data-hl-color][data-active="true"] => border-color: var(--focus-ring)');

    // 5) 0 literal màu trong 4 tệp CSS trình đọc và giữ nguyên token che ảnh (--mask-*).
    const colorLiteralRe = /#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})(?![\w-])|\b(?:rgba?|hsla?|oklch)\s*\(/i;
    for (const cssFile of [
      'src/styles/components/reader-highlights.css',
      'src/styles/components/reader-page.css',
      'src/styles/components/reader-immersive.css',
      'src/styles/components/reader-controls.css',
    ]) {
      expect(readSourceCss(cssFile), `${cssFile} vẫn còn màu ghi cứng`).not.toMatch(colorLiteralRe);
    }
    expect(resolveProp(probeRoot, '--mask-edge')).toBe('#C8553D');
    expect(resolveProp(probeRoot, '--mask-idle')).toBe('#334953');
    expect(resolveProp(probeRoot, '--mask-selected')).toBe('#C35039');
    expect(resolveProp(probeRoot, '--mask-fill')).toBe('#283943');
    expect(resolveProp(probeRoot, '--mask-shade')).toBe('#11223499');
  } finally {
    host.remove();
    readerStyle.remove();
  }
});

it('#80 nút trong thanh bên Reader giữ cỡ chuột thuần, chỉ nâng 48px theo truy vấn cảm ứng', () => {
  const forced: string[] = [];
  const inMedia = (node: { parent?: unknown }): boolean => {
    const parent = node.parent as { type?: string; name?: string; parent?: unknown } | undefined;
    return !!parent && ((parent.type === 'atrule' && parent.name === 'media') || inMedia(parent));
  };
  sheet.walkRules(rule => {
    if (!rule.selectors.some(s => s.includes('.reader-toc') && /button$/.test(s.trim()))) return;
    if (inMedia(rule)) return;
    rule.walkAtRules('apply', a => { if (a.params.includes('min-h-touch')) forced.push(rule.selector); });
    rule.walkDecls('min-height', d => { if (d.value.includes('--control-touch')) forced.push(rule.selector); });
  });
  expect(forced).toEqual([]);
});

it('#464 · dialog.restore-preflight.overlay-fullscreen cộng thêm --space-4 ở lề trên, trừ tương ứng ở max-height và giữ nguyên dialog.overlay-fullscreen', () => {
  const dialogsSheet = parse(readSourceCss('src/styles/components/dialogs.css'));
  const collectDecls = (selector: string): { decls: Map<string, string>; order: number } => {
    const decls = new Map<string, string>();
    let order = -1;
    let index = 0;
    dialogsSheet.walkRules(rule => {
      index += 1;
      if (rule.parent?.type === 'atrule' && (rule.parent.name === 'media' || rule.parent.name === 'container')) return;
      if (!rule.selectors.some(s => s.trim() === selector)) return;
      order = index;
      rule.walkDecls(d => { decls.set(d.prop, d.value.trim()); });
    });
    return { decls, order };
  };

  const base = collectDecls('dialog.overlay-fullscreen');
  const preflight = collectDecls('dialog.restore-preflight.overlay-fullscreen');
  const imeOverlay = collectDecls(':root[data-ime-open] dialog.overlay-fullscreen');

  expect(base.decls.get('--dialog-limit')).toBe('calc(var(--visible-height, 100dvh) - var(--dialog-top) - var(--dialog-bottom))');
  expect(base.decls.get('inset-block-start')).toBe('calc(var(--visible-top, 0px) + var(--dialog-top))');
  expect(base.decls.get('max-height')).toBe('var(--dialog-limit)');

  expect(preflight.order).toBeGreaterThan(base.order);
  expect(preflight.decls.get('inset-block-start')).toBe('calc(var(--visible-top, 0px) + var(--dialog-top) + var(--space-4))');
  expect(preflight.decls.get('max-height')).toBe('calc(var(--dialog-limit) - var(--space-4))');
  expect([...preflight.decls.keys()].filter(k => k.startsWith('--'))).toEqual([]);

  // :root[data-ime-open] chỉ đổi --dialog-bottom nên không ghi đè inset-block-start hay max-height của RestorePreflightDialog.
  expect(imeOverlay.decls.get('--dialog-bottom')).toBe('8px');
  expect(imeOverlay.decls.has('inset-block-start')).toBe(false);
  expect(imeOverlay.decls.has('max-height')).toBe(false);
  expect(tokensCss).toContain('--space-4: 4px;');
});

it('#489 · .library-shelf không bật container-type gây kẹt modal và .floating-pill kèm đủ -webkit-backdrop-filter', () => {
  const shelfSheet = parse(readSourceCss('src/styles/components/bookshelf.css'));
  let shelfHasContainerType = false;
  let dialogSheetUsesTopLayer = false;
  shelfSheet.walkRules(rule => {
    if (rule.selectors.some(s => s.trim() === '.library-shelf')) {
      rule.walkDecls(/^container(-type)?$/, () => { shelfHasContainerType = true; });
    }
    if (rule.selectors.some(s => s.trim() === 'dialog.shelf-action-sheet')) {
      dialogSheetUsesTopLayer = true;
    }
  });
  expect(shelfHasContainerType).toBe(false);
  expect(dialogSheetUsesTopLayer).toBe(true);

  const mobileNavCss = readSourceCss('src/styles/components/mobile-navigation.css');
  expect(mobileNavCss).toContain('-webkit-backdrop-filter: blur(16px) saturate(1.25);');
  expect(mobileNavCss).toContain('-webkit-backdrop-filter: none;');
});
