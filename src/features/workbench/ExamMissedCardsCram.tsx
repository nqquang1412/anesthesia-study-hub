import { invoke } from '@tauri-apps/api/core';
import { Layers } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useBackLayer } from '../../lib/backStack';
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

export interface ExamMissedCardsCramProps {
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

async function closeCramSessionBestEffort(
  sessionId: string | null,
  gen: number,
): Promise<void> {
  if (!sessionId || !isStoreGenerationCurrent(gen)) return;
  try {
    await invoke<ExamMissedCardView | null>('studio_card_action', {
      action: 'close',
      session: sessionId,
      turn: 0,
    });
  } catch {
    // Bỏ qua lỗi phụ khi hoàn nguyên phiên RAM best-effort để giữ nguyên lỗi gốc.
  }
}

export function ExamMissedCardsCram({
  session,
  missedCount,
  expanded,
  isStrictExam = false,
  disabled = false,
  refreshSeq = 0,
}: ExamMissedCardsCramProps) {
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
  const loadSeqRef = useRef(0);
  const cardActionSeqRef = useRef(0);
  const loadedMarkerRef = useRef<{
    sessionId: string;
    refreshSeq: number;
    gen: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const startAction = useBusyAction<'confirm' | 'close'>();

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      loadSeqRef.current += 1;
      cardActionSeqRef.current += 1;
    };
  }, []);

  useEffect(() => {
    sessionIdRef.current = session.id;
    loadSeqRef.current += 1;
    cardActionSeqRef.current += 1;
    loadedMarkerRef.current = null;
    setLoadState('idle');
    setSummary(null);
    setLoadError(null);
    setStrictBlocked(false);
    setPreviewOpen(false);
    setDriftNotice(null);
    setConfirmError(null);
    setActiveCard(null);
    setCardError(null);
  }, [session.id]);

  useEffect(() => {
    return subscribeStoreGeneration((nextGen) => {
      loadSeqRef.current += 1;
      cardActionSeqRef.current += 1;
      loadedMarkerRef.current = null;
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
          setActiveCard(null);
          setLoadState('idle');
          return;
        }
        setLoadError(
          formatActionErrorVi(err, 'Chưa tải được danh sách thẻ đã có. Hãy thử lại.'),
        );
        setLoadState('error');
      }
    },
    [eligible, session.id, refreshSeq],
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

  const closePreview = useCallback(() => {
    setPreviewOpen(false);
    setConfirmError(null);
    setDriftNotice(null);
    queueMicrotask(() => triggerRef.current?.focus({ preventScroll: true }));
  }, []);

  const handleCloseActiveCard = useCallback(async () => {
    if (!activeCard) return;
    const closing = activeCard;
    const targetSessionId = session.id;
    const gen = getStoreGeneration();
    const seq = ++cardActionSeqRef.current;
    await startAction.run('close', async () => {
      setCardError(null);
      try {
        await invoke<ExamMissedCardView | null>('studio_card_action', {
          action: 'close',
          session: closing.session,
          turn: closing.turn + closing.skipped,
        });
        if (
          !unmountedRef.current &&
          cardActionSeqRef.current === seq &&
          sessionIdRef.current === targetSessionId &&
          isStoreGenerationCurrent(gen)
        ) {
          setActiveCard(null);
        }
      } catch (err) {
        startAction.resetVisual();
        if (
          !unmountedRef.current &&
          cardActionSeqRef.current === seq &&
          sessionIdRef.current === targetSessionId &&
          isStoreGenerationCurrent(gen)
        ) {
          setCardError(formatActionErrorVi(err, 'Chưa đóng được phiên ôn thẻ. Hãy thử lại.'));
        }
      }
    });
  }, [activeCard, session.id, startAction]);

  useEffect(() => {
    if (!expanded && previewOpen) {
      setPreviewOpen(false);
      setConfirmError(null);
      setDriftNotice(null);
    }
  }, [expanded, previewOpen]);

  useBackLayer(eligible && !strictBlocked && expanded && previewOpen && !activeCard, () => {
    if (startAction.isBusy()) return 'handled';
    closePreview();
    return 'handled';
  });

  useBackLayer(eligible && !strictBlocked && Boolean(activeCard), () => {
    if (startAction.isBusy()) return 'handled';
    void handleCloseActiveCard();
    return 'handled';
  });

  const handleConfirmStart = useCallback(async () => {
    if (!eligible || !summary || summary.plan.items.length === 0 || disabled) return;
    const targetSessionId = session.id;
    const expectedPlan = summary.plan;
    const gen = getStoreGeneration();
    await startAction.run('confirm', async () => {
      const isStillCurrent = () =>
        !unmountedRef.current &&
        sessionIdRef.current === targetSessionId &&
        isStoreGenerationCurrent(gen);

      setConfirmError(null);
      setDriftNotice(null);
      setCardError(null);

      let openedSessionId: string | null = null;
      try {
        const res = await runStoreWrite(
          gen,
          () => ashApi.studioExamMissedCardsCram(targetSessionId, expectedPlan),
          isStillCurrent,
        );
        if (!res.executed) return;
        openedSessionId = res.value.plan.session?.trim() ? res.value.plan.session : null;
        if (!isStillCurrent()) {
          await closeCramSessionBestEffort(openedSessionId, gen);
          return;
        }
        if (!openedSessionId) {
          startAction.resetVisual();
          setConfirmError('Chưa mở được phiên ôn thẻ. Hãy thử lại.');
          return;
        }
        const card = await invoke<ExamMissedCardView | null>('studio_card_action', {
          action: 'get',
          turn: 0,
        });
        if (!isStillCurrent()) {
          await closeCramSessionBestEffort(openedSessionId, gen);
          return;
        }
        if (card) {
          setSummary(res.value);
          setPreviewOpen(false);
          setActiveCard(card);
        } else {
          await closeCramSessionBestEffort(openedSessionId, gen);
          startAction.resetVisual();
          if (!isStillCurrent()) return;
          setConfirmError('Hiện không còn thẻ phù hợp để ôn.');
        }
      } catch (err) {
        await closeCramSessionBestEffort(openedSessionId, gen);
        startAction.resetVisual();
        if (!isStillCurrent()) return;
        if (isStrictExamError(err)) {
          setStrictBlocked(true);
          setPreviewOpen(false);
          setActiveCard(null);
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
  }, [eligible, summary, disabled, session.id, startAction, loadSummary]);

  if (!eligible || strictBlocked) return null;

  const cardCount = summary?.plan.items.length ?? 0;
  const countSummaryText = summary
    ? `${cardCount} thẻ từ ${summary.coveredQuestionCount}/${summary.missedQuestionCount} câu sai hoặc bỏ trống`
    : null;
  const canOpenPreview = !disabled && loadState === 'ready' && cardCount > 0 && !activeCard;

  return (
    <div className="exam-missed-cards-cram" data-testid="exam-missed-cards-cram">
      <div className="exam-missed-cards-row">
        <button
          ref={triggerRef}
          type="button"
          className="ash-btn min-h-touch"
          data-variant="secondary"
          data-testid="exam-missed-cards-cram-btn"
          disabled={!canOpenPreview}
          aria-expanded={previewOpen}
          onClick={() => {
            setConfirmError(null);
            setDriftNotice(null);
            setPreviewOpen(true);
          }}
        >
          <Layers size={16} aria-hidden="true" />
          <span>Ôn thẻ đã có</span>
        </button>

        {loadState === 'loading' && (
          <p role="status" className="exam-missed-cards-status">
            Đang kiểm tra thẻ đã có…
          </p>
        )}

        {loadState === 'ready' && countSummaryText && (
          <p className="exam-missed-cards-summary num">{countSummaryText}</p>
        )}
      </div>

      {loadState === 'ready' && cardCount === 0 && (
        <p className="exam-missed-cards-empty">
          Chưa có thẻ Basic hoặc Cloze liên kết với các câu này. Bạn vẫn có thể xem lại câu hoặc tạo Cloze bên dưới.
        </p>
      )}

      {loadState === 'error' && loadError && !previewOpen && (
        <div className="exam-missed-cards-error">
          <p role="alert">{loadError}</p>
          <button
            type="button"
            className="ash-btn min-h-touch"
            data-variant="secondary"
            data-testid="exam-missed-cards-retry-btn"
            disabled={disabled}
            onClick={() => void loadSummary()}
          >
            Thử lại
          </button>
        </div>
      )}

      {previewOpen && !activeCard && (
        <section
          className="exam-missed-cards-preview"
          data-testid="exam-missed-cards-preview"
          aria-label="Xem trước ôn thẻ đã có"
        >
          <div className="exam-missed-cards-preview-head">
            <h4>Ôn thẻ đã có · Không cập nhật FSRS</h4>
            {loadState === 'ready' && countSummaryText && <p className="num">{countSummaryText}</p>}
          </div>
          <p className="exam-missed-cards-note">
            Lượt ôn diễn ra tạm trong bộ nhớ, không cập nhật lịch FSRS-5 và không thay đổi điểm bài thi.
          </p>
          {loadState === 'loading' && (
            <p role="status" className="exam-missed-cards-status">
              Đang tải lại danh sách thẻ…
            </p>
          )}
          {driftNotice && <p role="alert">{driftNotice}</p>}
          {confirmError && <p role="alert">{confirmError}</p>}
          {loadState === 'error' && loadError && (
            <div className="exam-missed-cards-error">
              <p role="alert">{loadError}</p>
              <button
                type="button"
                className="ash-btn min-h-touch"
                data-variant="secondary"
                data-testid="exam-missed-cards-retry-btn"
                disabled={disabled || startAction.pending}
                onClick={() => void loadSummary({ preservePreview: true })}
              >
                Thử lại
              </button>
            </div>
          )}
          <div className="exam-missed-cards-preview-actions">
            <button
              type="button"
              className="ash-btn min-h-touch"
              data-variant="secondary"
              disabled={startAction.pending}
              onClick={closePreview}
            >
              Quay lại
            </button>
            <button
              type="button"
              className="ash-btn min-h-touch"
              data-variant="primary"
              data-testid="exam-missed-cards-start-btn"
              {...startAction.buttonProps(
                'confirm',
                disabled || loadState !== 'ready' || cardCount === 0,
              )}
              onClick={() => void handleConfirmStart()}
            >
              Bắt đầu
            </button>
          </div>
        </section>
      )}

      {activeCard && (
        <section
          className="exam-missed-cards-session"
          data-testid="exam-missed-cards-session"
          aria-label="Ôn thẻ đã có · Không cập nhật FSRS"
        >
          <div className="exam-missed-cards-preview-head">
            <h4>Ôn thẻ đã có · Không cập nhật FSRS</h4>
            <p className="num">
              {activeCard.total} thẻ · {activeCard.turn} lượt đã ôn
              {activeCard.skipped > 0 ? ` · ${activeCard.skipped} bỏ qua` : ''}
            </p>
          </div>
          {cardError && <p role="alert">{cardError}</p>}
          {activeCard.id ? (
            <div className="exam-missed-cards-face">
              <p data-testid="exam-missed-cards-front" className="exam-missed-cards-front">
                {activeCard.front}
              </p>
            </div>
          ) : (
            <p role="status">Đã hoàn tất phiên ôn thẻ.</p>
          )}
          <div className="exam-missed-cards-preview-actions">
            <button
              type="button"
              className="ash-btn min-h-touch"
              data-variant="secondary"
              data-testid="exam-missed-cards-close-btn"
              {...startAction.buttonProps('close')}
              onClick={() => void handleCloseActiveCard()}
            >
              {activeCard.id ? 'Bỏ phiên' : 'Đóng kết quả'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
