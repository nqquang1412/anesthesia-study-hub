import { ArrowRight, BookOpen, Clock, Play, RefreshCw, Settings } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import heroDarkImg from '../../assets/anesthesia_hero_dark.jpg';
import heroLightImg from '../../assets/anesthesia_hero_light.jpg';
import { ashApi, type DashboardSnapshot } from '../../lib/tauriApi';
import {
  AccuracyTrendChart,
  ActivityHeatmapChart,
  FsrsForecastChart,
  formatDeltaVi,
  formatIntVi,
  formatPercentVi,
} from './DashboardCharts';

export interface DashboardViewProps {
  theme: 'dark' | 'light';
  onStartMcqDue: () => void;
  onStartFlashcardsDue: () => void;
  onOpenWorkbenchDefault: () => void;
  onResumeSession: (sessionId: string) => void;
  onOpenModule: (moduleExternalId: string) => void;
  onOpenBook: (bookId: string, pageIndex?: number) => void;
  onOpenSettings: () => void;
  onOpenLibrary?: () => void;
}

function getMonthHeadingVi(): string {
  try {
    const now = new Date();
    const formatted = new Intl.DateTimeFormat('vi-VN', {
      month: 'long',
      year: 'numeric',
    }).format(now);
    return formatted.charAt(0).toUpperCase() + formatted.slice(1);
  } catch {
    return 'Tổng quan học tập';
  }
}

