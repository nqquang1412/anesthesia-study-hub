import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { __resetStoreGenerationForTest, invalidateStoreGeneration } from './lib/storeGeneration';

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
  __resetStoreGenerationForTest();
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
  __resetStoreGenerationForTest();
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

function makeTwoItemTutorState(options: {
  id?: string;
  mode?: 'tutor' | 'exam';
  status?: 'inProgress' | 'paused' | 'submitted' | 'abandoned';
  ordinal?: 1 | 2;
  title?: string;
} = {}): StudySessionStateDto {
  const {
    id = 'sess-tutor-461',
    mode = 'tutor',
    status = 'inProgress',
    ordinal = 1,
    title = 'Gia sư đường thở 2 câu',
  } = options;
  const submitted = status === 'submitted';
  const items = [
    {
      sessionItemId: 201,
      itemOrdinal: 1,
      questionId: 201,
      questionRevisionId: 2001,
      externalId: 'MH-01',
      stem: 'Câu 1: Tăng thân nhiệt ác tính cần truyền Dantrolene ngay.',
      optA: 'Dantrolene 2,5 mg/kg IV',
      optB: 'Succinylcholine',
    },
    {
      sessionItemId: 202,
      itemOrdinal: 2,
      questionId: 202,
      questionRevisionId: 2002,
      externalId: 'AIR-02',
      stem: 'Câu 2: Phân độ Cormack-Lehane độ 3 chỉ thấy nắp thanh môn.',
      optA: 'Nắp thanh môn',
      optB: 'Toàn bộ dây thanh',
    },
  ] as const;
  const active = items[ordinal - 1];
  return {
    session: {
      id,
      mode,
      status,
      title,
      keepCaseOrder: false,
      totalItems: 2,
      currentItemOrdinal: ordinal,
      timeLimitSeconds: mode === 'exam' ? 600 : null,
      startedEpochMs: 1_765_324_800_000,
      deadlineEpochMs: mode === 'exam' ? 1_765_325_400_000 : null,
      lastObservedEpochMs: 1_765_324_801_000,
      remainingMs: mode === 'exam' ? 599_000 : null,
      pausedEpochMs: status === 'paused' ? 1_765_324_805_000 : null,
      submittedEpochMs: submitted ? 1_765_324_810_000 : null,
      abandonedEpochMs: status === 'abandoned' ? 1_765_324_810_000 : null,
      submissionReason: submitted ? 'manual' : null,
      answeredCount: submitted ? 2 : 0,
      correctCount: submitted ? 2 : 0,
      incorrectCount: 0,
      unansweredCount: submitted ? 0 : 2,
      scorePercent: submitted ? 100 : null,
      createdAtUtc: '2026-12-30T08:00:00Z',
      updatedAtUtc: '2026-12-30T08:01:00Z',
    },
    navItems: items.map((it) => ({
      sessionItemId: it.sessionItemId,
      itemOrdinal: it.itemOrdinal,
      questionId: it.questionId,
      externalId: it.externalId,
      isLocked: false,
      isFlagged: false,
      isSubmitted: submitted,
      hasDraft: false,
      draftOptionOrdinal: null,
      isCorrect: submitted ? true : null,
      isUnanswered: submitted ? false : null,
      caseStepOrdinal: null,
      caseTotalSteps: null,
    })),
    activeItem: {
      sessionItemId: active.sessionItemId,
      itemOrdinal: active.itemOrdinal,
      questionId: active.questionId,
      questionRevisionId: active.questionRevisionId,
      externalId: active.externalId,
      moduleExternalId: 'MOD-1',
      moduleName: 'Cấp cứu Gây mê',
      lessonExternalId: 'LES-1',
      lessonName: 'Sốt cao ác tính',
      difficulty: 3,
      isLocked: false,
      isFlagged: false,
      isSubmitted: submitted,
      draftOptionOrdinal: null,
      selectedOptionOrdinal: null,
      isCorrect: submitted ? true : null,
      isUnanswered: submitted ? false : null,
      activeFocusMs: null,
      stem: active.stem,
      keyInfoPhrases: [],
      stemTermSpans: [],
      vitals: null,
      media: [],
      options: [
        {
          ordinal: 1,
          optionLabel: 'A',
          optionText: active.optA,
          isCorrect: submitted ? true : null,
          rationale: submitted ? 'Chính xác.' : null,
        },
        {
          ordinal: 2,
          optionLabel: 'B',
          optionText: active.optB,
          isCorrect: submitted ? false : null,
          rationale: submitted ? 'Sai.' : null,
        },
      ],
      attendingTip: submitted ? 'Ghi nhớ mốc giải phẫu.' : null,
      keyLearningPoint: submitted ? 'Điểm cốt lõi.' : null,
      keyLearningTermSpans: [],
      referenceSource: submitted ? 'Miller 9th' : null,
      caseContext: null,
      srs: null,
      previousAttempt: null,
    },
  };
}

