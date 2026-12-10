import { Highlighter } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { buildPdfTileUrl, type PdfQuadTile } from '../../lib/protocol';
import {
  ashApi,
  type LibraryHighlight,
  type NormalizedRect,
  type PdfPageMetrics,
  type PdfPageTextLayout,
} from '../../lib/tauriApi';
import { normalizeSelectionRects } from './selectionRects';

export type HighlightColorKey = 'amber' | 'teal' | 'emerald' | 'cobalt' | 'rose';

export interface HighlightColorOption {
  key: HighlightColorKey;
  label: string;
  swatchVar: string;
  className: string;
}

export const HIGHLIGHT_COLOR_OPTIONS: readonly HighlightColorOption[] = [
  { key: 'amber', label: 'Vàng hổ phách', swatchVar: 'var(--warn)', className: 'pdf-hl-amber' },
  { key: 'teal', label: 'Xanh ngọc', swatchVar: 'var(--accent)', className: 'pdf-hl-teal' },
  { key: 'emerald', label: 'Lục bảo', swatchVar: 'var(--ok)', className: 'pdf-hl-emerald' },
  { key: 'cobalt', label: 'Xanh lam', swatchVar: 'var(--info)', className: 'pdf-hl-cobalt' },
  { key: 'rose', label: 'San hô', swatchVar: 'var(--coral)', className: 'pdf-hl-rose' },
];

export const QUAD_TILE_THRESHOLD_PERMILLE = 1750;

const QUAD_TILES: readonly PdfQuadTile[] = [
  { row: 0, col: 0 },
  { row: 0, col: 1 },
  { row: 1, col: 0 },
  { row: 1, col: 1 },
];

export function resolveHighlightColorOption(colorKey: string): HighlightColorOption {
  return (
    HIGHLIGHT_COLOR_OPTIONS.find((option) => option.key === colorKey) ?? HIGHLIGHT_COLOR_OPTIONS[0]
  );
}

export interface PdfPageCanvasProps {
  bookId: string;
  metrics: PdfPageMetrics;
  scalePermille: number;
  displayWidthPx?: number;
  displayHeightPx?: number;
  highlights: readonly LibraryHighlight[];
  activeHighlightId?: string | null;
  searchRects?: readonly NormalizedRect[];
  activeSearchRect?: boolean;
  onSelectHighlight?: (highlight: LibraryHighlight) => void;
  onTextSelection?: (pageIndex: number, quotedText: string, rects: NormalizedRect[]) => void;
  onTouchSelectionChange?: (pageIndex: number, payload: PageSelectionPayload | null) => void;
  disableSelection?: boolean;
  onPageTap?: (pageIndex: number) => void;
  onError?: (message: string) => void;
}

export interface PageSelectionPayload {
  quotedText: string;
  rects: NormalizedRect[];
}

export function extractPageSelectionPayload(
  textLayer: HTMLElement | null,
  surface: HTMLElement | null,
): PageSelectionPayload | null {
  if (!textLayer || !surface || typeof window === 'undefined') {
    return null;
  }
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  // Both range endpoints must remain inside the same page text layer (reject cross-page drags)
  if (!textLayer.contains(range.startContainer) || !textLayer.contains(range.endContainer)) {
    return null;
  }
  const quotedText = selection.toString().replace(/\s+/g, ' ').trim();
  const rects = normalizeSelectionRects(
    Array.from(range.getClientRects()),
    surface.getBoundingClientRect(),
  );
  if (quotedText.length === 0 || rects.length === 0) {
    return null;
  }
  return { quotedText, rects };
}

function pointHitsHighlight(
  nx: number,
  ny: number,
  highlights: readonly LibraryHighlight[],
): LibraryHighlight | null {
  for (let i = highlights.length - 1; i >= 0; i -= 1) {
    const hl = highlights[i];
    for (const r of hl.rects) {
      if (nx >= r.x && nx <= r.x + r.w && ny >= r.y && ny <= r.y + r.h) {
        return hl;
      }
    }
  }
  return null;
}