export function DashboardView({
  theme,
  onStartMcqDue,
  onStartFlashcardsDue,
  onOpenWorkbenchDefault,
  onResumeSession,
  onOpenModule,
  onOpenBook,
  onOpenSettings,
  onOpenLibrary,
}: DashboardViewProps) {
  const unmountedRef = useRef(false);
  const reqSeqRef = useRef(0);
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const loadSnapshot = useCallback(async () => {
    const reqSeq = ++reqSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const tzOffsetMinutes = -new Date().getTimezoneOffset();
      const data = await ashApi.dashboardGetSnapshot(tzOffsetMinutes);
      if (unmountedRef.current || reqSeqRef.current !== reqSeq) {
        return;
      }
      setSnapshot(data);
    } catch (err) {
      if (!unmountedRef.current && reqSeqRef.current === reqSeq) {
        setError(String(err));
      }
    } finally {
      if (!unmountedRef.current && reqSeqRef.current === reqSeq) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
  }, [loadSnapshot]);

  const heroSrc = theme === 'light' ? heroLightImg : heroDarkImg;
  const headingText = getMonthHeadingVi();

  const tutorDelta = formatDeltaVi(snapshot?.tutorAccuracy.deltaPercent);
  const examDelta = formatDeltaVi(snapshot?.examScore.deltaPercent);
  const retentionDelta = formatDeltaVi(snapshot?.fsrsRetention30d.deltaPercent);

  const totalActive = snapshot?.mastery.totalActive ?? 0;
  const qbankPoolTotal =
    totalActive > 0 ? totalActive : (snapshot?.queue.qbankTotalCount ?? 0);
  const pctSegment = (count: number) =>
    totalActive > 0 ? `${((count / totalActive) * 100).toFixed(2)}%` : '0%';

  return (
    <div className="dash-wrap" data-testid="dashboard-view">
      <div className="dash-header">
        <div>
          <h1 className="dash-title">{headingText}</h1>
          <p className="panel-sub" style={{ margin: '4px 0 0' }}>
            Lịch ôn tập và tiến độ học của bạn
          </p>
        </div>

        <button
          type="button"
          className="secondary-btn"
          onClick={() => void loadSnapshot()}
          disabled={loading}
          aria-label="Làm mới tổng quan"
        >
          <RefreshCw size={15} aria-hidden="true" />
          <span>{loading ? 'Đang tải...' : 'Làm mới'}</span>
        </button>
      </div>

      {error && (
        <div
          className="chart-panel"
          role="alert"
          style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
        >
          <span>Không thể tải dữ liệu tổng quan: {error}</span>
        </div>
      )}

      {snapshot && (
        <>
          <div className="hero-row">
            <section className="hero-card" aria-label="Hàng đợi ôn tập FSRS hôm nay">
              <div className="hero-object-wrap" aria-hidden="true">
                <img src={heroSrc} alt="" className="hero-object-img" />
              </div>

              <div className="hero-card-body">
                <div>
                  <span className="stat-label">Học hôm nay</span>
                  <div className="stat-figure" style={{ marginTop: '6px' }}>
                    {qbankPoolTotal === 0 && snapshot.queue.flashcardTotalCount === 0
                      ? 'Bắt đầu với bộ câu hỏi'
                      : snapshot.queue.totalDueCount === 0
                        ? 'Hôm nay đã ôn xong'
                        : `${formatIntVi(snapshot.queue.totalDueCount)} mục cần ôn`}
                  </div>
                  {qbankPoolTotal === 0 && snapshot.queue.flashcardTotalCount === 0 ? (
                    <p className="panel-sub" style={{ margin: '12px 0 0' }}>
                      Thêm bộ câu hỏi gây mê hồi sức để luyện tập và theo dõi tiến độ
                    </p>
                  ) : (
                  <div className="stat-meta" style={{ marginTop: '6px' }}>
                    <span>
                      MCQ: {formatIntVi(snapshot.queue.qbankDueCount)} đến hạn ·{' '}
                      {formatIntVi(qbankPoolTotal)} câu
                    </span>
                    <span>
                      Cloze: {formatIntVi(snapshot.queue.flashcardDueCount)}/
                      {formatIntVi(snapshot.queue.flashcardTotalCount)}
                    </span>
                    {snapshot.queue.suspendedCount > 0 && (
                      <span>Tạm hoãn: {formatIntVi(snapshot.queue.suspendedCount)}</span>
                    )}
                  </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="primary-btn"
                    onClick={qbankPoolTotal === 0 ? onOpenSettings : snapshot.queue.qbankDueCount > 0 ? onStartMcqDue : onOpenWorkbenchDefault}
                    data-testid="dash-cta-mcq-due"
                  >
                    <Play size={15} aria-hidden="true" />
                    <span>
                      {qbankPoolTotal === 0 ? 'Thêm bộ câu hỏi' : snapshot.queue.qbankDueCount > 0
                        ? `Ôn ${formatIntVi(snapshot.queue.qbankDueCount)} câu MCQ`
                        : 'Luyện thêm câu hỏi'}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="secondary-btn"
                    onClick={onStartFlashcardsDue}
                    data-testid="dash-cta-flashcards-due"
                  >
                    <span>
                      {snapshot.queue.flashcardDueCount > 0
                        ? `Ôn ${formatIntVi(snapshot.queue.flashcardDueCount)} thẻ Cloze`
                        : 'Mở thẻ ghi nhớ'}
                    </span>
                  </button>
                </div>
              </div>
            </section>

            <section className="chart-panel" aria-label="Phiên học dở và tài liệu gần nhất">
              <div className="panel-head">
                <h2 className="panel-title">Tiếp tục phiên học</h2>
                {qbankPoolTotal > 0 && <button
                  type="button"
                  className="secondary-btn min-h-12 md:min-h-[34px]"
                  style={{ padding: '4px 10px', fontSize: '12px' }}
                  onClick={onOpenWorkbenchDefault}
                >
                  <span>Tạo đề mới</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </button>}
              </div>

              <div className="hero-side-stack">
                {snapshot.resumableSessions.length === 0 ? (
                  <p className="panel-sub" style={{ margin: 0 }}>
                    Phiên luyện tập hoặc thi thử đang dở sẽ xuất hiện ở đây
                  </p>
                ) : (
                  snapshot.resumableSessions.slice(0, 3).map((sess) => (
                    <div key={sess.id} className="resumable-card">
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontSize: '13px',
                            fontWeight: 500,
                            color: 'var(--text-primary)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {sess.title}
                        </div>
                        <div className="panel-sub" style={{ marginTop: '2px' }}>
                          {sess.mode === 'exam' ? 'Thi thử' : 'Gia sư'} · {sess.answeredCount}/
                          {sess.totalItems} câu
                          {sess.remainingMs !== null ? (
                            <>
                              {' '}
                              · <Clock size={11} style={{ display: 'inline' }} aria-hidden="true" />{' '}
                              {Math.ceil(sess.remainingMs / 60000)} phút
                            </>
                          ) : null}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="secondary-btn"
                        style={{ flexShrink: 0 }}
                        onClick={() => onResumeSession(sess.id)}
                      >
                        Tiếp tục
                      </button>
                    </div>
                  ))
                )}

                <div
                  style={{
                    borderTop: '1px solid var(--border)',
                    paddingTop: '12px',
                    marginTop: '4px',
                  }}
                >
                  {snapshot.recentBook ? (
                    (() => {
                      const recentMeta = `Trang ${formatIntVi(snapshot.recentBook.pageIndex + 1)}/${formatIntVi(snapshot.recentBook.pageCount)}${snapshot.recentBook.authors ? ` · ${snapshot.recentBook.authors}` : ''}`;
                      return (
                        <div className="resumable-card">
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div
                              style={{
                                fontSize: '13px',
                                fontWeight: 500,
                                color: 'var(--text-primary)',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                minWidth: 0,
                              }}
                            >
                              <BookOpen size={14} style={{ flexShrink: 0, color: 'var(--accent)' }} aria-hidden="true" />
                              <span
                                className="min-w-0 flex-1 truncate"
                                title={snapshot.recentBook.title}
                              >
                                {snapshot.recentBook.title}
                              </span>
                            </div>
                            <div
                              className="panel-sub truncate"
                              style={{ marginTop: '2px' }}
                              title={recentMeta}
                            >
                              {recentMeta}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="secondary-btn"
                            style={{ flexShrink: 0 }}
                            onClick={() =>
                              onOpenBook(snapshot.recentBook!.bookId, snapshot.recentBook!.pageIndex)
                            }
                          >
                            Đọc tiếp
                          </button>
                        </div>
                      );
                    })()
                  ) : (
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                      }}
                    >
                      <span className="panel-sub">Chưa mở giáo trình PDF gần đây</span>
                      <button type="button" className="secondary-btn" onClick={onOpenLibrary ?? onOpenSettings}>
                        <BookOpen size={14} aria-hidden="true" />
                        <span>Mở thư viện</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>

          <div className={qbankPoolTotal === 0 && snapshot.queue.flashcardTotalCount === 0 ? 'dash-empty-analytics' : 'dash-analytics'}>
          <section className="kpi-grid" aria-label="Chỉ số độ chính xác và ghi nhớ">
            <article className="kpi-card">
              <span className="stat-label">Độ chính xác Gia sư</span>
              <div className="stat-figure" data-testid="kpi-tutor-percent">
                {formatPercentVi(snapshot.tutorAccuracy.percent)}
              </div>
              <div className="stat-meta">
                <span>
                  {formatIntVi(snapshot.tutorAccuracy.correct)} /{' '}
                  {formatIntVi(snapshot.tutorAccuracy.total)} câu đã nộp
                </span>
                {tutorDelta !== null && (
                  <span
                    style={{
                      color:
                        (snapshot.tutorAccuracy.deltaPercent ?? 0) >= 0
                          ? 'var(--ok)'
                          : 'var(--warn)',
                      fontWeight: 500,
                    }}
                  >
                    30 ngày: {tutorDelta}
                  </span>
                )}
              </div>
            </article>

            <article className="kpi-card">
              <span className="stat-label">Điểm Thi thử (đã nộp)</span>
              <div className="stat-figure" data-testid="kpi-exam-percent">
                {formatPercentVi(snapshot.examScore.percent)}
              </div>
              <div className="stat-meta">
                <span>
                  {formatIntVi(snapshot.examScore.correct)} /{' '}
                  {formatIntVi(snapshot.examScore.total)} câu
                </span>
                {examDelta !== null && (
                  <span
                    style={{
                      color:
                        (snapshot.examScore.deltaPercent ?? 0) >= 0
                          ? 'var(--ok)'
                          : 'var(--warn)',
                      fontWeight: 500,
                    }}
                  >
                    30 ngày: {examDelta}
                  </span>
                )}
              </div>
            </article>

            <article className="kpi-card">
              <span className="stat-label">Giữ nhớ FSRS (30 ngày)</span>
              <div className="stat-figure" data-testid="kpi-fsrs-retention">
                {formatPercentVi(snapshot.fsrsRetention30d.percent)}
              </div>
              <div className="stat-meta">
                <span>
                  {formatIntVi(snapshot.fsrsRetention30d.passed)} /{' '}
                  {formatIntVi(snapshot.fsrsRetention30d.total)} lượt ôn
                </span>
                {retentionDelta !== null && (
                  <span
                    style={{
                      color:
                        (snapshot.fsrsRetention30d.deltaPercent ?? 0) >= 0
                          ? 'var(--ok)'
                          : 'var(--warn)',
                      fontWeight: 500,
                    }}
                  >
                    So kỳ trước: {retentionDelta}
                  </span>
                )}
              </div>
            </article>
          </section>

          <section className="chart-panel" aria-label="Xu hướng, mức nắm vững và dự báo FSRS">
            <AccuracyTrendChart points={snapshot.trend30d} />

            <div className="chart-footer-grid">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div className="panel-head">
                  <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)' }}>
                    Phân bố mức nắm vững QBank
                  </span>
                  <span className="panel-sub">{formatIntVi(totalActive)} câu hoạt động</span>
                </div>

                <div className="mastery-bar" role="img" aria-label="Thanh phân bố nắm vững">
                  {snapshot.mastery.mastered > 0 && (
                    <div
                      style={{
                        width: pctSegment(snapshot.mastery.mastered),
                        minWidth: '3px',
                        background: 'var(--ok)',
                      }}
                    />
                  )}
                  {snapshot.mastery.learning > 0 && (
                    <div
                      style={{
                        width: pctSegment(snapshot.mastery.learning),
                        minWidth: '3px',
                        background: 'var(--info)',
                      }}
                    />
                  )}
                  {snapshot.mastery.needsReview > 0 && (
                    <div
                      style={{
                        width: pctSegment(snapshot.mastery.needsReview),
                        minWidth: '3px',
                        background: 'var(--warn)',
                      }}
                    />
                  )}
                  {snapshot.mastery.unseen > 0 && (
                    <div
                      style={{
                        width: pctSegment(snapshot.mastery.unseen),
                        minWidth: '3px',
                        background: 'var(--border-strong)',
                      }}
                    />
                  )}
                </div>

                <div className="mastery-legend">
                  <span className="legend-item">
                    <span className="legend-dot" style={{ background: 'var(--ok)' }} />
                    Thành thạo {formatIntVi(snapshot.mastery.mastered)}
                  </span>
                  <span className="legend-item">
                    <span className="legend-dot" style={{ background: 'var(--info)' }} />
                    Đang học {formatIntVi(snapshot.mastery.learning)}
                  </span>
                  <span className="legend-item">
                    <span className="legend-dot" style={{ background: 'var(--warn)' }} />
                    Cần ôn {formatIntVi(snapshot.mastery.needsReview)}
                  </span>
                  <span className="legend-item">
                    <span className="legend-dot" style={{ background: 'var(--border-strong)' }} />
                    Chưa làm {formatIntVi(snapshot.mastery.unseen)}
                  </span>
                </div>
              </div>

              <FsrsForecastChart
                buckets={snapshot.forecast7d}
                overdueCount={snapshot.forecastOverdueCount}
              />
            </div>
          </section>

          <ActivityHeatmapChart
            cells={snapshot.heatmap26w}
            currentStreakDays={snapshot.currentStreakDays}
            longestStreakDays={snapshot.longestStreakDays}
          />

          <section className="chart-panel" aria-label="Ma trận năng lực theo chuyên đề">
            <div className="panel-head">
              <h3 className="panel-title">Năng lực theo chuyên đề</h3>
              <span className="panel-sub">{formatIntVi(snapshot.modules.length)} chuyên đề</span>
            </div>

            {snapshot.modules.length === 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <p className="panel-sub" style={{ margin: 0 }}>
                  Chưa có gói câu hỏi QBank nào được nhập. Vào Cài đặt để nhập gói GMHS.
                </p>
                <div>
                  <button type="button" className="secondary-btn" onClick={onOpenSettings}>
                    <Settings size={14} aria-hidden="true" />
                    <span>Mở Cài đặt nhập gói</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="module-matrix">
                {snapshot.modules.map((mod) => {
                  const tot = Math.max(1, mod.totalQuestions);
                  const modTitle = `${mod.code}. ${mod.name}`;
                  return (
                    <button
                      key={mod.externalId}
                      type="button"
                      className="module-row-btn"
                      data-testid={`dash-module-${mod.externalId}`}
                      onClick={() => onOpenModule(mod.externalId)}
                    >
                      <div className="panel-head" style={{ width: '100%', flexWrap: 'nowrap' }}>
                        <span
                          title={modTitle}
                          style={{
                            fontSize: '13px',
                            fontWeight: 500,
                            color: 'var(--text-primary)',
                            minWidth: 0,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {modTitle}
                        </span>
                        <span className="panel-sub" style={{ flexShrink: 0 }}>
                          {formatPercentVi(mod.accuracyPercent)} ({formatIntVi(mod.attemptsCorrect)}/
                          {formatIntVi(mod.attemptsTotal)})
                        </span>
                      </div>

                      <div className="mastery-bar" style={{ width: '100%', height: '6px' }}>
                        {mod.mastered > 0 && (
                          <div
                            style={{
                              width: `${((mod.mastered / tot) * 100).toFixed(2)}%`,
                              minWidth: '3px',
                              background: 'var(--ok)',
                            }}
                          />
                        )}
                        {mod.learning > 0 && (
                          <div
                            style={{
                              width: `${((mod.learning / tot) * 100).toFixed(2)}%`,
                              minWidth: '3px',
                              background: 'var(--info)',
                            }}
                          />
                        )}
                        {mod.needsReview > 0 && (
                          <div
                            style={{
                              width: `${((mod.needsReview / tot) * 100).toFixed(2)}%`,
                              minWidth: '3px',
                              background: 'var(--warn)',
                            }}
                          />
                        )}
                      </div>

                      <div className="panel-head" style={{ width: '100%' }}>
                        <span className="panel-sub">
                          Thành thạo {formatIntVi(mod.mastered)}/{formatIntVi(mod.totalQuestions)} câu
                        </span>
                        <span className="panel-sub">
                          {mod.dueSrsCount > 0
                            ? `${formatIntVi(mod.dueSrsCount)} câu đến hạn`
                            : 'Mở phiên học'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>
          </div>
        </>
      )}
    </div>
  );
}
