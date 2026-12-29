import { describe, expect, it } from 'vitest';
import {
  RATING_LABELS_VI,
  codeToRating,
  formatDueDateTimeVi,
  formatDueDateVi,
  formatReviewScheduleVi,
  ratingToCode,
} from './reviewFormatting';

describe('Định dạng lịch ôn chung cho Bàn học và Thẻ ghi nhớ', () => {
  it.each([
    [1, 'again', 'Lại'],
    [2, 'hard', 'Khó'],
    [3, 'good', 'Tốt'],
    [4, 'easy', 'Dễ'],
  ] as const)('giữ mã %i, mức %s và nhãn %s', (code, rating, label) => {
    expect(codeToRating(code)).toBe(rating);
    expect(ratingToCode(rating)).toBe(code);
    expect(RATING_LABELS_VI[rating]).toBe(label);
  });

  it('hiển thị đúng ngày và giờ địa phương khi ôn lại qua giao thừa', () => {
    const dueEpochMs = new Date(2026, 11, 31, 23, 55).getTime() + 10 * 60_000;
    expect(formatDueDateTimeVi(dueEpochMs)).toBe('00:05, Thứ Sáu, 01/01/2027');
    expect(formatReviewScheduleVi({ scheduledDays: 0, dueEpochMs }))
      .toBe('ôn lại sau 10 phút — 00:05, Thứ Sáu, 01/01/2027');
  });

  it('dùng ngày đã lưu và chỉ hiển thị giờ cho lượt ôn ngắn', () => {
    const dueEpochMs = new Date(2028, 1, 29, 23, 59).getTime();
    expect(formatDueDateVi(dueEpochMs)).toBe('Thứ Ba, 29/02/2028');
    expect(formatReviewScheduleVi({ scheduledDays: 3, dueEpochMs }))
      .toBe('ôn lại sau 3 ngày — Thứ Ba, 29/02/2028');
  });
});
