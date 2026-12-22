import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { Studio } from './Studio';

import { ashApi } from '../../lib/tauriApi';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    practiceGetSession: vi.fn(async () => null),
    qbankGetPreviewQuestion: vi.fn(),
    practiceCramQuestions: vi.fn(),
    flashcardListDecks: vi.fn(async () => [
      {
        id: 'deck-default',
        name: 'Bộ thẻ mặc định',
        description: null,
        colorToken: 'teal',
        sortOrder: 0,
        isDefault: true,
        cardCount: 0,
        createdMs: 0,
        updatedMs: 0,
      },
    ]),
    flashcardCreateCard: vi.fn(),
  },
}));
vi.mock('./ImageReview', () => ({ ImageReview: () => null }));

let host: HTMLElement;
let root: Root;
const click = async (label: string) => act(async () => {
  const button = [...host.querySelectorAll('button')].find(b => b.textContent === label);
  expect(button?.disabled).toBe(false);
  button!.click();
});

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.clearAllMocks();
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === 'studio_card_action') return null;
    if (cmd === 'studio_cram') return { items: [], removed: 0, added: 0 };
    const { filter } = args as { filter: { offset: number } };
    const ids = filter.offset ? ['b', 'c'] : ['a', 'a', 'b', ''];
    return { total: 51, topics: {}, lessons: {}, samples: 5, asOf: 100,
      rows: ids.map(id => ({ id, title: id, topic: 'A', reasons: [] })) };
  });
  await act(async () => root.render(<Studio resume={vi.fn()} />));
  host.querySelector<HTMLButtonElement>('.studio-trigger')!.focus();
  await click('Điểm yếu');
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it('V10 · giữ hai ô chọn, hàng chip và tóm tắt trước danh sách cuộn riêng', async () => {
  const pane = host.querySelector('dialog.overlay-fullscreen[open] .studio-report')!;
  const header = pane.querySelector('.studio-report-head')!;
  const filters = header.querySelector('.studio-filters')!;
  expect([...filters.children].map(el => el.tagName)).toEqual(['SELECT', 'SELECT', 'DIV']);
  expect(filters.lastElementChild?.querySelectorAll('.ash-chip')).toHaveLength(3);
  expect(filters.nextElementSibling?.matches('.studio-summary[role="status"]')).toBe(true);
  expect(header.nextElementSibling?.matches('.studio-list')).toBe(true);
  expect(pane.lastElementChild?.tagName).toBe('FOOTER');
  await click('Thẻ');
  expect(filters.querySelectorAll('select')).toHaveLength(1);
  expect(filters.lastElementChild?.querySelectorAll('.ash-chip')).toHaveLength(2);
  expect(header.querySelector('.studio-summary')?.textContent).toContain('thẻ đang hoạt động');
});

it('Điểm yếu hiển thị tỷ lệ theo câu từ phân số gốc và giữ các lý do khác', async () => {
  vi.mocked(invoke).mockResolvedValueOnce({
    total: 2, topics: {}, lessons: {}, samples: 9, underSampled: 0, skipped: 0, asOf: 100,
    rows: [
      { id: 'a', topic: 'A', title: 'Câu A', reasons: ['Chuyên đề yếu · 1/9 câu đúng (11%)', 'Sai 3/3 lần'] },
      { id: 'b', topic: 'A', title: 'Câu B', reasons: ['Chuyên đề yếu', 'Chưa đủ dữ liệu'] },
    ],
  });
  await click('Chuyên đề yếu');
  const labels = host.querySelectorAll('.studio-list article label');
  expect(labels[0].textContent).toContain('Chuyên đề yếu · 1/9 câu đúng (11,1%) · Sai 3/3 lần');
  expect(labels[1].textContent).toContain('Chuyên đề yếu · Chưa đủ dữ liệu');
  expect(labels[1].textContent).not.toContain('%');
});

it('V10 · Back gỡ kế hoạch trước sheet Điểm yếu và trả focus', async () => {
  const dialog = host.querySelector('dialog')!;
  const back = () => act(async () => {
    expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
  });
  await click('Chọn cả trang');
  await click('Ôn cấp tốc');
  expect(dialog.open).toBe(true);
  await back();
  expect(dialog.open).toBe(true);
  expect(host.querySelector('.studio-list')).toBeTruthy();
  await back();
  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(host.querySelector('.studio-trigger'));
});

