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
    flashcardCountsByQuestions: vi.fn(async () => ({})),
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
  vi.mocked(ashApi.flashcardCountsByQuestions).mockResolvedValue({});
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
  expect(openBtn.className).toContain('min-h-touch');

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

const flush = async () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

it('#496 · Studio chỉ đếm thẻ của trang hiện tại, hiện huy hiệu, lọc "Chưa có thẻ" và cập nhật ngay sau khi lưu Cloze', async () => {
  const page1Rows = Array.from({ length: 50 }, (_, idx) => {
    const qid = 101 + idx;
    return {
      id: String(qid),
      questionId: qid,
      title: `Câu ${qid}`,
      topic: 'Đường thở',
      lesson: 'Bài 1',
      reasons: ['Hay sai'],
      updated: false,
      evidence: '',
      revision: 1,
    };
  });
  const page2Rows = [
    {
      id: '201',
      questionId: 201,
      title: 'Câu 201',
      topic: 'Đường thở',
      lesson: 'Bài 2',
      reasons: ['Hay sai'],
      updated: false,
      evidence: '',
      revision: 1,
    },
  ];
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === 'studio_card_action') return null;
    if (cmd === 'studio_cram') return { items: [], removed: 0, added: 0 };
    const { filter } = args as { filter: { offset: number } };
    return {
      total: 51,
      topics: { T1: 'Đường thở' },
      lessons: {},
      samples: 51,
      underSampled: 0,
      skipped: 0,
      asOf: 100,
      rows: filter.offset ? page2Rows : page1Rows,
    };
  });
  vi.mocked(ashApi.flashcardCountsByQuestions)
    .mockResolvedValueOnce({ '101': 2, '103': 1 })
    .mockResolvedValueOnce({ '101': 2, '102': 1, '103': 1 })
    .mockResolvedValueOnce({ '201': 3 });
  vi.mocked(ashApi.qbankGetPreviewQuestion).mockResolvedValueOnce({
    questionId: 102,
    revisionId: 12,
    externalId: 'AW-102',
    moduleName: 'Đường thở',
    lessonName: 'Bài 1',
    difficulty: 3,
    stem: 'Câu hỏi kiểm thử 102.',
    stemTermSpans: [],
    options: [
      { ordinal: 1, optionLabel: 'A', optionText: 'Lựa chọn A', isCorrect: true, rationale: 'Đúng.' },
    ],
    attendingTip: 'Mẹo 102.',
    keyLearningPoint: 'Điểm nhớ 102 video laryngoscope.',
    keyLearningTermSpans: [],
    referenceSource: "Miller's Anesthesia",
    media: [],
  });
  vi.mocked(ashApi.flashcardCreateCard).mockResolvedValueOnce({
    id: 'fc-102',
    deckId: 'deck-default',
    deckName: 'Bộ thẻ mặc định',
    cardType: 'cloze',
    front: '...',
    back: '',
    clozeTemplate: 'Điểm nhớ 102 {{c1::video laryngoscope}}.',
    extraNote: null,
    imageRefs: [],
    sourceKind: 'qbank',
    sourceRef: {},
    sourceQuestionId: 102,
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
    root.render(<Studio key="counts-loop" resume={vi.fn()} onOpenQuestion={vi.fn()} />);
  });
  const countsDialog = host.querySelector('dialog')!;
  countsDialog.showModal = vi.fn(() => {
    countsDialog.open = true;
  });
  await click('Điểm yếu');
  await flush();

  // Chỉ truyền tối đa 50 ID của trang hiện tại, không truyền trang 2 (201).
  const firstCallIds = vi.mocked(ashApi.flashcardCountsByQuestions).mock.calls[0][0];
  expect(firstCallIds).toHaveLength(50);
  expect(firstCallIds[0]).toBe(101);
  expect(firstCallIds[49]).toBe(150);
  expect(firstCallIds).not.toContain(201);

  expect(host.querySelector('[data-testid="studio-row-card-count-101"]')?.textContent).toBe('Đã có 2 thẻ');
  expect(host.querySelector('[data-testid="studio-row-card-count-103"]')?.textContent).toBe('Đã có 1 thẻ');
  expect(host.querySelector('[data-testid="studio-row-card-count-102"]')).toBeNull();

  // Lọc "Chưa có thẻ" ẩn 101 và 103, còn 48 dòng.
  const withoutCardRadio = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Lọc theo thẻ FSRS-5"] button')][1];
  expect(withoutCardRadio.textContent).toContain('Chưa có thẻ (48)');
  await act(async () => withoutCardRadio.click());
  expect(host.querySelectorAll('.studio-list article')).toHaveLength(48);

  // "Chọn 10 mục đầu" chỉ chọn 10 dòng đang hiển thị (102, 104..112) và idempotent.
  const selectFirst10Btn = host.querySelector<HTMLButtonElement>('[data-testid="studio-select-first-10"]')!;
  await act(async () => selectFirst10Btn.click());
  expect(host.querySelector('footer [role="status"]')?.textContent).toContain('Đã chọn 10');
  const getCheckedTitles = () =>
    [...host.querySelectorAll('.studio-list article')]
      .filter(a => a.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked)
      .map(a => a.querySelector('strong')?.textContent);
  const checkedTitles = getCheckedTitles();
  expect(checkedTitles).toHaveLength(10);
  expect(checkedTitles[0]).toBe('Câu 102');
  expect(checkedTitles).not.toContain('Câu 101');
  expect(checkedTitles).not.toContain('Câu 103');

  // Bấm lần thứ 2 liên tiếp vẫn giữ nguyên đúng 10 mục đã chọn (idempotent).
  await act(async () => selectFirst10Btn.click());
  expect(host.querySelector('footer [role="status"]')?.textContent).toContain('Đã chọn 10');
  expect(getCheckedTitles()).toEqual(checkedTitles);

  // Lưu Cloze cho câu 102 -> đồng bộ lại ngay, câu 102 rời nhóm "Chưa có thẻ" (48 -> 47).
  const firstClozeBtn = [...host.querySelectorAll<HTMLButtonElement>('.studio-row-actions button')].find(
    b => b.textContent === 'Tạo Cloze',
  )!;
  await act(async () => firstClozeBtn.click());
  const drawer = host.querySelector('.inline-cloze-drawer')!;
  const wrapBtn = [...drawer.querySelectorAll('button')].find(b => b.textContent?.includes('Bọc {{c1::...}}'))!;
  await act(async () => wrapBtn.click());
  const saveBtn = [...drawer.querySelectorAll('button')].find(b => b.textContent?.includes('Lưu vào FSRS'))!;
  await act(async () => saveBtn.click());
  await flush();
  await act(async () => drawer.querySelector<HTMLButtonElement>('[aria-label="Đóng khung tạo thẻ"]')!.click());
  expect(host.querySelectorAll('.studio-list article')).toHaveLength(47);
  expect(withoutCardRadio.textContent).toContain('Chưa có thẻ (47)');
  // Nút trigger gốc đã rời DOM khi câu 102 rời nhóm "Chưa có thẻ" -> focus vẫn nằm trong dialog.studio-dialog.
  const studioDialog = host.querySelector('dialog.studio-dialog')!;
  expect(document.activeElement).not.toBe(document.body);
  expect(studioDialog.contains(document.activeElement)).toBe(true);

  // Quay lại "Tất cả" thấy ngay badge "Đã có 1 thẻ" trên câu 102.
  const allRadio = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Lọc theo thẻ FSRS-5"] button')][0];
  await act(async () => allRadio.click());
  expect(host.querySelector('[data-testid="studio-row-card-count-102"]')?.textContent).toBe('Đã có 1 thẻ');

  // Chuyển sang trang 2 chỉ gọi IPC cho [201].
  await click('Sau');
  await flush();
  expect(vi.mocked(ashApi.flashcardCountsByQuestions).mock.calls.at(-1)?.[0]).toEqual([201]);
  expect(host.querySelector('[data-testid="studio-row-card-count-201"]')?.textContent).toBe('Đã có 3 thẻ');
});

