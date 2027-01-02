import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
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
  onStartOneTapWeak?: (mode: 'leeches' | 'weak_questions') => void;
  studioSlot?: ReactNode;
  timeFitSlot?: ReactNode;
  continueSlot?: ReactNode;
}

const RING_RADIUS = 36;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function roundSvgTenths(value: number): number {
  return Math.round(value * 10) / 10;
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
  onStartOneTapWeak,
  studioSlot,
  timeFitSlot,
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
  const leechCount = snapshot.leechCardCount ?? 0;
  const weakQuestionCount = snapshot.weakQuestionCount ?? 0;
  const oneTapMode: 'leeches' | 'weak_questions' | null =
    leechCount > 0 ? 'leeches' : weakQuestionCount > 0 ? 'weak_questions' : null;
  const oneTapLabel =
    oneTapMode === 'leeches'
      ? leechCount > 10
        ? `Ôn 10/${formatIntVi(leechCount)} thẻ khó nhớ`
        : `Ôn ${formatIntVi(leechCount)} thẻ khó nhớ`
      : oneTapMode === 'weak_questions'
        ? weakQuestionCount > 10
          ? `Ôn 10/${formatIntVi(weakQuestionCount)} câu điểm yếu`
          : `Ôn ${formatIntVi(weakQuestionCount)} câu điểm yếu`
        : null;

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
    <section className="bento-card today-hero" aria-label="Việc hôm nay">
      <div className="today-lead">
        <div className="today-hero-top">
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

          <div className="today-ring-box">
            <TodayQueueRing
              snapshot={snapshot}
              isEmptyRepo={isEmptyRepo}
              quickStudyLocked={quickStudyLocked}
              activeExam={activeExam}
            />
          </div>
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
            {!isEmptyRepo && onStartOneTapWeak && oneTapMode && oneTapLabel && (
              <button
                type="button"
                className="ash-btn min-h-touch"
                data-variant="secondary"
                data-testid="dash-cta-one-tap-weak"
                onClick={() => onStartOneTapWeak(oneTapMode)}
              >
                {oneTapLabel}
              </button>
            )}
            {!isEmptyRepo && studioSlot}
          </div>
        )}
      </div>

      {timeFitSlot && <div className="today-hero-footer">{timeFitSlot}</div>}
      {continueSlot}
    </section>
  );
}

