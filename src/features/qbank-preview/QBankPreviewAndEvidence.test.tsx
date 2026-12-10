import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    spikeGetRuntimeInfo: vi.fn(),
    spikeGetPdfMetrics: vi.fn(),
    qbankGetStats: vi.fn(),
    knowledgeGetStats: vi.fn(),
    qbankSearchFts: vi.fn(),
    libraryListBooks: vi.fn(),
    libraryGetBook: vi.fn(),
    libraryGetToc: vi.fn(),
    libraryOpenBook: vi.fn(),
    libraryCloseBook: vi.fn(),
    libraryGetPageMetricsWindow: vi.fn(),
    libraryGetPageTextLayout: vi.fn(),
    libraryPrefetchPages: vi.fn(),
    libraryListHighlights: vi.fn(),
    libraryListBookmarks: vi.fn(),
    librarySuggestTermTags: vi.fn(),
    libraryResolvePrintedPage: vi.fn(),
    librarySaveReadingPosition: vi.fn(),
    libraryBeginBookSearch: vi.fn(),
    libraryCancelBookSearch: vi.fn(),
    librarySearchBookBatch: vi.fn(),
    knowledgeScanText: vi.fn(),
    knowledgeLookupTerm: vi.fn(),
    knowledgeResolveCitation: vi.fn(),
    qbankListPreviewQuestions: vi.fn(),
    qbankGetPreviewQuestion: vi.fn(),
  },
}));

import { App } from '../../App';
import {
  ashApi,
  type LibraryBook,
  type PdfPageMetrics,
  type QBankPreviewDetail,
  type TermEvidenceItem,
} from '../../lib/tauriApi';
import { TermInspectorCard } from '../knowledge/TermInspectorCard';
import { QBankPreviewView } from './QBankPreviewView';

const mockedApi = vi.mocked(ashApi);

const BOOK_MILLER: LibraryBook = {
  id: '11111111-1111-4111-8111-111111111111',
  title: "Miller's Anesthesia, 9th ed.",
  authors: 'Michael A. Gropper',
  citationAliases: ['Millers', 'Miller'],
  pageLabelOffset: 0,
  fileRelPath: 'library/books/11111111-1111-4111-8111-111111111111.pdf',
  fileSha256: 'a'.repeat(64),
  pageCount: 30,
  fileSizeBytes: 512000,
  lastOpenedMs: 1000,
  createdMs: 1000,
  updatedMs: 1000,
};

const BOOK_BARASH: LibraryBook = {
  id: '22222222-2222-4222-8222-222222222222',
  title: 'Barash Clinical Anesthesia, 8e',
  authors: 'Paul G. Barash',
  citationAliases: ['Barash'],
  pageLabelOffset: 0,
  fileRelPath: 'library/books/22222222-2222-4222-8222-222222222222.pdf',
  fileSha256: 'b'.repeat(64),
  pageCount: 25,
  fileSizeBytes: 412000,
  lastOpenedMs: 1000,
  createdMs: 1000,
  updatedMs: 1000,
};

const SVG_SHA = 'c'.repeat(64);
const STEM_TEXT = 'Bệnh nhân tăng thân nhiệt ác tính cần truyền Dantrolene ngay lập tức.';
const KEY_POINT_TEXT = 'Xử trí cấp cứu Dantrolene 2.5 mg/kg tĩnh mạch.';

