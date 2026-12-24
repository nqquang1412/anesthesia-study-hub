import { buildSvgMediaUrl } from '../../lib/protocol';
import {
  ashApi,
  type MatchedTermSpan,
  type PreviousAttemptDto,
  type SrsRating,
  type SrsRatingCode,
  type StudySessionItemNavDto,
} from '../../lib/tauriApi';

export type WorkbenchViewMode = 'setup' | 'session' | 'quickPreview';

export function makeSrsOverrideKey(
  sessionId: string | null | undefined,
  sessionItemId: number | null | undefined,
  lastLogId: string | null | undefined,
): string | null {
  return sessionId && sessionItemId != null && lastLogId
    ? `${sessionId}:${sessionItemId}:${lastLogId}`
    : null;
}

export const LONG_STEM_THRESHOLD = 260;

export function isLongStem(stem: string): boolean {
  return stem.trim().length > LONG_STEM_THRESHOLD;
}

export function formatPreviousAttemptVi(
  prev: PreviousAttemptDto | null | undefined,
  options: readonly { ordinal: number; optionLabel?: string | null }[],
  currentPickedOrdinal: number | null,
  currentIsCorrect: boolean | null,
  referenceDate: Date = new Date(),
): string | null {
  if (!prev || !Number.isFinite(prev.submittedEpochMs)) {
    return null;
  }
  const d = new Date(prev.submittedEpochMs);
  if (Number.isNaN(d.getTime())) {
    return null;
  }
  const sameYear = d.getFullYear() === referenceDate.getFullYear();
  const dateText = sameYear
    ? `${d.getDate()}/${d.getMonth() + 1}`
    : `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;

  if (prev.selectedOptionOrdinal === null) {
    return `Lần trước, ${dateText}, bạn bỏ trống.`;
  }

  const matchedIdx = options.findIndex((opt) => opt.ordinal === prev.selectedOptionOrdinal);
  if (matchedIdx < 0) {
    if (!prev.isCorrect && currentIsCorrect === true) {
      return `Lần trước, ${dateText}, bạn chọn phương án #${prev.selectedOptionOrdinal}. Lần này bạn đã sửa được.`;
    }
    return `Lần trước, ${dateText}, bạn chọn phương án #${prev.selectedOptionOrdinal}.`;
  }
  const prevLetter = formatOptionLetter(options[matchedIdx], matchedIdx);

  if (!prev.isCorrect && prev.selectedOptionOrdinal === currentPickedOrdinal && currentIsCorrect === false) {
    return `Lần trước, ${dateText}, bạn cũng chọn ${prevLetter}. Hãy đọc kỹ vì sao ${prevLetter} chưa đúng.`;
  }
  if (!prev.isCorrect && currentIsCorrect === true) {
    return `Lần trước, ${dateText}, bạn chọn ${prevLetter}. Lần này bạn đã sửa được.`;
  }
  return `Lần trước, ${dateText}, bạn chọn ${prevLetter}.`;
}

const WORD_CHAR_RE = /[\p{L}\p{N}]/u;

