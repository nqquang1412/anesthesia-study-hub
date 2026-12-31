import { BookOpen, ExternalLink, Image as ImageIcon, RotateCcw } from 'lucide-react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { useScreenChange } from '../../lib/screenPause';
import { busyButtonProps, useDelayedBusy } from '../../lib/useDelayedBusy';
import { tickSwipeThreshold } from '../../lib/androidTouch';
import { buildFlashcardMediaUrl } from '../../lib/protocol';
import type {
  FlashcardReviewItem,
  RatingIntervalPreview,
  SrsRatingCode,
} from '../../lib/tauriApi';
import { parseClozeSegments } from './cloze';
import { describeClozeCardLabel } from './reviewFeedback';
import './clozeReview.css';

export const SWIPE_TAP_MAX_PX = 6;
export const SWIPE_COMMIT_THRESHOLD_PX = 56;

export interface FsrsRatingMetaItem {
  rating: SrsRatingCode;
  label: string;
}

export const FSRS_RATING_META: readonly FsrsRatingMetaItem[] = [
  { rating: 1, label: 'Lại' },
  { rating: 2, label: 'Khó' },
  { rating: 3, label: 'Tốt' },
  { rating: 4, label: 'Dễ' },
];

export function safeBuildFlashcardMediaUrl(sha256: string): string | null {
  try {
    return buildFlashcardMediaUrl(sha256);
  } catch {
    return null;
  }
}

export function getIntervalLabel(
  previews: readonly RatingIntervalPreview[],
  rating: SrsRatingCode,
): string {
  return previews.find((item) => item.rating === rating)?.labelVi ?? '';
}

/**
 * Khóa nút đang giữ tiêu điểm sẽ thả tiêu điểm về body trong lúc lưu và TalkBack đọc lại từ đầu trang (#293).
 * Vì vậy nút chấm vừa bấm không khóa; ref ở FlashcardsView chặn ghi lặp.
 */
export function useRateLock(locked: boolean, pressed: SrsRatingCode | null) {
  const showBusy = useDelayedBusy(pressed !== null);
  return (rating: SrsRatingCode) => ({
    disabled: locked && rating !== pressed,
    ...busyButtonProps(showBusy && rating === pressed),
  });
}

// Nút lật biến mất sau khi bấm: đưa tiêu điểm sang nhóm chấm, chưa chọn sẵn mức nào để tránh chấm nhầm.
export function useRatingsFocus() {
  const pending = useRef(false);
  const attach = useCallback((group: HTMLDivElement | null) => {
    if (!group || !pending.current) return;
    pending.current = false;
    if (document.activeElement === document.body) group.focus();
  }, []);
  const fromReveal = (event: ReactMouseEvent<HTMLButtonElement>) => {
    pending.current = document.activeElement === event.currentTarget;
  };
  return { attach, fromReveal };
}

export function ClozeContentText({
  template,
  revealed,
}: {
  template: string;
  revealed: boolean;
}) {
  const segments = parseClozeSegments(template);
  if (segments.length === 0) {
    return <span>{template}</span>;
  }
  return (
    <>
      {segments.map((seg, idx) =>
        seg.kind === 'blank' ? (
          <span key={`cloze-${idx}`} className="cloze-blank mx-0.5">
            {revealed ? seg.answer : seg.hint ? `[${seg.hint}]` : '[...]'}
          </span>
        ) : (
          <span key={`cloze-${idx}`}>{seg.text}</span>
        ),
      )}
    </>
  );
}

export interface SwipeableClozeStackProps {
  items: FlashcardReviewItem[];
  isRevealed?: boolean;
  isSubmitting?: boolean;
  /** Mức vừa bấm và đang lưu; vuốt cũng đặt giá trị này nhưng khi đó mọi nút đều khóa. */
  pressedRating?: SrsRatingCode | null;
  onRevealChange?: (revealed: boolean) => void;
  onCommitStateChange?: (committing: boolean) => void;
  onRate: (cardId: string, rating: SrsRatingCode) => void | boolean | Promise<void | boolean>;
  manageCard?: React.ReactNode;
  onJumpToQuestion?: (questionId: number) => void;
  onJumpToLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
}

