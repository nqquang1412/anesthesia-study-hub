import { useAndroidAxReset } from './app/androidAxReset';
import { useBackNavigation } from './lib/backStack';
import { type ComponentType, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { SectionDrafts, useSectionDrafts } from './components/ConfirmDialog';
import { AppShell, PRIMARY_NAV_ITEMS, type AppSection, type RestoreNoticeKind } from './app/AppShell';
import {
  normalizeUiFontScale,
  stepUiFontScale,
  UI_FONT_SCALE_DEFAULT,
  UiPrefsContext,
  useUiPrefs,
} from './lib/uiPrefs';
import type { ResourceInitialTarget } from './features/resources/Resources';
import type { Kind as ResourceKind } from './features/resources/model';
import {
  DashboardView,
  type DashboardUiState,
  type LessonLaunchRequest,
} from './features/dashboard/DashboardView';
import { clampQuickStudyCount, isExamInProgress } from './features/dashboard/dashboardHelpers';
import type { LibraryBookReturnContext, LibraryJumpTarget } from './features/library/LibraryView';
import type { SettingsTab } from './features/settings/SettingsView';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type {
  ActiveTutorSession,
  WorkbenchLaunchPreset,
  WorkbenchReturnContext,
} from './features/workbench/WorkbenchView';
import {
  isAltChordShortcut,
  isGlobalChordShortcut,
  shouldIgnoreGlobalShortcut,
} from './lib/keyboard';
import {
  ashApi,
  type DashboardSnapshot,
  type LibraryBook,
  type QuestionPoolFilter,
} from './lib/tauriApi';
import {
  formatAndroidSafInterruptedNotice,
  formatRestoreErrorVi,
  isStoreLockedError,
  subscribeAndroidSafPickerStart,
} from './lib/restoreErrors';
import { clearAllDrafts } from './features/workbench/sessionDrafts';
import {
  getStoreGeneration,
  invalidateStoreGeneration,
  isStoreGenerationCurrent,
  runStoreWrite,
  subscribeStoreGeneration,
} from './lib/storeGeneration';

function createLazySection<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>,
) {
  if (import.meta.env.MODE === 'test') {
    let preloaded: ComponentType<P> | null = null;
    const LazyComponent = lazy(loader);
    const TestSyncSection = (props: P) => {
      if (preloaded) {
        const Resolved = preloaded;
        return <Resolved {...props} />;
      }
      return <LazyComponent {...props} />;
    };
    return {
      Component: TestSyncSection as ComponentType<P>,
      preload: () =>
        loader().then((mod) => {
          preloaded = mod.default;
        }),
    };
  }
  return {
    Component: lazy(loader) as ComponentType<P>,
    preload: null,
  };
}

const loadResources = () =>
  import('./features/resources/Resources').then((m) => ({ default: m.Resources }));
const loadWorkbenchView = () =>
  import('./features/workbench/WorkbenchView').then((m) => ({ default: m.WorkbenchView }));
const loadLibraryView = () =>
  import('./features/library/LibraryView').then((m) => ({ default: m.LibraryView }));
const loadFlashcardsView = () =>
  import('./features/flashcards/FlashcardsView').then((m) => ({ default: m.FlashcardsView }));
const loadSettingsView = () =>
  import('./features/settings/SettingsView').then((m) => ({ default: m.SettingsView }));
const loadSyncAndBackupPanel = () =>
  import('./features/settings/SyncAndBackupPanel').then((m) => ({ default: m.SyncAndBackupPanel }));
const loadCommandPalette = () =>
  import('./app/CommandPalette').then((m) => ({ default: m.CommandPalette }));

const resourcesSection = createLazySection(loadResources);
const workbenchSection = createLazySection(loadWorkbenchView);
const librarySection = createLazySection(loadLibraryView);
const flashcardsSection = createLazySection(loadFlashcardsView);
const settingsSection = createLazySection(loadSettingsView);
const syncAndBackupSection = createLazySection(loadSyncAndBackupPanel);
const commandPaletteSection = createLazySection(loadCommandPalette);

const LazyResources = resourcesSection.Component;
const LazyWorkbenchView = workbenchSection.Component;
const LazyLibraryView = librarySection.Component;
const LazyFlashcardsView = flashcardsSection.Component;
const LazySettingsView = settingsSection.Component;
const LazySyncAndBackupPanel = syncAndBackupSection.Component;
const LazyCommandPalette = commandPaletteSection.Component;

if (import.meta.env.MODE === 'test') {
  await Promise.all([
    resourcesSection.preload?.(),
    workbenchSection.preload?.(),
    librarySection.preload?.(),
    flashcardsSection.preload?.(),
    settingsSection.preload?.(),
    syncAndBackupSection.preload?.(),
    commandPaletteSection.preload?.(),
  ]);
}

const sectionFallback = (
  <div className="p-6 text-body" role="status" aria-live="polite">
    Đang tải phân hệ…
  </div>
);

interface RememberedTutorSession extends ActiveTutorSession {
  storeGeneration: number;
}

type ResourceReturnContext =
  | { tab: 'dashboard'; label: string }
  | { tab: 'flashcards'; label: string; flashcardId: string | null }
  | { tab: 'settings'; label: string; settingsTab: SettingsTab }
  | {
      tab: 'library';
      label: string;
      bookId: string | null;
      jumpTarget: LibraryJumpTarget | null;
    }
  | {
      tab: 'workbench';
      label: string;
      sessionId: string | null;
      sessionOrdinal: number | null;
      questionId: number | null;
      previewChecked: boolean;
    };

const BASE_WINDOW_TITLE = 'Anesthesia Study Hub';
const MAX_WINDOW_TITLE_CONTEXT_CHARS = 80;
const CONTROL_WHITESPACE_RE = /[\r\n\t\u000B\u000C\u2028\u2029]+/g;
const FORBIDDEN_TITLE_CHARS_RE =
  /[\u0000-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]+/g;
const TEXT_ENTRY_INPUT_TYPES = new Set([
  '', 'text', 'search', 'url', 'tel', 'email', 'password', 'number',
]);

