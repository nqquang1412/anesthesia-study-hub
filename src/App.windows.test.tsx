import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import drug from '../crates/ash-core/src/resources/quick/tests/drug.json';
import { makeAppSmokeSnapshot } from './app/appSmokeFixture';
import type {
  FlashcardDeckRecord,
  FlashcardRecord,
  LibraryBook,
  QBankFilterCatalog,
  StudySessionStateDto,
} from './lib/tauriApi';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { invokeMock, isTauriMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  isTauriMock: vi.fn(() => true),
}));

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: isTauriMock,
  invoke: invokeMock,
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
}));

import { App } from './App';

const BOOK_MILLER: LibraryBook = {
  id: '11111111-1111-4111-8111-111111111111',
  title: '\u202EMiller\nAnesthesia\u0007',
  authors: 'Michael A. Gropper',
  citationAliases: ['Miller'],
  pageLabelOffset: 0,
  fileRelPath: 'library/books/11111111-1111-4111-8111-111111111111.pdf',
  fileSha256: 'a'.repeat(64),
  pageCount: 10,
  fileSizeBytes: 512_000,
  lastOpenedMs: 1000,
  createdMs: 1000,
  updatedMs: 1000,
};

const FILTER_CATALOG: QBankFilterCatalog = {
  totalQuestions: 4,
  unansweredCount: 3,
  dueSrsCount: 1,
  incorrectCount: 0,
  flaggedCount: 0,
  modules: [
    {
      externalId: 'MOD-1',
      code: 1,
      name: 'Cấp cứu Gây mê',
      orderIndex: 1,
      questionCount: 4,
      lessons: [
        {
          externalId: 'LES-1',
          moduleExternalId: 'MOD-1',
          name: 'Sốt cao ác tính',
          orderIndex: 1,
          questionCount: 4,
        },
      ],
    },
  ],
};

const DEFAULT_DECK: FlashcardDeckRecord = {
  id: 'deck-default',
  name: 'Bộ thẻ đường thở',
  description: null,
  colorToken: 'teal',
  sortOrder: 0,
  isDefault: true,
  cardCount: 1,
  createdMs: 1000,
  updatedMs: 1000,
};

const DUE_CARD: FlashcardRecord = {
  id: 'card-1',
  deckId: DEFAULT_DECK.id,
  deckName: DEFAULT_DECK.name,
  cardType: 'basic',
  front: 'Liều khởi mê Propofol?',
  back: '1,5–2,5 mg/kg IV',
  clozeTemplate: null,
  extraNote: null,
  imageRefs: [],
  sourceKind: 'manual',
  sourceRef: null,
  sourceQuestionId: null,
  sourceHighlightId: null,
  bookId: null,
  bookTitle: null,
  pageIndex: null,
  isSuspended: false,
  dueEpochMs: 1000,
  createdMs: 1000,
  updatedMs: 1000,
};

