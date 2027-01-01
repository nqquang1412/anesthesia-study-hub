import { Component, createRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Circle,
  ExternalLink,
  Layers,
  Lock,
  Play,
  Strikethrough,
  X,
} from 'lucide-react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from 'react';
import { isSingleKeyShortcut } from '../../lib/keyboard';
import type {
  FlashcardRecord,
  MatchedTermSpan,
  PreviousAttemptDto,
  QBankPreviewDetail,
  StudySessionItemNavDto,
  StudySessionStateDto,
} from '../../lib/tauriApi';
import { parseClozeSegments } from '../flashcards/cloze';
import {
  findMentionedDrugs,
  type CatalogDrugEntry,
  type MentionedDrug,
} from '../resources/handbook/drugMatcher';
import { type InlineClozeDraft, InlineClozeDrawer, type InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import { BedsideVitalsBar } from './BedsideVitalsBar';
import { ClinicalText } from './ClinicalText';
import { QuestionNav } from './QuestionNav';
import { StudyMediaList } from './StudyMediaList';
import { SubmittedSessionSummary } from './SubmittedSessionSummary';
import {
  type WorkbenchViewMode,
  buildRationaleTermSpans,
  formatOptionLetter,
  formatPreviousAttemptVi,
  isLongStem,
  splitCitationSources,
  splitDiscrepancyNote,
} from './workbenchHelpers';

interface AnswerListProps {
  anchor: string | null;
  revealed: boolean;
  onLeave: () => void;
  children: ReactNode;
}

type ReadingPosition = { pane: HTMLElement; choice: HTMLElement; top: number; height: number };

// Đo ngay trước khi React đổi bố cục, không phải khi bấm Kiểm tra:
// người học có thể đã cuộn tới vị trí khác trong lúc chờ IPC.
class AnswerList extends Component<AnswerListProps, unknown, ReadingPosition | null> {
  private list = createRef<HTMLDivElement>();

  getSnapshotBeforeUpdate(prev: AnswerListProps): ReadingPosition | null {
    const { anchor, revealed } = this.props;
    if (!anchor || anchor !== prev.anchor || !revealed || prev.revealed) return null;
    const choice = this.list.current?.querySelector<HTMLElement>('.option-btn[aria-checked="true"]');
    const pane = choice?.closest<HTMLElement>('.desk-pane');
    if (!choice || !pane) return null;
    const box = choice.getBoundingClientRect();
    const frame = pane.getBoundingClientRect();
    if (box.bottom <= frame.top || box.top >= frame.bottom || !box.height) return null;
    return { pane, choice, top: box.top - frame.top, height: box.height };
  }

  componentDidUpdate(_prev: AnswerListProps, _state: unknown, pos?: ReadingPosition | null) {
    if (!pos) return;
    const { pane, choice } = pos;
    const box = choice.getBoundingClientRect();
    const frame = pane.getBoundingClientRect();
    if (box.top < frame.top || box.bottom > frame.bottom) {
      const top =
        box.height > frame.height
          ? pos.top < 0
            ? (pos.top * box.height) / pos.height
            : Math.min(pos.top, frame.height / 2)
          : Math.min(Math.max(0, pos.top), frame.height - box.height);
      pane.scrollTop += box.top - frame.top - top;
    }
  }

  // Mũi tên chỉ dời tiêu điểm. Chọn bằng Space, Enter hoặc phím số để không đổi đáp án ngoài ý muốn.
  private moveFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const native = event.nativeEvent;
    const step = isSingleKeyShortcut(native, 'ArrowDown', document.activeElement, false)
      ? 1
      : isSingleKeyShortcut(native, 'ArrowUp', document.activeElement, false)
        ? -1
        : 0;
    if (!step || event.shiftKey) return;
    const options = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>('.option-btn:not(:disabled)'),
    );
    const index = options.findIndex((option) => option === event.target);
    if (index < 0) return;
    event.preventDefault();
    options[(index + step + options.length) % options.length].focus();
  };

  render() {
    return (
      <>
        <h2 className="sr-only">Các lựa chọn trả lời</h2>
        <div
          ref={this.list}
          className="option-list"
          role="radiogroup"
          aria-label="Các lựa chọn trả lời"
          onKeyDown={this.moveFocus}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) this.props.onLeave();
          }}
        >
          {this.props.children}
        </div>
      </>
    );
  }
}

function renderCardPreview(card: FlashcardRecord) {
  if (card.cardType === 'cloze' && card.clozeTemplate) {
    return parseClozeSegments(card.clozeTemplate).map((seg, idx) =>
      seg.kind === 'blank' ? (
        <span key={idx} className="cloze-blank mx-0.5 py-0 text-label">
          {seg.answer}
        </span>
      ) : (
        <span key={idx}>{seg.text}</span>
      ),
    );
  }
  return card.front;
}

