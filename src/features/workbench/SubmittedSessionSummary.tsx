import { BookOpen, ChevronDown, Layers, Play, RotateCcw } from 'lucide-react';
import type { StudySessionItemNavDto, StudySessionSummaryDto } from '../../lib/tauriApi';
import { submittedStatus } from './QuestionNav';

export interface SubmittedSessionSummaryProps {
  session: StudySessionSummaryDto;
  navItems: readonly StudySessionItemNavDto[];
  activeOrdinal: number;
  isSessionBusy: boolean;
  loadingClozeOrdinal?: number | null;
  followupError?: string | null;
  onJumpToItem: (itemOrdinal: number) => void;
  onCreateClozeForItem: (item: StudySessionItemNavDto) => void;
  onStartCramMissed: (questionIds: number[]) => void;
  onStartTutorMissed: (questionIds: number[]) => void;
}

export function MissedItems({
  items: missedItems, activeOrdinal, isSessionBusy, loadingClozeOrdinal = null, onJumpToItem, onCreateClozeForItem,
}: Pick<SubmittedSessionSummaryProps, 'isSessionBusy' | 'loadingClozeOrdinal' | 'onJumpToItem' | 'onCreateClozeForItem'> & {
  items: readonly StudySessionItemNavDto[];
  activeOrdinal?: number;
}) {
  return (
    <div className="flex flex-col gap-2" role="list" aria-label="Danh sách câu sai và bỏ trống">
      {missedItems.map((item) => {
        const unanswered = submittedStatus(item) === 'unanswered';
        const isCurrent = item.itemOrdinal === activeOrdinal;
        const isLoadingCloze = loadingClozeOrdinal === item.itemOrdinal;
        return (
          <div
            key={item.sessionItemId}
            role="listitem"
            data-testid={`missed-item-${item.itemOrdinal}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2"
            style={{
              borderColor: isCurrent ? 'var(--accent)' : 'var(--border)',
              backgroundColor: 'var(--bg-page)',
            }}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-mono tabular-nums text-xs font-medium">
                Câu #{item.itemOrdinal} · {item.externalId}
              </span>
              <span
                className="rounded px-1.5 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: unanswered ? 'var(--warn-soft)' : 'var(--danger-soft)',
                  color: unanswered ? 'var(--warn)' : 'var(--danger)',
                }}
              >
                {unanswered ? 'Bỏ trống' : 'Sai'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isSessionBusy}
                aria-label={`Xem giải thích / PDF câu ${item.itemOrdinal}`}
                onClick={() => onJumpToItem(item.itemOrdinal)}
                className="secondary-btn min-h-[48px] px-3 text-xs md:h-8 md:min-h-8"
              >
                <BookOpen size={13} aria-hidden="true" />
                <span>Xem giải thích / PDF</span>
              </button>
              <button
                type="button"
                disabled={isSessionBusy || loadingClozeOrdinal !== null}
                aria-label={`${isLoadingCloze ? 'Đang tải' : 'Tạo Cloze'} câu ${item.itemOrdinal}`}
                onClick={() => onCreateClozeForItem(item)}
                className="secondary-btn min-h-[48px] px-3 text-xs md:h-8 md:min-h-8"
              >
                <Layers size={13} aria-hidden="true" />
                <span>{isLoadingCloze ? 'Đang tải…' : 'Tạo Cloze'}</span>
              </button>
            </div>
          </div>
        );
      })}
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
    <div className="font-mono tabular-nums flex flex-wrap items-center gap-1.5 text-xs">
      <span
        data-testid="summary-correct-count"
        className="rounded-md px-2 py-0.5 font-medium"
        style={{ backgroundColor: 'var(--ok-soft)', color: 'var(--ok)' }}
      >
        Đúng: {correctCount.toLocaleString('vi-VN')}
      </span>
      <span
        data-testid="summary-wrong-count"
        className="rounded-md px-2 py-0.5 font-medium"
        style={{ backgroundColor: 'var(--danger-soft)', color: 'var(--danger)' }}
      >
        Sai: {wrongCount.toLocaleString('vi-VN')}
      </span>
      <span
        data-testid="summary-unanswered-count"
        className="rounded-md px-2 py-0.5 font-medium"
        style={{ backgroundColor: 'var(--warn-soft)', color: 'var(--warn)' }}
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
            <h2 className="m-0 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              Tổng kết
            </h2>
            {countBadges}
          </div>
          <p className="m-0 text-xs" style={{ color: 'var(--text-secondary)' }}>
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
              <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Tổng kết
              </span>
              {countBadges}
            </span>
            <span className="submitted-summary-trigger">
              <span>Xem {missedItems.length} câu sai / bỏ trống &amp; ôn lại</span>
              <ChevronDown size={15} className="explain-tier-chevron shrink-0" aria-hidden="true" />
            </span>
          </summary>

          <div className="submitted-summary-body">
            <MissedItems items={missedItems} activeOrdinal={activeOrdinal} isSessionBusy={isSessionBusy}
              loadingClozeOrdinal={loadingClozeOrdinal} onJumpToItem={onJumpToItem}
              onCreateClozeForItem={onCreateClozeForItem} />

            {missedQuestionIds.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  data-testid="summary-cram-missed-btn"
                  disabled={isSessionBusy}
                  onClick={() => onStartCramMissed(missedQuestionIds)}
                  className="secondary-btn min-h-[48px] px-3 text-xs md:h-9 md:min-h-9"
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>Ôn cấp tốc câu sai (Không cập nhật FSRS)</span>
                </button>
                <button
                  type="button"
                  data-testid="summary-tutor-missed-btn"
                  disabled={isSessionBusy}
                  onClick={() => onStartTutorMissed(missedQuestionIds)}
                  className="primary-btn min-h-[48px] px-3 text-xs md:h-9 md:min-h-9"
                >
                  <Play size={14} aria-hidden="true" />
                  <span>Tạo phiên Tutor sửa sai (Cập nhật FSRS)</span>
                </button>
              </div>
            )}
          </div>
        </details>
      )}

      {followupError && (
        <p role="alert" className="m-0 px-3 pb-2.5 text-xs" style={{ color: 'var(--danger)' }}>
          {followupError}
        </p>
      )}
    </section>
  );
}
