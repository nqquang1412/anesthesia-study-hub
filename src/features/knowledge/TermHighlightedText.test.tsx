import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type MatchedTermSpan } from '../../lib/tauriApi';
import { TermHighlightedText } from './TermHighlightedText';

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
});
