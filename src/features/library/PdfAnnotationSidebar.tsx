import { Highlighter, Plus, Trash2, X } from 'lucide-react';
import { useDraftBack } from '../../app/ConfirmDialog';
import { useImperativeHandle, useLayoutEffect, useRef, type MutableRefObject, type Ref } from 'react';
import type { NormalizedRect } from '../../lib/tauriApi';
import { HIGHLIGHT_COLOR_OPTIONS, type HighlightColorKey } from './PdfPageCanvas';

export interface HighlightDraft {
  mode: 'create' | 'edit';
  highlightId?: string;
  pageIndex: number;
  rects: NormalizedRect[];
  quotedText: string;
  colorKey: HighlightColorKey;
  noteText: string;
  termTags: string[];
  suggestedTags: string[];
}

export interface PdfAnnotationSidebarProps {
  highlightDraft: HighlightDraft | null;
  customTagInput: string;
  isSavingHighlight: boolean;
  canCreateCloze: boolean;
  composingRef: MutableRefObject<boolean>;
  isComposing: boolean;
  onSetComposingState: (composing: boolean) => void;
  onCloseDraft: () => void;
  dismissRef?: Ref<() => void>;
  onSelectColor: (colorKey: HighlightColorKey) => void;
  onNoteChange: (noteText: string) => void;
  onToggleTag: (tag: string) => void;
  onCustomTagInputChange: (val: string) => void;
  onAddCustomTag: () => void;
  onDeleteHighlight: (highlightId: string) => void;
  onCreateClozeFromDraft: () => void;
  onSaveHighlight: () => void;
}

