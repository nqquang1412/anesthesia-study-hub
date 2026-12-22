import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import type { PdfSearchHit } from '../../lib/tauriApi';

export interface PdfSearchBarProps {
  searchInputRef: RefObject<HTMLInputElement | null>;
  searchOpen: boolean;
  searchQuery: string;
  executedQuery: string;
  isSearching: boolean;
  searchHits: PdfSearchHit[];
  activeHitIndex: number;
  scannedPagesCount: number;
  pageCount: number;
  activeHit: PdfSearchHit | null;
  onSubmit: (event: FormEvent) => void;
  onInputChange: (value: string) => void;
  onCompositionStart: () => void;
  onCompositionEnd: (currentValue: string) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  onStepHit: (delta: 1 | -1) => void;
  onClose: () => void;
}

export function PdfSearchBar({
  searchInputRef,
  searchOpen,
  searchQuery,
  executedQuery,
  isSearching,
  searchHits,
  activeHitIndex,
  scannedPagesCount,
  pageCount,
  activeHit,
  onSubmit,
  onInputChange,
  onCompositionStart,
  onCompositionEnd,
  onKeyDown,
  onStepHit,
  onClose,
}: PdfSearchBarProps) {
  if (!searchOpen) {
    return null;
  }

  // Let the shared :disabled palette apply when navigation is unavailable.
  const canStep = searchHits.length > 0;

  return (
    <div className="pdf-search-bar flex flex-col gap-2 border-b px-4 py-2">
      <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-2">
        <Search size={14} className="lib-text-muted" aria-hidden="true" />
        <input
          ref={searchInputRef}
          data-testid="pdf-search-input"
          type="search"
          value={searchQuery}
          onChange={(e) => onInputChange(e.target.value)}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={(e) => onCompositionEnd(e.currentTarget.value)}
          onKeyDown={onKeyDown}
          placeholder="Tìm trong sách (có dấu hoặc không dấu)..."
          aria-label="Tìm văn bản trong sách PDF"
          className="min-h-touch min-w-24 flex-1 rounded-lg border px-3 text-xs outline-none md:min-h-9"
          style={{
            backgroundColor: 'var(--bg-card)',
            borderColor: 'var(--border-input)',
            color: 'var(--text-primary)',
          }}
        />

        <button type="submit" className="ash-btn min-h-touch" data-variant="secondary">
          Tìm
        </button>

        <span className="lib-text-muted font-mono tabular-nums text-xs">
          {isSearching
            ? `Đang quét ${scannedPagesCount}/${pageCount}...`
            : searchHits.length > 0
              ? `${activeHitIndex + 1} / ${searchHits.length}`
              : executedQuery
                ? '0 kết quả'
                : ''}
        </span>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canStep}
            onClick={() => onStepHit(-1)}
            aria-label="Kết quả trước"
            className="ash-btn min-h-touch min-w-12"
            data-variant="secondary"
            data-size="icon"
          >
            <ChevronUp size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!canStep}
            onClick={() => onStepHit(1)}
            aria-label="Kết quả tiếp theo"
            className="ash-btn min-h-touch min-w-12"
            data-variant="secondary"
            data-size="icon"
          >
            <ChevronDown size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng thanh tìm kiếm"
            className="ash-btn min-h-touch min-w-12"
            data-variant="ghost"
            data-size="icon"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>
      </form>

      {activeHit && (
        <div className="lib-surface-card flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs">
          <span className="lib-text-secondary min-w-0 flex-1 truncate">
            {activeHit.snippet}
          </span>
          <span className="lib-badge-text lib-text-accent font-mono tabular-nums shrink-0">
            tr. {activeHit.pageIndex + 1}
            {activeHit.pageLabel && activeHit.pageLabel !== String(activeHit.pageIndex + 1)
              ? ` (${activeHit.pageLabel})`
              : ''}
          </span>
        </div>
      )}
    </div>
  );
}
