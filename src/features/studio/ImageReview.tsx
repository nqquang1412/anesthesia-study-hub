import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { screenPause } from '../../lib/screenPause';
import { isSingleKeyShortcut } from '../../lib/keyboard';
import type { FlashcardReviewItem, SrsRatingCode } from '../../lib/tauriApi';
import { FSRS_RATING_META, getIntervalLabel, useRateLock } from '../flashcards/SwipeableClozeStack';
import './image.css';
import { ReviewPicture } from './ReviewPicture';
import { useImageUrl } from './useImageUrl';

type Face = { png: string; answer?: string; pearl?: string };
type Props = {
  id: string;
  version: number;
  front: string;
  skip: () => void;
  busy: boolean;
  review?: FlashcardReviewItem;
  rate?: (rating: SrsRatingCode) => void;
  /** Mức vừa bấm và đang lưu. */
  pressedRating?: SrsRatingCode | null;
  repeat?: (again: boolean) => void;
  manageCard?: React.ReactNode;
  onFlip?: () => Promise<void>;
};
function validPng(source: string) {
  return typeof source === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(source)
    && source.slice(source.indexOf(',') + 1).length % 4 === 0;
}

export function isImage(source: unknown) {
  return !!source && typeof source === 'object' && 'occlusion' in source;
}
export function ImageReview({ id, version, front, skip, busy, review, rate, pressedRating = null, repeat, onFlip, manageCard }: Props) {
  const [face, setFace] = useState<Face>();
  const url = useImageUrl(face?.png);
  const [error, setError] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const root = useRef<HTMLElement>(null);
  const live = useRef(0);
  const flipping = useRef(false);
  const [loaded, setLoaded] = useState<string>();
  const revealedAt = useRef(0);
  const answerRef = useRef<HTMLParagraphElement>(null);
  const focusAnswer = useRef(false);
  useLayoutEffect(() => {
    // Nút lật đã biến mất: đọc tiếp từ đáp án, trừ khi người học đã sang chỗ khác.
    if (face?.answer === undefined || !focusAnswer.current) return;
    focusAnswer.current = false;
    if (document.activeElement === document.body) answerRef.current?.focus({ preventScroll: true });
  }, [face]);
  const ready = !!url && loaded === url && !error;
  const canRate = ready && face?.answer !== undefined && !busy && !revealing;
  const rateLock = useRateLock(!canRate, pressedRating);
  function grade(action: () => void, pointer: boolean) {
    if (!canRate || (pointer && performance.now() - revealedAt.current < 350)) return;
    action();
  }
  useEffect(() => {
    const seq = ++live.current;
    flipping.current = false;
    setRevealing(false);
    setLoaded(undefined);
    setFace(undefined);
    setError(false);
    void invoke<Face>('studio_image', { id, version, cram: !review, reveal: false })
      .then((data) => {
        if (live.current !== seq) return;
        if (!validPng(data.png) || data.answer != null || data.pearl != null) {
          setError(true);
          return;
        }
        setFace({ png: data.png });
      })
      .catch(() => {
        if (live.current === seq) setError(true);
      });
    return () => {
      live.current++;
    };
  }, [id, version, review]);
  async function flip(fromButton = false) {
    if (busy || flipping.current || !ready || !face || face.answer !== undefined) return;
    const pressedAt = performance.now();
    focusAnswer.current = fromButton;
    flipping.current = true;
    setRevealing(true);
    const seq = ++live.current;
    try {
      const next = await invoke<Face>('studio_image', { id, version, cram: !review, reveal: true });
      if (live.current !== seq) return;
      if (!validPng(next.png) || typeof next.answer !== 'string') {
        setError(true);
        return;
      }
      // Chờ trước khi ghi lượt lật: rời màn lúc này thì chưa có gì thay đổi.
      if (!(await screenPause(pressedAt)) || live.current !== seq) return;
      await onFlip?.();
      if (live.current === seq) {
        setLoaded(undefined);
        revealedAt.current = performance.now();
        setFace(next);
      }
    } catch {
      if (live.current === seq) setError(true);
    } finally {
      if (live.current === seq) {
        flipping.current = false;
        setRevealing(false);
      }
    }
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = document.activeElement;
      if (
        e.repeat ||
        e.defaultPrevented ||
        busy ||
        error ||
        revealing ||
        !face ||
        (el?.closest('button,[role=button]') && e.key === ' ')
      )
        return;
      if (Array.from(document.querySelectorAll('dialog[open]')).some((d) => !d.contains(root.current)))
        return;
      if (isSingleKeyShortcut(e, ' ', el, false)) {
        e.preventDefault();
        void flip();
      } else if (
        canRate &&
        rate &&
        /^[1-4]$/.test(e.key) &&
        isSingleKeyShortcut(e, e.key, el, false)
      ) {
        e.preventDefault();
        rate(Number(e.key) as SrsRatingCode);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  return (
    <section className="oc-review" ref={root} aria-label="Ôn thẻ ảnh">
      <div className="oc-material">
        <div className="oc-prompt">
          <small>{review?.card.deckName ?? 'Ôn cấp tốc'} · Thẻ ảnh</small>
          <h2 tabIndex={-1}>{front}</h2>
          {!error && face && face.answer === undefined && <p>Quan sát vùng màu cam rồi tự trả lời.</p>}
        </div>
        {!error && face && url && (
          <ReviewPicture key={face.answer === undefined ? 'question' : 'answer'}
            url={url} alt={face.answer === undefined ? 'Hình đã che vùng hỏi' : 'Hình sau khi lật thẻ'}
            loaded={() => setLoaded(url)} failed={() => setError(true)} />
        )}
        <div className="oc-prompt oc-feedback">
          {error ? (
            <p role="alert">Không thể kiểm tra ảnh. Hãy đồng bộ lại hoặc khôi phục bản sao lưu trước khi chấm.</p>
          ) : !face ? (
            <p>Đang kiểm tra ảnh…</p>
          ) : face.answer !== undefined && (
            <>
              <p ref={answerRef} tabIndex={-1} className="oc-answer">{face.answer}</p>
              {face.pearl && (
                <aside>
                  <strong>Mẹo lâm sàng</strong>
                  <p>{face.pearl}</p>
                </aside>
              )}
            </>
          )}
          {manageCard}
          {manageCard && !error && face?.answer !== undefined && (
            <button type="button" className="ash-btn review-manage min-h-touch" data-variant="ghost" disabled={busy || revealing} onClick={skip}>
              Bỏ qua
            </button>
          )}
        </div>
      </div>
      <div className="oc-dock">
        {!error && face && (face.answer === undefined ? (
          <button type="button" className="ash-btn min-h-touch" data-variant="primary" disabled={!ready || busy || revealing} onClick={(e) => void flip(document.activeElement === e.currentTarget)}>
            Hiện đáp án
          </button>
        ) : (
          <>
            {review ? (
              <div className="oc-ratings">
                {FSRS_RATING_META.map((r) => (
                  <button
                    type="button"
                    className="rate-btn min-h-touch"
                    key={r.rating}
                    {...rateLock(r.rating)}
                    onClick={(e) => grade(() => rate?.(r.rating), e.detail > 0)}
                  >
                    {r.label}
                    <small className="num">{getIntervalLabel(review.intervalPreviews, r.rating)}</small>
                  </button>
                ))}
              </div>
            ) : (
              <div className="studio-filters">
                <button type="button" className="ash-btn min-h-touch" data-variant="secondary" disabled={!canRate} onClick={e => grade(() => repeat?.(true), e.detail > 0)}>
                  Ôn lại
                </button>
                <button type="button" className="ash-btn min-h-touch" data-variant="primary" disabled={!canRate} onClick={e => grade(() => repeat?.(false), e.detail > 0)}>
                  Đã nhớ
                </button>
              </div>
            )}
          </>
        ))}
        {(!manageCard || error || face?.answer === undefined) && (
          <button type="button" className="ash-btn min-h-touch" data-variant="ghost" disabled={busy || revealing} onClick={skip}>
            Bỏ qua
          </button>
        )}
      </div>
    </section>
  );
}
