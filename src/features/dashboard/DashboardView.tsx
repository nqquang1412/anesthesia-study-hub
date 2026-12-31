import './dashboard.css';
import './todayModules.css';
import './todayAnalytics.css';
import './todayResponsive.css';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Studio } from '../studio/Studio';
import { getStoreGeneration, isStoreGenerationCurrent } from '../../lib/storeGeneration';
import { formatRestoreErrorVi } from '../../lib/restoreErrors';
import { ashApi, type DashboardSnapshot } from '../../lib/tauriApi';
import { ContinueList } from './ContinueList';
import { ModuleBook } from './ModuleBook';
import { Results } from './Results';
import { ReviewPlan } from './ReviewPlan';
import { TodayHero } from './TodayHero';
import {
  findInProgressExam,
  formatTodayDateVi,
  type DashboardTab,
  type DashboardUiState,
  type FitMinutes,
  type LessonLaunchRequest,
  type LessonSortOrder,
  type LessonStatusFilter,
} from './dashboardHelpers';

export type { DashboardUiState, LessonLaunchRequest };

export interface DashboardViewProps {
  onStartMcqDue: (limit?: number) => void;
  onStartFlashcardsDue: () => void;
  onOpenWorkbenchDefault: () => void;
  onResumeSession: (sessionId: string) => void;
  onOpenModule: (moduleExternalId: string) => void;
  onStartLesson?: (request: LessonLaunchRequest) => void;
  onOpenBook: (bookId: string, pageIndex?: number, highlightId?: string | null) => void;
  onOpenSettings: () => void;
  onOpenResources?: () => void;
  onOpenOsce?: (stationId?: string) => void;
  onOpenLibrary?: () => void;
  onQuickStudy?: (count: number) => void;
  onOpenQuestion?: (questionId: number) => void;
  onSnapshotLoaded?: (snapshot: DashboardSnapshot) => void;
  onDataChanged?: () => void;
  refreshSeq?: number;
  isStrictExam?: boolean;
  persistedStateRef?: MutableRefObject<DashboardUiState | null>;
}

const TABS: ReadonlyArray<{ id: DashboardTab; label: string }> = [
  { id: 'mod', label: 'Học phần' },
  { id: 'plan', label: 'Lịch ôn' },
  { id: 'res', label: 'Kết quả' },
];

