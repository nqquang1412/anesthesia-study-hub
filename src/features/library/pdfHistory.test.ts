import { describe, expect, it } from 'vitest';
import type { LibraryBookmark, LibraryHighlight } from '../../lib/tauriApi';
import {
  type PdfHistoryEntry,
  pushHistoryEntry,
  remapBookmarkIdInHistory,
  remapHighlightIdInHistory,
} from './pdfHistory';

function makeHighlight(id: string, note = 'note'): LibraryHighlight {
  return {
    id,
    bookId: 'book-1',
    pageIndex: 0,
    rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.04 }],
    colorKey: 'amber',
    quotedText: 'Propofol 2 mg/kg',
    noteText: note,
    termTags: ['Propofol'],
    createdMs: 1000,
    updatedMs: 1000,
  };
}

function makeBookmark(id: string, label = 'Trang 1'): LibraryBookmark {
  return {
    id,
    bookId: 'book-1',
    pageIndex: 0,
    label,
    createdMs: 1000,
    updatedMs: 1000,
  };
}

describe('pdfHistory', () => {
  it('caps stack length at maxDepth keeping the newest entries without mutating input', () => {
    const initial: PdfHistoryEntry[] = [
      { kind: 'highlight-create', highlight: makeHighlight('hl-1') },
      { kind: 'highlight-create', highlight: makeHighlight('hl-2') },
    ];
    const frozenSnapshot = [...initial];
    const next = pushHistoryEntry(
      initial,
      { kind: 'highlight-create', highlight: makeHighlight('hl-3') },
      2,
    );

    expect(initial).toEqual(frozenSnapshot);
    expect(next).toHaveLength(2);
    expect(next.map((e) => (e.kind === 'highlight-create' ? e.highlight.id : ''))).toEqual([
      'hl-2',
      'hl-3',
    ]);
  });

  it('remaps highlight ids across create, update, and delete entries while leaving unrelated ids untouched', () => {
    const oldHl = makeHighlight('hl-old', 'old');
    const updatedHl = makeHighlight('hl-old', 'updated');
    const unrelatedHl = makeHighlight('hl-keep', 'keep');
    const stack: PdfHistoryEntry[] = [
      { kind: 'highlight-create', highlight: oldHl },
      { kind: 'highlight-update', before: oldHl, after: updatedHl },
      { kind: 'highlight-delete', highlight: updatedHl },
      { kind: 'highlight-create', highlight: unrelatedHl },
      { kind: 'bookmark-create', bookmark: makeBookmark('bm-1') },
    ];

    const remapped = remapHighlightIdInHistory(stack, 'hl-old', 'hl-new');

    expect((stack[0] as { highlight: LibraryHighlight }).highlight.id).toBe('hl-old');
    expect((remapped[0] as { highlight: LibraryHighlight }).highlight.id).toBe('hl-new');
    expect((remapped[1] as { before: LibraryHighlight; after: LibraryHighlight }).before.id).toBe(
      'hl-new',
    );
    expect((remapped[1] as { before: LibraryHighlight; after: LibraryHighlight }).after.id).toBe(
      'hl-new',
    );
    expect((remapped[2] as { highlight: LibraryHighlight }).highlight.id).toBe('hl-new');
    expect((remapped[3] as { highlight: LibraryHighlight }).highlight.id).toBe('hl-keep');
    expect((remapped[4] as { bookmark: LibraryBookmark }).bookmark.id).toBe('bm-1');
  });

  it('remaps bookmark ids across create, update, and delete entries without affecting highlights', () => {
    const oldBm = makeBookmark('bm-old', 'Old label');
    const updatedBm = makeBookmark('bm-old', 'New label');
    const unrelatedBm = makeBookmark('bm-other', 'Other');
    const stack: PdfHistoryEntry[] = [
      { kind: 'bookmark-create', bookmark: oldBm },
      { kind: 'bookmark-update', before: oldBm, after: updatedBm },
      { kind: 'bookmark-delete', bookmark: updatedBm },
      { kind: 'bookmark-create', bookmark: unrelatedBm },
      { kind: 'highlight-create', highlight: makeHighlight('hl-1') },
    ];

    const remapped = remapBookmarkIdInHistory(stack, 'bm-old', 'bm-new');

    expect((stack[0] as { bookmark: LibraryBookmark }).bookmark.id).toBe('bm-old');
    expect((remapped[0] as { bookmark: LibraryBookmark }).bookmark.id).toBe('bm-new');
    expect((remapped[1] as { before: LibraryBookmark; after: LibraryBookmark }).before.id).toBe(
      'bm-new',
    );
    expect((remapped[1] as { before: LibraryBookmark; after: LibraryBookmark }).after.id).toBe(
      'bm-new',
    );
    expect((remapped[2] as { bookmark: LibraryBookmark }).bookmark.id).toBe('bm-new');
    expect((remapped[3] as { bookmark: LibraryBookmark }).bookmark.id).toBe('bm-other');
    expect((remapped[4] as { highlight: LibraryHighlight }).highlight.id).toBe('hl-1');
  });
});
