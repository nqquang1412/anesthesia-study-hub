import {
  ArrowLeft,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Search,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, MutableRefObject, ReactNode } from 'react';
import type { LibraryBookmark, PdfPageMetrics } from '../../lib/tauriApi';
import { QUAD_TILE_THRESHOLD_PERMILLE } from './PdfPageCanvas';

export const ZOOM_PRESETS = [1000, 1500, 2000] as const;
export const MIN_SCALE_PERMILLE = 500;
export const MAX_SCALE_PERMILLE = 3000;
export const SCALE_STEP_PERMILLE = 250;

export interface NavHistoryEntry {
  pageIndex: number;
  scrollOffsetPermille: number;
}

export function clampPage(page: number, pageCount: number): number {
  const safeMax = Math.max(0, pageCount - 1);
  if (!Number.isFinite(page)) {
    return 0;
  }
  return Math.min(safeMax, Math.max(0, Math.trunc(page)));
}

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale)) {
    return 1000;
  }
  return Math.min(MAX_SCALE_PERMILLE, Math.max(MIN_SCALE_PERMILLE, Math.round(scale)));
}

export interface PdfReaderToolbarProps {
  compact: boolean;
  toolbarLeftSlot: ReactNode;
  navBackStack: NavHistoryEntry[];
  visiblePage: number;
  pageCount: number;
  pageJumpInput: string;
  currentMetrics: PdfPageMetrics | undefined;
  scalePermille: number;
  undoCount: number;
  isReplayingHistory: boolean;
  isSavingHighlight: boolean;
  isSavingBookmark: boolean;
  currentPageBookmark: LibraryBookmark | null;
  searchOpen: boolean;
  bookmarkPopoverOpen: boolean;
  bookmarkLabelInput: string;
  composingRef: MutableRefObject<boolean>;
  isComposing: boolean;
  onSetComposingState: (composing: boolean) => void;
  onNavBack: () => void;
  onChangePage: (pageIndex: number) => void;
  onPageJumpInputChange: (val: string) => void;
  onPageJumpSubmit: (event: FormEvent) => void;
  onResetPageJumpInput: () => void;
  onChangeScale: (nextScale: number) => void;
  onUndo: () => void;
  onOpenBookmarkPopover: () => void;
  onToggleSearch: () => void;
  onBookmarkLabelChange: (val: string) => void;
  onSaveBookmark: (event: FormEvent) => void;
  onRemoveBookmark: () => void;
  onCloseBookmarkPopover: () => void;
}

