import { type RefObject, useLayoutEffect, useState } from 'react';
import { ArrowDownToLine, ArrowLeft, ChevronLeft, ChevronRight } from 'lucide-react';
import type {
  QBankPreviewDetail,
  QBankPreviewListItem,
  SrsRatingCode,
  StudySessionStateDto,
} from '../../lib/tauriApi';
import { SavedRatingAnnouncement, WorkbenchFsrsBar } from './WorkbenchFsrsBar';
import { formatOptionLetter, makeSrsOverrideKey, type WorkbenchViewMode } from './workbenchHelpers';

// Đo từ đầu câu, không từ vị trí đang cuộn: sau khi chọn vẫn có thể
// trở lại đúng phương án. Không dùng độ dài chuỗi để đoán số dòng.
function TutorChoiceJump({ host, selected, disabled }: {
  host: RefObject<HTMLDivElement | null>;
  selected: string | null;
  disabled: boolean;
}) {
  const [needed, setNeeded] = useState(false);
  useLayoutEffect(() => {
    const pane = host.current?.querySelector<HTMLElement>('.desk-pane');
    const content = pane?.querySelector<HTMLElement>('.desk-content');
    const first = content?.querySelector<HTMLButtonElement>('.option-btn');
    if (!pane || !content || !first) return;
    const measure = () => {
      const frame = pane.getBoundingClientRect();
      const box = first.getBoundingClientRect();
      // Cần thấy ít nhất một vùng chạm, kể cả khi lựa chọn dài hơn khung.
      setNeeded(frame.height > 0 && box.top + pane.scrollTop + Math.min(box.height, 48) > frame.bottom);
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(pane);
    observer?.observe(content);
    observer?.observe(first);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [host]);

  if (!needed) return null;
  const jump = () => {
    const pane = host.current?.querySelector<HTMLElement>('.desk-pane');
    const choice = pane?.querySelector<HTMLButtonElement>(
      selected === null ? '.option-btn' : '.option-btn[aria-checked="true"]',
    );
    if (!pane || !choice || choice.disabled) return;
    choice.focus({ preventScroll: true });
    const box = choice.getBoundingClientRect();
    const frame = pane.getBoundingClientRect();
    if (box.top < frame.top + 6 || box.bottom > frame.bottom - 6) {
      pane.scrollTop += box.top - frame.top - 12;
    }
  };

  return (
    <button
      type="button"
      className="ash-btn jump-to-choice min-h-touch"
      data-variant="secondary"
      title="Tới lựa chọn"
      aria-label={selected === null ? 'Tới lựa chọn' : `Đã chọn ${selected}, tới lựa chọn`}
      disabled={disabled}
      onClick={jump}
    >
      <ArrowDownToLine size={16} aria-hidden="true" className="shrink-0" />
      <span>{selected === null ? 'Tới lựa chọn' : `Đã chọn ${selected}`}</span>
    </button>
  );
}

export interface WorkbenchActionBarProps {
  narrowHost: RefObject<HTMLDivElement | null> | null;
  compactFsrs?: boolean;
  viewMode: WorkbenchViewMode;
  currentSession: StudySessionStateDto['session'] | null;
  activeItem: StudySessionStateDto['activeItem'] | null;
  previewDetail: QBankPreviewDetail | null;
  previewChecked: boolean;
  activePreviewIdx: number;
  previewQuestions: QBankPreviewListItem[];
  revealSessionAnswers: boolean;
  isStrictExam: boolean;
  isSessionBusy: boolean;
  isOverridingSrs: boolean;
  overridingSrsKey?: string | null;
  selectedOptionOrdinal: number | null;
  onOverrideSrsRating: (code: SrsRatingCode) => void;
  onJumpSessionOrdinal: (ordinal: number) => void;
  onReturnToSetup: () => void;
  onSubmitTutorItem: () => void;
  onLockExamCaseStep: () => void;
  onFinishSession: () => void;
  onCheckPreview: () => void;
  onSelectPreviewQuestion: (questionId: number) => void;
}

export function WorkbenchActionBar({
  narrowHost,
  compactFsrs = false,
  viewMode,
  currentSession,
  activeItem,
  previewDetail,
  previewChecked,
  activePreviewIdx,
  previewQuestions,
  revealSessionAnswers,
  isStrictExam,
  isSessionBusy,
  isOverridingSrs,
  overridingSrsKey,
  selectedOptionOrdinal,
  onOverrideSrsRating,
  onJumpSessionOrdinal,
  onReturnToSetup,
  onSubmitTutorItem,
  onLockExamCaseStep,
  onFinishSession,
  onCheckPreview,
  onSelectPreviewQuestion,
}: WorkbenchActionBarProps) {
  if (
    !(
      (viewMode === 'session' &&
        currentSession &&
        activeItem &&
        currentSession.status !== 'paused') ||
      (viewMode === 'quickPreview' && previewDetail)
    )
  ) {
    return null;
  }

  const selectedIndex =
    activeItem?.options.findIndex((opt) => opt.ordinal === selectedOptionOrdinal) ?? -1;
  const count = Math.min(4, (viewMode === 'session' ? activeItem : previewDetail)?.options.length ?? 0);
  const pickHint = count > 1 ? `Phím 1–${count} chọn` : 'Phím 1 chọn';
  const activeSrsKey = makeSrsOverrideKey(
    currentSession?.id,
    activeItem?.sessionItemId,
    activeItem?.srs?.lastLogId,
  );
  const isOverridingCurrentSrs =
    overridingSrsKey !== undefined
      ? Boolean(activeSrsKey && overridingSrsKey === activeSrsKey)
      : isOverridingSrs;

  return (
    <footer className={`workbench-action-bar study-dock${isStrictExam ? ' is-strict-exam' : ''}`}>
      {viewMode === 'session' && currentSession && activeItem && (
        <SavedRatingAnnouncement
          itemKey={`${currentSession.id}:${activeItem.sessionItemId}`}
          srs={revealSessionAnswers && !isStrictExam ? activeItem.srs : null}
          isSaving={isOverridingCurrentSrs}
          compact={compactFsrs}
        />
      )}
      <div className="study-dock-inner">
        {viewMode === 'session' && currentSession && activeItem ? (
          revealSessionAnswers ? (
            <>
              <div className="study-dock-lead">
                <WorkbenchFsrsBar
                  isStrictExam={isStrictExam}
                  srs={activeItem.srs}
                  isOverridingSrs={isOverridingCurrentSrs}
                  compact={compactFsrs}
                  onOverrideSrsRating={onOverrideSrsRating}
                />
              </div>
              <div className="study-steps">
                <button
                  type="button"
                  aria-label="Câu trước"
                  disabled={activeItem.itemOrdinal <= 1 || isSessionBusy}
                  onClick={() => onJumpSessionOrdinal(activeItem.itemOrdinal - 1)}
                  className="ash-btn study-step-prev"
                  data-variant="secondary"
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                  <span className="study-step-prev-label">Câu trước</span>
                </button>
                {activeItem.itemOrdinal < currentSession.totalItems ? (
                  <button
                    type="button"
                    disabled={isSessionBusy}
                    onClick={() => onJumpSessionOrdinal(activeItem.itemOrdinal + 1)}
                    className="ash-btn study-step-next"
                    data-variant="primary"
                  >
                    <span className="next-label">Câu tiếp</span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                ) : currentSession.status === 'inProgress' ? (
                  <button
                    type="button"
                    disabled={isSessionBusy}
                    onClick={onFinishSession}
                    className="ash-btn study-step-next"
                    data-variant="primary"
                  >
                    <span>Kết thúc</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onReturnToSetup}
                    className="ash-btn study-step-next"
                    data-variant="secondary"
                  >
                    <ArrowLeft size={16} aria-hidden="true" />
                    <span>Về Thiết lập</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="study-dock-lead">
                {narrowHost &&
                  currentSession.mode === 'tutor' &&
                  currentSession.status === 'inProgress' &&
                  !activeItem.isLocked &&
                  !activeItem.isSubmitted && (
                    <TutorChoiceJump
                      key={activeItem.sessionItemId}
                      host={narrowHost}
                      selected={
                        selectedIndex < 0
                          ? null
                          : formatOptionLetter(activeItem.options[selectedIndex], selectedIndex)
                      }
                      disabled={isSessionBusy}
                    />
                  )}
                {isStrictExam ? (
                  <span className="strict-exam-notice study-dock-hint text-label">
                    Phòng thi nghiêm ngặt, khóa manh mối, tra cứu và chia đôi PDF
                  </span>
                ) : (
                  count > 0 &&
                  !activeItem.isLocked &&
                  !activeItem.isSubmitted &&
                  currentSession.status === 'inProgress' && (
                    <span className="touch-hide-hint study-dock-hint text-label">
                      {pickHint}, chuột phải gạch bỏ
                      {currentSession.mode === 'tutor' && ', Enter kiểm tra'}
                    </span>
                  )
                )}
              </div>

              <div className="study-steps">
                <button
                  type="button"
                  aria-label="Câu trước"
                  disabled={activeItem.itemOrdinal <= 1 || isSessionBusy}
                  onClick={() => onJumpSessionOrdinal(activeItem.itemOrdinal - 1)}
                  className="ash-btn study-step-prev"
                  data-variant="secondary"
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                  <span className="study-step-prev-label">Câu trước</span>
                </button>

                {currentSession.mode === 'tutor' &&
                  currentSession.status === 'inProgress' &&
                  !activeItem.isLocked &&
                  !activeItem.isSubmitted && (
                    <button
                      type="button"
                      disabled={selectedOptionOrdinal === null || isSessionBusy}
                      onClick={onSubmitTutorItem}
                      title="Kiểm tra (Enter)"
                      aria-keyshortcuts="Enter"
                      className="ash-btn study-step-next"
                    data-variant="primary"
                    >
                      <span>Kiểm tra</span>
                    </button>
                  )}

                {currentSession.mode === 'exam' &&
                  currentSession.status === 'inProgress' &&
                  activeItem.caseContext !== null &&
                  !activeItem.isLocked &&
                  !activeItem.isSubmitted && (
                    <>
                      <button
                        type="button"
                        disabled={selectedOptionOrdinal === null || isSessionBusy}
                        onClick={onLockExamCaseStep}
                        className="ash-btn study-step-next"
                    data-variant="primary"
                      >
                        <span>
                          Khóa bước<span className="action-hint"> và sang tiếp</span>
                        </span>
                      </button>
                      {activeItem.itemOrdinal < currentSession.totalItems && (
                        <button
                          type="button"
                          disabled={isSessionBusy}
                          onClick={() => onJumpSessionOrdinal(activeItem.itemOrdinal + 1)}
                          className="ash-btn"
                          data-variant="secondary"
                        >
                          <span className="next-label">Câu tiếp</span>
                          <ChevronRight size={16} aria-hidden="true" />
                        </button>
                      )}
                    </>
                  )}

                {currentSession.mode === 'exam' &&
                  currentSession.status === 'inProgress' &&
                  (activeItem.caseContext === null || activeItem.isSubmitted || activeItem.isLocked) &&
                  (activeItem.itemOrdinal < currentSession.totalItems ? (
                    <button
                      type="button"
                      disabled={isSessionBusy}
                      onClick={() => onJumpSessionOrdinal(activeItem.itemOrdinal + 1)}
                      className="ash-btn study-step-next"
                    data-variant="primary"
                    >
                      <span className="next-label">Câu tiếp</span>
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isSessionBusy}
                      onClick={onFinishSession}
                      className="ash-btn study-step-next"
                    data-variant="primary"
                    >
                      <span>Nộp bài thi</span>
                    </button>
                  ))}
              </div>
            </>
          )
        ) : (
          <>
            <div className="study-dock-lead">
              <span className={`study-dock-hint text-label${previewChecked ? '' : ' touch-hide-hint'}`}>
                {previewChecked
                  ? 'Duyệt nhanh QBank, không tính điểm FSRS'
                  : count > 0 && `${pickHint}, chuột phải gạch bỏ, Enter kiểm tra`}
              </span>
            </div>
            <div className="study-steps">
              <button
                type="button"
                aria-label="Câu trước"
                disabled={activePreviewIdx <= 0}
                onClick={() => {
                  if (activePreviewIdx > 0) {
                    onSelectPreviewQuestion(previewQuestions[activePreviewIdx - 1].questionId);
                  }
                }}
                className="ash-btn study-step-prev"
                  data-variant="secondary"
              >
                <ChevronLeft size={16} aria-hidden="true" />
                <span className="study-step-prev-label">Câu trước</span>
              </button>
              {!previewChecked ? (
                <button
                  type="button"
                  onClick={onCheckPreview}
                  title="Kiểm tra (Enter)"
                  aria-keyshortcuts="Enter"
                  className="ash-btn study-step-next"
                    data-variant="primary"
                >
                  <span>Kiểm tra</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={activePreviewIdx < 0 || activePreviewIdx >= previewQuestions.length - 1}
                  onClick={() => {
                    if (activePreviewIdx >= 0 && activePreviewIdx < previewQuestions.length - 1) {
                      onSelectPreviewQuestion(previewQuestions[activePreviewIdx + 1].questionId);
                    }
                  }}
                  className="ash-btn study-step-next"
                    data-variant="primary"
                >
                  <span className="next-label">Câu tiếp</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </footer>
  );
}
