import type {
  FlashcardReviewItem,
  SrsRating,
  SrsRatingCode,
  SrsReviewOutcome,
} from '../../lib/tauriApi';
import { formatDueDateTimeVi, formatDueDateVi } from '../workbench/WorkbenchFsrsBar';
import { RATING_LABELS_VI, codeToRating } from '../workbench/workbenchHelpers';
import { parseClozeSegments } from './cloze';

export const SWIPE_COMMIT_ANIMATION_MS = 150;
export const DUE_QUEUE_BATCH_SIZE = 100;

export interface SessionNextDue {
  dueEpochMs: number;
  scheduledDays: number;
}

export interface FlashcardSessionStats {
  /** Tổng số lượt chấm thành công trong phiên (kể cả thẻ chấm Lại rồi ôn lại). */
  reviewTurns: number;
  /** Các thẻ khác nhau đã được chấm ít nhất 1 lần trong phiên. */
  reviewedCardIds: string[];
  counts: Record<SrsRating, number>;
  nextDueByCard: Record<string, SessionNextDue>;
}

export interface ReviewProgress {
  current: number;
  total: number;
  hasMoreUnknown: boolean;
}

export function emptySessionStats(): FlashcardSessionStats {
  return {
    reviewTurns: 0,
    reviewedCardIds: [],
    counts: { again: 0, hard: 0, good: 0, easy: 0 },
    nextDueByCard: {},
  };
}

/**
 * Quy tắc tiến độ x/N trong một phiên ôn của bộ thẻ đang chọn:
 * - x = số lượt chấm thành công trong phiên + 1
 * - N = số lượt chấm thành công trong phiên + số thẻ còn lại (dùng tổng thật từ backend
 *   nếu có khi lô chạm trần 100, nếu không dùng số trong lô hiện tại kèm dấu "+").
 * Khi hàng đợi thay đổi (chấm Lại rồi quay lại hàng sau tải lại, thẻ mới vào hàng,
 * bỏ qua/tạm hoãn/xóa thẻ, tải lại), N cập nhật trực tiếp nên luôn đảm bảo 1 <= x <= N.
 */
export function computeReviewProgress(
  reviewTurns: number,
  queueLength: number,
  options?: {
    hasMoreBatch?: boolean;
    exactBackendRemaining?: number | null;
  },
): ReviewProgress | null {
  if (queueLength <= 0) {
    return null;
  }
  const done = Math.max(0, Math.trunc(reviewTurns));
  const hasMoreBatch = Boolean(options?.hasMoreBatch);
  const exactRemaining = options?.exactBackendRemaining;
  if (
    hasMoreBatch &&
    typeof exactRemaining === 'number' &&
    Number.isFinite(exactRemaining) &&
    exactRemaining >= queueLength
  ) {
    return {
      current: done + 1,
      total: done + Math.trunc(exactRemaining),
      hasMoreUnknown: false,
    };
  }
  return {
    current: done + 1,
    total: done + queueLength,
    hasMoreUnknown: hasMoreBatch,
  };
}

export function formatReviewProgressVi(progress: ReviewProgress): string {
  return `Thẻ ${progress.current}/${progress.total}${progress.hasMoreUnknown ? '+' : ''}`;
}

function resolvePersistedSchedule(
  outcome: SrsReviewOutcome | null | undefined,
): SessionNextDue | null {
  if (!outcome) {
    return null;
  }
  if (outcome.intervalPreviewsExact === false && outcome.card) {
    const dueEpochMs = outcome.card.dueEpochMs;
    const scheduledDays = outcome.card.scheduledDays;
    if (Number.isFinite(dueEpochMs) && dueEpochMs > 0 && Number.isFinite(scheduledDays)) {
      return { dueEpochMs, scheduledDays };
    }
    return null;
  }
  if (outcome.log) {
    const dueEpochMs = outcome.log.dueEpochMsAfter;
    const scheduledDays = outcome.log.scheduledDays;
    if (Number.isFinite(dueEpochMs) && dueEpochMs > 0 && Number.isFinite(scheduledDays)) {
      return { dueEpochMs, scheduledDays };
    }
  }
  if (outcome.card) {
    const dueEpochMs = outcome.card.dueEpochMs;
    const scheduledDays = outcome.card.scheduledDays;
    if (Number.isFinite(dueEpochMs) && dueEpochMs > 0 && Number.isFinite(scheduledDays)) {
      return { dueEpochMs, scheduledDays };
    }
  }
  return null;
}

function resolvePersistedRating(
  outcome: SrsReviewOutcome | null | undefined,
  fallbackRating: SrsRatingCode,
): SrsRating {
  const raw = outcome?.log?.rating;
  if (raw === 'again' || raw === 'hard' || raw === 'good' || raw === 'easy') {
    return raw;
  }
  return codeToRating(fallbackRating);
}

export function recordSessionReview(
  prev: FlashcardSessionStats,
  cardId: string,
  fallbackRating: SrsRatingCode,
  outcome: SrsReviewOutcome | null | undefined,
): FlashcardSessionStats {
  const rating = resolvePersistedRating(outcome, fallbackRating);
  const schedule = resolvePersistedSchedule(outcome);
  const nextDueByCard = schedule
    ? { ...prev.nextDueByCard, [cardId]: schedule }
    : prev.nextDueByCard;
  const reviewedCardIds = prev.reviewedCardIds.includes(cardId)
    ? prev.reviewedCardIds
    : [...prev.reviewedCardIds, cardId];
  return {
    reviewTurns: prev.reviewTurns + 1,
    reviewedCardIds,
    counts: {
      ...prev.counts,
      [rating]: prev.counts[rating] + 1,
    },
    nextDueByCard,
  };
}

