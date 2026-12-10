import { afterEach, describe, expect, it } from 'vitest';
import { extractSpacedTextFromRange, groupSpansIntoTextLines } from './textLayerLines';

let host: HTMLDivElement | null = null;

afterEach(() => {
  host?.remove();
  host = null;
});

describe('textLayerLines', () => {
  it('merges same-column words into spaced lines without bridging two-column gutters', () => {
    const lines = groupSpansIntoTextLines([
      { text: 'Mặc', x: 0.08, y: 0.2, w: 0.04, h: 0.014 },
      { text: 'dù', x: 0.125, y: 0.2, w: 0.025, h: 0.014 },
      { text: 'phần', x: 0.155, y: 0.2, w: 0.04, h: 0.014 },
      // Right column at the exact same y coordinate separated by a 2-column gutter
      { text: 'Như', x: 0.52, y: 0.2, w: 0.04, h: 0.014 },
      { text: 'đã', x: 0.566, y: 0.2, w: 0.025, h: 0.014 },
      // Next line in left column
      { text: 'lớn', x: 0.08, y: 0.222, w: 0.03, h: 0.014 },
      { text: 'nghiên', x: 0.115, y: 0.222, w: 0.06, h: 0.014 },
    ]);

    expect(lines).toHaveLength(3);
    expect(lines[0].text).toBe('Mặc dù phần');
    expect(lines[0].x).toBeCloseTo(0.08, 4);
    expect(lines[0].w).toBeCloseTo(0.115, 4);
    expect(lines[1].text).toBe('Như đã');
    expect(lines[2].text).toBe('lớn nghiên');
  });

  it('extracts spaced prose across adjacent span elements including partial offsets', () => {
    host = document.createElement('div');
    document.body.appendChild(host);

    const line1 = document.createElement('span');
    line1.className = 'pdf-text-span';
    line1.textContent = 'dựng mô hình phải';

    const line2 = document.createElement('span');
    line2.className = 'pdf-text-span';
    line2.textContent = 'phản ánh chính xác quần thể';

    const line3 = document.createElement('span');
    line3.className = 'pdf-text-span';
    line3.textContent = 'có nguy cơ và mang tính đại diện';

    host.append(line1, line2, line3);

    const range = document.createRange();
    // Partial selection from "mô hình phải" through "chính xác quần thể" and "có nguy cơ"
    range.setStart(line1.firstChild!, 5);
    range.setEnd(line3.firstChild!, 10);

    expect(extractSpacedTextFromRange(range, host)).toBe(
      'mô hình phải phản ánh chính xác quần thể có nguy cơ',
    );
  });
});