export function PdfReaderToolbar({
  compact,
  toolbarLeftSlot,
  navBackStack,
  visiblePage,
  pageCount,
  pageJumpInput,
  currentMetrics,
  scalePermille,
  undoCount,
  isReplayingHistory,
  isSavingHighlight,
  isSavingBookmark,
  currentPageBookmark,
  searchOpen,
  bookmarkPopoverOpen,
  bookmarkLabelInput,
  composingRef,
  isComposing,
  onSetComposingState,
  onNavBack,
  onChangePage,
  onPageJumpInputChange,
  onPageJumpSubmit,
  onResetPageJumpInput,
  onChangeScale,
  onUndo,
  onOpenBookmarkPopover,
  onToggleSearch,
  onBookmarkLabelChange,
  onSaveBookmark,
  onRemoveBookmark,
  onCloseBookmarkPopover,
}: PdfReaderToolbarProps) {
  return (
    <>
      {/* Reader Toolbar */}
      <div
        role="group"
        aria-label="Công cụ đọc PDF"
        className={`pdf-toolbar flex flex-wrap items-center justify-between gap-2 border-b ${compact ? 'px-3 py-2' : 'px-4 py-2.5'}`}
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--bg-recessed)',
        }}
      >
        {/* Page navigation + jump */}
        <div className="pdf-navigation flex flex-wrap items-center gap-1.5">
          {toolbarLeftSlot}
          {navBackStack.length > 0 && (
            <button
              type="button"
              data-testid="pdf-nav-back-btn"
              onClick={onNavBack}
              aria-label={`Quay lại trang ${navBackStack[navBackStack.length - 1].pageIndex + 1}`}
              title="Quay lại vị trí trước (Alt+←)"
              className="inline-flex min-h-12 min-w-12 items-center gap-1 rounded-lg border px-2 text-xs font-medium md:min-h-9 md:min-w-0"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border)',
                color: 'var(--text-primary)',
              }}
            >
              <ArrowLeft size={14} aria-hidden="true" />
              <span className="font-mono tabular-nums">
                Tr. {navBackStack[navBackStack.length - 1].pageIndex + 1}
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={visiblePage <= 0}
            onClick={() => onChangePage(visiblePage - 1)}
            aria-label="Trang trước"
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 text-xs font-medium disabled:opacity-40 md:min-h-9 md:min-w-9"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>

          <form onSubmit={onPageJumpSubmit} className="flex items-center gap-1.5">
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
              className="font-mono tabular-nums min-h-12 w-16 rounded-lg border px-2 text-center text-xs outline-none md:min-h-9"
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
              {currentMetrics?.label && currentMetrics.label !== String(visiblePage + 1)
                ? ` (${currentMetrics.label})`
                : ''}
            </span>
          </form>

          <button
            type="button"
            disabled={visiblePage >= pageCount - 1}
            onClick={() => onChangePage(visiblePage + 1)}
            aria-label="Trang sau"
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 text-xs font-medium disabled:opacity-40 md:min-h-9 md:min-w-9"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border)',
              color: 'var(--text-primary)',
            }}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Zoom + Bookmark + Ctrl+F */}
        <div className="pdf-actions flex flex-wrap items-center gap-1.5">
          <div
            className="pdf-zoom flex items-center gap-1"
            title="Giữ Ctrl + lăn chuột để phóng to/thu nhỏ"
          >
            <button
              type="button"
              disabled={scalePermille <= MIN_SCALE_PERMILLE}
              onClick={() => onChangeScale(scalePermille - SCALE_STEP_PERMILLE)}
              aria-label="Thu nhỏ trang"
              title="Thu nhỏ (Ctrl + -) · Giữ Ctrl + lăn chuột"
              className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 disabled:opacity-40 md:min-h-9 md:min-w-9"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              <ZoomOut size={15} aria-hidden="true" />
            </button>

            <select
              className="pdf-zoom-select font-mono tabular-nums"
              aria-label="Tỷ lệ thu phóng PDF"
              value={scalePermille}
              onChange={(event) => onChangeScale(Number(event.target.value))}
            >
              {(scalePermille - MIN_SCALE_PERMILLE) % SCALE_STEP_PERMILLE !== 0 && (
                <option value={scalePermille}>{Math.round(scalePermille / 10)}%</option>
              )}
              {Array.from(
                { length: (MAX_SCALE_PERMILLE - MIN_SCALE_PERMILLE) / SCALE_STEP_PERMILLE + 1 },
                (_, index) => MIN_SCALE_PERMILLE + index * SCALE_STEP_PERMILLE,
              ).map((scale) => (
                <option key={scale} value={scale}>{scale / 10}%</option>
              ))}
            </select>
            {ZOOM_PRESETS.map((preset) => {
              const active = scalePermille === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  data-zoom-preset={preset}
                  onClick={() => onChangeScale(preset)}
                  aria-pressed={active}
                  className="font-mono tabular-nums min-h-12 min-w-12 rounded-lg border px-2.5 text-xs font-medium md:min-h-9 md:min-w-0"
                  style={{
                    backgroundColor: active ? 'var(--active-pill-bg)' : 'var(--bg-card)',
                    background: active ? 'var(--active-pill-bg)' : undefined,
                    borderColor: active ? 'var(--active-pill-border)' : 'var(--border)',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                  }}
                >
                  {preset / 10}%
                </button>
              );
            })}

            <button
              type="button"
              disabled={scalePermille >= MAX_SCALE_PERMILLE}
              onClick={() => onChangeScale(scalePermille + SCALE_STEP_PERMILLE)}
              aria-label="Phóng to trang"
              title="Phóng to (Ctrl + +) · Giữ Ctrl + lăn chuột"
              className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 disabled:opacity-40 md:min-h-9 md:min-w-9"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              <ZoomIn size={15} aria-hidden="true" />
            </button>

            {!(ZOOM_PRESETS as readonly number[]).includes(scalePermille) && (
              <button
                type="button"
                data-testid="pdf-custom-zoom-badge"
                onClick={() => onChangeScale(1000)}
                title="Bấm để về 100% (Ctrl+0) · Giữ Ctrl + lăn chuột"
                className="font-mono tabular-nums min-h-12 rounded-lg border px-2 text-xs font-medium md:min-h-9"
                style={{
                  background: 'var(--active-pill-bg)',
                  borderColor: 'var(--active-pill-border)',
                  color: 'var(--text-primary)',
                }}
              >
                {Math.round(scalePermille / 10)}%
              </button>
            )}

            {scalePermille >= QUAD_TILE_THRESHOLD_PERMILLE && (
              <span
                className="font-mono tabular-nums hidden rounded px-1.5 py-0.5 text-[11px] font-medium lg:inline-block"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                Quad 2×2
              </span>
            )}
          </div>

          <button
            type="button"
            data-testid="pdf-undo-btn"
            disabled={
              undoCount === 0 ||
              isReplayingHistory ||
              isSavingHighlight ||
              isSavingBookmark
            }
            onClick={onUndo}
            aria-label="Hoàn tác (Ctrl+Z)"
            title="Hoàn tác (Ctrl+Z) · Làm lại (Ctrl+Y / Ctrl+Shift+Z)"
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 text-xs font-medium disabled:opacity-40 md:min-h-9 md:min-w-9"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border)',
              color: 'var(--text-secondary)',
            }}
          >
            <Undo2 size={14} aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenBookmarkPopover}
            aria-pressed={Boolean(currentPageBookmark)}
            aria-label={currentPageBookmark ? 'Chỉnh sửa dấu trang' : 'Đánh dấu trang này'}
            className="inline-flex min-h-12 min-w-12 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium md:min-h-9 md:min-w-0"
            style={{
              backgroundColor: currentPageBookmark ? 'var(--accent-soft)' : 'var(--bg-card)',
              borderColor: currentPageBookmark ? 'var(--accent)' : 'var(--border)',
              color: currentPageBookmark ? 'var(--accent)' : 'var(--text-secondary)',
            }}
          >
            <Bookmark size={14} aria-hidden="true" />
            {!compact && (
              <span>{currentPageBookmark ? 'Đã đánh dấu' : 'Dấu trang'}</span>
            )}
          </button>

          <button
            type="button"
            data-testid="pdf-search-toggle"
            onClick={onToggleSearch}
            aria-pressed={searchOpen}
            aria-label="Tìm trong sách (Ctrl+F)"
            className="inline-flex min-h-12 min-w-12 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium md:min-h-9 md:min-w-0"
            style={{
              backgroundColor: searchOpen ? 'var(--bg-raised)' : 'var(--bg-card)',
              borderColor: searchOpen ? 'var(--border-strong)' : 'var(--border)',
              color: searchOpen ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
          >
            <Search size={14} aria-hidden="true" />
            {!compact && <span className="keycap hidden md:inline-flex">Ctrl+F</span>}
          </button>
        </div>
      </div>

      {/* Inline Bookmark Popover */}
      {bookmarkPopoverOpen && (
        <form
          onSubmit={onSaveBookmark}
          className="pdf-bookmark-form flex flex-wrap items-center gap-2 border-b px-4 py-2"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--bg-sidebar)',
          }}
        >
          <Bookmark size={14} style={{ color: 'var(--accent)' }} aria-hidden="true" />
          <input
            type="text"
            value={bookmarkLabelInput}
            onChange={(e) => onBookmarkLabelChange(e.target.value)}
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
              if (e.key === 'Escape') {
                e.preventDefault();
                onCloseBookmarkPopover();
              }
            }}
            placeholder="Nhãn dấu trang (từ 4 ký tự để lập chỉ mục thuật ngữ)..."
            aria-label="Nhãn dấu trang"
            className="min-h-12 min-w-0 flex-1 rounded-lg border px-3 text-xs outline-none md:min-h-9"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          />
          <button
            type="submit"
            disabled={isSavingBookmark}
            className="primary-btn md:h-9"
          >
            {currentPageBookmark ? 'Cập nhật' : 'Lưu dấu trang'}
          </button>
          {currentPageBookmark && (
            <button
              type="button"
              disabled={isSavingBookmark}
              onClick={onRemoveBookmark}
              className="ghost-btn md:h-9"
              style={{ color: 'var(--danger)' }}
            >
              Gỡ dấu trang
            </button>
          )}
          <button
            type="button"
            onClick={onCloseBookmarkPopover}
            aria-label="Đóng khung dấu trang"
            className="ghost-btn min-w-12 md:h-9 md:min-w-9"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </form>
      )}
    </>
  );
}
