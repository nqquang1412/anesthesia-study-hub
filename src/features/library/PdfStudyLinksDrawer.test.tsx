import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BookStudyLinksSnapshot, PdfTocItem } from '../../lib/tauriApi';
import {
  partitionBookStudyLinks,
  PdfStudyLinksDrawer,
  resolveActiveChapterSpan,
} from './PdfStudyLinksDrawer';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

function mount(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(node);
  });
  return container;
}

const TOC: PdfTocItem[] = [
  { title: 'Chương 1 · Nhập môn', depth: 0, pageIndex: 10, children: [] },
  { title: 'Chương 24 · Thuốc giãn cơ', depth: 0, pageIndex: 100, children: [] },
  { title: 'Chương 25 · Hóa giải giãn cơ', depth: 0, pageIndex: 130, children: [] },
];

const SNAPSHOT: BookStudyLinksSnapshot = {
  bookId: 'book-1',
  questions: [
    {
      questionId: 1,
      externalId: 'Q-001',
      stemPreview: 'Câu hỏi khớp chính xác trang 105',
      referenceSource: 'Miller 10e, Ch. 24, tr. 688',
      pageIndex: 105,
      printedPage: '688',
      chapterHint: '24',
      pageApproximate: false,
      confidence: 'exact',
      masteryStatus: 'wrong',
      wrongAttempts: 2,
      totalAttempts: 3,
    },
    {
      questionId: 2,
      externalId: 'Q-002',
      stemPreview: 'Câu hỏi lân cận xấp xỉ trang 106',
      referenceSource: 'Miller 10e, Ch. 24, tr. 689',
      pageIndex: 106,
      printedPage: '689',
      chapterHint: '24',
      pageApproximate: true,
      confidence: 'partial',
      masteryStatus: 'unseen',
      wrongAttempts: 0,
      totalAttempts: 0,
    },
    {
      questionId: 3,
      externalId: 'Q-003',
      stemPreview: 'Câu hỏi khác trong chương 24',
      referenceSource: 'Miller 10e, Ch. 24, tr. 700',
      pageIndex: 120,
      printedPage: '700',
      chapterHint: '24',
      pageApproximate: false,
      confidence: 'exact',
      masteryStatus: 'mastered',
      wrongAttempts: 0,
      totalAttempts: 2,
    },
    {
      questionId: 4,
      externalId: 'Q-004',
      stemPreview: 'Câu hỏi không rõ số trang',
      referenceSource: 'Miller 10e',
      pageIndex: null,
      printedPage: null,
      chapterHint: null,
      pageApproximate: false,
      confidence: 'partial',
      masteryStatus: 'learning',
      wrongAttempts: 0,
      totalAttempts: 1,
    },
  ],
  flashcards: [
    {
      flashcardId: 'fc-1',
      cardType: 'cloze',
      frontPreview: 'Liều RSI Rocuronium là [...]',
      sourceKind: 'library_highlight',
      pageIndex: 105,
      chapterHint: '24',
      pageApproximate: false,
      sourceHighlightId: 'hl-1',
      sourceQuestionId: 1,
      dueEpochMs: null,
      lapses: 0,
    },
  ],
};

