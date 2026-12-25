import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    libraryGetBook: vi.fn(),
    libraryCloseBook: vi.fn(),
  },
}));

vi.mock('../library/PdfReaderPane', () => ({
  PdfReaderPane: ({ book }: { book: { title: string } }) => (
    <div data-testid="mock-pdf-reader">{book.title}</div>
  ),
}));

import { ashApi, type LibraryBook } from '../../lib/tauriApi';
import { MobileEvidenceSheet } from './MobileEvidenceSheet';

const mockedApi = vi.mocked(ashApi);

const MOCK_BOOK: LibraryBook = {
  id: 'book-miller',
  title: 'Miller Anesthesia',
  authors: 'Gropper',
  citationAliases: ['Miller'],
  pageLabelOffset: 0,
  fileRelPath: 'books/miller.pdf',
  fileSha256: 'a'.repeat(64),
  pageCount: 1200,
  fileSizeBytes: 1024,
  lastOpenedMs: null,
  createdMs: 1000,
  updatedMs: 1000,
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.resetAllMocks();
  mockedApi.libraryGetBook.mockResolvedValue(MOCK_BOOK);
  mockedApi.libraryCloseBook.mockResolvedValue(undefined);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
  }
  container?.remove();
  container = null;
  root = null;
});

describe('MobileEvidenceSheet', () => {
  it('RM-16d2 · chuẩn .ash-btn trên nút Thư viện, nút Đóng (min-w-12) và nhánh lỗi Thử lại', async () => {
    const onClose = vi.fn();
    const onOpenInLibrary = vi.fn();

    await act(async () => {
      root!.render(
        <MobileEvidenceSheet
          isOpen
          target={{ bookId: MOCK_BOOK.id, bookTitle: MOCK_BOOK.title, pageIndex: 4, highlightId: 'hl-9', seq: 1 }}
          books={[MOCK_BOOK]}
          onClose={onClose}
          onOpenInLibrary={onOpenInLibrary}
        />,
      );
    });

    expect(container!.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn, .segmented-btn')).toHaveLength(0);
    expect(container!.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(0);

    const titleHeading = container!.querySelector<HTMLHeadingElement>('h2.evidence-sheet-title')!;
    expect(titleHeading.classList.contains('text-body')).toBe(true);
    expect(titleHeading.classList.contains('text-title')).toBe(false);
    expect(titleHeading.closest('.evidence-sheet-title-wrap')).not.toBeNull();

    const openLibBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Mở sách trong Thư viện"]')!;
    expect(openLibBtn.className).toContain('ash-btn');
    expect(openLibBtn.className).toContain('min-h-touch');
    expect(openLibBtn.dataset.variant).toBe('ghost');
    expect(openLibBtn.dataset.size).toBe('sm');

    const closeBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Đóng khung bằng chứng PDF"]')!;
    expect(closeBtn.className).toContain('ash-btn');
    expect(closeBtn.className).toContain('min-h-touch');
    expect(closeBtn.className).toContain('min-w-12');
    expect(closeBtn.dataset.variant).toBe('ghost');
    expect(closeBtn.dataset.size).toBe('icon');

    await act(async () => {
      openLibBtn.click();
    });
    expect(onOpenInLibrary).toHaveBeenCalledWith(MOCK_BOOK.id, 4, 'hl-9');

    // Nhánh lỗi tải sách -> hiện nút Thử lại chuẩn .ash-btn secondary.
    mockedApi.libraryGetBook.mockRejectedValueOnce(new Error('Không đọc được PDF'));
    await act(async () => {
      root!.render(
        <MobileEvidenceSheet
          isOpen
          target={{ bookId: 'book-missing', bookTitle: 'Thiếu sách', pageIndex: 1, seq: 2 }}
          books={[]}
          onClose={onClose}
          onOpenInLibrary={onOpenInLibrary}
        />,
      );
      await Promise.resolve();
    });

    const retryBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.trim() === 'Thử lại',
    )!;
    expect(retryBtn).not.toBeNull();
    expect(retryBtn.className).toContain('ash-btn');
    expect(retryBtn.className).toContain('min-h-touch');
    expect(retryBtn.dataset.variant).toBe('secondary');

    for (const btn of Array.from(container!.querySelectorAll<HTMLButtonElement>('button'))) {
      expect(btn.className).not.toMatch(/disabled:opacity-|min-h-12|min-h-\[48px\]|\bmd:(?:min-)?h-/);
    }

    await act(async () => {
      retryBtn.click();
    });
    expect(mockedApi.libraryGetBook).toHaveBeenCalledTimes(2);
  });

  it('hiện thông báo ngắn khi mở trang gần đúng và ẩn khi trang chính xác', async () => {
    const onClose = vi.fn();

    await act(async () => {
      root!.render(
        <MobileEvidenceSheet
          isOpen
          target={{
            bookId: MOCK_BOOK.id,
            bookTitle: MOCK_BOOK.title,
            pageIndex: 14,
            seq: 1,
            pageNotice: 'Trang gần đúng — chưa xác nhận được trang in 1740 trong PDF.',
          }}
          books={[MOCK_BOOK]}
          onClose={onClose}
        />,
      );
    });

    const notice = container!.querySelector('[role="status"]');
    expect(notice?.textContent).toContain('Trang gần đúng');
    expect(notice?.textContent).toContain('1740');

    await act(async () => {
      root!.render(
        <MobileEvidenceSheet
          isOpen
          target={{ bookId: MOCK_BOOK.id, bookTitle: MOCK_BOOK.title, pageIndex: 14, seq: 2 }}
          books={[MOCK_BOOK]}
          onClose={onClose}
        />,
      );
    });
    expect(container!.querySelector('[role="status"]')).toBeNull();
  });
});
