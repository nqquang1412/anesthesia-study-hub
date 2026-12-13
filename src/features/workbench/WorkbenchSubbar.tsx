import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns2,
  Layers,
  PanelLeft,
  Pause,
  Play,
} from 'lucide-react';
import type {
  QBankPreviewDetail,
  QBankPreviewListItem,
  StudySessionStateDto,
} from '../../lib/tauriApi';
import { type WorkbenchViewMode, formatCountdownMs } from './workbenchHelpers';

export interface WorkbenchSubbarProps {
  viewMode: WorkbenchViewMode;
  isStrictExam: boolean;
  isDesktop: boolean;
  isSessionBusy: boolean;
  navRailOpen: boolean;
  currentSession: StudySessionStateDto['session'] | null;
  activeItem: StudySessionStateDto['activeItem'] | null;
  examRemainingMs: number | null;
  activePreviewIdx: number;
  previewQuestions: QBankPreviewListItem[];
  previewDetail: QBankPreviewDetail | null;
  hasCluesAvailable: boolean;
  showClues: boolean;
  splitOpen: boolean;
  rightTab: 'explanation' | 'pdf' | 'inspector';
  hasMobileBooks: boolean;
  onBackToSetup: () => void;
  onToggleNavRail: () => void;
  onSelectPreviewQuestion: (questionId: number) => void;
  onToggleClues: () => void;
  onToggleSplitPane: () => void;
  onOpenMobilePdf: () => void;
  onOpenInlineClozeFromQuestion: () => void;
  onPauseOrResumeTutor: () => void;
  onFinishSession: () => void;
}

