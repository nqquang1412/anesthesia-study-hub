import { act, Profiler, useState } from 'react';
import { beginStoreRestore } from '../../lib/storeGeneration';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    spikeGetRuntimeInfo: vi.fn(),
    libraryListBooks: vi.fn(),
    libraryGetToc: vi.fn(),
    libraryUpdateBookMetadata: vi.fn(),
    libraryDeleteBook: vi.fn(),
    libraryUpdateBookmark: vi.fn(),
    libraryOpenBook: vi.fn(),
    libraryCloseBook: vi.fn(),
    libraryGetPageMetricsWindow: vi.fn(),
    libraryGetPageTextLayout: vi.fn(),
    libraryPrefetchPages: vi.fn(),
    libraryListHighlights: vi.fn(),
    libraryCreateHighlight: vi.fn(),
    libraryUpdateHighlight: vi.fn(),
    libraryDeleteHighlight: vi.fn(),
    librarySuggestTermTags: vi.fn(),
    libraryOpenExternalUrl: vi.fn(),
    libraryListBookmarks: vi.fn(),
    libraryCreateBookmark: vi.fn(),
    libraryDeleteBookmark: vi.fn(),
    libraryResolvePrintedPage: vi.fn(),
    librarySaveReadingPosition: vi.fn(),
    libraryBeginBookSearch: vi.fn(),
    libraryCancelBookSearch: vi.fn(),
    librarySearchBookBatch: vi.fn(),
  },
}));

import { ashApi, type LibraryBook, type LibraryHighlight, type PdfPageMetrics } from '../../lib/tauriApi';
import { LibraryView } from './LibraryView';
import { PdfAnnotationSidebar } from './PdfAnnotationSidebar';
import { readSourceCss } from '../../styles/testCss';
import { PdfReaderPane, type PdfHighlightClozeTarget } from './PdfReaderPane';
import { usePdfAnnotations } from './usePdfAnnotations';
import { searchScrollOffset } from './usePdfViewportScroll';

const mockedApi = vi.mocked(ashApi);

const TEST_BOOK: LibraryBook = {
  id: '22222222-2222-4222-8222-222222222222',
  title: "Miller's Anesthesia, 9th ed.",
  authors: 'Michael A. Gropper',
  citationAliases: ['Millers', 'Miller'],
  pageLabelOffset: 0,
  fileRelPath: 'library/books/22222222-2222-4222-8222-222222222222.pdf',
  fileSha256: 'b'.repeat(64),
  pageCount: 10,
  fileSizeBytes: 1024 * 1024,
  lastOpenedMs: 1000,
  createdMs: 1000,
  updatedMs: 1000,
};

function makeMetrics(pageCount: number): PdfPageMetrics[] {
  return Array.from({ length: pageCount }, (_, i) => ({
    pageIndex: i,
    widthPt: 612,
    heightPt: 792,
    label: String(i + 1),
  }));
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  vi.clearAllMocks();

  mockedApi.spikeGetRuntimeInfo.mockResolvedValue({
    platform: 'windows',
    dataRoot: 'd:\\Dev\\anesthesia-study-hub-rs\\data',
    booksDir: 'd:\\Dev\\anesthesia-study-hub-rs\\data\\library\\books',
    maxCacheBytes: 96 * 1024 * 1024,
    maxOpenDocs: 2,
  });
  mockedApi.libraryListBooks.mockResolvedValue([TEST_BOOK]);
  mockedApi.libraryGetToc.mockResolvedValue([]);
  mockedApi.libraryOpenBook.mockResolvedValue({
    book: TEST_BOOK,
    metadata: {
      bookId: TEST_BOOK.id,
      pageCount: 10,
      firstPageWidthPt: 612,
      firstPageHeightPt: 792,
      title: TEST_BOOK.title,
      author: TEST_BOOK.authors,
      openMs: 12,
    },
    position: null,
  });
  mockedApi.libraryGetPageMetricsWindow.mockImplementation(async (_bookId, startPage, count) =>
    makeMetrics(10).slice(startPage, startPage + count),
  );
  mockedApi.libraryGetPageTextLayout.mockImplementation(async (_bookId, pageIndex) => ({
    page_index: pageIndex,
    width_pt: 612,
    height_pt: 792,
    spans: [
      {
        text: pageIndex === 3 ? 'Propofol' : `Trang${pageIndex + 1}`,
        x: 0.1,
        y: 0.2,
        w: 0.15,
        h: 0.03,
      },
    ],
  }));
  mockedApi.libraryPrefetchPages.mockResolvedValue(undefined);
  mockedApi.libraryListHighlights.mockResolvedValue([]);
  mockedApi.libraryListBookmarks.mockResolvedValue([]);
  mockedApi.librarySuggestTermTags.mockResolvedValue(['Propofol']);
  mockedApi.libraryOpenExternalUrl.mockResolvedValue(undefined);
  mockedApi.libraryResolvePrintedPage.mockResolvedValue(null);
  mockedApi.librarySaveReadingPosition.mockImplementation(
    async (bookId, pageIndex, scrollOffsetPermille, zoomPermille) => ({
      bookId,
      pageIndex,
      scrollOffsetPermille,
      zoomPermille,
      updatedMs: 2000,
    }),
  );
  mockedApi.libraryBeginBookSearch.mockResolvedValue(1);
  mockedApi.libraryCancelBookSearch.mockResolvedValue(2);
  mockedApi.librarySearchBookBatch.mockResolvedValue({
    query: 'Propofol',
    scannedPages: 10,
    nextPageIndex: null,
    done: true,
    cancelled: false,
    hits: [
      {
        pageIndex: 3,
        pageLabel: '4',
        snippet: '...induction with Propofol 2 mg/kg...',
        rects: [{ x: 0.1, y: 0.2, w: 0.15, h: 0.03 }],
      },
    ],
  });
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
  vi.useRealTimers();
});

