import type { DashboardSnapshot } from '../../lib/tauriApi';

export type DashboardTab = 'mod' | 'plan' | 'res';
export type LessonStatusFilter = 'all' | 'due' | 'on' | 'new';
export type LessonSortOrder = 'order' | 'weak';
export type LessonStudyPool = 'dueSrs' | 'incorrect' | 'unanswered';
export type FitMinutes = 5 | 10 | 20;

export interface LessonLaunchRequest {
  moduleExternalId: string;
  lessonExternalId: string;
  pool: LessonStudyPool;
}

export interface DashboardUiState {
  tab: DashboardTab;
  moduleId: string;
  openLessonKey: string | null;
  query: string;
  statusFilter: LessonStatusFilter;
  sortOrder: LessonSortOrder;
  fitMinutes: FitMinutes;
  scrollTop: number;
}

export function normalizeViSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replaceAll('đ', 'd')
    .trim();
}

export function computeTimeFitCount(
  minutes: number,
  medianFocusMs: number,
  maxQuestions: number,
): number {
  if (
    !Number.isFinite(minutes) ||
    minutes <= 0 ||
    !Number.isFinite(medianFocusMs) ||
    medianFocusMs <= 0 ||
    !Number.isFinite(maxQuestions) ||
    maxQuestions <= 0
  ) {
    return 0;
  }
  const estimated = Math.max(1, Math.floor((minutes * 60_000) / medianFocusMs));
  return Math.min(Math.trunc(maxQuestions), estimated);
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

export function isExamInProgress(snapshot: DashboardSnapshot | null): boolean {
  return (
    snapshot?.resumableSessions.some(
      (s) => s.mode === 'exam' && (s.status === 'in_progress' || s.status === 'inProgress'),
    ) ?? false
  );
}