const QUESTION_DETAIL: QBankPreviewDetail = {
  questionId: 101,
  revisionId: 1001,
  externalId: 'MH-01',
  moduleName: 'Cấp cứu Gây mê',
  lessonName: 'Sốt cao ác tính',
  difficulty: 3,
  stem: STEM_TEXT,
  stemTermSpans: [
    {
      startUtf16: STEM_TEXT.indexOf('Dantrolene'),
      endUtf16: STEM_TEXT.indexOf('Dantrolene') + 'Dantrolene'.length,
      matchedText: 'Dantrolene',
      canonicalTerm: 'dantrolene',
      evidenceCount: 1,
    },
  ],
  options: [
    {
      ordinal: 1,
      optionLabel: 'A',
      optionText: 'Ngừng thuốc mê bốc hơi và truyền Dantrolene',
      isCorrect: true,
      rationale: 'Dantrolene ức chế giải phóng Ca2+ qua thụ thể RyR1.',
    },
    {
      ordinal: 2,
      optionLabel: 'B',
      optionText: 'Tiếp tục duy trì Sevoflurane',
      isCorrect: false,
      rationale: 'Thuốc mê bốc hơi là tác nhân khởi phát cơn.',
    },
  ],
  attendingTip: 'Theo dõi EtCO2 tăng sớm trước khi thân nhiệt tăng.',
  keyLearningPoint: KEY_POINT_TEXT,
  keyLearningTermSpans: [
    {
      startUtf16: KEY_POINT_TEXT.indexOf('Dantrolene'),
      endUtf16: KEY_POINT_TEXT.indexOf('Dantrolene') + 'Dantrolene'.length,
      matchedText: 'Dantrolene',
      canonicalTerm: 'dantrolene',
      evidenceCount: 1,
    },
  ],
  referenceSource: "Miller's Anesthesia, 9th ed., tr. 15",
  media: [
    {
      ordinal: 1,
      assetSha256: SVG_SHA,
      width: 480,
      height: 240,
      caption: 'Sơ đồ xử trí sốt cao ác tính',
    },
  ],
};

function makeMetrics(pageCount: number): PdfPageMetrics[] {
  return Array.from({ length: pageCount }, (_, i) => ({
    pageIndex: i,
    widthPt: 612,
    heightPt: 792,
    label: String(i + 1),
  }));
}

