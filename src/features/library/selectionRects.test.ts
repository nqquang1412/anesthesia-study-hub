import { describe, expect, it } from 'vitest';
import { normalizeSelectionRects, type RectLike } from './selectionRects';

describe('normalizeSelectionRects', () => {
  it('normalizes_clamps_filters_empty_and_merges_same_line_rects', () => {
    const pageBounds: RectLike = {
      left: 100,
      top: 200,
      right: 500,
      bottom: 1000,
      width: 400,
      height: 800,
    };

    const clientRects: RectLike[] = [
      // Empty box (width === 0) must be filtered out
      { left: 120, top: 240, right: 120, bottom: 256, width: 0, height: 16 },
      // Box completely outside left edge must be filtered out after clamping
      { left: 70, top: 240, right: 95, bottom: 256, width: 25, height: 16 },
      // 3 adjacent boxes on line 1 with 1px vertical jitter; first overflows left (-4px)
      { left: 96, top: 240, right: 140, bottom: 256, width: 44, height: 16 },
      { left: 142, top: 241, right: 200, bottom: 257, width: 58, height: 16 },
      { left: 202, top: 240, right: 260, bottom: 256, width: 58, height: 16 },
      // Separate box on line 2
      { left: 120, top: 280, right: 240, bottom: 296, width: 120, height: 16 },
    ];

    const normalized = normalizeSelectionRects(clientRects, pageBounds);
    expect(normalized).toHaveLength(2);

    const [line1, line2] = normalized;
    expect(line1.x).toBeCloseTo(0, 5);
    expect(line1.y).toBeCloseTo(0.05, 5);
    expect(line1.w).toBeCloseTo(0.4, 5);
    expect(line1.h).toBeCloseTo((257 - 240) / 800, 5);

    expect(line2.x).toBeCloseTo(0.05, 5);
    expect(line2.y).toBeCloseTo(0.1, 5);
    expect(line2.w).toBeCloseTo(0.3, 5);
    expect(line2.h).toBeCloseTo(0.02, 5);

    for (const r of normalized) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(1);
      expect(r.y + r.h).toBeLessThanOrEqual(1);
      expect(r.w).toBeGreaterThan(0);
      expect(r.h).toBeGreaterThan(0);
    }
  });

  it('returns_empty_array_when_page_bounds_are_degenerate', () => {
    const badBounds: RectLike = {
      left: 0,
      top: 0,
      right: 0,
      bottom: 800,
      width: 0,
      height: 800,
    };
    const rects: RectLike[] = [
      { left: 10, top: 10, right: 50, bottom: 26, width: 40, height: 16 },
    ];
    expect(normalizeSelectionRects(rects, badBounds)).toEqual([]);
  });
});
