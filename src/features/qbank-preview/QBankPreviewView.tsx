import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Eye,
  EyeOff,
  List,
  RefreshCw,
  Settings,
  Stethoscope,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { buildSvgMediaUrl } from '../../lib/protocol';
import {
  ashApi,
  type LibraryBook,
  type QBankPreviewDetail,
  type QBankPreviewListItem,
  type TermEvidenceItem,
} from '../../lib/tauriApi';
import {
  type EvidenceTarget,
  MobileEvidenceSheet,
} from '../knowledge/MobileEvidenceSheet';
import { TermHighlightedText } from '../knowledge/TermHighlightedText';
import { TermInspectorCard } from '../knowledge/TermInspectorCard';
import { PdfReaderPane } from '../library/PdfReaderPane';

export interface QBankPreviewViewProps {
  selectedQuestionId?: number | null;
  onSelectQuestionId?: (questionId: number | null) => void;
  onJumpToLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
  onOpenSettings?: () => void;
  activeLibraryBookId?: string | null;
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

export function QBankPreviewView({
  selectedQuestionId = null,
  onSelectQuestionId,
  onJumpToLibrary,
  onOpenSettings,
  activeLibraryBookId = null,
}: QBankPreviewViewProps) {
  const unmountedRef = useRef<boolean>(false);
  const listSeqRef = useRef<number>(0);
  const detailSeqRef = useRef<number>(0);
  const termLookupSeqRef = useRef<number>(0);
  const citationSeqRef = useRef<number>(0);
  const evidenceBookSeqRef = useRef<number>(0);
  const evidenceSeqRef = useRef<number>(0);
  const desktopOpenedBookIdRef = useRef<string | null>(null);
  const preserveDesktopBookRef = useRef<string | null>(null);
  const activeLibraryBookIdRef = useRef<string | null>(activeLibraryBookId);
  activeLibraryBookIdRef.current = activeLibraryBookId;
  const selectedQuestionIdRef = useRef<number | null>(selectedQuestionId);
  selectedQuestionIdRef.current = selectedQuestionId;

  const [isDesktop, setIsDesktop] = useState<boolean>(() => queryIsDesktop());
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [questions, setQuestions] = useState<QBankPreviewListItem[]>([]);
  const [activeQuestionId, setActiveQuestionId] = useState<number | null>(selectedQuestionId);
  const [detail, setDetail] = useState<QBankPreviewDetail | null>(null);

  const [isLoadingList, setIsLoadingList] = useState<boolean>(true);
  const [isLoadingDetail, setIsLoadingDetail] = useState<boolean>(false);
  const [listError, setListError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [listOpen, setListOpen] = useState<boolean>(false);
  const [revealAnswers, setRevealAnswers] = useState<boolean>(true);
  const [pickedOrdinal, setPickedOrdinal] = useState<number | null>(null);
  const [quizChecked, setQuizChecked] = useState<boolean>(false);

  const [selectedTerm, setSelectedTerm] = useState<string | null>(null);
  const [termEvidence, setTermEvidence] = useState<TermEvidenceItem[]>([]);
  const [isLoadingTerm, setIsLoadingTerm] = useState<boolean>(false);
  const [termError, setTermError] = useState<string | null>(null);

  const [citationStatus, setCitationStatus] = useState<string | null>(null);
  const [isResolvingCitation, setIsResolvingCitation] = useState<boolean>(false);

  const [evidenceTarget, setEvidenceTarget] = useState<EvidenceTarget | null>(null);
  const [fetchedEvidenceBook, setFetchedEvidenceBook] = useState<LibraryBook | null>(null);
  const [isLoadingEvidenceBook, setIsLoadingEvidenceBook] = useState<boolean>(false);
  const [evidenceBookError, setEvidenceBookError] = useState<string | null>(null);

  const [desktopRightTab, setDesktopRightTab] = useState<'inspector' | 'pdf' | null>(null);
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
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
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const update = () => setIsDesktop(queryIsDesktop());
    update();
    const mql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(min-width: 768px)')
        : null;
    if (mql) {
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', update);
        return () => mql.removeEventListener('change', update);
      }
      if (typeof mql.addListener === 'function') {
        mql.addListener(update);
        return () => mql.removeListener(update);
      }
    }
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const loadInitialData = useCallback(async () => {
    const seq = ++listSeqRef.current;
    setIsLoadingList(true);
    setListError(null);
    try {
      const [qList, bList] = await Promise.all([
        ashApi.qbankListPreviewQuestions(50, 0),
        ashApi.libraryListBooks().catch(() => [] as LibraryBook[]),
      ]);
      if (unmountedRef.current || listSeqRef.current !== seq) {
        return;
      }
      setQuestions(qList);
      setBooks(bList);
      setActiveQuestionId((prev) => {
        const externalSelected = selectedQuestionIdRef.current;
        if (externalSelected !== null && externalSelected !== undefined) {
          return externalSelected;
        }
        if (prev !== null && qList.some((item) => item.questionId === prev)) {
          return prev;
        }
        return qList[0]?.questionId ?? null;
      });
    } catch (err) {
      if (!unmountedRef.current && listSeqRef.current === seq) {
        setListError(String(err));
      }
    } finally {
      if (!unmountedRef.current && listSeqRef.current === seq) {
        setIsLoadingList(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadInitialData();
  }, [loadInitialData]);

  useEffect(() => {
    if (selectedQuestionId !== null && selectedQuestionId !== undefined) {
      setActiveQuestionId(selectedQuestionId);
    }
  }, [selectedQuestionId]);

  // Load full question revision + Aho-Corasick spans when activeQuestionId changes
  useEffect(() => {
    termLookupSeqRef.current += 1;
    setIsLoadingTerm(false);
    setSelectedTerm(null);
    setTermEvidence([]);
    setTermError(null);
    setDesktopRightTab((prev) => (prev === 'inspector' ? null : prev));

    if (activeQuestionId === null) {
      setDetail(null);
      return;
    }

    const seq = ++detailSeqRef.current;
    setIsLoadingDetail(true);
    setDetailError(null);
    setPickedOrdinal(null);
    setQuizChecked(false);
    setCitationStatus(null);

    void Promise.resolve(ashApi.qbankGetPreviewQuestion(activeQuestionId))
      .then((res) => {
        if (unmountedRef.current || detailSeqRef.current !== seq) {
          return;
        }
        if (!res) {
          setDetail(null);
          setDetailError(`Không tìm thấy câu hỏi #${activeQuestionId} ở trạng thái active.`);
        } else {
          setDetail(res);
        }
      })
      .catch((err) => {
        if (!unmountedRef.current && detailSeqRef.current === seq) {
          setDetailError(String(err));
        }
      })
      .finally(() => {
        if (!unmountedRef.current && detailSeqRef.current === seq) {
          setIsLoadingDetail(false);
        }
      });
  }, [activeQuestionId]);

  const matchedEvidenceBook = evidenceTarget
    ? (books.find((b) => b.id === evidenceTarget.bookId) ?? null)
    : null;
  const resolvedDesktopBook =
    matchedEvidenceBook ??
    (fetchedEvidenceBook && evidenceTarget && fetchedEvidenceBook.id === evidenceTarget.bookId
      ? fetchedEvidenceBook
      : null);

  // Resolve evidence book for desktop split PdfReaderPane
  useEffect(() => {
    if (!isDesktop || desktopRightTab !== 'pdf' || !evidenceTarget) {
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
          setEvidenceBookError(String(err));
        }
      })
      .finally(() => {
        if (!unmountedRef.current && evidenceBookSeqRef.current === seq) {
          setIsLoadingEvidenceBook(false);
        }
      });
  }, [isDesktop, desktopRightTab, evidenceTarget?.bookId, matchedEvidenceBook]);

  // Keep Desktop split PDFium open doc count clean
  useEffect(() => {
    const prevBookId = desktopOpenedBookIdRef.current;
    const shouldKeepOpen =
      isDesktop && desktopRightTab === 'pdf' && evidenceTarget && resolvedDesktopBook;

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
  }, [isDesktop, desktopRightTab, evidenceTarget?.bookId, resolvedDesktopBook]);

  const selectQuestion = (questionId: number) => {
    setActiveQuestionId(questionId);
    onSelectQuestionId?.(questionId);
    setListOpen(false);
  };

  const handleSelectTerm = async (canonicalTerm: string) => {
    const lookupSeq = ++termLookupSeqRef.current;
    setSelectedTerm(canonicalTerm);
    setTermError(null);
    setIsLoadingTerm(true);

    if (isDesktop) {
      setDesktopRightTab('inspector');
    } else {
      setMobileSheetOpen(false);
    }

    try {
      const items = await ashApi.knowledgeLookupTerm(canonicalTerm);
      if (unmountedRef.current || termLookupSeqRef.current !== lookupSeq) {
        return;
      }
      setTermEvidence(items);
    } catch (err) {
      if (!unmountedRef.current && termLookupSeqRef.current === lookupSeq) {
        setTermError(String(err));
      }
    } finally {
      if (!unmountedRef.current && termLookupSeqRef.current === lookupSeq) {
        setIsLoadingTerm(false);
      }
    }
  };

  const openEvidence = (
    bookId: string,
    pageIndex: number,
    highlightId?: string | null,
    bookTitle?: string | null,
  ) => {
    setCitationStatus(null);
    setEvidenceTarget({
      bookId,
      bookTitle: bookTitle ?? books.find((b) => b.id === bookId)?.title ?? null,
      pageIndex,
      highlightId: highlightId ?? null,
      seq: ++evidenceSeqRef.current,
    });
    if (isDesktop) {
      setDesktopRightTab('pdf');
      setMobileSheetOpen(false);
    } else {
      setMobileSheetOpen(true);
    }
  };

  const handleResolveCitation = async (referenceSource: string) => {
    if (!referenceSource.trim() || isResolvingCitation) {
      return;
    }
    const seq = ++citationSeqRef.current;
    setCitationStatus(null);
    setIsResolvingCitation(true);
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
        setCitationStatus(String(err));
      }
    } finally {
      if (!unmountedRef.current && citationSeqRef.current === seq) {
        setIsResolvingCitation(false);
      }
    }
  };

