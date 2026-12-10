import {
  ArrowLeft,
  ArrowLeftRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns2,
  ExternalLink,
  Flag,
  Layers,
  Lock,
  PanelLeft,
  Pause,
  Play,
  X,
} from 'lucide-react';
import {
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  isAltChordShortcut,
  isSingleKeyShortcut,
  isSplitToggleShortcut,
  shouldIgnoreGlobalShortcut,
} from '../../lib/keyboard';
import { buildSvgMediaUrl } from '../../lib/protocol';
import {
  ashApi,
  type LibraryBook,
  type MatchedTermSpan,
  type QBankFilterCatalog,
  type QBankPreviewDetail,
  type QBankPreviewListItem,
  type RatingIntervalPreview,
  type SrsRating,
  type SrsRatingCode,
  type StudyCreateSessionInput,
  type StudySessionStateDto,
  type StudySessionSummaryDto,
  type TermEvidenceItem,
} from '../../lib/tauriApi';
import { InlineClozeDrawer, type InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import {
  type EvidenceTarget,
  MobileEvidenceSheet,
} from '../knowledge/MobileEvidenceSheet';
import { TermInspectorCard } from '../knowledge/TermInspectorCard';
import { type PdfHighlightClozeTarget, PdfReaderPane } from '../library/PdfReaderPane';
import { BedsideVitalsBar } from './BedsideVitalsBar';
import { ClinicalText } from './ClinicalText';
import { StudySetupPanel } from './StudySetupPanel';
import { clampActiveFocusMs, useFocusStopwatch } from './useFocusStopwatch';

export interface WorkbenchLaunchPreset extends Partial<StudyCreateSessionInput> {
  autoStart?: boolean;
  seq?: number;
}

export interface WorkbenchViewProps {
  selectedQuestionId?: number | null;
  onSelectQuestionId?: (questionId: number | null) => void;
  initialSessionId?: string | null;
  initialSessionSeq?: number;
  initialLaunchPreset?: WorkbenchLaunchPreset | null;
  onJumpToLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
  onOpenLibrary?: () => void;
  onOpenSettings?: () => void;
  activeLibraryBookId?: string | null;
  onFocusedModeChange?: (isFocusedExam: boolean) => void;
  onSplitViewChange?: (isSplitOpen: boolean) => void;
}

type WorkbenchViewMode = 'setup' | 'session' | 'quickPreview';

const RATING_ORDER: readonly SrsRating[] = ['again', 'hard', 'good', 'easy'];
const RATING_LABELS_VI: Record<SrsRating, string> = {
  again: 'Lại',
  hard: 'Khó',
  good: 'Tốt',
  easy: 'Dễ',
};

const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

function formatOptionLetter(
  opt: { ordinal: number; optionLabel?: string | null },
  fallbackIndex: number,
): string {
  const raw = opt.optionLabel?.trim();
  if (raw) {
    return raw;
  }
  return OPTION_LETTERS[fallbackIndex] ?? String(opt.ordinal);
}

export function splitCitationSources(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  const parts: string[] = [];
  let parenDepth = 0;
  let start = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === ';' && parenDepth === 0) {
      const piece = trimmed.slice(start, i).trim();
      if (piece) {
        parts.push(piece);
      }
      start = i + 1;
    }
  }
  const tail = trimmed.slice(start).trim();
  if (tail) {
    parts.push(tail);
  }
  return parts;
}

function splitDiscrepancyNote(
  rawText: string,
  termSpans: readonly MatchedTermSpan[],
): {
  mainText: string;
  mainSpans: MatchedTermSpan[];
  discrepancyText: string | null;
  discrepancySpans: MatchedTermSpan[];
} {
  const MARKER = '[LệchNguồn]';
  const markerIdx = rawText.indexOf(MARKER);
  if (markerIdx < 0) {
    return {
      mainText: rawText,
      mainSpans: [...termSpans],
      discrepancyText: null,
      discrepancySpans: [],
    };
  }
  const mainRaw = rawText.slice(0, markerIdx);
  const mainText = mainRaw.trimEnd();
  const afterRaw = rawText.slice(markerIdx + MARKER.length);
  const leadingWs = afterRaw.length - afterRaw.trimStart().length;
  const noteStart = markerIdx + MARKER.length + leadingWs;
  const discrepancyText = afterRaw.trim();

  const mainSpans = termSpans.filter((sp) => sp.endUtf16 <= mainText.length);
  const discrepancySpans = discrepancyText
    ? termSpans
        .filter(
          (sp) =>
            sp.startUtf16 >= noteStart && sp.endUtf16 <= noteStart + discrepancyText.length,
        )
        .map((sp) => ({
          ...sp,
          startUtf16: sp.startUtf16 - noteStart,
          endUtf16: sp.endUtf16 - noteStart,
        }))
    : [];

  return {
    mainText,
    mainSpans,
    discrepancyText: discrepancyText || null,
    discrepancySpans,
  };
}

export function ratingToCode(rating: SrsRating): SrsRatingCode {
  switch (rating) {
    case 'again':
      return 1;
    case 'hard':
      return 2;
    case 'good':
      return 3;
    case 'easy':
      return 4;
  }
}

export function codeToRating(code: number): SrsRating {
  return RATING_ORDER[Math.min(3, Math.max(0, Math.trunc(code) - 1))];
}

function describeAdvisedReason(reasonCode: string): string {
  switch (reasonCode) {
    case 'unanswered':
      return 'Chưa trả lời · gợi ý Lại';
    case 'incorrect':
      return 'Đáp án chưa đúng · gợi ý Lại';
    case 'flagged_correct':
      return 'Đã gắn cờ xem lại · gợi ý Khó';
    case 'too_fast_for_easy':
      return 'Thời gian đọc < 1,5 giây · giữ mức Tốt';
    case 'fast_confident_recall':
      return 'Nhớ nhanh và chắc chắn · gợi ý Dễ';
    case 'slow_recall':
      return 'Thời gian suy luận dài · gợi ý Khó';
    case 'standard_correct':
      return 'Trả lời chuẩn xác · gợi ý Tốt';
    default:
      return reasonCode;
  }
}

function queryIsDesktop(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  if (typeof window.matchMedia === 'function') {
    const mql = window.matchMedia('(min-width: 768px)');
    if (mql && typeof mql.matches === 'boolean') {
      return mql.matches;
    }
  }
  return window.innerWidth >= 768;
}

function queryIsWideSplit(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  if (typeof window.matchMedia === 'function') {
    const wideMql = window.matchMedia('(min-width: 1121px)');
    if (wideMql && wideMql.matches) {
      return true;
    }
    const desktopMql = window.matchMedia('(min-width: 768px)');
    if (desktopMql?.matches && window.innerWidth >= 1121) {
      return true;
    }
    return false;
  }
  return window.innerWidth >= 1121;
}

function closeBookSafely(bookId: string) {
  if (typeof ashApi.libraryCloseBook !== 'function') {
    return;
  }
  void Promise.resolve(ashApi.libraryCloseBook(bookId)).catch(() => {});
}

function safeBuildSvgUrl(sha256: string): { url: string | null; error: string | null } {
  try {
    return { url: buildSvgMediaUrl(sha256, 1000), error: null };
  } catch (err) {
    return { url: null, error: String(err) };
  }
}

function formatCountdownMs(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function makeOverrideIdempotencyKey(logId: string, ratingCode: number, seq: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `override:${logId}:${ratingCode}:${crypto.randomUUID()}`;
  }
  return `override:${logId}:${ratingCode}:${Date.now()}:${seq}`;
}

