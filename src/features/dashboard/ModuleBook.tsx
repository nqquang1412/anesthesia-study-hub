import { ChevronRight } from 'lucide-react';
import { Fragment, type RefObject, useEffect, useMemo, useState } from 'react';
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
      className="today-pair today-lesson-actions min-h-touch md:min-h-11"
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
          className="today-meta today-count-pending min-h-touch md:min-h-11 text-label"
          role="status"
        >
          Đang đếm câu đến hạn, câu sai và câu mới…
        </span>
      )}
      {!isLoading && !hasAnyAction && (
        <span className="today-meta today-count-pending min-h-touch md:min-h-11 text-label">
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
}

interface IndexedModule {
  mod: ModuleCompetencyRow;
  searchNorm: string;
  lessons: IndexedLesson[];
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
        })),
      };
    });
  }, [modules, lessons]);

  const normQuery = useMemo(() => normalizeViSearch(query), [query]);
  const isFiltered = Boolean(normQuery) || statusFilter !== 'all';

  const filteredModules = useMemo(() => {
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

    const out: Array<{
      mod: ModuleCompetencyRow;
      totalLessons: number;
      lessons: IndexedLesson[];
      dueCount: number;
    }> = [];

    for (const entry of indexedModules) {
      if (entry.lessons.length > 0) {
        const matched = entry.lessons.filter(matchesLesson);
        if (matched.length > 0) {
          out.push({
            mod: entry.mod,
            totalLessons: entry.lessons.length,
            lessons: matched,
            dueCount: matched.reduce((sum, item) => sum + item.lesson.dueSrsCount, 0),
          });
        }
      } else if (entry.mod.totalQuestions > 0) {
        if (matchesModuleOnly(entry.mod, entry.searchNorm)) {
          out.push({
            mod: entry.mod,
            totalLessons: 0,
            lessons: [],
            dueCount: entry.mod.dueSrsCount,
          });
        }
      }
    }
    return out;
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

  if (filteredModules.length === 0) {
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

  const activeGroup =
    filteredModules.find((entry) => entry.mod.externalId === selectedModuleId) ?? filteredModules[0];

  const visibleLessons =
    sortOrder === 'weak'
      ? [...activeGroup.lessons].sort(
          (a, b) =>
            b.lesson.needsReview +
            b.lesson.dueSrsCount -
            (a.lesson.needsReview + a.lesson.dueSrsCount) ||
            a.lesson.orderIndex - b.lesson.orderIndex ||
            a.lesson.externalId.localeCompare(b.lesson.externalId),
        )
      : activeGroup.lessons;

  const visibleQuestionSum = visibleLessons.reduce(
    (sum, item) => sum + item.lesson.totalQuestions,
    0,
  );
  const subtitle =
    activeGroup.totalLessons === 0
      ? `${formatIntVi(activeGroup.mod.totalQuestions)} câu hỏi`
      : isFiltered
        ? `${formatIntVi(visibleLessons.length)} trong ${formatIntVi(activeGroup.totalLessons)} bài`
        : `${formatIntVi(visibleLessons.length)} bài, ${formatIntVi(
            visibleQuestionSum || activeGroup.mod.totalQuestions,
          )} câu hỏi`;

  return (
    <div className="today-modules">
      <nav className="today-modlist" aria-label="Học phần">
        {filteredModules.map(({ mod, dueCount }) => {
          const isCurrent = mod.externalId === activeGroup.mod.externalId;
          return (
            <button
              key={mod.externalId}
              type="button"
              className="today-modlist-btn min-h-touch md:min-h-11 text-body"
              aria-current={isCurrent ? 'true' : undefined}
              onClick={() => onSelectModuleId(mod.externalId)}
            >
              <span className="today-modlist-name">{mod.name}</span>
              {dueCount > 0 && (
                <span className="today-due" aria-label={`${formatIntVi(dueCount)} câu đến hạn`}>
                  {formatIntVi(dueCount)}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="today-modbody">
        <select
          className="today-modpick field-input min-h-touch text-label font-semibold"
          aria-label="Chọn học phần"
          value={activeGroup.mod.externalId}
          onChange={(event) => onSelectModuleId(event.target.value)}
        >
          {filteredModules.map(({ mod, dueCount }) => (
            <option key={mod.externalId} value={mod.externalId}>
              {mod.name}
              {dueCount > 0 ? ` (${formatIntVi(dueCount)} đến hạn)` : ''}
            </option>
          ))}
        </select>

        <div className="today-modhead">
          <div className="today-modhead-copy">
            <h2 className="today-modhead-title text-headline">{activeGroup.mod.name}</h2>
            <p className="today-meta text-label">{subtitle}</p>
          </div>
          <button
            type="button"
            className="ash-btn min-h-touch"
            data-variant="secondary"
            data-testid={`dash-module-${activeGroup.mod.externalId}`}
            disabled={quickStudyLocked}
            aria-describedby={quickStudyLocked ? EXAM_LOCK_NOTE_ID : undefined}
            title={quickStudyLocked ? EXAM_LOCK_TITLE : undefined}
            onClick={() => onOpenModule(activeGroup.mod.externalId)}
          >
            Tạo đề từ học phần
          </button>
        </div>

        {visibleLessons.length > 0 ? (
          <>
            <div className="today-table-scroll">
              <table className="today-table" aria-label={`Danh sách bài trong ${activeGroup.mod.name}`}>
              <thead>
                <tr>
                  <th scope="col" className="text-label">
                    Bài
                  </th>
                  <th scope="col" className="today-col-num today-col-cnt text-label">
                    Số câu
                  </th>
                  <th scope="col" className="today-col-prog text-label">
                    Thành thạo
                  </th>
                  <th scope="col" className="today-col-num today-col-due text-label">
                    Đến hạn
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleLessons.map(({ lesson, key }) => {
                  const isOpen = openLessonKey === key;
                  const detailId = `dash-lesson-detail-${lesson.moduleExternalId}-${lesson.externalId}`;
                  const total = lesson.totalQuestions;
                  const masteredPct = total > 0 ? Math.min(100, (lesson.mastered / total) * 100) : 0;
                  const learningPct =
                    total > 0 ? Math.min(100 - masteredPct, (lesson.learning / total) * 100) : 0;
                  const progressAriaLabel = `Thành thạo ${formatIntVi(lesson.mastered)}, đang học ${formatIntVi(lesson.learning)}, cần ôn lại ${formatIntVi(lesson.needsReview)}, chưa làm ${formatIntVi(lesson.unseen)} trong ${formatIntVi(total)} câu`;

                  return (
                    <Fragment key={key}>
                      <tr className={isOpen ? 'today-row is-open' : 'today-row'}>
                        <td className="today-cell-name">
                          <button
                            type="button"
                            className="today-lesson-btn min-h-touch text-body"
                            aria-expanded={isOpen}
                            aria-controls={isOpen ? detailId : undefined}
                            onClick={() => onToggleLessonKey(key)}
                          >
                            <ChevronRight
                              size={16}
                              className="today-lesson-chevron"
                              aria-hidden="true"
                            />
                            <span className="today-lesson-label">{lesson.name}</span>
                          </button>
                        </td>
                        <td className="today-col-num today-col-cnt text-label">
                          {formatIntVi(total)}
                        </td>
                        <td className="today-cell-prog">
                          <div className="today-prog">
                            <svg
                              viewBox="0 0 100 4"
                              preserveAspectRatio="none"
                              className="today-prog-svg"
                              role="img"
                              aria-label={progressAriaLabel}
                            >
                              <rect
                                x="0"
                                y="0"
                                width="100"
                                height="4"
                                className="today-prog-track"
                              />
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
                            <span className="today-prog-label text-label">
                              <span className="today-prog-prefix">Thành thạo </span>
                              {formatIntVi(lesson.mastered)}/{formatIntVi(total)}
                            </span>
                          </div>
                        </td>
                        <td
                          className={
                            lesson.dueSrsCount > 0
                              ? 'today-col-num today-due text-label'
                              : 'today-col-num text-label'
                          }
                        >
                          {lesson.dueSrsCount > 0 ? (
                            <>
                              {formatIntVi(lesson.dueSrsCount)}
                              <span className="today-due-unit"> đến hạn</span>
                            </>
                          ) : (
                            <span className="sr-only">Không có câu đến hạn</span>
                          )}
                        </td>
                      </tr>

                      {isOpen && (
                        <tr className="today-lesson-open" id={detailId}>
                          <td colSpan={4}>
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
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              </table>
            </div>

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
          </>
        ) : (
          <div className="today-module-summary">
            <dl className="today-states text-label">
              <div className="today-state-item">
                <dt>Thành thạo</dt>
                <dd>{formatIntVi(activeGroup.mod.mastered)}</dd>
              </div>
              <div className="today-state-item">
                <dt>Đang học</dt>
                <dd>{formatIntVi(activeGroup.mod.learning)}</dd>
              </div>
              <div className="today-state-item">
                <dt>Cần ôn lại</dt>
                <dd>{formatIntVi(activeGroup.mod.needsReview)}</dd>
              </div>
              <div className="today-state-item">
                <dt>Chưa làm</dt>
                <dd>{formatIntVi(activeGroup.mod.unseen)}</dd>
              </div>
              <div className="today-state-item">
                <dt>Đến hạn</dt>
                <dd>{formatIntVi(activeGroup.mod.dueSrsCount)}</dd>
              </div>
            </dl>
            <p className="today-meta text-label">Chưa có dữ liệu phân tách theo từng bài.</p>
          </div>
        )}
      </div>
    </div>
  );
}