function sanitizeWindowTitleContext(raw: string | null | undefined): string {
  if (!raw) return '';
  const cleaned = raw
    .replace(CONTROL_WHITESPACE_RE, ' ')
    .replace(FORBIDDEN_TITLE_CHARS_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const chars = Array.from(cleaned);
  if (chars.length <= MAX_WINDOW_TITLE_CONTEXT_CHARS) return cleaned;
  return `${chars.slice(0, MAX_WINDOW_TITLE_CONTEXT_CHARS - 1).join('').trimEnd()}…`;
}

function formatWindowTitle(context: string | null | undefined): string {
  const prefix = sanitizeWindowTitleContext(context);
  if (!prefix || prefix.toLowerCase() === BASE_WINDOW_TITLE.toLowerCase()) {
    return BASE_WINDOW_TITLE;
  }
  return `${prefix} — ${BASE_WINDOW_TITLE}`;
}

function isTextEntryElement(element: Element | null): boolean {
  if (!element) return false;
  const tag = element.tagName?.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  if (tag === 'INPUT') {
    const type = (element.getAttribute('type') ?? 'text').trim().toLowerCase();
    return TEXT_ENTRY_INPUT_TYPES.has(type);
  }
  const attr = element.getAttribute('contenteditable');
  if (attr === '' || attr === 'true' || attr === 'plaintext-only') return true;
  if ((element as HTMLElement).isContentEditable) return true;
  if (typeof element.closest === 'function') {
    return (
      element.closest('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]') !== null
    );
  }
  return false;
}

function isClickInsideSelection(
  event: Pick<MouseEvent, 'button' | 'clientX' | 'clientY' | 'target'>,
  selection: Selection | null,
): boolean {
  if (!selection || selection.isCollapsed || selection.toString().length === 0 || selection.rangeCount === 0) {
    return false;
  }
  // Phím Shift+F10 / phím Menu phát contextmenu với button !== 2 (Chromium: -1, chuẩn khác: 0).
  if (event.button !== 2) {
    return true;
  }
  let sawRect = false;
  for (let i = 0; i < selection.rangeCount; i += 1) {
    const range = selection.getRangeAt(i);
    const rects = typeof range.getClientRects === 'function' ? range.getClientRects() : [];
    for (let j = 0; j < rects.length; j += 1) {
      const rect = rects[j];
      if (rect.width <= 0 && rect.height <= 0) continue;
      sawRect = true;
      if (
        event.clientX >= rect.left - 2 &&
        event.clientX <= rect.right + 2 &&
        event.clientY >= rect.top - 2 &&
        event.clientY <= rect.bottom + 2
      ) {
        return true;
      }
    }
  }
  if (sawRect) return false;
  const targetNode = event.target instanceof Node ? event.target : null;
  if (!targetNode) return false;
  for (let i = 0; i < selection.rangeCount; i += 1) {
    const range = selection.getRangeAt(i);
    if (
      targetNode === range.startContainer ||
      targetNode === range.endContainer ||
      targetNode === range.startContainer.parentNode ||
      targetNode === range.endContainer.parentNode ||
      selection.containsNode(targetNode, false)
    ) {
      return true;
    }
  }
  return false;
}

function allowsNativeContextMenu(event: MouseEvent): boolean {
  const targetEl =
    event.target instanceof Element
      ? event.target
      : event.target instanceof Node
        ? event.target.parentElement
        : null;
  if (isTextEntryElement(targetEl)) return true;
  const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
  return isClickInsideSelection(event, selection);
}

export function App() {
  const jumpSeqRef = useRef<number>(0);
  const launchSeqRef = useRef<number>(0);
  const sessionSeqRef = useRef<number>(0);
  const resourceSeqRef = useRef<number>(0);
  const composingRef = useRef<boolean>(false);

  const [examCheck, setExamCheck] = useState<'checking' | 'failed' | 'ready'>(() =>
    isTauri() ? 'checking' : 'ready',
  );
  const [storeLockError, setStoreLockError] = useState<string | null>(null);
  const storeLockErrorRef = useRef<string | null>(storeLockError);
  storeLockErrorRef.current = storeLockError;
  const [restoreRejectedNotice, setRestoreRejectedNotice] = useState<string | null>(null);
  const [safInterruptedNotice, setSafInterruptedNotice] = useState<string | null>(null);
  const [activeSection, setSection] = useState<AppSection>('dashboard');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsOpenRef = useRef(settingsOpen);
  settingsOpenRef.current = settingsOpen;
  const activeTutorSessionRef = useRef<RememberedTutorSession | null>(null);
  const workbenchReturnSeqRef = useRef<number>(0);
  const hasBlockingProgress = () =>
    document.querySelector('dialog[data-blocking-progress][open]') !== null;
  const closeSettings = useCallback(() => {
    if (hasBlockingProgress()) return;
    setSettingsOpen(false);
  }, []);
  const setActiveSection = useCallback((section: AppSection) => {
    workbenchReturnSeqRef.current += 1;
    setSettingsOpen(false);
    setSection(section);
  }, []);
  const clearActiveTutorSession = useCallback(() => {
    workbenchReturnSeqRef.current += 1;
    activeTutorSessionRef.current = null;
  }, []);
  const handleActiveTutorSessionChange = useCallback((session: ActiveTutorSession | null) => {
    if (!session) {
      activeTutorSessionRef.current = null;
      return;
    }
    activeTutorSessionRef.current = {
      ...session,
      storeGeneration: getStoreGeneration(),
    };
  }, []);
  useEffect(
    () =>
      subscribeStoreGeneration(() => {
        clearActiveTutorSession();
      }),
    [clearActiveTutorSession],
  );
  const sectionDrafts = useSectionDrafts();
  const { leaveSection } = sectionDrafts;
  const [practicingOsce, setPracticingOsce] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [settingsTabSeq, setSettingsTabSeq] = useState(0);
  const [qbankRevision, setQbankRevision] = useState(0);
  const activeSectionRef = useRef<AppSection>(activeSection);
  activeSectionRef.current = activeSection;
  const {
    colorScheme: theme,
    surfaceMode,
    readingSerif: serifReading,
    uiFontScale: rawUiFontScale,
    save,
    notice,
    ready: prefsReady,
    context,
  } = useUiPrefs();
  const uiFontScale = normalizeUiFontScale(rawUiFontScale);
  const uiFontScaleRef = useRef<number>(uiFontScale);
  uiFontScaleRef.current = uiFontScale;
  const windowsPrefsRef = useRef<boolean>(context.windows);
  windowsPrefsRef.current = context.windows;
  useEffect(() => {
    if (!isTauri()) return;
    const update = () => {
      void invoke('library_pdf_index_visibility', { visible: !document.hidden }).catch(() => {});
    };
    document.addEventListener('visibilitychange', update);
    // A recreated Android WebView can inherit the previous view's paused Rust worker.
    window.addEventListener('pageshow', update);
    window.addEventListener('focus', update);
    update();
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pageshow', update);
      window.removeEventListener('focus', update);
    };
  }, []);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [paletteMounted, setPaletteMounted] = useState<boolean>(false);
  const paletteOpenRef = useRef<boolean>(paletteOpen);
  paletteOpenRef.current = paletteOpen;
  const [hideMobileChrome, setHideMobileChrome] = useState<boolean>(false);
  const [isExamFocused, setIsExamFocused] = useState<boolean>(false);
  const isExamFocusedRef = useRef(isExamFocused);
  isExamFocusedRef.current = isExamFocused;
  const [sessionOpening, setSessionOpening] = useState(false);
  const navigationLocked = isExamFocused || sessionOpening || examCheck !== 'ready' || !prefsReady;
  const navigationLockedRef = useRef(navigationLocked);
  navigationLockedRef.current = navigationLocked;
  const paletteActive = paletteOpen && !navigationLocked;
  useEffect(() => {
    if (paletteActive) setPaletteMounted(true);
  }, [paletteActive]);
  const [station, setStation] = useState<ResourceInitialTarget>();
  const [resourceReturnContext, setResourceReturnContext] = useState<ResourceReturnContext | null>(null);
  const [sessionActive, setSessionActive] = useState(false);
  const [activeSessionTitle, setActiveSessionTitle] = useState<string | null>(null);
  const [reviewFocus, setReviewFocus] = useState(false);

  const [activeBook, setActiveBook] = useState<LibraryBook | null>(null);
  const [initialBookId, setInitialBookId] = useState<string | null>(null);
  const [libraryMountKey, setLibraryMountKey] = useState<number>(0);
  const [restoreMountKey, setRestoreMountKey] = useState<number>(() => getStoreGeneration());
  const [jumpTarget, setJumpTarget] = useState<LibraryJumpTarget | null>(null);
  const [selectedQuestionId, setSelectedQuestionId] = useState<number | null>(null);
  const [previewInitialChecked, setPreviewInitialChecked] = useState<boolean>(false);
  const [selectedFlashcardId, setSelectedFlashcardId] = useState<string | null>(null);
  const [initialCardSeq, setInitialCardSeq] = useState(0);
  const [initialSessionId, setInitialSessionId] = useState<string | null>(null);
  const [initialSessionOrdinal, setInitialSessionOrdinal] = useState<number | null>(null);
  const [libraryReturnContext, setLibraryReturnContext] = useState<WorkbenchReturnContext | null>(null);
  const [workbenchReturnLibrary, setWorkbenchReturnLibrary] = useState<LibraryBookReturnContext | null>(null);
  const [initialSessionSeq, setInitialSessionSeq] = useState<number>(0);
  const [launchPreset, setLaunchPreset] = useState<WorkbenchLaunchPreset | null>(null);
  const dashboardStateRef = useRef<DashboardUiState | null>(null);
  const [navBadges, setNavBadges] = useState<Partial<Record<AppSection, number>> | undefined>(
    undefined,
  );
  const [dashboardExamInProgress, setDashboardExamInProgress] = useState(false);
  const badgeRefreshSeqRef = useRef(0);
  const [dashboardRefreshSeq, setDashboardRefreshSeq] = useState(0);
  const [appNotice, setAppNotice] = useState<string | null>(null);
  const appNoticeTimerRef = useRef<number | null>(null);
  const appUnmountedRef = useRef(false);
  const dataRefreshQueuedRef = useRef(false);
  const dataRefreshBadgesOnlyRef = useRef(false);
  const dashboardLaunchBusyRef = useRef(false);

  useEffect(() => {
    appUnmountedRef.current = false;
    return () => {
      appUnmountedRef.current = true;
      if (appNoticeTimerRef.current !== null) {
        window.clearTimeout(appNoticeTimerRef.current);
        appNoticeTimerRef.current = null;
      }
    };
  }, []);

  const showAppNotice = useCallback((message: string) => {
    setAppNotice(message);
    if (appNoticeTimerRef.current !== null) {
      window.clearTimeout(appNoticeTimerRef.current);
    }
    appNoticeTimerRef.current = window.setTimeout(() => {
      appNoticeTimerRef.current = null;
      setAppNotice((current) => (current === message ? null : current));
    }, 5000);
  }, []);

  const applyDashboardSnapshotToBadges = useCallback(
    (snapshot: DashboardSnapshot | null, expectedGeneration?: number) => {
      if (
        expectedGeneration !== undefined &&
        !isStoreGenerationCurrent(expectedGeneration)
      ) {
        return;
      }
      badgeRefreshSeqRef.current += 1;
      if (!snapshot) {
        setNavBadges(undefined);
        setDashboardExamInProgress(false);
        return;
      }
      setDashboardExamInProgress(isExamInProgress(snapshot));
      const next: Partial<Record<AppSection, number>> = {};
      if (snapshot.queue.qbankDueCount > 0) next.workbench = snapshot.queue.qbankDueCount;
      if (snapshot.queue.flashcardDueCount > 0) next.flashcards = snapshot.queue.flashcardDueCount;
      if ((snapshot.osce?.dueCount ?? 0) > 0) next.resources = snapshot.osce!.dueCount;
      setNavBadges(next);
    },
    [],
  );

  const handleDashboardSnapshotLoaded = useCallback(
    (snapshot: DashboardSnapshot) => {
      applyDashboardSnapshotToBadges(snapshot, restoreMountKey);
    },
    [applyDashboardSnapshotToBadges, restoreMountKey],
  );

  const refreshNavBadges = useCallback(() => {
    const seq = ++badgeRefreshSeqRef.current;
    const storeGen = getStoreGeneration();
    const tzOffsetMinutes = -new Date().getTimezoneOffset();
    if (typeof ashApi.dashboardGetSnapshot !== 'function') {
      setNavBadges(undefined);
      return;
    }
    void Promise.resolve(ashApi.dashboardGetSnapshot(tzOffsetMinutes)).then(
      (data) => {
        if (badgeRefreshSeqRef.current !== seq || !isStoreGenerationCurrent(storeGen)) return;
        applyDashboardSnapshotToBadges(data ?? null, storeGen);
      },
      () => {
        if (badgeRefreshSeqRef.current !== seq || !isStoreGenerationCurrent(storeGen)) return;
        setNavBadges(undefined);
      },
    );
  }, [applyDashboardSnapshotToBadges]);

  const notifyDataChanged = useCallback(
    (options?: { qbank?: boolean; badgesOnly?: boolean }) => {
      if (options?.qbank) {
        setQbankRevision((revision) => revision + 1);
      }
      if (options?.badgesOnly) {
        dataRefreshBadgesOnlyRef.current = true;
      }
      if (dataRefreshQueuedRef.current) {
        return;
      }
      dataRefreshQueuedRef.current = true;
      const queuedGen = getStoreGeneration();
      queueMicrotask(() => {
        dataRefreshQueuedRef.current = false;
        const badgesOnly = dataRefreshBadgesOnlyRef.current;
        dataRefreshBadgesOnlyRef.current = false;
        if (
          appUnmountedRef.current ||
          isExamFocusedRef.current ||
          !isStoreGenerationCurrent(queuedGen)
        ) {
          return;
        }
        if (!badgesOnly && activeSectionRef.current === 'dashboard') {
          setDashboardRefreshSeq((seq) => seq + 1);
        } else {
          refreshNavBadges();
        }
      });
    },
    [refreshNavBadges],
  );

  const handleFlashcardDueCountChange = useCallback((dueCount: number) => {
    setNavBadges((prev) => {
      const next: Partial<Record<AppSection, number>> = { ...(prev ?? {}) };
      if (dueCount > 0) {
        next.flashcards = dueCount;
      } else {
        delete next.flashcards;
      }
      return next;
    });
  }, []);

  const prevSessionActiveRef = useRef(sessionActive);
  useEffect(() => {
    const wasActive = prevSessionActiveRef.current;
    prevSessionActiveRef.current = sessionActive;
    if (wasActive && !sessionActive && !isExamFocused) {
      notifyDataChanged();
    }
  }, [sessionActive, isExamFocused, notifyDataChanged]);

  const prevIsExamFocusedRef = useRef(isExamFocused);
  useEffect(() => {
    const wasExam = prevIsExamFocusedRef.current;
    prevIsExamFocusedRef.current = isExamFocused;
    if (wasExam && !isExamFocused) {
      setDashboardExamInProgress(false);
      notifyDataChanged();
    }
  }, [isExamFocused, notifyDataChanged]);

  const prevReviewFocusRef = useRef(reviewFocus);
  useEffect(() => {
    const wasReview = prevReviewFocusRef.current;
    prevReviewFocusRef.current = reviewFocus;
    if (wasReview && !reviewFocus && !isExamFocused) {
      notifyDataChanged();
    }
  }, [reviewFocus, isExamFocused, notifyDataChanged]);

  const prevPracticingOsceRef = useRef(practicingOsce);
  useEffect(() => {
    const wasPracticing = prevPracticingOsceRef.current;
    prevPracticingOsceRef.current = practicingOsce;
    if (wasPracticing && !practicingOsce && !isExamFocused) {
      notifyDataChanged();
    }
  }, [practicingOsce, isExamFocused, notifyDataChanged]);

  const settingsTabRef = useRef<SettingsTab>(settingsTab);
  settingsTabRef.current = settingsTab;
  const activeBookRef = useRef<LibraryBook | null>(activeBook);
  activeBookRef.current = activeBook;
  const initialBookIdRef = useRef<string | null>(initialBookId);
  initialBookIdRef.current = initialBookId;
  const jumpTargetRef = useRef<LibraryJumpTarget | null>(jumpTarget);
  jumpTargetRef.current = jumpTarget;
  const selectedQuestionIdRef = useRef<number | null>(selectedQuestionId);
  selectedQuestionIdRef.current = selectedQuestionId;
  const previewInitialCheckedRef = useRef<boolean>(previewInitialChecked);
  previewInitialCheckedRef.current = previewInitialChecked;
  const selectedFlashcardIdRef = useRef<string | null>(selectedFlashcardId);
  selectedFlashcardIdRef.current = selectedFlashcardId;
  const initialSessionIdRef = useRef<string | null>(initialSessionId);
  initialSessionIdRef.current = initialSessionId;
  const initialSessionOrdinalRef = useRef<number | null>(initialSessionOrdinal);
  initialSessionOrdinalRef.current = initialSessionOrdinal;
  const activeWorkbenchContextRef = useRef<{
    reported: boolean;
    context: WorkbenchReturnContext | null;
    previewChecked: boolean;
  }>({ reported: false, context: null, previewChecked: false });

  const handleWorkbenchReturnContextChange = useCallback(
    (context: WorkbenchReturnContext | null, previewChecked = false) => {
      activeWorkbenchContextRef.current = {
        reported: context !== null || activeSectionRef.current === 'workbench',
        context,
        previewChecked,
      };
    },
    [],
  );

  // WebView có thể bị tạo lại trong lúc thi. Đọc phiên trước khi mở điều hướng.
  useEffect(() => {
    if (examCheck !== 'checking') return;
    let active = true;
    const recover = async () => {
      const [sessions, practice] = await Promise.all([
        ashApi.studyListSessions(200),
        ashApi.practiceGetSession(),
      ]);
      if (!active) return;
      const candidates = practice?.kind === 'practice'
        ? [practice.state.session, ...sessions] : sessions;
      const exam = candidates.find(s => s.mode === 'exam' && s.status === 'inProgress');
      if (exam) {
        setIsExamFocused(true);
        setInitialSessionId(exam.id);
        setInitialSessionOrdinal(null);
        setLibraryReturnContext(null);
        setWorkbenchReturnLibrary(null);
        setResourceReturnContext(null);
        setActiveSection('workbench');
      }
      setStoreLockError(null);
      setExamCheck('ready');
    };
    void recover().catch((err) => {
      if (!active) return;
      if (isStoreLockedError(err)) {
        setStoreLockError(formatRestoreErrorVi(err, { startupContext: true }));
        setSettingsTab('sync');
        setActiveSection('settings');
        setExamCheck('ready');
      } else {
        setExamCheck('failed');
      }
    });
    return () => { active = false; };
  }, [examCheck]);

  const safNoticePullingRef = useRef(false);
  const safNoticeClearSeqRef = useRef(0);
  const clearSafInterruptedNotice = useCallback(() => {
    safNoticeClearSeqRef.current += 1;
    setSafInterruptedNotice(null);
  }, []);
  const handleRestoreRejected = useCallback(
    (msg: string | null) => {
      setRestoreRejectedNotice(msg);
      if (msg === null) {
        clearSafInterruptedNotice();
      }
    },
    [clearSafInterruptedNotice],
  );
  useEffect(
    () => subscribeAndroidSafPickerStart(clearSafInterruptedNotice),
    [clearSafInterruptedNotice],
  );
  useEffect(() => {
    if (examCheck === 'checking' || !prefsReady) return;
    if (typeof ashApi.androidTakePendingSafNotice !== 'function') return;
    let active = true;
    const pull = () => {
      if (!active || appUnmountedRef.current || document.hidden || safNoticePullingRef.current) return;
      safNoticePullingRef.current = true;
      const clearSeqAtStart = safNoticeClearSeqRef.current;
      void Promise.resolve(ashApi.androidTakePendingSafNotice())
        .then((kind) => {
          // Lệnh lấy thông báo là đọc một lần rồi xóa: đã lấy thì vẫn phải hiển thị
          // kể cả khi effect chạy lại lúc lệnh đang chờ; chỉ bỏ qua khi App đã gỡ hẳn
          // hoặc người dùng đã bắt đầu một lượt chọn/lưu SAF mới.
          if (appUnmountedRef.current || safNoticeClearSeqRef.current !== clearSeqAtStart) return;
          const message = formatAndroidSafInterruptedNotice(kind);
          if (message) {
            setSafInterruptedNotice(message);
          }
        })
        .catch(() => {})
        .finally(() => {
          safNoticePullingRef.current = false;
        });
    };
    const onVisibility = () => {
      if (!document.hidden) pull();
    };
    pull();
    window.addEventListener('focus', pull);
    window.addEventListener('pageshow', pull);
    window.addEventListener('ash-saf-notice-ready', pull);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.removeEventListener('focus', pull);
      window.removeEventListener('pageshow', pull);
      window.removeEventListener('ash-saf-notice-ready', pull);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [examCheck, prefsReady]);

  useEffect(() => {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', theme);
    }
    document.documentElement.setAttribute('data-theme', theme);
    if (isTauri()) {
      void invoke('set_system_bar_theme', { theme }).catch(console.error);
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.dataset.surfaceMode = surfaceMode;
  }, [surfaceMode]);

  const windowTitleContext = (() => {
    if (examCheck !== 'ready' || !prefsReady || storeLockError !== null || settingsOpen) {
      return null;
    }
    if (activeSection === 'library') {
      return activeBook?.title ?? null;
    }
    if (activeSection === 'workbench') {
      return activeSessionTitle;
    }
    return null;
  })();

  const lastNativeTitleRef = useRef<string | null>(null);
  useEffect(() => {
    const formatted = formatWindowTitle(windowTitleContext);
    document.title = formatted;
    if (!context.windows) return;
    if (lastNativeTitleRef.current === formatted) return;
    lastNativeTitleRef.current = formatted;
    void invoke('set_window_title', { title: windowTitleContext }).catch(() => {});
  }, [context.windows, windowTitleContext]);

  useEffect(() => {
    if (!context.windows) return;
    const onContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented || allowsNativeContextMenu(event)) return;
      event.preventDefault();
    };
    window.addEventListener('contextmenu', onContextMenu);
    return () => {
      window.removeEventListener('contextmenu', onContextMenu);
    };
  }, [context.windows]);

  useEffect(() => {
    if (navigationLocked) setPaletteOpen(false);
    if (isExamFocused) {
      setLibraryReturnContext(null);
      setWorkbenchReturnLibrary(null);
      setResourceReturnContext(null);
    }
  }, [navigationLocked, isExamFocused]);

  const applySelectSection = useCallback(
    (
      nextSection: AppSection,
      tab: SettingsTab,
      resumeTutor: { sessionId: string; itemOrdinal: number } | null = null,
    ) => {
      setStation(undefined);
      setActiveSection(nextSection);
      if (nextSection === 'settings') {
        setSettingsTab(tab);
        setSettingsTabSeq((seq) => seq + 1);
      }
      setSelectedQuestionId(null);
      setPreviewInitialChecked(false);
      setSelectedFlashcardId(null);
      if (nextSection === 'workbench' && resumeTutor) {
        setInitialSessionId(resumeTutor.sessionId);
        setInitialSessionOrdinal(resumeTutor.itemOrdinal);
        setInitialSessionSeq(++sessionSeqRef.current);
      } else {
        setInitialSessionId(null);
        setInitialSessionOrdinal(null);
      }
      setLibraryReturnContext(null);
      setWorkbenchReturnLibrary(null);
      setResourceReturnContext(null);
      setLaunchPreset(null);
      if (nextSection === 'library') {
        setActiveBook(null);
        setInitialBookId(null);
        setJumpTarget(null);
        setLibraryMountKey((k) => k + 1);
      } else {
        setHideMobileChrome(false);
      }
      if (nextSection !== 'workbench') {
        setIsExamFocused(false);
        setActiveSessionTitle(null);
      }
    },
    [setActiveSection],
  );

  const verifyRememberedTutorSession = useCallback(
    async (
      remembered: RememberedTutorSession,
      seq: number,
    ): Promise<{ sessionId: string; itemOrdinal: number } | null> => {
      const gen = remembered.storeGeneration;
      const isStillCurrent = () =>
        !appUnmountedRef.current &&
        workbenchReturnSeqRef.current === seq &&
        isStoreGenerationCurrent(gen);
      if (!isStillCurrent()) return null;

      try {
        if (remembered.isPractice) {
          if (typeof ashApi.practiceGetSession !== 'function') return null;
          const res = await ashApi.practiceGetSession();
          if (!isStillCurrent()) return null;
          if (
            res?.kind !== 'practice' ||
            res.state.session.id !== remembered.sessionId ||
            res.state.session.mode !== 'tutor' ||
            (res.state.session.status !== 'inProgress' &&
              res.state.session.status !== 'paused')
          ) {
            return null;
          }
          const total = res.state.session.totalItems;
          const ordinal =
            remembered.itemOrdinal >= 1 && remembered.itemOrdinal <= total
              ? remembered.itemOrdinal
              : res.state.session.currentItemOrdinal;
          return { sessionId: res.state.session.id, itemOrdinal: ordinal };
        }

        if (typeof ashApi.studyGetSessionState !== 'function') return null;
        // Chỉ đọc trạng thái phiên Gia sư không kèm itemOrdinal để không ghi DB;
        // đi qua cổng thế hệ kho để tránh đọc trễ sau khi khôi phục dữ liệu.
        const res = await runStoreWrite(
          gen,
          () => ashApi.studyGetSessionState(remembered.sessionId),
          isStillCurrent,
        );
        if (!res.executed || !isStillCurrent()) return null;
        const dto = res.value;
        if (
          !dto ||
          dto.session.id !== remembered.sessionId ||
          dto.session.mode !== 'tutor' ||
          (dto.session.status !== 'inProgress' && dto.session.status !== 'paused')
        ) {
          return null;
        }
        const total = dto.session.totalItems;
        const ordinal =
          remembered.itemOrdinal >= 1 && remembered.itemOrdinal <= total
            ? remembered.itemOrdinal
            : dto.session.currentItemOrdinal;
        return { sessionId: dto.session.id, itemOrdinal: ordinal };
      } catch {
        return null;
      }
    },
    [],
  );

  const handleSelectSection = useCallback((nextSection: AppSection, tab: SettingsTab = 'general') => {
    if (hasBlockingProgress()) return;
    if (
      nextSection === 'workbench' &&
      activeSectionRef.current === 'workbench' &&
      !settingsOpenRef.current &&
      activeTutorSessionRef.current !== null &&
      isStoreGenerationCurrent(activeTutorSessionRef.current.storeGeneration)
    ) {
      workbenchReturnSeqRef.current += 1;
      return;
    }
    leaveSection(() => {
      if (navigationLockedRef.current || hasBlockingProgress()) {
        return;
      }
      const seq = ++workbenchReturnSeqRef.current;
      if (nextSection === 'workbench' && activeSectionRef.current !== 'workbench') {
        const remembered = activeTutorSessionRef.current;
        if (remembered) {
          if (!isStoreGenerationCurrent(remembered.storeGeneration)) {
            activeTutorSessionRef.current = null;
          } else {
            void verifyRememberedTutorSession(remembered, seq).then((verified) => {
              if (
                appUnmountedRef.current ||
                workbenchReturnSeqRef.current !== seq ||
                !isStoreGenerationCurrent(remembered.storeGeneration) ||
                navigationLockedRef.current ||
                hasBlockingProgress()
              ) {
                return;
              }
              if (!verified) {
                if (activeTutorSessionRef.current?.sessionId === remembered.sessionId) {
                  activeTutorSessionRef.current = null;
                }
                applySelectSection('workbench', tab, null);
                return;
              }
              applySelectSection('workbench', tab, verified);
            });
            return;
          }
        }
      }
      applySelectSection(nextSection, tab, null);
    });
  }, [applySelectSection, leaveSection, verifyRememberedTutorSession]);

  const handleOpenContentSettings = useCallback(() => {
    handleSelectSection('settings', 'content');
  }, [handleSelectSection]);

  useEffect(() => {
    const onCompositionStart = () => {
      composingRef.current = true;
    };
    const onCompositionEnd = () => {
      composingRef.current = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        windowsPrefsRef.current &&
        !event.isComposing &&
        event.keyCode !== 229 &&
        !composingRef.current
      ) {
        if (event.key === 'F5' && !event.altKey) {
          event.preventDefault();
          return;
        }
        if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'r') {
          event.preventDefault();
          return;
        }
      }
      if (event.repeat || event.defaultPrevented || document.querySelector('dialog[open]:not(.is-docked), .evidence-sheet.is-open') ||
          shouldIgnoreGlobalShortcut(event, document.activeElement, composingRef.current) ||
          (event.target instanceof Element && shouldIgnoreGlobalShortcut(event, event.target, false))) {
        return;
      }
      if (isGlobalChordShortcut(event, 'k', composingRef.current)) {
        if (navigationLockedRef.current) {
          return;
        }
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
        return;
      }
      if (
        windowsPrefsRef.current &&
        (event.ctrlKey || event.metaKey) &&
        !event.altKey &&
        !paletteOpenRef.current &&
        document.querySelector('.pdf-reader') === null &&
        !(activeSectionRef.current === 'library' && activeBookRef.current !== null)
      ) {
        if (event.key === '=' || event.key === '+') {
          event.preventDefault();
          const next = stepUiFontScale(uiFontScaleRef.current, 1);
          if (next !== uiFontScaleRef.current) void save({ uiFontScale: next });
          return;
        }
        if (event.key === '-' || event.key === '_') {
          event.preventDefault();
          const next = stepUiFontScale(uiFontScaleRef.current, -1);
          if (next !== uiFontScaleRef.current) void save({ uiFontScale: next });
          return;
        }
        if (event.key === '0' && !event.shiftKey) {
          event.preventDefault();
          if (uiFontScaleRef.current !== UI_FONT_SCALE_DEFAULT) {
            void save({ uiFontScale: UI_FONT_SCALE_DEFAULT });
          }
          return;
        }
      }
      if (
        !event.shiftKey &&
        !navigationLockedRef.current &&
        !paletteOpenRef.current &&
        document.querySelector('dialog[open]:not(.is-docked)') === null &&
        /^[1-9]$/.test(event.key) && PRIMARY_NAV_ITEMS[Number(event.key) - 1] &&
        isAltChordShortcut(event, event.key, document.activeElement, composingRef.current)
      ) {
        event.preventDefault();
        handleSelectSection(PRIMARY_NAV_ITEMS[Number(event.key) - 1].id);
      }
    };

    window.addEventListener('compositionstart', onCompositionStart, true);
    window.addEventListener('compositionend', onCompositionEnd, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('compositionstart', onCompositionStart, true);
      window.removeEventListener('compositionend', onCompositionEnd, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [handleSelectSection, save]);

  const toggleTheme = useCallback(() => save({ colorScheme: theme === 'dark' ? 'light' : 'dark' }), [save, theme]);

  const toggleSerifReading = useCallback(() => save({ readingSerif: !serifReading }), [save, serifReading]);

  const handleOpenBookFromPalette = useCallback((bookId: string) => leaveSection(() => {
    if (navigationLockedRef.current) {
      return;
    }
    setActiveBook(null);
    setJumpTarget(null);
    setInitialBookId(bookId);
    setLibraryMountKey((k) => k + 1);
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    setActiveSection('library');
    setHideMobileChrome(false);
    setIsExamFocused(false);
  }), [leaveSection]);

  const handleJumpToLibrary = useCallback(
    (bookId: string, pageIndex: number, highlightId?: string | null, matchRects?: LibraryJumpTarget["matchRects"]) => leaveSection(() => {
      if (navigationLockedRef.current) {
        return;
      }
      setActiveBook(null);
      setInitialBookId(bookId);
      setJumpTarget({
        bookId,
        pageIndex,
        highlightId: highlightId ?? null,
        matchRects,
        seq: ++jumpSeqRef.current,
      });
      setSelectedQuestionId(null);
      setSelectedFlashcardId(null);
      setInitialSessionId(null);
      setInitialSessionOrdinal(null);
      setLibraryReturnContext(null);
      setWorkbenchReturnLibrary(null);
      setResourceReturnContext(null);
      setLaunchPreset(null);
      setActiveSection('library');
      setHideMobileChrome(false);
      setIsExamFocused(false);
    }),
    [leaveSection],
  );

  const handleJumpToLibraryFromWorkbench = useCallback((
    bookId: string, pageIndex: number, highlightId?: string | null, returnContext?: WorkbenchReturnContext,
  ) => leaveSection(() => {
    if (navigationLockedRef.current) return;
    setActiveBook(null);
    setInitialBookId(bookId);
    setJumpTarget({ bookId, pageIndex, highlightId: highlightId ?? null, seq: ++jumpSeqRef.current });
    setLibraryReturnContext(returnContext ?? null);
    setWorkbenchReturnLibrary(null);
    setResourceReturnContext(null);
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLaunchPreset(null);
    setActiveSection('library');
    setHideMobileChrome(false);
    setIsExamFocused(false);
  }), [leaveSection]);

  // LibraryView đã kiểm tra bản nháp bằng requestLeave trước khi gọi callback này.
  const handleReturnToQuestionFromLibrary = useCallback(() => {
    if (navigationLockedRef.current || !libraryReturnContext) return;
    const ctx = libraryReturnContext;
    setLibraryReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setResourceReturnContext(null);
    setJumpTarget(null);
    setSelectedFlashcardId(null);
    setLaunchPreset(null);
    setIsExamFocused(false);
    setHideMobileChrome(false);
    if (ctx.kind === 'session') {
      setSelectedQuestionId(null);
      setInitialSessionId(ctx.sessionId);
      setInitialSessionOrdinal(ctx.itemOrdinal);
      setInitialSessionSeq(++sessionSeqRef.current);
    } else {
      clearActiveTutorSession();
      setInitialSessionId(null);
      setInitialSessionOrdinal(null);
      setSelectedQuestionId(ctx.questionId);
    }
    setActiveSection('workbench');
  }, [clearActiveTutorSession, libraryReturnContext, setActiveSection]);

  const handleOpenQuestionFromPalette = useCallback((questionId: number) => leaveSection(() => {
    if (activeSectionRef.current === 'workbench' && navigationLockedRef.current) {
      return;
    }
    clearActiveTutorSession();
    setSelectedQuestionId(questionId);
    setPreviewInitialChecked(false);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    if (activeSectionRef.current !== 'workbench') {
      setIsExamFocused(false);
    }
    setActiveSection('workbench');
    setHideMobileChrome(false);
  }), [clearActiveTutorSession, leaveSection, setActiveSection]);

  const handleOpenQuestionFromStudio = useCallback((questionId: number) => leaveSection(() => {
    if (navigationLockedRef.current) {
      return;
    }
    clearActiveTutorSession();
    setSelectedQuestionId(questionId);
    setPreviewInitialChecked(true);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    setIsExamFocused(false);
    setHideMobileChrome(false);
    setActiveSection('workbench');
  }), [clearActiveTutorSession, leaveSection, setActiveSection]);

  const handleOpenQuestionFromLibrary = useCallback(
    (questionId: number, context: LibraryBookReturnContext) => leaveSection(() => {
      if (navigationLockedRef.current) {
        return;
      }
      clearActiveTutorSession();
      setSelectedQuestionId(questionId);
      setPreviewInitialChecked(false);
      setSelectedFlashcardId(null);
      setInitialSessionId(null);
      setInitialSessionOrdinal(null);
      setLibraryReturnContext(null);
      setResourceReturnContext(null);
      setLaunchPreset(null);
      setWorkbenchReturnLibrary(context);
      setIsExamFocused(false);
      setHideMobileChrome(false);
      setActiveSection('workbench');
    }),
    [clearActiveTutorSession, leaveSection, setActiveSection],
  );

  const handleStartChapterTutorFromLibrary = useCallback(
    (questionIds: number[], context: LibraryBookReturnContext) => leaveSection(() => {
      if (navigationLockedRef.current || questionIds.length === 0) {
        return;
      }
      clearActiveTutorSession();
      const cappedIds = questionIds.slice(0, 20);
      setSelectedQuestionId(null);
      setPreviewInitialChecked(false);
      setSelectedFlashcardId(null);
      setInitialSessionId(null);
      setInitialSessionOrdinal(null);
      setLibraryReturnContext(null);
      setResourceReturnContext(null);
      setWorkbenchReturnLibrary(context);
      setLaunchPreset({
        mode: 'tutor',
        pool: 'all',
        questionIds: cappedIds,
        questionLimit: cappedIds.length,
        shuffle: false,
        keepCaseOrder: false,
        autoStart: true,
        seq: ++sessionSeqRef.current,
      });
      setIsExamFocused(false);
      setHideMobileChrome(false);
      setActiveSection('workbench');
    }),
    [clearActiveTutorSession, leaveSection, setActiveSection],
  );

  const handleOpenResourceFromLibrary = useCallback(
    (itemId: string, kind: ResourceKind, context: LibraryBookReturnContext) => leaveSection(() => {
      if (navigationLockedRef.current || isExamFocused || dashboardExamInProgress) {
        return;
      }
      clearActiveTutorSession();
      setResourceReturnContext({
        tab: 'library',
        label: 'Quay lại Thư viện',
        bookId: context.bookId,
        jumpTarget: {
          bookId: context.bookId,
          pageIndex: context.pageIndex,
          highlightId: null,
          seq: ++jumpSeqRef.current,
        },
      });
      setStation({ id: itemId, seq: ++resourceSeqRef.current });
      setSelectedQuestionId(null);
      setPreviewInitialChecked(false);
      setSelectedFlashcardId(null);
      setInitialSessionId(null);
      setInitialSessionOrdinal(null);
      setLibraryReturnContext(null);
      setWorkbenchReturnLibrary(null);
      setLaunchPreset(null);
      setHideMobileChrome(false);
      setIsExamFocused(false);
      setActiveSection(kind === 'osce' ? 'resources' : 'handbook');
    }),
    [clearActiveTutorSession, leaveSection, isExamFocused, dashboardExamInProgress, setActiveSection],
  );

  const handleReturnToLibraryFromWorkbench = useCallback(() => {
    if (navigationLockedRef.current || !workbenchReturnLibrary) {
      return;
    }
    const ctx = workbenchReturnLibrary;
    setWorkbenchReturnLibrary(null);
    setLibraryReturnContext(null);
    setResourceReturnContext(null);
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLaunchPreset(null);
    setInitialBookId(ctx.bookId);
    setJumpTarget({
      bookId: ctx.bookId,
      pageIndex: ctx.pageIndex,
      highlightId: null,
      seq: ++jumpSeqRef.current,
    });
    setIsExamFocused(false);
    setHideMobileChrome(false);
    setActiveSection('library');
  }, [workbenchReturnLibrary, setActiveSection]);

  const handleOpenFlashcardFromPalette = useCallback((flashcardId: string) => leaveSection(() => {
    if (navigationLockedRef.current) {
      return;
    }
    setSelectedQuestionId(null);
    setSelectedFlashcardId(flashcardId);
    setInitialCardSeq(seq => seq + 1);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    setActiveSection('flashcards');
    setHideMobileChrome(false);
    setIsExamFocused(false);
  }), [leaveSection]);

  const handleOpenResourceFromPalette = useCallback((itemId: string) => leaveSection(() => {
    if (navigationLockedRef.current) {
      return;
    }
    const currentTab = activeSectionRef.current;
    if (currentTab === 'library') {
      setResourceReturnContext({
        tab: 'library',
        label: 'Quay lại Thư viện',
        bookId: activeBookRef.current?.id ?? initialBookIdRef.current,
        jumpTarget: jumpTargetRef.current,
      });
    } else if (currentTab === 'workbench') {
      const live = activeWorkbenchContextRef.current;
      const liveCtx = live.context;
      setResourceReturnContext({
        tab: 'workbench',
        label: 'Quay lại Bàn học',
        sessionId:
          liveCtx?.kind === 'session'
            ? liveCtx.sessionId
            : live.reported
              ? null
              : initialSessionIdRef.current,
        sessionOrdinal:
          liveCtx?.kind === 'session'
            ? liveCtx.itemOrdinal
            : live.reported
              ? null
              : initialSessionOrdinalRef.current,
        questionId:
          liveCtx?.kind === 'preview'
            ? liveCtx.questionId
            : live.reported
              ? null
              : selectedQuestionIdRef.current,
        previewChecked:
          liveCtx?.kind === 'preview'
            ? live.previewChecked
            : live.reported
              ? false
              : previewInitialCheckedRef.current,
      });
    } else if (currentTab === 'flashcards') {
      setResourceReturnContext({
        tab: 'flashcards',
        label: 'Quay lại Thẻ ghi nhớ',
        flashcardId: selectedFlashcardIdRef.current,
      });
    } else if (currentTab === 'settings') {
      setResourceReturnContext({
        tab: 'settings',
        label: 'Quay lại Cài đặt',
        settingsTab: settingsTabRef.current,
      });
    } else if (currentTab === 'dashboard') {
      setResourceReturnContext({
        tab: 'dashboard',
        label: 'Quay lại Hôm nay',
      });
    }
    setStation({ id: itemId, seq: ++resourceSeqRef.current });
    setSelectedQuestionId(null);
    setPreviewInitialChecked(false);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLaunchPreset(null);
    setHideMobileChrome(false);
    setIsExamFocused(false);
    if (currentTab !== 'resources' && currentTab !== 'handbook') {
      setActiveSection('resources');
    } else {
      workbenchReturnSeqRef.current += 1;
      setSettingsOpen(false);
    }
  }), [leaveSection, setActiveSection]);

  const handleOpenQuickRecallFromDashboard = useCallback(() => leaveSection(() => {
    if (navigationLockedRef.current || isExamFocused || dashboardExamInProgress) {
      return;
    }
    setStation({ kind: 'quick_recall', seq: ++resourceSeqRef.current });
    setSelectedQuestionId(null);
    setPreviewInitialChecked(false);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    setHideMobileChrome(false);
    setIsExamFocused(false);
    setActiveSection('handbook');
  }), [leaveSection, isExamFocused, dashboardExamInProgress]);

  const handleOpenOsceFromDashboard = useCallback((stationId?: string) => leaveSection(() => {
    if (navigationLockedRef.current) {
      return;
    }
    setResourceReturnContext({
      tab: 'dashboard',
      label: 'Quay lại Hôm nay',
    });
    setStation(stationId ? { id: stationId, seq: ++resourceSeqRef.current } : undefined);
    setSelectedQuestionId(null);
    setPreviewInitialChecked(false);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setLaunchPreset(null);
    setHideMobileChrome(false);
    setIsExamFocused(false);
    setActiveSection('resources');
  }), [leaveSection]);

  // Resources đã gọi requestLeave trước khi thực thi callback này.
  const handleReturnFromResources = useCallback(() => {
    if (navigationLockedRef.current || !resourceReturnContext) {
      return;
    }
    const ctx = resourceReturnContext;
    setResourceReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setStation(undefined);
    setHideMobileChrome(false);
    setIsExamFocused(false);
    if (ctx.tab === 'library') {
      setActiveBook(null);
      setSelectedQuestionId(null);
      setPreviewInitialChecked(false);
      setSelectedFlashcardId(null);
      setInitialSessionId(null);
      setInitialSessionOrdinal(null);
      setLaunchPreset(null);
      setInitialBookId(ctx.bookId);
      setJumpTarget(ctx.jumpTarget);
      setLibraryMountKey((k) => k + 1);
      setActiveSection('library');
      return;
    }
    if (ctx.tab === 'workbench') {
      setSelectedFlashcardId(null);
      setLaunchPreset(null);
      if (ctx.sessionId) {
        setSelectedQuestionId(null);
        setPreviewInitialChecked(false);
        setInitialSessionId(ctx.sessionId);
        setInitialSessionOrdinal(ctx.sessionOrdinal);
        setInitialSessionSeq(++sessionSeqRef.current);
      } else {
        clearActiveTutorSession();
        setInitialSessionId(null);
        setInitialSessionOrdinal(null);
        setSelectedQuestionId(ctx.questionId);
        setPreviewInitialChecked(ctx.previewChecked);
      }
      setActiveSection('workbench');
      return;
    }
    if (ctx.tab === 'flashcards') {
      setSelectedQuestionId(null);
      setPreviewInitialChecked(false);
      setInitialSessionId(null);
      setInitialSessionOrdinal(null);
      setLaunchPreset(null);
      setSelectedFlashcardId(ctx.flashcardId);
      setInitialCardSeq(seq => seq + 1);
      setActiveSection('flashcards');
      return;
    }
    if (ctx.tab === 'settings') {
      setSelectedQuestionId(null);
      setPreviewInitialChecked(false);
      setSelectedFlashcardId(null);
      setInitialSessionId(null);
      setInitialSessionOrdinal(null);
      setLaunchPreset(null);
      setSettingsTab(ctx.settingsTab);
      setSettingsTabSeq((seq) => seq + 1);
      setActiveSection('settings');
      return;
    }
    setSelectedQuestionId(null);
    setPreviewInitialChecked(false);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLaunchPreset(null);
    setActiveSection('dashboard');
  }, [clearActiveTutorSession, resourceReturnContext, setActiveSection]);

  const launchDashboardQbankSession = useCallback(
    async (spec: {
      pool: QuestionPoolFilter;
      moduleExternalIds?: string[];
      lessonExternalIds?: string[];
      quickMode?: boolean;
      expectedCount: number | null;
    }) => {
      if (navigationLockedRef.current || dashboardLaunchBusyRef.current) {
        return;
      }
      const requestedLimit =
        spec.expectedCount !== null &&
        Number.isFinite(spec.expectedCount) &&
        spec.expectedCount >= 1
          ? Math.trunc(spec.expectedCount)
          : null;
      if (spec.expectedCount !== null && requestedLimit === null) {
        return;
      }

      const capturedGen = getStoreGeneration();
      let finalLimit: number | null = requestedLimit;
      let shortfallNotice: string | null = null;

      if (typeof ashApi.qbankCountMatchingQuestions === 'function') {
        dashboardLaunchBusyRef.current = true;
        try {
          const res = await ashApi.qbankCountMatchingQuestions({
            pool: spec.pool,
            moduleExternalIds: spec.moduleExternalIds ?? [],
            lessonExternalIds: spec.lessonExternalIds ?? [],
            difficulties: [],
            ...(spec.quickMode ? { quickMode: true } : {}),
          });
          if (
            appUnmountedRef.current ||
            navigationLockedRef.current ||
            !isStoreGenerationCurrent(capturedGen)
          ) {
            return;
          }
          if (res && Number.isFinite(res.matchedCount) && res.matchedCount >= 0) {
            const matched = Math.trunc(res.matchedCount);
            if (matched === 0) {
              notifyDataChanged();
              showAppNotice('Hiện không còn câu phù hợp. Đã cập nhật số liệu.');
              return;
            }
            if (requestedLimit !== null && matched < requestedLimit) {
              finalLimit = matched;
              shortfallNotice = `Hiện còn ${matched.toLocaleString('vi-VN')} câu`;
            }
          }
        } catch {
          if (
            appUnmountedRef.current ||
            navigationLockedRef.current ||
            !isStoreGenerationCurrent(capturedGen)
          ) {
            return;
          }
        } finally {
          dashboardLaunchBusyRef.current = false;
        }
      }

      clearActiveTutorSession();
      setSelectedQuestionId(null);
      setPreviewInitialChecked(false);
      setSelectedFlashcardId(null);
      setInitialSessionId(null);
      setInitialSessionOrdinal(null);
      setLibraryReturnContext(null);
      setWorkbenchReturnLibrary(null);
      setResourceReturnContext(null);
      setLaunchPreset({
        mode: 'tutor',
        pool: spec.pool,
        ...(spec.moduleExternalIds?.length ? { moduleExternalIds: spec.moduleExternalIds } : {}),
        ...(spec.lessonExternalIds?.length ? { lessonExternalIds: spec.lessonExternalIds } : {}),
        ...(spec.quickMode ? { quickMode: true } : {}),
        questionLimit: finalLimit,
        shuffle: true,
        keepCaseOrder: false,
        autoStart: true,
        seq: ++launchSeqRef.current,
      });
      setIsExamFocused(false);
      setHideMobileChrome(false);
      setActiveSection('workbench');
      if (shortfallNotice) {
        showAppNotice(shortfallNotice);
      }
    },
    [clearActiveTutorSession, notifyDataChanged, setActiveSection, showAppNotice],
  );

  const handleStartMcqDue = useCallback(
    (limit?: number) => {
      const safeLimit =
        limit !== undefined && Number.isFinite(limit) && limit >= 1
          ? Math.min(20, Math.trunc(limit))
          : 20;
      void launchDashboardQbankSession({
        pool: 'dueSrs',
        expectedCount: safeLimit,
      });
    },
    [launchDashboardQbankSession],
  );

  const handleQuickStudy = useCallback(
    (count: number) => {
      const safeCount = clampQuickStudyCount(count);
      if (safeCount < 1) {
        return;
      }
      void launchDashboardQbankSession({
        pool: 'dueSrs',
        quickMode: true,
        expectedCount: safeCount,
      });
    },
    [launchDashboardQbankSession],
  );

  const handleOpenWorkbenchDefault = useCallback(() => {
    if (navigationLockedRef.current) {
      return;
    }
    clearActiveTutorSession();
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    setIsExamFocused(false);
    setHideMobileChrome(false);
    setActiveSection('workbench');
  }, [clearActiveTutorSession, setActiveSection]);

  const handleResumeSessionFromDashboard = useCallback((sessionId: string) => {
    clearActiveTutorSession();
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setLaunchPreset(null);
    setInitialSessionId(sessionId);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setResourceReturnContext(null);
    setInitialSessionSeq(++sessionSeqRef.current);
    setIsExamFocused(false);
    setHideMobileChrome(false);
    setActiveSection('workbench');
  }, [clearActiveTutorSession, setActiveSection]);

  const handleOpenModuleFromDashboard = useCallback((moduleExternalId: string) => {
    if (navigationLockedRef.current) {
      return;
    }
    clearActiveTutorSession();
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setResourceReturnContext(null);
    setLaunchPreset({
      mode: 'tutor',
      pool: 'all',
      moduleExternalIds: [moduleExternalId],
      questionLimit: 20,
      shuffle: true,
      keepCaseOrder: false,
      autoStart: false,
      seq: ++launchSeqRef.current,
    });
    setIsExamFocused(false);
    setHideMobileChrome(false);
    setActiveSection('workbench');
  }, [clearActiveTutorSession, setActiveSection]);

  const handleStartLessonFromDashboard = useCallback(
    (request: LessonLaunchRequest) => {
      const safeLimit =
        request.questionLimit !== null &&
        Number.isFinite(request.questionLimit) &&
        request.questionLimit >= 1
          ? Math.trunc(request.questionLimit)
          : null;
      void launchDashboardQbankSession({
        pool: request.pool,
        moduleExternalIds: [request.moduleExternalId],
        lessonExternalIds: [request.lessonExternalId],
        expectedCount: safeLimit,
      });
    },
    [launchDashboardQbankSession],
  );

  const handleStartFlashcardsDue = useCallback(() => {
    if (navigationLockedRef.current) {
      return;
    }
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setWorkbenchReturnLibrary(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    setHideMobileChrome(false);
    setIsExamFocused(false);
    setActiveSection('flashcards');
  }, []);

  const handleOpenBookFromDashboard = useCallback(
    (bookId: string, pageIndex?: number, highlightId?: string | null) => {
      if (navigationLockedRef.current) {
        return;
      }
      if (typeof pageIndex === 'number') {
        handleJumpToLibrary(bookId, pageIndex, highlightId);
      } else {
        handleOpenBookFromPalette(bookId);
      }
    },
    [handleJumpToLibrary, handleOpenBookFromPalette],
  );

  const handleSettingsDataChanged = useCallback(
    (cause?: 'restore' | 'driveReset' | 'qbank', activeExamSessionId?: string | null) => {
      if (cause === 'qbank') {
        notifyDataChanged({ qbank: true });
        return;
      }
      if (cause !== 'restore' && cause !== 'driveReset') {
        notifyDataChanged();
        return;
      }
      const nextGeneration = invalidateStoreGeneration();
      clearActiveTutorSession();
      clearAllDrafts();
      activeWorkbenchContextRef.current = { reported: false, context: null, previewChecked: false };
      dashboardStateRef.current = null;
      badgeRefreshSeqRef.current += 1;
      setNavBadges(undefined);
      setDashboardExamInProgress(false);
      const wasLocked = storeLockErrorRef.current !== null;
      setStoreLockError(null);
      setRestoreRejectedNotice(null);
      clearSafInterruptedNotice();
      setSessionActive(false);
      setActiveSessionTitle(null);
      setReviewFocus(false);
      setPracticingOsce(false);
      setHideMobileChrome(false);
      setActiveBook(null);
      setInitialBookId(null);
      setJumpTarget(null);
      setSelectedQuestionId(null);
      setPreviewInitialChecked(false);
      setSelectedFlashcardId(null);
      setLibraryReturnContext(null);
      setWorkbenchReturnLibrary(null);
      setResourceReturnContext(null);
      setStation(undefined);
      setLaunchPreset(null);
      setLibraryMountKey((k) => k + 1);
      setRestoreMountKey(nextGeneration);
      if (activeExamSessionId) {
        setIsExamFocused(true);
        setInitialSessionId(activeExamSessionId);
        setInitialSessionOrdinal(null);
        setInitialSessionSeq(++sessionSeqRef.current);
        setActiveSection('workbench');
      } else {
        setIsExamFocused(false);
        setInitialSessionId(null);
        setInitialSessionOrdinal(null);
        if (wasLocked) {
          setActiveSection('settings');
          notifyDataChanged({ badgesOnly: true });
        } else if (activeSectionRef.current !== 'dashboard') {
          notifyDataChanged({ badgesOnly: true });
        }
      }
    },
    [clearActiveTutorSession, clearSafInterruptedNotice, notifyDataChanged, setActiveSection],
  );

  const handleRecoveryRequired = useCallback((errMsg: string) => {
    clearActiveTutorSession();
    setStoreLockError(formatRestoreErrorVi(errMsg, { startupContext: true }));
    setSettingsTab('sync');
    setActiveSection('settings');
  }, [clearActiveTutorSession, setActiveSection]);

  useBackNavigation(() => {
    if (navigationLocked || storeLockError) return true;
    if (activeSection === 'dashboard') return false;
    handleSelectSection('dashboard');
    return true;
  });
  useAndroidAxReset(examCheck !== 'checking' && prefsReady);

  const restoreRejectedBanner = (restoreRejectedNotice || safInterruptedNotice) && (
    <div className="fixed top-14 inset-x-3 z-(--z-front) mx-auto flex w-fit max-w-full flex-col items-center gap-2">
      {restoreRejectedNotice && (
        <div
          role="alert"
          data-testid="restore-rejected-notice"
          className="flex w-fit max-w-full items-center gap-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 py-2 text-body text-[var(--text-primary)] shadow-md"
        >
          <span>{restoreRejectedNotice}</span>
          <button
            type="button"
            className="ash-btn min-h-touch shrink-0"
            data-variant="ghost"
            onClick={() => setRestoreRejectedNotice(null)}
          >
            Đóng
          </button>
        </div>
      )}
      {safInterruptedNotice && (
        <div
          role="alert"
          data-testid="saf-interrupted-notice"
          className="flex w-fit max-w-full items-center gap-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 py-2 text-body text-[var(--text-primary)] shadow-md"
        >
          <span>{safInterruptedNotice}</span>
          <button
            type="button"
            className="ash-btn min-h-touch shrink-0"
            data-variant="ghost"
            onClick={() => setSafInterruptedNotice(null)}
          >
            Đóng
          </button>
        </div>
      )}
    </div>
  );
  const activeNotice = appNotice ?? notice;
  const preferenceNotice = activeNotice && (
    <div
      role="status"
      className="pointer-events-none fixed top-14 inset-x-3 z-(--z-front) mx-auto w-fit max-w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 py-2 text-body text-[var(--text-primary)] shadow-md"
    >
      {activeNotice}
    </div>
  );
  if (examCheck === 'checking' || !prefsReady) return (
    <main>
      <p role="status">{examCheck === 'checking' ? 'Đang kiểm tra phiên thi…' : 'Đang đọc tùy chọn giao diện…'}</p>
      {preferenceNotice}
    </main>
  );
  if (examCheck === 'failed') return (
    <main className="p-6">
      {restoreRejectedBanner}
      {preferenceNotice}
      <p role="alert">Chưa kiểm tra được phiên thi đang làm.</p>
      <button
        type="button"
        className="ash-btn min-h-touch"
        data-variant="secondary"
        onClick={() => setExamCheck('checking')}
      >
        Thử lại
      </button>
    </main>
  );

  if (storeLockError !== null) {
    return (
      <main data-testid="app-rescue-mode" className="mx-auto max-w-3xl p-6">
        {restoreRejectedBanner}
        {preferenceNotice}
        <Suspense fallback={sectionFallback}>
          <LazySyncAndBackupPanel
            rescueMode={true}
            rescueNotice={storeLockError}
            onDataChanged={handleSettingsDataChanged}
            onRecoveryRequired={handleRecoveryRequired}
            onRestoreRejected={handleRestoreRejected}
          />
        </Suspense>
      </main>
    );
  }

  let breadcrumbTitle = 'Bàn học';
  let breadcrumbSub: string | undefined;

  if (activeSection === 'library') {
    breadcrumbTitle = 'Thư viện';
    breadcrumbSub = activeBook?.title;
  } else if (activeSection === 'flashcards') {
    breadcrumbTitle = 'Thẻ ghi nhớ';
  } else if (activeSection === 'resources') {
    breadcrumbTitle = 'Lưu đồ OSCE';
  } else if (activeSection === 'handbook') {
    breadcrumbTitle = 'Sổ tay';
  } else if (activeSection === 'settings') {
    breadcrumbTitle = 'Cài đặt';
  } else if (activeSection === 'dashboard') {
    breadcrumbTitle = 'Hôm nay';
  }

  const effectiveHideMobileChrome =
    (activeSection === 'library' && hideMobileChrome) ||
    (activeSection === 'flashcards' && reviewFocus) ||
    (activeSection === 'resources' && practicingOsce) ||
    (activeSection === 'workbench' && (sessionActive || isExamFocused));

  const renderSettingsView = (notifyRestore?: (kind: RestoreNoticeKind) => void) => (
    <LazySettingsView
      inDialog={settingsOpen}
      initialTab={settingsTab}
      settingsTabSeq={settingsTabSeq}
      onTabChange={setSettingsTab}
      theme={theme}
      surfaceMode={surfaceMode}
      onSurfaceModeChange={next => save({ surfaceMode: next })}
      onToggleTheme={toggleTheme}
      serifReading={serifReading}
      onToggleSerif={toggleSerifReading}
      rescueMode={storeLockError !== null}
      rescueNotice={storeLockError}
      onDataChanged={(cause, sessionId) => {
        if (cause === 'restore' || cause === 'driveReset') notifyRestore?.(cause);
        handleSettingsDataChanged(cause, sessionId);
      }}
      onRecoveryRequired={handleRecoveryRequired}
      onRestoreRejected={handleRestoreRejected}
    />
  );
  const shell = (
    <AppShell
      activeSection={activeSection}
      onSelectSection={handleSelectSection}
      onOpenTopbarSettings={() => {
        if (navigationLockedRef.current || effectiveHideMobileChrome || activeSection === 'settings') return;
        if (sectionDrafts.checkDrafts() === 'busy') return;
        setSettingsOpen(true);
        setSettingsTab('general');
        setSettingsTabSeq(seq => seq + 1);
      }}
      settingsOverlay={settingsOpen ? {
        content: (notifyRestore) => (
          <>
            <Suspense fallback={sectionFallback}>{renderSettingsView(notifyRestore)}</Suspense>
            {restoreRejectedBanner}
            {preferenceNotice}
          </>
        ),
        onClose: closeSettings,
      } : undefined}
      theme={theme}
      surfaceMode={surfaceMode}
      syncPanelOpen={(settingsOpen || activeSection === 'settings') && settingsTab === 'sync'}
      onToggleTheme={toggleTheme}
      serifReading={serifReading}
      onToggleSerif={toggleSerifReading}
      hideMobileChrome={effectiveHideMobileChrome}
      commandPaletteLocked={navigationLocked}
      onOpenCommandPalette={() => {
        if (navigationLockedRef.current || hasBlockingProgress()) {
          return;
        }
        setPaletteOpen(true);
      }}
      breadcrumbTitle={breadcrumbTitle}
      breadcrumbSub={breadcrumbSub}
      navBadges={
        navigationLocked || isExamFocused || dashboardExamInProgress ? undefined : navBadges
      }
    >
      <SectionDrafts.Provider key={restoreMountKey} value={sectionDrafts}>
        {(activeSection === 'resources' || activeSection === 'handbook') && !isExamFocused && (
          <Suspense fallback={sectionFallback}>
            <LazyResources
              mode={activeSection === 'handbook' ? 'handbook' : 'osce'}
              onModeChange={(nextMode) =>
                handleSelectSection(nextMode === 'handbook' ? 'handbook' : 'resources')
              }
              onTabSynced={(resolved) =>
                setSection((cur) =>
                  cur === 'resources' || cur === 'handbook'
                    ? resolved === 'handbook'
                      ? 'handbook'
                      : 'resources'
                    : cur,
                )
              }
              initial={station}
              onPracticeChange={setPracticingOsce}
              onDataChanged={notifyDataChanged}
              openBook={handleJumpToLibrary}
              exit={() => handleSelectSection('dashboard')}
              returnContextLabel={resourceReturnContext?.label ?? null}
              onReturnToContext={resourceReturnContext ? handleReturnFromResources : undefined}
            />
          </Suspense>
        )}
        {activeSection === 'workbench' && (
          <Suspense fallback={sectionFallback}>
            <LazyWorkbenchView
              qbankRevision={settingsOpen ? null : qbankRevision}
              selectedQuestionId={selectedQuestionId}
              initialPreviewChecked={previewInitialChecked}
              onSelectQuestionId={(id) => {
                setSelectedQuestionId(id);
                setPreviewInitialChecked(false);
              }}
              initialSessionId={initialSessionId}
              initialSessionOrdinal={initialSessionOrdinal}
              initialSessionSeq={initialSessionSeq}
              initialLaunchPreset={launchPreset}
              onJumpToLibrary={handleJumpToLibraryFromWorkbench}
              onOpenFlashcard={handleOpenFlashcardFromPalette}
              onOpenLibrary={() => handleSelectSection('library')}
              onOpenResource={handleOpenResourceFromPalette}
              onOpenSettings={handleOpenContentSettings}
              activeLibraryBookId={activeBook?.id ?? null}
              onSessionModeChange={setSessionActive}
              onActiveSessionTitleChange={setActiveSessionTitle}
              onSessionOpeningChange={setSessionOpening}
              onFocusedModeChange={setIsExamFocused}
              onReturnContextChange={handleWorkbenchReturnContextChange}
              onActiveTutorSessionChange={handleActiveTutorSessionChange}
              onDataChanged={notifyDataChanged}
              onAutoStartShortfall={(actualCount) => {
                showAppNotice(`Hiện còn ${actualCount.toLocaleString('vi-VN')} câu`);
              }}
              onAutoStartEmpty={() => {
                clearActiveTutorSession();
                setLaunchPreset(null);
                setActiveSection('dashboard');
                notifyDataChanged();
                showAppNotice('Hiện không còn câu phù hợp. Đã cập nhật số liệu.');
              }}
              returnLibraryContext={workbenchReturnLibrary}
              onReturnToLibrary={handleReturnToLibraryFromWorkbench}
              onDismissReturnToLibrary={() => setWorkbenchReturnLibrary(null)}
            />
          </Suspense>
        )}

        {activeSection === 'library' && (
          <Suspense fallback={sectionFallback}>
            <LazyLibraryView
              key={libraryMountKey}
              initialBookId={initialBookId}
              jumpTarget={jumpTarget}
              returnToQuestion={libraryReturnContext}
              onReturnToQuestion={handleReturnToQuestionFromLibrary}
              onDismissReturnToQuestion={() => setLibraryReturnContext(null)}
              onActiveBookChange={setActiveBook}
              onOpenQuestionFromBook={handleOpenQuestionFromLibrary}
              onOpenFlashcardFromBook={handleOpenFlashcardFromPalette}
              onOpenResourceFromBook={handleOpenResourceFromLibrary}
              onStartChapterTutorFromBook={handleStartChapterTutorFromLibrary}
              isStrictExam={isExamFocused || dashboardExamInProgress}
              onDataChanged={notifyDataChanged}
              hideMobileChrome={hideMobileChrome}
              onToggleMobileChrome={() => setHideMobileChrome((prev) => !prev)}
              onSetMobileChromeHidden={setHideMobileChrome}
            />
          </Suspense>
        )}

        {activeSection === 'flashcards' && (
          <Suspense fallback={sectionFallback}>
            <LazyFlashcardsView
              onOpenStation={(id) => {
                handleSelectSection('resources');
                setStation({ id, seq: ++resourceSeqRef.current });
              }}
              onReviewFocus={setReviewFocus}
              onDueCountChange={handleFlashcardDueCountChange}
              onDataChanged={notifyDataChanged}
              initialCardId={selectedFlashcardId}
              initialCardSeq={initialCardSeq}
              onJumpToQuestion={handleOpenQuestionFromPalette}
              onJumpToLibrary={handleJumpToLibrary}
            />
          </Suspense>
        )}

        {activeSection === 'dashboard' && (
          <DashboardView
            onOpenResources={() => handleSelectSection('resources')}
            onOpenQuickRecall={handleOpenQuickRecallFromDashboard}
            onOpenOsce={handleOpenOsceFromDashboard}
            onStartMcqDue={handleStartMcqDue}
            onStartFlashcardsDue={handleStartFlashcardsDue}
            onOpenWorkbenchDefault={handleOpenWorkbenchDefault}
            onResumeSession={handleResumeSessionFromDashboard}
            onOpenModule={handleOpenModuleFromDashboard}
            onStartLesson={handleStartLessonFromDashboard}
            onOpenBook={handleOpenBookFromDashboard}
            onOpenSettings={handleOpenContentSettings}
            onOpenLibrary={() => handleSelectSection('library')}
            onQuickStudy={handleQuickStudy}
            onOpenQuestion={handleOpenQuestionFromStudio}
            onSnapshotLoaded={handleDashboardSnapshotLoaded}
            onDataChanged={notifyDataChanged}
            refreshSeq={dashboardRefreshSeq}
            isStrictExam={isExamFocused}
            persistedStateRef={dashboardStateRef}
          />
        )}
      </SectionDrafts.Provider>

      {activeSection === 'settings' && (
        <Suspense fallback={sectionFallback}>{renderSettingsView()}</Suspense>
      )}
      {!settingsOpen && restoreRejectedBanner}
      {!settingsOpen && preferenceNotice}

      {(paletteMounted || paletteActive) && (
        <Suspense fallback={null}>
          <LazyCommandPalette
            onOpenContentSettings={handleOpenContentSettings}
            isOpen={paletteActive}
            onClose={() => setPaletteOpen(false)}
            onSelectSection={handleSelectSection}
            onOpenPage={(id, page, highlight, rects) => {
              handleJumpToLibrary(id, page, highlight, rects);
              setPaletteOpen(false);
            }}
            onOpenBook={handleOpenBookFromPalette}
            onOpenQuestion={handleOpenQuestionFromPalette}
            onOpenFlashcard={handleOpenFlashcardFromPalette}
            onOpenResource={handleOpenResourceFromPalette}
            onToggleTheme={toggleTheme}
            onToggleSerif={toggleSerifReading}
            theme={theme}
            serifReading={serifReading}
            strictExam={isExamFocused}
            onDataChanged={notifyDataChanged}
          />
        </Suspense>
      )}
    </AppShell>
  );
  return <UiPrefsContext.Provider value={context}>{shell}</UiPrefsContext.Provider>;
}

export default App;