it('chọn trang loại trùng, giữ mục ngoài trang và chỉ gửi mỗi ID một lần', async () => {
  expect(host.querySelectorAll('.studio-list article')).toHaveLength(2);
  await click('Chọn cả trang');
  await click('Sau');
  await click('Chọn cả trang');
  expect(host.textContent).toContain('Đã chọn 3');
  await click('Bỏ chọn trang');
  expect(host.textContent).toContain('Đã chọn 1');
  await click('Trước');
  await click('Chọn cả trang');
  await click('Ôn cấp tốc');
  expect(invoke).toHaveBeenCalledWith('studio_cram', expect.objectContaining({ ids: ['a', 'b'] }));
});

it('xóa lựa chọn khi đổi bộ lọc hoặc loại học liệu', async () => {
  await click('Chọn cả trang');
  await click('Hay sai');
  expect(host.textContent).toContain('Đã chọn 0');
  await click('Chọn cả trang');
  await click('Thẻ');
  expect(host.textContent).toContain('Đã chọn 0');
});

function mockClozeQuestion() {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === 'studio_card_action') return null;
    return {
      total: 1,
      topics: { T1: 'Đường thở' },
      lessons: {},
      samples: 8,
      underSampled: 0,
      skipped: 0,
      asOf: 100,
      rows: [
        {
          id: '101',
          questionId: 101,
          title: 'Đặt nội khí quản khó',
          topic: 'Đường thở',
          lesson: 'Bài 1',
          reasons: ['Hay sai'],
          updated: false,
          evidence: 'Lần gần nhất sai',
          revision: 1,
        },
      ],
    };
  });
  vi.mocked(ashApi.qbankGetPreviewQuestion).mockResolvedValueOnce({
    questionId: 101,
    revisionId: 11,
    externalId: 'AW-101',
    moduleName: 'Đường thở',
    lessonName: 'Bài 1',
    difficulty: 3,
    stem: 'Bệnh nhân Mallampati IV cần chuẩn bị gì?',
    stemTermSpans: [],
    options: [
      {
        ordinal: 1,
        optionLabel: 'A',
        optionText: 'Video laryngoscope',
        isCorrect: true,
        rationale: 'Tăng tỷ lệ thành công lần đầu.',
      },
    ],
    attendingTip: 'Chuẩn bị xe đường thở khó.',
    keyLearningPoint: 'Ưu tiên video laryngoscope và gọi hỗ trợ sớm.',
    keyLearningTermSpans: [],
    referenceSource: "Miller's Anesthesia, tr. 120",
    media: [],
  });
}

