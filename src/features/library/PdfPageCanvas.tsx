import { Highlighter } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { watchPdfSelection } from '../../lib/androidTouch';
import { buildPdfTileUrl, type PdfQuadTile } from '../../lib/protocol';
import {
  ashApi,
  type LibraryHighlight,
  type NormalizedRect,
  type PdfPageLink,
  type PdfPageMetrics,
  type PdfPageTextLayout,
} from '../../lib/tauriApi';
import { normalizeSelectionRects } from './selectionRects';
import type { PdfReadingTone } from './pdfReadingTone';
import { extractSpacedTextFromRange, groupSpansIntoTextLines } from './textLayerLines';

export type HighlightColorKey = 'amber' | 'teal' | 'emerald' | 'cobalt' | 'rose';

export interface HighlightColorOption {
  key: HighlightColorKey;
  label: string;
  className: string;
}

export const HIGHLIGHT_COLOR_OPTIONS: readonly HighlightColorOption[] = [
  { key: 'amber', label: 'Vàng hổ phách', className: 'pdf-hl-amber' },
  { key: 'teal', label: 'Xanh ngọc', className: 'pdf-hl-teal' },
  { key: 'emerald', label: 'Lục bảo', className: 'pdf-hl-emerald' },
  { key: 'cobalt', label: 'Xanh lam', className: 'pdf-hl-cobalt' },
  { key: 'rose', label: 'San hô', className: 'pdf-hl-rose' },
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
  renderScalePermille?: number;
  deferRaster?: boolean;
  onRasterSettled?: () => void;
  displayWidthPx?: number;
  displayHeightPx?: number;
  readingTone?: PdfReadingTone;
  peekOriginal?: boolean;
  highlights: readonly LibraryHighlight[];
  activeHighlightId?: string | null;
  sourceRects?: boolean;
  searchRects?: readonly NormalizedRect[];
  activeSearchRects?: readonly NormalizedRect[];
  /** `fromPage`: chạm hoặc bấm trên trang, không qua nút vạch lề. */
  onSelectHighlight?: (highlight: LibraryHighlight, fromPage?: boolean) => void;
  onActivateLink?: (link: PdfPageLink, pageIndex: number) => void;
  onTextSelection?: (pageIndex: number, quotedText: string, rects: NormalizedRect[]) => void;
  onTouchSelectionChange?: (pageIndex: number, payload: PageSelectionPayload | null) => void;
  disableSelection?: boolean;
  onPageTap?: (pageIndex: number) => void;
  onPageDoubleTap?: (pageIndex: number, clientPoint: { x: number; y: number }) => void;
  onError?: (message: string) => void;
}

export interface PageSelectionPayload {
  quotedText: string;
  rects: NormalizedRect[];
}

let sharedMeasureCtx: CanvasRenderingContext2D | null | undefined;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (sharedMeasureCtx !== undefined) {
    return sharedMeasureCtx;
  }
  if (typeof document === 'undefined' || (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent))) {
    sharedMeasureCtx = null;
    return null;
  }
  try {
    const canvas = document.createElement('canvas');
    sharedMeasureCtx = canvas.getContext('2d');
  } catch {
    sharedMeasureCtx = null;
  }
  return sharedMeasureCtx ?? null;
}

