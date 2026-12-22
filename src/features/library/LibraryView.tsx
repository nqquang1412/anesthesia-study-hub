import { useBackLayer } from '../../app/backStack';
import { requestLeave, SectionDrafts, useSectionDraft, useSectionDrafts, useSectionLeave } from '../../app/ConfirmDialog';
import { desktopHost, usePaneWidth, useViewportWidth } from '../../app/layout';
import { useModal } from '../../app/useModal';
import type { WorkbenchReturnContext } from '../workbench/WorkbenchView';
import { ArrowLeft, BookOpen, Maximize2, PanelLeft, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ashApi,
  type NormalizedRect,
  type LibraryBook,
  type LibraryBookmark,
  type LibraryHighlight,
  type PdfTocItem,
} from '../../lib/tauriApi';
import { formatImportErrorVi, formatRestoreErrorVi } from '../../lib/restoreErrors';
import { subscribeStoreGeneration } from '../../lib/storeGeneration';
import { busyButtonProps, useDelayedBusy } from '../../lib/useDelayedBusy';
import { InlineStatus } from '../../components/InlineStatus';
import { InlineClozeDrawer, type InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import { LibraryBookshelf, type ShelfReturn } from './LibraryBookshelf';
import { isAndroidPlatform, LibrarySidebar } from './LibrarySidebar';
import { type PdfHighlightClozeTarget, PdfReaderPane } from './PdfReaderPane';

export interface LibraryJumpTarget {
  bookId: string;
  pageIndex: number;
  highlightId?: string | null;
  seq?: number;
  matchRects?: NormalizedRect[];
}

export interface LibraryViewProps {
  initialBookId?: string | null;
  initialViewMode?: 'shelf' | 'reader';
  jumpTarget?: LibraryJumpTarget | null;
  returnToQuestion?: WorkbenchReturnContext | null;
  onReturnToQuestion?: () => void;
  onDismissReturnToQuestion?: () => void;
  onActiveBookChange?: (book: LibraryBook | null) => void;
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
  onDataChanged,
  hideMobileChrome: _hideMobileChrome = false,
  onToggleMobileChrome: _onToggleMobileChrome,
  onSetMobileChromeHidden,
}: LibraryViewProps) {
  const unmountedRef = useRef<boolean>(false);
  const tocGenRef = useRef<number>(0);
  const highlightCountsSeqRef = useRef<number>(0);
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
  const [highlights, setHighlights] = useState<LibraryHighlight[]>([]);
  const [highlightCardCounts, setHighlightCardCounts] = useState<Record<string, number>>({});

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
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const importingRef = useRef<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<{ message: string; bookId?: string } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showPostImportSync, setShowPostImportSync] = useState<boolean>(false);
  const [isSyncingAfterImport, setIsSyncingAfterImport] = useState<boolean>(false);
  const syncingAfterImportRef = useRef<boolean>(false);
  const showPostImportSyncBusy = useDelayedBusy(isSyncingAfterImport, {
    resetImmediate: Boolean(errorMessage),
  });
  const showImportBusy = useDelayedBusy(isImporting, {
    resetImmediate: Boolean(errorMessage),
  });

  const [shelfReturn, setShelfReturn] = useState<ShelfReturn | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState<boolean>(() => desktopHost());
  const [hudVisible, setHudVisible] = useState<boolean>(true);
  const [viewMode, setViewMode] = useState<'shelf' | 'reader'>(
    () => initialViewMode ?? (jumpTarget || initialBookId ? 'reader' : 'shelf'),
  );
  const [inlineClozeTarget, setInlineClozeTarget] = useState<PdfHighlightClozeTarget | null>(null);

  useEffect(() => {
    unmountedRef.current = false;
    const unsubscribe = subscribeStoreGeneration(() => {
      importingRef.current = false;
      syncingAfterImportRef.current = false;
      if (!unmountedRef.current) {
        setIsImporting(false);
        setIsSyncingAfterImport(false);
      }
    });
    return () => {
      unmountedRef.current = true;
      importingRef.current = false;
      syncingAfterImportRef.current = false;
      unsubscribe();
    };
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
    setViewMode('reader');
    if (
      booksLoadCompletedRef.current &&
      !booksLoadInFlightRef.current &&
      !booksRef.current.some((b) => b.id === jumpTarget.bookId)
    ) {
      void loadBooks();
    }
  }, [jumpTarget, loadBooks]);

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

  // Clear stale book sidebar data immediately on book switch; TOC & card counts reload cleanly
  useEffect(() => {
    tocGenRef.current += 1;
    openedBookReadyIdRef.current = null;
    const countsSeq = ++highlightCountsSeqRef.current;
    setTocItems([]);
    setBookmarks([]);
    setHighlights([]);
    setHighlightCardCounts({});
    setInlineClozeTarget(null);
    if (!selectedBookId || typeof ashApi.flashcardCountsByBookHighlights !== 'function') {
      return;
    }
    void Promise.resolve(ashApi.flashcardCountsByBookHighlights(selectedBookId))
      .then((counts) => {
        if (!unmountedRef.current && highlightCountsSeqRef.current === countsSeq) {
          setHighlightCardCounts(counts ?? {});
        }
      })
      .catch(() => {
        if (!unmountedRef.current && highlightCountsSeqRef.current === countsSeq) {
          setHighlightCardCounts({});
        }
      });
  }, [selectedBookId]);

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
      setImportNotice({ message: `${summaryParts.join(' · ')}${detailSuffix}` });
    }
    if (allSuccess.length > 0) {
      const syncSt = await Promise.resolve(ashApi.syncGetStatus?.()).catch(() => null);
      if (!unmountedRef.current && syncSt?.syncStatus === 'ready' && syncSt.hasSealedToken) {
        setShowPostImportSync(true);
      }
    }
  };

  const handleImportPdf = async () => {
    if (importingRef.current || isImporting) {
      return;
    }
    importingRef.current = true;
    setIsImporting(true);
    setImportNotice(null);
    setErrorMessage(null);
    setStatusMessage(null);
    setShowPostImportSync(false);
    try {
      if (isAndroidPlatform(platform)) {
        const batch = await ashApi.libraryPickAndImportPdfsAndroid().catch((err: unknown) => {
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
      const batch = await ashApi.libraryImportPdfPaths(pickedPaths);
      if (unmountedRef.current || !batch) {
        return;
      }
      await applyBatchImportResult(batch);
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(formatImportErrorVi(err, 'pdf'));
      }
    } finally {
      importingRef.current = false;
      if (!unmountedRef.current) {
        setIsImporting(false);
      }
    }
  };

  const handleSyncAfterImport = async () => {
    if (syncingAfterImportRef.current || isSyncingAfterImport) {
      return;
    }
    syncingAfterImportRef.current = true;
    setIsSyncingAfterImport(true);
    setErrorMessage(null);
    try {
      const report = await ashApi.syncGoogleRunNow();
      if (unmountedRef.current) {
        return;
      }
      setShowPostImportSync(false);
      await loadBooks();
      if (!unmountedRef.current) {
        setStatusMessage(
          `Đã đồng bộ metadata & ghi chú (+${report?.applyReport?.eventsApplied ?? 0} cập nhật).`,
        );
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(formatRestoreErrorVi(err));
      }
    } finally {
      syncingAfterImportRef.current = false;
      if (!unmountedRef.current) {
        setIsSyncingAfterImport(false);
      }
    }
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
      const updated = await ashApi.libraryUpdateBookMetadata(bookId, input);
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
      await ashApi.libraryDeleteBook(bookId);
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
    try {
      const updated = await ashApi.libraryUpdateBookmark(bookmarkId, label);
      if (!unmountedRef.current) {
        setBookmarks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      }
      return true;
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(formatRestoreErrorVi(err));
      }
      return false;
    }
  };

  const handleDeleteBookmark = async (bookmarkId: string): Promise<boolean> => {
    setErrorMessage(null);
    try {
      await ashApi.libraryDeleteBookmark(bookmarkId);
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
    if (sidebarGuard.current) sidebarGuard.current(leave);
    else leave();
  }, []);
  const handleReturnToShelf = () => leaveSection(() => {
    openedBookReadyIdRef.current = null;
    setMobileDrawerOpen(false);
    setHudVisible(true);
    setViewMode('shelf');
    onSetMobileChromeHidden?.(false);
  });

  useBackLayer(viewMode === 'reader', () => {
    handleReturnToShelf();
    return 'handled';
  });

  const libraryHost = useRef<HTMLDivElement>(null);
  const windowWidth = useViewportWidth();
  const libraryWidth = usePaneWidth(libraryHost, viewMode === 'reader') || windowWidth;
  const canPin = !touchHost && libraryWidth >= 600 + 288;
  const temporary = !canPin && mobileDrawerOpen && viewMode === 'reader';
  const closeDrawer = useCallback(() => leaveSidebar(() => setMobileDrawerOpen(false)), [leaveSidebar]);
  const tocDialog = useModal(temporary, closeDrawer);
  useEffect(() => {
    if (canPin && mobileDrawerOpen) {
      setDesktopSidebarOpen(true);
      setMobileDrawerOpen(false);
    }
  }, [canPin, mobileDrawerOpen]);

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
    <div role="status"
      className="lib-status-bar flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-label">
      <span className="min-w-0 flex-1 wrap-anywhere">{importNotice.message}</span>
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
          disabled={isSyncingAfterImport}
          {...busyButtonProps(showPostImportSyncBusy)}
          onClick={() => void handleSyncAfterImport()}
          className="ash-btn min-h-touch px-3 text-label"
          data-variant="secondary">
          {isSyncingAfterImport ? 'Đang đồng bộ...' : 'Đồng bộ ngay để áp dụng metadata & ghi chú'}
        </button>
      )}
      <button type="button" aria-label="Đóng thông báo nhập PDF"
        className="ash-btn min-h-touch min-w-12"
        data-variant="ghost"
        data-size="icon"
        onClick={() => setImportNotice(null)}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );

  if (viewMode === 'shelf') {
    const bookshelf = (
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
    );
    return returnBar ? (
      <div className="flex h-full min-h-0 flex-col">
        <div className="mx-auto w-full max-w-6xl shrink-0 px-4 pt-3 md:px-6">{returnBar}</div>
        <div className="min-h-0 flex-1 overflow-hidden">{bookshelf}</div>
      </div>
    ) : bookshelf;
  }

  // Sáu mục tiêu chạm 48 px không vừa khi Windows còn dưới 304 px sau rail.
  const tiny = libraryWidth < 304;
  const shelfButton = (
    <button type="button" data-testid="library-back-to-shelf-btn"
      onClick={handleReturnToShelf} className="ash-btn" data-variant="ghost"
      title="Về tủ sách" aria-label="Về tủ sách">
      <ArrowLeft size={16} aria-hidden="true" /><span>Tủ sách</span>
    </button>
  );
  const sidebar = (
    <LibrarySidebar
      leaveGuardRef={sidebarGuard}
      books={books}
      selectedBookId={selectedBookId}
      currentPageIndex={currentPageIndex}
      platform={platform}
      tocItems={tocItems}
      bookmarks={bookmarks}
      highlights={highlights}
      activeHighlightId={activeHighlightId}
      highlightCardCounts={highlightCardCounts}
      statusMessage={statusMessage}
      errorMessage={errorMessage}
      onSelectBook={(id) => {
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
          setInlineClozeTarget({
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
      onDeleteBookmark={handleDeleteBookmark}
    />
  );

  return (
    <div ref={libraryHost} className="library-reader-host">
      <div className="library-layout" data-pinned={canPin && desktopSidebarOpen || undefined}>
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
        {canPin && desktopSidebarOpen && sidebar}
        <div className="flex min-h-0 min-w-0 flex-col">
          {returnBar}
          {importBanner}
          {selectedBook ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="min-h-0 flex-1">
                <PdfReaderPane
                  book={selectedBook}
                  toolbarLeftSlot={
                    <div className="reader-library-nav">
                      {!tiny && shelfButton}
                      <button type="button" className="ash-btn" data-variant="ghost" title="Mục lục và ghi chú"
                        onClick={() => {
                          if (!canPin) setMobileDrawerOpen(true);
                          else if (desktopSidebarOpen) leaveSidebar(() => setDesktopSidebarOpen(false));
                          else setDesktopSidebarOpen(true);
                        }}
                        aria-expanded={canPin ? desktopSidebarOpen : mobileDrawerOpen}
                        aria-label={canPin && desktopSidebarOpen ? 'Ẩn mục lục' : 'Hiện mục lục'}>
                        <PanelLeft size={16} aria-hidden="true" /><span>Mục lục</span>
                      </button>
                    </div>
                  }
                  extraAction={<>
                    {tiny && shelfButton}
                    {touchHost && (
                      <button className="ash-btn" data-variant="ghost" type="button" onClick={handlePageTap}>
                        <Maximize2 size={16} aria-hidden="true" />
                        <span>Ẩn thanh công cụ</span>
                      </button>
                    )}
                  </>}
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
                  onCreateClozeFromHighlight={setInlineClozeTarget}
                  onPageTap={handlePageTap}
                  onPageDoubleTap={handlePageTap}
                  onError={handleReaderError}
                  onDataChanged={onDataChanged}
                />
              </div>
              {inlineClozeSeed && inlineClozeSeed.bookId === selectedBook.id && (
                <div className="lib-divider mt-2 shrink-0 overflow-hidden rounded-xl border">
                  <InlineClozeDrawer
                    seed={inlineClozeSeed}
                    compact={true}
                    onClose={() => setInlineClozeTarget(null)}
                    onSaved={(card) => {
                      const highlightId = card.sourceHighlightId;
                      if (highlightId) {
                        setHighlightCardCounts((prev) => ({
                          ...prev,
                          [highlightId]: (prev[highlightId] ?? 0) + 1,
                        }));
                      }
                      setStatusMessage(`Đã tạo thẻ Cloze vào ${card.deckName}.`);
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
                testId="library-reader-import-progress"
              />
              {!isLoadingBooks && (
                <button
                  type="button"
                  disabled={isImporting}
                  {...busyButtonProps(showImportBusy)}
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
