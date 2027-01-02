import './workbenchControls.css';
import { ArrowLeft, X } from 'lucide-react';
import { desktopHost, useLargeTextZoom, usePaneWidth, useViewportWidth } from '../../lib/layout';
import { useScreenChange } from '../../lib/screenPause';
import { useBackLayer } from '../../lib/backStack';
import { requestLeave, SectionDrafts, useConfirm, useSectionDraft, useSectionDrafts } from '../../components/ConfirmDialog';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ashApi,
  type FlashcardRecord,
  type LibraryBook,
  type SrsRatingCode,
  type StudyCreateSessionInput,
  type StudySessionItemDetailDto,
  type StudySessionItemNavDto,
  type StudySessionStateDto,
} from '../../lib/tauriApi';
import { getStoreGeneration, isStoreGenerationCurrent, runStoreWrite } from '../../lib/storeGeneration';
import { formatActionErrorVi } from '../../lib/restoreErrors';
import { buildInlineClozeSeed } from '../flashcards/clozeSeedBuilder';
import { type InlineClozeDraft, InlineClozeDrawer } from '../flashcards/InlineClozeDrawer';
import { MobileEvidenceSheet } from '../knowledge/MobileEvidenceSheet';
import type { HighlightDraftStore } from '../library/PdfAnnotationSidebar';
import { TermInspectorCard } from '../knowledge/TermInspectorCard';
import { findMatchingDrugForTerm } from '../resources/handbook/drugMatcher';
import { StudySetupPanel } from './StudySetupPanel';
import { ExamResults } from './ExamResults';
import { ExamReviewActions, ExamReviewBar } from './ExamReview';
import { reviewGroups, type ReviewFilter } from './examStatistics';
import { WorkbenchActionBar } from './WorkbenchActionBar';
import { WorkbenchQuestionPane } from './WorkbenchQuestionPane';
import { WorkbenchSplitRightPane } from './WorkbenchSplitRightPane';
import { WorkbenchSubbar } from './WorkbenchSubbar';
import { useWorkbenchEvidence } from './useWorkbenchEvidence';
import { useWorkbenchKeyboard } from './useWorkbenchKeyboard';
import { useWorkbenchPreview } from './useWorkbenchPreview';
import { useWorkbenchSession } from './useWorkbenchSession';
import {
  type WorkbenchViewMode,
  codeToRating,
  MIN_SPLIT,
  splitLayout,
  ratingToCode,
  splitCitationSources,
} from './workbenchHelpers';

export { codeToRating, ratingToCode, splitCitationSources };

export interface WorkbenchLaunchPreset extends Partial<StudyCreateSessionInput> {
  autoStart?: boolean;
  seq?: number;
}

export type WorkbenchReturnContext =
  | { kind: 'session'; sessionId: string; itemOrdinal: number; externalId?: string | null }
  | { kind: 'preview'; questionId: number; externalId?: string | null };

export interface ActiveTutorSession {
  sessionId: string;
  itemOrdinal: number;
  isPractice: boolean;
}

export interface WorkbenchViewProps {
  qbankRevision?: number | null;
  selectedQuestionId?: number | null;
  initialPreviewChecked?: boolean;
  onSelectQuestionId?: (questionId: number | null) => void;
  initialSessionId?: string | null;
  initialSessionOrdinal?: number | null;
  initialSessionSeq?: number;
  initialLaunchPreset?: WorkbenchLaunchPreset | null;
  onJumpToLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null, returnContext?: WorkbenchReturnContext) => void;
  onOpenFlashcard?: (flashcardId: string) => void;
  onOpenLibrary?: () => void;
  onOpenResource?: (itemId: string) => void;
  onOpenSettings?: () => void;
  activeLibraryBookId?: string | null;
  onSessionModeChange?: (active: boolean) => void;
  onActiveSessionTitleChange?: (title: string | null) => void;
  onSessionOpeningChange?: (opening: boolean) => void;
  onFocusedModeChange?: (isFocusedExam: boolean) => void;
  onReturnContextChange?: (context: WorkbenchReturnContext | null, previewChecked?: boolean) => void;
  onActiveTutorSessionChange?: (session: ActiveTutorSession | null) => void;
  onDataChanged?: () => void;
  onAutoStartShortfall?: (actualCount: number) => void;
  onAutoStartEmpty?: () => void;
  returnLibraryContext?: { bookId: string; bookTitle: string; pageIndex: number } | null;
  onReturnToLibrary?: () => void;
  onDismissReturnToLibrary?: () => void;
}

