import { useBackLayer } from '../../lib/backStack';
import { Radio, RadioGroup } from '../../components/RadioGroup';
import { useDraftBack, useDraftGuard, useSectionDraft, useSectionLeave } from '../../components/ConfirmDialog';
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Highlighter,
  ListTree,
  MoreHorizontal,
  Pencil,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  type Ref,
  type RefObject,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ashApi,
  type LibraryBook,
  type LibraryBookmark,
  type LibraryHighlight,
  type PdfTocItem,
} from '../../lib/tauriApi';
import { formatBytesVi } from '../../lib/restoreErrors';
import { resolveHighlightColorOption } from './PdfPageCanvas';
import { resolveActiveTocPath } from './pdfReadingTone';

export type LibrarySidebarTab = 'toc' | 'bookmarks' | 'highlights';

export interface SidebarDraft {
  bookId: string;
  meta: { title: string; authors: string; aliases: string; offset: string } | null;
  bookmark: { id: string; label: string } | null;
}

export interface LibrarySidebarProps {
  /** Nháp do LibraryView giữ, để đổi giữa ghim và ngăn kéo không mất nội dung đang gõ. */
  draftRef?: RefObject<SidebarDraft | null>;
  leaveGuardRef?: Ref<(leave: () => void) => void>;
  /** Có nội dung chưa lưu trong thanh bên. */
  onEdit?: () => void;
  books: readonly LibraryBook[];
  selectedBookId: string | null;
  currentPageIndex?: number;
  platform: string;
  tocItems: readonly PdfTocItem[];
  bookmarks: readonly LibraryBookmark[];
  highlights: readonly LibraryHighlight[];
  activeHighlightId: string | null;
  activeTab: LibrarySidebarTab;
  setActiveTab: (tab: LibrarySidebarTab) => void;
  highlightCardCounts: Record<string, number> | null;
  loadingCounts: boolean;
  retryCounts: () => void;
  onlyWithoutCard: boolean;
  notesAnnouncement: string;
  setOnlyWithoutCard: (value: boolean) => void;
  statusMessage: string | null;
  errorMessage: string | null;
  onSelectBook: (bookId: string) => void;
  onOpenBookshelf?: () => void;
  onCreateClozeFromHighlight?: (highlight: LibraryHighlight) => void;
  onUpdateBookMetadata: (
    bookId: string,
    input: {
      title: string;
      authors: string;
      citationAliases: string[];
      pageLabelOffset: number;
    },
  ) => Promise<boolean | void>;
  onDeleteBook: (bookId: string) => Promise<boolean | void>;
  onJumpToPage: (pageIndex: number, highlightId?: string | null) => void;
  onRenameBookmark: (bookmarkId: string, label: string) => Promise<boolean | void>;
  isSavingBookmark?: boolean;
  onDeleteBookmark: (bookmarkId: string) => Promise<boolean | void>;
}

function foldTocSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

interface FilteredTocNode {
  item: PdfTocItem;
  nodeKey: string;
  children: FilteredTocNode[];
  forceExpand: boolean;
}

function collectExpandableKeys(
  items: readonly PdfTocItem[],
  prefix = 'toc',
  out: string[] = [],
): string[] {
  items.forEach((item, idx) => {
    const key = `${prefix}-${idx}`;
    if (item.children.length > 0) {
      out.push(key);
      collectExpandableKeys(item.children, key, out);
    }
  });
  return out;
}

function filterTocTree(
  items: readonly PdfTocItem[],
  foldedQuery: string,
  prefix = 'toc',
): FilteredTocNode[] {
  const result: FilteredTocNode[] = [];
  items.forEach((item, idx) => {
    const nodeKey = `${prefix}-${idx}`;
    const filteredChildren = filterTocTree(item.children, foldedQuery, nodeKey);
    const titleMatches =
      !foldedQuery || foldTocSearch(item.title || 'Mục không tiêu đề').includes(foldedQuery);
    if (titleMatches || filteredChildren.length > 0) {
      result.push({
        item,
        nodeKey,
        children: filteredChildren,
        forceExpand: Boolean(foldedQuery) && filteredChildren.length > 0,
      });
    }
  });
  return result;
}

