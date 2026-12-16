import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
} from 'react';
import type { PdfPageMetrics, PdfTocItem } from '../../lib/tauriApi';
import { clampPage } from './PdfReaderToolbar';
import { resolveActiveTocTitle } from './pdfReadingTone';

export interface PdfBottomScrubberProps {
  bookId: string;
  visiblePage: number;
  pageCount: number;
  pageJumpInput: string;
  currentMetrics?: PdfPageMetrics;
  tocItems?: readonly PdfTocItem[];
  hudVisible: boolean;
  immersiveTouch: boolean;
  composingRef: MutableRefObject<boolean>;
  isComposing: boolean;
  onSetComposingState: (composing: boolean) => void;
  onChangePage: (pageIndex: number) => void;
  onPageJumpInputChange: (val: string) => void;
  onPageJumpSubmit: (event: FormEvent) => void;
  onResetPageJumpInput: () => void;
}

export function PdfBottomScrubber({
  bookId,
  visiblePage,
  pageCount,
  pageJumpInput,
  currentMetrics,
  tocItems = [],
  hudVisible,
  immersiveTouch,
  composingRef,
  isComposing,
  onSetComposingState,
  onChangePage,
  onPageJumpInputChange,
  onPageJumpSubmit,
  onResetPageJumpInput,
}: PdfBottomScrubberProps) {
  const safePageCount = Math.max(1, pageCount);
  const [scrubPage, setScrubPage] = useState<number | null>(null);
  const isDraggingRef = useRef(false);
  const pendingScrubRef = useRef<number | null>(null);

  useEffect(() => {
    setScrubPage(null);
    pendingScrubRef.current = null;
    isDraggingRef.current = false;
  }, [bookId, pageCount]);

  useEffect(() => {
    if (immersiveTouch && !hudVisible) {
      setScrubPage(null);
      pendingScrubRef.current = null;
      isDraggingRef.current = false;
    }
  }, [immersiveTouch, hudVisible]);

  const activeScrubPage = scrubPage !== null ? clampPage(scrubPage, safePageCount) : null;
  const displayPage = activeScrubPage ?? clampPage(visiblePage, safePageCount);
  const progressPct = Math.max(
    1,
    Math.min(100, Math.round(((displayPage + 1) / safePageCount) * 100)),
  );
  const printedSuffix =
    currentMetrics?.label && currentMetrics.label !== String(visiblePage + 1)
      ? ` (${currentMetrics.label})`
      : '';
  const scrubChapterTitle =
    activeScrubPage !== null ? resolveActiveTocTitle(tocItems, activeScrubPage) : null;

  const commitScrub = () => {
    const wasDragging = isDraggingRef.current;
    isDraggingRef.current = false;
    const pending = pendingScrubRef.current;
    pendingScrubRef.current = null;
    setScrubPage(null);
    if (wasDragging && pending !== null) {
      onChangePage(pending);
    }
  };

  return (
    <>
      <div
        role="region"
        aria-label="Điều hướng trang PDF"
        data-hud-hidden={immersiveTouch && !hudVisible ? 'true' : undefined}
        aria-hidden={(immersiveTouch && !hudVisible) || undefined}
        inert={immersiveTouch && !hudVisible ? true : undefined}
        className="pdf-scrubber-bar"
      >
        {activeScrubPage !== null && (
          <div data-testid="pdf-scrubber-bubble" role="status" className="pdf-scrubber-bubble">
            <span className="font-mono tabular-nums font-medium">
              Tr. {activeScrubPage + 1} / {pageCount}
            </span>
            {scrubChapterTitle && (
              <span className="truncate opacity-85">· {scrubChapterTitle}</span>
            )}
          </div>
        )}

        <button
          type="button"
          disabled={visiblePage <= 0}
          onClick={() => onChangePage(visiblePage - 1)}
          aria-label="Trang trước"
          className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-xl px-2 text-xs font-medium disabled:opacity-40 md:min-h-9 md:min-w-9"
          style={{ color: 'var(--text-primary)' }}
        >
          <ChevronLeft size={17} aria-hidden="true" />
        </button>

        <input
          type="range"
          data-testid="pdf-page-scrubber"
          aria-label="Tua nhanh trang sách"
          className="pdf-scrubber-range"
          min={1}
          max={safePageCount}
          value={displayPage + 1}
          onPointerDown={() => {
            isDraggingRef.current = true;
          }}
          onTouchStart={() => {
            isDraggingRef.current = true;
          }}
          onPointerUp={commitScrub}
          onPointerCancel={commitScrub}
          onTouchEnd={commitScrub}
          onTouchCancel={commitScrub}
          onBlur={commitScrub}
          onChange={(e) => {
            const next = clampPage(Number(e.target.value) - 1, safePageCount);
            pendingScrubRef.current = next;
            setScrubPage(next);
            if (!isDraggingRef.current) {
              pendingScrubRef.current = null;
              setScrubPage(null);
              onChangePage(next);
            }
          }}
        />

        <form onSubmit={onPageJumpSubmit} className="pdf-scrubber-jump">
          <input
            type="text"
            inputMode="text"
            value={pageJumpInput}
            onChange={(e) => onPageJumpInputChange(e.target.value)}
            onCompositionStart={() => onSetComposingState(true)}
            onCompositionEnd={() => onSetComposingState(false)}
            onKeyDown={(e: ReactKeyboardEvent<HTMLInputElement>) => {
              if (
                composingRef.current ||
                isComposing ||
                e.nativeEvent.isComposing ||
                e.keyCode === 229
              ) {
                return;
              }
              if (e.key === 'Escape') {
                onResetPageJumpInput();
                e.currentTarget.blur();
              }
            }}
            aria-label="Nhảy tới số trang hoặc nhãn trang in"
            title="Nhập số trang PDF hoặc nhãn trang in (ví dụ: iv, 42)"
            className="font-mono tabular-nums min-h-12 w-14 rounded-lg border px-1.5 text-center text-xs outline-none md:min-h-8"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />
          <span
            className="pdf-page-count font-mono tabular-nums text-xs"
            style={{ color: 'var(--text-muted)' }}
          >
            / {pageCount}
            {printedSuffix && <span className="pdf-scrubber-printed-label">{printedSuffix}</span>}
          </span>
        </form>

        <button
          type="button"
          disabled={visiblePage >= pageCount - 1}
          onClick={() => onChangePage(visiblePage + 1)}
          aria-label="Trang sau"
          className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-xl px-2 text-xs font-medium disabled:opacity-40 md:min-h-9 md:min-w-9"
          style={{ color: 'var(--text-primary)' }}
        >
          <ChevronRight size={17} aria-hidden="true" />
        </button>
      </div>

      {immersiveTouch && !hudVisible && (
        <div data-testid="pdf-whisper-footer" className="pdf-whisper-footer" aria-hidden="true">
          <div className="pdf-whisper-track">
            <div className="pdf-whisper-fill" style={{ width: `${progressPct}%` }} />
          </div>
          <span className="font-mono tabular-nums text-[11px]">
            {visiblePage + 1} / {pageCount}
            {printedSuffix}
          </span>
        </div>
      )}
    </>
  );
}