export function WorkbenchView({
  qbankRevision = 0,
  selectedQuestionId = null,
  initialPreviewChecked = false,
  onSelectQuestionId,
  initialSessionId = null,
  initialSessionOrdinal = null,
  initialSessionSeq = 0,
  initialLaunchPreset = null,
  onJumpToLibrary,
  onOpenFlashcard,
  onOpenLibrary,
  onOpenResource,
  onOpenSettings,
  activeLibraryBookId = null,
  onFocusedModeChange,
  onSessionModeChange,
  onActiveSessionTitleChange,
  onSessionOpeningChange,
  onReturnContextChange,
  onActiveTutorSessionChange,
  onDataChanged,
  onAutoStartShortfall,
  onAutoStartEmpty,
  returnLibraryContext = null,
  onReturnToLibrary,
  onDismissReturnToLibrary,
}: WorkbenchViewProps) {
  const unmountedRef = useRef(false);
  const splitHostRef = useRef<HTMLDivElement | null>(null);
  const activeLibraryBookIdRef = useRef<string | null>(activeLibraryBookId);
  activeLibraryBookIdRef.current = activeLibraryBookId;
  const onSelectQuestionIdRef = useRef(onSelectQuestionId);
  onSelectQuestionIdRef.current = onSelectQuestionId;

  const onBeforeSessionOpenRef = useRef<() => void>(() => {});
  const onSessionStateAppliedRef = useRef<(next: StudySessionStateDto) => void>(() => {});
  const onAbandonResetEvidenceRef = useRef<() => void>(() => {});
  const onResetPreviewEvidenceRef = useRef<() => void>(() => {});

  const windowWidth = useViewportWidth();
  const largeTextZoom = useLargeTextZoom();
  const hostDesktop = desktopHost();
  const narrow = windowWidth < 768;
  const [viewMode, setViewMode] = useState<WorkbenchViewMode>(() =>
    initialSessionId ? 'session' : selectedQuestionId != null ? 'quickPreview' : 'setup',
  );
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [navRailOpen, setNavRailOpen] = useState<boolean>(hostDesktop);
  const [review, setReview] = useState<{ id: string; filter: ReviewFilter } | null>(null);
  const [resultsFilterState, setResultsFilterState] = useState<{
    id: string;
    filter: ReviewFilter;
  } | null>(null);
  const [missedCardsRefreshSeq, setMissedCardsRefreshSeq] = useState(0);
  const pendingReview = useRef<{ id: string; ordinal: number; filter: ReviewFilter } | null>(null);

  useEffect(() => {
    pendingReview.current =
      initialSessionId && initialSessionOrdinal != null
        ? { id: initialSessionId, ordinal: initialSessionOrdinal, filter: 'all' }
        : null;
  }, [initialSessionId, initialSessionOrdinal, initialSessionSeq]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const isStrictExamRef = useRef(false);

  const session = useWorkbenchSession({
    qbankRevision,
    unmountedRef,
    viewMode,
    initialSessionId,
    initialSessionOrdinal,
    initialSessionSeq,
    initialLaunchPreset,
    isStrictExam: isStrictExamRef.current,
    onSelectQuestionIdRef,
    onBooksLoaded: setBooks,
    onSessionViewEntered: () => setViewMode('session'),
    onSetupViewAbandon: () => {
      onAbandonResetEvidenceRef.current();
      onActiveTutorSessionChange?.(null);
      setViewMode('setup');
    },
    onBeforeSessionOpen: () => onBeforeSessionOpenRef.current(),
    onSessionStateApplied: (next) => onSessionStateAppliedRef.current(next),
    onDataChanged,
    onAutoStartShortfall,
    onAutoStartEmpty,
  });

  const submittedExam =
    viewMode === 'session' &&
    session.sessionState?.session.mode === 'exam' &&
    session.sessionState.session.status === 'submitted'
      ? session.sessionState
      : null;
  const filter = submittedExam && review?.id === submittedExam.session.id ? review.filter : null;
  const resultsFilter: ReviewFilter =
    submittedExam && resultsFilterState?.id === submittedExam.session.id
      ? resultsFilterState.filter
      : 'all';
  const showResults = !!submittedExam && !filter;
  const groups = useMemo(() => reviewGroups(submittedExam?.navItems ?? []), [submittedExam?.navItems]);
  useEffect(() => {
    if (!session.isSessionBusy && session.sessionError) pendingReview.current = null;
  }, [session.isSessionBusy, session.sessionError]);
  const measured = usePaneWidth(
    splitHostRef,
    !showResults &&
      viewMode !== 'setup' &&
      !(viewMode === 'session' && initialSessionId != null && !session.currentSession),
  );
  const hostWidth = measured || windowWidth;
  const isWideSplit = hostWidth >= MIN_SPLIT;
  const supportsSplit = hostDesktop || isWideSplit;

  const isStrictExam =
    viewMode === 'session' &&
    ((session.currentSession?.mode === 'exam' && session.currentSession.status === 'inProgress') ||
      (initialSessionId != null && !session.currentSession));
  isStrictExamRef.current = isStrictExam;

  const preview = useWorkbenchPreview({
    viewMode,
    selectedQuestionId,
    isStrictExam,
    unmountedRef,
    onSelectQuestionIdRef,
    onEnterQuickPreview: () => setViewMode('quickPreview'),
    onResetEvidenceForPreview: () => onResetPreviewEvidenceRef.current(),
  });

  const currentReturnContext = useMemo<WorkbenchReturnContext | null>(() => {
    if (isStrictExam || showResults) return null;
    if (viewMode === 'session' && session.currentSession && session.activeItem) {
      return {
        kind: 'session',
        sessionId: session.currentSession.id,
        itemOrdinal: session.activeItem.itemOrdinal,
        externalId: session.activeItem.externalId,
      };
    }
    if (viewMode === 'quickPreview') {
      if (preview.previewDetail) {
        return {
          kind: 'preview',
          questionId: preview.previewDetail.questionId,
          externalId: preview.previewDetail.externalId,
        };
      }
      if (preview.activePreviewQuestionId != null) {
        const summary = preview.previewQuestions.find(
          (q) => q.questionId === preview.activePreviewQuestionId,
        );
        return {
          kind: 'preview',
          questionId: preview.activePreviewQuestionId,
          externalId: summary?.externalId ?? null,
        };
      }
    }
    return null;
  }, [
    isStrictExam,
    showResults,
    viewMode,
    session.currentSession,
    session.activeItem,
    preview.previewDetail,
    preview.activePreviewQuestionId,
    preview.previewQuestions,
  ]);

  useEffect(() => {
    onReturnContextChange?.(
      currentReturnContext,
      viewMode === 'quickPreview' ? preview.previewChecked : false,
    );
  }, [currentReturnContext, viewMode, preview.previewChecked, onReturnContextChange]);

  useEffect(() => {
    return () => {
      onReturnContextChange?.(null, false);
    };
  }, [onReturnContextChange]);

  // Báo phiên Gia sư đang mở (cả bền vững lẫn luyện nháp RAM) để App nhớ trong phiên React;
  // cố ý không xóa lúc unmount để quay lại Bàn học từ thanh điều hướng mở đúng phiên đó.
  useEffect(() => {
    if (viewMode === 'session') {
      if (!session.currentSession) {
        if (session.sessionError) {
          onActiveTutorSessionChange?.(null);
        }
        return;
      }
      if (
        session.currentSession.mode === 'tutor' &&
        (session.currentSession.status === 'inProgress' ||
          session.currentSession.status === 'paused') &&
        session.activeItem
      ) {
        onActiveTutorSessionChange?.({
          sessionId: session.currentSession.id,
          itemOrdinal: session.activeItem.itemOrdinal,
          isPractice: session.currentSession.id.startsWith('practice:'),
        });
        return;
      }
      onActiveTutorSessionChange?.(null);
      return;
    }
    onActiveTutorSessionChange?.(null);
  }, [
    viewMode,
    session.currentSession?.id,
    session.currentSession?.mode,
    session.currentSession?.status,
    session.activeItem?.itemOrdinal,
    session.sessionError,
    onActiveTutorSessionChange,
  ]);

  const handleJumpToLibraryWithContext = useCallback(
    (bookId: string, pageIndex: number, highlightId?: string | null) => {
      if (!onJumpToLibrary) return;
      if (currentReturnContext) {
        onJumpToLibrary(bookId, pageIndex, highlightId ?? null, currentReturnContext);
      } else {
        onJumpToLibrary(bookId, pageIndex, highlightId ?? null);
      }
    },
    [onJumpToLibrary, currentReturnContext],
  );

  // Nháp trong khung PDF mất khi khung đọc đóng hoặc đổi sách; nháp thẻ Cloze thì không.
  const readerDrafts = useSectionDrafts();
  const { checkDrafts, leaveDrafts } = readerDrafts;
  // Đổi bố cục dựng lại khung đọc: nháp chuyển sang khung mới. Người dùng tự rời khung thì bỏ.
  const draftStore: HighlightDraftStore = useRef(null);
  const leaveReader = useCallback((next: () => void) => leaveDrafts(() => {
    draftStore.current = null;
    next();
  }), [leaveDrafts]);
  const clozeDraftRef = useRef<InlineClozeDraft>(null);
  const confirmLeave = useConfirm();
  const leaveBlockedRef = useRef(false);
  leaveBlockedRef.current = isStrictExam || session.isSessionBusy || session.isCreatingSession;
  const appLockedRef = useRef(false);
  // Ghi chú lề và thẻ đang tạo được hỏi chung một lần. Đang lưu thì trả null, không cho rời.
  const unsavedDrafts = useCallback(() => {
    const note = checkDrafts();
    const card = clozeDraftRef.current?.state ?? 'clean';
    if (note === 'busy' || card === 'busy') return null;
    return [note === 'dirty' && 'ghi chú', card === 'dirty' && 'thẻ'].filter(Boolean).join(' và ');
  }, [checkDrafts]);
  const dropDrafts = useCallback(() => {
    draftStore.current = null;
    // Gỡ khung tạo thẻ trước, để nó không hỏi lại nháp vừa bỏ.
    if (clozeDraftRef.current?.state === 'dirty') flushSync(() => clozeDraftRef.current?.discard());
  }, []);
  const askLeave = useCallback((next: () => void, blocked = leaveBlockedRef) => {
    const unsaved = unsavedDrafts();
    if (unsaved === null) return;
    if (!unsaved) return next();
    // Nơi đến chưa nhận chuyển màn thì chưa hỏi và chưa bỏ gì.
    if (blocked.current) return;
    void confirmLeave({
      title: 'Bỏ thay đổi chưa lưu?',
      message: `Nếu bỏ, bạn sẽ mất ${unsaved} chưa lưu.`,
      accept: 'Bỏ thay đổi',
      cancel: 'Ở lại',
    }).then((ok) => {
      if (ok && !unmountedRef.current && !blocked.current && !isStrictExamRef.current) next();
    });
  }, [confirmLeave, unsavedDrafts]);
  const leaveSplit = useCallback((next: () => void, blocked?: typeof leaveBlockedRef) => askLeave(() => {
    dropDrafts();
    requestLeave(next);
  }, blocked), [askLeave, dropDrafts]);
  // App hỏi nháp của mục rồi phát resource-leave ngay trong một lượt. Có cả hai nháp thì để
  // Bàn học hỏi thay, nếu không App và khung tạo thẻ mỗi nơi hỏi một hộp.
  const sectionLeaveRef = useRef(false);
  useSectionDraft(useCallback(() => {
    const note = checkDrafts();
    const card = clozeDraftRef.current?.state ?? 'clean';
    if (note === 'busy' || card === 'busy') return 'busy';
    if (note !== 'dirty' || card !== 'dirty') return note;
    sectionLeaveRef.current = true;
    queueMicrotask(() => { sectionLeaveRef.current = false; });
    return 'clean';
  }, [checkDrafts]));
  useEffect(() => {
    const leave = (event: Event) => {
      if (!sectionLeaveRef.current) return;
      sectionLeaveRef.current = false;
      event.preventDefault();
      event.stopImmediatePropagation();
      leaveSplit((event as CustomEvent<() => void>).detail, appLockedRef);
    };
    window.addEventListener('resource-leave', leave, true);
    return () => window.removeEventListener('resource-leave', leave, true);
  }, [leaveSplit]);
  // Đóng khung sách trên điện thoại chỉ mất ghi chú. Thẻ đang tạo chuyển xuống dưới câu hỏi.
  const leaveSheet = useCallback((close: () => void) => {
    if (clozeDraftRef.current?.state !== 'busy') leaveReader(close);
  }, [leaveReader]);
  const sheetDrafts = useMemo(
    () => ({ checks: readerDrafts.checks, leaveSection: leaveSplit }),
    [readerDrafts.checks, leaveSplit],
  );

  const evidence = useWorkbenchEvidence({
    unmountedRef,
    splitHostRef,
    activeLibraryBookIdRef,
    books,
    isDesktop: supportsSplit,
    isWideSplit,
    isStrictExam,
    viewMode,
    currentSession: session.currentSession,
    activeItem: showResults ? null : session.activeItem,
    previewDetail: preview.previewDetail,
    previewChecked: preview.previewChecked,
    leaveReader,
    leaveSplit,
    onJumpToLibrary: onJumpToLibrary ? handleJumpToLibraryWithContext : undefined,
    onOpenResource,
    onDataChanged,
  });

  onBeforeSessionOpenRef.current = () => {
    pendingReview.current = null;
    setReview(null);
    draftStore.current = null;
    evidence.resetBeforeSessionOpen();
  };
  onSessionStateAppliedRef.current = (next) => {
    isStrictExamRef.current = next.session.mode === 'exam' && next.session.status === 'inProgress';
    const target = pendingReview.current;
    pendingReview.current = null;
    // Bước còn khóa đóng khung sách, ghi chú dở đi theo khung.
    if (next.activeItem.isLocked) draftStore.current = null;
    if (next.session.mode === 'exam' && next.session.status === 'submitted') {
      if (target?.id === next.session.id && target.ordinal === next.activeItem.itemOrdinal) {
        setReview({ id: target.id, filter: target.filter });
        setNavRailOpen(true);
      } else if (review?.id !== next.session.id) {
        evidence.resetBeforeSessionOpen();
        return;
      }
    } else setReview(null);
    evidence.syncAfterSessionStateApplied(next);
  };
  onAbandonResetEvidenceRef.current = () => {
    draftStore.current = null;
    evidence.setSplitOpen(false);
    evidence.setRightTab('pdf');
  };
  onResetPreviewEvidenceRef.current = evidence.resetForPreviewDetail;

  const { resetForStrictExam } = evidence;
  const { setShowClues } = session;
  const opening =
    session.isCreatingSession ||
    (session.isSessionBusy && session.currentSession?.status === 'paused');
  appLockedRef.current = isStrictExam || opening;
  useLayoutEffect(() => {
    onSessionOpeningChange?.(opening);
    onFocusedModeChange?.(isStrictExam);
    return () => {
      onSessionOpeningChange?.(false);
      onFocusedModeChange?.(false);
    };
  }, [opening, isStrictExam, onSessionOpeningChange, onFocusedModeChange]);

  useEffect(() => {
    if (isStrictExam) {
      resetForStrictExam();
      setShowClues(false);
    }
  }, [isStrictExam, resetForStrictExam, setShowClues]);

  const { setSplitSwapped } = evidence;
  const { setPreviewPickedOrdinal } = preview;
  const {
    handleToggleSplitPane,
    handleOpenTermInspector,
    handleOpenInlineClozeFromQuestion,
    handleCloseSplitPane,
    handleInlineCardSaved,
    openEvidence,
  } = evidence;
  const handleInlineCardSavedWithRefresh = useCallback(
    (card: FlashcardRecord) => {
      handleInlineCardSaved(card);
      setMissedCardsRefreshSeq((seq) => seq + 1);
    },
    [handleInlineCardSaved],
  );
  const {
    handlePickSessionOption,
    handleOverrideSrsRating,
    handleSubmitTutorItem,
    handleJumpSessionOrdinal,
    handleToggleFlag,
    handleLockExamCaseStep,
    handlePauseOrResumeTutor,
    handleFinishSession,
    handleToggleSessionOptionStrike,
    invalidateSessionWork,
    loadSetupData,
    setSessionError,
  } = session;

  useEffect(() => {
    onSessionModeChange?.(
      viewMode === 'quickPreview' || (viewMode === 'session' && session.currentSession !== null),
    );
    return () => onSessionModeChange?.(false);
  }, [viewMode, session.currentSession?.id, onSessionModeChange]);

  const activeSessionTitle =
    viewMode === 'session' &&
    !showResults &&
    session.currentSession !== null &&
    (session.currentSession.status === 'inProgress' || session.currentSession.status === 'paused')
      ? session.currentSession.title
      : null;

  useEffect(() => {
    onActiveSessionTitleChange?.(activeSessionTitle);
    return () => onActiveSessionTitleChange?.(null);
  }, [activeSessionTitle, onActiveSessionTitleChange]);

  const contextKey =
    viewMode +
    ':' +
    (viewMode === 'session'
      ? session.currentSession?.id + ':' + session.activeItem?.itemOrdinal
      : preview.activePreviewQuestionId);
  const changeScreen = useScreenChange(contextKey);
  const { handleCheckPreview } = preview;
  const checkPreview = useCallback(
    () => changeScreen(handleCheckPreview),
    [changeScreen, handleCheckPreview],
  );
  const { setInlineClozeSeed } = evidence;
  useEffect(() => {
    setInlineClozeSeed(null);
  }, [contextKey, setInlineClozeSeed]);

  const autoCheckedPreviewIdRef = useRef<number | null>(null);
  useEffect(() => {
    if (!initialPreviewChecked || viewMode !== 'quickPreview' || selectedQuestionId == null) {
      autoCheckedPreviewIdRef.current = null;
      return;
    }
    if (
      preview.previewDetail?.questionId === selectedQuestionId &&
      !preview.previewChecked &&
      autoCheckedPreviewIdRef.current !== selectedQuestionId
    ) {
      autoCheckedPreviewIdRef.current = selectedQuestionId;
      preview.handleCheckPreview();
    }
  }, [
    initialPreviewChecked,
    viewMode,
    selectedQuestionId,
    preview.previewDetail,
    preview.previewChecked,
    preview.handleCheckPreview,
  ]);

  const [loadingClozeOrdinal, setLoadingClozeOrdinal] = useState<number | null>(null);
  const submittedClozeSeqRef = useRef(0);
  const activeSessionIdRef = useRef<string | null>(null);
  activeSessionIdRef.current =
    viewMode === 'session' ? (session.currentSession?.id ?? null) : null;

  useEffect(() => {
    submittedClozeSeqRef.current++;
    setLoadingClozeOrdinal(null);
  }, [viewMode, session.currentSession?.id, showResults]);

  useEffect(() => {
    return () => {
      submittedClozeSeqRef.current++;
    };
  }, []);

  const handleCreateClozeForSubmittedItem = useCallback(
    (item: StudySessionItemNavDto) => {
      if (isStrictExam || !session.currentSession || session.isSessionBusy) {
        return;
      }
      const gen = getStoreGeneration();
      requestLeave(() => {
        if (!isStoreGenerationCurrent(gen)) return;
        const targetSession = session.currentSession;
        if (!targetSession || isStrictExam) return;
        const targetSessionId = targetSession.id;

        const openFromDetail = (detail: StudySessionItemDetailDto) => {
          evidence.setInlineClozeSeed(
            buildInlineClozeSeed({
              questionId: detail.questionId,
              externalId: detail.externalId,
              stem: detail.stem,
              attendingTip: detail.attendingTip,
              keyLearningPoint: detail.keyLearningPoint,
              options: detail.options,
              revealed: true,
            }),
          );
        };

        if (
          session.activeItem &&
          session.activeItem.itemOrdinal === item.itemOrdinal &&
          activeSessionIdRef.current === targetSessionId
        ) {
          openFromDetail(session.activeItem);
          return;
        }

        const seq = ++submittedClozeSeqRef.current;
        const isStillCurrent = () =>
          !unmountedRef.current &&
          submittedClozeSeqRef.current === seq &&
          activeSessionIdRef.current === targetSessionId &&
          isStoreGenerationCurrent(gen);
        setLoadingClozeOrdinal(item.itemOrdinal);
        setSessionError(null);
        const fetchItem = targetSessionId.startsWith('practice:')
          ? ashApi
              .practiceApply(targetSessionId, { type: 'openItem', itemOrdinal: item.itemOrdinal })
              .then((res) =>
                isStillCurrent()
                  ? { executed: true as const, value: res?.state.activeItem ?? null }
                  : { executed: false as const },
              )
          : runStoreWrite(
              gen,
              () => ashApi.studyGetSessionState(targetSessionId, item.itemOrdinal).then((dto) => dto.activeItem),
              isStillCurrent,
            );

        void fetchItem
          .then((res) => {
            if (!res.executed || !isStillCurrent()) {
              return;
            }
            if (!res.value) {
              setSessionError(`Không tìm thấy nội dung câu #${item.itemOrdinal} trong phiên đã nộp.`);
              return;
            }
            openFromDetail(res.value);
          })
          .catch((err) => {
            if (isStillCurrent()) {
              setSessionError(formatActionErrorVi(err, 'Chưa mở được câu hỏi để tạo thẻ. Hãy thử lại.'));
            }
          })
          .finally(() => {
            if (!unmountedRef.current && submittedClozeSeqRef.current === seq) {
              setLoadingClozeOrdinal(null);
            }
          });
      });
    },
    [
      isStrictExam,
      session.currentSession,
      session.isSessionBusy,
      session.activeItem,
      evidence.setInlineClozeSeed,
      setSessionError,
      unmountedRef,
    ],
  );

  useEffect(() => {
    if (!showResults && session.currentSession?.status === 'submitted') {
      const verdict = splitHostRef.current?.querySelector<HTMLElement>('[data-testid="study-verdict"]');
      if (verdict && document.activeElement === verdict) {
        return;
      }
      document.querySelector<HTMLElement>('.workbench-subbar [role="heading"]')?.focus({ preventScroll: true });
    }
  }, [session.currentSession?.status, showResults]);

  const openCard = (cardType: 'cloze' | 'basic') => {
    if (
      !session.isSessionBusy &&
      !(viewMode === 'session' && session.activeItem?.isLocked) &&
      !(
        viewMode === 'quickPreview' &&
        preview.activePreviewQuestionId !== preview.previewDetail?.questionId
      )
    ) {
      requestLeave(() => handleOpenInlineClozeFromQuestion(cardType));
    }
  };
  const openCloze = () => openCard('cloze');
  const openBasicCard = () => openCard('basic');
  const toggleSplit = () => {
    if (viewMode === 'session' && session.activeItem?.isLocked) return;
    leaveReader(handleToggleSplitPane);
  };
  const jump = (ordinal: number) => {
    // Bước tình huống còn khóa thì khung đôi đóng lại.
    const locked = session.sessionState?.navItems.some((item) => item.itemOrdinal === ordinal && item.isLocked);
    (locked ? askLeave : requestLeave)(() => handleJumpSessionOrdinal(ordinal));
  };
  const openReview = (nextFilter: ReviewFilter, ordinal: number) =>
    requestLeave(() => {
      if (!submittedExam || session.isSessionBusy) return;
      const id = submittedExam.session.id;
      if (ordinal !== submittedExam.activeItem.itemOrdinal) {
        pendingReview.current = { id, filter: nextFilter, ordinal };
        handleJumpSessionOrdinal(ordinal);
        return;
      }
      setSessionError(null);
      setReview({ id, filter: nextFilter });
      setNavRailOpen(true);
      if (showResults) {
        evidence.setInlineClozeSeed(null);
        evidence.syncAfterSessionStateApplied(submittedExam);
      }
    });
  // Kết thúc giữ nguyên câu đang mở, nên ghi chú và thẻ nháp vẫn còn: chỉ chờ lưu xong, không hỏi bỏ.
  const finishSession = () => {
    if (unsavedDrafts() !== null) void handleFinishSession(false);
  };
  const backToResults = () =>
    leaveSplit(() => {
      if (session.isSessionBusy) return;
      pendingReview.current = null;
      handleCloseSplitPane();
      evidence.setMobileSheetOpen(false);
      evidence.setInlineClozeSeed(null);
      evidence.setSelectedTerm(null);
      setReview(null);
    });
  const selectPreview = (id: number) =>
    requestLeave(() => changeScreen(() => {
      preview.setActivePreviewQuestionId(id);
      onSelectQuestionId?.(id);
    }));
  const showSetup = () => {
    invalidateSessionWork();
    setReview(null);
    setResultsFilterState(null);
    pendingReview.current = null;
    handleCloseSplitPane();
    evidence.setMobileSheetOpen(false);
    if (viewMode === 'quickPreview') onSelectQuestionId?.(null);
    onActiveTutorSessionChange?.(null);
    setViewMode('setup');
    void loadSetupData();
  };
  const setup = () => leaveSplit(showSetup);

  const confirmBack = useConfirm();
  const requestSetup = () => {
    if (isStrictExam || session.isSessionBusy || session.isCreatingSession) return;
    const current = session.currentSession;
    if (
      viewMode !== 'session' ||
      current?.mode !== 'tutor' ||
      (current.status !== 'inProgress' && current.status !== 'paused')
    )
      return setup();
    const hasProgress =
      current.answeredCount > 0 ||
      current.currentItemOrdinal > 1 ||
      session.selectedOptionOrdinal !== null ||
      session.sessionState?.navItems.some((item) => item.isSubmitted || item.hasDraft || item.isFlagged);
    const unsaved = unsavedDrafts();
    if (unsaved === null) return;
    if (!hasProgress && !unsaved) return setup();
    // Một hộp cho cả việc rời phiên lẫn các nháp chưa lưu.
    void confirmBack({
      title: 'Rời phiên Gia sư?',
      message: (unsaved ? `Bạn sẽ mất ${unsaved} chưa lưu. ` : '') + 'Bạn có thể mở lại phiên từ Bàn học.',
      accept: unsaved ? 'Bỏ nháp và rời' : 'Về thiết lập',
      cancel: 'Ở lại',
      variant: unsaved ? 'danger' : 'primary',
    }).then((ok) => {
      if (
        !ok ||
        activeSessionIdRef.current !== current.id ||
        unmountedRef.current ||
        isStrictExamRef.current ||
        leaveBlockedRef.current
      )
        return;
      dropDrafts();
      requestLeave(showSetup);
    });
  };

  const [examNotice, setExamNotice] = useState(false);
  useEffect(() => {
    setExamNotice(false);
  }, [contextKey, isStrictExam]);
  useBackLayer(viewMode !== 'setup' || session.isCreatingSession, () => {
    const missed = splitHostRef.current?.querySelector<HTMLDetailsElement>(
      '.submitted-summary-details[open]',
    );
    if (missed) {
      missed.open = false;
      missed.querySelector('summary')?.focus();
    } else if (isStrictExam) {
      setExamNotice(true);
    } else if (filter) backToResults();
    else requestSetup();
    return 'handled';
  });
  useBackLayer(isStrictExam && examNotice, () => {
    setExamNotice(false);
    return 'handled';
  });
  useBackLayer(!hostDesktop && viewMode === 'session' && !showResults && !!filter && navRailOpen, () => {
    setNavRailOpen(false);
    return 'handled';
  });
  useBackLayer(!isStrictExam && !supportsSplit && !!evidence.selectedTerm && !evidence.mobileSheetOpen, () => {
    evidence.setSelectedTerm(null);
    return 'handled';
  });

  useWorkbenchKeyboard({
    viewMode: showResults ? 'setup' : viewMode,
    isStrictExam,
    isDesktop: supportsSplit,
    splitOpen: evidence.splitOpen,
    currentSession: session.currentSession,
    activeItem: session.activeItem,
    selectedOptionOrdinal: session.selectedOptionOrdinal,
    previewDetail: preview.previewDetail,
    previewChecked: preview.previewChecked,
    onToggleSplitPane: toggleSplit,
    onToggleSplitSwapped: useCallback(() => setSplitSwapped((prev) => !prev), [setSplitSwapped]),
    onPickSessionOption: handlePickSessionOption,
    onPickPreviewOption: useCallback(
      (ord: number) => setPreviewPickedOrdinal(ord),
      [setPreviewPickedOrdinal],
    ),
    onOverrideSrsRating: useCallback(
      (code: SrsRatingCode) => {
        void handleOverrideSrsRating(code);
      },
      [handleOverrideSrsRating],
    ),
    onToggleClues: useCallback(() => setShowClues((prev) => !prev), [setShowClues]),
    onOpenInlineClozeFromQuestion: openCloze,
    onSubmitTutorItem: useCallback(() => {
      void handleSubmitTutorItem();
    }, [handleSubmitTutorItem]),
    onCheckPreview: checkPreview,
  });

  const hasCluesAvailable = useMemo(() => {
    if (isStrictExam || viewMode !== 'session' || !session.activeItem || session.activeItem.isLocked) {
      return false;
    }
    return session.activeItem.keyInfoPhrases.length > 0;
  }, [isStrictExam, viewMode, session.activeItem]);

  if (viewMode === 'session' && initialSessionId && !session.currentSession) {
    return (
      <div className="p-6" role="status">
        {session.sessionError ? (
          <>
            <p>{session.sessionError}</p>
            <button
              type="button"
              className="ash-btn min-h-touch"
              data-variant="secondary"
              onClick={() => void session.loadSessionById(initialSessionId, initialSessionOrdinal, true)}
            >
              Thử mở lại phiên
            </button>
          </>
        ) : (
          'Đang mở phiên học…'
        )}
      </div>
    );
  }

  if (viewMode === 'setup') {
    return (
      <StudySetupPanel
        catalog={session.catalog}
        practice={session.practice}
        sessions={session.recentSessions}
        isLoading={session.isLoadingSetup || session.isCreatingSession}
        isSubmitting={session.isCreatingSession}
        errorMessage={session.setupError}
        onClearError={() => session.setSetupError(null)}
        initialPreset={initialLaunchPreset}
        onStartSession={(input, practiceOnly) => void session.handleStartSession(input, practiceOnly)}
        onResumeOrOpenSession={(sess) => void session.handleResumeOrOpenSession(sess)}
        onOpenQuickPreview={() => setViewMode('quickPreview')}
        onRefresh={() => void loadSetupData()}
        onOpenSettings={onOpenSettings}
      />
    );
  }

  const revealSessionAnswers =
    !isStrictExam &&
    viewMode === 'session' &&
    session.currentSession !== null &&
    session.activeItem !== null &&
    !session.activeItem.isLocked &&
    (session.currentSession.status === 'submitted' ||
      (session.currentSession.mode === 'tutor' && session.activeItem.isSubmitted));

  const activePreviewIdx = preview.previewQuestions.findIndex(
    (q) => q.questionId === preview.activePreviewQuestionId,
  );
  const showDesktopSplit =
    supportsSplit &&
    !isStrictExam &&
    evidence.splitOpen &&
    !(viewMode === 'session' && session.activeItem?.isLocked);
  const isSideBySideSplit = showDesktopSplit && isWideSplit;
  const layout = splitLayout(hostWidth, evidence.splitPct);
  const openMobilePdf = () => {
    const book = books.find((b) => b.id === activeLibraryBookIdRef.current) ?? books[0];
    if (book) openEvidence(book.id, 0, null, book.title);
  };
  const reviewProps =
    submittedExam && filter
      ? {
          state: submittedExam,
          groups,
          filter,
          busy: session.isSessionBusy,
          onResults: backToResults,
        }
      : null;

  const fallbackTerm: string | null = isStrictExam
    ? null
    : viewMode === 'session' && session.activeItem && !session.activeItem.isLocked
      ? (session.activeItem.stemTermSpans[0]?.canonicalTerm ??
        (revealSessionAnswers ? session.activeItem.keyLearningTermSpans[0]?.canonicalTerm : null) ??
        null)
      : viewMode === 'quickPreview' && preview.previewDetail
        ? (preview.previewDetail.stemTermSpans[0]?.canonicalTerm ??
          (preview.previewChecked ? preview.previewDetail.keyLearningTermSpans[0]?.canonicalTerm : null) ??
          null)
        : null;

  const canStrikeSession =
    viewMode === 'session' &&
    session.currentSession?.status === 'inProgress' &&
    Boolean(session.activeItem) &&
    !session.activeItem?.isLocked &&
    !session.activeItem?.isSubmitted &&
    !revealSessionAnswers;
  const canStrikePreview =
    viewMode === 'quickPreview' && Boolean(preview.previewDetail) && !preview.previewChecked;
  const canStrikeOptions = canStrikeSession || canStrikePreview;
  const strikeOptionChoices =
    viewMode === 'session'
      ? (session.activeItem?.options ?? [])
      : (preview.previewDetail?.options ?? []);
  const struckOptions =
    viewMode === 'session'
      ? (session.activeItem ? (session.struckByItem[session.activeItem.itemOrdinal] ?? []) : [])
      : preview.previewStruck;

  const practiceNotice = viewMode === 'session' &&
    session.currentSession?.id.startsWith('practice:') && (
      <div className="practice-notice">
        <span>
          {isStrictExam
            ? 'Thi thử nháp, thoát ứng dụng sẽ mất phiên.'
            : session.currentSession.id.startsWith('practice:cram:')
              ? 'Ôn cấp tốc, không cập nhật FSRS'
              : 'Luyện nháp, không đổi lịch ôn. Thoát ứng dụng sẽ mất phiên.'}
        </span>
        <button
          type="button"
          className="ash-btn min-h-touch"
          data-variant="secondary"
          disabled={session.isSessionBusy}
          onClick={() => {
            if (session.currentSession?.status === 'submitted') return askLeave(() => void handleFinishSession(true));
            const unsaved = unsavedDrafts();
            if (unsaved !== null) void handleFinishSession(true, unsaved);
          }}
        >
          {session.currentSession.status === 'submitted' ? 'Đóng kết quả' : 'Bỏ phiên nháp'}
        </button>
      </div>
    );

  if (showResults && submittedExam) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {practiceNotice}
        <ExamResults
          key={submittedExam.session.id}
          state={submittedExam}
          groups={groups}
          filter={resultsFilter}
          onFilterChange={(nextFilter) =>
            setResultsFilterState({ id: submittedExam.session.id, filter: nextFilter })
          }
          isSessionBusy={session.isSessionBusy}
          loadingClozeOrdinal={loadingClozeOrdinal}
          isStrictExam={isStrictExam}
          missedCardsRefreshSeq={missedCardsRefreshSeq}
          followupError={session.sessionError}
          onSetup={requestSetup}
          onReview={openReview}
          onCreateClozeForItem={handleCreateClozeForSubmittedItem}
          onStartCramMissed={(ids) => requestLeave(() => void session.handleStartCramMissed(ids))}
          onStartTutorMissed={(ids) => requestLeave(() => void session.handleStartTutorMissed(ids))}
        >
          {evidence.inlineClozeSeed && (
            <InlineClozeDrawer
              seed={evidence.inlineClozeSeed}
              compact={narrow}
              draftRef={clozeDraftRef}
              onClose={() => evidence.setInlineClozeSeed(null)}
              onSaved={handleInlineCardSavedWithRefresh}
            />
          )}
        </ExamResults>
      </div>
    );
  }

  const compactFsrs = largeTextZoom || (hostWidth > 0 ? hostWidth < 576 : !supportsSplit);

  return (
    <div data-study-shell="" className="flex h-full min-h-0 flex-col">
      {!isStrictExam && returnLibraryContext && onReturnToLibrary && (
        <div
          data-testid="workbench-return-to-library-bar"
          role="region"
          aria-label="Quay lại sách PDF"
          className="lib-status-bar mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-label"
        >
          <button
            type="button"
            className="ash-btn min-h-touch shrink-0 px-3 text-label"
            data-variant="secondary"
            onClick={() => requestLeave(onReturnToLibrary)}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span>
              Quay lại {returnLibraryContext.bookTitle} · Trang {(returnLibraryContext.pageIndex + 1).toLocaleString('vi-VN')}
            </span>
          </button>
          <span className="min-w-0 flex-1 truncate">Đang luyện từ trình đọc PDF</span>
          {onDismissReturnToLibrary && (
            <button
              type="button"
              data-testid="workbench-dismiss-return-library-btn"
              className="ash-btn min-h-touch min-w-12 shrink-0 p-0"
              data-variant="ghost"
              data-size="icon"
              aria-label="Ẩn thanh quay lại sách PDF"
              onClick={onDismissReturnToLibrary}
            >
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
      {isStrictExam && examNotice && (
        <div className="practice-notice" role="status">
          <span>Bạn đang thi thử. Bài chưa nộp. Hãy dùng nút Nộp bài thi khi làm xong.</span>
          <button type="button" className="ash-btn min-h-touch" data-variant="secondary" onClick={() => setExamNotice(false)}>
            Đã hiểu
          </button>
        </div>
      )}
      {practiceNotice}
      {reviewProps ? (
        <ExamReviewBar
          {...reviewProps}
          navOpen={navRailOpen}
          onToggleNav={() => setNavRailOpen((prev) => !prev)}
          compact={narrow && largeTextZoom}
          onFilter={(next) => {
            const items = groups[next];
            const target =
              items.find((item) => item.itemOrdinal === session.activeItem?.itemOrdinal) ?? items[0];
            if (target) openReview(next, target.itemOrdinal);
          }}
        >
          {hasCluesAvailable && (
            <button
              type="button"
              className="ash-btn min-h-touch"
              data-variant="ghost"
              data-size="sm"
              aria-pressed={session.showClues}
              onClick={() => setShowClues((prev) => !prev)}
            >
              Manh mối
            </button>
          )}
          {supportsSplit ? (
            <button
              type="button"
              className="ash-btn min-h-touch"
              data-variant="ghost"
              data-size="sm"
              aria-pressed={evidence.splitOpen && evidence.rightTab === 'pdf'}
              aria-label="Mở sách PDF"
              title={'Mở sách PDF (Ctrl+\\)'}
              onClick={toggleSplit}
            >
              Sách
            </button>
          ) : (
            books.length > 0 && (
              <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="sm"
                aria-label="Mở sách PDF" title="Mở sách PDF" onClick={openMobilePdf}>
                Sách
              </button>
            )
          )}
          <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="sm" disabled={session.isSessionBusy} onClick={openCloze}>
            Tạo Cloze
          </button>
        </ExamReviewBar>
      ) : (
        <WorkbenchSubbar
          viewMode={viewMode}
          isStrictExam={isStrictExam}
          isDesktop={supportsSplit}
          isSessionBusy={session.isSessionBusy}
          currentSession={session.currentSession}
          activeItem={session.activeItem}
          navItems={session.sessionState?.navItems ?? []}
          selectedOptionOrdinal={session.selectedOptionOrdinal}
          struckOptions={struckOptions}
          examRemainingMs={session.examRemainingMs}
          activePreviewIdx={activePreviewIdx}
          previewQuestions={preview.previewQuestions}
          previewDetail={preview.previewDetail}
          hasCluesAvailable={hasCluesAvailable}
          showClues={session.showClues}
          splitOpen={evidence.splitOpen}
          rightTab={evidence.rightTab}
          hasMobileBooks={books.length > 0}
          hasTermsAvailable={Boolean(evidence.selectedTerm || fallbackTerm)}
          linkedCardsCount={evidence.linkedCards.length}
          canStrikeOptions={canStrikeOptions}
          strikeOptionChoices={strikeOptionChoices}
          onBackToSetup={requestSetup}
          onJumpSessionOrdinal={jump}
          onSelectPreviewQuestion={selectPreview}
          onToggleFlag={handleToggleFlag}
          onToggleClues={() => setShowClues((prev) => !prev)}
          onToggleSplitPane={toggleSplit}
          onOpenMobilePdf={openMobilePdf}
          onOpenTermInspector={() => leaveReader(() => handleOpenTermInspector(fallbackTerm))}
          onOpenInlineClozeFromQuestion={openCloze}
          onOpenCreateBasicCard={openBasicCard}
          onToggleOptionStrike={(ord) => {
            if (viewMode === 'session') handleToggleSessionOptionStrike(ord);
            else preview.handleTogglePreviewOptionStrike(ord);
          }}
          onPauseOrResumeTutor={() => void handlePauseOrResumeTutor()}
          onFinishSession={finishSession}
        />
      )}

      <WorkbenchQuestionPane
        splitHostRef={splitHostRef}
        viewMode={viewMode}
        sessionState={session.sessionState}
        currentSession={session.currentSession}
        activeItem={session.activeItem}
        navRailOpen={navRailOpen}
        reviewItems={filter ? groups[filter] : undefined}
        isSessionBusy={session.isSessionBusy}
        isStrictExam={isStrictExam}
        isDesktop={supportsSplit}
        showDesktopSplit={showDesktopSplit}
        mobileSheetOpen={evidence.mobileSheetOpen}
        isSideBySideSplit={isSideBySideSplit}
        deskWidth={isSideBySideSplit ? layout.question : null}
        splitSwapped={evidence.splitSwapped}
        sessionError={session.sessionError}
        showClues={session.showClues}
        selectedTerm={evidence.selectedTerm}
        selectedOptionOrdinal={session.selectedOptionOrdinal}
        struckByItem={session.struckByItem}
        revealSessionAnswers={revealSessionAnswers}
        previewError={preview.previewError}
        isLoadingPreview={preview.isLoadingPreview}
        previewDetail={preview.previewDetail}
        previewPickedOrdinal={preview.previewPickedOrdinal}
        previewChecked={preview.previewChecked}
        previewStruck={preview.previewStruck}
        citationStatus={evidence.citationStatus}
        resolvingCitationSource={evidence.resolvingCitationSource}
        isResolvingCitation={evidence.isResolvingCitation}
        inlineClozeSeed={evidence.inlineClozeSeed}
        clozeDraftRef={clozeDraftRef}
        linkedCards={evidence.linkedCards}
        catalogDrugs={isStrictExam ? [] : evidence.catalogDrugs}
        selectedDrugItemId={isStrictExam ? null : evidence.selectedDrugItemId}
        loadingClozeOrdinal={loadingClozeOrdinal}
        missedCardsRefreshSeq={missedCardsRefreshSeq}
        onJumpSessionOrdinal={jump}
        onPauseOrResumeTutor={() => void handlePauseOrResumeTutor()}
        onPickSessionOption={handlePickSessionOption}
        onToggleSessionOptionStrike={handleToggleSessionOptionStrike}
        onPickPreviewOption={preview.handlePickPreviewOption}
        onTogglePreviewOptionStrike={preview.handleTogglePreviewOptionStrike}
        onSelectTerm={(term) => leaveReader(() => void evidence.handleSelectTerm(term))}
        onResolveCitation={(src) => void evidence.handleResolveCitation(src)}
        onOpenInlineDrug={
          !isStrictExam
            ? (itemId) => leaveReader(() => void evidence.handleOpenInlineDrug(itemId))
            : undefined
        }
        onOpenCreateCard={!isStrictExam ? openCloze : undefined}
        onOpenLinkedCard={!isStrictExam ? onOpenFlashcard : undefined}
        onCloseInlineCloze={() => evidence.setInlineClozeSeed(null)}
        onSavedInlineCard={handleInlineCardSavedWithRefresh}
        onCreateClozeForSubmittedItem={handleCreateClozeForSubmittedItem}
        onStartCramMissed={(ids) => askLeave(() => void session.handleStartCramMissed(ids))}
        onStartTutorMissed={(ids) => askLeave(() => void session.handleStartTutorMissed(ids))}
        splitRightPane={
          <SectionDrafts.Provider value={readerDrafts}>
          <WorkbenchSplitRightPane
            showDesktopSplit={showDesktopSplit}
            isSideBySideSplit={isSideBySideSplit}
            layout={layout}
            onResize={evidence.setSplitPct}
            splitSwapped={evidence.splitSwapped}
            isDraggingSplitter={evidence.isDraggingSplitter}
            rightTab={evidence.rightTab}
            selectedTerm={evidence.selectedTerm}
            termEvidence={evidence.termEvidence}
            isLoadingTerm={evidence.isLoadingTerm}
            termError={evidence.termError}
            matchedTermDrug={
              isStrictExam
                ? null
                : findMatchingDrugForTerm(evidence.selectedTerm, evidence.catalogDrugs)
            }
            selectedDrugItemId={isStrictExam ? null : evidence.selectedDrugItemId}
            selectedDrugDetail={isStrictExam ? null : evidence.selectedDrugDetail}
            isLoadingDrug={evidence.isLoadingDrug}
            drugError={evidence.drugError}
            evidenceTarget={evidence.evidenceTarget}
            evidenceBookError={evidence.evidenceBookError}
            isLoadingEvidenceBook={evidence.isLoadingEvidenceBook}
            resolvedDesktopBook={evidence.resolvedDesktopBook}
            books={books}
            inlineClozeSeed={evidence.inlineClozeSeed}
            clozeDraftRef={clozeDraftRef}
            draftStore={draftStore}
            hasJumpToLibrary={Boolean(onJumpToLibrary)}
            hasOpenLibrary={Boolean(onOpenLibrary)}
            hasOpenResource={Boolean(onOpenResource)}
            onSplitterPointerDown={evidence.handleSplitterPointerDown}
            onChangeRightTab={(tab) => {
              if (tab === evidence.rightTab) return;
              leaveReader(() => evidence.setRightTab(tab));
            }}
            onToggleSplitSwapped={() => setSplitSwapped((prev) => !prev)}
            onJumpToLibraryCleanly={evidence.handleJumpToLibraryCleanly}
            onOpenInlineDrug={
              !isStrictExam
                ? (itemId) => leaveReader(() => void evidence.handleOpenInlineDrug(itemId))
                : undefined
            }
            onOpenDrugInHandbook={
              !isStrictExam && onOpenResource ? evidence.handleJumpToResourceCleanly : undefined
            }
            onCloseSplitPane={() => leaveReader(handleCloseSplitPane)}
            onOpenEvidence={openEvidence}
            onCreateFlashcardFromTerm={(...args) =>
              requestLeave(() => evidence.handleCreateFlashcardFromTerm(...args))
            }
            onCreateClozeFromPdfHighlight={(target) =>
              requestLeave(() => evidence.handleCreateClozeFromPdfHighlight(target))
            }
            onEvidencePageChange={evidence.handleEvidencePageChange}
            onPdfError={(msg) => setSessionError(msg)}
            onOpenLibraryAndCloseSplit={() => onOpenLibrary?.()}
            onCloseInlineCloze={() => evidence.setInlineClozeSeed(null)}
            onSavedInlineCard={handleInlineCardSavedWithRefresh}
          />
          </SectionDrafts.Provider>
        }
      />

      {reviewProps ? (
        <ExamReviewActions
          {...reviewProps}
          compactFsrs={compactFsrs}
          onJump={jump}
          saving={session.isOverridingSrs}
          overridingSrsKey={session.overridingSrsKey}
          onRate={(code) => void handleOverrideSrsRating(code)}
        />
      ) : (
        <WorkbenchActionBar
          narrowHost={!supportsSplit || narrow ? splitHostRef : null}
          compactFsrs={compactFsrs}
          viewMode={viewMode}
          currentSession={session.currentSession}
          activeItem={session.activeItem}
          previewDetail={preview.previewDetail}
          previewChecked={preview.previewChecked}
          activePreviewIdx={activePreviewIdx}
          previewQuestions={preview.previewQuestions}
          revealSessionAnswers={revealSessionAnswers}
          isStrictExam={isStrictExam}
          isSessionBusy={session.isSessionBusy}
          isOverridingSrs={session.isOverridingSrs}
          overridingSrsKey={session.overridingSrsKey}
          selectedOptionOrdinal={session.selectedOptionOrdinal}
          onOverrideSrsRating={(code) => void handleOverrideSrsRating(code)}
          onJumpSessionOrdinal={jump}
          onReturnToSetup={requestSetup}
          onSubmitTutorItem={() => void handleSubmitTutorItem()}
          onLockExamCaseStep={() => void handleLockExamCaseStep()}
          onFinishSession={finishSession}
          onCheckPreview={checkPreview}
          onSelectPreviewQuestion={selectPreview}
        />
      )}

      {!supportsSplit && !isStrictExam && evidence.selectedTerm !== null && !evidence.mobileSheetOpen && (
        <div
          data-testid="mobile-term-popover"
          role="region"
          aria-label="Chi tiết thuật ngữ cá nhân"
          className="mobile-term-popover fixed inset-x-3"
        >
          <TermInspectorCard
            term={evidence.selectedTerm}
            items={evidence.termEvidence}
            isLoading={evidence.isLoadingTerm}
            errorMessage={evidence.termError}
            compact={true}
            matchedDrug={findMatchingDrugForTerm(evidence.selectedTerm, evidence.catalogDrugs)}
            onOpenDrug={(itemId) => void evidence.handleOpenInlineDrug(itemId)}
            onOpenEvidence={(bookId, pageIndex, highlightId) =>
              openEvidence(bookId, pageIndex, highlightId)
            }
            onCreateFlashcardFromTerm={(...args) =>
              requestLeave(() => evidence.handleCreateFlashcardFromTerm(...args))
            }
            onClose={() => evidence.setSelectedTerm(null)}
          />
        </div>
      )}

      {!supportsSplit && !isStrictExam && (
        <SectionDrafts.Provider value={sheetDrafts}>
        <MobileEvidenceSheet
          isOpen={evidence.mobileSheetOpen}
          target={evidence.evidenceTarget}
          books={books}
          activeLibraryBookId={activeLibraryBookId}
          preserveBookRef={evidence.preserveMobileBookRef}
          inlineClozeSeed={evidence.inlineClozeSeed}
          onChangeInlineClozeSeed={evidence.setInlineClozeSeed}
          onInlineCardSaved={handleInlineCardSavedWithRefresh}
          onEvidencePageChange={evidence.handleEvidencePageChange}
          draftStore={draftStore}
          clozeDraftRef={clozeDraftRef}
          onRequestClose={leaveSheet}
          onClose={() => evidence.setMobileSheetOpen(false)}
          onOpenInLibrary={onJumpToLibrary ? evidence.handleJumpToLibraryCleanly : undefined}
          drugMode={evidence.mobileSheetMode === 'drug'}
          drugDetail={evidence.selectedDrugDetail}
          isLoadingDrug={evidence.isLoadingDrug}
          drugError={evidence.drugError}
          onOpenDrugInHandbook={
            onOpenResource ? evidence.handleJumpToResourceCleanly : undefined
          }
        />
        </SectionDrafts.Provider>
      )}
    </div>
  );
}