function makeSessionState(status: 'inProgress' | 'submitted', title = 'Ôn đường thở cấp cứu'): StudySessionStateDto {
  const submitted = status === 'submitted';
  return {
    session: {
      id: 'sess-real-1',
      mode: 'tutor',
      status,
      title,
      keepCaseOrder: false,
      totalItems: 1,
      currentItemOrdinal: 1,
      timeLimitSeconds: null,
      startedEpochMs: 1_765_324_800_000,
      deadlineEpochMs: null,
      lastObservedEpochMs: 1_765_324_801_000,
      remainingMs: null,
      pausedEpochMs: null,
      submittedEpochMs: submitted ? 1_765_324_802_000 : null,
      abandonedEpochMs: null,
      submissionReason: submitted ? 'manual' : null,
      answeredCount: submitted ? 1 : 0,
      correctCount: submitted ? 1 : 0,
      incorrectCount: 0,
      unansweredCount: submitted ? 0 : 1,
      scorePercent: submitted ? 100 : null,
      createdAtUtc: '2026-12-23T08:00:00Z',
      updatedAtUtc: '2026-12-23T08:01:00Z',
    },
    navItems: [
      {
        sessionItemId: 101,
        itemOrdinal: 1,
        questionId: 101,
        externalId: 'MH-01',
        isLocked: false,
        isFlagged: false,
        isSubmitted: submitted,
        hasDraft: false,
        draftOptionOrdinal: submitted ? 1 : null,
        isCorrect: submitted ? true : null,
        isUnanswered: submitted ? false : null,
        caseStepOrdinal: null,
        caseTotalSteps: null,
      },
    ],
    activeItem: {
      sessionItemId: 101,
      itemOrdinal: 1,
      questionId: 101,
      questionRevisionId: 1001,
      externalId: 'MH-01',
      moduleExternalId: 'MOD-1',
      moduleName: 'Cấp cứu Gây mê',
      lessonExternalId: 'LES-1',
      lessonName: 'Sốt cao ác tính',
      difficulty: 3,
      isLocked: false,
      isFlagged: false,
      isSubmitted: submitted,
      draftOptionOrdinal: submitted ? 1 : null,
      selectedOptionOrdinal: submitted ? 1 : null,
      isCorrect: submitted ? true : null,
      isUnanswered: submitted ? false : null,
      activeFocusMs: submitted ? 1200 : null,
      stem: 'Bệnh nhân tăng thân nhiệt ác tính cần truyền Dantrolene ngay lập tức.',
      keyInfoPhrases: [],
      stemTermSpans: [],
      vitals: null,
      media: [],
      options: [
        {
          ordinal: 1,
          optionLabel: 'A',
          optionText: 'Dantrolene 2,5 mg/kg IV',
          isCorrect: submitted ? true : null,
          rationale: submitted ? 'Thuốc đặc hiệu duy nhất.' : null,
        },
        {
          ordinal: 2,
          optionLabel: 'B',
          optionText: 'Succinylcholine',
          isCorrect: submitted ? false : null,
          rationale: submitted ? 'Chống chỉ định.' : null,
        },
      ],
      attendingTip: submitted ? 'Ngừng thuốc mê bốc hơi.' : null,
      keyLearningPoint: submitted ? 'Truyền Dantrolene ngay.' : null,
      keyLearningTermSpans: [],
      referenceSource: submitted ? 'Miller 9th' : null,
      caseContext: null,
      srs: null,
      previousAttempt: null,
    },
  };
}

let container: HTMLDivElement;
let root: Root;

