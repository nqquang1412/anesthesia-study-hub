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
  type LibraryOpenBookMetadataDto,
  type LibraryHighlight,
  type PdfPageLink,
  type PdfPageMetrics,
  type PdfSearchHit,
} from '../../lib/tauriApi';
import { type NavHistoryEntry, clampPage, clampScale } from './PdfReaderToolbar';
import { viewportWidth } from '../../app/layout';
import { createStoreWriter, getStoreGeneration, isStoreGenerationCurrent, runStoreWrite } from '../../lib/storeGeneration';

// Sequence rapid close/reopen of the same book, including StrictMode remounts.
// A close that completes late must not invalidate the next reader's PDF handle.
const closingBooks = new Map<string, Promise<void>>();

const PAGE_GAP_PX = 16;
const PAGE_TOP_PX = 12;
const METRICS_BATCH_SIZE = 200;
const POSITION_SAVE_DEBOUNCE_MS = 350;
const MAX_NAV_HISTORY = 30;
const SUBPIXEL_EPS = 1e-3;
const CLASSIC_SCROLLBAR_MIN_PX = 4;
const EMPTY_METRICS_BY_PAGE: Record<number, PdfPageMetrics> = {};

interface ViewportInlineMetrics {
  clientWidth: number;
  clientHeight: number;
  inlinePad: number | null;
  fitWidth: number | null;
  narrowFallback: boolean;
}

// Mỗi đoạn là hai mép của một mảnh khớp, theo cùng một trục trong vùng cuộn.
export function searchScrollOffset(current: number, size: number, spans: [number, number][]) {
  const start = Math.floor(Math.min(...spans.map(([a]) => a)));
  const end = Math.ceil(Math.max(...spans.map(([, b]) => b)));
  if (end - start <= size) return Math.max(end - size, Math.min(current, start));

  // Không vừa: giữ trọn mảnh đầu và lấy thêm phần còn lại về phía khung bao.
  const [first, last] = spans[0];
  const min = Math.max(start, Math.ceil(last) - size);
  const max = Math.min(end - size, Math.floor(first));
  return Math.min(max, Math.max(min, current));
}

interface ScrollbarOscillationContext {
  bookId: string;
  pageCount: number;
  widthPt: number;
  heightPt: number;
  metricsByPage: Record<number, PdfPageMetrics>;
  fitMode: PdfFitMode;
  scalePermille: number;
  compact: boolean;
  portraitAutoTrimCapable: boolean;
  isPortraitTouch: boolean;
}

interface ScrollbarLatchState {
  context: ScrollbarOscillationContext;
  offsetWidth: number;
  offsetHeight: number;
  inlineTotal: number | null;
  blockTotal: number | null;
  sawNoScrollbarWidth: number | null;
  latchedScrollbarClientWidth: number | null;
}

function sameOscillationContext(
  a: ScrollbarOscillationContext,
  b: ScrollbarOscillationContext,
): boolean {
  return (
    a.bookId === b.bookId &&
    a.pageCount === b.pageCount &&
    a.widthPt === b.widthPt &&
    a.heightPt === b.heightPt &&
    a.metricsByPage === b.metricsByPage &&
    a.fitMode === b.fitMode &&
    a.scalePermille === b.scalePermille &&
    a.compact === b.compact &&
    a.portraitAutoTrimCapable === b.portraitAutoTrimCapable &&
    a.isPortraitTouch === b.isPortraitTouch
  );
}

function parseCssPx(value: string | undefined): number | null {
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed.endsWith('px')) {
    return null;
  }
  const parsed = Number.parseFloat(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function hasExplicitInlinePadding(el: HTMLElement): boolean {
  const inline = el.style;
  return Boolean(
    inline.padding ||
      inline.paddingInline ||
      inline.paddingInlineStart ||
      inline.paddingInlineEnd ||
      inline.paddingLeft ||
      inline.paddingRight,
  );
}

function readComputedPadding(el: HTMLElement): { inline: number; block: number } | null {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return null;
  }
  const style = window.getComputedStyle(el);
  const start = parseCssPx(style.paddingInlineStart) ?? parseCssPx(style.paddingLeft);
  const end = parseCssPx(style.paddingInlineEnd) ?? parseCssPx(style.paddingRight);
  if (start === null || end === null) {
    return null;
  }
  const inline = start + end;
  // jsdom không nạp stylesheet sẽ trả 0px và overflow: visible cho mọi phần tử.
  if (
    inline === 0 &&
    !hasExplicitInlinePadding(el) &&
    (el.ownerDocument?.styleSheets?.length ?? 0) === 0 &&
    style.overflowX !== 'auto' &&
    style.overflowY !== 'auto'
  ) {
    return null;
  }
  const blockStart = parseCssPx(style.paddingBlockStart) ?? parseCssPx(style.paddingTop) ?? 0;
  const blockEnd = parseCssPx(style.paddingBlockEnd) ?? parseCssPx(style.paddingBottom) ?? 0;
  return { inline, block: blockStart + blockEnd };
}

