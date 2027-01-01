import type { DashboardSnapshot, MasteryBreakdown } from '../../lib/tauriApi';
import { ActivityHeatmapChart, FsrsForecastChart, formatIntVi } from './DashboardCharts';

export interface ReviewPlanProps {
  snapshot: DashboardSnapshot;
  qbankPoolTotal?: number;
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

function MasterySummary({
  counts,
  poolTotal,
}: {
  counts: MasteryBreakdown;
  poolTotal: number;
}) {
  const total = counts.totalActive > 0 ? counts.totalActive : poolTotal;
  const effectiveCounts =
    counts.totalActive > 0
      ? counts
      : {
          ...counts,
          unseen: Math.max(counts.unseen, poolTotal),
        };
  const description = MASTERY_SEGMENTS.map(
    ({ key, label }) => `${label} ${formatIntVi(effectiveCounts[key])}`,
  ).join(', ');

  let offset = 0;
  const rects =
    total > 0
      ? MASTERY_SEGMENTS.map(({ key, barClass }) => {
          const width = (effectiveCounts[key] / total) * 100;
          const x = offset;
          offset += width;
          return { key, barClass, x, width };
        }).filter((item) => item.width > 0)
      : [];

  return (
    <div className="today-mastery-box">
      <div className="panel-head">
        <h2 className="today-panel-heading text-subhead">Mức nắm vững QBank</h2>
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
            {label} {formatIntVi(effectiveCounts[key])}
          </span>
        ))}
      </div>
    </div>
  );
}

export function ReviewPlan({ snapshot, qbankPoolTotal = 0 }: ReviewPlanProps) {
  const showMastery = snapshot.mastery.totalActive > 0 || qbankPoolTotal > 0;

  return (
    <>
      <section
        className="bento-card today-bento-forecast today-plan-col"
        aria-label="Dự báo ôn tập và mức nắm vững"
      >
        <FsrsForecastChart
          buckets={snapshot.forecast7d}
          overdueCount={snapshot.forecastOverdueCount}
        />
        {showMastery && (
          <MasterySummary counts={snapshot.mastery} poolTotal={qbankPoolTotal} />
        )}
      </section>

      <div className="bento-card today-bento-heatmap today-plan-col">
        <ActivityHeatmapChart
          cells={snapshot.heatmap26w}
          currentStreakDays={snapshot.currentStreakDays}
          longestStreakDays={snapshot.longestStreakDays}
          defaultWeeks={12}
        />
      </div>
    </>
  );
}