  const handleCloseDesktopRightPane = () => {
    const prevBookId = desktopOpenedBookIdRef.current;
    desktopOpenedBookIdRef.current = null;
    if (prevBookId && prevBookId !== activeLibraryBookIdRef.current) {
      closeBookSafely(prevBookId);
    }
    setDesktopRightTab(null);
  };

  const handleJumpToLibraryCleanly = (
    bookId: string,
    pageIndex: number,
    highlightId?: string | null,
  ) => {
    preserveDesktopBookRef.current = bookId;
    setDesktopRightTab(null);
    setMobileSheetOpen(false);
    onJumpToLibrary?.(bookId, pageIndex, highlightId ?? null);
  };

  const activeIdx = questions.findIndex((q) => q.questionId === activeQuestionId);
  const hasDesktopSplit = isDesktop && desktopRightTab !== null;
  const showOptionEvaluation = revealAnswers || quizChecked;

  if (isLoadingList && questions.length === 0 && !detail) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-6 md:px-7">
        <div
          className="rounded-xl border border-dashed p-6 text-sm"
          style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
        >
          Đang tải danh sách câu hỏi QBank...
        </div>
      </div>
    );
  }

  if (!isLoadingList && questions.length === 0 && !detail) {
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 px-4 py-6 md:px-7">
        <section
          className="flex flex-col items-start gap-3 rounded-xl border p-6"
          style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
        >
          <div className="flex items-center gap-2 text-base font-semibold">
            <Stethoscope size={18} style={{ color: 'var(--accent)' }} aria-hidden="true" />
            <span>Chưa có dữ liệu câu hỏi QBank</span>
          </div>
          <p className="m-0 text-sm" style={{ color: 'var(--text-secondary)' }}>
            {listError
              ? listError
              : 'Nhập gói GMHS v1 (.zip) trong Cài đặt để xem câu hỏi, hình SVG nội tuyến và tra cứu thuật ngữ aho-corasick từ sách giáo khoa PDF.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void loadInitialData()}
              className="secondary-btn min-h-12 md:min-h-9"
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Tải lại</span>
            </button>
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="primary-btn min-h-12 md:min-h-9"
              >
                <Settings size={14} aria-hidden="true" />
                <span>Mở Cài đặt nhập GMHS</span>
              </button>
            )}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Workbench Subbar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5 md:px-6"
        style={{
          borderColor: 'var(--border)',
          backgroundColor: 'var(--bg-card)',
        }}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setListOpen((prev) => !prev)}
            aria-expanded={listOpen}
            className={`ghost-btn min-h-12 md:min-h-9 ${listOpen ? 'is-active' : ''}`}
          >
            <List size={14} aria-hidden="true" />
            <span className="tabular-nums">Danh sách ({questions.length})</span>
          </button>

          {questions.length > 0 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={activeIdx <= 0}
                onClick={() => {
                  if (activeIdx > 0) {
                    selectQuestion(questions[activeIdx - 1].questionId);
                  }
                }}
                aria-label="Câu hỏi trước"
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border disabled:opacity-40 md:min-h-9 md:min-w-9"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              >
                <ChevronLeft size={16} aria-hidden="true" />
              </button>
              <span
                className="font-mono tabular-nums px-1.5 text-xs"
                style={{ color: 'var(--text-secondary)' }}
              >
                {activeIdx >= 0 ? `${activeIdx + 1} / ${questions.length}` : `#${activeQuestionId ?? '—'}`}
              </span>
              <button
                type="button"
                disabled={activeIdx < 0 || activeIdx >= questions.length - 1}
                onClick={() => {
                  if (activeIdx >= 0 && activeIdx < questions.length - 1) {
                    selectQuestion(questions[activeIdx + 1].questionId);
                  }
                }}
                aria-label="Câu hỏi tiếp theo"
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border disabled:opacity-40 md:min-h-9 md:min-w-9"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border)',
                  color: 'var(--text-primary)',
                }}
              >
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </div>
          )}

          {detail && (
            <span
              className="hidden truncate text-xs sm:inline"
              style={{ color: 'var(--text-secondary)' }}
            >
              {detail.moduleName} · <span className="font-mono">{detail.externalId}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setRevealAnswers((prev) => !prev);
              setQuizChecked(false);
            }}
            aria-pressed={revealAnswers}
            className={`ghost-btn min-h-12 md:min-h-9 ${revealAnswers ? 'is-active' : ''}`}
          >
            {revealAnswers ? (
              <Eye size={14} aria-hidden="true" />
            ) : (
              <EyeOff size={14} aria-hidden="true" />
            )}
            <span>{revealAnswers ? 'Đang hiện đáp án' : 'Đang ẩn đáp án'}</span>
          </button>

          {isDesktop && desktopRightTab !== null && (
            <button
              type="button"
              onClick={handleCloseDesktopRightPane}
              className="ghost-btn md:min-h-9"
            >
              <X size={14} aria-hidden="true" />
              <span>Đóng khung bên</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Question Picker Drawer */}
      {listOpen && questions.length > 0 && (
        <div
          className="max-h-72 overflow-y-auto border-b px-4 py-3 md:px-6"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--bg-recessed)',
          }}
        >
          <div className="mx-auto grid max-w-6xl gap-2 md:grid-cols-2 lg:grid-cols-3">
            {questions.map((item) => {
              const selected = item.questionId === activeQuestionId;
              return (
                <button
                  key={item.questionId}
                  type="button"
                  onClick={() => selectQuestion(item.questionId)}
                  className="flex min-h-12 flex-col gap-1 rounded-xl border p-3 text-left transition-colors"
                  style={{
                    background: selected ? 'var(--active-pill-bg)' : 'var(--bg-card)',
                    borderColor: selected ? 'var(--accent)' : 'var(--border)',
                    boxShadow: selected ? 'var(--active-pill-shadow)' : undefined,
                  }}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-medium" style={{ color: 'var(--accent)' }}>
                      {item.externalId}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {item.hasSvg && (
                        <span className="keycap">SVG</span>
                      )}
                      <span
                        className="font-mono tabular-nums text-[11px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        #{item.questionId}
                      </span>
                    </div>
                  </div>
                  <div className="truncate text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                    {item.moduleName} · {item.lessonName}
                  </div>
                  <div className="line-clamp-2 text-xs" style={{ color: 'var(--text-secondary)' }}>
                    {item.stemExcerpt}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Content: Question Detail + Optional Desktop Right Split Pane */}
      <div
        className={`grid min-h-0 flex-1 ${
          hasDesktopSplit ? 'md:grid-cols-[minmax(0,1.15fr)_minmax(340px,0.95fr)]' : 'grid-cols-1'
        }`}
      >
        {/* Question Reading Pane */}
        <section
          aria-label="Nội dung câu hỏi QBank"
          className="min-h-0 overflow-y-auto px-4 py-5 md:px-7"
        >
          <div className="mx-auto flex max-w-[68ch] flex-col gap-5 pb-20 md:pb-8">
            {detailError && (
              <div
                className="rounded-xl border p-4 text-xs"
                style={{
                  borderColor: 'var(--danger)',
                  backgroundColor: 'var(--danger-soft)',
                  color: 'var(--danger)',
                }}
              >
                {detailError}
              </div>
            )}

            {isLoadingDetail && !detail ? (
              <div
                className="rounded-xl border border-dashed p-6 text-sm"
                style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
              >
                Đang nạp nội dung câu hỏi và chỉ mục thuật ngữ...
              </div>
            ) : detail ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span
                      className="font-mono rounded-md border px-2 py-0.5 font-medium"
                      style={{
                        borderColor: 'var(--border-strong)',
                        backgroundColor: 'var(--bg-card)',
                        color: 'var(--text-primary)',
                      }}
                    >
                      {detail.externalId}
                    </span>
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {detail.moduleName} · {detail.lessonName}
                    </span>
                  </div>

                  <span
                    className="font-mono tabular-nums text-xs"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    Độ khó {detail.difficulty} · Rev #{detail.revisionId}
                  </span>
                </div>

                {/* Stem with Aho-Corasick Term Links */}
                <div
                  className="rounded-xl border p-4 md:p-5"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border)',
                  }}
                >
                  <p
                    className="reading-copy m-0 text-[15px] leading-6 md:text-base md:leading-7"
                    style={{ color: 'var(--text-primary)' }}
                  >
                    <TermHighlightedText
                      text={detail.stem}
                      spans={detail.stemTermSpans}
                      selectedTerm={selectedTerm}
                      onSelectTerm={(term) => void handleSelectTerm(term)}
                    />
                  </p>
                  {detail.stemTermSpans.length > 0 && (
                    <p
                      className="mt-2.5 mb-0 text-[11px]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      Bấm vào thuật ngữ gạch chân để tra cứu dẫn chứng cá nhân từ tủ sách và thẻ ghi nhớ.
                    </p>
                  )}
                </div>

                {/* SVG Stem Media via https://ashmedia.localhost/svg/... */}
                {detail.media.length > 0 && (
                  <div className="flex flex-col gap-3">
                    {detail.media.map((media) => {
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
                              alt={media.caption || `Hình minh họa ${detail.externalId}`}
                              width={media.width}
                              height={media.height}
                              className="mx-auto h-auto max-w-full rounded-lg border"
                              style={{ borderColor: 'var(--border)' }}
                            />
                          ) : (
                            <div
                              className="rounded-lg border p-3 text-xs"
                              style={{
                                borderColor: 'var(--danger)',
                                color: 'var(--danger)',
                              }}
                            >
                              {built.error}
                            </div>
                          )}
                          {media.caption && (
                            <figcaption
                              className="text-center text-xs"
                              style={{ color: 'var(--text-secondary)' }}
                            >
                              {media.caption}
                            </figcaption>
                          )}
                        </figure>
                      );
                    })}
                  </div>
                )}

                {/* Answer Options */}
                <div className="flex flex-col gap-2" role="list" aria-label="Các lựa chọn trả lời">
                  {detail.options.map((opt) => {
                    const isPicked = pickedOrdinal === opt.ordinal;
                    let borderColor = 'var(--border)';
                    let bgColor = 'var(--bg-card)';
                    if (showOptionEvaluation) {
                      if (opt.isCorrect) {
                        borderColor = 'var(--ok)';
                        bgColor = 'var(--ok-soft)';
                      } else if (isPicked) {
                        borderColor = 'var(--danger)';
                        bgColor = 'var(--danger-soft)';
                      }
                    } else if (isPicked) {
                      borderColor = 'var(--accent)';
                      bgColor = 'var(--bg-raised)';
                    }

                    return (
                      <div
                        key={opt.ordinal}
                        role="listitem"
                        className="flex flex-col gap-2 rounded-xl border p-3.5 transition-colors"
                        style={{ borderColor, backgroundColor: bgColor }}
                      >
                        <button
                          type="button"
                          disabled={showOptionEvaluation}
                          onClick={() => setPickedOrdinal(opt.ordinal)}
                          className="flex min-h-12 w-full items-start gap-3 text-left md:min-h-0"
                        >
                          <span className="keycap mt-0.5 shrink-0">{opt.optionLabel}</span>
                          <span
                            className="min-w-0 flex-1 text-sm"
                            style={{ color: 'var(--text-primary)' }}
                          >
                            {opt.optionText}
                          </span>
                          {showOptionEvaluation && opt.isCorrect && (
                            <Check
                              size={16}
                              style={{ color: 'var(--ok)', flexShrink: 0 }}
                              aria-label="Đáp án đúng"
                            />
                          )}
                        </button>

                        {showOptionEvaluation && opt.rationale && (
                          <p
                            className="m-0 border-t pt-2 text-xs leading-5"
                            style={{
                              borderColor: 'var(--border)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            {opt.rationale}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {!showOptionEvaluation && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setQuizChecked(true)}
                      className="primary-btn min-h-12 md:min-h-9"
                    >
                      Kiểm tra đáp án
                    </button>
                  </div>
                )}

                {/* Key Learning Point, Attending Tip & Textbook Citation */}
                {showOptionEvaluation && (
                  <div
                    className="flex flex-col gap-3 rounded-xl border p-4 md:p-5"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: 'var(--border)',
                    }}
                  >
                    {detail.keyLearningPoint && (
                      <div className="flex flex-col gap-1">
                        <span
                          className="text-xs font-medium"
                          style={{ color: 'var(--accent)' }}
                        >
                          Điểm cốt lõi ghi nhớ
                        </span>
                        <p
                          className="reading-copy m-0 text-sm leading-6"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          <TermHighlightedText
                            text={detail.keyLearningPoint}
                            spans={detail.keyLearningTermSpans}
                            selectedTerm={selectedTerm}
                            onSelectTerm={(term) => void handleSelectTerm(term)}
                          />
                        </p>
                      </div>
                    )}

                    {detail.attendingTip && (
                      <div
                        className="rounded-lg border p-3 text-xs leading-5"
                        style={{
                          borderColor: 'var(--border)',
                          backgroundColor: 'var(--bg-page)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        <span
                          className="font-medium"
                          style={{ color: 'var(--text-primary)' }}
                        >
                          Lưu ý lâm sàng:{' '}
                        </span>
                        {detail.attendingTip}
                      </div>
                    )}

                    {detail.referenceSource && (
                      <div
                        className="flex flex-col gap-2 border-t pt-3"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className="text-xs"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            Nguồn tham chiếu sách gốc
                          </span>
                          <button
                            type="button"
                            data-testid="qbank-citation-btn"
                            disabled={isResolvingCitation}
                            onClick={() => void handleResolveCitation(detail.referenceSource)}
                            className="secondary-btn min-h-12 px-3 text-xs disabled:opacity-50 md:h-9 md:min-h-9"
                          >
                            <BookOpen size={14} aria-hidden="true" />
                            <span>
                              {isResolvingCitation
                                ? 'Đang định vị trang PDF...'
                                : detail.referenceSource}
                            </span>
                          </button>
                        </div>

                        {citationStatus && (
                          <p
                            className="m-0 text-xs"
                            style={{ color: 'var(--warn)' }}
                          >
                            {citationStatus}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : null}
          </div>
        </section>

        {/* Desktop Split Right Column (>= 768px): TermInspectorCard OR PdfReaderPane */}
        {hasDesktopSplit && (
          <aside
            aria-label="Khung tra cứu thuật ngữ và sách gốc"
            className="hidden min-h-0 flex-col border-l md:flex"
            style={{
              borderColor: 'var(--border)',
              backgroundColor: 'var(--bg-sidebar)',
            }}
          >
            <div
              className="flex items-center justify-between gap-2 border-b px-3 py-2"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--bg-recessed)',
              }}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                {selectedTerm && (
                  <button
                    type="button"
                    onClick={() => setDesktopRightTab('inspector')}
                    aria-pressed={desktopRightTab === 'inspector'}
                    className={`ghost-btn md:h-8 ${desktopRightTab === 'inspector' ? 'is-active' : ''}`}
                  >
                    <span className="truncate">Thuật ngữ · {selectedTerm}</span>
                  </button>
                )}
                {evidenceTarget && (
                  <button
                    type="button"
                    onClick={() => setDesktopRightTab('pdf')}
                    aria-pressed={desktopRightTab === 'pdf'}
                    className={`ghost-btn md:h-8 ${desktopRightTab === 'pdf' ? 'is-active' : ''}`}
                  >
                    <BookOpen size={13} aria-hidden="true" />
                    <span className="tabular-nums truncate">
                      Sách PDF · tr. {evidenceTarget.pageIndex + 1}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {desktopRightTab === 'pdf' && evidenceTarget && onJumpToLibrary && (
                  <button
                    type="button"
                    onClick={() =>
                      handleJumpToLibraryCleanly(
                        evidenceTarget.bookId,
                        evidenceTarget.pageIndex,
                        evidenceTarget.highlightId,
                      )
                    }
                    className="ghost-btn md:h-8"
                    title="Mở toàn màn hình trong Thư viện PDF"
                  >
                    <ExternalLink size={13} aria-hidden="true" />
                    <span>Thư viện</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCloseDesktopRightPane}
                  aria-label="Đóng khung tra cứu bên cạnh"
                  className="ghost-btn md:h-8 md:px-2"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {desktopRightTab === 'inspector' && selectedTerm ? (
                <TermInspectorCard
                  term={selectedTerm}
                  items={termEvidence}
                  isLoading={isLoadingTerm}
                  errorMessage={termError}
                  onOpenEvidence={(bookId, pageIndex, highlightId) =>
                    openEvidence(bookId, pageIndex, highlightId)
                  }
                  onOpenInLibrary={
                    onJumpToLibrary ? handleJumpToLibraryCleanly : undefined
                  }
                  onClose={handleCloseDesktopRightPane}
                />
              ) : desktopRightTab === 'pdf' && evidenceTarget ? (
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
                  <div className="h-full min-h-[480px]">
                    <PdfReaderPane
                      book={resolvedDesktopBook}
                      compact={true}
                      jumpToPage={evidenceTarget.pageIndex}
                      jumpSeq={evidenceTarget.seq}
                      activeHighlightId={evidenceTarget.highlightId ?? null}
                      onError={(msg) => setEvidenceBookError(msg)}
                    />
                  </div>
                )
              ) : null}
            </div>
          </aside>
        )}
      </div>

      {/* Mobile Bottom Popover Card (< 768px) */}
      {!isDesktop && selectedTerm !== null && !mobileSheetOpen && (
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
            onClose={() => setSelectedTerm(null)}
          />
        </div>
      )}

      {/* Mobile 72% Bottom Evidence Sheet (< 768px) */}
      <MobileEvidenceSheet
        isOpen={!isDesktop && mobileSheetOpen}
        target={evidenceTarget}
        books={books}
        activeLibraryBookId={activeLibraryBookId}
        onClose={() => setMobileSheetOpen(false)}
        onOpenInLibrary={onJumpToLibrary ? handleJumpToLibraryCleanly : undefined}
      />
    </div>
  );
}
