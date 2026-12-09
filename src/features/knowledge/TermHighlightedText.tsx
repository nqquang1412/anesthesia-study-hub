import { type ReactNode } from 'react';
import { type MatchedTermSpan } from '../../lib/tauriApi';

export interface TermHighlightedTextProps {
  text: string;
  spans: MatchedTermSpan[];
  selectedTerm?: string | null;
  onSelectTerm: (canonicalTerm: string) => void;
  className?: string;
}

export function TermHighlightedText({
  text,
  spans,
  selectedTerm = null,
  onSelectTerm,
  className,
}: TermHighlightedTextProps) {
  if (!text) {
    return <span className={className} />;
  }

  if (!spans || spans.length === 0) {
    return <span className={className}>{text}</span>;
  }

  const sorted = [...spans].sort(
    (a, b) => a.startUtf16 - b.startUtf16 || b.endUtf16 - a.endUtf16,
  );

  const normalizedSelected = selectedTerm ? selectedTerm.trim().toLowerCase() : null;
  const nodes: ReactNode[] = [];
  let cursor = 0;

  for (const span of sorted) {
    if (!Number.isInteger(span.startUtf16) || !Number.isInteger(span.endUtf16)) {
      continue;
    }
    if (
      span.startUtf16 < cursor ||
      span.endUtf16 <= span.startUtf16 ||
      span.endUtf16 > text.length
    ) {
      continue;
    }

    if (span.startUtf16 > cursor) {
      nodes.push(text.slice(cursor, span.startUtf16));
    }

    const label = text.slice(span.startUtf16, span.endUtf16);
    const isSelected =
      normalizedSelected !== null &&
      normalizedSelected === span.canonicalTerm.trim().toLowerCase();

    nodes.push(
      <button
        key={`term-${span.startUtf16}-${span.endUtf16}-${span.canonicalTerm}`}
        type="button"
        className={`term-link${isSelected ? ' is-selected' : ''}`}
        data-canonical-term={span.canonicalTerm}
        data-evidence-count={span.evidenceCount}
        aria-pressed={isSelected}
        onClick={() => onSelectTerm(span.canonicalTerm)}
      >
        {label}
      </button>,
    );

    cursor = span.endUtf16;
  }

  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }

  return <span className={className}>{nodes}</span>;
}
