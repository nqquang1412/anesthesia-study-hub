import type { DashboardSnapshot } from '../../lib/tauriApi';
import { formatIntVi } from './DashboardCharts';
import { ResumeSessions } from './ResumeSessions';
import { TimeFit } from './TimeFit';
import { EXAM_LOCK_NOTE_ID, EXAM_LOCK_TITLE, type FitMinutes } from './dashboardHelpers';

export interface ContinueListProps {
  snapshot: DashboardSnapshot;
  qbankPoolTotal: number;
  quickStudyLocked: boolean;
  excludeSessionId?: string | null;
  fitMinutes: FitMinutes;
  onSelectFitMinutes: (minutes: FitMinutes) => void;
  onResumeSession: (sessionId: string) => void;
  onOpenBook: (bookId: string, pageIndex?: number) => void;
  onOpenLibrary?: () => void;
  onOpenSettings: () => void;
  onOpenOsce?: (stationId?: string) => void;
  onOpenResources?: () => void;
  onQuickStudy?: (count: number) => void;
}

export function ContinueList({
  snapshot,
  qbankPoolTotal,
  quickStudyLocked,
  excludeSessionId = null,
  fitMinutes,
  onSelectFitMinutes,
  onResumeSession,
  onOpenBook,
  onOpenLibrary,
  onOpenSettings,
  onOpenOsce,
  onOpenResources,
  onQuickStudy,
}: ContinueListProps) {
  const visibleSessions = excludeSessionId
    ? snapshot.resumableSessions.filter((session) => session.id !== excludeSessionId)
    : snapshot.resumableSessions;
  const book = snapshot.recentBook;
  const osce = snapshot.osce ?? null;
  const osceDueCount = osce?.dueCount ?? 0;
  const osceScheduledCount = osce?.scheduledCount ?? 0;
  const osceInProgressCount = osce?.inProgressCount ?? 0;
  const osceTarget = osce?.nextTarget ?? null;
  const hasAnyOsceActivity =
    osceDueCount > 0 || osceScheduledCount > 0 || osceInProgressCount > 0;

  const osceVisibleLabel =
    osceTarget?.status === 'open_run'
      ? 'Tiếp tục'
      : osceTarget?.status === 'due'
        ? 'Ôn trạm'
        : osceTarget
          ? 'Mở trạm'
          : 'Mở danh mục';

  const osceSrSuffix =
    osceTarget?.status === 'open_run'
      ? ` OSCE: ${osceTarget.title}`
      : osceTarget?.status === 'due'
        ? ' OSCE đến hạn'
        : osceTarget
          ? ` OSCE: ${osceTarget.title}`
          : ' OSCE';

  const osceParts: string[] = [];
  if (osceDueCount > 0) {
    osceParts.push(`${formatIntVi(osceDueCount)} trạm đến hạn`);
  }
  if (osceInProgressCount > 0) {
    osceParts.push(`${formatIntVi(osceInProgressCount)} đang dở`);
  }
  if (osceScheduledCount > 0 && osceDueCount === 0 && osceInProgressCount === 0) {
    osceParts.push(`${formatIntVi(osceScheduledCount)} đã lên lịch`);
  }
  if (osceTarget?.title && osceParts.length === 0) {
    osceParts.push(osceTarget.title);
  }

  const osceMeta =
    !hasAnyOsceActivity && !osceTarget
      ? 'Chưa có trạm OSCE đến hạn.'
      : osceParts.join(', ');

  const handleOsceClick = () => {
    if (osceTarget) {
      if (onOpenOsce) {
        onOpenOsce(osceTarget.id);
      } else {
        onOpenResources?.();
      }
    } else if (onOpenOsce) {
      onOpenOsce();
    } else {
      onOpenResources?.();
    }
  };

  return (
    <div className="today-next">
      <h2 className="today-col-title text-xl">Học tiếp</h2>
      <ul className="today-next-list">
        {visibleSessions.length > 0 && (
          <li className="today-next-sessions">
            <ResumeSessions
              sessions={visibleSessions}
              canReadTopic={!quickStudyLocked && snapshot.modules.length > 0}
              examLocked={quickStudyLocked}
              onResume={onResumeSession}
            />
          </li>
        )}

        <li className="today-next-row" data-empty={!book || undefined}>
          {book ? (
            <>
              <div className="today-item-copy">
                <strong className="today-item-title text-sm" title={book.title}>
                  {book.title}
                </strong>
                <small className="today-meta text-sm" title={book.authors || undefined}>
                  Trang {formatIntVi(book.pageIndex + 1)}/{formatIntVi(book.pageCount)}
                </small>
                <progress
                  className="today-progress"
                  aria-label="Tiến độ đọc"
                  max={book.pageCount}
                  value={book.pageIndex + 1}
                />
              </div>
              <button
                type="button"
                className="ash-btn min-h-touch"
                data-variant="secondary"
                data-size="lg"
                disabled={quickStudyLocked}
                aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
                title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
                onClick={() => onOpenBook(book.bookId, book.pageIndex)}
              >
                Đọc tiếp
              </button>
            </>
          ) : (
            <>
              <div className="today-item-copy">
                <strong className="today-item-title text-sm">Giáo trình PDF</strong>
                <small className="today-meta text-sm">
                  Chưa mở giáo trình PDF gần đây.
                </small>
              </div>
              <button
                type="button"
                className="ash-btn min-h-touch"
                data-variant="secondary"
                data-size="lg"
                disabled={quickStudyLocked}
                aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
                title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
                onClick={onOpenLibrary ?? onOpenSettings}
              >
                Mở thư viện
              </button>
            </>
          )}
        </li>

        <li className="today-next-row" data-testid="dashboard-osce-card">
          <div className="today-item-copy">
            <strong className="today-item-title text-sm">OSCE</strong>
            <small className="today-meta text-sm" title={osceTarget?.title}>
              {osceMeta}
            </small>
          </div>
          <button
            type="button"
            data-testid="dash-cta-osce"
            disabled={quickStudyLocked}
            aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
            title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
            onClick={handleOsceClick}
            className="ash-btn today-osce-btn min-h-touch"
            data-variant="secondary"
            data-size="lg"
          >
            {osceVisibleLabel}
            <span className="sr-only">{osceSrSuffix}</span>
          </button>
        </li>

        <TimeFit
          tutorPace={snapshot.tutorPace}
          qbankDueCount={snapshot.queue.qbankDueCount}
          qbankPoolTotal={qbankPoolTotal}
          locked={quickStudyLocked}
          selectedMinutes={fitMinutes}
          onSelectMinutes={onSelectFitMinutes}
          onQuickStudy={onQuickStudy}
        />
      </ul>
    </div>
  );
}
