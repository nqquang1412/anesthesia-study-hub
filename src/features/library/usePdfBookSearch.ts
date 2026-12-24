import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ashApi, type NormalizedRect, type PdfSearchHit } from '../../lib/tauriApi';
import { clampPage } from './PdfReaderToolbar';

const SEARCH_BATCH_PAGES = 15;

// Bắt đầu và hủy cùng tăng một số lượt ở backend, lệnh tới sau thắng. IPC trên Windows không giữ
// thứ tự gửi: lệnh hủy lượt cũ có thể tới sau và hủy luôn lượt mới. Vì vậy gửi lần lượt từng lệnh.
let searchControl: Promise<unknown> = Promise.resolve();
function sendSearchControl(command: () => Promise<number>): Promise<number> {
  const sent = searchControl.then(command);
  searchControl = sent.catch(() => {});
  return sent;
}
const cancelBackendSearch = () => {
  sendSearchControl(() => ashApi.libraryCancelBookSearch()).catch(() => {});
};

export interface UsePdfBookSearchOptions {
  bookId: string;
  visiblePage: number;
  pageCount: number;
  unmountedRef: MutableRefObject<boolean>;
  composingRef: MutableRefObject<boolean>;
  isComposing: boolean;
  setPaneError: (msg: string | null) => void;
  reportError: (msg: string) => void;
  clearNativeSelectionRef: MutableRefObject<() => void>;
  requestScrollToPageRef: MutableRefObject<
    (targetBookId: string, targetPage: number, offsetPermille?: number, totalPages?: number) => void
  >;
}

