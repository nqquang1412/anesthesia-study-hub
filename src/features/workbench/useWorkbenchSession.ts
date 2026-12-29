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
  type StudySessionSrsStateDto,
  type StudySessionSummaryDto,
} from '../../lib/tauriApi';
import type { WorkbenchLaunchPreset } from './WorkbenchView';
import { clampActiveFocusMs, useFocusStopwatch } from '../../lib/useFocusStopwatch';
import { useConfirm } from '../../components/ConfirmDialog';
import { screenPause } from '../../lib/screenPause';
import { clearDrafts, flushDrafts, submissionSummary, writeDraft } from './sessionDrafts';
import { formatActionErrorVi, NO_MATCHING_QUESTIONS_VI } from '../../lib/restoreErrors';
import { getStoreGeneration, isStoreGenerationCurrent, runStoreWrite } from '../../lib/storeGeneration';
import {
  type WorkbenchViewMode,
  formatCountdownMs,
  makeOverrideIdempotencyKey,
  makeSrsOverrideKey,
} from './workbenchHelpers';

type RatingWrite = {
  key: string;
  generation: number;
  // Câu có thể được tải lại từ bản đọc bắt đầu trước khi ghi xong.
  patch?: Partial<StudySessionSrsStateDto>;
};

function ratingKey({ session, activeItem }: StudySessionStateDto) {
  return makeSrsOverrideKey(session.id, activeItem.sessionItemId, activeItem.srs?.lastLogId);
}

