import { Layers } from 'lucide-react';
import type { StudySessionSummaryDto } from '../../lib/tauriApi';
import {
  isOfficialSubmittedExamSession,
  useExamMissedCardsCram,
  type ExamMissedCardView,
} from './useExamMissedCardsCram';

export { isOfficialSubmittedExamSession, type ExamMissedCardView };

export interface ExamMissedCardsCramProps {
  session: StudySessionSummaryDto;
  missedCount: number;
  expanded: boolean;
  isStrictExam?: boolean;
  disabled?: boolean;
  refreshSeq?: number;
}

export function ExamMissedCardsCram({
  session,
  missedCount,
  expanded,
  isStrictExam = false,
  disabled = false,
  refreshSeq = 0,
}: ExamMissedCardsCramProps) {
  const {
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
  } = useExamMissedCardsCram({
    session,
    missedCount,
    expanded,
    isStrictExam,
    disabled,
    refreshSeq,
  });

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
          onClick={openPreview}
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
                disabled={disabled || actionBusy.pending}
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
              disabled={actionBusy.pending}
              onClick={closePreview}
            >
              Quay lại
            </button>
            <button
              type="button"
              className="ash-btn min-h-touch"
              data-variant="primary"
              data-testid="exam-missed-cards-start-btn"
              {...actionBusy.buttonProps(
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
            <p
              className="exam-missed-cards-progress num"
              data-testid="exam-missed-cards-progress"
            >
              {activeCard.total} thẻ · {activeCard.turn} lượt đã ôn · {activeCard.skipped} bỏ qua
            </p>
          </div>
          <p className="exam-missed-cards-note">
            Phiên tạm trong bộ nhớ — không cập nhật lịch FSRS-5.
          </p>
          {cardError && <p role="alert">{cardError}</p>}

          {activeCard.id !== null ? (
            <div className="exam-missed-cards-face">
              <p data-testid="exam-missed-cards-front" className="exam-missed-cards-front">
                {activeCard.front}
              </p>
              {activeCard.back !== null && (
                <div
                  className="exam-missed-cards-answer"
                  data-testid="exam-missed-cards-back"
                >
                  <span className="exam-missed-cards-face-label">Đáp án</span>
                  <p className="exam-missed-cards-back">{activeCard.back}</p>
                </div>
              )}
            </div>
          ) : (
            <div
              className="exam-missed-cards-complete"
              data-testid="exam-missed-cards-complete"
              role="status"
            >
              <p className="exam-missed-cards-complete-title">Đã hoàn tất phiên ôn thẻ.</p>
              <p className="exam-missed-cards-note num">
                Đã ôn {activeCard.turn} lượt trên {activeCard.total} thẻ
                {activeCard.skipped > 0 ? ` · ${activeCard.skipped} bỏ qua` : ''}. Không cập nhật FSRS.
              </p>
            </div>
          )}

          <div className="exam-missed-cards-session-actions">
            {activeCard.id !== null ? (
              <>
                <div className="exam-missed-cards-primary-actions">
                  {activeCard.back === null ? (
                    <button
                      type="button"
                      className="ash-btn min-h-touch"
                      data-variant="primary"
                      data-testid="exam-missed-cards-reveal-btn"
                      {...actionBusy.buttonProps('reveal', disabled)}
                      onClick={() => void handleCardAction('reveal')}
                    >
                      Hiện đáp án
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="ash-btn min-h-touch"
                        data-variant="secondary"
                        data-testid="exam-missed-cards-again-btn"
                        {...actionBusy.buttonProps('again', disabled)}
                        onClick={() => void handleCardAction('again')}
                      >
                        Ôn lại
                      </button>
                      <button
                        type="button"
                        className="ash-btn min-h-touch"
                        data-variant="primary"
                        data-testid="exam-missed-cards-known-btn"
                        {...actionBusy.buttonProps('known', disabled)}
                        onClick={() => void handleCardAction('known')}
                      >
                        Đã nhớ
                      </button>
                    </>
                  )}
                </div>
                <div className="exam-missed-cards-secondary-actions">
                  <button
                    type="button"
                    className="ash-btn min-h-touch"
                    data-variant="ghost"
                    data-testid="exam-missed-cards-skip-btn"
                    {...actionBusy.buttonProps('skip', disabled)}
                    onClick={() => void handleCardAction('skip')}
                  >
                    Bỏ qua
                  </button>
                  <button
                    type="button"
                    className="ash-btn min-h-touch"
                    data-variant="secondary"
                    data-testid="exam-missed-cards-close-btn"
                    {...actionBusy.buttonProps('close')}
                    onClick={() => void handleCardAction('close')}
                  >
                    Bỏ phiên
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                className="ash-btn min-h-touch"
                data-variant="primary"
                data-testid="exam-missed-cards-close-btn"
                {...actionBusy.buttonProps('close')}
                onClick={() => void handleCardAction('close')}
              >
                Đóng kết quả
              </button>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
