import { ArrowLeftRight, BookOpen, ExternalLink, X } from 'lucide-react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import type {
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
  splitPct: number;
  splitRightPct: number;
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
  onCreateFlashcardFromTerm: (term: string, item?: TermEvidenceItem) => void;
  onCreateClozeFromPdfHighlight: (target: PdfHighlightClozeTarget) => void;
  onPdfError: (message: string) => void;
  onOpenLibraryAndCloseSplit: () => void;
  onCloseInlineCloze: () => void;
}

export function WorkbenchSplitRightPane({
  showDesktopSplit,
  isSideBySideSplit,
  splitPct,
  splitRightPct,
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
  onCreateFlashcardFromTerm,
  onCreateClozeFromPdfHighlight,
  onPdfError,
  onOpenLibraryAndCloseSplit,
  onCloseInlineCloze,
}: WorkbenchSplitRightPaneProps) {
  if (!showDesktopSplit) {
    return null;
  }

  const effectiveRightTab = rightTab === 'explanation' && !isRevealed ? 'pdf' : rightTab;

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
          onPointerDown={onSplitterPointerDown}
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
                  ? `${evidenceTarget.bookTitle ?? 'Sách PDF'} · tr. ${evidenceTarget.pageIndex + 1}`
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
                    evidenceTarget.pageIndex,
                    evidenceTarget.highlightId,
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
              onClick={onCloseSplitPane}
              aria-label="Đóng khung bên cạnh"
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
                selectedTerm={selectedTerm}
                citationStatus={citationStatus}
                resolvingCitationSource={resolvingCitationSource}
                isResolvingCitation={isResolvingCitation}
                onOpenInRightColumn={() => onChangeRightTab('explanation')}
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
                selectedTerm={selectedTerm}
                citationStatus={citationStatus}
                resolvingCitationSource={resolvingCitationSource}
                isResolvingCitation={isResolvingCitation}
                onOpenInRightColumn={() => onChangeRightTab('explanation')}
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
              <div className="h-full min-h-[420px]">
                <PdfReaderPane
                  book={resolvedDesktopBook}
                  compact={true}
                  jumpToPage={evidenceTarget.pageIndex}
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
          />
        )}
      </aside>
    </>
  );
}
