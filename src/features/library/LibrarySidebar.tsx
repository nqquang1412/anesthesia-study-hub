import { useBackLayer } from '../../app/backStack';
import { useDraftBack, useDraftGuard, useSectionLeave } from '../../app/ConfirmDialog';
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
  useEffect,
  useImperativeHandle,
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
import { resolveHighlightColorOption } from './PdfPageCanvas';
import { resolveActiveTocPath } from './pdfReadingTone';

export type LibrarySidebarTab = 'toc' | 'bookmarks' | 'highlights';

export interface LibrarySidebarProps {
  leaveGuardRef?: Ref<(leave: () => void) => void>;
  books: readonly LibraryBook[];
  selectedBookId: string | null;
  currentPageIndex?: number;
  platform: string;
  tocItems: readonly PdfTocItem[];
  bookmarks: readonly LibraryBookmark[];
  highlights: readonly LibraryHighlight[];
  activeHighlightId: string | null;
  highlightCardCounts?: Record<string, number>;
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
  onDeleteBookmark: (bookmarkId: string) => Promise<boolean | void>;
}

function formatMiB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0,0 MiB';
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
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
  leaveGuardRef,
  books,
  selectedBookId,
  currentPageIndex = 0,
  tocItems,
  bookmarks,
  highlights,
  activeHighlightId,
  highlightCardCounts,
  statusMessage,
  errorMessage,
  onSelectBook,
  onOpenBookshelf,
  onCreateClozeFromHighlight,
  onUpdateBookMetadata,
  onDeleteBook,
  onJumpToPage,
  onRenameBookmark,
  onDeleteBookmark,
}: LibrarySidebarProps) {
  const composingRef = useRef<boolean>(false);
  const [isComposing, setIsComposing] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<LibrarySidebarTab>('toc');

  const selectedBook = books.find((b) => b.id === selectedBookId) ?? null;

  const [editingMeta, setEditingMeta] = useState<boolean>(false);
  const [metaTitle, setMetaTitle] = useState<string>('');
  const [metaAuthors, setMetaAuthors] = useState<string>('');
  const [metaAliases, setMetaAliases] = useState<string>('');
  const [metaOffset, setMetaOffset] = useState<string>('0');
  const [isSavingMeta, setIsSavingMeta] = useState<boolean>(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [isDeletingBook, setIsDeletingBook] = useState<boolean>(false);

  const [editingBookmarkId, setEditingBookmarkId] = useState<string | null>(null);
  const [editingBookmarkLabel, setEditingBookmarkLabel] = useState<string>('');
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
  const metaDirty = editingMeta && !!selectedBook && (
    metaTitle !== selectedBook.title || metaAuthors !== selectedBook.authors ||
    metaAliases !== selectedBook.citationAliases.join(', ') || metaOffset !== String(selectedBook.pageLabelOffset)
  );
  const dismissMeta = useDraftBack(editingMeta && !!selectedBook, metaDirty, () => setEditingMeta(false), isSavingMeta);
  const editingBookmark = activeTab === 'bookmarks' && selectedBook
    ? bookmarks.find(item => item.id === editingBookmarkId) : undefined;
  const bookmarkDirty = !!editingBookmark && editingBookmarkLabel !== editingBookmark.label;
  const guardBookmark = useDraftGuard(bookmarkDirty);
  const dismissBookmark = (after?: () => void) => guardBookmark(() => {
    setEditingBookmarkId(null);
    after?.();
  });
  useBackLayer(!!editingBookmark, () => {
    dismissBookmark();
    return 'handled';
  });
  const changeTab = (tab: LibrarySidebarTab) => {
    if (tab !== activeTab) dismissBookmark(() => setActiveTab(tab));
  };
  const guardSidebar = useDraftGuard(metaDirty || bookmarkDirty, isSavingMeta);
  const leaveReader = useSectionLeave();
  useImperativeHandle(leaveGuardRef, () => guardSidebar);

  useEffect(() => {
    if (books.length <= 1) {
      setBookshelfExpanded(false);
    }
  }, [books.length]);

  const setComposingState = (next: boolean) => {
    composingRef.current = next;
    setIsComposing(next);
  };

  const previousBookId = useRef(selectedBook?.id);
  useEffect(() => {
    if (previousBookId.current === selectedBook?.id) return;
    previousBookId.current = selectedBook?.id;
    setEditingMeta(false);
    setConfirmDeleteId(null);
    setBookMenuOpen(false);
    setEditingBookmarkId(null);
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
    setMetaTitle(selectedBook.title);
    setMetaAuthors(selectedBook.authors);
    setMetaAliases(selectedBook.citationAliases.join(', '));
    setMetaOffset(String(selectedBook.pageLabelOffset));
    setEditingMeta(true);
  };

  const handleSaveMetadata = async (event: FormEvent) => {
    event.preventDefault();
    if (!selectedBook || composingRef.current || isComposing || isSavingMeta) {
      return;
    }
    const parsedAliases = metaAliases
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const parsedOffset = Number.parseInt(metaOffset, 10);
    setIsSavingMeta(true);
    try {
      const ok = await onUpdateBookMetadata(selectedBook.id, {
        title: metaTitle.trim() || selectedBook.title,
        authors: metaAuthors.trim(),
        citationAliases: parsedAliases,
        pageLabelOffset: Number.isFinite(parsedOffset) ? parsedOffset : 0,
      });
      if (ok !== false) {
        setEditingMeta(false);
      }
    } catch {
      // Parent handler populates errorMessage when available
    } finally {
      setIsSavingMeta(false);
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

  const handleSaveBookmarkRename = async (event: FormEvent, bookmarkId: string) => {
    event.preventDefault();
    if (composingRef.current || isComposing) {
      return;
    }
    const clean = editingBookmarkLabel.trim();
    if (!clean) {
      return;
    }
    try {
      const ok = await onRenameBookmark(bookmarkId, clean);
      if (ok !== false) {
        setEditingBookmarkId(null);
      }
    } catch {
      // Parent handler populates errorMessage when available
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
      const indentPx = Math.min(48, depth * 12);
      const clickable = item.pageIndex !== null || hasChildren;
      const isActiveToc = activeToc.activeKey === nodeKey;
      return (
        <div key={nodeKey} className="flex flex-col gap-0.5">
          <div className="flex items-start gap-0.5" style={{ paddingLeft: `${indentPx}px` }}>
            {hasChildren ? (
              <button
                type="button"
                data-toc-toggle={nodeKey}
                aria-expanded={isExpanded}
                aria-label={isExpanded ? 'Thu gọn mục con' : 'Mở rộng mục con'}
                onClick={() => toggleTocKey(nodeKey)}
                className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-md hover:bg-[var(--bg-raised)] md:min-h-7 md:min-w-7"
                style={{ color: 'var(--text-muted)' }}
              >
                {isExpanded ? (
                  <ChevronDown size={13} aria-hidden="true" />
                ) : (
                  <ChevronRight size={13} aria-hidden="true" />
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
              className="flex min-h-12 min-w-0 flex-1 items-start justify-between gap-2 rounded-lg border px-2 py-1.5 text-left text-xs transition-colors hover:border-[var(--border)] hover:bg-[var(--bg-raised)] disabled:opacity-50 md:min-h-8"
              style={{
                background: isActiveToc ? 'var(--active-pill-bg)' : undefined,
                borderColor: isActiveToc ? 'var(--accent)' : 'transparent',
                color: clickable ? 'var(--text-primary)' : 'var(--text-muted)',
              }}
            >
              <span
                className={`min-w-0 flex-1 line-clamp-2 leading-snug ${isActiveToc || (depth === 0 && hasChildren) ? 'font-medium' : ''}`}
              >
                {item.title || 'Mục không tiêu đề'}
              </span>
              {item.pageIndex !== null && (
                <span
                  className="font-mono tabular-nums shrink-0 pt-0.5 text-[11px]"
                  style={{ color: isActiveToc ? 'var(--accent)' : 'var(--text-muted)' }}
                >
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
        className="flex flex-col gap-1.5 rounded-xl border p-2.5 transition-colors"
        style={{
          background: active ? 'var(--active-pill-bg)' : 'var(--bg-recessed)',
          borderColor: active ? 'var(--active-pill-border)' : 'var(--border)',
          boxShadow: active ? 'var(--active-pill-shadow)' : undefined,
        }}
      >
        <button
          type="button"
          onClick={() => leaveReader(() => {
            onSelectBook(book.id);
            setBookshelfExpanded(false);
          })}
          className="flex min-h-12 w-full flex-col justify-center gap-0.5 text-left md:min-h-0"
        >
          <span
            title={book.title}
            className="line-clamp-1 text-xs font-medium"
            style={{ color: 'var(--text-primary)' }}
          >
            {book.title}
          </span>
          <span
            title={authorDisplay}
            className="line-clamp-1 text-[11px]"
            style={{ color: 'var(--text-secondary)' }}
          >
            {authorDisplay}
          </span>
          <span
            className="font-mono tabular-nums text-[11px]"
            style={{ color: 'var(--text-muted)' }}
          >
            {book.pageCount.toLocaleString('vi-VN')} trang · {formatMiB(book.fileSizeBytes)}
          </span>
        </button>

        {active && (
          <div
            className="flex flex-wrap items-center justify-between gap-1.5 border-t pt-1.5"
            style={{ borderColor: 'var(--border)' }}
          >
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={startEditMetadata}
                className="inline-flex min-h-12 items-center gap-1 rounded-md border px-2 text-[11px] font-medium md:min-h-7"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-secondary)',
                }}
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
                  className="inline-flex min-h-12 items-center gap-1 rounded-md border px-2 text-[11px] font-medium md:min-h-7"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <span>Đổi sách ({books.length})</span>
                  <ChevronDown size={12} aria-hidden="true" />
                </button>
              )}
            </div>

            {confirmDeleteId === book.id ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={isDeletingBook}
                  onClick={() => leaveReader(() => void handleConfirmDelete(book.id))}
                  className="inline-flex min-h-12 items-center gap-1 rounded-md border px-2 text-[11px] font-medium md:min-h-7"
                  style={{
                    backgroundColor: 'var(--danger-soft)',
                    borderColor: 'var(--danger)',
                    color: 'var(--danger)',
                  }}
                >
                  <span>{isDeletingBook ? 'Đang xóa...' : 'Xác nhận xóa'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteId(null)}
                  className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-md border px-2 text-[11px] md:min-h-7 md:min-w-0"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border)',
                    color: 'var(--text-muted)',
                  }}
                >
                  Hủy
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDeleteId(book.id)}
                className="inline-flex min-h-12 min-w-12 items-center justify-center gap-1 rounded-md border px-2 text-[11px] font-medium md:min-h-7 md:min-w-0"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-muted)',
                }}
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
      className="reader-toc flex h-full min-h-0 min-w-0 flex-col gap-2 overflow-auto border-r p-2"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border)',
      }}
    >
      {(errorMessage || statusMessage) && (
        <div
          className="rounded-lg border px-2.5 py-1.5 text-xs"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: errorMessage ? 'var(--danger-soft)' : 'var(--bg-recessed)',
            color: errorMessage ? 'var(--danger)' : 'var(--text-secondary)',
          }}
        >
          {errorMessage ?? statusMessage}
        </div>
      )}

      {/* Compact 1-Row Book Header (keeps destructive Delete tucked behind overflow menu) */}
      {books.length === 0 ? (
        <div
          className="rounded-lg border border-dashed p-3 text-xs"
          style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
        >
          Chưa có sách PDF nào. Chọn “Nhập giáo trình PDF” để thêm sách.
        </div>
      ) : onOpenBookshelf && selectedBook ? (() => {
        const bookMenuExpanded = bookMenuOpen || confirmDeleteId === selectedBook.id;
        return (
        <div
          data-library-book-card={selectedBook.id}
          className="flex flex-col gap-1.5 rounded-xl border p-2"
          style={{
            backgroundColor: 'var(--bg-recessed)',
            borderColor: 'var(--border)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5 pl-0.5">
              <span
                title={selectedBook.title}
                className="line-clamp-1 text-xs font-semibold leading-snug"
                style={{ color: 'var(--text-primary)' }}
              >
                {selectedBook.title}
              </span>
              <span
                className="font-mono tabular-nums text-[11px]"
                style={{ color: 'var(--text-muted)' }}
              >
                {selectedBook.pageCount.toLocaleString('vi-VN')} tr. · {formatMiB(selectedBook.fileSizeBytes)}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={onOpenBookshelf}
                data-testid="sidebar-open-shelf-btn"
                className="inline-flex min-h-12 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium whitespace-nowrap md:min-h-8"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <ArrowLeft size={11} aria-hidden="true" />
                <span>Kệ sách ({books.length})</span>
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
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border md:min-h-8 md:min-w-8"
                style={{
                  backgroundColor: bookMenuExpanded ? 'var(--accent-soft)' : 'var(--bg-card)',
                  borderColor: bookMenuExpanded ? 'var(--accent)' : 'var(--border)',
                  color: bookMenuExpanded ? 'var(--accent-on-soft)' : 'var(--text-secondary)',
                }}
              >
                <MoreHorizontal size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {bookMenuExpanded && (
            <div
              role="menu"
              aria-label="Quản lý sách đang đọc"
              className="flex flex-wrap items-center justify-between gap-1.5 border-t pt-1.5"
              style={{ borderColor: 'var(--border)' }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={startEditMetadata}
                className="inline-flex min-h-12 items-center gap-1 rounded-md border px-2.5 text-[11px] font-medium md:min-h-7"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-secondary)',
                }}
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
                    className="inline-flex min-h-12 items-center gap-1 rounded-md border px-2 text-[11px] font-medium md:min-h-7"
                    style={{
                      backgroundColor: 'var(--danger-soft)',
                      borderColor: 'var(--danger)',
                      color: 'var(--danger)',
                    }}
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
                    className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-md border px-2 text-[11px] md:min-h-7 md:min-w-0"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-muted)',
                    }}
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
                  className="inline-flex min-h-12 min-w-12 items-center justify-center gap-1 rounded-md border px-2.5 text-[11px] font-medium md:min-h-7 md:min-w-0"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border)',
                    color: 'var(--danger)',
                  }}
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
              className="inline-flex min-h-12 w-full items-center justify-between rounded-lg border px-2.5 text-[11px] font-medium md:min-h-7"
              style={{
                backgroundColor: 'var(--bg-recessed)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              <span>Thu gọn danh sách ({books.length} sách)</span>
              <ChevronDown size={13} className="rotate-180" aria-hidden="true" />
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
          className="flex flex-col gap-2 rounded-xl border p-2.5"
          style={{
            borderColor: 'var(--border-strong)',
            backgroundColor: 'var(--bg-recessed)',
          }}
        >
          <div className="flex items-center justify-between text-xs font-medium">
            <span>Thông tin trích dẫn sách</span>
            <button
              type="button"
              onClick={dismissMeta}
              aria-label="Đóng biểu mẫu sửa sách"
              className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-md md:min-h-7 md:min-w-7"
              style={{ color: 'var(--text-muted)' }}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          <input
            type="text"
            value={metaTitle}
            onChange={(e) => setMetaTitle(e.target.value)}
            onCompositionStart={() => setComposingState(true)}
            onCompositionEnd={() => setComposingState(false)}
            placeholder="Tên sách"
            aria-label="Tên sách"
            className="min-h-12 rounded-lg border px-2.5 text-xs outline-none md:min-h-8"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-input)',
              color: 'var(--text-primary)',
            }}
          />

          <input
            type="text"
            value={metaAuthors}
            onChange={(e) => setMetaAuthors(e.target.value)}
            onCompositionStart={() => setComposingState(true)}
            onCompositionEnd={() => setComposingState(false)}
            placeholder="Tác giả"
            aria-label="Tác giả"
            className="min-h-12 rounded-lg border px-2.5 text-xs outline-none md:min-h-8"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-input)',
              color: 'var(--text-primary)',
            }}
          />

          <input
            type="text"
            value={metaAliases}
            onChange={(e) => setMetaAliases(e.target.value)}
            onCompositionStart={() => setComposingState(true)}
            onCompositionEnd={() => setComposingState(false)}
            placeholder="Biệt danh trích dẫn (cách nhau dấu phẩy: Millers, Miller 9e)"
            aria-label="Biệt danh trích dẫn"
            className="min-h-12 rounded-lg border px-2.5 text-xs outline-none md:min-h-8"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-input)',
              color: 'var(--text-primary)',
            }}
          />

          <div className="flex items-center justify-between gap-2">
            <label htmlFor="book-offset-input" className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Bù số trang in
            </label>
            <input
              id="book-offset-input"
              type="number"
              value={metaOffset}
              onChange={(e) => setMetaOffset(e.target.value)}
              onCompositionStart={() => setComposingState(true)}
              onCompositionEnd={() => setComposingState(false)}
              className="font-mono tabular-nums min-h-12 w-24 rounded-lg border px-2 text-center text-xs outline-none md:min-h-8"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-input)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              onClick={dismissMeta}
              className="ghost-btn md:h-8"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSavingMeta}
              className="primary-btn md:h-8 md:px-3 md:text-xs"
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
        className="grid grid-cols-3 gap-1 rounded-xl border p-1"
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--bg-recessed)',
        }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'toc'}
          onClick={() => changeTab('toc')}
          className="inline-flex min-h-11 items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-medium transition-colors md:min-h-8"
          style={{
            backgroundColor: activeTab === 'toc' ? 'var(--bg-card)' : 'transparent',
            boxShadow: activeTab === 'toc' ? 'var(--inset-top)' : undefined,
            color: activeTab === 'toc' ? 'var(--text-primary)' : 'var(--text-muted)',
          }}
        >
          <ListTree size={13} aria-hidden="true" />
          <span>Mục lục</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'bookmarks'}
          onClick={() => changeTab('bookmarks')}
          className="inline-flex min-h-11 items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-medium transition-colors md:min-h-8"
          style={{
            backgroundColor: activeTab === 'bookmarks' ? 'var(--bg-card)' : 'transparent',
            boxShadow: activeTab === 'bookmarks' ? 'var(--inset-top)' : undefined,
            color: activeTab === 'bookmarks' ? 'var(--text-primary)' : 'var(--text-muted)',
          }}
        >
          <Bookmark size={13} aria-hidden="true" />
          <span className="tabular-nums">Dấu ({bookmarks.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'highlights'}
          onClick={() => changeTab('highlights')}
          className="inline-flex min-h-11 items-center justify-center gap-1 rounded-lg px-1.5 text-[11px] font-medium transition-colors md:min-h-8"
          style={{
            backgroundColor: activeTab === 'highlights' ? 'var(--bg-card)' : 'transparent',
            boxShadow: activeTab === 'highlights' ? 'var(--inset-top)' : undefined,
            color: activeTab === 'highlights' ? 'var(--text-primary)' : 'var(--text-muted)',
          }}
        >
          <Highlighter size={13} aria-hidden="true" />
          <span className="tabular-nums">Ghi chú ({highlights.length})</span>
        </button>
      </div>

      {/* Tab Panel Body */}
      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        {!selectedBook ? (
          <p className="p-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            Chọn một sách trong tủ sách để xem mục lục, dấu trang và highlight.
          </p>
        ) : activeTab === 'toc' ? (
          tocItems.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5 pb-0.5">
                <div className="relative min-w-0 flex-1">
                  <Search
                    size={12}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--text-muted)' }}
                  />
                  <input
                    type="search"
                    value={tocFilter}
                    onChange={(e) => setTocFilter(e.target.value)}
                    onCompositionStart={() => setComposingState(true)}
                    onCompositionEnd={() => setComposingState(false)}
                    placeholder="Lọc chương..."
                    aria-label="Lọc mục lục"
                    className="min-h-12 w-full rounded-lg border pl-7 pr-2.5 text-xs outline-none md:min-h-8"
                    style={{
                      backgroundColor: 'var(--bg-recessed)',
                      borderColor: 'var(--border-input)',
                      color: 'var(--text-primary)',
                    }}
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
                    className="inline-flex min-h-12 shrink-0 items-center whitespace-nowrap rounded-lg border px-2 text-[11px] font-medium md:min-h-8"
                    style={{
                      backgroundColor: 'var(--bg-recessed)',
                      borderColor: 'var(--border)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {hasAnyExpandedToc ? 'Thu gọn' : 'Mở tất cả'}
                  </button>
                )}
              </div>

              {filteredTocNodes.length > 0 ? (
                <div ref={tocTreeContainerRef} className="flex flex-col gap-0.5">{renderTocTree(filteredTocNodes)}</div>
              ) : (
                <p className="p-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                  Không tìm thấy mục nào khớp "{tocFilter}".
                </p>
              )}
            </div>
          ) : (
            <p className="p-2 text-xs" style={{ color: 'var(--text-muted)' }}>
              Tài liệu này chưa có mục lục nhúng.
            </p>
          )
        ) : activeTab === 'bookmarks' ? (
          bookmarks.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {bookmarks.map((bm) => (
                <div
                  key={bm.id}
                  className="flex flex-col gap-1.5 rounded-lg border p-2"
                  style={{
                    borderColor: 'var(--border)',
                    backgroundColor: 'var(--bg-recessed)',
                  }}
                >
                  {editingBookmarkId === bm.id ? (
                    <form
                      onSubmit={(e) => void handleSaveBookmarkRename(e, bm.id)}
                      className="flex flex-wrap items-center gap-1"
                    >
                      <input
                        type="text"
                        value={editingBookmarkLabel}
                        onChange={(e) => setEditingBookmarkLabel(e.target.value)}
                        onCompositionStart={() => setComposingState(true)}
                        onCompositionEnd={() => setComposingState(false)}
                        aria-label="Sửa nhãn dấu trang"
                        className="min-h-12 min-w-0 flex-1 rounded border px-2 text-xs outline-none md:min-h-7"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          borderColor: 'var(--border-input)',
                          color: 'var(--text-primary)',
                        }}
                      />
                      <button
                        type="submit"
                        aria-label="Lưu nhãn dấu trang"
                        className="inline-flex min-h-12 min-w-12 items-center justify-center rounded border md:min-h-7 md:min-w-7"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          borderColor: 'var(--accent)',
                          color: 'var(--accent-on-soft)',
                        }}
                      >
                        <Check size={13} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => dismissBookmark()}
                        aria-label="Hủy đổi tên dấu trang"
                        className="inline-flex min-h-12 min-w-12 items-center justify-center rounded border px-2 text-[11px] md:min-h-7 md:min-w-0"
                        style={{
                          backgroundColor: 'var(--bg-card)',
                          borderColor: 'var(--border)',
                          color: 'var(--text-muted)',
                        }}
                      >
                        Hủy
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onJumpToPage(bm.pageIndex)}
                        className="min-h-12 min-w-0 flex-1 text-left text-xs font-medium md:min-h-7"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {bm.label}
                      </button>
                      <span
                        className="font-mono tabular-nums shrink-0 text-[11px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        tr. {bm.pageIndex + 1}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      disabled={editingBookmarkId === bm.id}
                      onClick={() => dismissBookmark(() => {
                        setEditingBookmarkId(bm.id);
                        setEditingBookmarkLabel(bm.label);
                      })}
                      className="inline-flex min-h-12 items-center gap-1 rounded px-2 text-[11px] md:min-h-6"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      <Pencil size={11} aria-hidden="true" />
                      <span>Đổi tên</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (editingBookmarkId === bm.id) guardBookmark(() => void handleDeleteBookmarkClick(bm.id));
                        else void handleDeleteBookmarkClick(bm.id);
                      }}
                      className="inline-flex min-h-12 min-w-12 items-center justify-center gap-1 rounded px-2 text-[11px] md:min-h-6 md:min-w-0"
                      style={{ color: 'var(--danger)' }}
                    >
                      <Trash2 size={11} aria-hidden="true" />
                      <span>Xóa</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="p-2 text-xs" style={{ color: 'var(--text-muted)' }}>
              Chưa có dấu trang nào trong sách này.
            </p>
          )
        ) : highlights.length > 0 ? (
          <div className="flex flex-col gap-2">
            {highlights.map((hl) => {
              const colorMeta = resolveHighlightColorOption(hl.colorKey);
              const isSelected = hl.id === activeHighlightId;
              const linkedCardCount = highlightCardCounts?.[hl.id] ?? 0;
              return (
                <article
                  key={hl.id}
                  data-highlight-card={hl.id}
                  className="flex w-full flex-col gap-1.5 rounded-lg border p-2.5 text-left transition-colors"
                  style={{
                    backgroundColor: isSelected ? 'var(--bg-raised)' : 'var(--bg-recessed)',
                    borderColor: isSelected ? colorMeta.swatchVar : 'var(--border)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onJumpToPage(hl.pageIndex, hl.id)}
                    className="flex w-full flex-col gap-1.5 text-left"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: colorMeta.swatchVar }}
                          aria-hidden="true"
                        />
                        <span style={{ color: 'var(--text-secondary)' }}>{colorMeta.label}</span>
                      </span>
                      <span
                        className="font-mono tabular-nums text-[11px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        tr. {hl.pageIndex + 1}
                      </span>
                    </div>

                    <p
                      className="reading-copy line-clamp-2 text-xs"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {hl.quotedText}
                    </p>

                    {hl.noteText && (
                      <p
                        className="line-clamp-2 border-l-2 pl-2 text-[11px]"
                        style={{
                          borderColor: colorMeta.swatchVar,
                          color: 'var(--text-secondary)',
                        }}
                      >
                        {hl.noteText}
                      </p>
                    )}

                    {hl.termTags.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {hl.termTags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: 'var(--accent-soft)',
                              color: 'var(--accent-on-soft)',
                            }}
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
                          className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: 'var(--ok-soft)',
                            color: 'var(--ok)',
                          }}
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
                          className="secondary-btn min-h-12 px-2.5 text-xs md:min-h-7"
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
          <p className="p-2 text-xs" style={{ color: 'var(--text-muted)' }}>
            Kéo chọn văn bản trên trang PDF để tạo highlight 5 màu và ghi chú lề.
          </p>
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
