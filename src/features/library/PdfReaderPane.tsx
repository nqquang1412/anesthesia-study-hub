import {
  ArrowLeft,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Highlighter,
  Plus,
  Search,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { isGlobalChordShortcut, shouldIgnoreGlobalShortcut } from '../../lib/keyboard';
import {
  ashApi,
  type LibraryBook,
  type LibraryBookmark,
  type LibraryHighlight,
  type NormalizedRect,
  type PdfPageLink,
  type PdfPageMetrics,
  type PdfSearchHit,
} from '../../lib/tauriApi';
import {
  HIGHLIGHT_COLOR_OPTIONS,
  type HighlightColorKey,
  type PageSelectionPayload,
  PdfPageCanvas,
  QUAD_TILE_THRESHOLD_PERMILLE,
  resolveHighlightColorOption,
} from './PdfPageCanvas';
import {
  type PdfHistoryEntry,
  pushHistoryEntry,
  remapBookmarkIdInHistory,
  remapHighlightIdInHistory,
} from './pdfHistory';

export interface PdfHighlightClozeTarget {
  highlightId?: string | null;
  bookId: string;
  bookTitle: string;
  pageIndex: number;
  quotedText: string;
  noteText: string;
}

export interface PdfReaderPaneProps {
  book: LibraryBook;
  compact?: boolean;
  toolbarLeftSlot?: ReactNode;
  jumpToPage?: number | null;
  jumpSeq?: number;
  activeHighlightId?: string | null;
  externalHighlights?: readonly LibraryHighlight[];
  externalBookmarks?: readonly LibraryBookmark[];
  onHighlightsChanged?: (highlights: LibraryHighlight[]) => void;
  onBookmarksChanged?: (bookmarks: LibraryBookmark[]) => void;
  onSelectHighlight?: (highlightId: string | null) => void;
  onCurrentPageChange?: (pageIndex: number) => void;
  onBookOpened?: (bookId: string) => void;
  onCreateClozeFromHighlight?: (target: PdfHighlightClozeTarget) => void;
  onPageTap?: () => void;
  onError?: (message: string) => void;
}

interface HighlightDraft {
  mode: 'create' | 'edit';
  highlightId?: string;
  pageIndex: number;
  rects: NormalizedRect[];
  quotedText: string;
  colorKey: HighlightColorKey;
  noteText: string;
  termTags: string[];
  suggestedTags: string[];
}

const ZOOM_PRESETS = [1000, 1500, 2000] as const;
const MIN_SCALE_PERMILLE = 500;
const MAX_SCALE_PERMILLE = 3000;
const SCALE_STEP_PERMILLE = 250;
const PAGE_GAP_PX = 16;
const METRICS_BATCH_SIZE = 200;
const SEARCH_BATCH_PAGES = 15;
const POSITION_SAVE_DEBOUNCE_MS = 350;
const MAX_NAV_HISTORY = 30;
const EMPTY_METRICS_BY_PAGE: Record<number, PdfPageMetrics> = {};

interface NavHistoryEntry {
  pageIndex: number;
  scrollOffsetPermille: number;
}

function clampPage(page: number, pageCount: number): number {
  const safeMax = Math.max(0, pageCount - 1);
  if (!Number.isFinite(page)) {
    return 0;
  }
  return Math.min(safeMax, Math.max(0, Math.trunc(page)));
}

function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) {
    return 1000;
  }
  return Math.min(MAX_SCALE_PERMILLE, Math.max(MIN_SCALE_PERMILLE, Math.round(scale)));
}

