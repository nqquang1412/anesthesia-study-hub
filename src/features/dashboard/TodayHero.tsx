import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import lungsEngravingSvg from '../../assets/lungs-engraving.svg?raw';
import type { DashboardSnapshot } from '../../lib/tauriApi';
import { formatIntVi } from './DashboardCharts';

export interface TodayHeroProps {
  snapshot: DashboardSnapshot;
  dateLabel: string;
  qbankPoolTotal: number;
  loading: boolean;
  quickStudyLocked: boolean;
  onRefresh: () => void;
  onStartMcqDue: () => void;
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
  quickStudyLocked,
  onRefresh,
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

  const mcqAction = {
    id: 'mcq',
    label: !qbankPoolTotal
      ? 'Thêm bộ câu hỏi'
      : due > 20
        ? 'Ôn tối đa 20 câu hỏi'
        : due > 0
          ? `Ôn ${formatIntVi(due)} câu hỏi`
          : 'Luyện thêm câu hỏi',
    onClick: !qbankPoolTotal ? onOpenSettings : due > 0 ? onStartMcqDue : onOpenWorkbenchDefault,
  };

  const flashcardAction = {
    id: 'flashcards',
    label: flashcardDue > 0 ? `Ôn ${formatIntVi(flashcardDue)} thẻ` : 'Mở thẻ ghi nhớ',
    onClick: onStartFlashcardsDue,
  };

  const actions = preferFlashcards ? [flashcardAction, mcqAction] : [mcqAction, flashcardAction];

  const headline = isEmptyRepo
    ? 'Bắt đầu với bộ câu hỏi'
    : totalDue === 0
      ? 'Chưa có mục đến hạn'
      : `${formatIntVi(totalDue)} mục cần ôn`;

  const lede = isEmptyRepo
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
            <p className="today-date text-sm">{dateLabel}</p>
            <button
              type="button"
              className="icon-btn today-refresh-btn min-h-touch min-w-touch md:min-h-11 md:min-w-11"
              onClick={onRefresh}
              disabled={loading}
              aria-busy={loading}
              aria-label={loading ? 'Đang làm mới Hôm nay' : 'Làm mới Hôm nay'}
              title={loading ? 'Đang làm mới Hôm nay' : 'Làm mới Hôm nay'}
            >
              <RefreshCw
                size={16}
                className={loading ? 'animate-spin motion-reduce:animate-none' : undefined}
                aria-hidden="true"
              />
            </button>
            <span className="sr-only" role="status" aria-live="polite">
              {loading ? 'Đang làm mới Hôm nay…' : ''}
            </span>
          </div>
          <h1 className="today-heading text-3xl lg:text-4xl xl:text-5xl" tabIndex={-1}>
            {headline}
          </h1>
          <p className="today-lede text-base">{lede}</p>
        </div>
        <div className="today-acts">
          {actions.map(({ id, label, onClick }, index) => (
            <button
              key={id}
              type="button"
              className={`${index === 0 ? 'primary-btn' : 'secondary-btn'} min-h-touch md:min-h-11`}
              data-testid={`dash-cta-${id}-due`}
              disabled={quickStudyLocked}
              onClick={onClick}
            >
              {label}
            </button>
          ))}
          {studioSlot}
        </div>
        {quickStudyLocked && (
          <p className="today-meta today-lock-banner text-sm" role="status">
            Đang có phiên Thi thử đang làm, tạm khóa luyện câu hỏi, thẻ ghi nhớ, sách, OSCE và tạo đề mới. Hãy tiếp tục phiên thi để nộp bài.
          </p>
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
