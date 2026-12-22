import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useBackLayer } from '../../app/backStack';
import { viewportWidth } from '../../app/layout';
import { useModal } from '../../app/useModal';
import { useSingleKeyShortcuts } from '../../lib/uiPrefs';
import { ExamInsights } from '../studio/ExamInsights';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleDot,
  Clock,
  Ellipsis,
  Flag,
  Layers,
  Lock,
  Minus,
  Pause,
  Pencil,
  Play,
  Sparkles,
  Strikethrough,
  Tag,
  X,
} from 'lucide-react';
import type {
  QBankPreviewDetail,
  QBankPreviewListItem,
  StudyMode,
  StudySessionItemNavDto,
  StudySessionStateDto,
} from '../../lib/tauriApi';
import {
  type QuestionNavStatus,
  type WorkbenchViewMode,
  computeNavWindow,
  formatCountdownMs,
  formatOptionLetter,
  resolveQuestionNavStatus,
} from './workbenchHelpers';

export interface WorkbenchSubbarProps {
  viewMode: WorkbenchViewMode;
  isStrictExam: boolean;
  isDesktop: boolean;
  isSessionBusy: boolean;
  currentSession: StudySessionStateDto['session'] | null;
  activeItem: StudySessionStateDto['activeItem'] | null;
  navItems: readonly StudySessionItemNavDto[];
  selectedOptionOrdinal: number | null;
  struckOptions: readonly number[];
  examRemainingMs: number | null;
  activePreviewIdx: number;
  previewQuestions: QBankPreviewListItem[];
  previewDetail: QBankPreviewDetail | null;
  hasCluesAvailable: boolean;
  showClues: boolean;
  splitOpen: boolean;
  rightTab: 'pdf' | 'inspector';
  hasMobileBooks: boolean;
  hasTermsAvailable: boolean;
  linkedCardsCount: number;
  canStrikeOptions: boolean;
  strikeOptionChoices: readonly { ordinal: number; optionLabel?: string | null }[];
  onBackToSetup: () => void;
  onJumpSessionOrdinal: (ordinal: number) => void;
  onSelectPreviewQuestion: (questionId: number) => void;
  onToggleFlag: () => void;
  onToggleClues: () => void;
  onToggleSplitPane: () => void;
  onOpenMobilePdf: () => void;
  onOpenTermInspector: () => void;
  onOpenInlineClozeFromQuestion: () => void;
  onOpenCreateBasicCard: () => void;
  onToggleOptionStrike: (ordinal: number) => void;
  onPauseOrResumeTutor: () => void;
  onFinishSession: () => void;
}

function describeNavStatus(
  status: QuestionNavStatus,
  mode: StudyMode,
  isStrictExam: boolean,
): string {
  if (isStrictExam) {
    switch (status) {
      case 'locked':
        return 'Đã khóa';
      case 'answered':
        return 'Đã trả lời';
      case 'draft':
        return 'Đã trả lời (nháp)';
      default:
        return 'Chưa trả lời';
    }
  }
  switch (status) {
    case 'correct':
      return 'Đúng';
    case 'wrong':
      return 'Sai';
    case 'unanswered':
      return 'Bỏ trống';
    case 'answered':
      return 'Đã trả lời';
    case 'draft':
      return mode === 'exam' ? 'Đã trả lời (nháp)' : 'Đang nháp';
    case 'locked':
      return 'Đã khóa';
    default:
      return 'Chưa trả lời';
  }
}

function buildNavItemLabel(
  item: StudySessionItemNavDto,
  status: QuestionNavStatus,
  mode: StudyMode,
  isStrictExam: boolean,
): string {
  const desc = describeNavStatus(status, mode, isStrictExam);
  const flagged = item.isFlagged ? ', Đã gắn cờ' : '';
  return `Câu ${item.itemOrdinal}: ${desc}${flagged}`;
}

