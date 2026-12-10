export interface ClozeSegment {
  kind: 'text' | 'blank';
  text: string;
  index?: number;
  answer?: string;
  hint?: string;
}

interface ParsedMarker {
  index: number;
  answer: string;
  hint?: string;
  start: number;
  end: number;
}

function tryParseClozeMarkerAt(template: string, openIdx: number): ParsedMarker | null {
  if (!template.startsWith('{{', openIdx)) {
    return null;
  }
  const cChar = template[openIdx + 2];
  if (cChar !== 'c' && cChar !== 'C') {
    return null;
  }

  let digitEnd = openIdx + 3;
  while (digitEnd < template.length) {
    const code = template.charCodeAt(digitEnd);
    if (code < 48 || code > 57) {
      break;
    }
    digitEnd += 1;
  }
  if (digitEnd === openIdx + 3 || !template.startsWith('::', digitEnd)) {
    return null;
  }

  const index = Number.parseInt(template.slice(openIdx + 3, digitEnd), 10);
  if (!Number.isSafeInteger(index) || index < 1) {
    return null;
  }

  const bodyStart = digitEnd + 2;
  const closeIdx = template.indexOf('}}', bodyStart);
  if (closeIdx === -1) {
    return null;
  }

  const inner = template.slice(bodyStart, closeIdx);
  if (inner.includes('{{')) {
    return null;
  }

  const hintSepIdx = inner.indexOf('::');
  const rawAnswer = hintSepIdx === -1 ? inner : inner.slice(0, hintSepIdx);
  const rawHint = hintSepIdx === -1 ? undefined : inner.slice(hintSepIdx + 2);

  const answer = rawAnswer.trim().normalize('NFC');
  if (answer.length === 0) {
    return null;
  }

  const normalizedHint = rawHint?.trim().normalize('NFC');
  const hint = normalizedHint && normalizedHint.length > 0 ? normalizedHint : undefined;

  return {
    index,
    answer,
    ...(hint !== undefined ? { hint } : {}),
    start: openIdx,
    end: closeIdx + 2,
  };
}

function appendTextSegment(segments: ClozeSegment[], text: string): void {
  if (text.length === 0) {
    return;
  }
  const last = segments[segments.length - 1];
  if (last && last.kind === 'text') {
    last.text += text;
    return;
  }
  segments.push({ kind: 'text', text });
}

export function parseClozeSegments(template: string): ClozeSegment[] {
  if (template.length === 0) {
    return [];
  }

  const segments: ClozeSegment[] = [];
  let cursor = 0;

  while (cursor < template.length) {
    const openIdx = template.indexOf('{{', cursor);
    if (openIdx === -1) {
      appendTextSegment(segments, template.slice(cursor));
      break;
    }

    if (openIdx > cursor) {
      appendTextSegment(segments, template.slice(cursor, openIdx));
    }

    const marker = tryParseClozeMarkerAt(template, openIdx);
    if (!marker) {
      appendTextSegment(segments, '{{');
      cursor = openIdx + 2;
      continue;
    }

    segments.push({
      kind: 'blank',
      text: template.slice(marker.start, marker.end),
      index: marker.index,
      answer: marker.answer,
      ...(marker.hint !== undefined ? { hint: marker.hint } : {}),
    });
    cursor = marker.end;
  }

  return segments;
}

export function hasValidClozeMarkup(template: string): boolean {
  if (template.trim().length === 0) {
    return false;
  }

  let blankCount = 0;
  let cursor = 0;

  while (cursor < template.length) {
    const openIdx = template.indexOf('{{', cursor);
    if (openIdx === -1) {
      break;
    }
    const marker = tryParseClozeMarkerAt(template, openIdx);
    if (!marker) {
      return false;
    }
    blankCount += 1;
    cursor = marker.end;
  }

  return blankCount > 0;
}

export function wrapSelectionAsCloze(
  source: string,
  start: number,
  end: number,
  index?: number,
): string {
  const safeStart = Number.isFinite(start) ? Math.trunc(start) : 0;
  const safeEnd = Number.isFinite(end) ? Math.trunc(end) : 0;
  const lo = Math.max(0, Math.min(safeStart, safeEnd, source.length));
  const hi = Math.max(lo, Math.min(Math.max(safeStart, safeEnd), source.length));

  const selected = source.slice(lo, hi);
  const trimmed = selected.trim();
  if (trimmed.length === 0) {
    return source;
  }

  const leadingLen = selected.length - selected.trimStart().length;
  const trailingLen = selected.length - selected.trimEnd().length;
  const leading = selected.slice(0, leadingLen);
  const trailing = trailingLen > 0 ? selected.slice(selected.length - trailingLen) : '';

  let targetIndex: number;
  if (index !== undefined && Number.isFinite(index)) {
    targetIndex = Math.max(1, Math.trunc(index));
  } else {
    let maxExisting = 0;
    for (const seg of parseClozeSegments(source)) {
      if (seg.kind === 'blank' && seg.index !== undefined && seg.index > maxExisting) {
        maxExisting = seg.index;
      }
    }
    targetIndex = maxExisting + 1;
  }

  return `${source.slice(0, lo)}${leading}{{c${targetIndex}::${trimmed}}}${trailing}${source.slice(hi)}`;
}
