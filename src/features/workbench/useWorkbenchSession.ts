import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  ashApi,
  type LibraryBook,
  type PracticeAction,
  type PracticeResponse,
  type QBankFilterCatalog,
  type SrsRatingCode,
  type StudyCreateSessionInput,
  type StudySessionStateDto,
  type StudySessionSummaryDto,
} from '../../lib/tauriApi';
import type { WorkbenchLaunchPreset } from './WorkbenchView';
import { clampActiveFocusMs, useFocusStopwatch } from './useFocusStopwatch';
import { useConfirm } from '../../app/ConfirmDialog';
import { screenPause } from '../../app/screenPause';
import { clearDrafts, flushDrafts, submissionSummary, writeDraft } from './sessionDrafts';
import { getStoreGeneration, isStoreGenerationCurrent, runStoreWrite } from '../../lib/storeGeneration';
import {
  type WorkbenchViewMode,
  formatCountdownMs,
  makeOverrideIdempotencyKey,
  makeSrsOverrideKey,
} from './workbenchHelpers';

const isPractice = (id: string) => id.startsWith('practice:');

function practiceState(response: PracticeResponse | null, expectedId?: string) {
  if (response?.kind !== 'practice' || !isPractice(response.state.session.id)
    || (expectedId && response.state.session.id !== expectedId)) {
    throw new Error('Phiên luyện nháp không còn khả dụng.');
  }
  return response.state;
}

// Serialize draft changes with navigation and submission, including across remounts.
let pendingPractice = Promise.resolve();
function practiceApply(id: string, action: PracticeAction, storeGeneration = getStoreGeneration(), alreadyTracked = false) {
  const result = pendingPractice.then(async () => {
    if (!isStoreGenerationCurrent(storeGeneration)) {
      throw new Error('Phiên luyện nháp không còn khả dụng.');
    }
    if (alreadyTracked) {
      return ashApi.practiceApply(id, action);
    }
    const res = await runStoreWrite(storeGeneration, () => ashApi.practiceApply(id, action));
    if (!res.executed) {
      throw new Error('Phiên luyện nháp không còn khả dụng.');
    }
    return res.value;
  });
  pendingPractice = result.then(() => undefined, () => undefined);
  return result;
}

async function changePractice(id: string, action: PracticeAction, storeGeneration = getStoreGeneration(), alreadyTracked = false) {
  return practiceState(await practiceApply(id, action, storeGeneration, alreadyTracked), id);
}

export interface UseWorkbenchSessionOptions {
  qbankRevision: number | null;
  unmountedRef: MutableRefObject<boolean>;
  viewMode: WorkbenchViewMode;
  initialSessionId: string | null;
  initialSessionOrdinal?: number | null;
  initialSessionSeq: number;
  initialLaunchPreset: WorkbenchLaunchPreset | null;
  isStrictExam: boolean;
  onSelectQuestionIdRef: MutableRefObject<((questionId: number | null) => void) | undefined>;
  onBooksLoaded: (books: LibraryBook[]) => void;
  onSessionViewEntered: () => void;
  onSetupViewAbandon: () => void;
  onBeforeSessionOpen: () => void;
  onSessionStateApplied: (next: StudySessionStateDto) => void;
  onDataChanged?: () => void;
  onAutoStartShortfall?: (actualCount: number) => void;
  onAutoStartEmpty?: () => void;
}

