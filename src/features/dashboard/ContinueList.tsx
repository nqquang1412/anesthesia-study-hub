import { BookOpen, Stethoscope, Zap } from 'lucide-react';
import { useState } from 'react';
import { buildPdfCoverUrl } from '../../lib/protocol';
import type { DashboardSnapshot } from '../../lib/tauriApi';
import { formatIntVi } from './DashboardCharts';
import { ResumeSessions } from './ResumeSessions';
import { EXAM_LOCK_NOTE_ID, EXAM_LOCK_TITLE } from './dashboardHelpers';

export interface ContinueListProps {
  snapshot: DashboardSnapshot;
  quickStudyLocked: boolean;
  excludeSessionId?: string | null;
  onResumeSession: (sessionId: string) => void;
  onOpenBook: (bookId: string, pageIndex?: number) => void;
  onOpenLibrary?: () => void;
  onOpenSettings: () => void;
  onOpenOsce?: (stationId?: string) => void;
  onOpenResources?: () => void;
  onOpenQuickRecall?: () => void;
}

export function ContinueList({
  snapshot,
  quickStudyLocked,
  excludeSessionId = null,
  onResumeSession,
  onOpenBook,
  onOpenLibrary,
  onOpenSettings,
  onOpenOsce,
  onOpenResources,
  onOpenQuickRecall,
}: ContinueListProps) {
  const [failedCoverBookId, setFailedCoverBookId] = useState<string | null>(null);

  const visibleSessions = excludeSessionId
    ? snapshot.resumableSessions.filter((session) => session.id !== excludeSessionId)
    : snapshot.resumableSessions;
  const book = snapshot.recentBook;
  const coverFailed = book ? failedCoverBookId === book.bookId : false;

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

  const currentPage = book
    ? Math.min(Math.max(1, book.pageIndex + 1), Math.max(1, book.pageCount))
    : 0;
  const bookProgressPct =
    book && book.pageCount > 0 ? Math.round((currentPage / book.pageCount) * 100) : null;

  return (
    <section className="bento-card today-bento-continue today-next" aria-label="Học tiếp">
      <h2 className="today-col-title text-subhead">Học tiếp</h2>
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

        <li className="today-next-row today-book-row" data-empty={!book || undefined}>
          {book ? (
            <>
              <div className="today-book-media">
                <div className="today-book-cover" aria-hidden="true">
                  {!coverFailed ? (
                    <img
                      src={buildPdfCoverUrl(book.bookId)}
                      alt=""
                      aria-hidden="true"
                      loading="lazy"
                      data-testid="dash-recent-book-cover"
                      className="today-book-cover-img"
                      onError={() => setFailedCoverBookId(book.bookId)}
                    />
                  ) : (
                    <div
                      className="today-book-cover-fallback"
                      data-testid="dash-recent-book-cover-fallback"
                    >
                      <BookOpen size={20} aria-hidden="true" />
                    </div>
                  )}
                </div>
                <div className="today-item-copy">
                  <strong className="today-item-title line-clamp-2 text-body" title={book.title}>
                    {book.title}
                  </strong>
                  <small className="today-meta text-label" title={book.authors || undefined}>
                    Trang {formatIntVi(book.pageIndex + 1)}/{formatIntVi(book.pageCount)}
                    {bookProgressPct !== null ? ` (${formatIntVi(bookProgressPct)}%)` : ''}
                  </small>
                  <progress
                    className="today-progress"
                    aria-label="Tiến độ đọc"
                    max={book.pageCount}
                    value={book.pageIndex + 1}
                  />
                </div>
              </div>
              <button
                type="button"
                className="ash-btn min-h-touch"
                data-variant="secondary"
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
              <div className="today-book-media">
                <div className="today-book-cover is-empty" aria-hidden="true">
                  <div
                    className="today-book-cover-fallback"
                    data-testid="dash-recent-book-cover-fallback"
                  >
                    <BookOpen size={20} aria-hidden="true" />
                  </div>
                </div>
                <div className="today-item-copy">
                  <strong className="today-item-title text-body">Giáo trình PDF</strong>
                  <small className="today-meta text-label">
                    Chưa mở giáo trình PDF gần đây.
                  </small>
                </div>
              </div>
              <button
                type="button"
                className="ash-btn min-h-touch"
                data-variant="secondary"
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

        <li className="today-next-row today-osce-row" data-testid="dashboard-osce-card">
          <div className="today-osce-media">
            <span className="today-osce-badge" aria-hidden="true">
              <Stethoscope size={16} aria-hidden="true" />
            </span>
            <div className="today-item-copy">
              <strong className="today-item-title text-body">OSCE</strong>
              <small className="today-meta text-label" title={osceTarget?.title}>
                {osceMeta}
              </small>
            </div>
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
          >
            {osceVisibleLabel}
            <span className="sr-only">{osceSrSuffix}</span>
          </button>
        </li>

        <li className="today-next-row today-quick-recall-row" data-testid="dashboard-quick-recall-card">
          <div className="today-osce-media">
            <span className="today-osce-badge" aria-hidden="true">
              <Zap size={16} aria-hidden="true" />
            </span>
            <div className="today-item-copy">
              <strong className="today-item-title text-body">Phản xạ Thuốc &amp; Công thức</strong>
              <small className="today-meta text-label">
                20 thuốc ISO 26825 · 21 thang điểm &amp; công thức
              </small>
            </div>
          </div>
          <button
            type="button"
            data-testid="dash-cta-quick-recall"
            disabled={quickStudyLocked}
            aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
            title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
            onClick={() => (onOpenQuickRecall ? onOpenQuickRecall() : onOpenResources?.())}
            className="ash-btn today-osce-btn min-h-touch"
            data-variant="secondary"
          >
            Luyện 5 phút
            <span className="sr-only"> Phản xạ Thuốc và Công thức</span>
          </button>
        </li>
      </ul>
    </section>
  );
}