function applyRating(state: StudySessionStateDto, patch: Partial<StudySessionSrsStateDto>) {
  const item = state.activeItem;
  if (!item.srs) return state;
  return { ...state, activeItem: { ...item, srs: { ...item.srs, ...patch } } };
}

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
  const ratings = useRef(new Map<number, RatingWrite>());
  const visibleRatingKey = useRef<string | null>(null);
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
  const isOverridingSrs = overridingSrsKey !== null && !!sessionState && ratingKey(sessionState) === overridingSrsKey;

  const clearSrsOverride = useCallback(() => {
    ratings.current.clear();
    if (!unmountedRef.current) setOverridingSrsKey(null);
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
        setSetupError(formatActionErrorVi(err, 'Chưa tải được bộ lọc và phiên học. Hãy thử lại.'));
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
      const itemId = next.activeItem.sessionItemId;
      const write = ratings.current.get(itemId);
      const key = ratingKey(next);
      if (write && write.key === key && isStoreGenerationCurrent(write.generation)) {
        if (write.patch) next = applyRating(next, write.patch);
        setOverridingSrsKey(write.patch ? null : key);
      } else {
        // Một log khác đã thay thế log đích. Không cho phản hồi cũ đè lên nó.
        ratings.current.delete(itemId);
        setOverridingSrsKey(null);
      }
      visibleRatingKey.current = ratingKey(next);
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
    [onSelectQuestionIdRef],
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
        let dto: StudySessionStateDto;
        if (isPractice(sessionId)) {
          dto = await changePractice(sessionId, itemOrdinal == null || autoResumePaused ? { type: 'observeClock' } : { type: 'openItem', itemOrdinal }, gen);
        } else {
          const res = await runStoreWrite(
            gen,
            () => ashApi.studyGetSessionState(sessionId, itemOrdinal ?? null),
            isStillCurrent,
          );
          if (!res.executed) return;
          dto = res.value;
        }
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
            const res = await runStoreWrite(
              gen,
              () => ashApi.studyGetSessionState(sessionId, itemOrdinal),
              isStillCurrent,
            );
            if (!res.executed || !isStillCurrent() || !isStoreGenerationCurrent(gen)) return;
            dto = res.value;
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
          setSessionError(formatActionErrorVi(err, pressedAt === undefined
            ? 'Chưa mở được phiên học. Hãy thử lại.' : 'Chưa chuyển được câu. Hãy thử lại.'));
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
          setSessionError(formatActionErrorVi(err, 'Chưa kiểm tra được đồng hồ bài thi. Hãy thử lại.'));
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
        const msg = formatActionErrorVi(err, 'Chưa tạo được phiên học. Hãy thử lại.');
        if (expectedLimitForNotice !== null && msg === NO_MATCHING_QUESTIONS_VI && onAutoStartEmptyRef.current) {
          onAutoStartEmptyRef.current();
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
          setSessionError(formatActionErrorVi(err, 'Chưa mở được phiên ôn cấp tốc. Hãy thử lại.'));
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
          setSessionError(formatActionErrorVi(err, 'Chưa mở được phiên luyện câu sai. Hãy thử lại.'));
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
        const res = await runStoreWrite(gen, () => ashApi.studyGetSessionState(summary.id), isStillCurrent);
        if (!res.executed) return;
        dto = res.value;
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
        setSetupError(formatActionErrorVi(err, 'Chưa mở được phiên học. Hãy thử lại.'));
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
        setSessionError(formatActionErrorVi(err, 'Chưa nộp được câu trả lời. Hãy thử lại.'));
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
        setSessionError(formatActionErrorVi(err, 'Chưa khóa được bước này. Hãy thử lại.'));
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
        setSessionError(formatActionErrorVi(err, 'Chưa tạm dừng hoặc tiếp tục được phiên. Hãy thử lại.'));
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
      let next: StudySessionStateDto;
      if (practice) {
        next = await changePractice(id, { type: 'observeClock' }, gen);
      } else {
        const res = await runStoreWrite(
          gen,
          () => ashApi.studyGetSessionState(id, activeItem.itemOrdinal),
          () => !stale(),
        );
        if (!res.executed) return;
        next = res.value;
      }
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
          visibleRatingKey.current = null;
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
      if (!stale()) setSessionError(formatActionErrorVi(err, 'Chưa kết thúc được phiên. Hãy thử lại.'));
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
    visibleRatingKey.current = null;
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
      if (isStrictExam || busyRef.current || isSessionBusy || !sessionState || !activeItem?.srs?.lastLogId) return;
      const key = ratingKey(sessionState);
      if (!key || visibleRatingKey.current !== key) return;
      const itemId = activeItem.sessionItemId;
      const previous = ratings.current.get(itemId);
      if (previous?.key === key && !previous.patch && isStoreGenerationCurrent(previous.generation)) return;

      const logId = activeItem.srs.lastLogId;
      const gen = getStoreGeneration();
      const write: RatingWrite = { key, generation: gen };
      const idempotencyKey = makeOverrideIdempotencyKey(logId, ratingCode, ++overrideSeqRef.current);
      const current = () => !unmountedRef.current && ratings.current.get(itemId) === write;
      ratings.current.set(itemId, write);
      setOverridingSrsKey(key);
      setSessionError(null);
      try {
        const res = await runStoreWrite(gen, () => ashApi.srsOverrideReview(logId, ratingCode, idempotencyKey), current);
        if (!res.executed || !current() || !isStoreGenerationCurrent(gen)) return;
        const { card, log, intervalPreviews, intervalPreviewsExact } = res.value;
        write.patch = {
          state: card.state, stability: card.stability, difficulty: card.difficulty,
          scheduledDays: card.scheduledDays, dueEpochMs: card.dueEpochMs,
          lastReviewEpochMs: card.lastReviewEpochMs, reps: card.reps, lapses: card.lapses,
          lastLogId: log.id, currentRating: log.rating, ratingSource: log.ratingSource,
          intervalPreviews, intervalPreviewsExact: intervalPreviewsExact ?? true, overrideFailedRating: null,
        };
      } catch (err) {
        if (!current() || !isStoreGenerationCurrent(gen)) return;
        write.patch = { overrideFailedRating: ratingCode };
        if (visibleRatingKey.current === key) setSessionError(formatActionErrorVi(err, 'Chưa lưu được mức nhớ. Hãy chọn lại.'));
      } finally {
        if (current()) {
          const patch = write.patch;
          if (!patch) ratings.current.delete(itemId);
          if (visibleRatingKey.current === key) {
            setOverridingSrsKey(null);
            if (patch) {
              if (patch.lastLogId) {
                visibleRatingKey.current = makeSrsOverrideKey(sessionState.session.id, itemId, patch.lastLogId);
              }
              setSessionState(prev => prev && ratingKey(prev) === key ? applyRating(prev, patch) : prev);
            }
          }
        }
      }
      if (write.patch?.lastLogId) onDataChangedRef.current?.();
    },
    [isStrictExam, isSessionBusy, sessionState, activeItem, unmountedRef],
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
