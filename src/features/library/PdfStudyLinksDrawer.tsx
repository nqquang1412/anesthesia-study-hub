import { BookOpen, RefreshCw, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useBackLayer } from '../../lib/backStack';
import type { Kind } from '../resources/model';
import type { RelatedResourceLink } from '../resources/handbook/resourceMatcher';
import type {
  BookFlashcardStudyLink,
  BookQuestionStudyLink,
  BookStudyLinksSnapshot,
  PdfTocItem,
} from '../../lib/tauriApi';

export interface ActiveChapterSpan {
  title: string;
  startPage: number;
  endPage: number;
}

export type PageMatchKind = 'exact' | 'nearby' | 'approx';

export interface PartitionedBookStudyLinks {
  pageQuestions: Array<BookQuestionStudyLink & { matchKind: PageMatchKind }>;
  pageFlashcards: BookFlashcardStudyLink[];
  chapterQuestions: BookQuestionStudyLink[];
  chapterFlashcards: BookFlashcardStudyLink[];
  masteredCount: number;
  wrongCount: number;
  learningCount: number;
  unseenCount: number;
  tutorQuestionIds: number[];
}

export const MAX_CHAPTER_TUTOR_QUESTIONS = 20;

interface FlattenedTocNode {
  title: string;
  depth: number;
  pageIndex: number;
}

const PART_HEADING_RE = /^(part|phần|section|volume|tập)\b/i;

function flattenTocTree(
  items: readonly PdfTocItem[],
  depth = 0,
  out: FlattenedTocNode[] = [],
): FlattenedTocNode[] {
  for (const item of items) {
    if (item.pageIndex != null && Number.isInteger(item.pageIndex) && item.pageIndex >= 0) {
      out.push({ title: item.title.trim(), depth, pageIndex: item.pageIndex });
    }
    if (item.children.length > 0) {
      flattenTocTree(item.children, depth + 1, out);
    }
  }
  return out;
}

function resolveChapterDepth(tocItems: readonly PdfTocItem[]): number {
  const hasGrandchildren = tocItems.some((root) =>
    root.children.some((child) => child.children.length > 0),
  );
  if (hasGrandchildren) return 1;
  const hasPartWrapper = tocItems.some(
    (root) => root.children.length > 0 && PART_HEADING_RE.test(root.title.trim()),
  );
  return hasPartWrapper ? 1 : 0;
}

export function resolveActiveChapterSpan(
  tocItems: readonly PdfTocItem[],
  currentPageIndex: number,
  pageCount: number,
): ActiveChapterSpan | null {
  const flat = flattenTocTree(tocItems);
  if (flat.length === 0) return null;

  const targetDepth = resolveChapterDepth(tocItems);
  // Prefer entries at or above the chapter depth (e.g. Part -> Chapter skips Section children).
  let activeNodeIdx = -1;
  let activePage = -1;
  let activeDepth = -1;
  for (let i = 0; i < flat.length; i += 1) {
    const node = flat[i];
    if (node.depth > targetDepth || node.pageIndex > currentPageIndex) continue;
    if (
      node.pageIndex > activePage ||
      (node.pageIndex === activePage && node.depth >= activeDepth)
    ) {
      activeNodeIdx = i;
      activePage = node.pageIndex;
      activeDepth = node.depth;
    }
  }
  if (activeNodeIdx < 0) return null;

  const active = flat[activeNodeIdx];
  const startPage = active.pageIndex;
  const maxPage = Math.max(startPage, pageCount > 0 ? pageCount - 1 : startPage);
  // Stop at the next heading at or above the chapter depth so subsections stay included
  // while a Part intro page stops cleanly before its first Chapter.
  let nextStart: number | null = null;
  for (let i = 0; i < flat.length; i += 1) {
    const node = flat[i];
    if (node.depth > targetDepth || node.pageIndex <= startPage) continue;
    if (nextStart === null || node.pageIndex < nextStart) {
      nextStart = node.pageIndex;
    }
  }
  const endPage = nextStart !== null ? Math.max(startPage, nextStart - 1) : maxPage;
  const title = active.title || 'Chương hiện tại';
  return { title, startPage, endPage };
}

function tutorPriority(status: string): number {
  if (status === 'wrong') return 0;
  if (status === 'unseen') return 1;
  if (status === 'learning') return 2;
  return 3;
}