function setupRealIpc(initialScale?: number) {
  let revision = 1;
  let prefs: Record<string, unknown> = {
    version: 1,
    exists: true,
    corrupt: false,
    sequence: 1,
    ...(initialScale !== undefined ? { uiFontScale: initialScale } : {}),
  };
  let currentSessionState: StudySessionStateDto = makeSessionState('inProgress');
  const snapshot = makeAppSmokeSnapshot();

  invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
    switch (cmd) {
      case 'ui_prefs_get':
        return { ...prefs, revision };
      case 'ui_prefs_set': {
        revision += 1;
        prefs = {
          ...prefs,
          ...((args?.patch as Record<string, unknown>) ?? {}),
          sequence: (args?.sequence as number) ?? 1,
        };
        return { ...prefs, revision };
      }
      case 'set_window_title':
      case 'set_system_bar_theme':
      case 'library_pdf_index_visibility':
      case 'library_close_book':
      case 'library_save_reading_position':
      case 'library_prefetch_pages':
        return null;
      case 'spike_get_runtime_info':
        return {
          platform: 'windows',
          dataRoot: 'D:\\data',
          booksDir: 'D:\\data\\library\\books',
          maxCacheBytes: 64 * 1024 * 1024,
          maxOpenDocs: 2,
        };
      case 'spike_get_pdf_metrics':
        return { open_doc_count: 0, tile_cache_bytes: 0, tile_cache_entries: 0 };
      case 'knowledge_get_stats':
        return { uniqueTermCount: 10, evidenceCount: 20, buildMs: 5 };
      case 'qbank_get_stats':
        return {
          sourceCount: 1,
          releaseCount: 1,
          moduleCount: 1,
          lessonCount: 1,
          questionCount: 4,
          caseCount: 0,
          svgAssetCount: 0,
        };
      case 'gmhs_builtin_qbank_info':
        return { status: 'unavailable', questionCount: 0, sha256: null };
      case 'dashboard_get_snapshot':
        return snapshot;
      case 'study_list_sessions':
        return [];
      case 'practice_get_session':
        return null;
      case 'qbank_get_filter_catalog':
        return FILTER_CATALOG;
      case 'qbank_count_matching_questions':
        return { matchedCount: 1 };
      case 'qbank_list_preview_questions':
        return [
          {
            questionId: 101,
            externalId: 'MH-01',
            moduleName: 'Cấp cứu Gây mê',
            lessonName: 'Sốt cao ác tính',
            stemExcerpt: 'Bệnh nhân tăng thân nhiệt ác tính...',
            referenceSource: 'Miller 9th',
            hasSvg: false,
          },
        ];
      case 'qbank_get_preview_question':
        return {
          questionId: 101,
          revisionId: 1001,
          externalId: 'MH-01',
          moduleName: 'Cấp cứu Gây mê',
          lessonName: 'Sốt cao ác tính',
          difficulty: 3,
          stem: 'Bệnh nhân tăng thân nhiệt ác tính cần truyền Dantrolene ngay lập tức.',
          stemTermSpans: [],
          options: [
            {
              ordinal: 1,
              optionLabel: 'A',
              optionText: 'Dantrolene 2,5 mg/kg IV',
              isCorrect: true,
              rationale: 'Thuốc đặc hiệu duy nhất.',
            },
            {
              ordinal: 2,
              optionLabel: 'B',
              optionText: 'Succinylcholine',
              isCorrect: false,
              rationale: 'Chống chỉ định.',
            },
          ],
          attendingTip: 'Ngừng thuốc mê bốc hơi.',
          keyLearningPoint: 'Truyền Dantrolene ngay.',
          keyLearningTermSpans: [],
          referenceSource: 'Miller 9th',
          media: [],
        };
      case 'study_create_session':
        currentSessionState = makeSessionState('inProgress');
        return currentSessionState;
      case 'study_get_session_state':
        return currentSessionState;
      case 'study_finish_or_abandon_session':
        currentSessionState = makeSessionState('submitted');
        return currentSessionState;
      case 'library_list_books':
        return [BOOK_MILLER];
      case 'library_open_book':
        return {
          book: BOOK_MILLER,
          metadata: {
            bookId: BOOK_MILLER.id,
            pageCount: 10,
            firstPageWidthPt: 612,
            firstPageHeightPt: 792,
            title: BOOK_MILLER.title,
            author: BOOK_MILLER.authors,
            openMs: 12,
          },
          readingPosition: {
            bookId: BOOK_MILLER.id,
            pageIndex: 0,
            scrollOffsetPermille: 0,
            zoomPermille: 1000,
            updatedMs: 1000,
          },
          toc: [],
          bookmarks: [],
          highlights: [],
        };
      case 'library_get_toc':
      case 'library_list_bookmarks':
      case 'library_list_highlights':
      case 'library_suggest_term_tags':
      case 'flashcard_list_by_question':
      case 'qbank_search_fts':
      case 'resource_search':
      case 'backup_list_verified':
        return [];
      case 'flashcard_counts_by_book_highlights':
        return {};
      case 'library_get_page_metrics_window':
        return [{ pageIndex: 0, widthPt: 612, heightPt: 792, label: '1' }];
      case 'library_get_page_text_layout':
        return { page_index: 0, width_pt: 612, height_pt: 792, spans: [], links: [] };
      case 'library_pdf_index_status':
        return { totalBooks: 1, indexedBooks: 1, pendingBooks: 0, failedBooks: 0, running: false };
      case 'flashcard_list_decks':
        return [DEFAULT_DECK];
      case 'flashcard_list_cards':
        return [DUE_CARD];
      case 'flashcard_get_due_queue':
        return [
          {
            card: DUE_CARD,
            srs: {
              cardId: DUE_CARD.id,
              cardKind: 'flashcard',
              state: 'review',
              stability: 4,
              difficulty: 5,
              reps: 2,
              lapses: 0,
              dueEpochMs: 1000,
              scheduledDays: 4,
              elapsedDays: 4,
              lastReviewEpochMs: 500,
              suspended: false,
            },
            clozeBlanks: [],
            intervalPreviews: [
              { rating: 1, label: 'Lại', scheduledDays: 0, displayText: '10 phút' },
              { rating: 2, label: 'Khó', scheduledDays: 2, displayText: '2 ngày' },
              { rating: 3, label: 'Tốt', scheduledDays: 4, displayText: '4 ngày' },
              { rating: 4, label: 'Dễ', scheduledDays: 7, displayText: '7 ngày' },
            ],
          },
        ];
      case 'resource_list':
        return { pending: 0, packErrors: [], drafts: [], items: [], total: 0 };
      case 'sync_get_status':
        return {
          deviceId: 'dev-win',
          syncStatus: 'disabled',
          driveFolderId: null,
          driveFolderName: 'AnesthesiaStudyHub_Sync',
          accountLabel: null,
          pendingOutboxCount: 0,
          appliedEventsCount: 0,
          lastSuccessfulSyncMs: null,
          lastErrorCode: null,
          oauthConfigured: false,
          hasSealedToken: false,
        };
      case 'srs_get_queue_counts':
        return { qbankDueCount: 1, flashcardDueCount: 1 };
      default:
        return null;
    }
  });
}

