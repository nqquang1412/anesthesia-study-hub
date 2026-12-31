import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useBackLayer } from '../../lib/backStack';
import {
  isEditableTarget,
  isSingleKeyShortcut,
  shouldIgnoreGlobalShortcut,
} from '../../lib/keyboard';
import {
  extractErrorRawString,
  formatActionErrorVi,
  parseRestoreErrorCode,
} from '../../lib/restoreErrors';
import {
  getStoreGeneration,
  isStoreGenerationCurrent,
  runStoreWrite,
  subscribeStoreGeneration,
} from '../../lib/storeGeneration';
import {
  ashApi,
  type ExamMissedCardsPlan,
  type StudySessionSummaryDto,
} from '../../lib/tauriApi';
import { useBusyAction } from '../../lib/useDelayedBusy';

export interface ExamMissedCardView {
  session: string;
  total: number;
  turn: number;
  skipped: number;
  id: string | null;
  version: number;
  front: string;
  back: string | null;
  occlusion: boolean;
}

export type ExamMissedCardAction = 'reveal' | 'again' | 'known' | 'skip' | 'close';

export interface UseExamMissedCardsCramOptions {
  session: StudySessionSummaryDto;
  missedCount: number;
  expanded: boolean;
  isStrictExam?: boolean;
  disabled?: boolean;
  refreshSeq?: number;
}

export function isOfficialSubmittedExamSession(
  session: StudySessionSummaryDto,
  missedCount: number,
  isStrictExam = false,
): boolean {
  if (isStrictExam) return false;
  if (session.mode !== 'exam' || session.status !== 'submitted') return false;
  if (missedCount <= 0) return false;
  const trimmed = session.id.trim();
  if (!trimmed || trimmed !== session.id) return false;
  if (trimmed.toLowerCase().startsWith('practice:')) return false;
  return true;
}

function isStrictExamError(err: unknown): boolean {
  const raw = extractErrorRawString(err).trim();
  return (
    parseRestoreErrorCode(raw) === 'exam_active' ||
    raw.includes('Hãy kết thúc bài thi trước.')
  );
}

function isDriftError(err: unknown): boolean {
  const raw = extractErrorRawString(err).trim();
  return (
    raw.includes('Danh sách thẻ đã thay đổi') ||
    raw.includes('Danh sách đã thay đổi')
  );
}

async function closeRamSessionBestEffort(
  sessionId: string | null,
  turn: number,
  gen: number,
): Promise<void> {
  if (!sessionId || !isStoreGenerationCurrent(gen)) return;
  try {
    await invoke<ExamMissedCardView | null>('studio_card_action', {
      action: 'close',
      session: sessionId,
      turn,
    });
  } catch {
    // Bỏ qua lỗi phụ khi hoàn nguyên phiên RAM best-effort để giữ nguyên lỗi gốc.
  }
}

