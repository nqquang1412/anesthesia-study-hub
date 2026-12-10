import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type MatchedTermSpan } from '../../lib/tauriApi';
import { ClinicalText } from './ClinicalText';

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

describe('ClinicalText', () => {
  it('combines_overlapping_nfc_and_nfd_vietnamese_clues_with_term_spans_without_innerhtml', async () => {
    const nfdPrefix = 'Bệnh nhân tăng thân nhiệt ác tính cần truyền '.normalize('NFD');
    const nfdSuffix = ' ngay lập tức. '.normalize('NFD');
    const xssLiteral = '<script>window.__xss=1</script>';
    const text = `${nfdPrefix}Dantrolene${nfdSuffix}${xssLiteral}`;

    const dantroleneStart = text.indexOf('Dantrolene');
    const dantroleneEnd = dantroleneStart + 'Dantrolene'.length;
    const mhNfdPhrase = 'tăng thân nhiệt ác tính'.normalize('NFD');
    const mhStart = text.indexOf(mhNfdPhrase);
    const mhEnd = mhStart + mhNfdPhrase.length;

    const termSpans: MatchedTermSpan[] = [
      {
        startUtf16: mhStart,
        endUtf16: mhEnd,
        matchedText: mhNfdPhrase,
        canonicalTerm: 'tăng thân nhiệt ác tính',
        evidenceCount: 2,
      },
      {
        startUtf16: dantroleneStart,
        endUtf16: dantroleneEnd,
        matchedText: 'Dantrolene',
        canonicalTerm: 'dantrolene',
        evidenceCount: 3,
      },
    ];

    // Key clues in NFC (overlapping each other AND overlapping/enclosing termSpans)
    const keyInfoPhrases = [
      'tăng thân nhiệt',
      'thân nhiệt ác tính',
      'truyền Dantrolene ngay',
    ];

    const onSelectTerm = vi.fn();

    await act(async () => {
      root!.render(
        <ClinicalText
          text={text}
          keyInfoPhrases={keyInfoPhrases}
          showClues={true}
          termSpans={termSpans}
          selectedTerm="dantrolene"
          onSelectTerm={onSelectTerm}
          className="stem-measure reading-copy"
        />,
      );
    });

    // Zero lost characters and zero script tag injection
    expect(container!.textContent).toBe(text);
    expect(container!.querySelector('script')).toBeNull();

    const marks = Array.from(container!.querySelectorAll('mark.clue-mark'));
    expect(marks.length).toBeGreaterThanOrEqual(2);
    const markedCombinedText = marks.map((m) => m.textContent ?? '').join(' ');
    expect(markedCombinedText.normalize('NFC').toLowerCase()).toContain('tăng thân nhiệt ác tính');
    expect(markedCombinedText.normalize('NFC').toLowerCase()).toContain('truyền dantrolene ngay');

    // No duplicate term-link buttons
    const termButtons = Array.from(
      container!.querySelectorAll('button.term-link'),
    ) as HTMLButtonElement[];
    expect(termButtons).toHaveLength(2);
    expect(termButtons[0].textContent).toBe(mhNfdPhrase);
    expect(termButtons[1].textContent).toBe('Dantrolene');
    expect(termButtons[1].classList.contains('is-selected')).toBe(true);

    await act(async () => {
      termButtons[0].click();
      termButtons[1].click();
    });
    expect(onSelectTerm).toHaveBeenCalledTimes(2);
    expect(onSelectTerm).toHaveBeenNthCalledWith(1, 'tăng thân nhiệt ác tính');
    expect(onSelectTerm).toHaveBeenNthCalledWith(2, 'dantrolene');

    // Toggling showClues = false removes all <mark> elements while keeping term buttons intact
    await act(async () => {
      root!.render(
        <ClinicalText
          text={text}
          keyInfoPhrases={keyInfoPhrases}
          showClues={false}
          termSpans={termSpans}
          selectedTerm={null}
          onSelectTerm={onSelectTerm}
        />,
      );
    });

    expect(container!.textContent).toBe(text);
    expect(container!.querySelectorAll('mark')).toHaveLength(0);
    expect(container!.querySelectorAll('button.term-link')).toHaveLength(2);
  });

  it('handles_partial_overlap_and_inner_clue_without_splitting_term_button', async () => {
    const text = 'Đánh giá đường thở khó trước khởi mê bằng Sugammadex.';
    const termStart = text.indexOf('đường thở khó');
    const termEnd = termStart + 'đường thở khó'.length;

    const termSpans: MatchedTermSpan[] = [
      {
        startUtf16: termStart,
        endUtf16: termEnd,
        matchedText: 'đường thở khó',
        canonicalTerm: 'đường thở khó',
        evidenceCount: 1,
      },
    ];

    const onSelectTerm = vi.fn();

    await act(async () => {
      root!.render(
        <ClinicalText
          text={text}
          keyInfoPhrases={['giá đường', 'thở khó trước']}
          showClues={true}
          termSpans={termSpans}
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

    const marks = Array.from(container!.querySelectorAll('mark.clue-mark'));
    expect(marks.length).toBeGreaterThanOrEqual(2);
    expect(marks.map((m) => m.textContent).join('')).toBe('giá đườngthở khó trước');

    // Clue strictly inside a MatchedTermSpan stays nested inside the single term-link button
    await act(async () => {
      root!.render(
        <ClinicalText
          text={text}
          keyInfoPhrases={['thở']}
          showClues={true}
          termSpans={termSpans}
          onSelectTerm={onSelectTerm}
        />,
      );
    });
    expect(container!.textContent).toBe(text);
    const nestedButtons = Array.from(container!.querySelectorAll('button.term-link'));
    expect(nestedButtons).toHaveLength(1);
    expect(nestedButtons[0].querySelector('mark.clue-mark')?.textContent).toBe('thở');
  });
});
