import { useBackLayer } from '../../lib/backStack';
import { useModal } from '../../lib/useModal';
import { useConfirm, useDraftBack } from '../../components/ConfirmDialog';
import { Radio, RadioGroup } from '../../components/RadioGroup';
import { bookEditions } from '../../lib/bookEditions';
import { desktopHost, useViewportWidth } from '../../lib/layout';
import {
  ArrowRight,
  ArrowUpDown,
  BookOpen,
  FilePlus2,
  Highlighter,
  MoreVertical,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { buildPdfCoverUrl } from '../../lib/protocol';
import { formatBytesVi } from '../../lib/restoreErrors';
import { busyButtonProps, useBusyAction, useDelayedBusy } from '../../lib/useDelayedBusy';
import { InlineStatus } from '../../components/InlineStatus';
import type { LibraryBook, UpdateBookMetadataInput } from '../../lib/tauriApi';

export type ShelfReturn = { source: 'import'; bookId: string } | {
  source: 'cover';
  bookId: string;
  query: string;
  scrollTop: number;
  shelfWidth: number;
  shelfHeight: number;
};

export interface LibraryBookshelfProps {
  returnTo: ShelfReturn | null;
  books: readonly LibraryBook[];
  platform: string;
  isLoading: boolean;
  isImporting: boolean;
  statusMessage: string | null;
  errorMessage: string | null;
  importBanner: ReactNode;
  onOpenBook: (point: ShelfReturn) => void;
  onImportPdf: () => void;
  onUpdateBookMetadata: (
    bookId: string,
    input: UpdateBookMetadataInput,
  ) => Promise<boolean | void>;
  onDeleteBook: (bookId: string) => Promise<boolean | void>;
}

type ShelfFilter = 'all' | 'reading' | 'highlights';
type ShelfSort = 'recent' | 'az';

function foldBookSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

function shortAuthorSurname(authors: string): string {
  const first = authors.split(/[,·;]/)[0]?.trim() ?? '';
  if (!first) return '';
  const parts = first.split(/\s+/);
  return parts.length >= 2 ? parts[parts.length - 1] : first;
}

function shortBookLabel(book: LibraryBook): string {
  const alias = book.citationAliases[0]?.trim();
  if (alias) return alias;
  return shortAuthorSurname(book.authors) || book.title;
}

function readProgressOf(book: LibraryBook): {
  hasReadPage: boolean;
  currentPageNum: number;
  progressPct: number;
} {
  const hasReadPage =
    typeof book.lastReadPageIndex === 'number' && Number.isFinite(book.lastReadPageIndex);
  const currentPageNum = hasReadPage
    ? Math.min(book.pageCount, Math.max(1, book.lastReadPageIndex! + 1))
    : 0;
  const progressPct = hasReadPage
    ? Math.min(100, Math.max(1, Math.round((currentPageNum / Math.max(1, book.pageCount)) * 100)))
    : 0;
  return { hasReadPage, currentPageNum, progressPct };
}

export function LibraryBookshelf({
  returnTo,
  books,
  isLoading,
  isImporting,
  statusMessage,
  errorMessage,
  importBanner,
  onOpenBook,
  onImportPdf,
  onUpdateBookMetadata,
  onDeleteBook,
}: LibraryBookshelfProps) {
  const composingRef = useRef<boolean>(false);
  const [searchQuery, setSearchQuery] = useState(returnTo?.source === 'cover' ? returnTo.query : '');
  const [shelfFilter, setShelfFilter] = useState<ShelfFilter>('all');
  const [shelfSort, setShelfSort] = useState<ShelfSort>('recent');
  const [popoverFlipUp, setPopoverFlipUp] = useState(false);
  const [popoverAlignLeft, setPopoverAlignLeft] = useState(false);

  const viewportWidth = useViewportWidth();
  const useActionSheet = !desktopHost() && viewportWidth < 768;

  const shelfRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLButtonElement>(null);
  const returnButtonRef = useRef<HTMLButtonElement>(null);
  const restoredReturn = useRef<ShelfReturn | null>(null);

  // Khôi phục ngay lúc trở về, không chờ bìa tải hoặc giành lại tiêu điểm sau khi lọc.
  useLayoutEffect(() => {
    const shelf = shelfRef.current;
    if (!returnTo || !shelf || restoredReturn.current === returnTo) return;
    restoredReturn.current = returnTo;
    const button = returnButtonRef.current;
    if (button && returnTo.source === 'cover') shelf.scrollTop = returnTo.scrollTop;
    if (document.activeElement !== document.body) return;
    if (returnTo.source === 'import') {
      const open = shelf.parentElement!.querySelector<HTMLButtonElement>('[data-open-imported-book]:enabled');
      if (open?.dataset.openImportedBook === returnTo.bookId) {
        open.focus();
        return;
      }
      (button ?? searchRef.current ?? importRef.current)?.focus();
      return;
    }
    if (!button) {
      (searchRef.current ?? importRef.current)?.focus();
      return;
    }
    button.focus({ preventScroll: true });
    const height = shelf.clientHeight;
    if (!height) return;
    const tile = button.getBoundingClientRect();
    const shelfTop = shelf.getBoundingClientRect().top + shelf.clientTop;
    const resized = shelf.clientWidth !== returnTo.shelfWidth || height !== returnTo.shelfHeight;
    if (!resized && tile.bottom > shelfTop && tile.top < shelfTop + height) return;

    // Sau khi đổi khổ, vài pixel ở mép không đủ để thấy tiêu điểm.
    // Chừa chỗ cho viền focus; nếu bìa quá cao, hiện từ đầu nút.
    const inset = Math.min(8, height / 4);
    const top = shelfTop + inset;
    const bottom = shelfTop + height - inset;
    if (tile.top < top || tile.height > bottom - top) {
      shelf.scrollTop += tile.top - top;
    } else if (tile.bottom > bottom) {
      shelf.scrollTop += tile.bottom - bottom;
    }
  }, [returnTo]);

  const [failedCovers, setFailedCovers] = useState<Record<string, boolean>>({});

  const [editingBookId, setEditingBookId] = useState<string | null>(null);
  const editTrigger = useRef<HTMLButtonElement>(null);
  const metaSaveRef = useRef<{ edited: boolean } | null>(null);
  const [metaTitle, setMetaTitle] = useState<string>('');
  const [metaAuthors, setMetaAuthors] = useState<string>('');
  const [metaAliases, setMetaAliases] = useState<string>('');
  const [metaOffset, setMetaOffset] = useState<string>('0');

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [openMenuBookId, setOpenMenuBookId] = useState<string | null>(null);
  const confirm = useConfirm();
  const shelfAction = useBusyAction<string>({ resetImmediate: Boolean(errorMessage) });
  const isSavingMeta = shelfAction.activeKey === 'saveMeta';
  const deletingBookId = shelfAction.activeKey?.startsWith('delete:')
    ? shelfAction.activeKey.slice('delete:'.length)
    : null;
  const isDeletingBook = deletingBookId !== null;
  const showImportBusy = useDelayedBusy(isImporting, { resetImmediate: Boolean(errorMessage) });

  const readingBooks = useMemo(
    () => books
      .filter((b) => typeof b.lastReadPageIndex === 'number' && Number.isFinite(b.lastReadPageIndex))
      .sort((a, b) => (b.lastOpenedMs ?? 0) - (a.lastOpenedMs ?? 0)),
    [books],
  );
  const readingCount = readingBooks.length;
  const highlightBooksCount = useMemo(
    () => books.filter((b) => (b.highlightCount ?? 0) > 0).length,
    [books],
  );
  const mostRecentBookId = readingBooks[0]?.id ?? null;

  const filteredBooks = useMemo(() => {
    const q = foldBookSearch(searchQuery.trim());
    let list = books.filter((b) => {
      if (shelfFilter === 'reading' && !(typeof b.lastReadPageIndex === 'number' && Number.isFinite(b.lastReadPageIndex))) {
        return false;
      }
      if (shelfFilter === 'highlights' && !(b.highlightCount && b.highlightCount > 0)) {
        return false;
      }
      if (!q) return true;
      const haystack = foldBookSearch(
        [b.title, b.authors, b.citationAliases.join(' ')].join(' '),
      );
      return haystack.includes(q);
    });
    if (shelfSort === 'az') {
      list = [...list].sort((a, b) => a.title.localeCompare(b.title, 'vi'));
    }
    return list;
  }, [books, searchQuery, shelfFilter, shelfSort]);

  const menuBookId = openMenuBookId ?? confirmDeleteId;
  const activeMenuBook = useMemo(
    () => filteredBooks.find((book) => book.id === menuBookId) ?? null,
    [filteredBooks, menuBookId],
  );
  const activeMenuBookId = activeMenuBook?.id ?? null;

  useEffect(() => {
    if (books.length < 2 && shelfFilter !== 'all') {
      setShelfFilter('all');
    }
  }, [books.length, shelfFilter]);

  useEffect(() => {
    if (menuBookId && !activeMenuBookId) {
      setOpenMenuBookId(null);
      setConfirmDeleteId(null);
    }
  }, [menuBookId, activeMenuBookId]);

  const isSheetOpen = Boolean(activeMenuBook && useActionSheet);
  const isDeletingBookRef = useRef(isDeletingBook);
  isDeletingBookRef.current = isDeletingBook;

  const handleSheetBack = useCallback(() => {
    if (!isDeletingBookRef.current) {
      setOpenMenuBookId(null);
      setConfirmDeleteId(null);
    }
  }, []);

  const sheetDialogRef = useModal(isSheetOpen, handleSheetBack);

  useBackLayer(Boolean(activeMenuBookId && !useActionSheet), () => {
    if (!isDeletingBook) {
      setOpenMenuBookId(null);
      setConfirmDeleteId(null);
      shelfRef.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"][aria-expanded="true"]')?.focus();
    }
    return 'handled';
  });

  const editing = books.find((book) => book.id === editingBookId);
  const closeMetadata = () => {
    metaSaveRef.current = null;
    composingRef.current = false;
    setEditingBookId(null);
    // Mục “Sửa thông tin” đã bị gỡ cùng menu, nút tùy chọn vẫn thuộc đúng cuốn.
    (editTrigger.current ?? searchRef.current)?.focus({ preventScroll: true });
  };
  const metadataDirty = !!editing && (
    metaTitle !== editing.title || metaAuthors !== editing.authors ||
    metaAliases !== editing.citationAliases.join(', ') || metaOffset !== String(editing.pageLabelOffset)
  );
  const deletingEditedBook = !!editing && deletingBookId === editing.id;
  const dismissMetadata = useDraftBack(!!editing, metadataDirty, closeMetadata, isSavingMeta || deletingEditedBook);

  useEffect(() => {
    if (!activeMenuBookId || useActionSheet) {
      return;
    }
    const handleOutsidePointerDown = (event: PointerEvent) => {
      if (isDeletingBook) return;
      const target = event.target as Node | null;
      if (target instanceof Element && target.closest('dialog.ash-confirm')) return;
      const activeCard = shelfRef.current?.querySelector(`[data-library-book-card="${activeMenuBookId}"]`);
      if (target && activeCard?.contains(target)) {
        return;
      }
      setOpenMenuBookId(null);
      setConfirmDeleteId(null);
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
  }, [activeMenuBookId, useActionSheet, isDeletingBook]);

  const totalPages = useMemo(
    () => books.reduce((sum, b) => sum + b.pageCount, 0),
    [books],
  );

  const editions = useMemo(() => bookEditions(books), [books]);

  const openBookFromShelf = (bookId: string) => {
    const shelf = shelfRef.current;
    if (!shelf) return;
    setOpenMenuBookId(null);
    setConfirmDeleteId(null);
    onOpenBook({
      source: 'cover',
      bookId,
      query: searchQuery,
      scrollTop: shelf.scrollTop,
      shelfWidth: shelf.clientWidth,
      shelfHeight: shelf.clientHeight,
    });
  };

  const toggleBookMenu = (bookId: string, trigger: HTMLButtonElement) => {
    if (activeMenuBookId === bookId) {
      setConfirmDeleteId(null);
      setOpenMenuBookId(null);
      return;
    }
    const shelf = shelfRef.current;
    if (shelf && !useActionSheet) {
      const shelfRect = shelf.getBoundingClientRect();
      const btnRect = trigger.getBoundingClientRect();
      setPopoverFlipUp(shelfRect.height > 0 && shelfRect.bottom - btnRect.bottom < 168);
      setPopoverAlignLeft(shelfRect.width > 0 && btnRect.right - shelfRect.left < 216);
    } else {
      setPopoverFlipUp(false);
      setPopoverAlignLeft(false);
    }
    setConfirmDeleteId(null);
    setOpenMenuBookId(bookId);
  };

  const startEdit = async (book: LibraryBook) => {
    if (editingBookId !== book.id && metadataDirty) {
      const accepted = await confirm({
        title: 'Bỏ thay đổi chưa lưu?',
        message: 'Nếu chuyển sang sửa sách khác, bạn sẽ mất thông tin vừa sửa.',
        accept: 'Bỏ thay đổi',
        cancel: 'Ở lại',
      });
      if (!accepted) return;
    }
    setOpenMenuBookId(null);
    setConfirmDeleteId(null);
    if (editingBookId === book.id) return;
    metaSaveRef.current = null;
    setEditingBookId(book.id);
    setMetaTitle(book.title);
    setMetaAuthors(book.authors);
    setMetaAliases(book.citationAliases.join(', '));
    setMetaOffset(String(book.pageLabelOffset));
  };

  const handleSaveMetadata = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingBookId || composingRef.current || shelfAction.isBusy() || deletingEditedBook) {
      return;
    }
    const targetBook = books.find((b) => b.id === editingBookId);
    if (!targetBook) {
      return;
    }
    const parsedAliases = metaAliases
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const parsedOffset = Number.parseInt(metaOffset, 10);
    const save = { edited: false };
    metaSaveRef.current = save;
    await shelfAction.run('saveMeta', async () => {
      try {
        const ok = await onUpdateBookMetadata(targetBook.id, {
          title: metaTitle.trim() || targetBook.title,
          authors: metaAuthors.trim(),
          citationAliases: parsedAliases,
          pageLabelOffset: Number.isFinite(parsedOffset) ? parsedOffset : 0,
        });
        if (ok === false) {
          shelfAction.resetVisual();
        } else if (metaSaveRef.current === save && !save.edited) {
          closeMetadata();
        }
      } finally {
        if (metaSaveRef.current === save) {
          metaSaveRef.current = null;
        }
      }
    });
  };

  const handleConfirmDelete = async (bookId: string) => {
    if (shelfAction.isBusy()) {
      return;
    }
    if (editingBookId === bookId && metadataDirty) {
      const accepted = await confirm({
        title: 'Xóa sách và bỏ thay đổi chưa lưu?',
        message: 'Nếu xóa sách, bạn sẽ mất thông tin vừa sửa.',
        accept: 'Xóa sách',
        cancel: 'Ở lại',
      });
      if (!accepted) return;
    }
    await shelfAction.run(`delete:${bookId}`, async () => {
      const ok = await onDeleteBook(bookId);
      if (ok === false) {
        shelfAction.resetVisual();
      } else {
        setEditingBookId((current) => (current === bookId ? null : current));
        setConfirmDeleteId(null);
        setOpenMenuBookId(null);
      }
    });
  };

  const showToolbar = !isLoading && books.length > 0 && (books.length >= 2 || searchQuery.length > 0);
  const showResumeDesk =
    !isLoading &&
    readingBooks.length > 0 &&
    !searchQuery.trim() &&
    shelfFilter === 'all';

  const primaryReadingBook = showResumeDesk ? readingBooks[0] : null;
  const peerReadingBooks = showResumeDesk ? readingBooks.slice(1, 3) : [];

  const renderMenuActions = (book: LibraryBook, accessibleTitle: string, isSheet: boolean) => (
    <>
      {isSheet && (
        <button
          type="button"
          role="menuitem"
          data-initial-focus=""
          onClick={() => openBookFromShelf(book.id)}
          className="ash-btn shelf-sheet-primary min-h-touch w-full text-label"
          data-variant="primary"
        >
          <BookOpen size={16} aria-hidden="true" />
          <span>
            {readProgressOf(book).hasReadPage
              ? `Đọc tiếp trang ${readProgressOf(book).currentPageNum.toLocaleString('vi-VN')}`
              : 'Mở giáo trình'}
          </span>
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        disabled={isDeletingBook || isSavingMeta}
        onClick={() => void startEdit(book)}
        aria-label={`Sửa thông tin ${accessibleTitle}`}
        className="ash-btn shelf-menu-item shelf-text-primary min-h-touch w-full px-2.5 text-label"
        data-variant={isSheet ? 'secondary' : 'ghost'}
        data-size={isSheet ? 'md' : 'sm'}
      >
        <Pencil size={16} aria-hidden="true" />
        <span>Sửa thông tin</span>
      </button>

      {confirmDeleteId === book.id ? (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <button
            type="button"
            role="menuitem"
            data-library-confirm-delete
            {...shelfAction.buttonProps(`delete:${book.id}`)}
            onClick={() => void handleConfirmDelete(book.id)}
            className="ash-btn min-h-touch flex-1 px-2.5 text-label"
            data-variant="danger"
            data-size={isSheet ? 'md' : 'sm'}
          >
            <span className="ash-btn-label-lock" data-reserve="Xác nhận xóa">
              <span>{isDeletingBook ? 'Đang xóa...' : 'Xác nhận xóa'}</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setConfirmDeleteId(null);
              setOpenMenuBookId(null);
            }}
            className="ash-btn min-h-touch min-w-12 px-3 text-label"
            data-variant="secondary"
            data-size={isSheet ? 'md' : 'sm'}
          >
            Hủy
          </button>
        </div>
      ) : (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            setConfirmDeleteId(book.id);
            setOpenMenuBookId(null);
          }}
          aria-label={`Xóa sách ${accessibleTitle}`}
          className="ash-btn shelf-menu-item shelf-menu-danger min-h-touch w-full px-2.5 text-label"
          data-variant="ghost"
          data-size={isSheet ? 'md' : 'sm'}
        >
          <Trash2 size={16} aria-hidden="true" />
          <span>Xóa sách</span>
        </button>
      )}
    </>
  );

  const activeMenuEdition = activeMenuBook ? editions.get(activeMenuBook.id) : undefined;
  const activeMenuAccessibleTitle = activeMenuBook
    ? activeMenuEdition
      ? `${activeMenuBook.title} · ${activeMenuEdition}`
      : activeMenuBook.title
    : '';

  return (
    <>
      {/* Hiện ở dưới vùng cuộn để không đẩy sách; đứng trước trong DOM để Tab và TalkBack tới được trước lưới. */}
      <div className="shelf-notices order-1 mx-auto w-full max-w-6xl">
        <InlineStatus
          busy={isImporting}
          busyLabel="Đang nhập giáo trình PDF…"
          progress
          progressLabel="Tiến trình nhập giáo trình PDF"
          resetImmediate={Boolean(errorMessage)}
          testId="library-import-progress"
        />
        {importBanner}
        {(errorMessage || statusMessage) && (
          <div
            role={errorMessage ? 'alert' : 'status'}
            data-error={errorMessage ? 'true' : undefined}
            className="shelf-status-banner flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-label"
          >
            <span className="min-w-0 flex-1">{errorMessage ?? statusMessage}</span>
          </div>
        )}
      </div>

      <div
        ref={shelfRef}
        data-testid="library-bookshelf"
        className="library-shelf mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col gap-5 overflow-y-auto p-4 pb-28 md:p-6 md:pb-8"
      >
        {/* Swiss Editorial Header + Unified Toolbar */}
        <div className="shelf-topbar flex flex-col gap-3">
          <div className="shelf-header-row flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1 className="shelf-heading shelf-text-primary m-0 text-headline font-semibold tracking-tight">
                {books.length > 0 || isLoading ? 'Tủ sách của bạn' : 'Tủ sách PDF'}
              </h1>
              <span className="shelf-text-muted num text-label">
                {isLoading && books.length === 0
                  ? 'Đang đọc danh mục giáo trình ngoại tuyến…'
                  : books.length > 0
                    ? `${books.length} cuốn · ${totalPages.toLocaleString('vi-VN')} trang`
                    : 'Giáo trình gây mê hồi sức ngoại tuyến'}
              </span>
            </div>

            {books.length > 0 && (
              <button
                ref={importRef}
                type="button"
                data-testid="bookshelf-import-btn"
                disabled={isImporting}
                {...busyButtonProps(showImportBusy)}
                onClick={onImportPdf}
                className="ash-btn shelf-import-btn min-h-touch px-4 text-label"
                data-variant={primaryReadingBook ? 'secondary' : 'primary'}
              >
                <FilePlus2 size={16} aria-hidden="true" />
                <span className="ash-btn-label-lock" data-reserve="Nhập giáo trình PDF">
                  <span>{isImporting ? 'Đang nhập...' : 'Nhập giáo trình PDF'}</span>
                </span>
              </button>
            )}
          </div>

          {showToolbar && (
            <div className="shelf-toolbar-row flex flex-wrap items-center gap-2">
              <div className="shelf-search-wrap relative flex min-w-0 max-w-full items-center">
                <label className="shelf-search-field relative flex min-w-0 max-w-full flex-1 items-center md:min-w-60">
                  <Search
                    size={16}
                    aria-hidden="true"
                    className="shelf-search-icon shelf-text-muted pointer-events-none"
                  />
                  <input
                    ref={searchRef}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm tên sách, tác giả..."
                    aria-label="Tìm sách trong tủ sách"
                    data-has-clear={searchQuery.length > 0 ? 'true' : undefined}
                    className="field-input shelf-search-input min-h-touch text-label"
                  />
                </label>
                {searchQuery.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      searchRef.current?.focus();
                    }}
                    aria-label="Xóa từ khóa tìm kiếm"
                    className="ash-btn shelf-search-clear min-h-touch min-w-12"
                    data-variant="ghost"
                    data-size="icon"
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </div>

              {(readingCount > 0 || highlightBooksCount > 0 || shelfFilter !== 'all') && (
                <RadioGroup
                  className="ash-seg-group shelf-filter-group"
                  aria-label="Lọc giáo trình"
                >
                  <Radio
                    checked={shelfFilter === 'all'}
                    onClick={() => setShelfFilter('all')}
                    className="ash-seg shelf-filter-opt min-h-touch num"
                  >
                    Tất cả
                  </Radio>
                  <Radio
                    checked={shelfFilter === 'reading'}
                    onClick={() => setShelfFilter('reading')}
                    className="ash-seg shelf-filter-opt min-h-touch num"
                  >
                    {readingCount > 0 ? `Đang đọc (${readingCount})` : 'Đang đọc'}
                  </Radio>
                  <Radio
                    checked={shelfFilter === 'highlights'}
                    onClick={() => setShelfFilter('highlights')}
                    className="ash-seg shelf-filter-opt min-h-touch num"
                  >
                    {highlightBooksCount > 0 ? `Ghi chú (${highlightBooksCount})` : 'Ghi chú'}
                  </Radio>
                </RadioGroup>
              )}

              <button
                type="button"
                data-testid="bookshelf-sort-btn"
                onClick={() => setShelfSort((cur) => (cur === 'recent' ? 'az' : 'recent'))}
                aria-label={`Sắp xếp: ${shelfSort === 'recent' ? 'Gần nhất' : 'A–Z'}`}
                className="ash-btn shelf-sort-btn min-h-touch text-label"
                data-variant="secondary"
              >
                <ArrowUpDown size={16} aria-hidden="true" />
                <span>{shelfSort === 'recent' ? 'Gần nhất' : 'A–Z'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Inline Book Metadata Editor */}
        {editing && (
          <form
            inert={deletingEditedBook}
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
            className="shelf-meta-form flex flex-col gap-3 rounded-xl border p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="shelf-text-primary text-label font-semibold">
                Cập nhật thông tin sách & nhãn trích dẫn
              </span>
              <button
                type="button"
                onClick={dismissMetadata}
                aria-label="Đóng biểu mẫu sửa sách"
                className="ash-btn min-h-touch min-w-12"
                data-variant="ghost"
                data-size="icon"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <label className="flex flex-col gap-1 text-label">
                <span className="shelf-text-secondary">Tên sách</span>
                <input
                  type="text"
                  value={metaTitle}
                  onChange={(e) => setMetaTitle(e.target.value)}
                  aria-label="Tên sách"
                  className="field-input min-h-touch"
                />
              </label>
              <label className="flex flex-col gap-1 text-label">
                <span className="shelf-text-secondary">Tác giả</span>
                <input
                  type="text"
                  value={metaAuthors}
                  onChange={(e) => setMetaAuthors(e.target.value)}
                  aria-label="Tác giả"
                  className="field-input min-h-touch"
                />
              </label>
              <label className="flex flex-col gap-1 text-label">
                <span className="shelf-text-secondary">Biệt danh trích dẫn (cách dấu phẩy)</span>
                <input
                  type="text"
                  value={metaAliases}
                  onChange={(e) => setMetaAliases(e.target.value)}
                  aria-label="Biệt danh trích dẫn"
                  className="field-input min-h-touch"
                />
              </label>
              <label className="flex flex-col gap-1 text-label">
                <span className="shelf-text-secondary">Bù số trang in</span>
                <input
                  type="number"
                  value={metaOffset}
                  onChange={(e) => setMetaOffset(e.target.value)}
                  aria-label="Bù số trang in"
                  className="field-input num min-h-touch"
                />
              </label>
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={dismissMetadata}
                className="ash-btn min-h-touch"
                data-variant="ghost"
                data-size="sm"
              >
                Hủy
              </button>
              <button
                type="submit"
                {...shelfAction.buttonProps('saveMeta')}
                className="ash-btn min-h-touch text-label"
                data-variant="primary"
                data-size="sm"
              >
                <span className="ash-btn-label-lock" data-reserve="Lưu thông tin">
                  <span>{isSavingMeta ? 'Đang lưu...' : 'Lưu thông tin'}</span>
                </span>
              </button>
            </div>
          </form>
        )}

        {/* 1-Tap Continue Reading Desk (only when at least 1 book has real reading progress) */}
        {primaryReadingBook && (() => {
          const primaryProgress = readProgressOf(primaryReadingBook);
          const primaryCoverFailed = Boolean(failedCovers[primaryReadingBook.id]);
          return (
            <section
              aria-label="Đang đọc gần nhất"
              data-testid="bookshelf-resume-desk"
              className="shelf-resume-desk"
            >
              <div className="shelf-resume-main">
                <div className="shelf-resume-thumb">
                  <div className="book-cover-frame">
                    {!primaryCoverFailed ? (
                      <img
                        src={buildPdfCoverUrl(primaryReadingBook.id)}
                        alt=""
                        aria-hidden="true"
                        loading="lazy"
                        className="h-full w-full object-cover object-top"
                        onError={() =>
                          setFailedCovers((prev) => ({
                            ...prev,
                            [primaryReadingBook.id]: true,
                          }))
                        }
                      />
                    ) : (
                      <div className="book-cover-fallback shelf-resume-thumb-fallback">
                        <BookOpen size={16} className="shelf-text-accent" aria-hidden="true" />
                      </div>
                    )}
                  </div>
                </div>

                <div className="shelf-resume-info min-w-0">
                  <div className="shelf-resume-title shelf-text-primary text-body font-semibold">
                    {primaryReadingBook.title}
                  </div>
                  <div className="shelf-resume-meta shelf-text-secondary num text-label">
                    {primaryReadingBook.authors && (
                      <>
                        <span className="shelf-text-muted truncate">
                          {primaryReadingBook.authors}
                        </span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span>
                      Tr. {primaryProgress.currentPageNum.toLocaleString('vi-VN')} /{' '}
                      {primaryReadingBook.pageCount.toLocaleString('vi-VN')} ({primaryProgress.progressPct}%)
                    </span>
                    {Boolean(primaryReadingBook.highlightCount) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="shelf-note-inline shelf-text-muted">
                          <Highlighter size={12} aria-hidden="true" />
                          <span>{primaryReadingBook.highlightCount} ghi chú</span>
                        </span>
                      </>
                    )}
                  </div>
                  <progress
                    className="book-cover-groove shelf-resume-progress"
                    data-recent="true"
                    value={primaryProgress.progressPct}
                    max={100}
                    aria-label="Tiến độ đọc cuốn gần nhất"
                  />
                </div>

                <button
                  type="button"
                  data-testid="bookshelf-resume-primary-btn"
                  onClick={() => openBookFromShelf(primaryReadingBook.id)}
                  className="ash-btn shelf-resume-cta min-h-touch text-label"
                  data-variant="primary"
                >
                  <span>Đọc tiếp tr. {primaryProgress.currentPageNum.toLocaleString('vi-VN')}</span>
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>

              {peerReadingBooks.length > 0 && (
                <div className="shelf-resume-peers" aria-label="Sách đang mở song song">
                  <span className="shelf-resume-peers-label shelf-text-muted text-label">
                    Đang mở cùng
                  </span>
                  <div className="shelf-resume-peers-list">
                    {peerReadingBooks.map((peer) => {
                      const peerProg = readProgressOf(peer);
                      return (
                        <button
                          key={peer.id}
                          type="button"
                          onClick={() => openBookFromShelf(peer.id)}
                          className="ash-btn shelf-resume-peer-btn min-h-touch text-label"
                          data-variant="ghost"
                        >
                          <span className="shelf-resume-peer-name shelf-text-primary">
                            {shortBookLabel(peer)}
                          </span>
                          <span className="shelf-text-muted num">
                            Tr. {peerProg.currentPageNum.toLocaleString('vi-VN')} · {peerProg.progressPct}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          );
        })()}

        {/* Gallery Body */}
        {isLoading && books.length === 0 ? (
          <div className="flex flex-col gap-4">
            <InlineStatus
              busy={true}
              busyLabel="Đang tải tủ sách PDF…"
              testId="library-shelf-loading"
            />
            <div className="bookshelf-grid" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5].map((idx) => (
                <div key={idx} className="shelf-skeleton-card">
                  <div className="shelf-skeleton-cover" />
                  <div className="shelf-skeleton-line" />
                  <div className="shelf-skeleton-line-short" />
                </div>
              ))}
            </div>
          </div>
        ) : books.length === 0 ? (
          <div
            data-strong="true"
            className="shelf-empty-card flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-10 text-center"
          >
            <BookOpen size={20} className="shelf-text-muted" aria-hidden="true" />
            <div className="flex flex-col gap-1">
              <p className="shelf-text-primary m-0 text-body font-medium">
                Tủ sách chưa có giáo trình PDF nào
              </p>
              <p className="shelf-text-muted m-0 text-label">
                Thêm giáo trình để đọc, đánh dấu đoạn quan trọng và tạo thẻ ghi nhớ
              </p>
            </div>
            <button
              ref={importRef}
              type="button"
              disabled={isImporting}
              {...busyButtonProps(showImportBusy)}
              onClick={onImportPdf}
              className="ash-btn min-h-touch px-4"
              data-variant="primary"
            >
              <span className="ash-btn-label-lock" data-reserve="Nhập giáo trình PDF">
                <span>{isImporting ? 'Đang thêm sách...' : 'Nhập giáo trình PDF'}</span>
              </span>
            </button>
          </div>
        ) : filteredBooks.length === 0 ? (
          <div className="shelf-empty-card rounded-xl border p-8 text-center text-label">
            <p className="m-0" role="status">
              {searchQuery.trim()
                ? `Không tìm thấy sách nào khớp "${searchQuery}".`
                : shelfFilter === 'reading'
                  ? 'Chưa có giáo trình nào đang đọc dở.'
                  : 'Chưa có giáo trình nào có ghi chú lề.'}
            </p>
            <button
              type="button"
              className="ash-btn mt-3 min-h-touch px-4"
              data-variant="secondary"
              onClick={() => {
                setSearchQuery('');
                setShelfFilter('all');
                searchRef.current?.focus();
              }}
            >
              {searchQuery.trim() ? 'Xóa từ khóa' : 'Xem tất cả'}
            </button>
          </div>
        ) : (
          <div className="bookshelf-grid" data-layout="museum" data-count={filteredBooks.length}>
            {filteredBooks.map((book) => {
              const edition = editions.get(book.id);
              const accessibleTitle = edition ? `${book.title} · ${edition}` : book.title;
              const { hasReadPage, currentPageNum, progressPct } = readProgressOf(book);
              const isRecentActive = book.id === mostRecentBookId;
              const isMenuOpen = activeMenuBookId === book.id;
              const coverFailed = Boolean(failedCovers[book.id]);
              const pageLabel = hasReadPage ? `Tr. ${currentPageNum.toLocaleString('vi-VN')}` : '';
              const progressLabel = hasReadPage ? `${progressPct}%` : '';
              const pageCountLabel = `${book.pageCount.toLocaleString('vi-VN')} tr.` +
                (book.highlightCount ? ` · ${book.highlightCount} ghi chú` : '');
              const authorShort = shortAuthorSurname(book.authors);
              const unreadMetaLabel = authorShort
                ? `${authorShort} · ${pageCountLabel}`
                : pageCountLabel;
              // WCAG 2.5.3: giữ đúng thứ tự văn bản hiển thị trong nút để tên đọc luôn chứa nhãn nhìn thấy.
              const coverLabel = [
                'Mở sách',
                coverFailed && book.title,
                coverFailed && (book.authors || 'Giáo trình PDF'),
                book.title,
                edition,
                pageLabel,
                progressLabel,
                pageCountLabel,
              ].filter(Boolean).join(' ');

              return (
                <article
                  key={book.id}
                  data-testid={`bookshelf-card-${book.id}`}
                  data-library-book-card={book.id}
                  className="book-cover-card"
                  data-recent={isRecentActive || undefined}
                  data-menu-open={isMenuOpen ? 'true' : undefined}
                >
                  <button
                    type="button"
                    ref={book.id === returnTo?.bookId ? returnButtonRef : undefined}
                    onClick={() => openBookFromShelf(book.id)}
                    aria-label={coverLabel}
                    className="book-cover-trigger"
                  >
                    <div className="book-cover-frame">
                      {!coverFailed ? (
                        <img
                          src={buildPdfCoverUrl(book.id)}
                          alt={`Bìa sách ${accessibleTitle}`}
                          loading="lazy"
                          className="h-full w-full object-cover object-top"
                          onError={() =>
                            setFailedCovers((prev) => ({
                              ...prev,
                              [book.id]: true,
                            }))
                          }
                        />
                      ) : (
                        <div className="book-cover-fallback">
                          <BookOpen size={20} className="shelf-text-accent" aria-hidden="true" />
                          <span className="line-clamp-3 text-label font-semibold leading-snug">
                            {book.title}
                          </span>{' '}
                          <span className="shelf-text-muted text-label line-clamp-1">
                            {book.authors || 'Giáo trình PDF'}
                          </span>{' '}
                        </div>
                      )}
                    </div>

                    <div className="book-cover-slot">
                      {hasReadPage && (
                        <progress
                          className="book-cover-groove"
                          data-recent={isRecentActive || undefined}
                          value={progressPct}
                          max={100}
                          aria-label="Tiến độ đọc"
                        />
                      )}
                    </div>

                    <div className="book-museum-caption flex min-w-0 flex-col gap-1 px-0.5 text-left">
                      <span
                        title={`${accessibleTitle} · ${book.authors || 'Chưa rõ tác giả'}`}
                        className="book-cover-title shelf-text-primary text-body font-semibold"
                      >
                        {book.title}
                      </span>
                      {edition && <span className="book-edition"> {edition}</span>}
                    </div>
                  </button>

                  <div className="book-card-footer">
                    <div
                      className="book-card-meta shelf-text-muted num text-label"
                      title={`${book.pageCount.toLocaleString('vi-VN')} trang · ${formatBytesVi(book.fileSizeBytes)}${book.highlightCount ? ` · ${book.highlightCount} ghi chú` : ''}`}
                    >
                      {hasReadPage ? (
                        <>
                          <span
                            className="shelf-progress-label"
                            data-state={isRecentActive ? 'recent' : 'read'}
                          >
                            {pageLabel}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="shrink-0">{progressLabel}</span>
                          {Boolean(book.highlightCount) && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="shelf-note-inline">
                                <Highlighter size={12} aria-hidden="true" />
                                <span>
                                  {book.highlightCount}
                                  <span className="sr-only"> ghi chú</span>
                                </span>
                              </span>
                            </>
                          )}
                        </>
                      ) : (
                        <span className="truncate">{unreadMetaLabel}</span>
                      )}
                    </div>

                    <div className="book-card-more-anchor">
                      <button
                        type="button"
                        ref={editingBookId === book.id ? editTrigger : undefined}
                        data-testid={`bookshelf-more-${book.id}`}
                        aria-label={`Tùy chọn cho ${accessibleTitle}`}
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        onClick={(event) => toggleBookMenu(book.id, event.currentTarget)}
                        className="book-cover-more-btn min-h-touch min-w-12"
                      >
                        <span className="book-cover-more-glyph">
                          <MoreVertical size={16} aria-hidden="true" />
                        </span>
                      </button>

                      {isMenuOpen && !useActionSheet && (
                        <div
                          role="menu"
                          data-flip={popoverFlipUp ? 'up' : undefined}
                          data-align={popoverAlignLeft ? 'left' : undefined}
                          aria-label={`Thao tác với ${accessibleTitle}`}
                          className="book-card-popover"
                        >
                          {renderMenuActions(book, accessibleTitle, false)}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Touch Portrait Action Bottom Sheet (native top-layer <dialog>) */}
        {isSheetOpen && activeMenuBook && (
          <dialog
            ref={sheetDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={`Tùy chọn cho ${activeMenuAccessibleTitle}`}
            data-library-book-sheet={activeMenuBook.id}
            className="shelf-action-sheet"
            onClick={(event) => {
              if (event.target !== event.currentTarget || isDeletingBook) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const inside =
                event.clientX >= rect.left &&
                event.clientX <= rect.right &&
                event.clientY >= rect.top &&
                event.clientY <= rect.bottom;
              if (!inside || (rect.width === 0 && rect.height === 0)) {
                setConfirmDeleteId(null);
                setOpenMenuBookId(null);
              }
            }}
          >
            <div className="sheet-handle" aria-hidden="true" />
            <div className="shelf-sheet-head">
              <div className="min-w-0 flex-1">
                <div className="shelf-text-primary text-body font-semibold">
                  {activeMenuBook.title}
                </div>
                <div className="shelf-text-muted num text-label">
                  {activeMenuBook.authors ? `${activeMenuBook.authors} · ` : ''}
                  {activeMenuBook.pageCount.toLocaleString('vi-VN')} trang ·{' '}
                  {formatBytesVi(activeMenuBook.fileSizeBytes)}
                </div>
              </div>
              <button
                type="button"
                aria-label="Đóng tùy chọn sách"
                onClick={() => {
                  if (!isDeletingBook) {
                    setConfirmDeleteId(null);
                    setOpenMenuBookId(null);
                  }
                }}
                className="ash-btn min-h-touch min-w-12"
                data-variant="ghost"
                data-size="icon"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div
              role="menu"
              aria-label={`Thao tác với ${activeMenuAccessibleTitle}`}
              className="shelf-sheet-actions"
            >
              {renderMenuActions(activeMenuBook, activeMenuAccessibleTitle, true)}
            </div>
          </dialog>
        )}
      </div>
    </>
  );
}