export function DashboardView({
  onStartMcqDue,
  onStartFlashcardsDue,
  onOpenWorkbenchDefault,
  onResumeSession,
  onOpenModule,
  onStartLesson,
  onOpenBook,
  onOpenSettings,
  onOpenResources,
  onOpenOsce,
  onOpenLibrary,
  onQuickStudy,
  onOpenQuestion,
  onSnapshotLoaded,
  onDataChanged,
  refreshSeq = 0,
  isStrictExam = false,
  persistedStateRef,
}: DashboardViewProps) {
  const initial = persistedStateRef?.current;
  const initialScrollTopRef = useRef<number>(initial?.scrollTop ?? 0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const unmountedRef = useRef(false);
  const reqSeqRef = useRef(0);
  const scrollRestoredRef = useRef(false);
  const standaloneRefreshQueuedRef = useRef(false);
  const prevRefreshSeqRef = useRef(refreshSeq);
  const onSnapshotLoadedRef = useRef(onSnapshotLoaded);
  onSnapshotLoadedRef.current = onSnapshotLoaded;
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const tabRefs = useRef<Partial<Record<DashboardTab, HTMLButtonElement | null>>>({});

  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [snapshotEpoch, setSnapshotEpoch] = useState(0);
  const [dateLabel, setDateLabel] = useState<string>(() => formatTodayDateVi());
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<DashboardTab>(initial?.tab ?? 'mod');
  const [selectedModuleId, setSelectedModuleId] = useState<string>(initial?.moduleId ?? '');
  const [openLessonKey, setOpenLessonKey] = useState<string | null>(
    initial?.openLessonKey ?? null,
  );
  const [query, setQuery] = useState<string>(initial?.query ?? '');
  const [statusFilter, setStatusFilter] = useState<LessonStatusFilter>(
    initial?.statusFilter ?? 'all',
  );
  const [sortOrder, setSortOrder] = useState<LessonSortOrder>(initial?.sortOrder ?? 'order');
  const [fitMinutes, setFitMinutes] = useState<FitMinutes>(initial?.fitMinutes ?? 10);

  const uiStateRef = useRef<DashboardUiState>({
    tab: activeTab,
    moduleId: selectedModuleId,
    openLessonKey,
    query,
    statusFilter,
    sortOrder,
    fitMinutes,
    scrollTop: initial?.scrollTop ?? 0,
  });

  uiStateRef.current = {
    tab: activeTab,
    moduleId: selectedModuleId,
    openLessonKey,
    query,
    statusFilter,
    sortOrder,
    fitMinutes,
    scrollTop: uiStateRef.current.scrollTop,
  };

  useEffect(() => {
    if (persistedStateRef) {
      persistedStateRef.current = { ...uiStateRef.current };
    }
  }, [
    persistedStateRef,
    activeTab,
    selectedModuleId,
    openLessonKey,
    query,
    statusFilter,
    sortOrder,
    fitMinutes,
  ]);

  useEffect(() => {
    const stage = rootRef.current?.closest<HTMLElement>('.main-stage');
    if (!stage || !persistedStateRef) return;
    const onScroll = () => {
      // Không ghi đè scrollTop khi màn đang nạp snapshot hoặc chưa khôi phục vị trí cũ.
      if (!scrollRestoredRef.current) return;
      uiStateRef.current.scrollTop = stage.scrollTop;
      persistedStateRef.current = { ...uiStateRef.current };
    };
    stage.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      stage.removeEventListener('scroll', onScroll);
    };
  }, [persistedStateRef]);

  useLayoutEffect(() => {
    if (!snapshot || scrollRestoredRef.current) return;
    const targetTop = initialScrollTopRef.current;
    const stage = rootRef.current?.closest<HTMLElement>('.main-stage');
    if (stage && targetTop > 0) {
      stage.scrollTop = targetTop;
    }
    scrollRestoredRef.current = true;
  }, [snapshot]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const loadSnapshot = useCallback(async () => {
    const reqSeq = ++reqSeqRef.current;
    const storeGen = getStoreGeneration();
    setLoading(true);
    setError(null);
    setDateLabel(formatTodayDateVi());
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
          if (unmountedRef.current || reqSeqRef.current !== reqSeq || !isStoreGenerationCurrent(storeGen)) return;
        }
      }
      if (unmountedRef.current || reqSeqRef.current !== reqSeq || !isStoreGenerationCurrent(storeGen)) {
        return;
      }
      setSnapshot(data);
      setSnapshotEpoch((epoch) => epoch + 1);
      onSnapshotLoadedRef.current?.(data);
    } catch (err) {
      if (!unmountedRef.current && reqSeqRef.current === reqSeq && isStoreGenerationCurrent(storeGen)) {
        setError(formatRestoreErrorVi(err));
      }
    } finally {
      if (!unmountedRef.current && reqSeqRef.current === reqSeq) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (refreshSeq === prevRefreshSeqRef.current) return;
    prevRefreshSeqRef.current = refreshSeq;
    void loadSnapshot();
  }, [refreshSeq, loadSnapshot]);

  const handleStudioDataChanged = useCallback(() => {
    if (onDataChanged) {
      onDataChanged();
      return;
    }
    if (standaloneRefreshQueuedRef.current) return;
    standaloneRefreshQueuedRef.current = true;
    queueMicrotask(() => {
      standaloneRefreshQueuedRef.current = false;
      if (!unmountedRef.current) {
        void loadSnapshot();
      }
    });
  }, [onDataChanged, loadSnapshot]);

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

  const totalActive = snapshot?.mastery.totalActive ?? 0;
  const qbankPoolTotal = totalActive > 0 ? totalActive : (snapshot?.queue.qbankTotalCount ?? 0);
  const activeExam = findInProgressExam(snapshot);
  const quickStudyLocked = Boolean(isStrictExam) || activeExam !== null;

  const handleTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (
      event.nativeEvent.isComposing ||
      event.keyCode === 229 ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const ids = TABS.map((t) => t.id);
    const currentIndex = Math.max(0, ids.indexOf(activeTab));
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % ids.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + ids.length) % ids.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = ids.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    const nextTab = ids[nextIndex];
    setActiveTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  return (
    <div ref={rootRef} className="today-page" data-testid="dashboard-view">
      {loading && !snapshot && (
        <div className="today-wrap dash-loading" role="status">
          <p className="today-meta text-body">Đang tải trang Hôm nay…</p>
          <div className="today-skeleton-grid" aria-hidden="true">
            <div className="today-skeleton-block" />
            <div className="today-skeleton-block" />
          </div>
        </div>
      )}

      {error && (
        <div className="today-wrap">
          <div className="today-alert text-body" role="alert">
            <span>Không thể tải dữ liệu Hôm nay: {error}</span>
            {!snapshot && (
              <button
                type="button"
                className="ash-btn min-h-touch"
                data-variant="secondary"
                onClick={() => void loadSnapshot()}
                disabled={loading}
                aria-label="Thử lại tải Hôm nay"
              >
                Thử lại
              </button>
            )}
          </div>
        </div>
      )}

      {snapshot && (
        <>
          <TodayHero
            snapshot={snapshot}
            dateLabel={dateLabel}
            qbankPoolTotal={qbankPoolTotal}
            loading={loading}
            hasError={Boolean(error)}
            quickStudyLocked={quickStudyLocked}
            activeExam={activeExam}
            onRefresh={() => void loadSnapshot()}
            onResumeSession={onResumeSession}
            onStartMcqDue={onStartMcqDue}
            onStartFlashcardsDue={onStartFlashcardsDue}
            onOpenWorkbenchDefault={onOpenWorkbenchDefault}
            onOpenSettings={onOpenSettings}
            studioSlot={
              <Studio
                resume={onResumeSession}
                onOpenQuestion={onOpenQuestion}
                onOpenBook={onOpenBook}
                onDataChanged={handleStudioDataChanged}
                isStrictExam={quickStudyLocked}
                triggerDisabled={quickStudyLocked}
              />
            }
            continueSlot={
              <ContinueList
                snapshot={snapshot}
                qbankPoolTotal={qbankPoolTotal}
                quickStudyLocked={quickStudyLocked}
                excludeSessionId={activeExam?.id ?? null}
                fitMinutes={fitMinutes}
                onSelectFitMinutes={setFitMinutes}
                onResumeSession={onResumeSession}
                onOpenBook={onOpenBook}
                onOpenLibrary={onOpenLibrary}
                onOpenSettings={onOpenSettings}
                onOpenOsce={onOpenOsce}
                onOpenResources={onOpenResources}
                onQuickStudy={onQuickStudy}
              />
            }
          />

          <section className="today-book" aria-label="Tiến độ học">
            <div className="today-wrap">
              <div className="today-bookbar">
                <div
                  className="today-seg"
                  role="tablist"
                  aria-label="Tiến độ học"
                  onKeyDown={handleTabKeyDown}
                >
                  {TABS.map(({ id, label }) => {
                    const isSelected = activeTab === id;
                    return (
                      <button
                        key={id}
                        ref={(el) => {
                          tabRefs.current[id] = el;
                        }}
                        type="button"
                        role="tab"
                        id={`dash-tab-${id}`}
                        data-testid={`dash-tab-${id}`}
                        aria-selected={isSelected}
                        aria-controls={`dash-panel-${id}`}
                        tabIndex={isSelected ? 0 : -1}
                        className="today-tab-btn min-h-touch md:min-h-11 text-subhead"
                        onClick={() => setActiveTab(id)}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                {activeTab === 'mod' && qbankPoolTotal > 0 && snapshot.modules.length > 0 && (
                  <div className="today-lookup">
                    <input
                      ref={searchInputRef}
                      type="search"
                      className="today-input min-h-touch md:min-h-11 text-label"
                      aria-label="Tìm bài"
                      placeholder="Tìm bài"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                    />
                    <select
                      className="today-select min-h-touch md:min-h-11 text-label"
                      aria-label="Lọc bài"
                      value={statusFilter}
                      onChange={(event) =>
                        setStatusFilter(event.target.value as LessonStatusFilter)
                      }
                    >
                      <option value="all">Tất cả bài</option>
                      <option value="due">Có câu đến hạn</option>
                      <option value="on">Đang học</option>
                      <option value="new">Chưa học</option>
                    </select>
                    {snapshot.lessons.length > 0 && (
                      <select
                        className="today-select min-h-touch md:min-h-11 text-label"
                        aria-label="Sắp xếp bài"
                        value={sortOrder}
                        onChange={(event) => setSortOrder(event.target.value as LessonSortOrder)}
                      >
                        <option value="order">Theo giáo trình</option>
                        <option value="weak">Cần ôn nhiều trước</option>
                      </select>
                    )}
                  </div>
                )}
              </div>

              <div
                id="dash-panel-mod"
                role="tabpanel"
                aria-labelledby="dash-tab-mod"
                hidden={activeTab !== 'mod'}
              >
                <ModuleBook
                  modules={snapshot.modules}
                  lessons={snapshot.lessons}
                  qbankPoolTotal={qbankPoolTotal}
                  quickStudyLocked={quickStudyLocked}
                  selectedModuleId={selectedModuleId}
                  onSelectModuleId={(nextId) => {
                    setSelectedModuleId(nextId);
                    setOpenLessonKey(null);
                  }}
                  openLessonKey={openLessonKey}
                  onToggleLessonKey={(key) =>
                    setOpenLessonKey((current) => (current === key ? null : key))
                  }
                  query={query}
                  statusFilter={statusFilter}
                  sortOrder={sortOrder}
                  onClearFilters={() => {
                    setQuery('');
                    setStatusFilter('all');
                  }}
                  onOpenModule={onOpenModule}
                  onStartLesson={onStartLesson}
                  onOpenSettings={onOpenSettings}
                  searchInputRef={searchInputRef}
                  refreshEpoch={snapshotEpoch}
                />
              </div>

              <div
                id="dash-panel-plan"
                role="tabpanel"
                aria-labelledby="dash-tab-plan"
                hidden={activeTab !== 'plan'}
              >
                <ReviewPlan snapshot={snapshot} />
              </div>

              <div
                id="dash-panel-res"
                role="tabpanel"
                aria-labelledby="dash-tab-res"
                hidden={activeTab !== 'res'}
              >
                <Results
                  snapshot={snapshot}
                  quickStudyLocked={quickStudyLocked}
                  onOpenModule={onOpenModule}
                />
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