export function useExamMissedCardsCram({
  session,
  missedCount,
  expanded,
  isStrictExam = false,
  disabled = false,
  refreshSeq = 0,
}: UseExamMissedCardsCramOptions) {
  const eligible = isOfficialSubmittedExamSession(session, missedCount, isStrictExam);
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [summary, setSummary] = useState<ExamMissedCardsPlan | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [strictBlocked, setStrictBlocked] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [driftNotice, setDriftNotice] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [activeCard, setActiveCard] = useState<ExamMissedCardView | null>(null);
  const [cardError, setCardError] = useState<string | null>(null);
  const [storeGenVersion, setStoreGenVersion] = useState(() => getStoreGeneration());

  const unmountedRef = useRef(false);
  const sessionIdRef = useRef(session.id);
  const previewOpenRef = useRef(previewOpen);
  previewOpenRef.current = previewOpen;
  const activeCardRef = useRef<ExamMissedCardView | null>(null);
  const activeCardGenRef = useRef<number | null>(null);
  const composingRef = useRef(false);
  const loadSeqRef = useRef(0);
  const cardActionSeqRef = useRef(0);
  const loadedMarkerRef = useRef<{
    sessionId: string;
    refreshSeq: number;
    gen: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const actionBusy = useBusyAction<'confirm' | ExamMissedCardAction>();

  const setActiveCardState = useCallback(
    (next: ExamMissedCardView | null, gen: number | null = null) => {
      activeCardRef.current = next;
      activeCardGenRef.current = next ? gen : null;
      setActiveCard(next);
    },
    [],
  );

  const closeActiveCardBestEffort = useCallback(() => {
    const current = activeCardRef.current;
    const gen = activeCardGenRef.current;
    activeCardRef.current = null;
    activeCardGenRef.current = null;
    if (current && gen !== null) {
      closeRamSessionBestEffort(current.session, current.turn + current.skipped, gen);
    }
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      loadSeqRef.current += 1;
      cardActionSeqRef.current += 1;
      closeActiveCardBestEffort();
    };
  }, [closeActiveCardBestEffort]);

  useEffect(() => {
    sessionIdRef.current = session.id;
    loadSeqRef.current += 1;
    cardActionSeqRef.current += 1;
    loadedMarkerRef.current = null;
    closeActiveCardBestEffort();
    setLoadState('idle');
    setSummary(null);
    setLoadError(null);
    setStrictBlocked(false);
    setPreviewOpen(false);
    setDriftNotice(null);
    setConfirmError(null);
    setActiveCardState(null);
    setCardError(null);
  }, [session.id, closeActiveCardBestEffort, setActiveCardState]);

  useEffect(() => {
    return subscribeStoreGeneration((nextGen) => {
      loadSeqRef.current += 1;
      cardActionSeqRef.current += 1;
      loadedMarkerRef.current = null;
      activeCardRef.current = null;
      activeCardGenRef.current = null;
      if (unmountedRef.current) return;
      setPreviewOpen(false);
      setActiveCard(null);
      setDriftNotice(null);
      setConfirmError(null);
      setCardError(null);
      setSummary(null);
      setLoadError(null);
      setLoadState('idle');
      setStoreGenVersion(nextGen);
    });
  }, []);

  const loadSummary = useCallback(
    async (opts?: { preservePreview?: boolean; driftReload?: boolean }) => {
      if (!eligible) return;
      const targetSessionId = session.id;
      const targetRefreshSeq = refreshSeq;
      const gen = getStoreGeneration();
      const seq = ++loadSeqRef.current;
      const isStillCurrent = () =>
        !unmountedRef.current &&
        loadSeqRef.current === seq &&
        sessionIdRef.current === targetSessionId &&
        isStoreGenerationCurrent(gen);

      setLoadState('loading');
      setLoadError(null);
      if (!opts?.preservePreview) {
        setConfirmError(null);
        setDriftNotice(null);
      }

      try {
        const res = await runStoreWrite(
          gen,
          () => ashApi.studioExamMissedCardsCram(targetSessionId, null),
          isStillCurrent,
        );
        if (!res.executed || !isStillCurrent()) return;
        loadedMarkerRef.current = {
          sessionId: targetSessionId,
          refreshSeq: targetRefreshSeq,
          gen,
        };
        setStrictBlocked(false);
        setSummary(res.value);
        setLoadState('ready');
        if (opts?.driftReload) {
          setDriftNotice(
            res.value.plan.items.length > 0
              ? 'Danh sách thẻ đã thay đổi. Đã tải lại bản xem trước, hãy kiểm tra và xác nhận lại.'
              : 'Danh sách thẻ đã thay đổi. Hiện không còn thẻ phù hợp để ôn.',
          );
        }
      } catch (err) {
        if (!isStillCurrent()) return;
        if (isStrictExamError(err)) {
          setStrictBlocked(true);
          setSummary(null);
          setPreviewOpen(false);
          setActiveCardState(null);
          setLoadState('idle');
          return;
        }
        setLoadError(
          formatActionErrorVi(err, 'Chưa tải được danh sách thẻ đã có. Hãy thử lại.'),
        );
        setLoadState('error');
      }
    },
    [eligible, session.id, refreshSeq, setActiveCardState],
  );

  useEffect(() => {
    if (!eligible || !expanded || strictBlocked) return;
    const marker = loadedMarkerRef.current;
    if (
      marker &&
      marker.sessionId === session.id &&
      marker.refreshSeq === refreshSeq &&
      marker.gen === storeGenVersion
    ) {
      return;
    }
    void loadSummary({ preservePreview: previewOpenRef.current });
  }, [eligible, expanded, strictBlocked, session.id, refreshSeq, storeGenVersion, loadSummary]);

  const openPreview = useCallback(() => {
    setConfirmError(null);
    setDriftNotice(null);
    setPreviewOpen(true);
  }, []);

  const closePreview = useCallback(() => {
    setPreviewOpen(false);
    setConfirmError(null);
    setDriftNotice(null);
    queueMicrotask(() => triggerRef.current?.focus({ preventScroll: true }));
  }, []);

  const handleCardAction = useCallback(
    async (action: ExamMissedCardAction) => {
      const current = activeCardRef.current;
      if (!current) return;
      if (action !== 'close' && disabled) return;
      const targetSessionId = session.id;
      const gen = getStoreGeneration();
      const seq = ++cardActionSeqRef.current;
      const isStillCurrent = () =>
        !unmountedRef.current &&
        cardActionSeqRef.current === seq &&
        sessionIdRef.current === targetSessionId &&
        isStoreGenerationCurrent(gen);

      await actionBusy.run(action, async () => {
        setCardError(null);
        try {
          const next = await invoke<ExamMissedCardView | null>('studio_card_action', {
            action,
            session: current.session,
            turn: current.turn + current.skipped,
          });
          if (!isStillCurrent()) {
            if (action !== 'close' && next !== null && next.session === current.session) {
              await closeRamSessionBestEffort(
                current.session,
                next.turn + next.skipped,
                gen,
              );
            }
            return;
          }
          if (action === 'close' || next === null) {
            setActiveCardState(null);
            queueMicrotask(() => triggerRef.current?.focus({ preventScroll: true }));
          } else {
            setActiveCardState(next, gen);
          }
        } catch (err) {
          actionBusy.resetVisual();
          if (!isStillCurrent()) return;
          if (isStrictExamError(err)) {
            setStrictBlocked(true);
            setPreviewOpen(false);
            setActiveCardState(null);
            setSummary(null);
            return;
          }
          setCardError(
            formatActionErrorVi(
              err,
              action === 'close'
                ? 'Chưa đóng được phiên ôn thẻ. Hãy thử lại.'
                : 'Chưa thực hiện được thao tác với thẻ. Hãy thử lại.',
            ),
          );
        }
      });
    },
    [disabled, session.id, actionBusy, setActiveCardState],
  );

  useEffect(() => {
    if (!expanded && previewOpen) {
      setPreviewOpen(false);
      setConfirmError(null);
      setDriftNotice(null);
    }
  }, [expanded, previewOpen]);

  const hasActiveCard = activeCard !== null;
  const [cardBackLayerArmed, setCardBackLayerArmed] = useState(false);

  useEffect(() => {
    setCardBackLayerArmed(expanded && hasActiveCard);
  }, [expanded, hasActiveCard]);

  useBackLayer(eligible && !strictBlocked && expanded && previewOpen && !activeCard, () => {
    if (actionBusy.isBusy()) return 'handled';
    closePreview();
    return 'handled';
  });

  useBackLayer(
    eligible && !strictBlocked && expanded && hasActiveCard && cardBackLayerArmed,
    () => {
      if (actionBusy.isBusy()) return 'handled';
      void handleCardAction('close');
      return 'handled';
    },
  );

  useEffect(() => {
    if (!eligible || strictBlocked || !expanded || !hasActiveCard) {
      composingRef.current = false;
      return;
    }

    let composingTarget: EventTarget | null = null;
    const isCurrentlyComposing = () => {
      if (composingTarget instanceof Element && !composingTarget.isConnected) {
        composingTarget = null;
        composingRef.current = false;
      }
      return composingRef.current;
    };

    const onCompositionStart = (event: Event) => {
      composingTarget = event.target;
      composingRef.current = true;
    };
    const onCompositionEnd = () => {
      composingTarget = null;
      composingRef.current = false;
    };
    const onFocusOut = (event: Event) => {
      if (event.target === composingTarget) {
        composingTarget = null;
        composingRef.current = false;
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || disabled || actionBusy.isBusy()) {
        return;
      }
      const current = activeCardRef.current;
      if (!current || !current.id) return;
      if (event.target instanceof Element && isEditableTarget(event.target)) {
        return;
      }
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      if (isEditableTarget(activeEl)) {
        return;
      }
      if (
        activeEl?.closest('.inline-cloze-drawer') ||
        document.querySelector('dialog[open]:not(.is-docked), .evidence-sheet.is-open') !== null
      ) {
        return;
      }
      const composing = isCurrentlyComposing();
      if (shouldIgnoreGlobalShortcut(event, activeEl, composing)) {
        return;
      }

      if (current.back === null) {
        if (
          !activeEl?.closest('button, a, summary, [role="button"]') &&
          isSingleKeyShortcut(event, ' ', activeEl, composing)
        ) {
          event.preventDefault();
          void handleCardAction('reveal');
        }
        return;
      }

      if (isSingleKeyShortcut(event, '1', activeEl, composing)) {
        event.preventDefault();
        void handleCardAction('again');
      } else if (isSingleKeyShortcut(event, '2', activeEl, composing)) {
        event.preventDefault();
        void handleCardAction('known');
      }
    };

    window.addEventListener('compositionstart', onCompositionStart, true);
    window.addEventListener('compositionend', onCompositionEnd, true);
    window.addEventListener('focusout', onFocusOut, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('compositionstart', onCompositionStart, true);
      window.removeEventListener('compositionend', onCompositionEnd, true);
      window.removeEventListener('focusout', onFocusOut, true);
      window.removeEventListener('keydown', onKeyDown);
      composingTarget = null;
      composingRef.current = false;
    };
  }, [eligible, strictBlocked, expanded, hasActiveCard, disabled, actionBusy, handleCardAction]);

  const handleConfirmStart = useCallback(async () => {
    if (!eligible || !summary || summary.plan.items.length === 0 || disabled) return;
    const targetSessionId = session.id;
    const expectedPlan = summary.plan;
    const gen = getStoreGeneration();
    await actionBusy.run('confirm', async () => {
      const isStillCurrent = () =>
        !unmountedRef.current &&
        sessionIdRef.current === targetSessionId &&
        isStoreGenerationCurrent(gen);

      setConfirmError(null);
      setDriftNotice(null);
      setCardError(null);

      let openedSession: string | null = null;
      try {
        const res = await runStoreWrite(
          gen,
          () => ashApi.studioExamMissedCardsCram(targetSessionId, expectedPlan),
          isStillCurrent,
        );
        if (!res.executed) return;
        openedSession = res.value.plan.session?.trim() ? res.value.plan.session : null;
        if (!isStillCurrent()) {
          await closeRamSessionBestEffort(openedSession, 0, gen);
          return;
        }
        if (!openedSession) {
          actionBusy.resetVisual();
          setConfirmError('Chưa mở được phiên ôn thẻ. Hãy thử lại.');
          return;
        }
        const card = await invoke<ExamMissedCardView | null>('studio_card_action', {
          action: 'get',
          turn: 0,
        });
        if (!isStillCurrent()) {
          if (card === null) {
            await closeRamSessionBestEffort(openedSession, 0, gen);
          } else if (card.session === openedSession) {
            await closeRamSessionBestEffort(
              openedSession,
              card.turn + card.skipped,
              gen,
            );
          }
          return;
        }
        if (card) {
          if (card.session !== openedSession) {
            actionBusy.resetVisual();
            setConfirmError('Phiên ôn thẻ đã thay đổi. Hãy bắt đầu lại.');
            return;
          }
          setSummary(res.value);
          setPreviewOpen(false);
          setActiveCardState(card, gen);
        } else {
          await closeRamSessionBestEffort(openedSession, 0, gen);
          actionBusy.resetVisual();
          if (!isStillCurrent()) return;
          setConfirmError('Hiện không còn thẻ phù hợp để ôn.');
        }
      } catch (err) {
        await closeRamSessionBestEffort(openedSession, 0, gen);
        actionBusy.resetVisual();
        if (!isStillCurrent()) return;
        if (isStrictExamError(err)) {
          setStrictBlocked(true);
          setPreviewOpen(false);
          setActiveCardState(null);
          setSummary(null);
          return;
        }
        if (isDriftError(err)) {
          await loadSummary({ preservePreview: true, driftReload: true });
          return;
        }
        setConfirmError(
          formatActionErrorVi(err, 'Chưa bắt đầu được phiên ôn thẻ. Hãy thử lại.'),
        );
      }
    });
  }, [eligible, summary, disabled, session.id, actionBusy, loadSummary, setActiveCardState]);

  return {
    eligible,
    strictBlocked,
    loadState,
    summary,
    loadError,
    previewOpen,
    driftNotice,
    confirmError,
    activeCard,
    cardError,
    triggerRef,
    actionBusy,
    loadSummary,
    openPreview,
    closePreview,
    handleConfirmStart,
    handleCardAction,
  };
}
