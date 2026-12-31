import { parse as parseCss } from 'postcss';
import { act } from 'react';
import { beginStoreRestore, invalidateStoreGeneration } from '../../lib/storeGeneration';
import { invoke } from '@tauri-apps/api/core';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UiPrefsContext, useUiPrefs } from '../../lib/uiPrefs';
import { keyboardHintsCss, readSourceCss } from '../../styles/testCss';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', async importOriginal => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(),
  invoke: vi.fn(),
}));

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    spikeGetRuntimeInfo: vi.fn(),
    srsGetQueueCounts: vi.fn(),
    flashcardListDecks: vi.fn(),
    flashcardCreateDeck: vi.fn(),
    flashcardUpdateDeck: vi.fn(),
    flashcardDeleteDeck: vi.fn(),
    flashcardListCards: vi.fn(),
    flashcardCreateCard: vi.fn(),
    flashcardUpdateCard: vi.fn(),
    flashcardDeleteCard: vi.fn(),
    flashcardGetDueQueue: vi.fn(),
    flashcardReviewCard: vi.fn(),
    flashcardSetSuspended: vi.fn(),
    flashcardPickImageFile: vi.fn(),
    flashcardImportImagePath: vi.fn(),
    flashcardImportImageBytes: vi.fn(),
    flashcardPickImageAndroid: vi.fn(),
    flashcardCaptureImageAndroid: vi.fn(),
  },
}));

// jsdom không tải được ảnh nên không bấm Lưu thật trong trình sửa thẻ che ảnh.
vi.mock('../studio/ImageEditor', () => ({
  ImageEditor: ({ close }: { close: (saved: boolean) => void }) => (
    <button type="button" onClick={() => close(true)}>Lưu thẻ ảnh</button>
  ),
}));

import {
  ashApi,
  type FlashcardDeckRecord,
  type FlashcardMediaBlobRecord,
  type FlashcardRecord,
  type FlashcardReviewItem,
  type RatingIntervalPreview,
  type SrsCardRecord,
  type SrsQueueCounts,
  type SrsRatingCode,
  type SrsReviewOutcome,
} from '../../lib/tauriApi';
import { FlashcardEditorModal, MAX_FLASHCARD_IMAGE_BYTES } from './FlashcardEditorModal';
import { FlashcardsView } from './FlashcardsView';
import { SwipeableClozeStack } from './SwipeableClozeStack';

const mockedApi = vi.mocked(ashApi);

const SHA_PICKER = '1'.repeat(64);
const SHA_PASTE = '2'.repeat(64);
const SHA_ANDROID_PICK = '3'.repeat(64);
const SHA_ANDROID_CAM = '4'.repeat(64);

const DEFAULT_DECK: FlashcardDeckRecord = {
  id: 'deck-default',
  name: 'Bộ thẻ mặc định',
  description: 'Các thẻ ghi nhớ cốt lõi',
  colorToken: 'teal',
  sortOrder: 0,
  isDefault: true,
  cardCount: 2,
  createdMs: 1000,
  updatedMs: 1000,
};

const CUSTOM_DECK: FlashcardDeckRecord = {
  id: 'deck-pharma',
  name: 'Dược lý Gây mê',
  description: 'Thuốc mê tĩnh mạch và thuốc giãn cơ',
  colorToken: 'cobalt',
  sortOrder: 1,
  isDefault: false,
  cardCount: 1,
  createdMs: 2000,
  updatedMs: 2000,
};

function makeIntervalPreviews(): [
  RatingIntervalPreview,
  RatingIntervalPreview,
  RatingIntervalPreview,
  RatingIntervalPreview,
] {
  return [
    { rating: 1, scheduledDays: 0, dueEpochMs: 1_750_000_060_000, labelVi: '10 phút' },
    { rating: 2, scheduledDays: 1, dueEpochMs: 1_750_086_400_000, labelVi: '1 ngày' },
    { rating: 3, scheduledDays: 3, dueEpochMs: 1_750_259_200_000, labelVi: '3 ngày' },
    { rating: 4, scheduledDays: 7, dueEpochMs: 1_750_604_800_000, labelVi: '7 ngày' },
  ];
}

function makeSrsCard(flashcardId: string): SrsCardRecord {
  return {
    cardId: `srs-${flashcardId}`,
    cardKind: 'flashcard',
    questionId: null,
    flashcardId,
    pinnedRevisionId: null,
    schedulerVersion: 'fsrs-5',
    state: 'new',
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    dueEpochMs: 1_750_000_000_000,
    lastReviewEpochMs: null,
    reps: 0,
    lapses: 0,
    isSuspended: false,
    createdMs: 1000,
    updatedMs: 1000,
  };
}

const CARD_CLOZE_QBANK: FlashcardRecord = {
  id: 'fc-cloze-1',
  deckId: 'deck-default',
  deckName: 'Bộ thẻ mặc định',
  cardType: 'cloze',
  front: 'Liều cấp cứu sốt cao ác tính là {{...}}',
  back: 'Dantrolene 2.5 mg/kg IV',
  clozeTemplate: 'Liều cấp cứu sốt cao ác tính là {{c1::Dantrolene 2.5 mg/kg IV}}',
  extraNote: 'Lặp lại mỗi 5 phút đến khi ổn định',
  imageRefs: [{ sha256: SHA_PICKER, caption: 'Phác đồ cấp cứu' }],
  sourceKind: 'qbank',
  sourceRef: { questionExternalId: 'GMHS-001' },
  sourceQuestionId: 101,
  sourceHighlightId: null,
  bookId: null,
  bookTitle: null,
  pageIndex: null,
  isSuspended: false,
  dueEpochMs: 1_750_000_000_000,
  createdMs: 1000,
  updatedMs: 1000,
};

const CARD_BASIC_LIB: FlashcardRecord = {
  id: 'fc-basic-2',
  deckId: 'deck-pharma',
  deckName: 'Dược lý Gây mê',
  cardType: 'basic',
  front: 'Cơ chế tác dụng chính của Sugammadex là gì',
  back: 'Bao bọc chọn lọc phân tử Rocuronium và Vecuronium trong huyết tương',
  clozeTemplate: null,
  extraNote: 'Không tác dụng lên Succinylcholine',
  imageRefs: [],
  sourceKind: 'libraryHighlight',
  sourceRef: { bookTitle: 'Miller' },
  sourceQuestionId: null,
  sourceHighlightId: 'hl-99',
  bookId: 'book-miller',
  bookTitle: "Miller's Anesthesia",
  pageIndex: 14,
  isSuspended: false,
  dueEpochMs: 1_750_000_000_000,
  createdMs: 2000,
  updatedMs: 2000,
};

function makeReviewItem(card: FlashcardRecord): FlashcardReviewItem {
  return {
    card,
    srs: makeSrsCard(card.id),
    clozeBlanks:
      card.cardType === 'cloze'
        ? [
            {
              index: 1,
              answer: 'Dantrolene 2.5 mg/kg IV',
              hint: null,
              rawStartByte: 33,
              rawEndByte: 63,
            },
          ]
        : [],
    intervalPreviews: makeIntervalPreviews(),
  };
}

const BULK_DUE_QUEUE_TEST_TIMEOUT_MS = 15_000;

function makeBulkDueBatch(offset: number, count: number): FlashcardReviewItem[] {
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return Array.from({ length: safeCount }, (_, idx) =>
    makeReviewItem({
      ...CARD_BASIC_LIB,
      id: `fc-bulk-${offset + idx + 1}`,
      deckId: DEFAULT_DECK.id,
      deckName: DEFAULT_DECK.name,
      front: `Thẻ hàng loạt ${offset + idx + 1}`,
      back: `Đáp án ${offset + idx + 1}`,
    }),
  );
}

function makeMediaBlob(sha256: string, byteLength = 1024): FlashcardMediaBlobRecord {
  return {
    sha256,
    mimeType: 'image/png',
    fileExt: 'png',
    byteLength,
    width: 320,
    height: 240,
    createdMs: 1000,
    diskPath: `media/flashcards/${sha256}.png`,
    deduplicated: false,
  };
}

function makeQueueCounts(): SrsQueueCounts {
  return {
    qbankDueCount: 4,
    flashcardDueCount: 2,
    totalDueCount: 6,
    qbankTotalCount: 20,
    flashcardTotalCount: 2,
    suspendedCount: 5,
    flashcardSuspendedCount: 0,
  };
}

function setViewportDesktop(desktop: boolean) {
  setViewportWidth(desktop ? 1280 : 390);
}

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: width,
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => {
    const minMatch = /\(min-width:\s*(\d+(?:\.\d+)?)px\)/.exec(query);
    if (minMatch) {
      return {
        matches: width >= Number.parseFloat(minMatch[1]),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    }
    const maxMatch = /\(max-width:\s*(\d+(?:\.\d+)?)px\)/.exec(query);
    return {
      matches: maxMatch ? width <= Number.parseFloat(maxMatch[1]) : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });
}

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function dispatchPointer(
  target: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  coords: { clientX: number; clientY: number; pointerId?: number },
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: coords.clientX,
    clientY: coords.clientY,
    button: 0,
  }) as MouseEvent & { pointerId: number; pointerType: string };
  Object.defineProperty(event, 'pointerId', { value: coords.pointerId ?? 1 });
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  target.dispatchEvent(event);
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.resetAllMocks();
  setViewportDesktop(true);

  mockedApi.spikeGetRuntimeInfo.mockResolvedValue({
    platform: 'windows',
    dataRoot: 'D:\\ash-data',
    booksDir: 'D:\\ash-data\\library',
    maxCacheBytes: 128_000_000,
    maxOpenDocs: 4,
  });
  mockedApi.srsGetQueueCounts.mockResolvedValue(makeQueueCounts());
  mockedApi.flashcardListDecks.mockResolvedValue([DEFAULT_DECK, CUSTOM_DECK]);
  mockedApi.flashcardListCards.mockResolvedValue([CARD_CLOZE_QBANK, CARD_BASIC_LIB]);
  mockedApi.flashcardGetDueQueue.mockResolvedValue([
    makeReviewItem(CARD_CLOZE_QBANK),
    makeReviewItem(CARD_BASIC_LIB),
  ]);
  mockedApi.flashcardReviewCard.mockImplementation(async (flashcardId, rating) => {
    const ratingMap = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' } as const;
    const normalized =
      typeof rating === 'number' ? ratingMap[rating as 1 | 2 | 3 | 4] : rating;
    return {
      card: makeSrsCard(flashcardId),
      log: {
        id: `log-${flashcardId}`,
        cardId: `srs-${flashcardId}`,
        idempotencyKey: 'k-1',
        supersedesLogId: null,
        attemptId: null,
        rating: normalized,
        ratingSource: 'manual',
        stateBefore: 'new',
        stateAfter: 'learning',
        stabilityBefore: 0,
        stabilityAfter: 2.5,
        difficultyBefore: 0,
        difficultyAfter: 5.0,
        elapsedDays: 0,
        scheduledDays: 3,
        reviewEpochMs: 1_750_000_000_000,
        dueEpochMsAfter: 1_750_259_200_000,
        activeFocusMs: 4200,
        schedulerVersion: 'fsrs-5',
        sourceDeviceId: null,
        createdMs: 1_750_000_000_000,
      },
      idempotentReplay: false,
      intervalPreviews: makeIntervalPreviews(),
    } satisfies SrsReviewOutcome;
  });
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
  }
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
});

describe('Ảnh thu nhỏ trong danh sách thẻ', () => {
  const card: FlashcardRecord = {
    ...CARD_BASIC_LIB,
    id: 'fc-image-1',
    sourceKind: 'manual',
    sourceRef: { occlusion: true },
    front: 'Vùng 1 được đánh dấu là gì?',
    back: '',
    extraNote: null,
  };
  const png = 'data:image/png;base64,YWJj';
  const renderList = async (...cards: FlashcardRecord[]) => {
    mockedApi.flashcardListCards.mockResolvedValue(cards);
    await act(async () => root!.render(<FlashcardsView initialCardId={card.id} />));
    return container!.querySelectorAll('.flashcards-list article');
  };

  beforeEach(() => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:thumbnail'), revokeObjectURL: vi.fn() });
  });

  it('tên thẻ và thao tác lấy từ mặt trước, không đọc UUID hay mặt sau', async () => {
    const id = '2eaf9851-0314-43b5-9135-a4400307d04c';
    const [row] = await renderList({
      ...CARD_BASIC_LIB, id, front: '  Câu hỏi\n  ngắn  ', back: 'Mặt sau bí mật',
    });
    expect(row.getAttribute('aria-label')).toBe('Câu hỏi ngắn');
    const actions = () => [...row.querySelectorAll<HTMLButtonElement>('button[aria-label]')];
    expect(actions().map(b => b.getAttribute('aria-label'))).toEqual(expect.arrayContaining([
      'Sửa thẻ: Câu hỏi ngắn', 'Tạm hoãn thẻ: Câu hỏi ngắn', 'Xóa thẻ: Câu hỏi ngắn',
    ]));
    await act(async () => actions().find(b => b.textContent === 'Xóa')!.click());
    expect(row.querySelector('[aria-label="Xác nhận xóa thẻ: Câu hỏi ngắn"]')).toBeTruthy();
    for (const button of actions()) {
      expect(button.getAttribute('aria-label')).toContain(button.textContent!.trim());
      expect(button.getAttribute('aria-label')).not.toContain(id);
      expect(button.getAttribute('aria-label')).not.toContain('Mặt sau');
    }
  });

  it('ghi đúng ba nhãn, chỉ tải mặt đã che của thẻ ảnh và giữ ảnh đính kèm Cloze', async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ png });
    const [basic, cloze, image] = await renderList(CARD_BASIC_LIB, CARD_CLOZE_QBANK, card);
    expect(basic.textContent).toContain('Thẻ cơ bản');
    expect(cloze.textContent).toContain('Cloze');
    expect(image.textContent).toContain('Che vùng ảnh');
    expect(image.textContent).not.toContain('Thẻ cơ bản');
    expect(image.textContent).toContain(card.front);
    expect(image.getAttribute('aria-label')).toBe(card.front);
    expect(cloze.getAttribute('aria-label')).toBe('Liều cấp cứu sốt cao ác tính là […]');
    expect(basic.querySelector('img')).toBeNull();
    expect(cloze.querySelectorAll('img')).toHaveLength(1);
    expect(cloze.querySelector('img')?.alt).toBe('Phác đồ cấp cứu');
    expect(invoke).toHaveBeenCalledExactlyOnceWith('studio_image', {
      id: card.id, version: card.updatedMs, reveal: false, cram: true,
    });
    const thumbnail = image.querySelector('img')!;
    expect(thumbnail.alt).toBe('Ảnh thu nhỏ thẻ che vùng ảnh');
    expect(thumbnail.getAttribute('src')).toBe('blob:thumbnail');
    expect(thumbnail.width).toBeGreaterThanOrEqual(48);
    expect(thumbnail.height).toBeGreaterThanOrEqual(48);

    await act(async () => { thumbnail.dispatchEvent(new Event('error')); });
    expect(image.querySelector('img')).toBeNull();
    expect(image.textContent).toContain('Không tải được ảnh');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:thumbnail');
  });

  it('tải lần lượt từng vùng và vẫn hiện ảnh kế tiếp khi yêu cầu trước thất bại', async () => {
    let fail!: () => void;
    vi.mocked(invoke)
      .mockReturnValueOnce(new Promise((_, reject) => { fail = () => reject(new Error('Thiếu ảnh')); }))
      .mockResolvedValueOnce({ png });
    const [first, second] = await renderList(card, { ...card, id: 'fc-image-2' });
    expect(invoke).toHaveBeenCalledTimes(1);
    await act(async () => fail());
    expect(first.textContent).toContain('Không tải được ảnh');
    expect(first.querySelector('img')).toBeNull();
    expect(second.querySelector('img')?.getAttribute('src')).toBe('blob:thumbnail');
  });

  it('chỉ giữ ảnh gần vùng nhìn thấy và không yêu cầu ảnh của thẻ tạm hoãn', async () => {
    let notify!: (entries: { isIntersecting: boolean }[]) => void;
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof notify) { notify = callback; }
      observe() {}
      disconnect() {}
    });
    vi.mocked(invoke).mockResolvedValue({ png });
    const [image, suspended] = await renderList(card, { ...card, id: 'fc-paused', isSuspended: true });
    expect(invoke).not.toHaveBeenCalled();
    expect(suspended.textContent).toContain('Tạm ẩn ảnh khi hoãn thẻ');
    await act(async () => notify([{ isIntersecting: true }]));
    expect(image.querySelector('img')).not.toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
    await act(async () => notify([{ isIntersecting: false }]));
    expect(image.querySelector('img')).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:thumbnail');
  });

  it('bỏ qua ảnh đang tải và hủy yêu cầu đang chờ khi chuyển sang ôn', async () => {
    let finish!: () => void;
    vi.mocked(invoke).mockReturnValueOnce(new Promise(resolve => { finish = () => resolve({ png }); }));
    await renderList(card, { ...card, id: 'fc-image-2' });
    const review = container!.querySelector<HTMLButtonElement>('.flashcards-modes [role="radiogroup"] button:first-child')!;
    await act(async () => review.click());
    await act(async () => finish());
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(container!.querySelector('button[aria-keyshortcuts="Space"]')).not.toBeNull();
  });

  it.each([
    { png: 'https://example.invalid/anh.png' },
    { png: 'data:image/png;base64,abc' },
    { png, answer: 'Đáp án' },
  ])('không dùng ảnh ngoài, dữ liệu hỏng hoặc mặt đáp án (ca %$)', async face => {
    vi.mocked(invoke).mockResolvedValueOnce(face);
    const [image] = await renderList(card);
    expect(image.textContent).toContain('Không tải được ảnh');
    expect(image.querySelector('img')).toBeNull();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
});