function renderNavStatusIcon(status: QuestionNavStatus) {
  switch (status) {
    case 'correct':
      return <Check size={10} strokeWidth={2.5} />;
    case 'wrong':
      return <X size={10} strokeWidth={2.5} />;
    case 'unanswered':
      return <Circle size={9} strokeWidth={2.2} />;
    case 'answered':
      return <CircleDot size={10} strokeWidth={2.2} />;
    case 'draft':
      return <Pencil size={10} strokeWidth={2.2} />;
    case 'locked':
      return <Lock size={10} strokeWidth={2.2} />;
    default:
      return <Minus size={10} strokeWidth={2.2} />;
  }
}

function revealCurrentItem(button: HTMLButtonElement | null) {
  button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

export function WorkbenchSubbar({
  viewMode,
  isStrictExam,
  isDesktop,
  isSessionBusy,
  currentSession,
  activeItem,
  navItems,
  selectedOptionOrdinal,
  struckOptions,
  examRemainingMs,
  activePreviewIdx,
  previewQuestions,
  previewDetail,
  hasCluesAvailable,
  showClues,
  splitOpen,
  rightTab,
  hasMobileBooks,
  hasTermsAvailable,
  linkedCardsCount,
  canStrikeOptions,
  strikeOptionChoices,
  onBackToSetup,
  onJumpSessionOrdinal,
  onSelectPreviewQuestion,
  onToggleFlag,
  onToggleClues,
  onToggleSplitPane,
  onOpenMobilePdf,
  onOpenTermInspector,
  onOpenInlineClozeFromQuestion,
  onOpenCreateBasicCard,
  onToggleOptionStrike,
  onPauseOrResumeTutor,
  onFinishSession,
}: WorkbenchSubbarProps) {
  const shortcuts = useSingleKeyShortcuts();
  const [moreOpen, setMoreOpen] = useState(false);
  const [navCenterWidth, setNavCenterWidth] = useState(0);
  const [subbarWidth, setSubbarWidth] = useState(0);
  const subbarRef = useRef<HTMLDivElement | null>(null);
  const moreAnchorRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const navCenterRef = useRef<HTMLDivElement | null>(null);
  const closeMore = useCallback(() => setMoreOpen(false), []);

  const rootFontPx =
    typeof document !== 'undefined' && typeof getComputedStyle === 'function'
      ? parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
      : 16;
  const effectiveStageWidth = subbarWidth > 0 ? subbarWidth : viewportWidth();
  const isWideMenu = effectiveStageWidth >= 50 * rootFontPx;
  const isModalMore = moreOpen && !isWideMenu;
  const isPopoverMore = moreOpen && isWideMenu;
  const moreDialogRef = useModal(isModalMore);

  useBackLayer(isPopoverMore, () => {
    setMoreOpen(false);
    return 'handled';
  });

  useLayoutEffect(() => {
    const dialog = moreDialogRef.current;
    if (!dialog || !isPopoverMore) return;
    const trigger = document.activeElement;
    if (!dialog.open) {
      if (typeof dialog.show === 'function') dialog.show();
      else dialog.open = true;
    }
    dialog.querySelector<HTMLElement>('[data-initial-focus]')?.focus({ preventScroll: true });
    return () => {
      if (dialog.open) {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.open = false;
      }
      const returnTarget =
        trigger instanceof HTMLElement && trigger.isConnected ? trigger : triggerRef.current;
      if (
        returnTarget instanceof HTMLElement &&
        returnTarget.isConnected &&
        (document.activeElement === document.body || dialog.contains(document.activeElement))
      ) {
        returnTarget.focus({ preventScroll: true });
      }
    };
  }, [isPopoverMore, moreDialogRef]);

  useEffect(() => {
    if (!isPopoverMore) return;
    const handleOutside = (event: Event) => {
      const target = event.target as Node | null;
      if (target && moreAnchorRef.current && !moreAnchorRef.current.contains(target)) {
        setMoreOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        event.stopPropagation();
        setMoreOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isPopoverMore]);

  useLayoutEffect(() => {
    const navEl = navCenterRef.current;
    const barEl = subbarRef.current;
    const measure = () => {
      if (navEl) {
        const w = Math.floor(navEl.clientWidth);
        setNavCenterWidth((prev) => (prev === w ? prev : w));
      }
      if (barEl) {
        const bw = Math.floor(barEl.clientWidth);
        setSubbarWidth((prev) => (prev === bw ? prev : bw));
      }
    };
    measure();
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(measure);
      if (navEl) observer.observe(navEl);
      if (barEl) observer.observe(barEl);
      window.addEventListener('resize', measure);
      return () => {
        observer.disconnect();
        window.removeEventListener('resize', measure);
      };
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [viewMode, navItems.length]);

  useLayoutEffect(() => {
    if (isStrictExam && !canStrikeOptions && moreOpen) {
      setMoreOpen(false);
    }
  }, [isStrictExam, canStrikeOptions, moreOpen]);

  const isLockedItem = viewMode === 'session' && Boolean(activeItem?.isLocked);
  const canFlag =
    viewMode === 'session' &&
    currentSession?.status === 'inProgress' &&
    Boolean(activeItem) &&
    !activeItem?.isLocked &&
    !activeItem?.isSubmitted;
  const canOpenBook = !isStrictExam && !isLockedItem && (isDesktop || hasMobileBooks);
  const canCreateCard =
    !isStrictExam &&
    !isSessionBusy &&
    (viewMode === 'session' ? Boolean(activeItem) && !activeItem?.isLocked : Boolean(previewDetail));
  const canPauseTutor =
    !isStrictExam &&
    viewMode === 'session' &&
    currentSession?.mode === 'tutor' &&
    (currentSession.status === 'inProgress' || currentSession.status === 'paused');
  const canOpenTerms = !isStrictExam && !isLockedItem && (isDesktop || hasTermsAvailable);
  const canFinish = viewMode === 'session' && currentSession?.status === 'inProgress';
  const showExamInsights =
    viewMode === 'session' &&
    currentSession?.mode === 'exam' &&
    currentSession.status === 'submitted' &&
    !currentSession.id.startsWith('practice:') &&
    Boolean(activeItem) &&
    !activeItem?.isLocked;

  const hasMoreMenuItems =
    (!isStrictExam &&
      (viewMode === 'quickPreview' ||
        hasCluesAvailable ||
        canCreateCard ||
        canPauseTutor ||
        canOpenTerms ||
        canFinish)) ||
    (canStrikeOptions && strikeOptionChoices.length > 0) ||
    showExamInsights;

  const currentIdx =
    viewMode === 'session' && activeItem
      ? Math.max(
          0,
          navItems.findIndex((item) => item.itemOrdinal === activeItem.itemOrdinal),
        )
      : 0;
  const maxNavSlots = navCenterWidth > 0 ? Math.max(5, Math.floor((navCenterWidth + 2) / 34)) : 15;
  const navEntries =
    viewMode === 'session' && currentSession && activeItem
      ? computeNavWindow(navItems.length, currentIdx, maxNavSlots)
      : [];

  const currentNavStatusLabel = (() => {
    if (viewMode !== 'session' || !currentSession || !activeItem) return '';
    const item = navItems[currentIdx];
    if (!item) return `Câu ${activeItem.itemOrdinal}/${navItems.length}`;
    const showResult =
      !isStrictExam &&
      (currentSession.status === 'submitted' ||
        (currentSession.mode === 'tutor' && item.isSubmitted));
    const status = resolveQuestionNavStatus(item, showResult, selectedOptionOrdinal !== null);
    const safeStatus =
      isStrictExam && (status === 'correct' || status === 'wrong' || status === 'unanswered')
        ? 'pending'
        : status;
    const desc = describeNavStatus(safeStatus, currentSession.mode, isStrictExam);
    const flagged = item.isFlagged ? ', Đã gắn cờ' : '';
    return `Câu ${activeItem.itemOrdinal}/${navItems.length}, ${desc}${flagged}`;
  })();

  const sessionTitle =
    viewMode === 'session' && currentSession
      ? currentSession.title
      : previewDetail?.moduleName ?? 'Duyệt nhanh';

  const sessionKindLabel =
    viewMode === 'session' && currentSession
      ? currentSession.mode === 'exam'
        ? currentSession.status === 'submitted'
          ? `Thi thử, Xem lại (${Math.round(currentSession.scorePercent ?? 0)}%)`
          : 'Thi thử'
        : currentSession.status === 'submitted'
          ? currentSession.scorePercent === null
            ? 'Gia sư, Chưa trả lời'
            : `Gia sư, Hoàn thành (${Math.round(currentSession.scorePercent)}%)`
          : currentSession.id.startsWith('practice:cram:')
            ? 'Ôn cấp tốc'
            : currentSession.id.startsWith('practice:')
              ? 'Luyện nháp'
              : 'Gia sư'
      : 'Duyệt nhanh';

  const sessionMode = currentSession?.mode ?? null;
  const sessionStatus = currentSession?.status ?? null;
  const activeOrdinal = activeItem?.itemOrdinal ?? null;
  const hasSelectedOption = selectedOptionOrdinal !== null;
  const selectOptions = useMemo(() => {
    if (viewMode !== 'session' || !sessionMode || !sessionStatus || activeOrdinal === null) {
      return null;
    }
    return navItems.map((item) => {
      const isCurrent = item.itemOrdinal === activeOrdinal;
      const showResult =
        !isStrictExam &&
        (sessionStatus === 'submitted' || (sessionMode === 'tutor' && item.isSubmitted));
      const status = resolveQuestionNavStatus(item, showResult, isCurrent && hasSelectedOption);
      const safeStatus =
        isStrictExam && (status === 'correct' || status === 'wrong' || status === 'unanswered')
          ? 'pending'
          : status;
      return (
        <option key={item.sessionItemId} value={item.itemOrdinal}>
          {buildNavItemLabel(item, safeStatus, sessionMode, isStrictExam)}
        </option>
      );
    });
  }, [
    viewMode,
    sessionMode,
    sessionStatus,
    activeOrdinal,
    hasSelectedOption,
    isStrictExam,
    navItems,
  ]);

  return (
    <div ref={subbarRef} className="workbench-subbar study-sbar">
      <div className="study-sbar-inner">
        <div className="study-where">
          {!isStrictExam && (
            <button
              type="button"
              disabled={isSessionBusy}
              aria-label="Thiết lập"
              onClick={onBackToSetup}
              className="quiet-btn study-back-btn min-h-touch"
            >
              <ArrowLeft size={16} aria-hidden="true" />
              <span className="study-full">Thiết lập</span>
            </button>
          )}

          <strong className="study-full study-session-title truncate" title={sessionTitle}>
            {sessionTitle}
          </strong>

          {viewMode === 'session' &&
          currentSession?.mode === 'exam' &&
          currentSession.status === 'inProgress' ? (
            <span className="study-exam-clock font-mono tabular-nums" role="timer" aria-live="off">
              <Clock size={14} aria-hidden="true" />
              <span>
                <span className="study-clock-prefix">Thi thử, </span>
                {formatCountdownMs(examRemainingMs ?? currentSession.remainingMs ?? 0)}
              </span>
            </span>
          ) : (
            <span
              role={viewMode === 'session' && currentSession?.status === 'submitted' ? 'heading' : undefined}
              aria-level={viewMode === 'session' && currentSession?.status === 'submitted' ? 2 : undefined}
              tabIndex={viewMode === 'session' && currentSession?.status === 'submitted' ? -1 : undefined}
              className="study-kindname"
            >
              {sessionKindLabel}
            </span>
          )}
        </div>

        <div ref={navCenterRef} className="study-nav-center">
          {viewMode === 'session' && currentSession && activeItem ? (
            <>
              <nav className="study-qs" aria-label="Danh sách câu hỏi">
                {navEntries.map((entry) => {
                  if (entry.kind === 'gap') {
                    const targetItem = navItems[entry.targetIndex];
                    return (
                      <button
                        key={`gap-${entry.direction}-${entry.targetIndex}`}
                        type="button"
                        disabled={isSessionBusy}
                        className="study-qs-gap"
                        aria-label={
                          entry.direction === 'prev'
                            ? `Tới nhóm câu trước (câu ${targetItem.itemOrdinal})`
                            : `Tới nhóm câu sau (câu ${targetItem.itemOrdinal})`
                        }
                        onClick={() => onJumpSessionOrdinal(targetItem.itemOrdinal)}
                      >
                        …
                      </button>
                    );
                  }
                  const item = navItems[entry.index];
                  const isCurrent = item.itemOrdinal === activeItem.itemOrdinal;
                  const showResult =
                    !isStrictExam &&
                    (currentSession.status === 'submitted' ||
                      (currentSession.mode === 'tutor' && item.isSubmitted));
                  const status = resolveQuestionNavStatus(
                    item,
                    showResult,
                    isCurrent && selectedOptionOrdinal !== null,
                  );
                  const safeStatus = isStrictExam && (status === 'correct' || status === 'wrong' || status === 'unanswered')
                    ? 'pending'
                    : status;
                  const label = buildNavItemLabel(item, safeStatus, currentSession.mode, isStrictExam);
                  return (
                    <button
                      key={item.sessionItemId}
                      ref={isCurrent ? revealCurrentItem : undefined}
                      type="button"
                      disabled={isSessionBusy}
                      aria-label={label}
                      aria-description={item.isLocked ? 'Xem điều kiện mở khóa' : undefined}
                      aria-current={isCurrent ? 'step' : undefined}
                      title={label}
                      onClick={() => onJumpSessionOrdinal(item.itemOrdinal)}
                      className={`study-qs-btn is-${safeStatus}${item.isFlagged ? ' is-flagged' : ''}`}
                    >
                      <span className="tabular-nums">{item.itemOrdinal}</span>
                      <span className="study-qs-mark" aria-hidden="true">
                        {renderNavStatusIcon(safeStatus)}
                      </span>
                      {item.isFlagged && (
                        <Flag size={9} className="study-qs-flag" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </nav>

              <div className="study-qpick-wrap min-h-touch">
                <span className="study-qpick-compact tabular-nums" aria-hidden="true">
                  Câu {activeItem.itemOrdinal}/{navItems.length}
                </span>
                <ChevronDown size={14} className="study-qpick-caret" aria-hidden="true" />
                <select
                  className="study-qpick"
                  aria-label={currentNavStatusLabel || 'Chuyển câu'}
                  value={activeItem.itemOrdinal}
                  disabled={isSessionBusy}
                  onChange={(event) => onJumpSessionOrdinal(Number(event.target.value))}
                >
                  {selectOptions}
                </select>
              </div>
            </>
          ) : (
            <div className="study-preview-nav">
              <button
                type="button"
                disabled={activePreviewIdx <= 0}
                onClick={() => {
                  if (activePreviewIdx > 0) {
                    onSelectPreviewQuestion(previewQuestions[activePreviewIdx - 1].questionId);
                  }
                }}
                aria-label="Câu hỏi trước"
                className="quiet-btn min-h-touch"
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <span className="font-mono tabular-nums text-xs study-preview-counter">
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
                className="quiet-btn min-h-touch"
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {canFlag && activeItem && (
          <button
            type="button"
            disabled={isSessionBusy}
            aria-pressed={activeItem.isFlagged}
            aria-label={activeItem.isFlagged ? 'Bỏ đánh dấu câu' : 'Đánh dấu câu'}
            title={activeItem.isFlagged ? 'Bỏ đánh dấu' : 'Đánh dấu câu'}
            onClick={onToggleFlag}
            className={`quiet-btn study-flag-btn min-h-touch${activeItem.isFlagged ? ' is-flagged' : ''}`}
          >
            <Bookmark size={16} aria-hidden="true" />
            <span className="study-tool-label">{activeItem.isFlagged ? 'Bỏ dấu' : 'Đánh dấu'}</span>
          </button>
        )}

        <div className="study-tools-bar">

          {canOpenBook && (
            <button
              type="button"
              aria-pressed={isDesktop ? splitOpen && rightTab === 'pdf' : undefined}
              aria-label="Mở sách PDF"
              title={isDesktop ? 'Mở sách PDF (Ctrl+\\)' : 'Mở sách PDF'}
              onClick={isDesktop ? onToggleSplitPane : onOpenMobilePdf}
              className={`quiet-btn min-h-touch${isDesktop && splitOpen && rightTab === 'pdf' ? ' is-active' : ''}`}
            >
              <BookOpen size={16} aria-hidden="true" />
              <span className="study-tool-label">Sách</span>
            </button>
          )}

          {canFinish && (
            <button
              type="button"
              disabled={isSessionBusy}
              onClick={onFinishSession}
              className={isStrictExam ? 'secondary-btn study-finish-exam min-h-touch' : 'quiet-btn study-finish-tutor min-h-touch'}
            >
              <span>{isStrictExam ? 'Nộp bài thi' : 'Kết thúc'}</span>
            </button>
          )}

          {hasMoreMenuItems && (
            <div ref={moreAnchorRef} className="study-tools-anchor">
              <button
                ref={triggerRef}
                type="button"
                className="quiet-btn study-tools-trigger min-h-touch"
                aria-label="Thêm thao tác học"
                aria-haspopup="dialog"
                aria-expanded={moreOpen}
                onClick={() => setMoreOpen((prev) => !prev)}
              >
                <Ellipsis size={16} aria-hidden="true" />
                <span className="study-tool-label">Thêm</span>
              </button>

              <dialog
                ref={moreDialogRef}
                className={`study-tools${isWideMenu ? ' is-popover' : ''}`}
                aria-label="Thao tác học"
                onCancel={(event) => {
                  event.preventDefault();
                  closeMore();
                }}
                onKeyDown={(event) => {
                  if (
                    isPopoverMore &&
                    event.key === 'Escape' &&
                    !event.nativeEvent.isComposing &&
                    event.keyCode !== 229
                  ) {
                    event.preventDefault();
                    event.stopPropagation();
                    closeMore();
                  }
                }}
                onClick={(event) => {
                  if (!isModalMore || event.target !== event.currentTarget) return;
                  const rect = event.currentTarget.getBoundingClientRect();
                  const outside =
                    event.clientX < rect.left ||
                    event.clientX > rect.right ||
                    event.clientY < rect.top ||
                    event.clientY > rect.bottom;
                  if (outside) closeMore();
                }}
              >
                <header>
                  <strong>Thêm</strong>
                  <button
                    type="button"
                    data-initial-focus
                    className="ghost-btn"
                    aria-label="Đóng thao tác học"
                    onClick={closeMore}
                  >
                    <X size={18} aria-hidden="true" />
                  </button>
                </header>
                <div>
                  {!isStrictExam && hasCluesAvailable && (
                    <button
                      type="button"
                      aria-pressed={showClues}
                      onClick={() => {
                        onToggleClues();
                        closeMore();
                      }}
                      className={`ghost-btn${showClues ? ' is-active' : ''}`}
                      title={shortcuts ? 'Bật/tắt manh mối (H)' : 'Bật/tắt manh mối'}
                    >
                      <Sparkles size={15} aria-hidden="true" />
                      <span>{showClues ? 'Ẩn manh mối' : 'Manh mối'}</span>
                    </button>
                  )}

                  {!isStrictExam && (
                    <button
                      type="button"
                      disabled={!canCreateCard}
                      onClick={() => {
                        closeMore();
                        onOpenInlineClozeFromQuestion();
                      }}
                      className="ghost-btn"
                      title={shortcuts ? 'Tạo thẻ Cloze (C)' : 'Tạo thẻ Cloze'}
                    >
                      <Layers size={15} aria-hidden="true" />
                      <span>Tạo Cloze</span>
                    </button>
                  )}

                  {!isStrictExam && (
                    <button
                      type="button"
                      disabled={!canCreateCard}
                      onClick={() => {
                        closeMore();
                        onOpenCreateBasicCard();
                      }}
                      className="ghost-btn"
                    >
                      <Layers size={15} aria-hidden="true" />
                      <span>
                        {linkedCardsCount > 0 ? `Tạo thẻ (đã có ${linkedCardsCount})` : 'Tạo thẻ'}
                      </span>
                    </button>
                  )}

                  {canPauseTutor && currentSession && (
                    <button
                      type="button"
                      disabled={isSessionBusy}
                      title={currentSession.status === 'paused' ? 'Tiếp tục' : 'Tạm dừng'}
                      onClick={() => {
                        closeMore();
                        onPauseOrResumeTutor();
                      }}
                      className="ghost-btn"
                    >
                      {currentSession.status === 'paused' ? (
                        <>
                          <Play size={15} aria-hidden="true" />
                          <span>Tiếp tục</span>
                        </>
                      ) : (
                        <>
                          <Pause size={15} aria-hidden="true" />
                          <span>Tạm dừng</span>
                        </>
                      )}
                    </button>
                  )}

                  {canOpenTerms && (
                    <button
                      type="button"
                      aria-pressed={splitOpen && rightTab === 'inspector'}
                      onClick={() => {
                        closeMore();
                        onOpenTermInspector();
                      }}
                      className={`ghost-btn${splitOpen && rightTab === 'inspector' ? ' is-active' : ''}`}
                    >
                      <Tag size={15} aria-hidden="true" />
                      <span>Thuật ngữ</span>
                    </button>
                  )}

                  {canStrikeOptions && strikeOptionChoices.length > 0 && (
                    <div className="study-strike-group" role="group" aria-label="Gạch bỏ phương án">
                      <span className="study-strike-label text-xs">
                        <Strikethrough size={14} aria-hidden="true" />
                        <span>Gạch bỏ phương án</span>
                      </span>
                      <div className="study-strike-row">
                        {strikeOptionChoices.map((opt, idx) => {
                          const letter = formatOptionLetter(opt, idx);
                          const isStruck = struckOptions.includes(opt.ordinal);
                          return (
                            <button
                              key={opt.ordinal}
                              type="button"
                              aria-pressed={isStruck}
                              aria-label={`${isStruck ? 'Bỏ gạch bỏ' : 'Gạch bỏ'} đáp án ${letter}`}
                              onClick={() => onToggleOptionStrike(opt.ordinal)}
                              className={`ghost-btn study-strike-chip${isStruck ? ' is-active' : ''}`}
                            >
                              {letter}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {!isStrictExam && canFinish && (
                    <button
                      type="button"
                      disabled={isSessionBusy}
                      onClick={() => {
                        closeMore();
                        onFinishSession();
                      }}
                      className="secondary-btn study-menu-finish"
                    >
                      <span>Kết thúc phiên</span>
                    </button>
                  )}

                  {showExamInsights && currentSession && activeItem && (
                    <ExamInsights
                      key={currentSession.id}
                      session={currentSession.id}
                      item={activeItem.sessionItemId}
                    />
                  )}
                </div>
              </dialog>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
