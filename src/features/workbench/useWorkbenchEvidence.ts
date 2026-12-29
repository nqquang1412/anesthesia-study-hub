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
import { flushSync } from 'react-dom';
import {
  ashApi,
  type FlashcardRecord,
  type LibraryBook,
  type QBankPreviewDetail,
  type StudySessionStateDto,
  type TermEvidenceItem,
} from '../../lib/tauriApi';
import { formatActionErrorVi } from '../../lib/restoreErrors';
import { getStoreGeneration } from '../../lib/storeGeneration';
import type { InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import { buildInlineClozeSeed } from '../flashcards/clozeSeedBuilder';
import type { EvidenceTarget } from '../knowledge/MobileEvidenceSheet';
import type { PdfHighlightClozeTarget } from '../library/PdfReaderPane';
import type { CatalogDrugEntry } from '../resources/handbook/drugMatcher';
import {
  message as formatResourceError,
  request as requestResource,
  type Catalog as ResourceCatalog,
  type Detail as ResourceDetail,
} from '../resources/model';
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
  leaveReader: (next: () => void) => void;
  leaveSplit: (next: () => void) => void;
  onJumpToLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
  onOpenResource?: (itemId: string) => void;
  onDataChanged?: () => void;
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
  leaveReader,
  leaveSplit,
  onJumpToLibrary,
  onOpenResource,
  onDataChanged,
}: UseWorkbenchEvidenceOptions) {
  const termLookupSeqRef = useRef(0);
  const drugLookupSeqRef = useRef(0);
  const drugCatalogGenRef = useRef<number | null>(null);
  const drugCatalogReqSeqRef = useRef(0);
  const citationSeqRef = useRef(0);
  const citationReturn = useRef<{ seq: number; index: number } | null>(null);
  const evidenceBookSeqRef = useRef(0);
  const evidenceSeqRef = useRef(0);
  const desktopOpenedBookIdRef = useRef<string | null>(null);
  const preserveDesktopBookRef = useRef<string | null>(null);
  const preserveMobileBookRef = useRef<string | null>(null);
  const prevIsDesktopLayoutRef = useRef<boolean>(isDesktop);
  const splitterCleanupRef = useRef<(() => void) | null>(null);

  const [splitOpen, setSplitOpen] = useState<boolean>(false);
  const [splitPct, setSplitPct] = useState<number>(52);
  const [splitSwapped, setSplitSwapped] = useState<boolean>(false);
  const [isDraggingSplitter, setIsDraggingSplitter] = useState<boolean>(false);
  const [rightTab, setRightTab] = useState<'pdf' | 'inspector' | 'drug'>('pdf');
  const splitOpenRef = useRef(splitOpen);
  splitOpenRef.current = splitOpen;
  const rightTabRef = useRef(rightTab);
  rightTabRef.current = rightTab;

  const [selectedTerm, setSelectedTerm] = useState<string | null>(null);
  const [termEvidence, setTermEvidence] = useState<TermEvidenceItem[]>([]);
  const [isLoadingTerm, setIsLoadingTerm] = useState<boolean>(false);
  const [termError, setTermError] = useState<string | null>(null);

  const [catalogDrugs, setCatalogDrugs] = useState<CatalogDrugEntry[]>([]);
  const [selectedDrugItemId, setSelectedDrugItemId] = useState<string | null>(null);
  const [selectedDrugDetail, setSelectedDrugDetail] = useState<ResourceDetail | null>(null);
  const [isLoadingDrug, setIsLoadingDrug] = useState<boolean>(false);
  const [drugError, setDrugError] = useState<string | null>(null);
  const [mobileSheetMode, setMobileSheetMode] = useState<'pdf' | 'drug'>('pdf');

  const [citationStatus, setCitationStatus] = useState<string | null>(null);
  const [resolvingCitationSource, setResolvingCitationSource] = useState<string | null>(null);
  const resolvingCitationRef = useRef<boolean>(false);
  const isResolvingCitation = resolvingCitationSource !== null;

  const [evidenceTarget, setEvidenceTarget] = useState<EvidenceTarget | null>(null);
  const currentEvidencePageRef = useRef<{ seq: number; pageIndex: number } | null>(null);
  const handleEvidencePageChange = useCallback((seq: number, pageIndex: number) => {
    currentEvidencePageRef.current = { seq, pageIndex };
  }, []);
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
        (currentSession?.status === 'submitted' ||
          (currentSession?.mode === 'tutor' && activeItem.isSubmitted))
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

  // Nạp danh mục thuốc Sổ tay nhẹ 1 lần theo storeGeneration khi không ở Strict Exam và đã lộ lời giải/thuật ngữ.
  useEffect(() => {
    if (isStrictExam || (revealedQuestionId === null && selectedTerm === null)) {
      return;
    }
    const gen = getStoreGeneration();
    if (drugCatalogGenRef.current === gen) {
      return;
    }
    const reqSeq = ++drugCatalogReqSeqRef.current;
    drugCatalogGenRef.current = gen;
    let cancelled = false;
    let completed = false;
    void Promise.resolve(
      requestResource<ResourceCatalog>('resource_list', {
        osce: false,
        filter: 'drug',
        query: '',
        offset: 0,
      }),
    )
      .then((cat) => {
        if (cancelled || unmountedRef.current || drugCatalogReqSeqRef.current !== reqSeq) {
          return;
        }
        if (!cat || !Array.isArray(cat.items)) {
          if (drugCatalogGenRef.current === gen) {
            drugCatalogGenRef.current = null;
          }
          return;
        }
        const drugs: CatalogDrugEntry[] = cat.items
          .filter(
            (item) =>
              Boolean(item) &&
              item.kind === 'drug' &&
              typeof item.itemId === 'string' &&
              typeof item.title === 'string',
          )
          .map((item) => ({
            itemId: item.itemId,
            title: item.title,
            isoClass: item.isoClass,
            highAlert: item.highAlert,
          }));
        completed = true;
        setCatalogDrugs(drugs);
      })
      .catch(() => {
        if (drugCatalogReqSeqRef.current === reqSeq && drugCatalogGenRef.current === gen) {
          drugCatalogGenRef.current = null;
        }
      });
    return () => {
      cancelled = true;
      if (
        !completed &&
        drugCatalogReqSeqRef.current === reqSeq &&
        drugCatalogGenRef.current === gen
      ) {
        drugCatalogGenRef.current = null;
      }
    };
  }, [isStrictExam, revealedQuestionId, selectedTerm, unmountedRef]);

  const handleInlineCardSaved = useCallback(
    (card: FlashcardRecord) => {
      if (revealedQuestionId !== null && card.sourceQuestionId === revealedQuestionId) {
        setLinkedCards((prev) => [card, ...prev.filter((item) => item.id !== card.id)]);
      }
      onDataChanged?.();
    },
    [revealedQuestionId, onDataChanged],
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
  }, [activeLibraryBookIdRef]);

  useLayoutEffect(() => {
    const prev = prevIsDesktopLayoutRef.current;
    if (prev !== isDesktop && !prev && isDesktop && !isStrictExam && mobileSheetOpen && evidenceTarget) {
      preserveMobileBookRef.current = evidenceTarget.bookId;
    }
  }, [isDesktop, isStrictExam, mobileSheetOpen, evidenceTarget]);

  useEffect(() => {
    const prev = prevIsDesktopLayoutRef.current;
    prevIsDesktopLayoutRef.current = isDesktop;
    if (prev === isDesktop) return;

    const syncEvidencePage = () => {
      if (!evidenceTarget || currentEvidencePageRef.current?.seq !== evidenceTarget.seq) {
        return;
      }
      const livePage = currentEvidencePageRef.current.pageIndex;
      if (livePage !== evidenceTarget.pageIndex) {
        setEvidenceTarget((prevTarget) =>
          prevTarget && prevTarget.seq === evidenceTarget.seq
            ? { ...prevTarget, pageIndex: livePage, highlightId: null }
            : prevTarget,
        );
      }
    };

    if (!prev && isDesktop) {
      preserveMobileBookRef.current = null;
      if (isStrictExam) {
        setMobileSheetOpen(false);
        return;
      }
      syncEvidencePage();
      if (mobileSheetOpen && mobileSheetMode === 'drug' && selectedDrugItemId) {
        setMobileSheetOpen(false);
        setRightTab('drug');
        setSplitOpen(true);
      } else if (mobileSheetOpen && evidenceTarget) {
        setMobileSheetOpen(false);
        setRightTab('pdf');
        setSplitOpen(true);
      } else if (selectedTerm) {
        setRightTab('inspector');
        setSplitOpen(true);
      }
      return;
    }

    if (!isStrictExam && splitOpen && rightTab === 'drug' && selectedDrugItemId) {
      setSplitOpen(false);
      setMobileSheetMode('drug');
      setMobileSheetOpen(true);
    } else if (!isStrictExam && splitOpen && rightTab === 'pdf' && evidenceTarget) {
      syncEvidencePage();
      preserveDesktopBookRef.current = evidenceTarget.bookId;
      setSplitOpen(false);
      setMobileSheetMode('pdf');
      setMobileSheetOpen(true);
    } else if (splitOpen) {
      setSplitOpen(false);
      setRightTab('pdf');
    }
  }, [
    isDesktop,
    isStrictExam,
    isWideSplit,
    mobileSheetOpen,
    mobileSheetMode,
    selectedDrugItemId,
    evidenceTarget,
    selectedTerm,
    revealedQuestionId,
    splitOpen,
    rightTab,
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
          setEvidenceBookError(formatActionErrorVi(err, 'Chưa mở được tài liệu PDF. Hãy thử lại.'));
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
          setTermError(formatActionErrorVi(err, 'Chưa tra được thuật ngữ. Hãy thử lại.'));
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
    (
      bookId: string,
      pageIndex: number,
      highlightId?: string | null,
      bookTitle?: string | null,
      pageNotice?: string | null,
    ) => {
      if (isStrictExam) {
        return;
      }
      citationReturn.current = null;
      setCitationStatus(null);
      const nextSeq = ++evidenceSeqRef.current;
      currentEvidencePageRef.current = { seq: nextSeq, pageIndex };
      setEvidenceTarget({
        bookId,
        bookTitle: bookTitle ?? books.find((b) => b.id === bookId)?.title ?? null,
        pageIndex,
        highlightId: highlightId ?? null,
        pageNotice: pageNotice ?? null,
        seq: nextSeq,
      });
      if (isDesktop) {
        setRightTab('pdf');
        setSplitOpen(true);
        setMobileSheetOpen(false);
      } else {
        setMobileSheetMode('pdf');
        setMobileSheetOpen(true);
      }
    },
    [isStrictExam, books, isDesktop],
  );

  const handleOpenInlineDrug = useCallback(
    async (itemId: string) => {
      if (isStrictExam || !itemId.trim()) {
        return;
      }
      const seq = ++drugLookupSeqRef.current;
      setSelectedDrugItemId(itemId);
      setDrugError(null);
      setIsLoadingDrug(true);

      if (isDesktop) {
        setRightTab('drug');
        setSplitOpen(true);
        setMobileSheetOpen(false);
      } else {
        setSelectedTerm(null);
        setMobileSheetMode('drug');
        setMobileSheetOpen(true);
      }

      try {
        const detail = await requestResource<ResourceDetail>('resource_get', { itemId });
        if (unmountedRef.current || drugLookupSeqRef.current !== seq) {
          return;
        }
        if (!detail || !Array.isArray(detail.heads) || !detail.heads[0]?.payload) {
          setDrugError('Không tìm thấy chuyên khảo thuốc trong Sổ tay.');
          setSelectedDrugDetail(null);
        } else {
          setSelectedDrugDetail(detail);
        }
      } catch (err) {
        if (!unmountedRef.current && drugLookupSeqRef.current === seq) {
          setDrugError(formatResourceError(err));
          setSelectedDrugDetail(null);
        }
      } finally {
        if (!unmountedRef.current && drugLookupSeqRef.current === seq) {
          setIsLoadingDrug(false);
        }
      }
    },
    [isStrictExam, isDesktop, unmountedRef],
  );

  const handleJumpToResourceCleanly = useCallback(
    (itemId: string) => {
      if (isStrictExam || !onOpenResource) {
        return;
      }
      leaveSplit(() => {
        flushSync(() => {
          setSplitOpen(false);
          setMobileSheetOpen(false);
          setInlineClozeSeed(null);
        });
        onOpenResource(itemId);
      });
    },
    [isStrictExam, leaveSplit, onOpenResource],
  );

  const handleResolveCitation = useCallback(
    async (referenceSource: string) => {
      if (isStrictExam || !referenceSource.trim() || resolvingCitationRef.current) {
        return;
      }
      resolvingCitationRef.current = true;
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
        const pageNotice = resolved.pageApproximate
          ? resolved.printedPage
            ? `Trang gần đúng — sách không có trang in ${resolved.printedPage} hoặc thiếu số trang, đã mở trang gần nhất.`
            : resolved.pageIndex === 0
              ? 'Chưa tìm thấy chương trong mục lục PDF — đang mở đầu sách.'
              : 'Trang gần đúng — sách không có số trang này, đã mở trang gần nhất.'
          : null;
        const open = () => {
          openEvidence(resolved.bookId, resolved.pageIndex, null, resolved.bookTitle, pageNotice);
          if (isDesktop && index >= 0) citationReturn.current = { seq, index };
        };
        // Cùng sách thì khung đọc chỉ nhảy trang, nháp vẫn còn.
        if (resolved.bookId === evidenceTarget?.bookId) open();
        else leaveReader(open);
      } catch (err) {
        if (!unmountedRef.current && citationSeqRef.current === seq) {
          setCitationStatus(formatActionErrorVi(err, 'Chưa mở được nguồn trích dẫn. Hãy thử lại.'));
        }
      } finally {
        if (!unmountedRef.current && citationSeqRef.current === seq) {
          resolvingCitationRef.current = false;
          setResolvingCitationSource(null);
        }
      }
    },
    [isStrictExam, openEvidence, evidenceTarget?.bookId, leaveReader, unmountedRef, isDesktop, splitHostRef],
  );

  const handleCloseSplitPane = useCallback(() => {
    if (resolvingCitationRef.current) {
      citationSeqRef.current++;
      resolvingCitationRef.current = false;
      setResolvingCitationSource(null);
    }
    const prevBookId = desktopOpenedBookIdRef.current;
    desktopOpenedBookIdRef.current = null;
    if (prevBookId && prevBookId !== activeLibraryBookIdRef.current) {
      closeBookSafely(prevBookId);
    }
    setSplitOpen(false);
    setRightTab('pdf');
  }, [activeLibraryBookIdRef]);

  const handleToggleSplitPane = useCallback(() => {
    if (isStrictExam || !isDesktop) {
      return;
    }
    if (splitOpen) {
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
    handleCloseSplitPane,
    evidenceTarget,
    books,
    openEvidence,
    activeLibraryBookIdRef,
  ]);

  const handleOpenTermInspector = useCallback(
    (fallbackTerm?: string | null) => {
      if (isStrictExam) {
        return;
      }
      if (isDesktop) {
        setRightTab('inspector');
        setSplitOpen(true);
        setMobileSheetOpen(false);
        if (!selectedTerm && fallbackTerm) {
          void handleSelectTerm(fallbackTerm);
        }
      } else {
        const targetTerm = selectedTerm ?? fallbackTerm;
        if (targetTerm) {
          void handleSelectTerm(targetTerm);
        }
      }
    },
    [isStrictExam, isDesktop, selectedTerm, handleSelectTerm],
  );

  const handleJumpToLibraryCleanly = useCallback(
    (bookId: string, pageIndex: number, highlightId?: string | null) => {
      // Hỏi nháp trước rồi mới giữ sách, để Ở lại không để sót trạng thái giữ sách.
      leaveSplit(() => {
        preserveDesktopBookRef.current = bookId;
        // Gỡ khung đọc trước, để nơi chuyển màn không hỏi lại nháp vừa bỏ.
        flushSync(() => {
          setSplitOpen(false);
          setInlineClozeSeed(null);
        });
        preserveDesktopBookRef.current = null;
        onJumpToLibrary?.(bookId, pageIndex, highlightId ?? null);
      });
    },
    [leaveSplit, onJumpToLibrary],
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

  const handleOpenInlineClozeFromQuestion = useCallback(
    (cardType: 'cloze' | 'basic' = 'cloze') => {
      if (isStrictExam) {
        return;
      }
      if (!isDesktop) {
        setSelectedTerm(null);
        setMobileSheetOpen(false);
      }

      if (viewMode === 'session' && activeItem && !activeItem.isLocked) {
        const reveal =
          currentSession?.status === 'submitted' ||
          (currentSession?.mode === 'tutor' && activeItem.isSubmitted);
        setInlineClozeSeed({
          ...buildInlineClozeSeed({
            questionId: activeItem.questionId,
            externalId: activeItem.externalId,
            stem: activeItem.stem,
            attendingTip: activeItem.attendingTip,
            keyLearningPoint: activeItem.keyLearningPoint,
            options: activeItem.options,
            revealed: reveal,
          }),
          initialCardType: cardType,
        });
        return;
      }
      if (viewMode === 'quickPreview' && previewDetail) {
        setInlineClozeSeed({
          ...buildInlineClozeSeed({
            questionId: previewDetail.questionId,
            externalId: previewDetail.externalId,
            stem: previewDetail.stem,
            attendingTip: previewDetail.attendingTip,
            keyLearningPoint: previewDetail.keyLearningPoint,
            options: previewDetail.options,
            revealed: previewChecked,
          }),
          initialCardType: cardType,
        });
      }
    },
    [isStrictExam, isDesktop, viewMode, activeItem, currentSession, previewDetail, previewChecked],
  );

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
    drugLookupSeqRef.current++;
    resolvingCitationRef.current = false;
    setResolvingCitationSource(null);
    setInlineClozeSeed(null);
    setCitationStatus(null);
    setSelectedTerm(null);
    setTermEvidence([]);
    setSelectedDrugItemId(null);
    setSelectedDrugDetail(null);
    setDrugError(null);
    setIsLoadingDrug(false);
    if (rightTabRef.current === 'drug') {
      setRightTab('pdf');
      setSplitOpen(false);
    }
  }, []);

  const resetForStrictExam = useCallback(() => {
    citationSeqRef.current++;
    termLookupSeqRef.current++;
    drugLookupSeqRef.current++;
    resolvingCitationRef.current = false;
    setResolvingCitationSource(null);
    setSplitOpen(false);
    setMobileSheetOpen(false);
    setMobileSheetMode('pdf');
    setRightTab('pdf');
    setSelectedTerm(null);
    setSelectedDrugItemId(null);
    setSelectedDrugDetail(null);
    setDrugError(null);
    setIsLoadingDrug(false);
    setInlineClozeSeed(null);
    setLinkedCards([]);
  }, []);

  const resetBeforeSessionOpen = useCallback(() => {
    splitOpenRef.current = false;
    rightTabRef.current = 'pdf';
    drugLookupSeqRef.current++;
    setSplitOpen(false);
    setRightTab('pdf');
    setMobileSheetOpen(false);
    setMobileSheetMode('pdf');
    setSelectedDrugItemId(null);
    setSelectedDrugDetail(null);
    setDrugError(null);
    setIsLoadingDrug(false);
    setInlineClozeSeed(null);
  }, []);

  const syncAfterSessionStateApplied = useCallback((_next: StudySessionStateDto) => {
    citationSeqRef.current++;
    termLookupSeqRef.current++;
    drugLookupSeqRef.current++;
    resolvingCitationRef.current = false;
    setResolvingCitationSource(null);
    setCitationStatus(null);
    setSelectedTerm(null);
    setTermEvidence([]);
    setTermError(null);
    setSelectedDrugItemId(null);
    setSelectedDrugDetail(null);
    setDrugError(null);
    setIsLoadingDrug(false);
    if (rightTabRef.current === 'drug') {
      setRightTab('pdf');
      setSplitOpen(false);
    }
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
    catalogDrugs,
    selectedDrugItemId,
    selectedDrugDetail,
    isLoadingDrug,
    drugError,
    mobileSheetMode,
    citationStatus,
    resolvingCitationSource,
    isResolvingCitation,
    evidenceTarget,
    handleEvidencePageChange,
    isLoadingEvidenceBook,
    evidenceBookError,
    resolvedDesktopBook,
    preserveMobileBookRef,
    mobileSheetOpen,
    setMobileSheetOpen,
    inlineClozeSeed,
    setInlineClozeSeed,
    linkedCards,
    handleInlineCardSaved,
    handleSelectTerm,
    openEvidence,
    handleOpenInlineDrug,
    handleJumpToResourceCleanly,
    handleResolveCitation,
    handleCloseSplitPane,
    handleToggleSplitPane,
    handleOpenTermInspector,
    handleJumpToLibraryCleanly,
    handleCreateClozeFromPdfHighlight,
    handleCreateFlashcardFromTerm,
    handleOpenInlineClozeFromQuestion,
    handleSplitterPointerDown,
    resetForPreviewDetail,
    resetForStrictExam,
    resetBeforeSessionOpen,
    syncAfterSessionStateApplied,
  };
}
