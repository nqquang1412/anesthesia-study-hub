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
      className="pdf-quick-pill lib-surface-card-strong absolute bottom-3 left-1/2 z-(--z-modal) flex max-w-[min(100%-24px,calc(100vw-1.5rem))] -translate-x-1/2 flex-wrap items-center gap-1.5 border px-2.5 py-1.5 shadow-lg"
    >
      <div className="flex items-center gap-1" role="group" aria-label="Tô nhanh 5 màu">
        {HIGHLIGHT_COLOR_OPTIONS.map((option) => (
          <button
            key={option.key}
            type="button"
            data-testid={`quick-hl-${option.key}`}
            data-hl-color={option.key}
            data-preferred={preferredColor === option.key ? 'true' : undefined}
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
            className="pdf-quick-swatch inline-flex min-h-touch min-w-12 items-center justify-center rounded-full border motion-safe:transition-transform motion-safe:hover:scale-110"
          >
            <span
              data-hl-color={option.key}
              className="lib-hl-swatch h-3.5 w-3.5 rounded-full"
              aria-hidden="true"
            />
          </button>
        ))}
      </div>

      <span
        className="lib-divider-v h-4 w-px shrink-0"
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
        className="ash-btn min-h-touch px-2.5 text-label"
        data-variant="ghost"
        data-size="sm"
      >
        <Copy size={12} aria-hidden="true" />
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
        className="ash-btn min-h-touch min-w-12 shrink-0 px-3 text-label font-medium"
        data-variant="secondary"
        data-size="sm"
      >
        <Highlighter size={12} aria-hidden="true" />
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
          className="ash-btn min-h-touch min-w-12 shrink-0 px-3 text-label font-medium"
          data-variant="primary"
          data-size="sm"
        >
          <Sparkles size={12} aria-hidden="true" />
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
        className="ash-btn min-h-touch min-w-12 rounded-full"
        data-variant="ghost"
        data-size="icon"
      >
        <X size={12} aria-hidden="true" />
      </button>
    </div>
  );
}
