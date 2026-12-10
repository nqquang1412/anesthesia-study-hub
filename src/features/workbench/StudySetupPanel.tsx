import { Clock, Eye, Play, RefreshCw, Settings, ShieldAlert, Stethoscope } from 'lucide-react';
import { useState } from 'react';
import {
  type QBankFilterCatalog,
  type QuestionPoolFilter,
  type StudyCreateSessionInput,
  type StudyMode,
  type StudySessionSummaryDto,
} from '../../lib/tauriApi';

export interface StudySetupPanelProps {
  catalog: QBankFilterCatalog | null;
  sessions: readonly StudySessionSummaryDto[];
  isLoading: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  initialPreset?: Partial<StudyCreateSessionInput> | null;
  onStartSession: (input: StudyCreateSessionInput) => void;
  onResumeOrOpenSession: (session: StudySessionSummaryDto) => void;
  onOpenQuickPreview: () => void;
  onRefresh: () => void;
  onOpenSettings?: () => void;
}

const POOL_OPTIONS: readonly {
  id: QuestionPoolFilter;
  label: string;
  countKey: keyof Pick<
    QBankFilterCatalog,
    'totalQuestions' | 'unansweredCount' | 'dueSrsCount' | 'incorrectCount' | 'flaggedCount'
  >;
}[] = [
  { id: 'all', label: 'Tất cả câu hỏi', countKey: 'totalQuestions' },
  { id: 'unanswered', label: 'Chưa làm', countKey: 'unansweredCount' },
  { id: 'dueSrs', label: 'Đến hạn FSRS-5', countKey: 'dueSrsCount' },
  { id: 'incorrect', label: 'Làm sai gần nhất', countKey: 'incorrectCount' },
  { id: 'flagged', label: 'Đã gắn cờ', countKey: 'flaggedCount' },
];

const QUESTION_LIMIT_PRESETS: readonly (number | null)[] = [5, 10, 20, 40, null];
const EXAM_MINUTE_PRESETS: readonly number[] = [10, 15, 30, 60];

function formatSessionStatusLabel(session: StudySessionSummaryDto): string {
  switch (session.status) {
    case 'inProgress':
      return session.mode === 'exam' ? 'Đang thi' : 'Đang làm';
    case 'paused':
      return 'Tạm dừng';
    case 'submitted':
      return session.submissionReason === 'timeout' ? 'Hết giờ · Xem lại' : 'Đã nộp · Xem lại';
    case 'abandoned':
      return 'Đã hủy';
  }
}

