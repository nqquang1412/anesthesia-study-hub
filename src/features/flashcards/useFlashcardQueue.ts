import { useCallback, useRef, useState, type RefObject } from 'react';
import type { createStoreWriter } from '../../lib/storeGeneration';
import { formatActionErrorVi } from '../../lib/restoreErrors';
import {
  ashApi,
  type FlashcardDeckRecord,
  type FlashcardRecord,
  type FlashcardReviewItem,
  type SrsQueueCounts,
} from '../../lib/tauriApi';
import { BROWSE_PAGE_SIZE, LIST_READ_MAX, readCards, scanPage } from './flashcardPages';
import { DUE_QUEUE_BATCH_SIZE } from './reviewFeedback';

interface QueueContext {
  writeStore: ReturnType<typeof createStoreWriter>;
  unmountedRef: RefObject<boolean>;
  reviewSessionIdRef: RefObject<number>;
  submittingSessionRef: RefObject<number | null>;
}

function readCounts() {
  return typeof ashApi.srsGetQueueCounts === 'function'
    ? ashApi.srsGetQueueCounts()
    : Promise.resolve(null);
}

export function useFlashcardQueue({
  writeStore, unmountedRef, reviewSessionIdRef, submittingSessionRef,
}: QueueContext) {
  // Một trục thời gian chung cho lượt tải, lượt lưu và số đếm.
  const timelineSeqRef = useRef<number>(0);
  const latestLoadSeqRef = useRef<number>(0);
  const countsSeqRef = useRef<number>(0);
  const lastSavedSeqByCardRef = useRef<Map<string, number>>(new Map());
  const lastAppliedDueLoadSeqRef = useRef<number>(0);
  const deletedSeqByCardRef = useRef<Map<string, number>>(new Map());

  const [decks, setDecks] = useState<FlashcardDeckRecord[]>([]);
  const [cards, setCards] = useState<FlashcardRecord[]>([]);
  const [dueQueue, setDueQueue] = useState<FlashcardReviewItem[]>([]);
  const [queueCounts, setQueueCounts] = useState<SrsQueueCounts | null>(null);
  const [browseLimit, setBrowseLimit] = useState<number>(BROWSE_PAGE_SIZE);
  const [hasMoreCards, setHasMoreCards] = useState<boolean>(false);

  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [isLoadingNextBatch, setIsLoadingNextBatch] = useState<boolean>(false);
  const [dueBatchHasMore, setDueBatchHasMore] = useState<boolean>(false);
  const [nextBatchError, setNextBatchError] = useState<string | null>(null);
  const [isRevealed, setIsRevealed] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [scanFailed, setScanFailed] = useState<boolean>(false);

  const resetDueBatch = useCallback(() => {
    setNextBatchError(null);
    setDueBatchHasMore(false);
    setIsLoadingNextBatch(false);
  }, []);

  function resetBrowse() {
    setBrowseLimit(BROWSE_PAGE_SIZE);
    setHasMoreCards(false);
  }

  function retryScan() {
    setErrorMessage(null);
    setScanFailed(false);
  }

  const applyCounts = useCallback((seq: number, counts: SrsQueueCounts | null) => {
    if (!counts || seq < countsSeqRef.current) return;
    countsSeqRef.current = seq;
    setQueueCounts(counts);
  }, []);

  const isCurrentLoad = useCallback((seq: number) =>
    !unmountedRef.current && seq === latestLoadSeqRef.current, [unmountedRef]);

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
    if (!isCurrentLoad(loadStartSeq)) {
      return;
    }
    setIsLoading(false);
    setIsLoadingMore(false);
    setIsLoadingNextBatch(false);
  }, [isCurrentLoad]);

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
        const countsPromise = readCounts();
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
          if (!isCurrentLoad(loadStartSeq)) {
            return false;
          }
          nextHasMore = expandedBatch.length > currentLimit;
          nextCards = nextHasMore ? expandedBatch.slice(0, currentLimit) : expandedBatch;
          if (nextCards.length <= prevCount) {
            nextHasMore = false;
            break;
          }
        }

        if (!isCurrentLoad(loadStartSeq)) {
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
        applyCounts(loadStartSeq, nextCounts);
        if (!isLoadMore && submittingSessionRef.current !== reviewSessionIdRef.current) {
          setIsRevealed(false);
        }
        return true;
      } catch (err) {
        if (isCurrentLoad(loadStartSeq)) {
          setErrorMessage(formatActionErrorVi(err, 'Chưa tải được thẻ. Hãy thử lại.'));
          setScanFailed(true);
        }
        return false;
      } finally {
        finishLoad(loadStartSeq);
      }
    },
    [applyCounts, filterSavedSinceLoadStart, finishLoad, isCurrentLoad, reviewSessionIdRef, submittingSessionRef, writeStore],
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
        const countsPromise = readCounts();
        const [rawNextDue, nextCounts] = await Promise.all([
          ashApi.flashcardGetDueQueue(deckFilter, DUE_QUEUE_BATCH_SIZE),
          countsPromise,
        ]);
        if (!isCurrentLoad(loadStartSeq) || capturedSessionId !== reviewSessionIdRef.current) return;
        // Lô tiếp chỉ lọc thẻ vừa chấm, không cập nhật danh sách thẻ trong kho.
        const filteredDue = filterSavedSinceLoadStart(rawNextDue, loadStartSeq);
        lastAppliedDueLoadSeqRef.current = loadStartSeq;
        setDueQueue(filteredDue);
        setDueBatchHasMore(rawNextDue.length >= DUE_QUEUE_BATCH_SIZE && filteredDue.length > 0);
        setIsRevealed(false);
        applyCounts(loadStartSeq, nextCounts);
      } catch (err) {
        if (isCurrentLoad(loadStartSeq) && capturedSessionId === reviewSessionIdRef.current) {
          const msg = formatActionErrorVi(err, 'Chưa tải được thẻ đến hạn tiếp theo. Hãy thử lại.');
          setNextBatchError(msg);
          setErrorMessage(msg);
        }
      } finally {
        finishLoad(loadStartSeq);
      }
    },
    [applyCounts, filterSavedSinceLoadStart, finishLoad, isCurrentLoad, reviewSessionIdRef],
  );

  const scanNextPage = useCallback((selectedDeckId: string | null, loaded: FlashcardRecord[]) => {
    let current = true;
    void ashApi.flashcardListCards(selectedDeckId, LIST_READ_MAX, Math.max(0, loaded.length - 1))
      .then((page) => {
        if (!current) return;
        const result = scanPage(loaded, page);
        if (!result) {
          void loadWorkspaceData(selectedDeckId, loaded.length, null, true);
          return;
        }
        setCards((prev) => [...prev, ...result.fresh]);
        setHasMoreCards(result.hasMore);
      })
      .catch((err) => {
        if (!current) return;
        setErrorMessage(formatActionErrorVi(err, 'Chưa tìm hết kho thẻ. Hãy thử lại.'));
        setScanFailed(true);
      });
    return () => {
      current = false;
    };
  }, [loadWorkspaceData]);

  function loadMore(selectedDeckId: string | null, filtering: boolean) {
    const nextLimit = browseLimit + BROWSE_PAGE_SIZE;
    setBrowseLimit(nextLimit);
    if (!filtering && hasMoreCards && cards.length < nextLimit) {
      void loadWorkspaceData(selectedDeckId, nextLimit, null, true);
    }
  }

  const refreshCountsSilently = useCallback(() => {
    if (typeof ashApi.srsGetQueueCounts !== 'function') {
      return;
    }
    const countsReqSeq = ++timelineSeqRef.current;
    void Promise.resolve(ashApi.srsGetQueueCounts())
      .then((counts) => {
        if (!unmountedRef.current) applyCounts(countsReqSeq, counts);
      })
      .catch(() => {});
  }, [applyCounts, unmountedRef]);

  // Dấu thời gian ghi thành công phải có trước lúc chờ hiệu ứng chuyển thẻ.
  const recordReviewSave = useCallback((cardId: string) => {
    const saveFinishSeq = ++timelineSeqRef.current;
    lastSavedSeqByCardRef.current.set(cardId, saveFinishSeq);
    return {
      dropFromOlderQueue() {
        // Nếu phiên mới vừa tải lại cùng bộ thẻ trước khi lưu xong, vẫn loại thẻ đã lưu khỏi hàng đợi cũ.
        if (lastAppliedDueLoadSeqRef.current < saveFinishSeq) {
          setDueQueue((prev) =>
            prev.some((item) => item.card.id === cardId)
              ? prev.filter((item) => item.card.id !== cardId)
              : prev,
          );
        }
      },
      countReview() {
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
      },
      removeFromQueue() {
        setDueQueue((prev) => prev.filter((item) => item.card.id !== cardId));
      },
    };
  }, []);

  function skipCard() {
    setDueQueue(prev => prev.slice(1));
  }

  function applySavedDeck(saved: FlashcardDeckRecord, editing: boolean) {
    setDecks(prev => editing
      ? prev.map(deck => deck.id === saved.id ? saved : deck)
      : [...prev, saved]);
  }

  function applyDeletedDeck(deckId: string) {
    setDecks((prev) => prev.filter((d) => d.id !== deckId));
  }

  function applySuspension(cardId: string, isSuspended: boolean) {
    setCards((prev) =>
      prev.map((c) =>
        c.id === cardId ? { ...c, isSuspended } : c,
      ),
    );
    setDueQueue((prev) =>
      isSuspended ? prev.filter((item) => item.card.id !== cardId) : prev,
    );
    setQueueCounts((prev) =>
      prev
        ? {
            ...prev,
            flashcardSuspendedCount:
              prev.flashcardSuspendedCount !== undefined
                ? Math.max(0, prev.flashcardSuspendedCount + (isSuspended ? 1 : -1))
                : undefined,
            suspendedCount: Math.max(
              0,
              prev.suspendedCount + (isSuspended ? 1 : -1),
            ),
          }
        : prev,
    );
    refreshCountsSilently();
  }

  function recordDeletion(cardId: string) {
    deletedSeqByCardRef.current.set(cardId, ++timelineSeqRef.current);
  }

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

  return {
    decks, cards, dueQueue, queueCounts, browseLimit, hasMoreCards, dueBatchHasMore,
    isLoading, isLoadingMore, isLoadingNextBatch, scanFailed, nextBatchError,
    errorMessage, setErrorMessage, isRevealed, setIsRevealed,
    loadWorkspaceData, loadNextDueBatch, scanNextPage, loadMore, resetBrowse, resetDueBatch, retryScan,
    recordReviewSave, refreshCountsSilently, skipCard, applySavedDeck, applyDeletedDeck,
    applySuspension, recordDeletion, dropDeletedCards,
  };
}