export function buildRationaleTermSpans(
  rationale: string,
  sourceSpans: readonly MatchedTermSpan[],
): MatchedTermSpan[] {
  if (!rationale || sourceSpans.length === 0) {
    return [];
  }
  const uniqueTerms = new Map<string, { needle: string; canonicalTerm: string; evidenceCount: number }>();
  for (const span of sourceSpans) {
    const raw = (span.matchedText || span.canonicalTerm).trim();
    if (!raw) continue;
    const key = raw.normalize('NFC').toLowerCase();
    if (!uniqueTerms.has(key)) {
      uniqueTerms.set(key, {
        needle: key,
        canonicalTerm: span.canonicalTerm,
        evidenceCount: span.evidenceCount,
      });
    }
  }
  if (uniqueTerms.size === 0) {
    return [];
  }

  const orderedTerms = Array.from(uniqueTerms.values()).sort((a, b) => b.needle.length - a.needle.length);
  const normChars: string[] = [];
  const origStarts: number[] = [];
  const origEnds: number[] = [];
  for (let i = 0; i < rationale.length; ) {
    const start = i;
    const cp = rationale.codePointAt(i)!;
    i += cp > 0xffff ? 2 : 1;
    while (i < rationale.length) {
      const nextCp = rationale.codePointAt(i)!;
      if (!/^\p{M}$/u.test(String.fromCodePoint(nextCp))) break;
      i += nextCp > 0xffff ? 2 : 1;
    }
    const piece = rationale.slice(start, i).normalize('NFC').toLowerCase();
    for (let k = 0; k < piece.length; k += 1) {
      normChars.push(piece[k]);
      origStarts.push(start);
      origEnds.push(i);
    }
  }
  const normText = normChars.join('');
  const found: MatchedTermSpan[] = [];

  for (const term of orderedTerms) {
    let from = 0;
    while (from <= normText.length - term.needle.length) {
      const idx = normText.indexOf(term.needle, from);
      if (idx === -1) break;
      const endNorm = idx + term.needle.length;
      const startUtf16 = origStarts[idx];
      const endUtf16 = origEnds[endNorm - 1];
      const before = startUtf16 > 0 ? rationale[startUtf16 - 1] : '';
      const after = endUtf16 < rationale.length ? rationale[endUtf16] : '';
      const needleStartsWord = WORD_CHAR_RE.test(term.needle[0] ?? '');
      const needleEndsWord = WORD_CHAR_RE.test(term.needle[term.needle.length - 1] ?? '');
      const leftOk = !needleStartsWord || !before || !WORD_CHAR_RE.test(before);
      const rightOk = !needleEndsWord || !after || !WORD_CHAR_RE.test(after);
      if (leftOk && rightOk && endUtf16 > startUtf16) {
        found.push({
          startUtf16,
          endUtf16,
          matchedText: rationale.slice(startUtf16, endUtf16),
          canonicalTerm: term.canonicalTerm,
          evidenceCount: term.evidenceCount,
        });
      }
      from = idx + 1;
    }
  }

  found.sort((a, b) => a.startUtf16 - b.startUtf16 || b.endUtf16 - a.endUtf16);
  const accepted: MatchedTermSpan[] = [];
  let cursor = 0;
  for (const span of found) {
    if (span.startUtf16 < cursor) continue;
    accepted.push(span);
    cursor = span.endUtf16;
  }
  return accepted;
}

export type NavStripEntry =
  | { kind: 'item'; index: number }
  | { kind: 'gap'; direction: 'prev' | 'next'; targetIndex: number };

