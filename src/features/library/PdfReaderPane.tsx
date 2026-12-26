import { useBackLayer } from '../../app/backStack';
import { useWindowsPrefs } from '../../lib/uiPrefs';
import { useDraftBack } from '../../app/ConfirmDialog';
import { X } from 'lucide-react';
import {
  type FormEvent,
  type ReactNode,
  type Ref,
  useImperativeHandle,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  NormalizedRect,
  LibraryBook,
  LibraryBookmark,
  LibraryHighlight,
  PdfPageMetrics,
  PdfTocItem,
} from '../../lib/tauriApi';
import { formatRestoreErrorVi } from '../../lib/restoreErrors';
import { type HighlightDraftStore, PdfAnnotationSidebar } from './PdfAnnotationSidebar';
import { PdfBottomScrubber } from './PdfBottomScrubber';
import { PdfPageCanvas } from './PdfPageCanvas';
import {
  type PendingTouchSelection,
  PdfQuickHighlightPill,
} from './PdfQuickHighlightPill';
import { ImageCreator } from '../studio/ImageEditor';
import { getNavBackLabel, PdfReaderToolbar } from './PdfReaderToolbar';
import {
  getDefaultPdfReadingTone,
  isPdfReadingTone,
  PDF_READING_TONE_EVENT,
  readSavedPdfReadingTone,
  resolveActiveTocTitle,
  resolveEffectivePdfReadingTone,
  savePdfReadingTone,
  type PdfReadingTone,
} from './pdfReadingTone';
import { PdfSearchBar } from './PdfSearchBar';
import { usePdfAnnotations } from './usePdfAnnotations';
import { usePdfBookSearch } from './usePdfBookSearch';
import { usePdfHighlightHistory } from './usePdfHighlightHistory';
import { usePdfReaderShortcuts } from './usePdfReaderShortcuts';
import { type PdfFitMode, type PreviewMetrics, usePdfViewportScroll } from './usePdfViewportScroll';

export interface PdfHighlightClozeTarget {
  highlightId?: string | null;
  bookId: string;
  bookTitle: string;
  pageIndex: number;
  quotedText: string;
  noteText: string;
}

export interface PdfEvidenceHandle {
  dismissSearch: () => boolean;
  dismissActiveLayer?: () => boolean;
  sourcePosition?: () => { pageIndex: number; matchRects?: NormalizedRect[] };
}

export interface PdfReaderPaneProps {
  book: LibraryBook | (Pick<LibraryBook, 'id' | 'title' | 'pageCount'> & { preview: PreviewMetrics });
  compact?: boolean;
  /** Khung tra cứu chỉ đọc (mặc định true khi truyền evidenceRef). */
  readOnly?: boolean;
  /** Giữ thanh công cụ trích dẫn gọn (ẩn ImageCreator, Undo và Bookmark). */
  evidenceToolbar?: boolean;
  /** Điều khiển các lớp đang mở bên trong khung tra cứu khi Back / Escape. */
  evidenceRef?: Ref<PdfEvidenceHandle>;
  toolbarLeftSlot?: ReactNode;
  extraAction?: ReactNode;
  tocItems?: readonly PdfTocItem[];
  immersiveTouch?: boolean;
  hudVisible?: boolean;
  jumpToPage?: number | null;
  jumpSeq?: number;
  matchRects?: NormalizedRect[];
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
  onPageDoubleTap?: () => void;
  onError?: (message: string) => void;
  onDataChanged?: () => void;
  /** Giữ nháp highlight qua lần dựng lại khung đọc. */
  draftStore?: HighlightDraftStore;
}

