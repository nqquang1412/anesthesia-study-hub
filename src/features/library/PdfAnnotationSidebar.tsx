import { Highlighter, Plus, Trash2, X } from 'lucide-react';
import { useBackLayer } from '../../lib/backStack';
import { useDraftGuard } from '../../components/ConfirmDialog';
import { useImperativeHandle, type MutableRefObject, type Ref } from 'react';
import type { LibraryHighlight, NormalizedRect } from '../../lib/tauriApi';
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
  // Nội dung lúc mở, để biết nháp đã sửa hay chưa.
  base: { colorKey: HighlightColorKey; noteText: string; termTags: string[] };
}

export interface HighlightEditor {
  id: symbol;
  version: number;
  draft: HighlightDraft;
  customTagInput: string;
}

export interface HighlightWrite {
  editor: HighlightEditor | null; // Tô nhanh không mở khung.
  before?: LibraryHighlight;
  kind: 'save' | 'delete' | 'cloze';
  result: Promise<{ saved: LibraryHighlight | void } | { error: unknown }>;
}

export interface HighlightDraftState {
  bookId: string;
  editor: HighlightEditor | null;
  writes: HighlightWrite[];
  waiting: HighlightEditor[]; // Lưu lỗi khi nháp khác đang mở.
}

export type HighlightDraftStore = MutableRefObject<HighlightDraftState | null>;

export function isDraftDirty({ base, ...draft }: HighlightDraft, customTagInput: string): boolean {
  return draft.noteText !== base.noteText || draft.colorKey !== base.colorKey ||
    JSON.stringify(draft.termTags) !== JSON.stringify(base.termTags) || !!customTagInput;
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
  guardRef?: Ref<(leave: () => void) => void>;
  panelRef?: Ref<HTMLDivElement>;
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
  guardRef,
  panelRef,
  onSelectColor,
  onNoteChange,
  onToggleTag,
  onCustomTagInputChange,
  onAddCustomTag,
  onDeleteHighlight,
  onCreateClozeFromDraft,
  onSaveHighlight,
}: PdfAnnotationSidebarProps) {
  const dirty = !!highlightDraft && isDraftDirty(highlightDraft, customTagInput);
  const guard = useDraftGuard(dirty, !!highlightDraft && isSavingHighlight);
  const dismiss = () => guard(onCloseDraft);
  useBackLayer(!!highlightDraft, () => {
    dismiss();
    return 'handled';
  });
  useImperativeHandle(guardRef, () => guard);
  if (!highlightDraft) {
    return null;
  }

  const fields = (
    <div className="annotation-fields flex min-h-0 flex-col gap-2.5 overflow-y-auto px-4 pt-2.5 md:gap-3 md:pt-3">
      <div className="flex shrink-0 items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-label font-medium">
          <Highlighter size={16} className="lib-text-accent" aria-hidden="true" />
          <span className="font-serif">
            {highlightDraft.mode === 'create'
              ? `Đánh dấu đoạn trích (trang ${highlightDraft.pageIndex + 1})`
              : `Chỉnh sửa highlight (trang ${highlightDraft.pageIndex + 1})`}
          </span>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Đóng khung ghi chú highlight"
          className="ash-btn min-h-touch min-w-12"
          data-variant="ghost"
          data-size="icon"
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="lib-surface-card shrink-0 rounded-lg border px-2.5 py-1.5">
        <p className="reading-copy lib-text-secondary line-clamp-2 text-label">
          {highlightDraft.quotedText}
        </p>
      </div>

      {/* 5 Highlight Colors */}
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {HIGHLIGHT_COLOR_OPTIONS.map((option) => {
          const selected = highlightDraft.colorKey === option.key;
          return (
            <button
              key={option.key}
              type="button"
              data-hl-color={option.key}
              aria-pressed={selected}
              onClick={() => onSelectColor(option.key)}
              className="ash-btn lib-hl-color-btn min-h-touch px-2.5 text-label"
              data-variant="secondary"
            >
              <span
                data-hl-color={option.key}
                className="lib-hl-swatch h-3 w-3 rounded-full"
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
        placeholder="Ghi chú lề lâm sàng..."
        aria-label="Ghi chú lề"
        className="lib-input w-full shrink-0 rounded-lg border p-2.5 text-label outline-none"
      />

      {/* Term Tags + Suggestions */}
      <div className="flex shrink-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {highlightDraft.termTags.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => onToggleTag(tag)}
              className="ash-btn pdf-tag-selected min-h-touch px-2 text-label"
              data-variant="secondary"
              data-size="sm"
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
                className="ash-btn pdf-tag-suggested min-h-touch border-dashed px-2 text-label"
                data-variant="secondary"
                data-size="sm"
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
            className="lib-input min-h-touch min-w-0 flex-1 rounded-lg border px-2.5 text-label outline-none"
          />
          <button
            type="button"
            onClick={onAddCustomTag}
            className="ash-btn min-h-touch"
            data-variant="ghost"
          >
            <Plus size={16} aria-hidden="true" />
            <span>Thêm thẻ</span>
          </button>
        </div>
        {highlightDraft.mode === 'create' && (
          <span className="lib-badge-text lib-text-muted">
            Thẻ thuật ngữ giúp lọc và ôn tập trong Kho tri thức.
          </span>
        )}
      </div>
    </div>
  );

  return (
    <div
      ref={panelRef}
      onBlur={() => onSetComposingState(false)}
      tabIndex={-1}
      role="dialog"
      aria-label="Tạo hoặc chỉnh sửa highlight và ghi chú lề"
      className="pdf-annotation ime-form lib-surface-sidebar-strong z-(--z-status) flex max-h-[72%] max-w-full flex-col gap-2.5 overflow-hidden border-t pb-2.5 md:gap-3 md:pb-3"
    >
      {fields}
      <div className="annotation-footer ime-actions flex shrink-0 flex-wrap items-start gap-(--space-8) border-t px-(--space-16) py-(--space-8)">
        {highlightDraft.mode === 'edit' && highlightDraft.highlightId && (
          <button
            type="button"
            disabled={isSavingHighlight}
            onClick={() => onDeleteHighlight(highlightDraft.highlightId!)}
            className="ash-btn lib-danger-btn min-h-touch min-w-12 shrink-0"
            data-variant="ghost"
            title="Xóa highlight"
          >
            <Trash2 size={16} aria-hidden="true" />
            <span>Xóa highlight</span>
          </button>
        )}

        <div className="annotation-actions flex min-w-0 flex-1 flex-wrap items-center justify-end gap-(--space-8)">
          {canCreateCloze && (
            <button
              type="button"
              disabled={isSavingHighlight}
              onClick={onCreateClozeFromDraft}
              className="ash-btn min-h-touch"
              data-variant="secondary"
            >
              {highlightDraft.mode === 'edit' ? 'Tạo thẻ Cloze' : 'Lưu & Tạo Cloze'}
            </button>
          )}
          <button
            type="button"
            onClick={dismiss}
            className="ash-btn min-h-touch"
            data-variant="ghost"
          >
            Hủy
          </button>
          <button
            type="button"
            disabled={isSavingHighlight}
            onClick={onSaveHighlight}
            className="ash-btn min-h-touch"
            data-variant="primary"
          >
            {isSavingHighlight ? 'Đang lưu...' : 'Lưu highlight'}
          </button>
        </div>
      </div>
    </div>
  );
}
