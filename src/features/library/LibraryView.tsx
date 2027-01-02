import { useBackLayer } from '../../lib/backStack';
import { requestLeave, SectionDrafts, useSectionDraft, useSectionDrafts, useSectionLeave } from '../../components/ConfirmDialog';
import { desktopHost, usePaneWidth, useViewportHeight, useViewportWidth } from '../../lib/layout';
import { useModal } from '../../lib/useModal';
import { isAltChordShortcut, isEditableTarget, isSingleKeyShortcut, shouldIgnoreGlobalShortcut } from '../../lib/keyboard';
import type { WorkbenchReturnContext } from '../workbench/WorkbenchView';
import { ArrowLeft, BookOpen, Link2, Maximize2, PanelLeft, PanelLeftClose, X } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  ashApi,
  type BookStudyLinksSnapshot,
  type NormalizedRect,
  type LibraryBook,
  type LibraryBookmark,
  type LibraryHighlight,
  type PdfTocItem,
} from '../../lib/tauriApi';
import { formatImportErrorVi, formatRestoreErrorVi } from '../../lib/restoreErrors';
import { createStoreWriter, getStoreGeneration, isStoreGenerationCurrent } from '../../lib/storeGeneration';
import { useBusyAction, useDelayedBusy } from '../../lib/useDelayedBusy';
import { InlineStatus } from '../../components/InlineStatus';
import { InlineClozeDrawer, type InlineClozeDraft, type InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import { request as resourceRequest, type Catalog as ResourceCatalog, type Kind as ResourceKind } from '../resources/model';
import { findRelatedResources } from '../resources/handbook/resourceMatcher';
import { LibraryBookshelf, type ShelfReturn } from './LibraryBookshelf';
import { isAndroidPlatform, LibrarySidebar, type LibrarySidebarTab, type SidebarDraft } from './LibrarySidebar';
import { type PdfHighlightClozeTarget, PdfReaderPane } from './PdfReaderPane';
import { LibrarySidebarPinnedContext } from './PdfReaderToolbar';
import {
  partitionBookStudyLinks,
  PdfStudyLinksDrawer,
  resolveActiveChapterSpan,
} from './PdfStudyLinksDrawer';

const SHORT_READER_HEIGHT_PX = 480;
const IMPORT_NOTICE_MS = 5000;

interface ImportNotice {
  message: string;
  bookId?: string;
  /** Có lỗi hoặc trùng: giữ tới khi người dùng đóng. */
  keep: boolean;
  /** Đã đọc ở màn trước, dựng lại ở màn mới thì không đọc nữa. */
  announced?: boolean;
}

function ImportBanner({ notice, autoHide, offersSync, onClose, children }: {
  notice: ImportNotice;
  autoHide: boolean;
  /** Nút đồng bộ hiện sau thì đếm lại từ đầu để còn kịp bấm. */
  offersSync: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const pointerInside = useRef(false);
  const [round, restart] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!autoHide) return;
    const timer = window.setTimeout(() => {
      // Nút vừa bấm có thể bị gỡ mà không báo blur, nên hỏi tiêu điểm thật lúc hết giờ.
      if (pointerInside.current || host.current?.contains(document.activeElement)) restart();
      else onClose();
    }, IMPORT_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [autoHide, offersSync, round, onClose]);
  return (
    <div ref={host} data-testid="library-import-notice"
      className="lib-status-bar flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-label"
      onPointerEnter={event => { pointerInside.current = event.pointerType !== 'touch'; }}
      onPointerLeave={() => { pointerInside.current = false; restart(); }}
      onBlur={restart}>
      <span role={notice.announced ? undefined : 'status'} className="min-w-0 flex-[1_1_10em] wrap-anywhere">{notice.message}</span>
      {children}
      <button type="button" aria-label="Đóng thông báo nhập PDF"
        className="ash-btn min-h-touch min-w-12"
        data-variant="ghost"
        data-size="icon"
        onClick={onClose}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

/** Đủ chỗ cho trang sách rộng 720 px bên cạnh thanh bên 288 px. Hẹp hơn thì chỉ ghim khi người dùng mở. */
const AUTO_PIN_WIDTH_PX = 288 + 720;

function hasAssistiveHudFocus(host: HTMLElement | null): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !host?.contains(active)) return false;
  if (!active.closest('.pdf-hud-top, .pdf-scrubber-bar, .pdf-col-snap-bar, .pdf-scrubber-nav-back')) {
    return false;
  }
  if (document.documentElement.dataset.kbd === '1') return true;
  try {
    return active.matches(':focus-visible');
  } catch {
    return false;
  }
}

function shouldSuppressReaderAutoHide(host: HTMLElement | null, sheetOpen: boolean): boolean {
  if (sheetOpen) return true;
  const root = document.documentElement;
  if (root.hasAttribute('data-ime-open')) return true;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(forced-colors: active)')?.matches) {
    return true;
  }
  const active = document.activeElement;
  if (isEditableTarget(active)) return true;
  if (host?.querySelector('.pdf-search-bar, .pdf-bookmark-form, .pdf-annotation, .pdf-study-links, .pdf-quick-pill')) {
    return true;
  }
  if (hasAssistiveHudFocus(host)) {
    return true;
  }
  if (document.querySelector('dialog[open]:not(.is-docked), [aria-modal="true"]')) {
    return true;
  }
  return false;
}

export interface LibraryJumpTarget {
  bookId: string;
  pageIndex: number;
  highlightId?: string | null;
  seq?: number;
  matchRects?: NormalizedRect[];
}

export interface LibraryBookReturnContext {
  bookId: string;
  bookTitle: string;
  pageIndex: number;
}

export interface LibraryViewProps {
  initialBookId?: string | null;
  initialViewMode?: 'shelf' | 'reader';
  jumpTarget?: LibraryJumpTarget | null;
  returnToQuestion?: WorkbenchReturnContext | null;
  onReturnToQuestion?: () => void;
  onDismissReturnToQuestion?: () => void;
  onActiveBookChange?: (book: LibraryBook | null) => void;
  onOpenQuestionFromBook?: (questionId: number, context: LibraryBookReturnContext) => void;
  onOpenFlashcardFromBook?: (flashcardId: string) => void;
  onOpenResourceFromBook?: (itemId: string, kind: ResourceKind, context: LibraryBookReturnContext) => void;
  onStartChapterTutorFromBook?: (questionIds: number[], context: LibraryBookReturnContext) => void;
  isStrictExam?: boolean;
  onDataChanged?: () => void;
  hideMobileChrome?: boolean;
  onToggleMobileChrome?: () => void;
  onSetMobileChromeHidden?: (hidden: boolean) => void;
}

export function LibraryView(props: LibraryViewProps) {
  // Gom nháp của Reader và thanh bên cho cả điều hướng nội bộ lẫn đổi mục ở App.
  const drafts = useSectionDrafts();
  useSectionDraft(drafts.checkDrafts);
  return (
    <SectionDrafts.Provider value={drafts}>
      <LibraryContent {...props} />
    </SectionDrafts.Provider>
  );
}

