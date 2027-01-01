import { ChevronRight } from 'lucide-react';
import { type RefObject, useEffect, useMemo, useState } from 'react';
import { ashApi, type LessonCompetencyRow, type ModuleCompetencyRow } from '../../lib/tauriApi';
import { formatIntVi } from './DashboardCharts';
import {
  EXAM_LOCK_NOTE_ID,
  EXAM_LOCK_TITLE,
  normalizeViSearch,
  type LessonLaunchRequest,
  type LessonSortOrder,
  type LessonStatusFilter,
  type LessonStudyPool,
} from './dashboardHelpers';

type PoolCountOutcome =
  | { status: 'ok'; count: number }
  | { status: 'error' };

interface LessonPoolCountState {
  key: string;
  dueSrs: PoolCountOutcome | null;
  incorrect: PoolCountOutcome | null;
  unanswered: PoolCountOutcome | null;
}

export function LessonPoolActions({
  lesson,
  quickStudyLocked,
  refreshEpoch = 0,
  onStartLesson,
}: {
  lesson: LessonCompetencyRow;
  quickStudyLocked: boolean;
  refreshEpoch?: number;
  onStartLesson?: (request: LessonLaunchRequest) => void;
}) {
  const lessonKey = `${lesson.moduleExternalId}::${lesson.externalId}`;
  const [state, setState] = useState<LessonPoolCountState | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (typeof ashApi.qbankCountMatchingQuestions !== 'function') {
      setState({
        key: lessonKey,
        dueSrs: { status: 'error' },
        incorrect: { status: 'error' },
        unanswered: { status: 'error' },
      });
      return;
    }

    const baseFilter = {
      moduleExternalIds: [lesson.moduleExternalId],
      lessonExternalIds: [lesson.externalId],
      difficulties: [] as number[],
    };

    const resolvePool = async (pool: LessonStudyPool): Promise<PoolCountOutcome> => {
      try {
        const res = await ashApi.qbankCountMatchingQuestions({ ...baseFilter, pool });
        if (res && Number.isFinite(res.matchedCount) && res.matchedCount >= 0) {
          return { status: 'ok', count: Math.trunc(res.matchedCount) };
        }
        return { status: 'error' };
      } catch {
        return { status: 'error' };
      }
    };

    void Promise.all([
      resolvePool('dueSrs'),
      resolvePool('incorrect'),
      resolvePool('unanswered'),
    ]).then(([dueSrs, incorrect, unanswered]) => {
      if (cancelled) return;
      setState({ key: lessonKey, dueSrs, incorrect, unanswered });
    });

    return () => {
      cancelled = true;
    };
  }, [lessonKey, lesson.moduleExternalId, lesson.externalId, refreshEpoch]);

  const current = state?.key === lessonKey ? state : null;
  const isLoading = current === null;

  const dueAction =
    current?.dueSrs?.status === 'ok'
      ? current.dueSrs.count > 0
        ? { label: `Ôn ${formatIntVi(current.dueSrs.count)} câu đến hạn`, limit: current.dueSrs.count }
        : null
      : current?.dueSrs?.status === 'error' && lesson.dueSrsCount > 0
        ? { label: 'Ôn câu đến hạn', limit: null }
        : null;

  const incorrectAction =
    current?.incorrect?.status === 'ok'
      ? current.incorrect.count > 0
        ? { label: `Làm lại ${formatIntVi(current.incorrect.count)} câu sai`, limit: current.incorrect.count }
        : null
      : current?.incorrect?.status === 'error' && lesson.needsReview > 0
        ? { label: 'Làm lại câu sai', limit: null }
        : null;

  const unansweredAction =
    current?.unanswered?.status === 'ok'
      ? current.unanswered.count > 0
        ? { label: `Làm ${formatIntVi(current.unanswered.count)} câu mới`, limit: current.unanswered.count }
        : null
      : current?.unanswered?.status === 'error' && lesson.unseen > 0
        ? { label: 'Làm câu mới', limit: null }
        : null;

  const hasAnyAction = dueAction !== null || incorrectAction !== null || unansweredAction !== null;

  return (
    <div
      className="today-pair today-lesson-actions min-h-touch"
      aria-busy={isLoading || undefined}
    >
      {dueAction !== null && (
        <button
          type="button"
          className="ash-btn min-h-touch"
          data-variant="secondary"
          disabled={quickStudyLocked || !onStartLesson}
          aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
          title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
          onClick={() =>
            onStartLesson?.({
              moduleExternalId: lesson.moduleExternalId,
              lessonExternalId: lesson.externalId,
              pool: 'dueSrs',
              questionLimit: dueAction.limit,
            })
          }
        >
          {dueAction.label}
        </button>
      )}
      {incorrectAction !== null && (
        <button
          type="button"
          className="ash-btn min-h-touch"
          data-variant="secondary"
          disabled={quickStudyLocked || !onStartLesson}
          aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
          title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
          onClick={() =>
            onStartLesson?.({
              moduleExternalId: lesson.moduleExternalId,
              lessonExternalId: lesson.externalId,
              pool: 'incorrect',
              questionLimit: incorrectAction.limit,
            })
          }
        >
          {incorrectAction.label}
        </button>
      )}
      {unansweredAction !== null && (
        <button
          type="button"
          className="ash-btn min-h-touch"
          data-variant="secondary"
          disabled={quickStudyLocked || !onStartLesson}
          aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
          title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
          onClick={() =>
            onStartLesson?.({
              moduleExternalId: lesson.moduleExternalId,
              lessonExternalId: lesson.externalId,
              pool: 'unanswered',
              questionLimit: unansweredAction.limit,
            })
          }
        >
          {unansweredAction.label}
        </button>
      )}
      {isLoading && (
        <span
          className="today-meta today-count-pending min-h-touch text-label"
          role="status"
        >
          Đang đếm câu đến hạn, câu sai và câu mới…
        </span>
      )}
      {!isLoading && !hasAnyAction && (
        <span className="today-meta today-count-pending min-h-touch text-label">
          Chưa có câu đến hạn, câu sai hoặc câu mới trong bài này.
        </span>
      )}
    </div>
  );
}

