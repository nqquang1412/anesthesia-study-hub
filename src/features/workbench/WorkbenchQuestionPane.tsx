import { Component, createRef, useState } from 'react';
import { ArrowLeft, Check, Flag, Lock, Play, X } from 'lucide-react';
import type { ReactNode, RefObject } from 'react';
import type {
  FlashcardRecord,
  QBankPreviewDetail,
  StudySessionItemNavDto,
  StudySessionStateDto,
} from '../../lib/tauriApi';
import { InlineClozeDrawer, type InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import { BedsideVitalsBar } from './BedsideVitalsBar';
import { ClinicalText } from './ClinicalText';
import { SubmittedSessionSummary } from './SubmittedSessionSummary';
import {
  WorkbenchExplanationPanel,
  WorkbenchSvgMediaList,
} from './WorkbenchExplanationPanel';
import { type WorkbenchViewMode, formatOptionLetter } from './workbenchHelpers';

interface AnswerListProps {
  anchor: string | null;
  deskWidth: number | null;
  revealed: boolean;
  children: ReactNode;
}

type ReadingPosition = { pane: HTMLElement; choice: HTMLElement; top: number; height: number };

// Đo ngay trước khi React đổi bố cục, không phải khi bấm Nộp:
// người học có thể đã cuộn tới vị trí khác trong lúc chờ IPC.
class AnswerList extends Component<AnswerListProps, unknown, ReadingPosition | null> {
  private list = createRef<HTMLDivElement>();
  private pending: {
    pos: ReadingPosition; scroll: number; hostWidth: number; viewport: number;
  } | null = null;

  getSnapshotBeforeUpdate(prev: AnswerListProps): ReadingPosition | null {
    const { anchor, revealed, deskWidth } = this.props;
    if (!anchor || anchor !== prev.anchor || !revealed) return null;
    if (prev.revealed) {
      // Khi tự thu thanh bên, usePaneWidth đo lại sau lần chia cột đầu tiên.
      // Chỉ theo đúng lần nới khung này, không theo thao tác kéo cột hay cuộn tay.
      const next = this.pending;
      if (!next || deskWidth === null || deskWidth === prev.deskWidth) return null;
      const { pane } = next.pos;
      return pane.scrollTop === next.scroll && window.innerWidth === next.viewport &&
        (pane.parentElement?.clientWidth ?? 0) > next.hostWidth ? next.pos : null;
    }
    const choice = this.list.current?.querySelector<HTMLElement>('.option-btn[aria-pressed="true"]');
    const pane = choice?.closest<HTMLElement>('.desk-pane');
    if (!choice || !pane) return null;
    const box = choice.getBoundingClientRect();
    const frame = pane.getBoundingClientRect();
    if (box.bottom <= frame.top || box.top >= frame.bottom || !box.height) return null;
    return { pane, choice, top: box.top - frame.top, height: box.height };
  }

  componentDidUpdate(prev: AnswerListProps, _state: unknown, pos?: ReadingPosition | null) {
    const { anchor, revealed, deskWidth } = this.props;
    if (!revealed || anchor !== prev.anchor || deskWidth !== prev.deskWidth) this.pending = null;
    if (!pos) return;
    const { pane, choice } = pos;
    const box = choice.getBoundingClientRect();
    const frame = pane.getBoundingClientRect();
    if (box.top < frame.top || box.bottom > frame.bottom) {
      // Khi phương án cao hơn khung, giữ đầu dòng hoặc tỷ lệ đang đọc.
      const top = box.height > frame.height
        ? (pos.top < 0 ? pos.top * box.height / pos.height : Math.min(pos.top, frame.height / 2))
        : Math.min(Math.max(0, pos.top), frame.height - box.height);
      pane.scrollTop += box.top - frame.top - top;
    }
    if (!prev.revealed && prev.deskWidth === null && deskWidth !== null) {
      this.pending = {
        pos, scroll: pane.scrollTop, hostWidth: pane.parentElement?.clientWidth ?? 0,
        viewport: window.innerWidth,
      };
    }
  }

  render() {
    return (
      <div ref={this.list} className="option-list" role="list" aria-label="Các lựa chọn trả lời">
        {this.props.children}
      </div>
    );
  }
}

export interface WorkbenchQuestionPaneProps {
  splitHostRef: RefObject<HTMLDivElement | null>;
  viewMode: WorkbenchViewMode;
  sessionState: StudySessionStateDto | null;
  currentSession: StudySessionStateDto['session'] | null;
  activeItem: StudySessionStateDto['activeItem'] | null;
  navRailOpen: boolean;
  isSessionBusy: boolean;
  isStrictExam: boolean;
  isDesktop: boolean;
  isWideSplit: boolean;
  showDesktopSplit: boolean;
  mobileSheetOpen?: boolean;
  isSideBySideSplit: boolean;
  deskWidth: number | null;
  splitSwapped: boolean;
  sessionError: string | null;
  showClues: boolean;
  selectedTerm: string | null;
  selectedOptionOrdinal: number | null;
  struckByItem: Record<number, number[]>;
  revealSessionAnswers: boolean;
  previewError: string | null;
  isLoadingPreview: boolean;
  previewDetail: QBankPreviewDetail | null;
  previewPickedOrdinal: number | null;
  previewChecked: boolean;
  previewStruck: number[];
  citationStatus: string | null;
  resolvingCitationSource: string | null;
  isResolvingCitation: boolean;
  inlineClozeSeed: InlineClozeSeed | null;
  linkedCards?: readonly FlashcardRecord[];
  explanationContextKey?: string;
  explanationTierOtherOpen?: boolean;
  explanationTierDetailOpen?: boolean;
  onToggleExplanationTier?: (expectedKey: string, tier: 'other' | 'detail', open: boolean) => void;
  loadingClozeOrdinal?: number | null;
  onJumpSessionOrdinal: (ordinal: number) => void;
  onPauseOrResumeTutor: () => void;
  onPickSessionOption: (optionOrdinal: number) => void;
  onToggleSessionOptionStrike: (optionOrdinal: number) => void;
  onPickPreviewOption: (optionOrdinal: number) => void;
  onTogglePreviewOptionStrike: (optionOrdinal: number) => void;
  onSelectTerm: (term: string) => void;
  onResolveCitation: (source: string) => void;
  onOpenExplanationInRightColumn: () => void;
  onOpenCreateCard?: () => void;
  onOpenLinkedCard?: (cardId: string) => void;
  onCloseInlineCloze: () => void;
  onSavedInlineCard?: (card: FlashcardRecord) => void;
  onCreateClozeForSubmittedItem?: (item: StudySessionItemNavDto) => void;
  onStartCramMissed?: (questionIds: number[]) => void;
  onStartTutorMissed?: (questionIds: number[]) => void;
  splitRightPane: ReactNode;
}

export function WorkbenchQuestionPane({
  splitHostRef,
  viewMode,
  sessionState,
  currentSession,
  activeItem,
  navRailOpen,
  isSessionBusy,
  isStrictExam,
  isDesktop,
  isWideSplit,
  showDesktopSplit,
  mobileSheetOpen = false,
  isSideBySideSplit,
  deskWidth,
  splitSwapped,
  sessionError,
  showClues,
  selectedTerm,
  selectedOptionOrdinal,
  struckByItem,
  revealSessionAnswers,
  previewError,
  isLoadingPreview,
  previewDetail,
  previewPickedOrdinal,
  previewChecked,
  previewStruck,
  citationStatus,
  resolvingCitationSource,
  isResolvingCitation,
  inlineClozeSeed,
  linkedCards = [],
  explanationContextKey,
  explanationTierOtherOpen,
  explanationTierDetailOpen,
  onToggleExplanationTier,
  loadingClozeOrdinal = null,
  onJumpSessionOrdinal,
  onPauseOrResumeTutor,
  onPickSessionOption,
  onToggleSessionOptionStrike,
  onPickPreviewOption,
  onTogglePreviewOptionStrike,
  onSelectTerm,
  onResolveCitation,
  onOpenExplanationInRightColumn,
  onOpenCreateCard,
  onOpenLinkedCard,
  onCloseInlineCloze,
  onSavedInlineCard,
  onCreateClozeForSubmittedItem,
  onStartCramMissed,
  onStartTutorMissed,
  splitRightPane,
}: WorkbenchQuestionPaneProps) {
  const [foldedCase, setFoldedCase] = useState<string | null>(null);
  const caseKey = activeItem?.caseContext
    ? `${currentSession?.id}:${activeItem.caseContext.caseExternalId}`
    : null;
  const folded = caseKey !== null && foldedCase === caseKey;
  const openStep = activeItem?.isLocked
    ? sessionState?.navItems.filter(item => !item.isLocked && !item.isSubmitted &&
        item.itemOrdinal < activeItem.itemOrdinal && item.caseStepOrdinal != null).at(-1)
      ?? sessionState?.navItems.find(item => !item.isLocked && !item.isSubmitted)
      ?? sessionState?.navItems.find(item => !item.isLocked)
    : undefined;
  return (
    <div className="workbench-body">
      {viewMode === 'session' && sessionState && navRailOpen && (
        <nav className="q-nav-rail" aria-label="Danh sách câu hỏi">
          {sessionState.navItems.map((nav) => {
            const isCurrent = nav.itemOrdinal === activeItem?.itemOrdinal;
            const statusClass = nav.isLocked
              ? 'is-locked'
              : !isStrictExam && nav.isCorrect === true
                ? 'is-correct'
                : !isStrictExam && nav.isCorrect === false
                  ? 'is-wrong'
                  : nav.isFlagged
                    ? 'is-flagged'
                    : nav.hasDraft
                      ? 'is-draft'
                      : '';
            return (
              <button
                key={nav.sessionItemId}
                type="button"
                disabled={isSessionBusy}
                aria-current={isCurrent ? 'step' : undefined}
                onClick={() => onJumpSessionOrdinal(nav.itemOrdinal)}
                className={`q-nav-item ${statusClass}`}
              >
                {nav.isLocked && <Lock size={10} aria-hidden="true" />}
                <span>{nav.itemOrdinal}</span>
                {!nav.isLocked && nav.isFlagged && (
                  <Flag size={10} style={{ color: 'var(--warn)' }} aria-hidden="true" />
                )}
              </button>
            );
          })}
        </nav>
      )}

      <div className="split-host min-h-0 flex-1" ref={splitHostRef}>
        <section
          className="desk-pane"
          tabIndex={-1}
          style={{
            width: deskWidth ?? '100%',
            order: showDesktopSplit && splitSwapped ? 3 : 1,
          }}
          aria-label="Bàn lâm sàng QBank"
        >
          <div className="desk-content ash-paper-surface">
            {sessionError && (
              <div role="alert"
                className="rounded-xl border px-4 py-3 text-xs"
                style={{
                  borderColor: 'var(--danger)',
                  backgroundColor: 'var(--danger-soft)',
                  color: 'var(--danger)',
                }}
              >
                {sessionError}
              </div>
            )}

            {viewMode === 'session' &&
              currentSession?.status === 'submitted' &&
              sessionState &&
              !isStrictExam &&
              onCreateClozeForSubmittedItem &&
              onStartCramMissed &&
              onStartTutorMissed && (
                <SubmittedSessionSummary
                  session={currentSession}
                  navItems={sessionState.navItems}
                  activeOrdinal={activeItem?.itemOrdinal ?? currentSession.currentItemOrdinal}
                  isSessionBusy={isSessionBusy}
                  loadingClozeOrdinal={loadingClozeOrdinal}
                  onJumpToItem={onJumpSessionOrdinal}
                  onCreateClozeForItem={onCreateClozeForSubmittedItem}
                  onStartCramMissed={onStartCramMissed}
                  onStartTutorMissed={onStartTutorMissed}
                />
              )}

            {viewMode === 'session' && currentSession && activeItem ? (
              currentSession.status === 'paused' ? (
                <div
                  className="flex max-w-[56ch] flex-col items-start gap-3 rounded-xl border p-6"
                  style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
                >
                  <h2 className="m-0 text-base font-semibold">Phiên Gia sư đang tạm dừng</h2>
                  <p className="m-0 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    Đồng hồ tập trung đang tạm nghỉ. Bấm Tiếp tục để làm tiếp câu #{activeItem.itemOrdinal}.
                  </p>
                  <button
                    type="button"
                    disabled={isSessionBusy}
                    onClick={onPauseOrResumeTutor}
                    className="primary-btn min-h-12 md:min-h-9"
                  >
                    <Play size={14} aria-hidden="true" />
                    <span>Tiếp tục phiên Gia sư</span>
                  </button>
                </div>
              ) : activeItem.isLocked ? (
                <div
                  className="flex max-w-[56ch] flex-col items-start gap-3 rounded-xl border p-6"
                  style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
                >
                  <div className="flex items-center gap-2 text-base font-semibold">
                    <Lock size={16} style={{ color: 'var(--warn)' }} aria-hidden="true" />
                    <span>
                      {activeItem.caseContext
                        ? `Bước ${activeItem.caseContext.stepOrdinal}/${activeItem.caseContext.totalSteps} đang khóa`
                        : `Câu #${activeItem.itemOrdinal} đang khóa`}
                    </span>
                  </div>
                  {activeItem.caseContext && (
                    <p className="m-0 text-xs" style={{ color: 'var(--text-secondary)' }}>
                      {activeItem.caseContext.scenarioBase}
                    </p>
                  )}
                  <p className="m-0 text-sm" style={{ color: 'var(--text-primary)' }}>
                    Hoàn thành bước trước để mở bước này
                  </p>
                  <button
                    type="button"
                    disabled={!openStep || isSessionBusy}
                    onClick={() => openStep && onJumpSessionOrdinal(openStep.itemOrdinal)}
                    className="primary-btn min-h-12 md:min-h-9"
                  >
                    <ArrowLeft size={14} aria-hidden="true" />
                    <span>Về bước đang mở</span>
                  </button>
                </div>
              ) : (
                <>
                  {activeItem.caseContext && (
                    <div
                      className="flex flex-col gap-1.5 rounded-xl border p-3.5"
                      style={{
                        borderColor: 'var(--border-strong)',
                        backgroundColor: 'var(--bg-card)',
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
                        <span style={{ color: 'var(--accent)' }}>
                          Ca lâm sàng {activeItem.caseContext.caseExternalId} · Bước{' '}
                          {activeItem.caseContext.stepOrdinal}/{activeItem.caseContext.totalSteps}
                        </span>
                        <button type="button" className="ghost-btn" aria-expanded={!folded}
                          aria-controls="case-scenario" onClick={() => setFoldedCase(folded ? null : caseKey)}>
                          {folded ? 'Mở bệnh sử' : 'Gấp bệnh sử'}
                        </button>
                        {currentSession.mode === 'exam' &&
                          currentSession.status === 'inProgress' &&
                          activeItem.isSubmitted && (
                            <span className="keycap">Đã khóa bước</span>
                          )}
                      </div>
                      <p hidden={folded} id="case-scenario" className="reading-copy m-0 text-sm leading-relaxed"
                        style={{ color: 'var(--text-secondary)' }}>
                        {activeItem.caseContext.scenarioBase}
                      </p>
                      {activeItem.caseContext.stepNewInfo && (
                        <p className="reading-copy m-0 text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                          {activeItem.caseContext.stepNewInfo}
                        </p>
                      )}
                    </div>
                  )}

                  <BedsideVitalsBar vitals={activeItem.vitals} />

                  <p className="stem-measure reading-copy">
                    <ClinicalText
                      text={activeItem.stem}
                      keyInfoPhrases={isStrictExam ? [] : activeItem.keyInfoPhrases}
                      showClues={!isStrictExam && showClues}
                      termSpans={isStrictExam ? [] : activeItem.stemTermSpans}
                      selectedTerm={selectedTerm}
                      onSelectTerm={onSelectTerm}
                    />
                  </p>

                  <WorkbenchSvgMediaList
                    mediaList={activeItem.media}
                    externalId={activeItem.externalId}
                  />

                  <AnswerList
                    deskWidth={deskWidth}
                    anchor={currentSession.mode === 'tutor' && selectedOptionOrdinal !== null
                      ? `${currentSession.id}:${activeItem.sessionItemId}:${selectedOptionOrdinal}` : null}
                    revealed={revealSessionAnswers}
                  >
                    {activeItem.options.map((opt, idx) => {
                      const isPicked = selectedOptionOrdinal === opt.ordinal;
                      const lockChoiceEdits =
                        revealSessionAnswers ||
                        activeItem.isSubmitted ||
                        currentSession.status !== 'inProgress';
                      const isStruck =
                        !lockChoiceEdits &&
                        (struckByItem[activeItem.itemOrdinal] ?? []).includes(opt.ordinal);
                      const letter = formatOptionLetter(opt, idx);

                      let cls = '';
                      if (revealSessionAnswers) {
                        if (opt.isCorrect === true) {
                          cls = 'is-correct';
                        } else if (isPicked) {
                          cls = 'is-wrong';
                        }
                      } else if (isPicked) {
                        cls = 'is-selected';
                      } else if (isStruck) {
                        cls = 'is-struck';
                      }

                      return (
                        <div key={opt.ordinal} role="listitem">
                          <button
                            type="button"
                            disabled={lockChoiceEdits}
                            onClick={() => onPickSessionOption(opt.ordinal)}
                            onContextMenu={(ev) => {
                              if (lockChoiceEdits) {
                                return;
                              }
                              ev.preventDefault();
                              onToggleSessionOptionStrike(opt.ordinal);
                            }}
                            aria-pressed={isPicked}
                            className={`option-btn ${cls}`}
                          >
                            <span className="option-badge">{letter}</span>
                            <span className="option-text text-sm">{opt.optionText}</span>
                            <span>
                              {revealSessionAnswers && opt.isCorrect === true ? (
                                <Check size={16} style={{ color: 'var(--ok)' }} aria-label="Đáp án đúng" />
                              ) : revealSessionAnswers && isPicked && opt.isCorrect === false ? (
                                <X size={16} style={{ color: 'var(--danger)' }} aria-label="Đáp án sai đã chọn" />
                              ) : null}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </AnswerList>

                  {revealSessionAnswers && !(showDesktopSplit && isSideBySideSplit) && (
                    <div className="explanation-box">
                      <WorkbenchExplanationPanel
                        verdict={{
                          isUnanswered: activeItem.isUnanswered,
                          isCorrect: activeItem.isCorrect,
                          selectedLetter: (() => {
                            const idx = activeItem.options.findIndex(
                              (o) => o.ordinal === selectedOptionOrdinal,
                            );
                            return idx >= 0
                              ? formatOptionLetter(activeItem.options[idx], idx)
                              : null;
                          })(),
                          correctLetter: (() => {
                            const idx = activeItem.options.findIndex((o) => o.isCorrect === true);
                            return idx >= 0
                              ? formatOptionLetter(activeItem.options[idx], idx)
                              : null;
                          })(),
                        }}
                        attendingTip={activeItem.attendingTip}
                        keyLearningPoint={activeItem.keyLearningPoint}
                        keyLearningTermSpans={activeItem.keyLearningTermSpans}
                        keyInfoPhrases={activeItem.keyInfoPhrases}
                        showCluesFlag={showClues}
                        options={activeItem.options}
                        pickedOrdinal={selectedOptionOrdinal}
                        referenceSource={activeItem.referenceSource}
                        allowSidePopButton={isDesktop && isWideSplit}
                        questionKey={explanationContextKey ?? `session:${activeItem.questionId}`}
                        tierOtherOpen={explanationTierOtherOpen}
                        tierDetailOpen={explanationTierDetailOpen}
                        onToggleTier={onToggleExplanationTier}
                        linkedCards={isStrictExam ? [] : linkedCards}
                        selectedTerm={selectedTerm}
                        citationStatus={citationStatus}
                        resolvingCitationSource={resolvingCitationSource}
                        isResolvingCitation={isResolvingCitation}
                        onOpenInRightColumn={onOpenExplanationInRightColumn}
                        onOpenCreateCard={!isStrictExam ? onOpenCreateCard : undefined}
                        onOpenLinkedCard={!isStrictExam ? onOpenLinkedCard : undefined}
                        onSelectTerm={onSelectTerm}
                        onResolveCitation={onResolveCitation}
                      />
                    </div>
                  )}
                </>
              )
            ) : viewMode === 'quickPreview' ? (
              previewError ? (
                <div
                  className="rounded-xl border p-4 text-xs"
                  style={{
                    borderColor: 'var(--danger)',
                    backgroundColor: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                >
                  {previewError}
                </div>
              ) : isLoadingPreview && !previewDetail ? (
                <div
                  className="rounded-xl border border-dashed p-6 text-sm"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
                >
                  Đang nạp nội dung câu hỏi QBank...
                </div>
              ) : previewDetail ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {previewDetail.moduleName} · {previewDetail.lessonName}
                    </span>
                    <span className="font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                      {previewDetail.externalId} · Độ khó {previewDetail.difficulty}
                    </span>
                  </div>

                  <p className="stem-measure reading-copy">
                    <ClinicalText
                      text={previewDetail.stem}
                      termSpans={previewDetail.stemTermSpans}
                      selectedTerm={selectedTerm}
                      onSelectTerm={onSelectTerm}
                    />
                  </p>

                  <WorkbenchSvgMediaList
                    mediaList={previewDetail.media}
                    externalId={previewDetail.externalId}
                  />

                  <AnswerList
                    deskWidth={deskWidth}
                    anchor={previewPickedOrdinal !== null
                      ? `preview:${previewDetail.questionId}:${previewPickedOrdinal}` : null}
                    revealed={previewChecked}
                  >
                    {previewDetail.options.map((opt, idx) => {
                      const isPicked = previewPickedOrdinal === opt.ordinal;
                      const isStruck = !previewChecked && previewStruck.includes(opt.ordinal);
                      const letter = formatOptionLetter(opt, idx);
                      let cls = '';
                      if (previewChecked) {
                        if (opt.isCorrect) {
                          cls = 'is-correct';
                        } else if (isPicked) {
                          cls = 'is-wrong';
                        }
                      } else if (isPicked) {
                        cls = 'is-selected';
                      } else if (isStruck) {
                        cls = 'is-struck';
                      }

                      return (
                        <div key={opt.ordinal} role="listitem">
                          <button
                            type="button"
                            disabled={previewChecked}
                            onClick={() => onPickPreviewOption(opt.ordinal)}
                            onContextMenu={(ev) => {
                              if (previewChecked) {
                                return;
                              }
                              ev.preventDefault();
                              onTogglePreviewOptionStrike(opt.ordinal);
                            }}
                            aria-pressed={isPicked}
                            className={`option-btn ${cls}`}
                          >
                            <span className="option-badge">{letter}</span>
                            <span className="option-text text-sm">{opt.optionText}</span>
                            <span>
                              {previewChecked && opt.isCorrect ? (
                                <Check size={16} style={{ color: 'var(--ok)' }} aria-label="Đáp án đúng" />
                              ) : previewChecked && isPicked && !opt.isCorrect ? (
                                <X size={16} style={{ color: 'var(--danger)' }} aria-label="Đáp án sai đã chọn" />
                              ) : null}
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </AnswerList>

                  {previewChecked && !(showDesktopSplit && isSideBySideSplit) && (
                    <div className="explanation-box">
                      <WorkbenchExplanationPanel
                        verdict={null}
                        attendingTip={previewDetail.attendingTip}
                        keyLearningPoint={previewDetail.keyLearningPoint}
                        keyLearningTermSpans={previewDetail.keyLearningTermSpans}
                        keyInfoPhrases={[]}
                        showCluesFlag={false}
                        options={previewDetail.options}
                        pickedOrdinal={previewPickedOrdinal}
                        referenceSource={previewDetail.referenceSource}
                        allowSidePopButton={isDesktop && isWideSplit}
                        questionKey={explanationContextKey ?? `preview:${previewDetail.questionId}`}
                        tierOtherOpen={explanationTierOtherOpen}
                        tierDetailOpen={explanationTierDetailOpen}
                        onToggleTier={onToggleExplanationTier}
                        linkedCards={linkedCards}
                        selectedTerm={selectedTerm}
                        citationStatus={citationStatus}
                        resolvingCitationSource={resolvingCitationSource}
                        isResolvingCitation={isResolvingCitation}
                        onOpenInRightColumn={onOpenExplanationInRightColumn}
                        onOpenCreateCard={onOpenCreateCard}
                        onOpenLinkedCard={onOpenLinkedCard}
                        onSelectTerm={onSelectTerm}
                        onResolveCitation={onResolveCitation}
                      />
                    </div>
                  )}
                </>
              ) : (
                <div
                  className="rounded-xl border border-dashed p-6 text-sm"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
                >
                  Chưa có câu hỏi để duyệt nhanh. Hãy nhập gói GMHS v1 trong Cài đặt.
                </div>
              )
            ) : null}

            {!isStrictExam && inlineClozeSeed && !showDesktopSplit && !mobileSheetOpen && (
              <div className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--border)' }}>
                <InlineClozeDrawer
                  seed={inlineClozeSeed}
                  compact={!isDesktop}
                  onClose={onCloseInlineCloze}
                  onSaved={onSavedInlineCard}
                />
              </div>
            )}
          </div>
        </section>

        {splitRightPane}
      </div>
    </div>
  );
}
