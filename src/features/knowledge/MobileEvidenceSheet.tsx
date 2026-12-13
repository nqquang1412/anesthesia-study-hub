import { BookOpen, ExternalLink, X } from 'lucide-react';
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { shouldIgnoreGlobalShortcut } from '../../lib/keyboard';
import { ashApi, type LibraryBook } from '../../lib/tauriApi';
import { PdfReaderPane } from '../library/PdfReaderPane';

export interface EvidenceTarget {
  bookId: string;
  bookTitle?: string | null;
  pageIndex: number;
  highlightId?: string | null;
  seq: number;
}

export interface MobileEvidenceSheetProps {
  isOpen: boolean;
  target: EvidenceTarget | null;
  books?: readonly LibraryBook[];
  activeLibraryBookId?: string | null;
  onClose: () => void;
  onOpenInLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
}

const DRAG_DISMISS_THRESHOLD_PX = 80;

function closeBookSafely(bookId: string) {
  if (typeof ashApi.libraryCloseBook !== 'function') {
    return;
  }
  void Promise.resolve(ashApi.libraryCloseBook(bookId)).catch(() => {});
}

export function MobileEvidenceSheet({
  isOpen,
  target,
  books = [],
  activeLibraryBookId = null,
  onClose,
  onOpenInLibrary,
}: MobileEvidenceSheetProps) {
  const titleId = useId();
  const unmountedRef = useRef<boolean>(false);
  const composingRef = useRef<boolean>(false);
  const loadGenRef = useRef<number>(0);
  const openedBookIdRef = useRef<string | null>(null);
  const preserveOnJumpRef = useRef<string | null>(null);
  const activeLibraryBookIdRef = useRef<string | null>(activeLibraryBookId);
  activeLibraryBookIdRef.current = activeLibraryBookId;

  const dragStartYRef = useRef<number | null>(null);
  const dragPointerIdRef = useRef<number | null>(null);
  const [dragOffsetPx, setDragOffsetPx] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [fetchedBook, setFetchedBook] = useState<LibraryBook | null>(null);
  const [isLoadingBook, setIsLoadingBook] = useState<boolean>(false);
  const [bookError, setBookError] = useState<string | null>(null);

  const matchedBook =
    target ? (books.find((b) => b.id === target.bookId) ?? null) : null;
  const resolvedBook =
    matchedBook ??
    (fetchedBook && target && fetchedBook.id === target.bookId ? fetchedBook : null);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      const openId = openedBookIdRef.current;
      openedBookIdRef.current = null;
      if (
        openId &&
        openId !== activeLibraryBookIdRef.current &&
        openId !== preserveOnJumpRef.current
      ) {
        closeBookSafely(openId);
      }
    };
  }, []);

  // Resolve LibraryBook metadata when opening or changing target.bookId
  useEffect(() => {
    if (!isOpen || !target) {
      setBookError(null);
      return;
    }

    setDragOffsetPx(0);
    setIsDragging(false);
    setBookError(null);

    if (matchedBook) {
      setIsLoadingBook(false);
      return;
    }

    const gen = ++loadGenRef.current;
    setIsLoadingBook(true);
    void Promise.resolve(ashApi.libraryGetBook(target.bookId))
      .then((book) => {
        if (unmountedRef.current || loadGenRef.current !== gen) {
          return;
        }
        if (!book) {
          setBookError('Không tìm thấy tài liệu PDF tương ứng trong thư viện.');
          setFetchedBook(null);
        } else {
          setFetchedBook(book);
        }
      })
      .catch((err) => {
        if (!unmountedRef.current && loadGenRef.current === gen) {
          setBookError(String(err));
        }
      })
      .finally(() => {
        if (!unmountedRef.current && loadGenRef.current === gen) {
          setIsLoadingBook(false);
        }
      });
  }, [isOpen, target?.bookId, matchedBook]);

  // Manage PDFium open document lifecycle to respect 2-document cap cleanly
  useEffect(() => {
    const prevBookId = openedBookIdRef.current;
    if (!isOpen || !target) {
      if (prevBookId) {
        openedBookIdRef.current = null;
        if (
          prevBookId !== activeLibraryBookIdRef.current &&
          prevBookId !== preserveOnJumpRef.current
        ) {
          closeBookSafely(prevBookId);
        }
      }
      preserveOnJumpRef.current = null;
      return;
    }

    if (prevBookId && prevBookId !== target.bookId) {
      openedBookIdRef.current = null;
      if (
        prevBookId !== activeLibraryBookIdRef.current &&
        prevBookId !== preserveOnJumpRef.current
      ) {
        closeBookSafely(prevBookId);
      }
    }
    if (resolvedBook) {
      openedBookIdRef.current = resolvedBook.id;
    }
  }, [isOpen, target?.bookId, resolvedBook]);

  const handleRequestClose = useCallback(() => {
    setDragOffsetPx(0);
    setIsDragging(false);
    dragStartYRef.current = null;
    dragPointerIdRef.current = null;
    const prevBookId = openedBookIdRef.current;
    openedBookIdRef.current = null;
    if (
      prevBookId &&
      prevBookId !== activeLibraryBookIdRef.current &&
      prevBookId !== preserveOnJumpRef.current
    ) {
      closeBookSafely(prevBookId);
    }
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const onCompositionStart = () => {
      composingRef.current = true;
    };
    const onCompositionEnd = () => {
      composingRef.current = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key !== 'Escape' ||
        shouldIgnoreGlobalShortcut(event, document.activeElement, composingRef.current)
      ) {
        return;
      }
      event.preventDefault();
      handleRequestClose();
    };
    window.addEventListener('compositionstart', onCompositionStart, true);
    window.addEventListener('compositionend', onCompositionEnd, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('compositionstart', onCompositionStart, true);
      window.removeEventListener('compositionend', onCompositionEnd, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, handleRequestClose]);

  const handleDragStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isOpen) {
      return;
    }
    const targetEl = event.target as HTMLElement | null;
    if (targetEl?.closest('button')) {
      return;
    }
    dragStartYRef.current = event.clientY;
    dragPointerIdRef.current = event.pointerId;
    setIsDragging(true);
    if (typeof event.currentTarget.setPointerCapture === 'function') {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic pointer event errors in tests
      }
    }
  };

  const handleDragMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null || dragPointerIdRef.current !== event.pointerId) {
      return;
    }
    const deltaY = Math.max(0, event.clientY - dragStartYRef.current);
    setDragOffsetPx(deltaY);
  };

  const handleDragEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragStartYRef.current === null || dragPointerIdRef.current !== event.pointerId) {
      return;
    }
    const deltaY = Math.max(0, event.clientY - dragStartYRef.current);
    dragStartYRef.current = null;
    dragPointerIdRef.current = null;
    setIsDragging(false);

    if (typeof event.currentTarget.releasePointerCapture === 'function') {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic pointer event errors
      }
    }

    if (deltaY >= DRAG_DISMISS_THRESHOLD_PX) {
      handleRequestClose();
    } else {
      setDragOffsetPx(0);
    }
  };

  const handleOpenInLibraryClick = () => {
    if (!target || !onOpenInLibrary) {
      return;
    }
    preserveOnJumpRef.current = target.bookId;
    onOpenInLibrary(target.bookId, target.pageIndex, target.highlightId ?? null);
    onClose();
  };

  const sheetTitle =
    resolvedBook?.title ?? target?.bookTitle ?? 'Bằng chứng sách gốc';

  return (
    <>
      <div
        className={`sheet-backdrop ${isOpen ? 'is-open' : ''}`}
        onClick={handleRequestClose}
        aria-hidden="true"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-hidden={!isOpen}
        inert={!isOpen ? true : undefined}
        className={`bottom-sheet evidence-sheet ${isOpen ? 'is-open' : ''}`}
        style={{
          overscrollBehavior: 'contain',
          transform: isOpen && dragOffsetPx > 0 ? `translateY(${dragOffsetPx}px)` : undefined,
          transition: isDragging ? 'none' : undefined,
        }}
      >
        <div
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={() => {
            dragStartYRef.current = null;
            dragPointerIdRef.current = null;
            setIsDragging(false);
            setDragOffsetPx(0);
          }}
          className="flex shrink-0 flex-col border-b px-4 pb-2.5 pt-1"
          style={{
            borderColor: 'var(--border)',
            touchAction: 'none',
          }}
        >
          <div className="sheet-handle" />
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <BookOpen
                size={15}
                style={{ color: 'var(--accent)', flexShrink: 0 }}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <h2
                  id={titleId}
                  className="line-clamp-2 break-words text-sm font-medium"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {sheetTitle}
                </h2>
                {target && (
                  <p
                    className="font-mono tabular-nums text-[11px]"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Trang {target.pageIndex + 1}
                  </p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {target && onOpenInLibrary && (
                <button
                  type="button"
                  onClick={handleOpenInLibraryClick}
                  className="ghost-btn min-h-12 min-w-12 px-2 text-xs"
                  aria-label="Mở sách trong Thư viện"
                >
                  <ExternalLink size={14} aria-hidden="true" />
                  <span>Thư viện</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleRequestClose}
                className="ghost-btn min-h-12 min-w-12 px-3 text-xs"
                aria-label="Đóng khung bằng chứng PDF"
              >
                <X size={15} aria-hidden="true" />
                <span className="sr-only">Đóng</span>
              </button>
            </div>
          </div>
        </div>

        <div
          className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2"
          style={{ overscrollBehavior: 'contain' }}
        >
          {!isOpen || !target ? null : bookError ? (
            <div
              className="rounded-lg border p-3 text-xs"
              style={{
                borderColor: 'var(--danger)',
                backgroundColor: 'var(--danger-soft)',
                color: 'var(--danger)',
              }}
            >
              {bookError}
            </div>
          ) : isLoadingBook || !resolvedBook ? (
            <div
              className="flex h-48 items-center justify-center rounded-lg border border-dashed text-xs"
              style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
            >
              Đang mở tài liệu PDF bằng chứng...
            </div>
          ) : (
            <PdfReaderPane
              book={resolvedBook}
              compact={true}
              jumpToPage={target.pageIndex}
              jumpSeq={target.seq}
              activeHighlightId={target.highlightId ?? null}
            />
          )}
        </div>
      </section>
    </>
  );
}
