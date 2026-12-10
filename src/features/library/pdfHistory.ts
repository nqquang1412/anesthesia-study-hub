import type { LibraryBookmark, LibraryHighlight } from '../../lib/tauriApi';

export const MAX_PDF_HISTORY_DEPTH = 50;

export type PdfHistoryEntry =
  | { kind: 'highlight-create'; highlight: LibraryHighlight }
  | { kind: 'highlight-update'; before: LibraryHighlight; after: LibraryHighlight }
  | { kind: 'highlight-delete'; highlight: LibraryHighlight }
  | { kind: 'bookmark-create'; bookmark: LibraryBookmark }
  | { kind: 'bookmark-update'; before: LibraryBookmark; after: LibraryBookmark }
  | { kind: 'bookmark-delete'; bookmark: LibraryBookmark };

/** Appends a history entry while bounding stack length to the newest `maxDepth` items. */
export function pushHistoryEntry(
  stack: readonly PdfHistoryEntry[],
  entry: PdfHistoryEntry,
  maxDepth = MAX_PDF_HISTORY_DEPTH,
): PdfHistoryEntry[] {
  if (maxDepth <= 0) {
    return [];
  }
  const next = [...stack, entry];
  return next.length > maxDepth ? next.slice(next.length - maxDepth) : next;
}

/** Replaces `oldId` with `newId` across highlight history entries after recreating a deleted item. */
export function remapHighlightIdInHistory(
  stack: readonly PdfHistoryEntry[],
  oldId: string,
  newId: string,
): PdfHistoryEntry[] {
  if (oldId === newId) {
    return [...stack];
  }
  return stack.map((entry) => {
    if (entry.kind === 'highlight-create' || entry.kind === 'highlight-delete') {
      if (entry.highlight.id === oldId) {
        return { ...entry, highlight: { ...entry.highlight, id: newId } };
      }
      return entry;
    }
    if (entry.kind === 'highlight-update') {
      const matchBefore = entry.before.id === oldId;
      const matchAfter = entry.after.id === oldId;
      if (matchBefore || matchAfter) {
        return {
          ...entry,
          before: matchBefore ? { ...entry.before, id: newId } : entry.before,
          after: matchAfter ? { ...entry.after, id: newId } : entry.after,
        };
      }
      return entry;
    }
    return entry;
  });
}

/** Replaces `oldId` with `newId` across bookmark history entries after recreating a deleted item. */
export function remapBookmarkIdInHistory(
  stack: readonly PdfHistoryEntry[],
  oldId: string,
  newId: string,
): PdfHistoryEntry[] {
  if (oldId === newId) {
    return [...stack];
  }
  return stack.map((entry) => {
    if (entry.kind === 'bookmark-create' || entry.kind === 'bookmark-delete') {
      if (entry.bookmark.id === oldId) {
        return { ...entry, bookmark: { ...entry.bookmark, id: newId } };
      }
      return entry;
    }
    if (entry.kind === 'bookmark-update') {
      const matchBefore = entry.before.id === oldId;
      const matchAfter = entry.after.id === oldId;
      if (matchBefore || matchAfter) {
        return {
          ...entry,
          before: matchBefore ? { ...entry.before, id: newId } : entry.before,
          after: matchAfter ? { ...entry.after, id: newId } : entry.after,
        };
      }
      return entry;
    }
    return entry;
  });
}
