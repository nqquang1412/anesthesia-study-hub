import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import lungsEngravingSvg from '../../assets/lungs-engraving.svg?raw';
import type { ActiveSessionCard, DashboardSnapshot } from '../../lib/tauriApi';
import { busyButtonProps, useDelayedBusy } from '../../lib/useDelayedBusy';
import { formatIntVi } from './DashboardCharts';
import { EXAM_LOCK_NOTE_ID, formatRemainingMinutesVi } from './dashboardHelpers';

export interface TodayHeroProps {
  snapshot: DashboardSnapshot;
  dateLabel: string;
  qbankPoolTotal: number;
  loading: boolean;
  hasError?: boolean;
  quickStudyLocked: boolean;
  activeExam: ActiveSessionCard | null;
  onRefresh: () => void;
  onResumeSession: (sessionId: string) => void;
  onStartMcqDue: (limit?: number) => void;
  onStartFlashcardsDue: () => void;
  onOpenWorkbenchDefault: () => void;
  onOpenSettings: () => void;
  studioSlot?: ReactNode;
  continueSlot: ReactNode;
}

export function TodayHero({
  snapshot,
  dateLabel,
  qbankPoolTotal,
  loading,
  hasError = false,
  quickStudyLocked,
  activeExam,
  onRefresh,
  onResumeSession,
  onStartMcqDue,
  onStartFlashcardsDue,
  onOpenWorkbenchDefault,
  onOpenSettings,
  studioSlot,
  continueSlot,
}: TodayHeroProps) {
  const due = snapshot.queue.qbankDueCount;
  const flashcardDue = snapshot.queue.flashcardDueCount;
  const flashcardTotal = snapshot.queue.flashcardTotalCount;
  const totalDue = snapshot.queue.totalDueCount;
  const isEmptyRepo = qbankPoolTotal === 0 && flashcardTotal === 0;
  const preferFlashcards = due === 0 && flashcardDue > 0;
  const showRefreshBusy = useDelayedBusy(loading, { resetImmediate: hasError });

  const dueLimit = due > 0 ? Math.min(20, due) : 0;
  const mcqAction = {
    id: 'mcq',
    label: !qbankPoolTotal
      ? 'Thêm bộ câu hỏi'
      : due > 20
        ? 'Ôn tối đa 20 câu hỏi'
        : due > 0
          ? `Ôn ${formatIntVi(due)} câu hỏi`
          : 'Luyện thêm câu hỏi',
    onClick: !qbankPoolTotal
      ? onOpenSettings
      : due > 0
        ? () => onStartMcqDue(dueLimit)
        : onOpenWorkbenchDefault,
  };

  const flashcardAction = {
    id: 'flashcards',
    label: flashcardDue > 0 ? `Ôn ${formatIntVi(flashcardDue)} thẻ` : 'Mở thẻ ghi nhớ',
    onClick: onStartFlashcardsDue,
  };

  const actions = preferFlashcards ? [flashcardAction, mcqAction] : [mcqAction, flashcardAction];

  const headline = quickStudyLocked
    ? 'Bài thi đang dở'
    : isEmptyRepo
      ? 'Bắt đầu với bộ câu hỏi'
      : totalDue === 0
        ? 'Chưa có mục đến hạn'
        : `${formatIntVi(totalDue)} mục cần ôn`;

  const lede = quickStudyLocked
    ? activeExam
      ? `Đã làm ${formatIntVi(activeExam.answeredCount)}/${formatIntVi(activeExam.totalItems)} câu${
          activeExam.remainingMs !== null
            ? `, ${formatRemainingMinutesVi(activeExam.remainingMs)}`
            : ''
        }.`
      : 'Bạn đang trong phiên Thi thử.'
    : isEmptyRepo
      ? 'Thêm bộ câu hỏi để luyện tập và theo dõi lịch ôn.'
      : `${formatIntVi(due)} câu hỏi và ${formatIntVi(flashcardDue)} thẻ ghi nhớ đến hạn.${
          snapshot.queue.suspendedCount > 0
            ? ` ${formatIntVi(snapshot.queue.suspendedCount)} mục tạm hoãn.`
            : ''
        }`;

  return (
    <section className="today-wrap today-hero" aria-label="Việc hôm nay">
      <div className="today-lead">
        <div className="today-words">
          <div className="today-date-row">
            <p className="today-date text-label">{dateLabel}</p>
            <button
              type="button"
              className="ash-btn today-refresh-btn min-h-touch min-w-touch"
              data-variant="ghost"
              data-size="icon"
              onClick={onRefresh}
              disabled={loading}
              {...busyButtonProps(showRefreshBusy)}
              aria-label={showRefreshBusy ? 'Đang làm mới Hôm nay' : 'Làm mới Hôm nay'}
              title={showRefreshBusy ? 'Đang làm mới Hôm nay' : 'Làm mới Hôm nay'}
            >
              <RefreshCw
                size={16}
                className={showRefreshBusy ? 'animate-spin motion-reduce:animate-none' : undefined}
                aria-hidden="true"
              />
            </button>
            <span className="sr-only" role="status" aria-live="polite">
              {showRefreshBusy ? 'Đang làm mới Hôm nay…' : ''}
            </span>
          </div>
          <h1 className="today-heading text-display" tabIndex={-1}>
            {headline}
          </h1>
          <p className="today-lede text-reading">{lede}</p>
        </div>
        {quickStudyLocked ? (
          <>
            {activeExam && (
              <div className="today-acts">
                <button
                  type="button"
                  className="ash-btn min-h-touch"
                  data-variant="primary"
                  data-testid="dash-cta-resume-exam"
                  onClick={() => onResumeSession(activeExam.id)}
                >
                  Tiếp tục thi
                </button>
              </div>
            )}
            <p id={EXAM_LOCK_NOTE_ID} className="today-meta today-exam-hint text-label" role="status">
              Các mục khác mở lại sau khi bạn nộp bài.
            </p>
          </>
        ) : (
          <div className="today-acts">
            {actions.map(({ id, label, onClick }, index) => (
              <button
                key={id}
                type="button"
                className="ash-btn min-h-touch"
                data-variant={index === 0 ? 'primary' : 'secondary'}
                data-testid={`dash-cta-${id}-due`}
                onClick={onClick}
              >
                {label}
              </button>
            ))}
            {!isEmptyRepo && studioSlot}
          </div>
        )}
      </div>

      <div
        className="today-art"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: lungsEngravingSvg }}
      />

      {continueSlot}
    </section>
  );
}
