import type { TutorPace } from '../../lib/tauriApi';
import { formatIntVi } from './DashboardCharts';
import { computeTimeFitCount, formatPaceVi, type FitMinutes } from './dashboardHelpers';

export interface TimeFitProps {
  tutorPace: TutorPace | null;
  qbankDueCount: number;
  qbankPoolTotal: number;
  locked: boolean;
  selectedMinutes: FitMinutes;
  onSelectMinutes: (minutes: FitMinutes) => void;
  onQuickStudy?: (count: number) => void;
}

const MINUTE_OPTIONS: readonly FitMinutes[] = [5, 10, 20];
const COUNT_OPTIONS: readonly number[] = [5, 10, 20];

export function TimeFit({
  tutorPace,
  qbankDueCount,
  qbankPoolTotal,
  locked,
  selectedMinutes,
  onSelectMinutes,
  onQuickStudy,
}: TimeFitProps) {
  if (tutorPace !== null && tutorPace.medianFocusMs > 0) {
    const fitCount = computeTimeFitCount(
      selectedMinutes,
      tutorPace.medianFocusMs,
      qbankPoolTotal,
    );
    const dueIncluded = Math.min(fitCount, qbankDueCount);

    let description: string;
    if (locked) {
      description = 'Đang Thi thử · khóa phiên luyện nhanh.';
    } else if (qbankPoolTotal === 0 || fitCount === 0) {
      description = 'Chưa có câu hỏi QBank.';
    } else {
      // Khớp thứ tự chọn thật trong crates/ash-core/src/qbank/session.rs:
      // due_srs -> incorrect -> unanswered -> câu còn lại.
      const orderNote =
        dueIncluded === fitCount
          ? `${formatIntVi(fitCount)} câu đến hạn.`
          : dueIncluded > 0
            ? `${formatIntVi(fitCount)} câu, gồm ${formatIntVi(dueIncluded)} câu đến hạn, tiếp theo ưu tiên câu sai và câu chưa làm.`
            : `${formatIntVi(fitCount)} câu, ưu tiên câu sai và câu chưa làm.`;
      description = `${orderNote} Bạn thường mất ${formatPaceVi(tutorPace.medianFocusMs)} mỗi câu.`;
    }

    const disabled = locked || qbankPoolTotal === 0 || !onQuickStudy;

    return (
      <li className="today-next-fit" data-testid="dashboard-quick-study">
        <div className="today-fit-copy">
          <strong className="today-item-title text-sm">Bạn có bao lâu?</strong>
          <small className="today-meta text-sm">{description}</small>
        </div>
        <div className="today-pair today-fit-controls" role="group" aria-label="Thời gian học">
          {MINUTE_OPTIONS.map((mins) => (
            <button
              key={mins}
              type="button"
              className="secondary-btn today-fit-choice min-h-touch md:min-h-11"
              data-testid={`dash-time-fit-${mins}`}
              aria-pressed={selectedMinutes === mins}
              disabled={disabled}
              onClick={() => onSelectMinutes(mins)}
            >
              {mins} phút
            </button>
          ))}
          <button
            type="button"
            className="secondary-btn today-fit-go min-h-touch md:min-h-11"
            data-testid="dash-time-fit-start"
            disabled={disabled || fitCount <= 0}
            onClick={() => onQuickStudy?.(fitCount)}
          >
            Bắt đầu
          </button>
        </div>
      </li>
    );
  }

  const disabled = locked || qbankPoolTotal === 0 || !onQuickStudy;
  const fallbackNote = locked
    ? 'Đang Thi thử · khóa phiên nhanh.'
    : qbankPoolTotal === 0
      ? 'Chưa có câu hỏi QBank.'
      : qbankPoolTotal < 20
        ? `Hiện có ${formatIntVi(qbankPoolTotal)} câu khả dụng.`
        : null;

  return (
    <li className="today-next-fit" data-testid="dashboard-quick-study">
      <div className="today-fit-copy">
        <strong className="today-item-title text-sm">Bạn có bao lâu?</strong>
        {fallbackNote && <small className="today-meta text-sm">{fallbackNote}</small>}
      </div>
      <div className="today-pair today-fit-controls" role="group" aria-label="Chọn số câu luyện nhanh">
        {COUNT_OPTIONS.map((count) => (
          <button
            key={count}
            type="button"
            className="secondary-btn today-fit-choice min-h-touch md:min-h-11"
            data-testid={`dash-quick-study-${count}`}
            disabled={disabled}
            onClick={() => onQuickStudy?.(Math.min(qbankPoolTotal, count))}
          >
            {count} câu
          </button>
        ))}
      </div>
    </li>
  );
}