export function PdfAnnotationSidebar({
  highlightDraft,
  customTagInput,
  isSavingHighlight,
  canCreateCloze,
  composingRef,
  isComposing,
  onSetComposingState,
  onCloseDraft,
  dismissRef,
  onSelectColor,
  onNoteChange,
  onToggleTag,
  onCustomTagInputChange,
  onAddCustomTag,
  onDeleteHighlight,
  onCreateClozeFromDraft,
  onSaveHighlight,
}: PdfAnnotationSidebarProps) {
  const original = useRef(highlightDraft);
  useLayoutEffect(() => {
    original.current = highlightDraft;
  }, [highlightDraft?.mode, highlightDraft?.highlightId, highlightDraft?.pageIndex, highlightDraft?.quotedText]);
  const before = original.current;
  const dirty = !!highlightDraft && !!before && (
    highlightDraft.noteText !== before.noteText || highlightDraft.colorKey !== before.colorKey ||
    JSON.stringify(highlightDraft.termTags) !== JSON.stringify(before.termTags) || !!customTagInput
  );
  const dismiss = useDraftBack(!!highlightDraft, dirty, onCloseDraft, isSavingHighlight);
  useImperativeHandle(dismissRef, () => dismiss, [dismiss]);
  if (!highlightDraft) {
    return null;
  }

  const fields = (
    <div className="annotation-fields contents">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs font-medium">
          <Highlighter size={14} style={{ color: 'var(--accent)' }} aria-hidden="true" />
          <span>
            {highlightDraft.mode === 'create'
              ? `Đánh dấu đoạn trích (trang ${highlightDraft.pageIndex + 1})`
              : `Chỉnh sửa highlight (trang ${highlightDraft.pageIndex + 1})`}
          </span>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Đóng khung ghi chú highlight"
          className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-md md:min-h-7 md:min-w-7"
          style={{ color: 'var(--text-muted)' }}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      <p
        className="reading-copy line-clamp-2 rounded-md border px-2.5 py-1.5 text-xs"
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--bg-card)',
          color: 'var(--text-secondary)',
        }}
      >
        {highlightDraft.quotedText}
      </p>

      {/* 5 Highlight Colors */}
      <div className="flex flex-wrap items-center gap-2">
        {HIGHLIGHT_COLOR_OPTIONS.map((option) => {
          const selected = highlightDraft.colorKey === option.key;
          return (
            <button
              key={option.key}
              type="button"
              data-hl-color={option.key}
              aria-pressed={selected}
              onClick={() => onSelectColor(option.key)}
              className="inline-flex min-h-12 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium md:min-h-9"
              style={{
                backgroundColor: selected ? 'var(--bg-card)' : 'var(--bg-recessed)',
                borderColor: selected ? option.swatchVar : 'var(--border)',
                color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              <span
                className="h-3 w-3 rounded-full"
                style={{ backgroundColor: option.swatchVar }}
                aria-hidden="true"
              />
              <span>{option.label}</span>
            </button>
          );
        })}
      </div>

      {/* Margin Note */}
      <textarea
        rows={2}
        value={highlightDraft.noteText}
        onChange={(e) => onNoteChange(e.target.value)}
        onCompositionStart={() => onSetComposingState(true)}
        onCompositionEnd={() => onSetComposingState(false)}
        placeholder="Ghi chú lề lâm sàng (tiếng Việt Telex/VNI an toàn)..."
        aria-label="Ghi chú lề"
        className="w-full rounded-lg border p-2.5 text-xs outline-none"
        style={{
          backgroundColor: 'var(--bg-card)',
          borderColor: 'var(--border-strong)',
          color: 'var(--text-primary)',
        }}
      />

      {/* Term Tags + Suggestions */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {highlightDraft.termTags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => onToggleTag(tag)}
              className="inline-flex min-h-12 items-center gap-1 rounded-md border px-2 text-xs font-medium md:min-h-8"
              style={{
                backgroundColor: 'var(--accent-soft)',
                borderColor: 'var(--accent)',
                color: 'var(--text-primary)',
              }}
              title="Bấm để gỡ thẻ thuật ngữ"
            >
              <span>{tag}</span>
              <X size={12} aria-hidden="true" />
            </button>
          ))}
          {highlightDraft.suggestedTags
            .filter(
              (sug) =>
                !highlightDraft.termTags.some((t) => t.toLowerCase() === sug.toLowerCase()),
            )
            .map((sug) => (
              <button
                key={sug}
                type="button"
                onClick={() => onToggleTag(sug)}
                className="inline-flex min-h-12 items-center gap-1 rounded-md border border-dashed px-2 text-xs md:min-h-8"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-secondary)',
                }}
                title="Gợi ý thuật ngữ từ trích đoạn"
              >
                <Plus size={12} aria-hidden="true" />
                <span>{sug}</span>
              </button>
            ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={customTagInput}
            onChange={(e) => onCustomTagInputChange(e.target.value)}
            onCompositionStart={() => onSetComposingState(true)}
            onCompositionEnd={() => onSetComposingState(false)}
            onKeyDown={(e) => {
              if (
                composingRef.current ||
                isComposing ||
                e.nativeEvent.isComposing ||
                e.keyCode === 229
              ) {
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                onAddCustomTag();

              }
            }}
            placeholder="Thêm thẻ thuật ngữ (ví dụ: Đường thở khó)..."
            aria-label="Thêm thẻ thuật ngữ"
            className="min-h-12 min-w-0 flex-1 rounded-lg border px-2.5 text-xs outline-none md:min-h-9"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />
          <button
            type="button"
            onClick={onAddCustomTag}
            className="ghost-btn md:h-9"
          >
            <Plus size={13} aria-hidden="true" />
            <span>Thêm thẻ</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div
      role="dialog"
      aria-label="Tạo hoặc chỉnh sửa highlight và ghi chú lề"
      className="pdf-annotation ime-form flex max-h-[50%] max-w-full shrink-0 flex-col gap-2.5 overflow-y-auto border-t px-4 py-2.5 pb-24 md:max-h-[45%] md:gap-3 md:py-3 md:pb-3"
      style={{
        borderColor: 'var(--border-strong)',
        backgroundColor: 'var(--bg-sidebar)',
      }}
    >
      {fields}
      <div className="annotation-footer ime-actions flex flex-wrap items-center justify-between gap-2">
        {highlightDraft.mode === 'edit' && highlightDraft.highlightId ? (
          <button
            type="button"
            disabled={isSavingHighlight}
            onClick={() => onDeleteHighlight(highlightDraft.highlightId!)}
            className="ghost-btn md:h-9"
            style={{ color: 'var(--danger)' }}
          >
            <Trash2 size={13} aria-hidden="true" />
            <span>Xóa highlight</span>
          </button>
        ) : (
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Thẻ thuật ngữ giúp lọc và ôn tập trong Kho tri thức.
          </span>
        )}

        <div className="flex flex-wrap items-center gap-2">
          {canCreateCloze && (
            <button
              type="button"
              disabled={isSavingHighlight}
              onClick={onCreateClozeFromDraft}
              className="secondary-btn md:h-9"
            >
              {highlightDraft.mode === 'edit' ? 'Tạo thẻ Cloze' : 'Lưu & Tạo Cloze'}
            </button>
          )}
          <button
            type="button"
            onClick={dismiss}
            className="ghost-btn md:h-9"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={isSavingHighlight}
            onClick={onSaveHighlight}
            className="primary-btn md:h-9"
          >
            {isSavingHighlight ? 'Đang lưu...' : 'Lưu highlight'}
          </button>
        </div>
      </div>
    </div>
  );
}