it('#496 · Studio lỗi hoặc payload sai kiểu từ flashcardCountsByQuestions giữ đủ dòng, báo trung thực và phục hồi khi Thử lại', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === 'studio_card_action') return null;
    return {
      total: 2,
      topics: {},
      lessons: {},
      samples: 5,
      underSampled: 0,
      skipped: 0,
      asOf: 100,
      rows: [
        { id: '101', questionId: 101, title: 'Câu 101', topic: 'A', lesson: '', reasons: [], updated: false, evidence: '', revision: 1 },
        { id: '102', questionId: 102, title: 'Câu 102', topic: 'A', lesson: '', reasons: [], updated: false, evidence: '', revision: 1 },
      ],
    };
  });
  vi.mocked(ashApi.flashcardCountsByQuestions)
    .mockRejectedValueOnce(new Error('IPC error'))
    .mockResolvedValueOnce([] as unknown as Record<string, number>)
    .mockResolvedValueOnce({ '101': 1 });

  await act(async () => {
    root.render(<Studio key="counts-error" resume={vi.fn()} />);
  });
  host.querySelector('dialog')!.showModal = vi.fn();
  await click('Điểm yếu');
  await flush();

  expect(host.textContent).toContain('Chưa xác định số thẻ.');
  const withoutRadio = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Lọc theo thẻ FSRS-5"] button')][1];
  expect(withoutRadio.textContent).toContain('Chưa có thẻ (—)');
  expect(withoutRadio.disabled).toBe(true);
  expect(host.querySelectorAll('.studio-list article')).toHaveLength(2);
  expect(host.querySelector('[data-testid^="studio-row-card-count-"]')).toBeNull();

  // Lần thử lại 1: payload mảng sai kiểu -> vẫn báo trung thực.
  await click('Thử lại');
  await flush();
  expect(host.textContent).toContain('Chưa xác định số thẻ.');
  expect(withoutRadio.disabled).toBe(true);

  // Lần thử lại 2: phục hồi bình thường.
  await click('Thử lại');
  await flush();
  expect(host.textContent).not.toContain('Chưa xác định số thẻ.');
  expect(withoutRadio.disabled).toBe(false);
  expect(withoutRadio.textContent).toContain('Chưa có thẻ (1)');
  expect(host.querySelector('[data-testid="studio-row-card-count-101"]')?.textContent).toBe('Đã có 1 thẻ');
});

