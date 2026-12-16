import { useRef, useState } from 'react';
import { usePaneWidth } from '../../app/layout';
import { useModal } from '../../app/useModal';
import {
  BookOpen,
  Ellipsis,
  Eye,
  EyeOff,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Moon,
  Search,
  Sun,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent, MutableRefObject, ReactNode, Ref } from 'react';
import type { LibraryBookmark, PdfPageMetrics } from '../../lib/tauriApi';
import { QUAD_TILE_THRESHOLD_PERMILLE } from './PdfPageCanvas';
import { PDF_READING_TONE_OPTIONS, type PdfReadingTone } from './pdfReadingTone';
import type { PdfFitMode } from './usePdfViewportScroll';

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
  toolbarLeftSlot: ReactNode;
  extraAction?: ReactNode;
  imageAction?: ReactNode;
  readOnly?: boolean;
  standalone?: boolean;
  portraitCompact?: boolean;
  fitMode?: PdfFitMode;
  onApplyFitMode?: (mode: 'page' | 'trim' | 'col-left' | 'col-right') => void;
  bookTitle?: string;
  activeChapterTitle?: string | null;
  hudVisible?: boolean;
  peekOriginal?: boolean;
  onTogglePeekOriginal?: () => void;
  navBackStack: NavHistoryEntry[];
  readingTone: PdfReadingTone;
  onChangeReadingTone: (tone: PdfReadingTone) => void;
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
  searchToggleRef: Ref<HTMLButtonElement>;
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
  toolbarLeftSlot,
  extraAction,
  imageAction,
  readOnly = false,
  standalone = !readOnly,
  portraitCompact = false,
  fitMode = 'page',
  onApplyFitMode,
  bookTitle,
  activeChapterTitle,
  hudVisible = true,
  peekOriginal = false,
  onTogglePeekOriginal,
  navBackStack,
  readingTone,
  onChangeReadingTone,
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
  searchToggleRef,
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
  const [more, setMore] = useState(false);
  const [displayOpen, setDisplayOpen] = useState(false);
  const popup = useModal(more);
  const displayPopup = useModal(displayOpen);
  const toolbar = useRef<HTMLDivElement>(null);
  const width = usePaneWidth(toolbar, true);
  // Tính cả nút lịch sử xuất hiện sau khi tìm kiếm hoặc theo liên kết.
  const small = width > 0 && width < (toolbarLeftSlot ? 520 : 420);
  const historyInMenu = readOnly || small || (width > 0 && width < (toolbarLeftSlot ? 620 : 520));
  const activeToneOption =
    PDF_READING_TONE_OPTIONS.find((option) => option.value === readingTone) ??
    PDF_READING_TONE_OPTIONS[0];
  const ToneIcon = readingTone === 'night' ? Moon : readingTone === 'sepia' ? BookOpen : Sun;
  const back = navBackStack.length > 0 && (
    <button
      type="button"
      data-testid="pdf-nav-back-btn"
      onClick={() => { setMore(false); onNavBack(); }}
      aria-label={`Quay lại trang ${navBackStack[navBackStack.length - 1].pageIndex + 1}`}
      title="Quay lại vị trí trước (Alt+←)"
      className="inline-flex min-h-12 min-w-12 items-center gap-1 rounded-lg border px-2 text-xs font-medium md:min-h-9 md:min-w-0"
      style={{
        backgroundColor: 'var(--bg-card)',
        borderColor: 'var(--border)',
        color: 'var(--text-primary)',
      }}
    >
      <Undo2 size={14} aria-hidden="true" />
      <span className="font-mono tabular-nums">
        Tr. {navBackStack[navBackStack.length - 1].pageIndex + 1}
      </span>
    </button>
  );
  const zoom = (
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
            className="inline-flex items-center justify-center font-mono tabular-nums min-h-12 min-w-12 rounded-lg border px-2.5 text-xs font-medium md:min-h-9 md:min-w-0"
            style={{
              backgroundColor: active ? 'var(--active-pill-bg)' : 'var(--bg-card)',
              background: active ? 'var(--active-pill-bg)' : undefined,
              borderColor: active ? 'var(--accent)' : 'var(--border)',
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
          className="inline-flex items-center justify-center font-mono tabular-nums min-h-12 rounded-lg border px-2 text-xs font-medium md:min-h-9"
          style={{
            background: 'var(--active-pill-bg)',
            borderColor: 'var(--accent)',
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

  );
  const fitModeAriaText =
    fitMode === 'trim'
      ? 'chế độ Khử lề 118%'
      : fitMode === 'col-left'
        ? 'chế độ Cột 1/2 (185%)'
        : fitMode === 'col-right'
          ? 'chế độ Cột 2/2 (185%)'
          : `thu phóng ${Math.round(scalePermille / 10)}%`;
  const toneToggle = (
    <button
      type="button"
      data-testid="pdf-tone-toggle"
      data-reading-tone={readingTone}
      onClick={() => {
        setMore(false);
        setDisplayOpen((prev) => !prev);
      }}
      aria-haspopup="dialog"
      aria-expanded={displayOpen}
      aria-label={`Hiển thị trang PDF: ${activeToneOption.label}, ${fitModeAriaText}. Bấm để chọn nền và thu phóng`}
      title={`Hiển thị (${activeToneOption.label})`}
      className="pdf-hud-pill inline-flex min-h-12 min-w-12 items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-medium md:min-h-9 md:min-w-0"
      style={{
        backgroundColor: displayOpen ? 'var(--accent-soft)' : undefined,
        color: readingTone === 'original' ? 'var(--text-secondary)' : 'var(--text-primary)',
      }}
    >
      <ToneIcon size={14} aria-hidden="true" />
      <span className="pdf-tone-label">{activeToneOption.shortLabel} ·</span>
      <span className="pdf-tone-zoom-badge font-mono tabular-nums text-[11px] opacity-80">
        {fitMode === 'trim'
          ? 'Khử lề'
          : fitMode === 'col-left'
            ? 'Cột 1/2'
            : fitMode === 'col-right'
              ? 'Cột 2/2'
              : `${Math.round(scalePermille / 10)}%`}
      </span>
      <ChevronDown size={12} aria-hidden="true" className="opacity-70" />
    </button>
  );
  const quickPeekBtn = !readOnly && readingTone !== 'original' && onTogglePeekOriginal && !small && !portraitCompact && (
    <button
      type="button"
      data-testid="pdf-quick-peek-btn"
      onClick={() => {
        setMore(false);
        onTogglePeekOriginal();
      }}
      aria-pressed={peekOriginal}
      aria-label={peekOriginal ? 'Quay lại nền đọc dịu mắt' : 'Xem màu gốc tạm thời'}
      title={peekOriginal ? 'Quay lại nền đọc dịu mắt' : 'Xem màu gốc cho hình siêu âm/giải phẫu'}
      className="pdf-hud-pill inline-flex min-h-12 min-w-12 items-center justify-center gap-1 rounded-xl px-2 text-xs font-medium md:min-h-9 md:min-w-9"
      style={{
        backgroundColor: peekOriginal ? 'var(--ok-soft, rgba(76, 168, 122, 0.18))' : undefined,
        color: peekOriginal ? 'var(--ok)' : 'var(--text-secondary)',
      }}
    >
      {peekOriginal ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
      <span className="hidden lg:inline">Màu gốc</span>
    </button>
  );
  const bookmarkBtn = !readOnly && !portraitCompact && (
    <button
      type="button"
      data-testid="pdf-bookmark-toggle"
      onClick={() => {
        setMore(false);
        setDisplayOpen(false);
        onOpenBookmarkPopover();
      }}
      aria-pressed={Boolean(currentPageBookmark)}
      aria-label={currentPageBookmark ? 'Chỉnh sửa dấu trang' : 'Đánh dấu trang này'}
      title={currentPageBookmark ? 'Chỉnh sửa dấu trang' : 'Đánh dấu trang (B)'}
      className="pdf-hud-pill inline-flex min-h-12 min-w-12 items-center justify-center rounded-xl px-2 text-xs font-medium md:min-h-9 md:min-w-9"
      style={{
        backgroundColor: currentPageBookmark ? 'var(--accent-soft)' : undefined,
        color: currentPageBookmark ? 'var(--accent)' : 'var(--text-secondary)',
      }}
    >
      <Bookmark size={15} aria-hidden="true" />
    </button>
  );
  const search = (
    <button
      type="button"
      ref={small ? undefined : searchToggleRef}
      data-testid="pdf-search-toggle"
      onClick={() => { setMore(false); setDisplayOpen(false); onToggleSearch(); }}
      aria-pressed={searchOpen}
      aria-label="Tìm trong sách (Ctrl+F)"
      className="pdf-hud-pill inline-flex min-h-12 min-w-12 items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-medium md:min-h-9 md:min-w-0"
      style={{
        backgroundColor: searchOpen ? 'var(--accent-soft)' : undefined,
        color: searchOpen ? 'var(--text-primary)' : 'var(--text-secondary)',
      }}
    >
      <Search size={15} aria-hidden="true" />
      {small ? 'Tìm trong sách' : null}
    </button>
  );

  return (
    <>
      <div
        role="group"
        aria-label="Công cụ đọc PDF"
        ref={toolbar}
        data-hud-hidden={(standalone && !hudVisible) || undefined}
        aria-hidden={(standalone && !hudVisible) || undefined}
        inert={standalone && !hudVisible ? true : undefined}
        className={`pdf-toolbar${standalone ? ' pdf-hud-top' : ''}`}
      >
        <div className={standalone ? 'pdf-hud-left' : 'pdf-navigation'}>
          {toolbarLeftSlot}
          {standalone && bookTitle && !small && (
            <div className="pdf-hud-meta">
              <span className="pdf-hud-title" title={bookTitle}>{bookTitle}</span>
              {activeChapterTitle && (
                <span className="pdf-hud-chapter" title={activeChapterTitle}>
                  {activeChapterTitle}
                </span>
              )}
            </div>
          )}
          {!historyInMenu && !portraitCompact && back}
          {!standalone && (
            <>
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
                    borderColor: 'var(--text-muted)',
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
            </>
          )}
        </div>

        <div className="pdf-actions">
          {!standalone && readOnly ? (
            <>
              <button type="button" className="ghost-btn" aria-label="Thu nhỏ trang"
                disabled={scalePermille <= MIN_SCALE_PERMILLE}
                onClick={() => onChangeScale(clampScale(scalePermille - SCALE_STEP_PERMILLE))}>
                <ZoomOut size={18} aria-hidden="true" />
              </button>
              <button type="button" className="ghost-btn" aria-label="Phóng to trang"
                disabled={scalePermille >= MAX_SCALE_PERMILLE}
                onClick={() => onChangeScale(clampScale(scalePermille + SCALE_STEP_PERMILLE))}>
                <ZoomIn size={18} aria-hidden="true" />
              </button>
            </>
          ) : !standalone && !small ? zoom : null}
          {!small && search}
          {standalone ? toneToggle : !small && toneToggle}
          {standalone && quickPeekBtn}
          {standalone && bookmarkBtn}
          <button type="button" className="ghost-btn pdf-hud-pill" onClick={() => { setDisplayOpen(false); setMore(true); }}
            aria-haspopup="dialog" aria-expanded={more} aria-label="Thêm công cụ PDF" title="Thêm công cụ PDF">
            <Ellipsis size={18} aria-hidden="true" /><span>Thêm</span>
          </button>
        </div>
      </div>

      <dialog
        ref={displayPopup}
        className="pdf-display-popover"
        aria-label="Hiển thị trang PDF"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setDisplayOpen(false);
            }
          }}
          onCancel={(e) => {
            if (e.target !== e.currentTarget) return;
            e.preventDefault();
            setDisplayOpen(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && e.target instanceof Element && e.target.closest('dialog') === displayPopup.current) {
              e.preventDefault();
              e.stopPropagation();
              if (!e.nativeEvent.isComposing && e.keyCode !== 229) {
                setDisplayOpen(false);
              }
            }
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <strong className="text-sm">Hiển thị trang PDF</strong>
            <button
              type="button"
              className="ghost-btn min-h-12 min-w-12 md:min-h-8 md:min-w-8"
              data-initial-focus
              aria-label="Đóng tùy chọn hiển thị"
              onClick={() => setDisplayOpen(false)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="pdf-tone-section">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Sắc độ trang đọc
            </span>
            <div className="pdf-tone-group" role="group" aria-label="Chọn sắc độ trang PDF">
              {PDF_READING_TONE_OPTIONS.map((option) => {
                const active = readingTone === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    data-pdf-tone={option.value}
                    aria-pressed={active}
                    onClick={() => onChangeReadingTone(option.value)}
                    className="pdf-swatch-btn"
                    style={{
                      backgroundColor: option.swatchBg,
                      color: option.swatchFg,
                      borderColor: active ? 'var(--accent)' : 'var(--border-strong)',
                    }}
                  >
                    <span>{option.shortLabel}</span>
                  </button>
                );
              })}
            </div>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {activeToneOption.hint}
            </span>
          </div>

          {!readOnly && readingTone !== 'original' && onTogglePeekOriginal && (
            <button
              type="button"
              data-testid="pdf-peek-original-btn"
              aria-pressed={peekOriginal}
              onClick={() => onTogglePeekOriginal()}
              className="inline-flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border px-3 text-xs font-medium md:min-h-10"
              style={{
                backgroundColor: peekOriginal ? 'rgba(76, 168, 122, 0.16)' : 'var(--bg-recessed)',
                borderColor: peekOriginal ? 'var(--ok)' : 'var(--border)',
                color: peekOriginal ? 'var(--ok)' : 'var(--text-primary)',
              }}
            >
              <span className="inline-flex items-center gap-2">
                {peekOriginal ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
                <span>Xem màu gốc hình siêu âm</span>
              </span>
              <span className="font-mono text-[11px]">{peekOriginal ? 'ĐANG BẬT' : 'Tắt'}</span>
            </button>
          )}

          {!readOnly && onApplyFitMode && (
            <div className="pdf-tone-section" data-testid="pdf-fit-mode-group">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Chế độ vừa trang &amp; đọc dọc
              </span>
              <div className="pdf-fit-group" role="group" aria-label="Chọn kiểu vừa trang PDF">
                {(
                  [
                    { mode: 'page', label: 'Vừa trang' },
                    { mode: 'trim', label: 'Khử lề' },
                    { mode: 'col-left', label: 'Cột 1/2' },
                    { mode: 'col-right', label: 'Cột 2/2' },
                  ] as const
                ).map((item) => {
                  const active = fitMode === item.mode;
                  return (
                    <button
                      key={item.mode}
                      type="button"
                      data-fit-option={item.mode}
                      aria-pressed={active}
                      onClick={() => onApplyFitMode(item.mode)}
                      className="inline-flex min-h-12 items-center justify-center rounded-lg border px-2 text-xs font-medium md:min-h-9"
                      style={{
                        backgroundColor: active ? 'var(--active-pill-bg)' : 'var(--bg-card)',
                        background: active ? 'var(--active-pill-bg)' : undefined,
                        borderColor: active ? 'var(--accent)' : 'var(--border)',
                        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {!readOnly && (
            <div className="pdf-tone-section">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Thu phóng trang
              </span>
              {zoom}
            </div>
          )}
        </dialog>

      <dialog ref={popup} className="pdf-more" aria-label="Thêm công cụ PDF"
        onClick={e => {
          if (e.target === e.currentTarget) {
            setMore(false);
          }
        }}
        onCancel={e => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          setMore(false);
        }}
        onKeyDown={e => {
          if (e.key === 'Escape' && e.target instanceof Element && e.target.closest('dialog') === popup.current) {
            e.preventDefault();
            e.stopPropagation();
            if (!e.nativeEvent.isComposing && e.keyCode !== 229) setMore(false);
          }
        }}>
        <div className="flex items-center justify-between gap-2">
          <strong>Công cụ PDF</strong>
          <button type="button" className="ghost-btn" data-initial-focus
            aria-label="Đóng công cụ PDF" onClick={() => setMore(false)}><X size={16} /></button>
        </div>
        {historyInMenu && !portraitCompact && back}
        {!standalone && (
          <div className="pdf-tone-section">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Nền trang PDF
            </span>
            <div className="pdf-tone-group" role="group" aria-label="Chọn nền trang PDF">
              {PDF_READING_TONE_OPTIONS.map((option) => {
                const active = readingTone === option.value;
                const OptionIcon =
                  option.value === 'night' ? Moon : option.value === 'sepia' ? BookOpen : Sun;
                return (
                  <button
                    key={option.value}
                    type="button"
                    data-pdf-tone={option.value}
                    aria-pressed={active}
                    onClick={() => {
                      setMore(false);
                      onChangeReadingTone(option.value);
                    }}
                    className="inline-flex min-h-12 items-center justify-center gap-1 rounded-lg border text-xs font-medium md:min-h-9"
                    style={{
                      backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-card)',
                      borderColor: active ? 'var(--accent)' : 'var(--border)',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    }}
                  >
                    <OptionIcon size={13} aria-hidden="true" />
                    <span>{option.shortLabel}</span>
                  </button>
                );
              })}
            </div>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Chọn Gốc khi xem hình giải phẫu, siêu âm hoặc đồ thị cần màu thật.
            </span>
          </div>
        )}
        {!standalone && readOnly && <button type="button" className="secondary-btn" onClick={() => {
          setMore(false);
          onChangeScale(1000);
        }}>Về 100% · Đang xem {Math.round(scalePermille / 10)}%</button>}
        {small && search}
        {small && !standalone && !readOnly && zoom}
        {(small || portraitCompact) && standalone && !readOnly && readingTone !== 'original' && onTogglePeekOriginal && (
          <button
            type="button"
            className="secondary-btn"
            onClick={() => {
              setMore(false);
              onTogglePeekOriginal();
            }}
          >
            {peekOriginal ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
            <span>{peekOriginal ? 'Quay lại nền đọc dịu mắt' : 'Xem màu gốc tạm thời'}</span>
          </button>
        )}
        {!readOnly && (
          <>
            <button
              type="button"
              data-testid="pdf-undo-btn"
              disabled={
                undoCount === 0 ||
                isReplayingHistory ||
                isSavingHighlight ||
                isSavingBookmark
              }
              onClick={() => { setMore(false); onUndo(); }}
              aria-label="Hoàn tác (Ctrl+Z)"
              title="Hoàn tác (Ctrl+Z) · Làm lại (Ctrl+Y / Ctrl+Shift+Z)"
              className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border px-2 text-xs font-medium disabled:opacity-40 md:min-h-9 md:min-w-9"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border)',
                color: 'var(--text-secondary)',
              }}
            >
              <Undo2 size={14} aria-hidden="true" /> Hoàn tác
            </button>

            {(!standalone || portraitCompact) && (
              <button
                type="button"
                data-testid="pdf-more-bookmark-btn"
                onClick={() => { setMore(false); onOpenBookmarkPopover(); }}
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
                <span>{currentPageBookmark ? 'Đã đánh dấu' : 'Dấu trang'}</span>
              </button>
            )}

            <div onClick={() => setMore(false)}>{extraAction}</div>
            {imageAction}
          </>
        )}
      </dialog>
      {/* Inline Bookmark Popover */}
      {bookmarkPopoverOpen && (
        <form
          onSubmit={onSaveBookmark}
          className="pdf-bookmark-form flex flex-wrap items-center gap-2 border-b px-4 py-2"
          style={{ borderColor: 'var(--border)' }}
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
              borderColor: 'var(--text-muted)',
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
