import {
  MIN_SPLIT,
  buildRationaleTermSpans,
  codeToRating,
  computeNavWindow,
  describeAdvisedReason,
  formatCountdownMs,
  formatOptionLetter,
  formatPreviousAttemptVi,
  isLongStem,
  makeOverrideIdempotencyKey,
  ratingToCode,
  resolveQuestionNavStatus,
  safeBuildSvgUrl,
  splitCitationSources,
  splitDiscrepancyNote,
  splitLayout,
} from './workbenchHelpers';
import { describe, expect, it } from 'vitest';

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

describe('PO06 helpers (#197)', () => {
  const opts = [
    { ordinal: 1, optionLabel: 'A' },
    { ordinal: 2, optionLabel: 'B' },
    { ordinal: 3, optionLabel: 'C' },
    { ordinal: 4, optionLabel: 'D' },
  ];
  const ref2026 = new Date(2026, 11, 22, 10, 0, 0);
  const dec3_2026 = new Date(2026, 11, 3, 9, 0, 0).getTime();
  const dec3_2025 = new Date(2025, 11, 3, 9, 0, 0).getTime();

  it('formatPreviousAttemptVi trả đủ 5 dạng câu và null khi rỗng', () => {
    expect(formatPreviousAttemptVi(null, opts, 2, false, ref2026)).toBeNull();
    // 1. Lặp lại đúng lựa chọn sai cũ
    expect(
      formatPreviousAttemptVi(
        { submittedEpochMs: dec3_2026, selectedOptionOrdinal: 2, isCorrect: false, mode: 'tutor' },
        opts,
        2,
        false,
        ref2026,
      ),
    ).toBe('Lần trước, 3/12, bạn cũng chọn B. Hãy đọc kỹ vì sao B chưa đúng.');
    // 2. Lần trước sai, lần này sửa đúng
    expect(
      formatPreviousAttemptVi(
        { submittedEpochMs: dec3_2026, selectedOptionOrdinal: 1, isCorrect: false, mode: 'tutor' },
        opts,
        3,
        true,
        ref2026,
      ),
    ).toBe('Lần trước, 3/12, bạn chọn A. Lần này bạn đã sửa được.');
    // 3. Trung tính (lần trước đúng hoặc chọn sai khác đáp án cũ)
    expect(
      formatPreviousAttemptVi(
        { submittedEpochMs: dec3_2026, selectedOptionOrdinal: 2, isCorrect: true, mode: 'exam' },
        opts,
        2,
        true,
        ref2026,
      ),
    ).toBe('Lần trước, 3/12, bạn chọn B.');
    // 4. Lần trước bỏ trống
    expect(
      formatPreviousAttemptVi(
        { submittedEpochMs: dec3_2026, selectedOptionOrdinal: null, isCorrect: false, mode: 'exam' },
        opts,
        1,
        true,
        ref2026,
      ),
    ).toBe('Lần trước, 3/12, bạn bỏ trống.');
    // 5. Khác năm ghi cả năm
    expect(
      formatPreviousAttemptVi(
        { submittedEpochMs: dec3_2025, selectedOptionOrdinal: 2, isCorrect: true, mode: 'tutor' },
        opts,
        2,
        true,
        ref2026,
      ),
    ).toBe('Lần trước, 3/12/2025, bạn chọn B.');
    // 6. Ngày không hợp lệ (NaN / Infinity) -> null
    expect(
      formatPreviousAttemptVi(
        { submittedEpochMs: Number.NaN, selectedOptionOrdinal: 2, isCorrect: false, mode: 'tutor' },
        opts,
        2,
        false,
        ref2026,
      ),
    ).toBeNull();
    expect(
      formatPreviousAttemptVi(
        { submittedEpochMs: Number.POSITIVE_INFINITY, selectedOptionOrdinal: 2, isCorrect: false, mode: 'tutor' },
        opts,
        2,
        false,
        ref2026,
      ),
    ).toBeNull();
    // 7. Lần trước ĐÚNG (prev.isCorrect=true), lần này sai cùng phương án (đề cập nhật) -> câu trung tính, không dùng "cũng chọn"
    expect(
      formatPreviousAttemptVi(
        { submittedEpochMs: dec3_2026, selectedOptionOrdinal: 2, isCorrect: true, mode: 'tutor' },
        opts,
        2,
        false,
        ref2026,
      ),
    ).toBe('Lần trước, 3/12, bạn chọn B.');
    // 8. Phương án cũ không còn trong danh sách options -> không bịa chữ cái A–D
    expect(
      formatPreviousAttemptVi(
        { submittedEpochMs: dec3_2026, selectedOptionOrdinal: 9, isCorrect: false, mode: 'tutor' },
        opts,
        1,
        true,
        ref2026,
      ),
    ).toBe('Lần trước, 3/12, bạn chọn phương án #9. Lần này bạn đã sửa được.');
  });

  it('isLongStem phân biệt ngưỡng > 260 ký tự', () => {
    expect(isLongStem('a'.repeat(260))).toBe(false);
    expect(isLongStem('a'.repeat(261))).toBe(true);
    expect(isLongStem(`  ${'a'.repeat(260)}  `)).toBe(false);
  });

  it('computeNavWindow tôn trọng giới hạn bề rộng thực tế, không vượt quá maxSlots', () => {
    expect(computeNavWindow(12, 4, 15)).toHaveLength(12);
    const tight12 = computeNavWindow(12, 4, 8);
    expect(tight12.length).toBeLessThanOrEqual(8);
    expect(tight12[0]).toEqual({ kind: 'item', index: 0 });
    expect(tight12.at(-1)).toEqual({ kind: 'item', index: 11 });
    expect(tight12.some((e) => e.kind === 'item' && e.index === 4)).toBe(true);

    const mid = computeNavWindow(200, 100, 15);
    expect(mid.length).toBeLessThanOrEqual(15);
    expect(mid[0]).toEqual({ kind: 'item', index: 0 });
    expect(mid.at(-1)).toEqual({ kind: 'item', index: 199 });
    expect(mid.some((e) => e.kind === 'item' && e.index === 100)).toBe(true);
    expect(mid.filter((e) => e.kind === 'gap')).toHaveLength(2);

    const head = computeNavWindow(200, 2, 11);
    expect(head.length).toBeLessThanOrEqual(11);
    expect(head.filter((e) => e.kind === 'gap')).toHaveLength(1);
    const tail = computeNavWindow(200, 198, 11);
    expect(tail.length).toBeLessThanOrEqual(11);
    expect(tail.filter((e) => e.kind === 'gap')).toHaveLength(1);

    // #241: khi khe nút hẹp (48px trên cảm ứng ở 960/1024px hoặc maxSlots 3..7), không vượt maxSlots và luôn có lối tới mọi câu.
    for (const maxSlots of [3, 4, 7, 9]) {
      for (let idx = 0; idx < 10; idx += 1) {
        const win = computeNavWindow(10, idx, maxSlots);
        expect(win.length, `slots=${maxSlots} idx=${idx}`).toBeLessThanOrEqual(maxSlots);
        expect(win.some((e) => e.kind === 'item' && e.index === idx)).toBe(true);
        const visibleMax = Math.max(
          ...win.filter((e): e is { kind: 'item'; index: number } => e.kind === 'item').map((e) => e.index),
        );
        const hasHiddenLater = Array.from({ length: 10 }, (_, k) => k).some(
          (k) => k > idx && !win.some((e) => e.kind === 'item' && e.index === k),
        );
        if (hasHiddenLater) {
          expect(win.some((e) => e.kind === 'gap' && e.direction === 'next'), `thiếu nút sang nhóm sau slots=${maxSlots} idx=${idx}`).toBe(true);
        }
        expect(visibleMax).toBeLessThan(10);
      }
    }
  });

  it('buildRationaleTermSpans khớp ranh giới từ và không chồng lấn', () => {
    const spans = buildRationaleTermSpans('Truyền Dantrolene tĩnh mạch ngay lập tức.', [
      {
        startUtf16: 0,
        endUtf16: 10,
        matchedText: 'Dantrolene',
        canonicalTerm: 'dantrolene',
        evidenceCount: 3,
      },
    ]);
    expect(spans).toHaveLength(1);
    expect(spans[0].matchedText).toBe('Dantrolene');
    expect(spans[0].canonicalTerm).toBe('dantrolene');
  });

  it('resolveQuestionNavStatus ẩn kết quả khi showResult=false', () => {
    const base = {
      sessionItemId: 1,
      itemOrdinal: 1,
      questionId: 1,
      externalId: 'Q1',
      caseStepOrdinal: null,
      caseTotalSteps: null,
      isLocked: false,
      isFlagged: false,
      hasDraft: true,
      draftOptionOrdinal: 1,
      isSubmitted: true,
      isCorrect: true,
      isUnanswered: false,
    };
    expect(resolveQuestionNavStatus(base, false, false)).toBe('answered');
    expect(resolveQuestionNavStatus(base, true, false)).toBe('correct');
    expect(resolveQuestionNavStatus({ ...base, isLocked: true }, true, false)).toBe('locked');
  });
});