it('#496 · Studio tab Thẻ & CardCram nối nguồn câu hỏi/PDF, ẩn khi thiếu bookId/pageIndex hoặc thẻ thủ công và khóa khi Strict Exam', async () => {
  const onOpenQuestion = vi.fn();
  const onOpenBook = vi.fn();
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === 'studio_card_action') return null;
    return {
      total: 4,
      topics: {},
      lessons: {},
      samples: 4,
      underSampled: 0,
      skipped: 0,
      asOf: 100,
      rows: [
        {
          id: 'c-both',
          title: 'Thẻ đủ hai nguồn',
          topic: 'Bộ thẻ A',
          lesson: '',
          reasons: ['Khó nhớ'],
          updated: false,
          evidence: '',
          revision: 1,
          sourceQuestionId: 101,
          sourceHighlightId: 'hl-99',
          bookId: 'book-miller',
          bookTitle: "Miller's Anesthesia",
          pageIndex: 12,
        },
        {
          id: 'c-soft-deleted',
          title: 'Thẻ mất sách nhưng còn highlightId',
          topic: 'Bộ thẻ A',
          lesson: '',
          reasons: ['Khó nhớ'],
          updated: false,
          evidence: '',
          revision: 1,
          sourceHighlightId: 'hl-deleted',
        },
        {
          id: 'c-manual',
          title: 'Thẻ thủ công',
          topic: 'Bộ thẻ A',
          lesson: '',
          reasons: [],
          updated: false,
          evidence: '',
          revision: 1,
        },
        {
          id: 'c-q-only',
          title: 'Thẻ chỉ có câu hỏi',
          topic: 'Bộ thẻ A',
          lesson: '',
          reasons: [],
          updated: false,
          evidence: '',
          revision: 1,
          sourceQuestionId: 202,
        },
      ],
    };
  });

  await act(async () => {
    root.render(<Studio key="cards-sources" resume={vi.fn()} onOpenQuestion={onOpenQuestion} onOpenBook={onOpenBook} />);
  });
  host.querySelector('dialog')!.showModal = vi.fn();
  await click('Điểm yếu');
  await click('Thẻ');
  await flush();

  const articles = [...host.querySelectorAll('.studio-list article')];
  expect(articles[0].querySelectorAll('.studio-row-actions button')).toHaveLength(2);
  expect(articles[1].querySelector('.studio-row-actions')).toBeNull();
  expect(articles[2].querySelector('.studio-row-actions')).toBeNull();
  expect([...articles[3].querySelectorAll('.studio-row-actions button')].map(b => b.textContent)).toEqual(['Xem câu hỏi nguồn']);

  const [openQBtn, firstPdfBtn] = [...articles[0].querySelectorAll<HTMLButtonElement>('.studio-row-actions button')];
  expect(firstPdfBtn.title).toContain("Miller's Anesthesia");
  await act(async () => openQBtn.click());
  expect(onOpenQuestion).toHaveBeenCalledWith(101);
  // Nút nguồn gọi close() nên mở lại sheet & tab Thẻ để bấm nút PDF.
  await click('Điểm yếu');
  await click('Thẻ');
  await flush();
  const reopenPdfBtn = [...host.querySelectorAll('.studio-list article')[0].querySelectorAll<HTMLButtonElement>('.studio-row-actions button')][1];
  await act(async () => reopenPdfBtn.click());
  expect(onOpenBook).toHaveBeenCalledWith('book-miller', 12, 'hl-99');

  // Strict Exam: ẩn cả hai nút nguồn ở tab Thẻ.
  await act(async () => {
    root.render(<Studio key="cards-strict" resume={vi.fn()} onOpenQuestion={onOpenQuestion} onOpenBook={onOpenBook} isStrictExam={true} />);
  });
  host.querySelector('dialog')!.showModal = vi.fn();
  await click('Điểm yếu');
  await click('Thẻ');
  await flush();
  expect(host.querySelectorAll('.studio-row-actions button')).toHaveLength(0);

  // CardCram: hiển thị anh em ngay sau <section className="studio-list"> và ẩn khi Strict Exam.
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === 'studio_card_action') {
      return {
        session: 'cram-1',
        turn: 0,
        total: 1,
        skipped: 0,
        id: 'c-both',
        version: 1,
        front: 'Mặt trước thẻ',
        back: null,
        occlusion: false,
        sourceQuestionId: 303,
        sourceHighlightId: 'hl-cram',
        bookId: 'book-morgan',
        bookTitle: 'Morgan & Mikhail',
        pageIndex: 5,
      };
    }
    return { total: 0, topics: {}, lessons: {}, samples: 0, underSampled: 0, skipped: 0, asOf: 100, rows: [] };
  });
  await act(async () => {
    root.render(<Studio key="card-cram-sources" resume={vi.fn()} onOpenQuestion={onOpenQuestion} onOpenBook={onOpenBook} />);
  });
  host.querySelector('dialog')!.showModal = vi.fn();
  await click('Điểm yếu');
  await flush();
  const listEl = host.querySelector('.studio-pane > .studio-list')!;
  expect(listEl.nextElementSibling?.matches('.studio-source-actions')).toBe(true);
  const [cramQBtn] = [...host.querySelectorAll<HTMLButtonElement>('.studio-source-actions button')];
  await act(async () => cramQBtn.click());
  expect(onOpenQuestion).toHaveBeenCalledWith(303);
  await click('Điểm yếu');
  await flush();
  const [, cramPdfBtn] = [...host.querySelectorAll<HTMLButtonElement>('.studio-source-actions button')];
  await act(async () => cramPdfBtn.click());
  expect(onOpenBook).toHaveBeenCalledWith('book-morgan', 5, 'hl-cram');

  await act(async () => {
    root.render(<Studio key="card-cram-strict" resume={vi.fn()} onOpenQuestion={onOpenQuestion} onOpenBook={onOpenBook} isStrictExam={true} />);
  });
  host.querySelector('dialog')!.showModal = vi.fn();
  await click('Điểm yếu');
  await flush();
  expect(host.querySelector('.studio-source-actions')).toBeNull();
});