function computeLineScaleX(text: string, targetWidthPx: number, fontSizePx: number): number | null {
  if (!text || targetWidthPx <= 0 || fontSizePx <= 0) {
    return null;
  }
  const ctx = getMeasureContext();
  if (!ctx) {
    return null;
  }
  ctx.font = `${fontSizePx}px sans-serif`;
  const measuredWidth = ctx.measureText(text).width;
  if (!Number.isFinite(measuredWidth) || measuredWidth <= 0) {
    return null;
  }
  return Math.min(2.2, Math.max(0.45, targetWidthPx / measuredWidth));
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
  const quotedText = extractSpacedTextFromRange(range, textLayer);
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

/** Bằng ngưỡng nhấn giữ mặc định của Android. */
const LONG_PRESS_MS = 500;

/** Vạch lề gần điểm chạm nhất trong vùng 48 dp của nó. Trên Android vùng này không nhận con trỏ để
 *  nhấn giữ chọn chữ và liên kết bên dưới vẫn chạy, nên trang tự tìm vạch khi chạm nhẹ. */
function highlightPinAt(surface: HTMLElement, x: number, y: number): string | null {
  let nearest: string | null = null;
  let best = Infinity;
  for (const pin of surface.querySelectorAll<HTMLElement>('[data-highlight-pin]:not([data-offscreen])')) {
    const box = pin.getBoundingClientRect();
    const distance = Math.abs(y - (box.top + box.height / 2));
    if (box.width > 0 && x >= box.left && x <= box.right && distance <= box.height / 2 && distance < best) {
      nearest = pin.dataset.highlightPin ?? null;
      best = distance;
    }
  }
  return nearest;
}

export function PdfPageCanvas({
  bookId,
  metrics,
  scalePermille,
  renderScalePermille,
  deferRaster = false,
  onRasterSettled,
  displayWidthPx,
  displayHeightPx,
  readingTone = 'original',
  peekOriginal = false,
  highlights,
  activeHighlightId = null,
  sourceRects = false,
  searchRects = [],
  activeSearchRects,
  onSelectHighlight,
  onActivateLink,
  onTextSelection,
  onTouchSelectionChange,
  disableSelection = false,
  onPageTap,
  onPageDoubleTap,
  onError,
}: PdfPageCanvasProps) {
  const pageSurfaceRef = useRef<HTMLDivElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onPageDoubleTapRef = useRef(onPageDoubleTap);
  onPageDoubleTapRef.current = onPageDoubleTap;
  const onTextSelectionRef = useRef(onTextSelection);
  onTextSelectionRef.current = onTextSelection;
  const onActivateLinkRef = useRef(onActivateLink);
  onActivateLinkRef.current = onActivateLink;
  const onTouchSelectionChangeRef = useRef(onTouchSelectionChange);
  onTouchSelectionChangeRef.current = onTouchSelectionChange;
  const usesExternalTouchBar = Boolean(onTouchSelectionChange);
  const mouseDragActiveRef = useRef<boolean>(false);
  const lastPointerTypeRef = useRef<string>('');
  const linkPointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const tapStartRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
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
  const [committedUnderlay, setCommittedUnderlay] = useState<{
    pageKey: string;
    scalePermille: number;
    isQuadMode: boolean;
  } | null>(null);

  const pageIndex = metrics.pageIndex;
  const pageKey = `${bookId}:${pageIndex}`;
  const hasCommittedPage = committedUnderlay?.pageKey === pageKey;
  const effectiveRenderScale = deferRaster && hasCommittedPage
    ? committedUnderlay.scalePermille
    : renderScalePermille ?? scalePermille;
  const hasTextSelectionHandler = Boolean(onTextSelection);
  const hasActivateLinkHandler = Boolean(onActivateLink);
  const rasterOnly = disableSelection && !hasActivateLinkHandler;
  const renderKey = `${bookId}:${pageIndex}:${effectiveRenderScale}`;
  const isQuadMode = effectiveRenderScale >= QUAD_TILE_THRESHOLD_PERMILLE;
  const expectedTileCount = isQuadMode ? 4 : 1;
  const isImageLoading =
    loadedTiles.key !== renderKey || loadedTiles.ids.length < expectedTileCount;
  // Keep an already displayed neighbour mounted when it leaves the centre.
  // Its text, links and geometry stay available even before the first raster.
  const showRaster = !deferRaster || hasCommittedPage || !isImageLoading;

  useEffect(() => {
    if (!isImageLoading) onRasterSettled?.();
  }, [isImageLoading, onRasterSettled]);

  const markTileDone = (tileId: string) => {
    setLoadedTiles((prev) => {
      const nextIds =
        prev.key !== renderKey
          ? [tileId]
          : prev.ids.includes(tileId)
            ? prev.ids
            : [...prev.ids, tileId];
      if (prev.key === renderKey && nextIds === prev.ids) {
        return prev;
      }
      return { key: renderKey, ids: nextIds };
    });
  };

  useEffect(() => {
    if (loadedTiles.key === renderKey && loadedTiles.ids.length >= expectedTileCount) {
      setCommittedUnderlay({
        pageKey,
        scalePermille: effectiveRenderScale,
        isQuadMode,
      });
    }
  }, [loadedTiles, renderKey, expectedTileCount, pageKey, effectiveRenderScale, isQuadMode]);

  useEffect(() => {
    let cancelled = false;
    setTextLayout(null);
    if (rasterOnly) return;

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
  }, [bookId, pageIndex, rasterOnly]);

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

    const handleWindowMouseUp = (event: Event) => {
      const wasMouseDrag = mouseDragActiveRef.current;
      mouseDragActiveRef.current = false;
      linkPointerDownRef.current = null;
      pageSurfaceRef.current?.removeAttribute('data-selecting');
      if (event.type === 'pointercancel') {
        tapStartRef.current = null;
        lastTapRef.current = null;
      }
      if (event.type !== 'pointerup' && lastPointerTypeRef.current === 'touch') {
        lastPointerTypeRef.current = '';
      }
      if (wasMouseDrag && !disableSelection && hasTextSelectionHandler) {
        const payload = extractPageSelectionPayload(textLayerRef.current, pageSurfaceRef.current);
        if (payload) {
          if (onTouchSelectionChangeRef.current) {
            onTouchSelectionChangeRef.current(pageIndex, payload);
          } else {
            pendingTouchPayloadRef.current = payload;
            setPendingTouchSelection(payload);
          }
          return;
        }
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

    const unwatch = pageSurfaceRef.current && textLayerRef.current
      ? watchPdfSelection(pageSurfaceRef.current, textLayerRef.current)
      : undefined;
    document.addEventListener('selectionchange', handleSelectionChange);
    window.addEventListener('mouseup', handleWindowMouseUp);
    window.addEventListener('pointerup', handleWindowMouseUp);
    window.addEventListener('pointercancel', handleWindowMouseUp);
    return () => {
      unwatch?.();
      pageSurfaceRef.current?.removeAttribute('data-selecting');
      document.removeEventListener('selectionchange', handleSelectionChange);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      window.removeEventListener('pointerup', handleWindowMouseUp);
      window.removeEventListener('pointercancel', handleWindowMouseUp);
      onTouchSelectionChangeRef.current?.(pageIndex, null);
    };
  }, [bookId, pageIndex, disableSelection, hasTextSelectionHandler]);

  // Android ghim vạch lề ở mép khung đọc, nên phải ẩn vạch của highlight nằm ngoài khung theo chiều ngang.
  useEffect(() => {
    const surface = pageSurfaceRef.current;
    const scroller = surface?.closest('.ash-shell[data-android-touch] .ash-paper-surface');
    if (!surface || !scroller || highlights.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const visible = new Set<Element>();
    const rects = [...surface.querySelectorAll<HTMLElement>('[data-highlight-rect]')];
    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) visible.add(target);
        else visible.delete(target);
      }
      const shown = new Set([...visible].map((rect) => (rect as HTMLElement).dataset.highlightRect));
      for (const pin of surface.querySelectorAll<HTMLElement>('[data-highlight-pin]')) {
        pin.toggleAttribute('data-offscreen', !shown.has(pin.dataset.highlightPin));
      }
    }, { root: scroller, rootMargin: '100000px -16px' });
    rects.forEach((rect) => observer.observe(rect));
    return () => observer.disconnect();
  }, [highlights]);

  const widthPt = Math.max(1, textLayout?.width_pt ?? metrics.widthPt ?? 612);
  const heightPt = Math.max(1, textLayout?.height_pt ?? metrics.heightPt ?? 792);
  const pageWidthPx =
    displayWidthPx !== undefined && displayWidthPx > 0
      ? displayWidthPx
      : Math.max(260, Math.round((scalePermille / 1000) * 760));
  const pageHeightPx =
    displayHeightPx !== undefined && displayHeightPx > 0
      ? displayHeightPx
      : Math.max(120, Math.round(pageWidthPx * (heightPt / widthPt)));

  const textLines = useMemo(
    () => (textLayout ? groupSpansIntoTextLines(textLayout.spans) : []),
    [textLayout],
  );
  const pageLinks = textLayout?.links ?? [];
  // Tiêu điểm đi theo vị trí trên trang, không theo thứ tự tạo.
  const pinOrder = useMemo(
    () => [...highlights].sort((a, b) =>
      (a.rects[0]?.y ?? 0) - (b.rects[0]?.y ?? 0) || (a.rects[0]?.x ?? 0) - (b.rects[0]?.x ?? 0)),
    [highlights],
  );
  const lineScaleXs = useMemo(
    () =>
      textLines.map((line) =>
        computeLineScaleX(
          line.text,
          line.w * pageWidthPx,
          Math.max(6, line.h * pageHeightPx * 0.92),
        ),
      ),
    [textLines, pageWidthPx, pageHeightPx],
  );

  const handleSurfaceMouseUp = (event: React.MouseEvent<HTMLDivElement>) => {
    const pointerType = lastPointerTypeRef.current;
    if (pointerType === 'touch') {
      lastPointerTypeRef.current = '';
    }
    mouseDragActiveRef.current = false;
    linkPointerDownRef.current = null;
    const tapStart = tapStartRef.current;
    tapStartRef.current = null;
    const surface = pageSurfaceRef.current;
    surface?.removeAttribute('data-selecting');
    if (!surface) {
      return;
    }

    if (!disableSelection && hasTextSelectionHandler) {
      const payload = extractPageSelectionPayload(textLayerRef.current, surface);
      if (payload) {
        if (onTouchSelectionChangeRef.current) {
          pendingTouchPayloadRef.current = null;
          setPendingTouchSelection(null);
          onTouchSelectionChangeRef.current(pageIndex, payload);
        } else {
          pendingTouchPayloadRef.current = payload;
          setPendingTouchSelection(payload);
        }
        return;
      }
    }

    if (event.button !== 0) {
      return;
    }

    if (tapStart && Math.hypot(event.clientX - tapStart.x, event.clientY - tapStart.y) > 10) {
      lastTapRef.current = null;
      return;
    }

    pendingTouchPayloadRef.current = null;
    setPendingTouchSelection(null);
    onTouchSelectionChangeRef.current?.(pageIndex, null);

    // Collapsed click/tap: check if user tapped an existing highlight, otherwise handle tap / double-tap
    const bounds = surface.getBoundingClientRect();
    if (bounds.width > 0 && bounds.height > 0) {
      const nx = (event.clientX - bounds.left) / bounds.width;
      const ny = (event.clientY - bounds.top) / bounds.height;
      const heldLong = tapStart !== null && event.timeStamp - tapStart.at >= LONG_PRESS_MS;
      const pinId = onSelectHighlight && !heldLong ? highlightPinAt(surface, event.clientX, event.clientY) : null;
      const pinned = highlights.find((hl) => hl.id === pinId);
      // Highlight ngay dưới ngón tay thắng vạch lề kế bên. Nhiều highlight chồng nhau thì vạch chọn.
      const hitHighlight =
        pointHitsHighlight(nx, ny, pinned ? [...highlights, pinned] : highlights) ?? pinned;
      if (hitHighlight) {
        lastTapRef.current = null;
        onSelectHighlight?.(hitHighlight, true);
        return;
      }
    }

    if (onPageDoubleTapRef.current && pointerType === 'touch') {
      const now = Date.now();
      const prev = lastTapRef.current;
      if (
        prev &&
        now - prev.time <= 300 &&
        Math.hypot(event.clientX - prev.x, event.clientY - prev.y) <= 28
      ) {
        lastTapRef.current = null;
        onPageDoubleTapRef.current(pageIndex, { x: event.clientX, y: event.clientY });
        return;
      }
      lastTapRef.current = { time: now, x: event.clientX, y: event.clientY };
    } else {
      lastTapRef.current = null;
    }

    onPageTap?.(pageIndex);
  };

  const rasterUnderlayStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!hasCommittedPage || !committedUnderlay || committedUnderlay.isQuadMode) {
      return undefined;
    }
    const underlayUrl = buildPdfTileUrl(bookId, pageIndex, committedUnderlay.scalePermille);
    return {
      backgroundImage: `url("${underlayUrl}")`,
      backgroundSize: '100% 100%',
      backgroundRepeat: 'no-repeat',
    };
  }, [hasCommittedPage, committedUnderlay, bookId, pageIndex]);

  const surfaceStyle =
    displayWidthPx !== undefined && displayHeightPx !== undefined
      ? {
          width: `${displayWidthPx}px`,
          height: `${displayHeightPx}px`,
        }
      : {
          width: `${Math.round((scalePermille / 1000) * 100)}%`,
          maxWidth: `${Math.round((scalePermille / 1000) * 920)}px`,
          minWidth: '260px',
          aspectRatio: `${widthPt} / ${heightPt}`,
        };

  return (
    <div
      ref={pageSurfaceRef}
      data-page-canvas={pageIndex}
      data-quad-mode={isQuadMode ? 'true' : 'false'}
      data-reading-tone={readingTone}
      data-peek-original={peekOriginal ? 'true' : undefined}
      onPointerDown={(e) => {
        lastPointerTypeRef.current = e.pointerType;
        if (e.pointerType !== 'mouse' || e.button === 0) {
          tapStartRef.current = { x: e.clientX, y: e.clientY, at: e.timeStamp };
        }
        if (e.pointerType === 'mouse') {
          mouseDragActiveRef.current = true;
          pageSurfaceRef.current?.setAttribute('data-selecting', 'true');
        } else {
          mouseDragActiveRef.current = false;
          pageSurfaceRef.current?.removeAttribute('data-selecting');
        }
      }}
      onTouchStart={(e) => {
        lastPointerTypeRef.current = 'touch';
        mouseDragActiveRef.current = false;
        pageSurfaceRef.current?.removeAttribute('data-selecting');
        if (e.touches.length > 1) {
          tapStartRef.current = null;
          lastTapRef.current = null;
        } else if (e.touches.length === 1 && !tapStartRef.current) {
          tapStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: e.timeStamp };
        }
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
          pageSurfaceRef.current?.setAttribute('data-selecting', 'true');
        }
      }}
      onMouseUp={handleSurfaceMouseUp}
      onCopy={(event) => {
        const payload = extractPageSelectionPayload(textLayerRef.current, pageSurfaceRef.current);
        if (payload && event.clipboardData) {
          event.preventDefault();
          event.clipboardData.setData('text/plain', payload.quotedText);
        }
      }}
      className="pdf-page-surface relative shrink-0 select-text overflow-hidden rounded-sm"
      style={surfaceStyle}
    >
      <div className="pdf-page-raster" style={rasterUnderlayStyle}>
        {!showRaster ? null : isQuadMode ? (
          <div
            data-quad-grid="true"
            className="pointer-events-none grid h-full w-full grid-cols-2 grid-rows-2 gap-0 select-none"
          >
            {QUAD_TILES.map((tile) => {
              const tileId = `${tile.row}_${tile.col}`;
              return (
                <img
                  key={`${renderKey}:${tileId}`}
                  src={buildPdfTileUrl(bookId, pageIndex, effectiveRenderScale, tile)}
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
            key={renderKey}
            src={buildPdfTileUrl(bookId, pageIndex, effectiveRenderScale)}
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
      </div>

      {/* Search hit rectangles */}
      {searchRects.length > 0 && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-(--z-base)">
          {searchRects.map((rect, idx) => (
            <div
              key={`search-${pageIndex}-${idx}`}
              data-search-rect="true"
              data-source-rect={sourceRects || undefined}
              className={`pdf-search-rect absolute ${activeSearchRects?.includes(rect) ? 'is-current-hit' : ''}`}
              style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${sourceRects ? rect.w * 100 : Math.max(rect.w * 100, 0.4)}%`,
                height: `${sourceRects ? rect.h * 100 : Math.max(rect.h * 100, 0.6)}%`,
              }}
            />
          ))}
        </div>
      )}

      {/* 5-color user highlight rectangles */}
      {highlights.length > 0 && (
        <div className="pointer-events-none absolute inset-0 z-(--z-base)">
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

      {/* Transparent PDFium line-aligned character/word selection layer */}
      <div
        ref={textLayerRef}
        hidden={rasterOnly}
        aria-label={`Lớp chữ chọn văn bản trang ${pageIndex + 1}`}
        className="absolute inset-0 z-(--z-content) overflow-hidden"
      >
        {textLines.map((line, idx) => {
          const scaleX = lineScaleXs[idx];
          return (
            <Fragment key={`${pageIndex}-line-${idx}`}>
              <span
                className="pdf-text-span absolute block select-text whitespace-pre"
                style={{
                  left: `${line.x * 100}%`,
                  top: `${line.y * 100}%`,
                  width: scaleX === null ? `${Math.max(line.w * 100, 0.4)}%` : undefined,
                  height: `${Math.max(line.h * 100 * 1.08, 1.0)}%`,
                  fontFamily: 'sans-serif',
                  fontSize: `${Math.max(line.h * 100 * 0.92, 0.5)}cqh`,
                  lineHeight: 1,
                  color: 'transparent',
                  transform: scaleX !== null ? `scaleX(${scaleX.toFixed(4)})` : undefined,
                  transformOrigin: '0 0',
                }}
              >
                {line.text}
              </span>
              {' '}
            </Fragment>
          );
        })}
      </div>

      {/* Interactive PDF internal GoTo and sanitized external URI link hotspots */}
      {pageLinks.length > 0 && !disableSelection && hasActivateLinkHandler && (
        <div
          className="pdf-link-layer pointer-events-none absolute inset-0 z-(--z-toolbar)"
          aria-label={`Liên kết trong trang ${pageIndex + 1}`}
        >
          {pageLinks.map((link, idx) => {
            const label =
              link.target.kind === 'internal'
                ? `Đi tới trang ${link.target.pageIndex + 1}`
                : `Mở liên kết ngoài: ${link.target.url}`;
            return (
              <button
                key={`link-${pageIndex}-${idx}`}
                type="button"
                data-pdf-link={idx}
                data-pdf-link-kind={link.target.kind}
                aria-label={label}
                title={label}
                className="pdf-link-hotspot pointer-events-auto absolute border-0 bg-transparent p-0"
                style={{
                  left: `${link.x * 100}%`,
                  top: `${link.y * 100}%`,
                  width: `${Math.max(link.w * 100, 0.6)}%`,
                  height: `${Math.max(link.h * 100, 0.8)}%`,
                }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  linkPointerDownRef.current = { x: e.clientX, y: e.clientY };
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                }}
                onMouseUp={(e) => {
                  e.stopPropagation();
                }}
                onTouchStart={(e) => {
                  e.stopPropagation();
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  const down = linkPointerDownRef.current;
                  linkPointerDownRef.current = null;
                  if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) {
                    return;
                  }
                  if (typeof window !== 'undefined') {
                    window.getSelection()?.removeAllRanges();
                  }
                  onTouchSelectionChangeRef.current?.(pageIndex, null);
                  onActivateLinkRef.current?.(link, pageIndex);
                }}
              />
            );
          })}
        </div>
      )}

      {/* Accessible margin marker buttons for selecting highlights by keyboard or direct click */}
      {highlights.length > 0 && (
        <div className="pointer-events-none absolute inset-y-0 right-1 z-(--z-popover)">
          {pinOrder.map((hl) => {
            const firstRect = hl.rects[0];
            if (!firstRect) {
              return null;
            }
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
                className="pointer-events-auto absolute right-0 flex min-h-touch min-w-12 items-center justify-end border-0 bg-transparent p-0 md:min-h-6 md:min-w-5"
                style={{
                  top: `${Math.min(95, Math.max(1, firstRect.y * 100))}%`,
                }}
              >
                <span
                  aria-hidden="true"
                  data-hl-color={hl.colorKey}
                  data-active={isActive ? 'true' : undefined}
                  className="pdf-hl-pin-bar lib-hl-swatch block h-5 w-2.5 rounded-sm border motion-safe:transition-transform"
                />
              </button>
            );
          })}
        </div>
      )}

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
          className={`ash-btn pointer-events-auto absolute z-(--z-modal) min-h-touch min-w-12 px-3.5 text-label ${
            (pendingTouchSelection.rects[0]?.y ?? 0.5) < 0.25 ? 'bottom-2 left-2' : 'top-2 left-2'
          }`}
          data-variant="primary"
        >
          <Highlighter size={16} aria-hidden="true" />
          <span>Tạo highlight</span>
        </button>
      )}

      {isImageLoading && !hasCommittedPage && (
        <div className="lib-render-badge num pointer-events-none absolute right-2 top-2 z-(--z-popover) rounded px-2 py-0.5 font-medium">
          Đang dựng {pageIndex + 1}...
        </div>
      )}
    </div>
  );
}
