import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { parse } from 'postcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import type { LibraryBook } from '../../lib/tauriApi';
import { Studio } from './Studio';
import { ImageCreator, ImageEditor } from './ImageEditor';
import { ImageReview } from './ImageReview';

const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);
const { readFileSync } = await loadBuiltin('fs');
const studioCss: string = readFileSync('src/features/studio/studio.css', 'utf8');
const imageCss: string = readFileSync('src/features/studio/image.css', 'utf8');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    practiceGetSession: vi.fn(async () => null),
    qbankGetPreviewQuestion: vi.fn(),
    practiceCramQuestions: vi.fn(),
    flashcardListDecks: vi.fn(async () => []),
    flashcardCreateCard: vi.fn(),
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
    expect(host.querySelector('.studio-trigger')?.classList.contains('ash-btn')).toBe(true);
    expect(host.querySelector('.studio-trigger')?.getAttribute('data-variant')).toBe('secondary');

    await clickButton('Điểm yếu');
    const dialog = host.querySelector('dialog[open]')!;
    assertNoLegacyControls(dialog);
    expect(dialog.querySelectorAll('[style]')).toHaveLength(0);
    assertSinglePrimary(dialog, 'Studio báo cáo Câu hỏi');

    // Segmented switch dùng .ash-seg-group / .ash-seg, chip dùng .ash-chip.
    expect(dialog.querySelector('.studio-mode-switch.ash-seg-group')).not.toBeNull();
    expect(dialog.querySelectorAll('.studio-mode-switch .ash-seg')).toHaveLength(2);
    expect(dialog.querySelectorAll('.ash-filter-chips .ash-chip')).toHaveLength(3);

    // 3 nút thao tác dòng và label dùng min-h-touch.
    expect(dialog.querySelector('.studio-list article label')?.className).toContain('min-h-touch');
    for (const label of ['Mở câu hỏi', 'Tạo Cloze', 'Ôn cấp tốc']) {
      const btn = [...dialog.querySelectorAll('.studio-row-actions button')].find(b => b.textContent === label)!;
      expect(btn.className).toContain('ash-btn');
      expect(btn.className).toContain('min-h-touch');
    }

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
});