it('#496 · Xoay Red Magic Astra giữ bộ lọc "Chưa có thẻ" & InlineClozeDrawer, đồng thời chặn phím tắt khi Telex/VNI đang composing', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === 'studio_card_action') return null;
    return {
      total: 2,
      topics: { T1: 'Đường thở' },
      lessons: {},
      samples: 5,
      underSampled: 0,
      skipped: 0,
      asOf: 100,
      rows: [
        { id: '101', questionId: 101, title: 'Câu 101', topic: 'Đường thở', lesson: '', reasons: ['Hay sai'], updated: false, evidence: '', revision: 1 },
        { id: '102', questionId: 102, title: 'Câu 102', topic: 'Đường thở', lesson: '', reasons: ['Hay sai'], updated: false, evidence: '', revision: 1 },
      ],
    };
  });
  vi.mocked(ashApi.flashcardCountsByQuestions).mockResolvedValue({ '101': 1 });
  vi.mocked(ashApi.qbankGetPreviewQuestion).mockResolvedValueOnce({
    questionId: 102,
    revisionId: 12,
    externalId: 'AW-102',
    moduleName: 'Đường thở',
    lessonName: 'Bài 1',
    difficulty: 3,
    stem: 'Đề bài 102.',
    stemTermSpans: [],
    options: [{ ordinal: 1, optionLabel: 'A', optionText: 'A', isCorrect: true, rationale: 'Đúng.' }],
    attendingTip: '',
    keyLearningPoint: 'Điểm nhớ 102.',
    keyLearningTermSpans: [],
    referenceSource: '',
    media: [],
  });

  await act(async () => {
    root.render(<Studio key="rotate-ime" resume={vi.fn()} />);
  });
  host.querySelector('dialog')!.showModal = vi.fn();
  await click('Điểm yếu');
  await flush();

  const withoutRadio = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Lọc theo thẻ FSRS-5"] button')][1];
  await act(async () => withoutRadio.click());
  expect(withoutRadio.getAttribute('aria-checked')).toBe('true');

  // Mở InlineClozeDrawer cho câu 102.
  await click('Tạo Cloze');
  expect(host.querySelector('.inline-cloze-drawer')).not.toBeNull();

  // Xoay màn hình Dọc <-> Ngang (Red Magic Astra 900x1440 <-> 1440x900).
  const resize = async (width: number, height: number) => act(async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    window.dispatchEvent(new Event('resize'));
  });
  await resize(1440, 900);
  await resize(900, 1440);
  expect(host.querySelector('.inline-cloze-drawer')).not.toBeNull();
  expect(withoutRadio.getAttribute('aria-checked')).toBe('true');

  // Gõ Telex/VNI (isComposing / keyCode 229) trên nút Lưu vào FSRS không kích hoạt flashcardCreateCard.
  const saveBtn = [...host.querySelectorAll<HTMLButtonElement>('.inline-cloze-drawer button')].find(b =>
    b.textContent?.includes('Lưu vào FSRS'),
  )!;
  let e1!: KeyboardEvent;
  let e2!: KeyboardEvent;
  await act(async () => {
    e1 = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    Object.defineProperty(e1, 'isComposing', { value: true });
    saveBtn.dispatchEvent(e1);
    e2 = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true });
    saveBtn.dispatchEvent(e2);
  });
  expect(e1.defaultPrevented).toBe(true);
  expect(e2.defaultPrevented).toBe(true);
  expect(ashApi.flashcardCreateCard).not.toHaveBeenCalled();

  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Đóng khung tạo thẻ"]')!.click());
  expect(host.querySelectorAll('.studio-list article')).toHaveLength(1);
});