it('Esc ở ô nhập và cancel gốc giữ sheet Điểm yếu, chỉ gỡ Cloze sau xác nhận', async () => {
  mockClozeQuestion();
  await click('Hay sai');
  await click('Tạo Cloze');
  const dialog = host.querySelector('dialog')!;
  expect(document.activeElement).toBe(dialog.querySelector('.studio-cloze'));
  const field = dialog.querySelector('textarea')!;
  const cancel = () => act(async () => {
    expect(dialog.dispatchEvent(new Event('cancel', { cancelable: true }))).toBe(false);
  });
  await act(async () => {
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Nháp Cloze');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  await cancel();
  expect(dialog.open).toBe(true);
  expect(document.querySelector('.ash-confirm')).toBeNull();
  dialog.querySelector<HTMLButtonElement>('[aria-label="Đóng khung tạo thẻ"]')!.focus();
  await cancel();
  expect(document.querySelectorAll('.ash-confirm[open]')).toHaveLength(1);
  await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="cancel"]')!.click());
  expect(dialog.querySelector('textarea')?.value).toBe('Nháp Cloze');
  await cancel();
  await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
  expect(dialog.querySelector('textarea')).toBeNull();
  expect(dialog.open).toBe(true);
  expect(document.activeElement?.textContent).toBe('Tạo Cloze');
  await cancel();
  expect(dialog.open).toBe(false);
});

it('mở câu hỏi, tạo thẻ Cloze và ôn cấp tốc trực tiếp từ dòng Điểm yếu', async () => {
  const resume = vi.fn();
  const onOpenQuestion = vi.fn();
  const onDataChanged = vi.fn();
  const closeDialog = vi.fn();
  mockClozeQuestion();
  vi.mocked(ashApi.flashcardCreateCard).mockResolvedValueOnce({
    id: 'fc-studio-1',
    deckId: 'deck-default',
    deckName: 'Bộ thẻ mặc định',
    cardType: 'cloze',
    front: '...',
    back: '',
    clozeTemplate: 'Ưu tiên {{c1::video laryngoscope}} và gọi hỗ trợ sớm.',
    extraNote: null,
    imageRefs: [],
    sourceKind: 'qbank',
    sourceRef: {},
    sourceQuestionId: 101,
    sourceHighlightId: null,
    bookId: null,
    bookTitle: null,
    pageIndex: null,
    isSuspended: false,
    dueEpochMs: 1000,
    createdMs: 1000,
    updatedMs: 1000,
  });

  await act(async () => {
    root.render(
      <Studio
        key="row-actions"
        resume={resume}
        onOpenQuestion={onOpenQuestion}
        onDataChanged={onDataChanged}
      />,
    );
  });
  const dlg = host.querySelector('dialog')!;
  dlg.showModal = vi.fn();
  dlg.close = closeDialog;
  await click('Điểm yếu');

  const openBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Mở câu hỏi')!;
  expect(openBtn.className).toContain('min-h-[48px]');

  await click('Tạo Cloze');
  expect(ashApi.qbankGetPreviewQuestion).toHaveBeenCalledWith(101);
  const drawer = host.querySelector('.inline-cloze-drawer')!;
  expect(drawer).not.toBeNull();
  expect(drawer.querySelector('textarea')!.value).toContain('Ưu tiên video laryngoscope');

  const wrapBtn = [...drawer.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Bọc {{c1::...}}'),
  )!;
  await act(async () => wrapBtn.click());
  const saveBtn = [...drawer.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Lưu vào FSRS'),
  )!;
  await act(async () => saveBtn.click());
  expect(ashApi.flashcardCreateCard).toHaveBeenCalledWith(
    expect.objectContaining({ sourceKind: 'qbank', sourceQuestionId: 101 }),
  );
  expect(onDataChanged).toHaveBeenCalledTimes(1);
  const closeDrawerBtn = drawer.querySelector<HTMLButtonElement>('button[aria-label="Đóng khung tạo thẻ"]')!;
  await act(async () => closeDrawerBtn.click());

  vi.mocked(ashApi.practiceCramQuestions).mockResolvedValueOnce({
    kind: 'practice',
    state: {
      session: {
        id: 'practice:cram:studio-1',
        mode: 'tutor',
        status: 'inProgress',
        title: 'Ôn cấp tốc',
        keepCaseOrder: false,
        totalItems: 1,
        currentItemOrdinal: 1,
        timeLimitSeconds: null,
        startedEpochMs: 1000,
        deadlineEpochMs: null,
        lastObservedEpochMs: 1000,
        remainingMs: null,
        pausedEpochMs: null,
        submittedEpochMs: null,
        abandonedEpochMs: null,
        submissionReason: null,
        answeredCount: 0,
        correctCount: 0,
        incorrectCount: 0,
        unansweredCount: 1,
        scorePercent: null,
        createdAtUtc: '',
        updatedAtUtc: '',
      },
      activeItem: {
        sessionItemId: 1,
        itemOrdinal: 1,
        questionId: 101,
        questionRevisionId: 11,
        externalId: 'AW-101',
        moduleExternalId: 'M1',
        moduleName: 'Đường thở',
        lessonExternalId: 'L1',
        lessonName: 'Bài 1',
        difficulty: 3,
        isLocked: false,
        isFlagged: false,
        isSubmitted: false,
        draftOptionOrdinal: null,
        selectedOptionOrdinal: null,
        isCorrect: null,
        isUnanswered: null,
        activeFocusMs: null,
        stem: 'Bệnh nhân Mallampati IV cần chuẩn bị gì?',
        keyInfoPhrases: [],
        stemTermSpans: [],
        vitals: null,
        media: [],
        options: [],
        attendingTip: null,
        keyLearningPoint: null,
        keyLearningTermSpans: [],
        referenceSource: null,
        caseContext: null,
        srs: null,
        previousAttempt: null,
      },
      navItems: [],
    },
  });

  const rowCramBtn = host.querySelector<HTMLButtonElement>('[data-testid="studio-row-cram-101"]')!;
  expect(rowCramBtn.textContent).toBe('Ôn cấp tốc');
  expect(host.querySelector('footer')?.textContent).toContain('Ôn cấp tốc · Không cập nhật FSRS');
  await act(async () => rowCramBtn.click());
  expect(ashApi.practiceCramQuestions).toHaveBeenCalledWith([101]);
  expect(resume).toHaveBeenCalledWith('practice:cram:studio-1');

  await act(async () => openBtn.click());
  expect(onOpenQuestion).toHaveBeenCalledWith(101);
  expect(closeDialog).toHaveBeenCalled();
});

it('khóa mở câu hỏi, tạo Cloze và ôn cấp tốc khi đang trong chế độ Strict Exam', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === 'studio_card_action') return null;
    return {
      total: 1,
      topics: {},
      lessons: {},
      samples: 5,
      underSampled: 0,
      skipped: 0,
      asOf: 100,
      rows: [
        {
          id: '101',
          questionId: 101,
          title: 'Câu khóa thi thử',
          topic: 'A',
          lesson: '',
          reasons: ['Hay sai'],
          updated: false,
          evidence: '',
          revision: 1,
        },
      ],
    };
  });

  await act(async () => {
    root.render(<Studio key="strict-exam" resume={vi.fn()} onOpenQuestion={vi.fn()} isStrictExam={true} />);
  });
  host.querySelector('dialog')!.showModal = vi.fn();
  await click('Điểm yếu');

  expect(host.textContent).toContain('Thi thử nghiêm ngặt');
  expect([...host.querySelectorAll('button')].find((b) => b.textContent === 'Mở câu hỏi')?.disabled).toBe(true);
  expect([...host.querySelectorAll('button')].find((b) => b.textContent === 'Tạo Cloze')?.disabled).toBe(true);
  const strictRowCramBtn = host.querySelector<HTMLButtonElement>('[data-testid="studio-row-cram-101"]');
  expect(strictRowCramBtn?.textContent).toBe('Ôn cấp tốc');
  expect(strictRowCramBtn?.disabled).toBe(true);
  expect(ashApi.qbankGetPreviewQuestion).not.toHaveBeenCalled();
});