export function WorkbenchSubbar({
  viewMode,
  isStrictExam,
  isDesktop,
  isSessionBusy,
  navRailOpen,
  currentSession,
  activeItem,
  examRemainingMs,
  activePreviewIdx,
  previewQuestions,
  previewDetail,
  hasCluesAvailable,
  showClues,
  splitOpen,
  rightTab,
  hasMobileBooks,
  onBackToSetup,
  onToggleNavRail,
  onSelectPreviewQuestion,
  onToggleClues,
  onToggleSplitPane,
  onOpenMobilePdf,
  onOpenInlineClozeFromQuestion,
  onPauseOrResumeTutor,
  onFinishSession,
}: WorkbenchSubbarProps) {
  return (
    <div className="workbench-subbar">
      <div className="flex min-w-0 items-center gap-2">
        {!isStrictExam && (
          <button
            type="button"
            onClick={onBackToSetup}
            className="ghost-btn min-h-12 shrink-0 md:h-8 md:min-h-8"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>Thiết lập</span>
          </button>
        )}

        {viewMode === 'session' && currentSession && activeItem ? (
          <>
            <button
              type="button"
              aria-expanded={navRailOpen}
              aria-pressed={navRailOpen}
              onClick={onToggleNavRail}
              className={`ghost-btn font-mono tabular-nums min-h-12 shrink-0 md:h-8 md:min-h-8 ${navRailOpen ? 'is-active' : ''}`}
              title="Ẩn/hiện danh sách câu hỏi"
            >
              <PanelLeft size={14} aria-hidden="true" />
              <span>
                Câu {activeItem.itemOrdinal}/{currentSession.totalItems}
              </span>
            </button>

            <span className="hidden truncate text-xs sm:inline" style={{ color: 'var(--text-secondary)' }}>
              {activeItem.moduleName} ·{' '}
              <span className="font-mono font-medium" style={{ color: 'var(--text-primary)' }}>
                {activeItem.externalId}
              </span>
            </span>
          </>
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={activePreviewIdx <= 0}
              onClick={() => {
                if (activePreviewIdx > 0) {
                  onSelectPreviewQuestion(previewQuestions[activePreviewIdx - 1].questionId);
                }
              }}
              aria-label="Câu hỏi trước"
              className="ghost-btn min-h-12 min-w-12 px-2 disabled:opacity-40 md:h-8 md:min-h-8 md:min-w-8"
            >
              <ChevronLeft size={14} aria-hidden="true" />
            </button>
            <span className="font-mono tabular-nums text-xs" style={{ color: 'var(--text-secondary)' }}>
              {activePreviewIdx >= 0
                ? `${activePreviewIdx + 1} / ${previewQuestions.length}`
                : previewDetail?.externalId ?? 'Duyệt nhanh'}
            </span>
            <button
              type="button"
              disabled={activePreviewIdx < 0 || activePreviewIdx >= previewQuestions.length - 1}
              onClick={() => {
                if (activePreviewIdx >= 0 && activePreviewIdx < previewQuestions.length - 1) {
                  onSelectPreviewQuestion(previewQuestions[activePreviewIdx + 1].questionId);
                }
              }}
              aria-label="Câu hỏi tiếp theo"
              className="ghost-btn min-h-12 min-w-12 px-2 disabled:opacity-40 md:h-8 md:min-h-8 md:min-w-8"
            >
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* Center Mode / Exam Clock */}
      {viewMode === 'session' && currentSession && (
        <div className="flex shrink-0 items-center gap-2">
          <span
            className="font-mono tabular-nums inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium"
            style={{
              borderColor: isStrictExam ? 'var(--warn)' : 'var(--border)',
              backgroundColor: isStrictExam ? 'var(--warn-soft)' : 'var(--bg-card)',
              color: isStrictExam ? 'var(--warn)' : 'var(--text-primary)',
            }}
          >
            {currentSession.mode === 'exam' ? (
              <>
                <Clock size={13} aria-hidden="true" />
                <span>
                  {currentSession.status === 'submitted'
                    ? `Exam · Xem lại (${Math.round(currentSession.scorePercent ?? 0)}%)`
                    : `Exam · ${formatCountdownMs(examRemainingMs ?? currentSession.remainingMs ?? 0)}`}
                </span>
              </>
            ) : (
              <span>
                {currentSession.status === 'submitted'
                  ? currentSession.scorePercent === null ? 'Tutor · Chưa trả lời'
                    : `Tutor · Hoàn thành (${Math.round(currentSession.scorePercent)}%)`
                  : `Tutor · ${currentSession.answeredCount}/${currentSession.totalItems}`}
              </span>
            )}
          </span>
        </div>
      )}

      {/* Right Controls (honoring Strict Exam Isolation) */}
      <div className="flex flex-wrap items-center gap-1 md:gap-1.5">
        {hasCluesAvailable && (
          <button
            type="button"
            aria-pressed={showClues}
            onClick={onToggleClues}
            className={`ghost-btn min-h-12 md:h-8 md:min-h-8 ${showClues ? 'is-active' : ''}`}
            title="Bật/tắt manh mối (H)"
          >
            <span
              className="inline-block h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: showClues ? 'var(--accent)' : 'var(--text-muted)' }}
              aria-hidden="true"
            />
            <span>Manh mối</span>
          </button>
        )}

        {!isStrictExam && isDesktop && (
          <button
            type="button"
            aria-pressed={splitOpen && rightTab === 'pdf'}
            onClick={onToggleSplitPane}
            className={`ghost-btn min-h-12 md:h-8 md:min-h-8 ${splitOpen ? 'is-active' : ''}`}
            title="Chia đôi / Sách PDF (Ctrl+\)"
          >
            <Columns2 size={14} aria-hidden="true" />
            <span>Chia đôi</span>
          </button>
        )}

        {!isStrictExam && !isDesktop && hasMobileBooks && (
          <button
            type="button"
            onClick={onOpenMobilePdf}
            className="ghost-btn min-h-12"
          >
            <BookOpen size={14} aria-hidden="true" />
            <span>PDF</span>
          </button>
        )}

        {!isStrictExam && (
          <button
            type="button"
            onClick={onOpenInlineClozeFromQuestion}
            className="ghost-btn min-h-12 md:h-8 md:min-h-8"
            title="Tạo thẻ Cloze (C)"
          >
            <Layers size={14} aria-hidden="true" />
            <span className="sr-only md:not-sr-only">Tạo Cloze</span>
          </button>
        )}

        {viewMode === 'session' && currentSession && activeItem && !activeItem.isLocked && (
          <>
            {currentSession.mode === 'tutor' &&
              (currentSession.status === 'inProgress' || currentSession.status === 'paused') && (
                <button
                  type="button"
                  disabled={isSessionBusy}
                  title={currentSession.status === 'paused' ? 'Tiếp tục' : 'Tạm dừng'}
                  onClick={onPauseOrResumeTutor}
                  className="ghost-btn min-h-12 md:h-8 md:min-h-8"
                >
                  {currentSession.status === 'paused' ? (
                    <>
                      <Play size={14} aria-hidden="true" />
                      <span className="sr-only md:not-sr-only">Tiếp tục</span>
                    </>
                  ) : (
                    <>
                      <Pause size={14} aria-hidden="true" />
                      <span className="sr-only md:not-sr-only">Tạm dừng</span>
                    </>
                  )}
                </button>
              )}

            {currentSession.status === 'inProgress' && (
              <button
                type="button"
                disabled={isSessionBusy}
                onClick={onFinishSession}
                className="secondary-btn min-h-12 md:h-8 md:min-h-8"
              >
                <span>{currentSession.mode === 'exam' ? 'Nộp bài thi' : 'Kết thúc'}</span>
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
