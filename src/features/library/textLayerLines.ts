import type { PdfCharBox } from '../../lib/tauriApi';

export interface PdfTextLine {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function joinLineTokens(left: string, right: string): string {
  if (!left) {
    return right;
  }
  if (!right) {
    return left;
  }
  if (/\s$/.test(left) || /^\s/.test(right)) {
    return `${left}${right}`;
  }
  return `${left} ${right}`;
}

/**
 * Merges PDFium word spans into contiguous single-column line boxes in PDF reading order.
 * Rejects large horizontal gaps (such as 2-column textbook gutters) so adjacent columns
 * stay distinct selectable lines.
 */
export function groupSpansIntoTextLines(spans: readonly PdfCharBox[]): PdfTextLine[] {
  const lines: PdfTextLine[] = [];

  for (const span of spans) {
    if (
      !Number.isFinite(span.x) ||
      !Number.isFinite(span.y) ||
      !Number.isFinite(span.w) ||
      !Number.isFinite(span.h)
    ) {
      continue;
    }
    const text = span.text.replace(/\s+/g, ' ').trim();
    if (!text) {
      continue;
    }

    const x = clamp01(span.x);
    const y = clamp01(span.y);
    const right = clamp01(x + Math.max(0, span.w));
    const bottom = clamp01(y + Math.max(0, span.h));
    const w = right - x;
    const h = bottom - y;
    if (w <= 0 || h <= 0) {
      continue;
    }

    const prev = lines[lines.length - 1];
    if (prev) {
      const refH = Math.max(prev.h, h);
      const prevBottom = prev.y + prev.h;
      const prevRight = prev.x + prev.w;
      const sameBand =
        Math.abs(y - prev.y) <= refH * 0.55 && Math.abs(bottom - prevBottom) <= refH * 0.55;
      const gap = x - prevRight;
      const maxColGap = Math.max(refH * 1.35, 0.024);
      const contiguousWithinColumn = gap >= -refH * 0.35 && gap <= maxColGap;

      if (sameBand && contiguousWithinColumn) {
        const mergedX = Math.min(prev.x, x);
        const mergedY = Math.min(prev.y, y);
        const mergedR = Math.max(prevRight, right);
        const mergedB = Math.max(prevBottom, bottom);
        prev.text = joinLineTokens(prev.text, text);
        prev.x = mergedX;
        prev.y = mergedY;
        prev.w = clamp01(mergedR - mergedX);
        prev.h = clamp01(mergedB - mergedY);
        continue;
      }
    }

    lines.push({ text, x, y, w, h });
  }

  return lines;
}

function rangeIntersectsSpan(range: Range, span: Element): boolean {
  if (typeof range.intersectsNode === 'function') {
    try {
      return range.intersectsNode(span);
    } catch {
      // Fall through to boundary containment check
    }
  }
  if (span.contains(range.startContainer) || span.contains(range.endContainer)) {
    return true;
  }
  if (typeof range.comparePoint === 'function') {
    try {
      return (
        range.comparePoint(span, 0) === 0 ||
        range.comparePoint(span, span.childNodes.length) === 0
      );
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Extracts properly spaced text across absolutely-positioned `.pdf-text-span` line elements
 * without losing spaces between stacked or two-column lines.
 */
export function extractSpacedTextFromRange(range: Range, textLayer: HTMLElement): string {
  const spans = Array.from(textLayer.querySelectorAll('.pdf-text-span'));
  if (spans.length === 0 || !textLayer.ownerDocument) {
    return range.toString().replace(/\s+/g, ' ').trim();
  }

  const fragments: string[] = [];
  for (const span of spans) {
    if (!rangeIntersectsSpan(range, span)) {
      continue;
    }
    try {
      const subRange = textLayer.ownerDocument.createRange();
      subRange.selectNodeContents(span);
      if (span.contains(range.startContainer)) {
        subRange.setStart(range.startContainer, range.startOffset);
      }
      if (span.contains(range.endContainer)) {
        subRange.setEnd(range.endContainer, range.endOffset);
      }
      const piece = subRange.toString().replace(/[\u00AD\r\n]+/g, '').trim();
      if (piece.length > 0) {
        fragments.push(piece);
      }
    } catch {
      // Ignore unselectable synthetic node offsets
    }
  }

  if (fragments.length === 0) {
    return range.toString().replace(/\s+/g, ' ').trim();
  }

  return fragments.join(' ').replace(/\s+/g, ' ').trim();
}
