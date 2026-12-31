import './workbenchControls.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, ChevronDown, Layers, Play, RotateCcw } from 'lucide-react';
import { Radio, RadioGroup } from '../../components/RadioGroup';
import { getStoreGeneration, isStoreGenerationCurrent } from '../../lib/storeGeneration';
import { ashApi, type StudySessionItemNavDto, type StudySessionSummaryDto } from '../../lib/tauriApi';
import { busyButtonProps, useDelayedBusy } from '../../lib/useDelayedBusy';
import { submittedStatus } from './QuestionNav';

function isCardCountsRecord(value: unknown): value is Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every(
    (count) => typeof count === 'number' && Number.isFinite(count) && count >= 0,
  );
}

export interface SubmittedSessionSummaryProps {
  session: StudySessionSummaryDto;
  navItems: readonly StudySessionItemNavDto[];
  activeOrdinal: number;
  isSessionBusy: boolean;
  loadingClozeOrdinal?: number | null;
  followupError?: string | null;
  refreshSeq?: number;
  onJumpToItem: (itemOrdinal: number) => void;
  onCreateClozeForItem: (item: StudySessionItemNavDto) => void;
  onStartCramMissed: (questionIds: number[]) => void;
  onStartTutorMissed: (questionIds: number[]) => void;
}