describe('Issue #461 · Quay lại Bàn học từ thanh điều hướng vào thẳng phiên Gia sư đang mở', () => {
  const WRITE_OR_GRADE_COMMANDS = new Set([
    'study_submit_tutor_item',
    'study_finish_or_abandon_session',
    'study_update_item_draft',
    'srs_override_review',
    'study_create_session',
    'study_lock_exam_case_step',
    'practice_create_session',
  ]);

  function setupTutorSessionIpc(opts: {
    sessionId?: string;
    otherSessionId?: string;
    initialStatus?: 'inProgress' | 'paused';
  } = {}) {
    const sessionId = opts.sessionId ?? 'sess-tutor-461';
    const otherSessionId = opts.otherSessionId ?? 'sess-other-461';
    let sessionStatus: 'inProgress' | 'paused' | 'submitted' | 'abandoned' =
      opts.initialStatus ?? 'inProgress';
    let currentOrdinal: 1 | 2 = 1;
    let sessionStateError: string | null = null;
    let pendingStateGate: { promise: Promise<void>; resolve: () => void } | null = null;

    let practiceSession: StudySessionStateDto | null = null;
    let practiceOrdinal: 1 | 2 = 1;
    let practiceStatus: 'inProgress' | 'paused' | 'submitted' = 'inProgress';

    const snapshot = makeAppSmokeSnapshot();
    snapshot.resumableSessions = [
      {
        id: otherSessionId,
        mode: 'tutor',
        status: 'inProgress',
        title: 'Phiên khác từ Hôm nay',
        totalItems: 2,
        answeredCount: 0,
        currentItemOrdinal: 1,
        remainingMs: null,
        updatedAtUtc: '2026-12-30T08:05:00Z',
      },
    ];

    const baseImpl = invokeMock.getMockImplementation()!;
    invokeMock.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      switch (cmd) {
        case 'dashboard_get_snapshot':
          return snapshot;
        case 'qbank_get_filter_catalog':
          return { ...FILTER_CATALOG, masteredCount: 0 };
        case 'qbank_count_matching_questions':
          return { matchedCount: 2 };
        case 'study_create_session': {
          const input = args?.input as { mode?: 'tutor' | 'exam' } | undefined;
          if (input?.mode === 'exam') {
            return makeTwoItemTutorState({
              id: 'sess-exam-461',
              mode: 'exam',
              status: 'inProgress',
              ordinal: 1,
              title: 'Thi thử nghiêm 461',
            });
          }
          sessionStatus = 'inProgress';
          currentOrdinal = 1;
          return makeTwoItemTutorState({ id: sessionId, status: sessionStatus, ordinal: currentOrdinal });
        }
        case 'study_get_session_state': {
          const reqId = args?.sessionId as string | undefined;
          const reqOrd = args?.itemOrdinal as number | null | undefined;
          if (reqId === otherSessionId) {
            return makeTwoItemTutorState({
              id: otherSessionId,
              status: 'inProgress',
              ordinal: 1,
              title: 'Phiên khác từ Hôm nay',
            });
          }
          if (pendingStateGate) {
            const gate = pendingStateGate;
            pendingStateGate = null;
            await gate.promise;
          }
          if (sessionStateError) {
            throw new Error(sessionStateError);
          }
          if (reqOrd === 1 || reqOrd === 2) {
            currentOrdinal = reqOrd;
          }
          return makeTwoItemTutorState({ id: sessionId, status: sessionStatus, ordinal: currentOrdinal });
        }
        case 'study_pause_tutor_session': {
          sessionStatus = 'paused';
          return makeTwoItemTutorState({ id: sessionId, status: 'paused', ordinal: currentOrdinal }).session;
        }
        case 'study_resume_tutor_session': {
          sessionStatus = 'inProgress';
          return makeTwoItemTutorState({ id: sessionId, status: 'inProgress', ordinal: currentOrdinal });
        }
        case 'study_finish_or_abandon_session': {
          const abandon = Boolean(args?.abandon);
          sessionStatus = abandon ? 'abandoned' : 'submitted';
          return makeTwoItemTutorState({ id: sessionId, status: sessionStatus, ordinal: currentOrdinal });
        }
        case 'practice_create_session': {
          practiceStatus = 'inProgress';
          practiceOrdinal = 1;
          practiceSession = makeTwoItemTutorState({
            id: 'practice:tutor-461',
            status: 'inProgress',
            ordinal: 1,
            title: 'Luyện nháp Gia sư 2 câu',
          });
          return { kind: 'practice', state: practiceSession };
        }
        case 'practice_get_session': {
          if (!practiceSession) return null;
          practiceSession = makeTwoItemTutorState({
            id: practiceSession.session.id,
            status: practiceStatus,
            ordinal: practiceOrdinal,
            title: practiceSession.session.title,
          });
          return { kind: 'practice', state: practiceSession };
        }
        case 'practice_apply': {
          if (!practiceSession) throw new Error('Phiên luyện nháp không còn khả dụng.');
          const action = args?.action as { type?: string; itemOrdinal?: number } | undefined;
          if (action?.type === 'openItem' && (action.itemOrdinal === 1 || action.itemOrdinal === 2)) {
            practiceOrdinal = action.itemOrdinal;
          } else if (action?.type === 'pause') {
            practiceStatus = 'paused';
          } else if (action?.type === 'resume') {
            practiceStatus = 'inProgress';
          } else if (action?.type === 'finish') {
            practiceStatus = 'submitted';
          } else if (action?.type === 'abandon' || action?.type === 'dismiss') {
            practiceSession = null;
            return null;
          }
          practiceSession = makeTwoItemTutorState({
            id: practiceSession.session.id,
            status: practiceStatus,
            ordinal: practiceOrdinal,
            title: practiceSession.session.title,
          });
          return { kind: 'practice', state: practiceSession };
        }
        default:
          return baseImpl(cmd, args);
      }
    });

    return {
      setStatus(next: 'inProgress' | 'paused' | 'submitted' | 'abandoned') {
        sessionStatus = next;
      },
      setError(err: string | null) {
        sessionStateError = err;
      },
      holdNextSessionState() {
        let resolve!: () => void;
        const promise = new Promise<void>((r) => {
          resolve = r;
        });
        pendingStateGate = { promise, resolve };
        return resolve;
      },
      clearPracticeInRam() {
        practiceSession = null;
      },
    };
  }

  const navBtn = (label: string) =>
    container.querySelector<HTMLButtonElement>(`header.top-nav button[aria-label^="${label}"]`)!;

  const findButton = (text: string, scope: ParentNode = container) =>
    [...scope.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes(text),
    );

  async function startTutorAtQuestion2() {
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    const startBtn = findButton('Bắt đầu phiên Gia sư')!;
    expect(startBtn).toBeDefined();
    await act(async () => startBtn.click());
    await flushUi();
    expect(container.textContent).toContain('Câu 1: Tăng thân nhiệt ác tính');

    const q2Btn = container.querySelector<HTMLButtonElement>('button[aria-label^="Câu 2:"]')!;
    expect(q2Btn).toBeDefined();
    await act(async () => q2Btn.click());
    await flushUi();
    expect(container.textContent).toContain('Câu 2: Phân độ Cormack-Lehane độ 3');
  }

  it('phiên Gia sư dang dở ở câu 2 -> sang Thẻ ghi nhớ -> bấm Bàn học mở thẳng câu 2, không gọi ghi/chấm và giữ nguyên khi bấm lại Bàn học', async () => {
    setupTutorSessionIpc();
    await act(async () => root.render(<App />));
    await flushUi();

    await startTutorAtQuestion2();

    // Rời Bàn học sang Thẻ ghi nhớ
    const callsBeforeLeave = invokeMock.mock.calls.length;
    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();
    expect(container.textContent).toContain('Bộ thẻ đường thở');

    // Bấm lại Bàn học -> xác minh chỉ đọc và mở thẳng câu 2 (không rơi về StudySetupPanel)
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    expect(container.textContent).toContain('Câu 2: Phân độ Cormack-Lehane độ 3');
    expect(findButton('Bắt đầu phiên Gia sư')).toBeUndefined();
    expect(document.title).toBe('Gia sư đường thở 2 câu — Anesthesia Study Hub');

    const roundTripCalls = invokeMock.mock.calls.slice(callsBeforeLeave);
    expect(
      roundTripCalls.some(
        ([cmd, args]) =>
          cmd === 'study_get_session_state' &&
          (args as { sessionId?: string; itemOrdinal?: number | null })?.sessionId === 'sess-tutor-461' &&
          (args as { itemOrdinal?: number | null })?.itemOrdinal === null,
      ),
    ).toBe(true);
    expect(
      roundTripCalls.some(
        ([cmd, args]) =>
          cmd === 'study_get_session_state' &&
          (args as { sessionId?: string; itemOrdinal?: number | null })?.sessionId === 'sess-tutor-461' &&
          (args as { itemOrdinal?: number | null })?.itemOrdinal === 2,
      ),
    ).toBe(true);
    // Tuyệt đối 0 lệnh ghi/chấm mới (0 review_log / answer_attempt)
    expect(roundTripCalls.filter(([cmd]) => WRITE_OR_GRADE_COMMANDS.has(cmd as string))).toEqual([]);
    expect(roundTripCalls.filter(([cmd]) => cmd === 'study_resume_tutor_session')).toEqual([]);

    // Đang ở sẵn trong phiên Gia sư mà bấm lại Bàn học -> giữ nguyên câu 2, không reset hay tải lại
    const stateReadsBeforeSameTab = invokeMock.mock.calls.filter(
      ([cmd]) => cmd === 'study_get_session_state',
    ).length;
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    expect(container.textContent).toContain('Câu 2: Phân độ Cormack-Lehane độ 3');
    expect(
      invokeMock.mock.calls.filter(([cmd]) => cmd === 'study_get_session_state').length,
    ).toBe(stateReadsBeforeSameTab);

    // Tạm dừng phiên Gia sư ở câu 2 -> sang Thư viện -> bấm Bàn học vẫn quay lại đúng câu 2
    const pauseBtn = container.querySelector<HTMLButtonElement>('button[title="Tạm dừng"]')!;
    expect(pauseBtn).toBeDefined();
    await act(async () => pauseBtn.click());
    await flushUi();
    await act(async () => navBtn('Thư viện').click());
    await flushUi();
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    expect(container.textContent).toContain('Câu 2: Phân độ Cormack-Lehane độ 3');
  });

  it('Luyện nháp Gia sư trong RAM ở câu 2 -> sang Thẻ ghi nhớ -> bấm Bàn học mở lại đúng câu 2; nếu phiên RAM biến mất thì rơi về Thiết lập', async () => {
    const ctrl = setupTutorSessionIpc();
    await act(async () => root.render(<App />));
    await flushUi();

    await act(async () => navBtn('Bàn học').click());
    await flushUi();

    // Mở Tùy chọn nâng cao -> bật Luyện nháp -> Bắt đầu luyện nháp
    const advSummary = [...container.querySelectorAll<HTMLElement>('summary')].find((el) =>
      el.textContent?.includes('Tùy chọn nâng cao'),
    )!;
    expect(advSummary).toBeDefined();
    await act(async () => advSummary.click());
    await flushUi();
    const practiceCheckbox = [...container.querySelectorAll<HTMLLabelElement>('label')]
      .find((l) => l.textContent?.includes('Luyện nháp'))
      ?.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(practiceCheckbox).toBeDefined();
    await act(async () => practiceCheckbox.click());
    await flushUi();

    const startPracticeBtn = findButton('Bắt đầu luyện nháp')!;
    expect(startPracticeBtn).toBeDefined();
    await act(async () => startPracticeBtn.click());
    await flushUi();
    expect(container.textContent).toContain('Câu 1: Tăng thân nhiệt ác tính');

    const q2Btn = container.querySelector<HTMLButtonElement>('button[aria-label^="Câu 2:"]')!;
    await act(async () => q2Btn.click());
    await flushUi();
    expect(container.textContent).toContain('Câu 2: Phân độ Cormack-Lehane độ 3');

    const callsBeforeLeave = invokeMock.mock.calls.length;
    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();
    await act(async () => navBtn('Bàn học').click());
    await flushUi();

    expect(container.textContent).toContain('Câu 2: Phân độ Cormack-Lehane độ 3');
    expect(findButton('Bắt đầu phiên Gia sư')).toBeUndefined();

    const roundTripCalls = invokeMock.mock.calls.slice(callsBeforeLeave);
    expect(roundTripCalls.some(([cmd]) => cmd === 'practice_get_session')).toBe(true);
    expect(roundTripCalls.filter(([cmd]) => WRITE_OR_GRADE_COMMANDS.has(cmd as string))).toEqual([]);
    expect(
      roundTripCalls.filter(
        ([cmd, args]) =>
          cmd === 'practice_apply' &&
          ['submitTutor', 'finish', 'abandon', 'updateDraft'].includes(
            ((args as { action?: { type?: string } })?.action?.type ?? ''),
          ),
      ),
    ).toEqual([]);

    // Khi phiên RAM không còn trong bộ nhớ -> rời sang Thẻ ghi nhớ rồi bấm Bàn học phải về Thiết lập
    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();
    ctrl.clearPracticeInRam();
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    expect(findButton('Bắt đầu phiên Gia sư')).toBeDefined();
  });

  it('phiên Gia sư đã nộp (submitted), đã hủy (abandoned), hoặc đã chủ động bấm Thiết lập -> rời đi rồi bấm Bàn học về màn Thiết lập', async () => {
    const ctrl = setupTutorSessionIpc();
    await act(async () => root.render(<App />));
    await flushUi();

    // 1. Kết thúc phiên (submitted)
    await startTutorAtQuestion2();
    const finishBtn = findButton('Kết thúc phiên')!;
    expect(finishBtn).toBeDefined();
    await act(async () => finishBtn.click());
    await flushUi();
    const confirmFinish = findButton('Kết thúc phiên', document.querySelector('dialog[open]')!)!;
    await act(async () => confirmFinish.click());
    await flushUi();

    const readsAfterSubmit = invokeMock.mock.calls.filter(([cmd]) => cmd === 'study_get_session_state').length;
    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    expect(findButton('Bắt đầu phiên Gia sư')).toBeDefined();
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'study_get_session_state').length).toBe(
      readsAfterSubmit,
    );

    // 2. Phiên bị hủy (abandoned) trong lúc đang ở mục khác
    await startTutorAtQuestion2();
    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();
    ctrl.setStatus('abandoned');
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    expect(findButton('Bắt đầu phiên Gia sư')).toBeDefined();
    expect(container.textContent).not.toContain('Câu 2: Phân độ Cormack-Lehane độ 3');

    // Lần sau chuyển đi rồi quay lại không gọi đọc lại phiên đã bị xóa nhớ
    const readsAfterCleared = invokeMock.mock.calls.filter(([cmd]) => cmd === 'study_get_session_state').length;
    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    expect(findButton('Bắt đầu phiên Gia sư')).toBeDefined();
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'study_get_session_state').length).toBe(
      readsAfterCleared,
    );

    // 3. Người học chủ động bấm nút Thiết lập trong thanh công cụ phiên -> xóa phiên đang nhớ
    await startTutorAtQuestion2();
    const backSetupBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Thiết lập"]')!;
    expect(backSetupBtn).toBeDefined();
    await act(async () => backSetupBtn.click());
    await flushUi();
    const confirmLeaveSetup = findButton('Về thiết lập', document.querySelector('dialog[open]')!)!;
    expect(confirmLeaveSetup).toBeDefined();
    await act(async () => confirmLeaveSetup.click());
    await flushUi();
    expect(findButton('Bắt đầu phiên Gia sư')).toBeDefined();

    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    expect(findButton('Bắt đầu phiên Gia sư')).toBeDefined();
  });

  it('storeGeneration tăng, phiên lỗi/không tồn tại, và chuyển tab giữa chừng đều rơi an toàn không rò bất đồng bộ', async () => {
    const ctrl = setupTutorSessionIpc();
    await act(async () => root.render(<App />));
    await flushUi();

    // 1. Khi khôi phục dữ liệu (storeGeneration tăng) -> xóa nhớ ngay, về Thiết lập không gọi IPC cũ
    await startTutorAtQuestion2();
    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();
    const readsBeforeRestore = invokeMock.mock.calls.filter(([cmd]) => cmd === 'study_get_session_state').length;
    act(() => {
      invalidateStoreGeneration();
    });
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    expect(findButton('Bắt đầu phiên Gia sư')).toBeDefined();
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'study_get_session_state').length).toBe(
      readsBeforeRestore,
    );

    // 2. Khi IPC xác minh phiên trả lỗi / không tồn tại -> xóa nhớ và rơi về Thiết lập an toàn
    await startTutorAtQuestion2();
    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();
    ctrl.setError('SessionNotFound');
    await act(async () => navBtn('Bàn học').click());
    await flushUi();
    expect(findButton('Bắt đầu phiên Gia sư')).toBeDefined();
    expect(navBtn('Thẻ ghi nhớ').disabled).toBe(false);
    ctrl.setError(null);

    // 3. Chống rò bất đồng bộ: bấm Bàn học lúc IPC đang chờ rồi chuyển sang Thư viện -> không bị kéo lại Bàn học
    await startTutorAtQuestion2();
    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();
    const releaseVerify = ctrl.holdNextSessionState();
    await act(async () => navBtn('Bàn học').click());
    await act(async () => navBtn('Thư viện').click());
    await flushUi();
    expect(container.textContent).toContain('Tủ sách của bạn');

    await act(async () => {
      releaseVerify();
      await Promise.resolve();
    });
    await flushUi();
    expect(container.textContent).toContain('Tủ sách của bạn');
    expect(container.textContent).not.toContain('Câu 2: Phân độ Cormack-Lehane độ 3');
  });

  it('tôn trọng đích mở mới từ Hôm nay, giữ khóa Thi thử nghiêm, bền vững khi xoay màn hình và an toàn IME với Alt+2', async () => {
    setupTutorSessionIpc();
    await act(async () => root.render(<App />));
    await flushUi();

    await startTutorAtQuestion2();
    await act(async () => navBtn('Thẻ ghi nhớ').click());
    await flushUi();

    // Xoay kích thước màn hình (Dọc <-> Ngang trên tablet) vẫn giữ phiên Gia sư đang nhớ
    act(() => {
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 800 });
      window.dispatchEvent(new Event('resize'));
    });
    act(() => {
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
      window.dispatchEvent(new Event('resize'));
    });
    await flushUi();

    // Alt+2 lúc đang gõ Telex/VNI (isComposing / keyCode 229) phải bị bỏ qua
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '2', altKey: true, isComposing: true, bubbles: true, cancelable: true }),
      );
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '2', altKey: true, keyCode: 229, bubbles: true, cancelable: true }),
      );
    });
    await flushUi();
    expect(container.textContent).toContain('Bộ thẻ đường thở');

    // Alt+2 bình thường -> quay thẳng vào câu 2 của phiên Gia sư
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '2', altKey: true, bubbles: true, cancelable: true }),
      );
    });
    await flushUi();
    expect(container.textContent).toContain('Câu 2: Phân độ Cormack-Lehane độ 3');

    // Mở phiên khác từ Hôm nay phải tôn trọng đích mới, không bị phiên nhớ cũ ghi đè
    await act(async () => navBtn('Hôm nay').click());
    await flushUi();
    const resumeOtherBtn = container.querySelector<HTMLButtonElement>('button[aria-label^="Tiếp tục:"]')!;
    expect(resumeOtherBtn).toBeDefined();
    await act(async () => resumeOtherBtn.click());
    await flushUi();
    expect(document.title).toBe('Phiên khác từ Hôm nay — Anesthesia Study Hub');
    expect(container.textContent).toContain('Câu 1: Tăng thân nhiệt ác tính');

    // Bắt đầu Thi thử nghiêm -> thanh điều hướng và phím Alt+1 vẫn bị khóa nghiêm ngặt
    const backSetupBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Thiết lập"]')!;
    await act(async () => backSetupBtn.click());
    await flushUi();
    const examRadio = container.querySelector<HTMLInputElement>('input[name="study-mode"][value="exam"]')!;
    expect(examRadio).toBeDefined();
    await act(async () => examRadio.click());
    await flushUi();
    const startExamBtn = findButton('Bắt đầu thi thử')!;
    expect(startExamBtn).toBeDefined();
    await act(async () => startExamBtn.click());
    await flushUi();
    expect(navBtn('Thẻ ghi nhớ').disabled).toBe(true);
    expect(navBtn('Hôm nay').disabled).toBe(true);
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '1', altKey: true, bubbles: true, cancelable: true }),
      );
    });
    await flushUi();
    expect(navBtn('Hôm nay').disabled).toBe(true);
    expect(container.textContent).toContain('Câu 1: Tăng thân nhiệt ác tính');
  });
});