export function getEarliestSessionNextDue(
  stats: FlashcardSessionStats,
): SessionNextDue | null {
  let earliest: SessionNextDue | null = null;
  for (const entry of Object.values(stats.nextDueByCard)) {
    if (!Number.isFinite(entry.dueEpochMs) || entry.dueEpochMs <= 0) {
      continue;
    }
    if (!earliest || entry.dueEpochMs < earliest.dueEpochMs) {
      earliest = entry;
    }
  }
  return earliest;
}

const COMPACT_TIME_FORMAT = new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit',
  minute: '2-digit',
});

function formatCompactDateVi(dueEpochMs: number, referenceDate: Date): string {
  const d = new Date(dueEpochMs);
  return d.getFullYear() === referenceDate.getFullYear()
    ? `${d.getDate()}/${d.getMonth() + 1}`
    : `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
}

function formatCompactDateTimeVi(dueEpochMs: number, referenceDate: Date): string {
  const d = new Date(dueEpochMs);
  const time = COMPACT_TIME_FORMAT.format(d);
  const sameDay =
    d.getFullYear() === referenceDate.getFullYear() &&
    d.getMonth() === referenceDate.getMonth() &&
    d.getDate() === referenceDate.getDate();
  return sameDay ? time : `${time}, ${formatCompactDateVi(dueEpochMs, referenceDate)}`;
}

function describeScheduleFull(schedule: SessionNextDue): string {
  return schedule.scheduledDays <= 0
    ? `ôn lại sau 10 phút — ${formatDueDateTimeVi(schedule.dueEpochMs)}`
    : `ôn lại sau ${schedule.scheduledDays} ngày — ${formatDueDateVi(schedule.dueEpochMs)}`;
}

function describeScheduleCompact(schedule: SessionNextDue, referenceDate: Date): string {
  return schedule.scheduledDays <= 0
    ? `ôn lại sau 10 phút — ${formatCompactDateTimeVi(schedule.dueEpochMs, referenceDate)}`
    : `ôn lại sau ${schedule.scheduledDays} ngày — ${formatCompactDateVi(schedule.dueEpochMs, referenceDate)}`;
}

/**
 * Dùng cùng câu chữ với WorkbenchFsrsBar từ lịch ôn thật do backend lưu.
 */
export function describeFlashcardReviewSaved(
  outcome: SrsReviewOutcome | null | undefined,
  fallbackRating: SrsRatingCode,
  compact = false,
  referenceDate: Date = new Date(),
): string {
  const rating = resolvePersistedRating(outcome, fallbackRating);
  const label = RATING_LABELS_VI[rating];
  const schedule = resolvePersistedSchedule(outcome);
  if (!schedule) {
    return `Đã lưu: ${label}`;
  }
  const scheduleText = compact
    ? describeScheduleCompact(schedule, referenceDate)
    : describeScheduleFull(schedule);
  if (outcome?.intervalPreviewsExact === false) {
    return compact
      ? `Đã lưu: ${label}, lịch hiện tại ${scheduleText}`
      : `Đã lưu ${label} cho lượt này. Thẻ đã có lượt ôn khác — lịch hiện tại: ${scheduleText}`;
  }
  return `Đã lưu: ${label}, ${scheduleText}`;
}

export function formatSessionNextDueVi(nextDue: SessionNextDue | null): string {
  if (!nextDue || !Number.isFinite(nextDue.dueEpochMs) || nextDue.dueEpochMs <= 0) {
    return '—';
  }
  return nextDue.scheduledDays <= 0
    ? `Sau 10 phút — ${formatDueDateTimeVi(nextDue.dueEpochMs)}`
    : `Sau ${nextDue.scheduledDays} ngày — ${formatDueDateVi(nextDue.dueEpochMs)}`;
}

export function formatRatingDistributionVi(stats: FlashcardSessionStats): string {
  if (stats.reviewTurns <= 0) {
    return '—';
  }
  return `Lại ${stats.counts.again} · Khó ${stats.counts.hard} · Tốt ${stats.counts.good} · Dễ ${stats.counts.easy}`;
}

export function describeClozeCardLabel(item: FlashcardReviewItem): string {
  if (item.card.cardType !== 'cloze') {
    return 'Thẻ cơ bản';
  }
  const indices = new Set<number>();
  for (const blank of item.clozeBlanks) {
    if (Number.isSafeInteger(blank.index) && blank.index >= 1) {
      indices.add(blank.index);
    }
  }
  if (indices.size === 0) {
    const source = item.card.clozeTemplate ?? item.card.front;
    for (const seg of parseClozeSegments(source)) {
      if (seg.kind === 'blank' && seg.index !== undefined && seg.index >= 1) {
        indices.add(seg.index);
      }
    }
  }
  if (indices.size === 0) {
    return 'Cloze';
  }
  const sorted = [...indices].sort((a, b) => a - b);
  return `Cloze ${sorted.map((n) => `c${n}`).join(', ')}`;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