async function flushUi() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  invokeMock.mockReset();
  isTauriMock.mockReturnValue(true);
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('pointer: fine'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  });
  setupRealIpc();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.documentElement.style.removeProperty('font-size');
  document.title = 'Anesthesia Study Hub';
  window.getSelection()?.removeAllRanges();
  delete (window as Window & { __ASH_STARTUP_FONT_SCALE__?: unknown }).__ASH_STARTUP_FONT_SCALE__;
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
});

const titleCalls = () =>
  invokeMock.mock.calls
    .filter(([cmd]) => cmd === 'set_window_title')
    .map(([, args]) => (args as { title: string | null }).title);

it('Tra nhanh mở sách theo UUID thật, Back về đúng dòng và xóa lối về khi chuyển mục', async () => {
  const app = invokeMock.getMockImplementation()!;
  const { itemId, revisionId, payload } = drug;
  const summary = { itemId, revisionId, kind: 'drug', title: payload.title, group: payload.group, aliases: [], r1: null };
  const edition = { editionId: 'vi', edition: 'I', language: 'vi' };
  const { id: bookId, pageCount, fileSha256 } = BOOK_MILLER;
  const doc = { bookId, pageCount, fileSha256, storeGeneration: 1 };
  invokeMock.mockImplementation(async (cmd, args) => {
    if (cmd === 'quick_list') return { items: [summary], skipped: 0 };
    if (cmd === 'quick_get') return {
      ...payload, ...summary,
      anchors: payload.anchors.map(a => ({ ...a, labels: [{ ...edition, number: 3 }] })),
    };
    if (cmd === 'quick_source') return {
      storeGeneration: 1,
      preview: { ...doc, handleId: 'temporary', firstPageWidthPt: 612, firstPageHeightPt: 792 },
      results: [{ ...doc, ...edition, title: 'Bản thử', status: 'verified',
        pages: [{ pageIndex: 2, pdfPage: 3, rects: [{ x: 0.1, y: 0.2, w: 0.4, h: 0.1 }] }] }],
    };
    return app(cmd, args);
  });
  const click = (selector: string) => act(async () => container.querySelector<HTMLButtonElement>(selector)!.click());
  await act(async () => root.render(<App />));
  await click('header.top-nav button[aria-label^="OSCE"]');
  await click('.quick-entry');
  const row = container.querySelector<HTMLButtonElement>('.quick-quantity button')!;
  await act(async () => row.click());
  expect(invokeMock.mock.calls.some(([op]) => op === 'library_open_book')).toBe(false);
  await click('.quick-actions button');
  expect(invokeMock).toHaveBeenCalledWith('library_close_book', { bookId: 'temporary' });
  expect(invokeMock).toHaveBeenCalledWith('library_open_book', { bookId });
  expect(container.textContent).toContain('Về Tra nhanh');
  await act(async () => { window.__ashHandleBack!(); });
  expect(document.activeElement?.id).toBe(row.id);
  await click('.quick-quantity button');
  await click('.quick-actions button');
  await click('header.top-nav button[aria-label^="Hôm nay"]');
  await click('header.top-nav button[aria-label^="Thư viện"]');
  expect(container.textContent).not.toContain('Về Tra nhanh');
});

