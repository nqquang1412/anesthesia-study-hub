import {
  BookmarkPlus,
  ListFilter,
  Check,
  Clock,
  Eye,
  Play,
  RefreshCw,
  Settings,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import { useMatchingCount } from './useMatchingCount';
import { useWindowsPrefs } from '../../lib/uiPrefs';
import './studySetup.css';
import { type FormEvent, useCallback, useId, useMemo, useRef, useState } from 'react';
import {
  type QBankFilterCatalog,
  type QuestionPoolFilter,
  type StudyCreateSessionInput,
  type StudyMode,
  type StudySessionSummaryDto,
} from '../../lib/tauriApi';
import {
  BUILTIN_STUDY_PRESETS,
  createQuickStudyInput,
  presetParameters,
  studyModeLabel,
  loadCustomStudyPresets,
  resolvePresetModules,
  saveCustomStudyPresets,
  type StudyPreset,
} from './studyPresets';

export interface StudySetupPanelProps {
  catalog: QBankFilterCatalog | null;
  sessions: readonly StudySessionSummaryDto[];
  isLoading: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  initialPreset?: Partial<StudyCreateSessionInput> | null;
  practice: StudySessionSummaryDto | null;
  onStartSession: (input: StudyCreateSessionInput, practiceOnly: boolean) => void;
  onResumeOrOpenSession: (session: StudySessionSummaryDto) => void;
  onOpenQuickPreview: () => void;
  onRefresh: () => void;
  onClearError: () => void;
  onOpenSettings?: () => void;
}

const POOL_OPTIONS: readonly {
  id: QuestionPoolFilter;
  label: string;
  countKey: keyof Pick<
    QBankFilterCatalog,
    'totalQuestions' | 'unansweredCount' | 'dueSrsCount' | 'incorrectCount' | 'flaggedCount' | 'masteredCount'
  >;
}[] = [
  { id: 'all', label: 'Tất cả câu hỏi', countKey: 'totalQuestions' },
  { id: 'unanswered', label: 'Chưa làm', countKey: 'unansweredCount' },
  { id: 'dueSrs', label: 'Đến hạn FSRS-5', countKey: 'dueSrsCount' },
  { id: 'incorrect', label: 'Làm sai gần nhất', countKey: 'incorrectCount' },
  { id: 'flagged', label: 'Đã gắn cờ', countKey: 'flaggedCount' },
  { id: 'mastered', label: 'Đã thành thạo', countKey: 'masteredCount' },
];

const QUESTION_LIMIT_PRESETS = [5, 10, 20, 40, 60, 80, 100, null];
const EXAM_MINUTE_PRESETS: readonly number[] = [15, 30, 45, 60, 90, 120];

function formatViNumber(value: number): string {
  return value.toLocaleString('vi-VN');
}

function PresetChoice({ preset, catalog, loading, selectedMatch, onApply }: {
  preset: StudyPreset;
  catalog: QBankFilterCatalog;
  loading: boolean;
  selectedMatch?: ReturnType<typeof useMatchingCount>;
  onApply: (preset: StudyPreset) => void;
}) {
  const custom = preset.category === 'custom';
  // Dùng đúng giao chuyên đề sẽ áp dụng, kể cả khi QBank chỉ có một phần của mẫu.
  const resolved = useMemo(() => ({
    ...preset,
    moduleExternalIds: custom ? preset.moduleExternalIds : resolvePresetModules(preset.moduleExternalIds, catalog.modules),
    lessonExternalIds: preset.lessonExternalIds ?? [],
  }), [preset, custom, catalog.modules]);
  const { pool, moduleExternalIds, lessonExternalIds, difficulties } = resolved;
  // Khi đã chọn mẫu, dùng chung kết quả với tóm tắt, kể cả sau khi thử đếm lại.
  const preview = useMatchingCount(
    catalog, pool, moduleExternalIds, lessonExternalIds, difficulties, loading || !!selectedMatch, null,
  );
  const matching = selectedMatch ?? preview;
  const option = POOL_OPTIONS.find((item) => item.id === pool)!;
  // Với bản cũ, chỉ số toàn nhóm là chính xác khi không có bộ lọc bổ sung.
  const wholePool = !moduleExternalIds.length && !lessonExternalIds.length && !difficulties.length;
  const count = matching.supported ? matching.count : wholePool ? catalog[option.countKey] ?? null : null;
  return (
    <button
      type="button"
      className="preset-choice"
      data-testid={`study-preset-${preset.id}`}
      aria-pressed={!!selectedMatch}
      onClick={() => onApply(resolved)}
    >
      <strong className={custom ? 'pr-10 wrap-anywhere' : undefined}>{preset.name}</strong>
      <span className="panel-sub">
        {custom ? presetParameters(resolved, option.label) : preset.subtitle}
        {moduleExternalIds.length < preset.moduleExternalIds.length && (
          moduleExternalIds.length ? ' · Chỉ dùng chuyên đề hiện có' : ' · Áp dụng cho tất cả chuyên đề'
        )}
      </span>
      <span className="mt-auto text-sm font-medium tabular-nums">
        {loading || count === undefined ? 'Đang đếm…'
          : count === null ? 'Chưa đếm được' : `Khớp ${formatViNumber(count)} câu`}
      </span>
    </button>
  );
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
  practice,
  onStartSession,
  onResumeOrOpenSession,
  onOpenQuickPreview,
  onRefresh,
  onClearError,
  onOpenSettings,
}: StudySetupPanelProps) {
  const [practiceOnly, setPracticeOnly] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const filterSwitch = useRef<HTMLButtonElement>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const summaryId = useId();
  const attachSummary = useCallback((panel: HTMLElement | null) => {
    summaryRef.current = panel;
    const stage = panel?.closest('.main-stage');
    if (!panel || !stage || typeof ResizeObserver !== 'function') return;
    // Chỉ ghim khi cả phần tóm tắt và nút bắt đầu còn vừa vùng cuộn.
    const observer = new ResizeObserver(() => {
      panel.toggleAttribute('data-fits', panel.offsetHeight + 32 <= stage.clientHeight);
    });
    observer.observe(panel);
    observer.observe(stage);
    return () => { observer.disconnect(); summaryRef.current = null; };
  }, []);
  const [mode, setMode] = useState<StudyMode>(initialPreset?.mode ?? 'tutor');
  const [pool, setPool] = useState<QuestionPoolFilter>(initialPreset?.pool ?? 'all');
  const [selectedModules, setSelectedModules] = useState<string[]>(
    () => initialPreset?.moduleExternalIds ?? [],
  );
  const [selectedLessons, setSelectedLessons] = useState<string[]>(() => initialPreset?.lessonExternalIds ?? []);
  const [selectedDifficulties, setSelectedDifficulties] = useState<number[]>(
    () => initialPreset?.difficulties ?? [],
  );
  // null có nghĩa là lấy toàn bộ, chuỗi trống là ô số đang được chỉnh sửa.
  const [limitText, setLimitText] = useState<string | null>(() =>
    initialPreset?.questionLimit === null ? null : String(initialPreset?.questionLimit ?? 10),
  );
  const questionLimit = limitText === null ? null : Number(limitText);
  const invalidLimit =
    questionLimit !== null &&
    (!Number.isInteger(questionLimit) || questionLimit < 1 || questionLimit > 0xffff_ffff);
  const [keepCaseOrder, setKeepCaseOrder] = useState<boolean>(initialPreset?.keepCaseOrder ?? true);
  const [shuffle, setShuffle] = useState<boolean>(initialPreset?.shuffle ?? false);
  const [minutesText, setMinutesText] = useState(() =>
    String(
      initialPreset?.timeLimitSeconds
        ? Math.max(1, Math.round(initialPreset.timeLimitSeconds / 60))
        : 15,
    ),
  );
  const examMinutes = Number(minutesText);
  const invalidMinutes = !Number.isInteger(examMinutes) || examMinutes < 1 || examMinutes > 240;
  const matching = useMatchingCount(catalog, pool, selectedModules, selectedLessons, selectedDifficulties, isLoading, errorMessage);
  const availableLessons = (catalog?.modules ?? [])
    .filter((m) => !selectedModules.length || selectedModules.includes(m.externalId))
    .flatMap((m) => m.lessons);
  const unavailable = selectedLessons.filter((id) => !availableLessons.some((l) => l.externalId === id));
  const unsupported = !matching.supported && (pool === 'mastered' || selectedLessons.length > 0);
  const practiceBusy = !!practice && (practiceOnly || mode === 'exam' ||
    (practice.mode === 'exam' && practice.status === 'inProgress'));
  const activeExamLocked =
    (practice?.mode === 'exam' && practice.status === 'inProgress') ||
    sessions.some((s) => s.mode === 'exam' && s.status === 'inProgress');
  const invalid = practiceBusy || unsupported || unavailable.length > 0 || invalidLimit || (mode === 'exam' && invalidMinutes);
  const [customTitle, setCustomTitle] = useState<string>(initialPreset?.title ?? '');
  const [showCustom, setShowCustom] = useState(false);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const windows = useWindowsPrefs();
  const [localPresets, setLocalPresets] = useState<StudyPreset[]>(() => windows ? [] : loadCustomStudyPresets());
  const customPresets = windows?.customStudyPresets ?? localPresets;
  const [isSavePresetOpen, setIsSavePresetOpen] = useState<boolean>(false);
  const [savePresetName, setSavePresetName] = useState<string>('');

  const [storageError, setStorageError] = useState(false);

  const updatePresets = (next: StudyPreset[]) => {
    if (windows) {
      void windows.save({ customStudyPresets: next });
      return;
    }
    setLocalPresets(next);
    setStorageError(!saveCustomStudyPresets(next));
  };

  const markEdited = () => {
    // Bỏ tên tự sinh khi tham số đã khác mẫu, giữ nguyên tên người học tự nhập.
    if (BUILTIN_STUDY_PRESETS.some((p) => p.id === activePresetId && p.name === customTitle)) {
      setCustomTitle('');
    }
    setActivePresetId(null);
    if (errorMessage) onClearError();
  };

  const toggleModule = (externalId: string) => {
    markEdited();
    setSelectedModules((prev) =>
      prev.includes(externalId) ? prev.filter((id) => id !== externalId) : [...prev, externalId],
    );
  };

  const toggleDifficulty = (diff: number) => {
    markEdited();
    setSelectedDifficulties((prev) =>
      prev.includes(diff) ? prev.filter((d) => d !== diff) : [...prev, diff],
    );
  };

  const visiblePresets = showCustom ? customPresets : BUILTIN_STUDY_PRESETS.filter((p) => p.mode === mode);

  const applyStudyPreset = (preset: StudyPreset) => {
    onClearError();
    setActivePresetId(preset.id);
    setMode(preset.mode);
    setPool(preset.pool);
    setSelectedModules([...preset.moduleExternalIds]);
    setSelectedLessons([...(preset.lessonExternalIds ?? [])]);
    setSelectedDifficulties([...preset.difficulties]);
    setLimitText(preset.questionLimit === null ? null : String(preset.questionLimit));
    setMinutesText(String(preset.examMinutes));
    setKeepCaseOrder(preset.keepCaseOrder);
    setShuffle(preset.shuffle);
    setCustomTitle(preset.name);
  };

  const handleSaveCustomPreset = (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = savePresetName.trim();
    if (!trimmedName || invalid) {
      return;
    }
    const safeMinutes = invalidMinutes ? 15 : examMinutes;
    const newId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `custom-${crypto.randomUUID()}`
        : `custom-${Date.now()}`;
    const limitBadge = questionLimit === null ? 'Tất cả' : `${questionLimit}c`;
    const newPreset: StudyPreset = {
      id: newId,
      category: 'custom',
      name: trimmedName,
      subtitle: `${mode === 'exam' ? `Thi thử ${safeMinutes} phút` : 'Gia sư'} · ${scopeSummary}${difficultySummary} · ${limitSummary}`,
      badge: mode === 'exam' ? `${limitBadge}/${safeMinutes}p` : `${limitBadge}`,
      mode,
      pool,
      moduleExternalIds: [...selectedModules],
      lessonExternalIds: [...selectedLessons],
      difficulties: [...selectedDifficulties],
      questionLimit,
      examMinutes: safeMinutes,
      keepCaseOrder,
      shuffle,
    };
    const next = [newPreset, ...customPresets];
    updatePresets(next);
    setShowCustom(true);
    setActivePresetId(newPreset.id);
    setSavePresetName('');
    setIsSavePresetOpen(false);
  };

  const handleDeleteCustomPreset = (presetId: string) => {
    const next = customPresets.filter((p) => p.id !== presetId);
    updatePresets(next);
    if (activePresetId === presetId) {
      setActivePresetId(null);
    }
  };

  const handleLaunch = () => {
    if (isSubmitting || isLoading || invalid || !available) {
      return;
    }
    onStartSession({
      mode,
      title: customTitle.trim() || null,
      pool,
      moduleExternalIds: selectedModules,
      lessonExternalIds: selectedLessons,
      difficulties: selectedDifficulties,
      questionLimit,
      keepCaseOrder,
      shuffle,
      timeLimitSeconds: mode === 'exam' ? examMinutes * 60 : null,
    }, practiceOnly);
  };

  const totalQuestions = catalog?.totalQuestions ?? 0;
  const selectedPool = POOL_OPTIONS.find((opt) => opt.id === pool)!;
  const selectedPoolCount = catalog?.[selectedPool.countKey] ?? 0;
  const moduleTotal =
    catalog && selectedModules.length > 0
      ? catalog.modules
          .filter((m) => selectedModules.includes(m.externalId))
          .reduce((sum, m) => sum + m.questionCount, 0)
      : totalQuestions;
  // Bản cũ chỉ có giới hạn trên của giao các bộ lọc.
  const available = matching.supported ? matching.count : Math.min(selectedPoolCount, moduleTotal);
  const expected = !invalidLimit && typeof available === 'number'
    ? Math.min(questionLimit ?? available, available)
    : null;
  const duration = mode === 'tutor' ? 'Không giới hạn thời gian'
    : invalidMinutes ? 'Chưa chọn thời lượng' : `${examMinutes} phút`;
  const scopeSummary =
    selectedModules.length > 0
      ? `${selectedModules.length} chuyên đề`
      : `Tất cả ${catalog?.modules.length ?? 0} chuyên đề`;
  const limitSummary = invalidLimit
    ? 'Chưa chọn số câu'
    : questionLimit !== null
      ? `${formatViNumber(questionLimit)} câu`
      : pool === 'dueSrs'
        ? 'Tất cả câu đến hạn'
        : 'Tất cả câu phù hợp';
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

  if (!catalog) {
    return (
      <div className="mx-auto max-w-4xl p-5">
        <p role="alert" className="mb-3 text-sm">
          Không tải được bộ lọc và phiên học. {errorMessage}
        </p>
        <button type="button" className="secondary-btn" onClick={onRefresh}>
          Tải lại
        </button>
      </div>
    );
  }

  if (totalQuestions === 0 && sessions.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-6 md:px-7">
        <section
          className="bg-[var(--bg-card)] flex flex-col items-start gap-3 rounded-xl border p-6"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-2 text-base font-semibold">
            <Stethoscope size={18} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            <span>Thêm bộ câu hỏi đầu tiên</span>
          </div>
          <p className="m-0 text-sm" style={{ color: 'var(--text-secondary)' }}>
            {errorMessage ??
              'Chọn bộ câu hỏi gây mê hồi sức định dạng .zip để bắt đầu luyện tập hoặc thi thử'}
          </p>
          <div className="flex flex-wrap gap-2">
            {errorMessage && (
              <button type="button" onClick={onRefresh} className="secondary-btn min-h-12 md:min-h-9">
                <RefreshCw size={14} aria-hidden="true" />
                <span>Tải lại</span>
              </button>
            )}
            {onOpenSettings && (
              <button type="button" onClick={onOpenSettings} className="primary-btn min-h-12 md:min-h-9">
                <Settings size={14} aria-hidden="true" />
                <span>Thêm bộ câu hỏi (.zip)</span>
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
      className="study-setup mx-auto w-full max-w-[1240px] px-4 py-5 pb-28 md:px-7 md:pb-8"
    >
      {practice && (
        <div className="practice-notice mb-4">
          <span>Luyện nháp · {practice.title} · {practice.answeredCount}/{practice.totalItems} câu</span>
          <button className="secondary-btn" type="button" disabled={isLoading}
            onClick={() => onResumeOrOpenSession(practice)}>
            {practice.status === 'submitted' ? 'Xem lại bản nháp' : 'Tiếp tục luyện nháp'}
          </button>
        </div>
      )}
      <div className="panel-head mb-4">
        <h1 className="dash-title">Thiết lập phiên học</h1>
        <button
          type="button"
          className="secondary-btn"
          onClick={onOpenQuickPreview}
          disabled={isLoading || (practice?.mode === 'exam' && practice.status === 'inProgress')}
        >
          <Eye size={15} aria-hidden="true" /> Duyệt nhanh QBank
        </button>
      </div>

      <section
        data-testid="setup-quick-study"
        aria-label="Phiên nhanh 5 đến 10 phút"
        className="mb-4 flex flex-col gap-2 rounded-xl border p-3.5"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-col gap-0.5">
            <h2 className="m-0 text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Phiên nhanh 5–10 phút
            </h2>
            <p className="m-0 text-xs" style={{ color: 'var(--text-secondary)' }}>
              {activeExamLocked
                ? 'Đang có bài thi thử chưa nộp — khóa Phiên nhanh cho đến khi nộp bài.'
                : totalQuestions === 0
                  ? 'Chưa có câu hỏi khả dụng để tạo phiên nhanh.'
                  : totalQuestions < 10
                    ? `Ưu tiên câu đến hạn FSRS-5 và câu sai gần nhất (hiện có ${formatViNumber(totalQuestions)} câu khả dụng).`
                    : 'Ưu tiên câu đến hạn FSRS-5 và câu sai gần nhất. Chấm từng câu.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {([5, 10] as const).map((count) => (
              <button
                key={count}
                type="button"
                data-testid={`setup-quick-study-${count}`}
                disabled={isLoading || isSubmitting || activeExamLocked || totalQuestions === 0}
                onClick={() => onStartSession(createQuickStudyInput(count), false)}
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

      <div className="setup-layout">
        <section className="setup-filters bg-[var(--bg-card)]" aria-label="Mẫu đề và bộ lọc">
          <div className="setup-switch" role="group" aria-label="Cách chọn câu hỏi">
            <button type="button" aria-pressed={!showFilters} aria-controls={`${summaryId}-presets`}
              onClick={() => setShowFilters(false)}>
              Mẫu đề
            </button>
            <button ref={filterSwitch} type="button" aria-pressed={showFilters} aria-controls={`${summaryId}-filters`}
              onClick={() => setShowFilters(true)}>
              <ListFilter size={16} aria-hidden="true" /> Bộ lọc
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Phân loại mẫu đề">
            <div className="setup-seg-track min-w-[min(100%,11rem)] flex-1 grid-cols-2" role="radiogroup" aria-label="Chế độ làm bài">
              {(['tutor', 'exam'] as const).map((value) => (
                <label key={value} className="setup-seg-btn setup-mode">
                  <input
                    type="radio"
                    name="study-mode"
                    value={value}
                    checked={mode === value}
                    onChange={() => {
                      markEdited();
                      setMode(value);
                      setShowCustom(false);
                    }}
                  />
                  {studyModeLabel(value)}
                </label>
              ))}
            </div>
            {!showFilters && (
              <button
                type="button"
                className={`ghost-btn min-h-12 ${showCustom ? 'is-active' : ''}`}
                aria-pressed={showCustom}
                aria-controls={`${summaryId}-presets`}
                onClick={() => setShowCustom((current) => !current)}
              >
                Của tôi ({customPresets.length})
              </button>
            )}
          </div>
          <button
            type="button"
            className="secondary-btn setup-jump"
            onClick={() => {
              summaryRef.current?.focus({ preventScroll: true });
              summaryRef.current?.scrollIntoView({ block: 'start' });
            }}
          >
            Xem tóm tắt · {limitSummary}
          </button>
          <div className="setup-page" hidden={showFilters} id={`${summaryId}-presets`}>
            <div className="panel-head">
              <h2 className="panel-title">{showCustom ? 'Mẫu đã lưu' : 'Mẫu đề nhanh'}</h2>
              <button
                type="button"
                data-testid="save-custom-preset-btn"
                className="ghost-btn"
                aria-expanded={isSavePresetOpen}
                onClick={() => setIsSavePresetOpen((open) => !open)}
              >
                <BookmarkPlus size={14} /> Lưu cấu hình hiện tại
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
                  placeholder="Ôn sáng · 20 câu"
                  aria-label="Tên mẫu đề tự lưu"
                  className="field-input min-h-12 min-w-0 flex-1 sm:min-w-[220px] md:min-w-0 lg:min-w-[220px] md:min-h-8"
                />
                <button
                  type="submit"
                  disabled={invalid || !savePresetName.trim()}
                  className="primary-btn min-h-12 px-3 text-xs md:h-8 md:min-h-8"
                >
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

            {storageError && (
              <p role="alert">Không ghi được vào bộ nhớ. Thay đổi mẫu chỉ có hiệu lực trong phiên này.</p>
            )}
            {!showFilters && (visiblePresets.length === 0 ? (
              <p className="panel-sub">Chưa có mẫu riêng. Chọn bộ lọc rồi bấm “Lưu cấu hình hiện tại”.</p>
            ) : (
              <div className="preset-grid">
                {visiblePresets.map((preset) => (
                  <div key={preset.id} className="preset-card">
                    <PresetChoice
                      preset={preset}
                      catalog={catalog}
                      loading={isLoading}
                      selectedMatch={activePresetId === preset.id ? matching : undefined}
                      onApply={applyStudyPreset}
                    />
                    {preset.category === 'custom' && (
                      <button
                        type="button"
                        className="preset-delete"
                        onClick={() => handleDeleteCustomPreset(preset.id)}
                        aria-label={`Xóa mẫu đề ${preset.name}`}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="setup-page" hidden={!showFilters} id={`${summaryId}-filters`}>
            <div className="setup-part">
              <div className="panel-head">
                <h2 className="panel-title">Bộ lọc câu hỏi</h2>
                {!unsupported && !unavailable.length && typeof available === 'number' && (
                  <span className="panel-sub">{matching.supported ? 'Khớp' : 'Tối đa'} {formatViNumber(available)} câu</span>
                )}
              </div>
              {catalog.modules.length > 0 && (
                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                      Chuyên đề ·{' '}
                      <span className="font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {selectedModules.length > 0
                          ? `Đã chọn ${selectedModules.length} (${formatViNumber(moduleTotal)} câu)`
                          : `Tất cả ${catalog.modules.length} chuyên đề`}
                      </span>
                    </span>
                    {selectedModules.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          markEdited();
                          setSelectedModules([]);
                        }}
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
            </div>
            <div className="setup-part">
              {matching.supported && (
                <details className="setup-lessons">
                  <summary>Chọn bài · {selectedLessons.length || 'Tất cả'}</summary>
                  {selectedLessons.length > 0 && <button className="ghost-btn" type="button" onClick={() => {
                    markEdited();
                    setSelectedLessons([]);
                  }}>Bỏ chọn bài</button>}
                  <div className="setup-module-grid" role="group" aria-label="Danh sách bài">
                    {availableLessons.map((lesson) => (
                      <button type="button" className="setup-module-row" key={lesson.moduleExternalId + '/' + lesson.externalId}
                        aria-pressed={selectedLessons.includes(lesson.externalId)} onClick={() => {
                          markEdited();
                          setSelectedLessons((ids) => ids.includes(lesson.externalId)
                            ? ids.filter((id) => id !== lesson.externalId) : [...ids, lesson.externalId]);
                        }}>
                        <span className="setup-check-box" aria-hidden="true">
                          {selectedLessons.includes(lesson.externalId) && <Check size={11} strokeWidth={2.5} />}
                        </span>
                        <span className="leading-snug">{lesson.name}</span>
                        <span className="font-mono tabular-nums">{formatViNumber(lesson.questionCount)}</span>
                      </button>
                    ))}
                  </div>
                </details>
              )}
              {unavailable.length > 0 && (
                <p role="alert">
                  Bài ngoài phạm vi đã chọn · {unavailable.map((id) =>
                    catalog.modules.flatMap((m) => m.lessons).find((l) => l.externalId === id)?.name ?? id
                  ).join(', ')}. Hãy bỏ chọn bài hoặc đổi chuyên đề.
                </p>
              )}
              <h3>Số lượng câu</h3>
              <div
                className="setup-seg-track grid-cols-2 sm:grid-cols-4"
                role="group"
                aria-label="Số lượng câu"
              >
                {QUESTION_LIMIT_PRESETS.map((limit) => (
                  <button
                    type="button"
                    key={limit ?? 'all'}
                    className="setup-seg-btn"
                    aria-pressed={questionLimit === limit}
                    onClick={() => {
                      markEdited();
                      setLimitText(limit === null ? null : String(limit));
                    }}
                  >
                    {limit ?? 'Tất cả'}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex max-w-full min-w-0 flex-wrap items-center gap-2">
                  Tùy chỉnh
                  <input
                    className="field-input w-28 max-w-full"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={4294967295}
                    aria-label="Số câu tùy chỉnh"
                    aria-invalid={invalidLimit}
                    placeholder="Số câu"
                    value={limitText ?? ''}
                    onChange={(e) => {
                      markEdited();
                      setLimitText(e.target.value);
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="secondary-btn setup-due-all"
                  aria-pressed={pool === 'dueSrs' && questionLimit === null}
                  onClick={() => {
                    markEdited();
                    setPool('dueSrs');
                    setLimitText(null);
                  }}
                >
                  Tất cả câu đến hạn
                </button>
              </div>
              {invalidLimit && (
                <p role="alert">
                  {questionLimit !== null && questionLimit > 0xffff_ffff
                    ? 'Số câu vượt quá giới hạn 4.294.967.295.'
                    : 'Nhập số câu nguyên dương.'}
                </p>
              )}
              <h3>Độ khó</h3>
              <div className="setup-seg-track grid-cols-3 sm:grid-cols-6" role="group" aria-label="Độ khó">
                {[0, 1, 2, 3, 4, 5].map((diff) => (
                  <button
                    key={diff}
                    type="button"
                    className="setup-seg-btn"
                    aria-pressed={
                      diff ? selectedDifficulties.includes(diff) : selectedDifficulties.length === 0
                    }
                    onClick={() => {
                      if (diff) toggleDifficulty(diff);
                      else {
                        markEdited();
                        setSelectedDifficulties([]);
                      }
                    }}
                  >
                    {diff || 'Tất cả'}
                  </button>
                ))}
              </div>
            </div>
            <div className="setup-part">
              <h3>Nhóm câu hỏi</h3>
              <div className="setup-pools" role="group" aria-label="Nguồn câu hỏi">
                {POOL_OPTIONS.map((option) => {
                  const count = catalog[option.countKey];
                  if (count === undefined) return null;
                  const active = pool === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={active}
                      data-pool={option.id}
                      className="setup-pool-btn"
                      onClick={() => {
                        markEdited();
                        setPool(option.id);
                      }}
                    >
                      <span>
                        {active && <Check size={14} className="inline" />} {option.label}
                      </span>
                      <span className="font-mono">{formatViNumber(count)}</span>
                      {option.id !== 'all' && (
                        <span className="setup-meter" aria-hidden="true">
                          <span style={{ width: `${(100 * count) / Math.max(1, totalQuestions)}%` }} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <p className="panel-sub">
                Số câu theo từng nhóm, trước khi lọc chuyên đề, bài và độ khó. Một câu có thể thuộc nhiều
                nhóm.
              </p>
            </div>

            <div className="setup-part">
              <label className="setup-toggle min-h-12 min-w-12 md:min-h-8">
                <input
                  type="checkbox"
                  checked={keepCaseOrder}
                  onChange={(e) => {
                    markEdited();
                    setKeepCaseOrder(e.target.checked);
                  }}
                />
                Giữ liền mạch ca lâm sàng tuần tự
              </label>
              <label className="setup-toggle min-h-12 min-w-12 md:min-h-8">
                <input
                  type="checkbox"
                  checked={shuffle}
                  onChange={(e) => {
                    markEdited();
                    setShuffle(e.target.checked);
                  }}
                />
                Trộn thứ tự
              </label>
            </div>
          </div>
        </section>

        <div className="setup-side">
          <section
            ref={attachSummary}
            tabIndex={-1}
            className="setup-launch"
            aria-label="Thiết lập phiên học mới"
          >
            <h2 className="panel-title">Tóm tắt phiên học</h2>
            {mode === 'exam' && (
              <>
                <h3 className="flex items-center gap-2">
                  <Clock size={14} /> Thời lượng bài thi (phút)
                </h3>
                <div className="flex flex-wrap items-center gap-1">
                  {EXAM_MINUTE_PRESETS.map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      className="setup-seg-btn"
                      aria-pressed={examMinutes === mins}
                      onClick={() => {
                        markEdited();
                        setMinutesText(String(mins));
                      }}
                    >
                      {mins}
                    </button>
                  ))}
                  <input
                    aria-label="Số phút thi thử"
                    type="number"
                    min={1}
                    max={240}
                    inputMode="numeric"
                    className="field-input w-20"
                    value={minutesText}
                    aria-invalid={invalidMinutes}
                    onChange={(e) => {
                      markEdited();
                      setMinutesText(e.target.value);
                    }}
                  />
                </div>
                {invalidMinutes && <p role="alert">Nhập số phút nguyên từ 1 đến 240.</p>}
              </>
            )}
            <div className="setup-summary">
              <strong>
                {scopeSummary}
                {selectedLessons.length > 0 && ` · ${selectedLessons.length} bài`}
                {difficultySummary} · {limitSummary}
              </strong>
              <p>
                {selectedPool.label}
                {shuffle && ' · Trộn thứ tự'}
              </p>
              <button
                type="button"
                className="ghost-btn setup-edit-filters"
                onClick={() => {
                  setShowFilters(true);
                  filterSwitch.current?.focus({ preventScroll: true });
                  filterSwitch.current?.scrollIntoView({ block: 'center' });
                }}
              >
                <ListFilter size={15} aria-hidden="true" /> Chỉnh bộ lọc
              </button>
              {mode === 'exam' && <p className="panel-sub">Thi nghiêm ngặt, không xem giải thích trong bài.</p>}
            </div>

            <div className="setup-part">
              <label htmlFor={`${summaryId}-title`}>Tên phiên học (tùy chọn)</label>
              <input
                type="text"
                id={`${summaryId}-title`}
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                aria-label="Tên phiên học (tùy chọn)"
                className="field-input"
              />
            </div>
            {matching.supported && (
              <div className="setup-part">
                <label className="setup-toggle min-h-12">
                  <input type="checkbox" checked={practiceOnly} onChange={(e) => setPracticeOnly(e.target.checked)} />
                  Luyện nháp
                </label>
                <p className="panel-sub">{practiceBusy ? 'Mở lại và đóng phiên nháp hiện tại trước khi bắt đầu.'
                  : practiceOnly ? 'Không lưu kết quả hay đổi lịch ôn. Thoát ứng dụng hoặc Android đóng tiến trình sẽ mất phiên.'
                  : mode === 'exam' ? 'Cập nhật FSRS-5 khi nộp bài.'
                  : 'Xem giải thích và cập nhật FSRS-5 khi chấm từng câu.'}</p>
              </div>
            )}
            <div className="setup-launch-summary" aria-live="polite" aria-atomic="true" id={summaryId}>
              <strong>{practiceOnly ? 'Luyện nháp' : 'Lưu kết quả'} · {duration}</strong>
              {expected !== null && typeof available === 'number' && !unsupported && !unavailable.length && (
                <p>
                  {matching.supported ? 'Khớp' : 'Tối đa'} {formatViNumber(available)} câu · Yêu cầu {limitSummary}
                  {expected > 0 && matching.supported && ` · Dự kiến ${formatViNumber(expected)} câu`}
                </p>
              )}
              {keepCaseOrder && (
                <p className="panel-sub">Giữ các bước phù hợp trong ca.
                  {questionLimit !== null && ' Số câu thực tế có thể ít hơn hoặc vượt giới hạn.'}
                </p>
              )}
            </div>
            {invalidLimit || unavailable.length ? (
              <p role="alert">{invalidLimit
                ? 'Kiểm tra lại số câu trong bộ lọc.'
                : 'Có bài ngoài chuyên đề đã chọn. Hãy chỉnh bộ lọc.'}</p>
            ) : unsupported ? (
              <p role="alert">Phiên bản này chưa hỗ trợ bộ lọc đã chọn. Hãy đổi mẫu hoặc tải lại.</p>
            ) : available === undefined ? (
              <p role="status">Đang đếm câu phù hợp…</p>
            ) : available === null ? (
              <div role="alert">Không thể đếm câu phù hợp. <button className="secondary-btn" type="button" onClick={matching.refresh}>Thử đếm lại</button></div>
            ) : available === 0 ? (
              <div role="status">
                <p>Không có câu hỏi phù hợp. Hãy đổi nhóm hoặc bỏ bớt bộ lọc.</p>
                {!errorMessage && (
                  <button
                    type="button"
                    className="ghost-btn mt-2"
                    disabled={isLoading}
                    onClick={onRefresh}
                  >
                    <RefreshCw size={14} /> Tải lại bộ lọc
                  </button>
                )}
              </div>
            ) : (
              !invalidLimit &&
              questionLimit !== null &&
              available < questionLimit && (
                <p role="status" className="text-[var(--warn)]">
                  {matching.supported ? 'Có' : 'Có tối đa'} {formatViNumber(available)} câu phù hợp, ít hơn{' '}
                  {formatViNumber(questionLimit)} câu đã chọn.
                </p>
              )
            )}
            {errorMessage && (
              <div role="alert">
                <p>
                  {errorMessage.includes('no active questions matched the selected filters')
                    ? 'Không có câu hỏi phù hợp. Hãy đổi nhóm hoặc bỏ bớt bộ lọc.'
                    : `Không thể hoàn tất thao tác. ${errorMessage}`}
                </p>
                <button
                  type="button"
                  className="ghost-btn mt-2"
                  onClick={onRefresh}
                  disabled={isLoading}
                >
                  <RefreshCw size={14} /> Tải lại bộ lọc
                </button>
              </div>
            )}
            <button
              type="button"
              className="primary-btn min-h-12 w-full md:min-h-10"
              disabled={isLoading || isSubmitting || invalid || !available}
              aria-describedby={summaryId}
              onClick={handleLaunch}
            >
              <Play size={14} />
              {isSubmitting
                ? 'Đang khởi tạo…'
                : isLoading
                  ? 'Đang tải…'
                  : practiceOnly ? 'Bắt đầu luyện nháp'
                  : mode === 'exam'
                    ? 'Bắt đầu thi thử'
                    : 'Bắt đầu phiên Gia sư'}
            </button>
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
                Chưa có phiên học nào được lưu.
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
                        <div
                          className="truncate text-xs font-medium"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          {sess.title}
                        </div>
                        <div
                          className="font-mono tabular-nums mt-0.5 text-[11px]"
                          style={{ color: 'var(--text-muted)' }}
                        >
                          {sess.mode === 'exam' ? 'Thi thử' : 'Chấm từng câu'} · {formatSessionStatusLabel(sess)}
                        </div>
                      </div>
                      {sess.scorePercent !== null && (
                        <span
                          className="font-mono tabular-nums rounded px-1.5 py-0.5 text-[11px] font-medium"
                          style={{
                            backgroundColor: sess.scorePercent === 100 ? 'var(--ok-soft)' : 'var(--bg-recessed)',
                            color: sess.scorePercent === 100 ? 'var(--ok)' : 'var(--text-secondary)',
                          }}
                        >
                          {Math.round(sess.scorePercent)}%
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span
                        className="font-mono tabular-nums"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {sess.answeredCount} / {sess.totalItems} câu
                      </span>
                      <button
                        type="button"
                        disabled={isLoading}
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