describe('FlashcardsView, FlashcardEditorModal, and SwipeableClozeStack', () => {
  it('thẻ ảnh chỉ gợi ý phím của mặt đang ôn sau khi ảnh tải xong', async () => {
    const png = 'data:image/png;base64,YWJj';
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() });
    try {
      vi.mocked(invoke).mockResolvedValueOnce({ png }).mockResolvedValueOnce({ png, answer: 'Đáp án' });
      mockedApi.flashcardGetDueQueue.mockResolvedValue([
        makeReviewItem({ ...CARD_BASIC_LIB, sourceRef: { occlusion: {} } }),
      ]);
      await act(async () => root!.render(<FlashcardsView />));
      const loadFace = () => act(async () => {
        container!.querySelector('.oc-picture img')!.dispatchEvent(new Event('load'));
      });
      await loadFace();
      const reveal = container!.querySelector<HTMLButtonElement>('.oc-dock .ash-btn[data-variant="primary"]')!;
      expect(reveal.getAttribute('aria-keyshortcuts')).toBe('Space');
      expect(reveal.title).toContain('Space');
      await act(async () => reveal.click());
      await loadFace();
      const buttons = [...container!.querySelectorAll<HTMLButtonElement>('.oc-ratings button')];
      expect(buttons.map(button => button.getAttribute('aria-keyshortcuts'))).toEqual(['1', '2', '3', '4']);
      expect(buttons[0].title).toBe('Lại (1)');
      expect(mockedApi.flashcardReviewCard).not.toHaveBeenCalled();
    } finally {
      await act(async () => root!.render(null));
      vi.unstubAllGlobals();
    }
  });

  it.each([640, 1280])('thẻ ở %i px luôn có tooltip và phím truy cập, gợi ý số theo bàn phím', async width => {
    setViewportWidth(width);
    const style = document.createElement('style');
    style.textContent = keyboardHintsCss;
    document.head.append(style);
    try {
      await act(async () => root!.render(<FlashcardsView />));
      const reveal = container!.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="Space"]')!;
      expect(reveal.title).toContain('Space');
      await act(async () => reveal.click());
      const ratings = container!.querySelectorAll<HTMLButtonElement>('button[aria-keyshortcuts]');
      expect(ratings).toHaveLength(4);
      for (const [index, button] of ratings.entries()) {
        const key = String(index + 1);
        expect(button.getAttribute('aria-keyshortcuts')).toBe(key);
        expect(button.title).toContain(`(${key})`);
        const hint = button.querySelector<HTMLElement>('.keycap') ?? button.firstElementChild!;
        if (width === 640) {
          expect(button.dataset.ratingLabel).toBe(['Lại', 'Khó', 'Tốt', 'Dễ'][index]);
          expect(button.hasAttribute('aria-label')).toBe(false);
          expect(hint.textContent).toBe(`${key} · ${button.dataset.ratingLabel}`);
        }
        document.documentElement.dataset.kbd = '0';
        expect(getComputedStyle(hint).display).toBe('none');
        document.documentElement.dataset.kbd = '1';
        expect(getComputedStyle(hint).display).not.toBe('none');
      }
      expect(mockedApi.flashcardReviewCard).not.toHaveBeenCalled();
    } finally {
      style.remove();
      delete document.documentElement.dataset.kbd;
    }
  });

  it.each([
    { host: 'Windows 640', platform: 'Win32', ua: 'Windows NT 10.0', width: 640, swipe: false },
    { host: 'Android 390', platform: 'Linux armv8l', ua: 'Android 16', width: 390, swipe: true },
    { host: 'Android 800', platform: 'Linux armv8l', ua: 'Android 16', width: 800, swipe: false },
  ])('chọn bố cục ôn thẻ theo máy: $host', async ({ platform, ua, width, swipe }) => {
    const spies = [
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform),
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua),
    ];
    try {
      setViewportWidth(width);
      await act(async () => root!.render(<FlashcardsView />));
      expect(container!.querySelector('.swipe-arena') !== null).toBe(swipe);
      expect(container!.querySelector('.mobile-review') !== null).toBe(swipe);
      expect(/vuốt|chạm/i.test(container!.innerHTML)).toBe(swipe);
      const manage = Array.from(container!.querySelectorAll('button')).find((b) =>
        /^(Về kho thẻ|Quản lý thẻ \()/.test(b.textContent ?? ''))!;
      await act(async () => manage.click());
      expect(container!.querySelector('.flashcards-list')).toBeTruthy();
      expect(container!.innerHTML).not.toMatch(/vuốt|chạm/i);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it('vào ôn tập di động gỡ xác nhận xóa bộ, quay lại kho không hiện lại xác nhận', async () => {
    setViewportDesktop(false);
    await act(async () => root!.render(<FlashcardsView initialCardId="fc-basic-2" />));
    const click = (selector: string) => act(async () => container!.querySelector<HTMLButtonElement>(selector)!.click());
    const confirm = () => container!.querySelector('[aria-label="Xác nhận xóa bộ thẻ"]');
    await click('.flashcards-decks button:last-child');
    await click('[aria-label="Xóa bộ thẻ đang chọn"]');
    expect(confirm()).toBeTruthy();
    await click('.flashcards-modes [role="radiogroup"] button:first-child');
    expect(container!.querySelector('.mobile-review')).toBeTruthy();
    expect(confirm()).toBeNull();
    await act(async () => {
      expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
    });
    expect(container!.querySelector('.mobile-review')).toBeNull();
    expect(confirm()).toBeNull();
    expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(true);
    expect(mockedApi.flashcardDeleteDeck).not.toHaveBeenCalled();
  });

  it('#211: không khởi tạo bộ mặc định nếu đổi kho khi mở danh sách', async () => {
    const guard = await beginStoreRestore();
    await act(async () => root!.render(<FlashcardsView />));
    await act(async () => { guard.commit(); });
    expect(mockedApi.flashcardListDecks).not.toHaveBeenCalled();
    expect(container!.textContent).toContain('Kho dữ liệu đã thay đổi');
  });

  describe('lưu bộ thẻ chậm (#129)', () => {
    const name = () => container!.querySelector<HTMLInputElement>('[aria-label="Tên bộ thẻ"]');
    const enter = (value: string) => act(async () => setInputValue(name()!, value));
    const click = (label: string) => act(async () => Array.from(container!.querySelectorAll('button'))
      .find(button => button.textContent === label || button.getAttribute('aria-label') === label)!.click());
    const save = () => container!.querySelector<HTMLButtonElement>('.fc-deck-form button[data-variant="secondary"]')!;
    const submit = () => act(async () => save().click());
    const selectDeck = (index: number) => act(async () =>
      container!.querySelectorAll<HTMLButtonElement>('.flashcards-decks button')[index].click());
    const holdSave = (create: boolean) => {
      let resolve!: (deck: FlashcardDeckRecord) => void;
      let reject!: (error: Error) => void;
      const pending = new Promise<FlashcardDeckRecord>((ok, fail) => { resolve = ok; reject = fail; });
      (create ? mockedApi.flashcardCreateDeck : mockedApi.flashcardUpdateDeck).mockReturnValueOnce(pending);
      return { resolve, reject };
    };

    beforeEach(async () => {
      await act(async () => root!.render(<FlashcardsView initialCardId="fc-basic-2" />));
    });

    it.each(['tạo mới', 'sửa bộ khác', 'mở lại cùng bộ'])(
      'lượt lưu cũ cập nhật danh sách và giữ nháp khi %s',
      async mode => {
        const create = mode === 'tạo mới';
        const first = holdSave(create);
        if (create) await click('Bộ thẻ mới');
        else {
          await selectDeck(2);
          await click('Sửa bộ thẻ đang chọn');
        }
        await enter('Đã gửi');
        await submit();
        expect(save().disabled).toBe(true);
        await click('Hủy');
        if (create) await click('Bộ thẻ mới');
        else {
          if (mode === 'sửa bộ khác') await selectDeck(1);
          await click('Sửa bộ thẻ đang chọn');
        }
        await enter('Đang gõ');
        await act(async () => first.resolve({ ...CUSTOM_DECK, id: create ? 'new' : CUSTOM_DECK.id, name: 'Đã gửi' }));
        expect(container!.querySelector('.flashcards-decks')?.textContent).toContain('Đã gửi');
        expect(name()?.value).toBe('Đang gõ');
        expect(save().disabled).toBe(false);
      },
    );

    it('#211: kho đổi khi chờ tạo bộ thì báo lỗi và giữ tên bộ', async () => {
      mockedApi.flashcardCreateDeck.mockResolvedValue({ ...CUSTOM_DECK, id: 'new' });
      await click('Bộ thẻ mới');
      await enter('Tên đang gõ');
      const guard = await beginStoreRestore();
      await submit();
      await act(async () => { guard.commit(); });
      expect(mockedApi.flashcardCreateDeck).not.toHaveBeenCalled();
      expect(name()?.value).toBe('Tên đang gõ');
      expect(container!.textContent).toContain('Kho dữ liệu đã thay đổi');
    });

    it('lỗi về muộn không hiện vào biểu mẫu mới', async () => {
      const first = holdSave(true);
      await click('Bộ thẻ mới');
      await enter('Đã gửi');
      await submit();
      await click('Hủy');
      await click('Bộ thẻ mới');
      await enter('Đang gõ');
      await act(async () => first.reject(new Error('Lỗi lượt cũ')));
      expect(container!.textContent).not.toContain('Chưa lưu được bộ thẻ');
      expect(name()?.value).toBe('Đang gõ');
    });

    it('lượt lưu cũ không khóa hay mở khóa lượt đang lưu của biểu mẫu mới', async () => {
      const first = holdSave(true);
      const second = holdSave(true);
      await click('Bộ thẻ mới');
      await enter('Lượt đầu');
      await submit();
      await click('Hủy');
      await click('Bộ thẻ mới');
      await enter('Lượt sau');
      expect(save().disabled).toBe(false);
      await submit();
      expect(mockedApi.flashcardCreateDeck).toHaveBeenCalledTimes(2);
      await act(async () => first.resolve({ ...CUSTOM_DECK, id: 'first', name: 'Lượt đầu' }));
      expect(name()?.value).toBe('Lượt sau');
      expect(save().disabled).toBe(true);
      await act(async () => second.reject(new Error('Lỗi lượt sau')));
      expect(container!.textContent).toContain('Chưa lưu được bộ thẻ. Hãy thử lại.');
      expect(save().disabled).toBe(false);
    });

    it.each(['tạo', 'sửa'])('giữ phần gõ thêm khi đang %s bộ thẻ và lưu tiếp vào đúng bộ', async mode => {
      const create = mode === 'tạo';
      const first = holdSave(create);
      if (create) await click('Bộ thẻ mới');
      else {
        await selectDeck(2);
        await click('Sửa bộ thẻ đang chọn');
      }
      await enter('Đã gửi');
      await submit();
      await enter('Gõ thêm');
      const saved = { ...CUSTOM_DECK, id: create ? 'new' : CUSTOM_DECK.id, name: 'Đã gửi' };
      await act(async () => first.resolve(saved));
      expect(name()?.value).toBe('Gõ thêm');
      expect(save().disabled).toBe(false);
      mockedApi.flashcardUpdateDeck.mockResolvedValueOnce({ ...saved, name: 'Gõ thêm' });
      await submit();
      expect(mockedApi.flashcardUpdateDeck.mock.calls.at(-1)?.slice(0, 2)).toEqual([saved.id, 'Gõ thêm']);
      expect(name()).toBeNull();
    });
  });

  it.each(['tạo mới', 'sửa bộ khác', 'sửa bộ bị xóa'])(
    'xóa bộ thẻ hoàn tất khi đang %s chỉ đóng biểu mẫu của bộ bị xóa',
    async (mode) => {
      let finish!: () => void;
      mockedApi.flashcardDeleteDeck.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
      const click = (selector: string) => act(async () => container!.querySelector<HTMLButtonElement>(selector)!.click());
      const back = () => act(async () => {
        expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
      });
      await act(async () => root!.render(<FlashcardsView initialCardId="fc-basic-2" />));
      await click('.flashcards-decks button:last-child');
      await click('[aria-label="Xóa bộ thẻ đang chọn"]');
      await click('[aria-label="Xác nhận xóa bộ thẻ"]');
      expect(mockedApi.flashcardDeleteDeck).toHaveBeenCalledExactlyOnceWith(CUSTOM_DECK.id);
      if (mode === 'tạo mới') {
        await act(async () => Array.from(container!.querySelectorAll('button'))
          .find(button => button.textContent === 'Bộ thẻ mới')!.click());
      } else {
        if (mode === 'sửa bộ khác') await click('.flashcards-decks button:nth-child(2)');
        await click('[aria-label="Sửa bộ thẻ đang chọn"]');
      }
      const name = () => container!.querySelector<HTMLInputElement>('[aria-label="Tên bộ thẻ"]');
      await act(async () => setInputValue(name()!, 'Tên đang nhập'));
      await back();
      expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
      await back();
      mockedApi.flashcardListDecks.mockResolvedValue([DEFAULT_DECK]);
      await act(async () => finish());
      if (mode === 'sửa bộ bị xóa') expect(name()).toBeNull();
      else expect(name()?.value).toBe('Tên đang nhập');
    },
  );

  it('lọc ẩn thẻ hủy xác nhận xóa và nhường Back ngay cho lớp dưới', async () => {
    await act(async () => root!.render(<FlashcardsView initialCardId="fc-cloze-1" />));
    const remove = () => container!.querySelector<HTMLButtonElement>('[aria-label^="Xóa thẻ: Liều cấp cứu"]');
    const search = container!.querySelector<HTMLInputElement>('[aria-label="Tìm kiếm thẻ ghi nhớ"]')!;
    const filter = (label: string) => act(async () => {
      Array.from(container!.querySelectorAll<HTMLButtonElement>('.ash-filter-chips button'))
        .find(button => button.textContent === label)!.click();
    });
    const back = () => act(async () => {
      expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(true);
    });
    await act(async () => remove()!.click());
    await act(async () => setInputValue(search, 'không khớp thẻ nào'));
    await back();
    await act(async () => setInputValue(search, ''));
    expect(remove()).toBeTruthy();
    await act(async () => remove()!.click());
    await filter('Tạm hoãn');
    await back();
    await filter('Tất cả');
    expect(remove()).toBeTruthy();
    expect(mockedApi.flashcardDeleteCard).not.toHaveBeenCalled();
  });

  it('V11d · Back hủy xóa, trả focus và bảo vệ nháp editor qua hai lớp', async () => {
    const back = () => act(async () => {
      expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
    });
    await act(async () => root!.render(<FlashcardsView initialCardId="fc-cloze-1" />));
    const remove = () => container!.querySelector<HTMLButtonElement>('[aria-label^="Xóa thẻ: Liều cấp cứu"]')!;
    await act(async () => remove().click());
    await back();
    expect(document.activeElement).toBe(remove());
    expect(mockedApi.flashcardDeleteCard).not.toHaveBeenCalled();
    const create = Array.from(container!.querySelectorAll('button')).find(b => b.textContent?.includes('Tạo thẻ mới'))!;
    create.focus();
    await act(async () => create.click());
    const field = container!.querySelector<HTMLTextAreaElement>('[aria-label="Nội dung Cloze"]')!;
    await act(async () => { field.focus(); setInputValue(field, 'Gõ dở'); });
    await back();
    expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
    await back();
    expect(field.value).toBe('Gõ dở');
    expect(document.activeElement).toBe(field);
    await back();
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
    expect(container!.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(create);
    expect(mockedApi.flashcardCreateCard).not.toHaveBeenCalled();
  });

  it('supports_deck_create_update_delete_and_prevents_deleting_default_deck', async () => {
    const newDeck: FlashcardDeckRecord = {
      id: 'deck-new',
      name: 'Hồi sức Nhi',
      description: 'Liều thuốc nhi khoa',
      colorToken: 'emerald',
      sortOrder: 2,
      isDefault: false,
      cardCount: 0,
      createdMs: 3000,
      updatedMs: 3000,
    };
    const updatedDeck: FlashcardDeckRecord = {
      ...CUSTOM_DECK,
      name: 'Dược lý Lâm sàng',
      description: 'Cập nhật mới',
    };

    mockedApi.flashcardCreateDeck.mockResolvedValue(newDeck);
    mockedApi.flashcardUpdateDeck.mockResolvedValue(updatedDeck);
    mockedApi.flashcardDeleteDeck.mockResolvedValue(undefined);

    await act(async () => {
      root!.render(<FlashcardsView />);
    });

    // Open new deck form -> verify Vietnamese color options are shown
    const newDeckBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bộ thẻ mới'),
    ) as HTMLButtonElement;
    await act(async () => {
      newDeckBtn.click();
    });

    const colorSelect = container!.querySelector('select[aria-label="Màu bộ thẻ"]') as HTMLSelectElement;
    expect(Array.from(colorSelect.options).map((o) => o.textContent)).toEqual([
      'Xanh ngọc',
      'Xanh lam',
      'Lục bảo',
      'Vàng hổ phách',
      'San hô',
    ]);
    // Header Tạm hoãn isolates flashcards from QBank suspendedCount (5 vs 0)
    expect(container!.textContent).toContain('Tạm hoãn: 0');

    const deckNameInput = container!.querySelector(
      'input[aria-label="Tên bộ thẻ"]',
    ) as HTMLInputElement;
    const deckDescInput = container!.querySelector(
      'input[aria-label="Mô tả bộ thẻ"]',
    ) as HTMLInputElement;
    await act(async () => {
      setInputValue(deckNameInput, 'Hồi sức Nhi');
      setInputValue(deckDescInput, 'Liều thuốc nhi khoa');
    });

    const saveDeckBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tạo bộ thẻ'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveDeckBtn.click();
    });

    expect(mockedApi.flashcardCreateDeck).toHaveBeenCalledWith(
      'Hồi sức Nhi',
      'Liều thuốc nhi khoa',
      expect.any(String),
    );
    expect(container!.textContent).toContain('Hồi sức Nhi');

    // Select custom deck and edit it
    const customDeckBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Dược lý Gây mê'),
    ) as HTMLButtonElement;
    await act(async () => {
      customDeckBtn.click();
    });

    const editDeckBtn = container!.querySelector(
      'button[aria-label="Sửa bộ thẻ đang chọn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      editDeckBtn.click();
    });

    const editNameInput = container!.querySelector(
      'input[aria-label="Tên bộ thẻ"]',
    ) as HTMLInputElement;
    const editDescInput = container!.querySelector(
      'input[aria-label="Mô tả bộ thẻ"]',
    ) as HTMLInputElement;
    await act(async () => {
      setInputValue(editNameInput, 'Dược lý Lâm sàng');
      setInputValue(editDescInput, 'Cập nhật mới');
    });

    const submitEditDeckBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu bộ thẻ'),
    ) as HTMLButtonElement;
    await act(async () => {
      submitEditDeckBtn.click();
    });

    expect(mockedApi.flashcardUpdateDeck).toHaveBeenCalledWith(
      'deck-pharma',
      'Dược lý Lâm sàng',
      'Cập nhật mới',
      expect.any(String),
      expect.any(Number),
    );
    expect(container!.textContent).toContain('Dược lý Lâm sàng');

    // Delete custom deck -> requires inline confirmation before executing delete
    const deleteDeckBtn = container!.querySelector(
      'button[aria-label="Xóa bộ thẻ đang chọn"]',
    ) as HTMLButtonElement;
    await act(async () => {
      deleteDeckBtn.click();
    });
    expect(mockedApi.flashcardDeleteDeck).not.toHaveBeenCalled();
    const confirmDeleteDeckBtn = container!.querySelector(
      'button[aria-label="Xác nhận xóa bộ thẻ"]',
    ) as HTMLButtonElement;
    await act(async () => {
      confirmDeleteDeckBtn.click();
    });
    expect(mockedApi.flashcardDeleteDeck).toHaveBeenCalledWith('deck-pharma');

    // Select default deck -> delete must not be enabled
    const defaultDeckBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bộ thẻ mặc định'),
    ) as HTMLButtonElement;
    await act(async () => {
      defaultDeckBtn.click();
    });
    const deleteDefaultBtn = container!.querySelector(
      'button[aria-label="Xóa bộ thẻ đang chọn"]',
    ) as HTMLButtonElement | null;
    expect(deleteDefaultBtn === null || deleteDefaultBtn.disabled).toBe(true);
  });

  it('creates_basic_and_cloze_cards_with_wrap_button_and_rejects_oversized_images_over_5MiB', async () => {
    const createdCard: FlashcardRecord = {
      ...CARD_CLOZE_QBANK,
      id: 'fc-created',
      clozeTemplate: 'Truyền {{c1::Propofol}} qua bơm tiêm điện',
      imageRefs: [
        { sha256: SHA_PICKER, caption: null },
        { sha256: SHA_PASTE, caption: null },
      ],
    };
    mockedApi.flashcardPickImageFile.mockResolvedValue('D:\\images\\airway.png');
    mockedApi.flashcardImportImagePath.mockResolvedValue(makeMediaBlob(SHA_PICKER, 4096));
    mockedApi.flashcardImportImageBytes.mockResolvedValue(makeMediaBlob(SHA_PASTE, 2048));
    mockedApi.flashcardCreateCard.mockResolvedValue(createdCard);

    const onSaved = vi.fn();

    await act(async () => {
      root!.render(
        <FlashcardEditorModal
          isOpen={true}
          decks={[DEFAULT_DECK, CUSTOM_DECK]}
          initialDeckId="deck-default"
          platform="windows"
          onClose={vi.fn()}
          onSaved={onSaved}
        />,
      );
    });

    // Cloze tab is active by default when creating a new flashcard
    expect(container!.querySelector('textarea[aria-label="Nội dung Cloze"]')).not.toBeNull();

    const clozeTextarea = container!.querySelector(
      'textarea[aria-label="Nội dung Cloze"]',
    ) as HTMLTextAreaElement;
    await act(async () => {
      setInputValue(clozeTextarea, 'Truyền Propofol qua bơm tiêm điện');
    });

    const start = clozeTextarea.value.indexOf('Propofol');
    clozeTextarea.setSelectionRange(start, start + 'Propofol'.length);

    const wrapBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Ẩn cụm từ đã chọn'),
    ) as HTMLButtonElement;
    await act(async () => {
      wrapBtn.click();
    });

    expect(clozeTextarea.value).toBe('Truyền {{c1::Propofol}} qua bơm tiêm điện');
    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('Propofol');

    // Attach image via desktop picker (<= 5 MiB)
    const pickerBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Chọn ảnh từ máy'),
    ) as HTMLButtonElement;
    await act(async () => {
      pickerBtn.click();
    });

    expect(mockedApi.flashcardPickImageFile).toHaveBeenCalledTimes(1);
    expect(mockedApi.flashcardImportImagePath).toHaveBeenCalledWith('D:\\images\\airway.png');

    // Reject oversized clipboard paste (> 5 MiB) client-side BEFORE calling flashcardImportImageBytes
    const oversizedFile = new File([new Uint8Array(0)], 'huge.png', { type: 'image/png' });
    Object.defineProperty(oversizedFile, 'size', { value: MAX_FLASHCARD_IMAGE_BYTES + 1 });

    const modalEl = container!.querySelector('[data-testid="flashcard-editor-dialog"]') as HTMLElement;
    await act(async () => {
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
        clipboardData: unknown;
      };
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: {
          files: [oversizedFile],
          items: [
            {
              kind: 'file',
              type: 'image/png',
              getAsFile: () => oversizedFile,
            },
          ],
        },
      });
      modalEl.dispatchEvent(pasteEvent);
    });

    expect(mockedApi.flashcardImportImageBytes).not.toHaveBeenCalled();
    expect(container!.textContent).toContain('5 MiB');
    expect(container!.textContent).not.toContain('!');

    // Reject oversized file selection (> 5 MiB) via file input
    const fileInput = container!.querySelector(
      'input[type="file"][aria-label="Chọn tệp ảnh đính kèm"]',
    ) as HTMLInputElement;
    await act(async () => {
      Object.defineProperty(fileInput, 'files', {
        value: [oversizedFile],
        configurable: true,
      });
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(mockedApi.flashcardImportImageBytes).not.toHaveBeenCalled();

    // Valid clipboard paste (<= 5 MiB)
    const validBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const validFile = new File([validBytes], 'clip.png', { type: 'image/png' });
    Object.defineProperty(validFile, 'arrayBuffer', {
      value: async () => validBytes.buffer,
    });

    await act(async () => {
      const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as Event & {
        clipboardData: unknown;
      };
      Object.defineProperty(pasteEvent, 'clipboardData', {
        value: {
          files: [validFile],
          items: [
            {
              kind: 'file',
              type: 'image/png',
              getAsFile: () => validFile,
            },
          ],
        },
      });
      modalEl.dispatchEvent(pasteEvent);
    });

    expect(mockedApi.flashcardImportImageBytes).toHaveBeenCalledTimes(1);

    const imgs = Array.from(container!.querySelectorAll('img')).map((img) =>
      img.getAttribute('src'),
    );
    expect(imgs).toContain(`https://ashmedia.localhost/flashcard/${SHA_PICKER}`);
    expect(imgs).toContain(`https://ashmedia.localhost/flashcard/${SHA_PASTE}`);
    expect(imgs.some((src) => src?.startsWith('data:'))).toBe(false);

    // Save Cloze card
    const saveBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu thẻ'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });

    expect(mockedApi.flashcardCreateCard).toHaveBeenCalledWith(
      expect.objectContaining({
        deckId: 'deck-default',
        cardType: 'cloze',
        clozeTemplate: 'Truyền {{c1::Propofol}} qua bơm tiêm điện',
        imageRefs: [
          { sha256: SHA_PICKER, caption: null },
          { sha256: SHA_PASTE, caption: null },
        ],
      }),
    );
    expect(onSaved).toHaveBeenCalledWith(createdCard, false);
  });

  it.each(['windows', 'android'])('một nút chọn ảnh, hủy và chuyển sang chọn tệp khi lỗi trên %s', async platform => {
    const close = vi.fn();
    mockedApi.flashcardPickImageFile.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('unavailable'));
    mockedApi.flashcardPickImageAndroid.mockRejectedValueOnce(new Error('cancelled')).mockRejectedValueOnce(new Error('unavailable'));
    mockedApi.flashcardImportImageBytes.mockResolvedValue(makeMediaBlob(SHA_PASTE));
    await act(async () => {
      root!.render(<FlashcardEditorModal isOpen decks={[DEFAULT_DECK]} platform={platform} onClose={close} onSaved={vi.fn()} />);
    });
    const file = container!.querySelector<HTMLInputElement>('input[type=file]')!;
    const pick = container!.querySelector<HTMLButtonElement>('button:has(.lucide-image-plus)')!;
    expect(file.hidden).toBe(true);
    expect(container!.querySelector('label input[type=file]')).toBeNull();
    await act(async () => { pick.click(); });
    expect(container!.textContent).toContain('Đã hủy chọn ảnh');
    expect(container!.querySelector('[role=alert]')).toBeNull();
    await act(async () => { pick.click(); });
    expect(pick.textContent).toContain('Chọn tệp ảnh');
    const fallback = vi.spyOn(file, 'click');
    await act(async () => { pick.click(); });
    expect(fallback).toHaveBeenCalledTimes(1);
    await act(async () => { file.dispatchEvent(new Event('cancel', { bubbles: true })); });
    expect(close).not.toHaveBeenCalled();
    const png = new File([new Uint8Array([1])], 'qa.png', { type: 'image/png' });
    Object.defineProperty(png, 'arrayBuffer', { value: async () => new Uint8Array([1]).buffer });
    Object.defineProperty(file, 'files', { value: [png] });
    await act(async () => { file.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(mockedApi.flashcardImportImageBytes).toHaveBeenCalledTimes(1);
    expect(container!.querySelectorAll('img')).toHaveLength(1);
    expect(container!.querySelector('[aria-label="Xóa ảnh 1"]')).not.toBeNull();
  });

  it('gắn trùng sha256 qua ranh giới await báo đã có trong thẻ và không nhân đôi ảnh', async () => {
    let resolveFirst!: (value: ReturnType<typeof makeMediaBlob>) => void;
    let resolveSecond!: (value: ReturnType<typeof makeMediaBlob>) => void;
    let resolveThird!: (value: ReturnType<typeof makeMediaBlob>) => void;

    mockedApi.flashcardPickImageAndroid
      .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; }))
      .mockImplementationOnce(() => new Promise(resolve => { resolveThird = resolve; }));

    await act(async () => {
      root!.render(
        <FlashcardEditorModal
          isOpen
          decks={[DEFAULT_DECK]}
          platform="android"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />,
      );
    });

    const pickBtn = container!.querySelector<HTMLButtonElement>('button:has(.lucide-image-plus)')!;
    const statusEl = () => container!.querySelector<HTMLElement>('[role="status"]')!;

    // Lần 1: đính kèm mới thành công qua ranh giới await.
    await act(async () => { pickBtn.click(); });
    await act(async () => { resolveFirst(makeMediaBlob(SHA_PICKER)); });
    expect(statusEl().textContent).toBe('Đã đính kèm ảnh.');
    expect(container!.querySelectorAll('img')).toHaveLength(1);

    // Lần 2: đính kèm trùng sha256 qua ranh giới await -> báo đã có và không nhân đôi.
    await act(async () => { pickBtn.click(); });
    await act(async () => { resolveSecond(makeMediaBlob(SHA_PICKER)); });
    expect(statusEl().textContent).toBe('Ảnh đã có trong thẻ.');
    expect(container!.querySelectorAll('img')).toHaveLength(1);

    // Lần 3: xóa ảnh trong lúc lượt chọn mới đang chờ await -> không đọc closure cũ.
    await act(async () => { pickBtn.click(); });
    const removeBtn = container!.querySelector<HTMLButtonElement>('[aria-label="Xóa ảnh 1"]')!;
    await act(async () => { removeBtn.click(); });
    expect(container!.querySelectorAll('img')).toHaveLength(0);

    await act(async () => { resolveThird(makeMediaBlob(SHA_PICKER)); });
    expect(statusEl().textContent).toBe('Đã đính kèm ảnh.');
    expect(container!.querySelectorAll('img')).toHaveLength(1);
  });

  it('cảnh báo fallback Chọn tệp ảnh chỉ hiện trên Android và ẩn trên Windows', async () => {
    mockedApi.flashcardPickImageAndroid.mockRejectedValueOnce(new Error('unavailable'));
    await act(async () => {
      root!.render(
        <FlashcardEditorModal
          isOpen
          decks={[DEFAULT_DECK]}
          platform="android"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />,
      );
    });

    expect(container!.querySelector('[data-testid="android-file-fallback-warning"]')).toBeNull();
    const androidPick = container!.querySelector<HTMLButtonElement>('button:has(.lucide-image-plus)')!;
    await act(async () => { androidPick.click(); });
    expect(androidPick.textContent).toContain('Chọn tệp ảnh');
    const warning = container!.querySelector('[data-testid="android-file-fallback-warning"]');
    expect(warning).not.toBeNull();
    expect(warning!.textContent).toBe(
      'Lưu ý trên Android: chế độ Chọn tệp ảnh dự phòng sẽ đóng thẻ chưa lưu mà không báo lại nếu hệ thống xoay hoặc tải lại màn hình trong lúc chọn tệp.',
    );

    // Trên Windows không hiển thị cảnh báo riêng cho Android khi bật fallback.
    mockedApi.flashcardPickImageFile.mockRejectedValueOnce(new Error('unavailable'));
    await act(async () => {
      root!.render(
        <FlashcardEditorModal
          isOpen={false}
          decks={[DEFAULT_DECK]}
          platform="windows"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />,
      );
    });
    await act(async () => {
      root!.render(
        <FlashcardEditorModal
          isOpen
          decks={[DEFAULT_DECK]}
          platform="windows"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />,
      );
    });

    const winPick = container!.querySelector<HTMLButtonElement>('button:has(.lucide-image-plus)')!;
    await act(async () => { winPick.click(); });
    expect(winPick.textContent).toContain('Chọn tệp ảnh');
    expect(container!.querySelector('[data-testid="android-file-fallback-warning"]')).toBeNull();
  });

  it('supports_android_photo_picker_and_camera_actions_and_basic_card_submission', async () => {
    mockedApi.flashcardPickImageAndroid.mockResolvedValue(makeMediaBlob(SHA_ANDROID_PICK, 2048));
    mockedApi.flashcardCaptureImageAndroid.mockResolvedValue(makeMediaBlob(SHA_ANDROID_CAM, 3072));
    mockedApi.flashcardCreateCard.mockResolvedValue(CARD_BASIC_LIB);

    await act(async () => {
      root!.render(
        <FlashcardEditorModal
          isOpen={true}
          decks={[DEFAULT_DECK, CUSTOM_DECK]}
          initialDeckId="deck-pharma"
          platform="android"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />,
      );
    });

    const photoBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Chọn từ thư viện ảnh'),
    ) as HTMLButtonElement;
    const camBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Chụp ảnh mới'),
    ) as HTMLButtonElement;

    expect(photoBtn).toBeDefined();
    expect(camBtn).toBeDefined();

    await act(async () => {
      photoBtn.click();
    });
    await act(async () => {
      camBtn.click();
    });

    const imgs = Array.from(container!.querySelectorAll('img')).map((img) =>
      img.getAttribute('src'),
    );
    expect(imgs).toContain(`https://ashmedia.localhost/flashcard/${SHA_ANDROID_PICK}`);
    expect(imgs).toContain(`https://ashmedia.localhost/flashcard/${SHA_ANDROID_CAM}`);

    // Switch to Basic card tab explicitly (default is now Cloze)
    const basicTab = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Thẻ cơ bản'),
    ) as HTMLButtonElement;
    await act(async () => {
      basicTab.click();
    });

    const frontInput = container!.querySelector(
      'textarea[aria-label="Mặt trước thẻ"]',
    ) as HTMLTextAreaElement;
    const backInput = container!.querySelector(
      'textarea[aria-label="Mặt sau thẻ"]',
    ) as HTMLTextAreaElement;

    await act(async () => {
      setInputValue(frontInput, 'Cơ chế Sugammadex');
      setInputValue(backInput, 'Gắn chọn lọc Rocuronium');
    });

    const saveBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu thẻ'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });

    expect(mockedApi.flashcardCreateCard).toHaveBeenCalledWith(
      expect.objectContaining({
        deckId: 'deck-pharma',
        cardType: 'basic',
        front: 'Cơ chế Sugammadex',
        back: 'Gắn chọn lọc Rocuronium',
      }),
    );
  });

  it.each([640, 1280])('tắt phím số không chấm thẻ và vẫn cho bấm nút chấm ở %i px', async width => {
    setViewportWidth(width);
    function Review() {
      const { context } = useUiPrefs();
      return <UiPrefsContext.Provider value={context}><FlashcardsView /></UiPrefsContext.Provider>;
    }
    localStorage.setItem('ash-single-key-shortcuts', 'false');
    try {
      await act(async () => root!.render(<Review />));
      const checkFace = () => {
        const face = container!.querySelector<HTMLElement>('.swipe-front-card, .cloze-card')!;
        expect(face.tabIndex).toBe(0);
        expect(face.matches('[aria-label], [aria-labelledby], [title]')).toBe(false);
        expect(face.getAttribute('aria-description')).toBeTruthy();
      };
      checkFace();
      await act(async () => container!.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="Space"]')!.click());
      checkFace();
      const rate = container!.querySelector<HTMLButtonElement>('.fsrs-row button, .mobile-rate-btn')!;
      expect(rate.hasAttribute('aria-keyshortcuts')).toBe(false);
      expect(rate.firstElementChild?.textContent).toBe('Lại');
      for (const key of ['1', '2', '3', '4']) {
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        await act(async () => { document.body.dispatchEvent(event); });
        expect(event.defaultPrevented).toBe(false);
      }
      expect(mockedApi.flashcardReviewCard).not.toHaveBeenCalled();
      await act(async () => rate.click());
      expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(1);
    } finally {
      localStorage.removeItem('ash-single-key-shortcuts');
    }
  });

  it('#266 · Android màn thấp có bàn phím: hộp thẻ gộp tiêu đề và nút Lưu vào một hàng', async () => {
    const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);
    const { readFileSync } = (await loadBuiltin('fs')) as { readFileSync: (path: string, encoding: 'utf8') => string };
    const css = readFileSync('src/styles/components/ime.css', 'utf8');
    const start = css.indexOf(':root[data-ime-open] dialog.flashcard-editor { container: ime-editor / size; }');
    expect(start).toBeGreaterThan(-1);
    const low = css.slice(start);
    expect(low).toContain('@container ime-editor (height < 240px)');
    expect(low).toMatch(/\.flashcard-editor-foot\s*\{[^}]*position: absolute;/);
    // Mọi luật đều cần data-ime-open, thuộc tính chỉ có trên Android.
    const selectors = low.replace(/\/\*[\s\S]*?\*\//g, '').match(/^ {2}[^\s{}][^{}]*(?=\{)/gm)!;
    for (const selector of selectors) expect(selector.trim()).toMatch(/^:root\[data-ime-open\] /);

    await act(async () => {
      root!.render(
        <FlashcardEditorModal isOpen decks={[DEFAULT_DECK]} platform="android" onClose={() => {}} onSaved={() => {}} />,
      );
    });
    const dialog = container!.querySelector('.flashcard-editor')!;
    expect([...dialog.children].map((el) => el.className.match(/flashcard-editor-(?:head|foot)|overflow-y-auto/)?.[0]))
      .toEqual(['flashcard-editor-head', 'overflow-y-auto', 'flashcard-editor-foot']);
  });

  it('leaves Enter to the focused source button but flips on the desktop card itself', async () => {
    setViewportDesktop(true);
    const onJumpToQuestion = vi.fn();
    await act(async () => { root!.render(<FlashcardsView onJumpToQuestion={onJumpToQuestion} />); });
    const card = container!.querySelector<HTMLElement>('.cloze-card')!;
    const source = Array.from(card.querySelectorAll('button')).find(b =>
      b.textContent?.includes('Mở câu hỏi nguồn'))!;
    const enter = () => new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await act(async () => {
      source.focus();
      // jsdom does not synthesize the browser's default button click.
      expect(source.dispatchEvent(enter())).toBe(true);
      source.click();
    });
    expect(onJumpToQuestion).toHaveBeenCalledExactlyOnceWith(101);
    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('[...]');
    expect(container!.querySelector('.fsrs-row')).toBeNull();
    await act(async () => {
      card.focus();
      expect(card.dispatchEvent(enter())).toBe(false);
    });
    expect(container!.querySelector('.fsrs-row')).not.toBeNull();
    expect(mockedApi.flashcardReviewCard).not.toHaveBeenCalled();
  });

  it('shows a desktop flip hint only before reveal', async () => {
    setViewportDesktop(true);
    await act(async () => { root!.render(<FlashcardsView onJumpToQuestion={vi.fn()} />); });
    const card = container!.querySelector<HTMLElement>('.cloze-card')!;
    const hint = () => card.querySelector('.cloze-footer [role="status"]')?.textContent;
    expect(hint()).toBe('Bấm vào thẻ hoặc nhấn Space để lật.');
    await act(async () => { card.click(); });
    expect(hint()).toBe('Chọn mức độ nhớ để lên lịch ôn.');
    expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(0);
  });

  it('does not nest source actions in a button or flip on IME, modified or repeat Enter', async () => {
    await act(async () => { root!.render(<FlashcardsView onJumpToQuestion={vi.fn()} />); });
    const card = container!.querySelector<HTMLElement>('.cloze-card')!;
    expect(card.getAttribute('role')).toBe('group');
    expect(card.matches('[tabindex="0"][aria-label], [tabindex="0"][aria-labelledby]')).toBe(false);
    expect(card.querySelector('button')).not.toBeNull();
    card.focus();
    for (const opts of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { ctrlKey: true }]) {
      await act(async () => {
        card.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...opts }));
      });
      expect(container!.querySelector('.cloze-blank')?.textContent).toBe('[...]');
    }
    expect(mockedApi.flashcardReviewCard).not.toHaveBeenCalled();
  });

  it('distinguishes swipe preview from release-to-grade at the actual threshold', async () => {
    const onRate = vi.fn();
    await act(async () => {
      root!.render(<SwipeableClozeStack items={[makeReviewItem(CARD_CLOZE_QBANK)]} isRevealed onRate={onRate} />);
    });
    const card = container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]')!;
    const hint = () => container!.querySelector('.cloze-swipe-hint')?.textContent;
    const swipe = (type: Parameters<typeof dispatchPointer>[1], dx: number) =>
      act(() => dispatchPointer(card, type, { clientX: 160 + dx, clientY: 260 }));
    swipe('pointerdown', 0);
    swipe('pointermove', 55);
    expect(hint()).toBe('Vuốt thêm để chọn “Tốt”');
    swipe('pointerup', 55);
    expect(onRate).not.toHaveBeenCalled();
    swipe('pointerdown', 0);
    swipe('pointermove', -56);
    expect(hint()).toBe('Thả để chấm “Lại”');
    expect(onRate).not.toHaveBeenCalled();
    swipe('pointercancel', -56);
    expect(onRate).not.toHaveBeenCalled();
    swipe('pointerdown', 0);
    swipe('pointermove', 56);
    expect(hint()).toBe('Thả để chấm “Tốt”');
    swipe('pointerup', 56);
    expect(onRate).toHaveBeenCalledExactlyOnceWith(CARD_CLOZE_QBANK.id, 3);
    expect(hint()).toBeUndefined();
  });

  it('rung đúng một lần mỗi lượt vuốt qua ngưỡng chấm', async () => {
    const swipeThreshold = vi.fn();
    window.__ashTouch = { setPdfSelection: vi.fn(), swipeThreshold };
    const onRate = vi.fn();
    const render = (isRevealed: boolean) => act(async () => {
      root!.render(<SwipeableClozeStack items={[makeReviewItem(CARD_CLOZE_QBANK)]} isRevealed={isRevealed} onRate={onRate} />);
    });
    const swipe = (...steps: [Parameters<typeof dispatchPointer>[1], number, number?][]) => {
      swipeThreshold.mockClear();
      const card = container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]')!;
      for (const [type, dx, dy = 0] of steps) {
        act(() => dispatchPointer(card, type, { clientX: 160 + dx, clientY: 260 + dy }));
      }
      return swipeThreshold.mock.calls.length;
    };
    try {
      await render(false);
      expect(swipe(['pointerdown', 0], ['pointermove', 80], ['pointercancel', 80])).toBe(0);
      await render(true);
      expect(swipe(['pointerdown', 0], ['pointermove', 55], ['pointerup', 55])).toBe(0);
      expect(swipe(['pointerdown', 0], ['pointermove', 5, 40], ['pointermove', 80, 40], ['pointerup', 80, 40])).toBe(0);
      // Qua ngưỡng, kéo về, qua lại rồi sang phía kia vẫn là một lượt vuốt.
      expect(swipe(
        ['pointerdown', 0], ['pointermove', 60], ['pointermove', 20], ['pointermove', 70],
        ['pointermove', -70], ['pointercancel', -70],
      )).toBe(1);
      expect(onRate).not.toHaveBeenCalled();
      expect(swipe(['pointerdown', 0], ['pointermove', 60], ['pointerup', 60])).toBe(1);
      expect(swipe(['pointerdown', 0], ['pointerup', -90])).toBe(1);
      expect(onRate).toHaveBeenCalledTimes(2);
    } finally {
      delete window.__ashTouch;
    }
  });

  it('đưa tiêu điểm từ nút lật sang nhóm chấm, không chọn sẵn mức nhớ', async () => {
    setViewportDesktop(true);
    await act(async () => { root!.render(<FlashcardsView />); });
    const reveal = container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!;
    reveal.focus();
    await act(async () => reveal.click());
    const ratings = container!.querySelector<HTMLElement>('.fsrs-row')!;
    expect(document.activeElement).toBe(ratings);
    expect(ratings.querySelectorAll('button')).toHaveLength(4);
    expect(mockedApi.flashcardReviewCard).not.toHaveBeenCalled();
  });

  it.each([['máy tính', true], ['điện thoại', false]])(
    '#282 · lật thẻ trên %s báo cả câu một lần trong một chuỗi, không lộ trước khi lật', async (_, desktop) => {
    vi.useFakeTimers();
    try {
      setViewportDesktop(desktop);
      mockedApi.flashcardGetDueQueue.mockResolvedValue([makeReviewItem(CARD_CLOZE_QBANK)]);
      await act(async () => root!.render(<FlashcardsView />));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      const spoken = () => container!.querySelector('[data-testid="flashcard-answer-spoken"]')!;
      const region = spoken();
      const flip = () => act(async () => Array.from(container!.querySelectorAll('button'))
        .find(button => button.textContent!.includes('Hiện đáp án'))!.click());
      expect(region.textContent).toBe('');
      expect(container!.innerHTML).not.toContain('Dantrolene');
      await flip();
      expect(spoken()).toBe(region);
      expect(region.childNodes).toHaveLength(1);
      expect(region.textContent)
        .toBe('Liều cấp cứu sốt cao ác tính là Dantrolene 2.5 mg/kg IV. Lặp lại mỗi 5 phút đến khi ổn định');
      const live = Array.from(container!.querySelectorAll('[aria-live], [role="status"], [role="alert"]'))
        .filter(el => el.textContent!.includes('Dantrolene'));
      expect(live).toEqual([region]);
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(region.textContent).toBe('');
      expect(container!.querySelector('.cloze-content')!.textContent).toContain('Dantrolene 2.5 mg/kg IV');

      // Sang thẻ cơ bản: im lặng tới khi lật, rồi chỉ đọc mặt sau.
      mockedApi.flashcardGetDueQueue.mockResolvedValue([makeReviewItem(CARD_BASIC_LIB)]);
      await act(async () => root!.render(<FlashcardsView key="basic" />));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(container!.textContent).toContain(CARD_BASIC_LIB.front);
      expect(spoken().textContent).toBe('');
      await flip();
      expect(spoken().textContent).toBe(`${CARD_BASIC_LIB.back}. ${CARD_BASIC_LIB.extraNote}`);

      // Đáp án đã có dấu kết câu thì không thêm dấu chấm thứ hai.
      mockedApi.flashcardGetDueQueue.mockResolvedValue([makeReviewItem({ ...CARD_BASIC_LIB, back: 'Rocuronium.' })]);
      await act(async () => root!.render(<FlashcardsView key="dot" />));
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      await flip();
      expect(spoken().textContent).toBe(`Rocuronium. ${CARD_BASIC_LIB.extraNote}`);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('#282 · tiêu điểm không rơi khi giao diện đổi', () => {
    const find = (label: string) => container!.querySelector<HTMLButtonElement>(`[aria-label^="${label}"]`);
    const named = (text: string) => Array.from(container!.querySelectorAll<HTMLButtonElement>('button'))
      .find(button => button.textContent!.trim() === text)!;
    const press = (button: HTMLButtonElement) => act(async () => { button.focus(); button.click(); });
    const browse = () => act(async () => root!.render(<FlashcardsView initialCardId="fc-cloze-1" />));

    it('Hiện đáp án trên điện thoại đưa tiêu điểm sang nhóm chấm, không chọn sẵn mức nhớ', async () => {
      setViewportDesktop(false);
      await act(async () => root!.render(<FlashcardsView />));
      await press(named('Hiện đáp án'));
      expect(document.activeElement).toBe(container!.querySelector('.mobile-rate-grid'));
      expect(mockedApi.flashcardReviewCard).not.toHaveBeenCalled();
    });

    it('chạm vào thẻ để lật không dời tiêu điểm khỏi thẻ', async () => {
      setViewportDesktop(false);
      await act(async () => root!.render(<FlashcardsView />));
      const card = container!.querySelector<HTMLElement>('.swipe-front-card')!;
      await act(async () => { card.focus(); card.click(); });
      expect(container!.querySelector('.mobile-rate-grid')).toBeTruthy();
      expect(document.activeElement).toBe(card);
    });

    it('Xóa thẻ dừng ở Hủy, Hủy trả về nút Xóa, xóa xong sang thẻ còn lại', async () => {
      mockedApi.flashcardDeleteCard.mockResolvedValue(undefined);
      await browse();
      await press(find('Xóa thẻ: Liều cấp cứu')!);
      expect(document.activeElement).toBe(find('Hủy xóa thẻ: Liều cấp cứu'));
      await press(find('Hủy xóa thẻ: Liều cấp cứu')!);
      expect(document.activeElement).toBe(find('Xóa thẻ: Liều cấp cứu'));
      expect(mockedApi.flashcardDeleteCard).not.toHaveBeenCalled();
      while (find('Xóa thẻ: ')) {
        await press(find('Xóa thẻ: ')!);
        await press(find('Xác nhận xóa thẻ: ')!);
        expect(document.activeElement).toBe(find('Xóa thẻ: ') ?? container!.querySelector('.flashcards-list'));
      }
      expect(mockedApi.flashcardDeleteCard.mock.calls.length).toBeGreaterThan(1);
    });

    it('xóa thẻ xong không giành tiêu điểm của ô đang nhập', async () => {
      let finish!: () => void;
      mockedApi.flashcardDeleteCard.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
      await browse();
      await press(find('Xóa thẻ: Liều cấp cứu')!);
      await press(find('Xác nhận xóa thẻ: Liều cấp cứu')!);
      const search = container!.querySelector<HTMLInputElement>('[aria-label="Tìm kiếm thẻ ghi nhớ"]')!;
      search.focus();
      await act(async () => finish());
      expect(find('Xóa thẻ: Liều cấp cứu')).toBeNull();
      expect(document.activeElement).toBe(search);
    });

    it('Xóa bộ thẻ dừng ở Hủy, Hủy trả về nút Xóa bộ, xóa xong về nhóm chọn bộ', async () => {
      mockedApi.flashcardDeleteDeck.mockResolvedValue(undefined);
      await browse();
      await press(container!.querySelector<HTMLButtonElement>('.flashcards-decks button:last-child')!);
      await press(find('Xóa bộ thẻ đang chọn')!);
      expect(document.activeElement).toBe(find('Hủy xóa bộ thẻ'));
      await press(find('Hủy xóa bộ thẻ')!);
      expect(document.activeElement).toBe(find('Xóa bộ thẻ đang chọn'));
      await press(find('Xóa bộ thẻ đang chọn')!);
      await press(find('Xác nhận xóa bộ thẻ')!);
      expect(document.activeElement).toBe(container!.querySelector('.flashcards-decks button'));
    });

    it('sửa thẻ rồi Lưu thẻ trở về nút Sửa của đúng thẻ sau khi danh sách tải lại', async () => {
      mockedApi.flashcardUpdateCard.mockResolvedValue(CARD_CLOZE_QBANK);
      await browse();
      await press(find('Sửa thẻ: Liều cấp cứu')!);
      await press(named('Lưu thẻ'));
      expect(container!.querySelector('dialog[open]')).toBeNull();
      expect(document.activeElement).toBe(find('Sửa thẻ: Liều cấp cứu'));
    });

    it('lưu thẻ che ảnh trở về nút Sửa của đúng thẻ sau khi danh sách tải lại', async () => {
      const image = { ...CARD_BASIC_LIB, sourceRef: { occlusion: {} } };
      mockedApi.flashcardListCards.mockResolvedValue([CARD_CLOZE_QBANK, image]);
      await browse();
      const edit = () => find('Sửa thẻ: ' + image.front)!;
      await press(edit());
      await press(named('Lưu thẻ ảnh'));
      expect(named('Lưu thẻ ảnh')).toBeUndefined();
      expect(document.activeElement).toBe(edit());
    });

    it('Lưu thẻ mới trên điện thoại làm mở phiên ôn thì tiêu điểm vào thẻ, không ở nút đã ẩn', async () => {
      setViewportDesktop(false);
      mockedApi.flashcardGetDueQueue.mockResolvedValue([]);
      mockedApi.flashcardCreateCard.mockResolvedValue(CARD_CLOZE_QBANK);
      await act(async () => root!.render(<FlashcardsView />));
      await press(named('Tạo thẻ mới'));
      await act(async () => setInputValue(
        container!.querySelector<HTMLTextAreaElement>('[aria-label="Nội dung Cloze"]')!, 'Liều {{c1::2 mg}}'));
      mockedApi.flashcardGetDueQueue.mockResolvedValue([makeReviewItem(CARD_CLOZE_QBANK)]);
      await press(named('Lưu thẻ'));
      expect(container!.querySelector('.mobile-review')).toBeTruthy();
      expect(document.activeElement).toBe(container!.querySelector('.swipe-front-card'));
    });
  });

  it('handles_desktop_Space_flip_and_1_to_4_FSRS_rating_while_blocking_IME_inputs_and_modals', async () => {
    setViewportDesktop(true);

    await act(async () => {
      root!.render(<FlashcardsView />);
    });

    // Initially cloze answer is hidden, reveal button is visible, and FSRS 1-4 buttons are hidden
    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('[...]');
    expect(container!.querySelector('[data-testid="flashcard-reveal-btn"]')).not.toBeNull();
    expect(container!.querySelector('.fsrs-row')).toBeNull();

    // Pressing 1 before reveal must NOT submit a rating
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    });
    expect(mockedApi.flashcardReviewCard).not.toHaveBeenCalled();

    // IME composing Space must NOT flip card
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', isComposing: true, bubbles: true }),
      );
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '1', keyCode: 229, bubbles: true }),
      );
    });
    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('[...]');
    expect(mockedApi.flashcardReviewCard).not.toHaveBeenCalled();

    // Composition window (compositionstart..compositionend) blocks shortcuts even if isComposing=false
    await act(async () => {
      window.dispatchEvent(new Event('compositionstart'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('[...]');

    await act(async () => {
      window.dispatchEvent(new Event('compositionend'));
    });

    // Normal Space flips card and reveals Cloze answer + image via ashmedia.localhost
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('Dantrolene 2.5 mg/kg IV');
    const reviewImg = container!.querySelector('img');
    expect(reviewImg?.getAttribute('src')).toBe(
      `https://ashmedia.localhost/flashcard/${SHA_PICKER}`,
    );

    // Open editor modal -> shortcuts 1-4 and Space must be suppressed while modal is open
    const createCardBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tạo thẻ mới'),
    ) as HTMLButtonElement;
    await act(async () => {
      createCardBtn.click();
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
    });
    expect(mockedApi.flashcardReviewCard).not.toHaveBeenCalled();

    // Close modal
    const closeModalBtn = container!.querySelector(
      'button[aria-label="Đóng hộp thoại thẻ"]',
    ) as HTMLButtonElement;
    await act(async () => {
      closeModalBtn.click();
    });

    // Press '3' -> submits Good (3) with fresh idempotency key and activeFocusMs
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
    });
    expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(1);
    expect(mockedApi.flashcardReviewCard).toHaveBeenCalledWith(
      'fc-cloze-1',
      3,
      expect.any(String),
      expect.any(Number),
    );
    const firstIdemKey = mockedApi.flashcardReviewCard.mock.calls[0][2];

    // Second card (Basic) should now be active and unflipped
    expect(container!.textContent).toContain(CARD_BASIC_LIB.front);

    // Switch to browse tab and type in search box -> 1..4 and Space must NOT fire review
    const browseTab = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Quản lý thẻ'),
    ) as HTMLButtonElement;
    await act(async () => {
      browseTab.click();
    });
    const searchInput = container!.querySelector(
      'input[aria-label="Tìm kiếm thẻ ghi nhớ"]',
    ) as HTMLInputElement;
    searchInput.focus();
    await act(async () => {
      searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: '2', bubbles: true }));
    });
    expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(1);

    // Switch back to review tab: key '4' is blocked before revealing, then reveal + rate works
    const reviewTab = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Ôn tập'),
    ) as HTMLButtonElement;
    await act(async () => {
      reviewTab.click();
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true }));
    });
    expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true }));
    });
    expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(2);
    expect(mockedApi.flashcardReviewCard).toHaveBeenLastCalledWith(
      'fc-basic-2',
      4,
      expect.any(String),
      expect.any(Number),
    );
    expect(mockedApi.flashcardReviewCard.mock.calls[1][2]).not.toBe(firstIdemKey);
  });

  it('supports_mobile_tap_under_6px_to_flip_and_horizontal_swipe_beyond_56px_with_48dp_buttons', async () => {
    const onRate = vi.fn();
    const item = makeReviewItem(CARD_CLOZE_QBANK);

    const { rerenderControlled } = (() => {
      let currentRevealed = false;
      const renderStack = (revealed: boolean) => {
        currentRevealed = revealed;
        root!.render(
          <SwipeableClozeStack
            items={[item]}
            isRevealed={currentRevealed}
            onRevealChange={(next) => {
              renderStack(next);
            }}
            onRate={onRate}
          />,
        );
      };
      return { rerenderControlled: renderStack };
    })();

    await act(async () => {
      rerenderControlled(false);
    });

    const frontCard = () =>
      container!.querySelector('[data-testid="swipe-front-card"]') as HTMLElement;

    expect(frontCard().style.touchAction).toBe('pan-y');

    // Swipe >= 56px BEFORE revealing must NOT rate
    await act(async () => {
      dispatchPointer(frontCard(), 'pointerdown', { clientX: 200, clientY: 200 });
      dispatchPointer(frontCard(), 'pointermove', { clientX: 280, clientY: 200 });
      dispatchPointer(frontCard(), 'pointerup', { clientX: 280, clientY: 200 });
    });
    expect(onRate).not.toHaveBeenCalled();
    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('[...]');

    // Tap <= 6px flips and reveals Cloze answer
    await act(async () => {
      dispatchPointer(frontCard(), 'pointerdown', { clientX: 150, clientY: 150 });
      dispatchPointer(frontCard(), 'pointermove', { clientX: 153, clientY: 154 });
      dispatchPointer(frontCard(), 'pointerup', { clientX: 153, clientY: 154 });
    });
    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('Dantrolene 2.5 mg/kg IV');
    expect(frontCard().style.touchAction).toBe('pan-y');

    // Không đổi cuộn dọc thành chấm điểm nếu ngón tay đổi hướng lúc thả.
    await act(async () => {
      dispatchPointer(frontCard(), 'pointerdown', { clientX: 120, clientY: 120 });
      dispatchPointer(frontCard(), 'pointermove', { clientX: 122, clientY: 56 });
      dispatchPointer(frontCard(), 'pointerup', { clientX: 260, clientY: 118 });
      dispatchPointer(frontCard(), 'pointerdown', { clientX: 120, clientY: 120, pointerId: 1 });
      dispatchPointer(frontCard(), 'pointerdown', { clientX: 122, clientY: 56, pointerId: 2 });
      dispatchPointer(frontCard(), 'pointerup', { clientX: 262, clientY: 56, pointerId: 2 });
    });
    expect(onRate).not.toHaveBeenCalled();

    // Horizontal swipe gestures after reveal:
    // Left (dx <= -56) -> 1 (Lại)
    await act(async () => {
      dispatchPointer(frontCard(), 'pointerdown', { clientX: 200, clientY: 200 });
      dispatchPointer(frontCard(), 'pointermove', { clientX: 140, clientY: 205 });
      dispatchPointer(frontCard(), 'pointerup', { clientX: 140, clientY: 205 });
    });
    expect(onRate).toHaveBeenLastCalledWith('fc-cloze-1', 1);

    // Right (dx >= 56) -> 3 (Tốt)
    await act(async () => {
      dispatchPointer(frontCard(), 'pointerdown', { clientX: 200, clientY: 200 });
      dispatchPointer(frontCard(), 'pointermove', { clientX: 262, clientY: 202 });
      dispatchPointer(frontCard(), 'pointerup', { clientX: 262, clientY: 202 });
    });
    expect(onRate).toHaveBeenLastCalledWith('fc-cloze-1', 3);

    // Vertical scrolling and diagonal gestures never grade.
    for (const [x, y] of [[204, 138], [202, 264], [260, 105]]) {
      await act(async () => {
        dispatchPointer(frontCard(), 'pointerdown', { clientX: 200, clientY: 200 });
        dispatchPointer(frontCard(), 'pointermove', { clientX: x, clientY: y });
        dispatchPointer(frontCard(), 'pointerup', { clientX: x, clientY: y });
      });
      expect(onRate).toHaveBeenCalledTimes(2);
    }

    // Verify 4 accessible >= 48dp fallback rating buttons below
    const rateButtons = Array.from(container!.querySelectorAll('.mobile-rate-btn')) as HTMLButtonElement[];
    expect(rateButtons).toHaveLength(4);
    for (const btn of rateButtons) {
      expect(btn.className).toContain('min-h-touch');
      expect(btn.className).toContain('min-w-12');
    }
    expect(rateButtons[0].textContent).toContain('Lại');
    expect(rateButtons[1].textContent).toContain('Khó');
    expect(rateButtons[2].textContent).toContain('Tốt');
    expect(rateButtons[3].textContent).toContain('Dễ');

    await act(async () => {
      rateButtons[1].click();
    });
    expect(onRate).toHaveBeenLastCalledWith('fc-cloze-1', 2);
  });

  it('renders_swipeable_stack_on_mobile_viewport_and_wires_source_jump_and_initialCardId', async () => {
    setViewportDesktop(false);
    const onJumpToQuestion = vi.fn();
    const onJumpToLibrary = vi.fn();

    await act(async () => {
      root!.render(
        <FlashcardsView
          initialCardId="fc-basic-2"
          onJumpToQuestion={onJumpToQuestion}
          onJumpToLibrary={onJumpToLibrary}
        />,
      );
    });

    // initialCardId should focus fc-basic-2 in browse view and show its library jump button
    const focusedCard = container!.querySelector('[data-focused-card="true"]');
    expect(focusedCard?.textContent).toContain(CARD_BASIC_LIB.front);

    const jumpLibraryBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Mở trang PDF nguồn'),
    ) as HTMLButtonElement;
    await act(async () => {
      jumpLibraryBtn.click();
    });
    expect(onJumpToLibrary).toHaveBeenCalledWith('book-miller', 14, 'hl-99');

    // Switch to review mode on mobile -> renders SwipeableClozeStack and QBank source jump
    const reviewTab = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Ôn tập'),
    ) as HTMLButtonElement;
    await act(async () => {
      reviewTab.click();
    });

    expect(container!.querySelector('[data-testid="swipe-front-card"]')).not.toBeNull();
    const jumpQBankBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Mở câu hỏi nguồn'),
    ) as HTMLButtonElement;
    await act(async () => {
      jumpQBankBtn.click();
    });
    expect(onJumpToQuestion).toHaveBeenCalledWith(101);

    // Suspend, edit & delete actions from browse mode
    const browseTab = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Quản lý thẻ'),
    ) as HTMLButtonElement;
    await act(async () => {
      browseTab.click();
    });

    // Edit an existing card via FlashcardEditorModal -> calls flashcardUpdateCard
    mockedApi.flashcardUpdateCard.mockResolvedValue({
      ...CARD_BASIC_LIB,
      extraNote: 'Cập nhật ghi chú lâm sàng',
    });
    const editCardBtn = container!.querySelector(
      'button[aria-label^="Sửa thẻ: Cơ chế tác dụng chính"]',
    ) as HTMLButtonElement;
    await act(async () => {
      editCardBtn.click();
    });
    const noteField = container!.querySelector(
      'input[aria-label="Ghi chú bổ sung"]',
    ) as HTMLInputElement;
    await act(async () => {
      setInputValue(noteField, 'Cập nhật ghi chú lâm sàng');
    });
    const saveEditBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu thẻ'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveEditBtn.click();
    });
    expect(mockedApi.flashcardUpdateCard).toHaveBeenCalledWith(
      'fc-basic-2',
      expect.objectContaining({
        cardType: 'basic',
        extraNote: 'Cập nhật ghi chú lâm sàng',
      }),
    );

    mockedApi.flashcardSetSuspended.mockResolvedValue({
      ...makeSrsCard('fc-cloze-1'),
      isSuspended: true,
    });
    mockedApi.flashcardDeleteCard.mockResolvedValue(undefined);

    const suspendCardBtn = container!.querySelector(
      'button[aria-label^="Tạm hoãn thẻ: Liều cấp cứu"]',
    ) as HTMLButtonElement;
    await act(async () => {
      suspendCardBtn.click();
    });
    expect(mockedApi.flashcardSetSuspended).toHaveBeenCalledWith('fc-cloze-1', true);

    const deleteCardBtn = container!.querySelector(
      'button[aria-label^="Xóa thẻ: Liều cấp cứu"]',
    ) as HTMLButtonElement;
    await act(async () => {
      deleteCardBtn.click();
    });
    expect(mockedApi.flashcardDeleteCard).not.toHaveBeenCalled();

    const confirmDeleteCardBtn = container!.querySelector(
      'button[aria-label^="Xác nhận xóa thẻ: Liều cấp cứu"]',
    ) as HTMLButtonElement;
    await act(async () => {
      confirmDeleteCardBtn.click();
    });
    expect(mockedApi.flashcardDeleteCard).toHaveBeenCalledWith('fc-cloze-1');
  });

  it('prevents_double_flip_when_browser_synthesizes_click_after_pointerup_and_microtask', async () => {
    const onRate = vi.fn();
    const item = makeReviewItem(CARD_CLOZE_QBANK);

    await act(async () => {
      root!.render(<SwipeableClozeStack items={[item]} onRate={onRate} />);
    });

    const frontCard = () =>
      container!.querySelector('[data-testid="swipe-front-card"]') as HTMLElement;

    await act(async () => {
      dispatchPointer(frontCard(), 'pointerdown', { clientX: 120, clientY: 120 });
      dispatchPointer(frontCard(), 'pointerup', { clientX: 121, clientY: 121 });
      // Allow microtasks to flush before the browser's synthesized click fires.
      await Promise.resolve();
      frontCard().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('Dantrolene 2.5 mg/kg IV');

    // A second real tap (fast double-tap) flips cleanly back to hidden.
    await act(async () => {
      dispatchPointer(frontCard(), 'pointerdown', { clientX: 120, clientY: 120 });
      dispatchPointer(frontCard(), 'pointerup', { clientX: 120, clientY: 120 });
      await Promise.resolve();
      frontCard().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });

    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('[...]');

    // Direct assistive/keyboard click() without pointerdown still toggles.
    await act(async () => {
      frontCard().click();
    });

    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('Dantrolene 2.5 mg/kg IV');
  });

  it('prevents_Space_double_flip_and_blocks_IME_on_focused_SwipeableClozeStack', async () => {
    setViewportDesktop(false);

    await act(async () => {
      root!.render(<FlashcardsView />);
    });

    const frontCard = container!.querySelector('[data-testid="swipe-front-card"]') as HTMLElement;
    frontCard.focus();

    await act(async () => {
      frontCard.dispatchEvent(
        new KeyboardEvent('keydown', { key: ' ', isComposing: true, bubbles: true }),
      );
    });
    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('[...]');

    await act(async () => {
      frontCard.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('Dantrolene 2.5 mg/kg IV');
  });

  it('discards_stale_async_image_import_when_FlashcardEditorModal_closes_and_reopens', async () => {
    let resolveImport!: (blob: FlashcardMediaBlobRecord) => void;
    const deferredImport = new Promise<FlashcardMediaBlobRecord>((resolve) => {
      resolveImport = resolve;
    });

    mockedApi.flashcardPickImageFile.mockResolvedValue('D:\\images\\stale.png');
    mockedApi.flashcardImportImagePath.mockReturnValue(deferredImport);

    await act(async () => {
      root!.render(
        <FlashcardEditorModal
          isOpen={true}
          decks={[DEFAULT_DECK, CUSTOM_DECK]}
          initialDeckId="deck-default"
          editingCard={null}
          platform="windows"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />,
      );
    });

    const pickerBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Chọn ảnh từ máy'),
    ) as HTMLButtonElement;
    await act(async () => {
      pickerBtn.click();
    });

    // Close and reopen modal for another card before the in-flight image import settles
    await act(async () => {
      root!.render(
        <FlashcardEditorModal
          isOpen={false}
          decks={[DEFAULT_DECK, CUSTOM_DECK]}
          initialDeckId="deck-default"
          editingCard={null}
          platform="windows"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />,
      );
    });

    await act(async () => {
      root!.render(
        <FlashcardEditorModal
          isOpen={true}
          decks={[DEFAULT_DECK, CUSTOM_DECK]}
          initialDeckId="deck-pharma"
          editingCard={CARD_BASIC_LIB}
          platform="windows"
          onClose={vi.fn()}
          onSaved={vi.fn()}
        />,
      );
    });

    await act(async () => {
      resolveImport(makeMediaBlob(SHA_PICKER, 2048));
      await Promise.resolve();
    });

    expect(container!.querySelectorAll('img')).toHaveLength(0);
    const saveBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu thẻ'),
    ) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
  });

  it('suppresses_desktop_review_shortcuts_when_external_dialog_open_is_mounted', async () => {
    setViewportDesktop(true);

    await act(async () => {
      root!.render(<FlashcardsView />);
    });

    const externalDialog = document.createElement('dialog');
    externalDialog.setAttribute('open', '');
    const externalBtn = document.createElement('button');
    externalBtn.textContent = 'Command item';
    externalDialog.appendChild(externalBtn);
    document.body.appendChild(externalDialog);
    externalBtn.focus();

    try {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
      });

      expect(container!.querySelector('.cloze-blank')?.textContent).toBe('[...]');
      expect(mockedApi.flashcardReviewCard).not.toHaveBeenCalled();
    } finally {
      externalDialog.remove();
    }

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(container!.querySelector('.cloze-blank')?.textContent).toBe('Dantrolene 2.5 mg/kg IV');
  });

  it('paginates_browse_cards_beyond_200_with_load_more_button', async () => {
    const manyCards: FlashcardRecord[] = Array.from({ length: 201 }, (_, idx) => ({
      ...CARD_BASIC_LIB,
      id: `fc-page-${idx + 1}`,
      front: `Thẻ thứ ${idx + 1}`,
      back: `Đáp án ${idx + 1}`,
      deckId: DEFAULT_DECK.id,
      deckName: DEFAULT_DECK.name,
    }));

    mockedApi.flashcardListDecks.mockResolvedValue([{ ...DEFAULT_DECK, cardCount: 201 }]);
    mockedApi.flashcardGetDueQueue.mockResolvedValue([]);
    mockedApi.srsGetQueueCounts.mockResolvedValue({
      ...makeQueueCounts(),
      flashcardTotalCount: 201,
    });
    mockedApi.flashcardListCards.mockImplementation(async (_deckId, limit, offset) => {
      const start = offset ?? 0;
      const count = limit ?? 200;
      return manyCards.slice(start, start + count);
    });

    await act(async () => {
      root!.render(<FlashcardsView />);
    });

    const browseTab = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Quản lý thẻ'),
    ) as HTMLButtonElement;
    await act(async () => {
      browseTab.click();
    });

    expect(mockedApi.flashcardListCards).toHaveBeenCalledWith(null, 201, 0);
    expect(container!.querySelectorAll('article')).toHaveLength(200);
    expect(container!.textContent).toContain('Đang hiển thị 200 thẻ');

    const loadMoreBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tải thêm thẻ'),
    ) as HTMLButtonElement;
    expect(loadMoreBtn).toBeDefined();

    await act(async () => {
      loadMoreBtn.click();
    });

    expect(mockedApi.flashcardListCards).toHaveBeenLastCalledWith(null, 401, 0);
    expect(container!.querySelectorAll('article')).toHaveLength(201);
    expect(container!.textContent).toContain('Thẻ thứ 201');
    expect(
      Array.from(container!.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Tải thêm thẻ'),
      ),
    ).toBeUndefined();
  });

  it('initialCardId_clears_filters_auto_expands_pages_beyond_200_and_scrolls_into_view', async () => {
    const manyCards: FlashcardRecord[] = Array.from({ length: 210 }, (_, idx) => ({
      ...CARD_BASIC_LIB,
      id: `fc-jump-${idx + 1}`,
      front: `Thẻ nhảy ${idx + 1}`,
      back: `Chi tiết ${idx + 1}`,
      isSuspended: false,
      deckId: DEFAULT_DECK.id,
      deckName: DEFAULT_DECK.name,
    }));

    mockedApi.flashcardListDecks.mockResolvedValue([{ ...DEFAULT_DECK, cardCount: 210 }]);
    mockedApi.flashcardGetDueQueue.mockResolvedValue([]);
    mockedApi.srsGetQueueCounts.mockResolvedValue({
      ...makeQueueCounts(),
      flashcardTotalCount: 210,
    });
    mockedApi.flashcardListCards.mockImplementation(async (_deckId, limit, offset) => {
      const start = offset ?? 0;
      const count = limit ?? 200;
      return manyCards.slice(start, start + count);
    });

    const originalScrollIntoView = Element.prototype.scrollIntoView;
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    try {
      await act(async () => {
        root!.render(<FlashcardsView />);
      });

      const browseTab = Array.from(container!.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Quản lý thẻ'),
      ) as HTMLButtonElement;
      await act(async () => {
        browseTab.click();
      });

      const searchInput = container!.querySelector(
        'input[aria-label="Tìm kiếm thẻ ghi nhớ"]',
      ) as HTMLInputElement;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(searchInput, 'khong-khop');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });

      const suspendedFilterBtn = Array.from(container!.querySelectorAll('button')).find(
        (b) => b.textContent === 'Tạm hoãn',
      ) as HTMLButtonElement;
      await act(async () => {
        suspendedFilterBtn.click();
      });
      expect(container!.querySelectorAll('article')).toHaveLength(0);

      // Jump to card #205 via initialCardId -> resets filters, loads 401 limit, scrolls focused card
      await act(async () => {
        root!.render(<FlashcardsView initialCardId="fc-jump-205" />);
      });

      const resetSearchInput = container!.querySelector(
        'input[aria-label="Tìm kiếm thẻ ghi nhớ"]',
      ) as HTMLInputElement;
      expect(resetSearchInput.value).toBe('');
      expect(mockedApi.flashcardListCards).toHaveBeenLastCalledWith(null, 401, 0);

      const focusedCard = container!.querySelector('[data-focused-card="true"]');
      expect(focusedCard).not.toBeNull();
      expect(focusedCard?.textContent).toContain('Thẻ nhảy 205');
      expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest' });
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('hiển thị phiên ôn tập căn giữa trên màn ngang Android >= 768px không chặn cứng UA Android', async () => {
    const uaSpy = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue('Mozilla/5.0 (Linux; Android 15; NP05J) AppleWebKit/537.36');
    setViewportDesktop(true);
    try {
      await act(async () => {
        root!.render(<FlashcardsView />);
      });
      expect(container!.querySelector('.cloze-session')).not.toBeNull();
      expect(container!.querySelector('[data-testid="swipe-front-card"]')).toBeNull();
      expect(container!.querySelector('.flashcards-decks')?.className).toContain('ash-filter-chips');
    } finally {
      uaSpy.mockRestore();
    }
  });

  it('RM-16d2 · chuẩn hóa .ash-btn/.ash-seg/.ash-chip, 0 lớp nút cũ, 0 md:min-h-* đè min-h-touch và <= 1 nút primary', async () => {
    setViewportDesktop(true);
    await act(async () => {
      root!.render(<FlashcardsView />);
    });

    const assertNoLegacy = (scope: ParentNode) => {
      expect(scope.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn, .segmented-btn')).toHaveLength(0);
      const buttons = Array.from(scope.querySelectorAll<HTMLButtonElement>('button'));
      for (const btn of buttons) {
        expect(btn.className).not.toMatch(/disabled:opacity-|min-h-12|min-h-\[48px\]|\bmd:(?:min-)?h-/);
      }
      const visiblePrimary = Array.from(
        scope.querySelectorAll<HTMLButtonElement>('.ash-btn[data-variant="primary"]'),
      ).filter((btn) => !btn.closest('.hidden') && !btn.closest('dialog:not([open])'));
      expect(visiblePrimary.length).toBeLessThanOrEqual(1);
    };

    expect(container!.querySelectorAll('.flashcards-mode-switch .ash-seg')).toHaveLength(2);
    assertNoLegacy(container!);

    const browseBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Quản lý thẻ'),
    ) as HTMLButtonElement;
    await act(async () => {
      browseBtn.click();
    });
    assertNoLegacy(container!);

    const createBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Tạo thẻ mới'),
    ) as HTMLButtonElement;
    await act(async () => {
      createBtn.click();
    });
    const dialog = container!.querySelector<HTMLDialogElement>('[data-testid="flashcard-editor-dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.querySelectorAll('.ash-seg-group .ash-seg')).toHaveLength(2);
    const closeDialogBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Đóng hộp thoại thẻ"]')!;
    expect(closeDialogBtn.dataset.size).toBe('icon');
    expect(closeDialogBtn.className).toContain('min-h-touch');
    expect(closeDialogBtn.className).toContain('min-w-12');
    assertNoLegacy(dialog);
  });

  it('RM-16d2 · kiểm nhánh phụ mobileReview, deckForm, thẻ liên kết OSCE và trạng thái khóa của SwipeableClozeStack', async () => {
    // 1. Nhánh mobileReview (FlashcardsView:781) trên viewport hẹp.
    setViewportDesktop(false);
    await act(async () => {
      root!.render(<FlashcardsView />);
    });
    const exitReviewBtn = container!.querySelector<HTMLButtonElement>('.review-exit button')!;
    expect(exitReviewBtn).not.toBeNull();
    expect(exitReviewBtn.textContent).toContain('Về kho thẻ');
    expect(exitReviewBtn.className).toContain('ash-btn');
    expect(exitReviewBtn.className).toContain('min-h-touch');
    expect(exitReviewBtn.dataset.variant).toBe('ghost');
    expect(exitReviewBtn.dataset.size).toBe('sm');
    expect(exitReviewBtn.className).not.toMatch(/disabled:opacity-|\bmd:(?:min-)?h-/);

    // 2. Nhánh deckForm (FlashcardsView:1017): tạo bộ thẻ mới + trạng thái đang lưu.
    setViewportDesktop(true);
    let resolveDeck!: (deck: FlashcardDeckRecord) => void;
    mockedApi.flashcardCreateDeck.mockImplementationOnce(
      () => new Promise<FlashcardDeckRecord>((resolve) => { resolveDeck = resolve; }),
    );
    await act(async () => {
      root!.render(<FlashcardsView key="deck-form-check" />);
    });
    const newDeckBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Bộ thẻ mới'),
    )!;
    await act(async () => {
      newDeckBtn.click();
    });
    const nameInput = container!.querySelector<HTMLInputElement>('input[aria-label="Tên bộ thẻ"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(nameInput, 'Bộ thẻ hồi sức');
      nameInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submitDeckBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.trim() === 'Tạo bộ thẻ',
    )!;
    expect(submitDeckBtn.className).toContain('ash-btn');
    expect(submitDeckBtn.className).toContain('min-h-touch');
    expect(submitDeckBtn.dataset.variant).toBe('secondary');
    expect(submitDeckBtn.className).not.toMatch(/disabled:opacity-|\bmd:(?:min-)?h-/);
    act(() => {
      submitDeckBtn.click();
    });
    expect(submitDeckBtn.disabled).toBe(true);
    await act(async () => {
      resolveDeck({ ...CUSTOM_DECK, id: 'deck-resus', name: 'Bộ thẻ hồi sức' });
      await Promise.resolve();
    });

    // 3. Nhánh thẻ liên kết trạm OSCE khi ôn tập (FlashcardsView:1045).
    const linkedCard: FlashcardRecord = {
      ...CARD_CLOZE_QBANK,
      id: 'fc-osce-link',
      front: 'Trạm phản vệ',
      back: 'Ôn lại lưu đồ phản vệ',
      sourceRef: { osce: { itemId: 'osce-anaphylaxis' } },
    };
    mockedApi.flashcardGetDueQueue.mockResolvedValueOnce([makeReviewItem(linkedCard)]);
    await act(async () => {
      root!.render(<FlashcardsView key="osce-link-check" onOpenStation={vi.fn()} />);
    });
    const openStationBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.trim() === 'Mở trạm',
    )!;
    expect(openStationBtn.className).toContain('ash-btn');
    expect(openStationBtn.dataset.variant).toBe('primary');
    expect(container!.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn, .segmented-btn')).toHaveLength(0);

    // 4. Nhánh chấm điểm + trạng thái khóa của SwipeableClozeStack (SwipeableClozeStack:446-448) và quy tắc --disabled-fg.
    await act(async () => {
      root!.render(
        <SwipeableClozeStack
          items={[makeReviewItem({ ...CARD_CLOZE_QBANK, sourceQuestionId: 12, bookId: 'book-1', pageIndex: 3 })]}
          isRevealed
          isSubmitting
          onRevealChange={vi.fn()}
          onRate={vi.fn().mockResolvedValue(undefined)}
          onJumpToQuestion={vi.fn()}
          onJumpToLibrary={vi.fn()}
        />,
      );
    });
    const rateButtons = Array.from(container!.querySelectorAll<HTMLButtonElement>('.mobile-rate-btn'));
    expect(rateButtons).toHaveLength(4);
    for (const btn of rateButtons) {
      expect(btn.disabled).toBe(true);
      expect(btn.className).toContain('min-h-touch');
      expect(btn.className).toContain('min-w-12');
      expect(btn.className).not.toMatch(/disabled:opacity-|\bmd:(?:min-)?h-/);
      // Nhãn mức nhớ thừa hưởng --disabled-fg của nút thay vì bị .fc-text-primary đè.
      expect(btn.querySelector('span:first-child')?.className).not.toContain('fc-text-primary');
    }
    const fsMod = (await import(/* @vite-ignore */ `node:${'fs'}`)) as {
      readFileSync: (path: string, encoding: string) => string;
    };
    const clozeCss = fsMod.readFileSync('src/features/flashcards/clozeReview.css', 'utf8');
    expect(clozeCss).toMatch(/\.mobile-rate-btn\):disabled\s*\{[^}]*color:\s*var\(--disabled-fg\)/s);
    expect(clozeCss).toMatch(/\.mobile-rate-btn\):disabled\s+:is\(\.fc-text-primary,\s*\.fc-text-muted\)\s*\{[^}]*color:\s*var\(--disabled-fg\)/s);
    expect(clozeCss).toMatch(/\.cloze-session\s+\.cloze-content\s*>\s*:first-child\s*\{[^}]*line-height:\s*1\.6;/s);

    // 5. FlashcardEditorModal chọn bộ thẻ dùng max-w-full (không cắt 'Bộ thẻ mặc định' ở fs200).
    const editorSrc = fsMod.readFileSync('src/features/flashcards/FlashcardEditorModal.tsx', 'utf8');
    expect(editorSrc).not.toContain('max-w-[220px]');
    expect(editorSrc).toMatch(/aria-label="Chọn bộ thẻ"[\s\S]*?max-w-full/);
  });

  describe('RM-22 · Tiến độ, xác nhận chấm, tổng kết và vuốt chấm (#246)', () => {
    const REVIEW_EPOCH = new Date(2026, 11, 22, 10, 0, 0).getTime();
    const DAY_MS = 86_400_000;

    function makeRealOutcome(
      flashcardId: string,
      rating: 'again' | 'hard' | 'good' | 'easy',
      scheduledDays: number,
      dueEpochMs: number,
    ): SrsReviewOutcome {
      return {
        card: {
          ...makeSrsCard(flashcardId),
          state: rating === 'again' ? 'learning' : 'review',
          scheduledDays,
          dueEpochMs,
          lastReviewEpochMs: REVIEW_EPOCH,
          reps: 1,
        },
        log: {
          id: `log-${flashcardId}-${rating}`,
          cardId: `srs-${flashcardId}`,
          idempotencyKey: `idem-${flashcardId}`,
          supersedesLogId: null,
          attemptId: null,
          rating,
          ratingSource: 'manual',
          stateBefore: 'new',
          stateAfter: rating === 'again' ? 'learning' : 'review',
          stabilityBefore: 0,
          stabilityAfter: 2.5,
          difficultyBefore: 0,
          difficultyAfter: 5.0,
          elapsedDays: 0,
          scheduledDays,
          reviewEpochMs: REVIEW_EPOCH,
          dueEpochMsAfter: dueEpochMs,
          activeFocusMs: 3200,
          schedulerVersion: 'fsrs-5',
          sourceDeviceId: null,
          createdMs: REVIEW_EPOCH,
        },
        idempotentReplay: false,
        intervalPreviews: makeIntervalPreviews(),
      };
    }

    function setReducedMotion(reduce: boolean, width = 390) {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: width,
      });
      window.matchMedia = vi.fn().mockImplementation((query: string) => {
        if (query.includes('prefers-reduced-motion')) {
          return {
            matches: reduce,
            media: query,
            onchange: null,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn(),
          };
        }
        const minMatch = /\(min-width:\s*(\d+(?:\.\d+)?)px\)/.exec(query);
        if (minMatch) {
          return {
            matches: width >= Number.parseFloat(minMatch[1]),
            media: query,
            onchange: null,
            addListener: vi.fn(),
            removeListener: vi.fn(),
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn(),
          };
        }
        const maxMatch = /\(max-width:\s*(\d+(?:\.\d+)?)px\)/.exec(query);
        return {
          matches: maxMatch ? width <= Number.parseFloat(maxMatch[1]) : false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        };
      });
    }

    it('gắn is-committing trước onRate, bay theo hướng vuốt, khóa nút/phím và không đè nhãn loại thẻ', async () => {
      let resolveRate!: (value: boolean) => void;
      let sawCommittingBeforeResolve = false;
      let sawDirectionBeforeResolve = false;
      const onRate = vi.fn<(cardId: string, rating: SrsRatingCode) => void | boolean | Promise<void | boolean>>(() => {
        const cardEl = container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]')!;
        sawCommittingBeforeResolve = cardEl.classList.contains('is-committing');
        sawDirectionBeforeResolve = cardEl.classList.contains('is-committing-right');
        return new Promise<boolean>((resolve) => {
          resolveRate = resolve;
        });
      });

      await act(async () => {
        root!.render(
          <SwipeableClozeStack
            items={[makeReviewItem(CARD_CLOZE_QBANK), makeReviewItem(CARD_BASIC_LIB)]}
            isRevealed
            onRate={onRate}
          />,
        );
      });

      const frontCard = () =>
        container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]')!;
      const cardType = () =>
        container!.querySelector<HTMLElement>('[data-testid="flashcard-card-type"]')!;

      // Trong lúc kéo quá ngưỡng, nhãn vuốt nằm ở .swipe-rate-dock bên ngoài thẻ (không đè nhãn loại thẻ).
      await act(async () => {
        dispatchPointer(frontCard(), 'pointerdown', { clientX: 160, clientY: 220 });
        dispatchPointer(frontCard(), 'pointermove', { clientX: 230, clientY: 220 });
      });
      const hint = container!.querySelector<HTMLElement>('.cloze-swipe-hint')!;
      expect(hint).not.toBeNull();
      expect(hint.classList.contains('is-right')).toBe(true);
      expect(hint.classList.contains('is-ready')).toBe(true);
      expect(hint.closest('.swipe-rate-dock')).not.toBeNull();
      expect(hint.closest('.swipe-front-card')).toBeNull();
      expect(frontCard().contains(cardType())).toBe(true);
      expect(frontCard().contains(hint)).toBe(false);

      // Thả tay để chấm -> is-committing xuất hiện trong DOM trước khi onRate chạy.
      await act(async () => {
        dispatchPointer(frontCard(), 'pointerup', { clientX: 230, clientY: 220 });
      });
      expect(onRate).toHaveBeenCalledExactlyOnceWith(CARD_CLOZE_QBANK.id, 3);
      expect(sawCommittingBeforeResolve).toBe(true);
      expect(sawDirectionBeforeResolve).toBe(true);
      expect(frontCard().classList.contains('is-committing')).toBe(true);
      expect(container!.querySelector('.swipe-arena')?.getAttribute('data-committing')).toBe('true');

      // Trong lúc is-committing: khóa mọi nút chấm, khóa vuốt lại và khóa phím trên thẻ.
      const rateButtons = Array.from(container!.querySelectorAll<HTMLButtonElement>('.mobile-rate-btn'));
      expect(rateButtons.every((b) => b.disabled)).toBe(true);
      await act(async () => {
        rateButtons[0].click();
        dispatchPointer(frontCard(), 'pointerdown', { clientX: 200, clientY: 220 });
        dispatchPointer(frontCard(), 'pointermove', { clientX: 100, clientY: 220 });
        dispatchPointer(frontCard(), 'pointerup', { clientX: 100, clientY: 220 });
        frontCard().dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      });
      expect(onRate).toHaveBeenCalledTimes(1);

      // Hoàn tất onRate (trả false để kiểm thử đặt lại trạng thái cho nhánh vuốt trái).
      await act(async () => {
        resolveRate(false);
        await Promise.resolve();
      });
      expect(frontCard().classList.contains('is-committing')).toBe(false);

      // Vuốt trái -> is-committing-left trước onRate(id, 1).
      let sawLeft = false;
      onRate.mockImplementationOnce(() => {
        const cardEl = container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]')!;
        sawLeft =
          cardEl.classList.contains('is-committing') &&
          cardEl.classList.contains('is-committing-left');
      });
      await act(async () => {
        dispatchPointer(frontCard(), 'pointerdown', { clientX: 200, clientY: 220 });
        dispatchPointer(frontCard(), 'pointermove', { clientX: 120, clientY: 220 });
        dispatchPointer(frontCard(), 'pointerup', { clientX: 120, clientY: 220 });
      });
      expect(sawLeft).toBe(true);
      expect(onRate).toHaveBeenLastCalledWith(CARD_CLOZE_QBANK.id, 1);
    });

    it('hủy vuốt (dưới ngưỡng hoặc pointercancel) bật thẻ về giữa và không gắn is-committing', async () => {
      const onRate = vi.fn();
      await act(async () => {
        root!.render(
          <SwipeableClozeStack
            items={[makeReviewItem(CARD_CLOZE_QBANK)]}
            isRevealed
            onRate={onRate}
          />,
        );
      });
      const frontCard = () =>
        container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]')!;

      // Kéo dưới ngưỡng (< 56px) rồi thả
      await act(async () => {
        dispatchPointer(frontCard(), 'pointerdown', { clientX: 200, clientY: 220 });
        dispatchPointer(frontCard(), 'pointermove', { clientX: 244, clientY: 220 });
      });
      expect(frontCard().classList.contains('is-dragging')).toBe(true);
      expect(frontCard().style.transform).toMatch(/^translate3d\(44px,\s*0(?:px)?,\s*0(?:px)?\)$/);
      await act(async () => {
        dispatchPointer(frontCard(), 'pointerup', { clientX: 244, clientY: 220 });
      });
      expect(frontCard().classList.contains('is-dragging')).toBe(false);
      expect(frontCard().classList.contains('is-committing')).toBe(false);
      expect(frontCard().style.transform).toBe('');
      expect(onRate).not.toHaveBeenCalled();

      // Kéo quá ngưỡng rồi pointercancel
      await act(async () => {
        dispatchPointer(frontCard(), 'pointerdown', { clientX: 200, clientY: 220 });
        dispatchPointer(frontCard(), 'pointermove', { clientX: 110, clientY: 220 });
        dispatchPointer(frontCard(), 'pointercancel', { clientX: 110, clientY: 220 });
      });
      expect(frontCard().classList.contains('is-committing')).toBe(false);
      expect(frontCard().style.transform).toBe('');
      expect(onRate).not.toHaveBeenCalled();
    });

    it('chấm lỗi khi vuốt hoặc trên desktop: thẻ trở lại, không báo Đã lưu và giữ nguyên tiến độ', async () => {
      // 1. Mobile swipe error -> card rolls back, no "Đã lưu"
      setReducedMotion(false, 390);
      let rejectMobile!: (err: Error) => void;
      mockedApi.flashcardReviewCard.mockImplementationOnce(
        () =>
          new Promise<SrsReviewOutcome>((_, reject) => {
            rejectMobile = reject;
          }),
      );
      await act(async () => {
        root!.render(<FlashcardsView />);
      });
      const revealBtn = container!.querySelector<HTMLButtonElement>('.swipe-reveal-btn')!;
      await act(async () => {
        revealBtn.click();
      });
      const frontCard = () =>
        container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]')!;
      await act(async () => {
        dispatchPointer(frontCard(), 'pointerdown', { clientX: 150, clientY: 200 });
        dispatchPointer(frontCard(), 'pointermove', { clientX: 230, clientY: 200 });
        dispatchPointer(frontCard(), 'pointerup', { clientX: 230, clientY: 200 });
      });
      expect(frontCard().classList.contains('is-committing')).toBe(true);
      expect(container!.querySelector('[data-testid="flashcard-review-status"]')?.textContent).not.toContain('Đã lưu');

      await act(async () => {
        rejectMobile(new Error('database error: sqlite error: database is locked'));
        await Promise.resolve();
      });
      expect(frontCard().classList.contains('is-committing')).toBe(false);
      expect(frontCard().getAttribute('data-card-id')).toBe(CARD_CLOZE_QBANK.id);
      expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 1/2');
      const statusText = container!.querySelector('[data-testid="flashcard-review-status"]')?.textContent ?? '';
      expect(statusText).toBe('');
      expect(statusText).not.toContain('Đã lưu');
      const alerts = container!.querySelectorAll('[role="alert"]');
      expect(alerts).toHaveLength(1);
      expect(alerts[0].textContent).toContain('Kho dữ liệu đang bận. Hãy thử lại sau giây lát.');

      // 2. Desktop rating error -> chỉ một role="alert", không có "Đã lưu" hay hộp lỗi thứ hai ở role="status"
      setViewportDesktop(true);
      mockedApi.flashcardReviewCard.mockRejectedValueOnce(new Error('Mất kết nối DB'));
      await act(async () => {
        root!.render(<FlashcardsView key="desktop-error" />);
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!.click();
      });
      await act(async () => {
        container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn')[2].click();
      });
      expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 1/2');
      expect(container!.querySelector('[data-testid="flashcard-review-status"]')?.textContent).toBe('');
      const desktopAlerts = container!.querySelectorAll('[role="alert"]');
      expect(desktopAlerts).toHaveLength(1);
      expect(desktopAlerts[0].textContent).toBe('Chưa lưu được mức nhớ. Hãy chấm lại thẻ này.');
    });

    it('tôn trọng prefers-reduced-motion: không trì hoãn bay ra và CSS triệt tiêu dịch chuyển không gian', async () => {
      setReducedMotion(true, 390);
      mockedApi.flashcardReviewCard.mockResolvedValueOnce(
        makeRealOutcome(CARD_CLOZE_QBANK.id, 'good', 4, REVIEW_EPOCH + 4 * DAY_MS),
      );
      await act(async () => {
        root!.render(<FlashcardsView />);
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('.swipe-reveal-btn')!.click();
      });
      const frontCard = () =>
        container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]')!;
      await act(async () => {
        dispatchPointer(frontCard(), 'pointerdown', { clientX: 150, clientY: 200 });
        dispatchPointer(frontCard(), 'pointermove', { clientX: 230, clientY: 200 });
        dispatchPointer(frontCard(), 'pointerup', { clientX: 230, clientY: 200 });
      });
      // Với reduced motion, thẻ kế tiếp hiện ngay sau khi backend lưu mà không chờ 150ms.
      expect(frontCard().getAttribute('data-card-id')).toBe(CARD_BASIC_LIB.id);
      expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 2/2');

      const fsMod = (await import(/* @vite-ignore */ `node:${'fs'}`)) as {
        readFileSync: (path: string, encoding: string) => string;
      };
      const clozeCss = fsMod.readFileSync('src/features/flashcards/clozeReview.css', 'utf8');
      expect(clozeCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?is-committing-left[\s\S]*?transform:\s*translate3d\(0,\s*0,\s*0\)/);
      expect(clozeCss).toMatch(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.fc-card-enter\s*\{[\s\S]*?animation:\s*fcCardFade/);
    });

    it('chống bấm đúp và vẫn lưu đúng một lần khi component bị gỡ giữa chừng', async () => {
      // 1. Bấm đúp nút + phím liên tiếp khi lệnh lưu đang chạy -> gọi backend đúng 1 lần.
      setViewportDesktop(true);
      let resolveFirst!: (outcome: SrsReviewOutcome) => void;
      mockedApi.flashcardReviewCard.mockImplementationOnce(
        () =>
          new Promise<SrsReviewOutcome>((resolve) => {
            resolveFirst = resolve;
          }),
      );
      await act(async () => {
        root!.render(<FlashcardsView />);
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!.click();
      });
      const goodBtn = container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn')[2];
      await act(async () => {
        goodBtn.click();
        goodBtn.click();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '4', bubbles: true }));
      });
      expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(1);
      await act(async () => {
        resolveFirst(makeRealOutcome(CARD_CLOZE_QBANK.id, 'good', 3, REVIEW_EPOCH + 3 * DAY_MS));
        await Promise.resolve();
      });

      // 2. Vuốt chấm (chuyển động đầy đủ): lưu ngay không chờ hiệu ứng, hiện trạng thái < 100ms, giữ is-committing rồi đổi thẻ.
      vi.useFakeTimers();
      try {
        setReducedMotion(false, 390);
        mockedApi.flashcardReviewCard.mockResolvedValueOnce(
          makeRealOutcome(CARD_CLOZE_QBANK.id, 'good', 4, REVIEW_EPOCH + 4 * DAY_MS),
        );
        await act(async () => {
          root!.render(<FlashcardsView key="mobile-swipe-animated" />);
        });
        await act(async () => {
          container!.querySelector<HTMLButtonElement>('.swipe-reveal-btn')!.click();
        });
        const swipeCard = () =>
          container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]')!;
        await act(async () => {
          dispatchPointer(swipeCard(), 'pointerdown', { clientX: 150, clientY: 200 });
          dispatchPointer(swipeCard(), 'pointermove', { clientX: 230, clientY: 200 });
          dispatchPointer(swipeCard(), 'pointerup', { clientX: 230, clientY: 200 });
          await Promise.resolve();
        });
        // Lệnh lưu đã gửi ngay tại t=0 và dòng xác nhận đã cập nhật ngay khi backend trả kết quả.
        expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(2);
        expect(swipeCard().classList.contains('is-committing')).toBe(true);
        expect(container!.querySelector('[data-testid="flashcard-review-status"]')?.textContent).toContain(
          'Đã lưu: Tốt, ôn lại sau 4 ngày',
        );
        await act(async () => {
          vi.advanceTimersByTime(160);
          await Promise.resolve();
        });
        expect(swipeCard().getAttribute('data-card-id')).toBe(CARD_BASIC_LIB.id);
        expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 2/2');
      } finally {
        vi.useRealTimers();
      }

      // 3. Vuốt chấm rồi gỡ component ngay giữa chừng -> lệnh lưu đã được gửi đúng 1 lần và không mất.
      setReducedMotion(false, 390);
      let resolveUnmount!: (outcome: SrsReviewOutcome) => void;
      mockedApi.flashcardReviewCard.mockImplementationOnce(
        () =>
          new Promise<SrsReviewOutcome>((resolve) => {
            resolveUnmount = resolve;
          }),
      );
      await act(async () => {
        root!.render(<FlashcardsView key="unmount-during-swipe" />);
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('.swipe-reveal-btn')!.click();
      });
      const frontCard = container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]')!;
      await act(async () => {
        dispatchPointer(frontCard, 'pointerdown', { clientX: 150, clientY: 200 });
        dispatchPointer(frontCard, 'pointermove', { clientX: 230, clientY: 200 });
        dispatchPointer(frontCard, 'pointerup', { clientX: 230, clientY: 200 });
      });
      expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(3);
      await act(async () => {
        root!.render(null);
      });
      await act(async () => {
        resolveUnmount(makeRealOutcome(CARD_CLOZE_QBANK.id, 'good', 3, REVIEW_EPOCH + 3 * DAY_MS));
        await Promise.resolve();
      });
      expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(3);
    });

    it('phân biệt hai thẻ Cloze anh em liên tiếp và hiện dòng role="status" thật từ backend trong <= 100ms', async () => {
      const sibling1: FlashcardRecord = {
        ...CARD_CLOZE_QBANK,
        id: 'fc-sib-1',
        front: 'Điều trị sốt cao ác tính: {{...}} với liều 2,5 mg/kg IV',
        clozeTemplate: 'Điều trị sốt cao ác tính: {{c1::Dantrolene}} với liều 2,5 mg/kg IV',
      };
      const sibling2: FlashcardRecord = {
        ...CARD_CLOZE_QBANK,
        id: 'fc-sib-2',
        front: 'Điều trị sốt cao ác tính: Dantrolene với liều {{...}}',
        clozeTemplate: 'Điều trị sốt cao ác tính: Dantrolene với liều {{c2::2,5 mg/kg IV}}',
      };
      const item1: FlashcardReviewItem = {
        ...makeReviewItem(sibling1),
        clozeBlanks: [{ index: 1, answer: 'Dantrolene', hint: null, rawStartByte: 0, rawEndByte: 10 }],
      };
      const item2: FlashcardReviewItem = {
        ...makeReviewItem(sibling2),
        clozeBlanks: [{ index: 2, answer: '2,5 mg/kg IV', hint: null, rawStartByte: 0, rawEndByte: 12 }],
      };
      mockedApi.flashcardGetDueQueue.mockResolvedValue([item1, item2]);
      // Trả về lịch thật 5 ngày (khác preview 3 ngày) để chứng minh dùng kết quả backend thật.
      const realDue = REVIEW_EPOCH + 5 * DAY_MS;
      mockedApi.flashcardReviewCard.mockResolvedValueOnce(
        makeRealOutcome(sibling1.id, 'good', 5, realDue),
      );

      setViewportDesktop(true);
      await act(async () => {
        root!.render(<FlashcardsView />);
      });

      const progress1 = container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent;
      const type1 = container!.querySelector('[data-testid="flashcard-card-type"]')?.textContent;
      expect(progress1).toBe('Thẻ 1/2');
      expect(type1).toBe('Cloze c1');

      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!.click();
      });
      const t0 = performance.now();
      await act(async () => {
        container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn')[2].click();
      });
      const elapsed = performance.now() - t0;
      const statusEl = container!.querySelector<HTMLElement>('[data-testid="flashcard-review-status"]')!;
      expect(statusEl.getAttribute('role')).toBe('status');
      expect(elapsed).toBeLessThan(100);
      expect(statusEl.textContent).toContain('Đã lưu: Tốt, ôn lại sau 5 ngày');
      expect(statusEl.textContent).not.toContain('3 ngày');

      const progress2 = container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent;
      const type2 = container!.querySelector('[data-testid="flashcard-card-type"]')?.textContent;
      expect(progress2).toBe('Thẻ 2/2');
      expect(type2).toBe('Cloze c2');
      expect(progress2).not.toBe(progress1);
      expect(type2).not.toBe(type1);
    });

    it('giữ đúng mẫu số x/N khi chấm Lại, thêm thẻ mới vào hàng, tải lại và đổi bộ thẻ', async () => {
      const card3: FlashcardRecord = {
        ...CARD_BASIC_LIB,
        id: 'fc-basic-3',
        deckId: DEFAULT_DECK.id,
        deckName: DEFAULT_DECK.name,
        front: 'Tác dụng phụ chính của Etomidate là gì',
        back: 'Ức chế trục thượng thận thoáng qua',
      };
      const card4: FlashcardRecord = {
        ...CARD_BASIC_LIB,
        id: 'fc-new-4',
        deckId: DEFAULT_DECK.id,
        deckName: DEFAULT_DECK.name,
        front: 'MAC của Sevoflurane ở người trưởng thành',
        back: 'Khoảng 2,0%',
      };
      mockedApi.flashcardGetDueQueue.mockResolvedValueOnce([
        makeReviewItem(CARD_CLOZE_QBANK),
        makeReviewItem(CARD_BASIC_LIB),
        makeReviewItem(card3),
      ]);
      mockedApi.flashcardReviewCard.mockResolvedValueOnce(
        makeRealOutcome(CARD_CLOZE_QBANK.id, 'again', 0, REVIEW_EPOCH + 10 * 60_000),
      );

      setViewportDesktop(true);
      await act(async () => {
        root!.render(<FlashcardsView />);
      });
      expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 1/3');

      // Chấm Lại -> tiến độ tăng sang 2/3, dòng trạng thái hiện 10 phút từ backend.
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!.click();
      });
      await act(async () => {
        container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn')[0].click();
      });
      expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 2/3');
      expect(container!.querySelector('[data-testid="flashcard-review-status"]')?.textContent).toContain(
        'Đã lưu: Lại, ôn lại sau 10 phút',
      );

      // Tạo thêm thẻ mới trong phiên -> tải lại hàng đợi (gồm cả thẻ mới + thẻ Lại quay lại = 4 thẻ còn lại).
      mockedApi.flashcardCreateCard.mockResolvedValueOnce(card4);
      mockedApi.flashcardGetDueQueue.mockResolvedValueOnce([
        makeReviewItem(CARD_BASIC_LIB),
        makeReviewItem(card3),
        makeReviewItem(card4),
        makeReviewItem(CARD_CLOZE_QBANK),
      ]);
      const createBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Tạo thẻ mới'),
      )!;
      await act(async () => {
        createBtn.click();
      });
      const clozeField = container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Nội dung Cloze"]')!;
      await act(async () => {
        setInputValue(clozeField, 'MAC Sevoflurane là {{c1::2,0%}}');
      });
      const saveCardBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Lưu thẻ'),
      )!;
      await act(async () => {
        saveCardBtn.click();
      });
      // Đã chấm 1 lượt + 4 thẻ còn trong hàng đợi => Thẻ 2/5.
      expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 2/5');

      // Đổi sang bộ thẻ khác -> đặt lại phiên về Thẻ 1/1.
      mockedApi.flashcardGetDueQueue.mockResolvedValueOnce([makeReviewItem(CARD_BASIC_LIB)]);
      const pharmaDeckBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('.flashcards-decks button')).find((b) =>
        b.textContent?.includes(CUSTOM_DECK.name),
      )!;
      await act(async () => {
        pharmaDeckBtn.click();
      });
      expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 1/1');
    });

    it.each([
      { label: 'Windows desktop', width: 1280 },
      { label: 'Android mobile', width: 390 },
    ])('tổng kết sau khi ôn xong có đủ 3 chỉ số thật và bước tiếp theo trên $label', async ({ width }) => {
      setReducedMotion(true, width);
      const due10m = REVIEW_EPOCH + 10 * 60_000;
      const due5d = REVIEW_EPOCH + 5 * DAY_MS;
      mockedApi.flashcardGetDueQueue.mockResolvedValueOnce([
        makeReviewItem(CARD_CLOZE_QBANK),
        makeReviewItem(CARD_BASIC_LIB),
      ]);
      mockedApi.flashcardReviewCard
        .mockResolvedValueOnce(makeRealOutcome(CARD_CLOZE_QBANK.id, 'again', 0, due10m))
        .mockResolvedValueOnce(makeRealOutcome(CARD_BASIC_LIB.id, 'good', 5, due5d));

      await act(async () => {
        root!.render(<FlashcardsView />);
      });

      const rateNext = async (ratingIndex: number) => {
        const reveal = container!.querySelector<HTMLButtonElement>(
          '[data-testid="flashcard-reveal-btn"], .swipe-reveal-btn',
        )!;
        await act(async () => {
          reveal.click();
        });
        const btns = container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn, .mobile-rate-btn');
        await act(async () => {
          btns[ratingIndex].click();
        });
      };

      await rateNext(0); // Lại (+10m)
      await rateNext(2); // Tốt (+5d)

      const summary = container!.querySelector<HTMLElement>('[data-testid="flashcard-session-summary"]')!;
      expect(summary).not.toBeNull();
      expect(summary.querySelector('[data-testid="summary-reviewed-count"]')?.textContent).toBe('2');
      expect(summary.querySelector('[data-testid="summary-rating-distribution"]')?.textContent).toBe(
        'Lại 1 · Khó 0 · Tốt 1 · Dễ 0',
      );
      expect(summary.querySelector('[data-testid="summary-next-due"]')?.textContent).toContain('Sau 10 phút');
      expect(summary.textContent).toContain('Xem kho thẻ');
      expect(summary.textContent).toContain('Kiểm tra thẻ đến hạn');
      const visiblePrimary = Array.from(
        container!.querySelectorAll<HTMLButtonElement>('.ash-btn[data-variant="primary"]'),
      ).filter((btn) => !btn.closest('.hidden') && !btn.closest('dialog:not([open])'));
      expect(visiblePrimary.length).toBeLessThanOrEqual(1);
    });

    it.each([
      { label: 'Windows desktop', width: 1280 },
      { label: 'Android mobile', width: 390 },
    ])('phiên rỗng hiện "—" cho cả 3 chỉ số tổng kết và có bước tiếp theo trên $label', async ({ width }) => {
      setViewportWidth(width);
      mockedApi.flashcardGetDueQueue.mockResolvedValueOnce([]);
      mockedApi.srsGetQueueCounts.mockResolvedValueOnce({
        ...makeQueueCounts(),
        flashcardDueCount: 0,
        flashcardTotalCount: 2,
      });

      await act(async () => {
        root!.render(<FlashcardsView />);
      });

      const summary = container!.querySelector<HTMLElement>('[data-testid="flashcard-session-summary"]')!;
      expect(summary).not.toBeNull();
      expect(summary.querySelector('[data-testid="summary-reviewed-count"]')?.textContent).toBe('—');
      expect(summary.querySelector('[data-testid="summary-rating-distribution"]')?.textContent).toBe('—');
      expect(summary.querySelector('[data-testid="summary-next-due"]')?.textContent).toBe('—');
      expect(summary.textContent).toContain('Xem kho thẻ');
      expect(summary.textContent).toContain('Kiểm tra thẻ đến hạn');
      const visiblePrimary = Array.from(
        container!.querySelectorAll<HTMLButtonElement>('.ash-btn[data-variant="primary"]'),
      ).filter((btn) => !btn.closest('.hidden') && !btn.closest('dialog:not([open])'));
      expect(visiblePrimary.length).toBeLessThanOrEqual(1);
    });

    it('PR #249 · 1A: đổi bộ thẻ khi đang lưu không làm bẩn phiên mới và lượt lưu cũ vẫn hoàn tất đúng một lần', async () => {
      setViewportDesktop(true);
      let resolveDeck1Save!: (outcome: SrsReviewOutcome) => void;
      mockedApi.flashcardGetDueQueue.mockImplementation(async (deckId) =>
        deckId === CUSTOM_DECK.id
          ? [makeReviewItem(CARD_BASIC_LIB)]
          : [makeReviewItem(CARD_CLOZE_QBANK)],
      );
      mockedApi.flashcardReviewCard
        .mockImplementationOnce(
          () =>
            new Promise<SrsReviewOutcome>((resolve) => {
              resolveDeck1Save = resolve;
            }),
        )
        .mockResolvedValueOnce(
          makeRealOutcome(CARD_BASIC_LIB.id, 'good', 4, REVIEW_EPOCH + 4 * DAY_MS),
        );

      await act(async () => {
        root!.render(<FlashcardsView />);
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!.click();
      });
      // Chấm thẻ bộ 1 -> lệnh lưu đang chờ ở backend.
      await act(async () => {
        container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn')[0].click();
      });
      expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(1);
      expect(mockedApi.flashcardReviewCard).toHaveBeenCalledWith(
        CARD_CLOZE_QBANK.id,
        1,
        expect.any(String),
        expect.any(Number),
      );

      // Đổi sang bộ thẻ 2 trong khi lượt lưu bộ 1 chưa xong, rồi lật thẻ bộ 2.
      const pharmaBtn = Array.from(
        container!.querySelectorAll<HTMLButtonElement>('.flashcards-decks button'),
      ).find((b) => b.textContent?.includes(CUSTOM_DECK.name))!;
      await act(async () => {
        pharmaBtn.click();
      });
      expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 1/1');
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!.click();
      });
      expect(container!.querySelector('.fsrs-row')).not.toBeNull();

      // Lượt lưu của bộ 1 hoàn tất sau khi đã chuyển sang bộ 2.
      await act(async () => {
        resolveDeck1Save(makeRealOutcome(CARD_CLOZE_QBANK.id, 'again', 0, REVIEW_EPOCH + 600_000));
        await Promise.resolve();
      });
      // Không làm bẩn tiến độ, dòng xác nhận hay tự úp thẻ bộ 2.
      expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 1/1');
      expect(container!.querySelector('[data-testid="flashcard-review-status"]')?.textContent).toBe('');
      expect(container!.querySelector('.fsrs-row')).not.toBeNull();

      // Chấm thẻ bộ 2 -> gọi đúng 1 lần cho lượt bộ 2, tổng kết chỉ có thẻ bộ 2.
      await act(async () => {
        container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn')[2].click();
      });
      expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(2);
      const summary = container!.querySelector<HTMLElement>('[data-testid="flashcard-session-summary"]')!;
      expect(summary.querySelector('[data-testid="summary-reviewed-count"]')?.textContent).toBe('1');
      expect(summary.querySelector('[data-testid="summary-rating-distribution"]')?.textContent).toBe(
        'Lại 0 · Khó 0 · Tốt 1 · Dễ 0',
      );
    });

    it('PR #249 · 1B: tải hàng đợi trước khi lưu không đưa thẻ cũ trở lại, bỏ tải cũ về sau, thẻ Lại chỉ quay lại sau tải mới', async () => {
      setViewportDesktop(true);
      const card3: FlashcardRecord = {
        ...CARD_BASIC_LIB,
        id: 'fc-basic-3',
        front: 'Thẻ thứ ba',
        back: 'Đáp án thứ ba',
      };
      let resolveSave1!: (outcome: SrsReviewOutcome) => void;
      let resolveStaleLoad!: (items: FlashcardReviewItem[]) => void;
      let resolveOlderLoad!: (items: FlashcardReviewItem[]) => void;
      let resolveNewerLoad!: (items: FlashcardReviewItem[]) => void;

      mockedApi.flashcardGetDueQueue
        // Lần tải đầu
        .mockResolvedValueOnce([
          makeReviewItem(CARD_CLOZE_QBANK),
          makeReviewItem(CARD_BASIC_LIB),
        ])
        // Lượt tải bắt đầu TRƯỚC khi card1 lưu xong
        .mockImplementationOnce(
          () =>
            new Promise<FlashcardReviewItem[]>((resolve) => {
              resolveStaleLoad = resolve;
            }),
        )
        // Hai lượt tải nối tiếp: lượt cũ về sau lượt mới
        .mockImplementationOnce(
          () =>
            new Promise<FlashcardReviewItem[]>((resolve) => {
              resolveOlderLoad = resolve;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise<FlashcardReviewItem[]>((resolve) => {
              resolveNewerLoad = resolve;
            }),
        )
        // Lượt tải bắt đầu SAU khi lưu xong, backend trả thẻ chấm Lại trở lại
        .mockResolvedValueOnce([
          makeReviewItem(CARD_CLOZE_QBANK),
          makeReviewItem(CARD_BASIC_LIB),
        ]);

      mockedApi.flashcardReviewCard.mockImplementationOnce(
        () =>
          new Promise<SrsReviewOutcome>((resolve) => {
            resolveSave1 = resolve;
          }),
      );

      await act(async () => {
        root!.render(<FlashcardsView />);
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!.click();
      });
      // Bắt đầu lưu card1 (Lại).
      await act(async () => {
        container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn')[0].click();
      });
      expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(1);

      // Kích hoạt tải lại cùng bộ thẻ TRƯỚC khi lệnh lưu xong.
      const allDecksChip = container!.querySelector<HTMLButtonElement>('.flashcards-decks button:first-child')!;
      await act(async () => {
        allDecksChip.click();
      });

      // Lưu xong -> rồi lượt tải cũ (bắt đầu trước khi lưu xong) mới trả về cả card1 và card2.
      await act(async () => {
        resolveSave1(makeRealOutcome(CARD_CLOZE_QBANK.id, 'again', 0, REVIEW_EPOCH + 600_000));
        await Promise.resolve();
      });
      await act(async () => {
        resolveStaleLoad([makeReviewItem(CARD_CLOZE_QBANK), makeReviewItem(CARD_BASIC_LIB)]);
        await Promise.resolve();
      });
      // card1 KHÔNG được quay lại hàng đợi từ lượt tải bắt đầu trước khi lưu xong!
      expect(container!.querySelector('.cloze-card')?.getAttribute('data-card-id')).toBe(CARD_BASIC_LIB.id);
      expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 2/2');

      // Tải cũ về sau tải mới -> kết quả tải cũ phải bị bỏ qua.
      await act(async () => {
        allDecksChip.click(); // older load
      });
      await act(async () => {
        allDecksChip.click(); // newer load
      });
      await act(async () => {
        resolveNewerLoad([makeReviewItem(card3)]);
        await Promise.resolve();
      });
      expect(container!.querySelector('.cloze-card')?.getAttribute('data-card-id')).toBe(card3.id);
      await act(async () => {
        resolveOlderLoad([makeReviewItem(CARD_BASIC_LIB), makeReviewItem(CARD_CLOZE_QBANK)]);
        await Promise.resolve();
      });
      expect(container!.querySelector('.cloze-card')?.getAttribute('data-card-id')).toBe(card3.id);

      // Lượt tải mới bắt đầu SAU khi lưu xong và backend báo card1 (chấm Lại) đến hạn -> được quay lại hàng.
      await act(async () => {
        allDecksChip.click();
      });
      expect(container!.querySelector('.cloze-card')?.getAttribute('data-card-id')).toBe(CARD_CLOZE_QBANK.id);
      expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 2/3');
      expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(1);
    });

    it('PR #249 · 2: luôn nhả is-committing khi onRate trả true giữ nguyên thẻ, trả false, ném lỗi và khi dùng lại cùng thẻ', async () => {
      const card = makeReviewItem(CARD_CLOZE_QBANK);
      let resolvePending!: (val: boolean) => void;
      let rejectPending!: (err: Error) => void;
      const onRate = vi.fn<(cardId: string, rating: SrsRatingCode) => void | boolean | Promise<void | boolean>>();
      const frontCard = () =>
        container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]')!;
      const swipeRight = async () => {
        await act(async () => {
          dispatchPointer(frontCard(), 'pointerdown', { clientX: 150, clientY: 220 });
          dispatchPointer(frontCard(), 'pointermove', { clientX: 230, clientY: 220 });
          dispatchPointer(frontCard(), 'pointerup', { clientX: 230, clientY: 220 });
        });
      };

      await act(async () => {
        root!.render(<SwipeableClozeStack items={[card]} isRevealed onRate={onRate} />);
      });

      // Nhánh 1: onRate trả Promise<true> nhưng thẻ đầu không đổi -> phải nhả is-committing.
      onRate.mockImplementationOnce(
        () => new Promise<boolean>((resolve) => { resolvePending = resolve; }),
      );
      await swipeRight();
      expect(frontCard().classList.contains('is-committing')).toBe(true);
      await act(async () => {
        resolvePending(true);
        await Promise.resolve();
      });
      expect(frontCard().classList.contains('is-committing')).toBe(false);
      expect(container!.querySelector<HTMLButtonElement>('.mobile-rate-btn')!.disabled).toBe(false);

      // Nhánh 2: onRate trả Promise<false> -> phải nhả is-committing.
      onRate.mockImplementationOnce(
        () => new Promise<boolean>((resolve) => { resolvePending = resolve; }),
      );
      await swipeRight();
      expect(frontCard().classList.contains('is-committing')).toBe(true);
      await act(async () => {
        resolvePending(false);
        await Promise.resolve();
      });
      expect(frontCard().classList.contains('is-committing')).toBe(false);

      // Nhánh 3a: onRate reject bất đồng bộ -> phải nhả is-committing.
      onRate.mockImplementationOnce(
        () => new Promise<boolean>((_, reject) => { rejectPending = reject; }),
      );
      await swipeRight();
      expect(frontCard().classList.contains('is-committing')).toBe(true);
      await act(async () => {
        rejectPending(new Error('network fail'));
        await Promise.resolve();
      });
      expect(frontCard().classList.contains('is-committing')).toBe(false);

      // Nhánh 3b: onRate ném lỗi đồng bộ -> phải nhả is-committing ngay.
      onRate.mockImplementationOnce(() => {
        throw new Error('sync boom');
      });
      await swipeRight();
      expect(frontCard().classList.contains('is-committing')).toBe(false);

      // Nhánh 4: Component dùng lại với cùng thẻ (object mới cho cùng card.id) trong lúc đang commit -> nhả ngay và vuốt lại được.
      onRate.mockImplementationOnce(() => new Promise<boolean>(() => {}));
      await swipeRight();
      expect(frontCard().classList.contains('is-committing')).toBe(true);
      await act(async () => {
        root!.render(
          <SwipeableClozeStack
            items={[makeReviewItem({ ...CARD_CLOZE_QBANK })]}
            isRevealed
            onRate={onRate}
          />,
        );
      });
      expect(frontCard().classList.contains('is-committing')).toBe(false);
      onRate.mockResolvedValueOnce(true);
      await swipeRight();
      expect(onRate).toHaveBeenCalledTimes(6);
      expect(frontCard().classList.contains('is-committing')).toBe(false);
    });

    it('PR #249 · 3: đúng 1 role=status báo đang lưu/đã lưu, 1 role=alert khi lỗi, và chuyển focus bàn phím đúng chỗ không cướp focus', async () => {
      setViewportDesktop(true);
      let resolveSave1!: (outcome: SrsReviewOutcome) => void;
      mockedApi.flashcardGetDueQueue.mockResolvedValueOnce([
        makeReviewItem(CARD_CLOZE_QBANK),
        makeReviewItem(CARD_BASIC_LIB),
      ]);
      mockedApi.flashcardReviewCard
        .mockImplementationOnce(
          () => new Promise<SrsReviewOutcome>((resolve) => { resolveSave1 = resolve; }),
        )
        .mockResolvedValueOnce(
          makeRealOutcome(CARD_BASIC_LIB.id, 'easy', 7, REVIEW_EPOCH + 7 * DAY_MS),
        );

      await act(async () => {
        root!.render(<FlashcardsView />);
      });

      // Chấm thẻ 1 bằng phím tắt '3' (focus đang ở nút lật -> .fsrs-row).
      const reveal1 = container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!;
      reveal1.focus();
      await act(async () => {
        reveal1.click();
      });
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
      });
      // Đang lưu -> chỉ đúng 1 role="status" báo "Đang lưu".
      const savingStatuses = Array.from(container!.querySelectorAll('[role="status"]')).filter((el) =>
        /Đang lưu|Đã lưu/.test(el.textContent ?? ''),
      );
      expect(savingStatuses).toHaveLength(1);
      expect(savingStatuses[0].getAttribute('data-testid')).toBe('flashcard-review-status');

      await act(async () => {
        resolveSave1(makeRealOutcome(CARD_CLOZE_QBANK.id, 'good', 4, REVIEW_EPOCH + 4 * DAY_MS));
        await Promise.resolve();
      });
      const savedStatuses = Array.from(container!.querySelectorAll('[role="status"]')).filter((el) =>
        /Đang lưu|Đã lưu/.test(el.textContent ?? ''),
      );
      expect(savedStatuses).toHaveLength(1);
      // Focus chuyển tới nút lật của thẻ kế.
      const reveal2 = container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!;
      expect(document.activeElement).toBe(reveal2);

      // Chấm thẻ cuối bằng phím Enter/Space trên nút chấm -> focus chuyển tới tiêu đề tổng kết.
      await act(async () => {
        reveal2.click();
      });
      const easyBtn = container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn')[3];
      easyBtn.focus();
      await act(async () => {
        easyBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        easyBtn.click();
      });
      const summaryHeading = container!.querySelector<HTMLElement>('[data-testid="summary-heading"]')!;
      expect(document.activeElement).toBe(summaryHeading);

      // Chấm bằng chuột cũng tới nút lật của thẻ kế khi tiêu điểm đã rơi về body (#293).
      mockedApi.flashcardGetDueQueue.mockResolvedValueOnce([
        makeReviewItem(CARD_CLOZE_QBANK),
        makeReviewItem(CARD_BASIC_LIB),
      ]);
      mockedApi.flashcardReviewCard
        .mockResolvedValueOnce(makeRealOutcome(CARD_CLOZE_QBANK.id, 'good', 3, REVIEW_EPOCH + 3 * DAY_MS))
        .mockResolvedValueOnce(makeRealOutcome(CARD_BASIC_LIB.id, 'good', 3, REVIEW_EPOCH + 3 * DAY_MS));
      await act(async () => {
        root!.render(<FlashcardsView key="no-focus-steal" />);
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!.click();
      });
      const rateBtnMouse = container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn')[2];
      await act(async () => {
        dispatchPointer(rateBtnMouse, 'pointerdown', { clientX: 50, clientY: 50 });
        rateBtnMouse.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
      });
      const nextRevealMouse = container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!;
      expect(document.activeElement).toBe(nextRevealMouse);

      // Khi người dùng đang focus ở nút khác ngoài vùng ôn (ví dụ Tạo thẻ mới), phím chấm không cướp focus.
      await act(async () => {
        nextRevealMouse.click();
      });
      const createCardBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Tạo thẻ mới'),
      )!;
      createCardBtn.focus();
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
      });
      expect(document.activeElement).toBe(createCardBtn);
    });

    it('cấu hình tải lô #249 đặt BULK_DUE_QUEUE_TEST_TIMEOUT_MS trong 10–20 giây và makeBulkDueBatch sinh đủ ID phân biệt', () => {
      // Timeout riêng cho từng ca tải lô >100 thẻ nằm trong [10_000, 20_000] ms (> 5_000 ms mặc định).
      expect(Number.isInteger(BULK_DUE_QUEUE_TEST_TIMEOUT_MS)).toBe(true);
      expect(BULK_DUE_QUEUE_TEST_TIMEOUT_MS).toBeGreaterThanOrEqual(10_000);
      expect(BULK_DUE_QUEUE_TEST_TIMEOUT_MS).toBeLessThanOrEqual(20_000);

      // Lô 1 (100 thẻ) + lô 2 (2 thẻ) phải sinh đủ 102 ID thẻ và SRS phân biệt để không làm sai reviewedCardIds.
      const batch1 = makeBulkDueBatch(0, 100);
      const batch2 = makeBulkDueBatch(100, 2);
      const deckBatch = makeBulkDueBatch(200, 100);
      expect(batch1).toHaveLength(100);
      expect(batch2).toHaveLength(2);
      expect(deckBatch).toHaveLength(100);

      const batch1Ids = batch1.map((item) => item.card.id);
      const batch2Ids = batch2.map((item) => item.card.id);
      const all102Ids = [...batch1Ids, ...batch2Ids];
      expect(new Set(batch1Ids).size).toBe(100);
      expect(new Set(batch2Ids).size).toBe(2);
      expect(new Set(all102Ids).size).toBe(102);
      expect(new Set([...batch1, ...batch2].map((item) => item.srs.cardId)).size).toBe(102);

      // Biên bắt đầu/kết thúc từng lô và tính tách biệt giữa lô tổng với lô theo bộ thẻ.
      expect(batch1[0].card.id).toBe('fc-bulk-1');
      expect(batch1[99].card.id).toBe('fc-bulk-100');
      expect(batch2[0].card.id).toBe('fc-bulk-101');
      expect(batch2[1].card.id).toBe('fc-bulk-102');
      expect(deckBatch[0].card.id).toBe('fc-bulk-201');
      expect(deckBatch[99].card.id).toBe('fc-bulk-300');
      expect(new Set([...all102Ids, ...deckBatch.map((item) => item.card.id)]).size).toBe(202);

      // Kiểm tra thuộc tính bộ thẻ và trường hợp biên count = 0 hoặc âm.
      for (const item of [...batch1, ...batch2]) {
        expect(item.card.deckId).toBe(DEFAULT_DECK.id);
        expect(item.card.deckName).toBe(DEFAULT_DECK.name);
        expect(item.srs.flashcardId).toBe(item.card.id);
      }
      expect(makeBulkDueBatch(0, 0)).toEqual([]);
      expect(makeBulkDueBatch(50, -3)).toEqual([]);
    });

    const getBulkReviewProgress = (): string | null | undefined =>
      container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent;

    const revealAndRateGood = async (): Promise<void> => {
      const revealBtn = container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!;
      act(() => {
        revealBtn.click();
      });
      const rateBtn = container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn')[2];
      await act(async () => {
        rateBtn.click();
      });
    };

    it(
      'PR #249 · 4A: trên 100 thẻ đến hạn (tất cả bộ thẻ, tổng 102) không báo Đã ôn xong sớm và tải lô 2 cùng phiên',
      async () => {
        setViewportDesktop(true);
        const batch1 = makeBulkDueBatch(0, 100);
        const batch2 = makeBulkDueBatch(100, 2);
        let reviewedBulk = 0;
        let resolveBatch2!: (items: FlashcardReviewItem[]) => void;
        mockedApi.srsGetQueueCounts.mockImplementation(async () => ({
          ...makeQueueCounts(),
          flashcardDueCount: Math.max(0, 102 - reviewedBulk),
          flashcardTotalCount: 102,
        }));
        mockedApi.flashcardGetDueQueue
          .mockResolvedValueOnce(batch1)
          .mockImplementationOnce(
            () => new Promise<FlashcardReviewItem[]>((resolve) => { resolveBatch2 = resolve; }),
          );
        mockedApi.flashcardReviewCard.mockImplementation(async (id) => {
          reviewedBulk += 1;
          return makeRealOutcome(id, 'good', 3, REVIEW_EPOCH + 3 * DAY_MS);
        });

        await act(async () => {
          root!.render(<FlashcardsView />);
        });
        expect(getBulkReviewProgress()).toBe('Thẻ 1/102');

        // Chấm hết 100 thẻ của lô đầu tiên.
        for (let i = 0; i < 100; i += 1) {
          if (i === 11) {
            expect(getBulkReviewProgress()).toBe('Thẻ 12/102');
          }
          await revealAndRateGood();
        }

        // Chưa được báo "Đã ôn xong" khi đang tải lô tiếp theo!
        expect(container!.querySelector('[data-testid="flashcard-session-summary"]')).toBeNull();
        expect(container!.textContent).not.toContain('Đã ôn xong');
        expect(mockedApi.flashcardGetDueQueue).toHaveBeenCalledTimes(2);
        expect(mockedApi.flashcardGetDueQueue).toHaveBeenNthCalledWith(1, null, 100);
        expect(mockedApi.flashcardGetDueQueue).toHaveBeenNthCalledWith(2, null, 100);

        // Lô 2 về (2 thẻ) -> tiếp tục trong cùng phiên: Thẻ 101/102 -> 102/102 -> Tổng kết 102 thẻ.
        await act(async () => {
          resolveBatch2(batch2);
          await Promise.resolve();
        });
        expect(getBulkReviewProgress()).toBe('Thẻ 101/102');
        for (let i = 0; i < 2; i += 1) {
          await revealAndRateGood();
        }
        const summary = container!.querySelector<HTMLElement>('[data-testid="flashcard-session-summary"]')!;
        expect(summary).not.toBeNull();
        expect(summary.querySelector('[data-testid="summary-reviewed-count"]')?.textContent).toBe('102');
        const reviewedIds = mockedApi.flashcardReviewCard.mock.calls.map(([id]) => id);
        expect(reviewedIds).toHaveLength(102);
        expect(new Set(reviewedIds).size).toBe(102);
      },
      BULK_DUE_QUEUE_TEST_TIMEOUT_MS,
    );

    it(
      'PR #249 · 4B: bộ thẻ cụ thể có lô 100 thẻ đến hạn hiện Thẻ 1/100+ và sau 11 lượt chấm hiện Thẻ 12/100+',
      async () => {
        setViewportDesktop(true);
        mockedApi.flashcardGetDueQueue.mockImplementation(async (deckId) =>
          deckId === DEFAULT_DECK.id ? makeBulkDueBatch(200, 100) : [],
        );
        mockedApi.flashcardReviewCard.mockImplementation(async (id) =>
          makeRealOutcome(id, 'good', 3, REVIEW_EPOCH + 3 * DAY_MS),
        );

        await act(async () => {
          root!.render(<FlashcardsView />);
        });
        const defaultDeckBtn = Array.from(
          container!.querySelectorAll<HTMLButtonElement>('.flashcards-decks button'),
        ).find((b) => b.textContent?.includes(DEFAULT_DECK.name))!;
        await act(async () => {
          defaultDeckBtn.click();
        });
        expect(mockedApi.flashcardGetDueQueue).toHaveBeenLastCalledWith(DEFAULT_DECK.id, 100);
        expect(getBulkReviewProgress()).toBe('Thẻ 1/100+');

        for (let i = 0; i < 11; i += 1) {
          await revealAndRateGood();
        }
        expect(getBulkReviewProgress()).toBe('Thẻ 12/100+');
      },
      BULK_DUE_QUEUE_TEST_TIMEOUT_MS,
    );

    it('PR #249 · 5: Số thẻ đã ôn đếm thẻ khác nhau còn phân bố đếm mọi lượt chấm (thẻ chấm Lại rồi ôn lại)', async () => {
      setViewportDesktop(true);
      const due10m = REVIEW_EPOCH + 10 * 60_000;
      const due4d = REVIEW_EPOCH + 4 * DAY_MS;
      const due7d = REVIEW_EPOCH + 7 * DAY_MS;
      mockedApi.flashcardGetDueQueue
        .mockResolvedValueOnce([
          makeReviewItem(CARD_CLOZE_QBANK),
          makeReviewItem(CARD_BASIC_LIB),
        ])
        // Tải lại sau khi chấm Lại: thẻ 1 quay lại cùng thẻ 2.
        .mockResolvedValueOnce([
          makeReviewItem(CARD_CLOZE_QBANK),
          makeReviewItem(CARD_BASIC_LIB),
        ]);
      mockedApi.flashcardReviewCard
        .mockResolvedValueOnce(makeRealOutcome(CARD_CLOZE_QBANK.id, 'again', 0, due10m))
        .mockResolvedValueOnce(makeRealOutcome(CARD_CLOZE_QBANK.id, 'good', 4, due4d))
        .mockResolvedValueOnce(makeRealOutcome(CARD_BASIC_LIB.id, 'easy', 7, due7d));

      await act(async () => {
        root!.render(<FlashcardsView />);
      });

      const revealAndRate = async (ratingIndex: number) => {
        await act(async () => {
          container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"]')!.click();
        });
        await act(async () => {
          container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn')[ratingIndex].click();
        });
      };

      // Lượt 1: thẻ 1 chấm Lại (+10 phút).
      await revealAndRate(0);
      // Tải lại hàng đợi sau khi lưu xong -> thẻ 1 quay lại.
      const allDecksChip = container!.querySelector<HTMLButtonElement>('.flashcards-decks button:first-child')!;
      await act(async () => {
        allDecksChip.click();
      });
      // Lượt 2: thẻ 1 chấm Tốt (+4 ngày); Lượt 3: thẻ 2 chấm Dễ (+7 ngày).
      await revealAndRate(2);
      await revealAndRate(3);

      const summary = container!.querySelector<HTMLElement>('[data-testid="flashcard-session-summary"]')!;
      expect(summary).not.toBeNull();
      // 2 thẻ khác nhau, 3 lượt chấm (Lại 1, Tốt 1, Dễ 1), đến hạn kế tiếp cập nhật thành 4 ngày (không giữ 10 phút cũ).
      expect(summary.querySelector('[data-testid="summary-reviewed-count"]')?.textContent).toBe('2');
      expect(summary.querySelector('[data-testid="summary-rating-distribution"]')?.textContent).toBe(
        'Lại 1 · Khó 0 · Tốt 1 · Dễ 1',
      );
      expect(summary.querySelector('[data-testid="summary-next-due"]')?.textContent).toContain('Sau 4 ngày');
      expect(summary.querySelector('[data-testid="summary-next-due"]')?.textContent).not.toContain('10 phút');
    });

    describe('#260 · dọn mốc tải và cờ đang tải', () => {
      // Lô đủ 100 mục cùng một thẻ: chấm một lần là hết lô, khỏi lặp 100 lượt.
      const fullBatch = (card: FlashcardRecord) => Array.from({ length: 100 }, () => makeReviewItem(card));
      const button = (text: string) => Array.from(container!.querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent?.includes(text))!;
      const click = (el: HTMLElement) => act(async () => el.click());
      const rateGood = async () => {
        await click(container!.querySelector<HTMLElement>('[data-testid="flashcard-reveal-btn"]')!);
        await click(container!.querySelectorAll<HTMLElement>('.fsrs-row .rate-btn')[2]);
      };

      it('lô toàn thẻ vừa chấm bị lọc hết thì dừng, không quay vòng tải', async () => {
        let save!: (outcome: SrsReviewOutcome) => void;
        let queue!: (items: FlashcardReviewItem[]) => void;
        mockedApi.flashcardGetDueQueue
          .mockResolvedValueOnce([makeReviewItem(CARD_CLOZE_QBANK)])
          .mockImplementationOnce(() => new Promise((resolve) => { queue = resolve; }));
        mockedApi.flashcardReviewCard.mockImplementationOnce(() => new Promise((resolve) => { save = resolve; }));
        await act(async () => root!.render(<FlashcardsView />));
        await rateGood();
        await click(button(DEFAULT_DECK.name));
        await act(async () => save(makeRealOutcome(CARD_CLOZE_QBANK.id, 'good', 3, REVIEW_EPOCH + 3 * DAY_MS)));
        await act(async () => queue(fullBatch(CARD_CLOZE_QBANK)));
        expect(container!.querySelector('[data-testid="flashcard-session-summary"]')).not.toBeNull();
        expect(container!.querySelector('[data-testid="flashcards-loading-more-due"]')).toBeNull();
        expect(button('Ôn tập').textContent).toBe('Ôn tập (0)');
        expect(mockedApi.flashcardGetDueQueue).toHaveBeenCalledTimes(2);
      });

      it('lỗi tải lô tiếp: báo lỗi, không tự lặp, bấm thử lại thì ôn tiếp cùng phiên', async () => {
        mockedApi.flashcardGetDueQueue
          .mockResolvedValueOnce(fullBatch(CARD_CLOZE_QBANK))
          .mockRejectedValueOnce(new Error('database error: sqlite error: database is locked'))
          .mockResolvedValueOnce([makeReviewItem(CARD_BASIC_LIB)]);
        await act(async () => root!.render(<FlashcardsView />));
        await rateGood();
        expect(container!.querySelector('[data-testid="flashcard-next-batch-error"]')).not.toBeNull();
        expect(container!.querySelector('[role="alert"]')?.textContent).toBe('Kho dữ liệu đang bận. Hãy thử lại sau giây lát.');
        expect(container!.textContent).not.toContain('Đã ôn xong');
        expect(mockedApi.flashcardGetDueQueue).toHaveBeenCalledTimes(2);
        await click(button('Thử tải tiếp'));
        expect(container!.querySelector('[role="alert"]')).toBeNull();
        expect(container!.querySelector('.cloze-card')?.getAttribute('data-card-id')).toBe(CARD_BASIC_LIB.id);
        expect(container!.querySelector('[data-testid="flashcard-review-progress"]')?.textContent).toBe('Thẻ 2/2');
      });

      it('lượt tải khác đè lên lô tiếp rồi lỗi: cờ đang tải vẫn hạ và phiên ôn tải lại được', async () => {
        const many = Array.from({ length: 201 }, (_, i) => ({ ...CARD_BASIC_LIB, id: `fc-${i}` }));
        mockedApi.flashcardListCards.mockResolvedValueOnce(many).mockRejectedValueOnce(new Error('database error: sqlite error: database is locked'));
        mockedApi.flashcardGetDueQueue
          .mockResolvedValueOnce(fullBatch(CARD_CLOZE_QBANK))
          .mockImplementationOnce(() => new Promise(() => {}))
          .mockResolvedValue([makeReviewItem(CARD_BASIC_LIB)]);
        await act(async () => root!.render(<FlashcardsView />));
        await rateGood();
        expect(mockedApi.flashcardGetDueQueue).toHaveBeenCalledTimes(2);
        await click(button('Quản lý thẻ'));
        await click(button('Tải thêm thẻ'));
        expect(container!.querySelector('[role="alert"]')?.textContent).toBe('Kho dữ liệu đang bận. Hãy thử lại sau giây lát.');
        expect(button('Tải thêm thẻ').disabled).toBe(false);
        await click(button('Ôn tập'));
        expect(container!.querySelector('.cloze-card')?.getAttribute('data-card-id')).toBe(CARD_BASIC_LIB.id);
      });

      it('huy hiệu đến hạn theo cờ còn thẻ: tổng thật khi biết, dấu + khi chỉ biết một lô', async () => {
        let due = 102;
        mockedApi.srsGetQueueCounts.mockImplementation(async () => ({ ...makeQueueCounts(), flashcardDueCount: due }));
        mockedApi.flashcardGetDueQueue.mockResolvedValue(
          Array.from({ length: 100 }, (_, i) => makeReviewItem({ ...CARD_BASIC_LIB, id: `fc-${i}` })),
        );
        await act(async () => root!.render(<FlashcardsView />));
        expect(button('Ôn tập').textContent).toBe('Ôn tập (102)');
        due = 101;
        await rateGood();
        expect(button('Ôn tập').textContent).toBe('Ôn tập (101)');
        await click(button(DEFAULT_DECK.name));
        expect(button('Ôn tập').textContent).toBe('Ôn tập (100+)');
      });
    });

    describe('#293 · tiêu điểm sau khi chấm và nhịp đổi thẻ trên Android', () => {
      const ONE = CARD_CLOZE_QBANK, TWO = CARD_BASIC_LIB;
      const png = 'data:image/png;base64,YWJj';
      beforeEach(() => { vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() }); });
      const reveal = () => container!.querySelector<HTMLButtonElement>('[data-testid="flashcard-reveal-btn"], .swipe-reveal-btn');
      const rates = () => container!.querySelectorAll<HTMLButtonElement>('.fsrs-row .rate-btn, .mobile-rate-btn');
      const shownCard = () => container!.querySelector('[data-card-id]')?.getAttribute('data-card-id');
      const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
      // Chạm, chuột và TalkBack đều có pointerdown trước click; bàn phím thì không.
      const tap = (el: HTMLElement, detail: number) => act(async () => {
        dispatchPointer(el, 'pointerdown', { clientX: 5, clientY: 5 });
        el.focus();
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
      });
      const open = async (width: number, second: FlashcardRecord = TWO) => {
        setViewportWidth(width);
        mockedApi.flashcardGetDueQueue.mockResolvedValueOnce([makeReviewItem(ONE), makeReviewItem(second)]);
        mockedApi.flashcardReviewCard
          .mockResolvedValueOnce(makeRealOutcome(ONE.id, 'good', 3, REVIEW_EPOCH + 3 * DAY_MS))
          .mockResolvedValueOnce(makeRealOutcome(second.id, 'good', 3, REVIEW_EPOCH + 3 * DAY_MS));
        await act(async () => root!.render(<FlashcardsView />));
      };
      afterEach(async () => {
        await act(async () => root!.render(null));
        vi.useRealTimers();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
      });

      it.each([[1280, 1], [1280, 0], [640, 0]])('rộng %i, click detail=%i: tới thẻ kế rồi tới tổng kết', async (width, detail) => {
        await open(width);
        await tap(reveal()!, detail);
        await tap(rates()[2], detail);
        expect(shownCard()).toBe(TWO.id);
        expect(document.activeElement).toBe(reveal());
        await tap(reveal()!, detail);
        await tap(rates()[2], detail);
        expect(document.activeElement).toBe(container!.querySelector('[data-testid="summary-heading"]'));
      });

      it('màn vuốt trên điện thoại: chấm bằng nút cũng tới thẻ kế rồi tới tổng kết', async () => {
        vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux armv8l');
        await open(390);
        await tap(reveal()!, 0);
        await tap(rates()[2], 0);
        expect(container!.querySelector('.swipe-arena')).toBeTruthy();
        expect(document.activeElement).toBe(reveal());
        await tap(reveal()!, 0);
        await tap(rates()[2], 0);
        expect(document.activeElement).toBe(container!.querySelector('[data-testid="summary-heading"]'));
      });

      it('thẻ kế là thẻ ảnh đang tải: tiêu điểm tới câu hỏi của thẻ đó', async () => {
        let load!: () => void;
        vi.mocked(invoke).mockReturnValueOnce(new Promise((resolve) => { load = () => resolve({ png }); }));
        await open(1280, { ...TWO, sourceRef: { occlusion: {} } });
        await tap(reveal()!, 1);
        const seen: EventTarget[] = [];
        const note = (e: FocusEvent) => seen.push(e.target!);
        await act(async () => rates()[2].focus());
        container!.addEventListener('focusin', note);
        await tap(rates()[2], 1);
        const question = container!.querySelector('.oc-review h2');
        expect(document.activeElement).toBe(question);
        // Ảnh tải xong không dời tiêu điểm lần hai.
        await act(async () => load());
        await act(async () => { container!.querySelector('.oc-review img')!.dispatchEvent(new Event('load')); });
        container!.removeEventListener('focusin', note);
        expect(seen).toEqual([question]);
        expect(document.activeElement).toBe(question);
        await act(async () => root!.render(null));
      });

      it.each([['máy tính', 1280], ['điện thoại', 390], ['thẻ ảnh', 390]] as const)(
        '%s: nút vừa chấm giữ tiêu điểm khi đang lưu, bấm dồn vẫn ghi một lần',
        async (kind, width) => {
          if (width === 390) vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux armv8l');
          let save!: (o: SrsReviewOutcome) => void;
          setViewportWidth(width);
          const first = kind === 'thẻ ảnh' ? { ...ONE, sourceRef: { occlusion: {} } } : ONE;
          mockedApi.flashcardGetDueQueue.mockResolvedValueOnce([makeReviewItem(first), makeReviewItem(TWO)]);
          mockedApi.flashcardReviewCard.mockImplementationOnce(() => new Promise((resolve) => { save = resolve; }));
          const loaded = () => act(async () => { container!.querySelector('.oc-review img')!.dispatchEvent(new Event('load')); });
          const all = () => container!.querySelectorAll<HTMLButtonElement>('.rate-btn, .mobile-rate-btn');
          if (kind === 'thẻ ảnh') vi.mocked(invoke).mockResolvedValueOnce({ png }).mockResolvedValueOnce({ png, answer: 'Đáp án' });
          await act(async () => root!.render(<FlashcardsView />));
          if (kind === 'thẻ ảnh') await loaded();
          await tap(reveal() ?? container!.querySelector<HTMLButtonElement>('.oc-dock > .ash-btn[data-variant="primary"]')!, 0);
          if (kind === 'thẻ ảnh') await loaded();

          const good = all()[2];
          const press = (el: HTMLElement) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 0 }));
          good.focus();
          // Hai lần bấm trước khi React kịp vẽ lại.
          await act(async () => { press(good); press(good); });
          expect([...all()].map((b) => b.disabled)).toEqual([true, true, false, true]);
          expect(document.activeElement).toBe(good);
          // Giữ Enter phát click liên tiếp; phím 1-4 cũng không ghi thêm.
          for (let i = 0; i < 5; i += 1) await act(async () => press(good));
          for (const key of ['1', '2', '3', '4']) {
            await act(async () => { good.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
          }
          await act(async () => {
            save(makeRealOutcome(ONE.id, 'good', 3, REVIEW_EPOCH + 3 * DAY_MS));
            // Đã lưu xong nhưng màn chưa vẽ lại: bấm thêm không ghi thẻ cũ lần hai.
            for (let i = 0; i < 20; i += 1) { await Promise.resolve(); if (good.isConnected) press(good); }
          });
          expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(1);
          expect(shownCard()).toBe(TWO.id);
          expect(document.activeElement).toBe(reveal());
        },
      );

      it('người dùng đã sang ô khác trong lúc lưu thì không bị kéo về', async () => {
        let save!: (o: SrsReviewOutcome) => void;
        setViewportWidth(1280);
        mockedApi.flashcardGetDueQueue.mockResolvedValueOnce([makeReviewItem(ONE), makeReviewItem(TWO)]);
        mockedApi.flashcardReviewCard.mockImplementationOnce(() => new Promise((resolve) => { save = resolve; }));
        await act(async () => root!.render(<FlashcardsView />));
        await tap(reveal()!, 1);
        await tap(rates()[2], 1);
        const other = Array.from(container!.querySelectorAll('button')).find((b) => b.textContent?.includes('Tạo thẻ mới'))!;
        other.focus();
        await act(async () => save(makeRealOutcome(ONE.id, 'good', 3, REVIEW_EPOCH + 3 * DAY_MS)));
        expect(shownCard()).toBe(TWO.id);
        expect(document.activeElement).toBe(other);
      });

      it.each([390, 800])('Android rộng %i: lật và chấm đều đợi đủ 100 ms, bấm đúp chỉ ghi một lần', async (width) => {
        vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux armv8l');
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
        await open(width);
        vi.useFakeTimers();
        await tap(reveal()!, 0);
        await wait(99);
        expect(rates()).toHaveLength(0);
        await wait(1);
        expect(rates()).toHaveLength(4);
        const good = rates()[2];
        await tap(good, 0);
        await wait(50);
        await tap(good, 0);
        await wait(49);
        expect(shownCard()).toBe(ONE.id);
        await wait(1);
        expect(shownCard()).toBe(TWO.id);
        expect(document.activeElement).toBe(reveal());
        expect(mockedApi.flashcardReviewCard).toHaveBeenCalledTimes(1);
      });

      it('Android: rời sang Kho thẻ trong lúc chờ lật thì quay lại vẫn thấy mặt hỏi', async () => {
        vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
        vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Linux armv8l');
        await open(390);
        vi.useFakeTimers();
        const go = (name: RegExp) => act(async () => {
          Array.from(container!.querySelectorAll('button')).find((b) => name.test(b.textContent ?? ''))!.click();
        });
        await tap(reveal()!, 0);
        await go(/^(Về kho thẻ|Quản lý thẻ)/);
        expect(reveal()).toBeNull();
        await wait(500);
        await go(/^Ôn tập/);
        await wait(500);
        expect(reveal()).toBeTruthy();
        expect(rates()).toHaveLength(0);
      });
    });

    describe('FlashcardEditorModal · lưu thẻ chậm (#129)', () => {
      const clozeField = () => container!.querySelector<HTMLTextAreaElement>('textarea[aria-label="Nội dung Cloze"]');
      const noteField = () => container!.querySelector<HTMLInputElement>('input[aria-label="Ghi chú bổ sung"]');
      const saveBtn = () => Array.from(container!.querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.textContent?.includes('Lưu thẻ') || b.textContent?.includes('Đang lưu'))!;

      it('#211: không nhập ảnh đã chọn ở kho cũ', async () => {
        mockedApi.flashcardImportImagePath.mockResolvedValue(makeMediaBlob(SHA_PICKER, 4096));
        mockedApi.flashcardPickImageFile.mockImplementationOnce(async () => {
          invalidateStoreGeneration();
          return 'image.png';
        });
        await act(async () => root!.render(
          <FlashcardEditorModal isOpen decks={[DEFAULT_DECK]} platform="windows" onClose={vi.fn()} onSaved={vi.fn()} />,
        ));
        await act(async () => Array.from(container!.querySelectorAll('button'))
          .find(b => b.textContent?.includes('Chọn ảnh từ máy'))!.click());
        expect(mockedApi.flashcardImportImagePath).not.toHaveBeenCalled();
        expect(container!.textContent).toContain('Kho dữ liệu đã thay đổi');
      });

      it('#211: cổng từ chối lưu thẻ vẫn giữ phần vừa gõ thêm', async () => {
        mockedApi.flashcardCreateCard.mockReturnValue(new Promise(() => {}));
        const close = vi.fn();
        await act(async () => root!.render(
          <FlashcardEditorModal isOpen decks={[DEFAULT_DECK]} onClose={close} onSaved={vi.fn()} />,
        ));
        await act(async () => setInputValue(clozeField()!, 'Thẻ {{c1::mới}}'));
        const guard = await beginStoreRestore();
        await act(async () => saveBtn().click());
        await act(async () => setInputValue(clozeField()!, 'Thẻ {{c1::mới}} sửa tiếp'));
        await act(async () => { guard.commit(); });
        expect(mockedApi.flashcardCreateCard).not.toHaveBeenCalled();
        expect(close).not.toHaveBeenCalled();
        expect(clozeField()?.value).toBe('Thẻ {{c1::mới}} sửa tiếp');
        expect(container!.textContent).toContain('Kho dữ liệu đã thay đổi');
      });

      it('#129: Hủy sau khi tạo thẻ cơ bản không hỏi nếu đã hủy ghép chữ mà chưa gõ thêm', async () => {
        const close = vi.fn();
        await act(async () => root!.render(
          <FlashcardEditorModal isOpen decks={[DEFAULT_DECK]} onClose={close} onSaved={vi.fn()} />,
        ));
        const click = (label: string) => act(async () => {
          Array.from(container!.querySelectorAll('button')).find(b => b.textContent === label)!.click();
        });
        await click('Thẻ cơ bản');
        const saved = { ...CARD_BASIC_LIB, deckId: DEFAULT_DECK.id, extraNote: null };
        const [front, back] = container!.querySelectorAll('textarea');
        await act(async () => { setInputValue(front, saved.front); setInputValue(back, saved.back); });
        let finish!: () => void;
        mockedApi.flashcardCreateCard.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(saved); }));
        await act(async () => saveBtn().click());
        await act(async () => {
          front.focus();
          front.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        });
        await act(async () => finish());
        expect(close).not.toHaveBeenCalled();
        await act(async () => { front.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); });
        await click('Hủy');
        expect(close).toHaveBeenCalledOnce();
        expect(document.querySelector('.ash-confirm[open]')).toBeNull();
      });

      it('#129: tạo thẻ xong giữa compositionstart và input giữ nguyên ô đang ghép', async () => {
        const close = vi.fn();
        await act(async () => root!.render(
          <FlashcardEditorModal isOpen decks={[DEFAULT_DECK]} onClose={close} onSaved={vi.fn()} />,
        ));
        await act(async () => setInputValue(clozeField()!, 'Thẻ {{c1::mới}}'));
        let finish!: () => void;
        mockedApi.flashcardCreateCard.mockReturnValueOnce(new Promise(resolve => { finish = () => resolve(CARD_CLOZE_QBANK); }));
        await act(async () => saveBtn().click());
        const field = noteField()!;
        await act(async () => {
          field.focus();
          field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        });
        await act(async () => finish());
        expect(close).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(field);
        await act(async () => { setInputValue(field, 'Chữ mới'); field.blur(); });
        mockedApi.flashcardUpdateCard.mockResolvedValueOnce(CARD_CLOZE_QBANK);
        await act(async () => saveBtn().click());
        expect(mockedApi.flashcardUpdateCard).toHaveBeenCalledWith(CARD_CLOZE_QBANK.id, expect.objectContaining({ extraNote: 'Chữ mới' }));
        expect(close).toHaveBeenCalledOnce();
      });

      it('gõ tiếp khi đang tạo thẻ giữ mở khung và lưu lần hai sửa đúng thẻ vừa tạo, không tạo trùng', async () => {
        const onClose = vi.fn();
        const onSaved = vi.fn();
        await act(async () => {
          root!.render(
            <FlashcardEditorModal
              isOpen={true}
              decks={[DEFAULT_DECK, CUSTOM_DECK]}
              initialDeckId={DEFAULT_DECK.id}
              onClose={onClose}
              onSaved={onSaved}
            />,
          );
        });

        await act(async () => setInputValue(clozeField()!, 'Khởi mê bằng {{c1::Propofol}}'));

        let resolveCreate!: (card: FlashcardRecord) => void;
        mockedApi.flashcardCreateCard.mockReturnValueOnce(
          new Promise<FlashcardRecord>((resolve) => { resolveCreate = resolve; }),
        );
        await act(async () => saveBtn().click());
        expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(1);
        expect(saveBtn().disabled).toBe(true);

        // Gõ tiếp trong lúc đang chờ tạo thẻ
        await act(async () => {
          setInputValue(clozeField()!, 'Khởi mê bằng {{c1::Propofol}} liều 2 mg/kg');
          setInputValue(noteField()!, 'Chú ý tụt huyết áp');
        });

        const created: FlashcardRecord = {
          ...CARD_CLOZE_QBANK,
          id: 'fc-created-late-1',
          deckId: DEFAULT_DECK.id,
          clozeTemplate: 'Khởi mê bằng {{c1::Propofol}}',
          extraNote: null,
        };
        await act(async () => resolveCreate(created));

        expect(onSaved).toHaveBeenCalledWith(created, false);
        expect(onClose).not.toHaveBeenCalled();
        expect(clozeField()?.value).toBe('Khởi mê bằng {{c1::Propofol}} liều 2 mg/kg');
        expect(noteField()?.value).toBe('Chú ý tụt huyết áp');
        expect(saveBtn().disabled).toBe(false);

        // Lưu lần hai phải gọi flashcardUpdateCard trên đúng fc-created-late-1 và đóng khung
        const updated: FlashcardRecord = {
          ...created,
          clozeTemplate: 'Khởi mê bằng {{c1::Propofol}} liều 2 mg/kg',
          extraNote: 'Chú ý tụt huyết áp',
        };
        mockedApi.flashcardUpdateCard.mockResolvedValueOnce(updated);
        await act(async () => saveBtn().click());

        expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(1);
        expect(mockedApi.flashcardUpdateCard).toHaveBeenCalledExactlyOnceWith(
          'fc-created-late-1',
          expect.objectContaining({
            clozeTemplate: 'Khởi mê bằng {{c1::Propofol}} liều 2 mg/kg',
            extraNote: 'Chú ý tụt huyết áp',
          }),
        );
        expect(onSaved).toHaveBeenLastCalledWith(updated, true);
        expect(onClose).toHaveBeenCalledTimes(1);
      });

      it('gõ tiếp khi đang sửa thẻ giữ chữ, lưu bình thường vẫn đóng, lưu lỗi giữ chữ và báo lỗi', async () => {
        const onClose = vi.fn();
        const onSaved = vi.fn();
        await act(async () => {
          root!.render(
            <FlashcardEditorModal
              isOpen={true}
              decks={[DEFAULT_DECK, CUSTOM_DECK]}
              editingCard={CARD_CLOZE_QBANK}
              onClose={onClose}
              onSaved={onSaved}
            />,
          );
        });

        await act(async () => setInputValue(clozeField()!, 'Bản sửa {{c1::lần 1}}'));
        let resolveUpdate!: (card: FlashcardRecord) => void;
        mockedApi.flashcardUpdateCard.mockReturnValueOnce(
          new Promise<FlashcardRecord>((resolve) => { resolveUpdate = resolve; }),
        );
        await act(async () => saveBtn().click());

        await act(async () => setInputValue(clozeField()!, 'Bản sửa {{c1::lần 2}}'));
        await act(async () => resolveUpdate({ ...CARD_CLOZE_QBANK, clozeTemplate: 'Bản sửa {{c1::lần 1}}' }));

        expect(onClose).not.toHaveBeenCalled();
        expect(clozeField()?.value).toBe('Bản sửa {{c1::lần 2}}');
        expect(saveBtn().disabled).toBe(false);

        // Lưu lỗi -> giữ chữ và báo lỗi trong modal
        mockedApi.flashcardUpdateCard.mockRejectedValueOnce(new Error('Không lưu được thẻ'));
        await act(async () => saveBtn().click());
        expect(onClose).not.toHaveBeenCalled();
        expect(clozeField()?.value).toBe('Bản sửa {{c1::lần 2}}');
        expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Chưa lưu được thẻ. Hãy thử lại.');

        // Lưu lại bình thường không gõ thêm -> đóng modal
        mockedApi.flashcardUpdateCard.mockResolvedValueOnce({ ...CARD_CLOZE_QBANK, clozeTemplate: 'Bản sửa {{c1::lần 2}}' });
        await act(async () => saveBtn().click());
        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });
  });

  it('#504 · Thẻ ghi nhớ FSRS-5 10/10: token màu deck-teal, nhịp đọc serif, chồng thẻ co giãn, ash-paper-surface và vùng chạm --control-min', async () => {
    const readDecls = (cssText: string, selector: string, parentMedia?: string) => {
      const decls = new Map<string, string>();
      const sheet = parseCss(cssText);
      sheet.walkRules((rule) => {
        if (rule.selector.replace(/\s+/g, ' ').trim() !== selector) return;
        const parent = rule.parent;
        if (parentMedia === undefined) {
          if (parent?.type !== 'root') return;
        } else if (
          parent?.type !== 'atrule' ||
          parent.name !== 'media' ||
          parent.params.replace(/\s+/g, ' ').trim() !== parentMedia
        ) {
          return;
        }
        rule.walkDecls((decl) => {
          decls.set(decl.prop, decl.value.trim());
        });
      });
      return decls;
    };

    // 1. primitives.css khai báo token màu deck-teal cho sáng và tối.
    const primitivesCss = readSourceCss('src/styles/tokens/primitives.css');
    const primitiveDecls = readDecls(primitivesCss, ':where(:root), [data-theme]');
    expect(primitiveDecls.get('--deck-teal-dark')).toBe('#3FBAB1');
    expect(primitiveDecls.get('--deck-teal-light')).toBe('#14766C');

    // 2. clozeReview.css: 0 hex, 0 clamp() trong padding*/margin*, serif/sans, 52rem và responsive gọn.
    const clozeCss = readSourceCss('src/features/flashcards/clozeReview.css');
    const clozeSheet = parseCss(clozeCss);
    expect(readDecls(clozeCss, '.flashcards-page').get('--deck-teal')).toBe('var(--deck-teal-dark)');
    expect(readDecls(clozeCss, "[data-theme='light'] .flashcards-page").get('--deck-teal')).toBe('var(--deck-teal-light)');
    clozeSheet.walkDecls((decl) => {
      expect(decl.value, `không còn mã hex tại ${decl.prop}`).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      if (/^(?:padding|margin)(?:-|$)/.test(decl.prop)) {
        expect(decl.value, `không dùng clamp() tại ${decl.prop}`).not.toContain('clamp(');
      }
    });
    expect(readDecls(clozeCss, '.flashcards-header h1').get('font-family')).toBe('var(--font-serif)');
    expect(readDecls(clozeCss, '.flashcards-header h1').get('letter-spacing')).toBe('-0.015em');
    expect(readDecls(clozeCss, '.cloze-session').get('max-width')).toBe('52rem');
    expect(readDecls(clozeCss, '.cloze-session').get('padding-top')).toBe('var(--space-24)');
    expect(readDecls(clozeCss, '.cloze-session .cloze-card').get('padding')).toBe('var(--space-32)');
    expect(readDecls(clozeCss, '.cloze-session .cloze-card').get('padding-bottom')).toBe('var(--space-16)');
    expect(readDecls(clozeCss, '.cloze-session .cloze-content').get('margin-block')).toBe('var(--space-20)');
    expect(readDecls(clozeCss, '.cloze-content > :first-child').get('font-family')).toBe('var(--font-serif)');
    expect(readDecls(clozeCss, '.cloze-session .cloze-content > :first-child').get('line-height')).toBe('1.6');
    expect(readDecls(clozeCss, '.flashcards-page .cloze-blank').get('font-family')).toBe('var(--font-sans)');
    expect(readDecls(clozeCss, '.flashcards-page .cloze-blank').get('font-variant-numeric')).toBe('tabular-nums');
    expect(readDecls(clozeCss, '.fc-review-feedback').get('max-width')).toBe('52rem');
    expect(readDecls(clozeCss, '.fc-session-summary').get('max-width')).toBe('52rem');

    expect(readDecls(clozeCss, '.cloze-session', '(width < 768px)').get('padding-top')).toBe('var(--space-10)');
    const mobileCardDecls = readDecls(clozeCss, '.cloze-session .cloze-card', '(width < 768px)');
    expect(mobileCardDecls.get('padding')).toBe('var(--space-22)');
    expect(mobileCardDecls.get('padding-bottom')).toBe('var(--space-16)');
    expect(readDecls(clozeCss, '.cloze-session .cloze-content', '(width < 768px)').get('margin-block')).toBe('var(--space-12)');

    // 3. flashcards.css: chồng thẻ co giãn, không còn chiều cao cứng 376px/340px và nút chấm dùng --control-min.
    const flashcardsCss = readSourceCss('src/styles/components/flashcards.css');
    expect(flashcardsCss).not.toMatch(/height:\s*(?:376|340)px/);
    const arenaDecls = readDecls(flashcardsCss, '.swipe-arena');
    expect(arenaDecls.get('display')).toBe('flex');
    expect(arenaDecls.get('flex-direction')).toBe('column');
    expect(arenaDecls.get('min-height')).toBe('360px');
    expect(arenaDecls.get('padding-bottom')).toBe('var(--space-24)');
    const layer2Decls = readDecls(flashcardsCss, '.swipe-layer-2');
    expect(layer2Decls.get('inset-inline')).toBe('var(--space-8)');
    expect(layer2Decls.get('top')).toBe('var(--space-12)');
    expect(layer2Decls.get('bottom')).toBe('var(--space-12)');
    expect(layer2Decls.get('background')).toBe('var(--bg-raised)');
    expect(layer2Decls.get('border')).toBe('1px solid var(--border)');
    const layer3Decls = readDecls(flashcardsCss, '.swipe-layer-3');
    expect(layer3Decls.get('inset-inline')).toBe('var(--space-16)');
    expect(layer3Decls.get('top')).toBe('var(--space-24)');
    expect(layer3Decls.get('bottom')).toBe('0');
    expect(layer3Decls.get('background')).toBe('var(--bg-recessed)');
    expect(layer3Decls.get('border')).toBe('1px solid var(--border)');
    const frontDecls = readDecls(flashcardsCss, '.swipe-front-card');
    expect(frontDecls.get('flex')).toBe('1');
    expect(frontDecls.get('min-height')).toBe('320px');
    const mobileRateDecls = readDecls(flashcardsCss, '.mobile-rate-btn');
    expect(mobileRateDecls.get('min-height')).toBe('var(--control-min)');
    expect(mobileRateDecls.get('min-width')).toBe('var(--control-min)');

    // 4. mobile-review-layout.css & mobile-review.css dùng --control-min thay 48px và min-height: 0 cho thẻ trước.
    const mobileLayoutCss = readSourceCss('src/styles/components/mobile-review-layout.css');
    expect(readDecls(mobileLayoutCss, '.mobile-review .review-exit').get('min-height')).toBe('var(--control-min)');
    expect(readDecls(mobileLayoutCss, '.mobile-review .review-manage').get('min-height')).toBe('var(--control-min)');
    expect(readDecls(mobileLayoutCss, '.mobile-review .swipe-front-card button').get('min-height')).toBe('var(--control-min)');
    expect(mobileLayoutCss).not.toMatch(/min-height:\s*48px/);

    const mobileReviewCss = readSourceCss('src/styles/components/mobile-review.css');
    expect(readDecls(mobileReviewCss, '.mobile-review .review-exit button').get('min-height')).toBe('var(--control-min)');
    expect(readDecls(mobileReviewCss, '.mobile-review .swipe-front-card').get('height')).toBe('100%');
    expect(readDecls(mobileReviewCss, '.mobile-review .swipe-front-card').get('min-height')).toBe('0');
    expect(mobileReviewCss).not.toMatch(/min-height:\s*48px/);

    // 5. DOM: >= 3 thẻ gắn ash-paper-surface cho lá 2/3, giữ touchAction pan-y và .review-exit button giữ min-h-touch.
    const threeItems = [
      makeReviewItem(CARD_CLOZE_QBANK),
      makeReviewItem(CARD_BASIC_LIB),
      makeReviewItem({ ...CARD_BASIC_LIB, id: 'fc-basic-3' }),
    ];
    await act(async () => {
      root!.render(<SwipeableClozeStack items={threeItems} onRate={vi.fn()} />);
    });
    const layer2 = container!.querySelector<HTMLElement>('.swipe-layer-2');
    const layer3 = container!.querySelector<HTMLElement>('.swipe-layer-3');
    const frontCard = container!.querySelector<HTMLElement>('[data-testid="swipe-front-card"]');
    expect(layer2?.classList.contains('ash-paper-surface')).toBe(true);
    expect(layer3?.classList.contains('ash-paper-surface')).toBe(true);
    expect(frontCard?.style.touchAction).toBe('pan-y');

    setViewportDesktop(false);
    await act(async () => {
      root!.render(<FlashcardsView />);
    });
    const exitReviewBtn = container!.querySelector<HTMLButtonElement>('.review-exit button');
    expect(exitReviewBtn?.classList.contains('min-h-touch')).toBe(true);
  });
});