export function PdfReaderPane({
  book,
  compact = false,
  readOnly,
  evidenceToolbar,
  evidenceRef,
  toolbarLeftSlot = null,
  extraAction,
  tocItems = [],
  immersiveTouch = false,
  hudVisible = true,
  jumpToPage = null,
  jumpSeq = 0,
  matchRects,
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
  onPageDoubleTap,
  onError,
  onDataChanged,
  draftStore,
}: PdfReaderPaneProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const composingRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);
  const bookOpenGenRef = useRef<number>(0);
  const isSavingHighlightRef = useRef<boolean>(false);
  const isSavingBookmarkRef = useRef<boolean>(false);
  const pendingTouchRef = useRef<PendingTouchSelection | null>(null);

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
  const onPageDoubleTapRef = useRef(onPageDoubleTap);
  onPageDoubleTapRef.current = onPageDoubleTap;
  const jumpToPageRef = useRef<number | null>(jumpToPage);
  jumpToPageRef.current = jumpToPage;

  // Hook bridge refs to prevent ordering/dependency cycles across modular hooks
  const clearNativeSelectionRef = useRef<() => void>(() => {});
  const scrollIfDifferentPageRef = useRef<(targetBookId: string, pageIndex: number) => void>(
    () => {},
  );
  const showUndoToastRef = useRef<(message: string) => void>(() => {});
  const onResetBookAuxStateRef = useRef<() => void>(() => {});
  const onApplyLoadedAnnotationsRef = useRef<
    (loadedHighlights: LibraryHighlight[], loadedBookmarks: LibraryBookmark[]) => void
  >(() => {});

  const [isComposing, setIsComposing] = useState<boolean>(false);
  const [highlights, setHighlights] = useState<LibraryHighlight[]>([]);
  const highlightsRef = useRef<LibraryHighlight[]>(highlights);
  highlightsRef.current = highlights;
  const [bookmarks, setBookmarks] = useState<LibraryBookmark[]>([]);
  const bookmarksRef = useRef<LibraryBookmark[]>(bookmarks);
  bookmarksRef.current = bookmarks;
  const [selectedHighlightId, setSelectedHighlightId] = useState<string | null>(activeHighlightId);
  const selectedHighlightIdRef = useRef<string | null>(selectedHighlightId);
  selectedHighlightIdRef.current = selectedHighlightId;
  const [paneError, setPaneError] = useState<string | null>(null);
  const windows = useWindowsPrefs();
  const [localTone, setSavedReadingTone] = useState<PdfReadingTone | null>(
    () => windows ? null : readSavedPdfReadingTone(),
  );
  const savedReadingTone = windows ? windows.pdfReadingTone ?? null : localTone;
  const [defaultReadingTone, setDefaultReadingTone] = useState<PdfReadingTone>(
    getDefaultPdfReadingTone,
  );
  const readingTone = resolveEffectivePdfReadingTone(savedReadingTone, defaultReadingTone);
  const prevPortraitBaseFitRef = useRef<'page' | 'trim'>('trim');
  const [isPortraitWindow, setIsPortraitWindow] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerHeight > window.innerWidth,
  );
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const syncOrient = () => setIsPortraitWindow(window.innerHeight > window.innerWidth);
    syncOrient();
    window.addEventListener('resize', syncOrient);
    return () => window.removeEventListener('resize', syncOrient);
  }, []);
  const preview = 'preview' in book ? book.preview : undefined;
  const effectiveReadOnly = Boolean(preview) || (readOnly ?? Boolean(evidenceRef));
  const useEvidenceToolbar = Boolean(preview) || (evidenceToolbar ?? effectiveReadOnly);
  const standalone = !compact && !effectiveReadOnly;
  const effectiveImmersive = standalone && immersiveTouch;
  const effectiveHudVisible = effectiveImmersive ? hudVisible : true;

  const [peekOriginal, setPeekOriginal] = useState<boolean>(false);

  useEffect(() => {
    setPeekOriginal(false);
    prevPortraitBaseFitRef.current = 'trim';
  }, [book.id]);

  useEffect(() => {
    if (readingTone === 'original') {
      setPeekOriginal(false);
    }
  }, [readingTone]);

  useEffect(() => {
    const syncDefaults = () => {
      setDefaultReadingTone(getDefaultPdfReadingTone());
    };
    const onToneChange = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (isPdfReadingTone(detail)) {
        setSavedReadingTone(detail);
      }
    };
    const observer =
      typeof MutationObserver === 'function' ? new MutationObserver(syncDefaults) : null;
    if (observer && typeof document !== 'undefined') {
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme', 'data-surface-mode'],
      });
    }
    window.addEventListener(PDF_READING_TONE_EVENT, onToneChange);
    return () => {
      observer?.disconnect();
      window.removeEventListener(PDF_READING_TONE_EVENT, onToneChange);
    };
  }, []);

  const handleChangeReadingTone = useCallback((next: PdfReadingTone) => {
    if (windows) {
      void windows.save({ pdfReadingTone: next });
      return;
    }
    setSavedReadingTone(next);
    savePdfReadingTone(next);
  }, [windows]);

  const setComposingState = useCallback((next: boolean) => {
    composingRef.current = next;
    setIsComposing(next);
  }, []);

  const reportError = useCallback((msg: string) => {
    const formatted = formatRestoreErrorVi(msg);
    setPaneError(formatted);
    onErrorRef.current?.(formatted);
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

  // Mount/unmount guard (safe under React 19 StrictMode double-invoke)
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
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

  const viewport = usePdfViewportScroll({
    preview,
    bookId: book.id,
    bookPageCount: book.pageCount,
    compact,
    portraitAutoTrimCapable: Boolean(standalone && effectiveImmersive && isPortraitWindow),
    jumpToPage,
    jumpSeq,
    jumpOffset: matchRects ? Math.max(0, (matchRects[0]?.y ?? 0) * 1000 - 95) : undefined,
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
  });

  const history = usePdfHighlightHistory({
    bookId: book.id,
    unmountedRef,
    bookOpenGenRef,
    highlightsRef,
    bookmarksRef,
    selectedHighlightIdRef,
    isSavingHighlightRef,
    isSavingBookmarkRef,
    onSelectHighlightRef,
    scrollIfDifferentPageRef,
    applyHighlightsList,
    applyBookmarksList,
    setSelectedHighlightId,
    setPaneError,
    reportError,
  });

  const annotations = usePdfAnnotations({
    bookId: book.id,
    bookTitle: book.title,
    visiblePage: viewport.visiblePage,
    highlights,
    highlightsRef,
    bookmarks,
    bookmarksRef,
    selectedHighlightId,
    setSelectedHighlightId,
    unmountedRef,
    composingRef,
    isComposing,
    onSelectHighlightRef,
    onCreateClozeFromHighlightRef,
    isSavingHighlightRef,
    isSavingBookmarkRef,
    pendingTouchRef,
    applyHighlightsList,
    applyBookmarksList,
    recordHistory: history.recordHistory,
    setPaneError,
    reportError,
    draftStore,
  });

  const search = usePdfBookSearch({
    bookId: book.id,
    visiblePage: viewport.visiblePage,
    pageCount: viewport.pageCount,
    unmountedRef,
    composingRef,
    isComposing,
    setPaneError,
    reportError,
    clearNativeSelectionRef,
    requestScrollToHit: viewport.requestScrollToHit,
  });

  const [temporary, setTemporary] = useState(matchRects);
  useLayoutEffect(() => {
    if (!search.activeHit && (!preview || search.searchOpen || !temporary)) {
      viewport.clearSearchTarget();
    }
  }, [preview, temporary, search.searchOpen, search.activeHit, viewport.clearSearchTarget]);

  useLayoutEffect(() => {
    if (search.searchOpen || viewport.visiblePage !== jumpToPage) setTemporary(undefined);
  }, [viewport.visiblePage, jumpToPage, search.searchOpen]);

  // Gắn lớp tô và chuyển trang trong cùng một lượt. Trang cũ không được xóa
  // đích đang chờ, kể cả lúc đóng tìm kiếm hay khi số đo PDFium về muộn.
  useLayoutEffect(() => {
    if (preview) {
      if (viewport.openedBookKey !== book.id || jumpToPage === null) return;
      search.resetSearchForBook();
      search.setSearchOpen(false);
      setComposingState(false);
      setPaneError(null);
      viewport.requestScrollToHit({ pageIndex: jumpToPage, rects: matchRects ?? [], source: true });
    }
    setTemporary(matchRects);
  }, [book.id, preview, jumpToPage, jumpSeq, matchRects, viewport.openedBookKey,
    viewport.requestScrollToHit, search.resetSearchForBook, search.setSearchOpen, setComposingState]);

  // Update inter-hook bridge refs
  clearNativeSelectionRef.current = annotations.clearNativeSelection;
  scrollIfDifferentPageRef.current = viewport.scrollIfDifferentPage;
  showUndoToastRef.current = history.showUndoToast;
  onApplyLoadedAnnotationsRef.current = annotations.applyLoadedAnnotations;
  onResetBookAuxStateRef.current = () => {
    search.resetSearchForBook();
    annotations.clearNativeSelection();
    setHighlights([]);
    highlightsRef.current = [];
    setBookmarks([]);
    bookmarksRef.current = [];
    annotations.resetAnnotationsForBook();
    history.resetHistoryForBook();
  };

  const searchToggleRef = useRef<HTMLButtonElement>(null);
  const searchingBook = useRef<string | null>(null);
  const draftGuard = useRef<(leave: () => void) => void>(null);
  const leaveDraft = (leave: () => void) => {
    if (draftGuard.current) draftGuard.current(leave);
    else leave();
  };
  const submitPageJump = (event: FormEvent) => {
    // Nhảy trang ghi lại số trong ô. Trình duyệt hủy lượt ghép mà không báo compositionend.
    setComposingState(false);
    void viewport.handlePageJumpSubmit(event);
  };
  const annotationPanel = useRef<HTMLDivElement>(null);
  // Highlight mở bằng nút vạch lề: đưa tiêu điểm vào khung sửa, đóng khung thì trả về nút đó.
  const openedPin = useRef<string | null>(null);
  const selectHighlight = (hl: LibraryHighlight, fromPage = false) => {
    // Chạm lại highlight đang sửa thì giữ nguyên nháp.
    if (annotations.highlightDraft?.highlightId === hl.id) {
      setSelectedHighlightId(hl.id);
      onSelectHighlight?.(hl.id);
      if (!fromPage) {
        openedPin.current = hl.id;
        annotationPanel.current?.focus({ preventScroll: true });
      }
    } else leaveDraft(() => {
      openedPin.current = fromPage ? null : hl.id;
      annotations.handleSelectHighlight(hl);
    });
  };
  const draftId = annotations.highlightDraft?.highlightId;
  useLayoutEffect(() => {
    if (draftId && draftId === openedPin.current) annotationPanel.current?.focus({ preventScroll: true });
  }, [draftId]);
  const draftOpenRef = useRef<boolean>(false);
  const searchOpen = search.searchOpen;
  // HUD dưới nằm đè lên nội dung ở chế độ cảm ứng. Chỉ trả lại khi đóng
  // biểu mẫu, kể cả khi Back đã đóng IME trước đó.
  const hideBottomHud = effectiveImmersive && Boolean(
    annotations.highlightDraft || annotations.pendingTouchSelection || annotations.bookmarkPopoverOpen || searchOpen,
  );
  useBackLayer(searchOpen, () => {
    search.closeSearchBar();
    return 'handled';
  });
  useBackLayer(!!annotations.pendingTouchSelection && !annotations.highlightDraft, () => {
    annotations.clearNativeSelection();
    return 'handled';
  });
  const dismissBookmark = useDraftBack(annotations.bookmarkPopoverOpen,
    annotations.bookmarkLabelInput !== (annotations.currentPageBookmark?.label ?? `Trang ${annotations.bookmarkPage + 1}`),
    annotations.closeBookmark, annotations.isSavingBookmark);
  useLayoutEffect(() => {
    // Chỉ khôi phục khi đóng thanh tìm hoặc khung nháp highlight của cùng sách và tiêu điểm vừa mất.
    const wasSearching = searchingBook.current === book.id;
    searchingBook.current = searchOpen ? book.id : null;
    const hasDraft = Boolean(annotations.highlightDraft);
    const wasDraft = draftOpenRef.current;
    draftOpenRef.current = hasDraft;
    const pinId = wasDraft && !hasDraft ? openedPin.current : null;
    if (pinId) openedPin.current = null;
    if (document.activeElement !== document.body) {
      return;
    }
    if (pinId) {
      const paper = scrollContainerRef.current;
      paper?.querySelector<HTMLElement>(`[data-highlight-pin="${CSS.escape(pinId)}"]`)?.focus({ preventScroll: true });
      if (document.activeElement === document.body) paper?.focus({ preventScroll: true });
      return;
    }
    if (standalone && wasSearching && !searchOpen) {
      searchToggleRef.current?.focus({ preventScroll: true });
      if (document.activeElement === document.body) {
        scrollContainerRef.current?.focus({ preventScroll: true });
      }
      return;
    }
    if (!standalone && ((wasSearching && !searchOpen) || (wasDraft && !hasDraft))) {
      const dialogClose = scrollContainerRef.current
        ?.closest('dialog[open]')
        ?.querySelector<HTMLElement>('[data-initial-focus]');
      dialogClose?.focus({ preventScroll: true });
      if (document.activeElement === document.body) {
        scrollContainerRef.current?.focus({ preventScroll: true });
      }
    }
  }, [standalone, searchOpen, annotations.highlightDraft, book.id]);

  useImperativeHandle(evidenceRef, () => {
    const restoreDialogFocus = () => {
      scrollContainerRef.current
        ?.closest('dialog')
        ?.querySelector<HTMLElement>('[data-initial-focus]')
        ?.focus();
    };
    return {
      sourcePosition: () => ({
        pageIndex: viewport.visiblePage,
        matchRects: !search.searchOpen && viewport.visiblePage === jumpToPage && temporary?.length
          ? temporary : undefined,
      }),
      dismissSearch: () => {
        if (!search.searchOpen) return false;
        search.closeSearchBar();
        restoreDialogFocus();
        return true;
      },
      dismissActiveLayer: () => {
        if (annotations.highlightDraft) {
          draftGuard.current?.(annotations.closeHighlightDraft);
          return true;
        }
        if (pendingTouchRef.current || annotations.pendingTouchSelection) {
          annotations.clearNativeSelection();
          restoreDialogFocus();
          return true;
        }
        if (annotations.bookmarkPopoverOpen) {
          dismissBookmark();
          return true;
        }
        if (search.searchOpen) {
          search.closeSearchBar();
          restoreDialogFocus();
          return true;
        }
        return false;
      },
    };
  }, [
    viewport.visiblePage,
    jumpToPage,
    temporary,
    annotations.highlightDraft,
    annotations.pendingTouchSelection,
    annotations.bookmarkPopoverOpen,
    annotations.clearNativeSelection,
    dismissBookmark,
    search.searchOpen,
    search.closeSearchBar,
  ]);

  usePdfReaderShortcuts({
    readOnly: effectiveReadOnly,
    scoped: Boolean(preview),
    disableBookmarkAndUndo: useEvidenceToolbar,
    scrollContainerRef,
    searchInputRef,
    composingRef,
    setComposingState,
    scalePermilleRef: viewport.scalePermilleRef,
    changeScale: viewport.changeScale,
    undoStackRef: history.undoStackRef,
    redoStackRef: history.redoStackRef,
    navBackStackRef: viewport.navBackStackRef,
    navForwardStackRef: viewport.navForwardStackRef,
    hasHighlightDraft: Boolean(annotations.highlightDraft),
    bookmarkPopoverOpen: annotations.bookmarkPopoverOpen,
    clearNativeSelection: annotations.clearNativeSelection,
    setSearchOpen: search.setSearchOpen,
    openBookmarkPopover: annotations.openBookmarkPopover,
    setPreferredColor: annotations.setPreferredColor,
    handleUndo: history.handleUndo,
    handleRedo: history.handleRedo,
    handleNavBack: viewport.handleNavBack,
    handleNavForward: viewport.handleNavForward,
  });

  const priorityKey = `${book.id}:${viewport.visiblePage}:${viewport.renderScalePermille}`;
  const [settledPage, setSettledPage] = useState<string | null>(null);
  const releaseNeighbours = useCallback(() => setSettledPage(priorityKey), [priorityKey]);
  const handleCanvasDoubleTap = useCallback(
    (_pageIndex: number, clientPoint: { x: number; y: number }) => {
      const container = scrollContainerRef.current;
      const rect = container?.getBoundingClientRect();
      const relativePoint = rect
        ? { x: clientPoint.x - rect.left, y: clientPoint.y - rect.top }
        : undefined;
      if (viewport.isPortraitTouch) {
        if (viewport.fitMode === 'col-left' || viewport.fitMode === 'col-right') {
          viewport.applyFitMode(prevPortraitBaseFitRef.current, relativePoint);
        } else {
          prevPortraitBaseFitRef.current = viewport.fitMode === 'page' ? 'page' : 'trim';
          const effectiveW = rect && rect.width > 0 ? rect.width : container?.clientWidth || window.innerWidth || 600;
          const tapX = relativePoint?.x ?? effectiveW * 0.25;
          viewport.applyFitMode(tapX >= effectiveW / 2 ? 'col-right' : 'col-left', relativePoint);
        }
        onPageDoubleTapRef.current?.();
        return;
      }
      const targetScale = viewport.scalePermilleRef.current > 1100 ? 1000 : 1500;
      viewport.changeScale(targetScale, true, relativePoint);
      onPageDoubleTapRef.current?.();
    },
    [viewport.applyFitMode, viewport.changeScale, viewport.fitMode, viewport.isPortraitTouch, viewport.scalePermilleRef],
  );
  const activeChapterTitle = useMemo(
    () => (standalone ? resolveActiveTocTitle(tocItems, viewport.visiblePage) : null),
    [standalone, tocItems, viewport.visiblePage],
  );
  const portraitBackLabel = viewport.isPortraitTouch ? getNavBackLabel(viewport.navBackStack) : null;

  return (
    <section
      aria-label={`Trình đọc PDF: ${book.title}`}
      data-evidence={useEvidenceToolbar || undefined}
      data-scale-permille={viewport.scalePermille}
      data-fit-mode={viewport.fitMode}
      data-portrait-compact={viewport.isPortraitTouch ? 'true' : undefined}
      data-reading-tone={readingTone}
      data-peek-original={peekOriginal ? 'true' : undefined}
      data-immersive={effectiveImmersive ? 'true' : undefined}
      data-hud-hidden={effectiveImmersive && !effectiveHudVisible ? 'true' : undefined}
      className="pdf-reader relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border"
    >
      {(temporary?.length === 0 || paneError) && (
        <div className="pdf-status-banner flex flex-col">
          {temporary?.length === 0 && (
            <span role="status" className="lib-status-bar px-3 py-1 text-label">
              {preview ? 'Chưa có vùng tô trên trang này.' : 'Không định vị được cụm từ trên trang này.'}
            </span>
          )}
          {paneError && (
            <div
              data-error="true"
              className="lib-status-bar flex items-center justify-between gap-2 border-b px-4 py-2 text-label"
            >
              <span className="min-w-0 break-words">{paneError}</span>
              <button
                type="button"
                onClick={() => setPaneError(null)}
                aria-label="Ẩn thông báo lỗi"
                className="ash-btn min-h-touch min-w-12 shrink-0"
                data-variant="ghost"
                data-size="icon"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}
      <PdfReaderToolbar
        pdfPageOnly={Boolean(preview)}
        readOnly={useEvidenceToolbar}
        standalone={standalone}
        portraitCompact={viewport.isPortraitTouch}
        fitMode={viewport.fitMode}
        onApplyFitMode={(mode: Exclude<PdfFitMode, 'manual'>) => viewport.applyFitMode(mode)}
        bookTitle={book.title}
        activeChapterTitle={activeChapterTitle}
        hudVisible={effectiveHudVisible}
        peekOriginal={peekOriginal}
        onTogglePeekOriginal={() => setPeekOriginal((prev) => !prev)}
        searchToggleRef={searchToggleRef}
        toolbarLeftSlot={toolbarLeftSlot}
        extraAction={extraAction}
        imageAction={!('preview' in book) && !useEvidenceToolbar && !effectiveReadOnly && <ImageCreator book={book} page={viewport.visiblePage} onSaved={onDataChanged} />}
        navBackStack={viewport.navBackStack}
        readingTone={readingTone}
        onChangeReadingTone={handleChangeReadingTone}
        visiblePage={viewport.visiblePage}
        pageCount={viewport.pageCount}
        pageJumpInput={viewport.pageJumpInput}
        currentMetrics={viewport.currentMetrics}
        scalePermille={viewport.scalePermille}
        undoCount={history.undoStack.length}
        isReplayingHistory={history.isReplayingHistory}
        isSavingHighlight={annotations.hasPendingHighlightWrite}
        isSavingBookmark={annotations.isSavingBookmark}
        currentPageBookmark={annotations.currentPageBookmark}
        searchOpen={search.searchOpen}
        bookmarkPopoverOpen={annotations.bookmarkPopoverOpen}
        bookmarkLabelInput={annotations.bookmarkLabelInput}
        composingRef={composingRef}
        isComposing={isComposing}
        onSetComposingState={setComposingState}
        onNavBack={viewport.handleNavBack}
        onChangePage={viewport.changePage}
        onPageJumpInputChange={viewport.setPageJumpInput}
        onPageJumpSubmit={submitPageJump}
        onResetPageJumpInput={() => viewport.setPageJumpInput(String(viewport.visiblePage + 1))}
        onChangeScale={(nextScale) => viewport.changeScale(nextScale)}
        onUndo={() => void history.handleUndo()}
        onOpenBookmarkPopover={annotations.openBookmarkPopover}
        onToggleSearch={() => {
          if (search.searchOpen) {
            search.closeSearchBar();
          } else {
            annotations.clearNativeSelection();
            search.setSearchOpen(true);
            requestAnimationFrame(() => searchInputRef.current?.focus());
          }
        }}
        onBookmarkCompositionStart={annotations.markBookmarkEdited}
        onBookmarkLabelChange={annotations.setBookmarkLabelInput}
        onSaveBookmark={(e) => void annotations.handleSaveBookmark(e)}
        onRemoveBookmark={() => void annotations.handleRemoveBookmark()}
        onCloseBookmarkPopover={dismissBookmark}
      />

      <PdfSearchBar
        hideSnippet={Boolean(preview)}
        searchInputRef={searchInputRef}
        searchOpen={search.searchOpen}
        searchQuery={search.searchQuery}
        executedQuery={search.executedQuery}
        isSearching={search.isSearching}
        searchHits={search.searchHits}
        activeHitIndex={search.activeHitIndex}
        scannedPagesCount={search.scannedPagesCount}
        pageCount={viewport.pageCount}
        activeHit={search.activeHit}
        onSubmit={search.handleSearchSubmit}
        onInputChange={search.handleSearchInputChange}
        onCompositionStart={() => setComposingState(true)}
        onCompositionEnd={(val) => {
          setComposingState(false);
          search.scheduleDebouncedSearch(val);
        }}
        onKeyDown={search.handleSearchKeyDown}
        onStepHit={search.stepSearchHit}
        onClose={search.closeSearchBar}
      />

      {/* Virtualized Multi-Page Scroll Viewport */}
      <div
        ref={scrollContainerRef}
        role="region"
        aria-label={`Nội dung PDF: ${book.title}`}
        tabIndex={0}
        onScroll={viewport.handleScroll}
        className="ash-paper-surface min-h-0 flex-1 overflow-auto p-3 md:p-4"
      >
        <div
          className="mx-auto flex flex-col items-center gap-4"
          style={{ minHeight: viewport.pageLayoutSlots.totalHeightPx, minWidth: viewport.pageLayoutSlots.slots[0]?.widthPx }}
        >
          {viewport.pageLayoutSlots.slots.map((slot) => {
            const idx = slot.pageIndex;
            const isBookReady = viewport.openedBookKey === book.id;
            const inWindow =
              isBookReady && idx >= viewport.windowStart && idx <= viewport.windowEnd;
            if (!inWindow) {
              return (
                <div
                  key={`placeholder-${idx}`}
                  data-page-placeholder={idx}
                  aria-hidden="true"
                  className="pdf-page-skeleton shrink-0 rounded-sm"
                  style={{
                    width: `${slot.widthPx}px`,
                    height: `${slot.heightPx}px`,
                  }}
                />
              );
            }

            const metrics: PdfPageMetrics = viewport.metricsByPage[idx] ?? {
              pageIndex: idx,
              widthPt: viewport.fallbackDims.widthPt,
              heightPt: viewport.fallbackDims.heightPt,
              label: null,
            };
            const pageHighlights = annotations.highlightsByPage.get(idx) ?? [];
            const citation = idx === jumpToPage && temporary?.length ? temporary : undefined;

            return (
              <PdfPageCanvas
                key={`page-${book.id}-${idx}`}
                bookId={book.id}
                metrics={metrics}
                scalePermille={viewport.scalePermille}
                renderScalePermille={viewport.renderScalePermille}
                deferRaster={idx !== viewport.visiblePage && settledPage !== priorityKey}
                onRasterSettled={idx === viewport.visiblePage ? releaseNeighbours : undefined}
                displayWidthPx={slot.widthPx}
                displayHeightPx={slot.heightPx}
                readingTone={readingTone}
                peekOriginal={peekOriginal}
                highlights={pageHighlights}
                activeHighlightId={selectedHighlightId}
                sourceRects={Boolean(preview && citation)}
                searchRects={citation ?? search.searchRectsByPage.get(idx)}
                activeSearchRects={citation ?? search.activeHit?.rects}
                onSelectHighlight={effectiveReadOnly ? undefined : selectHighlight}
                onActivateLink={preview ? undefined : (link, srcPage) => void viewport.handleActivatePdfLink(link, srcPage)}
                onTextSelection={effectiveReadOnly ? undefined : annotations.handleTextSelection}
                onTouchSelectionChange={effectiveReadOnly ? undefined : annotations.handleTouchSelectionChange}
                disableSelection={effectiveReadOnly || Boolean(annotations.highlightDraft)}
                onPageTap={onPageTap ? () => onPageTap() : undefined}
                onPageDoubleTap={!compact && !effectiveReadOnly ? handleCanvasDoubleTap : undefined}
                onError={reportError}
              />
            );
          })}
        </div>
      </div>

      {standalone && !hideBottomHud && (
        <>
          {portraitBackLabel && (
            <button
              type="button"
              data-testid="pdf-nav-back-btn"
              data-hud-hidden={(effectiveImmersive && !effectiveHudVisible) || undefined}
              aria-hidden={(effectiveImmersive && !effectiveHudVisible) || undefined}
              inert={effectiveImmersive && !effectiveHudVisible ? true : undefined}
              onClick={viewport.handleNavBack}
              aria-label={portraitBackLabel.name}
              title={portraitBackLabel.title}
              className="ash-btn pdf-scrubber-nav-back min-h-touch min-w-12 rounded-full px-3 text-label"
              data-variant="secondary"
            >
              <span className="num">{portraitBackLabel.text}</span>
            </button>
          )}

          {(viewport.fitMode === 'col-left' || viewport.fitMode === 'col-right') && (
            <div
              role="group"
              aria-label="Chọn cột đọc nhanh"
              data-testid="pdf-col-snap-bar"
              data-hud-hidden={(effectiveImmersive && !effectiveHudVisible) || undefined}
              aria-hidden={(effectiveImmersive && !effectiveHudVisible) || undefined}
              inert={effectiveImmersive && !effectiveHudVisible ? true : undefined}
              className="pdf-col-snap-bar"
            >
              <button
                type="button"
                data-testid="pdf-col-left-btn"
                aria-pressed={viewport.fitMode === 'col-left'}
                onClick={() => viewport.applyFitMode('col-left')}
                className="pdf-col-snap-btn"
              >
                ◀ Cột 1/2
              </button>
              <button
                type="button"
                data-testid="pdf-col-right-btn"
                aria-pressed={viewport.fitMode === 'col-right'}
                onClick={() => viewport.applyFitMode('col-right')}
                className="pdf-col-snap-btn"
              >
                Cột 2/2 ▶
              </button>
            </div>
          )}

          <PdfBottomScrubber
          bookId={book.id}
          visiblePage={viewport.visiblePage}
          pageCount={viewport.pageCount}
          pageJumpInput={viewport.pageJumpInput}
          currentMetrics={viewport.currentMetrics}
          tocItems={tocItems}
          hudVisible={effectiveHudVisible}
          immersiveTouch={effectiveImmersive}
          composingRef={composingRef}
          isComposing={isComposing}
          onSetComposingState={setComposingState}
          onChangePage={viewport.changePage}
          onPageJumpInputChange={viewport.setPageJumpInput}
          onPageJumpSubmit={submitPageJump}
          onResetPageJumpInput={() => viewport.setPageJumpInput(String(viewport.visiblePage + 1))}
        />
        </>
      )}

      {/* Non-shifting Undo/Redo Toast */}
      {history.undoToast && (
        <div
          data-testid="pdf-undo-toast"
          role="status"
          aria-live="polite"
          className="lib-surface-card-strong lib-text-primary pointer-events-none absolute top-14 right-3 z-(--z-modal) rounded-lg border px-2.5 py-1.5 text-label font-medium shadow-md"
        >
          {history.undoToast}
        </div>
      )}

      {!effectiveReadOnly && (
        <>
          <PdfQuickHighlightPill
            visible={!annotations.highlightDraft}
            pendingTouchSelection={annotations.pendingTouchSelection}
            pendingTouchRef={pendingTouchRef}
            capturingTouchBtnRef={annotations.capturingTouchBtnRef}
            preferredColor={annotations.preferredColor}
            isSavingHighlight={annotations.isSavingHighlight}
            onQuickCreateHighlight={(captured, colorKey) =>
              void annotations.handleQuickCreateHighlight(captured, colorKey)
            }
            onClearNativeSelection={annotations.clearNativeSelection}
            onOpenHighlightDraft={(captured) =>
              annotations.handleTextSelection(captured.pageIndex, captured.quotedText, captured.rects)
            }
            onQuickCreateCloze={
              onCreateClozeFromHighlight
                ? (captured) => void annotations.handleQuickCreateCloze(captured)
                : undefined
            }
          />

          <PdfAnnotationSidebar
            highlightDraft={annotations.highlightDraft}
            customTagInput={annotations.customTagInput}
            isSavingHighlight={annotations.isSavingHighlight}
            canCreateCloze={Boolean(onCreateClozeFromHighlight)}
            composingRef={composingRef}
            isComposing={isComposing}
            onSetComposingState={next => {
              if (next) annotations.markHighlightEdited();
              setComposingState(next);
            }}
            onCloseDraft={annotations.closeHighlightDraft}
            guardRef={draftGuard}
            panelRef={annotationPanel}
            onSelectColor={(colorKey) => {
              annotations.setPreferredColor(colorKey);
              annotations.setHighlightDraft((prev) => (prev ? { ...prev, colorKey } : prev));
            }}
            onNoteChange={(noteText) =>
              annotations.setHighlightDraft((prev) => (prev ? { ...prev, noteText } : prev))
            }
            onToggleTag={annotations.toggleDraftTag}
            onCustomTagInputChange={annotations.setCustomTagInput}
            onAddCustomTag={annotations.addCustomTagToDraft}
            onDeleteHighlight={(highlightId) => void annotations.handleDeleteHighlight(highlightId)}
            onCreateClozeFromDraft={() => {
              const create = () => void annotations.handleCreateClozeFromDraft();
              // Nháp mới được lưu cùng thẻ; nháp sửa bị đóng mà không lưu.
              if (annotations.highlightDraft?.mode === 'edit') leaveDraft(create);
              else create();
            }}
            onSaveHighlight={() => void annotations.handleSaveHighlight()}
          />
        </>
      )}
    </section>
  );
}
