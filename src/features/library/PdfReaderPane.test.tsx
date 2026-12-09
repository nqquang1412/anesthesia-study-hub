import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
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

import { ashApi, type LibraryBook, type PdfPageMetrics } from '../../lib/tauriApi';
import { PdfReaderPane } from './PdfReaderPane';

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
});