export function MissedItems({
  items: missedItems, activeOrdinal, isSessionBusy, loadingClozeOrdinal = null, followupError = null, refreshSeq = 0, onJumpToItem, onCreateClozeForItem,
}: Pick<SubmittedSessionSummaryProps, 'isSessionBusy' | 'loadingClozeOrdinal' | 'followupError' | 'refreshSeq' | 'onJumpToItem' | 'onCreateClozeForItem'> & {
  items: readonly StudySessionItemNavDto[];
  activeOrdinal?: number;
}) {
  const [onlyWithoutCard, setOnlyWithoutCard] = useState(false);
  const [cardCounts, setCardCounts] = useState<Record<string, number> | null>(null);
  const [countsLoading, setCountsLoading] = useState(false);
  const [countsError, setCountsError] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);
  const unmountedRef = useRef(false);
  const prevIdsKeyRef = useRef<string | null>(null);
  const prevRefreshSeqRef = useRef(refreshSeq);
  const hasCardCountsRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const questionIdsKey = useMemo(() => {
    const unique = new Set<number>();
    for (const item of missedItems) {
      if (typeof item.questionId === 'number' && Number.isInteger(item.questionId) && item.questionId > 0) {
        unique.add(item.questionId);
      }
    }
    return [...unique].sort((a, b) => a - b).join(',');
  }, [missedItems]);

  useEffect(() => {
    if (!questionIdsKey) {
      prevIdsKeyRef.current = '';
      prevRefreshSeqRef.current = refreshSeq;
      hasCardCountsRef.current = true;
      setCardCounts({});
      setCountsError(false);
      setCountsLoading(false);
      return;
    }
    const ids = questionIdsKey.split(',').map(Number);
    const sameKey = prevIdsKeyRef.current === questionIdsKey;
    const isBackgroundRefresh =
      sameKey && prevRefreshSeqRef.current !== refreshSeq && hasCardCountsRef.current;
    prevIdsKeyRef.current = questionIdsKey;
    prevRefreshSeqRef.current = refreshSeq;
    const gen = getStoreGeneration();
    let stale = false;
    if (!isBackgroundRefresh) {
      hasCardCountsRef.current = false;
      setCardCounts(null);
      setCountsLoading(true);
    }
    setCountsError(false);
    if (typeof ashApi.flashcardCountsByQuestions !== 'function') {
      hasCardCountsRef.current = false;
      setCardCounts(null);
      setCountsError(true);
      setCountsLoading(false);
      return;
    }
    let req: Promise<Record<string, number>>;
    try {
      req = ashApi.flashcardCountsByQuestions(ids);
    } catch {
      hasCardCountsRef.current = false;
      setCardCounts(null);
      setCountsError(true);
      setCountsLoading(false);
      return;
    }
    void Promise.resolve(req)
      .then((res) => {
        if (stale || unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        if (!isCardCountsRecord(res)) {
          hasCardCountsRef.current = false;
          setCardCounts(null);
          setCountsError(true);
          return;
        }
        hasCardCountsRef.current = true;
        setCardCounts(res);
        setCountsError(false);
      })
      .catch(() => {
        if (stale || unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        hasCardCountsRef.current = false;
        setCardCounts(null);
        setCountsError(true);
      })
      .finally(() => {
        if (stale || unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        setCountsLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [questionIdsKey, refreshSeq, retrySeq]);

  const lastLoadingOrdinalRef = useRef<number | null>(null);
  if (loadingClozeOrdinal !== null) {
    lastLoadingOrdinalRef.current = loadingClozeOrdinal;
  }
  const showClozeBusy = useDelayedBusy(loadingClozeOrdinal !== null, {
    resetImmediate: Boolean(followupError),
  });
  const displayClozeOrdinal = showClozeBusy
    ? (loadingClozeOrdinal ?? lastLoadingOrdinalRef.current)
    : null;
  const withoutCardItems = cardCounts !== null
    ? missedItems.filter((item) => (cardCounts[String(item.questionId)] ?? 0) === 0)
    : null;
  const filteredWithoutCard = onlyWithoutCard && withoutCardItems !== null;
  const displayedItems = filteredWithoutCard && withoutCardItems ? withoutCardItems : missedItems;
  return (
    <div className="flex flex-col gap-2">
      {missedItems.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <RadioGroup aria-label="Lọc câu sai theo thẻ FSRS-5" className="ash-seg-group">
            <Radio
              checked={!filteredWithoutCard}
              className="ash-seg min-h-touch tabular-nums"
              onClick={() => setOnlyWithoutCard(false)}
            >
              Tất cả ({missedItems.length.toLocaleString('vi-VN')})
            </Radio>
            <Radio
              checked={filteredWithoutCard}
              className="ash-seg min-h-touch tabular-nums"
              disabled={!withoutCardItems}
              onClick={() => setOnlyWithoutCard(true)}
            >
              Chưa có thẻ ({withoutCardItems ? withoutCardItems.length.toLocaleString('vi-VN') : '—'})
            </Radio>
          </RadioGroup>
          {!withoutCardItems && (
            <div className="flex flex-wrap items-center gap-2 text-label">
              <span role="status" className="submitted-summary-empty">
                {countsError ? 'Chưa xác định số thẻ.' : 'Đang tải số thẻ…'}
              </span>
              {!countsLoading && countsError && (
                <button
                  type="button"
                  className="ash-btn min-h-touch text-label"
                  data-variant="secondary"
                  data-size="sm"
                  onClick={() => setRetrySeq((s) => s + 1)}
                >
                  Thử lại
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {missedItems.length > 0 && displayedItems.length === 0 ? (
        <div className="flex flex-col items-start gap-2 py-2">
          <p className="submitted-summary-empty text-label">
            Tất cả câu sai và bỏ trống đều đã có thẻ FSRS-5.
          </p>
          <button
            type="button"
            className="ash-btn min-h-touch text-label"
            data-variant="secondary"
            onClick={() => setOnlyWithoutCard(false)}
          >
            Hiện tất cả
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2" role="list" aria-label="Danh sách câu sai và bỏ trống">
          {displayedItems.map((item) => {
            const unanswered = submittedStatus(item) === 'unanswered';
            const isCurrent = item.itemOrdinal === activeOrdinal;
            const isLoadingCloze = loadingClozeOrdinal === item.itemOrdinal;
            const cardCount = cardCounts !== null ? (cardCounts[String(item.questionId)] ?? 0) : 0;
            return (
              <div
                key={item.sessionItemId}
                role="listitem"
                data-testid={`missed-item-${item.itemOrdinal}`}
                data-current={isCurrent ? 'true' : undefined}
                className="submitted-missed-item flex flex-wrap items-center justify-between gap-2"
              >
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="num text-label font-medium">
                    Câu #{item.itemOrdinal} · {item.externalId}
                  </span>
                  <span
                    className="submitted-missed-badge"
                    data-tone={unanswered ? 'warn' : 'danger'}
                  >
                    {unanswered ? 'Bỏ trống' : 'Sai'}
                  </span>
                  {cardCount > 0 && (
                    <span
                      data-testid={`missed-item-card-count-${item.itemOrdinal}`}
                      className="submitted-missed-badge num"
                      data-tone="ok"
                    >
                      Đã có {cardCount.toLocaleString('vi-VN')} thẻ
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isSessionBusy}
                    aria-label={`Xem giải thích / PDF câu ${item.itemOrdinal}`}
                    onClick={() => onJumpToItem(item.itemOrdinal)}
                    className="ash-btn min-h-touch text-label"
                    data-variant="secondary"
                    data-size="sm"
                  >
                    <BookOpen size={12} aria-hidden="true" />
                    <span>Xem giải thích / PDF</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSessionBusy || loadingClozeOrdinal !== null}
                    {...busyButtonProps(displayClozeOrdinal === item.itemOrdinal)}
                    aria-label={`${isLoadingCloze ? 'Đang tải' : 'Tạo Cloze'} câu ${item.itemOrdinal}`}
                    onClick={() => onCreateClozeForItem(item)}
                    className="ash-btn min-h-touch text-label"
                    data-variant="secondary"
                    data-size="sm"
                  >
                    <Layers size={12} aria-hidden="true" />
                    <span>{isLoadingCloze ? 'Đang tải…' : 'Tạo Cloze'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function SubmittedSessionSummary({
  session,
  navItems,
  activeOrdinal,
  isSessionBusy,
  loadingClozeOrdinal = null,
  followupError = null,
  refreshSeq = 0,
  onJumpToItem,
  onCreateClozeForItem,
  onStartCramMissed,
  onStartTutorMissed,
}: SubmittedSessionSummaryProps) {
  const correctCount =
    navItems.length > 0
      ? navItems.filter((item) => item.isCorrect === true).length
      : session.correctCount;
  const missedItems = navItems.filter((item) => !item.isCorrect);
  const unansweredCount =
    navItems.length > 0
      ? missedItems.filter((item) => submittedStatus(item) === 'unanswered').length
      : session.unansweredCount;
  const wrongCount =
    navItems.length > 0
      ? missedItems.length - unansweredCount
      : session.incorrectCount;

  const missedQuestionIds = Array.from(new Set(missedItems.map((item) => item.questionId)));

  const countBadges = (
    <div className="num flex flex-wrap items-center gap-1.5 text-label">
      <span
        data-testid="summary-correct-count"
        className="submitted-count-badge"
        data-tone="ok"
      >
        Đúng: {correctCount.toLocaleString('vi-VN')}
      </span>
      <span
        data-testid="summary-wrong-count"
        className="submitted-count-badge"
        data-tone="danger"
      >
        Sai: {wrongCount.toLocaleString('vi-VN')}
      </span>
      <span
        data-testid="summary-unanswered-count"
        className="submitted-count-badge"
        data-tone="warn"
      >
        Bỏ trống: {unansweredCount.toLocaleString('vi-VN')}
      </span>
    </div>
  );

  return (
    <section
      data-testid="submitted-session-summary"
      aria-label="Tổng kết phiên đã nộp"
      className="submitted-summary-card"
    >
      {missedItems.length === 0 ? (
        <div className="submitted-summary-bar">
          <div className="submitted-summary-head">
            <h2 className="submitted-summary-title text-body font-semibold">
              Tổng kết
            </h2>
            {countBadges}
          </div>
          <p className="submitted-summary-empty text-label">
            Không có câu sai hoặc bỏ trống trong phiên này.
          </p>
        </div>
      ) : (
        <details
          key={session.id}
          data-testid="submitted-missed-drawer"
          className="submitted-summary-details"
        >
          <summary className="submitted-summary-bar explain-tier-summary">
            <span className="submitted-summary-head">
              <span className="submitted-summary-title text-label font-semibold">
                Tổng kết
              </span>
              {countBadges}
            </span>
            <span className="submitted-summary-trigger">
              <span>Xem {missedItems.length} câu sai / bỏ trống &amp; ôn lại</span>
              <ChevronDown size={16} className="explain-tier-chevron shrink-0" aria-hidden="true" />
            </span>
          </summary>

          <div className="submitted-summary-body">
            <MissedItems items={missedItems} activeOrdinal={activeOrdinal} isSessionBusy={isSessionBusy}
              loadingClozeOrdinal={loadingClozeOrdinal} followupError={followupError} refreshSeq={refreshSeq}
              onJumpToItem={onJumpToItem} onCreateClozeForItem={onCreateClozeForItem} />

            {missedQuestionIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  data-testid="summary-cram-missed-btn"
                  disabled={isSessionBusy}
                  onClick={() => onStartCramMissed(missedQuestionIds)}
                  className="ash-btn min-h-touch text-label"
                  data-variant="secondary"
                >
                  <RotateCcw size={16} aria-hidden="true" />
                  <span>Ôn cấp tốc câu sai (Không cập nhật FSRS)</span>
                </button>
                <button
                  type="button"
                  data-testid="summary-tutor-missed-btn"
                  disabled={isSessionBusy}
                  onClick={() => onStartTutorMissed(missedQuestionIds)}
                  className="ash-btn min-h-touch text-label"
                  data-variant="secondary"
                >
                  <Play size={16} aria-hidden="true" />
                  <span>Tạo phiên Tutor sửa sai (Cập nhật FSRS)</span>
                </button>
              </div>
            )}
          </div>
        </details>
      )}

      {followupError && (
        <p role="alert" className="submitted-summary-error text-label">
          {followupError}
        </p>
      )}
    </section>
  );
}