function TodayQueueRing({
  snapshot,
  isEmptyRepo,
  quickStudyLocked,
  activeExam,
}: {
  snapshot: DashboardSnapshot;
  isEmptyRepo: boolean;
  quickStudyLocked: boolean;
  activeExam: ActiveSessionCard | null;
}) {
  const due = snapshot.queue.qbankDueCount;
  const flashcardDue = snapshot.queue.flashcardDueCount;
  const totalDue = snapshot.queue.totalDueCount;
  const mastered = snapshot.mastery.mastered;
  const totalActive = snapshot.mastery.totalActive;
  const circumferenceRounded = roundSvgTenths(RING_CIRCUMFERENCE);

  if (quickStudyLocked && activeExam) {
    const examTotal = Math.max(0, activeExam.totalItems);
    const examAnswered = Math.max(0, Math.min(examTotal, activeExam.answeredCount));
    const ratio = examTotal > 0 ? examAnswered / examTotal : 0;
    const arcLen = roundSvgTenths(ratio * RING_CIRCUMFERENCE);
    const ariaLabel = `Bài thi đang dở: đã làm ${formatIntVi(examAnswered)} trên ${formatIntVi(examTotal)} câu`;

    return (
      <svg
        viewBox="0 0 88 88"
        className="today-ring-svg"
        data-testid="today-queue-ring"
        role="img"
        aria-label={ariaLabel}
      >
        <circle
          cx="44"
          cy="44"
          r={RING_RADIUS}
          fill="none"
          stroke="var(--border)"
          strokeWidth="7"
        />
        {arcLen > 0 && (
          <circle
            cx="44"
            cy="44"
            r={RING_RADIUS}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={`${arcLen} ${circumferenceRounded}`}
            transform="rotate(-90 44 44)"
          />
        )}
        <text
          x="44"
          y="42"
          textAnchor="middle"
          fill="var(--text-primary)"
          fontSize="13"
          fontWeight="600"
          fontFamily="var(--font-sans)"
          className="num"
        >
          {formatIntVi(examAnswered)}/{formatIntVi(examTotal)}
        </text>
        <text
          x="44"
          y="56"
          textAnchor="middle"
          fill="var(--text-muted)"
          fontSize="10.5"
          fontWeight="500"
          fontFamily="var(--font-sans)"
        >
          đã làm
        </text>
      </svg>
    );
  }

  if (isEmptyRepo) {
    return (
      <svg
        viewBox="0 0 88 88"
        className="today-ring-svg"
        data-testid="today-queue-ring"
        role="img"
        aria-label="Hàng đợi hôm nay: chưa có bộ câu hỏi hoặc thẻ ghi nhớ"
      >
        <circle
          cx="44"
          cy="44"
          r={RING_RADIUS}
          fill="none"
          stroke="var(--border)"
          strokeWidth="6"
        />
        <circle
          cx="44"
          cy="44"
          r={RING_RADIUS}
          fill="none"
          stroke="var(--border-strong)"
          strokeWidth="6"
          strokeDasharray="4 6"
          transform="rotate(-90 44 44)"
        />
        <text
          x="44"
          y="41"
          textAnchor="middle"
          fill="var(--text-primary)"
          fontSize="16"
          fontWeight="600"
          fontFamily="var(--font-sans)"
          className="num"
        >
          0
        </text>
        <text
          x="44"
          y="56"
          textAnchor="middle"
          fill="var(--text-muted)"
          fontSize="10"
          fontWeight="500"
          fontFamily="var(--font-sans)"
        >
          chưa có đề
        </text>
      </svg>
    );
  }

  if (totalDue > 0) {
    const hasBoth = due > 0 && flashcardDue > 0;
    const ariaLabel = `Hàng đợi hôm nay: ${formatIntVi(totalDue)} mục cần ôn (${formatIntVi(due)} câu hỏi, ${formatIntVi(flashcardDue)} thẻ ghi nhớ)`;
    const qbankShare = hasBoth ? roundSvgTenths((due / totalDue) * RING_CIRCUMFERENCE) : 0;
    const cardShare = hasBoth ? roundSvgTenths((flashcardDue / totalDue) * RING_CIRCUMFERENCE) : 0;
    const cardStartAngle = roundSvgTenths(-90 + (due / totalDue) * 360);
    const singleRatio = Math.max(0.18, Math.min(1, totalDue / Math.max(20, totalDue)));
    const singleArc = roundSvgTenths(singleRatio * RING_CIRCUMFERENCE);
    const singleColor = due > 0 ? 'var(--due)' : 'var(--accent)';

    return (
      <svg
        viewBox="0 0 88 88"
        className="today-ring-svg"
        data-testid="today-queue-ring"
        role="img"
        aria-label={ariaLabel}
      >
        <circle
          cx="44"
          cy="44"
          r={RING_RADIUS}
          fill="none"
          stroke="var(--border)"
          strokeWidth="7"
        />
        {hasBoth ? (
          <>
            <circle
              cx="44"
              cy="44"
              r={RING_RADIUS}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="7"
              strokeDasharray={`${qbankShare} ${circumferenceRounded}`}
              transform="rotate(-90 44 44)"
            />
            <circle
              cx="44"
              cy="44"
              r={RING_RADIUS}
              fill="none"
              stroke="var(--due)"
              strokeWidth="7"
              strokeDasharray={`${cardShare} ${circumferenceRounded}`}
              transform={`rotate(${cardStartAngle} 44 44)`}
            />
          </>
        ) : (
          <circle
            cx="44"
            cy="44"
            r={RING_RADIUS}
            fill="none"
            stroke={singleColor}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={`${singleArc} ${circumferenceRounded}`}
            transform="rotate(-90 44 44)"
          />
        )}
        <text
          x="44"
          y="42"
          textAnchor="middle"
          fill="var(--text-primary)"
          fontSize="16"
          fontWeight="600"
          fontFamily="var(--font-sans)"
          className="num"
        >
          {formatIntVi(totalDue)}
        </text>
        <text
          x="44"
          y="56"
          textAnchor="middle"
          fill="var(--text-muted)"
          fontSize="10.5"
          fontWeight="500"
          fontFamily="var(--font-sans)"
        >
          cần ôn
        </text>
      </svg>
    );
  }

  const masteredRatio = totalActive > 0 && mastered > 0 ? Math.min(1, mastered / totalActive) : 0;
  const masteredArc = roundSvgTenths(masteredRatio * RING_CIRCUMFERENCE);
  const zeroDueLabel =
    masteredRatio > 0
      ? `Hàng đợi hôm nay: 0 mục đến hạn, đã thành thạo ${formatIntVi(mastered)} trên ${formatIntVi(totalActive)} câu QBank`
      : 'Hàng đợi hôm nay: 0 mục đến hạn';

  return (
    <svg
      viewBox="0 0 88 88"
      className="today-ring-svg"
      data-testid="today-queue-ring"
      role="img"
      aria-label={zeroDueLabel}
    >
      <circle
        cx="44"
        cy="44"
        r={RING_RADIUS}
        fill="none"
        stroke="var(--border)"
        strokeWidth="6"
      />
      {masteredArc > 0 ? (
        <circle
          cx="44"
          cy="44"
          r={RING_RADIUS}
          fill="none"
          stroke="var(--monitor-ecg)"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${masteredArc} ${circumferenceRounded}`}
          transform="rotate(-90 44 44)"
        />
      ) : (
        <circle
          cx="44"
          cy="44"
          r={RING_RADIUS}
          fill="none"
          stroke="var(--border-strong)"
          strokeWidth="6"
          strokeDasharray="4 6"
          transform="rotate(-90 44 44)"
        />
      )}
      <text
        x="44"
        y="42"
        textAnchor="middle"
        fill="var(--text-primary)"
        fontSize="16"
        fontWeight="600"
        fontFamily="var(--font-sans)"
        className="num"
      >
        0
      </text>
      <text
        x="44"
        y="56"
        textAnchor="middle"
        fill="var(--text-muted)"
        fontSize="10.5"
        fontWeight="500"
        fontFamily="var(--font-sans)"
      >
        đến hạn
      </text>
    </svg>
  );
}
