import { useBackLayer } from '../../app/backStack';
import { useDraftBack } from '../../app/ConfirmDialog';
import { viewportWidth } from '../../app/layout';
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
import {
  ashApi,
  type FlashcardDeckRecord,
  type FlashcardRecord,
  type FlashcardReviewItem,
  type SrsQueueCounts,
  type SrsRatingCode,
} from '../../lib/tauriApi';
import { clampActiveFocusMs, useFocusStopwatch } from '../workbench/useFocusStopwatch';
import { ImageReview, isImage } from '../studio/ImageReview';
import { ImageEditor } from '../studio/ImageEditor';
import { FlashcardEditorModal } from './FlashcardEditorModal';
import { OcclusionThumbnail } from './OcclusionThumbnail';
import {
  ClozeContentText,
  FSRS_RATING_META,
  getIntervalLabel,
  safeBuildFlashcardMediaUrl,
  SwipeableClozeStack,
} from './SwipeableClozeStack';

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
const MAX_AUTO_EXPAND_BROWSE_LIMIT = 10_000;

function queryIsDesktop(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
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
    '.swipe-arena + button, .oc-dock > .ash-btn[data-variant="primary"], .oc-dock > .primary-btn',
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

function cardSummary(front: string, index: number) {
  const text = front.replace(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi, '')
    .replace(/\{\{\.\.\.\}\}/g, '[…]').replace(/\s+/g, ' ').trim();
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
  const loadSeqRef = useRef<number>(0);
  const consumedCard = useRef(initialCardId ? { id: initialCardId, seq: initialCardSeq } : null);
  const submittingRef = useRef(false);
  const reviewIdemSeqRef = useRef<number>(0);
  const windowComposingRef = useRef<boolean>(false);
  const inputComposingRef = useRef<boolean>(false);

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
  const [isRevealed, setIsRevealed] = useState<boolean>(false);
  const focusRatings = useRef(false);
  const attachRatings = useCallback((group: HTMLDivElement | null) => {
    if (!group || !focusRatings.current) return;
    focusRatings.current = false;
    // Nút lật đã biến mất. Tab tiếp theo mới chọn nút đầu, tránh chấm nhầm.
    if (document.activeElement === document.body) group.focus();
  }, []);
  const [isSubmittingReview, setIsSubmittingReview] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<CardStatusFilter>('all');

  const [isEditorOpen, setIsEditorOpen] = useState<boolean>(false);
  const [editingCard, setEditingCard] = useState<FlashcardRecord | null>(null);

  const [deckForm, setDeckForm] = useState<'create' | FlashcardDeckRecord | null>(null);
  const [deckNameInput, setDeckNameInput] = useState<string>('');
  const [deckDescInput, setDeckDescInput] = useState<string>('');
  const [deckColorInput, setDeckColorInput] = useState<string>('teal');
  const [isSavingDeck, setIsSavingDeck] = useState<boolean>(false);
  const [confirmDeleteDeckId, setConfirmDeleteDeckId] = useState<string | null>(null);
  const [confirmDeleteCardId, setConfirmDeleteCardId] = useState<string | null>(null);

  const activeReviewItem = dueQueue[0] ?? null;
  const [imageEdit, setImageEdit] = useState<string>();
  const station = (source:unknown) => (source as {osce?:{itemId?:string}} | null)?.osce?.itemId;
  const linked = station(activeReviewItem?.card.sourceRef);
  const imageActive = mode === 'review' && isImage(activeReviewItem?.card.sourceRef);
  const mobileReview = !isDesktop && mode === 'review' && !!activeReviewItem && !linked && !isLoading;
  const swipeSection = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (swipeSection.current && activeReviewItem) setReviewShortcuts(swipeSection.current, shortcuts);
  }, [mobileReview, activeReviewItem, isRevealed, shortcuts]);
  useBackLayer(mobileReview, () => {
    if (!submittingRef.current) setMode('browse');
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
  useDraftBack(!!deckForm, deckNameInput !== (originalDeck?.name ?? '') ||
    deckDescInput !== (originalDeck?.description ?? '') || deckColorInput !== (originalDeck?.colorToken ?? 'teal'),
    () => setDeckForm(null), isSavingDeck);
  const restoreDelete = useRef<string | null>(null);
  const focusDelete = (id: string) => (node: HTMLButtonElement | null) => {
    if (node && restoreDelete.current === id) {
      restoreDelete.current = null;
      node.focus({ preventScroll: true });
    }
  };
  const totalCardsCount = queueCounts?.flashcardTotalCount ?? cards.length;
  const deckControlsVisible = !mobileReview && (totalCardsCount > 0 || decks.length > 1 || !!deckForm);
  const deleteDeckVisible = deckControlsVisible && !!selectedDeck && !selectedDeck.isDefault &&
    confirmDeleteDeckId === selectedDeck.id;
  useBackLayer(deleteDeckVisible, () => {
    restoreDelete.current = 'deck';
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
    };
  }, []);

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
      setBrowseRequest({ deckId: null, targetCardId: initialCardId });
      setBrowseLimit(BROWSE_PAGE_SIZE);
      setHasMoreCards(false);
      setMode('browse');
    }
  }, [initialCardId, initialCardSeq]);

  const loadWorkspaceData = useCallback(
    async (
      deckFilter: string | null,
      limit: number = BROWSE_PAGE_SIZE,
      targetCardId: string | null = null,
      isLoadMore: boolean = false,
    ) => {
      const seq = ++loadSeqRef.current;
      if (isLoadMore) {
        setIsLoadingMore(true);
      } else {
        setIsLoading(true);
      }
      setErrorMessage(null);
      try {
        const countsPromise =
          typeof ashApi.srsGetQueueCounts === 'function'
            ? ashApi.srsGetQueueCounts()
            : Promise.resolve(null);

        const [nextDecks, initialBatch, nextDue, nextCounts] = await Promise.all([
          ashApi.flashcardListDecks(),
          ashApi.flashcardListCards(deckFilter, limit + 1, 0),
          ashApi.flashcardGetDueQueue(deckFilter, 100),
          countsPromise,
        ]);

        let currentLimit = limit;
        let nextHasMore = initialBatch.length > currentLimit;
        let nextCards = nextHasMore ? initialBatch.slice(0, currentLimit) : initialBatch;

        while (
          targetCardId &&
          !nextCards.some((c) => c.id === targetCardId) &&
          nextHasMore &&
          currentLimit < MAX_AUTO_EXPAND_BROWSE_LIMIT
        ) {
          const prevCount = nextCards.length;
          currentLimit += BROWSE_PAGE_SIZE;
          const expandedBatch = await ashApi.flashcardListCards(deckFilter, currentLimit + 1, 0);
          if (unmountedRef.current || seq !== loadSeqRef.current) {
            return;
          }
          nextHasMore = expandedBatch.length > currentLimit;
          nextCards = nextHasMore ? expandedBatch.slice(0, currentLimit) : expandedBatch;
          if (nextCards.length <= prevCount) {
            nextHasMore = false;
            break;
          }
        }

        if (unmountedRef.current || seq !== loadSeqRef.current) {
          return;
        }
        setDecks(nextDecks);
        setCards(nextCards);
        setHasMoreCards(nextHasMore);
        if (currentLimit !== limit) {
          setBrowseLimit(currentLimit);
        }
        setDueQueue(nextDue);
        if (nextCounts) {
          setQueueCounts(nextCounts);
        }
        if (!isLoadMore) {
          setIsRevealed(false);
        }
      } catch (err) {
        if (!unmountedRef.current && seq === loadSeqRef.current) {
          setErrorMessage(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!unmountedRef.current && seq === loadSeqRef.current) {
          if (isLoadMore) {
            setIsLoadingMore(false);
          } else {
            setIsLoading(false);
          }
        }
      }
    },
    [],
  );

  useEffect(() => {
    void loadWorkspaceData(browseRequest.deckId, BROWSE_PAGE_SIZE, browseRequest.targetCardId);
  }, [browseRequest, loadWorkspaceData]);

  useEffect(() => {
    if (mode !== 'browse' || !focusedCardId || typeof document === 'undefined') {
      return;
    }
    const el = document.querySelector('[data-focused-card="true"]');
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' });
    }
  }, [mode, focusedCardId, cards]);

  const refreshCountsSilently = useCallback(() => {
    if (typeof ashApi.srsGetQueueCounts !== 'function') {
      return;
    }
    void Promise.resolve(ashApi.srsGetQueueCounts())
      .then((counts) => {
        if (!unmountedRef.current && counts) {
          setQueueCounts(counts);
        }
      })
      .catch(() => {});
  }, []);

  const handleSubmitReview = useCallback(
    async (cardId: string, rating: SrsRatingCode) => {
      if (submittingRef.current || isSubmittingReview) {
        return;
      }
      submittingRef.current = true;
      setIsSubmittingReview(true);
      setErrorMessage(null);
      const elapsedMs = clampActiveFocusMs(focusStopwatch.getActiveFocusMs());
      const idempotencyKey = makeReviewIdempotencyKey(cardId, ++reviewIdemSeqRef.current);

      try {
        await ashApi.flashcardReviewCard(cardId, rating, idempotencyKey, elapsedMs);
        if (unmountedRef.current) {
          return;
        }
        setDueQueue((prev) => prev.filter((item) => item.card.id !== cardId));
        setIsRevealed(false);
        refreshCountsSilently();
        onDataChanged?.();
      } catch (err) {
        if (!unmountedRef.current) {
          setErrorMessage(err instanceof Error ? err.message : String(err));
        }
      } finally {
        submittingRef.current = false;
        if (!unmountedRef.current) {
          setIsSubmittingReview(false);
        }
      }
    },
    [focusStopwatch, isSubmittingReview, refreshCountsSilently],
  );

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
      if (e.defaultPrevented || e.repeat || isModalOpen || mode !== 'review' || !activeReviewItem || station(activeReviewItem.card.sourceRef) || isImage(activeReviewItem.card.sourceRef) || isSubmittingReview) {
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
          const ratingCode = Number.parseInt(e.key, 10) as SrsRatingCode;
          void handleSubmitReview(activeReviewItem.card.id, ratingCode);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [activeReviewItem, handleSubmitReview, isModalOpen, isRevealed, isSubmittingReview, mode]);

  const handleOpenCreateDeck = () => {
    setConfirmDeleteDeckId(null);
    setDeckForm('create');
    setDeckNameInput('');
    setDeckDescInput('');
    setDeckColorInput('teal');
    setErrorMessage(null);
  };

  const handleOpenEditDeck = () => {
    if (!selectedDeck) {
      return;
    }
    setConfirmDeleteDeckId(null);
    setDeckForm(selectedDeck);
    setDeckNameInput(selectedDeck.name);
    setDeckDescInput(selectedDeck.description ?? '');
    setDeckColorInput(selectedDeck.colorToken ?? 'teal');
    setErrorMessage(null);
  };

  const handleSaveDeck = async () => {
    const trimmedName = deckNameInput.trim();
    if (!trimmedName) {
      setErrorMessage('Vui lòng nhập tên bộ thẻ.');
      return;
    }
    if (isSavingDeck) {
      return;
    }
    setIsSavingDeck(true);
    setErrorMessage(null);
    try {
      const trimmedDesc = deckDescInput.trim() || null;
      if (deckForm === 'create') {
        const created = await ashApi.flashcardCreateDeck(
          trimmedName,
          trimmedDesc,
          deckColorInput,
        );
        if (unmountedRef.current) {
          return;
        }
        setDecks((prev) => [...prev, created]);
        setDeckForm(null);
      } else if (originalDeck) {
        const updated = await ashApi.flashcardUpdateDeck(
          originalDeck.id,
          trimmedName,
          trimmedDesc,
          deckColorInput,
          originalDeck.sortOrder,
        );
        if (unmountedRef.current) {
          return;
        }
        setDecks((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
        setDeckForm(null);
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current) {
        setIsSavingDeck(false);
      }
    }
  };

  const handleDeleteSelectedDeck = async () => {
    if (!selectedDeck || selectedDeck.isDefault) {
      return;
    }
    setErrorMessage(null);
    try {
      await ashApi.flashcardDeleteDeck(selectedDeck.id);
      if (unmountedRef.current) {
        return;
      }
      setDecks((prev) => prev.filter((d) => d.id !== selectedDeck.id));
      setConfirmDeleteDeckId(null);
      setBrowseLimit(BROWSE_PAGE_SIZE);
      setHasMoreCards(false);
      setBrowseRequest({ deckId: null, targetCardId: null });
      setDeckForm(current => current !== 'create' && current?.id === selectedDeck.id ? null : current);
      onDataChanged?.();
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const handleToggleSuspendCard = async (card: FlashcardRecord) => {
    setErrorMessage(null);
    try {
      const updatedSrs = await ashApi.flashcardSetSuspended(card.id, !card.isSuspended);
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
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    setErrorMessage(null);
    try {
      await ashApi.flashcardDeleteCard(cardId);
      if (unmountedRef.current) {
        return;
      }
      setConfirmDeleteCardId(null);
      setCards((prev) => prev.filter((c) => c.id !== cardId));
      setDueQueue((prev) => prev.filter((item) => item.card.id !== cardId));
      if (focusedCardId === cardId) {
        setFocusedCardId(null);
      }
      refreshCountsSilently();
      onDataChanged?.();
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    }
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
      const haystack = foldVietnameseSearch(
        [
          card.front,
          card.back,
          card.clozeTemplate ?? '',
          card.extraNote ?? '',
          card.deckName,
          card.bookTitle ?? '',
        ].join(' '),
      );
      return haystack.includes(queryFolded);
    });
  }, [cards, searchQuery, statusFilter]);

  const deleteVisible = !!confirmDeleteCardId && !isLoading && mode === 'browse' &&
    filteredCards.some(card => card.id === confirmDeleteCardId);
  useBackLayer(deleteVisible, () => {
    restoreDelete.current = confirmDeleteCardId;
    setConfirmDeleteCardId(null);
    return 'handled';
  });
  useEffect(() => {
    if (confirmDeleteCardId && !deleteVisible) setConfirmDeleteCardId(null);
  }, [confirmDeleteCardId, deleteVisible]);

  const deckTotal = Math.max(
    selectedDeck
      ? selectedDeck.cardCount
      : (queueCounts?.flashcardTotalCount ??
          decks.reduce((sum, d) => sum + d.cardCount, 0)),
    cards.length,
  );
  const displayDueCount =
    selectedDeckId === null &&
    dueQueue.length >= 100 &&
    queueCounts &&
    queueCounts.flashcardDueCount > dueQueue.length
      ? queueCounts.flashcardDueCount
      : dueQueue.length;
  const suspendedCount =
    selectedDeckId === null && queueCounts?.flashcardSuspendedCount !== undefined
      ? queueCounts.flashcardSuspendedCount
      : cards.filter((c) => c.isSuspended).length;

  const handleSelectDeck = (nextDeckId: string | null) => {
    setConfirmDeleteDeckId(null);
    setConfirmDeleteCardId(null);
    setBrowseLimit(BROWSE_PAGE_SIZE);
    setHasMoreCards(false);
    setBrowseRequest({ deckId: nextDeckId, targetCardId: null });
  };

  const manageCard = mobileReview && activeReviewItem && (
    <button type="button" className="ghost-btn review-manage"
      disabled={isSubmittingReview}
      onClick={() => {
        const id = activeReviewItem.card.id;
        setSearchQuery('');
        setStatusFilter('all');
        setFocusedCardId(id);
        setMode('browse');
        if (!cards.some(card => card.id === id)) void loadWorkspaceData(selectedDeckId, browseLimit, id);
      }}>
      <Edit3 size={15} aria-hidden="true" /> Quản lý thẻ này
    </button>
  );

  return (
    <div className={mobileReview ? 'flashcards-page mobile-review' : 'flashcards-page mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 pb-24 md:p-6 md:pb-8'}
      onLoadCapture={imageActive && activeReviewItem ? event => {
        // Phím của thẻ ảnh chỉ có hiệu lực sau khi tải xong từng mặt.
        const review = event.target instanceof HTMLImageElement && event.target.closest<HTMLElement>('.oc-review');
        if (review) setReviewShortcuts(review, shortcuts);
      } : undefined}>
      {mobileReview && (
        <div className="review-exit">
          <button type="button" className="ghost-btn" disabled={isSubmittingReview} onClick={() => setMode('browse')}>
            Về kho thẻ
          </button>
          <span role="status">Còn {dueQueue.length} thẻ</span>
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
              className={`flex flex-wrap items-center gap-3 text-sm tabular-nums ${totalCardsCount === 0 ? 'hidden' : ''}`}
              style={{ color: 'var(--text-secondary)' }}
            >
              <span>{selectedDeck ? 'Trong bộ' : 'Tổng thẻ'}: {deckTotal}</span>
              <span>Tạm hoãn: {suspendedCount}</span>
            </div>
          </div>

          <div className={`flashcards-modes flex flex-wrap items-center gap-2 ${totalCardsCount === 0 ? 'hidden' : ''}`}>
            <div role="group" aria-label="Chế độ thẻ" className="segmented flex items-center">
              <button
                type="button"
                aria-pressed={mode === 'review'}
                onClick={() => {
                  setConfirmDeleteCardId(null);
                  setMode('review');
                }}
                className={`segmented-btn min-h-12 md:h-9 md:min-h-9 ${mode === 'review' ? 'is-active' : ''}`}
              >
                <span>Ôn tập ({displayDueCount})</span>
              </button>
              <button
                type="button"
                aria-pressed={mode === 'browse'}
                onClick={() => {
                  setConfirmDeleteCardId(null);
                  setMode('browse');
                }}
                className={`segmented-btn min-h-12 md:h-9 md:min-h-9 ${mode === 'browse' ? 'is-active' : ''}`}
              >
                <span>Quản lý thẻ ({deckTotal})</span>
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setEditingCard(null);
                setIsEditorOpen(true);
              }}
              className={mode === 'review' && activeReviewItem ? 'ghost-btn' : 'primary-btn'}
            >
              <Plus size={15} aria-hidden="true" />
              <span>Tạo thẻ mới</span>
            </button>
          </div>
        </div>

        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-t pt-3 ${deckControlsVisible ? '' : 'hidden'}`}
          style={{ borderColor: 'var(--border)' }}
        >
          <div className="flashcards-decks ash-filter-chips" role="group" aria-label="Chọn bộ thẻ">
            <button
              type="button"
              aria-pressed={selectedDeckId === null}
              onClick={() => handleSelectDeck(null)}
              className={`ash-chip min-h-12 tabular-nums md:min-h-[34px] ${selectedDeckId === null ? 'is-active' : ''}`}
            >
              <span>Tất cả bộ thẻ</span>
            </button>

            {decks.map((deck) => (
              <button
                key={deck.id}
                type="button"
                aria-pressed={selectedDeckId === deck.id}
                onClick={() => handleSelectDeck(deck.id)}
                className={`ash-chip min-h-12 tabular-nums md:min-h-[34px] ${selectedDeckId === deck.id ? 'is-active' : ''}`}
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: resolveDeckColorVar(deck.colorToken) }}
                />
                <span>{deck.name}</span>
                <span className="font-mono text-xs" style={{ color: 'var(--text-muted)' }}>
                  {deck.cardCount}
                </span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleOpenCreateDeck}
              className="ghost-btn min-h-12 md:h-8 md:min-h-8"
            >
              <FolderPlus size={14} aria-hidden="true" />
              <span>Bộ thẻ mới</span>
            </button>

            {selectedDeck && (
              <button
                type="button"
                onClick={handleOpenEditDeck}
                aria-label="Sửa bộ thẻ đang chọn"
                className="ghost-btn min-h-12 md:h-8 md:min-h-8"
              >
                <Edit3 size={14} aria-hidden="true" />
                <span>Sửa bộ thẻ</span>
              </button>
            )}

            {selectedDeck && !selectedDeck.isDefault && (
              deleteDeckVisible ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Xác nhận xóa bộ thẻ"
                    onClick={() => void handleDeleteSelectedDeck()}
                    className="ghost-btn min-h-12 md:h-8 md:min-h-8"
                    style={{
                      backgroundColor: 'var(--danger-soft)',
                      borderColor: 'var(--danger)',
                      color: 'var(--danger)',
                    }}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    <span>Xác nhận xóa</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteDeckId(null)}
                    className="ghost-btn min-h-12 md:h-8 md:min-h-8"
                  >
                    <span>Hủy</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteDeckId(selectedDeck.id)}
                  ref={focusDelete('deck')}
                  aria-label="Xóa bộ thẻ đang chọn"
                  className="ghost-btn min-h-12 md:h-8 md:min-h-8"
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>Xóa bộ thẻ</span>
                </button>
              )
            )}
          </div>
        </div>

        {deckForm !== null && (
          <div
            className="flex flex-wrap items-end gap-3 rounded-lg border p-3"
            style={{
              borderColor: 'var(--border-strong)',
              backgroundColor: 'var(--bg-page)',
            }}
          >
            <label className="flex min-w-[180px] flex-1 flex-col gap-1 text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>Tên bộ thẻ</span>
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
                className="field-input min-h-12 md:min-h-8"
              />
            </label>

            <label className="flex min-w-[200px] flex-1 flex-col gap-1 text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>Mô tả</span>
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
                className="field-input min-h-12 md:min-h-8"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>Màu nhận diện</span>
              <select
                aria-label="Màu bộ thẻ"
                value={deckColorInput}
                onChange={(e) => setDeckColorInput(e.target.value)}
                className="field-input min-h-12 w-auto md:min-h-8"
              >
                {DECK_COLOR_OPTIONS.map((opt) => (
                  <option key={opt.token} value={opt.token}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDeckForm(null)}
                className="ghost-btn min-h-12 md:h-8 md:min-h-8"
              >
                <span>Hủy</span>
              </button>
              <button
                type="button"
                disabled={isSavingDeck}
                onClick={() => void handleSaveDeck()}
                className="secondary-btn min-h-12 px-3 text-xs disabled:opacity-50 md:h-8 md:min-h-8"
              >
                <span>{deckForm === 'create' ? 'Tạo bộ thẻ' : 'Lưu bộ thẻ'}</span>
              </button>
            </div>
          </div>
        )}
      </header>

      {errorMessage && (
        <p
          role="alert"
          className="m-0 rounded-xl border px-4 py-3 text-xs"
          style={{
            borderColor: 'var(--danger)',
            backgroundColor: 'var(--danger-soft)',
            color: 'var(--danger)',
          }}
        >
          {errorMessage}
        </p>
      )}

      {isLoading ? (
        <div
          role="status"
          className="rounded-xl border p-8 text-center text-sm"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-muted)',
          }}
        >
          Đang tải dữ liệu thẻ ghi nhớ...
        </div>
      ) : mode === 'review' ? (
        activeReviewItem ? (
          linked ? (
            <section className="chart-panel">
              <h2 className="panel-title">{activeReviewItem.card.front}</h2>
              <p className="my-3">{activeReviewItem.card.back}</p>
              <button className="primary-btn min-h-12" onClick={() => onOpenStation?.(linked)}>Mở trạm</button>
              <button className="ghost-btn min-h-12" onClick={() => {setIsRevealed(false); setDueQueue(q => q.slice(1));}}>Bỏ qua</button>
            </section>
          ) : imageActive ? (
            <ImageReview key={activeReviewItem.card.id + ':' + activeReviewItem.card.updatedMs}
              id={activeReviewItem.card.id} version={activeReviewItem.card.updatedMs}
              front={activeReviewItem.card.front} manageCard={manageCard} review={activeReviewItem} busy={isSubmittingReview}
              rate={(rating) => void handleSubmitReview(activeReviewItem.card.id, rating)}
              skip={() => { setDueQueue(prev => prev.slice(1)); setIsRevealed(false); }} />
          ) : isDesktop ? (
            <section
              aria-label="Phiên ôn tập thẻ FSRS-5"
              className="cloze-session mx-auto flex w-full flex-col gap-4"
            >
              <div className="cloze-status flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{activeReviewItem.card.deckName}</span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {describeCardStateVi(activeReviewItem.srs.state)} ·{' '}
                    {activeReviewItem.srs.reps} lượt ôn
                  </span>
                </div>

                <div
                  className="inline-flex items-center gap-1.5 font-mono tabular-nums"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Clock size={13} aria-hidden="true" />
                  <span>{formatFocusTimer(focusStopwatch.activeFocusMs)}</span>
                </div>
              </div>

              <div
                role="group"
                aria-description={isRevealed ? 'Đã hiện đáp án. Chọn mức độ nhớ' : 'Nhấn Enter hoặc phím cách để lật thẻ'}
                aria-keyshortcuts="Enter Space"
                tabIndex={0}
                onClick={() => {
                  if (!isSubmittingReview) setIsRevealed((prev) => !prev);
                }}
                onKeyDown={(e) => {
                  // Keep native activation of the separate source actions.
                  if (e.target !== e.currentTarget || e.defaultPrevented || e.repeat || isSubmittingReview) return;
                  if (isSingleKeyShortcut(e.nativeEvent, 'Enter', e.currentTarget,
                    windowComposingRef.current || inputComposingRef.current)) {
                    e.preventDefault();
                    setIsRevealed((prev) => !prev);
                  }
                }}
                className="cloze-card ash-paper-surface"
              >
                <div className="cloze-content reading-copy flex flex-col gap-4" aria-live="polite" aria-atomic="true">
                  {activeReviewItem.card.cardType === 'cloze' ? (
                    <div
                      className="text-lg leading-8 font-normal"
                      style={{ color: 'var(--text-primary)' }}
                    >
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
                      <div
                        className="text-lg leading-8 font-medium"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {activeReviewItem.card.front}
                      </div>
                      {isRevealed && (
                        <div
                          className="border-t pt-4 text-base leading-7"
                          style={{
                            borderColor: 'var(--border)',
                            color: 'var(--text-secondary)',
                          }}
                        >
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
                            className="max-h-56 rounded-lg border object-contain"
                            style={{ borderColor: 'var(--border)' }}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="cloze-footer">
                  <span role="status">
                    {isSubmittingReview
                      ? 'Đang lưu kết quả…'
                      : isRevealed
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
                          className="ghost-btn h-8 text-xs"
                        >
                          <ExternalLink size={13} aria-hidden="true" />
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
                          className="ghost-btn h-8 text-xs"
                        >
                          <BookOpen size={13} aria-hidden="true" />
                          <span>Mở trang PDF nguồn</span>
                        </button>
                      )}
                  </div>
                </div>
              </div>

              {!isRevealed ? (
                <button
                  type="button"
                  data-testid="flashcard-reveal-btn"
                  title="Hiện đáp án (Space)"
                  aria-keyshortcuts="Space"
                  onClick={(event) => {
                    focusRatings.current = document.activeElement === event.currentTarget;
                    setIsRevealed(true);
                  }}
                  className="primary-btn min-h-12 w-full justify-center"
                >
                  <span>Hiện đáp án</span>
                  <kbd className="touch-hide-hint" aria-hidden="true">Space</kbd>
                </button>
              ) : (
                <div ref={attachRatings} tabIndex={-1} className="fsrs-row" role="group" aria-label="Chấm mức độ nhớ FSRS-5">
                  {FSRS_RATING_META.map((item) => {
                    const intervalLabel = getIntervalLabel(
                      activeReviewItem.intervalPreviews,
                      item.rating,
                    );
                    return (
                      <button
                        key={item.rating}
                        type="button"
                        disabled={isSubmittingReview}
                        onClick={() =>
                          void handleSubmitReview(activeReviewItem.card.id, item.rating)
                        }
                        aria-keyshortcuts={shortcuts ? String(item.rating) : undefined}
                        title={shortcuts ? `${item.label} (${item.rating})` : item.label}
                        className="rate-btn min-h-12 disabled:opacity-50"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          {shortcuts && <span className="keycap touch-hide-hint" aria-hidden="true">{item.rating}</span>}
                          <span>{item.label}</span>
                        </span>
                        <span
                          className="font-mono text-xs tabular-nums"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {intervalLabel}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          ) : (
            <section ref={swipeSection} aria-label="Ôn thẻ FSRS-5">
              <SwipeableClozeStack
                items={dueQueue}
                manageCard={manageCard}
                isRevealed={isRevealed}
                isSubmitting={isSubmittingReview}
                onRevealChange={setIsRevealed}
                onRate={handleSubmitReview}
                onJumpToQuestion={onJumpToQuestion}
                onJumpToLibrary={onJumpToLibrary}
              />
            </section>
          )
        ) : (
          <div
            className="cloze-empty flex flex-col items-center gap-3 rounded-xl border p-8 text-center"
            style={{
              borderColor: 'var(--border)',
              backgroundColor: 'var(--bg-card)',
            }}
          >
            <p className="m-0 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
              {totalCardsCount === 0 ? 'Tạo thẻ ghi nhớ đầu tiên' : 'Đã ôn xong các thẻ đến hạn'}
            </p>
            <p className="m-0 text-xs" style={{ color: 'var(--text-muted)' }}>
              {totalCardsCount === 0 ? 'Ghi lại kiến thức cần nhớ. Ứng dụng sẽ sắp lịch ôn cho từng thẻ' : 'Bạn có thể xem lại kho thẻ hoặc thêm kiến thức mới'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {totalCardsCount > 0 && <button
                type="button"
                onClick={() => setMode('browse')}
                className="ghost-btn min-h-12 md:h-9 md:min-h-9"
              >
                <span>Xem kho thẻ</span>
              </button>}
              {totalCardsCount === 0 && <button
                type="button"
                onClick={() => {
                  setEditingCard(null);
                  setIsEditorOpen(true);
                }}
                className="primary-btn min-h-12 px-4 md:h-9 md:min-h-9"
              >
                <Plus size={14} aria-hidden="true" />
                <span>Tạo thẻ mới</span>
              </button>}
            </div>
          </div>
        )
      ) : (
        <section aria-label="Danh sách thẻ ghi nhớ" className="flashcards-list flex flex-col gap-3">
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3"
            style={{
              borderColor: 'var(--border)',
              backgroundColor: 'var(--bg-card)',
            }}
          >
            <label className="relative flex min-w-[220px] flex-1 items-center">
              <Search
                size={14}
                style={{
                  position: 'absolute',
                  left: 12,
                  color: 'var(--text-muted)',
                  pointerEvents: 'none',
                }}
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Tìm kiếm thẻ ghi nhớ"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onCompositionStart={() => {
                  inputComposingRef.current = true;
                }}
                onCompositionEnd={() => {
                  inputComposingRef.current = false;
                }}
                placeholder="Tìm nội dung thẻ, ghi chú"
                className="field-input min-h-12 pl-9 md:min-h-9"
              />
            </label>

            <div className="ash-filter-chips" role="group" aria-label="Lọc trạng thái thẻ">
              {(
                [
                  { id: 'all', label: 'Tất cả' },
                  { id: 'active', label: 'Đang học' },
                  { id: 'suspended', label: 'Tạm hoãn' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={statusFilter === opt.id}
                  onClick={() => setStatusFilter(opt.id)}
                  className={`ash-chip min-h-12 md:min-h-[34px] ${statusFilter === opt.id ? 'is-active' : ''}`}
                >
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          {filteredCards.length === 0 ? (
            <div
              className="rounded-xl border p-8 text-center text-sm"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-muted)',
              }}
            >
              <p>Không tìm thấy thẻ nào khớp bộ lọc hiện tại.</p>
              {(statusFilter !== 'all' || searchQuery) && (
                <button
                  type="button"
                  className="ghost-btn mt-3"
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('all');
                  }}
                >
                  Xóa bộ lọc
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {filteredCards.map((card, index) => {
                const isFocused = focusedCardId === card.id;
                const isImageCard = isImage(card.sourceRef);
                const summary = cardSummary(card.front, index);
                return (
                  <article
                    key={card.id}
                    aria-label={summary}
                    data-focused-card={isFocused ? 'true' : undefined}
                    className="flex flex-col gap-3 rounded-xl border p-4"
                    style={{
                      borderColor: isFocused ? 'var(--accent)' : 'var(--border)',
                      backgroundColor: 'var(--bg-card)',
                    }}
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className="rounded-md px-2 py-0.5 font-medium"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          color: 'var(--accent-on-soft)',
                        }}
                      >
                        {card.deckName}
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>
                        {isImageCard ? 'Che vùng ảnh' : card.cardType === 'cloze' ? 'Cloze' : 'Thẻ cơ bản'}
                      </span>
                      {card.isSuspended && (
                        <span
                          className="rounded-md px-2 py-0.5 font-medium"
                          style={{
                            backgroundColor: 'var(--warn-soft)',
                            color: 'var(--warn)',
                          }}
                        >
                          Đang tạm hoãn
                        </span>
                      )}
                    </div>

                    <div className="reading-copy flex flex-col gap-2 text-base">
                      {isImageCard ? (
                        <div className="flex items-center gap-3">
                          <OcclusionThumbnail card={card} />
                          <div className="min-w-0 line-clamp-2 font-medium" style={{ color: 'var(--text-primary)' }}>
                            {card.front}
                          </div>
                        </div>
                      ) : card.cardType === 'cloze' ? (
                        <div className="line-clamp-2" style={{ color: 'var(--text-primary)' }}>
                          <ClozeContentText
                            template={card.clozeTemplate ?? card.front}
                            revealed={true}
                          />
                        </div>
                      ) : (
                        <>
                          <div className="line-clamp-2 font-medium" style={{ color: 'var(--text-primary)' }}>
                            {card.front}
                          </div>
                          <div className="line-clamp-2" style={{ color: 'var(--text-secondary)' }}>{card.back}</div>
                        </>
                      )}

                      {!isImageCard && card.extraNote && (
                        <p className="m-0 line-clamp-1 text-xs" style={{ color: 'var(--text-muted)' }}>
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
                                className="h-20 rounded-lg border object-contain"
                                style={{ borderColor: 'var(--border)' }}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <div className="flashcards-actions flex flex-wrap items-center gap-2">
                      {card.sourceQuestionId !== null && onJumpToQuestion && (
                        <button
                          type="button"
                          onClick={() => onJumpToQuestion(card.sourceQuestionId!)}
                          className="ghost-btn min-h-12 text-xs md:h-8 md:min-h-8"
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
                          className="ghost-btn min-h-12 text-xs md:h-8 md:min-h-8"
                        >
                          <BookOpen size={12} aria-hidden="true" />
                          <span>Mở trang PDF nguồn</span>
                        </button>
                      )}
                      {station(card.sourceRef) ? (
                        <button className="ghost-btn min-h-12" onClick={() => onOpenStation?.(station(card.sourceRef)!)}>Mở trạm</button>
                      ) : <>
                      <button
                        type="button"
                        aria-label={`Sửa thẻ: ${summary}`}
                        onClick={() => {
                          if (isImageCard) { setImageEdit(card.id); return; }
                          setEditingCard(card);
                          setIsEditorOpen(true);
                        }}
                        className="ghost-btn min-h-12 text-xs md:h-8 md:min-h-8"
                      >
                        <Edit3 size={12} aria-hidden="true" />
                        <span>Sửa</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`${card.isSuspended ? 'Kích hoạt lại' : 'Tạm hoãn'} thẻ: ${summary}`}
                        onClick={() => void handleToggleSuspendCard(card)}
                        className="ghost-btn min-h-12 text-xs md:h-8 md:min-h-8"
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
                      {confirmDeleteCardId === card.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={`Xác nhận xóa thẻ: ${summary}`}
                            onClick={() => void handleDeleteCard(card.id)}
                            className="ghost-btn min-h-12 text-xs md:h-8 md:min-h-8"
                            style={{
                              backgroundColor: 'var(--danger-soft)',
                              borderColor: 'var(--danger)',
                              color: 'var(--danger)',
                            }}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            <span>Xác nhận xóa</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteCardId(null)}
                            className="ghost-btn min-h-12 text-xs md:h-8 md:min-h-8"
                          >
                            <span>Hủy</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          ref={focusDelete(card.id)}
                          aria-label={`Xóa thẻ: ${summary}`}
                          onClick={() => setConfirmDeleteCardId(card.id)}
                          className="ghost-btn min-h-12 text-xs md:h-8 md:min-h-8"
                        >
                          <Trash2 size={12} aria-hidden="true" />
                          <span>Xóa</span>
                        </button>
                      )}
                      </>}
                    </div>
                  </article>
                );
              })}

              {hasMoreCards && (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs"
                  style={{
                    borderColor: 'var(--border)',
                    backgroundColor: 'var(--bg-card)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span className="tabular-nums">
                    Đang hiển thị {cards.length} / {deckTotal} thẻ
                  </span>
                  <button
                    type="button"
                    disabled={isLoadingMore}
                    onClick={() => {
                      const nextLimit = browseLimit + BROWSE_PAGE_SIZE;
                      setBrowseLimit(nextLimit);
                      void loadWorkspaceData(selectedDeckId, nextLimit, null, true);
                    }}
                    className="secondary-btn min-h-12 px-3 text-xs disabled:opacity-50 md:h-8 md:min-h-8"
                  >
                    <span>{isLoadingMore ? 'Đang tải...' : 'Tải thêm thẻ'}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {imageEdit && <ImageEditor id={imageEdit} close={(saved) => {
        setImageEdit(undefined);
        if (saved) {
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
        onSaved={() => {
          void loadWorkspaceData(selectedDeckId, browseLimit);
          onDataChanged?.();
        }}
      />
    </div>
  );
}
