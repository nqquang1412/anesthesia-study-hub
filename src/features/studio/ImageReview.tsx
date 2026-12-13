import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { isSingleKeyShortcut } from '../../lib/keyboard';
import type { FlashcardReviewItem, SrsRatingCode } from '../../lib/tauriApi';
import { FSRS_RATING_META, getIntervalLabel } from '../flashcards/SwipeableClozeStack';
import './image.css';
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
  repeat?: (again: boolean) => void;
  onFlip?: () => Promise<void>;
};
export function isImage(source: unknown) {
  return !!source && typeof source === 'object' && 'occlusion' in source;
}
export function ImageReview({ id, version, front, skip, busy, review, rate, repeat, onFlip }: Props) {
  const [face, setFace] = useState<Face>();
  const url = useImageUrl(face?.png);
  const [error, setError] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [revealing, setRevealing] = useState(false);
  const root = useRef<HTMLElement>(null);
  const live = useRef(0);
  useEffect(() => {
    const seq = ++live.current;
    setFace(undefined);
    setError(false);
    void invoke<Face>('studio_image', { id, version, cram: !review, reveal: false })
      .then((data) => {
        if (live.current === seq) setFace(data);
      })
      .catch(() => {
        if (live.current === seq) setError(true);
      });
    return () => {
      live.current++;
    };
  }, [id, version, review]);
  async function flip() {
    if (busy || revealing || !face || face.answer !== undefined) return;
    setRevealing(true);
    const seq = ++live.current;
    try {
      const next = await invoke<Face>('studio_image', { id, version, cram: !review, reveal: true });
      if (live.current !== seq) return;
      await onFlip?.();
      if (live.current === seq) setFace(next);
    } catch {
      if (live.current === seq) setError(true);
    } finally {
      if (live.current === seq) setRevealing(false);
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
        face.answer !== undefined &&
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
      <div className="oc-picture">
        <div className="oc-scroll">
          {!error && face && url && (
            <img
              style={{ width: zoom * 100 + '%' }}
              src={url}
              alt={face.answer === undefined ? 'Hình đã che vùng hỏi' : 'Hình sau khi lật thẻ'}
              onError={() => setError(true)}
            />
          )}
        </div>
        <div className="studio-filters">
          <button
            className="ghost-btn"
            disabled={zoom <= 1}
            onClick={() => setZoom(zoom - 0.5)}
            aria-label="Thu nhỏ"
          >
            −
          </button>
          <span>{zoom * 100}%</span>
          <button
            className="ghost-btn"
            disabled={zoom >= 4}
            onClick={() => setZoom(zoom + 0.5)}
            aria-label="Phóng to"
          >
            +
          </button>
        </div>
      </div>
      <div className="oc-prompt">
        <small>{review?.card.deckName ?? 'Ôn cấp tốc'} · Thẻ ảnh</small>
        <h2>{front}</h2>
        {error ? (
          <p role="alert">
            Không thể kiểm tra ảnh. Hãy đồng bộ lại hoặc khôi phục bản sao lưu trước khi chấm.
          </p>
        ) : !face ? (
          <p>Đang kiểm tra ảnh…</p>
        ) : face.answer === undefined ? (
          <>
            <p>Quan sát vùng màu cam rồi tự trả lời.</p>
            <button className="primary-btn" disabled={busy || revealing} onClick={() => void flip()}>
              Hiện đáp án
            </button>
          </>
        ) : (
          <>
            <p className="oc-answer">{face.answer}</p>
            {face.pearl && (
              <aside>
                <strong>Clinical Pearl</strong>
                <p>{face.pearl}</p>
              </aside>
            )}
            {review ? (
              <div className="oc-ratings">
                {FSRS_RATING_META.map((r) => (
                  <button
                    className="rate-btn"
                    key={r.rating}
                    disabled={busy}
                    onClick={() => rate?.(r.rating)}
                  >
                    {r.label}
                    <small>{getIntervalLabel(review.intervalPreviews, r.rating)}</small>
                  </button>
                ))}
              </div>
            ) : (
              <div className="studio-filters">
                <button className="secondary-btn" disabled={busy} onClick={() => repeat?.(true)}>
                  Ôn lại
                </button>
                <button className="primary-btn" disabled={busy} onClick={() => repeat?.(false)}>
                  Đã nhớ
                </button>
              </div>
            )}
          </>
        )}
        <button className="ghost-btn" disabled={busy || revealing} onClick={skip}>
          Bỏ qua
        </button>
      </div>
    </section>
  );
}
