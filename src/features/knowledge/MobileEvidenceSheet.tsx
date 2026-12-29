import { BookOpen, ExternalLink, Pill, X } from 'lucide-react';
import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { requestLeave, useSectionLeave } from '../../components/ConfirmDialog';
import { shouldIgnoreGlobalShortcut } from '../../lib/keyboard';
import { useModal } from '../../lib/useModal';
import { formatActionErrorVi } from '../../lib/restoreErrors';
import { ashApi, type FlashcardRecord, type LibraryBook } from '../../lib/tauriApi';
import { type InlineClozeDraft, InlineClozeDrawer, type InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import type { HighlightDraftStore } from '../library/PdfAnnotationSidebar';
import { type PdfEvidenceHandle, PdfReaderPane } from '../library/PdfReaderPane';
import { DrugMonograph } from '../resources/handbook/DrugMonograph';
import type { Detail as ResourceDetail } from '../resources/model';
import './knowledge.css';

export interface EvidenceTarget {
  bookId: string;
  bookTitle?: string | null;
  pageIndex: number;
  highlightId?: string | null;
  pageNotice?: string | null;
  seq: number;
}

export interface MobileEvidenceSheetProps {
  isOpen: boolean;
  target: EvidenceTarget | null;
  books?: readonly LibraryBook[];
  activeLibraryBookId?: string | null;
  preserveBookRef?: { current: string | null };
  inlineClozeSeed?: InlineClozeSeed | null;
  onChangeInlineClozeSeed?: (seed: InlineClozeSeed | null) => void;
  onInlineCardSaved?: (card: FlashcardRecord) => void;
  onEvidencePageChange?: (seq: number, pageIndex: number) => void;
  draftStore?: HighlightDraftStore;
  clozeDraftRef?: RefObject<InlineClozeDraft | null>;
  // Nơi chứa tự hỏi nháp khi đóng khung, và giữ thẻ đang viết dở. Không truyền thì khung tự hỏi.
  onRequestClose?: (close: () => void) => void;
  onClose: () => void;
  onOpenInLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
  drugMode?: boolean;
  drugDetail?: ResourceDetail | null;
  isLoadingDrug?: boolean;
  drugError?: string | null;
  onOpenDrugInHandbook?: (itemId: string) => void;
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
  preserveBookRef,
  inlineClozeSeed: externalInlineClozeSeed,
  onChangeInlineClozeSeed,
  onInlineCardSaved,
  onEvidencePageChange,
  draftStore,
  clozeDraftRef,
  onRequestClose,
  onClose,
  onOpenInLibrary,
  drugMode = false,
  drugDetail = null,
  isLoadingDrug = false,
  drugError = null,
  onOpenDrugInHandbook,
}: MobileEvidenceSheetProps) {
  const titleId = useId();
  const reader = useRef<PdfEvidenceHandle>(null);
  const [page, setPage] = useState<{ seq: number; index: number }>();
  const currentPage = page && page.seq === target?.seq ? page.index : target?.pageIndex;
  const dialogRef = useModal(isOpen);
  const [retry, setRetry] = useState(0);
  const unmountedRef = useRef<boolean>(false);
  const composingRef = useRef<boolean>(false);
  const loadGenRef = useRef<number>(0);
  const openedBookIdRef = useRef<string | null>(null);
  const preserveOnJumpRef = useRef<string | null>(null);
  const activeLibraryBookIdRef = useRef<string | null>(activeLibraryBookId);
  activeLibraryBookIdRef.current = activeLibraryBookId;
  const preserveBookRefRef = useRef(preserveBookRef);
  preserveBookRefRef.current = preserveBookRef;

  const [localInlineClozeSeed, setLocalInlineClozeSeed] = useState<InlineClozeSeed | null>(null);
  const isControlledInlineCloze = onChangeInlineClozeSeed !== undefined;
  const inlineClozeSeed = isControlledInlineCloze
    ? (externalInlineClozeSeed ?? null)
    : localInlineClozeSeed;
  const setInlineClozeSeed = useCallback(
    (next: InlineClozeSeed | null) => {
      if (onChangeInlineClozeSeed) {
        onChangeInlineClozeSeed(next);
      } else {
        setLocalInlineClozeSeed(next);
      }
    },
    [onChangeInlineClozeSeed],
  );
  const inlineClozeSeedRef = useRef<InlineClozeSeed | null>(inlineClozeSeed);
  inlineClozeSeedRef.current = inlineClozeSeed;
  const wasInlineClozeOpenRef = useRef<boolean>(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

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
        openId !== preserveOnJumpRef.current &&
        openId !== preserveBookRefRef.current?.current
      ) {
        closeBookSafely(openId);
      }
      if (preserveBookRefRef.current && preserveBookRefRef.current.current === openId) {
        preserveBookRefRef.current.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    const isNowOpen = Boolean(isOpen && inlineClozeSeed);
    const wasOpen = wasInlineClozeOpenRef.current;
    wasInlineClozeOpenRef.current = isNowOpen;
    if (
      isOpen &&
      wasOpen &&
      !isNowOpen &&
      dialogRef.current?.open &&
      (document.activeElement === document.body ||
        dialogRef.current.contains(document.activeElement))
    ) {
      dialogRef.current.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    }
  }, [dialogRef, inlineClozeSeed, isOpen]);

  // Resolve LibraryBook metadata when opening or changing target.bookId
  useEffect(() => {
    const gen = ++loadGenRef.current;
    composingRef.current = false;
    if (!isControlledInlineCloze) {
      setInlineClozeSeed(null);
    }
    setStatusNotice(null);
    if (!isOpen || drugMode || !target) {
      setBookError(null);
      return;
    }

    setDragOffsetPx(0);
    setIsDragging(false);
    dragStartYRef.current = null;
    dragPointerIdRef.current = null;
    setBookError(null);

    if (matchedBook) {
      setIsLoadingBook(false);
      return;
    }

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
          setBookError(formatActionErrorVi(err, 'Chưa mở được tài liệu PDF. Hãy thử lại.'));
        }
      })
      .finally(() => {
        if (!unmountedRef.current && loadGenRef.current === gen) {
          setIsLoadingBook(false);
        }
      });
  }, [isOpen, drugMode, target?.bookId, target?.seq, matchedBook, retry, isControlledInlineCloze, setInlineClozeSeed]);

  // Manage PDFium open document lifecycle to respect 2-document cap cleanly
  useEffect(() => {
    const prevBookId = openedBookIdRef.current;
    if (!isOpen || drugMode || !target) {
      if (prevBookId) {
        openedBookIdRef.current = null;
        if (
          prevBookId !== activeLibraryBookIdRef.current &&
          prevBookId !== preserveOnJumpRef.current &&
          prevBookId !== preserveBookRefRef.current?.current
        ) {
          closeBookSafely(prevBookId);
        }
        if (preserveBookRefRef.current && preserveBookRefRef.current.current === prevBookId) {
          preserveBookRefRef.current.current = null;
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
  }, [isOpen, drugMode, target?.bookId, resolvedBook]);

  const leaveSection = useSectionLeave();
  const runWithLeaveCheck = useCallback((action: () => void) => {
    leaveSection(() => {
      if (draftStore) draftStore.current = null;
      action();
    });
  }, [draftStore, leaveSection]);

  const closeSheetImmediately = useCallback(() => {
    // Chỉ gỡ thẻ khi biết chắc nó không còn nháp.
    if (!clozeDraftRef || clozeDraftRef.current?.state === 'clean') setInlineClozeSeed(null);
    setStatusNotice(null);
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
  }, [clozeDraftRef, onClose, setInlineClozeSeed]);

  const handleRequestClose = useCallback(() => {
    (onRequestClose ?? runWithLeaveCheck)(closeSheetImmediately);
  }, [closeSheetImmediately, onRequestClose, runWithLeaveCheck]);

  const handleDragStart = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isOpen || event.isPrimary === false || dragPointerIdRef.current !== null) {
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
      setDragOffsetPx(0);
      handleRequestClose();
    } else {
      setDragOffsetPx(0);
    }
  };

  const handleOpenInLibraryClick = () => {
    if (!target || !onOpenInLibrary) {
      return;
    }
    runWithLeaveCheck(() => {
      preserveOnJumpRef.current = target.bookId;
      // Gỡ khung đọc trước, để nơi chuyển màn không hỏi lại nháp vừa bỏ.
      flushSync(() => {
        setInlineClozeSeed(null);
        setStatusNotice(null);
        onClose();
      });
      onOpenInLibrary(
        target.bookId,
        currentPage ?? target.pageIndex,
        currentPage === target.pageIndex ? target.highlightId ?? null : null,
      );
    });
  };

  const activeDrugHead = drugDetail?.heads?.[0];
  const sheetTitle = drugMode
    ? (activeDrugHead?.payload.title ?? 'Thẻ thuốc GMHS')
    : (resolvedBook?.title ?? target?.bookTitle ?? 'Bằng chứng sách gốc');

  return (
      <dialog
        ref={dialogRef}
        onCompositionStart={() => { composingRef.current = true; }}
        onCompositionEnd={() => { composingRef.current = false; }}
        onCancel={event => {
          if (event.target !== event.currentTarget) return;
          event.preventDefault();
          if (composingRef.current) return;
          if (inlineClozeSeedRef.current) {
            requestLeave(() => setInlineClozeSeed(null));
            return;
          }
          if (reader.current?.dismissActiveLayer?.() || reader.current?.dismissSearch()) {
            return;
          }
          handleRequestClose();
        }}
        onKeyDown={event => {
          if (
            event.key !== 'Escape' ||
            event.defaultPrevented ||
            (event.target as Element).closest('dialog') !== event.currentTarget
          ) {
            return;
          }
          event.preventDefault();
          if (event.repeat || shouldIgnoreGlobalShortcut(event.nativeEvent, document.activeElement, composingRef.current) ||
              shouldIgnoreGlobalShortcut(event.nativeEvent, event.target as Element, false)) {
            return;
          }
          if (inlineClozeSeedRef.current) {
            requestLeave(() => setInlineClozeSeed(null));
            return;
          }
          if (reader.current?.dismissActiveLayer?.() || reader.current?.dismissSearch()) {
            return;
          }
          handleRequestClose();
        }}
        onClick={event => {
          const rect = event.currentTarget.getBoundingClientRect();
          if (event.target === event.currentTarget && event.clientY < rect.top) handleRequestClose();
        }}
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
          className="evidence-title evidence-sheet-head flex shrink-0 flex-col border-b"
        >
          <div className="sheet-handle" />
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="evidence-sheet-title-wrap flex min-w-0 flex-1 items-center gap-2">
              {drugMode ? (
                <Pill size={16} className="evidence-sheet-icon" aria-hidden="true" />
              ) : (
                <BookOpen
                  size={16}
                  className="evidence-sheet-icon"
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0 flex-1">
                <h2
                  id={titleId}
                  className="evidence-sheet-title line-clamp-2 break-words text-body font-semibold"
                >
                  {sheetTitle}
                </h2>
                {!drugMode && target && (
                  <p className="evidence-sheet-page num">
                    Trang {(currentPage ?? target.pageIndex) + 1}
                  </p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {drugMode && drugDetail && onOpenDrugInHandbook && (
                <button
                  type="button"
                  onClick={() => {
                    const id = drugDetail.itemId;
                    runWithLeaveCheck(() => {
                      flushSync(() => {
                        setInlineClozeSeed(null);
                        setStatusNotice(null);
                        onClose();
                      });
                      onOpenDrugInHandbook(id);
                    });
                  }}
                  className="ash-btn min-h-touch shrink-0"
                  data-variant="ghost"
                  data-size="sm"
                  aria-label="Mở đầy đủ trong Sổ tay"
                >
                  <ExternalLink size={16} aria-hidden="true" />
                  <span>Sổ tay</span>
                </button>
              )}
              {!drugMode && target && onOpenInLibrary && (
                <button
                  type="button"
                  onClick={handleOpenInLibraryClick}
                  className="ash-btn min-h-touch shrink-0"
                  data-variant="ghost"
                  data-size="sm"
                  aria-label="Mở sách trong Thư viện"
                >
                  <ExternalLink size={16} aria-hidden="true" />
                  <span>Thư viện</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleRequestClose}
                className="ash-btn min-h-touch min-w-12 shrink-0"
                data-variant="ghost"
                data-size="icon"
                data-initial-focus
                aria-label="Đóng khung bằng chứng PDF"
              >
                <X size={16} aria-hidden="true" />
                <span className="sr-only">Đóng</span>
              </button>
            </div>
          </div>
        </div>

        <div className="evidence-body evidence-sheet-body flex min-h-0 flex-1 flex-col overflow-hidden">
          {!isOpen ? null : drugMode ? (
            drugError ? (
              <div className="evidence-alert rounded-lg border p-3 text-label" role="alert">
                {drugError}
              </div>
            ) : isLoadingDrug || !activeDrugHead ? (
              <div className="evidence-placeholder flex h-48 items-center justify-center rounded-lg border border-dashed text-label">
                <span role="status" aria-busy="true">Đang mở chuyên khảo thuốc...</span>
              </div>
            ) : (
              <div className="evidence-drug-scroll" data-testid="mobile-inline-drug-monograph">
                {activeDrugHead.payload.scope && (
                  <p className="evidence-drug-scope">{activeDrugHead.payload.scope}</p>
                )}
                <DrugMonograph
                  body={activeDrugHead.payload}
                  stationKey={`${drugDetail!.itemId}:${activeDrugHead.revisionId}`}
                  compact
                />
              </div>
            )
          ) : !target ? null : bookError ? (
            <div className="evidence-alert rounded-lg border p-3 text-label">
              <p role="alert">{bookError}</p>
              <button
                type="button"
                className="ash-btn min-h-touch mt-2"
                data-variant="secondary"
                onClick={() => setRetry(n => n + 1)}
              >
                Thử lại
              </button>
            </div>
          ) : isLoadingBook || !resolvedBook ? (
            <div className="evidence-placeholder flex h-48 items-center justify-center rounded-lg border border-dashed text-label">
              <span role="status" aria-busy="true">Đang mở tài liệu PDF bằng chứng...</span>
            </div>
          ) : (
            <>
              {target.pageNotice && (currentPage ?? target.pageIndex) === target.pageIndex && (
                <div
                  role="status"
                  className="evidence-approx-notice mb-1 flex shrink-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-label"
                >
                  <span>{target.pageNotice}</span>
                </div>
              )}
              {statusNotice && (
                <div
                  role="status"
                  className="evidence-sheet-status mb-1 flex shrink-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-label"
                >
                  <span>{statusNotice}</span>
                </div>
              )}
              <div className="min-h-0 flex-1">
                <PdfReaderPane
                  book={resolvedBook}
                  compact
                  readOnly={false}
                  evidenceToolbar={true}
                  evidenceRef={reader}
                  draftStore={draftStore}
                  onCurrentPageChange={index => {
                    setPage({ seq: target.seq, index });
                    onEvidencePageChange?.(target.seq, index);
                  }}
                  jumpToPage={target.pageIndex}
                  jumpSeq={target.seq}
                  activeHighlightId={target.highlightId ?? null}
                  onCreateClozeFromHighlight={(hl) => {
                    requestLeave(() => {
                      setStatusNotice(null);
                      setInlineClozeSeed({
                        quotedText: hl.quotedText,
                        extraNote: hl.noteText,
                        bookId: hl.bookId,
                        bookTitle: hl.bookTitle,
                        pageIndex: hl.pageIndex,
                        highlightId: hl.highlightId ?? null,
                        sourceKind: 'libraryHighlight',
                      });
                    });
                  }}
                />
              </div>
            </>
          )}
          {/* Thẻ đang tạo không phụ thuộc sách: sách đang nạp hay lỗi thì vẫn còn. */}
          {isOpen && inlineClozeSeed && (
            <div className="evidence-sheet-drawer-wrap mt-1.5 max-h-[55%] shrink-0 overflow-y-auto rounded-xl border">
              <InlineClozeDrawer
                seed={inlineClozeSeed}
                compact={true}
                draftRef={clozeDraftRef}
                onClose={() => setInlineClozeSeed(null)}
                onSaved={(card) => {
                  setStatusNotice(`Đã tạo thẻ vào ${card.deckName}.`);
                  onInlineCardSaved?.(card);
                }}
              />
            </div>
          )}
        </div>
      </dialog>
  );
}