it('không khóa Ôn cấp tốc trong Điểm yếu khi phiên practice:cram trước đó đã ở trạng thái submitted', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === 'studio_card_action') return null;
    return {
      total: 1,
      topics: { T1: 'Đường thở' },
      lessons: {},
      samples: 8,
      underSampled: 0,
      skipped: 0,
      asOf: 100,
      rows: [
        {
          id: '101',
          questionId: 101,
          title: 'Đặt nội khí quản khó',
          topic: 'Đường thở',
          lesson: 'Bài 1',
          reasons: ['Hay sai'],
          updated: false,
          evidence: 'Lần gần nhất sai',
          revision: 1,
        },
      ],
    };
  });
  vi.mocked(ashApi.practiceGetSession).mockResolvedValueOnce({
    kind: 'practice',
    state: {
      session: {
        id: 'practice:cram:done-1',
        mode: 'tutor',
        status: 'submitted',
        title: 'Ôn cấp tốc',
        keepCaseOrder: false,
        totalItems: 1,
        currentItemOrdinal: 1,
        timeLimitSeconds: null,
        startedEpochMs: 1000,
        deadlineEpochMs: null,
        lastObservedEpochMs: 1000,
        remainingMs: null,
        pausedEpochMs: null,
        submittedEpochMs: 2000,
        abandonedEpochMs: null,
        submissionReason: 'completed',
        answeredCount: 1,
        correctCount: 1,
        incorrectCount: 0,
        unansweredCount: 0,
        scorePercent: 100,
        createdAtUtc: '',
        updatedAtUtc: '',
      },
      activeItem: {
        sessionItemId: 1,
        itemOrdinal: 1,
        questionId: 101,
        questionRevisionId: 11,
        externalId: 'AW-101',
        moduleExternalId: 'M1',
        moduleName: 'Đường thở',
        lessonExternalId: 'L1',
        lessonName: 'Bài 1',
        difficulty: 3,
        isLocked: false,
        isFlagged: false,
        isSubmitted: true,
        draftOptionOrdinal: 1,
        selectedOptionOrdinal: 1,
        isCorrect: true,
        isUnanswered: false,
        activeFocusMs: null,
        stem: 'Stem',
        keyInfoPhrases: [],
        stemTermSpans: [],
        vitals: null,
        media: [],
        options: [],
        attendingTip: null,
        keyLearningPoint: null,
        keyLearningTermSpans: [],
        referenceSource: null,
        caseContext: null,
        srs: null,
        previousAttempt: null,
      },
      navItems: [],
    },
  });

  await act(async () => {
    root.render(<Studio key="submitted-practice" resume={vi.fn()} onOpenQuestion={vi.fn()} />);
  });
  host.querySelector('dialog')!.showModal = vi.fn();
  await click('Điểm yếu');

  const rowCramBtn = host.querySelector<HTMLButtonElement>('[data-testid="studio-row-cram-101"]');
  const checkbox = host.querySelector<HTMLInputElement>('article input[type="checkbox"]');
  expect(rowCramBtn?.textContent).toBe('Ôn cấp tốc');
  expect(host.querySelector('footer')?.textContent).toContain('Ôn cấp tốc · Không cập nhật FSRS');
  expect(checkbox?.disabled).toBe(false);
  expect(rowCramBtn?.disabled).toBe(false);
  expect(host.textContent).not.toContain('Quay lại phiên tạm');
});
