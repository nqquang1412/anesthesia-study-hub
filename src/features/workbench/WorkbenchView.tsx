import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  type LibraryBook,
  type SrsRatingCode,
  type StudyCreateSessionInput,
  type StudySessionStateDto,
} from '../../lib/tauriApi';
import { MobileEvidenceSheet } from '../knowledge/MobileEvidenceSheet';
import { TermInspectorCard } from '../knowledge/TermInspectorCard';
import { StudySetupPanel } from './StudySetupPanel';
import { WorkbenchActionBar } from './WorkbenchActionBar';
import { WorkbenchQuestionPane } from './WorkbenchQuestionPane';
import { WorkbenchSplitRightPane } from './WorkbenchSplitRightPane';
import { WorkbenchSubbar } from './WorkbenchSubbar';
import { useWorkbenchEvidence } from './useWorkbenchEvidence';
import { useWorkbenchKeyboard } from './useWorkbenchKeyboard';
import { ExamInsights } from '../studio/ExamInsights';
import { useWorkbenchPreview } from './useWorkbenchPreview';
import { useWorkbenchSession } from './useWorkbenchSession';
import {
  type WorkbenchViewMode,
  codeToRating,
  queryIsDesktop,
  queryIsWideSplit,
  ratingToCode,
  splitCitationSources,
} from './workbenchHelpers';

