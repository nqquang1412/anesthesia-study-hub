import type { NormalizedRect } from '../../lib/tauriApi';

export interface RectLike {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

const MIN_NORMALIZED_EXTENT = 1e-6;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function isValidRectLike(rect: RectLike): boolean {
  return (
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function sameLineBand(
  rect: NormalizedRect,
  bandTop: number,
  bandBottom: number,
  bandRefH: number,
): boolean {
  const refH = Math.max(bandRefH, rect.h);
  const topDiff = Math.abs(rect.y - bandTop);
  const bottomDiff = Math.abs(rect.y + rect.h - bandBottom);
  return topDiff <= refH * 0.65 && bottomDiff <= refH * 0.65;
}

/**
 * Normalizes viewport client rects relative to the rendered PDF page bounds into [0..1],
 * drops empty/out-of-bounds fragments, clamps to [0..1], and merges contiguous boxes on the same line.
 */
export function normalizeSelectionRects(
  clientRects: readonly RectLike[],
  pageBounds: RectLike,
): NormalizedRect[] {
  if (!isValidRectLike(pageBounds)) {
    return [];
  }

  const normalized: NormalizedRect[] = [];
  for (const rect of clientRects) {
    if (!isValidRectLike(rect)) {
      continue;
    }

    const rawRight = Number.isFinite(rect.right) ? rect.right : rect.left + rect.width;
    const rawBottom = Number.isFinite(rect.bottom) ? rect.bottom : rect.top + rect.height;
    if (rawRight <= rect.left || rawBottom <= rect.top) {
      continue;
    }

    const x = clamp01((rect.left - pageBounds.left) / pageBounds.width);
    const y = clamp01((rect.top - pageBounds.top) / pageBounds.height);
    const right = clamp01((rawRight - pageBounds.left) / pageBounds.width);
    const bottom = clamp01((rawBottom - pageBounds.top) / pageBounds.height);
    const w = right - x;
    const h = bottom - y;

    if (w <= MIN_NORMALIZED_EXTENT || h <= MIN_NORMALIZED_EXTENT) {
      continue;
    }

    normalized.push({ x, y, w, h });
  }

  if (normalized.length <= 1) {
    return normalized;
  }

  // Group into line clusters before horizontal sorting so 1px vertical jitter never scrambles left-to-right order.
  normalized.sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));

  const lines: { top: number; bottom: number; refH: number; items: NormalizedRect[] }[] = [];
  for (const rect of normalized) {
    let matchedLine = null;
    for (const line of lines) {
      if (sameLineBand(rect, line.top, line.bottom, line.refH)) {
        matchedLine = line;
        break;
      }
    }
    if (matchedLine) {
      matchedLine.items.push(rect);
      matchedLine.top = Math.min(matchedLine.top, rect.y);
      matchedLine.bottom = Math.max(matchedLine.bottom, rect.y + rect.h);
      matchedLine.refH = Math.max(matchedLine.refH, rect.h);
    } else {
      lines.push({
        top: rect.y,
        bottom: rect.y + rect.h,
        refH: rect.h,
        items: [rect],
      });
    }
  }

  const merged: NormalizedRect[] = [];
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    let current: NormalizedRect | null = null;
    for (const rect of line.items) {
      if (!current) {
        current = { ...rect };
        continue;
      }
      const refH = Math.max(current.h, rect.h);
      const currentRight = current.x + current.w;
      const horizontalGap = rect.x - currentRight;
      const maxMergeGap = Math.max(refH * 1.25, 0.008);
      if (rect.x >= current.x - refH * 0.5 && horizontalGap <= maxMergeGap) {
        const nextX = Math.min(current.x, rect.x);
        const nextY = Math.min(current.y, rect.y);
        const nextRight = Math.max(currentRight, rect.x + rect.w);
        const nextBottom = Math.max(current.y + current.h, rect.y + rect.h);
        current = {
          x: nextX,
          y: nextY,
          w: clamp01(nextRight - nextX),
          h: clamp01(nextBottom - nextY),
        };
      } else {
        merged.push(current);
        current = { ...rect };
      }
    }
    if (current) {
      merged.push(current);
    }
  }

  return merged;
}