describe('PdfReaderPane', () => {
  it('nhả sách khi rời trình đọc và đợi đóng xong trước khi mở lại cùng sách', async () => {
    let finishClose!: () => void;
    mockedApi.libraryCloseBook.mockImplementationOnce(
      () => new Promise<void>(resolve => { finishClose = resolve; }),
    );
    await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} />); });
    await act(async () => { root!.render(null); });
    expect(mockedApi.libraryCloseBook).toHaveBeenCalledWith(TEST_BOOK.id);
    await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} />); });
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledTimes(1);
    await act(async () => { finishClose(); });
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledTimes(2);
  });

  it('để Bàn học quản lý việc đóng trình đọc thu gọn', async () => {
    await act(async () => { root!.render(<PdfReaderPane compact book={TEST_BOOK} />); });
    await act(async () => { root!.render(null); });
    expect(mockedApi.libraryCloseBook).not.toHaveBeenCalled();
  });

  it('mounts_only_visible_plus_minus_one_pages_in_virtualized_window', async () => {
    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
    });

    const mountedCanvases = Array.from(container!.querySelectorAll('[data-page-canvas]'));
    expect(mountedCanvases.length).toBeLessThanOrEqual(3);
    expect(mountedCanvases.map((el) => Number(el.getAttribute('data-page-canvas')))).toEqual([0, 1]);

    // Page 9 must remain an unmounted height placeholder, not a mounted PdfPageCanvas
    expect(container!.querySelector('[data-page-canvas="9"]')).toBeNull();
    expect(container!.querySelector('[data-page-placeholder="9"]')).not.toBeNull();
  });

  it('ưu tiên trang đích, giữ ảnh lân cận khi zoom và không tải trước trùng qua IPC', async () => {
    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={5} />);
    });
    const images = (index: number) =>
      Array.from(container!.querySelectorAll<HTMLImageElement>(`[data-page-canvas="${index}"] img`));
    expect(images(4)).toHaveLength(0);
    expect(images(6)).toHaveLength(0);
    await act(async () => { images(5)[0].dispatchEvent(new Event('load')); });
    expect(images(4)).toHaveLength(1);
    expect(images(6)).toHaveLength(1);
    const previous = images(4)[0];
    await act(async () => {
      previous.dispatchEvent(new Event('load'));
      images(6)[0].dispatchEvent(new Event('load'));
    });
    await act(async () => { container!.querySelector<HTMLButtonElement>('[data-zoom-preset="2000"]')!.click(); });
    const tiles = images(5);
    expect(tiles).toHaveLength(4);
    await act(async () => {
      for (const tile of tiles.slice(0, 3)) tile.dispatchEvent(new Event('load'));
    });
    expect(images(4)[0]).toBe(previous);
    expect(images(6)).toHaveLength(1);
    await act(async () => { tiles[3].dispatchEvent(new Event('error')); });
    expect(images(4)).toHaveLength(4);
    expect(images(6)).toHaveLength(4);
    expect(mockedApi.libraryPrefetchPages).not.toHaveBeenCalled();
  });

  it('đổi đích khi chưa tải xong không chờ ảnh cũ hoặc nhận nhầm sự kiện tải muộn', async () => {
    await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={2} />); });
    const raster = (page: number) => container!.querySelector(`[data-page-canvas="${page}"] img`);
    const first = raster(2)!;
    await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={7} />); });
    expect(raster(7)).toBeTruthy();
    await act(async () => { first.dispatchEvent(new Event('load')); });
    expect(raster(6)).toBeNull();
    await act(async () => { raster(7)!.dispatchEvent(new Event('load')); });
    expect(raster(6)).toBeTruthy();
  });

  describe('đổi khổ trang khi số đo PDF về muộn', () => {
    async function openPending() {
      let release!: (items: PdfPageMetrics[]) => void;
      mockedApi.libraryGetPageMetricsWindow.mockImplementationOnce(
        () => new Promise<PdfPageMetrics[]>(resolve => { release = resolve; }),
      );
      await act(async () => {
        root!.render(<PdfReaderPane compact book={TEST_BOOK} jumpToPage={6} jumpSeq={1} />);
      });
      const view = container!.querySelector<HTMLElement>('.ash-paper-surface')!;
      const height = (i: number) => parseFloat(
        (view.firstElementChild!.children[i] as HTMLElement).style.height,
      );
      const top = (i: number) => Array.from({ length: i }, (_, n) => height(n) + 16)
        .reduce((sum, h) => sum + h, 0);
      expect(view.scrollTop).toBe(top(6));
      const measure = async () => {
        const sizes = makeMetrics(10).map(m => m.pageIndex % 2 ? { ...m, heightPt: 1188 } : m);
        await act(async () => { release(sizes); });
      };
      return { view, measure, height, top };
    }

    it('đưa ảnh trang trích dẫn vào khung cả khi không có vùng khớp', async () => {
      const { view, measure, top } = await openPending();
      const initial = view.scrollTop;
      await measure();
      expect(top(6)).toBeGreaterThan(initial);
      expect(view.scrollTop).toBe(top(6));
      await act(async () => { view.dispatchEvent(new Event('scroll')); });
      // Unmount sẽ ghi ngay nếu sự kiện tự neo vô tình đánh dấu vị trí là bẩn.
      await act(async () => { root!.render(null); });
      expect(mockedApi.librarySaveReadingPosition).not.toHaveBeenCalled();
    });

    it('cho phép đặt tiêu điểm để cuộn bằng phím trong khung trích dẫn', async () => {
      const { view, measure } = await openPending();
      expect(view.tabIndex).toBe(0);
      expect(view.getAttribute('aria-label')).toContain(TEST_BOOK.title);
      view.focus();
      await measure();
      expect(document.activeElement).toBe(view);
    });

    it('ưu tiên đích mới thay vì kéo về trích dẫn cũ', async () => {
      const { view, measure, top } = await openPending();
      await act(async () => {
        root!.render(<PdfReaderPane compact book={TEST_BOOK} jumpToPage={4} jumpSeq={2} />);
      });
      await measure();
      expect(view.scrollTop).toBe(top(4));
    });

    it('giữ vị trí cuộn mới trong trang đã đổi chiều cao', async () => {
      const { view, measure, top, height } = await openPending();
      // Cuộn tay đo từ đỉnh thật của trang, gồm 12 px đệm trên của khung.
      const halfway = () => 12 + top(7) + height(7) / 2;
      await act(async () => {
        view.dispatchEvent(new WheelEvent('wheel', { deltaY: 630 }));
        view.scrollTop = halfway();
        view.dispatchEvent(new Event('scroll'));
      });
      await measure();
      expect(Math.abs(view.scrollTop - halfway())).toBeLessThanOrEqual(1);
    });

    it('đổi zoom khi số đo chưa về không làm mất trang đang đọc', async () => {
      const { view, measure, top } = await openPending();
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[aria-label="Phóng to trang"]')!.click();
      });
      expect(container!.querySelector('section')?.dataset.scalePermille).toBe('1250');
      await measure();
      expect(view.scrollTop).toBe(top(6));
    });

    it('giữ vị trí khớp trên trang kể cả sau khi thay đổi kích thước', async () => {
      const { view, measure, top, height } = await openPending();
      await act(async () => {
        root!.render(<PdfReaderPane compact book={TEST_BOOK} jumpToPage={5} jumpSeq={2}
          matchRects={[{ x: 0.1, y: 0.495, w: 0.1, h: 0.05 }]} />);
      });
      await measure();
      expect(view.scrollTop).toBe(top(5) + Math.round(height(5) * 0.4));
    });
  });

  it('cho phép Tab vào chính vùng cuộn và đọc tên tài liệu', async () => {
    await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} />); });
    const viewport = container!.querySelector<HTMLElement>('.ash-paper-surface')!;
    expect(viewport.getAttribute('role')).toBe('region');
    expect(viewport.getAttribute('aria-label')).toBe(`Nội dung PDF: ${TEST_BOOK.title}`);
    expect(viewport.tabIndex).toBe(0);
    viewport.focus();
    expect(document.activeElement).toBe(viewport);
  });

  it.each(['Escape', 'Đóng'])('trả tiêu điểm về Tìm sau %s, không tìm lại hay đổi vị trí', async (action) => {
    await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} />); });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }));
    });
    const input = container!.querySelector<HTMLInputElement>('[data-testid="pdf-search-input"]')!;
    input.focus();
    const query = action === 'Escape' ? 'không có' : 'Propofol';
    if (action === 'Escape') {
      mockedApi.librarySearchBookBatch.mockResolvedValueOnce({
        query, scannedPages: 10, nextPageIndex: null, done: true, cancelled: false, hits: [],
      });
    }
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(container!.textContent).toContain(action === 'Escape' ? '0 kết quả' : '1 / 1');
    const viewport = container!.querySelector<HTMLElement>('.ash-paper-surface')!;
    const offset = viewport.scrollTop;
    await act(async () => {
      if (action === 'Escape') {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      } else {
        const close = container!.querySelector<HTMLButtonElement>('[aria-label="Đóng thanh tìm kiếm"]')!;
        close.focus();
        close.click();
      }
    });
    expect(input.isConnected).toBe(false);
    expect(document.activeElement).toBe(container!.querySelector('[data-testid="pdf-search-toggle"]'));
    expect(viewport.scrollTop).toBe(offset);
    expect(mockedApi.libraryBeginBookSearch).toHaveBeenCalledTimes(1);
    expect(mockedApi.libraryCancelBookSearch).toHaveBeenCalledTimes(1);
  });

  it('trả tiêu điểm về nội dung khi Tìm nằm trong menu đã đóng', async () => {
    const measure = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 360, 48));
    try {
      await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} />); });
      const trigger = container!.querySelector('[data-testid="pdf-search-toggle"]')!;
      expect(trigger.closest('dialog:not([open])')).not.toBeNull();
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }));
      });
      const input = container!.querySelector<HTMLInputElement>('[data-testid="pdf-search-input"]')!;
      input.focus();
      await act(async () => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(document.activeElement).toBe(container!.querySelector('.ash-paper-surface'));
    } finally {
      measure.mockRestore();
    }
  });

  it('không kéo tiêu điểm về trình đọc khi người dùng đã chuyển đi', async () => {
    await act(async () => { root!.render(<><PdfReaderPane book={TEST_BOOK} /><button id="outside">Khác</button></>); });
    const toggle = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-search-toggle"]')!;
    await act(async () => { toggle.click(); });
    const outside = container!.querySelector<HTMLButtonElement>('#outside')!;
    outside.focus();
    await act(async () => {
      outside.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(container!.querySelector('[data-testid="pdf-search-input"]')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('opens_ctrl_f_search_guards_ime_composition_and_runs_batched_wrap_around_search', async () => {
    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={5} />);
    });

    mockedApi.librarySearchBookBatch
      .mockResolvedValueOnce({
        query: 'Propofol',
        scannedPages: 5,
        nextPageIndex: null,
        done: true,
        cancelled: false,
        hits: [],
      })
      .mockResolvedValueOnce({
        query: 'Propofol',
        scannedPages: 5,
        nextPageIndex: 5,
        done: false,
        cancelled: false,
        hits: [
          {
            pageIndex: 3,
            pageLabel: '4',
            snippet: '...induction with Propofol 2 mg/kg...',
            rects: [{ x: 0.1, y: 0.2, w: 0.15, h: 0.03 }],
          },
        ],
      });

    // Open in-book search with Ctrl+F
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });

    const searchInput = container!.querySelector('input[data-testid="pdf-search-input"]') as HTMLInputElement;
    expect(searchInput).not.toBeNull();

    // During IME composition (Telex/VNI), single-key shortcuts and Escape must NOT fire
    await act(async () => {
      searchInput.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    });
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }));
    });

    expect(container!.querySelector('input[data-testid="pdf-search-input"]')).not.toBeNull();
    expect(mockedApi.libraryCreateBookmark).not.toHaveBeenCalled();

    await act(async () => {
      searchInput.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });

    // Type query "Propofol" and submit search
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(searchInput, 'Propofol');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const searchForm = searchInput.closest('form') as HTMLFormElement;
    await act(async () => {
      searchForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(mockedApi.libraryBeginBookSearch).toHaveBeenCalledTimes(1);
    expect(mockedApi.librarySearchBookBatch).toHaveBeenNthCalledWith(
      1,
      TEST_BOOK.id,
      'Propofol',
      5,
      15,
      1,
    );
    expect(mockedApi.librarySearchBookBatch).toHaveBeenNthCalledWith(
      2,
      TEST_BOOK.id,
      'Propofol',
      0,
      5,
      1,
    );
    expect(container!.textContent).toContain('induction with Propofol 2 mg/kg');
    expect(container!.textContent).toContain('1 / 1');

    // Escape when not composing closes search and cancels active sequence
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(mockedApi.libraryCancelBookSearch).toHaveBeenCalled();
    expect(container!.querySelector('input[data-testid="pdf-search-input"]')).toBeNull();
  });

  it('zooms only with two fingers and ignores cancelled gestures and shortcuts while typing', async () => {
    await act(async () => { root!.render(<PdfReaderPane compact book={TEST_BOOK} jumpToPage={0} />); });
    const surface = container!.querySelector('.ash-paper-surface')!;
    const scale = () => container!.querySelector('section')?.dataset.scalePermille;
    const touch = (type: string, ...xs: number[]) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'touches', { value: xs.map(clientX => ({ clientX, clientY: 42 })) });
      surface.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await act(async () => {
      expect(touch('touchstart', 10)).toBe(false);
      expect(touch('touchstart', 10, 110)).toBe(true);
      touch('touchmove', 10, 160);
    });
    expect(scale()).toBe('1500');
    await act(async () => {
      touch('touchcancel');
      touch('touchmove', 10, 210);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '+', ctrlKey: true, repeat: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '+', ctrlKey: true, keyCode: 229 }));
      container!.querySelector('select')!.focus();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '0', ctrlKey: true }));
    });
    expect(scale()).toBe('1500');
  });

  it('mở công cụ PDF bằng phím, chặn phím nền và trả focus khi đóng', async () => {
    await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} />); });
    const trigger = container!.querySelector<HTMLButtonElement>('[aria-label="Thêm công cụ PDF"]')!;
    await act(async () => { trigger.focus(); trigger.click(); });
    const modal = container!.querySelector<HTMLDialogElement>('dialog.pdf-more[open]')!;
    expect(modal.querySelector('[data-testid="pdf-undo-btn"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }));
    });
    expect(container!.querySelector('[data-testid="pdf-search-input"]')).toBeNull();
    await act(async () => { modal.querySelector<HTMLButtonElement>('[data-initial-focus]')!.click(); });
    expect(modal.open).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('giữ chữ “Đã đánh dấu” trong tên nút chỉnh sửa dấu trang ở menu Thêm', async () => {
    mockedApi.libraryListBookmarks.mockResolvedValueOnce([
      { id: 'bm-1', bookId: TEST_BOOK.id, pageIndex: 0, label: 'Trang 1', createdMs: 1, updatedMs: 1 },
    ]);
    await act(async () => { root!.render(<PdfReaderPane compact book={TEST_BOOK} />); });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('button[aria-label="Thêm công cụ PDF"]')!.click();
    });
    const bookmark = container!.querySelector('dialog.pdf-more[open] button[data-testid="pdf-more-bookmark-btn"]')!;
    expect(bookmark.textContent).toBe('Đã đánh dấu');
    expect(bookmark.getAttribute('aria-label')).toBe('Đã đánh dấu, chỉnh sửa dấu trang');
  });

  it('khung tra cứu cho phép đổi trang và zoom, chặn sửa bằng nút và phím tắt', async () => {
    const ref = { current: null as { dismissSearch: () => boolean } | null };
    await act(async () => {
      root!.render(<PdfReaderPane compact book={TEST_BOOK} evidenceRef={ref} jumpToPage={0} />);
    });
    const reader = container!.querySelector<HTMLElement>('[data-evidence]')!;
    expect(reader.querySelector('.oc-create, [data-testid=pdf-undo-btn], [aria-label="Đánh dấu trang này"]')).toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b' }));
      reader.querySelector<HTMLButtonElement>('[aria-label="Phóng to trang"]')!.click();
    });
    expect(reader.dataset.scalePermille).toBe('1250');
    expect(reader.querySelector('.pdf-bookmark-form')).toBeNull();
    await act(async () => reader.querySelector<HTMLButtonElement>('[data-testid=pdf-search-toggle]')!.click());
    expect(reader.querySelector('[data-testid=pdf-search-input]')).toBeTruthy();
    await act(async () => { expect(ref.current?.dismissSearch()).toBe(true); });
    expect(reader.querySelector('[data-testid=pdf-search-input]')).toBeNull();
    expect(ref.current?.dismissSearch()).toBe(false);
  });

  it('keeps the toolbar outside the paper viewport and supports narrow zoom controls', async () => {
    await act(async () => {
      root!.render(<PdfReaderPane compact book={TEST_BOOK} jumpToPage={0} />);
    });
    const zoom = container!.querySelector<HTMLSelectElement>('select[aria-label="Tỷ lệ thu phóng PDF"]')!;
    expect(zoom.closest('.ash-paper-surface')).toBeNull();
    expect(container!.querySelector('.ash-paper-surface [data-page-canvas="0"]')).not.toBeNull();
    expect(zoom.value).toBe('1000');
    await act(async () => {
      zoom.focus();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });
    expect(container!.querySelector('[data-testid="pdf-search-input"]')).toBeNull();
    for (const scale of ['500', '1250', '2000', '3000', '1000']) {
      await act(async () => {
        zoom.value = scale;
        zoom.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(container!.querySelector('section')?.dataset.scalePermille).toBe(scale);
      expect(zoom.value).toBe(scale);
    }
  });

  it('switches_to_2x2_quad_tiles_when_scale_permille_is_2000', async () => {
    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
    });

    const pageZeroBefore = container!.querySelector('[data-page-canvas="0"]')!;
    const imgsBefore = Array.from(pageZeroBefore.querySelectorAll('img'));
    expect(imgsBefore).toHaveLength(1);
    expect(imgsBefore[0].getAttribute('src')).toBe(
      `https://ashpdf.localhost/render/${TEST_BOOK.id}/0?scale=1000`,
    );

    const zoom200Btn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.getAttribute('data-zoom-preset') === '2000',
    ) as HTMLButtonElement;
    expect(zoom200Btn).toBeDefined();

    await act(async () => {
      zoom200Btn.click();
    });

    const pageZeroAfter = container!.querySelector('[data-page-canvas="0"]')!;
    const imgsAfter = Array.from(pageZeroAfter.querySelectorAll('img'));
    expect(imgsAfter).toHaveLength(4);
    expect(imgsAfter.map((img) => img.getAttribute('src'))).toEqual([
      `https://ashpdf.localhost/render/${TEST_BOOK.id}/0?scale=2000&tile=0_0`,
      `https://ashpdf.localhost/render/${TEST_BOOK.id}/0?scale=2000&tile=0_1`,
      `https://ashpdf.localhost/render/${TEST_BOOK.id}/0?scale=2000&tile=1_0`,
      `https://ashpdf.localhost/render/${TEST_BOOK.id}/0?scale=2000&tile=1_1`,
    ]);
  });

  describe('đưa kết quả tìm vào vùng đọc (#286)', () => {
    it('cuộn tối thiểu theo từng trục, ưu tiên mảnh đầu nếu khung bao quá lớn', () => {
      expect(searchScrollOffset(35, 390, [[80, 190]])).toBe(35);
      expect(searchScrollOffset(0, 390, [[290, 350], [370, 440.5]])).toBe(51);
      expect(searchScrollOffset(300, 390, [[250.5, 350], [200.5, 230]])).toBe(200);
      expect(searchScrollOffset(0, 390, [[630, 700], [30, 100]])).toBe(310);
      expect(searchScrollOffset(0, 390, [[50, 120], [630, 700]])).toBe(50);
    });

    async function searchPending(split = false) {
      let release!: (items: PdfPageMetrics[]) => void;
      mockedApi.libraryGetPageMetricsWindow.mockImplementationOnce(
        () => new Promise(resolve => { release = resolve; }),
      );
      const hit = (pageIndex: number, x: number, y: number) => ({
        pageIndex, pageLabel: null, snippet: 'đường thở', rects: [{ x, y, w: 0.1, h: 0.02 }],
      });
      const hits = [hit(2, 0.01, 0.01), hit(2, 0.85, 0.48), hit(6, 0.8, 0.94)];
      hits[2].rects.push({ x: 0.7, y: 0.97, w: 0.1, h: 0.02 });
      if (split) hits[2].rects[1] = { x: 0.01, y: 0.01, w: 0.1, h: 0.02 };
      mockedApi.librarySearchBookBatch.mockResolvedValueOnce({
        query: 'đường thở', scannedPages: 10, nextPageIndex: null, done: true, cancelled: false, hits,
      });
      await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} />); });
      const view = container!.querySelector<HTMLElement>('.ash-paper-surface')!;
      const page = (i: number) => view.firstElementChild!.children[i] as HTMLElement;
      const height = (i: number) => parseFloat(page(i).style.height);
      const top = (i: number) => Array.from({ length: i }, (_, n) => height(n) + 16)
        .reduce((sum, h) => sum + h, 12);
      Object.defineProperties(view, {
        clientHeight: { value: 300, configurable: true }, clientWidth: { value: 400 },
        scrollWidth: { get: () => parseFloat(page(0).style.width) },
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-zoom-preset="2000"]')!.click();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true }));
      });
      const input = container!.querySelector<HTMLInputElement>('[data-testid="pdf-search-input"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'đường thở');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const submit = () => act(async () => {
        input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      const measure = () => act(async () => {
        release(makeMetrics(10).map(m => m.pageIndex === 3 || m.pageIndex === 6 ? { ...m, heightPt: 1300 } : m));
      });
      const expectVisible = (index: number, firstOnly = false) => {
        const { pageIndex, rects } = hits[index];
        for (const r of firstOnly ? rects.slice(0, 1) : rects) {
          const y = (fraction: number) => top(pageIndex) + fraction * height(pageIndex) - view.scrollTop;
          const x = (fraction: number) => fraction * view.scrollWidth - view.scrollLeft;
          expect(y(r.y)).toBeGreaterThanOrEqual(0);
          expect(y(r.y + r.h)).toBeLessThanOrEqual(view.clientHeight);
          expect(x(r.x)).toBeGreaterThanOrEqual(0);
          expect(x(r.x + r.w)).toBeLessThanOrEqual(view.clientWidth);
        }
        expect(view.querySelectorAll('.is-current-hit')).toHaveLength(rects.length);
      };
      return { view, submit, measure, expectVisible, top };
    }

    it('giữ trọn mảnh đầu khi hai mảnh ở hai cột cách nhau quá xa', async () => {
      const { submit, expectVisible } = await searchPending(true);
      await submit();
      await submit();
      await submit();
      expectVisible(2, true);
    });

    it('cuộn bù khi bàn phím chỉ đổi chiều cao, trừ khi đã cuộn tay', async () => {
      const { view, submit, expectVisible } = await searchPending();
      await submit();
      await submit();
      const resize = (height: number) => act(async () => {
        Object.defineProperty(view, 'clientHeight', { value: height });
        window.dispatchEvent(new Event('resize'));
      });
      await resize(100);
      expectVisible(1);
      await act(async () => {
        view.scrollTop -= 200;
        view.dispatchEvent(new Event('scroll'));
      });
      const manual = view.scrollTop;
      await resize(80);
      expect(view.scrollTop).toBe(manual);
    });

    it('giữ kết quả khi đổi zoom và ngừng bám khi đóng thanh tìm', async () => {
      const { view, submit, measure, expectVisible } = await searchPending();
      await submit();
      await submit();
      await submit();
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[aria-label="Phóng to trang"]')!.click();
      });
      expectVisible(2);
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[aria-label="Đóng thanh tìm kiếm"]')!.click();
      });
      const closed = view.scrollTop;
      await measure();
      expect(view.scrollTop).toBe(closed);
    });

    it('Enter tới đầu, giữa cùng trang và cuối trang ảo, kể cả khi đổi khổ muộn', async () => {
      const { submit, measure, expectVisible } = await searchPending();
      await submit();
      expectVisible(0);
      await submit();
      expectVisible(1);
      await submit();
      expectVisible(2);
      await measure();
      expectVisible(2);
      await act(async () => { container!.querySelector<HTMLButtonElement>('[aria-label="Kết quả trước"]')!.click(); });
      expectVisible(1);
    });

    it('để người đọc cuộn sang chỗ khác trước khi biết khổ thật', async () => {
      const { view, submit, measure, expectVisible, top } = await searchPending();
      await submit();
      await submit();
      await submit();
      expectVisible(2);
      await act(async () => {
        view.scrollTop = top(5);
        view.scrollLeft = 23;
        view.dispatchEvent(new Event('scroll'));
      });
      await measure();
      expect(view.scrollTop).toBe(top(5));
      expect(view.scrollLeft).toBe(23);
    });

    it('không kéo về kết quả khi chỉ cuộn ngang trong lúc chờ', async () => {
      const { view, submit, measure } = await searchPending();
      await submit();
      await submit();
      expect(view.scrollLeft).toBeGreaterThan(100);
      await act(async () => {
        view.scrollLeft = 100;
        view.dispatchEvent(new Event('scroll'));
      });
      await measure();
      expect(view.scrollLeft).toBe(100);
    });

    it('nhảy tới đầu trang mới thay thế đích tìm trong lúc chờ', async () => {
      const { view, submit, measure, top } = await searchPending();
      await submit();
      await submit();
      await act(async () => {
        root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={4} jumpSeq={1} />);
      });
      await measure();
      expect(view.scrollTop).toBe(top(4) - 12);
    });
  });

  it('báo vị trí, tổng và trang của kết quả tìm một lần, không báo khi đang gõ (#288)', async () => {
    vi.useFakeTimers();
    const hit = (pageIndex: number) => ({
      pageIndex, pageLabel: null, snippet: `đoạn ${pageIndex}`, rects: [{ x: 0.1, y: 0.2, w: 0.15, h: 0.03 }],
    });
    mockedApi.librarySearchBookBatch.mockImplementation(async (_bookId, query, start, count) => ({
      query, scannedPages: count, nextPageIndex: null, done: true, cancelled: false,
      hits: query === 'không có' ? [] : [4, 6].filter(p => p >= start && p < start + count).map(hit),
    }));
    await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />); });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });
    const input = container!.querySelector<HTMLInputElement>('[data-testid="pdf-search-input"]')!;
    const region = container!.querySelector<HTMLElement>('[data-testid="pdf-search-spoken"]')!;
    expect(region.getAttribute('role')).toBe('status');
    const heard: string[] = [];
    const wait = async (ms: number) => {
      for (let t = 0; t < ms; t += 50) {
        await act(async () => { await vi.advanceTimersByTimeAsync(50); });
        const text = region.textContent!;
        if (text && text !== heard.at(-1)) heard.push(text);
      }
    };
    const type = async (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submit = () => act(async () => {
      input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    // Gõ chậm hơn nhịp tìm: có kết quả trung gian nhưng chưa ngừng gõ nên không báo.
    await type('đường');
    await wait(500);
    expect(container!.textContent).toContain('1 / 2');
    await type('đường thở');
    await wait(500);
    expect(heard).toEqual([]);
    await wait(500);
    expect(heard).toEqual(['Kết quả 1 trên 2, trang 5']);
    await submit();
    await wait(600);
    expect(heard).toEqual(['Kết quả 1 trên 2, trang 5', 'Kết quả 2 trên 2, trang 7']);
    await wait(3500);
    expect(region.textContent).toBe('');
    await type('không có');
    await wait(1000);
    expect(heard.at(-1)).toBe('0 kết quả');
    expect(heard).toHaveLength(3);
    expect(container!.querySelector('[data-testid="pdf-search-spoken"]')).toBe(region);
  });

  describe('thứ tự lệnh tìm và hủy (#290)', () => {
    // Backend như library/search.rs: begin và cancel cùng tăng một bộ đếm, lô mang số cũ bị hủy.
    // Lệnh cancel tới chậm hơn begin gửi sau nó, như IPC trên Windows.
    function backend(cancelDelay = 60) {
      vi.useFakeTimers();
      let seq = 0;
      const after = (ms: number) => new Promise<void>((ok) => { setTimeout(ok, ms); });
      mockedApi.libraryBeginBookSearch.mockImplementation(async () => { await after(5); return ++seq; });
      mockedApi.libraryCancelBookSearch.mockImplementation(async () => { await after(cancelDelay); return ++seq; });
      mockedApi.librarySearchBookBatch.mockImplementation(async (_book, query, start, count, mine) => {
        for (let t = 0; t < 10; t += 1) {
          if (mine !== seq) return { query, scannedPages: t, nextPageIndex: start, done: false, cancelled: true, hits: [] };
          await after(10);
        }
        return {
          query, scannedPages: count, nextPageIndex: null, done: true, cancelled: false,
          hits: query === 'không có' ? [] : [4, 6].filter((p) => p >= start && p < start + count).map((pageIndex) => ({
            pageIndex, pageLabel: null, snippet: `đoạn ${query}`, rects: [{ x: 0.1, y: 0.2, w: 0.15, h: 0.03 }],
          })),
        };
      });
    }
    const input = () => container!.querySelector<HTMLInputElement>('[data-testid="pdf-search-input"]')!;
    const shown = () => container!.querySelector('.pdf-search-bar')!.textContent!;
    const openSearch = () => act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });
    const type = (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
      input().dispatchEvent(new Event('input', { bubbles: true }));
    });
    const enter = () => act(async () => {
      input().form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    /** Chờ và trả về mọi trạng thái đã hiện trong lúc chờ. */
    const watch = async (ms: number) => {
      const seen: string[] = [];
      for (let t = 0; t < ms; t += 5) {
        await act(async () => { await vi.advanceTimersByTimeAsync(5); });
        if (seen.at(-1) !== shown()) seen.push(shown());
      }
      return seen;
    };
    const start = async () => {
      await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />); });
      await openSearch();
    };

    it.each([0, 100, 295, 300, 305, 350])('Enter sau khi gõ %i ms ra đủ kết quả, không hiện 0 kết quả', async (gap) => {
      backend();
      await start();
      await type('đường thở');
      const seen = gap ? await watch(gap) : [];
      await enter();
      seen.push(...await watch(1000));
      expect(seen.join(' | ')).not.toContain('0 kết quả');
      expect(shown()).toContain('1 / 2');
      expect(mockedApi.libraryBeginBookSearch).toHaveBeenCalledTimes(1);
    });

    it('đổi từ khóa khi đang quét chỉ ra kết quả của từ mới', async () => {
      backend();
      await start();
      await type('gây mê');
      await watch(330);
      await type('đường thở');
      await enter();
      const seen = (await watch(1000)).join(' | ');
      expect(seen).not.toContain('0 kết quả');
      expect(seen).not.toContain('đoạn gây mê');
      expect(shown()).toContain('đoạn đường thở');
      expect(shown()).toContain('1 / 2');
    });

    it('đóng rồi mở lại ngay, hoặc đổi sách, không hủy nhầm lượt mới', async () => {
      backend();
      await start();
      await type('gây mê');
      await watch(330);
      await act(async () => { container!.querySelector<HTMLButtonElement>('[aria-label="Đóng thanh tìm kiếm"]')!.click(); });
      await openSearch();
      await type('đường thở');
      await enter();
      let seen = (await watch(1000)).join(' | ');
      expect(seen).not.toContain('0 kết quả');
      expect(shown()).toContain('đoạn đường thở');

      await type('gây mê');
      await watch(330);
      await act(async () => { root!.render(<PdfReaderPane key="khac" book={{ ...TEST_BOOK, id: 'sach-khac' }} jumpToPage={0} />); });
      await openSearch();
      await type('đường thở');
      await enter();
      seen = (await watch(1000)).join(' | ');
      expect(seen).not.toContain('0 kết quả');
      expect(seen).not.toContain('đoạn gây mê');
      expect(shown()).toContain('đoạn đường thở');
    });

    it('lượt bị nơi khác hủy hoặc bị lỗi không hiện 0 kết quả, Enter tìm lại được', async () => {
      backend();
      await start();
      mockedApi.librarySearchBookBatch.mockResolvedValueOnce({
        query: 'đường thở', scannedPages: 3, nextPageIndex: 3, done: false, cancelled: true, hits: [],
      });
      await type('đường thở');
      expect((await watch(600)).join(' | ')).not.toContain('0 kết quả');
      mockedApi.librarySearchBookBatch.mockRejectedValueOnce(new Error('đọc lỗi'));
      await enter();
      expect((await watch(300)).join(' | ')).not.toContain('0 kết quả');
      await enter();
      await watch(1000);
      expect(shown()).toContain('1 / 2');
    });

    it('từ không có thật vẫn báo 0 kết quả', async () => {
      backend();
      await start();
      await type('không có');
      await watch(300);
      await enter();
      await watch(1000);
      expect(shown()).toContain('0 kết quả');
    });
  });

  it.each([false, true])('clears completed PDF hits before debounce (IME: %s)', async (ime) => {
    vi.useFakeTimers();
    const result = (query: string) => ({
      query, scannedPages: 10, nextPageIndex: null, done: true, cancelled: false,
      hits: [{
        pageIndex: 0, pageLabel: '1', snippet: `match-${query}`,
        rects: [{ x: 0.1, y: 0.2, w: 0.15, h: 0.03 }],
      }],
    });
    mockedApi.librarySearchBookBatch.mockImplementation(async (_bookId, query) => result(query));

    await act(async () => { root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />); });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });
    const input = container!.querySelector<HTMLInputElement>('[data-testid="pdf-search-input"]')!;
    const prev = container!.querySelector<HTMLButtonElement>('[aria-label="Kết quả trước"]')!;
    const next = container!.querySelector<HTMLButtonElement>('[aria-label="Kết quả tiếp theo"]')!;
    const type = async (value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const wait = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

    await type('alpha');
    await wait(300);
    expect(container!.textContent).toContain('match-alpha');
    expect(container!.querySelector('[data-search-rect="true"]')).not.toBeNull();
    expect(next.disabled).toBe(false);

    if (ime) {
      await act(async () => { input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); });
    }
    await type('beta');
    expect(container!.textContent).not.toContain('match-alpha');
    expect(input.closest('form')!.textContent).not.toContain('1 / 1');
    expect(container!.querySelector('[data-search-rect="true"]')).toBeNull();
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(true);
    // Keep the shared :disabled palette effective when old hits disappear.
    for (const button of [prev, next]) {
      expect(button.style.color).toBe('');
      expect(button.style.backgroundColor).toBe('');
      expect(button.style.borderColor).toBe('');
    }
    if (ime) {
      await wait(600);
      expect(mockedApi.libraryBeginBookSearch).toHaveBeenCalledTimes(1);
      await act(async () => { input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); });
    }
    await wait(299);
    expect(mockedApi.libraryBeginBookSearch).toHaveBeenCalledTimes(1);
    expect(next.disabled).toBe(true);
    await wait(1);
    expect(mockedApi.libraryBeginBookSearch).toHaveBeenCalledTimes(2);
    expect(container!.textContent).toContain('match-beta');
    expect(container!.textContent).not.toContain('match-alpha');
    expect(next.disabled).toBe(false);
  });

  it('cancels_inflight_search_batch_when_query_changes_and_ignores_stale_results', async () => {
    let resolveFirstBatch: ((value: Awaited<ReturnType<typeof ashApi.librarySearchBookBatch>>) => void) | null =
      null;
    mockedApi.libraryBeginBookSearch.mockResolvedValueOnce(10).mockResolvedValueOnce(11);
    mockedApi.librarySearchBookBatch
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirstBatch = resolve;
          }),
      )
      .mockResolvedValueOnce({
        query: 'Ketamine',
        scannedPages: 10,
        nextPageIndex: null,
        done: true,
        cancelled: false,
        hits: [
          {
            pageIndex: 2,
            pageLabel: '3',
            snippet: '...NMDA antagonist Ketamine...',
            rects: [{ x: 0.2, y: 0.3, w: 0.2, h: 0.03 }],
          },
        ],
      });

    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
    });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });

    const searchInput = container!.querySelector('input[data-testid="pdf-search-input"]') as HTMLInputElement;
    const searchForm = searchInput.closest('form') as HTMLFormElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

    // Launch first search
    await act(async () => {
      setter?.call(searchInput, 'Propofol');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      searchForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    // While batch 1 is still pending, user types new query -> must cancel old search immediately
    await act(async () => {
      setter?.call(searchInput, 'Ketamine');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(mockedApi.libraryCancelBookSearch).toHaveBeenCalledTimes(1);

    await act(async () => {
      searchForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    // Now resolve stale batch 1: must be ignored
    await act(async () => {
      resolveFirstBatch?.({
        query: 'Propofol',
        scannedPages: 10,
        nextPageIndex: null,
        done: true,
        cancelled: false,
        hits: [
          {
            pageIndex: 1,
            pageLabel: '2',
            snippet: 'STALE PROPOFOL RESULT',
            rects: [{ x: 0.1, y: 0.1, w: 0.1, h: 0.02 }],
          },
        ],
      });
    });

    expect(container!.textContent).toContain('NMDA antagonist Ketamine');
    expect(container!.textContent).not.toContain('STALE PROPOFOL RESULT');
  });

  it('V11a · Back trước 350 ms vẫn ghi trang vừa chuyển, rồi mới trở lại tủ sách', async () => {
    vi.useFakeTimers();
    await act(async () => root!.render(<LibraryView initialBookId={TEST_BOOK.id} />));
    const input = container!.querySelector<HTMLInputElement>('[aria-label="Nhảy tới số trang hoặc nhãn trang in"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '7');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(mockedApi.librarySaveReadingPosition).not.toHaveBeenCalled();
    await act(async () => {
      expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
    });
    expect(mockedApi.librarySaveReadingPosition).toHaveBeenCalledWith(TEST_BOOK.id, 6, 0, 1000);
    expect(container!.querySelector('[data-testid="library-bookshelf"]')).toBeTruthy();
  });

  it('debounces_reading_position_save_350ms_and_resolves_printed_page_label', async () => {
    vi.useFakeTimers();
    mockedApi.libraryResolvePrintedPage.mockResolvedValueOnce(6);

    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
    });

    const jumpInput = container!.querySelector(
      'input[aria-label="Nhảy tới số trang hoặc nhãn trang in"]',
    ) as HTMLInputElement;
    const jumpForm = jumpInput.closest('form') as HTMLFormElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

    await act(async () => {
      setter?.call(jumpInput, 'vii');
      jumpInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      jumpForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(mockedApi.libraryResolvePrintedPage).toHaveBeenCalledWith(TEST_BOOK.id, 'vii');
    expect(container!.querySelector('[data-page-canvas="6"]')).not.toBeNull();
    expect(mockedApi.librarySaveReadingPosition).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(mockedApi.librarySaveReadingPosition).toHaveBeenCalledWith(TEST_BOOK.id, 6, 0, 1000);
  });

  it('renders_all_five_highlight_colors_and_updates_note_and_tags_on_edit', async () => {
    const colors = ['amber', 'teal', 'emerald', 'cobalt', 'rose'] as const;
    const initialHighlights = colors.map((colorKey, idx) => ({
      id: `hl-${colorKey}`,
      bookId: TEST_BOOK.id,
      pageIndex: 0,
      rects: [{ x: 0.1, y: 0.1 + idx * 0.1, w: 0.3, h: 0.04 }],
      colorKey,
      quotedText: `Quoted ${colorKey}`,
      noteText: `Note ${colorKey}`,
      termTags: [`Tag-${colorKey}`],
      createdMs: 1000,
      updatedMs: 1000,
    }));

    mockedApi.libraryListHighlights.mockResolvedValueOnce(initialHighlights);
    mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({
      ...initialHighlights[0],
      colorKey: 'rose',
      noteText: 'Cập nhật ghi chú gây mê',
      termTags: ['Tag-amber', 'Propofol'],
      updatedMs: 2000,
    });

    await act(async () => {
      root!.render(
        <PdfReaderPane book={TEST_BOOK} jumpToPage={0} activeHighlightId="hl-teal" />,
      );
    });

    for (const colorKey of colors) {
      const rect = container!.querySelector(`[data-highlight-rect="hl-${colorKey}"]`);
      expect(rect).not.toBeNull();
      expect(rect?.classList.contains(`pdf-hl-${colorKey}`)).toBe(true);
    }
    expect(
      container!.querySelector('[data-highlight-rect="hl-teal"]')?.classList.contains('is-active'),
    ).toBe(true);

    // Click margin pin for hl-amber to edit
    const pinBtn = container!.querySelector('[data-highlight-pin="hl-amber"]') as HTMLButtonElement;
    await act(async () => {
      pinBtn.click();
    });
    expect(container!.querySelector('.pdf-scrubber-bar')).not.toBeNull(); // Desktop

    const roseBtn = container!.querySelector('button[data-hl-color="rose"]') as HTMLButtonElement;
    const noteArea = container!.querySelector('textarea[aria-label="Ghi chú lề"]') as HTMLTextAreaElement;
    const saveBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu highlight'),
    ) as HTMLButtonElement;

    await act(async () => {
      roseBtn.click();
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(noteArea, 'Cập nhật ghi chú gây mê');
      noteArea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      saveBtn.click();
    });

    expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledWith('hl-amber', {
      colorKey: 'rose',
      noteText: 'Cập nhật ghi chú gây mê',
      termTags: ['Tag-amber'],
    });
  });

  it('restores_saved_reading_position_scrollTop_and_resets_scrollTop_on_new_book_without_position', async () => {
    const bookA: LibraryBook = { ...TEST_BOOK, id: 'aaaa1111-1111-4111-8111-111111111111', pageCount: 12 };
    const bookB: LibraryBook = { ...TEST_BOOK, id: 'bbbb2222-2222-4222-8222-222222222222', pageCount: 10 };

    mockedApi.libraryOpenBook
      .mockResolvedValueOnce({
        book: bookA,
        metadata: {
          bookId: bookA.id,
          pageCount: 12,
          firstPageWidthPt: 612,
          firstPageHeightPt: 792,
          title: bookA.title,
          author: bookA.authors,
          openMs: 8,
        },
        position: {
          bookId: bookA.id,
          pageIndex: 4,
          scrollOffsetPermille: 500,
          zoomPermille: 1500,
          updatedMs: 1234,
        },
      })
      .mockResolvedValueOnce({
        book: bookB,
        metadata: {
          bookId: bookB.id,
          pageCount: 10,
          firstPageWidthPt: 612,
          firstPageHeightPt: 792,
          title: bookB.title,
          author: bookB.authors,
          openMs: 8,
        },
        position: null,
      });

    mockedApi.libraryGetPageMetricsWindow.mockImplementation(async (_id, startPage, count) =>
      makeMetrics(12).slice(startPage, startPage + count),
    );

    await act(async () => {
      root!.render(<PdfReaderPane book={bookA} />);
    });

    const viewport = container!.querySelector('section .ash-paper-surface.overflow-auto') as HTMLDivElement;
    expect(viewport).not.toBeNull();
    expect(container!.querySelector('section')?.getAttribute('data-scale-permille')).toBe('1500');
    expect(container!.querySelector('[data-page-canvas="4"]')).not.toBeNull();
    expect(viewport.scrollTop).toBeGreaterThan(2000);

    // Switch to bookB with no saved reading position -> scrollTop must reset to 0 and scale reset to 1000
    await act(async () => {
      root!.render(<PdfReaderPane book={bookB} />);
    });

    expect(container!.querySelector('section')?.getAttribute('data-scale-permille')).toBe('1000');
    expect(container!.querySelector('[data-page-canvas="0"]')).not.toBeNull();
    expect(viewport.scrollTop).toBe(0);
  });

  it('scrolls_to_target_page_when_switching_to_larger_book_with_simultaneous_jumpToPage', async () => {
    const smallBook: LibraryBook = {
      ...TEST_BOOK,
      id: '11110000-1111-4111-8111-111111111111',
      pageCount: 5,
    };
    const largeBook: LibraryBook = {
      ...TEST_BOOK,
      id: '22220000-2222-4222-8222-222222222222',
      pageCount: 200,
    };

    mockedApi.libraryOpenBook.mockImplementation(async (bookId) => ({
      book: bookId === smallBook.id ? smallBook : largeBook,
      metadata: {
        bookId,
        pageCount: bookId === smallBook.id ? 5 : 200,
        firstPageWidthPt: 612,
        firstPageHeightPt: 792,
        title: largeBook.title,
        author: largeBook.authors,
        openMs: 10,
      },
      position: null,
    }));
    mockedApi.libraryGetPageMetricsWindow.mockImplementation(async (bookId, startPage, count) => {
      const total = bookId === smallBook.id ? 5 : 200;
      return makeMetrics(total).slice(startPage, startPage + count);
    });

    await act(async () => {
      root!.render(<PdfReaderPane book={smallBook} jumpToPage={1} jumpSeq={1} />);
    });

    const viewport = container!.querySelector('section .ash-paper-surface.overflow-auto') as HTMLDivElement;
    expect(container!.querySelector('[data-page-canvas="1"]')).not.toBeNull();

    // Simultaneously change book (5 pages -> 200 pages) AND jumpToPage (1 -> 25)
    await act(async () => {
      root!.render(<PdfReaderPane book={largeBook} jumpToPage={25} jumpSeq={2} />);
    });

    expect(container!.querySelector('[data-page-canvas="25"]')).not.toBeNull();
    expect(container!.querySelector('[data-page-canvas="4"]')).toBeNull();
    // 25 pages of 728px+ height + 16px gaps => scrollTop must be well above 15000px (not clamped at page 4 ~3700px)
    expect(viewport.scrollTop).toBeGreaterThan(15000);
  });

  it('keeps_text_layout_stable_without_refetching_when_parent_passes_inline_onError', async () => {
    function ParentWithInlineCallbacks() {
      const [tick, setTick] = useState(0);
      return (
        <div>
          <button
            type="button"
            data-testid="parent-rerender"
            onClick={() => setTick((t) => t + 1)}
          >
            Rerender {tick}
          </button>
          <PdfReaderPane
            book={TEST_BOOK}
            jumpToPage={0}
            onError={() => {}}
            onCurrentPageChange={() => {}}
          />
        </div>
      );
    }

    await act(async () => {
      root!.render(<ParentWithInlineCallbacks />);
    });

    expect(mockedApi.libraryGetPageTextLayout).toHaveBeenCalledTimes(2); // pages 0 and 1
    expect(container!.textContent).toContain('Trang1');

    const btn = container!.querySelector('[data-testid="parent-rerender"]') as HTMLButtonElement;
    await act(async () => {
      btn.click();
    });

    expect(mockedApi.libraryGetPageTextLayout).toHaveBeenCalledTimes(2);
    expect(container!.textContent).toContain('Trang1');
  });

  it('preserves_visible_page_scroll_position_when_zooming_scalePermille', async () => {
    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={5} />);
    });

    const viewport = container!.querySelector('section .ash-paper-surface.overflow-auto') as HTMLDivElement;
    const scrollTopAt100 = viewport.scrollTop;
    expect(scrollTopAt100).toBeGreaterThan(3000);

    const zoom200Btn = container!.querySelector('button[data-zoom-preset="2000"]') as HTMLButtonElement;
    await act(async () => {
      zoom200Btn.click();
    });

    expect(container!.querySelector('[data-page-canvas="5"]')).not.toBeNull();
    expect(viewport.scrollTop).toBeGreaterThan(scrollTopAt100 * 1.8);
  });

  it('gates_page_canvas_mount_until_libraryOpenBook_resolves', async () => {
    let resolveOpen!: (val: Awaited<ReturnType<typeof ashApi.libraryOpenBook>>) => void;
    mockedApi.libraryOpenBook.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOpen = resolve;
        }),
    );

    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
    });

    // While open_book is pending, no PdfPageCanvas may mount or fire getPageTextLayout
    expect(container!.querySelectorAll('[data-page-canvas]')).toHaveLength(0);
    expect(container!.querySelector('[data-page-placeholder="0"]')).not.toBeNull();
    expect(mockedApi.libraryGetPageTextLayout).not.toHaveBeenCalled();

    await act(async () => {
      resolveOpen({
        book: TEST_BOOK,
        metadata: {
          bookId: TEST_BOOK.id,
          pageCount: 10,
          firstPageWidthPt: 612,
          firstPageHeightPt: 792,
          title: TEST_BOOK.title,
          author: TEST_BOOK.authors,
          openMs: 10,
        },
        position: null,
      });
    });

    expect(container!.querySelector('[data-page-canvas="0"]')).not.toBeNull();
    expect(mockedApi.libraryGetPageTextLayout).toHaveBeenCalledWith(TEST_BOOK.id, 0);
  });

  it('chỉ nhận chọn chữ thay menu WebView khi Reader có thanh chọn chữ của app', async () => {
    const setPdfSelection = vi.fn();
    window.__ashTouch = { setPdfSelection, swipeThreshold: vi.fn() };
    const press = () => act(async () => {
      container!.querySelector('[data-page-canvas="0"] .pdf-text-span')!
        .dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    try {
      await act(async () => {
        root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} immersiveTouch hudVisible />);
      });
      await press();
      expect(setPdfSelection).toHaveBeenLastCalledWith(true);

      // Khung chỉ đọc không có thanh chọn chữ của app nên giữ menu hệ thống để còn sao chép được.
      await act(async () => {
        root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} immersiveTouch hudVisible readOnly />);
      });
      expect(setPdfSelection).toHaveBeenLastCalledWith(false);
      setPdfSelection.mockClear();
      await press();
      expect(setPdfSelection).not.toHaveBeenCalled();

      await act(async () => {
        root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} immersiveTouch hudVisible />);
      });
      await press();
      expect(setPdfSelection).toHaveBeenLastCalledWith(true);
      await act(async () => root!.render(null));
      expect(setPdfSelection).toHaveBeenLastCalledWith(false);
    } finally {
      delete window.__ashTouch;
    }
  });

  it('Android: chạm nhẹ gần vạch lề mở highlight gần nhất, nhấn giữ và vạch ngoài khung thì không', async () => {
    let notify!: (entries: { target: Element; isIntersecting: boolean }[]) => void;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof notify) { notify = callback; }
      observe() {}
      disconnect() {}
    });
    mockedApi.libraryListHighlights.mockResolvedValue(['a', 'b', 'c'].map((id, i) => ({
      id: `hl-${id}`,
      bookId: TEST_BOOK.id,
      pageIndex: 0,
      rects: id === 'c'
        ? [{ x: 0.1, y: 0.5, w: 0.3, h: 0.02 }, { x: 0.1, y: 0.175, w: 0.88, h: 0.02 }]
        : [{ x: 0.1, y: 0.1 + i * 0.03, w: 0.3, h: 0.02 }],
      colorKey: 'amber' as const,
      quotedText: `Trích ${id}`,
      noteText: '',
      termTags: [],
      createdMs: 1,
      updatedMs: 1,
    })));
    try {
      await act(async () => {
        root!.render(
          <div className="ash-shell" data-android-touch>
            <PdfReaderPane book={TEST_BOOK} jumpToPage={0} immersiveTouch hudVisible />
          </div>,
        );
      });
      const page = container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!;
      const box = (el: Element, left: number, top: number, width: number, height: number) =>
        vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, top, width, height));
      const pin = (id: string) => page.querySelector(`[data-highlight-pin="hl-${id}"]`)!;
      box(page, 0, 0, 600, 800);
      box(pin('a'), 548, 80, 48, 48);
      box(pin('b'), 548, 104, 48, 48);
      box(pin('c'), 548, 400, 48, 48);
      const tap = async (y: number, heldMs = 0) => {
        await act(async () => {
          const down = new MouseEvent('pointerdown', { bubbles: true, clientX: 552, clientY: y });
          const up = new MouseEvent('mouseup', { bubbles: true, clientX: 552, clientY: y });
          Object.defineProperty(down, 'timeStamp', { value: 1000 });
          Object.defineProperty(up, 'timeStamp', { value: 1000 + heldMs });
          page.dispatchEvent(down);
          page.dispatchEvent(up);
        });
        const quote = container!.querySelector('.pdf-annotation p')?.textContent ?? null;
        await act(async () => {
          container!.querySelector<HTMLButtonElement>('[aria-label="Đóng khung ghi chú highlight"]')?.click();
        });
        return quote;
      };
      expect(await tap(82)).toBe('Trích a');
      // Hai vùng 48 dp chồng nhau ở đây, vạch b gần hơn.
      expect(await tap(122)).toBe('Trích b');
      expect(await tap(82, 600)).toBeNull();
      expect(await tap(300)).toBeNull();
      // Chữ của c chạy sát lề, ngay dưới vùng 48 dp của vạch b: chạm vào chữ thì mở c, ngoài chữ vẫn mở b.
      expect(await tap(146)).toBe('Trích c');
      expect(await tap(134)).toBe('Trích b');

      const rect = (id: string) => page.querySelector(`[data-highlight-rect="hl-${id}"]`)!;
      act(() => notify([
        { target: rect('a'), isIntersecting: false },
        { target: rect('b'), isIntersecting: true },
      ]));
      expect(pin('a').hasAttribute('data-offscreen')).toBe(true);
      expect(pin('b').hasAttribute('data-offscreen')).toBe(false);
      expect(await tap(82)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('supports_android_touch_selectionchange_capture_and_rejects_cross_page_ranges', async () => {
    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} immersiveTouch hudVisible />);
    });
    const scrubber = () => container!.querySelector('.pdf-scrubber-bar');
    expect(scrubber()).not.toBeNull();

    const page0 = container!.querySelector('[data-page-canvas="0"]') as HTMLElement;
    const page1 = container!.querySelector('[data-page-canvas="1"]') as HTMLElement;
    const span0 = page0.querySelector('.pdf-text-span') as HTMLElement;
    const span1 = page1.querySelector('.pdf-text-span') as HTMLElement;
    expect(span0).not.toBeNull();
    expect(span1).not.toBeNull();

    vi.spyOn(page0, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 600,
      bottom: 800,
      width: 600,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Cross-page range (startContainer in page 0, endContainer in page 1) must be rejected
    const crossRange = document.createRange();
    crossRange.setStart(span0.firstChild!, 0);
    crossRange.setEnd(span1.firstChild!, 3);
    Object.defineProperty(crossRange, 'getClientRects', {
      configurable: true,
      value: () => [
        { left: 60, top: 160, right: 180, bottom: 184, width: 120, height: 24, x: 60, y: 160, toJSON: () => ({}) },
      ],
    });

    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(crossRange);

    await act(async () => {
      document.dispatchEvent(new Event('selectionchange'));
    });

    expect(container!.querySelector('[data-testid="touch-highlight-btn-0"]')).toBeNull();
    expect(container!.querySelector('[data-testid="touch-highlight-btn-1"]')).toBeNull();

    // Intra-page selection shows floating "Tạo highlight" button without opening modal prematurely
    const intraRange = document.createRange();
    intraRange.setStart(span0.firstChild!, 0);
    intraRange.setEnd(span0.firstChild!, span0.textContent!.length);
    Object.defineProperty(intraRange, 'getClientRects', {
      configurable: true,
      value: () => [
        { left: 60, top: 160, right: 180, bottom: 184, width: 120, height: 24, x: 60, y: 160, toJSON: () => ({}) },
      ],
    });

    sel.removeAllRanges();
    sel.addRange(intraRange);

    await act(async () => {
      document.dispatchEvent(new Event('selectionchange'));
    });

    const touchBtn = container!.querySelector('[data-testid="touch-highlight-btn-0"]') as HTMLButtonElement;
    expect(touchBtn).not.toBeNull();
    expect(touchBtn.textContent).toContain('Tạo highlight');
    expect(touchBtn.className).toContain('min-h-touch');
    expect(container!.querySelector('div[role="dialog"]')).toBeNull();
    expect(scrubber()).toBeNull();

    // PointerDown captures selection before WebView collapses it, then click opens draft modal
    let pointerEvt!: Event;
    await act(async () => {
      pointerEvt = new MouseEvent('pointerdown', { bubbles: true, cancelable: true });
      touchBtn.dispatchEvent(pointerEvt);
      sel.removeAllRanges();
    });
    expect(pointerEvt.defaultPrevented).toBe(true);

    await act(async () => {
      touchBtn.click();
    });

    const dialog = container!.querySelector('div[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('Đánh dấu đoạn trích (trang 1)');
    expect(dialog?.textContent).toContain('Trang1');
    expect(container!.querySelector('[data-testid="touch-highlight-btn-0"]')).toBeNull();
    expect(scrubber()).toBeNull();
    const cancel = [...dialog!.querySelectorAll<HTMLButtonElement>('.annotation-footer button')]
      .find(button => button.textContent === 'Hủy')!;
    await act(async () => cancel.click());
    expect(container!.querySelector('.pdf-annotation')).toBeNull();
    expect(scrubber()?.querySelector<HTMLInputElement>('[data-testid="pdf-page-scrubber"]')?.value).toBe('1');
  });

  it.each([
    ['search', 'Đóng thanh tìm kiếm'],
    ['bookmark', 'Đóng khung dấu trang'],
  ])('ẩn thanh tua khi mở biểu mẫu %s trên Reader cảm ứng', async (form, closeLabel) => {
    await act(async () => root!.render(<PdfReaderPane book={TEST_BOOK} immersiveTouch />));
    await act(async () => container!.querySelector<HTMLButtonElement>(`[data-testid="pdf-${form}-toggle"]`)!.click());
    expect(container!.querySelector('.pdf-scrubber-bar')).toBeNull();
    await act(async () => container!.querySelector<HTMLButtonElement>(`[aria-label="${closeLabel}"]`)!.click());
    expect(container!.querySelector('.pdf-scrubber-bar')).not.toBeNull();
  });

  it('retriggers_search_on_ime_compositionend_and_clears_hits_on_toggle_and_escape', async () => {
    vi.useFakeTimers();

    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
    });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });

    const searchInput = container!.querySelector('input[data-testid="pdf-search-input"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;

    // Input during IME composition must wait until compositionend
    await act(async () => {
      searchInput.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      setter?.call(searchInput, 'Propofol');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(mockedApi.libraryBeginBookSearch).not.toHaveBeenCalled();

    // compositionend starts the 300ms debounce and executes search
    await act(async () => {
      searchInput.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(mockedApi.libraryBeginBookSearch).toHaveBeenCalledTimes(1);
    expect(container!.textContent).toContain('1 / 1');
    expect(container!.querySelectorAll('[data-search-rect="true"]').length).toBeGreaterThan(0);

    // Closing via toolbar toggle clears search rects and resets query state
    const toggleBtn = container!.querySelector('button[data-testid="pdf-search-toggle"]') as HTMLButtonElement;
    expect(toggleBtn.className).toContain('min-w-12');
    await act(async () => {
      toggleBtn.click();
    });
    expect(container!.querySelector('input[data-testid="pdf-search-input"]')).toBeNull();
    expect(container!.querySelectorAll('[data-search-rect="true"]')).toHaveLength(0);

    // Reopen, run a new search, blur input, and press global Escape -> closes & clears rects
    await act(async () => {
      toggleBtn.click();
    });
    const reopenedInput = container!.querySelector('input[data-testid="pdf-search-input"]') as HTMLInputElement;
    await act(async () => {
      setter?.call(reopenedInput, 'Sevoflurane');
      reopenedInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(container!.querySelectorAll('[data-search-rect="true"]').length).toBeGreaterThan(0);

    reopenedInput.blur();
    (document.body as HTMLElement).focus();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container!.querySelector('input[data-testid="pdf-search-input"]')).toBeNull();
    expect(container!.querySelectorAll('[data-search-rect="true"]')).toHaveLength(0);
  });
});

describe('LibraryView resilience & mobile targets', () => {
  it('loads_books_once_with_initial_jumpTarget_and_handles_mutation_errors_gracefully', async () => {
    mockedApi.libraryDeleteBook.mockRejectedValueOnce(new Error('Book referenced by flashcards'));

    await act(async () => {
      root!.render(
        <LibraryView
          jumpTarget={{
            bookId: TEST_BOOK.id,
            pageIndex: 2,
            seq: 1,
          }}
        />,
      );
    });

    expect(mockedApi.libraryListBooks).toHaveBeenCalledTimes(1);

    // Nút Xóa không phơi lộ sẵn trong ngăn đọc; phải mở menu ••• trước rồi xác nhận 2 bước
    expect(
      Array.from(container!.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Xóa'),
    ).toBeUndefined();

    const moreBtn = container!.querySelector<HTMLButtonElement>('[data-testid="sidebar-book-more-btn"]')!;
    expect(moreBtn).not.toBeNull();
    expect(moreBtn.className).toContain('min-h-touch');
    await act(async () => {
      moreBtn.click();
    });

    const deleteBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Xóa',
    ) as HTMLButtonElement;
    expect(deleteBtn).toBeDefined();
    expect(deleteBtn.className).toContain('min-h-touch');

    await act(async () => {
      deleteBtn.click();
    });

    const confirmBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Xác nhận xóa',
    ) as HTMLButtonElement;
    await act(async () => {
      confirmBtn.click();
    });

    expect(mockedApi.libraryDeleteBook).toHaveBeenCalledWith(TEST_BOOK.id);
    expect(container!.textContent).toContain('Không thể hoàn tất thao tác.');
    expect(container!.textContent).not.toContain('Book referenced by flashcards');
  });

  it('guards_page_tap_chrome_toggle_to_mobile_and_provides_bookmark_rename_cancel', async () => {
    mockedApi.libraryListBookmarks.mockResolvedValueOnce([
      {
        id: 'bm-1',
        bookId: TEST_BOOK.id,
        pageIndex: 0,
        label: 'Khởi mê tĩnh mạch',
        createdMs: 1000,
        updatedMs: 1000,
      },
    ]);
    const onToggleMobileChrome = vi.fn();
    const onSetMobileChromeHidden = vi.fn();

    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('min-width: 768px'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    await act(async () => {
      root!.render(
        <LibraryView
          initialViewMode="reader"
          onToggleMobileChrome={onToggleMobileChrome}
          onSetMobileChromeHidden={onSetMobileChromeHidden}
        />,
      );
    });

    // Collapsed mouseup on desktop PDF surface must NOT toggle mobile chrome or hide HUD
    const page0 = container!.querySelector('[data-page-canvas="0"]') as HTMLElement;
    await act(async () => {
      page0.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 10, clientY: 10 }));
    });
    expect(onToggleMobileChrome).not.toHaveBeenCalled();
    expect(onSetMobileChromeHidden).not.toHaveBeenCalled();
    expect(container!.querySelector<HTMLElement>('.pdf-reader')?.dataset.hudHidden).toBeUndefined();

    // Bookmark rename exposes visible touch-friendly Hủy button
    const bookmarksTab = Array.from(container!.querySelectorAll('button[role="tab"]')).find((b) =>
      b.textContent?.includes('Dấu (1)'),
    ) as HTMLButtonElement;
    await act(async () => {
      bookmarksTab.click();
    });

    const renameBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Đổi tên'),
    ) as HTMLButtonElement;
    await act(async () => {
      renameBtn.click();
    });

    const cancelRenameBtn = container!.querySelector(
      'button[aria-label="Hủy đổi tên dấu trang"]',
    ) as HTMLButtonElement;
    expect(cancelRenameBtn).not.toBeNull();
    expect(cancelRenameBtn.className).toContain('min-h-touch');
    expect(cancelRenameBtn.className).toContain('min-w-12');

    await act(async () => {
      cancelRenameBtn.click();
    });
    expect(container!.querySelector('input[aria-label="Sửa nhãn dấu trang"]')).toBeNull();
  });

  it('defers_libraryGetToc_until_libraryOpenBook_resolves_in_LibraryView', async () => {
    let resolveOpen!: (val: Awaited<ReturnType<typeof ashApi.libraryOpenBook>>) => void;
    mockedApi.libraryOpenBook.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOpen = resolve;
        }),
    );
    mockedApi.libraryGetToc.mockResolvedValueOnce([
      { title: 'Chương 1: Đường thở khó', pageIndex: 2, depth: 0, children: [] },
    ]);

    await act(async () => {
      root!.render(<LibraryView initialViewMode="reader" />);
    });

    expect(mockedApi.libraryGetToc).not.toHaveBeenCalled();

    await act(async () => {
      resolveOpen({
        book: TEST_BOOK,
        metadata: {
          bookId: TEST_BOOK.id,
          pageCount: 10,
          firstPageWidthPt: 612,
          firstPageHeightPt: 792,
          title: TEST_BOOK.title,
          author: TEST_BOOK.authors,
          openMs: 10,
        },
        position: null,
      });
    });

    expect(mockedApi.libraryGetToc).toHaveBeenCalledWith(TEST_BOOK.id);
    expect(container!.textContent).toContain('Chương 1: Đường thở khó');
  });

  it('collapses_chapter_toc_by_default_and_filters_subitems_cleanly', async () => {
    mockedApi.libraryGetToc.mockResolvedValueOnce([
      {
        title: '1. Phạm vi thực hành gây mê',
        pageIndex: 144,
        depth: 0,
        children: [
          { title: 'Điểm cốt lõi chương 1', pageIndex: 145, depth: 1, children: [] },
          { title: 'Giới thiệu', pageIndex: 146, depth: 1, children: [] },
        ],
      },
      {
        title: '2. Gây mê và công bằng y tế',
        pageIndex: 153,
        depth: 0,
        children: [{ title: 'Phần 1: Tổng quan', pageIndex: 154, depth: 1, children: [] }],
      },
      {
        title: '3. Quản lý đường thở',
        pageIndex: 200,
        depth: 0,
        children: [{ title: 'Đặt nội khí quản thức tỉnh', pageIndex: 210, depth: 1, children: [] }],
      },
      {
        title: '4. Hồi sức tuần hoàn',
        pageIndex: 250,
        depth: 0,
        children: [],
      },
    ]);

    await act(async () => {
      root!.render(<LibraryView initialViewMode="reader" />);
    });

    // Chapters start collapsed by default -> sub-items are hidden
    expect(container!.textContent).toContain('1. Phạm vi thực hành gây mê');
    expect(container!.textContent).not.toContain('Điểm cốt lõi chương 1');

    // Expanding chapter 1 shows only its sub-items
    const toggleCh1 = container!.querySelector('button[data-toc-toggle="toc-0"]') as HTMLButtonElement;
    expect(toggleCh1).not.toBeNull();
    await act(async () => {
      toggleCh1.click();
    });
    expect(container!.textContent).toContain('Điểm cốt lõi chương 1');
    expect(container!.textContent).not.toContain('Phần 1: Tổng quan');

    // Quick filter searches across all sub-items and auto-expands matching parents
    const filterInput = container!.querySelector('input[aria-label="Lọc mục lục"]') as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(filterInput, 'thuc tinh');
      filterInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container!.textContent).toContain('Đặt nội khí quản thức tỉnh');
    expect(container!.textContent).toContain('3. Quản lý đường thở');
    expect(container!.textContent).not.toContain('1. Phạm vi thực hành gây mê');

    // Clear filter and test Mở tất cả / Thu gọn
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(filterInput, '');
      filterInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const toggleAllBtn = container!.querySelector(
      'button[data-testid="toc-expand-collapse-all"]',
    ) as HTMLButtonElement;
    await act(async () => {
      toggleAllBtn.click(); // expand all (Thu gọn -> or Mở tất cả depending on chapter 1 still open -> Thu gọn first)
    });
    // Collapse all then expand all cleanly
    if (!container!.textContent?.includes('Phần 1: Tổng quan')) {
      await act(async () => {
        toggleAllBtn.click();
      });
    }
    expect(container!.textContent).toContain('Phần 1: Tổng quan');
    expect(container!.textContent).toContain('Đặt nội khí quản thức tỉnh');
  });

  it('supports_ctrl_wheel_zoom_custom_badge_and_quiet_one_click_selection_pill', async () => {
    mockedApi.libraryCreateHighlight.mockResolvedValueOnce({
      id: 'hl-quick-1',
      bookId: TEST_BOOK.id,
      pageIndex: 0,
      rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.03 }],
      colorKey: 'teal',
      quotedText: 'Trang1',
      noteText: '',
      termTags: [],
      createdMs: 1000,
      updatedMs: 1000,
    });

    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
    });

    const viewport = container!.querySelector('section .ash-paper-surface.overflow-auto') as HTMLDivElement;
    const wheelEv = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -120,
    });
    await act(async () => {
      viewport.dispatchEvent(wheelEv);
    });
    expect(wheelEv.defaultPrevented).toBe(true);
    expect(container!.querySelector('section')?.getAttribute('data-scale-permille')).toBe('1100');
    expect(container!.querySelector('[data-testid="pdf-custom-zoom-badge"]')?.textContent).toBe('110%');

    // Ctrl+0 resets zoom cleanly back to 100%
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '0', ctrlKey: true, bubbles: true }));
    });
    expect(container!.querySelector('section')?.getAttribute('data-scale-permille')).toBe('1000');

    // Mouse drag selection on desktop shows floating pill WITHOUT auto-opening full modal dialog
    const page0 = container!.querySelector('[data-page-canvas="0"]') as HTMLElement;
    const span0 = page0.querySelector('.pdf-text-span') as HTMLElement;
    vi.spyOn(page0, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 600,
      bottom: 800,
      width: 600,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const range = document.createRange();
    range.setStart(span0.firstChild!, 0);
    range.setEnd(span0.firstChild!, span0.textContent!.length);
    Object.defineProperty(range, 'getClientRects', {
      configurable: true,
      value: () => [
        { left: 60, top: 160, right: 180, bottom: 184, width: 120, height: 24, x: 60, y: 160, toJSON: () => ({}) },
      ],
    });
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    await act(async () => {
      page0.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    });

    expect(container!.querySelector('div[role="dialog"]')).toBeNull();
    const popover = container!.querySelector('[data-testid="pdf-selection-popover"]');
    expect(popover).not.toBeNull();
    expect(popover!.classList.contains('z-(--z-modal)')).toBe(true);

    // 1-click quick highlight color saves directly without opening dialog
    const tealDot = container!.querySelector('[data-testid="quick-hl-teal"]') as HTMLButtonElement;
    await act(async () => {
      tealDot.click();
    });

    expect(mockedApi.libraryCreateHighlight).toHaveBeenCalledTimes(1);
    const callArg = mockedApi.libraryCreateHighlight.mock.calls[0][0];
    expect(callArg).toMatchObject({
      bookId: TEST_BOOK.id,
      pageIndex: 0,
      colorKey: 'teal',
      quotedText: 'Trang1',
      noteText: '',
      termTags: [],
    });
    expect(callArg.rects).toHaveLength(1);
    expect(callArg.rects[0].x).toBeCloseTo(0.1, 5);
    expect(callArg.rects[0].y).toBeCloseTo(0.2, 5);
    expect(callArg.rects[0].w).toBeCloseTo(0.2, 5);
    expect(callArg.rects[0].h).toBeCloseTo(0.03, 5);
    expect(container!.querySelector('div[role="dialog"]')).toBeNull();
    expect(container!.querySelector('[data-testid="pdf-selection-popover"]')).toBeNull();
  });

  it('supports_ctrl_z_undo_and_ctrl_y_shift_z_redo_with_uuid_remap_on_recreated_highlights', async () => {
    mockedApi.libraryCreateHighlight
      .mockResolvedValueOnce({
        id: 'hl-orig-1',
        bookId: TEST_BOOK.id,
        pageIndex: 0,
        rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.03 }],
        colorKey: 'teal',
        quotedText: 'Trang1',
        noteText: '',
        termTags: [],
        createdMs: 1000,
        updatedMs: 1000,
      })
      .mockResolvedValueOnce({
        id: 'hl-redo-2',
        bookId: TEST_BOOK.id,
        pageIndex: 0,
        rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.03 }],
        colorKey: 'teal',
        quotedText: 'Trang1',
        noteText: '',
        termTags: [],
        createdMs: 2000,
        updatedMs: 2000,
      });
    mockedApi.libraryDeleteHighlight.mockResolvedValue(undefined);

    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
    });

    const undoBtn = container!.querySelector('button[data-testid="pdf-undo-btn"]') as HTMLButtonElement;
    expect(undoBtn).not.toBeNull();
    expect(undoBtn.disabled).toBe(true);

    // Quick-create highlight via selection pill
    const page0 = container!.querySelector('[data-page-canvas="0"]') as HTMLElement;
    const span0 = page0.querySelector('.pdf-text-span') as HTMLElement;
    vi.spyOn(page0, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 600,
      bottom: 800,
      width: 600,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const range = document.createRange();
    range.setStart(span0.firstChild!, 0);
    range.setEnd(span0.firstChild!, span0.textContent!.length);
    Object.defineProperty(range, 'getClientRects', {
      configurable: true,
      value: () => [
        { left: 60, top: 160, right: 180, bottom: 184, width: 120, height: 24, x: 60, y: 160, toJSON: () => ({}) },
      ],
    });
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    await act(async () => {
      page0.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      (container!.querySelector('[data-testid="quick-hl-teal"]') as HTMLButtonElement).click();
    });

    expect(container!.querySelector('[data-highlight-rect="hl-orig-1"]')).not.toBeNull();
    expect(undoBtn.disabled).toBe(false);

    // Ctrl+Z deletes hl-orig-1 and displays undo toast
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    });
    expect(mockedApi.libraryDeleteHighlight).toHaveBeenNthCalledWith(1, 'hl-orig-1');
    expect(container!.querySelector('[data-highlight-rect="hl-orig-1"]')).toBeNull();
    expect(container!.querySelector('[data-testid="pdf-undo-toast"]')?.textContent).toContain(
      'Đã hoàn tác highlight',
    );
    expect(undoBtn.disabled).toBe(true);

    // Ctrl+Y recreates highlight with a fresh UUID (hl-redo-2)
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true, bubbles: true }));
    });
    expect(mockedApi.libraryCreateHighlight).toHaveBeenCalledTimes(2);
    expect(container!.querySelector('[data-highlight-rect="hl-redo-2"]')).not.toBeNull();
    expect(undoBtn.disabled).toBe(false);

    // Pressing Ctrl+Z again must delete the remapped NEW UUID (hl-redo-2)
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    });
    expect(mockedApi.libraryDeleteHighlight).toHaveBeenNthCalledWith(2, 'hl-redo-2');
    expect(container!.querySelector('[data-highlight-rect="hl-redo-2"]')).toBeNull();
  });

  it('undoes_and_redoes_highlight_edits_and_deletions_via_ctrl_shift_z_and_toolbar_button', async () => {
    const initialHighlight = {
      id: 'hl-edit-1',
      bookId: TEST_BOOK.id,
      pageIndex: 0,
      rects: [{ x: 0.1, y: 0.1, w: 0.3, h: 0.04 }],
      colorKey: 'amber',
      quotedText: 'Initial quote',
      noteText: 'Old note',
      termTags: ['TagA'],
      createdMs: 1000,
      updatedMs: 1000,
    };
    const editedHighlight = {
      ...initialHighlight,
      colorKey: 'rose',
      noteText: 'Updated note',
      termTags: ['TagA'],
      updatedMs: 2000,
    };
    const recreatedAfterDelete = {
      ...editedHighlight,
      id: 'hl-restored-99',
      updatedMs: 3000,
    };

    mockedApi.libraryListHighlights.mockResolvedValueOnce([initialHighlight]);
    mockedApi.libraryUpdateHighlight
      .mockResolvedValueOnce(editedHighlight)
      .mockResolvedValueOnce(initialHighlight)
      .mockResolvedValueOnce(editedHighlight);
    mockedApi.libraryDeleteHighlight.mockResolvedValue(undefined);
    mockedApi.libraryCreateHighlight.mockResolvedValueOnce(recreatedAfterDelete);

    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
    });

    // Edit highlight
    await act(async () => {
      (container!.querySelector('[data-highlight-pin="hl-edit-1"]') as HTMLButtonElement).click();
    });
    const roseBtn = container!.querySelector('button[data-hl-color="rose"]') as HTMLButtonElement;
    const noteArea = container!.querySelector('textarea[aria-label="Ghi chú lề"]') as HTMLTextAreaElement;
    const saveBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu highlight'),
    ) as HTMLButtonElement;
    await act(async () => {
      roseBtn.click();
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      setter?.call(noteArea, 'Updated note');
      noteArea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      saveBtn.click();
    });

    // Undo edit with Ctrl+Z
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    });
    expect(mockedApi.libraryUpdateHighlight).toHaveBeenNthCalledWith(2, 'hl-edit-1', {
      colorKey: 'amber',
      noteText: 'Old note',
      termTags: ['TagA'],
    });

    // Redo edit with Ctrl+Shift+Z
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Z', ctrlKey: true, shiftKey: true, bubbles: true }),
      );
    });
    expect(mockedApi.libraryUpdateHighlight).toHaveBeenNthCalledWith(3, 'hl-edit-1', {
      colorKey: 'rose',
      noteText: 'Updated note',
      termTags: ['TagA'],
    });

    // Delete highlight via edit drawer
    await act(async () => {
      (container!.querySelector('[data-highlight-pin="hl-edit-1"]') as HTMLButtonElement).click();
    });
    const delBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Xóa highlight'),
    ) as HTMLButtonElement;
    await act(async () => {
      delBtn.click();
    });
    expect(container!.querySelector('[data-highlight-rect="hl-edit-1"]')).toBeNull();

    // Ctrl+Z restores highlight with new UUID hl-restored-99
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    });
    expect(container!.querySelector('[data-highlight-rect="hl-restored-99"]')).not.toBeNull();

    // Clicking toolbar Undo button removes restored highlight's previous edit or item cleanly
    const undoBtn = container!.querySelector('button[data-testid="pdf-undo-btn"]') as HTMLButtonElement;
    await act(async () => {
      undoBtn.click();
    });
    expect(mockedApi.libraryUpdateHighlight).toHaveBeenNthCalledWith(4, 'hl-restored-99', {
      colorKey: 'amber',
      noteText: 'Old note',
      termTags: ['TagA'],
    });
  });

  it('ignores_ctrl_z_when_editing_search_input_note_textarea_or_during_ime_composition', async () => {
    mockedApi.libraryListHighlights.mockResolvedValueOnce([
      {
        id: 'hl-guard-1',
        bookId: TEST_BOOK.id,
        pageIndex: 0,
        rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.03 }],
        colorKey: 'amber',
        quotedText: 'Trang1',
        noteText: 'Original',
        termTags: [],
        createdMs: 1000,
        updatedMs: 1000,
      },
    ]);
    mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({
      id: 'hl-guard-1',
      bookId: TEST_BOOK.id,
      pageIndex: 0,
      rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.03 }],
      colorKey: 'teal',
      quotedText: 'Trang1',
      noteText: 'Original',
      termTags: [],
      createdMs: 1000,
      updatedMs: 2000,
    });

    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
    });

    // Record one undoable action by editing hl-guard-1 -> teal
    await act(async () => {
      (container!.querySelector('[data-highlight-pin="hl-guard-1"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container!.querySelector('button[data-hl-color="teal"]') as HTMLButtonElement).click();
    });
    const saveBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu highlight'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });
    expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledTimes(1);

    // 1. Open Ctrl+F search and dispatch Ctrl+Z inside search input -> must NOT trigger reader undo
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
    });
    const searchInput = container!.querySelector('input[data-testid="pdf-search-input"]') as HTMLInputElement;
    searchInput.focus();
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    });
    expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledTimes(1);

    // Close search bar so global focus is clear, then check IME compositionstart guard
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    (document.body as HTMLElement).focus();
    await act(async () => {
      window.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    });
    expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledTimes(1);
    await act(async () => {
      window.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });

    // Reject isComposing: true / keyCode 229 for Ctrl++, b, and Ctrl+Z even without compositionstart
    const readerSection = container!.querySelector('section[data-scale-permille]') as HTMLElement;
    expect(readerSection.getAttribute('data-scale-permille')).toBe('1000');
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '+', ctrlKey: true, isComposing: true, bubbles: true }),
      );
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, keyCode: 229, bubbles: true }),
      );
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'b', isComposing: true, bubbles: true }),
      );
    });
    expect(readerSection.getAttribute('data-scale-permille')).toBe('1000');
    expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('input[aria-label="Nhãn dấu trang"]')).toBeNull();

    // 2. Open highlight draft textarea and dispatch Ctrl+Z / Alt+ArrowLeft / Escape during composition -> must NOT undo, navigate, or close dock
    await act(async () => {
      (container!.querySelector('[data-highlight-pin="hl-guard-1"]') as HTMLButtonElement).click();
    });
    const noteArea = container!.querySelector('textarea[aria-label="Ghi chú lề"]') as HTMLTextAreaElement;
    noteArea.focus();
    await act(async () => {
      noteArea.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
      noteArea.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }));
      noteArea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }));
    });
    expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('textarea[aria-label="Ghi chú lề"]')).not.toBeNull();

    // V11b · Back trên xác nhận phải giữ nguyên cả text và focus.
    const back = () => act(async () => {
      expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
    });
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(noteArea, 'Ghi chú dở');
      noteArea.dispatchEvent(new Event('input', { bubbles: true }));
      noteArea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('.ash-confirm')).toBeNull();
    await back();
    expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
    await back();
    expect(document.activeElement).toBe(noteArea);
    expect(noteArea.value).toBe('Ghi chú dở');
    await back();
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
    expect(noteArea.isConnected).toBe(false);
    expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledTimes(1);
  });

  describe('#264 · nháp highlight khi chạm chỗ khác', () => {
    const hl = (id: string, y: number) => ({
      id, bookId: TEST_BOOK.id, pageIndex: 0, rects: [{ x: 0.1, y, w: 0.3, h: 0.04 }], colorKey: 'teal',
      quotedText: `Đoạn ${id}`, noteText: `Ghi chú ${id}`, termTags: [], createdMs: 1, updatedMs: 1,
    });
    const note = () => container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ghi chú lề"]');
    const asking = () => document.querySelector('.ash-confirm[open]') !== null;
    const answer = (value: 'accept' | 'cancel') => act(async () => {
      document.querySelector<HTMLButtonElement>(`.ash-confirm [data-confirm="${value}"]`)!.click();
    });
    const button = (text: string) => Array.from(container!.querySelectorAll('button'))
      .find((item) => item.textContent === text)!;
    const pin = (id: string) => act(async () => {
      container!.querySelector<HTMLButtonElement>(`[data-highlight-pin="${id}"]`)!.click();
    });
    const tap = (id: string) => act(async () => {
      const page = container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!;
      vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 800));
      page.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 120, clientY: id === 'a' ? 176 : 416 }));
    });
    const type = (text: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note()!, text);
      note()!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const open = async (props: Partial<Parameters<typeof PdfReaderPane>[0]> = {}) => {
      mockedApi.libraryListHighlights.mockResolvedValue([hl('a', 0.2), hl('b', 0.5)]);
      mockedApi.librarySuggestTermTags.mockRejectedValue(new Error('không có gợi ý'));
      await act(async () => root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} {...props} />));
    };

    it.each([
      ['vạch lề', pin, false],
      ['vùng highlight', tap, false],
      ['vạch lề ở khung đôi Bàn học', pin, true],
      ['vùng highlight ở khung đôi Bàn học', tap, true],
    ] as const)('hỏi trước khi bỏ nháp qua %s, chưa sửa thì chuyển ngay', async (_label, select, compact) => {
      await open({ compact });
      await select('a');
      await select('b');
      expect(asking()).toBe(false);
      expect(note()!.value).toBe('Ghi chú b');
      await select('a');
      expect(asking()).toBe(false);
      await type('Nháp dở');
      await select('b');
      expect(asking()).toBe(true);
      await answer('cancel');
      expect(note()!.value).toBe('Nháp dở');
      await select('b');
      await answer('accept');
      expect(note()!.value).toBe('Ghi chú b');
      await select('a');
      expect(asking()).toBe(false);
      expect(note()!.value).toBe('Ghi chú a');
      expect(mockedApi.libraryUpdateHighlight).not.toHaveBeenCalled();
    });

    it('chạm lại highlight đang sửa hoặc chọn đoạn chữ khác vẫn giữ nháp', async () => {
      mockedApi.libraryGetPageTextLayout.mockResolvedValue({
        page_index: 0, width_pt: 612, height_pt: 792,
        spans: [{ text: 'Đoạn chữ mới', x: 0.1, y: 0.7, w: 0.3, h: 0.03 }],
      } as never);
      await open();
      await pin('a');
      await type('Nháp dở');
      await pin('a');
      await tap('a');
      expect(asking()).toBe(false);
      expect(note()!.value).toBe('Nháp dở');
      const text = container!.querySelector('.pdf-text-span')!.firstChild!;
      const range = document.createRange();
      range.selectNodeContents(text);
      Object.defineProperty(range, 'getClientRects', { value: () => [new DOMRect(60, 560, 180, 24)] });
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      await act(async () => {
        document.dispatchEvent(new Event('selectionchange'));
        container!.querySelector('[data-page-canvas="0"]')!
          .dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 300, clientY: 570 }));
      });
      expect(container!.querySelector('[data-testid="pdf-selection-popover"]')).toBeNull();
      expect(note()!.value).toBe('Nháp dở');
    });

    it('đang lưu thì chưa chuyển, lưu xong không đóng nháp của highlight khác', async () => {
      let finish!: () => void;
      mockedApi.libraryUpdateHighlight.mockReturnValueOnce(new Promise((resolve) => {
        finish = () => resolve({ ...hl('a', 0.2), noteText: 'Đã sửa' });
      }));
      await open();
      await pin('a');
      await type('Đã sửa');
      await act(async () => button('Lưu highlight').click());
      await pin('b');
      expect(asking()).toBe(false);
      expect(note()!.value).toBe('Đã sửa');
      await act(async () => finish());
      expect(note()).toBeNull();
      await pin('b');
      expect(note()!.value).toBe('Ghi chú b');
    });

    it('tạo thẻ từ highlight đang sửa cũng hỏi trước khi bỏ nháp', async () => {
      const create = vi.fn();
      await open({ onCreateClozeFromHighlight: create });
      await pin('a');
      await type('Nháp dở');
      await act(async () => button('Tạo thẻ Cloze').click());
      expect(asking()).toBe(true);
      await answer('cancel');
      expect(create).not.toHaveBeenCalled();
      expect(note()!.value).toBe('Nháp dở');
      await act(async () => button('Tạo thẻ Cloze').click());
      await answer('accept');
      expect(create).toHaveBeenCalledTimes(1);
      expect(note()).toBeNull();
    });
  });

  describe('#281 · bàn phím và trình đọc màn hình trong Reader', () => {
    const hl = (id: string, y: number, noteText = '') => ({
      id, bookId: TEST_BOOK.id, pageIndex: 0, rects: [{ x: 0.1, y, w: 0.3, h: 0.04 }], colorKey: 'teal',
      quotedText: `Đoạn ${id}`, noteText, termTags: [], createdMs: 1, updatedMs: 1,
    });
    const panel = () => container!.querySelector<HTMLElement>('.pdf-annotation');
    const pin = (id: string) => container!.querySelector<HTMLElement>(`[data-highlight-pin="${id}"]`)!;
    const paper = () => container!.querySelector<HTMLElement>('.ash-paper-surface')!;
    const button = (text: string, host: ParentNode = panel()!) => Array.from(host.querySelectorAll('button'))
      .find((item) => item.textContent === text || item.getAttribute('aria-label') === text)!;
    // Trình duyệt đặt tiêu điểm vào nút trước khi bấm, jsdom thì không.
    const press = (target: HTMLElement) => act(async () => { target.focus(); target.click(); });
    const type = (text: string) => act(async () => {
      const note = container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ghi chú lề"]')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note, text);
      note.dispatchEvent(new Event('input', { bubbles: true }));
    });
    beforeEach(async () => {
      mockedApi.librarySuggestTermTags.mockResolvedValue([]);
      // Tạo sau nhưng nằm cao hơn trên trang.
      mockedApi.libraryListHighlights.mockResolvedValue([hl('duoi', 0.6), hl('tren', 0.2)]);
      await act(async () => root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} immersiveTouch hudVisible />));
    });

    it('Enter ở ô số trang nhảy trang cả khi bàn phím Android còn đang ghép chữ số', async () => {
      const input = container!.querySelector<HTMLInputElement>('.pdf-scrubber-jump input')!;
      await act(async () => {
        input.focus();
        input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '7');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      });
      expect(container!.querySelector('[data-page-canvas="6"]')).not.toBeNull();
      // Lượt ghép coi như xong dù không có compositionend: Escape lại trả số trang đang xem.
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '9');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(input.value).toBe('7');
    });

    it('nút vạch lề xếp theo vị trí trên trang, không theo thứ tự tạo', () => {
      expect(Array.from(container!.querySelectorAll<HTMLElement>('[data-highlight-pin]'), (el) => el.dataset.highlightPin))
        .toEqual(['tren', 'duoi']);
    });

    it.each(['Hủy', 'Đóng khung ghi chú highlight'])('mở từ vạch thì tiêu điểm vào khung sửa, bấm %s thì về đúng vạch', async (close) => {
      await press(pin('duoi'));
      expect(document.activeElement).toBe(panel());
      await type('x');
      await type('');
      expect(document.activeElement).toBe(panel());
      await press(button(close));
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(pin('duoi'));
    });

    it('lưu xong về đúng vạch, xóa xong thì về trang vì vạch không còn', async () => {
      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce(hl('tren', 0.2, 'Mới') as never);
      await press(pin('tren'));
      await type('Mới');
      await press(button('Lưu highlight'));
      expect(panel()).toBeNull();
      expect(document.activeElement).toBe(pin('tren'));
      mockedApi.libraryDeleteHighlight.mockResolvedValueOnce(undefined as never);
      await press(pin('tren'));
      await press(button('Xóa highlight'));
      expect(pin('tren')).toBeNull();
      expect(document.activeElement).toBe(paper());
    });

    it('bỏ nháp để mở vạch khác thì tiêu điểm vào khung mới và về vạch mới', async () => {
      await press(pin('tren'));
      await type('Nháp dở');
      await press(pin('duoi'));
      await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
      expect(panel()!.querySelector('p')!.textContent).toBe('Đoạn duoi');
      expect(document.activeElement).toBe(panel());
      await press(button('Hủy'));
      expect(document.activeElement).toBe(pin('duoi'));
    });

    it('chạm vào chữ được tô thì khung mở mà tiêu điểm ở nguyên trang', async () => {
      const page = container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!;
      vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 800));
      paper().focus();
      await act(async () => {
        const at = { bubbles: true, clientX: 120, clientY: 170 };
        page.dispatchEvent(new MouseEvent('pointerdown', at));
        page.dispatchEvent(new MouseEvent('mouseup', at));
      });
      expect(panel()!.querySelector('p')!.textContent).toBe('Đoạn tren');
      expect(document.activeElement).toBe(paper());
    });
  });

  describe('#270 · dựng lại khung đọc khi đang lưu ghi chú lề', () => {
    const hl = (id: string, y: number) => ({
      id, bookId: TEST_BOOK.id, pageIndex: 0, rects: [{ x: 0.1, y, w: 0.3, h: 0.04 }], colorKey: 'teal',
      quotedText: `Đoạn ${id}`, noteText: `Ghi chú ${id}`, termTags: [], createdMs: 1, updatedMs: 1,
    });
    const note = () => container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ghi chú lề"]');
    const quote = () => container!.querySelector('.pdf-annotation p')?.textContent;
    const button = (text: string) => Array.from(container!.querySelectorAll('button'))
      .find((item) => item.textContent === text || item.getAttribute('aria-label') === text)!;
    const click = (target: Element) => act(async () => (target as HTMLElement).click());
    const pin = (id: string) => click(container!.querySelector(`[data-highlight-pin="${id}"]`)!);
    const type = (text: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(note()!, text);
      note()!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    let store: { current: null };
    let layout = 0;
    // Đổi key giống Bàn học đổi giữa khung đôi và khung điện thoại khi xoay máy.
    const rotate = (onCloze?: (target: PdfHighlightClozeTarget) => void) => act(async () => root!.render(
      <PdfReaderPane key={++layout} book={TEST_BOOK} jumpToPage={0} compact draftStore={store}
        onCreateClozeFromHighlight={onCloze} />,
    ));
    const hold = (method: 'libraryUpdateHighlight' | 'libraryCreateHighlight' | 'libraryDeleteHighlight') => {
      let settle!: { ok: (value: unknown) => void; fail: (reason: unknown) => void };
      mockedApi[method].mockReturnValueOnce(new Promise((ok, fail) => { settle = { ok, fail }; }) as never);
      return {
        ok: (value: unknown) => act(async () => settle.ok(value)),
        fail: () => act(async () => settle.fail('Lỗi ghi thử')),
      };
    };
    beforeEach(async () => {
      store = { current: null };
      mockedApi.libraryListHighlights.mockResolvedValue([hl('a', 0.2), hl('b', 0.5)]);
      mockedApi.librarySuggestTermTags.mockResolvedValue([]);
      await rotate();
    });

    afterEach(() => {
      mockedApi.libraryCreateHighlight.mockReset();
      mockedApi.libraryUpdateHighlight.mockReset();
    });

    it('#211: đổi kho khi chờ lưu highlight vẫn giữ chữ gõ tiếp', async () => {
      hold('libraryUpdateHighlight');
      await pin('a');
      await type('Nháp');
      const guard = await beginStoreRestore();
      await click(button('Lưu highlight'));
      await type('Nháp đang sửa');
      await act(async () => { guard.commit(); });
      expect(mockedApi.libraryUpdateHighlight).not.toHaveBeenCalled();
      expect(note()?.value).toBe('Nháp đang sửa');
      expect(container!.textContent).toContain('Kho dữ liệu đã thay đổi');
    });

    it.each([1, 2])('lưu lỗi sau %i lần dựng lại thì nháp về đúng highlight', async (times) => {
      await pin('a');
      await type('Nháp dở');
      const save = hold('libraryUpdateHighlight');
      await click(button('Lưu highlight'));
      for (let i = 0; i < times; i += 1) await rotate();
      expect(note()).toBeNull();
      await save.fail();
      expect(quote()).toBe('Đoạn a');
      expect(note()!.value).toBe('Nháp dở');
      expect(container!.querySelector('[data-error="true"]')).not.toBeNull();
      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({ ...hl('a', 0.2), noteText: 'Nháp dở' } as never);
      await click(button('Lưu highlight'));
      expect(mockedApi.libraryUpdateHighlight).toHaveBeenLastCalledWith('a', expect.objectContaining({ noteText: 'Nháp dở' }));
      expect(note()).toBeNull();
      await rotate();
      expect(note()).toBeNull();
    });

    it('lỗi về khi chưa có khung nào thì khung dựng sau vẫn nhận nháp', async () => {
      await pin('a');
      await type('Nháp dở');
      const save = hold('libraryUpdateHighlight');
      await click(button('Lưu highlight'));
      await act(async () => root!.render(null));
      await save.fail();
      await rotate();
      expect(note()?.value).toBe('Nháp dở');
    });

    it('xóa lỗi cũng trả lại nháp đang sửa', async () => {
      await pin('a');
      await type('Nháp dở');
      const remove = hold('libraryDeleteHighlight');
      await click(button('Xóa highlight'));
      await rotate();
      await remove.fail();
      expect(note()?.value).toBe('Nháp dở');
    });

    it('không đè nháp mới hơn: khác highlight thì chờ, cùng highlight thì giữ bản mới', async () => {
      await pin('a');
      await type('Nháp cũ');
      let save = hold('libraryUpdateHighlight');
      await click(button('Lưu highlight'));
      await rotate();
      await pin('b');
      await type('Nháp mới');
      await save.fail();
      expect(note()!.value).toBe('Nháp mới');
      // Xoay thêm lần nữa vẫn giữ được cả hai.
      await rotate();
      expect(note()!.value).toBe('Nháp mới');
      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({ ...hl('b', 0.5), noteText: 'Nháp mới' } as never);
      await click(button('Lưu highlight'));
      expect(quote()).toBe('Đoạn a');
      expect(note()!.value).toBe('Nháp cũ');

      save = hold('libraryUpdateHighlight');
      await click(button('Lưu highlight'));
      await rotate();
      await pin('a');
      await type('Nháp mới hơn');
      await save.fail();
      expect(note()!.value).toBe('Nháp mới hơn');
      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({ ...hl('a', 0.2), noteText: 'Nháp mới hơn' } as never);
      await click(button('Lưu highlight'));
      expect(note()).toBeNull();
    });

    it('lưu xong thì khung mới tải lại highlight, không dựng lại nháp và chỉ tạo một lần', async () => {
      mockedApi.libraryGetPageTextLayout.mockResolvedValue({
        page_index: 0, width_pt: 612, height_pt: 792,
        spans: [{ text: 'Đoạn chữ mới', x: 0.1, y: 0.7, w: 0.3, h: 0.03 }],
      } as never);
      await rotate();
      const range = document.createRange();
      range.selectNodeContents(container!.querySelector('.pdf-text-span')!.firstChild!);
      Object.defineProperty(range, 'getClientRects', { value: () => [new DOMRect(60, 560, 180, 24)] });
      vi.spyOn(container!.querySelector('[data-page-canvas="0"]')!, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(0, 0, 600, 800));
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      await act(async () => { document.dispatchEvent(new Event('selectionchange')); });
      await click(container!.querySelector('[data-testid="touch-highlight-btn-0"]')!);
      await type('Ghi chú mới');
      const save = hold('libraryCreateHighlight');
      await click(button('Lưu highlight'));
      await rotate();
      expect(container!.querySelector('[data-highlight-pin="new"]')).toBeNull();
      mockedApi.libraryListHighlights.mockResolvedValue([hl('a', 0.2), hl('b', 0.5), hl('new', 0.7)]);
      await save.ok(hl('new', 0.7));
      expect(note()).toBeNull();
      expect(container!.querySelector('[data-highlight-pin="new"]')).not.toBeNull();
      expect(mockedApi.libraryCreateHighlight).toHaveBeenCalledTimes(1);
    });

    const selectSpan = async (index: number, top: number) => {
      const range = document.createRange();
      range.selectNodeContents(container!.querySelectorAll('.pdf-text-span')[index].firstChild!);
      Object.defineProperty(range, 'getClientRects', { value: () => [new DOMRect(60, top, 180, 24)] });
      vi.spyOn(container!.querySelector('[data-page-canvas="0"]')!, 'getBoundingClientRect')
        .mockReturnValue(new DOMRect(0, 0, 600, 800));
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      await act(async () => { document.dispatchEvent(new Event('selectionchange')); });
    };

    const selectNewSpan = async (onCloze?: (target: PdfHighlightClozeTarget) => void) => {
      mockedApi.libraryGetPageTextLayout.mockResolvedValue({
        page_index: 0, width_pt: 612, height_pt: 792,
        spans: [{ text: 'Đoạn chữ mới', x: 0.1, y: 0.7, w: 0.3, h: 0.03 }],
      } as never);
      await rotate(onCloze);
      await selectSpan(0, 560);
      await click(container!.querySelector('[data-testid="touch-highlight-btn-0"]')!);
    };

    it.each([true, false])('#129: tô nhanh A về trước B không làm B được tạo lần hai sau xoay (gõ thêm %s)', async more => {
      mockedApi.libraryGetPageTextLayout.mockResolvedValue({
        page_index: 0, width_pt: 612, height_pt: 792,
        spans: ['Đoạn A', 'Đoạn B'].map((text, i) => ({ text, x: 0.1, y: 0.6 + i / 10, w: 0.3, h: 0.03 })),
      } as never);
      await rotate();
      const quick = hold('libraryCreateHighlight');
      await selectSpan(0, 480);
      await click(container!.querySelector('[data-testid="quick-hl-teal"]')!);
      await selectSpan(1, 560);
      await click(container!.querySelector('[data-testid="touch-highlight-btn-0"]')!);
      await type('Gửi B');
      const save = hold('libraryCreateHighlight');
      await click(button('Lưu highlight'));
      if (more) await type('Gõ tiếp B');
      await quick.ok(hl('A', 0.6));
      await rotate();
      await save.ok({ ...hl('B', 0.7), noteText: 'Gửi B' });
      if (!more) {
        expect(note()).toBeNull();
        return;
      }
      expect(note()?.value).toBe('Gõ tiếp B');
      mockedApi.libraryCreateHighlight.mockResolvedValue(hl('duplicate', 0.7));
      mockedApi.libraryUpdateHighlight.mockResolvedValue({ ...hl('B', 0.7), noteText: 'Gõ tiếp B' });
      await click(button('Lưu highlight'));
      expect(mockedApi.libraryCreateHighlight.mock.calls.map(([p]) => p.quotedText)).toEqual(['Đoạn A', 'Đoạn B']);
      expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledWith('B', expect.objectContaining({ noteText: 'Gõ tiếp B' }));
    });

    it('#129: tô nhanh ở sách A về muộn không hiện pin A trong sách B', async () => {
      const other = { ...TEST_BOOK, id: '22222222-2222-4222-8222-222222222223', title: 'Sách B' };
      const opened = await mockedApi.libraryOpenBook.mock.results.at(-1)!.value;
      mockedApi.libraryListBooks.mockResolvedValue([TEST_BOOK, other]);
      mockedApi.libraryListHighlights.mockResolvedValue([]);
      mockedApi.libraryOpenBook.mockImplementation(async (id) => ({
        ...opened, book: id === other.id ? other : TEST_BOOK, metadata: { ...opened.metadata, bookId: id },
      }));
      const jump = (bookId: string) => act(async () => root!.render(<LibraryView jumpTarget={{ bookId, pageIndex: 0 }} />));
      await jump(TEST_BOOK.id);
      await selectSpan(0, 160);
      const quick = hold('libraryCreateHighlight');
      await click(container!.querySelector('[data-testid="quick-hl-teal"]')!);
      expect(mockedApi.libraryCreateHighlight).toHaveBeenCalledOnce();
      await jump(other.id);
      expect(container!.querySelector('[aria-label="Trình đọc PDF: Sách B"]')).not.toBeNull();
      await quick.ok(hl('fromA', 0.2));
      expect(container!.querySelector('[data-highlight-pin="fromA"]')).toBeNull();
    });

    it('#129: mở PDF chậm sau xoay không đè lần sửa vừa lưu', async () => {
      await selectNewSpan();
      await type('Lần đầu');
      const save = hold('libraryCreateHighlight');
      await click(button('Lưu highlight'));
      await type('Lần hai');
      const first = { ...hl('new', 0.7), noteText: 'Lần đầu' };
      const opened = await mockedApi.libraryOpenBook.mock.results.at(-1)!.value;
      let finish!: () => void;
      mockedApi.libraryOpenBook.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(opened); }));
      mockedApi.libraryListHighlights.mockResolvedValueOnce([first, hl('a', 0.2)]);
      await rotate();
      await save.ok(first);
      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({ ...first, noteText: 'Lần hai' });
      await click(button('Lưu highlight'));
      await act(async () => finish());
      expect(container!.querySelector('[data-highlight-pin="a"]')).not.toBeNull();
      await pin('new');
      expect(note()?.value).toBe('Lần hai');
    });

    it('#129: mở lại cùng pin khi đang lưu rồi đổi màu không ghi đè chữ đã gửi', async () => {
      await pin('a');
      await type('Ghi mới');
      const save = hold('libraryUpdateHighlight');
      await click(button('Lưu highlight'));
      await rotate();
      await pin('a');
      await click(container!.querySelector('.pdf-annotation button[data-hl-color="amber"]')!);
      const saved = { ...hl('a', 0.2), noteText: 'Ghi mới' };
      await save.ok(saved);
      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({ ...saved, colorKey: 'amber' });
      await click(button('Lưu highlight'));
      expect(mockedApi.libraryUpdateHighlight).toHaveBeenLastCalledWith('a',
        expect.objectContaining({ noteText: 'Ghi mới', colorKey: 'amber' }));
    });

    it('#129: xóa lỗi sau xoay trả cả chữ gõ trong khi xóa', async () => {
      await pin('a');
      const remove = hold('libraryDeleteHighlight');
      await click(button('Xóa highlight'));
      await type('Gõ thêm sau khi xóa');
      await rotate();
      await remove.fail();
      expect(note()?.value).toBe('Gõ thêm sau khi xóa');
      expect(button('Lưu highlight').disabled).toBe(false);
    });

    it('#129: lưu ghi chú xong giữa compositionstart và input giữ tiêu điểm', async () => {
      await pin('a');
      const save = hold('libraryUpdateHighlight');
      await click(button('Lưu highlight'));
      const field = note()!;
      await act(async () => {
        field.focus();
        field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      });
      await save.ok(hl('a', 0.2));
      expect(field.isConnected).toBe(true);
      expect(document.activeElement).toBe(field);
      await act(async () => field.blur());
      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce(hl('a', 0.2));
      await click(button('Lưu highlight'));
      expect(note()).toBeNull();
    });

    it.each(['đổi trang', 'ghép chữ', 'tải trễ dấu cùng trang'])('#129: giữ đích dấu trang khi %s giữa hai lần lưu', async (action) => {
      const bm = (id: string, pageIndex: number) => ({
        id, bookId: TEST_BOOK.id, pageIndex, label: 'Nhãn ' + id, createdMs: 1, updatedMs: 1,
      });
      let load!: () => void;
      if (action === 'tải trễ dấu cùng trang') {
        mockedApi.libraryListBookmarks.mockReturnValueOnce(new Promise(resolve => { load = () => resolve([bm('B', 0)]); }));
      } else {
        mockedApi.libraryListBookmarks.mockResolvedValueOnce([bm('B', 1)]);
      }
      await rotate();
      await click(button('Thêm công cụ PDF'));
      await click(container!.querySelector('[data-testid="pdf-more-bookmark-btn"]')!);
      const field = container!.querySelector<HTMLInputElement>('[aria-label="Nhãn dấu trang"]')!;
      const submit = () => click(field.form!.querySelector('button[type="submit"]')!);
      const label = () => act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Tiếp A');
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      let finish!: () => void;
      mockedApi.libraryCreateBookmark.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(bm('A', 0)); }));
      await submit();
      field.focus();
      if (action === 'ghép chữ') {
        await act(async () => { field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); });
      } else {
        await label();
        if (action === 'đổi trang') await click(button('Trang sau'));
      }
      await act(async () => finish());
      if (action === 'tải trễ dấu cùng trang') await act(async () => load());
      expect(field.isConnected).toBe(true);
      await label();
      await act(async () => field.blur()); // WebView không gửi compositionend.
      mockedApi.libraryUpdateBookmark.mockResolvedValueOnce(bm('A', 0));
      await submit();
      expect(mockedApi.libraryUpdateBookmark).toHaveBeenCalledExactlyOnceWith('A', 'Tiếp A');
      expect(field.isConnected).toBe(false);
    });

    it('#129: gõ thêm khi đang tạo highlight giữ mở khung và lưu lần hai sửa đúng highlight vừa tạo, không tạo trùng', async () => {
      await selectNewSpan();
      await type('Ghi chú 1');
      const save = hold('libraryCreateHighlight');
      await click(button('Lưu highlight'));
      await type('Ghi chú 1 + thêm');
      await save.ok({ ...hl('new', 0.7), noteText: 'Ghi chú 1' });

      expect(note()?.value).toBe('Ghi chú 1 + thêm');
      expect((button('Lưu highlight') as HTMLButtonElement).disabled).toBe(false);

      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({ ...hl('new', 0.7), noteText: 'Ghi chú 1 + thêm' } as never);
      await click(button('Lưu highlight'));
      expect(mockedApi.libraryCreateHighlight).toHaveBeenCalledTimes(1);
      expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledExactlyOnceWith(
        'new',
        expect.objectContaining({ noteText: 'Ghi chú 1 + thêm' }),
      );
      expect(note()).toBeNull();
    });

    it('#129: gõ thêm khi đang sửa highlight giữ chữ; lưu lỗi giữ chữ; lưu thường vẫn đóng', async () => {
      await pin('a');
      await type('Sửa 1');
      const save = hold('libraryUpdateHighlight');
      await click(button('Lưu highlight'));
      await type('Sửa 2');
      await save.ok({ ...hl('a', 0.2), noteText: 'Sửa 1' });

      expect(note()?.value).toBe('Sửa 2');
      expect((button('Lưu highlight') as HTMLButtonElement).disabled).toBe(false);

      // Lưu lỗi -> giữ chữ và báo lỗi
      const failSave = hold('libraryUpdateHighlight');
      await click(button('Lưu highlight'));
      await failSave.fail();
      expect(note()?.value).toBe('Sửa 2');
      expect(container!.querySelector('[data-error="true"]')).not.toBeNull();

      // Lưu lại không gõ thêm -> đóng khung
      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({ ...hl('a', 0.2), noteText: 'Sửa 2' } as never);
      await click(button('Lưu highlight'));
      expect(note()).toBeNull();
    });

    it('#129: xoay khi Lưu & Tạo Cloze chưa xong vẫn mở đúng một thẻ nếu không gõ thêm', async () => {
      const onCloze = vi.fn();
      await selectNewSpan(onCloze);
      const save = hold('libraryCreateHighlight');
      await click(button('Lưu & Tạo Cloze'));
      await rotate(onCloze);
      expect(note()).toBeNull();
      expect(onCloze).not.toHaveBeenCalled();
      await save.ok(hl('mới', 0.7));
      expect(onCloze).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        bookId: TEST_BOOK.id, highlightId: 'mới',
      }));
    });

    it('#129: Hoàn tác khóa khi highlight A còn ghi nền dù đã lưu xong B', async () => {
      await pin('a');
      const save = hold('libraryUpdateHighlight');
      await click(button('Lưu highlight'));
      await rotate();
      await pin('b');
      await type('Đã sửa B');
      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({ ...hl('b', 0.5), noteText: 'Đã sửa B' });
      await click(button('Lưu highlight'));
      await click(button('Thêm công cụ PDF'));
      expect(button('Hoàn tác (Ctrl+Z)').disabled).toBe(true);
      await save.ok(hl('a', 0.2));
      expect(button('Hoàn tác (Ctrl+Z)').disabled).toBe(false);
    });

    it('#129: gõ thêm khi đang Lưu & Tạo Cloze giữ chữ và lần lưu sau sửa đúng highlight vừa tạo', async () => {
      const onCloze = vi.fn();
      await selectNewSpan(onCloze);
      await type('Ghi chú cloze 1');
      const save = hold('libraryCreateHighlight');
      await click(button('Lưu & Tạo Cloze'));
      await type('Ghi chú cloze 2');
      await save.ok({ ...hl('cloze-new', 0.7), noteText: 'Ghi chú cloze 1' });

      expect(note()?.value).toBe('Ghi chú cloze 2');
      expect(onCloze).not.toHaveBeenCalled();

      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({ ...hl('cloze-new', 0.7), noteText: 'Ghi chú cloze 2' } as never);
      await click(button('Lưu highlight'));
      expect(mockedApi.libraryCreateHighlight).toHaveBeenCalledTimes(1);
      expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledExactlyOnceWith(
        'cloze-new',
        expect.objectContaining({ noteText: 'Ghi chú cloze 2' }),
      );
      expect(note()).toBeNull();
    });

    it.each([1, 2])('#129 + #265: gõ thêm + xoay máy %i lần qua mốc 960 px + lưu xong giữ chữ và lưu lần hai không tạo trùng', async (times) => {
      await selectNewSpan();
      await type('Ghi chú trước xoay');
      const save = hold('libraryCreateHighlight');
      await click(button('Lưu highlight'));
      await type('Ghi chú gõ thêm');
      for (let i = 0; i < times; i += 1) await rotate();

      // Sau khi xoay khi đang chờ lưu và đã gõ thêm: khung vẫn mở, nút Lưu vẫn khóa để tránh tạo trùng
      expect(note()?.value).toBe('Ghi chú gõ thêm');
      expect((button('Đang lưu...') as HTMLButtonElement).disabled).toBe(true);

      // Gõ thêm tiếp sau khi xoay rồi mới nhận kết quả lưu lần 1
      await type('Ghi chú sau xoay');
      await save.ok({ ...hl('rot-new', 0.7), noteText: 'Ghi chú trước xoay' });

      expect(note()?.value).toBe('Ghi chú sau xoay');
      expect((button('Lưu highlight') as HTMLButtonElement).disabled).toBe(false);
      expect(container!.querySelector('[data-highlight-pin="rot-new"]')).not.toBeNull();

      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({ ...hl('rot-new', 0.7), noteText: 'Ghi chú sau xoay' } as never);
      await click(button('Lưu highlight'));
      expect(mockedApi.libraryCreateHighlight).toHaveBeenCalledTimes(1);
      expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledExactlyOnceWith(
        'rot-new',
        expect.objectContaining({ noteText: 'Ghi chú sau xoay' }),
      );
      expect(note()).toBeNull();
    });

    it.each(['create', 'edit'] as const)('#129 + #265: gõ thêm + xoay máy + lưu lỗi (%s) giữ chữ mới nhất và báo lỗi', async (mode) => {
      if (mode === 'create') {
        await selectNewSpan();
      } else {
        await pin('a');
      }
      await type('Nháp 1');
      const method = mode === 'create' ? 'libraryCreateHighlight' : 'libraryUpdateHighlight';
      const save = hold(method);
      await click(button('Lưu highlight'));
      await type('Nháp gõ thêm');
      await rotate();

      expect(note()?.value).toBe('Nháp gõ thêm');
      await type('Nháp sau xoay');
      await save.fail();

      expect(note()?.value).toBe('Nháp sau xoay');
      expect(container!.querySelector('[data-error="true"]')).not.toBeNull();
      expect((button('Lưu highlight') as HTMLButtonElement).disabled).toBe(false);

      mockedApi[method].mockResolvedValueOnce({ ...hl(mode === 'create' ? 'rot-retry' : 'a', 0.2), noteText: 'Nháp sau xoay' } as never);
      await click(button('Lưu highlight'));
      if (mode === 'create') {
        expect(mockedApi.libraryCreateHighlight).toHaveBeenLastCalledWith(
          expect.objectContaining({ noteText: 'Nháp sau xoay' }),
        );
      } else {
        expect(mockedApi.libraryUpdateHighlight).toHaveBeenLastCalledWith(
          'a',
          expect.objectContaining({ noteText: 'Nháp sau xoay' }),
        );
      }
      expect(note()).toBeNull();
    });

    it('#129 + #265: gõ thêm + gỡ khung tạm thời + lưu xong khi chưa có khung thì khung dựng sau giữ chữ và sửa đúng highlight mới', async () => {
      await selectNewSpan();
      await type('Ghi chú trước gỡ');
      const save = hold('libraryCreateHighlight');
      await click(button('Lưu highlight'));
      await type('Ghi chú giữ sau gỡ');
      await act(async () => root!.render(null));
      await save.ok({ ...hl('unmount-new', 0.7), noteText: 'Ghi chú trước gỡ' });
      await rotate();

      expect(note()?.value).toBe('Ghi chú giữ sau gỡ');
      expect((button('Lưu highlight') as HTMLButtonElement).disabled).toBe(false);
      mockedApi.libraryUpdateHighlight.mockResolvedValueOnce({ ...hl('unmount-new', 0.7), noteText: 'Ghi chú giữ sau gỡ' } as never);
      await click(button('Lưu highlight'));
      expect(mockedApi.libraryCreateHighlight).toHaveBeenCalledTimes(1);
      expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledExactlyOnceWith(
        'unmount-new',
        expect.objectContaining({ noteText: 'Ghi chú giữ sau gỡ' }),
      );
      expect(note()).toBeNull();
    });

    it('#129: xóa highlight thắng kể cả khi gõ thêm, không đóng nhầm nháp của highlight khác', async () => {
      await pin('a');
      await type('Đang gõ trên a');
      const remove = hold('libraryDeleteHighlight');
      await click(button('Xóa highlight'));
      await type('Gõ thêm lúc đang xóa a');
      await remove.ok(undefined);

      expect(note()).toBeNull();
      expect(container!.querySelector('[data-highlight-pin="a"]')).toBeNull();
      expect(container!.querySelector('[data-highlight-pin="b"]')).not.toBeNull();
    });

    it('#129: xóa highlight A xong không đóng nhầm nháp đang mở của highlight B', async () => {
      let api!: ReturnType<typeof usePdfAnnotations>;
      const hlA: LibraryHighlight = hl('a', 0.2);
      const hlB: LibraryHighlight = hl('b', 0.5);
      function Harness() {
        const [list, setList] = useState<LibraryHighlight[]>([hlA, hlB]);
        const listRef = { current: list };
        api = usePdfAnnotations({
          bookId: TEST_BOOK.id,
          bookTitle: TEST_BOOK.title,
          visiblePage: 0,
          highlights: list,
          highlightsRef: listRef,
          bookmarks: [],
          bookmarksRef: { current: [] },
          selectedHighlightId: null,
          setSelectedHighlightId: vi.fn(),
          unmountedRef: { current: false },
          composingRef: { current: false },
          isComposing: false,
          onSelectHighlightRef: { current: undefined },
          onCreateClozeFromHighlightRef: { current: undefined },
          isSavingHighlightRef: { current: false },
          isSavingBookmarkRef: { current: false },
          pendingTouchRef: { current: null },
          applyHighlightsList: setList,
          applyBookmarksList: vi.fn(),
          recordHistory: vi.fn(),
          setPaneError: vi.fn(),
          reportError: vi.fn(),
        });
        return <div data-draft={api.highlightDraft?.highlightId ?? ''} data-note={api.highlightDraft?.noteText ?? ''} />;
      }
      await act(async () => root!.render(<Harness />));
      await act(async () => api.handleSelectHighlight(hlA));
      const remove = hold('libraryDeleteHighlight');
      const deletePromise = act(async () => { void api.handleDeleteHighlight('a'); });
      await deletePromise;
      // Chuyển nháp sang highlight B trước khi lệnh xóa A hoàn tất
      await act(async () => {
        api.handleSelectHighlight(hlB);
      });
      await act(async () => {
        api.setHighlightDraft((prev) => (prev ? { ...prev, noteText: 'Nháp của B' } : prev));
      });
      await remove.ok(undefined);

      const probe = container!.querySelector<HTMLElement>('[data-draft]')!;
      expect(probe.dataset.draft).toBe('b');
      expect(probe.dataset.note).toBe('Nháp của B');
    });
  });

  it('opens_bookshelf_cover_gallery_with_progress_search_and_returns_cleanly_from_reader', async () => {
    const firstOpenedBook: LibraryBook = {
      ...TEST_BOOK,
      pageCount: 3393,
      lastOpenedMs: 2000,
      lastReadPageIndex: 233,
      highlightCount: 2,
    };
    const secondBook: LibraryBook = {
      ...TEST_BOOK,
      id: '33333333-3333-4333-8333-333333333333',
      title: 'Morgan & Mikhail Clinical Anesthesiology 7e Long Title',
      authors: 'John F. Butterworth',
      pageCount: 1879,
      lastOpenedMs: null,
      lastReadPageIndex: null,
      highlightCount: 0,
    };
    mockedApi.libraryListBooks.mockResolvedValueOnce([firstOpenedBook, secondBook]);
    mockedApi.libraryGetToc.mockResolvedValue([
      {
        title: '1. Phạm vi thực hành gây mê hiện đại với tiêu đề rất dài cần tooltip',
        pageIndex: 0,
        depth: 0,
        children: [],
      },
    ]);

    await act(async () => {
      root!.render(<LibraryView />);
    });

    // Direct entry to LibraryView lands on Museum Bookshelf Gallery
    expect(container!.querySelector('[data-testid="library-bookshelf"]')).not.toBeNull();
    expect(container!.querySelectorAll('[data-library-book-card]')).toHaveLength(2);
    expect(container!.textContent).toContain('Tr. 234');
    expect(container!.textContent).toContain('7%');
    expect(container!.textContent).toContain('2 ghi chú');
    expect(container!.querySelectorAll('[data-testid="library-bookshelf"] [data-testid="bookshelf-import-btn"]')).toHaveLength(1);

    const coverImages = Array.from(
      container!.querySelectorAll('[data-library-book-card] img'),
    ) as HTMLImageElement[];
    expect(coverImages).toHaveLength(2);
    expect(coverImages[0].getAttribute('src')).toBe(`https://ashpdf.localhost/cover/${firstOpenedBook.id}`);
    expect(coverImages[1].getAttribute('src')).toBe(`https://ashpdf.localhost/cover/${secondBook.id}`);
    const resumeThumb = container!.querySelector<HTMLImageElement>(
      '[data-testid="bookshelf-resume-desk"] img',
    );
    expect(resumeThumb?.getAttribute('src')).toBe(`https://ashpdf.localhost/cover/${firstOpenedBook.id}`);

    // Diacritic-folded bookshelf search filters down to Morgan & Mikhail
    const shelfSearch = container!.querySelector(
      'input[aria-label="Tìm sách trong tủ sách"]',
    ) as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(shelfSearch, 'butterworth');
      shelfSearch.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container!.querySelectorAll('[data-library-book-card]')).toHaveLength(1);
    expect(container!.textContent).toContain(secondBook.title);
    expect(container!.querySelectorAll('[data-testid="library-bookshelf"] [data-testid="bookshelf-import-btn"]')).toHaveLength(1);

    // Clicking the book card enters reader mode with TOC tooltips and Back-to-Shelf button
    const secondCardBtn = container!.querySelector(
      `[data-testid="bookshelf-card-${secondBook.id}"] button[aria-label^="Mở sách"]`,
    ) as HTMLButtonElement;
    await act(async () => {
      secondCardBtn.click();
    });
    expect(container!.querySelector('[data-testid="library-bookshelf"]')).toBeNull();
    expect(
      container!.querySelector(
        'button[title="1. Phạm vi thực hành gây mê hiện đại với tiêu đề rất dài cần tooltip"]',
      ),
    ).not.toBeNull();

    // V11a/c · Back giữ truy vấn và vị trí trên kệ, sau đó chỉ đóng menu sách.
    const back = () => act(async () => {
      expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
    });
    await back();
    expect(container!.querySelector<HTMLInputElement>('[aria-label="Tìm sách trong tủ sách"]')?.value).toBe('butterworth');
    const more = container!.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    await act(async () => more.click());
    expect(container!.querySelector('[role="menu"]')).toBeTruthy();
    await back();
    expect(container!.querySelector('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(more);
    await act(async () => container!.querySelector<HTMLButtonElement>('button[aria-label^="Mở sách"]')!.click());

    // Clicking ← Tủ sách (2) returns to the cover bookshelf gallery
    expect(container!.querySelector('[data-testid="library-back-to-shelf-btn"]')).toBeNull();
    const backBtn = container!.querySelector(
      '[data-testid="sidebar-open-shelf-btn"]',
    ) as HTMLButtonElement;
    expect(backBtn).not.toBeNull();
    expect(backBtn.textContent).toContain('Tủ sách (');
    await act(async () => {
      backBtn.click();
    });
    expect(container!.querySelector('[data-testid="library-bookshelf"]')).not.toBeNull();
  });

  it('clicks_internal_and_external_pdf_links_with_back_history_and_drag_safe_selection', async () => {
    vi.useFakeTimers();
    mockedApi.libraryGetPageTextLayout.mockImplementation(async (_bookId, pageIndex) => ({
      page_index: pageIndex,
      width_pt: 612,
      height_pt: 792,
      spans: [
        {
          text: `Trang${pageIndex + 1}`,
          x: 0.1,
          y: 0.2,
          w: 0.2,
          h: 0.03,
        },
      ],
      links:
        pageIndex === 0
          ? [
              {
                x: 0.1,
                y: 0.1,
                w: 0.5,
                h: 0.04,
                target: { kind: 'internal', pageIndex: 4, yOffsetPermille: 420 },
              },
              {
                x: 0.1,
                y: 0.2,
                w: 0.35,
                h: 0.04,
                target: { kind: 'external', url: 'https://pubmed.ncbi.nlm.nih.gov/999/' },
              },
            ]
          : [],
    }));

    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} />);
    });

    const pageSurface = container!.querySelector('[data-page-canvas="0"]') as HTMLElement;
    expect(pageSurface).not.toBeNull();

    const internalLinkBtn = container!.querySelector(
      '[data-pdf-link="0"][data-pdf-link-kind="internal"]',
    ) as HTMLButtonElement;
    const externalLinkBtn = container!.querySelector(
      '[data-pdf-link="1"][data-pdf-link-kind="external"]',
    ) as HTMLButtonElement;
    expect(internalLinkBtn).not.toBeNull();
    expect(externalLinkBtn).not.toBeNull();
    expect(internalLinkBtn.closest('.pdf-link-layer')?.classList.contains('z-(--z-toolbar)')).toBe(true);
    expect(pageSurface.querySelector('.pdf-text-span')?.parentElement?.classList.contains('z-(--z-content)')).toBe(true);
    expect(internalLinkBtn.closest('[role="group"]')?.getAttribute('aria-label')).toBe('Liên kết trong trang 1');
    expect(pageSurface.querySelector('.pdf-text-span')?.closest('[role="group"]')?.getAttribute('aria-label'))
      .toBe('Lớp chữ chọn văn bản trang 1');
    expect(internalLinkBtn.getAttribute('aria-label')).toBe('Đi tới trang 5');
    expect(externalLinkBtn.getAttribute('aria-label')).toBe(
      'Mở liên kết ngoài: https://pubmed.ncbi.nlm.nih.gov/999/',
    );

    // Dragging on the page surface sets data-selecting="true" so link hotspots yield to text selection
    await act(async () => {
      pageSurface.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 20, clientY: 20 }));
    });
    expect(pageSurface.getAttribute('data-selecting')).toBe('true');
    await act(async () => {
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 80, clientY: 20 }));
    });
    expect(pageSurface.getAttribute('data-selecting')).toBeNull();

    // Click internal link -> jumps to page 5 (index 4, offset 420) and reveals Back button
    await act(async () => {
      internalLinkBtn.click();
    });

    const pageJumpInput = container!.querySelector(
      'input[aria-label="Nhảy tới số trang hoặc nhãn trang in"]',
    ) as HTMLInputElement;
    expect(pageJumpInput.value).toBe('5');

    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(mockedApi.librarySaveReadingPosition).toHaveBeenCalledWith(TEST_BOOK.id, 4, 420, 1000);

    const navBackBtn = container!.querySelector('[data-testid="pdf-nav-back-btn"]') as HTMLButtonElement;
    expect(navBackBtn).not.toBeNull();
    expect(navBackBtn.textContent).toBe('← Tr. 1');
    expect(navBackBtn.getAttribute('aria-label')).toBe('← Tr. 1, quay lại vị trí trước');

    // Clicking Back returns to page 1 (index 0)
    await act(async () => {
      navBackBtn.click();
    });
    expect(pageJumpInput.value).toBe('1');
    expect(container!.querySelector('[data-testid="pdf-nav-back-btn"]')).toBeNull();

    // Alt+ArrowRight moves forward back to page 5, and Alt+ArrowLeft jumps back to page 1
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true }),
      );
    });
    expect(pageJumpInput.value).toBe('5');
    expect(container!.querySelector('[data-testid="pdf-nav-back-btn"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }),
      );
    });
    expect(pageJumpInput.value).toBe('1');

    // Click external link on page 1 -> opens sanitized URL via libraryOpenExternalUrl
    const refreshedExternalLinkBtn = container!.querySelector(
      '[data-pdf-link="1"][data-pdf-link-kind="external"]',
    ) as HTMLButtonElement;
    await act(async () => {
      refreshedExternalLinkBtn.click();
    });
    expect(mockedApi.libraryOpenExternalUrl).toHaveBeenCalledWith(
      'https://pubmed.ncbi.nlm.nih.gov/999/',
    );
  });

  it('mobile_jump_back_button_and_selection_popover_keep_48dp_targets_and_viewport_bounds', async () => {
    mockedApi.libraryGetPageTextLayout.mockImplementation(async (_bookId, pageIndex) => ({
      page_index: pageIndex,
      width_pt: 612,
      height_pt: 792,
      spans: [{ text: 'Propofol', x: 0.1, y: 0.2, w: 0.2, h: 0.03 }],
      links:
        pageIndex === 0
          ? [{ x: 0.1, y: 0.1, w: 0.5, h: 0.04, target: { kind: 'internal', pageIndex: 3 } }]
          : [],
    }));

    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} />);
    });

    const internalLinkBtn = container!.querySelector(
      '[data-pdf-link="0"][data-pdf-link-kind="internal"]',
    ) as HTMLButtonElement;
    await act(async () => {
      internalLinkBtn.click();
    });

    const navBackBtn = container!.querySelector('[data-testid="pdf-nav-back-btn"]') as HTMLButtonElement;
    expect(navBackBtn.className).toContain('min-h-touch');
    expect(navBackBtn.className).toContain('min-w-12');

    // Trigger text selection on page 3 to reveal selection popover
    const pageSurface = container!.querySelector('[data-page-canvas="3"]') as HTMLElement;
    const textSpan = pageSurface.querySelector('.pdf-text-span') as HTMLElement;
    expect(textSpan).not.toBeNull();
    vi.spyOn(pageSurface, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 600,
      bottom: 800,
      width: 600,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const intraRange = document.createRange();
    intraRange.setStart(textSpan.firstChild!, 0);
    intraRange.setEnd(textSpan.firstChild!, textSpan.textContent!.length);
    Object.defineProperty(intraRange, 'getClientRects', {
      configurable: true,
      value: () => [
        { left: 60, top: 160, right: 180, bottom: 184, width: 120, height: 24, x: 60, y: 160, toJSON: () => ({}) },
      ],
    });

    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(intraRange);

    await act(async () => {
      document.dispatchEvent(new Event('selectionchange'));
    });

    const popover = container!.querySelector('[data-testid="pdf-selection-popover"]') as HTMLElement;
    expect(popover).not.toBeNull();
    expect(popover.className).toContain('calc(100vw-1.5rem)');

    const createHlBtn = container!.querySelector('[data-testid="touch-highlight-btn-3"]') as HTMLButtonElement;
    await act(async () => {
      createHlBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
      sel.removeAllRanges();
    });
    await act(async () => {
      createHlBtn.click();
    });
    const dialog = container!.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.className).toContain('max-w-full');
  });

  it('supports_1_tap_create_cloze_from_quick_highlight_pill_and_keeps_readonly_default', async () => {
    const onCreateCloze = vi.fn();
    mockedApi.libraryCreateHighlight.mockResolvedValueOnce({
      id: 'hl-pill-cloze-1',
      bookId: TEST_BOOK.id,
      pageIndex: 3,
      rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.03 }],
      colorKey: 'amber',
      quotedText: 'Propofol',
      noteText: '',
      termTags: [],
      createdMs: 2000,
      updatedMs: 2000,
    });

    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={3} onCreateClozeFromHighlight={onCreateCloze} />);
    });

    const pageSurface = container!.querySelector('[data-page-canvas="3"]') as HTMLElement;
    const textSpan = pageSurface.querySelector('.pdf-text-span') as HTMLElement;
    vi.spyOn(pageSurface, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 600,
      bottom: 800,
      width: 600,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const intraRange = document.createRange();
    intraRange.setStart(textSpan.firstChild!, 0);
    intraRange.setEnd(textSpan.firstChild!, textSpan.textContent!.length);
    Object.defineProperty(intraRange, 'getClientRects', {
      configurable: true,
      value: () => [
        { left: 60, top: 160, right: 180, bottom: 184, width: 120, height: 24, x: 60, y: 160, toJSON: () => ({}) },
      ],
    });
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(intraRange);

    await act(async () => {
      document.dispatchEvent(new Event('selectionchange'));
    });

    const clozePillBtn = container!.querySelector('[data-testid="touch-cloze-btn-3"]') as HTMLButtonElement;
    expect(clozePillBtn).not.toBeNull();
    expect(clozePillBtn.className).toContain('min-h-touch');

    await act(async () => {
      clozePillBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
      sel.removeAllRanges();
    });
    await act(async () => {
      clozePillBtn.click();
    });

    expect(mockedApi.libraryCreateHighlight).toHaveBeenCalledWith(
      expect.objectContaining({
        bookId: TEST_BOOK.id,
        pageIndex: 3,
        colorKey: 'amber',
        quotedText: 'Propofol',
      }),
    );
    expect(onCreateCloze).toHaveBeenCalledWith(
      expect.objectContaining({
        highlightId: 'hl-pill-cloze-1',
        bookId: TEST_BOOK.id,
        pageIndex: 3,
        quotedText: 'Propofol',
      }),
    );
  });

  it('tự chọn Đêm OLED / Giấy ấm theo giao diện tối, đổi qua Display Popover và giữ lớp highlight ngoài raster', async () => {
    try {
      localStorage.removeItem('ash-pdf-reading-tone');
      document.documentElement.setAttribute('data-theme', 'dark');
      document.documentElement.setAttribute('data-surface-mode', 'uniform');
      mockedApi.libraryListHighlights.mockResolvedValueOnce([
        {
          id: 'hl-night-1',
          bookId: TEST_BOOK.id,
          pageIndex: 0,
          rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.03 }],
          colorKey: 'amber',
          quotedText: 'Propofol',
          noteText: '',
          termTags: [],
          createdMs: 1000,
          updatedMs: 1000,
        },
      ]);

      await act(async () => {
        root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
      });

      const reader = container!.querySelector<HTMLElement>('.pdf-reader')!;
      const surface = container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!;
      const rasterLayer = surface.querySelector<HTMLElement>('.pdf-page-raster')!;
      const highlightRect = surface.querySelector<HTMLElement>('[data-highlight-rect="hl-night-1"]')!;
      expect(reader.dataset.readingTone).toBe('night');
      expect(surface.dataset.readingTone).toBe('night');
      expect(rasterLayer.querySelector('img')).not.toBeNull();
      expect(rasterLayer.contains(highlightRect)).toBe(false);

      const toggleBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-tone-toggle"]')!;
      expect(toggleBtn.textContent).toContain('Đêm OLED');
      expect(toggleBtn.getAttribute('aria-label')).toContain(toggleBtn.textContent);

      // Mở Display Popover [◐ Aa] (có focus trước để kiểm tra trả focus chuẩn a11y) và chọn Gốc -> Giấy ấm -> Đêm OLED
      await act(async () => { toggleBtn.focus(); toggleBtn.click(); });
      const popover = container!.querySelector<HTMLDialogElement>('dialog.pdf-display-popover[open]')!;
      expect(popover).not.toBeNull();

      await act(async () => {
        popover.querySelector<HTMLButtonElement>('[data-pdf-tone="original"]')!.click();
      });
      expect(surface.dataset.readingTone).toBe('original');
      expect(toggleBtn.getAttribute('aria-label')).toContain(toggleBtn.textContent);
      expect(localStorage.getItem('ash-pdf-reading-tone')).toBe('original');

      await act(async () => {
        popover.querySelector<HTMLButtonElement>('[data-pdf-tone="sepia"]')!.click();
      });
      expect(surface.dataset.readingTone).toBe('sepia');
      expect(toggleBtn.getAttribute('aria-label')).toContain(toggleBtn.textContent);
      expect(popover.textContent).not.toContain('Warm Archival Ivory');
      expect(localStorage.getItem('ash-pdf-reading-tone')).toBe('sepia');

      await act(async () => {
        popover.querySelector<HTMLButtonElement>('[data-pdf-tone="night"]')!.click();
      });
      expect(surface.dataset.readingTone).toBe('night');
      expect(localStorage.getItem('ash-pdf-reading-tone')).toBe('night');

      // Đóng popover và trả tiêu điểm về nút kích hoạt
      await act(async () => {
        popover.querySelector<HTMLButtonElement>('[aria-label="Đóng tùy chọn hiển thị"]')!.click();
      });
      expect(container!.querySelector('dialog.pdf-display-popover[open]')).toBeNull();
      expect(document.activeElement).toBe(toggleBtn);

      // Kiểm tra chế độ mặc định hybrid khi xóa ghi đè thủ công
      localStorage.removeItem('ash-pdf-reading-tone');
      await act(async () => {
        root!.render(null);
      });
      document.documentElement.setAttribute('data-surface-mode', 'hybrid');
      await act(async () => {
        root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
      });
      expect(container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!.dataset.readingTone).toBe('sepia');

      // Kiểm tra cả nút [◐ Aa] và hộp thoại Công cụ PDF đều đổi sắc độ được trong chế độ chỉ đọc (evidenceRef)
      await act(async () => {
        root!.render(null);
      });
      await act(async () => {
        root!.render(
          <PdfReaderPane compact evidenceRef={{ current: null }} book={TEST_BOOK} jumpToPage={0} />,
        );
      });
      expect(container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!.dataset.readingTone).toBe('sepia');
      const compactToneBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-tone-toggle"]')!;
      await act(async () => {
        compactToneBtn.focus();
        compactToneBtn.click();
      });
      const compactPopover = container!.querySelector<HTMLDialogElement>('dialog.pdf-display-popover[open]')!;
      expect(compactPopover).not.toBeNull();
      await act(async () => {
        compactPopover.querySelector<HTMLButtonElement>('[data-pdf-tone="original"]')!.click();
      });
      expect(container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!.dataset.readingTone).toBe('original');
      await act(async () => {
        compactPopover.querySelector<HTMLButtonElement>('[aria-label="Đóng tùy chọn hiển thị"]')!.click();
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[aria-label="Thêm công cụ PDF"]')!.click();
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('dialog.pdf-more [data-pdf-tone="night"]')!.click();
      });
      expect(container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!.dataset.readingTone).toBe('night');
      expect(localStorage.getItem('ash-pdf-reading-tone')).toBe('night');
      await act(async () => {
        root!.render(null);
      });
    } finally {
      await act(async () => {
        root!.render(null);
      });
      localStorage.removeItem('ash-pdf-reading-tone');
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.removeAttribute('data-surface-mode');
    }
  });

  it('hỗ trợ 1 chạm Xem màu gốc (peekOriginal) không ghi đè localStorage và tự reset khi đổi sách', async () => {
    try {
      localStorage.setItem('ash-pdf-reading-tone', 'night');
      await act(async () => {
        root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
      });

      const surface = () => container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!;
      expect(surface().dataset.readingTone).toBe('night');
      expect(surface().dataset.peekOriginal).toBeUndefined();

      const quickPeekBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-quick-peek-btn"]')!;
      expect(quickPeekBtn.getAttribute('aria-pressed')).toBe('false');

      await act(async () => { quickPeekBtn.click(); });
      expect(surface().dataset.peekOriginal).toBe('true');
      expect(quickPeekBtn.getAttribute('aria-pressed')).toBe('true');
      // Không ghi đè thiết lập mặc định của người dùng
      expect(localStorage.getItem('ash-pdf-reading-tone')).toBe('night');

      // Mở Display Popover đồng bộ cùng trạng thái Đang bật màu gốc
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="pdf-tone-toggle"]')!.click();
      });
      const popoverPeekBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-peek-original-btn"]')!;
      expect(popoverPeekBtn.getAttribute('aria-pressed')).toBe('true');

      // Chuyển sang sách khác phải tự reset peekOriginal về tắt
      const secondBook: LibraryBook = { ...TEST_BOOK, id: '33333333-3333-4333-8333-333333333333', title: 'Morgan 7e' };
      await act(async () => {
        root!.render(<PdfReaderPane book={secondBook} jumpToPage={0} />);
      });
      expect(surface().dataset.peekOriginal).toBeUndefined();
      expect(surface().dataset.readingTone).toBe('night');
    } finally {
      await act(async () => {
        root!.render(null);
      });
      localStorage.removeItem('ash-pdf-reading-tone');
    }
  });

  it('#211: đổi kho khi chờ mở sách không cập nhật lần đọc cuối', async () => {
    const guard = await beginStoreRestore();
    await act(async () => root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />));
    await act(async () => { guard.commit(); });
    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
    expect(container!.textContent).toContain('Kho dữ liệu đã thay đổi');
  });

  it('#211: đổi kho khi lưu dấu trang giữ nguyên nhãn', async () => {
    mockedApi.libraryCreateBookmark.mockRejectedValue(new Error('Không lưu'));
    mockedApi.libraryListBookmarks.mockResolvedValue([]);
    await act(async () => root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />));
    await act(async () => container!.querySelector<HTMLButtonElement>('[data-testid="pdf-bookmark-toggle"]')!.click());
    const input = container!.querySelector<HTMLInputElement>('[aria-label="Nhãn dấu trang"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Mốc mới');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const guard = await beginStoreRestore();
    await act(async () => container!.querySelector<HTMLButtonElement>('.pdf-bookmark-form button[type="submit"]')!.click());
    await act(async () => { guard.commit(); });
    expect(mockedApi.libraryCreateBookmark).not.toHaveBeenCalled();
    expect(input.isConnected && input.value).toBe('Mốc mới');
    expect(container!.textContent).toContain('Kho dữ liệu đã thay đổi');
  });

  it('#211: hoàn tác dấu trang không xóa dấu của kho mới', async () => {
    mockedApi.libraryListBookmarks.mockResolvedValue([]);
    mockedApi.libraryCreateBookmark.mockResolvedValueOnce({
      id: 'bm', bookId: TEST_BOOK.id, label: 'Trang 1', pageIndex: 0, createdMs: 1, updatedMs: 1,
    });
    await act(async () => root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />));
    const click = (selector: string) => act(async () => container!.querySelector<HTMLButtonElement>(selector)!.click());
    await click('[data-testid="pdf-bookmark-toggle"]');
    await click('.pdf-bookmark-form button[type="submit"]');
    const guard = await beginStoreRestore();
    await click('[data-testid="pdf-undo-btn"]');
    await act(async () => { guard.commit(); });
    expect(mockedApi.libraryDeleteBookmark).not.toHaveBeenCalled();
    expect(container!.textContent).toContain('Kho dữ liệu đã thay đổi');
  });

  it('Esc trong nhãn dấu trang giữ nháp, chỉ Back mới hỏi bỏ thay đổi', async () => {
    await act(async () => root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />));
    await act(async () => container!.querySelector<HTMLButtonElement>('[data-testid="pdf-bookmark-toggle"]')!.click());
    const input = container!.querySelector<HTMLInputElement>('[aria-label="Nhãn dấu trang"]')!;
    await act(async () => {
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Nhãn đang sửa');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    for (const init of [{ isComposing: true }, { keyCode: 229 }, {}]) {
      await act(async () => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init }));
      });
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe('Nhãn đang sửa');
    }
    await act(async () => { window.dispatchEvent(new Event('resource-back', { cancelable: true })); });
    expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
    await act(async () => { window.dispatchEvent(new Event('resource-back', { cancelable: true })); });
    expect(input.value).toBe('Nhãn đang sửa');
  });

  it('cung cấp Bottom Page Scrubber kèm bong bóng tên chương, giữ guard Telex/VNI và gỡ tem đen góc trang', async () => {
    const tocItems = [
      { title: 'Ch. 1 · Mở đầu', pageIndex: 0, depth: 0, children: [] },
      {
        title: 'Ch. 2 · Gây mê vùng',
        pageIndex: 4,
        depth: 0,
        children: [{ title: '2.1 · Đám rối cánh tay', pageIndex: 5, depth: 1, children: [] }],
      },
    ];
    await act(async () => {
      root!.render(<PdfReaderPane book={TEST_BOOK} tocItems={tocItems} jumpToPage={0} />);
    });

    // Đã gỡ tem đen số trang đóng đè góc trang sách
    const page0 = container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!;
    expect(page0.querySelector('.absolute.bottom-1\\.5')).toBeNull();

    // Bookmark 1 chạm hiện trực tiếp trên Top HUD
    const bookmarkToggle = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-bookmark-toggle"]')!;
    expect(bookmarkToggle).not.toBeNull();

    const range = container!.querySelector<HTMLInputElement>('[data-testid="pdf-page-scrubber"]')!;
    expect(range).not.toBeNull();
    expect(range.min).toBe('1');
    expect(range.max).toBe('10');

    // Kéo scrubber (1-based value=6 -> pageIndex=5 -> 2.1 · Đám rối cánh tay)
    await act(async () => {
      range.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    });
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(range, '6');
      range.dispatchEvent(new Event('input', { bubbles: true }));
      range.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const bubble = container!.querySelector<HTMLElement>('[data-testid="pdf-scrubber-bubble"]')!;
    expect(bubble).not.toBeNull();
    expect(bubble.textContent).toContain('Tr. 6 / 10');
    expect(bubble.textContent).toContain('2.1 · Đám rối cánh tay');

    await act(async () => {
      range.dispatchEvent(new Event('pointerup', { bubbles: true }));
    });
    expect(container!.querySelector('[data-testid="pdf-scrubber-bubble"]')).toBeNull();

    const jumpInput = container!.querySelector<HTMLInputElement>(
      'input[aria-label="Nhảy tới số trang hoặc nhãn trang in"]',
    )!;
    expect(jumpInput.value).toBe('6');

    // Guard Telex/VNI trên ô nhập trang dưới Bottom Scrubber (isComposing / keyCode=229)
    await act(async () => {
      jumpInput.focus();
      jumpInput.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      setter?.call(jumpInput, 'đang gõ');
      jumpInput.dispatchEvent(new Event('input', { bubbles: true }));
      jumpInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true }));
    });
    expect(jumpInput.value).toBe('đang gõ');
  });

  it('mở khóa Full-Bleed Immersive trên Android Tablet cả Dọc (668px) lẫn Ngang (1067px) và không ghim sidebar', async () => {
    const uaSpy = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (Linux; Android 15; NP05J) AppleWebKit/537.36');
    const prevWidth = window.innerWidth;
    const onSetMobileChromeHidden = vi.fn();
    try {
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1067 });
      await act(async () => {
        root!.render(
          <LibraryView
            initialViewMode="reader"
            hideMobileChrome={false}
            onSetMobileChromeHidden={onSetMobileChromeHidden}
          />,
        );
      });

      // Cả ở Ngang 1067dp trên Android: ẩn chrome ngoài và KHÔNG ghim sidebar 248px
      expect(onSetMobileChromeHidden).toHaveBeenCalledWith(true);
      const layout = container!.querySelector<HTMLElement>('.library-layout')!;
      expect(layout.dataset.pinned).toBeUndefined();
      const reader = container!.querySelector<HTMLElement>('.pdf-reader')!;
      expect(reader.dataset.immersive).toBe('true');
      expect(reader.dataset.hudHidden).toBeUndefined();

      // 1 chạm chuột trái mặt trang ẩn HUD và bật Whisper Footer; chuột phải (button=2) không đổi HUD
      const page0 = container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!;
      await act(async () => {
        page0.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 2, clientX: 40, clientY: 40 }));
      });
      expect(reader.dataset.hudHidden).toBeUndefined();

      const scrubber = container!.querySelector<HTMLInputElement>('[data-testid="pdf-page-scrubber"]')!;
      await act(async () => {
        scrubber.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(scrubber, '4');
        scrubber.dispatchEvent(new Event('input', { bubbles: true }));
        scrubber.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(container!.querySelector('[data-testid="pdf-scrubber-bubble"]')).not.toBeNull();

      await act(async () => {
        page0.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: 40, clientY: 40 }));
      });
      expect(reader.dataset.hudHidden).toBe('true');
      expect(container!.querySelector('[data-testid="pdf-scrubber-bubble"]')).toBeNull();
      expect(container!.querySelector('[data-testid="pdf-whisper-footer"]')).not.toBeNull();

      // Xoay về Dọc 668px vẫn giữ trạng thái ẩn HUD và không ghim sidebar
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 668 });
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(reader.dataset.immersive).toBe('true');
      expect(reader.dataset.hudHidden).toBe('true');

      // Chạm lần 2 hiện lại HUD, bấm Tủ sách mở lại chrome ngoài
      await act(async () => {
        page0.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: 40, clientY: 40 }));
      });
      expect(reader.dataset.hudHidden).toBeUndefined();
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="library-back-to-shelf-btn"]')!.click();
      });
      expect(onSetMobileChromeHidden).toHaveBeenLastCalledWith(false);
    } finally {
      await act(async () => {
        root!.render(null);
      });
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: prevWidth });
      uaSpy.mockRestore();
    }
  });

  it('đồng bộ PDF_READING_TONE_EVENT giữa 2 pane, mặc định original ở giao diện sáng và phản ứng MutationObserver', async () => {
    try {
      localStorage.removeItem('ash-pdf-reading-tone');
      document.documentElement.setAttribute('data-theme', 'light');
      document.documentElement.removeAttribute('data-surface-mode');

      await act(async () => {
        root!.render(
          <>
            <PdfReaderPane book={TEST_BOOK} jumpToPage={0} />
            <PdfReaderPane compact evidenceRef={{ current: null }} book={TEST_BOOK} jumpToPage={0} />
          </>,
        );
      });

      const surfaces = Array.from(container!.querySelectorAll<HTMLElement>('[data-page-canvas="0"]'));
      expect(surfaces).toHaveLength(2);
      expect(surfaces[0].dataset.readingTone).toBe('original');
      expect(surfaces[1].dataset.readingTone).toBe('original');

      // MutationObserver tự chuyển từ original (light) -> sepia (dark/hybrid) -> night (dark/uniform) khi chưa lưu ghi đè
      await act(async () => {
        document.documentElement.setAttribute('data-theme', 'dark');
        document.documentElement.setAttribute('data-surface-mode', 'hybrid');
        await Promise.resolve();
      });
      expect(surfaces[0].dataset.readingTone).toBe('sepia');
      expect(surfaces[1].dataset.readingTone).toBe('sepia');

      await act(async () => {
        document.documentElement.setAttribute('data-surface-mode', 'uniform');
        await Promise.resolve();
      });
      expect(surfaces[0].dataset.readingTone).toBe('night');
      expect(surfaces[1].dataset.readingTone).toBe('night');

      // Thay đổi ở pane 1 phát PDF_READING_TONE_EVENT cập nhật đồng thời sang pane 2
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="pdf-tone-toggle"]')!.click();
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('dialog.pdf-display-popover [data-pdf-tone="sepia"]')!.click();
      });
      expect(surfaces[0].dataset.readingTone).toBe('sepia');
      expect(surfaces[1].dataset.readingTone).toBe('sepia');
    } finally {
      await act(async () => {
        root!.render(null);
      });
      localStorage.removeItem('ash-pdf-reading-tone');
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.removeAttribute('data-surface-mode');
    }
  });

  it('ngăn mục lục outline tự highlight chương đang đọc, tự bung nhánh cha và ẩn Xóa sau nút •••', async () => {
    const bookWith120Pages: LibraryBook = { ...TEST_BOOK, pageCount: 300 };
    mockedApi.libraryListBooks.mockResolvedValueOnce([bookWith120Pages]);
    mockedApi.libraryOpenBook.mockResolvedValueOnce({
      book: bookWith120Pages,
      metadata: {
        bookId: bookWith120Pages.id,
        pageCount: 300,
        firstPageWidthPt: 612,
        firstPageHeightPt: 792,
        title: bookWith120Pages.title,
        author: bookWith120Pages.authors,
        openMs: 12,
      },
      position: null,
    });
    mockedApi.libraryGetToc.mockResolvedValueOnce([
      { title: '1. Tổng quan', pageIndex: 0, depth: 0, children: [] },
      { title: '2. Dược lý học', pageIndex: 50, depth: 0, children: [] },
      {
        title: '3. Quản lý đường thở nâng cao với tiêu đề rất dài hai dòng trên ngăn mục lục',
        pageIndex: 180,
        depth: 0,
        children: [
          { title: '3.1 Đánh giá đường thở khó', pageIndex: 185, depth: 1, children: [] },
          { title: '3.2 Đặt nội khí quản thức tỉnh', pageIndex: 205, depth: 1, children: [] },
        ],
      },
      { title: '4. Hồi sức tuần hoàn', pageIndex: 250, depth: 0, children: [] },
    ]);

    await act(async () => {
      root!.render(
        <LibraryView
          jumpTarget={{
            bookId: bookWith120Pages.id,
            pageIndex: 210,
            seq: 1,
          }}
        />,
      );
    });

    // Không còn thẻ mini-cover <img> trong ngăn mục lục và không phơi nút Xóa sẵn
    const sidebar = container!.querySelector<HTMLElement>('aside.reader-toc')!;
    expect(sidebar.querySelector('img')).toBeNull();
    expect(Array.from(sidebar.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Xóa')).toBeUndefined();

    // Tự động bung nhánh cha chương 3 và đánh dấu mục 3.2 đang đọc tại pageIndex=210
    const activeTocBtn = sidebar.querySelector<HTMLButtonElement>('button[data-toc-active="true"]')!;
    expect(activeTocBtn).not.toBeNull();
    expect(activeTocBtn.getAttribute('aria-current')).toBe('location');
    expect(activeTocBtn.textContent).toContain('3.2 Đặt nội khí quản thức tỉnh');
    expect(activeTocBtn.querySelector('span')?.className).toContain('line-clamp-2');

    // Menu ••• của header sách cho phép sửa / hủy gọn sạch
    const moreBtn = sidebar.querySelector<HTMLButtonElement>('[data-testid="sidebar-book-more-btn"]')!;
    await act(async () => {
      moreBtn.click();
    });
    expect(sidebar.querySelector('[role="menu"]')?.textContent).toContain('Sửa thông tin');
    expect(sidebar.querySelector('[role="menu"]')?.textContent).toContain('Xóa');
  });

  it('kệ sách Bảo tàng giữ nguyên màu gốc bìa sách, ẩn search khi 1 sách, menu ••• và bỏ Dải Ghi chú gần nhất', async () => {
    const heroBook: LibraryBook = {
      ...TEST_BOOK,
      id: 'aaaa1111-1111-4111-8111-111111111111',
      title: 'Miller’s Anesthesia 9e',
      lastReadPageIndex: 2,
      lastOpenedMs: 9000,
      highlightCount: 1,
    };
    const secondaryBook: LibraryBook = {
      ...TEST_BOOK,
      id: 'bbbb2222-2222-4222-8222-222222222222',
      title: 'Morgan & Mikhail 7e',
      lastReadPageIndex: null,
      lastOpenedMs: null,
      highlightCount: 0,
    };

    mockedApi.libraryListBooks.mockResolvedValueOnce([heroBook]);
    await act(async () => {
      root!.render(<LibraryView key="single-shelf" />);
    });
    expect(container!.querySelector('input[aria-label="Tìm sách trong tủ sách"]')).toBeNull();
    expect(container!.querySelector('[data-testid="bookshelf-recent-notes"]')).toBeNull();

    mockedApi.libraryListBooks.mockResolvedValueOnce([heroBook, secondaryBook]);
    mockedApi.libraryOpenBook.mockImplementation(async (bookId) => {
      const target = bookId === secondaryBook.id ? secondaryBook : heroBook;
      return {
        book: target,
        metadata: {
          bookId: target.id,
          pageCount: target.pageCount,
          firstPageWidthPt: 612,
          firstPageHeightPt: 792,
          title: target.title,
          author: target.authors,
          openMs: 12,
        },
        position: null,
      };
    });
    mockedApi.libraryListHighlights.mockImplementation(async (bookId) =>
      bookId === heroBook.id
        ? [
            {
              id: 'hl-shelf-1',
              bookId: heroBook.id,
              pageIndex: 4,
              rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.03 }],
              colorKey: 'amber',
              quotedText: 'Sugammadex 16 mg/kg đảo ngược ngay Rocuronium',
              noteText: 'Liều cấp cứu CICO',
              termTags: [],
              createdMs: 1000,
              updatedMs: 5000,
            },
          ]
        : [],
    );
    mockedApi.libraryListBookmarks.mockImplementation(async (bookId) =>
      bookId === heroBook.id
        ? [
            {
              id: 'bm-shelf-1',
              bookId: heroBook.id,
              pageIndex: 7,
              label: 'Phác đồ đường thở khó',
              createdMs: 2000,
              updatedMs: 3000,
            },
          ]
        : [],
    );

    await act(async () => {
      root!.render(<LibraryView key="double-shelf" />);
    });
    expect(container!.querySelector('input[aria-label="Tìm sách trong tủ sách"]')).not.toBeNull();

    const grid = container!.querySelector<HTMLElement>('.bookshelf-grid')!;
    expect(grid.dataset.layout).toBe('museum');

    const heroCard = container!.querySelector<HTMLElement>(`[data-testid="bookshelf-card-${heroBook.id}"]`)!;
    expect(heroCard.textContent).toContain('Tr. 3');
    expect(heroCard.textContent).toContain('30%');

    const secondCard = container!.querySelector<HTMLElement>(`[data-testid="bookshelf-card-${secondaryBook.id}"]`)!;
    expect(secondCard.textContent).not.toContain('Chưa mở');
    expect(secondCard.textContent).toContain('10 tr.');
    expect(secondCard.querySelector('progress')).toBeNull();

    // Không áp filter màu tự động lên ảnh bìa (DECISIONS.md §3)
    const coverImg = heroCard.querySelector('img') as HTMLImageElement;
    expect(coverImg.style.filter).toBe('');

    // Menu ••• nằm ngoài nút Mở sách, đóng khi bấm ngoài hoặc nhấn Escape (kể cả focus ngoài thẻ, nhưng giữ guard Telex/VNI)
    expect(heroCard.querySelector('[role="menu"]')).toBeNull();
    const heroMoreBtn = heroCard.querySelector<HTMLButtonElement>(`[data-testid="bookshelf-more-${heroBook.id}"]`)!;
    expect(heroMoreBtn.closest('button')).toBe(heroMoreBtn);
    expect(heroMoreBtn.parentElement?.closest('button')).toBeNull();
    expect(heroMoreBtn.className).toContain('min-h-touch');

    await act(async () => {
      heroMoreBtn.click();
    });
    expect(heroCard.querySelector('[role="menu"]')).not.toBeNull();

    await act(async () => {
      heroCard.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true }));
      heroCard.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }));
    });
    expect(heroCard.querySelector('[role="menu"]')).not.toBeNull();

    await act(async () => {
      container!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    });
    expect(heroCard.querySelector('[role="menu"]')).toBeNull();
    expect(heroMoreBtn.getAttribute('aria-expanded')).toBe('false');

    // Bước Xác nhận xóa: aria-expanded giữ true, nút có role="menuitem", và Escape đóng được dù focus ở ngoài thẻ
    await act(async () => {
      heroMoreBtn.click();
    });
    const deleteMenuBtn = heroCard.querySelector<HTMLButtonElement>(`button[aria-label*="Xóa sách ${heroBook.title}"]`)!;
    await act(async () => {
      deleteMenuBtn.click();
    });
    expect(heroMoreBtn.getAttribute('aria-expanded')).toBe('true');
    const confirmDeleteBtn = Array.from(heroCard.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((btn) =>
      btn.textContent?.includes('Xác nhận xóa'),
    );
    expect(confirmDeleteBtn).toBeDefined();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(heroCard.querySelector('[role="menu"]')).toBeNull();
    expect(heroMoreBtn.getAttribute('aria-expanded')).toBe('false');

    // Đã gỡ bỏ hoàn toàn Dải Ghi chú gần nhất khỏi kệ sách dù sách có highlight/bookmark
    expect(container!.querySelector('[data-testid="bookshelf-recent-notes"]')).toBeNull();
    expect(container!.querySelectorAll('[data-testid="library-bookshelf"] [data-testid="bookshelf-import-btn"]')).toHaveLength(1);
  });

  it('khứ hồi từ sách highlightCount: 0 → tạo/xóa highlight trong Reader → ← Tủ sách cập nhật số đếm mà không gọi lại libraryListBooks', async () => {
    const freshBook: LibraryBook = {
      ...TEST_BOOK,
      id: 'cccc3333-3333-4333-8333-333333333333',
      title: 'Barash Clinical Anesthesia 9e',
      lastReadPageIndex: null,
      lastOpenedMs: null,
      highlightCount: 0,
    };
    const bookHighlights: import('../../lib/tauriApi').LibraryHighlight[] = [];
    const createdHighlight: import('../../lib/tauriApi').LibraryHighlight = {
      id: 'hl-fresh-1',
      bookId: freshBook.id,
      pageIndex: 0,
      rects: [{ x: 0.1, y: 0.2, w: 0.2, h: 0.03 }],
      colorKey: 'teal',
      quotedText: 'Propofol giảm tiền tải và sức cản mạch hệ thống',
      noteText: 'Cần chỉnh liều ở bệnh nhân cao tuổi',
      termTags: [],
      createdMs: 9000,
      updatedMs: 9500,
    };

    mockedApi.libraryListBooks.mockResolvedValueOnce([freshBook]);
    mockedApi.libraryOpenBook.mockResolvedValue({
      book: freshBook,
      metadata: {
        bookId: freshBook.id,
        pageCount: freshBook.pageCount,
        firstPageWidthPt: 612,
        firstPageHeightPt: 792,
        title: freshBook.title,
        author: freshBook.authors,
        openMs: 10,
      },
      position: null,
    });
    mockedApi.libraryListHighlights.mockImplementation(async () => [...bookHighlights]);
    mockedApi.libraryListBookmarks.mockResolvedValue([]);
    mockedApi.libraryCreateHighlight.mockImplementationOnce(async () => {
      bookHighlights.push(createdHighlight);
      return createdHighlight;
    });
    mockedApi.libraryDeleteHighlight.mockImplementationOnce(async () => {
      bookHighlights.length = 0;
    });

    await act(async () => {
      root!.render(<LibraryView key="fresh-roundtrip" />);
    });
    expect(container!.querySelector('[data-testid="bookshelf-recent-notes"]')).toBeNull();
    expect(container!.textContent).not.toContain('Chưa mở');
    expect(container!.textContent).toContain('10 tr.');

    // Mở sách highlightCount: 0 vào Reader
    const openBtn = container!.querySelector<HTMLButtonElement>(
      `[data-testid="bookshelf-card-${freshBook.id}"] button[aria-label^="Mở sách"]`,
    )!;
    await act(async () => {
      openBtn.click();
    });

    // Mô phỏng bôi chọn văn bản tạo highlight mới 1 chạm ngay trong Reader
    const page0 = container!.querySelector('[data-page-canvas="0"]') as HTMLElement;
    const span0 = page0.querySelector('.pdf-text-span') as HTMLElement;
    const pageRectSpy = vi.spyOn(page0, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 600,
      bottom: 800,
      width: 600,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    const range = document.createRange();
    range.setStart(span0.firstChild!, 0);
    range.setEnd(span0.firstChild!, span0.textContent!.length);
    Object.defineProperty(range, 'getClientRects', {
      configurable: true,
      value: () => [
        { left: 60, top: 160, right: 180, bottom: 184, width: 120, height: 24, x: 60, y: 160, toJSON: () => ({}) },
      ],
    });
    const sel = window.getSelection()!;
    try {
      sel.removeAllRanges();
      sel.addRange(range);

      await act(async () => {
        page0.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      });
      const tealDot = container!.querySelector<HTMLButtonElement>('[data-testid="quick-hl-teal"]')!;
      expect(tealDot).not.toBeNull();
      await act(async () => {
        tealDot.click();
      });
    } finally {
      sel.removeAllRanges();
      pageRectSpy.mockRestore();
    }

    // Quay về tủ sách: không gọi lại libraryListBooks nhưng vẫn cập nhật Tr. 1, · 1 ghi chú và không hiện Dải Ghi chú
    const backBtn = container!.querySelector<HTMLButtonElement>('[data-testid="sidebar-open-shelf-btn"]')!;
    await act(async () => {
      backBtn.click();
    });
    expect(mockedApi.libraryListBooks).toHaveBeenCalledTimes(1);
    const freshCard = container!.querySelector<HTMLElement>(`[data-testid="bookshelf-card-${freshBook.id}"]`)!;
    expect(freshCard.textContent).toContain('Tr. 1');
    expect(freshCard.textContent).toContain('1 ghi chú');
    expect(container!.querySelector('[data-testid="bookshelf-recent-notes"]')).toBeNull();

    // Bấm lại bìa sách -> vào Reader xóa highlight vừa tạo -> quay lại kệ -> số ghi chú cập nhật về rỗng
    const reopenBtn = container!.querySelector<HTMLButtonElement>(
      `[data-testid="bookshelf-card-${freshBook.id}"] button[aria-label^="Mở sách"]`,
    )!;
    await act(async () => {
      reopenBtn.click();
    });
    const pinBtn = container!.querySelector<HTMLButtonElement>('[data-highlight-pin="hl-fresh-1"]')!;
    expect(pinBtn).not.toBeNull();
    await act(async () => {
      pinBtn.click();
    });
    const delHlBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Xóa highlight'),
    )!;
    expect(delHlBtn).toBeDefined();
    await act(async () => {
      delHlBtn.click();
    });

    const backAfterDeleteBtn = container!.querySelector<HTMLButtonElement>('[data-testid="sidebar-open-shelf-btn"]')!;
    await act(async () => {
      backAfterDeleteBtn.click();
    });
    expect(mockedApi.libraryListBooks).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[data-testid="bookshelf-recent-notes"]')).toBeNull();
    const freshCardAfterDelete = container!.querySelector<HTMLElement>(`[data-testid="bookshelf-card-${freshBook.id}"]`)!;
    expect(freshCardAfterDelete.textContent).not.toContain('1 ghi chú');
  });

  it('chạm đúp cảm ứng chuyển zoom 100% ↔ 150% mà vẫn giữ nguyên trạng thái ẩn/hiện HUD trên Android', async () => {
    const uaSpy = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (Linux; Android 15; NP05J) AppleWebKit/537.36');
    let nowMs = 10_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
    try {
      await act(async () => {
        root!.render(<LibraryView initialViewMode="reader" />);
      });

      const reader = container!.querySelector<HTMLElement>('.pdf-reader')!;
      const page0 = container!.querySelector<HTMLElement>('[data-page-canvas="0"]')!;
      expect(reader.dataset.scalePermille).toBe('1000');
      expect(reader.dataset.hudHidden).toBeUndefined();

      const dispatchPointer = (type: string, pointerType: string, x: number, y: number) => {
        const ev = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
        Object.defineProperty(ev, 'pointerType', { value: pointerType });
        page0.dispatchEvent(ev);
      };

      // Chạm đúp cảm ứng với đủ chuỗi sự kiện Chromium / Android WebView thật:
      // pointerdown (touch) -> touchstart -> pointerup (touch) -> touchend -> mousedown -> mouseup
      const dispatchTouch = (x: number, y: number) => {
        dispatchPointer('pointerdown', 'touch', x, y);
        const touchStartEv = new Event('touchstart', { bubbles: true, cancelable: true });
        Object.defineProperty(touchStartEv, 'touches', { value: [{ clientX: x, clientY: y }] });
        page0.dispatchEvent(touchStartEv);
        dispatchPointer('pointerup', 'touch', x, y);
        const touchEndEv = new Event('touchend', { bubbles: true, cancelable: true });
        Object.defineProperty(touchEndEv, 'touches', { value: [] });
        page0.dispatchEvent(touchEndEv);
        page0.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
        expect(page0.getAttribute('data-selecting')).toBeNull();
        page0.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: x, clientY: y }));
      };
      await act(async () => {
        dispatchTouch(120, 180);
      });
      nowMs += 180;
      await act(async () => {
        dispatchTouch(124, 182);
      });
      expect(reader.dataset.scalePermille).toBe('1500');
      expect(reader.dataset.hudHidden).toBeUndefined();

      // Chạm đúp cảm ứng lần 2 (ngoài cửa sổ 300ms kể từ cú đúp trước, 2 chạm cách nhau 140ms): zoom trả về 100%
      nowMs += 600;
      await act(async () => {
        dispatchTouch(120, 180);
      });
      nowMs += 140;
      await act(async () => {
        dispatchTouch(120, 180);
      });
      expect(reader.dataset.scalePermille).toBe('1000');
      expect(reader.dataset.hudHidden).toBeUndefined();

      // Nhấp đúp chuột Desktop KHÔNG kích hoạt zoom chạm đúp
      const dispatchMouseClick = (x: number, y: number) => {
        dispatchPointer('pointerdown', 'mouse', x, y);
        page0.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, clientX: x, clientY: y }));
        dispatchPointer('pointerup', 'mouse', x, y);
        page0.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: x, clientY: y }));
      };
      nowMs += 600;
      await act(async () => {
        dispatchMouseClick(140, 200);
      });
      nowMs += 120;
      await act(async () => {
        dispatchMouseClick(140, 200);
      });
      expect(reader.dataset.scalePermille).toBe('1000');
    } finally {
      nowSpy.mockRestore();
      uaSpy.mockRestore();
      await act(async () => {
        root!.render(null);
      });
    }
  });

  it('hiển thị % zoom + căn giữa nút Popover + giữ nhãn Tr. N và scrollIntoView chương TOC đang đọc', async () => {
    const book300: LibraryBook = { ...TEST_BOOK, pageCount: 300 };
    mockedApi.libraryListBooks.mockResolvedValue([book300]);
    mockedApi.libraryOpenBook.mockResolvedValue({
      book: book300,
      metadata: {
        bookId: book300.id,
        pageCount: 300,
        firstPageWidthPt: 612,
        firstPageHeightPt: 792,
        title: book300.title,
        author: book300.authors,
        openMs: 12,
      },
      position: null,
    });
    mockedApi.libraryGetPageMetricsWindow.mockImplementation(async (_bookId, startPage, count) =>
      makeMetrics(300).slice(startPage, startPage + count),
    );
    mockedApi.libraryGetToc.mockResolvedValue([
      { title: '1. Tổng quan gây mê', pageIndex: 0, depth: 0, children: [] },
      {
        title: '3. Quản lý đường thở',
        pageIndex: 180,
        depth: 0,
        children: [
          { title: '3.2 Đặt nội khí quản thức tỉnh', pageIndex: 205, depth: 1, children: [] },
        ],
      },
    ]);

    const scrollSpy = vi.fn();
    const origDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      writable: true,
      value: scrollSpy,
    });
    let nextRafId = 1;
    const rafTimers = new Map<number, ReturnType<typeof setTimeout>>();
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextRafId++;
      const timer = setTimeout(() => {
        rafTimers.delete(id);
        cb(performance.now());
      }, 0);
      rafTimers.set(id, timer);
      return id;
    });
    const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      const timer = rafTimers.get(id);
      if (timer !== undefined) {
        clearTimeout(timer);
        rafTimers.delete(id);
      }
    });

    try {
      // Kịch bản 1: Chương cấp gốc (depth=0) dù tocItems<=3 trigger Commit 2 hủy rAF Commit 1 vẫn scrollIntoView sau frame
      await act(async () => {
        root!.render(
          <LibraryView
            jumpTarget={{
              bookId: book300.id,
              pageIndex: 2,
              seq: 1,
            }}
          />,
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      expect(scrollSpy).toHaveBeenCalledWith({ block: 'center' });

      // Kịch bản 2: Nhánh con TOC (depth=1), badge % zoom + Popover + nút Undo2 Tr. N
      scrollSpy.mockClear();
      await act(async () => {
        root!.render(
          <LibraryView
            jumpTarget={{
              bookId: book300.id,
              pageIndex: 210,
              seq: 2,
            }}
          />,
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      expect(scrollSpy).toHaveBeenCalledWith({ block: 'center' });

      const toneBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-tone-toggle"]')!;
      expect(toneBtn.textContent).toContain('100%');
      expect(toneBtn.getAttribute('aria-label')).toContain('100%');

      await act(async () => {
        toneBtn.click();
      });
      const preset150 = document.querySelector<HTMLButtonElement>('dialog.pdf-display-popover [data-zoom-preset="1500"]')!;
      expect(preset150.className).toContain('items-center');
      expect(preset150.className).toContain('justify-center');
      await act(async () => {
        preset150.click();
      });
      expect(toneBtn.textContent).toContain('150%');
      expect(toneBtn.getAttribute('aria-label')).toContain('150%');

      const closePopBtn = document.querySelector<HTMLButtonElement>('dialog.pdf-display-popover button[aria-label="Đóng tùy chọn hiển thị"]')!;
      await act(async () => {
        closePopBtn.click();
      });

      const tocJump = Array.from(container!.querySelectorAll<HTMLButtonElement>('aside.reader-toc button'))
        .find((b) => b.textContent?.includes('1. Tổng quan gây mê'))!;
      expect(tocJump).toBeDefined();
      await act(async () => {
        tocJump.click();
      });

      const navBackBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-nav-back-btn"]')!;
      expect(navBackBtn).not.toBeNull();
      expect(navBackBtn.textContent).toBe('← Tr. 211');
      expect(navBackBtn.getAttribute('aria-label')).toBe('← Tr. 211, quay lại vị trí trước');
    } finally {
      for (const timer of rafTimers.values()) {
        clearTimeout(timer);
      }
      cafSpy.mockRestore();
      rafSpy.mockRestore();
      if (origDesc) {
        Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', origDesc);
      } else {
        delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
      await act(async () => {
        root!.render(null);
      });
    }
  });

  it('tự động Khử lề (~118%) trên Portrait Android, chạm đúp Khóa 1 Cột Trái ↔ Phải, thu gọn HUD và trả 100% khi xoay Ngang', async () => {
    const uaSpy = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (Linux; Android 15; NP05J) AppleWebKit/537.36');
    const origW = window.innerWidth;
    const origH = window.innerHeight;
    let simWidth = 668;
    let simHeight = 1067;
    Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => simWidth });
    Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => simHeight });

    const origClientWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const origScrollWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        const el = this as HTMLElement;
        if (el.classList?.contains('ash-paper-surface')) return simWidth;
        return origClientWidthDesc?.get ? origClientWidthDesc.get.call(this) : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get() {
        const el = this as HTMLElement;
        if (el.classList?.contains('ash-paper-surface')) return 1230;
        return origScrollWidthDesc?.get ? origScrollWidthDesc.get.call(this) : 0;
      },
    });

    let nowMs = 20_000;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
    let rectSpy: ReturnType<typeof vi.spyOn> | null = null;

    try {
      const tocBook: LibraryBook = { ...TEST_BOOK, pageCount: 300 };
      mockedApi.libraryListBooks.mockResolvedValueOnce([tocBook]);
      mockedApi.libraryOpenBook.mockResolvedValueOnce({
        book: tocBook,
        metadata: {
          bookId: tocBook.id,
          pageCount: 300,
          firstPageWidthPt: 612,
          firstPageHeightPt: 792,
          title: tocBook.title,
          author: tocBook.authors,
          openMs: 12,
        },
        position: {
          bookId: tocBook.id,
          pageIndex: 11,
          scrollOffsetPermille: 0,
          zoomPermille: 1000,
          updatedMs: 1000,
        },
      });
      mockedApi.libraryGetToc.mockResolvedValueOnce([
        { title: '1. Tổng quan', pageIndex: 0, depth: 0, children: [] },
        { title: '2. Hô hấp & Giãn cơ', pageIndex: 50, depth: 0, children: [] },
      ]);

      await act(async () => {
        root!.render(<LibraryView initialViewMode="reader" />);
      });

      const reader = container!.querySelector<HTMLElement>('.pdf-reader')!;
      expect(reader.dataset.portraitCompact).toBe('true');
      expect(reader.dataset.fitMode).toBe('trim');
      expect(reader.dataset.scalePermille).toBe('1180');

      const toneBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-tone-toggle"]')!;
      expect(toneBtn.textContent).toContain('Khử lề');
      expect(toneBtn.getAttribute('aria-label')).toContain(toneBtn.textContent);
      expect(toneBtn.getAttribute('aria-label')).toContain('Khử lề');

      // Top HUD trên Portrait ẩn quickPeek & bookmark trực tiếp và dời vào menu •••
      expect(container!.querySelector('.pdf-hud-top [data-testid="pdf-quick-peek-btn"]')).toBeNull();
      expect(container!.querySelector('.pdf-hud-top [data-testid="pdf-bookmark-toggle"]')).toBeNull();
      expect(container!.querySelector('dialog.pdf-more [data-testid="pdf-more-bookmark-btn"]')).not.toBeNull();

      // Mở Mục lục (sheet trên Portrait) nhảy chương để sinh lịch sử quay lại dưới góc trái Scrubber
      const tocToggleBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Hiện mục lục"]')!;
      await act(async () => {
        tocToggleBtn.click();
      });
      const tocChapterBtn = Array.from(document.querySelectorAll<HTMLButtonElement>('dialog.toc-sheet button'))
        .find((b) => b.textContent?.includes('2. Hô hấp & Giãn cơ'))!;
      expect(tocChapterBtn).toBeDefined();
      await act(async () => {
        tocChapterBtn.click();
      });
      const backToPage12 = () => {
        const buttons = reader.querySelectorAll<HTMLButtonElement>('button[data-testid="pdf-nav-back-btn"]');
        expect(buttons).toHaveLength(1);
        const button = buttons[0];
        expect(button.textContent).toBe('← Tr. 12');
        expect(button.hasAttribute('aria-labelledby')).toBe(false);
        expect(button.getAttribute('aria-label')).toBe('← Tr. 12, quay lại vị trí trước');
        expect(button.closest('[aria-hidden="true"], [inert], dialog:not([open])')).toBeNull();
        return button;
      };
      const bottomNavBackBtn = backToPage12();
      expect(bottomNavBackBtn.classList.contains('pdf-scrubber-nav-back')).toBe(true);
      expect(bottomNavBackBtn.title).toBe('Quay lại vị trí trước (trang 12)');
      expect(bottomNavBackBtn.querySelector('svg')).toBeNull();
      expect(container!.querySelector('.pdf-hud-top [data-testid="pdf-nav-back-btn"]')).toBeNull();

      // Chạm đúp nửa trái trang sách -> Khóa Cột 1/2 (185%, Quad 2×2) + hiện pill chuyển cột
      const pageCanvas = container!.querySelector<HTMLElement>('[data-page-canvas="50"]')
        ?? container!.querySelector<HTMLElement>('[data-page-canvas]')!;
      const surface = container!.querySelector<HTMLDivElement>('.ash-paper-surface')!;
      rectSpy = vi.spyOn(surface, 'getBoundingClientRect').mockImplementation(() => ({
        left: 0, top: 60, right: simWidth, bottom: simHeight - 70, width: simWidth, height: simHeight - 130, x: 0, y: 60, toJSON: () => ({}),
      }));
      const dispatchTouch = (x: number, y: number) => {
        const pd = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
        Object.defineProperty(pd, 'pointerType', { value: 'touch' });
        pageCanvas.dispatchEvent(pd);
        const ts = new Event('touchstart', { bubbles: true, cancelable: true });
        Object.defineProperty(ts, 'touches', { value: [{ clientX: x, clientY: y }] });
        pageCanvas.dispatchEvent(ts);
        const pu = new MouseEvent('pointerup', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
        Object.defineProperty(pu, 'pointerType', { value: 'touch' });
        pageCanvas.dispatchEvent(pu);
        const te = new Event('touchend', { bubbles: true, cancelable: true });
        Object.defineProperty(te, 'touches', { value: [] });
        pageCanvas.dispatchEvent(te);
        pageCanvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }));
        pageCanvas.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: x, clientY: y }));
      };

      await act(async () => {
        dispatchTouch(100, 240);
      });
      nowMs += 150;
      await act(async () => {
        dispatchTouch(104, 242);
      });
      expect(reader.dataset.fitMode).toBe('col-left');
      expect(reader.dataset.scalePermille).toBe('1850');
      expect(toneBtn.getAttribute('aria-label')).toContain('Cột 1/2');
      const colSnapBar = container!.querySelector<HTMLElement>('[data-testid="pdf-col-snap-bar"]')!;
      expect(colSnapBar).not.toBeNull();
      const colLeftBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-col-left-btn"]')!;
      const colRightBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-col-right-btn"]')!;
      expect(colLeftBtn.getAttribute('aria-pressed')).toBe('true');

      const leftScrollVal = surface.scrollLeft;
      await act(async () => {
        colRightBtn.click();
      });
      expect(reader.dataset.fitMode).toBe('col-right');
      expect(colRightBtn.getAttribute('aria-pressed')).toBe('true');
      expect(surface.scrollLeft).toBeGreaterThan(leftScrollVal);

      // Chạm đúp lần nữa -> trở về Khử lề (~118%)
      nowMs += 600;
      await act(async () => {
        dispatchTouch(140, 240);
      });
      nowMs += 150;
      await act(async () => {
        dispatchTouch(142, 242);
      });
      expect(reader.dataset.fitMode).toBe('trim');
      expect(reader.dataset.scalePermille).toBe('1180');
      expect(container!.querySelector('[data-testid="pdf-col-snap-bar"]')).toBeNull();

      // Xoay ngang sang 1067×668 -> tự trả về 100% và tắt portraitCompact
      simWidth = 1067;
      simHeight = 668;
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(reader.dataset.fitMode).toBe('page');
      expect(reader.dataset.scalePermille).toBe('1000');
      expect(reader.dataset.portraitCompact).toBeUndefined();
      expect(surface.scrollLeft).toBe(0);
      const toolbarNavBackBtn = backToPage12();
      expect(toolbarNavBackBtn.closest('.pdf-hud-top')).not.toBeNull();
      expect(toolbarNavBackBtn.title).toBe('Quay lại vị trí trước (trang 12) · Alt+←');

      // Không lưu nhầm mức zoom thích ứng 1180/1850 xuống SQLite
      const zoomCalls = mockedApi.librarySaveReadingPosition.mock.calls.map((c) => c[3]);
      expect(zoomCalls.every((z) => z === 1000)).toBe(true);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origW });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origH });
      if (origClientWidthDesc) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidthDesc);
      } else {
        delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      }
      if (origScrollWidthDesc) {
        Object.defineProperty(HTMLElement.prototype, 'scrollWidth', origScrollWidthDesc);
      } else {
        delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
      }
      rectSpy?.mockRestore();
      nowSpy.mockRestore();
      uaSpy.mockRestore();
      await act(async () => {
        root!.render(null);
      });
    }
  });
});