interface StudyCoreSectionProps {
  questionKey: string;
  keyLearningPoint: string | null;
  keyLearningTermSpans: readonly MatchedTermSpan[];
  attendingTip: string | null;
  keyInfoPhrases: readonly string[];
  showClues: boolean;
  referenceSource: string | null;
  citationStatus: string | null;
  resolvingCitationSource: string | null;
  isResolvingCitation: boolean;
  selectedTerm: string | null;
  isWrongVerdict: boolean;
  linkedCards: readonly FlashcardRecord[];
  mentionedDrugs: readonly MentionedDrug[];
  selectedDrugItemId?: string | null;
  onSelectTerm: (term: string) => void;
  onResolveCitation: (source: string) => void;
  onOpenInlineDrug?: (itemId: string) => void;
  onOpenCreateCard?: () => void;
  onOpenLinkedCard?: (cardId: string) => void;
}

function StudyCoreSection({
  questionKey,
  keyLearningPoint,
  keyLearningTermSpans,
  attendingTip,
  keyInfoPhrases,
  showClues,
  referenceSource,
  citationStatus,
  resolvingCitationSource,
  isResolvingCitation,
  selectedTerm,
  isWrongVerdict,
  linkedCards,
  mentionedDrugs,
  selectedDrugItemId,
  onSelectTerm,
  onResolveCitation,
  onOpenInlineDrug,
  onOpenCreateCard,
  onOpenLinkedCard,
}: StudyCoreSectionProps) {
  const [showLinkedCards, setShowLinkedCards] = useState(false);

  useEffect(() => {
    setShowLinkedCards(false);
  }, [questionKey]);

  useEffect(() => {
    if (linkedCards.length === 0) {
      setShowLinkedCards(false);
    }
  }, [linkedCards.length]);

  const splitPoint = keyLearningPoint
    ? splitDiscrepancyNote(keyLearningPoint, keyLearningTermSpans)
    : null;
  const citationSources = referenceSource ? splitCitationSources(referenceSource) : [];
  const hasCoreText = Boolean(splitPoint?.mainText?.trim());
  const hasTip = Boolean(attendingTip?.trim());
  const hasDiscrepancy = Boolean(splitPoint?.discrepancyText?.trim());
  const hasMentionedDrugs = mentionedDrugs.length > 0 && Boolean(onOpenInlineDrug);
  const hasCitations = citationSources.length > 0 || Boolean(citationStatus);
  const hasCardControls = Boolean(onOpenCreateCard) || linkedCards.length > 0;

  if (
    !hasCoreText &&
    !hasTip &&
    !hasDiscrepancy &&
    !hasMentionedDrugs &&
    !hasCitations &&
    !hasCardControls
  ) {
    return null;
  }

  return (
    <section className="study-core" aria-label="Điểm cốt lõi và nguồn tham khảo">
      {hasCoreText && splitPoint && (
        <div className="study-core-block">
          <h2 className="study-core-heading text-title">Điểm cốt lõi</h2>
          <p className="study-core-copy reading-copy">
            <ClinicalText
              text={splitPoint.mainText}
              keyInfoPhrases={keyInfoPhrases}
              showClues={showClues}
              termSpans={splitPoint.mainSpans}
              selectedTerm={selectedTerm}
              onSelectTerm={onSelectTerm}
            />
          </p>
        </div>
      )}

      {hasTip && attendingTip && (
        <div className="study-tip">
          {hasCoreText ? (
            <h3 className="study-tip-heading text-reading font-semibold">Mẹo lâm sàng</h3>
          ) : (
            <h2 className="study-tip-heading text-reading font-semibold">Mẹo lâm sàng</h2>
          )}
          <p className="study-tip-copy reading-copy">{attendingTip}</p>
        </div>
      )}

      {hasDiscrepancy && splitPoint?.discrepancyText && (
        <div className="explain-discrepancy">
          <span className="study-discrepancy-label font-semibold">Lệch nguồn: </span>
          <ClinicalText
            text={splitPoint.discrepancyText}
            keyInfoPhrases={keyInfoPhrases}
            showClues={showClues}
            termSpans={splitPoint.discrepancySpans}
            selectedTerm={selectedTerm}
            onSelectTerm={onSelectTerm}
          />
        </div>
      )}

      {(hasMentionedDrugs || hasCitations || hasCardControls) && (
        <div className="study-evidence-card">
          {hasMentionedDrugs && onOpenInlineDrug && (
            <div className="study-mentioned-drugs" data-testid="workbench-mentioned-drugs">
              <span className="study-citations-heading text-label font-medium">
                Tra nhanh thuốc trong ca này
              </span>
              <div className="study-drug-chips">
                {mentionedDrugs.map((drug) => (
                  <button
                    key={drug.itemId}
                    type="button"
                    className="ash-chip study-drug-chip"
                    data-size="sm"
                    data-testid={`workbench-drug-chip-${drug.itemId}`}
                    aria-pressed={selectedDrugItemId === drug.itemId}
                    onClick={() => onOpenInlineDrug(drug.itemId)}
                  >
                    {drug.isoClass && (
                      <span
                        className="rs-drug-chip-dot"
                        data-iso-class={drug.isoClass}
                        data-striped={drug.isoClass === 'nmba_reversal' ? 'true' : undefined}
                        aria-hidden="true"
                      />
                    )}
                    <span>{drug.shortName}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {hasCitations && (
            <div className="study-citations">
              <span className="study-citations-heading text-label font-medium">
                {citationSources.length > 1
                  ? `Nguồn tham khảo (${citationSources.length})`
                  : 'Nguồn tham khảo'}
              </span>
              {citationSources.map((src, idx) => {
                const isRowResolving = resolvingCitationSource === src;
                return (
                  <button
                    key={`${idx}:${src}`}
                    type="button"
                    data-testid="workbench-citation-btn"
                    disabled={isResolvingCitation && !isRowResolving}
                    aria-disabled={isRowResolving || undefined}
                    aria-busy={isRowResolving || undefined}
                    onClick={(event) => {
                      if (isResolvingCitation) return;
                      event.currentTarget.focus();
                      onResolveCitation(src);
                    }}
                    className="citation-card-btn"
                  >
                    <BookOpen size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1 break-words">
                      {isRowResolving ? 'Đang định vị PDF...' : src}
                    </span>
                  </button>
                );
              })}
              {citationStatus && (
                <p className="study-citation-status text-label" role="status">
                  {citationStatus}
                </p>
              )}
            </div>
          )}

          {hasCardControls && (
            <div className="study-card-actions">
              {onOpenCreateCard && (
                <button
                  type="button"
                  data-testid="explain-create-card-btn"
                  onClick={onOpenCreateCard}
                  className="ash-btn text-label"
                  data-variant="secondary"
                >
                  <Layers size={16} aria-hidden="true" />
                  <span>{isWrongVerdict ? 'Tạo thẻ ghi nhớ' : 'Tạo thẻ'}</span>
                </button>
              )}
              {linkedCards.length > 0 && (
                <button
                  type="button"
                  data-testid="explain-linked-cards-toggle"
                  aria-expanded={showLinkedCards}
                  onClick={() => setShowLinkedCards((prev) => !prev)}
                  className={`ash-btn text-label${showLinkedCards ? ' is-active' : ''}`}
                  data-variant="ghost"
                >
                  <Layers size={12} aria-hidden="true" />
                  <span className="num">Đã có {linkedCards.length} thẻ</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {showLinkedCards && linkedCards.length > 0 && (
        <div data-testid="explain-linked-cards-list" className="study-linked-cards">
          {linkedCards.map((card) => (
            <div key={card.id} className="study-linked-card-row">
              <div className="min-w-0 flex-1">
                <div className="study-linked-card-meta text-label">
                  <span className="study-linked-card-kind font-medium">
                    {card.cardType === 'cloze' ? 'Cloze' : 'Cơ bản'}
                  </span>
                  <span className="truncate">{card.deckName}</span>
                </div>
                <p className="study-linked-card-preview reading-copy text-label">
                  {renderCardPreview(card)}
                </p>
              </div>
              {onOpenLinkedCard && (
                <button
                  type="button"
                  onClick={() => onOpenLinkedCard(card.id)}
                  className="ash-btn shrink-0 text-label"
                  data-variant="ghost"
                >
                  <ExternalLink size={12} aria-hidden="true" />
                  <span>Mở thẻ</span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

interface DeskOption {
  ordinal: number;
  optionLabel?: string | null;
  optionText: string;
  isCorrect: boolean | null;
  rationale: string | null;
}

export interface WorkbenchQuestionPaneProps {
  splitHostRef: RefObject<HTMLDivElement | null>;
  viewMode: WorkbenchViewMode;
  sessionState: StudySessionStateDto | null;
  currentSession: StudySessionStateDto['session'] | null;
  activeItem: StudySessionStateDto['activeItem'] | null;
  navRailOpen: boolean;
  reviewItems?: readonly StudySessionItemNavDto[];
  isSessionBusy: boolean;
  isStrictExam: boolean;
  isDesktop: boolean;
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
  clozeDraftRef?: RefObject<InlineClozeDraft | null>;
  linkedCards?: readonly FlashcardRecord[];
  catalogDrugs?: readonly CatalogDrugEntry[];
  selectedDrugItemId?: string | null;
  loadingClozeOrdinal?: number | null;
  missedCardsRefreshSeq?: number;
  onJumpSessionOrdinal: (ordinal: number) => void;
  onPauseOrResumeTutor: () => void;
  onPickSessionOption: (optionOrdinal: number) => void;
  onToggleSessionOptionStrike: (optionOrdinal: number) => void;
  onPickPreviewOption: (optionOrdinal: number) => void;
  onTogglePreviewOptionStrike: (optionOrdinal: number) => void;
  onSelectTerm: (term: string) => void;
  onResolveCitation: (source: string) => void;
  onOpenInlineDrug?: (itemId: string) => void;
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
  reviewItems,
  isSessionBusy,
  isStrictExam,
  isDesktop,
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
  clozeDraftRef,
  linkedCards = [],
  catalogDrugs = [],
  selectedDrugItemId = null,
  loadingClozeOrdinal = null,
  missedCardsRefreshSeq = 0,
  onJumpSessionOrdinal,
  onPauseOrResumeTutor,
  onPickSessionOption,
  onToggleSessionOptionStrike,
  onPickPreviewOption,
  onTogglePreviewOptionStrike,
  onSelectTerm,
  onResolveCitation,
  onOpenInlineDrug,
  onOpenCreateCard,
  onOpenLinkedCard,
  onCloseInlineCloze,
  onSavedInlineCard,
  onCreateClozeForSubmittedItem,
  onStartCramMissed,
  onStartTutorMissed,
  splitRightPane,
}: WorkbenchQuestionPaneProps) {
  const deskPaneRef = useRef<HTMLElement | null>(null);
  const stemHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const verdictRef = useRef<HTMLParagraphElement | null>(null);
  const prevFocusContextRef = useRef<{ key: string; revealed: boolean } | null>(null);
  const [foldedCase, setFoldedCase] = useState<string | null>(null);
  // Nhóm chọn chỉ có một điểm dừng Tab: phương án đang có tiêu điểm, rồi tới phương án đã chọn.
  const [focusedOption, setFocusedOption] = useState<number | null>(null);
  const clearFocusedOption = () => setFocusedOption(null);

  const caseKey = activeItem?.caseContext
    ? `${currentSession?.id}:${activeItem.caseContext.caseExternalId}`
    : null;
  const folded = caseKey !== null && foldedCase === caseKey;
  const openStep = activeItem?.isLocked
    ? sessionState?.navItems
        .filter(
          (item) =>
            !item.isLocked &&
            !item.isSubmitted &&
            item.itemOrdinal < activeItem.itemOrdinal &&
            item.caseStepOrdinal != null,
        )
        .at(-1) ??
      sessionState?.navItems.find((item) => !item.isLocked && !item.isSubmitted) ??
      sessionState?.navItems.find((item) => !item.isLocked)
    : undefined;

  // Dynamic split width & order applied cleanly via DOM style without JSX style debt.
  useLayoutEffect(() => {
    const pane = deskPaneRef.current;
    if (!pane) return;
    pane.style.width = deskWidth !== null ? `${deskWidth}px` : '100%';
    pane.style.order = showDesktopSplit && splitSwapped ? '3' : '1';
  }, [deskWidth, showDesktopSplit, splitSwapped]);

  const activeViewKey =
    viewMode === 'session' && currentSession && activeItem
      ? currentSession.status === 'paused'
        ? `state:paused:${currentSession.id}`
        : activeItem.isLocked
          ? `state:locked:${currentSession.id}:${activeItem.itemOrdinal}`
          : `session:${currentSession.id}:${activeItem.itemOrdinal}`
      : viewMode === 'quickPreview' && previewDetail
        ? `preview:${previewDetail.questionId}`
        : null;
  const activeRevealed =
    !isStrictExam &&
    (viewMode === 'session'
      ? revealSessionAnswers && currentSession?.status !== 'paused' && !activeItem?.isLocked
      : viewMode === 'quickPreview' && previewChecked);

  useLayoutEffect(() => {
    if (!activeViewKey) {
      // Giữ ngữ cảnh cũ khi Duyệt nhanh tạm rỗng trong lúc nạp câu mới để vẫn cuộn đầu và trả focus.
      if (!(viewMode === 'quickPreview' && isLoadingPreview)) {
        prevFocusContextRef.current = null;
      }
      return;
    }
    const prev = prevFocusContextRef.current;
    prevFocusContextRef.current = { key: activeViewKey, revealed: activeRevealed };

    if (document.querySelector('dialog[open]:not(.is-docked), .evidence-sheet.is-open')) {
      return;
    }
    const isQuestionKey = activeViewKey.startsWith('session:') || activeViewKey.startsWith('preview:');
    if (isQuestionKey && prev !== null && prev.key !== activeViewKey) {
      if (deskPaneRef.current) {
        deskPaneRef.current.scrollTop = 0;
      }
      stemHeadingRef.current?.focus({ preventScroll: true });
    } else if (prev === null && activeViewKey.startsWith('session:') && currentSession?.status === 'inProgress') {
      // Nút mở phiên đã bị gỡ cùng màn trước. Bài đã nộp do WorkbenchView đưa tiêu điểm lên tiêu đề.
      const stem = stemHeadingRef.current;
      if (document.activeElement?.contains(stem)) stem?.focus({ preventScroll: true });
    } else if (isQuestionKey && prev !== null && prev.key === activeViewKey && !prev.revealed && activeRevealed) {
      verdictRef.current?.focus({ preventScroll: true });
    }
  }, [activeViewKey, activeRevealed, viewMode, isLoadingPreview, currentSession?.status]);

  const sessionTermPool = useMemo<MatchedTermSpan[]>(() => {
    if (isStrictExam || !activeItem) return [];
    return [...activeItem.stemTermSpans, ...activeItem.keyLearningTermSpans];
  }, [isStrictExam, activeItem]);

  const previewTermPool = useMemo<MatchedTermSpan[]>(() => {
    if (!previewDetail) return [];
    return [...previewDetail.stemTermSpans, ...previewDetail.keyLearningTermSpans];
  }, [previewDetail]);

  const sessionMentionedDrugs = useMemo<MentionedDrug[]>(() => {
    if (isStrictExam || !revealSessionAnswers || !activeItem || catalogDrugs.length === 0) {
      return [];
    }
    return findMentionedDrugs(
      [
        activeItem.stem,
        activeItem.keyLearningPoint,
        activeItem.attendingTip,
        ...activeItem.options.flatMap((o) => [o.optionText, o.rationale]),
      ],
      catalogDrugs,
    );
  }, [isStrictExam, revealSessionAnswers, activeItem, catalogDrugs]);

  const previewMentionedDrugs = useMemo<MentionedDrug[]>(() => {
    if (isStrictExam || !previewChecked || !previewDetail || catalogDrugs.length === 0) {
      return [];
    }
    return findMentionedDrugs(
      [
        previewDetail.stem,
        previewDetail.keyLearningPoint,
        previewDetail.attendingTip,
        ...previewDetail.options.flatMap((o) => [o.optionText, o.rationale]),
      ],
      catalogDrugs,
    );
  }, [isStrictExam, previewChecked, previewDetail, catalogDrugs]);

  const renderVerdictAndHistory = (params: {
    options: readonly DeskOption[];
    pickedOrdinal: number | null;
    isCorrect: boolean | null;
    isUnanswered: boolean | null;
    previousAttempt: PreviousAttemptDto | null;
    isPreview: boolean;
  }) => {
    if (isStrictExam) return null;
    const { options, pickedOrdinal, isCorrect, isUnanswered, previousAttempt, isPreview } = params;
    const correctIdx = options.findIndex((o) => o.isCorrect === true);
    const correctLetter = correctIdx >= 0 ? formatOptionLetter(options[correctIdx], correctIdx) : null;
    const pickedOpt = options.find((o) => o.ordinal === pickedOrdinal) ?? null;

    let effectiveIsCorrect = isCorrect;
    let effectiveUnanswered = isUnanswered;
    if (isPreview) {
      if (pickedOpt) {
        effectiveIsCorrect = pickedOpt.isCorrect === true;
        effectiveUnanswered = false;
      } else {
        effectiveIsCorrect = null;
        effectiveUnanswered = true;
      }
    }

    const isGood = effectiveIsCorrect === true;
    const isBlank = effectiveUnanswered === true;
    const verdictTone = isGood ? 'is-good' : isBlank ? 'is-blank' : 'is-bad';
    const verdictText = isGood
      ? 'Đúng rồi'
      : isBlank
        ? isPreview
          ? correctLetter
            ? `Đáp án đúng là ${correctLetter}`
            : 'Giải thích câu hỏi'
          : correctLetter
            ? `Chưa trả lời, đáp án là ${correctLetter}`
            : 'Chưa trả lời'
        : correctLetter
          ? `Chưa đúng, đáp án là ${correctLetter}`
          : 'Chưa đúng';

    const previousText = !isPreview
      ? formatPreviousAttemptVi(previousAttempt, options, pickedOrdinal, effectiveIsCorrect)
      : null;

    return (
      <div className="study-verdict-group">
        <p
          ref={verdictRef}
          tabIndex={-1}
          role="status"
          data-testid="study-verdict"
          className={`study-verdict text-headline ${verdictTone}`}
        >
          {isGood ? (
            <Check size={20} className="shrink-0" aria-hidden="true" />
          ) : isBlank ? (
            <Circle size={20} className="shrink-0" aria-hidden="true" />
          ) : (
            <X size={20} className="shrink-0" aria-hidden="true" />
          )}
          <span>{verdictText}</span>
        </p>
        {previousText && (
          <p className="study-again text-label" data-testid="study-previous-attempt">
            {previousText}
          </p>
        )}
      </div>
    );
  };

  const renderOptions = (params: {
    options: readonly DeskOption[];
    pickedOrdinal: number | null;
    struckOrdinals: readonly number[];
    revealed: boolean;
    lockChoiceEdits: boolean;
    keyInfoPhrases: readonly string[];
    showCluesFlag: boolean;
    termPool: readonly MatchedTermSpan[];
    onPick: (ordinal: number) => void;
    onStrike: (ordinal: number) => void;
  }) => {
    const {
      options,
      pickedOrdinal,
      struckOrdinals,
      revealed,
      lockChoiceEdits,
      keyInfoPhrases,
      showCluesFlag,
      termPool,
      onPick,
      onStrike,
    } = params;
    const safeRevealed = !isStrictExam && revealed;
    const tabStop =
      [focusedOption, pickedOrdinal].find((ordinal) => options.some((o) => o.ordinal === ordinal)) ??
      options[0]?.ordinal;

    return options.map((opt, idx) => {
      const isPicked = pickedOrdinal === opt.ordinal;
      const isStruck = !lockChoiceEdits && struckOrdinals.includes(opt.ordinal);
      const letter = formatOptionLetter(opt, idx);
      const optionLabelText = opt.optionText.replace(/\s+/g, ' ').trim();
      const isRight = safeRevealed && opt.isCorrect === true;
      const isPickedWrong = safeRevealed && isPicked && opt.isCorrect === false;

      if (!safeRevealed) {
        const cls = isPicked ? 'is-selected' : isStruck ? 'is-struck' : '';
        const visibleLabel = [letter, optionLabelText].filter(Boolean).join(' ');
        return (
          <div key={opt.ordinal} className={`option-row${!lockChoiceEdits ? ' has-strike' : ''}`}>
            <button
              type="button"
              role="radio"
              aria-checked={isPicked}
              aria-label={`${visibleLabel}${isStruck ? ' (đã gạch bỏ)' : ''}`}
              tabIndex={opt.ordinal === tabStop ? 0 : -1}
              disabled={lockChoiceEdits}
              onFocus={() => setFocusedOption(opt.ordinal)}
              onClick={() => onPick(opt.ordinal)}
              onContextMenu={(ev) => {
                if (lockChoiceEdits) return;
                ev.preventDefault();
                onStrike(opt.ordinal);
              }}
              className={`option-btn ${cls}`}
            >
              <span className="option-badge">{letter}</span>
              {' '}
              <span className="option-text text-reading">{opt.optionText}</span>
            </button>
            {!lockChoiceEdits && (
              <button
                type="button"
                aria-pressed={isStruck}
                aria-label={isStruck ? `Bỏ gạch lựa chọn ${letter}` : `Gạch bỏ lựa chọn ${letter}`}
                title={isStruck ? `Bỏ gạch lựa chọn ${letter}` : `Gạch bỏ lựa chọn ${letter}`}
                onClick={() => onStrike(opt.ordinal)}
                className={`option-strike-btn min-h-touch${isStruck ? ' is-active' : ''}`}
              >
                <Strikethrough size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        );
      }

      const stateCls = isRight ? 'is-correct' : isPickedWrong ? 'is-wrong' : '';
      const result = isRight
        ? isPicked
          ? 'Bạn chọn đúng'
          : 'Đáp án đúng'
        : isPickedWrong
          ? 'Bạn đã chọn'
          : null;
      const visibleLabel = [letter, result, optionLabelText].filter(Boolean).join(' ');
      const hasRationale = Boolean(opt.rationale?.trim());
      const rationaleSpans =
        hasRationale && opt.rationale
          ? buildRationaleTermSpans(opt.rationale, termPool)
          : [];

      return (
        <div key={opt.ordinal} className={`option-card is-done ${stateCls}`}>
          <button
            type="button"
            role="radio"
            aria-checked={isPicked}
            aria-label={`${visibleLabel}${isPickedWrong ? ' (chưa đúng)' : ''}`}
            disabled
            className={`option-btn is-done ${stateCls}`}
          >
            <span className="option-badge">{letter}</span>
            {' '}
            <span className="option-body">
              {isRight && (
                <>
                  <span className="option-tag is-correct text-label">
                    <Check size={16} aria-hidden="true" />
                    <span>{result}</span>
                  </span>
                  {' '}
                </>
              )}
              {isPickedWrong && (
                <>
                  <span className="option-tag is-wrong text-label">
                    <X size={16} aria-hidden="true" />
                    <span>{result}</span>
                  </span>
                  {' '}
                </>
              )}
              <span className="option-text text-reading">{opt.optionText}</span>
            </span>
          </button>
          {hasRationale && opt.rationale && (
            <div className="option-rationale reading-copy">
              <ClinicalText
                text={opt.rationale}
                keyInfoPhrases={keyInfoPhrases}
                showClues={showCluesFlag}
                termSpans={rationaleSpans}
                selectedTerm={selectedTerm}
                onSelectTerm={onSelectTerm}
              />
            </div>
          )}
        </div>
      );
    });
  };

  return (
    <div className="workbench-body">
      {viewMode === 'session' && sessionState && reviewItems !== undefined && navRailOpen && (
        <QuestionNav
          state={sessionState}
          items={reviewItems}
          isStrictExam={isStrictExam}
          selectedOptionOrdinal={selectedOptionOrdinal}
          disabled={isSessionBusy}
          onJump={onJumpSessionOrdinal}
        />
      )}

      <div className="split-host min-h-0 flex-1" ref={splitHostRef}>
        <section
          ref={deskPaneRef}
          className="desk-pane ash-paper-surface"
          tabIndex={-1}
          aria-label="Bàn lâm sàng QBank"
        >
          <div className="desk-content ash-paper-surface" data-split-open={isSideBySideSplit || undefined}>
            {sessionError && (
              <div role="alert" className="study-alert text-label">
                {sessionError}
              </div>
            )}

            {viewMode === 'session' &&
              currentSession?.status === 'submitted' &&
              currentSession.mode === 'tutor' &&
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
                  refreshSeq={missedCardsRefreshSeq}
                  onJumpToItem={onJumpSessionOrdinal}
                  onCreateClozeForItem={onCreateClozeForSubmittedItem}
                  onStartCramMissed={onStartCramMissed}
                  onStartTutorMissed={onStartTutorMissed}
                />
              )}

            {viewMode === 'session' && currentSession && activeItem ? (
              currentSession.status === 'paused' ? (
                <div className="study-state-card">
                  <h1 className="m-0 text-title font-semibold">Phiên Gia sư đang tạm dừng</h1>
                  <p className="study-state-sub text-label">
                    Đồng hồ tập trung đang tạm nghỉ. Bấm Tiếp tục để làm tiếp câu #{activeItem.itemOrdinal}.
                  </p>
                  <button
                    type="button"
                    disabled={isSessionBusy}
                    onClick={onPauseOrResumeTutor}
                    className="ash-btn"
                    data-variant="primary"
                  >
                    <Play size={16} aria-hidden="true" />
                    <span>Tiếp tục phiên Gia sư</span>
                  </button>
                </div>
              ) : activeItem.isLocked ? (
                <div className="study-state-card">
                  <h1 className="study-lock-title m-0 text-title font-semibold">
                    <Lock size={16} className="study-lock-icon" aria-hidden="true" />
                    <span>
                      {activeItem.caseContext
                        ? `Bước ${activeItem.caseContext.stepOrdinal}/${activeItem.caseContext.totalSteps} đang khóa`
                        : `Câu #${activeItem.itemOrdinal} đang khóa`}
                    </span>
                  </h1>
                  {activeItem.caseContext && (
                    <p className="study-state-sub text-label">{activeItem.caseContext.scenarioBase}</p>
                  )}
                  <p className="m-0 text-body">Hoàn thành bước trước để mở bước này</p>
                  <button
                    type="button"
                    disabled={!openStep || isSessionBusy}
                    onClick={() => openStep && onJumpSessionOrdinal(openStep.itemOrdinal)}
                    className="ash-btn"
                    data-variant="primary"
                  >
                    <ArrowLeft size={16} aria-hidden="true" />
                    <span>Về bước đang mở</span>
                  </button>
                </div>
              ) : (
                <div
                  className="study-desk"
                  data-question-code={activeItem.externalId}
                  data-split-open={isSideBySideSplit || undefined}
                >
                  <section className="study-stem-col" aria-label="Câu hỏi">
                    {activeItem.caseContext && (
                      <div className="study-case-card">
                        <div className="study-case-head text-label font-medium">
                          <span className="study-case-badge">
                            Ca lâm sàng {activeItem.caseContext.caseExternalId}, Bước{' '}
                            {activeItem.caseContext.stepOrdinal}/{activeItem.caseContext.totalSteps}
                          </span>
                          <button
                            type="button"
                            className="ash-btn"
                            data-variant="ghost"
                            aria-expanded={!folded}
                            aria-controls="case-scenario"
                            onClick={() => setFoldedCase(folded ? null : caseKey)}
                          >
                            {folded ? 'Mở bệnh sử' : 'Gấp bệnh sử'}
                          </button>
                          {currentSession.mode === 'exam' &&
                            currentSession.status === 'inProgress' &&
                            activeItem.isSubmitted && <span className="keycap">Đã khóa bước</span>}
                        </div>
                        <p
                          hidden={folded}
                          id="case-scenario"
                          className="study-case-base reading-copy text-body"
                        >
                          {activeItem.caseContext.scenarioBase}
                        </p>
                        {activeItem.caseContext.stepNewInfo && (
                          <p className="study-case-new reading-copy text-label font-medium">
                            {activeItem.caseContext.stepNewInfo}
                          </p>
                        )}
                      </div>
                    )}

                    <BedsideVitalsBar vitals={activeItem.vitals} />

                    <h1
                      ref={stemHeadingRef}
                      tabIndex={-1}
                      className={`study-stem reading-copy ${isLongStem(activeItem.stem) ? 'stem-measure is-long text-reading' : 'text-headline'}`}
                    >
                      <ClinicalText
                        text={activeItem.stem}
                        keyInfoPhrases={isStrictExam ? [] : activeItem.keyInfoPhrases}
                        showClues={!isStrictExam && showClues}
                        termSpans={isStrictExam ? [] : activeItem.stemTermSpans}
                        selectedTerm={selectedTerm}
                        onSelectTerm={onSelectTerm}
                      />
                    </h1>

                    <StudyMediaList
                      key={`session:${currentSession.id}:${activeItem.itemOrdinal}`}
                      mediaList={activeItem.media}
                      externalId={activeItem.externalId}
                    />
                  </section>

                  <section className="study-answer-col" aria-label="Trả lời">
                    {revealSessionAnswers &&
                      !isStrictExam &&
                      renderVerdictAndHistory({
                        options: activeItem.options,
                        pickedOrdinal: selectedOptionOrdinal,
                        isCorrect: activeItem.isCorrect,
                        isUnanswered: activeItem.isUnanswered,
                        previousAttempt: activeItem.previousAttempt,
                        isPreview: false,
                      })}

                    <AnswerList
                      anchor={
                        currentSession.mode === 'tutor' && selectedOptionOrdinal !== null
                          ? `${currentSession.id}:${activeItem.sessionItemId}:${selectedOptionOrdinal}`
                          : null
                      }
                      revealed={revealSessionAnswers}
                      onLeave={clearFocusedOption}
                    >
                      {renderOptions({
                        options: activeItem.options,
                        pickedOrdinal: selectedOptionOrdinal,
                        struckOrdinals: struckByItem[activeItem.itemOrdinal] ?? [],
                        revealed: revealSessionAnswers,
                        lockChoiceEdits:
                          revealSessionAnswers ||
                          activeItem.isSubmitted ||
                          currentSession.status !== 'inProgress',
                        keyInfoPhrases: isStrictExam ? [] : activeItem.keyInfoPhrases,
                        showCluesFlag: !isStrictExam && showClues,
                        termPool: sessionTermPool,
                        onPick: onPickSessionOption,
                        onStrike: onToggleSessionOptionStrike,
                      })}
                    </AnswerList>
                  </section>

                  {revealSessionAnswers && !isStrictExam && (
                    <StudyCoreSection
                      questionKey={`session:${currentSession.id}:${activeItem.itemOrdinal}:${activeItem.questionId}`}
                      keyLearningPoint={activeItem.keyLearningPoint}
                      keyLearningTermSpans={activeItem.keyLearningTermSpans}
                      attendingTip={activeItem.attendingTip}
                      keyInfoPhrases={activeItem.keyInfoPhrases}
                      showClues={showClues}
                      referenceSource={activeItem.referenceSource}
                      citationStatus={citationStatus}
                      resolvingCitationSource={resolvingCitationSource}
                      isResolvingCitation={isResolvingCitation}
                      selectedTerm={selectedTerm}
                      isWrongVerdict={activeItem.isCorrect === false}
                      linkedCards={linkedCards}
                      mentionedDrugs={sessionMentionedDrugs}
                      selectedDrugItemId={selectedDrugItemId}
                      onSelectTerm={onSelectTerm}
                      onResolveCitation={onResolveCitation}
                      onOpenInlineDrug={onOpenInlineDrug}
                      onOpenCreateCard={onOpenCreateCard}
                      onOpenLinkedCard={onOpenLinkedCard}
                    />
                  )}
                </div>
              )
            ) : viewMode === 'quickPreview' ? (
              previewError ? (
                <div className="study-alert text-label" role="alert">
                  {previewError}
                </div>
              ) : isLoadingPreview && !previewDetail ? (
                <div className="study-empty-box text-body">Đang nạp nội dung câu hỏi QBank...</div>
              ) : previewDetail ? (
                <div className="study-desk" data-split-open={isSideBySideSplit || undefined}>
                  <section className="study-stem-col" aria-label="Câu hỏi">
                    <div className="study-preview-meta text-label">
                      <span>
                        {previewDetail.moduleName}, {previewDetail.lessonName}
                      </span>
                      <span className="num">
                        {previewDetail.externalId}, Độ khó {previewDetail.difficulty}
                      </span>
                    </div>

                    <h1
                      ref={stemHeadingRef}
                      tabIndex={-1}
                      className={`study-stem reading-copy ${isLongStem(previewDetail.stem) ? 'stem-measure is-long text-reading' : 'text-headline'}`}
                    >
                      <ClinicalText
                        text={previewDetail.stem}
                        termSpans={previewDetail.stemTermSpans}
                        selectedTerm={selectedTerm}
                        onSelectTerm={onSelectTerm}
                      />
                    </h1>

                    <StudyMediaList
                      key={`preview:${previewDetail.questionId}`}
                      mediaList={previewDetail.media}
                      externalId={previewDetail.externalId}
                    />
                  </section>

                  <section className="study-answer-col" aria-label="Trả lời">
                    {previewChecked &&
                      renderVerdictAndHistory({
                        options: previewDetail.options,
                        pickedOrdinal: previewPickedOrdinal,
                        isCorrect: null,
                        isUnanswered: null,
                        previousAttempt: null,
                        isPreview: true,
                      })}

                    <AnswerList
                      anchor={
                        previewPickedOrdinal !== null
                          ? `preview:${previewDetail.questionId}:${previewPickedOrdinal}`
                          : null
                      }
                      revealed={previewChecked}
                      onLeave={clearFocusedOption}
                    >
                      {renderOptions({
                        options: previewDetail.options,
                        pickedOrdinal: previewPickedOrdinal,
                        struckOrdinals: previewStruck,
                        revealed: previewChecked,
                        lockChoiceEdits: previewChecked,
                        keyInfoPhrases: [],
                        showCluesFlag: false,
                        termPool: previewTermPool,
                        onPick: onPickPreviewOption,
                        onStrike: onTogglePreviewOptionStrike,
                      })}
                    </AnswerList>
                  </section>

                  {previewChecked && (
                    <StudyCoreSection
                      questionKey={`preview:${previewDetail.questionId}`}
                      keyLearningPoint={previewDetail.keyLearningPoint}
                      keyLearningTermSpans={previewDetail.keyLearningTermSpans}
                      attendingTip={previewDetail.attendingTip}
                      keyInfoPhrases={[]}
                      showClues={false}
                      referenceSource={previewDetail.referenceSource}
                      citationStatus={citationStatus}
                      resolvingCitationSource={resolvingCitationSource}
                      isResolvingCitation={isResolvingCitation}
                      selectedTerm={selectedTerm}
                      isWrongVerdict={
                        previewPickedOrdinal !== null &&
                        previewDetail.options.some(
                          (o) => o.ordinal === previewPickedOrdinal && !o.isCorrect,
                        )
                      }
                      linkedCards={linkedCards}
                      mentionedDrugs={previewMentionedDrugs}
                      selectedDrugItemId={selectedDrugItemId}
                      onSelectTerm={onSelectTerm}
                      onResolveCitation={onResolveCitation}
                      onOpenInlineDrug={onOpenInlineDrug}
                      onOpenCreateCard={onOpenCreateCard}
                      onOpenLinkedCard={onOpenLinkedCard}
                    />
                  )}
                </div>
              ) : (
                <div className="study-empty-box text-body">
                  Chưa có câu hỏi để duyệt nhanh. Hãy nhập gói GMHS v1 trong Cài đặt.
                </div>
              )
            ) : null}

            {!isStrictExam && inlineClozeSeed && !showDesktopSplit && !mobileSheetOpen && (
              <div className="study-inline-cloze-wrap">
                <InlineClozeDrawer
                  seed={inlineClozeSeed}
                  compact={!isDesktop}
                  draftRef={clozeDraftRef}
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
