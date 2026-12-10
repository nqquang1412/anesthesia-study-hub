import { BookOpen, Bookmark, ExternalLink, Highlighter, Layers, X } from 'lucide-react';
import { type TermEvidenceItem, type TermSourceKind } from '../../lib/tauriApi';

export interface TermInspectorCardProps {
  term: string;
  items: readonly TermEvidenceItem[];
  isLoading?: boolean;
  errorMessage?: string | null;
  compact?: boolean;
  onOpenEvidence: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
  onOpenInLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
  onCreateFlashcardFromTerm?: (term: string, item?: TermEvidenceItem) => void;
  onClose?: () => void;
}

function getSourceMeta(kind: TermSourceKind): {
  label: string;
  quoteLabel: string;
  noteLabel: string;
} {
  switch (kind) {
    case 'highlightTag':
      return {
        label: 'Highlight PDF',
        quoteLabel: 'Trích đoạn nguyên văn',
        noteLabel: 'Ghi chú lề',
      };
    case 'clozeAnswer':
      return {
        label: 'Thẻ Cloze',
        quoteLabel: 'Mẫu thẻ nguyên văn',
        noteLabel: 'Ghi chú bổ sung',
      };
    case 'basicCardFront':
      return {
        label: 'Thẻ Cơ bản',
        quoteLabel: 'Mặt trước',
        noteLabel: 'Mặt sau',
      };
    case 'bookmark':
      return {
        label: 'Dấu trang PDF',
        quoteLabel: 'Nhãn dấu trang',
        noteLabel: 'Ghi chú',
      };
  }
}

function SourceIcon({ kind }: { kind: TermSourceKind }) {
  switch (kind) {
    case 'highlightTag':
      return <Highlighter size={13} style={{ color: 'var(--accent)' }} aria-hidden="true" />;
    case 'clozeAnswer':
    case 'basicCardFront':
      return <Layers size={13} style={{ color: 'var(--info)' }} aria-hidden="true" />;
    case 'bookmark':
      return <Bookmark size={13} style={{ color: 'var(--warn)' }} aria-hidden="true" />;
  }
}

