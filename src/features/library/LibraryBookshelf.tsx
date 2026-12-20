import { useBackLayer } from '../../app/backStack';
import { useConfirm, useDraftBack } from '../../app/ConfirmDialog';
import { bookEditions } from '../../lib/bookEditions';
import { BookOpen, FilePlus2, MoreHorizontal, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { buildPdfCoverUrl } from '../../lib/protocol';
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

function foldBookSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

function formatMiB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0,0 MiB';
  }
  return `${(bytes / (1024 * 1024)).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} MiB`;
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
      const open = shelf.querySelector<HTMLButtonElement>('[data-open-imported-book]:enabled');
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
  const [metaTitle, setMetaTitle] = useState<string>('');
  const [metaAuthors, setMetaAuthors] = useState<string>('');
  const [metaAliases, setMetaAliases] = useState<string>('');
  const [metaOffset, setMetaOffset] = useState<string>('0');
  const [isSavingMeta, setIsSavingMeta] = useState<boolean>(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [openMenuBookId, setOpenMenuBookId] = useState<string | null>(null);
  const [deletingBookId, setDeletingBookId] = useState<string | null>(null);
  const isDeletingBook = deletingBookId !== null;
  const confirm = useConfirm();

  const filteredBooks = useMemo(() => {
    const q = foldBookSearch(searchQuery.trim());
    if (!q) {
      return books;
    }
    return books.filter((b) => {
      const haystack = foldBookSearch(
        [b.title, b.authors, b.citationAliases.join(' ')].join(' '),
      );
      return haystack.includes(q);
    });
  }, [books, searchQuery]);

  const menuBookId = openMenuBookId ?? confirmDeleteId;
  const activeMenuBookId = filteredBooks.some(book => book.id === menuBookId) ? menuBookId : null;
  useEffect(() => {
    if (menuBookId && !activeMenuBookId) {
      setOpenMenuBookId(null);
      setConfirmDeleteId(null);
    }
  }, [menuBookId, activeMenuBookId]);
  useBackLayer(!!activeMenuBookId, () => {
    if (!isDeletingBook) {
      setOpenMenuBookId(null);
      setConfirmDeleteId(null);
      shelfRef.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"][aria-expanded="true"]')?.focus();
    }
    return 'handled';
  });
  const editing = books.find(book => book.id === editingBookId);
  const closeMetadata = () => {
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
    if (!activeMenuBookId) {
      return;
    }
    const handleOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target instanceof Element && target.closest('dialog.ash-confirm')) return;
      const activeCard = shelfRef.current?.querySelector(`[data-library-book-card="${activeMenuBookId}"]`);
      if (activeCard && target && !activeCard.contains(target)) {
        setOpenMenuBookId(null);
        setConfirmDeleteId(null);
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
  }, [activeMenuBookId]);

  const totalPages = useMemo(
    () => books.reduce((sum, b) => sum + b.pageCount, 0),
    [books],
  );

  const editions = useMemo(() => bookEditions(books), [books]);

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
    setEditingBookId(book.id);
    setMetaTitle(book.title);
    setMetaAuthors(book.authors);
    setMetaAliases(book.citationAliases.join(', '));
    setMetaOffset(String(book.pageLabelOffset));
  };

  const handleSaveMetadata = async (event: FormEvent) => {
    event.preventDefault();
    if (!editingBookId || composingRef.current || isSavingMeta || deletingEditedBook) {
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
    setIsSavingMeta(true);
    try {
      const ok = await onUpdateBookMetadata(targetBook.id, {
        title: metaTitle.trim() || targetBook.title,
        authors: metaAuthors.trim(),
        citationAliases: parsedAliases,
        pageLabelOffset: Number.isFinite(parsedOffset) ? parsedOffset : 0,
      });
      if (ok !== false) {
        closeMetadata();
      }
    } finally {
      setIsSavingMeta(false);
    }
  };

  const handleConfirmDelete = async (bookId: string) => {
    if (isDeletingBook || isSavingMeta) {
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
    setDeletingBookId(bookId);
    try {
      const ok = await onDeleteBook(bookId);
      if (ok !== false) {
        setEditingBookId(current => current === bookId ? null : current);
        setConfirmDeleteId(null);
        setOpenMenuBookId(null);
      }
    } finally {
      setDeletingBookId(null);
    }
  };


  return (
    <div
      ref={shelfRef}
      data-testid="library-bookshelf"
      className="library-shelf mx-auto flex h-full min-h-0 w-full max-w-6xl flex-col gap-5 overflow-y-auto p-4 pb-28 md:p-6 md:pb-8"
    >
      {/* Swiss Unboxed Header + Search + Import */}
      <div className="shelf-topbar flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h1
            className="m-0 text-[1.0625rem] font-semibold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            {books.length > 0 ? 'Tủ sách của bạn' : 'Tủ sách PDF'}
          </h1>
          <span
            className="font-mono tabular-nums text-xs"
            style={{ color: 'var(--text-muted)' }}
          >
            {books.length > 0
              ? `${books.length} cuốn · ${totalPages.toLocaleString('vi-VN')} trang`
              : 'Giáo trình gây mê hồi sức ngoại tuyến'}
          </span>
        </div>

        <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:flex-row sm:items-center">
          {books.length > 0 && (books.length >= 2 || searchQuery.length > 0) && (
            <label className="relative flex min-w-0 flex-1 items-center sm:min-w-[210px]">
              <Search
                size={13}
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5"
                style={{ color: 'var(--text-muted)' }}
              />
              <input
                ref={searchRef}
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
                placeholder="Tìm tên sách, tác giả..."
                aria-label="Tìm sách trong tủ sách"
                className="field-input min-h-12 pl-8 text-xs md:min-h-9"
              />
            </label>
          )}

          {books.length > 0 && (
            <button
              ref={importRef}
              type="button"
              disabled={isImporting}
              onClick={onImportPdf}
              className="primary-btn min-h-12 px-4 md:min-h-9 md:text-xs"
            >
              <FilePlus2 size={14} aria-hidden="true" />
              <span>{isImporting ? 'Đang nhập...' : 'Nhập giáo trình PDF'}</span>
            </button>
          )}
        </div>
      </div>

      {importBanner}
      {(errorMessage || statusMessage) && (
        <div
          role={errorMessage ? 'alert' : 'status'}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
          style={{
            borderColor: errorMessage ? 'var(--danger)' : 'var(--border)',
            backgroundColor: errorMessage ? 'var(--danger-soft)' : 'var(--bg-card)',
            color: errorMessage ? 'var(--danger)' : 'var(--text-secondary)',
          }}
        >
          <span className="min-w-0 flex-1">{errorMessage ?? statusMessage}</span>
        </div>
      )}

      {/* Inline Book Metadata Editor */}
      {editing && (
        <form
          inert={deletingEditedBook}
          onSubmit={(e) => void handleSaveMetadata(e)}
          className="flex flex-col gap-3 rounded-xl border p-4"
          style={{
            borderColor: 'var(--border-strong)',
            backgroundColor: 'var(--bg-card)',
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              Cập nhật thông tin sách & nhãn trích dẫn
            </span>
            <button
              type="button"
              onClick={dismissMetadata}
              aria-label="Đóng biểu mẫu sửa sách"
              className="ghost-btn min-h-12 min-w-12 md:h-8 md:min-h-8 md:min-w-8"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>Tên sách</span>
              <input
                type="text"
                value={metaTitle}
                onChange={(e) => setMetaTitle(e.target.value)}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
                aria-label="Tên sách"
                className="field-input min-h-12 md:min-h-8"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>Tác giả</span>
              <input
                type="text"
                value={metaAuthors}
                onChange={(e) => setMetaAuthors(e.target.value)}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
                aria-label="Tác giả"
                className="field-input min-h-12 md:min-h-8"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>Biệt danh trích dẫn (cách dấu phẩy)</span>
              <input
                type="text"
                value={metaAliases}
                onChange={(e) => setMetaAliases(e.target.value)}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
                aria-label="Biệt danh trích dẫn"
                className="field-input min-h-12 md:min-h-8"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>Bù số trang in</span>
              <input
                type="number"
                value={metaOffset}
                onChange={(e) => setMetaOffset(e.target.value)}
                aria-label="Bù số trang in"
                className="field-input font-mono tabular-nums min-h-12 md:min-h-8"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={dismissMetadata}
              className="ghost-btn min-h-12 md:h-8 md:min-h-8"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSavingMeta}
              className="primary-btn min-h-12 md:h-8 md:min-h-8 md:text-xs"
            >
              {isSavingMeta ? 'Đang lưu...' : 'Lưu thông tin'}
            </button>
          </div>
        </form>
      )}

      {/* Gallery Body */}
      {isLoading && books.length === 0 ? (
        <div
          className="rounded-xl border border-dashed p-8 text-center text-sm"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-muted)',
          }}
        >
          Đang tải tủ sách PDF...
        </div>
      ) : books.length === 0 ? (
        <div
          className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed p-10 text-center"
          style={{
            borderColor: 'var(--border-strong)',
            backgroundColor: 'var(--bg-card)',
          }}
        >
          <BookOpen size={30} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
          <div className="flex flex-col gap-1">
            <p className="m-0 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
              Tủ sách chưa có giáo trình PDF nào
            </p>
            <p className="m-0 text-xs" style={{ color: 'var(--text-muted)' }}>
              Thêm giáo trình để đọc, đánh dấu đoạn quan trọng và tạo thẻ ghi nhớ
            </p>
          </div>
          <button
            ref={importRef}
            type="button"
            disabled={isImporting}
            onClick={onImportPdf}
            className="primary-btn min-h-12 px-4 md:min-h-9"
          >
            {isImporting ? 'Đang thêm sách...' : 'Nhập giáo trình PDF'}
          </button>
        </div>
      ) : filteredBooks.length === 0 ? (
        <div
          className="rounded-xl border p-8 text-center text-xs"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--bg-card)',
            color: 'var(--text-muted)',
          }}
        >
          <p className="m-0" role="status">Không tìm thấy sách nào khớp "{searchQuery}".</p>
          <button
            type="button"
            className="secondary-btn mt-3 min-h-12 px-4"
            onClick={() => {
              setSearchQuery('');
              searchRef.current?.focus();
            }}
          >
            Xóa từ khóa
          </button>
        </div>
      ) : (
        <div className="bookshelf-grid" data-layout="museum" data-count={filteredBooks.length}>
            {filteredBooks.map((book) => {
              const edition = editions.get(book.id);
              const accessibleTitle = edition ? `${book.title} · ${edition}` : book.title;
              const hasReadPage =
                typeof book.lastReadPageIndex === 'number' && Number.isFinite(book.lastReadPageIndex);
              const currentPageNum = hasReadPage
                ? Math.min(book.pageCount, Math.max(1, book.lastReadPageIndex! + 1))
                : 0;
              const progressPct = hasReadPage
                ? Math.min(100, Math.max(1, Math.round((currentPageNum / Math.max(1, book.pageCount)) * 100)))
                : 0;
              const isRecentActive = book.id === books[0]?.id && book.lastOpenedMs !== null;
              const isMenuOpen = activeMenuBookId === book.id;
              const coverFailed = Boolean(failedCovers[book.id]);
              const pageLabel = hasReadPage ? `Tr. ${currentPageNum.toLocaleString('vi-VN')}` : '';
              const progressLabel = hasReadPage ? `${progressPct}%` : 'Chưa mở';
              const pageCountLabel = `${book.pageCount.toLocaleString('vi-VN')} tr.` +
                (book.highlightCount ? ` · ${book.highlightCount} ghi chú` : '');
              // Giữ đúng thứ tự và khoảng trắng giữa các nhãn, kể cả khi dùng bìa thay thế.
              const coverLabel = [
                'Mở sách', coverFailed && book.title, coverFailed && (book.authors || 'Giáo trình PDF'),
                pageLabel, book.title, edition, progressLabel, pageCountLabel,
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
                    onClick={() => {
                      const shelf = shelfRef.current;
                      if (!shelf) return;
                      onOpenBook({
                        source: 'cover',
                        bookId: book.id,
                        query: searchQuery,
                        scrollTop: shelf.scrollTop,
                        shelfWidth: shelf.clientWidth,
                        shelfHeight: shelf.clientHeight,
                      });
                    }}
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
                          <BookOpen size={22} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                          <span className="line-clamp-3 text-xs font-semibold leading-snug">
                            {book.title}
                          </span>{' '}
                          <span className="line-clamp-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {book.authors || 'Giáo trình PDF'}
                          </span>
                        </div>
                      )}

                      {' '}{hasReadPage && (
                        <span
                          className="book-cover-page-pill"
                          title={`Đang đọc trang ${currentPageNum.toLocaleString('vi-VN')} / ${book.pageCount.toLocaleString('vi-VN')}`}
                        >
                          {pageLabel}
                        </span>
                      )}
                    </div>{' '}
                    <div className="book-museum-caption flex min-w-0 flex-col gap-1.5 px-0.5 text-left">
                      <span
                        title={`${accessibleTitle} · ${book.authors || 'Chưa rõ tác giả'}`}
                        className="line-clamp-2 text-[.84375rem] font-semibold leading-snug"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {book.title}
                      </span>

                      {edition && <span className="book-edition"> {edition}</span>}{' '}

                      <div
                        className="h-1 w-full overflow-hidden rounded-full"
                        style={{ backgroundColor: 'var(--bg-recessed)' }}
                        role="progressbar"
                        aria-label="Tiến độ đọc"
                        aria-valuenow={progressPct}
                      >
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${progressPct}%`,
                            minWidth: hasReadPage ? '3px' : '0px',
                            backgroundColor: isRecentActive ? 'var(--accent)' : 'var(--text-secondary)',
                          }}
                        />
                      </div>

                      <div
                        className="flex items-center justify-between gap-2 font-mono tabular-nums text-[11px]"
                        title={`${book.pageCount.toLocaleString('vi-VN')} trang · ${formatMiB(book.fileSizeBytes)}`}
                        style={{ color: 'var(--text-muted)' }}
                      >
                        <span
                          style={{
                            color: hasReadPage && isRecentActive
                              ? 'var(--accent)'
                              : hasReadPage
                                ? 'var(--text-secondary)'
                                : 'var(--text-muted)',
                            fontWeight: hasReadPage ? 600 : 400,
                          }}
                        >
                          {progressLabel}
                        </span>{' '}
                        <span className="truncate">
                          {pageCountLabel}
                        </span>
                      </div>
                    </div>
                  </button>

                  <div className="book-card-more-anchor">
                    <button
                      type="button"
                      ref={editingBookId === book.id ? editTrigger : undefined}
                      data-testid={`bookshelf-more-${book.id}`}
                      aria-label={`Tùy chọn cho ${accessibleTitle}`}
                      aria-haspopup="menu"
                      aria-expanded={isMenuOpen}
                      onClick={() => {
                        if (isMenuOpen) {
                          setConfirmDeleteId(null);
                          setOpenMenuBookId(null);
                        } else {
                          setConfirmDeleteId(null);
                          setOpenMenuBookId(book.id);
                        }
                      }}
                      className="book-cover-more-btn min-h-12 min-w-12 md:min-h-9 md:min-w-9"
                    >
                      <MoreHorizontal size={15} aria-hidden="true" />
                    </button>

                    {isMenuOpen && (
                      <div
                        role="menu"
                        aria-label={`Thao tác với ${accessibleTitle}`}
                        className="book-card-popover"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          disabled={isDeletingBook || isSavingMeta}
                          onClick={() => void startEdit(book)}
                          aria-label={`Sửa thông tin ${accessibleTitle}`}
                          className="inline-flex min-h-12 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium hover:bg-[var(--bg-raised)] md:min-h-8"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <Pencil size={12} aria-hidden="true" />
                          <span>Sửa thông tin</span>
                        </button>

                        {confirmDeleteId === book.id ? (
                          <div className="flex flex-wrap items-center gap-1 pt-0.5">
                            <button
                              type="button"
                              role="menuitem"
                              data-library-confirm-delete
                              disabled={isDeletingBook || isSavingMeta}
                              onClick={() => void handleConfirmDelete(book.id)}
                              className="inline-flex min-h-12 flex-1 items-center justify-center rounded-lg border px-2 text-xs font-medium md:min-h-8"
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
                                setOpenMenuBookId(null);
                              }}
                              className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 text-xs md:min-h-8 md:min-w-0"
                              style={{
                                backgroundColor: 'var(--bg-recessed)',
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
                              setConfirmDeleteId(book.id);
                              setOpenMenuBookId(null);
                            }}
                            aria-label={`Xóa sách ${accessibleTitle}`}
                            className="inline-flex min-h-12 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs font-medium hover:bg-[var(--danger-soft)] md:min-h-8"
                            style={{ color: 'var(--danger)' }}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            <span>Xóa sách</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}

            {!searchQuery.trim() && (
              <button
                type="button"
                data-testid="bookshelf-add-slot"
                disabled={isImporting}
                onClick={onImportPdf}
                className="book-add-slot"
              >
                <div className="book-add-slot-box">
                  <span className="book-add-plus" aria-hidden="true">
                    <Plus size={18} />
                  </span>
                  <span className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                    {isImporting ? 'Đang nhập...' : 'Thêm giáo trình'}
                  </span>
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Nhập tệp PDF ngoại tuyến
                  </span>
                </div>
              </button>
            )}
          </div>
      )}
    </div>
  );
}