export function StudySetupPanel({
  catalog,
  sessions,
  isLoading,
  isSubmitting,
  errorMessage,
  initialPreset = null,
  onStartSession,
  onResumeOrOpenSession,
  onOpenQuickPreview,
  onRefresh,
  onOpenSettings,
}: StudySetupPanelProps) {
  const [mode, setMode] = useState<StudyMode>(initialPreset?.mode ?? 'tutor');
  const [pool, setPool] = useState<QuestionPoolFilter>(initialPreset?.pool ?? 'all');
  const [selectedModules, setSelectedModules] = useState<string[]>(
    () => initialPreset?.moduleExternalIds ?? [],
  );
  const [selectedDifficulties, setSelectedDifficulties] = useState<number[]>(
    () => initialPreset?.difficulties ?? [],
  );
  const [questionLimit, setQuestionLimit] = useState<number | null>(
    initialPreset?.questionLimit ?? 10,
  );
  const [keepCaseOrder, setKeepCaseOrder] = useState<boolean>(
    initialPreset?.keepCaseOrder ?? true,
  );
  const [shuffle, setShuffle] = useState<boolean>(initialPreset?.shuffle ?? false);
  const [examMinutes, setExamMinutes] = useState<number>(() =>
    initialPreset?.timeLimitSeconds
      ? Math.max(1, Math.round(initialPreset.timeLimitSeconds / 60))
      : 15,
  );
  const [customTitle, setCustomTitle] = useState<string>(initialPreset?.title ?? '');

  const toggleModule = (externalId: string) => {
    setSelectedModules((prev) =>
      prev.includes(externalId) ? prev.filter((id) => id !== externalId) : [...prev, externalId],
    );
  };

  const toggleDifficulty = (diff: number) => {
    setSelectedDifficulties((prev) =>
      prev.includes(diff) ? prev.filter((d) => d !== diff) : [...prev, diff],
    );
  };

  const handleLaunch = () => {
    if (isSubmitting) {
      return;
    }
    const safeMinutes = Math.max(1, Math.trunc(Number.isFinite(examMinutes) ? examMinutes : 15));
    onStartSession({
      mode,
      title: customTitle.trim() || null,
      pool,
      moduleExternalIds: selectedModules,
      difficulties: selectedDifficulties,
      questionLimit,
      keepCaseOrder,
      shuffle,
      timeLimitSeconds: mode === 'exam' ? safeMinutes * 60 : null,
    });
  };

  const totalQuestions = catalog?.totalQuestions ?? 0;

  if (isLoading && !catalog) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-6 md:px-7">
        <div
          className="rounded-xl border border-dashed p-6 text-sm"
          style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
        >
          Đang tải bộ lọc QBank và danh sách phiên học...
        </div>
      </div>
    );
  }

  if (!isLoading && catalog && totalQuestions === 0 && sessions.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-6 md:px-7">
        <section
          className="flex flex-col items-start gap-3 rounded-xl border p-6"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-2 text-base font-semibold">
            <Stethoscope size={18} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            <span>Chưa có dữ liệu câu hỏi QBank</span>
          </div>
          <p className="m-0 text-sm" style={{ color: 'var(--text-secondary)' }}>
            {errorMessage ??
              'Nhập gói GMHS v1 (.zip) trong Cài đặt để tạo phiên Tutor/Exam, mở Clinical Desk, Bedside Vitals và liên kết FSRS-5.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onRefresh}
              className="secondary-btn min-h-12 md:min-h-9"
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Tải lại</span>
            </button>
            <button
              type="button"
              onClick={onOpenQuickPreview}
              className="ghost-btn min-h-12 md:min-h-9"
            >
              <Eye size={14} aria-hidden="true" />
              <span>Duyệt nhanh QBank</span>
            </button>
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="primary-btn min-h-12 md:min-h-9"
              >
                <Settings size={14} aria-hidden="true" />
                <span>Mở Cài đặt nhập GMHS</span>
              </button>
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-5 pb-24 md:px-7 md:py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            className="m-0 text-lg font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            Bàn học Lâm sàng & Phòng thi
          </h1>
          <p className="m-0 mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
            Chọn chế độ Tutor (kèm giải thích, manh mối H, Split PDF) hoặc Exam nghiêm ngặt theo đồng hồ UTC
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            className="ghost-btn min-h-12 md:min-h-9"
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Làm mới</span>
          </button>
          <button
            type="button"
            onClick={onOpenQuickPreview}
            className="secondary-btn min-h-12 md:min-h-9"
          >
            <Eye size={14} aria-hidden="true" />
            <span>Duyệt nhanh QBank</span>
          </button>
        </div>
      </div>

      {errorMessage && (
        <div
          className="rounded-xl border px-4 py-3 text-xs"
          style={{
            borderColor: 'var(--danger)',
            backgroundColor: 'var(--danger-soft)',
            color: 'var(--danger)',
          }}
        >
          {errorMessage}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.85fr)]">
        {/* Session Configuration Card */}
        <section
          aria-label="Thiết lập phiên học mới"
          className="flex flex-col gap-4 rounded-xl border p-4 md:p-5"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          {/* Mode Switch */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Chế độ làm bài
            </span>
            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={mode === 'tutor'}
                onClick={() => setMode('tutor')}
                className="flex min-h-12 flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors"
                style={{
                  background: mode === 'tutor' ? 'var(--active-pill-bg)' : 'var(--bg-page)',
                  borderColor: mode === 'tutor' ? 'var(--accent)' : 'var(--border)',
                  boxShadow: mode === 'tutor' ? 'var(--active-pill-shadow)' : undefined,
                }}
              >
                <span className="text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                  Tutor
                </span>
                <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Chấm từng câu, mở Manh mối H, Split PDF và chỉnh FSRS-5
                </span>
              </button>

              <button
                type="button"
                aria-pressed={mode === 'exam'}
                onClick={() => setMode('exam')}
                className="flex min-h-12 flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors"
                style={{
                  background: mode === 'exam' ? 'var(--active-pill-bg)' : 'var(--bg-page)',
                  borderColor: mode === 'exam' ? 'var(--accent)' : 'var(--border)',
                  boxShadow: mode === 'exam' ? 'var(--active-pill-shadow)' : undefined,
                }}
              >
                <span className="inline-flex items-center gap-1.5 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
                  <ShieldAlert size={14} style={{ color: 'var(--warn)' }} aria-hidden="true" />
                  <span>Exam</span>
                </span>
                <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                  Phòng thi nghiêm ngặt, đồng hồ UTC, khóa bước ca tuần tự
                </span>
              </button>
            </div>
          </div>

          {/* Pool Filter */}
          {catalog && (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Nguồn câu hỏi
              </span>
              <div className="flex flex-wrap gap-2">
                {POOL_OPTIONS.map((opt) => {
                  const count = catalog[opt.countKey];
                  const active = pool === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPool(opt.id)}
                      className={`ghost-btn min-h-12 md:min-h-9 ${active ? 'is-active' : ''}`}
                    >
                      <span>{opt.label}</span>
                      <span className="font-mono tabular-nums text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Modules */}
          {catalog && catalog.modules.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Chuyên đề (để trống để chọn tất cả)
                </span>
                {selectedModules.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedModules([])}
                    className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg px-2 text-xs font-medium md:min-h-8 md:min-w-0"
                    style={{ color: 'var(--accent)' }}
                  >
                    Bỏ chọn ({selectedModules.length})
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {catalog.modules.map((mod) => {
                  const active = selectedModules.includes(mod.externalId);
                  return (
                    <button
                      key={mod.externalId}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleModule(mod.externalId)}
                      className={`ghost-btn min-h-12 md:min-h-9 ${active ? 'is-active' : ''}`}
                    >
                      <span>{mod.name}</span>
                      <span className="font-mono tabular-nums text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {mod.questionCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Difficulty & Question Limit */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Độ khó (1–5)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {[1, 2, 3, 4, 5].map((diff) => {
                  const active = selectedDifficulties.includes(diff);
                  return (
                    <button
                      key={diff}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleDifficulty(diff)}
                      className={`ghost-btn min-h-12 min-w-12 md:min-h-9 md:min-w-9 ${active ? 'is-active' : ''}`}
                    >
                      <span className="font-mono tabular-nums">{diff}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Số lượng câu
              </span>
              <div className="flex flex-wrap gap-1.5">
                {QUESTION_LIMIT_PRESETS.map((limitVal) => {
                  const active = questionLimit === limitVal;
                  return (
                    <button
                      key={String(limitVal ?? 'all')}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setQuestionLimit(limitVal)}
                      className={`ghost-btn min-h-12 min-w-12 md:min-h-9 md:min-w-0 ${active ? 'is-active' : ''}`}
                    >
                      <span className="font-mono tabular-nums">
                        {limitVal === null ? 'Tất cả' : limitVal}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Exam Time Limit */}
          {mode === 'exam' && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-page)' }}
            >
              <div className="flex items-center gap-2 text-xs">
                <Clock size={14} style={{ color: 'var(--warn)' }} aria-hidden="true" />
                <span style={{ color: 'var(--text-primary)' }}>Thời lượng bài thi (phút)</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {EXAM_MINUTE_PRESETS.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    aria-pressed={examMinutes === mins}
                    onClick={() => setExamMinutes(mins)}
                    className={`ghost-btn min-h-12 min-w-12 md:h-8 md:min-h-8 md:min-w-0 ${examMinutes === mins ? 'is-active' : ''}`}
                  >
                    <span className="font-mono tabular-nums">{mins}p</span>
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={examMinutes}
                  onChange={(e) => setExamMinutes(Math.max(1, Number.parseInt(e.target.value, 10) || 1))}
                  aria-label="Số phút làm bài Exam"
                  className="field-input font-mono tabular-nums min-h-12 w-20 text-center md:min-h-8"
                />
              </div>
            </div>
          )}

          {/* Case Order, Shuffle & Optional Title */}
          <div className="flex flex-wrap items-center gap-2 text-xs md:gap-4">
            <label className="inline-flex min-h-12 min-w-12 cursor-pointer items-center gap-2 rounded-lg px-1 md:min-h-8 md:min-w-0 md:px-0">
              <input
                type="checkbox"
                checked={keepCaseOrder}
                onChange={(e) => setKeepCaseOrder(e.target.checked)}
                className="h-5 w-5 md:h-4 md:w-4"
              />
              <span style={{ color: 'var(--text-secondary)' }}>
                Giữ liền mạch ca lâm sàng tuần tự
              </span>
            </label>

            <label className="inline-flex min-h-12 min-w-12 cursor-pointer items-center gap-2 rounded-lg px-1 md:min-h-8 md:min-w-0 md:px-0">
              <input
                type="checkbox"
                checked={shuffle}
                onChange={(e) => setShuffle(e.target.checked)}
                className="h-5 w-5 md:h-4 md:w-4"
              />
              <span style={{ color: 'var(--text-secondary)' }}>Trộn thứ tự</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3" style={{ borderColor: 'var(--border)' }}>
            <input
              type="text"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              aria-label="Tên phiên học (tùy chọn)"
              placeholder="Tên phiên học tùy chọn..."
              className="field-input min-h-12 min-w-[200px] flex-1 md:min-h-9"
            />
            <button
              type="button"
              disabled={isSubmitting}
              onClick={handleLaunch}
              className="primary-btn min-h-12 px-4 md:min-h-9"
            >
              <Play size={14} aria-hidden="true" />
              <span>
                {isSubmitting
                  ? 'Đang khởi tạo...'
                  : mode === 'exam'
                    ? 'Bắt đầu bài thi Exam'
                    : 'Bắt đầu phiên Tutor'}
              </span>
            </button>
          </div>
        </section>

        {/* Recent Sessions Column */}
        <section
          aria-label="Các phiên học gần đây"
          className="flex flex-col gap-3 rounded-xl border p-4 md:p-5"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <h2 className="m-0 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Phiên học gần đây
          </h2>

          {sessions.length === 0 ? (
            <div
              className="rounded-lg border border-dashed p-4 text-xs"
              style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
            >
              Chưa có phiên Tutor hoặc Exam nào được lưu.
            </div>
          ) : (
            <div className="flex max-h-[420px] flex-col gap-2 overflow-y-auto pr-0.5">
              {sessions.map((sess) => (
                <article
                  key={sess.id}
                  className="flex flex-col gap-2 rounded-lg border p-3"
                  style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-page)' }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                        {sess.title}
                      </div>
                      <div className="font-mono tabular-nums mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {sess.mode === 'exam' ? 'Exam' : 'Tutor'} · {formatSessionStatusLabel(sess)}
                      </div>
                    </div>
                    {sess.scorePercent !== null && (
                      <span
                        className="font-mono tabular-nums rounded px-1.5 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          color: 'var(--accent)',
                        }}
                      >
                        {Math.round(sess.scorePercent)}%
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                      {sess.answeredCount} / {sess.totalItems} câu
                    </span>
                    <button
                      type="button"
                      onClick={() => onResumeOrOpenSession(sess)}
                      className="secondary-btn min-h-12 px-3 text-xs md:h-8 md:min-h-8"
                    >
                      {sess.status === 'paused'
                        ? 'Tiếp tục'
                        : sess.status === 'submitted'
                          ? 'Xem lại'
                          : 'Mở phiên'}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
