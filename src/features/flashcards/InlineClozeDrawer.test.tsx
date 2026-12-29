import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    flashcardListDecks: vi.fn(),
    flashcardCreateCard: vi.fn(),
  },
}));

import { ashApi, type FlashcardDeckRecord, type FlashcardRecord } from '../../lib/tauriApi';
import {
  __resetStoreGenerationForTest,
  beginStoreRestore,
  invalidateStoreGeneration,
} from '../../lib/storeGeneration';
import { requestLeave } from '../../components/ConfirmDialog';
import { type InlineClozeDraft, InlineClozeDrawer } from './InlineClozeDrawer';

const mockedApi = vi.mocked(ashApi);

const DEFAULT_DECK: FlashcardDeckRecord = {
  id: 'deck-default',
  name: 'Bộ thẻ mặc định',
  description: null,
  colorToken: 'teal',
  sortOrder: 0,
  isDefault: true,
  cardCount: 0,
  createdMs: 1000,
  updatedMs: 1000,
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.resetAllMocks();

  mockedApi.flashcardListDecks.mockResolvedValue([DEFAULT_DECK]);
  mockedApi.flashcardCreateCard.mockResolvedValue({
    id: 'fc-1',
    deckId: 'deck-default',
    deckName: 'Bộ thẻ mặc định',
    cardType: 'cloze',
    front: 'Liều {{...}}',
    back: '',
    clozeTemplate: 'Liều {{c1::Dantrolene}}',
    extraNote: 'Ghi chú giữ nguyên',
    imageRefs: [],
    sourceKind: 'libraryHighlight',
    sourceRef: {},
    sourceQuestionId: null,
    sourceHighlightId: 'hl-1',
    bookId: 'book-1',
    bookTitle: 'Miller',
    pageIndex: 14,
    isSuspended: false,
    dueEpochMs: 1_750_000_000_000,
    createdMs: 1_750_000_000_000,
    updatedMs: 1_750_000_000_000,
  } satisfies FlashcardRecord);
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
});

