import { useMemo } from 'react';
import { formatAccuracyVi, formatPercentVi } from '../../lib/formatAccuracyVi';
import type { DashboardSnapshot } from '../../lib/tauriApi';
import { AccuracyTrendChart, formatDeltaVi, formatIntVi } from './DashboardCharts';
import { EXAM_LOCK_NOTE_ID, EXAM_LOCK_TITLE } from './dashboardHelpers';

export interface ResultsProps {
  snapshot: DashboardSnapshot;
  quickStudyLocked: boolean;
  onOpenModule: (moduleExternalId: string) => void;
}

const MIN_ATTEMPTS_FOR_WEAK_LIST = 10;

export function Results({ snapshot, quickStudyLocked, onOpenModule }: ResultsProps) {
  const tutorDelta = formatDeltaVi(snapshot.tutorAccuracy.deltaPercent);
  const examDelta = formatDeltaVi(snapshot.examScore.deltaPercent);
  const retentionDelta = formatDeltaVi(snapshot.fsrsRetention30d.deltaPercent);

  const weakModules = useMemo(
    () =>
      snapshot.modules
        .filter(
          (mod) =>
            mod.attemptsTotal >= MIN_ATTEMPTS_FOR_WEAK_LIST &&
            mod.accuracyPercent !== null &&
            Number.isFinite(mod.accuracyPercent),
        )
        .sort(
          (a, b) =>
            (a.accuracyPercent ?? 100) - (b.accuracyPercent ?? 100) ||
            b.attemptsTotal - a.attemptsTotal ||
            a.orderIndex - b.orderIndex,
        )
        .slice(0, 5),
    [snapshot.modules],
  );

  const metrics = [
    {
      id: 'tutor',
      testId: 'kpi-tutor-percent',
      title: 'Gia sư',
      figure: formatPercentVi(snapshot.tutorAccuracy.percent),
      detail: `${formatIntVi(snapshot.tutorAccuracy.correct)} đúng trong ${formatIntVi(snapshot.tutorAccuracy.total)} lượt đã nộp`,
      delta: tutorDelta,
      positive: (snapshot.tutorAccuracy.deltaPercent ?? 0) >= 0,
    },
    {
      id: 'exam',
      testId: 'kpi-exam-percent',
      title: 'Thi thử',
      figure: formatPercentVi(snapshot.examScore.percent),
      detail: `${formatIntVi(snapshot.examScore.correct)} đúng trong ${formatIntVi(snapshot.examScore.total)} lượt`,
      delta: examDelta,
      positive: (snapshot.examScore.deltaPercent ?? 0) >= 0,
    },
    {
      id: 'fsrs',
      testId: 'kpi-fsrs-retention',
      title: 'Nhớ lại khi ôn FSRS',
      figure: formatPercentVi(snapshot.fsrsRetention30d.percent),
      detail: `${formatIntVi(snapshot.fsrsRetention30d.passed)} đạt trong ${formatIntVi(snapshot.fsrsRetention30d.total)} lượt, 30 ngày qua`,
      delta: retentionDelta,
      positive: (snapshot.fsrsRetention30d.deltaPercent ?? 0) >= 0,
    },
  ];

  return (
    <section className="bento-card today-bento-results today-results" aria-label="Hiệu suất và xu hướng">
      <div className="today-kpi-section" aria-label="Độ chính xác">
        <h2 className="today-panel-heading text-subhead">Độ chính xác</h2>
        <div className="today-kpi-grid">
          {metrics.map(({ id, testId, title, figure, detail, delta, positive }) => (
            <div key={id} className="today-kpi-card">
              <strong className="today-item-title text-label">{title}</strong>
              <b className="today-rate-figure text-headline num" data-testid={testId}>
                {figure}
              </b>
              <small className="today-meta text-label">
                <span>{detail}</span>
                {delta !== null && (
                  <span
                    className={positive ? 'today-delta is-positive' : 'today-delta is-negative'}
                  >
                    {', '}
                    {delta}
                  </span>
                )}
              </small>
            </div>
          ))}
        </div>
      </div>

      <div className="today-results-trend" aria-label="Xu hướng 30 ngày gần nhất">
        <AccuracyTrendChart points={snapshot.trend30d} />
      </div>

      <div className="today-weak-section" aria-label="Cần xem lại">
        <div className="today-weak-head">
          <h2 className="today-panel-heading text-subhead">Cần xem lại</h2>
          <span className="today-meta text-label">
            Từ {MIN_ATTEMPTS_FOR_WEAK_LIST} lượt trả lời
          </span>
        </div>
        {weakModules.length > 0 ? (
          <div className="today-weak-list">
            {weakModules.map((mod) => (
              <div key={mod.externalId} className="today-rate">
                <div className="today-item-copy">
                  <strong className="today-item-title text-body">{mod.name}</strong>
                  <small className="today-meta text-label">
                    {formatAccuracyVi({
                      correct: mod.attemptsCorrect,
                      total: mod.attemptsTotal,
                      unit: 'lượt',
                      percent: mod.accuracyPercent,
                    })}
                  </small>
                </div>
                <button
                  type="button"
                  className="ash-btn today-rate-action min-h-touch"
                  data-variant="secondary"
                  disabled={quickStudyLocked}
                  aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
                  title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
                  aria-label={`Luyện ${mod.name}`}
                  onClick={() => onOpenModule(mod.externalId)}
                >
                  Luyện
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="today-meta today-empty-note text-label">
            Chưa có học phần nào đạt {MIN_ATTEMPTS_FOR_WEAK_LIST} lượt trả lời để xếp hạng.
          </p>
        )}
      </div>
    </section>
  );
}