function LibraryContent({
  initialBookId = null,
  initialViewMode,
  jumpTarget = null,
  returnToQuestion = null,
  onReturnToQuestion,
  onDismissReturnToQuestion,
  onActiveBookChange,
  onOpenQuestionFromBook,
  onOpenFlashcardFromBook,
  onOpenResourceFromBook,
  onStartChapterTutorFromBook,
  isStrictExam = false,
  onDataChanged,
  hideMobileChrome: _hideMobileChrome = false,
  onToggleMobileChrome: _onToggleMobileChrome,
  onSetMobileChromeHidden,
}: LibraryViewProps) {
  const unmountedRef = useRef<boolean>(false);
  const [writeStore] = useState(createStoreWriter);
  const tocGenRef = useRef<number>(0);
  const openedBookReadyIdRef = useRef<string | null>(null);
  const booksRef = useRef<LibraryBook[]>([]);
  // Các giá trị khởi tạo bên dưới đã áp dụng đích đầu tiên.
  const consumedJump = useRef(jumpTarget);
  const booksLoadCompletedRef = useRef<boolean>(false);
  const booksLoadInFlightRef = useRef<boolean>(false);

  const [platform, setPlatform] = useState<string>('windows');
  const [books, setBooks] = useState<LibraryBook[]>([]);
  booksRef.current = books;
  const [selectedBookId, setSelectedBookId] = useState<string | null>(
    jumpTarget?.bookId ?? initialBookId ?? null,
  );
  const selectedBookIdRef = useRef<string | null>(selectedBookId);
  selectedBookIdRef.current = selectedBookId;
  const [tocItems, setTocItems] = useState<PdfTocItem[]>([]);
  const [bookmarks, setBookmarks] = useState<LibraryBookmark[]>([]);
  const [savingBookmarkCount, setSavingBookmarkCount] = useState<number>(0);
  const savingBookmarkCountRef = useRef<number>(0);
  const checkSavingBookmarkDraft = useCallback(
    () => (savingBookmarkCountRef.current > 0 ? 'busy' : 'clean'),
    [],
  );
  useSectionDraft(checkSavingBookmarkDraft);
  const [highlights, setHighlights] = useState<LibraryHighlight[]>([]);
  const [highlightCardCounts, setHighlightCardCounts] = useState<Record<string, number> | null>(null);
  const [loadingCounts, setLoadingCounts] = useState(true);
  const [countsRevision, retryCounts] = useReducer(n => n + 1, 0);
  const [studyLinksOpen, setStudyLinksOpen] = useState(false);
  const [studyLinksSnapshot, setStudyLinksSnapshot] = useState<BookStudyLinksSnapshot | null>(null);
  const [studyLinksLoading, setStudyLinksLoading] = useState(false);
  const [studyLinksError, setStudyLinksError] = useState<string | null>(null);
  const [studyLinksRevision, retryStudyLinks] = useReducer(n => n + 1, 0);
  const resourceCatalogRef = useRef<{ generation: number; items: ResourceCatalog['items'] } | null>(null);
  const [resourceCatalogItems, setResourceCatalogItems] = useState<ResourceCatalog['items']>([]);
  const [resourceCatalogLoading, setResourceCatalogLoading] = useState(false);
  const [resourceCatalogError, setResourceCatalogError] = useState<string | null>(null);
  const [resourceCatalogRevision, retryResourceCatalog] = useReducer(n => n + 1, 0);
  const lastResourceRetryRef = useRef(0);
  // Bảng tạm bị gỡ khi chọn đoạn, mở Cloze hoặc chuyển sang bố cục ghim.
  const [sidebarTab, setSidebarTab] = useState<LibrarySidebarTab>('toc');
  const [onlyWithoutCard, setOnlyWithoutCard] = useState(false);

  const [matchRects, setMatchRects] = useState(jumpTarget?.matchRects);
  const [readerJumpPage, setReaderJumpPage] = useState<number | null>(
    jumpTarget?.pageIndex ?? null,
  );
  const [currentPageIndex, setCurrentPageIndex] = useState<number>(jumpTarget?.pageIndex ?? 0);
  const [readerJumpSeq, setReaderJumpSeq] = useState<number>(jumpTarget?.seq ?? 0);
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(
    jumpTarget?.highlightId ?? null,
  );

  const [isLoadingBooks, setIsLoadingBooks] = useState<boolean>(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<ImportNotice | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showPostImportSync, setShowPostImportSync] = useState<boolean>(false);
  const importAction = useBusyAction({ resetImmediate: Boolean(errorMessage) });
  const postImportSyncAction = useBusyAction({ resetImmediate: Boolean(errorMessage) });
  const isImporting = importAction.pending;
  const isSyncingAfterImport = postImportSyncAction.pending;

  const [shelfReturn, setShelfReturn] = useState<ShelfReturn | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  // null: chưa ai chọn, mở theo bề rộng. Đã chọn thì giữ nguyên khi đổi cỡ cửa sổ.
  const [sidebarChoice, setSidebarChoice] = useState<boolean | null>(null);
  const [hudVisible, setHudVisible] = useState<boolean>(true);
  const autoHiddenHudRef = useRef<boolean>(false);
  const prevShortLandscapeRef = useRef<boolean>(false);
  const lastAutoHideBookRef = useRef<string | null>(null);
  const hudComposingRef = useRef<boolean>(false);
  const [viewMode, setViewMode] = useState<'shelf' | 'reader'>(
    () => initialViewMode ?? (jumpTarget || initialBookId ? 'reader' : 'shelf'),
  );
  const [inlineClozeTarget, setInlineClozeTarget] = useState<(PdfHighlightClozeTarget & { fromFilter?: boolean }) | null>(null);
  const clozeDraft = useRef<InlineClozeDraft>(null);
  const clozeComposing = useRef(false);
  const [returnToNotes, setReturnToNotes] = useState<{ id: string; saved: boolean } | null>(null);
  const [notesAnnouncement, setNotesAnnouncement] = useState('');

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const closeImportNotice = useCallback(() => setImportNotice(null), []);
  // Thông báo thành công không theo sang sách khác.
  const settleImportNotice = useCallback(() => {
    setImportNotice(notice => notice?.keep ? { ...notice, announced: true } : null);
  }, []);

  const loadBooks = useCallback(async (imported?: LibraryBook[]) => {
    booksLoadInFlightRef.current = true;
    setIsLoadingBooks(true);
    let list: LibraryBook[] | undefined;
    try {
      list = await ashApi.libraryListBooks();
      booksLoadCompletedRef.current = true;
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(formatRestoreErrorVi(err));
      }
    } finally {
      booksLoadInFlightRef.current = false;
      if (!unmountedRef.current) {
        setIsLoadingBooks(false);
      }
    }
    if (unmountedRef.current) return;
    if (imported) {
      // Nhập chỉ bổ sung sách. Danh sách thiếu hoặc tải lỗi không được gỡ Reader hay form đang sửa.
      setBooks(current => {
        const byId = new Map(list?.map(book => [book.id, book]));
        for (const book of [...current, ...imported]) {
          if (!byId.has(book.id)) byId.set(book.id, book);
        }
        return [...byId.values()];
      });
    } else if (list) {
      setBooks(list);
    }
    return list;
  }, []);

  useEffect(() => {
    void Promise.resolve(ashApi.spikeGetRuntimeInfo())
      .then((info) => {
        if (!unmountedRef.current) {
          setPlatform(info.platform);
        }
      })
      .catch(() => {});
    // Chỉ chọn sách mặc định lúc khởi tạo Reader, không chọn lại khi cập nhật danh sách.
    void loadBooks().then(list => {
      if (viewMode === 'reader' && list && !unmountedRef.current) {
        setSelectedBookId(current => list.some(book => book.id === current) ? current : list[0]?.id ?? null);
      }
    });
  }, [loadBooks]);

  // Cùng một lệnh nhảy có thể được truyền lại bằng object khác.
  useEffect(() => {
    const previous = consumedJump.current;
    if (previous === jumpTarget) return;
    consumedJump.current = jumpTarget;
    if (!jumpTarget || (jumpTarget.seq !== undefined && previous?.seq === jumpTarget.seq &&
        previous.bookId === jumpTarget.bookId)) return;
    setShelfReturn(null);
    setSelectedBookId(jumpTarget.bookId);
    setReaderJumpPage(jumpTarget.pageIndex);
    setCurrentPageIndex(jumpTarget.pageIndex);
    setMatchRects(jumpTarget.matchRects);
    setReaderJumpSeq((seq) => seq + 1);
    setActiveHighlightId(jumpTarget.highlightId ?? null);
    setMobileDrawerOpen(false);
    settleImportNotice();
    setViewMode('reader');
    if (
      booksLoadCompletedRef.current &&
      !booksLoadInFlightRef.current &&
      !booksRef.current.some((b) => b.id === jumpTarget.bookId)
    ) {
      void loadBooks();
    }
  }, [jumpTarget, loadBooks, settleImportNotice]);

  const selectedBook = books.find((b) => b.id === selectedBookId) ?? null;
  const showLoadingBooksText = useDelayedBusy(isLoadingBooks && !selectedBook, {
    resetImmediate: Boolean(errorMessage),
  });
  const touchHost = !desktopHost();

  useEffect(() => {
    if (!touchHost || !onSetMobileChromeHidden) {
      return;
    }
    const shouldHideChrome = viewMode === 'reader' && Boolean(selectedBook);
    onSetMobileChromeHidden(shouldHideChrome);
  }, [touchHost, viewMode, selectedBook, onSetMobileChromeHidden]);

  useEffect(() => {
    if (!touchHost || !onSetMobileChromeHidden) {
      return;
    }
    return () => {
      onSetMobileChromeHidden(false);
    };
  }, [touchHost, onSetMobileChromeHidden]);

  const inlineClozeSeed = useMemo<InlineClozeSeed | null>(() => {
    if (!inlineClozeTarget) {
      return null;
    }
    return {
      quotedText: inlineClozeTarget.quotedText,
      extraNote: inlineClozeTarget.noteText,
      bookId: inlineClozeTarget.bookId,
      bookTitle: inlineClozeTarget.bookTitle,
      pageIndex: inlineClozeTarget.pageIndex,
      highlightId: inlineClozeTarget.highlightId ?? null,
      sourceKind: 'libraryHighlight',
    };
  }, [
    inlineClozeTarget?.bookId,
    inlineClozeTarget?.bookTitle,
    inlineClozeTarget?.highlightId,
    inlineClozeTarget?.noteText,
    inlineClozeTarget?.pageIndex,
    inlineClozeTarget?.quotedText,
  ]);

  useEffect(() => {
    onActiveBookChange?.(viewMode === 'reader' ? selectedBook : null);
  }, [selectedBook, viewMode, onActiveBookChange]);

  // Không mang bộ lọc hoặc dữ liệu của sách trước sang sách mới.
  useLayoutEffect(() => {
    tocGenRef.current += 1;
    openedBookReadyIdRef.current = null;
    setTocItems([]);
    setBookmarks([]);
    setHighlights([]);
    setSidebarTab('toc');
    setOnlyWithoutCard(false);
    setReturnToNotes(null);
    setNotesAnnouncement('');
    setInlineClozeTarget(null);
    setStudyLinksOpen(false);
    setStudyLinksSnapshot(null);
    setStudyLinksError(null);
  }, [selectedBookId]);

  useEffect(() => {
    if (isStrictExam || viewMode !== 'reader' || !selectedBookId) {
      setStudyLinksOpen(false);
      setStudyLinksSnapshot(null);
      setStudyLinksError(null);
      setStudyLinksLoading(false);
      return;
    }
    if (typeof ashApi.knowledgeListBookStudyLinks !== 'function') {
      setStudyLinksSnapshot(null);
      setStudyLinksError(null);
      setStudyLinksLoading(false);
      return;
    }
    const generation = getStoreGeneration();
    let active = true;
    setStudyLinksLoading(true);
    setStudyLinksError(null);
    void Promise.resolve(ashApi.knowledgeListBookStudyLinks(selectedBookId))
      .then(
        (snapshot) => {
          if (!active || !isStoreGenerationCurrent(generation)) return;
          setStudyLinksSnapshot(snapshot);
          setStudyLinksError(null);
        },
        (err) => {
          if (!active || !isStoreGenerationCurrent(generation)) return;
          setStudyLinksSnapshot(null);
          setStudyLinksError(formatRestoreErrorVi(err));
        },
      )
      .finally(() => {
        if (active) setStudyLinksLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedBookId, viewMode, studyLinksRevision, isStrictExam]);

  useEffect(() => {
    if (inlineClozeTarget) {
      setStudyLinksOpen(false);
    }
  }, [inlineClozeTarget]);

  useEffect(() => {
    if (!studyLinksOpen || isStrictExam || viewMode !== 'reader' || !onOpenResourceFromBook) {
      setResourceCatalogLoading(false);
      return;
    }
    const generation = getStoreGeneration();
    const forceReload = resourceCatalogRevision !== lastResourceRetryRef.current;
    lastResourceRetryRef.current = resourceCatalogRevision;
    if (!forceReload && resourceCatalogRef.current?.generation === generation) {
      setResourceCatalogItems(resourceCatalogRef.current.items);
      setResourceCatalogError(null);
      setResourceCatalogLoading(false);
      return;
    }
    let active = true;
    setResourceCatalogLoading(true);
    setResourceCatalogError(null);

    const fetchSide = async (osce: boolean): Promise<ResourceCatalog['items']> => {
      const items: ResourceCatalog['items'] = [];
      let offset = 0;
      const pageSize = 50;
      const maxItems = 200;
      while (items.length < maxItems) {
        const catalog = await resourceRequest<ResourceCatalog>('resource_list', {
          osce,
          query: '',
          filter: '',
          offset,
        });
        if (!active || !isStoreGenerationCurrent(generation)) return [];
        items.push(...catalog.items.slice(0, maxItems - items.length));
        if (
          catalog.items.length === 0 ||
          offset + catalog.items.length >= catalog.total ||
          offset + pageSize >= maxItems
        ) {
          break;
        }
        offset += pageSize;
      }
      return items;
    };

    void Promise.all([fetchSide(true), fetchSide(false)])
      .then(
        ([osceItems, handbookItems]) => {
          if (!active || !isStoreGenerationCurrent(generation)) return;
          const combined = [...osceItems, ...handbookItems];
          resourceCatalogRef.current = { generation, items: combined };
          setResourceCatalogItems(combined);
          setResourceCatalogError(null);
        },
        (err) => {
          if (!active || !isStoreGenerationCurrent(generation)) return;
          resourceCatalogRef.current = null;
          setResourceCatalogItems([]);
          setResourceCatalogError(formatRestoreErrorVi(err));
        },
      )
      .finally(() => {
        if (active) setResourceCatalogLoading(false);
      });

    return () => {
      active = false;
    };
  }, [studyLinksOpen, isStrictExam, viewMode, onOpenResourceFromBook, resourceCatalogRevision]);

  // Mở lại cùng sách cũng phải đếm lại vì thẻ có thể đã bị xóa.
  useEffect(() => {
    setHighlightCardCounts(null);
    // Đặt đang tải ngay khi rời Reader để lúc mở lại không nháy "Chưa xác định".
    setLoadingCounts(true);
    if (viewMode !== 'reader' || !selectedBookId) return;
    // Chốt kho lúc bắt đầu từng lần đếm, bỏ kết quả trả về từ kho cũ.
    const generation = getStoreGeneration();
    let active = true;
    const finish = (counts: Record<string, number> | null) => {
      if (!active) return;
      if (isStoreGenerationCurrent(generation)) setHighlightCardCounts(counts);
      setLoadingCounts(false);
    };
    void Promise.resolve(ashApi.flashcardCountsByBookHighlights?.(selectedBookId))
      .then(counts => finish(counts ?? null), () => finish(null));
    return () => { active = false; };
  }, [selectedBookId, viewMode, countsRevision]);

  const handleBookOpened = useCallback((openedBookId: string) => {
    if (openedBookId !== selectedBookIdRef.current) {
      return;
    }
    openedBookReadyIdRef.current = openedBookId;
    const gen = ++tocGenRef.current;
    ashApi
      .libraryGetToc(openedBookId)
      .then((items) => {
        if (!unmountedRef.current && tocGenRef.current === gen && selectedBookIdRef.current === openedBookId) {
          setTocItems(items);
        }
      })
      .catch(() => {
        if (!unmountedRef.current && tocGenRef.current === gen) {
          setTocItems([]);
        }
      });
  }, []);

  const applyBatchImportResult = async (batch: {
    imported: Array<{ book: LibraryBook; deduplicated: boolean }>;
    deduplicated: Array<{ book: LibraryBook; deduplicated: boolean }>;
    failed: Array<{ displayName: string | null; reason: string }>;
  }) => {
    const allSuccess = [...batch.imported, ...batch.deduplicated];
    if (allSuccess.length > 0) {
      await loadBooks(allSuccess.map(item => item.book));
      if (unmountedRef.current) {
        return;
      }
    }

    if (allSuccess.length === 1 && batch.failed.length === 0) {
      const single = allSuccess[0];
      setImportNotice({
        bookId: single.book.id,
        keep: single.deduplicated,
        message: single.deduplicated
          ? `Sách đã tồn tại trong tủ sách: ${single.book.title}`
          : `Đã nhập ${single.book.title}`,
      });
    } else {
      const summaryParts: string[] = [`Đã nhập ${batch.imported.length} sách`];
      if (batch.deduplicated.length > 0) {
        summaryParts.push(`${batch.deduplicated.length} trùng lặp${batch.failed.length ? '' : ' (SHA-256)'}`);
      }
      if (batch.failed.length > 0) {
        summaryParts.push(`${batch.failed.length} lỗi`);
      }
      const firstFail = batch.failed[0];
      const detailSuffix = firstFail
        ? ` (${firstFail.displayName ? `${firstFail.displayName}: ` : ''}${formatImportErrorVi(firstFail.reason, 'pdf')})`
        : '';
      setImportNotice({
        message: `${summaryParts.join(' · ')}${detailSuffix}`,
        keep: batch.deduplicated.length + batch.failed.length > 0,
      });
    }
    if (allSuccess.length > 0) {
      const syncSt = await Promise.resolve(ashApi.syncGetStatus?.()).catch(() => null);
      if (!unmountedRef.current && syncSt?.syncStatus === 'ready' && syncSt.hasSealedToken) {
        setShowPostImportSync(true);
      }
    }
  };

  const handleImportPdf = async () => {
    await importAction.run(async () => {
      setImportNotice(null);
      setErrorMessage(null);
      setStatusMessage(null);
      setShowPostImportSync(false);
      try {
        if (isAndroidPlatform(platform)) {
          const batch = await writeStore(() => ashApi.libraryPickAndImportPdfsAndroid()).catch((err: unknown) => {
            const message = err instanceof Error ? err.message : String(err);
            if (!/^(?:plugin invoke failed:\s*)?Người dùng đã hủy chọn tệp PDF[.!]?$/i.test(message)) {
              throw err;
            }
            if (!unmountedRef.current) {
              setStatusMessage('Đã hủy chọn tệp.');
            }
            return null;
          });
          if (unmountedRef.current || !batch) {
            return;
          }
          await applyBatchImportResult(batch);
          return;
        }

        const pickedPaths = await ashApi.libraryPickPdfFiles();
        if (unmountedRef.current || !pickedPaths || pickedPaths.length === 0) {
          return;
        }
        const batch = await writeStore(() => ashApi.libraryImportPdfPaths(pickedPaths));
        if (unmountedRef.current || !batch) {
          return;
        }
        await applyBatchImportResult(batch);
      } catch (err) {
        importAction.resetVisual();
        if (!unmountedRef.current) {
          setErrorMessage(formatImportErrorVi(err, 'pdf'));
        }
      }
    });
  };

  const handleSyncAfterImport = async () => {
    await postImportSyncAction.run(async () => {
      setErrorMessage(null);
      try {
        const report = await writeStore(() => ashApi.syncGoogleRunNow());
        if (unmountedRef.current) {
          return;
        }
        setShowPostImportSync(false);
        // Đồng bộ có thể thêm hoặc xóa thẻ của sách đang mở.
        retryCounts();
        await loadBooks();
        if (!unmountedRef.current) {
          setStatusMessage(
            `Đã đồng bộ metadata & ghi chú (+${report?.applyReport?.eventsApplied ?? 0} cập nhật).`,
          );
        }
      } catch (err) {
        postImportSyncAction.resetVisual();
        if (!unmountedRef.current) {
          setImportNotice(notice => notice && { ...notice, keep: true });
          setErrorMessage(formatRestoreErrorVi(err));
        }
      }
    });
  };

  const handleUpdateBookMetadata = async (
    bookId: string,
    input: {
      title: string;
      authors: string;
      citationAliases: string[];
      pageLabelOffset: number;
    },
  ): Promise<boolean> => {
    setErrorMessage(null);
    try {
      const updated = await writeStore(() => ashApi.libraryUpdateBookMetadata(bookId, input));
      if (unmountedRef.current) {
        return false;
      }
      setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      setStatusMessage('Đã cập nhật thông tin sách.');
      return true;
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(formatRestoreErrorVi(err));
      }
      return false;
    }
  };

  const handleDeleteBook = async (bookId: string): Promise<boolean> => {
    setErrorMessage(null);
    try {
      await writeStore(() => ashApi.libraryDeleteBook(bookId));
      if (unmountedRef.current) {
        return false;
      }
      const wasSelected = selectedBookIdRef.current === bookId;
      const remainingBooks = booksRef.current.filter((b) => b.id !== bookId);
      setBooks(remainingBooks);
      setImportNotice(notice => notice?.bookId === bookId ? null : notice);
      setSelectedBookId((prevSel) => {
        if (prevSel !== bookId) {
          return prevSel;
        }
        return remainingBooks[0]?.id ?? null;
      });
      if (wasSelected) {
        setReaderJumpPage(null);
        setActiveHighlightId(null);
      }
      if (remainingBooks.length === 0) {
        setViewMode('shelf');
      }
      setStatusMessage('Đã xóa sách khỏi tủ sách.');
      return true;
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(formatRestoreErrorVi(err));
      }
      return false;
    }
  };

  const handleSidebarJump = (pageIndex: number, highlightId?: string | null) => {
    setMatchRects(undefined);
    setReaderJumpPage(pageIndex);
    setReaderJumpSeq((seq) => seq + 1);
    setActiveHighlightId(highlightId ?? null);
    setMobileDrawerOpen(false);
  };

  const handleRenameBookmark = async (bookmarkId: string, label: string): Promise<boolean> => {
    setErrorMessage(null);
    savingBookmarkCountRef.current += 1;
    setSavingBookmarkCount(savingBookmarkCountRef.current);
    try {
      const updated = await writeStore(() => ashApi.libraryUpdateBookmark(bookmarkId, label));
      if (!unmountedRef.current) {
        setBookmarks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      }
      return true;
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(formatRestoreErrorVi(err));
      }
      return false;
    } finally {
      savingBookmarkCountRef.current = Math.max(0, savingBookmarkCountRef.current - 1);
      if (!unmountedRef.current) {
        setSavingBookmarkCount(savingBookmarkCountRef.current);
      }
    }
  };

  const handleDeleteBookmark = async (bookmarkId: string): Promise<boolean> => {
    setErrorMessage(null);
    try {
      await writeStore(() => ashApi.libraryDeleteBookmark(bookmarkId));
      if (!unmountedRef.current) {
        setBookmarks((prev) => prev.filter((b) => b.id !== bookmarkId));
      }
      return true;
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(formatRestoreErrorVi(err));
      }
      return false;
    }
  };

  const handleReaderError = useCallback((msg: string) => {
    setErrorMessage(formatRestoreErrorVi(msg));
  }, []);

  const handlePageTap = () => {
    if (desktopHost()) {
      return;
    }
    autoHiddenHudRef.current = false;
    setHudVisible((prev) => !prev);
  };

  const handleReaderHighlightsChanged = useCallback((nextList: LibraryHighlight[]) => {
    setHighlights(nextList);
    const activeBookId = selectedBookIdRef.current;
    if (!activeBookId) {
      return;
    }
    setBooks((prev) =>
      prev.map((b) =>
        b.id === activeBookId && b.highlightCount !== nextList.length
          ? { ...b, highlightCount: nextList.length }
          : b,
      ),
    );
  }, []);

  const handleReaderCurrentPageChange = useCallback((nextPageIndex: number) => {
    setCurrentPageIndex(nextPageIndex);
    const activeBookId = selectedBookIdRef.current;
    if (!activeBookId || openedBookReadyIdRef.current !== activeBookId) {
      return;
    }
    setBooks((prev) =>
      prev.map((b) =>
        b.id === activeBookId &&
        (b.lastReadPageIndex !== nextPageIndex || b.lastOpenedMs === null)
          ? {
              ...b,
              lastReadPageIndex: nextPageIndex,
              lastOpenedMs: b.lastOpenedMs ?? Date.now(),
            }
          : b,
      ),
    );
  }, []);

  const leaveSection = useSectionLeave();
  const sidebarGuard = useRef<((leave: () => void) => void) | null>(null);
  const leaveSidebar = useCallback((leave: () => void) => {
    if (savingBookmarkCountRef.current > 0) return;
    if (sidebarGuard.current) sidebarGuard.current(leave);
    else leave();
  }, []);
  const handleReturnToShelf = () => leaveSection(() => {
    openedBookReadyIdRef.current = null;
    setMobileDrawerOpen(false);
    setHudVisible(true);
    setImportNotice(notice => notice && { ...notice, announced: true });
    setViewMode('shelf');
    onSetMobileChromeHidden?.(false);
  });

  useBackLayer(viewMode === 'reader', () => {
    handleReturnToShelf();
    return 'handled';
  });

  const libraryHost = useRef<HTMLDivElement>(null);
  const windowWidth = useViewportWidth();
  const windowHeight = useViewportHeight();
  const libraryWidth = usePaneWidth(libraryHost, viewMode === 'reader') || windowWidth;
  const canPin = !touchHost && libraryWidth >= 600 + 288;
  const sidebarOpen = sidebarChoice ?? libraryWidth >= AUTO_PIN_WIDTH_PX;
  const sidebarPinned = canPin && sidebarOpen;
  const temporary = !canPin && mobileDrawerOpen && viewMode === 'reader';
  const sidebarShown = viewMode === 'reader' && (temporary || sidebarPinned);
  const sidebarDraft = useRef<SidebarDraft | null>(null);
  const draftCanPin = useRef(canPin);
  // Đổi cỡ cửa sổ gỡ thanh bên thì mở lại cùng bản nháp. Ẩn vì lý do khác là người dùng đã bỏ nháp.
  useLayoutEffect(() => {
    const crossed = draftCanPin.current !== canPin;
    draftCanPin.current = canPin;
    if (sidebarShown || !sidebarDraft.current) return;
    if (!crossed || viewMode !== 'reader') {
      sidebarDraft.current = null;
      return;
    }
    // Ngăn kéo mở sau sẽ đè lên câu hỏi bỏ nháp đang chờ, nên coi như chọn ở lại.
    document.querySelector('dialog.ash-confirm[open]')?.dispatchEvent(new Event('cancel', { cancelable: true }));
    if (canPin) setSidebarChoice(true);
    else setMobileDrawerOpen(true);
  }, [canPin, sidebarShown, viewMode]);
  // Thông báo đã đọc không được đọc lại khi thanh bên dựng lại.
  useEffect(() => {
    if (!sidebarShown) setNotesAnnouncement('');
  }, [sidebarShown]);
  // Sáu mục tiêu chạm 48 px không vừa khi Windows còn dưới 304 px sau rail.
  const tiny = libraryWidth < 304;
  const isShortLandscape =
    touchHost &&
    windowHeight < SHORT_READER_HEIGHT_PX &&
    windowWidth >= windowHeight;
  const readerSheetOpen = mobileDrawerOpen || Boolean(inlineClozeTarget);

  const showHudAndFocusToolbar = useCallback(() => {
    autoHiddenHudRef.current = false;
    setHudVisible(true);
    window.requestAnimationFrame(() => {
      libraryHost.current
        ?.querySelector<HTMLElement>('.pdf-hud-top button:not(:disabled)')
        ?.focus({ preventScroll: true });
    });
  }, []);

  useLayoutEffect(() => {
    if (!touchHost || viewMode !== 'reader' || !selectedBook) {
      prevShortLandscapeRef.current = false;
      lastAutoHideBookRef.current = null;
      autoHiddenHudRef.current = false;
      return;
    }
    const enteringShort = isShortLandscape && (
      !prevShortLandscapeRef.current || lastAutoHideBookRef.current !== selectedBook.id
    );
    const leavingShort = !isShortLandscape && prevShortLandscapeRef.current;
    prevShortLandscapeRef.current = isShortLandscape;

    if (enteringShort) {
      lastAutoHideBookRef.current = selectedBook.id;
      if (!shouldSuppressReaderAutoHide(libraryHost.current, readerSheetOpen)) {
        autoHiddenHudRef.current = true;
        setHudVisible(false);
      }
    } else if (leavingShort && autoHiddenHudRef.current) {
      autoHiddenHudRef.current = false;
      setHudVisible(true);
    }
  }, [touchHost, viewMode, selectedBook?.id, isShortLandscape, readerSheetOpen]);

  useEffect(() => {
    if (!touchHost || viewMode !== 'reader' || !selectedBook || hudVisible) {
      return;
    }
    const onCompositionStart = () => { hudComposingRef.current = true; };
    const onCompositionEnd = () => { hudComposingRef.current = false; };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.repeat ||
        shouldIgnoreGlobalShortcut(event, document.activeElement, hudComposingRef.current) ||
        (event.target instanceof Element && isEditableTarget(event.target))
      ) {
        return;
      }
      if (document.querySelector('dialog[open]:not(.is-docked), [aria-modal="true"]')) {
        return;
      }
      const isPaperEnter =
        event.key === 'Enter' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.target instanceof Element &&
        event.target.classList.contains('ash-paper-surface');
      if (
        isPaperEnter ||
        isSingleKeyShortcut(event, 'h', document.activeElement, hudComposingRef.current) ||
        isAltChordShortcut(event, 'h', document.activeElement, hudComposingRef.current)
      ) {
        event.preventDefault();
        showHudAndFocusToolbar();
      }
    };
    window.addEventListener('compositionstart', onCompositionStart, true);
    window.addEventListener('compositionend', onCompositionEnd, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      hudComposingRef.current = false;
      window.removeEventListener('compositionstart', onCompositionStart, true);
      window.removeEventListener('compositionend', onCompositionEnd, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [touchHost, viewMode, selectedBook, hudVisible, showHudAndFocusToolbar]);
  const closeDrawer = useCallback(() => leaveSidebar(() => setMobileDrawerOpen(false)), [leaveSidebar]);
  const tocDialog = useModal(temporary, closeDrawer);
  const resumeNotes = (id: string, saved: boolean) => {
    if (!inlineClozeTarget?.fromFilter || !onlyWithoutCard || sidebarTab !== 'highlights') return;
    setReturnToNotes({ id, saved });
  };
  // Chỉ quay về Ghi chú khi khung Cloze đã đóng thật.
  useLayoutEffect(() => {
    if (!returnToNotes) return;
    if (viewMode !== 'reader') {
      setReturnToNotes(null);
      return;
    }
    if (inlineClozeTarget) {
      // Vừa lưu mà còn nháp hoặc đang ghép chữ thì giữ nguyên khung và tiêu điểm.
      // Bỏ nháp để mở Cloze khác thì cũng ở lại.
      if (returnToNotes.saved && clozeDraft.current?.state === 'clean' && !clozeComposing.current) {
        setInlineClozeTarget(null);
      } else {
        setReturnToNotes(null);
      }
      return;
    }
    if (!canPin && !mobileDrawerOpen) {
      // Bảng mở từ đây trả tiêu điểm về nút mở bảng khi đóng.
      sidebarToggle.current?.focus({ preventScroll: true });
      setMobileDrawerOpen(true);
      return;
    }
    setReturnToNotes(null);
    const panel = libraryHost.current?.querySelector('.reader-toc [role="tabpanel"]');
    if (!panel) return;
    const rows = Array.from(panel.querySelectorAll<HTMLElement>('[data-highlight-card]'));
    const same = rows.find(row => row.dataset.highlightCard === returnToNotes.id);
    // Đoạn vừa có thẻ rời danh sách: sang đoạn kế, hết thì đoạn gần nhất phía trên.
    const order = (id?: string) => highlights.findIndex(hl => hl.id === id);
    const index = order(returnToNotes.id);
    const nearest = rows.find(row => order(row.dataset.highlightCard) > index) ?? rows.at(-1);
    const focus = (same ? same.querySelector<HTMLButtonElement>('.ash-btn') : nearest?.querySelector<HTMLButtonElement>('button'))
      ?? panel.querySelector<HTMLButtonElement>('[role="radio"][aria-checked="true"]');
    focus?.focus();
    if (!same) {
      setNotesAnnouncement(rows.length
        ? `Đã tạo thẻ. Còn ${rows.length} đoạn chưa có thẻ.`
        : 'Đã tạo thẻ. Tất cả các đoạn đã có thẻ.');
    }
  }, [returnToNotes, inlineClozeTarget, canPin, mobileDrawerOpen, viewMode, highlights]);
  // Lượt ghép chữ của khung cũ không tính cho khung mới.
  useEffect(() => {
    clozeComposing.current = false;
  }, [inlineClozeSeed]);
  useEffect(() => {
    if (canPin && mobileDrawerOpen) {
      setSidebarChoice(true);
      setMobileDrawerOpen(false);
    }
  }, [canPin, mobileDrawerOpen]);

  // Đổi cỡ cửa sổ có thể gỡ đúng nút đang giữ tiêu điểm. React không báo blur khi gỡ, nên phần tử
  // ghi lại ở đây vẫn là nút đó; người dùng tự rời đi thì đã xóa.
  const focusedInReader = useRef<Element | null>(null);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const lost = focusedInReader.current;
    if (!lost || lost.isConnected || document.activeElement !== document.body) return;
    if (document.querySelector('dialog[open]:not(.is-docked), [aria-modal="true"]')) return;
    const shelfButtons = '[data-testid="library-back-to-shelf-btn"], [data-testid="sidebar-open-shelf-btn"]';
    const twin = lost.matches(shelfButtons)
      ? libraryHost.current?.querySelector<HTMLElement>(shelfButtons) : null;
    twin?.focus({ preventScroll: true });
    if (document.activeElement === document.body) sidebarToggle.current?.focus({ preventScroll: true });
  }, [sidebarPinned, tiny]);
  // Nút mất vì lý do khác (về kệ, đổi sách) thì quên ngay, không để lần đổi cỡ sau kéo tiêu điểm về.
  useLayoutEffect(() => {
    if (!focusedInReader.current?.isConnected) focusedInReader.current = null;
  });

  const studyLinksAvailable =
    !isStrictExam &&
    Boolean(selectedBook) &&
    Boolean(
      onOpenQuestionFromBook ||
        onOpenFlashcardFromBook ||
        onOpenResourceFromBook ||
        onStartChapterTutorFromBook,
    );
  const activeChapterSpan = useMemo(
    () =>
      selectedBook
        ? resolveActiveChapterSpan(tocItems, currentPageIndex, selectedBook.pageCount)
        : null,
    [selectedBook, tocItems, currentPageIndex],
  );
  const studyLinksPartition = useMemo(
    () => partitionBookStudyLinks(studyLinksSnapshot, currentPageIndex, activeChapterSpan),
    [studyLinksSnapshot, currentPageIndex, activeChapterSpan],
  );
  const relatedResources = useMemo(() => {
    if (!studyLinksOpen || isStrictExam || !onOpenResourceFromBook || resourceCatalogItems.length === 0) {
      return [];
    }
    const pageTexts: (string | null | undefined)[] = [];
    for (const h of highlights) {
      if (Math.abs(h.pageIndex - currentPageIndex) <= 1) {
        pageTexts.push(h.quotedText, h.noteText, ...h.termTags);
      }
    }
    for (const q of studyLinksPartition.pageQuestions) {
      pageTexts.push(q.stemPreview);
    }
    for (const c of studyLinksPartition.pageFlashcards) {
      pageTexts.push(c.frontPreview);
    }

    const chapterTexts: (string | null | undefined)[] = [];
    if (activeChapterSpan?.title) {
      chapterTexts.push(activeChapterSpan.title);
    }
    const chapterHighlights = activeChapterSpan
      ? highlights.filter(
          (h) => h.pageIndex >= activeChapterSpan.startPage && h.pageIndex <= activeChapterSpan.endPage,
        )
      : highlights;
    for (const h of chapterHighlights.slice(0, 40)) {
      chapterTexts.push(h.quotedText, h.noteText, ...h.termTags);
    }
    for (const q of studyLinksPartition.chapterQuestions.slice(0, 30)) {
      chapterTexts.push(q.stemPreview);
    }
    for (const c of studyLinksPartition.chapterFlashcards.slice(0, 20)) {
      chapterTexts.push(c.frontPreview);
    }

    return findRelatedResources({
      pageTexts,
      chapterTexts,
      items: resourceCatalogItems,
      maxCount: 6,
    });
  }, [
    studyLinksOpen,
    isStrictExam,
    onOpenResourceFromBook,
    resourceCatalogItems,
    highlights,
    currentPageIndex,
    activeChapterSpan,
    studyLinksPartition,
  ]);
  const pageLinksQ = studyLinksPartition.pageQuestions.length;
  const pageLinksC = studyLinksPartition.pageFlashcards.length;
  const chapterLinksQ = studyLinksPartition.chapterQuestions.length;
  const chapterLinksC = studyLinksPartition.chapterFlashcards.length;
  const studyLinksPillLabel = studyLinksError
    ? 'Liên kết lỗi'
    : studyLinksLoading && !studyLinksSnapshot
      ? 'Liên kết…'
      : pageLinksQ > 0 || pageLinksC > 0
        ? `${pageLinksQ.toLocaleString('vi-VN')} câu · ${pageLinksC.toLocaleString('vi-VN')} thẻ`
        : chapterLinksQ > 0 || chapterLinksC > 0
          ? `${chapterLinksQ.toLocaleString('vi-VN')} câu · ${chapterLinksC.toLocaleString('vi-VN')} thẻ`
          : '0 liên kết';
  const hasAnyBookStudyLinks =
    studyLinksSnapshot !== null &&
    (studyLinksSnapshot.questions.length > 0 || studyLinksSnapshot.flashcards.length > 0);
  const showStudyLinksPill =
    studyLinksAvailable && (hasAnyBookStudyLinks || Boolean(studyLinksError) || studyLinksOpen);
  const currentBookReturnContext = useMemo<LibraryBookReturnContext | null>(
    () =>
      selectedBook
        ? {
            bookId: selectedBook.id,
            bookTitle: selectedBook.title,
            pageIndex: currentPageIndex,
          }
        : null,
    [selectedBook, currentPageIndex],
  );

  const returnBar = returnToQuestion && onReturnToQuestion ? (
    <div data-testid="library-return-to-question-bar" role="region" aria-label="Quay lại câu hỏi QBank"
      className="lib-status-bar mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-label">
      <button type="button" data-testid="library-return-to-question-btn"
        className="ash-btn min-h-touch shrink-0 px-3 text-label"
        data-variant="primary"
        onClick={() => leaveSection(onReturnToQuestion)}>
        <ArrowLeft size={16} aria-hidden="true" />
        <span>{returnToQuestion.kind === 'session' ? `Về câu #${returnToQuestion.itemOrdinal}`
          : returnToQuestion.externalId ? `Về ${returnToQuestion.externalId}` : 'Về câu hỏi'}</span>
      </button>
      <span className="min-w-0 flex-1">Đang tra cứu từ QBank{ returnToQuestion.kind === 'session' && returnToQuestion.externalId
        ? ` · ${returnToQuestion.externalId}` : ''}</span>
      {onDismissReturnToQuestion && <button type="button" data-testid="library-dismiss-return-btn"
        className="ash-btn min-h-touch min-w-12 shrink-0 p-0"
        data-variant="ghost"
        data-size="icon"
        aria-label="Ẩn thanh quay về câu hỏi" title="Ẩn thanh quay về câu hỏi" onClick={onDismissReturnToQuestion}>
        <X size={16} aria-hidden="true" />
      </button>}
    </div>
  ) : null;

  const openBook = (point: ShelfReturn) => leaveSection(() => {
    settleImportNotice();
    setShelfReturn(point);
    setErrorMessage(null);
    setSelectedBookId(point.bookId);
    setMatchRects(undefined);
    setReaderJumpPage(null);
    setCurrentPageIndex(0);
    setActiveHighlightId(null);
    setMobileDrawerOpen(false);
    setHudVisible(true);
    setViewMode('reader');
  });

  const importedId = importNotice?.bookId;
  const importBanner = importNotice && (
    <ImportBanner notice={importNotice} onClose={closeImportNotice}
      autoHide={!importNotice.keep && !isSyncingAfterImport} offersSync={showPostImportSync}>
      {importedId && (viewMode === 'shelf' || selectedBookId !== importedId) && (
        <button type="button" data-testid="library-open-imported-book"
          data-open-imported-book={importedId}
          className="ash-btn min-h-touch px-3 text-label"
          data-variant="primary"
          disabled={!books.some(book => book.id === importedId)}
          onClick={() => openBook({ source: 'import', bookId: importedId })}>
          Mở sách
        </button>
      )}
      {showPostImportSync && (
        <button type="button" data-testid="library-post-import-sync-btn"
          {...postImportSyncAction.buttonProps()}
          onClick={() => void handleSyncAfterImport()}
          className="ash-btn min-h-touch px-3 text-label"
          data-variant="secondary">
          {isSyncingAfterImport ? 'Đang đồng bộ...' : 'Đồng bộ ngay để áp dụng metadata & ghi chú'}
        </button>
      )}
    </ImportBanner>
  );

  if (viewMode === 'shelf') {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {returnBar && <div className="mx-auto w-full max-w-6xl shrink-0 px-4 pt-3 md:px-6">{returnBar}</div>}
        <LibraryBookshelf
          returnTo={shelfReturn}
          books={books}
          platform={platform}
          isLoading={isLoadingBooks}
          isImporting={isImporting}
          statusMessage={statusMessage}
          errorMessage={errorMessage}
          importBanner={importBanner}
          onOpenBook={openBook}
          onImportPdf={() => void handleImportPdf()}
          onUpdateBookMetadata={handleUpdateBookMetadata}
          onDeleteBook={handleDeleteBook}
        />
      </div>
    );
  }

  const shelfButton = (
    <button type="button" data-testid="library-back-to-shelf-btn"
      onClick={handleReturnToShelf} className="ash-btn" data-variant="ghost"
      title="Về tủ sách" aria-label="Về tủ sách">
      <ArrowLeft size={16} aria-hidden="true" /><span>Tủ sách</span>
    </button>
  );
  const sidebar = (
    <LibrarySidebar
      draftRef={sidebarDraft}
      leaveGuardRef={sidebarGuard}
      books={books}
      selectedBookId={selectedBookId}
      currentPageIndex={currentPageIndex}
      platform={platform}
      tocItems={tocItems}
      bookmarks={bookmarks}
      highlights={highlights}
      activeHighlightId={activeHighlightId}
      activeTab={sidebarTab}
      setActiveTab={(tab) => {
        setNotesAnnouncement('');
        setSidebarTab(tab);
      }}
      highlightCardCounts={highlightCardCounts}
      loadingCounts={loadingCounts}
      retryCounts={retryCounts}
      onlyWithoutCard={onlyWithoutCard}
      setOnlyWithoutCard={setOnlyWithoutCard}
      notesAnnouncement={notesAnnouncement}
      statusMessage={statusMessage}
      errorMessage={errorMessage}
      onEdit={sidebarPinned ? () => setSidebarChoice(true) : undefined}
      onSelectBook={(id) => {
        if (id !== selectedBookId) settleImportNotice();
        setSelectedBookId(id);
        setReaderJumpPage(null);
        setCurrentPageIndex(0);
        setActiveHighlightId(null);
        setMobileDrawerOpen(false);
      }}
      onOpenBookshelf={handleReturnToShelf}
      onCreateClozeFromHighlight={(hl) => {
        const create = () => requestLeave(() => {
          setMobileDrawerOpen(false);
          setNotesAnnouncement('');
          setInlineClozeTarget({
            fromFilter: onlyWithoutCard && !!highlightCardCounts,
            highlightId: hl.id,
            bookId: hl.bookId,
            bookTitle: selectedBook?.title ?? '',
            pageIndex: hl.pageIndex,
            quotedText: hl.quotedText,
            noteText: hl.noteText,
          });
        });
        if (temporary) leaveSidebar(create);
        else create();
      }}
      onUpdateBookMetadata={handleUpdateBookMetadata}
      onDeleteBook={handleDeleteBook}
      onJumpToPage={(page, highlight) => {
        if (temporary) leaveSidebar(() => handleSidebarJump(page, highlight));
        else handleSidebarJump(page, highlight);
      }}
      onRenameBookmark={handleRenameBookmark}
      isSavingBookmark={savingBookmarkCount > 0}
      onDeleteBookmark={handleDeleteBookmark}
    />
  );

  return (
    <div ref={libraryHost} className="library-reader-host relative"
      onFocus={event => { focusedInReader.current = event.target; }}
      onBlur={() => { focusedInReader.current = null; }}>
      <h1 className="sr-only">{selectedBook?.title ?? 'Trình đọc PDF'}</h1>
      {touchHost && selectedBook && !hudVisible && (
        <button
          type="button"
          data-testid="reader-show-hud-btn"
          className="ash-btn reader-hud-restore min-h-touch"
          data-variant="secondary"
          onClick={showHudAndFocusToolbar}
          aria-label="Hiện thanh công cụ trình đọc"
        >
          Hiện thanh công cụ
        </button>
      )}
      <div className="library-layout" data-pinned={sidebarPinned || undefined}>
        <dialog ref={tocDialog} className="toc-sheet" aria-label="Mục lục và ghi chú">
          <div className="toc-sheet-head flex items-center justify-between gap-2 pb-1">
            <span className="lib-text-primary text-label font-semibold">
              Mục lục &amp; ghi chú
            </span>
            <button
              type="button"
              data-initial-focus
              aria-label="Đóng mục lục"
              className="ash-btn min-h-touch min-w-12"
              data-variant="ghost"
              data-size="icon"
              onClick={closeDrawer}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          {temporary && sidebar}
        </dialog>
        {sidebarPinned && sidebar}
        <div className="flex min-h-0 min-w-0 flex-col">
          {returnBar}
          {importBanner}
          {selectedBook ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="min-h-0 flex-1">
                <LibrarySidebarPinnedContext.Provider value={sidebarPinned}>
                <PdfReaderPane
                  book={selectedBook}
                  toolbarLeftSlot={
                    <div className="reader-library-nav">
                      {!tiny && !sidebarPinned && shelfButton}
                      <button
                        ref={sidebarToggle}
                        type="button"
                        className="ash-btn"
                        data-variant="ghost"
                        data-size={sidebarPinned ? 'icon' : undefined}
                        title={sidebarPinned ? 'Ẩn thanh bên' : 'Mục lục và ghi chú'}
                        onClick={() => {
                          if (!canPin) setMobileDrawerOpen(true);
                          else if (sidebarOpen) leaveSidebar(() => setSidebarChoice(false));
                          else setSidebarChoice(true);
                        }}
                        aria-expanded={canPin ? sidebarOpen : mobileDrawerOpen}
                        aria-label={sidebarPinned ? 'Ẩn thanh bên' : 'Hiện mục lục'}
                      >
                        {sidebarPinned ? (
                          <PanelLeftClose size={16} aria-hidden="true" />
                        ) : (
                          <>
                            <PanelLeft size={16} aria-hidden="true" />
                            <span>Mục lục</span>
                          </>
                        )}
                      </button>
                    </div>
                  }
                  extraAction={<>
                    {tiny && !sidebarPinned && shelfButton}
                    {touchHost && (
                      <button className="ash-btn" data-variant="ghost" type="button" onClick={handlePageTap}>
                        <Maximize2 size={16} aria-hidden="true" />
                        <span>Ẩn thanh công cụ</span>
                      </button>
                    )}
                  </>}
                  studyLinksSlot={
                    showStudyLinksPill ? (
                      <button
                        type="button"
                        data-testid="pdf-study-links-btn"
                        aria-expanded={studyLinksOpen}
                        aria-label={`Liên kết học: ${studyLinksPillLabel}`}
                        title="Xem câu hỏi QBank & thẻ FSRS-5 liên kết với trang và chương đang đọc"
                        className="ash-btn pdf-hud-pill pdf-study-links-pill min-h-touch num text-label"
                        data-variant="ghost"
                        onClick={() => setStudyLinksOpen((prev) => !prev)}
                      >
                        <Link2 size={16} aria-hidden="true" />
                        <span>{studyLinksPillLabel}</span>
                      </button>
                    ) : undefined
                  }
                  rightDrawerSlot={
                    studyLinksAvailable ? (
                      <PdfStudyLinksDrawer
                        open={studyLinksOpen}
                        loading={studyLinksLoading && !studyLinksSnapshot}
                        error={studyLinksError}
                        currentPageIndex={currentPageIndex}
                        chapterSpan={activeChapterSpan}
                        partition={studyLinksPartition}
                        relatedResources={relatedResources}
                        relatedResourcesLoading={resourceCatalogLoading}
                        relatedResourcesError={resourceCatalogError}
                        allowPrimary={!returnToQuestion && !inlineClozeSeed}
                        onClose={() => setStudyLinksOpen(false)}
                        onRetry={retryStudyLinks}
                        onRetryRelatedResources={retryResourceCatalog}
                        onOpenQuestion={(questionId) => {
                          if (!currentBookReturnContext || !onOpenQuestionFromBook) return;
                          leaveSection(() => {
                            setStudyLinksOpen(false);
                            onOpenQuestionFromBook(questionId, currentBookReturnContext);
                          });
                        }}
                        onOpenFlashcard={(flashcardId) => {
                          if (!onOpenFlashcardFromBook) return;
                          leaveSection(() => {
                            setStudyLinksOpen(false);
                            onOpenFlashcardFromBook(flashcardId);
                          });
                        }}
                        onOpenResource={
                          onOpenResourceFromBook && currentBookReturnContext
                            ? (itemId, kind) => {
                                leaveSection(() => {
                                  setStudyLinksOpen(false);
                                  onOpenResourceFromBook(itemId, kind, currentBookReturnContext);
                                });
                              }
                            : undefined
                        }
                        onStartChapterTutor={(questionIds) => {
                          if (!currentBookReturnContext || !onStartChapterTutorFromBook) return;
                          leaveSection(() => {
                            setStudyLinksOpen(false);
                            onStartChapterTutorFromBook(questionIds, currentBookReturnContext);
                          });
                        }}
                      />
                    ) : undefined
                  }
                  tocItems={tocItems}
                  immersiveTouch={touchHost}
                  hudVisible={hudVisible}
                  jumpToPage={readerJumpPage}
                  jumpSeq={readerJumpSeq}
                  matchRects={jumpTarget?.bookId === selectedBookId && readerJumpPage === jumpTarget?.pageIndex ? matchRects : undefined}
                  activeHighlightId={activeHighlightId}
                  externalHighlights={highlights}
                  externalBookmarks={bookmarks}
                  onHighlightsChanged={handleReaderHighlightsChanged}
                  onBookmarksChanged={setBookmarks}
                  onSelectHighlight={setActiveHighlightId}
                  onCurrentPageChange={handleReaderCurrentPageChange}
                  onBookOpened={handleBookOpened}
                  onCreateClozeFromHighlight={(target) => requestLeave(() => setInlineClozeTarget(target))}
                  onPageTap={handlePageTap}
                  onPageDoubleTap={handlePageTap}
                  onError={handleReaderError}
                  onDataChanged={() => {
                    retryStudyLinks();
                    onDataChanged?.();
                  }}
                />
                </LibrarySidebarPinnedContext.Provider>
              </div>
              {inlineClozeSeed && inlineClozeSeed.bookId === selectedBook.id && (
                <div className="reader-cloze lib-divider mt-2 shrink-0 rounded-xl border"
                  onCompositionStart={() => { clozeComposing.current = true; }}
                  onCompositionEnd={() => { clozeComposing.current = false; }}>
                  <InlineClozeDrawer
                    seed={inlineClozeSeed}
                    compact={true}
                    draftRef={clozeDraft}
                    onClose={() => {
                      if (inlineClozeSeed.highlightId) resumeNotes(inlineClozeSeed.highlightId, false);
                      setInlineClozeTarget(null);
                    }}
                    onSaved={(card) => {
                      const highlightId = card.sourceHighlightId;
                      if (highlightId) {
                        if (!highlightCardCounts) retryCounts();
                        else setHighlightCardCounts((prev) => prev && ({
                          ...prev,
                          [highlightId]: (prev[highlightId] ?? 0) + 1,
                        }));
                        resumeNotes(highlightId, true);
                      }
                      setStatusMessage(`Đã tạo thẻ Cloze vào ${card.deckName}.`);
                      retryStudyLinks();
                      onDataChanged?.();
                    }}
                  />
                </div>
              )}
            </div>
          ) : (
            <div className="lib-surface-card-strong flex h-full min-h-80 flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-6 text-center">
              <BookOpen size={20} className="lib-text-muted" aria-hidden="true" />
              <div className="flex flex-col gap-1">
                {isLoadingBooks ? (
                  <p className="lib-text-primary text-body font-medium" role="status">
                    {showLoadingBooksText ? 'Đang tải tủ sách PDF…' : '\u00A0'}
                  </p>
                ) : (
                  <p className="lib-text-primary text-body font-medium">
                    Chưa có sách PDF đang mở
                  </p>
                )}
                <p className="lib-text-muted text-label">
                  Nhập sách giáo khoa gây mê hồi sức định dạng PDF để đọc đa trang, đánh dấu 5 màu và lập chỉ mục thuật ngữ.
                </p>
              </div>
              <InlineStatus
                busy={isImporting}
                busyLabel="Đang nhập giáo trình PDF…"
                progress
                progressLabel="Tiến trình nhập giáo trình PDF"
                resetImmediate={Boolean(errorMessage)}
                testId="library-reader-import-progress"
              />
              {!isLoadingBooks && (
                <button
                  type="button"
                  {...importAction.buttonProps()}
                  onClick={() => void handleImportPdf()}
                  className="ash-btn min-h-touch"
                  data-variant="primary"
                >
                  Nhập giáo trình PDF
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
