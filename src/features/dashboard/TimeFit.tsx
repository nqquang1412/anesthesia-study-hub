import type { TutorPace } from '../../lib/tauriApi';
import { formatIntVi } from './DashboardCharts';
import {
  computeTimeFitPlan,
  EXAM_LOCK_NOTE_ID,
  EXAM_LOCK_TITLE,
  formatPaceVi,
  QUICK_STUDY_MAX_QUESTIONS,
  type FitMinutes,
} from './dashboardHelpers';
import { Radio, RadioGroup } from '../../components/RadioGroup';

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

export function resolveQuickCountOptions(qbankPoolTotal: number): number[] {
  if (!Number.isFinite(qbankPoolTotal) || qbankPoolTotal < 1) {
    return [];
  }
  const pool = Math.trunc(qbankPoolTotal);
  if (pool < COUNT_OPTIONS[0]) {
    return [pool];
  }
  return COUNT_OPTIONS.filter((count) => count <= pool);
}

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
    const plan = computeTimeFitPlan(
      selectedMinutes,
      tutorPace.medianFocusMs,
      qbankPoolTotal,
    );
    const fitCount = plan.count;
    const dueIncluded = Math.min(fitCount, qbankDueCount);

    let description: string;
    if (qbankPoolTotal === 0 || fitCount === 0) {
      description = 'Chưa có câu hỏi QBank.';
    } else {
      // Khớp thứ tự chọn thật trong crates/ash-core/src/qbank/session.rs:
      // due_srs -> incorrect -> unanswered -> câu còn lại.
      const pace = formatPaceVi(tutorPace.medianFocusMs);
      const capSuffix = plan.cappedByLimit
        ? `, tối đa ${formatIntVi(QUICK_STUDY_MAX_QUESTIONS)} câu mỗi phiên nhanh`
        : plan.cappedByPool
          ? `, giới hạn theo kho hiện có ${formatIntVi(qbankPoolTotal)} câu`
          : '';
      description =
        dueIncluded === fitCount
          ? `${formatIntVi(fitCount)} câu đến hạn${capSuffix}, khoảng ${pace} mỗi câu.`
          : dueIncluded > 0
            ? `${formatIntVi(fitCount)} câu (${formatIntVi(dueIncluded)} đến hạn, thêm câu sai/mới)${capSuffix}, khoảng ${pace} mỗi câu.`
            : `${formatIntVi(fitCount)} câu (ưu tiên câu sai/mới)${capSuffix}, khoảng ${pace} mỗi câu.`;
    }

    const disabled = locked || qbankPoolTotal === 0 || !onQuickStudy;

    return (
      <div className="today-next-fit" data-testid="dashboard-quick-study">
        <div className="today-fit-copy">
          <strong className="today-item-title text-body">Bạn có bao lâu?</strong>
          <small className="today-meta text-label">{description}</small>
        </div>
        <div className="today-pair today-fit-controls">
          <RadioGroup className="contents" aria-label="Thời gian học">
            {MINUTE_OPTIONS.map((mins) => (
              <Radio
                key={mins}
                className="ash-btn today-fit-choice min-h-touch"
                data-variant="secondary"
                data-testid={`dash-time-fit-${mins}`}
                checked={selectedMinutes === mins}
                disabled={disabled}
                aria-describedby={locked ? EXAM_LOCK_NOTE_ID : undefined}
                title={locked ? EXAM_LOCK_TITLE : undefined}
                onClick={() => onSelectMinutes(mins)}
              >
                {mins} phút
              </Radio>
            ))}
          </RadioGroup>
          <button
            type="button"
            className="ash-btn today-fit-go min-h-touch"
            data-variant="secondary"
            data-testid="dash-time-fit-start"
            disabled={disabled || fitCount <= 0}
            aria-describedby={locked ? EXAM_LOCK_NOTE_ID : undefined}
            title={locked ? EXAM_LOCK_TITLE : undefined}
            onClick={() => onQuickStudy?.(fitCount)}
          >
            Bắt đầu
          </button>
        </div>
      </div>
    );
  }

  const disabled = locked || qbankPoolTotal === 0 || !onQuickStudy;
  const countOptions = resolveQuickCountOptions(qbankPoolTotal);
  const fallbackNote =
    qbankPoolTotal === 0
      ? 'Chưa có câu hỏi QBank.'
      : qbankPoolTotal < 20
        ? `Hiện có ${formatIntVi(qbankPoolTotal)} câu khả dụng.`
        : null;

  return (
    <div className="today-next-fit" data-testid="dashboard-quick-study">
      <div className="today-fit-copy">
        <strong className="today-item-title text-body">Làm bao nhiêu câu?</strong>
        {fallbackNote && <small className="today-meta text-label">{fallbackNote}</small>}
      </div>
      {countOptions.length > 0 && (
        <div className="today-pair today-fit-controls" role="group" aria-label="Chọn số câu luyện nhanh">
          {countOptions.map((count) => (
            <button
              key={count}
              type="button"
              className="ash-btn today-fit-choice min-h-touch"
              data-variant="secondary"
              data-testid={`dash-quick-study-${count}`}
              disabled={disabled}
              aria-describedby={locked ? EXAM_LOCK_NOTE_ID : undefined}
              title={locked ? EXAM_LOCK_TITLE : undefined}
              onClick={() => onQuickStudy?.(count)}
            >
              {formatIntVi(count)} câu
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