describe('RM-27 + RM-33 · Component thật (LibraryView, WorkbenchView, FlashcardsView)', () => {
  it('chỉ đổi tiêu đề khi mở sách hoặc trong phiên Bàn học thật; đóng sách, nộp phiên, xem lẻ, Thẻ ghi nhớ và quay lại Thư viện không gửi tên cũ', async () => {
    await act(async () => root.render(<App />));
    await flushUi();

    // Hôm nay, Thẻ ghi nhớ (kể cả khi đang ôn thẻ), OSCE, Cài đặt đều giữ tiêu đề gốc.
    expect(document.title).toBe('Anesthesia Study Hub');
    const navBtn = (label: string) =>
      container.querySelector<HTMLButtonElement>(`header.top-nav button[aria-label^="${label}"]`)!;

    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();
    const reviewBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b =>
      b.textContent?.includes('Ôn tập'),
    );
    expect(reviewBtn).toBeDefined();
    await act(async () => reviewBtn!.click());
    await flushUi();
    expect(document.title).toBe('Anesthesia Study Hub');

    await act(async () => navBtn('OSCE').click());
    await flushUi();
    expect(document.title).toBe('Anesthesia Study Hub');

    await act(async () => navBtn('Cài đặt').click());
    await flushUi();
    expect(document.title).toBe('Anesthesia Study Hub');

    // Mở Thư viện (Tủ sách): tiêu đề vẫn là gốc.
    await act(async () => navBtn('Thư viện').click());
    await flushUi();
    expect(document.title).toBe('Anesthesia Study Hub');
    expect(titleCalls().every(t => t === null)).toBe(true);

    // Mở sách thật từ LibraryBookshelf -> tiêu đề có tên sách đã lọc Bidi/control.
    const openBookBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b =>
      b.getAttribute('aria-label')?.startsWith('Mở sách'),
    );
    expect(openBookBtn).toBeDefined();
    await act(async () => openBookBtn!.click());
    await flushUi();
    expect(container.querySelector('.pdf-reader')).not.toBeNull();
    expect(document.title).toBe('Miller Anesthesia — Anesthesia Study Hub');
    expect(titleCalls().at(-1)).toBe(BOOK_MILLER.title);

    // Trong Reader thật: Ctrl+=/−/0 không kích hoạt phóng chữ app.
    const prefSetsBefore = invokeMock.mock.calls.filter(([cmd]) => cmd === 'ui_prefs_set').length;
    const zoomEv = new KeyboardEvent('keydown', { key: '=', ctrlKey: true, bubbles: true, cancelable: true });
    act(() => { window.dispatchEvent(zoomEv); });
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'ui_prefs_set').length).toBe(prefSetsBefore);
    expect(document.documentElement.style.fontSize).toBe('');

    // Đóng sách (Về tủ sách / Tủ sách (1)) -> tiêu đề trở về gốc.
    const backToShelfBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      b =>
        b.getAttribute('aria-label') === 'Về tủ sách' ||
        /^(?:Về tủ sách|Tủ sách \(\d+\))$/.test((b.textContent ?? '').trim()),
    );
    expect(backToShelfBtn).toBeDefined();
    await act(async () => backToShelfBtn!.click());
    await flushUi();
    expect(document.title).toBe('Anesthesia Study Hub');
    expect(titleCalls().at(-1)).toBeNull();

    // Mở lại sách -> chuyển Hôm nay -> quay lại Thư viện: tuyệt đối không gửi lại lệnh set_window_title với tên sách cũ.
    const reopenBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b =>
      b.getAttribute('aria-label')?.startsWith('Mở sách'),
    );
    await act(async () => reopenBtn!.click());
    await flushUi();
    expect(document.title).toBe('Miller Anesthesia — Anesthesia Study Hub');

    await act(async () => navBtn('Hôm nay').click());
    await flushUi();
    expect(document.title).toBe('Anesthesia Study Hub');
    const callsBeforeReturnLibrary = titleCalls().length;

    await act(async () => navBtn('Thư viện').click());
    await flushUi();
    expect(document.title).toBe('Anesthesia Study Hub');
    expect(titleCalls().slice(callsBeforeReturnLibrary)).toEqual([]);

    // Bàn học: Thiết lập -> Xem nhanh một câu (không tính là phiên) -> Bắt đầu phiên thật -> Kết thúc phiên.
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    expect(document.title).toBe('Anesthesia Study Hub');

    const quickPreviewBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b =>
      b.textContent?.includes('Duyệt nhanh QBank'),
    );
    expect(quickPreviewBtn).toBeDefined();
    await act(async () => quickPreviewBtn!.click());
    await flushUi();
    expect(container.textContent).toContain('Dantrolene');
    expect(document.title).toBe('Anesthesia Study Hub');
    expect(titleCalls().at(-1)).toBeNull();

    const backSetupBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b =>
      b.textContent?.includes('Về Thiết lập') || b.textContent?.includes('Thiết lập'),
    );
    if (backSetupBtn) {
      await act(async () => backSetupBtn.click());
      await flushUi();
    }

    const startTutorBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    );
    expect(startTutorBtn).toBeDefined();
    await act(async () => startTutorBtn!.click());
    await flushUi();
    expect(document.title).toBe('Ôn đường thở cấp cứu — Anesthesia Study Hub');
    expect(titleCalls().at(-1)).toBe('Ôn đường thở cấp cứu');

    // Kết thúc phiên thật -> xác nhận hộp thoại -> status=submitted -> tiêu đề trở về "Anesthesia Study Hub".
    const finishBtn = [...container.querySelectorAll<HTMLButtonElement>('button')].find(b =>
      b.textContent?.includes('Kết thúc phiên') || b.textContent?.includes('Nộp bài'),
    );
    expect(finishBtn).toBeDefined();
    await act(async () => finishBtn!.click());
    await flushUi();
    const confirmFinish = [...document.querySelectorAll<HTMLButtonElement>('dialog[open] button')].find(b =>
      b.textContent?.includes('Kết thúc phiên') || b.textContent?.includes('Xác nhận nộp bài'),
    );
    expect(confirmFinish).toBeDefined();
    await act(async () => confirmFinish!.click());
    await flushUi();
    expect(invokeMock).toHaveBeenCalledWith('study_finish_or_abandon_session', expect.anything());
    expect(document.title).toBe('Anesthesia Study Hub');
    expect(titleCalls().at(-1)).toBeNull();
  });

  it('RM-27 phím Ctrl+=/−/0 ngoài Reader, bỏ qua ô nhập/IME và không chạy trên Android', async () => {
    await act(async () => root.render(<App />));
    await flushUi();

    const dispatch = (init: KeyboardEventInit, target: EventTarget = window) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      act(() => { target.dispatchEvent(event); });
      return event;
    };

    expect(dispatch({ key: '=', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(document.documentElement.style.fontSize).toBe('125%');
    expect(dispatch({ key: '+', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(document.documentElement.style.fontSize).toBe('150%');
    expect(dispatch({ key: '-', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(document.documentElement.style.fontSize).toBe('125%');

    // Focus ô nhập thật ở Cài đặt -> Bộ câu hỏi: bỏ qua Ctrl+=.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('header.top-nav button[aria-label^="Cài đặt"]')!.click();
    });
    await flushUi();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('#settings-tab-content')!.click();
    });
    await flushUi();
    const zipInput = container.querySelector<HTMLInputElement>('#settings-gmhs-zip-input')!;
    zipInput.focus();
    expect(dispatch({ key: '=', ctrlKey: true }, zipInput).defaultPrevented).toBe(false);
    expect(document.documentElement.style.fontSize).toBe('125%');
    zipInput.blur();

    expect(dispatch({ key: '=', ctrlKey: true, isComposing: true }).defaultPrevented).toBe(false);
    expect(dispatch({ key: '=', ctrlKey: true, keyCode: 229 }).defaultPrevented).toBe(false);
    expect(document.documentElement.style.fontSize).toBe('125%');

    expect(dispatch({ key: '0', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(document.documentElement.style.fontSize).toBe('');

    // Android không đổi fontSize và không gọi set_window_title.
    invokeMock.mockClear();
    await act(async () => root.unmount());
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
    root = createRoot(container);
    await act(async () => root.render(<App />));
    await flushUi();
    expect(dispatch({ key: '=', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(document.documentElement.style.fontSize).toBe('');
    expect(titleCalls()).toEqual([]);
  });

  it('RM-33 chuột phải vùng trống bị chặn, ô nhập/chọn chữ/Shift+F10+Menu giữ menu Sao chép, F5/Ctrl+R bị chặn an toàn', async () => {
    await act(async () => root.render(<App />));
    await flushUi();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('header.top-nav button[aria-label^="Cài đặt"]')!.click();
    });
    await flushUi();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('#settings-tab-content')!.click();
    });
    await flushUi();

    const fireContextMenu = (target: EventTarget, init: MouseEventInit = {}) => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, ...init });
      act(() => { target.dispatchEvent(event); });
      return event;
    };

    const blank = container.querySelector('.settings-wrap')!;
    const zipInput = container.querySelector<HTMLInputElement>('#settings-gmhs-zip-input')!;
    const heading = container.querySelector('.settings-section-title')!;

    // Chuột phải vùng trống bị chặn; ô nhập giữ menu gốc.
    expect(fireContextMenu(blank, { button: 2, clientX: 5, clientY: 5 }).defaultPrevented).toBe(true);
    expect(fireContextMenu(zipInput, { button: 2 }).defaultPrevented).toBe(false);

    // Chọn chữ có rect thật: chuột phải ngoài rect bị chặn, chuột phải trong rect & Shift+F10/Menu (button=-1/0) được phép.
    const range = document.createRange();
    range.selectNodeContents(heading);
    range.getClientRects = () =>
      [{ left: 100, top: 100, right: 260, bottom: 124, width: 160, height: 24, x: 100, y: 100, toJSON: () => ({}) }] as unknown as DOMRectList;
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    expect(fireContextMenu(heading, { button: 2, clientX: 140, clientY: 112 }).defaultPrevented).toBe(false);
    expect(fireContextMenu(blank, { button: 2, clientX: 5, clientY: 5 }).defaultPrevented).toBe(true);
    // Shift+F10 / phím Menu trên Chromium phát button=-1 (tọa độ có thể nằm ngoài rect chọn chữ).
    expect(fireContextMenu(blank, { button: -1, clientX: 5, clientY: 5 }).defaultPrevented).toBe(false);
    expect(fireContextMenu(blank, { button: 0, clientX: 0, clientY: 0 }).defaultPrevented).toBe(false);

    // Khi bỏ chọn chữ, Shift+F10 ở vùng trống vẫn bị chặn.
    selection.removeAllRanges();
    expect(fireContextMenu(blank, { button: -1, clientX: 0, clientY: 0 }).defaultPrevented).toBe(true);

    // Chặn F5 và Ctrl+R (cả trong ô nhập), giữ IME, Ctrl+K, Ctrl+F, Ctrl+C/V/X.
    const dispatchKey = (init: KeyboardEventInit, target: EventTarget = window) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      act(() => { target.dispatchEvent(event); });
      return event;
    };

    expect(dispatchKey({ key: 'F5' }).defaultPrevented).toBe(true);
    expect(dispatchKey({ key: 'r', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(dispatchKey({ key: 'R', ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);

    zipInput.focus();
    expect(dispatchKey({ key: 'F5' }, zipInput).defaultPrevented).toBe(true);
    expect(dispatchKey({ key: 'r', ctrlKey: true }, zipInput).defaultPrevented).toBe(true);
    expect(dispatchKey({ key: 'c', ctrlKey: true }, zipInput).defaultPrevented).toBe(false);
    expect(dispatchKey({ key: 'v', ctrlKey: true }, zipInput).defaultPrevented).toBe(false);
    expect(dispatchKey({ key: 'x', ctrlKey: true }, zipInput).defaultPrevented).toBe(false);
    expect(dispatchKey({ key: 'r', ctrlKey: true, isComposing: true }, zipInput).defaultPrevented).toBe(false);
    expect(dispatchKey({ key: 'F5', keyCode: 229 }, zipInput).defaultPrevented).toBe(false);
    zipInput.blur();

    expect(dispatchKey({ key: 'f', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(dispatchKey({ key: 'k', ctrlKey: true }).defaultPrevented).toBe(true);
    await flushUi();
    expect(container.querySelector('dialog[open][data-palette]')).not.toBeNull();
  });
});