export function LibrarySidebar({
  draftRef,
  leaveGuardRef,
  onEdit,
  books,
  selectedBookId,
  currentPageIndex = 0,
  tocItems,
  bookmarks,
  highlights,
  activeHighlightId,
  activeTab,
  setActiveTab,
  highlightCardCounts,
  loadingCounts,
  retryCounts,
  onlyWithoutCard,
  notesAnnouncement,
  setOnlyWithoutCard,
  statusMessage,
  errorMessage,
  onSelectBook,
  onOpenBookshelf,
  onCreateClozeFromHighlight,
  onUpdateBookMetadata,
  onDeleteBook,
  onJumpToPage,
  onRenameBookmark,
  isSavingBookmark = false,
  onDeleteBookmark,
}: LibrarySidebarProps) {
  const mountedRef = useRef<boolean>(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const composingRef = useRef<boolean>(false);
  const withoutCard = useMemo(() => highlightCardCounts &&
    highlights.filter(hl => !highlightCardCounts[hl.id]), [highlights, highlightCardCounts]);
  const filtered = onlyWithoutCard && withoutCard !== null;
  const visibleHighlights = filtered ? withoutCard : highlights;
  const allNotes = useRef<HTMLButtonElement>(null);

  const selectedBook = books.find((b) => b.id === selectedBookId) ?? null;

  const [kept] = useState(() => draftRef?.current?.bookId === selectedBookId ? draftRef.current : null);
  const [editingMeta, setEditingMeta] = useState<boolean>(!!kept?.meta);
  const [metaTitle, setMetaTitle] = useState<string>(kept?.meta?.title ?? '');
  const [metaAuthors, setMetaAuthors] = useState<string>(kept?.meta?.authors ?? '');
  const [metaAliases, setMetaAliases] = useState<string>(kept?.meta?.aliases ?? '');
  const [metaOffset, setMetaOffset] = useState<string>(kept?.meta?.offset ?? '0');
  const [isSavingMeta, setIsSavingMeta] = useState<boolean>(false);
  const metaSaveRef = useRef<{ edited: boolean } | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isDeletingBook, setIsDeletingBook] = useState<boolean>(false);

  const [bookmarkDraft, setBookmarkDraft] = useState<{ id: string; label: string } | null>(kept?.bookmark ?? null);
  const [localSavingBookmarkCount, setLocalSavingBookmarkCount] = useState<number>(0);
  const localSavingBookmarkCountRef = useRef<number>(0);
  const checkLocalSavingBookmark = useCallback(
    () => (localSavingBookmarkCountRef.current > 0 ? 'busy' : 'clean'),
    [],
  );
  useSectionDraft(checkLocalSavingBookmark);
  const [expandedTocKeys, setExpandedTocKeys] = useState<Record<string, boolean>>({});
  const [tocFilter, setTocFilter] = useState<string>('');
  const [bookshelfExpanded, setBookshelfExpanded] = useState<boolean>(false);
  const [bookMenuOpen, setBookMenuOpen] = useState<boolean>(false);
  const bookMenuTrigger = useRef<HTMLButtonElement>(null);
  useBackLayer(bookshelfExpanded, () => {
    setBookshelfExpanded(false);
    return 'handled';
  });
  useBackLayer(bookMenuOpen || !!confirmDeleteId, () => {
    if (!isDeletingBook) {
      setBookMenuOpen(false);
      setConfirmDeleteId(null);
      bookMenuTrigger.current?.focus({ preventScroll: true });
    }
    return 'handled';
  });
  const clearMetaSave = () => {
    metaSaveRef.current = null;
    setIsSavingMeta(false);
  };
  const closeMetaForm = () => {
    clearMetaSave();
    composingRef.current = false;
    setEditingMeta(false);
  };
  const metaDirty = editingMeta && !!selectedBook && (
    metaTitle !== selectedBook.title || metaAuthors !== selectedBook.authors ||
    metaAliases !== selectedBook.citationAliases.join(', ') || metaOffset !== String(selectedBook.pageLabelOffset)
  );
  const dismissMeta = useDraftBack(editingMeta && !!selectedBook, metaDirty, closeMetaForm, isSavingMeta);
  const editingBookmark = activeTab === 'bookmarks' && selectedBook
    ? bookmarks.find(item => item.id === bookmarkDraft?.id) : undefined;
  const bookmarkDirty = !!editingBookmark && bookmarkDraft?.label !== editingBookmark.label;
  const guardBookmark = useDraftGuard(bookmarkDirty);
  const dismissBookmark = (after?: () => void) => guardBookmark(() => {
    setBookmarkDraft(null);
    after?.();
  });
  useBackLayer(!!editingBookmark, () => {
    dismissBookmark();
    return 'handled';
  });
  const changeTab = (tab: LibrarySidebarTab) => {
    if (tab !== activeTab) dismissBookmark(() => setActiveTab(tab));
  };
  const hasDraft = metaDirty || bookmarkDirty;
  const savingBookmark = isSavingBookmark || localSavingBookmarkCount > 0;
  const guardSidebar = useDraftGuard(hasDraft, isSavingMeta || savingBookmark);
  useEffect(() => { if (hasDraft) onEdit?.(); }, [hasDraft]);
  useLayoutEffect(() => {
    if (!draftRef) return;
    draftRef.current = hasDraft && selectedBookId ? {
      bookId: selectedBookId,
      meta: metaDirty ? { title: metaTitle, authors: metaAuthors, aliases: metaAliases, offset: metaOffset } : null,
      bookmark: bookmarkDirty ? bookmarkDraft : null,
    } : null;
  });
  const leaveReader = useSectionLeave();
  useImperativeHandle(leaveGuardRef, () => (close: () => void) => {
    if (localSavingBookmarkCountRef.current > 0) return;
    guardSidebar(close);
  });

  useEffect(() => {
    if (books.length <= 1) {
      setBookshelfExpanded(false);
    }
  }, [books.length]);

  const previousBookId = useRef(selectedBook?.id);
  useEffect(() => {
    if (previousBookId.current === selectedBook?.id) return;
    previousBookId.current = selectedBook?.id;
    closeMetaForm();
    setConfirmDeleteId(null);
    setBookMenuOpen(false);
    setBookmarkDraft(null);
    if (selectedBook) {
      setMetaTitle(selectedBook.title);
      setMetaAuthors(selectedBook.authors);
      setMetaAliases(selectedBook.citationAliases.join(', '));
      setMetaOffset(String(selectedBook.pageLabelOffset));
    }
  }, [selectedBook?.id]);

  const startEditMetadata = () => {
    if (!selectedBook) {
      return;
    }
    setBookMenuOpen(false);
    setConfirmDeleteId(null);
    if (editingMeta) return;
    clearMetaSave();
    setMetaTitle(selectedBook.title);
    setMetaAuthors(selectedBook.authors);
    setMetaAliases(selectedBook.citationAliases.join(', '));
    setMetaOffset(String(selectedBook.pageLabelOffset));
    setEditingMeta(true);
  };

  const handleSaveMetadata = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedBook || composingRef.current || metaSaveRef.current) {
      return;
    }
    const parsedAliases = metaAliases
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const parsedOffset = Number.parseInt(metaOffset, 10);
    const save = { edited: false };
    metaSaveRef.current = save;
    setIsSavingMeta(true);
    try {
      const ok = await onUpdateBookMetadata(selectedBook.id, {
        title: metaTitle.trim() || selectedBook.title,
        authors: metaAuthors.trim(),
        citationAliases: parsedAliases,
        pageLabelOffset: Number.isFinite(parsedOffset) ? parsedOffset : 0,
      });
      if (ok !== false && metaSaveRef.current === save && !save.edited) {
        setEditingMeta(false);
      }
    } catch {
      // Parent handler populates errorMessage when available
    } finally {
      if (metaSaveRef.current === save) {
        clearMetaSave();
      }
    }
  };

  const handleConfirmDelete = async (bookId: string) => {
    if (isDeletingBook) {
      return;
    }
    setIsDeletingBook(true);
    try {
      const ok = await onDeleteBook(bookId);
      if (ok !== false) {
        setConfirmDeleteId(null);
        setBookMenuOpen(false);
      }
    } catch {
      // Parent handler populates errorMessage when available
    } finally {
      setIsDeletingBook(false);
    }
  };

  const handleSaveBookmarkRename = async (event: FormEvent) => {
    event.preventDefault();
    if (!bookmarkDraft || composingRef.current) {
      return;
    }
    const clean = bookmarkDraft.label.trim();
    if (!clean) {
      return;
    }
    localSavingBookmarkCountRef.current += 1;
    setLocalSavingBookmarkCount(localSavingBookmarkCountRef.current);
    try {
      const ok = await onRenameBookmark(bookmarkDraft.id, clean);
      if (ok !== false && mountedRef.current) {
        setBookmarkDraft(current => current === bookmarkDraft ? null : current);
      }
    } catch {
      // Parent handler populates errorMessage when available
    } finally {
      localSavingBookmarkCountRef.current = Math.max(0, localSavingBookmarkCountRef.current - 1);
      if (mountedRef.current) {
        setLocalSavingBookmarkCount(localSavingBookmarkCountRef.current);
      }
    }
  };

  const handleDeleteBookmarkClick = async (bookmarkId: string) => {
    try {
      await onDeleteBookmark(bookmarkId);
    } catch {
      // Parent handler populates errorMessage when available
    }
  };

  useEffect(() => {
    setTocFilter('');
    setExpandedTocKeys((prev) => {
      if (tocItems.length > 0 && tocItems.length <= 3) {
        const rootExpanded: Record<string, boolean> = {};
        let hasRootChildren = false;
        tocItems.forEach((item, idx) => {
          if (item.children.length > 0) {
            rootExpanded[`toc-${idx}`] = true;
            hasRootChildren = true;
          }
        });
        if (hasRootChildren) {
          const keys = Object.keys(rootExpanded);
          if (Object.keys(prev).length === keys.length && keys.every((k) => Boolean(prev[k]))) {
            return prev;
          }
          return rootExpanded;
        }
      }
      return Object.keys(prev).length === 0 ? prev : {};
    });
  }, [selectedBook?.id, tocItems]);

  const tocTreeContainerRef = useRef<HTMLDivElement>(null);
  const lastScrolledTocKeyRef = useRef<string | null>(null);
  const activeToc = useMemo(
    () => resolveActiveTocPath(tocItems, currentPageIndex),
    [tocItems, currentPageIndex],
  );
  const activeAncestorsKey = activeToc.ancestorKeys.join(',');

  useEffect(() => {
    if (!activeAncestorsKey) {
      return;
    }
    const keys = activeAncestorsKey.split(',');
    setExpandedTocKeys((prev) => {
      if (keys.every((k) => Boolean(prev[k]))) {
        return prev;
      }
      const next = { ...prev };
      for (const key of keys) {
        next[key] = true;
      }
      return next;
    });
  }, [activeAncestorsKey]);

  useEffect(() => {
    if (activeTab !== 'toc' || !activeToc.activeKey) {
      lastScrolledTocKeyRef.current = null;
      return;
    }
    if (lastScrolledTocKeyRef.current === activeToc.activeKey || !tocTreeContainerRef.current) {
      return;
    }
    const activeBtn = tocTreeContainerRef.current.querySelector<HTMLElement>('[aria-current="location"]');
    if (!activeBtn) {
      return;
    }
    const targetKey = activeToc.activeKey;
    const rafId = window.requestAnimationFrame(() => {
      if (!activeBtn.isConnected) {
        return;
      }
      lastScrolledTocKeyRef.current = targetKey;
      activeBtn.scrollIntoView?.({ block: 'center' });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeTab, activeToc.activeKey, expandedTocKeys]);

  const expandableTocKeys = useMemo(() => collectExpandableKeys(tocItems), [tocItems]);
  const foldedTocQuery = useMemo(() => foldTocSearch(tocFilter.trim()), [tocFilter]);
  const filteredTocNodes = useMemo(
    () => filterTocTree(tocItems, foldedTocQuery),
    [tocItems, foldedTocQuery],
  );
  const hasAnyExpandedToc = expandableTocKeys.some((k) => Boolean(expandedTocKeys[k]));

  const toggleTocKey = (nodeKey: string) => {
    setExpandedTocKeys((prev) => ({
      ...prev,
      [nodeKey]: !prev[nodeKey],
    }));
  };

  const renderTocTree = (nodes: readonly FilteredTocNode[], depth = 0): React.ReactNode => {
    return nodes.map((node) => {
      const { item, nodeKey, children, forceExpand } = node;
      const hasChildren = children.length > 0;
      const isExpanded = hasChildren && (forceExpand || Boolean(expandedTocKeys[nodeKey]));
      const tocDepth = Math.min(4, depth);
      const clickable = item.pageIndex !== null || hasChildren;
      const isActiveToc = activeToc.activeKey === nodeKey;
      return (
        <div key={nodeKey} className="flex flex-col gap-0.5">
          <div className="lib-toc-row flex items-start gap-0.5" data-toc-depth={tocDepth > 0 ? tocDepth : undefined}>
            {hasChildren ? (
              <button
                type="button"
                data-toc-toggle={nodeKey}
                aria-expanded={isExpanded}
                aria-label={isExpanded ? 'Thu gọn mục con' : 'Mở rộng mục con'}
                onClick={() => toggleTocKey(nodeKey)}
                className="ash-btn lib-toc-toggle lib-text-muted min-h-touch min-w-12 shrink-0"
                data-variant="ghost"
                data-size="icon"
              >
                {isExpanded ? (
                  <ChevronDown size={12} aria-hidden="true" />
                ) : (
                  <ChevronRight size={12} aria-hidden="true" />
                )}
              </button>
            ) : (
              <span className="h-5 w-5 shrink-0 md:w-7" aria-hidden="true" />
            )}
            <button
              type="button"
              disabled={!clickable}
              data-toc-active={isActiveToc ? 'true' : undefined}
              aria-current={isActiveToc ? 'location' : undefined}
              title={item.title || 'Mục không tiêu đề'}
              onClick={() => {
                if (item.pageIndex !== null) {
                  onJumpToPage(item.pageIndex);
                } else if (hasChildren) {
                  toggleTocKey(nodeKey);
                }
              }}
              className="ash-btn lib-toc-item min-h-touch min-w-0 flex-1 items-start gap-2 text-label"
              data-variant="ghost"
            >
              <span
                className={`min-w-0 flex-1 line-clamp-2 leading-snug ${isActiveToc || (depth === 0 && hasChildren) ? 'font-medium' : ''}`}
              >
                {item.title || 'Mục không tiêu đề'}
              </span>
              {item.pageIndex !== null && (
                <span className="lib-toc-page num shrink-0 pt-0.5">
                  {item.pageIndex + 1}
                </span>
              )}
            </button>
          </div>
          {isExpanded && renderTocTree(children, depth + 1)}
        </div>
      );
    });
  };

  const renderBookCard = (book: LibraryBook, showSwitcherToggle: boolean) => {
    const active = book.id === selectedBookId;
    const authorDisplay = book.authors || 'Chưa rõ tác giả';
    return (
      <div
        key={book.id}
        data-library-book-card={book.id}
        data-active={active ? 'true' : undefined}
        className="lib-book-card flex flex-col gap-1.5 rounded-xl border p-2.5 motion-safe:transition-colors"
      >
        <button
          type="button"
          onClick={() => leaveReader(() => {
            onSelectBook(book.id);
            setBookshelfExpanded(false);
          })}
          className="flex min-h-touch w-full flex-col justify-center gap-0.5 text-left"
        >
          <span
            title={book.title}
            className="lib-text-primary line-clamp-1 text-label font-medium"
          >
            {book.title}
          </span>
          <span
            title={authorDisplay}
            className="lib-badge-text lib-text-secondary line-clamp-1"
          >
            {authorDisplay}
          </span>
          <span className="lib-badge-text lib-text-muted num">
            {book.pageCount.toLocaleString('vi-VN')} trang · {formatBytesVi(book.fileSizeBytes)}
          </span>
        </button>

        {active && (
          <div className="lib-divider flex flex-wrap items-center justify-between gap-1.5 border-t pt-1.5">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={startEditMetadata}
                className="ash-btn lib-compact-btn lib-badge-text min-h-touch px-2"
                data-variant="secondary"
                data-size="sm"
              >
                <Pencil size={12} aria-hidden="true" />
                <span>Sửa thông tin</span>
              </button>

              {showSwitcherToggle && books.length > 1 && (
                <button
                  type="button"
                  data-testid="library-switch-book-btn"
                  aria-expanded={bookshelfExpanded}
                  onClick={() => setBookshelfExpanded((prev) => !prev)}
                  className="ash-btn lib-compact-btn lib-badge-text min-h-touch px-2"
                  data-variant="secondary"
                  data-size="sm"
                >
                  <span>Đổi sách ({books.length})</span>
                  <ChevronDown size={12} aria-hidden="true" />
                </button>
              )}
            </div>

            {confirmDeleteId === book.id ? (
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  disabled={isDeletingBook}
                  onClick={() => leaveReader(() => void handleConfirmDelete(book.id))}
                  className="ash-btn lib-compact-btn lib-badge-text min-h-touch px-2"
                  data-variant="danger"
                  data-size="sm"
                >
                  <span>{isDeletingBook ? 'Đang xóa...' : 'Xác nhận xóa'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(null)}
                  className="ash-btn lib-compact-btn lib-badge-text min-h-touch min-w-12 px-2"
                  data-variant="secondary"
                  data-size="sm"
                >
                  Hủy
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteId(book.id)}
                className="ash-btn lib-compact-btn lib-badge-text lib-danger-btn min-h-touch min-w-12 px-2"
                data-variant="ghost"
                data-size="sm"
              >
                <Trash2 size={12} aria-hidden="true" />
                <span>Xóa</span>
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      aria-label="Tủ sách và điều hướng tài liệu"
      className="reader-toc lib-surface-card flex h-full min-h-0 min-w-0 flex-col gap-2 overflow-auto border-r p-2"
    >
      {(errorMessage || statusMessage) && (
        <div
          data-recessed="true"
          data-error={errorMessage ? 'true' : undefined}
          className="lib-status-bar rounded-lg border px-2.5 py-1.5 text-label"
        >
          {errorMessage ?? statusMessage}
        </div>
      )}

      {/* Compact 1-Row Book Header (keeps destructive Delete tucked behind overflow menu) */}
      {books.length === 0 ? (
        <div className="lib-divider lib-text-muted rounded-lg border border-dashed p-3 text-label">
          Chưa có sách PDF nào. Chọn “Nhập giáo trình PDF” để thêm sách.
        </div>
      ) : onOpenBookshelf && selectedBook ? (() => {
        const bookMenuExpanded = bookMenuOpen || confirmDeleteId === selectedBook.id;
        return (
        <div
          data-library-book-card={selectedBook.id}
          className="lib-surface-recessed flex flex-col gap-1.5 rounded-xl border p-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 pl-0.5">
              <span
                title={selectedBook.title}
                className="lib-text-primary line-clamp-1 text-label font-semibold leading-snug"
              >
                {selectedBook.title}
              </span>
              <span className="lib-badge-text lib-text-muted num">
                {selectedBook.pageCount.toLocaleString('vi-VN')} tr. · {formatBytesVi(selectedBook.fileSizeBytes)}
              </span>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={onOpenBookshelf}
                data-testid="sidebar-open-shelf-btn"
                className="ash-btn lib-sidebar-btn lib-badge-text min-h-touch px-2"
                data-variant="secondary"
                data-size="sm"
              >
                <ArrowLeft size={12} aria-hidden="true" />
                <span>Tủ sách ({books.length})</span>
              </button>

              <button
                type="button"
                ref={bookMenuTrigger}
                data-testid="sidebar-book-more-btn"
                aria-label="Tùy chọn sách"
                aria-haspopup="menu"
                aria-expanded={bookMenuExpanded}
                onClick={() => {
                  if (bookMenuExpanded) {
                    setBookMenuOpen(false);
                    setConfirmDeleteId(null);
                  } else {
                    setBookMenuOpen(true);
                  }
                }}
                className={`ash-btn lib-sidebar-btn min-h-touch min-w-12 ${bookMenuExpanded ? 'is-active' : ''}`}
                data-variant="secondary"
                data-size="icon"
              >
                <MoreHorizontal size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          {bookMenuExpanded && (
            <div
              role="menu"
              aria-label="Quản lý sách đang đọc"
              className="lib-divider flex flex-wrap items-center justify-between gap-1.5 border-t pt-1.5"
            >
              <button
                type="button"
                role="menuitem"
                onClick={startEditMetadata}
                className="ash-btn lib-compact-btn lib-badge-text min-h-touch px-2.5"
                data-variant="secondary"
                data-size="sm"
              >
                <Pencil size={12} aria-hidden="true" />
                <span>Sửa thông tin</span>
              </button>

              {confirmDeleteId === selectedBook.id ? (
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    role="menuitem"
                    disabled={isDeletingBook}
                    onClick={() => leaveReader(() => void handleConfirmDelete(selectedBook.id))}
                    className="ash-btn lib-compact-btn lib-badge-text min-h-touch px-2"
                    data-variant="danger"
                    data-size="sm"
                  >
                    <span>{isDeletingBook ? 'Đang xóa...' : 'Xác nhận xóa'}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setConfirmDeleteId(null);
                      setBookMenuOpen(false);
                    }}
                    className="ash-btn lib-compact-btn lib-badge-text min-h-touch min-w-12 px-2"
                    data-variant="secondary"
                    data-size="sm"
                  >
                    Hủy
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setConfirmDeleteId(selectedBook.id);
                    setBookMenuOpen(false);
                  }}
                  className="ash-btn lib-compact-btn lib-badge-text lib-danger-btn min-h-touch min-w-12 px-2.5"
                  data-variant="ghost"
                  data-size="sm"
                >
                  <Trash2 size={12} aria-hidden="true" />
                  <span>Xóa</span>
                </button>
              )}
            </div>
          )}
        </div>
        );
      })() : books.length > 1 && selectedBook && !bookshelfExpanded ? (
        renderBookCard(selectedBook, true)
      ) : (
        <div className="flex flex-col gap-1.5">
          {books.length > 1 && selectedBook && (
            <button
              type="button"
              data-testid="library-switch-book-btn"
              aria-expanded={true}
              onClick={() => setBookshelfExpanded(false)}
              className="ash-btn lib-compact-btn lib-badge-text min-h-touch w-full justify-between px-2.5"
              data-variant="secondary"
              data-size="sm"
            >
              <span>Thu gọn danh sách ({books.length} sách)</span>
              <ChevronDown size={12} className="rotate-180" aria-hidden="true" />
            </button>
          )}
          <div className="flex max-h-72 flex-col gap-1.5 overflow-y-auto pr-0.5">
            {books.map((book) => renderBookCard(book, false))}
          </div>
        </div>
      )}

      {/* Inline Metadata Edit Form */}
      {editingMeta && selectedBook && (
        <form
          onSubmit={(e) => void handleSaveMetadata(e)}
          onCompositionStart={() => {
            composingRef.current = true;
            if (metaSaveRef.current) metaSaveRef.current.edited = true;
          }}
          onCompositionEnd={() => { composingRef.current = false; }}
          onBlur={() => { composingRef.current = false; }}
          onChange={() => {
            if (metaSaveRef.current) metaSaveRef.current.edited = true;
          }}
          className="lib-surface-recessed-strong flex flex-col gap-2 rounded-xl border p-2.5"
        >
          <div className="flex items-center justify-between text-label font-medium">
            <span>Thông tin trích dẫn sách</span>
            <button
              type="button"
              onClick={dismissMeta}
              aria-label="Đóng biểu mẫu sửa sách"
              className="ash-btn lib-compact-btn min-h-touch min-w-12"
              data-variant="ghost"
              data-size="icon"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <input
            type="text"
            value={metaTitle}
            onChange={(e) => setMetaTitle(e.target.value)}
            placeholder="Tên sách"
            aria-label="Tên sách"
            className="lib-input min-h-touch rounded-lg border px-2.5 text-label outline-none"
          />

          <input
            type="text"
            value={metaAuthors}
            onChange={(e) => setMetaAuthors(e.target.value)}
            placeholder="Tác giả"
            aria-label="Tác giả"
            className="lib-input min-h-touch rounded-lg border px-2.5 text-label outline-none"
          />

          <input
            type="text"
            value={metaAliases}
            onChange={(e) => setMetaAliases(e.target.value)}
            placeholder="Biệt danh trích dẫn (cách nhau dấu phẩy: Millers, Miller 9e)"
            aria-label="Biệt danh trích dẫn"
            className="lib-input min-h-touch rounded-lg border px-2.5 text-label outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="book-offset-input" className="lib-badge-text lib-text-muted">
              Bù số trang in
            </label>
            <input
              id="book-offset-input"
              type="number"
              value={metaOffset}
              onChange={(e) => setMetaOffset(e.target.value)}
              className="lib-input num min-h-touch w-24 rounded-lg border px-2 text-center text-label outline-none"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-1.5">
            <button
              type="button"
              onClick={dismissMeta}
              className="ash-btn lib-sidebar-btn min-h-touch"
              data-variant="ghost"
              data-size="sm"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSavingMeta}
              className="ash-btn lib-sidebar-btn min-h-touch px-3 text-label"
              data-variant="primary"
              data-size="sm"
            >
              {isSavingMeta ? 'Đang lưu...' : 'Lưu thông tin'}
            </button>
          </div>
        </form>
      )}

      {/* 3 Internal Segmented Tabs: Mục lục TOC, Bookmark, Highlight & Ghi chú */}
      <div
        role="tablist"
        aria-label="Điều hướng nội dung sách"
        className="ash-seg-group"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'toc'}
          onClick={() => changeTab('toc')}
          className="ash-seg min-h-touch"
        >
          <ListTree size={12} aria-hidden="true" />
          <span>Mục lục</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'bookmarks'}
          onClick={() => changeTab('bookmarks')}
          className="ash-seg min-h-touch"
        >
          <Bookmark size={12} aria-hidden="true" />
          <span className="tabular-nums">Dấu ({bookmarks.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'highlights'}
          onClick={() => changeTab('highlights')}
          className="ash-seg min-h-touch"
        >
          <Highlighter size={12} aria-hidden="true" />
          <span className="tabular-nums">Ghi chú ({highlights.length})</span>
        </button>
      </div>

      {/* Tab Panel Body */}
      <div role="tabpanel" data-tab={activeTab} className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        {selectedBook && activeTab === 'highlights' && (
          <>
            <span className="sr-only" role="status">{notesAnnouncement}</span>
            <RadioGroup aria-label="Lọc ghi chú" className="ash-seg-group mb-2">
              <Radio ref={allNotes} checked={!filtered} className="ash-seg min-h-touch tabular-nums"
                onClick={() => setOnlyWithoutCard(false)}>
                Tất cả ({highlights.length})
              </Radio>
              <Radio checked={filtered} disabled={!withoutCard} className="ash-seg min-h-touch tabular-nums"
                onClick={() => setOnlyWithoutCard(true)}>
                Chưa có thẻ ({withoutCard?.length ?? '—'})
              </Radio>
            </RadioGroup>
            {!withoutCard && (
              <div className="lib-text-secondary mb-2 flex flex-wrap items-center gap-2 text-label">
                <span role="status">{loadingCounts ? 'Đang tải số thẻ…' : 'Chưa xác định số thẻ.'}</span>
                {!loadingCounts && (
                  <button type="button" className="ash-btn min-h-touch" data-variant="secondary" onClick={retryCounts}>
                    Thử lại
                  </button>
                )}
              </div>
            )}
          </>
        )}
        {!selectedBook ? (
          <p className="lib-text-muted p-2 text-label">
            Chọn một sách trong tủ sách để xem mục lục, dấu trang và highlight.
          </p>
        ) : activeTab === 'toc' ? (
          tocItems.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
                <div className="relative min-w-28 flex-1">
                  <Search
                    size={12}
                    aria-hidden="true"
                    className="lib-text-muted pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
                  />
                  <input
                    type="search"
                    value={tocFilter}
                    onChange={(e) => setTocFilter(e.target.value)}
                    placeholder="Lọc chương..."
                    aria-label="Lọc mục lục"
                    data-recessed="true"
                    className="lib-input min-h-touch w-full rounded-lg border pl-7 pr-2.5 text-label outline-none"
                  />
                </div>
                {expandableTocKeys.length > 0 && !foldedTocQuery && (
                  <button
                    type="button"
                    data-testid="toc-expand-collapse-all"
                    onClick={() => {
                      if (hasAnyExpandedToc) {
                        setExpandedTocKeys({});
                      } else {
                        const all: Record<string, boolean> = {};
                        for (const key of expandableTocKeys) {
                          all[key] = true;
                        }
                        setExpandedTocKeys(all);
                      }
                    }}
                    className="ash-btn lib-sidebar-btn lib-badge-text min-h-touch shrink-0 px-2"
                    data-variant="secondary"
                    data-size="sm"
                  >
                    {hasAnyExpandedToc ? 'Thu gọn' : 'Mở tất cả'}
                  </button>
                )}
              </div>

              {filteredTocNodes.length > 0 ? (
                <div ref={tocTreeContainerRef} className="flex flex-col gap-0.5">{renderTocTree(filteredTocNodes)}</div>
              ) : (
                <p className="lib-text-muted p-2 text-label">
                  Không tìm thấy mục nào khớp "{tocFilter}".
                </p>
              )}
            </div>
          ) : (
            <p className="lib-text-muted p-2 text-label">
              Tài liệu này chưa có mục lục nhúng.
            </p>
          )
        ) : activeTab === 'bookmarks' ? (
          bookmarks.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  className="lib-surface-recessed flex flex-col gap-1.5 rounded-lg border p-2"
                >
                  {bookmarkDraft?.id === bm.id ? (
                    <form
                      onSubmit={(e) => void handleSaveBookmarkRename(e)}
                      className="flex flex-wrap items-center gap-1"
                    >
                      <input
                        type="text"
                        value={bookmarkDraft.label}
                        onChange={(e) => setBookmarkDraft({ id: bm.id, label: e.target.value })}
                        onCompositionStart={() => {
                          composingRef.current = true;
                          // Tách lượt ghép khỏi bản nháp mà lần lưu trước đang giữ.
                          setBookmarkDraft({ ...bookmarkDraft });
                        }}
                        onCompositionEnd={() => { composingRef.current = false; }}
                        onBlur={() => { composingRef.current = false; }}
                        aria-label="Sửa nhãn dấu trang"
                        className="lib-input min-h-touch min-w-0 flex-1 rounded border px-2 text-label outline-none"
                      />
                      <button
                        type="submit"
                        aria-label="Lưu nhãn dấu trang"
                        className="ash-btn lib-compact-btn is-active min-h-touch min-w-12"
                        data-variant="secondary"
                        data-size="icon"
                      >
                        <Check size={12} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => dismissBookmark()}
                        aria-label="Hủy đổi tên dấu trang"
                        className="ash-btn lib-compact-btn lib-badge-text min-h-touch min-w-12 px-2"
                        data-variant="secondary"
                        data-size="sm"
                      >
                        Hủy
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onJumpToPage(bm.pageIndex)}
                        className="lib-compact-btn lib-text-primary min-h-touch min-w-0 flex-1 text-left text-label font-medium"
                      >
                        {bm.label}
                      </button>
                      <span className="lib-badge-text lib-text-muted num shrink-0">
                        tr. {bm.pageIndex + 1}
                      </span>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-1">
                    <button
                      type="button"
                      disabled={bookmarkDraft?.id === bm.id}
                      onClick={() => dismissBookmark(() => {
                        setBookmarkDraft({ id: bm.id, label: bm.label });
                      })}
                      className="ash-btn lib-compact-btn lib-badge-text min-h-touch px-2"
                      data-variant="ghost"
                      data-size="sm"
                    >
                      <Pencil size={12} aria-hidden="true" />
                      <span>Đổi tên</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (bookmarkDraft?.id === bm.id) guardBookmark(() => void handleDeleteBookmarkClick(bm.id));
                        else void handleDeleteBookmarkClick(bm.id);
                      }}
                      className="ash-btn lib-compact-btn lib-badge-text lib-danger-btn min-h-touch min-w-12 px-2"
                      data-variant="ghost"
                      data-size="sm"
                    >
                      <Trash2 size={12} aria-hidden="true" />
                      <span>Xóa</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="lib-text-muted p-2 text-label">
              Chưa có dấu trang nào trong sách này.
            </p>
          )
        ) : visibleHighlights.length > 0 ? (
          <div className="flex flex-col gap-2">
            {visibleHighlights.map((hl) => {
              const colorMeta = resolveHighlightColorOption(hl.colorKey);
              const isSelected = hl.id === activeHighlightId;
              const linkedCardCount = highlightCardCounts?.[hl.id] ?? 0;
              return (
                <article
                  key={hl.id}
                  data-highlight-card={hl.id}
                  data-selected={isSelected ? 'true' : undefined}
                  data-hl-color={hl.colorKey}
                  className="lib-hl-card flex w-full flex-col gap-1.5 rounded-lg border p-2.5 text-left motion-safe:transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onJumpToPage(hl.pageIndex, hl.id)}
                    className="flex min-h-touch w-full flex-col gap-1.5 text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="lib-badge-text inline-flex items-center gap-1.5 font-medium">
                        <span
                          data-hl-color={hl.colorKey}
                          className="lib-hl-swatch h-2.5 w-2.5 rounded-full"
                          aria-hidden="true"
                        />
                        <span className="lib-text-secondary">{colorMeta.label}</span>
                      </span>
                      <span className="lib-badge-text lib-text-muted num">
                        tr. {hl.pageIndex + 1}
                      </span>
                    </div>

                    <p className="reading-copy lib-text-primary line-clamp-2 text-label">
                      {hl.quotedText}
                    </p>

                    {hl.noteText && (
                      <p
                        data-hl-color={hl.colorKey}
                        className="lib-hl-note lib-badge-text lib-text-secondary line-clamp-2 border-l-2 pl-2"
                      >
                        {hl.noteText}
                      </p>
                    )}

                    {hl.termTags.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {hl.termTags.map((tag) => (
                          <span
                            key={tag}
                            className="lib-tag-pill rounded px-1.5 py-0.5 font-medium"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </button>

                  {(linkedCardCount > 0 || onCreateClozeFromHighlight) && (
                    <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                      {linkedCardCount > 0 ? (
                        <span
                          data-testid={`highlight-has-card-${hl.id}`}
                          className="lib-ok-pill rounded px-1.5 py-0.5 font-medium"
                        >
                          {linkedCardCount === 1 ? 'Đã có thẻ' : `Đã có ${linkedCardCount} thẻ`}
                        </span>
                      ) : (
                        <span />
                      )}
                      {onCreateClozeFromHighlight && (
                        <button
                          type="button"
                          data-testid={`sidebar-hl-cloze-${hl.id}`}
                          onClick={() => onCreateClozeFromHighlight(hl)}
                          className="ash-btn lib-compact-btn min-h-touch px-2.5 text-label"
                          data-variant="secondary"
                          data-size="sm"
                        >
                          <Sparkles size={12} aria-hidden="true" />
                          <span>Tạo Cloze</span>
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          <div className="lib-text-muted flex flex-col gap-2 p-2 text-label">
            {highlights.length ? 'Tất cả các đoạn đã có thẻ.' : 'Kéo chọn văn bản trên trang PDF để tạo highlight 5 màu và ghi chú lề.'}
            {filtered && (
              <button type="button" className="ash-btn min-h-touch" data-variant="secondary"
                onClick={() => { setOnlyWithoutCard(false); allNotes.current?.focus(); }}>
                Xem tất cả
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

export function isAndroidPlatform(platform: string): boolean {
  return platform.toLowerCase() === 'android';
}

export async function refreshBookHighlightsAndBookmarks(bookId: string) {
  const [highlights, bookmarks] = await Promise.all([
    ashApi.libraryListHighlights(bookId),
    ashApi.libraryListBookmarks(bookId),
  ]);
  return { highlights, bookmarks };
}
