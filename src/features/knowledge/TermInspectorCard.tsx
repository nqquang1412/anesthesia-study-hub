import { BookOpen, Bookmark, ExternalLink, Highlighter, Layers, Pill, X } from 'lucide-react';
import { type TermEvidenceItem, type TermSourceKind } from '../../lib/tauriApi';
import type { MentionedDrug } from '../resources/handbook/drugMatcher';
import './knowledge.css';

export interface TermInspectorCardProps {
  term: string;
  items: readonly TermEvidenceItem[];
  isLoading?: boolean;
  errorMessage?: string | null;
  compact?: boolean;
  matchedDrug?: MentionedDrug | null;
  onOpenDrug?: (itemId: string) => void;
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
      return <Highlighter size={12} className="term-inspector-icon-highlight" aria-hidden="true" />;
    case 'clozeAnswer':
    case 'basicCardFront':
      return <Layers size={12} className="term-inspector-icon-card" aria-hidden="true" />;
    case 'bookmark':
      return <Bookmark size={12} className="term-inspector-icon-bookmark" aria-hidden="true" />;
  }
}

export function TermInspectorCard({
  term,
  items,
  isLoading = false,
  errorMessage = null,
  compact = false,
  matchedDrug = null,
  onOpenDrug,
  onOpenEvidence,
  onOpenInLibrary,
  onCreateFlashcardFromTerm,
  onClose,
}: TermInspectorCardProps) {
  return (
    <div
      className={`term-inspector flex min-w-0 flex-col gap-3 rounded-xl border${compact ? ' is-compact' : ''}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="term-inspector-title text-body font-semibold">
              {term}
            </h3>
            <span className="keycap term-inspector-badge">
              Kho cá nhân
            </span>
          </div>
          <p className="term-inspector-muted num mt-0.5 text-label">
            {isLoading ? 'Đang tra cứu...' : `${items.length} dẫn chứng nguyên văn`}
          </p>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bảng thuật ngữ"
            className="ash-btn min-h-touch min-w-12 shrink-0"
            data-variant="ghost"
            data-size="icon"
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {errorMessage && (
        <div className="term-inspector-alert rounded-lg border px-3 py-2 text-label">
          {errorMessage}
        </div>
      )}

      {matchedDrug && onOpenDrug && (
        <div className="term-inspector-drug-link" data-testid="term-inspector-drug-link">
          <span className="term-inspector-drug-meta">
            {matchedDrug.isoClass && (
              <span
                className="rs-drug-chip-dot"
                data-iso-class={matchedDrug.isoClass}
                data-striped={matchedDrug.isoClass === 'nmba_reversal' ? 'true' : undefined}
                aria-hidden="true"
              />
            )}
            <span>
              Sổ tay thuốc: <strong>{matchedDrug.shortName}</strong>
            </span>
          </span>
          <button
            type="button"
            className="ash-btn min-h-touch"
            data-variant="secondary"
            data-size="sm"
            onClick={() => onOpenDrug(matchedDrug.itemId)}
          >
            <Pill size={12} aria-hidden="true" />
            <span>Mở thẻ thuốc · Sổ tay</span>
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="term-inspector-placeholder rounded-lg border border-dashed p-3 text-label">
          Đang tra cứu dẫn chứng từ highlight, thẻ ghi nhớ và dấu trang...
        </div>
      ) : items.length === 0 ? (
        <div className="term-inspector-placeholder flex flex-col items-start gap-2.5 rounded-lg border border-dashed p-3 text-label">
          <span>Chưa có dẫn chứng cá nhân cho thuật ngữ này trong highlight, thẻ ghi nhớ hoặc dấu trang.</span>
          {onCreateFlashcardFromTerm && (
            <button
              type="button"
              onClick={() => onCreateFlashcardFromTerm(term)}
              className="ash-btn min-h-touch"
              data-variant="secondary"
              data-size="sm"
            >
              <Layers size={12} aria-hidden="true" />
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
                className="term-inspector-item flex flex-col gap-2 rounded-lg border p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="term-inspector-secondary inline-flex items-center gap-1.5 text-label font-medium">
                    <SourceIcon kind={item.sourceKind} />
                    <span>{meta.label}</span>
                  </span>

                  {(item.bookTitle || item.pageIndex !== null) && (
                    <span className="term-inspector-micro num truncate">
                      {item.bookTitle ?? 'Sách PDF'}
                      {item.pageIndex !== null ? ` · tr. ${item.pageIndex + 1}` : ''}
                    </span>
                  )}
                </div>

                {item.extraContext && (
                  <div className="term-inspector-micro">
                    Bộ thẻ: {item.extraContext}
                  </div>
                )}

                {item.quoteText && (
                  <div className="flex flex-col gap-1">
                    <span className="term-inspector-micro">
                      {meta.quoteLabel}
                    </span>
                    <p className="term-inspector-primary reading-copy m-0 text-label">
                      {item.quoteText}
                    </p>
                  </div>
                )}

                {item.noteText && (
                  <div className="term-inspector-note flex flex-col gap-0.5 rounded-lg border-l-2 px-2.5 py-1.5">
                    <span className="term-inspector-micro">
                      {meta.noteLabel}
                    </span>
                    <p className="term-inspector-secondary m-0 text-label">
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
                        className="ash-btn min-h-touch"
                        data-variant="secondary"
                        data-size="sm"
                      >
                        <BookOpen size={12} aria-hidden="true" />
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
                        className="ash-btn min-h-touch"
                        data-variant="ghost"
                        data-size="sm"
                      >
                        <ExternalLink size={12} aria-hidden="true" />
                        <span>Mở trong Thư viện</span>
                      </button>
                    )}

                    {onCreateFlashcardFromTerm && (
                      <button
                        type="button"
                        onClick={() => onCreateFlashcardFromTerm(term, item)}
                        className="ash-btn min-h-touch"
                        data-variant="secondary"
                        data-size="sm"
                      >
                        <Layers size={12} aria-hidden="true" />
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