export { codeToRating, ratingToCode, splitCitationSources };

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
  const splitHostRef = useRef<HTMLDivElement | null>(null);
  const activeLibraryBookIdRef = useRef<string | null>(activeLibraryBookId);
  activeLibraryBookIdRef.current = activeLibraryBookId;
  const onSelectQuestionIdRef = useRef(onSelectQuestionId);
  onSelectQuestionIdRef.current = onSelectQuestionId;

  const onBeforeSessionOpenRef = useRef<(clearClozeSeed: boolean) => void>(() => {});
  const onSessionStateAppliedRef = useRef<(next: StudySessionStateDto) => void>(() => {});
  const onAbandonResetEvidenceRef = useRef<() => void>(() => {});
  const onResetPreviewEvidenceRef = useRef<() => void>(() => {});
  const onOpenExplanationSplitRef = useRef<() => void>(() => {});

  const [isDesktop, setIsDesktop] = useState<boolean>(() => queryIsDesktop());
  const [isWideSplit, setIsWideSplit] = useState<boolean>(() => queryIsWideSplit());
  const [viewMode, setViewMode] = useState<WorkbenchViewMode>(() =>
    initialSessionId ? 'session' : selectedQuestionId != null ? 'quickPreview' : 'setup',
  );
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [navRailOpen, setNavRailOpen] = useState<boolean>(() => queryIsDesktop());

  // Unmount flag + focused mode cleanup
  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      onFocusedModeChange?.(false);
    };
  }, [onFocusedModeChange]);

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

  const isStrictExamRef = useRef(false);

  const session = useWorkbenchSession({
    unmountedRef,
    viewMode,
    initialSessionId,
    initialSessionSeq,
    initialLaunchPreset,
    isStrictExam: isStrictExamRef.current,
    onSelectQuestionIdRef,
    onBooksLoaded: setBooks,
    onSessionViewEntered: () => setViewMode('session'),
    onSetupViewAbandon: () => {
      onAbandonResetEvidenceRef.current();
      setViewMode('setup');
    },
    onBeforeSessionOpen: (clearCloze) => onBeforeSessionOpenRef.current(clearCloze),
    onSessionStateApplied: (next) => onSessionStateAppliedRef.current(next),
  });

  const isStrictExam =
    viewMode === 'session' &&
    session.currentSession?.mode === 'exam' &&
    session.currentSession.status === 'inProgress';
  isStrictExamRef.current = isStrictExam;

  const preview = useWorkbenchPreview({
    viewMode,
    selectedQuestionId,
    isStrictExam,
    isDesktop,
    isWideSplit,
    unmountedRef,
    onSelectQuestionIdRef,
    onEnterQuickPreview: () => setViewMode('quickPreview'),
    onResetEvidenceForPreview: () => onResetPreviewEvidenceRef.current(),
    onOpenExplanationSplit: () => onOpenExplanationSplitRef.current(),
  });

  const evidence = useWorkbenchEvidence({
    unmountedRef,
    splitHostRef,
    activeLibraryBookIdRef,
    books,
    isDesktop,
    isWideSplit,
    isStrictExam,
    viewMode,
    currentSession: session.currentSession,
    activeItem: session.activeItem,
    previewDetail: preview.previewDetail,
    previewChecked: preview.previewChecked,
    onJumpToLibrary,
    onSplitViewChange,
  });

  onBeforeSessionOpenRef.current = evidence.resetBeforeSessionOpen;
  onSessionStateAppliedRef.current = evidence.syncAfterSessionStateApplied;
  onAbandonResetEvidenceRef.current = () => {
    evidence.setSplitOpen(false);
    evidence.setRightTab('pdf');
  };
  onResetPreviewEvidenceRef.current = evidence.resetForPreviewDetail;
  onOpenExplanationSplitRef.current = evidence.openExplanationSplit;

  const { resetForStrictExam } = evidence;
  const { setShowClues } = session;
  // Strict Exam Isolation notification & pane lockdown
  useEffect(() => {
    onFocusedModeChange?.(isStrictExam);
    if (isStrictExam) {
      resetForStrictExam();
      setShowClues(false);
    }
  }, [isStrictExam, onFocusedModeChange, resetForStrictExam, setShowClues]);

  const { setSplitSwapped } = evidence;
  const { setPreviewPickedOrdinal } = preview;
  const {
    handleToggleSplitPane,
    handleOpenInlineClozeFromQuestion,
    handleCloseSplitPane,
    openEvidence,
  } = evidence;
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
    loadSetupData,
    setSessionError,
  } = session;

  // Global IME-safe keyboard shortcuts
  useWorkbenchKeyboard({
    viewMode,
    isStrictExam,
    isDesktop,
    splitOpen: evidence.splitOpen,
    currentSession: session.currentSession,
    activeItem: session.activeItem,
    selectedOptionOrdinal: session.selectedOptionOrdinal,
    previewDetail: preview.previewDetail,
    previewChecked: preview.previewChecked,
    onToggleSplitPane: handleToggleSplitPane,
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
    onOpenInlineClozeFromQuestion: handleOpenInlineClozeFromQuestion,
    onSubmitTutorItem: useCallback(() => {
      void handleSubmitTutorItem();
    }, [handleSubmitTutorItem]),
    onCheckPreview: preview.handleCheckPreview,
  });

  const hasCluesAvailable = useMemo(() => {
    if (isStrictExam || viewMode !== 'session' || !session.activeItem || session.activeItem.isLocked) {
      return false;
    }
    return session.activeItem.keyInfoPhrases.length > 0;
  }, [isStrictExam, viewMode, session.activeItem]);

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
    viewMode === 'session' &&
    session.currentSession !== null &&
    session.activeItem !== null &&
    !session.activeItem.isLocked &&
    ((session.currentSession.mode === 'tutor' && session.activeItem.isSubmitted) ||
      (session.currentSession.mode === 'exam' && session.currentSession.status === 'submitted'));

  const activePreviewIdx = preview.previewQuestions.findIndex(
    (q) => q.questionId === preview.activePreviewQuestionId,
  );
  const isPreviewRevealed =
    viewMode === 'quickPreview' && preview.previewDetail !== null && preview.previewChecked;
  const isRevealed = revealSessionAnswers || isPreviewRevealed;

  const showDesktopSplit = isDesktop && !isStrictExam && evidence.splitOpen;
  const isSideBySideSplit = showDesktopSplit && isWideSplit;
  const deskLeftPct = isSideBySideSplit ? evidence.splitPct : 100;
  const splitRightPct = isSideBySideSplit ? 100 - deskLeftPct : 100;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {viewMode === 'session' && session.currentSession?.id.startsWith('practice:') && (
        <div className="practice-notice">
          <span>{session.currentSession.id.startsWith('practice:cram:') ? 'Ôn cấp tốc · Không cập nhật FSRS' : 'Luyện nháp · Không đổi lịch ôn. Thoát ứng dụng sẽ mất phiên.'}</span>
          <button type="button" className="secondary-btn" disabled={session.isSessionBusy}
            onClick={() => void handleFinishSession(true)}>
            {session.currentSession.status === 'submitted' ? 'Đóng kết quả' : 'Bỏ phiên nháp'}
          </button>
        </div>
      )}
      {revealSessionAnswers && session.currentSession?.mode === 'exam' &&
        !session.currentSession.id.startsWith('practice:') && session.activeItem && (
          <ExamInsights key={session.currentSession.id} session={session.currentSession.id} item={session.activeItem.sessionItemId} />
        )}
      <WorkbenchSubbar
        viewMode={viewMode}
        isStrictExam={isStrictExam}
        isDesktop={isDesktop}
        isSessionBusy={session.isSessionBusy}
        navRailOpen={navRailOpen}
        currentSession={session.currentSession}
        activeItem={session.activeItem}
        examRemainingMs={session.examRemainingMs}
        activePreviewIdx={activePreviewIdx}
        previewQuestions={preview.previewQuestions}
        previewDetail={preview.previewDetail}
        hasCluesAvailable={hasCluesAvailable}
        showClues={session.showClues}
        splitOpen={evidence.splitOpen}
        rightTab={evidence.rightTab}
        hasMobileBooks={books.length > 0}
        onBackToSetup={() => {
          handleCloseSplitPane();
          evidence.setMobileSheetOpen(false);
          if (viewMode === 'quickPreview') {
            onSelectQuestionId?.(null);
          }
          setViewMode('setup');
          void loadSetupData();
        }}
        onToggleNavRail={() => setNavRailOpen((prev) => !prev)}
        onSelectPreviewQuestion={(nextId) => {
          preview.setActivePreviewQuestionId(nextId);
          onSelectQuestionId?.(nextId);
        }}
        onToggleClues={() => setShowClues((prev) => !prev)}
        onToggleSplitPane={handleToggleSplitPane}
        onOpenMobilePdf={() => {
          const targetBook =
            (activeLibraryBookIdRef.current
              ? books.find((b) => b.id === activeLibraryBookIdRef.current)
              : null) ?? books[0];
          if (targetBook) {
            openEvidence(targetBook.id, 0, null, targetBook.title);
          }
        }}
        onOpenInlineClozeFromQuestion={handleOpenInlineClozeFromQuestion}
        onPauseOrResumeTutor={() => void handlePauseOrResumeTutor()}
        onFinishSession={() => void handleFinishSession(false)}
      />

      <WorkbenchQuestionPane
        splitHostRef={splitHostRef}
        viewMode={viewMode}
        sessionState={session.sessionState}
        currentSession={session.currentSession}
        activeItem={session.activeItem}
        navRailOpen={navRailOpen}
        isSessionBusy={session.isSessionBusy}
        isStrictExam={isStrictExam}
        isDesktop={isDesktop}
        isWideSplit={isWideSplit}
        showDesktopSplit={showDesktopSplit}
        isSideBySideSplit={isSideBySideSplit}
        deskLeftPct={deskLeftPct}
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
        onJumpSessionOrdinal={handleJumpSessionOrdinal}
        onPauseOrResumeTutor={() => void handlePauseOrResumeTutor()}
        onPickSessionOption={handlePickSessionOption}
        onToggleSessionOptionStrike={handleToggleSessionOptionStrike}
        onPickPreviewOption={preview.handlePickPreviewOption}
        onTogglePreviewOptionStrike={preview.handleTogglePreviewOptionStrike}
        onSelectTerm={(term) => void evidence.handleSelectTerm(term)}
        onResolveCitation={(src) => void evidence.handleResolveCitation(src)}
        onOpenExplanationInRightColumn={evidence.openExplanationSplit}
        onCloseInlineCloze={() => evidence.setInlineClozeSeed(null)}
        splitRightPane={
          <WorkbenchSplitRightPane
            showDesktopSplit={showDesktopSplit}
            isSideBySideSplit={isSideBySideSplit}
            splitPct={evidence.splitPct}
            splitRightPct={splitRightPct}
            splitSwapped={evidence.splitSwapped}
            isDraggingSplitter={evidence.isDraggingSplitter}
            rightTab={evidence.rightTab}
            isRevealed={isRevealed}
            viewMode={viewMode}
            activeItem={session.activeItem}
            selectedOptionOrdinal={session.selectedOptionOrdinal}
            showClues={session.showClues}
            previewDetail={preview.previewDetail}
            previewPickedOrdinal={preview.previewPickedOrdinal}
            selectedTerm={evidence.selectedTerm}
            termEvidence={evidence.termEvidence}
            isLoadingTerm={evidence.isLoadingTerm}
            termError={evidence.termError}
            citationStatus={evidence.citationStatus}
            resolvingCitationSource={evidence.resolvingCitationSource}
            isResolvingCitation={evidence.isResolvingCitation}
            evidenceTarget={evidence.evidenceTarget}
            evidenceBookError={evidence.evidenceBookError}
            isLoadingEvidenceBook={evidence.isLoadingEvidenceBook}
            resolvedDesktopBook={evidence.resolvedDesktopBook}
            books={books}
            inlineClozeSeed={evidence.inlineClozeSeed}
            hasJumpToLibrary={Boolean(onJumpToLibrary)}
            hasOpenLibrary={Boolean(onOpenLibrary)}
            onSplitterPointerDown={evidence.handleSplitterPointerDown}
            onChangeRightTab={evidence.setRightTab}
            onToggleSplitSwapped={() => setSplitSwapped((prev) => !prev)}
            onJumpToLibraryCleanly={evidence.handleJumpToLibraryCleanly}
            onCloseSplitPane={handleCloseSplitPane}
            onSelectTerm={(term) => void evidence.handleSelectTerm(term)}
            onResolveCitation={(src) => void evidence.handleResolveCitation(src)}
            onOpenEvidence={openEvidence}
            onCreateFlashcardFromTerm={evidence.handleCreateFlashcardFromTerm}
            onCreateClozeFromPdfHighlight={evidence.handleCreateClozeFromPdfHighlight}
            onPdfError={(msg) => setSessionError(msg)}
            onOpenLibraryAndCloseSplit={() => {
              evidence.setSplitOpen(false);
              onOpenLibrary?.();
            }}
            onCloseInlineCloze={() => evidence.setInlineClozeSeed(null)}
          />
        }
      />

      <WorkbenchActionBar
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
        selectedOptionOrdinal={session.selectedOptionOrdinal}
        onOverrideSrsRating={(code) => void handleOverrideSrsRating(code)}
        onJumpSessionOrdinal={handleJumpSessionOrdinal}
        onReturnToSetup={() => {
          handleCloseSplitPane();
          setViewMode('setup');
          void loadSetupData();
        }}
        onToggleFlag={handleToggleFlag}
        onSubmitTutorItem={() => void handleSubmitTutorItem()}
        onLockExamCaseStep={() => void handleLockExamCaseStep()}
        onCheckPreview={preview.handleCheckPreview}
        onSelectPreviewQuestion={(nextId) => {
          preview.setActivePreviewQuestionId(nextId);
          onSelectQuestionId?.(nextId);
        }}
      />

      {/* Mobile Bottom Term Popover (< 768px, locked in Strict Exam) */}
      {!isDesktop && !isStrictExam && evidence.selectedTerm !== null && !evidence.mobileSheetOpen && (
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
            term={evidence.selectedTerm}
            items={evidence.termEvidence}
            isLoading={evidence.isLoadingTerm}
            errorMessage={evidence.termError}
            compact={true}
            onOpenEvidence={(bookId, pageIndex, highlightId) =>
              openEvidence(bookId, pageIndex, highlightId)
            }
            onCreateFlashcardFromTerm={evidence.handleCreateFlashcardFromTerm}
            onClose={() => evidence.setSelectedTerm(null)}
          />
        </div>
      )}

      {/* Mobile Bottom Evidence Sheet (< 768px, locked in Strict Exam) */}
      {!isDesktop && !isStrictExam && (
        <MobileEvidenceSheet
          isOpen={evidence.mobileSheetOpen}
          target={evidence.evidenceTarget}
          books={books}
          activeLibraryBookId={activeLibraryBookId}
          onClose={() => evidence.setMobileSheetOpen(false)}
          onOpenInLibrary={onJumpToLibrary ? evidence.handleJumpToLibraryCleanly : undefined}
        />
      )}
    </div>
  );
}
