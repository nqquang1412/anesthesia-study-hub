import { useBackLayer } from '../../app/backStack';
import { useConfirm, useDraftBack } from '../../app/ConfirmDialog';
import { bookEditions } from '../../lib/bookEditions';
import { BookOpen, FilePlus2, MoreHorizontal, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { type FormEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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

function foldBookSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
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
    await shelfAction.run('saveMeta', async () => {
      const ok = await onUpdateBookMetadata(targetBook.id, {
        title: metaTitle.trim() || targetBook.title,
        authors: metaAuthors.trim(),
        citationAliases: parsedAliases,
        pageLabelOffset: Number.isFinite(parsedOffset) ? parsedOffset : 0,
      });
      if (ok === false) {
        shelfAction.resetVisual();
      } else {
        closeMetadata();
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
        setEditingBookId(current => current === bookId ? null : current);
        setConfirmDeleteId(null);
        setOpenMenuBookId(null);
      }
    });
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
          <h1 className="shelf-text-primary m-0 text-title font-semibold tracking-tight">
            {books.length > 0 ? 'Tủ sách của bạn' : 'Tủ sách PDF'}
          </h1>
          <span className="shelf-text-muted num text-label">
            {books.length > 0
              ? `${books.length} cuốn · ${totalPages.toLocaleString('vi-VN')} trang`
              : 'Giáo trình gây mê hồi sức ngoại tuyến'}
          </span>
        </div>

        <div className="flex w-full flex-col flex-wrap items-stretch gap-2 md:w-auto md:flex-row md:items-center">
          {books.length > 0 && (books.length >= 2 || searchQuery.length > 0) && (
            <label className="relative flex min-w-0 max-w-full flex-1 items-center md:min-w-60">
              <Search
                size={12}
                aria-hidden="true"
                className="shelf-text-muted pointer-events-none absolute left-2.5"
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
                className="field-input min-h-touch pl-8 text-label"
              />
            </label>
          )}

          {books.length > 0 && (
            <button
              ref={importRef}
              type="button"
              disabled={isImporting}
              {...busyButtonProps(showImportBusy)}
              onClick={onImportPdf}
              className="ash-btn min-h-touch px-4 text-label"
              data-variant="primary"
            >
              <FilePlus2 size={16} aria-hidden="true" />
              <span className="ash-btn-label-lock" data-reserve="Nhập giáo trình PDF">
                <span>{isImporting ? 'Đang nhập...' : 'Nhập giáo trình PDF'}</span>
              </span>
            </button>
          )}
        </div>
      </div>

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

      {/* Inline Book Metadata Editor */}
      {editing && (
        <form
          inert={deletingEditedBook}
          onSubmit={(e) => void handleSaveMetadata(e)}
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
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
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
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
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
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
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

      {/* Gallery Body */}
      {isLoading && books.length === 0 ? (
        <InlineStatus
          busy={true}
          busyLabel="Đang tải tủ sách PDF…"
          testId="library-shelf-loading"
        />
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
          <p className="m-0" role="status">Không tìm thấy sách nào khớp "{searchQuery}".</p>
          <button
            type="button"
            className="ash-btn mt-3 min-h-touch px-4"
            data-variant="secondary"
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
                          <BookOpen size={20} className="shelf-text-accent" aria-hidden="true" />
                          <span className="line-clamp-3 text-label font-semibold leading-snug">
                            {book.title}
                          </span>{' '}
                          <span className="shelf-badge-text shelf-text-muted line-clamp-1">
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
                        className="shelf-text-primary line-clamp-2 text-body font-semibold leading-snug"
                      >
                        {book.title}
                      </span>

                      {edition && <span className="book-edition"> {edition}</span>}{' '}

                      <div
                        className="h-1 w-full overflow-hidden rounded-full"
                        role="progressbar"
                        aria-label="Tiến độ đọc"
                        aria-valuemin={0}
                        aria-valuemax={100}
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
                        className="shelf-badge-text shelf-text-muted flex items-center justify-between gap-2 num"
                        title={`${book.pageCount.toLocaleString('vi-VN')} trang · ${formatBytesVi(book.fileSizeBytes)}`}
                      >
                        <span
                          className="shelf-progress-label"
                          data-state={
                            hasReadPage && isRecentActive
                              ? 'recent'
                              : hasReadPage
                                ? 'read'
                                : 'unread'
                          }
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
                      className="book-cover-more-btn min-h-touch min-w-12"
                    >
                      <MoreHorizontal size={16} aria-hidden="true" />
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
                          className="ash-btn shelf-menu-item shelf-text-primary min-h-touch w-full px-2.5 text-label"
                          data-variant="ghost"
                          data-size="sm"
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
                              {...shelfAction.buttonProps(`delete:${book.id}`)}
                              onClick={() => void handleConfirmDelete(book.id)}
                              className="ash-btn min-h-touch flex-1 px-2 text-label"
                              data-variant="danger"
                              data-size="sm"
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
                              className="ash-btn min-h-touch min-w-12 px-2 text-label"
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
                              setConfirmDeleteId(book.id);
                              setOpenMenuBookId(null);
                            }}
                            aria-label={`Xóa sách ${accessibleTitle}`}
                            className="ash-btn shelf-menu-item shelf-menu-danger min-h-touch w-full px-2.5 text-label"
                            data-variant="ghost"
                            data-size="sm"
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
                {...busyButtonProps(showImportBusy)}
                onClick={onImportPdf}
                className="book-add-slot"
              >
                <div className="book-add-slot-box">
                  <span className="book-add-plus" aria-hidden="true">
                    <Plus size={20} />
                  </span>
                  <span className="shelf-text-primary text-label font-medium">
                    <span className="ash-btn-label-lock" data-reserve="Thêm giáo trình">
                      <span>{isImporting ? 'Đang nhập...' : 'Thêm giáo trình'}</span>
                    </span>
                  </span>
                  <span className="shelf-badge-text shelf-text-muted">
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
