import type { DashboardSnapshot } from '../../lib/tauriApi';
import { formatIntVi } from './DashboardCharts';
import { ResumeSessions } from './ResumeSessions';
import { TimeFit } from './TimeFit';
import type { FitMinutes } from './dashboardHelpers';

export interface ContinueListProps {
  snapshot: DashboardSnapshot;
  qbankPoolTotal: number;
  quickStudyLocked: boolean;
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

  const osceMeta = quickStudyLocked
    ? 'Đang Thi thử, khóa OSCE và Sổ tay.'
    : !hasAnyOsceActivity && !osceTarget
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
        {snapshot.resumableSessions.length > 0 && (
          <li className="today-next-sessions">
            <ResumeSessions
              sessions={snapshot.resumableSessions}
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
                  {quickStudyLocked
                    ? 'Đang Thi thử, tạm khóa mở sách.'
                    : `Trang ${formatIntVi(book.pageIndex + 1)}/${formatIntVi(book.pageCount)}`}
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
                className="secondary-btn min-h-touch md:min-h-11"
                disabled={quickStudyLocked}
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
                  {quickStudyLocked
                    ? 'Đang Thi thử, tạm khóa mở thư viện.'
                    : 'Chưa mở giáo trình PDF gần đây.'}
                </small>
              </div>
              <button
                type="button"
                className="secondary-btn min-h-touch md:min-h-11"
                disabled={quickStudyLocked}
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
            onClick={handleOsceClick}
            className="secondary-btn today-osce-btn min-h-touch md:min-h-11"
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