export function PdfReaderPane({
  book,
  compact = false,
  toolbarLeftSlot = null,
  jumpToPage = null,
  jumpSeq = 0,
  activeHighlightId = null,
  externalHighlights,
  externalBookmarks,
  onHighlightsChanged,
  onBookmarksChanged,
  onSelectHighlight,
  onCurrentPageChange,
  onBookOpened,
  onCreateClozeFromHighlight,
  onPageTap,
  onError,
}: PdfReaderPaneProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);
  const suppressScrollSyncRef = useRef<boolean>(false);

  const bookOpenGenRef = useRef<number>(0);
  const [openedBookKey, setOpenedBookKey] = useState<string | null>(null);
  const openedBookKeyRef = useRef<string | null>(null);
  openedBookKeyRef.current = openedBookKey;
  const positionLoadedRef = useRef<boolean>(false);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyPositionRef = useRef<{
    bookId: string;
    pageIndex: number;
    scrollOffsetPermille: number;
    zoomPermille: number;
  } | null>(null);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onCurrentPageChangeRef = useRef(onCurrentPageChange);
  onCurrentPageChangeRef.current = onCurrentPageChange;
  const onHighlightsChangedRef = useRef(onHighlightsChanged);
  onHighlightsChangedRef.current = onHighlightsChanged;
  const onBookmarksChangedRef = useRef(onBookmarksChanged);
  onBookmarksChangedRef.current = onBookmarksChanged;
  const onSelectHighlightRef = useRef(onSelectHighlight);
  onSelectHighlightRef.current = onSelectHighlight;
  const onBookOpenedRef = useRef(onBookOpened);
  onBookOpenedRef.current = onBookOpened;
  const onCreateClozeFromHighlightRef = useRef(onCreateClozeFromHighlight);
  onCreateClozeFromHighlightRef.current = onCreateClozeFromHighlight;
  const jumpToPageRef = useRef<number | null>(jumpToPage);
  jumpToPageRef.current = jumpToPage;

  const searchLaunchIdRef = useRef<number>(0);
  const activeSearchSeqRef = useRef<number>(0);
  const searchInFlightRef = useRef<boolean>(false);
  const searchDebounceRef = useRef<number | null>(null);
  const wheelRenderTimerRef = useRef<number | null>(null);
  const undoToastTimerRef = useRef<number | null>(null);
  const suggestSeqRef = useRef<number>(0);
  const fetchedWindowsRef = useRef<Set<number>>(new Set());
  const scrollRequestSeqRef = useRef<number>(0);
  const prevExternalJumpRef = useRef<{ bookId: string; page: number; seq: number } | null>(null);

  const [isComposing, setIsComposing] = useState<boolean>(false);
  const [openedMeta, setOpenedMeta] = useState<{
    bookId: string;
    pageCount: number;
    widthPt: number;
    heightPt: number;
  } | null>(null);
  const [metricsState, setMetricsState] = useState<{
    bookId: string;
    byPage: Record<number, PdfPageMetrics>;
  }>({ bookId: book.id, byPage: {} });
  const [containerWidth, setContainerWidth] = useState<number>(compact ? 380 : 760);

  const pageCount =
    openedMeta?.bookId === book.id ? openedMeta.pageCount : Math.max(1, book.pageCount);
  const pageCountRef = useRef<number>(pageCount);
  pageCountRef.current = pageCount;
  const bookPageCountRef = useRef<number>(book.pageCount);
  bookPageCountRef.current = book.pageCount;
  const fallbackDims = useMemo(
    () =>
      openedMeta?.bookId === book.id
        ? { widthPt: openedMeta.widthPt, heightPt: openedMeta.heightPt }
        : { widthPt: 612, heightPt: 792 },
    [openedMeta, book.id],
  );
  const metricsByPage =
    metricsState.bookId === book.id ? metricsState.byPage : EMPTY_METRICS_BY_PAGE;

  const [visiblePage, setVisiblePage] = useState<number>(() =>
    clampPage(jumpToPage ?? 0, Math.max(1, book.pageCount)),
  );
  const [scrollOffsetPermille, setScrollOffsetPermille] = useState<number>(0);
  const [scalePermille, setScalePermille] = useState<number>(1000);
  const [renderScalePermille, setRenderScalePermille] = useState<number>(1000);
  const visiblePageRef = useRef<number>(visiblePage);
  visiblePageRef.current = visiblePage;
  const scrollOffsetPermilleRef = useRef<number>(scrollOffsetPermille);
  scrollOffsetPermilleRef.current = scrollOffsetPermille;
  const scalePermilleRef = useRef<number>(scalePermille);
  scalePermilleRef.current = scalePermille;
  const [pendingScroll, setPendingScroll] = useState<{
    bookId: string;
    pageIndex: number;
    offsetPermille: number;
    seq: number;
  } | null>(null);
  const [pageJumpInput, setPageJumpInput] = useState<string>(() =>
    String(clampPage(jumpToPage ?? 0, Math.max(1, book.pageCount)) + 1),
  );

  const [highlights, setHighlights] = useState<LibraryHighlight[]>([]);
  const highlightsRef = useRef<LibraryHighlight[]>(highlights);
  highlightsRef.current = highlights;
  const [bookmarks, setBookmarks] = useState<LibraryBookmark[]>([]);
  const bookmarksRef = useRef<LibraryBookmark[]>(bookmarks);
  bookmarksRef.current = bookmarks;
  const [preferredColor, setPreferredColor] = useState<HighlightColorKey>('amber');
  const [selectedHighlightId, setSelectedHighlightId] = useState<string | null>(activeHighlightId);
  const selectedHighlightIdRef = useRef<string | null>(selectedHighlightId);
  selectedHighlightIdRef.current = selectedHighlightId;
  const [highlightDraft, setHighlightDraft] = useState<HighlightDraft | null>(null);
  const [customTagInput, setCustomTagInput] = useState<string>('');
  const [isSavingHighlight, setIsSavingHighlight] = useState<boolean>(false);
  const isSavingHighlightRef = useRef<boolean>(isSavingHighlight);
  isSavingHighlightRef.current = isSavingHighlight;
  const [undoStack, setUndoStack] = useState<PdfHistoryEntry[]>([]);
  const undoStackRef = useRef<PdfHistoryEntry[]>([]);
  const redoStackRef = useRef<PdfHistoryEntry[]>([]);
  const [navBackStack, setNavBackStack] = useState<NavHistoryEntry[]>([]);
  const navBackStackRef = useRef<NavHistoryEntry[]>([]);
  const navForwardStackRef = useRef<NavHistoryEntry[]>([]);
  const [isReplayingHistory, setIsReplayingHistory] = useState<boolean>(false);
  const isReplayingHistoryRef = useRef<boolean>(false);
  const [undoToast, setUndoToast] = useState<string | null>(null);
  const [pendingTouchSelection, setPendingTouchSelection] = useState<{
    pageIndex: number;
    quotedText: string;
    rects: NormalizedRect[];
  } | null>(null);
  const pendingTouchRef = useRef<{
    pageIndex: number;
    quotedText: string;
    rects: NormalizedRect[];
  } | null>(null);
  const capturingTouchBtnRef = useRef<boolean>(false);

  const [bookmarkPopoverOpen, setBookmarkPopoverOpen] = useState<boolean>(false);
  const [bookmarkLabelInput, setBookmarkLabelInput] = useState<string>('');
  const [isSavingBookmark, setIsSavingBookmark] = useState<boolean>(false);
  const isSavingBookmarkRef = useRef<boolean>(isSavingBookmark);
  isSavingBookmarkRef.current = isSavingBookmark;

  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [executedQuery, setExecutedQuery] = useState<string>('');
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [searchHits, setSearchHits] = useState<PdfSearchHit[]>([]);
  const [activeHitIndex, setActiveHitIndex] = useState<number>(0);
  const [scannedPagesCount, setScannedPagesCount] = useState<number>(0);

  const [paneError, setPaneError] = useState<string | null>(null);

  const setComposingState = useCallback((next: boolean) => {
    composingRef.current = next;
    setIsComposing(next);
  }, []);

  const reportError = useCallback((msg: string) => {
    setPaneError(msg);
    onErrorRef.current?.(msg);
  }, []);

  const applyHighlightsList = useCallback((nextList: LibraryHighlight[]) => {
    highlightsRef.current = nextList;
    setHighlights(nextList);
    onHighlightsChangedRef.current?.(nextList);
  }, []);

  const applyBookmarksList = useCallback((nextList: LibraryBookmark[]) => {
    bookmarksRef.current = nextList;
    setBookmarks(nextList);
    onBookmarksChangedRef.current?.(nextList);
  }, []);

  const updateUndoStack = useCallback((next: PdfHistoryEntry[]) => {
    undoStackRef.current = next;
    setUndoStack(next);
  }, []);

  const updateRedoStack = useCallback((next: PdfHistoryEntry[]) => {
    redoStackRef.current = next;
  }, []);

  const updateNavBackStack = useCallback((next: NavHistoryEntry[]) => {
    const capped = next.length > MAX_NAV_HISTORY ? next.slice(next.length - MAX_NAV_HISTORY) : next;
    navBackStackRef.current = capped;
    setNavBackStack(capped);
  }, []);

  const updateNavForwardStack = useCallback((next: NavHistoryEntry[]) => {
    const capped = next.length > MAX_NAV_HISTORY ? next.slice(next.length - MAX_NAV_HISTORY) : next;
    navForwardStackRef.current = capped;
  }, []);

  const pushNavBackEntry = useCallback(
    (entry: NavHistoryEntry) => {
      const prev = navBackStackRef.current[navBackStackRef.current.length - 1];
      if (
        prev &&
        prev.pageIndex === entry.pageIndex &&
        Math.abs(prev.scrollOffsetPermille - entry.scrollOffsetPermille) <= 40
      ) {
        updateNavForwardStack([]);
        return;
      }
      updateNavBackStack([...navBackStackRef.current, entry]);
      updateNavForwardStack([]);
    },
    [updateNavBackStack, updateNavForwardStack],
  );

  const recordHistory = useCallback(
    (entry: PdfHistoryEntry) => {
      updateUndoStack(pushHistoryEntry(undoStackRef.current, entry));
      updateRedoStack([]);
    },
    [updateRedoStack, updateUndoStack],
  );

  const showUndoToast = useCallback((message: string) => {
    setUndoToast(message);
    if (undoToastTimerRef.current !== null) {
      window.clearTimeout(undoToastTimerRef.current);
    }
    undoToastTimerRef.current = window.setTimeout(() => {
      undoToastTimerRef.current = null;
      if (!unmountedRef.current) {
        setUndoToast(null);
      }
    }, 2200);
  }, []);

  // Sync external highlights / bookmarks when managed by parent LibraryView
  useEffect(() => {
    if (externalHighlights) {
      const next = [...externalHighlights];
      highlightsRef.current = next;
      setHighlights(next);
    }
  }, [externalHighlights]);

  useEffect(() => {
    if (externalBookmarks) {
      const next = [...externalBookmarks];
      bookmarksRef.current = next;
      setBookmarks(next);
    }
  }, [externalBookmarks]);

  useEffect(() => {
    setSelectedHighlightId(activeHighlightId);
  }, [activeHighlightId]);

  // Mount/unmount guard (safe under React 19 StrictMode double-invoke)
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (dirtyPositionRef.current) {
        const pending = dirtyPositionRef.current;
        dirtyPositionRef.current = null;
        void Promise.resolve(
          ashApi.librarySaveReadingPosition(
            pending.bookId,
            pending.pageIndex,
            pending.scrollOffsetPermille,
            pending.zoomPermille,
          ),
        ).catch(() => {});
      }
      if (searchDebounceRef.current !== null) {
        window.clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      if (wheelRenderTimerRef.current !== null) {
        window.clearTimeout(wheelRenderTimerRef.current);
        wheelRenderTimerRef.current = null;
      }
      if (undoToastTimerRef.current !== null) {
        window.clearTimeout(undoToastTimerRef.current);
        undoToastTimerRef.current = null;
      }
      if (activeSearchSeqRef.current !== 0 || searchInFlightRef.current) {
        searchLaunchIdRef.current += 1;
        activeSearchSeqRef.current = 0;
        searchInFlightRef.current = false;
        void Promise.resolve(ashApi.libraryCancelBookSearch()).catch(() => {});
      }
    };
  }, []);

  // Observe viewport width for stable virtualized page height math
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      return;
    }
    const updateWidth = () => {
      if (el.clientWidth > 0) {
        setContainerWidth(el.clientWidth);
      }
    };
    updateWidth();
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(updateWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);

  const clearNativeSelection = useCallback(() => {
    capturingTouchBtnRef.current = false;
    pendingTouchRef.current = null;
    setPendingTouchSelection(null);
    if (typeof window !== 'undefined') {
      window.getSelection()?.removeAllRanges();
    }
  }, []);

  const handleTouchSelectionChange = useCallback(
    (pageIndex: number, payload: PageSelectionPayload | null) => {
      if (!payload) {
        if (capturingTouchBtnRef.current) {
          return;
        }
        if (pendingTouchRef.current?.pageIndex === pageIndex) {
          pendingTouchRef.current = null;
          setPendingTouchSelection(null);
        }
        return;
      }
      const next = { pageIndex, ...payload };
      pendingTouchRef.current = next;
      setPendingTouchSelection(next);
    },
    [],
  );

  useEffect(() => {
    const onTouchBtnRelease = () => {
      if (!capturingTouchBtnRef.current) {
        return;
      }
      window.setTimeout(() => {
        capturingTouchBtnRef.current = false;
      }, 120);
    };
    window.addEventListener('mouseup', onTouchBtnRelease);
    window.addEventListener('pointercancel', onTouchBtnRelease);
    return () => {
      window.removeEventListener('mouseup', onTouchBtnRelease);
      window.removeEventListener('pointercancel', onTouchBtnRelease);
    };
  }, []);

  const closeHighlightDraft = useCallback(() => {
    setHighlightDraft(null);
    clearNativeSelection();
  }, [clearNativeSelection]);

  const cancelActiveSearch = useCallback((alwaysNotifyBackend = false) => {
    if (searchDebounceRef.current !== null) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    searchLaunchIdRef.current += 1;
    const hadActive = activeSearchSeqRef.current !== 0 || searchInFlightRef.current;
    activeSearchSeqRef.current = 0;
    searchInFlightRef.current = false;
    if (hadActive || alwaysNotifyBackend) {
      void Promise.resolve(ashApi.libraryCancelBookSearch()).catch(() => {});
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
    clearNativeSelection();
  }, [cancelActiveSearch, clearNativeSelection]);

  const flushDirtyPosition = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (dirtyPositionRef.current) {
      const pending = dirtyPositionRef.current;
      dirtyPositionRef.current = null;
      void Promise.resolve(
        ashApi.librarySaveReadingPosition(
          pending.bookId,
          pending.pageIndex,
          pending.scrollOffsetPermille,
          pending.zoomPermille,
        ),
      ).catch(() => {});
    }
  }, []);

  // Compute exact pixel dimensions & vertical offsets for every page slot
  const pageLayoutSlots = useMemo(() => {
    const availW = Math.max(240, Math.min(920, containerWidth - 32));
    const slots: { pageIndex: number; widthPx: number; heightPx: number; topPx: number }[] = [];
    let topPx = 12;
    for (let i = 0; i < pageCount; i += 1) {
      const m = metricsByPage[i];
      const widthPt = Math.max(1, m?.widthPt ?? fallbackDims.widthPt);
      const heightPt = Math.max(1, m?.heightPt ?? fallbackDims.heightPt);
      const widthPx = Math.round(availW * (scalePermille / 1000));
      const heightPx = Math.max(120, Math.round(widthPx * (heightPt / widthPt)));
      slots.push({ pageIndex: i, widthPx, heightPx, topPx });
      topPx += heightPx + PAGE_GAP_PX;
    }
    return { slots, totalHeightPx: topPx + 12 };
  }, [pageCount, metricsByPage, fallbackDims, containerWidth, scalePermille]);

  const requestScrollToPage = useCallback(
    (targetBookId: string, targetPage: number, offsetPermille = 0, totalPages?: number) => {
      const effectiveTotal = totalPages ?? pageCountRef.current;
      const clamped = clampPage(targetPage, effectiveTotal);
      const clampedOffset = Math.min(1000, Math.max(0, Math.round(offsetPermille)));
      setVisiblePage(clamped);
      setPageJumpInput(String(clamped + 1));
      setScrollOffsetPermille(clampedOffset);
      setPendingScroll({
        bookId: targetBookId,
        pageIndex: clamped,
        offsetPermille: clampedOffset,
        seq: ++scrollRequestSeqRef.current,
      });
    },
    [],
  );

  // Apply pending scroll position synchronously after DOM & slot heights reflect latest scale/metrics/book
  useLayoutEffect(() => {
    if (!pendingScroll || pendingScroll.bookId !== book.id) {
      return;
    }
    const container = scrollContainerRef.current;
    const slot = pageLayoutSlots.slots[pendingScroll.pageIndex];
    if (!container || !slot) {
      return;
    }
    const offsetPx = Math.round((pendingScroll.offsetPermille / 1000) * slot.heightPx);
    const targetTop = Math.max(0, slot.topPx - 12 + offsetPx);
    suppressScrollSyncRef.current = true;
    container.scrollTop = targetTop;
    setPendingScroll(null);
    requestAnimationFrame(() => {
      suppressScrollSyncRef.current = false;
    });
  }, [pendingScroll, book.id, pageLayoutSlots]);

  const ensureMetricsWindow = useCallback(
    (targetBookId: string, centerPage: number, totalPages: number, openGen: number) => {
      if (totalPages <= 0) {
        return;
      }
      const windowStart = Math.floor(clampPage(centerPage, totalPages) / 100) * 100;
      if (fetchedWindowsRef.current.has(windowStart)) {
        return;
      }
      fetchedWindowsRef.current.add(windowStart);
      const count = Math.min(METRICS_BATCH_SIZE, totalPages - windowStart);
      if (count <= 0) {
        return;
      }
      void Promise.resolve(ashApi.libraryGetPageMetricsWindow(targetBookId, windowStart, count))
        .then((items) => {
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          setMetricsState((prev) => {
            const base = prev.bookId === targetBookId ? prev.byPage : {};
            const next = { ...base };
            for (const item of items) {
              next[item.pageIndex] = item;
            }
            return { bookId: targetBookId, byPage: next };
          });
        })
        .catch(() => {
          fetchedWindowsRef.current.delete(windowStart);
        });
    },
    [],
  );

  // Open book when book.id changes
  useEffect(() => {
    flushDirtyPosition();
    cancelActiveSearch();
    clearNativeSelection();

    const openGen = ++bookOpenGenRef.current;
    setOpenedBookKey(null);
    openedBookKeyRef.current = null;
    positionLoadedRef.current = false;
    prevExternalJumpRef.current = null;
    fetchedWindowsRef.current.clear();

    const rawCount = Math.max(1, bookPageCountRef.current);
    const initialJump = jumpToPageRef.current;
    const initialTarget = clampPage(initialJump ?? 0, rawCount);

    setOpenedMeta(null);
    setMetricsState({ bookId: book.id, byPage: {} });
    setHighlights([]);
    highlightsRef.current = [];
    setBookmarks([]);
    bookmarksRef.current = [];
    setHighlightDraft(null);
    setBookmarkPopoverOpen(false);
    setSearchHits([]);
    setActiveHitIndex(0);
    setExecutedQuery('');
    setPaneError(null);
    updateUndoStack([]);
    updateRedoStack([]);
    updateNavBackStack([]);
    updateNavForwardStack([]);
    setUndoToast(null);
    if (undoToastTimerRef.current !== null) {
      window.clearTimeout(undoToastTimerRef.current);
      undoToastTimerRef.current = null;
    }
    if (wheelRenderTimerRef.current !== null) {
      window.clearTimeout(wheelRenderTimerRef.current);
      wheelRenderTimerRef.current = null;
    }
    setScalePermille(1000);
    setRenderScalePermille(1000);
    requestScrollToPage(book.id, initialTarget, 0, rawCount);

    Promise.all([
      ashApi.libraryOpenBook(book.id),
      ashApi.libraryListHighlights(book.id),
      ashApi.libraryListBookmarks(book.id),
    ])
      .then(([openDto, loadedHighlights, loadedBookmarks]) => {
        if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
          return;
        }
        const realCount = Math.max(1, openDto.metadata.pageCount || bookPageCountRef.current);
        setOpenedBookKey(book.id);
        onBookOpenedRef.current?.(book.id);
        setOpenedMeta({
          bookId: book.id,
          pageCount: realCount,
          widthPt: openDto.metadata.firstPageWidthPt || 612,
          heightPt: openDto.metadata.firstPageHeightPt || 792,
        });
        setHighlights(loadedHighlights);
        setBookmarks(loadedBookmarks);
        onHighlightsChangedRef.current?.(loadedHighlights);
        onBookmarksChangedRef.current?.(loadedBookmarks);

        const activeJump = jumpToPageRef.current;
        const hasJump = activeJump !== null && activeJump !== undefined;
        const resolvedPage = hasJump
          ? clampPage(activeJump, realCount)
          : openDto.position
            ? clampPage(openDto.position.pageIndex, realCount)
            : 0;
        const resolvedOffset =
          !hasJump && openDto.position
            ? Math.max(0, Math.min(1000, openDto.position.scrollOffsetPermille))
            : 0;

        if (!hasJump && openDto.position) {
          const nextZoom = clampScale(openDto.position.zoomPermille);
          setScalePermille(nextZoom);
          setRenderScalePermille(nextZoom);
        }

        requestScrollToPage(book.id, resolvedPage, resolvedOffset, realCount);
        ensureMetricsWindow(book.id, resolvedPage, realCount, openGen);
        positionLoadedRef.current = true;
      })
      .catch((err) => {
        if (!unmountedRef.current && bookOpenGenRef.current === openGen) {
          reportError(String(err));
        }
      });
  }, [
    book.id,
    cancelActiveSearch,
    clearNativeSelection,
    ensureMetricsWindow,
    flushDirtyPosition,
    reportError,
    requestScrollToPage,
    updateNavBackStack,
    updateNavForwardStack,
    updateRedoStack,
    updateUndoStack,
  ]);

  // Respond to external jumpToPage / jumpSeq changes
  useEffect(() => {
    if (jumpToPage === null || jumpToPage === undefined) {
      return;
    }
    const clampedTarget = clampPage(jumpToPage, pageCount);
    const prevHandled = prevExternalJumpRef.current;
    const isNewSignal =
      prevHandled === null ||
      prevHandled.bookId !== book.id ||
      prevHandled.page !== jumpToPage ||
      prevHandled.seq !== jumpSeq;
    prevExternalJumpRef.current = { bookId: book.id, page: jumpToPage, seq: jumpSeq };
    if (
      isNewSignal &&
      openedBookKeyRef.current === book.id &&
      positionLoadedRef.current &&
      visiblePageRef.current !== clampedTarget
    ) {
      pushNavBackEntry({
        pageIndex: visiblePageRef.current,
        scrollOffsetPermille: scrollOffsetPermilleRef.current,
      });
    }
    requestScrollToPage(book.id, jumpToPage, 0, pageCount);
  }, [book.id, jumpToPage, jumpSeq, pageCount, pushNavBackEntry, requestScrollToPage]);

  // Lazy metrics fetch + prefetch adjacent pages on visiblePage / renderScalePermille change
  useEffect(() => {
    onCurrentPageChangeRef.current?.(visiblePage);
    if (openedBookKey !== book.id) {
      return;
    }
    ensureMetricsWindow(book.id, visiblePage, pageCount, bookOpenGenRef.current);
    if (visiblePage + 1 < pageCount) {
      ensureMetricsWindow(book.id, visiblePage + 1, pageCount, bookOpenGenRef.current);
    }
    void Promise.resolve(ashApi.libraryPrefetchPages(book.id, visiblePage, renderScalePermille)).catch(
      () => {},
    );
  }, [
    book.id,
    openedBookKey,
    visiblePage,
    renderScalePermille,
    pageCount,
    ensureMetricsWindow,
  ]);

  // Debounced (350ms) save of reading position after user interaction
  const schedulePositionSave = useCallback(
    (nextPage: number, nextOffsetPermille: number, nextZoomPermille: number) => {
      if (!positionLoadedRef.current) {
        return;
      }
      dirtyPositionRef.current = {
        bookId: book.id,
        pageIndex: nextPage,
        scrollOffsetPermille: nextOffsetPermille,
        zoomPermille: nextZoomPermille,
      };
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const pending = dirtyPositionRef.current;
        dirtyPositionRef.current = null;
        if (pending && !unmountedRef.current) {
          void Promise.resolve(
            ashApi.librarySaveReadingPosition(
              pending.bookId,
              pending.pageIndex,
              pending.scrollOffsetPermille,
              pending.zoomPermille,
            ),
          ).catch(() => {});
        }
      }, POSITION_SAVE_DEBOUNCE_MS);
    },
    [book.id],
  );

  const handleScroll = () => {
    if (suppressScrollSyncRef.current) {
      return;
    }
    const el = scrollContainerRef.current;
    if (!el || pageLayoutSlots.slots.length === 0) {
      return;
    }
    const probeY = el.scrollTop + Math.max(40, el.clientHeight * 0.25);
    let foundPage = pageLayoutSlots.slots[0].pageIndex;
    let foundOffsetPermille = 0;

    for (const slot of pageLayoutSlots.slots) {
      if (slot.topPx <= probeY) {
        foundPage = slot.pageIndex;
        const rel = Math.max(0, Math.min(1, (el.scrollTop - slot.topPx) / Math.max(1, slot.heightPx)));
        foundOffsetPermille = Math.round(rel * 1000);
      } else {
        break;
      }
    }

    if (foundPage !== visiblePage) {
      setVisiblePage(foundPage);
      setPageJumpInput(String(foundPage + 1));
    }
    setScrollOffsetPermille(foundOffsetPermille);
    schedulePositionSave(foundPage, foundOffsetPermille, scalePermille);
  };

  const changePage = useCallback(
    (targetPage: number) => {
      const clamped = clampPage(targetPage, pageCount);
      requestScrollToPage(book.id, clamped, 0, pageCount);
      schedulePositionSave(clamped, 0, scalePermille);
    },
    [book.id, pageCount, requestScrollToPage, schedulePositionSave, scalePermille],
  );

  const changeScale = useCallback(
    (nextScale: number, immediateRender = true) => {
      const clamped = clampScale(nextScale);
      const curPage = visiblePageRef.current;
      const curOffset = scrollOffsetPermilleRef.current;
      scalePermilleRef.current = clamped;
      setScalePermille(clamped);
      setPendingScroll({
        bookId: book.id,
        pageIndex: curPage,
        offsetPermille: curOffset,
        seq: ++scrollRequestSeqRef.current,
      });
      schedulePositionSave(curPage, curOffset, clamped);

      if (wheelRenderTimerRef.current !== null) {
        window.clearTimeout(wheelRenderTimerRef.current);
        wheelRenderTimerRef.current = null;
      }
      if (immediateRender) {
        setRenderScalePermille(clamped);
      } else {
        wheelRenderTimerRef.current = window.setTimeout(() => {
          wheelRenderTimerRef.current = null;
          if (!unmountedRef.current) {
            setRenderScalePermille(clamped);
          }
        }, 90);
      }
    },
    [book.id, schedulePositionSave],
  );

  // Ctrl+Wheel / trackpad pinch zoom with smooth debounced PDFium re-rasterization
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      return;
    }
    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }
      event.preventDefault();
      if (!Number.isFinite(event.deltaY) || event.deltaY === 0) {
        return;
      }
      const absY = Math.abs(event.deltaY);
      const deltaPermille =
        absY < 40
          ? Math.round((-event.deltaY * 6) / 50) * 50 || (event.deltaY < 0 ? 50 : -50)
          : event.deltaY < 0
            ? 100
            : -100;
      changeScale(scalePermilleRef.current + deltaPermille, false);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, [changeScale]);

  const currentPageBookmark = useMemo(
    () => bookmarks.find((bm) => bm.pageIndex === visiblePage) ?? null,
    [bookmarks, visiblePage],
  );

  const openBookmarkPopover = useCallback(() => {
    clearNativeSelection();
    setBookmarkLabelInput(
      currentPageBookmark?.label ?? `Trang ${visiblePage + 1}`,
    );
    setBookmarkPopoverOpen(true);
  }, [clearNativeSelection, currentPageBookmark, visiblePage]);

  const scrollIfDifferentPage = useCallback(
    (targetBookId: string, pageIndex: number) => {
      if (visiblePageRef.current !== pageIndex) {
        requestScrollToPage(targetBookId, pageIndex, 0, pageCountRef.current);
      }
    },
    [requestScrollToPage],
  );

  const handleNavBack = useCallback(() => {
    const stack = navBackStackRef.current;
    const prev = stack[stack.length - 1];
    if (!prev) {
      return;
    }
    clearNativeSelection();
    const current: NavHistoryEntry = {
      pageIndex: visiblePageRef.current,
      scrollOffsetPermille: scrollOffsetPermilleRef.current,
    };
    updateNavBackStack(stack.slice(0, -1));
    updateNavForwardStack([...navForwardStackRef.current, current]);
    requestScrollToPage(book.id, prev.pageIndex, prev.scrollOffsetPermille, pageCountRef.current);
    schedulePositionSave(prev.pageIndex, prev.scrollOffsetPermille, scalePermilleRef.current);
  }, [
    book.id,
    clearNativeSelection,
    requestScrollToPage,
    schedulePositionSave,
    updateNavBackStack,
    updateNavForwardStack,
  ]);

  const handleNavForward = useCallback(() => {
    const stack = navForwardStackRef.current;
    const next = stack[stack.length - 1];
    if (!next) {
      return;
    }
    clearNativeSelection();
    const current: NavHistoryEntry = {
      pageIndex: visiblePageRef.current,
      scrollOffsetPermille: scrollOffsetPermilleRef.current,
    };
    updateNavForwardStack(stack.slice(0, -1));
    updateNavBackStack([...navBackStackRef.current, current]);
    requestScrollToPage(book.id, next.pageIndex, next.scrollOffsetPermille, pageCountRef.current);
    schedulePositionSave(next.pageIndex, next.scrollOffsetPermille, scalePermilleRef.current);
  }, [
    book.id,
    clearNativeSelection,
    requestScrollToPage,
    schedulePositionSave,
    updateNavBackStack,
    updateNavForwardStack,
  ]);

  const handleActivatePdfLink = useCallback(
    async (link: PdfPageLink, sourcePageIndex: number) => {
      clearNativeSelection();
      if (link.target.kind === 'internal') {
        const targetPage = clampPage(link.target.pageIndex, pageCountRef.current);
        const targetOffset =
          link.target.yOffsetPermille != null
            ? Math.min(950, Math.max(0, Math.round(link.target.yOffsetPermille)))
            : 0;
        const originOffset =
          sourcePageIndex === visiblePageRef.current ? scrollOffsetPermilleRef.current : 0;
        if (targetPage !== sourcePageIndex || Math.abs(targetOffset - originOffset) > 40) {
          pushNavBackEntry({
            pageIndex: sourcePageIndex,
            scrollOffsetPermille: originOffset,
          });
        }
        requestScrollToPage(book.id, targetPage, targetOffset, pageCountRef.current);
        schedulePositionSave(targetPage, targetOffset, scalePermilleRef.current);
        return;
      }

      try {
        await ashApi.libraryOpenExternalUrl(link.target.url);
        if (!unmountedRef.current) {
          showUndoToast('Đã mở liên kết ngoài trong trình duyệt');
        }
      } catch (err) {
        if (unmountedRef.current) {
          return;
        }
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(link.target.url);
            if (!unmountedRef.current) {
              showUndoToast('Đã sao chép liên kết ngoài');
            }
            return;
          }
        } catch {
          // Fall through to reportError
        }
        reportError(String(err));
      }
    },
    [
      book.id,
      clearNativeSelection,
      pushNavBackEntry,
      reportError,
      requestScrollToPage,
      schedulePositionSave,
      showUndoToast,
    ],
  );

  const handleUndo = useCallback(async () => {
    if (
      isReplayingHistoryRef.current ||
      isSavingHighlightRef.current ||
      isSavingBookmarkRef.current ||
      unmountedRef.current
    ) {
      return;
    }
    const stack = undoStackRef.current;
    const entry = stack[stack.length - 1];
    if (!entry) {
      return;
    }

    const targetBookId = book.id;
    const openGen = bookOpenGenRef.current;
    const remainingUndo = stack.slice(0, -1);

    isReplayingHistoryRef.current = true;
    setIsReplayingHistory(true);
    setPaneError(null);

    try {
      switch (entry.kind) {
        case 'highlight-create': {
          await ashApi.libraryDeleteHighlight(entry.highlight.id);
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          applyHighlightsList(
            highlightsRef.current.filter((item) => item.id !== entry.highlight.id),
          );
          if (selectedHighlightIdRef.current === entry.highlight.id) {
            setSelectedHighlightId(null);
            onSelectHighlightRef.current?.(null);
          }
          updateUndoStack(remainingUndo);
          updateRedoStack(pushHistoryEntry(redoStackRef.current, entry));
          scrollIfDifferentPage(targetBookId, entry.highlight.pageIndex);
          showUndoToast('Đã hoàn tác highlight');
          break;
        }
        case 'highlight-update': {
          const restored = await ashApi.libraryUpdateHighlight(entry.before.id, {
            colorKey: entry.before.colorKey,
            noteText: entry.before.noteText,
            termTags: entry.before.termTags,
          });
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const nextList = highlightsRef.current.some((item) => item.id === restored.id)
            ? highlightsRef.current.map((item) => (item.id === restored.id ? restored : item))
            : [...highlightsRef.current, restored];
          applyHighlightsList(nextList);
          updateUndoStack(remainingUndo);
          updateRedoStack(
            pushHistoryEntry(redoStackRef.current, {
              kind: 'highlight-update',
              before: restored,
              after: entry.after,
            }),
          );
          scrollIfDifferentPage(targetBookId, restored.pageIndex);
          showUndoToast('Đã hoàn tác chỉnh sửa highlight');
          break;
        }
        case 'highlight-delete': {
          const restored = await ashApi.libraryCreateHighlight({
            bookId: entry.highlight.bookId,
            pageIndex: entry.highlight.pageIndex,
            rects: entry.highlight.rects,
            colorKey: entry.highlight.colorKey,
            quotedText: entry.highlight.quotedText,
            noteText: entry.highlight.noteText,
            termTags: entry.highlight.termTags,
          });
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const remappedUndo = remapHighlightIdInHistory(
            remainingUndo,
            entry.highlight.id,
            restored.id,
          );
          const remappedRedo = remapHighlightIdInHistory(
            redoStackRef.current,
            entry.highlight.id,
            restored.id,
          );
          applyHighlightsList([...highlightsRef.current, restored]);
          setSelectedHighlightId(restored.id);
          onSelectHighlightRef.current?.(restored.id);
          updateUndoStack(remappedUndo);
          updateRedoStack(
            pushHistoryEntry(remappedRedo, {
              kind: 'highlight-delete',
              highlight: restored,
            }),
          );
          scrollIfDifferentPage(targetBookId, restored.pageIndex);
          showUndoToast('Đã khôi phục highlight');
          break;
        }
        case 'bookmark-create': {
          await ashApi.libraryDeleteBookmark(entry.bookmark.id);
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          applyBookmarksList(bookmarksRef.current.filter((b) => b.id !== entry.bookmark.id));
          updateUndoStack(remainingUndo);
          updateRedoStack(pushHistoryEntry(redoStackRef.current, entry));
          scrollIfDifferentPage(targetBookId, entry.bookmark.pageIndex);
          showUndoToast('Đã hoàn tác dấu trang');
          break;
        }
        case 'bookmark-update': {
          const restored = await ashApi.libraryUpdateBookmark(
            entry.before.id,
            entry.before.label,
          );
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const nextList = bookmarksRef.current.some((b) => b.id === restored.id)
            ? bookmarksRef.current.map((b) => (b.id === restored.id ? restored : b))
            : [...bookmarksRef.current, restored].sort((a, b) => a.pageIndex - b.pageIndex);
          applyBookmarksList(nextList);
          updateUndoStack(remainingUndo);
          updateRedoStack(
            pushHistoryEntry(redoStackRef.current, {
              kind: 'bookmark-update',
              before: restored,
              after: entry.after,
            }),
          );
          scrollIfDifferentPage(targetBookId, restored.pageIndex);
          showUndoToast('Đã hoàn tác sửa dấu trang');
          break;
        }
        case 'bookmark-delete': {
          const restored = await ashApi.libraryCreateBookmark(
            entry.bookmark.bookId,
            entry.bookmark.pageIndex,
            entry.bookmark.label,
          );
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const remappedUndo = remapBookmarkIdInHistory(
            remainingUndo,
            entry.bookmark.id,
            restored.id,
          );
          const remappedRedo = remapBookmarkIdInHistory(
            redoStackRef.current,
            entry.bookmark.id,
            restored.id,
          );
          const nextList = [...bookmarksRef.current, restored].sort(
            (a, b) => a.pageIndex - b.pageIndex,
          );
          applyBookmarksList(nextList);
          updateUndoStack(remappedUndo);
          updateRedoStack(
            pushHistoryEntry(remappedRedo, {
              kind: 'bookmark-delete',
              bookmark: restored,
            }),
          );
          scrollIfDifferentPage(targetBookId, restored.pageIndex);
          showUndoToast('Đã khôi phục dấu trang');
          break;
        }
      }
    } catch (err) {
      reportError(String(err));
    } finally {
      isReplayingHistoryRef.current = false;
      if (!unmountedRef.current) {
        setIsReplayingHistory(false);
      }
    }
  }, [
    applyBookmarksList,
    applyHighlightsList,
    book.id,
    reportError,
    scrollIfDifferentPage,
    showUndoToast,
    updateRedoStack,
    updateUndoStack,
  ]);

  const handleRedo = useCallback(async () => {
    if (
      isReplayingHistoryRef.current ||
      isSavingHighlightRef.current ||
      isSavingBookmarkRef.current ||
      unmountedRef.current
    ) {
      return;
    }
    const stack = redoStackRef.current;
    const entry = stack[stack.length - 1];
    if (!entry) {
      return;
    }

    const targetBookId = book.id;
    const openGen = bookOpenGenRef.current;
    const remainingRedo = stack.slice(0, -1);

    isReplayingHistoryRef.current = true;
    setIsReplayingHistory(true);
    setPaneError(null);

    try {
      switch (entry.kind) {
        case 'highlight-create': {
          const recreated = await ashApi.libraryCreateHighlight({
            bookId: entry.highlight.bookId,
            pageIndex: entry.highlight.pageIndex,
            rects: entry.highlight.rects,
            colorKey: entry.highlight.colorKey,
            quotedText: entry.highlight.quotedText,
            noteText: entry.highlight.noteText,
            termTags: entry.highlight.termTags,
          });
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const remappedUndo = remapHighlightIdInHistory(
            undoStackRef.current,
            entry.highlight.id,
            recreated.id,
          );
          const remappedRedo = remapHighlightIdInHistory(
            remainingRedo,
            entry.highlight.id,
            recreated.id,
          );
          applyHighlightsList([...highlightsRef.current, recreated]);
          setSelectedHighlightId(recreated.id);
          onSelectHighlightRef.current?.(recreated.id);
          updateRedoStack(remappedRedo);
          updateUndoStack(
            pushHistoryEntry(remappedUndo, {
              kind: 'highlight-create',
              highlight: recreated,
            }),
          );
          scrollIfDifferentPage(targetBookId, recreated.pageIndex);
          showUndoToast('Đã làm lại highlight');
          break;
        }
        case 'highlight-update': {
          const updated = await ashApi.libraryUpdateHighlight(entry.after.id, {
            colorKey: entry.after.colorKey,
            noteText: entry.after.noteText,
            termTags: entry.after.termTags,
          });
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const nextList = highlightsRef.current.some((item) => item.id === updated.id)
            ? highlightsRef.current.map((item) => (item.id === updated.id ? updated : item))
            : [...highlightsRef.current, updated];
          applyHighlightsList(nextList);
          updateRedoStack(remainingRedo);
          updateUndoStack(
            pushHistoryEntry(undoStackRef.current, {
              kind: 'highlight-update',
              before: entry.before,
              after: updated,
            }),
          );
          scrollIfDifferentPage(targetBookId, updated.pageIndex);
          showUndoToast('Đã làm lại chỉnh sửa highlight');
          break;
        }
        case 'highlight-delete': {
          await ashApi.libraryDeleteHighlight(entry.highlight.id);
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          applyHighlightsList(
            highlightsRef.current.filter((item) => item.id !== entry.highlight.id),
          );
          if (selectedHighlightIdRef.current === entry.highlight.id) {
            setSelectedHighlightId(null);
            onSelectHighlightRef.current?.(null);
          }
          updateRedoStack(remainingRedo);
          updateUndoStack(pushHistoryEntry(undoStackRef.current, entry));
          scrollIfDifferentPage(targetBookId, entry.highlight.pageIndex);
          showUndoToast('Đã làm lại xóa highlight');
          break;
        }
        case 'bookmark-create': {
          const recreated = await ashApi.libraryCreateBookmark(
            entry.bookmark.bookId,
            entry.bookmark.pageIndex,
            entry.bookmark.label,
          );
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const remappedUndo = remapBookmarkIdInHistory(
            undoStackRef.current,
            entry.bookmark.id,
            recreated.id,
          );
          const remappedRedo = remapBookmarkIdInHistory(
            remainingRedo,
            entry.bookmark.id,
            recreated.id,
          );
          const nextList = [...bookmarksRef.current, recreated].sort(
            (a, b) => a.pageIndex - b.pageIndex,
          );
          applyBookmarksList(nextList);
          updateRedoStack(remappedRedo);
          updateUndoStack(
            pushHistoryEntry(remappedUndo, {
              kind: 'bookmark-create',
              bookmark: recreated,
            }),
          );
          scrollIfDifferentPage(targetBookId, recreated.pageIndex);
          showUndoToast('Đã làm lại dấu trang');
          break;
        }
        case 'bookmark-update': {
          const updated = await ashApi.libraryUpdateBookmark(entry.after.id, entry.after.label);
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const nextList = bookmarksRef.current.some((b) => b.id === updated.id)
            ? bookmarksRef.current.map((b) => (b.id === updated.id ? updated : b))
            : [...bookmarksRef.current, updated].sort((a, b) => a.pageIndex - b.pageIndex);
          applyBookmarksList(nextList);
          updateRedoStack(remainingRedo);
          updateUndoStack(
            pushHistoryEntry(undoStackRef.current, {
              kind: 'bookmark-update',
              before: entry.before,
              after: updated,
            }),
          );
          scrollIfDifferentPage(targetBookId, updated.pageIndex);
          showUndoToast('Đã làm lại sửa dấu trang');
          break;
        }
        case 'bookmark-delete': {
          await ashApi.libraryDeleteBookmark(entry.bookmark.id);
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          applyBookmarksList(bookmarksRef.current.filter((b) => b.id !== entry.bookmark.id));
          updateRedoStack(remainingRedo);
          updateUndoStack(pushHistoryEntry(undoStackRef.current, entry));
          scrollIfDifferentPage(targetBookId, entry.bookmark.pageIndex);
          showUndoToast('Đã làm lại gỡ dấu trang');
          break;
        }
      }
    } catch (err) {
      reportError(String(err));
    } finally {
      isReplayingHistoryRef.current = false;
      if (!unmountedRef.current) {
        setIsReplayingHistory(false);
      }
    }
  }, [
    applyBookmarksList,
    applyHighlightsList,
    book.id,
    reportError,
    scrollIfDifferentPage,
    showUndoToast,
    updateRedoStack,
    updateUndoStack,
  ]);

  // Global keyboard shortcuts: Ctrl+F opens search; single-key shortcuts strictly gated by IME & editable elements
  useEffect(() => {
    const onCompositionStart = () => setComposingState(true);
    const onCompositionEnd = () => setComposingState(false);

    const onKeyDown = (event: KeyboardEvent) => {
      if (isGlobalChordShortcut(event, 'f', composingRef.current)) {
        event.preventDefault();
        clearNativeSelection();
        setSearchOpen(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
        return;
      }

      if ((event.ctrlKey || event.metaKey) && !event.altKey && !composingRef.current) {
        if (!event.isComposing && event.keyCode !== 229) {
          const activeEl = document.activeElement;
          const hasOpenNativeDialog =
            document.querySelector('dialog[open]') !== null ||
            activeEl?.closest?.('dialog[open]') != null;
          if (
            !hasOpenNativeDialog &&
            !highlightDraft &&
            !bookmarkPopoverOpen &&
            !shouldIgnoreGlobalShortcut(event, activeEl, composingRef.current)
          ) {
            const lowerKey = event.key.toLowerCase();
            if (lowerKey === 'z' && !event.shiftKey) {
              if (undoStackRef.current.length > 0) {
                event.preventDefault();
                void handleUndo();
                return;
              }
            } else if ((lowerKey === 'z' && event.shiftKey) || (lowerKey === 'y' && !event.shiftKey)) {
              if (redoStackRef.current.length > 0) {
                event.preventDefault();
                void handleRedo();
                return;
              }
            }
          }
        }
        if (event.key === '+' || event.key === '=') {
          event.preventDefault();
          changeScale(scalePermilleRef.current + 150, true);
          return;
        }
        if (event.key === '-' || event.key === '_') {
          event.preventDefault();
          changeScale(scalePermilleRef.current - 150, true);
          return;
        }
        if (event.key === '0') {
          event.preventDefault();
          changeScale(1000, true);
          return;
        }
      }

      if (event.altKey && !event.ctrlKey && !event.metaKey && !composingRef.current) {
        if (!event.isComposing && event.keyCode !== 229) {
          const activeEl = document.activeElement;
          const hasOpenNativeDialog =
            document.querySelector('dialog[open]') !== null ||
            activeEl?.closest?.('dialog[open]') != null;
          if (
            !hasOpenNativeDialog &&
            !highlightDraft &&
            !bookmarkPopoverOpen &&
            !shouldIgnoreGlobalShortcut(event, activeEl, composingRef.current)
          ) {
            if (event.key === 'ArrowLeft' && navBackStackRef.current.length > 0) {
              event.preventDefault();
              handleNavBack();
              return;
            }
            if (event.key === 'ArrowRight' && navForwardStackRef.current.length > 0) {
              event.preventDefault();
              handleNavForward();
              return;
            }
          }
        }
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (shouldIgnoreGlobalShortcut(event, document.activeElement, composingRef.current)) {
        return;
      }

      if (event.key === 'b' || event.key === 'B') {
        event.preventDefault();
        openBookmarkPopover();
      } else if (event.key >= '1' && event.key <= '5') {
        const idx = Number.parseInt(event.key, 10) - 1;
        const option = HIGHLIGHT_COLOR_OPTIONS[idx];
        if (option) {
          setPreferredColor(option.key);
        }
      } else if (event.key === 'Escape') {
        if (highlightDraft) {
          closeHighlightDraft();
        } else if (bookmarkPopoverOpen) {
          setBookmarkPopoverOpen(false);
        } else if (searchOpen) {
          closeSearchBar();
        } else if (pendingTouchRef.current) {
          clearNativeSelection();
        }
      }
    };

    window.addEventListener('compositionstart', onCompositionStart, true);
    window.addEventListener('compositionend', onCompositionEnd, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('compositionstart', onCompositionStart, true);
      window.removeEventListener('compositionend', onCompositionEnd, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    bookmarkPopoverOpen,
    changeScale,
    clearNativeSelection,
    closeHighlightDraft,
    closeSearchBar,
    handleNavBack,
    handleNavForward,
    handleRedo,
    handleUndo,
    highlightDraft,
    openBookmarkPopover,
    searchOpen,
    setComposingState,
  ]);

  // Ruling #2: 2-stage wrap-around batch search [visiblePage..pageCount) then [0..visiblePage)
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
      searchInFlightRef.current = true;
      setIsSearching(true);
      setSearchHits([]);
      setActiveHitIndex(0);
      setScannedPagesCount(0);
      setExecutedQuery(trimmed);

      let seq = 0;
      try {
        seq = await ashApi.libraryBeginBookSearch();
      } catch (err) {
        if (launchId === searchLaunchIdRef.current) {
          searchInFlightRef.current = false;
          if (!unmountedRef.current) {
            setIsSearching(false);
            reportError(String(err));
          }
        }
        return;
      }

      if (unmountedRef.current || launchId !== searchLaunchIdRef.current) {
        return;
      }
      activeSearchSeqRef.current = seq;

      const isActive = () => !unmountedRef.current && activeSearchSeqRef.current === seq;
      const originPage = clampPage(visiblePage, pageCount);
      let jumpedToFirstHit = false;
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
          requestScrollToPage(book.id, batchHits[0].pageIndex, 0, pageCount);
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
            book.id,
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
              book.id,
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
      } catch (err) {
        if (isActive()) {
          reportError(String(err));
        }
      } finally {
        if (isActive()) {
          activeSearchSeqRef.current = 0;
          searchInFlightRef.current = false;
          setIsSearching(false);
        }
      }
    },
    [book.id, cancelActiveSearch, pageCount, reportError, requestScrollToPage, visiblePage],
  );

  const scheduleDebouncedSearch = useCallback(
    (rawValue: string) => {
      if (searchDebounceRef.current !== null) {
        window.clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      if (!rawValue.trim()) {
        setSearchHits([]);
        setExecutedQuery('');
        setActiveHitIndex(0);
        setScannedPagesCount(0);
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
    [runBookSearch],
  );

  const stepSearchHit = (delta: 1 | -1) => {
    if (searchHits.length === 0) {
      return;
    }
    const nextIdx = (activeHitIndex + delta + searchHits.length) % searchHits.length;
    setActiveHitIndex(nextIdx);
    requestScrollToPage(book.id, searchHits[nextIdx].pageIndex, 0, pageCount);
  };

  const handleSearchInputChange = (value: string) => {
    setSearchQuery(value);
    cancelActiveSearch();
    scheduleDebouncedSearch(value);
  };

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (composingRef.current || isComposing) {
      return;
    }
    if (searchDebounceRef.current !== null) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    const trimmed = searchQuery.trim();
    if (trimmed && trimmed === executedQuery && searchHits.length > 0 && !isSearching) {
      stepSearchHit(1);
      return;
    }
    void runBookSearch(searchQuery);
  };

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (composingRef.current || isComposing || event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSearchBar();
    }
  };

  const handlePageJumpSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (composingRef.current || isComposing) {
      return;
    }
    const trimmed = pageJumpInput.trim();
    if (!trimmed) {
      return;
    }
    try {
      const resolved = await ashApi.libraryResolvePrintedPage(book.id, trimmed);
      if (unmountedRef.current) {
        return;
      }
      if (resolved !== null) {
        if (visiblePageRef.current !== resolved) {
          pushNavBackEntry({
            pageIndex: visiblePageRef.current,
            scrollOffsetPermille: scrollOffsetPermilleRef.current,
          });
        }
        changePage(resolved);
        return;
      }
    } catch {
      // Fall back to direct 1-based page parsing below
    }

    const parsed = Number.parseInt(trimmed, 10);
    if (Number.isFinite(parsed) && parsed >= 1) {
      const clamped = clampPage(parsed - 1, pageCountRef.current);
      if (visiblePageRef.current !== clamped) {
        pushNavBackEntry({
          pageIndex: visiblePageRef.current,
          scrollOffsetPermille: scrollOffsetPermilleRef.current,
        });
      }
      changePage(clamped);
    }
  };

  const handleTextSelection = useCallback(
    (pageIndex: number, quotedText: string, rects: NormalizedRect[]) => {
      const suggestSeq = ++suggestSeqRef.current;
      clearNativeSelection();
      setCustomTagInput('');
      setHighlightDraft({
        mode: 'create',
        pageIndex,
        rects,
        quotedText,
        colorKey: preferredColor,
        noteText: '',
        termTags: [],
        suggestedTags: [],
      });

      void Promise.resolve(ashApi.librarySuggestTermTags(quotedText))
        .then((suggestions) => {
          if (unmountedRef.current || suggestSeqRef.current !== suggestSeq) {
            return;
          }
          setHighlightDraft((prev) =>
            prev && prev.mode === 'create' ? { ...prev, suggestedTags: suggestions } : prev,
          );
        })
        .catch(() => {});
    },
    [clearNativeSelection, preferredColor],
  );

  const handleSelectHighlight = useCallback(
    (hl: LibraryHighlight) => {
      clearNativeSelection();
      setSelectedHighlightId(hl.id);
      onSelectHighlightRef.current?.(hl.id);
      setCustomTagInput('');
      setHighlightDraft({
        mode: 'edit',
        highlightId: hl.id,
        pageIndex: hl.pageIndex,
        rects: hl.rects,
        quotedText: hl.quotedText,
        colorKey: resolveHighlightColorOption(hl.colorKey).key,
        noteText: hl.noteText,
        termTags: [...hl.termTags],
        suggestedTags: [],
      });

      const suggestSeq = ++suggestSeqRef.current;
      void Promise.resolve(ashApi.librarySuggestTermTags(hl.quotedText))
        .then((suggestions) => {
          if (unmountedRef.current || suggestSeqRef.current !== suggestSeq) {
            return;
          }
          setHighlightDraft((prev) =>
            prev && prev.mode === 'edit' && prev.highlightId === hl.id
              ? { ...prev, suggestedTags: suggestions }
              : prev,
          );
        })
        .catch(() => {});
    },
    [clearNativeSelection],
  );

  const toggleDraftTag = (tag: string) => {
    const clean = tag.trim();
    if (!clean) {
      return;
    }
    setHighlightDraft((prev) => {
      if (!prev) {
        return prev;
      }
      const exists = prev.termTags.some((t) => t.toLowerCase() === clean.toLowerCase());
      const nextTags = exists
        ? prev.termTags.filter((t) => t.toLowerCase() !== clean.toLowerCase())
        : [...prev.termTags, clean];
      return { ...prev, termTags: nextTags };
    });
  };

  const addCustomTagToDraft = () => {
    const clean = customTagInput.trim();
    if (!clean || !highlightDraft) {
      return;
    }
    if (!highlightDraft.termTags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setHighlightDraft((prev) =>
        prev ? { ...prev, termTags: [...prev.termTags, clean] } : prev,
      );
    }
    setCustomTagInput('');
  };

  const handleSaveHighlight = async () => {
    if (!highlightDraft || isSavingHighlight) {
      return;
    }
    setIsSavingHighlight(true);
    setPaneError(null);
    try {
      if (highlightDraft.mode === 'create') {
        const created = await ashApi.libraryCreateHighlight({
          bookId: book.id,
          pageIndex: highlightDraft.pageIndex,
          rects: highlightDraft.rects,
          colorKey: highlightDraft.colorKey,
          quotedText: highlightDraft.quotedText,
          noteText: highlightDraft.noteText,
          termTags: highlightDraft.termTags,
        });
        if (unmountedRef.current) {
          return;
        }
        applyHighlightsList([...highlightsRef.current, created]);
        recordHistory({ kind: 'highlight-create', highlight: created });
        setSelectedHighlightId(created.id);
        onSelectHighlightRef.current?.(created.id);
        closeHighlightDraft();
      } else if (highlightDraft.highlightId) {
        const before = highlightsRef.current.find(
          (item) => item.id === highlightDraft.highlightId,
        );
        const updated = await ashApi.libraryUpdateHighlight(highlightDraft.highlightId, {
          colorKey: highlightDraft.colorKey,
          noteText: highlightDraft.noteText,
          termTags: highlightDraft.termTags,
        });
        if (unmountedRef.current) {
          return;
        }
        const nextList = highlightsRef.current.map((item) =>
          item.id === updated.id ? updated : item,
        );
        applyHighlightsList(nextList);
        if (before) {
          recordHistory({ kind: 'highlight-update', before, after: updated });
        }
        closeHighlightDraft();
      }
    } catch (err) {
      reportError(String(err));
    } finally {
      if (!unmountedRef.current) {
        setIsSavingHighlight(false);
      }
    }
  };

  const handleCreateClozeFromDraft = async () => {
    if (!highlightDraft || isSavingHighlight || !onCreateClozeFromHighlightRef.current) {
      return;
    }
    if (highlightDraft.mode === 'edit' && highlightDraft.highlightId) {
      onCreateClozeFromHighlightRef.current({
        highlightId: highlightDraft.highlightId,
        bookId: book.id,
        bookTitle: book.title,
        pageIndex: highlightDraft.pageIndex,
        quotedText: highlightDraft.quotedText,
        noteText: highlightDraft.noteText,
      });
      closeHighlightDraft();
      return;
    }

    setIsSavingHighlight(true);
    setPaneError(null);
    try {
      const created = await ashApi.libraryCreateHighlight({
        bookId: book.id,
        pageIndex: highlightDraft.pageIndex,
        rects: highlightDraft.rects,
        colorKey: highlightDraft.colorKey,
        quotedText: highlightDraft.quotedText,
        noteText: highlightDraft.noteText,
        termTags: highlightDraft.termTags,
      });
      if (unmountedRef.current) {
        return;
      }
      applyHighlightsList([...highlightsRef.current, created]);
      recordHistory({ kind: 'highlight-create', highlight: created });
      setSelectedHighlightId(created.id);
      onSelectHighlightRef.current?.(created.id);
      closeHighlightDraft();
      onCreateClozeFromHighlightRef.current({
        highlightId: created.id,
        bookId: book.id,
        bookTitle: book.title,
        pageIndex: created.pageIndex,
        quotedText: created.quotedText,
        noteText: created.noteText,
      });
    } catch (err) {
      reportError(String(err));
    } finally {
      if (!unmountedRef.current) {
        setIsSavingHighlight(false);
      }
    }
  };

  const handleQuickCreateHighlight = async (
    target: { pageIndex: number; quotedText: string; rects: NormalizedRect[] },
    colorKey: HighlightColorKey,
  ) => {
    if (isSavingHighlight) {
      return;
    }
    setPreferredColor(colorKey);
    setIsSavingHighlight(true);
    setPaneError(null);
    clearNativeSelection();
    try {
      const created = await ashApi.libraryCreateHighlight({
        bookId: book.id,
        pageIndex: target.pageIndex,
        rects: target.rects,
        colorKey,
        quotedText: target.quotedText,
        noteText: '',
        termTags: [],
      });
      if (unmountedRef.current) {
        return;
      }
      applyHighlightsList([...highlightsRef.current, created]);
      recordHistory({ kind: 'highlight-create', highlight: created });
      setSelectedHighlightId(created.id);
      onSelectHighlightRef.current?.(created.id);
    } catch (err) {
      reportError(String(err));
    } finally {
      if (!unmountedRef.current) {
        setIsSavingHighlight(false);
      }
    }
  };

  const handleDeleteHighlight = async (highlightId: string) => {
    if (isSavingHighlight) {
      return;
    }
    const removed = highlightsRef.current.find((item) => item.id === highlightId);
    setIsSavingHighlight(true);
    setPaneError(null);
    try {
      await ashApi.libraryDeleteHighlight(highlightId);
      if (unmountedRef.current) {
        return;
      }
      applyHighlightsList(highlightsRef.current.filter((item) => item.id !== highlightId));
      if (removed) {
        recordHistory({ kind: 'highlight-delete', highlight: removed });
      }
      if (selectedHighlightId === highlightId) {
        setSelectedHighlightId(null);
        onSelectHighlightRef.current?.(null);
      }
      closeHighlightDraft();
    } catch (err) {
      reportError(String(err));
    } finally {
      if (!unmountedRef.current) {
        setIsSavingHighlight(false);
      }
    }
  };

  const handleSaveBookmark = async (event: FormEvent) => {
    event.preventDefault();
    if (composingRef.current || isComposing || isSavingBookmark) {
      return;
    }
    const cleanLabel = bookmarkLabelInput.trim() || `Trang ${visiblePage + 1}`;
    const existingBookmark = currentPageBookmark;
    setIsSavingBookmark(true);
    setPaneError(null);
    try {
      if (existingBookmark) {
        const updated = await ashApi.libraryUpdateBookmark(existingBookmark.id, cleanLabel);
        if (unmountedRef.current) {
          return;
        }
        applyBookmarksList(
          bookmarksRef.current.map((b) => (b.id === updated.id ? updated : b)),
        );
        recordHistory({ kind: 'bookmark-update', before: existingBookmark, after: updated });
      } else {
        const created = await ashApi.libraryCreateBookmark(book.id, visiblePage, cleanLabel);
        if (unmountedRef.current) {
          return;
        }
        applyBookmarksList(
          [...bookmarksRef.current, created].sort((a, b) => a.pageIndex - b.pageIndex),
        );
        recordHistory({ kind: 'bookmark-create', bookmark: created });
      }
      setBookmarkPopoverOpen(false);
    } catch (err) {
      reportError(String(err));
    } finally {
      if (!unmountedRef.current) {
        setIsSavingBookmark(false);
      }
    }
  };

  const handleRemoveBookmark = async () => {
    if (!currentPageBookmark || isSavingBookmark) {
      return;
    }
    const removed = currentPageBookmark;
    setIsSavingBookmark(true);
    setPaneError(null);
    try {
      await ashApi.libraryDeleteBookmark(removed.id);
      if (unmountedRef.current) {
        return;
      }
      applyBookmarksList(bookmarksRef.current.filter((b) => b.id !== removed.id));
      recordHistory({ kind: 'bookmark-delete', bookmark: removed });
      setBookmarkPopoverOpen(false);
    } catch (err) {
      reportError(String(err));
    } finally {
      if (!unmountedRef.current) {
        setIsSavingBookmark(false);
      }
    }
  };

  // Virtualization window: strictly [visiblePage - 1 .. visiblePage + 1]
  const windowStart = Math.max(0, visiblePage - 1);
  const windowEnd = Math.min(pageCount - 1, visiblePage + 1);

  const highlightsByPage = useMemo(() => {
    const map = new Map<number, LibraryHighlight[]>();
    for (const hl of highlights) {
      const list = map.get(hl.pageIndex);
      if (list) {
        list.push(hl);
      } else {
        map.set(hl.pageIndex, [hl]);
      }
    }
    return map;
  }, [highlights]);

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
  const currentMetrics = metricsByPage[visiblePage];

  return (
    <section
      aria-label={`Trình đọc PDF: ${book.title}`}
      data-scale-permille={scalePermille}
      className="relative flex h-full min-h-0 flex-col overflow-hidden rounded-xl border"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border)',
      }}
    >
      {/* Reader Toolbar */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 border-b ${compact ? 'px-3 py-2' : 'px-4 py-2.5'}`}
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--bg-recessed)',
        }}
      >
        {/* Page navigation + jump */}
        <div className="flex flex-wrap items-center gap-1.5">
          {toolbarLeftSlot}
          {navBackStack.length > 0 && (
            <button
              type="button"
              data-testid="pdf-nav-back-btn"
              onClick={handleNavBack}
              aria-label={`Quay lại trang ${navBackStack[navBackStack.length - 1].pageIndex + 1}`}
              title="Quay lại vị trí trước (Alt+←)"
              className="inline-flex min-h-12 min-w-12 items-center gap-1 rounded-lg border px-2 text-xs font-medium md:min-h-9 md:min-w-0"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span className="font-mono tabular-nums">
                Tr. {navBackStack[navBackStack.length - 1].pageIndex + 1}
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={visiblePage <= 0}
            onClick={() => changePage(visiblePage - 1)}
            aria-label="Trang trước"
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 text-xs font-medium disabled:opacity-40 md:min-h-9 md:min-w-9"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>

          <form onSubmit={(e) => void handlePageJumpSubmit(e)} className="flex items-center gap-1.5">
            <input
              type="text"
              inputMode="text"
              value={pageJumpInput}
              onChange={(e) => setPageJumpInput(e.target.value)}
              onCompositionStart={() => setComposingState(true)}
              onCompositionEnd={() => setComposingState(false)}
              onKeyDown={(e) => {
                if (composingRef.current || isComposing || e.nativeEvent.isComposing || e.keyCode === 229) {
                  return;
                }
                if (e.key === 'Escape') {
                  setPageJumpInput(String(visiblePage + 1));
                  (e.currentTarget as HTMLInputElement).blur();
                }
              }}
              aria-label="Nhảy tới số trang hoặc nhãn trang in"
              title="Nhập số trang PDF hoặc nhãn trang in (ví dụ: iv, 42)"
              className="font-mono tabular-nums min-h-12 w-16 rounded-lg border px-2 text-center text-xs outline-none md:min-h-9"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
            <span
              className="font-mono tabular-nums text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              / {pageCount}
              {currentMetrics?.label && currentMetrics.label !== String(visiblePage + 1)
                ? ` (${currentMetrics.label})`
                : ''}
            </span>
          </form>

          <button
            type="button"
            disabled={visiblePage >= pageCount - 1}
            onClick={() => changePage(visiblePage + 1)}
            aria-label="Trang sau"
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 text-xs font-medium disabled:opacity-40 md:min-h-9 md:min-w-9"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Zoom + Bookmark + Ctrl+F */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            className="flex items-center gap-1"
            title="Giữ Ctrl + lăn chuột để phóng to/thu nhỏ"
          >
            <button
              type="button"
              disabled={scalePermille <= MIN_SCALE_PERMILLE}
              onClick={() => changeScale(scalePermille - SCALE_STEP_PERMILLE)}
              aria-label="Thu nhỏ trang"
              title="Thu nhỏ (Ctrl + -) · Giữ Ctrl + lăn chuột"
              className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 disabled:opacity-40 md:min-h-9 md:min-w-9"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              <ZoomOut size={15} aria-hidden="true" />
            </button>

            {ZOOM_PRESETS.map((preset) => {
              const active = scalePermille === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  data-zoom-preset={preset}
                  onClick={() => changeScale(preset)}
                  aria-pressed={active}
                  className="font-mono tabular-nums min-h-12 min-w-12 rounded-lg border px-2.5 text-xs font-medium md:min-h-9 md:min-w-0"
                  style={{
                    backgroundColor: active ? 'var(--active-pill-bg)' : 'var(--bg-card)',
                    background: active ? 'var(--active-pill-bg)' : undefined,
                    borderColor: active ? 'var(--active-pill-border)' : 'var(--border)',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  {preset / 10}%
                </button>
              );
            })}

            <button
              type="button"
              disabled={scalePermille >= MAX_SCALE_PERMILLE}
              onClick={() => changeScale(scalePermille + SCALE_STEP_PERMILLE)}
              aria-label="Phóng to trang"
              title="Phóng to (Ctrl + +) · Giữ Ctrl + lăn chuột"
              className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 disabled:opacity-40 md:min-h-9 md:min-w-9"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              <ZoomIn size={15} aria-hidden="true" />
            </button>

            {!(ZOOM_PRESETS as readonly number[]).includes(scalePermille) && (
              <button
                type="button"
                data-testid="pdf-custom-zoom-badge"
                onClick={() => changeScale(1000)}
                title="Bấm để về 100% (Ctrl+0) · Giữ Ctrl + lăn chuột"
                className="font-mono tabular-nums min-h-12 rounded-lg border px-2 text-xs font-medium md:min-h-9"
                style={{
                  background: 'var(--active-pill-bg)',
                  borderColor: 'var(--active-pill-border)',
                  color: 'var(--text-primary)',
                }}
              >
                {Math.round(scalePermille / 10)}%
              </button>
            )}

            {scalePermille >= QUAD_TILE_THRESHOLD_PERMILLE && (
              <span
                className="font-mono tabular-nums hidden rounded px-1.5 py-0.5 text-[11px] font-medium lg:inline-block"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                Quad 2×2
              </span>
            )}
          </div>

          <button
            type="button"
            data-testid="pdf-undo-btn"
            disabled={
              undoStack.length === 0 ||
              isReplayingHistory ||
              isSavingHighlight ||
              isSavingBookmark
            }
            onClick={() => void handleUndo()}
            aria-label="Hoàn tác (Ctrl+Z)"
            title="Hoàn tác (Ctrl+Z) · Làm lại (Ctrl+Y / Ctrl+Shift+Z)"
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 text-xs font-medium disabled:opacity-40 md:min-h-9 md:min-w-9"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border)',
              color: 'var(--text-secondary)',
            }}
          >
            <Undo2 size={14} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={openBookmarkPopover}
            aria-pressed={Boolean(currentPageBookmark)}
            aria-label={currentPageBookmark ? 'Chỉnh sửa dấu trang' : 'Đánh dấu trang này'}
            className="inline-flex min-h-12 min-w-12 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium md:min-h-9 md:min-w-0"
            style={{
              backgroundColor: currentPageBookmark ? 'var(--accent-soft)' : 'var(--bg-card)',
              borderColor: currentPageBookmark ? 'var(--accent)' : 'var(--border)',
              color: currentPageBookmark ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <Bookmark size={14} aria-hidden="true" />
            {!compact && (
              <span>{currentPageBookmark ? 'Đã đánh dấu' : 'Dấu trang'}</span>
            )}
          </button>

          <button
            type="button"
            data-testid="pdf-search-toggle"
            onClick={() => {
              if (searchOpen) {
                closeSearchBar();
              } else {
                clearNativeSelection();
                setSearchOpen(true);
                requestAnimationFrame(() => searchInputRef.current?.focus());
              }
            }}
            aria-pressed={searchOpen}
            aria-label="Tìm trong sách (Ctrl+F)"
            className="inline-flex min-h-12 min-w-12 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium md:min-h-9 md:min-w-0"
            style={{
              backgroundColor: searchOpen ? 'var(--bg-raised)' : 'var(--bg-card)',
              borderColor: searchOpen ? 'var(--border-strong)' : 'var(--border)',
              color: searchOpen ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
          >
            <Search size={14} aria-hidden="true" />
            {!compact && <span className="keycap hidden md:inline-flex">Ctrl+F</span>}
          </button>
        </div>
      </div>

      {/* Inline Bookmark Popover */}
      {bookmarkPopoverOpen && (
        <form
          onSubmit={(e) => void handleSaveBookmark(e)}
          className="flex flex-wrap items-center gap-2 border-b px-4 py-2"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--bg-sidebar)',
          }}
        >
          <Bookmark size={14} style={{ color: 'var(--accent)' }} aria-hidden="true" />
          <input
            type="text"
            value={bookmarkLabelInput}
            onChange={(e) => setBookmarkLabelInput(e.target.value)}
            onCompositionStart={() => setComposingState(true)}
            onCompositionEnd={() => setComposingState(false)}
            onKeyDown={(e) => {
              if (composingRef.current || isComposing || e.nativeEvent.isComposing || e.keyCode === 229) {
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setBookmarkPopoverOpen(false);
              }
            }}
            placeholder="Nhãn dấu trang (từ 4 ký tự để lập chỉ mục thuật ngữ)..."
            aria-label="Nhãn dấu trang"
            className="min-h-12 min-w-0 flex-1 rounded-lg border px-3 text-xs outline-none md:min-h-9"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />
          <button
            type="submit"
            disabled={isSavingBookmark}
            className="primary-btn md:h-9"
          >
            {currentPageBookmark ? 'Cập nhật' : 'Lưu dấu trang'}
          </button>
          {currentPageBookmark && (
            <button
              type="button"
              disabled={isSavingBookmark}
              onClick={() => void handleRemoveBookmark()}
              className="ghost-btn md:h-9"
              style={{ color: 'var(--danger)' }}
            >
              Gỡ dấu trang
            </button>
          )}
          <button
            type="button"
            onClick={() => setBookmarkPopoverOpen(false)}
            aria-label="Đóng khung dấu trang"
            className="ghost-btn min-w-12 md:h-9 md:min-w-9"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </form>
      )}

      {/* Ctrl+F In-Book Search Bar */}
      {searchOpen && (
        <div
          className="flex flex-col gap-2 border-b px-4 py-2"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--bg-sidebar)',
          }}
        >
          <form onSubmit={handleSearchSubmit} className="flex flex-wrap items-center gap-2">
            <Search size={14} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
            <input
              ref={searchInputRef}
              data-testid="pdf-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => handleSearchInputChange(e.target.value)}
              onCompositionStart={() => setComposingState(true)}
              onCompositionEnd={(e) => {
                setComposingState(false);
                scheduleDebouncedSearch(e.currentTarget.value);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Tìm trong sách (có dấu hoặc không dấu)..."
              aria-label="Tìm văn bản trong sách PDF"
              className="min-h-12 min-w-0 flex-1 rounded-lg border px-3 text-xs outline-none md:min-h-9"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />

            <button type="submit" className="secondary-btn md:h-9">
              Tìm
            </button>

            <span
              className="font-mono tabular-nums text-xs"
              style={{ color: 'var(--text-muted)' }}
            >
              {isSearching
                ? `Đang quét ${scannedPagesCount}/${pageCount}...`
                : searchHits.length > 0
                  ? `${activeHitIndex + 1} / ${searchHits.length}`
                  : executedQuery
                    ? '0 kết quả'
                    : ''}
            </span>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={searchHits.length === 0}
                onClick={() => stepSearchHit(-1)}
                aria-label="Kết quả trước"
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border disabled:opacity-40 md:min-h-9 md:min-w-9"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              >
                <ChevronUp size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={searchHits.length === 0}
                onClick={() => stepSearchHit(1)}
                aria-label="Kết quả tiếp theo"
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border disabled:opacity-40 md:min-h-9 md:min-w-9"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              >
                <ChevronDown size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={closeSearchBar}
                aria-label="Đóng thanh tìm kiếm"
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border md:min-h-9 md:min-w-9"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-muted)',
                }}
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
          </form>

          {activeHit && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--bg-card)',
              }}
            >
              <span className="min-w-0 flex-1 truncate" style={{ color: 'var(--text-secondary)' }}>
                {activeHit.snippet}
              </span>
              <span
                className="font-mono tabular-nums shrink-0 text-[11px]"
                style={{ color: 'var(--accent)' }}
              >
                tr. {activeHit.pageIndex + 1}
                {activeHit.pageLabel && activeHit.pageLabel !== String(activeHit.pageIndex + 1)
                  ? ` (${activeHit.pageLabel})`
                  : ''}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Error banner */}
      {paneError && (
        <div
          className="flex items-center justify-between gap-2 border-b px-4 py-2 text-xs"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--danger-soft)',
            color: 'var(--danger)',
          }}
        >
          <span className="min-w-0 break-words">{paneError}</span>
          <button
            type="button"
            onClick={() => setPaneError(null)}
            aria-label="Ẩn thông báo lỗi"
            className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-md md:min-h-7 md:min-w-7"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Virtualized Multi-Page Scroll Viewport */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-auto p-3 md:p-4"
        style={{ backgroundColor: 'var(--bg-recessed)' }}
      >
        <div
          className="mx-auto flex flex-col items-center gap-4"
          style={{ minHeight: `${pageLayoutSlots.totalHeightPx}px` }}
        >
          {pageLayoutSlots.slots.map((slot) => {
            const idx = slot.pageIndex;
            const isBookReady = openedBookKey === book.id;
            const inWindow = isBookReady && idx >= windowStart && idx <= windowEnd;
            if (!inWindow) {
              return (
                <div
                  key={`placeholder-${idx}`}
                  data-page-placeholder={idx}
                  aria-hidden="true"
                  className="shrink-0 rounded-sm border border-dashed"
                  style={{
                    width: `${slot.widthPx}px`,
                    height: `${slot.heightPx}px`,
                    borderColor: 'var(--border)',
                    backgroundColor: 'var(--bg-card)',
                  }}
                />
              );
            }

            const metrics: PdfPageMetrics = metricsByPage[idx] ?? {
              pageIndex: idx,
              widthPt: fallbackDims.widthPt,
              heightPt: fallbackDims.heightPt,
              label: null,
            };
            const pageHighlights = highlightsByPage.get(idx) ?? [];
            const pageSearchInfo = searchRectsByPage.get(idx);

            return (
              <PdfPageCanvas
                key={`page-${book.id}-${idx}`}
                bookId={book.id}
                metrics={metrics}
                scalePermille={scalePermille}
                renderScalePermille={renderScalePermille}
                displayWidthPx={slot.widthPx}
                displayHeightPx={slot.heightPx}
                highlights={pageHighlights}
                activeHighlightId={selectedHighlightId}
                searchRects={pageSearchInfo?.rects}
                activeSearchRect={pageSearchInfo?.hasActiveHit}
                onSelectHighlight={handleSelectHighlight}
                onActivateLink={(link, srcPage) => void handleActivatePdfLink(link, srcPage)}
                onTextSelection={handleTextSelection}
                onTouchSelectionChange={handleTouchSelectionChange}
                disableSelection={Boolean(highlightDraft)}
                onPageTap={onPageTap ? () => onPageTap() : undefined}
                onError={reportError}
              />
            );
          })}
        </div>
      </div>

      {/* Non-shifting Undo/Redo Toast */}
      {undoToast && (
        <div
          data-testid="pdf-undo-toast"
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute top-14 right-3 z-40 rounded-lg border px-2.5 py-1.5 text-xs font-medium shadow-md"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-primary)',
          }}
        >
          {undoToast}
        </div>
      )}

      {/* Compact Floating Selection Pill (zero layout shift) */}
      {!highlightDraft && pendingTouchSelection && (
        <div
          data-testid="pdf-selection-popover"
          onMouseUp={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-1/2 z-40 flex max-w-[min(100%-24px,calc(100vw-1.5rem))] -translate-x-1/2 flex-wrap items-center gap-1.5 rounded-full border px-2.5 py-1.5 shadow-lg"
          style={{
            borderColor: 'var(--border-strong)',
            backgroundColor: 'var(--bg-card)',
          }}
        >
          <div className="flex items-center gap-1" role="group" aria-label="Tô nhanh 5 màu">
            {HIGHLIGHT_COLOR_OPTIONS.map((option) => (
              <button
                key={option.key}
                type="button"
                data-testid={`quick-hl-${option.key}`}
                disabled={isSavingHighlight}
                aria-label={`Highlight nhanh màu ${option.label}`}
                title={`Highlight nhanh màu ${option.label}`}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  capturingTouchBtnRef.current = true;
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  capturingTouchBtnRef.current = true;
                }}
                onTouchStart={(e) => {
                  e.stopPropagation();
                  capturingTouchBtnRef.current = true;
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  const captured = pendingTouchRef.current ?? pendingTouchSelection;
                  if (captured) {
                    void handleQuickCreateHighlight(captured, option.key);
                  }
                }}
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-full border transition-transform hover:scale-110 md:h-7 md:w-7 md:min-h-7 md:min-w-7"
                style={{
                  borderColor: preferredColor === option.key ? option.swatchVar : 'var(--border)',
                  backgroundColor: 'var(--bg-recessed)',
                }}
              >
                <span
                  className="h-3.5 w-3.5 rounded-full"
                  style={{ backgroundColor: option.swatchVar }}
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>

          <span
            className="h-4 w-px shrink-0"
            style={{ backgroundColor: 'var(--border)' }}
            aria-hidden="true"
          />

          <button
            type="button"
            aria-label="Sao chép đoạn đã chọn"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              capturingTouchBtnRef.current = true;
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              capturingTouchBtnRef.current = true;
            }}
            onClick={(e) => {
              e.stopPropagation();
              const captured = pendingTouchRef.current ?? pendingTouchSelection;
              if (captured) {
                void Promise.resolve(navigator.clipboard?.writeText(captured.quotedText)).catch(
                  () => {},
                );
              }
              clearNativeSelection();
            }}
            className="ghost-btn min-h-12 px-2.5 text-xs md:min-h-7"
          >
            <Copy size={13} aria-hidden="true" />
            <span>Sao chép</span>
          </button>

          <button
            type="button"
            data-testid={`touch-highlight-btn-${pendingTouchSelection.pageIndex}`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              capturingTouchBtnRef.current = true;
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              capturingTouchBtnRef.current = true;
            }}
            onTouchStart={(e) => {
              e.stopPropagation();
              capturingTouchBtnRef.current = true;
            }}
            onClick={(e) => {
              e.stopPropagation();
              const captured = pendingTouchRef.current ?? pendingTouchSelection;
              clearNativeSelection();
              if (captured) {
                handleTextSelection(captured.pageIndex, captured.quotedText, captured.rects);
              }
            }}
            className="secondary-btn min-h-12 min-w-12 shrink-0 px-3 text-xs font-medium md:min-h-7 md:min-w-0"
          >
            <Highlighter size={13} aria-hidden="true" />
            <span>Tạo highlight</span>
          </button>

          <button
            type="button"
            aria-label="Bỏ chọn văn bản"
            onClick={(e) => {
              e.stopPropagation();
              clearNativeSelection();
            }}
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-full md:h-7 md:w-7 md:min-h-7 md:min-w-7"
            style={{ color: 'var(--text-muted)' }}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Highlight Note / Edit Dock (bottom-docked, opened on explicit click or existing highlight tap) */}
      {highlightDraft && (
        <div
          role="dialog"
          aria-label="Tạo hoặc chỉnh sửa highlight và ghi chú lề"
          className="flex max-h-[50%] max-w-full shrink-0 flex-col gap-2.5 overflow-y-auto border-t px-4 py-2.5 pb-24 md:max-h-[45%] md:gap-3 md:py-3 md:pb-3"
          style={{
            borderColor: 'var(--border-strong)',
            backgroundColor: 'var(--bg-sidebar)',
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-xs font-medium">
              <Highlighter size={14} style={{ color: 'var(--accent)' }} aria-hidden="true" />
              <span>
                {highlightDraft.mode === 'create'
                  ? `Đánh dấu đoạn trích (trang ${highlightDraft.pageIndex + 1})`
                  : `Chỉnh sửa highlight (trang ${highlightDraft.pageIndex + 1})`}
              </span>
            </div>
            <button
              type="button"
              onClick={closeHighlightDraft}
              aria-label="Đóng khung ghi chú highlight"
              className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-md md:min-h-7 md:min-w-7"
              style={{ color: 'var(--text-muted)' }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          <p
            className="reading-copy line-clamp-2 rounded-md border px-2.5 py-1.5 text-xs"
            style={{
              borderColor: 'var(--border)',
              backgroundColor: 'var(--bg-card)',
              color: 'var(--text-secondary)',
            }}
          >
            {highlightDraft.quotedText}
          </p>

          {/* 5 Highlight Colors */}
          <div className="flex flex-wrap items-center gap-2">
            {HIGHLIGHT_COLOR_OPTIONS.map((option) => {
              const selected = highlightDraft.colorKey === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  data-hl-color={option.key}
                  aria-pressed={selected}
                  onClick={() => {
                    setPreferredColor(option.key);
                    setHighlightDraft((prev) =>
                      prev ? { ...prev, colorKey: option.key } : prev,
                    );
                  }}
                  className="inline-flex min-h-12 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium md:min-h-9"
                  style={{
                    backgroundColor: selected ? 'var(--bg-card)' : 'var(--bg-recessed)',
                    borderColor: selected ? option.swatchVar : 'var(--border)',
                    color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  <span
                    className="h-3 w-3 rounded-full"
                    style={{ backgroundColor: option.swatchVar }}
                    aria-hidden="true"
                  />
                  <span>{option.label}</span>
                </button>
              );
            })}
          </div>

          {/* Margin Note */}
          <textarea
            rows={2}
            value={highlightDraft.noteText}
            onChange={(e) =>
              setHighlightDraft((prev) => (prev ? { ...prev, noteText: e.target.value } : prev))
            }
            onCompositionStart={() => setComposingState(true)}
            onCompositionEnd={() => setComposingState(false)}
            onKeyDown={(e) => {
              if (composingRef.current || isComposing || e.nativeEvent.isComposing || e.keyCode === 229) {
                return;
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                closeHighlightDraft();
              }
            }}
            placeholder="Ghi chú lề lâm sàng (tiếng Việt Telex/VNI an toàn)..."
            aria-label="Ghi chú lề"
            className="w-full rounded-lg border p-2.5 text-xs outline-none"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />

          {/* Term Tags + Suggestions */}
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {highlightDraft.termTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleDraftTag(tag)}
                  className="inline-flex min-h-12 items-center gap-1 rounded-md border px-2 text-xs font-medium md:min-h-8"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    borderColor: 'var(--accent)',
                    color: 'var(--text-primary)',
                  }}
                  title="Bấm để gỡ thẻ thuật ngữ"
                >
                  <span>{tag}</span>
                  <X size={12} aria-hidden="true" />
                </button>
              ))}
              {highlightDraft.suggestedTags
                .filter(
                  (sug) =>
                    !highlightDraft.termTags.some((t) => t.toLowerCase() === sug.toLowerCase()),
                )
                .map((sug) => (
                  <button
                    key={sug}
                    type="button"
                    onClick={() => toggleDraftTag(sug)}
                    className="inline-flex min-h-12 items-center gap-1 rounded-md border border-dashed px-2 text-xs md:min-h-8"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-secondary)',
                    }}
                    title="Gợi ý thuật ngữ từ trích đoạn"
                  >
                    <Plus size={12} aria-hidden="true" />
                    <span>{sug}</span>
                  </button>
                ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={customTagInput}
                onChange={(e) => setCustomTagInput(e.target.value)}
                onCompositionStart={() => setComposingState(true)}
                onCompositionEnd={() => setComposingState(false)}
                onKeyDown={(e) => {
                  if (composingRef.current || isComposing || e.nativeEvent.isComposing || e.keyCode === 229) {
                    return;
                  }
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addCustomTagToDraft();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    closeHighlightDraft();
                  }
                }}
                placeholder="Thêm thẻ thuật ngữ (ví dụ: Đường thở khó)..."
                aria-label="Thêm thẻ thuật ngữ"
                className="min-h-12 min-w-0 flex-1 rounded-lg border px-2.5 text-xs outline-none md:min-h-9"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="button"
                onClick={addCustomTagToDraft}
                className="ghost-btn md:h-9"
              >
                <Plus size={13} aria-hidden="true" />
                <span>Thêm thẻ</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {highlightDraft.mode === 'edit' && highlightDraft.highlightId ? (
              <button
                type="button"
                disabled={isSavingHighlight}
                onClick={() => void handleDeleteHighlight(highlightDraft.highlightId!)}
                className="ghost-btn md:h-9"
                style={{ color: 'var(--danger)' }}
              >
                <Trash2 size={13} aria-hidden="true" />
                <span>Xóa highlight</span>
              </button>
            ) : (
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Thẻ thuật ngữ sẽ xuất hiện trực tiếp trong KnowledgeIndex.
              </span>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {onCreateClozeFromHighlight && (
                <button
                  type="button"
                  disabled={isSavingHighlight}
                  onClick={() => void handleCreateClozeFromDraft()}
                  className="secondary-btn md:h-9"
                >
                  {highlightDraft.mode === 'edit' ? 'Tạo thẻ Cloze' : 'Lưu & Tạo Cloze'}
                </button>
              )}
              <button
                type="button"
                onClick={closeHighlightDraft}
                className="ghost-btn md:h-9"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={isSavingHighlight}
                onClick={() => void handleSaveHighlight()}
                className="primary-btn md:h-9"
              >
                {isSavingHighlight ? 'Đang lưu...' : 'Lưu highlight'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
