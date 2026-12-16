import {
  type FormEvent,
  type MutableRefObject,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ashApi,
  type LibraryBookmark,
  type LibraryHighlight,
  type PdfPageLink,
  type PdfPageMetrics,
} from '../../lib/tauriApi';
import { type NavHistoryEntry, clampPage, clampScale } from './PdfReaderToolbar';

// Sequence rapid close/reopen of the same book, including StrictMode remounts.
// A close that completes late must not invalidate the next reader's PDF handle.
const closingBooks = new Map<string, Promise<void>>();

const PAGE_GAP_PX = 16;
const METRICS_BATCH_SIZE = 200;
const POSITION_SAVE_DEBOUNCE_MS = 350;
const MAX_NAV_HISTORY = 30;
const EMPTY_METRICS_BY_PAGE: Record<number, PdfPageMetrics> = {};

export type PdfFitMode = 'page' | 'trim' | 'col-left' | 'col-right' | 'manual';
export const TRIM_SCALE_PERMILLE = 1180;
export const COLUMN_SNAP_SCALE_PERMILLE = 1850;

function fitModeScale(mode: Exclude<PdfFitMode, 'manual'>): number {
  if (mode === 'trim') return TRIM_SCALE_PERMILLE;
  if (mode === 'col-left' || mode === 'col-right') return COLUMN_SNAP_SCALE_PERMILLE;
  return 1000;
}

function fitModeFractionX(mode: PdfFitMode): number | null {
  if (mode === 'trim') return 0.5;
  if (mode === 'col-left') return 0.295;
  if (mode === 'col-right') return 0.705;
  return null;
}

function resolvePersistedZoom(mode: PdfFitMode, zoomPermille: number): number {
  return mode === 'trim' || mode === 'col-left' || mode === 'col-right' ? 1000 : zoomPermille;
}

export interface UsePdfViewportScrollOptions {
  bookId: string;
  bookPageCount: number;
  compact: boolean;
  portraitAutoTrimCapable?: boolean;
  jumpToPage: number | null;
  jumpSeq: number;
  jumpOffset?: number;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  unmountedRef: MutableRefObject<boolean>;
  bookOpenGenRef: MutableRefObject<number>;
  composingRef: MutableRefObject<boolean>;
  isComposing: boolean;
  onCurrentPageChangeRef: MutableRefObject<((pageIndex: number) => void) | undefined>;
  onBookOpenedRef: MutableRefObject<((bookId: string) => void) | undefined>;
  jumpToPageRef: MutableRefObject<number | null>;
  clearNativeSelectionRef: MutableRefObject<() => void>;
  showUndoToastRef: MutableRefObject<(message: string) => void>;
  onResetBookAuxStateRef: MutableRefObject<() => void>;
  onApplyLoadedAnnotationsRef: MutableRefObject<
    (highlights: LibraryHighlight[], bookmarks: LibraryBookmark[]) => void
  >;
  setPaneError: (msg: string | null) => void;
  reportError: (msg: string) => void;
}

