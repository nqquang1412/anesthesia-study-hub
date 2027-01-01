import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useBackLayer } from '../../lib/backStack';
import { useViewportWidth } from '../../lib/layout';
import { useModal } from '../../lib/useModal';
import { useSingleKeyShortcuts } from '../../lib/uiPrefs';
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
  rightTab: 'pdf' | 'inspector' | 'drug';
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
      return <Check size={12} />;
    case 'wrong':
      return <X size={12} />;
    case 'unanswered':
      return <Circle size={12} />;
    case 'answered':
      return <CircleDot size={12} />;
    case 'draft':
      return <Pencil size={12} />;
    case 'locked':
      return <Lock size={12} />;
    default:
      return <Minus size={12} />;
  }
}

function revealCurrentItem(button: HTMLButtonElement | null) {
  button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

function titleIncludesLabel(title: string, label: string): boolean {
  const normTitle = title.trim().toLocaleLowerCase('vi');
  const normLabel = label.trim().toLocaleLowerCase('vi');
  return Boolean(normLabel) && normTitle.includes(normLabel);
}

type NavSlotMetrics = { key: string; width: number; gap: number };

function readRootFontPx(): number {
  return typeof document !== 'undefined' && typeof getComputedStyle === 'function'
    ? parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    : 16;
}

function readCoarsePointer(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(any-pointer: coarse)').matches
  );
}

function buildNavSlotMetricsKey(
  rootFontPx: number,
  isCoarsePointer: boolean,
  isCompactStage: boolean,
  totalItems: number,
): string {
  const totalDigits = String(Math.max(1, totalItems)).length;
  return `${rootFontPx}|${isCoarsePointer ? 1 : 0}|${isCompactStage ? 1 : 0}|${totalDigits}`;
}

function measureNavSlotMetrics(qsEl: HTMLElement | null): { width: number; gap: number } | null {
  if (!qsEl) return null;
  const qsStyle = typeof getComputedStyle === 'function' ? getComputedStyle(qsEl) : null;
  if (qsStyle?.display === 'none') return null;
  const gap = parseFloat(qsStyle?.columnGap || qsStyle?.gap || '') || 2;
  let maxBtnW = 0;
  for (const child of Array.from(qsEl.children)) {
    const cw = Math.ceil(child.getBoundingClientRect().width);
    if (cw > maxBtnW) maxBtnW = cw;
  }
  return maxBtnW > 0 ? { width: maxBtnW, gap } : null;
}

function mergeNavSlotMetrics(
  prev: NavSlotMetrics | null,
  key: string,
  measured: { width: number; gap: number },
): NavSlotMetrics {
  if (prev && prev.key === key) {
    const nextWidth = Math.max(prev.width, measured.width);
    if (prev.width === nextWidth && prev.gap === measured.gap) {
      return prev;
    }
    return { key, width: nextWidth, gap: measured.gap };
  }
  return { key, width: measured.width, gap: measured.gap };
}

function isHiddenByCss(el: HTMLElement): boolean {
  if (!el.isConnected || el.closest('[hidden], dialog:not([open])')) return true;
  for (let cur: HTMLElement | null = el; cur; cur = cur.parentElement) {
    const style = getComputedStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
  }
  return false;
}

function hasExternalOpenDialog(subbar: HTMLElement | null): boolean {
  return Array.from(document.querySelectorAll('dialog[open]')).some(
    (d) => !subbar?.contains(d),
  );
}

