import { StrictMode, act } from 'react';
import { parse as parseCss } from 'postcss';
import { invoke } from '@tauri-apps/api/core';
import { App } from '../../App';
import { makeAppSmokeSnapshot } from '../../app/appSmokeFixture';
import { BedsideVitalsBar } from './BedsideVitalsBar';
import type { ExamMissedCardView } from './ExamMissedCardsCram';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', async original => ({
  ...await original<typeof import('@tauri-apps/api/core')>(),
  invoke: vi.fn(),
}));

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    dashboardGetSnapshot: vi.fn(),
    syncGetStatus: vi.fn(async () => ({ syncStatus: 'disabled' })),
    spikeGetPdfMetrics: vi.fn(async () => ({ open_doc_count: 0, tile_cache_bytes: 0, tile_cache_entries: 0 })),
    knowledgeGetStats: vi.fn(async () => ({ uniqueTermCount: 0, evidenceCount: 0, buildMs: 0 })),
    qbankGetStats: vi.fn(async () => ({ questionCount: 4 })),
    gmhsBuiltinQBankInfo: vi.fn(async () => ({ status: 'unavailable', questionCount: 0, sha256: null })),
    qbankPickAndImportGmhsZipAndroid: vi.fn(),
    spikeGetRuntimeInfo: vi.fn(),
    libraryListBooks: vi.fn(),
    libraryPickAndImportPdfsAndroid: vi.fn(),
    libraryDeleteBook: vi.fn(),
    libraryGetBook: vi.fn(),
    libraryGetToc: vi.fn(),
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
    libraryUpdateBookmark: vi.fn(),
    libraryDeleteBookmark: vi.fn(),
    libraryResolvePrintedPage: vi.fn(),
    librarySaveReadingPosition: vi.fn(),
    libraryBeginBookSearch: vi.fn(),
    libraryCancelBookSearch: vi.fn(),
    librarySearchBookBatch: vi.fn(),
    knowledgeLookupTerm: vi.fn(),
    knowledgeResolveCitation: vi.fn(),
    qbankListPreviewQuestions: vi.fn(),
    qbankSearchFts: vi.fn(),
    qbankGetPreviewQuestion: vi.fn(),
    qbankGetFilterCatalog: vi.fn(),
    qbankCountMatchingQuestions: vi.fn(),
    practiceGetSession: vi.fn().mockResolvedValue(null),
    practiceCreateSession: vi.fn(),
    practiceCramQuestions: vi.fn(),
    practiceApply: vi.fn(),
    studyListSessions: vi.fn(),
    studyCreateSession: vi.fn(),
    studyGetSessionState: vi.fn(),
    studyObserveClock: vi.fn(),
    studyUpdateItemDraft: vi.fn(),
    studyLockExamCaseStep: vi.fn(),
    studySubmitTutorItem: vi.fn(),
    studyPauseTutorSession: vi.fn(),
    studyResumeTutorSession: vi.fn(),
    studyFinishOrAbandonSession: vi.fn(),
    srsOverrideReview: vi.fn(),
    flashcardListDecks: vi.fn(),
    flashcardListCards: vi.fn(),
    flashcardListByQuestion: vi.fn(),
    flashcardCreateCard: vi.fn(),
    flashcardCountsByQuestions: vi.fn(),
    studioExamMissedCardsCram: vi.fn(),
  },
}));

import {
  ashApi,
  type ExamMissedCardsPlan,
  type FlashcardDeckRecord,
  type FlashcardRecord,
  type LibraryBook,
  type LibraryHighlight,
  type PdfPageMetrics,
  type QBankFilterCatalog,
  type SrsReviewOutcome,
  type StudySessionItemDetailDto,
  type QBankPreviewDetail,
  type StudySessionStateDto,
} from '../../lib/tauriApi';
import { TermInspectorCard } from '../knowledge/TermInspectorCard';
import { LibraryView } from '../library/LibraryView';
import { ExamMissedCardsCram } from './ExamMissedCardsCram';
import { ExamResults } from './ExamResults';
import { reviewGroups } from './examStatistics';
import { WorkbenchView } from './WorkbenchView';
import { BUILTIN_STUDY_PRESETS, CUSTOM_STUDY_PRESETS_STORAGE_KEY } from './studyPresets';
import { UiPrefsContext } from '../../lib/uiPrefs';
import { __resetStoreGenerationForTest, beginStoreRestore } from '../../lib/storeGeneration';
import { clearAllDrafts, flushDrafts } from './sessionDrafts';

const mockedApi = vi.mocked(ashApi);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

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

const SVG_SHA = 'c'.repeat(64);
const TUTOR_STEM = 'Bệnh nhân tăng thân nhiệt ác tính cần truyền Dantrolene ngay lập tức.';
const TUTOR_KEY_POINT = 'Truyền tĩnh mạch nhanh Dantrolene 2.5 mg/kg.';

const DEFAULT_DECK: FlashcardDeckRecord = {
  id: 'deck-default',
  name: 'Bộ thẻ mặc định',
  description: null,
  colorToken: 'teal',
  sortOrder: 0,
  isDefault: true,
  cardCount: 0,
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

function makeMetrics(pageCount: number): PdfPageMetrics[] {
  return Array.from({ length: pageCount }, (_, i) => ({
    pageIndex: i,
    widthPt: 612,
    heightPt: 792,
    label: String(i + 1),
  }));
}

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: width,
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    const minMatch = /\(min-width:\s*(\d+(?:\.\d+)?)px\)/.exec(query);
    if (minMatch) {
      return {
        matches: width >= Number.parseFloat(minMatch[1]),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    }
    const maxMatch = /\(max-width:\s*(\d+(?:\.\d+)?)px\)/.exec(query);
    return {
      matches: maxMatch ? width <= Number.parseFloat(maxMatch[1]) : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });
}

function setViewportDesktop(desktop: boolean) {
  setViewportWidth(desktop ? 1280 : 390);
}

function makeTutorItem(submitted: boolean, itemOrdinal = 1): StudySessionItemDetailDto {
  const isItem2 = itemOrdinal === 2;
  const stem = isItem2 ? 'Câu thứ hai không có manh mối.' : TUTOR_STEM;
  return {
    sessionItemId: 100 + itemOrdinal,
    itemOrdinal,
    questionId: 100 + itemOrdinal,
    questionRevisionId: 1000 + itemOrdinal,
    externalId: isItem2 ? 'MH-02' : 'MH-01',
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
    stem,
    keyInfoPhrases: isItem2 ? [] : ['tăng thân nhiệt ác tính', 'truyền Dantrolene'],
    stemTermSpans: isItem2
      ? []
      : [
          {
            startUtf16: stem.indexOf('Dantrolene'),
            endUtf16: stem.indexOf('Dantrolene') + 'Dantrolene'.length,
            matchedText: 'Dantrolene',
            canonicalTerm: 'dantrolene',
            evidenceCount: 1,
          },
        ],
    vitals: isItem2
      ? null
      : {
          enabled: true,
          hr: '118 /phút',
          bp: '92/58 mmHg',
          spo2: '94%',
          etco2: '72 mmHg',
          rr: '28 /phút',
          temp: '38,9 °C',
          abgOrLabs: [
            { flag: 'high', label: 'K+', value: '6,1 mmol/L' },
            { flag: 'normal', label: 'Na+', value: '139 mmol/L' },
          ],
        },
    media: isItem2
      ? []
      : [
          {
            ordinal: 1,
            assetSha256: SVG_SHA,
            width: 480,
            height: 220,
            caption: 'Sơ đồ cấp cứu MH',
          },
        ],
    options: [
      {
        ordinal: 1,
        optionLabel: 'A',
        optionText: 'Ngừng Sevoflurane và truyền Dantrolene',
        isCorrect: submitted ? true : null,
        rationale: submitted ? 'Dantrolene ức chế kênh RyR1.' : null,
      },
      {
        ordinal: 2,
        optionLabel: 'B',
        optionText: 'Tiếp tục tăng nồng độ Sevoflurane',
        isCorrect: submitted ? false : null,
        rationale: submitted ? 'Thuốc mê bốc hơi làm nặng thêm cơn.' : null,
      },
      {
        ordinal: 3,
        optionLabel: 'C',
        optionText: 'Tiêm thêm Succinylcholine',
        isCorrect: submitted ? false : null,
        rationale: submitted ? 'Succinylcholine là tác nhân khởi phát.' : null,
      },
      {
        ordinal: 4,
        optionLabel: 'D',
        optionText: 'Chờ theo dõi thêm 30 phút',
        isCorrect: submitted ? false : null,
        rationale: submitted ? 'Trì hoãn làm tăng tử vong.' : null,
      },
    ],
    attendingTip: submitted ? 'Theo dõi EtCO2 tăng sớm trước khi sốt cao.' : null,
    keyLearningPoint: submitted ? TUTOR_KEY_POINT : null,
    keyLearningTermSpans: submitted
      ? [
          {
            startUtf16: TUTOR_KEY_POINT.indexOf('Dantrolene'),
            endUtf16: TUTOR_KEY_POINT.indexOf('Dantrolene') + 'Dantrolene'.length,
            matchedText: 'Dantrolene',
            canonicalTerm: 'dantrolene',
            evidenceCount: 1,
          },
        ]
      : [],
    referenceSource: submitted ? "Miller's Anesthesia, 9th ed., tr. 15" : null,
    caseContext: null,
    srs: submitted
      ? {
          cardId: 'qbank:1:MH-01',
          state: 'learning',
          stability: 2.5,
          difficulty: 5.0,
          scheduledDays: 1,
          dueEpochMs: 1_750_086_400_000,
          lastReviewEpochMs: 1_750_000_000_000,
          reps: 1,
          lapses: 0,
          isSuspended: false,
          lastLogId: 'log-1',
          currentRating: 'good',
          ratingSource: 'auto',
          advisedRating: 'good',
          advisedReasonCode: 'too_fast_for_easy',
          intervalPreviews: [
            { rating: 1, scheduledDays: 0, dueEpochMs: 1_750_000_600_000, labelVi: '10 phút' },
            { rating: 2, scheduledDays: 1, dueEpochMs: 1_750_086_400_000, labelVi: '1 ngày' },
            { rating: 3, scheduledDays: 3, dueEpochMs: 1_750_259_200_000, labelVi: '3 ngày' },
            { rating: 4, scheduledDays: 7, dueEpochMs: 1_750_604_800_000, labelVi: '7 ngày' },
          ],
        }
      : null,
    previousAttempt: null,
  };
}

function makeTutorState(submitted: boolean, currentOrdinal = 1): StudySessionStateDto {
  return {
    session: {
      id: 'sess-tutor-1',
      mode: 'tutor',
      status: 'inProgress',
      title: 'Tutor · 2 câu',
      keepCaseOrder: true,
      totalItems: 2,
      currentItemOrdinal: currentOrdinal,
      timeLimitSeconds: null,
      startedEpochMs: 1_750_000_000_000,
      deadlineEpochMs: null,
      lastObservedEpochMs: 1_750_000_001_000,
      remainingMs: null,
      pausedEpochMs: null,
      submittedEpochMs: null,
      abandonedEpochMs: null,
      submissionReason: null,
      answeredCount: submitted ? 1 : 0,
      correctCount: submitted ? 1 : 0,
      incorrectCount: 0,
      unansweredCount: submitted ? 1 : 2,
      scorePercent: submitted ? 100 : null,
      createdAtUtc: '2026-01-01T00:00:00Z',
      updatedAtUtc: '2026-01-01T00:00:00Z',
    },
    activeItem: makeTutorItem(submitted, currentOrdinal),
    navItems: [
      {
        sessionItemId: 101,
        itemOrdinal: 1,
        questionId: 101,
        externalId: 'MH-01',
        isLocked: false,
        isFlagged: false,
        isSubmitted: submitted,
        hasDraft: submitted,
        draftOptionOrdinal: submitted ? 1 : null,
        isCorrect: submitted ? true : null,
        isUnanswered: submitted ? false : null,
        caseStepOrdinal: null,
        caseTotalSteps: null,
      },
      {
        sessionItemId: 102,
        itemOrdinal: 2,
        questionId: 102,
        externalId: 'MH-02',
        isLocked: false,
        isFlagged: false,
        isSubmitted: false,
        hasDraft: false,
        draftOptionOrdinal: null,
        isCorrect: null,
        isUnanswered: null,
        caseStepOrdinal: null,
        caseTotalSteps: null,
      },
    ],
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  __resetStoreGenerationForTest();
  clearAllDrafts();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  vi.resetAllMocks();
  setViewportDesktop(true);

  mockedApi.spikeGetRuntimeInfo.mockResolvedValue({
    platform: 'windows',
    dataRoot: 'd:\\Dev\\anesthesia-study-hub-rs\\data',
    booksDir: 'd:\\Dev\\anesthesia-study-hub-rs\\data\\library\\books',
    maxCacheBytes: 96 * 1024 * 1024,
    maxOpenDocs: 2,
  });
  mockedApi.libraryListBooks.mockResolvedValue([BOOK_MILLER]);
  mockedApi.libraryGetBook.mockResolvedValue(BOOK_MILLER);
  mockedApi.libraryGetToc.mockResolvedValue([]);
  mockedApi.libraryOpenBook.mockResolvedValue({
    book: BOOK_MILLER,
    metadata: {
      bookId: BOOK_MILLER.id,
      pageCount: 30,
      firstPageWidthPt: 612,
      firstPageHeightPt: 792,
      title: BOOK_MILLER.title,
      author: BOOK_MILLER.authors,
      openMs: 6,
    },
    position: null,
  });
  mockedApi.libraryCloseBook.mockResolvedValue(undefined);
  mockedApi.libraryGetPageMetricsWindow.mockImplementation(async (_id, start, count) =>
    makeMetrics(30).slice(start, start + count),
  );
  mockedApi.libraryGetPageTextLayout.mockImplementation(async (_id, pageIndex) => ({
    page_index: pageIndex,
    width_pt: 612,
    height_pt: 792,
    spans: [{ text: 'Dantrolene 2.5 mg/kg IV', x: 0.1, y: 0.2, w: 0.3, h: 0.03 }],
  }));
  mockedApi.libraryPrefetchPages.mockResolvedValue(undefined);
  mockedApi.libraryListHighlights.mockResolvedValue([
    {
      id: 'hl-dantrolene-1',
      bookId: BOOK_MILLER.id,
      pageIndex: 14,
      rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.03 }],
      colorKey: 'amber',
      quotedText: 'Liều nạp Dantrolene khởi đầu là 2,5 mg/kg tiêm tĩnh mạch nhanh.',
      noteText: 'Pha 20 mg trong 60 mL nước cất.',
      termTags: ['Dantrolene'],
      createdMs: 1000,
      updatedMs: 1000,
    },
  ] satisfies LibraryHighlight[]);
  mockedApi.libraryListBookmarks.mockResolvedValue([]);
  mockedApi.librarySuggestTermTags.mockResolvedValue(['Dantrolene']);
  mockedApi.libraryResolvePrintedPage.mockResolvedValue(null);
  mockedApi.librarySaveReadingPosition.mockResolvedValue({
    bookId: BOOK_MILLER.id,
    pageIndex: 14,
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
  mockedApi.knowledgeLookupTerm.mockResolvedValue([
    {
      sourceKind: 'highlightTag',
      sourceId: 'hl-dantrolene-1',
      bookId: BOOK_MILLER.id,
      bookTitle: BOOK_MILLER.title,
      pageIndex: 14,
      highlightId: 'hl-dantrolene-1',
      quoteText: 'Liều nạp Dantrolene khởi đầu là 2,5 mg/kg tiêm tĩnh mạch nhanh.',
      noteText: 'Pha 20 mg trong 60 mL nước cất.',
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
  mockedApi.qbankGetFilterCatalog.mockResolvedValue(FILTER_CATALOG);
  mockedApi.studyListSessions.mockResolvedValue([]);
  mockedApi.studyUpdateItemDraft.mockResolvedValue(undefined);
  mockedApi.flashcardListDecks.mockResolvedValue([DEFAULT_DECK]);
  mockedApi.flashcardListCards.mockResolvedValue([]);
  mockedApi.flashcardListByQuestion.mockResolvedValue([]);
  mockedApi.flashcardCountsByQuestions.mockResolvedValue({});
  mockedApi.flashcardCreateCard.mockResolvedValue({
    id: 'fc-created-1',
    deckId: 'deck-default',
    deckName: 'Bộ thẻ mặc định',
    cardType: 'cloze',
    front: 'Liều nạp {{...}} khởi đầu là 2,5 mg/kg.',
    back: '',
    clozeTemplate: 'Liều nạp {{c1::Dantrolene}} khởi đầu là 2,5 mg/kg.',
    extraNote: null,
    imageRefs: [],
    sourceKind: 'libraryHighlight',
    sourceRef: {},
    sourceQuestionId: null,
    sourceHighlightId: 'hl-dantrolene-1',
    bookId: BOOK_MILLER.id,
    bookTitle: BOOK_MILLER.title,
    pageIndex: 14,
    isSuspended: false,
    dueEpochMs: 1_750_000_000_000,
    createdMs: 1_750_000_000_000,
    updatedMs: 1_750_000_000_000,
  } satisfies FlashcardRecord);
  mockedApi.qbankListPreviewQuestions.mockResolvedValue([]);
  mockedApi.qbankGetPreviewQuestion.mockResolvedValue(null);
  mockedApi.studioExamMissedCardsCram.mockResolvedValue({
    missedQuestionCount: 0,
    coveredQuestionCount: 0,
    plan: { items: [], added: 0, removed: 0, session: null },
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
  clearAllDrafts();
  __resetStoreGenerationForTest();
  vi.useRealTimers();
});

describe('Điều hướng Android qua AppShell và Workbench', () => {
  const find = (selector: string) => container!.querySelector<HTMLElement>(selector);
  const click = (selector: string) => act(async () => {
    const target = document.querySelector<HTMLElement>(selector)!;
    expect(target, selector).toBeTruthy();
    expect(target.closest('[inert]')).toBeNull();
    target.click();
  });
  const back = () => act(async () => { expect(window.__ashHandleBack!()).toBe(true); });
  const settings = '.mobile-topbar [aria-label="Cài đặt"]';
  const resume = '[data-testid="dashboard-view"] button[aria-label^="Tiếp tục:"]';
  const shelf = '[data-testid="library-bookshelf"]';
  const androidRuntime = {
    platform: 'android', dataRoot: '', booksDir: '', maxCacheBytes: 0, maxOpenDocs: 2,
  };
  const editTitle = async () => {
    await click('[data-testid^="bookshelf-more-"]');
    await click('[role="menu"] [aria-label^="Sửa thông tin"]');
    const input = find('[aria-label="Tên sách"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Tên đang sửa');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return input;
  };
  const chrome = (hidden: boolean) => {
    for (const selector of ['.mobile-topbar', '.floating-pill']) {
      const element = find(selector)!;
      expect(element.classList.contains('is-hidden')).toBe(hidden);
      expect(element.hasAttribute('inert')).toBe(hidden);
      expect(element.getAttribute('aria-hidden')).toBe(hidden ? 'true' : null);
    }
  };

  beforeEach(async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
    setViewportDesktop(false);
    const state = makeTutorState(true);
    const snapshot = makeAppSmokeSnapshot();
    snapshot.resumableSessions[0].id = state.session.id;
    mockedApi.dashboardGetSnapshot.mockResolvedValue(snapshot);
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    mockedApi.studyCreateSession.mockResolvedValue(state);
    await act(async () => root!.render(<App />));
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each(['tạo', 'mở lại'] as const)('khóa Cài đặt và Palette khi %s Thi thử với IPC chậm', async action => {
    const state = makeTutorState(false);
    Object.assign(state.session, { id: 'exam-slow', mode: 'exam', remainingMs: 60000 });
    let resolve!: (value: StudySessionStateDto) => void;
    const pending = new Promise<StudySessionStateDto>(done => { resolve = done; });
    const creating = action === 'tạo';
    if (creating) mockedApi.studyCreateSession.mockReturnValueOnce(pending);
    else {
      mockedApi.studyListSessions.mockResolvedValue([state.session]);
      mockedApi.studyGetSessionState.mockReturnValueOnce(pending);
    }
    await click('.floating-pill button:nth-child(2)');
    if (creating) await click('input[name="study-mode"][value="exam"]');
    const start = [...container!.querySelectorAll('button')].find(b =>
      b.textContent?.trim() === (creating ? 'Bắt đầu thi thử' : 'Mở phiên'));
    await act(async () => start!.click());
    expect(creating ? mockedApi.studyCreateSession : mockedApi.studyGetSessionState).toHaveBeenCalledTimes(1);
    const tryPalette = async () => {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
      });
      expect(find('[data-palette][open]')).toBeNull();
    };
    await click(settings);
    expect(find('#settings-tab-general')).toBeNull();
    await click('.mobile-topbar [aria-label="Tìm nhanh"]');
    expect(find('[data-palette][open]')).toBeNull();
    await tryPalette();
    await act(async () => resolve(state));
    expect(container!.textContent).not.toContain('Đang khởi tạo');
    expect(find('.option-btn')).toBeTruthy();
    chrome(true);
    await tryPalette();
    await back();
    const workbench = find('.workbench-subbar')!.parentElement!;
    expect(workbench.textContent).toContain('Bài chưa nộp');
    expect(workbench.textContent).not.toMatch(/FSRS|Đáp án đúng|Lịch ôn/);
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
  });

  it('mở lại điều hướng sau khi IPC tiếp tục Gia sư thất bại', async () => {
    const state = makeTutorState(true);
    mockedApi.studyListSessions.mockResolvedValue([{ ...state.session, status: 'paused' }]);
    let reject!: (error: Error) => void;
    mockedApi.studyResumeTutorSession.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    await click('.floating-pill button:nth-child(2)');
    await act(async () => [...container!.querySelectorAll('button')].find(b => b.textContent === 'Tiếp tục')!.click());
    expect(mockedApi.studyResumeTutorSession).toHaveBeenCalledWith(state.session.id);
    await click(settings);
    expect(find('#settings-tab-general')).toBeNull();
    await act(async () => reject(new Error('Không thể tiếp tục')));
    expect(container!.textContent).toContain('Chưa mở được phiên học. Hãy thử lại.');
    await click(settings);
    expect(find('#settings-tab-general')).toBeTruthy();
    await back();
    await back();
    expect(find('[data-testid="dashboard-view"]')).toBeTruthy();
  });

  it.each([
    ['tiếp tục', resume],
    ['ôn đến hạn', '[data-testid="dash-cta-mcq-due"]'],
  ])('V11e · Gia sư (%s) ẩn topbar, Back từ Cài đặt trả về thiết lập rồi về Hôm nay', async (_, start) => {
    expect(window.__ashHandleBack!()).toBe(false);
    await click(start);
    expect(find('.option-btn')).toBeTruthy();
    chrome(true);
    await back();
    expect(document.querySelector('.ash-confirm')?.textContent).toContain('Rời phiên Gia sư?');
    await click('.ash-confirm [data-confirm="accept"]');
    chrome(false);
    const setup = find('[data-testid="study-setup-panel"]')!;
    expect(setup).toBeTruthy();
    await click(settings);
    expect(find('#settings-tab-general')).toBeTruthy();
    expect(setup.isConnected).toBe(true);
    await back();
    expect(find('#settings-tab-general')).toBeNull();
    expect(find('[data-testid="study-setup-panel"]')).toBe(setup);
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(start === resume ? 1 : 0);
    expect(mockedApi.studyCreateSession).toHaveBeenCalledTimes(start === resume ? 0 : 1);
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    chrome(false);
    await back();
    expect(find('[data-testid="dashboard-view"]')).toBeTruthy();
    expect(window.__ashHandleBack!()).toBe(false);
  });

  it('trích dẫn → Reader → Tủ sách → Cài đặt → Back không phát lại lệnh mở sách', async () => {
    await click(resume);
    await click('[data-testid="workbench-citation-btn"]');
    await click('[aria-label="Mở sách trong Thư viện"]');
    expect(find('[data-testid="library-back-to-shelf-btn"]')).toBeTruthy();
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledWith(BOOK_MILLER.id);
    chrome(true);
    await back();
    chrome(false);
    const before = find(shelf)!;
    expect(before).toBeTruthy();
    const opens = mockedApi.libraryOpenBook.mock.calls.length;
    await click(settings);
    expect(find('#settings-tab-general')).toBeTruthy();
    await back();
    expect(find('#settings-tab-general')).toBeNull();
    expect(find(shelf)).toBe(before);
    expect(find('[data-testid="library-return-to-question-btn"]')?.textContent).toBe('Về câu #1');
    expect(find('[data-testid="library-back-to-shelf-btn"]')).toBeNull();
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledTimes(opens);
    chrome(false);
  });

  it.each(['kho trống', 'đã chọn bộ lọc'])('nhập QBank chậm từ Cài đặt, cập nhật Bàn học khi %s', async scenario => {
    const empty = scenario === 'kho trống';
    const pending = deferred<void>();
    mockedApi.spikeGetRuntimeInfo.mockResolvedValue(androidRuntime);
    if (empty) mockedApi.qbankGetFilterCatalog.mockResolvedValueOnce({ ...FILTER_CATALOG, totalQuestions: 0, modules: [] });
    mockedApi.qbankPickAndImportGmhsZipAndroid.mockImplementationOnce(async () => {
      await pending.promise;
      mockedApi.qbankGetFilterCatalog.mockResolvedValue({ ...FILTER_CATALOG, totalQuestions: 17 });
      return {
        runId: 'qa', releaseId: 1, catalogId: 'GMHS', catalogVersion: 1, replay: false,
        newCount: 17, changedCount: 0, unchangedCount: 0, svgAssetCount: 0, srsCardsReset: 0,
      };
    });
    await click('.floating-pill button:nth-child(2)');
    const setup = find('[data-testid="study-setup-panel"]');
    if (empty) expect(container!.textContent).toContain('Thêm bộ câu hỏi đầu tiên');
    else await click('[data-pool="unanswered"]');
    await click(settings);
    await click('#settings-tab-content');
    await click('#settings-gmhs-saf');
    expect(mockedApi.qbankPickAndImportGmhsZipAndroid).toHaveBeenCalledTimes(1);
    if (!empty) await back();
    expect(mockedApi.qbankGetFilterCatalog).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve());
    if (empty) {
      expect(find('#settings-import-status')?.textContent).toContain('Đã nhập GMHS');
      expect(mockedApi.qbankGetFilterCatalog).toHaveBeenCalledTimes(1);
      await back();
    } else {
      expect(find('[data-testid="study-setup-panel"]')).toBe(setup);
      expect(find('[data-pool="unanswered"]')?.getAttribute('aria-checked')).toBe('true');
    }
    expect(mockedApi.qbankGetFilterCatalog).toHaveBeenCalledTimes(2);
    expect(find('[data-pool="all"] .num')?.textContent).toBe('17');
  });

  it('hủy nhập QBank không tải lại catalog khi đóng Cài đặt', async () => {
    const pending = deferred<Awaited<ReturnType<typeof ashApi.qbankPickAndImportGmhsZipAndroid>>>();
    mockedApi.spikeGetRuntimeInfo.mockResolvedValue(androidRuntime);
    mockedApi.qbankPickAndImportGmhsZipAndroid.mockReturnValueOnce(pending.promise);
    await click('.floating-pill button:nth-child(2)');
    await click(settings);
    await click('#settings-tab-content');
    await click('#settings-gmhs-saf');
    await act(async () => pending.reject(new Error('Người dùng đã hủy chọn tệp ZIP.')));
    await back();
    expect(mockedApi.qbankGetFilterCatalog).toHaveBeenCalledTimes(1);
  });

  const startSlowPdfImport = () => {
    const pending = deferred<void>();
    const added = { ...BOOK_MILLER, id: 'added', title: 'Sách mới' };
    mockedApi.spikeGetRuntimeInfo.mockResolvedValue(androidRuntime);
    mockedApi.libraryPickAndImportPdfsAndroid.mockImplementationOnce(async () => {
      await pending.promise;
      mockedApi.libraryListBooks.mockResolvedValue([BOOK_MILLER, added]);
      return { imported: [{ book: added, deduplicated: false }], deduplicated: [], failed: [] };
    });
    return pending;
  };

  it('nhập PDF chậm không đóng xác nhận xóa trên kệ dù không có nháp', async () => {
    const pending = startSlowPdfImport();
    await click('.floating-pill button:nth-child(3)');
    await click('[data-testid="bookshelf-import-btn"]');
    await click('[data-testid^="bookshelf-more-"]');
    await click('[aria-label^="Xóa sách"]');
    await act(async () => pending.resolve());
    expect(find('[role="menu"]')?.textContent).toContain('Xác nhận xóa');
    expect(find('[data-library-book-card="added"]')).toBeTruthy();
    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
    await back();
    expect(find('[role="menu"]')).toBeNull();
    expect(find(shelf)).toBeTruthy();
  });

  it.each(['đang hỏi', 'đã ở lại và mở Cài đặt'])('nhập PDF chậm giữ nháp metadata khi %s', async scenario => {
    const pending = startSlowPdfImport();
    await click('.floating-pill button:nth-child(3)');
    const asking = scenario === 'đang hỏi';
    if (asking) await click('[data-testid="bookshelf-import-btn"]');
    const input = await editTitle();
    if (!asking) await click('[data-testid="bookshelf-import-btn"]');
    await back();
    const dialog = document.querySelector('.ash-confirm[open]');
    expect(dialog).toBeTruthy();
    if (!asking) {
      await back();
      await click(settings);
    }
    await act(async () => pending.resolve());
    if (asking) expect(document.querySelector('.ash-confirm[open]')).toBe(dialog);
    else expect(find('#settings-tab-general')).toBeTruthy();
    await back();
    expect(find('[aria-label="Tên sách"]')).toBe(input);
    expect(input.value).toBe('Tên đang sửa');
    expect(find('[data-library-book-card="added"]')).toBeTruthy();
    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
    await back();
    expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
    await back();
  });

  it.each([1, 2])('nhận kết quả nhập %i PDF khi Cài đặt đang mở, Back đóng đúng lớp', async count => {
    const prior = { ...BOOK_MILLER, id: 'prior', title: 'Sách có sẵn' };
    const added = [BOOK_MILLER, { ...BOOK_MILLER, id: 'other', title: 'Sách thứ hai' }].slice(0, count);
    mockedApi.libraryListBooks.mockResolvedValue([prior]);
    mockedApi.spikeGetRuntimeInfo.mockResolvedValue(androidRuntime);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    mockedApi.libraryPickAndImportPdfsAndroid.mockImplementationOnce(async () => {
      await pending;
      mockedApi.libraryListBooks.mockResolvedValue([prior, ...added]);
      return { imported: added.map(book => ({ book, deduplicated: false })), deduplicated: [], failed: [] };
    });
    await click('.floating-pill button:nth-child(3)');
    await click('[data-testid="bookshelf-import-btn"]');
    expect(find(shelf)?.textContent).toContain('Đang nhập...');
    await click(settings);
    const close = find('[aria-label="Đóng Cài đặt"]');
    expect(close).toBeTruthy();
    await act(async () => finish());
    expect(mockedApi.libraryPickAndImportPdfsAndroid).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(close);
    expect(find(shelf)?.closest('[inert]')).toBeTruthy();
    expect(find('.shelf-notices')?.textContent).toContain(count === 1 ? `Đã nhập ${BOOK_MILLER.title}` : 'Đã nhập 2 sách');
    await back();
    expect(find('#settings-tab-general')).toBeNull();
    expect(document.activeElement).toBe(find(settings));
    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
    expect(find(shelf)?.textContent).not.toContain('Đang nhập...');
    expect(find('[data-testid="bookshelf-import-btn"]')?.matches(':disabled')).toBe(false);
    for (const book of added) expect(find(`[data-library-book-card="${book.id}"]`)).toBeTruthy();
  });

  it('xóa sách hoàn tất dưới Cài đặt, Back trả về đúng kệ và gỡ menu xóa', async () => {
    const kept = { ...BOOK_MILLER, id: 'kept', title: 'Sách giữ lại' };
    mockedApi.libraryListBooks.mockResolvedValue([BOOK_MILLER, kept]);
    let finish!: () => void;
    mockedApi.libraryDeleteBook.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await click('.floating-pill button:nth-child(3)');
    const before = find(shelf);
    await click(`[data-testid="bookshelf-more-${BOOK_MILLER.id}"]`);
    await click('[aria-label^="Xóa sách"]');
    await click('[role="menu"] div [role="menuitem"]');
    expect(mockedApi.libraryDeleteBook).toHaveBeenCalledExactlyOnceWith(BOOK_MILLER.id);
    expect(before?.textContent).toContain('Đang xóa...');
    await click(settings);
    await act(async () => finish());
    expect(find('#settings-tab-general')).toBeTruthy();
    expect(before?.previousElementSibling?.textContent).toContain('Đã xóa sách khỏi tủ sách.');
    await back();
    expect(find(shelf)).toBe(before);
    expect(find(`[data-library-book-card="${BOOK_MILLER.id}"]`)).toBeNull();
    expect(find('[data-library-book-card="kept"]')).toBeTruthy();
    expect(document.activeElement).toBe(find(settings));
    await back();
    expect(find('[data-testid="dashboard-view"]')).toBeTruthy();
  });

  it.each([true, false])('bảo vệ nháp khi xóa cuốn đang sửa, IPC thành công = %s', async success => {
    const pending = deferred<void>();
    mockedApi.libraryDeleteBook.mockReturnValueOnce(pending.promise);
    await click('.floating-pill button:nth-child(3)');
    const input = await editTitle();
    const requestDelete = async () => {
      await click('[data-testid^="bookshelf-more-"]');
      await click('[aria-label^="Xóa sách"]');
      await click('[role="menu"] div [role="menuitem"]');
    };
    await requestDelete();
    expect(mockedApi.libraryDeleteBook).not.toHaveBeenCalled();
    expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
    await back();
    expect(input.value).toBe('Tên đang sửa');
    expect(mockedApi.libraryDeleteBook).not.toHaveBeenCalled();
    expect(find('[role="menu"]')).toBeTruthy();
    await back();
    await requestDelete();
    await click('.ash-confirm [data-confirm="accept"]');
    expect(mockedApi.libraryDeleteBook).toHaveBeenCalledExactlyOnceWith(BOOK_MILLER.id);
    await back();
    expect(find('[aria-label="Tên sách"]')).toBe(input);
    await act(async () => success ? pending.resolve() : pending.reject(new Error('Không xóa được')));
    if (success) {
      expect(find('[aria-label="Tên sách"]')).toBeNull();
      expect(find('[role="menu"]')).toBeNull();
      expect(find('.shelf-notices')?.textContent).toContain('Đã xóa sách');
      await back();
      expect(find('[data-testid="dashboard-view"]')).toBeTruthy();
    } else {
      expect(find('[aria-label="Tên sách"]')).toBe(input);
      expect(input.value).toBe('Tên đang sửa');
      expect(find('[role="menu"]')).toBeTruthy();
      await back();
      await back();
      expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
      await back();
    }
  });

  it('chọn sửa lại cùng sách giữ nháp, chỉ chuyển sang sửa sách khác khi đồng ý bỏ nháp', async () => {
    const other = { ...BOOK_MILLER, id: 'other', title: 'Sách khác' };
    mockedApi.libraryListBooks.mockResolvedValue([BOOK_MILLER, other]);
    await click('.floating-pill button:nth-child(3)');
    const input = await editTitle();
    await back();
    await back();
    const edit = '[role="menu"] [aria-label^="Sửa thông tin"]';
    await click(`[data-testid="bookshelf-more-${BOOK_MILLER.id}"]`);
    await click(edit);
    expect(document.querySelector('.ash-confirm')).toBeNull();
    expect(input.value).toBe('Tên đang sửa');
    await click('[data-testid="bookshelf-more-other"]');
    await click(edit);
    expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
    await back();
    expect(find('[aria-label="Tên sách"]')).toBe(input);
    expect(input.value).toBe('Tên đang sửa');
    await click(edit);
    await click('.ash-confirm [data-confirm="accept"]');
    expect((find('[aria-label="Tên sách"]') as HTMLInputElement).value).toBe(other.title);
  });

  it('giữ nháp metadata dưới Cài đặt, hỏi trước khi mở sách hoặc đổi tab sau Back', async () => {
    await click('.floating-pill button:nth-child(3)');
    const title = '[aria-label="Tên sách"]';
    const input = await editTitle();
    await click(settings);
    expect(find('#settings-tab-general')).toBeTruthy();
    expect(document.querySelector('.ash-confirm')).toBeNull();
    expect(find('.floating-pill')?.closest('[inert][aria-hidden="true"]')).toBeTruthy();
    await back();
    expect(find('#settings-tab-general')).toBeNull();
    expect(find(title)).toBe(input);
    expect(input.value).toBe('Tên đang sửa');
    await click('[aria-label^="Mở sách "]');
    expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
    await back();
    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
    expect(find(title)).toBe(input);
    expect(input.value).toBe('Tên đang sửa');
    await click('.floating-pill button:first-child');
    expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
    await click('.ash-confirm [data-confirm="accept"]');
    expect(find('[data-testid="dashboard-view"]')).toBeTruthy();
    expect(find(title)).toBeNull();
  });
});

describe('Trạng thái điều hướng câu hỏi (RM-10)', () => {
  async function openNav(state: StudySessionStateDto, desktop = true) {
    setViewportDesktop(desktop);
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    if (state.session.mode === 'exam' && state.session.status === 'submitted') {
      const current = container!.querySelector<HTMLButtonElement>(
        `.exam-results .q-nav-item[aria-label^="Câu ${state.activeItem.itemOrdinal}:"]`,
      )!;
      await act(async () => current.click());
    } else if (!desktop) {
      const toggle = container!.querySelector<HTMLButtonElement>('[title="Ẩn/hiện danh sách câu hỏi"]');
      if (toggle) await act(async () => toggle.click());
    }
    return container!.querySelector<HTMLElement>('nav[aria-label="Danh sách câu hỏi"]')!;
  }

  function expectStatus(button: HTMLButtonElement, name: string, icon: string) {
    expect(button.getAttribute('aria-label')).toBe(name);
    expect(button.querySelector(`[aria-hidden="true"] svg.lucide-${icon}`)).not.toBeNull();
  }

  it('Gia sư phân biệt câu đã chấm và cập nhật nháp, cờ ngay khi chọn', async () => {
    const state = makeTutorState(false, 2);
    state.navItems[0] = makeTutorState(true).navItems[0];
    const nav = await openNav(state);
    const [first, current] = nav.querySelectorAll('button');
    expectStatus(first, 'Câu 1: Đúng', 'check');
    expectStatus(current, 'Câu 2: Chưa trả lời', 'minus');
    expect(nav.querySelectorAll('[aria-current]')).toHaveLength(1);
    expect(current.getAttribute('aria-current')).toBe('step');

    await act(async () => container!.querySelector<HTMLButtonElement>('.option-btn')!.click());
    expectStatus(current, 'Câu 2: Đang nháp', 'pencil');
    await act(async () => container!.querySelector<HTMLButtonElement>('.study-flag-btn')!.click());
    expectStatus(current, 'Câu 2: Đang nháp, Đã gắn cờ', 'pencil');
    expect(current.querySelector('.lucide-flag')).not.toBeNull();
  });

  it.each([true, false])('Thi thử chưa nộp ẩn kết quả kể cả khi DTO có điểm (desktop=%s)', async desktop => {
    const state = makeTutorState(false);
    state.session.mode = 'exam';
    state.session.totalItems = 4;
    const [base] = state.navItems;
    state.navItems = [
      { ...base, isCorrect: false, isUnanswered: true },
      { ...base, sessionItemId: 102, itemOrdinal: 2, hasDraft: true, isCorrect: false, isFlagged: true },
      { ...base, sessionItemId: 103, itemOrdinal: 3, isSubmitted: true, hasDraft: true, isCorrect: true },
      { ...base, sessionItemId: 104, itemOrdinal: 4, isLocked: true, isUnanswered: true, isCorrect: false },
    ];
    const nav = await openNav(state, desktop);
    const [current, draft, answered, locked] = nav.querySelectorAll('button');
    expect(container!.querySelector('.exam-results, .exam-filters, .exam-insights, .rate-btn, .study-core, .study-verdict, .option-rationale')).toBeNull();
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith('studio_exam', expect.anything());
    expectStatus(current, 'Câu 1: Chưa trả lời', 'minus');
    expect(current.getAttribute('aria-current')).toBe('step');
    expectStatus(draft, 'Câu 2: Đã trả lời (nháp), Đã gắn cờ', 'pencil');
    expect(draft.querySelector('.lucide-flag')).not.toBeNull();
    expectStatus(answered, 'Câu 3: Đã trả lời', 'circle-dot');
    expectStatus(locked, 'Câu 4: Đã khóa', 'lock');
    expect(locked.getAttribute('aria-description')).toBe('Xem điều kiện mở khóa');
    await act(async () => container!.querySelector<HTMLButtonElement>('.option-btn')!.click());
    expectStatus(current, 'Câu 1: Đã trả lời (nháp)', 'pencil');
    expect(nav.innerHTML).not.toMatch(/đúng|sai|bỏ trống|is-correct|is-wrong|is-unanswered|lucide-check|lucide-x/i);
    const qpick = container!.querySelector<HTMLSelectElement>('select.study-qpick');
    expect(qpick).not.toBeNull();
    expect(qpick!.innerHTML).not.toMatch(/(?::|,)\s*(?:Đúng|Sai|Bỏ trống)\b/i);
    expect(qpick!.getAttribute('aria-label') ?? '').not.toMatch(/(?::|,)\s*(?:Đúng|Sai|Bỏ trống)\b/i);
  });

  it.each([true, false])('xem lại Thi thử tách 8 câu sai và 2 câu bỏ trống (desktop=%s)', async desktop => {
    const state = makeTutorState(false, 10);
    Object.assign(state.session, {
      mode: 'exam', status: 'submitted', totalItems: 10, answeredCount: 8,
      incorrectCount: 8, unansweredCount: 2, scorePercent: 0,
    });
    Object.assign(state.activeItem, { isSubmitted: true, isCorrect: false, isUnanswered: true, isFlagged: true });
    state.navItems = Array.from({ length: 10 }, (_, i) => ({
      ...state.navItems[0], sessionItemId: 101 + i, itemOrdinal: i + 1,
      isSubmitted: true, isCorrect: false, isUnanswered: i >= 8, hasDraft: i < 8, draftOptionOrdinal: i < 8 ? 1 : null,
      isFlagged: i === 9,
    }));
    const nav = await openNav(state, desktop);
    const buttons = nav.querySelectorAll('button');
    expect(nav.querySelectorAll('.is-wrong')).toHaveLength(8);
    expect(nav.querySelectorAll('.is-unanswered')).toHaveLength(2);
    for (let i = 0; i < 8; i++) expectStatus(buttons[i], `Câu ${i + 1}: Sai`, 'x');
    expectStatus(buttons[8], 'Câu 9: Bỏ trống', 'circle');
    expectStatus(buttons[9], 'Câu 10: Bỏ trống, Đã gắn cờ', 'circle');
    expect(buttons[9].getAttribute('aria-current')).toBe('step');
    expect(buttons[9].querySelector('.lucide-flag')).not.toBeNull();
    expect(buttons[9].querySelector('.lucide-x')).toBeNull();
  });
});

describe('Kết quả Thi thử (RM-08)', () => {
  const press = (text: string) => act(async () => {
    const button = [...container!.querySelectorAll('button')].find(b => b.textContent?.trim() === text);
    expect(button?.disabled).toBe(false);
    button!.click();
  });
  const navLabels = () => [...container!.querySelectorAll('.q-nav-item')].map(b => b.getAttribute('aria-label'));
  const open = async (items: [topic: string | null, correct: boolean | null][] = [
    ['Đường thở', true], ['Đường thở', false], ['Đường thở', null], ['Gây tê vùng', false], ['Hồi sức', true],
  ]) => {
    const base = makeTutorState(true);
    const totalItems = items.length;
    const correctCount = items.filter(([, correct]) => correct === true).length;
    const unansweredCount = items.filter(([, correct]) => correct === null).length;
    const navItems = items.map(([topic, correct], i) => ({
      ...base.navItems[0], sessionItemId: 101 + i, itemOrdinal: i + 1, questionId: 51 + i,
      isCorrect: correct === true, isUnanswered: correct === null,
      isFlagged: correctCount < totalItems && [0, 2, 3].includes(i),
      examTopic: topic === null ? undefined : {
        moduleExternalId: topic, moduleName: topic,
        activeFocusMs: [1200, 3000, null, 0, 9000][i] ?? null,
      },
    }));
    const session = {
      ...base.session, id: 'exam-rm08', mode: 'exam' as const, status: 'submitted' as const,
      totalItems, correctCount, unansweredCount, incorrectCount: totalItems - correctCount - unansweredCount,
      answeredCount: totalItems - unansweredCount, scorePercent: 100 * correctCount / totalItems,
    };
    mockedApi.studyGetSessionState.mockImplementation(async (_id, ordinal) => {
      const index = (ordinal ?? 1) - 1;
      const item = navItems[index];
      return { session, navItems, activeItem: {
        ...makeTutorItem(true, index + 1), ...item, activeFocusMs: item.examTopic?.activeFocusMs ?? null,
        stem: `Nội dung câu ${index + 1}`,
      } };
    });
    await act(async () => root!.render(<WorkbenchView initialSessionId={session.id} />));
  };

  it('tính trên tất cả câu kể cả câu trống, chỉ lấy thời gian đã ghi và xếp tỷ lệ thấp lên đầu', async () => {
    await open();
    expect(document.activeElement?.textContent).toBe('Kết quả Thi thử');
    expect(container!.querySelector('.exam-score')?.textContent).toContain('2/5 câu đúng 40,0%');
    const cards = [...container!.querySelectorAll('.exam-topic-card')].map((card) => [
      card.querySelector('.exam-topic-name')?.textContent,
      card.querySelector('.exam-topic-score')?.textContent,
      card.querySelector('.exam-topic-time')?.textContent,
    ]);
    expect(cards).toEqual([
      ['Gây tê vùng Yếu nhất', '0/1 câu đúng (0,0%)', 'Chưa ghi nhận'],
      ['Đường thở', '1/3 câu đúng (33,3%)', '2,1 giây (2/3 câu)'],
      ['Hồi sức', '1/1 câu đúng (100,0%)', '9 giây (1/1 câu)'],
    ]);
    expect(
      [...container!.querySelectorAll('.exam-topic-score .exam-score-pct')].map(el => el.textContent),
    ).toEqual(['(0,0%)', '(33,3%)', '(100,0%)']);
    expect(container!.querySelector('.exam-weakest-summary .exam-score-pct')?.textContent).toBe('(0,0%)');
    expect(container!.querySelector('aside')?.textContent).toContain('4,4 giây/câu (3/5 câu có ghi nhận)');
    expect(container!.querySelectorAll('.exam-composition rect')).toHaveLength(3);
    expect(container!.querySelector('.exam-results table')).toBeNull();
    expect(container!.querySelector('.exam-results [style]')).toBeNull();
    expect(container!.querySelectorAll('.exam-legend svg[aria-hidden="true"]')).toHaveLength(4);
    expect(container!.querySelectorAll('.exam-results .ash-btn[data-variant="primary"]')).toHaveLength(1);
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(1);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    });
    expect(mockedApi.srsOverrideReview).not.toHaveBeenCalled();
    await press('Về Thiết lập');
    expect(container!.querySelector('.exam-results')).toBeNull();
    expect(container!.textContent).toContain('Duyệt nhanh QBank');
  });

  it('nêu chuyên đề yếu nhất ngay dưới tiêu đề và giữ tên truy cập từ chữ hiển thị', async () => {
    await open();
    const summary = container!.querySelector('.exam-bento-topics h3 + p')!;
    expect(summary.previousElementSibling?.textContent).toBe('Theo chuyên đề');
    expect(summary.textContent).toBe('Yếu nhất: Gây tê vùng · 0/1 câu đúng (0,0%)');
    const list = container!.querySelector('.exam-topic-list[role="list"]')!;
    expect(container!.querySelector('.exam-results table')).toBeNull();
    const first = list.querySelector('.exam-topic-card .exam-topic-name')!;
    expect(first.textContent).toBe('Gây tê vùng Yếu nhất');
    expect(first.querySelector('.exam-weakest-badge')?.textContent).toBe('Yếu nhất');
    expect(list.querySelectorAll('.exam-weakest-badge')).toHaveLength(1);
    expect(list.querySelector('.exam-rate-fill')?.getAttribute('width')).toBe('0');
    for (const element of [summary, first]) {
      expect(element.matches('[aria-label], [aria-labelledby], [aria-hidden="true"], [tabindex]')).toBe(false);
    }
    expect(first.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it('liệt kê các chuyên đề đồng hạng theo tỷ lệ và giữ đúng mẫu số của từng chuyên đề', async () => {
    await open([
      ['Hồi sức', true], ['Hồi sức', false], ['Đường thở', false], ['Đường thở', true],
      ['Đường thở', true], ['Đường thở', null], ['Gây tê vùng', true],
    ]);
    expect(container!.querySelector('.exam-bento-topics h3 + p')?.textContent).toBe(
      'Yếu nhất: Đường thở · 2/4 câu đúng (50,0%), Hồi sức · 1/2 câu đúng (50,0%)');
    expect([...container!.querySelectorAll('.exam-topic-name')].map(el => el.textContent)).toEqual([
      'Đường thở Yếu nhất', 'Hồi sức Yếu nhất', 'Gây tê vùng',
    ]);
  });

  it('tóm tắt tối đa ba tên nhưng gắn nhãn cho mọi hàng đồng hạng thấp nhất', async () => {
    await open([['E', null], ['D', false], ['C', false], ['B', false], ['A', false], ['G', true]]);
    expect(container!.querySelector('.exam-bento-topics h3 + p')?.textContent).toBe(
      'Yếu nhất: A · 0/1 câu đúng (0,0%), B · 0/1 câu đúng (0,0%), C · 0/1 câu đúng (0,0%) và 2 chuyên đề khác');
    expect(container!.querySelectorAll('.exam-topic-list .exam-weakest-badge')).toHaveLength(5);
  });

  it('không coi hai tỷ lệ cùng hiển thị 2,2% là đồng hạng khi phân số khác nhau', async () => {
    const oneCorrect = (topic: string, total: number) =>
      Array.from({ length: total }, (_, i): [string, boolean] => [topic, i === 0]);
    await open([...oneCorrect('Đường thở', 45), ...oneCorrect('Hồi sức', 46)]);
    expect(container!.querySelector('.exam-bento-topics h3 + p')?.textContent).toBe('Yếu nhất: Hồi sức · 1/46 câu đúng (2,2%)');
    expect(container!.querySelectorAll('.exam-topic-list .exam-weakest-badge')).toHaveLength(1);
  });

  it('không gắn nhãn yếu nhất khi mọi chuyên đề đồng hạng', async () => {
    await open([['Đường thở', true], ['Hồi sức', true], ['Gây tê vùng', false], ['Gây tê vùng', true], ['Hồi sức', false], ['Đường thở', false]]);
    expect(container!.querySelectorAll('.exam-topic-card')).toHaveLength(3);
    expect(container!.textContent).not.toContain('Yếu nhất');
  });

  it('giữ thẻ điểm nhưng không gắn nhãn yếu nhất khi chỉ có một chuyên đề', async () => {
    await open([['Đường thở', false], ['Đường thở', true]]);
    expect(container!.querySelector('.exam-topic-score')?.textContent).toBe('1/2 câu đúng (50,0%)');
    expect(container!.textContent).not.toContain('Yếu nhất');
    // Khi không có câu bỏ trống, nhãn nút Tạo phiên Gia sư hiển thị gọn đúng 'từ câu sai'.
    expect(container!.querySelector('[data-testid="summary-tutor-missed-btn"]')?.textContent?.trim()).toBe('Tạo phiên Gia sư từ câu sai');
  });

  it('#523 · hiển thị nhãn trung thực khi chỉ có câu bỏ trống và 0 câu sai', async () => {
    await open([['Đường thở', null], ['Đường thở', true]]);
    expect(container!.querySelector('[data-testid="summary-tutor-missed-btn"]')?.textContent?.trim()).toBe('Tạo phiên Gia sư từ câu bỏ trống');
    expect(container!.querySelector('.exam-score-ring')?.classList.contains('is-mid')).toBe(true);
  });

  it('#523 · đổi màu ExamScoreRing theo ngưỡng và đặt children đúng tile hero / followup', async () => {
    await open([['Đường thở', true], ['Đường thở', true], ['Đường thở', true], ['Đường thở', true]]);
    expect(container!.querySelector('.exam-score-ring')?.classList.contains('is-good')).toBe(true);
    expect(container!.querySelector('.exam-bento-followup')).toBeNull();
    expect(container!.querySelector('.exam-bento-hero .ash-paper-surface')).toBeNull();
    expect(container!.querySelector('.exam-bento-hero')?.classList.contains('ash-paper-surface')).toBe(false);

    await act(async () => root!.render(null));
    await open([['Đường thở', false], ['Đường thở', false], ['Đường thở', true]]);
    expect(container!.querySelector('.exam-score-ring')?.classList.contains('is-low')).toBe(true);
    expect(container!.querySelector('.exam-bento-followup')).not.toBeNull();

    // Khi totalItems không khớp tổng đúng/sai/trống (complete=false), không vẽ vòng điểm hay thanh tỷ lệ giả.
    const base = makeTutorState(true);
    const badNav = [
      { ...base.navItems[0], sessionItemId: 301, itemOrdinal: 1, questionId: 351, isCorrect: true, isUnanswered: false },
      { ...base.navItems[0], sessionItemId: 302, itemOrdinal: 2, questionId: 352, isCorrect: false, isUnanswered: false },
    ];
    mockedApi.studyGetSessionState.mockResolvedValueOnce({
      session: { ...base.session, id: 'exam-incomplete', mode: 'exam', status: 'submitted', totalItems: 2, correctCount: 0, incorrectCount: 0, unansweredCount: 0, answeredCount: 0, scorePercent: null },
      navItems: badNav,
      activeItem: { ...makeTutorItem(true, 1), ...badNav[0] },
    });
    await act(async () => root!.render(<WorkbenchView key="exam-incomplete" initialSessionId="exam-incomplete" />));
    expect(container!.querySelector('.exam-score-ring')).toBeNull();
    expect(container!.querySelector('.exam-composition')).toBeNull();
    expect(container!.textContent).toContain('Chưa đủ dữ liệu để tính điểm');
  });

  it.each([true, false])('lọc đúng tập, nhảy theo số câu gốc và đi tiếp trong bộ lọc (desktop=%s)', async desktop => {
    setViewportDesktop(desktop);
    await open();
    const wrong = ['Câu 2: Sai', 'Câu 4: Sai, Đã gắn cờ'];
    const blank = 'Câu 3: Bỏ trống, Đã gắn cờ';
    const flagged = ['Câu 1: Đúng, Đã gắn cờ', blank, wrong[1]];
    await press('Sai 2');
    expect(navLabels()).toEqual(wrong);
    await press('Bỏ trống 1');
    expect(navLabels()).toEqual([blank]);
    await press('Cờ 3');
    expect(navLabels()).toEqual(flagged);
    expect(container!.querySelector('[aria-label="Lọc câu xem lại"] [aria-checked="true"]')?.textContent).toBe('Cờ 3');
    await press('Xem lại câu sai & bỏ trống');
    expect(navLabels()).toEqual([wrong[0], blank, wrong[1]]);
    expect(container!.textContent).toContain('Nội dung câu 2');
    await press('Sai 2');
    await press('Câu tiếp theo');
    expect(mockedApi.studyGetSessionState).toHaveBeenLastCalledWith('exam-rm08', 4);
    expect(container!.textContent).toContain('Nội dung câu 4');
    await press('Trước');
    expect(container!.textContent).toContain('Nội dung câu 2');
    await press('Bỏ trống 1');
    expect(navLabels()).toEqual([blank]);
    expect(container!.textContent).toContain('Nội dung câu 3');
    await press('Cờ 3');
    expect(navLabels()).toEqual(flagged);
    await act(async () => container!.querySelector<HTMLButtonElement>('.q-nav-item')!.click());
    expect(container!.textContent).toContain('Nội dung câu 1');
    await press('Kết quả');
    expect(container!.querySelector('.exam-results')).not.toBeNull();
  });

  it('Issue #233 · Xem lại bài thi dùng .study-dock để nút FSRS không đè dòng nhắc .fsrs-dock-prompt trên điện thoại', async () => {
    setViewportDesktop(false);
    await open();
    await press('Xem lại tất cả');
    const reviewFooter = container!.querySelector('footer.workbench-action-bar');
    expect(reviewFooter).not.toBeNull();
    expect(reviewFooter!.classList.contains('study-dock')).toBe(true);
    expect(reviewFooter!.querySelector('.study-dock-inner .study-dock-lead .fsrs-row--dock .fsrs-dock-prompt')).not.toBeNull();
    expect(reviewFooter!.querySelector('.study-dock-inner .study-steps .study-step-prev .study-step-prev-label')?.textContent).toBe('Trước');
    expect(reviewFooter!.querySelector('.study-dock-inner .study-steps .study-step-next')).not.toBeNull();
    // Trên màn hẹp (< 576px), thanh FSRS ở Xem lại dùng chế độ gọn 1 dòng như WorkbenchActionBar.
    const statusText = reviewFooter!.querySelector('[data-testid="fsrs-saved-status"]')?.textContent ?? '';
    expect(statusText).toMatch(/^Đã lưu, ôn lại /);
  });

  it('không dựng điểm chuyên đề hoặc thời gian khi thiếu dữ liệu, vẫn xem được bài đạt 100%', async () => {
    await open(Array(5).fill([null, true]));
    expect(container!.textContent).toContain('100,0%');
    expect(container!.textContent).toContain('Chưa có đủ dữ liệu chuyên đề');
    expect(container!.textContent).not.toContain('Yếu nhất');
    expect(container!.textContent).toContain('Không có câu sai hoặc bỏ trống');
    expect(container!.querySelector('table, [data-testid="summary-tutor-missed-btn"]')).toBeNull();
    expect(container!.textContent).not.toMatch(/NaN|0\/0|0 giây/);
    await press('Cờ 0');
    expect(container!.querySelector('[role="status"]')?.textContent).toBe('Không có câu nào khớp bộ lọc.');
    expect(navLabels()).toEqual([]);
    await press('Xem lại tất cả');
    expect(navLabels()).toHaveLength(5);
  });

  it('giữ tổng kết và báo lỗi khi chưa tải được câu cần xem, cho phép thử lại', async () => {
    await open();
    mockedApi.studyGetSessionState.mockRejectedValueOnce(new Error('Không mở được câu 2.'));
    await press('Xem lại câu sai & bỏ trống');
    expect(container!.querySelector('.exam-results [role="alert"]')?.textContent).toBe('Chưa chuyển được câu. Hãy thử lại.');
    expect(container!.querySelector('.option-btn, .rate-btn')).toBeNull();
    await press('Xem lại câu sai & bỏ trống');
    expect(container!.textContent).toContain('Nội dung câu 2');
    expect(container!.querySelector('.exam-review-bar [role="heading"]')).toBe(document.activeElement);
  });

  it('không suy ra số cờ, câu sai hoặc tỷ lệ đổi đáp án khi thiếu danh sách và báo cáo', async () => {
    const state = makeTutorState(true);
    Object.assign(state.session, {
      mode: 'exam', status: 'submitted', totalItems: 2, correctCount: 1,
      incorrectCount: 1, unansweredCount: 0, scorePercent: 50,
    });
    state.navItems = [];
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    expect(container!.textContent).toContain('Chưa có đủ danh sách câu để xem lại.');
    expect(container!.textContent).not.toMatch(/Cờ: 0|Không có câu sai|Tạo phiên Gia sư từ câu sai/);
    vi.mocked(invoke).mockResolvedValue({ items: {}, times: {}, tracked: 0, changed: 0 });
    await press('Phân tích bài thi');
    const dialog = container!.querySelector('dialog.exam-report[open]')!;
    expect(dialog.textContent).toContain('Chưa có dữ liệu phân tích cho lượt thi này.');
    expect(dialog.textContent).not.toMatch(/0\/0|NaN|0%/);
    expect(dialog.querySelector('meter')).toBeNull();
  });

  it('Thi thử nháp chỉ báo điểm, không gọi phân tích lịch sử trên thiết bị', async () => {
    const state = makeTutorState(true);
    Object.assign(state.session, {
      id: 'practice:rm08', mode: 'exam', status: 'submitted', totalItems: 1, unansweredCount: 0,
    });
    state.navItems = [state.navItems[0]];
    mockedApi.practiceApply.mockResolvedValue({ kind: 'practice', state });
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    expect(container!.querySelector('.exam-score')?.textContent).toContain('100,0%');
    expect(container!.querySelector('.exam-insights')).toBeNull();
    await press('Xem lại tất cả');
    expect(container!.textContent).not.toContain('Phân tích bài thi');
    expect(invoke).not.toHaveBeenCalledWith('studio_exam', expect.anything());
  });

  it('#211: đổi kho khi lưu nhãn sai chỉ cho phép đọc studio_exam', async () => {
    await open();
    await press('Xem lại câu sai & bỏ trống');
    const ipc = vi.mocked(invoke).mockResolvedValue({
      tracked: 1, changed: 0, blank: 1, untagged: 1, tags: {}, transitions: [0, 0, 0, 0],
      items: { 102: { first: null, changes: null, wrong: true, tag: null } }, times: {},
    });
    await press('Phân tích bài thi');
    const dialog = container!.querySelector<HTMLDialogElement>('dialog.exam-report[open]')!;
    const select = dialog.querySelector('select')!;
    const guard = await beginStoreRestore();
    await act(async () => {
      select.value = 'reading';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => { guard.commit(); });
    expect(ipc.mock.calls.filter(([cmd]) => cmd === 'studio_exam')).toEqual([
      ['studio_exam', { session: 'exam-rm08' }],
    ]);
    expect(dialog.textContent).toContain('Kho dữ liệu đã thay đổi');
  });

  it('tách phạm vi câu và cả lượt, phân biệt 0 lần đổi với thiếu lịch sử, giữ thao tác phân loại sai', async () => {
    await open();
    const report = {
      tracked: 2, changed: 0, blank: 1, untagged: 2, tags: {}, transitions: [0, 0, 0, 0],
      items: {
        101: { first: 1, changes: 0, wrong: false, tag: null },
        102: { first: null, changes: null, wrong: true, tag: null },
        103: { first: null, changes: null, wrong: false, tag: null },
        104: { first: 2, changes: 0, wrong: true, tag: null },
        105: { first: null, changes: null, wrong: false, tag: null },
      },
      times: { 'Đường thở': [4200, 2] },
    };
    const ipc = vi.mocked(invoke).mockResolvedValue(report);
    await press('Phân tích bài thi');
    const dialog = () => container!.querySelector<HTMLDialogElement>('dialog.exam-report[open]')!;
    expect(dialog().querySelector('section[aria-label^="Câu "]')).toBeNull();
    expect(dialog().querySelector('[aria-label="Cả bài"]')?.textContent).toContain('0/2 câu có lịch sử lựa chọn (0%)');
    expect(dialog().textContent).toContain('Tổng 4,2 giây · Trung bình 2,1 giây/câu');
    expect(dialog().querySelector('meter')?.max).toBe(2);
    await press('Đóng');
    await press('Xem lại câu sai & bỏ trống');
    await press('Phân tích bài thi');
    expect(dialog().querySelector('[aria-label="Câu 2"]')?.textContent).toContain('Chưa ghi nhận lịch sử');
    expect(dialog().textContent).not.toContain('Không có dữ liệu đổi đáp án');
    const select = dialog().querySelector('select')!;
    await act(async () => {
      select.value = 'reading';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(ipc).toHaveBeenLastCalledWith('studio_exam', { session: 'exam-rm08', item: 102, tag: 'reading' });
    await press('Đóng');
    await press('Câu tiếp theo');
    await press('Phân tích bài thi');
    expect(dialog().querySelector('[aria-label="Câu 3"]')?.textContent).toContain('Bỏ trống.');
    expect(dialog().querySelector('select')).toBeNull();
  });
});

describe('Kiểm tra trước khi nộp', () => {
  const button = (label: string) => Array.from(document.querySelectorAll('button'))
    .find(b => b.textContent?.trim() === label)!;
  const press = (label: string) => act(async () => button(label).click());
  const exam = async (id: string, remainingMs = 60000) => {
    const state = makeTutorState(false);
    Object.assign(state.session, { id, mode: 'exam', remainingMs, totalItems: 20 });
    state.navItems = Array.from({ length: 20 }, (_, i) => ({
      ...state.navItems[0], itemOrdinal: i + 1, sessionItemId: i + 1,
    }));
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={id} />));
    return state;
  };

  const back = () => act(async () => {
    expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
  });

  it('Back hủy hộp nộp trước, sau đó báo đang thi và giữ Strict Exam Isolation', async () => {
    await exam('back-exam');
    await press('Nộp bài thi');
    await back();
    expect(document.querySelector('.ash-confirm')).toBeNull();
    expect(container!.textContent).not.toContain('Bài chưa nộp');
    await back();
    expect(container!.textContent).toContain('Bài chưa nộp');
    expect(container!.textContent).not.toMatch(/FSRS|Đáp án đúng|Lịch ôn/);
    expect(container!.querySelector('.option-btn')).toBeTruthy();
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
  });

  it('Back hỏi trước khi rời Gia sư đang làm, ở lại giữ nguyên phiên', async () => {
    const state = makeTutorState(true);
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    await back();
    expect(document.querySelector('.ash-confirm')?.textContent).toContain('Rời phiên Gia sư?');
    await back();
    expect(container!.querySelector('.option-btn')).toBeTruthy();
    await back();
    await press('Về thiết lập');
    expect(button('Duyệt nhanh QBank')).toBeTruthy();
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
  });

  it('Gia sư đã trả lời rồi tạm dừng, Back và Thiết lập cùng hỏi trước khi rời', async () => {
    const state = makeTutorState(true);
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    mockedApi.studyPauseTutorSession.mockResolvedValue({ ...state.session, status: 'paused' });
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    await press('Tạm dừng');
    expect(button('Tiếp tục')).toBeTruthy();
    await back();
    expect(document.querySelector('.ash-confirm')?.textContent).toContain('Rời phiên Gia sư?');
    await press('Ở lại');
    expect(button('Tiếp tục')).toBeTruthy();
    await press('Thiết lập');
    expect(document.querySelector('.ash-confirm')?.textContent).toContain('Rời phiên Gia sư?');
    await press('Về thiết lập');
    expect(button('Duyệt nhanh QBank')).toBeTruthy();
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    expect(mockedApi.studyResumeTutorSession).not.toHaveBeenCalled();
  });

  it('0/20, Esc, Tab, 20/20 kèm cờ, bước đã chốt và chỉ nộp một lần', async () => {
    const state = await exam('wave-empty');
    await press('Nộp bài thi');
    const dialog = document.querySelector('dialog.ash-confirm')!;
    expect(dialog.textContent).toContain('Đã làm 0/20 · Bỏ trống 20 · Gắn cờ 0');
    expect(document.activeElement).toBe(button('Quay lại làm tiếp'));
    for (const key of ['Tab', 'Escape']) {
      await act(async () => { dialog.dispatchEvent(new KeyboardEvent('keydown', { key })); });
    }
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    state.navItems.forEach((item, i) => Object.assign(item, {
      hasDraft: true, draftOptionOrdinal: i ? 1 : null, isSubmitted: !i, isFlagged: i < 3,
    }));
    await press('Nộp bài thi');
    expect(document.querySelector('dialog.ash-confirm')?.textContent).toContain('Đã làm 20/20 · Bỏ trống 0 · Gắn cờ 3');
    const submit = button('Xác nhận nộp bài');
    mockedApi.studyFinishOrAbandonSession.mockResolvedValue({
      ...state, session: { ...state.session, status: 'submitted' },
    });
    await act(async () => { submit.click(); submit.click(); });
    expect(mockedApi.studyFinishOrAbandonSession).toHaveBeenCalledTimes(1);
  });

  it('đợi ghi chậm theo thứ tự và chặn nộp khi cờ chưa lưu, cho phép thử lại', async () => {
    const state = await exam('wave-slow');
    let done!: () => void;
    mockedApi.studyUpdateItemDraft.mockImplementationOnce(() => new Promise(resolve => {
      done = () => { state.navItems[0].hasDraft = true; resolve(undefined); };
    })).mockRejectedValueOnce(new Error('Lỗi ghi cờ')).mockImplementationOnce(async () => {
      state.navItems[0].isFlagged = true;
    });
    await act(async () => container!.querySelector<HTMLButtonElement>('.option-btn')!.click());
    await act(async () => container!.querySelector<HTMLButtonElement>('.study-flag-btn')!.click());
    await press('Nộp bài thi');
    expect(mockedApi.studyUpdateItemDraft).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.ash-confirm')).toBeNull();
    await act(async () => done());
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    expect(document.querySelector('.ash-confirm')).toBeNull();
    await press('Nộp bài thi');
    expect(document.querySelector('.ash-confirm')?.textContent).toContain('Đã làm 1/20 · Bỏ trống 19 · Gắn cờ 1');
    mockedApi.studyFinishOrAbandonSession.mockRejectedValueOnce(new Error('Mất kết nối'));
    await press('Xác nhận nộp bài');
    expect(container!.textContent).toContain('Chưa kết thúc được phiên. Hãy thử lại.');
    await press('Nộp bài thi');
    await press('Quay lại làm tiếp');
    expect(mockedApi.studyFinishOrAbandonSession).toHaveBeenCalledTimes(1);
  });

  it('hết giờ khi hộp đang mở chỉ đồng bộ kết quả, bỏ callback cũ', async () => {
    vi.useFakeTimers();
    const state = await exam('wave-clock', 1500);
    mockedApi.studyObserveClock.mockResolvedValue({
      ...state, session: { ...state.session, remainingMs: null, status: 'submitted' },
    });
    await press('Nộp bài thi');
    const submit = button('Xác nhận nộp bài');
    await act(async () => { await vi.advanceTimersByTimeAsync(2200); });
    await act(async () => submit.click());
    expect(document.querySelector('.ash-confirm')).toBeNull();
    expect(mockedApi.studyObserveClock).toHaveBeenCalledTimes(1);
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe('Kết quả Thi thử');
  });

  it('đọc lại trước khi nộp, hủy khi đáp án đổi nhưng tổng số không đổi', async () => {
    const state = await exam('wave-edited');
    state.navItems[0].draftOptionOrdinal = 1;
    await press('Nộp bài thi');
    const updated = structuredClone(state);
    updated.navItems[0].draftOptionOrdinal = 2;
    mockedApi.studyGetSessionState.mockResolvedValueOnce(updated);
    await press('Xác nhận nộp bài');
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    expect(container!.textContent).toContain('Bài làm đã thay đổi');
  });

  it('hết giờ trong lúc chờ ghi không bật lại hộp hoặc ghi đè kết quả', async () => {
    vi.useFakeTimers();
    const state = await exam('wave-mid-write', 1000);
    let done!: () => void;
    mockedApi.studyUpdateItemDraft.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    mockedApi.studyObserveClock.mockResolvedValue({
      ...state, session: { ...state.session, remainingMs: null, status: 'submitted' },
    });
    await act(async () => container!.querySelector<HTMLButtonElement>('.option-btn')!.click());
    await press('Nộp bài thi');
    await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
    await act(async () => done());
    expect(document.querySelector('.ash-confirm')).toBeNull();
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    expect(document.activeElement?.textContent).toBe('Kết quả Thi thử');
  });

  it('đổi phiên khi đang xác nhận không được nộp phiên cũ', async () => {
    await exam('wave-prev');
    await press('Nộp bài thi');
    const old = button('Xác nhận nộp bài');
    await exam('wave-next');
    await act(async () => old.click());
    expect(document.querySelector('.ash-confirm')).toBeNull();
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
  });

  it('giữ nháp Cloze khi hủy rời màn, bỏ sau xác nhận và không hiện lại ở duyệt nhanh', async () => {
    const state = makeTutorState(false);
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    await press('Tạo Cloze');
    const drawer = () => container!.querySelector<HTMLTextAreaElement>('[aria-label="Nội dung thẻ Cloze"]');
    const edit = drawer()!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(edit, 'Nội dung chưa lưu');
      edit.dispatchEvent(new Event('input', { bubbles: true }));
      edit.focus();
    });
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(document.querySelector('.ash-confirm')).toBeNull();
    edit.blur();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229 })); });
    expect(document.querySelector('.ash-confirm')).toBeNull();
    await act(async () => { window.dispatchEvent(new Event('resource-back', { cancelable: true })); });
    await press('Tiếp tục sửa');
    expect(drawer()?.value).toBe('Nội dung chưa lưu');
    await press('Thiết lập');
    expect(document.querySelector('.ash-confirm')?.textContent).toContain('Bạn sẽ mất thẻ chưa lưu.');
    await press('Bỏ nháp và rời');
    await press('Duyệt nhanh QBank');
    expect(drawer()).toBeNull();
  });

  it('giữ nút phiên khi khóa và nhảy qua hai bước khóa tới câu đang mở', async () => {
    const state = makeTutorState(false, 4);
    state.activeItem.isLocked = true;
    state.session.totalItems = 4;
    state.navItems = Array.from({ length: 4 }, (_, i) => ({
      ...state.navItems[0], sessionItemId: i + 1, itemOrdinal: i + 1, caseStepOrdinal: i + 1, isLocked: i > 0,
    }));
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    expect(button('Tạo Cloze').disabled).toBe(true);
    expect(button('Tạm dừng').disabled).toBe(false);
    await press('Kết thúc');
    await press('Quay lại làm tiếp');
    await press('Về bước đang mở');
    expect(mockedApi.studyGetSessionState).toHaveBeenLastCalledWith(state.session.id, 1);
  });
});

// jsdom dispatches keydown but does not synthesize a button click for Enter.
async function keyAtFocus(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  await act(async () => { document.activeElement!.dispatchEvent(event); });
  return event.defaultPrevented;
}

describe('Đóng PDF của trích dẫn', () => {
  const sources = () => container!.querySelectorAll<HTMLButtonElement>('.citation-card-btn');
  const close = () => container!.querySelector<HTMLButtonElement>('.split-head [data-initial-focus]')!;
  const otherControl = () => container!.querySelector<HTMLButtonElement>('.study-tools-trigger')!;
  async function open(width = 1440) {
    setViewportWidth(width);
    const state = makeTutorState(true);
    state.activeItem.referenceSource = 'Nguồn A; Nguồn B; Nguồn B';
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    const source = sources()[2];
    await act(async () => source.click());
    return source;
  }

  it.each([780, 1440])('trả đúng nút kể cả khi trùng tên và dựng lại lời giải (%i px)', async width => {
    const source = await open(width);
    expect(source.isConnected).toBe(true);
    close().focus();
    await act(async () => close().click());
    expect(document.activeElement === sources()[2]).toBe(true);
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledTimes(1);
    expect(mockedApi.libraryCloseBook).toHaveBeenCalledTimes(1);
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(1);
  });

  it('Ctrl+\\ trả tiêu điểm một lần, không áp dụng lại khi mở PDF từ thanh công cụ', async () => {
    await open();
    close().focus();
    await keyAtFocus('\\', { ctrlKey: true });
    expect(document.activeElement === sources()[2]).toBe(true);
    await keyAtFocus('\\', { ctrlKey: true });
    close().focus();
    await act(async () => close().click());
    expect(document.activeElement === sources()[2]).toBe(false);
  });

  it('Ctrl+\\ không lấy tiêu điểm từ điều khiển khác', async () => {
    await open();
    otherControl().focus();
    await keyAtFocus('\\', { ctrlKey: true });
    expect(container!.querySelector('.split-pane')).toBeNull();
    expect(document.activeElement === otherControl()).toBe(true);
  });

  it.each(['đóng khung', 'chuyển câu', 'chuyển tiêu điểm'])('không mở lại sau khi %s lúc đang tra nguồn', async action => {
    let finish!: () => void;
    mockedApi.knowledgeResolveCitation.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({
        bookId: BOOK_MILLER.id, bookTitle: BOOK_MILLER.title, pageIndex: 16, printedPage: '15', confidence: 'exact',
      });
    }));
    setViewportWidth(1440);
    const state = makeTutorState(true);
    state.activeItem.referenceSource = 'Nguồn A; Nguồn B; Nguồn B';
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    if (action === 'đóng khung') {
      await act(async () => container!.querySelector<HTMLButtonElement>('[aria-label="Mở sách PDF"]')!.click());
      mockedApi.libraryOpenBook.mockClear();
    }
    const source = sources()[2];
    await act(async () => source.click());
    if (action === 'chuyển câu') {
      mockedApi.studyGetSessionState.mockResolvedValueOnce(makeTutorState(false, 2));
      await act(async () => container!.querySelectorAll<HTMLButtonElement>('.study-qs-btn')[1].click());
    } else if (action === 'đóng khung') {
      await act(async () => close().click());
    } else {
      otherControl().focus();
    }
    await act(async () => finish());
    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
    expect(container!.querySelector('.citation-card-btn[aria-busy]')).toBeNull();
    if (action === 'chuyển tiêu điểm') expect(document.activeElement === otherControl()).toBe(true);
  });
});

describe('Nháp ghi chú lề trong khung đôi (#264)', () => {
  const OTHER: LibraryBook = { ...BOOK_MILLER, id: '22222222-2222-4222-8222-222222222222', title: 'Morgan' };
  const note = () => container!.querySelector<HTMLTextAreaElement>('.split-pane textarea[aria-label="Ghi chú lề"]');
  const clozeText = () => container!.querySelector<HTMLTextAreaElement>('.inline-cloze-drawer textarea');
  const dialog = () => document.querySelector('.ash-confirm[open]');
  const click = (target: Element | null | undefined) => act(async () => {
    expect(target).toBeTruthy();
    (target as HTMLElement).click();
  });
  const answer = (value: 'accept' | 'cancel') => click(document.querySelector(`.ash-confirm [data-confirm="${value}"]`));
  const button = (text: string) => Array.from(container!.querySelectorAll('button'))
    .find((item) => item.textContent?.trim() === text || item.getAttribute('aria-label') === text);
  const type = (field: HTMLTextAreaElement, text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const citation = (index: number) => container!.querySelectorAll<HTMLButtonElement>('.citation-card-btn')[index];
  const cite = async (index: number) => {
    citation(index).focus();
    await click(citation(index));
  };
  const nav = (ordinal: number) => Array.from(
    container!.querySelectorAll('[aria-label="Danh sách câu hỏi"] button'),
  ).find((item) => item.textContent?.trim() === String(ordinal));
  const tab = (name: 'book' | 'term') => container!.querySelector(`.split-${name}-tab`);

  const open = async (
    change: (state: StudySessionStateDto) => void = () => {},
    props: Partial<Parameters<typeof WorkbenchView>[0]> = {},
  ) => {
    const make = (ordinal: number) => {
      const state = makeTutorState(true, ordinal);
      state.activeItem.referenceSource = 'Miller tr. 15; Miller tr. 16; Morgan tr. 1';
      change(state);
      return state;
    };
    mockedApi.libraryListBooks.mockResolvedValue([BOOK_MILLER, OTHER]);
    mockedApi.studyGetSessionState.mockImplementation(async (_id, ordinal) => make(ordinal ?? 1));
    mockedApi.knowledgeResolveCitation.mockImplementation(async (source) => {
      const book = source.startsWith('Morgan') ? OTHER : BOOK_MILLER;
      return { bookId: book.id, bookTitle: book.title, pageIndex: 14, printedPage: '15', confidence: 'exact' };
    });
    await act(async () => root!.render(<WorkbenchView initialSessionId={make(1).session.id} {...props} />));
    await cite(0);
    return make;
  };
  const draft = async () => {
    await click(container!.querySelector('[data-highlight-pin="hl-dantrolene-1"]'));
    await type(note()!, 'Nháp dở');
  };

  const leaving: [string, () => Promise<void>][] = [
    ['đóng khung', () => click(button('Đóng khung bên cạnh'))],
    ['Ctrl+\\', () => act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, bubbles: true }));
    })],
    ['tab Thuật ngữ', () => click(tab('term'))],
    ['bấm thuật ngữ', () => click(container!.querySelector('button.term-link'))],
    ['trích dẫn sách khác', () => cite(2)],
  ];
  it.each(leaving)('%s hỏi trước khi bỏ nháp, Ở lại giữ nguyên', async (_label, leave) => {
    await open();
    await draft();
    const before = container!.innerHTML;
    await leave();
    expect(dialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
    await answer('cancel');
    expect(note()?.value).toBe('Nháp dở');
    expect(container!.innerHTML).toBe(before);
    await leave();
    await answer('accept');
    expect(dialog()).toBeNull();
    expect(note()).toBeNull();
  });

  it.each(leaving)('%s không hỏi khi ghi chú chưa sửa', async (_label, leave) => {
    await open();
    await click(container!.querySelector('[data-highlight-pin="hl-dantrolene-1"]'));
    await leave();
    expect(dialog()).toBeNull();
    expect(note()).toBeNull();
  });

  it.each([
    ['trích dẫn cùng sách', () => cite(1)],
    ['tab sách đang mở', () => click(tab('book'))],
    ['đổi bên', () => click(button('Đổi bên'))],
    ['sang câu khác', () => click(nav(2))],
  ])('%s giữ nháp và không hỏi', async (_label, go) => {
    await open();
    await draft();
    await go();
    expect(dialog()).toBeNull();
    expect(note()?.value).toBe('Nháp dở');
  });

  it('kết thúc phiên Gia sư giữ nháp, chỉ hỏi xác nhận kết thúc', async () => {
    const make = await open();
    const done = make(1);
    done.session.status = 'submitted';
    mockedApi.studyFinishOrAbandonSession.mockResolvedValue(done);
    await draft();
    await click(container!.querySelector('.study-finish-tutor'));
    expect(dialog()?.textContent).toContain('Kết thúc phiên Gia sư?');
    await answer('accept');
    expect(mockedApi.studyFinishOrAbandonSession).toHaveBeenCalledTimes(1);
    expect(note()?.value).toBe('Nháp dở');
  });

  it('sang bước tình huống còn khóa hỏi trước khi bỏ nháp', async () => {
    await open((state) => {
      state.navItems[1].isLocked = true;
      if (state.activeItem.itemOrdinal === 2) state.activeItem.isLocked = true;
    });
    await draft();
    await click(nav(2));
    expect(dialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
    await answer('cancel');
    expect(note()?.value).toBe('Nháp dở');
  });

  describe('rời phiên đã trả lời chỉ hỏi một hộp (#269)', () => {
    const leave = () => click(container!.querySelector('.workbench-subbar button'));
    const setupPanel = () => container!.querySelector('[data-testid="study-setup-panel"]');
    const draftCard = async () => {
      await click(button('Tạo Cloze'));
      await type(clozeText()!, 'Thẻ {{c1::dở}}');
    };
    it.each<[string, boolean, boolean, string]>([
      ['chỉ ghi chú', true, false, 'Bạn sẽ mất ghi chú chưa lưu.'],
      ['chỉ thẻ', false, true, 'Bạn sẽ mất thẻ chưa lưu.'],
      ['cả hai', true, true, 'Bạn sẽ mất ghi chú và thẻ chưa lưu.'],
    ])('%s: Ở lại giữ nháp, Bỏ thì rời ngay', async (_label, hasNote, hasCard, message) => {
      await open();
      if (hasNote) await draft();
      if (hasCard) await draftCard();
      await leave();
      expect(document.querySelectorAll('.ash-confirm')).toHaveLength(1);
      expect(dialog()?.textContent).toContain('Rời phiên Gia sư?');
      expect(dialog()?.textContent).toContain(message);
      await answer('cancel');
      if (hasNote) expect(note()?.value).toBe('Nháp dở');
      if (hasCard) expect(clozeText()?.value).toBe('Thẻ {{c1::dở}}');
      await leave();
      await answer('accept');
      expect(dialog()).toBeNull();
      expect(setupPanel()).toBeTruthy();
      expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    });

    it('đang lưu ghi chú hoặc thẻ thì chưa cho rời', async () => {
      await open();
      await draft();
      let finishNote!: () => void;
      mockedApi.libraryUpdateHighlight.mockReturnValueOnce(new Promise((resolve) => {
        finishNote = () => resolve({} as LibraryHighlight);
      }));
      await click(button('Lưu highlight'));
      await leave();
      expect(dialog()).toBeNull();
      expect(setupPanel()).toBeNull();
      await act(async () => finishNote());

      await draftCard();
      mockedApi.flashcardCreateCard.mockReturnValueOnce(new Promise(() => {}));
      await click(button('Lưu vào FSRS'));
      expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(1);
      await leave();
      expect(dialog()).toBeNull();
      expect(setupPanel()).toBeNull();
    });

    const both = async () => { await draft(); await draftCard(); };
    const kept = () => {
      expect(note()?.value).toBe('Nháp dở');
      expect(clozeText()?.value).toBe('Thẻ {{c1::dở}}');
    };
    const onlyBox = (text: string) => {
      expect(document.querySelectorAll('.ash-confirm')).toHaveLength(1);
      expect(dialog()?.textContent).toContain(text);
    };
    const mixed = 'Nếu bỏ, bạn sẽ mất ghi chú và thẻ chưa lưu.';

    it('Mở trong Thư viện qua App: Ở lại giữ cả hai và không giữ sách, Bỏ thì đi tiếp', async () => {
      const state = makeTutorState(true);
      const snapshot = makeAppSmokeSnapshot();
      snapshot.resumableSessions[0].id = state.session.id;
      mockedApi.dashboardGetSnapshot.mockResolvedValue(snapshot);
      mockedApi.studyGetSessionState.mockResolvedValue(state);
      await act(async () => root!.render(<App />));
      await click(container!.querySelector('button[aria-label^="Tiếp tục:"]'));
      await cite(0);
      await both();
      await click(button('Mở trong Thư viện'));
      onlyBox(mixed);
      await answer('cancel');
      kept();
      mockedApi.libraryCloseBook.mockClear();
      await click(button('Đóng khung bên cạnh'));
      await answer('accept');
      expect(mockedApi.libraryCloseBook).toHaveBeenCalledExactlyOnceWith(BOOK_MILLER.id);
      expect(clozeText()?.value).toBe('Thẻ {{c1::dở}}');

      await cite(0);
      await draft();
      mockedApi.libraryCloseBook.mockClear();
      await click(button('Mở trong Thư viện'));
      onlyBox(mixed);
      await answer('accept');
      expect(dialog()).toBeNull();
      expect(container!.querySelector('[data-library-book-card]')).toBeTruthy();
      expect(mockedApi.libraryCloseBook).not.toHaveBeenCalled();
    });

    const openInApp = async () => {
      const state = makeTutorState(true);
      const snapshot = makeAppSmokeSnapshot();
      snapshot.resumableSessions[0].id = state.session.id;
      mockedApi.dashboardGetSnapshot.mockResolvedValue(snapshot);
      mockedApi.studyGetSessionState.mockResolvedValue(state);
      mockedApi.flashcardListByQuestion.mockResolvedValue([{
        id: 'fc-1', deckId: DEFAULT_DECK.id, deckName: DEFAULT_DECK.name, cardType: 'cloze',
        front: '', back: '', clozeTemplate: 'Dantrolene {{c1::2,5 mg/kg}}', sourceQuestionId: 101,
      } as unknown as FlashcardRecord]);
      await act(async () => root!.render(<App />));
      await click(container!.querySelector('button[aria-label^="Tiếp tục:"]'));
      await click(container!.querySelector('[data-testid="explain-linked-cards-toggle"]'));
      await cite(0);
    };
    const topTab = (name: string) => container!.querySelector(`.top-nav [aria-label^="${name}"]`);
    const openCard = () => Array.from(container!.querySelectorAll('button'))
      .find((item) => item.textContent?.trim().endsWith('Mở thẻ'));
    const workbench = () => container!.querySelector('.desk-pane');
    const arrived = (name: string) => {
      expect(dialog()).toBeNull();
      expect(workbench()).toBeNull();
      expect(topTab(name)?.getAttribute('aria-current')).toBe('page');
    };
    const routes: [string, () => Promise<void>, string][] = [
      ['thanh trên', () => click(topTab('Thư viện')), 'Thư viện'],
      ['Mở thẻ', () => click(openCard()), 'Thẻ ghi nhớ'],
    ];

    it.each(routes)('App chuyển mục bằng %s: một hộp cho cả hai nháp', async (_label, go, section) => {
      await openInApp();
      await both();
      await go();
      onlyBox(mixed);
      await answer('cancel');
      expect(dialog()).toBeNull();
      kept();
      await go();
      onlyBox(mixed);
      await answer('accept');
      arrived(section);
    });

    it.each(routes)('App chuyển mục bằng %s: chỉ một nháp vẫn hỏi một hộp', async (_label, go, section) => {
      await openInApp();
      await draft();
      await go();
      onlyBox('Bỏ thay đổi chưa lưu?');
      await answer('cancel');
      expect(note()?.value).toBe('Nháp dở');
      await click(button('Đóng khung bên cạnh'));
      await answer('accept');
      await draftCard();
      await go();
      onlyBox('Bỏ thẻ chưa lưu?');
      await answer('accept');
      arrived(section);
    });

    it.each(['ghi chú', 'thẻ'])('App chuyển mục khi đang lưu %s thì không rời, không hỏi', async (saving) => {
      await openInApp();
      await both();
      if (saving === 'thẻ') {
        mockedApi.flashcardCreateCard.mockReturnValueOnce(new Promise(() => {}));
        await click(button('Lưu vào FSRS'));
      } else {
        mockedApi.libraryUpdateHighlight.mockReturnValueOnce(new Promise(() => {}));
        await click(button('Lưu highlight'));
      }
      for (const [, go] of routes) {
        await go();
        expect(dialog()).toBeNull();
        expect(workbench()).toBeTruthy();
      }
      kept();
    });

    it('Về kết quả từ xem lại bài thi', async () => {
      await open((state) => Object.assign(state.session, { mode: 'exam', status: 'submitted' }), { initialSessionOrdinal: 1 });
      await both();
      await click(button('Kết quả'));
      onlyBox(mixed);
      await answer('cancel');
      kept();
      await click(button('Kết quả'));
      await answer('accept');
      expect(dialog()).toBeNull();
      expect(container!.querySelector('.exam-results')).toBeTruthy();
      expect(clozeText()).toBeNull();
    });

    it('Duyệt nhanh về Thiết lập', async () => {
      const item = makeTutorItem(true);
      const detail = { ...item, revisionId: 1, referenceSource: 'Miller tr. 15' } as unknown as QBankPreviewDetail;
      mockedApi.libraryListBooks.mockResolvedValue([BOOK_MILLER]);
      mockedApi.qbankGetPreviewQuestion.mockResolvedValue(detail);
      mockedApi.knowledgeResolveCitation.mockResolvedValue({ bookId: BOOK_MILLER.id, bookTitle: BOOK_MILLER.title, pageIndex: 14, printedPage: '15', confidence: 'exact' });
      await act(async () => root!.render(<WorkbenchView selectedQuestionId={detail.questionId} initialPreviewChecked />));
      await cite(0);
      await both();
      await leave();
      onlyBox(mixed);
      await answer('cancel');
      kept();
      await leave();
      await answer('accept');
      expect(dialog()).toBeNull();
      expect(setupPanel()).toBeTruthy();
    });

    describe('Kết thúc phiên Gia sư', () => {
      const topFinish = () => container!.querySelector('.study-finish-tutor');
      const dockFinish = () => Array.from(container!.querySelectorAll('.workbench-action-bar button'))
        .find((item) => item.textContent?.trim() === 'Kết thúc');
      const finishBox = () => {
        onlyBox('Kết thúc phiên Gia sư?');
        expect(dialog()?.textContent).not.toMatch(/ghi chú|thẻ|chưa lưu/);
      };

      it.each<[string, number, boolean, () => Element | null | undefined]>([
        ['thanh trên, chỉ thẻ', 1, false, topFinish],
        ['thanh trên, cả hai', 1, true, topFinish],
        ['thanh dưới ở câu cuối, cả hai', 2, true, dockFinish],
      ])('%s: một hộp, quay lại, lỗi hay kết thúc xong đều còn nháp', async (_label, ordinal, hasNote, finish) => {
        const make = await open();
        if (ordinal === 2) {
          await click(nav(2));
          await cite(0);
        }
        if (hasNote) await draft();
        await draftCard();
        const stillThere = () => {
          expect(dialog()).toBeNull();
          expect(clozeText()?.value).toBe('Thẻ {{c1::dở}}');
          if (hasNote) expect(note()?.value).toBe('Nháp dở');
        };
        await click(finish());
        finishBox();
        await answer('cancel');
        stillThere();
        expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();

        mockedApi.studyFinishOrAbandonSession.mockRejectedValueOnce(new Error('Chưa kết thúc được'));
        await click(finish());
        finishBox();
        await answer('accept');
        expect(container!.textContent).toContain('Chưa kết thúc được');
        stillThere();

        // Rust trả lại đúng câu đang mở sau khi kết thúc.
        const done = make(ordinal);
        done.session.status = 'submitted';
        mockedApi.studyFinishOrAbandonSession.mockResolvedValueOnce(done);
        await click(finish());
        finishBox();
        await answer('accept');
        expect(finish()).toBeFalsy();
        stillThere();

        // Rời hẳn phiên đã kết thúc mới hỏi, và chỉ hỏi một lần.
        await leave();
        onlyBox(hasNote ? mixed : 'Nếu bỏ, bạn sẽ mất thẻ chưa lưu.');
        await answer('accept');
        expect(dialog()).toBeNull();
        expect(setupPanel()).toBeTruthy();
      });

      it.each(['ghi chú', 'thẻ'])('đang lưu %s thì chưa kết thúc', async (saving) => {
        await open();
        await both();
        if (saving === 'thẻ') {
          mockedApi.flashcardCreateCard.mockReturnValueOnce(new Promise(() => {}));
          await click(button('Lưu vào FSRS'));
        } else {
          mockedApi.libraryUpdateHighlight.mockReturnValueOnce(new Promise(() => {}));
          await click(button('Lưu highlight'));
        }
        await click(topFinish());
        expect(dialog()).toBeNull();
        expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
        kept();
      });
    });

    it('Bỏ phiên nháp gộp vào hộp của phiên, lỗi khi bỏ thì nháp vẫn còn', async () => {
      const state = makeTutorState(true);
      state.session.id = 'practice:one';
      let failing = true;
      mockedApi.practiceApply.mockImplementation(async (_id, action) => {
        if (action.type !== 'abandon') return { kind: 'practice', state };
        if (failing) throw new Error('Chưa bỏ được phiên');
        return null;
      });
      await open((next) => { next.session.id = 'practice:one'; });
      await both();
      await click(button('Bỏ phiên nháp'));
      onlyBox('Bỏ phiên nháp?');
      expect(dialog()?.textContent).toContain('cùng ghi chú và thẻ chưa lưu');
      await answer('cancel');
      kept();
      await click(button('Bỏ phiên nháp'));
      await answer('accept');
      expect(container!.textContent).toContain('Chưa kết thúc được phiên. Hãy thử lại.');
      kept();
      failing = false;
      await click(button('Bỏ phiên nháp'));
      await answer('accept');
      expect(dialog()).toBeNull();
      expect(setupPanel()).toBeTruthy();
    });

    it('đang chuyển câu thì chưa bỏ nháp, kể cả khi hộp hỏi đã mở', async () => {
      const jump = vi.fn();
      await open(() => {}, { onJumpToLibrary: jump });
      await draft();
      mockedApi.studyGetSessionState.mockReturnValue(new Promise(() => {}));
      await click(button('Mở trong Thư viện'));
      onlyBox('Nếu bỏ, bạn sẽ mất ghi chú chưa lưu.');
      await click(nav(2));
      await answer('accept');
      expect(note()?.value).toBe('Nháp dở');
      await click(button('Mở trong Thư viện'));
      expect(dialog()).toBeNull();
      expect(note()?.value).toBe('Nháp dở');
      expect(jump).not.toHaveBeenCalled();
    });

    it('đóng riêng khung tạo thẻ vẫn hỏi như cũ', async () => {
      await open();
      await draftCard();
      await act(async () => { window.dispatchEvent(new Event('resource-back', { cancelable: true })); });
      expect(dialog()?.textContent).toContain('Bỏ thẻ chưa lưu?');
      await answer('cancel');
      expect(clozeText()?.value).toBe('Thẻ {{c1::dở}}');
    });
  });

  it('mở trong Thư viện rồi Ở lại không giữ sách, sách vẫn đóng khi rời tab (#129)', async () => {
    const jump = vi.fn();
    await open(() => {}, { onJumpToLibrary: jump });
    await draft();
    await click(button('Mở trong Thư viện'));
    expect(dialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
    await answer('cancel');
    expect(jump).not.toHaveBeenCalled();
    expect(note()?.value).toBe('Nháp dở');
    mockedApi.libraryCloseBook.mockClear();
    await click(tab('term'));
    await answer('accept');
    expect(mockedApi.libraryCloseBook).toHaveBeenCalledExactlyOnceWith(BOOK_MILLER.id);
  });

  it('mở trong Thư viện qua App chỉ hỏi một hộp và không đóng sách sắp đọc', async () => {
    const state = makeTutorState(true);
    const snapshot = makeAppSmokeSnapshot();
    snapshot.resumableSessions[0].id = state.session.id;
    mockedApi.dashboardGetSnapshot.mockResolvedValue(snapshot);
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<App />));
    await click(container!.querySelector('button[aria-label^="Tiếp tục:"]'));
    await cite(0);
    await draft();
    mockedApi.libraryCloseBook.mockClear();
    await click(button('Mở trong Thư viện'));
    await answer('accept');
    expect(dialog()).toBeNull();
    expect(container!.querySelector('[data-library-book-card]')).toBeTruthy();
    expect(mockedApi.libraryCloseBook).not.toHaveBeenCalled();
  });

  it('từ xem lại bài thi về kết quả hỏi trước khi bỏ nháp', async () => {
    const make = (ordinal: number) => {
      const state = makeTutorState(true, ordinal);
      Object.assign(state.session, { id: 'sess-exam-264', mode: 'exam', status: 'submitted' });
      return state;
    };
    mockedApi.studyGetSessionState.mockImplementation(async (_id, ordinal) => make(ordinal ?? 1));
    await act(async () => root!.render(<WorkbenchView initialSessionId="sess-exam-264" initialSessionOrdinal={1} />));
    await cite(0);
    await draft();
    await click(button('Kết quả'));
    expect(dialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
    await answer('cancel');
    expect(note()?.value).toBe('Nháp dở');
  });

  describe('khung điện thoại', () => {
    const sheetNote = () => container!.querySelector<HTMLTextAreaElement>('.evidence-sheet textarea[aria-label="Ghi chú lề"]');
    const android = () => {
      const spy = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15)');
      return () => spy.mockRestore();
    };
    let restoreAgent = () => {};
    beforeEach(() => { restoreAgent = android(); });
    afterEach(() => restoreAgent());
    const draftInSheet = async () => {
      await click(container!.querySelector('[data-highlight-pin="hl-dantrolene-1"]'));
      await type(sheetNote()!, 'Nháp dở');
    };
    const pointer = (type: string, clientY: number) => container!.querySelector('.evidence-sheet-head')!
      .dispatchEvent(new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1, clientY }));
    const resize = (width: number) => act(async () => {
      setViewportWidth(width);
      window.dispatchEvent(new Event('resize'));
    });
    const jump = vi.fn();
    const sheetOpen = () => container!.querySelector('.evidence-sheet.is-open');
    const card = () => container!.querySelector<HTMLTextAreaElement>('.inline-cloze-drawer textarea');
    const openBoth = async () => {
      setViewportWidth(390);
      jump.mockClear();
      await open(() => {}, { onJumpToLibrary: jump });
      await click(button('Đóng khung bằng chứng PDF'));
      await click(button('Tạo thẻ') ?? button('Tạo thẻ ghi nhớ'));
      await type(card()!, 'Thẻ {{c1::dở}}');
      await cite(0);
      expect(card()?.value).toBe('Thẻ {{c1::dở}}');
    };

    it('có cả ghi chú và thẻ: × chỉ hỏi ghi chú, thẻ nháp còn dưới câu hỏi (#269)', async () => {
      await openBoth();
      await draftInSheet();
      await click(button('Đóng khung bằng chứng PDF'));
      expect(document.querySelectorAll('.ash-confirm')).toHaveLength(1);
      await answer('cancel');
      expect(sheetNote()?.value).toBe('Nháp dở');
      expect(card()?.value).toBe('Thẻ {{c1::dở}}');
      await click(button('Đóng khung bằng chứng PDF'));
      await answer('accept');
      expect(dialog()).toBeNull();
      expect(sheetOpen()).toBeNull();
      expect(card()?.closest('.evidence-sheet')).toBeNull();
      expect(card()?.value).toBe('Thẻ {{c1::dở}}');
    });

    it('chỉ có thẻ: × không hỏi; đang lưu thẻ thì × chưa đóng (#269)', async () => {
      await openBoth();
      await click(button('Đóng khung bằng chứng PDF'));
      expect(dialog()).toBeNull();
      expect(sheetOpen()).toBeNull();
      expect(card()?.value).toBe('Thẻ {{c1::dở}}');
      await cite(0);
      mockedApi.flashcardCreateCard.mockReturnValueOnce(new Promise(() => {}));
      await click(button('Lưu vào FSRS'));
      await click(button('Đóng khung bằng chứng PDF'));
      expect(sheetOpen()).toBeTruthy();
    });

    describe('sách lỗi hoặc đang nạp vẫn giữ thẻ nháp (#269)', () => {
      const openMissing = async (book: () => Promise<LibraryBook>) => {
        await openBoth();
        await click(button('Đóng khung bằng chứng PDF'));
        mockedApi.knowledgeResolveCitation.mockResolvedValue({
          bookId: 'bk-thieu', bookTitle: 'Sách thiếu', pageIndex: 1, printedPage: '2', confidence: 'exact',
        });
        mockedApi.libraryGetBook.mockImplementation(book);
        await cite(2);
        expect(sheetOpen()).toBeTruthy();
      };
      const failed = () => Promise.reject(new Error('Không đọc được PDF'));
      const loading = () => new Promise<LibraryBook>(() => {});
      const keptCard = (inSheet: boolean) => {
        expect(card()?.value).toBe('Thẻ {{c1::dở}}');
        expect(Boolean(card()?.closest('.evidence-sheet'))).toBe(inSheet);
      };
      const back = () => act(async () => { window.dispatchEvent(new Event('resource-back', { cancelable: true })); });

      it.each([['lỗi', failed], ['đang nạp', loading]] as const)('sách %s: đóng, mở lại, xoay', async (_label, book) => {
        await openMissing(book);
        keptCard(true);
        await click(button('Đóng khung bằng chứng PDF'));
        expect(dialog()).toBeNull();
        expect(sheetOpen()).toBeNull();
        keptCard(false);
        await cite(2);
        keptCard(true);
        await resize(1280);
        keptCard(false);
        await resize(390);
        keptCard(true);
        await click(button('Đóng khung bằng chứng PDF'));
        keptCard(false);
        expect(dialog()).toBeNull();
      });

      it.each([['lỗi', failed], ['đang nạp', loading]] as const)('sách %s: Back và Thư viện hỏi trước khi bỏ thẻ', async (_label, book) => {
        await openMissing(book);
        await back();
        expect(dialog()?.textContent).toContain('Bỏ thẻ chưa lưu?');
        await answer('cancel');
        keptCard(true);
        await click(button('Mở sách trong Thư viện'));
        expect(document.querySelectorAll('.ash-confirm')).toHaveLength(1);
        expect(dialog()?.textContent).toContain('bạn sẽ mất thẻ chưa lưu');
        await answer('cancel');
        keptCard(true);
        expect(jump).not.toHaveBeenCalled();
      });

      it('nạp xong không dựng lại khung thẻ', async () => {
        let finish!: (book: LibraryBook) => void;
        await openMissing(() => new Promise((resolve) => { finish = resolve; }));
        const before = card();
        await act(async () => finish({ ...BOOK_MILLER, id: 'bk-thieu' }));
        expect(container!.querySelector('.evidence-sheet .pdf-reader')).toBeTruthy();
        expect(card()).toBe(before);
        keptCard(true);
      });
    });

    it('có cả ghi chú và thẻ: Thư viện hỏi một hộp (#269)', async () => {
      await openBoth();
      await draftInSheet();
      await click(button('Mở sách trong Thư viện'));
      expect(document.querySelectorAll('.ash-confirm')).toHaveLength(1);
      expect(dialog()?.textContent).toContain('ghi chú và thẻ chưa lưu');
      await answer('cancel');
      expect(sheetNote()?.value).toBe('Nháp dở');
      expect(card()?.value).toBe('Thẻ {{c1::dở}}');
      expect(jump).not.toHaveBeenCalled();
      mockedApi.libraryCloseBook.mockClear();
      await click(button('Mở sách trong Thư viện'));
      await answer('accept');
      expect(dialog()).toBeNull();
      expect(jump).toHaveBeenCalledTimes(1);
      expect(mockedApi.libraryCloseBook).not.toHaveBeenCalled();
    });

    it.each<[string, () => Promise<void>]>([
      ['nút đóng', () => click(button('Đóng khung bằng chứng PDF'))],
      ['Back', () => act(async () => { window.dispatchEvent(new Event('resource-back', { cancelable: true })); })],
      ['vuốt xuống', () => act(async () => {
        pointer('pointerdown', 10);
        pointer('pointermove', 200);
        pointer('pointerup', 200);
      })],
      ['chạm nền', () => act(async () => {
        const sheet = container!.querySelector<HTMLElement>('.evidence-sheet')!;
        vi.spyOn(sheet, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 390, 700));
        sheet.dispatchEvent(new MouseEvent('click', { bubbles: true, clientY: 20 }));
      })],
      ['mở trong Thư viện', () => click(button('Mở sách trong Thư viện'))],
    ])('%s hỏi trước khi bỏ nháp', async (label, leave) => {
      setViewportWidth(390);
      jump.mockClear();
      await open(() => {}, { onJumpToLibrary: jump });
      await draftInSheet();
      await leave();
      expect(dialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
      expect(jump).not.toHaveBeenCalled();
      await answer('cancel');
      expect(sheetNote()?.value).toBe('Nháp dở');
      await leave();
      await answer('accept');
      expect(dialog()).toBeNull();
      expect(sheetNote()).toBeNull();
      expect(jump).toHaveBeenCalledTimes(label === 'mở trong Thư viện' ? 1 : 0);
      // Nháp đã bỏ thì không hiện lại khi mở sách lần nữa.
      if (label !== 'Back') await cite(0);
      expect(sheetNote()).toBeNull();
    });

    it('xoay qua lại giữ nháp, không hỏi, bỏ rồi thì không hiện lại', async () => {
      await open();
      await draft();
      for (const width of [390, 1280, 390]) {
        await resize(width);
        expect(dialog()).toBeNull();
        expect((width === 390 ? sheetNote() : note())?.value).toBe('Nháp dở');
      }
      // Nháp dựng lại vẫn được coi là chưa lưu.
      await click(button('Đóng khung bằng chứng PDF'));
      expect(dialog()?.textContent).toContain('Bỏ thay đổi chưa lưu?');
      await answer('accept');
      await resize(1280);
      await cite(0);
      expect(note()).toBeNull();
    });

    it('xoay khi đang lưu không dựng lại nháp nên không lưu trùng', async () => {
      await open();
      await draft();
      let finish!: () => void;
      mockedApi.libraryUpdateHighlight.mockReturnValueOnce(new Promise((resolve) => {
        finish = () => resolve({} as LibraryHighlight);
      }));
      await click(button('Lưu highlight'));
      await resize(390);
      expect(sheetNote()).toBeNull();
      await act(async () => finish());
      expect(mockedApi.libraryUpdateHighlight).toHaveBeenCalledTimes(1);
    });
  });

  it.each(leaving)('%s không mất nháp thẻ Cloze và không hỏi', async (_label, leave) => {
    await open();
    await click(container!.querySelector('[data-highlight-pin="hl-dantrolene-1"]'));
    await click(button('Tạo thẻ Cloze'));
    await type(clozeText()!, 'Thẻ dở');
    await leave();
    expect(dialog()).toBeNull();
    expect(clozeText()?.value).toBe('Thẻ dở');
  });
});

describe('Tới lựa chọn trong Gia sư trên điện thoại', () => {
  const shortcut = () => container!.querySelector<HTMLButtonElement>('.workbench-action-bar .jump-to-choice');
  const resize = () => act(async () => { window.dispatchEvent(new Event('resize')); });

  async function open(width = 390, mode: 'tutor' | 'exam' = 'tutor', submitted = false) {
    setViewportWidth(width);
    const state = makeTutorState(submitted);
    state.session.mode = mode;
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    const pane = container!.querySelector<HTMLElement>('.desk-pane')!;
    const [a, b] = container!.querySelectorAll<HTMLButtonElement>('.option-btn');
    pane.getBoundingClientRect = () => new DOMRect(0, 80, width, 600);
    a.getBoundingClientRect = () => new DOMRect(0, 900 - pane.scrollTop, 300, 48);
    b.getBoundingClientRect = () => new DOMRect(0, 956 - pane.scrollTop, 300, 48);
    await resize();
    return { pane, a, b };
  }

  it.each(['tutor', 'exam'] as const)('giữ đúng lệnh %s khi thu hẹp WebView2 rồi mở rộng', async (mode) => {
    const old = Object.getOwnPropertyDescriptor(navigator, 'platform');
    Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Win32' });
    try {
      const { a } = await open(390, mode);
      const tools = () => container!.querySelector<HTMLButtonElement>('.study-tools-trigger');
      if (mode === 'tutor') {
        expect(tools()).not.toBeNull();
        expect(container!.querySelector('.study-tools')?.textContent).toContain('Kết thúc');
        await act(async () => shortcut()!.click());
        expect(document.activeElement).toBe(a);
        expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
        tools()!.focus();
        await act(async () => tools()!.click());
        const dialog = container!.querySelector<HTMLDialogElement>('.study-tools')!;
        expect(dialog.open).toBe(true);
        for (const label of ['Tạo Cloze', 'Tạm dừng']) {
          const span = [...dialog.querySelectorAll('span')].find(s => s.textContent === label);
          expect(span).toBeDefined();
          expect(span!.classList.contains('sr-only')).toBe(false);
        }
        await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Đóng thao tác học"]')!.click());
      } else {
        expect(shortcut()).toBeNull();
        expect(container!.querySelector('.workbench-subbar')?.textContent).toContain('Nộp bài thi');
        expect(container!.querySelector('.study-tools')?.textContent).not.toContain('Tạo Cloze');
        expect(container!.querySelector('.study-tools')?.textContent).not.toContain('Tạm dừng');
      }
      setViewportWidth(1280);
      await resize();
      expect(shortcut()).toBeNull();
      if (mode === 'tutor') {
        expect(tools()).not.toBeNull();
        a.focus();
        setViewportWidth(390);
        await resize();
        expect(document.activeElement).toBe(a);
      }
    } finally {
      if (old) Object.defineProperty(navigator, 'platform', old);
      else Reflect.deleteProperty(navigator, 'platform');
    }
  });

  it('chỉ cuộn và đặt tiêu điểm vào A hoặc phương án đã chọn, không tự chọn hay nộp', async () => {
    const { a, b, pane } = await open();
    const jump = shortcut()!;
    expect(jump).not.toBeNull();
    expect(jump.textContent).toContain('Tới lựa chọn');
    await act(async () => jump.click());
    expect(document.activeElement === a).toBe(true);
    expect(a.getBoundingClientRect().top).toBeGreaterThanOrEqual(80);
    expect(a.getBoundingClientRect().bottom).toBeLessThanOrEqual(680);
    expect(a.getAttribute('aria-checked')).toBe('false');
    expect(mockedApi.studyUpdateItemDraft).not.toHaveBeenCalled();

    await act(async () => b.click());
    pane.scrollTop = 0;
    expect(jump.textContent).toContain('Đã chọn B');
    jump.focus();
    expect(await keyAtFocus('Enter')).toBe(false);
    await act(async () => jump.click());
    expect(document.activeElement === b).toBe(true);
    expect(b.getBoundingClientRect().bottom).toBeLessThanOrEqual(680);
    expect(b.getAttribute('aria-checked')).toBe('true');
    expect(mockedApi.studyUpdateItemDraft).toHaveBeenCalledTimes(1);
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('.study-core, .study-verdict, .option-rationale')).toBeNull();
  });

  it('theo kích thước khung ban đầu, không mất khi cuộn và ẩn khi đề vừa khung', async () => {
    const { pane } = await open();
    pane.scrollTop = 700;
    await resize();
    expect(shortcut()).not.toBeNull();
    pane.getBoundingClientRect = () => new DOMRect(0, 80, 390, 950);
    await resize();
    expect(shortcut()).toBeNull();
  });

  it.each([
    [390, 'exam', false], [390, 'tutor', true], [780, 'tutor', false], [1440, 'tutor', false],
  ] as const)('ẩn ở khổ %i, chế độ %s, đã nộp: %s', async (width, mode, submitted) => {
    await open(width, mode, submitted);
    expect(shortcut()).toBeNull();
  });
});

describe('Enter và tiêu điểm trên các lựa chọn', () => {
  it.each([true, false])('RM-12 · 8 ca keyboard.json, phím tắt một phím bật = %s', async enabled => {
    const state = makeTutorState(false);
    const snapshot = makeAppSmokeSnapshot();
    snapshot.resumableSessions[0].id = state.session.id;
    mockedApi.dashboardGetSnapshot.mockResolvedValue(snapshot);
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    localStorage.removeItem('ash-single-key-shortcuts');
    await act(async () => root!.render(<App />));
    const click = (selector: string) => act(async () => {
      document.querySelector<HTMLButtonElement>(selector)!.click();
    });
    await click('.top-nav [aria-label="Cài đặt"]');
    const group = '[aria-labelledby="single-key-label"]';
    const selected = () => document.querySelector(group + ' [aria-checked="true"]')?.textContent;
    expect(selected()).toBe('Bật');
    await click(group + ' button:last-child');
    expect(selected()).toBe('Tắt');
    if (enabled) await click(group + ' button:first-child');
    expect(selected()).toBe(enabled ? 'Bật' : 'Tắt');
    expect(localStorage.getItem('ash-single-key-shortcuts')).toBe(String(enabled));
    localStorage.removeItem('ash-single-key-shortcuts');
    await click('.top-nav [aria-label="Hôm nay"]');
    await click('button[aria-label^="Tiếp tục:"]');
    const option = container!.querySelector<HTMLButtonElement>('.option-btn')!;
    expect(option.hasAttribute('aria-keyshortcuts')).toBe(enabled);
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    for (const [key, init] of [
      ['1', { isComposing: true }], ['2', { keyCode: 229 }],
      ['h', { isComposing: true }], ['c', { keyCode: 229 }],
      ['k', { ctrlKey: true, isComposing: true }], ['1', { altKey: true, keyCode: 229 }],
    ] as const) {
      expect(await keyAtFocus(key, init)).toBe(false);
    }
    expect(container!.querySelector('.top-nav [aria-current="page"]')?.getAttribute('aria-label')).toMatch(
      /^Bàn học(?: \d+ đến hạn)?$/,
    );
    expect(document.querySelector('[data-palette][open]')).toBeNull();
    expect(mockedApi.studyUpdateItemDraft).not.toHaveBeenCalled();
    expect(container!.querySelector('mark.clue-mark, .inline-cloze-drawer')).toBeNull();
    if (!enabled) {
      for (const key of ['H', 'C', '2', '3', '4']) expect(await keyAtFocus(key)).toBe(false);
      expect(container!.querySelector('mark.clue-mark, .inline-cloze-drawer')).toBeNull();
    }
    // Ca đối chứng không gõ IME chỉ chọn đáp án khi bật.
    expect(await keyAtFocus('1')).toBe(enabled);
    expect(option.getAttribute('aria-checked')).toBe(String(enabled));
    (document.activeElement as HTMLElement).blur();
    document.body.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    expect(await keyAtFocus('3')).toBe(false);
    document.body.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    expect(mockedApi.studyUpdateItemDraft).toHaveBeenCalledTimes(enabled ? 1 : 0);
    expect(await keyAtFocus('k', { ctrlKey: true })).toBe(true);
    expect(document.querySelector('[data-palette][open]')).toBeTruthy();
  });

  it.each(['sidebar cùng mục', 'body'])('Gia sư từ %s, phím 1 rồi Enter nộp đúng một lần', async (start) => {
    const state = makeTutorState(false);
    const snapshot = makeAppSmokeSnapshot();
    snapshot.resumableSessions[0].id = state.session.id;
    mockedApi.dashboardGetSnapshot.mockResolvedValue(snapshot);
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    mockedApi.studySubmitTutorItem.mockResolvedValue(makeTutorState(true));
    await act(async () => root!.render(<App />));
    await act(async () => container!.querySelector<HTMLButtonElement>('button[aria-label^="Tiếp tục:"]')!.click());
    const nav = container!.querySelector<HTMLButtonElement>('.top-nav [aria-label^="Bàn học"]')!;
    const a = container!.querySelector<HTMLButtonElement>('.option-btn')!;
    expect(a.getAttribute('aria-keyshortcuts')).toBe('1');
    expect(a.title).toContain('(1)');
    expect(container!.querySelector('.workbench-action-bar [aria-keyshortcuts="Enter"]')?.getAttribute('title'))
      .toBe('Kiểm tra (Enter)');
    if (start === 'sidebar cùng mục') {
      nav.focus();
      await act(async () => nav.click());
      expect(document.activeElement).toBe(container!.querySelector('main'));
      nav.focus();
    } else {
      (document.activeElement as HTMLElement).blur();
      expect(document.activeElement).toBe(document.body);
    }
    expect(await keyAtFocus('Enter')).toBe(false);
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    const focus = vi.spyOn(a, 'focus');
    expect(await keyAtFocus('1')).toBe(true);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(document.activeElement).toBe(a);
    expect(a.getAttribute('aria-checked')).toBe('true');
    expect(await keyAtFocus('Enter')).toBe(true);
    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledExactlyOnceWith(
      state.session.id, 1, 1, expect.any(Number),
    );
    expect(nav.getAttribute('aria-current')).toBe('page');
    expect(a.hasAttribute('aria-keyshortcuts')).toBe(false);
  });

  async function open(mode: 'tutor' | 'exam' = 'tutor') {
    const state = makeTutorState(false);
    state.session.mode = mode;
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    mockedApi.studySubmitTutorItem.mockResolvedValue(makeTutorState(true));
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    const options = container!.querySelectorAll<HTMLButtonElement>('.option-btn');
    options[0].focus();
    await act(async () => options[0].click());
    return options;
  }

  it('Tab từ A sang B: Enter đầu chọn B, Enter tiếp theo mới nộp B', async () => {
    const [, b] = await open();
    b.focus();
    expect(await keyAtFocus('Enter')).toBe(false);
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    await act(async () => b.click());
    expect(b.getAttribute('aria-checked')).toBe('true');
    expect(await keyAtFocus('Enter')).toBe(true);
    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledExactlyOnceWith(
      'sess-tutor-1', 1, 2, expect.any(Number),
    );
  });

  it.each(['tutor', 'exam'] as const)('%s: đổi lựa chọn bằng phím số không để tiêu điểm ở A', async (mode) => {
    const [, b] = await open(mode);
    expect(await keyAtFocus('2')).toBe(true);
    expect(document.activeElement).toBe(b);
    expect(b.getAttribute('aria-checked')).toBe('true');
    expect(await keyAtFocus('Enter')).toBe(mode === 'tutor');
    if (mode === 'tutor') {
      expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledExactlyOnceWith(
        'sess-tutor-1', 1, 2, expect.any(Number),
      );
    } else {
      expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
      expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    }
  });

  it.each([
    { top: 120, height: 50, delta: 0 },
    { top: 80, height: 50, delta: -26 },
    { top: 550, height: 50, delta: 106 },
    { top: 350, height: 650, delta: 244 },
  ])('phím số cuộn tối thiểu trong khung khi đáp án ở $top, cao $height', async ({ top, height, delta }) => {
    const [, b] = await open();
    const pane = b.closest<HTMLElement>('.desk-pane')!;
    pane.scrollTop = 100;
    pane.getBoundingClientRect = () => new DOMRect(0, 100, 360, 400);
    b.getBoundingClientRect = () => new DOMRect(0, top, 320, height);
    await keyAtFocus('2');
    expect(document.activeElement).toBe(b);
    expect(pane.scrollTop).toBe(100 + delta);
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
  });

  it.each([
    { before: 400, after: 640, height: 50, delta: 240 },
    { before: 200, after: 220, height: 50, delta: 0 },
    { before: 800, after: 940, height: 50, delta: 0 },
    { before: -100, after: -150, height: 800, delta: -50 },
  ])('mở lời giải giữ mốc đang đọc ($before → $after, cao $height)', async ({ before, after, height, delta }) => {
    const [a] = await open();
    const pane = a.closest<HTMLElement>('.desk-pane')!;
    pane.scrollTop = 100;
    pane.getBoundingClientRect = () => new DOMRect(0, 100, 360, 400);
    a.getBoundingClientRect = () => new DOMRect(0, a.disabled ? after : before, 320, height);
    container!.tabIndex = -1;
    container!.focus();
    await act(async () => container!.querySelector<HTMLButtonElement>('.workbench-action-bar .ash-btn[data-variant="primary"]')!.click());
    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledExactlyOnceWith(
      'sess-tutor-1', 1, 1, expect.any(Number),
    );
    expect(document.activeElement).toBe(container!.querySelector('[data-testid="study-verdict"]'));
    expect(pane.scrollTop).toBe(100 + delta);
    pane.scrollTop = 30;
    await act(async () => root!.render(<WorkbenchView initialSessionId="sess-tutor-1" />));
    expect(pane.scrollTop).toBe(30);
  });

  it('mở lời giải không kéo về đáp án nếu đã cuộn đi trong lúc chờ nộp', async () => {
    const [a] = await open();
    const pane = a.closest<HTMLElement>('.desk-pane')!;
    pane.getBoundingClientRect = () => new DOMRect(0, 100, 360, 400);
    a.getBoundingClientRect = () => new DOMRect(0, 350 - pane.scrollTop, 320, 50);
    let finish!: (value: StudySessionStateDto) => void;
    mockedApi.studySubmitTutorItem.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    await keyAtFocus('Enter');
    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledTimes(1);
    pane.scrollTop = 500;
    await act(async () => finish(makeTutorState(true)));
    expect(a.disabled).toBe(true);
    expect(pane.scrollTop).toBe(500);
  });

  it('giữ Enter gốc trên nút gắn cờ, chỉ chuyển tiêu điểm khi chọn bằng phím số', async () => {
    const [, b] = await open();
    const flag = container!.querySelector<HTMLButtonElement>('button.study-flag-btn')!;
    flag.focus();
    expect(await keyAtFocus('Enter')).toBe(false);
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    await keyAtFocus('2');
    expect(b.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(b);
    expect(await keyAtFocus('Enter')).toBe(true);
  });

  it('Enter từ thanh điều hướng chỉ nộp khi đã chọn và bỏ qua bộ gõ, ô nhập', async () => {
    const [a, b] = await open();
    const nav = document.createElement('nav');
    nav.className = 'top-nav';
    const button = document.createElement('button');
    button.setAttribute('aria-current', 'page');
    const other = document.createElement('button');
    const input = document.createElement('input');
    nav.append(button, other, input);
    container!.prepend(nav);
    // Mục điều hướng KHÁC mục hiện tại: Enter giữ hành vi gốc (điều hướng), không nộp đáp án.
    other.focus();
    expect(await keyAtFocus('Enter')).toBe(false);
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    for (const init of [{ isComposing: true }, { keyCode: 229 }, {}]) {
      const target = 'keyCode' in init || 'isComposing' in init ? button : input;
      target.focus();
      expect(await keyAtFocus('2', init)).toBe(false);
      expect(await keyAtFocus('Enter', init)).toBe(false);
      expect(document.activeElement).toBe(target);
      expect(a.getAttribute('aria-checked')).toBe('true');
      expect(b.getAttribute('aria-checked')).toBe('false');
      expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    }
    button.focus();
    expect(await keyAtFocus('Enter')).toBe(true);
    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledTimes(1);
  });

  it('giữ Enter trên lựa chọn không kích hoạt lại nút khi phím lặp', async () => {
    await open();
    expect(await keyAtFocus('Enter', { repeat: true })).toBe(true);
    expect(await keyAtFocus('Enter', { repeat: true, isComposing: true })).toBe(false);
    expect(await keyAtFocus('Enter', { repeat: true, ctrlKey: true })).toBe(false);
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    expect(mockedApi.studyUpdateItemDraft).toHaveBeenCalledTimes(1);
  });

  it('bộ gõ, phím bổ trợ và phím giữ không đổi tiêu điểm hay nộp bài', async () => {
    const [a] = await open();
    for (const init of [{ isComposing: true }, { keyCode: 229 }, { ctrlKey: true }, { repeat: true }]) {
      await keyAtFocus('2', init);
      await keyAtFocus('Enter', init);
    }
    expect(document.activeElement).toBe(a);
    expect(a.getAttribute('aria-checked')).toBe('true');
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
  });
});

describe('Lời báo khi mở phiên và tự chấm (#288)', () => {
  const heading = () => container!.querySelector<HTMLElement>('h1.study-stem');
  const spoken = () => container!.querySelector<HTMLElement>('[data-testid="fsrs-saved-spoken"]');
  const press = (key: string, init: KeyboardEventInit = {}) => act(async () => {
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });

  it.each(['tutor', 'exam'] as const)('mở phiên %s từ màn thiết lập đưa tiêu điểm vào câu hỏi, phím mở không chấm nhầm', async mode => {
    const state = makeTutorState(false);
    state.session.mode = mode;
    if (mode === 'exam') state.session.remainingMs = 600_000;
    mockedApi.studyCreateSession.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView />));
    const start = Array.from(container!.querySelectorAll<HTMLButtonElement>('button'))
      .find(b => b.textContent?.trim() === 'Bắt đầu phiên Gia sư')!;
    start.focus();
    await act(async () => start.click());
    expect(mockedApi.studyCreateSession).toHaveBeenCalledTimes(1);
    expect(heading()!.textContent).toContain(TUTOR_STEM);
    expect(document.activeElement).toBe(heading());
    // Phím vừa mở phiên còn giữ hoặc bấm thêm không chọn và không nộp.
    await press('Enter', { repeat: true });
    await press('Enter');
    await press(' ');
    expect(container!.querySelector('.option-btn[aria-checked="true"]')).toBeNull();
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    expect(mockedApi.studyUpdateItemDraft).not.toHaveBeenCalled();
    await press('2');
    expect(container!.querySelectorAll('.option-btn')[1].getAttribute('aria-checked')).toBe('true');
  });

  it('không kéo tiêu điểm khi người dùng đang ở điều khiển khác lúc phiên mở xong', async () => {
    const opening = deferred<StudySessionStateDto>();
    mockedApi.studyGetSessionState.mockReturnValueOnce(opening.promise);
    await act(async () => root!.render(<><button id="khac">Khác</button><WorkbenchView initialSessionId="sess-tutor-1" /></>));
    const other = container!.querySelector<HTMLButtonElement>('#khac')!;
    other.focus();
    await act(async () => opening.resolve(makeTutorState(false)));
    expect(heading()).not.toBeNull();
    expect(document.activeElement).toBe(other);
  });

  it('mức tự chấm vào vùng báo có sẵn từ trước, chỉ một lần rồi tự xóa', async () => {
    mockedApi.studyGetSessionState.mockResolvedValue(makeTutorState(false));
    mockedApi.studySubmitTutorItem.mockResolvedValue(makeTutorState(true));
    await act(async () => root!.render(<WorkbenchView initialSessionId="sess-tutor-1" />));
    const region = spoken()!;
    expect(region.getAttribute('role')).toBe('status');
    expect(region.textContent).toBe('');
    await press('1');
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); });
    await press('Enter');
    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledTimes(1);
    const visible = container!.querySelector<HTMLElement>('[data-testid="fsrs-saved-status"]')!;
    expect(visible.textContent).toMatch(/^Đã lưu/);
    expect(spoken()).toBe(region);
    expect(region.textContent).toBe(visible.textContent);
    // Dòng nhìn thấy không phải vùng báo thứ hai.
    expect(visible.closest('[role="status"], [aria-live]')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(3000); });
    expect(region.textContent).toBe('');
    expect(visible.textContent).toMatch(/^Đã lưu/);
  });

  it('chuyển sang câu đã chấm không báo lại, Thi thử chưa nộp không báo gì', async () => {
    mockedApi.studyGetSessionState.mockResolvedValueOnce(makeTutorState(false, 2)).mockResolvedValueOnce(makeTutorState(true, 1));
    await act(async () => root!.render(<WorkbenchView initialSessionId="sess-tutor-1" />));
    await act(async () => container!.querySelector<HTMLButtonElement>('[aria-label="Câu trước"]')!.click());
    expect(container!.querySelector('[data-testid="fsrs-saved-status"]')!.textContent).toMatch(/^Đã lưu/);
    expect(spoken()!.textContent).toBe('');

    const exam = makeTutorState(true, 1);
    exam.session.id = 'sess-exam-288';
    exam.session.mode = 'exam';
    exam.session.remainingMs = 600_000;
    mockedApi.studyGetSessionState.mockResolvedValue(exam);
    await act(async () => root!.render(<WorkbenchView key="exam" initialSessionId="sess-exam-288" />));
    expect(container!.querySelector('[data-testid="fsrs-saved-status"]')).toBeNull();
    expect(spoken()!.textContent).toBe('');
  });
});

describe('Nhóm chọn và tiêu đề (#269)', () => {
  const options = () => Array.from(container!.querySelectorAll<HTMLButtonElement>('.option-btn'));
  const names = () => options().map((o) => o.getAttribute('aria-label'));
  const visibleTexts = () => options().map((o) => (o.textContent ?? '').replace(/\s+/g, ' ').trim());
  const stops = () => options().map((o) => o.tabIndex);
  const headings = () => Array.from(container!.querySelectorAll('h1, h2, h3, [role="heading"]'));
  const arrow = (key: string, init: KeyboardEventInit = {}) => keyAtFocus(key, init);
  const open = async (state: StudySessionStateDto) => {
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView key={state.session.id} initialSessionId={state.session.id} />));
  };

  it('có tên đọc, trạng thái chọn, gạch bỏ và đủ tiêu đề trước khi chấm', async () => {
    const state = makeTutorState(false);
    await open(state);
    const group = container!.querySelector('[role="radiogroup"]')!;
    expect(group.getAttribute('aria-label')).toBe('Các lựa chọn trả lời');
    expect(group.querySelectorAll('[role="radio"]')).toHaveLength(state.activeItem.options.length);
    expect(names()).toEqual(state.activeItem.options.map((o, i) => `${'ABCD'[i]} ${o.optionText}`));
    names().forEach((name, idx) => expect(name!.startsWith(visibleTexts()[idx])).toBe(true));
    await act(async () => options()[1].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    expect(names()[1]).toBe(`B ${state.activeItem.options[1].optionText} (đã gạch bỏ)`);
    expect(names()[1]!.startsWith(visibleTexts()[1])).toBe(true);
    await act(async () => options()[0].click());
    expect(options().map((o) => o.getAttribute('aria-checked')).slice(0, 2)).toEqual(['true', 'false']);
    expect(container!.querySelectorAll('h1')).toHaveLength(1);
    expect(headings().length).toBeGreaterThanOrEqual(2);
  });

  it('sau khi chấm vẫn đọc được lựa chọn và kết quả, vẫn đúng một h1', async () => {
    const state = makeTutorState(true);
    await open(state);
    const picked = state.activeItem.options.findIndex((o) => o.ordinal === state.activeItem.selectedOptionOrdinal);
    const right = state.activeItem.options.findIndex((o) => o.isCorrect);
    expect(options()[picked].getAttribute('aria-checked')).toBe('true');
    expect(names()[picked]).toBe(
      picked === right
        ? `${'ABCD'[picked]} Bạn chọn đúng ${state.activeItem.options[picked].optionText}`
        : `${'ABCD'[picked]} Bạn đã chọn ${state.activeItem.options[picked].optionText} (chưa đúng)`,
    );
    if (picked !== right) {
      expect(names()[right]).toBe(`${'ABCD'[right]} Đáp án đúng ${state.activeItem.options[right].optionText}`);
    }
    names().forEach((name, idx) => expect(name!.startsWith(visibleTexts()[idx])).toBe(true));
    expect(container!.querySelectorAll('h1')).toHaveLength(1);
    expect(headings().length).toBeGreaterThanOrEqual(2);
  });

  it('tên truy cập nút phương án bắt đầu đúng bằng chữ hiển thị theo WCAG 2.5.3 ở mọi trạng thái (#465)', async () => {
    const unsubmitted = makeTutorState(false);
    unsubmitted.session.id = 'sess-wcag-465-open';
    unsubmitted.activeItem.options[2] = {
      ...unsubmitted.activeItem.options[2],
      optionText: '  Tiêm   Succinylcholine  ',
    };
    await open(unsubmitted);
    await act(async () => options()[0].click());
    await act(async () => options()[1].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    expect(options().every((o) => o.getAttribute('role') === 'radio')).toBe(true);
    expect(options()[0].getAttribute('aria-checked')).toBe('true');
    expect(names()).toEqual([
      `A ${unsubmitted.activeItem.options[0].optionText}`,
      `B ${unsubmitted.activeItem.options[1].optionText} (đã gạch bỏ)`,
      'C Tiêm Succinylcholine',
      `D ${unsubmitted.activeItem.options[3].optionText}`,
    ]);
    names().forEach((name, idx) => expect(name!.startsWith(visibleTexts()[idx])).toBe(true));

    // Xoay màn hình dọc <-> ngang vẫn giữ nguyên trạng thái chọn, gạch bỏ và tên truy cập WCAG 2.5.3
    const origWidth = window.innerWidth;
    const origHeight = window.innerHeight;
    try {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1280 });
      await act(async () => { window.dispatchEvent(new Event('resize')); });
      expect(options()[0].getAttribute('aria-checked')).toBe('true');
      expect(names()[1]).toBe(`B ${unsubmitted.activeItem.options[1].optionText} (đã gạch bỏ)`);
      names().forEach((name, idx) => expect(name!.startsWith(visibleTexts()[idx])).toBe(true));
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: origWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: origHeight });
      await act(async () => { window.dispatchEvent(new Event('resize')); });
    }

    // Bộ gõ tiếng Việt (isComposing / keyCode 229) không làm đổi phương án đang chọn
    for (const init of [{ isComposing: true }, { keyCode: 229 }]) {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true, cancelable: true, ...init }));
      });
    }
    expect(options()[0].getAttribute('aria-checked')).toBe('true');
    expect(options()[1].getAttribute('aria-checked')).toBe('false');

    // Đã chấm: chọn đúng
    const pickedRight = makeTutorState(true);
    pickedRight.session.id = 'sess-wcag-465-right';
    await open(pickedRight);
    expect(names()).toEqual([
      `A Bạn chọn đúng ${pickedRight.activeItem.options[0].optionText}`,
      `B ${pickedRight.activeItem.options[1].optionText}`,
      `C ${pickedRight.activeItem.options[2].optionText}`,
      `D ${pickedRight.activeItem.options[3].optionText}`,
    ]);
    names().forEach((name, idx) => expect(name!.startsWith(visibleTexts()[idx])).toBe(true));

    // Đã chấm: chọn sai -> phân biệt Đáp án đúng, Bạn đã chọn ... (chưa đúng), và phương án sai không chọn
    const pickedWrong = makeTutorState(true);
    pickedWrong.session.id = 'sess-wcag-465-wrong';
    pickedWrong.activeItem.selectedOptionOrdinal = 2;
    pickedWrong.activeItem.isCorrect = false;
    pickedWrong.navItems[0].draftOptionOrdinal = 2;
    pickedWrong.navItems[0].isCorrect = false;
    await open(pickedWrong);
    expect(options()[0].getAttribute('aria-checked')).toBe('false');
    expect(options()[1].getAttribute('aria-checked')).toBe('true');
    expect(names()).toEqual([
      `A Đáp án đúng ${pickedWrong.activeItem.options[0].optionText}`,
      `B Bạn đã chọn ${pickedWrong.activeItem.options[1].optionText} (chưa đúng)`,
      `C ${pickedWrong.activeItem.options[2].optionText}`,
      `D ${pickedWrong.activeItem.options[3].optionText}`,
    ]);
    names().forEach((name, idx) => expect(name!.startsWith(visibleTexts()[idx])).toBe(true));
  });

  it('mũi tên chỉ dời tiêu điểm trong nhóm, ngoài nhóm vẫn để trang cuộn', async () => {
    await open(makeTutorState(false));
    const last = options().length - 1;
    expect(stops().filter((stop) => stop === 0)).toHaveLength(1);
    await act(async () => options()[0].focus());
    expect(await arrow('ArrowDown')).toBe(true);
    expect(document.activeElement).toBe(options()[1]);
    expect(stops().indexOf(0)).toBe(1);
    expect(await arrow('ArrowUp')).toBe(true);
    expect(await arrow('ArrowUp')).toBe(true);
    expect(document.activeElement).toBe(options()[last]);
    for (const init of [{ isComposing: true }, { keyCode: 229 }, { ctrlKey: true }, { altKey: true }]) {
      expect(await arrow('ArrowDown', init)).toBe(false);
    }
    expect(options().some((o) => o.getAttribute('aria-checked') === 'true')).toBe(false);
    expect(mockedApi.studyUpdateItemDraft).not.toHaveBeenCalled();
    await act(async () => container!.querySelector<HTMLElement>('h1')!.focus());
    expect(stops().indexOf(0)).toBe(0);
    expect(await arrow('ArrowDown')).toBe(false);
    expect(document.activeElement).toBe(container!.querySelector('h1'));
  });

  // Dữ liệu cố ý mang đáp án: giao diện không được tin rằng backend đã xóa.
  it.each([false, true])('thi thử chưa nộp không lộ đúng sai qua tên, title hay data (đã khóa bước: %s)', async (locked) => {
    const state = makeTutorState(true);
    Object.assign(state.session, { id: `sess-exam-269-${locked}`, mode: 'exam', status: 'inProgress' });
    state.activeItem.isSubmitted = locked;
    state.navItems[0].isSubmitted = locked;
    await open(state);
    expect(options().length).toBeGreaterThan(0);
    const nodes = container!.querySelectorAll('.study-desk, .study-desk *, .workbench-subbar *');
    const attributes = Array.from(nodes).flatMap((node) => Array.from(node.attributes)
      .filter(({ name }) => !['d', 'style'].includes(name)).map(({ name, value }) => `${name}=${value}`));
    expect(attributes.filter((text) => /đúng|sai(?![a-z])|correct|wrong|rationale/i.test(text))).toEqual([]);
    expect(names()).toEqual(state.activeItem.options.map((o, i) => `${'ABCD'[i]} ${o.optionText}`));
    names().forEach((name, idx) => expect(name!.startsWith(visibleTexts()[idx])).toBe(true));
    expect(headings().map((h) => h.textContent).join(' ')).not.toMatch(/đúng|sai|cốt lõi|Mẹo/i);
  });
});

describe('Phóng hình trong câu hỏi (#269)', () => {
  it.each([[320, 3], [600, 2]])('hình rộng %i mở ở mức %i, phóng tới 4 lần, kéo bằng chuột, Esc và Back trả tiêu điểm về nút', async (width, first) => {
    const state = makeTutorState(false);
    state.activeItem.media = [{ ordinal: 1, assetSha256: SVG_SHA, width: 640, height: 360, caption: 'EtCO2' }];
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    const button = container!.querySelector<HTMLButtonElement>('.study-plate-zoom')!;
    vi.spyOn(container!.querySelector('.study-plate-img')!, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, width, 180));
    const box = () => container!.querySelector<HTMLDialogElement>('dialog.study-lightbox');
    const image = () => box()!.querySelector<HTMLImageElement>('.study-lightbox-img')!;
    const press = (name: string) => act(async () => box()!.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`)!.click());
    const openBox = async () => { button.focus(); await act(async () => button.click()); };

    await openBox();
    expect(image().style.width).toBe(`${width * first}px`);
    await press('Phóng to hình');
    await press('Phóng to hình');
    await press('Phóng to hình');
    expect(image().style.width).toBe(`${width * 4}px`);
    expect(box()!.querySelector('[aria-label="Phóng to hình"]')!.getAttribute('aria-disabled')).toBe('true');
    expect(box()!.querySelector('[role="status"]')!.textContent).toBe('Phóng 4 lần');

    const body = box()!.querySelector<HTMLElement>('.study-lightbox-body')!;
    const pointer = (type: string, clientX: number, clientY: number, pointerType = 'mouse') => act(async () => {
      image().dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, pointerType, clientX, clientY }));
    });
    await pointer('pointerdown', 200, 150);
    await pointer('pointermove', 120, 100);
    expect([body.scrollLeft, body.scrollTop]).toEqual([80, 50]);
    await pointer('pointerup', 120, 100);
    await pointer('pointermove', 0, 0);
    expect(body.scrollLeft).toBe(80);
    await pointer('pointerdown', 200, 150, 'touch');
    await pointer('pointermove', 0, 0, 'touch');
    expect(body.scrollLeft).toBe(80);

    for (let i = 0; i < 4; i++) await press('Thu nhỏ hình');
    expect(image().hasAttribute('data-fit')).toBe(true);
    expect(image().style.width).toBe('');

    await keyAtFocus('Escape');
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(button);
    await openBox();
    expect(image().style.width).toBe(`${width * first}px`);
    await act(async () => { window.dispatchEvent(new Event('resource-back', { cancelable: true })); });
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  const openAt = async (inline: number, natural: [number, number], frame: { width: number }) => {
    const state = makeTutorState(false);
    state.activeItem.media = [{ ordinal: 1, assetSha256: SVG_SHA, width: natural[0], height: natural[1], caption: 'EtCO2' }];
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    const size = function (this: HTMLImageElement) {
      if (this.className !== 'study-lightbox-img') return new DOMRect(0, 0, inline, 1);
      return new DOMRect(0, 0, this.hasAttribute('data-fit') ? Math.min(natural[0], frame.width) : Number.parseFloat(this.style.width), 1);
    };
    const spy = vi.spyOn(HTMLImageElement.prototype, 'getBoundingClientRect').mockImplementation(size);
    onTestFinished(() => spy.mockRestore());
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    const image = () => container!.querySelector<HTMLImageElement>('.study-lightbox-img')!;
    const open = () => act(async () => container!.querySelector<HTMLButtonElement>('.study-plate-zoom')!.click());
    await open();
    const tool = (name: string) => container!.querySelector<HTMLButtonElement>(`.study-lightbox [aria-label="${name} hình"]`)!;
    const walk = async (name: string) => {
      const widths = [image().getBoundingClientRect().width];
      while (tool(name).getAttribute('aria-disabled') !== 'true' && widths.length < 12) {
        await act(async () => tool(name).click());
        widths.push(image().getBoundingClientRect().width);
      }
      return widths;
    };
    return { image, open, walk };
  };
  const rises = (widths: number[]) => widths.every((width, i) => i === 0 || width > widths[i - 1]);

  it.each<[string, number, [number, number], number]>([
    ['640×480, hình ngang', 253, [640, 360], 576],
    ['640×480, hình dọc', 253, [360, 640], 576],
    ['cột rất hẹp', 120, [640, 360], 576],
    ['1280, hình ngang', 564, [640, 360], 1177],
    ['1280, hình rất rộng', 564, [2000, 600], 1177],
    ['390', 328, [640, 360], 341],
  ])('%s: Phóng to luôn lớn hơn, Thu nhỏ luôn nhỏ hơn', async (_label, inline, natural, frame) => {
    const { walk } = await openAt(inline, natural, { width: frame });
    const down = await walk('Thu nhỏ');
    expect(down.at(-1)).toBe(Math.min(natural[0], frame));
    expect(rises([...down].reverse())).toBe(true);
    const up = await walk('Phóng to');
    expect(up.length).toBeGreaterThan(1);
    expect(rises(up)).toBe(true);
  });

  it('mở rộng cửa sổ khi đang phóng thì Thu nhỏ vẫn nhỏ hơn', async () => {
    const frame = { width: 300 };
    const { image, walk } = await openAt(200, [900, 500], frame);
    await walk('Thu nhỏ');
    await act(async () => container!.querySelector<HTMLButtonElement>('.study-lightbox [aria-label="Phóng to hình"]')!.click());
    expect(image().style.width).toBe('400px');
    frame.width = 850;
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    expect(rises((await walk('Thu nhỏ')).reverse())).toBe(true);
  });

  it.each(['đóng bằng Esc', 'mất pointer capture'])('đang kéo hình mà %s thì chuột không kéo tiếp', async (how) => {
    const { image, open } = await openAt(320, [640, 360], { width: 600 });
    const body = () => container!.querySelector<HTMLElement>('.study-lightbox-body')!;
    const pointer = (type: string, clientX: number) => act(async () => {
      image().dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, pointerType: 'mouse', clientX }));
    });
    await pointer('pointerdown', 300);
    await pointer('pointermove', 250);
    expect(body().scrollLeft).toBe(50);
    if (how === 'mất pointer capture') await pointer('lostpointercapture', 250);
    else {
      await keyAtFocus('Escape');
      expect(container!.querySelector('.study-lightbox')).toBeNull();
      await open();
    }
    const before = body().scrollLeft;
    await pointer('pointermove', 50);
    expect(body().scrollLeft).toBe(before);
  });
});

describe('Duyệt nhanh QBank: chuyển câu khi IPC chậm', () => {
  const rows = [101, 102, 103].map((questionId) => ({
    questionId, externalId: 'QA-' + questionId, moduleName: 'QA', lessonName: 'Mẫu',
    stemExcerpt: 'Mẫu ' + questionId, referenceSource: 'QA', hasSvg: false,
  }));
  function question(id: number) {
    return {
      ...rows.find((row) => row.questionId === id)!,
      revisionId: id, difficulty: 1, stem: 'Đề thử ' + id, stemTermSpans: [],
      options: [1, 2].map((ordinal) => ({
        ordinal, optionLabel: ordinal === 1 ? 'A' : 'B', optionText: 'Đáp án ' + ordinal,
        isCorrect: ordinal === 1, rationale: 'Giải thích ' + id,
      })),
      attendingTip: '', keyLearningPoint: 'Ghi nhớ ' + id, keyLearningTermSpans: [], media: [],
    };
  }
  const render = (id?: number) => act(async () => {
    root!.render(<WorkbenchView selectedQuestionId={id} />);
  });
  const press = (label: string) => act(async () => {
    container!.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!.click();
  });
  const key = (value: string, ime = false) => act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', {
      key: value, bubbles: true, cancelable: true, isComposing: ime,
    }));
  });
  const options = () => Array.from(container!.querySelectorAll<HTMLButtonElement>('.option-btn'));
  const next = () => press('Câu hỏi tiếp theo');

  beforeEach(() => {
    mockedApi.qbankListPreviewQuestions.mockResolvedValue(rows);
    mockedApi.qbankGetPreviewQuestion.mockImplementation(async (id) => question(id));
  });

  it('từ sidebar qua Palette vào Duyệt nhanh, phím 1 rồi Enter chỉ kiểm tra câu vừa mở', async () => {
    vi.useFakeTimers();
    mockedApi.dashboardGetSnapshot.mockResolvedValue(makeAppSmokeSnapshot());
    mockedApi.qbankSearchFts.mockResolvedValue([
      { entity_kind: 'qbank_question', entity_id: '101', title_nfc: 'Đề thử 101', snippet: '', rank: 1 },
    ]);
    await act(async () => root!.render(<App />));
    container!.querySelector<HTMLButtonElement>('.top-nav [aria-label="Hôm nay"]')!.focus();
    expect(await keyAtFocus('k', { ctrlKey: true })).toBe(true);
    const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Đề thử');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { vi.advanceTimersByTime(150); });
    const row = [...container!.querySelectorAll<HTMLButtonElement>('.cmd-row')]
      .find(button => button.textContent?.includes('Đề thử 101'))!;
    await act(async () => row.click());
    expect(document.activeElement).toBe(container!.querySelector('main'));
    const [a] = options();
    expect(container!.querySelector('.workbench-action-bar [aria-keyshortcuts="Enter"]')?.getAttribute('title'))
      .toBe('Kiểm tra (Enter)');
    expect(await keyAtFocus('Enter')).toBe(false);
    expect(a.disabled).toBe(false);
    expect(await keyAtFocus('1')).toBe(true);
    expect(document.activeElement).toBe(a);
    expect(await keyAtFocus('Enter')).toBe(true);
    expect(a.disabled).toBe(true);
    expect(a.getAttribute('aria-checked')).toBe('true');
    expect(container!.querySelector('.top-nav [aria-current="page"]')?.getAttribute('aria-label')).toMatch(
      /^Bàn học(?: \d+ đến hạn)?$/,
    );
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
  });

  it.each([false, true])('Enter khi focus ở B chưa chọn không mở đáp án (đã chọn A: %s)', async (picked) => {
    await render(101);
    const [a, b] = options();
    if (picked) await act(async () => a.click());
    b.focus();
    expect(await keyAtFocus('Enter')).toBe(false);
    expect(b.disabled).toBe(false);
    await act(async () => b.click());
    expect(await keyAtFocus('Enter')).toBe(true);
    expect(b.disabled).toBe(true);
    expect(b.getAttribute('aria-checked')).toBe('true');
  });

  it('mở lời giải Duyệt nhanh giữ lựa chọn trong khung bị thu hẹp, không ghi bài', async () => {
    await render(101);
    const [, b] = options();
    await act(async () => b.click());
    const pane = b.closest<HTMLElement>('.desk-pane')!;
    pane.getBoundingClientRect = () => new DOMRect(0, 100, 360, b.disabled ? 330 : 400);
    b.getBoundingClientRect = () => new DOMRect(0, 425, 320, 50);
    await key('Enter');
    expect(b.disabled).toBe(true);
    expect(b.getAttribute('aria-checked')).toBe('true');
    expect(pane.scrollTop).toBe(45);
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
  });

  // Bỏ 4 ca "giữ đúng mốc sau hai nhịp chia cột và tự thu thanh bên": PO06 hiển thị lời giải tại chỗ, không tự mở khung chia đôi khi chấm.

  it('phím số chuyển tiêu điểm giữa các đáp án, Enter kiểm tra đúng lựa chọn', async () => {
    await render(101);
    const [a, b] = options();
    a.focus();
    await keyAtFocus('2');
    expect(document.activeElement).toBe(b);
    expect(await keyAtFocus('Enter')).toBe(true);
    expect(b.getAttribute('aria-checked')).toBe('true');
    expect(b.disabled).toBe(true);
  });

  it.each([1440, 780, 390])('ẩn câu trước và khóa thao tác khi chờ câu mới ở %i px', async (width) => {
    setViewportWidth(width);
    await render(101);
    expect(container!.textContent).toContain('Đề thử 101');
    const pending = deferred<ReturnType<typeof question>>();
    mockedApi.qbankGetPreviewQuestion.mockReturnValueOnce(pending.promise);
    await next();
    expect(mockedApi.qbankGetPreviewQuestion).toHaveBeenLastCalledWith(102);
    expect(container!.textContent).toContain('Đang nạp nội dung câu hỏi');
    expect(container!.textContent).not.toContain('Đề thử 101');
    expect(options()).toHaveLength(0);
    expect(container!.querySelector('.workbench-action-bar')).toBeNull();
    expect(container!.querySelector<HTMLButtonElement>('[title="Tạo thẻ Cloze (C)"]')!.disabled).toBe(true);
    await key('2');
    await key('Enter');
    await key('c');
    expect(container!.querySelector('.inline-cloze-drawer')).toBeNull();
    await act(async () => pending.resolve(question(102)));
    expect(container!.textContent).toContain('Đề thử 102');
    expect(container!.textContent).not.toContain('Giải thích 101');
    expect(options().map((o) => o.getAttribute('aria-checked'))).toEqual(['false', 'false']);
    expect(options().every((o) => !o.disabled)).toBe(true);
    await key('1', true);
    expect(options()[0].getAttribute('aria-checked')).toBe('false');
    await key('1');
    await key('Enter');
    expect(options()[0].getAttribute('aria-checked')).toBe('true');
    expect(options()[0].disabled).toBe(true);
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    expect(mockedApi.srsOverrideReview).not.toHaveBeenCalled();
    expect(mockedApi.flashcardCreateCard).not.toHaveBeenCalled();
  });

  it('giữ ngữ cảnh câu mới khi mở Thư viện lúc preview đang tải', async () => {
    setViewportDesktop(true);
    const jump = vi.fn();
    mockedApi.qbankGetPreviewQuestion.mockResolvedValueOnce({
      ...question(101), referenceSource: "Miller's Anesthesia, 9th ed., tr. 15",
    });
    await act(async () => root!.render(<WorkbenchView selectedQuestionId={101} onJumpToLibrary={jump} />));
    await key('1');
    await key('Enter');
    await act(async () => container!.querySelector<HTMLButtonElement>('[data-testid="workbench-citation-btn"]')!.click());
    const pending = deferred<ReturnType<typeof question>>();
    mockedApi.qbankGetPreviewQuestion.mockReturnValueOnce(pending.promise);
    await next();
    expect(container!.textContent).toContain('Đang nạp nội dung câu hỏi');
    await act(async () => container!.querySelector<HTMLButtonElement>('[aria-label="Mở trong Thư viện"]')!.click());
    expect(jump).toHaveBeenCalledWith(BOOK_MILLER.id, 14, null, {
      kind: 'preview', questionId: 102, externalId: 'QA-102',
    });
    await act(async () => pending.resolve(question(102)));
  });

  it('không chuyển lựa chọn và đáp án đã mở khi gõ phím trong lúc chờ', async () => {
    await render(101);
    const pending = deferred<ReturnType<typeof question>>();
    mockedApi.qbankGetPreviewQuestion.mockReturnValueOnce(pending.promise);
    await next();
    await key('2');
    await key('Enter');
    await act(async () => pending.resolve(question(102)));
    expect(container!.textContent).toContain('Đề thử 102');
    expect(options()[1].getAttribute('aria-checked')).toBe('false');
    expect(options()[1].disabled).toBe(false);
  });

  it.each([false, true])('A → B → C bỏ phản hồi muộn của B, kể cả khi lỗi (%s)', async (fail) => {
    await render(101);
    const pending = deferred<ReturnType<typeof question>>();
    mockedApi.qbankGetPreviewQuestion.mockReturnValueOnce(pending.promise);
    await next();
    await next();
    expect(container!.textContent).toContain('Đề thử 103');
    await key('2');
    await act(async () => {
      if (fail) pending.reject(new Error('Lỗi đã cũ'));
      else pending.resolve(question(102));
    });
    expect(container!.textContent).toContain('Đề thử 103');
    expect(container!.textContent).not.toContain('Lỗi đã cũ');
    expect(options()[1].getAttribute('aria-checked')).toBe('true');
  });

  it('lỗi đọc câu mới không cho kiểm tra câu cũ và có thể quay lại', async () => {
    await render(101);
    mockedApi.qbankGetPreviewQuestion.mockRejectedValueOnce(new Error('Không đọc được câu 102'));
    await next();
    expect(container!.textContent).toContain('Chưa tải được câu hỏi. Hãy thử lại.');
    expect(container!.querySelector('.workbench-action-bar')).toBeNull();
    await press('Câu hỏi trước');
    expect(container!.textContent).toContain('Đề thử 101');
    expect(container!.textContent).not.toContain('Chưa tải được câu hỏi. Hãy thử lại.');
  });

  it('rời khi đang tải không để phản hồi cũ lọt vào lượt duyệt rỗng', async () => {
    const pending = deferred<ReturnType<typeof question>>();
    mockedApi.qbankGetPreviewQuestion.mockReturnValueOnce(pending.promise);
    await render(101);
    await press('Thiết lập');
    await render();
    await act(async () => pending.resolve(question(101)));
    mockedApi.qbankListPreviewQuestions.mockResolvedValue([]);
    await act(async () => {
      Array.from(container!.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Duyệt nhanh QBank'))!.click();
    });
    expect(container!.textContent).toContain('Chưa có câu hỏi để duyệt nhanh');
    expect(options()).toHaveLength(0);
    expect(mockedApi.qbankGetPreviewQuestion).toHaveBeenCalledTimes(1);
  });

  it('danh sách về sau không thay câu được mở trực tiếp ngoài trang đầu', async () => {
    const pending = deferred<typeof rows>();
    mockedApi.qbankListPreviewQuestions.mockReturnValueOnce(pending.promise);
    await render(103);
    await key('1');
    await act(async () => pending.resolve(rows.slice(0, 2)));
    expect(container!.textContent).toContain('Đề thử 103');
    expect(options()[0].getAttribute('aria-checked')).toBe('true');
    expect(mockedApi.qbankGetPreviewQuestion).toHaveBeenCalledTimes(1);
  });
});

describe('WorkbenchView', () => {
  it.each([
    ['practice:1', 'paused'],
    ['practice:cram:1', 'paused'],
    ['practice:1', 'inProgress'],
  ] as const)('khôi phục câu yêu cầu của %s từ trạng thái %s', async (sessionId, status) => {
    let state = makeTutorState(false, 1);
    state.session.id = sessionId;
    state.session.status = status;
    mockedApi.practiceApply.mockImplementation(async (_id, action) => {
      if (action.type === 'openItem') {
        if (state.session.status === 'paused') throw new Error('SessionNotActive');
        state = { ...state, activeItem: makeTutorItem(false, action.itemOrdinal) };
      } else if (action.type === 'resume') {
        state = { ...state, session: { ...state.session, status: 'inProgress' } };
      }
      return { kind: 'practice', state };
    });
    await act(async () => root!.render(<WorkbenchView initialSessionId={sessionId} initialSessionOrdinal={2} />));
    expect(container!.textContent).toContain('Câu thứ hai không có manh mối.');
    expect(mockedApi.practiceApply.mock.calls.map(([, action]) => action)).toEqual(
      status === 'paused'
        ? [{ type: 'observeClock' }, { type: 'resume' }, { type: 'openItem', itemOrdinal: 2 }]
        : [{ type: 'observeClock' }, { type: 'openItem', itemOrdinal: 2 }],
    );
    expect(mockedApi.studyGetSessionState).not.toHaveBeenCalled();
    expect(mockedApi.studyResumeTutorSession).not.toHaveBeenCalled();
  });

  it('không phát ngữ cảnh hoặc mở PDF trong Strict Exam', async () => {
    const state = makeTutorState(false);
    state.session.mode = 'exam';
    const jump = vi.fn();
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} onJumpToLibrary={jump} />));
    await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, bubbles: true })));
    expect(container!.querySelector('[aria-label="Mở trong Thư viện"]')).toBeNull();
    expect(container!.querySelector('[data-testid="workbench-citation-btn"]')).toBeNull();
    expect(jump).not.toHaveBeenCalled();
  });
  it('khôi phục ordinal yêu cầu sau khi phiên tạm dừng resume về câu khác', async () => {
    const paused = makeTutorState(true, 2);
    paused.session.status = 'paused';
    mockedApi.studyGetSessionState.mockResolvedValueOnce(paused).mockResolvedValue(makeTutorState(true, 2));
    mockedApi.studyResumeTutorSession.mockResolvedValue(makeTutorState(true, 1));
    await act(async () => root!.render(<WorkbenchView initialSessionId={paused.session.id} initialSessionOrdinal={2} />));
    expect(mockedApi.studyGetSessionState).toHaveBeenNthCalledWith(1, paused.session.id, 2);
    expect(mockedApi.studyGetSessionState).toHaveBeenNthCalledWith(2, paused.session.id, 2);
    expect(container!.textContent).toContain('Câu thứ hai không có manh mối.');
  });

  it.each([false, true])('mang ngữ cảnh phiên khi mở toàn Thư viện, desktop=%s', async (desktop) => {
    setViewportDesktop(desktop);
    const state = makeTutorState(true);
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    const jump = vi.fn();
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} onJumpToLibrary={jump} />));
    await act(async () => container!.querySelector<HTMLButtonElement>('[data-testid="workbench-citation-btn"]')!.click());
    const btn = desktop
      ? container!.querySelector<HTMLButtonElement>('[aria-label="Mở trong Thư viện"]')!
      : [...container!.querySelectorAll('button')].find(b => b.textContent?.trim() === 'Thư viện')!;
    expect(btn).toBeDefined();
    await act(async () => btn.click());
    expect(jump).toHaveBeenCalledWith(BOOK_MILLER.id, 14, null, {
      kind: 'session', sessionId: state.session.id, itemOrdinal: 1, externalId: 'MH-01',
    });
  });
  it('hides disabled and empty monitors and never draws a waveform for discrete values', async () => {
    const empty = {
      enabled: true, hr: ' ', rr: null, temp: null, etco2: null, spo2: null, bp: null,
      abgOrLabs: [{ label: 'Na+', value: '  ', flag: 'high' }],
    };
    for (const vitals of [null, empty, { ...empty, enabled: false, hr: '92' }]) {
      await act(async () => { root!.render(<BedsideVitalsBar vitals={vitals} />); });
      expect(container!.querySelector('.monitor-bar')).toBeNull();
    }
    await act(async () => {
      root!.render(<BedsideVitalsBar vitals={{ ...empty, hr: ' 0 ' }} />);
    });
    expect(container!.querySelector('.vital-v')?.textContent).toBe('0');
    expect(container!.querySelectorAll('.vital-chip')).toHaveLength(1);
    expect(container!.querySelector('svg, canvas, .monitor-labs')).toBeNull();
    await act(async () => {
      root!.render(<BedsideVitalsBar vitals={{
        ...empty, abgOrLabs: [...empty.abgOrLabs, { label: 'pH', value: '7,32', flag: '' }],
      }} />);
    });
    expect(container!.textContent).toContain('pH: 7,32');
    expect(container!.textContent).not.toContain('Na+');
    expect(container!.querySelector('.vitals-row, [data-abg-flag], svg, canvas')).toBeNull();
  });

  it('runs_tutor_flow_with_faithful_vitals_clue_toggle_fsrs_override_split_pdf_swap_and_inline_cloze', async () => {
    mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false, 1));
    mockedApi.studySubmitTutorItem.mockResolvedValueOnce(makeTutorState(true, 1));
    mockedApi.studyGetSessionState.mockResolvedValueOnce(makeTutorState(false, 2));

    const overrideOutcome: SrsReviewOutcome = {
      card: {
        cardId: 'qbank:1:MH-01',
        cardKind: 'qbank',
        questionId: 101,
        flashcardId: null,
        pinnedRevisionId: 1001,
        schedulerVersion: 'fsrs-5',
        state: 'review',
        stability: 8.4,
        difficulty: 4.5,
        elapsedDays: 0,
        scheduledDays: 7,
        dueEpochMs: 1_750_604_800_000,
        lastReviewEpochMs: 1_750_000_000_000,
        reps: 1,
        lapses: 0,
        isSuspended: false,
        createdMs: 1_750_000_000_000,
        updatedMs: 1_750_000_005_000,
      },
      log: {
        id: 'log-2',
        cardId: 'qbank:1:MH-01',
        idempotencyKey: 'override-1',
        supersedesLogId: 'log-1',
        attemptId: 1,
        rating: 'easy',
        ratingSource: 'userOverride',
        stateBefore: 'learning',
        stateAfter: 'review',
        stabilityBefore: 2.5,
        stabilityAfter: 8.4,
        difficultyBefore: 5.0,
        difficultyAfter: 4.5,
        elapsedDays: 0,
        scheduledDays: 7,
        reviewEpochMs: 1_750_000_000_000,
        dueEpochMsAfter: 1_750_604_800_000,
        activeFocusMs: 1200,
        schedulerVersion: 'fsrs-5',
        sourceDeviceId: 'dev-1',
        createdMs: 1_750_000_005_000,
      },
      idempotentReplay: false,
      intervalPreviews: [
        { rating: 1, scheduledDays: 0, dueEpochMs: 1_750_000_600_000, labelVi: '10 phút' },
        { rating: 2, scheduledDays: 1, dueEpochMs: 1_750_086_400_000, labelVi: '1 ngày' },
        { rating: 3, scheduledDays: 3, dueEpochMs: 1_750_259_200_000, labelVi: '3 ngày' },
        { rating: 4, scheduledDays: 7, dueEpochMs: 1_750_604_800_000, labelVi: '7 ngày' },
      ],
    };
    mockedApi.srsOverrideReview.mockResolvedValueOnce(overrideOutcome);

    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    // Launch Tutor session from StudySetupPanel
    const startTutorBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    ) as HTMLButtonElement;
    expect(startTutorBtn).toBeDefined();

    await act(async () => {
      startTutorBtn.click();
    });

    expect(mockedApi.studyCreateSession).toHaveBeenCalledTimes(1);

    // Bedside Vitals: scalar values rendered faithfully without invented abnormal classes; abgOrLabs uses source flag
    const vitalsBar = container!.querySelector('[aria-label="Dải sinh hiệu lâm sàng"]') as HTMLElement;
    expect(vitalsBar.closest('.desk-content.ash-paper-surface')).not.toBeNull();
    expect(vitalsBar.querySelector('svg, canvas')).toBeNull();
    expect(container!.querySelector('.study-core, .study-verdict, .option-rationale, .is-correct, .is-wrong')).toBeNull();
    expect(vitalsBar.textContent).toContain('118 /phút');
    expect(vitalsBar.textContent).toContain('92/58 mmHg');
    const scalarChips = Array.from(vitalsBar.querySelectorAll('.vital-chip'));
    expect(scalarChips.length).toBe(6);
    expect(scalarChips.every((el) => !el.getAttribute('data-abg-flag'))).toBe(true);
    expect(vitalsBar.querySelector('[data-abg-flag="high"]')).not.toBeNull();
    expect(vitalsBar.querySelector('[data-abg-flag="normal"]')).toBeNull();
    expect(vitalsBar.textContent).toContain('K+');
    expect(vitalsBar.textContent).toContain('Na+');
    expect(vitalsBar.textContent).toContain('(Cao)');
    expect(vitalsBar.textContent).toContain('(Bình thường)');

    // Clue toggle via H shortcut
    expect(container!.querySelectorAll('mark.clue-mark')).toHaveLength(0);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
    });
    expect(container!.querySelectorAll('mark.clue-mark').length).toBeGreaterThan(0);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
    });
    expect(container!.querySelectorAll('mark.clue-mark')).toHaveLength(0);

    // Select option 1 with '1' shortcut and submit with 'Enter'
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    });
    expect(mockedApi.studyUpdateItemDraft).toHaveBeenCalledWith('sess-tutor-1', 1, 1, null);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledWith(
      'sess-tutor-1',
      1,
      1,
      expect.any(Number),
    );

    // Explanation + SVG media + RatingAdvisor + 4 FSRS-5 buttons visible
    expect(container!.textContent).toContain('Dantrolene ức chế kênh RyR1.');
    expect(
      container!.querySelector(`img[src="https://ashmedia.localhost/svg/${SVG_SHA}?scale=1000"]`),
    ).not.toBeNull();
    const rateButtons = Array.from(container!.querySelectorAll('button.rate-btn')) as HTMLButtonElement[];
    expect(rateButtons).toHaveLength(4);
    expect(rateButtons[2].classList.contains('is-advised')).toBe(true);

    expect(container!.querySelector('.desk-pane.ash-paper-surface .study-core')).not.toBeNull();
    // 1-tap FSRS override to Easy (4)
    await act(async () => {
      rateButtons[3].click();
    });
    expect(mockedApi.srsOverrideReview).toHaveBeenCalledWith('log-1', 4, expect.any(String));
    const updatedRateButtons = Array.from(
      container!.querySelectorAll('button.rate-btn'),
    ) as HTMLButtonElement[];
    expect(updatedRateButtons[3].classList.contains('is-advised')).toBe(true);

    // Click Term link -> opens TermInspectorCard in right split pane
    const termBtn = container!.querySelector('button.term-link') as HTMLButtonElement;
    await act(async () => {
      termBtn.click();
    });
    expect(mockedApi.knowledgeLookupTerm).toHaveBeenCalledWith('dantrolene');
    expect(container!.textContent).toContain('Pha 20 mg trong 60 mL nước cất.');

    // Click "Mở trang PDF bên cạnh" -> opens PdfReaderPane on page 14
    const openPdfBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Mở trang PDF'),
    ) as HTMLButtonElement;
    await act(async () => {
      openPdfBtn.click();
    });
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledWith(BOOK_MILLER.id);
    expect(container!.querySelector('[data-page-canvas="14"]')).not.toBeNull();

    // Alt+S swaps sides
    const deskPane = container!.querySelector('.desk-pane') as HTMLElement;
    const splitPane = container!.querySelector('.split-pane') as HTMLElement;
    expect(deskPane.style.order).toBe('1');
    expect(splitPane.style.order).toBe('3');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', altKey: true, bubbles: true }));
    });
    expect(deskPane.style.order).toBe('3');
    expect(splitPane.style.order).toBe('1');

    // Click highlight pin inside split PdfReaderPane -> "Tạo thẻ Cloze" -> InlineClozeDrawer -> Lưu vào FSRS
    const hlPin = container!.querySelector('[data-highlight-pin="hl-dantrolene-1"]') as HTMLButtonElement;
    expect(hlPin).not.toBeNull();
    await act(async () => {
      hlPin.click();
    });

    const createClozeFromHlBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tạo thẻ Cloze'),
    ) as HTMLButtonElement;
    expect(createClozeFromHlBtn).toBeDefined();
    await act(async () => {
      createClozeFromHlBtn.click();
    });

    const inlineDrawer = container!.querySelector('.inline-cloze-drawer') as HTMLElement;
    expect(inlineDrawer).not.toBeNull();
    const clozeTextarea = inlineDrawer.querySelector('textarea') as HTMLTextAreaElement;
    expect(clozeTextarea.value).toContain('Dantrolene');

    // Select "Dantrolene" and click "Bọc {{c1::...}}"
    const dStart = clozeTextarea.value.indexOf('Dantrolene');
    clozeTextarea.setSelectionRange(dStart, dStart + 'Dantrolene'.length);
    const wrapBtn = Array.from(inlineDrawer.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bọc {{c1::...}}'),
    ) as HTMLButtonElement;
    await act(async () => {
      wrapBtn.click();
    });
    expect(clozeTextarea.value).toContain('{{c1::Dantrolene}}');

    const saveClozeBtn = Array.from(inlineDrawer.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu vào FSRS'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveClozeBtn.click();
    });
    expect(mockedApi.flashcardCreateCard).toHaveBeenCalledWith(
      expect.objectContaining({
        cardType: 'cloze',
        sourceKind: 'libraryHighlight',
        sourceHighlightId: 'hl-dantrolene-1',
      }),
    );

    // Ctrl+\ closes Split View and closes opened PDF book cleanly
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, bubbles: true }));
    });
    expect(container!.querySelector('.split-pane')).toBeNull();
    expect(mockedApi.libraryCloseBook).toHaveBeenCalledWith(BOOK_MILLER.id);

    // Jump to item 2 (no keyInfoPhrases) -> H button must be hidden
    const item2NavBtn = Array.from(
      container!.querySelectorAll('[aria-label="Danh sách câu hỏi"] button'),
    ).find((b) => b.textContent?.trim() === '2') as HTMLButtonElement;
    await act(async () => {
      item2NavBtn.click();
    });
    expect(container!.querySelector('.monitor-bar')).toBeNull();
    expect(
      Array.from(container!.querySelectorAll('.workbench-subbar button')).find((b) =>
        b.textContent?.includes('Manh mối'),
      ),
    ).toBeUndefined();
  });

  it('enforces_strict_exam_isolation_sequential_case_lock_utc_timeout_and_exam_review_unlock', async () => {
    vi.useFakeTimers();

    const makeExamState = (opts: {
      status: 'inProgress' | 'submitted';
      activeOrdinal: number;
      step1Committed: boolean;
      remainingMs: number | null;
    }): StudySessionStateDto => {
      const { status, activeOrdinal, step1Committed, remainingMs } = opts;
      const isSubmittedExam = status === 'submitted';
      const step2Locked = !isSubmittedExam && !step1Committed;

      const buildExamItem = (ord: 1 | 2): StudySessionItemDetailDto => {
        if (ord === 2 && step2Locked) {
          return {
            sessionItemId: 202,
            itemOrdinal: 2,
            questionId: 202,
            questionRevisionId: 2002,
            externalId: 'CASE-02',
            moduleExternalId: 'MOD-1',
            moduleName: 'Cấp cứu Gây mê',
            lessonExternalId: 'LES-1',
            lessonName: 'Đường thở khó',
            difficulty: 4,
            isLocked: true,
            isFlagged: false,
            isSubmitted: false,
            draftOptionOrdinal: null,
            selectedOptionOrdinal: null,
            isCorrect: null,
            isUnanswered: null,
            activeFocusMs: null,
            stem: '',
            keyInfoPhrases: [],
            stemTermSpans: [],
            vitals: null,
            media: [],
            options: [],
            attendingTip: null,
            keyLearningPoint: null,
            keyLearningTermSpans: [],
            referenceSource: null,
            caseContext: {
              caseRevisionId: 10,
              caseExternalId: 'CASE-1',
              scenarioBase: 'Bệnh nhân nữ 42 tuổi khởi mê chuỗi nhanh với Rocuronium.',
              stepOrdinal: 2,
              totalSteps: 2,
              stepNewInfo: null,
              previousStepItemOrdinal: 1,
            },
            srs: null,
            previousAttempt: null,
          };
        }

        const stem =
          ord === 1
            ? 'Không đặt được nội khí quản và không thông khí được sau Rocuronium.'
            : 'Bước 2: Xuất hiện ngộ độc thuốc tê với QRS giãn rộng.';
        return {
          sessionItemId: 200 + ord,
          itemOrdinal: 200 + ord - 200,
          questionId: 200 + ord,
          questionRevisionId: 2000 + ord,
          externalId: ord === 1 ? 'CASE-01' : 'CASE-02',
          moduleExternalId: 'MOD-1',
          moduleName: 'Cấp cứu Gây mê',
          lessonExternalId: 'LES-1',
          lessonName: 'Đường thở khó',
          difficulty: 4,
          isLocked: false,
          isFlagged: false,
          isSubmitted: ord === 1 ? step1Committed || isSubmittedExam : isSubmittedExam,
          draftOptionOrdinal: ord === 1 && step1Committed ? 2 : null,
          selectedOptionOrdinal: isSubmittedExam ? (ord === 1 ? 2 : null) : null,
          isCorrect: isSubmittedExam ? ord === 1 : null,
          isUnanswered: isSubmittedExam ? ord === 2 : null,
          activeFocusMs: isSubmittedExam ? 2400 : null,
          stem,
          keyInfoPhrases: isSubmittedExam ? ['Rocuronium'] : [],
          stemTermSpans: isSubmittedExam
            ? [
                {
                  startUtf16: Math.max(0, stem.indexOf('Rocuronium')),
                  endUtf16: Math.max(0, stem.indexOf('Rocuronium')) + 'Rocuronium'.length,
                  matchedText: 'Rocuronium',
                  canonicalTerm: 'rocuronium',
                  evidenceCount: 1,
                },
              ]
            : [],
          vitals: null,
          media: [],
          options: [
            {
              ordinal: 1,
              optionLabel: 'A',
              optionText: 'Neostigmine',
              isCorrect: isSubmittedExam ? false : null,
              rationale: isSubmittedExam ? 'Không hóa giải được phong bế sâu.' : null,
            },
            {
              ordinal: 2,
              optionLabel: 'B',
              optionText: 'Sugammadex 16 mg/kg IV',
              isCorrect: isSubmittedExam ? true : null,
              rationale: isSubmittedExam ? 'Hóa giải tức thì liều giải cứu.' : null,
            },
          ],
          attendingTip: isSubmittedExam ? 'Chuẩn bị đường thở phẫu thuật.' : null,
          keyLearningPoint: isSubmittedExam ? 'Sugammadex 16 mg/kg.' : null,
          keyLearningTermSpans: [],
          referenceSource: isSubmittedExam ? "Miller's Anesthesia, 9th ed., tr. 15" : null,
          caseContext: {
            caseRevisionId: 10,
            caseExternalId: 'CASE-1',
            scenarioBase: 'Bệnh nhân nữ 42 tuổi khởi mê chuỗi nhanh với Rocuronium.',
            stepOrdinal: ord,
            totalSteps: 2,
            stepNewInfo: ord === 1 ? 'Bước 1: SpO2 tụt còn 84%.' : 'Bước 2: Co giật sau phong bế.',
            previousStepItemOrdinal: ord === 2 ? 1 : null,
          },
          srs: isSubmittedExam
            ? {
                cardId: `qbank:1:CASE-0${ord}`,
                state: 'learning',
                stability: 2.1,
                difficulty: 5.2,
                scheduledDays: 1,
                dueEpochMs: 1_750_086_400_000,
                lastReviewEpochMs: 1_750_000_000_000,
                reps: 1,
                lapses: 0,
                isSuspended: false,
                lastLogId: `exam-log-${ord}`,
                currentRating: ord === 1 ? 'good' : 'again',
                ratingSource: 'auto',
                advisedRating: ord === 1 ? 'good' : 'again',
                advisedReasonCode: ord === 1 ? 'standard_correct' : 'unanswered',
                intervalPreviews: [
                  { rating: 1, scheduledDays: 0, dueEpochMs: 1_750_000_600_000, labelVi: '10 phút' },
                  { rating: 2, scheduledDays: 1, dueEpochMs: 1_750_086_400_000, labelVi: '1 ngày' },
                  { rating: 3, scheduledDays: 3, dueEpochMs: 1_750_259_200_000, labelVi: '3 ngày' },
                  { rating: 4, scheduledDays: 7, dueEpochMs: 1_750_604_800_000, labelVi: '7 ngày' },
                ],
              }
            : null,
          previousAttempt: null,
        };
      };

      return {
        session: {
          id: 'sess-exam-1',
          mode: 'exam',
          status,
          title: 'Exam · 2 câu',
          keepCaseOrder: true,
          totalItems: 2,
          currentItemOrdinal: activeOrdinal,
          timeLimitSeconds: 3,
          startedEpochMs: 1_750_000_000_000,
          deadlineEpochMs: 1_750_000_003_000,
          lastObservedEpochMs: isSubmittedExam ? 1_750_000_003_000 : 1_750_000_000_000,
          remainingMs,
          pausedEpochMs: null,
          submittedEpochMs: isSubmittedExam ? 1_750_000_003_000 : null,
          abandonedEpochMs: null,
          submissionReason: isSubmittedExam ? 'timeout' : null,
          answeredCount: isSubmittedExam ? 1 : 0,
          correctCount: isSubmittedExam ? 1 : 0,
          incorrectCount: 0,
          unansweredCount: isSubmittedExam ? 1 : 2,
          scorePercent: isSubmittedExam ? 50 : null,
          createdAtUtc: '2026-01-01T00:00:00Z',
          updatedAtUtc: '2026-01-01T00:00:00Z',
        },
        activeItem: buildExamItem(activeOrdinal as 1 | 2),
        navItems: [
          {
            sessionItemId: 201,
            itemOrdinal: 1,
            questionId: 201,
            externalId: 'CASE-01',
            isLocked: false,
            isFlagged: false,
            isSubmitted: step1Committed || isSubmittedExam,
            hasDraft: step1Committed,
            draftOptionOrdinal: step1Committed ? 2 : null,
            isCorrect: isSubmittedExam ? true : null,
            isUnanswered: isSubmittedExam ? false : null,
            caseStepOrdinal: 1,
            caseTotalSteps: 2,
          },
          {
            sessionItemId: 202,
            itemOrdinal: 2,
            questionId: 202,
            externalId: 'CASE-02',
            isLocked: step2Locked,
            isFlagged: false,
            isSubmitted: isSubmittedExam,
            hasDraft: false,
            draftOptionOrdinal: null,
            isCorrect: isSubmittedExam ? false : null,
            isUnanswered: isSubmittedExam ? true : null,
            caseStepOrdinal: 2,
            caseTotalSteps: 2,
          },
        ],
      };
    };

    const onFocusedModeChange = vi.fn();

    mockedApi.studyCreateSession.mockResolvedValueOnce(
      makeExamState({ status: 'inProgress', activeOrdinal: 1, step1Committed: false, remainingMs: 3000 }),
    );
    mockedApi.studyGetSessionState
      .mockResolvedValueOnce(
        makeExamState({ status: 'inProgress', activeOrdinal: 2, step1Committed: false, remainingMs: 3000 }),
      )
      .mockResolvedValueOnce(
        makeExamState({ status: 'inProgress', activeOrdinal: 1, step1Committed: false, remainingMs: 3000 }),
      )
      .mockResolvedValueOnce(
        makeExamState({ status: 'inProgress', activeOrdinal: 1, step1Committed: true, remainingMs: 2500 }),
      );
    mockedApi.studyLockExamCaseStep.mockResolvedValueOnce(
      makeExamState({ status: 'inProgress', activeOrdinal: 2, step1Committed: true, remainingMs: 2500 }),
    );
    mockedApi.studyObserveClock.mockResolvedValueOnce(
      makeExamState({ status: 'submitted', activeOrdinal: 1, step1Committed: true, remainingMs: null }),
    );

    await act(async () => {
      root!.render(<WorkbenchView onFocusedModeChange={onFocusedModeChange} />);
    });

    const examRadioBtn = container!.querySelector<HTMLInputElement>('input[name="study-mode"][value="exam"]')!;
    expect(examRadioBtn).toBeDefined();
    await act(async () => {
      examRadioBtn.click();
    });

    const startExamBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu thi thử'),
    ) as HTMLButtonElement;
    await act(async () => {
      startExamBtn.click();
    });

    // Strict Exam locks focus mode, hides H, Split PDF, Pause, FSRS, TermInspectorCard, MobileEvidenceSheet
    expect(onFocusedModeChange).toHaveBeenCalledWith(true);
    expect(
      Array.from(container!.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Manh mối'),
      ),
    ).toBeUndefined();
    expect(
      Array.from(container!.querySelectorAll('button')).find((b) =>
        b.getAttribute('aria-label') === 'Mở sách PDF',
      ),
    ).toBeUndefined();
    expect(
      Array.from(container!.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Tạm dừng'),
      ),
    ).toBeUndefined();
    expect(container!.querySelector('.fsrs-row')).toBeNull();
    expect(container!.querySelector('.bottom-sheet')).toBeNull();

    expect(container!.querySelector('.study-core, .study-verdict, .option-rationale, .term-link, .is-correct, .is-wrong')).toBeNull();
    expect(container!.textContent).not.toContain('Sugammadex 16 mg/kg.');
    // Shortcuts Ctrl+\, H, C must stay locked during Exam
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
    });
    expect(container!.querySelector('.split-pane')).toBeNull();
    expect(container!.querySelector('.inline-cloze-drawer')).toBeNull();

    // Navigate to locked step 2 -> shows locked notice
    const nav2 = Array.from(
      container!.querySelectorAll('[aria-label="Danh sách câu hỏi"] button'),
    ).find((b) => b.textContent?.trim() === '2') as HTMLButtonElement;
    await act(async () => {
      nav2.click();
    });
    expect(container!.textContent).toContain('Hoàn thành bước trước để mở bước này');
    expect(container!.querySelectorAll('.option-btn')).toHaveLength(0);

    // Jump back to step 1, pick option 2, click "Khóa bước và sang tiếp"
    const backBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Về bước đang mở'),
    ) as HTMLButtonElement;
    await act(async () => {
      backBtn.click();
    });

    const opt2 = container!.querySelectorAll('button.option-btn')[1] as HTMLButtonElement;
    await act(async () => {
      opt2.click();
    });

    const lockStepBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Khóa bước và sang tiếp'),
    ) as HTMLButtonElement;
    expect(lockStepBtn).toBeDefined();
    await act(async () => {
      lockStepBtn.click();
    });

    expect(mockedApi.studyLockExamCaseStep).toHaveBeenCalledWith('sess-exam-1', 1, 2);
    // Step 2 is now unlocked!
    expect(container!.textContent).toContain('Xuất hiện ngộ độc thuốc tê');

    // Navigate back to step 1 -> options must be disabled after committing step
    const nav1 = Array.from(
      container!.querySelectorAll('[aria-label="Danh sách câu hỏi"] button'),
    ).find((b) => b.textContent?.trim() === '1') as HTMLButtonElement;
    await act(async () => {
      nav1.click();
    });
    const step1Options = Array.from(
      container!.querySelectorAll('button.option-btn'),
    ) as HTMLButtonElement[];
    expect(step1Options.every((b) => b.disabled)).toBe(true);

    // Advance clock past deadline -> triggers studyObserveClock and unlocks Exam Review
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3100);
    });
    expect(mockedApi.studyObserveClock).toHaveBeenCalledWith('sess-exam-1');
    expect(onFocusedModeChange).toHaveBeenLastCalledWith(false);

    expect(container!.querySelector('.exam-results h2')?.textContent).toBe('Kết quả Thi thử');
    expect(container!.querySelector('.rate-btn, .option-btn')).toBeNull();
    await act(async () => container!.querySelector<HTMLButtonElement>('.exam-results .q-nav-item')!.click());
    // Chỉ khi mở câu đã nộp mới có lời giải, FSRS và PDF.
    expect(container!.textContent).toContain('Hóa giải tức thì liều giải cứu.');
    expect(container!.querySelectorAll('button.rate-btn')).toHaveLength(4);
    expect(
      Array.from(container!.querySelectorAll('button')).find((b) =>
        b.getAttribute('aria-label') === 'Mở sách PDF',
      ),
    ).toBeDefined();
  });

  it('guards_ime_telex_vni_composition_and_inline_cloze_inputs_from_shortcuts', async () => {
    mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false, 1));

    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    const startTutorBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    ) as HTMLButtonElement;
    await act(async () => {
      startTutorBtn.click();
    });

    // Simulate active IME composition (Telex/VNI)
    await act(async () => {
      window.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, bubbles: true }));
    });
    expect(mockedApi.studyUpdateItemDraft).not.toHaveBeenCalled();
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    expect(container!.querySelectorAll('mark.clue-mark')).toHaveLength(0);
    expect(container!.querySelector('.inline-cloze-drawer')).toBeNull();
    expect(container!.querySelector('.split-pane')).toBeNull();

    // Also reject keyCode 229 / isComposing: true even without compositionstart
    await act(async () => {
      window.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'h', isComposing: true, bubbles: true }),
      );
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'c', isComposing: true, bubbles: true }),
      );
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
      );
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '1', keyCode: 229, bubbles: true }),
      );
    });
    expect(mockedApi.studyUpdateItemDraft).not.toHaveBeenCalled();
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    expect(container!.querySelectorAll('mark.clue-mark')).toHaveLength(0);
    expect(container!.querySelector('.inline-cloze-drawer')).toBeNull();

    // Press 'c' normally to open InlineClozeDrawer, then focus its input & textarea -> shortcuts must NOT trigger
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
    });
    const drawer = container!.querySelector('.inline-cloze-drawer') as HTMLElement;
    expect(drawer).not.toBeNull();
    const drawerInput = drawer.querySelector('input') as HTMLInputElement | null;
    if (drawerInput) {
      drawerInput.focus();
      await act(async () => {
        drawerInput.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
        drawerInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
        drawerInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
        drawerInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
    }
    const textarea = drawer.querySelector('textarea') as HTMLTextAreaElement;
    textarea.focus();

    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(mockedApi.studyUpdateItemDraft).not.toHaveBeenCalled();
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    expect(container!.querySelectorAll('mark.clue-mark')).toHaveLength(0);
  });

  it('phím bấm trong khung tạo thẻ không nộp câu, không chọn đáp án và không bật phím tắt của Bàn học', async () => {
    const state = makeTutorState(false, 1);
    mockedApi.studyGetSessionState.mockResolvedValue(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
    await act(async () => container!.querySelector<HTMLButtonElement>('.option-btn')!.click());
    expect(container!.querySelector('.option-btn[aria-checked="true"]')).toBeTruthy();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true })); });
    const drawer = container!.querySelector<HTMLElement>('.inline-cloze-drawer')!;
    const press = async (key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      await act(async () => { document.activeElement!.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    const chip = drawer.querySelector<HTMLButtonElement>('.cloze-tap-tokens button')!;
    chip.focus();
    await act(async () => chip.click());
    // Bật chỗ trống không làm tiêu điểm rơi ra ngoài khung.
    expect(document.activeElement).toBe(chip);
    mockedApi.studyUpdateItemDraft.mockClear();

    const save = [...drawer.querySelectorAll('button')].find((b) => b.textContent === 'Lưu vào FSRS')!;
    save.focus();
    await act(async () => save.click());
    expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(1);
    expect(drawer.textContent).toContain('Đã lưu ✓');
    expect(drawer.contains(document.activeElement)).toBe(true);
    for (const key of ['Enter', '1', '2', '3', '4', 'a', 'b', 'c', 'd', 'e', 'h', ' ']) {
      expect(await press(key), `phím ${key}`).toBe(false);
    }
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    expect(mockedApi.studyUpdateItemDraft).not.toHaveBeenCalled();
    expect(container!.querySelectorAll('mark.clue-mark')).toHaveLength(0);
    expect(drawer.textContent).toContain('Đã lưu ✓');
  });

  it('wires_create_cloze_into_LibraryView_and_TermInspectorCard', async () => {
    await act(async () => {
      root!.render(
        <LibraryView
          jumpTarget={{
            bookId: BOOK_MILLER.id,
            pageIndex: 14,
            seq: 1,
          }}
        />,
      );
    });

    const hlPin = container!.querySelector('[data-highlight-pin="hl-dantrolene-1"]') as HTMLButtonElement;
    expect(hlPin).not.toBeNull();
    await act(async () => {
      hlPin.click();
    });

    const createClozeBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tạo thẻ Cloze'),
    ) as HTMLButtonElement;
    expect(createClozeBtn).toBeDefined();
    await act(async () => {
      createClozeBtn.click();
    });
    expect(container!.querySelector('.inline-cloze-drawer')).not.toBeNull();

    const onCreateFlashcardFromTerm = vi.fn();
    await act(async () => {
      root!.render(
        <TermInspectorCard
          term="dantrolene"
          items={[
            {
              sourceKind: 'highlightTag',
              sourceId: 'hl-dantrolene-1',
              bookId: BOOK_MILLER.id,
              bookTitle: BOOK_MILLER.title,
              pageIndex: 14,
              highlightId: 'hl-dantrolene-1',
              quoteText: 'Liều nạp Dantrolene 2,5 mg/kg.',
              noteText: '',
              extraContext: null,
              updatedMs: 1000,
            },
          ]}
          onOpenEvidence={vi.fn()}
          onCreateFlashcardFromTerm={onCreateFlashcardFromTerm}
        />,
      );
    });

    const createFromTermBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tạo Flashcard'),
    ) as HTMLButtonElement;
    expect(createFromTermBtn).toBeDefined();
    await act(async () => {
      createFromTermBtn.click();
    });
    expect(onCreateFlashcardFromTerm).toHaveBeenCalledWith(
      'dantrolene',
      expect.objectContaining({ sourceId: 'hl-dantrolene-1' }),
    );
  });

  it('supports_splitter_drag_clamping_quick_preview_and_mobile_evidence_sheet', async () => {
    setViewportDesktop(true);
    mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(true, 1));

    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    const startTutorBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    ) as HTMLButtonElement;
    await act(async () => {
      startTutorBtn.click();
    });

    // Open Split PDF via Ctrl+\ and clamp to the measured reader minimum
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, bubbles: true }));
    });
    const splitHost = container!.querySelector('.split-host') as HTMLElement;
    const splitter = container!.querySelector('.splitter') as HTMLElement;
    expect(splitHost).not.toBeNull();
    expect(splitter).not.toBeNull();

    vi.spyOn(splitHost, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 1280,
      bottom: 600,
      width: 1280,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    await act(async () => { window.dispatchEvent(new Event('resize')); });
    await act(async () => {
      splitter.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 500 }));
    });
    await act(async () => {
      window.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 990 }));
    });
    await act(async () => {
      window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 990 }));
    });
    expect((container!.querySelector('.desk-pane') as HTMLElement).style.width).toBe('808px');
    expect((container!.querySelector('.split-pane') as HTMLElement).style.width).toBe('460px');

    const arrow = async (key: string, code = 0) => act(async () => {
      splitter.dispatchEvent(new KeyboardEvent('keydown', { key, keyCode: code, bubbles: true }));
    });
    await arrow('Home');
    expect(splitter.getAttribute('aria-valuenow')).toBe('440');
    await arrow('End', 229);
    expect(splitter.getAttribute('aria-valuenow')).toBe('440');
    await arrow('ArrowRight');
    expect(splitter.getAttribute('aria-valuenow')).toBe('456');
    await act(async () => container!.querySelector<HTMLButtonElement>('[aria-label="Đổi bên"]')!.click());
    await arrow('ArrowLeft');
    expect(splitter.getAttribute('aria-valuenow')).toBe('472');
    await arrow('End');
    expect(splitter.getAttribute('aria-valuenow')).toBe('808');

    // Re-mount on Mobile viewport and open citation inside the Bottom Evidence Sheet
    setViewportDesktop(false);
    mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(true, 1));
    await act(async () => {
      root!.render(<WorkbenchView key="mobile-wb" />);
    });
    const mobStartTutorBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    ) as HTMLButtonElement;
    await act(async () => {
      mobStartTutorBtn.click();
    });

    const citationBtn = container!.querySelector(
      'button[data-testid="workbench-citation-btn"]',
    ) as HTMLButtonElement;
    expect(citationBtn).not.toBeNull();
    let resolve!: () => void;
    mockedApi.knowledgeResolveCitation.mockImplementationOnce(() => new Promise(done => {
      resolve = () => done({
        bookId: BOOK_MILLER.id, bookTitle: BOOK_MILLER.title, pageIndex: 14,
        printedPage: '15', confidence: 'exact',
      });
    }));
    await act(async () => { citationBtn.click(); });
    expect(document.activeElement).toBe(citationBtn);
    expect(citationBtn.getAttribute('aria-busy')).toBe('true');
    await act(async () => { citationBtn.click(); });
    expect(mockedApi.knowledgeResolveCitation).toHaveBeenCalledTimes(1);
    await act(async () => { resolve(); });
    const sheet = container!.querySelector<HTMLDialogElement>('dialog.evidence-sheet')!;
    expect(sheet.open).toBe(true);
    expect(sheet.querySelector('.oc-create, [data-testid=pdf-undo-btn]')).toBeNull();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Đóng khung bằng chứng PDF');
    await act(async () => {
      sheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true }));
    });
    expect(sheet.open).toBe(true);
    const imageEditor = document.createElement('dialog');
    sheet.appendChild(imageEditor);
    imageEditor.open = true;
    await act(async () => {
      imageEditor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      imageEditor.dispatchEvent(new Event('cancel', { cancelable: true, bubbles: true }));
    });
    expect(sheet.open).toBe(true);
    imageEditor.remove();
    expect(container!.querySelector('.bottom-sheet.is-open')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229 }));
    });
    expect(container!.querySelector('.inline-cloze-drawer')).toBeNull();
    expect(container!.querySelector('.evidence-sheet.is-open')).not.toBeNull();
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-label="Đóng khung bằng chứng PDF"]')!.click();
    });
    expect(sheet.open).toBe(false);
    expect(document.activeElement).toBe(citationBtn);
    expect(container!.querySelector('.evidence-sheet.is-open')).toBeNull();

    // Quick QBank Preview fallback renders cleanly when selectedQuestionId is passed
    mockedApi.qbankListPreviewQuestions.mockResolvedValueOnce([
      {
        questionId: 301,
        externalId: 'QB-301',
        moduleName: 'Dược lý Gây mê',
        lessonName: 'Thuốc tê',
        stemExcerpt: 'Điều trị ngộ độc thuốc tê toàn thân.',
        referenceSource: "Miller's Anesthesia, 9th ed., tr. 15",
        hasSvg: false,
      },
    ]);
    mockedApi.qbankGetPreviewQuestion.mockResolvedValueOnce({
      questionId: 301,
      revisionId: 3001,
      externalId: 'QB-301',
      moduleName: 'Dược lý Gây mê',
      lessonName: 'Thuốc tê',
      difficulty: 2,
      stem: 'Điều trị ngộ độc thuốc tê toàn thân.',
      stemTermSpans: [],
      options: [
        {
          ordinal: 1,
          optionLabel: 'A',
          optionText: 'Lipid Emulsion 20%',
          isCorrect: true,
          rationale: 'Nhũ dịch lipid kéo thuốc tê ra khỏi mô đích.',
        },
      ],
      attendingTip: 'Tránh Vasopressin.',
      keyLearningPoint: 'Bolus Lipid Emulsion 20% 1,5 mL/kg.',
      keyLearningTermSpans: [],
      referenceSource: "Miller's Anesthesia, 9th ed., tr. 15",
      media: [],
    });

    const previewJump = vi.fn();
    await act(async () => {
      root!.render(<WorkbenchView selectedQuestionId={301} onJumpToLibrary={previewJump} />);
    });
    expect(container!.textContent).toContain('QB-301');
    expect(container!.textContent).toContain('Điều trị ngộ độc thuốc tê toàn thân.');
    const check = [...container!.querySelectorAll('button')].find(b => b.textContent?.includes('Kiểm tra'))!;
    await act(async () => check.click());
    await act(async () => container!.querySelector<HTMLButtonElement>('[data-testid="workbench-citation-btn"]')!.click());
    const libraryButton = [...container!.querySelectorAll<HTMLButtonElement>('dialog.evidence-sheet button')]
      .find(b => b.textContent?.trim() === 'Thư viện')!;
    await act(async () => libraryButton.click());
    expect(previewJump).toHaveBeenCalledWith(BOOK_MILLER.id, 14, null, {
      kind: 'preview', questionId: 301, externalId: 'QB-301',
    });
  });

  it('keeps_saved_confirmation_in_LibraryView_when_statusMessage_updates_on_save', async () => {
    await act(async () => {
      root!.render(
        <LibraryView
          jumpTarget={{
            bookId: BOOK_MILLER.id,
            pageIndex: 14,
            seq: 1,
          }}
        />,
      );
    });

    const hlPin = container!.querySelector('[data-highlight-pin="hl-dantrolene-1"]') as HTMLButtonElement;
    await act(async () => {
      hlPin.click();
    });

    const createClozeBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tạo thẻ Cloze'),
    ) as HTMLButtonElement;
    await act(async () => {
      createClozeBtn.click();
    });

    const drawer = container!.querySelector('.inline-cloze-drawer') as HTMLElement;
    const textarea = drawer.querySelector('textarea') as HTMLTextAreaElement;
    const start = textarea.value.indexOf('Dantrolene');
    textarea.setSelectionRange(start, start + 'Dantrolene'.length);

    const wrapBtn = Array.from(drawer.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bọc {{c1::...}}'),
    ) as HTMLButtonElement;
    await act(async () => {
      wrapBtn.click();
    });

    const saveBtn = Array.from(drawer.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu vào FSRS'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });

    // LibraryView updates statusMessage on save -> re-renders, must NOT wipe savedCard
    expect(container!.textContent).toContain('Đã tạo thẻ Cloze vào Bộ thẻ mặc định.');
    expect(drawer.textContent).toContain('Đã lưu ✓·Tạo thẻ khác');
    const cleared = (drawer.querySelector('textarea') as HTMLTextAreaElement).value;
    expect(cleared).toContain('Dantrolene');
    expect(cleared).not.toContain('{{c1::');
  });

  it('accumulates_active_focus_ms_across_unsubmitted_item_revisits_and_clamps_correctly', async () => {
    vi.useFakeTimers();

    mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false, 1));
    mockedApi.studyGetSessionState
      .mockResolvedValueOnce(makeTutorState(false, 2))
      .mockResolvedValueOnce(makeTutorState(false, 1));
    mockedApi.studySubmitTutorItem.mockResolvedValueOnce(makeTutorState(true, 1));

    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    const startTutorBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    ) as HTMLButtonElement;
    await act(async () => {
      startTutorBtn.click();
    });

    // Visit item 1 for 2000ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });

    // Jump to item 2 and spend 1500ms
    const nav2 = Array.from(
      container!.querySelectorAll('[aria-label="Danh sách câu hỏi"] button'),
    ).find((b) => b.textContent?.trim() === '2') as HTMLButtonElement;
    await act(async () => {
      nav2.click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });

    // Revisit unsubmitted item 1 and spend another 1200ms
    const nav1 = Array.from(
      container!.querySelectorAll('[aria-label="Danh sách câu hỏi"] button'),
    ).find((b) => b.textContent?.trim() === '1') as HTMLButtonElement;
    await act(async () => {
      nav1.click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1200);
    });

    // Pick option 1 and submit -> accumulated focus must include prior 2000ms + current 1200ms
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledTimes(1);
    const submittedFocusMs = mockedApi.studySubmitTutorItem.mock.calls[0][3];
    expect(submittedFocusMs).toBeGreaterThanOrEqual(3100);
    expect(submittedFocusMs).toBeLessThanOrEqual(300_000);

    // Also verify Exam mode accumulates per-item focusMap across revisits on Finish
    const examState1: StudySessionStateDto = {
      ...makeTutorState(false, 1),
      session: {
        ...makeTutorState(false, 1).session,
        id: 'sess-exam-focus',
        mode: 'exam',
        timeLimitSeconds: 600,
        remainingMs: 600_000,
      },
    };
    const examState2: StudySessionStateDto = {
      ...examState1,
      session: { ...examState1.session, currentItemOrdinal: 2 },
      activeItem: makeTutorItem(false, 2),
    };
    const examSubmitted: StudySessionStateDto = {
      ...examState1,
      session: { ...examState1.session, status: 'submitted', remainingMs: null },
    };

    mockedApi.studyCreateSession.mockResolvedValueOnce(examState1);
    mockedApi.studyGetSessionState
      .mockResolvedValueOnce(examState2)
      .mockResolvedValueOnce(examState1);
    mockedApi.studyFinishOrAbandonSession.mockResolvedValueOnce(examSubmitted);

    const setupBtn = Array.from(container!.querySelectorAll('.workbench-subbar button')).find((b) =>
      b.textContent?.includes('Thiết lập'),
    ) as HTMLButtonElement;
    await act(async () => {
      setupBtn.click();
    });
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());

    const examModeBtn = container!.querySelector<HTMLInputElement>('input[name="study-mode"][value="exam"]')!;
    await act(async () => {
      examModeBtn.click();
    });
    const startExamBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu thi thử'),
    ) as HTMLButtonElement;
    await act(async () => {
      startExamBtn.click();
    });

    // Item 1: 2000ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    const examNav2 = Array.from(
      container!.querySelectorAll('[aria-label="Danh sách câu hỏi"] button'),
    ).find((b) => b.textContent?.trim() === '2') as HTMLButtonElement;
    await act(async () => {
      examNav2.click();
    });
    // Item 2: 1500ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    const examNav1 = Array.from(
      container!.querySelectorAll('[aria-label="Danh sách câu hỏi"] button'),
    ).find((b) => b.textContent?.trim() === '1') as HTMLButtonElement;
    await act(async () => {
      examNav1.click();
    });
    // Item 1 revisit: 1000ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    const finishExamBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nộp bài thi'),
    ) as HTMLButtonElement;
    await act(async () => {
      mockedApi.studyGetSessionState.mockResolvedValue(examState1);
      finishExamBtn.click();
    });
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());

    expect(mockedApi.studyFinishOrAbandonSession).toHaveBeenCalledTimes(1);
    const focusMap = mockedApi.studyFinishOrAbandonSession.mock.calls[0][2] as Record<
      number,
      number
    >;
    expect(focusMap[1]).toBeGreaterThanOrEqual(2900);
    expect(focusMap[2]).toBeGreaterThanOrEqual(1400);
  });

  it('opens_modal_in_narrow_host_and_dismisses_mobile_term_popover_on_create_flashcard', async () => {
    // Nguồn hiện trong hộp thoại, không xếp cuối bài dài.
    setViewportWidth(900);
    mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false, 1));

    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    const startTutorBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    ) as HTMLButtonElement;
    await act(async () => {
      startTutorBtn.click();
    });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '\\', ctrlKey: true, bubbles: true }));
    });

    const deskPane = container!.querySelector('.desk-pane') as HTMLElement;
    const splitPane = container!.querySelector('.split-pane') as HTMLElement;
    expect(splitPane).not.toBeNull();
    expect(deskPane.style.width).toBe('100%');
    expect(splitPane.matches('dialog.source-sheet[open]')).toBe(true);
    expect(document.activeElement).toBe(splitPane.querySelector('[data-initial-focus]'));
    const host = container!.querySelector<HTMLElement>('.split-host')!;
    const resize = async (width: number) => {
      Object.defineProperty(host, 'clientWidth', { configurable: true, value: width });
      await act(async () => { window.dispatchEvent(new Event('resize')); });
    };
    await resize(912);
    expect(container!.querySelector('.split-pane')).toBe(splitPane);
    expect(deskPane.style.width).toBe('440px');
    expect(splitPane.style.width).toBe('460px');
    expect(container!.querySelector('.splitter')).toBeNull();
    await resize(1216);
    expect(container!.querySelector('.splitter')).not.toBeNull();
    await resize(911);
    expect(splitPane.matches('dialog.source-sheet[open]')).toBe(true);
    expect(deskPane.style.width).toBe('100%');
    expect(container!.querySelector('.splitter')).toBeNull();

    // 2. Mobile (< 768px): clicking "Tạo Flashcard" inside mobile-term-popover dismisses popover
    setViewportWidth(390);
    mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false, 1));

    await act(async () => {
      root!.render(<WorkbenchView key="mobile-popover-test" />);
    });

    const mobStartBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    ) as HTMLButtonElement;
    await act(async () => {
      mobStartBtn.click();
    });

    const termBtn = container!.querySelector('button.term-link') as HTMLButtonElement;
    await act(async () => {
      termBtn.click();
    });

    const popover = container!.querySelector('[data-testid="mobile-term-popover"]') as HTMLElement;
    expect(popover).not.toBeNull();
    expect(popover.classList.contains('mobile-term-popover')).toBe(true);
    expect(popover.getAttribute('style')).toBeNull();

    const createFlashcardBtn = Array.from(popover.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tạo Flashcard'),
    ) as HTMLButtonElement;
    expect(createFlashcardBtn).toBeDefined();
    await act(async () => {
      createFlashcardBtn.click();
    });

    expect(container!.querySelector('[data-testid="mobile-term-popover"]')).toBeNull();
    expect(container!.querySelector('.inline-cloze-drawer')).not.toBeNull();
  });

  it('enforces_48dp_mobile_tap_targets_in_StudySetupPanel', async () => {
    setViewportWidth(390);

    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    // Click module filter button so "Bỏ chọn (1)" appears
    const modBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Cấp cứu Gây mê'),
    ) as HTMLButtonElement;
    await act(async () => {
      modBtn.click();
    });

    const clearModulesBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bỏ chọn (1)'),
    ) as HTMLButtonElement;
    expect(clearModulesBtn).toBeDefined();
    expect(clearModulesBtn.className).toContain('min-h-touch');
    expect(clearModulesBtn.className).toContain('min-w-12');

    const labels = Array.from(container!.querySelectorAll('label'));
    const keepCaseLabel = labels.find((l) =>
      l.textContent?.includes('Giữ liền mạch ca lâm sàng tuần tự'),
    ) as HTMLLabelElement;
    const shuffleLabel = labels.find((l) => l.textContent?.includes('Trộn thứ tự')) as HTMLLabelElement;
    expect(keepCaseLabel.className).toContain('min-h-touch');
    expect(keepCaseLabel.className).toContain('min-w-12');
    expect(shuffleLabel.className).toContain('min-h-touch');
    expect(shuffleLabel.className).toContain('min-w-12');
  });

  it('clears_selectedQuestionId_when_exiting_quickPreview_to_setup', async () => {
    const onSelectQuestionId = vi.fn();

    await act(async () => {
      root!.render(
        <WorkbenchView selectedQuestionId={101} onSelectQuestionId={onSelectQuestionId} />,
      );
    });

    const backToSetupBtn = Array.from(
      container!.querySelectorAll('.workbench-subbar button'),
    ).find((b) => b.textContent?.includes('Thiết lập')) as HTMLButtonElement;
    expect(backToSetupBtn).toBeDefined();

    await act(async () => {
      backToSetupBtn.click();
    });

    expect(onSelectQuestionId).toHaveBeenCalledWith(null);
  });

  it('blocks_selectedQuestionId_redirect_hides_setup_button_in_exam_and_suppresses_shortcuts_under_dialog_open', async () => {
    const onSelectQuestionId = vi.fn();
    const examInProgress: StudySessionStateDto = {
      ...makeTutorState(false, 1),
      session: {
        ...makeTutorState(false, 1).session,
        id: 'sess-exam-guard',
        mode: 'exam',
        status: 'inProgress',
        timeLimitSeconds: 600,
        remainingMs: 600_000,
      },
      activeItem: {
        ...makeTutorItem(false, 1),
        keyInfoPhrases: [],
        stemTermSpans: [],
        srs: null,
      },
    };
    const examSubmitted: StudySessionStateDto = {
      ...examInProgress,
      session: {
        ...examInProgress.session,
        status: 'submitted',
        remainingMs: null,
      },
    };

    mockedApi.studyCreateSession.mockResolvedValueOnce(examInProgress);
    mockedApi.studyFinishOrAbandonSession.mockResolvedValueOnce(examSubmitted);

    await act(async () => {
      root!.render(
        <WorkbenchView selectedQuestionId={null} onSelectQuestionId={onSelectQuestionId} />,
      );
    });

    const examRadioBtn = container!.querySelector<HTMLInputElement>('input[name="study-mode"][value="exam"]')!;
    await act(async () => {
      examRadioBtn.click();
    });
    const startExamBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu thi thử'),
    ) as HTMLButtonElement;
    await act(async () => {
      startExamBtn.click();
    });

    // "Thiết lập" button must be hidden during active Strict Exam
    expect(
      Array.from(container!.querySelectorAll('.workbench-subbar button')).find((b) =>
        b.textContent?.includes('Thiết lập'),
      ),
    ).toBeUndefined();

    // Injecting selectedQuestionId during active Exam must NOT open quickPreview and must clear it
    await act(async () => {
      root!.render(
        <WorkbenchView selectedQuestionId={101} onSelectQuestionId={onSelectQuestionId} />,
      );
    });
    expect(onSelectQuestionId).toHaveBeenCalledWith(null);
    expect(container!.querySelectorAll('.option-btn')).toHaveLength(4);

    // Mount an external <dialog open> -> keyboard shortcuts (1..4, H) must be suppressed
    const externalDialog = document.createElement('dialog');
    externalDialog.setAttribute('open', '');
    const dialogBtn = document.createElement('button');
    dialogBtn.textContent = 'Dialog Action';
    externalDialog.appendChild(dialogBtn);
    document.body.appendChild(externalDialog);
    dialogBtn.focus();

    try {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
      });
      expect(mockedApi.studyUpdateItemDraft).not.toHaveBeenCalled();
    } finally {
      externalDialog.remove();
    }

    // Re-render with cleared selectedQuestionId and finish Exam -> stays on Exam Review without redirecting
    await act(async () => {
      root!.render(
        <WorkbenchView selectedQuestionId={null} onSelectQuestionId={onSelectQuestionId} />,
      );
    });
    const finishBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nộp bài thi'),
    ) as HTMLButtonElement;
    await act(async () => {
      mockedApi.studyGetSessionState.mockResolvedValue(examInProgress);
      finishBtn.click();
    });
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());

    expect(container!.querySelector('.exam-results header button')?.textContent).toContain('Về Thiết lập');
    expect(container!.textContent).toContain('Kết quả Thi thử');
    expect(container!.querySelector('.workbench-action-bar')).toBeNull();
  });

  it('auto_opens_option_a_explanation_pane_splits_lech_nguon_supports_strikeout_and_keeps_setup_checklist', async () => {
    setViewportDesktop(true);
    mockedApi.qbankGetFilterCatalog.mockResolvedValueOnce({
      ...FILTER_CATALOG,
      totalQuestions: 6741,
      unansweredCount: 6741,
    });

    const baseItem1 = makeTutorItem(false, 1);
    const submittedItem1: StudySessionItemDetailDto = {
      ...makeTutorItem(true, 1),
      keyLearningPoint:
        'Nội dung nền ESPEN 2021. [LệchNguồn] Theo cập nhật GLIM, albumin phản ánh viêm cấp.',
      keyLearningTermSpans: [],
    };
    mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false, 1));
    mockedApi.studySubmitTutorItem.mockResolvedValueOnce({
      ...makeTutorState(true, 1),
      activeItem: submittedItem1,
    });
    mockedApi.studyGetSessionState.mockResolvedValueOnce(makeTutorState(false, 2));

    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    // Setup panel formats Vietnamese count (6.741) and renders structured module checklist rows
    expect(container!.textContent).toContain('6.741');
    const modRow = container!.querySelector('.setup-module-grid .setup-module-row') as HTMLButtonElement;
    expect(modRow).not.toBeNull();
    expect(modRow.getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      modRow.click();
    });
    expect(modRow.getAttribute('aria-pressed')).toBe('true');

    const startTutorBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    ) as HTMLButtonElement;
    await act(async () => {
      startTutorBtn.click();
    });

    // Unsubmitted question keeps right split pane closed and offers bottom Kiểm tra
    expect(container!.querySelector('.split-pane')).toBeNull();
    expect(container!.querySelector('.workbench-action-bar')?.textContent).toContain('Kiểm tra');

    // Right-click option B toggles .is-struck; clicking it clears .is-struck
    const optButtons = Array.from(container!.querySelectorAll('.desk-pane button.option-btn')) as HTMLButtonElement[];
    expect(optButtons).toHaveLength(4);
    expect(optButtons[0].querySelector('.option-badge')?.textContent).toBe('A');
    expect(optButtons[1].querySelector('.option-badge')?.textContent).toBe('B');

    await act(async () => {
      optButtons[1].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    expect(optButtons[1].classList.contains('is-struck')).toBe(true);

    await act(async () => {
      optButtons[1].click();
    });
    expect(optButtons[1].classList.contains('is-struck')).toBe(false);
    expect(optButtons[1].classList.contains('is-selected')).toBe(true);

    // #523 · Nút anh em Gạch bỏ 1 chạm (48dp) độc lập khỏi .option-btn (giữ chuẩn WCAG 2.5.3 #470)
    const strikeButtons = Array.from(container!.querySelectorAll('.desk-pane button.option-strike-btn')) as HTMLButtonElement[];
    expect(strikeButtons).toHaveLength(4);
    expect(optButtons[0].querySelector('.option-strike-btn')).toBeNull();
    expect(strikeButtons[0].className).toContain('min-h-touch');
    expect(strikeButtons[2].getAttribute('aria-pressed')).toBe('false');
    await act(async () => {
      strikeButtons[2].click();
    });
    expect(strikeButtons[2].getAttribute('aria-pressed')).toBe('true');
    expect(optButtons[2].classList.contains('is-struck')).toBe(true);
    expect(optButtons[2].getAttribute('aria-label')).toMatch(/^C .+ \(đã gạch bỏ\)$/);
    // Khi đang soạn bộ gõ Telex/VNI (isComposing / keyCode 229), phím tắt số không đổi đáp án đã chọn
    await act(async () => {
      const compEv = new KeyboardEvent('keydown', { key: '3', bubbles: true, cancelable: true });
      Object.defineProperty(compEv, 'isComposing', { value: true });
      window.dispatchEvent(compEv);
      const ime229 = new KeyboardEvent('keydown', { key: '3', bubbles: true, cancelable: true });
      Object.defineProperty(ime229, 'keyCode', { value: 229 });
      window.dispatchEvent(ime229);
    });
    expect(optButtons[1].classList.contains('is-selected')).toBe(true);
    await act(async () => {
      strikeButtons[2].click();
    });
    expect(strikeButtons[2].getAttribute('aria-pressed')).toBe('false');
    expect(optButtons[2].classList.contains('is-struck')).toBe(false);
    expect(optButtons[2].getAttribute('aria-label')).toMatch(/^C /);

    // Gạch bỏ phương án B đang được chọn (giữ nhất quán trạng thái DOM)
    await act(async () => {
      strikeButtons[1].click();
    });
    expect(strikeButtons[1].getAttribute('aria-pressed')).toBe('true');
    expect(optButtons[1].getAttribute('aria-label')).toMatch(/^B .+ \(đã gạch bỏ\)$/);
    await act(async () => {
      strikeButtons[1].click();
    });
    expect(strikeButtons[1].getAttribute('aria-pressed')).toBe('false');

    // Pick option A and submit -> inline PO06 verdict, rationales A-D, Điểm cốt lõi, Lệch nguồn; split pane stays closed
    await act(async () => {
      optButtons[0].click();
    });
    const submitBtn = Array.from(
      container!.querySelectorAll('.workbench-action-bar button'),
    ).find((b) => b.textContent?.includes('Kiểm tra')) as HTMLButtonElement;
    await act(async () => {
      submitBtn.click();
    });

    // Sau khi chấm, ẩn toàn bộ nút anh em Gạch bỏ
    expect(container!.querySelectorAll('.desk-pane button.option-strike-btn')).toHaveLength(0);

    expect(container!.querySelector('.split-pane')).toBeNull();
    expect(container!.querySelector('[data-testid="study-verdict"]')?.textContent).toContain('Đúng rồi');
    expect(container!.querySelector('.study-core')?.textContent).toContain('Điểm cốt lõi');
    expect(container!.querySelector('.explain-discrepancy')?.textContent).toContain('Lệch nguồn:');
    expect(container!.querySelectorAll('.option-rationale')).toHaveLength(4);
    expect(container!.querySelector('button.citation-card-btn')).not.toBeNull();
    // Bottom dock shows FSRS-5 and Câu tiếp, and hides Kiểm tra
    const actionBar = container!.querySelector('.workbench-action-bar') as HTMLElement;
    expect(actionBar.querySelectorAll('button.rate-btn')).toHaveLength(4);
    expect(actionBar.textContent).toContain('Câu tiếp');
    expect(actionBar.textContent).not.toContain('Kiểm tra');

    // Moving to unsubmitted item 2 keeps split pane closed
    const nextBtn = Array.from(actionBar.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Câu tiếp'),
    ) as HTMLButtonElement;
    await act(async () => {
      nextBtn.click();
    });
    expect(container!.querySelector('.split-pane')).toBeNull();
    expect(baseItem1.stem).toBe(TUTOR_STEM);
  });

  it('splits multi-source citations outside parentheses and resolves each source individually', async () => {
    setViewportDesktop(true);
    const multiRef =
      "De Moraes FM et al. (Neurocrit Care 2022;37(1):219-227); Miller's Anesthesia 10th Ed, Ch. 80: Neurocritical Care (book pp. 2570-2595.e8); Oxford Handbook of Anaesthesia 5th Ed, Ch. 21 (pp. 557-588, PDF 578-609)";
    const revealedItem: StudySessionItemDetailDto = {
      ...makeTutorItem(true, 1),
      referenceSource: multiRef,
    };
    mockedApi.studyCreateSession.mockResolvedValueOnce({
      ...makeTutorState(true, 1),
      activeItem: revealedItem,
    });
    mockedApi.knowledgeResolveCitation.mockResolvedValueOnce({
      bookId: BOOK_MILLER.id,
      bookTitle: BOOK_MILLER.title,
      pageIndex: 2569,
      printedPage: '2570',
      confidence: 'exact',
    });

    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    const startTutorBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    ) as HTMLButtonElement;
    await act(async () => {
      startTutorBtn.click();
    });

    const citationButtons = Array.from(
      container!.querySelectorAll('button[data-testid="workbench-citation-btn"]'),
    ) as HTMLButtonElement[];
    expect(citationButtons).toHaveLength(3);
    expect(citationButtons[0].textContent).toBe(
      'De Moraes FM et al. (Neurocrit Care 2022;37(1):219-227)',
    );
    expect(citationButtons[1].textContent).toBe(
      "Miller's Anesthesia 10th Ed, Ch. 80: Neurocritical Care (book pp. 2570-2595.e8)",
    );
    expect(container!.textContent).toContain('Nguồn tham khảo (3)');

    await act(async () => {
      citationButtons[1].click();
    });

    expect(mockedApi.knowledgeResolveCitation).toHaveBeenCalledTimes(1);
    expect(mockedApi.knowledgeResolveCitation).toHaveBeenCalledWith(
      "Miller's Anesthesia 10th Ed, Ch. 80: Neurocritical Care (book pp. 2570-2595.e8)",
    );
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledWith(BOOK_MILLER.id);
  });

  it('áp dụng mẫu thi theo tham số, lưu và xóa mẫu riêng', async () => {
    window.localStorage.clear();

    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    const category = container!.querySelector('[aria-label="Phân loại mẫu đề"]')!;
    expect(category.querySelector<HTMLInputElement>('input:checked')?.value).toBe('tutor');
    await act(async () => { category.querySelector<HTMLInputElement>('input[value="exam"]')!.click(); });
    expect(category.querySelector<HTMLInputElement>('input:checked')?.value).toBe('exam');
    expect(container!.querySelector('.setup-launch-summary')?.textContent).toContain('Lưu kết quả · 15 phút');

    const examPreset = container!.querySelector(
      '[data-testid="study-preset-exam-hmu-nt"]',
    ) as HTMLButtonElement;
    expect(examPreset).not.toBeNull();
    await act(async () => {
      examPreset.click();
    });

    const examLaunchBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu thi thử'),
    ) as HTMLButtonElement;
    expect(examLaunchBtn).toBeDefined();
    expect(container!.querySelector('.setup-summary')?.textContent).toContain('Tất cả 1 chuyên đề');
    expect(container!.textContent).toContain('Độ khó 3, 4, 5 · 100 câu');

    await act(async () => {
      examLaunchBtn.click();
    });
    expect(mockedApi.studyCreateSession).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'exam',
        title: '90 phút · Độ khó 3–5',
        questionLimit: 100,
        difficulties: [3, 4, 5],
        timeLimitSeconds: 5400,
        keepCaseOrder: true,
        shuffle: true,
      }),
    );

    // Quay lại thiết lập để lưu rồi xóa mẫu riêng.
    mockedApi.studyListSessions.mockResolvedValueOnce([]);
    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    const openSavePresetBtn = container!.querySelector(
      '[data-testid="save-custom-preset-btn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      openSavePresetBtn.click();
    });

    const presetNameInput = container!.querySelector(
      'input[aria-label="Tên mẫu đề tự lưu"]',
    ) as HTMLInputElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(presetNameInput, 'Đề riêng Y Huế');
      presetNameInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const confirmSaveBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Lưu mẫu',
    ) as HTMLButtonElement;
    await act(async () => {
      confirmSaveBtn.click();
    });

    expect(container!.textContent).toContain('Của tôi (1)');
    expect(container!.textContent).toContain('Đề riêng Y Huế');

    const delPresetBtn = container!.querySelector(
      'button[aria-label="Xóa mẫu đề Đề riêng Y Huế"]',
    ) as HTMLButtonElement;
    await act(async () => {
      delPresetBtn.click();
    });
    expect(container!.textContent).toContain('Của tôi (0)');
    window.localStorage.clear();
  });

  describe('Thiết lập phiên học', () => {
    const button = (text: string, scope = '') => {
      const match = Array.from(container!.querySelectorAll(`${scope} button`)).find(
        (el) => el.textContent?.trim() === text,
      );
      expect(match, text).toBeDefined();
      return match as HTMLButtonElement;
    };
    const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); };
    const fill = async (name: string, value: string) => {
      const el = container!.querySelector(`input[aria-label="${name}"]`)!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    const pool = (index: number) => container!.querySelectorAll<HTMLButtonElement>('.setup-pool-btn')[index];
    const difficulty = (n: number) => button(n ? String(n) : 'Tất cả', '[aria-label="Độ khó"]');
    const launch = () => container!.querySelector<HTMLButtonElement>('.setup-launch .ash-btn[data-variant="primary"]')!;
    const mode = (value: 'exam' | 'tutor') =>
      container!.querySelector<HTMLInputElement>(`input[name="study-mode"][value="${value}"]`)!;
    const card = (id: string) =>
      container!.querySelector<HTMLButtonElement>(`[data-testid="study-preset-${id}"]`)!;

    afterEach(() => window.localStorage.clear());

    it('đếm đúng từng mẫu theo nhóm, giao chuyên đề và độ khó, kể cả khi khớp 0 hoặc vượt yêu cầu', async () => {
      const modules = ['mod-02-gmhs-co-ban', 'mod-10-gmhs-san', 'mod-13-dinh-duong-chu-phau']
        .map((externalId) => ({ ...FILTER_CATALOG.modules[0], externalId, lessons: [] }));
      mockedApi.qbankGetFilterCatalog.mockResolvedValue({ ...FILTER_CATALOG, modules, totalQuestions: 200, masteredCount: 0 });
      const counts: Record<string, number> = {
        'unanswered//': 62, 'incorrect//': 13, 'dueSrs//': 0,
        'all/mod-02-gmhs-co-ban/': 9, 'all/mod-10-gmhs-san/345': 6, 'all/mod-13-dinh-duong-chu-phau/': 17,
        'all//345': 101, 'all//2345': 123, 'all//45': 44, 'all//234': 83, 'all//': 200,
      };
      mockedApi.qbankCountMatchingQuestions.mockImplementation(async (input) => ({
        matchedCount: counts[`${input.pool}/${input.moduleExternalIds?.join(',')}/${input.difficulties?.join('')}`],
        asOfEpochMs: 1,
      }));
      mockedApi.studyListSessions.mockResolvedValue([1, 2, 3].map((i) => ({
        ...makeTutorState(true).session, id: `sess-${i}`, title: `Ôn tập ${i}`, status: 'submitted' as const,
      })));
      await act(async () => { root!.render(<WorkbenchView />); });
      const panel = container!.querySelector('.study-setup')!;
      const checkCards = (kind: 'tutor' | 'exam', expected: number[]) => {
        const presets = BUILTIN_STUDY_PRESETS.filter((p) => p.mode === kind);
        expect(panel.querySelectorAll('.preset-choice')).toHaveLength(expected.length);
        expect(panel.querySelectorAll('.preset-badge')).toHaveLength(0);
        expect(panel.textContent?.match(/gia sư/gi)?.length ?? 0).toBeLessThanOrEqual(2);
        presets.forEach((p, i) => {
          expect(card(p.id).textContent).toContain(`Khớp ${expected[i]} câu`);
          expect(card(p.id).textContent).toContain(`Yêu cầu ${p.questionLimit} câu`);
        });
      };
      checkCards('tutor', [62, 13, 0, 9, 6, 17]);
      expect(card('tutor-foundations').textContent).toContain('Chỉ dùng chuyên đề hiện có');
      expect(card('tutor-fsrs-due').textContent).not.toMatch(/\d+ câu đến hạn/);
      await click(card('tutor-fsrs-due'));
      expect(launch().disabled).toBe(true);
      await click(card('tutor-subspecialties'));
      expect(mockedApi.qbankCountMatchingQuestions).toHaveBeenLastCalledWith({
        pool: 'all', moduleExternalIds: ['mod-10-gmhs-san'], lessonExternalIds: [], difficulties: [3, 4, 5],
      });
      expect(panel.querySelector('.setup-launch-summary')?.textContent).toContain('Khớp 6 câu');
      await click(mode('exam'));
      checkCards('exam', [101, 123, 44, 83, 101, 200]);
    });

    it('tab mẫu và chế độ dùng chung một lựa chọn, kể cả sau khi đổi chế độ trong bộ lọc', async () => {
      await act(async () => { root!.render(<WorkbenchView />); });
      expect(container!.querySelectorAll('[aria-label="Chế độ làm bài"]')).toHaveLength(1);
      expect(mode('tutor').checked).toBe(true);
      await click(mode('exam').closest('label')!);
      expect(mode('exam').checked).toBe(true);
      expect(card('exam-sprint-15')).not.toBeNull();
      expect(card('tutor-fsrs-due')).toBeNull();
      await click(card('exam-sprint-15'));
      const title = container!.querySelector<HTMLInputElement>('input[aria-label="Tên phiên học (tùy chọn)"]')!;
      expect(title.value).toContain('15 phút');
      await click(button('30', '.setup-launch'));
      expect(title.value).toBe('');
      expect(launch().textContent).toContain('Bắt đầu thi thử');
      expect(container!.querySelector('.setup-launch-summary')?.textContent).toContain('30 phút');
      await fill('Tên phiên học (tùy chọn)', 'Ôn cuối tuần');
      await click(button('Bộ lọc', '.setup-switch'));
      await click(mode('tutor'));
      await click(button('Mẫu đề', '.setup-switch'));
      expect(title.value).toBe('Ôn cuối tuần');
      expect(card('tutor-fsrs-due')).not.toBeNull();
      expect(card('exam-sprint-15')).toBeNull();
      expect(container!.querySelector('[aria-label="Số phút thi thử"]')).toBeNull();
      expect(launch().textContent).toContain('Bắt đầu phiên Gia sư');
    });

    it('QBank cũ chỉ hiển thị số đúng cho cả nhóm, không suy đoán giao bộ lọc', async () => {
      await act(async () => { root!.render(<WorkbenchView />); });
      expect(card('tutor-fsrs-due').textContent).toContain('Khớp 1 câu');
      expect(card('tutor-foundations').textContent).toContain('Áp dụng cho tất cả chuyên đề');
      expect(card('tutor-foundations').textContent).toContain('Khớp 4 câu');
      await click(mode('exam'));
      expect(card('exam-hmu-nt').textContent).toContain('Chưa đếm được');
      expect(card('exam-hmu-nt').textContent).not.toMatch(/Khớp \d+/);
      expect(mockedApi.qbankCountMatchingQuestions).not.toHaveBeenCalled();
    });

    it('đếm lại khi quay về danh sách, không hiện số cũ hoặc số giả khi IPC lỗi', async () => {
      mockedApi.qbankGetFilterCatalog.mockResolvedValue({ ...FILTER_CATALOG, masteredCount: 0 });
      const pending = deferred<{ matchedCount: number; asOfEpochMs: number }>();
      const countDue = vi.fn().mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce({ matchedCount: 3, asOfEpochMs: 2 })
        .mockRejectedValueOnce(Error('offline'))
        .mockRejectedValueOnce(Error('offline'))
        .mockResolvedValueOnce({ matchedCount: 5, asOfEpochMs: 3 });
      mockedApi.qbankCountMatchingQuestions.mockImplementation(async ({ pool }) =>
        pool === 'dueSrs' ? countDue() : { matchedCount: 4, asOfEpochMs: 2 });
      await act(async () => { root!.render(<WorkbenchView />); });
      const due = () => card('tutor-fsrs-due').textContent;
      expect(due()).toContain('Đang đếm');
      await click(mode('exam'));
      await click(mode('tutor'));
      await act(async () => pending.resolve({ matchedCount: 1, asOfEpochMs: 1 }));
      expect(due()).toContain('Khớp 3 câu');
      await click(button('Bộ lọc', '.setup-switch'));
      await click(button('Mẫu đề', '.setup-switch'));
      expect(due()).toContain('Chưa đếm được');
      expect(due()).not.toMatch(/Khớp \d+/);
      await click(card('tutor-fsrs-due'));
      expect(launch().disabled).toBe(true);
      await click(button('Thử đếm lại'));
      expect(due()).toContain('Khớp 5 câu');
      expect(container!.querySelector('.setup-launch-summary')?.textContent).toContain('Khớp 5 câu');
    });

    it('Windows đọc mẫu đã lưu và ghi qua tùy chọn giao diện, không ghi số khớp vào mẫu', async () => {
      const saved = {
        ...BUILTIN_STUDY_PRESETS[0], id: 'custom-old', category: 'custom' as const, name: 'Ôn buổi tối',
        subtitle: 'Exam 90 phút · 100 câu', pool: 'mastered' as const, lessonExternalIds: ['LES-1'],
      };
      const save = vi.fn().mockResolvedValue(undefined);
      mockedApi.qbankGetFilterCatalog.mockResolvedValue({ ...FILTER_CATALOG, masteredCount: 2 });
      mockedApi.qbankCountMatchingQuestions.mockImplementation(async (input) => ({
        matchedCount: input.pool === 'mastered' && input.lessonExternalIds?.[0] === 'LES-1' ? 1 : 4, asOfEpochMs: 1,
      }));
      await act(async () => {
        root!.render(
          <UiPrefsContext.Provider value={{
            windows: true, save, customStudyPresets: [saved], colorScheme: 'dark',
            surfaceMode: 'hybrid', readingSerif: false, dailyReviewGoal: null,
          }}>
            <WorkbenchView />
          </UiPrefsContext.Provider>,
        );
      });
      await click(button('Của tôi (1)'));
      expect(card(saved.id).textContent).toContain('Khớp 1 câu');
      expect(card(saved.id).querySelector('.preset-badge')).toBeNull();
      await click(card(saved.id));
      expect(mode('exam').checked).toBe(true);
      expect(pool(5).getAttribute('aria-checked')).toBe('true');
      await click(button('Lưu cấu hình hiện tại'));
      await fill('Tên mẫu đề tự lưu', 'Ôn buổi sáng');
      await click(button('Lưu mẫu'));
      const [copy, original] = save.mock.calls[0][0].customStudyPresets;
      expect(original).toEqual(saved);
      expect('badge' in copy).toBe(false);
      expect(copy).toEqual({
        ...saved, id: expect.stringMatching(/^custom-/), name: 'Ôn buổi sáng',
        subtitle: 'Thi thử 90 phút · Tất cả 1 chuyên đề · Độ khó 3, 4, 5 · 100 câu',
      });
      expect(localStorage.getItem(CUSTOM_STUDY_PRESETS_STORAGE_KEY)).toBeNull();
      expect(localStorage.getItem('ash.study.customPresets.v2')).toBeNull();
    });

    it('RM-16c · dùng .ash-btn/.ash-seg, 0 lớp nút cũ/preset-badge/min-h-12, <= 1 nút primary và chỉ giữ style thanh tỷ lệ pool', async () => {
      mockedApi.studyListSessions.mockResolvedValue([
        { ...makeTutorState(true).session, id: 'sess-1', title: 'Ôn gần đây', status: 'submitted' as const, scorePercent: 100 },
      ]);
      await act(async () => { root!.render(<WorkbenchView />); });
      const assertCleanSetup = () => {
        const panel = container!.querySelector('[data-testid="study-setup-panel"]')!;
        expect(panel.querySelectorAll('.setup-seg-btn, .setup-seg-track, .preset-badge')).toHaveLength(0);
        expect(panel.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn')).toHaveLength(0);
        expect(panel.querySelectorAll('.ash-btn[data-variant="primary"]').length).toBeLessThanOrEqual(1);
        expect(panel.querySelectorAll('.setup-launch .ash-btn[data-variant="primary"]')).toHaveLength(1);
        for (const el of panel.querySelectorAll('[class]')) {
          expect(el.getAttribute('class') ?? '').not.toMatch(/\bmin-h-(?:12|\[48px\])\b/);
        }
        expect(panel.querySelectorAll('[style]')).toHaveLength(0);
        expect(panel.querySelectorAll('.setup-meter > rect[width]').length).toBeGreaterThan(0);
      };

      assertCleanSetup();
      // Đồng bộ hai chiều: thẻ mẫu Thi thử <-> .ash-seg chế độ và mốc phút
      await click(mode('exam'));
      expect(mode('exam').closest('label')?.classList.contains('ash-seg')).toBe(true);
      expect(mode('exam').closest('label')?.classList.contains('is-active')).toBe(true);
      await click(card('exam-hmu-nt'));
      expect(button('90', '.setup-launch').classList.contains('ash-seg')).toBe(true);
      expect(button('90', '.setup-launch').getAttribute('aria-checked')).toBe('true');
      assertCleanSetup();

      // Mở form lưu mẫu riêng: vẫn giữ <= 1 nút primary trên toàn màn thiết lập
      await click(button('Lưu cấu hình hiện tại'));
      assertCleanSetup();

      // Mở Bộ lọc: kiểm nhóm .ash-seg-group Số lượng câu, Độ khó và thanh tỷ lệ pool
      await click(button('Bộ lọc', '.setup-switch'));
      expect(container!.querySelectorAll('.setup-filters .ash-seg-group').length).toBeGreaterThanOrEqual(4);
      expect(difficulty(3).classList.contains('ash-seg')).toBe(true);
      expect(difficulty(3).getAttribute('aria-pressed')).toBe('true');
      assertCleanSetup();
    });

    it('RM-16c · không dùng md:min-h-* hay md:min-w-0 đè min-h-touch trên tablet cảm ứng (gồm .setup-toggle, nút và ô nhập)', async () => {
      const assertNoViewportTouchShrink = (scope: ParentNode, label: string) => {
        const controls = Array.from(scope.querySelectorAll<HTMLElement>('button, input, label, select, summary'));
        expect(controls.length, `${label}: thiếu điều khiển`).toBeGreaterThan(0);
        for (const el of controls) {
          const cls = el.getAttribute('class') ?? '';
          expect(cls, `${label} · ${el.tagName}.${cls} bị thu nhỏ min-height theo md/sm/lg trên tablet cảm ứng`)
            .not.toMatch(/(?:^|\s)(?:sm|md|lg|xl|2xl):(?:min-)?h-(?:\d+(?:\.\d+)?|\[[^\]]+\])(?=\s|$)/);
          if (/\bmin-w-(?:12|touch)\b/.test(cls)) {
            expect(cls, `${label} · ${el.tagName}.${cls} bị bỏ min-width cảm ứng theo md/sm/lg`)
              .not.toMatch(/(?:^|\s)(?:sm|md|lg|xl|2xl):min-w-0(?=\s|$)/);
          }
        }
      };

      mockedApi.qbankGetFilterCatalog.mockResolvedValue({ ...FILTER_CATALOG, masteredCount: 1 });
      mockedApi.qbankCountMatchingQuestions.mockResolvedValue({ matchedCount: 4, asOfEpochMs: 1 });
      mockedApi.studyListSessions.mockResolvedValue([
        { ...makeTutorState(true).session, id: 'sess-touch', title: 'Phiên gần đây', status: 'submitted' as const, scorePercent: 100 },
      ]);
      await act(async () => { root!.render(<WorkbenchView />); });
      const panel = container!.querySelector('[data-testid="study-setup-panel"]')!;

      // Trạng thái Mẫu đề + form Lưu cấu hình
      await click(button('Lưu cấu hình hiện tại'));
      assertNoViewportTouchShrink(panel, 'mẫu đề + lưu mẫu');

      // Trạng thái Bộ lọc + chọn 1 chuyên đề (hiện nút Bỏ chọn) + kiểm đủ 3 nhãn .setup-toggle
      await click(button('Bộ lọc', '.setup-switch'));
      await click(container!.querySelector<HTMLButtonElement>('.setup-module-row')!);
      const toggles = Array.from(panel.querySelectorAll<HTMLLabelElement>('label.setup-toggle'));
      expect(toggles).toHaveLength(3);
      for (const toggle of toggles) {
        expect(toggle.className).toContain('min-h-touch');
      }
      assertNoViewportTouchShrink(panel, 'bộ lọc + .setup-toggle');

      // Trạng thái kho trống (hiển thị nút Tải lại và Thêm bộ câu hỏi)
      mockedApi.qbankGetFilterCatalog.mockResolvedValue({ ...FILTER_CATALOG, totalQuestions: 0, modules: [] });
      mockedApi.studyListSessions.mockResolvedValue([]);
      await act(async () => {
        root!.render(<WorkbenchView key="empty-touch" onOpenSettings={vi.fn()} />);
      });
      assertNoViewportTouchShrink(container!, 'kho trống');
    });

    it('RM-17c · thang chữ 7 vai trò --type-*, lớp .num thay font-mono chữ Việt, heading >= thân và 1 style động duy nhất', async () => {
      const VIETNAMESE_DIACRITIC_RE = /[À-ÃÈ-ÊÌ-ÍÒ-ÕÙ-ÚÝà-ãè-êì-íò-õù-úýĂăĐđĨĩŨũƠơƯưẠ-ỹ\u0300-\u0303\u0306\u0309\u031B\u0323]/;
      const assertSetupTypography = (scope: ParentNode, label: string) => {
        for (const el of scope.querySelectorAll('[class]')) {
          const cls = el.getAttribute('class') ?? '';
          expect(cls, `${label}: còn cỡ chữ ngoài 7 vai trò --type-*`).not.toMatch(
            /\btext-(?:\[10px\]|\[11px\]|xs|sm|base|lg|xl|2xl)\b/,
          );
          expect(cls, `${label}: không dùng font-bold`).not.toMatch(/\bfont-bold\b/);
        }
        expect(scope.querySelectorAll('.font-mono, .mono'), `${label}: không dùng font-mono trên Thiết lập`).toHaveLength(0);
        for (const monoEl of scope.querySelectorAll('.font-mono, .mono')) {
          expect(monoEl.textContent ?? '').not.toMatch(VIETNAMESE_DIACRITIC_RE);
        }
        for (const h of scope.querySelectorAll('h1, h2, h3')) {
          const cls = h.getAttribute('class') ?? '';
          expect(cls, `${label}: tiêu đề <${h.tagName}> không được nhỏ hơn thân`).not.toMatch(/\btext-(?:caption|label)\b/);
        }
        expect(scope.querySelectorAll('[style]'), `${label}: style nội tuyến`).toHaveLength(0);
      };

      mockedApi.qbankGetFilterCatalog.mockResolvedValue({ ...FILTER_CATALOG, masteredCount: 1 });
      mockedApi.qbankCountMatchingQuestions.mockResolvedValue({ matchedCount: 4, asOfEpochMs: 1 });
      const practiceBase = makeTutorState(true);
      mockedApi.practiceGetSession.mockResolvedValue({
        kind: 'practice',
        state: {
          ...practiceBase,
          session: {
            ...practiceBase.session,
            id: 'practice:17c',
            title: 'Nháp RM-17c',
            status: 'paused',
          },
        },
      });
      mockedApi.studyListSessions.mockResolvedValue([
        { ...makeTutorState(true).session, id: 'sess-17c', title: 'Ôn gây mê', status: 'submitted', scorePercent: 100 },
      ]);

      await act(async () => { root!.render(<WorkbenchView />); });
      await act(async () => {});
      const panel = container!.querySelector('[data-testid="study-setup-panel"]')!;
      assertSetupTypography(panel, 'mẫu đề + phiên gần đây');
      expect(panel.querySelector('.setup-session-score')?.classList.contains('num')).toBe(true);
      expect(panel.querySelector('.setup-session-count .num')?.textContent).toContain('câu');
      expect(panel.querySelector('.practice-notice .num')?.textContent).toContain('câu');

      // Mở form lưu mẫu + chuyển chế độ Thi thử (hiện h3 Thời lượng bài thi)
      await click(button('Lưu cấu hình hiện tại'));
      await click(mode('exam'));
      assertSetupTypography(panel, 'thi thử + lưu mẫu');

      // Mở Bộ lọc, chọn chuyên đề đầu tiên và mở danh sách bài
      await click(button('Bộ lọc', '.setup-switch'));
      await click(container!.querySelector<HTMLButtonElement>('.setup-module-row')!);
      const lessons = panel.querySelector<HTMLDetailsElement>('.setup-lessons');
      if (lessons) lessons.open = true;
      assertSetupTypography(panel, 'bộ lọc + chuyên đề + bài + nhóm câu');
      expect(panel.querySelectorAll('.setup-module-count.num').length).toBeGreaterThanOrEqual(1);
      expect(panel.querySelectorAll('.setup-pool-btn .num').length).toBeGreaterThanOrEqual(1);
      expect(panel.querySelectorAll('.setup-meter > rect[width]').length).toBeGreaterThanOrEqual(1);

      // Trạng thái kho trống và trạng thái lỗi tải
      mockedApi.practiceGetSession.mockResolvedValue(null);
      mockedApi.qbankGetFilterCatalog.mockResolvedValue({ ...FILTER_CATALOG, totalQuestions: 0, modules: [] });
      mockedApi.studyListSessions.mockResolvedValue([]);
      await act(async () => {
        root!.render(<WorkbenchView key="empty-17c" onOpenSettings={vi.fn()} />);
      });
      assertSetupTypography(container!, 'kho trống');

      mockedApi.qbankGetFilterCatalog.mockRejectedValueOnce(new Error('Lỗi thử nghiệm'));
      await act(async () => {
        root!.render(<WorkbenchView key="err-17c" />);
      });
      assertSetupTypography(container!, 'lỗi tải');

      // Kiểm 4 tệp CSS Thiết lập: 100% font-size dùng var(--type-*), 0 --control-badge, 0 --font-mono, 0 weight 700.
      const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);
      const { readFileSync } = (await loadBuiltin('fs')) as {
        readFileSync: (path: string, encoding: 'utf8') => string;
      };
      const cssFiles = [
        'src/features/workbench/studySetup.css',
        'src/styles/components/study-setup.css',
        'src/styles/components/study-presets.css',
        'src/styles/components/study-mobile.css',
      ];
      const allowedTypeTokens = new Set([
        'var(--type-caption)',
        'var(--type-label)',
        'var(--type-body)',
        'var(--type-reading)',
        'var(--type-title)',
        'var(--type-headline)',
        'var(--type-display)',
      ]);
      const seenSizes = new Map<string, string>();
      const seenWeights = new Map<string, string>();
      for (const file of cssFiles) {
        const sheet = parseCss(readFileSync(file, 'utf8'), { from: file });
        sheet.walkDecls(d => {
          const sel = d.parent?.type === 'rule' ? d.parent.selector.replace(/\s+/g, ' ').trim() : '';
          if (d.prop === 'font-size') {
            expect(allowedTypeTokens.has(d.value.trim()), `${file} ${sel} dùng font-size ngoài --type-*: ${d.value}`).toBe(true);
            seenSizes.set(sel, d.value.trim());
          }
          if (d.prop === 'font-weight') {
            expect(d.value.trim(), `${file} ${sel} không dùng font-weight 700/bold`).not.toMatch(/^(?:700|bold)$/i);
            seenWeights.set(sel, d.value.trim());
          }
          if (d.prop === 'font-family') {
            expect(d.value, `${file} ${sel} không dùng --font-mono`).not.toMatch(/--font-mono|JetBrains Mono/i);
          }
        });
      }
      expect(seenSizes.get('.study-setup .dash-title')).toBe('var(--type-display)');
      expect(seenSizes.get('.study-setup .panel-title')).toBe('var(--type-title)');
      expect(seenSizes.get('.study-setup h3')).toBe('var(--type-body)');
      expect(seenSizes.get('.preset-choice strong')).toBe('var(--type-body)');
      expect(seenSizes.get('.study-setup .setup-launch-summary strong')).toBe('var(--type-body)');
      expect(seenWeights.get('.study-setup .setup-launch-summary strong')).toBe('600');
      expect(seenSizes.get('.setup-pool-btn')).toBe('var(--type-label)');
      expect(seenSizes.get('.setup-module-row')).toBe('var(--type-label)');
      expect(seenSizes.get('.vital-chip')).toBe('var(--type-label)');
      expect(seenSizes.get('.setup-meta-text, .setup-module-count')).toBe('var(--type-caption)');
      expect(seenSizes.get('.setup-session-count')).toBe('var(--type-caption)');
      expect(seenSizes.get('.setup-session-score')).toBe('var(--type-caption)');
      expect(seenSizes.get('.fsrs-row--dock .rate-btn')).toBe('var(--type-caption)');
    });

    it('đổi giữa mẫu đề và bộ lọc không làm mất lựa chọn hoặc bỏ qua lỗi số câu', async () => {
      await act(async () => { root!.render(<WorkbenchView />); });
      const filters = button('Bộ lọc', '.setup-switch');
      const presets = button('Mẫu đề', '.setup-switch');
      const page = (b: HTMLElement) => document.getElementById(b.getAttribute('aria-controls')!)!;
      expect(page(filters).hidden).toBe(true);
      await click(filters);
      expect(page(presets).hidden).toBe(true);
      await click(difficulty(2));
      await fill('Số câu tùy chỉnh', '');
      await click(presets);
      expect(launch().disabled).toBe(true);
      expect(container!.querySelector('.setup-launch [role=alert]')?.textContent).toContain('số câu');
      await click(filters);
      expect(difficulty(2).getAttribute('aria-pressed')).toBe('true');
      await fill('Số câu tùy chỉnh', '7');
      await click(presets);
      expect(container!.querySelector('.setup-summary')?.textContent).toContain('7 câu');
      expect(container!.querySelector('.setup-launch [role=alert]')).toBeNull();
    });

    it.each([17, null])('restores a custom preset with limit %s after switching Exam to Tutor', async (limit) => {
      await act(async () => { root!.render(<WorkbenchView />); });
      await click(mode('exam'));
      await click(container!.querySelector<HTMLButtonElement>('[data-testid="study-preset-exam-hmu-nt"]')!);
      await click(container!.querySelector<HTMLInputElement>('input[name="study-mode"][value="tutor"]')!);
      await click(difficulty(0));
      await click(difficulty(2));
      await click(difficulty(5));
      await click(container!.querySelector<HTMLButtonElement>('.setup-module-row')!);
      await click(button('Tất cả câu đến hạn'));
      if (limit !== null) await fill('Số câu tùy chỉnh', String(limit));
      const switches = container!.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
      expect(switches).toHaveLength(2);
      await click(switches[0]);
      await click(switches[1]);
      await click(button('Lưu cấu hình hiện tại'));
      await fill('Tên mẫu đề tự lưu', 'Ôn sáng');
      await click(button('Lưu mẫu'));
      await act(async () => { root!.render(<WorkbenchView key="reload" />); });
      await click(button('Của tôi (1)'));
      await click(container!.querySelector<HTMLButtonElement>('.preset-choice')!);
      expect(pool(2).getAttribute('aria-checked')).toBe('true');
      expect(difficulty(2).getAttribute('aria-pressed')).toBe('true');
      expect(difficulty(5).getAttribute('aria-pressed')).toBe('true');
      mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false));
      await click(launch());
      expect(mockedApi.studyCreateSession).toHaveBeenCalledWith(expect.objectContaining({
        mode: 'tutor', pool: 'dueSrs', moduleExternalIds: ['MOD-1'], difficulties: [2, 5],
        questionLimit: limit, title: 'Ôn sáng', keepCaseOrder: false, shuffle: false, timeLimitSeconds: null,
      }));
    });

    it('keeps practice on separate IPC even on failure, with no rating shortcuts', async () => {
      mockedApi.qbankGetFilterCatalog.mockResolvedValue({...FILTER_CATALOG, masteredCount: 2});
      mockedApi.qbankCountMatchingQuestions.mockResolvedValue({matchedCount: 4, asOfEpochMs: 10});
      const state = makeTutorState(false);
      state.session.id = 'practice:one';
      const graded = makeTutorState(true);
      graded.session.id = state.session.id;
      graded.activeItem.srs = null;
      mockedApi.practiceCreateSession.mockRejectedValueOnce('Thiếu lệnh nháp').mockResolvedValueOnce({kind:'practice', state});
      mockedApi.practiceApply.mockResolvedValueOnce({kind:'practice', state})
        .mockResolvedValueOnce({kind:'practice', state: graded})
        .mockResolvedValueOnce({kind:'practice', state: graded}).mockResolvedValueOnce(null);
      await act(async () => { root!.render(<WorkbenchView />); });
      await click(Array.from(container!.querySelectorAll('label')).find(l => l.textContent?.trim() === 'Luyện nháp')!);
      await click(launch());
      expect(container!.textContent).toContain('Chưa tạo được phiên học. Hãy thử lại.');
      await click(launch());
      expect(mockedApi.studyCreateSession).not.toHaveBeenCalled();
      await click(container!.querySelector<HTMLButtonElement>('.option-btn')!);
      await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key:'Enter' })); });
      expect(mockedApi.practiceApply).toHaveBeenLastCalledWith('practice:one', {type:'submitTutor',itemOrdinal:1,selectedOptionOrdinal:1});
      expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
      expect(mockedApi.studyUpdateItemDraft).not.toHaveBeenCalled();
      expect(container!.querySelector('.rate-btn')).toBeNull();
      await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key:'4' })); });
      expect(mockedApi.srsOverrideReview).not.toHaveBeenCalled();
      await click(button('Bỏ phiên nháp'));
      await click(document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="cancel"]')!);
      expect(mockedApi.practiceApply).not.toHaveBeenCalledWith('practice:one', {type:'abandon'});
      await click(button('Bỏ phiên nháp'));
      await click(document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!);
      expect(mockedApi.practiceApply).toHaveBeenLastCalledWith('practice:one', {type:'abandon'});
      expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    });

    it('đồng bộ mẫu khởi tạo và tóm tắt, chỉ lưu bộ lọc khi luyện nháp', async () => {
      mockedApi.qbankGetFilterCatalog.mockResolvedValue({...FILTER_CATALOG, masteredCount: 2});
      mockedApi.qbankCountMatchingQuestions.mockResolvedValue({matchedCount: 7, asOfEpochMs: 1});
      await act(async () => {
        root!.render(<WorkbenchView initialLaunchPreset={{ mode: 'exam', timeLimitSeconds: 1800, questionLimit: 20 }} />);
      });
      const summary = () => container!.querySelector('.setup-launch-summary')!;
      expect(mode('exam').checked).toBe(true);
      expect(card('exam-sprint-15')).not.toBeNull();
      expect(summary().textContent).toContain('Lưu kết quả · 30 phút');
      expect(summary().textContent).toContain('Khớp 7 câu · Yêu cầu 20 câu · Dự kiến 7 câu');
      expect(summary().textContent).toContain('vượt giới hạn');
      expect(launch().getAttribute('aria-describedby')).toBe(summary().id);
      await click(container!.querySelector<HTMLInputElement>('.setup-launch input[type="checkbox"]')!);
      expect(summary().textContent).toContain('Luyện nháp · 30 phút');
      await click(button('Lưu cấu hình hiện tại'));
      await fill('Tên mẫu đề tự lưu', 'Ôn nháp buổi sáng');
      await click(button('Lưu mẫu'));
      expect(JSON.parse(localStorage.getItem('ash.study.customPresets.v1')!)[0]).not.toHaveProperty('practiceOnly');
      await act(async () => { root!.render(<WorkbenchView key="reload" />); });
      await click(button('Của tôi (1)'));
      await click(container!.querySelector<HTMLButtonElement>('.preset-choice')!);
      expect(mode('exam').checked).toBe(true);
      expect(summary().textContent).toContain('Lưu kết quả · 30 phút');
      expect(mockedApi.practiceCreateSession).not.toHaveBeenCalled();
    });

    it('không cho bắt đầu khi giao bộ lọc rỗng', async () => {
      mockedApi.qbankGetFilterCatalog.mockResolvedValueOnce({...FILTER_CATALOG, masteredCount: 2});
      mockedApi.qbankCountMatchingQuestions.mockResolvedValue({matchedCount: 0, asOfEpochMs: 1});
      await act(async () => { root!.render(<WorkbenchView />); });
      expect(container!.querySelector('.setup-launch-summary')?.textContent).toContain('Khớp 0 câu');
      expect(launch().disabled).toBe(true);
      expect(mockedApi.studyCreateSession).not.toHaveBeenCalled();
    });

    it('counts intersecting lessons, ignores old responses and retries failures', async () => {
      mockedApi.qbankGetFilterCatalog.mockResolvedValueOnce({...FILTER_CATALOG, masteredCount: 2});
      const delayed = deferred<{ matchedCount: number; asOfEpochMs: number }>();
      const countLesson = vi.fn().mockRejectedValueOnce('offline')
        .mockResolvedValueOnce({matchedCount: 1, asOfEpochMs: 12});
      mockedApi.qbankCountMatchingQuestions.mockImplementation(async (input) => {
        if (input.pool !== 'mastered') return delayed.promise;
        return input.lessonExternalIds?.length ? countLesson() : {matchedCount: 2, asOfEpochMs: 10};
      });
      await act(async () => { root!.render(<WorkbenchView />); });
      expect(launch().disabled).toBe(true);
      await click(pool(5));
      await act(async () => delayed.resolve({matchedCount: 0, asOfEpochMs: 1}));
      expect(container!.querySelector('.setup-launch-summary')?.textContent).toContain('Khớp 2 câu');
      await click(container!.querySelector<HTMLButtonElement>('.setup-lessons button')!);
      expect(launch().disabled).toBe(true);
      await click(button('Thử đếm lại'));
      expect(container!.textContent).toContain('Khớp 1 câu');
      expect(mockedApi.qbankCountMatchingQuestions).toHaveBeenLastCalledWith(expect.objectContaining({
        pool: 'mastered',
        lessonExternalIds: ['LES-1'],
        lessonKeys: [{ moduleExternalId: 'MOD-1', lessonExternalId: 'LES-1' }],
      }));
      mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false));
      await click(launch());
      expect(mockedApi.studyCreateSession).toHaveBeenCalledWith(expect.objectContaining({
        pool: 'mastered',
        lessonExternalIds: ['LES-1'],
        lessonKeys: [{ moduleExternalId: 'MOD-1', lessonExternalId: 'LES-1' }],
      }));
    });

    it('#463 · gửi đúng lessonKeys qua cả studyCreateSession, practiceCreateSession và autoStart khi hai chuyên đề trùng lesson.externalId', async () => {
      const multiModuleCatalog: QBankFilterCatalog = {
        ...FILTER_CATALOG,
        totalQuestions: 20,
        masteredCount: 5,
        modules: [
          {
            externalId: 'M1',
            code: 1,
            name: 'Chuyên đề M1',
            orderIndex: 1,
            questionCount: 10,
            lessons: [
              {
                moduleExternalId: 'M1',
                externalId: 'SHARED-L1',
                name: 'Bài chung M1',
                orderIndex: 1,
                questionCount: 10,
              },
            ],
          },
          {
            externalId: 'M2',
            code: 2,
            name: 'Chuyên đề M2',
            orderIndex: 2,
            questionCount: 10,
            lessons: [
              {
                moduleExternalId: 'M2',
                externalId: 'SHARED-L1',
                name: 'Bài chung M2',
                orderIndex: 1,
                questionCount: 4,
              },
              {
                moduleExternalId: 'M2',
                externalId: 'L-ONLY-B',
                name: 'Bài riêng B',
                orderIndex: 2,
                questionCount: 6,
              },
            ],
          },
        ],
      };

      mockedApi.qbankGetFilterCatalog.mockResolvedValue(multiModuleCatalog);
      mockedApi.qbankCountMatchingQuestions.mockResolvedValue({ matchedCount: 6, asOfEpochMs: 10 });
      mockedApi.practiceCreateSession.mockResolvedValueOnce({ kind: 'practice', state: makeTutorState(false) });

      await act(async () => {
        root!.render(<WorkbenchView />);
      });
      await click(button('Bộ lọc', '.setup-switch'));
      const chipM1 = container!.querySelector<HTMLButtonElement>(
        '.setup-lessons button[data-module-id="M1"][data-lesson-id="SHARED-L1"]',
      )!;
      const chipM2Shared = container!.querySelector<HTMLButtonElement>(
        '.setup-lessons button[data-module-id="M2"][data-lesson-id="SHARED-L1"]',
      )!;
      const chipM2Only = container!.querySelector<HTMLButtonElement>(
        '.setup-lessons button[data-module-id="M2"][data-lesson-id="L-ONLY-B"]',
      )!;

      await click(chipM1);
      await click(chipM2Only);
      expect(chipM1.getAttribute('aria-pressed')).toBe('true');
      expect(chipM2Only.getAttribute('aria-pressed')).toBe('true');
      expect(chipM2Shared.getAttribute('aria-pressed')).toBe('false');

      // Bật Luyện nháp và khởi chạy -> practiceCreateSession nhận đủ 2 cặp lessonKeys.
      const practiceCheckbox = Array.from(
        container!.querySelectorAll<HTMLInputElement>('details.setup-advanced input[type="checkbox"]'),
      )[0]!;
      await click(practiceCheckbox);
      await click(launch());
      expect(mockedApi.practiceCreateSession).toHaveBeenCalledWith(
        expect.objectContaining({
          lessonKeys: [
            { moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' },
            { moduleExternalId: 'M2', lessonExternalId: 'L-ONLY-B' },
          ],
        }),
      );

      // Kiểm autoStart với initialLaunchPreset.lessonKeys -> studyCreateSession nhận nguyên lessonKeys.
      mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false));
      await act(async () => {
        root!.render(
          <WorkbenchView
            key="autostart-lesson-keys"
            initialLaunchPreset={{
              mode: 'tutor',
              pool: 'all',
              lessonKeys: [{ moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' }],
              autoStart: true,
              seq: 463,
            }}
          />,
        );
      });
      expect(mockedApi.studyCreateSession).toHaveBeenCalledWith(
        expect.objectContaining({
          lessonKeys: [{ moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' }],
        }),
      );
    });

    it('uses only known upper bounds and retains filters after a no-match response', async () => {
      mockedApi.qbankGetFilterCatalog.mockResolvedValueOnce({
        ...FILTER_CATALOG, totalQuestions: 100, unansweredCount: 86, dueSrsCount: 12, incorrectCount: 24,
        modules: [{ ...FILTER_CATALOG.modules[0], questionCount: 16 }],
      });
      await act(async () => { root!.render(<WorkbenchView />); });
      await click(button('20', '[aria-label="Số lượng câu"]'));
      await click(pool(2));
      expect(container!.textContent).toContain('tối đa 12 câu phù hợp');
      await click(container!.querySelector<HTMLButtonElement>('.setup-module-row')!);
      await click(pool(3));
      expect(container!.textContent).toContain('tối đa 16 câu phù hợp');
      expect(container!.querySelectorAll('.setup-pool-btn[aria-checked=true]')).toHaveLength(1);
      await click(pool(4));
      expect(container!.textContent).toContain('Không có câu hỏi phù hợp');
      expect(launch().disabled).toBe(true);
      await click(pool(1));
      await click(difficulty(4));
      await fill('Số câu tùy chỉnh', '13');
      expect(container!.querySelector('.setup-launch [role=status]')).toBeNull();
      mockedApi.studyCreateSession.mockRejectedValueOnce('no active questions matched the selected filters');
      await click(launch());
      expect(container!.querySelector('[role=alert]')?.textContent).toContain('Không có câu hỏi phù hợp');
      expect(difficulty(4).getAttribute('aria-pressed')).toBe('true');
      expect(pool(1).getAttribute('aria-checked')).toBe('true');
      await click(pool(0));
      expect(pool(0).getAttribute('aria-checked')).toBe('true');
      expect(container!.querySelector('[role=alert]')).toBeNull();
      expect(launch().disabled).toBe(false);
    });

    it('rejects blank, fractional, nonpositive and out-of-range input before saving or starting', async () => {
      await act(async () => { root!.render(<WorkbenchView />); });
      await click(button('Lưu cấu hình hiện tại'));
      await fill('Tên mẫu đề tự lưu', 'Thử');
      for (const bad of ['', '0', '-5', '2.5', '4294967296']) {
        await fill('Số câu tùy chỉnh', bad);
        expect(launch().disabled).toBe(true);
        expect(button('Lưu mẫu').disabled).toBe(true);
      }
      await fill('Số câu tùy chỉnh', '3');
      await click(container!.querySelector<HTMLInputElement>('input[name="study-mode"][value="exam"]')!);
      await fill('Số phút thi thử', '241');
      expect(launch().disabled).toBe(true);
      await fill('Số phút thi thử', '47');
      expect(launch().disabled).toBe(false);
      expect(button('Lưu mẫu').disabled).toBe(false);
      expect(mockedApi.studyCreateSession).not.toHaveBeenCalled();
    });

    it('recovers from unavailable filters and opens Học liệu for an empty catalog', async () => {
      mockedApi.qbankGetFilterCatalog.mockRejectedValueOnce('offline').mockResolvedValueOnce({
        totalQuestions: 0, unansweredCount: 0, dueSrsCount: 0, incorrectCount: 0, flaggedCount: 0, modules: [],
      });
      const open = vi.fn();
      await act(async () => { root!.render(<WorkbenchView onOpenSettings={open} />); });
      expect(container!.querySelector('[role=alert]')?.textContent).toBe('Chưa tải được bộ lọc và phiên học. Hãy thử lại.');
      expect(container!.querySelector('.setup-pool-btn')).toBeNull();
      await click(button('Tải lại'));
      await click(button('Thêm bộ câu hỏi (.zip)'));
      expect(open).toHaveBeenCalledOnce();
    });

    it.each([false, true])('preserves explicit null on initial launch with autoStart=%s', async (autoStart) => {
      mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false));
      await act(async () => {
        root!.render(<WorkbenchView initialLaunchPreset={{ pool: 'dueSrs', questionLimit: null, autoStart }} />);
      });
      if (!autoStart) await click(launch());
      expect(mockedApi.studyCreateSession).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ pool: 'dueSrs', questionLimit: null }),
      );
    });
  });

  it('renders_responsive_study_setup_grids_and_no_split_pane_on_390px_mobile', async () => {
    setViewportDesktop(false);

    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    const setupOuter = container!.querySelector('[data-testid="study-setup-panel"]') as HTMLElement | null;
    if (setupOuter) {
      expect(setupOuter.className).toContain('pb-28');
    }

    const limitGroup = container!.querySelector(
      'div[role="radiogroup"][aria-label="Số lượng câu"]',
    ) as HTMLElement;
    expect(limitGroup.className).toContain('setup-limit-grid');
    expect(limitGroup.className).not.toMatch(/(?:^|\s)sm:/);

    const diffGroup = container!.querySelector(
      'div[role="group"][aria-label="Độ khó"]',
    ) as HTMLElement;
    expect(diffGroup.className).toContain('setup-diff-grid');
    expect(diffGroup.className).not.toMatch(/(?:^|\s)sm:/);

    const diffBtns = Array.from(diffGroup.querySelectorAll('button'));
    expect(diffBtns).toHaveLength(6);
    expect(diffBtns[0].textContent).toBe('Tất cả');
    expect(diffBtns[0].getAttribute('aria-pressed')).toBe('true');
    expect(diffBtns.slice(1).every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);

    const openSavePresetBtn = container!.querySelector(
      '[data-testid="save-custom-preset-btn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      openSavePresetBtn.click();
    });
    const presetNameInput = container!.querySelector(
      'input[aria-label="Tên mẫu đề tự lưu"]',
    ) as HTMLInputElement;
    expect(presetNameInput.className).toContain('min-w-0');
    expect(presetNameInput.className).toContain('setup-save-input');
    expect(presetNameInput.className).not.toMatch(/(?:^|\s)sm:/);

    const startTutorBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    ) as HTMLButtonElement;
    await act(async () => {
      startTutorBtn.click();
    });
    expect(container!.querySelector('section[aria-label^="Trình đọc PDF"]')).toBeNull();
  });

  it('creates_cloze_or_basic_card_in_3_taps_from_wrong_tutor_explanation_and_lists_linked_cards_on_android', async () => {
    setViewportDesktop(false);
    const onOpenFlashcard = vi.fn();

    const wrongItem: StudySessionItemDetailDto = {
      ...makeTutorItem(true, 1),
      draftOptionOrdinal: 2,
      selectedOptionOrdinal: 2,
      isCorrect: false,
      isUnanswered: false,
    };
    const wrongState = makeTutorState(true, 1);
    wrongState.activeItem = wrongItem;

    const existingCard: FlashcardRecord = {
      id: 'fc-existing-q101',
      deckId: 'deck-default',
      deckName: 'Bộ thẻ mặc định',
      cardType: 'cloze',
      front: 'Truyền {{...}}',
      back: '',
      clozeTemplate: 'Truyền {{c1::Dantrolene}} ngay',
      extraNote: null,
      imageRefs: [],
      sourceKind: 'qbank',
      sourceRef: { questionExternalId: 'MH-01' },
      sourceQuestionId: 101,
      sourceHighlightId: null,
      bookId: null,
      bookTitle: null,
      pageIndex: null,
      isSuspended: false,
      dueEpochMs: 1_750_000_000_000,
      createdMs: 1_750_000_000_000,
      updatedMs: 1_750_000_000_000,
    };
    const newlySavedCard: FlashcardRecord = {
      id: 'fc-new-q101',
      deckId: 'deck-default',
      deckName: 'Bộ thẻ mặc định',
      cardType: 'cloze',
      front: 'Truyền tĩnh mạch nhanh {{...}} 2.5 mg/kg.',
      back: '',
      clozeTemplate: 'Truyền tĩnh mạch nhanh {{c1::Dantrolene}} 2.5 mg/kg.',
      extraNote: 'Theo dõi EtCO2 tăng sớm trước khi sốt cao.',
      imageRefs: [],
      sourceKind: 'qbank',
      sourceRef: { questionExternalId: 'MH-01' },
      sourceQuestionId: 101,
      sourceHighlightId: null,
      bookId: null,
      bookTitle: null,
      pageIndex: null,
      isSuspended: false,
      dueEpochMs: 1_750_000_000_000,
      createdMs: 1_750_000_000_000,
      updatedMs: 1_750_000_000_000,
    };

    mockedApi.studyGetSessionState.mockResolvedValueOnce(wrongState);
    mockedApi.flashcardListByQuestion.mockResolvedValueOnce([existingCard]);
    mockedApi.flashcardCreateCard.mockResolvedValueOnce(newlySavedCard);

    await act(async () => {
      root!.render(
        <WorkbenchView
          initialSessionId={wrongState.session.id}
          onOpenFlashcard={onOpenFlashcard}
        />,
      );
    });

    expect(mockedApi.flashcardListByQuestion).toHaveBeenCalledWith(101);
    const linkedToggle = container!.querySelector('[data-testid="explain-linked-cards-toggle"]') as HTMLButtonElement;
    expect(linkedToggle).not.toBeNull();
    expect(linkedToggle.textContent).toContain('Đã có 1 thẻ');

    // Expand linked cards & click "Mở thẻ"
    await act(async () => {
      linkedToggle.click();
    });
    const listBox = container!.querySelector('[data-testid="explain-linked-cards-list"]') as HTMLElement;
    expect(listBox).not.toBeNull();
    const openCardBtn = Array.from(listBox.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Mở thẻ'),
    ) as HTMLButtonElement;
    await act(async () => {
      openCardBtn.click();
    });
    expect(onOpenFlashcard).toHaveBeenCalledWith('fc-existing-q101');

    // Tap 1: "Tạo thẻ ghi nhớ" directly in wrong answer explanation (without opening "..." menu).
    // 02-A (ASH-UX-004/014): secondary so it never competes with the single primary action.
    const createBtn = container!.querySelector('[data-testid="explain-create-card-btn"]') as HTMLButtonElement;
    expect(createBtn.className).toContain('ash-btn');
    expect(createBtn.dataset.variant).toBe('secondary');
    expect(createBtn.className).not.toContain('primary-btn');
    expect(createBtn.textContent).toContain('Tạo thẻ ghi nhớ');
    await act(async () => {
      createBtn.click();
    });

    const drawer = container!.querySelector('.inline-cloze-drawer') as HTMLElement;
    expect(drawer).not.toBeNull();

    // Tap 2: Tap token chip "Dantrolene"
    const tokenBtn = Array.from(
      drawer.querySelector('[data-testid="cloze-tap-tokens"]')!.querySelectorAll('button'),
    ).find((b) => b.textContent === 'Dantrolene') as HTMLButtonElement;
    await act(async () => {
      tokenBtn.click();
    });

    // Tap 3: Save into FSRS
    const saveBtn = Array.from(drawer.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu vào FSRS'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });

    expect(mockedApi.flashcardCreateCard).toHaveBeenCalledWith(
      expect.objectContaining({
        cardType: 'cloze',
        clozeTemplate: 'Truyền tĩnh mạch nhanh {{c1::Dantrolene}} 2.5 mg/kg.',
        sourceKind: 'qbank',
        sourceQuestionId: 101,
      }),
    );
    expect(
      container!.querySelector('[data-testid="explain-linked-cards-toggle"]')?.textContent,
    ).toContain('Đã có 2 thẻ');
  });

  it('hides_explanation_card_actions_and_linked_card_lookup_in_strict_exam', async () => {
    mockedApi.flashcardListByQuestion.mockClear();
    const examItem = makeTutorItem(false, 1);
    const examState: StudySessionStateDto = {
      session: {
        ...makeTutorState(false, 1).session,
        id: 'sess-exam-locked',
        mode: 'exam',
        status: 'inProgress',
        remainingMs: 600_000,
      },
      activeItem: examItem,
      navItems: [{ ...makeTutorState(false, 1).navItems[0], isSubmitted: false, isCorrect: null }],
    };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(examState);

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId={examState.session.id} />);
    });

    expect(mockedApi.flashcardListByQuestion).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="explain-create-card-btn"]')).toBeNull();
    expect(container!.querySelector('[data-testid="explain-linked-cards-toggle"]')).toBeNull();
  });

  it('unlocks_highlight_and_cloze_inside_android_evidence_sheet_with_strict_back_order', async () => {
    setViewportDesktop(false);
    mockedApi.flashcardListByQuestion.mockResolvedValue([]);
    mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(true, 1));
    mockedApi.knowledgeResolveCitation.mockResolvedValueOnce({
      bookId: BOOK_MILLER.id,
      bookTitle: BOOK_MILLER.title,
      pageIndex: 4,
      printedPage: '5',
      confidence: 'exact',
    });
    mockedApi.libraryGetPageTextLayout.mockImplementation(async (_bookId, pageIndex) => ({
      page_index: pageIndex,
      width_pt: 612,
      height_pt: 792,
      spans: [{ text: 'Dantrolene', x: 0.1, y: 0.2, w: 0.25, h: 0.03 }],
    }));
    mockedApi.libraryCreateHighlight.mockResolvedValueOnce({
      id: 'hl-mob-sheet-1',
      bookId: BOOK_MILLER.id,
      pageIndex: 4,
      rects: [{ x: 0.1, y: 0.2, w: 0.25, h: 0.03 }],
      colorKey: 'teal',
      quotedText: 'Dantrolene',
      noteText: '',
      termTags: [],
      createdMs: 2000,
      updatedMs: 2000,
    });
    mockedApi.flashcardCreateCard.mockResolvedValueOnce({
      id: 'fc-mob-sheet-1',
      deckId: 'deck-default',
      deckName: 'Bộ thẻ mặc định',
      cardType: 'cloze',
      front: '{{...}}',
      back: '',
      clozeTemplate: '{{c1::Dantrolene}}',
      extraNote: null,
      imageRefs: [],
      sourceKind: 'libraryHighlight',
      sourceRef: { bookId: BOOK_MILLER.id, highlightId: 'hl-mob-sheet-1' },
      sourceQuestionId: null,
      sourceHighlightId: 'hl-mob-sheet-1',
      bookId: BOOK_MILLER.id,
      bookTitle: BOOK_MILLER.title,
      pageIndex: 4,
      isSuspended: false,
      dueEpochMs: 2000,
      createdMs: 2000,
      updatedMs: 2000,
    });

    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    const mobStartTutorBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bắt đầu phiên Gia sư'),
    ) as HTMLButtonElement;
    await act(async () => {
      mobStartTutorBtn.click();
    });

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('button[data-testid="workbench-citation-btn"]')!.click();
    });

    const sheet = container!.querySelector<HTMLDialogElement>('dialog.evidence-sheet')!;
    expect(sheet.open).toBe(true);
    expect(sheet.querySelector('.oc-create, [data-testid=pdf-undo-btn]')).toBeNull();

    // Select text on page 4 inside Android evidence sheet -> opens PdfQuickHighlightPill + 1-tap "Tạo Cloze"
    const pageSurface = sheet.querySelector('[data-page-canvas="4"]') as HTMLElement;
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
    const range = document.createRange();
    range.setStart(textSpan.firstChild!, 0);
    range.setEnd(textSpan.firstChild!, textSpan.textContent!.length);
    Object.defineProperty(range, 'getClientRects', {
      configurable: true,
      value: () => [
        { left: 60, top: 160, right: 210, bottom: 184, width: 150, height: 24, x: 60, y: 160, toJSON: () => ({}) },
      ],
    });
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);

    await act(async () => {
      document.dispatchEvent(new Event('selectionchange'));
    });

    const clozePillBtn = sheet.querySelector('[data-testid="touch-cloze-btn-4"]') as HTMLButtonElement;
    expect(clozePillBtn).not.toBeNull();
    expect(sheet.querySelector('[data-testid="quick-hl-teal"]')).not.toBeNull();

    // Select color teal via keyboard shortcut or button? First open search & test back order:
    // Create highlight with 1-tap "Tạo Cloze" -> opens InlineClozeDrawer inside sheet
    await act(async () => {
      clozePillBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
      sel.removeAllRanges();
    });
    await act(async () => {
      clozePillBtn.click();
    });

    const drawer = sheet.querySelector('.inline-cloze-drawer') as HTMLElement;
    expect(drawer).not.toBeNull();

    // Back hệ thống luôn gỡ lớp vừa mở trước, kể cả trong sheet bằng chứng.
    const searchToggle = sheet.querySelector('[data-testid="pdf-search-toggle"]') as HTMLButtonElement;
    await act(async () => {
      searchToggle.click();
    });
    expect(sheet.querySelector('[data-testid="pdf-search-input"]')).not.toBeNull();
    await act(async () => {
      expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
    });
    expect(sheet.querySelector('[data-testid="pdf-search-input"]')).toBeNull();
    expect(sheet.querySelector('.inline-cloze-drawer')).toBe(drawer);
    expect(sheet.open).toBe(true);

    // Kiểm riêng đường cancel gốc của dialog, vẫn ưu tiên khung Cloze.
    await act(async () => searchToggle.click());
    expect(sheet.querySelector('[data-testid="pdf-search-input"]')).not.toBeNull();
    await act(async () => {
      sheet.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(sheet.querySelector('.inline-cloze-drawer')).toBeNull();
    expect(sheet.querySelector('[data-testid="pdf-search-input"]')).not.toBeNull();
    expect(sheet.open).toBe(true);

    // Next Back (`cancel`) closes SearchBar while sheet remains open!
    await act(async () => {
      sheet.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(sheet.querySelector('[data-testid="pdf-search-input"]')).toBeNull();
    expect(sheet.open).toBe(true);

    // Final Back (`cancel`) closes the sheet!
    await act(async () => {
      sheet.dispatchEvent(new Event('cancel', { cancelable: true }));
    });
    expect(sheet.open).toBe(false);
  });

  it('mở ngay giải thích và nút trích dẫn PDF khi initialPreviewChecked=true (từ Điểm yếu)', async () => {
    setViewportDesktop(false);
    mockedApi.qbankListPreviewQuestions.mockResolvedValueOnce([
      {
        questionId: 101,
        externalId: 'MH-01',
        moduleName: 'Cấp cứu Gây mê',
        lessonName: 'Sốt cao ác tính',
        stemExcerpt: TUTOR_STEM,
        referenceSource: "Miller's Anesthesia, 9th ed., tr. 15",
        hasSvg: false,
      },
    ]);
    mockedApi.qbankGetPreviewQuestion.mockResolvedValueOnce({
      questionId: 101,
      revisionId: 1001,
      externalId: 'MH-01',
      moduleName: 'Cấp cứu Gây mê',
      lessonName: 'Sốt cao ác tính',
      difficulty: 3,
      stem: TUTOR_STEM,
      stemTermSpans: [],
      options: [
        {
          ordinal: 1,
          optionLabel: 'A',
          optionText: 'Ngừng Sevoflurane và truyền Dantrolene',
          isCorrect: true,
          rationale: 'Dantrolene ức chế kênh RyR1.',
        },
        {
          ordinal: 2,
          optionLabel: 'B',
          optionText: 'Tiêm thêm Succinylcholine',
          isCorrect: false,
          rationale: 'Succinylcholine khởi phát cơn.',
        },
      ],
      attendingTip: 'Theo dõi EtCO2.',
      keyLearningPoint: TUTOR_KEY_POINT,
      keyLearningTermSpans: [],
      referenceSource: "Miller's Anesthesia, 9th ed., tr. 15",
      media: [],
    });

    await act(async () => {
      root!.render(<WorkbenchView selectedQuestionId={101} initialPreviewChecked={true} />);
    });

    expect(container!.querySelector('.study-core')).not.toBeNull();
    expect(container!.querySelector('[data-testid="study-verdict"]')).not.toBeNull();
    expect(container!.querySelectorAll('.option-rationale').length).toBeGreaterThan(0);
    expect(container!.textContent).toContain(TUTOR_KEY_POINT);
    expect(container!.querySelector('[data-testid="workbench-citation-btn"]')?.textContent).toContain(
      "Miller's Anesthesia",
    );
    expect(container!.querySelector('[data-testid="explain-create-card-btn"]')).not.toBeNull();
  });

  it('hiển thị SubmittedSessionSummary truth-telling, giữ revision khi Tạo Cloze và khởi tạo Cram/Tutor sửa sai', async () => {
    setViewportDesktop(false);
    const makeSubmitted3State = (activeOrdinal: number): StudySessionStateDto => {
      const base = makeTutorState(true, activeOrdinal);
      const item2 = {
        ...makeTutorItem(true, 2),
        sessionItemId: 102,
        itemOrdinal: 2,
        questionId: 102,
        questionRevisionId: 2002,
        externalId: 'MH-02',
        selectedOptionOrdinal: 2,
        isCorrect: false,
        isUnanswered: false,
        stem: 'Câu 2 bị trả lời sai.',
        attendingTip: 'Tip câu 2.',
        keyLearningPoint: 'Điểm nhớ câu 2 (rev 2002).',
      };
      const item3 = {
        ...makeTutorItem(true, 3),
        sessionItemId: 103,
        itemOrdinal: 3,
        questionId: 103,
        questionRevisionId: 3003,
        externalId: 'MH-03',
        selectedOptionOrdinal: null,
        isCorrect: false,
        isUnanswered: true,
        stem: 'Câu 3 bị bỏ trống.',
        attendingTip: 'Tip câu 3.',
        keyLearningPoint: 'Điểm nhớ câu 3 (rev 3003).',
      };
      return {
        session: {
          ...base.session,
          id: 'sess-submitted-3',
          mode: 'exam',
          status: 'submitted',
          totalItems: 3,
          currentItemOrdinal: activeOrdinal,
          answeredCount: 2,
          correctCount: 1,
          incorrectCount: 1,
          unansweredCount: 1,
          scorePercent: 33.3,
        },
        activeItem:
          activeOrdinal === 2 ? item2 : activeOrdinal === 3 ? item3 : makeTutorItem(true, 1),
        navItems: [
          {
            sessionItemId: 101,
            itemOrdinal: 1,
            questionId: 101,
            externalId: 'MH-01',
            isLocked: false,
            isFlagged: false,
            isSubmitted: true,
            hasDraft: true,
            draftOptionOrdinal: 1,
            isCorrect: true,
            isUnanswered: false,
            caseStepOrdinal: null,
            caseTotalSteps: null,
          },
          {
            sessionItemId: 102,
            itemOrdinal: 2,
            questionId: 102,
            externalId: 'MH-02',
            isLocked: false,
            isFlagged: false,
            isSubmitted: true,
            hasDraft: true,
            draftOptionOrdinal: 2,
            isCorrect: false,
            isUnanswered: false,
            caseStepOrdinal: null,
            caseTotalSteps: null,
          },
          {
            sessionItemId: 103,
            itemOrdinal: 3,
            questionId: 103,
            externalId: 'MH-03',
            isLocked: false,
            isFlagged: false,
            isSubmitted: true,
            hasDraft: false,
            draftOptionOrdinal: null,
            isCorrect: false,
            isUnanswered: true,
            caseStepOrdinal: null,
            caseTotalSteps: null,
          },
        ],
      };
    };

    mockedApi.studyGetSessionState
      .mockResolvedValueOnce(makeSubmitted3State(1))
      .mockResolvedValueOnce(makeSubmitted3State(2))
      .mockResolvedValueOnce(makeSubmitted3State(3));

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-submitted-3" />);
    });

    const summary = container!.querySelector('[data-testid="submitted-session-summary"]')!;
    expect(summary).not.toBeNull();
    expect(summary.querySelector('[data-testid="summary-correct-count"]')?.textContent).toContain('Đúng: 1');
    expect(summary.querySelector('[data-testid="summary-wrong-count"]')?.textContent).toContain('Sai: 1');
    expect(summary.querySelector('[data-testid="summary-unanswered-count"]')?.textContent).toContain('Bỏ trống: 1');
    expect(summary.textContent).not.toMatch(/streak|XP|huy hiệu/i);
    await act(async () => {
      summary.querySelector('summary')!.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(summary.querySelector('[data-testid="missed-item-2"]')?.textContent).toContain('Sai');
    expect(summary.querySelector('[data-testid="missed-item-3"]')?.textContent).toContain('Bỏ trống');

    // Tạo Cloze cho item 2 (không active) phải gọi studyGetSessionState để giữ pinned questionRevisionId
    const item2ClozeBtn = [...summary.querySelectorAll('[data-testid="missed-item-2"] button')].find(
      (b) => b.textContent?.includes('Tạo Cloze'),
    ) as HTMLButtonElement;
    await act(async () => {
      item2ClozeBtn.click();
    });
    expect(mockedApi.studyGetSessionState).toHaveBeenLastCalledWith('sess-submitted-3', 2);
    expect(mockedApi.qbankGetPreviewQuestion).not.toHaveBeenCalled();
    expect(container!.querySelector('.inline-cloze-drawer textarea')?.textContent).toContain(
      'Điểm nhớ câu 2 (rev 2002).',
    );
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('button[aria-label="Đóng khung tạo thẻ"]')!.click();
    });

    // Xem giải thích / PDF cho item 3 nhảy tới câu 3 và mở giải thích
    const item3JumpBtn = [...summary.querySelectorAll('[data-testid="missed-item-3"] button')].find(
      (b) => b.textContent?.includes('Xem giải thích / PDF'),
    ) as HTMLButtonElement;
    await act(async () => {
      item3JumpBtn.click();
    });
    expect(mockedApi.studyGetSessionState).toHaveBeenLastCalledWith('sess-submitted-3', 3);
    expect(container!.textContent).toContain('Điểm nhớ câu 3 (rev 3003).');
    await act(async () => container!.querySelector<HTMLButtonElement>('.exam-review-bar button')!.click());
    await act(async () => container!.querySelector<HTMLElement>('.exam-results summary')!.click());

    // Ôn cấp tốc câu sai (Không cập nhật FSRS)
    const cramState = makeTutorState(false, 1);
    cramState.session.id = 'practice:cram:missed-1';
    mockedApi.practiceCramQuestions.mockResolvedValueOnce({ kind: 'practice', state: cramState });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="summary-cram-missed-btn"]')!.click();
    });
    expect(mockedApi.practiceCramQuestions).toHaveBeenCalledWith([102, 103]);
    expect(container!.querySelector('.practice-notice')?.textContent).toContain(
      'Ôn cấp tốc, không cập nhật FSRS',
    );

    // #523 · Gia sư gom đủ cả câu sai (102) và câu bỏ trống (103), khớp với nhãn rõ ràng.
    mockedApi.studyGetSessionState.mockResolvedValueOnce(makeSubmitted3State(1));
    await act(async () => {
      root!.render(<WorkbenchView key="submitted-again" initialSessionId="sess-submitted-3" />);
    });
    const tutorMissedBtn = container!.querySelector<HTMLButtonElement>('[data-testid="summary-tutor-missed-btn"]')!;
    expect(tutorMissedBtn.textContent?.trim()).toBe('Tạo phiên Gia sư từ câu sai & trống');
    mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false, 1));
    await act(async () => {
      tutorMissedBtn.click();
    });
    expect(mockedApi.studyCreateSession).toHaveBeenCalledWith({
      mode: 'tutor',
      pool: 'all',
      questionIds: [102, 103],
      keepCaseOrder: false,
    });
  });

  it('autoStart Phiên nhanh gọi studyCreateSession trước loadSetupData để tránh tranh chấp DbManager', async () => {
    const callOrder: string[] = [];
    let resolveCreate!: (value: StudySessionStateDto) => void;
    mockedApi.studyCreateSession.mockImplementationOnce(() => {
      callOrder.push('studyCreateSession');
      return new Promise((resolve) => {
        resolveCreate = resolve;
      });
    });
    mockedApi.qbankGetFilterCatalog.mockImplementation(async () => {
      callOrder.push('qbankGetFilterCatalog');
      return FILTER_CATALOG;
    });
    mockedApi.studyListSessions.mockImplementation(async () => {
      callOrder.push('studyListSessions');
      return [];
    });

    await act(async () => {
      root!.render(
        <WorkbenchView
          initialLaunchPreset={{
            mode: 'tutor',
            pool: 'dueSrs',
            quickMode: true,
            questionLimit: 5,
            keepCaseOrder: false,
            autoStart: true,
            seq: 99,
          }}
        />,
      );
    });

    expect(callOrder).toEqual(['studyCreateSession']);
    expect(mockedApi.studyCreateSession).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'tutor',
        pool: 'dueSrs',
        quickMode: true,
        questionLimit: 5,
        keepCaseOrder: false,
      }),
    );

    await act(async () => {
      resolveCreate(makeTutorState(false, 1));
    });
    expect(callOrder[0]).toBe('studyCreateSession');
    expect(callOrder).toContain('qbankGetFilterCatalog');
  });

  it('hiển thị nút Phiên nhanh 5/10 câu trong StudySetupPanel với min-h-touch và khóa khi đang thi thử', async () => {
    await act(async () => {
      root!.render(<WorkbenchView />);
    });

    const btn5 = container!.querySelector<HTMLButtonElement>('[data-testid="setup-quick-study-5"]')!;
    const btn10 = container!.querySelector<HTMLButtonElement>('[data-testid="setup-quick-study-10"]')!;
    expect(btn5.className).toContain('min-h-touch');
    expect(btn10.className).toContain('min-h-touch');

    mockedApi.studyCreateSession.mockResolvedValueOnce(makeTutorState(false, 1));
    await act(async () => {
      btn5.click();
    });
    expect(mockedApi.studyCreateSession).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'tutor',
        pool: 'dueSrs',
        quickMode: true,
        questionLimit: 5,
        keepCaseOrder: false,
      }),
    );

    mockedApi.studyListSessions.mockResolvedValueOnce([
      {
        id: 'sess-exam-open',
        mode: 'exam',
        status: 'inProgress',
        title: 'Thi thử đang mở',
        keepCaseOrder: true,
        totalItems: 20,
        currentItemOrdinal: 1,
        timeLimitSeconds: 1800,
        startedEpochMs: 1000,
        deadlineEpochMs: 1801000,
        lastObservedEpochMs: 1000,
        remainingMs: 1800000,
        pausedEpochMs: null,
        submittedEpochMs: null,
        abandonedEpochMs: null,
        submissionReason: null,
        answeredCount: 0,
        correctCount: 0,
        incorrectCount: 0,
        unansweredCount: 20,
        scorePercent: null,
        createdAtUtc: '',
        updatedAtUtc: '',
      },
    ]);
    await act(async () => {
      root!.render(<WorkbenchView key="exam-locked-setup" />);
    });
    expect(container!.querySelector<HTMLButtonElement>('[data-testid="setup-quick-study-5"]')!.disabled).toBe(true);
    expect(container!.querySelector<HTMLButtonElement>('[data-testid="setup-quick-study-10"]')!.disabled).toBe(true);
    expect(container!.textContent).toContain('khóa Phiên nhanh');
  });

  it('SubmittedSessionSummary hiển thị trung thực khi 0 câu sai (100% đúng) và báo lỗi khi studyGetSessionState thất bại lúc Tạo Cloze', async () => {
    setViewportDesktop(false);
    const perfectState = makeTutorState(true, 1);
    perfectState.session.status = 'submitted';
    perfectState.session.totalItems = 1;
    perfectState.session.answeredCount = 1;
    perfectState.session.correctCount = 1;
    perfectState.session.incorrectCount = 0;
    perfectState.session.unansweredCount = 0;
    perfectState.session.scorePercent = 100;
    perfectState.navItems = [
      { ...perfectState.navItems[0], isSubmitted: true, isCorrect: true, isUnanswered: false },
    ];
    mockedApi.studyGetSessionState.mockResolvedValueOnce(perfectState);

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId={perfectState.session.id} />);
    });

    const summary = container!.querySelector('[data-testid="submitted-session-summary"]')!;
    expect(summary.querySelector('[data-testid="summary-correct-count"]')?.textContent).toContain('Đúng: 1');
    expect(summary.querySelector('[data-testid="summary-wrong-count"]')?.textContent).toContain('Sai: 0');
    expect(summary.querySelector('[data-testid="summary-unanswered-count"]')?.textContent).toContain('Bỏ trống: 0');
    expect(summary.textContent).toContain('Không có câu sai hoặc bỏ trống trong phiên này.');
    expect(summary.querySelector('[data-testid="summary-cram-missed-btn"]')).toBeNull();
    expect(summary.querySelector('[data-testid="summary-tutor-missed-btn"]')).toBeNull();

    // Case: missed item 2 whose studyGetSessionState rejects -> surfaces error and unlocks button
    const missedState = makeTutorState(true, 1);
    missedState.session.id = 'sess-missed-err';
    missedState.session.status = 'submitted';
    missedState.session.totalItems = 2;
    missedState.session.correctCount = 1;
    missedState.session.incorrectCount = 1;
    missedState.navItems = [
      { ...missedState.navItems[0], itemOrdinal: 1, isSubmitted: true, isCorrect: true, isUnanswered: false },
      { ...missedState.navItems[0], sessionItemId: 22, itemOrdinal: 2, questionId: 202, externalId: 'MH-02', isSubmitted: true, isCorrect: false, isUnanswered: false },
    ];
    mockedApi.studyGetSessionState
      .mockResolvedValueOnce(missedState)
      .mockRejectedValueOnce(new Error('Không tải được revision đã ghim'));

    await act(async () => {
      root!.render(<WorkbenchView key="missed-err" initialSessionId="sess-missed-err" />);
    });

    const clozeBtn = [...container!.querySelectorAll('[data-testid="missed-item-2"] button')].find(
      (b) => b.textContent?.includes('Tạo Cloze'),
    ) as HTMLButtonElement;
    await act(async () => {
      clozeBtn.click();
    });
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Chưa mở được câu hỏi để tạo thẻ. Hãy thử lại.');
    expect(clozeBtn.disabled).toBe(false);
    expect(container!.querySelector('.inline-cloze-drawer')).toBeNull();
  });

  it('autoStart khi studyCreateSession lỗi vẫn tải Setup và hiển thị thông báo lỗi sạch sẽ', async () => {
    mockedApi.studyCreateSession.mockRejectedValueOnce(new Error('no active questions matched the selected filters'));

    await act(async () => {
      root!.render(
        <WorkbenchView
          initialLaunchPreset={{
            mode: 'tutor',
            pool: 'dueSrs',
            quickMode: true,
            questionLimit: 5,
            keepCaseOrder: false,
            autoStart: true,
            seq: 101,
          }}
        />,
      );
    });

    expect(container!.querySelector('[data-testid="study-setup-panel"]')).not.toBeNull();
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Không có câu hỏi phù hợp');
  });

  it('autoStart không còn câu phù hợp thì báo cho App thay vì hiện lỗi (#339)', async () => {
    const onAutoStartEmpty = vi.fn();
    mockedApi.studyCreateSession.mockRejectedValueOnce('no active questions matched the selected filters');
    await act(async () => {
      root!.render(
        <WorkbenchView
          onAutoStartEmpty={onAutoStartEmpty}
          initialLaunchPreset={{ mode: 'tutor', pool: 'dueSrs', questionLimit: 5, autoStart: true, seq: 102 }}
        />,
      );
    });
    expect(onAutoStartEmpty).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[role="alert"]')).toBeNull();
  });

  it('cho phép Ôn cấp tốc câu sai ngay sau khi nộp một phiên practice:cram', async () => {
    setViewportDesktop(false);
    const submittedCram = makeTutorState(true, 1);
    submittedCram.session.id = 'practice:cram:first-1';
    submittedCram.session.status = 'submitted';
    submittedCram.session.incorrectCount = 1;
    submittedCram.navItems = [
      { ...submittedCram.navItems[0], isSubmitted: true, isCorrect: false, isUnanswered: false },
    ];
    mockedApi.practiceApply.mockResolvedValueOnce({ kind: 'practice', state: submittedCram });

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="practice:cram:first-1" />);
    });

    const nextCram = makeTutorState(false, 1);
    nextCram.session.id = 'practice:cram:second-2';
    mockedApi.practiceCramQuestions.mockResolvedValueOnce({ kind: 'practice', state: nextCram });

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="summary-cram-missed-btn"]')!.click();
    });

    expect(mockedApi.practiceCramQuestions).toHaveBeenCalledWith([101]);
    expect(container!.querySelector('.practice-notice')?.textContent).toContain('Ôn cấp tốc, không cập nhật FSRS');
    expect(container!.querySelector('[data-testid="submitted-session-summary"]')).toBeNull();
  });

  it('bỏ qua phản hồi muộn của Tạo Cloze từ phiên đã nộp trước khi đã chuyển sang phiên ôn mới', async () => {
    setViewportDesktop(false);
    const submitted = makeTutorState(true, 1);
    submitted.session.id = 'sess-old-submitted';
    submitted.session.status = 'submitted';
    submitted.session.totalItems = 2;
    submitted.session.correctCount = 1;
    submitted.session.incorrectCount = 1;
    submitted.navItems = [
      { ...submitted.navItems[0], itemOrdinal: 1, isSubmitted: true, isCorrect: true, isUnanswered: false },
      { ...submitted.navItems[0], sessionItemId: 22, itemOrdinal: 2, questionId: 202, externalId: 'MH-02', isSubmitted: true, isCorrect: false, isUnanswered: false },
    ];

    let resolveLate!: (dto: StudySessionStateDto) => void;
    const lateItem2: StudySessionStateDto = {
      ...submitted,
      activeItem: { ...makeTutorItem(true, 2), questionId: 202, externalId: 'MH-02', keyLearningPoint: 'Rò từ phiên cũ S1' },
    };
    mockedApi.studyGetSessionState
      .mockResolvedValueOnce(submitted)
      .mockImplementationOnce(() => new Promise<StudySessionStateDto>((resolve) => { resolveLate = resolve; }));

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-old-submitted" />);
    });

    const clozeBtn = [...container!.querySelectorAll('[data-testid="missed-item-2"] button')].find(
      (b) => b.textContent?.includes('Tạo Cloze'),
    ) as HTMLButtonElement;
    await act(async () => {
      clozeBtn.click();
    });

    const newCram = makeTutorState(false, 1);
    newCram.session.id = 'practice:cram:fresh-2';
    mockedApi.practiceCramQuestions.mockResolvedValueOnce({ kind: 'practice', state: newCram });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="summary-cram-missed-btn"]')!.click();
    });
    expect(container!.querySelector('.practice-notice')).not.toBeNull();

    // Now resolve the stale S1 studyGetSessionState response AFTER switching to newCram
    await act(async () => {
      resolveLate(lateItem2);
    });
    expect(container!.querySelector('.inline-cloze-drawer')).toBeNull();
  });

  it('mở Split View 2 cột ở Android tablet ngang 1200px, bàn giao PDF mượt khi xoay 1200 ↔ 752 và khóa trong Strict Exam', async () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
    const rotate = async (width: number) => {
      setViewportWidth(width);
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });
    };

    try {
      await rotate(1200);
      mockedApi.studyGetSessionState.mockResolvedValueOnce(makeTutorState(true, 1));
      mockedApi.knowledgeResolveCitation.mockResolvedValueOnce({
        bookId: BOOK_MILLER.id,
        bookTitle: BOOK_MILLER.title,
        pageIndex: 4,
        printedPage: '5',
        confidence: 'exact',
      });

      await act(async () => {
        root!.render(<WorkbenchView initialSessionId="sess-astra-split" />);
      });

      const subbar = container!.querySelector('.workbench-subbar')!;
      expect(subbar.textContent).toContain('Sách');
      expect(container!.querySelector('.split-pane')).toBeNull();

      // Mở trích dẫn PDF trên tablet ngang -> mở split-pane sang PDF và giữ đúng trang 5
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="workbench-citation-btn"]')!.click();
      });
      expect(container!.querySelector('.split-pane.is-docked')).not.toBeNull();
      expect(container!.querySelector('.splitter')).not.toBeNull();
      expect(container!.querySelector('.split-pane.is-docked [aria-pressed="true"]')?.textContent).toContain('tr. 5');
      expect(container!.querySelector('dialog.evidence-sheet')).toBeNull();

      // Lật sang trang 7 trước khi xoay ngang 1200px -> dọc 752px
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('.split-pane.is-docked button[aria-label="Trang sau"]')!.click();
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('.split-pane.is-docked button[aria-label="Trang sau"]')!.click();
      });
      expect(container!.querySelector('.split-pane.is-docked [aria-pressed="true"]')?.textContent).toContain('tr. 7');

      // Xoay ngang 1200px -> dọc 752px: đóng split-pane, mở evidence-sheet giữ nguyên Trang 7 không gọi libraryCloseBook
      mockedApi.libraryCloseBook.mockClear();
      await rotate(752);
      expect(container!.querySelector('.split-pane')).toBeNull();
      const sheet = container!.querySelector<HTMLDialogElement>('dialog.evidence-sheet.is-open');
      expect(sheet).not.toBeNull();
      expect(sheet!.textContent).toContain('Trang 7');
      expect(mockedApi.libraryCloseBook).not.toHaveBeenCalled();

      // Lật thêm sang Trang 9 trong sheet dọc rồi mở Cloze nháp từ highlight và chỉnh sửa trước khi xoay lại ngang
      await act(async () => {
        sheet!.querySelector<HTMLButtonElement>('button[aria-label="Trang sau"]')!.click();
      });
      await act(async () => {
        sheet!.querySelector<HTMLButtonElement>('button[aria-label="Trang sau"]')!.click();
      });
      expect(sheet!.textContent).toContain('Trang 9');

      mockedApi.libraryGetPageTextLayout.mockResolvedValue({
        page_index: 8,
        width_pt: 612,
        height_pt: 792,
        spans: [{ text: 'Dantrolene', x: 0.1, y: 0.2, w: 0.25, h: 0.03 }],
      });
      mockedApi.libraryCreateHighlight.mockResolvedValueOnce({
        id: 'hl-rotate-1',
        bookId: BOOK_MILLER.id,
        pageIndex: 8,
        rects: [{ x: 0.1, y: 0.2, w: 0.25, h: 0.03 }],
        colorKey: 'teal',
        quotedText: 'Dantrolene',
        noteText: '',
        termTags: [],
        createdMs: 2000,
        updatedMs: 2000,
      });
      const pageSurface = sheet!.querySelector('[data-page-canvas="8"]') as HTMLElement;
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
      const range = document.createRange();
      range.setStart(textSpan.firstChild!, 0);
      range.setEnd(textSpan.firstChild!, textSpan.textContent!.length);
      Object.defineProperty(range, 'getClientRects', {
        configurable: true,
        value: () => [
          { left: 60, top: 160, right: 210, bottom: 184, width: 150, height: 24, x: 60, y: 160, toJSON: () => ({}) },
        ],
      });
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);
      await act(async () => {
        document.dispatchEvent(new Event('selectionchange'));
      });
      const clozeBtn = sheet!.querySelector<HTMLButtonElement>('[data-testid="touch-cloze-btn-8"]')!;
      await act(async () => {
        clozeBtn.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
        sel.removeAllRanges();
      });
      await act(async () => {
        clozeBtn.click();
      });
      const mobileTa = sheet!.querySelector('.inline-cloze-drawer textarea') as HTMLTextAreaElement;
      expect(mobileTa).not.toBeNull();
      const setNativeTextarea = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      await act(async () => {
        setNativeTextarea.call(mobileTa, 'Nháp {{c1::Dantrolene}} giữ khi xoay');
        mobileTa.dispatchEvent(new Event('input', { bubbles: true }));
      });

      // Xoay ngược dọc 752px -> ngang 1200px: giữ nguyên tr. 9, giữ nguyên nháp Cloze, không bật hộp xác nhận rời và không closeBook
      mockedApi.libraryCloseBook.mockClear();
      await rotate(1200);
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(container!.querySelector('dialog.evidence-sheet')).toBeNull();
      const docked = container!.querySelector('.split-pane.is-docked');
      expect(docked).not.toBeNull();
      expect(docked!.textContent).toContain('tr. 9');
      expect((docked!.querySelector('.inline-cloze-drawer textarea') as HTMLTextAreaElement)?.value).toBe(
        'Nháp {{c1::Dantrolene}} giữ khi xoay',
      );
      expect(mockedApi.libraryCloseBook).not.toHaveBeenCalled();

      // Xoay lại dọc 752px: sheet vẫn giữ Trang 9 và bản nháp Cloze đang sửa
      await rotate(752);
      const sheetAgain = container!.querySelector<HTMLDialogElement>('dialog.evidence-sheet.is-open');
      expect(sheetAgain).not.toBeNull();
      expect(sheetAgain!.textContent).toContain('Trang 9');
      expect((sheetAgain!.querySelector('.inline-cloze-drawer textarea') as HTMLTextAreaElement)?.value).toBe(
        'Nháp {{c1::Dantrolene}} giữ khi xoay',
      );

      // Quay về ngang dưới StrictMode để kiểm tra bàn giao trang không bị double-effect làm mất trang
      await rotate(1200);
      mockedApi.studyGetSessionState.mockResolvedValue(makeTutorState(true, 1));
      mockedApi.knowledgeResolveCitation.mockResolvedValue({
        bookId: BOOK_MILLER.id,
        bookTitle: BOOK_MILLER.title,
        pageIndex: 4,
        printedPage: '5',
        confidence: 'exact',
      });
      await act(async () => {
        root!.render(
          <StrictMode>
            <WorkbenchView key="strictmode-astra" initialSessionId="sess-astra-strictmode" />
          </StrictMode>,
        );
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="workbench-citation-btn"]')!.click();
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('.split-pane.is-docked button[aria-label="Trang sau"]')!.click();
      });
      expect(container!.querySelector('.split-pane.is-docked [aria-pressed="true"]')?.textContent).toContain('tr. 6');
      await rotate(752);
      expect(container!.querySelector<HTMLDialogElement>('dialog.evidence-sheet.is-open')?.textContent).toContain(
        'Trang 6',
      );
      await rotate(1200);

      // Strict Exam ở Android ngang 1200px: khóa tuyệt đối Split View, Sách, Manh mối và Tạo Cloze
      const examState: StudySessionStateDto = {
        session: {
          ...makeTutorState(false, 1).session,
          id: 'sess-astra-exam',
          mode: 'exam',
          status: 'inProgress',
          remainingMs: 600_000,
        },
        activeItem: makeTutorItem(false, 1),
        navItems: [{ ...makeTutorState(false, 1).navItems[0], isSubmitted: false, isCorrect: null }],
      };
      mockedApi.studyGetSessionState.mockResolvedValueOnce(examState);
      await act(async () => {
        root!.render(<WorkbenchView key="astra-strict-exam" initialSessionId={examState.session.id} />);
      });
      expect(container!.querySelector('.split-pane')).toBeNull();
      expect(container!.querySelector('dialog.evidence-sheet')).toBeNull();
      expect(container!.querySelector('.workbench-subbar')?.textContent).not.toContain('Sách');
      expect(container!.querySelector('.workbench-subbar')?.textContent).not.toContain('Tạo Cloze');
    } finally {
      ua.mockRestore();
      setViewportWidth(1280);
    }
  });

  // Bỏ ca "phân tầng lời giải QBank (ASH-84-02)": PO06 hiển thị đủ lý do A-D ngay trong từng phương án, Điểm cốt lõi tại chỗ và bỏ tab Giải thích riêng (<details> phân tầng không còn tồn tại).
  it('PO06 (#197) · hiển thị lý do A–D tại chỗ, thuật ngữ bấm được trong lý do, Điểm cốt lõi, Lệch nguồn và danh sách thẻ liên kết', async () => {
    setViewportDesktop(true);
    const keyPoint =
      'Chi tiết cơ chế kênh RyR1 và truyền Dantrolene [LệchNguồn] Cần đối chiếu liều khởi đầu theo Miller 9e.';
    const item = {
      ...makeTutorItem(true, 1),
      questionId: 701,
      selectedOptionOrdinal: 2,
      draftOptionOrdinal: 2,
      isCorrect: false,
      options: makeTutorItem(true, 1).options.map((opt, idx) =>
        idx === 0
          ? { ...opt, rationale: 'Dantrolene ức chế kênh RyR1 trực tiếp.' }
          : opt,
      ),
      keyLearningPoint: keyPoint,
      keyLearningTermSpans: [
        {
          startUtf16: keyPoint.indexOf('Dantrolene'),
          endUtf16: keyPoint.indexOf('Dantrolene') + 'Dantrolene'.length,
          matchedText: 'Dantrolene',
          canonicalTerm: 'dantrolene',
          evidenceCount: 1,
        },
      ],
    };
    mockedApi.flashcardListByQuestion.mockResolvedValue([
      {
        id: 'card-po06-1',
        deckId: 'deck-default',
        deckName: 'Bộ thẻ mặc định',
        cardType: 'basic',
        front: 'Mặt trước mẫu',
        back: 'Mặt sau mẫu',
        clozeTemplate: null,
        extraNote: null,
        imageRefs: [],
        sourceKind: 'qbank',
        sourceRef: { questionExternalId: 'Q-701' },
        sourceQuestionId: 701,
        sourceHighlightId: null,
        bookId: null,
        bookTitle: null,
        pageIndex: null,
        isSuspended: false,
        dueEpochMs: 1_750_000_000_000,
        createdMs: 1_750_000_000_000,
        updatedMs: 1_750_000_000_000,
      },
    ]);
    mockedApi.studyGetSessionState.mockResolvedValueOnce({
      ...makeTutorState(true, 1),
      activeItem: item,
    });

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-po06-inline" />);
    });

    // Không tự mở split pane, không có tab Giải thích riêng
    expect(container!.querySelector('.split-pane')).toBeNull();
    // Kết luận một dòng phân biệt đúng/sai bằng chữ + biểu tượng
    const verdict = container!.querySelector('[data-testid="study-verdict"]')!;
    expect(verdict.textContent).toContain('Chưa đúng, đáp án là A');
    expect(verdict.querySelector('svg')).not.toBeNull();
    // Lý do A-D ngay trong từng phương án; thuật ngữ trong lý do KHÔNG lồng trong <button>
    const rationales = container!.querySelectorAll('.option-rationale');
    expect(rationales).toHaveLength(4);
    const termInRationale = rationales[0].querySelector<HTMLButtonElement>('button.term-link')!;
    expect(termInRationale).not.toBeNull();
    expect(termInRationale.closest('button.option-btn')).toBeNull();
    await act(async () => {
      termInRationale.click();
    });
    expect(mockedApi.knowledgeLookupTerm).toHaveBeenCalledWith('dantrolene');
    expect(container!.querySelector('.split-pane')).not.toBeNull();
    expect(container!.querySelector('.split-head')?.textContent).not.toContain('Giải thích');
    // Điểm cốt lõi, Mẹo lâm sàng, Lệch nguồn và thẻ liên kết ở dưới
    const core = container!.querySelector('.study-core')!;
    expect(core.textContent).toContain('Điểm cốt lõi');
    expect(core.querySelector('.study-tip-heading')!.textContent).toBe('Mẹo lâm sàng');
    expect(core.querySelector('.explain-discrepancy')?.textContent).toContain(
      'Cần đối chiếu liều khởi đầu theo Miller 9e.',
    );
    await act(async () => {
      core.querySelector<HTMLButtonElement>('[data-testid="explain-linked-cards-toggle"]')!.click();
    });
    expect(core.querySelector('[data-testid="explain-linked-cards-list"]')).not.toBeNull();
  });

  it('PO06 (#197) · Thi thử không lộ đáp án hay kết quả qua chữ, aria, class, title và data-*', async () => {
    setViewportDesktop(true);
    const baseItem = makeTutorItem(false, 1);
    const poisonedItem: StudySessionItemDetailDto = {
      ...baseItem,
      isSubmitted: false,
      isCorrect: false,
      isUnanswered: true,
      attendingTip: 'BI_MAT_ATTENDING_TIP',
      keyLearningPoint: 'BI_MAT_KEY_LEARNING_POINT',
      referenceSource: 'BI_MAT_REFERENCE_SOURCE',
      keyInfoPhrases: ['EtCO2 tăng vọt'],
      stemTermSpans: [
        {
          startUtf16: 0,
          endUtf16: 4,
          matchedText: 'Bệnh',
          canonicalTerm: 'benh-bi-mat',
          evidenceCount: 2,
        },
      ],
      previousAttempt: {
        submittedEpochMs: Date.now() - 86_400_000,
        selectedOptionOrdinal: 2,
        isCorrect: false,
        mode: 'tutor',
      },
      options: baseItem.options.map((opt, idx) => ({
        ...opt,
        isCorrect: idx === 0,
        rationale: `BI_MAT_RATIONALE_${idx + 1}`,
      })),
    };
    const examState: StudySessionStateDto = {
      session: {
        ...makeTutorState(false, 1).session,
        id: 'sess-po06-strict-leak',
        mode: 'exam',
        status: 'inProgress',
        remainingMs: 1_200_000,
      },
      activeItem: poisonedItem,
      navItems: [
        { ...makeTutorState(false, 1).navItems[0], isCorrect: true, isUnanswered: false, hasDraft: true },
        { ...makeTutorState(false, 1).navItems[1], isCorrect: false, isUnanswered: true },
      ],
    };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(examState);

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId={examState.session.id} />);
    });

    // Đồng hồ Thi thử luôn hiện và giữ đủ tên "Thi thử" (kể cả khi thu gọn tiền tố ở màn hẹp)
    const examClock = container!.querySelector('.study-exam-clock');
    expect(examClock?.textContent).toContain('Thi thử');
    expect(examClock?.textContent).toContain('20:00');
    expect(examClock?.querySelector('.study-clock-prefix')?.textContent).toContain('Thi thử');
    // Kiểm tra chữ toàn trang không chứa bất kỳ chuỗi nhạy cảm nào
    const text = container!.textContent ?? '';
    expect(text).not.toMatch(
      /BI_MAT_ATTENDING_TIP|BI_MAT_KEY_LEARNING_POINT|BI_MAT_REFERENCE_SOURCE|BI_MAT_RATIONALE|Đúng rồi|Chưa đúng|Điểm cốt lõi|Lần trước|Bạn nhớ câu này/i,
    );
    // Quét mọi phần tử DOM về aria-*, class, title, data-*
    const leakPattern = /is-correct|is-wrong|is-unanswered|is-good|is-bad|study-verdict|study-previous-attempt|study-core|option-rationale|BI_MAT|benh-bi-mat/i;
    for (const el of container!.querySelectorAll('*')) {
      for (const attr of Array.from(el.attributes)) {
        if (
          attr.name === 'class' ||
          attr.name === 'title' ||
          attr.name.startsWith('aria-') ||
          attr.name.startsWith('data-')
        ) {
          expect(attr.value, `${el.tagName}[${attr.name}]="${attr.value}"`).not.toMatch(leakPattern);
        }
      }
    }
    expect(container!.querySelector('.study-qs svg.lucide-check, .study-qs svg.lucide-x')).toBeNull();
    expect(container!.querySelector('.option-list svg.lucide-check, .option-list svg.lucide-x')).toBeNull();
    expect(container!.querySelector('button.term-link')).toBeNull();
    expect(container!.querySelector('.clue-mark')).toBeNull();
    const examQpick = container!.querySelector<HTMLSelectElement>('select.study-qpick');
    expect(examQpick).not.toBeNull();
    expect(examQpick!.innerHTML).not.toMatch(/(?::|,)\s*(?:Đúng|Sai|Bỏ trống)\b/i);
    expect(examQpick!.getAttribute('aria-label') ?? '').not.toMatch(/(?::|,)\s*(?:Đúng|Sai|Bỏ trống)\b/i);
  });

  it('PO06 (#197) · previousAttempt hiển thị đủ 5 dạng câu và ẩn khi null', async () => {
    setViewportDesktop(true);
    const nowYear = new Date().getFullYear();
    const sameYearDate = new Date(nowYear, 11, 3, 9, 0, 0).getTime();
    const prevYearDate = new Date(nowYear - 1, 11, 3, 9, 0, 0).getTime();

    const cases: Array<{
      name: string;
      prev: StudySessionItemDetailDto['previousAttempt'];
      picked: number;
      isCorrect: boolean;
      expected: string | null;
    }> = [
      {
        name: 'lặp lựa chọn sai cũ',
        prev: { submittedEpochMs: sameYearDate, selectedOptionOrdinal: 2, isCorrect: false, mode: 'tutor' },
        picked: 2,
        isCorrect: false,
        expected: 'Lần trước, 3/12, bạn cũng chọn B. Hãy đọc kỹ vì sao B chưa đúng.',
      },
      {
        name: 'đã sửa được câu sai cũ',
        prev: { submittedEpochMs: sameYearDate, selectedOptionOrdinal: 2, isCorrect: false, mode: 'tutor' },
        picked: 1,
        isCorrect: true,
        expected: 'Lần trước, 3/12, bạn chọn B. Lần này bạn đã sửa được.',
      },
      {
        name: 'trung tính cùng năm',
        prev: { submittedEpochMs: sameYearDate, selectedOptionOrdinal: 1, isCorrect: true, mode: 'exam' },
        picked: 1,
        isCorrect: true,
        expected: 'Lần trước, 3/12, bạn chọn A.',
      },
      {
        name: 'lần trước bỏ trống',
        prev: { submittedEpochMs: sameYearDate, selectedOptionOrdinal: null, isCorrect: false, mode: 'exam' },
        picked: 1,
        isCorrect: true,
        expected: 'Lần trước, 3/12, bạn bỏ trống.',
      },
      {
        name: 'khác năm ghi cả năm',
        prev: { submittedEpochMs: prevYearDate, selectedOptionOrdinal: 2, isCorrect: true, mode: 'tutor' },
        picked: 1,
        isCorrect: true,
        expected: `Lần trước, 3/12/${nowYear - 1}, bạn chọn B.`,
      },
      {
        name: 'null không hiện',
        prev: null,
        picked: 1,
        isCorrect: true,
        expected: null,
      },
    ];

    for (const c of cases) {
      const state = makeTutorState(true, 1);
      state.activeItem = {
        ...state.activeItem,
        selectedOptionOrdinal: c.picked,
        draftOptionOrdinal: c.picked,
        isCorrect: c.isCorrect,
        previousAttempt: c.prev,
      };
      mockedApi.studyGetSessionState.mockResolvedValueOnce(state);
      await act(async () => {
        root!.render(<WorkbenchView key={`prev-${c.name}`} initialSessionId={`sess-prev-${c.name}`} />);
      });
      const el = container!.querySelector('[data-testid="study-previous-attempt"]');
      if (c.expected === null) {
        expect(el, c.name).toBeNull();
      } else {
        expect(el?.textContent, c.name).toBe(c.expected);
      }
    }
  });

  it('PO06 (#197) · xoay màn 1200 ↔ 752 ↔ 390 giữ nguyên lựa chọn, gạch bỏ, đánh dấu và trạng thái chấm', async () => {
    setViewportWidth(1200);
    const state = makeTutorState(false, 1);
    mockedApi.studyGetSessionState.mockResolvedValueOnce(state);
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-po06-rotate" />);
    });

    const opts = () => container!.querySelectorAll<HTMLButtonElement>('.option-btn');
    await act(async () => {
      opts()[1].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      opts()[0].click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.study-flag-btn')!.click();
    });
    expect(opts()[0].classList.contains('is-selected')).toBe(true);
    expect(opts()[1].classList.contains('is-struck')).toBe(true);
    expect(container!.querySelector('.study-flag-btn')?.getAttribute('aria-pressed')).toBe('true');

    for (const width of [752, 390, 1200]) {
      setViewportWidth(width);
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(opts()[0].classList.contains('is-selected')).toBe(true);
      expect(opts()[1].classList.contains('is-struck')).toBe(true);
      expect(container!.querySelector('.study-flag-btn')?.getAttribute('aria-pressed')).toBe('true');
    }
  });

  it('PO06 (#197) · bộ gõ tiếng Việt IME (isComposing, keyCode 229, ô nhập) bỏ qua phím tắt 1-4, Enter, H, C', async () => {
    setViewportDesktop(true);
    mockedApi.studyGetSessionState.mockResolvedValueOnce(makeTutorState(false, 1));
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-po06-ime" />);
    });

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', isComposing: true, bubbles: true }));
      const ev229 = new KeyboardEvent('keydown', { key: '2', bubbles: true });
      Object.defineProperty(ev229, 'keyCode', { value: 229 });
      window.dispatchEvent(ev229);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', isComposing: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', isComposing: true, bubbles: true }));
    });

    const opts = container!.querySelectorAll<HTMLButtonElement>('.option-btn');
    expect(opts[0].getAttribute('aria-checked')).toBe('false');
    expect(opts[1].getAttribute('aria-checked')).toBe('false');
    expect(container!.querySelector('.inline-cloze-drawer')).toBeNull();
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
  });

  it('PO06 (#197) · ca lâm sàng nhiều bước: khóa bước sau, thu/mở bối cảnh và mở khóa khi bấm Khóa bước', async () => {
    setViewportDesktop(true);
    const step1 = makeTutorItem(false, 1);
    step1.caseContext = {
      caseRevisionId: 901,
      caseExternalId: 'CASE-PO06-1',
      scenarioBase: 'Bệnh nhân nam 28 tuổi gây mê Sevoflurane, EtCO2 tăng 85 mmHg.',
      stepOrdinal: 1,
      totalSteps: 2,
      stepNewInfo: null,
      previousStepItemOrdinal: null,
    };
    const step2Locked: StudySessionItemDetailDto = {
      ...makeTutorItem(false, 2),
      isLocked: true,
      caseContext: {
        caseRevisionId: 901,
        caseExternalId: 'CASE-PO06-1',
        scenarioBase: 'Bệnh nhân nam 28 tuổi gây mê Sevoflurane, EtCO2 tăng 85 mmHg.',
        stepOrdinal: 2,
        totalSteps: 2,
        stepNewInfo: 'Sau 5 phút nhiệt độ lõi tăng lên 39,8°C.',
        previousStepItemOrdinal: 1,
      },
    };
    const step1LockedState: StudySessionStateDto = {
      session: { ...makeTutorState(false, 1).session, id: 'sess-po06-case', mode: 'exam', remainingMs: 900_000 },
      activeItem: { ...step1, isSubmitted: true, draftOptionOrdinal: 1, selectedOptionOrdinal: 1 },
      navItems: [
        { ...makeTutorState(false, 1).navItems[0], caseStepOrdinal: 1, caseTotalSteps: 2, isSubmitted: true, hasDraft: true },
        { ...makeTutorState(false, 1).navItems[1], caseStepOrdinal: 2, caseTotalSteps: 2, isLocked: false },
      ],
    };
    const initialState: StudySessionStateDto = {
      session: { ...makeTutorState(false, 1).session, id: 'sess-po06-case', mode: 'exam', remainingMs: 900_000 },
      activeItem: step1,
      navItems: [
        { ...makeTutorState(false, 1).navItems[0], caseStepOrdinal: 1, caseTotalSteps: 2 },
        { ...makeTutorState(false, 1).navItems[1], caseStepOrdinal: 2, caseTotalSteps: 2, isLocked: true },
      ],
    };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(initialState);
    mockedApi.studyLockExamCaseStep.mockResolvedValueOnce(step1LockedState);

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-po06-case" />);
    });

    // Thu gọn / mở rộng bối cảnh bệnh án
    const foldBtn = container!.querySelector<HTMLButtonElement>('[aria-controls="case-scenario"]')!;
    const scenarioEl = container!.querySelector<HTMLElement>('#case-scenario')!;
    expect(scenarioEl.hidden).toBe(false);
    await act(async () => { foldBtn.click(); });
    expect(scenarioEl.hidden).toBe(true);
    await act(async () => { foldBtn.click(); });
    expect(scenarioEl.hidden).toBe(false);

    // Chọn bước 1 và Khóa bước -> mở khóa bước 2 nhưng không lộ đáp án Thi thử
    await act(async () => {
      container!.querySelectorAll<HTMLButtonElement>('.option-btn')[0].click();
    });
    const lockBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('.workbench-action-bar button')).find(
      (b) => b.textContent?.includes('Khóa bước'),
    )!;
    await act(async () => { lockBtn.click(); });
    expect(mockedApi.studyLockExamCaseStep).toHaveBeenCalledWith('sess-po06-case', 1, 1);
    expect(container!.querySelectorAll<HTMLButtonElement>('.option-btn')[0].disabled).toBe(true);
    expect(container!.querySelector('[data-testid="study-verdict"]')).toBeNull();

    // Khi mở câu bị khóa: hiện banner khóa và nút Về bước đang mở
    mockedApi.studyGetSessionState.mockResolvedValueOnce({ ...initialState, activeItem: step2Locked });
    await act(async () => {
      root!.render(<WorkbenchView key="locked-case-view" initialSessionId="sess-po06-case-locked" />);
    });
    expect(container!.textContent).toContain('Bước 2/2 đang khóa');
  });

  it('PO06 (#197) · câu dài (> 260 ký tự) dùng cỡ chữ đọc thường, không để khung hình trống và mở ảnh phóng lớn', async () => {
    setViewportDesktop(true);
    const longStemText =
      'Bệnh nhân nữ 64 tuổi tiền sử tăng huyết áp, đái tháo đường type 2, suy thận mạn giai đoạn 3b chuẩn bị phẫu thuật nội soi cắt túi mật dưới gây mê toàn thân. Sau khởi mê với Propofol, Fentanyl và Rocuronium 0,6 mg/kg, bệnh nhân xuất hiện tụt huyết áp 76/42 mmHg, nhịp tim 118 lần/phút và SpO2 giảm còn 91%. Xử trí ưu tiên đầu tiên là gì?';
    expect(longStemText.length).toBeGreaterThan(260);

    // 1. Câu dài không có hình -> có lớp is-long, không có .study-plate trống
    const longItemNoMedia = { ...makeTutorItem(false, 1), stem: longStemText, media: [] };
    mockedApi.studyGetSessionState.mockResolvedValueOnce({
      ...makeTutorState(false, 1),
      activeItem: longItemNoMedia,
    });
    await act(async () => {
      root!.render(<WorkbenchView key="long-no-media" initialSessionId="sess-po06-long" />);
    });
    const longHeading = container!.querySelector<HTMLHeadingElement>('h1.study-stem')!;
    expect(longHeading.classList.contains('is-long')).toBe(true);
    expect(longHeading.classList.contains('reading-copy')).toBe(true);
    expect(longHeading.classList.contains('text-reading')).toBe(true);
    expect(container!.querySelector('.study-plate')).toBeNull();

    // 2. Câu ngắn có hình -> cỡ tiêu đề text-headline (không is-long), bấm ảnh mở hộp phóng lớn
    const shortWithMedia = {
      ...makeTutorItem(false, 1),
      media: [
        {
          ordinal: 1,
          assetSha256: SVG_SHA,
          width: 640,
          height: 360,
          caption: 'Đường biểu diễn EtCO2',
        },
      ],
    };
    mockedApi.studyGetSessionState.mockResolvedValueOnce({
      ...makeTutorState(false, 1),
      activeItem: shortWithMedia,
    });
    await act(async () => {
      root!.render(<WorkbenchView key="short-media" initialSessionId="sess-po06-short-media" />);
    });
    const shortHeading = container!.querySelector<HTMLHeadingElement>('h1.study-stem')!;
    expect(shortHeading.classList.contains('is-long')).toBe(false);
    expect(shortHeading.classList.contains('text-headline')).toBe(true);
    const mediaBtn = container!.querySelector<HTMLButtonElement>('.study-plate-zoom')!;
    expect(mediaBtn).not.toBeNull();
    await act(async () => { mediaBtn.click(); });
    const lightbox = container!.querySelector<HTMLDialogElement>('dialog.study-lightbox');
    expect(lightbox?.open).toBe(true);
    expect(lightbox?.querySelector('img')?.getAttribute('src')).toContain('scale=3000');
    await act(async () => {
      lightbox!.querySelector<HTMLButtonElement>('[aria-label="Đóng hình phóng to"]')!.click();
    });
    expect(container!.querySelector('dialog.study-lightbox')).toBeNull();
  });

  it('PO06 (#197) · phiên dài 200 câu dùng dải cửa sổ trượt và giữ đủ 200 lựa chọn trong bộ chọn màn hẹp', async () => {
    setViewportDesktop(true);
    const baseNav = makeTutorState(false, 1).navItems[0];
    const nav200 = Array.from({ length: 200 }, (_, i) => ({
      ...baseNav,
      sessionItemId: 1000 + i,
      itemOrdinal: i + 1,
      questionId: 1000 + i,
      externalId: `Q-${i + 1}`,
      isSubmitted: i < 50,
      isCorrect: i < 50 ? i % 2 === 0 : null,
      isUnanswered: false,
    }));
    const state200: StudySessionStateDto = {
      session: {
        ...makeTutorState(false, 1).session,
        id: 'sess-po06-200',
        totalItems: 200,
        currentItemOrdinal: 100,
      },
      activeItem: { ...makeTutorItem(false, 100), sessionItemId: 1099, itemOrdinal: 100 },
      navItems: nav200,
    };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(state200);
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-po06-200" />);
    });

    const stripButtons = container!.querySelectorAll<HTMLButtonElement>('.study-qs .study-qs-btn');
    expect(stripButtons.length).toBeLessThanOrEqual(15);
    expect(stripButtons.length).toBeGreaterThanOrEqual(11);
    expect(container!.querySelector('.study-qs [aria-current="step"]')?.textContent).toContain('100');
    expect(container!.querySelectorAll('.study-qs .study-qs-gap')).toHaveLength(2);
    // Bộ chọn màn hẹp có đủ 200 câu và nhãn gọn "Câu 100/200" kèm trạng thái đầy đủ trong aria-label
    const select = container!.querySelector<HTMLSelectElement>('select.study-qpick')!;
    expect(select.options).toHaveLength(200);
    expect(select.value).toBe('100');
    expect(select.getAttribute('aria-label')).toContain('Câu 100/200');
    expect(container!.querySelector('.study-qpick-compact')?.textContent).toBe('Câu 100/200');

    // Nhảy về câu 1 bằng nút đầu dải -> tiêu điểm chuyển tới câu hỏi mới không cuộn giật
    mockedApi.studyGetSessionState.mockResolvedValueOnce({
      ...state200,
      session: { ...state200.session, currentItemOrdinal: 1 },
      activeItem: { ...makeTutorItem(false, 1), sessionItemId: 1000, itemOrdinal: 1 },
    });
    await act(async () => {
      stripButtons[0].click();
    });
    expect(mockedApi.studyGetSessionState).toHaveBeenLastCalledWith('sess-po06-200', 1);
    expect(document.activeElement).toBe(container!.querySelector('h1.study-stem'));
  });

  it('#241 · nav.study-qs đo bề rộng nút 48px trên máy cảm ứng ở 960/1024px, không cắt câu và luôn hiện nút sang nhóm sau', async () => {
    setViewportDesktop(true);
    const oldMatchMedia = window.matchMedia;
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(any-pointer: coarse)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const clientWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const getRectOrig = HTMLElement.prototype.getBoundingClientRect;
    let simulatedNavW = 393; // bề rộng .study-nav-center đo thực tế ở w=960
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        if (this instanceof HTMLElement && this.classList.contains('study-nav-center')) return simulatedNavW;
        if (this instanceof HTMLElement && this.classList.contains('study-qs')) return simulatedNavW;
        return clientWidthDesc?.get ? clientWidthDesc.get.call(this) : 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this instanceof HTMLElement && (this.classList.contains('study-qs-btn') || this.classList.contains('study-qs-gap'))) {
        return { x: 0, y: 0, left: 0, top: 0, right: 48, bottom: 48, width: 48, height: 48, toJSON: () => ({}) };
      }
      return getRectOrig.call(this);
    };

    try {
      const baseNav = makeTutorState(false, 1).navItems[0];
      const nav10 = Array.from({ length: 10 }, (_, i) => ({
        ...baseNav,
        sessionItemId: 2000 + i,
        itemOrdinal: i + 1,
        questionId: 2000 + i,
        externalId: `Q-${i + 1}`,
        isSubmitted: false,
        isCorrect: null,
        isUnanswered: false,
      }));
      const state10: StudySessionStateDto = {
        session: {
          ...makeTutorState(false, 1).session,
          id: 'sess-241-qs',
          totalItems: 10,
          currentItemOrdinal: 1,
        },
        activeItem: { ...makeTutorItem(false, 1), sessionItemId: 2000, itemOrdinal: 1 },
        navItems: nav10,
      };
      mockedApi.studyGetSessionState.mockResolvedValueOnce(state10);
      await act(async () => {
        root!.render(<WorkbenchView initialSessionId="sess-241-qs" />);
      });

      const qs = container!.querySelector<HTMLElement>('nav.study-qs')!;
      const items960 = Array.from(qs.children);
      expect(items960.length).toBeLessThanOrEqual(7);
      expect(items960.length * 48 + (items960.length - 1) * 2).toBeLessThanOrEqual(393);
      const nextGap = qs.querySelector<HTMLButtonElement>('.study-qs-gap')!;
      expect(nextGap).not.toBeNull();
      expect(nextGap.getAttribute('aria-label')).toContain('Tới nhóm câu sau');

      // Bấm nút sang nhóm sau nhảy tới câu bị thu gọn (câu 6).
      mockedApi.studyGetSessionState.mockResolvedValueOnce({
        ...state10,
        session: { ...state10.session, currentItemOrdinal: 6 },
        activeItem: { ...makeTutorItem(false, 6), sessionItemId: 2005, itemOrdinal: 6 },
      });
      await act(async () => { nextGap.click(); });
      expect(mockedApi.studyGetSessionState).toHaveBeenLastCalledWith('sess-241-qs', 6);

      // Ở 1024px (clientWidth = 457): tối đa 9 nút 48px (448px <= 457px), vẫn có lối tới mọi câu.
      simulatedNavW = 457;
      await act(async () => { window.dispatchEvent(new Event('resize')); });
      const items1024 = Array.from(qs.children);
      expect(items1024.length).toBeLessThanOrEqual(9);
      expect(items1024.length * 48 + (items1024.length - 1) * 2).toBeLessThanOrEqual(457);
    } finally {
      HTMLElement.prototype.getBoundingClientRect = getRectOrig;
      if (clientWidthDesc) Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidthDesc);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      vi.stubGlobal('matchMedia', oldMatchMedia);
    }
  });

  it('PO06 (#197) · Kiểm tra chỉ bật khi thật sự đã chọn phương án, không dùng dấu chấm giữa trong màn học', async () => {
    setViewportDesktop(true);
    const unpickedState = makeTutorState(false, 1);
    unpickedState.session.title = 'Cấp cứu Gây mê, Sốt cao ác tính';
    mockedApi.studyGetSessionState.mockResolvedValueOnce(unpickedState);
    await act(async () => {
      root!.render(<WorkbenchView key="po06-pick-guard" initialSessionId="sess-po06-pick-guard" />);
    });

    const checkBtn = () =>
      Array.from(container!.querySelectorAll<HTMLButtonElement>('.workbench-action-bar button')).find((b) =>
        b.textContent?.includes('Kiểm tra'),
      )!;
    expect(container!.querySelectorAll('.option-btn.is-selected')).toHaveLength(0);
    expect(checkBtn().disabled).toBe(true);
    expect(container!.querySelector('[data-study-shell]')?.textContent).not.toContain('·');

    await act(async () => {
      container!.querySelectorAll<HTMLButtonElement>('.option-btn')[0].click();
    });
    expect(container!.querySelectorAll('.option-btn.is-selected')).toHaveLength(1);
    expect(checkBtn().disabled).toBe(false);

    // Khôi phục draftOptionOrdinal sẵn có -> Kiểm tra phải bật ngay
    const draftedState = makeTutorState(false, 1);
    draftedState.session.title = 'Cấp cứu Gây mê, Sốt cao ác tính';
    draftedState.activeItem = { ...draftedState.activeItem, draftOptionOrdinal: 2 };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(draftedState);
    await act(async () => {
      root!.render(<WorkbenchView key="po06-draft-ready" initialSessionId="sess-po06-draft-ready" />);
    });
    expect(container!.querySelectorAll('.option-btn.is-selected')).toHaveLength(1);
    expect(checkBtn().disabled).toBe(false);
  });

  it('SubmittedSessionSummary (ASH-84-02): thu gọn Tổng kết 1 hàng mặc định đóng và mở danh sách câu sai khi chạm', async () => {
    setViewportDesktop(false);
    const submittedState: StudySessionStateDto = {
      ...makeTutorState(true, 1),
      session: {
        ...makeTutorState(true, 1).session,
        id: 'sess-summary-drawer-89',
        status: 'submitted',
        totalItems: 3,
        answeredCount: 2,
        correctCount: 1,
        incorrectCount: 1,
        unansweredCount: 1,
      },
      navItems: [
        { ...makeTutorState(true, 1).navItems[0], itemOrdinal: 1, isSubmitted: true, isCorrect: true, isUnanswered: false },
        { ...makeTutorState(true, 1).navItems[1], sessionItemId: 202, itemOrdinal: 2, questionId: 202, externalId: 'MH-02', isSubmitted: true, isCorrect: false, isUnanswered: false },
        { ...makeTutorState(true, 1).navItems[1], sessionItemId: 203, itemOrdinal: 3, questionId: 203, externalId: 'MH-03', isSubmitted: true, isCorrect: false, isUnanswered: true },
      ],
    };

    mockedApi.studyGetSessionState.mockResolvedValue(submittedState);

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-summary-drawer-89" />);
    });

    const summary = container!.querySelector('[data-testid="submitted-session-summary"]')!;
    const drawer = summary.querySelector<HTMLDetailsElement>('[data-testid="submitted-missed-drawer"]')!;
    expect(drawer).not.toBeNull();
    expect(drawer.open).toBe(false);
    expect(summary.querySelector('[data-testid="summary-correct-count"]')?.textContent).toContain('Đúng: 1');
    expect(summary.querySelector('[data-testid="summary-wrong-count"]')?.textContent).toContain('Sai: 1');
    expect(summary.querySelector('[data-testid="summary-unanswered-count"]')?.textContent).toContain('Bỏ trống: 1');

    await act(async () => {
      drawer.querySelector('summary')!.click();
    });
    expect(drawer.open).toBe(true);

    // Chạm Xem giải thích / PDF làm thay đổi activeOrdinal nhưng ngăn kéo vẫn giữ trạng thái mở
    const jumpBtn = [...summary.querySelectorAll('[data-testid="missed-item-2"] button')].find((b) =>
      b.textContent?.includes('Xem giải thích / PDF'),
    ) as HTMLButtonElement;
    await act(async () => {
      jumpBtn.click();
    });
    expect(summary.querySelector<HTMLDetailsElement>('[data-testid="submitted-missed-drawer"]')!.open).toBe(true);
    await act(async () => { window.dispatchEvent(new Event('resource-back', { cancelable: true })); });
    expect(drawer.open).toBe(false);
    expect(document.activeElement).toBe(drawer.querySelector('summary'));
  });

  it('Major-1 (#197) · khóa đồng bộ chặn bấm đúp, bỏ qua phản hồi muộn khi đổi phiên và trả trạng thái bận khi IPC lỗi', async () => {
    setViewportDesktop(true);
    const tutorDraft = makeTutorState(false, 1);
    tutorDraft.session.id = 'sess-race-tutor';
    tutorDraft.activeItem = { ...tutorDraft.activeItem, draftOptionOrdinal: 1 };
    const tutorGraded = makeTutorState(true, 1);
    tutorGraded.session.id = 'sess-race-tutor';
    tutorGraded.activeItem = {
      ...tutorGraded.activeItem,
      keyLearningPoint: 'SECRET_TUTOR_LATE_RESPONSE',
    };
    const examState: StudySessionStateDto = {
      session: {
        ...makeTutorState(false, 1).session,
        id: 'sess-race-exam',
        mode: 'exam',
        status: 'inProgress',
        remainingMs: 600_000,
      },
      activeItem: { ...makeTutorItem(false, 1), stem: 'Câu thi thử mới không được bị ghi đè.' },
      navItems: makeTutorState(false, 1).navItems,
    };

    let resolveLateSubmit!: (v: StudySessionStateDto) => void;
    const lateSubmitPromise = new Promise<StudySessionStateDto>((resolve) => {
      resolveLateSubmit = resolve;
    });
    mockedApi.studyGetSessionState.mockResolvedValueOnce(tutorDraft);
    mockedApi.studySubmitTutorItem.mockReturnValueOnce(lateSubmitPromise);

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-race-tutor" initialSessionSeq={1} />);
    });

    // Bấm đúp "Kiểm tra" đồng bộ trước khi React render lại -> chỉ gửi 1 IPC
    const checkBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('.workbench-action-bar button')).find(
      (b) => b.textContent?.includes('Kiểm tra'),
    )!;
    await act(async () => {
      checkBtn.click();
      checkBtn.click();
    });
    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledTimes(1);

    // Đổi sang phiên Thi thử trong lúc Gia sư đang chờ phản hồi
    mockedApi.studyGetSessionState.mockResolvedValueOnce(examState);
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-race-exam" initialSessionSeq={2} />);
    });
    expect(container!.textContent).toContain('Câu thi thử mới không được bị ghi đè.');

    // Phản hồi muộn từ Gia sư về -> phải bị bỏ qua, không ghi đè Thi thử và không kẹt bận
    await act(async () => {
      resolveLateSubmit(tutorGraded);
      await Promise.resolve();
    });
    expect(container!.textContent).toContain('Câu thi thử mới không được bị ghi đè.');
    expect(container!.textContent).not.toContain('SECRET_TUTOR_LATE_RESPONSE');
    expect(container!.querySelector('[data-testid="study-verdict"]')).toBeNull();
    // Thi thử vẫn hoạt động bình thường (không bị kẹt busy)
    await act(async () => {
      container!.querySelectorAll<HTMLButtonElement>('.option-btn')[0].click();
    });
    expect(container!.querySelectorAll<HTMLButtonElement>('.option-btn')[0].classList.contains('is-selected')).toBe(true);

    // Nhánh lỗi IPC: studySubmitTutorItem lỗi -> hiển thị lỗi và nhả khóa bận để thử lại thành công
    const tutorRetry = makeTutorState(false, 1);
    tutorRetry.session.id = 'sess-race-err';
    tutorRetry.activeItem = { ...tutorRetry.activeItem, draftOptionOrdinal: 1 };
    const tutorRetryDone = makeTutorState(true, 1);
    tutorRetryDone.session.id = 'sess-race-err';
    mockedApi.studyGetSessionState.mockResolvedValueOnce(tutorRetry);
    mockedApi.studySubmitTutorItem
      .mockRejectedValueOnce(new Error('Lỗi chấm tạm thời'))
      .mockResolvedValueOnce(tutorRetryDone);

    await act(async () => {
      root!.render(<WorkbenchView key="retry-err" initialSessionId="sess-race-err" initialSessionSeq={3} />);
    });
    const retryBtn = () =>
      Array.from(container!.querySelectorAll<HTMLButtonElement>('.workbench-action-bar button')).find((b) =>
        b.textContent?.includes('Kiểm tra'),
      )!;
    await act(async () => {
      retryBtn().click();
    });
    expect(container!.textContent).toContain('Chưa nộp được câu trả lời. Hãy thử lại.');
    expect(retryBtn().disabled).toBe(false);
    await act(async () => {
      retryBtn().click();
    });
    expect(container!.querySelector('[data-testid="study-verdict"]')).not.toBeNull();

    // Nhánh lỗi + bấm đúp cho studyPauseTutorSession -> chỉ gọi 1 lần mỗi lượt và thử lại được
    let rejectPause!: (e: Error) => void;
    mockedApi.studyPauseTutorSession
      .mockImplementationOnce(
        () =>
          new Promise((_, rej) => {
            rejectPause = rej;
          }),
      )
      .mockResolvedValueOnce({ ...tutorRetryDone.session, status: 'paused' });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.study-tools-trigger')!.click();
    });
    const pauseBtn = () =>
      Array.from(container!.querySelectorAll<HTMLButtonElement>('.study-tools button')).find((b) =>
        b.textContent?.includes('Tạm dừng'),
      )!;
    await act(async () => {
      pauseBtn().click();
      pauseBtn().click();
    });
    expect(mockedApi.studyPauseTutorSession).toHaveBeenCalledTimes(1);
    await act(async () => {
      rejectPause(new Error('Tạm dừng thất bại'));
      await Promise.resolve();
    });
    expect(container!.textContent).toContain('Chưa tạm dừng hoặc tiếp tục được phiên. Hãy thử lại.');
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.study-tools-trigger')!.click();
    });
    await act(async () => {
      pauseBtn().click();
    });
    expect(mockedApi.studyPauseTutorSession).toHaveBeenCalledTimes(2);
    expect(container!.textContent).toContain('Phiên Gia sư đang tạm dừng');

    // Nhánh lỗi + bấm đúp cho studyLockExamCaseStep -> chỉ gọi 1 lần và nhả bận khi lỗi
    const caseStep1 = makeTutorItem(false, 1);
    caseStep1.draftOptionOrdinal = 1;
    caseStep1.caseContext = {
      caseRevisionId: 910,
      caseExternalId: 'CASE-RACE',
      scenarioBase: 'Ca thi thử khóa bước.',
      stepOrdinal: 1,
      totalSteps: 2,
      stepNewInfo: null,
      previousStepItemOrdinal: null,
    };
    const examCaseLockInit: StudySessionStateDto = {
      session: { ...makeTutorState(false, 1).session, id: 'sess-lock-err', mode: 'exam', remainingMs: 600_000 },
      activeItem: caseStep1,
      navItems: [
        { ...makeTutorState(false, 1).navItems[0], caseStepOrdinal: 1, caseTotalSteps: 2 },
        { ...makeTutorState(false, 1).navItems[1], caseStepOrdinal: 2, caseTotalSteps: 2, isLocked: true },
      ],
    };
    const examCaseLocked: StudySessionStateDto = {
      ...examCaseLockInit,
      activeItem: { ...caseStep1, isSubmitted: true, selectedOptionOrdinal: 1 },
    };
    let rejectLock!: (e: Error) => void;
    mockedApi.studyGetSessionState.mockResolvedValueOnce(examCaseLockInit);
    mockedApi.studyLockExamCaseStep
      .mockImplementationOnce(
        () =>
          new Promise((_, rej) => {
            rejectLock = rej;
          }),
      )
      .mockResolvedValueOnce(examCaseLocked);
    await act(async () => {
      root!.render(<WorkbenchView key="lock-err" initialSessionId="sess-lock-err" initialSessionSeq={4} />);
    });
    const lockStepBtn = () =>
      Array.from(container!.querySelectorAll<HTMLButtonElement>('.workbench-action-bar button')).find((b) =>
        b.textContent?.includes('Khóa bước và sang tiếp'),
      )!;
    await act(async () => {
      lockStepBtn().click();
      lockStepBtn().click();
    });
    expect(mockedApi.studyLockExamCaseStep).toHaveBeenCalledTimes(1);
    await act(async () => {
      rejectLock(new Error('Khóa bước lỗi tạm thời'));
      await Promise.resolve();
    });
    expect(container!.textContent).toContain('Chưa khóa được bước này. Hãy thử lại.');
    expect(lockStepBtn().disabled).toBe(false);
    await act(async () => {
      lockStepBtn().click();
    });
    expect(mockedApi.studyLockExamCaseStep).toHaveBeenCalledTimes(2);
    expect(container!.querySelectorAll<HTMLButtonElement>('.option-btn')[0].disabled).toBe(true);
  });

  it('Major-2 & ca phá (7) (#197) · chặn bấm đúp FSRS 4→2, khóa nút khi đang lưu, bỏ qua phản hồi muộn và phục hồi khi lỗi', async () => {
    setViewportDesktop(true);
    const graded1 = makeTutorState(true, 1);
    graded1.session.id = 'sess-fsrs-race';
    const graded2 = makeTutorState(true, 2);
    graded2.session.id = 'sess-fsrs-race';
    graded2.activeItem = {
      ...graded2.activeItem,
      srs: { ...graded2.activeItem.srs!, lastLogId: 'log-q2', currentRating: 'good' },
    };

    const makeOutcome = (rating: 'hard' | 'easy', logId: string, days: number) => ({
      card: {
        cardId: 'qbank:1:MH-01',
        cardKind: 'qbank' as const,
        questionId: 1,
        flashcardId: null,
        pinnedRevisionId: 1,
        schedulerVersion: 'fsrs-5',
        state: 'review' as const,
        stability: 8.4,
        difficulty: 4.5,
        elapsedDays: 0,
        scheduledDays: days,
        dueEpochMs: 1_750_000_000_000 + days * 86_400_000,
        lastReviewEpochMs: 1_750_000_000_000,
        reps: 2,
        lapses: 0,
        isSuspended: false,
        createdMs: 1_749_999_000_000,
        updatedMs: 1_750_000_005_000,
      },
      log: {
        id: logId,
        cardId: 'qbank:1:MH-01',
        idempotencyKey: `override-${logId}`,
        supersedesLogId: 'log-1',
        attemptId: 1,
        rating,
        ratingSource: 'userOverride' as const,
        stateBefore: 'learning' as const,
        stateAfter: 'review' as const,
        stabilityBefore: 2.5,
        stabilityAfter: 8.4,
        difficultyBefore: 5.0,
        difficultyAfter: 4.5,
        elapsedDays: 0,
        scheduledDays: days,
        reviewEpochMs: 1_750_000_000_000,
        dueEpochMsAfter: 1_750_000_000_000 + days * 86_400_000,
        activeFocusMs: 1200,
        schedulerVersion: 'fsrs-5' as const,
        sourceDeviceId: 'dev-1',
        createdMs: 1_750_000_005_000,
      },
      idempotentReplay: false,
      intervalPreviews: graded1.activeItem.srs!.intervalPreviews,
      intervalPreviewsExact: true,
    });

    let resolveFirst!: (v: ReturnType<typeof makeOutcome>) => void;
    mockedApi.studyGetSessionState.mockResolvedValueOnce(graded1);
    mockedApi.srsOverrideReview.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-fsrs-race" initialSessionSeq={1} />);
    });

    // Nhấn nhanh 4 rồi 2 trong cùng 1 tick -> chỉ gửi đúng 1 IPC cho phím 4
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
    });
    expect(mockedApi.srsOverrideReview).toHaveBeenCalledTimes(1);
    expect(mockedApi.srsOverrideReview).toHaveBeenCalledWith('log-1', 4, expect.any(String));

    // Ca phá (7): khi đang chờ IPC, toàn bộ 4 nút FSRS phải disabled và bấm không gửi thêm IPC
    const rateBtns = () => Array.from(container!.querySelectorAll<HTMLButtonElement>('button.rate-btn'));
    expect(rateBtns()).toHaveLength(4);
    expect(rateBtns().every((b) => b.disabled)).toBe(true);
    await act(async () => {
      for (const b of rateBtns()) b.click();
    });
    expect(mockedApi.srsOverrideReview).toHaveBeenCalledTimes(1);

    // Chuyển sang câu 2 khi override của câu 1 chưa xong -> phản hồi muộn của câu 1 không được ghi đè câu 2
    mockedApi.studyGetSessionState.mockResolvedValueOnce(graded2);
    await act(async () => {
      container!.querySelectorAll<HTMLButtonElement>('.study-qs-btn')[1].click();
    });
    await act(async () => {
      resolveFirst(makeOutcome('easy', 'log-late-q1', 99));
      await Promise.resolve();
    });
    expect(rateBtns().every((b) => !b.disabled)).toBe(true);
    const fsrsStatus = () => container!.querySelector('.fsrs-status');
    expect(fsrsStatus()?.textContent).not.toContain('99 ngày');

    // Khi srsOverrideReview lỗi -> hiển thị trạng thái lỗi và nhả ref khóa để thử lại thành công
    mockedApi.srsOverrideReview
      .mockRejectedValueOnce(new Error('DB bận'))
      .mockResolvedValueOnce(makeOutcome('hard', 'log-q2-retry', 14));
    await act(async () => {
      rateBtns()[1].click();
    });
    expect(fsrsStatus()?.getAttribute('data-state')).toBe('error');
    expect(rateBtns().every((b) => !b.disabled)).toBe(true);
    await act(async () => {
      rateBtns()[1].click();
    });
    expect(mockedApi.srsOverrideReview).toHaveBeenCalledTimes(3);
    expect(fsrsStatus()?.textContent).toContain('Đã lưu: Khó, ôn lại sau 14 ngày');
  });

  it('Major-3 (#197) · thứ tự DOM trong bàn học là thân câu → phương án → điểm cốt lõi, không dùng display: contents', async () => {
    setViewportDesktop(true);
    mockedApi.studyGetSessionState.mockResolvedValueOnce(makeTutorState(true, 1));
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-dom-order" />);
    });

    const desk = container!.querySelector<HTMLElement>('.study-desk')!;
    const stemCol = desk.querySelector<HTMLElement>(':scope > .study-stem-col')!;
    const answerCol = desk.querySelector<HTMLElement>(':scope > .study-answer-col')!;
    const core = desk.querySelector<HTMLElement>(':scope > .study-core')!;
    expect(stemCol).not.toBeNull();
    expect(answerCol).not.toBeNull();
    expect(core).not.toBeNull();
    expect(Boolean(stemCol.compareDocumentPosition(answerCol) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(answerCol.compareDocumentPosition(core) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  it('Major-4 (#197) · giữ focus & cuộn khi chuyển duyệt nhanh chậm, khi tiếp tục/mở khóa và khi chấm câu cuối Gia sư', async () => {
    setViewportDesktop(true);
    // 4a. Duyệt nhanh Q101 -> cuộn xuống 320 -> chuyển sang Q102 với IPC chậm -> cuộn về 0 và focus vào h1.study-stem
    const rows = [101, 102].map((questionId) => ({
      questionId,
      externalId: `QP-${questionId}`,
      moduleName: 'GMHS',
      lessonName: 'Mẫu',
      stemExcerpt: `Mẫu ${questionId}`,
      referenceSource: 'Miller 9e',
      hasSvg: false,
    }));
    const makePreview = (id: number) => ({
      ...rows.find((r) => r.questionId === id)!,
      revisionId: id,
      difficulty: 1,
      stem: `Đề duyệt nhanh ${id}`,
      stemTermSpans: [],
      options: [
        { ordinal: 1, optionLabel: 'A', optionText: 'Phương án A', isCorrect: true, rationale: 'Lý do A' },
        { ordinal: 2, optionLabel: 'B', optionText: 'Phương án B', isCorrect: false, rationale: 'Lý do B' },
      ],
      attendingTip: '',
      keyLearningPoint: `Điểm cốt lõi ${id}`,
      keyLearningTermSpans: [],
      media: [],
    });
    let resolveQ102!: (v: ReturnType<typeof makePreview>) => void;
    mockedApi.qbankListPreviewQuestions.mockResolvedValue(rows);
    mockedApi.qbankGetPreviewQuestion
      .mockResolvedValueOnce(makePreview(101))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveQ102 = resolve;
          }),
      );

    await act(async () => {
      root!.render(<WorkbenchView selectedQuestionId={101} />);
    });
    const pane = container!.querySelector<HTMLElement>('.desk-pane')!;
    pane.scrollTop = 320;
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('button[aria-label="Câu hỏi tiếp theo"]')!.click();
    });
    // Đang tải Q102 -> sau khi tải xong phải cuộn về 0 và focus vào h1.study-stem
    await act(async () => {
      resolveQ102(makePreview(102));
      await Promise.resolve();
    });
    expect(container!.querySelector<HTMLElement>('.desk-pane')!.scrollTop).toBe(0);
    expect(document.activeElement).toBe(container!.querySelector('h1.study-stem'));

    // 4b. Gia sư đang tạm dừng -> bấm "Tiếp tục học" -> focus chuyển tới h1.study-stem (không rơi về body)
    const pausedState = makeTutorState(false, 1);
    pausedState.session.id = 'sess-focus-resume';
    pausedState.session.status = 'paused';
    const resumedState = makeTutorState(false, 1);
    resumedState.session.id = 'sess-focus-resume';
    mockedApi.studyGetSessionState.mockResolvedValueOnce(pausedState);
    mockedApi.studyResumeTutorSession
      .mockResolvedValueOnce(pausedState) // autoResumePaused=true on initial mount returns still paused to test manual resume
      .mockResolvedValueOnce(resumedState);
    await act(async () => {
      root!.render(<WorkbenchView key="focus-resume" initialSessionId="sess-focus-resume" />);
    });
    const resumeBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Tiếp tục phiên Gia sư'),
    )!;
    resumeBtn.focus();
    await act(async () => {
      resumeBtn.click();
    });
    expect(document.activeElement).toBe(container!.querySelector('h1.study-stem'));

    // 4c. Thi thử bước 2 đang khóa -> bấm "Về bước đang mở" -> focus chuyển tới h1.study-stem (không rơi về body)
    const lockedExam: StudySessionStateDto = {
      session: { ...makeTutorState(false, 2).session, id: 'sess-focus-lock', mode: 'exam', remainingMs: 600_000 },
      activeItem: {
        ...makeTutorItem(false, 2),
        isLocked: true,
        caseContext: {
          caseRevisionId: 91,
          caseExternalId: 'CASE-LOCK',
          scenarioBase: 'Ca lâm sàng',
          stepOrdinal: 2,
          totalSteps: 2,
          stepNewInfo: null,
          previousStepItemOrdinal: 1,
        },
      },
      navItems: makeTutorState(false, 2).navItems,
    };
    const unlockedStep1: StudySessionStateDto = {
      ...lockedExam,
      activeItem: { ...makeTutorItem(false, 1), isLocked: false },
    };
    mockedApi.studyGetSessionState
      .mockResolvedValueOnce(lockedExam)
      .mockResolvedValueOnce(unlockedStep1);
    await act(async () => {
      root!.render(<WorkbenchView key="focus-lock" initialSessionId="sess-focus-lock" />);
    });
    const backStepBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Về bước đang mở'),
    )!;
    backStepBtn.focus();
    await act(async () => {
      backStepBtn.click();
    });
    expect(document.activeElement).toBe(container!.querySelector('h1.study-stem'));

    // 4d. Chấm câu CUỐI của phiên Gia sư (status inProgress -> submitted) -> giữ focus tại dòng kết luận
    const lastTutorInProgress: StudySessionStateDto = {
      session: { ...makeTutorState(false, 1).session, id: 'sess-last-tutor', totalItems: 1 },
      activeItem: { ...makeTutorItem(false, 1), draftOptionOrdinal: 1 },
      navItems: [makeTutorState(false, 1).navItems[0]],
    };
    const lastTutorSubmitted: StudySessionStateDto = {
      session: {
        ...lastTutorInProgress.session,
        status: 'submitted',
        answeredCount: 1,
        correctCount: 1,
        scorePercent: 100,
      },
      activeItem: makeTutorItem(true, 1),
      navItems: [{ ...lastTutorInProgress.navItems[0], isSubmitted: true, isCorrect: true }],
    };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(lastTutorInProgress);
    mockedApi.studySubmitTutorItem.mockResolvedValueOnce(lastTutorSubmitted);
    await act(async () => {
      root!.render(<WorkbenchView key="last-tutor-verdict" initialSessionId="sess-last-tutor" />);
    });
    const submitLastBtn = Array.from(
      container!.querySelectorAll<HTMLButtonElement>('.workbench-action-bar button'),
    ).find((b) => b.textContent?.includes('Kiểm tra'))!;
    await act(async () => {
      submitLastBtn.click();
    });
    expect(document.activeElement).toBe(container!.querySelector('[data-testid="study-verdict"]'));
  });

  it('Major-5 & 5(b) (#197) · ca nhiều bước trong Thi thử giữ nút Câu tiếp song song với Khóa bước và sang tiếp', async () => {
    setViewportDesktop(true);
    const step1 = makeTutorItem(false, 1);
    step1.caseContext = {
      caseRevisionId: 902,
      caseExternalId: 'CASE-M5',
      scenarioBase: 'Ca nhiều bước thi thử.',
      stepOrdinal: 1,
      totalSteps: 2,
      stepNewInfo: null,
      previousStepItemOrdinal: null,
    };
    const examCaseStep1: StudySessionStateDto = {
      session: {
        ...makeTutorState(false, 1).session,
        id: 'sess-m5-exam',
        mode: 'exam',
        totalItems: 2,
        remainingMs: 600_000,
      },
      activeItem: step1,
      navItems: [
        { ...makeTutorState(false, 1).navItems[0], caseStepOrdinal: 1, caseTotalSteps: 2 },
        { ...makeTutorState(false, 1).navItems[1], caseStepOrdinal: 2, caseTotalSteps: 2, isLocked: true },
      ],
    };
    const examCaseStep2Locked: StudySessionStateDto = {
      ...examCaseStep1,
      activeItem: {
        ...makeTutorItem(false, 2),
        isLocked: true,
        caseContext: { ...step1.caseContext, stepOrdinal: 2, previousStepItemOrdinal: 1 },
      },
    };
    mockedApi.studyGetSessionState
      .mockResolvedValueOnce(examCaseStep1)
      .mockResolvedValueOnce(examCaseStep2Locked);

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-m5-exam" />);
    });

    const barButtons = Array.from(container!.querySelectorAll<HTMLButtonElement>('.workbench-action-bar button'));
    const lockBtn = barButtons.find((b) => b.textContent?.includes('Khóa bước'))!;
    const nextBtn = barButtons.find((b) => b.textContent?.trim() === 'Câu tiếp')!;
    expect(lockBtn.textContent).toBe('Khóa bước và sang tiếp');
    expect(lockBtn.disabled).toBe(true);
    expect(nextBtn).toBeDefined();
    expect(nextBtn.disabled).toBe(false);

    // Bấm Câu tiếp giữ đúng quy tắc khóa bước (nhảy sang câu 2 đang khóa, không tự khóa bước 1)
    await act(async () => {
      nextBtn.click();
    });
    expect(mockedApi.studyLockExamCaseStep).not.toHaveBeenCalled();
    expect(mockedApi.studyGetSessionState).toHaveBeenLastCalledWith('sess-m5-exam', 2);
    expect(container!.textContent).toContain('Bước 2/2 đang khóa');

    // Ở câu cuối (2/2 đã mở khóa) thì không còn nút Câu tiếp
    const examCaseStep2Last: StudySessionStateDto = {
      ...examCaseStep1,
      activeItem: {
        ...makeTutorItem(false, 2),
        isLocked: false,
        caseContext: { ...step1.caseContext, stepOrdinal: 2, previousStepItemOrdinal: 1 },
      },
    };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(examCaseStep2Last);
    await act(async () => {
      root!.render(<WorkbenchView key="m5-last" initialSessionId="sess-m5-exam-last" />);
    });
    const lastBarButtons = Array.from(container!.querySelectorAll<HTMLButtonElement>('.workbench-action-bar button'));
    expect(lastBarButtons.find((b) => b.textContent?.trim() === 'Câu tiếp')).toBeUndefined();
    expect(lastBarButtons.find((b) => b.textContent === 'Khóa bước và sang tiếp')).toBeDefined();
  });

  it('Minor-7, 5(a) & ca phá (8) (#197) · menu Thêm neo bảng nhỏ ở >=50rem, Tạo Cloze/Tạo thẻ, gạch bỏ, h2 mẹo và đóng lightbox khi đổi câu', async () => {
    setViewportWidth(1280);
    const mediaQ1 = {
      ...makeTutorItem(true, 1),
      keyLearningPoint: '',
      attendingTip: 'Luôn kiểm tra mạch đường thở trước.',
      media: [{ ordinal: 1, assetSha256: SVG_SHA, width: 640, height: 360, caption: 'Hình câu 1' }],
    };
    const q2 = {
      ...makeTutorItem(false, 2),
      media: [{ ordinal: 1, assetSha256: SVG_SHA, width: 640, height: 360, caption: 'Hình câu 2' }],
    };
    const s1: StudySessionStateDto = { ...makeTutorState(true, 1), activeItem: mediaQ1 };
    const s2: StudySessionStateDto = { ...makeTutorState(false, 2), activeItem: q2 };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(s1).mockResolvedValueOnce(s2);

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-minor7" />);
    });

    // Khi không có Điểm cốt lõi, tiêu đề Mẹo lâm sàng là <h2> (không nhảy cấp h1 -> h3)
    const tipHeading = container!.querySelector('.study-tip-heading')!;
    expect(tipHeading.tagName).toBe('H2');
    expect(tipHeading.textContent).toBe('Mẹo lâm sàng');
    // Cùng cỡ với đoạn sau nó (--reading-size), không bị lớp riêng ghi đè.
    expect(tipHeading.classList.contains('text-reading')).toBe(true);
    const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);
    const { readFileSync } = (await loadBuiltin('fs')) as { readFileSync: (path: string, encoding: 'utf8') => string };
    const workbenchCss = readFileSync('src/styles/components/workbench.css', 'utf8');
    expect(workbenchCss.match(/\.study-tip-heading\s*\{[^}]*\}/)![0]).not.toContain('font-size');

    // Màn >= 50rem: menu Thêm mở dạng bảng nhỏ .is-popover (không modal), Escape đóng & trả focus, bấm ngoài đóng
    const trigger = () => container!.querySelector<HTMLButtonElement>('.study-tools-trigger')!;
    const dialog = () => container!.querySelector<HTMLDialogElement>('dialog.study-tools')!;
    trigger().focus();
    await act(async () => {
      trigger().click();
    });
    expect(dialog().open).toBe(true);
    expect(dialog().classList.contains('is-popover')).toBe(true);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(dialog().open).toBe(false);
    expect(document.activeElement).toBe(trigger());

    // Mở lại và bấm ngoài để đóng
    await act(async () => {
      trigger().click();
    });
    expect(dialog().open).toBe(true);
    await act(async () => {
      container!.querySelector('h1.study-stem')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(dialog().open).toBe(false);

    // "Tạo thẻ" mở loại Thẻ cơ bản, "Tạo Cloze" mở loại Cloze
    await act(async () => {
      trigger().click();
    });
    const basicBtn = Array.from(dialog().querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Tạo thẻ',
    )!;
    await act(async () => {
      basicBtn.click();
    });
    const drawerBasic = container!.querySelector('.inline-cloze-drawer')!;
    expect(drawerBasic.textContent).toContain('Tạo thẻ cơ bản');
    expect(
      Array.from(drawerBasic.querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent?.trim() === 'Thẻ cơ bản')
        ?.getAttribute('aria-checked'),
    ).toBe('true');

    await act(async () => {
      trigger().click();
    });
    const clozeBtn = Array.from(dialog().querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Tạo Cloze',
    )!;
    await act(async () => {
      clozeBtn.click();
    });
    const drawerCloze = container!.querySelector('.inline-cloze-drawer')!;
    expect(drawerCloze.textContent).toContain('Tạo thẻ Cloze');
    expect(
      Array.from(drawerCloze.querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent?.trim() === 'Cloze')
        ?.getAttribute('aria-checked'),
    ).toBe('true');

    // Mở ảnh phóng lớn ở câu 1 rồi nhảy sang câu 2 -> lightbox câu 1 phải tự đóng
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.study-plate-zoom')!.click();
    });
    expect(container!.querySelector<HTMLDialogElement>('dialog.study-lightbox')?.open).toBe(true);
    await act(async () => {
      container!.querySelectorAll<HTMLButtonElement>('.study-qs-btn')[1].click();
    });
    expect(container!.querySelector('dialog.study-lightbox')).toBeNull();

    // Ca phá (8): gạch bỏ phương án B từ menu Thêm thật sự bật/tắt .is-struck trên phương án B
    await act(async () => {
      trigger().click();
    });
    const strikeB = () =>
      container!.querySelector<HTMLButtonElement>('.study-strike-row button[aria-label*="B"]')!;
    await act(async () => {
      strikeB().click();
    });
    expect(container!.querySelectorAll('.option-btn')[1].classList.contains('is-struck')).toBe(true);
    expect(strikeB().getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      strikeB().click();
    });
    expect(container!.querySelectorAll('.option-btn')[1].classList.contains('is-struck')).toBe(false);
    expect(strikeB().getAttribute('aria-pressed')).toBe('false');

    // Màn hẹp (< 50rem): menu Thêm dùng hộp thoại modal (không .is-popover)
    setViewportWidth(390);
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(dialog().classList.contains('is-popover')).toBe(false);
  });

  it('Ca phá (5) & (6) (#197) · chống lộ đáp án qua chữ, aria, title, data-*, hộp Thêm và Thuật ngữ trên 4 chế độ chưa chấm', async () => {
    setViewportDesktop(true);
    const secretTerm = 'dantrolene-bi-mat';
    const leakTextRe =
      /BI_MAT_CORE|BI_MAT_TIP|BI_MAT_SOURCE|BI_MAT_RAT_|dantrolene-bi-mat|Đúng rồi|Chưa đúng|Điểm cốt lõi|Lần trước/i;
    const leakAttrRe =
      /is-correct|is-wrong|is-unanswered|study-verdict|study-previous-attempt|study-core|option-rationale|BI_MAT|dantrolene-bi-mat/i;

    const makePoisonedItem = (ordinal = 1, extra?: Partial<StudySessionItemDetailDto>): StudySessionItemDetailDto => {
      const base = makeTutorItem(false, ordinal);
      return {
        ...base,
        isSubmitted: false,
        isCorrect: false,
        isUnanswered: true,
        keyLearningPoint: 'BI_MAT_CORE giải thích ẩn',
        attendingTip: 'BI_MAT_TIP mẹo ẩn',
        referenceSource: 'BI_MAT_SOURCE nguồn ẩn',
        stemTermSpans: [],
        keyLearningTermSpans: [
          {
            startUtf16: 0,
            endUtf16: 10,
            matchedText: 'BI_MAT_CORE',
            canonicalTerm: secretTerm,
            evidenceCount: 3,
          },
        ],
        previousAttempt: {
          submittedEpochMs: Date.now() - 86_400_000,
          selectedOptionOrdinal: 1,
          isCorrect: false,
          mode: 'tutor',
        },
        options: base.options.map((opt, idx) => ({
          ...opt,
          isCorrect: idx === 0,
          rationale: `BI_MAT_RAT_${idx + 1}`,
        })),
        ...extra,
      };
    };

    const assertZeroLeak = async (label: string) => {
      mockedApi.knowledgeLookupTerm.mockClear();
      const scan = () => {
        expect(container!.textContent ?? '', `${label}: text`).not.toMatch(leakTextRe);
        for (const el of container!.querySelectorAll('*')) {
          for (const attr of Array.from(el.attributes)) {
            if (
              attr.name === 'class' ||
              attr.name === 'title' ||
              attr.name.startsWith('aria-') ||
              attr.name.startsWith('data-')
            ) {
              expect(attr.value, `${label}: ${el.tagName}[${attr.name}]="${attr.value}"`).not.toMatch(leakAttrRe);
            }
          }
        }
      };
      scan();
      // Kiểm tra select.study-qpick (option + aria-label) không lộ Đúng/Sai/Bỏ trống
      const qpick = container!.querySelector<HTMLSelectElement>('select.study-qpick');
      if (qpick) {
        expect(qpick.innerHTML, `${label}: qpick options`).not.toMatch(/(?::|,)\s*(?:Đúng|Sai|Bỏ trống)\b/i);
        expect(qpick.getAttribute('aria-label') ?? '', `${label}: qpick aria-label`).not.toMatch(
          /(?::|,)\s*(?:Đúng|Sai|Bỏ trống)\b/i,
        );
      }
      // Mở hộp Thêm và quét cả bên trong hộp Thêm + bấm Thuật ngữ (nếu hiện trên desktop) phải KHÔNG tra thuật ngữ ẩn
      const moreTrigger = container!.querySelector<HTMLButtonElement>('.study-tools-trigger');
      if (moreTrigger) {
        await act(async () => {
          moreTrigger.click();
        });
        scan();
        const termBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('.study-tools button')).find((b) =>
          b.textContent?.includes('Thuật ngữ'),
        );
        if (termBtn) {
          await act(async () => {
            termBtn.click();
          });
          scan();
        }
      }
      expect(mockedApi.knowledgeLookupTerm, `${label}: không được tra thuật ngữ ẩn`).not.toHaveBeenCalledWith(
        secretTerm,
      );
      expect(mockedApi.knowledgeLookupTerm, `${label}: không được tra bất kỳ thuật ngữ nào khi thân câu không có thuật ngữ`).not.toHaveBeenCalled();
    };

    // 1. Gia sư chưa kiểm tra
    const tutorUnchecked: StudySessionStateDto = {
      ...makeTutorState(false, 1),
      session: { ...makeTutorState(false, 1).session, id: 'sess-leak-tutor' },
      activeItem: makePoisonedItem(1),
    };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(tutorUnchecked);
    await act(async () => {
      root!.render(<WorkbenchView key="leak-tutor" initialSessionId="sess-leak-tutor" />);
    });
    await assertZeroLeak('Gia sư chưa kiểm tra');

    // 2. Thi thử đang làm (DTO navItems cố tình bơm sẵn isSubmitted/isCorrect/isUnanswered)
    const poisonedExamNav = [
      { ...tutorUnchecked.navItems[0], isSubmitted: true, isCorrect: true, isUnanswered: false },
      { ...tutorUnchecked.navItems[1], isSubmitted: true, isCorrect: false, isUnanswered: true, isFlagged: true },
    ];
    const examInProgress: StudySessionStateDto = {
      ...tutorUnchecked,
      session: { ...tutorUnchecked.session, id: 'sess-leak-exam', mode: 'exam', remainingMs: 600_000 },
      activeItem: makePoisonedItem(1),
      navItems: poisonedExamNav,
    };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(examInProgress);
    await act(async () => {
      root!.render(<WorkbenchView key="leak-exam" initialSessionId="sess-leak-exam" />);
    });
    await assertZeroLeak('Thi thử');

    // 3. Ca nhiều bước chưa khóa (bước 1 mở chưa khóa, navItems cố tình bơm điểm)
    const examCaseUnlocked: StudySessionStateDto = {
      ...examInProgress,
      session: { ...examInProgress.session, id: 'sess-leak-case' },
      activeItem: makePoisonedItem(1, {
        caseContext: {
          caseRevisionId: 95,
          caseExternalId: 'CASE-LEAK',
          scenarioBase: 'Bối cảnh bệnh án không lộ đáp án.',
          stepOrdinal: 1,
          totalSteps: 2,
          stepNewInfo: null,
          previousStepItemOrdinal: null,
        },
      }),
      navItems: poisonedExamNav,
    };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(examCaseUnlocked);
    await act(async () => {
      root!.render(<WorkbenchView key="leak-case" initialSessionId="sess-leak-case" />);
    });
    await assertZeroLeak('Ca nhiều bước chưa khóa');

    // 4a. Luyện nháp (practice:) chưa chấm
    const practiceState: StudySessionStateDto = {
      ...tutorUnchecked,
      session: { ...tutorUnchecked.session, id: 'practice:leak-1', mode: 'tutor' },
      activeItem: makePoisonedItem(1),
    };
    mockedApi.practiceApply.mockResolvedValueOnce({ kind: 'practice', state: practiceState });
    await act(async () => {
      root!.render(<WorkbenchView key="leak-practice" initialSessionId="practice:leak-1" />);
    });
    await assertZeroLeak('Luyện nháp');

    // 4b. Duyệt nhanh chưa kiểm tra (ca phá (6): fallbackTerm không được rơi vào keyLearningTermSpans khi previewChecked=false)
    const previewRow = {
      questionId: 777,
      externalId: 'QP-LEAK-777',
      moduleName: 'GMHS',
      lessonName: 'Mẫu',
      stemExcerpt: 'Câu hỏi duyệt nhanh',
      referenceSource: 'BI_MAT_SOURCE',
      hasSvg: false,
    };
    mockedApi.qbankListPreviewQuestions.mockResolvedValueOnce([previewRow]);
    mockedApi.qbankGetPreviewQuestion.mockResolvedValueOnce({
      ...previewRow,
      revisionId: 777,
      difficulty: 1,
      stem: 'Thân câu hỏi duyệt nhanh chưa chấm.',
      stemTermSpans: [],
      options: [
        { ordinal: 1, optionLabel: 'A', optionText: 'Phương án A', isCorrect: true, rationale: 'BI_MAT_RAT_1' },
        { ordinal: 2, optionLabel: 'B', optionText: 'Phương án B', isCorrect: false, rationale: 'BI_MAT_RAT_2' },
      ],
      attendingTip: 'BI_MAT_TIP',
      keyLearningPoint: 'BI_MAT_CORE',
      keyLearningTermSpans: [
        {
          startUtf16: 0,
          endUtf16: 11,
          matchedText: 'BI_MAT_CORE',
          canonicalTerm: secretTerm,
          evidenceCount: 3,
        },
      ],
      media: [],
    });
    await act(async () => {
      root!.render(<WorkbenchView key="leak-preview" selectedQuestionId={777} />);
    });
    await assertZeroLeak('Duyệt nhanh chưa kiểm tra');
  });

  it('Major-1 (99848ca & e456882) & tên đồng hồ (#197) · ngưỡng JS khớp CSS (575/577, rootFontPx!=16), không dựng lại đồng hồ/Đánh dấu/Thêm, chuyển focus khi ẩn & không giật focus', async () => {
    setViewportWidth(1280);
    const examState: StudySessionStateDto = {
      session: {
        ...makeTutorState(false, 1).session,
        id: 'sess-sbar-order',
        mode: 'exam',
        status: 'inProgress',
        remainingMs: 1_200_000,
      },
      activeItem: makeTutorItem(false, 1),
      navItems: makeTutorState(false, 1).navItems,
    };
    mockedApi.studyGetSessionState.mockResolvedValueOnce(examState);
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-sbar-order" />);
    });

    const sbarInner = container!.querySelector<HTMLElement>('.study-sbar-inner')!;
    const orderClasses = () =>
      Array.from(sbarInner.children)
        .filter((el) => el.tagName !== 'DIALOG')
        .map((el) =>
          el.classList.contains('study-where')
            ? 'where'
            : el.classList.contains('study-nav-center')
              ? 'nav'
              : el.classList.contains('study-flag-btn')
                ? 'flag'
                : 'tools',
        );

    const resizeTo = async (w: number) => {
      setViewportWidth(w);
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });
    };

    try {
      // 1. Ngưỡng JS == CSS tại rootFontPx = 16 (36rem = 576px, 50rem = 800px)
      document.documentElement.style.fontSize = '16px';
      await resizeTo(577);
      expect(orderClasses()).toEqual(['where', 'nav', 'flag', 'tools']);
      const clockEl = container!.querySelector<HTMLElement>('.study-exam-clock')!;
      const flagEl = container!.querySelector<HTMLButtonElement>('.study-flag-btn')!;
      const moreDialogEl = container!.querySelector<HTMLDialogElement>('dialog.study-tools')!;
      const qpickEl = container!.querySelector<HTMLSelectElement>('select.study-qpick')!;
      const triggerEl = container!.querySelector<HTMLButtonElement>('.study-tools-trigger')!;
      expect(clockEl.textContent).toContain('Thi thử');
      expect(clockEl.textContent).toContain('20:00');
      expect(moreDialogEl.classList.contains('is-popover')).toBe(false);

      // Giữ focus trên nút Đánh dấu & không dựng lại đồng hồ / Đánh dấu / dialog Thêm khi qua 577 ↔ 575
      flagEl.focus();
      expect(document.activeElement).toBe(flagEl);
      await resizeTo(575);
      expect(orderClasses()).toEqual(['where', 'tools', 'nav', 'flag']);
      expect(container!.querySelector('.study-flag-btn')).toBe(flagEl);
      expect(container!.querySelector('.study-exam-clock')).toBe(clockEl);
      expect(container!.querySelector('dialog.study-tools')).toBe(moreDialogEl);
      expect(document.activeElement).toBe(flagEl);
      expect(clockEl.querySelector('.study-clock-prefix')?.textContent).toContain('Thi thử');

      await resizeTo(577);
      expect(orderClasses()).toEqual(['where', 'nav', 'flag', 'tools']);
      expect(container!.querySelector('.study-flag-btn')).toBe(flagEl);
      expect(document.activeElement).toBe(flagEl);

      // Ngưỡng 50rem tại rootFontPx = 16 (799px vs 801px)
      await resizeTo(799);
      expect(moreDialogEl.classList.contains('is-popover')).toBe(false);
      await resizeTo(801);
      expect(moreDialogEl.classList.contains('is-popover')).toBe(true);

      // 2. Ngưỡng JS == CSS khi rootFontPx != 16 (20px -> 36rem = 720px, 50rem = 1000px)
      document.documentElement.style.fontSize = '20px';
      await resizeTo(719);
      expect(orderClasses()).toEqual(['where', 'tools', 'nav', 'flag']);
      expect(moreDialogEl.classList.contains('is-popover')).toBe(false);
      await resizeTo(721);
      expect(orderClasses()).toEqual(['where', 'nav', 'flag', 'tools']);
      expect(moreDialogEl.classList.contains('is-popover')).toBe(false);
      await resizeTo(999);
      expect(moreDialogEl.classList.contains('is-popover')).toBe(false);
      await resizeTo(1001);
      expect(moreDialogEl.classList.contains('is-popover')).toBe(true);

      // Khôi phục rootFontPx = 16 và kiểm focus bộ chọn câu + menu Thêm giữ nguyên khi qua 36rem (vẫn < 50rem)
      document.documentElement.style.fontSize = '16px';
      await resizeTo(752);
      qpickEl.focus();
      await resizeTo(390);
      expect(orderClasses()).toEqual(['where', 'tools', 'nav', 'flag']);
      expect(document.activeElement).toBe(qpickEl);
      expect(container!.querySelector('.study-exam-clock')).toBe(clockEl);
      expect(container!.querySelector('dialog.study-tools')).toBe(moreDialogEl);

      await act(async () => {
        triggerEl.click();
      });
      expect(moreDialogEl.open).toBe(true);
      await resizeTo(752);
      expect(orderClasses()).toEqual(['where', 'nav', 'flag', 'tools']);
      expect(container!.querySelector('.study-exam-clock')).toBe(clockEl);
      expect(container!.querySelector('dialog.study-tools')).toBe(moreDialogEl);
      expect(moreDialogEl.open).toBe(true);
      await act(async () => {
        moreDialogEl.querySelector<HTMLButtonElement>('[aria-label="Đóng thao tác học"]')!.click();
      });
      expect(moreDialogEl.open).toBe(false);

      // Người dùng đã rời thanh trên (click vùng đọc -> activeElement = body) -> xoay qua 36rem KHÔNG kéo focus ngược về thanh trên
      flagEl.focus();
      flagEl.blur();
      expect(document.activeElement).toBe(document.body);
      await resizeTo(390);
      expect(document.activeElement).toBe(document.body);
      await resizeTo(752);
      expect(document.activeElement).toBe(document.body);
    } finally {
      document.documentElement.style.fontSize = '';
    }
  });

  it('Major-1 (e456882) · chuyển focus sang nút thay thế khi ẩn qua 36rem/50rem và ConfirmDialog trả focus về nút hiển thị', async () => {
    document.documentElement.style.fontSize = '16px';
    setViewportWidth(1024);
    const tutorState = makeTutorState(false, 1);
    tutorState.session.id = 'sess-focus-swap';
    mockedApi.studyGetSessionState.mockResolvedValue(tutorState);
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-focus-swap" />);
    });

    const resizeTo = async (w: number) => {
      setViewportWidth(w);
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });
    };

    try {
      // (a1) Qua 50rem: .study-qs-btn ↔ select.study-qpick
      const currentQsBtn = () => container!.querySelector<HTMLButtonElement>('.study-qs-btn[aria-current="step"]')!;
      const qpickEl = container!.querySelector<HTMLSelectElement>('select.study-qpick')!;
      currentQsBtn().focus();
      expect(document.activeElement).toBe(currentQsBtn());
      await resizeTo(752);
      expect(document.activeElement).toBe(qpickEl);
      await resizeTo(1024);
      expect(document.activeElement).toBe(currentQsBtn());

      // (a2) Qua 36rem: .study-finish-tutor (>= 36rem -> < 36rem) chuyển sang .study-tools-trigger
      await resizeTo(752);
      const finishBarBtn = container!.querySelector<HTMLButtonElement>('.study-finish-tutor')!;
      const triggerBtn = container!.querySelector<HTMLButtonElement>('.study-tools-trigger')!;
      expect(finishBarBtn.hidden).toBe(false);
      finishBarBtn.focus();
      expect(document.activeElement).toBe(finishBarBtn);
      await resizeTo(390);
      expect(finishBarBtn.hidden).toBe(true);
      expect(document.activeElement).toBe(triggerBtn);

      // (a3) Đang mở modal Thêm ở 390px, focus .study-menu-finish -> xoay sang 752px (vẫn modal): giữ focus bên trong modal, không rơi về body
      await act(async () => {
        triggerBtn.click();
      });
      const moreDialog = container!.querySelector<HTMLDialogElement>('dialog.study-tools')!;
      const menuFinishBtn = moreDialog.querySelector<HTMLButtonElement>('.study-menu-finish')!;
      expect(moreDialog.open).toBe(true);
      expect(menuFinishBtn.hidden).toBe(false);
      menuFinishBtn.focus();
      expect(document.activeElement).toBe(menuFinishBtn);
      await resizeTo(752);
      expect(menuFinishBtn.hidden).toBe(true);
      expect(moreDialog.open).toBe(true);
      expect(moreDialog.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).not.toBe(menuFinishBtn);

      // Xoay về 390px rồi nhảy lên 1024px (popover, không khóa nền) khi focus .study-menu-finish -> chuyển sang .study-finish-tutor
      await resizeTo(390);
      menuFinishBtn.focus();
      await resizeTo(1024);
      expect(document.activeElement).toBe(finishBarBtn);
      await act(async () => {
        moreDialog.querySelector<HTMLButtonElement>('[aria-label="Đóng thao tác học"]')!.click();
      });

      // (b) ConfirmDialog mở từ .study-finish-tutor ở 752px -> xoay xuống 390px (ẩn nút mở) -> Hủy trả focus về .study-tools-trigger
      await resizeTo(752);
      finishBarBtn.focus();
      await act(async () => {
        finishBarBtn.click();
      });
      const confirmDlg1 = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
      expect(confirmDlg1).not.toBeNull();
      expect(confirmDlg1.querySelector<HTMLButtonElement>('[data-confirm="accept"]')?.dataset.variant).toBe('primary');
      await resizeTo(390);
      // Không kéo focus ra khỏi dialog.ash-confirm khi đang mở
      expect(confirmDlg1.contains(document.activeElement)).toBe(true);
      await act(async () => {
        confirmDlg1.querySelector<HTMLButtonElement>('button[data-confirm="cancel"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(document.querySelector('dialog.ash-confirm[open]')).toBeNull();
      expect(finishBarBtn.hidden).toBe(true);
      expect(document.activeElement).toBe(triggerBtn);

      // ConfirmDialog mở từ .study-menu-finish ở 390px -> xoay lên 752px -> Hủy trả focus về .study-finish-tutor đang hiện
      await act(async () => {
        triggerBtn.click();
      });
      menuFinishBtn.focus();
      await act(async () => {
        menuFinishBtn.click();
      });
      const confirmDlg2 = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
      expect(confirmDlg2).not.toBeNull();
      await resizeTo(752);
      await act(async () => {
        confirmDlg2.querySelector<HTMLButtonElement>('button[data-confirm="cancel"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(document.querySelector('dialog.ash-confirm[open]')).toBeNull();
      expect(finishBarBtn.hidden).toBe(false);
      expect(document.activeElement).toBe(finishBarBtn);
    } finally {
      document.documentElement.style.fontSize = '';
    }
  });

  it('Khôi phục kho + lưu mức nhớ FSRS (#192 + #197) · chặn ghi vào kho mới & không kẹt bận khi commit, gửi tiếp khi abort', async () => {
    setViewportWidth(1280);
    const graded = makeTutorState(true, 1);
    graded.session.id = 'sess-restore-srs';
    const makeOutcome = (rating: 'hard' | 'easy', id: string, days: number) => ({
      card: {
        cardId: graded.activeItem.srs!.cardId,
        cardKind: 'qbank' as const,
        questionId: 1,
        flashcardId: null,
        pinnedRevisionId: 1,
        schedulerVersion: 'fsrs-5',
        state: 'review' as const,
        stability: 8.4,
        difficulty: 4.5,
        elapsedDays: 0,
        scheduledDays: days,
        dueEpochMs: 1_750_000_000_000 + days * 86_400_000,
        lastReviewEpochMs: 1_750_000_005_000,
        reps: 2,
        lapses: 0,
        isSuspended: false,
        createdMs: 1_749_999_000_000,
        updatedMs: 1_750_000_005_000,
      },
      log: {
        id,
        cardId: graded.activeItem.srs!.cardId,
        idempotencyKey: `idem-${id}`,
        supersedesLogId: graded.activeItem.srs!.lastLogId,
        attemptId: 1,
        rating,
        ratingSource: 'userOverride' as const,
        stateBefore: 'review' as const,
        stateAfter: 'review' as const,
        stabilityBefore: 2.5,
        stabilityAfter: 5,
        difficultyBefore: 5.0,
        difficultyAfter: 5,
        elapsedDays: 1,
        scheduledDays: days,
        reviewEpochMs: 1_750_000_005_000,
        dueEpochMsAfter: 1_750_000_000_000 + days * 86_400_000,
        activeFocusMs: 1200,
        schedulerVersion: 'fsrs-5' as const,
        sourceDeviceId: 'dev-1',
        createdMs: 1_750_000_005_000,
      },
      idempotentReplay: false,
      intervalPreviews: graded.activeItem.srs!.intervalPreviews,
      intervalPreviewsExact: true,
    });

    mockedApi.studyGetSessionState.mockResolvedValueOnce(graded);
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-restore-srs" />);
    });

    const rateBtns = () => Array.from(container!.querySelectorAll<HTMLButtonElement>('button.rate-btn'));
    expect(rateBtns()).toHaveLength(4);

    // 1) Đang khôi phục -> bấm mức nhớ Dễ (và bấm đúp Khó) bị tạm giữ, không gọi IPC; commit -> hủy ghi vào kho mới, nhả bận, không lỗi
    const guardCommit = await beginStoreRestore(500);
    await act(async () => {
      rateBtns()[3].click();
      rateBtns()[1].click();
    });
    expect(mockedApi.srsOverrideReview).not.toHaveBeenCalled();
    expect(rateBtns().every((b) => b.disabled)).toBe(true);

    await act(async () => {
      guardCommit.commit();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.srsOverrideReview).not.toHaveBeenCalled();
    expect(rateBtns().every((b) => !b.disabled)).toBe(true);
    expect(container!.querySelector('.fsrs-status[data-state="error"]')).toBeNull();

    // 2) Khôi phục bị hủy/lỗi (abort) -> bấm mức nhớ Khó lúc đang khôi phục sẽ được giữ tạm rồi gửi tiếp 1 lần khi abort
    mockedApi.srsOverrideReview.mockResolvedValueOnce(makeOutcome('hard', 'log-abort-ok', 11));
    const guardAbort = await beginStoreRestore(500);
    await act(async () => {
      rateBtns()[1].click();
      rateBtns()[3].click();
    });
    expect(mockedApi.srsOverrideReview).not.toHaveBeenCalled();
    expect(rateBtns().every((b) => b.disabled)).toBe(true);

    await act(async () => {
      guardAbort.abort();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.srsOverrideReview).toHaveBeenCalledTimes(1);
    expect(mockedApi.srsOverrideReview).toHaveBeenCalledWith('log-1', 2, expect.any(String));
    expect(rateBtns().every((b) => !b.disabled)).toBe(true);
    expect(container!.querySelector('.fsrs-status')?.textContent).toContain('Đã lưu: Khó, ôn lại sau 11 ngày');

    // 3) Lệnh srsOverrideReview đang bay trước khi khôi phục và trả về muộn sau commit -> không ghi đè UI, nhả bận
    const lateOverride = deferred<ReturnType<typeof makeOutcome>>();
    mockedApi.srsOverrideReview.mockReturnValueOnce(lateOverride.promise);
    await act(async () => {
      rateBtns()[3].click();
    });
    expect(mockedApi.srsOverrideReview).toHaveBeenCalledTimes(2);
    expect(rateBtns().every((b) => b.disabled)).toBe(true);

    const guardLate = await beginStoreRestore(0);
    guardLate.commit();
    await act(async () => {
      lateOverride.resolve(makeOutcome('easy', 'log-late-stale', 77));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(rateBtns().every((b) => !b.disabled)).toBe(true);
    expect(container!.querySelector('.fsrs-status')?.textContent).not.toContain('77 ngày');
  });

  it('Khôi phục kho + lưu nháp đáp án/cờ (#192 + #197) · không ghi nháp cũ sang kho mới & không kẹt bận khi commit, gửi đủ khi abort', async () => {
    setViewportWidth(1280);
    const state = makeTutorState(false, 1);
    state.session.id = 'sess-restore-draft';
    mockedApi.studyGetSessionState.mockResolvedValueOnce(state);
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-restore-draft" />);
    });

    // 1) Nháp 1 (chọn A) đang bay, nháp 2 (gắn cờ) xếp hàng sau nháp 1 -> beginStoreRestore chờ nháp 1 xong, giữ tạm nháp 2 -> commit chặn nháp 2 không ghi vào kho mới
    const draft1 = deferred<void>();
    mockedApi.studyUpdateItemDraft.mockImplementationOnce(() => draft1.promise);
    mockedApi.studyUpdateItemDraft.mockResolvedValue(undefined);

    await act(async () => {
      container!.querySelectorAll<HTMLButtonElement>('button.option-btn')[0].click();
      container!.querySelector<HTMLButtonElement>('.study-flag-btn')!.click();
    });
    expect(mockedApi.studyUpdateItemDraft).toHaveBeenCalledTimes(1);

    let guardCommit!: Awaited<ReturnType<typeof beginStoreRestore>>;
    await act(async () => {
      const restoreP = beginStoreRestore(500);
      draft1.resolve();
      guardCommit = await restoreP;
      await Promise.resolve();
      await Promise.resolve();
    });
    // Trong lúc đang khôi phục, nháp 2 vẫn bị giữ chưa gọi IPC
    expect(mockedApi.studyUpdateItemDraft).toHaveBeenCalledTimes(1);

    // Bấm "Kiểm tra" đúng lúc đang khôi phục rồi commit -> không gửi studySubmitTutorItem sang kho mới và không kẹt trạng thái bận
    const checkBtn = () => container!.querySelector<HTMLButtonElement>('button.ash-btn[data-variant="primary"]')!;
    await act(async () => {
      checkBtn().click();
    });
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();

    await act(async () => {
      guardCommit.commit();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.studyUpdateItemDraft).toHaveBeenCalledTimes(1);
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
    expect(checkBtn().disabled).toBe(false);
    await expect(flushDrafts('sess-restore-draft')).resolves.toBeUndefined();

    // 2) Khôi phục bị hủy/lỗi (abort) -> nháp chọn B phát sinh lúc đang khôi phục được giữ tạm rồi gửi tiếp khi abort
    mockedApi.studyUpdateItemDraft.mockClear();
    const guardAbort = await beginStoreRestore(500);
    await act(async () => {
      container!.querySelectorAll<HTMLButtonElement>('button.option-btn')[1].click();
      await Promise.resolve();
    });
    expect(mockedApi.studyUpdateItemDraft).not.toHaveBeenCalled();

    await act(async () => {
      guardAbort.abort();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.studyUpdateItemDraft).toHaveBeenCalledTimes(1);
    expect(mockedApi.studyUpdateItemDraft).toHaveBeenCalledWith('sess-restore-draft', 1, 2, null);
    expect(checkBtn().disabled).toBe(false);
  });

  it('Khôi phục kho + khóa bước ca nhiều bước & nộp bài thi (M4 · #192 + #197) · commit chặn ghi sang kho mới & nhả bận, abort vẫn gửi đủ', async () => {
    setViewportWidth(1280);
    const step1 = makeTutorItem(false, 1);
    step1.draftOptionOrdinal = 1;
    step1.caseContext = {
      caseRevisionId: 904,
      caseExternalId: 'CASE-M4',
      scenarioBase: 'Ca nhiều bước kiểm tra khôi phục kho.',
      stepOrdinal: 1,
      totalSteps: 2,
      stepNewInfo: null,
      previousStepItemOrdinal: null,
    };
    const examStep1: StudySessionStateDto = {
      session: {
        ...makeTutorState(false, 1).session,
        id: 'sess-restore-exam-m4',
        mode: 'exam',
        status: 'inProgress',
        totalItems: 2,
        remainingMs: 600_000,
      },
      activeItem: step1,
      navItems: [
        { ...makeTutorState(false, 1).navItems[0], draftOptionOrdinal: 1, hasDraft: true, caseStepOrdinal: 1, caseTotalSteps: 2 },
        { ...makeTutorState(false, 1).navItems[1], caseStepOrdinal: 2, caseTotalSteps: 2, isLocked: true },
      ],
    };
    const examStep2Unlocked: StudySessionStateDto = {
      ...examStep1,
      activeItem: {
        ...makeTutorItem(false, 2),
        isLocked: false,
        caseContext: { ...step1.caseContext, stepOrdinal: 2, previousStepItemOrdinal: 1 },
      },
      navItems: [
        { ...examStep1.navItems[0], isSubmitted: true },
        { ...examStep1.navItems[1], isLocked: false },
      ],
    };
    const examSubmitted: StudySessionStateDto = {
      ...examStep2Unlocked,
      session: {
        ...examStep2Unlocked.session,
        status: 'submitted',
        scorePercent: 50,
        correctCount: 1,
        answeredCount: 1,
        unansweredCount: 1,
        remainingMs: 0,
      },
      activeItem: { ...makeTutorItem(true, 1), isSubmitted: true },
      navItems: [
        { ...examStep2Unlocked.navItems[0], isSubmitted: true, isCorrect: true, isUnanswered: false },
        { ...examStep2Unlocked.navItems[1], isSubmitted: true, isCorrect: false, isUnanswered: true },
      ],
    };

    mockedApi.studyGetSessionState.mockResolvedValue(examStep1);
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-restore-exam-m4" />);
    });

    const lockBtn = () =>
      Array.from(container!.querySelectorAll<HTMLButtonElement>('.workbench-action-bar button')).find((b) =>
        b.textContent?.includes('Khóa bước'),
      )!;
    const finishBtn = () => container!.querySelector<HTMLButtonElement>('.study-finish-exam')!;

    // 1) Khóa bước khi đang khôi phục -> tạm giữ; commit -> KHÔNG ghi vào kho mới & nhả bận
    const guardLockCommit = await beginStoreRestore(500);
    await act(async () => {
      lockBtn().click();
      lockBtn().click();
      await Promise.resolve();
    });
    expect(mockedApi.studyLockExamCaseStep).not.toHaveBeenCalled();
    expect(lockBtn().disabled).toBe(true);

    await act(async () => {
      guardLockCommit.commit();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.studyLockExamCaseStep).not.toHaveBeenCalled();
    expect(lockBtn().disabled).toBe(false);
    expect(container!.querySelector('[role="alert"]')).toBeNull();

    // 2) Khóa bước khi đang khôi phục -> abort -> gửi đúng 1 lần, sang bước 2 và nhả bận
    mockedApi.studyLockExamCaseStep.mockResolvedValueOnce(examStep2Unlocked);
    const guardLockAbort = await beginStoreRestore(500);
    await act(async () => {
      lockBtn().click();
      await Promise.resolve();
    });
    expect(mockedApi.studyLockExamCaseStep).not.toHaveBeenCalled();
    expect(lockBtn().disabled).toBe(true);

    await act(async () => {
      guardLockAbort.abort();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.studyLockExamCaseStep).toHaveBeenCalledTimes(1);
    expect(mockedApi.studyLockExamCaseStep).toHaveBeenCalledWith('sess-restore-exam-m4', 1, 1);
    expect(container!.textContent).toContain('Bước 2/2');
    expect(finishBtn().disabled).toBe(false);

    // 3) Nộp bài thi khi đang khôi phục -> xác nhận trong hộp thoại -> tạm giữ; commit -> KHÔNG ghi vào kho mới & nhả bận
    mockedApi.studyGetSessionState.mockResolvedValue(examStep2Unlocked);
    await act(async () => {
      finishBtn().click();
      await Promise.resolve();
      await Promise.resolve();
    });
    const confirmDlg1 = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
    expect(confirmDlg1).not.toBeNull();
    expect(confirmDlg1.querySelector<HTMLButtonElement>('[data-confirm="accept"]')?.dataset.variant).toBe('primary');
    const guardFinishCommit = await beginStoreRestore(500);
    await act(async () => {
      confirmDlg1.querySelector<HTMLButtonElement>('button[data-confirm="accept"]')!.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    expect(finishBtn().disabled).toBe(true);

    await act(async () => {
      guardFinishCommit.commit();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();
    expect(finishBtn().disabled).toBe(false);
    expect(container!.querySelector('.exam-results')).toBeNull();

    // 4) Nộp bài thi khi đang khôi phục -> abort -> gửi đúng 1 lần và mở màn kết quả .exam-results
    mockedApi.studyFinishOrAbandonSession.mockResolvedValueOnce(examSubmitted);
    await act(async () => {
      finishBtn().click();
      await Promise.resolve();
      await Promise.resolve();
    });
    const confirmDlg2 = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
    expect(confirmDlg2).not.toBeNull();
    const guardFinishAbort = await beginStoreRestore(500);
    await act(async () => {
      confirmDlg2.querySelector<HTMLButtonElement>('button[data-confirm="accept"]')!.click();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.studyFinishOrAbandonSession).not.toHaveBeenCalled();

    await act(async () => {
      guardFinishAbort.abort();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.studyFinishOrAbandonSession).toHaveBeenCalledTimes(1);
    expect(mockedApi.studyFinishOrAbandonSession).toHaveBeenCalledWith('sess-restore-exam-m4', false, expect.any(Object));
    expect(container!.querySelector('.exam-results')).not.toBeNull();
  });

  it('Thanh trên (#197) · ẩn nhãn chế độ trùng tên phiên trên màn rộng và không lặp tên chế độ cho trình đọc màn hình', async () => {
    document.documentElement.style.fontSize = '16px';
    const resizeTo = async (w: number) => {
      setViewportWidth(w);
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });
    };

    try {
      // 1) Gia sư có tên "Gia sư · 10 câu": màn rộng (>= 50rem) ẩn .study-kindname (không lặp visual/SR), màn < 50rem hiện lại .study-kindname
      setViewportWidth(1280);
      const tutorDup = makeTutorState(false, 1);
      tutorDup.session.id = 'sess-subbar-dedup-tutor';
      tutorDup.session.title = 'Gia sư · 10 câu';
      mockedApi.studyGetSessionState.mockResolvedValueOnce(tutorDup);
      await act(async () => {
        root!.render(<WorkbenchView key="dedup-tutor" initialSessionId="sess-subbar-dedup-tutor" />);
      });
      const titleEl = () => container!.querySelector<HTMLElement>('.study-session-title')!;
      const kindEl = () => container!.querySelector<HTMLElement>('.study-kindname')!;
      expect(titleEl().hidden).toBe(false);
      expect(titleEl().textContent).toBe('Gia sư · 10 câu');
      expect(kindEl().hidden).toBe(true);

      await resizeTo(752);
      expect(titleEl().hidden).toBe(true);
      expect(kindEl().hidden).toBe(false);
      expect(kindEl().textContent).toBe('Gia sư');

      // 2) Gia sư đặt tên riêng ("Đường thở khó") không chứa "Gia sư": vẫn hiện đủ cả tên phiên lẫn nhãn chế độ ở màn rộng
      setViewportWidth(1280);
      const tutorCustom = makeTutorState(false, 1);
      tutorCustom.session.id = 'sess-subbar-custom-tutor';
      tutorCustom.session.title = 'Đường thở khó';
      mockedApi.studyGetSessionState.mockResolvedValueOnce(tutorCustom);
      await act(async () => {
        root!.render(<WorkbenchView key="custom-tutor" initialSessionId="sess-subbar-custom-tutor" />);
      });
      expect(titleEl().hidden).toBe(false);
      expect(kindEl().hidden).toBe(false);
      expect(kindEl().textContent).toBe('Gia sư');

      // 3) Gia sư đã hoàn thành giữ nguyên heading "Gia sư, Hoàn thành (...%)" vì có thêm thông tin điểm
      const tutorDone = makeTutorState(true, 1);
      tutorDone.session.id = 'sess-subbar-done-tutor';
      tutorDone.session.title = 'Gia sư · 10 câu';
      tutorDone.session.status = 'submitted';
      tutorDone.session.scorePercent = 80;
      mockedApi.studyGetSessionState.mockResolvedValueOnce(tutorDone);
      await act(async () => {
        root!.render(<WorkbenchView key="done-tutor" initialSessionId="sess-subbar-done-tutor" />);
      });
      expect(kindEl().hidden).toBe(false);
      expect(kindEl().getAttribute('role')).toBe('heading');
      expect(kindEl().textContent).toContain('Hoàn thành (80%)');

      // 4) Thi thử "Thi thử · 50 câu": màn rộng ẩn nhìn "Thi thử, " trên đồng hồ (.sr-only) và đặt aria-hidden cho phần "Thi thử · " ở tiêu đề -> trình đọc màn hình chỉ nghe "Thi thử" ở một nơi (tên đầy đủ đồng hồ)
      const examDup: StudySessionStateDto = {
        ...makeTutorState(false, 1),
        session: {
          ...makeTutorState(false, 1).session,
          id: 'sess-subbar-dedup-exam',
          title: 'Thi thử · 50 câu',
          mode: 'exam',
          status: 'inProgress',
          remainingMs: 900_000,
        },
      };
      mockedApi.studyGetSessionState.mockResolvedValueOnce(examDup);
      await act(async () => {
        root!.render(<WorkbenchView key="dedup-exam" initialSessionId="sess-subbar-dedup-exam" />);
      });
      const examPrefix = () => container!.querySelector<HTMLElement>('.study-clock-prefix')!;
      const examClock = () => container!.querySelector<HTMLElement>('.study-exam-clock')!;
      expect(titleEl().hidden).toBe(false);
      expect(titleEl().textContent).toBe('Thi thử · 50 câu');
      expect(titleEl().querySelector('[aria-hidden="true"]')?.textContent).toBe('Thi thử · ');
      expect(examPrefix().classList.contains('sr-only')).toBe(true);
      expect(examClock().textContent).toContain('Thi thử');
      expect(examClock().textContent).toContain('15:00');

      // Thu xuống < 50rem: tiêu đề ẩn, đồng hồ hiện lại chữ "Thi thử, " bình thường
      await resizeTo(752);
      expect(titleEl().hidden).toBe(true);
      expect(examPrefix().classList.contains('sr-only')).toBe(false);

      // 5) Thi thử tên riêng ("Đề tổng hợp GMHS") ở 1280px: giữ nguyên chữ "Thi thử, " hiển thị cạnh đồng hồ
      setViewportWidth(1280);
      const examCustom: StudySessionStateDto = {
        ...examDup,
        session: { ...examDup.session, id: 'sess-subbar-custom-exam', title: 'Đề tổng hợp GMHS' },
      };
      mockedApi.studyGetSessionState.mockResolvedValueOnce(examCustom);
      await act(async () => {
        root!.render(<WorkbenchView key="custom-exam" initialSessionId="sess-subbar-custom-exam" />);
      });
      expect(titleEl().querySelector('[aria-hidden="true"]')).toBeNull();
      expect(examPrefix().classList.contains('sr-only')).toBe(false);
    } finally {
      document.documentElement.style.fontSize = '';
    }
  });

  it('Khung Sách/Thuật ngữ (#197) · thanh tiêu đề xuống dòng theo nội dung khi phóng chữ, không ép chiều rộng cố định lên Thuật ngữ và ô bề rộng', async () => {
    setViewportDesktop(true);
    mockedApi.studyGetSessionState.mockResolvedValueOnce(makeTutorState(false, 1));
    await act(async () => {
      root!.render(<WorkbenchView key="split-textzoom" initialSessionId="sess-split-textzoom" />);
    });

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('button[aria-label="Mở sách PDF"]')!.click();
    });

    const head = container!.querySelector<HTMLElement>('.split-pane .split-head')!;
    const tabs = head.querySelector<HTMLElement>('.split-tabs')!;
    const controls = head.querySelector<HTMLElement>('.split-controls')!;
    const bookTab = tabs.querySelector<HTMLButtonElement>('.split-book-tab')!;
    const termTab = tabs.querySelector<HTMLButtonElement>('.split-term-tab')!;
    const sizeSelect = controls.querySelector<HTMLSelectElement>('select.split-size')!;

    expect(tabs).not.toBeNull();
    expect(controls).not.toBeNull();
    expect(bookTab).not.toBeNull();
    expect(bookTab.title).toBe("Miller's Anesthesia, 9th ed. · tr. 1");
    expect(bookTab.getAttribute('aria-label')).toBe("Miller's Anesthesia, 9th ed. · tr. 1");
    expect(bookTab.textContent).toBe("Miller's Anesthesia, 9th ed. · tr. 1");
    expect(bookTab.querySelector('.truncate')).toBeNull();
    expect(termTab.textContent).toBe('Thuật ngữ');
    expect(termTab.title).toBe('Thuật ngữ');
    // Không đặt max-w-36 cố định theo rem lên tab Thuật ngữ khi textZoom phóng chữ mà rem vẫn 16px
    expect(termTab.className).not.toContain('max-w-36');
    expect(sizeSelect).not.toBeNull();
    expect(Array.from(sizeSelect.options, (o) => o.textContent)).toEqual(['Hẹp', 'Vừa', 'Rộng']);
    expect(sizeSelect.selectedOptions[0].textContent).toBe('Vừa');
    const splitter = container!.querySelector('.splitter')!;
    const pick = async (value: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sizeSelect, value);
        sizeSelect.dispatchEvent(new Event('change', { bubbles: true }));
      });
      return splitter.getAttribute('aria-valuenow');
    };
    expect(await pick('0')).toBe(splitter.getAttribute('aria-valuemin'));
    expect(sizeSelect.selectedOptions[0].textContent).toBe('Hẹp');
    expect(await pick('2')).toBe(splitter.getAttribute('aria-valuemax'));
    expect(sizeSelect.selectedOptions[0].textContent).toBe('Rộng');
  });

  it('gọi onDataChanged ngay khi chấm câu Gia sư, ghi đè FSRS và vào Tổng kết; chặn ghi qua cổng thế hệ kho', async () => {
    setViewportDesktop(true);
    const unsubmitted = makeTutorState(false, 1);
    const submitted = makeTutorState(true, 1);
    const finished: StudySessionStateDto = {
      ...submitted,
      session: { ...submitted.session, status: 'submitted' },
    };
    const overrideOutcome: SrsReviewOutcome = {
      card: {
        cardId: 'qbank:1:MH-01',
        cardKind: 'qbank',
        questionId: 101,
        flashcardId: null,
        pinnedRevisionId: 1001,
        schedulerVersion: 'fsrs-5',
        state: 'review',
        stability: 8.4,
        difficulty: 4.5,
        elapsedDays: 0,
        scheduledDays: 7,
        dueEpochMs: 1_750_604_800_000,
        lastReviewEpochMs: 1_750_000_000_000,
        reps: 1,
        lapses: 0,
        isSuspended: false,
        createdMs: 1_750_000_000_000,
        updatedMs: 1_750_000_005_000,
      },
      log: {
        id: 'log-2',
        cardId: 'qbank:1:MH-01',
        idempotencyKey: 'override-1',
        supersedesLogId: 'log-1',
        attemptId: 1,
        rating: 'easy',
        ratingSource: 'userOverride',
        stateBefore: 'learning',
        stateAfter: 'review',
        stabilityBefore: 2.5,
        stabilityAfter: 8.4,
        difficultyBefore: 5.0,
        difficultyAfter: 4.5,
        elapsedDays: 0,
        scheduledDays: 7,
        reviewEpochMs: 1_750_000_000_000,
        dueEpochMsAfter: 1_750_604_800_000,
        activeFocusMs: 1200,
        schedulerVersion: 'fsrs-5',
        sourceDeviceId: 'dev-1',
        createdMs: 1_750_000_005_000,
      },
      idempotentReplay: false,
      intervalPreviews: [
        { rating: 1, scheduledDays: 0, dueEpochMs: 1_750_000_600_000, labelVi: '10 phút' },
        { rating: 2, scheduledDays: 1, dueEpochMs: 1_750_086_400_000, labelVi: '1 ngày' },
        { rating: 3, scheduledDays: 3, dueEpochMs: 1_750_259_200_000, labelVi: '3 ngày' },
        { rating: 4, scheduledDays: 7, dueEpochMs: 1_750_604_800_000, labelVi: '7 ngày' },
      ],
    };

    mockedApi.studyGetSessionState.mockResolvedValue(unsubmitted);
    mockedApi.studySubmitTutorItem.mockResolvedValueOnce(submitted);
    mockedApi.srsOverrideReview.mockResolvedValueOnce(overrideOutcome);
    mockedApi.studyFinishOrAbandonSession.mockResolvedValueOnce(finished);

    const onDataChanged = vi.fn();
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId={unsubmitted.session.id} onDataChanged={onDataChanged} />);
    });

    // 1. Chấm câu Gia sư -> gọi onDataChanged ngay.
    const optionBtn = container!.querySelector<HTMLButtonElement>('.option-btn')!;
    await act(async () => {
      optionBtn.click();
    });
    const submitBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Kiểm tra'),
    )!;
    await act(async () => {
      submitBtn.click();
    });
    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledTimes(1);
    expect(onDataChanged).toHaveBeenCalledTimes(1);

    // 2. Ghi đè FSRS -> gọi onDataChanged ngay.
    const easyBtn = container!.querySelectorAll<HTMLButtonElement>('button.rate-btn')[3]!;
    await act(async () => {
      easyBtn.click();
    });
    expect(mockedApi.srsOverrideReview).toHaveBeenCalledTimes(1);
    expect(onDataChanged).toHaveBeenCalledTimes(2);

    // 3. Kết thúc phiên vào Tổng kết -> gọi onDataChanged ngay.
    mockedApi.studyGetSessionState.mockResolvedValue(submitted);
    const finishBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Kết thúc'),
    )!;
    await act(async () => {
      finishBtn.click();
    });
    const confirmAccept = document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!;
    await act(async () => {
      confirmAccept.click();
    });
    expect(mockedApi.studyFinishOrAbandonSession).toHaveBeenCalledTimes(1);
    expect(onDataChanged).toHaveBeenCalledTimes(3);

    // 4. Cổng thế hệ kho chặn studySubmitTutorItem khi beginStoreRestore commit.
    const onDataChangedBlocked = vi.fn();
    mockedApi.studyGetSessionState.mockResolvedValue(unsubmitted);
    mockedApi.studySubmitTutorItem.mockClear();
    try {
      await act(async () => {
        root!.render(
          <WorkbenchView
            key="restore-gate-wb"
            initialSessionId={unsubmitted.session.id}
            onDataChanged={onDataChangedBlocked}
          />,
        );
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('.option-btn')!.click();
      });
      const guard = await beginStoreRestore();
      const gatedSubmit = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent?.includes('Kiểm tra'),
      )!;
      act(() => {
        gatedSubmit.click();
      });
      expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
      await act(async () => {
        guard.commit();
        await Promise.resolve();
      });
      expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
      expect(onDataChangedBlocked).not.toHaveBeenCalled();
    } finally {
      __resetStoreGenerationForTest();
    }
  });

  it('RM-16d4 (#220) · Bàn học dùng .ash-btn, giữ riêng .option-btn, 0 lớp nút cũ/disabled:opacity/min-h-12/md:min-h-* và <= 1 nút primary mỗi màn', async () => {
    setViewportDesktop(true);
    const assertCleanWorkbench = (scope: ParentNode, label: string, maxPrimary = 1) => {
      // Loại trừ nội dung của component ngoài phạm vi (TermInspectorCard / PdfReaderPane / InlineClozeDrawer).
      const inScope = Array.from(scope.querySelectorAll<HTMLElement>('button, select, summary')).filter(
        (el) => !el.closest('.term-inspector, .pdf-reader, .inline-cloze-drawer, .studio-dialog'),
      );
      for (const el of inScope) {
        const cls = el.getAttribute('class') ?? '';
        expect(cls, `${label}: còn lớp nút cũ trên ${el.tagName}.${cls}`).not.toMatch(
          /\b(?:primary-btn|secondary-btn|ghost-btn|icon-btn|segmented-btn)\b/,
        );
        expect(cls, `${label}: còn disabled:opacity-*`).not.toMatch(/\bdisabled:opacity-/);
        expect(cls, `${label}: còn min-h-12/min-h-[48px]`).not.toMatch(/\bmin-h-(?:12|\[48px\])\b/);
        expect(cls, `${label}: còn md:min-h-*/md:h-* đè cảm ứng`).not.toMatch(
          /(?:^|\s)(?:sm|md|lg|xl|2xl):(?:min-)?[hw]-(?:\d+(?:\.\d+)?|\[[^\]]+\])(?=\s|$)/,
        );
      }
      const options = Array.from(scope.querySelectorAll<HTMLButtonElement>('.option-btn'));
      for (const opt of options) {
        expect(opt.classList.contains('ash-btn'), `${label}: .option-btn phải giữ tách khỏi .ash-btn`).toBe(false);
      }
      const primaries = Array.from(scope.querySelectorAll<HTMLElement>('.ash-btn[data-variant="primary"]')).filter(
        (el) => !el.closest('.term-inspector, .pdf-reader, .inline-cloze-drawer, .studio-dialog'),
      );
      expect(primaries.length, `${label}: quá ${maxPrimary} nút primary`).toBeLessThanOrEqual(maxPrimary);
    };

    // 1. Phiên Gia sư chưa chấm + mở menu Thêm + mở khung Sách PDF
    const unsubmitted = makeTutorState(false, 1);
    mockedApi.studyGetSessionState.mockResolvedValue(unsubmitted);
    await act(async () => {
      root!.render(<WorkbenchView key="ds-tutor" initialSessionId={unsubmitted.session.id} />);
    });
    expect(container!.querySelectorAll('.option-btn').length).toBeGreaterThan(0);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.study-tools-trigger')?.click();
      container!.querySelector<HTMLButtonElement>('button[aria-label="Mở sách PDF"]')?.click();
    });
    assertCleanWorkbench(container!, 'Gia sư chưa chấm + menu Thêm + khung Sách');
    for (const btn of Array.from(container!.querySelectorAll<HTMLButtonElement>('.study-tools .ash-btn, .split-pane .split-head .ash-btn'))) {
      expect(btn.getAttribute('data-variant'), `Nút hộp trong Thêm/tab tách phải dùng secondary: ${btn.textContent || btn.getAttribute('aria-label')}`).toBe('secondary');
      expect(btn.getAttribute('data-size'), `Nút gọn trong Thêm/tab tách phải dùng data-size="sm": ${btn.textContent || btn.getAttribute('aria-label')}`).toBe('sm');
    }

    // 2. Phiên Gia sư đã nộp (tổng kết + lời giải + nguồn tham khảo)
    const submittedTutor: StudySessionStateDto = {
      ...makeTutorState(true, 1),
      session: {
        ...makeTutorState(true, 1).session,
        status: 'submitted',
        correctCount: 0,
        incorrectCount: 1,
        unansweredCount: 0,
      },
      navItems: [
        {
          ...makeTutorState(true, 1).navItems[0],
          isSubmitted: true,
          isCorrect: false,
        },
      ],
    };
    mockedApi.studyGetSessionState.mockResolvedValue(submittedTutor);
    await act(async () => {
      root!.render(<WorkbenchView key="ds-done" initialSessionId={submittedTutor.session.id} />);
    });
    const drawer = container!.querySelector<HTMLDetailsElement>('[data-testid="submitted-missed-drawer"]');
    if (drawer) drawer.open = true;
    assertCleanWorkbench(container!, 'Gia sư đã nộp + Tổng kết', 1);
    expect(container!.querySelector('[data-testid="submitted-session-summary"]')?.querySelectorAll('[style]')).toHaveLength(0);
    for (const btn of Array.from(container!.querySelectorAll<HTMLButtonElement>('[data-testid="missed-item-1"] .ash-btn'))) {
      expect(btn.getAttribute('data-size'), `Nút hàng câu sai phải dùng data-size="sm": ${btn.textContent}`).toBe('sm');
    }

    // 3. Kết quả Thi thử & Xem lại bài thi
    const submittedExam: StudySessionStateDto = {
      ...submittedTutor,
      session: {
        ...submittedTutor.session,
        id: 'sess-exam-done',
        mode: 'exam',
        status: 'submitted',
      },
    };
    mockedApi.studyGetSessionState.mockResolvedValue(submittedExam);
    await act(async () => {
      root!.render(<WorkbenchView key="ds-exam" initialSessionId={submittedExam.session.id} />);
    });
    assertCleanWorkbench(container!, 'Kết quả Thi thử', 1);

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.exam-results .ash-btn[data-variant="primary"]')?.click();
    });
    assertCleanWorkbench(container!, 'Xem lại bài thi', 1);
    for (const btn of Array.from(container!.querySelectorAll<HTMLButtonElement>('.exam-review-bar .ash-btn'))) {
      expect(btn.getAttribute('data-size'), `Nút trên thanh xem lại bài thi phải dùng data-size="sm": ${btn.textContent}`).toBe('sm');
    }
  });

  it('RM-24 (#253) · tablet dọc 669px trên Android bật compactFsrs khi chữ phóng >= 150% và trở lại đầy đủ khi về 100%', async () => {
    const uaSpy = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15)');
    const prevW = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 669 });
    document.documentElement.style.fontSize = '16px';
    try {
      const answered = makeTutorState(true, 1);
      mockedApi.studyGetSessionState.mockResolvedValue(answered);
      await act(async () => {
        root!.render(<WorkbenchView key="fs200-669" initialSessionId={answered.session.id} />);
      });
      // 100% ở 669px (>= 576px): giữ dòng trạng thái FSRS đầy đủ.
      expect(document.documentElement.dataset.textZoom).toBeUndefined();
      expect(container!.querySelector('[data-testid="fsrs-saved-status"]')?.textContent).toContain('ôn lại sau');

      // 200% (32px) trên Android ở 669px: bật data-text-zoom="large" và compactFsrs 1 dòng.
      await act(async () => {
        document.documentElement.style.fontSize = '32px';
        await Promise.resolve();
      });
      expect(document.documentElement.dataset.textZoom).toBe('large');
      expect(container!.querySelector('[data-testid="fsrs-saved-status"]')?.textContent).toMatch(/^Đã lưu, ôn lại /);

      // Giảm về 100%: tắt gọn data-text-zoom và trả lại trạng thái đầy đủ.
      await act(async () => {
        document.documentElement.style.fontSize = '16px';
        await Promise.resolve();
      });
      expect(document.documentElement.dataset.textZoom).toBeUndefined();
      expect(container!.querySelector('[data-testid="fsrs-saved-status"]')?.textContent).toContain('ôn lại sau');
    } finally {
      document.documentElement.style.fontSize = '';
      delete document.documentElement.dataset.textZoom;
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: prevW });
      uaSpy.mockRestore();
    }
  });
});

describe('#293 · nhịp đổi màn trắc nghiệm trên Android', () => {
  const button = (text: string) => [...container!.querySelectorAll<HTMLButtonElement>('.workbench-action-bar button')]
    .find((b) => b.textContent?.includes(text))!;
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const press = (text: string) => act(async () => { button(text).focus(); button(text).click(); });
  const open = async (state: StudySessionStateDto) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    vi.useFakeTimers();
    mockedApi.studyGetSessionState.mockResolvedValueOnce(state);
    await act(async () => root!.render(<WorkbenchView initialSessionId={state.session.id} />));
  };
  const exam = (ordinal: number, remainingMs: number) => {
    const state = makeTutorState(false, ordinal);
    return { ...state, session: { ...state.session, id: 'exam-293', mode: 'exam' as const, remainingMs } };
  };
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('Kiểm tra và Câu tiếp đợi đủ 100 ms, bấm đúp chỉ gửi một lần', async () => {
    mockedApi.studySubmitTutorItem.mockResolvedValueOnce(makeTutorState(true));
    await open(makeTutorState(false));
    await act(async () => container!.querySelector<HTMLButtonElement>('.option-btn')!.click());
    await press('Kiểm tra');
    await wait(50);
    await press('Kiểm tra');
    await wait(49);
    expect(container!.querySelector('.study-verdict')).toBeNull();
    await wait(1);
    expect(document.activeElement).toBe(container!.querySelector('.study-verdict'));
    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledTimes(1);

    mockedApi.studyGetSessionState.mockResolvedValueOnce(makeTutorState(false, 2));
    await press('Câu tiếp');
    await wait(99);
    expect(container!.textContent).not.toContain('Câu thứ hai không có manh mối.');
    await wait(1);
    expect(document.activeElement?.textContent).toContain('Câu thứ hai không có manh mối.');
  });

  it('rời phiên trong lúc chờ thì câu mới không hiện nữa', async () => {
    await open(makeTutorState(true));
    mockedApi.studyGetSessionState.mockResolvedValueOnce(makeTutorState(false, 2));
    await press('Câu tiếp');
    await act(async () => root!.render(<WorkbenchView key="khac" />));
    await wait(500);
    expect(container!.textContent).not.toContain('Câu thứ hai không có manh mối.');
  });

  it('thi có giờ: đồng hồ không được cộng thời gian chờ', async () => {
    await open(exam(1, 60_000));
    mockedApi.studyGetSessionState.mockResolvedValueOnce(exam(2, 10_050));
    await press('Câu tiếp');
    await wait(100);
    expect(container!.textContent).toContain('Câu thứ hai không có manh mối.');
    // Còn 10.050 ms lúc máy trả lời, đã chờ 100 ms: phải hiện 10 giây, không phải 11.
    expect(container!.textContent).toMatch(/00:10/);
    expect(container!.textContent).not.toMatch(/00:11/);
  });

  it('hết giờ đúng lúc chờ thì bài đã nộp không bị đè bằng câu cũ', async () => {
    await open(exam(1, 1_050));
    const submitted = makeTutorState(true, 1);
    submitted.session = { ...submitted.session, id: 'exam-293', mode: 'exam', status: 'submitted', remainingMs: 0 };
    mockedApi.studyObserveClock.mockResolvedValue(submitted);
    // Nhịp đồng hồ 500 ms: hết giờ được thấy ở mốc 1.500, giữa lần bấm 1.450 và lúc đổi màn 1.550.
    await wait(1_450);
    expect(mockedApi.studyObserveClock).not.toHaveBeenCalled();
    mockedApi.studyGetSessionState.mockResolvedValueOnce(exam(2, 60_000));
    await press('Câu tiếp');
    await wait(60);
    expect(mockedApi.studyObserveClock).toHaveBeenCalledTimes(1);
    await wait(500);
    expect(container!.textContent).not.toContain('Câu thứ hai không có manh mối.');
  });
});

describe('isOverridingSrs theo từng câu (#129)', () => {
  const makeOverrideOutcome = (rating: 'hard' | 'easy', logId: string, days: number) => ({
    card: {
      cardId: 'qbank:1:MH-01',
      cardKind: 'qbank' as const,
      questionId: 1,
      flashcardId: null,
      pinnedRevisionId: 1,
      schedulerVersion: 'fsrs-5',
      state: 'review' as const,
      stability: 8.4,
      difficulty: 4.5,
      elapsedDays: 0,
      scheduledDays: days,
      dueEpochMs: 1_750_000_000_000 + days * 86_400_000,
      lastReviewEpochMs: 1_750_000_000_000,
      reps: 2,
      lapses: 0,
      isSuspended: false,
      createdMs: 1_749_999_000_000,
      updatedMs: 1_750_000_005_000,
    },
    log: {
      id: logId,
      cardId: 'qbank:1:MH-01',
      idempotencyKey: `override-${logId}`,
      supersedesLogId: 'log-1',
      attemptId: 1,
      rating,
      ratingSource: 'userOverride' as const,
      stateBefore: 'learning' as const,
      stateAfter: 'review' as const,
      stabilityBefore: 2.5,
      stabilityAfter: 8.4,
      difficultyBefore: 5.0,
      difficultyAfter: 4.5,
      elapsedDays: 0,
      scheduledDays: days,
      reviewEpochMs: 1_750_000_000_000,
      dueEpochMsAfter: 1_750_000_000_000 + days * 86_400_000,
      activeFocusMs: 1200,
      schedulerVersion: 'fsrs-5' as const,
      sourceDeviceId: 'dev-1',
      createdMs: 1_750_000_005_000,
    },
    idempotentReplay: false,
    intervalPreviews: makeTutorState(true, 1).activeItem.srs!.intervalPreviews,
    intervalPreviewsExact: true,
  });

  it.each(['thành công', 'lỗi', 'xong lúc quay lại'])('#129: A → B → A giữ đúng lượt chấm khi %s', async (mode) => {
    setViewportDesktop(true);
    const a = makeTutorState(true, 1);
    const b = makeTutorState(true, 2);
    b.activeItem.srs = { ...b.activeItem.srs!, lastLogId: 'log-B' };
    const savingA = deferred<ReturnType<typeof makeOverrideOutcome>>();
    const savingB = deferred<ReturnType<typeof makeOverrideOutcome>>();
    const reloadA = deferred<StudySessionStateDto>();
    mockedApi.studyGetSessionState.mockResolvedValueOnce(a).mockResolvedValueOnce(b).mockReturnValueOnce(reloadA.promise);
    mockedApi.srsOverrideReview.mockReturnValueOnce(savingA.promise).mockReturnValueOnce(savingB.promise);
    await act(async () => root!.render(<WorkbenchView initialSessionId={a.session.id} />));
    const jump = (i: number) => act(async () => container!.querySelectorAll<HTMLButtonElement>('.study-qs-btn')[i].click());
    const rate = (i: number) => act(async () => container!.querySelectorAll<HTMLButtonElement>('button.rate-btn')[i].click());
    const status = () => container!.querySelector<HTMLElement>('[data-testid="fsrs-saved-status"]')!;
    await rate(3);
    await jump(1);
    await rate(1);
    await jump(0);
    const finishA = () => act(async () => {
      if (mode === 'lỗi') savingA.reject(new Error('Lỗi chấm A'));
      else savingA.resolve(makeOverrideOutcome('easy', 'log-A-new', 13));
    });
    if (mode === 'xong lúc quay lại') await finishA();
    await act(async () => reloadA.resolve(a));
    if (mode !== 'xong lúc quay lại') {
      expect(status().dataset.state).toBe('saving');
      await rate(2);
      await finishA();
    }
    await act(async () => savingB.resolve(makeOverrideOutcome('hard', 'log-B-new', 4)));
    expect(mockedApi.srsOverrideReview.mock.calls.map(([id, code]) => [id, code])).toEqual([['log-1', 4], ['log-B', 2]]);
    expect(status().textContent).toContain(mode === 'lỗi' ? 'Không lưu được mức mới' : '13 ngày');
    mockedApi.srsOverrideReview.mockResolvedValueOnce(makeOverrideOutcome('hard', 'log-A-retry', 2));
    await rate(1);
    expect(mockedApi.srsOverrideReview).toHaveBeenLastCalledWith(
      mode === 'lỗi' ? 'log-1' : 'log-A-new', 2, expect.any(String),
    );
  });

  it('đổi câu trong lúc đang lưu mức mới không báo nhầm "Đã lưu" trên câu cũ, câu mới không hiện "Đang lưu mức mới…" và phản hồi cũ không đụng câu mới', async () => {
    setViewportDesktop(true);
    const q1 = makeTutorState(true, 1);
    q1.session.id = 'sess-129-srs-jump';
    const q2 = makeTutorState(true, 2);
    q2.session.id = 'sess-129-srs-jump';
    q2.activeItem = {
      ...q2.activeItem,
      srs: { ...q2.activeItem.srs!, lastLogId: 'log-q2', currentRating: 'good' },
    };

    const overrideQ1 = deferred<ReturnType<typeof makeOverrideOutcome>>();
    const loadQ2 = deferred<StudySessionStateDto>();
    mockedApi.studyGetSessionState
      .mockResolvedValueOnce(q1)
      .mockReturnValueOnce(loadQ2.promise);
    mockedApi.srsOverrideReview.mockReturnValueOnce(overrideQ1.promise);

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-129-srs-jump" initialSessionSeq={1} />);
    });

    const status = () => container!.querySelector<HTMLElement>('[data-testid="fsrs-saved-status"]');
    const spoken = () => container!.querySelector<HTMLElement>('[data-testid="fsrs-saved-spoken"]');
    const rateBtns = () => Array.from(container!.querySelectorAll<HTMLButtonElement>('button.rate-btn'));

    // Bấm đổi mức câu 1 -> hiện "Đang lưu mức mới…"
    await act(async () => rateBtns()[3].click());
    expect(status()?.textContent).toBe('Đang lưu mức mới…');

    // Chuyển sang câu 2 khi studyGetSessionState còn đang tải -> câu 1 không được báo giả "Đã lưu"
    await act(async () => {
      container!.querySelectorAll<HTMLButtonElement>('.study-qs-btn')[1].click();
    });
    expect(status()?.textContent).toBe('Đang lưu mức mới…');
    expect(spoken()?.textContent).not.toContain('Đã lưu');

    // Câu 2 tải xong khi lần lưu câu 1 vẫn đang bay -> câu 2 không hiện "Đang lưu mức mới…" và bấm được ngay
    await act(async () => {
      loadQ2.resolve(q2);
      await Promise.resolve();
    });
    expect(status()?.textContent).not.toContain('Đang lưu mức mới…');
    expect(rateBtns().every((b) => !b.disabled)).toBe(true);

    // Bấm lưu mức mới trên câu 2 -> câu 2 hiện "Đang lưu mức mới…"
    const overrideQ2 = deferred<ReturnType<typeof makeOverrideOutcome>>();
    mockedApi.srsOverrideReview.mockReturnValueOnce(overrideQ2.promise);
    await act(async () => rateBtns()[1].click());
    expect(status()?.textContent).toBe('Đang lưu mức mới…');

    // Lần lưu cũ của câu 1 về muộn (lỗi) -> không xóa trạng thái đang lưu hay gắn lỗi lên câu 2
    await act(async () => {
      overrideQ1.reject(new Error('Lỗi muộn câu 1'));
      await Promise.resolve();
    });
    expect(status()?.textContent).toBe('Đang lưu mức mới…');
    expect(status()?.getAttribute('data-state')).toBe('saving');
    expect(container!.textContent).not.toContain('Lỗi muộn câu 1');

    // Lần lưu câu 2 hoàn tất -> câu 2 cập nhật đúng kết quả của câu 2
    await act(async () => {
      overrideQ2.resolve(makeOverrideOutcome('hard', 'log-q2-new', 12));
      await Promise.resolve();
    });
    expect(status()?.textContent).toContain('Đã lưu: Khó, ôn lại sau 12 ngày');
  });

  it('kết thúc phiên sang câu khác khi đang lưu mức mới không giữ nhãn "Đang lưu mức mới…" trên câu mới', async () => {
    setViewportDesktop(true);
    const q1 = makeTutorState(true, 1);
    q1.session.id = 'sess-129-srs-finish';
    const submittedOnQ2 = makeTutorState(true, 2);
    submittedOnQ2.session = { ...submittedOnQ2.session, id: 'sess-129-srs-finish', status: 'submitted' };
    submittedOnQ2.activeItem = {
      ...submittedOnQ2.activeItem,
      srs: { ...submittedOnQ2.activeItem.srs!, lastLogId: 'log-q2-sub', currentRating: 'good' },
    };

    const overrideQ1 = deferred<ReturnType<typeof makeOverrideOutcome>>();
    mockedApi.studyGetSessionState
      .mockResolvedValueOnce(q1)
      .mockResolvedValueOnce(q1)
      .mockResolvedValueOnce(q1);
    mockedApi.srsOverrideReview.mockReturnValueOnce(overrideQ1.promise);
    mockedApi.studyFinishOrAbandonSession.mockResolvedValueOnce(submittedOnQ2);

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sess-129-srs-finish" initialSessionSeq={2} />);
    });

    const status = () => container!.querySelector<HTMLElement>('[data-testid="fsrs-saved-status"]');
    const rateBtns = () => Array.from(container!.querySelectorAll<HTMLButtonElement>('button.rate-btn'));

    await act(async () => rateBtns()[3].click());
    expect(status()?.textContent).toBe('Đang lưu mức mới…');

    // Kết thúc phiên gia sư trong lúc override câu 1 vẫn đang bay
    const finishBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button'))
      .find((b) => b.classList.contains('study-finish-tutor'))!;
    await act(async () => finishBtn.click());
    const acceptBtn = document.querySelector<HTMLButtonElement>('.ash-confirm[open] [data-confirm="accept"]')!;
    await act(async () => acceptBtn.click());

    // Câu 2 sau khi kết thúc không được hiện "Đang lưu mức mới…"
    expect(status()?.textContent).not.toContain('Đang lưu mức mới…');
    expect(rateBtns().every((b) => !b.disabled)).toBe(true);

    // Lần lưu cũ của câu 1 lỗi về muộn không ảnh hưởng câu mới
    await act(async () => {
      overrideQ1.reject(new Error('Lỗi muộn sau khi kết thúc'));
      await Promise.resolve();
    });
    expect(status()?.getAttribute('data-state')).toBe('idle');
    expect(container!.textContent).not.toContain('Lỗi muộn sau khi kết thúc');
  });

  it('#314 · studyGetSessionState đi qua cổng thế hệ: chặn ghi kho mới khi khôi phục, bỏ kết quả trễ và giữ đồng hồ/đáp án Thi thử', async () => {
    setViewportDesktop(true);
    const makeExam = (ordinal: number, stem: string, draft: number | null = null): StudySessionStateDto => {
      const base = makeTutorState(false, ordinal);
      return {
        ...base,
        session: {
          ...base.session,
          id: 'exam-314-gate',
          mode: 'exam',
          status: 'inProgress',
          currentItemOrdinal: ordinal,
          totalItems: 3,
          remainingMs: 300_000,
          deadlineEpochMs: Date.now() + 300_000,
        },
        activeItem: {
          ...base.activeItem,
          itemOrdinal: ordinal,
          stem,
          draftOptionOrdinal: draft,
          selectedOptionOrdinal: null,
          isSubmitted: false,
        },
        navItems: [1, 2, 3].map((ord) => ({
          ...base.navItems[0],
          sessionItemId: 1000 + ord,
          itemOrdinal: ord,
          questionId: 100 + ord,
          externalId: `EX-${ord}`,
          isSubmitted: false,
          isCorrect: null,
          isFlagged: false,
          isLocked: false,
          hasDraft: ord === 1 && draft !== null,
          draftOptionOrdinal: ord === 1 ? draft : null,
        })),
      };
    };

    const q1 = makeExam(1, 'Câu thi 1 kho cũ', 2);
    const q2 = makeExam(2, 'Câu thi 2 sau abort');
    const q3Stale = makeExam(3, 'Câu thi 3 trễ từ kho cũ');

    mockedApi.studyGetSessionState.mockResolvedValueOnce(q1);
    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="exam-314-gate" />);
    });
    expect(container!.textContent).toContain('Câu thi 1 kho cũ');
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(1);

    const navBtn = (ordinal: number) =>
      Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.getAttribute('aria-label')?.startsWith(`Câu ${ordinal}`) || b.textContent?.trim() === String(ordinal),
      )!;

    // 1) Đang khôi phục kho -> chuyển sang câu 2 bị tạm giữ; commit -> không gọi sang kho mới, không hiện lỗi, giữ câu 1.
    const guardCommit = await beginStoreRestore(500);
    await act(async () => {
      navBtn(2).click();
    });
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(1);
    await act(async () => {
      guardCommit.commit();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[role="alert"]')).toBeNull();
    expect(container!.textContent).toContain('Câu thi 1 kho cũ');
    expect(container!.textContent).toMatch(/0[45]:[0-5]\d/);
    expect(
      Array.from(container!.querySelectorAll<HTMLButtonElement>('.option-btn'))[1]?.getAttribute('aria-checked'),
    ).toBe('true');

    // 2) Khi khôi phục bị hủy (abort) -> chuyển câu đi tiếp bình thường, giữ đồng hồ & không báo lỗi.
    mockedApi.studyGetSessionState.mockResolvedValueOnce(q2);
    const guardAbort = await beginStoreRestore(500);
    await act(async () => {
      navBtn(2).click();
    });
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(1);
    await act(async () => {
      guardAbort.abort();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(2);
    expect(mockedApi.studyGetSessionState).toHaveBeenLastCalledWith('exam-314-gate', 2);
    expect(container!.textContent).toContain('Câu thi 2 sau abort');
    expect(container!.textContent).toMatch(/0[45]:[0-5]\d/);
    expect(container!.querySelector('[role="alert"]')).toBeNull();

    // 3) Kết quả studyGetSessionState đang bay trả về trễ sau khi đổi kho -> không được hiển thị.
    const lateQ3 = deferred<StudySessionStateDto>();
    mockedApi.studyGetSessionState.mockReturnValueOnce(lateQ3.promise);
    await act(async () => {
      navBtn(3).click();
    });
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(3);
    const guardLate = await beginStoreRestore(0);
    guardLate.commit();
    await act(async () => {
      lateQ3.resolve(q3Stale);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container!.textContent).not.toContain('Câu thi 3 trễ từ kho cũ');
    expect(container!.textContent).toContain('Câu thi 2 sau abort');
  });

  it('#314 · WorkbenchView tạo Cloze từ câu đã nộp chặn studyGetSessionState sang kho mới khi commit và bỏ kết quả trễ', async () => {
    setViewportDesktop(true);
    const submitted = makeTutorState(true, 1);
    submitted.session = { ...submitted.session, id: 'sub-314-cloze', status: 'submitted', totalItems: 2 };
    submitted.navItems = [
      { ...submitted.navItems[0], itemOrdinal: 1, isSubmitted: true, isCorrect: true },
      { ...submitted.navItems[0], sessionItemId: 2002, itemOrdinal: 2, questionId: 202, externalId: 'Q-202', isSubmitted: true, isCorrect: false },
    ];
    mockedApi.studyGetSessionState.mockResolvedValueOnce(submitted);

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId="sub-314-cloze" />);
    });
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(1);

    const clozeBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Tạo Cloze câu 2"]')!;
    expect(clozeBtn).toBeTruthy();

    const guard = await beginStoreRestore(500);
    await act(async () => {
      clozeBtn.click();
    });
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(1);
    await act(async () => {
      guard.commit();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedApi.studyGetSessionState).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('.inline-cloze-drawer')).toBeNull();
  });

  it('#320 · hiện thông báo trang gần đúng ở khung PDF bên phải khi trích dẫn không chắc trang', async () => {
    setViewportDesktop(true);
    const state = makeTutorState(true, 1);
    state.activeItem.referenceSource =
      "Miller's Anesthesia 10th Ed, Ch. 53 (tr. 1740); Miller's Anesthesia 10th Ed, Ch. 1 (tr. 3)";
    mockedApi.studyGetSessionState.mockResolvedValueOnce(state);
    mockedApi.knowledgeResolveCitation
      .mockResolvedValueOnce({
        bookId: BOOK_MILLER.id,
        bookTitle: BOOK_MILLER.title,
        pageIndex: 14,
        printedPage: '1740',
        confidence: 'exact',
        pageApproximate: true,
      })
      .mockResolvedValueOnce({
        bookId: BOOK_MILLER.id,
        bookTitle: BOOK_MILLER.title,
        pageIndex: 2,
        printedPage: '3',
        confidence: 'exact',
        pageApproximate: false,
      });

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId={state.session.id} />);
    });

    const buttons = container!.querySelectorAll<HTMLButtonElement>('.citation-card-btn');
    expect(buttons.length).toBe(2);

    await act(async () => {
      buttons[0].focus();
      buttons[0].click();
    });
    const approxNotice = container!.querySelector('.split-pane .evidence-approx-notice[role="status"]');
    expect(approxNotice).not.toBeNull();
    expect(approxNotice?.textContent).toContain('Trang gần đúng');
    expect(approxNotice?.textContent).toContain('1740');

    await act(async () => {
      buttons[1].focus();
      buttons[1].click();
    });
    expect(container!.querySelector('.split-pane .evidence-approx-notice')).toBeNull();
  });

  it('#320 · nguồn chỉ có chương không có mục lục PDF không báo giả "Trang gần đúng" ở trang 1', async () => {
    setViewportDesktop(true);
    const state = makeTutorState(true, 1);
    state.activeItem.referenceSource = "Miller's Anesthesia 10th Ed, Chương 7";
    mockedApi.studyGetSessionState.mockResolvedValueOnce(state);
    mockedApi.knowledgeResolveCitation.mockResolvedValueOnce({
      bookId: BOOK_MILLER.id,
      bookTitle: BOOK_MILLER.title,
      pageIndex: 0,
      printedPage: null,
      confidence: 'exact',
      pageApproximate: true,
    });

    await act(async () => {
      root!.render(<WorkbenchView initialSessionId={state.session.id} />);
    });

    const btn = container!.querySelector<HTMLButtonElement>('.citation-card-btn')!;
    await act(async () => {
      btn.focus();
      btn.click();
    });
    const notice = container!.querySelector('.split-pane .evidence-approx-notice[role="status"]');
    expect(notice?.textContent).toContain('đầu sách');
    expect(notice?.textContent).not.toContain('Trang gần đúng');
  });

  it('#320 · hai lượt bấm trích dẫn nhanh liên tiếp không treo giao diện và không đóng sách đang mở ở Thư viện', async () => {
    setViewportDesktop(true);
    const state = makeTutorState(true, 1);
    state.activeItem.referenceSource =
      "Miller's Anesthesia 10th Ed, Ch. 53 (tr. 1740); Miller's Anesthesia 10th Ed, Ch. 14 (tr. 293)";
    mockedApi.studyGetSessionState.mockResolvedValueOnce(state);

    let finishFirst!: (val: {
      bookId: string;
      bookTitle: string;
      pageIndex: number;
      printedPage: string;
      confidence: string;
      pageApproximate: boolean;
    }) => void;
    mockedApi.knowledgeResolveCitation
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValueOnce({
        bookId: BOOK_MILLER.id,
        bookTitle: BOOK_MILLER.title,
        pageIndex: 485,
        printedPage: '293',
        confidence: 'exact',
        pageApproximate: false,
      });

    await act(async () => {
      root!.render(
        <WorkbenchView
          initialSessionId={state.session.id}
          activeLibraryBookId={BOOK_MILLER.id}
        />,
      );
    });

    const buttons = container!.querySelectorAll<HTMLButtonElement>('.citation-card-btn');
    expect(buttons.length).toBe(2);

    // Lượt bấm 1 đang xử lý: bấm trùng ngay cùng nhịp không gọi thêm IPC, nút 2 bị vô hiệu
    await act(async () => {
      buttons[0].focus();
      buttons[0].click();
      buttons[0].click();
    });
    expect(mockedApi.knowledgeResolveCitation).toHaveBeenCalledTimes(1);
    expect(buttons[0].getAttribute('aria-busy')).toBe('true');
    expect(buttons[1].disabled).toBe(true);
    await act(async () => {
      buttons[1].click();
    });
    expect(mockedApi.knowledgeResolveCitation).toHaveBeenCalledTimes(1);

    // Hoàn tất lượt 1 (gần đúng) -> giao diện mở trang 15 + hiện báo gần đúng, mở khóa nút 2
    await act(async () => {
      finishFirst({
        bookId: BOOK_MILLER.id,
        bookTitle: BOOK_MILLER.title,
        pageIndex: 14,
        printedPage: '1740',
        confidence: 'exact',
        pageApproximate: true,
      });
    });
    expect(buttons[0].getAttribute('aria-busy')).toBeNull();
    expect(buttons[1].disabled).toBe(false);
    expect(container!.querySelector('.split-pane .evidence-approx-notice')?.textContent).toContain('1740');

    // Lượt bấm 2 ngay sau đó -> nhảy đúng trang mới và gỡ thông báo gần đúng
    await act(async () => {
      buttons[1].focus();
      buttons[1].click();
    });
    expect(mockedApi.knowledgeResolveCitation).toHaveBeenCalledTimes(2);
    expect(container!.querySelector('.split-pane .evidence-approx-notice')).toBeNull();

    // Đóng khung đôi không được đóng sách đang mở song song ở Thư viện
    mockedApi.libraryCloseBook.mockClear();
    const closeBtn = container!.querySelector<HTMLButtonElement>(
      'button[aria-label="Đóng khung bên cạnh"]',
    )!;
    await act(async () => {
      closeBtn.click();
    });
    expect(mockedApi.libraryCloseBook).not.toHaveBeenCalledWith(BOOK_MILLER.id);
  });

  it('Tra cứu thuốc nội tuyến trong lời giải MCQ mở Thẻ thuốc ở split-pane và bị khóa 100% ở Strict Exam', async () => {
    setViewportDesktop(true);
    const onOpenResource = vi.fn();
    const drugCatalogMock = {
      items: [
        {
          builtin: true,
          itemId: 'drug-propofol',
          kind: 'drug',
          category: 'iv_anesthetic',
          title: 'Propofol · đọc nhãn 10 mg/mL',
          source: 'DailyMed',
          version: '2024',
          conflict: false,
          saved: false,
          due: null,
          last: null,
          isoClass: 'induction',
          highAlert: true,
        },
        {
          builtin: true,
          itemId: 'drug-rocuronium',
          kind: 'drug',
          category: 'nmba',
          title: 'Rocuronium · 10 mg/mL',
          source: "Miller's Anesthesia",
          version: '2024',
          conflict: false,
          saved: false,
          due: null,
          last: null,
          isoClass: 'nmba',
          highAlert: false,
        },
      ],
      total: 2,
      pending: 0,
      packErrors: [],
      drafts: [],
    };
    const propofolDetail = {
      itemId: 'drug-propofol',
      heads: [
        {
          revisionId: 'rev-pro-1',
          deleted: false,
          updated: 1,
          payload: {
            kind: 'drug',
            category: 'iv_anesthetic',
            title: 'Propofol · đọc nhãn 10 mg/mL',
            scope: 'Thuốc mê tĩnh mạch nhóm phenol. Phục vụ học tập (non-CDS).',
            tags: 'PRO',
            nodes: [],
            sources: [],
            drug: {
              form: 'Nhũ tương 1% · 10 mg/mL',
              group: 'Thuốc mê tĩnh mạch',
              mechanism: 'Tăng cường GABA-A.',
              notes: 'Gây hạ huyết áp và ngưng thở.',
              contexts: 'Khởi mê & TIVA',
            },
            drugSpec: {
              isoClass: 'induction',
              highAlert: true,
              pk: {
                weightBasis: 'LBW',
                onset: '15 – 45 giây',
                peak: '1 – 2 phút',
                duration: '5 – 10 phút',
                elimination: 'Gan + ngoài gan',
              },
              dosing: [
                {
                  indication: 'Khởi mê người lớn',
                  route: 'IV',
                  dose: '1,5 – 2,5 mg/kg',
                  notes: 'Chuẩn độ chậm ở người cao tuổi',
                },
              ],
              populations: [],
              safety: {
                contraindications: ['Huyết động mất bù'],
                adverse: ['Hạ huyết áp'],
                dilutionCompat: ['Nhũ tương 1% nguyên chất'],
              },
            },
          },
        },
      ],
      notes: [],
      due: null,
      history: [],
    };

    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'resource_list') return drugCatalogMock;
      if (cmd === 'resource_get') return propofolDetail;
      return undefined;
    });

    // 1. Chế độ Strict Exam đang thi: tuyệt đối KHÔNG gọi resource_list và KHÔNG hiển thị chip thuốc
    const examState = makeTutorState(false, 1);
    examState.session.id = 'session-strict-exam-drug-test';
    examState.session.mode = 'exam';
    examState.session.status = 'inProgress';
    examState.activeItem.stem = 'Khởi mê chuỗi nhanh bằng Propofol và Rocuronium.';
    mockedApi.studyGetSessionState.mockResolvedValueOnce(examState);

    await act(async () => {
      root!.render(
        <WorkbenchView
          initialSessionId={examState.session.id}
          onOpenResource={onOpenResource}
        />,
      );
    });
    expect(container!.querySelector('[data-testid="workbench-mentioned-drugs"]')).toBeNull();
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith('resource_list', expect.anything());

    // 2. Chế độ Gia sư đã trả lời: hiển thị chip thuốc chuẩn ISO, bấm mở ngay tab Thẻ thuốc ở split-pane
    const tutorState = makeTutorState(true, 1);
    tutorState.session.id = 'session-tutor-drug-test';
    tutorState.activeItem.stem = 'Khởi mê bằng Propofol và giãn cơ Rocuronium.';
    tutorState.activeItem.keyLearningPoint = 'Propofol có khởi phát nhanh qua thụ thể GABA-A.';
    mockedApi.studyGetSessionState.mockResolvedValueOnce(tutorState);

    await act(async () => {
      root!.render(
        <WorkbenchView
          initialSessionId={tutorState.session.id}
          onOpenResource={onOpenResource}
        />,
      );
    });
    // Chờ effect nạp danh mục thuốc Sổ tay hoàn tất
    await act(async () => {
      await Promise.resolve();
    });

    const chipStrip = container!.querySelector('[data-testid="workbench-mentioned-drugs"]');
    expect(chipStrip).not.toBeNull();
    expect(chipStrip?.textContent).toContain('Propofol');
    expect(chipStrip?.textContent).toContain('Rocuronium');

    const propofolChip = container!.querySelector<HTMLButtonElement>(
      '[data-testid="workbench-drug-chip-drug-propofol"]',
    )!;
    await act(async () => {
      propofolChip.click();
    });
    expect(container!.querySelector('[data-testid="split-drug-tab"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(container!.querySelector('[data-testid="split-inline-drug-monograph"]')?.textContent).toContain(
      '15 – 45 giây',
    );

    const openFullBtn = container!.querySelector<HTMLButtonElement>(
      '[data-testid="split-open-drug-handbook-btn"]',
    )!;
    await act(async () => {
      openFullBtn.click();
    });
    expect(onOpenResource).toHaveBeenCalledWith('drug-propofol');

    // 3. Chuyển trực tiếp từ Gia sư (đang mở Thẻ thuốc) sang Strict Exam: phải tự đóng Thẻ thuốc và ẩn chip
    const nextExamState = makeTutorState(false, 1);
    nextExamState.session.id = 'session-strict-exam-transition-test';
    nextExamState.session.mode = 'exam';
    nextExamState.session.status = 'inProgress';
    nextExamState.activeItem.stem = 'Khởi mê chuỗi nhanh bằng Propofol và Rocuronium.';
    mockedApi.studyGetSessionState.mockResolvedValueOnce(nextExamState);

    await act(async () => {
      root!.render(
        <WorkbenchView
          initialSessionId={nextExamState.session.id}
          onOpenResource={onOpenResource}
        />,
      );
    });
    expect(container!.querySelector('[data-testid="split-inline-drug-monograph"]')).toBeNull();
    expect(container!.querySelector('[data-testid="workbench-mentioned-drugs"]')).toBeNull();
  });

  it('StrictMode và đổi câu khi resource_list đang chờ không làm kẹt rỗng chip thuốc, đồng thời thuốc cá nhân không drugSpec vẫn hiện banner non-CDS', async () => {
    setViewportDesktop(true);
    const onOpenResource = vi.fn();
    let resolveCatalog!: (value: unknown) => void;
    let listCalls = 0;
    const personalDrugCatalog = {
      items: [
        {
          builtin: false,
          itemId: 'drug-personal-lidocaine',
          kind: 'drug',
          category: 'local_anesthetic',
          title: 'Lidocaine · ghi chú cá nhân',
          source: 'Cá nhân',
          version: '1',
          conflict: false,
          saved: false,
          due: null,
          last: null,
        },
      ],
      total: 1,
      pending: 0,
      packErrors: [],
      drafts: [],
    };
    const personalDrugDetail = {
      itemId: 'drug-personal-lidocaine',
      heads: [
        {
          revisionId: 'rev-lido-personal-1',
          deleted: false,
          updated: 1,
          payload: {
            kind: 'drug',
            category: 'local_anesthetic',
            title: 'Lidocaine · ghi chú cá nhân',
            scope: 'Ghi chú ôn tập riêng về thuốc tê.',
            tags: 'LIDOCAINE',
            nodes: [],
            sources: [],
            drug: {
              form: 'Ống 2% 20 mg/mL',
              group: 'Thuốc tê amide',
              mechanism: 'Chẹn kênh Na+.',
              notes: 'Không tiêm IV có Adrenaline.',
              contexts: 'Tê thấm & cắt phản xạ NKQ',
            },
          },
        },
      ],
      notes: [],
      due: null,
      history: [],
    };

    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'resource_list') {
        listCalls += 1;
        return new Promise((resolve) => {
          resolveCatalog = resolve;
        });
      }
      if (cmd === 'resource_get') return personalDrugDetail;
      return undefined;
    });

    const tutorState = makeTutorState(true, 1);
    tutorState.session.id = 'session-strictmode-drug-test';
    tutorState.activeItem.stem = 'Dùng Lidocaine giảm phản xạ đặt nội khí quản.';
    tutorState.activeItem.keyLearningPoint = 'Lidocaine nhóm amide.';

    const tutorStateQ2 = makeTutorState(true, 2);
    tutorStateQ2.session.id = 'session-strictmode-drug-test-2';
    tutorStateQ2.activeItem.questionId = 202;
    tutorStateQ2.activeItem.stem = 'Câu 2: Lidocaine 1,5 mg/kg tiêm tĩnh mạch chậm.';
    tutorStateQ2.activeItem.keyLearningPoint = 'Lidocaine nhóm amide (câu 2).';

    mockedApi.studyGetSessionState
      .mockResolvedValueOnce(tutorState)
      .mockResolvedValueOnce(tutorStateQ2);

    await act(async () => {
      root!.render(
        <StrictMode>
          <WorkbenchView
            initialSessionId={tutorState.session.id}
            onOpenResource={onOpenResource}
          />
        </StrictMode>,
      );
    });
    expect(listCalls).toBe(1);
    const resolveFirstCatalog = resolveCatalog;

    // Chuyển sang câu/phiên khác khi resource_list lần đầu CHƯA trả về -> effect cleanup chạy!
    await act(async () => {
      root!.render(
        <StrictMode>
          <WorkbenchView
            initialSessionId={tutorStateQ2.session.id}
            onOpenResource={onOpenResource}
          />
        </StrictMode>,
      );
    });

    await act(async () => {
      resolveFirstCatalog(personalDrugCatalog);
      resolveCatalog(personalDrugCatalog);
      await Promise.resolve();
      await Promise.resolve();
    });

    const chip = container!.querySelector<HTMLButtonElement>(
      '[data-testid="workbench-drug-chip-drug-personal-lidocaine"]',
    );
    expect(chip).not.toBeNull();

    await act(async () => {
      chip!.click();
      await Promise.resolve();
    });

    const monograph = container!.querySelector('[data-testid="split-inline-drug-monograph"]');
    expect(monograph).not.toBeNull();
    expect(monograph?.textContent).toContain('Phục vụ học tập, không thay thế phác đồ lâm sàng');
  });

  it('Chế độ Gia sư chưa trả lời không gọi resource_list và không hiện chip thuốc; chỉ hiện sau khi trả lời', async () => {
    setViewportDesktop(true);
    const drugCatalogMock = {
      items: [
        {
          builtin: true,
          itemId: 'drug-propofol',
          kind: 'drug',
          category: 'iv_anesthetic',
          title: 'Propofol · đọc nhãn 10 mg/mL',
          source: 'DailyMed',
          version: '2024',
          conflict: false,
          saved: false,
          due: null,
          last: null,
          isoClass: 'induction',
          highAlert: true,
        },
      ],
      total: 1,
      pending: 0,
      packErrors: [],
      drafts: [],
    };
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'resource_list') return drugCatalogMock;
      return undefined;
    });

    // 1. Gia sư chưa trả lời: tuyệt đối KHÔNG gọi resource_list và KHÔNG hiển thị chip gợi ý thuốc
    const unansweredTutor = makeTutorState(false, 1);
    unansweredTutor.session.id = 'session-tutor-live-drug-gate';
    unansweredTutor.activeItem.stem = 'Khởi mê bằng Propofol trong gây mê toàn thân.';
    const answeredTutor = makeTutorState(true, 1);
    answeredTutor.session.id = unansweredTutor.session.id;
    answeredTutor.activeItem.stem = unansweredTutor.activeItem.stem;
    mockedApi.studyGetSessionState.mockResolvedValueOnce(unansweredTutor);
    mockedApi.studySubmitTutorItem.mockResolvedValueOnce(answeredTutor);

    await act(async () => {
      root!.render(
        <WorkbenchView
          initialSessionId={unansweredTutor.session.id}
          onOpenResource={vi.fn()}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container!.querySelector('[data-testid="workbench-mentioned-drugs"]')).toBeNull();
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith('resource_list', expect.anything());

    // Chọn phương án A (chưa nộp) -> vẫn KHÔNG gọi resource_list và KHÔNG hiển thị chip thuốc
    const firstOption = container!.querySelector<HTMLButtonElement>('.option-btn')!;
    await act(async () => {
      firstOption.click();
    });
    expect(container!.querySelector('[data-testid="workbench-mentioned-drugs"]')).toBeNull();
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith('resource_list', expect.anything());

    // 2. Nộp câu trả lời ngay trong cùng phiên Gia sư -> lúc này mới nạp resource_list và hiển thị chip thuốc
    const submitBtn = container!.querySelector<HTMLButtonElement>(
      '.workbench-action-bar [aria-keyshortcuts="Enter"]',
    )!;
    await act(async () => {
      submitBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(mockedApi.studySubmitTutorItem).toHaveBeenCalledTimes(1);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('resource_list', expect.anything());
    expect(container!.querySelector('[data-testid="workbench-drug-chip-drug-propofol"]')).not.toBeNull();
  });
});

describe('Ôn thẻ đã có sau Thi thử (ASH-3)', () => {
  const makeSubmittedExamState = (
    id: string,
    items: [topic: string, correct: boolean | null][] = [
      ['Đường thở', true],
      ['Đường thở', false],
      ['Đường thở', null],
      ['Gây tê vùng', false],
      ['Hồi sức', true],
    ],
    overrides: Partial<StudySessionStateDto['session']> = {},
  ): StudySessionStateDto => {
    const base = makeTutorState(true);
    const totalItems = items.length;
    const correctCount = items.filter(([, correct]) => correct === true).length;
    const unansweredCount = items.filter(([, correct]) => correct === null).length;
    const navItems = items.map(([topic, correct], i) => ({
      ...base.navItems[0],
      sessionItemId: 201 + i,
      itemOrdinal: i + 1,
      questionId: 101 + i,
      externalId: `Q-ASH3-${i + 1}`,
      isSubmitted: true,
      isCorrect: correct === true,
      isUnanswered: correct === null,
      isFlagged: false,
      examTopic: {
        moduleExternalId: topic,
        moduleName: topic,
        activeFocusMs: 2000,
      },
    }));
    const session: StudySessionStateDto['session'] = {
      ...base.session,
      id,
      title: `Đề Thi thử ${id}`,
      mode: 'exam',
      status: 'submitted',
      totalItems,
      correctCount,
      unansweredCount,
      incorrectCount: totalItems - correctCount - unansweredCount,
      answeredCount: totalItems - unansweredCount,
      scorePercent: totalItems > 0 ? (100 * correctCount) / totalItems : 0,
      ...overrides,
    };
    const activeItem: StudySessionItemDetailDto = {
      ...makeTutorItem(true, 1),
      ...navItems[0],
      stem: TUTOR_STEM,
      keyLearningPoint: TUTOR_KEY_POINT,
    };
    return { session, navItems, activeItem };
  };

  const renderExam = async (state: StudySessionStateDto, key?: string) => {
    if (state.session.id.startsWith('practice:')) {
      mockedApi.practiceApply.mockResolvedValue({ kind: 'practice', state });
    } else {
      mockedApi.studyGetSessionState.mockImplementation(async (_id, ordinal) => {
        const idx = Math.max(0, (ordinal ?? 1) - 1);
        const nav = state.navItems[idx] ?? state.navItems[0];
        return {
          ...state,
          activeItem: {
            ...state.activeItem,
            ...nav,
            stem: TUTOR_STEM,
            keyLearningPoint: TUTOR_KEY_POINT,
          },
        };
      });
    }
    await act(async () => {
      root!.render(<WorkbenchView key={key} initialSessionId={state.session.id} />);
    });
  };

  const openDetails = async () => {
    const details = container!.querySelector<HTMLDetailsElement>('.exam-results details.submitted-summary-details')!;
    expect(details).not.toBeNull();
    const summary = details.querySelector<HTMLElement>('summary')!;
    await act(async () => {
      summary.click();
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    return details;
  };

  const plan3of2 = (session: string | null = null): ExamMissedCardsPlan => ({
    missedQuestionCount: 3,
    coveredQuestionCount: 2,
    plan: {
      items: [
        ['card-1', 100],
        ['card-2', 200],
        ['card-3', 300],
      ],
      added: 0,
      removed: 0,
      session,
    },
  });

  it('AC-1: hiện khối “Ôn thẻ đã có” trong <details> Tạo thẻ và ôn cấp tốc với Thi thử chính thức đã nộp và giữ nguyên các nút sau thi', async () => {
    mockedApi.studioExamMissedCardsCram.mockResolvedValue(plan3of2());
    await renderExam(makeSubmittedExamState('exam-ash3-official'));

    // Giữ nguyên các nút chính/phụ ngoài <details>
    expect(container!.textContent).toContain('Xem lại câu sai & bỏ trống');
    expect(container!.querySelector('[data-testid="summary-tutor-missed-btn"]')).not.toBeNull();
    expect(container!.textContent).toContain('Xem lại tất cả');

    const details = await openDetails();
    expect(details.querySelector('summary')?.textContent).toContain('Tạo thẻ và ôn cấp tốc');
    expect(details.querySelector('[data-testid="summary-cram-missed-btn"]')).not.toBeNull();
    expect(details.querySelectorAll('[data-testid^="missed-item-"]')).toHaveLength(3);

    const cramBlock = details.querySelector('[data-testid="exam-missed-cards-cram"]');
    expect(cramBlock).not.toBeNull();
    const triggerBtn = cramBlock!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]');
    expect(triggerBtn).not.toBeNull();
    expect(triggerBtn!.textContent).toContain('Ôn thẻ đã có');
  });

  it('AC-1: ẩn khối “Ôn thẻ đã có” và không gọi IPC ở Gia sư, Luyện nháp (practice:*), bài chưa nộp, bài 0 câu sai và khi có Thi thử nghiêm ngặt', async () => {
    // 1. Gia sư đã nộp có câu sai
    const tutorSubmitted = makeTutorState(true);
    tutorSubmitted.session.id = 'tutor-ash3-submitted';
    tutorSubmitted.navItems[0].isCorrect = false;
    tutorSubmitted.session.correctCount = 0;
    tutorSubmitted.session.incorrectCount = 1;
    mockedApi.studyGetSessionState.mockResolvedValue(tutorSubmitted);
    await act(async () => {
      root!.render(<WorkbenchView key="ash3-tutor" initialSessionId={tutorSubmitted.session.id} />);
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-cram"]')).toBeNull();
    expect(container!.textContent).not.toContain('Ôn thẻ đã có');
    expect(mockedApi.studioExamMissedCardsCram).not.toHaveBeenCalled();

    // 2. Thi thử Luyện nháp (practice:* và chữ hoa PRACTICE:*)
    for (const practiceId of ['practice:exam-ash3', 'PRACTICE:exam-ash3']) {
      mockedApi.studioExamMissedCardsCram.mockClear();
      await renderExam(makeSubmittedExamState(practiceId), `ash3-${practiceId}`);
      const details = await openDetails();
      expect(details.querySelector('[data-testid="summary-cram-missed-btn"]')).not.toBeNull();
      expect(details.querySelector('[data-testid="exam-missed-cards-cram"]')).toBeNull();
      expect(details.textContent).not.toContain('Ôn thẻ đã có');
      expect(mockedApi.studioExamMissedCardsCram).not.toHaveBeenCalled();
    }

    // 3. Thi thử chưa nộp (inProgress / Thi thử nghiêm ngặt)
    mockedApi.studioExamMissedCardsCram.mockClear();
    const strictExam = makeSubmittedExamState('exam-ash3-strict', undefined, { status: 'inProgress' });
    strictExam.activeItem.isSubmitted = false;
    mockedApi.studyGetSessionState.mockResolvedValue(strictExam);
    await act(async () => {
      root!.render(<WorkbenchView key="ash3-strict" initialSessionId={strictExam.session.id} />);
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-cram"]')).toBeNull();
    expect(container!.textContent).not.toContain('Ôn thẻ đã có');
    expect(mockedApi.studioExamMissedCardsCram).not.toHaveBeenCalled();

    // 4. Thi thử chính thức đã nộp nhưng 0 câu sai/bỏ trống
    mockedApi.studioExamMissedCardsCram.mockClear();
    await renderExam(
      makeSubmittedExamState('exam-ash3-perfect', [
        ['Đường thở', true],
        ['Hồi sức', true],
      ]),
      'ash3-perfect',
    );
    expect(container!.querySelector('details.submitted-summary-details')).toBeNull();
    expect(container!.querySelector('[data-testid="exam-missed-cards-cram"]')).toBeNull();
    expect(mockedApi.studioExamMissedCardsCram).not.toHaveBeenCalled();

    // 5. Khi backend báo đang có Thi thử nghiêm ngặt khác đang mở -> ẩn khối, không lộ số đếm
    mockedApi.studioExamMissedCardsCram.mockReset();
    mockedApi.studioExamMissedCardsCram.mockRejectedValueOnce(new Error('Hãy kết thúc bài thi trước.'));
    await renderExam(makeSubmittedExamState('exam-ash3-other-strict'), 'ash3-other-strict');
    await openDetails();
    expect(mockedApi.studioExamMissedCardsCram).toHaveBeenCalledWith('exam-ash3-other-strict', null);
    expect(container!.querySelector('[data-testid="exam-missed-cards-cram"]')).toBeNull();
    expect(container!.textContent).not.toContain('Ôn thẻ đã có');
    expect(container!.textContent).not.toContain('thẻ từ');
  });

  it('AC-2: nạp qua studio_exam_missed_cards_cram, hiện "3 thẻ từ 2/3 câu sai hoặc bỏ trống" và phân biệt đang tải vs 0 thẻ vs lỗi đọc + Thử lại', async () => {
    // 1. Đang tải vs có 3 thẻ từ 2/3 câu
    const pending = deferred<ExamMissedCardsPlan>();
    mockedApi.studioExamMissedCardsCram.mockReturnValueOnce(pending.promise);
    await renderExam(makeSubmittedExamState('exam-ash3-ac2-load'), 'ash3-ac2-load');
    const details = await openDetails();

    expect(mockedApi.studioExamMissedCardsCram).toHaveBeenCalledWith('exam-ash3-ac2-load', null);
    const block = details.querySelector('[data-testid="exam-missed-cards-cram"]')!;
    expect(block).not.toBeNull();
    expect(block.querySelector('[role="status"]')?.textContent).toMatch(/Đang/i);
    expect(block.textContent).not.toContain('0 thẻ');
    expect(block.textContent).not.toContain('Chưa có thẻ');
    expect(block.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')?.disabled).toBe(true);

    await act(async () => {
      pending.resolve(plan3of2());
    });
    expect(block.textContent).toContain('3 thẻ từ 2/3 câu sai hoặc bỏ trống');
    expect(block.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')?.disabled).toBe(false);

    // 2. 0 thẻ: báo rõ 0 thẻ nhưng vẫn xem lại và tạo Cloze được
    mockedApi.studioExamMissedCardsCram.mockResolvedValueOnce({
      missedQuestionCount: 3,
      coveredQuestionCount: 0,
      plan: { items: [], added: 0, removed: 0, session: null },
    });
    await renderExam(makeSubmittedExamState('exam-ash3-ac2-empty'), 'ash3-ac2-empty');
    const emptyDetails = await openDetails();
    const emptyBlock = emptyDetails.querySelector('[data-testid="exam-missed-cards-cram"]')!;
    expect(emptyBlock.textContent).toContain('0 thẻ từ 0/3 câu sai hoặc bỏ trống');
    expect(emptyBlock.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')?.disabled).toBe(true);
    const clozeBtn = emptyDetails.querySelector<HTMLButtonElement>('[data-testid="missed-item-2"] button[aria-label*="Tạo Cloze"]')!;
    expect(clozeBtn.disabled).toBe(false);
    const reviewMissedBtn = [...container!.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('Xem lại câu sai & bỏ trống'),
    )!;
    expect(reviewMissedBtn.disabled).toBe(false);

    // 3. Lỗi đọc: role="alert" + nút Thử lại khôi phục lại số thẻ
    mockedApi.studioExamMissedCardsCram
      .mockRejectedValueOnce(new Error('SQLITE_BUSY: database is locked'))
      .mockResolvedValueOnce(plan3of2());
    await renderExam(makeSubmittedExamState('exam-ash3-ac2-err'), 'ash3-ac2-err');
    const errDetails = await openDetails();
    const errBlock = errDetails.querySelector('[data-testid="exam-missed-cards-cram"]')!;
    const alert = errBlock.querySelector('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(alert!.textContent).not.toContain('SQLITE_BUSY');
    expect(errBlock.textContent).not.toContain('0 thẻ');
    const retryBtn = errBlock.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-retry-btn"]')!;
    expect(retryBtn).not.toBeNull();
    expect(retryBtn.textContent).toContain('Thử lại');
    expect(retryBtn.classList.contains('min-h-touch')).toBe(true);

    await act(async () => {
      retryBtn.click();
    });
    expect(errBlock.querySelector('[role="alert"]')).toBeNull();
    expect(errBlock.textContent).toContain('3 thẻ từ 2/3 câu sai hoặc bỏ trống');
  });

  it('AC-3: tối đa 3 chạm tới mặt đầu thẻ: (1) mở phần thu gọn -> (2) Ôn thẻ đã có kèm "Không cập nhật FSRS" -> (3) Bắt đầu', async () => {
    const initialPlan = plan3of2();
    const startedPlan = plan3of2('cram-session-ash3-1');
    mockedApi.studioExamMissedCardsCram
      .mockResolvedValueOnce(initialPlan)
      .mockResolvedValueOnce(startedPlan);
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === 'studio_card_action' && (args as { action?: string })?.action === 'get') {
        return {
          session: 'cram-session-ash3-1',
          total: 3,
          turn: 0,
          skipped: 0,
          id: 'card-1',
          version: 100,
          front: 'Liều nạp Dantrolene trong tăng thân nhiệt ác tính là bao nhiêu?',
          back: null,
          occlusion: false,
        };
      }
      return null;
    });

    await renderExam(makeSubmittedExamState('exam-ash3-ac3-3taps'), 'ash3-ac3-3taps');

    // Chạm 1: mở phần thu gọn
    const details = await openDetails();

    // Chạm 2: chạm “Ôn thẻ đã có” mở xem trước kèm “Không cập nhật FSRS”
    const cramBtn = details.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!;
    await act(async () => {
      cramBtn.click();
    });
    const preview = container!.querySelector('[data-testid="exam-missed-cards-preview"]')!;
    expect(preview).not.toBeNull();
    expect(preview.textContent).toContain('Không cập nhật FSRS');
    expect(preview.textContent).toContain('3 thẻ từ 2/3 câu sai hoặc bỏ trống');

    // Chạm 3: chạm “Bắt đầu” -> hiện mặt đầu thẻ
    const startBtn = preview.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!;
    expect(startBtn.textContent).toContain('Bắt đầu');
    await act(async () => {
      startBtn.click();
    });

    expect(mockedApi.studioExamMissedCardsCram).toHaveBeenNthCalledWith(
      2,
      'exam-ash3-ac3-3taps',
      initialPlan.plan,
    );
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('studio_card_action', {
      action: 'get',
      turn: 0,
    });
    const front = container!.querySelector('[data-testid="exam-missed-cards-front"]');
    expect(front).not.toBeNull();
    expect(front!.textContent).toContain('Liều nạp Dantrolene trong tăng thân nhiệt ác tính là bao nhiêu?');
    expect(container!.querySelector('[data-testid="exam-missed-cards-session"]')?.textContent).toContain(
      'Không cập nhật FSRS',
    );
  });

  it('AC-3: khi drift tự nạp lại bản xem trước kèm thông báo để xác nhận lại, và không ghi đè phiên đang mở', async () => {
    const firstPlan = plan3of2();
    const driftedPlan: ExamMissedCardsPlan = {
      missedQuestionCount: 3,
      coveredQuestionCount: 2,
      plan: {
        items: [
          ['card-1', 101],
          ['card-3', 300],
        ],
        added: 0,
        removed: 0,
        session: null,
      },
    };
    const confirmedDriftedPlan: ExamMissedCardsPlan = {
      ...driftedPlan,
      plan: { ...driftedPlan.plan, session: 'cram-session-after-drift' },
    };

    mockedApi.studioExamMissedCardsCram
      .mockResolvedValueOnce(firstPlan)
      .mockRejectedValueOnce(new Error('Danh sách thẻ đã thay đổi. Hãy xem lại.'))
      .mockResolvedValueOnce(driftedPlan)
      .mockResolvedValueOnce(confirmedDriftedPlan);
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === 'studio_card_action' && (args as { action?: string })?.action === 'get') {
        return {
          session: 'cram-session-after-drift',
          total: 2,
          turn: 0,
          skipped: 0,
          id: 'card-1',
          version: 101,
          front: 'Mặt đầu thẻ sau khi xác nhận lại drift',
          back: null,
          occlusion: false,
        };
      }
      return null;
    });

    await renderExam(makeSubmittedExamState('exam-ash3-drift'), 'ash3-drift');
    const details = await openDetails();
    await act(async () => {
      details.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
    });

    // Drift: chưa mở thẻ, tự nạp lại preview với số đếm mới và thông báo xác nhận lại
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith('studio_card_action', expect.anything());
    const preview = container!.querySelector('[data-testid="exam-missed-cards-preview"]')!;
    expect(preview).not.toBeNull();
    expect(preview.textContent).toContain('2 thẻ từ 2/3 câu sai hoặc bỏ trống');
    expect(preview.querySelector('[role="alert"]')?.textContent).toMatch(/Danh sách thẻ đã thay đổi/i);

    // Xác nhận lại với plan mới -> mở mặt đầu thẻ thành công
    await act(async () => {
      preview.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
    });
    expect(mockedApi.studioExamMissedCardsCram).toHaveBeenLastCalledWith('exam-ash3-drift', driftedPlan.plan);
    expect(container!.querySelector('[data-testid="exam-missed-cards-front"]')?.textContent).toContain(
      'Mặt đầu thẻ sau khi xác nhận lại drift',
    );

    // Phiên khác đang mở -> không ghi đè, không gọi studio_card_action
    mockedApi.studioExamMissedCardsCram.mockReset();
    mockedApi.studioExamMissedCardsCram
      .mockResolvedValueOnce(firstPlan)
      .mockRejectedValueOnce(new Error('Hãy kết thúc phiên đang mở.'));

    await renderExam(makeSubmittedExamState('exam-ash3-open-session'), 'ash3-open-session');
    vi.mocked(invoke).mockClear();
    const openDetailsEl = await openDetails();
    await act(async () => {
      openDetailsEl.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
    });
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith('studio_card_action', expect.anything());
    expect(container!.querySelector('[data-testid="exam-missed-cards-front"]')).toBeNull();
    expect(container!.querySelector('[data-testid="exam-missed-cards-preview"] [role="alert"]')?.textContent).toContain(
      'Hãy kết thúc phiên đang mở.',
    );

    // Drift về 0 thẻ -> thông báo thay đổi và khóa nút Bắt đầu
    mockedApi.studioExamMissedCardsCram.mockReset();
    mockedApi.studioExamMissedCardsCram
      .mockResolvedValueOnce(firstPlan)
      .mockRejectedValueOnce(new Error('Danh sách thẻ đã thay đổi. Hãy xem lại.'))
      .mockResolvedValueOnce({
        missedQuestionCount: 3,
        coveredQuestionCount: 0,
        plan: { items: [], added: 0, removed: 0, session: null },
      });
    await renderExam(makeSubmittedExamState('exam-ash3-drift-zero'), 'ash3-drift-zero');
    const zeroDetails = await openDetails();
    await act(async () => {
      zeroDetails.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
    });
    const zeroPreview = container!.querySelector('[data-testid="exam-missed-cards-preview"]')!;
    expect(zeroPreview.textContent).toContain('0 thẻ từ 0/3 câu sai hoặc bỏ trống');
    expect(zeroPreview.querySelector('[role="alert"]')?.textContent).toMatch(/không còn thẻ phù hợp/i);
    expect(zeroPreview.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')?.disabled).toBe(
      true,
    );
  });

  it('AC-4: nút đạt min-h-touch, useBackLayer đóng bước xem trước giữ <details> mở và tự cập nhật số thẻ sau khi lưu Cloze mới', async () => {
    const beforeCloze: ExamMissedCardsPlan = {
      missedQuestionCount: 3,
      coveredQuestionCount: 1,
      plan: { items: [['card-1', 100]], added: 0, removed: 0, session: null },
    };
    const afterCloze: ExamMissedCardsPlan = {
      missedQuestionCount: 3,
      coveredQuestionCount: 2,
      plan: {
        items: [
          ['card-1', 100],
          ['fc-created-1', 500],
        ],
        added: 0,
        removed: 0,
        session: null,
      },
    };
    mockedApi.studioExamMissedCardsCram
      .mockResolvedValueOnce(beforeCloze)
      .mockResolvedValueOnce(afterCloze);

    await renderExam(makeSubmittedExamState('exam-ash3-ac4'), 'ash3-ac4');
    const details = await openDetails();
    const block = details.querySelector('[data-testid="exam-missed-cards-cram"]')!;
    expect(block.textContent).toContain('1 thẻ từ 1/3 câu sai hoặc bỏ trống');

    // Mọi nút trong khối và bước xem trước đều đạt min-h-touch
    const cramBtn = block.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!;
    expect(cramBtn.classList.contains('min-h-touch')).toBe(true);
    await act(async () => {
      cramBtn.click();
    });
    const preview = container!.querySelector('[data-testid="exam-missed-cards-preview"]')!;
    const previewButtons = [...preview.querySelectorAll<HTMLButtonElement>('button')];
    expect(previewButtons.length).toBeGreaterThanOrEqual(2);
    for (const btn of previewButtons) {
      expect(btn.classList.contains('min-h-touch')).toBe(true);
    }

    // useBackLayer đóng bước xem trước nhưng vẫn giữ <details> mở
    await act(async () => {
      window.dispatchEvent(new Event('resource-back', { cancelable: true }));
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-preview"]')).toBeNull();
    expect(details.open).toBe(true);

    // Mở lại xem trước rồi bấm Back lần 1 đóng xem trước, lần 2 đóng <details>
    await act(async () => {
      cramBtn.click();
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-preview"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new Event('resource-back', { cancelable: true }));
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-preview"]')).toBeNull();
    expect(details.open).toBe(true);
    await act(async () => {
      window.dispatchEvent(new Event('resource-back', { cancelable: true }));
    });
    expect(details.open).toBe(false);
    await openDetails();

    // Tạo Cloze mới cho một câu sai -> tự cập nhật lại số thẻ từ 1/3 lên 2/3
    const createClozeBtn = details.querySelector<HTMLButtonElement>(
      '[data-testid="missed-item-2"] button[aria-label*="Tạo Cloze"]',
    )!;
    await act(async () => {
      createClozeBtn.click();
    });
    const drawer = container!.querySelector('.inline-cloze-drawer') as HTMLElement;
    expect(drawer).not.toBeNull();
    const tokenBtn = Array.from(
      drawer.querySelector('[data-testid="cloze-tap-tokens"]')!.querySelectorAll('button'),
    ).find((b) => b.textContent === 'Dantrolene') as HTMLButtonElement;
    await act(async () => {
      tokenBtn.click();
    });
    const saveBtn = Array.from(drawer.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu vào FSRS'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });

    expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(1);
    expect(mockedApi.studioExamMissedCardsCram).toHaveBeenCalledTimes(2);
    expect(block.textContent).toContain('2 thẻ từ 2/3 câu sai hoặc bỏ trống');
  });

  it('Refactor guard: bỏ qua phản hồi muộn khi đổi session.id và hủy xác nhận khi storeGeneration thay đổi', async () => {
    const slowExamA = deferred<ExamMissedCardsPlan>();
    const fastExamB: ExamMissedCardsPlan = {
      missedQuestionCount: 2,
      coveredQuestionCount: 1,
      plan: { items: [['card-b1', 200]], added: 0, removed: 0, session: null },
    };
    mockedApi.studioExamMissedCardsCram
      .mockReturnValueOnce(slowExamA.promise)
      .mockResolvedValueOnce(fastExamB);

    await renderExam(makeSubmittedExamState('exam-ash3-race-a'), 'ash3-race-a');
    await openDetails();

    // Chuyển sang bài thi B trước khi A trả về
    await renderExam(
      makeSubmittedExamState('exam-ash3-race-b', [
        ['Đường thở', false],
        ['Hồi sức', null],
      ]),
      'ash3-race-b',
    );
    const detailsB = await openDetails();
    expect(detailsB.textContent).toContain('1 thẻ từ 1/2 câu sai hoặc bỏ trống');

    // Phản hồi muộn của A về sau không được ghi đè số liệu của B
    await act(async () => {
      slowExamA.resolve({
        missedQuestionCount: 9,
        coveredQuestionCount: 9,
        plan: {
          items: Array.from({ length: 99 }, (_, i) => [`stale-${i}`, i + 1] as [string, number]),
          added: 0,
          removed: 0,
          session: null,
        },
      });
    });
    expect(detailsB.textContent).toContain('1 thẻ từ 1/2 câu sai hoặc bỏ trống');
    expect(detailsB.textContent).not.toContain('99 thẻ');

    // Đổi storeGeneration (khôi phục kho) trong lúc xác nhận Bắt đầu -> không gửi IPC sang kho mới
    mockedApi.studioExamMissedCardsCram.mockClear();
    await act(async () => {
      detailsB.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
    });
    const guard = await beginStoreRestore();
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
    });
    await act(async () => {
      guard.commit();
    });
    expect(mockedApi.studioExamMissedCardsCram).not.toHaveBeenCalledWith(
      'exam-ash3-race-b',
      fastExamB.plan,
    );
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith('studio_card_action', expect.anything());
    expect(container!.querySelector('[data-testid="exam-missed-cards-preview"]')).toBeNull();
  });

  describe('Hoàn nguyên phiên RAM và giữ lỗi xem trước (ASH-6)', () => {
    it('AC-1 & AC-2: khi studio_card_action("get") trả null thì giữ xem trước mở, hiện confirmError, giữ nút min-h-touch và đóng phiên RAM', async () => {
      mockedApi.studioExamMissedCardsCram
        .mockResolvedValueOnce(plan3of2(null))
        .mockResolvedValueOnce(plan3of2('cram-ash6-null-1'));
      vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'studio_card_action') {
          const action = (args as { action?: string })?.action;
          if (action === 'get' || action === 'close') return null;
        }
        return null;
      });

      await renderExam(makeSubmittedExamState('exam-ash6-null-card'), 'ash6-null-card');
      const details = await openDetails();
      await act(async () => {
        details.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
      });

      expect(vi.mocked(invoke)).toHaveBeenCalledWith('studio_card_action', {
        action: 'get',
        turn: 0,
      });
      expect(vi.mocked(invoke)).toHaveBeenCalledWith('studio_card_action', {
        action: 'close',
        session: 'cram-ash6-null-1',
        turn: 0,
      });

      const preview = container!.querySelector('[data-testid="exam-missed-cards-preview"]');
      expect(preview).not.toBeNull();
      expect(container!.querySelector('[data-testid="exam-missed-cards-session"]')).toBeNull();
      expect(preview!.querySelector('[role="alert"]')?.textContent).toContain(
        'Hiện không còn thẻ phù hợp để ôn.',
      );
      const previewButtons = [...preview!.querySelectorAll<HTMLButtonElement>('button')];
      expect(previewButtons.length).toBeGreaterThanOrEqual(2);
      for (const btn of previewButtons) {
        expect(btn.classList.contains('min-h-touch')).toBe(true);
      }

      // Ca âm: backend không trả plan.session (null / chuỗi rỗng) -> giữ xem trước, không gọi close hay get
      for (const emptySession of [null, '', '   '] as const) {
        vi.mocked(invoke).mockClear();
        mockedApi.studioExamMissedCardsCram.mockReset();
        mockedApi.studioExamMissedCardsCram
          .mockResolvedValueOnce(plan3of2(null))
          .mockResolvedValueOnce(plan3of2(emptySession));

        const sid = `exam-ash6-no-session-${emptySession === null ? 'null' : emptySession.length}`;
        await renderExam(makeSubmittedExamState(sid), sid);
        const noSessDetails = await openDetails();
        await act(async () => {
          noSessDetails.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
        });
        await act(async () => {
          container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
        });
        expect(vi.mocked(invoke)).not.toHaveBeenCalledWith('studio_card_action', expect.anything());
        const noSessPreview = container!.querySelector('[data-testid="exam-missed-cards-preview"]');
        expect(noSessPreview).not.toBeNull();
        expect(noSessPreview!.querySelector('[role="alert"]')?.textContent).toContain(
          'Chưa mở được phiên ôn thẻ. Hãy thử lại.',
        );
      }
    });

    it('AC-2 & AC-3: khi studio_card_action("get") ném lỗi (gồm cả close lỗi phụ) thì giữ xem trước, hiện lỗi gốc tiếng Việt, đóng phiên RAM và bấm Bắt đầu lại thành công', async () => {
      let openRamSession: string | null = null;
      let confirmAttempt = 0;

      mockedApi.studioExamMissedCardsCram.mockImplementation(async (_sessionId, expected) => {
        if (!expected) {
          return plan3of2(null);
        }
        if (openRamSession !== null) {
          throw new Error('Hãy kết thúc phiên đang mở.');
        }
        expect(expected.session).toBeNull();
        confirmAttempt += 1;
        openRamSession = `cram-ash6-retry-${confirmAttempt}`;
        return plan3of2(openRamSession);
      });

      vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd !== 'studio_card_action') return null;
        const { action, session, turn } = args as {
          action?: string;
          session?: string;
          turn?: number;
        };
        if (action === 'get') {
          if (confirmAttempt <= 2) {
            throw new Error('SQLITE_BUSY: database is locked');
          }
          return {
            session: openRamSession!,
            total: 3,
            turn: 0,
            skipped: 0,
            id: 'card-1',
            version: 100,
            front: 'Mặt đầu thẻ sau khi thử lại thành công',
            back: null,
            occlusion: false,
          };
        }
        if (action === 'close') {
          if (session === openRamSession && turn === 0) {
            openRamSession = null;
          }
          if (confirmAttempt === 2) {
            throw new Error('close secondary error should be ignored');
          }
          return null;
        }
        return null;
      });

      await renderExam(makeSubmittedExamState('exam-ash6-get-err'), 'ash6-get-err');
      const details = await openDetails();
      await act(async () => {
        details.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
      });

      // Lần 1: get ném SQLITE_BUSY, close thành công -> giữ preview, hiện lỗi tiếng Việt gốc, dọn phiên RAM
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
      });
      expect(vi.mocked(invoke)).toHaveBeenCalledWith('studio_card_action', {
        action: 'close',
        session: 'cram-ash6-retry-1',
        turn: 0,
      });
      let preview = container!.querySelector('[data-testid="exam-missed-cards-preview"]');
      expect(preview).not.toBeNull();
      expect(container!.querySelector('[data-testid="exam-missed-cards-session"]')).toBeNull();
      expect(preview!.querySelector('[role="alert"]')?.textContent).toBe(
        'Kho dữ liệu đang bận. Hãy thử lại sau giây lát.',
      );
      expect(preview!.textContent).not.toContain('SQLITE_BUSY');

      // Lần 2: get ném SQLITE_BUSY và close cũng ném lỗi phụ -> vẫn giữ preview và giữ nguyên lỗi gốc tiếng Việt
      await act(async () => {
        preview!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
      });
      expect(vi.mocked(invoke)).toHaveBeenCalledWith('studio_card_action', {
        action: 'close',
        session: 'cram-ash6-retry-2',
        turn: 0,
      });
      preview = container!.querySelector('[data-testid="exam-missed-cards-preview"]');
      expect(preview).not.toBeNull();
      expect(preview!.querySelector('[role="alert"]')?.textContent).toBe(
        'Kho dữ liệu đang bận. Hãy thử lại sau giây lát.',
      );
      expect(preview!.textContent).not.toContain('Hãy kết thúc phiên đang mở.');
      expect(preview!.textContent).not.toContain('close secondary error');

      // Lần 3: bấm Bắt đầu lại -> không dính "Hãy kết thúc phiên đang mở." và mở mặt đầu thẻ thành công
      await act(async () => {
        preview!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
      });
      expect(container!.querySelector('[data-testid="exam-missed-cards-preview"]')).toBeNull();
      expect(container!.querySelector('[data-testid="exam-missed-cards-front"]')?.textContent).toContain(
        'Mặt đầu thẻ sau khi thử lại thành công',
      );
    });

    it('AC-2: khi đổi session.id trong lúc studio_card_action("get") đang chạy thì đóng phiên RAM nếu storeGeneration còn khớp, và không đóng nếu storeGeneration đã đổi', async () => {
      const stateA = makeSubmittedExamState('exam-ash6-switch-a');
      const stateB = makeSubmittedExamState('exam-ash6-switch-b', [
        ['Đường thở', false],
        ['Hồi sức', null],
      ]);
      const statesById = new Map<string, StudySessionStateDto>([
        [stateA.session.id, stateA],
        [stateB.session.id, stateB],
      ]);
      mockedApi.studyGetSessionState.mockImplementation(async (id, ordinal) => {
        const st = statesById.get(id)!;
        const idx = Math.max(0, (ordinal ?? 1) - 1);
        const nav = st.navItems[idx] ?? st.navItems[0];
        return {
          ...st,
          activeItem: {
            ...st.activeItem,
            ...nav,
            stem: TUTOR_STEM,
            keyLearningPoint: TUTOR_KEY_POINT,
          },
        };
      });

      const pendingGetA = deferred<ExamMissedCardView | null>();
      mockedApi.studioExamMissedCardsCram.mockImplementation(async (sessionId, expected) => {
        if (!expected) return plan3of2(null);
        return plan3of2(`cram-${sessionId}`);
      });
      vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'studio_card_action') {
          const action = (args as { action?: string })?.action;
          if (action === 'get') return pendingGetA.promise;
          if (action === 'close') return null;
        }
        return null;
      });

      // Mở exam A và bấm Bắt đầu (treo ở studio_card_action('get'))
      await act(async () => {
        root!.render(<WorkbenchView key="ash6-switch-same-tree" initialSessionId={stateA.session.id} />);
      });
      const detailsA = await openDetails();
      await act(async () => {
        detailsA.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(vi.mocked(invoke)).toHaveBeenCalledWith('studio_card_action', {
        action: 'get',
        turn: 0,
      });
      expect(vi.mocked(invoke)).not.toHaveBeenCalledWith(
        'studio_card_action',
        expect.objectContaining({ action: 'close' }),
      );

      // Đổi session.id sang exam B trong khi get của A đang chạy (storeGeneration vẫn khớp)
      await act(async () => {
        root!.render(<WorkbenchView key="ash6-switch-same-tree" initialSessionId={stateB.session.id} />);
      });

      // Phản hồi muộn của get trả về -> phải đóng best-effort phiên RAM của A và không hiển thị thẻ cũ của A
      await act(async () => {
        pendingGetA.resolve({
          session: 'cram-exam-ash6-switch-a',
          total: 3,
          turn: 0,
          skipped: 0,
          id: 'card-a',
          version: 100,
          front: 'Thẻ cũ của phiên A',
          back: null,
          occlusion: false,
        });
      });
      expect(vi.mocked(invoke)).toHaveBeenCalledWith('studio_card_action', {
        action: 'close',
        session: 'cram-exam-ash6-switch-a',
        turn: 0,
      });
      expect(container!.querySelector('[data-testid="exam-missed-cards-session"]')).toBeNull();
      expect(container!.textContent).not.toContain('Thẻ cũ của phiên A');

      // Ca âm: nếu storeGeneration đã đổi (khôi phục kho) khi get đang chạy -> không gửi close sang kho mới
      vi.mocked(invoke).mockClear();
      const pendingGetGen = deferred<ExamMissedCardView | null>();
      vi.mocked(invoke).mockImplementation(async (cmd, args) => {
        if (cmd === 'studio_card_action') {
          const action = (args as { action?: string })?.action;
          if (action === 'get') return pendingGetGen.promise;
          if (action === 'close') return null;
        }
        return null;
      });
      const detailsB = await openDetails();
      await act(async () => {
        detailsB.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
        await Promise.resolve();
        await Promise.resolve();
      });
      const guard = await beginStoreRestore();
      await act(async () => {
        guard.commit();
      });
      await act(async () => {
        pendingGetGen.resolve({
          session: 'cram-exam-ash6-switch-b',
          total: 3,
          turn: 0,
          skipped: 0,
          id: 'card-b',
          version: 100,
          front: 'Thẻ cũ từ thế hệ kho trước',
          back: null,
          occlusion: false,
        });
      });
      expect(vi.mocked(invoke)).not.toHaveBeenCalledWith(
        'studio_card_action',
        expect.objectContaining({ action: 'close', session: 'cram-exam-ash6-switch-b' }),
      );
      expect(container!.querySelector('[data-testid="exam-missed-cards-session"]')).toBeNull();
    });
  });
});

describe('ASH-4 · Trình lật thẻ ôn cấp tốc từ Kết quả Thi thử', () => {
  interface MockCramCard {
    id: string;
    version: number;
    front: string;
    back: string;
    retried?: boolean;
  }

  const setTabletViewport = (width: number, height: number) => {
    setViewportWidth(width);
    Object.defineProperty(window, 'innerHeight', {
      writable: true,
      configurable: true,
      value: height,
    });
  };

  const makeExamState = (
    id: string,
    items: [topic: string, correct: boolean | null, flagged?: boolean][] = [
      ['Đường thở', true, true],
      ['Đường thở', false, false],
      ['Đường thở', null, true],
      ['Gây tê vùng', false, false],
      ['Hồi sức', true, false],
    ],
  ): StudySessionStateDto => {
    const base = makeTutorState(true);
    const totalItems = items.length;
    const correctCount = items.filter(([, correct]) => correct === true).length;
    const unansweredCount = items.filter(([, correct]) => correct === null).length;
    const navItems = items.map(([topic, correct, flagged = false], i) => ({
      ...base.navItems[0],
      sessionItemId: 301 + i,
      itemOrdinal: i + 1,
      questionId: 201 + i,
      externalId: `Q-ASH4-${i + 1}`,
      isSubmitted: true,
      isCorrect: correct === true,
      isUnanswered: correct === null,
      isFlagged: flagged,
      examTopic: {
        moduleExternalId: topic,
        moduleName: topic,
        activeFocusMs: 2500,
      },
    }));
    const session: StudySessionStateDto['session'] = {
      ...base.session,
      id,
      title: `Đề Thi thử ${id}`,
      mode: 'exam',
      status: 'submitted',
      totalItems,
      correctCount,
      unansweredCount,
      incorrectCount: totalItems - correctCount - unansweredCount,
      answeredCount: totalItems - unansweredCount,
      scorePercent: totalItems > 0 ? (100 * correctCount) / totalItems : 0,
    };
    const activeItem: StudySessionItemDetailDto = {
      ...makeTutorItem(true, 1),
      ...navItems[0],
      stem: TUTOR_STEM,
      keyLearningPoint: TUTOR_KEY_POINT,
    };
    return { session, navItems, activeItem };
  };

  const renderExam = async (state: StudySessionStateDto, key?: string) => {
    mockedApi.studyGetSessionState.mockImplementation(async (_id, ordinal) => {
      const idx = Math.max(0, (ordinal ?? 1) - 1);
      const nav = state.navItems[idx] ?? state.navItems[0];
      return {
        ...state,
        activeItem: {
          ...state.activeItem,
          ...nav,
          stem: `Nội dung câu ${nav.itemOrdinal}`,
          keyLearningPoint: TUTOR_KEY_POINT,
        },
      };
    });
    await act(async () => {
      root!.render(<WorkbenchView key={key} initialSessionId={state.session.id} />);
    });
  };

  const openDetails = async () => {
    const details = container!.querySelector<HTMLDetailsElement>('.exam-results details.submitted-summary-details')!;
    expect(details).not.toBeNull();
    const summary = details.querySelector<HTMLElement>('summary')!;
    await act(async () => {
      summary.click();
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    return details;
  };

  const createRamCramHarness = (sessionId: string, initialCards: MockCramCard[]) => {
    let open = false;
    let queue: MockCramCard[] = [];
    let total = initialCards.length;
    let turn = 0;
    let skipped = 0;
    let revealed = false;

    const makePlan = (session: string | null): ExamMissedCardsPlan => ({
      missedQuestionCount: 3,
      coveredQuestionCount: Math.min(3, initialCards.length),
      plan: {
        items: initialCards.map((c) => [c.id, c.version] as [string, number]),
        added: 0,
        removed: 0,
        session,
      },
    });

    const currentView = () => {
      if (!open) return null;
      const head = queue[0];
      if (!head) {
        return {
          session: sessionId,
          total,
          turn,
          skipped,
          id: null,
          version: 0,
          front: '',
          back: null,
          occlusion: false,
        };
      }
      return {
        session: sessionId,
        total,
        turn,
        skipped,
        id: head.id,
        version: head.version,
        front: head.front,
        back: revealed ? head.back : null,
        occlusion: false,
      };
    };

    mockedApi.studioExamMissedCardsCram.mockImplementation(async (_examId, expected) => {
      if (!expected) return makePlan(null);
      if (open) throw new Error('Hãy kết thúc phiên đang mở.');
      open = true;
      queue = initialCards.map((c) => ({ ...c, retried: false }));
      total = initialCards.length;
      turn = 0;
      skipped = 0;
      revealed = false;
      return makePlan(sessionId);
    });

    vi.mocked(invoke).mockImplementation(async (cmd, rawArgs) => {
      if (cmd !== 'studio_card_action') return null;
      const args = rawArgs as { action: string; session?: string; turn: number };
      if (!open) return null;
      if (args.action !== 'get' && (args.session !== sessionId || args.turn !== turn + skipped)) {
        throw new Error('Lượt ôn đã thay đổi.');
      }
      if (args.action === 'close') {
        open = false;
        queue = [];
        return null;
      }
      if (args.action === 'get') return currentView();
      if (args.action === 'reveal') {
        revealed = true;
        return currentView();
      }
      if (args.action === 'skip') {
        queue.shift();
        skipped += 1;
        revealed = false;
        return currentView();
      }
      if (args.action === 'again' || args.action === 'known') {
        if (!revealed) throw new Error('Hãy lật thẻ trước.');
        const head = queue.shift();
        turn += 1;
        revealed = false;
        if (args.action === 'again' && head && !head.retried) {
          queue.push({ ...head, retried: true });
        }
        return currentView();
      }
      return null;
    });

    return {
      isOpen: () => open,
      makePlan,
    };
  };

  const startCramFromDetails = async () => {
    const details = container!.querySelector<HTMLDetailsElement>('.exam-results details.submitted-summary-details')!;
    if (!details.open) await openDetails();
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
    });
  };

  it('AC-1: tái sử dụng studio_card_action (get/reveal/again/known/skip/close) cho thẻ Basic & Cloze đã giải mã, hiện tiến độ lượt ôn/bỏ qua, màn hoàn tất và luôn hiện “Không cập nhật FSRS” không ghi FSRS', async () => {
    const harness = createRamCramHarness('cram-ash4-ac1', [
      {
        id: 'basic-1',
        version: 100,
        front: 'Dấu hiệu sớm nhất của tăng thân nhiệt ác tính?',
        back: 'Tăng EtCO2 không giải thích được',
      },
      {
        id: 'cloze-2',
        version: 200,
        front: 'MAC của sevoflurane ở người trưởng thành là [...].',
        back: 'MAC của sevoflurane ở người trưởng thành là 2,0%.',
      },
      {
        id: 'basic-3',
        version: 300,
        front: 'Thuốc đối kháng giãn cơ nhóm aminosteroid?',
        back: 'Sugammadex',
      },
    ]);

    await renderExam(makeExamState('exam-ash4-ac1'), 'exam-ash4-ac1');
    await startCramFromDetails();

    const sessionEl = () => container!.querySelector('[data-testid="exam-missed-cards-session"]')!;
    const progressEl = () => container!.querySelector('[data-testid="exam-missed-cards-progress"]')!;
    const frontEl = () => container!.querySelector('[data-testid="exam-missed-cards-front"]')!;
    const backEl = () => container!.querySelector('[data-testid="exam-missed-cards-back"]');

    // Thẻ 1 (Basic) trước khi lật
    expect(sessionEl().textContent).toContain('Không cập nhật FSRS');
    expect(progressEl().textContent).toContain('3 thẻ');
    expect(progressEl().textContent).toContain('0 lượt đã ôn');
    expect(progressEl().textContent).toContain('0 bỏ qua');
    expect(frontEl().textContent).toContain('Dấu hiệu sớm nhất của tăng thân nhiệt ác tính?');
    expect(backEl()).toBeNull();
    expect(container!.querySelector('[data-testid="exam-missed-cards-again-btn"]')).toBeNull();
    expect(container!.querySelector('[data-testid="exam-missed-cards-known-btn"]')).toBeNull();

    // Lật đáp án thẻ Basic
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'reveal',
      session: 'cram-ash4-ac1',
      turn: 0,
    });
    expect(sessionEl().textContent).toContain('Không cập nhật FSRS');
    expect(backEl()?.textContent).toContain('Tăng EtCO2 không giải thích được');
    expect(container!.querySelector('[data-testid="exam-missed-cards-reveal-btn"]')).toBeNull();

    // Chọn Ôn lại -> đưa thẻ 1 về cuối hàng đợi, sang thẻ 2 (Cloze)
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-again-btn"]')!.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'again',
      session: 'cram-ash4-ac1',
      turn: 0,
    });
    expect(progressEl().textContent).toContain('1 lượt đã ôn');
    expect(frontEl().textContent).toContain('MAC của sevoflurane ở người trưởng thành là [...].');
    expect(backEl()).toBeNull();

    // Lật đáp án thẻ Cloze đã giải mã
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'reveal',
      session: 'cram-ash4-ac1',
      turn: 1,
    });
    expect(sessionEl().textContent).toContain('Không cập nhật FSRS');
    expect(backEl()?.textContent).toContain('MAC của sevoflurane ở người trưởng thành là 2,0%.');

    // Chọn Đã nhớ -> sang thẻ 3
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-known-btn"]')!.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'known',
      session: 'cram-ash4-ac1',
      turn: 1,
    });
    expect(progressEl().textContent).toContain('2 lượt đã ôn');
    expect(frontEl().textContent).toContain('Thuốc đối kháng giãn cơ nhóm aminosteroid?');

    // Bỏ qua thẻ 3 -> tăng skipped lên 1, quay lại thẻ 1 ôn lại
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-skip-btn"]')!.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'skip',
      session: 'cram-ash4-ac1',
      turn: 2,
    });
    expect(progressEl().textContent).toContain('2 lượt đã ôn');
    expect(progressEl().textContent).toContain('1 bỏ qua');
    expect(frontEl().textContent).toContain('Dấu hiệu sớm nhất của tăng thân nhiệt ác tính?');

    // Lật và chọn Đã nhớ thẻ 1 (turn + skipped = 3) -> màn hoàn tất
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'reveal',
      session: 'cram-ash4-ac1',
      turn: 3,
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-known-btn"]')!.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'known',
      session: 'cram-ash4-ac1',
      turn: 3,
    });

    // Màn hoàn tất vẫn hiện “Không cập nhật FSRS”, tiến độ và nút Đóng kết quả
    const completeEl = container!.querySelector('[data-testid="exam-missed-cards-complete"]')!;
    expect(completeEl).not.toBeNull();
    expect(sessionEl().textContent).toContain('Không cập nhật FSRS');
    expect(completeEl.textContent).toContain('Đã hoàn tất phiên ôn thẻ');
    expect(progressEl().textContent).toContain('3 lượt đã ôn');
    expect(progressEl().textContent).toContain('1 bỏ qua');
    expect(container!.querySelector('[data-testid="exam-missed-cards-reveal-btn"]')).toBeNull();
    expect(container!.querySelector('[data-testid="exam-missed-cards-skip-btn"]')).toBeNull();

    const closeBtn = container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-close-btn"]')!;
    expect(closeBtn.textContent).toContain('Đóng kết quả');
    await act(async () => {
      closeBtn.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'close',
      session: 'cram-ash4-ac1',
      turn: 4,
    });
    expect(harness.isOpen()).toBe(false);
    expect(container!.querySelector('[data-testid="exam-missed-cards-session"]')).toBeNull();

    // Không ghi FSRS hay tạo thẻ mới suốt phiên
    expect(mockedApi.srsOverrideReview).not.toHaveBeenCalled();
    expect(mockedApi.flashcardCreateCard).not.toHaveBeenCalled();
    expect(mockedApi.studySubmitTutorItem).not.toHaveBeenCalled();
  });

  it('AC-1: xử lý đáp án rỗng vẫn tính là đã lật, thẻ bị bỏ qua tự động giữa phiên, lỗi hành động giữ nguyên thẻ và chặn khi có Thi thử nghiêm ngặt', async () => {
    const plan: ExamMissedCardsPlan = {
      missedQuestionCount: 2,
      coveredQuestionCount: 2,
      plan: {
        items: [
          ['card-empty-back', 100],
          ['card-after-autoskip', 200],
        ],
        added: 0,
        removed: 0,
        session: null,
      },
    };
    mockedApi.studioExamMissedCardsCram
      .mockResolvedValueOnce(plan)
      .mockResolvedValueOnce({ ...plan, plan: { ...plan.plan, session: 'cram-ash4-edge' } });

    let step = 0;
    vi.mocked(invoke).mockImplementation(async (cmd, rawArgs) => {
      if (cmd !== 'studio_card_action') return null;
      const args = rawArgs as { action: string; session?: string; turn: number };
      if (args.action === 'get') {
        return {
          session: 'cram-ash4-edge',
          total: 2,
          turn: 0,
          skipped: 0,
          id: 'card-empty-back',
          version: 100,
          front: 'Thẻ có mặt sau rỗng',
          back: null,
          occlusion: false,
        };
      }
      if (args.action === 'reveal' && step === 0) {
        step = 1;
        throw new Error('Lượt ôn đã thay đổi.');
      }
      if (args.action === 'reveal' && step === 1) {
        step = 2;
        return {
          session: 'cram-ash4-edge',
          total: 2,
          turn: 0,
          skipped: 0,
          id: 'card-empty-back',
          version: 100,
          front: 'Thẻ có mặt sau rỗng',
          back: '',
          occlusion: false,
        };
      }
      if (args.action === 'known') {
        // Thẻ kế tiếp bị xóa/tạm ẩn giữa phiên -> backend tự bỏ qua (skipped nhảy lên 2)
        return {
          session: 'cram-ash4-edge',
          total: 2,
          turn: 1,
          skipped: 2,
          id: 'card-after-autoskip',
          version: 200,
          front: 'Thẻ còn lại sau tự bỏ qua',
          back: null,
          occlusion: false,
        };
      }
      if (args.action === 'reveal' && step === 2) {
        throw new Error('Hãy kết thúc bài thi trước.');
      }
      return null;
    });

    await renderExam(makeExamState('exam-ash4-edge'), 'exam-ash4-edge');
    await startCramFromDetails();

    // Lỗi IPC giữ nguyên thẻ để người dùng thử lại
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-session"] [role="alert"]')?.textContent).toContain(
      'Lượt ôn đã thay đổi.',
    );
    expect(container!.querySelector('[data-testid="exam-missed-cards-front"]')?.textContent).toContain(
      'Thẻ có mặt sau rỗng',
    );

    // Thử lật lại -> back = '' vẫn tính là đã lật (hiện nút Ôn lại / Đã nhớ)
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-session"] [role="alert"]')).toBeNull();
    expect(container!.querySelector('[data-testid="exam-missed-cards-back"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="exam-missed-cards-known-btn"]')).not.toBeNull();

    // Đánh dấu Đã nhớ -> backend tự bỏ qua 2 thẻ, lượt kế tiếp phải gửi turn = 1 + 2 = 3
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-known-btn"]')!.click();
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-progress"]')?.textContent).toContain('2 bỏ qua');
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'reveal',
      session: 'cram-ash4-edge',
      turn: 3,
    });
    // Lỗi Thi thử nghiêm ngặt ẩn toàn bộ khối ôn thẻ
    expect(container!.querySelector('[data-testid="exam-missed-cards-cram"]')).toBeNull();
  });

  it('AC-2: thoát sớm (Bỏ phiên / useBackLayer) và hoàn tất (Đóng kết quả) đóng phiên RAM, quay về đúng bài Thi thử và giữ ReviewFilter theo session.id', async () => {
    const harness = createRamCramHarness('cram-ash4-ac2', [
      { id: 'c1', version: 100, front: 'Mặt trước 1', back: 'Mặt sau 1' },
    ]);
    await renderExam(makeExamState('exam-ash4-ac2-a'), 'exam-ash4-ac2-a');

    const pickFilter = async (label: string) => {
      const btn = [...container!.querySelectorAll<HTMLButtonElement>('[aria-label="Lọc câu xem lại"] button')].find(
        (b) => b.textContent?.trim() === label,
      )!;
      expect(btn).toBeTruthy();
      await act(async () => {
        btn.click();
      });
    };
    const checkedFilterText = () =>
      container!.querySelector('[aria-label="Lọc câu xem lại"] [aria-checked="true"]')?.textContent?.trim();

    // Chọn bộ lọc "Sai 2" trước khi mở ôn thẻ
    await pickFilter('Sai 2');
    expect(checkedFilterText()).toBe('Sai 2');
    expect(container!.querySelectorAll('.exam-results .q-nav-item')).toHaveLength(2);

    // 1. Thoát sớm bằng nút “Bỏ phiên”
    await startCramFromDetails();
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-close-btn"]')!.click();
    });
    expect(harness.isOpen()).toBe(false);
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'close',
      session: 'cram-ash4-ac2',
      turn: 0,
    });
    expect(container!.querySelector('.exam-results header span')?.textContent).toContain('exam-ash4-ac2-a');
    expect(checkedFilterText()).toBe('Sai 2');
    expect(container!.querySelectorAll('.exam-results .q-nav-item')).toHaveLength(2);

    // 2. Đổi sang bộ lọc "Cờ 2", mở ôn thẻ, thoát sớm qua useBackLayer (resource-back)
    await pickFilter('Cờ 2');
    expect(checkedFilterText()).toBe('Cờ 2');
    await startCramFromDetails();
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    await act(async () => {
      window.dispatchEvent(new Event('resource-back', { cancelable: true }));
    });
    expect(harness.isOpen()).toBe(false);
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'close',
      session: 'cram-ash4-ac2',
      turn: 0,
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-session"]')).toBeNull();
    expect(checkedFilterText()).toBe('Cờ 2');
    expect(container!.querySelectorAll('.exam-results .q-nav-item')).toHaveLength(2);

    // 3. Hoàn tất phiên và nhấn “Đóng kết quả” -> giữ nguyên bộ lọc "Cờ 2"
    await startCramFromDetails();
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-known-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-close-btn"]')!.click();
    });
    expect(harness.isOpen()).toBe(false);
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'close',
      session: 'cram-ash4-ac2',
      turn: 1,
    });
    expect(checkedFilterText()).toBe('Cờ 2');

    // 4. Vào Xem lại một câu rồi quay về “Kết quả” (remount ExamResults) -> filter vẫn giữ theo session.id
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.exam-results .q-nav-item')!.click();
    });
    const backResultsBtn = [...container!.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === 'Kết quả',
    )!;
    await act(async () => {
      backResultsBtn.click();
    });
    expect(container!.querySelector('.exam-results')).not.toBeNull();
    expect(checkedFilterText()).toBe('Cờ 2');

    // 5. Mở bài Thi thử khác (session.id khác) -> bộ lọc đặt lại về "Tất cả" không bị rò từ bài cũ
    await renderExam(makeExamState('exam-ash4-ac2-b'), 'exam-ash4-ac2-b');
    expect(checkedFilterText()).toBe('Tất cả 5');
  });

  it('AC-3: xoay tablet 752×1200 ↔ 1200×752 không remount làm mất thẻ, trạng thái lật hay tiến độ và mọi nút đạt min-h-touch (>= 48 dp)', async () => {
    setTabletViewport(752, 1200);
    createRamCramHarness('cram-ash4-ac3', [
      { id: 'rot-1', version: 100, front: 'Thẻ xoay 1', back: 'Đáp án xoay 1' },
      { id: 'rot-2', version: 200, front: 'Thẻ xoay 2 (Cloze [...])', back: 'Thẻ xoay 2 (Cloze Propofol)' },
    ]);

    await renderExam(makeExamState('exam-ash4-ac3'), 'exam-ash4-ac3');
    // Chọn bộ lọc Bỏ trống 1 trước khi mở
    const blankFilter = [...container!.querySelectorAll<HTMLButtonElement>('[aria-label="Lọc câu xem lại"] button')].find(
      (b) => b.textContent?.trim() === 'Bỏ trống 1',
    )!;
    await act(async () => {
      blankFilter.click();
    });

    await startCramFromDetails();
    // Kiểm tra mọi nút trước khi lật đều đạt min-h-touch
    const assertAllSessionButtonsTouch = () => {
      const buttons = [...container!.querySelectorAll<HTMLButtonElement>('[data-testid="exam-missed-cards-session"] button')];
      expect(buttons.length).toBeGreaterThanOrEqual(1);
      for (const btn of buttons) {
        expect(btn.classList.contains('min-h-touch'), btn.textContent ?? '').toBe(true);
      }
    };
    assertAllSessionButtonsTouch();

    // Lật thẻ 1 -> Ôn lại -> sang thẻ 2 (turn = 1) -> lật đáp án thẻ 2
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    assertAllSessionButtonsTouch();
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-again-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    assertAllSessionButtonsTouch();

    const sessionNodeBefore = container!.querySelector('[data-testid="exam-missed-cards-session"]')!;
    const invokeCallsBefore = vi.mocked(invoke).mock.calls.length;
    const planCallsBefore = mockedApi.studioExamMissedCardsCram.mock.calls.length;

    // Xoay dọc ↔ ngang tablet (752×1200 ↔ 1200×752) và qua điện thoại hẹp 390×844
    for (const [w, h] of [
      [1200, 752],
      [752, 1200],
      [390, 844],
      [1200, 752],
    ] as const) {
      setTabletViewport(w, h);
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(container!.querySelector('[data-testid="exam-missed-cards-session"]')).toBe(sessionNodeBefore);
      expect(container!.querySelector('[data-testid="exam-missed-cards-front"]')?.textContent).toContain('Thẻ xoay 2');
      expect(container!.querySelector('[data-testid="exam-missed-cards-back"]')?.textContent).toContain(
        'Thẻ xoay 2 (Cloze Propofol)',
      );
      expect(container!.querySelector('[data-testid="exam-missed-cards-progress"]')?.textContent).toContain(
        '1 lượt đã ôn',
      );
      expect(sessionNodeBefore.textContent).toContain('Không cập nhật FSRS');
      expect(
        container!.querySelector('[aria-label="Lọc câu xem lại"] [aria-checked="true"]')?.textContent?.trim(),
      ).toBe('Bỏ trống 1');
    }

    // Không phát sinh thêm IPC nào khi xoay
    expect(vi.mocked(invoke).mock.calls.length).toBe(invokeCallsBefore);
    expect(mockedApi.studioExamMissedCardsCram.mock.calls.length).toBe(planCallsBefore);

    // Sau khi xoay vẫn bấm Đã nhớ mượt với đúng turn = 1
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-known-btn"]')!.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'known',
      session: 'cram-ash4-ac3',
      turn: 1,
    });
  });

  it('AC-4: phím tắt lật/đánh giá/đóng bỏ qua khi isComposing, keyCode=229, compositionstart hoặc focus ô nhập (Telex/VNI an toàn) và không chứa CDN ngoài', async () => {
    setTabletViewport(1200, 752);
    const harness = createRamCramHarness('cram-ash4-ac4', [
      { id: 'ime-1', version: 100, front: 'Thẻ IME 1', back: 'Đáp án IME 1' },
      { id: 'ime-2', version: 200, front: 'Thẻ IME 2', back: 'Đáp án IME 2' },
    ]);

    await renderExam(makeExamState('exam-ash4-ac4'), 'exam-ash4-ac4');
    await startCramFromDetails();
    // Chuyển focus khỏi nút để kiểm tra phím tắt bàn phím toàn cục
    (document.activeElement as HTMLElement | null)?.blur?.();

    const cardActionCalls = () =>
      vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'studio_card_action');
    const initialActionCount = cardActionCalls().length;

    // 1. Chặn isComposing và keyCode === 229 cho Space và Escape
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', keyCode: 32, isComposing: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', keyCode: 229, isComposing: false, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, isComposing: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, isComposing: false, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', keyCode: 32, ctrlKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', keyCode: 32, repeat: true, bubbles: true }));
    });
    expect(cardActionCalls().length).toBe(initialActionCount);
    expect(container!.querySelector('[data-testid="exam-missed-cards-back"]')).toBeNull();

    // 2. Chặn giữa compositionstart .. compositionend
    await act(async () => {
      window.dispatchEvent(new Event('compositionstart', { bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', keyCode: 32, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
      window.dispatchEvent(new Event('compositionend', { bubbles: true }));
    });
    expect(cardActionCalls().length).toBe(initialActionCount);

    // 3. Chặn khi focus nằm trong <input>, <textarea>, hoặc contenteditable
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    editable.tabIndex = 0;
    container!.append(input, textarea, editable);
    try {
      for (const el of [input, textarea, editable]) {
        el.focus();
        await act(async () => {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', keyCode: 32, bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keydown', { key: '1', keyCode: 49, bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keydown', { key: '2', keyCode: 50, bubbles: true }));
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
        });
      }
    } finally {
      input.remove();
      textarea.remove();
      editable.remove();
    }
    expect(cardActionCalls().length).toBe(initialActionCount);
    expect(harness.isOpen()).toBe(true);

    // 4. Phím Space bình thường lật đáp án
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', keyCode: 32, bubbles: true }));
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'reveal',
      session: 'cram-ash4-ac4',
      turn: 0,
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-back"]')?.textContent).toContain('Đáp án IME 1');

    // 5. Khi đã lật: chặn 1/2 với isComposing/keyCode=229/Alt, cho phép 1 (again) và 2 (known) hợp lệ
    const afterRevealCount = cardActionCalls().length;
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', keyCode: 49, isComposing: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', keyCode: 229, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', keyCode: 229, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', keyCode: 50, altKey: true, bubbles: true }));
    });
    expect(cardActionCalls().length).toBe(afterRevealCount);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', keyCode: 49, bubbles: true }));
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'again',
      session: 'cram-ash4-ac4',
      turn: 0,
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-front"]')?.textContent).toContain('Thẻ IME 2');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', keyCode: 32, bubbles: true }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', keyCode: 50, bubbles: true }));
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'known',
      session: 'cram-ash4-ac4',
      turn: 1,
    });

    // 6. Không chứa tài nguyên mạng/CDN ngoài trong DOM phiên ôn thẻ
    const sessionHtml = container!.querySelector('[data-testid="exam-missed-cards-session"]')?.innerHTML ?? '';
    expect(sessionHtml).not.toMatch(/https?:\/\//i);

    // 7. Phím Escape bình thường đóng phiên RAM qua useBackLayer
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'close',
      session: 'cram-ash4-ac4',
      turn: 2,
    });
    expect(harness.isOpen()).toBe(false);
    expect(container!.querySelector('[data-testid="exam-missed-cards-session"]')).toBeNull();
  });

  it('Regression (fnd-08f06efec24d531f): đóng phiên RAM best-effort khi unmount (rời ExamResults / Về Thiết lập) hoặc đổi session.id, không khóa Bắt đầu khi quay lại và tôn trọng storeGeneration', async () => {
    const harness = createRamCramHarness('cram-ash4-leak', [
      { id: 'leak-1', version: 100, front: 'Thẻ rò 1', back: 'Đáp án rò 1' },
      { id: 'leak-2', version: 200, front: 'Thẻ rò 2', back: 'Đáp án rò 2' },
    ]);
    const stateA = makeExamState('exam-ash4-leak-a');
    const stateB = makeExamState('exam-ash4-leak-b');

    // 1. Đang mở phiên lật thẻ -> bấm câu trong QuestionNav rời ExamResults (unmount) -> đóng RAM -> quay lại Kết quả mở mới thành công
    await renderExam(stateA, 'exam-ash4-leak-a');
    await startCramFromDetails();
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-again-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-skip-btn"]')!.click();
    });
    // turn = 1, skipped = 1 -> turn + skipped = 2
    expect(harness.isOpen()).toBe(true);

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.exam-results .q-nav-item')!.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('studio_card_action', {
      action: 'close',
      session: 'cram-ash4-leak',
      turn: 2,
    });
    expect(harness.isOpen()).toBe(false);

    // Quay lại Kết quả -> mở lại Ôn thẻ đã có -> Bắt đầu không bị khóa bởi "Hãy kết thúc phiên đang mở."
    const backResultsBtn = [...container!.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === 'Kết quả',
    )!;
    await act(async () => {
      backResultsBtn.click();
    });
    await startCramFromDetails();
    expect(container!.querySelector('[data-testid="exam-missed-cards-preview"] [role="alert"]')).toBeNull();
    expect(container!.querySelector('[data-testid="exam-missed-cards-front"]')?.textContent).toContain('Thẻ rò 1');
    expect(harness.isOpen()).toBe(true);

    // 2. Đang mở phiên -> bấm "Về Thiết lập" (unmount ExamResults) -> đóng phiên RAM
    const setupBtn = [...container!.querySelectorAll<HTMLButtonElement>('.exam-results header button')].find(
      (b) => b.textContent?.includes('Về Thiết lập'),
    )!;
    await act(async () => {
      setupBtn.click();
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'close',
      session: 'cram-ash4-leak',
      turn: 0,
    });
    expect(harness.isOpen()).toBe(false);

    // 3. Đổi session.id trên cùng component ExamMissedCardsCram đang mount -> đóng phiên RAM cũ trước khi sang bài mới
    await act(async () => {
      root!.render(
        <ExamMissedCardsCram
          key="direct-cram"
          session={stateA.session}
          missedCount={3}
          expanded={true}
        />,
      );
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-known-btn"]')!.click();
    });
    expect(harness.isOpen()).toBe(true);

    await act(async () => {
      root!.render(
        <ExamMissedCardsCram
          key="direct-cram"
          session={stateB.session}
          missedCount={3}
          expanded={true}
        />,
      );
    });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('studio_card_action', {
      action: 'close',
      session: 'cram-ash4-leak',
      turn: 1,
    });
    expect(harness.isOpen()).toBe(false);

    // Mở mới trên stateB thành công ngay lập tức
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-front"]')?.textContent).toContain('Thẻ rò 1');
    expect(harness.isOpen()).toBe(true);

    // 4. Khi storeGeneration đã thay đổi (khôi phục kho) -> unmount KHÔNG gọi close sang kho mới
    vi.mocked(invoke).mockClear();
    const guard = await beginStoreRestore();
    await act(async () => {
      guard.commit();
    });
    await act(async () => {
      root!.render(<div />);
    });
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith(
      'studio_card_action',
      expect.objectContaining({ action: 'close' }),
    );
  });

  it('Regression (fnd-f83e374e5ef87c22): khi <details> thu gọn (expanded=false), không chặn Space/1/2 hay Escape/resource-back lên phiên thẻ ẩn và hoạt động lại khi mở lại', async () => {
    setTabletViewport(1200, 752);
    const harness = createRamCramHarness('cram-ash4-collapsed', [
      { id: 'col-1', version: 100, front: 'Thẻ ẩn 1', back: 'Đáp án ẩn 1' },
      { id: 'col-2', version: 200, front: 'Thẻ ẩn 2', back: 'Đáp án ẩn 2' },
    ]);
    const state = makeExamState('exam-ash4-collapsed');

    await act(async () => {
      root!.render(
        <ExamResults
          state={state}
          groups={reviewGroups(state.navItems)}
          isSessionBusy={false}
          loadingClozeOrdinal={null}
          onSetup={vi.fn()}
          onReview={vi.fn()}
          onCreateClozeForItem={vi.fn()}
          onStartTutorMissed={vi.fn()}
          onStartCramMissed={vi.fn()}
          followupError={null}
        />,
      );
    });
    await startCramFromDetails();
    (document.activeElement as HTMLElement | null)?.blur?.();

    const details = container!.querySelector<HTMLDetailsElement>('.exam-results details.submitted-summary-details')!;
    const setDetailsOpen = async (nextOpen: boolean) => {
      await act(async () => {
        details.open = nextOpen;
        details.dispatchEvent(new Event('toggle'));
      });
    };
    const cardActionCalls = () =>
      vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'studio_card_action');

    // 1. Thu gọn <details> khi chưa lật thẻ -> Space / Escape / resource-back không bị chặn và không gửi IPC
    await setDetailsOpen(false);
    const callsBeforeCollapsedFront = cardActionCalls().length;
    const spaceCollapsed = new KeyboardEvent('keydown', {
      key: ' ',
      keyCode: 32,
      bubbles: true,
      cancelable: true,
    });
    const escCollapsed = new KeyboardEvent('keydown', {
      key: 'Escape',
      keyCode: 27,
      bubbles: true,
      cancelable: true,
    });
    const backCollapsed = new Event('resource-back', { cancelable: true });
    await act(async () => {
      window.dispatchEvent(spaceCollapsed);
      document.dispatchEvent(escCollapsed);
      window.dispatchEvent(backCollapsed);
    });
    expect(spaceCollapsed.defaultPrevented).toBe(false);
    expect(escCollapsed.defaultPrevented).toBe(false);
    expect(backCollapsed.defaultPrevented).toBe(false);
    expect(cardActionCalls().length).toBe(callsBeforeCollapsedFront);
    expect(harness.isOpen()).toBe(true);

    // 2. Mở lại <details> -> Space lật đáp án bình thường
    await setDetailsOpen(true);
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', keyCode: 32, bubbles: true, cancelable: true }),
      );
    });
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'reveal',
      session: 'cram-ash4-collapsed',
      turn: 0,
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-back"]')?.textContent).toContain('Đáp án ẩn 1');

    // 3. Thu gọn <details> khi đã lật -> 1 / 2 / Escape / resource-back không bị chặn và không gửi IPC
    await setDetailsOpen(false);
    const callsBeforeCollapsedBack = cardActionCalls().length;
    const key1Collapsed = new KeyboardEvent('keydown', {
      key: '1',
      keyCode: 49,
      bubbles: true,
      cancelable: true,
    });
    const key2Collapsed = new KeyboardEvent('keydown', {
      key: '2',
      keyCode: 50,
      bubbles: true,
      cancelable: true,
    });
    const escBackCollapsed = new KeyboardEvent('keydown', {
      key: 'Escape',
      keyCode: 27,
      bubbles: true,
      cancelable: true,
    });
    const backAfterRevealCollapsed = new Event('resource-back', { cancelable: true });
    await act(async () => {
      window.dispatchEvent(key1Collapsed);
      window.dispatchEvent(key2Collapsed);
      document.dispatchEvent(escBackCollapsed);
      window.dispatchEvent(backAfterRevealCollapsed);
    });
    expect(key1Collapsed.defaultPrevented).toBe(false);
    expect(key2Collapsed.defaultPrevented).toBe(false);
    expect(escBackCollapsed.defaultPrevented).toBe(false);
    expect(backAfterRevealCollapsed.defaultPrevented).toBe(false);
    expect(cardActionCalls().length).toBe(callsBeforeCollapsedBack);
    expect(harness.isOpen()).toBe(true);

    // 4. Mở lại <details> -> vẫn giữ đáp án đã lật, và Escape đóng phiên thẻ trước khi đóng <details>
    await setDetailsOpen(true);
    expect(container!.querySelector('[data-testid="exam-missed-cards-back"]')?.textContent).toContain('Đáp án ẩn 1');
    const escExpanded = new KeyboardEvent('keydown', {
      key: 'Escape',
      keyCode: 27,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      document.dispatchEvent(escExpanded);
    });
    expect(escExpanded.defaultPrevented).toBe(true);
    expect(vi.mocked(invoke)).toHaveBeenLastCalledWith('studio_card_action', {
      action: 'close',
      session: 'cram-ash4-collapsed',
      turn: 0,
    });
    expect(harness.isOpen()).toBe(false);
    expect(details.open).toBe(true);

    // 5. Trong WorkbenchView đầy đủ: thu gọn <details> rồi bấm Escape đi qua lớp điều hướng hiển thị (về Thiết lập)
    await renderExam(makeExamState('exam-ash4-collapsed-wb'), 'exam-ash4-collapsed-wb');
    await startCramFromDetails();
    const wbDetails = container!.querySelector<HTMLDetailsElement>('.exam-results details.submitted-summary-details')!;
    await act(async () => {
      wbDetails.open = false;
      wbDetails.dispatchEvent(new Event('toggle'));
    });
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
    });
    expect(container!.querySelector('[data-testid="submitted-session-summary"]')).toBeNull();
    expect(harness.isOpen()).toBe(false);
  });

  it('Regression (fnd-b2c4a5833f2a67d9): phản hồi get muộn của màn hình A đã rời không được đóng nhầm phiên ôn B mới mở trong cùng storeGeneration', async () => {
    const stateA = makeExamState('exam-ash4-stale-a');
    const stateB = makeExamState('exam-ash4-stale-b');
    const stateA2 = makeExamState('exam-ash4-stale-a2');
    const stateC = makeExamState('exam-ash4-stale-c');

    type RamSession = {
      id: string;
      cards: MockCramCard[];
      total: number;
      turn: number;
      skipped: number;
      revealed: boolean;
    };
    const ramState: { active: RamSession | null } = { active: null };
    const getActiveRam = (): RamSession | null => ramState.active;
    const planFor = (items: [string, number][], session: string | null): ExamMissedCardsPlan => ({
      missedQuestionCount: 3,
      coveredQuestionCount: items.length,
      plan: { items, added: 0, removed: 0, session },
    });
    const viewOf = (s: RamSession | null): ExamMissedCardView | null => {
      if (!s) return null;
      const head = s.cards[0];
      if (!head) {
        return {
          session: s.id,
          total: s.total,
          turn: s.turn,
          skipped: s.skipped,
          id: null,
          version: 0,
          front: '',
          back: null,
          occlusion: false,
        };
      }
      return {
        session: s.id,
        total: s.total,
        turn: s.turn,
        skipped: s.skipped,
        id: head.id,
        version: head.version,
        front: head.front,
        back: s.revealed ? head.back : null,
        occlusion: false,
      };
    };

    const cardsByExam: Record<string, { ramId: string; cards: MockCramCard[] }> = {
      [stateA.session.id]: {
        ramId: 'cram-stale-a',
        cards: [{ id: 'a-1', version: 101, front: 'Thẻ A1', back: 'Đáp án A1' }],
      },
      [stateB.session.id]: {
        ramId: 'cram-stale-b',
        cards: [
          { id: 'b-1', version: 201, front: 'Thẻ B1', back: 'Đáp án B1' },
          { id: 'b-2', version: 202, front: 'Thẻ B2', back: 'Đáp án B2' },
        ],
      },
      [stateA2.session.id]: {
        ramId: 'cram-stale-a2',
        cards: [{ id: 'a2-3', version: 303, front: 'Thẻ A2-3', back: 'Đáp án A2-3' }],
      },
      [stateC.session.id]: {
        ramId: 'cram-stale-c',
        cards: [{ id: 'c-1', version: 401, front: 'Thẻ C1', back: 'Đáp án C1' }],
      },
    };

    mockedApi.studioExamMissedCardsCram.mockImplementation(async (examId, expected) => {
      const entry = cardsByExam[examId]!;
      const items = entry.cards.map((c) => [c.id, c.version] as [string, number]);
      if (!expected) return planFor(items, null);
      if (ramState.active) throw new Error('Hãy kết thúc phiên đang mở.');
      ramState.active = {
        id: entry.ramId,
        cards: entry.cards.map((c) => ({ ...c })),
        total: entry.cards.length,
        turn: 0,
        skipped: 0,
        revealed: false,
      };
      return planFor(items, entry.ramId);
    });

    const pendingGetA = deferred<ExamMissedCardView | null>();
    let holdNextGet: ReturnType<typeof deferred<ExamMissedCardView | null>> | null = pendingGetA;

    vi.mocked(invoke).mockImplementation(async (cmd, rawArgs) => {
      if (cmd !== 'studio_card_action') return null;
      const args = rawArgs as { action: string; session?: string; turn: number };
      if (args.action === 'get') {
        if (holdNextGet) {
          const gate = holdNextGet;
          holdNextGet = null;
          return gate.promise;
        }
        return viewOf(ramState.active);
      }
      if (!ramState.active) return null;
      if (
        args.session !== ramState.active.id ||
        args.turn !== ramState.active.turn + ramState.active.skipped
      ) {
        throw new Error('Lượt ôn đã thay đổi.');
      }
      if (args.action === 'close') {
        ramState.active = null;
        return null;
      }
      if (args.action === 'reveal') {
        ramState.active.revealed = true;
        return viewOf(ramState.active);
      }
      if (args.action === 'known') {
        if (!ramState.active.revealed) throw new Error('Hãy lật thẻ trước.');
        ramState.active.cards.shift();
        ramState.active.turn += 1;
        ramState.active.revealed = false;
        return viewOf(ramState.active);
      }
      return null;
    });

    // 1. Màn hình A mở phiên cram-stale-a, lệnh get bị trễ
    await act(async () => {
      root!.render(
        <ExamMissedCardsCram key="screen-a" session={stateA.session} missedCount={3} expanded={true} />,
      );
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getActiveRam()?.id).toBe('cram-stale-a');

    // A unmount, phiên A đã đóng trên Rust, rồi màn hình B mở phiên mới trong CÙNG storeGeneration và đi tới turn = 1
    await act(async () => {
      root!.render(<div />);
    });
    ramState.active = null;

    await act(async () => {
      root!.render(
        <ExamMissedCardsCram key="screen-b" session={stateB.session} missedCount={3} expanded={true} />,
      );
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-known-btn"]')!.click();
    });
    expect(getActiveRam()?.id).toBe('cram-stale-b');
    expect(getActiveRam()?.turn).toBe(1);
    expect(container!.querySelector('[data-testid="exam-missed-cards-front"]')?.textContent).toContain('Thẻ B2');

    // Phản hồi get muộn của A đọc trạng thái hiện hành trên Rust -> trả thẻ của phiên B (session = cram-stale-b, turn = 1)
    vi.mocked(invoke).mockClear();
    await act(async () => {
      pendingGetA.resolve(viewOf(ramState.active));
    });

    // KHÔNG được gửi close lên phiên B; hàng đợi RAM của B phải còn nguyên và thao tác tiếp trên B thành công
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith(
      'studio_card_action',
      expect.objectContaining({ action: 'close', session: 'cram-stale-b' }),
    );
    expect(getActiveRam()?.id).toBe('cram-stale-b');
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-reveal-btn"]')!.click();
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-back"]')?.textContent).toContain('Đáp án B2');
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-known-btn"]')!.click();
    });
    expect(container!.querySelector('[data-testid="exam-missed-cards-complete"]')).not.toBeNull();

    // Đóng B sạch sẽ trước ca kế tiếp
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-close-btn"]')!.click();
    });
    expect(ramState.active).toBeNull();

    // 2. Ca dương: phản hồi get muộn trả ĐÚNG phiên cram-stale-a2 kèm auto-skip (skipped = 2) -> phải đóng đúng phiên A2 với turn = 2
    const pendingGetA2 = deferred<ExamMissedCardView | null>();
    holdNextGet = pendingGetA2;
    await act(async () => {
      root!.render(
        <ExamMissedCardsCram key="screen-a2" session={stateA2.session} missedCount={3} expanded={true} />,
      );
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getActiveRam()?.id).toBe('cram-stale-a2');
    getActiveRam()!.skipped = 2;

    await act(async () => {
      root!.render(<div />);
    });
    vi.mocked(invoke).mockClear();
    await act(async () => {
      pendingGetA2.resolve(viewOf(ramState.active));
    });
    expect(vi.mocked(invoke)).toHaveBeenCalledWith('studio_card_action', {
      action: 'close',
      session: 'cram-stale-a2',
      turn: 2,
    });
    expect(ramState.active).toBeNull();

    // 3. Ca biên: màn hình C vẫn đang mount nhưng get trả thẻ của phiên khác -> không nhận thẻ lạ, không đóng phiên lạ, giữ xem trước kèm lỗi
    const pendingGetC = deferred<ExamMissedCardView | null>();
    holdNextGet = pendingGetC;
    await act(async () => {
      root!.render(
        <ExamMissedCardsCram key="screen-c" session={stateC.session} missedCount={3} expanded={true} />,
      );
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-cram-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="exam-missed-cards-start-btn"]')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    vi.mocked(invoke).mockClear();
    await act(async () => {
      pendingGetC.resolve({
        session: 'cram-foreign-session',
        total: 1,
        turn: 0,
        skipped: 0,
        id: 'foreign-1',
        version: 999,
        front: 'Thẻ của phiên khác',
        back: null,
        occlusion: false,
      });
    });
    expect(vi.mocked(invoke)).not.toHaveBeenCalledWith(
      'studio_card_action',
      expect.objectContaining({ action: 'close', session: 'cram-foreign-session' }),
    );
    expect(container!.querySelector('[data-testid="exam-missed-cards-session"]')).toBeNull();
    expect(container!.querySelector('[data-testid="exam-missed-cards-preview"] [role="alert"]')).not.toBeNull();
  });
});