export function computeNavWindow(total: number, currentIndex: number, maxSlots = 15): NavStripEntry[] {
  if (total <= 0) return [];
  const clamped = Math.max(0, Math.min(total - 1, currentIndex));
  const limit = Math.max(3, Math.floor(maxSlots));
  if (total <= limit) {
    return Array.from({ length: total }, (_, index) => ({ kind: 'item', index }));
  }

  if (limit === 3) {
    if (clamped === 0) {
      return [
        { kind: 'item', index: 0 },
        { kind: 'gap', direction: 'next', targetIndex: 1 },
        { kind: 'item', index: total - 1 },
      ];
    }
    if (clamped === total - 1) {
      return [
        { kind: 'item', index: 0 },
        { kind: 'gap', direction: 'prev', targetIndex: total - 2 },
        { kind: 'item', index: total - 1 },
      ];
    }
    return [
      { kind: 'gap', direction: 'prev', targetIndex: clamped - 1 },
      { kind: 'item', index: clamped },
      { kind: 'gap', direction: 'next', targetIndex: clamped + 1 },
    ];
  }

  if (limit === 4) {
    if (clamped <= 1) {
      return [
        { kind: 'item', index: 0 },
        { kind: 'item', index: 1 },
        { kind: 'gap', direction: 'next', targetIndex: 2 },
        { kind: 'item', index: total - 1 },
      ];
    }
    if (clamped >= total - 2) {
      return [
        { kind: 'item', index: 0 },
        { kind: 'gap', direction: 'prev', targetIndex: total - 3 },
        { kind: 'item', index: total - 2 },
        { kind: 'item', index: total - 1 },
      ];
    }
    return [
      { kind: 'gap', direction: 'prev', targetIndex: clamped - 1 },
      { kind: 'item', index: clamped },
      { kind: 'gap', direction: 'next', targetIndex: clamped + 1 },
      { kind: 'item', index: total - 1 },
    ];
  }

  // Luôn giữ câu đầu (0), câu cuối (total - 1) và tổng số phần tử <= limit.
  const singleGapSpan = limit - 3; // [0] + inner + [gap] + [last]
  if (clamped <= singleGapSpan - 1) {
    const end = Math.max(1, singleGapSpan);
    const entries: NavStripEntry[] = [];
    for (let i = 0; i <= end; i += 1) {
      entries.push({ kind: 'item', index: i });
    }
    entries.push({ kind: 'gap', direction: 'next', targetIndex: Math.min(total - 1, end + 1) });
    entries.push({ kind: 'item', index: total - 1 });
    return entries;
  }

  if (clamped >= total - singleGapSpan) {
    const start = Math.min(total - 2, total - 1 - singleGapSpan);
    const entries: NavStripEntry[] = [
      { kind: 'item', index: 0 },
      { kind: 'gap', direction: 'prev', targetIndex: Math.max(0, start - 1) },
    ];
    for (let i = start; i < total; i += 1) {
      entries.push({ kind: 'item', index: i });
    }
    return entries;
  }

  const middleSlots = Math.max(1, limit - 4); // [0] + [gap] + middle + [gap] + [last]
  const leftRadius = Math.floor((middleSlots - 1) / 2);
  let start = Math.max(1, clamped - leftRadius);
  let end = Math.min(total - 2, start + middleSlots - 1);
  if (end - start + 1 < middleSlots) {
    start = Math.max(1, end - middleSlots + 1);
  }

  const entries: NavStripEntry[] = [
    { kind: 'item', index: 0 },
    { kind: 'gap', direction: 'prev', targetIndex: Math.max(0, start - 1) },
  ];
  for (let i = start; i <= end; i += 1) {
    entries.push({ kind: 'item', index: i });
  }
  entries.push({ kind: 'gap', direction: 'next', targetIndex: Math.min(total - 1, end + 1) });
  entries.push({ kind: 'item', index: total - 1 });
  return entries;
}

export type QuestionNavStatus =
  | 'pending'
  | 'draft'
  | 'answered'
  | 'correct'
  | 'wrong'
  | 'unanswered'
  | 'locked';

export function resolveQuestionNavStatus(
  item: StudySessionItemNavDto,
  showResult: boolean,
  hasSelection: boolean,
): QuestionNavStatus {
  if (item.isLocked) return 'locked';
  if (showResult) {
    if (item.isUnanswered || (item.isUnanswered === null && item.isCorrect === null)) {
      return 'unanswered';
    }
    if (item.isCorrect !== null) {
      return item.isCorrect ? 'correct' : 'wrong';
    }
  }
  if (item.isSubmitted) return 'answered';
  if (hasSelection || item.hasDraft || item.draftOptionOrdinal !== null) return 'draft';
  return 'pending';
}

export const RATING_ORDER: readonly SrsRating[] = ['again', 'hard', 'good', 'easy'];
export const RATING_LABELS_VI: Record<SrsRating, string> = {
  again: 'Lại',
  hard: 'Khó',
  good: 'Tốt',
  easy: 'Dễ',
};

export const OPTION_LETTERS = ['A', 'B', 'C', 'D'] as const;

export function formatOptionLetter(
  opt: { ordinal: number; optionLabel?: string | null },
  fallbackIndex: number,
): string {
  const raw = opt.optionLabel?.trim();
  if (raw) {
    return raw;
  }
  return OPTION_LETTERS[fallbackIndex] ?? String(opt.ordinal);
}

export function splitCitationSources(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  const parts: string[] = [];
  let parenDepth = 0;
  let start = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (ch === ';' && parenDepth === 0) {
      const piece = trimmed.slice(start, i).trim();
      if (piece) {
        parts.push(piece);
      }
      start = i + 1;
    }
  }
  const tail = trimmed.slice(start).trim();
  if (tail) {
    parts.push(tail);
  }
  return parts;
}