describe('InlineClozeDrawer', () => {
  it('preserves_saved_confirmation_and_edits_when_parent_rerenders_with_fresh_inline_seed_literal', async () => {
    function ParentWithUnstableSeed({
      highlightId,
      quotedText,
    }: {
      highlightId: string;
      quotedText: string;
    }) {
      const [statusMessage, setStatusMessage] = useState('Chưa lưu');
      return (
        <div>
          <span data-testid="parent-status">{statusMessage}</span>
          <InlineClozeDrawer
            seed={{
              quotedText,
              extraNote: 'Ghi chú ban đầu',
              bookId: 'book-1',
              bookTitle: 'Miller',
              pageIndex: 14,
              highlightId,
              sourceKind: 'libraryHighlight',
            }}
            onClose={vi.fn()}
            onSaved={(card) => setStatusMessage(`Đã lưu ${card.id}`)}
          />
        </div>
      );
    }

    await act(async () => {
      root!.render(<ParentWithUnstableSeed highlightId="hl-1" quotedText="Liều Dantrolene" />);
    });

    const textarea = container!.querySelector('textarea') as HTMLTextAreaElement;
    const noteInput = container!.querySelector(
      'input[aria-label="Ghi chú bổ sung cho thẻ"]',
    ) as HTMLInputElement;

    const start = textarea.value.indexOf('Dantrolene');
    textarea.setSelectionRange(start, start + 'Dantrolene'.length);

    const wrapBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Bọc {{c1::...}}'),
    ) as HTMLButtonElement;
    await act(async () => {
      wrapBtn.click();
    });

    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      nativeInputValueSetter?.call(noteInput, 'Ghi chú giữ nguyên');
      noteInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const saveBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu vào FSRS'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });

    expect(container!.querySelector('[data-testid="parent-status"]')?.textContent).toBe('Đã lưu fc-1');
    expect(container!.textContent).toContain('Đã lưu ✓·Tạo thẻ khác');
    expect((container!.querySelector('textarea') as HTMLTextAreaElement).value).toBe(
      'Liều Dantrolene',
    );
    expect(
      (container!.querySelector('input[aria-label="Ghi chú bổ sung cho thẻ"]') as HTMLInputElement)
        .value,
    ).toBe('Ghi chú giữ nguyên');

    // Switching to a genuinely different seed content resets the drawer
    await act(async () => {
      root!.render(<ParentWithUnstableSeed highlightId="hl-2" quotedText="Propofol 2 mg/kg" />);
    });
    expect((container!.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Propofol 2 mg/kg');
    expect(container!.textContent).not.toContain('Đã lưu ✓');
  });

  it('supports_tap_to_cloze_tokens_source_presets_basic_card_toggle_and_ime_safety', async () => {
    const onSaved = vi.fn();
    mockedApi.flashcardCreateCard
      .mockResolvedValueOnce({
        id: 'fc-cloze-tap',
        deckId: 'deck-default',
        deckName: 'Bộ thẻ mặc định',
        cardType: 'cloze',
        front: 'Theo dõi {{...}} tăng sớm',
        back: '',
        clozeTemplate: 'Theo dõi {{c1::EtCO2}} tăng sớm',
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
        dueEpochMs: 1_750_000_000_000,
        createdMs: 1_750_000_000_000,
        updatedMs: 1_750_000_000_000,
      })
      .mockResolvedValueOnce({
        id: 'fc-basic-1',
        deckId: 'deck-default',
        deckName: 'Bộ thẻ mặc định',
        cardType: 'basic',
        front: 'Xử trí sốt cao ác tính?',
        back: 'Truyền tĩnh mạch nhanh Dantrolene 2,5 mg/kg.',
        clozeTemplate: null,
        extraNote: 'Theo dõi EtCO2',
        imageRefs: [],
        sourceKind: 'qbank',
        sourceRef: {},
        sourceQuestionId: 101,
        sourceHighlightId: null,
        bookId: null,
        bookTitle: null,
        pageIndex: null,
        isSuspended: false,
        dueEpochMs: 1_750_000_000_000,
        createdMs: 1_750_000_000_000,
        updatedMs: 1_750_000_000_000,
      });

    await act(async () => {
      root!.render(
        <InlineClozeDrawer
          compact
          seed={{
            quotedText: 'Truyền tĩnh mạch nhanh Dantrolene 2,5 mg/kg.',
            extraNote: 'Theo dõi EtCO2',
            sourceKind: 'qbank',
            sourceQuestionId: 101,
            sourceQuestionExternalId: 'MH-01',
            allowBasicToggle: true,
            basicFrontDefault: 'Xử trí sốt cao ác tính?',
            basicBackDefault: 'Truyền tĩnh mạch nhanh Dantrolene 2,5 mg/kg.',
            defaultPresetId: 'keyLearningPoint',
            sourcePresets: [
              {
                id: 'attendingTip',
                label: 'Điểm lâm sàng',
                text: 'Theo dõi EtCO2 tăng sớm',
                basicFront: 'Xử trí sốt cao ác tính?',
                extraNote: '',
              },
              {
                id: 'keyLearningPoint',
                label: 'Giải thích',
                text: 'Truyền tĩnh mạch nhanh Dantrolene 2,5 mg/kg.',
                basicFront: 'Xử trí sốt cao ác tính?',
                extraNote: 'Theo dõi EtCO2',
              },
            ],
          }}
          onClose={vi.fn()}
          onSaved={onSaved}
        />,
      );
    });

    // Switch source preset in 1 tap without dragging text
    const tipPresetBtn = container!.querySelector('[data-testid="source-preset-attendingTip"]') as HTMLButtonElement;
    await act(async () => {
      tipPresetBtn.click();
    });
    expect((container!.querySelector('textarea[aria-label="Nội dung thẻ Cloze"]') as HTMLTextAreaElement).value).toBe(
      'Theo dõi EtCO2 tăng sớm',
    );

    // Tap word chip "EtCO2" to wrap, tap again to unwrap, then wrap "EtCO2" and save
    const tokenStrip = container!.querySelector('[data-testid="cloze-tap-tokens"]')!;
    const etco2Chip = Array.from(tokenStrip.querySelectorAll('button')).find((b) =>
      b.textContent === 'EtCO2',
    ) as HTMLButtonElement;
    await act(async () => {
      etco2Chip.click();
    });
    expect((container!.querySelector('textarea[aria-label="Nội dung thẻ Cloze"]') as HTMLTextAreaElement).value).toBe(
      'Theo dõi {{c1::EtCO2}} tăng sớm',
    );

    // Tap again toggles back off
    const wrappedChip = Array.from(
      container!.querySelector('[data-testid="cloze-tap-tokens"]')!.querySelectorAll('button'),
    ).find((b) => b.getAttribute('aria-pressed') === 'true') as HTMLButtonElement;
    await act(async () => {
      wrappedChip.click();
    });
    expect((container!.querySelector('textarea[aria-label="Nội dung thẻ Cloze"]') as HTMLTextAreaElement).value).toBe(
      'Theo dõi EtCO2 tăng sớm',
    );

    // Wrap again and test IME keyCode 229 does NOT close drawer
    const etco2Again = Array.from(
      container!.querySelector('[data-testid="cloze-tap-tokens"]')!.querySelectorAll('button'),
    ).find((b) => b.textContent === 'EtCO2') as HTMLButtonElement;
    await act(async () => {
      etco2Again.click();
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true }));
    });
    expect(container!.querySelector('.inline-cloze-drawer')).not.toBeNull();

    const saveBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu vào FSRS'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });
    expect(mockedApi.flashcardCreateCard).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        cardType: 'cloze',
        clozeTemplate: 'Theo dõi {{c1::EtCO2}} tăng sớm',
        sourceKind: 'qbank',
        sourceQuestionId: 101,
      }),
    );

    // Switch back to Giải thích preset and toggle to "Thẻ cơ bản"
    await act(async () => {
      (container!.querySelector('[data-testid="source-preset-keyLearningPoint"]') as HTMLButtonElement).click();
    });
    const basicToggle = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.trim() === 'Thẻ cơ bản',
    ) as HTMLButtonElement;
    await act(async () => {
      basicToggle.click();
    });
    expect(container!.querySelector('textarea[aria-label="Mặt trước thẻ cơ bản"]')).not.toBeNull();
    expect(container!.querySelector('textarea[aria-label="Mặt sau thẻ cơ bản"]')).not.toBeNull();

    const saveBasicBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu vào FSRS'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveBasicBtn.click();
    });
    expect(mockedApi.flashcardCreateCard).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        cardType: 'basic',
        front: 'Xử trí sốt cao ác tính?',
        back: 'Truyền tĩnh mạch nhanh Dantrolene 2,5 mg/kg.',
        clozeTemplate: null,
        sourceKind: 'qbank',
        sourceQuestionId: 101,
      }),
    );
    expect(onSaved).toHaveBeenCalledTimes(2);
  });

  it('tô nổi phần đã chọn trong đoạn nguồn, lưu một lần khi bấm đúp và chờ chọn chỗ trống mới', async () => {
    let resolveSave!: (card: FlashcardRecord) => void;
    mockedApi.flashcardCreateCard.mockImplementation(
      () => new Promise<FlashcardRecord>((resolve) => { resolveSave = resolve; }),
    );
    const seed = {
      quotedText: 'Liều Dantrolene 2,5 mg/kg',
      sourceKind: 'libraryHighlight' as const,
      highlightId: 'hl-1',
    };
    await act(async () => {
      root!.render(<InlineClozeDrawer seed={seed} onClose={vi.fn()} />);
    });

    const button = (text: string) =>
      Array.from(container!.querySelectorAll('button')).find((b) => b.textContent === text)!;
    const source = container!.querySelector<HTMLElement>('[aria-label="Đoạn nguồn"]')!;
    const textarea = container!.querySelector('textarea')!;
    expect(source.textContent).toBe('Liều Dantrolene 2,5 mg/kg');
    expect(source.compareDocumentPosition(textarea) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await act(async () => button('Dantrolene').click());
    expect(source.querySelector('mark')?.textContent).toBe('Dantrolene');

    const save = button('Lưu vào FSRS');
    save.focus();
    for (const init of [{ keyCode: 229 }, { isComposing: true }, { repeat: true }]) {
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init });
      save.dispatchEvent(enter);
      expect(enter.defaultPrevented).toBe(true);
    }
    const note = container!.querySelector<HTMLInputElement>('input[aria-label="Ghi chú bổ sung cho thẻ"]')!;
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true }));
    expect(mockedApi.flashcardCreateCard).not.toHaveBeenCalled();

    act(() => {
      save.click();
      save.click();
    });
    expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(1);
    await act(async () => resolveSave({ id: 'fc-1', deckName: 'Bộ thẻ mặc định' } as FlashcardRecord));

    expect(container!.textContent).toContain('Đã lưu ✓·Tạo thẻ khác');
    expect(textarea.value).toBe('Liều Dantrolene 2,5 mg/kg');
    expect(source.querySelector('mark')).toBeNull();
    expect(save.disabled).toBe(true);
    expect(document.activeElement?.textContent).toBe('Đã lưu ✓');
    await act(async () => save.click());
    expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(1);

    await act(async () => button('Tạo thẻ khác').click());
    expect(container!.textContent).not.toContain('Đã lưu ✓');
    expect(document.activeElement).toBe(button('Liều'));
    await act(async () => save.click());
    expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Cần ít nhất một chỗ trống');
  });

  it.each([
    { platform: 'Win32', ua: 'Windows NT 10.0', hint: 'Chọn từ/liều để ẩn' },
    { platform: 'Linux armv8l', ua: 'Android 16', hint: 'Chạm 1 lần vào từ/liều để ẩn' },
  ])('chữ hướng dẫn theo máy: $platform', async ({ platform, ua, hint }) => {
    const spies = [
      vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform),
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua),
    ];
    try {
      const seed = { quotedText: 'Liều Dantrolene', sourceKind: 'libraryHighlight' as const };
      await act(async () => root!.render(<InlineClozeDrawer seed={seed} onClose={vi.fn()} />));
      expect(container!.textContent).toContain(hint);
      expect(/chạm/i.test(container!.innerHTML)).toBe(platform !== 'Win32');
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it.each([false, true])('Thư viện: rời khi còn nháp vẫn hỏi như cũ (có nơi đọc nháp: %s)', async (shared) => {
    const draftRef = { current: null as InlineClozeDraft | null };
    const onClose = vi.fn();
    const next = vi.fn();
    await act(async () => root!.render(
      <InlineClozeDrawer
        seed={{ quotedText: 'Liều Dantrolene', highlightId: 'hl-1', sourceKind: 'libraryHighlight' }}
        onClose={onClose}
        {...(shared ? { draftRef } : {})}
      />,
    ));
    expect(draftRef.current?.state).toBe(shared ? 'clean' : undefined);
    const field = container!.querySelector<HTMLTextAreaElement>('[aria-label="Nội dung thẻ Cloze"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Đang sửa');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(draftRef.current?.state).toBe(shared ? 'dirty' : undefined);
    const answer = (value: string) => act(async () => {
      document.querySelector<HTMLButtonElement>(`.ash-confirm [data-confirm="${value}"]`)!.click();
    });
    await act(async () => requestLeave(next));
    expect(document.querySelector('.ash-confirm')?.textContent).toContain('Bỏ thẻ chưa lưu?');
    await answer('cancel');
    expect(field.value).toBe('Đang sửa');
    expect(next).not.toHaveBeenCalled();
    await act(async () => requestLeave(next));
    await answer('accept');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(1);
  });

  describe('kết quả lưu đến muộn', () => {
    const highlight = (id: string, quotedText: string) => ({
      quotedText, highlightId: id, sourceKind: 'libraryHighlight' as const,
    });
    // Nháp được giữ theo từng đối tượng nguồn, nên mỗi ca dùng một đối tượng mới.
    const qbank = () => ({
      quotedText: 'Theo dõi {{c1::EtCO2}}',
      sourceKind: 'qbank' as const,
      sourceQuestionId: 7,
      allowBasicToggle: true,
      basicFrontDefault: 'Dấu hiệu sớm?',
      defaultPresetId: 'attendingTip' as const,
      sourcePresets: [
        { id: 'attendingTip' as const, label: 'Nguồn một', text: 'Theo dõi {{c1::EtCO2}}', basicFront: 'Dấu hiệu sớm?' },
        { id: 'keyLearningPoint' as const, label: 'Nguồn hai', text: 'Truyền {{c1::Dantrolene}}', basicFront: 'Dấu hiệu sớm?' },
      ],
    });
    const card = { id: 'fc-late', deckName: 'Bộ thẻ mặc định' } as FlashcardRecord;
    const button = (text: string) =>
      Array.from(container!.querySelectorAll('button')).find((b) => b.textContent === text)!;
    const template = () => container!.querySelector<HTMLTextAreaElement>('[aria-label="Nội dung thẻ Cloze"]')!;
    let finish!: (card: FlashcardRecord) => void;
    const onSaved = vi.fn();
    const show = (seed: React.ComponentProps<typeof InlineClozeDrawer>['seed'], key = 'a') =>
      act(async () => root!.render(<InlineClozeDrawer key={key} seed={seed} onClose={vi.fn()} onSaved={onSaved} />));

    beforeEach(() => {
      mockedApi.flashcardCreateCard.mockImplementation(
        () => new Promise<FlashcardRecord>((resolve) => { finish = resolve; }),
      );
    });

    it.each([
      ['chỗ trống', () => button('Theo').click(), '{{c2::Theo}} dõi {{c1::EtCO2}}'],
      ['nội dung', () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(template(), 'Mới {{c1::gõ}}');
        template().dispatchEvent(new Event('input', { bubbles: true }));
      }, 'Mới {{c1::gõ}}'],
    ])('đổi %s khi đang lưu giữ nguyên phần mới và vẫn cho lưu', async (_name, change, expected) => {
      await show(qbank());
      await act(async () => button('Lưu vào FSRS').click());
      await act(async () => change());
      await act(async () => finish(card));
      expect(template().value).toBe(expected);
      expect(container!.textContent).not.toContain('Đã lưu ✓');
      expect(button('Lưu vào FSRS').disabled).toBe(false);
      expect(onSaved).toHaveBeenCalledExactlyOnceWith(card);
    });

    it('đổi loại thẻ khi đang lưu không xóa mặt trước và không khóa nút Lưu', async () => {
      await show(qbank());
      await act(async () => button('Lưu vào FSRS').click());
      await act(async () => button('Thẻ cơ bản').click());
      await act(async () => finish(card));
      expect(container!.querySelector<HTMLTextAreaElement>('[aria-label="Mặt trước thẻ cơ bản"]')!.value)
        .toBe('Dấu hiệu sớm?');
      expect(container!.textContent).not.toContain('Đã lưu ✓');
      expect(button('Lưu vào FSRS').disabled).toBe(false);
    });

    it('đổi highlight khi đang lưu không ghi đè nguồn mới', async () => {
      await show(highlight('hl-1', 'Liều {{c1::Dantrolene}}'));
      await act(async () => button('Lưu vào FSRS').click());
      await show(highlight('hl-2', 'Liều {{c1::Propofol}}'));
      expect(button('Lưu vào FSRS').disabled).toBe(false);
      await act(async () => finish(card));
      expect(template().value).toBe('Liều {{c1::Propofol}}');
      expect(container!.textContent).not.toContain('Đã lưu ✓');
      expect(button('Lưu vào FSRS').disabled).toBe(false);
    });

    it.each(['sau khi dựng lại', 'trước khi dựng lại'])('lưu xong %s: khung mới nhận kết quả, không tạo thẻ trùng', async (when) => {
      const seed = highlight('hl-1', 'Liều {{c1::Dantrolene}}');
      await show(seed);
      await act(async () => button('Lưu vào FSRS').click());
      if (when === 'trước khi dựng lại') {
        await act(async () => root!.render(null));
        await act(async () => finish(card));
        await show(seed, 'b');
      } else {
        await show(seed, 'b');
        expect(button('Đang lưu...').disabled).toBe(true);
        await act(async () => button('Đang lưu...').click());
        await act(async () => finish(card));
      }
      expect(container!.textContent).toContain('Đã lưu ✓');
      expect(template().value).toBe('Liều Dantrolene');
      expect(button('Lưu vào FSRS').disabled).toBe(true);
      expect(onSaved).toHaveBeenCalledExactlyOnceWith(card);
      await show(seed, 'c');
      await act(async () => button('Lưu vào FSRS').click());
      expect(container!.textContent).toContain('Đã lưu ✓');
      expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(1);
    });
  });

  describe('Chọn đoạn nguồn (#285)', () => {
    const qbank = (questionId = 7, firstText = 'Theo dõi {{c1::EtCO2}}', secondText = 'Truyền {{c1::Dantrolene}}') => ({
      quotedText: firstText,
      extraNote: 'Ghi chú một',
      sourceKind: 'qbank' as const,
      sourceQuestionId: questionId,
      sourceQuestionExternalId: `Q-${questionId}`,
      allowBasicToggle: true,
      basicFrontDefault: 'Dấu hiệu sớm?',
      basicBackDefault: firstText,
      defaultPresetId: 'attendingTip' as const,
      sourcePresets: [
        {
          id: 'attendingTip' as const,
          label: 'Nguồn một',
          text: firstText,
          basicFront: 'Dấu hiệu sớm?',
          extraNote: 'Ghi chú một',
        },
        {
          id: 'keyLearningPoint' as const,
          label: 'Nguồn hai',
          text: secondText,
          basicFront: 'Xử trí cấp cứu?',
          extraNote: 'Ghi chú hai',
        },
      ],
    });
    const button = (text: string) =>
      Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === text)!;
    const template = () => container!.querySelector<HTMLTextAreaElement>('[aria-label="Nội dung thẻ Cloze"]')!;
    const basicFront = () => container!.querySelector<HTMLTextAreaElement>('[aria-label="Mặt trước thẻ cơ bản"]')!;
    const basicBack = () => container!.querySelector<HTMLTextAreaElement>('[aria-label="Mặt sau thẻ cơ bản"]')!;
    const noteInput = () => container!.querySelector<HTMLInputElement>('[aria-label="Ghi chú bổ sung cho thẻ"]')!;
    const typeInto = (el: HTMLTextAreaElement | HTMLInputElement, value: string) => act(async () => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const checkedPresets = () =>
      Array.from(
        container!.querySelectorAll<HTMLButtonElement>(
          '[role="radiogroup"][aria-label="Chọn đoạn nguồn"] [role="radio"][aria-checked="true"]',
        ),
      ).map((b) => b.textContent);
    const answer = (value: 'accept' | 'cancel') => act(async () => {
      document.querySelector<HTMLButtonElement>(`.ash-confirm [data-confirm="${value}"]`)!.click();
    });
    const renderDrawer = (
      seed: React.ComponentProps<typeof InlineClozeDrawer>['seed'],
      onSaved = vi.fn(),
      key = 'preset-drawer',
    ) => act(async () => {
      root!.render(<InlineClozeDrawer key={key} seed={seed} onClose={vi.fn()} onSaved={onSaved} />);
    });

    it('hỏi trước khi thay nội dung đã sửa ở cả ba ô, giữ lại là mặc định an toàn, giữ mặt trước và bấm lại đoạn chưa sửa không làm gì', async () => {
      await renderDrawer(qbank());

      // Chưa sửa: bấm lại đoạn đang chọn không làm gì, không mở hộp hỏi.
      await act(async () => button('Nguồn một').click());
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(template().value).toBe('Theo dõi {{c1::EtCO2}}');

      // 1. Sửa ô nội dung che (Cloze): bấm lại đoạn đang chọn cũng phải hỏi.
      await typeInto(template(), 'Chữ tôi {{c1::vừa gõ}}');
      await act(async () => button('Nguồn một').click());
      const dlg = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]');
      expect(dlg).not.toBeNull();
      expect(dlg!.textContent).toContain('Thay nội dung đang sửa?');
      const cancelBtn = dlg!.querySelector<HTMLButtonElement>('[data-confirm="cancel"]')!;
      const acceptBtn = dlg!.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!;
      expect(document.activeElement).toBe(cancelBtn);
      expect(cancelBtn.dataset.variant).toBe('secondary');
      expect(acceptBtn.dataset.variant).toBe('danger');
      await answer('cancel');
      expect(template().value).toBe('Chữ tôi {{c1::vừa gõ}}');
      expect(document.activeElement).toBe(button('Nguồn một'));

      await act(async () => button('Nguồn hai').click());
      await answer('accept');
      expect(template().value).toBe('Truyền {{c1::Dantrolene}}');
      expect(noteInput().value).toBe('Ghi chú hai');

      // Đặt thêm chỗ trống trên đoạn đang chọn: bấm lại cùng đoạn không xóa chỗ trống, bấm đoạn khác có hỏi.
      await act(async () => button('Truyền').click());
      expect(template().value).toBe('{{c2::Truyền}} {{c1::Dantrolene}}');
      await act(async () => button('Nguồn hai').click());
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(template().value).toBe('{{c2::Truyền}} {{c1::Dantrolene}}');
      await act(async () => button('Nguồn một').click());
      expect(document.querySelector('dialog.ash-confirm[open]')).not.toBeNull();
      await answer('accept');
      expect(template().value).toBe('Theo dõi {{c1::EtCO2}}');

      // 2. Sửa mặt trước và mặt sau ở thẻ cơ bản: mặt trước đã gõ không bao giờ bị mất; sửa mặt sau phải hỏi.
      await act(async () => button('Thẻ cơ bản').click());
      await typeInto(basicFront(), 'Câu hỏi tự gõ?');
      // Chỉ sửa mặt trước (ba ô nguồn chưa đổi): đổi sang Nguồn hai ngay và giữ nguyên mặt trước.
      await act(async () => button('Nguồn hai').click());
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(basicFront().value).toBe('Câu hỏi tự gõ?');
      expect(basicBack().value).toBe('Truyền {{c1::Dantrolene}}');

      // Sửa mặt sau: bấm lại đoạn đang chọn hoặc đoạn khác đều hỏi, chấp nhận vẫn giữ mặt trước.
      await typeInto(basicBack(), 'Mặt sau tự sửa');
      await act(async () => button('Nguồn hai').click());
      expect(document.querySelector('dialog.ash-confirm[open]')).not.toBeNull();
      await answer('cancel');
      expect(basicBack().value).toBe('Mặt sau tự sửa');
      await act(async () => button('Nguồn một').click());
      await answer('accept');
      expect(basicBack().value).toBe('Theo dõi {{c1::EtCO2}}');
      expect(basicFront().value).toBe('Câu hỏi tự gõ?');

      // 3. Sửa ghi chú thêm: bấm lại đoạn đang chọn hoặc đoạn khác đều hỏi.
      await typeInto(noteInput(), 'Ghi chú tự sửa');
      await act(async () => button('Nguồn một').click());
      expect(document.querySelector('dialog.ash-confirm[open]')).not.toBeNull();
      await answer('cancel');
      expect(noteInput().value).toBe('Ghi chú tự sửa');
      await act(async () => button('Nguồn hai').click());
      await answer('accept');
      expect(noteInput().value).toBe('Ghi chú hai');
      expect(basicFront().value).toBe('Câu hỏi tự gõ?');
    });

    it('đang lưu thì không thay nội dung, giữ tiêu điểm bằng aria-disabled, lưu xong hiện Đã lưu và lưu lỗi giữ nguyên báo lỗi', async () => {
      let resolveSave!: (card: FlashcardRecord) => void;
      let rejectSave!: (err: Error) => void;
      mockedApi.flashcardCreateCard
        .mockImplementationOnce(() => new Promise<FlashcardRecord>((resolve) => { resolveSave = resolve; }))
        .mockImplementationOnce(() => new Promise<FlashcardRecord>((_resolve, reject) => { rejectSave = reject; }));

      const onSaved = vi.fn();
      const savedCard = { id: 'fc-saving-preset', deckName: 'Bộ thẻ mặc định' } as FlashcardRecord;
      await renderDrawer(qbank(11), onSaved, 'save-ok');

      await act(async () => button('Lưu vào FSRS').click());
      const presetOne = button('Nguồn một');
      const presetTwo = button('Nguồn hai');
      expect(presetOne.getAttribute('aria-disabled')).toBe('true');
      expect(presetTwo.getAttribute('aria-disabled')).toBe('true');
      expect(presetOne.disabled).toBe(false);
      expect(presetTwo.disabled).toBe(false);

      presetTwo.focus();
      await act(async () => presetTwo.click());
      expect(document.activeElement).toBe(presetTwo);
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(template().value).toBe('Theo dõi {{c1::EtCO2}}');

      await act(async () => resolveSave(savedCard));
      expect(container!.textContent).toContain('Đã lưu ✓');
      expect(onSaved).toHaveBeenCalledExactlyOnceWith(savedCard);
      expect(presetTwo.getAttribute('aria-disabled')).toBeNull();

      // Ca lưu lỗi: bấm đoạn nguồn lúc đang lưu không đổi nội dung, lỗi hiện ra không bị xóa khi giữ lại.
      await renderDrawer(qbank(12), vi.fn(), 'save-fail');
      await typeInto(template(), 'Bản sửa {{c1::đang lưu}}');
      await act(async () => button('Lưu vào FSRS').click());
      await act(async () => button('Nguồn hai').click());
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(template().value).toBe('Bản sửa {{c1::đang lưu}}');

      await act(async () => rejectSave(new Error('database error: sqlite error: database is locked')));
      expect(container!.querySelector('[role="alert"]')?.textContent).toBe('Kho dữ liệu đang bận. Hãy thử lại sau giây lát.');
      expect(template().value).toBe('Bản sửa {{c1::đang lưu}}');

      // Hủy hộp hỏi sau khi lưu lỗi: không xóa báo lỗi lưu.
      await act(async () => button('Nguồn hai').click());
      expect(document.querySelector('dialog.ash-confirm[open]')).not.toBeNull();
      await answer('cancel');
      expect(container!.querySelector('[role="alert"]')?.textContent).toBe('Kho dữ liệu đang bận. Hãy thử lại sau giây lát.');
      expect(template().value).toBe('Bản sửa {{c1::đang lưu}}');

      // Chưa sửa mà lưu lỗi, bấm lại đoạn đang chọn cũng không xóa báo lỗi lưu.
      mockedApi.flashcardCreateCard.mockRejectedValueOnce(new Error('database error: sqlite error: database is locked'));
      await renderDrawer(qbank(13), vi.fn(), 'save-fail-clean');
      await act(async () => button('Lưu vào FSRS').click());
      expect(container!.querySelector('[role="alert"]')?.textContent).toBe('Kho dữ liệu đang bận. Hãy thử lại sau giây lát.');
      await act(async () => button('Nguồn một').click());
      expect(container!.querySelector('[role="alert"]')?.textContent).toBe('Kho dữ liệu đang bận. Hãy thử lại sau giây lát.');
      expect(template().value).toBe('Theo dõi {{c1::EtCO2}}');
    });

    it('đổi câu khi hộp hỏi đang mở thì hộp đóng theo thẻ cũ, không áp vào thẻ mới và không chặn hộp khác', async () => {
      await renderDrawer(qbank(21, 'Câu một {{c1::EtCO2}}', 'Câu một {{c1::Dantrolene}}'), vi.fn(), 'switch-q');
      await typeInto(template(), 'Đang sửa {{c1::câu một}}');
      await act(async () => button('Nguồn hai').click());
      expect(document.querySelector('dialog.ash-confirm[open]')).not.toBeNull();

      // Đổi sang câu 2 khi hộp hỏi còn mở.
      await renderDrawer(qbank(22, 'Câu hai {{c1::Propofol}}', 'Câu hai {{c1::Ketamine}}'), vi.fn(), 'switch-q');
      await act(async () => { await Promise.resolve(); });
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(template().value).toBe('Câu hai {{c1::Propofol}}');
      expect(document.activeElement).not.toBe(document.body);

      // Không chặn hộp xác nhận khác (cả rời khung tạo thẻ lẫn chọn đoạn nguồn) trên câu 2.
      await typeInto(template(), 'Đang sửa {{c1::câu hai}}');
      const leaveNext = vi.fn();
      await act(async () => requestLeave(leaveNext));
      expect(document.querySelector('dialog.ash-confirm[open]')?.textContent).toContain('Bỏ thẻ chưa lưu?');
      await answer('cancel');
      expect(leaveNext).not.toHaveBeenCalled();

      // Đổi sang nguồn không có danh sách đoạn nguồn (highlight thư viện): hộp đóng và tiêu điểm không rơi về body.
      await act(async () => button('Nguồn hai').click());
      expect(document.querySelector('dialog.ash-confirm[open]')?.textContent).toContain('Thay nội dung đang sửa?');
      await renderDrawer(
        { quotedText: 'Highlight {{c1::mới}}', highlightId: 'hl-switch', sourceKind: 'libraryHighlight' },
        vi.fn(),
        'switch-q',
      );
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(template().value).toBe('Highlight {{c1::mới}}');
      expect(document.activeElement).not.toBe(document.body);
    });

    it('chỉ thêm khoảng trắng đầu cuối ở cả ba ô thì không hỏi và đổi đoạn nguồn ngay', async () => {
      await renderDrawer(qbank(31));

      await typeInto(template(), '  \nTheo dõi {{c1::EtCO2}}\t  ');
      expect(checkedPresets()).toEqual(['Nguồn một']);
      await act(async () => button('Nguồn hai').click());
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(template().value).toBe('Truyền {{c1::Dantrolene}}');

      await act(async () => button('Thẻ cơ bản').click());
      await typeInto(basicBack(), '  Truyền {{c1::Dantrolene}}  ');
      expect(checkedPresets()).toEqual(['Nguồn hai']);
      await act(async () => button('Nguồn một').click());
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(basicBack().value).toBe('Theo dõi {{c1::EtCO2}}');

      await typeInto(noteInput(), '  Ghi chú một  ');
      expect(checkedPresets()).toEqual(['Nguồn một']);
      await act(async () => button('Nguồn hai').click());
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(noteInput().value).toBe('Ghi chú hai');
    });

    it('TalkBack đọc trạng thái đoạn nguồn bằng radiogroup/aria-checked, giữ vùng chạm 48px và không chặn bộ gõ', async () => {
      await renderDrawer(qbank(41));

      const group = container!.querySelector<HTMLElement>('[role="radiogroup"][aria-label="Chọn đoạn nguồn"]');
      expect(group).not.toBeNull();
      const radios = Array.from(group!.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
      expect(radios).toHaveLength(2);
      for (const radio of radios) {
        expect(radio.className).toContain('ash-chip');
        expect(radio.className).toContain('min-h-touch');
      }
      expect(checkedPresets()).toEqual(['Nguồn một']);
      expect(radios.map((r) => r.tabIndex)).toEqual([0, -1]);

      // Đặt thêm chỗ trống vẫn giữ đoạn nguồn đang chọn.
      await act(async () => button('Theo').click());
      expect(checkedPresets()).toEqual(['Nguồn một']);

      // Sửa tay chữ: không đoạn nào còn báo đang chọn, và ô đang gõ giữ tiêu điểm.
      template().focus();
      await typeInto(template(), 'Nội dung {{c1::tự nhập}}');
      expect(document.activeElement).toBe(template());
      expect(checkedPresets()).toEqual([]);

      // Mũi tên chỉ dời tiêu điểm, bỏ qua lúc đang ghép bộ gõ (isComposing / keyCode 229).
      radios[0].focus();
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        const arrow = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true, ...ime });
        act(() => { radios[0].dispatchEvent(arrow); });
        expect(arrow.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(radios[0]);

        for (const key of ['Enter', ' ']) {
          const activate = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...ime });
          act(() => { radios[0].dispatchEvent(activate); });
          expect(activate.defaultPrevented).toBe(true);
          expect(document.querySelector('.ash-confirm')).toBeNull();
        }
      }

      act(() => {
        radios[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      });
      expect(document.activeElement).toBe(radios[1]);
      expect(template().value).toBe('Nội dung {{c1::tự nhập}}');

      // Mở hộp hỏi: Escape lúc đang ghép chữ không đóng hộp, Escape thường đóng và trả tiêu điểm.
      await act(async () => radios[1].click());
      const dlg = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
      expect(dlg).not.toBeNull();
      for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
        act(() => {
          dlg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...ime }));
        });
        expect(document.querySelector('dialog.ash-confirm[open]')).not.toBeNull();
      }
      await act(async () => {
        dlg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      });
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(document.activeElement).toBe(radios[1]);
    });

    it.each([false, true])(
      'sửa Cloze hoặc đặt chỗ trống rồi lưu thẻ cơ bản vẫn hỏi khi đổi đoạn nguồn hoặc rời khung (dựng lại khung: %s)',
      async (remount) => {
        const seed1 = qbank(51);
        const onClose1 = vi.fn();
        const showSeed = (seed: React.ComponentProps<typeof InlineClozeDrawer>['seed'], onClose: () => void, key: string) =>
          act(async () => {
            root!.render(<InlineClozeDrawer key={key} seed={seed} onClose={onClose} />);
          });

        // 1. Sửa chữ Cloze, chuyển sang thẻ cơ bản rồi lưu (clozeTemplate gửi null).
        await showSeed(seed1, onClose1, 'b1-a');
        await typeInto(template(), 'Cloze chưa lưu {{c1::mới}}');
        await act(async () => button('Thẻ cơ bản').click());
        await act(async () => button('Lưu vào FSRS').click());
        expect(container!.textContent).toContain('Đã lưu ✓');
        if (remount) {
          await act(async () => root!.render(null));
          await showSeed(seed1, onClose1, 'b1-b');
        }
        expect(container!.textContent).toContain('Đã lưu ✓');
        expect(button('Lưu vào FSRS').disabled).toBe(true);

        await act(async () => button('Nguồn hai').click());
        expect(document.querySelector('dialog.ash-confirm[open]')?.textContent).toContain('Thay nội dung đang sửa?');
        await answer('cancel');

        const leave1 = vi.fn();
        await act(async () => requestLeave(leave1));
        expect(document.querySelector('dialog.ash-confirm[open]')?.textContent).toContain('Bỏ thẻ chưa lưu?');
        await answer('cancel');
        expect(leave1).not.toHaveBeenCalled();

        await act(async () => button('Cloze').click());
        expect(template().value).toBe('Cloze chưa lưu {{c1::mới}}');

        // 2. Đặt thêm chỗ trống Cloze, chuyển sang thẻ cơ bản rồi lưu.
        const seed2 = qbank(52);
        await showSeed(seed2, vi.fn(), 'b2-a');
        await act(async () => button('Theo').click());
        expect(template().value).toBe('{{c2::Theo}} dõi {{c1::EtCO2}}');
        await act(async () => button('Thẻ cơ bản').click());
        await act(async () => button('Lưu vào FSRS').click());
        if (remount) {
          await act(async () => root!.render(null));
          await showSeed(seed2, vi.fn(), 'b2-b');
        }
        await act(async () => button('Nguồn hai').click());
        expect(document.querySelector('dialog.ash-confirm[open]')?.textContent).toContain('Thay nội dung đang sửa?');
        await answer('cancel');
        await act(async () => button('Cloze').click());
        expect(template().value).toBe('{{c2::Theo}} dõi {{c1::EtCO2}}');
      },
    );

    it.each([false, true])(
      'sửa mặt sau hoặc mặt trước rồi lưu Cloze vẫn hỏi khi sắp mất phần chưa lưu (dựng lại khung: %s)',
      async (remount) => {
        const showSeed = (seed: React.ComponentProps<typeof InlineClozeDrawer>['seed'], onClose: () => void, key: string) =>
          act(async () => {
            root!.render(<InlineClozeDrawer key={key} seed={seed} onClose={onClose} />);
          });

        // 1. Sửa mặt sau, chuyển sang Cloze rồi lưu (front/back gửi rỗng).
        const seed1 = qbank(61);
        await showSeed(seed1, vi.fn(), 'c1-a');
        await act(async () => button('Thẻ cơ bản').click());
        await typeInto(basicBack(), 'Mặt sau chưa lưu');
        await act(async () => button('Cloze').click());
        await act(async () => button('Lưu vào FSRS').click());
        expect(container!.textContent).toContain('Đã lưu ✓');
        if (remount) {
          await act(async () => root!.render(null));
          await showSeed(seed1, vi.fn(), 'c1-b');
        }
        expect(container!.textContent).toContain('Đã lưu ✓');
        expect(button('Lưu vào FSRS').disabled).toBe(true);

        await act(async () => button('Nguồn hai').click());
        expect(document.querySelector('dialog.ash-confirm[open]')?.textContent).toContain('Thay nội dung đang sửa?');
        await answer('cancel');

        const leave1 = vi.fn();
        await act(async () => requestLeave(leave1));
        expect(document.querySelector('dialog.ash-confirm[open]')?.textContent).toContain('Bỏ thẻ chưa lưu?');
        await answer('cancel');
        expect(leave1).not.toHaveBeenCalled();

        await act(async () => button('Thẻ cơ bản').click());
        expect(basicBack().value).toBe('Mặt sau chưa lưu');

        // 2. Sửa mặt trước, chuyển sang Cloze rồi lưu: rời khung phải hỏi, đổi đoạn nguồn vẫn giữ mặt trước.
        const seed2 = qbank(62);
        await showSeed(seed2, vi.fn(), 'c2-a');
        await act(async () => button('Thẻ cơ bản').click());
        await typeInto(basicFront(), 'Mặt trước chưa lưu?');
        await act(async () => button('Cloze').click());
        await act(async () => button('Lưu vào FSRS').click());
        if (remount) {
          await act(async () => root!.render(null));
          await showSeed(seed2, vi.fn(), 'c2-b');
        }
        const leave2 = vi.fn();
        await act(async () => requestLeave(leave2));
        expect(document.querySelector('dialog.ash-confirm[open]')?.textContent).toContain('Bỏ thẻ chưa lưu?');
        await answer('cancel');
        expect(leave2).not.toHaveBeenCalled();

        await act(async () => button('Nguồn hai').click());
        await act(async () => button('Thẻ cơ bản').click());
        expect(basicFront().value).toBe('Mặt trước chưa lưu?');
      },
    );

    it('lưu bình thường xong không còn ô chưa gửi thì đổi đoạn nguồn hoặc rời khung không hỏi, vẫn hiện Đã lưu và chặn lưu trùng', async () => {
      // Cloze lưu bình thường -> đổi đoạn nguồn không hỏi, chặn lưu trùng.
      await renderDrawer(qbank(71), vi.fn(), 'clean-cloze-1');
      await typeInto(template(), 'Nội dung lưu {{c1::ngay}}');
      await act(async () => button('Lưu vào FSRS').click());
      expect(container!.textContent).toContain('Đã lưu ✓');
      expect(button('Lưu vào FSRS').disabled).toBe(true);
      await act(async () => button('Lưu vào FSRS').click());
      expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(1);
      await act(async () => button('Nguồn hai').click());
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(template().value).toBe('Truyền {{c1::Dantrolene}}');

      // Cloze lưu bình thường -> rời khung không hỏi.
      const onCloseCloze = vi.fn();
      const nextCloze = vi.fn();
      await act(async () => {
        root!.render(<InlineClozeDrawer key="clean-cloze-2" seed={qbank(72)} onClose={onCloseCloze} />);
      });
      await act(async () => button('Theo').click());
      await act(async () => button('Lưu vào FSRS').click());
      await act(async () => requestLeave(nextCloze));
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(nextCloze).toHaveBeenCalledTimes(1);

      // Thẻ cơ bản lưu bình thường -> đổi đoạn nguồn không hỏi, chặn lưu trùng.
      await renderDrawer(qbank(73), vi.fn(), 'clean-basic-1');
      await act(async () => button('Thẻ cơ bản').click());
      await typeInto(basicFront(), 'Câu hỏi cơ bản?');
      await typeInto(basicBack(), 'Đáp án cơ bản');
      await act(async () => button('Lưu vào FSRS').click());
      expect(container!.textContent).toContain('Đã lưu ✓');
      expect(button('Lưu vào FSRS').disabled).toBe(true);
      await act(async () => button('Lưu vào FSRS').click());
      expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(3);
      await act(async () => button('Nguồn hai').click());
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(basicBack().value).toBe('Truyền {{c1::Dantrolene}}');

      // Thẻ cơ bản lưu bình thường -> rời khung không hỏi.
      const onCloseBasic = vi.fn();
      const nextBasic = vi.fn();
      await act(async () => {
        root!.render(<InlineClozeDrawer key="clean-basic-2" seed={qbank(74)} onClose={onCloseBasic} />);
      });
      await act(async () => button('Thẻ cơ bản').click());
      await typeInto(basicFront(), 'Câu hỏi rời?');
      await typeInto(basicBack(), 'Đáp án rời');
      await act(async () => button('Lưu vào FSRS').click());
      await act(async () => requestLeave(nextBasic));
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(nextBasic).toHaveBeenCalledTimes(1);
    });

    it.each([0, 1])(
      'đổi sang thẻ cơ bản có %i đoạn nguồn khi hộp hỏi đang mở thì tiêu điểm vẫn ở trong khung, không rơi về body',
      async (presetCount) => {
        await renderDrawer(qbank(81), vi.fn(), 'switch-basic-focus');
        await typeInto(template(), 'Đang sửa {{c1::câu một}}');
        await act(async () => button('Nguồn hai').click());
        expect(document.querySelector('dialog.ash-confirm[open]')).not.toBeNull();

        const nextSeed: React.ComponentProps<typeof InlineClozeDrawer>['seed'] = {
          quotedText: 'Câu hai cơ bản',
          sourceKind: 'qbank',
          sourceQuestionId: 82 + presetCount,
          sourceQuestionExternalId: `Q-${82 + presetCount}`,
          initialCardType: 'basic',
          allowBasicToggle: true,
          basicFrontDefault: 'Hỏi câu hai?',
          basicBackDefault: 'Đáp câu hai',
          ...(presetCount === 1
            ? {
                defaultPresetId: 'attendingTip' as const,
                sourcePresets: [
                  {
                    id: 'attendingTip' as const,
                    label: 'Nguồn một',
                    text: 'Đáp câu hai',
                    basicFront: 'Hỏi câu hai?',
                  },
                ],
              }
            : {}),
        };

        await renderDrawer(nextSeed, vi.fn(), 'switch-basic-focus');
        expect(document.querySelector('.ash-confirm')).toBeNull();
        expect(basicFront().value).toBe('Hỏi câu hai?');
        expect(document.activeElement).not.toBe(document.body);
        expect(container!.contains(document.activeElement)).toBe(true);
      },
    );
  });

  it('lưu lỗi giữ nguyên phần đã nhập và cho lưu lại', async () => {
    mockedApi.flashcardCreateCard.mockRejectedValueOnce(new Error('database error: sqlite error: database is locked'));
    const seed = { quotedText: 'Liều {{c1::Dantrolene}}', extraNote: 'Sốt cao', sourceKind: 'libraryHighlight' as const };
    await act(async () => {
      root!.render(<InlineClozeDrawer seed={seed} onClose={vi.fn()} />);
    });
    const save = Array.from(container!.querySelectorAll('button')).find((b) => b.textContent === 'Lưu vào FSRS')!;
    await act(async () => save.click());
    expect(container!.querySelector('[role="alert"]')?.textContent).toBe('Kho dữ liệu đang bận. Hãy thử lại sau giây lát.');
    expect(container!.querySelector('textarea')!.value).toBe('Liều {{c1::Dantrolene}}');
    expect(container!.querySelector<HTMLInputElement>('input[type="text"]')!.value).toBe('Sốt cao');
    await act(async () => save.click());
    expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(2);
    expect(container!.textContent).toContain('Đã lưu ✓');
  });

  it('chặn lưu thẻ Cloze vượt cổng thế hệ kho (runStoreWrite) và bỏ onSaved khi thế hệ đổi lúc đang chờ', async () => {
    const onSaved = vi.fn();
    try {
      // 1. Giữ lệnh lưu khi đang mở cửa sổ khôi phục và hủy sau commit().
      await act(async () => {
        root!.render(
          <InlineClozeDrawer
            seed={{
              quotedText: 'Propofol gây {{c1::tụt huyết áp}}',
              sourceKind: 'libraryHighlight',
              highlightId: 'hl-gate-1',
            }}
            onClose={() => {}}
            onSaved={onSaved}
          />,
        );
      });
      const guard = await beginStoreRestore();
      const saveBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Lưu vào FSRS'),
      )!;
      act(() => {
        saveBtn.click();
      });
      expect(mockedApi.flashcardCreateCard).not.toHaveBeenCalled();
      await act(async () => {
        guard.commit();
        await Promise.resolve();
      });
      expect(mockedApi.flashcardCreateCard).not.toHaveBeenCalled();
      expect(onSaved).not.toHaveBeenCalled();

      // 2. Khi lệnh đang chạy mà thế hệ kho đổi trước khi resolve -> không gọi onSaved.
      let resolveCreate!: (card: FlashcardRecord) => void;
      mockedApi.flashcardCreateCard.mockImplementationOnce(
        () => new Promise<FlashcardRecord>((resolve) => { resolveCreate = resolve; }),
      );
      await act(async () => {
        root!.render(
          <InlineClozeDrawer
            key="inflight-gen"
            seed={{
              quotedText: 'Sevoflurane có {{c1::MAC thấp}}',
              sourceKind: 'libraryHighlight',
              highlightId: 'hl-gate-2',
            }}
            onClose={() => {}}
            onSaved={onSaved}
          />,
        );
      });
      const saveBtn2 = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Lưu vào FSRS'),
      )!;
      act(() => {
        saveBtn2.click();
      });
      expect(mockedApi.flashcardCreateCard).toHaveBeenCalledTimes(1);
      invalidateStoreGeneration();
      await act(async () => {
        resolveCreate({
          id: 'fc-stale',
          deckId: 'deck-default',
          deckName: 'Bộ thẻ mặc định',
          cardType: 'cloze',
          front: 'Sevoflurane',
          back: '',
          clozeTemplate: 'Sevoflurane có {{c1::MAC thấp}}',
          extraNote: null,
          imageRefs: [],
          sourceKind: 'libraryHighlight',
          sourceRef: {},
          sourceQuestionId: null,
          sourceHighlightId: 'hl-gate-2',
          bookId: null,
          bookTitle: null,
          pageIndex: null,
          isSuspended: false,
          dueEpochMs: 2000,
          createdMs: 2000,
          updatedMs: 2000,
        });
        await Promise.resolve();
      });
      expect(onSaved).not.toHaveBeenCalled();
    } finally {
      __resetStoreGenerationForTest();
    }
  });

  it('RM-16d2 · InlineClozeDrawer dùng .ash-btn/.ash-seg/.ash-chip, nút đóng đủ min-w-12 và trạng thái đang lưu không dùng disabled:opacity-*', async () => {
    let resolveSave!: (card: FlashcardRecord) => void;
    mockedApi.flashcardCreateCard.mockImplementationOnce(
      () => new Promise<FlashcardRecord>((resolve) => { resolveSave = resolve; }),
    );

    await act(async () => {
      root!.render(
        <InlineClozeDrawer
          seed={{
            quotedText: 'Liều nạp {{c1::Dantrolene}} 2,5 mg/kg.',
            sourceKind: 'qbank',
            sourceQuestionId: 99,
            allowBasicToggle: true,
            basicFrontDefault: 'Liều nạp Dantrolene?',
            sourcePresets: [
              { id: 'attendingTip', label: 'Điểm lâm sàng', text: 'Liều nạp {{c1::Dantrolene}} 2,5 mg/kg.' },
              { id: 'keyLearningPoint', label: 'Giải thích', text: 'Theo dõi {{c1::EtCO2}} tăng sớm.' },
            ],
          }}
          onClose={vi.fn()}
        />,
      );
    });

    expect(container!.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn, .segmented-btn')).toHaveLength(0);
    expect(container!.querySelectorAll('.ash-seg-group .ash-seg')).toHaveLength(2);
    expect(container!.querySelectorAll('.ash-chip').length).toBeGreaterThanOrEqual(2);

    const deckSelect = container!.querySelector<HTMLSelectElement>('select[aria-label="Chọn bộ thẻ lưu Cloze"]')!;
    expect(deckSelect.className).toContain('max-w-full');
    expect(deckSelect.className).not.toContain('max-w-[220px]');

    const closeBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Đóng khung tạo thẻ"]')!;
    expect(closeBtn.className).toContain('ash-btn');
    expect(closeBtn.className).toContain('min-h-touch');
    expect(closeBtn.className).toContain('min-w-12');
    expect(closeBtn.dataset.variant).toBe('ghost');
    expect(closeBtn.dataset.size).toBe('icon');

    const saveBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Lưu vào FSRS'),
    )!;
    expect(saveBtn.className).toContain('ash-btn');
    expect(saveBtn.className).toContain('min-h-touch');
    expect(saveBtn.dataset.variant).toBe('secondary');
    expect(saveBtn.dataset.size).toBe('sm');

    act(() => {
      saveBtn.click();
    });
    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn.textContent).toContain('Đang lưu...');

    for (const btn of Array.from(container!.querySelectorAll<HTMLButtonElement>('button'))) {
      expect(btn.className).not.toMatch(/disabled:opacity-|min-h-12|min-h-\[48px\]|\bmd:(?:min-)?h-/);
    }

    await act(async () => {
      resolveSave({
        id: 'fc-rm16d2',
        deckId: 'deck-default',
        deckName: 'Bộ thẻ mặc định',
        cardType: 'cloze',
        front: 'Liều nạp {{...}} 2,5 mg/kg.',
        back: '',
        clozeTemplate: 'Liều nạp {{c1::Dantrolene}} 2,5 mg/kg.',
        extraNote: null,
        imageRefs: [],
        sourceKind: 'qbank',
        sourceRef: {},
        sourceQuestionId: 99,
        sourceHighlightId: null,
        bookId: null,
        bookTitle: null,
        pageIndex: null,
        isSuspended: false,
        dueEpochMs: 1_750_000_000_000,
        createdMs: 1_750_000_000_000,
        updatedMs: 1_750_000_000_000,
      });
      await Promise.resolve();
    });
  });

  it('#314 · flashcardListDecks trong InlineClozeDrawer đi qua cổng thế hệ và bỏ kết quả trễ', async () => {
    try {
      mockedApi.flashcardListDecks.mockClear();
      const guard = await beginStoreRestore();
      await act(async () => {
        root!.render(
          <InlineClozeDrawer
            key="deck-gate-commit"
            seed={{ quotedText: 'Propofol {{c1::khởi mê}}', sourceKind: 'manual' }}
            onClose={() => {}}
          />,
        );
      });
      expect(mockedApi.flashcardListDecks).not.toHaveBeenCalled();
      await act(async () => {
        guard.commit();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(mockedApi.flashcardListDecks).not.toHaveBeenCalled();

      let resolveDecks!: (decks: FlashcardDeckRecord[]) => void;
      mockedApi.flashcardListDecks.mockImplementationOnce(
        () => new Promise<FlashcardDeckRecord[]>((resolve) => { resolveDecks = resolve; }),
      );
      await act(async () => {
        root!.render(
          <InlineClozeDrawer
            key="deck-gate-late"
            seed={{ quotedText: 'Etomidate {{c1::ổn định}}', sourceKind: 'manual' }}
            onClose={() => {}}
          />,
        );
      });
      expect(mockedApi.flashcardListDecks).toHaveBeenCalledTimes(1);
      invalidateStoreGeneration();
      await act(async () => {
        resolveDecks([
          DEFAULT_DECK,
          { ...DEFAULT_DECK, id: 'deck-stale-314', name: 'Bộ cũ trễ', isDefault: false },
        ]);
        await Promise.resolve();
      });
      const deckSelect = container!.querySelector<HTMLSelectElement>('select[aria-label="Chọn bộ thẻ lưu Cloze"]');
      expect(deckSelect?.textContent ?? '').not.toContain('Bộ cũ trễ');
    } finally {
      __resetStoreGenerationForTest();
    }
  });
});