export function useWorkbenchSession({
  qbankRevision,
  unmountedRef,
  viewMode,
  initialSessionId,
  initialSessionOrdinal = null,
  initialSessionSeq,
  initialLaunchPreset,
  isStrictExam,
  onSelectQuestionIdRef,
  onBooksLoaded,
  onSessionViewEntered,
  onSetupViewAbandon,
  onBeforeSessionOpen,
  onSessionStateApplied,
  onDataChanged,
  onAutoStartShortfall,
  onAutoStartEmpty,
}: UseWorkbenchSessionOptions) {
  const confirm = useConfirm();
  const finishing = useRef<AbortController | null>(null);
  const submitting = useRef(false);
  const busyRef = useRef(false);
  const creatingRef = useRef(false);
  const overridingSrsRef = useRef(false);
  const overridingSrsKeyRef = useRef<string | null>(null);
  const setupSeqRef = useRef(0);
  const sessionSeqRef = useRef(0);
  const overrideSeqRef = useRef(0);
  const autoStartPendingOnMountRef = useRef(
    Boolean(initialLaunchPreset?.autoStart && !isStrictExam),
  );
  const setupLoadedRef = useRef(false);
  const focusMsByItemRef = useRef<Record<number, number>>({});
  const lastSessionIdRef = useRef<string | null>(null);
  const observeExpiredFiredRef = useRef(false);
  const observeInFlightRef = useRef(false);
  const countdownAnchorRef = useRef<{
    sessionId: string;
    baseRemainingMs: number;
    capturedAtMs: number;
  } | null>(null);

  const onBooksLoadedRef = useRef(onBooksLoaded);
  onBooksLoadedRef.current = onBooksLoaded;
  const onSessionViewEnteredRef = useRef(onSessionViewEntered);
  onSessionViewEnteredRef.current = onSessionViewEntered;
  const onSetupViewAbandonRef = useRef(onSetupViewAbandon);
  onSetupViewAbandonRef.current = onSetupViewAbandon;
  const onBeforeSessionOpenRef = useRef(onBeforeSessionOpen);
  onBeforeSessionOpenRef.current = onBeforeSessionOpen;
  const onSessionStateAppliedRef = useRef(onSessionStateApplied);
  onSessionStateAppliedRef.current = onSessionStateApplied;
  const onDataChangedRef = useRef(onDataChanged);
  onDataChangedRef.current = onDataChanged;

  // Setup state
  const [catalog, setCatalog] = useState<QBankFilterCatalog | null>(null);
  const [recentSessions, setRecentSessions] = useState<StudySessionSummaryDto[]>([]);
  const [isLoadingSetup, setIsLoadingSetup] = useState<boolean>(true);
  const [isCreatingSession, setIsCreatingSession] = useState<boolean>(false);
  const [practice, setPractice] = useState<StudySessionSummaryDto | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);

  // Active persistent session state
  const [sessionState, setSessionState] = useState<StudySessionStateDto | null>(null);
  const [selectedOptionOrdinal, setSelectedOptionOrdinal] = useState<number | null>(null);
  const [isSessionBusy, setIsSessionBusy] = useState<boolean>(false);
  const [overridingSrsKey, setOverridingSrsKey] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [showClues, setShowClues] = useState<boolean>(false);
  const [examRemainingMs, setExamRemainingMs] = useState<number | null>(null);
  const [struckByItem, setStruckByItem] = useState<Record<number, number[]>>({});

  const currentSession = sessionState?.session ?? null;
  const activeItem = sessionState?.activeItem ?? null;
  const activeSrsOverrideKey = makeSrsOverrideKey(
    currentSession?.id,
    activeItem?.sessionItemId,
    activeItem?.srs?.lastLogId,
  );
  const isOverridingSrs = Boolean(
    activeSrsOverrideKey && overridingSrsKey === activeSrsOverrideKey,
  );

  const clearSrsOverride = useCallback(() => {
    overrideSeqRef.current += 1;
    overridingSrsRef.current = false;
    overridingSrsKeyRef.current = null;
    if (!unmountedRef.current) {
      setOverridingSrsKey(null);
    }
  }, [unmountedRef]);

  const initialItemFocusMs =
    viewMode === 'session' && activeItem
      ? clampActiveFocusMs(focusMsByItemRef.current[activeItem.itemOrdinal] ?? 0)
      : 0;

  const stopwatch = useFocusStopwatch({
    isActive:
      viewMode === 'session' &&
      currentSession !== null &&
      activeItem !== null &&
      !activeItem.isLocked &&
      !activeItem.isSubmitted,
    status: currentSession?.status,
    resetKey:
      viewMode === 'session' && currentSession && activeItem
        ? `${currentSession.id}:${activeItem.itemOrdinal}`
        : null,
    initialMs: initialItemFocusMs,
    tickIntervalMs: 0,
  });
  const { getActiveFocusMs } = stopwatch;

  const loadSetupData = useCallback(async (opts?: { preserveError?: boolean }) => {
    const seq = ++setupSeqRef.current;
    const gen = getStoreGeneration();
    setupLoadedRef.current = true;
    setIsLoadingSetup(true);
    if (!opts?.preserveError) {
      setSetupError(null);
    }
    try {
      const [nextCatalog, nextSessions, nextBooks] = await Promise.all([
        ashApi.qbankGetFilterCatalog(),
        ashApi.studyListSessions(20),
        ashApi.libraryListBooks().catch(() => [] as LibraryBook[]),
      ]);
      if (unmountedRef.current || setupSeqRef.current !== seq || !isStoreGenerationCurrent(gen)) {
        return;
      }
      setCatalog(nextCatalog);
      setRecentSessions(nextSessions);
      onBooksLoadedRef.current(nextBooks);
      if (nextCatalog.masteredCount !== undefined) {
        await pendingPractice;
        if (unmountedRef.current || setupSeqRef.current !== seq || !isStoreGenerationCurrent(gen)) return;
        const open = await ashApi.practiceGetSession();
        if (unmountedRef.current || setupSeqRef.current !== seq || !isStoreGenerationCurrent(gen)) return;
        setPractice(open ? practiceState(open).session : null);
      }
    } catch (err) {
      if (!unmountedRef.current && setupSeqRef.current === seq && isStoreGenerationCurrent(gen) && !opts?.preserveError) {
        setSetupError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current && setupSeqRef.current === seq) {
        setIsLoadingSetup(false);
      }
    }
  }, [unmountedRef]);

  useEffect(() => {
    if (autoStartPendingOnMountRef.current) {
      autoStartPendingOnMountRef.current = false;
      return;
    }
    void loadSetupData();
  }, [loadSetupData]);

  // Cài đặt che Bàn học thì hoãn tải. Giữ nguyên StudySetupPanel và lựa chọn của người học.
  const loadedQbankRevision = useRef(qbankRevision);
  useEffect(() => {
    if (qbankRevision === null || loadedQbankRevision.current === qbankRevision) return;
    loadedQbankRevision.current = qbankRevision;
    if (viewMode === 'setup') void loadSetupData();
  }, [qbankRevision, viewMode, loadSetupData]);

  // Lúc chờ đổi màn, hết giờ có thể đã nộp bài: khi đó không áp đè trạng thái cũ hơn.
  const appliedSeqRef = useRef(0);
  const settleScreen = useCallback(async (pressedAt: number) => {
    const applied = appliedSeqRef.current;
    await screenPause(pressedAt);
    return applied === appliedSeqRef.current;
  }, []);

  const applySessionState = useCallback(
    (next: StudySessionStateDto, receivedAtMs = Date.now()) => {
      appliedSeqRef.current += 1;
      const nextSrsKey = makeSrsOverrideKey(
        next.session.id,
        next.activeItem.sessionItemId,
        next.activeItem.srs?.lastLogId,
      );
      if (overridingSrsKeyRef.current !== null && overridingSrsKeyRef.current !== nextSrsKey) {
        clearSrsOverride();
      }
      if (next.session.status === 'submitted' || next.session.status === 'abandoned') {
        clearDrafts(next.session.id);
        finishing.current?.abort();
      }
      if (lastSessionIdRef.current !== next.session.id) {
        lastSessionIdRef.current = next.session.id;
        focusMsByItemRef.current = {};
        setStruckByItem({});
      }
      if (next.session.mode === 'exam') {
        onSelectQuestionIdRef.current?.(null);
      }
      setSessionState(next);
      setSessionError(null);
      setSelectedOptionOrdinal(
        next.activeItem.selectedOptionOrdinal ?? next.activeItem.draftOptionOrdinal ?? null,
      );
      if (
        next.session.mode === 'exam' &&
        next.session.status === 'inProgress' &&
        next.session.remainingMs !== null
      ) {
        countdownAnchorRef.current = {
          sessionId: next.session.id,
          baseRemainingMs: next.session.remainingMs,
          capturedAtMs: receivedAtMs,
        };
        setExamRemainingMs(Math.max(0, next.session.remainingMs - (Date.now() - receivedAtMs)));
        if (next.session.remainingMs > 0) {
          observeExpiredFiredRef.current = false;
        }
      } else {
        countdownAnchorRef.current = null;
        setExamRemainingMs(null);
        observeExpiredFiredRef.current = false;
      }

      onSessionStateAppliedRef.current(next);
    },
    [clearSrsOverride, onSelectQuestionIdRef],
  );

  const loadSessionById = useCallback(
    async (sessionId: string, itemOrdinal?: number | null, autoResumePaused = false, pressedAt?: number) => {
      finishing.current?.abort();
      const seq = ++sessionSeqRef.current;
      const gen = getStoreGeneration();
      if (lastSessionIdRef.current !== sessionId) {
        clearSrsOverride();
      }
      creatingRef.current = false;
      busyRef.current = true;
      setIsCreatingSession(false);
      setIsSessionBusy(true);
      setSessionError(null);
      const isStillCurrent = () => !unmountedRef.current && sessionSeqRef.current === seq;
      try {
        await flushDrafts(sessionId);
        if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) {
          return;
        }
        let dto = isPractice(sessionId)
          ? await changePractice(sessionId, itemOrdinal == null || autoResumePaused ? { type: 'observeClock' } : { type: 'openItem', itemOrdinal }, gen)
          : await ashApi.studyGetSessionState(sessionId, itemOrdinal ?? null);
        if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) {
          return;
        }
        if (
          autoResumePaused &&
          dto.session.mode === 'tutor' &&
          dto.session.status === 'paused'
        ) {
          if (isPractice(sessionId)) {
            dto = await changePractice(sessionId, { type: 'resume' }, gen);
          } else {
            const res = await runStoreWrite(gen, () => ashApi.studyResumeTutorSession(sessionId), isStillCurrent);
            if (!res.executed) return;
            dto = res.value;
          }
          if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) {
            return;
          }
          if (!isPractice(sessionId) && itemOrdinal != null && dto.activeItem.itemOrdinal !== itemOrdinal) {
            dto = await ashApi.studyGetSessionState(sessionId, itemOrdinal);
            if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
          }
        }
        if (isPractice(sessionId) && autoResumePaused && itemOrdinal != null
          && dto.activeItem.itemOrdinal !== itemOrdinal && dto.session.status !== 'paused') {
          dto = await changePractice(sessionId, { type: 'openItem', itemOrdinal }, gen);
          if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
        }
        const receivedAtMs = Date.now();
        if (pressedAt !== undefined && !(await settleScreen(pressedAt))) return;
        if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
        applySessionState(dto, receivedAtMs);
        onSessionViewEnteredRef.current();
        if (!isPractice(sessionId) && dto.session.mode === 'exam' && dto.session.status === 'submitted') {
          onDataChangedRef.current?.();
        }
      } catch (err) {
        if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
          setSessionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (sessionSeqRef.current === seq) {
          busyRef.current = false;
          if (!unmountedRef.current) {
            setIsSessionBusy(false);
          }
        }
      }
    },
    [applySessionState, clearSrsOverride, settleScreen, unmountedRef],
  );

  // Open initialSessionId if provided
  useEffect(() => {
    if (initialSessionId) {
      focusMsByItemRef.current = {};
      lastSessionIdRef.current = null;
      void loadSessionById(initialSessionId, initialSessionOrdinal ?? null, true);
    }
  }, [initialSessionId, initialSessionOrdinal, initialSessionSeq, loadSessionById]);

  const handleObserveExamClock = useCallback(
    async (sessionId: string) => {
      if (observeInFlightRef.current || submitting.current) {
        return;
      }
      const seq = sessionSeqRef.current;
      const gen = getStoreGeneration();
      observeInFlightRef.current = true;
      try {
        let dto: StudySessionStateDto;
        if (isPractice(sessionId)) {
          dto = await changePractice(sessionId, { type: 'observeClock' }, gen);
        } else {
          const res = await runStoreWrite(
            gen,
            () => ashApi.studyObserveClock(sessionId),
            () => !unmountedRef.current,
          );
          if (!res.executed) return;
          dto = res.value;
        }
        if (unmountedRef.current || submitting.current || seq !== sessionSeqRef.current ||
            !isStoreGenerationCurrent(gen) ||
            dto.session.id !== lastSessionIdRef.current || !countdownAnchorRef.current) return;
        if (dto.session.status === 'submitted') {
          applySessionState(dto);
          if (!isPractice(sessionId)) {
            onDataChangedRef.current?.();
          }
        } else if (dto.session.remainingMs != null) {
          // Chỉ cập nhật đồng hồ để giữ lựa chọn chưa ghi xong.
          countdownAnchorRef.current = { sessionId, baseRemainingMs: dto.session.remainingMs, capturedAtMs: Date.now() };
          setExamRemainingMs(dto.session.remainingMs);
          observeExpiredFiredRef.current = false;
        }
      } catch (err) {
        if (!unmountedRef.current && seq === sessionSeqRef.current && isStoreGenerationCurrent(gen)) {
          observeExpiredFiredRef.current = false;
          setSessionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        observeInFlightRef.current = false;
      }
    },
    [applySessionState, unmountedRef],
  );

  // Live UTC Exam Countdown & visibilitychange clock check
  useEffect(() => {
    if (
      viewMode !== 'session' ||
      !currentSession ||
      currentSession.mode !== 'exam' ||
      currentSession.status !== 'inProgress'
    ) {
      return undefined;
    }

    const syncClock = () => {
      const anchor = countdownAnchorRef.current;
      if (!anchor || anchor.sessionId !== currentSession.id) {
        return;
      }
      const elapsed = Math.max(0, Date.now() - anchor.capturedAtMs);
      const nextRem = Math.max(0, anchor.baseRemainingMs - elapsed);
      setExamRemainingMs((prev) => {
        if (prev === nextRem) return prev;
        if (nextRem === 0 || prev === null) return nextRem;
        return Math.ceil(prev / 1000) === Math.ceil(nextRem / 1000) ? prev : nextRem;
      });
      if (nextRem === 0 && !observeInFlightRef.current && !submitting.current && !observeExpiredFiredRef.current) {
        observeExpiredFiredRef.current = true;
        void handleObserveExamClock(currentSession.id);
      }
    };

    syncClock();
    const timer = window.setInterval(syncClock, 500);

    const onVisibility = () => {
      if (!document.hidden) {
        void handleObserveExamClock(currentSession.id);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    viewMode,
    currentSession?.id,
    currentSession?.mode,
    currentSession?.status,
    handleObserveExamClock,
  ]);

  const onAutoStartShortfallRef = useRef(onAutoStartShortfall);
  onAutoStartShortfallRef.current = onAutoStartShortfall;
  const onAutoStartEmptyRef = useRef(onAutoStartEmpty);
  onAutoStartEmptyRef.current = onAutoStartEmpty;

  const handleStartSession = async (
    input: StudyCreateSessionInput,
    practiceOnly = false,
    expectedLimitForNotice: number | null = null,
  ) => {
    if (creatingRef.current || isCreatingSession) {
      return;
    }
    finishing.current?.abort();
    const seq = ++sessionSeqRef.current;
    const gen = getStoreGeneration();
    clearSrsOverride();
    busyRef.current = false;
    creatingRef.current = true;
    setIsSessionBusy(false);
    setIsCreatingSession(true);
    setSetupError(null);
    focusMsByItemRef.current = {};
    lastSessionIdRef.current = null;
    const isStillCurrent = () => !unmountedRef.current && sessionSeqRef.current === seq;
    try {
      const res = await runStoreWrite(
        gen,
        async () =>
          practiceOnly
            ? practiceState(await ashApi.practiceCreateSession(input))
            : await ashApi.studyCreateSession(input),
        isStillCurrent,
      );
      if (!res.executed || !isStillCurrent() || !isStoreGenerationCurrent(gen)) {
        return;
      }
      const dto = res.value;
      setShowClues(false);
      setStruckByItem({});
      onBeforeSessionOpenRef.current();
      applySessionState(dto);
      onSessionViewEnteredRef.current();
      if (
        expectedLimitForNotice !== null &&
        dto.session.totalItems > 0 &&
        dto.session.totalItems < expectedLimitForNotice
      ) {
        onAutoStartShortfallRef.current?.(dto.session.totalItems);
      }
    } catch (err) {
      if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          expectedLimitForNotice !== null &&
          /NoMatchingQuestions|không có câu hỏi|chưa có câu hỏi phù hợp/i.test(msg)
        ) {
          onAutoStartEmptyRef.current?.();
          return;
        }
        setSetupError(msg);
      }
    } finally {
      if (sessionSeqRef.current === seq) {
        creatingRef.current = false;
        if (!unmountedRef.current) {
          setIsCreatingSession(false);
        }
      }
    }
  };

  const lastAutoStartSeqRef = useRef<number | null>(null);
  const handleStartSessionRef = useRef(handleStartSession);
  handleStartSessionRef.current = handleStartSession;

  useEffect(() => {
    if (!initialLaunchPreset?.autoStart || isStrictExam) {
      return;
    }
    const seq = initialLaunchPreset.seq ?? 0;
    if (lastAutoStartSeqRef.current === seq) {
      return;
    }
    lastAutoStartSeqRef.current = seq;
    const resolvedLimit =
      initialLaunchPreset.questionLimit === undefined ? 20 : initialLaunchPreset.questionLimit;
    void handleStartSessionRef.current(
      {
        mode: initialLaunchPreset.mode ?? 'tutor',
        title: initialLaunchPreset.title ?? null,
        pool: initialLaunchPreset.pool ?? 'all',
        moduleExternalIds: initialLaunchPreset.moduleExternalIds ?? [],
        lessonExternalIds: initialLaunchPreset.lessonExternalIds ?? [],
        difficulties: initialLaunchPreset.difficulties ?? [],
        questionLimit: resolvedLimit,
        keepCaseOrder: initialLaunchPreset.keepCaseOrder ?? false,
        shuffle: initialLaunchPreset.shuffle ?? true,
        timeLimitSeconds: initialLaunchPreset.timeLimitSeconds ?? null,
        ...(initialLaunchPreset.questionIds !== undefined ? { questionIds: initialLaunchPreset.questionIds } : {}),
        ...(initialLaunchPreset.quickMode !== undefined ? { quickMode: initialLaunchPreset.quickMode } : {}),
      },
      false,
      resolvedLimit,
    ).finally(() => {
      if (!unmountedRef.current && !setupLoadedRef.current) {
        void loadSetupData({ preserveError: true });
      }
    });
  }, [initialLaunchPreset, isStrictExam, loadSetupData, unmountedRef]);

  const handleStartCramMissed = useCallback(
    async (questionIds: number[]) => {
      if (isStrictExam || busyRef.current || isSessionBusy || creatingRef.current || isCreatingSession || questionIds.length === 0) {
        return;
      }
      const seq = ++sessionSeqRef.current;
      const gen = getStoreGeneration();
      clearSrsOverride();
      creatingRef.current = true;
      busyRef.current = true;
      setIsCreatingSession(true);
      setIsSessionBusy(true);
      setSessionError(null);
      focusMsByItemRef.current = {};
      lastSessionIdRef.current = null;
      const isStillCurrent = () => !unmountedRef.current && sessionSeqRef.current === seq;
      try {
        const res = await runStoreWrite(
          gen,
          async () => practiceState(await ashApi.practiceCramQuestions(questionIds)),
          isStillCurrent,
        );
        if (!res.executed || !isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
        setShowClues(false);
        setStruckByItem({});
        onBeforeSessionOpenRef.current();
        applySessionState(res.value);
        onSessionViewEnteredRef.current();
      } catch (err) {
        if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
          setSessionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (sessionSeqRef.current === seq) {
          creatingRef.current = false;
          busyRef.current = false;
          if (!unmountedRef.current) {
            setIsCreatingSession(false);
            setIsSessionBusy(false);
          }
        }
      }
    },
    [isStrictExam, isSessionBusy, isCreatingSession, applySessionState, clearSrsOverride, unmountedRef],
  );

  const handleStartTutorMissed = useCallback(
    async (questionIds: number[]) => {
      if (isStrictExam || busyRef.current || isSessionBusy || creatingRef.current || isCreatingSession || questionIds.length === 0) {
        return;
      }
      const seq = ++sessionSeqRef.current;
      const gen = getStoreGeneration();
      clearSrsOverride();
      creatingRef.current = true;
      busyRef.current = true;
      setIsCreatingSession(true);
      setIsSessionBusy(true);
      setSessionError(null);
      focusMsByItemRef.current = {};
      lastSessionIdRef.current = null;
      const isStillCurrent = () => !unmountedRef.current && sessionSeqRef.current === seq;
      try {
        const res = await runStoreWrite(
          gen,
          () =>
            ashApi.studyCreateSession({
              mode: 'tutor',
              pool: 'all',
              questionIds,
              keepCaseOrder: false,
            }),
          isStillCurrent,
        );
        if (!res.executed || !isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
        setShowClues(false);
        setStruckByItem({});
        onBeforeSessionOpenRef.current();
        applySessionState(res.value);
        onSessionViewEnteredRef.current();
      } catch (err) {
        if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
          setSessionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (sessionSeqRef.current === seq) {
          creatingRef.current = false;
          busyRef.current = false;
          if (!unmountedRef.current) {
            setIsCreatingSession(false);
            setIsSessionBusy(false);
          }
        }
      }
    },
    [isStrictExam, isSessionBusy, isCreatingSession, applySessionState, clearSrsOverride, unmountedRef],
  );

  const handleResumeOrOpenSession = async (summary: StudySessionSummaryDto) => {
    if (creatingRef.current || isCreatingSession) {
      return;
    }
    finishing.current?.abort();
    const seq = ++sessionSeqRef.current;
    const gen = getStoreGeneration();
    clearSrsOverride();
    busyRef.current = false;
    creatingRef.current = true;
    setIsSessionBusy(false);
    setIsCreatingSession(true);
    setSetupError(null);
    focusMsByItemRef.current = {};
    lastSessionIdRef.current = null;
    const isStillCurrent = () => !unmountedRef.current && sessionSeqRef.current === seq;
    try {
      await flushDrafts(summary.id);
      if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) {
        return;
      }
      let dto: StudySessionStateDto;
      if (isPractice(summary.id)) {
        dto = await changePractice(summary.id, { type: summary.status === 'paused' ? 'resume' : 'observeClock' }, gen);
      } else if (summary.status === 'paused') {
        const res = await runStoreWrite(gen, () => ashApi.studyResumeTutorSession(summary.id), isStillCurrent);
        if (!res.executed) return;
        dto = res.value;
      } else {
        dto = await ashApi.studyGetSessionState(summary.id);
      }
      if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) {
        return;
      }
      setShowClues(false);
      setStruckByItem({});
      onBeforeSessionOpenRef.current();
      applySessionState(dto);
      onSessionViewEnteredRef.current();
    } catch (err) {
      if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
        setSetupError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (sessionSeqRef.current === seq) {
        creatingRef.current = false;
        if (!unmountedRef.current) {
          setIsCreatingSession(false);
        }
      }
    }
  };

  const captureCurrentItemFocus = useCallback(() => {
    if (currentSession && activeItem && !activeItem.isLocked && !activeItem.isSubmitted) {
      focusMsByItemRef.current[activeItem.itemOrdinal] = clampActiveFocusMs(getActiveFocusMs());
    }
  }, [currentSession, activeItem, getActiveFocusMs]);

  const handleJumpSessionOrdinal = useCallback(
    (nextOrdinal: number) => {
      if (!currentSession || busyRef.current || isSessionBusy) {
        return;
      }
      captureCurrentItemFocus();
      void loadSessionById(currentSession.id, nextOrdinal, false, performance.now());
    },
    [currentSession, isSessionBusy, captureCurrentItemFocus, loadSessionById],
  );

  const saveDraft = useCallback((option: number | null, flag: boolean | null) => {
    if (!currentSession || !activeItem) return;
    const id = currentSession.id;
    const ordinal = activeItem.itemOrdinal;
    const practice = isPractice(id);
    const field = ordinal + (practice ? ':item' : flag === null ? ':option' : ':flag');
    const gen = getStoreGeneration();
    void writeDraft(id, field, async () => {
      if (practice) {
        const next = await changePractice(id, {
          type: 'updateDraft', itemOrdinal: ordinal, selectedOptionOrdinal: option ?? selectedOptionOrdinal,
          isFlagged: flag ?? activeItem.isFlagged,
        }, gen, true);
        if (!unmountedRef.current && isStoreGenerationCurrent(gen) && id === lastSessionIdRef.current && next.session.status === 'submitted') {
          applySessionState(next);
        }
      } else {
        await ashApi.studyUpdateItemDraft(id, ordinal, option, flag);
      }
    }, () => !unmountedRef.current).catch(() => {
      if (!unmountedRef.current && isStoreGenerationCurrent(gen) && lastSessionIdRef.current === id) {
        setSessionError('Chưa lưu được đáp án hoặc cờ. Hãy thử lại.');
      }
    });
  }, [currentSession, activeItem, selectedOptionOrdinal, applySessionState, unmountedRef]);

  const handlePickSessionOption = useCallback(
    (optionOrdinal: number) => {
      if (
        !currentSession || busyRef.current || isSessionBusy || finishing.current ||
        !activeItem ||
        activeItem.isLocked ||
        activeItem.isSubmitted ||
        currentSession.status !== 'inProgress'
      ) {
        return;
      }
      setSelectedOptionOrdinal(optionOrdinal);
      setStruckByItem((prev) => {
        const list = prev[activeItem.itemOrdinal];
        if (!list || !list.includes(optionOrdinal)) {
          return prev;
        }
        return {
          ...prev,
          [activeItem.itemOrdinal]: list.filter((ord) => ord !== optionOrdinal),
        };
      });
      saveDraft(optionOrdinal, null);
    },
    [currentSession, activeItem, isSessionBusy, saveDraft],
  );

  const handleToggleFlag = useCallback(() => {
    if (
      !currentSession || busyRef.current || isSessionBusy || finishing.current ||
      !activeItem ||
      activeItem.isLocked ||
      activeItem.isSubmitted ||
      currentSession.status !== 'inProgress'
    ) {
      return;
    }
    const nextFlagged = !activeItem.isFlagged;
    setSessionState((prev) => {
      if (!prev) {
        return prev;
      }
      return {
        ...prev,
        activeItem: { ...prev.activeItem, isFlagged: nextFlagged },
        navItems: prev.navItems.map((n) =>
          n.itemOrdinal === prev.activeItem.itemOrdinal ? { ...n, isFlagged: nextFlagged } : n,
        ),
      };
    });
    saveDraft(null, nextFlagged);
  }, [currentSession, activeItem, isSessionBusy, saveDraft]);

  const handleSubmitTutorItem = useCallback(async () => {
    if (
      !currentSession ||
      !activeItem ||
      currentSession.mode !== 'tutor' ||
      currentSession.status !== 'inProgress' ||
      activeItem.isLocked ||
      activeItem.isSubmitted ||
      selectedOptionOrdinal === null ||
      busyRef.current ||
      isSessionBusy
    ) {
      return;
    }

    const sid = currentSession.id;
    const itemOrdinal = activeItem.itemOrdinal;
    const picked = selectedOptionOrdinal;
    const pressedAt = performance.now();
    const seq = ++sessionSeqRef.current;
    const gen = getStoreGeneration();
    const focusMs = clampActiveFocusMs(getActiveFocusMs());
    focusMsByItemRef.current[itemOrdinal] = focusMs;
    busyRef.current = true;
    setIsSessionBusy(true);
    setSessionError(null);
    const isStillCurrent = () =>
      !unmountedRef.current &&
      sessionSeqRef.current === seq &&
      lastSessionIdRef.current === sid;
    try {
      await flushDrafts(sid);
      if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
      let next: StudySessionStateDto;
      if (isPractice(sid)) {
        next = await changePractice(sid, { type: 'submitTutor', itemOrdinal, selectedOptionOrdinal: picked }, gen);
      } else {
        const res = await runStoreWrite(
          gen,
          () => ashApi.studySubmitTutorItem(sid, itemOrdinal, picked, focusMs),
          isStillCurrent,
        );
        if (!res.executed) return;
        next = res.value;
      }
      if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
      if (!isPractice(sid)) {
        onDataChangedRef.current?.();
      }
      if (!(await settleScreen(pressedAt)) || !isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
      applySessionState(next);
    } catch (err) {
      if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
        setSessionError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (sessionSeqRef.current === seq) {
        busyRef.current = false;
        if (!unmountedRef.current) {
          setIsSessionBusy(false);
        }
      }
    }
  }, [
    currentSession,
    activeItem,
    selectedOptionOrdinal,
    isSessionBusy,
    getActiveFocusMs,
    applySessionState,
    settleScreen,
    unmountedRef,
  ]);

  const handleLockExamCaseStep = useCallback(async () => {
    if (
      !currentSession ||
      !activeItem ||
      currentSession.mode !== 'exam' ||
      currentSession.status !== 'inProgress' ||
      activeItem.caseContext === null ||
      activeItem.isLocked ||
      activeItem.isSubmitted ||
      selectedOptionOrdinal === null ||
      busyRef.current ||
      isSessionBusy
    ) {
      return;
    }

    const sid = currentSession.id;
    const itemOrdinal = activeItem.itemOrdinal;
    const picked = selectedOptionOrdinal;
    const seq = ++sessionSeqRef.current;
    const gen = getStoreGeneration();
    captureCurrentItemFocus();
    busyRef.current = true;
    setIsSessionBusy(true);
    setSessionError(null);
    const isStillCurrent = () =>
      !unmountedRef.current &&
      sessionSeqRef.current === seq &&
      lastSessionIdRef.current === sid;
    try {
      await flushDrafts(sid);
      if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
      let next: StudySessionStateDto;
      if (isPractice(sid)) {
        next = await changePractice(sid, { type: 'lockStep', itemOrdinal, selectedOptionOrdinal: picked }, gen);
      } else {
        const res = await runStoreWrite(
          gen,
          () => ashApi.studyLockExamCaseStep(sid, itemOrdinal, picked),
          isStillCurrent,
        );
        if (!res.executed) return;
        next = res.value;
      }
      if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
      applySessionState(next);
    } catch (err) {
      if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
        setSessionError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (sessionSeqRef.current === seq) {
        busyRef.current = false;
        if (!unmountedRef.current) {
          setIsSessionBusy(false);
        }
      }
    }
  }, [
    currentSession,
    activeItem,
    selectedOptionOrdinal,
    isSessionBusy,
    captureCurrentItemFocus,
    applySessionState,
    unmountedRef,
  ]);

  const handlePauseOrResumeTutor = useCallback(async () => {
    if (!currentSession || currentSession.mode !== 'tutor' || busyRef.current || isSessionBusy) {
      return;
    }
    const sid = currentSession.id;
    const prevStatus = currentSession.status;
    const seq = ++sessionSeqRef.current;
    const gen = getStoreGeneration();
    busyRef.current = true;
    setIsSessionBusy(true);
    setSessionError(null);
    const isStillCurrent = () =>
      !unmountedRef.current &&
      sessionSeqRef.current === seq &&
      lastSessionIdRef.current === sid;
    try {
      await flushDrafts(sid);
      if (!isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
      if (isPractice(sid)) {
        const next = await changePractice(sid, { type: prevStatus === 'paused' ? 'resume' : 'pause' }, gen);
        if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
          applySessionState(next);
        }
      } else if (prevStatus === 'inProgress') {
        const res = await runStoreWrite(gen, () => ashApi.studyPauseTutorSession(sid), isStillCurrent);
        if (!res.executed) return;
        const summary = res.value;
        if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
          setSessionState((prev) => (prev && prev.session.id === sid ? { ...prev, session: summary } : prev));
        }
      } else if (prevStatus === 'paused') {
        const res = await runStoreWrite(gen, () => ashApi.studyResumeTutorSession(sid), isStillCurrent);
        if (!res.executed) return;
        const next = res.value;
        if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
          applySessionState(next);
        }
      }
    } catch (err) {
      if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
        setSessionError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (sessionSeqRef.current === seq) {
        busyRef.current = false;
        if (!unmountedRef.current) {
          setIsSessionBusy(false);
        }
      }
    }
  }, [currentSession, isSessionBusy, applySessionState, unmountedRef]);

  const handleFinishSession = useCallback(async (abandon = false, unsaved = '') => {
    if (!currentSession || busyRef.current || isSessionBusy || finishing.current || !activeItem) return;
    const { id, mode, status } = currentSession;
    const practice = isPractice(id);
    const dismiss = practice && status === 'submitted';
    if (!dismiss && status !== 'inProgress' && !(practice && abandon && status === 'paused')) return;
    const controller = new AbortController();
    finishing.current = controller;
    const seq = sessionSeqRef.current;
    const gen = getStoreGeneration();
    const fingerprint = (value: StudySessionStateDto) => JSON.stringify(value.navItems.map(item =>
      [item.sessionItemId, item.draftOptionOrdinal, item.hasDraft, item.isSubmitted, item.isFlagged]));
    const stale = () => unmountedRef.current || seq !== sessionSeqRef.current ||
      !isStoreGenerationCurrent(gen) ||
      lastSessionIdRef.current !== id || controller.signal.aborted;
    const trigger = document.activeElement as HTMLElement | null;
    const remaining = () => {
      const anchor = countdownAnchorRef.current;
      return anchor ? Math.max(0, anchor.baseRemainingMs - Math.max(0, Date.now() - anchor.capturedAtMs)) : null;
    };
    const readCurrent = async () => {
      const next = practice ? await changePractice(id, { type: 'observeClock' }, gen)
        : await ashApi.studyGetSessionState(id, activeItem.itemOrdinal);
      if (stale()) return;
      if (next.session.id !== id || next.session.mode !== mode) throw new Error('Phiên đã thay đổi.');
      if (next.session.status !== status) {
        applySessionState(next);
        return;
      }
      if (mode === 'exam' && (remaining() === 0 || next.session.remainingMs === 0)) {
        await handleObserveExamClock(id);
        return;
      }
      return next;
    };
    busyRef.current = true;
    setIsSessionBusy(true);
    setSessionError(null);
    try {
      if (!dismiss) {
        await flushDrafts(id);
        if (stale()) return;
        const exam = mode === 'exam';
        const snapshot = abandon ? null : await readCurrent();
        if (!abandon && !snapshot) return;
        const summary = snapshot ? submissionSummary(snapshot) : '';
        const approved = await confirm({
          signal: controller.signal, trigger,
          fallbackFocus: () => {
            if (
              trigger?.classList.contains('study-finish-tutor') ||
              trigger?.classList.contains('study-menu-finish')
            ) {
              const finishBtn = document.querySelector<HTMLElement>('.study-finish-tutor');
              if (
                finishBtn &&
                !finishBtn.hidden &&
                !finishBtn.matches(':disabled') &&
                getComputedStyle(finishBtn).display !== 'none'
              ) {
                return finishBtn;
              }
              const toolsBtn = document.querySelector<HTMLElement>('.study-tools-trigger');
              if (toolsBtn && !toolsBtn.hidden && !toolsBtn.matches(':disabled')) {
                return toolsBtn;
              }
            }
            return document.querySelector<HTMLElement>('h1.study-stem[tabindex], main');
          },
          title: abandon ? 'Bỏ phiên nháp?' : exam ? 'Nộp bài thi?' : 'Kết thúc phiên Gia sư?',
          message: abandon
            ? 'Bạn sẽ mất toàn bộ ' + currentSession.totalItems + ' câu của phiên nháp này' +
              (unsaved && ', cùng ' + unsaved + ' chưa lưu') + '. Lịch ôn không thay đổi.'
            : summary + '\n' + (exam ? 'Sau khi nộp, bạn không thể đổi đáp án.' :
              'Các câu chưa nộp sẽ không được chấm. Bạn có thể quay lại và tạm dừng để học tiếp sau.'),
          accept: abandon ? 'Bỏ hẳn phiên nháp' : exam ? 'Xác nhận nộp bài' : 'Kết thúc phiên',
          cancel: abandon ? 'Giữ phiên nháp' : 'Quay lại làm tiếp',
          variant: abandon ? 'danger' : 'primary',
          clock: exam ? () => 'Còn lại ' + formatCountdownMs(remaining() ?? 0) : undefined,
        });
        if (!approved || stale()) return;
        const checked = await readCurrent();
        if (!checked || stale()) return;
        if (snapshot && (submissionSummary(checked) !== summary || fingerprint(snapshot) !== fingerprint(checked))) {
          throw new Error('Bài làm đã thay đổi. Hãy kiểm tra lại trước khi nộp.');
        }
      }
      submitting.current = true;
      captureCurrentItemFocus();
      if (practice) {
        const result = await practiceApply(id, { type: dismiss ? 'dismiss' : abandon ? 'abandon' : 'finish' }, gen);
        if (stale()) return;
        if (result) applySessionState(practiceState(result, id));
        else {
          clearDrafts(id);
          setPractice(null);
          setSessionState(null);
          lastSessionIdRef.current = null;
          onSetupViewAbandonRef.current();
          void loadSetupData();
        }
      } else {
        const focusMap = mode === 'exam' && !abandon
          ? Object.fromEntries(Object.entries(focusMsByItemRef.current).map(([ord, ms]) =>
              [ord, clampActiveFocusMs(ms)])) : null;
        const res = await runStoreWrite(
          gen,
          () => ashApi.studyFinishOrAbandonSession(id, abandon, focusMap),
          () => !stale(),
        );
        if (!res.executed || stale()) return;
        const next = res.value;
        if (next.session.id === id) {
          applySessionState(next);
          onDataChangedRef.current?.();
        }
      }
    } catch (err) {
      if (!stale()) setSessionError(err instanceof Error ? err.message : String(err));
    } finally {
      submitting.current = false;
      if (finishing.current === controller) {
        finishing.current = null;
      }
      if (seq === sessionSeqRef.current) {
        busyRef.current = false;
        if (!unmountedRef.current) {
          setIsSessionBusy(false);
        }
      }
    }
  }, [currentSession, activeItem, isSessionBusy, unmountedRef, confirm, captureCurrentItemFocus,
      applySessionState, loadSetupData, handleObserveExamClock]);

  const invalidateSessionWork = useCallback(() => {
    finishing.current?.abort();
    sessionSeqRef.current += 1;
    clearSrsOverride();
    busyRef.current = false;
    creatingRef.current = false;
    lastSessionIdRef.current = null;
    if (!unmountedRef.current) {
      setIsSessionBusy(false);
      setIsCreatingSession(false);
    }
  }, [clearSrsOverride, unmountedRef]);

  const handleOverrideSrsRating = useCallback(
    async (ratingCode: SrsRatingCode) => {
      if (
        isStrictExam ||
        overridingSrsRef.current ||
        isOverridingSrs ||
        busyRef.current ||
        isSessionBusy ||
        !activeItem?.srs ||
        !activeItem.srs.lastLogId
      ) {
        return;
      }

      const sid = currentSession?.id ?? null;
      const logId = activeItem.srs.lastLogId;
      const itemOrdinal = activeItem.itemOrdinal;
      const overrideKey = makeSrsOverrideKey(sid, activeItem.sessionItemId, logId);
      const seq = ++overrideSeqRef.current;
      const gen = getStoreGeneration();
      const idempotencyKey = makeOverrideIdempotencyKey(logId, ratingCode, seq);
      const isStillCurrent = () =>
        !unmountedRef.current &&
        overrideSeqRef.current === seq &&
        (sid === null || lastSessionIdRef.current === sid);

      overridingSrsRef.current = true;
      overridingSrsKeyRef.current = overrideKey;
      setOverridingSrsKey(overrideKey);
      setSessionError(null);
      try {
        const res = await runStoreWrite(
          gen,
          () => ashApi.srsOverrideReview(logId, ratingCode, idempotencyKey),
          isStillCurrent,
        );
        if (!res.executed || !isStillCurrent() || !isStoreGenerationCurrent(gen)) {
          return;
        }
        const outcome = res.value;
        setSessionState((prev) => {
          if (
            !prev ||
            (sid !== null && prev.session.id !== sid) ||
            prev.activeItem.itemOrdinal !== itemOrdinal ||
            !prev.activeItem.srs ||
            prev.activeItem.srs.lastLogId !== logId
          ) {
            return prev;
          }
          return {
            ...prev,
            activeItem: {
              ...prev.activeItem,
              srs: {
                ...prev.activeItem.srs,
                state: outcome.card.state,
                stability: outcome.card.stability,
                difficulty: outcome.card.difficulty,
                scheduledDays: outcome.card.scheduledDays,
                dueEpochMs: outcome.card.dueEpochMs,
                lastReviewEpochMs: outcome.card.lastReviewEpochMs,
                reps: outcome.card.reps,
                lapses: outcome.card.lapses,
                lastLogId: outcome.log.id,
                currentRating: outcome.log.rating,
                ratingSource: outcome.log.ratingSource,
                intervalPreviews: outcome.intervalPreviews,
                intervalPreviewsExact: outcome.intervalPreviewsExact ?? true,
                overrideFailedRating: null,
              },
            },
          };
        });
        onDataChangedRef.current?.();
      } catch (err) {
        if (isStillCurrent() && isStoreGenerationCurrent(gen)) {
          setSessionError(err instanceof Error ? err.message : String(err));
          // RM-04: record the failure on the exact item/review so the rating bar can say the new
          // level was not saved (no optimistic claim, no inference from render timing).
          setSessionState((prev) => {
            const prevSrs = prev?.activeItem.srs;
            if (
              !prev ||
              (sid !== null && prev.session.id !== sid) ||
              prev.activeItem.itemOrdinal !== itemOrdinal ||
              !prevSrs ||
              prevSrs.lastLogId !== logId
            ) {
              return prev;
            }
            return { ...prev, activeItem: { ...prev.activeItem, srs: { ...prevSrs, overrideFailedRating: ratingCode } } };
          });
        }
      } finally {
        if (overrideSeqRef.current === seq) {
          overridingSrsRef.current = false;
          overridingSrsKeyRef.current = null;
          if (!unmountedRef.current) {
            setOverridingSrsKey(null);
          }
        }
      }
    },
    [isStrictExam, isOverridingSrs, isSessionBusy, currentSession?.id, activeItem, unmountedRef],
  );

  const handleToggleSessionOptionStrike = useCallback(
    (optionOrdinal: number) => {
      if (
        !currentSession ||
        !activeItem ||
        activeItem.isLocked ||
        activeItem.isSubmitted ||
        currentSession.status !== 'inProgress'
      ) {
        return;
      }
      setStruckByItem((prev) => {
        const list = prev[activeItem.itemOrdinal] ?? [];
        const nextList = list.includes(optionOrdinal)
          ? list.filter((ord) => ord !== optionOrdinal)
          : [...list, optionOrdinal];
        return {
          ...prev,
          [activeItem.itemOrdinal]: nextList,
        };
      });
    },
    [currentSession, activeItem],
  );

  return {
    catalog,
    recentSessions,
    practice,
    isLoadingSetup,
    isCreatingSession,
    setupError,
    setSetupError,
    sessionState,
    currentSession,
    activeItem,
    selectedOptionOrdinal,
    isSessionBusy,
    isOverridingSrs,
    overridingSrsKey,
    sessionError,
    setSessionError,
    showClues,
    setShowClues,
    examRemainingMs,
    struckByItem,
    loadSetupData,
    loadSessionById,
    handleStartSession,
    handleStartCramMissed,
    handleStartTutorMissed,
    handleResumeOrOpenSession,
    handleJumpSessionOrdinal,
    handlePickSessionOption,
    handleToggleFlag,
    handleSubmitTutorItem,
    handleLockExamCaseStep,
    handlePauseOrResumeTutor,
    handleFinishSession,
    handleOverrideSrsRating,
    handleToggleSessionOptionStrike,
    invalidateSessionWork,
  };
}