export function PdfPageCanvas({
  bookId,
  metrics,
  scalePermille,
  displayWidthPx,
  displayHeightPx,
  highlights,
  activeHighlightId = null,
  searchRects = [],
  activeSearchRect = false,
  onSelectHighlight,
  onTextSelection,
  onTouchSelectionChange,
  disableSelection = false,
  onPageTap,
  onError,
}: PdfPageCanvasProps) {
  const pageSurfaceRef = useRef<HTMLDivElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onTextSelectionRef = useRef(onTextSelection);
  onTextSelectionRef.current = onTextSelection;
  const onTouchSelectionChangeRef = useRef(onTouchSelectionChange);
  onTouchSelectionChangeRef.current = onTouchSelectionChange;
  const usesExternalTouchBar = Boolean(onTouchSelectionChange);
  const mouseDragActiveRef = useRef<boolean>(false);
  const lastPointerTypeRef = useRef<string>('');
  const capturingTouchHighlightRef = useRef<boolean>(false);
  const pendingTouchPayloadRef = useRef<PageSelectionPayload | null>(null);
  const [textLayout, setTextLayout] = useState<PdfPageTextLayout | null>(null);
  const [pendingTouchSelection, setPendingTouchSelection] = useState<PageSelectionPayload | null>(
    null,
  );
  const [loadedTiles, setLoadedTiles] = useState<{ key: string; ids: string[] }>({
    key: '',
    ids: [],
  });

  const pageIndex = metrics.pageIndex;
  const hasTextSelectionHandler = Boolean(onTextSelection);
  const renderKey = `${bookId}:${pageIndex}:${scalePermille}`;
  const isQuadMode = scalePermille >= QUAD_TILE_THRESHOLD_PERMILLE;
  const expectedTileCount = isQuadMode ? 4 : 1;
  const isImageLoading =
    loadedTiles.key !== renderKey || loadedTiles.ids.length < expectedTileCount;

  const markTileDone = (tileId: string) => {
    setLoadedTiles((prev) => {
      if (prev.key !== renderKey) {
        return { key: renderKey, ids: [tileId] };
      }
      if (prev.ids.includes(tileId)) {
        return prev;
      }
      return { key: renderKey, ids: [...prev.ids, tileId] };
    });
  };

  useEffect(() => {
    let cancelled = false;
    setTextLayout(null);

    ashApi
      .libraryGetPageTextLayout(bookId, pageIndex)
      .then((layout) => {
        if (!cancelled) {
          setTextLayout(layout);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          onErrorRef.current?.(String(err));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [bookId, pageIndex]);

  useEffect(() => {
    if (disableSelection || !hasTextSelectionHandler) {
      capturingTouchHighlightRef.current = false;
      pendingTouchPayloadRef.current = null;
      setPendingTouchSelection(null);
      onTouchSelectionChangeRef.current?.(pageIndex, null);
      return;
    }

    capturingTouchHighlightRef.current = false;
    pendingTouchPayloadRef.current = null;
    setPendingTouchSelection(null);

    const handleSelectionChange = () => {
      if (mouseDragActiveRef.current) {
        return;
      }
      const payload = extractPageSelectionPayload(textLayerRef.current, pageSurfaceRef.current);
      if (onTouchSelectionChangeRef.current) {
        onTouchSelectionChangeRef.current(pageIndex, payload);
        return;
      }
      if (!payload && capturingTouchHighlightRef.current) {
        // Preserve captured selection if pressing "Tạo highlight" collapsed the native range before click
        return;
      }
      pendingTouchPayloadRef.current = payload;
      setPendingTouchSelection(payload);
    };

    const handleWindowMouseUp = () => {
      mouseDragActiveRef.current = false;
      if (lastPointerTypeRef.current === 'touch') {
        lastPointerTypeRef.current = '';
      }
      if (capturingTouchHighlightRef.current) {
        window.setTimeout(() => {
          if (capturingTouchHighlightRef.current) {
            capturingTouchHighlightRef.current = false;
            const payload = extractPageSelectionPayload(
              textLayerRef.current,
              pageSurfaceRef.current,
            );
            pendingTouchPayloadRef.current = payload;
            setPendingTouchSelection(payload);
          }
        }, 120);
      }
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    window.addEventListener('mouseup', handleWindowMouseUp);
    window.addEventListener('pointercancel', handleWindowMouseUp);
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      window.removeEventListener('pointercancel', handleWindowMouseUp);
      onTouchSelectionChangeRef.current?.(pageIndex, null);
    };
  }, [bookId, pageIndex, disableSelection, hasTextSelectionHandler]);

  const widthPt = Math.max(1, textLayout?.width_pt ?? metrics.widthPt ?? 612);
  const heightPt = Math.max(1, textLayout?.height_pt ?? metrics.heightPt ?? 792);

  const handleSurfaceMouseUp = (event: React.MouseEvent<HTMLDivElement>) => {
    mouseDragActiveRef.current = false;
    const surface = pageSurfaceRef.current;
    if (!surface) {
      return;
    }

    if (!disableSelection && onTextSelection) {
      const payload = extractPageSelectionPayload(textLayerRef.current, surface);
      if (payload) {
        pendingTouchPayloadRef.current = null;
        setPendingTouchSelection(null);
        onTouchSelectionChangeRef.current?.(pageIndex, null);
        window.getSelection()?.removeAllRanges();
        onTextSelection(pageIndex, payload.quotedText, payload.rects);
        return;
      }
    }

    // Collapsed click/tap: check if user tapped an existing highlight, otherwise toggle mobile chrome
    const bounds = surface.getBoundingClientRect();
    if (bounds.width > 0 && bounds.height > 0) {
      const nx = (event.clientX - bounds.left) / bounds.width;
      const ny = (event.clientY - bounds.top) / bounds.height;
      const hitHighlight = pointHitsHighlight(nx, ny, highlights);
      if (hitHighlight) {
        onSelectHighlight?.(hitHighlight);
        return;
      }
    }

    onPageTap?.(pageIndex);
  };

  const surfaceStyle =
    displayWidthPx !== undefined && displayHeightPx !== undefined
      ? {
          width: `${displayWidthPx}px`,
          height: `${displayHeightPx}px`,
          backgroundColor: '#FFFFFF',
        }
      : {
          width: `${Math.round((scalePermille / 1000) * 100)}%`,
          maxWidth: `${Math.round((scalePermille / 1000) * 760)}px`,
          minWidth: '260px',
          aspectRatio: `${widthPt} / ${heightPt}`,
          backgroundColor: '#FFFFFF',
        };

  return (
    <div
      ref={pageSurfaceRef}
      data-page-canvas={pageIndex}
      data-quad-mode={isQuadMode ? 'true' : 'false'}
      onPointerDown={(e) => {
        lastPointerTypeRef.current = e.pointerType;
        if (e.pointerType === 'mouse') {
          mouseDragActiveRef.current = true;
        } else {
          mouseDragActiveRef.current = false;
        }
      }}
      onTouchStart={() => {
        lastPointerTypeRef.current = 'touch';
        mouseDragActiveRef.current = false;
      }}
      onTouchEnd={() => {
        if (disableSelection || !onTextSelectionRef.current) {
          return;
        }
        const payload = extractPageSelectionPayload(textLayerRef.current, pageSurfaceRef.current);
        if (payload) {
          if (onTouchSelectionChangeRef.current) {
            onTouchSelectionChangeRef.current(pageIndex, payload);
          } else {
            pendingTouchPayloadRef.current = payload;
            setPendingTouchSelection(payload);
          }
        }
      }}
      onMouseDown={() => {
        if (lastPointerTypeRef.current !== 'touch') {
          mouseDragActiveRef.current = true;
        }
      }}
      onMouseUp={handleSurfaceMouseUp}
      className="pdf-page-surface relative shrink-0 select-text overflow-hidden rounded-sm border shadow-sm"
      style={{
        ...surfaceStyle,
        borderColor: 'var(--border-strong)',
      }}
    >
      {isQuadMode ? (
        <div
          data-quad-grid="true"
          className="pointer-events-none grid h-full w-full grid-cols-2 grid-rows-2 gap-0 select-none"
        >
          {QUAD_TILES.map((tile) => {
            const tileId = `${tile.row}_${tile.col}`;
            return (
              <img
                key={tileId}
                src={buildPdfTileUrl(bookId, pageIndex, scalePermille, tile)}
                alt={`Trang ${pageIndex + 1} góc ${tile.row}-${tile.col}`}
                draggable={false}
                onLoad={() => markTileDone(tileId)}
                onError={() => {
                  markTileDone(tileId);
                  onErrorRef.current?.(`Không thể nạp mảnh trang ${pageIndex + 1} (${tileId})`);
                }}
                className="block h-full w-full select-none object-fill"
              />
            );
          })}
        </div>
      ) : (
        <img
          src={buildPdfTileUrl(bookId, pageIndex, scalePermille)}
          alt={`Trang PDF ${pageIndex + 1}`}
          draggable={false}
          onLoad={() => markTileDone('full')}
          onError={() => {
            markTileDone('full');
            onErrorRef.current?.(`Không thể nạp ảnh trang ${pageIndex + 1}`);
          }}
          className="pointer-events-none block h-full w-full select-none"
        />
      )}

      {/* Search hit rectangles */}
      {searchRects.length > 0 && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10">
          {searchRects.map((rect, idx) => (
            <div
              key={`search-${pageIndex}-${idx}`}
              data-search-rect="true"
              className={`pdf-search-rect absolute ${activeSearchRect ? 'is-current-hit' : ''}`}
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${Math.max(rect.w * 100, 0.4)}%`,
                height: `${Math.max(rect.h * 100, 0.6)}%`,
              }}
            />
          ))}
        </div>
      )}

      {/* 5-color user highlight rectangles */}
      {highlights.length > 0 && (
        <div className="pointer-events-none absolute inset-0 z-10">
          {highlights.map((hl) => {
            const colorMeta = resolveHighlightColorOption(hl.colorKey);
            const isActive = hl.id === activeHighlightId;
            return (
              <Fragment key={hl.id}>
                {hl.rects.map((rect, rIdx) => (
                  <div
                    key={`${hl.id}-rect-${rIdx}`}
                    data-highlight-rect={hl.id}
                    className={`pdf-hl-rect ${colorMeta.className} ${isActive ? 'is-active' : ''} absolute`}
                    style={{
                      left: `${rect.x * 100}%`,
                      top: `${rect.y * 100}%`,
                      width: `${Math.max(rect.w * 100, 0.4)}%`,
                      height: `${Math.max(rect.h * 100, 0.6)}%`,
                    }}
                  />
                ))}
              </Fragment>
            );
          })}
        </div>
      )}

      {/* Transparent PDFium character/word selection layer */}
      <div
        ref={textLayerRef}
        aria-label={`Lớp chữ chọn văn bản trang ${pageIndex + 1}`}
        className="absolute inset-0 z-20 overflow-hidden"
      >
        {textLayout?.spans.map((span, idx) => (
          <Fragment key={`${pageIndex}-span-${idx}`}>
            <span
              className="pdf-text-span absolute block select-text overflow-hidden whitespace-pre"
              style={{
                left: `${span.x * 100}%`,
                top: `${span.y * 100}%`,
                width: `${Math.max(span.w * 100, 0.4)}%`,
                height: `${Math.max(span.h * 100, 0.8)}%`,
                fontSize: `${Math.max(span.h * 100 * 0.92, 0.5)}cqh`,
                lineHeight: 1,
                color: 'transparent',
              }}
            >
              {span.text}
            </span>
            {' '}
          </Fragment>
        ))}
      </div>

      {/* Accessible margin marker buttons for selecting highlights by keyboard or direct click */}
      {highlights.length > 0 && (
        <div className="pointer-events-none absolute inset-y-0 right-1 z-30">
          {highlights.map((hl) => {
            const firstRect = hl.rects[0];
            if (!firstRect) {
              return null;
            }
            const colorMeta = resolveHighlightColorOption(hl.colorKey);
            const isActive = hl.id === activeHighlightId;
            return (
              <button
                key={`pin-${hl.id}`}
                type="button"
                data-highlight-pin={hl.id}
                onMouseUp={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectHighlight?.(hl);
                }}
                aria-label={`Mở highlight: ${hl.quotedText.slice(0, 48)}`}
                title={hl.noteText || hl.quotedText}
                className="pointer-events-auto absolute right-0 flex min-h-12 min-w-12 items-center justify-end border-0 bg-transparent p-0 md:min-h-6 md:min-w-5"
                style={{
                  top: `${Math.min(95, Math.max(1, firstRect.y * 100))}%`,
                }}
              >
                <span
                  aria-hidden="true"
                  className="block h-5 w-2.5 rounded-sm border transition-transform"
                  style={{
                    backgroundColor: colorMeta.swatchVar,
                    borderColor: isActive ? 'var(--text-primary)' : 'rgba(0, 0, 0, 0.25)',
                    transform: isActive ? 'scale(1.15)' : undefined,
                  }}
                />
              </button>
            );
          })}
        </div>
      )}

      {/* Subtle page badge + loading badge */}
      <div
        className="font-mono tabular-nums pointer-events-none absolute bottom-1.5 right-2 z-30 rounded px-1.5 py-0.5 text-[11px]"
        style={{
          backgroundColor: 'rgba(15, 15, 16, 0.72)',
          color: '#EDEDED',
        }}
      >
        {metrics.label && metrics.label !== String(pageIndex + 1)
          ? `${metrics.label} · #${pageIndex + 1}`
          : `${pageIndex + 1}`}
      </div>

      {!usesExternalTouchBar &&
        !disableSelection &&
        hasTextSelectionHandler &&
        pendingTouchSelection && (
        <button
          type="button"
          data-testid={`touch-highlight-btn-${pageIndex}`}
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            capturingTouchHighlightRef.current = true;
            const fresh = extractPageSelectionPayload(textLayerRef.current, pageSurfaceRef.current);
            if (fresh) {
              pendingTouchPayloadRef.current = fresh;
            }
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            capturingTouchHighlightRef.current = true;
          }}
          onMouseUp={(e) => e.stopPropagation()}
          onTouchStart={(e) => {
            e.stopPropagation();
            capturingTouchHighlightRef.current = true;
            const fresh = extractPageSelectionPayload(textLayerRef.current, pageSurfaceRef.current);
            if (fresh) {
              pendingTouchPayloadRef.current = fresh;
            }
          }}
          onTouchEnd={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            capturingTouchHighlightRef.current = false;
            const payload =
              extractPageSelectionPayload(textLayerRef.current, pageSurfaceRef.current) ??
              pendingTouchPayloadRef.current;
            pendingTouchPayloadRef.current = null;
            setPendingTouchSelection(null);
            window.getSelection()?.removeAllRanges();
            if (payload) {
              onTextSelectionRef.current?.(pageIndex, payload.quotedText, payload.rects);
            }
          }}
          className={`primary-btn pointer-events-auto absolute z-40 min-h-12 min-w-12 px-3.5 text-xs font-medium shadow-md ${
            (pendingTouchSelection.rects[0]?.y ?? 0.5) < 0.25 ? 'bottom-2 left-2' : 'top-2 left-2'
          }`}
        >
          <Highlighter size={14} aria-hidden="true" />
          <span>Tạo highlight</span>
        </button>
      )}

      {isImageLoading && (
        <div
          className="font-mono tabular-nums pointer-events-none absolute right-2 top-2 z-30 rounded px-2 py-0.5 text-[11px] font-medium"
          style={{
            backgroundColor: 'rgba(15, 15, 16, 0.76)',
            color: '#EDEDED',
          }}
        >
          Đang dựng {pageIndex + 1}...
        </div>
      )}
    </div>
  );
}