function setViewportDesktop(desktop: boolean) {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: desktop ? 1280 : 390,
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('min-width: 768px') ? desktop : false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let metaColorScheme: HTMLMetaElement | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  metaColorScheme = document.querySelector('meta[name="color-scheme"]');
  if (!metaColorScheme) {
    metaColorScheme = document.createElement('meta');
    metaColorScheme.setAttribute('name', 'color-scheme');
    metaColorScheme.setAttribute('content', 'dark');
    document.head.appendChild(metaColorScheme);
  } else {
    metaColorScheme.setAttribute('content', 'dark');
  }
  document.documentElement.removeAttribute('data-theme');

  vi.clearAllMocks();
  setViewportDesktop(true);

  mockedApi.spikeGetRuntimeInfo.mockResolvedValue({
    platform: 'windows',
    dataRoot: 'd:\\Dev\\anesthesia-study-hub-rs\\data',
    booksDir: 'd:\\Dev\\anesthesia-study-hub-rs\\data\\library\\books',
    maxCacheBytes: 96 * 1024 * 1024,
    maxOpenDocs: 2,
  });
  mockedApi.spikeGetPdfMetrics.mockResolvedValue({
    open_doc_count: 0,
    tile_cache_bytes: 0,
    tile_cache_entries: 0,
  });
  mockedApi.qbankGetStats.mockResolvedValue({
    sourceCount: 1,
    releaseCount: 1,
    moduleCount: 1,
    lessonCount: 1,
    questionCount: 1,
    caseCount: 0,
    svgAssetCount: 1,
  });
  mockedApi.knowledgeGetStats.mockResolvedValue({
    uniqueTermCount: 4,
    evidenceCount: 5,
    buildMs: 2,
  });
  mockedApi.qbankSearchFts.mockResolvedValue([]);
  mockedApi.libraryListBooks.mockResolvedValue([BOOK_MILLER, BOOK_BARASH]);
  mockedApi.libraryGetBook.mockImplementation(
    async (id) => [BOOK_MILLER, BOOK_BARASH].find((b) => b.id === id) ?? null,
  );
  mockedApi.libraryGetToc.mockResolvedValue([]);
  mockedApi.libraryOpenBook.mockImplementation(async (bookId) => {
    const book = [BOOK_MILLER, BOOK_BARASH].find((b) => b.id === bookId) ?? BOOK_MILLER;
    return {
      book,
      metadata: {
        bookId: book.id,
        pageCount: book.pageCount,
        firstPageWidthPt: 612,
        firstPageHeightPt: 792,
        title: book.title,
        author: book.authors,
        openMs: 6,
      },
      position: null,
    };
  });
  mockedApi.libraryCloseBook.mockResolvedValue(undefined);
  mockedApi.libraryGetPageMetricsWindow.mockImplementation(async (_bookId, start, count) =>
    makeMetrics(30).slice(start, start + count),
  );
  mockedApi.libraryGetPageTextLayout.mockImplementation(async (_bookId, pageIndex) => ({
    page_index: pageIndex,
    width_pt: 612,
    height_pt: 792,
    spans: [],
  }));
  mockedApi.libraryPrefetchPages.mockResolvedValue(undefined);
  mockedApi.libraryListHighlights.mockResolvedValue([]);
  mockedApi.libraryListBookmarks.mockResolvedValue([]);
  mockedApi.librarySuggestTermTags.mockResolvedValue([]);
  mockedApi.libraryResolvePrintedPage.mockResolvedValue(null);
  mockedApi.librarySaveReadingPosition.mockResolvedValue({
    bookId: BOOK_MILLER.id,
    pageIndex: 0,
    scrollOffsetPermille: 0,
    zoomPermille: 1000,
    updatedMs: 1000,
  });
  mockedApi.libraryBeginBookSearch.mockResolvedValue(1);
  mockedApi.libraryCancelBookSearch.mockResolvedValue(1);
  mockedApi.librarySearchBookBatch.mockResolvedValue({
    query: '',
    scannedPages: 0,
    nextPageIndex: null,
    done: true,
    cancelled: false,
    hits: [],
  });
  mockedApi.qbankListPreviewQuestions.mockResolvedValue([
    {
      questionId: 101,
      externalId: 'MH-01',
      moduleName: 'Cấp cứu Gây mê',
      lessonName: 'Sốt cao ác tính',
      stemExcerpt: 'Bệnh nhân tăng thân nhiệt ác tính cần truyền Dantrolene ngay lập tức.',
      referenceSource: "Miller's Anesthesia, 9th ed., tr. 15",
      hasSvg: true,
    },
  ]);
  mockedApi.qbankGetPreviewQuestion.mockResolvedValue(QUESTION_DETAIL);
  mockedApi.knowledgeLookupTerm.mockResolvedValue([
    {
      sourceKind: 'highlightTag',
      sourceId: 'hl-dantrolene-1',
      bookId: BOOK_BARASH.id,
      bookTitle: BOOK_BARASH.title,
      pageIndex: 12,
      highlightId: 'hl-dantrolene-1',
      quoteText: 'Dantrolene 2.5 mg/kg IV bolus is the first-line antidote.',
      noteText: 'Pha 20 mg với 60 mL nước cất không chất bảo quản.',
      extraContext: null,
      updatedMs: 5000,
    },
  ]);
  mockedApi.knowledgeResolveCitation.mockResolvedValue({
    bookId: BOOK_MILLER.id,
    bookTitle: BOOK_MILLER.title,
    pageIndex: 14,
    printedPage: '15',
    confidence: 'exact',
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
});

describe('QBankPreviewView & MobileEvidenceSheet', () => {
  it('renders_qbank_question_stem_key_learning_svg_and_opens_desktop_inspector_and_split_pdf', async () => {
    setViewportDesktop(true);

    await act(async () => {
      root!.render(<QBankPreviewView />);
    });

    expect(mockedApi.qbankListPreviewQuestions).toHaveBeenCalledTimes(1);
    expect(mockedApi.qbankGetPreviewQuestion).toHaveBeenCalledWith(101);

    const svgImg = container!.querySelector(
      `img[src="https://ashmedia.localhost/svg/${SVG_SHA}?scale=1000"]`,
    );
    expect(svgImg).not.toBeNull();

    const termLinks = Array.from(
      container!.querySelectorAll('button.term-link'),
    ) as HTMLButtonElement[];
    expect(termLinks.length).toBe(2);

    await act(async () => {
      termLinks[0].click();
    });

    expect(mockedApi.knowledgeLookupTerm).toHaveBeenCalledWith('dantrolene');
    expect(container!.textContent).toContain('Dantrolene 2.5 mg/kg IV bolus is the first-line antidote.');
    expect(container!.textContent).toContain('Pha 20 mg với 60 mL nước cất không chất bảo quản.');

    const openPdfBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Mở trang PDF'),
    ) as HTMLButtonElement | undefined;
    expect(openPdfBtn).toBeDefined();

    await act(async () => {
      openPdfBtn?.click();
    });

    expect(mockedApi.libraryOpenBook).toHaveBeenCalledWith(BOOK_BARASH.id);
    expect(container!.querySelector('[data-page-canvas="12"]')).not.toBeNull();

    // Clicking referenceSource citation resolves citation and switches split PDF cleanly
    const citationBtn = container!.querySelector(
      'button[data-testid="qbank-citation-btn"]',
    ) as HTMLButtonElement;
    expect(citationBtn).not.toBeNull();

    await act(async () => {
      citationBtn.click();
    });

    expect(mockedApi.knowledgeResolveCitation).toHaveBeenCalledWith(
      "Miller's Anesthesia, 9th ed., tr. 15",
    );
    expect(mockedApi.libraryCloseBook).toHaveBeenCalledWith(BOOK_BARASH.id);
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledWith(BOOK_MILLER.id);
    expect(container!.querySelector('[data-page-canvas="14"]')).not.toBeNull();
  });

  it('opens_mobile_popover_and_72_percent_bottom_evidence_sheet_and_closes_book_cleanly', async () => {
    setViewportDesktop(false);

    await act(async () => {
      root!.render(<QBankPreviewView />);
    });

    const termLinks = Array.from(
      container!.querySelectorAll('button.term-link'),
    ) as HTMLButtonElement[];
    expect(termLinks.length).toBe(2);

    await act(async () => {
      termLinks[0].click();
    });

    const popover = container!.querySelector('[data-testid="mobile-term-popover"]');
    expect(popover).not.toBeNull();
    expect(popover?.textContent).toContain('Dantrolene 2.5 mg/kg IV bolus');

    const openSheetBtn = Array.from(popover!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Mở trang PDF'),
    ) as HTMLButtonElement;
    expect(openSheetBtn).toBeDefined();
    expect(openSheetBtn.className).toContain('min-h-12');

    await act(async () => {
      openSheetBtn.click();
    });

    const sheet = container!.querySelector('.bottom-sheet');
    const backdrop = container!.querySelector('.sheet-backdrop');
    expect(sheet?.classList.contains('is-open')).toBe(true);
    expect(backdrop?.classList.contains('is-open')).toBe(true);
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledWith(BOOK_BARASH.id);
    expect(sheet?.querySelector('[data-page-canvas="12"]')).not.toBeNull();

    const closeSheetBtn = Array.from(sheet!.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Đóng',
    ) as HTMLButtonElement;
    expect(closeSheetBtn).toBeDefined();
    expect(closeSheetBtn.className).toContain('min-h-12');

    await act(async () => {
      closeSheetBtn.click();
    });

    expect(sheet?.classList.contains('is-open')).toBe(false);
    expect(mockedApi.libraryCloseBook).toHaveBeenCalledWith(BOOK_BARASH.id);
  });

  it('supports_mobile_sheet_backdrop_drag_escape_and_unresolved_citation_notice', async () => {
    setViewportDesktop(false);
    mockedApi.knowledgeResolveCitation.mockResolvedValueOnce(null);

    await act(async () => {
      root!.render(<QBankPreviewView />);
    });

    const citationBtn = container!.querySelector(
      'button[data-testid="qbank-citation-btn"]',
    ) as HTMLButtonElement;
    expect(citationBtn).not.toBeNull();

    // Unresolved citation shows honest notice instead of opening fake PDF
    await act(async () => {
      citationBtn.click();
    });
    expect(container!.textContent).toContain('Chưa tìm thấy sách PDF khớp trích dẫn');
    expect(container!.querySelector('.bottom-sheet.is-open')).toBeNull();

    // Now resolve citation -> opens 72% Bottom Evidence Sheet
    mockedApi.knowledgeResolveCitation.mockResolvedValueOnce({
      bookId: BOOK_MILLER.id,
      bookTitle: BOOK_MILLER.title,
      pageIndex: 14,
      printedPage: '15',
      confidence: 'exact',
    });

    await act(async () => {
      citationBtn.click();
    });

    const sheet = container!.querySelector('.bottom-sheet') as HTMLElement;
    const backdrop = container!.querySelector('.sheet-backdrop') as HTMLElement;
    expect(sheet.classList.contains('is-open')).toBe(true);

    // Drag downward >= 80px on header closes sheet and closes book
    const dragBar = sheet.firstElementChild as HTMLElement;
    await act(async () => {
      const down = new MouseEvent('pointerdown', { bubbles: true, clientY: 100 });
      Object.assign(down, { pointerId: 7 });
      dragBar.dispatchEvent(down);
    });
    await act(async () => {
      const move = new MouseEvent('pointermove', { bubbles: true, clientY: 210 });
      Object.assign(move, { pointerId: 7 });
      dragBar.dispatchEvent(move);
    });
    await act(async () => {
      const up = new MouseEvent('pointerup', { bubbles: true, clientY: 210 });
      Object.assign(up, { pointerId: 7 });
      dragBar.dispatchEvent(up);
    });

    expect(sheet.classList.contains('is-open')).toBe(false);
    expect(mockedApi.libraryCloseBook).toHaveBeenCalledWith(BOOK_MILLER.id);

    // Reopen and dismiss by backdrop click
    mockedApi.knowledgeResolveCitation.mockResolvedValueOnce({
      bookId: BOOK_BARASH.id,
      bookTitle: BOOK_BARASH.title,
      pageIndex: 5,
      printedPage: '6',
      confidence: 'alias',
    });
    await act(async () => {
      citationBtn.click();
    });
    expect(sheet.classList.contains('is-open')).toBe(true);

    await act(async () => {
      backdrop.click();
    });
    expect(sheet.classList.contains('is-open')).toBe(false);
    expect(mockedApi.libraryCloseBook).toHaveBeenCalledWith(BOOK_BARASH.id);
  });

  it('closes_desktop_inspector_split_pane_when_switching_questions_and_keeps_pdf_split_intact', async () => {
    setViewportDesktop(true);
    const QUESTION_DETAIL_2: QBankPreviewDetail = {
      ...QUESTION_DETAIL,
      questionId: 102,
      revisionId: 1002,
      externalId: 'MH-02',
      stem: 'Theo dõi EtCO2 tăng sớm trong gây mê.',
      stemTermSpans: [],
      keyLearningPoint: 'Kiểm soát thông khí và làm mát tích cực.',
      keyLearningTermSpans: [],
      media: [],
    };
    mockedApi.qbankListPreviewQuestions.mockResolvedValueOnce([
      {
        questionId: 101,
        externalId: 'MH-01',
        moduleName: 'Cấp cứu Gây mê',
        lessonName: 'Sốt cao ác tính',
        stemExcerpt: 'Bệnh nhân tăng thân nhiệt ác tính cần truyền Dantrolene ngay lập tức.',
        referenceSource: "Miller's Anesthesia, 9th ed., tr. 15",
        hasSvg: true,
      },
      {
        questionId: 102,
        externalId: 'MH-02',
        moduleName: 'Cấp cứu Gây mê',
        lessonName: 'Theo dõi hô hấp',
        stemExcerpt: 'Theo dõi EtCO2 tăng sớm trong gây mê.',
        referenceSource: "Miller's Anesthesia, 9th ed., tr. 15",
        hasSvg: false,
      },
    ]);
    mockedApi.qbankGetPreviewQuestion.mockImplementation(async (id) =>
      id === 102 ? QUESTION_DETAIL_2 : QUESTION_DETAIL,
    );

    await act(async () => {
      root!.render(<QBankPreviewView />);
    });

    expect(
      container!.querySelector('aside[aria-label="Khung tra cứu thuật ngữ và sách gốc"]'),
    ).toBeNull();

    const termLinks = Array.from(
      container!.querySelectorAll('button.term-link'),
    ) as HTMLButtonElement[];
    await act(async () => {
      termLinks[0].click();
    });

    const inspectorAside = container!.querySelector(
      'aside[aria-label="Khung tra cứu thuật ngữ và sách gốc"]',
    );
    expect(inspectorAside).not.toBeNull();
    expect(inspectorAside?.textContent).toContain('Dantrolene 2.5 mg/kg IV bolus');

    // Switch to next question -> stale empty inspector split pane must close cleanly
    const nextBtn = container!.querySelector(
      'button[aria-label="Câu hỏi tiếp theo"]',
    ) as HTMLButtonElement;
    expect(nextBtn).not.toBeNull();

    await act(async () => {
      nextBtn.click();
    });

    expect(mockedApi.qbankGetPreviewQuestion).toHaveBeenCalledWith(102);
    expect(container!.textContent).toContain('MH-02');
    expect(
      container!.querySelector('aside[aria-label="Khung tra cứu thuật ngữ và sách gốc"]'),
    ).toBeNull();

    // Open PDF split pane on question 102, then switch back to 101 -> PDF split stays intact
    const citationBtn = container!.querySelector(
      'button[data-testid="qbank-citation-btn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      citationBtn.click();
    });
    expect(container!.querySelector('[data-page-canvas="14"]')).not.toBeNull();

    const prevBtn = container!.querySelector(
      'button[aria-label="Câu hỏi trước"]',
    ) as HTMLButtonElement;
    await act(async () => {
      prevBtn.click();
    });

    expect(mockedApi.qbankGetPreviewQuestion).toHaveBeenCalledWith(101);
    expect(
      container!.querySelector('aside[aria-label="Khung tra cứu thuật ngữ và sách gốc"]'),
    ).not.toBeNull();
    expect(container!.querySelector('[data-page-canvas="14"]')).not.toBeNull();
  });

  it('respects_activeLibraryBookId_ref_on_prop_update_and_handles_escape_with_ime_guard', async () => {
    setViewportDesktop(false);

    await act(async () => {
      root!.render(
        <QBankPreviewView
          selectedQuestionId={101}
          activeLibraryBookId={BOOK_BARASH.id}
        />,
      );
    });

    const citationBtn = container!.querySelector(
      'button[data-testid="qbank-citation-btn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      citationBtn.click();
    });

    const sheet = container!.querySelector('.bottom-sheet') as HTMLElement;
    expect(sheet.classList.contains('is-open')).toBe(true);
    expect(mockedApi.libraryCloseBook).not.toHaveBeenCalled();

    // Updating activeLibraryBookId while mounted must NOT prematurely close opened sheet book
    await act(async () => {
      root!.render(
        <QBankPreviewView
          selectedQuestionId={101}
          activeLibraryBookId={BOOK_MILLER.id}
        />,
      );
    });
    expect(sheet.classList.contains('is-open')).toBe(true);
    expect(mockedApi.libraryCloseBook).not.toHaveBeenCalled();
    expect(mockedApi.qbankListPreviewQuestions).toHaveBeenCalledTimes(1);

    // Escape during IME composition must NOT close the sheet
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }),
      );
    });
    expect(sheet.classList.contains('is-open')).toBe(true);

    // Unmounting while activeLibraryBookId matches BOOK_MILLER preserves BOOK_MILLER open
    await act(async () => {
      root!.unmount();
    });
    expect(mockedApi.libraryCloseBook).not.toHaveBeenCalledWith(BOOK_MILLER.id);
  });

  it('renders_all_four_personal_evidence_sources_verbatim_in_TermInspectorCard', async () => {
    const items: TermEvidenceItem[] = [
      {
        sourceKind: 'highlightTag',
        sourceId: 'h1',
        bookId: BOOK_MILLER.id,
        bookTitle: BOOK_MILLER.title,
        pageIndex: 2,
        highlightId: 'h1',
        quoteText: 'Nguyên văn highlight trang 3',
        noteText: 'Ghi chú lề của bạn',
        extraContext: null,
        updatedMs: 4000,
      },
      {
        sourceKind: 'clozeAnswer',
        sourceId: 'c1',
        bookId: null,
        bookTitle: null,
        pageIndex: null,
        highlightId: null,
        quoteText: 'Thuốc giải đặc hiệu là {{c1::Dantrolene}}.',
        noteText: 'Pha nước cất',
        extraContext: 'Cấp cứu Gây mê',
        updatedMs: 3000,
      },
      {
        sourceKind: 'basicCardFront',
        sourceId: 'b1',
        bookId: null,
        bookTitle: null,
        pageIndex: null,
        highlightId: null,
        quoteText: 'Dantrolene',
        noteText: 'Chẹn thụ thể RyR1',
        extraContext: 'Dược lý',
        updatedMs: 2000,
      },
      {
        sourceKind: 'bookmark',
        sourceId: 'bm1',
        bookId: BOOK_BARASH.id,
        bookTitle: BOOK_BARASH.title,
        pageIndex: 9,
        highlightId: null,
        quoteText: 'Phác đồ sốt cao ác tính',
        noteText: '',
        extraContext: null,
        updatedMs: 1000,
      },
    ];

    const onOpenEvidence = vi.fn();
    await act(async () => {
      root!.render(
        <TermInspectorCard
          term="dantrolene"
          items={items}
          onOpenEvidence={onOpenEvidence}
        />,
      );
    });

    expect(container!.textContent).toContain('Highlight PDF');
    expect(container!.textContent).toContain('Thẻ Cloze');
    expect(container!.textContent).toContain('Thẻ Cơ bản');
    expect(container!.textContent).toContain('Dấu trang PDF');
    expect(container!.textContent).toContain('Nguyên văn highlight trang 3');
    expect(container!.textContent).toContain('Thuốc giải đặc hiệu là {{c1::Dantrolene}}.');

    const pdfButtons = Array.from(container!.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('Mở trang PDF'),
    ) as HTMLButtonElement[];
    expect(pdfButtons).toHaveLength(2);

    await act(async () => {
      pdfButtons[1].click();
    });
    expect(onOpenEvidence).toHaveBeenCalledWith(BOOK_BARASH.id, 9, null);
  });
});

