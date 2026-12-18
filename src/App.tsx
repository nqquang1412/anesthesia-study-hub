import { useBackNavigation } from './app/backStack';
import { Activity, useCallback, useEffect, useRef, useState } from 'react';
import { SectionDrafts, useSectionDrafts } from './app/ConfirmDialog';
import { AppShell, PRIMARY_NAV_ITEMS, type AppSection } from './app/AppShell';
import { AndroidGoalContext, useUiPrefs } from './lib/uiPrefs';
import { CommandPalette } from './app/CommandPalette';
import { Resources, type ResourceInitialTarget } from './features/resources/Resources';
import { DashboardView } from './features/dashboard/DashboardView';
import { FlashcardsView } from './features/flashcards/FlashcardsView';
import { type LibraryJumpTarget, LibraryView } from './features/library/LibraryView';
import { SettingsView, type SettingsTab } from './features/settings/SettingsView';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  WorkbenchView,
  type WorkbenchLaunchPreset,
  type WorkbenchReturnContext,
} from './features/workbench/WorkbenchView';
import {
  isAltChordShortcut,
  isGlobalChordShortcut,
  shouldIgnoreGlobalShortcut,
} from './lib/keyboard';
import { ashApi, type LibraryBook } from './lib/tauriApi';
import { formatRestoreErrorVi, isStoreLockedError } from './lib/restoreErrors';
import { SyncAndBackupPanel } from './features/settings/SyncAndBackupPanel';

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
  const [studySection, setStudySection] = useState<AppSection>('dashboard');
  const [settingsOverlay, setSettingsOverlay] = useState<{
    trigger: HTMLButtonElement;
    dirty: boolean;
  } | null>(null);
  const activeSection = settingsOverlay ? 'settings' : studySection;
  const setActiveSection = useCallback((section: AppSection) => {
    setSettingsOverlay(null);
    setStudySection(section);
  }, []);
  const sectionDrafts = useSectionDrafts(!!settingsOverlay?.dirty);
  const { leaveSection } = sectionDrafts;
  const [practicingOsce, setPracticingOsce] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('general');
  const [settingsTabSeq, setSettingsTabSeq] = useState(0);
  const activeSectionRef = useRef<AppSection>(activeSection);
  activeSectionRef.current = activeSection;
  const { colorScheme: theme, surfaceMode, readingSerif: serifReading, save, notice, androidGoal } = useUiPrefs();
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
  const paletteOpenRef = useRef<boolean>(paletteOpen);
  paletteOpenRef.current = paletteOpen;
  const [hideMobileChrome, setHideMobileChrome] = useState<boolean>(false);
  const [isExamFocused, setIsExamFocused] = useState<boolean>(false);
  const [sessionOpening, setSessionOpening] = useState(false);
  const navigationLocked = isExamFocused || sessionOpening || examCheck !== 'ready';
  const navigationLockedRef = useRef(navigationLocked);
  navigationLockedRef.current = navigationLocked;
  const [station, setStation] = useState<ResourceInitialTarget>();
  const [resourceReturnContext, setResourceReturnContext] = useState<ResourceReturnContext | null>(null);
  const [sessionActive, setSessionActive] = useState(false);
  const [reviewFocus, setReviewFocus] = useState(false);
  const [workbenchSplitOpen, setWorkbenchSplitOpen] = useState<boolean>(false);

  const [activeBook, setActiveBook] = useState<LibraryBook | null>(null);
  const [initialBookId, setInitialBookId] = useState<string | null>(null);
  const [libraryMountKey, setLibraryMountKey] = useState<number>(0);
  const [jumpTarget, setJumpTarget] = useState<LibraryJumpTarget | null>(null);
  const [selectedQuestionId, setSelectedQuestionId] = useState<number | null>(null);
  const [previewInitialChecked, setPreviewInitialChecked] = useState<boolean>(false);
  const [selectedFlashcardId, setSelectedFlashcardId] = useState<string | null>(null);
  const [initialCardSeq, setInitialCardSeq] = useState(0);
  const [initialSessionId, setInitialSessionId] = useState<string | null>(null);
  const [initialSessionOrdinal, setInitialSessionOrdinal] = useState<number | null>(null);
  const [libraryReturnContext, setLibraryReturnContext] = useState<WorkbenchReturnContext | null>(null);
  const [initialSessionSeq, setInitialSessionSeq] = useState<number>(0);
  const [launchPreset, setLaunchPreset] = useState<WorkbenchLaunchPreset | null>(null);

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

  useEffect(() => {
    if (navigationLocked) setPaletteOpen(false);
    if (isExamFocused) {
      setLibraryReturnContext(null);
      setResourceReturnContext(null);
    }
  }, [navigationLocked, isExamFocused]);

  const handleSelectSection = useCallback((nextSection: AppSection, tab: SettingsTab = 'general') => {
    if (settingsOverlay && nextSection === studySection) {
      setSettingsOverlay(null);
      return;
    }
    leaveSection(() => {
      if (navigationLockedRef.current) {
        return;
      }
      setStation(undefined);
      setActiveSection(nextSection);
      if (nextSection === 'settings') {
        setSettingsTab(tab);
        setSettingsTabSeq((seq) => seq + 1);
      }
      setSelectedQuestionId(null);
      setPreviewInitialChecked(false);
      setSelectedFlashcardId(null);
      setInitialSessionId(null);
      setInitialSessionOrdinal(null);
      setLibraryReturnContext(null);
      setResourceReturnContext(null);
      setLaunchPreset(null);
      if (nextSection === 'library') {
        setInitialBookId(null);
        setJumpTarget(null);
        setLibraryMountKey((k) => k + 1);
      } else {
        setHideMobileChrome(false);
      }
      if (nextSection !== 'workbench') {
        setIsExamFocused(false);
        setWorkbenchSplitOpen(false);
      }
    });
  }, [leaveSection, settingsOverlay, studySection]);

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
  }, [handleSelectSection]);

  const toggleTheme = useCallback(() => save({ colorScheme: theme === 'dark' ? 'light' : 'dark' }), [save, theme]);

  const toggleSerifReading = useCallback(() => save({ readingSerif: !serifReading }), [save, serifReading]);

  const handleOpenBookFromPalette = useCallback((bookId: string) => leaveSection(() => {
    if (navigationLockedRef.current) {
      return;
    }
    setJumpTarget(null);
    setInitialBookId(bookId);
    setLibraryMountKey((k) => k + 1);
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    setActiveSection('library');
    setHideMobileChrome(false);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
  }), [leaveSection]);

  const handleJumpToLibrary = useCallback(
    (bookId: string, pageIndex: number, highlightId?: string | null, matchRects?: LibraryJumpTarget["matchRects"]) => leaveSection(() => {
      if (navigationLockedRef.current) {
        return;
      }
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
    setResourceReturnContext(null);
      setLaunchPreset(null);
      setActiveSection('library');
      setHideMobileChrome(false);
      setIsExamFocused(false);
      setWorkbenchSplitOpen(false);
    }),
    [leaveSection],
  );

  const handleJumpToLibraryFromWorkbench = useCallback((
    bookId: string, pageIndex: number, highlightId?: string | null, returnContext?: WorkbenchReturnContext,
  ) => leaveSection(() => {
    if (navigationLockedRef.current) return;
    setInitialBookId(bookId);
    setJumpTarget({ bookId, pageIndex, highlightId: highlightId ?? null, seq: ++jumpSeqRef.current });
    setLibraryReturnContext(returnContext ?? null);
    setResourceReturnContext(null);
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLaunchPreset(null);
    setActiveSection('library');
    setHideMobileChrome(false);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
  }), [leaveSection]);

  // LibraryView đã kiểm tra bản nháp bằng requestLeave trước khi gọi callback này.
  const handleReturnToQuestionFromLibrary = useCallback(() => {
    if (navigationLockedRef.current || !libraryReturnContext) return;
    const ctx = libraryReturnContext;
    setLibraryReturnContext(null);
    setResourceReturnContext(null);
    setJumpTarget(null);
    setSelectedFlashcardId(null);
    setLaunchPreset(null);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
    setHideMobileChrome(false);
    if (ctx.kind === 'session') {
      setSelectedQuestionId(null);
      setInitialSessionId(ctx.sessionId);
      setInitialSessionOrdinal(ctx.itemOrdinal);
      setInitialSessionSeq(++sessionSeqRef.current);
    } else {
      setInitialSessionId(null);
      setInitialSessionOrdinal(null);
      setSelectedQuestionId(ctx.questionId);
    }
    setActiveSection('workbench');
  }, [libraryReturnContext]);

  const handleOpenQuestionFromPalette = useCallback((questionId: number) => leaveSection(() => {
    if (activeSectionRef.current === 'workbench' && navigationLockedRef.current) {
      return;
    }
    setSelectedQuestionId(questionId);
    setPreviewInitialChecked(false);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    if (activeSectionRef.current !== 'workbench') {
      setIsExamFocused(false);
    }
    setActiveSection('workbench');
    setHideMobileChrome(false);
  }), [leaveSection]);

  const handleOpenQuestionFromStudio = useCallback((questionId: number) => leaveSection(() => {
    if (navigationLockedRef.current) {
      return;
    }
    setSelectedQuestionId(questionId);
    setPreviewInitialChecked(true);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
    setHideMobileChrome(false);
    setActiveSection('workbench');
  }), [leaveSection]);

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
    setResourceReturnContext(null);
    setLaunchPreset(null);
    setActiveSection('flashcards');
    setHideMobileChrome(false);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
  }), [leaveSection]);

  const handleOpenResourceFromPalette = useCallback((itemId: string) => leaveSection(() => {
    if (navigationLockedRef.current) {
      return;
    }
    const currentTab = activeSectionRef.current;
    if (currentTab === 'library') {
      setResourceReturnContext({
        tab: 'library',
        label: 'Quay lại Thư viện PDF',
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
        label: 'Quay lại Tổng quan',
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
    setWorkbenchSplitOpen(false);
    setActiveSection('resources');
  }), [leaveSection]);

  const handleOpenOsceFromDashboard = useCallback((stationId?: string) => leaveSection(() => {
    if (navigationLockedRef.current) {
      return;
    }
    setResourceReturnContext({
      tab: 'dashboard',
      label: 'Quay lại Tổng quan',
    });
    setStation(stationId ? { id: stationId, seq: ++resourceSeqRef.current } : undefined);
    setSelectedQuestionId(null);
    setPreviewInitialChecked(false);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setLaunchPreset(null);
    setHideMobileChrome(false);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
    setActiveSection('resources');
  }), [leaveSection]);

  // Resources đã gọi requestLeave trước khi thực thi callback này.
  const handleReturnFromResources = useCallback(() => {
    if (navigationLockedRef.current || !resourceReturnContext) {
      return;
    }
    const ctx = resourceReturnContext;
    setResourceReturnContext(null);
    setStation(undefined);
    setHideMobileChrome(false);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
    if (ctx.tab === 'library') {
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
  }, [resourceReturnContext]);

  const handleStartMcqDue = useCallback(() => {
    setSelectedQuestionId(null);
    setPreviewInitialChecked(false);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setResourceReturnContext(null);
    setLaunchPreset({
      mode: 'tutor',
      pool: 'dueSrs',
      questionLimit: 20,
      shuffle: true,
      keepCaseOrder: false,
      autoStart: true,
      seq: ++launchSeqRef.current,
    });
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
    setHideMobileChrome(false);
    setActiveSection('workbench');
  }, []);

  const handleQuickStudy = useCallback((count: 5 | 10) => {
    if (navigationLockedRef.current) {
      return;
    }
    setSelectedQuestionId(null);
    setPreviewInitialChecked(false);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setResourceReturnContext(null);
    setLaunchPreset({
      mode: 'tutor',
      pool: 'dueSrs',
      quickMode: true,
      questionLimit: count,
      shuffle: true,
      keepCaseOrder: false,
      autoStart: true,
      seq: ++launchSeqRef.current,
    });
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
    setHideMobileChrome(false);
    setActiveSection('workbench');
  }, []);

  const handleOpenWorkbenchDefault = useCallback(() => {
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
    setHideMobileChrome(false);
    setActiveSection('workbench');
  }, []);

  const handleResumeSessionFromDashboard = useCallback((sessionId: string) => {
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setLaunchPreset(null);
    setInitialSessionId(sessionId);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setResourceReturnContext(null);
    setInitialSessionSeq(++sessionSeqRef.current);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
    setHideMobileChrome(false);
    setActiveSection('workbench');
  }, []);

  const handleOpenModuleFromDashboard = useCallback((moduleExternalId: string) => {
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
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
    setWorkbenchSplitOpen(false);
    setHideMobileChrome(false);
    setActiveSection('workbench');
  }, []);

  const handleStartFlashcardsDue = useCallback(() => {
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setInitialSessionId(null);
    setInitialSessionOrdinal(null);
    setLibraryReturnContext(null);
    setResourceReturnContext(null);
    setLaunchPreset(null);
    setHideMobileChrome(false);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
    setActiveSection('flashcards');
  }, []);

  const handleOpenBookFromDashboard = useCallback(
    (bookId: string, pageIndex?: number) => {
      if (typeof pageIndex === 'number') {
        handleJumpToLibrary(bookId, pageIndex);
      } else {
        handleOpenBookFromPalette(bookId);
      }
    },
    [handleJumpToLibrary, handleOpenBookFromPalette],
  );

  const handleSettingsDataChanged = useCallback(
    (cause?: 'restore', activeExamSessionId?: string | null) => {
      if (cause !== 'restore') {
        return;
      }
      setStoreLockError(null);
      setActiveBook(null);
      setInitialBookId(null);
      setJumpTarget(null);
      setSelectedQuestionId(null);
      setPreviewInitialChecked(false);
      setSelectedFlashcardId(null);
      setLibraryReturnContext(null);
      setResourceReturnContext(null);
      setStation(undefined);
      setLaunchPreset(null);
      setLibraryMountKey((k) => k + 1);
      if (activeExamSessionId) {
        setIsExamFocused(true);
        setInitialSessionId(activeExamSessionId);
        setInitialSessionOrdinal(null);
        setInitialSessionSeq(++sessionSeqRef.current);
        setActiveSection('workbench');
      } else {
        setActiveSection('settings');
        setIsExamFocused(false);
        setInitialSessionId(null);
        setInitialSessionOrdinal(null);
      }
    },
    [],
  );

  const handleRecoveryRequired = useCallback((errMsg: string) => {
    setStoreLockError(formatRestoreErrorVi(errMsg, { startupContext: true }));
    setSettingsTab('sync');
    setActiveSection('settings');
  }, []);

  useBackNavigation(() => {
    if (navigationLocked || storeLockError) return true;
    if (settingsOverlay) {
      const { trigger } = settingsOverlay;
      setSettingsOverlay(null);
      requestAnimationFrame(() => {
        if (activeSectionRef.current === studySection && trigger.isConnected &&
            !trigger.closest('[inert], [hidden]') && document.activeElement === document.body) {
          trigger.focus({ preventScroll: true });
        }
      });
      return true;
    }
    if (activeSection === 'dashboard') return false;
    handleSelectSection('dashboard');
    return true;
  });

  if (examCheck === 'checking') return <main role="status">Đang kiểm tra phiên thi…</main>;
  if (examCheck === 'failed') return (
    <main className="p-6">
      <p role="alert">Chưa kiểm tra được phiên thi đang làm.</p>
      <button className="secondary-btn min-h-12" onClick={() => setExamCheck('checking')}>Thử lại</button>
    </main>
  );

  if (storeLockError !== null) {
    return (
      <main data-testid="app-rescue-mode" className="mx-auto max-w-3xl p-6">
        <SyncAndBackupPanel
          rescueMode={true}
          rescueNotice={storeLockError}
          onDataChanged={handleSettingsDataChanged}
          onRecoveryRequired={handleRecoveryRequired}
        />
      </main>
    );
  }

  let breadcrumbTitle = 'Luyện câu hỏi';
  let breadcrumbSub: string | undefined;

  if (activeSection === 'library') {
    breadcrumbTitle = 'Thư viện PDF';
    breadcrumbSub = activeBook?.title;
  } else if (activeSection === 'flashcards') {
    breadcrumbTitle = 'Thẻ ghi nhớ';
  } else if (activeSection === 'resources') {
    breadcrumbTitle = 'OSCE & Sổ tay';
  } else if (activeSection === 'settings') {
    breadcrumbTitle = 'Cài đặt';
  } else if (activeSection === 'dashboard') {
    breadcrumbTitle = 'Tổng quan';
  }

  const effectiveHideMobileChrome =
    (activeSection === 'library' && hideMobileChrome) ||
    (activeSection === 'flashcards' && reviewFocus) ||
    (activeSection === 'resources' && practicingOsce) ||
    (activeSection === 'workbench' && (sessionActive || isExamFocused));

  return (
    <AppShell
      activeSection={activeSection}
      onSelectSection={handleSelectSection}
      onOpenTopbarSettings={trigger => {
        if (navigationLockedRef.current || effectiveHideMobileChrome || activeSection === 'settings') return;
        // Activity tháo các effect khi ẩn. Giữ cờ nháp để bảo vệ cả lần đổi tab từ Cài đặt.
        const state = sectionDrafts.checkDrafts('cover');
        if (state === 'busy') return;
        if (studySection === 'workbench') {
          // Chỉ thiết lập có topbar. Không phát lại lệnh mở phiên vừa rời khi effect chạy lại.
          setInitialSessionId(null);
          setInitialSessionOrdinal(null);
        }
        setSettingsOverlay({ trigger, dirty: state === 'dirty' });
        setSettingsTab('general');
        setSettingsTabSeq(seq => seq + 1);
      }}
      theme={theme}
      surfaceMode={surfaceMode}
      syncPanelOpen={activeSection === 'settings' && settingsTab === 'sync'}
      onToggleTheme={toggleTheme}
      serifReading={serifReading}
      onToggleSerif={toggleSerifReading}
      hideMobileChrome={effectiveHideMobileChrome}
      autoCollapseSidebar={(activeSection === 'workbench' && workbenchSplitOpen) ||
          (activeSection === 'library' && activeBook !== null)}
      commandPaletteLocked={navigationLocked}
      onOpenCommandPalette={() => {
        if (navigationLockedRef.current) {
          return;
        }
        setPaletteOpen(true);
      }}
      breadcrumbTitle={breadcrumbTitle}
      breadcrumbSub={breadcrumbSub}
    >
      <SectionDrafts.Provider value={sectionDrafts}>
        <Activity mode={settingsOverlay ? 'hidden' : 'visible'}>
          {studySection === 'resources' && !isExamFocused && (
            <Resources
              initial={station}
              onPracticeChange={setPracticingOsce}
              openBook={handleJumpToLibrary}
              exit={() => handleSelectSection('dashboard')}
              returnContextLabel={resourceReturnContext?.label ?? null}
              onReturnToContext={resourceReturnContext ? handleReturnFromResources : undefined}
            />
          )}
          {studySection === 'workbench' && (
            <WorkbenchView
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
              onOpenSettings={handleOpenContentSettings}
              activeLibraryBookId={activeBook?.id ?? null}
              onSessionModeChange={setSessionActive}
              onSessionOpeningChange={setSessionOpening}
              onFocusedModeChange={setIsExamFocused}
              onSplitViewChange={setWorkbenchSplitOpen}
              onReturnContextChange={handleWorkbenchReturnContextChange}
            />
          )}

          {studySection === 'library' && (
            <LibraryView
              key={libraryMountKey}
              initialBookId={initialBookId}
              jumpTarget={jumpTarget}
              returnToQuestion={libraryReturnContext}
              onReturnToQuestion={handleReturnToQuestionFromLibrary}
              onDismissReturnToQuestion={() => setLibraryReturnContext(null)}
              onActiveBookChange={setActiveBook}
              hideMobileChrome={hideMobileChrome}
              onToggleMobileChrome={() => setHideMobileChrome((prev) => !prev)}
              onSetMobileChromeHidden={setHideMobileChrome}
            />
          )}

          {studySection === 'flashcards' && (
            <FlashcardsView
              onOpenStation={(id) => {
                handleSelectSection('resources');
                setStation({ id, seq: ++resourceSeqRef.current });
              }}
              onReviewFocus={setReviewFocus}
              initialCardId={selectedFlashcardId}
              initialCardSeq={initialCardSeq}
              onJumpToQuestion={handleOpenQuestionFromPalette}
              onJumpToLibrary={handleJumpToLibrary}
            />
          )}

          {studySection === 'dashboard' && (
            <AndroidGoalContext.Provider value={androidGoal}>
              <DashboardView
                onOpenResources={() => handleSelectSection('resources')}
                onOpenOsce={handleOpenOsceFromDashboard}
                onStartMcqDue={handleStartMcqDue}
                onStartFlashcardsDue={handleStartFlashcardsDue}
                onOpenWorkbenchDefault={handleOpenWorkbenchDefault}
                onResumeSession={handleResumeSessionFromDashboard}
                onOpenModule={handleOpenModuleFromDashboard}
                onOpenBook={handleOpenBookFromDashboard}
                onOpenSettings={handleOpenContentSettings}
                onOpenLibrary={() => handleSelectSection('library')}
                onQuickStudy={handleQuickStudy}
                onOpenQuestion={handleOpenQuestionFromStudio}
                isStrictExam={isExamFocused}
              />
            </AndroidGoalContext.Provider>
          )}
        </Activity>
      </SectionDrafts.Provider>

      {activeSection === 'settings' && (
        <SettingsView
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
          onDataChanged={handleSettingsDataChanged}
          onRecoveryRequired={handleRecoveryRequired}
        />
      )}

      {notice && (
        <div
          role="status"
          className="pointer-events-none fixed top-14 inset-x-3 z-50 mx-auto w-fit max-w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)] shadow-md"
        >
          {notice}
        </div>
      )}

      <CommandPalette
        onOpenContentSettings={handleOpenContentSettings}
        isOpen={paletteOpen && !navigationLocked}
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
      />
    </AppShell>
  );
}

export default App;
