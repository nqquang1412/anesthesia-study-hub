import type { SrsRating, SrsRatingCode } from './tauriApi';

export const RATING_ORDER: readonly SrsRating[] = ['again', 'hard', 'good', 'easy'];
export const RATING_LABELS_VI: Record<SrsRating, string> = {
  again: 'Lại',
  hard: 'Khó',
  good: 'Tốt',
  easy: 'Dễ',
};

export function ratingToCode(rating: SrsRating): SrsRatingCode {
  switch (rating) {
    case 'again':
      return 1;
    case 'hard':
      return 2;
    case 'good':
      return 3;
    case 'easy':
      return 4;
  }
}

export function codeToRating(code: number): SrsRating {
  return RATING_ORDER[Math.min(3, Math.max(0, Math.trunc(code) - 1))];
}

const DUE_DATE_FORMAT = new Intl.DateTimeFormat('vi-VN', {
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const DUE_TIME_FORMAT = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' });

function capitalizeFirst(text: string): string {
  return text.charAt(0).toLocaleUpperCase('vi-VN') + text.slice(1);
}

/** Dùng múi giờ của thiết bị khi hiển thị thời điểm đã lưu. */
export function formatDueDateVi(dueEpochMs: number): string {
  return capitalizeFirst(DUE_DATE_FORMAT.format(new Date(dueEpochMs)));
}

/** Sau 10 phút, ngày trên thiết bị có thể đã đổi. */
export function formatDueDateTimeVi(dueEpochMs: number): string {
  return `${DUE_TIME_FORMAT.format(new Date(dueEpochMs))}, ${formatDueDateVi(dueEpochMs)}`;
}

export function formatReviewScheduleVi(schedule: { dueEpochMs: number; scheduledDays: number }): string {
  return schedule.scheduledDays <= 0
    ? `ôn lại sau 10 phút — ${formatDueDateTimeVi(schedule.dueEpochMs)}`
    : `ôn lại sau ${schedule.scheduledDays} ngày — ${formatDueDateVi(schedule.dueEpochMs)}`;
}