function resolvePageMatchKind(
  pageIndex: number,
  currentPageIndex: number,
  pageApproximate: boolean,
): PageMatchKind {
  if (pageApproximate) return 'approx';
  return pageIndex === currentPageIndex ? 'exact' : 'nearby';
}

export function partitionBookStudyLinks(
  snapshot: BookStudyLinksSnapshot | null,
  currentPageIndex: number,
  chapterSpan: ActiveChapterSpan | null,
): PartitionedBookStudyLinks {
  if (!snapshot) {
    return {
      pageQuestions: [],
      pageFlashcards: [],
      chapterQuestions: [],
      chapterFlashcards: [],
      masteredCount: 0,
      wrongCount: 0,
      learningCount: 0,
      unseenCount: 0,
      tutorQuestionIds: [],
    };
  }

  const pageQuestions = snapshot.questions
    .filter((q) => q.pageIndex !== null && Math.abs(q.pageIndex - currentPageIndex) <= 1)
    .map((q) => ({
      ...q,
      matchKind: resolvePageMatchKind(q.pageIndex as number, currentPageIndex, q.pageApproximate),
    }));

  const pageFlashcards = snapshot.flashcards.filter(
    (c) => c.pageIndex !== null && Math.abs(c.pageIndex - currentPageIndex) <= 1,
  );

  const chapterQuestions = chapterSpan
    ? snapshot.questions.filter(
        (q) =>
          q.pageIndex !== null &&
          q.pageIndex >= chapterSpan.startPage &&
          q.pageIndex <= chapterSpan.endPage,
      )
    : snapshot.questions;

  const chapterFlashcards = chapterSpan
    ? snapshot.flashcards.filter(
        (c) =>
          c.pageIndex !== null &&
          c.pageIndex >= chapterSpan.startPage &&
          c.pageIndex <= chapterSpan.endPage,
      )
    : snapshot.flashcards;

  let masteredCount = 0;
  let wrongCount = 0;
  let learningCount = 0;
  let unseenCount = 0;
  for (const q of chapterQuestions) {
    if (q.masteryStatus === 'mastered') masteredCount += 1;
    else if (q.masteryStatus === 'wrong') wrongCount += 1;
    else if (q.masteryStatus === 'learning') learningCount += 1;
    else unseenCount += 1;
  }

  const prioritizedIds = Array.from(
    new Set(
      chapterQuestions
        .slice()
        .sort((a, b) => {
          const pDiff = tutorPriority(a.masteryStatus) - tutorPriority(b.masteryStatus);
          if (pDiff !== 0) return pDiff;
          return a.questionId - b.questionId;
        })
        .map((q) => q.questionId),
    ),
  ).slice(0, MAX_CHAPTER_TUTOR_QUESTIONS);

  return {
    pageQuestions,
    pageFlashcards,
    chapterQuestions,
    chapterFlashcards,
    masteredCount,
    wrongCount,
    learningCount,
    unseenCount,
    tutorQuestionIds: prioritizedIds,
  };
}

function masteryBadgeMeta(q: BookQuestionStudyLink): { label: string; tone: string } {
  if (q.masteryStatus === 'mastered') {
    return { label: 'Thành thạo', tone: 'is-ok' };
  }
  if (q.masteryStatus === 'wrong') {
    return {
      label: q.totalAttempts > 0 ? `Hay sai · ${q.wrongAttempts}/${q.totalAttempts} lần` : 'Hay sai',
      tone: 'is-danger',
    };
  }
  if (q.masteryStatus === 'learning') {
    return { label: 'Đang học', tone: 'is-info' };
  }
  return { label: 'Chưa làm', tone: 'is-neutral' };
}

function pageMatchBadgeMeta(matchKind: PageMatchKind): { label: string; tone: string } {
  if (matchKind === 'exact') return { label: 'Khớp trang', tone: 'is-ok' };
  if (matchKind === 'nearby') return { label: 'Trang lân cận', tone: 'is-info' };
  return { label: 'Trang xấp xỉ', tone: 'is-warn' };
}

export interface PdfStudyLinksDrawerProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  currentPageIndex: number;
  chapterSpan: ActiveChapterSpan | null;
  partition: PartitionedBookStudyLinks;
  relatedResources?: readonly RelatedResourceLink[];
  relatedResourcesLoading?: boolean;
  relatedResourcesError?: string | null;
  allowPrimary?: boolean;
  onClose: () => void;
  onRetry: () => void;
  onRetryRelatedResources?: () => void;
  onOpenQuestion: (questionId: number) => void;
  onOpenFlashcard: (flashcardId: string) => void;
  onOpenResource?: (itemId: string, kind: Kind) => void;
  onStartChapterTutor: (questionIds: number[]) => void;
}

function resourceActionLabel(kind: Kind): string {
  if (kind === 'osce') return 'Mở lưu đồ';
  if (kind === 'drug') return 'Xem thẻ thuốc';
  return 'Mở công thức';
}

export function PdfStudyLinksDrawer({
  open,
  loading,
  error,
  currentPageIndex,
  chapterSpan,
  partition,
  relatedResources = [],
  relatedResourcesLoading = false,
  relatedResourcesError = null,
  allowPrimary = true,
  onClose,
  onRetry,
  onRetryRelatedResources,
  onOpenQuestion,
  onOpenFlashcard,
  onOpenResource,
  onStartChapterTutor,
}: PdfStudyLinksDrawerProps) {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const suppressRestoreFocusRef = useRef(false);

  useEffect(() => {
    if (open) {
      suppressRestoreFocusRef.current = false;
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      closeBtnRef.current?.focus({ preventScroll: true });
      return () => {
        const shouldRestore = !suppressRestoreFocusRef.current;
        const prev = previousFocusRef.current;
        previousFocusRef.current = null;
        if (shouldRestore && prev && prev.isConnected) {
          prev.focus({ preventScroll: true });
        }
      };
    }
    return undefined;
  }, [open]);

  useBackLayer(open, () => {
    onClose();
    return 'handled';
  });

  if (!open) return null;

  const pageNumberLabel = (currentPageIndex + 1).toLocaleString('vi-VN');
  const subtitle = chapterSpan
    ? `Trang PDF ${pageNumberLabel} (±1 trang) · ${chapterSpan.title}`
    : `Trang PDF ${pageNumberLabel} (±1 trang) · Toàn sách`;
  const chapterHeading = chapterSpan ? chapterSpan.title : 'Toàn bộ sách này';
  const tutorCount = partition.tutorQuestionIds.length;

  return (
    <div
      role="dialog"
      aria-label="Liên kết học"
      data-testid="pdf-study-links-drawer"
      className="pdf-study-links lib-surface-sidebar-strong z-(--z-status) flex flex-col overflow-hidden border-t"
    >
      <div className="pdf-study-links-grab" aria-hidden="true" />
      <header className="pdf-study-links-head flex shrink-0 items-center justify-between gap-2 border-b px-(--space-16) py-(--space-8)">
        <div className="min-w-0 flex-1">
          <h2 className="pdf-study-links-title">Liên kết học</h2>
          <p className="pdf-study-links-sub lib-text-muted num" title={subtitle}>
            {subtitle}
          </p>
        </div>
        <button
          ref={closeBtnRef}
          type="button"
          className="ash-btn min-h-touch min-w-12 shrink-0"
          data-variant="ghost"
          aria-label="Đóng ngăn Liên kết học"
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      <div className="pdf-study-links-body min-h-0 flex-1 overflow-y-auto px-(--space-16) py-(--space-12)">
        {loading && (
          <div className="pdf-study-links-state" role="status">
            <p className="lib-text-secondary text-label">Đang tải liên kết học…</p>
          </div>
        )}

        {!loading && error && (
          <div className="pdf-study-links-state" role="alert">
            <p className="lib-text-primary text-label">Chưa tải được liên kết học.</p>
            <p className="lib-text-muted text-label">{error}</p>
            <button
              type="button"
              className="ash-btn min-h-touch"
              data-variant="secondary"
              onClick={onRetry}
            >
              <RefreshCw size={16} aria-hidden="true" />
              <span>Thử lại</span>
            </button>
          </div>
        )}

        {!loading && !error && (
          <div className="pdf-study-links-sections">
            <section aria-label="Trang đang đọc">
              <div className="pdf-study-links-sec-head">
                <h3 className="pdf-study-links-sec-title">Trang đang đọc (±1 trang)</h3>
                <span className="pdf-study-links-sec-count num">
                  {partition.pageQuestions.length.toLocaleString('vi-VN')} câu ·{' '}
                  {partition.pageFlashcards.length.toLocaleString('vi-VN')} thẻ
                </span>
              </div>

              {partition.pageQuestions.length === 0 && partition.pageFlashcards.length === 0 ? (
                <p className="pdf-study-links-empty lib-text-muted text-label">
                  Chưa có câu hỏi hoặc thẻ FSRS-5 khớp trực tiếp quanh trang {pageNumberLabel}.
                </p>
              ) : (
                <ul className="pdf-study-links-list">
                  {partition.pageQuestions.map((q) => {
                    const mastery = masteryBadgeMeta(q);
                    const matchMeta = pageMatchBadgeMeta(q.matchKind);
                    return (
                      <li key={`q-${q.questionId}`} className="pdf-study-links-card">
                        <div className="pdf-study-links-badges">
                          <span className={`pdf-link-badge ${mastery.tone}`}>{mastery.label}</span>
                          <span className={`pdf-link-badge ${matchMeta.tone}`}>{matchMeta.label}</span>
                          {q.printedPage && (
                            <span className="pdf-link-badge is-neutral num">tr. {q.printedPage}</span>
                          )}
                        </div>
                        <p className="pdf-study-links-stem text-label">{q.stemPreview}</p>
                        <button
                          type="button"
                          className="ash-btn min-h-touch w-full"
                          data-variant="secondary"
                          onClick={() => {
                            suppressRestoreFocusRef.current = true;
                            onOpenQuestion(q.questionId);
                          }}
                        >
                          Làm thử câu này
                        </button>
                      </li>
                    );
                  })}

                  {partition.pageFlashcards.map((card) => (
                    <li key={`fc-${card.flashcardId}`} className="pdf-study-links-card">
                      <div className="pdf-study-links-badges">
                        <span className="pdf-link-badge is-info">
                          {card.isOcclusion
                            ? 'Thẻ FSRS-5 · Ảnh che'
                            : card.cardType === 'cloze'
                              ? 'Thẻ FSRS-5 · Cloze'
                              : 'Thẻ FSRS-5 · Cơ bản'}
                        </span>
                        <span className={`pdf-link-badge ${card.pageApproximate ? 'is-warn' : 'is-neutral'}`}>
                          {card.pageApproximate
                            ? 'Trang xấp xỉ'
                            : card.sourceHighlightId
                              ? 'Từ highlight'
                              : 'Từ QBank'}
                        </span>
                      </div>
                      <p className="pdf-study-links-stem text-label">{card.frontPreview}</p>
                      <button
                        type="button"
                        className="ash-btn min-h-touch w-full"
                        data-variant="secondary"
                        onClick={() => {
                          suppressRestoreFocusRef.current = true;
                          onOpenFlashcard(card.flashcardId);
                        }}
                      >
                        Mở thẻ
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {(relatedResourcesLoading || relatedResourcesError || relatedResources.length > 0) && (
              <section
                className="pdf-study-links-resources"
                aria-label="OSCE và Sổ tay liên quan"
                data-testid="pdf-study-links-resources"
              >
                <div className="pdf-study-links-sec-head">
                  <h3 className="pdf-study-links-sec-title">OSCE &amp; Sổ tay liên quan (non-CDS)</h3>
                  {!relatedResourcesLoading && !relatedResourcesError && (
                    <span className="pdf-study-links-sec-count num">
                      {relatedResources.length.toLocaleString('vi-VN')} mục
                    </span>
                  )}
                </div>

                {relatedResourcesLoading && (
                  <p className="lib-text-muted text-label" role="status">
                    Đang đối chiếu OSCE &amp; Sổ tay…
                  </p>
                )}

                {!relatedResourcesLoading && relatedResourcesError && (
                  <div className="pdf-study-links-state" role="alert">
                    <p className="lib-text-primary text-label">Chưa tải được danh mục OSCE &amp; Sổ tay.</p>
                    <p className="lib-text-muted text-label">{relatedResourcesError}</p>
                    {onRetryRelatedResources && (
                      <button
                        type="button"
                        className="ash-btn min-h-touch"
                        data-variant="secondary"
                        onClick={onRetryRelatedResources}
                      >
                        <RefreshCw size={16} aria-hidden="true" />
                        <span>Thử lại</span>
                      </button>
                    )}
                  </div>
                )}

                {!relatedResourcesLoading && !relatedResourcesError && relatedResources.length > 0 && (
                  <ul className="pdf-study-links-list">
                    {relatedResources.map((item) => (
                      <li key={`rs-${item.itemId}`} className="pdf-study-links-card">
                        <div className="pdf-study-links-badges">
                          {item.kind === 'osce' && (
                            <span className="pdf-link-badge is-danger">OSCE</span>
                          )}
                          {item.kind === 'drug' && (
                            <span className="pdf-link-badge is-neutral pdf-link-drug-badge">
                              {item.isoClass && (
                                <span
                                  className="pdf-link-iso-dot"
                                  data-iso-class={item.isoClass}
                                  aria-hidden="true"
                                />
                              )}
                              <span>Thuốc ISO 26825</span>
                            </span>
                          )}
                          {item.kind === 'score' && (
                            <span className="pdf-link-badge is-info">Thang điểm</span>
                          )}
                          {item.kind === 'formula' && (
                            <span className="pdf-link-badge is-info">Công thức</span>
                          )}
                          {item.highAlert && (
                            <span className="pdf-link-badge is-danger">High-Alert</span>
                          )}
                          <span
                            className={`pdf-link-badge ${item.matchScope === 'page' ? 'is-ok' : 'is-neutral'}`}
                          >
                            {item.matchScope === 'page' ? 'Khớp trang' : 'Theo chương'}
                          </span>
                        </div>
                        <p className="pdf-study-links-stem text-label">{item.title}</p>
                        {onOpenResource && (
                          <button
                            type="button"
                            className="ash-btn min-h-touch w-full"
                            data-variant="secondary"
                            onClick={() => {
                              suppressRestoreFocusRef.current = true;
                              onOpenResource(item.itemId, item.kind);
                            }}
                          >
                            {resourceActionLabel(item.kind)}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <section className="pdf-study-links-chapter" aria-label="Chương đang đọc">
              <div className="pdf-study-links-sec-head">
                <h3 className="pdf-study-links-sec-title">{chapterHeading}</h3>
                <span className="pdf-study-links-sec-count num">
                  {partition.chapterQuestions.length.toLocaleString('vi-VN')} câu ·{' '}
                  {partition.chapterFlashcards.length.toLocaleString('vi-VN')} thẻ
                </span>
              </div>
              <div className="pdf-study-links-stats">
                <div className="pdf-study-links-stat">
                  <strong className="num is-ok">
                    {partition.masteredCount.toLocaleString('vi-VN')}/
                    {partition.chapterQuestions.length.toLocaleString('vi-VN')}
                  </strong>
                  <span>Thành thạo</span>
                </div>
                <div className="pdf-study-links-stat">
                  <strong className="num is-danger">
                    {partition.wrongCount.toLocaleString('vi-VN')}
                  </strong>
                  <span>Hay sai</span>
                </div>
                <div className="pdf-study-links-stat">
                  <strong className="num">
                    {partition.unseenCount.toLocaleString('vi-VN')}
                  </strong>
                  <span>Chưa làm</span>
                </div>
              </div>
              <p className="lib-text-muted text-label">
                Gom câu hỏi ưu tiên hay sai → chưa làm → đang học (tối đa {MAX_CHAPTER_TUTOR_QUESTIONS} câu mỗi phiên Gia sư).
              </p>
            </section>
          </div>
        )}
      </div>

      {!loading && !error && tutorCount > 0 && (
        <footer className="pdf-study-links-footer shrink-0 border-t px-(--space-16) py-(--space-8)">
          <button
            type="button"
            className="ash-btn min-h-touch w-full"
            data-variant={allowPrimary ? 'primary' : 'secondary'}
            data-testid="pdf-study-links-chapter-tutor-btn"
            onClick={() => {
              suppressRestoreFocusRef.current = true;
              onStartChapterTutor(partition.tutorQuestionIds);
            }}
          >
            <BookOpen size={16} aria-hidden="true" />
            <span>
              Luyện Gia sư chương này ({tutorCount.toLocaleString('vi-VN')} câu)
            </span>
          </button>
        </footer>
      )}
    </div>
  );
}