export interface ModuleBookProps {
  modules: ModuleCompetencyRow[];
  lessons: LessonCompetencyRow[];
  qbankPoolTotal: number;
  quickStudyLocked: boolean;
  selectedModuleId: string;
  onSelectModuleId: (moduleExternalId: string) => void;
  openLessonKey: string | null;
  onToggleLessonKey: (lessonKey: string) => void;
  query: string;
  statusFilter: LessonStatusFilter;
  sortOrder: LessonSortOrder;
  onClearFilters: () => void;
  onOpenModule: (moduleExternalId: string) => void;
  onStartLesson?: (request: LessonLaunchRequest) => void;
  onOpenSettings: () => void;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  refreshEpoch?: number;
}

interface IndexedLesson {
  lesson: LessonCompetencyRow;
  key: string;
  seen: number;
  searchNorm: string;
  moduleOrderIndex: number;
  moduleName: string;
}

interface IndexedModule {
  mod: ModuleCompetencyRow;
  searchNorm: string;
  lessons: IndexedLesson[];
}

function sortLessonsByOrder(items: IndexedLesson[], sortOrder: LessonSortOrder): IndexedLesson[] {
  if (sortOrder !== 'weak') {
    return items;
  }
  return [...items].sort(
    (a, b) =>
      b.lesson.needsReview +
      b.lesson.dueSrsCount -
      (a.lesson.needsReview + a.lesson.dueSrsCount) ||
      a.moduleOrderIndex - b.moduleOrderIndex ||
      a.lesson.orderIndex - b.lesson.orderIndex ||
      a.lesson.externalId.localeCompare(b.lesson.externalId),
  );
}

function MasteryLegendKey() {
  return (
    <p className="today-key text-label">
      <span className="today-key-item">
        <i className="today-swatch today-swatch-mastered" aria-hidden="true" />
        Thành thạo: đúng 2 lượt gần nhất trên phiên bản hiện tại
      </span>
      <span className="today-key-item">
        <i className="today-swatch today-swatch-learning" aria-hidden="true" />
        Đang học
      </span>
      <span className="today-key-item">
        <i className="today-swatch today-swatch-empty" aria-hidden="true" />
        Cần ôn lại hoặc chưa làm
      </span>
    </p>
  );
}