describe('App root integration & theme sync', () => {
  it('syncs_data_theme_on_html_and_meta_and_routes_between_pillars', async () => {
    await act(async () => {
      root!.render(<App />);
    });

    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(metaColorScheme?.getAttribute('content')).toBe('dark');

    const themeBtn = container!.querySelector(
      'aside.sidebar button[aria-label="Chuyển sang giao diện Sáng"]',
    ) as HTMLButtonElement;
    expect(themeBtn).not.toBeNull();

    await act(async () => {
      themeBtn.click();
    });

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(metaColorScheme?.getAttribute('content')).toBe('light');
    expect(container!.querySelector('.ash-shell')?.getAttribute('data-theme')).toBe('light');

    const qbankNavBtn = Array.from(container!.querySelectorAll('aside.sidebar button.sb-row')).find(
      (b) => b.textContent?.includes('QBank Preview'),
    ) as HTMLButtonElement;
    expect(qbankNavBtn).toBeDefined();

    await act(async () => {
      qbankNavBtn.click();
    });

    expect(mockedApi.qbankListPreviewQuestions).toHaveBeenCalled();
    expect(container!.textContent).toContain('MH-01');
  });

  it('toggles_command_palette_with_ctrl_k_and_mobile_chrome_in_library', async () => {
    setViewportDesktop(false);

    await act(async () => {
      root!.render(<App />);
    });

    const pill = container!.querySelector('nav.floating-pill');
    const mobileHeader = container!.querySelector('header.mobile-topbar');
    expect(pill?.classList.contains('is-hidden')).toBe(false);
    expect(mobileHeader?.classList.contains('is-hidden')).toBe(false);

    // Tapping fullscreen toggle in Mobile Library hides Floating Thumb Pill & mobile header
    const fullscreenBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Đọc toàn màn hình'),
    ) as HTMLButtonElement;
    expect(fullscreenBtn).toBeDefined();

    await act(async () => {
      fullscreenBtn.click();
    });

    expect(pill?.classList.contains('is-hidden')).toBe(true);
    expect(mobileHeader?.classList.contains('is-hidden')).toBe(true);
    expect(pill?.getAttribute('aria-hidden')).toBe('true');
    expect(mobileHeader?.getAttribute('aria-hidden')).toBe('true');
    expect(pill?.hasAttribute('inert')).toBe(true);
    expect(mobileHeader?.hasAttribute('inert')).toBe(true);

    // Ctrl+K opens CommandPalette when not composing IME
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    });
    expect(container!.querySelector('dialog.cmd-dialog[open]')).not.toBeNull();
  });

  it('keeps_PdfReaderPane_mounted_on_non_fatal_reader_error_in_evidence_sheet', async () => {
    setViewportDesktop(false);
    mockedApi.libraryGetPageTextLayout.mockRejectedValueOnce(new Error('transient text layout error'));

    await act(async () => {
      root!.render(<QBankPreviewView />);
    });

    const citationBtn = container!.querySelector(
      'button[data-testid="qbank-citation-btn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      citationBtn.click();
    });

    const sheet = container!.querySelector('.bottom-sheet') as HTMLElement;
    expect(sheet.classList.contains('is-open')).toBe(true);
    expect(sheet.querySelector('[data-page-canvas="14"]')).not.toBeNull();
    expect(sheet.textContent).toContain('transient text layout error');
  });

  it('keeps_PdfReaderPane_mounted_on_non_fatal_reader_error_in_desktop_split_pane', async () => {
    setViewportDesktop(true);
    mockedApi.libraryGetPageTextLayout.mockRejectedValueOnce(new Error('transient desktop split error'));
    await act(async () => {
      root!.render(<QBankPreviewView />);
    });

    const desktopCitationBtn = container!.querySelector(
      'button[data-testid="qbank-citation-btn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      desktopCitationBtn.click();
    });

    const desktopAside = container!.querySelector(
      'aside[aria-label="Khung tra cứu thuật ngữ và sách gốc"]',
    ) as HTMLElement;
    expect(desktopAside).not.toBeNull();
    expect(desktopAside.querySelector('[data-page-canvas="14"]')).not.toBeNull();
    expect(desktopAside.textContent).toContain('transient desktop split error');
  });
});
