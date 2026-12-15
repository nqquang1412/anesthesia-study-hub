import {
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  ashApi,
  type FlashcardRecord,
  type LibraryBook,
  type QBankPreviewDetail,
  type StudySessionStateDto,
  type TermEvidenceItem,
} from '../../lib/tauriApi';
import type { InlineCardSourcePreset, InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import type { EvidenceTarget } from '../knowledge/MobileEvidenceSheet';
import type { PdfHighlightClozeTarget } from '../library/PdfReaderPane';
import {
  type WorkbenchViewMode,
  closeBookSafely,
  DIVIDER,
  MIN_QUESTION,
  MIN_SOURCE,
} from './workbenchHelpers';

export interface UseWorkbenchEvidenceOptions {
  unmountedRef: MutableRefObject<boolean>;
  splitHostRef: RefObject<HTMLDivElement | null>;
  activeLibraryBookIdRef: MutableRefObject<string | null>;
  books: LibraryBook[];
  isDesktop: boolean;
  isWideSplit: boolean;
  isStrictExam: boolean;
  viewMode: WorkbenchViewMode;
  currentSession: StudySessionStateDto['session'] | null;
  activeItem: StudySessionStateDto['activeItem'] | null;
  previewDetail: QBankPreviewDetail | null;
  previewChecked: boolean;
  onJumpToLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
  onSplitViewChange?: (isSplitOpen: boolean) => void;
}

export function useWorkbenchEvidence({
  unmountedRef,
  splitHostRef,
  activeLibraryBookIdRef,
  books,
  isDesktop,
  isWideSplit,
  isStrictExam,
  viewMode,
  currentSession,
  activeItem,
  previewDetail,
  previewChecked,
  onJumpToLibrary,
  onSplitViewChange,
}: UseWorkbenchEvidenceOptions) {
  const termLookupSeqRef = useRef(0);
  const citationSeqRef = useRef(0);
  const citationReturn = useRef<{ seq: number; index: number } | null>(null);
  const evidenceBookSeqRef = useRef(0);
  const evidenceSeqRef = useRef(0);
  const desktopOpenedBookIdRef = useRef<string | null>(null);
  const preserveDesktopBookRef = useRef<string | null>(null);
  const splitterCleanupRef = useRef<(() => void) | null>(null);

  const [splitOpen, setSplitOpen] = useState<boolean>(false);
  const [splitPct, setSplitPct] = useState<number>(52);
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
  const linkedCardsSeqRef = useRef(0);
  const [linkedCards, setLinkedCards] = useState<FlashcardRecord[]>([]);

  const revealedQuestionId = isStrictExam
    ? null
    : viewMode === 'session' &&
        activeItem &&
        !activeItem.isLocked &&
        ((currentSession?.mode === 'tutor' && activeItem.isSubmitted) ||
          (currentSession?.mode === 'exam' && currentSession.status === 'submitted'))
      ? activeItem.questionId
      : viewMode === 'quickPreview' && previewDetail && previewChecked
        ? previewDetail.questionId
        : null;

  useEffect(() => {
    const seq = ++linkedCardsSeqRef.current;
    if (revealedQuestionId === null || typeof ashApi.flashcardListByQuestion !== 'function') {
      setLinkedCards([]);
      return;
    }
    setLinkedCards([]);
    void Promise.resolve(ashApi.flashcardListByQuestion(revealedQuestionId))
      .then((cards) => {
        if (!unmountedRef.current && linkedCardsSeqRef.current === seq) {
          setLinkedCards(cards);
        }
      })
      .catch(() => {
        if (!unmountedRef.current && linkedCardsSeqRef.current === seq) {
          setLinkedCards([]);
        }
      });
  }, [revealedQuestionId, unmountedRef]);

  const handleInlineCardSaved = useCallback(
    (card: FlashcardRecord) => {
      if (revealedQuestionId !== null && card.sourceQuestionId === revealedQuestionId) {
        setLinkedCards((prev) => [card, ...prev.filter((item) => item.id !== card.id)]);
      }
    },
    [revealedQuestionId],
  );

  // Khi chuyển từ lời giải sang PDF ở cột phải, nút gốc bị tháo khỏi DOM.
  // Sau khi đóng cột, chỉ tìm lại đúng hàng trong lời giải vừa dựng ở bàn học.
  useLayoutEffect(() => {
    const origin = citationReturn.current;
    if (!origin || (splitOpen && rightTab === 'pdf')) return;
    citationReturn.current = null;
    if (splitOpen || isStrictExam || origin.seq !== citationSeqRef.current ||
        document.activeElement !== document.body) return;
    const pane = splitHostRef.current?.querySelector<HTMLElement>('.desk-pane');
    const source = pane?.querySelectorAll<HTMLButtonElement>('.citation-card-btn')[origin.index];
    (source ?? pane)?.focus({ preventScroll: true });
    source?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [splitOpen, rightTab, isStrictExam, splitHostRef]);

  // Unmount PDFium & splitter cleanup
  useEffect(() => {
    return () => {
      splitterCleanupRef.current?.();
      splitterCleanupRef.current = null;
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
  }, [activeLibraryBookIdRef, onSplitViewChange]);

  useEffect(() => {
    onSplitViewChange?.(isDesktop && !isStrictExam && splitOpen);
  }, [isDesktop, isStrictExam, splitOpen, onSplitViewChange]);

  useEffect(() => {
    if (!isWideSplit && splitOpen && rightTab === 'explanation') {
      setSplitOpen(false);
      setRightTab('pdf');
    }
  }, [isWideSplit, splitOpen, rightTab]);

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
  }, [
    isDesktop,
    isStrictExam,
    splitOpen,
    rightTab,
    evidenceTarget?.bookId,
    matchedEvidenceBook,
    unmountedRef,
  ]);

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
  }, [
    isDesktop,
    isStrictExam,
    splitOpen,
    rightTab,
    evidenceTarget?.bookId,
    resolvedDesktopBook,
    activeLibraryBookIdRef,
  ]);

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
    [isStrictExam, isDesktop, unmountedRef],
  );

  const openEvidence = useCallback(
    (bookId: string, pageIndex: number, highlightId?: string | null, bookTitle?: string | null) => {
      if (isStrictExam) {
        return;
      }
      citationReturn.current = null;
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
      const trigger = document.activeElement;
      const index = Array.from(splitHostRef.current?.querySelectorAll('.citation-card-btn') ?? [])
        .findIndex(button => button === trigger);
      setCitationStatus(null);
      setResolvingCitationSource(referenceSource);
      try {
        const resolved = await ashApi.knowledgeResolveCitation(referenceSource);
        if (unmountedRef.current || citationSeqRef.current !== seq ||
            trigger !== document.activeElement) {
          return;
        }
        if (!resolved) {
          setCitationStatus(
            `Chưa tìm thấy sách PDF khớp trích dẫn "${referenceSource}". Hãy kiểm tra biệt danh trích dẫn trong Thư viện.`,
          );
          return;
        }
        openEvidence(resolved.bookId, resolved.pageIndex, null, resolved.bookTitle);
        if (isDesktop && index >= 0) citationReturn.current = { seq, index };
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
    [isStrictExam, isResolvingCitation, openEvidence, unmountedRef, isDesktop, splitHostRef],
  );

  const handleCloseSplitPane = useCallback(() => {
    if (isResolvingCitation) {
      citationSeqRef.current++;
      setResolvingCitationSource(null);
    }
    const prevBookId = desktopOpenedBookIdRef.current;
    desktopOpenedBookIdRef.current = null;
    if (prevBookId && prevBookId !== activeLibraryBookIdRef.current) {
      closeBookSafely(prevBookId);
    }
    setSplitOpen(false);
    setRightTab('pdf');
  }, [activeLibraryBookIdRef, isResolvingCitation]);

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
  }, [
    isStrictExam,
    isDesktop,
    splitOpen,
    rightTab,
    handleCloseSplitPane,
    evidenceTarget,
    books,
    openEvidence,
    activeLibraryBookIdRef,
  ]);

  const handleJumpToLibraryCleanly = useCallback(
    (bookId: string, pageIndex: number, highlightId?: string | null) => {
      preserveDesktopBookRef.current = bookId;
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
      const qid = viewMode === 'session' ? activeItem?.questionId : previewDetail?.questionId;
      const extId = viewMode === 'session' ? activeItem?.externalId : previewDetail?.externalId;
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

    const buildPresets = (
      stem: string,
      attendingTip: string | null | undefined,
      keyLearningPoint: string | null | undefined,
      options: readonly { optionText: string; isCorrect: boolean | null; rationale: string | null }[],
    ): {
      presets: InlineCardSourcePreset[];
      defaultPreset: InlineCardSourcePreset | null;
      cleanTip: string;
    } => {
      const cleanStem = stem.trim();
      const cleanTip = attendingTip?.trim() ?? '';
      const cleanKeyPoint = keyLearningPoint?.trim() ?? '';
      const correctOpt = options.find((o) => o.isCorrect === true);
      const optText = correctOpt?.optionText.trim() ?? '';
      const optRationale = correctOpt?.rationale?.trim() ?? '';
      const combinedCorrect = optText && optRationale ? `${optText} — ${optRationale}` : optText || optRationale;

      const presets: InlineCardSourcePreset[] = [];
      if (cleanTip) {
        presets.push({
          id: 'attendingTip',
          label: 'Điểm lâm sàng',
          text: cleanTip,
          basicFront: cleanStem,
          extraNote: '',
        });
      }
      if (cleanKeyPoint) {
        presets.push({
          id: 'keyLearningPoint',
          label: 'Giải thích',
          text: cleanKeyPoint,
          basicFront: cleanStem,
          extraNote: cleanTip,
        });
      }
      if (combinedCorrect) {
        presets.push({
          id: 'correctRationale',
          label: 'Đáp án đúng',
          text: combinedCorrect,
          basicFront: cleanStem,
          extraNote: cleanTip,
        });
      }
      const defaultPreset =
        presets.find((p) => p.id === 'keyLearningPoint') ??
        presets.find((p) => p.id === 'attendingTip') ??
        presets.find((p) => p.id === 'correctRationale') ??
        null;
      return { presets, defaultPreset, cleanTip };
    };

    if (viewMode === 'session' && activeItem && !activeItem.isLocked) {
      const reveal =
        (currentSession?.mode === 'tutor' && activeItem.isSubmitted) ||
        (currentSession?.mode === 'exam' && currentSession.status === 'submitted');
      if (reveal) {
        const { presets, defaultPreset, cleanTip } = buildPresets(
          activeItem.stem,
          activeItem.attendingTip,
          activeItem.keyLearningPoint,
          activeItem.options,
        );
        const quotedText = defaultPreset?.text ?? activeItem.stem;
        setInlineClozeSeed({
          quotedText,
          extraNote: defaultPreset?.extraNote ?? cleanTip,
          sourceKind: 'qbank',
          sourceQuestionId: activeItem.questionId,
          sourceQuestionExternalId: activeItem.externalId,
          allowBasicToggle: true,
          basicFrontDefault: activeItem.stem,
          basicBackDefault: quotedText,
          sourcePresets: presets.length > 0 ? presets : undefined,
          defaultPresetId: defaultPreset?.id,
        });
      } else {
        setInlineClozeSeed({
          quotedText: activeItem.stem,
          extraNote: '',
          sourceKind: 'qbank',
          sourceQuestionId: activeItem.questionId,
          sourceQuestionExternalId: activeItem.externalId,
          allowBasicToggle: true,
          basicFrontDefault: activeItem.stem,
          basicBackDefault: '',
        });
      }
      return;
    }
    if (viewMode === 'quickPreview' && previewDetail) {
      if (previewChecked) {
        const { presets, defaultPreset, cleanTip } = buildPresets(
          previewDetail.stem,
          previewDetail.attendingTip,
          previewDetail.keyLearningPoint,
          previewDetail.options,
        );
        const quotedText = defaultPreset?.text ?? previewDetail.stem;
        setInlineClozeSeed({
          quotedText,
          extraNote: defaultPreset?.extraNote ?? cleanTip,
          sourceKind: 'qbank',
          sourceQuestionId: previewDetail.questionId,
          sourceQuestionExternalId: previewDetail.externalId,
          allowBasicToggle: true,
          basicFrontDefault: previewDetail.stem,
          basicBackDefault: quotedText,
          sourcePresets: presets.length > 0 ? presets : undefined,
          defaultPresetId: defaultPreset?.id,
        });
      } else {
        setInlineClozeSeed({
          quotedText: previewDetail.stem,
          extraNote: '',
          sourceKind: 'qbank',
          sourceQuestionId: previewDetail.questionId,
          sourceQuestionExternalId: previewDetail.externalId,
          allowBasicToggle: true,
          basicFrontDefault: previewDetail.stem,
          basicBackDefault: '',
        });
      }
    }
  }, [isStrictExam, isDesktop, viewMode, activeItem, currentSession, previewDetail, previewChecked]);

  useEffect(() => {
    if (!isWideSplit || !splitOpen || isStrictExam) splitterCleanupRef.current?.();
  }, [isWideSplit, splitOpen, isStrictExam]);

  const handleSplitterPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const host = splitHostRef.current;
    if (!host || event.button !== 0) return;
    const rect = host.getBoundingClientRect();
    const available = rect.width - DIVIDER;
    if (available <= MIN_QUESTION + MIN_SOURCE) return;
    event.preventDefault();
    splitterCleanupRef.current?.();
    event.currentTarget.focus();
    setIsDraggingSplitter(true);
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== event.pointerId) return;
      const x = (splitSwapped ? rect.right - ev.clientX : ev.clientX - rect.left) - DIVIDER / 2;
      setSplitPct(100 * Math.max(MIN_QUESTION, Math.min(available - MIN_SOURCE, x)) / available);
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

  const resetForPreviewDetail = useCallback(() => {
    citationSeqRef.current++;
    termLookupSeqRef.current++;
    setResolvingCitationSource(null);
    setInlineClozeSeed(null);
    setCitationStatus(null);
    setSelectedTerm(null);
    setTermEvidence([]);
  }, []);

  const resetForStrictExam = useCallback(() => {
    citationSeqRef.current++;
    termLookupSeqRef.current++;
    setResolvingCitationSource(null);
    setSplitOpen(false);
    setMobileSheetOpen(false);
    setSelectedTerm(null);
    setInlineClozeSeed(null);
    setLinkedCards([]);
  }, []);

  const resetBeforeSessionOpen = useCallback(() => {
    splitOpenRef.current = false;
    rightTabRef.current = 'pdf';
    setSplitOpen(false);
    setRightTab('pdf');
    setInlineClozeSeed(null);
  }, []);

  const syncAfterSessionStateApplied = useCallback((next: StudySessionStateDto) => {
    citationSeqRef.current++;
    termLookupSeqRef.current++;
    setResolvingCitationSource(null);
    setCitationStatus(null);
    setSelectedTerm(null);
    setTermEvidence([]);
    setTermError(null);

    const nextStrictExam =
      next.session.mode === 'exam' && next.session.status === 'inProgress';
    const nextRevealed =
      !nextStrictExam &&
      !next.activeItem.isLocked &&
      ((next.session.mode === 'tutor' && next.activeItem.isSubmitted) ||
        (next.session.mode === 'exam' && next.session.status === 'submitted'));
    if (nextRevealed && isDesktop && isWideSplit) {
      if (!splitOpenRef.current || rightTabRef.current === 'explanation') {
        setRightTab('explanation');
        setSplitOpen(true);
      }
    } else if (!nextRevealed && splitOpenRef.current && rightTabRef.current === 'explanation') {
      setSplitOpen(false);
      setRightTab('pdf');
    }
  }, [isDesktop, isWideSplit]);

  const openExplanationSplit = useCallback(() => {
    setRightTab('explanation');
    setSplitOpen(true);
  }, []);

  return {
    splitOpen,
    setSplitOpen,
    splitPct,
    setSplitPct,
    splitSwapped,
    setSplitSwapped,
    isDraggingSplitter,
    rightTab,
    setRightTab,
    selectedTerm,
    setSelectedTerm,
    termEvidence,
    isLoadingTerm,
    termError,
    citationStatus,
    resolvingCitationSource,
    isResolvingCitation,
    evidenceTarget,
    isLoadingEvidenceBook,
    evidenceBookError,
    resolvedDesktopBook,
    mobileSheetOpen,
    setMobileSheetOpen,
    inlineClozeSeed,
    setInlineClozeSeed,
    linkedCards,
    handleInlineCardSaved,
    handleSelectTerm,
    openEvidence,
    handleResolveCitation,
    handleCloseSplitPane,
    handleToggleSplitPane,
    handleJumpToLibraryCleanly,
    handleCreateClozeFromPdfHighlight,
    handleCreateFlashcardFromTerm,
    handleOpenInlineClozeFromQuestion,
    handleSplitterPointerDown,
    resetForPreviewDetail,
    resetForStrictExam,
    resetBeforeSessionOpen,
    syncAfterSessionStateApplied,
    openExplanationSplit,
  };
}
