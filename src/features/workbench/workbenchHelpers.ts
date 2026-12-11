import { buildSvgMediaUrl } from '../../lib/protocol';
import {
  ashApi,
  type MatchedTermSpan,
  type SrsRating,
  type SrsRatingCode,
} from '../../lib/tauriApi';

export type WorkbenchViewMode = 'setup' | 'session' | 'quickPreview';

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

export function queryIsDesktop(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  if (typeof window.matchMedia === 'function') {
    const mql = window.matchMedia('(min-width: 768px)');
    if (mql && typeof mql.matches === 'boolean') {
      return mql.matches;
    }
  }
  return window.innerWidth >= 768;
}

export function queryIsWideSplit(): boolean {
  if (typeof window === 'undefined') {
    return true;
  }
  if (typeof window.matchMedia === 'function') {
    const wideMql = window.matchMedia('(min-width: 1121px)');
    if (wideMql && wideMql.matches) {
      return true;
    }
    const desktopMql = window.matchMedia('(min-width: 768px)');
    if (desktopMql?.matches && window.innerWidth >= 1121) {
      return true;
    }
    return false;
  }
  return window.innerWidth >= 1121;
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