export function ModuleBook({
  modules,
  lessons,
  qbankPoolTotal,
  quickStudyLocked,
  selectedModuleId,
  onSelectModuleId,
  openLessonKey,
  onToggleLessonKey,
  query,
  statusFilter,
  sortOrder,
  onClearFilters,
  onOpenModule,
  onStartLesson,
  onOpenSettings,
  searchInputRef,
  refreshEpoch = 0,
}: ModuleBookProps) {
  const indexedModules = useMemo<IndexedModule[]>(() => {
    const sortedModules = [...modules].sort(
      (a, b) => a.orderIndex - b.orderIndex || a.code - b.code || a.externalId.localeCompare(b.externalId),
    );
    const byModule = new Map<string, LessonCompetencyRow[]>();
    for (const lesson of lessons) {
      const bucket = byModule.get(lesson.moduleExternalId);
      if (bucket) {
        bucket.push(lesson);
      } else {
        byModule.set(lesson.moduleExternalId, [lesson]);
      }
    }
    return sortedModules.map((mod) => {
      const modLessons = [...(byModule.get(mod.externalId) ?? [])].sort(
        (a, b) => a.orderIndex - b.orderIndex || a.externalId.localeCompare(b.externalId),
      );
      return {
        mod,
        searchNorm: normalizeViSearch(mod.name),
        lessons: modLessons.map((lesson) => ({
          lesson,
          key: `${lesson.moduleExternalId}::${lesson.externalId}`,
          seen: lesson.mastered + lesson.learning + lesson.needsReview,
          searchNorm: normalizeViSearch(`${lesson.name} ${mod.name}`),
          moduleOrderIndex: mod.orderIndex,
          moduleName: mod.name,
        })),
      };
    });
  }, [modules, lessons]);

  const normQuery = useMemo(() => normalizeViSearch(query), [query]);
  const isFiltered = Boolean(normQuery) || statusFilter !== 'all';

  const filteredData = useMemo(() => {
    const matchesLesson = (item: IndexedLesson) => {
      if (statusFilter === 'due' && item.lesson.dueSrsCount <= 0) return false;
      if (statusFilter === 'on' && item.seen <= 0) return false;
      if (statusFilter === 'new' && item.seen > 0) return false;
      if (normQuery && !item.searchNorm.includes(normQuery)) return false;
      return true;
    };

    const matchesModuleOnly = (mod: ModuleCompetencyRow, modNorm: string) => {
      const seen = mod.mastered + mod.learning + mod.needsReview;
      if (statusFilter === 'due' && mod.dueSrsCount <= 0) return false;
      if (statusFilter === 'on' && seen <= 0) return false;
      if (statusFilter === 'new' && seen > 0) return false;
      if (normQuery && !modNorm.includes(normQuery)) return false;
      return true;
    };

    const matchedLessons: IndexedLesson[] = [];
    const matchedModuleOnly: ModuleCompetencyRow[] = [];

    for (const entry of indexedModules) {
      if (entry.lessons.length > 0) {
        for (const item of entry.lessons) {
          if (matchesLesson(item)) {
            matchedLessons.push(item);
          }
        }
      } else if (entry.mod.totalQuestions > 0) {
        if (matchesModuleOnly(entry.mod, entry.searchNorm)) {
          matchedModuleOnly.push(entry.mod);
        }
      }
    }

    return { matchedLessons, matchedModuleOnly };
  }, [indexedModules, statusFilter, normQuery]);

  if (qbankPoolTotal === 0 || modules.length === 0) {
    return (
      <div className="today-none" data-testid="dash-modules-empty">
        <p className="today-meta text-body">Chưa có bộ câu hỏi nào trong kho.</p>
        <button
          type="button"
          className="ash-btn min-h-touch"
          data-variant="secondary"
          disabled={quickStudyLocked}
          aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
          title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
          onClick={onOpenSettings}
        >
          Thêm bộ câu hỏi
        </button>
      </div>
    );
  }

  const renderLessonCard = (item: IndexedLesson, showModuleTag: boolean) => {
    const { lesson, key, moduleName } = item;
    const isOpen = openLessonKey === key;
    const detailId = `dash-lesson-detail-${lesson.moduleExternalId}-${lesson.externalId}`;
    const total = lesson.totalQuestions;
    const masteredPct = total > 0 ? Math.min(100, (lesson.mastered / total) * 100) : 0;
    const learningPct =
      total > 0 ? Math.min(100 - masteredPct, (lesson.learning / total) * 100) : 0;
    const progressAriaLabel = `Thành thạo ${formatIntVi(lesson.mastered)}, đang học ${formatIntVi(lesson.learning)}, cần ôn lại ${formatIntVi(lesson.needsReview)}, chưa làm ${formatIntVi(lesson.unseen)} trong ${formatIntVi(total)} câu`;

    return (
      <div key={key} className={isOpen ? 'today-lesson-card is-open' : 'today-lesson-card'}>
        <button
          type="button"
          className="today-lesson-btn min-h-touch text-body"
          aria-expanded={isOpen}
          aria-controls={isOpen ? detailId : undefined}
          onClick={() => onToggleLessonKey(key)}
        >
          <span className="today-lesson-tier1">
            <span className="today-lesson-head">
              <ChevronRight
                size={16}
                className="today-lesson-chevron"
                aria-hidden="true"
              />
              <span className="today-lesson-copy">
                {showModuleTag && (
                  <span className="today-lesson-modtag text-label">{moduleName}</span>
                )}
                <span className="today-lesson-label">{lesson.name}</span>
              </span>
            </span>
            {lesson.dueSrsCount > 0 && (
              <span className="today-due-pill text-label num">
                {formatIntVi(lesson.dueSrsCount)} đến hạn
              </span>
            )}
          </span>

          <span className="today-lesson-tier2 today-cell-prog">
            <span className="today-prog">
              <svg
                viewBox="0 0 100 4"
                preserveAspectRatio="none"
                className="today-prog-svg"
                role="img"
                aria-label={progressAriaLabel}
              >
                <rect x="0" y="0" width="100" height="4" className="today-prog-track" />
                {masteredPct > 0 && (
                  <rect
                    x="0"
                    y="0"
                    width={masteredPct}
                    height="4"
                    className="today-prog-mastered"
                  />
                )}
                {learningPct > 0 && (
                  <rect
                    x={masteredPct}
                    y="0"
                    width={learningPct}
                    height="4"
                    className="today-prog-learning"
                  />
                )}
              </svg>
              <span className="today-prog-label text-label num">
                Thành thạo {formatIntVi(lesson.mastered)}/{formatIntVi(total)} câu
              </span>
            </span>
          </span>
        </button>

        {isOpen && (
          <div className="today-lesson-open" id={detailId}>
            <dl className="today-states text-label">
              <div className="today-state-item">
                <dt>Thành thạo</dt>
                <dd>{formatIntVi(lesson.mastered)}</dd>
              </div>
              <div className="today-state-item">
                <dt>Đang học</dt>
                <dd>{formatIntVi(lesson.learning)}</dd>
              </div>
              <div className="today-state-item">
                <dt>Cần ôn lại</dt>
                <dd>{formatIntVi(lesson.needsReview)}</dd>
              </div>
              <div className="today-state-item">
                <dt>Chưa làm</dt>
                <dd>{formatIntVi(lesson.unseen)}</dd>
              </div>
            </dl>

            <LessonPoolActions
              key={key}
              lesson={lesson}
              quickStudyLocked={quickStudyLocked}
              refreshEpoch={refreshEpoch}
              onStartLesson={onStartLesson}
            />
          </div>
        )}
      </div>
    );
  };

  // Chế độ 3: Đang Tìm kiếm / Lọc xuyên tất cả các học phần
  if (isFiltered) {
    const { matchedLessons, matchedModuleOnly } = filteredData;
    if (matchedLessons.length === 0 && matchedModuleOnly.length === 0) {
      const queryTrimmed = query.trim();
      return (
        <div className="today-none" data-testid="dash-filter-empty">
          <p className="today-meta text-body">
            {queryTrimmed
              ? `Không có bài nào khớp với “${queryTrimmed}”.`
              : 'Không có bài nào khớp với bộ lọc hiện tại.'}
          </p>
          <button
            type="button"
            className="ash-btn min-h-touch"
            data-variant="secondary"
            onClick={() => {
              onClearFilters();
              window.requestAnimationFrame(() => searchInputRef?.current?.focus());
            }}
          >
            Xóa bộ lọc
          </button>
        </div>
      );
    }

    const sortedCrossLessons = sortLessonsByOrder(matchedLessons, sortOrder);
    const summaryParts: string[] = [];
    if (sortedCrossLessons.length > 0) {
      summaryParts.push(`${formatIntVi(sortedCrossLessons.length)} bài học`);
    }
    if (matchedModuleOnly.length > 0) {
      summaryParts.push(`${formatIntVi(matchedModuleOnly.length)} học phần`);
    }

    return (
      <div className="today-filter-results" data-testid="dash-filter-results">
        <div className="today-filter-bar">
          <span className="today-meta text-label">
            Khớp {summaryParts.join(', ')}
            {query.trim() ? ` với “${query.trim()}”` : ''}
          </span>
          <button
            type="button"
            className="ash-btn min-h-touch"
            data-variant="ghost"
            data-testid="dash-filter-clear"
            onClick={() => {
              onClearFilters();
              window.requestAnimationFrame(() => searchInputRef?.current?.focus());
            }}
          >
            Xóa bộ lọc
          </button>
        </div>

        {sortedCrossLessons.length > 0 && (
          <div className="today-lesson-list">
            {sortedCrossLessons.map((item) => renderLessonCard(item, true))}
          </div>
        )}

        {matchedModuleOnly.length > 0 && (
          <div className="today-modonly-list">
            {matchedModuleOnly.map((mod) => (
              <div key={mod.externalId} className="today-modonly-card">
                <div className="today-item-copy">
                  <div className="today-modonly-head">
                    <strong className="today-item-title text-body">{mod.name}</strong>
                    {mod.dueSrsCount > 0 && (
                      <span className="today-due-pill text-label num">
                        {formatIntVi(mod.dueSrsCount)} đến hạn
                      </span>
                    )}
                  </div>
                  <small className="today-meta text-label">
                    {formatIntVi(mod.totalQuestions)} câu · Thành thạo {formatIntVi(mod.mastered)}/{formatIntVi(mod.totalQuestions)}
                  </small>
                </div>
                <button
                  type="button"
                  className="ash-btn min-h-touch"
                  data-variant="secondary"
                  data-testid={`dash-module-${mod.externalId}`}
                  disabled={quickStudyLocked}
                  aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
                  title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
                  onClick={() => onOpenModule(mod.externalId)}
                >
                  Tạo đề từ học phần
                </button>
              </div>
            ))}
          </div>
        )}

        {sortedCrossLessons.length > 0 && <MasteryLegendKey />}
      </div>
    );
  }

  const activeOpenedGroup = selectedModuleId
    ? indexedModules.find((entry) => entry.mod.externalId === selectedModuleId) ?? null
    : null;

  // Chế độ 2: Đang mở Sheet Chi tiết 1 Học phần (rộng 100% khung, không chia cột trái)
  if (activeOpenedGroup !== null) {
    const visibleLessons = sortLessonsByOrder(activeOpenedGroup.lessons, sortOrder);
    const visibleQuestionSum = visibleLessons.reduce(
      (sum, item) => sum + item.lesson.totalQuestions,
      0,
    );
    const subtitle =
      activeOpenedGroup.lessons.length === 0
        ? `${formatIntVi(activeOpenedGroup.mod.totalQuestions)} câu hỏi`
        : `${formatIntVi(visibleLessons.length)} bài · ${formatIntVi(
            visibleQuestionSum || activeOpenedGroup.mod.totalQuestions,
          )} câu hỏi`;

    return (
      <div className="today-mod-sheet" data-testid="dash-mod-sheet">
        <div className="today-modhead">
          <div className="today-modhead-left">
            <button
              type="button"
              className="ash-btn today-mod-back min-h-touch"
              data-variant="secondary"
              data-testid="dash-mod-back"
              onClick={() => onSelectModuleId('')}
            >
              ← Tất cả học phần
            </button>
            <div className="today-modhead-copy">
              <h3 className="today-modhead-title text-headline">{activeOpenedGroup.mod.name}</h3>
              <p className="today-meta text-label">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            className="ash-btn min-h-touch"
            data-variant="secondary"
            data-testid={`dash-module-${activeOpenedGroup.mod.externalId}`}
            disabled={quickStudyLocked}
            aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
            title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
            onClick={() => onOpenModule(activeOpenedGroup.mod.externalId)}
          >
            Tạo đề từ học phần
          </button>
        </div>

        {visibleLessons.length > 0 ? (
          <>
            <div
              className="today-lesson-list"
              aria-label={`Danh sách bài trong ${activeOpenedGroup.mod.name}`}
            >
              {visibleLessons.map((item) => renderLessonCard(item, false))}
            </div>
            <MasteryLegendKey />
          </>
        ) : (
          <div className="today-module-summary">
            <dl className="today-states text-label">
              <div className="today-state-item">
                <dt>Thành thạo</dt>
                <dd>{formatIntVi(activeOpenedGroup.mod.mastered)}</dd>
              </div>
              <div className="today-state-item">
                <dt>Đang học</dt>
                <dd>{formatIntVi(activeOpenedGroup.mod.learning)}</dd>
              </div>
              <div className="today-state-item">
                <dt>Cần ôn lại</dt>
                <dd>{formatIntVi(activeOpenedGroup.mod.needsReview)}</dd>
              </div>
              <div className="today-state-item">
                <dt>Chưa làm</dt>
                <dd>{formatIntVi(activeOpenedGroup.mod.unseen)}</dd>
              </div>
              <div className="today-state-item">
                <dt>Đến hạn</dt>
                <dd>{formatIntVi(activeOpenedGroup.mod.dueSrsCount)}</dd>
              </div>
            </dl>
            <p className="today-meta text-label">Chưa có dữ liệu phân tách theo từng bài.</p>
          </div>
        )}
      </div>
    );
  }

  // Chế độ 1 (Mặc định): Lưới Thẻ Học phần đóng gọn (2 cột Astra dọc, 3-4 cột Astra ngang / PC)
  return (
    <div className="today-mod-grid" data-testid="dash-mod-grid">
      {indexedModules.map(({ mod, lessons: modLessons }) => {
        const totalLessons = modLessons.length;
        const total = mod.totalQuestions;
        const dueCount =
          totalLessons > 0
            ? modLessons.reduce((sum, item) => sum + item.lesson.dueSrsCount, 0)
            : mod.dueSrsCount;
        const masteredPct = total > 0 ? Math.min(100, (mod.mastered / total) * 100) : 0;
        const learningPct =
          total > 0 ? Math.min(100 - masteredPct, (mod.learning / total) * 100) : 0;
        const reviewPct =
          total > 0
            ? Math.min(100 - masteredPct - learningPct, (mod.needsReview / total) * 100)
            : 0;
        const pctRounded = total > 0 ? Math.round((mod.mastered / total) * 100) : 0;
        const cardSubtitle =
          totalLessons > 0
            ? `${formatIntVi(totalLessons)} bài · ${formatIntVi(total)} câu`
            : `${formatIntVi(total)} câu`;

        return (
          <button
            key={mod.externalId}
            type="button"
            className="today-mod-card min-h-touch"
            data-testid={`dash-mod-card-${mod.externalId}`}
            onClick={() => onSelectModuleId(mod.externalId)}
          >
            <span className="today-mod-card-top">
              <span className="today-mod-card-title line-clamp-2 text-body">{mod.name}</span>
              {dueCount > 0 && (
                <span
                  className="today-due-pill text-label num"
                  aria-label={`${formatIntVi(dueCount)} câu đến hạn`}
                >
                  {formatIntVi(dueCount)}
                </span>
              )}
            </span>

            <span className="today-mod-card-sub text-label num">{cardSubtitle}</span>

            <span className="today-mod-card-bottom">
              <svg
                viewBox="0 0 100 4"
                preserveAspectRatio="none"
                className="today-prog-svg"
                aria-hidden="true"
              >
                <rect x="0" y="0" width="100" height="4" className="today-prog-track" />
                {masteredPct > 0 && (
                  <rect x="0" y="0" width={masteredPct} height="4" className="today-prog-mastered" />
                )}
                {learningPct > 0 && (
                  <rect
                    x={masteredPct}
                    y="0"
                    width={learningPct}
                    height="4"
                    className="today-prog-learning"
                  />
                )}
                {reviewPct > 0 && (
                  <rect
                    x={masteredPct + learningPct}
                    y="0"
                    width={reviewPct}
                    height="4"
                    className="today-prog-review"
                  />
                )}
              </svg>
              <span className="today-mod-card-foot text-label num">
                <span>{formatIntVi(pctRounded)}% thành thạo</span>
                <span className="today-mod-card-cta">Xem bài →</span>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
