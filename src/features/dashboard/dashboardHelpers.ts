import type { ActiveSessionCard, DashboardSnapshot } from '../../lib/tauriApi';
import { normalizeViSearch } from '../../lib/vietnameseSearch';

export { normalizeViSearch };

export const QUICK_STUDY_MAX_QUESTIONS = 60;
export const EXAM_LOCK_NOTE_ID = 'today-exam-lock-note';
export const EXAM_LOCK_TITLE = 'Các mục khác mở lại sau khi bạn nộp bài.';

export type DashboardTab = 'mod' | 'plan' | 'res';
export type LessonStatusFilter = 'all' | 'due' | 'on' | 'new';
export type LessonSortOrder = 'order' | 'weak';
export type LessonStudyPool = 'dueSrs' | 'incorrect' | 'unanswered';
export type FitMinutes = 5 | 10 | 20;

export interface LessonLaunchRequest {
  moduleExternalId: string;
  lessonExternalId: string;
  pool: LessonStudyPool;
  questionLimit: number | null;
}

export interface DashboardUiState {
  tab?: DashboardTab;
  moduleId: string;
  openLessonKey: string | null;
  query: string;
  statusFilter: LessonStatusFilter;
  sortOrder: LessonSortOrder;
  fitMinutes: FitMinutes;
  scrollTop: number;
}

export interface TimeFitPlan {
  count: number;
  rawEstimated: number;
  cappedByLimit: boolean;
  cappedByPool: boolean;
}

export function clampQuickStudyCount(count: number, maxAvailable?: number): number {
  if (!Number.isFinite(count) || count < 1) {
    return 0;
  }
  const truncated = Math.trunc(count);
  if (truncated < 1) {
    return 0;
  }
  const upperBound =
    maxAvailable === undefined
      ? QUICK_STUDY_MAX_QUESTIONS
      : Number.isFinite(maxAvailable) && maxAvailable >= 1
        ? Math.min(QUICK_STUDY_MAX_QUESTIONS, Math.trunc(maxAvailable))
        : 0;
  if (upperBound < 1) {
    return 0;
  }
  return Math.min(truncated, upperBound);
}

export function computeTimeFitPlan(
  minutes: number,
  medianFocusMs: number,
  maxQuestions: number,
): TimeFitPlan {
  if (
    !Number.isFinite(minutes) ||
    minutes <= 0 ||
    !Number.isFinite(medianFocusMs) ||
    medianFocusMs <= 0 ||
    !Number.isFinite(maxQuestions) ||
    maxQuestions <= 0
  ) {
    return { count: 0, rawEstimated: 0, cappedByLimit: false, cappedByPool: false };
  }
  const pool = Math.trunc(maxQuestions);
  const rawEstimated = Math.max(1, Math.floor((minutes * 60_000) / medianFocusMs));
  const count = clampQuickStudyCount(rawEstimated, pool);
  return {
    count,
    rawEstimated,
    cappedByLimit:
      rawEstimated > QUICK_STUDY_MAX_QUESTIONS && count === QUICK_STUDY_MAX_QUESTIONS,
    cappedByPool: rawEstimated > pool && count === pool && pool < QUICK_STUDY_MAX_QUESTIONS,
  };
}

export function computeTimeFitCount(
  minutes: number,
  medianFocusMs: number,
  maxQuestions: number,
): number {
  return computeTimeFitPlan(minutes, medianFocusMs, maxQuestions).count;
}

export function formatPaceVi(medianFocusMs: number): string {
  const totalSeconds = Math.max(1, Math.round(medianFocusMs / 1000));
  if (totalSeconds < 60) {
    return `${totalSeconds} giây`;
  }
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (secs === 0) {
    return `${mins} phút`;
  }
  return `${mins} phút ${secs} giây`;
}

export function formatTodayDateVi(now: Date = new Date()): string {
  const raw = new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long',
    day: 'numeric',
    month: 'numeric',
  }).format(now);
  return raw ? raw[0].toUpperCase() + raw.slice(1) : raw;
}

export function formatRemainingMinutesVi(remainingMs: number): string {
  const minutes = Math.ceil(Math.max(0, remainingMs) / 60_000);
  return `còn ${minutes.toLocaleString('vi-VN')} phút`;
}

function sessionUpdatedMs(session: ActiveSessionCard): number {
  const ms = Date.parse(session.updatedAtUtc);
  return Number.isFinite(ms) ? ms : -Infinity;
}

export function isActiveExamSession(session: ActiveSessionCard): boolean {
  return (
    session.mode === 'exam' &&
    (session.status === 'in_progress' || session.status === 'inProgress')
  );
}

export function findInProgressExam(snapshot: DashboardSnapshot | null): ActiveSessionCard | null {
  if (!snapshot) return null;
  let best: ActiveSessionCard | null = null;
  let bestMs = -Infinity;
  for (const session of snapshot.resumableSessions) {
    if (!isActiveExamSession(session)) continue;
    const ms = sessionUpdatedMs(session);
    if (!best || ms > bestMs) {
      best = session;
      bestMs = ms;
    }
  }
  return best;
}

export function isExamInProgress(snapshot: DashboardSnapshot | null): boolean {
  return findInProgressExam(snapshot) !== null;
}