export function TermInspectorCard({
  term,
  items,
  isLoading = false,
  errorMessage = null,
  compact = false,
  onOpenEvidence,
  onOpenInLibrary,
  onCreateFlashcardFromTerm,
  onClose,
}: TermInspectorCardProps) {
  return (
    <div
      className="flex min-w-0 flex-col gap-3 rounded-xl border"
      style={{
        padding: compact ? '14px' : '18px',
        backgroundColor: 'var(--bg-card)',
        borderColor: compact ? 'var(--info)' : 'var(--border)',
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              className="truncate text-sm font-semibold"
              style={{ color: 'var(--text-primary)' }}
            >
              {term}
            </h3>
            <span
              className="keycap"
              style={{ color: 'var(--info)', borderColor: 'var(--info)' }}
            >
              Kho cá nhân
            </span>
          </div>
          <p
            className="font-mono tabular-nums mt-0.5 text-xs"
            style={{ color: 'var(--text-muted)' }}
          >
            {isLoading ? 'Đang tra cứu...' : `${items.length} dẫn chứng nguyên văn`}
          </p>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bảng thuật ngữ"
            className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-lg border md:min-h-8 md:min-w-8"
            style={{
              backgroundColor: 'var(--bg-raised)',
              borderColor: 'var(--border)',
              color: 'var(--text-muted)',
            }}
          >
            <X size={15} aria-hidden="true" />
          </button>
        )}
      </div>

      {errorMessage && (
        <div
          className="rounded-lg border px-3 py-2 text-xs"
          style={{
            borderColor: 'var(--danger)',
            backgroundColor: 'var(--danger-soft)',
            color: 'var(--danger)',
          }}
        >
          {errorMessage}
        </div>
      )}

      {isLoading ? (
        <div
          className="rounded-lg border border-dashed p-3 text-xs"
          style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
        >
          Đang tra cứu dẫn chứng từ highlight, thẻ ghi nhớ và dấu trang...
        </div>
      ) : items.length === 0 ? (
        <div
          className="flex flex-col items-start gap-2.5 rounded-lg border border-dashed p-3 text-xs"
          style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
        >
          <span>Chưa có dẫn chứng cá nhân cho thuật ngữ này trong highlight, thẻ ghi nhớ hoặc dấu trang.</span>
          {onCreateFlashcardFromTerm && (
            <button
              type="button"
              onClick={() => onCreateFlashcardFromTerm(term)}
              className="secondary-btn min-h-12 px-3 text-xs md:h-8 md:min-h-8"
            >
              <Layers size={13} aria-hidden="true" />
              <span>Tạo Flashcard</span>
            </button>
          )}
        </div>
      ) : (
        <div
          className={`flex flex-col gap-2.5 ${compact ? 'max-h-60 overflow-y-auto pr-0.5' : ''}`}
        >
          {items.map((item) => {
            const meta = getSourceMeta(item.sourceKind);
            const hasPdfTarget = item.bookId !== null && item.pageIndex !== null;
            return (
              <article
                key={`${item.sourceKind}:${item.sourceId}`}
                className="flex flex-col gap-2 rounded-lg border p-3"
                style={{
                  borderColor: 'var(--border)',
                  backgroundColor: 'var(--bg-page)',
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className="inline-flex items-center gap-1.5 text-xs font-medium"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <SourceIcon kind={item.sourceKind} />
                    <span>{meta.label}</span>
                  </span>

                  {(item.bookTitle || item.pageIndex !== null) && (
                    <span
                      className="font-mono tabular-nums truncate text-[11px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {item.bookTitle ?? 'Sách PDF'}
                      {item.pageIndex !== null ? ` · tr. ${item.pageIndex + 1}` : ''}
                    </span>
                  )}
                </div>

                {item.extraContext && (
                  <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Bộ thẻ: {item.extraContext}
                  </div>
                )}

                {item.quoteText && (
                  <div className="flex flex-col gap-1">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {meta.quoteLabel}
                    </span>
                    <p
                      className="reading-copy m-0 text-xs"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {item.quoteText}
                    </p>
                  </div>
                )}

                {item.noteText && (
                  <div
                    className="flex flex-col gap-0.5 rounded-md border-l-2 px-2.5 py-1.5"
                    style={{
                      borderColor: 'var(--accent)',
                      backgroundColor: 'var(--bg-recessed)',
                    }}
                  >
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {meta.noteLabel}
                    </span>
                    <p
                      className="m-0 text-xs"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {item.noteText}
                    </p>
                  </div>
                )}

                {(hasPdfTarget || onCreateFlashcardFromTerm) && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {hasPdfTarget && item.bookId !== null && item.pageIndex !== null && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenEvidence(item.bookId!, item.pageIndex!, item.highlightId)
                        }
                        className="primary-btn min-h-12 px-3 text-xs md:h-8 md:min-h-8"
                      >
                        <BookOpen size={13} aria-hidden="true" />
                        <span className="tabular-nums">
                          Mở trang PDF · tr. {item.pageIndex + 1}
                        </span>
                      </button>
                    )}

                    {hasPdfTarget && item.bookId !== null && item.pageIndex !== null && !compact && onOpenInLibrary && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenInLibrary(item.bookId!, item.pageIndex!, item.highlightId)
                        }
                        className="ghost-btn min-h-12 md:h-8 md:min-h-8"
                      >
                        <ExternalLink size={13} aria-hidden="true" />
                        <span>Mở trong Thư viện</span>
                      </button>
                    )}

                    {onCreateFlashcardFromTerm && (
                      <button
                        type="button"
                        onClick={() => onCreateFlashcardFromTerm(term, item)}
                        className="secondary-btn min-h-12 px-3 text-xs md:h-8 md:min-h-8"
                      >
                        <Layers size={13} aria-hidden="true" />
                        <span>Tạo Flashcard</span>
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