function resolveSwipeRating(dx: number, dy: number): SrsRatingCode | null {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < SWIPE_COMMIT_THRESHOLD_PX || absX < 2 * absY) return null;
  return dx < 0 ? 1 : 3;
}

const ANSWER_SPOKEN_MS = 3000;

/**
 * Lời báo đáp án sau khi lật. TalkBack chỉ đọc đoạn đầu của một vùng báo gồm nhiều phần tử,
 * nên cả câu nằm trong một chuỗi. Chuỗi rỗng trước khi lật và tự xóa sau khi báo,
 * để vuốt qua màn không gặp lại đáp án lần thứ hai.
 */
export function AnswerAnnouncement({ card, revealed }: {
  card: FlashcardReviewItem['card'];
  revealed: boolean;
}) {
  const [spoken, setSpoken] = useState<{ id: string; text: string } | null>(null);
  const latest = useRef(card);
  latest.current = card;
  useEffect(() => {
    if (!revealed) {
      setSpoken(null);
      return;
    }
    const { id, cardType, clozeTemplate, front, back, extraNote } = latest.current;
    const answer = cardType === 'cloze'
      ? parseClozeSegments(clozeTemplate ?? front).map(seg => seg.kind === 'blank' ? seg.answer : seg.text).join('')
      : back;
    const spokenAnswer = answer.trimEnd();
    const gap = /[.!?…]$/.test(spokenAnswer) ? ' ' : '. ';
    setSpoken({ id, text: [spokenAnswer, extraNote].filter(Boolean).join(gap) });
    const timer = window.setTimeout(() => setSpoken(null), ANSWER_SPOKEN_MS);
    return () => window.clearTimeout(timer);
  }, [card.id, revealed]);
  return (
    <p className="sr-only" aria-live="polite" aria-atomic="true" data-testid="flashcard-answer-spoken">
      {revealed && spoken?.id === card.id ? spoken.text : ''}
    </p>
  );
}

function resolvePreviewHint(dx: number, dy: number): string | null {
  if (Math.abs(dx) < 24 || Math.abs(dx) < 2 * Math.abs(dy)) return null;
  const grade = dx < 0 ? 'Lại' : 'Tốt';
  return resolveSwipeRating(dx, dy) === null
    ? `Vuốt thêm để chọn “${grade}”`
    : `Thả để chấm “${grade}”`;
}

