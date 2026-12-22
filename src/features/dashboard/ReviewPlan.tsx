import type { DashboardSnapshot, MasteryBreakdown } from '../../lib/tauriApi';
import { ActivityHeatmapChart, FsrsForecastChart, formatIntVi } from './DashboardCharts';

export interface ReviewPlanProps {
  snapshot: DashboardSnapshot;
}

const MASTERY_SEGMENTS: ReadonlyArray<{
  key: keyof Pick<MasteryBreakdown, 'mastered' | 'learning' | 'needsReview' | 'unseen'>;
  label: string;
  barClass: string;
  dotClass: string;
}> = [
  { key: 'mastered', label: 'Thành thạo', barClass: 'today-m-mastered', dotClass: 'today-dot-mastered' },
  { key: 'learning', label: 'Đang học', barClass: 'today-m-learning', dotClass: 'today-dot-learning' },
  { key: 'needsReview', label: 'Cần ôn lại', barClass: 'today-m-review', dotClass: 'today-dot-review' },
  { key: 'unseen', label: 'Chưa làm', barClass: 'today-m-unseen', dotClass: 'today-dot-unseen' },
];

function MasterySummary({ counts }: { counts: MasteryBreakdown }) {
  const total = counts.totalActive;
  const description = MASTERY_SEGMENTS.map(
    ({ key, label }) => `${label} ${formatIntVi(counts[key])}`,
  ).join(', ');

  let offset = 0;
  const rects =
    total > 0
      ? MASTERY_SEGMENTS.map(({ key, barClass }) => {
          const width = (counts[key] / total) * 100;
          const x = offset;
          offset += width;
          return { key, barClass, x, width };
        }).filter((item) => item.width > 0)
      : [];

  return (
    <div className="today-mastery-box">
      <div className="panel-head">
        <h2 className="today-panel-heading text-headline">Mức nắm vững QBank</h2>
        <span className="today-meta text-label">{formatIntVi(total)} câu hoạt động</span>
      </div>
      <svg
        viewBox="0 0 100 6"
        preserveAspectRatio="none"
        className="today-mastery-svg"
        role="img"
        aria-label={description}
      >
        <rect x="0" y="0" width="100" height="6" rx="3" className="today-prog-track" />
        {rects.map(({ key, barClass, x, width }) => (
          <rect key={key} x={x} y="0" width={width} height="6" className={barClass} />
        ))}
      </svg>
      <div className="mastery-legend">
        {MASTERY_SEGMENTS.map(({ key, label, dotClass }) => (
          <span key={key} className="legend-item">
            <span className={`legend-dot ${dotClass}`} aria-hidden="true" />
            {label} {formatIntVi(counts[key])}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ReviewPlan({ snapshot }: ReviewPlanProps) {
  return (
    <div className="today-panel">
      <div className="today-plan-col">
        <FsrsForecastChart
          buckets={snapshot.forecast7d}
          overdueCount={snapshot.forecastOverdueCount}
        />
        {snapshot.mastery.totalActive > 0 && <MasterySummary counts={snapshot.mastery} />}
      </div>

      <div className="today-plan-col">
        <ActivityHeatmapChart
          cells={snapshot.heatmap26w}
          currentStreakDays={snapshot.currentStreakDays}
          longestStreakDays={snapshot.longestStreakDays}
          defaultWeeks={26}
        />
      </div>
    </div>
  );
}