it('#525 · huy hiệu lý do gắn data-tone, thanh bối cảnh Cloze quay lại danh sách và sân khấu Ôn cấp tốc có thanh tiến độ SVG', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === 'studio_card_action') return null;
    if (cmd === 'studio_report') {
      return {
        total: 1,
        topics: { t1: 'Đường thở' },
        lessons: {},
        samples: 9,
        underSampled: 0,
        skipped: 0,
        asOf: 100,
        rows: [
          {
            id: '104',
            questionId: 104,
            topic: 'Đường thở',
            title: 'Câu #104 LAST',
            reasons: ['Chuyên đề yếu · 1/9 câu đúng (11%)', 'Sai 3/3 lần', 'Đúng sau 120 giây'],
            evidence: 'Bằng chứng thử nghiệm',
          },
        ],
      };
    }
    return { items: [], removed: 0, added: 0 };
  });
  vi.mocked(ashApi.qbankGetPreviewQuestion).mockResolvedValueOnce({
    questionId: 104,
    revisionId: 14,
    externalId: 'LAST-104',
    moduleName: 'Đường thở',
    lessonName: 'Bài 1',
    difficulty: 3,
    stem: 'Liều bolus nhũ tương lipid 20% trong LAST?',
    stemTermSpans: [],
    options: [
      {
        ordinal: 1,
        optionLabel: 'A',
        optionText: '1,5 mL/kg',
        isCorrect: true,
        rationale: 'Theo phác đồ ASRA.',
      },
    ],
    attendingTip: 'Giảm liều adrenaline dưới 1 mcg/kg.',
    keyLearningPoint: 'Bolus 1,5 mL/kg trong 1 phút.',
    keyLearningTermSpans: [],
    referenceSource: "Miller's Anesthesia, tr. 912",
    media: [],
  });

  await act(async () => root.render(<Studio key="bento-525" resume={vi.fn()} />));
  host.querySelector<HTMLButtonElement>('.studio-trigger')!.click();
  await flush();

  const chips = [...host.querySelectorAll<HTMLElement>('.studio-reason-chip')];
  expect(chips.map(c => c.getAttribute('data-tone'))).toEqual(['warn', 'danger', 'info']);
  expect(chips[0].textContent).toBe('Chuyên đề yếu · 1/9 câu đúng (11,1%)');
  expect(chips[2].textContent).toBe('Đúng sau 120 giây');
  expect(host.querySelector('article.studio-item-card')).not.toBeNull();

  // Mở Cloze và kiểm tra thanh bối cảnh .studio-cloze-bar quay lại danh sách.
  await click('Tạo Cloze');
  const backBtn = [...host.querySelectorAll<HTMLButtonElement>('.studio-cloze-bar button')].find(b =>
    b.textContent?.includes('Quay lại danh sách'),
  )!;
  expect(backBtn).toBeDefined();
  expect(host.querySelector('.studio-cloze-context')?.textContent).toContain('Câu #104');
  await act(async () => backBtn.click());
  expect(host.querySelector('.studio-cloze')).toBeNull();

  // Kiểm tra huy hiệu lý do thật ở chế độ Thẻ (lapses + recent).
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === 'studio_card_action') return null;
    if (cmd === 'studio_report') {
      const f = (args as { filter: { cards: boolean } }).filter;
      return {
        total: 1,
        topics: {},
        lessons: {},
        samples: 4,
        underSampled: 0,
        skipped: 0,
        asOf: 100,
        rows: f.cards
          ? [
              {
                id: 'c1',
                topic: 'Bộ mặc định',
                title: 'Thẻ khó nhớ mới tạo',
                reasons: ['Khó nhớ · 4 lần quên', 'Tạo trong 7 ngày qua'],
                evidence: 'Dẫn chứng thẻ',
              },
            ]
          : [],
      };
    }
    return { items: [], removed: 0, added: 0 };
  });
  await click('Thẻ');
  await flush();
  const cardChips = [...host.querySelectorAll<HTMLElement>('.studio-reason-chip')];
  expect(cardChips.map(c => c.getAttribute('data-tone'))).toEqual(['danger', 'info']);
  expect(cardChips[0].textContent).toBe('Khó nhớ · 4 lần quên');

  // Sân khấu Ôn cấp tốc chữ có thanh tiến độ SVG và thẻ câu hỏi/đáp án.
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === 'studio_card_action') {
      return {
        session: 's1',
        turn: 2,
        total: 5,
        skipped: 1,
        id: 'card-1',
        version: 1,
        front: 'Liều bolus lipid 20%?',
        back: '1,5 mL/kg trong 1 phút',
        occlusion: false,
      };
    }
    return { total: 0, topics: {}, lessons: {}, samples: 0, asOf: 100, rows: [] };
  });
  await act(async () => root.render(<Studio key="cram-525" resume={vi.fn()} />));
  host.querySelector<HTMLButtonElement>('.studio-trigger')!.click();
  await flush();

  expect(host.querySelector('.studio-cram-telemetry svg.studio-cram-progress')).not.toBeNull();
  expect(host.querySelector('.studio-cram-card h3')?.textContent).toBe('Liều bolus lipid 20%?');
  expect(host.querySelector('.studio-cram-answer p')?.textContent).toBe('1,5 mL/kg trong 1 phút');
});