export function SwipeableClozeStack({
  items,
  isRevealed: controlledRevealed,
  isSubmitting = false,
  pressedRating = null,
  onRevealChange,
  onCommitStateChange,
  onRate,
  manageCard,
  onJumpToQuestion,
  onJumpToLibrary,
}: SwipeableClozeStackProps) {
  const topItem = items[0] ?? null;
  const topCardId = topItem?.card.id ?? null;

  const [internalRevealed, setInternalRevealed] = useState<boolean>(false);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [commitState, setCommitState] = useState<{
    token: number;
    cardId: string;
    direction: 'left' | 'right';
  } | null>(null);

  const unmountedRef = useRef<boolean>(false);
  const committingRef = useRef<boolean>(false);
  const commitTokenRef = useRef<number>(0);
  const onCommitStateChangeRef = useRef(onCommitStateChange);
  onCommitStateChangeRef.current = onCommitStateChange;
  const pointerStartRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
    scrolling: boolean;
    ticked: boolean;
  } | null>(null);
  const revealedAt = useRef(0);
  const ratingsFocus = useRatingsFocus();
  const changeScreen = useScreenChange(topCardId ?? '');
  const lastPointerTapAtRef = useRef<number>(0);

  const isRevealed = controlledRevealed ?? internalRevealed;
  const isCommitting = commitState !== null && commitState.cardId === topCardId;
  const isLocked = isSubmitting || isCommitting;
  const rateLock = useRateLock(isLocked, isCommitting ? null : pressedRating);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (committingRef.current) {
        committingRef.current = false;
        onCommitStateChangeRef.current?.(false);
      }
    };
  }, []);

  useEffect(() => {
    setInternalRevealed(false);
    setDragOffset({ x: 0, y: 0 });
    setIsDragging(false);
    commitTokenRef.current += 1;
    setCommitState(null);
    if (committingRef.current) {
      committingRef.current = false;
      onCommitStateChangeRef.current?.(false);
    }
    pointerStartRef.current = null;
    lastPointerTapAtRef.current = 0;
  }, [topCardId, topItem]);

  const setRevealed = (next: boolean) => {
    if (next) revealedAt.current = performance.now();
    if (controlledRevealed === undefined) {
      setInternalRevealed(next);
    }
    onRevealChange?.(next);
  };

  if (!topItem) {
    return null;
  }

  const { card, intervalPreviews } = topItem;
  const cardTypeLabel = describeClozeCardLabel(topItem);

  const clearCommitFor = (token: number) => {
    if (commitTokenRef.current !== token) {
      return;
    }
    if (committingRef.current) {
      committingRef.current = false;
      onCommitStateChangeRef.current?.(false);
    }
    if (!unmountedRef.current) {
      setCommitState((curr) => (curr?.token === token ? null : curr));
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isLocked || committingRef.current) {
      return;
    }
    if (pointerStartRef.current || e.isPrimary === false) {
      pointerStartRef.current = null;
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      lastPointerTapAtRef.current = performance.now();
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) {
      return;
    }
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest?.('button, a')) {
      return;
    }
    pointerStartRef.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      scrolling: false,
      ticked: false,
    };
    setIsDragging(true);
    setDragOffset({ x: 0, y: 0 });
    if (typeof e.currentTarget.setPointerCapture === 'function') {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Synthetic pointer events in jsdom do not register active pointer IDs.
      }
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = pointerStartRef.current;
    if (!start || start.pointerId !== e.pointerId) {
      return;
    }
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dy) > SWIPE_TAP_MAX_PX && Math.abs(dy) > Math.abs(dx)) {
      start.scrolling = true;
    }
    if (start.scrolling) {
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      return;
    }
    if (!isRevealed) return;
    setDragOffset({ x: dx, y: dy });
    if (!start.ticked && !isLocked && resolveSwipeRating(dx, dy) !== null) {
      start.ticked = true;
      tickSwipeThreshold();
    }
  };

  const finishPointer = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const start = pointerStartRef.current;
    if (!start || start.pointerId !== e.pointerId) {
      return;
    }
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const distance = Math.hypot(dx, dy);

    pointerStartRef.current = null;
    if (
      typeof e.currentTarget.hasPointerCapture === 'function' &&
      e.currentTarget.hasPointerCapture(e.pointerId) &&
      typeof e.currentTarget.releasePointerCapture === 'function'
    ) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer event errors in tests
      }
    }

    lastPointerTapAtRef.current = performance.now();
    if (cancelled || start.scrolling) {
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      return;
    }

    if (distance <= SWIPE_TAP_MAX_PX) {
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      if (!isLocked && !committingRef.current) {
        setRevealed(!isRevealed);
      }
      return;
    }

    if (!isRevealed || isLocked || committingRef.current) {
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      return;
    }

    const rating = resolveSwipeRating(dx, dy);
    if (rating === null) {
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      return;
    }

    // Vuốt rất nhanh có thể chỉ qua ngưỡng ở sự kiện nhả tay.
    if (!start.ticked) tickSwipeThreshold();
    const direction: 'left' | 'right' = rating === 1 ? 'left' : 'right';
    const commitCardId = card.id;
    const token = ++commitTokenRef.current;
    committingRef.current = true;
    onCommitStateChangeRef.current?.(true);
    // Gắn is-committing vào DOM trước khi gọi onRate để thẻ bay ra theo hướng vuốt và khóa tương tác ngay.
    flushSync(() => {
      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      setCommitState({ token, cardId: commitCardId, direction });
    });

    let result: void | boolean | Promise<void | boolean>;
    try {
      result = onRate(commitCardId, rating);
    } catch {
      clearCommitFor(token);
      return;
    }

    if (result && typeof (result as Promise<unknown>).then === 'function') {
      // Luôn nhả is-committing khi Promise kết thúc (trả true, trả false, undefined hay reject).
      void (result as Promise<void | boolean>).then(
        () => {
          clearCommitFor(token);
        },
        () => {
          clearCommitFor(token);
        },
      );
    } else {
      clearCommitFor(token);
    }
  };

  const handleCardClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isLocked || committingRef.current) return;
    if (
      lastPointerTapAtRef.current > 0 &&
      performance.now() - lastPointerTapAtRef.current < 400
    ) {
      lastPointerTapAtRef.current = 0;
      return;
    }
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest?.('button, a')) {
      return;
    }
    setRevealed(!isRevealed);
  };

  const handleCardKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.ctrlKey || e.metaKey || e.altKey || isLocked || committingRef.current || e.repeat || e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      setRevealed(!isRevealed);
    }
  };

  const previewBadge =
    isDragging && isRevealed && !isLocked ? resolvePreviewHint(dragOffset.x, dragOffset.y) : null;
  const previewDirection: 'left' | 'right' = dragOffset.x < 0 ? 'left' : 'right';
  const previewReady =
    previewBadge !== null && resolveSwipeRating(dragOffset.x, dragOffset.y) !== null;

  return (
    <div className="flex flex-col gap-4">
      <div className="swipe-arena" data-committing={isCommitting ? 'true' : undefined}>
        {items.length >= 3 && <div className="swipe-layer-3 ash-paper-surface" aria-hidden="true" />}
        {items.length >= 2 && <div className="swipe-layer-2 ash-paper-surface" aria-hidden="true" />}

        <div
          role="group"
          tabIndex={0}
          data-testid="swipe-front-card"
          data-card-id={card.id}
          aria-label={isRevealed ? 'Đã hiện đáp án. Chọn mức ôn bên dưới' : 'Chạm thẻ để lật đáp án'}
          className={[
            'swipe-front-card ash-paper-surface overflow-y-auto',
            isRevealed ? 'is-revealed' : '',
            isDragging ? 'is-dragging' : '',
            isCommitting ? 'is-committing' : '',
            isCommitting && commitState ? `is-committing-${commitState.direction}` : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={{
            touchAction: 'pan-y',
            userSelect: isRevealed ? 'none' : undefined,
            transform: isDragging
              ? `translate3d(${dragOffset.x}px, 0, 0)`
              : undefined,
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => finishPointer(e, false)}
          onPointerCancel={(e) => finishPointer(e, true)}
          onLostPointerCapture={(e) => finishPointer(e, true)}
          onClick={handleCardClick}
          onKeyDown={handleCardKeyDown}
        >
          <div className="flex flex-wrap items-center gap-2 text-label">
            <span className="fc-deck-badge rounded-sm px-2 py-0.5 font-medium">
              {card.deckName}
            </span>
            <span className="fc-text-muted num" data-testid="flashcard-card-type">
              {cardTypeLabel}
            </span>
            {card.imageRefs.length > 0 && (
              <span className="fc-text-muted inline-flex items-center gap-1 tabular-nums">
                <ImageIcon size={12} aria-hidden="true" />
                <span>{card.imageRefs.length} ảnh</span>
              </span>
            )}
          </div>

          <div
            key={card.id}
            className="cloze-content fc-card-enter reading-copy my-auto flex flex-col gap-3 py-2"
          >
            {card.cardType === 'cloze' ? (
              <div className="fc-text-primary text-reading leading-7 font-normal">
                <ClozeContentText
                  template={card.clozeTemplate ?? card.front}
                  revealed={isRevealed}
                />
              </div>
            ) : (
              <>
                <div className="fc-text-primary text-reading leading-7 font-medium">
                  {card.front}
                </div>
                {isRevealed && (
                  <div className="fc-back-divider border-t pt-3 text-body leading-6">
                    {card.back}
                  </div>
                )}
              </>
            )}

            {isRevealed && card.extraNote && (
              <p className="cloze-note">
                {card.extraNote}
              </p>
            )}

            {isRevealed && card.imageRefs.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {card.imageRefs.map((ref) => {
                  const mediaUrl = safeBuildFlashcardMediaUrl(ref.sha256);
                  if (!mediaUrl) {
                    return null;
                  }
                  return (
                    <img
                      key={ref.sha256}
                      src={mediaUrl}
                      alt={ref.caption ?? 'Ảnh minh họa thẻ ghi nhớ'}
                      className="fc-border max-h-28 rounded-lg border object-contain"
                    />
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <span className="fc-text-muted inline-flex items-center gap-1.5 text-label">
              <RotateCcw size={12} aria-hidden="true" />
              <span>
                {isRevealed
                  ? 'Vuốt trái để ôn lại, vuốt phải nếu nhớ tốt'
                  : 'Chạm thẻ để lật đáp án'}
              </span>
            </span>

            <div className="flex flex-wrap items-center gap-2">
              {manageCard}
              {card.sourceQuestionId !== null && onJumpToQuestion && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToQuestion(card.sourceQuestionId!);
                  }}
                  className="ash-btn min-h-touch"
                  data-variant="ghost"
                  data-size="sm"
                >
                  <ExternalLink size={12} aria-hidden="true" />
                  <span>Mở câu hỏi nguồn</span>
                </button>
              )}
              {card.bookId !== null && card.pageIndex !== null && onJumpToLibrary && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToLibrary(card.bookId!, card.pageIndex!, card.sourceHighlightId);
                  }}
                  className="ash-btn min-h-touch"
                  data-variant="ghost"
                  data-size="sm"
                >
                  <BookOpen size={12} aria-hidden="true" />
                  <span>Mở trang PDF nguồn</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {!isRevealed ? (
        <button
          type="button"
          className="ash-btn swipe-reveal-btn min-h-touch w-full justify-center"
          data-variant="primary"
          data-size="lg"
          disabled={isLocked}
          onClick={(event) => {
            ratingsFocus.fromReveal(event);
            changeScreen(() => setRevealed(true));
          }}
        >
          Hiện đáp án
        </button>
      ) : (
        <div className={`swipe-rate-dock${previewBadge ? ' has-hint' : ''}`}>
          {previewBadge && (
            <span
              className={`cloze-swipe-hint is-${previewDirection}${previewReady ? ' is-ready' : ''}`}
              role="status"
            >
              {previewBadge}
            </span>
          )}
          <div ref={ratingsFocus.attach} tabIndex={-1} className="mobile-rate-grid" role="group" aria-label="Chấm mức độ nhớ FSRS-5">
            {FSRS_RATING_META.map((item) => {
              const intervalLabel = getIntervalLabel(intervalPreviews, item.rating);
              return (
                <button
                  key={item.rating}
                  type="button"
                  {...rateLock(item.rating)}
                  onClick={e => {
                    if (isLocked || committingRef.current) return;
                    if (e.detail > 0 && performance.now() - revealedAt.current < 350) return;
                    void onRate(card.id, item.rating);
                  }}
                  className="mobile-rate-btn min-h-touch min-w-12 px-2 py-2"
                >
                  <span className="font-medium">
                    {item.rating} · {item.label}
                  </span>
                  <span className="fc-text-muted num text-label">
                    {intervalLabel}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      <AnswerAnnouncement card={card} revealed={isRevealed} />
    </div>
  );
}