function resolveSubbarFocusTarget(
  focused: HTMLElement,
  subbar: HTMLElement,
  moreDialog: HTMLDialogElement | null,
  isNarrowSubbar: boolean,
  isWideMenu: boolean,
  isModalMore: boolean,
): HTMLElement | null {
  const menuOpen = Boolean(moreDialog?.open);
  if (focused.classList.contains('study-finish-tutor') && isNarrowSubbar) {
    if (menuOpen) {
      return (
        moreDialog?.querySelector<HTMLElement>('.study-menu-finish:not(:disabled)') ??
        moreDialog?.querySelector<HTMLElement>('[data-initial-focus]') ??
        null
      );
    }
    return subbar.querySelector<HTMLElement>('.study-tools-trigger:not(:disabled)');
  }
  if (focused.classList.contains('study-menu-finish') && !isNarrowSubbar) {
    if (menuOpen && isModalMore) {
      return moreDialog?.querySelector<HTMLElement>('[data-initial-focus]') ?? null;
    }
    return (
      subbar.querySelector<HTMLElement>('.study-finish-tutor:not(:disabled)') ??
      subbar.querySelector<HTMLElement>('.study-tools-trigger:not(:disabled)')
    );
  }
  if (focused.closest('.study-qs') && !isWideMenu) {
    return subbar.querySelector<HTMLElement>('select.study-qpick:not(:disabled)');
  }
  if (focused.closest('.study-qpick-wrap') && isWideMenu) {
    return subbar.querySelector<HTMLElement>(
      '.study-qs-btn[aria-current="step"]:not(:disabled), .study-qs-btn:not(:disabled)',
    );
  }
  if (
    focused.isConnected &&
    subbar.contains(focused) &&
    !focused.matches(':disabled') &&
    !isHiddenByCss(focused) &&
    (document.activeElement === document.body || document.activeElement === null)
  ) {
    return focused;
  }
  return null;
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
  const windowWidth = useViewportWidth();
  const [moreOpen, setMoreOpen] = useState(false);
  const [navCenterWidth, setNavCenterWidth] = useState(0);
  const [navSlotMetrics, setNavSlotMetrics] = useState<NavSlotMetrics | null>(null);
  const [navOverflowClamp, setNavOverflowClamp] = useState<{ key: string; max: number } | null>(null);
  const [subbarWidth, setSubbarWidth] = useState(0);
  const [measuredRootFontPx, setMeasuredRootFontPx] = useState(readRootFontPx);
  const subbarRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const navCenterRef = useRef<HTMLDivElement | null>(null);
  const navQsRef = useRef<HTMLElement | null>(null);
  const hiddenOnBlurRef = useRef<HTMLElement | null>(null);
  const closeMore = useCallback(() => setMoreOpen(false), []);

  const rootFontPx = readRootFontPx() || measuredRootFontPx;
  const effectiveStageWidth = subbarWidth > 0 ? subbarWidth : windowWidth;
  const isWideMenu = effectiveStageWidth >= 50 * rootFontPx;
  const isNarrowSubbar = effectiveStageWidth < 36 * rootFontPx;
  const isModalMore = moreOpen && !isWideMenu;
  const isPopoverMore = moreOpen && isWideMenu;
  const moreDialogRef = useModal(isModalMore);

  const prevThresholdsRef = useRef({ isNarrowSubbar, isWideMenu });
  const activeBeforeFlipRef = useRef<HTMLElement | null>(null);
  if (
    prevThresholdsRef.current.isNarrowSubbar !== isNarrowSubbar ||
    prevThresholdsRef.current.isWideMenu !== isWideMenu
  ) {
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    activeBeforeFlipRef.current =
      active instanceof HTMLElement && subbarRef.current?.contains(active)
        ? active
        : null;
  }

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

  useLayoutEffect(() => {
    const prev = prevThresholdsRef.current;
    if (prev.isNarrowSubbar === isNarrowSubbar && prev.isWideMenu === isWideMenu) return;
    prevThresholdsRef.current = { isNarrowSubbar, isWideMenu };
    const focused = activeBeforeFlipRef.current ?? hiddenOnBlurRef.current;
    activeBeforeFlipRef.current = null;
    hiddenOnBlurRef.current = null;
    const subbar = subbarRef.current;
    if (!focused || !subbar || hasExternalOpenDialog(subbar)) return;
    const next = resolveSubbarFocusTarget(
      focused,
      subbar,
      moreDialogRef.current,
      isNarrowSubbar,
      isWideMenu,
      isModalMore,
    );
    if (next && document.activeElement !== next) {
      next.focus({ preventScroll: true });
    }
  }, [isNarrowSubbar, isWideMenu, isModalMore, moreDialogRef]);

  useEffect(() => {
    if (!isPopoverMore) return;
    const handleOutside = (event: Event) => {
      const target = event.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !moreDialogRef.current?.contains(target)
      ) {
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
  }, [isPopoverMore, moreDialogRef]);

  useLayoutEffect(() => {
    const navEl = navCenterRef.current;
    const qsEl = navQsRef.current;
    const barEl = subbarRef.current;
    const stageEl = barEl?.closest<HTMLElement>('[data-study-shell]') ?? barEl;
    const measure = () => {
      if (navEl) {
        const w = Math.floor(navEl.clientWidth);
        setNavCenterWidth((prev) => (prev === w ? prev : w));
        setNavOverflowClamp((prev) => (prev && !prev.key.startsWith(`${w}|`) ? null : prev));
      }
      let nextStageWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
      if (stageEl) {
        const rectW = stageEl.getBoundingClientRect().width;
        const bw = rectW > 0 ? rectW : stageEl.clientWidth;
        if (bw > 0) nextStageWidth = bw;
        setSubbarWidth((prev) => (prev === bw ? prev : bw));
      }
      const nextFontPx = readRootFontPx();
      setMeasuredRootFontPx((prev) => (prev === nextFontPx ? prev : nextFontPx));
      const measured = measureNavSlotMetrics(navQsRef.current);
      if (measured) {
        const key = buildNavSlotMetricsKey(
          nextFontPx,
          readCoarsePointer(),
          nextStageWidth < 768,
          navItems.length,
        );
        setNavSlotMetrics((prev) => mergeNavSlotMetrics(prev, key, measured));
      }
    };
    measure();
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(measure);
      if (navEl) observer.observe(navEl);
      if (qsEl) observer.observe(qsEl);
      if (stageEl) observer.observe(stageEl);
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

  const hasMoreMenuItems =
    (!isStrictExam &&
      (viewMode === 'quickPreview' ||
        hasCluesAvailable ||
        canCreateCard ||
        canPauseTutor ||
        canOpenTerms ||
        canFinish)) ||
    (canStrikeOptions && strikeOptionChoices.length > 0);

  const currentIdx =
    viewMode === 'session' && activeItem
      ? Math.max(
          0,
          navItems.findIndex((item) => item.itemOrdinal === activeItem.itemOrdinal),
        )
      : 0;
  const isCoarsePointer = readCoarsePointer();
  const fallbackSlotGap = 2;
  const fallbackSlotWidth = Math.max(
    isCoarsePointer || effectiveStageWidth < 768 ? 48 : 30,
    Math.ceil(1.85 * rootFontPx),
  );
  const navSlotMetricsKey = buildNavSlotMetricsKey(
    rootFontPx,
    isCoarsePointer,
    effectiveStageWidth < 768,
    navItems.length,
  );
  const activeSlotMetrics =
    navSlotMetrics && navSlotMetrics.key === navSlotMetricsKey ? navSlotMetrics : null;
  const slotWidth = activeSlotMetrics?.width ?? fallbackSlotWidth;
  const slotGap = activeSlotMetrics?.gap ?? fallbackSlotGap;
  const slotPitch = slotWidth + slotGap;
  const estimatedNavSlots =
    navCenterWidth > 0 ? Math.max(3, Math.floor((navCenterWidth + slotGap) / slotPitch)) : 15;
  const navClampKey = `${navCenterWidth}|${slotWidth}|${slotGap}|${navItems.length}`;
  const maxNavSlots =
    navOverflowClamp && navOverflowClamp.key === navClampKey
      ? Math.min(estimatedNavSlots, navOverflowClamp.max)
      : estimatedNavSlots;
  const navEntries =
    viewMode === 'session' && currentSession && activeItem
      ? computeNavWindow(navItems.length, currentIdx, maxNavSlots)
      : [];

  useLayoutEffect(() => {
    const qsEl = navQsRef.current;
    if (!qsEl || viewMode !== 'session' || navEntries.length === 0) return;
    const navEl = navCenterRef.current;
    if (navEl) {
      const liveNavW = Math.floor(navEl.clientWidth);
      if (liveNavW !== navCenterWidth) {
        setNavCenterWidth(liveNavW);
        setNavOverflowClamp((prev) => (prev && !prev.key.startsWith(`${liveNavW}|`) ? null : prev));
        return;
      }
    }
    const measured = measureNavSlotMetrics(qsEl);
    if (!measured) return;
    const nextMetrics = mergeNavSlotMetrics(navSlotMetrics, navSlotMetricsKey, measured);
    if (nextMetrics !== navSlotMetrics) {
      setNavSlotMetrics((prev) => mergeNavSlotMetrics(prev, navSlotMetricsKey, measured));
      return;
    }
    if (qsEl.clientWidth > 0 && qsEl.scrollWidth > qsEl.clientWidth + 1 && navEntries.length > 3) {
      const nextMax = Math.max(3, navEntries.length - 1);
      setNavOverflowClamp((prev) =>
        prev && prev.key === navClampKey && prev.max <= nextMax ? prev : { key: navClampKey, max: nextMax },
      );
    }
  }, [viewMode, currentIdx, navCenterWidth, navEntries.length, navClampKey, navSlotMetricsKey, navSlotMetrics]);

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

  const isInProgressExam =
    viewMode === 'session' &&
    currentSession?.mode === 'exam' &&
    currentSession.status === 'inProgress';
  const isSubmittedHeading = viewMode === 'session' && currentSession?.status === 'submitted';
  const kindRedundantInTitle =
    !isInProgressExam && !isSubmittedHeading && titleIncludesLabel(sessionTitle, sessionKindLabel);
  const examTitleHasMode = isInProgressExam && titleIncludesLabel(sessionTitle, 'Thi thử');
  const examTitleMatch =
    isWideMenu && examTitleHasMode
      ? sessionTitle.match(/^(\s*thi thử(?:\s*[·,–—:-]\s*)?)(.*)$/i)
      : null;

  const whereBlock = (
    <div key="where" className="study-where">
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

      <strong
        className="study-full study-session-title truncate"
        hidden={!isWideMenu}
        title={sessionTitle}
      >
        {examTitleMatch ? (
          <>
            <span aria-hidden="true">{examTitleMatch[1]}</span>
            {examTitleMatch[2]}
          </>
        ) : (
          sessionTitle
        )}
      </strong>

      {isInProgressExam ? (
        <span className="study-exam-clock num" role="timer" aria-live="off">
          <Clock size={16} aria-hidden="true" />
          <span>
            <span className={`study-clock-prefix${isWideMenu && examTitleHasMode ? ' sr-only' : ''}`}>
              Thi thử,{' '}
            </span>
            {formatCountdownMs(examRemainingMs ?? currentSession.remainingMs ?? 0)}
          </span>
        </span>
      ) : (
        <span
          hidden={isWideMenu && kindRedundantInTitle}
          role={isSubmittedHeading ? 'heading' : undefined}
          aria-level={isSubmittedHeading ? 2 : undefined}
          tabIndex={isSubmittedHeading ? -1 : undefined}
          className="study-kindname"
        >
          {sessionKindLabel}
        </span>
      )}
    </div>
  );

  const navBlock = (
    <div key="nav" ref={navCenterRef} className="study-nav-center">
      {viewMode === 'session' && currentSession && activeItem ? (
        <>
          <nav ref={navQsRef} className="study-qs" aria-label="Danh sách câu hỏi">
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
                    <Flag size={12} className="study-qs-flag" aria-hidden="true" />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="study-qpick-wrap min-h-touch">
            <span className="study-qpick-compact tabular-nums" aria-hidden="true">
              Câu {activeItem.itemOrdinal}/{navItems.length}
            </span>
            <svg
              className="study-qpick-track"
              width="40"
              height="6"
              viewBox="0 0 40 6"
              aria-hidden="true"
            >
              <rect x="0" y="0" width="40" height="6" rx="3" className="study-qpick-track-bg" />
              <rect
                x="0"
                y="0"
                width={Math.max(4, Math.round((activeItem.itemOrdinal / Math.max(1, navItems.length)) * 40))}
                height="6"
                rx="3"
                className="study-qpick-track-fill"
              />
            </svg>
            <ChevronDown size={16} className="study-qpick-caret" aria-hidden="true" />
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
          <span className="num text-label study-preview-counter">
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
  );

  const flagBlock = canFlag && activeItem ? (
    <button
      key="flag"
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
  ) : null;

  const toolsBlock = (
    <div key="tools" className="study-tools-bar">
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
          <span>Sách</span>
        </button>
      )}

      {canFinish && (
        <button
          type="button"
          hidden={!isStrictExam && isNarrowSubbar}
          disabled={isSessionBusy}
          onClick={onFinishSession}
          className={isStrictExam ? 'ash-btn study-finish-exam min-h-touch' : 'quiet-btn study-finish-tutor min-h-touch'}
          data-variant={isStrictExam ? 'secondary' : undefined}
          data-size={isStrictExam ? 'sm' : undefined}
        >
          <span>{isStrictExam ? 'Nộp bài thi' : 'Kết thúc'}</span>
        </button>
      )}

      {hasMoreMenuItems && (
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
      )}
    </div>
  );

  const moreDialogBlock = hasMoreMenuItems ? (
    <dialog
      key="more-dialog"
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
          className="ash-btn shrink-0"
          data-variant="secondary"
          data-size="sm"
          aria-label="Đóng thao tác học"
          onClick={closeMore}
        >
          <X size={20} aria-hidden="true" />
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
            className={`ash-btn${showClues ? ' is-active' : ''}`}
            data-variant="secondary"
            data-size="sm"
            title={shortcuts ? 'Bật/tắt manh mối (H)' : 'Bật/tắt manh mối'}
          >
            <Sparkles size={16} aria-hidden="true" />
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
            className="ash-btn"
            data-variant="secondary"
            data-size="sm"
            title={shortcuts ? 'Tạo thẻ Cloze (C)' : 'Tạo thẻ Cloze'}
          >
            <Layers size={16} aria-hidden="true" />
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
            className="ash-btn"
            data-variant="secondary"
            data-size="sm"
          >
            <Layers size={16} aria-hidden="true" />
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
            className="ash-btn"
            data-variant="secondary"
            data-size="sm"
          >
            {currentSession.status === 'paused' ? (
              <>
                <Play size={16} aria-hidden="true" />
                <span>Tiếp tục</span>
              </>
            ) : (
              <>
                <Pause size={16} aria-hidden="true" />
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
            className={`ash-btn${splitOpen && rightTab === 'inspector' ? ' is-active' : ''}`}
            data-variant="secondary"
            data-size="sm"
          >
            <Tag size={16} aria-hidden="true" />
            <span>Thuật ngữ</span>
          </button>
        )}

        {canStrikeOptions && strikeOptionChoices.length > 0 && (
          <div className="study-strike-group" role="group" aria-label="Gạch bỏ phương án">
            <span className="study-strike-label text-label">
              <Strikethrough size={16} aria-hidden="true" />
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
                    className={`ash-btn study-strike-chip${isStruck ? ' is-active' : ''}`}
                    data-variant="secondary"
                    data-size="sm"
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
            hidden={!isNarrowSubbar}
            disabled={isSessionBusy}
            onClick={() => {
              closeMore();
              onFinishSession();
            }}
            className="ash-btn study-menu-finish"
            data-variant="secondary"
            data-size="sm"
          >
            <span>Kết thúc phiên</span>
          </button>
        )}
      </div>
    </dialog>
  ) : null;

  return (
    <div
      ref={subbarRef}
      className="workbench-subbar study-sbar"
      onBlurCapture={(event) => {
        const target = event.target;
        if (event.relatedTarget !== null || !(target instanceof HTMLElement)) return;
        if (!isHiddenByCss(target) || hasExternalOpenDialog(subbarRef.current)) return;
        hiddenOnBlurRef.current = target;
        window.requestAnimationFrame(() => {
          if (hiddenOnBlurRef.current === target) {
            hiddenOnBlurRef.current = null;
          }
        });
      }}
    >
      <div className="study-sbar-inner">
        {isNarrowSubbar
          ? [whereBlock, toolsBlock, navBlock, flagBlock, moreDialogBlock]
          : [whereBlock, navBlock, flagBlock, toolsBlock, moreDialogBlock]}
      </div>
    </div>
  );
}
