import { MIN_SPLIT, splitLayout } from './workbenchHelpers';
import { describe, expect, it } from 'vitest';
import {
  codeToRating,
  describeAdvisedReason,
  formatCountdownMs,
  formatOptionLetter,
  makeOverrideIdempotencyKey,
  ratingToCode,
  safeBuildSvgUrl,
  splitCitationSources,
  splitDiscrepancyNote,
} from './workbenchHelpers';

describe('workbenchHelpers', () => {
  it('splits multi-source citations cleanly outside parentheses', () => {
    expect(splitCitationSources('')).toEqual([]);
    expect(splitCitationSources('   ')).toEqual([]);
    expect(splitCitationSources('Miller 9e (Ch 12; p. 410); Morgan 6e p. 115')).toEqual([
      'Miller 9e (Ch 12; p. 410)',
      'Morgan 6e p. 115',
    ]);
  });

  it('splits discrepancy notes and re-indexes UTF-16 term spans', () => {
    const plain = splitDiscrepancyNote('Giải thích chuẩn.', [
      {
        startUtf16: 11,
        endUtf16: 16,
        matchedText: 'chuẩn',
        canonicalTerm: 'chuẩn',
        evidenceCount: 1,
      },
    ]);
    expect(plain.discrepancyText).toBeNull();
    expect(plain.mainText).toBe('Giải thích chuẩn.');
    expect(plain.mainSpans).toHaveLength(1);

    const raw = 'Chính văn. [LệchNguồn] Ghi chú khác biệt Propofol';
    const propStart = raw.indexOf('Propofol');
    const split = splitDiscrepancyNote(raw, [
      {
        startUtf16: 0,
        endUtf16: 9,
        matchedText: 'Chính văn',
        canonicalTerm: 'chính văn',
        evidenceCount: 1,
      },
      {
        startUtf16: propStart,
        endUtf16: propStart + 'Propofol'.length,
        matchedText: 'Propofol',
        canonicalTerm: 'propofol',
        evidenceCount: 2,
      },
    ]);
    expect(split.mainText).toBe('Chính văn.');
    expect(split.discrepancyText).toBe('Ghi chú khác biệt Propofol');
    expect(split.mainSpans).toHaveLength(1);
    expect(split.discrepancySpans).toHaveLength(1);
    expect(
      split.discrepancyText?.slice(
        split.discrepancySpans[0].startUtf16,
        split.discrepancySpans[0].endUtf16,
      ),
    ).toBe('Propofol');
  });

  it('maps FSRS ratings and codes round-trip with clamping', () => {
    expect(ratingToCode('again')).toBe(1);
    expect(ratingToCode('hard')).toBe(2);
    expect(ratingToCode('good')).toBe(3);
    expect(ratingToCode('easy')).toBe(4);
    expect(codeToRating(1)).toBe('again');
    expect(codeToRating(2)).toBe('hard');
    expect(codeToRating(3)).toBe('good');
    expect(codeToRating(4)).toBe('easy');
    expect(codeToRating(0)).toBe('again');
    expect(codeToRating(99)).toBe('easy');
  });

  it('formats exam countdowns across seconds, minutes, and hours', () => {
    expect(formatCountdownMs(-500)).toBe('00:00');
    expect(formatCountdownMs(0)).toBe('00:00');
    expect(formatCountdownMs(65_000)).toBe('01:05');
    expect(formatCountdownMs(3_661_000)).toBe('01:01:01');
  });

  it('formats option letters and safe SVG media URLs', () => {
    expect(formatOptionLetter({ ordinal: 1, optionLabel: 'E' }, 0)).toBe('E');
    expect(formatOptionLetter({ ordinal: 2, optionLabel: '' }, 1)).toBe('B');
    expect(formatOptionLetter({ ordinal: 5 }, 4)).toBe('5');

    const validSha = 'a'.repeat(64);
    expect(safeBuildSvgUrl(validSha)).toEqual({
      url: `https://ashmedia.localhost/svg/${validSha}?scale=1000`,
      error: null,
    });
    const invalid = safeBuildSvgUrl('not-sha256');
    expect(invalid.url).toBeNull();
    expect(invalid.error).toBeTruthy();
  });

  it('describes advised FSRS reason codes and generates idempotency keys', () => {
    expect(describeAdvisedReason('incorrect')).toContain('Lại');
    expect(describeAdvisedReason('fast_confident_recall')).toContain('Dễ');
    expect(describeAdvisedReason('custom_reason')).toBe('custom_reason');
    expect(makeOverrideIdempotencyKey('log-1', 3, 7)).toContain('override:log-1:3:');
  });
});

describe('Chia khung theo chiều rộng hữu dụng', () => {
  it('không cấp tay nắm khi cả hai khung vừa đủ chỗ', () => {
    expect(MIN_SPLIT + 52).toBe(964);
    expect(MIN_SPLIT + 240).toBe(1152);
    expect(splitLayout(912, 52)).toMatchObject({ question: 440, source: 460, canResize: false });
    expect(splitLayout(913, 52).canResize).toBe(true);
  });

  it('giới hạn độ rộng hai phía ở mọi kích thước mà không phụ thuộc tỷ lệ cũ', () => {
    for (const width of [912, 913, 1200, 1228, 1360, 1996]) {
      for (const pct of [0, 35, 52, 80, 100]) {
        const layout = splitLayout(width, pct);
        expect(layout.question).toBeGreaterThanOrEqual(440);
        expect(layout.source).toBeGreaterThanOrEqual(460);
        expect(layout.question + layout.source + 12).toBe(width);
      }
    }
    expect(splitLayout(1228, 52)).toMatchObject({ question: 632, source: 584 });
  });
});