it('#529 · quickLaunch leeches chạy thẳng studio_report -> studio_cram(plan/confirm) -> sân khấu thẻ & không lặp khi mở Điểm yếu lại', async () => {
  const calls: string[] = [];
  let cramStep = 0;
  let reopenReport = false;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    calls.push(String(cmd));
    if (cmd === 'studio_card_action') {
      return !reopenReport && calls.filter(c => c === 'studio_cram').length >= 2
        ? {
            session: 's-leech',
            turn: 0,
            total: 1,
            skipped: 0,
            id: 'c-1',
            version: 1,
            front: 'Thẻ khó nhớ #1',
            back: null,
            occlusion: false,
          }
        : null;
    }
    if (cmd === 'studio_report') {
      const f = (args as { filter: { cards: boolean } }).filter;
      return {
        asOf: 500,
        total: f.cards ? 1 : 0,
        samples: 5,
        underSampled: 0,
        skipped: 0,
        topics: {},
        lessons: {},
        rows: f.cards ? [{ id: 'c-1', title: 'Thẻ khó nhớ #1', topic: 'Deck', reasons: ['Khó nhớ · 3 lần quên'] }] : [],
      };
    }
    if (cmd === 'studio_cram') {
      cramStep += 1;
      return {
        items: [['c-1', 1]],
        session: cramStep === 2 ? 's-leech' : null,
        removed: 0,
        added: 0,
      };
    }
    return null;
  });

  await act(async () => {
    root.render(<Studio key="ql-leeches" resume={vi.fn()} quickLaunch={{ mode: 'leeches', seq: 1 }} />);
  });
  await flush();
  await flush();
  expect(calls).toContain('studio_report');
  expect(calls.filter(c => c === 'studio_cram')).toHaveLength(2);
  expect(host.querySelector('.studio-cram-card h3')?.textContent).toBe('Thẻ khó nhớ #1');

  // Đóng dialog rồi mở lại thủ công "Điểm yếu" không tự chạy lại quickLaunch cũ.
  const closeBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Thu lại')!;
  reopenReport = true;
  await act(async () => closeBtn.click());
  const cramBefore = calls.filter(c => c === 'studio_cram').length;
  await click('Điểm yếu');
  await flush();
  expect(host.querySelector('.studio-report')).not.toBeNull();
  expect(calls.filter(c => c === 'studio_cram')).toHaveLength(cramBefore);
});

