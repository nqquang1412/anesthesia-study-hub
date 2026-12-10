import { type ReactNode } from 'react';
import { type MatchedTermSpan } from '../../lib/tauriApi';

export interface ClinicalTextProps {
  text: string;
  keyInfoPhrases?: readonly string[];
  showClues?: boolean;
  termSpans?: readonly MatchedTermSpan[];
  selectedTerm?: string | null;
  onSelectTerm: (canonicalTerm: string) => void;
  className?: string;
}

interface TextRange {
  start: number;
  end: number;
}

const COMBINING_MARK_RE = /^\p{M}$/u;

function buildNormalizedClusterMap(text: string): {
  normText: string;
  startBoundaryOrig: Map<number, number>;
  endBoundaryOrig: Map<number, number>;
} {
  let normText = '';
  const startBoundaryOrig = new Map<number, number>();
  const endBoundaryOrig = new Map<number, number>();

  let i = 0;
  while (i < text.length) {
    const clusterStart = i;
    const cp = text.codePointAt(i)!;
    i += cp > 0xffff ? 2 : 1;

    while (i < text.length) {
      const nextCp = text.codePointAt(i)!;
      if (!COMBINING_MARK_RE.test(String.fromCodePoint(nextCp))) {
        break;
      }
      i += nextCp > 0xffff ? 2 : 1;
    }

    const clusterEnd = i;
    const normPiece = text.slice(clusterStart, clusterEnd).normalize('NFC').toLowerCase();
    const normStart = normText.length;
    normText += normPiece;
    const normEnd = normText.length;

    startBoundaryOrig.set(normStart, clusterStart);
    endBoundaryOrig.set(normEnd, clusterEnd);
  }

  return { normText, startBoundaryOrig, endBoundaryOrig };
}

function mergeRanges(ranges: TextRange[]): TextRange[] {
  if (ranges.length === 0) {
    return [];
  }
  const sorted = [...ranges].sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: TextRange[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i += 1) {
    const next = sorted[i];
    const last = merged[merged.length - 1];
    if (next.start <= last.end) {
      last.end = Math.max(last.end, next.end);
    } else {
      merged.push({ ...next });
    }
  }
  return merged;
}

function findClueRanges(text: string, phrases: readonly string[]): TextRange[] {
  const uniqueNormPhrases: string[] = [];
  const seen = new Set<string>();
  for (const phrase of phrases) {
    const norm = phrase.trim().normalize('NFC').toLowerCase();
    if (norm.length > 0 && !seen.has(norm)) {
      seen.add(norm);
      uniqueNormPhrases.push(norm);
    }
  }

  if (uniqueNormPhrases.length === 0) {
    return [];
  }

  const { normText, startBoundaryOrig, endBoundaryOrig } = buildNormalizedClusterMap(text);
  const found: TextRange[] = [];

  for (const normPhrase of uniqueNormPhrases) {
    let searchFrom = 0;
    while (searchFrom <= normText.length - normPhrase.length) {
      const idx = normText.indexOf(normPhrase, searchFrom);
      if (idx === -1) {
        break;
      }
      const origStart = startBoundaryOrig.get(idx);
      const origEnd = endBoundaryOrig.get(idx + normPhrase.length);
      if (origStart !== undefined && origEnd !== undefined && origEnd > origStart) {
        found.push({ start: origStart, end: origEnd });
      }
      searchFrom = idx + 1;
    }
  }

  return mergeRanges(found);
}

function normalizeTermSpans(textLength: number, spans: readonly MatchedTermSpan[]): MatchedTermSpan[] {
  const sorted = [...spans].sort(
    (a, b) => a.startUtf16 - b.startUtf16 || b.endUtf16 - a.endUtf16,
  );
  const accepted: MatchedTermSpan[] = [];
  let cursor = 0;

  for (const span of sorted) {
    if (!Number.isInteger(span.startUtf16) || !Number.isInteger(span.endUtf16)) {
      continue;
    }
    if (
      span.startUtf16 < cursor ||
      span.endUtf16 <= span.startUtf16 ||
      span.endUtf16 > textLength
    ) {
      continue;
    }
    accepted.push(span);
    cursor = span.endUtf16;
  }

  return accepted;
}