describe('PdfReaderPane · Vừa trang (D3)', () => {
    interface ViewportSimState {
      innerWidth: number;
      innerHeight: number;
      clientWidth: number;
      clientHeight?: number;
      offsetWidth: number;
      offsetHeight?: number;
      exactPaddingBoxWidth: number;
      padStart: string | null;
      padEnd: string | null;
      padBlockStart?: string | null;
      padBlockEnd?: string | null;
      overflowX?: string;
      overflowY?: string;
      useNativeComputedStyle?: boolean;
    }

    function installViewportSim(initial: ViewportSimState) {
      const state: ViewportSimState = { ...initial };
      const origInnerW = Object.getOwnPropertyDescriptor(window, 'innerWidth');
      const origInnerH = Object.getOwnPropertyDescriptor(window, 'innerHeight');
      const origClientW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
      const origClientH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
      const origOffsetW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
      const origOffsetH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
      const origGetRect = HTMLElement.prototype.getBoundingClientRect;
      const origGetComputedStyle = window.getComputedStyle;
      const origResizeObserver = globalThis.ResizeObserver;

      const observers: Array<{ cb: ResizeObserverCallback; targets: Set<Element> }> = [];

      class MockResizeObserver implements ResizeObserver {
        private entry: { cb: ResizeObserverCallback; targets: Set<Element> };
        constructor(cb: ResizeObserverCallback) {
          this.entry = { cb, targets: new Set<Element>() };
          observers.push(this.entry);
        }
        observe(target: Element): void {
          this.entry.targets.add(target);
        }
        unobserve(target: Element): void {
          this.entry.targets.delete(target);
        }
        disconnect(): void {
          this.entry.targets.clear();
        }
      }

      Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => state.innerWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => state.innerHeight });
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get() {
          const el = this as HTMLElement;
          if (el.classList?.contains('ash-paper-surface')) return state.clientWidth;
          return origClientW?.get ? origClientW.get.call(this) : 0;
        },
      });
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
        configurable: true,
        get() {
          const el = this as HTMLElement;
          if (el.classList?.contains('ash-paper-surface') && state.clientHeight !== undefined) {
            return state.clientHeight;
          }
          return origClientH?.get ? origClientH.get.call(this) : 0;
        },
      });
      Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
        configurable: true,
        get() {
          const el = this as HTMLElement;
          if (el.classList?.contains('ash-paper-surface')) return state.offsetWidth;
          return origOffsetW?.get ? origOffsetW.get.call(this) : 0;
        },
      });
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
        configurable: true,
        get() {
          const el = this as HTMLElement;
          if (el.classList?.contains('ash-paper-surface') && state.offsetHeight !== undefined) {
            return state.offsetHeight;
          }
          return origOffsetH?.get ? origOffsetH.get.call(this) : 0;
        },
      });
      HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
        const el = this as HTMLElement;
        if (el.classList?.contains('ash-paper-surface')) {
          const w =
            state.offsetWidth === state.clientWidth
              ? state.exactPaddingBoxWidth
              : state.exactPaddingBoxWidth + (state.offsetWidth - state.clientWidth);
          return {
            left: 0,
            top: 0,
            right: w,
            bottom: state.innerHeight,
            width: w,
            height: state.innerHeight,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return origGetRect.call(this);
      };
      window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
        const base = origGetComputedStyle.call(window, el, pseudo);
        if (!state.useNativeComputedStyle && el.classList?.contains('ash-paper-surface')) {
          return new Proxy(base, {
            get(target, prop) {
              if (prop === 'paddingInlineStart' || prop === 'paddingLeft') {
                return state.padStart ?? '';
              }
              if (prop === 'paddingInlineEnd' || prop === 'paddingRight') {
                return state.padEnd ?? '';
              }
              if (
                (prop === 'paddingBlockStart' || prop === 'paddingTop') &&
                state.padBlockStart !== undefined
              ) {
                return state.padBlockStart ?? '';
              }
              if (
                (prop === 'paddingBlockEnd' || prop === 'paddingBottom') &&
                state.padBlockEnd !== undefined
              ) {
                return state.padBlockEnd ?? '';
              }
              if (prop === 'overflowX' && state.overflowX !== undefined) {
                return state.overflowX;
              }
              if (prop === 'overflowY' && state.overflowY !== undefined) {
                return state.overflowY;
              }
              const value = Reflect.get(target, prop, target);
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
        }
        return base;
      }) as typeof window.getComputedStyle;
      globalThis.ResizeObserver = MockResizeObserver;

      const parseNum = (v: string | null) => (v && v.endsWith('px') ? Number.parseFloat(v) : 0);

      const notifyResizeObserver = (overrideContentWidth?: number, overrideContentHeight?: number) => {
        const surface = container?.querySelector<HTMLElement>('.ash-paper-surface');
        if (!surface) return;
        const padSum = parseNum(state.padStart) + parseNum(state.padEnd);
        const contentW =
          overrideContentWidth ?? Math.max(0, state.exactPaddingBoxWidth - padSum);
        const contentH = overrideContentHeight ?? state.clientHeight ?? state.innerHeight;
        const borderH = state.offsetHeight ?? state.innerHeight;
        for (const obs of observers) {
          if (!obs.targets.has(surface)) continue;
          const entry = {
            target: surface,
            contentRect: {
              width: contentW,
              height: contentH,
              x: 0,
              y: 0,
              top: 0,
              left: 0,
              right: contentW,
              bottom: contentH,
              toJSON: () => ({}),
            } as DOMRectReadOnly,
            contentBoxSize: [{ inlineSize: contentW, blockSize: contentH }],
            borderBoxSize: [{ inlineSize: state.offsetWidth, blockSize: borderH }],
            devicePixelContentBoxSize: [{ inlineSize: Math.round(contentW), blockSize: Math.round(contentH) }],
          } as unknown as ResizeObserverEntry;
          obs.cb([entry], {} as ResizeObserver);
        }
      };

      const readPageGeometry = () => {
        const surface = container!.querySelector<HTMLElement>('.ash-paper-surface')!;
        const stack = surface.firstElementChild as HTMLElement;
        const firstPage = stack.firstElementChild as HTMLElement;
        return {
          surface,
          minWidthPx: Number.parseFloat(stack.style.minWidth),
          stackMinHeightPx: Number.parseFloat(stack.style.minHeight),
          widthPx: Number.parseFloat(firstPage.style.width),
          heightPx: Number.parseFloat(firstPage.style.height),
        };
      };

      const restore = () => {
        if (origInnerW) Object.defineProperty(window, 'innerWidth', origInnerW);
        if (origInnerH) Object.defineProperty(window, 'innerHeight', origInnerH);
        if (origClientW) {
          Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientW);
        } else {
          delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
        }
        if (origClientH) {
          Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientH);
        } else {
          delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
        }
        if (origOffsetW) {
          Object.defineProperty(HTMLElement.prototype, 'offsetWidth', origOffsetW);
        } else {
          delete (HTMLElement.prototype as { offsetWidth?: number }).offsetWidth;
        }
        if (origOffsetH) {
          Object.defineProperty(HTMLElement.prototype, 'offsetHeight', origOffsetH);
        } else {
          delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
        }
        HTMLElement.prototype.getBoundingClientRect = origGetRect;
        window.getComputedStyle = origGetComputedStyle;
        globalThis.ResizeObserver = origResizeObserver;
      };

      return { state, notifyResizeObserver, readPageGeometry, restore };
    }

    it('không tràn ngang ở Vừa trang tại đủ 12 mốc D3 và dải 640–2048 px (cả hai trạng thái ghim mục lục & scrollbar dọc)', async () => {
      const cases = [
        // 12 mốc biên Windows D3 (khung cao 820, rail 52, scrollbar dọc 10 px)
        { label: '766 overlay p-3', innerWidth: 766, clientWidth: 702, exactPaddingBox: 702, pad: 12, expectedWidth: 678 },
        { label: '767 overlay p-3', innerWidth: 767, clientWidth: 703, exactPaddingBox: 703, pad: 12, expectedWidth: 679 },
        { label: '767.5 overlay p-3', innerWidth: 767.5, clientWidth: 704, exactPaddingBox: 703.5, pad: 12, expectedWidth: 679 },
        { label: '767.98 overlay p-3', innerWidth: 767.98, clientWidth: 704, exactPaddingBox: 703.98, pad: 12, expectedWidth: 679 },
        { label: '768 overlay md:p-4', innerWidth: 768, clientWidth: 704, exactPaddingBox: 704, pad: 16, expectedWidth: 672 },
        { label: '769 overlay md:p-4', innerWidth: 769, clientWidth: 705, exactPaddingBox: 705, pad: 16, expectedWidth: 673 },
        { label: '1022 pinned md:p-4', innerWidth: 1022, clientWidth: 670, exactPaddingBox: 670, pad: 16, expectedWidth: 638 },
        { label: '1023 pinned md:p-4', innerWidth: 1023, clientWidth: 671, exactPaddingBox: 671, pad: 16, expectedWidth: 639 },
        { label: '1023.5 pinned md:p-4', innerWidth: 1023.5, clientWidth: 672, exactPaddingBox: 671.5, pad: 16, expectedWidth: 639 },
        { label: '1023.98 pinned md:p-4', innerWidth: 1023.98, clientWidth: 672, exactPaddingBox: 671.98, pad: 16, expectedWidth: 639 },
        { label: '1024 pinned md:p-4', innerWidth: 1024, clientWidth: 672, exactPaddingBox: 672, pad: 16, expectedWidth: 640 },
        { label: '1025 pinned md:p-4', innerWidth: 1025, clientWidth: 673, exactPaddingBox: 673, pad: 16, expectedWidth: 641 },
        // Dải rộng 640–2048 px và đối xứng trạng thái ghim mục lục + mốc 1280×820 (7bc9f36-r2)
        { label: '640 rail-collapsed p-3', innerWidth: 640, clientWidth: 576, exactPaddingBox: 576, pad: 12, expectedWidth: 552 },
        { label: '640 rail-expanded p-3', innerWidth: 640, clientWidth: 388, exactPaddingBox: 388, pad: 12, expectedWidth: 364 },
        { label: '1024 unpinned md:p-4', innerWidth: 1024, clientWidth: 960, exactPaddingBox: 960, pad: 16, expectedWidth: 920 },
        { label: '1280 pinned md:p-4 (r2)', innerWidth: 1280, clientWidth: 928, exactPaddingBox: 928, pad: 16, expectedWidth: 896 },
        { label: '2048 pinned md:p-4', innerWidth: 2048, clientWidth: 1696, exactPaddingBox: 1696, pad: 16, expectedWidth: 920 },
      ];

      const sim = installViewportSim({
        innerWidth: 766,
        innerHeight: 820,
        clientWidth: 702,
        offsetWidth: 712,
        exactPaddingBoxWidth: 702,
        padStart: '12px',
        padEnd: '12px',
        overflowX: 'auto',
        overflowY: 'auto',
      });

      try {
        await act(async () => {
          root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={4} />);
        });

        for (const item of cases) {
          sim.state.innerWidth = item.innerWidth;
          sim.state.clientWidth = item.clientWidth;
          sim.state.offsetWidth = item.clientWidth + 10;
          sim.state.exactPaddingBoxWidth = item.exactPaddingBox;
          sim.state.padStart = `${item.pad}px`;
          sim.state.padEnd = `${item.pad}px`;

          await act(async () => {
            sim.notifyResizeObserver();
          });

          const { widthPx, minWidthPx } = sim.readPageGeometry();
          const totalPad = item.pad * 2;
          expect(widthPx, item.label).toBe(item.expectedWidth);
          expect(minWidthPx, item.label).toBe(widthPx);
          expect(widthPx + totalPad, `${item.label}: không vượt padding-box thực`).toBeLessThanOrEqual(
            item.exactPaddingBox + 1e-6,
          );
          expect(widthPx + totalPad, `${item.label}: không tràn clientWidth`).toBeLessThanOrEqual(
            item.clientWidth,
          );
        }
      } finally {
        sim.restore();
      }
    });

    it('cập nhật lại khi padding đổi ở cùng clientWidth (767.98 ↔ 768), đổi ghim mục lục và không cập nhật state lặp khi số đo không đổi', async () => {
      const sim = installViewportSim({
        innerWidth: 767.98,
        innerHeight: 820,
        clientWidth: 704,
        offsetWidth: 714,
        exactPaddingBoxWidth: 703.98,
        padStart: '12px',
        padEnd: '12px',
        overflowX: 'auto',
        overflowY: 'auto',
      });

      let commits = 0;
      const onRender = () => {
        commits += 1;
      };

      try {
        await act(async () => {
          root!.render(
            <Profiler id="pdf-reader-d3" onRender={onRender}>
              <PdfReaderPane book={TEST_BOOK} jumpToPage={4} />
            </Profiler>,
          );
        });
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(sim.readPageGeometry().widthPx).toBe(679);

        // Chuyển 767.98 → 768: clientWidth giữ nguyên 704 nhưng padding tăng 24 → 32 px
        sim.state.innerWidth = 768;
        sim.state.exactPaddingBoxWidth = 704;
        sim.state.padStart = '16px';
        sim.state.padEnd = '16px';
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(sim.readPageGeometry().widthPx).toBe(672);
        expect(sim.readPageGeometry().widthPx + 32).toBeLessThanOrEqual(704);

        // Gọi lại ResizeObserver nhiều lần với đúng số đo cũ -> 0 lần commit thừa (tránh loop layout)
        const commitsAfter768 = commits;
        await act(async () => {
          sim.notifyResizeObserver();
          sim.notifyResizeObserver();
        });
        expect(commits).toBe(commitsAfter768);

        // Chuyển ngược 768 → 767.98 chỉ qua window.resize (không có ResizeObserver) vẫn xóa cache cũ & cập nhật đúng
        sim.state.innerWidth = 767.98;
        sim.state.exactPaddingBoxWidth = 703.98;
        sim.state.padStart = '12px';
        sim.state.padEnd = '12px';
        await act(async () => {
          window.dispatchEvent(new Event('resize'));
        });
        expect(sim.readPageGeometry().widthPx).toBe(680);
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(sim.readPageGeometry().widthPx).toBe(679);

        // Không lặp commit khi cả ResizeObserver lẫn window.resize bắn lại cùng số đo
        await act(async () => {
          window.dispatchEvent(new Event('resize'));
        });
        const commitsSettled = commits;
        await act(async () => {
          sim.notifyResizeObserver();
          window.dispatchEvent(new Event('resize'));
        });
        expect(commits).toBe(commitsSettled);

        // Bật/tắt ghim mục lục tại 1024 px: clientWidth đổi 960 ↔ 672 ở cùng padding 32 px
        sim.state.innerWidth = 1024;
        sim.state.clientWidth = 960;
        sim.state.offsetWidth = 970;
        sim.state.exactPaddingBoxWidth = 960;
        sim.state.padStart = '16px';
        sim.state.padEnd = '16px';
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(sim.readPageGeometry().widthPx).toBe(920);

        sim.state.clientWidth = 672;
        sim.state.offsetWidth = 682;
        sim.state.exactPaddingBoxWidth = 672;
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(sim.readPageGeometry().widthPx).toBe(640);
        expect(container!.querySelector<HTMLInputElement>('input[aria-label*="Nhảy tới"]')?.value).toBe('5');
      } finally {
        sim.restore();
      }
    });

    it('xử lý đúng device scale phân số (DPR 1.25 / 1.5), cỡ chữ 130% / 200% và chế độ compact', async () => {
      const sim = installViewportSim({
        innerWidth: 1024,
        innerHeight: 820,
        // 877 physical px @ DPR 1.25 => 701.6 CSS px (clientWidth làm tròn lên 702)
        clientWidth: 702,
        offsetWidth: 712,
        exactPaddingBoxWidth: 701.6,
        padStart: '16px',
        padEnd: '16px',
        overflowX: 'auto',
        overflowY: 'auto',
      });

      try {
        await act(async () => {
          root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={4} />);
        });
        await act(async () => {
          sim.notifyResizeObserver();
        });
        // 669 * 1.25 + 40 = 876.25 <= 877 physical px (0 tràn vật lý, không bung scrollbar ngang)
        expect(sim.readPageGeometry().widthPx).toBe(669);
        expect(sim.readPageGeometry().widthPx * 1.25 + 40).toBeLessThanOrEqual(877);

        // 1054 physical px @ DPR 1.5 => 702.6667 CSS px (clientWidth 703)
        sim.state.clientWidth = 703;
        sim.state.offsetWidth = 713;
        sim.state.exactPaddingBoxWidth = 1054 / 1.5;
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(sim.readPageGeometry().widthPx).toBe(670);
        expect(sim.readPageGeometry().widthPx * 1.5 + 48).toBeLessThanOrEqual(1054);

        // Cỡ chữ 130%: p-3 = 15.6 px mỗi bên (31.2 px tổng) và md:p-4 = 20.8 px mỗi bên (41.6 px tổng)
        sim.state.clientWidth = 704;
        sim.state.offsetWidth = 714;
        sim.state.exactPaddingBoxWidth = 704;
        sim.state.padStart = '15.6px';
        sim.state.padEnd = '15.6px';
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(sim.readPageGeometry().widthPx).toBe(672);
        expect(sim.readPageGeometry().widthPx + 31.2).toBeLessThanOrEqual(704);

        sim.state.padStart = '20.8px';
        sim.state.padEnd = '20.8px';
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(sim.readPageGeometry().widthPx).toBe(662);
        expect(sim.readPageGeometry().widthPx + 41.6).toBeLessThanOrEqual(704);

        // Cỡ chữ 200% ở chế độ compact (MobileEvidenceSheet / WorkbenchSplit): p-3 = 24 px mỗi bên (48 px tổng)
        sim.state.innerWidth = 388;
        sim.state.clientWidth = 388;
        sim.state.offsetWidth = 388;
        sim.state.exactPaddingBoxWidth = 388;
        sim.state.padStart = '24px';
        sim.state.padEnd = '24px';
        await act(async () => {
          root!.render(<PdfReaderPane compact book={TEST_BOOK} jumpToPage={2} />);
        });
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(sim.readPageGeometry().widthPx).toBe(340);
        expect(sim.readPageGeometry().widthPx + 48).toBeLessThanOrEqual(388);
      } finally {
        sim.restore();
      }
    });

    it('giữ nguyên Khử lề 118% trên AVD phoneL (454×588 khớp 7bc9f36-r2), hết tràn +8 px ở immersive ngang hẹp và xoay dọc ↔ ngang', async () => {
      // AVD phoneL: 1080×2400 @ 440 dpi (DPR 2.75) => 392.7273 × 872.7273 CSS px, overlay scrollbar
      const sim = installViewportSim({
        innerWidth: 393,
        innerHeight: 873,
        clientWidth: 393,
        offsetWidth: 393,
        exactPaddingBoxWidth: 1080 / 2.75,
        padStart: '8px',
        padEnd: '8px',
        overflowX: 'auto',
        overflowY: 'auto',
      });

      // Đồng bộ CSS reader-immersive.css thực: 4px mỗi bên khi data-portrait-compact="true", 8px khi immersive thường
      const origGetComputedStyle = window.getComputedStyle;
      window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
        if (el.classList?.contains('ash-paper-surface')) {
          const reader = el.closest('.pdf-reader') as HTMLElement | null;
          const pad = reader?.dataset.portraitCompact === 'true' ? '4px' : '8px';
          sim.state.padStart = pad;
          sim.state.padEnd = pad;
        }
        return origGetComputedStyle.call(window, el, pseudo);
      }) as typeof window.getComputedStyle;

      try {
        await act(async () => {
          root!.render(<PdfReaderPane book={TEST_BOOK} immersiveTouch />);
        });
        await act(async () => {
          sim.notifyResizeObserver();
        });

        const reader = container!.querySelector<HTMLElement>('.pdf-reader')!;
        expect(reader.dataset.immersive).toBe('true');
        expect(reader.dataset.portraitCompact).toBe('true');
        expect(reader.dataset.fitMode).toBe('trim');
        expect(reader.dataset.scalePermille).toBe('1180');

        // Khử lề 118% trên AVD phoneL phải giữ đúng 454×588 px như ảnh mốc 7bc9f36-r2
        const trimGeom = sim.readPageGeometry();
        expect(trimGeom.widthPx).toBe(454);
        expect(trimGeom.heightPx).toBe(588);

        // Chuyển sang Vừa trang (100%): 384 * 2.75 + 22 = 1078 <= 1080 physical px (0 tràn)
        const toneBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-tone-toggle"]')!;
        await act(async () => {
          toneBtn.click();
        });
        const fitPageBtn = document.querySelector<HTMLButtonElement>('dialog.pdf-display-popover [data-fit-option="page"]')!;
        await act(async () => {
          fitPageBtn.click();
        });
        expect(reader.dataset.fitMode).toBe('page');
        expect(reader.dataset.scalePermille).toBe('1000');
        const pageGeom = sim.readPageGeometry();
        expect(pageGeom.widthPx).toBe(384);
        expect(pageGeom.widthPx * 2.75 + 22).toBeLessThanOrEqual(1080);

        // Xoay ngang sang khung hẹp 640×360 (immersive không còn portrait-compact, padding = 8+8 = 16 px)
        sim.state.innerWidth = 640;
        sim.state.innerHeight = 360;
        sim.state.clientWidth = 640;
        sim.state.offsetWidth = 640;
        sim.state.exactPaddingBoxWidth = 640;
        await act(async () => {
          window.dispatchEvent(new Event('resize'));
        });
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(reader.dataset.portraitCompact).toBeUndefined();
        expect(reader.dataset.fitMode).toBe('page');
        expect(sim.readPageGeometry().widthPx).toBe(624);
        expect(sim.readPageGeometry().widthPx + 16).toBeLessThanOrEqual(640);

        // NP05J dọc (1504×2400 @ 360 dpi => 668.444×1066.667 CSS px) và xoay ngang (1066.667×668.444)
        sim.state.innerWidth = 668;
        sim.state.innerHeight = 1067;
        sim.state.clientWidth = 668;
        sim.state.offsetWidth = 668;
        sim.state.exactPaddingBoxWidth = 1504 / 2.25;
        await act(async () => {
          window.dispatchEvent(new Event('resize'));
        });
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(reader.dataset.portraitCompact).toBe('true');
        expect(sim.readPageGeometry().widthPx).toBe(660);
        expect(sim.readPageGeometry().widthPx + 8).toBeLessThanOrEqual(1504 / 2.25);

        sim.state.innerWidth = 1067;
        sim.state.innerHeight = 668;
        sim.state.clientWidth = 1067;
        sim.state.offsetWidth = 1067;
        sim.state.exactPaddingBoxWidth = 2400 / 2.25;
        await act(async () => {
          window.dispatchEvent(new Event('resize'));
        });
        await act(async () => {
          sim.notifyResizeObserver();
        });
        expect(reader.dataset.portraitCompact).toBeUndefined();
        expect(reader.dataset.fitMode).toBe('page');
        expect(sim.readPageGeometry().widthPx).toBe(920);
        expect(sim.readPageGeometry().widthPx + 16).toBeLessThanOrEqual(2400 / 2.25);
      } finally {
        window.getComputedStyle = origGetComputedStyle;
        sim.restore();
      }
    });

    it('bảo toàn zoom chủ động 100% → 150% → 200% → 100%, minWidth cuộn ngang, điều hướng và khóa IME', async () => {
      const sim = installViewportSim({
        innerWidth: 768,
        innerHeight: 820,
        clientWidth: 704,
        offsetWidth: 714,
        exactPaddingBoxWidth: 704,
        padStart: '16px',
        padEnd: '16px',
        overflowX: 'auto',
        overflowY: 'auto',
      });

      try {
        await act(async () => {
          root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={4} />);
        });
        await act(async () => {
          sim.notifyResizeObserver();
        });

        const reader = container!.querySelector<HTMLElement>('.pdf-reader')!;
        expect(sim.readPageGeometry().widthPx).toBe(672);

        const toneBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-tone-toggle"]')!;
        await act(async () => {
          toneBtn.click();
        });

        // 100% → 150%: giữ minWidth rộng hơn khung để cuộn đủ hai mép
        const preset150 = document.querySelector<HTMLButtonElement>('dialog.pdf-display-popover [data-zoom-preset="1500"]')!;
        await act(async () => {
          preset150.click();
        });
        expect(reader.dataset.fitMode).toBe('manual');
        expect(reader.dataset.scalePermille).toBe('1500');
        expect(sim.readPageGeometry().widthPx).toBe(1008);
        expect(sim.readPageGeometry().minWidthPx).toBe(1008);

        // 150% → 200%: bật Quad 2×2
        const preset200 = document.querySelector<HTMLButtonElement>('dialog.pdf-display-popover [data-zoom-preset="2000"]')!;
        await act(async () => {
          preset200.click();
        });
        expect(sim.readPageGeometry().widthPx).toBe(1344);
        expect(container!.querySelector('[data-page-canvas="4"]')?.getAttribute('data-quad-mode')).toBe('true');

        // 200% → 100%: trở lại Vừa trang không tràn và trả scrollLeft = 0
        const surface = sim.readPageGeometry().surface;
        surface.scrollLeft = 240;
        const preset100 = document.querySelector<HTMLButtonElement>('dialog.pdf-display-popover [data-zoom-preset="1000"]')!;
        await act(async () => {
          preset100.click();
        });
        expect(reader.dataset.fitMode).toBe('page');
        expect(sim.readPageGeometry().widthPx).toBe(672);
        expect(surface.scrollLeft).toBe(0);

        // Phím tắt phóng to bị chặn khi IME đang tổ hợp (keyCode 229 / isComposing)
        const closePop = document.querySelector<HTMLButtonElement>('dialog.pdf-display-popover button[aria-label="Đóng tùy chọn hiển thị"]')!;
        await act(async () => {
          closePop.click();
        });
        const imeZoom = new KeyboardEvent('keydown', { key: '=', ctrlKey: true, bubbles: true, cancelable: true });
        Object.defineProperty(imeZoom, 'isComposing', { value: true });
        Object.defineProperty(imeZoom, 'keyCode', { value: 229 });
        await act(async () => {
          window.dispatchEvent(imeZoom);
        });
        expect(reader.dataset.scalePermille).toBe('1000');
      } finally {
        sim.restore();
      }
    });

    it('bảo vệ jsdom thiếu computed padding và clientWidth=0, đồng thời tôn trọng padding 0px thực ở runtime', async () => {
      // 1) jsdom mặc định: clientWidth = 0, không nạp stylesheet
      await act(async () => {
        root!.render(<PdfReaderPane book={TEST_BOOK} />);
      });
      const defaultSurface = container!.querySelector<HTMLElement>('.ash-paper-surface')!;
      const defaultFirstPage = defaultSurface.firstElementChild!.firstElementChild as HTMLElement;
      expect(Number.parseFloat(defaultFirstPage.style.width)).toBe(728);
      await act(async () => {
        root!.render(null);
      });

      // 2) jsdom có clientWidth > 0 nhưng thiếu computed padding (trả 0px & overflow: visible, 0 styleSheets)
      const sim = installViewportSim({
        innerWidth: 766,
        innerHeight: 820,
        clientWidth: 702,
        offsetWidth: 712,
        exactPaddingBoxWidth: 702,
        padStart: null,
        padEnd: null,
        useNativeComputedStyle: true,
      });

      try {
        await act(async () => {
          root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={1} />);
        });
        await act(async () => {
          sim.notifyResizeObserver();
        });
        // Fallback an toàn (24 px ở innerWidth < 768), không sụp về 0 và không tràn giả
        expect(sim.readPageGeometry().widthPx).toBe(678);

        // 3) Runtime thực có padding-inline = 0px (overflow: auto đã áp từ CSS): không tạo số đệm giả
        sim.state.useNativeComputedStyle = false;
        sim.state.padStart = '0px';
        sim.state.padEnd = '0px';
        sim.state.overflowX = 'auto';
        sim.state.overflowY = 'auto';
        await act(async () => {
          sim.notifyResizeObserver(702);
        });
        expect(sim.readPageGeometry().widthPx).toBe(702);
      } finally {
        sim.restore();
      }
    });

    it('chặn vòng dao động scrollbar 2 chiều (550×740 ↔ 540×730) trên PDF 1 trang ở Vừa trang và nhả khóa khi đổi kích thước, TOC, tài liệu, padding hoặc zoom', async () => {
      const SCROLLBAR_W = 10;
      const ONE_PAGE_LETTER: LibraryBook = {
        ...TEST_BOOK,
        id: '33333333-3333-4333-8333-333333333333',
        title: 'Synthetic One-Page Letter',
        pageCount: 1,
      };
      const ONE_PAGE_LANDSCAPE: LibraryBook = {
        ...TEST_BOOK,
        id: '44444444-4444-4444-8444-444444444444',
        title: 'Synthetic One-Page Landscape',
        pageCount: 1,
      };

      const mockBookMeta = (book: LibraryBook, widthPt: number, heightPt: number) => {
        mockedApi.libraryOpenBook.mockImplementation(async (id: string) => ({
          book: id === ONE_PAGE_LANDSCAPE.id ? ONE_PAGE_LANDSCAPE : ONE_PAGE_LETTER,
          metadata: {
            bookId: id,
            pageCount: 1,
            firstPageWidthPt: widthPt,
            firstPageHeightPt: heightPt,
            title: book.title,
            author: book.authors,
            openMs: 5,
          },
          position: null,
        }));
        mockedApi.libraryGetPageMetricsWindow.mockImplementation(async () => [
          { pageIndex: 0, widthPt, heightPt, label: '1' },
        ]);
      };

      mockBookMeta(ONE_PAGE_LETTER, 612, 792);

      const sim = installViewportSim({
        innerWidth: 900,
        innerHeight: 820,
        clientWidth: 550,
        clientHeight: 740,
        offsetWidth: 550,
        offsetHeight: 740,
        exactPaddingBoxWidth: 550,
        padStart: '16px',
        padEnd: '16px',
        padBlockStart: '16px',
        padBlockEnd: '16px',
        overflowX: 'auto',
        overflowY: 'auto',
      });

      const parsePx = (v: string | null | undefined) => (v && v.endsWith('px') ? Number.parseFloat(v) : 0);

      // Mô phỏng hợp đồng 2 chiều overflow: auto (dọc + ngang, scrollbar cổ điển 10 px) + ResizeObserver (content-box) của Blink
      let lastObservedContentW = -1;
      let lastObservedContentH = -1;
      const runFramesUntilSettled = async (maxFrames = 12) => {
        const trace: Array<{
          clientWidth: number;
          clientHeight: number;
          widthPx: number;
          scrollWidth: number;
          scrollHeight: number;
          hasV: boolean;
          hasH: boolean;
        }> = [];
        for (let frame = 0; frame < maxFrames; frame += 1) {
          const geom = sim.readPageGeometry();
          const padInline = parsePx(sim.state.padStart) + parsePx(sim.state.padEnd);
          const padBlock = parsePx(sim.state.padBlockStart) + parsePx(sim.state.padBlockEnd);
          const outerW = sim.state.offsetWidth;
          const outerH = sim.state.offsetHeight ?? 0;
          const scrollWidth = Math.max(geom.widthPx, geom.minWidthPx) + padInline;
          const scrollHeight = padBlock + Math.max(geom.heightPx, geom.stackMinHeightPx);

          // Một trục tràn bật scrollbar 10 px có thể kéo trục kia tràn theo ngay trong cùng lượt layout Blink
          let hasV = scrollHeight > outerH;
          let hasH = scrollWidth > (hasV ? outerW - SCROLLBAR_W : outerW);
          if (hasH && !hasV) {
            hasV = scrollHeight > outerH - SCROLLBAR_W;
          }
          const nextClientWidth = hasV ? outerW - SCROLLBAR_W : outerW;
          const nextClientHeight = hasH ? outerH - SCROLLBAR_W : outerH;
          const nextContentW = nextClientWidth - padInline;
          const nextContentH = nextClientHeight - padBlock;

          trace.push({
            clientWidth: nextClientWidth,
            clientHeight: nextClientHeight,
            widthPx: geom.widthPx,
            scrollWidth,
            scrollHeight,
            hasV,
            hasH,
          });

          if (
            nextClientWidth === sim.state.clientWidth &&
            nextClientHeight === sim.state.clientHeight &&
            nextContentW === lastObservedContentW &&
            nextContentH === lastObservedContentH
          ) {
            return { settled: true, frames: frame + 1, trace };
          }

          sim.state.clientWidth = nextClientWidth;
          sim.state.clientHeight = nextClientHeight;
          sim.state.exactPaddingBoxWidth = nextClientWidth;
          lastObservedContentW = nextContentW;
          lastObservedContentH = nextContentH;

          await act(async () => {
            sim.notifyResizeObserver(nextContentW, nextContentH);
          });
        }
        return { settled: false, frames: maxFrames, trace };
      };

      let commits = 0;
      const onRender = () => {
        commits += 1;
      };

      try {
        // 0) Ca không có thanh cuộn (khung đủ cao 550×752 từ mount đầu với placeholder rộng 728): phải nở đủ 518 px, 0 scrollbar
        sim.state.offsetHeight = 752;
        sim.state.clientWidth = 540;
        sim.state.clientHeight = 742;
        sim.state.exactPaddingBoxWidth = 540;
        await act(async () => {
          root!.render(
            <Profiler id="pdf-reader-minor1" onRender={onRender}>
              <PdfReaderPane book={ONE_PAGE_LETTER} />
            </Profiler>,
          );
        });
        const initialTall = await runFramesUntilSettled(12);
        expect(initialTall.settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(518);
        expect(initialTall.trace.at(-1)?.hasV).toBe(false);
        expect(initialTall.trace.at(-1)?.hasH).toBe(false);

        // 1) Vùng dao động 2 chiều 550×740 (md:p-4 = 32): 518 -> scrollHeight 742 > 740 bật scrollbar dọc 540 VÀ scrollbar ngang tạm thời kéo clientHeight 740 -> 730 (offsetHeight vẫn 740) -> 508 -> tắt cả 2 scrollbar về 550×740
        sim.state.offsetHeight = 740;
        sim.state.clientHeight = 740;
        const firstRun = await runFramesUntilSettled(12);
        expect(
          firstRun.trace.some((step) => step.clientWidth === 540 && step.clientHeight === 730 && step.hasV && step.hasH),
          'Phải thực sự đi qua trạng thái scrollbar 2 chiều tạm thời 540×730',
        ).toBe(true);
        expect(firstRun.settled, `Không được lặp 550×740 ↔ 540×730: ${JSON.stringify(firstRun.trace)}`).toBe(true);
        expect(firstRun.frames).toBeLessThanOrEqual(4);
        expect(sim.readPageGeometry().widthPx).toBe(508);
        expect(firstRun.trace.at(-1)?.hasV).toBe(false);
        expect(firstRun.trace.at(-1)?.hasH).toBe(false);
        expect(sim.readPageGeometry().widthPx + 32).toBeLessThanOrEqual(sim.state.clientWidth);

        // Không phát sinh commit thừa khi observer bắn lặp trong trạng thái đã khóa
        const commitsAfterLock = commits;
        await act(async () => {
          sim.notifyResizeObserver(sim.state.clientWidth - 32, (sim.state.clientHeight ?? 740) - 32);
        });
        expect(commits).toBe(commitsAfterLock);

        // 2) Khung nở thực về chiều cao (550×740 → 550×752): phải nhả khóa và nở lại đủ 518 px, 0 scrollbar
        sim.state.offsetHeight = 752;
        const afterTaller = await runFramesUntilSettled(12);
        expect(afterTaller.settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(518);
        expect(afterTaller.trace.at(-1)?.hasV).toBe(false);
        expect(afterTaller.trace.at(-1)?.hasH).toBe(false);

        // 3) Quay lại 550×740 (ổn định 508), rồi mở rộng bề rộng khung / bỏ ghim TOC (+288 px: 550 → 838): nhả khóa sang 796 px (có scrollbar dọc, 0 scrollbar ngang)
        sim.state.offsetHeight = 740;
        expect((await runFramesUntilSettled(12)).settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(508);

        sim.state.offsetWidth = 838;
        const afterUnpinToc = await runFramesUntilSettled(12);
        expect(afterUnpinToc.settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(796);
        expect(afterUnpinToc.trace.at(-1)?.hasV).toBe(true);
        expect(afterUnpinToc.trace.at(-1)?.hasH).toBe(false);

        // 4) Quay lại 550×740 (ghim TOC, ổn định 508), rồi đổi sang tài liệu 1 trang khổ ngang: nhả khóa nở đủ 518 px
        sim.state.offsetWidth = 550;
        expect((await runFramesUntilSettled(12)).settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(508);

        mockBookMeta(ONE_PAGE_LANDSCAPE, 792, 612);
        await act(async () => {
          root!.render(
            <Profiler id="pdf-reader-minor1" onRender={onRender}>
              <PdfReaderPane book={ONE_PAGE_LANDSCAPE} />
            </Profiler>,
          );
        });
        const afterLandscapeBook = await runFramesUntilSettled(12);
        expect(afterLandscapeBook.settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(518);
        expect(afterLandscapeBook.trace.at(-1)?.hasV).toBe(false);
        expect(afterLandscapeBook.trace.at(-1)?.hasH).toBe(false);

        // 5) Quay lại sách dọc 550×740 (ổn định 508), rồi đổi padding 32 → 24 cùng khung: nhả khóa và ổn định mức mới 516 px
        mockBookMeta(ONE_PAGE_LETTER, 612, 792);
        await act(async () => {
          root!.render(
            <Profiler id="pdf-reader-minor1" onRender={onRender}>
              <PdfReaderPane book={ONE_PAGE_LETTER} />
            </Profiler>,
          );
        });
        expect((await runFramesUntilSettled(12)).settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(508);

        sim.state.padStart = '12px';
        sim.state.padEnd = '12px';
        sim.state.padBlockStart = '12px';
        sim.state.padBlockEnd = '12px';
        const afterPadChange = await runFramesUntilSettled(12);
        expect(afterPadChange.settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(516);
        expect(sim.readPageGeometry().widthPx + 24).toBeLessThanOrEqual(sim.state.clientWidth);

        // 6) Đổi lại padding 32 -> zoom chủ động 100% → 150% → 100% (150% bật đủ cả 2 thanh cuộn 540×730, về 100% ổn định 508 và hết scrollbar)
        sim.state.padStart = '16px';
        sim.state.padEnd = '16px';
        sim.state.padBlockStart = '16px';
        sim.state.padBlockEnd = '16px';
        expect((await runFramesUntilSettled(12)).settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(508);

        const toneBtn = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-tone-toggle"]')!;
        await act(async () => {
          toneBtn.click();
        });
        const preset150 = document.querySelector<HTMLButtonElement>(
          'dialog.pdf-display-popover [data-zoom-preset="1500"]',
        )!;
        await act(async () => {
          preset150.click();
        });
        const at150 = await runFramesUntilSettled(12);
        expect(at150.settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(762);
        expect(at150.trace.at(-1)?.hasV).toBe(true);
        expect(at150.trace.at(-1)?.hasH).toBe(true);

        const preset100 = document.querySelector<HTMLButtonElement>(
          'dialog.pdf-display-popover [data-zoom-preset="1000"]',
        )!;
        await act(async () => {
          preset100.click();
        });
        const afterReturnFit = await runFramesUntilSettled(12);
        expect(afterReturnFit.settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(508);
        expect(afterReturnFit.trace.at(-1)?.hasV).toBe(false);
        expect(afterReturnFit.trace.at(-1)?.hasH).toBe(false);

        // 7) Vào vùng dao động từ phía đã bật scrollbar dọc (550×700 → 550×740): vẫn ổn định 508 không lặp
        sim.state.offsetHeight = 700;
        const at700 = await runFramesUntilSettled(12);
        expect(at700.settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(508);
        expect(at700.trace.at(-1)?.hasV).toBe(true);
        expect(at700.trace.at(-1)?.hasH).toBe(false);

        sim.state.offsetHeight = 740;
        const fromShorter = await runFramesUntilSettled(12);
        expect(fromShorter.settled).toBe(true);
        expect(sim.readPageGeometry().widthPx).toBe(508);
        expect(fromShorter.trace.at(-1)?.hasV).toBe(false);
        expect(fromShorter.trace.at(-1)?.hasH).toBe(false);
      } finally {
        sim.restore();
      }
    });

    it('RM-16d1 · toàn bộ bề mặt Reader (toolbar, popover, tìm kiếm, đánh dấu, pill bôi chọn, khung highlight, scrubber) dùng .ash-btn/.ash-seg, 0 disabled:opacity-* và 0 md:min-h-* đè chạm', async () => {
      const assertCleanControls = (scope: ParentNode, label: string) => {
        const controls = Array.from(scope.querySelectorAll<HTMLElement>('button, input, select, textarea'));
        expect(controls.length, `${label} thiếu điều khiển`).toBeGreaterThan(0);
        for (const el of controls) {
          // 3 nút giữ mốc ds-ratchet/ds-test (nâng 48px qua CSS nền control-states/reader-controls).
          if (
            el.hasAttribute('data-highlight-pin') ||
            el.getAttribute('data-testid') === 'pdf-search-input' ||
            el.getAttribute('data-testid') === 'pdf-peek-original-btn'
          ) continue;
          const cls = el.getAttribute('class') ?? '';
          expect(cls, `${label} còn lớp nút cũ`).not.toMatch(/\b(?:primary-btn|secondary-btn|ghost-btn|icon-btn|segmented-btn)\b/);
          expect(cls, `${label} còn disabled:opacity-*`).not.toMatch(/\bdisabled:opacity-/);
          expect(cls, `${label} còn md:min-h-* đè chạm`).not.toMatch(/(?:^|\s)(?:sm|md|lg|xl|2xl):(?:min-)?h-(?:\d+(?:\.\d+)?|\[[^\]]+\])(?=\s|$)/);
        }
      };

      await act(async () => {
        root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} onCreateClozeFromHighlight={vi.fn()} />);
      });
      await act(async () => {
        await Promise.resolve();
      });

      // Mở tìm kiếm, đánh dấu trang và popover hiển thị
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="pdf-search-toggle"]')!.click();
        container!.querySelector<HTMLButtonElement>('[data-testid="pdf-bookmark-toggle"]')!.click();
        container!.querySelector<HTMLButtonElement>('[data-testid="pdf-tone-toggle"]')!.click();
      });

      const fitGroup = container!.querySelector<HTMLElement>('.pdf-fit-group');
      expect(fitGroup?.classList.contains('ash-seg-group')).toBe(true);
      const fitButtons = Array.from(fitGroup?.querySelectorAll<HTMLButtonElement>('button') ?? []);
      expect(fitButtons).toHaveLength(4);
      for (const btn of fitButtons) {
        expect(btn.classList.contains('ash-seg')).toBe(true);
        expect(btn.classList.contains('min-h-touch')).toBe(true);
      }
      assertCleanControls(container!, 'Reader toolbar + tìm kiếm + đánh dấu + hiển thị');

      // Bôi chọn văn bản nội trang -> mở PdfQuickHighlightPill -> kiểm nút đóng X tròn (data-size="icon") -> mở PdfAnnotationSidebar
      const page0 = container!.querySelector<HTMLElement>('[data-page-canvas="0"]');
      expect(page0).not.toBeNull();
      const textSpan = page0!.querySelector<HTMLElement>('.pdf-text-span');
      expect(textSpan).not.toBeNull();
      vi.spyOn(page0!, 'getBoundingClientRect').mockReturnValue({
        left: 0, top: 0, right: 600, bottom: 800, width: 600, height: 800, x: 0, y: 0, toJSON: () => ({}),
      });
      const range = document.createRange();
      range.setStart(textSpan!.firstChild!, 0);
      range.setEnd(textSpan!.firstChild!, textSpan!.textContent!.length);
      Object.defineProperty(range, 'getClientRects', {
        configurable: true,
        value: () => [
          { left: 60, top: 160, right: 200, bottom: 184, width: 140, height: 24, x: 60, y: 160, toJSON: () => ({}) },
        ],
      });
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      await act(async () => {
        document.dispatchEvent(new Event('selectionchange'));
      });

      const quickPill = container!.querySelector<HTMLElement>('.pdf-quick-pill');
      expect(quickPill).not.toBeNull();
      expect(quickPill!.classList.contains('rounded-full')).toBe(false);
      const quickCloseBtn = quickPill!.querySelector<HTMLButtonElement>('button[aria-label="Bỏ chọn văn bản"]');
      expect(quickCloseBtn?.classList.contains('ash-btn')).toBe(true);
      expect(quickCloseBtn?.getAttribute('data-size')).toBe('icon');
      assertCleanControls(quickPill!, 'PdfQuickHighlightPill');

      const openDraftBtn = quickPill!.querySelector<HTMLButtonElement>('[data-testid="touch-highlight-btn-0"]')!;
      await act(async () => {
        openDraftBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
        sel.removeAllRanges();
      });
      await act(async () => {
        openDraftBtn.click();
      });

      const annotationDialog = container!.querySelector<HTMLElement>('.pdf-annotation');
      expect(annotationDialog).not.toBeNull();
      const colorButtons = annotationDialog!.querySelectorAll<HTMLButtonElement>('.lib-hl-color-btn');
      expect(colorButtons).toHaveLength(5);
      for (const btn of colorButtons) expect(btn.classList.contains('ash-btn')).toBe(true);
      assertCleanControls(annotationDialog!, 'PdfAnnotationSidebar (tạo mới)');

      // Kiểm trực tiếp PdfAnnotationSidebar ở chế độ sửa (có nút Xóa highlight, thẻ đã chọn, gợi ý và Tạo thẻ Cloze)
      const editHost = document.createElement('div');
      document.body.appendChild(editHost);
      const editRoot = createRoot(editHost);
      try {
        await act(async () => {
          editRoot.render(
            <PdfAnnotationSidebar
              highlightDraft={{
                mode: 'edit',
                highlightId: 'hl-1',
                pageIndex: 0,
                rects: [{ x: 0.1, y: 0.2, w: 0.5, h: 0.03 }],
                quotedText: 'Propofol khởi mê tĩnh mạch',
                colorKey: 'amber',
                noteText: 'Liều 1,5–2,5 mg/kg',
                termTags: ['Propofol'],
                suggestedTags: ['Khởi mê'],
                base: { colorKey: 'amber', noteText: 'Liều 1,5–2,5 mg/kg', termTags: ['Propofol'] },
              }}
              customTagInput=""
              isSavingHighlight={false}
              canCreateCloze={true}
              composingRef={{ current: false }}
              isComposing={false}
              onSetComposingState={vi.fn()}
              onCloseDraft={vi.fn()}
              onSelectColor={vi.fn()}
              onNoteChange={vi.fn()}
              onToggleTag={vi.fn()}
              onCustomTagInputChange={vi.fn()}
              onAddCustomTag={vi.fn()}
              onDeleteHighlight={vi.fn()}
              onCreateClozeFromDraft={vi.fn()}
              onSaveHighlight={vi.fn()}
            />,
          );
        });
        expect(editHost.querySelectorAll('.ash-btn.lib-hl-color-btn')).toHaveLength(5);
        expect(editHost.querySelector('.ash-btn.lib-danger-btn')).not.toBeNull();
        expect(editHost.querySelector('.ash-btn.pdf-tag-selected')?.getAttribute('data-size')).toBe('sm');
        expect(editHost.querySelector('.ash-btn.pdf-tag-suggested')?.getAttribute('data-size')).toBe('sm');
        assertCleanControls(editHost, 'PdfAnnotationSidebar (chỉnh sửa)');
      } finally {
        await act(async () => editRoot.unmount());
        editHost.remove();
      }
    });

    it('usePdfAnnotations (#129): gõ thêm khi đang tạo hoặc sửa nhãn dấu trang giữ chữ, lưu lần hai cập nhật đúng dấu trang vừa tạo', async () => {
      mockedApi.libraryListBookmarks.mockResolvedValue([]);
      await act(async () => {
        root!.render(<PdfReaderPane book={TEST_BOOK} jumpToPage={0} />);
      });

      const bmInput = () => container!.querySelector<HTMLInputElement>('input[aria-label="Nhãn dấu trang"]');
      const submitBtn = () => container!.querySelector<HTMLButtonElement>('.pdf-bookmark-form button[type="submit"]')!;
      const typeLabel = (val: string) => act(async () => {
        const input = bmInput()!;
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, val);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });

      // 1) Mở khung tạo dấu trang mới -> gõ "Mốc 1" -> bấm Lưu -> gõ thêm "Mốc 1 sửa tiếp" khi IPC đang bay
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="pdf-bookmark-toggle"]')!.click();
      });
      await typeLabel('Mốc 1');

      let resolveCreate!: (bm: { id: string; bookId: string; pageIndex: number; label: string; createdMs: number; updatedMs: number }) => void;
      mockedApi.libraryCreateBookmark.mockReturnValueOnce(
        new Promise((resolve) => { resolveCreate = resolve; }),
      );
      await act(async () => submitBtn().click());
      expect(mockedApi.libraryCreateBookmark).toHaveBeenCalledExactlyOnceWith(TEST_BOOK.id, 0, 'Mốc 1');

      await typeLabel('Mốc 1 sửa tiếp');
      await act(async () => resolveCreate({
        id: 'bm-created-1',
        bookId: TEST_BOOK.id,
        pageIndex: 0,
        label: 'Mốc 1',
        createdMs: 1000,
        updatedMs: 1000,
      }));

      // Không được đóng khung, phải giữ chữ vừa gõ thêm
      expect(bmInput()).not.toBeNull();
      expect(bmInput()?.value).toBe('Mốc 1 sửa tiếp');
      expect(submitBtn().disabled).toBe(false);

      // Lưu lần 2 phải gọi libraryUpdateBookmark trên đúng bm-created-1, không tạo thêm dấu trang
      let resolveUpdate!: (bm: { id: string; bookId: string; pageIndex: number; label: string; createdMs: number; updatedMs: number }) => void;
      mockedApi.libraryUpdateBookmark.mockReturnValueOnce(
        new Promise((resolve) => { resolveUpdate = resolve; }),
      );
      await act(async () => submitBtn().click());
      expect(mockedApi.libraryCreateBookmark).toHaveBeenCalledTimes(1);
      expect(mockedApi.libraryUpdateBookmark).toHaveBeenCalledExactlyOnceWith('bm-created-1', 'Mốc 1 sửa tiếp');

      // Gõ tiếp trong lúc đang cập nhật -> giữ mở và giữ chữ
      await typeLabel('Mốc 1 chốt cuối');
      await act(async () => resolveUpdate({
        id: 'bm-created-1',
        bookId: TEST_BOOK.id,
        pageIndex: 0,
        label: 'Mốc 1 sửa tiếp',
        createdMs: 1000,
        updatedMs: 2000,
      }));
      expect(bmInput()?.value).toBe('Mốc 1 chốt cuối');

      // Lưu bình thường (không gõ thêm) -> đóng khung
      mockedApi.libraryUpdateBookmark.mockResolvedValueOnce({
        id: 'bm-created-1',
        bookId: TEST_BOOK.id,
        pageIndex: 0,
        label: 'Mốc 1 chốt cuối',
        createdMs: 1000,
        updatedMs: 3000,
      });
      await act(async () => submitBtn().click());
      expect(mockedApi.libraryUpdateBookmark).toHaveBeenLastCalledWith('bm-created-1', 'Mốc 1 chốt cuối');
      expect(bmInput()).toBeNull();

      // Lưu lỗi -> giữ chữ và báo lỗi
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="pdf-bookmark-toggle"]')!.click();
      });
      await typeLabel('Mốc bị lỗi');
      mockedApi.libraryUpdateBookmark.mockRejectedValueOnce(new Error('Lỗi lưu dấu trang'));
      await act(async () => submitBtn().click());
      expect(bmInput()?.value).toBe('Mốc bị lỗi');
      expect(container!.querySelector('[data-error="true"]')?.textContent).toContain('Không thể hoàn tất thao tác');

      // Đang ghép chữ Telex/VNI (compositionstart) không gửi sớm
      await act(async () => {
        bmInput()!.dispatchEvent(new Event('compositionstart', { bubbles: true }));
      });
      const prevCalls = mockedApi.libraryUpdateBookmark.mock.calls.length;
      await act(async () => submitBtn().click());
      expect(mockedApi.libraryUpdateBookmark).toHaveBeenCalledTimes(prevCalls);
      await act(async () => {
        bmInput()!.dispatchEvent(new Event('compositionend', { bubbles: true }));
      });

      // Đang gỡ dấu trang mà gõ thêm vào ô nhãn -> không đóng mất chữ vừa gõ
      let resolveRemove!: () => void;
      mockedApi.libraryDeleteBookmark.mockReturnValueOnce(
        new Promise<void>((resolve) => { resolveRemove = resolve; }),
      );
      const removeBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('.pdf-bookmark-form button'))
        .find((b) => b.textContent?.includes('Gỡ dấu trang'))!;
      await act(async () => removeBtn.click());
      await typeLabel('Nhãn mới sau khi gỡ');
      await act(async () => resolveRemove());
      expect(bmInput()?.value).toBe('Nhãn mới sau khi gỡ');
    });

    it('Issue #497/#486: khung .pdf-reader-stage/.pdf-reader-body, ngăn ghi chú biên phải >= 50rem, vùng chạm 48 dp, giữ nháp khi xoay & chuẩn CSS IME/DS', async () => {
      // 1) Kiểm cấu trúc DOM .pdf-reader > .pdf-reader-body > (.pdf-reader-stage + .pdf-annotation) và nút .pdf-col-snap-btn
      const origW = window.innerWidth;
      const origH = window.innerHeight;
      const origMatchMedia = window.matchMedia;
      try {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 668 });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1067 });
        vi.stubGlobal('matchMedia', (query: string) => ({
          matches: query.includes('pointer: coarse'),
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          onchange: null,
          dispatchEvent: () => false,
        }));

        await act(async () => {
          root!.render(
            <PdfReaderPane
              book={TEST_BOOK}
              jumpToPage={0}
              immersiveTouch
              onCreateClozeFromHighlight={vi.fn()}
            />,
          );
        });
        await act(async () => {
          await Promise.resolve();
        });

        const reader = container!.querySelector<HTMLElement>('.pdf-reader')!;
        const body = reader.querySelector<HTMLElement>(':scope > .pdf-reader-body');
        const stage = body?.querySelector<HTMLElement>(':scope > .pdf-reader-stage');
        expect(body).not.toBeNull();
        expect(stage).not.toBeNull();
        expect(stage!.querySelector('.pdf-hud-top')).not.toBeNull();
        expect(stage!.querySelector('.ash-paper-surface')).not.toBeNull();
        expect(stage!.querySelector('.pdf-scrubber-bar')).not.toBeNull();

        // Kiểm select zoom có min-h-touch và swatch sắc độ không còn inline style
        const zoomSelect = container!.querySelector<HTMLSelectElement>('.pdf-zoom-select');
        expect(zoomSelect?.classList.contains('min-h-touch')).toBe(true);
        const swatches = Array.from(container!.querySelectorAll<HTMLButtonElement>('.pdf-swatch-btn'));
        expect(swatches.length).toBe(3);
        for (const sw of swatches) {
          expect(sw.getAttribute('style')).toBeNull();
          expect(sw.dataset.pdfTone).toMatch(/^(?:original|sepia|night)$/);
        }

        // Mở chế độ cột 1/2 để kiểm min-h-touch cho pdf-col-left-btn / pdf-col-right-btn
        await act(async () => {
          container!.querySelector<HTMLButtonElement>('[data-testid="pdf-tone-toggle"]')!.click();
        });
        await act(async () => {
          const col1Btn = Array.from(
            container!.querySelectorAll<HTMLButtonElement>('[data-testid="pdf-fit-mode-group"] button'),
          ).find((b) => b.textContent?.includes('Cột 1/2'))!;
          col1Btn.click();
        });
        const colLeft = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-col-left-btn"]');
        const colRight = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-col-right-btn"]');
        expect(colLeft?.classList.contains('min-h-touch')).toBe(true);
        expect(colRight?.classList.contains('min-h-touch')).toBe(true);

        // Kiểm PdfAnnotationSidebar ở chế độ edit: font-serif, shrink-0, max-h-[72%], bỏ max-md:sr-only, border-t + py-(--space-8), icon 16px
        const editHost = document.createElement('div');
        document.body.appendChild(editHost);
        const editRoot = createRoot(editHost);
        try {
          const StatefulDraft = () => {
            const [noteText, setNoteText] = useState('Nháp ghi chú ban đầu');
            return (
              <PdfAnnotationSidebar
                highlightDraft={{
                  mode: 'edit',
                  highlightId: 'hl-497',
                  pageIndex: 2,
                  rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.04 }],
                  quotedText: 'Quản lý đường thở khó',
                  colorKey: 'teal',
                  noteText,
                  termTags: ['Đường thở khó'],
                  suggestedTags: ['Mallampati'],
                  base: { colorKey: 'teal', noteText: '', termTags: ['Đường thở khó'] },
                }}
                customTagInput="RSI"
                isSavingHighlight={false}
                canCreateCloze
                composingRef={{ current: false }}
                isComposing={false}
                onSetComposingState={vi.fn()}
                onCloseDraft={vi.fn()}
                onSelectColor={vi.fn()}
                onNoteChange={setNoteText}
                onToggleTag={vi.fn()}
                onCustomTagInputChange={vi.fn()}
                onAddCustomTag={vi.fn()}
                onDeleteHighlight={vi.fn()}
                onCreateClozeFromDraft={vi.fn()}
                onSaveHighlight={vi.fn()}
              />
            );
          };

          await act(async () => {
            editRoot.render(<StatefulDraft />);
          });
          const dialog = editHost.querySelector<HTMLElement>('.pdf-annotation')!;
          expect(dialog.className).toContain('max-h-[72%]');
          expect(dialog.className).not.toContain('md:max-h-[45%]');
          const headingSpan = Array.from(dialog.querySelectorAll('span')).find((el) =>
            el.textContent?.includes('Chỉnh sửa highlight (trang 3)'),
          );
          expect(headingSpan?.classList.contains('font-serif')).toBe(true);

          const fieldsEl = dialog.querySelector<HTMLElement>('.annotation-fields')!;
          expect(fieldsEl.children.length).toBeGreaterThanOrEqual(5);
          for (const child of Array.from(fieldsEl.children)) {
            expect(child.classList.contains('shrink-0')).toBe(true);
          }

          const addTagBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Thêm thẻ'),
          )!;
          expect(addTagBtn.querySelector('svg')?.getAttribute('width')).toBe('16');
          const deleteBtn = dialog.querySelector<HTMLButtonElement>('.lib-danger-btn')!;
          expect(deleteBtn.querySelector('svg')?.getAttribute('width')).toBe('16');
          const deleteLabel = deleteBtn.querySelector('span')!;
          expect(deleteLabel.textContent).toBe('Xóa highlight');
          expect(deleteLabel.className).not.toContain('max-md:sr-only');

          const footer = dialog.querySelector<HTMLElement>('.annotation-footer')!;
          expect(footer.className).toContain('flex-wrap');
          expect(footer.className).toContain('border-t');
          expect(footer.className).toContain('py-(--space-8)');

          // Xoay màn hình dọc <-> ngang phải giữ nguyên nháp ghi chú và ô thẻ
          Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1067 });
          Object.defineProperty(window, 'innerHeight', { configurable: true, value: 668 });
          await act(async () => {
            window.dispatchEvent(new Event('resize'));
          });
          expect(editHost.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Nháp ghi chú ban đầu');
          expect(editHost.querySelector<HTMLInputElement>('input[aria-label="Thêm thẻ thuật ngữ"]')?.value).toBe('RSI');
        } finally {
          await act(async () => editRoot.unmount());
          editHost.remove();
        }
      } finally {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: origW });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: origH });
        vi.stubGlobal('matchMedia', origMatchMedia);
      }

      // 2) Kiểm hợp đồng CSS chuẩn DS & ngăn ghi chú biên phải + IME
      const controlsCss = readSourceCss('src/styles/components/reader-controls.css');
      expect(controlsCss).toMatch(/\.pdf-reader-stage\s*\{[^}]*container-type:\s*inline-size;/);
      expect(controlsCss).toMatch(/@container \(width >= 50rem\)\s*\{[\s\S]*\.pdf-reader-body\s*\{[^}]*flex-direction:\s*row;/);
      expect(controlsCss).toMatch(/\.pdf-reader-body > \.pdf-annotation\s*\{[^}]*width:\s*22\.5rem;[^}]*height:\s*100%;[^}]*border-left:\s*1px solid var\(--border\);/);
      expect(controlsCss).toContain('.pdf-swatch-btn[data-pdf-tone="original"]');
      expect(controlsCss).toContain('.lib-toc-row[data-toc-depth="4"]');

      const immersiveCss = readSourceCss('src/styles/components/reader-immersive.css');
      expect(immersiveCss).not.toMatch(/background:\s*[^;]*!important/);
      expect(immersiveCss).not.toMatch(/min-height:\s*48px/);
      expect(immersiveCss).not.toMatch(/@container\s*\((?:min|max)-width:\s*(?:980|820|480|440|374)px\)/);
      expect(immersiveCss).toContain('@container (width >= 50rem)');
      expect(immersiveCss).toContain('@container (width < 36rem)');
      expect(immersiveCss).toContain('@media (width < 375px)');

      const imeCss = readSourceCss('src/styles/components/ime.css');
      expect(imeCss).toContain('scroll-padding-bottom: 96px;');
      expect(imeCss).toMatch(/:root\[data-ime-open\] \.rs-root \.rs-row\.ime-actions\s*\{[^}]*flex-flow:\s*row wrap;/);
      expect(imeCss).toMatch(/:root\[data-ime-open\] \.pdf-annotation > \.annotation-footer\s*\{[^}]*background:\s*var\(--bg-card\);[^}]*border-top:\s*1px solid var\(--border\);/);
      expect(imeCss).toMatch(/@container \(width >= 50rem\)\s*\{[\s\S]*:root\[data-ime-open\] \.pdf-reader \.pdf-annotation\s*\{[^}]*height:\s*100%;[^}]*max-height:\s*100%;/);
      expect(imeCss).not.toMatch(/min-height:\s*48px/);
      expect(imeCss).not.toMatch(/^(?!:root\[data-ime-open\])\.pdf-annotation\s*>\s*\.annotation-fields\b/m);

      const resourcesCss = readSourceCss('src/features/resources/resources.css');
      expect(resourcesCss).toMatch(/@container article \(width >= 36rem\)\s*\{[\s\S]*\.rs-result\[data-has-result='true'\][\s\S]*\.rs-drug-calc-lanes\[data-single-lane='true'\]/);
    });
});