export function usePdfBookSearch({
  bookId,
  visiblePage,
  pageCount,
  unmountedRef,
  composingRef,
  isComposing,
  setPaneError,
  reportError,
  clearNativeSelectionRef,
  requestScrollToPageRef,
}: UsePdfBookSearchOptions) {
  const searchLaunchIdRef = useRef<number>(0);
  const activeSearchSeqRef = useRef<number>(0);
  // Từ khóa của lượt đang chạy. Dùng ref vì Enter có thể tới trước lần vẽ lại kế tiếp.
  const searchInFlightRef = useRef<string | null>(null);
  const searchDebounceRef = useRef<number | null>(null);

  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [executedQuery, setExecutedQuery] = useState<string>('');
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [searchHits, setSearchHits] = useState<PdfSearchHit[]>([]);
  const [activeHitIndex, setActiveHitIndex] = useState<number>(0);
  const [scannedPagesCount, setScannedPagesCount] = useState<number>(0);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current !== null) {
        window.clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      if (activeSearchSeqRef.current !== 0 || searchInFlightRef.current !== null) {
        searchLaunchIdRef.current += 1;
        activeSearchSeqRef.current = 0;
        searchInFlightRef.current = null;
        cancelBackendSearch();
      }
    };
  }, []);

  const cancelActiveSearch = useCallback((alwaysNotifyBackend = false) => {
    if (searchDebounceRef.current !== null) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    searchLaunchIdRef.current += 1;
    const hadActive = activeSearchSeqRef.current !== 0 || searchInFlightRef.current !== null;
    activeSearchSeqRef.current = 0;
    searchInFlightRef.current = null;
    if (hadActive || alwaysNotifyBackend) {
      cancelBackendSearch();
    }
    setIsSearching(false);
  }, []);

  const closeSearchBar = useCallback(() => {
    cancelActiveSearch(true);
    setSearchOpen(false);
    setSearchHits([]);
    setExecutedQuery('');
    setActiveHitIndex(0);
    setScannedPagesCount(0);
    clearNativeSelectionRef.current();
  }, [cancelActiveSearch, clearNativeSelectionRef]);

  const resetSearchForBook = useCallback(() => {
    cancelActiveSearch();
    setSearchHits([]);
    setActiveHitIndex(0);
    setExecutedQuery('');
  }, [cancelActiveSearch]);

  // 2-stage wrap-around batch search [visiblePage..pageCount) then [0..visiblePage)
  const runBookSearch = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      cancelActiveSearch();
      setPaneError(null);

      if (!trimmed) {
        setSearchHits([]);
        setExecutedQuery('');
        setActiveHitIndex(0);
        setScannedPagesCount(0);
        return;
      }

      const launchId = ++searchLaunchIdRef.current;
      searchInFlightRef.current = trimmed;
      setIsSearching(true);
      setSearchHits([]);
      setActiveHitIndex(0);
      setScannedPagesCount(0);
      setExecutedQuery(trimmed);

      let seq = 0;
      try {
        seq = await sendSearchControl(() => ashApi.libraryBeginBookSearch());
      } catch (err) {
        if (launchId === searchLaunchIdRef.current) {
          searchInFlightRef.current = null;
          if (!unmountedRef.current) {
            setIsSearching(false);
            setExecutedQuery('');
            reportError(String(err));
          }
        }
        return;
      }

      if (unmountedRef.current || launchId !== searchLaunchIdRef.current) {
        return;
      }
      activeSearchSeqRef.current = seq;

      const isActive = () =>
        !unmountedRef.current &&
        launchId === searchLaunchIdRef.current &&
        activeSearchSeqRef.current === seq;
      const originPage = clampPage(visiblePage, pageCount);
      let jumpedToFirstHit = false;
      let completed = false;
      const accumulatedHits: PdfSearchHit[] = [];

      const applyBatchHits = (batchHits: PdfSearchHit[]) => {
        if (batchHits.length === 0) {
          return;
        }
        accumulatedHits.push(...batchHits);
        setSearchHits([...accumulatedHits]);
        if (!jumpedToFirstHit) {
          jumpedToFirstHit = true;
          setActiveHitIndex(0);
          requestScrollToPageRef.current(bookId, batchHits[0].pageIndex, 0, pageCount);
        }
      };

      try {
        // Stage 1: [originPage .. pageCount)
        let cursor = originPage;
        while (cursor < pageCount) {
          if (!isActive()) {
            return;
          }
          const res = await ashApi.librarySearchBookBatch(
            bookId,
            trimmed,
            cursor,
            SEARCH_BATCH_PAGES,
            seq,
          );
          if (!isActive() || res.cancelled) {
            return;
          }
          setScannedPagesCount((prev) => prev + res.scannedPages);
          applyBatchHits(res.hits);
          if (res.done || res.nextPageIndex === null || res.nextPageIndex <= cursor) {
            break;
          }
          cursor = res.nextPageIndex;
        }

        // Stage 2: wrap around [0 .. originPage)
        if (originPage > 0) {
          let wrapCursor = 0;
          while (wrapCursor < originPage) {
            if (!isActive()) {
              return;
            }
            const maxPages = Math.min(SEARCH_BATCH_PAGES, originPage - wrapCursor);
            const res = await ashApi.librarySearchBookBatch(
              bookId,
              trimmed,
              wrapCursor,
              maxPages,
              seq,
            );
            if (!isActive() || res.cancelled) {
              return;
            }
            setScannedPagesCount((prev) => prev + res.scannedPages);
            applyBatchHits(res.hits);
            if (res.done || res.nextPageIndex === null || res.nextPageIndex <= wrapCursor) {
              break;
            }
            wrapCursor = res.nextPageIndex;
          }
        }
        completed = true;
      } catch (err) {
        if (isActive()) {
          reportError(String(err));
        }
      } finally {
        if (isActive()) {
          activeSearchSeqRef.current = 0;
          searchInFlightRef.current = null;
          setIsSearching(false);
          // Chưa quét hết thì chưa kết luận được là không có kết quả.
          if (!completed) setExecutedQuery('');
        }
      }
    },
    [
      bookId,
      cancelActiveSearch,
      pageCount,
      reportError,
      requestScrollToPageRef,
      setPaneError,
      unmountedRef,
      visiblePage,
    ],
  );

  const scheduleDebouncedSearch = useCallback(
    (rawValue: string) => {
      if (searchDebounceRef.current !== null) {
        window.clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      // Invalidate the previous result before the debounce or a potentially long IME session.
      setSearchHits([]);
      setExecutedQuery('');
      setActiveHitIndex(0);
      setScannedPagesCount(0);
      if (!rawValue.trim()) {
        return;
      }
      if (!composingRef.current) {
        searchDebounceRef.current = window.setTimeout(() => {
          searchDebounceRef.current = null;
          if (!composingRef.current && !unmountedRef.current) {
            void runBookSearch(rawValue);
          }
        }, 300);
      }
    },
    [composingRef, runBookSearch, unmountedRef],
  );

  const stepSearchHit = useCallback(
    (delta: 1 | -1) => {
      if (searchHits.length === 0) {
        return;
      }
      const nextIdx = (activeHitIndex + delta + searchHits.length) % searchHits.length;
      setActiveHitIndex(nextIdx);
      requestScrollToPageRef.current(bookId, searchHits[nextIdx].pageIndex, 0, pageCount);
    },
    [activeHitIndex, bookId, pageCount, requestScrollToPageRef, searchHits],
  );

  const handleSearchInputChange = useCallback(
    (value: string) => {
      setSearchQuery(value);
      cancelActiveSearch();
      scheduleDebouncedSearch(value);
    },
    [cancelActiveSearch, scheduleDebouncedSearch],
  );

  const handleSearchSubmit = useCallback(
    (event: FormEvent) => {
      event.preventDefault();
      if (composingRef.current || isComposing) {
        return;
      }
      if (searchDebounceRef.current !== null) {
        window.clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      const trimmed = searchQuery.trim();
      if (trimmed && trimmed === searchInFlightRef.current) {
        return;
      }
      if (trimmed && trimmed === executedQuery && searchHits.length > 0 && !isSearching) {
        stepSearchHit(1);
        return;
      }
      void runBookSearch(searchQuery);
    },
    [
      composingRef,
      executedQuery,
      isComposing,
      isSearching,
      runBookSearch,
      searchHits.length,
      searchQuery,
      stepSearchHit,
    ],
  );

  const handleSearchKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLInputElement>) => {
      if (
        composingRef.current ||
        isComposing ||
        event.nativeEvent.isComposing ||
        event.keyCode === 229
      ) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSearchBar();
      }
    },
    [closeSearchBar, composingRef, isComposing],
  );

  const searchRectsByPage = useMemo(() => {
    const map = new Map<number, { rects: NormalizedRect[]; hasActiveHit: boolean }>();
    searchHits.forEach((hit, idx) => {
      const existing = map.get(hit.pageIndex);
      const isCurrent = idx === activeHitIndex;
      if (existing) {
        existing.rects.push(...hit.rects);
        if (isCurrent) {
          existing.hasActiveHit = true;
        }
      } else {
        map.set(hit.pageIndex, { rects: [...hit.rects], hasActiveHit: isCurrent });
      }
    });
    return map;
  }, [searchHits, activeHitIndex]);

  const activeHit = searchHits[activeHitIndex] ?? null;

  return {
    searchOpen,
    setSearchOpen,
    searchQuery,
    executedQuery,
    isSearching,
    searchHits,
    activeHitIndex,
    scannedPagesCount,
    searchRectsByPage,
    activeHit,
    cancelActiveSearch,
    closeSearchBar,
    resetSearchForBook,
    scheduleDebouncedSearch,
    stepSearchHit,
    handleSearchInputChange,
    handleSearchSubmit,
    handleSearchKeyDown,
  };
}