export function WorkbenchView({
  selectedQuestionId = null,
  onSelectQuestionId,
  initialSessionId = null,
  initialSessionSeq = 0,
  initialLaunchPreset = null,
  onJumpToLibrary,
  onOpenLibrary,
  onOpenSettings,
  activeLibraryBookId = null,
  onFocusedModeChange,
  onSplitViewChange,
}: WorkbenchViewProps) {
  const unmountedRef = useRef(false);
  const composingRef = useRef(false);
  const splitHostRef = useRef<HTMLDivElement | null>(null);
  const setupSeqRef = useRef(0);
  const sessionSeqRef = useRef(0);
  const previewListSeqRef = useRef(0);
  const previewDetailSeqRef = useRef(0);
  const termLookupSeqRef = useRef(0);
  const citationSeqRef = useRef(0);
  const evidenceBookSeqRef = useRef(0);
  const evidenceSeqRef = useRef(0);
  const overrideSeqRef = useRef(0);
  const desktopOpenedBookIdRef = useRef<string | null>(null);
  const preserveDesktopBookRef = useRef<string | null>(null);
  const activeLibraryBookIdRef = useRef<string | null>(activeLibraryBookId);
  activeLibraryBookIdRef.current = activeLibraryBookId;
  const onSelectQuestionIdRef = useRef(onSelectQuestionId);
  onSelectQuestionIdRef.current = onSelectQuestionId;
  const focusMsByItemRef = useRef<Record<number, number>>({});
  const lastSessionIdRef = useRef<string | null>(null);
  const observeExpiredFiredRef = useRef(false);
  const observeInFlightRef = useRef(false);
  const splitterCleanupRef = useRef<(() => void) | null>(null);
  const countdownAnchorRef = useRef<{
    sessionId: string;
    baseRemainingMs: number;
    capturedAtMs: number;
  } | null>(null);

  const [isDesktop, setIsDesktop] = useState<boolean>(() => queryIsDesktop());
  const [isWideSplit, setIsWideSplit] = useState<boolean>(() => queryIsWideSplit());
  const [viewMode, setViewMode] = useState<WorkbenchViewMode>(() =>
    initialSessionId ? 'session' : selectedQuestionId != null ? 'quickPreview' : 'setup',
  );
  const [books, setBooks] = useState<LibraryBook[]>([]);

  // Setup state
  const [catalog, setCatalog] = useState<QBankFilterCatalog | null>(null);
  const [recentSessions, setRecentSessions] = useState<StudySessionSummaryDto[]>([]);
  const [isLoadingSetup, setIsLoadingSetup] = useState<boolean>(true);
  const [isCreatingSession, setIsCreatingSession] = useState<boolean>(false);
  const [setupError, setSetupError] = useState<string | null>(null);

  // Active persistent session state
  const [sessionState, setSessionState] = useState<StudySessionStateDto | null>(null);
  const [selectedOptionOrdinal, setSelectedOptionOrdinal] = useState<number | null>(null);
  const [isSessionBusy, setIsSessionBusy] = useState<boolean>(false);
  const [isOverridingSrs, setIsOverridingSrs] = useState<boolean>(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [showClues, setShowClues] = useState<boolean>(false);
  const [examRemainingMs, setExamRemainingMs] = useState<number | null>(null);

  // Quick QBank preview fallback state
  const [previewQuestions, setPreviewQuestions] = useState<QBankPreviewListItem[]>([]);
  const [activePreviewQuestionId, setActivePreviewQuestionId] = useState<number | null>(
    selectedQuestionId,
  );
  const [previewDetail, setPreviewDetail] = useState<QBankPreviewDetail | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewPickedOrdinal, setPreviewPickedOrdinal] = useState<number | null>(null);
  const [previewChecked, setPreviewChecked] = useState<boolean>(false);

  // Split View & Knowledge Inspector & Mobile Sheet & Inline Cloze
  const [navRailOpen, setNavRailOpen] = useState<boolean>(() => queryIsDesktop());
  const [struckByItem, setStruckByItem] = useState<Record<number, number[]>>({});
  const [previewStruck, setPreviewStruck] = useState<number[]>([]);
  const [splitOpen, setSplitOpen] = useState<boolean>(false);
  const [splitPct, setSplitPct] = useState<number>(50);
  const [splitSwapped, setSplitSwapped] = useState<boolean>(false);
  const [isDraggingSplitter, setIsDraggingSplitter] = useState<boolean>(false);
  const [rightTab, setRightTab] = useState<'explanation' | 'pdf' | 'inspector'>('pdf');
  const splitOpenRef = useRef(splitOpen);
  splitOpenRef.current = splitOpen;
  const rightTabRef = useRef(rightTab);
  rightTabRef.current = rightTab;

  const [selectedTerm, setSelectedTerm] = useState<string | null>(null);
  const [termEvidence, setTermEvidence] = useState<TermEvidenceItem[]>([]);
  const [isLoadingTerm, setIsLoadingTerm] = useState<boolean>(false);
  const [termError, setTermError] = useState<string | null>(null);

  const [citationStatus, setCitationStatus] = useState<string | null>(null);
  const [resolvingCitationSource, setResolvingCitationSource] = useState<string | null>(null);
  const isResolvingCitation = resolvingCitationSource !== null;

  const [evidenceTarget, setEvidenceTarget] = useState<EvidenceTarget | null>(null);
  const [fetchedEvidenceBook, setFetchedEvidenceBook] = useState<LibraryBook | null>(null);
  const [isLoadingEvidenceBook, setIsLoadingEvidenceBook] = useState<boolean>(false);
  const [evidenceBookError, setEvidenceBookError] = useState<string | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(false);

  const [inlineClozeSeed, setInlineClozeSeed] = useState<InlineClozeSeed | null>(null);

  const currentSession = sessionState?.session ?? null;
  const activeItem = sessionState?.activeItem ?? null;
  const isStrictExam =
    viewMode === 'session' &&
    currentSession?.mode === 'exam' &&
    currentSession.status === 'inProgress';

  const initialItemFocusMs =
    viewMode === 'session' && activeItem
      ? clampActiveFocusMs(focusMsByItemRef.current[activeItem.itemOrdinal] ?? 0)
      : 0;

  const stopwatch = useFocusStopwatch({
    isActive:
      viewMode === 'session' &&
      currentSession !== null &&
      activeItem !== null &&
      !activeItem.isLocked &&
      !activeItem.isSubmitted,
    status: currentSession?.status,
    resetKey:
      viewMode === 'session' && currentSession && activeItem
        ? `${currentSession.id}:${activeItem.itemOrdinal}`
        : null,
    initialMs: initialItemFocusMs,
    tickIntervalMs: 1000,
  });
  const { getActiveFocusMs } = stopwatch;

  // Unmount cleanup
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      splitterCleanupRef.current?.();
      splitterCleanupRef.current = null;
      onFocusedModeChange?.(false);
      onSplitViewChange?.(false);
      const openId = desktopOpenedBookIdRef.current;
      desktopOpenedBookIdRef.current = null;
      if (
        openId &&
        openId !== activeLibraryBookIdRef.current &&
        openId !== preserveDesktopBookRef.current
      ) {
        closeBookSafely(openId);
      }
    };
  }, [onFocusedModeChange, onSplitViewChange]);

  // Desktop vs Mobile & Wide Split media queries
  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const update = () => {
      setIsDesktop(queryIsDesktop());
      setIsWideSplit(queryIsWideSplit());
    };
    update();
    const mqlDesktop =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(min-width: 768px)')
        : null;
    const mqlWide =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(min-width: 1121px)')
        : null;
    const cleanups: (() => void)[] = [];
    for (const mql of [mqlDesktop, mqlWide]) {
      if (!mql) {
        continue;
      }
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', update);
        cleanups.push(() => mql.removeEventListener('change', update));
      } else if (typeof mql.addListener === 'function') {
        mql.addListener(update);
        cleanups.push(() => mql.removeListener(update));
      }
    }
    window.addEventListener('resize', update);
    cleanups.push(() => window.removeEventListener('resize', update));
    return () => {
      for (const fn of cleanups) {
        fn();
      }
    };
  }, []);

  // Strict Exam Isolation notification & pane lockdown
  useEffect(() => {
    onFocusedModeChange?.(isStrictExam);
    if (isStrictExam) {
      setSplitOpen(false);
      setMobileSheetOpen(false);
      setSelectedTerm(null);
      setInlineClozeSeed(null);
      setShowClues(false);
    }
  }, [isStrictExam, onFocusedModeChange]);

  useEffect(() => {
    onSplitViewChange?.(isDesktop && !isStrictExam && splitOpen);
  }, [isDesktop, isStrictExam, splitOpen, onSplitViewChange]);

  useEffect(() => {
    if (!isWideSplit && splitOpen && rightTab === 'explanation') {
      setSplitOpen(false);
      setRightTab('pdf');
    }
  }, [isWideSplit, splitOpen, rightTab]);

  const loadSetupData = useCallback(async () => {
    const seq = ++setupSeqRef.current;
    setIsLoadingSetup(true);
    setSetupError(null);
    try {
      const [nextCatalog, nextSessions, nextBooks] = await Promise.all([
        ashApi.qbankGetFilterCatalog(),
        ashApi.studyListSessions(20),
        ashApi.libraryListBooks().catch(() => [] as LibraryBook[]),
      ]);
      if (unmountedRef.current || setupSeqRef.current !== seq) {
        return;
      }
      setCatalog(nextCatalog);
      setRecentSessions(nextSessions);
      setBooks(nextBooks);
    } catch (err) {
      if (!unmountedRef.current && setupSeqRef.current === seq) {
        setSetupError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current && setupSeqRef.current === seq) {
        setIsLoadingSetup(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadSetupData();
  }, [loadSetupData]);

  const applySessionState = useCallback((next: StudySessionStateDto) => {
    if (lastSessionIdRef.current !== next.session.id) {
      lastSessionIdRef.current = next.session.id;
      focusMsByItemRef.current = {};
      setStruckByItem({});
    }
    if (next.session.mode === 'exam') {
      onSelectQuestionIdRef.current?.(null);
    }
    setSessionState(next);
    setSessionError(null);
    setCitationStatus(null);
    setSelectedTerm(null);
    setTermEvidence([]);
    setTermError(null);
    setSelectedOptionOrdinal(
      next.activeItem.selectedOptionOrdinal ?? next.activeItem.draftOptionOrdinal ?? null,
    );
    if (
      next.session.mode === 'exam' &&
      next.session.status === 'inProgress' &&
      next.session.remainingMs !== null
    ) {
      countdownAnchorRef.current = {
        sessionId: next.session.id,
        baseRemainingMs: next.session.remainingMs,
        capturedAtMs: Date.now(),
      };
      setExamRemainingMs(next.session.remainingMs);
      if (next.session.remainingMs > 0) {
        observeExpiredFiredRef.current = false;
      }
    } else {
      countdownAnchorRef.current = null;
      setExamRemainingMs(null);
      observeExpiredFiredRef.current = false;
    }

    const nextStrictExam =
      next.session.mode === 'exam' && next.session.status === 'inProgress';
    const nextRevealed =
      !nextStrictExam &&
      !next.activeItem.isLocked &&
      ((next.session.mode === 'tutor' && next.activeItem.isSubmitted) ||
        (next.session.mode === 'exam' && next.session.status === 'submitted'));
    if (nextRevealed && queryIsDesktop() && queryIsWideSplit()) {
      if (!splitOpenRef.current || rightTabRef.current === 'explanation') {
        setRightTab('explanation');
        setSplitOpen(true);
      }
    } else if (!nextRevealed && splitOpenRef.current && rightTabRef.current === 'explanation') {
      setSplitOpen(false);
      setRightTab('pdf');
    }
  }, []);

  const loadSessionById = useCallback(
    async (sessionId: string, itemOrdinal?: number | null, autoResumePaused = false) => {
      const seq = ++sessionSeqRef.current;
      setIsSessionBusy(true);
      setSessionError(null);
      try {
        let dto = await ashApi.studyGetSessionState(sessionId, itemOrdinal ?? null);
        if (unmountedRef.current || sessionSeqRef.current !== seq) {
          return;
        }
        if (
          autoResumePaused &&
          dto.session.mode === 'tutor' &&
          dto.session.status === 'paused'
        ) {
          dto = await ashApi.studyResumeTutorSession(sessionId);
          if (unmountedRef.current || sessionSeqRef.current !== seq) {
            return;
          }
        }
        applySessionState(dto);
        setViewMode('session');
      } catch (err) {
        if (!unmountedRef.current && sessionSeqRef.current === seq) {
          setSessionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!unmountedRef.current && sessionSeqRef.current === seq) {
          setIsSessionBusy(false);
        }
      }
    },
    [applySessionState],
  );

  // Open initialSessionId if provided
  useEffect(() => {
    if (initialSessionId) {
      focusMsByItemRef.current = {};
      lastSessionIdRef.current = null;
      void loadSessionById(initialSessionId, null, true);
    }
  }, [initialSessionId, initialSessionSeq, loadSessionById]);

  // Open selectedQuestionId in Quick Preview when not locked in active Exam
  useEffect(() => {
    if (isStrictExam) {
      if (selectedQuestionId != null) {
        onSelectQuestionIdRef.current?.(null);
      }
      return;
    }
    if (selectedQuestionId != null) {
      setActivePreviewQuestionId(selectedQuestionId);
      setViewMode('quickPreview');
    }
  }, [selectedQuestionId, isStrictExam]);

  // Quick Preview loading
  useEffect(() => {
    if (viewMode !== 'quickPreview') {
      return;
    }
    const seq = ++previewListSeqRef.current;
    setIsLoadingPreview(true);
    setPreviewError(null);
    void Promise.resolve(ashApi.qbankListPreviewQuestions(50, 0))
      .then((list) => {
        if (unmountedRef.current || previewListSeqRef.current !== seq) {
          return;
        }
        setPreviewQuestions(list);
        setActivePreviewQuestionId((prev) => {
          if (selectedQuestionId != null) {
            return selectedQuestionId;
          }
          if (prev != null && list.some((q) => q.questionId === prev)) {
            return prev;
          }
          return list[0]?.questionId ?? null;
        });
      })
      .catch((err) => {
        if (!unmountedRef.current && previewListSeqRef.current === seq) {
          setPreviewError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!unmountedRef.current && previewListSeqRef.current === seq) {
          setIsLoadingPreview(false);
        }
      });
  }, [viewMode, selectedQuestionId]);

  useEffect(() => {
    if (viewMode !== 'quickPreview' || activePreviewQuestionId == null) {
      if (viewMode !== 'quickPreview') {
        setPreviewDetail(null);
      }
      return;
    }
    const seq = ++previewDetailSeqRef.current;
    setIsLoadingPreview(true);
    setPreviewError(null);
    setPreviewPickedOrdinal(null);
    setPreviewChecked(false);
    setPreviewStruck([]);
    setCitationStatus(null);
    setSelectedTerm(null);
    setTermEvidence([]);
    void Promise.resolve(ashApi.qbankGetPreviewQuestion(activePreviewQuestionId))
      .then((detail) => {
        if (unmountedRef.current || previewDetailSeqRef.current !== seq) {
          return;
        }
        if (!detail) {
          setPreviewDetail(null);
          setPreviewError(`Không tìm thấy câu hỏi #${activePreviewQuestionId}.`);
        } else {
          setPreviewDetail(detail);
        }
      })
      .catch((err) => {
        if (!unmountedRef.current && previewDetailSeqRef.current === seq) {
          setPreviewError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!unmountedRef.current && previewDetailSeqRef.current === seq) {
          setIsLoadingPreview(false);
        }
      });
  }, [viewMode, activePreviewQuestionId]);

  const handleObserveExamClock = useCallback(
    async (sessionId: string) => {
      if (observeInFlightRef.current) {
        return;
      }
      observeInFlightRef.current = true;
      try {
        const dto = await ashApi.studyObserveClock(sessionId);
        if (!unmountedRef.current) {
          applySessionState(dto);
        }
      } catch (err) {
        if (!unmountedRef.current) {
          setSessionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        observeInFlightRef.current = false;
      }
    },
    [applySessionState],
  );

  // Live UTC Exam Countdown & visibilitychange clock check
  useEffect(() => {
    if (
      viewMode !== 'session' ||
      !currentSession ||
      currentSession.mode !== 'exam' ||
      currentSession.status !== 'inProgress'
    ) {
      return undefined;
    }

    const syncClock = () => {
      const anchor = countdownAnchorRef.current;
      if (!anchor || anchor.sessionId !== currentSession.id) {
        return;
      }
      const elapsed = Math.max(0, Date.now() - anchor.capturedAtMs);
      const nextRem = Math.max(0, anchor.baseRemainingMs - elapsed);
      setExamRemainingMs(nextRem);
      if (nextRem === 0 && !observeExpiredFiredRef.current) {
        observeExpiredFiredRef.current = true;
        void handleObserveExamClock(currentSession.id);
      }
    };

    syncClock();
    const timer = window.setInterval(syncClock, 500);

    const onVisibility = () => {
      if (!document.hidden) {
        void handleObserveExamClock(currentSession.id);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    viewMode,
    currentSession?.id,
    currentSession?.mode,
    currentSession?.status,
    handleObserveExamClock,
  ]);

  // Evidence book resolution & PDFium open-document lifecycle hygiene
  const matchedEvidenceBook = evidenceTarget
    ? (books.find((b) => b.id === evidenceTarget.bookId) ?? null)
    : null;
  const resolvedDesktopBook =
    matchedEvidenceBook ??
    (fetchedEvidenceBook && evidenceTarget && fetchedEvidenceBook.id === evidenceTarget.bookId
      ? fetchedEvidenceBook
      : null);

  useEffect(() => {
    if (!isDesktop || isStrictExam || !splitOpen || rightTab !== 'pdf' || !evidenceTarget) {
      setEvidenceBookError(null);
      return;
    }

    setEvidenceBookError(null);
    if (matchedEvidenceBook) {
      setIsLoadingEvidenceBook(false);
      return;
    }

    const seq = ++evidenceBookSeqRef.current;
    setIsLoadingEvidenceBook(true);
    void Promise.resolve(ashApi.libraryGetBook(evidenceTarget.bookId))
      .then((book) => {
        if (unmountedRef.current || evidenceBookSeqRef.current !== seq) {
          return;
        }
        if (!book) {
          setEvidenceBookError('Không tìm thấy tài liệu PDF trong tủ sách.');
          setFetchedEvidenceBook(null);
        } else {
          setFetchedEvidenceBook(book);
        }
      })
      .catch((err) => {
        if (!unmountedRef.current && evidenceBookSeqRef.current === seq) {
          setEvidenceBookError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!unmountedRef.current && evidenceBookSeqRef.current === seq) {
          setIsLoadingEvidenceBook(false);
        }
      });
  }, [isDesktop, isStrictExam, splitOpen, rightTab, evidenceTarget?.bookId, matchedEvidenceBook]);

  useEffect(() => {
    const prevBookId = desktopOpenedBookIdRef.current;
    const shouldKeepOpen =
      isDesktop &&
      !isStrictExam &&
      splitOpen &&
      rightTab === 'pdf' &&
      evidenceTarget !== null &&
      resolvedDesktopBook !== null;

    if (!shouldKeepOpen) {
      if (prevBookId) {
        desktopOpenedBookIdRef.current = null;
        if (
          prevBookId !== activeLibraryBookIdRef.current &&
          prevBookId !== preserveDesktopBookRef.current
        ) {
          closeBookSafely(prevBookId);
        }
      }
      preserveDesktopBookRef.current = null;
      return;
    }

    if (
      prevBookId &&
      prevBookId !== resolvedDesktopBook.id &&
      prevBookId !== activeLibraryBookIdRef.current &&
      prevBookId !== preserveDesktopBookRef.current
    ) {
      closeBookSafely(prevBookId);
    }
    desktopOpenedBookIdRef.current = resolvedDesktopBook.id;
  }, [isDesktop, isStrictExam, splitOpen, rightTab, evidenceTarget?.bookId, resolvedDesktopBook]);

  // Actions
  const handleStartSession = async (input: StudyCreateSessionInput) => {
    if (isCreatingSession) {
      return;
    }
    setIsCreatingSession(true);
    setSetupError(null);
    focusMsByItemRef.current = {};
    lastSessionIdRef.current = null;
    try {
      const dto = await ashApi.studyCreateSession(input);
      if (unmountedRef.current) {
        return;
      }
      setShowClues(false);
      setStruckByItem({});
      splitOpenRef.current = false;
      rightTabRef.current = 'pdf';
      setSplitOpen(false);
      setRightTab('pdf');
      setInlineClozeSeed(null);
      applySessionState(dto);
      setViewMode('session');
    } catch (err) {
      if (!unmountedRef.current) {
        setSetupError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current) {
        setIsCreatingSession(false);
      }
    }
  };

  const lastAutoStartSeqRef = useRef<number | null>(null);
  const handleStartSessionRef = useRef(handleStartSession);
  handleStartSessionRef.current = handleStartSession;

  useEffect(() => {
    if (!initialLaunchPreset?.autoStart || isStrictExam) {
      return;
    }
    const seq = initialLaunchPreset.seq ?? 0;
    if (lastAutoStartSeqRef.current === seq) {
      return;
    }
    lastAutoStartSeqRef.current = seq;
    void handleStartSessionRef.current({
      mode: initialLaunchPreset.mode ?? 'tutor',
      title: initialLaunchPreset.title ?? null,
      pool: initialLaunchPreset.pool ?? 'all',
      moduleExternalIds: initialLaunchPreset.moduleExternalIds ?? [],
      lessonExternalIds: initialLaunchPreset.lessonExternalIds ?? [],
      difficulties: initialLaunchPreset.difficulties ?? [],
      questionLimit: initialLaunchPreset.questionLimit ?? 20,
      keepCaseOrder: initialLaunchPreset.keepCaseOrder ?? false,
      shuffle: initialLaunchPreset.shuffle ?? true,
      timeLimitSeconds: initialLaunchPreset.timeLimitSeconds ?? null,
    });
  }, [initialLaunchPreset, isStrictExam]);

  const handleResumeOrOpenSession = async (summary: StudySessionSummaryDto) => {
    if (isCreatingSession) {
      return;
    }
    setIsCreatingSession(true);
    setSetupError(null);
    focusMsByItemRef.current = {};
    lastSessionIdRef.current = null;
    try {
      const dto =
        summary.status === 'paused'
          ? await ashApi.studyResumeTutorSession(summary.id)
          : await ashApi.studyGetSessionState(summary.id);
      if (unmountedRef.current) {
        return;
      }
      setShowClues(false);
      setStruckByItem({});
      splitOpenRef.current = false;
      rightTabRef.current = 'pdf';
      setSplitOpen(false);
      setRightTab('pdf');
      applySessionState(dto);
      setViewMode('session');
    } catch (err) {
      if (!unmountedRef.current) {
        setSetupError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current) {
        setIsCreatingSession(false);
      }
    }
  };

  const captureCurrentItemFocus = useCallback(() => {
    if (currentSession && activeItem && !activeItem.isLocked && !activeItem.isSubmitted) {
      focusMsByItemRef.current[activeItem.itemOrdinal] = clampActiveFocusMs(getActiveFocusMs());
    }
  }, [currentSession, activeItem, getActiveFocusMs]);

  const handleJumpSessionOrdinal = useCallback(
    (nextOrdinal: number) => {
      if (!currentSession || isSessionBusy) {
        return;
      }
      captureCurrentItemFocus();
      void loadSessionById(currentSession.id, nextOrdinal);
    },
    [currentSession, isSessionBusy, captureCurrentItemFocus, loadSessionById],
  );

  const handlePickSessionOption = useCallback(
    (optionOrdinal: number) => {
      if (
        !currentSession ||
        !activeItem ||
        activeItem.isLocked ||
        activeItem.isSubmitted ||
        currentSession.status !== 'inProgress'
      ) {
        return;
      }
      setSelectedOptionOrdinal(optionOrdinal);
      setStruckByItem((prev) => {
        const list = prev[activeItem.itemOrdinal];
        if (!list || !list.includes(optionOrdinal)) {
          return prev;
        }
        return {
          ...prev,
          [activeItem.itemOrdinal]: list.filter((ord) => ord !== optionOrdinal),
        };
      });
      void Promise.resolve(
        ashApi.studyUpdateItemDraft(
          currentSession.id,
          activeItem.itemOrdinal,
          optionOrdinal,
          null,
        ),
      ).catch((err) => {
        if (!unmountedRef.current) {
          setSessionError(err instanceof Error ? err.message : String(err));
        }
      });
    },
    [currentSession, activeItem],
  );

  const handleToggleFlag = useCallback(() => {
    if (
      !currentSession ||
      !activeItem ||
      activeItem.isLocked ||
      activeItem.isSubmitted ||
      currentSession.status !== 'inProgress'
    ) {
      return;
    }
    const nextFlagged = !activeItem.isFlagged;
    setSessionState((prev) => {
      if (!prev) {
        return prev;
      }
      return {
        ...prev,
        activeItem: { ...prev.activeItem, isFlagged: nextFlagged },
        navItems: prev.navItems.map((n) =>
          n.itemOrdinal === prev.activeItem.itemOrdinal ? { ...n, isFlagged: nextFlagged } : n,
        ),
      };
    });
    void Promise.resolve(
      ashApi.studyUpdateItemDraft(
        currentSession.id,
        activeItem.itemOrdinal,
        null,
        nextFlagged,
      ),
    ).catch((err) => {
      if (!unmountedRef.current) {
        setSessionError(err instanceof Error ? err.message : String(err));
      }
    });
  }, [currentSession, activeItem]);

  const handleSubmitTutorItem = useCallback(async () => {
    if (
      !currentSession ||
      !activeItem ||
      currentSession.mode !== 'tutor' ||
      currentSession.status !== 'inProgress' ||
      activeItem.isLocked ||
      activeItem.isSubmitted ||
      selectedOptionOrdinal === null ||
      isSessionBusy
    ) {
      return;
    }

    const focusMs = clampActiveFocusMs(getActiveFocusMs());
    focusMsByItemRef.current[activeItem.itemOrdinal] = focusMs;
    setIsSessionBusy(true);
    setSessionError(null);
    try {
      const next = await ashApi.studySubmitTutorItem(
        currentSession.id,
        activeItem.itemOrdinal,
        selectedOptionOrdinal,
        focusMs,
      );
      if (!unmountedRef.current) {
        applySessionState(next);
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setSessionError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current) {
        setIsSessionBusy(false);
      }
    }
  }, [currentSession, activeItem, selectedOptionOrdinal, isSessionBusy, getActiveFocusMs, applySessionState]);

  const handleLockExamCaseStep = useCallback(async () => {
    if (
      !currentSession ||
      !activeItem ||
      currentSession.mode !== 'exam' ||
      currentSession.status !== 'inProgress' ||
      activeItem.caseContext === null ||
      activeItem.isLocked ||
      activeItem.isSubmitted ||
      selectedOptionOrdinal === null ||
      isSessionBusy
    ) {
      return;
    }

    captureCurrentItemFocus();
    setIsSessionBusy(true);
    setSessionError(null);
    try {
      const next = await ashApi.studyLockExamCaseStep(
        currentSession.id,
        activeItem.itemOrdinal,
        selectedOptionOrdinal,
      );
      if (!unmountedRef.current) {
        applySessionState(next);
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setSessionError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current) {
        setIsSessionBusy(false);
      }
    }
  }, [currentSession, activeItem, selectedOptionOrdinal, isSessionBusy, captureCurrentItemFocus, applySessionState]);

  const handlePauseOrResumeTutor = useCallback(async () => {
    if (!currentSession || currentSession.mode !== 'tutor' || isSessionBusy) {
      return;
    }
    setIsSessionBusy(true);
    setSessionError(null);
    try {
      if (currentSession.status === 'inProgress') {
        const summary = await ashApi.studyPauseTutorSession(currentSession.id);
        if (!unmountedRef.current) {
          setSessionState((prev) => (prev ? { ...prev, session: summary } : prev));
        }
      } else if (currentSession.status === 'paused') {
        const next = await ashApi.studyResumeTutorSession(currentSession.id);
        if (!unmountedRef.current) {
          applySessionState(next);
        }
      }
    } catch (err) {
      if (!unmountedRef.current) {
        setSessionError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current) {
        setIsSessionBusy(false);
      }
    }
  }, [currentSession, isSessionBusy, applySessionState]);

  const handleFinishSession = useCallback(
    async (abandon = false) => {
      if (!currentSession || isSessionBusy) {
        return;
      }
      captureCurrentItemFocus();
      const focusMap =
        currentSession.mode === 'exam' && !abandon
          ? Object.fromEntries(
              Object.entries(focusMsByItemRef.current).map(([ord, ms]) => [
                ord,
                clampActiveFocusMs(ms),
              ]),
            )
          : null;
      setIsSessionBusy(true);
      setSessionError(null);
      try {
        const next = await ashApi.studyFinishOrAbandonSession(
          currentSession.id,
          abandon,
          focusMap,
        );
        if (!unmountedRef.current) {
          applySessionState(next);
          if (abandon) {
            focusMsByItemRef.current = {};
            lastSessionIdRef.current = null;
            setStruckByItem({});
            setSplitOpen(false);
            setRightTab('pdf');
            setViewMode('setup');
            void loadSetupData();
          }
        }
      } catch (err) {
        if (!unmountedRef.current) {
          setSessionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!unmountedRef.current) {
          setIsSessionBusy(false);
        }
      }
    },
    [currentSession, isSessionBusy, captureCurrentItemFocus, applySessionState, loadSetupData],
  );

  const handleOverrideSrsRating = useCallback(
    async (ratingCode: SrsRatingCode) => {
      if (
        isStrictExam ||
        isOverridingSrs ||
        !activeItem?.srs ||
        !activeItem.srs.lastLogId
      ) {
        return;
      }

      const logId = activeItem.srs.lastLogId;
      const itemOrdinal = activeItem.itemOrdinal;
      const idempotencyKey = makeOverrideIdempotencyKey(
        logId,
        ratingCode,
        ++overrideSeqRef.current,
      );

      setIsOverridingSrs(true);
      setSessionError(null);
      try {
        const outcome = await ashApi.srsOverrideReview(logId, ratingCode, idempotencyKey);
        if (unmountedRef.current) {
          return;
        }
        setSessionState((prev) => {
          if (!prev || prev.activeItem.itemOrdinal !== itemOrdinal || !prev.activeItem.srs) {
            return prev;
          }
          return {
            ...prev,
            activeItem: {
              ...prev.activeItem,
              srs: {
                ...prev.activeItem.srs,
                state: outcome.card.state,
                stability: outcome.card.stability,
                difficulty: outcome.card.difficulty,
                scheduledDays: outcome.card.scheduledDays,
                dueEpochMs: outcome.card.dueEpochMs,
                lastReviewEpochMs: outcome.card.lastReviewEpochMs,
                reps: outcome.card.reps,
                lapses: outcome.card.lapses,
                lastLogId: outcome.log.id,
                currentRating: outcome.log.rating,
                ratingSource: outcome.log.ratingSource,
                intervalPreviews: outcome.intervalPreviews,
              },
            },
          };
        });
      } catch (err) {
        if (!unmountedRef.current) {
          setSessionError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!unmountedRef.current) {
          setIsOverridingSrs(false);
        }
      }
    },
    [isStrictExam, isOverridingSrs, activeItem],
  );

  const handleSelectTerm = useCallback(
    async (canonicalTerm: string) => {
      if (isStrictExam) {
        return;
      }
      const seq = ++termLookupSeqRef.current;
      setSelectedTerm(canonicalTerm);
      setTermError(null);
      setIsLoadingTerm(true);

      if (isDesktop) {
        setRightTab('inspector');
        setSplitOpen(true);
      } else {
        setMobileSheetOpen(false);
      }

      try {
        const items = await ashApi.knowledgeLookupTerm(canonicalTerm);
        if (unmountedRef.current || termLookupSeqRef.current !== seq) {
          return;
        }
        setTermEvidence(items);
      } catch (err) {
        if (!unmountedRef.current && termLookupSeqRef.current === seq) {
          setTermError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!unmountedRef.current && termLookupSeqRef.current === seq) {
          setIsLoadingTerm(false);
        }
      }
    },
    [isStrictExam, isDesktop],
  );

  const openEvidence = useCallback(
    (bookId: string, pageIndex: number, highlightId?: string | null, bookTitle?: string | null) => {
      if (isStrictExam) {
        return;
      }
      setCitationStatus(null);
      setEvidenceTarget({
        bookId,
        bookTitle: bookTitle ?? books.find((b) => b.id === bookId)?.title ?? null,
        pageIndex,
        highlightId: highlightId ?? null,
        seq: ++evidenceSeqRef.current,
      });
      if (isDesktop) {
        setRightTab('pdf');
        setSplitOpen(true);
        setMobileSheetOpen(false);
      } else {
        setMobileSheetOpen(true);
      }
    },
    [isStrictExam, books, isDesktop],
  );

  const handleResolveCitation = useCallback(
    async (referenceSource: string) => {
      if (isStrictExam || !referenceSource.trim() || isResolvingCitation) {
        return;
      }
      const seq = ++citationSeqRef.current;
      setCitationStatus(null);
      setResolvingCitationSource(referenceSource);
      try {
        const resolved = await ashApi.knowledgeResolveCitation(referenceSource);
        if (unmountedRef.current || citationSeqRef.current !== seq) {
          return;
        }
        if (!resolved) {
          setCitationStatus(
            `Chưa tìm thấy sách PDF khớp trích dẫn "${referenceSource}". Hãy kiểm tra biệt danh trích dẫn trong Thư viện.`,
          );
          return;
        }
        openEvidence(resolved.bookId, resolved.pageIndex, null, resolved.bookTitle);
      } catch (err) {
        if (!unmountedRef.current && citationSeqRef.current === seq) {
          setCitationStatus(err instanceof Error ? err.message : String(err));
        }
      } finally {
        if (!unmountedRef.current && citationSeqRef.current === seq) {
          setResolvingCitationSource(null);
        }
      }
    },
    [isStrictExam, isResolvingCitation, openEvidence],
  );

  const handleCloseSplitPane = useCallback(() => {
    const prevBookId = desktopOpenedBookIdRef.current;
    desktopOpenedBookIdRef.current = null;
    if (prevBookId && prevBookId !== activeLibraryBookIdRef.current) {
      closeBookSafely(prevBookId);
    }
    setSplitOpen(false);
    setRightTab('pdf');
  }, []);

  const handleToggleSplitPane = useCallback(() => {
    if (isStrictExam || !isDesktop) {
      return;
    }
    if (splitOpen) {
      if (rightTab === 'explanation') {
        if (evidenceTarget) {
          setRightTab('pdf');
          return;
        }
        const preferredBook =
          (activeLibraryBookIdRef.current
            ? books.find((b) => b.id === activeLibraryBookIdRef.current)
            : null) ?? books[0] ?? null;
        if (preferredBook) {
          openEvidence(preferredBook.id, 0, null, preferredBook.title);
        } else {
          setRightTab('pdf');
        }
        return;
      }
      handleCloseSplitPane();
      return;
    }

    if (evidenceTarget) {
      setRightTab('pdf');
      setSplitOpen(true);
      return;
    }

    const preferredBook =
      (activeLibraryBookIdRef.current
        ? books.find((b) => b.id === activeLibraryBookIdRef.current)
        : null) ?? books[0] ?? null;

    if (preferredBook) {
      openEvidence(preferredBook.id, 0, null, preferredBook.title);
    } else {
      setRightTab('pdf');
      setSplitOpen(true);
    }
  }, [isStrictExam, isDesktop, splitOpen, rightTab, handleCloseSplitPane, evidenceTarget, books, openEvidence]);

  const handleJumpToLibraryCleanly = useCallback(
    (bookId: string, pageIndex: number, highlightId?: string | null) => {
      preserveDesktopBookRef.current = bookId;
      setSplitOpen(false);
      setMobileSheetOpen(false);
      onJumpToLibrary?.(bookId, pageIndex, highlightId ?? null);
    },
    [onJumpToLibrary],
  );

  const handleCreateClozeFromPdfHighlight = useCallback((target: PdfHighlightClozeTarget) => {
    setInlineClozeSeed({
      quotedText: target.quotedText,
      extraNote: target.noteText,
      bookId: target.bookId,
      bookTitle: target.bookTitle,
      pageIndex: target.pageIndex,
      highlightId: target.highlightId ?? null,
      sourceKind: 'libraryHighlight',
    });
  }, []);

  const handleCreateFlashcardFromTerm = useCallback(
    (term: string, item?: TermEvidenceItem) => {
      if (isStrictExam) {
        return;
      }
      if (!isDesktop) {
        setSelectedTerm(null);
        setMobileSheetOpen(false);
      }
      if (item && item.highlightId) {
        setInlineClozeSeed({
          quotedText: item.quoteText || term,
          extraNote: item.noteText,
          bookId: item.bookId,
          bookTitle: item.bookTitle,
          pageIndex: item.pageIndex,
          highlightId: item.highlightId,
          sourceKind: 'libraryHighlight',
        });
        return;
      }
      const qid =
        viewMode === 'session' ? activeItem?.questionId : previewDetail?.questionId;
      const extId =
        viewMode === 'session' ? activeItem?.externalId : previewDetail?.externalId;
      setInlineClozeSeed({
        quotedText: item?.quoteText || term,
        extraNote: item?.noteText ?? '',
        sourceKind: qid ? 'qbank' : 'manual',
        sourceQuestionId: qid ?? null,
        sourceQuestionExternalId: extId ?? null,
      });
    },
    [isStrictExam, isDesktop, viewMode, activeItem, previewDetail],
  );

  const handleOpenInlineClozeFromQuestion = useCallback(() => {
    if (isStrictExam) {
      return;
    }
    if (!isDesktop) {
      setSelectedTerm(null);
      setMobileSheetOpen(false);
    }
    if (viewMode === 'session' && activeItem && !activeItem.isLocked) {
      const reveal =
        (currentSession?.mode === 'tutor' && activeItem.isSubmitted) ||
        (currentSession?.mode === 'exam' && currentSession.status === 'submitted');
      const quotedText =
        reveal && activeItem.keyLearningPoint ? activeItem.keyLearningPoint : activeItem.stem;
      setInlineClozeSeed({
        quotedText,
        extraNote: reveal ? activeItem.attendingTip : '',
        sourceKind: 'qbank',
        sourceQuestionId: activeItem.questionId,
        sourceQuestionExternalId: activeItem.externalId,
      });
      return;
    }
    if (viewMode === 'quickPreview' && previewDetail) {
      const quotedText =
        previewChecked && previewDetail.keyLearningPoint
          ? previewDetail.keyLearningPoint
          : previewDetail.stem;
      setInlineClozeSeed({
        quotedText,
        extraNote: previewChecked ? previewDetail.attendingTip : '',
        sourceKind: 'qbank',
        sourceQuestionId: previewDetail.questionId,
        sourceQuestionExternalId: previewDetail.externalId,
      });
    }
  }, [isStrictExam, isDesktop, viewMode, activeItem, currentSession, previewDetail, previewChecked]);

  const handleCheckPreview = useCallback(() => {
    setPreviewChecked(true);
    if (isDesktop && isWideSplit) {
      setRightTab('explanation');
      setSplitOpen(true);
    }
  }, [isDesktop, isWideSplit]);

  const handleToggleSessionOptionStrike = useCallback(
    (optionOrdinal: number) => {
      if (
        !currentSession ||
        !activeItem ||
        activeItem.isLocked ||
        activeItem.isSubmitted ||
        currentSession.status !== 'inProgress'
      ) {
        return;
      }
      setStruckByItem((prev) => {
        const list = prev[activeItem.itemOrdinal] ?? [];
        const nextList = list.includes(optionOrdinal)
          ? list.filter((ord) => ord !== optionOrdinal)
          : [...list, optionOrdinal];
        return {
          ...prev,
          [activeItem.itemOrdinal]: nextList,
        };
      });
    },
    [currentSession, activeItem],
  );

  const handleTogglePreviewOptionStrike = useCallback(
    (optionOrdinal: number) => {
      if (previewChecked) {
        return;
      }
      setPreviewStruck((prev) =>
        prev.includes(optionOrdinal)
          ? prev.filter((ord) => ord !== optionOrdinal)
          : [...prev, optionOrdinal],
      );
    },
    [previewChecked],
  );

  // Splitter pointer drag (35%..65%)
  const handleSplitterPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const host = splitHostRef.current;
    if (!host) {
      return;
    }
    event.preventDefault();
    splitterCleanupRef.current?.();
    setIsDraggingSplitter(true);
    const rect = host.getBoundingClientRect();
    const width = Math.max(1, rect.width);

    const onMove = (ev: PointerEvent) => {
      const rawPct = ((ev.clientX - rect.left) / width) * 100;
      const nextPct = splitSwapped ? 100 - rawPct : rawPct;
      setSplitPct(Math.round(Math.max(35, Math.min(65, nextPct))));
    };
    const cleanup = () => {
      setIsDraggingSplitter(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', cleanup);
      window.removeEventListener('pointercancel', cleanup);
      if (splitterCleanupRef.current === cleanup) {
        splitterCleanupRef.current = null;
      }
    };
    splitterCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', cleanup);
    window.addEventListener('pointercancel', cleanup);
  };

  // Global IME-safe keyboard shortcuts
  useEffect(() => {
    const onCompositionStart = () => {
      composingRef.current = true;
    };
    const onCompositionEnd = () => {
      composingRef.current = false;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || viewMode === 'setup') {
        return;
      }

      const activeEl = document.activeElement;
      if (
        document.querySelector('dialog[open]') !== null ||
        activeEl?.closest?.('dialog[open]') != null
      ) {
        return;
      }

      if (isSplitToggleShortcut(event, activeEl, composingRef.current)) {
        if (!isStrictExam && isDesktop) {
          event.preventDefault();
          handleToggleSplitPane();
        }
        return;
      }

      if (isAltChordShortcut(event, 's', activeEl, composingRef.current)) {
        if (!isStrictExam && isDesktop && splitOpen) {
          event.preventDefault();
          setSplitSwapped((prev) => !prev);
        }
        return;
      }

      if (shouldIgnoreGlobalShortcut(event, activeEl, composingRef.current)) {
        return;
      }

      // 1-4: either select option OR 1-tap FSRS override when revealed
      for (const digit of ['1', '2', '3', '4'] as const) {
        if (isSingleKeyShortcut(event, digit, activeEl, composingRef.current)) {
          const num = Number.parseInt(digit, 10);
          if (viewMode === 'session' && currentSession && activeItem) {
            const reveal =
              (currentSession.mode === 'tutor' && activeItem.isSubmitted) ||
              (currentSession.mode === 'exam' && currentSession.status === 'submitted');
            if (
              !activeItem.isLocked &&
              !activeItem.isSubmitted &&
              currentSession.status === 'inProgress'
            ) {
              const opt = activeItem.options[num - 1];
              if (opt) {
                event.preventDefault();
                handlePickSessionOption(opt.ordinal);
              }
            } else if (reveal && !isStrictExam && activeItem.srs?.lastLogId) {
              event.preventDefault();
              void handleOverrideSrsRating(num as SrsRatingCode);
            }
          } else if (viewMode === 'quickPreview' && previewDetail && !previewChecked) {
            const opt = previewDetail.options[num - 1];
            if (opt) {
              event.preventDefault();
              setPreviewPickedOrdinal(opt.ordinal);
            }
          }
          return;
        }
      }

      if (isSingleKeyShortcut(event, 'h', activeEl, composingRef.current)) {
        if (isStrictExam) {
          return;
        }
        const phrases =
          viewMode === 'session'
            ? activeItem && !activeItem.isLocked
              ? activeItem.keyInfoPhrases
              : []
            : [];
        if (phrases.length > 0) {
          event.preventDefault();
          setShowClues((prev) => !prev);
        }
        return;
      }

      if (isSingleKeyShortcut(event, 'c', activeEl, composingRef.current)) {
        if (!isStrictExam) {
          event.preventDefault();
          handleOpenInlineClozeFromQuestion();
        }
        return;
      }

      if (isSingleKeyShortcut(event, 'Enter', activeEl, composingRef.current)) {
        // Allow native Enter activation on focused non-option buttons
        if (
          activeEl &&
          activeEl.tagName?.toUpperCase() === 'BUTTON' &&
          !activeEl.classList.contains('option-btn')
        ) {
          return;
        }
        if (
          viewMode === 'session' &&
          currentSession?.mode === 'tutor' &&
          currentSession.status === 'inProgress' &&
          activeItem &&
          !activeItem.isLocked &&
          !activeItem.isSubmitted &&
          selectedOptionOrdinal !== null
        ) {
          event.preventDefault();
          void handleSubmitTutorItem();
        } else if (viewMode === 'quickPreview' && previewDetail && !previewChecked) {
          event.preventDefault();
          handleCheckPreview();
        }
      }
    };

    window.addEventListener('compositionstart', onCompositionStart, true);
    window.addEventListener('compositionend', onCompositionEnd, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('compositionstart', onCompositionStart, true);
      window.removeEventListener('compositionend', onCompositionEnd, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    viewMode,
    isStrictExam,
    isDesktop,
    splitOpen,
    currentSession,
    activeItem,
    selectedOptionOrdinal,
    previewDetail,
    previewChecked,
    handleToggleSplitPane,
    handlePickSessionOption,
    handleOverrideSrsRating,
    handleOpenInlineClozeFromQuestion,
    handleSubmitTutorItem,
    handleCheckPreview,
  ]);

  const hasCluesAvailable = useMemo(() => {
    if (isStrictExam || viewMode !== 'session' || !activeItem || activeItem.isLocked) {
      return false;
    }
    return activeItem.keyInfoPhrases.length > 0;
  }, [isStrictExam, viewMode, activeItem]);

  if (viewMode === 'setup') {
    return (
      <StudySetupPanel
        catalog={catalog}
        sessions={recentSessions}
        isLoading={isLoadingSetup || isCreatingSession}
        isSubmitting={isCreatingSession}
        errorMessage={setupError}
        initialPreset={initialLaunchPreset}
        onStartSession={(input) => void handleStartSession(input)}
        onResumeOrOpenSession={(sess) => void handleResumeOrOpenSession(sess)}
        onOpenQuickPreview={() => setViewMode('quickPreview')}
        onRefresh={() => void loadSetupData()}
        onOpenSettings={onOpenSettings}
      />
    );
  }

  // Determine whether answers/explanations are revealed in the active view
  const revealSessionAnswers =
    viewMode === 'session' &&
    currentSession !== null &&
    activeItem !== null &&
    !activeItem.isLocked &&
    ((currentSession.mode === 'tutor' && activeItem.isSubmitted) ||
      (currentSession.mode === 'exam' && currentSession.status === 'submitted'));

  const activePreviewIdx = previewQuestions.findIndex(
    (q) => q.questionId === activePreviewQuestionId,
  );
  const isPreviewRevealed = viewMode === 'quickPreview' && previewDetail !== null && previewChecked;
  const isRevealed = revealSessionAnswers || isPreviewRevealed;

  const showDesktopSplit = isDesktop && !isStrictExam && splitOpen;
  const isSideBySideSplit = showDesktopSplit && isWideSplit;
  const deskLeftPct = isSideBySideSplit ? splitPct : 100;
  const splitRightPct = isSideBySideSplit ? 100 - deskLeftPct : 100;

  const renderExplanationContent = (params: {
    verdict: {
      isUnanswered: boolean | null;
      isCorrect: boolean | null;
      selectedLetter: string | null;
      correctLetter: string | null;
    } | null;
    attendingTip: string | null;
    keyLearningPoint: string | null;
    keyLearningTermSpans: readonly MatchedTermSpan[];
    keyInfoPhrases: readonly string[];
    showCluesFlag: boolean;
    options: readonly {
      ordinal: number;
      optionLabel?: string | null;
      optionText: string;
      isCorrect: boolean | null;
      rationale: string | null;
    }[];
    pickedOrdinal: number | null;
    referenceSource: string | null;
    allowSidePopButton: boolean;
  }) => {
    const {
      verdict,
      attendingTip,
      keyLearningPoint,
      keyLearningTermSpans,
      keyInfoPhrases,
      showCluesFlag,
      options,
      pickedOrdinal,
      referenceSource,
      allowSidePopButton,
    } = params;

    const splitPoint = keyLearningPoint
      ? splitDiscrepancyNote(keyLearningPoint, keyLearningTermSpans)
      : null;
    const citationSources = referenceSource ? splitCitationSources(referenceSource) : [];

    return (
      <div className="explain-pane">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {verdict ? (
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{
                  backgroundColor: verdict.isCorrect ? 'var(--ok)' : 'var(--danger)',
                }}
                aria-hidden="true"
              />
              <span
                className="text-sm font-semibold"
                style={{
                  color: verdict.isCorrect ? 'var(--ok)' : 'var(--danger)',
                }}
              >
                {verdict.isUnanswered
                  ? 'Chưa trả lời'
                  : verdict.isCorrect
                    ? 'Đáp án đúng'
                    : 'Đáp án chưa chính xác'}
              </span>
              {!verdict.isCorrect && verdict.correctLetter && (
                <span className="font-mono text-xs" style={{ color: 'var(--text-muted)' }}>
                  {verdict.selectedLetter
                    ? `Bạn chọn ${verdict.selectedLetter} · Đúng: ${verdict.correctLetter}`
                    : `Đáp án đúng: ${verdict.correctLetter}`}
                </span>
              )}
            </div>
          ) : (
            <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Giải thích câu hỏi
            </span>
          )}

          {allowSidePopButton && (
            <button
              type="button"
              onClick={() => {
                setRightTab('explanation');
                setSplitOpen(true);
              }}
              className="ghost-btn md:h-7"
            >
              <Columns2 size={13} aria-hidden="true" />
              <span>Mở ở cột phải</span>
            </button>
          )}
        </div>

        {attendingTip && (
          <div className="explain-takeaway">
            <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              Điểm lâm sàng cốt lõi
            </span>
            <div className="reading-copy text-xs leading-5" style={{ color: 'var(--text-primary)' }}>
              {attendingTip}
            </div>
          </div>
        )}

        {splitPoint && (
          <div className="flex flex-col gap-2.5">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Giải thích chi tiết
            </span>
            {splitPoint.mainText && (
              <p className="reading-copy m-0 text-sm leading-6" style={{ color: 'var(--text-primary)' }}>
                <ClinicalText
                  text={splitPoint.mainText}
                  keyInfoPhrases={keyInfoPhrases}
                  showClues={showCluesFlag}
                  termSpans={splitPoint.mainSpans}
                  selectedTerm={selectedTerm}
                  onSelectTerm={(term) => void handleSelectTerm(term)}
                />
              </p>
            )}
            {splitPoint.discrepancyText && (
              <div className="explain-discrepancy">
                <span className="font-semibold" style={{ color: 'var(--warn)' }}>
                  Lệch nguồn:{' '}
                </span>
                <ClinicalText
                  text={splitPoint.discrepancyText}
                  keyInfoPhrases={keyInfoPhrases}
                  showClues={showCluesFlag}
                  termSpans={splitPoint.discrepancySpans}
                  selectedTerm={selectedTerm}
                  onSelectTerm={(term) => void handleSelectTerm(term)}
                />
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Phân tích các phương án
          </span>
          <div className="flex flex-col gap-2">
            {options.map((opt, idx) => {
              const letter = formatOptionLetter(opt, idx);
              const isPicked = pickedOrdinal === opt.ordinal;
              const isRight = opt.isCorrect === true;
              const cardCls = isRight
                ? 'is-correct'
                : isPicked
                  ? 'is-picked-wrong'
                  : '';
              return (
                <div key={opt.ordinal} className={`rationale-card ${cardCls}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="option-badge">{letter}</span>
                      <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                        {opt.optionText}
                      </span>
                    </div>
                    <span
                      className="shrink-0 font-mono text-[11px] font-medium"
                      style={{
                        color: isRight
                          ? 'var(--ok)'
                          : isPicked
                            ? 'var(--danger)'
                            : 'var(--text-muted)',
                      }}
                    >
                      {isRight ? 'Đáp án đúng' : isPicked ? 'Bạn chọn · Sai' : 'Sai'}
                    </span>
                  </div>
                  {opt.rationale && (
                    <p
                      className="m-0 pl-[38px] text-xs leading-5"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {opt.rationale}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {(citationSources.length > 0 || citationStatus) && (
          <div className="flex flex-col gap-1.5 pt-1">
            {citationSources.length > 1 && (
              <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
                Nguồn tham khảo ({citationSources.length})
              </span>
            )}
            {citationSources.map((src, idx) => {
              const isRowResolving = resolvingCitationSource === src;
              return (
                <button
                  key={`${idx}:${src}`}
                  type="button"
                  data-testid="workbench-citation-btn"
                  disabled={isResolvingCitation}
                  onClick={() => void handleResolveCitation(src)}
                  className="citation-card-btn disabled:opacity-50"
                >
                  <BookOpen size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 break-words">
                    {isRowResolving ? 'Đang định vị PDF...' : src}
                  </span>
                </button>
              );
            })}
            {citationStatus && (
              <p className="m-0 text-xs" style={{ color: 'var(--warn)' }}>
                {citationStatus}
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderDesktopSplitRightPane = () => {
    if (!showDesktopSplit) {
      return null;
    }
    const effectiveRightTab =
      rightTab === 'explanation' && !isRevealed ? 'pdf' : rightTab;
    return (
      <>
        {isSideBySideSplit && (
          <div
            className={`splitter ${isDraggingSplitter ? 'is-dragging' : ''}`}
            style={{ order: 2 }}
            role="separator"
            aria-orientation="vertical"
            aria-label="Điều chỉnh tỷ lệ chia đôi"
            aria-valuenow={splitPct}
            aria-valuemin={35}
            aria-valuemax={65}
            onPointerDown={handleSplitterPointerDown}
          />
        )}
        <aside
          className="split-pane"
          style={{
            width: `${splitRightPct}%`,
            order: splitSwapped ? 1 : 3,
          }}
          aria-label="Khung giải thích, sách PDF và thuật ngữ"
        >
          <div className="split-head">
            <div className="flex min-w-0 items-center gap-1.5">
              {isRevealed && (
                <button
                  type="button"
                  aria-pressed={effectiveRightTab === 'explanation'}
                  onClick={() => setRightTab('explanation')}
                  className={`ghost-btn md:h-7 ${effectiveRightTab === 'explanation' ? 'is-active' : ''}`}
                >
                  <span>Giải thích</span>
                </button>
              )}
              <button
                type="button"
                aria-pressed={effectiveRightTab === 'pdf'}
                onClick={() => setRightTab('pdf')}
                className={`ghost-btn md:h-7 ${effectiveRightTab === 'pdf' ? 'is-active' : ''}`}
              >
                <BookOpen size={13} aria-hidden="true" />
                <span className="tabular-nums truncate">
                  {evidenceTarget
                    ? `${evidenceTarget.bookTitle ?? 'Sách PDF'} · tr. ${evidenceTarget.pageIndex + 1}`
                    : 'Sách PDF'}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={effectiveRightTab === 'inspector'}
                onClick={() => setRightTab('inspector')}
                className={`ghost-btn md:h-7 ${effectiveRightTab === 'inspector' ? 'is-active' : ''}`}
              >
                <span className="truncate">
                  {selectedTerm ? `Thuật ngữ · ${selectedTerm}` : 'Thuật ngữ'}
                </span>
              </button>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {isSideBySideSplit && (
                <button
                  type="button"
                  onClick={() => setSplitSwapped((prev) => !prev)}
                  aria-label="Đổi bên"
                  title="Đổi bên (Alt+S)"
                  className="ghost-btn md:h-7 md:px-2"
                >
                  <ArrowLeftRight size={13} aria-hidden="true" />
                </button>
              )}
              {effectiveRightTab === 'pdf' && evidenceTarget && onJumpToLibrary && (
                <button
                  type="button"
                  onClick={() =>
                    handleJumpToLibraryCleanly(
                      evidenceTarget.bookId,
                      evidenceTarget.pageIndex,
                      evidenceTarget.highlightId,
                    )
                  }
                  className="ghost-btn md:h-7"
                  title="Mở toàn màn hình trong Thư viện PDF"
                >
                  <ExternalLink size={13} aria-hidden="true" />
                  <span>Thư viện</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCloseSplitPane}
                aria-label="Đóng khung bên cạnh"
                className="ghost-btn md:h-7 md:px-2"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="split-body">
            {effectiveRightTab === 'explanation' && isRevealed ? (
              viewMode === 'session' && activeItem ? (
                renderExplanationContent({
                  verdict: {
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
                  },
                  attendingTip: activeItem.attendingTip,
                  keyLearningPoint: activeItem.keyLearningPoint,
                  keyLearningTermSpans: activeItem.keyLearningTermSpans,
                  keyInfoPhrases: activeItem.keyInfoPhrases,
                  showCluesFlag: showClues,
                  options: activeItem.options,
                  pickedOrdinal: selectedOptionOrdinal,
                  referenceSource: activeItem.referenceSource,
                  allowSidePopButton: false,
                })
              ) : previewDetail ? (
                renderExplanationContent({
                  verdict: null,
                  attendingTip: previewDetail.attendingTip,
                  keyLearningPoint: previewDetail.keyLearningPoint,
                  keyLearningTermSpans: previewDetail.keyLearningTermSpans,
                  keyInfoPhrases: [],
                  showCluesFlag: false,
                  options: previewDetail.options,
                  pickedOrdinal: previewPickedOrdinal,
                  referenceSource: previewDetail.referenceSource,
                  allowSidePopButton: false,
                })
              ) : null
            ) : effectiveRightTab === 'inspector' ? (
              selectedTerm ? (
                <TermInspectorCard
                  term={selectedTerm}
                  items={termEvidence}
                  isLoading={isLoadingTerm}
                  errorMessage={termError}
                  onOpenEvidence={(bookId, pageIndex, highlightId) =>
                    openEvidence(bookId, pageIndex, highlightId)
                  }
                  onOpenInLibrary={onJumpToLibrary ? handleJumpToLibraryCleanly : undefined}
                  onCreateFlashcardFromTerm={handleCreateFlashcardFromTerm}
                  onClose={handleCloseSplitPane}
                />
              ) : (
                <div
                  className="rounded-lg border border-dashed p-4 text-xs"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
                >
                  Bấm vào thuật ngữ gạch chân trong đề bài hoặc giải thích để tra cứu dẫn chứng từ highlight và thẻ ghi nhớ của bạn.
                </div>
              )
            ) : evidenceTarget ? (
              evidenceBookError ? (
                <div
                  className="rounded-lg border p-3 text-xs"
                  style={{
                    borderColor: 'var(--danger)',
                    backgroundColor: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                >
                  {evidenceBookError}
                </div>
              ) : isLoadingEvidenceBook || !resolvedDesktopBook ? (
                <div
                  className="flex h-64 items-center justify-center rounded-lg border border-dashed text-xs"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
                >
                  Đang mở sách giáo khoa PDF...
                </div>
              ) : (
                <div className="h-full min-h-[420px]">
                  <PdfReaderPane
                    book={resolvedDesktopBook}
                    compact={true}
                    jumpToPage={evidenceTarget.pageIndex}
                    jumpSeq={evidenceTarget.seq}
                    activeHighlightId={evidenceTarget.highlightId ?? null}
                    onCreateClozeFromHighlight={handleCreateClozeFromPdfHighlight}
                    onError={(msg) => setSessionError(msg)}
                  />
                </div>
              )
            ) : (
              <div
                className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-4 text-xs"
                style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
              >
                {books.length === 0 ? (
                  <>
                    <span>
                      Chưa có sách PDF trong tủ sách. Hãy nhập sách PDF (Miller&apos;s, Morgan &amp; Mikhail, MGH, Oxford...) trong Thư viện để đọc song song tại đây.
                    </span>
                    {onOpenLibrary && (
                      <button
                        type="button"
                        onClick={() => {
                          setSplitOpen(false);
                          onOpenLibrary();
                        }}
                        className="secondary-btn md:h-8 md:min-h-8"
                      >
                        <BookOpen size={13} aria-hidden="true" />
                        <span>Mở Thư viện nhập PDF</span>
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <span>Chọn nhanh sách PDF trong tủ sách để mở song song:</span>
                    <div className="flex flex-wrap gap-2">
                      {books.slice(0, 6).map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => openEvidence(b.id, 0, null, b.title)}
                          className="secondary-btn md:h-8 md:min-h-8"
                        >
                          <BookOpen size={13} aria-hidden="true" />
                          <span className="truncate max-w-[220px]">{b.title}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {inlineClozeSeed && (
            <InlineClozeDrawer
              seed={inlineClozeSeed}
              compact={true}
              onClose={() => setInlineClozeSeed(null)}
            />
          )}
        </aside>
      </>
    );
  };

  const renderSvgMediaList = (
    mediaList: readonly {
      ordinal: number;
      assetSha256: string;
      width: number;
      height: number;
      caption: string;
    }[],
    externalId: string,
  ) => {
    if (mediaList.length === 0) {
      return null;
    }
    return (
      <div className="flex flex-col gap-3">
        {mediaList.map((media) => {
          const built = safeBuildSvgUrl(media.assetSha256);
          return (
            <figure
              key={`${media.ordinal}:${media.assetSha256}`}
              className="m-0 flex flex-col gap-2 rounded-xl border p-3"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--bg-card)',
              }}
            >
              {built.url ? (
                <img
                  src={built.url}
                  alt={media.caption || `Hình minh họa ${externalId}`}
                  width={media.width}
                  height={media.height}
                  className="mx-auto h-auto max-w-full rounded-lg border"
                  style={{ borderColor: 'var(--border)' }}
                />
              ) : (
                <div
                  className="rounded-lg border p-3 text-xs"
                  style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
                >
                  {built.error}
                </div>
              )}
              {media.caption && (
                <figcaption className="text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                  {media.caption}
                </figcaption>
              )}
            </figure>
          );
        })}
      </div>
    );
  };

  const renderFsrsSection = () => {
    if (isStrictExam || !activeItem?.srs) {
      return null;
    }
    const srs = activeItem.srs;
    const activeRating = srs.currentRating ?? srs.advisedRating;
    const activeCode = ratingToCode(activeRating);

    const previews: readonly RatingIntervalPreview[] =
      srs.intervalPreviews.length === 4
        ? srs.intervalPreviews
        : [1, 2, 3, 4].map((r) => ({
            rating: r,
            scheduledDays: 0,
            dueEpochMs: 0,
            labelVi: `${r}`,
          }));

    return (
      <div
        className="fsrs-row fsrs-row--dock"
        role="group"
        aria-label="Đánh giá FSRS-5 sau câu hỏi"
        title={describeAdvisedReason(srs.advisedReasonCode)}
      >
        <span className="hidden text-xs font-medium lg:inline" style={{ color: 'var(--text-muted)' }}>
          FSRS-5{srs.ratingSource === 'userOverride' ? ' · Đã chỉnh' : ''}:
        </span>
        {previews.map((preview) => {
          const code = Math.min(4, Math.max(1, Math.trunc(preview.rating))) as SrsRatingCode;
          const ratingKey = codeToRating(code);
          const isSelected = code === activeCode;
          return (
            <button
              key={code}
              type="button"
              disabled={isOverridingSrs || !srs.lastLogId}
              aria-pressed={isSelected}
              onClick={() => void handleOverrideSrsRating(code)}
              className={`rate-btn ${isSelected ? 'is-advised' : ''}`}
            >
              <span className="whitespace-nowrap font-medium">
                {code} · {RATING_LABELS_VI[ratingKey]}
              </span>
              <span
                className="font-mono tabular-nums whitespace-nowrap text-[11px]"
                style={{ color: isSelected ? 'var(--text-secondary)' : 'var(--text-muted)' }}
              >
                {preview.labelVi}
              </span>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Compact Single-Row Subbar */}
      <div className="workbench-subbar">
        <div className="flex min-w-0 items-center gap-2">
          {!isStrictExam && (
            <button
              type="button"
              onClick={() => {
                handleCloseSplitPane();
                setMobileSheetOpen(false);
                if (viewMode === 'quickPreview') {
                  onSelectQuestionId?.(null);
                }
                setViewMode('setup');
                void loadSetupData();
              }}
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
                onClick={() => setNavRailOpen((prev) => !prev)}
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
                    const nextId = previewQuestions[activePreviewIdx - 1].questionId;
                    setActivePreviewQuestionId(nextId);
                    onSelectQuestionId?.(nextId);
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
                    const nextId = previewQuestions[activePreviewIdx + 1].questionId;
                    setActivePreviewQuestionId(nextId);
                    onSelectQuestionId?.(nextId);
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
                    ? `Tutor · Hoàn thành (${Math.round(currentSession.scorePercent ?? 0)}%)`
                    : `Tutor · ${currentSession.answeredCount}/${currentSession.totalItems}`}
                </span>
              )}
            </span>
          </div>
        )}

        {/* Right Controls (honoring Strict Exam Isolation) */}
        <div className="flex shrink-0 items-center gap-1.5">
          {hasCluesAvailable && (
            <button
              type="button"
              aria-pressed={showClues}
              onClick={() => setShowClues((prev) => !prev)}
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
              onClick={handleToggleSplitPane}
              className={`ghost-btn min-h-12 md:h-8 md:min-h-8 ${splitOpen ? 'is-active' : ''}`}
              title="Chia đôi / Sách PDF (Ctrl+\)"
            >
              <Columns2 size={14} aria-hidden="true" />
              <span>Chia đôi</span>
            </button>
          )}

          {!isStrictExam && !isDesktop && books.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const targetBook =
                  (activeLibraryBookIdRef.current
                    ? books.find((b) => b.id === activeLibraryBookIdRef.current)
                    : null) ?? books[0];
                openEvidence(targetBook.id, 0, null, targetBook.title);
              }}
              className="ghost-btn min-h-12"
            >
              <BookOpen size={14} aria-hidden="true" />
              <span>PDF</span>
            </button>
          )}

          {!isStrictExam && (
            <button
              type="button"
              onClick={handleOpenInlineClozeFromQuestion}
              className="ghost-btn min-h-12 md:h-8 md:min-h-8"
              title="Tạo thẻ Cloze (C)"
            >
              <Layers size={14} aria-hidden="true" />
              <span>Tạo Cloze</span>
            </button>
          )}

          {viewMode === 'session' && currentSession && activeItem && !activeItem.isLocked && (
            <>
              {currentSession.mode === 'tutor' &&
                (currentSession.status === 'inProgress' || currentSession.status === 'paused') && (
                  <button
                    type="button"
                    disabled={isSessionBusy}
                    onClick={() => void handlePauseOrResumeTutor()}
                    className="ghost-btn min-h-12 md:h-8 md:min-h-8"
                  >
                    {currentSession.status === 'paused' ? (
                      <>
                        <Play size={14} aria-hidden="true" />
                        <span>Tiếp tục</span>
                      </>
                    ) : (
                      <>
                        <Pause size={14} aria-hidden="true" />
                        <span>Tạm dừng</span>
                      </>
                    )}
                  </button>
                )}

              {currentSession.status === 'inProgress' && (
                <button
                  type="button"
                  disabled={isSessionBusy}
                  onClick={() => void handleFinishSession(false)}
                  className="secondary-btn min-h-12 md:h-8 md:min-h-8"
                >
                  <span>{currentSession.mode === 'exam' ? 'Nộp bài thi' : 'Kết thúc'}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Main Body: Collapsible Question Navigator Rail + 2-Pane Split Workspace */}
      <div className="workbench-body">
        {viewMode === 'session' && sessionState && navRailOpen && (
          <nav className="q-nav-rail" aria-label="Danh sách câu hỏi">
            {sessionState.navItems.map((nav) => {
              const isCurrent = nav.itemOrdinal === activeItem?.itemOrdinal;
              const statusClass = nav.isLocked
                ? 'is-locked'
                : nav.isCorrect === true
                  ? 'is-correct'
                  : nav.isCorrect === false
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
                  onClick={() => handleJumpSessionOrdinal(nav.itemOrdinal)}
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
            style={{
              width: `${deskLeftPct}%`,
              order: showDesktopSplit && splitSwapped ? 3 : 1,
            }}
            aria-label="Bàn lâm sàng QBank"
          >
            <div className="desk-content">
              {sessionError && (
                <div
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

              {viewMode === 'session' && currentSession && activeItem ? (
                currentSession.status === 'paused' ? (
                  <div
                    className="flex max-w-[56ch] flex-col items-start gap-3 rounded-xl border p-6"
                    style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
                  >
                    <h2 className="m-0 text-base font-semibold">Phiên Tutor đang tạm dừng</h2>
                    <p className="m-0 text-xs" style={{ color: 'var(--text-secondary)' }}>
                      Đồng hồ tập trung đang tạm nghỉ. Bấm Tiếp tục để làm tiếp câu #{activeItem.itemOrdinal}.
                    </p>
                    <button
                      type="button"
                      disabled={isSessionBusy}
                      onClick={() => void handlePauseOrResumeTutor()}
                      className="primary-btn min-h-12 md:min-h-9"
                    >
                      <Play size={14} aria-hidden="true" />
                      <span>Tiếp tục phiên Tutor</span>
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
                      onClick={() =>
                        handleJumpSessionOrdinal(
                          activeItem.caseContext?.previousStepItemOrdinal ??
                            Math.max(1, activeItem.itemOrdinal - 1),
                        )
                      }
                      className="primary-btn min-h-12 md:min-h-9"
                    >
                      <ArrowLeft size={14} aria-hidden="true" />
                      <span>Quay lại bước trước</span>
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
                        <div className="flex items-center justify-between gap-2 text-xs font-medium">
                          <span style={{ color: 'var(--accent)' }}>
                            Ca lâm sàng {activeItem.caseContext.caseExternalId} · Bước{' '}
                            {activeItem.caseContext.stepOrdinal}/{activeItem.caseContext.totalSteps}
                          </span>
                          {currentSession.mode === 'exam' &&
                            currentSession.status === 'inProgress' &&
                            activeItem.isSubmitted && (
                              <span className="keycap">Đã khóa bước</span>
                            )}
                        </div>
                        <p className="reading-copy m-0 text-xs" style={{ color: 'var(--text-secondary)' }}>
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
                        onSelectTerm={(term) => void handleSelectTerm(term)}
                      />
                    </p>

                    {renderSvgMediaList(activeItem.media, activeItem.externalId)}

                    <div className="option-list" role="list" aria-label="Các lựa chọn trả lời">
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
                              onClick={() => handlePickSessionOption(opt.ordinal)}
                              onContextMenu={(ev) => {
                                if (lockChoiceEdits) {
                                  return;
                                }
                                ev.preventDefault();
                                handleToggleSessionOptionStrike(opt.ordinal);
                              }}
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
                    </div>

                    {revealSessionAnswers && !(showDesktopSplit && isSideBySideSplit) && (
                      <div className="explanation-box">
                        {renderExplanationContent({
                          verdict: {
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
                          },
                          attendingTip: activeItem.attendingTip,
                          keyLearningPoint: activeItem.keyLearningPoint,
                          keyLearningTermSpans: activeItem.keyLearningTermSpans,
                          keyInfoPhrases: activeItem.keyInfoPhrases,
                          showCluesFlag: showClues,
                          options: activeItem.options,
                          pickedOrdinal: selectedOptionOrdinal,
                          referenceSource: activeItem.referenceSource,
                          allowSidePopButton: isDesktop && isWideSplit,
                        })}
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
                        onSelectTerm={(term) => void handleSelectTerm(term)}
                      />
                    </p>

                    {renderSvgMediaList(previewDetail.media, previewDetail.externalId)}

                    <div className="option-list" role="list" aria-label="Các lựa chọn trả lời">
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
                              onClick={() => {
                                setPreviewPickedOrdinal(opt.ordinal);
                                setPreviewStruck((prev) => prev.filter((o) => o !== opt.ordinal));
                              }}
                              onContextMenu={(ev) => {
                                if (previewChecked) {
                                  return;
                                }
                                ev.preventDefault();
                                handleTogglePreviewOptionStrike(opt.ordinal);
                              }}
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
                    </div>

                    {previewChecked && !(showDesktopSplit && isSideBySideSplit) && (
                      <div className="explanation-box">
                        {renderExplanationContent({
                          verdict: null,
                          attendingTip: previewDetail.attendingTip,
                          keyLearningPoint: previewDetail.keyLearningPoint,
                          keyLearningTermSpans: previewDetail.keyLearningTermSpans,
                          keyInfoPhrases: [],
                          showCluesFlag: false,
                          options: previewDetail.options,
                          pickedOrdinal: previewPickedOrdinal,
                          referenceSource: previewDetail.referenceSource,
                          allowSidePopButton: isDesktop && isWideSplit,
                        })}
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

              {!isStrictExam && inlineClozeSeed && !showDesktopSplit && (
                <div className="overflow-hidden rounded-xl border" style={{ borderColor: 'var(--border)' }}>
                  <InlineClozeDrawer
                    seed={inlineClozeSeed}
                    compact={!isDesktop}
                    onClose={() => setInlineClozeSeed(null)}
                  />
                </div>
              )}
            </div>
          </section>

          {renderDesktopSplitRightPane()}
        </div>
      </div>

      {/* Contextual Bottom Action Bar */}
      {(viewMode === 'session' && currentSession && activeItem && currentSession.status !== 'paused') ||
      (viewMode === 'quickPreview' && previewDetail) ? (
        <footer className={`workbench-action-bar${isStrictExam ? ' is-strict-exam' : ''}`}>
          {viewMode === 'session' && currentSession && activeItem ? (
            revealSessionAnswers ? (
              <>
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  {renderFsrsSection()}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={activeItem.itemOrdinal <= 1 || isSessionBusy}
                    onClick={() => handleJumpSessionOrdinal(activeItem.itemOrdinal - 1)}
                    className="ghost-btn min-h-12 disabled:opacity-40 md:h-9 md:min-h-9"
                  >
                    <ChevronLeft size={14} aria-hidden="true" />
                    <span>Trước</span>
                  </button>
                  {activeItem.itemOrdinal < currentSession.totalItems ? (
                    <button
                      type="button"
                      disabled={isSessionBusy}
                      onClick={() => handleJumpSessionOrdinal(activeItem.itemOrdinal + 1)}
                      className="primary-btn min-h-12 md:min-h-9"
                    >
                      <span>Câu tiếp theo</span>
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        handleCloseSplitPane();
                        setViewMode('setup');
                        void loadSetupData();
                      }}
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
                        onClick={handleToggleFlag}
                        className={`ghost-btn min-h-12 md:h-9 md:min-h-9 ${activeItem.isFlagged ? 'is-active' : ''}`}
                      >
                        <Flag size={14} aria-hidden="true" />
                        <span>{activeItem.isFlagged ? 'Đã gắn cờ' : 'Gắn cờ'}</span>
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
                    onClick={() => handleJumpSessionOrdinal(activeItem.itemOrdinal - 1)}
                    className="ghost-btn min-h-12 disabled:opacity-40 md:h-9 md:min-h-9"
                  >
                    <ChevronLeft size={14} aria-hidden="true" />
                    <span>Trước</span>
                  </button>

                  {currentSession.mode === 'tutor' &&
                    currentSession.status === 'inProgress' &&
                    !activeItem.isLocked &&
                    !activeItem.isSubmitted && (
                      <button
                        type="button"
                        disabled={selectedOptionOrdinal === null || isSessionBusy}
                        onClick={() => void handleSubmitTutorItem()}
                        className="primary-btn min-h-12 disabled:opacity-50 md:min-h-9"
                      >
                        Nộp đáp án (Enter)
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
                        onClick={() => void handleLockExamCaseStep()}
                        className="primary-btn min-h-12 disabled:opacity-50 md:min-h-9"
                      >
                        Khóa bước & sang bước tiếp
                      </button>
                    )}

                  {activeItem.itemOrdinal < currentSession.totalItems && (
                    <button
                      type="button"
                      disabled={isSessionBusy}
                      onClick={() => handleJumpSessionOrdinal(activeItem.itemOrdinal + 1)}
                      className="secondary-btn min-h-12 md:min-h-9"
                    >
                      <span>Câu tiếp theo</span>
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
                    onClick={handleCheckPreview}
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
                      const nextId = previewQuestions[activePreviewIdx + 1].questionId;
                      setActivePreviewQuestionId(nextId);
                      onSelectQuestionId?.(nextId);
                    }
                  }}
                  className="secondary-btn min-h-12 disabled:opacity-40 md:min-h-9"
                >
                  <span>Câu tiếp theo</span>
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              </div>
            </>
          )}
        </footer>
      ) : null}

      {/* Mobile Bottom Term Popover (< 768px, locked in Strict Exam) */}
      {!isDesktop && !isStrictExam && selectedTerm !== null && !mobileSheetOpen && (
        <div
          data-testid="mobile-term-popover"
          role="region"
          aria-label="Chi tiết thuật ngữ cá nhân"
          className="fixed inset-x-3 md:hidden"
          style={{
            bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))',
            zIndex: 35,
            boxShadow: 'var(--shadow-float)',
          }}
        >
          <TermInspectorCard
            term={selectedTerm}
            items={termEvidence}
            isLoading={isLoadingTerm}
            errorMessage={termError}
            compact={true}
            onOpenEvidence={(bookId, pageIndex, highlightId) =>
              openEvidence(bookId, pageIndex, highlightId)
            }
            onCreateFlashcardFromTerm={handleCreateFlashcardFromTerm}
            onClose={() => setSelectedTerm(null)}
          />
        </div>
      )}

      {/* Mobile 72% Bottom Evidence Sheet (< 768px, locked in Strict Exam) */}
      {!isDesktop && !isStrictExam && (
        <MobileEvidenceSheet
          isOpen={mobileSheetOpen}
          target={evidenceTarget}
          books={books}
          activeLibraryBookId={activeLibraryBookId}
          onClose={() => setMobileSheetOpen(false)}
          onOpenInLibrary={onJumpToLibrary ? handleJumpToLibraryCleanly : undefined}
        />
      )}
    </div>
  );
}
