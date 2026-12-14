import { ArrowLeft, ChevronLeft, ChevronRight, Flag } from 'lucide-react';
import type {
  QBankPreviewDetail,
  QBankPreviewListItem,
  SrsRatingCode,
  StudySessionStateDto,
} from '../../lib/tauriApi';
import { WorkbenchFsrsBar } from './WorkbenchFsrsBar';
import type { WorkbenchViewMode } from './workbenchHelpers';

export interface WorkbenchActionBarProps {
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
  selectedOptionOrdinal: number | null;
  onOverrideSrsRating: (code: SrsRatingCode) => void;
  onJumpSessionOrdinal: (ordinal: number) => void;
  onReturnToSetup: () => void;
  onToggleFlag: () => void;
  onSubmitTutorItem: () => void;
  onLockExamCaseStep: () => void;
  onCheckPreview: () => void;
  onSelectPreviewQuestion: (questionId: number) => void;
}

export function WorkbenchActionBar({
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
  selectedOptionOrdinal,
  onOverrideSrsRating,
  onJumpSessionOrdinal,
  onReturnToSetup,
  onToggleFlag,
  onSubmitTutorItem,
  onLockExamCaseStep,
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

  return (
    <footer className={`workbench-action-bar${isStrictExam ? ' is-strict-exam' : ''}`}>
      {viewMode === 'session' && currentSession && activeItem ? (
        revealSessionAnswers ? (
          <>
            <div className="flex min-w-0 basis-full flex-wrap items-center gap-2 md:flex-1">
              <WorkbenchFsrsBar
                isStrictExam={isStrictExam}
                srs={activeItem.srs}
                isOverridingSrs={isOverridingSrs}
                onOverrideSrsRating={onOverrideSrsRating}
              />
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={activeItem.itemOrdinal <= 1 || isSessionBusy}
                onClick={() => onJumpSessionOrdinal(activeItem.itemOrdinal - 1)}
                className="ghost-btn min-h-12 disabled:opacity-40 md:h-9 md:min-h-9"
              >
                <ChevronLeft size={14} aria-hidden="true" />
                <span className="sr-only md:not-sr-only">Trước</span>
              </button>
              {activeItem.itemOrdinal < currentSession.totalItems ? (
                <button
                  type="button"
                  disabled={isSessionBusy}
                  onClick={() => onJumpSessionOrdinal(activeItem.itemOrdinal + 1)}
                  className="primary-btn min-h-12 md:min-h-9"
                >
                  <span className="next-label">Câu tiếp theo</span>
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onReturnToSetup}
                  className="secondary-btn min-h-12 md:min-h-9"
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  <span>Về Thiết lập</span>
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              {!activeItem.isLocked &&
                !activeItem.isSubmitted &&
                currentSession.status === 'inProgress' && (
                  <button
                    type="button"
                    aria-pressed={activeItem.isFlagged}
                    title={activeItem.isFlagged ? 'Đã gắn cờ' : 'Gắn cờ'}
                    disabled={isSessionBusy}
                    onClick={onToggleFlag}
                    className={`ghost-btn min-h-12 md:h-9 md:min-h-9 ${activeItem.isFlagged ? 'is-active' : ''}`}
                  >
                    <Flag size={14} aria-hidden="true" />
                    <span className="sr-only md:not-sr-only">{activeItem.isFlagged ? 'Đã gắn cờ' : 'Gắn cờ'}</span>
                  </button>
                )}
              <span className="hidden text-xs md:inline" style={{ color: 'var(--text-muted)' }}>
                {isStrictExam
                  ? 'Phòng thi nghiêm ngặt · Khóa manh mối, tra cứu và chia đôi PDF'
                  : 'Phím 1–4 chọn · Chuột phải gạch bỏ · Enter nộp đáp án'}
              </span>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={activeItem.itemOrdinal <= 1 || isSessionBusy}
                onClick={() => onJumpSessionOrdinal(activeItem.itemOrdinal - 1)}
                className="ghost-btn min-h-12 disabled:opacity-40 md:h-9 md:min-h-9"
              >
                <ChevronLeft size={14} aria-hidden="true" />
                <span className="sr-only md:not-sr-only">Trước</span>
              </button>

              {currentSession.mode === 'tutor' &&
                currentSession.status === 'inProgress' &&
                !activeItem.isLocked &&
                !activeItem.isSubmitted && (
                  <button
                    type="button"
                    disabled={selectedOptionOrdinal === null || isSessionBusy}
                    onClick={onSubmitTutorItem}
                    className="primary-btn min-h-12 disabled:opacity-50 md:min-h-9"
                  >
                    Nộp đáp án <span className="action-hint hidden md:inline">(Enter)</span>
                  </button>
                )}

              {currentSession.mode === 'exam' &&
                currentSession.status === 'inProgress' &&
                activeItem.caseContext !== null &&
                !activeItem.isLocked &&
                !activeItem.isSubmitted && (
                  <button
                    type="button"
                    disabled={selectedOptionOrdinal === null || isSessionBusy}
                    onClick={onLockExamCaseStep}
                    className="primary-btn min-h-12 disabled:opacity-50 md:min-h-9"
                  >
                    Khóa bước<span className="action-hint hidden md:inline"> &amp; sang bước tiếp</span>
                  </button>
                )}

              {activeItem.itemOrdinal < currentSession.totalItems && (
                <button
                  type="button"
                  disabled={isSessionBusy}
                  onClick={() => onJumpSessionOrdinal(activeItem.itemOrdinal + 1)}
                  className="secondary-btn min-h-12 md:min-h-9"
                >
                  <span className="next-label">Câu tiếp theo</span>
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </>
        )
      ) : (
        <>
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {previewChecked
              ? 'Duyệt nhanh QBank · Không tính điểm FSRS'
              : 'Phím 1–4 chọn · Chuột phải gạch bỏ · Enter kiểm tra'}
          </span>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {!previewChecked && (
              <button
                type="button"
                onClick={onCheckPreview}
                className="primary-btn min-h-12 md:min-h-9"
              >
                Kiểm tra đáp án
              </button>
            )}
            <button
              type="button"
              disabled={activePreviewIdx < 0 || activePreviewIdx >= previewQuestions.length - 1}
              onClick={() => {
                if (activePreviewIdx >= 0 && activePreviewIdx < previewQuestions.length - 1) {
                  onSelectPreviewQuestion(previewQuestions[activePreviewIdx + 1].questionId);
                }
              }}
              className="secondary-btn min-h-12 disabled:opacity-40 md:min-h-9"
            >
              <span className="next-label">Câu tiếp theo</span>
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
        </>
      )}
    </footer>
  );
}
