import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { parse } from 'postcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import type { LibraryBook, StudySessionStateDto } from '../../lib/tauriApi';
import { ExamInsights as WorkbenchExamInsights } from '../workbench/ExamInsights';
import { Studio } from './Studio';
import { ImageCreator, ImageEditor } from './ImageEditor';
import { ImageReview } from './ImageReview';

const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);
const { existsSync, readFileSync } = await loadBuiltin('fs');
const studioCss: string = readFileSync('src/features/studio/studio.css', 'utf8');
const imageCss: string = readFileSync('src/features/studio/image.css', 'utf8');
const filterChipsCss: string = readFileSync('src/styles/components/filter-chips.css', 'utf8');
const dashboardCss: string = readFileSync('src/features/dashboard/dashboard.css', 'utf8');
const todayResponsiveCss: string = readFileSync('src/features/dashboard/todayResponsive.css', 'utf8');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    practiceGetSession: vi.fn(async () => null),
    qbankGetPreviewQuestion: vi.fn(),
    practiceCramQuestions: vi.fn(),
    flashcardListDecks: vi.fn(async () => []),
    flashcardCreateCard: vi.fn(),
    flashcardCountsByQuestions: vi.fn(async () => ({})),
  },
}));

const ipc = vi.mocked(invoke);
const png = 'data:image/png;base64,YWJj';
const book = { id: 'book-1', fileSha256: 'abc' } as LibraryBook;
const group = {
  group: 'grp-1',
  deck: null,
  onlyTarget: false,
  expected: { card: 1 },
  source: { book: 'book-1', fileSha: 'abc', page: 0, crop: { x: 0, y: 0, w: 1, h: 1 } },
  questions: [{ id: 'q1', rect: { x: 0.2, y: 0.2, w: 0.4, h: 0.3 }, answer: 'Đáp án mẫu', pearl: 'Ghi chú mẫu' }],
};

let host: HTMLDivElement;
let root: Root;

const LEGACY_SELECTOR = '.primary-btn, .secondary-btn, .ghost-btn, .icon-btn, .segmented-btn';

function assertNoLegacyControls(scope: ParentNode) {
  expect(scope.querySelectorAll(LEGACY_SELECTOR)).toHaveLength(0);
  for (const el of scope.querySelectorAll('[class]')) {
    const cls = el.getAttribute('class') ?? '';
    expect(cls).not.toMatch(/\bmin-h-(?:12|\[48px\])\b/);
  }
}

function assertSinglePrimary(scope: ParentNode, label: string) {
  const primaries = scope.querySelectorAll('.ash-btn[data-variant="primary"]');
  expect(primaries.length, `${label} có > 1 nút chính`).toBeLessThanOrEqual(1);
}

const findButton = (label: string) =>
  [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label);

const clickButton = async (label: string) => {
  const btn = findButton(label);
  expect(btn, `Không thấy nút "${label}"`).toBeTruthy();
  await act(async () => btn!.click());
};

