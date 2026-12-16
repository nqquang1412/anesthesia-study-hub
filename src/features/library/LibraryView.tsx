import { requestLeave } from '../../app/ConfirmDialog';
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
import { InlineClozeDrawer, type InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import { LibraryBookshelf, type ShelfQuickNote, type ShelfReturn } from './LibraryBookshelf';
import { isAndroidPlatform, LibrarySidebar } from './LibrarySidebar';
import { resolveHighlightColorOption } from './PdfPageCanvas';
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
  hideMobileChrome?: boolean;
  onToggleMobileChrome?: () => void;
  onSetMobileChromeHidden?: (hidden: boolean) => void;
}

export function LibraryView({
  initialBookId = null,
  initialViewMode,
  jumpTarget = null,
  returnToQuestion = null,
  onReturnToQuestion,
  onDismissReturnToQuestion,
  onActiveBookChange,
  hideMobileChrome: _hideMobileChrome = false,
  onToggleMobileChrome: _onToggleMobileChrome,
  onSetMobileChromeHidden,
}: LibraryViewProps) {
  const unmountedRef = useRef<boolean>(false);
  const tocGenRef = useRef<number>(0);
  const highlightCountsSeqRef = useRef<number>(0);
  const shelfNotesSeqRef = useRef<number>(0);
  const openedBookReadyIdRef = useRef<string | null>(null);
  const recentInteractedBookIdsRef = useRef<string[]>([]);
  const booksRef = useRef<LibraryBook[]>([]);
  const initialPreferredBookRef = useRef<string | null>(jumpTarget?.bookId ?? initialBookId);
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
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showPostImportSync, setShowPostImportSync] = useState<boolean>(false);
  const [isSyncingAfterImport, setIsSyncingAfterImport] = useState<boolean>(false);

  const [shelfReturn, setShelfReturn] = useState<ShelfReturn | null>(null);
  const [shelfRecentNotes, setShelfRecentNotes] = useState<ShelfQuickNote[]>([]);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState<boolean>(() => desktopHost());
  const [hudVisible, setHudVisible] = useState<boolean>(true);
  const [viewMode, setViewMode] = useState<'shelf' | 'reader'>(
    () => initialViewMode ?? (jumpTarget || initialBookId ? 'reader' : 'shelf'),
  );
  const [inlineClozeTarget, setInlineClozeTarget] = useState<PdfHighlightClozeTarget | null>(null);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const loadBooks = useCallback(async (preferredBookId?: string | null) => {
    booksLoadInFlightRef.current = true;
    setIsLoadingBooks(true);
    try {
      const list = await ashApi.libraryListBooks();
      if (unmountedRef.current) {
        return;
      }
      booksLoadCompletedRef.current = true;
      setBooks(list);
      setSelectedBookId((prev) => {
        const candidate = preferredBookId ?? prev;
        if (candidate && list.some((b) => b.id === candidate)) {
          return candidate;
        }
        return list[0]?.id ?? null;
      });
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(String(err));
      }
    } finally {
      booksLoadInFlightRef.current = false;
      if (!unmountedRef.current) {
        setIsLoadingBooks(false);
      }
    }
  }, []);

  useEffect(() => {
    void Promise.resolve(ashApi.spikeGetRuntimeInfo())
      .then((info) => {
        if (!unmountedRef.current) {
          setPlatform(info.platform);
        }
      })
      .catch(() => {});
    void loadBooks(initialPreferredBookRef.current);
  }, [loadBooks]);

  // Nạp tối đa 4 ghi chú / dấu trang gần nhất từ các sách hàng đầu (và sách vừa đọc) để mở nhanh trên kệ.
  useEffect(() => {
    const seq = ++shelfNotesSeqRef.current;
    if (viewMode !== 'shelf') {
      return () => {
        shelfNotesSeqRef.current += 1;
      };
    }
    if (books.length === 0) {
      setShelfRecentNotes([]);
      return () => {
        shelfNotesSeqRef.current += 1;
      };
    }
    const candidateIds = [
      ...recentInteractedBookIdsRef.current,
      ...books.map((b) => b.id),
    ];
    const seenIds = new Set<string>();
    const candidateBooks: LibraryBook[] = [];
    for (const id of candidateIds) {
      if (seenIds.has(id)) continue;
      const found = books.find((b) => b.id === id);
      if (!found) continue;
      seenIds.add(id);
      candidateBooks.push(found);
      if (candidateBooks.length >= 4) break;
    }

    const hasHighlightFn = typeof ashApi.libraryListHighlights === 'function';
    const hasBookmarkFn = typeof ashApi.libraryListBookmarks === 'function';
    if (!hasHighlightFn && !hasBookmarkFn) {
      setShelfRecentNotes([]);
      return () => {
        shelfNotesSeqRef.current += 1;
      };
    }

    void Promise.allSettled(
      candidateBooks.map(async (b): Promise<ShelfQuickNote[]> => {
        const items: ShelfQuickNote[] = [];
        const [hlRes, bmRes] = await Promise.allSettled([
          hasHighlightFn && b.highlightCount !== 0
            ? Promise.resolve(ashApi.libraryListHighlights(b.id))
            : Promise.resolve([]),
          hasBookmarkFn
            ? Promise.resolve(ashApi.libraryListBookmarks(b.id))
            : Promise.resolve([]),
        ]);

        if (hlRes.status === 'fulfilled' && Array.isArray(hlRes.value)) {
          for (const hl of hlRes.value) {
            const snippet = hl.noteText.trim() || hl.quotedText.trim();
            if (!snippet) continue;
            items.push({
              id: `hl-${hl.id}`,
              kind: 'highlight',
              bookId: b.id,
              bookTitle: b.title,
              pageIndex: hl.pageIndex,
              snippet,
              colorVar: resolveHighlightColorOption(hl.colorKey).swatchVar,
              highlightId: hl.id,
              updatedMs: hl.updatedMs || hl.createdMs,
            });
          }
        }
        if (bmRes.status === 'fulfilled' && Array.isArray(bmRes.value)) {
          for (const bm of bmRes.value) {
            items.push({
              id: `bm-${bm.id}`,
              kind: 'bookmark',
              bookId: b.id,
              bookTitle: b.title,
              pageIndex: bm.pageIndex,
              snippet: bm.label.trim() || `Dấu trang ${bm.pageIndex + 1}`,
              colorVar: 'var(--accent)',
              highlightId: null,
              updatedMs: bm.updatedMs || bm.createdMs,
            });
          }
        }
        return items;
      }),
    ).then((results) => {
      if (unmountedRef.current || shelfNotesSeqRef.current !== seq) {
        return;
      }
      const merged: ShelfQuickNote[] = [];
      for (const res of results) {
        if (res.status === 'fulfilled') {
          merged.push(...res.value);
        }
      }
      merged.sort((a, b) => b.updatedMs - a.updatedMs);
      setShelfRecentNotes(merged.slice(0, 4));
    });

    return () => {
      shelfNotesSeqRef.current += 1;
    };
  }, [viewMode, books]);

  // Apply external jumpTarget from CommandPalette or QBank citation
  useEffect(() => {
    if (!jumpTarget) {
      return;
    }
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
      void loadBooks(jumpTarget.bookId);
    }
  }, [jumpTarget, loadBooks]);

  const selectedBook = books.find((b) => b.id === selectedBookId) ?? null;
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
    recentInteractedBookIdsRef.current = [
      openedBookId,
      ...recentInteractedBookIdsRef.current.filter((id) => id !== openedBookId),
    ].slice(0, 4);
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
      await loadBooks(allSuccess[0].book.id);
      if (unmountedRef.current) {
        return;
      }
      const syncSt = await Promise.resolve(ashApi.syncGetStatus?.()).catch(() => null);
      if (!unmountedRef.current && syncSt?.syncStatus === 'ready' && syncSt.hasSealedToken) {
        setShowPostImportSync(true);
      }
    }

    if (allSuccess.length === 1 && batch.failed.length === 0) {
      const single = allSuccess[0];
      setShelfReturn(null);
      setSelectedBookId(single.book.id);
      setReaderJumpPage(null);
      setActiveHighlightId(null);
      setStatusMessage(
        single.deduplicated
          ? `Sách đã tồn tại trong tủ sách: ${single.book.title}`
          : `Đã nhập sách: ${single.book.title}`,
      );
      setMobileDrawerOpen(false);
      setViewMode('reader');
    } else {
      const summaryParts: string[] = [`Đã nhập ${batch.imported.length} sách`];
      if (batch.deduplicated.length > 0) {
        summaryParts.push(`${batch.deduplicated.length} trùng lặp (SHA-256)`);
      }
      if (batch.failed.length > 0) {
        summaryParts.push(`${batch.failed.length} lỗi`);
      }
      const firstFail = batch.failed[0];
      const detailSuffix = firstFail
        ? ` (${firstFail.displayName ? `${firstFail.displayName}: ` : ''}${firstFail.reason})`
        : '';
      setStatusMessage(`${summaryParts.join(' · ')}${detailSuffix}`);
      setViewMode('shelf');
    }
  };

  const handleImportPdf = async () => {
    if (isImporting) {
      return;
    }
    setIsImporting(true);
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
        setErrorMessage(String(err));
      }
    } finally {
      if (!unmountedRef.current) {
        setIsImporting(false);
      }
    }
  };

  const handleSyncAfterImport = async () => {
    if (isSyncingAfterImport) {
      return;
    }
    setIsSyncingAfterImport(true);
    setErrorMessage(null);
    try {
      const report = await ashApi.syncGoogleRunNow();
      if (unmountedRef.current) {
        return;
      }
      setShowPostImportSync(false);
      await loadBooks(selectedBookIdRef.current);
      if (!unmountedRef.current) {
        setStatusMessage(
          `Đã đồng bộ metadata & ghi chú (+${report?.applyReport?.eventsApplied ?? 0} cập nhật).`,
        );
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    } finally {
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
        setErrorMessage(err instanceof Error ? err.message : String(err));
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
        setErrorMessage(err instanceof Error ? err.message : String(err));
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
        setErrorMessage(err instanceof Error ? err.message : String(err));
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
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
      return false;
    }
  };

  const handleReaderError = useCallback((msg: string) => {
    setErrorMessage(msg);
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

  const handleReturnToShelf = () => {
    openedBookReadyIdRef.current = null;
    setMobileDrawerOpen(false);
    setHudVisible(true);
    setViewMode('shelf');
    onSetMobileChromeHidden?.(false);
  };

  const libraryHost = useRef<HTMLDivElement>(null);
  const windowWidth = useViewportWidth();
  const libraryWidth = usePaneWidth(libraryHost, viewMode === 'reader') || windowWidth;
  const canPin = !touchHost && libraryWidth >= 600 + 288;
  const temporary = !canPin && mobileDrawerOpen && viewMode === 'reader';
  const tocDialog = useModal(temporary);
  useEffect(() => {
    if (canPin && mobileDrawerOpen) {
      setDesktopSidebarOpen(true);
      setMobileDrawerOpen(false);
    }
  }, [canPin, mobileDrawerOpen]);

  const returnBar = returnToQuestion && onReturnToQuestion ? (
    <div data-testid="library-return-to-question-bar" role="region" aria-label="Quay lại câu hỏi QBank"
      className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs"
      style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)', color: 'var(--text-secondary)' }}>
      <button type="button" data-testid="library-return-to-question-btn"
        className="primary-btn min-h-12 shrink-0 px-3 text-xs md:min-h-8"
        onClick={() => requestLeave(() => onReturnToQuestion())}>
        <ArrowLeft size={14} aria-hidden="true" />
        <span>{returnToQuestion.kind === 'session' ? `Về câu #${returnToQuestion.itemOrdinal}`
          : returnToQuestion.externalId ? `Về ${returnToQuestion.externalId}` : 'Về câu hỏi'}</span>
      </button>
      <span className="min-w-0 flex-1">Đang tra cứu từ QBank{ returnToQuestion.kind === 'session' && returnToQuestion.externalId
        ? ` · ${returnToQuestion.externalId}` : ''}</span>
      {onDismissReturnToQuestion && <button type="button" data-testid="library-dismiss-return-btn"
        className="ghost-btn min-h-12 min-w-12 shrink-0 p-0 md:min-h-8 md:min-w-8"
        aria-label="Ẩn thanh quay về câu hỏi" title="Ẩn thanh quay về câu hỏi" onClick={onDismissReturnToQuestion}>
        <X size={15} aria-hidden="true" />
      </button>}
    </div>
  ) : null;

  const handleOpenBookFromShelf = (
    point: ShelfReturn,
    pageIndex?: number,
    highlightId?: string | null,
  ) => {
    setShelfReturn(point);
    setErrorMessage(null);
    setSelectedBookId(point.bookId);
    setMatchRects(undefined);
    if (typeof pageIndex === 'number') {
      setReaderJumpPage(pageIndex);
      setCurrentPageIndex(pageIndex);
      setReaderJumpSeq((seq) => seq + 1);
    } else {
      setReaderJumpPage(null);
      setCurrentPageIndex(0);
    }
    setActiveHighlightId(highlightId ?? null);
    setMobileDrawerOpen(false);
    setViewMode('reader');
  };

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
        recentNotes={shelfRecentNotes}
        showPostImportSyncAction={showPostImportSync}
        isSyncingAfterImport={isSyncingAfterImport}
        onSyncAfterImport={() => void handleSyncAfterImport()}
        onOpenBook={(point) => handleOpenBookFromShelf(point)}
        onOpenNote={(point, pageIndex, highlightId) =>
          handleOpenBookFromShelf(point, pageIndex, highlightId)
        }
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
      onClick={handleReturnToShelf} className="ghost-btn"
      title="Về tủ sách" aria-label="Về tủ sách">
      <ArrowLeft size={16} aria-hidden="true" /><span>Tủ sách</span>
    </button>
  );
  const sidebar = (
    <LibrarySidebar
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
        setMobileDrawerOpen(false);
        requestLeave(() =>
          setInlineClozeTarget({
            highlightId: hl.id,
            bookId: hl.bookId,
            bookTitle: selectedBook?.title ?? '',
            pageIndex: hl.pageIndex,
            quotedText: hl.quotedText,
            noteText: hl.noteText,
          }),
        );
      }}
      onUpdateBookMetadata={handleUpdateBookMetadata}
      onDeleteBook={handleDeleteBook}
      onJumpToPage={handleSidebarJump}
      onRenameBookmark={handleRenameBookmark}
      onDeleteBookmark={handleDeleteBookmark}
    />
  );

  return (
    <div ref={libraryHost} className="library-reader-host">
      <div className="library-layout" data-pinned={canPin && desktopSidebarOpen || undefined}>
        <dialog ref={tocDialog} className="toc-sheet" aria-label="Mục lục và ghi chú"
          onCancel={e => { e.preventDefault(); setMobileDrawerOpen(false); }}>
          <div className="toc-sheet-head flex items-center justify-between gap-2 pb-1">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              Mục lục &amp; ghi chú
            </span>
            <button
              type="button"
              data-initial-focus
              aria-label="Đóng mục lục"
              className="ghost-btn min-h-12 min-w-12 md:min-h-8 md:min-w-8"
              onClick={() => setMobileDrawerOpen(false)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          {temporary && sidebar}
        </dialog>
        {canPin && desktopSidebarOpen && sidebar}
        <div className="flex min-h-0 min-w-0 flex-col">
          {returnBar}
          {showPostImportSync && (
            <div
              role="status"
              className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--text-secondary)',
              }}
            >
              <span className="min-w-0 flex-1">{statusMessage ?? 'Đã nhập sách mới.'}</span>
              <button
                type="button"
                data-testid="library-post-import-sync-btn"
                disabled={isSyncingAfterImport}
                onClick={() => void handleSyncAfterImport()}
                className="secondary-btn min-h-12 shrink-0 px-3 text-xs md:min-h-8"
              >
                {isSyncingAfterImport
                  ? 'Đang đồng bộ...'
                  : 'Đồng bộ ngay để áp dụng metadata & ghi chú'}
              </button>
            </div>
          )}
          {selectedBook ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="min-h-0 flex-1">
                <PdfReaderPane
                  book={selectedBook}
                  toolbarLeftSlot={
                    <div className="reader-library-nav">
                      {!tiny && shelfButton}
                      <button type="button" className="ghost-btn" title="Mục lục và ghi chú"
                        onClick={() => canPin ? setDesktopSidebarOpen(prev => !prev) : setMobileDrawerOpen(true)}
                        aria-expanded={canPin ? desktopSidebarOpen : mobileDrawerOpen}
                        aria-label={canPin && desktopSidebarOpen ? 'Ẩn mục lục' : 'Hiện mục lục'}>
                        <PanelLeft size={16} aria-hidden="true" /><span>Mục lục</span>
                      </button>
                    </div>
                  }
                  extraAction={<>
                    {tiny && shelfButton}
                    {touchHost && (
                      <button className="ghost-btn" type="button" onClick={handlePageTap}>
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
                />
              </div>
              {inlineClozeSeed && inlineClozeSeed.bookId === selectedBook.id && (
                <div className="mt-2 shrink-0 overflow-hidden rounded-xl border" style={{ borderColor: 'var(--border)' }}>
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
                    }}
                  />
                </div>
              )}
            </div>
          ) : (
            <div
              className="flex h-full min-h-80 flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-6 text-center"
              style={{
                borderColor: 'var(--border-strong)',
                backgroundColor: 'var(--bg-card)',
              }}
            >
              <BookOpen size={28} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                  {isLoadingBooks ? 'Đang tải tủ sách PDF...' : 'Chưa có sách PDF đang mở'}
                </p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Nhập sách giáo khoa gây mê hồi sức định dạng PDF để đọc đa trang, đánh dấu 5 màu và lập chỉ mục thuật ngữ.
                </p>
              </div>
              {!isLoadingBooks && (
                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => void handleImportPdf()}
                  className="primary-btn"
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