describe('PdfStudyLinksDrawer helpers & component', () => {
  it('resolveActiveChapterSpan resolves current chapter range cleanly', () => {
    expect(resolveActiveChapterSpan(TOC, 5, 200)).toBeNull();
    expect(resolveActiveChapterSpan(TOC, 105, 200)).toEqual({
      title: 'Chương 24 · Thuốc giãn cơ',
      startPage: 100,
      endPage: 129,
    });
    expect(resolveActiveChapterSpan(TOC, 140, 200)).toEqual({
      title: 'Chương 25 · Hóa giải giãn cơ',
      startPage: 130,
      endPage: 199,
    });
    expect(resolveActiveChapterSpan([], 10, 200)).toBeNull();
  });

  it('resolveActiveChapterSpan traverses nested Part -> Chapter -> Section TOC trees', () => {
    const nested: PdfTocItem[] = [
      {
        title: 'Part I · Cơ bản',
        depth: 0,
        pageIndex: 10,
        children: [
          {
            title: 'Chương 1 · Lịch sử',
            depth: 1,
            pageIndex: 10,
            children: [
              { title: '1.1 Khởi nguồn', depth: 2, pageIndex: 15, children: [] },
            ],
          },
          {
            title: 'Chương 2 · Dược lý',
            depth: 1,
            pageIndex: 40,
            children: [
              { title: '2.1 Propofol', depth: 2, pageIndex: 45, children: [] },
            ],
          },
        ],
      },
      {
        title: 'Part II · Lâm sàng',
        depth: 0,
        pageIndex: 100,
        children: [
          { title: 'Chương 3 · Đường thở', depth: 1, pageIndex: 105, children: [] },
        ],
      },
    ];
    expect(resolveActiveChapterSpan(nested, 20, 200)).toEqual({
      title: 'Chương 1 · Lịch sử',
      startPage: 10,
      endPage: 39,
    });
    expect(resolveActiveChapterSpan(nested, 60, 200)).toEqual({
      title: 'Chương 2 · Dược lý',
      startPage: 40,
      endPage: 99,
    });
    expect(resolveActiveChapterSpan(nested, 102, 200)).toEqual({
      title: 'Part II · Lâm sàng',
      startPage: 100,
      endPage: 104,
    });

    const chapterWithSections: PdfTocItem[] = [
      {
        title: 'Chương 1 · Đường thở',
        depth: 0,
        pageIndex: 10,
        children: [
          { title: '1.1 Giải phẫu', depth: 1, pageIndex: 15, children: [] },
        ],
      },
      { title: 'Chương 2 · Gây mê', depth: 0, pageIndex: 40, children: [] },
    ];
    expect(resolveActiveChapterSpan(chapterWithSections, 20, 100)).toEqual({
      title: 'Chương 1 · Đường thở',
      startPage: 10,
      endPage: 39,
    });
  });

  it('labels Image Occlusion flashcards distinctly from Basic cards', () => {
    const occSnapshot: BookStudyLinksSnapshot = {
      bookId: 'book-1',
      questions: [],
      flashcards: [
        {
          ...SNAPSHOT.flashcards[0],
          flashcardId: 'fc-occ',
          cardType: 'basic',
          isOcclusion: true,
          frontPreview: 'Hình thanh quản',
        },
      ],
    };
    const host = mount(
      <PdfStudyLinksDrawer
        open
        loading={false}
        error={null}
        currentPageIndex={105}
        chapterSpan={null}
        partition={partitionBookStudyLinks(occSnapshot, 105, null)}
        onClose={vi.fn()}
        onRetry={vi.fn()}
        onOpenQuestion={vi.fn()}
        onOpenFlashcard={vi.fn()}
        onStartChapterTutor={vi.fn()}
      />,
    );
    expect(host.textContent).toContain('Thẻ FSRS-5 · Ảnh che');
    expect(host.textContent).not.toContain('Thẻ FSRS-5 · Cơ bản');
  });

  it('partitionBookStudyLinks prioritizes wrong → unseen → learning → mastered and caps at 20', () => {
    const span = resolveActiveChapterSpan(TOC, 105, 200);
    const part = partitionBookStudyLinks(SNAPSHOT, 105, span);
    expect(part.pageQuestions.map((q) => [q.questionId, q.matchKind])).toEqual([
      [1, 'exact'],
      [2, 'approx'],
    ]);
    expect(part.pageFlashcards.map((c) => c.flashcardId)).toEqual(['fc-1']);
    expect(part.chapterQuestions.map((q) => q.questionId)).toEqual([1, 2, 3]);
    expect(part.masteredCount).toBe(1);
    expect(part.wrongCount).toBe(1);
    expect(part.unseenCount).toBe(1);
    expect(part.tutorQuestionIds).toEqual([1, 2, 3]);

    const big: BookStudyLinksSnapshot = {
      bookId: 'book-1',
      questions: Array.from({ length: 25 }, (_, i) => ({
        ...SNAPSHOT.questions[0],
        questionId: i + 1,
        masteryStatus: i === 24 ? 'wrong' : i === 23 ? 'unseen' : 'mastered',
      })),
      flashcards: [],
    };
    const bigPart = partitionBookStudyLinks(big, 105, span);
    expect(bigPart.tutorQuestionIds).toHaveLength(20);
    expect(bigPart.tutorQuestionIds[0]).toBe(25);
    expect(bigPart.tutorQuestionIds[1]).toBe(24);
  });

  it('renders error retry state honestly without faking 0 links', () => {
    const onRetry = vi.fn();
    const host = mount(
      <PdfStudyLinksDrawer
        open
        loading={false}
        error="Không đọc được DB"
        currentPageIndex={105}
        chapterSpan={null}
        partition={partitionBookStudyLinks(null, 105, null)}
        onClose={vi.fn()}
        onRetry={onRetry}
        onOpenQuestion={vi.fn()}
        onOpenFlashcard={vi.fn()}
        onStartChapterTutor={vi.fn()}
      />,
    );
    expect(host.textContent).toContain('Chưa tải được liên kết học.');
    expect(host.textContent).not.toContain('0 câu');
    const retryBtn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Thử lại'),
    )!;
    act(() => retryBtn.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('respects allowPrimary and triggers question, flashcard, and chapter tutor callbacks', () => {
    const onOpenQuestion = vi.fn();
    const onOpenFlashcard = vi.fn();
    const onStartChapterTutor = vi.fn();
    const span = resolveActiveChapterSpan(TOC, 105, 200);
    const part = partitionBookStudyLinks(SNAPSHOT, 105, span);

    const host = mount(
      <PdfStudyLinksDrawer
        open
        loading={false}
        error={null}
        currentPageIndex={105}
        chapterSpan={span}
        partition={part}
        allowPrimary={false}
        onClose={vi.fn()}
        onRetry={vi.fn()}
        onOpenQuestion={onOpenQuestion}
        onOpenFlashcard={onOpenFlashcard}
        onStartChapterTutor={onStartChapterTutor}
      />,
    );
    expect(host.querySelectorAll('button[data-variant="primary"]')).toHaveLength(0);
    expect(host.textContent).toContain('Khớp trang');
    expect(host.textContent).toContain('Trang xấp xỉ');
    expect(host.textContent).toContain('Hay sai · 2/3 lần');

    const tryBtn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Làm thử câu này'),
    )!;
    act(() => tryBtn.click());
    expect(onOpenQuestion).toHaveBeenCalledWith(1);

    const cardBtn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Mở thẻ'),
    )!;
    act(() => cardBtn.click());
    expect(onOpenFlashcard).toHaveBeenCalledWith('fc-1');

    const tutorBtn = host.querySelector<HTMLButtonElement>(
      '[data-testid="pdf-study-links-chapter-tutor-btn"]',
    )!;
    act(() => tutorBtn.click());
    expect(onStartChapterTutor).toHaveBeenCalledWith([1, 2, 3]);
  });

  it('#535 · hiển thị phân khu OSCE & Sổ tay liên quan (non-CDS), tự ẩn khi rỗng và báo lỗi trung thực', () => {
    const onOpenResource = vi.fn();
    const onRetryRelated = vi.fn();
    const baseProps = {
      open: true,
      loading: false,
      error: null,
      currentPageIndex: 105,
      chapterSpan: null,
      partition: partitionBookStudyLinks(null, 105, null),
      onClose: vi.fn(),
      onRetry: vi.fn(),
      onOpenQuestion: vi.fn(),
      onOpenFlashcard: vi.fn(),
      onStartChapterTutor: vi.fn(),
    };

    // 1) Rỗng -> tự ẩn phân khu
    const emptyHost = mount(<PdfStudyLinksDrawer {...baseProps} relatedResources={[]} />);
    expect(emptyHost.querySelector('[data-testid="pdf-study-links-resources"]')).toBeNull();

    // 2) Có 3 mục (OSCE / Drug ISO High-Alert / Score) -> giữ toàn bộ nút secondary, hiển thị chấm ISO & phạm vi
    const host = mount(
      <PdfStudyLinksDrawer
        {...baseProps}
        allowPrimary={true}
        onOpenResource={onOpenResource}
        relatedResources={[
          { itemId: 'osce-1', title: 'Ngộ độc thuốc tê toàn thân (LAST)', kind: 'osce', matchScope: 'page' },
          { itemId: 'drug-1', title: 'Bupivacaine', kind: 'drug', isoClass: 'local_anesthetic', highAlert: true, matchScope: 'page' },
          { itemId: 'score-1', title: 'Thang điểm Apfel', kind: 'score', matchScope: 'chapter' },
        ]}
      />,
    );
    const sec = host.querySelector('[data-testid="pdf-study-links-resources"]')!;
    expect(sec.textContent).toContain('OSCE & Sổ tay liên quan (non-CDS)');
    expect(sec.textContent).toContain('3 mục');
    expect(sec.textContent).toContain('High-Alert');
    expect(sec.textContent).toContain('Khớp trang');
    expect(sec.textContent).toContain('Theo chương');
    expect(sec.querySelector('[data-iso-class="local_anesthetic"]')).not.toBeNull();
    expect(sec.querySelectorAll('button[data-variant="primary"]')).toHaveLength(0);

    const btns = [...sec.querySelectorAll('button')];
    expect(btns.map((b) => b.textContent?.trim())).toEqual(['Mở lưu đồ', 'Xem thẻ thuốc', 'Mở công thức']);
    act(() => btns[0].click());
    expect(onOpenResource).toHaveBeenCalledWith('osce-1', 'osce');
    act(() => btns[1].click());
    expect(onOpenResource).toHaveBeenCalledWith('drug-1', 'drug');
    act(() => btns[2].click());
    expect(onOpenResource).toHaveBeenCalledWith('score-1', 'score');

    // 3) Lỗi nạp danh mục -> alert trung thực + nút Thử lại
    const errHost = mount(
      <PdfStudyLinksDrawer
        {...baseProps}
        relatedResourcesError="db_locked"
        onRetryRelatedResources={onRetryRelated}
      />,
    );
    const errSec = errHost.querySelector('[data-testid="pdf-study-links-resources"]')!;
    expect(errSec.textContent).toContain('Chưa tải được danh mục OSCE & Sổ tay.');
    expect(errSec.querySelector('[role="alert"]')).not.toBeNull();
    act(() => errSec.querySelector('button')!.click());
    expect(onRetryRelated).toHaveBeenCalledTimes(1);
  });
});