function splitCluesAtPartialTermBoundaries(
  clues: readonly TextRange[],
  terms: readonly MatchedTermSpan[],
): TextRange[] {
  const result: TextRange[] = [];

  for (const clue of clues) {
    const cutPoints = new Set<number>([clue.start, clue.end]);
    for (const term of terms) {
      const termFullyInsideClue = clue.start <= term.startUtf16 && term.endUtf16 <= clue.end;
      if (termFullyInsideClue) {
        continue;
      }
      if (term.startUtf16 > clue.start && term.startUtf16 < clue.end) {
        cutPoints.add(term.startUtf16);
      }
      if (term.endUtf16 > clue.start && term.endUtf16 < clue.end) {
        cutPoints.add(term.endUtf16);
      }
    }

    const sortedCuts = Array.from(cutPoints).sort((a, b) => a - b);
    for (let i = 0; i < sortedCuts.length - 1; i += 1) {
      const start = sortedCuts[i];
      const end = sortedCuts[i + 1];
      if (end > start) {
        result.push({ start, end });
      }
    }
  }

  return result;
}

export function ClinicalText({
  text,
  keyInfoPhrases = [],
  showClues = false,
  termSpans = [],
  selectedTerm = null,
  onSelectTerm,
  className,
}: ClinicalTextProps) {
  if (!text) {
    return <span className={className} />;
  }

  const acceptedTerms = normalizeTermSpans(text.length, termSpans);
  const rawClues = showClues && keyInfoPhrases.length > 0 ? findClueRanges(text, keyInfoPhrases) : [];
  const alignedClues = splitCluesAtPartialTermBoundaries(rawClues, acceptedTerms);

  if (acceptedTerms.length === 0 && alignedClues.length === 0) {
    return <span className={className}>{text}</span>;
  }

  const normalizedSelected = selectedTerm ? selectedTerm.trim().toLowerCase() : null;

  const isInsideAnyTerm = (range: TextRange): boolean =>
    acceptedTerms.some(
      (term) =>
        term.startUtf16 <= range.start &&
        range.end <= term.endUtf16 &&
        !(range.start === term.startUtf16 && range.end === term.endUtf16),
    );

  const outerClues: TextRange[] = [];
  const innerClues: TextRange[] = [];
  for (const clue of alignedClues) {
    if (isInsideAnyTerm(clue)) {
      innerClues.push(clue);
    } else {
      outerClues.push(clue);
    }
  }

  const renderTermChildren = (term: MatchedTermSpan): ReactNode[] => {
    const termClues = innerClues.filter(
      (c) => c.start >= term.startUtf16 && c.end <= term.endUtf16,
    );
    if (termClues.length === 0) {
      return [text.slice(term.startUtf16, term.endUtf16)];
    }

    const nodes: ReactNode[] = [];
    let cursor = term.startUtf16;
    for (const clue of termClues) {
      if (clue.start > cursor) {
        nodes.push(text.slice(cursor, clue.start));
      }
      nodes.push(
        <mark key={`inner-clue-${clue.start}-${clue.end}`} className="clue-mark">
          {text.slice(clue.start, clue.end)}
        </mark>,
      );
      cursor = clue.end;
    }
    if (cursor < term.endUtf16) {
      nodes.push(text.slice(cursor, term.endUtf16));
    }
    return nodes;
  };

  const renderRangeWithTerms = (rangeStart: number, rangeEnd: number): ReactNode[] => {
    const nodes: ReactNode[] = [];
    let cursor = rangeStart;

    for (const term of acceptedTerms) {
      if (term.endUtf16 <= rangeStart || term.startUtf16 >= rangeEnd) {
        continue;
      }
      if (term.startUtf16 > cursor) {
        nodes.push(text.slice(cursor, term.startUtf16));
      }

      const isSelected =
        normalizedSelected !== null &&
        normalizedSelected === term.canonicalTerm.trim().toLowerCase();

      nodes.push(
        <button
          key={`term-${term.startUtf16}-${term.endUtf16}-${term.canonicalTerm}`}
          type="button"
          className={`term-link${isSelected ? ' is-selected' : ''}`}
          data-canonical-term={term.canonicalTerm}
          data-evidence-count={term.evidenceCount}
          aria-pressed={isSelected}
          onClick={() => onSelectTerm(term.canonicalTerm)}
        >
          {renderTermChildren(term)}
        </button>,
      );

      cursor = term.endUtf16;
    }

    if (cursor < rangeEnd) {
      nodes.push(text.slice(cursor, rangeEnd));
    }
    return nodes;
  };

  const rootNodes: ReactNode[] = [];
  let rootCursor = 0;

  for (const clue of outerClues) {
    if (clue.start > rootCursor) {
      rootNodes.push(...renderRangeWithTerms(rootCursor, clue.start));
    }
    rootNodes.push(
      <mark key={`outer-clue-${clue.start}-${clue.end}`} className="clue-mark">
        {renderRangeWithTerms(clue.start, clue.end)}
      </mark>,
    );
    rootCursor = clue.end;
  }

  if (rootCursor < text.length) {
    rootNodes.push(...renderRangeWithTerms(rootCursor, text.length));
  }

  return <span className={className}>{rootNodes}</span>;
}