export function usePdfViewportScroll({
  bookId,
  bookPageCount,
  compact,
  portraitAutoTrimCapable = false,
  jumpToPage,
  jumpSeq,
  jumpOffset,
  scrollContainerRef,
  unmountedRef,
  bookOpenGenRef,
  composingRef,
  isComposing,
  onCurrentPageChangeRef,
  onBookOpenedRef,
  jumpToPageRef,
  clearNativeSelectionRef,
  showUndoToastRef,
  onResetBookAuxStateRef,
  onApplyLoadedAnnotationsRef,
  setPaneError,
  reportError,
}: UsePdfViewportScrollOptions) {
  const programmaticTop = useRef<number | null>(null);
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

  const wheelRenderTimerRef = useRef<number | null>(null);
  const fetchedWindowsRef = useRef<Set<number>>(new Set());
  const scrollRequestSeqRef = useRef<number>(0);
  const prevExternalJumpRef = useRef<{ bookId: string; page: number; seq: number } | null>(null);

  const [openedMeta, setOpenedMeta] = useState<{
    bookId: string;
    pageCount: number;
    widthPt: number;
    heightPt: number;
  } | null>(null);
  const [metricsState, setMetricsState] = useState<{
    bookId: string;
    byPage: Record<number, PdfPageMetrics>;
  }>({ bookId, byPage: {} });
  const [containerWidth, setContainerWidth] = useState<number>(compact ? 380 : 760);

  const pageCount =
    openedMeta?.bookId === bookId ? openedMeta.pageCount : Math.max(1, bookPageCount);
  const pageCountRef = useRef<number>(pageCount);
  pageCountRef.current = pageCount;
  const bookPageCountRef = useRef<number>(bookPageCount);
  bookPageCountRef.current = bookPageCount;

  const fallbackDims = useMemo(
    () =>
      openedMeta?.bookId === bookId
        ? { widthPt: openedMeta.widthPt, heightPt: openedMeta.heightPt }
        : { widthPt: 612, heightPt: 792 },
    [openedMeta, bookId],
  );
  const metricsByPage =
    metricsState.bookId === bookId ? metricsState.byPage : EMPTY_METRICS_BY_PAGE;

  const jumpOffsetRef = useRef(jumpOffset ?? 0);
  jumpOffsetRef.current = jumpOffset ?? 0;
  const [visiblePage, setVisiblePage] = useState<number>(() =>
    clampPage(jumpToPage ?? 0, Math.max(1, bookPageCount)),
  );
  const [scrollOffsetPermille, setScrollOffsetPermille] = useState<number>(0);
  const [scalePermille, setScalePermille] = useState<number>(1000);
  const [renderScalePermille, setRenderScalePermille] = useState<number>(1000);
  const [fitMode, setFitMode] = useState<PdfFitMode>('page');
  const fitModeRef = useRef<PdfFitMode>(fitMode);
  fitModeRef.current = fitMode;
  const portraitUserPinnedPageRef = useRef<boolean>(false);
  const isPortraitTouch = Boolean(
    portraitAutoTrimCapable && containerWidth > 0 && containerWidth < 760,
  );
  const prevPortraitTouchRef = useRef<boolean>(isPortraitTouch);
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
    anchor?: { x: number; y: number; fractionX: number; centerX?: boolean };
  } | null>(null);
  const [pageJumpInput, setPageJumpInput] = useState<string>(() =>
    String(clampPage(jumpToPage ?? 0, Math.max(1, bookPageCount)) + 1),
  );

  const [navBackStack, setNavBackStack] = useState<NavHistoryEntry[]>([]);
  const navBackStackRef = useRef<NavHistoryEntry[]>([]);
  const navForwardStackRef = useRef<NavHistoryEntry[]>([]);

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

  // Unmount flush for dirty position & wheel render timer
  useEffect(() => {
    return () => {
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
      if (wheelRenderTimerRef.current !== null) {
        window.clearTimeout(wheelRenderTimerRef.current);
        wheelRenderTimerRef.current = null;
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
  }, [scrollContainerRef]);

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
    const horizontalPad = !compact && containerWidth > 0 && containerWidth < 760 ? 8 : 32;
    const availW = Math.max(240, Math.min(920, containerWidth - horizontalPad));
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
  }, [pageCount, metricsByPage, fallbackDims, containerWidth, scalePermille, compact]);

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

  // Giữ đích hiện tại theo trang, tỷ lệ trong trang và khoảng cách tới mép khung.
  // Kích thước tải muộn của các trang trước có thể làm lệch cả nghìn pixel.
  // Đích mới (kể cả thao tác cuộn tay) luôn thay thế trích dẫn ban đầu.
  const readingAnchor = useRef<{
    bookId: string;
    pageIndex: number;
    offsetPermille: number;
    insetPx: number;
  } | null>(null);
  const previousLayout = useRef(pageLayoutSlots);
  useLayoutEffect(() => {
    const layoutChanged = previousLayout.current !== pageLayoutSlots;
    previousLayout.current = pageLayoutSlots;
    if (!pendingScroll && !layoutChanged) return;
    if (pendingScroll) {
      readingAnchor.current = {
        bookId: pendingScroll.bookId,
        pageIndex: pendingScroll.pageIndex,
        offsetPermille: pendingScroll.offsetPermille,
        insetPx: pendingScroll.anchor?.y ?? 12,
      };
    }
    const target = readingAnchor.current;
    const container = scrollContainerRef.current;
    if (!container || !target || target.bookId !== bookId) return;
    const slot = pageLayoutSlots.slots[target.pageIndex];
    if (!slot) return;

    const anchor = pendingScroll?.anchor;
    const targetFractionX = fitModeFractionX(fitModeRef.current);
    if (targetFractionX !== null && (!anchor || anchor.centerX)) {
      const left = (container.scrollWidth - slot.widthPx) / 2;
      container.scrollLeft = Math.max(
        0,
        Math.round(left + targetFractionX * slot.widthPx - container.clientWidth / 2),
      );
    } else if (fitModeRef.current === 'page' && pendingScroll) {
      container.scrollLeft = 0;
    } else if (anchor) {
      const left = (container.scrollWidth - slot.widthPx) / 2;
      container.scrollLeft = left + anchor.fractionX * slot.widthPx - anchor.x;
    }
    const offsetPx = Math.round((target.offsetPermille / 1000) * slot.heightPx);
    container.scrollTop = Math.max(0, slot.topPx - target.insetPx + offsetPx);
    // Chỉ bỏ qua sự kiện do chính lần đặt vị trí này, không nuốt cuộn tay cùng khung hình.
    programmaticTop.current = container.scrollTop;
    if (pendingScroll) setPendingScroll(null);
  }, [pendingScroll, bookId, pageLayoutSlots, scrollContainerRef]);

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
    [bookOpenGenRef, unmountedRef],
  );

  // Open book when bookId changes
  useEffect(() => {
    flushDirtyPosition();
    onResetBookAuxStateRef.current();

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
    setMetricsState({ bookId, byPage: {} });
    setPaneError(null);
    updateNavBackStack([]);
    updateNavForwardStack([]);
    if (wheelRenderTimerRef.current !== null) {
      window.clearTimeout(wheelRenderTimerRef.current);
      wheelRenderTimerRef.current = null;
    }
    scalePermilleRef.current = 1000;
    fitModeRef.current = 'page';
    portraitUserPinnedPageRef.current = false;
    setFitMode('page');
    setScalePermille(1000);
    setRenderScalePermille(1000);
    requestScrollToPage(bookId, initialTarget, 0, rawCount);

    const previousClose = closingBooks.get(bookId);
    const opening = previousClose
      ? previousClose.then(() => ashApi.libraryOpenBook(bookId))
      : ashApi.libraryOpenBook(bookId);
    Promise.all([
      opening,
      ashApi.libraryListHighlights(bookId),
      ashApi.libraryListBookmarks(bookId),
    ])
      .then(([openDto, loadedHighlights, loadedBookmarks]) => {
        if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
          return;
        }
        const realCount = Math.max(1, openDto.metadata.pageCount || bookPageCountRef.current);
        onBookOpenedRef.current?.(bookId);
        setOpenedMeta({
          bookId,
          pageCount: realCount,
          widthPt: openDto.metadata.firstPageWidthPt || 612,
          heightPt: openDto.metadata.firstPageHeightPt || 792,
        });
        onApplyLoadedAnnotationsRef.current(loadedHighlights, loadedBookmarks);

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
            : jumpOffsetRef.current;

        if (!hasJump && openDto.position) {
          const nextZoom = clampScale(openDto.position.zoomPermille);
          const nextFit: PdfFitMode = nextZoom === 1000 ? 'page' : 'manual';
          scalePermilleRef.current = nextZoom;
          fitModeRef.current = nextFit;
          setFitMode(nextFit);
          setScalePermille(nextZoom);
          setRenderScalePermille(nextZoom);
        }

        requestScrollToPage(bookId, resolvedPage, resolvedOffset, realCount);
        ensureMetricsWindow(bookId, resolvedPage, realCount, openGen);
        positionLoadedRef.current = true;
        setOpenedBookKey(bookId);
      })
      .catch((err) => {
        if (!unmountedRef.current && bookOpenGenRef.current === openGen) {
          reportError(String(err));
        }
      });

    return () => {
      // Compact panes already release their handle in the evidence/workbench owner.
      if (compact) return;
      const closing = opening.then(() => ashApi.libraryCloseBook(bookId)).catch(() => {});
      closingBooks.set(bookId, closing);
      void closing.then(() => {
        if (closingBooks.get(bookId) === closing) closingBooks.delete(bookId);
      });
    };
  }, [
    bookId,
    compact,
    bookOpenGenRef,
    ensureMetricsWindow,
    flushDirtyPosition,
    jumpToPageRef,
    onApplyLoadedAnnotationsRef,
    onBookOpenedRef,
    onResetBookAuxStateRef,
    reportError,
    requestScrollToPage,
    setPaneError,
    unmountedRef,
    updateNavBackStack,
    updateNavForwardStack,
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
      prevHandled.bookId !== bookId ||
      prevHandled.page !== jumpToPage ||
      prevHandled.seq !== jumpSeq;
    prevExternalJumpRef.current = { bookId, page: jumpToPage, seq: jumpSeq };
    if (
      isNewSignal &&
      openedBookKeyRef.current === bookId &&
      positionLoadedRef.current &&
      visiblePageRef.current !== clampedTarget
    ) {
      pushNavBackEntry({
        pageIndex: visiblePageRef.current,
        scrollOffsetPermille: scrollOffsetPermilleRef.current,
      });
    }
    requestScrollToPage(bookId, jumpToPage, jumpOffsetRef.current, pageCount);
  }, [bookId, jumpToPage, jumpSeq, pageCount, pushNavBackEntry, requestScrollToPage]);

  // Both neighbours are already mounted by the virtual window. Requesting the
  // same PNGs via native prefetch can occupy the PDF worker before the main page.
  useEffect(() => {
    onCurrentPageChangeRef.current?.(visiblePage);
    if (openedBookKey !== bookId) {
      return;
    }
    ensureMetricsWindow(bookId, visiblePage, pageCount, bookOpenGenRef.current);
    if (visiblePage + 1 < pageCount) {
      ensureMetricsWindow(bookId, visiblePage + 1, pageCount, bookOpenGenRef.current);
    }
  }, [
    bookId,
    bookOpenGenRef,
    ensureMetricsWindow,
    onCurrentPageChangeRef,
    openedBookKey,
    pageCount,
    visiblePage,
  ]);

  // Debounced (350ms) save of reading position after user interaction
  const schedulePositionSave = useCallback(
    (nextPage: number, nextOffsetPermille: number, nextZoomPermille: number) => {
      if (!positionLoadedRef.current) {
        return;
      }
      const zoomToSave = resolvePersistedZoom(fitModeRef.current, nextZoomPermille);
      dirtyPositionRef.current = {
        bookId,
        pageIndex: nextPage,
        scrollOffsetPermille: nextOffsetPermille,
        zoomPermille: zoomToSave,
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
    [bookId, unmountedRef],
  );

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || pageLayoutSlots.slots.length === 0) {
      return;
    }
    if (el.scrollTop === programmaticTop.current) return;
    programmaticTop.current = null;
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

    readingAnchor.current = {
      bookId,
      pageIndex: foundPage,
      offsetPermille: foundOffsetPermille,
      insetPx: Math.max(0, pageLayoutSlots.slots[foundPage].topPx - el.scrollTop),
    };
    if (foundPage !== visiblePage) {
      setVisiblePage(foundPage);
      setPageJumpInput(String(foundPage + 1));
    }
    setScrollOffsetPermille(foundOffsetPermille);
    schedulePositionSave(foundPage, foundOffsetPermille, scalePermille);
  }, [bookId, pageLayoutSlots.slots, scalePermille, schedulePositionSave, scrollContainerRef, visiblePage]);

  const changePage = useCallback(
    (targetPage: number) => {
      const clamped = clampPage(targetPage, pageCount);
      requestScrollToPage(bookId, clamped, 0, pageCount);
      schedulePositionSave(clamped, 0, scalePermille);
    },
    [bookId, pageCount, requestScrollToPage, schedulePositionSave, scalePermille],
  );

  const changeScale = useCallback(
    (nextScale: number, immediateRender = true, point?: { x: number; y: number }) => {
      const clamped = clampScale(nextScale);
      const nextFit: PdfFitMode = clamped === 1000 ? 'page' : 'manual';
      if (clamped === 1000 && isPortraitTouch) {
        portraitUserPinnedPageRef.current = true;
      } else if (clamped !== 1000) {
        portraitUserPinnedPageRef.current = false;
      }
      fitModeRef.current = nextFit;
      setFitMode(nextFit);
      const curPage = visiblePageRef.current;
      const curOffset = scrollOffsetPermilleRef.current;
      const el = scrollContainerRef.current;
      const slot = el && point
        ? pageLayoutSlots.slots.find((s) => s.topPx + s.heightPx >= el.scrollTop + point.y)
        : undefined;
      const anchor = el && point && slot ? {
        ...point,
        fractionX: (el.scrollLeft + point.x - (el.scrollWidth - slot.widthPx) / 2) / slot.widthPx,
      } : undefined;
      scalePermilleRef.current = clamped;
      setScalePermille(clamped);
      setPendingScroll({
        bookId,
        anchor,
        pageIndex: slot?.pageIndex ?? curPage,
        offsetPermille: el && point && slot
          ? (el.scrollTop + point.y - slot.topPx) * 1000 / slot.heightPx
          : curOffset,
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
    [bookId, isPortraitTouch, schedulePositionSave, unmountedRef, scrollContainerRef, pageLayoutSlots],
  );

  const applyFitMode = useCallback(
    (nextMode: Exclude<PdfFitMode, 'manual'>, point?: { x: number; y: number }) => {
      const targetScale = fitModeScale(nextMode);
      if (nextMode === 'page' && isPortraitTouch) {
        portraitUserPinnedPageRef.current = true;
      } else if (nextMode !== 'page') {
        portraitUserPinnedPageRef.current = false;
      }
      fitModeRef.current = nextMode;
      setFitMode(nextMode);
      const curPage = visiblePageRef.current;
      const curOffset = scrollOffsetPermilleRef.current;
      const el = scrollContainerRef.current;
      const slot = el && point
        ? pageLayoutSlots.slots.find((s) => s.topPx + s.heightPx >= el.scrollTop + point.y)
        : undefined;
      const targetFraction = fitModeFractionX(nextMode) ?? 0.5;
      const anchor = el && point && slot
        ? { ...point, fractionX: targetFraction, centerX: true }
        : undefined;
      scalePermilleRef.current = targetScale;
      setScalePermille(targetScale);
      setPendingScroll({
        bookId,
        anchor,
        pageIndex: slot?.pageIndex ?? curPage,
        offsetPermille: el && point && slot
          ? (el.scrollTop + point.y - slot.topPx) * 1000 / slot.heightPx
          : curOffset,
        seq: ++scrollRequestSeqRef.current,
      });
      schedulePositionSave(curPage, curOffset, targetScale);
      if (wheelRenderTimerRef.current !== null) {
        window.clearTimeout(wheelRenderTimerRef.current);
        wheelRenderTimerRef.current = null;
      }
      setRenderScalePermille(targetScale);
    },
    [bookId, isPortraitTouch, pageLayoutSlots.slots, schedulePositionSave, scrollContainerRef],
  );

  // Tự động bật Khử lề (~118%) khi đọc trên khổ Dọc và trả về 100% khi xoay Ngang.
  useEffect(() => {
    const wasPortrait = prevPortraitTouchRef.current;
    prevPortraitTouchRef.current = isPortraitTouch;
    if (openedBookKey !== bookId || !positionLoadedRef.current) {
      return;
    }
    if (isPortraitTouch) {
      if (
        scalePermilleRef.current === 1000 &&
        fitModeRef.current === 'page' &&
        !portraitUserPinnedPageRef.current
      ) {
        applyFitMode('trim');
      }
      return;
    }
    if (
      wasPortrait &&
      (fitModeRef.current === 'trim' ||
        fitModeRef.current === 'col-left' ||
        fitModeRef.current === 'col-right')
    ) {
      portraitUserPinnedPageRef.current = false;
      applyFitMode('page');
    }
  }, [applyFitMode, bookId, isPortraitTouch, openedBookKey]);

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
    clearNativeSelectionRef.current();
    const current: NavHistoryEntry = {
      pageIndex: visiblePageRef.current,
      scrollOffsetPermille: scrollOffsetPermilleRef.current,
    };
    updateNavBackStack(stack.slice(0, -1));
    updateNavForwardStack([...navForwardStackRef.current, current]);
    requestScrollToPage(bookId, prev.pageIndex, prev.scrollOffsetPermille, pageCountRef.current);
    schedulePositionSave(prev.pageIndex, prev.scrollOffsetPermille, scalePermilleRef.current);
  }, [
    bookId,
    clearNativeSelectionRef,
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
    clearNativeSelectionRef.current();
    const current: NavHistoryEntry = {
      pageIndex: visiblePageRef.current,
      scrollOffsetPermille: scrollOffsetPermilleRef.current,
    };
    updateNavForwardStack(stack.slice(0, -1));
    updateNavBackStack([...navBackStackRef.current, current]);
    requestScrollToPage(bookId, next.pageIndex, next.scrollOffsetPermille, pageCountRef.current);
    schedulePositionSave(next.pageIndex, next.scrollOffsetPermille, scalePermilleRef.current);
  }, [
    bookId,
    clearNativeSelectionRef,
    requestScrollToPage,
    schedulePositionSave,
    updateNavBackStack,
    updateNavForwardStack,
  ]);

  const handleActivatePdfLink = useCallback(
    async (link: PdfPageLink, sourcePageIndex: number) => {
      clearNativeSelectionRef.current();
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
        requestScrollToPage(bookId, targetPage, targetOffset, pageCountRef.current);
        schedulePositionSave(targetPage, targetOffset, scalePermilleRef.current);
        return;
      }

      try {
        await ashApi.libraryOpenExternalUrl(link.target.url);
        if (!unmountedRef.current) {
          showUndoToastRef.current('Đã mở liên kết ngoài trong trình duyệt');
        }
      } catch (err) {
        if (unmountedRef.current) {
          return;
        }
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(link.target.url);
            if (!unmountedRef.current) {
              showUndoToastRef.current('Đã sao chép liên kết ngoài');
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
      bookId,
      clearNativeSelectionRef,
      pushNavBackEntry,
      reportError,
      requestScrollToPage,
      schedulePositionSave,
      showUndoToastRef,
      unmountedRef,
    ],
  );

  const handlePageJumpSubmit = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (composingRef.current || isComposing) {
        return;
      }
      const trimmed = pageJumpInput.trim();
      if (!trimmed) {
        return;
      }
      try {
        const resolved = await ashApi.libraryResolvePrintedPage(bookId, trimmed);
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
    },
    [bookId, changePage, composingRef, isComposing, pageJumpInput, pushNavBackEntry, unmountedRef],
  );

  // Virtualization window: strictly [visiblePage - 1 .. visiblePage + 1]
  const windowStart = Math.max(0, visiblePage - 1);
  const windowEnd = Math.min(pageCount - 1, visiblePage + 1);
  const currentMetrics = metricsByPage[visiblePage];

  return {
    openedBookKey,
    metricsByPage,
    fallbackDims,
    pageCount,
    pageCountRef,
    visiblePage,
    visiblePageRef,
    scalePermille,
    scalePermilleRef,
    renderScalePermille,
    fitMode,
    isPortraitTouch,
    pageJumpInput,
    setPageJumpInput,
    navBackStack,
    navBackStackRef,
    navForwardStackRef,
    pageLayoutSlots,
    windowStart,
    windowEnd,
    currentMetrics,
    requestScrollToPage,
    scrollIfDifferentPage,
    handleScroll,
    changePage,
    changeScale,
    applyFitMode,
    handleNavBack,
    handleNavForward,
    handleActivatePdfLink,
    handlePageJumpSubmit,
  };
}
