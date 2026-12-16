import './dashboard.css';
import { Studio } from '../studio/Studio';
import { ArrowRight, BookOpen, Clock, GitBranch, Play, RefreshCw, Layers } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useViewportWidth } from '../../app/layout';
import { buildPdfCoverUrl } from '../../lib/protocol';
import { ashApi, type DashboardSnapshot, type MasteryBreakdown } from '../../lib/tauriApi';
import {
  AccuracyTrendChart,
  ActivityHeatmapChart,
  FsrsForecastChart,
  formatDeltaVi,
  formatIntVi,
  formatPercentVi,
} from './DashboardCharts';

export interface DashboardViewProps {
  onStartMcqDue: () => void;
  onStartFlashcardsDue: () => void;
  onOpenWorkbenchDefault: () => void;
  onResumeSession: (sessionId: string) => void;
  onOpenModule: (moduleExternalId: string) => void;
  onOpenBook: (bookId: string, pageIndex?: number) => void;
  onOpenSettings: () => void;
  onOpenResources?: () => void;
  onOpenOsce?: (stationId?: string) => void;
  onOpenLibrary?: () => void;
  onQuickStudy?: (count: 5 | 10) => void;
  onOpenQuestion?: (questionId: number) => void;
  isStrictExam?: boolean;
}

function BookCover({ bookId }: { bookId: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className="dash-cover" aria-hidden="true">
      {failed ? (
        <BookOpen size={32} />
      ) : (
        <img src={buildPdfCoverUrl(bookId)} alt="" onError={() => setFailed(true)} />
      )}
    </div>
  );
}

const masteryLevels = [
  ['mastered', 'Thành thạo', 'var(--monitor-ecg)'],
  ['learning', 'Đang học', 'var(--monitor-spo2)'],
  ['needsReview', 'Cần ôn', 'var(--monitor-capno)'],
  ['unseen', 'Chưa làm', 'var(--border-strong)'],
] as const;

function MasteryBar({ counts }: { counts: Omit<MasteryBreakdown, 'totalActive'> }) {
  const description = masteryLevels
    .map(([key, label]) => `${label} ${formatIntVi(counts[key])}`)
    .join(' · ');
  return (
    <span className="mastery-bar" role="img" aria-label={description} title={description}>
      {masteryLevels.map(
        ([key, , background]) =>
          counts[key] > 0 && <span key={key} style={{ flex: counts[key], background }} />,
      )}
    </span>
  );
}

