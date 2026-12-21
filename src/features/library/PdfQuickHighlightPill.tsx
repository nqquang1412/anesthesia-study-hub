import { Copy, Highlighter, Sparkles, X } from 'lucide-react';
import type { MutableRefObject } from 'react';
import type { NormalizedRect } from '../../lib/tauriApi';
import { HIGHLIGHT_COLOR_OPTIONS, type HighlightColorKey } from './PdfPageCanvas';

export interface PendingTouchSelection {
  pageIndex: number;
  quotedText: string;
  rects: NormalizedRect[];
}

export interface PdfQuickHighlightPillProps {
  visible: boolean;
  pendingTouchSelection: PendingTouchSelection | null;
  pendingTouchRef: MutableRefObject<PendingTouchSelection | null>;
  capturingTouchBtnRef: MutableRefObject<boolean>;
  preferredColor: HighlightColorKey;
  isSavingHighlight: boolean;
  onQuickCreateHighlight: (
    target: PendingTouchSelection,
    colorKey: HighlightColorKey,
  ) => void;
  onClearNativeSelection: () => void;
  onOpenHighlightDraft: (target: PendingTouchSelection) => void;
  onQuickCreateCloze?: (target: PendingTouchSelection) => void;
}

export function PdfQuickHighlightPill({
  visible,
  pendingTouchSelection,
  pendingTouchRef,
  capturingTouchBtnRef,
  preferredColor,
  isSavingHighlight,
  onQuickCreateHighlight,
  onClearNativeSelection,
  onOpenHighlightDraft,
  onQuickCreateCloze,
}: PdfQuickHighlightPillProps) {
  if (!visible || !pendingTouchSelection) {
    return null;
  }

  return (
    <div
      data-testid="pdf-selection-popover"
      onMouseUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute bottom-3 left-1/2 z-(--z-modal) flex max-w-[min(100%-24px,calc(100vw-1.5rem))] -translate-x-1/2 flex-wrap items-center gap-1.5 rounded-full border px-2.5 py-1.5 shadow-lg"
      style={{
        borderColor: 'var(--border-strong)',
        backgroundColor: 'var(--bg-card)',
      }}
    >
      <div className="flex items-center gap-1" role="group" aria-label="Tô nhanh 5 màu">
        {HIGHLIGHT_COLOR_OPTIONS.map((option) => (
          <button
            key={option.key}
            type="button"
            data-testid={`quick-hl-${option.key}`}
            disabled={isSavingHighlight}
            aria-label={`Highlight nhanh màu ${option.label}`}
            title={`Highlight nhanh màu ${option.label}`}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              capturingTouchBtnRef.current = true;
            }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              capturingTouchBtnRef.current = true;
            }}
            onTouchStart={(e) => {
              e.stopPropagation();
              capturingTouchBtnRef.current = true;
            }}
            onClick={(e) => {
              e.stopPropagation();
              const captured = pendingTouchRef.current ?? pendingTouchSelection;
              if (captured) {
                onQuickCreateHighlight(captured, option.key);
              }
            }}
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-full border transition-transform hover:scale-110 md:h-7 md:w-7 md:min-h-7 md:min-w-7"
            style={{
              borderColor: preferredColor === option.key ? option.swatchVar : 'var(--border)',
              backgroundColor: 'var(--bg-recessed)',
            }}
          >
            <span
              className="h-3.5 w-3.5 rounded-full"
              style={{ backgroundColor: option.swatchVar }}
              aria-hidden="true"
            />
          </button>
        ))}
      </div>

      <span
        className="h-4 w-px shrink-0"
        style={{ backgroundColor: 'var(--border)' }}
        aria-hidden="true"
      />

      <button
        type="button"
        aria-label="Sao chép đoạn đã chọn"
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          capturingTouchBtnRef.current = true;
        }}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          capturingTouchBtnRef.current = true;
        }}
        onClick={(e) => {
          e.stopPropagation();
          const captured = pendingTouchRef.current ?? pendingTouchSelection;
          if (captured) {
            void Promise.resolve(navigator.clipboard?.writeText(captured.quotedText)).catch(
              () => {},
            );
          }
          onClearNativeSelection();
        }}
        className="ghost-btn min-h-12 px-2.5 text-xs md:min-h-7"
      >
        <Copy size={13} aria-hidden="true" />
        <span>Sao chép</span>
      </button>

      <button
        type="button"
        data-testid={`touch-highlight-btn-${pendingTouchSelection.pageIndex}`}
        onPointerDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          capturingTouchBtnRef.current = true;
        }}
        onMouseDown={(e) => {
          e.preventDefault();
          e.stopPropagation();
          capturingTouchBtnRef.current = true;
        }}
        onTouchStart={(e) => {
          e.stopPropagation();
          capturingTouchBtnRef.current = true;
        }}
        onClick={(e) => {
          e.stopPropagation();
          const captured = pendingTouchRef.current ?? pendingTouchSelection;
          onClearNativeSelection();
          if (captured) {
            onOpenHighlightDraft(captured);
          }
        }}
        className="secondary-btn min-h-12 min-w-12 shrink-0 px-3 text-xs font-medium md:min-h-7 md:min-w-0"
      >
        <Highlighter size={13} aria-hidden="true" />
        <span>Tạo highlight</span>
      </button>

      {onQuickCreateCloze && (
        <button
          type="button"
          data-testid={`touch-cloze-btn-${pendingTouchSelection.pageIndex}`}
          disabled={isSavingHighlight}
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            capturingTouchBtnRef.current = true;
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            capturingTouchBtnRef.current = true;
          }}
          onTouchStart={(e) => {
            e.stopPropagation();
            capturingTouchBtnRef.current = true;
          }}
          onClick={(e) => {
            e.stopPropagation();
            const captured = pendingTouchRef.current ?? pendingTouchSelection;
            if (captured) {
              onQuickCreateCloze(captured);
            }
          }}
          className="primary-btn min-h-12 min-w-12 shrink-0 px-3 text-xs font-medium md:min-h-7 md:min-w-0"
        >
          <Sparkles size={13} aria-hidden="true" />
          <span>Tạo Cloze</span>
        </button>
      )}

      <button
        type="button"
        aria-label="Bỏ chọn văn bản"
        onClick={(e) => {
          e.stopPropagation();
          onClearNativeSelection();
        }}
        className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-full md:h-7 md:w-7 md:min-h-7 md:min-w-7"
        style={{ color: 'var(--text-muted)' }}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
}