beforeEach(() => {
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:studio-ctrl'), revokeObjectURL: vi.fn() });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  ipc.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('RM-16b · Họ điều khiển .ash-btn/.ash-seg/.ash-chip trên Studio và Trình sửa ảnh', () => {
  it('Studio: 0 lớp cũ, 0 style nội tuyến, dùng .ash-seg/.ash-chip, min-h-touch và <= 1 nút chính qua mọi trạng thái', async () => {
    ipc.mockImplementation(async (cmd) => {
      if (cmd === 'studio_card_action') return null;
      if (cmd === 'studio_cram') return { items: [['101', 1]], session: null, removed: 0, added: 0 };
      return {
        total: 52,
        topics: { T1: 'Đường thở' },
        lessons: { L1: 'Bài 1' },
        samples: 10,
        underSampled: 0,
        skipped: 0,
        asOf: 100,
        rows: [
          { id: '101', questionId: 101, topic: 'Đường thở', lesson: 'Bài 1', title: 'Câu 101', reasons: ['Hay sai'], evidence: 'Chi tiết' },
        ],
      };
    });

    await act(async () => root.render(<Studio resume={vi.fn()} onOpenQuestion={vi.fn()} />));
    assertNoLegacyControls(host);
    const trigger = host.querySelector<HTMLButtonElement>('.studio-trigger')!;
    expect(trigger.classList.contains('ash-btn')).toBe(true);
    expect(trigger.classList.contains('min-h-touch')).toBe(true);
    expect(trigger.getAttribute('data-variant')).toBe('secondary');
    expect(trigger.getAttribute('data-size')).toBeNull();

    await clickButton('Điểm yếu');
    const dialog = host.querySelector('dialog[open]')!;
    assertNoLegacyControls(dialog);
    expect(dialog.querySelectorAll('[style]')).toHaveLength(0);
    assertSinglePrimary(dialog, 'Studio báo cáo Câu hỏi');

    // Segmented switch dùng .ash-seg-group / .ash-seg, chip dùng .ash-chip.
    expect(dialog.querySelector('.studio-mode-switch.ash-seg-group')).not.toBeNull();
    expect(dialog.querySelectorAll('.studio-mode-switch .ash-seg')).toHaveLength(2);
    expect(dialog.querySelectorAll('.ash-filter-chips .ash-chip')).toHaveLength(3);

    // 3 nút thao tác dòng và label dùng min-h-touch, giữ cỡ gọn data-size="sm" (0 md:min-h-*).
    expect(dialog.querySelector('.studio-list article label')?.className).toContain('min-h-touch');
    for (const label of ['Mở câu hỏi', 'Tạo Cloze', 'Ôn cấp tốc']) {
      const btn = [...dialog.querySelectorAll('.studio-row-actions button')].find(b => b.textContent === label)!;
      expect(btn.className).toContain('ash-btn');
      expect(btn.className).toContain('min-h-touch');
      expect(btn.className).not.toMatch(/\bmd:min-h-/);
      expect(btn.getAttribute('data-size')).toBe('sm');
    }
    const unlayeredPaneBtnMinHeight: string[] = [];
    parse(studioCss).walkRules(rule => {
      if (rule.parent?.type === 'atrule' && rule.parent.name === 'media') return;
      if (!rule.selectors.some(s => /\.studio-pane\b/.test(s) && /\bbutton(?![\w-])(?!:not\()/.test(s))) return;
      rule.walkDecls('min-height', d => { unlayeredPaneBtnMinHeight.push(`${rule.selector} { ${d.prop}: ${d.value} }`); });
    });
    expect(unlayeredPaneBtnMinHeight).toEqual([]);
    expect(studioCss).toContain('button:not(.ash-btn, .ash-seg, .ash-chip)');

    // Chuyển sang Thẻ rồi mở kế hoạch Ôn cấp tốc.
    await clickButton('Thẻ');
    assertNoLegacyControls(dialog);
    expect(dialog.querySelectorAll('[style]')).toHaveLength(0);
    assertSinglePrimary(dialog, 'Studio báo cáo Thẻ');

    await clickButton('Chọn cả trang');
    await clickButton('Ôn cấp tốc');
    assertNoLegacyControls(dialog);
    expect(dialog.querySelectorAll('[style]')).toHaveLength(0);
    assertSinglePrimary(dialog, 'Studio xác nhận kế hoạch');
  });

  it('ImageCreator & ImageEditor: 0 lớp cũ, <= 1 nút chính ở mọi trạng thái kể cả Xem thử và Xác nhận', async () => {
    ipc.mockResolvedValueOnce([group, png]);
    await act(async () => root.render(<ImageCreator book={book} page={0} />));
    assertNoLegacyControls(host);
    expect(host.querySelector('.oc-create')?.classList.contains('ash-btn')).toBe(true);

    await act(async () => root.render(<ImageEditor id="grp-1" page={0} close={vi.fn()} />));
    const img = host.querySelector('img')!;
    Object.defineProperties(img, { naturalWidth: { value: 800 }, naturalHeight: { value: 600 } });
    await act(async () => { img.dispatchEvent(new Event('load')); });

    const dialog = host.querySelector('dialog.oc-editor')!;
    assertNoLegacyControls(dialog);
    assertSinglePrimary(dialog, 'ImageEditor chỉnh sửa');

    // Giữ aspectRatio và tọa độ % động trên ImageEditorCanvas.
    expect(dialog.querySelector<HTMLElement>('.oc-canvas')?.style.aspectRatio).toBeTruthy();
    expect(dialog.querySelector<HTMLElement>('.oc-mask')?.style.left).toBe('20%');
    // Nhãn truy cập nút thu phóng chứa đúng chữ hiển thị ngoài ngoặc đơn (WCAG 2.1 A 2.5.3).
    const editorResetZoom = dialog.querySelector<HTMLButtonElement>('.oc-zoom [aria-label^="Vừa khung"]')!;
    const editorResetName = editorResetZoom.getAttribute('aria-label')!.replace(/\([^()]*\)/g, '');
    expect(editorResetName).toContain(editorResetZoom.textContent!.trim());

    // Xem thử mặt hỏi: Hiện đáp án là nút chính duy nhất, Lưu N thẻ hạ về secondary.
    await clickButton('Xem thử');
    assertNoLegacyControls(dialog);
    assertSinglePrimary(dialog, 'ImageEditor xem thử mặt hỏi');
    expect(findButton('Hiện đáp án')?.getAttribute('data-variant')).toBe('primary');
    expect(findButton('Lưu 1 thẻ')?.getAttribute('data-variant')).toBe('secondary');

    // Xem thử mặt đáp án: Lưu N thẻ lại là nút chính duy nhất.
    await clickButton('Hiện đáp án');
    assertNoLegacyControls(dialog);
    assertSinglePrimary(dialog, 'ImageEditor xem thử mặt đáp án');
    expect(findButton('Lưu 1 thẻ')?.getAttribute('data-variant')).toBe('primary');

    // Xác nhận lưu: đúng 1 nút chính.
    await clickButton('Lưu 1 thẻ');
    assertNoLegacyControls(dialog);
    assertSinglePrimary(dialog, 'ImageEditor xác nhận lưu');
    await clickButton('Quay lại');

    // Sửa rồi đóng để mở xác nhận bỏ thay đổi: nút Bỏ thay đổi dùng danger, 0 nút chính.
    await clickButton('Tiếp tục sửa');
    await clickButton('Thêm vùng');
    await clickButton('Đóng');
    assertNoLegacyControls(dialog);
    assertSinglePrimary(dialog, 'ImageEditor xác nhận bỏ thay đổi');
    expect(findButton('Bỏ thay đổi')?.getAttribute('data-variant')).toBe('danger');
  });

  it('ImageReview & ReviewPicture: 0 lớp cũ và <= 1 nút chính ở mặt hỏi, mặt đáp án và hộp ảnh toàn khung', async () => {
    ipc.mockResolvedValueOnce({ png }).mockResolvedValueOnce({ png, answer: 'Trả lời', pearl: 'Ngọc lâm sàng' });
    await act(async () => root.render(
      <ImageReview id="img-1" version={1} front="Vùng che nào?" busy={false} skip={vi.fn()} repeat={vi.fn()} />,
    ));
    await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('load')); });
    assertNoLegacyControls(host);
    assertSinglePrimary(host, 'ImageReview mặt hỏi');

    // Mở ảnh toàn khung ReviewPicture.
    const reviewResetZoom = host.querySelector<HTMLButtonElement>('.oc-zoom [aria-label^="Vừa khung"]')!;
    const reviewResetName = reviewResetZoom.getAttribute('aria-label')!.replace(/\([^()]*\)/g, '');
    expect(reviewResetName).toContain(reviewResetZoom.textContent!.trim());
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Xem ảnh toàn khung"]')!.click());
    const fullDialog = host.querySelector('dialog.oc-full')!;
    assertNoLegacyControls(fullDialog);
    assertSinglePrimary(fullDialog, 'ReviewPicture toàn khung');
    await act(async () => fullDialog.querySelector<HTMLButtonElement>('[data-initial-focus]')!.click());

    // Lật mặt đáp án.
    await clickButton('Hiện đáp án');
    await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('load')); });
    assertNoLegacyControls(host);
    assertSinglePrimary(host, 'ImageReview mặt đáp án');
  });

  it('studio.css và image.css gom bán kính về thang đích <= 7 và giữ nguyên rule .exam-insights*', () => {
    const allowedRadii = new Set(['0', 'var(--control-radius)', 'var(--radius-12)', 'var(--radius-card)', 'var(--radius-pill)']);
    const seen = new Set<string>();

    for (const [name, css] of [['studio.css', studioCss], ['image.css', imageCss]] as const) {
      const rootNode = parse(css);
      rootNode.walkDecls(/^border(?:-[a-z-]+)?-radius$/, decl => {
        expect(allowedRadii.has(decl.value), `${name}: bán kính ngoài thang đích: ${decl.value}`).toBe(true);
        seen.add(decl.value === 'var(--radius-12)' ? 'var(--radius-card)' : decl.value);
      });
    }
    expect(seen.size).toBeGreaterThan(0);
    expect(seen.size).toBeLessThanOrEqual(7);

    // Bảo toàn nhóm rule .exam-insights* dùng chung cho workbench/ExamInsights.tsx.
    expect(studioCss).toContain('dialog.exam-insights');
    expect(studioCss).toContain('.exam-insights h2');
    expect(studioCss).toContain('.exam-insights select');
    expect(studioCss).toContain('.exam-insights p');
    expect(studioCss).not.toContain('.segmented-btn');
  });

  it('font_scale 2.0 · chip trong dải cuộn ngang Studio và nút Đóng trình sửa ảnh không co/gãy từ, giữ .ash-chip toàn cục xuống dòng (#208)', () => {
    const collectDecls = (css: string, selectorMatch: (sel: string) => boolean) => {
      const decls = new Map<string, string>();
      parse(css).walkRules(rule => {
        if (!rule.selectors.some(selectorMatch)) return;
        rule.walkDecls(d => { decls.set(d.prop, d.value.trim()); });
      });
      return decls;
    };

    // 1. Chip trong dải cuộn ngang Studio (.studio-report .ash-filter-chips > .ash-chip) không co và không gãy giữa từ.
    const studioChipDecls = collectDecls(
      studioCss,
      sel => sel.trim() === '.studio-report .ash-filter-chips > .ash-chip',
    );
    const chipFlex = studioChipDecls.get('flex') ?? '';
    const chipShrink = studioChipDecls.get('flex-shrink') ?? '';
    expect(
      chipFlex === '0 0 auto' || chipFlex === 'none' || chipShrink === '0',
      `Thiếu khóa không co trên .studio-report .ash-filter-chips > .ash-chip (flex=${chipFlex}, flex-shrink=${chipShrink})`,
    ).toBe(true);
    expect(studioChipDecls.get('white-space')).toBe('nowrap');
    expect(studioChipDecls.get('overflow-wrap')).toBe('normal');
    expect(studioChipDecls.get('max-width')).toBe('none');

    // 2. .today-acts chỉ áp dụng con trực tiếp (> button), không rò flex: 1 1 auto / white-space vào dialog Điểm yếu.
    for (const [name, css] of [['dashboard.css', dashboardCss], ['todayResponsive.css', todayResponsiveCss]] as const) {
      const leaked: string[] = [];
      let hasDirectChild = false;
      parse(css).walkRules(rule => {
        for (const sel of rule.selectors) {
          const trimmed = sel.trim();
          if (/\.today-acts\s+button\b/.test(trimmed)) leaked.push(trimmed);
          if (/\.today-acts\s*>\s*button\b/.test(trimmed)) hasDirectChild = true;
        }
      });
      expect(leaked, `${name} vẫn rò selector hậu duệ .today-acts button vào dialog Studio`).toEqual([]);
      expect(hasDirectChild, `${name} thiếu selector con trực tiếp .today-acts > button`).toBe(true);
    }

    // 3. Nút Đóng trên đầu trình sửa ảnh không bị co hoặc gãy giữa từ; tiêu đề h2 cho phép co (min-width: 0).
    const editorHeaderBtn = collectDecls(
      imageCss,
      sel => sel.trim() === '.oc-editor .studio-pane > header > button',
    );
    const btnFlex = editorHeaderBtn.get('flex') ?? '';
    const btnShrink = editorHeaderBtn.get('flex-shrink') ?? '';
    expect(
      btnShrink === '0' || btnFlex === '0 0 auto' || btnFlex === 'none',
      `Nút đầu trình sửa ảnh thiếu flex-shrink: 0 (flex=${btnFlex}, flex-shrink=${btnShrink})`,
    ).toBe(true);
    expect(editorHeaderBtn.get('white-space')).toBe('nowrap');
    expect(editorHeaderBtn.get('overflow-wrap')).toBe('normal');

    const editorHeaderH2 = collectDecls(
      imageCss,
      sel => sel.trim() === '.oc-editor .studio-pane > header h2',
    );
    expect(editorHeaderH2.get('min-width')).toBe('0');

    // 4. Không làm hỏng .ash-chip toàn cục (#208): vẫn giữ max-width: 100%, white-space: normal, không có nowrap.
    const globalChipDecls = collectDecls(filterChipsCss, sel => sel.trim() === '.ash-chip');
    expect(globalChipDecls.get('max-width')).toBe('100%');
    expect(globalChipDecls.get('white-space')).toBe('normal');
    expect(filterChipsCss).not.toMatch(/white-space\s*:\s*nowrap/);
  });

  it('#161 · đã xóa studio/ExamInsights chết khỏi WorkbenchSubbar, giữ style .exam-insights* và workbench/ExamInsights dùng .ash-btn', async () => {
    expect(existsSync('src/features/studio/ExamInsights.tsx')).toBe(false);
    const subbarSource: string = readFileSync('src/features/workbench/WorkbenchSubbar.tsx', 'utf8');
    expect(subbarSource).not.toMatch(/studio\/ExamInsights|showExamInsights|<ExamInsights\b/);

    ipc.mockResolvedValueOnce({
      tracked: 1, changed: 0, blank: 0, untagged: 0, tags: {}, transitions: [0, 0, 0, 1], times: {}, items: {},
    });
    const submittedState = {
      session: { id: 's-1', mode: 'exam', status: 'submitted', totalItems: 1 },
      activeItem: {
        sessionItemId: 1,
        itemOrdinal: 1,
        isLocked: false,
        isUnanswered: false,
        activeFocusMs: null,
      },
    } as StudySessionStateDto;
    await act(async () => root.render(<WorkbenchExamInsights state={submittedState} />));
    assertNoLegacyControls(host);
    const trigger = findButton('Phân tích bài thi')!;
    expect(trigger.className).toContain('ash-btn');
    expect(trigger.getAttribute('data-variant')).toBe('ghost');
    expect(trigger.getAttribute('data-size')).toBe('sm');

    await clickButton('Phân tích bài thi');
    const dialog = host.querySelector<HTMLDialogElement>('dialog.exam-insights[open]')!;
    assertNoLegacyControls(dialog);
    const closeBtn = dialog.querySelector<HTMLButtonElement>('[data-initial-focus]')!;
    expect(closeBtn.className).toContain('ash-btn');
    expect(closeBtn.getAttribute('data-variant')).toBe('ghost');
  });

  it('RM-17b · thang chữ 7 vai trò --type-*, lớp .num và 0 text-xs/mono chữ Việt/font-weight 700 trên Studio & Trình sửa ảnh', async () => {
    const allowedTypeTokens = new Set([
      'var(--type-caption)',
      'var(--type-label)',
      'var(--type-body)',
      'var(--type-reading)',
      'var(--type-title)',
      'var(--type-headline)',
      'var(--type-display)',
    ]);
    for (const [name, css] of [['studio.css', studioCss], ['image.css', imageCss]] as const) {
      parse(css).walkDecls(decl => {
        if (decl.prop === 'font-size') {
          expect(allowedTypeTokens.has(decl.value.trim()), `${name}: cỡ chữ ngoài thang ${decl.value}`).toBe(true);
        }
        if (decl.prop === 'font') {
          throw new Error(`${name}: không dùng shorthand font (${decl.value})`);
        }
        if (decl.prop === 'font-weight') {
          expect(decl.value.trim(), `${name}: cấm font-weight 700/bold`).not.toMatch(/^(?:700|bold)$/i);
        }
        if (decl.prop === 'font-family') {
          expect(decl.value, `${name}: cấm font-mono trong CSS Studio`).not.toMatch(/--font-mono|JetBrains Mono/i);
        }
      });
    }
    expect(imageCss).toMatch(/\.oc-prompt\s+strong\s*\{[^}]*font-weight:\s*600/);

    ipc.mockImplementation(async (cmd) => {
      if (cmd === 'studio_card_action') return null;
      return {
        total: 52,
        topics: { T1: 'Đường thở' },
        lessons: { L1: 'Bài 1' },
        samples: 10,
        underSampled: 0,
        skipped: 1,
        asOf: 100,
        rows: [
          {
            id: '101',
            questionId: 101,
            topic: 'Đường thở',
            lesson: 'Bài 1',
            title: 'Câu 101',
            reasons: ['Chuyên đề yếu · 1/9 câu đúng (11%)', 'Sai 3/3 lần'],
            evidence: 'Chi tiết',
          },
        ],
      };
    });

    await act(async () => root.render(<Studio resume={vi.fn()} onOpenQuestion={vi.fn()} isStrictExam={true} />));
    await clickButton('Điểm yếu');
    const dialog = host.querySelector('dialog[open]')!;

    // 0 text-xs / text-[10px] / text-[11px] / font-mono / style trên Studio.tsx.
    expect(dialog.querySelectorAll('[style]')).toHaveLength(0);
    for (const el of dialog.querySelectorAll('[class]')) {
      const cls = el.getAttribute('class') ?? '';
      expect(cls).not.toMatch(/\b(?:text-xs|text-\[10px\]|text-\[11px\]|font-mono|font-bold)\b/);
    }
    expect(dialog.querySelector('.studio-summary')?.classList.contains('num')).toBe(true);
    expect(dialog.querySelector('.studio-list article label > span')?.classList.contains('num')).toBe(true);
    expect(dialog.querySelector('footer [role="status"]')?.classList.contains('num')).toBe(true);
    expect(dialog.querySelector('.studio-cram-hint')?.className).toContain('text-caption');
    for (const btn of dialog.querySelectorAll('.studio-row-actions button')) {
      expect(btn.className).toContain('text-label');
    }

    // Trình sửa ảnh: áp .num cho tiêu đề trang, vùng, độ phân giải, tọa độ và nút thu phóng.
    ipc.mockReset();
    ipc.mockResolvedValueOnce([group, png]);
    await act(async () => root.render(<ImageEditor id="grp-1" page={0} close={vi.fn()} />));
    const img = host.querySelector('img')!;
    Object.defineProperties(img, { naturalWidth: { value: 800 }, naturalHeight: { value: 600 } });
    await act(async () => { img.dispatchEvent(new Event('load')); });

    const editorDialog = host.querySelector('dialog.oc-editor')!;
    expect(editorDialog.querySelector('header h2')?.classList.contains('num')).toBe(true);
    expect(editorDialog.querySelector('.oc-regions button')?.classList.contains('num')).toBe(true);
    expect(editorDialog.querySelector('.oc-coords input')?.classList.contains('num')).toBe(true);
    expect(editorDialog.querySelector('.oc-zoom [aria-label^="Vừa khung"]')?.classList.contains('num')).toBe(true);
  });

  it('#228 · ôn cấp tốc thẻ ảnh (.studio-pane > .oc-review) giữ .oc-material cuộn độc lập trên >= 1024px và 4 tay kéo .oc-handle đạt --control-touch không che nhau', () => {
    const root = parse(imageCss);

    // 1. Trên >= 1024px (luật gốc ngoài @media width < 1024px), .studio-pane > .oc-review phải chia 2 hàng co giãn và .oc-material cuộn được.
    const reviewDecls = new Map<string, string>();
    const materialDecls = new Map<string, string>();
    root.walkRules(rule => {
      if (rule.parent?.type === 'atrule') return;
      for (const sel of rule.selectors) {
        const s = sel.trim();
        if (s === '.studio-pane > .oc-review') {
          rule.walkDecls(d => { reviewDecls.set(d.prop, d.value.trim()); });
        }
        if (s === '.oc-material' || s === '.studio-pane > .oc-review > .oc-material') {
          rule.walkDecls(d => { materialDecls.set(d.prop, d.value.trim()); });
        }
      }
    });
    expect(reviewDecls.get('grid-template-rows')).toBe('minmax(0, 1fr) auto');
    expect(reviewDecls.get('align-items')).toBe('stretch');
    expect(reviewDecls.get('min-height')).toBe('0');
    expect(materialDecls.get('overflow') === 'auto' || materialDecls.get('overflow-y') === 'auto').toBe(true);

    // 2. 4 tay kéo .oc-handle mở rộng ra ngoài 4 góc (không translate(-50%,-50%) che nhau/che vùng chọn), vùng chạm pointer: coarse đủ --control-touch, giữ hình ::after 10px/14px.
    const handleBase = new Map<string, string>();
    const handleAfterBase = new Map<string, string>();
    const handleCoarse = new Map<string, string>();
    const handleAfterCoarse = new Map<string, string>();
    let canvasOverflow = '';
    let coarseScrollPad = '';
    let stageClip = false;
    root.walkRules(rule => {
      const inCoarse = rule.parent?.type === 'atrule' && rule.parent.name === 'media' && /pointer\s*:\s*coarse/i.test(rule.parent.params);
      const isTopLevel = rule.parent?.type === 'root';
      for (const sel of rule.selectors) {
        const s = sel.trim();
        if (isTopLevel && s === '.oc-handle') rule.walkDecls(d => { handleBase.set(d.prop, d.value.trim()); });
        if (isTopLevel && s === '.oc-handle::after') rule.walkDecls(d => { handleAfterBase.set(d.prop, d.value.trim()); });
        if (inCoarse && s === '.oc-handle') rule.walkDecls(d => { handleCoarse.set(d.prop, d.value.trim()); });
        if (inCoarse && s === '.oc-handle::after') rule.walkDecls(d => { handleAfterCoarse.set(d.prop, d.value.trim()); });
        if (inCoarse && s === '.oc-editor .oc-scroll') rule.walkDecls('--oc-pad', d => { coarseScrollPad = d.value.trim(); });
        if (isTopLevel && s === '.oc-canvas') rule.walkDecls('overflow', d => { canvasOverflow = d.value.trim(); });
        if (isTopLevel && s === '.oc-stage') rule.walkDecls('overflow', d => { if (d.value.trim() === 'hidden') stageClip = true; });
      }
    });
    expect(handleBase.get('transform')).toBeUndefined();
    expect(handleAfterBase.get('width')).toBe('10px');
    expect(handleAfterBase.get('height')).toBe('10px');
    expect(handleCoarse.get('width')).toBe('var(--control-touch)');
    expect(handleCoarse.get('height')).toBe('var(--control-touch)');
    expect(handleAfterCoarse.get('width')).toBe('14px');
    expect(handleAfterCoarse.get('height')).toBe('14px');
    expect(coarseScrollPad).toBe('var(--control-touch)');
    expect(canvasOverflow).toBe('visible');
    expect(stageClip).toBe(true);
  });
});
