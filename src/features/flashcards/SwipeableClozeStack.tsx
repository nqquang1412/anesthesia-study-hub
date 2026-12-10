import { BookOpen, ExternalLink, Image as ImageIcon, RotateCcw } from 'lucide-react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { buildFlashcardMediaUrl } from '../../lib/protocol';
import type {
  FlashcardReviewItem,
  RatingIntervalPreview,
  SrsRatingCode,
} from '../../lib/tauriApi';
import { parseClozeSegments } from './cloze';

export const SWIPE_TAP_MAX_PX = 6;
export const SWIPE_COMMIT_THRESHOLD_PX = 56;

export interface FsrsRatingMetaItem {
  rating: SrsRatingCode;
  label: string;
  directionLabel: string;
}

export const FSRS_RATING_META: readonly FsrsRatingMetaItem[] = [
  { rating: 1, label: 'Lại', directionLabel: 'Vuốt trái' },
  { rating: 2, label: 'Khó', directionLabel: 'Vuốt xuống' },
  { rating: 3, label: 'Tốt', directionLabel: 'Vuốt phải' },
  { rating: 4, label: 'Dễ', directionLabel: 'Vuốt lên' },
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
  onRevealChange?: (revealed: boolean) => void;
  onRate: (cardId: string, rating: SrsRatingCode) => void | Promise<void>;
  onJumpToQuestion?: (questionId: number) => void;
  onJumpToLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
}

function resolveSwipeRating(dx: number, dy: number): SrsRatingCode | null {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < SWIPE_COMMIT_THRESHOLD_PX && absY < SWIPE_COMMIT_THRESHOLD_PX) {
    return null;
  }
  if (absX >= absY) {
    return dx <= -SWIPE_COMMIT_THRESHOLD_PX ? 1 : 3;
  }
  return dy <= -SWIPE_COMMIT_THRESHOLD_PX ? 4 : 2;
}

function resolvePreviewHint(dx: number, dy: number): string | null {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < 24 && absY < 24) {
    return null;
  }
  if (absX >= absY) {
    return dx < 0 ? '1 · Lại' : '3 · Tốt';
  }
  return dy < 0 ? '4 · Dễ' : '2 · Khó';
}

