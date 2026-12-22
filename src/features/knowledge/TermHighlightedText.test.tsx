import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type MatchedTermSpan, type TermEvidenceItem } from '../../lib/tauriApi';
import { TermHighlightedText } from './TermHighlightedText';
import { TermInspectorCard } from './TermInspectorCard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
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

describe('TermHighlightedText', () => {
  it('renders_vietnamese_utf16_spans_without_innerhtml_and_invokes_onSelectTerm', async () => {
    const text =
      'Bệnh nhân có tiền sử Đường thở khó và tăng thân nhiệt ác tính — dùng Dantrolene. <script>noop()</script>';
    const airwayStart = text.indexOf('Đường thở khó');
    const airwayEnd = airwayStart + 'Đường thở khó'.length;
    const dantroleneStart = text.indexOf('Dantrolene');
    const dantroleneEnd = dantroleneStart + 'Dantrolene'.length;

    const spans: MatchedTermSpan[] = [
      {
        startUtf16: dantroleneStart,
        endUtf16: dantroleneEnd,
        matchedText: 'Dantrolene',
        canonicalTerm: 'dantrolene',
        evidenceCount: 3,
      },
      {
        startUtf16: airwayStart,
        endUtf16: airwayEnd,
        matchedText: 'Đường thở khó',
        canonicalTerm: 'đường thở khó',
        evidenceCount: 2,
      },
    ];

    const onSelectTerm = vi.fn();

    await act(async () => {
      root!.render(
        <TermHighlightedText
          text={text}
          spans={spans}
          selectedTerm="dantrolene"
          onSelectTerm={onSelectTerm}
          className="reading-copy"
        />,
      );
    });

    expect(container!.textContent).toBe(text);
    expect(container!.querySelector('script')).toBeNull();

    const termButtons = Array.from(
      container!.querySelectorAll('button.term-link'),
    ) as HTMLButtonElement[];
    expect(termButtons).toHaveLength(2);
    expect(termButtons[0].textContent).toBe('Đường thở khó');
    expect(termButtons[0].classList.contains('is-selected')).toBe(false);
    expect(termButtons[1].textContent).toBe('Dantrolene');
    expect(termButtons[1].classList.contains('is-selected')).toBe(true);

    await act(async () => {
      termButtons[0].click();
      termButtons[1].click();
    });

    expect(onSelectTerm).toHaveBeenCalledTimes(2);
    expect(onSelectTerm).toHaveBeenNthCalledWith(1, 'đường thở khó');
    expect(onSelectTerm).toHaveBeenNthCalledWith(2, 'dantrolene');
  });

  it('skips_out_of_bounds_or_overlapping_spans_safely', async () => {
    const text = 'Đánh giá đường thở khó trước khởi mê.';
    const firstStart = text.indexOf('đường thở');
    const shortEnd = firstStart + 'đường thở'.length;
    const longEnd = firstStart + 'đường thở khó'.length;
    const overlapStart = firstStart + 6;
    const overlapEnd = overlapStart + 'thở khó'.length;

    const spans: MatchedTermSpan[] = [
      {
        startUtf16: -4,
        endUtf16: 4,
        matchedText: 'bad-negative',
        canonicalTerm: 'bad-negative',
        evidenceCount: 1,
      },
      {
        startUtf16: firstStart,
        endUtf16: shortEnd,
        matchedText: 'đường thở',
        canonicalTerm: 'đường thở',
        evidenceCount: 1,
      },
      {
        startUtf16: firstStart,
        endUtf16: longEnd,
        matchedText: 'đường thở khó',
        canonicalTerm: 'đường thở khó',
        evidenceCount: 2,
      },
      {
        startUtf16: overlapStart,
        endUtf16: overlapEnd,
        matchedText: 'thở khó',
        canonicalTerm: 'thở khó',
        evidenceCount: 1,
      },
      {
        startUtf16: 12,
        endUtf16: 12,
        matchedText: '',
        canonicalTerm: 'empty',
        evidenceCount: 1,
      },
      {
        startUtf16: text.length - 3,
        endUtf16: text.length + 10,
        matchedText: 'oob',
        canonicalTerm: 'oob',
        evidenceCount: 1,
      },
    ];

    const onSelectTerm = vi.fn();

    await act(async () => {
      root!.render(
        <TermHighlightedText
          text={text}
          spans={spans}
          onSelectTerm={onSelectTerm}
        />,
      );
    });

    expect(container!.textContent).toBe(text);
    const termButtons = Array.from(
      container!.querySelectorAll('button.term-link'),
    ) as HTMLButtonElement[];
    expect(termButtons).toHaveLength(1);
    expect(termButtons[0].textContent).toBe('đường thở khó');

    await act(async () => {
      termButtons[0].click();
    });
    expect(onSelectTerm).toHaveBeenCalledWith('đường thở khó');
  });

  it('RM-16d2 · TermInspectorCard dùng .ash-btn min-h-touch, 0 lớp nút cũ, 0 md:min-h-* và 0 nút primary cạnh tranh', async () => {
    const items: TermEvidenceItem[] = [
      {
        sourceKind: 'highlightTag',
        sourceId: 'hl-1',
        bookId: 'book-1',
        bookTitle: 'Miller',
        pageIndex: 12,
        highlightId: 'hl-1',
        quoteText: 'Liều nạp Dantrolene 2,5 mg/kg.',
        noteText: 'Tiêm tĩnh mạch nhanh.',
        extraContext: null,
        updatedMs: 1000,
      },
      {
        sourceKind: 'bookmark',
        sourceId: 'bm-1',
        bookId: 'book-1',
        bookTitle: 'Miller',
        pageIndex: 14,
        highlightId: null,
        quoteText: 'Chuẩn bị dung dịch pha.',
        noteText: '',
        extraContext: null,
        updatedMs: 2000,
      },
    ];

    await act(async () => {
      root!.render(
        <TermInspectorCard
          term="Dantrolene"
          items={items}
          onOpenEvidence={vi.fn()}
          onOpenInLibrary={vi.fn()}
          onCreateFlashcardFromTerm={vi.fn()}
          onClose={vi.fn()}
        />,
      );
    });

    expect(container!.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn')).toHaveLength(0);
    expect(container!.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(0);
    const buttons = Array.from(container!.querySelectorAll<HTMLButtonElement>('button'));
    expect(buttons.length).toBeGreaterThanOrEqual(7);
    for (const btn of buttons) {
      expect(btn.className).toContain('ash-btn');
      expect(btn.className).toContain('min-h-touch');
      expect(btn.className).not.toMatch(/min-h-12|\bmd:(?:min-)?h-|disabled:opacity-/);
    }
    const closeBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Đóng bảng thuật ngữ"]')!;
    expect(closeBtn.dataset.size).toBe('icon');
    expect(closeBtn.className).toContain('min-w-12');
  });

  it('RM-16d2 · nhánh rỗng TermInspectorCard (Tạo Flashcard + nút Đóng) chuẩn .ash-btn và gọi callback', async () => {
    const onCreate = vi.fn();
    await act(async () => {
      root!.render(
        <TermInspectorCard
          term="Dantrolene"
          items={[]}
          onOpenEvidence={vi.fn()}
          onCreateFlashcardFromTerm={onCreate}
          onClose={vi.fn()}
        />,
      );
    });

    expect(container!.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn')).toHaveLength(0);
    expect(container!.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(0);

    const createBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Tạo Flashcard'),
    )!;
    expect(createBtn.className).toContain('ash-btn');
    expect(createBtn.className).toContain('min-h-touch');
    expect(createBtn.dataset.variant).toBe('secondary');
    expect(createBtn.dataset.size).toBe('sm');
    expect(createBtn.className).not.toMatch(/min-h-12|\bmd:(?:min-)?h-|disabled:opacity-/);

    await act(async () => {
      createBtn.click();
    });
    expect(onCreate).toHaveBeenCalledWith('Dantrolene');

    const closeBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Đóng bảng thuật ngữ"]')!;
    expect(closeBtn.dataset.size).toBe('icon');
    expect(closeBtn.className).toContain('min-h-touch');
    expect(closeBtn.className).toContain('min-w-12');
  });
});
