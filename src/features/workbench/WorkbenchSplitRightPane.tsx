import { useLayoutEffect, useRef, useState } from 'react';
import { openModal } from '../../app/useModal';
import { MIN_QUESTION, type splitLayout } from './workbenchHelpers';
import { ArrowLeftRight, BookOpen, ExternalLink, X } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent, RefObject } from 'react';
import type {
  FlashcardRecord,
  LibraryBook,
  TermEvidenceItem,
} from '../../lib/tauriApi';
import { type InlineClozeDraft, InlineClozeDrawer, type InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import type { EvidenceTarget } from '../knowledge/MobileEvidenceSheet';
import { TermInspectorCard } from '../knowledge/TermInspectorCard';
import type { HighlightDraftStore } from '../library/PdfAnnotationSidebar';
import { type PdfHighlightClozeTarget, PdfReaderPane } from '../library/PdfReaderPane';

export interface WorkbenchSplitRightPaneProps {
  showDesktopSplit: boolean;
  isSideBySideSplit: boolean;
  layout: ReturnType<typeof splitLayout>;
  onResize: (percent: number) => void;
  splitSwapped: boolean;
  isDraggingSplitter: boolean;
  rightTab: 'pdf' | 'inspector';
  selectedTerm: string | null;
  termEvidence: TermEvidenceItem[];
  isLoadingTerm: boolean;
  termError: string | null;
  evidenceTarget: EvidenceTarget | null;
  evidenceBookError: string | null;
  isLoadingEvidenceBook: boolean;
  resolvedDesktopBook: LibraryBook | null;
  books: LibraryBook[];
  inlineClozeSeed: InlineClozeSeed | null;
  clozeDraftRef?: RefObject<InlineClozeDraft | null>;
  draftStore: HighlightDraftStore;
  hasJumpToLibrary: boolean;
  hasOpenLibrary: boolean;
  onSplitterPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onChangeRightTab: (tab: 'pdf' | 'inspector') => void;
  onToggleSplitSwapped: () => void;
  onJumpToLibraryCleanly: (
    bookId: string,
    pageIndex: number,
    highlightId?: string | null,
  ) => void;
  onCloseSplitPane: () => void;
  onOpenEvidence: (
    bookId: string,
    pageIndex: number,
    highlightId?: string | null,
    bookTitle?: string | null,
  ) => void;
  onCreateFlashcardFromTerm: (term: string, item?: TermEvidenceItem) => void;
  onCreateClozeFromPdfHighlight: (target: PdfHighlightClozeTarget) => void;
  onEvidencePageChange?: (seq: number, pageIndex: number) => void;
  onPdfError: (message: string) => void;
  onOpenLibraryAndCloseSplit: () => void;
  onCloseInlineCloze: () => void;
  onSavedInlineCard?: (card: FlashcardRecord) => void;
}

export function WorkbenchSplitRightPane({
  showDesktopSplit,
  isSideBySideSplit,
  layout,
  onResize,
  splitSwapped,
  isDraggingSplitter,
  rightTab,
  selectedTerm,
  termEvidence,
  isLoadingTerm,
  termError,
  evidenceTarget,
  evidenceBookError,
  isLoadingEvidenceBook,
  resolvedDesktopBook,
  books,
  inlineClozeSeed,
  clozeDraftRef,
  draftStore,
  hasJumpToLibrary,
  hasOpenLibrary,
  onSplitterPointerDown,
  onChangeRightTab,
  onToggleSplitSwapped,
  onJumpToLibraryCleanly,
  onCloseSplitPane,
  onOpenEvidence,
  onCreateFlashcardFromTerm,
  onCreateClozeFromPdfHighlight,
  onEvidencePageChange,
  onPdfError,
  onOpenLibraryAndCloseSplit,
  onCloseInlineCloze,
  onSavedInlineCard,
}: WorkbenchSplitRightPaneProps) {
  const panel = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<{ seq: number; index: number }>();
  const currentPage = page && page.seq === evidenceTarget?.seq ? page.index : evidenceTarget?.pageIndex;
  const [resumeSeq, setResumeSeq] = useState<number>();
  useLayoutEffect(() => {
    if (!showDesktopSplit || rightTab !== 'pdf') {
      setResumeSeq(currentPage !== evidenceTarget?.pageIndex ? evidenceTarget?.seq : undefined);
    }
  }, [showDesktopSplit, rightTab, currentPage, evidenceTarget]);

  useLayoutEffect(() => {
    const el = panel.current;
    if (!showDesktopSplit || !el) return;
    el.style.width = isSideBySideSplit ? `${layout.source}px` : '';
    el.style.order = splitSwapped ? '1' : '3';
  }, [showDesktopSplit, isSideBySideSplit, layout.source, splitSwapped]);

  useLayoutEffect(() => {
    const el = panel.current;
    if (!showDesktopSplit || !el) return;
    if (!isSideBySideSplit) return openModal(el);
    el.open = true;
    return () => { el.open = false; };
  }, [showDesktopSplit, isSideBySideSplit]);

  if (!showDesktopSplit) {
    return null;
  }

  // Kéo tay có thể dừng ở bề rộng bất kỳ. Ô chọn ghi mức gần nhất.
  const widths = [MIN_QUESTION, Math.round((MIN_QUESTION + layout.max) / 2), layout.max];
  const distances = widths.map((px) => Math.abs(px - layout.question));
  const nearestWidth = distances.indexOf(Math.min(...distances));

  return (
    <>
      {isSideBySideSplit && (layout.canResize ? (
        <div
          className={`splitter ${isDraggingSplitter ? 'is-dragging' : ''}`}
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Điều chỉnh độ rộng câu hỏi"
          aria-valuenow={layout.question}
          aria-valuemin={MIN_QUESTION}
          aria-valuemax={layout.max}
          aria-valuetext={`${layout.question} px`}
          onPointerDown={onSplitterPointerDown}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return;
            const step = (splitSwapped ? -1 : 1) * (e.shiftKey ? 1 : 16);
            const next = {
              Home: MIN_QUESTION,
              End: layout.max,
              ArrowLeft: layout.question - step,
              ArrowRight: layout.question + step,
            }[e.key];
            if (next === undefined) return;
            e.preventDefault();
            e.stopPropagation();
            onResize((100 * Math.max(MIN_QUESTION, Math.min(layout.max, next))) / layout.available);
          }}
        />
      ) : (
        <div className="split-gap" aria-hidden="true" />
      ))}
      <dialog
        ref={panel}
        className={`split-pane ${isSideBySideSplit ? 'is-docked' : 'source-sheet'}`}
        onCancel={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          onCloseSplitPane();
        }}
        aria-label="Khung sách PDF và thuật ngữ"
      >
        <div className="split-head">
          <div className="split-tabs">
            {(() => {
              const bookTitle = evidenceTarget?.bookTitle ?? 'Sách PDF';
              const pageSuffix = evidenceTarget ? ` · tr. ${(currentPage ?? 0) + 1}` : '';
              const fullBookLabel = `${bookTitle}${pageSuffix}`;
              return (
                <button
                  type="button"
                  title={fullBookLabel}
                  aria-label={fullBookLabel}
                  aria-pressed={rightTab === 'pdf'}
                  onClick={() => onChangeRightTab('pdf')}
                  className={`ash-btn split-book-tab${rightTab === 'pdf' ? ' is-active' : ''}`}
                  data-variant="secondary"
                  data-size="sm"
                >
                  <BookOpen size={12} aria-hidden="true" />
                  <span className="min-w-0">
                    {bookTitle}
                    {pageSuffix && <span className="tabular-nums">{pageSuffix}</span>}
                  </span>
                </button>
              );
            })()}
            <button
              type="button"
              title={selectedTerm ? `Thuật ngữ, ${selectedTerm}` : 'Thuật ngữ'}
              aria-pressed={rightTab === 'inspector'}
              onClick={() => onChangeRightTab('inspector')}
              className={`ash-btn split-term-tab${rightTab === 'inspector' ? ' is-active' : ''}`}
              data-variant="secondary"
              data-size="sm"
            >
              <span className="truncate">
                {selectedTerm ? `Thuật ngữ, ${selectedTerm}` : 'Thuật ngữ'}
              </span>
            </button>
          </div>

          <div className="split-controls">
            {isSideBySideSplit && layout.canResize && (
              <select
                className="split-size"
                aria-label="Đặt độ rộng câu hỏi"
                value={nearestWidth}
                onChange={(e) => onResize((widths[Number(e.target.value)] * 100) / layout.available)}
              >
                {['Hẹp', 'Vừa', 'Rộng'].map((label, index) => (
                  <option key={label} value={index}>{label}</option>
                ))}
              </select>
            )}
            {isSideBySideSplit && (
              <button
                type="button"
                onClick={onToggleSplitSwapped}
                aria-label="Đổi bên"
                title="Đổi bên (Alt+S)"
                className="ash-btn"
                data-variant="secondary"
                data-size="sm"
              >
                <ArrowLeftRight size={12} aria-hidden="true" />
              </button>
            )}
            {rightTab === 'pdf' && evidenceTarget && hasJumpToLibrary && (
              <button
                type="button"
                onClick={() =>
                  onJumpToLibraryCleanly(
                    evidenceTarget.bookId,
                    currentPage ?? evidenceTarget.pageIndex,
                    currentPage === evidenceTarget.pageIndex ? evidenceTarget.highlightId : null,
                  )
                }
                className="ash-btn"
                data-variant="secondary"
                data-size="sm"
                aria-label="Mở trong Thư viện"
                title="Mở toàn màn hình trong Thư viện"
              >
                <ExternalLink size={12} aria-hidden="true" />
                <span className="split-library-label">Thư viện</span>
              </button>
            )}
            <button
              type="button"
              data-initial-focus
              onClick={onCloseSplitPane}
              aria-label={isSideBySideSplit ? 'Đóng khung bên cạnh' : 'Đóng khung bằng chứng'}
              className="ash-btn"
              data-variant="secondary"
              data-size="sm"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="split-body" data-tab={rightTab}>
          {rightTab === 'inspector' ? (
            selectedTerm ? (
              <TermInspectorCard
                term={selectedTerm}
                items={termEvidence}
                isLoading={isLoadingTerm}
                errorMessage={termError}
                onOpenEvidence={(bookId, pageIndex, highlightId) =>
                  onOpenEvidence(bookId, pageIndex, highlightId)
                }
                onOpenInLibrary={hasJumpToLibrary ? onJumpToLibraryCleanly : undefined}
                onCreateFlashcardFromTerm={onCreateFlashcardFromTerm}
                onClose={onCloseSplitPane}
              />
            ) : (
              <div className="study-empty-box text-label">
                Bấm vào thuật ngữ gạch chân trong đề bài hoặc lời giải để tra cứu dẫn chứng từ highlight và thẻ ghi nhớ của bạn.
              </div>
            )
          ) : evidenceTarget ? (
            evidenceBookError ? (
              <div className="study-alert text-label" role="alert">
                {evidenceBookError}
              </div>
            ) : isLoadingEvidenceBook || !resolvedDesktopBook ? (
              <div className="study-empty-box text-label">
                Đang mở sách giáo khoa PDF...
              </div>
            ) : (
              <div className="flex h-full min-h-0 flex-col">
                {evidenceTarget.pageNotice &&
                  (currentPage ?? evidenceTarget.pageIndex) === evidenceTarget.pageIndex && (
                    <div
                      role="status"
                      className="evidence-approx-notice shrink-0 border-b px-3 py-1.5 text-label"
                    >
                      <span>{evidenceTarget.pageNotice}</span>
                    </div>
                  )}
                <div className="min-h-0 flex-1">
                  <PdfReaderPane
                    book={resolvedDesktopBook}
                    compact={true}
                    draftStore={draftStore}
                    onCurrentPageChange={(index) => {
                      setPage({ seq: evidenceTarget.seq, index });
                      onEvidencePageChange?.(evidenceTarget.seq, index);
                    }}
                    jumpToPage={resumeSeq === evidenceTarget.seq ? null : evidenceTarget.pageIndex}
                    jumpSeq={evidenceTarget.seq}
                    activeHighlightId={evidenceTarget.highlightId ?? null}
                    onCreateClozeFromHighlight={onCreateClozeFromPdfHighlight}
                    onError={onPdfError}
                  />
                </div>
              </div>
            )
          ) : (
            <div className="study-empty-box flex flex-col items-start gap-3 text-label">
              {books.length === 0 ? (
                <>
                  <span>
                    Chưa có sách PDF trong tủ sách. Hãy nhập sách PDF (Miller&apos;s, Morgan &amp; Mikhail, MGH, Oxford...) trong Thư viện để đọc song song tại đây.
                  </span>
                  {hasOpenLibrary && (
                    <button
                      type="button"
                      onClick={onOpenLibraryAndCloseSplit}
                      className="ash-btn"
                      data-variant="secondary"
                      data-size="sm"
                    >
                      <BookOpen size={12} aria-hidden="true" />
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
                        onClick={() => onOpenEvidence(b.id, 0, null, b.title)}
                        className="ash-btn"
                      data-variant="secondary"
                      data-size="sm"
                      >
                        <BookOpen size={12} aria-hidden="true" />
                        <span className="truncate max-w-52">{b.title}</span>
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
            draftRef={clozeDraftRef}
            onClose={onCloseInlineCloze}
            onSaved={onSavedInlineCard}
          />
        )}
      </dialog>
    </>
  );
}