export function DashboardView({
  onStartMcqDue,
  onStartFlashcardsDue,
  onOpenWorkbenchDefault,
  onResumeSession,
  onOpenModule,
  onOpenBook,
  onOpenSettings,
  onOpenResources,
  onOpenOsce,
  onOpenLibrary,
  onQuickStudy,
  onOpenQuestion,
  isStrictExam = false,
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
      // Với kho lớn, WebView Android có thể mở trước khi Tauri đăng ký AppState.
      // Chỉ thử lại lệnh đọc khi chính Tauri báo trạng thái chưa sẵn sàng.
      let data: DashboardSnapshot;
      for (let attempt = 0; ; attempt++) {
        try {
          data = await ashApi.dashboardGetSnapshot(tzOffsetMinutes);
          break;
        } catch (err) {
          if (attempt >= 4 || !String(err).includes('state not managed for field `state`')) {
            throw err;
          }
          await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
          if (unmountedRef.current || reqSeqRef.current !== reqSeq) return;
        }
      }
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
    const stamp = () => {
      const now = new Date();
      return [now.toDateString(), now.getTimezoneOffset()].join('/');
    };
    let previous = stamp();
    const refresh = () => {
      if (document.hidden) return;
      previous = stamp();
      void loadSnapshot();
    };
    void loadSnapshot();
    const timer = window.setInterval(() => {
      if (stamp() !== previous) refresh();
    }, 30000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [loadSnapshot]);

  const book = snapshot?.recentBook;
  const due = snapshot?.queue.qbankDueCount ?? 0;
  const tutorDelta = formatDeltaVi(snapshot?.tutorAccuracy.deltaPercent);
  const examDelta = formatDeltaVi(snapshot?.examScore.deltaPercent);
  const retentionDelta = formatDeltaVi(snapshot?.fsrsRetention30d.deltaPercent);

  const totalActive = snapshot?.mastery.totalActive ?? 0;
  const qbankPoolTotal = totalActive > 0 ? totalActive : (snapshot?.queue.qbankTotalCount ?? 0);
  const hasInProgressExam =
    snapshot?.resumableSessions.some((s) => s.mode === 'exam' && s.status === 'inProgress') ??
    false;
  const quickStudyLocked = Boolean(isStrictExam) || hasInProgressExam;

  // Cùng ngưỡng một cột của Tổng quan. Đổi thứ tự DOM để phím Tab khớp với vị trí thẻ.
  const resumeFirst = useViewportWidth() <= 1080;
  const sessions = snapshot && snapshot.resumableSessions.length > 0 && (
    <section
      key="sessions"
      className="dash-sessions"
      data-priority={resumeFirst || undefined}
      aria-label="Tiếp tục phiên học"
    >
      {snapshot.resumableSessions.map((sess, index) => (
        <div className="resumable-card" key={sess.id}>
          <div className="min-w-0">
            <p
              className={resumeFirst ? 'line-clamp-2 text-sm font-semibold' : 'truncate text-sm font-medium'}
              title={sess.title}
            >
              {sess.title}
            </p>
            <p className="panel-sub">
              {sess.mode === 'exam' ? 'Thi thử' : 'Gia sư'} · {sess.answeredCount}/
              {sess.totalItems} câu
              {sess.remainingMs !== null && (
                <>
                  {' '}
                  · <Clock size={11} className="inline" aria-hidden="true" /> {Math.ceil(sess.remainingMs / 60000)}{' '}
                  phút
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            className={resumeFirst && index === 0 ? 'primary-btn' : 'secondary-btn'}
            aria-label={`Tiếp tục: ${sess.title} · ${sess.mode === 'exam' ? 'Thi thử' : 'Gia sư'} · ${sess.answeredCount}/${sess.totalItems} câu`}
            onClick={() => onResumeSession(sess.id)}
          >
            {resumeFirst && index === 0 && <Play size={14} aria-hidden="true" />}
            Tiếp tục
          </button>
        </div>
      ))}
    </section>
  );

  return (
    <div className="dash-wrap" data-testid="dashboard-view">
      <div className="dash-header">
        <h1 className="dash-title">Tổng quan học tập</h1>
        {onOpenResources && (
          <button type="button" className="secondary-btn" onClick={onOpenResources}>OSCE &amp; Sổ tay</button>
        )}
        <Studio
          resume={onResumeSession}
          onOpenQuestion={onOpenQuestion}
          isStrictExam={quickStudyLocked}
        />
        <button
          type="button"
          className="secondary-btn"
          onClick={() => void loadSnapshot()}
          disabled={loading}
          aria-label="Làm mới tổng quan"
        >
          <RefreshCw size={15} aria-hidden="true" />
          <span className="dash-refresh-label">{loading ? 'Đang tải...' : 'Làm mới'}</span>
        </button>
      </div>

      {loading && !snapshot && (
        <div className="dash-loading" role="status">
          <p className="panel-sub">Đang tải tổng quan học tập…</p>
          <div className="hero-row" aria-hidden="true"><div /><div /></div>
        </div>
      )}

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
          {resumeFirst && sessions}
          <div className="hero-row">
            <section className="hero-card" aria-label="Hàng đợi ôn tập FSRS hôm nay">
              <h2 className="panel-title">
                <Layers size={17} /> Hàng đợi FSRS-5
              </h2>
              {qbankPoolTotal === 0 && snapshot.queue.flashcardTotalCount === 0 ? (
                <div>
                  <p className="dash-headline">Bắt đầu với bộ câu hỏi</p>
                  <p className="panel-sub">Thêm bộ câu hỏi để luyện tập và theo dõi lịch ôn.</p>
                </div>
              ) : (
                <div>
                  <p className="dash-headline">
                    {snapshot.queue.totalDueCount === 0
                      ? 'Hôm nay đã ôn xong'
                      : `${formatIntVi(snapshot.queue.totalDueCount)} mục cần ôn`}
                  </p>
                  <div className="stat-meta">
                    <span>
                      MCQ: {formatIntVi(due)} đến hạn · {formatIntVi(qbankPoolTotal)} câu
                    </span>
                    <span>
                      Thẻ ghi nhớ: {formatIntVi(snapshot.queue.flashcardDueCount)}/
                      {formatIntVi(snapshot.queue.flashcardTotalCount)}
                    </span>
                    {snapshot.queue.suspendedCount > 0 && (
                      <span>Tạm hoãn: {formatIntVi(snapshot.queue.suspendedCount)}</span>
                    )}
                  </div>
                </div>
              )}
              <div className="dash-actions">
                <button
                  type="button"
                  className={resumeFirst && sessions ? 'secondary-btn' : 'primary-btn'}
                  data-testid="dash-cta-mcq-due"
                  onClick={
                    !qbankPoolTotal ? onOpenSettings : due ? onStartMcqDue : onOpenWorkbenchDefault
                  }
                >
                  <Play size={14} aria-hidden="true" />
                  {!qbankPoolTotal
                    ? 'Thêm bộ câu hỏi'
                    : due > 20
                      ? 'Ôn tối đa 20 câu MCQ'
                      : due
                        ? `Ôn ${formatIntVi(due)} câu MCQ`
                        : 'Luyện thêm câu hỏi'}
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  data-testid="dash-cta-flashcards-due"
                  onClick={onStartFlashcardsDue}
                >
                  {snapshot.queue.flashcardDueCount
                    ? `Ôn ${formatIntVi(snapshot.queue.flashcardDueCount)} thẻ`
                    : 'Mở thẻ ghi nhớ'}
                </button>
              </div>
            </section>

            <section className="hero-card" data-empty={!book || undefined} aria-label="Đọc tiếp giáo trình">
              <h2 className="panel-title">
                <BookOpen size={17} /> Đọc tiếp giáo trình
              </h2>
              {book ? (
                <div className="dash-book">
                  <BookCover key={book.bookId} bookId={book.bookId} />
                  <div className="min-w-0 flex-1">
                    <span className="line-clamp-2 font-semibold" title={book.title}>
                      {book.title}
                    </span>
                    {book.authors && (
                      <p className="panel-sub truncate" title={book.authors}>
                        {book.authors}
                      </p>
                    )}
                    <p className="panel-sub mt-2">
                      Trang {formatIntVi(book.pageIndex + 1)}/{formatIntVi(book.pageCount)}
                    </p>
                    <progress aria-label="Tiến độ đọc" max={book.pageCount} value={book.pageIndex + 1} />
                    <button
                      type="button"
                      className="secondary-btn mt-3"
                      onClick={() => onOpenBook(book.bookId, book.pageIndex)}
                    >
                      Đọc tiếp <ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="panel-sub">
                    Chưa mở giáo trình PDF gần đây. Chọn một cuốn trong Thư viện để bắt đầu đọc.
                  </p>
                  <button
                    type="button"
                    className="secondary-btn self-start"
                    onClick={onOpenLibrary ?? onOpenSettings}
                  >
                    Mở thư viện <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </>
              )}
            </section>
          </div>

          {!resumeFirst && sessions}

          <section
            className="chart-panel"
            data-testid="dashboard-quick-study"
            aria-label="Phiên nhanh 5 đến 10 phút"
          >
            <div className="panel-head">
              <div className="flex flex-col gap-0.5">
                <h2 className="panel-title">Phiên nhanh 5–10 phút</h2>
                <p className="panel-sub m-0">
                  {quickStudyLocked
                    ? 'Đang trong phiên Thi thử nghiêm ngặt — khóa Phiên nhanh cho đến khi nộp bài.'
                    : qbankPoolTotal === 0
                      ? 'Chưa có câu hỏi QBank. Hãy thêm bộ câu hỏi trong Cài đặt để dùng Phiên nhanh.'
                      : qbankPoolTotal < 5
                        ? `Hiện có ${formatIntVi(qbankPoolTotal)} câu khả dụng; phiên nhanh sẽ mở ${formatIntVi(qbankPoolTotal)} câu hiện có.`
                        : qbankPoolTotal < 10
                          ? `Ưu tiên câu đến hạn FSRS-5 và sai gần nhất (hiện có ${formatIntVi(qbankPoolTotal)} câu khả dụng).`
                          : '1 chạm vào thẳng bàn học chế độ Gia sư (ưu tiên câu đến hạn và sai gần nhất).'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {([5, 10] as const).map((count) => (
                  <button
                    key={count}
                    type="button"
                    data-testid={`dash-quick-study-${count}`}
                    disabled={quickStudyLocked || qbankPoolTotal === 0 || !onQuickStudy}
                    onClick={() => onQuickStudy?.(count)}
                    className="secondary-btn min-h-[48px] px-3.5 text-xs font-medium"
                  >
                    <Play size={14} aria-hidden="true" />
                    <span>
                      Phiên nhanh {count} câu (~{count} phút)
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </section>

          {(() => {
            const osce = snapshot.osce ?? null;
            const osceDueCount = osce?.dueCount ?? 0;
            const osceScheduledCount = osce?.scheduledCount ?? 0;
            const osceInProgressCount = osce?.inProgressCount ?? 0;
            const osceTarget = osce?.nextTarget ?? null;
            const hasAnyOsceActivity =
              osceDueCount > 0 || osceScheduledCount > 0 || osceInProgressCount > 0;
            const osceActionLabel =
              osceTarget?.status === 'open_run'
                ? `Tiếp tục OSCE: ${osceTarget.title}`
                : osceTarget?.status === 'due'
                  ? 'Ôn trạm OSCE đến hạn'
                  : osceTarget
                    ? `Mở trạm OSCE: ${osceTarget.title}`
                    : 'Mở danh mục OSCE';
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
            return (
              <section
                className="chart-panel"
                data-testid="dashboard-osce-card"
                aria-label="OSCE và Trạm thực hành"
              >
                <div className="panel-head">
                  <div className="flex flex-col gap-0.5">
                    <h2 className="panel-title">
                      <GitBranch size={17} aria-hidden="true" /> OSCE &amp; Trạm thực hành
                    </h2>
                    {quickStudyLocked ? (
                      <p className="panel-sub m-0">
                        Đang trong phiên Thi thử nghiêm ngặt — khóa OSCE &amp; Sổ tay cho đến khi nộp bài.
                      </p>
                    ) : !hasAnyOsceActivity ? (
                      <p className="panel-sub m-0">
                        Chưa có trạm OSCE đến hạn. Mở danh mục để xếp lịch ôn hoặc luyện tự do.
                      </p>
                    ) : (
                      <div className="stat-meta">
                        <span>{formatIntVi(osceDueCount)} trạm đến hạn</span>
                        {osceInProgressCount > 0 && (
                          <span>{formatIntVi(osceInProgressCount)} lượt đang dở</span>
                        )}
                        <span>{formatIntVi(osceScheduledCount)} trạm đã lên lịch</span>
                        {osceTarget && (
                          <span>
                            Tiếp theo: {osceTarget.title}
                            {osceTarget.scope ? ` (${osceTarget.scope})` : ''}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    data-testid="dash-cta-osce"
                    disabled={quickStudyLocked}
                    onClick={handleOsceClick}
                    className={`${osceTarget ? 'primary-btn' : 'secondary-btn'} min-h-[48px] px-3.5 text-xs font-medium`}
                  >
                    <Play size={14} aria-hidden="true" />
                    <span>{osceActionLabel}</span>
                  </button>
                </div>
              </section>
            );
          })()}

          <div
            className={
              qbankPoolTotal === 0 && snapshot.queue.flashcardTotalCount === 0
                ? 'dash-empty-analytics'
                : 'dash-analytics'
            }
          >
            <div className="hero-row">
              <section className="chart-panel" aria-label="Mức nắm vững và dự báo FSRS">
                <div className="panel-head">
                  <h2 className="panel-title">Mức nắm vững QBank</h2>
                  <span className="panel-sub">{formatIntVi(totalActive)} câu hoạt động</span>
                </div>
                <MasteryBar counts={snapshot.mastery} />
                <div className="mastery-legend">
                  {masteryLevels.map(([key, label, background]) => (
                    <span key={key} className="legend-item">
                      <span className="legend-dot" style={{ background }} /> {label}{' '}
                      {formatIntVi(snapshot.mastery[key])}
                    </span>
                  ))}
                </div>
                <FsrsForecastChart
                  buckets={snapshot.forecast7d}
                  overdueCount={snapshot.forecastOverdueCount}
                />
              </section>
              <ActivityHeatmapChart
                cells={snapshot.heatmap26w}
                currentStreakDays={snapshot.currentStreakDays}
                longestStreakDays={snapshot.longestStreakDays}
              />
            </div>

            {qbankPoolTotal > 0 && (
              <section className="chart-panel" aria-label="Ma trận năng lực theo chuyên đề">
                <div className="panel-head">
                  <h2 className="panel-title">Tiến độ theo chuyên đề</h2>
                  <button type="button" className="secondary-btn" onClick={onOpenWorkbenchDefault}>
                    Tạo đề mới <ArrowRight size={14} aria-hidden="true" />
                  </button>
                </div>
                <table className="module-matrix" aria-label="Tiến độ theo chuyên đề">
                  <thead className="module-matrix-head">
                    <tr>
                      <th scope="col">Chuyên đề</th>
                      <th scope="col">Chính xác</th>
                      <th scope="col">Đến hạn</th>
                      <th scope="col">Thành thạo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.modules.map((mod) => (
                      <tr key={mod.externalId}>
                        <th scope="row">
                          <button
                            type="button"
                            className="module-row-btn"
                            data-testid={`dash-module-${mod.externalId}`}
                            onClick={() => onOpenModule(mod.externalId)}
                          >
                            {mod.code}. {mod.name}
                            <ArrowRight size={15} aria-hidden="true" />
                          </button>
                        </th>
                        <td>
                          <span className="module-cell-label">Đúng </span>
                          {formatPercentVi(mod.accuracyPercent)} ({formatIntVi(mod.attemptsCorrect)}/
                          {formatIntVi(mod.attemptsTotal)})
                        </td>
                        <td>{formatIntVi(mod.dueSrsCount)} câu<span className="module-cell-label"> đến hạn</span></td>
                        <td>
                          <span className="module-cell-label">Thành thạo </span>
                          {formatIntVi(mod.mastered)}/{formatIntVi(mod.totalQuestions)} câu
                          <MasteryBar counts={mod} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}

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
                          (snapshot.tutorAccuracy.deltaPercent ?? 0) >= 0 ? 'var(--ok)' : 'var(--warn)',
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
                    {formatIntVi(snapshot.examScore.correct)} / {formatIntVi(snapshot.examScore.total)}{' '}
                    câu
                  </span>
                  {examDelta !== null && (
                    <span
                      style={{
                        color: (snapshot.examScore.deltaPercent ?? 0) >= 0 ? 'var(--ok)' : 'var(--warn)',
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

            <section className="chart-panel" aria-label="Xu hướng học tập">
              <AccuracyTrendChart points={snapshot.trend30d} />
            </section>
          </div>
        </>
      )}
    </div>
  );
}