function readObserverContentInlineSize(entry?: ResizeObserverEntry): number | null {
  if (!entry) {
    return null;
  }
  const boxSize = entry.contentBoxSize;
  if (boxSize) {
    const first = Array.isArray(boxSize) ? boxSize[0] : boxSize;
    if (first && Number.isFinite(first.inlineSize) && first.inlineSize > 0) {
      return first.inlineSize;
    }
  }
  const rectWidth = entry.contentRect?.width;
  return Number.isFinite(rectWidth) && rectWidth > 0 ? rectWidth : null;
}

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

export type PreviewMetrics = Pick<LibraryOpenBookMetadataDto,
  'pageCount' | 'firstPageWidthPt' | 'firstPageHeightPt'>;

type ScrollTarget = Pick<PdfSearchHit, 'pageIndex' | 'rects'> & { source?: boolean };

export interface UsePdfViewportScrollOptions {
  /** Chủ khung đã xác minh và mở handle tạm. Không nạp hoặc lưu trạng thái cá nhân. */
  preview?: PreviewMetrics;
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
  preview,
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
  const programmaticScroll = useRef<{ top: number; left: number } | null>(null);
  const searchHit = useRef<ScrollTarget | null>(null);
  const trimLeft = useRef<number | null>(null);
  const [openedBookKey, setOpenedBookKey] = useState<string | null>(null);
  const openedBookKeyRef = useRef<string | null>(null);
  openedBookKeyRef.current = openedBookKey;
  const positionLoadedRef = useRef<boolean>(false);
  const bookStoreGenRef = useRef<number>(getStoreGeneration());
  const saveTimerRef = useRef<number | null>(null);
  const dirtyPositionRef = useRef<{
    bookId: string;
    pageIndex: number;
    scrollOffsetPermille: number;
    zoomPermille: number;
    storeGeneration: number;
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
  const [viewportBox, setViewportBox] = useState<ViewportInlineMetrics>({
    clientWidth: 0,
    clientHeight: 0,
    inlinePad: null,
    fitWidth: null,
    narrowFallback: false,
  });
  const viewportBoxRef = useRef<ViewportInlineMetrics>(viewportBox);
  viewportBoxRef.current = viewportBox;
  const containerWidth = viewportBox.clientWidth > 0 ? viewportBox.clientWidth : compact ? 380 : 760;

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

  const persistDirtyPosition = useCallback(
    (pending: {
      bookId: string;
      pageIndex: number;
      scrollOffsetPermille: number;
      zoomPermille: number;
      storeGeneration: number;
    }) => {
      void runStoreWrite(pending.storeGeneration, () =>
        ashApi.librarySaveReadingPosition(
          pending.bookId,
          pending.pageIndex,
          pending.scrollOffsetPermille,
          pending.zoomPermille,
        ),
      ).catch(() => {});
    },
    [],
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
        persistDirtyPosition(pending);
      }
      if (wheelRenderTimerRef.current !== null) {
        window.clearTimeout(wheelRenderTimerRef.current);
        wheelRenderTimerRef.current = null;
      }
    };
  }, [persistDirtyPosition]);

  const oscillationContextRef = useRef<ScrollbarOscillationContext>({
    bookId,
    pageCount,
    widthPt: fallbackDims.widthPt,
    heightPt: fallbackDims.heightPt,
    metricsByPage,
    fitMode,
    scalePermille,
    compact,
    portraitAutoTrimCapable,
    isPortraitTouch,
  });
  oscillationContextRef.current = {
    bookId,
    pageCount,
    widthPt: fallbackDims.widthPt,
    heightPt: fallbackDims.heightPt,
    metricsByPage,
    fitMode,
    scalePermille,
    compact,
    portraitAutoTrimCapable,
    isPortraitTouch,
  };
  const scrollbarLatchRef = useRef<ScrollbarLatchState | null>(null);

  // Đo bề rộng khả dụng và padding-inline thực của vùng cuộn (ngoài pha render)
  const syncViewportBox = useCallback(
    (entry?: ResizeObserverEntry) => {
      const el = scrollContainerRef.current;
      if (!el) {
        return;
      }
      const clientWidth = el.clientWidth;
      const clientHeight = el.clientHeight;
      if (clientWidth <= 0) {
        return;
      }
      const computedPad = readComputedPadding(el);
      const padTotal = computedPad !== null ? computedPad.inline : null;
      const blockTotal = computedPad !== null ? computedPad.block : null;
      const inlinePad = padTotal !== null ? Math.ceil(Math.max(0, padTotal - SUBPIXEL_EPS)) : null;

      // Chặn dao động chu kỳ 2 của scrollbar dọc cổ điển ở Vừa trang (ví dụ PDF 1 trang ở vùng biên chiều cao):
      // khóa theo khung ngoài offsetWidth/offsetHeight (bất biến khi thanh cuộn ngang tạm thời làm clientHeight co 740->730->740)
      // và chỉ giữ bề rộng có-scrollbar khi cùng ngữ cảnh đã thấy co từ không-scrollbar -> có-scrollbar rồi bật ngược lại.
      const offsetWidth = el.offsetWidth;
      const offsetHeight = el.offsetHeight;
      const ctx = oscillationContextRef.current;
      if (
        offsetWidth > 0 &&
        offsetHeight > 0 &&
        ctx.fitMode === 'page' &&
        ctx.scalePermille === 1000
      ) {
        const scrollbarW = offsetWidth - clientWidth;
        const hasVerticalScrollbar = scrollbarW >= CLASSIC_SCROLLBAR_MIN_PX;
        const hasNoVerticalScrollbar = Math.abs(scrollbarW) <= 1;
        const prevLatch = scrollbarLatchRef.current;
        const sameFrame =
          prevLatch !== null &&
          prevLatch.offsetWidth === offsetWidth &&
          prevLatch.offsetHeight === offsetHeight &&
          prevLatch.inlineTotal === padTotal &&
          prevLatch.blockTotal === blockTotal &&
          sameOscillationContext(prevLatch.context, ctx);

        if (!sameFrame) {
          const alreadyRenderedNoScrollbar =
            hasVerticalScrollbar &&
            prevLatch !== null &&
            prevLatch.inlineTotal === padTotal &&
            prevLatch.blockTotal === blockTotal &&
            sameOscillationContext(prevLatch.context, ctx) &&
            Math.abs(offsetWidth - viewportBoxRef.current.clientWidth) <= 1 &&
            viewportBoxRef.current.inlinePad === inlinePad;
          scrollbarLatchRef.current = {
            context: ctx,
            offsetWidth,
            offsetHeight,
            inlineTotal: padTotal,
            blockTotal,
            sawNoScrollbarWidth: hasNoVerticalScrollbar
              ? clientWidth
              : alreadyRenderedNoScrollbar
                ? viewportBoxRef.current.clientWidth
                : null,
            latchedScrollbarClientWidth: alreadyRenderedNoScrollbar ? clientWidth : null,
          };
        } else if (hasVerticalScrollbar) {
          if (
            prevLatch.sawNoScrollbarWidth !== null &&
            prevLatch.latchedScrollbarClientWidth === null
          ) {
            prevLatch.latchedScrollbarClientWidth = clientWidth;
          }
        } else if (hasNoVerticalScrollbar) {
          if (
            prevLatch.latchedScrollbarClientWidth !== null &&
            viewportBoxRef.current.clientWidth === prevLatch.latchedScrollbarClientWidth &&
            viewportBoxRef.current.inlinePad === inlinePad
          ) {
            return;
          }
          if (prevLatch.sawNoScrollbarWidth === null) {
            prevLatch.sawNoScrollbarWidth = clientWidth;
          }
        }
      } else {
        scrollbarLatchRef.current = null;
      }

      const narrowFallback =
        inlinePad === null &&
        typeof window !== 'undefined' &&
        viewportWidth() > 0 &&
        viewportWidth() < 768;

      let measuredFitWidth: number | null = null;
      if (padTotal !== null && inlinePad !== null) {
        const baseFit = clientWidth - inlinePad;
        const observerContentWidth = readObserverContentInlineSize(entry);
        if (
          observerContentWidth !== null &&
          Math.abs(clientWidth - padTotal - observerContentWidth) <= 1.5
        ) {
          measuredFitWidth = Math.min(baseFit, Math.floor(observerContentWidth + SUBPIXEL_EPS));
        } else if (
          !entry &&
          offsetWidth === clientWidth &&
          typeof el.getBoundingClientRect === 'function'
        ) {
          const rectWidth = el.getBoundingClientRect().width;
          if (
            Number.isFinite(rectWidth) &&
            rectWidth > 0 &&
            Math.abs(rectWidth - clientWidth) <= 1.0
          ) {
            measuredFitWidth = Math.min(baseFit, Math.floor(rectWidth - padTotal + SUBPIXEL_EPS));
          }
        }
      }

      const prev = viewportBoxRef.current;
      const nextFitWidth =
        measuredFitWidth !== null
          ? measuredFitWidth
          : inlinePad === null
            ? null
            : prev.clientWidth === clientWidth &&
                prev.inlinePad === inlinePad &&
                prev.fitWidth !== null
              ? prev.fitWidth
              : clientWidth - inlinePad;
      if (
        prev.clientWidth === clientWidth &&
        prev.clientHeight === clientHeight &&
        prev.inlinePad === inlinePad &&
        prev.fitWidth === nextFitWidth &&
        prev.narrowFallback === narrowFallback
      ) {
        return;
      }
      const next: ViewportInlineMetrics = {
        clientWidth,
        clientHeight,
        inlinePad,
        fitWidth: nextFitWidth,
        narrowFallback,
      };
      viewportBoxRef.current = next;
      setViewportBox(next);
    },
    [scrollContainerRef],
  );

  useLayoutEffect(() => {
    syncViewportBox();
  }, [
    syncViewportBox,
    compact,
    portraitAutoTrimCapable,
    isPortraitTouch,
    bookId,
    pageCount,
    fallbackDims.widthPt,
    fallbackDims.heightPt,
    metricsByPage,
    fitMode,
    scalePermille,
  ]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      return;
    }
    const onWindowResize = () => syncViewportBox();
    window.addEventListener('resize', onWindowResize);
    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver((entries) => {
        const matched = entries.find((item) => item.target === el) ?? entries[entries.length - 1];
        syncViewportBox(matched);
      });
      ro.observe(el);
      return () => {
        ro.disconnect();
        window.removeEventListener('resize', onWindowResize);
      };
    }
    return () => {
      window.removeEventListener('resize', onWindowResize);
    };
  }, [scrollContainerRef, syncViewportBox]);

  const flushDirtyPosition = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (dirtyPositionRef.current) {
      const pending = dirtyPositionRef.current;
      dirtyPositionRef.current = null;
      persistDirtyPosition(pending);
    }
  }, [persistDirtyPosition]);

  // Compute exact pixel dimensions & vertical offsets for every page slot
  const pageLayoutSlots = useMemo(() => {
    const horizontalPad =
      viewportBox.inlinePad ??
      (isPortraitTouch ? 8 : portraitAutoTrimCapable ? 16 : viewportBox.narrowFallback ? 24 : 32);
    const baseAvailW = Math.max(240, Math.min(920, containerWidth - horizontalPad));
    const availW =
      scalePermille === 1000 && viewportBox.fitWidth !== null
        ? Math.max(240, Math.min(920, viewportBox.fitWidth))
        : baseAvailW;
    const slots: { pageIndex: number; widthPx: number; heightPx: number; topPx: number }[] = [];
    let topPx = PAGE_TOP_PX;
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
  }, [
    pageCount,
    metricsByPage,
    fallbackDims,
    containerWidth,
    scalePermille,
    viewportBox.inlinePad,
    viewportBox.fitWidth,
    viewportBox.narrowFallback,
    isPortraitTouch,
    portraitAutoTrimCapable,
  ]);

  const requestScrollToPage = useCallback(
    (
      targetBookId: string,
      targetPage: number,
      offsetPermille = 0,
      totalPages?: number,
      hit: ScrollTarget | null = null,
    ) => {
      const effectiveTotal = totalPages ?? pageCountRef.current;
      const clamped = clampPage(targetPage, effectiveTotal);
      const clampedOffset = Math.min(1000, Math.max(0, Math.round(offsetPermille)));
      searchHit.current = hit;
      if (!hit) trimLeft.current = null;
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

  const requestScrollToHit = useCallback((hit: ScrollTarget) => {
    if (fitModeRef.current === 'trim' && scrollContainerRef.current) {
      trimLeft.current ??= scrollContainerRef.current.scrollLeft;
    }
    requestScrollToPage(bookId, hit.pageIndex, 0, pageCountRef.current, hit.rects.length ? hit : null);
  }, [bookId, requestScrollToPage, scrollContainerRef]);

  const clearSearchTarget = useCallback(() => {
    searchHit.current = null;
    const el = scrollContainerRef.current;
    if (el && trimLeft.current !== null && fitModeRef.current === 'trim') {
      el.scrollLeft = trimLeft.current;
    }
    trimLeft.current = null;
  }, [scrollContainerRef]);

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
    const container = scrollContainerRef.current;
    if (!container || (pendingScroll && pendingScroll.bookId !== bookId)) return;
    const hit = searchHit.current;
    if (hit) {
      // Đích tìm tồn tại qua đổi zoom, xoay máy, bàn phím ảo và khổ trang tải muộn.
      // Dùng kích thước trang đã bố trí, không cần đợi ảnh hay lớp chữ.
      const slot = pageLayoutSlots.slots[hit.pageIndex];
      if (!slot) return;
      const page = container.firstElementChild?.children[hit.pageIndex];
      const bounds = page?.getBoundingClientRect();
      const viewport = container.getBoundingClientRect();
      const top = page && bounds?.height
        ? container.scrollTop + bounds.top - viewport.top + page.clientTop : slot.topPx;
      const left = page && bounds?.width
        ? container.scrollLeft + bounds.left - viewport.left + page.clientLeft
        : (container.scrollWidth - slot.widthPx) / 2;
      const width = page?.clientWidth || slot.widthPx;
      const height = page?.clientHeight || slot.heightPx;
      const columns = container.parentElement?.querySelector('.pdf-col-snap-bar');
      const available = columns
        ? Math.min(container.clientHeight, columns.getBoundingClientRect().top - viewport.top)
        : container.clientHeight;
      if (fitModeRef.current === 'trim') {
        // Vừa chuyển sang Khử lề (kể cả xoay về dọc): lấy vị trí đọc mặc định
        // của khổ mới vì ở chế độ này người đọc không thể vuốt ngang.
        trimLeft.current ??= Math.round((container.scrollWidth - container.clientWidth) / 2);
      } else {
        trimLeft.current = null;
      }
      // Để lại khoảng đọc quanh dòng nguồn nếu cả nhóm vừa khung.
      const align = (current: number, size: number, spans: [number, number][]) => {
        if (hit.source) {
          const start = Math.min(...spans.map(([a]) => a));
          const end = Math.max(...spans.map(([, b]) => b));
          if (end - start <= size) return Math.max(0, Math.round((start + end - size) / 2));
        }
        return searchScrollOffset(current, size, spans);
      };
      container.scrollLeft = align(
        container.scrollLeft, container.clientWidth,
        hit.rects.map(r => [left + r.x * width, left + (r.x + Math.max(r.w, 0.004)) * width]),
      );
      container.scrollTop = align(
        container.scrollTop, available,
        hit.rects.map(r => [top + r.y * height, top + (r.y + Math.max(r.h, 0.006)) * height]),
      );
      const offset = (container.scrollTop - top) / height;
      const offsetPermille = Math.max(0, Math.round(offset * 1000));
      // Khi Tìm bỏ khung tô, Tra nhanh vẫn cần neo theo trang để đổi độ rộng.
      // Thư viện giữ nguyên vị trí pixel khi đóng tìm kiếm và nhận khổ trang muộn.
      readingAnchor.current = preview ? {
        bookId,
        pageIndex: hit.pageIndex,
        offsetPermille,
        insetPx: Math.max(0, top - container.scrollTop),
      } : null;
      setScrollOffsetPermille(offsetPermille);
      programmaticScroll.current = { top: container.scrollTop, left: container.scrollLeft };
      if (pendingScroll) setPendingScroll(null);
      return;
    }
    if (!pendingScroll && !layoutChanged) return;
    if (pendingScroll) {
      readingAnchor.current = {
        bookId: pendingScroll.bookId,
        pageIndex: pendingScroll.pageIndex,
        offsetPermille: pendingScroll.offsetPermille,
        insetPx: pendingScroll.anchor?.y ?? PAGE_TOP_PX,
      };
    }
    const target = readingAnchor.current;
    if (!target || target.bookId !== bookId) return;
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
    programmaticScroll.current = { top: container.scrollTop, left: container.scrollLeft };
    if (pendingScroll) setPendingScroll(null);
  }, [pendingScroll, bookId, pageLayoutSlots, preview, scrollContainerRef, viewportBox.clientHeight]);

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
    const openStoreGen = getStoreGeneration();
    bookStoreGenRef.current = openStoreGen;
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

    if (preview) {
      setOpenedMeta({
        bookId,
        pageCount: preview.pageCount,
        widthPt: preview.firstPageWidthPt,
        heightPt: preview.firstPageHeightPt,
      });
      setOpenedBookKey(bookId);
      return;
    }

    const previousClose = closingBooks.get(bookId);
    // Mở sách cũng ghi last_opened_ms, có thể phải chờ lần đóng trước.
    const writeStore = createStoreWriter(openStoreGen);
    const open = () => writeStore(() => ashApi.libraryOpenBook(bookId));
    const opening = previousClose ? previousClose.then(open) : open();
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
      if (compact || !isStoreGenerationCurrent(openStoreGen)) return;
      const closing = opening.then(() => {
        if (!isStoreGenerationCurrent(openStoreGen)) return;
        return ashApi.libraryCloseBook(bookId);
      }).catch(() => {});
      closingBooks.set(bookId, closing);
      void closing.then(() => {
        if (closingBooks.get(bookId) === closing) closingBooks.delete(bookId);
      });
    };
  }, [
    bookId,
    compact,
    preview,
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
    // Khung tạm nhảy cùng lúc với việc gắn lớp tô sau khi sẵn sàng.
    if (preview || jumpToPage === null || jumpToPage === undefined) {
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
  }, [bookId, preview, jumpToPage, jumpSeq, pageCount, pushNavBackEntry, requestScrollToPage]);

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
      if (preview || !positionLoadedRef.current) {
        return;
      }
      const zoomToSave = resolvePersistedZoom(fitModeRef.current, nextZoomPermille);
      dirtyPositionRef.current = {
        bookId,
        pageIndex: nextPage,
        scrollOffsetPermille: nextOffsetPermille,
        zoomPermille: zoomToSave,
        storeGeneration: bookStoreGenRef.current,
      };
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const pending = dirtyPositionRef.current;
        dirtyPositionRef.current = null;
        if (pending && !unmountedRef.current) {
          persistDirtyPosition(pending);
        }
      }, POSITION_SAVE_DEBOUNCE_MS);
    },
    [bookId, preview, persistDirtyPosition, unmountedRef],
  );

  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el || pageLayoutSlots.slots.length === 0) {
      return;
    }
    const expected = programmaticScroll.current;
    if (expected && el.scrollTop === expected.top) {
      // Chỉ cuộn ngang cũng thay thế đích tìm kiếm khi đang phóng to.
      if (!searchHit.current || el.scrollLeft === expected.left) return;
    }
    programmaticScroll.current = null;
    clearSearchTarget();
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
  }, [bookId, clearSearchTarget, pageLayoutSlots.slots, scalePermille, schedulePositionSave, scrollContainerRef, visiblePage]);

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
      // Bàn phím Android giữ chữ số ở trạng thái đang ghép tới cả lúc Enter gửi biểu mẫu, nên không
      // chặn ở đây. Trên Windows, Enter dùng để chốt chữ không gửi biểu mẫu.
      const trimmed = pageJumpInput.trim();
      if (!trimmed) {
        return;
      }
      if (preview) {
        const page = Number(trimmed);
        if (Number.isInteger(page) && page >= 1 && page <= pageCountRef.current) {
          changePage(page - 1);
        } else {
          setPageJumpInput(String(visiblePageRef.current + 1));
          reportError('Số trang PDF không hợp lệ.');
        }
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
    [bookId, changePage, pageJumpInput, preview, pushNavBackEntry, reportError, unmountedRef],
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
    requestScrollToHit,
    clearSearchTarget,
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
