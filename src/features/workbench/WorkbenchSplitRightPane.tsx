import { useLayoutEffect, useRef, useState } from 'react';
import { openModal } from '../../app/useModal';
import { MIN_QUESTION, type splitLayout } from './workbenchHelpers';
import { ArrowLeftRight, BookOpen, ExternalLink, X } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type {
  FlashcardRecord,
  LibraryBook,
  QBankPreviewDetail,
  StudySessionStateDto,
  TermEvidenceItem,
} from '../../lib/tauriApi';
import { InlineClozeDrawer, type InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import type { EvidenceTarget } from '../knowledge/MobileEvidenceSheet';
import { TermInspectorCard } from '../knowledge/TermInspectorCard';
import { type PdfHighlightClozeTarget, PdfReaderPane } from '../library/PdfReaderPane';
import { WorkbenchExplanationPanel } from './WorkbenchExplanationPanel';
import { type WorkbenchViewMode, formatOptionLetter } from './workbenchHelpers';

export interface WorkbenchSplitRightPaneProps {
  showDesktopSplit: boolean;
  isSideBySideSplit: boolean;
  layout: ReturnType<typeof splitLayout>;
  onResize: (percent: number) => void;
  splitSwapped: boolean;
  isDraggingSplitter: boolean;
  rightTab: 'explanation' | 'pdf' | 'inspector';
  isRevealed: boolean;
  viewMode: WorkbenchViewMode;
  activeItem: StudySessionStateDto['activeItem'] | null;
  selectedOptionOrdinal: number | null;
  showClues: boolean;
  previewDetail: QBankPreviewDetail | null;
  previewPickedOrdinal: number | null;
  selectedTerm: string | null;
  termEvidence: TermEvidenceItem[];
  isLoadingTerm: boolean;
  termError: string | null;
  citationStatus: string | null;
  resolvingCitationSource: string | null;
  isResolvingCitation: boolean;
  evidenceTarget: EvidenceTarget | null;
  evidenceBookError: string | null;
  isLoadingEvidenceBook: boolean;
  resolvedDesktopBook: LibraryBook | null;
  books: LibraryBook[];
  inlineClozeSeed: InlineClozeSeed | null;
  linkedCards?: readonly FlashcardRecord[];
  explanationContextKey?: string;
  explanationTierOtherOpen?: boolean;
  explanationTierDetailOpen?: boolean;
  onToggleExplanationTier?: (expectedKey: string, tier: 'other' | 'detail', open: boolean) => void;
  hasJumpToLibrary: boolean;
  hasOpenLibrary: boolean;
  onSplitterPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onChangeRightTab: (tab: 'explanation' | 'pdf' | 'inspector') => void;
  onToggleSplitSwapped: () => void;
  onJumpToLibraryCleanly: (
    bookId: string,
    pageIndex: number,
    highlightId?: string | null,
  ) => void;
  onCloseSplitPane: () => void;
  onSelectTerm: (term: string) => void;
  onResolveCitation: (source: string) => void;
  onOpenEvidence: (
    bookId: string,
    pageIndex: number,
    highlightId?: string | null,
    bookTitle?: string | null,
  ) => void;
  onOpenCreateCard?: () => void;
  onOpenLinkedCard?: (cardId: string) => void;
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
  isRevealed,
  viewMode,
  activeItem,
  selectedOptionOrdinal,
  showClues,
  previewDetail,
  previewPickedOrdinal,
  selectedTerm,
  termEvidence,
  isLoadingTerm,
  termError,
  citationStatus,
  resolvingCitationSource,
  isResolvingCitation,
  evidenceTarget,
  evidenceBookError,
  isLoadingEvidenceBook,
  resolvedDesktopBook,
  books,
  inlineClozeSeed,
  linkedCards = [],
  explanationContextKey,
  explanationTierOtherOpen,
  explanationTierDetailOpen,
  onToggleExplanationTier,
  hasJumpToLibrary,
  hasOpenLibrary,
  onSplitterPointerDown,
  onChangeRightTab,
  onToggleSplitSwapped,
  onJumpToLibraryCleanly,
  onCloseSplitPane,
  onSelectTerm,
  onResolveCitation,
  onOpenEvidence,
  onOpenCreateCard,
  onOpenLinkedCard,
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
  // Mở lại cùng nguồn sau khi lật trang dùng vị trí reader đã lưu.
  // Một lần bấm trích dẫn mới luôn ưu tiên trang của trích dẫn.
  const [resumeSeq, setResumeSeq] = useState<number>();
  useLayoutEffect(() => {
    if (!showDesktopSplit || rightTab !== 'pdf') {
      setResumeSeq(currentPage !== evidenceTarget?.pageIndex ? evidenceTarget?.seq : undefined);
    }
  }, [showDesktopSplit, rightTab, currentPage, evidenceTarget]);
  // Giữ nguyên cây PDF và lịch sử khi chuyển giữa khung ghim và hộp thoại.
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

  const effectiveRightTab = rightTab === 'explanation' && !isRevealed ? 'pdf' : rightTab;

  return (
    <>
      {isSideBySideSplit && (layout.canResize ? (
        <div
          className={`splitter ${isDraggingSplitter ? 'is-dragging' : ''}`}
          style={{ order: 2 }} role="separator" tabIndex={0}
          aria-orientation="vertical" aria-label="Điều chỉnh độ rộng câu hỏi"
          aria-valuenow={layout.question} aria-valuemin={MIN_QUESTION} aria-valuemax={layout.max}
          aria-valuetext={`${layout.question} px`}
          onPointerDown={onSplitterPointerDown}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return;
            const step = (splitSwapped ? -1 : 1) * (e.shiftKey ? 1 : 16);
            const next = { Home: MIN_QUESTION, End: layout.max,
              ArrowLeft: layout.question - step, ArrowRight: layout.question + step }[e.key];
            if (next === undefined) return;
            e.preventDefault();
            e.stopPropagation();
            onResize(100 * Math.max(MIN_QUESTION, Math.min(layout.max, next)) / layout.available);
          }}
        />
      ) : <div className="split-gap" aria-hidden="true" />)}
      <dialog
        ref={panel}
        className={`split-pane ${isSideBySideSplit ? 'is-docked' : 'source-sheet'}`}
        onCancel={e => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          onCloseSplitPane();
        }}
        style={{
          width: isSideBySideSplit ? layout.source : undefined,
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
                onClick={() => onChangeRightTab('explanation')}
                className={`ghost-btn shrink-0 md:h-7 ${effectiveRightTab === 'explanation' ? 'is-active' : ''}`}
              >
                <span>Giải thích</span>
              </button>
            )}
            <button
              type="button"
              title={evidenceTarget?.bookTitle ?? 'Sách PDF'}
              aria-pressed={effectiveRightTab === 'pdf'}
              onClick={() => onChangeRightTab('pdf')}
              className={`ghost-btn md:h-7 ${effectiveRightTab === 'pdf' ? 'is-active' : ''}`}
            >
              <BookOpen size={13} aria-hidden="true" />
              <span className="tabular-nums truncate">
                {evidenceTarget
                  ? `${evidenceTarget.bookTitle ?? 'Sách PDF'} · tr. ${(currentPage ?? 0) + 1}`
                  : 'Sách PDF'}
              </span>
            </button>
            <button
              type="button"
              aria-pressed={effectiveRightTab === 'inspector'}
              onClick={() => onChangeRightTab('inspector')}
              className={`ghost-btn max-w-32 shrink-0 md:h-7 ${effectiveRightTab === 'inspector' ? 'is-active' : ''}`}
            >
              <span className="truncate">
                {selectedTerm ? `Thuật ngữ · ${selectedTerm}` : 'Thuật ngữ'}
              </span>
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {isSideBySideSplit && layout.canResize && (
              <select className="split-size" aria-label="Đặt độ rộng câu hỏi"
                value={layout.question}
                onChange={e => onResize(Number(e.target.value) * 100 / layout.available)}>
                {Array.from(new Set([MIN_QUESTION, layout.question, layout.max,
                  ...[0.4, 0.5, 0.6].map(k => Math.round(k * layout.available))
                    .filter(v => v > MIN_QUESTION && v < layout.max),
                ])).sort((a, b) => a - b).map(px =>
                  <option key={px} value={px}>{px} px</option>)}
              </select>
            )}
            {isSideBySideSplit && (
              <button
                type="button"
                onClick={onToggleSplitSwapped}
                aria-label="Đổi bên"
                title="Đổi bên (Alt+S)"
                className="ghost-btn md:h-7 md:px-2"
              >
                <ArrowLeftRight size={13} aria-hidden="true" />
              </button>
            )}
            {effectiveRightTab === 'pdf' && evidenceTarget && hasJumpToLibrary && (
              <button
                type="button"
                onClick={() =>
                  onJumpToLibraryCleanly(
                    evidenceTarget.bookId,
                    currentPage ?? evidenceTarget.pageIndex,
                    currentPage === evidenceTarget.pageIndex ? evidenceTarget.highlightId : null,
                  )
                }
                className="ghost-btn md:h-7"
                aria-label="Mở trong Thư viện"
                title="Mở toàn màn hình trong Thư viện PDF"
              >
                <ExternalLink size={13} aria-hidden="true" />
                <span className="split-library-label">Thư viện</span>
              </button>
            )}
            <button
              type="button"
              data-initial-focus
              onClick={onCloseSplitPane}
              aria-label={isSideBySideSplit ? "Đóng khung bên cạnh" : "Đóng khung bằng chứng"}
              className="ghost-btn md:h-7 md:px-2"
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="split-body" data-tab={effectiveRightTab}>
          {effectiveRightTab === 'explanation' && isRevealed ? (
            viewMode === 'session' && activeItem ? (
              <WorkbenchExplanationPanel
                verdict={{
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
                }}
                attendingTip={activeItem.attendingTip}
                keyLearningPoint={activeItem.keyLearningPoint}
                keyLearningTermSpans={activeItem.keyLearningTermSpans}
                keyInfoPhrases={activeItem.keyInfoPhrases}
                showCluesFlag={showClues}
                options={activeItem.options}
                pickedOrdinal={selectedOptionOrdinal}
                referenceSource={activeItem.referenceSource}
                allowSidePopButton={false}
                questionKey={explanationContextKey ?? `session:${activeItem.questionId}`}
                tierOtherOpen={explanationTierOtherOpen}
                tierDetailOpen={explanationTierDetailOpen}
                onToggleTier={onToggleExplanationTier}
                linkedCards={linkedCards}
                selectedTerm={selectedTerm}
                citationStatus={citationStatus}
                resolvingCitationSource={resolvingCitationSource}
                isResolvingCitation={isResolvingCitation}
                onOpenInRightColumn={() => onChangeRightTab('explanation')}
                onOpenCreateCard={onOpenCreateCard}
                onOpenLinkedCard={onOpenLinkedCard}
                onSelectTerm={onSelectTerm}
                onResolveCitation={onResolveCitation}
              />
            ) : previewDetail ? (
              <WorkbenchExplanationPanel
                verdict={null}
                attendingTip={previewDetail.attendingTip}
                keyLearningPoint={previewDetail.keyLearningPoint}
                keyLearningTermSpans={previewDetail.keyLearningTermSpans}
                keyInfoPhrases={[]}
                showCluesFlag={false}
                options={previewDetail.options}
                pickedOrdinal={previewPickedOrdinal}
                referenceSource={previewDetail.referenceSource}
                allowSidePopButton={false}
                questionKey={explanationContextKey ?? `preview:${previewDetail.questionId}`}
                tierOtherOpen={explanationTierOtherOpen}
                tierDetailOpen={explanationTierDetailOpen}
                onToggleTier={onToggleExplanationTier}
                linkedCards={linkedCards}
                selectedTerm={selectedTerm}
                citationStatus={citationStatus}
                resolvingCitationSource={resolvingCitationSource}
                isResolvingCitation={isResolvingCitation}
                onOpenInRightColumn={() => onChangeRightTab('explanation')}
                onOpenCreateCard={onOpenCreateCard}
                onOpenLinkedCard={onOpenLinkedCard}
                onSelectTerm={onSelectTerm}
                onResolveCitation={onResolveCitation}
              />
            ) : null
          ) : effectiveRightTab === 'inspector' ? (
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
              <div className="h-full min-h-0">
                <PdfReaderPane
                  book={resolvedDesktopBook}
                  compact={true}
                  onCurrentPageChange={index => {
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
                  {hasOpenLibrary && (
                    <button
                      type="button"
                      onClick={onOpenLibraryAndCloseSplit}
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
                        onClick={() => onOpenEvidence(b.id, 0, null, b.title)}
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
            onClose={onCloseInlineCloze}
            onSaved={onSavedInlineCard}
          />
        )}
      </dialog>
    </>
  );
}
