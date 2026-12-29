import { createStoreWriter, StoreChangedError } from '../../lib/storeGeneration';
import { useBackLayer } from '../../lib/backStack';
import { useDraftBack } from '../../components/ConfirmDialog';
import { androidHost, desktopHost, viewportWidth } from '../../lib/layout';
import { screenPause, useScreenChange } from '../../lib/screenPause';
import {
  BookOpen,
  Clock,
  Edit3,
  ExternalLink,
  FolderPlus,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import './clozeReview.css';
import { isSingleKeyShortcut } from '../../lib/keyboard';
import { useSingleKeyShortcuts } from '../../lib/uiPrefs';
import { busyButtonProps, useDelayedBusy } from '../../lib/useDelayedBusy';
import { formatActionErrorVi } from '../../lib/restoreErrors';
import { InlineStatus } from '../../components/InlineStatus';
import {
  ashApi,
  type FlashcardDeckRecord,
  type FlashcardRecord,
  type FlashcardReviewItem,
  type SrsQueueCounts,
  type SrsRatingCode,
} from '../../lib/tauriApi';
import { clampActiveFocusMs, useFocusStopwatch } from '../../lib/useFocusStopwatch';
import { ImageReview, isImage } from '../studio/ImageReview';
import { ImageEditor } from '../studio/ImageEditor';
import { CompactCardList, cardFrontText, cardTypeLabel, stationId } from './CompactCardList';
import { FlashcardEditorModal } from './FlashcardEditorModal';
import { OcclusionThumbnail } from './OcclusionThumbnail';
import {
  AnswerAnnouncement,
  ClozeContentText,
  FSRS_RATING_META,
  getIntervalLabel,
  safeBuildFlashcardMediaUrl,
  SwipeableClozeStack,
  useRateLock,
  useRatingsFocus,
} from './SwipeableClozeStack';
import {
  DUE_QUEUE_BATCH_SIZE,
  SWIPE_COMMIT_ANIMATION_MS,
  computeReviewProgress,
  describeClozeCardLabel,
  describeFlashcardReviewSaved,
  emptySessionStats,
  formatRatingDistributionVi,
  formatReviewProgressVi,
  formatSessionNextDueVi,
  getEarliestSessionNextDue,
  prefersReducedMotion,
  recordSessionReview,
  type FlashcardSessionStats,
} from './reviewFeedback';
import { Radio, RadioGroup } from '../../components/RadioGroup';

export interface FlashcardsViewProps {
  onOpenStation?: (id:string) => void;
  onReviewFocus?: (active:boolean) => void;
  onDueCountChange?: (dueCount: number) => void;
  onDataChanged?: () => void;
  initialCardId?: string | null;
  initialCardSeq?: number;
  onJumpToQuestion?: (questionId: number) => void;
  onJumpToLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
}

type FlashcardTabMode = 'review' | 'browse';
type CardStatusFilter = 'all' | 'active' | 'suspended';

const DECK_COLOR_OPTIONS = [
  { token: 'teal', label: 'Xanh ngọc', cssVar: 'var(--deck-teal)' },
  { token: 'cobalt', label: 'Xanh lam', cssVar: 'var(--info)' },
  { token: 'emerald', label: 'Lục bảo', cssVar: 'var(--ok)' },
  { token: 'amber', label: 'Vàng hổ phách', cssVar: 'var(--warn)' },
  { token: 'rose', label: 'San hô', cssVar: 'var(--coral)' },
] as const;

function resolveDeckColorVar(token: string | null | undefined): string {
  return DECK_COLOR_OPTIONS.find((item) => item.token === token)?.cssVar ?? 'var(--accent)';
}

const BROWSE_PAGE_SIZE = 200;
// Bằng MAX_LIST_LIMIT của ash-core: mỗi lượt đọc trả tối đa từng này thẻ.
const LIST_READ_MAX = 500;
const COMPACT_LIST_KEY = 'ash-flashcards-compact';

async function readCards(deckId: string | null, count: number): Promise<FlashcardRecord[]> {
  const cards = new Map<string, FlashcardRecord>();
  for (let offset = 0; cards.size < count;) {
    const size = Math.min(count - cards.size, LIST_READ_MAX);
    const page = await ashApi.flashcardListCards(deckId, size, offset);
    for (const card of page) cards.set(card.id, card);
    if (page.length < size) break;
    offset += page.length;
  }
  return [...cards.values()];
}

function readCompactList(): boolean {
  try {
    return localStorage.getItem(COMPACT_LIST_KEY) === 'true';
  } catch {
    return false;
  }
}

function storeCompactList(compact: boolean) {
  try {
    localStorage.setItem(COMPACT_LIST_KEY, String(compact));
  } catch {
    // WebView có thể chặn localStorage. Lựa chọn vẫn dùng trong phiên này.
  }
}

function queryIsDesktop(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  // Cửa sổ Windows hẹp vẫn dùng chuột và phím. Android chỉ xét bề rộng như trước.
  if (desktopHost()) return true;
  if (typeof window.matchMedia === 'function') {
    const mql = window.matchMedia('(min-width: 768px)');
    if (mql && typeof mql.matches === 'boolean') {
      return mql.matches;
    }
  }
  return viewportWidth() >= 768;
}

// Thẻ vuốt và thẻ ảnh dùng cùng thứ tự FSRS, nhưng chỉ thẻ vuốt ghép
// số với tên mức nhớ. Cung cấp nhãn không số cho chế độ chạm.
function setReviewShortcuts(section: HTMLElement, shortcuts: boolean) {
  const card = section.querySelector<HTMLElement>('.swipe-front-card');
  if (card) {
    // WebView Android có thể ẩn toàn bộ nội dung con nếu vùng cuộn có cả tên và tiêu điểm.
    const hint = card.getAttribute('aria-label');
    if (hint) {
      card.setAttribute('aria-description', hint);
      card.removeAttribute('aria-label');
    }
    card.setAttribute('aria-keyshortcuts', 'Enter Space');
  }
  const reveal = section.querySelector<HTMLButtonElement>(
    '.swipe-reveal-btn, .swipe-arena + button, .oc-dock > .ash-btn[data-variant="primary"]',
  );
  if (reveal) {
    reveal.title = 'Hiện đáp án (Space)';
    reveal.setAttribute('aria-keyshortcuts', 'Space');
  }
  section.querySelectorAll<HTMLButtonElement>('.mobile-rate-btn, .oc-ratings .rate-btn').forEach((button, index) => {
    const { label, rating } = FSRS_RATING_META[index];
    button.dataset.ratingLabel = label;
    button.title = shortcuts ? `${label} (${rating})` : label;
    if (shortcuts) button.setAttribute('aria-keyshortcuts', String(rating));
    else button.removeAttribute('aria-keyshortcuts');
    // Nút lấy tên từ mức nhớ và khoảng ôn đang hiển thị, kể cả khi chuyển sang bàn phím.
    const mobileLabel = button.querySelector<HTMLElement>('.mobile-rate-btn > span:first-child');
    if (mobileLabel) {
      const text = shortcuts ? `${rating} · ${label}` : label;
      if (mobileLabel.textContent !== text) mobileLabel.textContent = text;
    }
  });
}

// Hộp vừa đóng có thể còn giữ tiêu điểm tới lần vẽ sau, nên cũng tính là đã rơi.
function focusLost() {
  const focused = document.activeElement;
  return !focused || focused === document.body || !!focused.closest('dialog:not([open])');
}

function cardSummary(front: string, index: number) {
  const text = cardFrontText(front);
  if (!text) return `Thẻ số ${index + 1}`;
  const chars = Array.from(text);
  return chars.length > 60 ? chars.slice(0, 59).join('').trimEnd() + '…' : text;
}

function foldVietnameseSearch(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

// Mỗi trang đọc thêm lọc lại cả danh sách, nên chỉ bỏ dấu một lần cho mỗi thẻ.
const foldedCards = new WeakMap<FlashcardRecord, string>();

function foldedCardText(card: FlashcardRecord): string {
  let text = foldedCards.get(card);
  if (text === undefined) {
    text = foldVietnameseSearch(
      [
        card.front,
        card.back,
        card.clozeTemplate ?? '',
        card.extraNote ?? '',
        card.deckName,
        card.bookTitle ?? '',
      ].join(' '),
    );
    foldedCards.set(card, text);
  }
  return text;
}

function makeReviewIdempotencyKey(cardId: string, seq: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `fc-review:${cardId}:${crypto.randomUUID()}`;
  }
  return `fc-review:${cardId}:${Date.now()}:${seq}`;
}

function formatFocusTimer(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function describeCardStateVi(state: string): string {
  switch (state) {
    case 'new':
      return 'Mới';
    case 'learning':
      return 'Đang học';
    case 'review':
      return 'Ôn tập';
    case 'relearning':
      return 'Học lại';
    default:
      return state;
  }
}

export function FlashcardsView({
  onOpenStation,
  onReviewFocus,
  onDueCountChange,
  onDataChanged,
  initialCardId = null,
  initialCardSeq = 0,
  onJumpToQuestion,
  onJumpToLibrary,
}: FlashcardsViewProps) {
  const unmountedRef = useRef<boolean>(false);
  const [writeStore] = useState(createStoreWriter);
  // Một trục thời gian chung cho lượt tải, lượt lưu và số đếm.
  const timelineSeqRef = useRef<number>(0);
  const latestLoadSeqRef = useRef<number>(0);
  const countsSeqRef = useRef<number>(0);
  const reviewSessionIdRef = useRef<number>(1);
  const lastSavedSeqByCardRef = useRef<Map<string, number>>(new Map());
  const inFlightReviewCardIdsRef = useRef<Set<string>>(new Set());
  const submittingSessionRef = useRef<number | null>(null);
  const lastAppliedDueLoadSeqRef = useRef<number>(0);
  const deletedSeqByCardRef = useRef<Map<string, number>>(new Map());
  const bulkDeletingRef = useRef(false);
  const consumedCard = useRef(initialCardId ? { id: initialCardId, seq: initialCardSeq } : null);
  const swipeCommittingRef = useRef(false);
  const finishSwipeExitRef = useRef<(() => void) | null>(null);
  const reviewIdemSeqRef = useRef<number>(0);
  const windowComposingRef = useRef<boolean>(false);
  const inputComposingRef = useRef<boolean>(false);
  // Sau khi chấm: 'lost' chỉ dời tiêu điểm đã rơi, 'review' (phím 1-4) dời cả khi còn trong vùng ôn.
  const pendingFocusRef = useRef<'lost' | 'review' | null>(null);
  const desktopRevealBtnRef = useRef<HTMLButtonElement | null>(null);
  const summaryHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [isDesktop, setIsDesktop] = useState<boolean>(() => queryIsDesktop());
  const shortcuts = useSingleKeyShortcuts();
  const [platform, setPlatform] = useState<string>('windows');

  const [mode, setMode] = useState<FlashcardTabMode>(() =>
    initialCardId ? 'browse' : 'review',
  );
  const [decks, setDecks] = useState<FlashcardDeckRecord[]>([]);
  const [browseRequest, setBrowseRequest] = useState<{ deckId: string | null; targetCardId: string | null }>({
    deckId: null, targetCardId: initialCardId,
  });
  const selectedDeckId = browseRequest.deckId;
  const browseRequestRef = useRef(browseRequest);
  browseRequestRef.current = browseRequest;
  // Android không có danh sách Gọn, kể cả máy tính bảng.
  const android = androidHost();
  const [compactList, setCompactList] = useState<boolean>(readCompactList);
  const compact = compactList && isDesktop && !android;
  const [deleteProgress, setDeleteProgress] = useState<{ done: number; total: number } | null>(null);
  const [cards, setCards] = useState<FlashcardRecord[]>([]);
  const [dueQueue, setDueQueue] = useState<FlashcardReviewItem[]>([]);
  const [queueCounts, setQueueCounts] = useState<SrsQueueCounts | null>(null);
  useEffect(() => {
    if (queueCounts) {
      onDueCountChange?.(queueCounts.flashcardDueCount);
    }
  }, [queueCounts, onDueCountChange]);
  const [focusedCardId, setFocusedCardId] = useState<string | null>(initialCardId);
  const [browseLimit, setBrowseLimit] = useState<number>(BROWSE_PAGE_SIZE);
  const [hasMoreCards, setHasMoreCards] = useState<boolean>(false);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [isLoadingNextBatch, setIsLoadingNextBatch] = useState<boolean>(false);
  const [dueBatchHasMore, setDueBatchHasMore] = useState<boolean>(false);
  const [nextBatchError, setNextBatchError] = useState<string | null>(null);
  const [isRevealed, setIsRevealed] = useState<boolean>(false);
  const ratingsFocus = useRatingsFocus();
  const changeScreen = useScreenChange([mode, isLoading, dueQueue[0]?.card.id].join());
  const [submittingRating, setSubmittingRating] = useState<SrsRatingCode | null>(null);
  const isSubmittingReview = submittingRating !== null;
  const [isSwipeCommitting, setIsSwipeCommitting] = useState<boolean>(false);
  const [sessionStats, setSessionStats] = useState<FlashcardSessionStats>(() =>
    emptySessionStats(),
  );
  const [reviewFeedback, setReviewFeedback] = useState<
    | null
    | { kind: 'saving' }
    | { kind: 'saved'; text: string; compactText: string }
  >(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<CardStatusFilter>('all');
  const [scanFailed, setScanFailed] = useState<boolean>(false);

  const [isEditorOpen, setIsEditorOpen] = useState<boolean>(false);
  const [editingCard, setEditingCard] = useState<FlashcardRecord | null>(null);

  const [deckForm, setDeckForm] = useState<'create' | FlashcardDeckRecord | null>(null);
  const [deckNameInput, setDeckNameInput] = useState<string>('');
  const [deckDescInput, setDeckDescInput] = useState<string>('');
  const [deckColorInput, setDeckColorInput] = useState<string>('teal');
  const [isSavingDeck, setIsSavingDeck] = useState<boolean>(false);
  const deckSaveRef = useRef<{ deckId?: string; edited: boolean } | null>(null);
  const showLoadMoreBusy = useDelayedBusy(isLoadingMore, { resetImmediate: Boolean(errorMessage) });
  const [confirmDeleteDeckId, setConfirmDeleteDeckId] = useState<string | null>(null);
  const [confirmDeleteCardId, setConfirmDeleteCardId] = useState<string | null>(null);

  const activeReviewItem = dueQueue[0] ?? null;
  const [imageEdit, setImageEdit] = useState<string>();
  const linked = stationId(activeReviewItem?.card.sourceRef);
  const imageActive = mode === 'review' && isImage(activeReviewItem?.card.sourceRef);
  const mobileReview = !isDesktop && mode === 'review' && !!activeReviewItem && !linked && !isLoading;
  const swipeSection = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (swipeSection.current && activeReviewItem) setReviewShortcuts(swipeSection.current, shortcuts);
  }, [mobileReview, activeReviewItem, isRevealed, shortcuts]);
  const isReviewBusy = isSubmittingReview || isSwipeCommitting;
  const rateLock = useRateLock(isReviewBusy, submittingRating);
  const exactBackendRemaining =
    selectedDeckId === null && queueCounts !== null
      ? queueCounts.flashcardDueCount
      : null;
  const reviewProgress = computeReviewProgress(sessionStats.reviewTurns, dueQueue.length, {
    hasMoreBatch: dueBatchHasMore,
    exactBackendRemaining,
  });
  const earliestNextDue = useMemo(
    () => getEarliestSessionNextDue(sessionStats),
    [sessionStats],
  );
  const reviewStatusText =
    reviewFeedback === null
      ? ''
      : reviewFeedback.kind === 'saving'
        ? 'Đang lưu mức nhớ…'
        : isDesktop
          ? reviewFeedback.text
          : reviewFeedback.compactText;

  const cancelSwipeExitTimer = useCallback(() => {
    finishSwipeExitRef.current?.();
  }, []);

  const beginNewReviewSession = useCallback(() => {
    reviewSessionIdRef.current += 1;
    cancelSwipeExitTimer();
    submittingSessionRef.current = null;
    swipeCommittingRef.current = false;
    pendingFocusRef.current = null;
    setSubmittingRating(null);
    setIsSwipeCommitting(false);
    setSessionStats(emptySessionStats());
    setReviewFeedback(null);
    setNextBatchError(null);
    setDueBatchHasMore(false);
    setIsLoadingNextBatch(false);
  }, [cancelSwipeExitTimer]);

  const isFocusInsideReviewOrBody = useCallback((el: Element | null): boolean => {
    if (!el || el === document.body || el === document.documentElement) {
      return true;
    }
    if (swipeSection.current && swipeSection.current.contains(el)) {
      return true;
    }
    return (
      el.closest('.cloze-session, .oc-review, .chart-panel, [data-testid="flashcard-session-summary"]') !==
      null
    );
  }, []);

  const handleSwipeCommitStateChange = useCallback((committing: boolean) => {
    swipeCommittingRef.current = committing;
    if (!unmountedRef.current) {
      setIsSwipeCommitting(committing);
    }
  }, []);

  const markKeyboardRateIfFocused = useCallback(() => {
    if (typeof document === 'undefined') {
      return;
    }
    if (isFocusInsideReviewOrBody(document.activeElement)) {
      pendingFocusRef.current = 'review';
    }
  }, [isFocusInsideReviewOrBody]);

  useBackLayer(mobileReview, () => {
    if (submittingSessionRef.current !== reviewSessionIdRef.current && !swipeCommittingRef.current) {
      setMode('browse');
    }
    return 'handled';
  });
  useEffect(() => {
    onReviewFocus?.(mobileReview);
    return () => onReviewFocus?.(false);
  }, [mobileReview, onReviewFocus]);
  const selectedDeck = useMemo(
    () => decks.find((d) => d.id === selectedDeckId) ?? null,
    [decks, selectedDeckId],
  );

  const originalDeck = deckForm === 'create' ? null : deckForm;
  const clearDeckSave = () => {
    deckSaveRef.current = null;
    setIsSavingDeck(false);
  };
  const closeDeckForm = () => {
    clearDeckSave();
    setDeckForm(null);
  };
  useDraftBack(!!deckForm, deckNameInput !== (originalDeck?.name ?? '') ||
    deckDescInput !== (originalDeck?.description ?? '') || deckColorInput !== (originalDeck?.colorToken ?? 'teal'),
    closeDeckForm, isSavingDeck);
  // Nút vừa bấm sẽ biến mất: ghi trước nơi nhận tiêu điểm, chỉ nhận khi tiêu điểm thật sự đã rơi.
  const restoreFocus = useRef<string | null>(null);
  const focusTarget = (id: string) => (node: HTMLElement | null) => {
    if (node && restoreFocus.current === id) {
      restoreFocus.current = null;
      if (focusLost()) node.focus({ preventScroll: true });
    }
  };
  const pageRef = useRef<HTMLDivElement>(null);
  const savedCard = useRef(false);
  useLayoutEffect(() => {
    if (isLoading) return;
    const saved = savedCard.current;
    savedCard.current = false;
    if (saved) restoreFocus.current = null;
    const page = pageRef.current;
    const focused = document.activeElement;
    // Vào ôn trên điện thoại thì phần đầu trang bị ẩn cùng nút đang giữ tiêu điểm.
    const lost = (saved && focusLost()) ||
      (mobileReview && !!page?.querySelector(':scope > header')?.contains(focused));
    if (!page || !lost || document.querySelector('dialog[open]')) return;
    (page.querySelector<HTMLElement>('.swipe-front-card, .cloze-card, .flashcards-list') ??
      page.querySelector<HTMLElement>('.review-exit button'))?.focus({ preventScroll: true });
  }, [isLoading, mobileReview]);
  // srsGetQueueCounts không đếm thẻ OSCE, số thẻ của từng bộ thì có.
  const totalCardsCount = Math.max(
    queueCounts?.flashcardTotalCount ?? 0,
    decks.reduce((sum, d) => sum + d.cardCount, 0),
    cards.length,
  );
  const deckControlsVisible = !mobileReview && (totalCardsCount > 0 || decks.length > 1 || !!deckForm);
  const deleteDeckVisible = deckControlsVisible && !!selectedDeck && !selectedDeck.isDefault &&
    confirmDeleteDeckId === selectedDeck.id;
  useBackLayer(deleteDeckVisible, () => {
    restoreFocus.current = 'deck';
    setConfirmDeleteDeckId(null);
    return 'handled';
  });

  useEffect(() => {
    if (confirmDeleteDeckId && !deleteDeckVisible) setConfirmDeleteDeckId(null);
  }, [confirmDeleteDeckId, deleteDeckVisible]);

  const isModalOpen = isEditorOpen || deckForm !== null;

  const focusStopwatch = useFocusStopwatch({
    isActive:
      mode === 'review' &&
      !isModalOpen &&
      activeReviewItem !== null &&
      !isSubmittingReview,
    resetKey: activeReviewItem?.card.id ?? null,
    tickIntervalMs: 1000,
  });

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      cancelSwipeExitTimer();
    };
  }, [cancelSwipeExitTimer]);

  useEffect(() => {
    const updateViewport = () => {
      setIsDesktop(queryIsDesktop());
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => {
      window.removeEventListener('resize', updateViewport);
    };
  }, []);

  useEffect(() => {
    if (typeof ashApi.spikeGetRuntimeInfo !== 'function') {
      return;
    }
    void Promise.resolve(ashApi.spikeGetRuntimeInfo())
      .then((info) => {
        if (!unmountedRef.current && info?.platform) {
          setPlatform(info.platform);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    // Lần mở đầu đã khởi tạo bộ lọc. Chỉ đặt lại khi nhận lệnh mới từ Palette.
    if (!initialCardId) {
      consumedCard.current = null;
    } else if (consumedCard.current?.id !== initialCardId || consumedCard.current.seq !== initialCardSeq) {
      consumedCard.current = { id: initialCardId, seq: initialCardSeq };
      setFocusedCardId(initialCardId);
      setSearchQuery('');
      setStatusFilter('all');
      if (selectedDeckId !== null) {
        beginNewReviewSession();
      }
      setBrowseRequest({ deckId: null, targetCardId: initialCardId });
      setBrowseLimit(BROWSE_PAGE_SIZE);
      setHasMoreCards(false);
      setMode('browse');
    }
  }, [initialCardId, initialCardSeq]);

  const filterSavedSinceLoadStart = useCallback(
    (items: FlashcardReviewItem[], loadStartSeq: number) =>
      items.filter((item) => {
        const savedSeq = lastSavedSeqByCardRef.current.get(item.card.id);
        return savedSeq === undefined || savedSeq <= loadStartSeq;
      }),
    [],
  );

  // Lượt tải mới nhất hạ mọi cờ, kể cả cờ của lượt bị nó đè lên.
  const finishLoad = useCallback((loadStartSeq: number) => {
    if (unmountedRef.current || loadStartSeq !== latestLoadSeqRef.current) {
      return;
    }
    setIsLoading(false);
    setIsLoadingMore(false);
    setIsLoadingNextBatch(false);
  }, []);

  const loadWorkspaceData = useCallback(
    async (
      deckFilter: string | null,
      limit: number = BROWSE_PAGE_SIZE,
      targetCardId: string | null = null,
      isLoadMore: boolean = false,
    ): Promise<boolean> => {
      const loadStartSeq = ++timelineSeqRef.current;
      latestLoadSeqRef.current = loadStartSeq;
      const capturedSessionId = reviewSessionIdRef.current;
      if (isLoadMore) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
        setNextBatchError(null);
      }
      setErrorMessage(null);
      try {
        const countsPromise =
          typeof ashApi.srsGetQueueCounts === 'function'
            ? ashApi.srsGetQueueCounts()
            : Promise.resolve(null);

        const [nextDecks, initialBatch, rawNextDue, nextCounts] = await Promise.all([
          // Rust khởi tạo bộ mặc định nếu thiếu khi lấy danh sách.
          writeStore(() => ashApi.flashcardListDecks()),
          readCards(deckFilter, limit + 1),
          ashApi.flashcardGetDueQueue(deckFilter, DUE_QUEUE_BATCH_SIZE),
          countsPromise,
        ]);

        let currentLimit = limit;
        let nextHasMore = initialBatch.length > currentLimit;
        let nextCards = nextHasMore ? initialBatch.slice(0, currentLimit) : initialBatch;

        while (
          targetCardId &&
          !nextCards.some((c) => c.id === targetCardId) &&
          nextHasMore &&
          currentLimit < LIST_READ_MAX
        ) {
          const prevCount = nextCards.length;
          currentLimit += BROWSE_PAGE_SIZE;
          const expandedBatch = await readCards(deckFilter, currentLimit + 1);
          if (unmountedRef.current || loadStartSeq !== latestLoadSeqRef.current) {
            return false;
          }
          nextHasMore = expandedBatch.length > currentLimit;
          nextCards = nextHasMore ? expandedBatch.slice(0, currentLimit) : expandedBatch;
          if (nextCards.length <= prevCount) {
            nextHasMore = false;
            break;
          }
        }

        if (unmountedRef.current || loadStartSeq !== latestLoadSeqRef.current) {
          return false;
        }
        // Kết quả đọc trước lúc xóa không được đưa thẻ đã xóa trở lại.
        const notDeleted = (id: string) => (deletedSeqByCardRef.current.get(id) ?? 0) <= loadStartSeq;
        const filteredDue = filterSavedSinceLoadStart(rawNextDue, loadStartSeq)
          .filter((item) => notDeleted(item.card.id));
        const batchCapped = rawNextDue.length >= DUE_QUEUE_BATCH_SIZE;
        lastAppliedDueLoadSeqRef.current = loadStartSeq;

        setDecks(nextDecks);
        setCards(nextCards.filter((c) => notDeleted(c.id)));
        setHasMoreCards(nextHasMore);
        setScanFailed(false);
        if (currentLimit !== limit) {
          setBrowseLimit(currentLimit);
        }
        if (capturedSessionId === reviewSessionIdRef.current) {
          setDueQueue(filteredDue);
          setDueBatchHasMore(batchCapped && filteredDue.length > 0);
          setNextBatchError(null);
        }
        if (nextCounts && loadStartSeq >= countsSeqRef.current) {
          countsSeqRef.current = loadStartSeq;
          setQueueCounts(nextCounts);
        }
        if (!isLoadMore && submittingSessionRef.current !== reviewSessionIdRef.current) {
          setIsRevealed(false);
        }
        return true;
      } catch (err) {
        if (!unmountedRef.current && loadStartSeq === latestLoadSeqRef.current) {
          setErrorMessage(formatActionErrorVi(err, 'Chưa tải được thẻ. Hãy thử lại.'));
          setScanFailed(true);
        }
        return false;
      } finally {
        finishLoad(loadStartSeq);
      }
    },
    [filterSavedSinceLoadStart, finishLoad, writeStore],
  );

  const loadNextDueBatch = useCallback(
    async (deckFilter: string | null) => {
      const loadStartSeq = ++timelineSeqRef.current;
      latestLoadSeqRef.current = loadStartSeq;
      const capturedSessionId = reviewSessionIdRef.current;
      setIsLoadingNextBatch(true);
      setNextBatchError(null);
      setErrorMessage(null);
      try {
        const countsPromise =
          typeof ashApi.srsGetQueueCounts === 'function'
            ? ashApi.srsGetQueueCounts()
            : Promise.resolve(null);
        const [rawNextDue, nextCounts] = await Promise.all([
          ashApi.flashcardGetDueQueue(deckFilter, DUE_QUEUE_BATCH_SIZE),
          countsPromise,
        ]);
        if (
          unmountedRef.current ||
          loadStartSeq !== latestLoadSeqRef.current ||
          capturedSessionId !== reviewSessionIdRef.current
        ) {
          return;
        }
        const filteredDue = filterSavedSinceLoadStart(rawNextDue, loadStartSeq);
        lastAppliedDueLoadSeqRef.current = loadStartSeq;
        setDueQueue(filteredDue);
        setDueBatchHasMore(rawNextDue.length >= DUE_QUEUE_BATCH_SIZE && filteredDue.length > 0);
        setIsRevealed(false);
        if (nextCounts && loadStartSeq >= countsSeqRef.current) {
          countsSeqRef.current = loadStartSeq;
          setQueueCounts(nextCounts);
        }
      } catch (err) {
        if (
          !unmountedRef.current &&
          loadStartSeq === latestLoadSeqRef.current &&
          capturedSessionId === reviewSessionIdRef.current
        ) {
          const msg = formatActionErrorVi(err, 'Chưa tải được thẻ đến hạn tiếp theo. Hãy thử lại.');
          setNextBatchError(msg);
          setErrorMessage(msg);
        }
      } finally {
        finishLoad(loadStartSeq);
      }
    },
    [filterSavedSinceLoadStart, finishLoad],
  );

  useEffect(() => {
    void loadWorkspaceData(browseRequest.deckId, BROWSE_PAGE_SIZE, browseRequest.targetCardId);
  }, [browseRequest, loadWorkspaceData]);

  // Đang tìm hoặc lọc thì đọc tiếp từng trang đến hết kho. Bỏ lọc, đổi bộ, xóa thẻ
  // hay tải lại đều bỏ trang đang chờ.
  const filtering = statusFilter !== 'all' || foldVietnameseSearch(searchQuery) !== '';
  const scanning = mode === 'browse' && filtering && hasMoreCards && !scanFailed;
  const canScan = scanning && !isLoading && !isLoadingMore && deleteProgress === null;
  useEffect(() => {
    if (!canScan) return;
    let current = true;
    // Đọc lùi một thẻ. Không gặp lại thẻ cuối nghĩa là kho vừa đổi, đọc lại để không sót.
    const last = cards.at(-1);
    void ashApi.flashcardListCards(selectedDeckId, LIST_READ_MAX, Math.max(0, cards.length - 1))
      .then((page) => {
        if (!current) return;
        const known = new Set(cards.map((c) => c.id));
        const fresh = page.filter((c) => !known.has(c.id));
        if (last && (page[0]?.id !== last.id || fresh.length !== page.length - 1)) {
          void loadWorkspaceData(selectedDeckId, cards.length, null, true);
          return;
        }
        setCards((prev) => [...prev, ...fresh]);
        setHasMoreCards(page.length === LIST_READ_MAX);
      })
      .catch((err) => {
        if (!current) return;
        setErrorMessage(formatActionErrorVi(err, 'Chưa tìm hết kho thẻ. Hãy thử lại.'));
        setScanFailed(true);
      });
    return () => {
      current = false;
    };
  }, [canScan, cards.length, selectedDeckId, loadWorkspaceData]);

  useEffect(() => {
    if (
      mode === 'review' &&
      !isLoading &&
      !isLoadingNextBatch &&
      !nextBatchError &&
      dueQueue.length === 0 &&
      dueBatchHasMore
    ) {
      void loadNextDueBatch(selectedDeckId);
    }
  }, [
    mode,
    isLoading,
    isLoadingNextBatch,
    nextBatchError,
    dueQueue.length,
    dueBatchHasMore,
    selectedDeckId,
    loadNextDueBatch,
  ]);

  useEffect(() => {
    if (mode !== 'browse' || !focusedCardId || typeof document === 'undefined') {
      return;
    }
    const el = document.querySelector('[data-focused-card="true"]');
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [mode, focusedCardId, isLoading]);

  const refreshCountsSilently = useCallback(() => {
    if (typeof ashApi.srsGetQueueCounts !== 'function') {
      return;
    }
    const countsReqSeq = ++timelineSeqRef.current;
    void Promise.resolve(ashApi.srsGetQueueCounts())
      .then((counts) => {
        if (unmountedRef.current || !counts || countsReqSeq < countsSeqRef.current) {
          return;
        }
        countsSeqRef.current = countsReqSeq;
        setQueueCounts(counts);
      })
      .catch(() => {});
  }, []);

  const handleSubmitReview = useCallback(
    async (cardId: string, rating: SrsRatingCode): Promise<boolean> => {
      const capturedSessionId = reviewSessionIdRef.current;
      if (
        submittingSessionRef.current === capturedSessionId ||
        inFlightReviewCardIdsRef.current.has(cardId)
      ) {
        return false;
      }
      const fromSwipe = swipeCommittingRef.current;
      submittingSessionRef.current = capturedSessionId;
      inFlightReviewCardIdsRef.current.add(cardId);
      setSubmittingRating(rating);
      setErrorMessage(null);
      setReviewFeedback({ kind: 'saving' });
      const startedAt = performance.now();
      const elapsedMs = clampActiveFocusMs(focusStopwatch.getActiveFocusMs());
      const idempotencyKey = makeReviewIdempotencyKey(cardId, ++reviewIdemSeqRef.current);

      try {
        const outcome = await writeStore(() => ashApi.flashcardReviewCard(
          cardId,
          rating,
          idempotencyKey,
          elapsedMs,
        ));
        const saveFinishSeq = ++timelineSeqRef.current;
        lastSavedSeqByCardRef.current.set(cardId, saveFinishSeq);
        inFlightReviewCardIdsRef.current.delete(cardId);
        if (unmountedRef.current) {
          return true;
        }
        onDataChanged?.();
        if (!fromSwipe) {
          await screenPause(startedAt);
          if (unmountedRef.current) return true;
        }
        refreshCountsSilently();

        const sameSession = reviewSessionIdRef.current === capturedSessionId;
        if (!sameSession) {
          // Đã đổi bộ thẻ/phiên trong lúc lưu: không làm bẩn thống kê, trạng thái hay lật thẻ phiên mới.
          // Nếu phiên mới vừa tải lại cùng bộ thẻ trước khi lưu xong, vẫn loại thẻ đã lưu khỏi hàng đợi cũ.
          if (lastAppliedDueLoadSeqRef.current < saveFinishSeq) {
            setDueQueue((prev) =>
              prev.some((item) => item.card.id === cardId)
                ? prev.filter((item) => item.card.id !== cardId)
                : prev,
            );
          }
          return true;
        }

        setSessionStats((prev) => recordSessionReview(prev, cardId, rating, outcome));
        setReviewFeedback({
          kind: 'saved',
          text: describeFlashcardReviewSaved(outcome, rating, false),
          compactText: describeFlashcardReviewSaved(outcome, rating, true),
        });
        countsSeqRef.current = Math.max(countsSeqRef.current, saveFinishSeq);
        setQueueCounts((prev) =>
          prev
            ? {
                ...prev,
                flashcardDueCount: Math.max(0, prev.flashcardDueCount - 1),
                totalDueCount: Math.max(0, prev.totalDueCount - 1),
              }
            : prev,
        );

        if (fromSwipe && !prefersReducedMotion()) {
          const remainingMs = SWIPE_COMMIT_ANIMATION_MS - (performance.now() - startedAt);
          if (remainingMs > 0) {
            // Hết giờ hay bị hủy đều phải kết thúc lời hứa, nếu không lượt lưu treo mãi.
            await new Promise<void>((resolve) => {
              const finish = () => {
                clearTimeout(timer);
                finishSwipeExitRef.current = null;
                resolve();
              };
              const timer = setTimeout(finish, remainingMs);
              finishSwipeExitRef.current = finish;
            });
          }
        }
        if (unmountedRef.current || reviewSessionIdRef.current !== capturedSessionId) {
          return true;
        }
        pendingFocusRef.current ??= 'lost';
        setDueQueue((prev) => prev.filter((item) => item.card.id !== cardId));
        setIsRevealed(false);
        return true;
      } catch (err) {
        inFlightReviewCardIdsRef.current.delete(cardId);
        if (!unmountedRef.current && reviewSessionIdRef.current === capturedSessionId) {
          pendingFocusRef.current = null;
          setReviewFeedback(null);
          setErrorMessage(formatActionErrorVi(err, 'Chưa lưu được mức nhớ. Hãy chấm lại thẻ này.'));
        }
        return false;
      } finally {
        if (submittingSessionRef.current === capturedSessionId) {
          submittingSessionRef.current = null;
        }
        if (!unmountedRef.current && reviewSessionIdRef.current === capturedSessionId) {
          setSubmittingRating(null);
        }
      }
    },
    [focusStopwatch, onDataChanged, refreshCountsSilently, writeStore],
  );

  // Chuyển focus sau khi chấm: tới nút lật của thẻ kế (thẻ ảnh còn đang tải thì tới câu hỏi),
  // hoặc tiêu đề tổng kết khi hết hàng. Chạy trước khi lớp Back của màn ôn trả tiêu điểm về chỗ mở màn.
  useLayoutEffect(() => {
    if (
      !pendingFocusRef.current ||
      mode !== 'review' ||
      isLoading ||
      isLoadingNextBatch ||
      isReviewBusy ||
      isRevealed
    ) {
      return;
    }
    if (dueQueue.length === 0 && (dueBatchHasMore || nextBatchError)) {
      return;
    }
    const reason = pendingFocusRef.current;
    pendingFocusRef.current = null;
    if (
      typeof document === 'undefined' ||
      isModalOpen ||
      document.querySelector('dialog[open]') !== null
    ) {
      return;
    }
    if (!focusLost() && !(reason === 'review' && isFocusInsideReviewOrBody(document.activeElement))) {
      return;
    }
    if (activeReviewItem) {
      if (isDesktop && !linked && !imageActive && desktopRevealBtnRef.current) {
        desktopRevealBtnRef.current.focus({ preventScroll: true });
      } else {
        (swipeSection.current ?? pageRef.current)?.querySelector<HTMLElement>(
          '.swipe-reveal-btn, .oc-review h2, .chart-panel .ash-btn',
        )?.focus({ preventScroll: true });
      }
    } else if (summaryHeadingRef.current) {
      summaryHeadingRef.current.focus({ preventScroll: true });
    }
  }, [
    activeReviewItem,
    dueBatchHasMore,
    dueQueue.length,
    imageActive,
    isDesktop,
    isFocusInsideReviewOrBody,
    isLoading,
    isLoadingNextBatch,
    isModalOpen,
    isRevealed,
    isReviewBusy,
    linked,
    mode,
    nextBatchError,
    sessionStats.reviewTurns,
  ]);

  useEffect(() => {
    const onCompositionStart = () => {
      windowComposingRef.current = true;
    };
    const onCompositionEnd = () => {
      windowComposingRef.current = false;
    };
    window.addEventListener('compositionstart', onCompositionStart);
    window.addEventListener('compositionend', onCompositionEnd);
    return () => {
      window.removeEventListener('compositionstart', onCompositionStart);
      window.removeEventListener('compositionend', onCompositionEnd);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.repeat ||
        isModalOpen ||
        mode !== 'review' ||
        !activeReviewItem ||
        stationId(activeReviewItem.card.sourceRef) ||
        isImage(activeReviewItem.card.sourceRef) ||
        isReviewBusy ||
        submittingSessionRef.current === reviewSessionIdRef.current ||
        swipeCommittingRef.current
      ) {
        return;
      }
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      if (
        typeof document !== 'undefined' &&
        (document.querySelector('dialog[open]') !== null ||
          activeEl?.closest?.('dialog[open]') != null)
      ) {
        return;
      }
      const composing = windowComposingRef.current || inputComposingRef.current;

      if (!activeEl?.closest('button, a') && isSingleKeyShortcut(e, ' ', activeEl, composing)) {
        e.preventDefault();
        setIsRevealed((prev) => !prev);
        return;
      }

      if (isRevealed && (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')) {
        if (isSingleKeyShortcut(e, e.key, activeEl, composing)) {
          e.preventDefault();
          markKeyboardRateIfFocused();
          const ratingCode = Number.parseInt(e.key, 10) as SrsRatingCode;
          void handleSubmitReview(activeReviewItem.card.id, ratingCode);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeReviewItem, handleSubmitReview, isModalOpen, isRevealed, isReviewBusy, markKeyboardRateIfFocused, mode]);

  const openDeckForm = (deck: FlashcardDeckRecord | null) => {
    clearDeckSave();
    setConfirmDeleteDeckId(null);
    setDeckForm(deck ?? 'create');
    setDeckNameInput(deck?.name ?? '');
    setDeckDescInput(deck?.description ?? '');
    setDeckColorInput(deck?.colorToken ?? 'teal');
    setErrorMessage(null);
  };

  const handleSaveDeck = async () => {
    if (!deckForm || deckSaveRef.current) return;
    const trimmedName = deckNameInput.trim();
    if (!trimmedName) {
      setErrorMessage('Vui lòng nhập tên bộ thẻ.');
      return;
    }
    const save = { deckId: originalDeck?.id, edited: false };
    deckSaveRef.current = save;
    setIsSavingDeck(true);
    setErrorMessage(null);
    try {
      const trimmedDesc = deckDescInput.trim() || null;
      const saved = await writeStore(() => originalDeck
        ? ashApi.flashcardUpdateDeck(originalDeck.id, trimmedName, trimmedDesc, deckColorInput, originalDeck.sortOrder)
        : ashApi.flashcardCreateDeck(trimmedName, trimmedDesc, deckColorInput));
      if (unmountedRef.current) return;
      setDecks(prev => originalDeck
        ? prev.map(deck => deck.id === saved.id ? saved : deck)
        : [...prev, saved]);
      if (deckSaveRef.current === save) {
        // Nếu đang gõ tiếp, lần lưu sau phải sửa đúng bộ vừa tạo.
        setDeckForm(save.edited ? saved : null);
      }
    } catch (err) {
      if (!unmountedRef.current && deckSaveRef.current === save) {
        setErrorMessage(formatActionErrorVi(err, 'Chưa lưu được bộ thẻ. Hãy thử lại.'));
      }
    } finally {
      if (!unmountedRef.current && deckSaveRef.current === save) clearDeckSave();
    }
  };

  const handleDeleteSelectedDeck = async () => {
    if (!selectedDeck || selectedDeck.isDefault) {
      return;
    }
    setErrorMessage(null);
    try {
      await writeStore(() => ashApi.flashcardDeleteDeck(selectedDeck.id));
      if (unmountedRef.current) {
        return;
      }
      setDecks((prev) => prev.filter((d) => d.id !== selectedDeck.id));
      restoreFocus.current = 'decks';
      setConfirmDeleteDeckId(null);
      setBrowseLimit(BROWSE_PAGE_SIZE);
      setHasMoreCards(false);
      beginNewReviewSession();
      setBrowseRequest({ deckId: null, targetCardId: null });
      if (deckSaveRef.current?.deckId === selectedDeck.id) clearDeckSave();
      setDeckForm(current => current !== 'create' && current?.id === selectedDeck.id ? null : current);
      onDataChanged?.();
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(formatActionErrorVi(err, 'Chưa xóa được bộ thẻ. Hãy thử lại.'));
      }
    }
  };

  const handleToggleSuspendCard = async (card: FlashcardRecord) => {
    setErrorMessage(null);
    try {
      const updatedSrs = await writeStore(() => ashApi.flashcardSetSuspended(card.id, !card.isSuspended));
      if (unmountedRef.current) {
        return;
      }
      setCards((prev) =>
        prev.map((c) =>
          c.id === card.id ? { ...c, isSuspended: updatedSrs.isSuspended } : c,
        ),
      );
      setDueQueue((prev) =>
        updatedSrs.isSuspended ? prev.filter((item) => item.card.id !== card.id) : prev,
      );
      setQueueCounts((prev) =>
        prev
          ? {
              ...prev,
              flashcardSuspendedCount:
                prev.flashcardSuspendedCount !== undefined
                  ? Math.max(0, prev.flashcardSuspendedCount + (updatedSrs.isSuspended ? 1 : -1))
                  : undefined,
              suspendedCount: Math.max(
                0,
                prev.suspendedCount + (updatedSrs.isSuspended ? 1 : -1),
              ),
            }
          : prev,
      );
      refreshCountsSilently();
      onDataChanged?.();
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(formatActionErrorVi(err, 'Chưa đổi được trạng thái thẻ. Hãy thử lại.'));
      }
    }
  };

  const dropDeletedCards = (ids: ReadonlySet<string>) => {
    const perDeck = new Map<string, number>();
    for (const card of cards) {
      if (ids.has(card.id)) perDeck.set(card.deckId, (perDeck.get(card.deckId) ?? 0) + 1);
    }
    setCards((prev) => prev.filter((c) => !ids.has(c.id)));
    setDueQueue((prev) => prev.filter((item) => !ids.has(item.card.id)));
    setDecks((prev) => prev.map((d) => perDeck.has(d.id)
      ? { ...d, cardCount: Math.max(0, d.cardCount - perDeck.get(d.id)!) }
      : d));
    refreshCountsSilently();
  };

  const handleDeleteCard = async (cardId: string) => {
    setErrorMessage(null);
    try {
      await writeStore(() => ashApi.flashcardDeleteCard(cardId));
      deletedSeqByCardRef.current.set(cardId, ++timelineSeqRef.current);
      if (unmountedRef.current) {
        return;
      }
      const index = shownCards.findIndex((card) => card.id === cardId);
      const deletable = (card: FlashcardRecord) => card.id !== cardId && !stationId(card.sourceRef);
      const next = shownCards.slice(index + 1).find(deletable) ?? shownCards.slice(0, index).filter(deletable).pop();
      restoreFocus.current = next?.id ?? 'list';
      setConfirmDeleteCardId(null);
      dropDeletedCards(new Set([cardId]));
      if (focusedCardId === cardId) {
        setFocusedCardId(null);
      }
      onDataChanged?.();
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(formatActionErrorVi(err, 'Chưa xóa được thẻ. Hãy thử lại.'));
      }
    }
  };

  // Xóa lần lượt đúng các thẻ đã xác nhận. Thẻ lỗi vẫn còn, các thẻ sau vẫn xóa tiếp.
  const handleDeleteCards = async (ids: string[]): Promise<ReadonlySet<string>> => {
    const deleted = new Set<string>();
    if (bulkDeletingRef.current) {
      return deleted;
    }
    bulkDeletingRef.current = true;
    const request = browseRequestRef.current;
    let reason = '';
    setErrorMessage(null);
    for (const [done, id] of ids.entries()) {
      if (!unmountedRef.current) setDeleteProgress({ done, total: ids.length });
      try {
        await writeStore(() => ashApi.flashcardDeleteCard(id));
        deletedSeqByCardRef.current.set(id, ++timelineSeqRef.current);
        deleted.add(id);
      } catch (err) {
        if (err instanceof StoreChangedError) {
          reason = err.message;
          break;
        }
        reason ||= formatActionErrorVi(err, 'Hãy thử lại.');
      }
    }
    if (deleted.size > 0) onDataChanged?.();
    if (unmountedRef.current) {
      return deleted;
    }
    if (deleted.size > 0) {
      // Còn trang chưa tải thì nạp bù trước, để danh sách không trống trong khi kho vẫn còn thẻ.
      const refilled = hasMoreCards && browseRequestRef.current === request &&
        await loadWorkspaceData(request.deckId, Math.max(browseLimit, cards.length), null, true);
      if (!refilled) dropDeletedCards(deleted);
    }
    if (reason) {
      setErrorMessage(
        `Đã xóa ${deleted.size}/${ids.length} thẻ. Còn ${ids.length - deleted.size} thẻ chưa xóa được: ${reason}`,
      );
    }
    bulkDeletingRef.current = false;
    setDeleteProgress(null);
    return deleted;
  };

  const filteredCards = useMemo(() => {
    const queryFolded = foldVietnameseSearch(searchQuery);
    return cards.filter((card) => {
      if (statusFilter === 'active' && card.isSuspended) {
        return false;
      }
      if (statusFilter === 'suspended' && !card.isSuspended) {
        return false;
      }
      if (!queryFolded) {
        return true;
      }
      return foldedCardText(card).includes(queryFolded);
    });
  }, [cards, searchQuery, statusFilter]);
  const shownCards = useMemo(() => filteredCards.slice(0, browseLimit), [filteredCards, browseLimit]);

  const deleteVisible = !!confirmDeleteCardId && !isLoading && mode === 'browse' &&
    shownCards.some(card => card.id === confirmDeleteCardId);
  useBackLayer(deleteVisible, () => {
    restoreFocus.current = confirmDeleteCardId;
    setConfirmDeleteCardId(null);
    return 'handled';
  });
  useEffect(() => {
    if (confirmDeleteCardId && !deleteVisible) setConfirmDeleteCardId(null);
  }, [confirmDeleteCardId, deleteVisible]);

  const deckTotal = selectedDeck ? Math.max(selectedDeck.cardCount, cards.length) : totalCardsCount;
  const displayDueCount = !dueBatchHasMore
    ? dueQueue.length
    : exactBackendRemaining !== null && exactBackendRemaining >= dueQueue.length
      ? exactBackendRemaining
      : `${dueQueue.length}+`;
  const suspendedCount =
    selectedDeckId === null && queueCounts?.flashcardSuspendedCount !== undefined
      ? queueCounts.flashcardSuspendedCount
      : cards.filter((c) => c.isSuspended).length;

  const handleSelectDeck = (nextDeckId: string | null) => {
    setConfirmDeleteDeckId(null);
    setConfirmDeleteCardId(null);
    setBrowseLimit(BROWSE_PAGE_SIZE);
    setHasMoreCards(false);
    if (nextDeckId !== selectedDeckId) {
      beginNewReviewSession();
    }
    setBrowseRequest({ deckId: nextDeckId, targetCardId: null });
  };

  const manageCard = mobileReview && activeReviewItem && (
    <button type="button" className="ash-btn min-h-touch review-manage"
      data-variant="ghost" data-size="sm"
      disabled={isReviewBusy}
      onClick={() => {
        const id = activeReviewItem.card.id;
        setSearchQuery('');
        setStatusFilter('all');
        setFocusedCardId(id);
        setMode('browse');
        if (!cards.slice(0, browseLimit).some(card => card.id === id)) void loadWorkspaceData(selectedDeckId, browseLimit, id);
      }}>
      <Edit3 size={16} aria-hidden="true" /> Quản lý thẻ này
    </button>
  );

  const changeFilter = (query: string, status: CardStatusFilter) => {
    setSearchQuery(query);
    setStatusFilter(status);
    if (scanFailed) {
      setErrorMessage(null);
      setScanFailed(false);
    }
  };

  const scanStatus = scanning ? (
    <InlineStatus busy={true} busyLabel="Đang tìm trong kho thẻ…" testId="flashcards-scanning" />
  ) : filtering && hasMoreCards ? (
    <div className="fc-card-muted flex flex-wrap items-center justify-center gap-3 rounded-xl border p-3 text-body">
      <span>Chưa tìm hết kho thẻ.</span>
      <button
        type="button"
        className="ash-btn min-h-touch"
        data-variant="secondary"
        data-size="sm"
        onClick={() => {
          setErrorMessage(null);
          setScanFailed(false);
        }}
      >
        Tìm tiếp
      </button>
    </div>
  ) : null;

  const emptyList = scanStatus ?? (
    <div className="fc-card-muted rounded-xl border p-8 text-center text-body">
      <p>Không tìm thấy thẻ nào khớp bộ lọc hiện tại.</p>
      {(statusFilter !== 'all' || searchQuery) && (
        <button
          type="button"
          className="ash-btn min-h-touch mt-3"
          data-variant="secondary"
          data-size="sm"
          onClick={() => changeFilter('', 'all')}
        >
          Xóa bộ lọc
        </button>
      )}
    </div>
  );

  const renderCardActions = (card: FlashcardRecord, summary: string) => (
    <>
      {card.sourceQuestionId !== null && onJumpToQuestion && (
        <button
          type="button"
          onClick={() => onJumpToQuestion(card.sourceQuestionId!)}
          className="ash-btn min-h-touch"
          data-variant="ghost"
          data-size="sm"
        >
          <ExternalLink size={12} aria-hidden="true" />
          <span>Mở câu hỏi nguồn</span>
        </button>
      )}
      {card.bookId !== null && card.pageIndex !== null && onJumpToLibrary && (
        <button
          type="button"
          onClick={() =>
            onJumpToLibrary(
              card.bookId!,
              card.pageIndex!,
              card.sourceHighlightId,
            )
          }
          className="ash-btn min-h-touch"
          data-variant="ghost"
          data-size="sm"
        >
          <BookOpen size={12} aria-hidden="true" />
          <span>Mở trang PDF nguồn</span>
        </button>
      )}
      {stationId(card.sourceRef) ? (
        <button
          type="button"
          className="ash-btn min-h-touch"
          data-variant="ghost"
          data-size="sm"
          onClick={() => onOpenStation?.(stationId(card.sourceRef)!)}
        >
          Mở trạm
        </button>
      ) : <>
      <button
        type="button"
        ref={focusTarget('edit:' + card.id)}
        aria-label={`Sửa thẻ: ${summary}`}
        onClick={() => {
          // Lưu xong danh sách tải lại, vẫn trở về đúng dòng vừa sửa.
          if (compact) setFocusedCardId(card.id);
          if (isImage(card.sourceRef)) { setImageEdit(card.id); return; }
          setEditingCard(card);
          setIsEditorOpen(true);
        }}
        className="ash-btn min-h-touch"
        data-variant="ghost"
        data-size="sm"
      >
        <Edit3 size={12} aria-hidden="true" />
        <span>Sửa</span>
      </button>
      <button
        type="button"
        aria-label={`${card.isSuspended ? 'Kích hoạt lại' : 'Tạm hoãn'} thẻ: ${summary}`}
        onClick={() => void handleToggleSuspendCard(card)}
        className="ash-btn min-h-touch"
        data-variant="ghost"
        data-size="sm"
      >
        {card.isSuspended ? (
          <>
            <PlayCircle size={12} aria-hidden="true" />
            <span>Kích hoạt lại</span>
          </>
        ) : (
          <>
            <PauseCircle size={12} aria-hidden="true" />
            <span>Tạm hoãn</span>
          </>
        )}
      </button>
      </>}
    </>
  );

  const loadMoreRow = (filteredCards.length > browseLimit || (hasMoreCards && !filtering)) && (
    <div className="fc-card-secondary flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-label">
      <span className="num">
        Đang hiển thị {shownCards.length}
        {filtering && !scanStatus && filteredCards.length < deckTotal ? ` / ${filteredCards.length}` : ''} thẻ
      </span>
      <button
        type="button"
        disabled={isLoadingMore || deleteProgress !== null}
        {...busyButtonProps(showLoadMoreBusy)}
        onClick={() => {
          const nextLimit = browseLimit + BROWSE_PAGE_SIZE;
          setBrowseLimit(nextLimit);
          if (!filtering && hasMoreCards && cards.length < nextLimit) {
            void loadWorkspaceData(selectedDeckId, nextLimit, null, true);
          }
        }}
        className="ash-btn min-h-touch"
        data-variant="secondary"
        data-size="sm"
      >
        <span>{isLoadingMore ? 'Đang tải...' : 'Tải thêm thẻ'}</span>
      </button>
    </div>
  );

  return (
    <div ref={pageRef} className={mobileReview ? 'flashcards-page mobile-review' : 'flashcards-page mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 pb-24 md:p-6 md:pb-8'}
      onLoadCapture={imageActive && activeReviewItem ? event => {
        // Phím của thẻ ảnh chỉ có hiệu lực sau khi tải xong từng mặt.
        const review = event.target instanceof HTMLImageElement && event.target.closest<HTMLElement>('.oc-review');
        if (review) setReviewShortcuts(review, shortcuts);
      } : undefined}>
      {mobileReview && (
        <div className="review-exit">
          <button
            type="button"
            className="ash-btn min-h-touch"
            data-variant="ghost"
            data-size="sm"
            disabled={isReviewBusy}
            onClick={() => setMode('browse')}
          >
            Về kho thẻ
          </button>
          {reviewProgress && (
            <span className="num text-label font-medium" data-testid="flashcard-review-progress">
              {formatReviewProgressVi(reviewProgress)}
            </span>
          )}
        </div>
      )}
      <header
        aria-label="Thẻ ghi nhớ và quản lý bộ thẻ"
        className="flashcards-header flex flex-col gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1>Thẻ ghi nhớ</h1>
            <div
              className={`fc-text-secondary flex flex-wrap items-center gap-3 text-body num ${totalCardsCount === 0 ? 'hidden' : ''}`}
            >
              <span>Tạm hoãn: {suspendedCount}</span>
            </div>
          </div>

          <div className={`flashcards-modes flex flex-wrap items-center gap-2 ${totalCardsCount === 0 ? 'hidden' : ''}`}>
            <RadioGroup aria-label="Chế độ thẻ" className="ash-seg-group flashcards-mode-switch">
              <Radio
                checked={mode === 'review'}
                onClick={() => {
                  setConfirmDeleteCardId(null);
                  setMode('review');
                }}
                className="ash-seg min-h-touch"
              >
                <span>Ôn tập ({displayDueCount})</span>
              </Radio>
              <Radio
                checked={mode === 'browse'}
                onClick={() => {
                  setConfirmDeleteCardId(null);
                  setMode('browse');
                }}
                className="ash-seg min-h-touch"
              >
                <span>Quản lý thẻ ({deckTotal})</span>
              </Radio>
            </RadioGroup>
            <button
              type="button"
              onClick={() => {
                setEditingCard(null);
                setIsEditorOpen(true);
              }}
              className="ash-btn min-h-touch"
              data-variant={mode === 'review' ? 'secondary' : 'primary'}
            >
              <Plus size={16} aria-hidden="true" />
              <span>Tạo thẻ mới</span>
            </button>
          </div>
        </div>

        <div
          className={`fc-border flex flex-wrap items-center justify-between gap-2 border-t pt-3 ${deckControlsVisible ? '' : 'hidden'}`}
        >
          <RadioGroup className="flashcards-decks ash-filter-chips" aria-label="Chọn bộ thẻ">
            <Radio
              ref={focusTarget('decks')}
              checked={selectedDeckId === null}
              disabled={deleteProgress !== null}
              onClick={() => handleSelectDeck(null)}
              className="ash-chip min-h-touch tabular-nums"
            >
              <span>Tất cả bộ thẻ</span>
            </Radio>

            {decks.map((deck) => (
              <Radio
                key={deck.id}
                checked={selectedDeckId === deck.id}
                disabled={deleteProgress !== null}
                onClick={() => handleSelectDeck(deck.id)}
                className="ash-chip min-h-touch tabular-nums"
              >
                <svg className="h-2 w-2 shrink-0" viewBox="0 0 8 8" aria-hidden="true">
                  <circle cx="4" cy="4" r="4" fill={resolveDeckColorVar(deck.colorToken)} />
                </svg>
                <span>{deck.name}</span>
                <span className="fc-text-muted num text-label">
                  {deck.cardCount}
                </span>
              </Radio>
            ))}
          </RadioGroup>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openDeckForm(null)}
              className="ash-btn min-h-touch"
              data-variant="ghost"
              data-size="sm"
            >
              <FolderPlus size={16} aria-hidden="true" />
              <span>Bộ thẻ mới</span>
            </button>

            {selectedDeck && (
              <button
                type="button"
                onClick={() => openDeckForm(selectedDeck)}
                aria-label="Sửa bộ thẻ đang chọn"
                className="ash-btn min-h-touch"
                data-variant="ghost"
                data-size="sm"
              >
                <Edit3 size={16} aria-hidden="true" />
                <span>Sửa bộ thẻ</span>
              </button>
            )}

            {selectedDeck && !selectedDeck.isDefault && (
              deleteDeckVisible ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Xác nhận xóa bộ thẻ"
                    disabled={deleteProgress !== null}
                    onClick={() => void handleDeleteSelectedDeck()}
                    className="ash-btn min-h-touch"
                    data-variant="danger"
                    data-size="sm"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    <span>Xác nhận xóa</span>
                  </button>
                  <button
                    type="button"
                    autoFocus
                    aria-label="Hủy xóa bộ thẻ"
                    onClick={() => {
                      restoreFocus.current = 'deck';
                      setConfirmDeleteDeckId(null);
                    }}
                    className="ash-btn min-h-touch"
                    data-variant="ghost"
                    data-size="sm"
                  >
                    <span>Hủy</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteDeckId(selectedDeck.id)}
                  ref={focusTarget('deck')}
                  aria-label="Xóa bộ thẻ đang chọn"
                  disabled={deleteProgress !== null}
                  className="ash-btn min-h-touch"
                  data-variant="ghost"
                  data-size="sm"
                >
                  <Trash2 size={16} aria-hidden="true" />
                  <span>Xóa bộ thẻ</span>
                </button>
              )
            )}
          </div>
        </div>

        {deckForm !== null && (
          <div
            className="fc-deck-form flex flex-wrap items-end gap-3 rounded-lg border p-3"
            onChange={() => { if (deckSaveRef.current) deckSaveRef.current.edited = true; }}
          >
            <label className="flex min-w-[180px] flex-1 flex-col gap-1 text-label">
              <span className="fc-text-secondary">Tên bộ thẻ</span>
              <input
                type="text"
                aria-label="Tên bộ thẻ"
                value={deckNameInput}
                onChange={(e) => setDeckNameInput(e.target.value)}
                onCompositionStart={() => {
                  inputComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  inputComposingRef.current = false;
                }}
                placeholder="Ví dụ: Gây mê Sản khoa"
                className="field-input min-h-touch"
              />
            </label>

            <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-label">
              <span className="fc-text-secondary">Mô tả</span>
              <input
                type="text"
                aria-label="Mô tả bộ thẻ"
                value={deckDescInput}
                onChange={(e) => setDeckDescInput(e.target.value)}
                onCompositionStart={() => {
                  inputComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  inputComposingRef.current = false;
                }}
                placeholder="Mô tả ngắn (tùy chọn)..."
                className="field-input min-h-touch"
              />
            </label>

            <label className="flex flex-col gap-1 text-label">
              <span className="fc-text-secondary">Màu nhận diện</span>
              <select
                aria-label="Màu bộ thẻ"
                value={deckColorInput}
                onChange={(e) => setDeckColorInput(e.target.value)}
                className="field-input min-h-touch w-auto"
              >
                {DECK_COLOR_OPTIONS.map((opt) => (
                  <option key={opt.token} value={opt.token}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={closeDeckForm}
                className="ash-btn min-h-touch"
                data-variant="ghost"
                data-size="sm"
              >
                <span>Hủy</span>
              </button>
              <button
                type="button"
                disabled={isSavingDeck}
                onClick={() => void handleSaveDeck()}
                className="ash-btn min-h-touch"
                data-variant="secondary"
                data-size="sm"
              >
                <span>{deckForm === 'create' ? 'Tạo bộ thẻ' : 'Lưu bộ thẻ'}</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {errorMessage && (
        <p role="alert" className="fc-alert m-0 rounded-xl border px-4 py-3 text-label">
          {errorMessage}
        </p>
      )}

      {!isLoading && mode === 'review' && (
        <p
          role="status"
          aria-live="polite"
          data-testid="flashcard-review-status"
          data-state={reviewFeedback?.kind ?? 'idle'}
          className={
            reviewStatusText
              ? `fc-review-feedback num text-label${mobileReview ? ' is-mobile' : ''}`
              : 'sr-only'
          }
        >
          {reviewStatusText}
        </p>
      )}

      {isLoading ? (
        <InlineStatus
          busy={true}
          busyLabel="Đang tải dữ liệu thẻ ghi nhớ…"
          testId="flashcards-loading"
        />
      ) : mode === 'review' ? (
        activeReviewItem ? (
          linked ? (
            <section className="chart-panel">
              {reviewProgress && (
                <p className="fc-text-muted num m-0 pb-2 text-label" data-testid="flashcard-review-progress">
                  {formatReviewProgressVi(reviewProgress)}
                </p>
              )}
              <h2 className="panel-title">{activeReviewItem.card.front}</h2>
              <p className="my-3">{activeReviewItem.card.back}</p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className="ash-btn min-h-touch"
                  data-variant="primary"
                  onClick={() => onOpenStation?.(linked)}
                >
                  Mở trạm
                </button>
                <button
                  type="button"
                  className="ash-btn min-h-touch"
                  data-variant="ghost"
                  onClick={() => {setIsRevealed(false); setDueQueue(q => q.slice(1));}}
                >
                  Bỏ qua
                </button>
              </div>
            </section>
          ) : imageActive ? (
            <>
              {isDesktop && reviewProgress && (
                <div className="cloze-session mx-auto flex w-full items-center justify-between gap-2 pb-0">
                  <span className="num text-label font-medium" data-testid="flashcard-review-progress">
                    {formatReviewProgressVi(reviewProgress)}
                  </span>
                  <span className="fc-text-muted text-label">{activeReviewItem.card.deckName}</span>
                </div>
              )}
              <ImageReview key={activeReviewItem.card.id + ':' + activeReviewItem.card.updatedMs}
                id={activeReviewItem.card.id} version={activeReviewItem.card.updatedMs}
                front={activeReviewItem.card.front} manageCard={manageCard} review={activeReviewItem} busy={isReviewBusy} pressedRating={submittingRating}
                rate={(rating) => void handleSubmitReview(activeReviewItem.card.id, rating)}
                skip={() => { setDueQueue(prev => prev.slice(1)); setIsRevealed(false); }} />
            </>
          ) : isDesktop ? (
            <section
              aria-label="Phiên ôn tập thẻ FSRS-5"
              className="cloze-session mx-auto flex w-full flex-col gap-4"
            >
              <div className="cloze-status flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {reviewProgress && (
                    <span
                      className="fc-progress-pill num rounded-sm px-2 py-0.5 font-semibold"
                      data-testid="flashcard-review-progress"
                    >
                      {formatReviewProgressVi(reviewProgress)}
                    </span>
                  )}
                  <span className="font-semibold">{activeReviewItem.card.deckName}</span>
                  <span className="fc-text-muted num" data-testid="flashcard-card-type">
                    {describeClozeCardLabel(activeReviewItem)}
                  </span>
                  <span className="fc-text-muted">
                    {describeCardStateVi(activeReviewItem.srs.state)} ·{' '}
                    {activeReviewItem.srs.reps} lượt ôn
                  </span>
                </div>

                <div className="fc-text-muted inline-flex items-center gap-1.5 num">
                  <Clock size={12} aria-hidden="true" />
                  <span>{formatFocusTimer(focusStopwatch.activeFocusMs)}</span>
                </div>
              </div>

              <div
                key={activeReviewItem.card.id}
                role="group"
                data-card-id={activeReviewItem.card.id}
                aria-description={isRevealed ? 'Đã hiện đáp án. Chọn mức độ nhớ' : 'Nhấn Enter hoặc phím cách để lật thẻ'}
                aria-keyshortcuts="Enter Space"
                tabIndex={0}
                onClick={() => {
                  if (!isReviewBusy) setIsRevealed((prev) => !prev);
                }}
                onKeyDown={(e) => {
                  // Keep native activation of the separate source actions.
                  if (e.target !== e.currentTarget || e.defaultPrevented || e.repeat || isReviewBusy) return;
                  if (isSingleKeyShortcut(e.nativeEvent, 'Enter', e.currentTarget,
                    windowComposingRef.current || inputComposingRef.current)) {
                    e.preventDefault();
                    setIsRevealed((prev) => !prev);
                  }
                }}
                className="cloze-card fc-card-enter ash-paper-surface"
              >
                <div className="cloze-content reading-copy flex flex-col gap-4">
                  {activeReviewItem.card.cardType === 'cloze' ? (
                    <div className="fc-text-primary text-title leading-8 font-normal">
                      <ClozeContentText
                        template={
                          activeReviewItem.card.clozeTemplate ??
                          activeReviewItem.card.front
                        }
                        revealed={isRevealed}
                      />
                    </div>
                  ) : (
                    <>
                      <div className="fc-text-primary text-title leading-8 font-medium">
                        {activeReviewItem.card.front}
                      </div>
                      {isRevealed && (
                        <div className="fc-back-divider border-t pt-4 text-reading leading-7">
                          {activeReviewItem.card.back}
                        </div>
                      )}
                    </>
                  )}

                  {isRevealed && activeReviewItem.card.extraNote && (
                    <p
                      className="cloze-note"
                    >
                      {activeReviewItem.card.extraNote}
                    </p>
                  )}

                  {isRevealed && activeReviewItem.card.imageRefs.length > 0 && (
                    <div className="flex flex-wrap gap-3">
                      {activeReviewItem.card.imageRefs.map((ref) => {
                        const mediaUrl = safeBuildFlashcardMediaUrl(ref.sha256);
                        if (!mediaUrl) {
                          return null;
                        }
                        return (
                          <img
                            key={ref.sha256}
                            src={mediaUrl}
                            alt={ref.caption ?? 'Ảnh minh họa thẻ ghi nhớ'}
                            className="fc-border max-h-56 rounded-lg border object-contain"
                          />
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="cloze-footer">
                  <span role="status">
                    {isRevealed
                      ? 'Chọn mức độ nhớ để lên lịch ôn.'
                      : <>Bấm vào thẻ<span className="touch-hide-hint"> hoặc nhấn Space</span> để lật.</>}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeReviewItem.card.sourceQuestionId !== null &&
                      onJumpToQuestion && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onJumpToQuestion(activeReviewItem.card.sourceQuestionId!);
                          }}
                          className="ash-btn min-h-touch"
                          data-variant="ghost"
                          data-size="sm"
                        >
                          <ExternalLink size={12} aria-hidden="true" />
                          <span>Mở câu hỏi nguồn</span>
                        </button>
                      )}
                    {activeReviewItem.card.bookId !== null &&
                      activeReviewItem.card.pageIndex !== null &&
                      onJumpToLibrary && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onJumpToLibrary(
                              activeReviewItem.card.bookId!,
                              activeReviewItem.card.pageIndex!,
                              activeReviewItem.card.sourceHighlightId,
                            );
                          }}
                          className="ash-btn min-h-touch"
                          data-variant="ghost"
                          data-size="sm"
                        >
                          <BookOpen size={12} aria-hidden="true" />
                          <span>Mở trang PDF nguồn</span>
                        </button>
                      )}
                  </div>
                </div>
              </div>

              {!isRevealed ? (
                <button
                  ref={desktopRevealBtnRef}
                  type="button"
                  data-testid="flashcard-reveal-btn"
                  title="Hiện đáp án (Space)"
                  aria-keyshortcuts="Space"
                  disabled={isReviewBusy}
                  onClick={(event) => {
                    ratingsFocus.fromReveal(event);
                    changeScreen(() => setIsRevealed(true));
                  }}
                  className="ash-btn min-h-touch w-full justify-center"
                  data-variant="primary"
                  data-size="lg"
                >
                  <span>Hiện đáp án</span>
                  <kbd className="touch-hide-hint" aria-hidden="true">Space</kbd>
                </button>
              ) : (
                <div ref={ratingsFocus.attach} tabIndex={-1} className="fsrs-row" role="group" aria-label="Chấm mức độ nhớ FSRS-5">
                  {FSRS_RATING_META.map((item) => {
                    const intervalLabel = getIntervalLabel(
                      activeReviewItem.intervalPreviews,
                      item.rating,
                    );
                    return (
                      <button
                        key={item.rating}
                        type="button"
                        {...rateLock(item.rating)}
                        onClick={() => { if (!isReviewBusy) void handleSubmitReview(activeReviewItem.card.id, item.rating); }}
                        aria-keyshortcuts={shortcuts ? String(item.rating) : undefined}
                        title={shortcuts ? `${item.label} (${item.rating})` : item.label}
                        className="rate-btn min-h-touch"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {shortcuts && <span className="keycap touch-hide-hint" aria-hidden="true">{item.rating}</span>}
                          <span>{item.label}</span>
                        </span>
                        <span className="fc-text-muted num text-label">
                          {intervalLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              <AnswerAnnouncement card={activeReviewItem.card} revealed={isRevealed} />
            </section>
          ) : (
            <section ref={swipeSection} aria-label="Ôn thẻ FSRS-5">
              <SwipeableClozeStack
                items={dueQueue}
                manageCard={manageCard}
                isRevealed={isRevealed}
                isSubmitting={isSubmittingReview}
                pressedRating={submittingRating}
                onRevealChange={setIsRevealed}
                onCommitStateChange={handleSwipeCommitStateChange}
                onRate={handleSubmitReview}
                onJumpToQuestion={onJumpToQuestion}
                onJumpToLibrary={onJumpToLibrary}
              />
            </section>
          )
        ) : nextBatchError ? (
          <section
            aria-label="Tải tiếp hàng đợi ôn tập"
            data-testid="flashcard-next-batch-error"
            className="fc-session-summary fc-card-surface mx-auto flex w-full flex-col gap-4 rounded-xl border p-6"
          >
            <p className="fc-text-primary m-0 text-title font-semibold">
              Chưa tải được lô thẻ đến hạn tiếp theo
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void loadNextDueBatch(selectedDeckId)}
                className="ash-btn min-h-touch"
                data-variant="primary"
              >
                <span>Thử tải tiếp</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('browse')}
                className="ash-btn min-h-touch"
                data-variant="secondary"
              >
                <span>Xem kho thẻ</span>
              </button>
            </div>
          </section>
        ) : dueBatchHasMore || isLoadingNextBatch ? (
          <InlineStatus
            busy={true}
            busyLabel="Đang tải thêm thẻ đến hạn…"
            testId="flashcards-loading-more-due"
          />
        ) : totalCardsCount === 0 && sessionStats.reviewTurns === 0 ? (
          <div className="cloze-empty fc-card-surface flex flex-col items-center gap-3 rounded-xl border p-8 text-center">
            <p className="fc-text-primary m-0 text-title font-medium">
              Tạo thẻ ghi nhớ đầu tiên
            </p>
            <p className="fc-text-muted m-0 text-body">
              Ghi lại kiến thức cần nhớ. Ứng dụng sẽ sắp lịch ôn cho từng thẻ
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setEditingCard(null);
                  setIsEditorOpen(true);
                }}
                className="ash-btn min-h-touch"
                data-variant="primary"
              >
                <Plus size={16} aria-hidden="true" />
                <span>Tạo thẻ mới</span>
              </button>
            </div>
          </div>
        ) : (
          <section
            aria-label="Tổng kết phiên ôn thẻ"
            data-testid="flashcard-session-summary"
            className="fc-session-summary fc-card-surface mx-auto flex w-full flex-col gap-5 rounded-xl border p-6"
          >
            <div className="flex flex-col gap-1">
              <h2
                ref={summaryHeadingRef}
                tabIndex={-1}
                data-testid="summary-heading"
                className="fc-text-primary m-0 text-headline font-semibold"
              >
                {sessionStats.reviewTurns > 0
                  ? 'Đã ôn xong các thẻ đến hạn'
                  : 'Không có thẻ đến hạn'}
              </h2>
              <p className="fc-text-muted m-0 text-body">
                {sessionStats.reviewTurns > 0
                  ? selectedDeck
                    ? `Hoàn thành hàng đợi của bộ ${selectedDeck.name}.`
                    : 'Kết quả phiên ôn tập hiện tại.'
                  : 'Chưa có lượt chấm trong phiên này.'}
              </p>
            </div>

            <dl className="fc-summary-metrics m-0">
              <div className="fc-summary-metric fc-page-box rounded-lg border p-3">
                <dt className="fc-text-muted text-label">Số thẻ đã ôn</dt>
                <dd
                  className="fc-text-primary num m-0 pt-1 text-title font-semibold"
                  data-testid="summary-reviewed-count"
                >
                  {sessionStats.reviewedCardIds.length > 0 ? sessionStats.reviewedCardIds.length : '—'}
                </dd>
              </div>
              <div className="fc-summary-metric fc-page-box rounded-lg border p-3">
                <dt className="fc-text-muted text-label">Lại / Khó / Tốt / Dễ</dt>
                <dd
                  className="fc-text-primary num m-0 pt-1 text-body font-semibold"
                  data-testid="summary-rating-distribution"
                >
                  {sessionStats.reviewTurns > 0 ? (
                    <>
                      <span className="whitespace-nowrap">Lại {sessionStats.counts.again}</span>
                      {' · '}
                      <span className="whitespace-nowrap">Khó {sessionStats.counts.hard}</span>
                      {' · '}
                      <span className="whitespace-nowrap">Tốt {sessionStats.counts.good}</span>
                      {' · '}
                      <span className="whitespace-nowrap">Dễ {sessionStats.counts.easy}</span>
                    </>
                  ) : (
                    formatRatingDistributionVi(sessionStats)
                  )}
                </dd>
              </div>
              <div className="fc-summary-metric fc-page-box rounded-lg border p-3">
                <dt className="fc-text-muted text-label">Lần đến hạn kế tiếp</dt>
                <dd
                  className="fc-text-primary num m-0 pt-1 text-body font-semibold"
                  data-testid="summary-next-due"
                >
                  {formatSessionNextDueVi(earliestNextDue)}
                </dd>
              </div>
            </dl>

            <div className="flex flex-wrap items-center gap-2">
              {selectedDeckId !== null && (queueCounts?.flashcardDueCount ?? 0) > 0 ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleSelectDeck(null)}
                    className="ash-btn min-h-touch"
                    data-variant="primary"
                  >
                    <span>Ôn tất cả bộ thẻ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('browse')}
                    className="ash-btn min-h-touch"
                    data-variant="secondary"
                  >
                    <span>Xem kho thẻ</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setMode('browse')}
                    className="ash-btn min-h-touch"
                    data-variant="primary"
                  >
                    <span>Xem kho thẻ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCard(null);
                      setIsEditorOpen(true);
                    }}
                    className="ash-btn min-h-touch"
                    data-variant="secondary"
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>Tạo thẻ mới</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void loadWorkspaceData(selectedDeckId, browseLimit)}
                className="ash-btn min-h-touch"
                data-variant="ghost"
              >
                <span>Kiểm tra thẻ đến hạn</span>
              </button>
            </div>
          </section>
        )
      ) : (
        <section ref={focusTarget('list')} tabIndex={-1} aria-label="Danh sách thẻ ghi nhớ" className="flashcards-list flex flex-col gap-3">
          <div className="fc-card-surface flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3">
            <label className="relative flex min-w-[220px] flex-1 items-center">
              <Search
                size={16}
                className="fc-search-icon"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                aria-label="Tìm kiếm thẻ ghi nhớ"
                value={searchQuery}
                onChange={(e) => changeFilter(e.target.value, statusFilter)}
                onCompositionStart={() => {
                  inputComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  inputComposingRef.current = false;
                }}
                placeholder="Tìm nội dung thẻ, ghi chú"
                className="field-input min-h-touch pl-9"
              />
            </label>

            <RadioGroup className="ash-filter-chips" aria-label="Lọc trạng thái thẻ">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'active', label: 'Đang học' },
                  { id: 'suspended', label: 'Tạm hoãn' },
                ] as const
              ).map((opt) => (
                <Radio
                  key={opt.id}
                  checked={statusFilter === opt.id}
                  onClick={() => changeFilter(searchQuery, opt.id)}
                  className="ash-chip min-h-touch"
                >
                  <span>{opt.label}</span>
                </Radio>
              ))}
            </RadioGroup>

            {isDesktop && !android && (
              <button
                type="button"
                aria-pressed={compactList}
                disabled={deleteProgress !== null}
                title="Mỗi thẻ một dòng"
                onClick={() => {
                  setConfirmDeleteCardId(null);
                  setCompactList(!compactList);
                  storeCompactList(!compactList);
                }}
                className="ash-btn min-h-touch"
                data-variant="secondary"
              >
                Gọn
              </button>
            )}
          </div>

          {compact ? (
            <>
              <CompactCardList
                key={`${selectedDeckId}|${statusFilter}|${searchQuery}`}
                cards={shownCards}
                showDeck={decks.length > 1}
                focusedCardId={focusedCardId}
                fallbackFocusRef={searchInputRef}
                deleteProgress={deleteProgress}
                onDelete={handleDeleteCards}
                onSelectionChange={() => setFocusedCardId(null)}
                renderActions={(card) => renderCardActions(card, cardSummary(card.front, cards.indexOf(card)))}
              >
                {emptyList}
              </CompactCardList>
              {shownCards.length > 0 && scanStatus}
              {shownCards.length > 0 && loadMoreRow}
            </>
          ) : shownCards.length === 0 ? emptyList : (
            <div className="flex flex-col gap-3">
              {shownCards.map((card, index) => {
                const isFocused = focusedCardId === card.id;
                const isImageCard = isImage(card.sourceRef);
                const summary = cardSummary(card.front, index);
                return (
                  <article
                    key={card.id}
                    aria-label={summary}
                    data-focused-card={isFocused ? 'true' : undefined}
                    className={`fc-card-surface flex flex-col gap-3 rounded-xl border p-4${isFocused ? ' is-focused' : ''}`}
                  >
                    <div className="flex flex-wrap items-center gap-2 text-label">
                      {decks.length > 1 && (
                        <span className="fc-deck-badge rounded-sm px-2 py-0.5 font-medium">
                          {card.deckName}
                        </span>
                      )}
                      <span className="fc-text-muted">{cardTypeLabel(card)}</span>
                      {card.isSuspended && (
                        <span className="fc-suspended-badge rounded-sm px-2 py-0.5 font-medium">
                          Đang tạm hoãn
                        </span>
                      )}
                    </div>

                    <div className="reading-copy flex flex-col gap-2 text-reading">
                      {isImageCard ? (
                        <div className="flex items-center gap-3">
                          <OcclusionThumbnail card={card} />
                          <div className="fc-text-primary min-w-0 line-clamp-2 font-medium">
                            {card.front}
                          </div>
                        </div>
                      ) : card.cardType === 'cloze' ? (
                        <div className="fc-text-primary line-clamp-2">
                          <ClozeContentText
                            template={card.clozeTemplate ?? card.front}
                            revealed={true}
                          />
                        </div>
                      ) : (
                        <>
                          <div className="fc-text-primary line-clamp-2 font-medium">
                            {card.front}
                          </div>
                          <div className="fc-text-secondary line-clamp-2">{card.back}</div>
                        </>
                      )}

                      {!isImageCard && card.extraNote && (
                        <p className="fc-text-muted m-0 line-clamp-1 text-label">
                          {card.extraNote}
                        </p>
                      )}

                      {!isImageCard && card.imageRefs.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {card.imageRefs.map((ref) => {
                            const mediaUrl = safeBuildFlashcardMediaUrl(ref.sha256);
                            if (!mediaUrl) {
                              return null;
                            }
                            return (
                              <img
                                key={ref.sha256}
                                src={mediaUrl}
                                alt={ref.caption ?? 'Ảnh đính kèm thẻ ghi nhớ'}
                                className="fc-border h-20 rounded-lg border object-contain"
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <div className="flashcards-actions flex flex-wrap items-center gap-2">
                      {renderCardActions(card, summary)}
                      {!stationId(card.sourceRef) && (confirmDeleteCardId === card.id ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`Xác nhận xóa thẻ: ${summary}`}
                            onClick={() => void handleDeleteCard(card.id)}
                            className="ash-btn min-h-touch"
                            data-variant="danger"
                            data-size="sm"
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            <span>Xác nhận xóa</span>
                          </button>
                          <button
                            type="button"
                            autoFocus
                            aria-label={`Hủy xóa thẻ: ${summary}`}
                            onClick={() => {
                              restoreFocus.current = card.id;
                              setConfirmDeleteCardId(null);
                            }}
                            className="ash-btn min-h-touch"
                            data-variant="ghost"
                            data-size="sm"
                          >
                            <span>Hủy</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          ref={focusTarget(card.id)}
                          aria-label={`Xóa thẻ: ${summary}`}
                          onClick={() => setConfirmDeleteCardId(card.id)}
                          className="ash-btn min-h-touch"
                          data-variant="ghost"
                          data-size="sm"
                        >
                          <Trash2 size={12} aria-hidden="true" />
                          <span>Xóa</span>
                        </button>
                      ))}
                    </div>
                  </article>
                );
              })}

              {scanStatus}
              {loadMoreRow}
            </div>
          )}
        </section>
      )}

      {imageEdit && <ImageEditor id={imageEdit} close={(saved) => {
        setImageEdit(undefined);
        if (saved) {
          savedCard.current = true;
          restoreFocus.current = 'edit:' + imageEdit;
          void loadWorkspaceData(selectedDeckId, browseLimit);
          onDataChanged?.();
        }
      }} />}
      <FlashcardEditorModal
        isOpen={isEditorOpen}
        decks={decks}
        initialDeckId={selectedDeckId}
        editingCard={editingCard}
        platform={platform}
        onClose={() => {
          setIsEditorOpen(false);
          setEditingCard(null);
        }}
        onSaved={(card, isEdit) => {
          // Danh sách tải lại nên nút đã mở trình sửa có thể biến mất.
          savedCard.current = true;
          if (isEdit) restoreFocus.current = 'edit:' + card.id;
          void loadWorkspaceData(selectedDeckId, browseLimit);
          onDataChanged?.();
        }}
      />
    </div>
  );
}