export function splitDiscrepancyNote(
  rawText: string,
  termSpans: readonly MatchedTermSpan[],
): {
  mainText: string;
  mainSpans: MatchedTermSpan[];
  discrepancyText: string | null;
  discrepancySpans: MatchedTermSpan[];
} {
  const MARKER = '[LệchNguồn]';
  const markerIdx = rawText.indexOf(MARKER);
  if (markerIdx < 0) {
    return {
      mainText: rawText,
      mainSpans: [...termSpans],
      discrepancyText: null,
      discrepancySpans: [],
    };
  }
  const mainRaw = rawText.slice(0, markerIdx);
  const mainText = mainRaw.trimEnd();
  const afterRaw = rawText.slice(markerIdx + MARKER.length);
  const leadingWs = afterRaw.length - afterRaw.trimStart().length;
  const noteStart = markerIdx + MARKER.length + leadingWs;
  const discrepancyText = afterRaw.trim();

  const mainSpans = termSpans.filter((sp) => sp.endUtf16 <= mainText.length);
  const discrepancySpans = discrepancyText
    ? termSpans
        .filter(
          (sp) =>
            sp.startUtf16 >= noteStart && sp.endUtf16 <= noteStart + discrepancyText.length,
        )
        .map((sp) => ({
          ...sp,
          startUtf16: sp.startUtf16 - noteStart,
          endUtf16: sp.endUtf16 - noteStart,
        }))
    : [];

  return {
    mainText,
    mainSpans,
    discrepancyText: discrepancyText || null,
    discrepancySpans,
  };
}

export function ratingToCode(rating: SrsRating): SrsRatingCode {
  switch (rating) {
    case 'again':
      return 1;
    case 'hard':
      return 2;
    case 'good':
      return 3;
    case 'easy':
      return 4;
  }
}

export function codeToRating(code: number): SrsRating {
  return RATING_ORDER[Math.min(3, Math.max(0, Math.trunc(code) - 1))];
}

export function describeAdvisedReason(reasonCode: string): string {
  switch (reasonCode) {
    case 'unanswered':
      return 'Chưa trả lời · gợi ý Lại';
    case 'incorrect':
      return 'Đáp án chưa đúng · gợi ý Lại';
    case 'flagged_correct':
      return 'Đã gắn cờ xem lại · gợi ý Khó';
    case 'too_fast_for_easy':
      return 'Thời gian đọc < 1,5 giây · giữ mức Tốt';
    case 'fast_confident_recall':
      return 'Nhớ nhanh và chắc chắn · gợi ý Dễ';
    case 'slow_recall':
      return 'Thời gian suy luận dài · gợi ý Khó';
    case 'standard_correct':
      return 'Trả lời chuẩn xác · gợi ý Tốt';
    default:
      return reasonCode;
  }
}

export const DIVIDER = 12;
export const MIN_QUESTION = 440;
export const MIN_SOURCE = 460;
export const MIN_SPLIT = MIN_QUESTION + DIVIDER + MIN_SOURCE;

// Tỷ lệ luôn tính cho đề, kể cả sau khi đổi bên. Clamp chỉ ảnh hưởng
// kích thước hiển thị, không ghi đè lựa chọn khi cửa sổ bị thu hẹp.
export function splitLayout(host: number, percent: number) {
  const available = host - DIVIDER;
  const max = available - MIN_SOURCE;
  const question = Math.max(MIN_QUESTION, Math.min(max, Math.round(available * percent / 100)));
  return { available, max, question, source: available - question, canResize: max > MIN_QUESTION };
}

export function closeBookSafely(bookId: string): void {
  if (typeof ashApi.libraryCloseBook !== 'function') {
    return;
  }
  void Promise.resolve(ashApi.libraryCloseBook(bookId)).catch(() => {});
}

export function safeBuildSvgUrl(sha256: string): { url: string | null; error: string | null } {
  try {
    return { url: buildSvgMediaUrl(sha256, 1000), error: null };
  } catch (err) {
    return { url: null, error: String(err) };
  }
}

export function formatCountdownMs(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function makeOverrideIdempotencyKey(logId: string, ratingCode: number, seq: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `override:${logId}:${ratingCode}:${crypto.randomUUID()}`;
  }
  return `override:${logId}:${ratingCode}:${Date.now()}:${seq}`;
}
