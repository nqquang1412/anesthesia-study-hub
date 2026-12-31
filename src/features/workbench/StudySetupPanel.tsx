import {
  BookmarkPlus,
  ChevronDown,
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
import { busyButtonProps, useDelayedBusy } from '../../lib/useDelayedBusy';
import { NO_MATCHING_QUESTIONS_VI } from '../../lib/restoreErrors';
import { InlineStatus } from '../../components/InlineStatus';
import './studySetup.css';
import { type FormEvent, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  difficultyLabel,
  studyModeLabel,
  loadCustomStudyPresets,
  resolvePresetModules,
  saveCustomStudyPresets,
  type StudyPreset,
} from './studyPresets';
import {
  EMPTY_LESSON_SELECTION,
  collectDuplicateLessonNames,
  createLessonSelection,
  lessonPairKey,
  materializeLessonSelection,
  resolveLessonSelection,
  toggleLessonSelection,
  type LessonSelection,
} from './lessonSelection';
import { Radio, RadioGroup } from '../../components/RadioGroup';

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
  const resolvedLessons = useMemo(() => {
    const allLessons = catalog.modules.flatMap((m) => m.lessons);
    const availableLessons = catalog.modules
      .filter((m) => !moduleExternalIds.length || moduleExternalIds.includes(m.externalId))
      .flatMap((m) => m.lessons);
    return resolveLessonSelection(
      createLessonSelection({ lessonExternalIds }),
      availableLessons,
      allLessons,
    );
  }, [catalog.modules, moduleExternalIds, lessonExternalIds]);
  // Khi đã chọn mẫu, dùng chung kết quả với tóm tắt, kể cả sau khi thử đếm lại.
  const preview = useMatchingCount(
    catalog,
    pool,
    moduleExternalIds,
    resolvedLessons.lessonExternalIds,
    difficulties,
    loading || !!selectedMatch,
    null,
    resolvedLessons.lessonKeys,
  );
  const matching = selectedMatch ?? preview;
  const option = POOL_OPTIONS.find((item) => item.id === pool)!;
  // Với bản cũ, chỉ số toàn nhóm là chính xác khi không có bộ lọc bổ sung.
  const wholePool = !moduleExternalIds.length && !resolvedLessons.lessonExternalIds.length && !difficulties.length;
  const count = matching.supported ? matching.count : wholePool ? catalog[option.countKey] ?? null : null;
  return (
    <button
      type="button"
      className="preset-choice"
      data-testid={`study-preset-${preset.id}`}
      aria-pressed={!!selectedMatch}
      onClick={() => onApply(resolved)}
    >
      <strong className={custom ? 'wrap-anywhere' : undefined}>{preset.name}</strong>
      <div className="setup-preset-chips">
        <span className="setup-preset-chip num">
          {resolved.questionLimit === null ? 'Tất cả câu' : `Yêu cầu ${formatViNumber(resolved.questionLimit)} câu`}
        </span>
        {resolved.difficulties.length > 0 && (
          <span className="setup-preset-chip num">{difficultyLabel(resolved.difficulties)}</span>
        )}
        {custom && resolved.mode === 'exam' && (
          <span className="setup-preset-chip num">{resolved.examMinutes} phút</span>
        )}
        <span className="mt-auto text-label font-medium num">
          {loading || count === undefined ? 'Đang đếm…'
            : count === null ? 'Chưa đếm được' : `Khớp ${formatViNumber(count)} câu`}
        </span>
      </div>
      {moduleExternalIds.length < preset.moduleExternalIds.length && (
        <span className="setup-meta-text">
          {moduleExternalIds.length ? 'Chỉ dùng chuyên đề hiện có' : 'Áp dụng cho tất cả chuyên đề'}
        </span>
      )}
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
  const [activeTab, setActiveTab] = useState<'presets' | 'filters' | 'recent'>('presets');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const showSubmitBusy = useDelayedBusy(isSubmitting, { resetImmediate: Boolean(errorMessage) });
  const filterSwitch = useRef<HTMLButtonElement>(null);
  const launchBarRef = useRef<HTMLDivElement>(null);
  const summaryId = useId();
  useLayoutEffect(() => {
    const bar = launchBarRef.current;
    const stage = bar?.closest<HTMLElement>('.main-stage');
    if (!bar || !stage) return;
    const prevScrollPad = stage.style.scrollPaddingBottom;
    const syncPad = () => {
      if (getComputedStyle(bar).position === 'sticky') {
        const h = Math.ceil(bar.getBoundingClientRect().height);
        stage.style.scrollPaddingBottom = h > 0 ? `${h + 16}px` : prevScrollPad;
      } else {
        stage.style.scrollPaddingBottom = prevScrollPad;
      }
    };
    syncPad();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(syncPad) : null;
    ro?.observe(bar);
    ro?.observe(stage);
    window.addEventListener('resize', syncPad);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncPad);
      stage.style.scrollPaddingBottom = prevScrollPad;
    };
  }, [catalog, isLoading]);

  const [mode, setMode] = useState<StudyMode>(initialPreset?.mode ?? 'tutor');
  const [pool, setPool] = useState<QuestionPoolFilter>(initialPreset?.pool ?? 'all');
  const [selectedModules, setSelectedModules] = useState<string[]>(
    () => initialPreset?.moduleExternalIds ?? [],
  );
  const [lessonSelection, setLessonSelection] = useState<LessonSelection>(() =>
    createLessonSelection(initialPreset),
  );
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
  const moduleNameById = useMemo(
    () => new Map((catalog?.modules ?? []).map((m) => [m.externalId, m.name])),
    [catalog],
  );
  const allCatalogLessons = useMemo(
    () => (catalog?.modules ?? []).flatMap((m) => m.lessons),
    [catalog],
  );
  const availableLessons = useMemo(
    () =>
      (catalog?.modules ?? [])
        .filter((m) => !selectedModules.length || selectedModules.includes(m.externalId))
        .flatMap((m) => m.lessons),
    [catalog, selectedModules],
  );
  const duplicateAvailableNames = useMemo(
    () => collectDuplicateLessonNames(availableLessons),
    [availableLessons],
  );
  const resolvedLessons = useMemo(
    () => resolveLessonSelection(lessonSelection, availableLessons, allCatalogLessons, moduleNameById),
    [lessonSelection, availableLessons, allCatalogLessons, moduleNameById],
  );
  const matching = useMatchingCount(
    catalog,
    pool,
    selectedModules,
    resolvedLessons.lessonExternalIds,
    selectedDifficulties,
    isLoading,
    errorMessage,
    resolvedLessons.lessonKeys,
  );
  const unavailable = resolvedLessons.unavailableLabels;
  const selectedLessonCount = resolvedLessons.selectedCount;
  const unsupported = !matching.supported && (pool === 'mastered' || selectedLessonCount > 0);
  const practiceBusy = !!practice && (practiceOnly || mode === 'exam' ||
    (practice.mode === 'exam' && practice.status === 'inProgress'));
  const inProgressExam =
    practice?.mode === 'exam' && practice.status === 'inProgress'
      ? practice
      : sessions.find((s) => s.mode === 'exam' && s.status === 'inProgress') ?? null;
  const inProgressExamId = inProgressExam?.id ?? null;
  const inProgressExamDeadlineMs =
    inProgressExam?.deadlineEpochMs != null && inProgressExam.deadlineEpochMs >= 946_684_800_000
      ? inProgressExam.deadlineEpochMs
      : null;
  const currentExamDeadlineKey =
    inProgressExamId !== null && inProgressExamDeadlineMs !== null
      ? `${inProgressExamId}:${inProgressExamDeadlineMs}`
      : null;
  const [expiredExamKey, setExpiredExamKey] = useState<string | null>(null);
  useEffect(() => {
    if (inProgressExamId === null || inProgressExamDeadlineMs === null) return;
    const key = `${inProgressExamId}:${inProgressExamDeadlineMs}`;
    const remaining = inProgressExamDeadlineMs - Date.now();
    if (remaining <= 0) {
      setExpiredExamKey(key);
      return;
    }
    const timer = window.setTimeout(() => {
      setExpiredExamKey(key);
    }, Math.min(remaining + 50, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [inProgressExamId, inProgressExamDeadlineMs]);
  const activeExamExpired =
    inProgressExam !== null &&
    ((inProgressExam.remainingMs !== null && inProgressExam.remainingMs <= 0) ||
      (currentExamDeadlineKey !== null &&
        (expiredExamKey === currentExamDeadlineKey || Date.now() >= inProgressExamDeadlineMs!)));
  const activeExamLocked = inProgressExam !== null && !activeExamExpired;

  const filterInvalid = unsupported || unavailable.length > 0 || invalidLimit || (mode === 'exam' && invalidMinutes);
  const invalid = activeExamLocked || practiceBusy || filterInvalid;
  const [customTitle, setCustomTitle] = useState<string>(initialPreset?.title ?? '');
  const [presetAutoTitle, setPresetAutoTitle] = useState<string | null>(null);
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
      setPresetAutoTitle(null);
    }
    setActivePresetId(null);
    if (errorMessage) onClearError();
  };

  const toggleModule = (externalId: string) => {
    markEdited();
    setLessonSelection((prev) => materializeLessonSelection(prev, availableLessons));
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
    const presetAvailableLessons = (catalog?.modules ?? [])
      .filter((m) => !preset.moduleExternalIds.length || preset.moduleExternalIds.includes(m.externalId))
      .flatMap((m) => m.lessons);
    setActivePresetId(preset.id);
    setMode(preset.mode);
    setPool(preset.pool);
    setSelectedModules([...preset.moduleExternalIds]);
    setLessonSelection(
      materializeLessonSelection(createLessonSelection(preset), presetAvailableLessons),
    );
    setSelectedDifficulties([...preset.difficulties]);
    setLimitText(preset.questionLimit === null ? null : String(preset.questionLimit));
    setMinutesText(String(preset.examMinutes));
    setKeepCaseOrder(preset.keepCaseOrder);
    setShuffle(preset.shuffle);
    setCustomTitle(preset.name);
    setPresetAutoTitle(preset.name);
  };

  const handleSaveCustomPreset = (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = savePresetName.trim();
    if (!trimmedName || filterInvalid) {
      return;
    }
    const safeMinutes = invalidMinutes ? 15 : examMinutes;
    const newId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `custom-${crypto.randomUUID()}`
        : `custom-${Date.now()}`;
    const newPreset: StudyPreset = {
      id: newId,
      category: 'custom',
      name: trimmedName,
      subtitle: `${mode === 'exam' ? `Thi thử ${safeMinutes} phút` : 'Gia sư'} · ${scopeSummary}${difficultySummary} · ${limitSummary}`,
      mode,
      pool,
      moduleExternalIds: [...selectedModules],
      lessonExternalIds: [...resolvedLessons.lessonExternalIds],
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

  const handleResetFilters = () => {
    if (errorMessage) onClearError();
    if (presetAutoTitle !== null && customTitle === presetAutoTitle) {
      setCustomTitle('');
    }
    setPresetAutoTitle(null);
    setActivePresetId(null);
    setPool('all');
    setSelectedModules([]);
    setLessonSelection(EMPTY_LESSON_SELECTION);
    setSelectedDifficulties([]);
    setLimitText('10');
    setMinutesText('15');
    setKeepCaseOrder(true);
    setShuffle(false);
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
      lessonExternalIds: resolvedLessons.lessonExternalIds,
      ...(resolvedLessons.lessonKeys.length > 0 ? { lessonKeys: resolvedLessons.lessonKeys } : {}),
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
  const canResetFilters =
    available === 0 ||
    invalidLimit ||
    (mode === 'exam' && invalidMinutes) ||
    unavailable.length > 0 ||
    unsupported ||
    errorMessage === NO_MATCHING_QUESTIONS_VI;
  const advancedSummaryParts: string[] = [];
  if (customTitle.trim()) advancedSummaryParts.push(`Tên: ${customTitle.trim()}`);
  if (practiceOnly) advancedSummaryParts.push('Luyện nháp');
  if (!keepCaseOrder) advancedSummaryParts.push('Không giữ ca');
  if (shuffle) advancedSummaryParts.push('Trộn');

  if (isLoading && !catalog) {
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-6 md:px-7">
        <InlineStatus
          busy={true}
          busyLabel="Đang tải bộ lọc QBank và danh sách phiên học…"
          testId="study-setup-loading"
        />
      </div>
    );
  }

  if (!catalog) {
    return (
      <div className="mx-auto max-w-4xl p-5">
        <p role="alert" className="mb-3 text-body">
          {errorMessage ?? 'Chưa tải được bộ lọc và phiên học. Hãy thử lại.'}
        </p>
        <button type="button" className="ash-btn" data-variant="secondary" onClick={onRefresh}>
          Tải lại
        </button>
      </div>
    );
  }

  if (totalQuestions === 0 && sessions.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-6 md:px-7">
        <section className="setup-empty-card flex flex-col items-start gap-3 rounded-xl border p-6">
          <div className="flex items-center gap-2 text-title font-semibold">
            <Stethoscope size={20} className="setup-empty-icon" aria-hidden="true" />
            <span>Thêm bộ câu hỏi đầu tiên</span>
          </div>
          <p className="setup-text-secondary m-0 text-body">
            {errorMessage ??
              'Chọn bộ câu hỏi gây mê hồi sức định dạng .zip để bắt đầu luyện tập hoặc thi thử'}
          </p>
          <div className="flex flex-wrap gap-2">
            {errorMessage && (
              <button type="button" onClick={onRefresh} className="ash-btn min-h-touch" data-variant="secondary">
                <RefreshCw size={16} aria-hidden="true" />
                <span>Tải lại</span>
              </button>
            )}
            {onOpenSettings && (
              <button type="button" onClick={onOpenSettings} className="ash-btn min-h-touch" data-variant="primary">
                <Settings size={16} aria-hidden="true" />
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
      className="study-setup mx-auto w-full max-w-[1240px] px-4 py-4 pb-28 md:px-7 md:pb-8"
    >
      {practice && (
        <div className="practice-notice mb-3">
          <span className="num">Luyện nháp · {practice.title} · {practice.answeredCount}/{practice.totalItems} câu</span>
          <button className="ash-btn" data-variant="secondary" type="button" disabled={isLoading}
            onClick={() => onResumeOrOpenSession(practice)}>
            {practice.status === 'submitted' ? 'Xem lại bản nháp' : 'Tiếp tục luyện nháp'}
          </button>
        </div>
      )}
      <header className="setup-header mb-3" data-testid="setup-quick-study">
        <div className="setup-header-row">
          <h1 className="dash-title">Thiết lập phiên học</h1>
          <div className="setup-quick-actions" role="group" aria-label="Phiên nhanh và duyệt câu hỏi">
            <span className="setup-quick-label">Phiên nhanh</span>
            {([5, 10] as const).map((count) => (
              <button
                key={count}
                type="button"
                data-testid={`setup-quick-study-${count}`}
                disabled={isLoading || isSubmitting || activeExamLocked || totalQuestions === 0}
                onClick={() => onStartSession(createQuickStudyInput(count), false)}
                className="ash-btn min-h-touch num"
                data-variant="secondary"
                aria-label={`Phiên nhanh ${count} câu (~${count} phút)`}
              >
                <Play size={16} aria-hidden="true" />
                <span>{count} câu</span>
              </button>
            ))}
            <button
              type="button"
              className="ash-btn min-h-touch"
              data-variant="secondary"
              onClick={onOpenQuickPreview}
              disabled={isLoading || (practice?.mode === 'exam' && practice.status === 'inProgress')}
            >
              <Eye size={16} aria-hidden="true" /> Duyệt nhanh QBank
            </button>
          </div>
        </div>
        {(activeExamLocked || totalQuestions === 0 || totalQuestions < 10) && (
          <p className="setup-text-secondary m-0 text-label" role={activeExamLocked ? 'status' : undefined}>
            {activeExamLocked
              ? 'Đang có bài thi thử chưa nộp — khóa Phiên nhanh cho đến khi nộp bài.'
              : totalQuestions === 0
                ? 'Chưa có câu hỏi khả dụng để tạo phiên nhanh.'
                : `Hiện có ${formatViNumber(totalQuestions)} câu khả dụng.`}
          </p>
        )}
      </header>

      <div className="setup-layout">
        <section className="setup-filters bg-[var(--bg-card)]" aria-label="Mẫu đề, bộ lọc và phiên gần đây">
          <RadioGroup className="ash-seg-group setup-switch" aria-label="Cách chọn câu hỏi">
            <Radio className="ash-seg min-h-touch" checked={activeTab === 'presets'} aria-controls={`${summaryId}-presets`}
              onClick={() => setActiveTab('presets')}>
              Mẫu đề
            </Radio>
            <Radio ref={filterSwitch} className="ash-seg min-h-touch" checked={activeTab === 'filters'} aria-controls={`${summaryId}-filters`}
              onClick={() => setActiveTab('filters')}>
              <ListFilter size={16} aria-hidden="true" /> Bộ lọc
            </Radio>
            <Radio className="ash-seg min-h-touch" checked={activeTab === 'recent'} aria-controls={`${summaryId}-recent`}
              onClick={() => setActiveTab('recent')}>
              Gần đây{sessions.length > 0 ? ` (${sessions.length})` : ''}
            </Radio>
          </RadioGroup>
          {activeTab !== 'recent' && (
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Phân loại mẫu đề">
              <div className="ash-seg-group setup-mode-group" role="radiogroup" aria-label="Chế độ làm bài">
                {(['tutor', 'exam'] as const).map((value) => (
                  <label key={value} className={`ash-seg setup-mode ${mode === value ? 'is-active' : ''}`}>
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
              {activeTab === 'presets' && (
                <button
                  type="button"
                  className="ash-btn min-h-touch"
                  data-variant="ghost"
                  aria-pressed={showCustom}
                  aria-controls={`${summaryId}-presets`}
                  onClick={() => setShowCustom((current) => !current)}
                >
                  Của tôi ({customPresets.length})
                </button>
              )}
            </div>
          )}
          <div className="setup-page" hidden={activeTab !== 'presets'} id={`${summaryId}-presets`}>
            <div className="panel-head">
              <h2 className="panel-title">{showCustom ? 'Mẫu đã lưu' : 'Mẫu đề nhanh'}</h2>
              <button
                type="button"
                data-testid="save-custom-preset-btn"
                className="ash-btn"
                data-variant="ghost"
                aria-expanded={isSavePresetOpen}
                onClick={() => setIsSavePresetOpen((open) => !open)}
              >
                <BookmarkPlus size={16} /> Lưu cấu hình hiện tại
              </button>
            </div>
            {isSavePresetOpen && (
              <form
                onSubmit={handleSaveCustomPreset}
                className="setup-save-form flex flex-wrap items-center gap-2 rounded-lg border p-2.5"
              >
                <input
                  type="text"
                  value={savePresetName}
                  onChange={(e) => setSavePresetName(e.target.value)}
                  placeholder="Ôn sáng · 20 câu"
                  aria-label="Tên mẫu đề tự lưu"
                  className="field-input setup-save-input min-h-touch min-w-0 flex-1"
                />
                <button
                  type="submit"
                  disabled={filterInvalid || !savePresetName.trim()}
                  className="ash-btn min-h-touch px-3"
                  data-variant="secondary"
                  data-size="sm"
                >
                  Lưu mẫu
                </button>
                <button
                  type="button"
                  onClick={() => setIsSavePresetOpen(false)}
                  className="ash-btn min-h-touch"
                  data-variant="ghost"
                  data-size="sm"
                >
                  Hủy
                </button>
              </form>
            )}

            {storageError && (
              <p role="alert">Không ghi được vào bộ nhớ. Thay đổi mẫu chỉ có hiệu lực trong phiên này.</p>
            )}
            {activeTab === 'presets' && (visiblePresets.length === 0 ? (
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
                        className="preset-delete min-h-touch"
                        onClick={() => handleDeleteCustomPreset(preset.id)}
                        aria-label={`Xóa mẫu đề ${preset.name}`}
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="setup-page" hidden={activeTab !== 'filters'} id={`${summaryId}-filters`}>
            <div className="setup-part">
              <div className="panel-head">
                <h2 className="panel-title">Bộ lọc câu hỏi</h2>
                {!unsupported && !unavailable.length && typeof available === 'number' && (
                  <span className="panel-sub num">{matching.supported ? 'Khớp' : 'Tối đa'} {formatViNumber(available)} câu</span>
                )}
              </div>
              {catalog.modules.length > 0 && (
                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="setup-text-secondary text-label font-medium">
                      Chuyên đề ·{' '}
                      <span className="setup-text-muted num">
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
                          setLessonSelection((prev) => materializeLessonSelection(prev, availableLessons));
                          setSelectedModules([]);
                        }}
                        className="ash-btn setup-text-primary min-h-touch min-w-12 px-2 font-medium num"
                        data-variant="ghost"
                        data-size="sm"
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
                          className="setup-module-row min-h-touch"
                        >
                          <span className="setup-check-box" aria-hidden="true">
                            {active ? <Check size={12} /> : null}
                          </span>
                          <span className="leading-snug">
                            <span className="setup-meta-text num mr-1.5">
                              {paddedCode}.
                            </span>
                            <span>{mod.name}</span>
                          </span>
                          <span className="setup-module-count num">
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
                  <summary>
                    <span>Chọn bài · {selectedLessonCount || 'Tất cả'}</span>
                    <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
                  </summary>
                  {selectedLessonCount > 0 && <button className="ash-btn" data-variant="ghost" data-size="sm" type="button" onClick={() => {
                    markEdited();
                    setLessonSelection(EMPTY_LESSON_SELECTION);
                  }}>Bỏ chọn bài</button>}
                  <div className="setup-module-grid" role="group" aria-label="Danh sách bài">
                    {availableLessons.map((lesson) => {
                      const pairId = lessonPairKey(lesson.moduleExternalId, lesson.externalId);
                      const active = resolvedLessons.selectedKeySet.has(pairId);
                      const moduleName = moduleNameById.get(lesson.moduleExternalId);
                      return (
                        <button
                          type="button"
                          className="setup-module-row min-h-touch"
                          key={pairId}
                          data-module-id={lesson.moduleExternalId}
                          data-lesson-id={lesson.externalId}
                          aria-pressed={active}
                          onClick={() => {
                            markEdited();
                            setLessonSelection((prev) => toggleLessonSelection(prev, lesson, availableLessons));
                          }}
                        >
                          <span className="setup-check-box" aria-hidden="true">
                            {active && <Check size={12} />}
                          </span>
                          <span className="leading-snug">
                            <span>{lesson.name}</span>
                            {duplicateAvailableNames.has(lesson.name) && moduleName && (
                              <span className="setup-meta-text ml-1.5">· {moduleName}</span>
                            )}
                          </span>
                          <span className="setup-module-count num">{formatViNumber(lesson.questionCount)}</span>
                        </button>
                      );
                    })}
                  </div>
                </details>
              )}
              {unavailable.length > 0 && (
                <p role="alert">
                  Bài ngoài phạm vi đã chọn · {unavailable.join(', ')}. Hãy bỏ chọn bài hoặc đổi chuyên đề.
                </p>
              )}
              <h3>Số lượng câu</h3>
              <RadioGroup
                className="ash-seg-group setup-seg-grid setup-limit-grid"
                aria-label="Số lượng câu"
              >
                {QUESTION_LIMIT_PRESETS.map((limit) => (
                  <Radio
                    key={limit ?? 'all'}
                    className="ash-seg"
                    checked={questionLimit === limit}
                    onClick={() => {
                      markEdited();
                      setLimitText(limit === null ? null : String(limit));
                    }}
                  >
                    {limit ?? 'Tất cả'}
                  </Radio>
                ))}
              </RadioGroup>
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
                  className="ash-btn setup-due-all"
                  data-variant="secondary"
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
              <div className="ash-seg-group setup-seg-grid setup-diff-grid" role="group" aria-label="Độ khó">
                {[0, 1, 2, 3, 4, 5].map((diff) => (
                  <button
                    key={diff}
                    type="button"
                    className="ash-seg"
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
              <RadioGroup className="setup-pools" aria-label="Nguồn câu hỏi">
                {POOL_OPTIONS.map((option) => {
                  const count = catalog[option.countKey];
                  if (count === undefined) return null;
                  const active = pool === option.id;
                  return (
                    <Radio
                      key={option.id}
                      checked={active}
                      data-pool={option.id}
                      className="setup-pool-btn"
                      onClick={() => {
                        markEdited();
                        setPool(option.id);
                      }}
                    >
                      <span>
                        {active && <Check size={16} className="inline" />} {option.label}
                      </span>
                      <span className="num">{formatViNumber(count)}</span>
                      {option.id !== 'all' && (
                        <svg className="setup-meter" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
                          <rect width={(100 * count) / Math.max(1, totalQuestions)} height="4" />
                        </svg>
                      )}
                    </Radio>
                  );
                })}
              </RadioGroup>
              <p className="panel-sub">
                Số câu từng nhóm trước khi lọc thêm.
              </p>
            </div>
          </div>

          <div className="setup-page" hidden={activeTab !== 'recent'} id={`${summaryId}-recent`}>
            <section aria-label="Các phiên học gần đây" className="setup-recent-panel flex flex-col gap-2.5">
              <h2 className="setup-text-primary m-0 text-title font-semibold">Phiên học gần đây</h2>
              {sessions.length === 0 ? (
                <p className="setup-text-muted m-0 text-label">
                  Chưa có phiên học nào được lưu.
                </p>
              ) : (
                <div className="setup-recent-list flex flex-col gap-2">
                  {sessions.map((sess) => (
                    <article
                      key={sess.id}
                      className="setup-session-card flex flex-col gap-2 rounded-lg border p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="setup-text-primary truncate text-label font-medium">
                            {sess.title}
                          </div>
                          <div className="setup-meta-text mt-0.5">
                            {sess.mode === 'exam' ? 'Thi thử' : 'Chấm từng câu'} · {formatSessionStatusLabel(sess)}
                          </div>
                        </div>
                        {sess.scorePercent !== null && (
                          <span
                            className="setup-session-score num rounded px-1.5 py-0.5 font-medium"
                            data-perfect={sess.scorePercent === 100 ? 'true' : undefined}
                          >
                            {Math.round(sess.scorePercent)}%
                          </span>
                        )}
                      </div>

                      <div className="setup-session-count flex items-center justify-between gap-2">
                        <span className="num">
                          {sess.answeredCount} / {sess.totalItems} câu
                        </span>
                        <button
                          type="button"
                          disabled={isLoading}
                          onClick={() => onResumeOrOpenSession(sess)}
                          className="ash-btn min-h-touch px-3"
                          data-variant="secondary"
                          data-size="sm"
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
        </section>

        <div className="setup-side">
          <div className="setup-launch-slot">
            <section
              className="setup-launch"
              aria-label="Thiết lập phiên học mới"
            >
              <div className="setup-launch-body">
                <div className="panel-head">
                  <h2 className="panel-title">Tóm tắt phiên học</h2>
                  <button
                    type="button"
                    className="ash-btn setup-edit-filters"
                    data-variant="ghost"
                    data-size="sm"
                    onClick={() => {
                      setActiveTab('filters');
                      filterSwitch.current?.focus({ preventScroll: true });
                      filterSwitch.current?.scrollIntoView({ block: 'center' });
                    }}
                  >
                    <ListFilter size={16} aria-hidden="true" /> Chỉnh bộ lọc
                  </button>
                </div>

                {mode === 'exam' && (
                  <div className="setup-exam-time">
                    <h3 className="flex items-center gap-2">
                      <Clock size={16} aria-hidden="true" /> Thời lượng bài thi (phút)
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <RadioGroup className="ash-seg-group setup-minutes-group" aria-label="Mốc thời lượng thi thử">
                        {EXAM_MINUTE_PRESETS.map((mins) => (
                          <Radio
                            key={mins}
                            className="ash-seg"
                            checked={examMinutes === mins}
                            onClick={() => {
                              markEdited();
                              setMinutesText(String(mins));
                            }}
                          >
                            {mins}
                          </Radio>
                        ))}
                      </RadioGroup>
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
                  </div>
                )}

                <div className="setup-summary setup-launch-summary" aria-live="polite" aria-atomic="true" id={summaryId}>
                  <strong className="setup-summary-row">
                    {practiceOnly ? 'Luyện nháp' : 'Lưu kết quả'} · {duration}
                  </strong>
                  <p className="setup-summary-row m-0">
                    {selectedPool.label} · {scopeSummary}
                    {selectedLessonCount > 0 && ` · ${selectedLessonCount} bài`}
                    {difficultySummary} · {limitSummary}
                    {shuffle && ' · Trộn'}
                  </p>
                  <p className="setup-summary-row m-0 num">
                    {expected !== null && typeof available === 'number' && !unsupported && !unavailable.length ? (
                      <>
                        {matching.supported ? 'Khớp' : 'Tối đa'} {formatViNumber(available)} câu · Yêu cầu {limitSummary}
                        {expected > 0 && matching.supported && ` · Dự kiến ${formatViNumber(expected)} câu`}
                      </>
                    ) : (
                      limitSummary
                    )}
                  </p>
                  {mode === 'exam' && (
                    <p className="panel-sub m-0">Thi nghiêm ngặt, không xem giải thích trong bài.</p>
                  )}
                  {keepCaseOrder && questionLimit !== null && (
                    <p className="panel-sub m-0">Giữ ca: số câu thực tế có thể ít hơn hoặc vượt giới hạn.</p>
                  )}
                </div>

                <details className="setup-advanced" open={advancedOpen}>
                  <summary
                    className="min-h-touch"
                    onClick={(event) => {
                      event.preventDefault();
                      setAdvancedOpen((open) => !open);
                    }}
                  >
                    <span className="setup-advanced-title">
                      <span>Tùy chọn nâng cao</span>
                      {advancedSummaryParts.length > 0 && (
                        <span className="setup-advanced-summary">{advancedSummaryParts.join(' · ')}</span>
                      )}
                    </span>
                    <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
                  </summary>
                  <div className="setup-advanced-body">
                    <div className="setup-part">
                      <label htmlFor={`${summaryId}-title`}>Tên phiên học (tùy chọn)</label>
                      <input
                        type="text"
                        id={`${summaryId}-title`}
                        value={customTitle}
                        onChange={(e) => {
                          setCustomTitle(e.target.value);
                          setPresetAutoTitle(null);
                        }}
                        aria-label="Tên phiên học (tùy chọn)"
                        className="field-input"
                      />
                    </div>
                    {matching.supported && (
                      <div className="setup-part">
                        <label className="setup-toggle min-h-touch min-w-12">
                          <input type="checkbox" checked={practiceOnly} onChange={(e) => setPracticeOnly(e.target.checked)} />
                          Luyện nháp
                        </label>
                        {(practiceBusy || practiceOnly) && (
                          <p className="panel-sub m-0">
                            {practiceBusy
                              ? 'Mở lại và đóng phiên nháp hiện tại trước khi bắt đầu.'
                              : 'Không lưu kết quả hay đổi lịch ôn. Thoát ứng dụng hoặc Android đóng tiến trình sẽ mất phiên.'}
                          </p>
                        )}
                      </div>
                    )}
                    <div className="setup-part">
                      <label className="setup-toggle min-h-touch min-w-12">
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
                      <label className="setup-toggle min-h-touch min-w-12">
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
                </details>

                {activeExamLocked && inProgressExam ? (
                  <div role="alert" className="setup-lock-alert">
                    <p className="m-0">Đang có bài thi thử đang chạy. Hãy hoàn tất hoặc mở lại bài thi trước khi tạo phiên mới.</p>
                    <button
                      type="button"
                      className="ash-btn mt-2"
                      data-variant="secondary"
                      data-size="sm"
                      disabled={isLoading}
                      onClick={() => onResumeOrOpenSession(inProgressExam)}
                    >
                      Mở bài thi đang chạy
                    </button>
                  </div>
                ) : practiceBusy ? (
                  <div role="alert" className="setup-lock-alert">
                    <p className="m-0">Mở lại và đóng phiên nháp hiện tại trước khi bắt đầu.</p>
                  </div>
                ) : invalidLimit || (mode === 'exam' && invalidMinutes) || unavailable.length ? (
                  <div role="alert" className="setup-lock-alert">
                    <p className="m-0">
                      {invalidLimit
                        ? 'Kiểm tra lại số câu trong bộ lọc.'
                        : mode === 'exam' && invalidMinutes
                          ? 'Kiểm tra lại số phút thi thử (1–240 phút).'
                          : 'Có bài ngoài chuyên đề đã chọn. Hãy chỉnh hoặc đặt lại bộ lọc.'}
                    </p>
                    <button
                      type="button"
                      className="ash-btn mt-2"
                      data-variant="secondary"
                      data-size="sm"
                      onClick={handleResetFilters}
                    >
                      Đặt lại bộ lọc
                    </button>
                  </div>
                ) : unsupported ? (
                  <div role="alert" className="setup-lock-alert">
                    <p className="m-0">Phiên bản này chưa hỗ trợ bộ lọc đã chọn. Hãy đặt lại bộ lọc hoặc tải lại.</p>
                    <button
                      type="button"
                      className="ash-btn mt-2"
                      data-variant="secondary"
                      data-size="sm"
                      onClick={handleResetFilters}
                    >
                      Đặt lại bộ lọc
                    </button>
                  </div>
                ) : available === undefined ? (
                  <p role="status" className="m-0">Đang đếm câu phù hợp…</p>
                ) : available === null ? (
                  <div role="alert" className="setup-lock-alert">
                    Không thể đếm câu phù hợp.{' '}
                    <button className="ash-btn" data-variant="secondary" data-size="sm" type="button" onClick={matching.refresh}>
                      Thử đếm lại
                    </button>
                  </div>
                ) : available === 0 ? (
                  <div role="status" className="setup-lock-alert">
                    <p className="m-0">Không có câu hỏi phù hợp. Hãy đổi nhóm hoặc đặt lại bộ lọc.</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="ash-btn"
                        data-variant="secondary"
                        data-size="sm"
                        onClick={handleResetFilters}
                      >
                        Đặt lại bộ lọc
                      </button>
                      {!errorMessage && (
                        <button
                          type="button"
                          className="ash-btn"
                          data-variant="ghost"
                          data-size="sm"
                          disabled={isLoading}
                          onClick={onRefresh}
                        >
                          <RefreshCw size={16} aria-hidden="true" /> Tải lại bộ lọc
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  !invalidLimit &&
                  questionLimit !== null &&
                  available < questionLimit && (
                    <p role="status" className="m-0 text-[var(--warn)]">
                      {matching.supported ? 'Có' : 'Có tối đa'} {formatViNumber(available)} câu phù hợp, ít hơn{' '}
                      {formatViNumber(questionLimit)} câu đã chọn.
                    </p>
                  )
                )}
                {inProgressExam && !activeExamLocked && (
                  <div role="status" className="setup-lock-alert">
                    <p className="m-0">Bài thi thử đã quá hạn. Bạn có thể mở lại bài thi hoặc bắt đầu phiên mới.</p>
                    <button
                      type="button"
                      className="ash-btn mt-2"
                      data-variant="secondary"
                      data-size="sm"
                      disabled={isLoading}
                      onClick={() => onResumeOrOpenSession(inProgressExam)}
                    >
                      Mở bài thi đang chạy
                    </button>
                  </div>
                )}
                {errorMessage && (
                  <div role="alert" className="setup-lock-alert">
                    <p className="m-0">{errorMessage}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {errorMessage === NO_MATCHING_QUESTIONS_VI && (
                        <button
                          type="button"
                          className="ash-btn"
                          data-variant="secondary"
                          data-size="sm"
                          onClick={handleResetFilters}
                        >
                          Đặt lại bộ lọc
                        </button>
                      )}
                      <button
                        type="button"
                        className="ash-btn"
                        data-variant="ghost"
                        data-size="sm"
                        onClick={onRefresh}
                        disabled={isLoading}
                      >
                        <RefreshCw size={16} aria-hidden="true" /> Tải lại bộ lọc
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div ref={launchBarRef} className="setup-launch-bar">
                <div className="setup-launch-bar-meta num">
                  <strong>
                    {practiceOnly
                      ? `Luyện nháp · ${limitSummary}`
                      : mode === 'exam'
                        ? invalidMinutes
                          ? 'Thi thử'
                          : `Thi thử · ${examMinutes}p · ${limitSummary}`
                        : `Tóm tắt · ${limitSummary}`}
                  </strong>
                  <span>
                    {activeExamLocked
                      ? 'Đang có bài thi thử'
                      : invalidLimit
                        ? 'Sai số câu'
                        : mode === 'exam' && invalidMinutes
                          ? 'Sai số phút'
                          : available === null
                            ? 'Chưa đếm được'
                            : available === 0
                              ? 'Khớp 0 câu'
                              : typeof available === 'number'
                                ? `Khớp ${formatViNumber(available)} câu`
                                : 'Đang đếm…'}
                  </span>
                </div>
                <div className="setup-launch-bar-actions">
                  {canResetFilters && !activeExamLocked && (
                    <button
                      type="button"
                      className="ash-btn setup-launch-bar-reset min-h-touch"
                      data-variant="secondary"
                      data-size="sm"
                      onClick={handleResetFilters}
                    >
                      Đặt lại bộ lọc
                    </button>
                  )}
                  <button
                    type="button"
                    className="ash-btn setup-launch-submit min-h-touch"
                    data-variant="primary"
                    disabled={isLoading || isSubmitting || invalid || !available}
                    {...busyButtonProps(showSubmitBusy)}
                    aria-describedby={summaryId}
                    onClick={handleLaunch}
                  >
                    <Play size={16} aria-hidden="true" />
                    {isSubmitting
                      ? 'Đang khởi tạo…'
                      : isLoading
                        ? 'Đang tải…'
                        : practiceOnly ? 'Bắt đầu luyện nháp'
                        : mode === 'exam'
                          ? 'Bắt đầu thi thử'
                          : 'Bắt đầu phiên Gia sư'}
                  </button>
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
