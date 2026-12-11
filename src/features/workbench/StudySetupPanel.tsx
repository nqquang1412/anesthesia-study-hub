import {
  BookmarkPlus,
  Check,
  Clock,
  Eye,
  Play,
  RefreshCw,
  Settings,
  ShieldAlert,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import {
  type QBankFilterCatalog,
  type QuestionPoolFilter,
  type StudyCreateSessionInput,
  type StudyMode,
  type StudySessionSummaryDto,
} from '../../lib/tauriApi';
import {
  BUILTIN_STUDY_PRESETS,
  loadCustomStudyPresets,
  resolvePresetModules,
  saveCustomStudyPresets,
  type StudyPreset,
  type StudyPresetCategory,
} from './studyPresets';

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

const QUESTION_LIMIT_PRESETS: readonly (number | null)[] = [5, 10, 20, 40, 60, 80, 100, null];
const EXAM_MINUTE_PRESETS: readonly number[] = [15, 30, 45, 60, 90, 120];

function formatViNumber(value: number): string {
  return value.toLocaleString('vi-VN');
}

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
  const [presetCategory, setPresetCategory] = useState<StudyPresetCategory>(() =>
    initialPreset?.mode === 'tutor' ? 'tutor' : 'exam',
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [customPresets, setCustomPresets] = useState<StudyPreset[]>(() => loadCustomStudyPresets());
  const [isSavePresetOpen, setIsSavePresetOpen] = useState<boolean>(false);
  const [savePresetName, setSavePresetName] = useState<string>('');

  const toggleModule = (externalId: string) => {
    setActivePresetId(null);
    setSelectedModules((prev) =>
      prev.includes(externalId) ? prev.filter((id) => id !== externalId) : [...prev, externalId],
    );
  };

  const toggleDifficulty = (diff: number) => {
    setActivePresetId(null);
    setSelectedDifficulties((prev) =>
      prev.includes(diff) ? prev.filter((d) => d !== diff) : [...prev, diff],
    );
  };

  const examBuiltinPresets = useMemo(
    () => BUILTIN_STUDY_PRESETS.filter((p) => p.category === 'exam'),
    [],
  );
  const tutorBuiltinPresets = useMemo(
    () => BUILTIN_STUDY_PRESETS.filter((p) => p.category === 'tutor'),
    [],
  );
  const visiblePresets =
    presetCategory === 'exam'
      ? examBuiltinPresets
      : presetCategory === 'tutor'
        ? tutorBuiltinPresets
        : customPresets;

  const applyStudyPreset = (preset: StudyPreset) => {
    setActivePresetId(preset.id);
    setMode(preset.mode);
    setPool(preset.pool);
    setSelectedModules(resolvePresetModules(preset.moduleExternalIds, catalog?.modules ?? []));
    setSelectedDifficulties([...preset.difficulties]);
    setQuestionLimit(preset.questionLimit);
    setExamMinutes(preset.examMinutes);
    setKeepCaseOrder(preset.keepCaseOrder);
    setShuffle(preset.shuffle);
    setCustomTitle(preset.name);
  };

  const handleSaveCustomPreset = (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = savePresetName.trim();
    if (!trimmedName) {
      return;
    }
    const safeMinutes = Math.max(1, Math.min(240, Math.trunc(Number.isFinite(examMinutes) ? examMinutes : 15)));
    const newId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `custom-${crypto.randomUUID()}`
        : `custom-${Date.now()}`;
    const limitBadge = questionLimit === null ? 'Tất cả' : `${questionLimit}c`;
    const newPreset: StudyPreset = {
      id: newId,
      category: 'custom',
      name: trimmedName,
      subtitle: `${mode === 'exam' ? `Exam ${safeMinutes} phút` : 'Tutor'} · ${scopeSummary}${difficultySummary} · ${limitSummary}`,
      badge: mode === 'exam' ? `${limitBadge}/${safeMinutes}p` : `${limitBadge}`,
      mode,
      pool,
      moduleExternalIds: [...selectedModules],
      difficulties: [...selectedDifficulties],
      questionLimit,
      examMinutes: safeMinutes,
      keepCaseOrder,
      shuffle,
    };
    const next = [newPreset, ...customPresets];
    setCustomPresets(next);
    saveCustomStudyPresets(next);
    setPresetCategory('custom');
    setActivePresetId(newPreset.id);
    setSavePresetName('');
    setIsSavePresetOpen(false);
  };

  const handleDeleteCustomPreset = (presetId: string) => {
    const next = customPresets.filter((p) => p.id !== presetId);
    setCustomPresets(next);
    saveCustomStudyPresets(next);
    if (activePresetId === presetId) {
      setActivePresetId(null);
    }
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
  const selectedPoolCount = catalog
    ? catalog[POOL_OPTIONS.find((opt) => opt.id === pool)?.countKey ?? 'totalQuestions']
    : 0;
  const selectedModuleQuestionCount =
    catalog && selectedModules.length > 0
      ? catalog.modules
          .filter((m) => selectedModules.includes(m.externalId))
          .reduce((sum, m) => sum + m.questionCount, 0)
      : selectedPoolCount;
  const scopeSummary =
    selectedModules.length > 0
      ? `${selectedModules.length} chuyên đề (${formatViNumber(selectedModuleQuestionCount)} câu)`
      : catalog && catalog.modules.length > 0
        ? `Tất cả ${catalog.modules.length} chuyên đề (${formatViNumber(selectedPoolCount)} câu)`
        : `${formatViNumber(selectedPoolCount)} câu`;
  const limitSummary = questionLimit === null ? 'Tất cả câu' : `${questionLimit} câu`;
  const difficultySummary =
    selectedDifficulties.length > 0
      ? ` · Độ khó ${[...selectedDifficulties].sort((a, b) => a - b).join(', ')}`
      : '';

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
    <div
      data-testid="study-setup-panel"
      className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 py-5 pb-28 md:px-7 md:py-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1
            className="m-0 text-lg font-semibold"
            style={{ color: 'var(--text-primary)' }}
          >
            Bàn học
          </h1>
          <p className="m-0 mt-0.5 text-xs" style={{ color: 'var(--text-secondary)' }}>
            Chọn nguồn câu hỏi và chuyên đề bên trái, cấu hình và bắt đầu phiên học bên phải
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenQuickPreview}
          className="secondary-btn min-h-12 md:min-h-9"
        >
          <Eye size={14} aria-hidden="true" />
          <span>Duyệt nhanh QBank</span>
        </button>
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

      {/* Study Presets Strip */}
      <section
        aria-label="Mẫu đề nhanh"
        className="flex flex-col gap-3 rounded-xl border p-4"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              Mẫu đề nhanh
            </span>
            <div className="segmented" role="tablist" aria-label="Phân loại mẫu đề">
              <button
                type="button"
                role="tab"
                aria-selected={presetCategory === 'exam'}
                onClick={() => setPresetCategory('exam')}
                className={`segmented-btn min-h-12 md:min-h-8 ${presetCategory === 'exam' ? 'is-active' : ''}`}
              >
                Đề thi Exam ({examBuiltinPresets.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={presetCategory === 'tutor'}
                onClick={() => setPresetCategory('tutor')}
                className={`segmented-btn min-h-12 md:min-h-8 ${presetCategory === 'tutor' ? 'is-active' : ''}`}
              >
                Luyện Tutor ({tutorBuiltinPresets.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={presetCategory === 'custom'}
                onClick={() => setPresetCategory('custom')}
                className={`segmented-btn min-h-12 md:min-h-8 ${presetCategory === 'custom' ? 'is-active' : ''}`}
              >
                Của tôi ({customPresets.length})
              </button>
            </div>
          </div>

          <button
            type="button"
            data-testid="save-custom-preset-btn"
            onClick={() => setIsSavePresetOpen((prev) => !prev)}
            className="ghost-btn min-h-12 md:h-8 md:min-h-8"
          >
            <BookmarkPlus size={13} aria-hidden="true" />
            <span>Lưu cấu hình hiện tại</span>
          </button>
        </div>

        {isSavePresetOpen && (
          <form
            onSubmit={handleSaveCustomPreset}
            className="flex flex-wrap items-center gap-2 rounded-lg border p-2.5"
            style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-page)' }}
          >
            <input
              type="text"
              value={savePresetName}
              onChange={(e) => setSavePresetName(e.target.value)}
              placeholder="Ví dụ: Đề Y Huế 60 câu · Độ khó 3-4..."
              aria-label="Tên mẫu đề tự lưu"
              className="field-input min-h-12 min-w-0 flex-1 sm:min-w-[220px] md:min-h-8"
            />
            <button type="submit" className="primary-btn min-h-12 px-3 text-xs md:h-8 md:min-h-8">
              Lưu mẫu
            </button>
            <button
              type="button"
              onClick={() => setIsSavePresetOpen(false)}
              className="ghost-btn min-h-12 md:h-8 md:min-h-8"
            >
              Hủy
            </button>
          </form>
        )}

        {visiblePresets.length === 0 ? (
          <p className="m-0 text-xs" style={{ color: 'var(--text-muted)' }}>
            Chưa có mẫu đề tự lưu nào. Chọn chuyên đề và thông số bên dưới rồi bấm "Lưu cấu hình hiện tại".
          </p>
        ) : (
          <div className="preset-grid">
            {visiblePresets.map((preset) => {
              const selected = activePresetId === preset.id;
              return (
                <div
                  key={preset.id}
                  className={`preset-card ${selected ? 'is-selected' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      data-testid={`study-preset-${preset.id}`}
                      aria-pressed={selected}
                      onClick={() => applyStudyPreset(preset)}
                      className="flex min-h-12 min-w-0 flex-1 flex-col items-start gap-1 text-left md:min-h-0"
                    >
                      <span
                        className="text-xs font-medium leading-snug"
                        style={{ color: 'var(--text-primary)' }}
                      >
                        {preset.name}
                      </span>
                      <span
                        className="line-clamp-2 text-[11px] leading-4"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {preset.subtitle}
                      </span>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <span
                        className="font-mono tabular-nums rounded px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: preset.mode === 'exam' ? 'var(--warn-soft)' : 'var(--accent-soft)',
                          color: preset.mode === 'exam' ? 'var(--warn)' : 'var(--accent)',
                        }}
                      >
                        {preset.badge}
                      </span>
                      {preset.category === 'custom' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteCustomPreset(preset.id)}
                          aria-label={`Xóa mẫu đề ${preset.name}`}
                          className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-md hover:bg-[var(--bg-card)] md:min-h-6 md:min-w-6"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(310px,0.95fr)]">
        {/* Left: Pool & Module Checklist */}
        <section
          aria-label="Phạm vi câu hỏi"
          className="flex flex-col gap-4 rounded-xl border p-4 md:p-5"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          {catalog && (
            <div className="flex flex-col gap-2">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Nguồn câu hỏi
              </span>
              <div className="setup-pool-strip" role="group" aria-label="Nguồn câu hỏi">
                {POOL_OPTIONS.map((opt) => {
                  const count = catalog[opt.countKey];
                  const active = pool === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setPool(opt.id)}
                      className="setup-pool-btn"
                    >
                      <span>{opt.label}</span>
                      <span
                        className="font-mono tabular-nums text-[11px]"
                        style={{ color: active ? 'var(--text-secondary)' : 'var(--text-muted)' }}
                      >
                        {formatViNumber(count)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {catalog && catalog.modules.length > 0 && (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Chuyên đề ·{' '}
                  <span className="font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {selectedModules.length > 0
                      ? `Đã chọn ${selectedModules.length} (${formatViNumber(selectedModuleQuestionCount)} câu)`
                      : `Tất cả ${catalog.modules.length} chuyên đề`}
                  </span>
                </span>
                {selectedModules.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedModules([])}
                    className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg px-2 text-xs font-medium md:min-h-8 md:min-w-0"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    Bỏ chọn ({selectedModules.length})
                  </button>
                )}
              </div>

              <div className="setup-module-grid" role="group" aria-label="Danh sách chuyên đề">
                {catalog.modules.map((mod) => {
                  const active = selectedModules.includes(mod.externalId);
                  const paddedCode = String(mod.code).padStart(2, '0');
                  return (
                    <button
                      key={mod.externalId}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleModule(mod.externalId)}
                      className="setup-module-row"
                    >
                      <span className="setup-check-box" aria-hidden="true">
                        {active ? <Check size={11} strokeWidth={2.5} /> : null}
                      </span>
                      <span className="leading-snug">
                        <span
                          className="font-mono tabular-nums mr-1.5 text-[11px]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {paddedCode}.
                        </span>
                        <span>{mod.name}</span>
                      </span>
                      <span
                        className="font-mono tabular-nums text-[11px]"
                        style={{ color: active ? 'var(--text-secondary)' : 'var(--text-muted)' }}
                      >
                        {formatViNumber(mod.questionCount)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Right: Sticky Session Launcher + Recent Sessions */}
        <div className="flex flex-col gap-4 lg:sticky lg:top-4">
          <section
            aria-label="Thiết lập phiên học mới"
            className="flex flex-col gap-4 rounded-xl border p-4 md:p-5"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
          >
            {/* Mode Switch */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Chế độ làm bài
              </span>
              <div className="setup-seg-track grid-cols-2" role="group" aria-label="Chế độ làm bài">
                <button
                  type="button"
                  aria-pressed={mode === 'tutor'}
                  onClick={() => setMode('tutor')}
                  className="setup-seg-btn"
                >
                  <span>Tutor</span>
                </button>
                <button
                  type="button"
                  aria-pressed={mode === 'exam'}
                  onClick={() => setMode('exam')}
                  className="setup-seg-btn"
                >
                  <ShieldAlert size={13} style={{ color: 'var(--warn)' }} aria-hidden="true" />
                  <span>Exam</span>
                </button>
              </div>
              <p className="m-0 text-[11px] leading-4" style={{ color: 'var(--text-muted)' }}>
                {mode === 'exam'
                  ? 'Phòng thi nghiêm ngặt, đồng hồ UTC và khóa bước ca tuần tự.'
                  : 'Chấm từng câu, giải thích chi tiết song song, Manh mối H và FSRS-5.'}
              </p>
            </div>

            {/* Question Limit */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Số lượng câu
              </span>
              <div className="setup-seg-track grid-cols-2 sm:grid-cols-4" role="group" aria-label="Số lượng câu">
                {QUESTION_LIMIT_PRESETS.map((limitVal) => {
                  const active = questionLimit === limitVal;
                  return (
                    <button
                      key={String(limitVal ?? 'all')}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setActivePresetId(null);
                        setQuestionLimit(limitVal);
                      }}
                      className="setup-seg-btn px-1.5"
                    >
                      <span className="font-mono tabular-nums">
                        {limitVal === null ? 'Tất cả' : limitVal}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Difficulty */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                  Độ khó (1–5)
                </span>
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {selectedDifficulties.length === 0
                    ? 'Để trống = tất cả'
                    : `Mức ${[...selectedDifficulties].sort((a, b) => a - b).join(', ')}`}
                </span>
              </div>
              <div className="setup-seg-track grid-cols-3 sm:grid-cols-5" role="group" aria-label="Độ khó">
                {[1, 2, 3, 4, 5].map((diff) => {
                  const active = selectedDifficulties.includes(diff);
                  return (
                    <button
                      key={diff}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleDifficulty(diff)}
                      className="setup-seg-btn px-1.5"
                    >
                      <span className="font-mono tabular-nums">{diff}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Exam Time Limit */}
            {mode === 'exam' && (
              <div
                className="flex flex-col gap-2 rounded-lg border p-3"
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
                      className="setup-pool-btn min-h-12 md:min-h-8"
                      style={
                        examMinutes === mins
                          ? {
                              backgroundColor: 'var(--bg-card)',
                              borderColor: 'var(--border-strong)',
                              color: 'var(--text-primary)',
                            }
                          : undefined
                      }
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

            {/* Case Order & Shuffle */}
            <div className="flex flex-col gap-1.5 text-xs">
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

            {/* Title + Summary + Primary Action */}
            <div
              className="flex flex-col gap-2.5 border-t pt-3"
              style={{ borderColor: 'var(--border)' }}
            >
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                aria-label="Tên phiên học (tùy chọn)"
                placeholder="Tên phiên học tùy chọn..."
                className="field-input min-h-12 md:min-h-9"
              />
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {mode === 'exam' ? 'Exam' : 'Tutor'} · {scopeSummary}
                {difficultySummary} · {limitSummary}
              </div>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleLaunch}
                className="primary-btn min-h-12 w-full md:min-h-10"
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
            className="flex flex-col gap-2.5 rounded-xl border p-4 md:p-5"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
          >
            <h2 className="m-0 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Phiên học gần đây
            </h2>

            {sessions.length === 0 ? (
              <p className="m-0 text-xs" style={{ color: 'var(--text-muted)' }}>
                Chưa có phiên Tutor hoặc Exam nào được lưu.
              </p>
            ) : (
              <div className="flex max-h-[260px] flex-col gap-2 overflow-y-auto pr-0.5">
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
    </div>
  );
}