it('#529 · quickLaunch weak_questions gọi resume(confirmed.session)', async () => {
  const resume = vi.fn();
  let cramStep = 0;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === 'studio_card_action') return null;
    if (cmd === 'studio_report') {
      return {
        asOf: 600,
        total: 1,
        samples: 5,
        underSampled: 0,
        skipped: 0,
        topics: {},
        lessons: {},
        rows: [{ id: '42', questionId: 42, title: 'Câu điểm yếu #42', topic: 'GMHS', reasons: ['Sai 3/3 lần'] }],
      };
    }
    if (cmd === 'studio_cram') {
      cramStep += 1;
      return {
        items: [['42', 1]],
        session: cramStep === 2 ? 'sess-weak-42' : null,
        removed: 0,
        added: 0,
      };
    }
    return null;
  });

  await act(async () => {
    root.render(<Studio key="ql-weak" resume={resume} quickLaunch={{ mode: 'weak_questions', seq: 2 }} />);
  });
  await flush();
  await flush();
  expect(resume).toHaveBeenCalledWith('sess-weak-42');
});

it('#529 · quickLaunch giữ nguyên thông báo lỗi khi đã có phiên nháp hoặc exam_active sau khi studio_report hoàn tất', async () => {
  vi.mocked(ashApi.practiceGetSession).mockResolvedValue({
    kind: 'practice',
    state: {
      session: {
        id: 'practice:cram:active-9',
        mode: 'tutor',
        status: 'in_progress',
      },
      items: [],
    },
  } as never);
  try {
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'studio_report') {
        return {
          asOf: 700,
          total: 1,
          samples: 5,
          underSampled: 0,
          skipped: 0,
          topics: {},
          lessons: {},
          rows: [{ id: '42', questionId: 42, title: 'Câu điểm yếu #42', topic: 'GMHS', reasons: ['Sai 3/3 lần'] }],
        };
      }
      return null;
    });

    await act(async () => {
      root.render(<Studio key="ql-draft-err" resume={vi.fn()} quickLaunch={{ mode: 'weak_questions', seq: 3 }} />);
    });
    await flush();
    await flush();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Bạn đang có một phiên ôn cấp tốc câu hỏi chưa nộp');

    vi.mocked(ashApi.practiceGetSession).mockResolvedValue(null);
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'studio_report') {
        return {
          asOf: 701,
          total: 1,
          samples: 5,
          underSampled: 0,
          skipped: 0,
          topics: {},
          lessons: {},
          rows: [{ id: '42', questionId: 42, title: 'Câu điểm yếu #42', topic: 'GMHS', reasons: ['Sai 3/3 lần'] }],
        };
      }
      if (cmd === 'studio_cram') {
        throw new Error('Hãy kết thúc bài thi trước.');
      }
      return null;
    });

    await act(async () => {
      root.render(<Studio key="ql-exam-err" resume={vi.fn()} quickLaunch={{ mode: 'weak_questions', seq: 4 }} />);
    });
    await flush();
    await flush();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Đang trong phiên Thi thử nghiêm ngặt');

    // Lỗi runCardAction('get') sau khi studio_cram(confirm) thành công vẫn phải giữ thông báo lỗi.
    let cramStep = 0;
    let getCalls = 0;
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === 'studio_card_action') {
        getCalls += 1;
        // Hai lần get lúc mount (effect mặc định + quickLaunch) trả null; lần get sau confirm lỗi.
        if (getCalls >= 3 && (args as { action?: string })?.action === 'get') {
          throw new Error('Không đọc được thẻ cấp tốc.');
        }
        return null;
      }
      if (cmd === 'studio_report') {
        return {
          asOf: 702,
          total: 1,
          samples: 5,
          underSampled: 0,
          skipped: 0,
          topics: {},
          lessons: {},
          rows: [{ id: 'card-99', title: 'Thẻ khó #99', topic: 'GMHS', reasons: ['Lapse 3'] }],
        };
      }
      if (cmd === 'studio_cram') {
        cramStep += 1;
        return { items: [['card-99', 1]], session: cramStep === 2 ? 'cram-card-99' : null, removed: 0, added: 0 };
      }
      return null;
    });

    await act(async () => {
      root.render(<Studio key="ql-card-get-err" resume={vi.fn()} quickLaunch={{ mode: 'leeches', seq: 5 }} />);
    });
    await flush();
    await flush();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Chưa thực hiện được thao tác với thẻ. Hãy thử lại.');

    // Nếu !isCards và confirmed.session rỗng, vẫn hiện lỗi rõ ràng thay vì rơi im lặng về báo cáo.
    cramStep = 0;
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'studio_card_action') return null;
      if (cmd === 'studio_report') {
        return {
          asOf: 703,
          total: 1,
          samples: 5,
          underSampled: 0,
          skipped: 0,
          topics: {},
          lessons: {},
          rows: [{ id: '77', questionId: 77, title: 'Câu điểm yếu #77', topic: 'GMHS', reasons: ['Sai 2/2'] }],
        };
      }
      if (cmd === 'studio_cram') {
        cramStep += 1;
        return { items: [['77', 1]], session: null, removed: 0, added: 0 };
      }
      return null;
    });

    await act(async () => {
      root.render(<Studio key="ql-empty-sess" resume={vi.fn()} quickLaunch={{ mode: 'weak_questions', seq: 6 }} />);
    });
    await flush();
    await flush();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Chưa mở được phiên ôn cấp tốc. Hãy thử lại.');
  } finally {
    vi.mocked(ashApi.practiceGetSession).mockResolvedValue(null);
  }
});