export function SwipeableClozeStack({
  items,
  isRevealed: controlledRevealed,
  isSubmitting = false,
  onRevealChange,
  onRate,
  onJumpToQuestion,
  onJumpToLibrary,
}: SwipeableClozeStackProps) {
  const topItem = items[0] ?? null;
  const topCardId = topItem?.card.id ?? null;

  const [internalRevealed, setInternalRevealed] = useState<boolean>(false);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const pointerStartRef = useRef<{
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const lastPointerTapAtRef = useRef<number>(0);

  const isRevealed = controlledRevealed ?? internalRevealed;

  useEffect(() => {
    setInternalRevealed(false);
    setDragOffset({ x: 0, y: 0 });
    setIsDragging(false);
    pointerStartRef.current = null;
    lastPointerTapAtRef.current = 0;
  }, [topCardId]);

  const setRevealed = (next: boolean) => {
    if (controlledRevealed === undefined) {
      setInternalRevealed(next);
    }
    onRevealChange?.(next);
  };

  if (!topItem) {
    return null;
  }

  const { card, intervalPreviews } = topItem;

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isSubmitting) {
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
    setDragOffset({
      x: e.clientX - start.x,
      y: e.clientY - start.y,
    });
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
    setIsDragging(false);
    setDragOffset({ x: 0, y: 0 });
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

    if (cancelled) {
      return;
    }

    if (distance <= SWIPE_TAP_MAX_PX) {
      lastPointerTapAtRef.current = performance.now();
      setRevealed(!isRevealed);
      return;
    }

    if (!isRevealed || isSubmitting) {
      return;
    }

    const rating = resolveSwipeRating(dx, dy);
    if (rating !== null) {
      void onRate(card.id, rating);
    }
  };

  const handleCardClick = (e: React.MouseEvent<HTMLDivElement>) => {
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
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      setRevealed(!isRevealed);
    }
  };

  const previewBadge = isDragging && isRevealed ? resolvePreviewHint(dragOffset.x, dragOffset.y) : null;
  const rotationDeg = Math.max(-10, Math.min(10, dragOffset.x * 0.04));

  return (
    <div className="flex flex-col gap-4">
      <div className="swipe-arena">
        {items.length >= 3 && <div className="swipe-layer-3" aria-hidden="true" />}
        {items.length >= 2 && <div className="swipe-layer-2" aria-hidden="true" />}

        <div
          role="button"
          tabIndex={0}
          data-testid="swipe-front-card"
          aria-label={isRevealed ? 'Thẻ đã lật đáp án, vuốt 4 hướng để chấm FSRS' : 'Chạm thẻ để lật đáp án'}
          className={[
            'swipe-front-card overflow-y-auto',
            isRevealed ? 'is-revealed' : '',
            isDragging ? 'is-dragging' : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={{
            touchAction: isRevealed ? 'none' : 'pan-y',
            userSelect: isRevealed ? 'none' : undefined,
            transform: isDragging
              ? `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0) rotate(${rotationDeg}deg)`
              : 'translate3d(0, 0, 0)',
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={(e) => finishPointer(e, false)}
          onPointerCancel={(e) => finishPointer(e, true)}
          onClick={handleCardClick}
          onKeyDown={handleCardKeyDown}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className="rounded-md px-2 py-0.5 font-medium"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                {card.deckName}
              </span>
              <span style={{ color: 'var(--text-muted)' }}>
                {card.cardType === 'cloze' ? 'Cloze' : 'Thẻ cơ bản'}
              </span>
              {card.imageRefs.length > 0 && (
                <span
                  className="inline-flex items-center gap-1 tabular-nums"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <ImageIcon size={12} aria-hidden="true" />
                  <span>{card.imageRefs.length} ảnh</span>
                </span>
              )}
            </div>

            {previewBadge ? (
              <span
                className="rounded-md border px-2 py-0.5 font-mono text-xs font-medium tabular-nums"
                style={{
                  borderColor: 'var(--accent)',
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                {previewBadge}
              </span>
            ) : (
              <span className="font-mono text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {items.length} thẻ còn lại
              </span>
            )}
          </div>

          <div className="my-auto flex flex-col gap-3 py-2">
            {card.cardType === 'cloze' ? (
              <div
                className="text-base leading-7 font-normal"
                style={{ color: 'var(--text-primary)' }}
              >
                <ClozeContentText
                  template={card.clozeTemplate ?? card.front}
                  revealed={isRevealed}
                />
              </div>
            ) : (
              <>
                <div
                  className="text-base leading-7 font-medium"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {card.front}
                </div>
                {isRevealed && (
                  <div
                    className="border-t pt-3 text-sm leading-6"
                    style={{
                      borderColor: 'var(--border)',
                      color: 'var(--text-secondary)',
                    }}
                  >
                    {card.back}
                  </div>
                )}
              </>
            )}

            {isRevealed && card.extraNote && (
              <p className="m-0 text-xs leading-5" style={{ color: 'var(--text-muted)' }}>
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
                      className="max-h-28 rounded-lg border object-contain"
                      style={{ borderColor: 'var(--border)' }}
                    />
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <span className="inline-flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              <RotateCcw size={12} aria-hidden="true" />
              <span>
                {isRevealed
                  ? 'Vuốt trái (Lại) · xuống (Khó) · phải (Tốt) · lên (Dễ)'
                  : 'Chạm thẻ để lật đáp án'}
              </span>
            </span>

            <div className="flex flex-wrap items-center gap-2">
              {card.sourceQuestionId !== null && onJumpToQuestion && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToQuestion(card.sourceQuestionId!);
                  }}
                  className="ghost-btn min-h-12 px-3 text-xs md:min-h-8"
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
                  className="ghost-btn min-h-12 px-3 text-xs md:min-h-8"
                >
                  <BookOpen size={12} aria-hidden="true" />
                  <span>Mở trang PDF nguồn</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mobile-rate-grid" role="group" aria-label="Chấm mức độ nhớ FSRS-5">
        {FSRS_RATING_META.map((item) => {
          const intervalLabel = getIntervalLabel(intervalPreviews, item.rating);
          return (
            <button
              key={item.rating}
              type="button"
              disabled={isSubmitting}
              onClick={() => void onRate(card.id, item.rating)}
              className="mobile-rate-btn min-h-12 min-w-12 px-2 py-2 disabled:opacity-50"
            >
              <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                {item.rating} · {item.label}
              </span>
              <span
                className="font-mono text-[11px] tabular-nums"
                style={{ color: 'var(--text-muted)' }}
              >
                {intervalLabel}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
