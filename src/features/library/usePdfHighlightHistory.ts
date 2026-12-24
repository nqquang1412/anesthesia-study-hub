import { createStoreWriter } from '../../lib/storeGeneration';
import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  ashApi,
  type LibraryBookmark,
  type LibraryHighlight,
} from '../../lib/tauriApi';
import {
  type PdfHistoryEntry,
  pushHistoryEntry,
  remapBookmarkIdInHistory,
  remapHighlightIdInHistory,
} from './pdfHistory';

export interface UsePdfHighlightHistoryOptions {
  bookId: string;
  unmountedRef: MutableRefObject<boolean>;
  bookOpenGenRef: MutableRefObject<number>;
  highlightsRef: MutableRefObject<LibraryHighlight[]>;
  bookmarksRef: MutableRefObject<LibraryBookmark[]>;
  selectedHighlightIdRef: MutableRefObject<string | null>;
  isSavingHighlightRef: MutableRefObject<boolean>;
  isSavingBookmarkRef: MutableRefObject<boolean>;
  onSelectHighlightRef: MutableRefObject<((highlightId: string | null) => void) | undefined>;
  scrollIfDifferentPageRef: MutableRefObject<(targetBookId: string, pageIndex: number) => void>;
  applyHighlightsList: (nextList: LibraryHighlight[]) => void;
  applyBookmarksList: (nextList: LibraryBookmark[]) => void;
  setSelectedHighlightId: (id: string | null) => void;
  setPaneError: (msg: string | null) => void;
  reportError: (msg: string) => void;
}

export function usePdfHighlightHistory({
  bookId,
  unmountedRef,
  bookOpenGenRef,
  highlightsRef,
  bookmarksRef,
  selectedHighlightIdRef,
  isSavingHighlightRef,
  isSavingBookmarkRef,
  onSelectHighlightRef,
  scrollIfDifferentPageRef,
  applyHighlightsList,
  applyBookmarksList,
  setSelectedHighlightId,
  setPaneError,
  reportError,
}: UsePdfHighlightHistoryOptions) {
  const [undoStack, setUndoStack] = useState<PdfHistoryEntry[]>([]);
  const undoStackRef = useRef<PdfHistoryEntry[]>([]);
  const [writeStore] = useState(createStoreWriter);
  const redoStackRef = useRef<PdfHistoryEntry[]>([]);
  const [isReplayingHistory, setIsReplayingHistory] = useState<boolean>(false);
  const isReplayingHistoryRef = useRef<boolean>(false);
  const [undoToast, setUndoToast] = useState<string | null>(null);
  const undoToastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (undoToastTimerRef.current !== null) {
        window.clearTimeout(undoToastTimerRef.current);
        undoToastTimerRef.current = null;
      }
    };
  }, []);

  const updateUndoStack = useCallback((next: PdfHistoryEntry[]) => {
    undoStackRef.current = next;
    setUndoStack(next);
  }, []);

  const updateRedoStack = useCallback((next: PdfHistoryEntry[]) => {
    redoStackRef.current = next;
  }, []);

  const recordHistory = useCallback(
    (entry: PdfHistoryEntry) => {
      updateUndoStack(pushHistoryEntry(undoStackRef.current, entry));
      updateRedoStack([]);
    },
    [updateRedoStack, updateUndoStack],
  );

  const showUndoToast = useCallback(
    (message: string) => {
      setUndoToast(message);
      if (undoToastTimerRef.current !== null) {
        window.clearTimeout(undoToastTimerRef.current);
      }
      undoToastTimerRef.current = window.setTimeout(() => {
        undoToastTimerRef.current = null;
        if (!unmountedRef.current) {
          setUndoToast(null);
        }
      }, 2200);
    },
    [unmountedRef],
  );

  const resetHistoryForBook = useCallback(() => {
    updateUndoStack([]);
    updateRedoStack([]);
    setUndoToast(null);
    if (undoToastTimerRef.current !== null) {
      window.clearTimeout(undoToastTimerRef.current);
      undoToastTimerRef.current = null;
    }
  }, [updateRedoStack, updateUndoStack]);

  const handleUndo = useCallback(async () => {
    if (
      isReplayingHistoryRef.current ||
      isSavingHighlightRef.current ||
      isSavingBookmarkRef.current ||
      unmountedRef.current
    ) {
      return;
    }
    const stack = undoStackRef.current;
    const entry = stack[stack.length - 1];
    if (!entry) {
      return;
    }

    const targetBookId = bookId;
    const openGen = bookOpenGenRef.current;
    const remainingUndo = stack.slice(0, -1);

    isReplayingHistoryRef.current = true;
    setIsReplayingHistory(true);
    setPaneError(null);

    try {
      switch (entry.kind) {
        case 'highlight-create': {
          await writeStore(() => ashApi.libraryDeleteHighlight(entry.highlight.id));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          applyHighlightsList(
            highlightsRef.current.filter((item) => item.id !== entry.highlight.id),
          );
          if (selectedHighlightIdRef.current === entry.highlight.id) {
            setSelectedHighlightId(null);
            onSelectHighlightRef.current?.(null);
          }
          updateUndoStack(remainingUndo);
          updateRedoStack(pushHistoryEntry(redoStackRef.current, entry));
          scrollIfDifferentPageRef.current(targetBookId, entry.highlight.pageIndex);
          showUndoToast('Đã hoàn tác highlight');
          break;
        }
        case 'highlight-update': {
          const restored = await writeStore(() => ashApi.libraryUpdateHighlight(entry.before.id, {
            colorKey: entry.before.colorKey,
            noteText: entry.before.noteText,
            termTags: entry.before.termTags,
          }));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const nextList = highlightsRef.current.some((item) => item.id === restored.id)
            ? highlightsRef.current.map((item) => (item.id === restored.id ? restored : item))
            : [...highlightsRef.current, restored];
          applyHighlightsList(nextList);
          updateUndoStack(remainingUndo);
          updateRedoStack(
            pushHistoryEntry(redoStackRef.current, {
              kind: 'highlight-update',
              before: restored,
              after: entry.after,
            }),
          );
          scrollIfDifferentPageRef.current(targetBookId, restored.pageIndex);
          showUndoToast('Đã hoàn tác chỉnh sửa highlight');
          break;
        }
        case 'highlight-delete': {
          const restored = await writeStore(() => ashApi.libraryCreateHighlight({
            bookId: entry.highlight.bookId,
            pageIndex: entry.highlight.pageIndex,
            rects: entry.highlight.rects,
            colorKey: entry.highlight.colorKey,
            quotedText: entry.highlight.quotedText,
            noteText: entry.highlight.noteText,
            termTags: entry.highlight.termTags,
          }));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const remappedUndo = remapHighlightIdInHistory(
            remainingUndo,
            entry.highlight.id,
            restored.id,
          );
          const remappedRedo = remapHighlightIdInHistory(
            redoStackRef.current,
            entry.highlight.id,
            restored.id,
          );
          applyHighlightsList([...highlightsRef.current, restored]);
          setSelectedHighlightId(restored.id);
          onSelectHighlightRef.current?.(restored.id);
          updateUndoStack(remappedUndo);
          updateRedoStack(
            pushHistoryEntry(remappedRedo, {
              kind: 'highlight-delete',
              highlight: restored,
            }),
          );
          scrollIfDifferentPageRef.current(targetBookId, restored.pageIndex);
          showUndoToast('Đã khôi phục highlight');
          break;
        }
        case 'bookmark-create': {
          await writeStore(() => ashApi.libraryDeleteBookmark(entry.bookmark.id));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          applyBookmarksList(bookmarksRef.current.filter((b) => b.id !== entry.bookmark.id));
          updateUndoStack(remainingUndo);
          updateRedoStack(pushHistoryEntry(redoStackRef.current, entry));
          scrollIfDifferentPageRef.current(targetBookId, entry.bookmark.pageIndex);
          showUndoToast('Đã hoàn tác dấu trang');
          break;
        }
        case 'bookmark-update': {
          const restored = await writeStore(() => ashApi.libraryUpdateBookmark(
            entry.before.id,
            entry.before.label,
          ));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const nextList = bookmarksRef.current.some((b) => b.id === restored.id)
            ? bookmarksRef.current.map((b) => (b.id === restored.id ? restored : b))
            : [...bookmarksRef.current, restored].sort((a, b) => a.pageIndex - b.pageIndex);
          applyBookmarksList(nextList);
          updateUndoStack(remainingUndo);
          updateRedoStack(
            pushHistoryEntry(redoStackRef.current, {
              kind: 'bookmark-update',
              before: restored,
              after: entry.after,
            }),
          );
          scrollIfDifferentPageRef.current(targetBookId, restored.pageIndex);
          showUndoToast('Đã hoàn tác sửa dấu trang');
          break;
        }
        case 'bookmark-delete': {
          const restored = await writeStore(() => ashApi.libraryCreateBookmark(
            entry.bookmark.bookId,
            entry.bookmark.pageIndex,
            entry.bookmark.label,
          ));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const remappedUndo = remapBookmarkIdInHistory(
            remainingUndo,
            entry.bookmark.id,
            restored.id,
          );
          const remappedRedo = remapBookmarkIdInHistory(
            redoStackRef.current,
            entry.bookmark.id,
            restored.id,
          );
          const nextList = [...bookmarksRef.current, restored].sort(
            (a, b) => a.pageIndex - b.pageIndex,
          );
          applyBookmarksList(nextList);
          updateUndoStack(remappedUndo);
          updateRedoStack(
            pushHistoryEntry(remappedRedo, {
              kind: 'bookmark-delete',
              bookmark: restored,
            }),
          );
          scrollIfDifferentPageRef.current(targetBookId, restored.pageIndex);
          showUndoToast('Đã khôi phục dấu trang');
          break;
        }
      }
    } catch (err) {
      reportError(String(err));
    } finally {
      isReplayingHistoryRef.current = false;
      if (!unmountedRef.current) {
        setIsReplayingHistory(false);
      }
    }
  }, [
    applyBookmarksList,
    applyHighlightsList,
    bookId,
    bookOpenGenRef,
    bookmarksRef,
    highlightsRef,
    isSavingBookmarkRef,
    isSavingHighlightRef,
    onSelectHighlightRef,
    reportError,
    scrollIfDifferentPageRef,
    selectedHighlightIdRef,
    setPaneError,
    setSelectedHighlightId,
    showUndoToast,
    unmountedRef,
    updateRedoStack,
    updateUndoStack,
    writeStore,
  ]);

  const handleRedo = useCallback(async () => {
    if (
      isReplayingHistoryRef.current ||
      isSavingHighlightRef.current ||
      isSavingBookmarkRef.current ||
      unmountedRef.current
    ) {
      return;
    }
    const stack = redoStackRef.current;
    const entry = stack[stack.length - 1];
    if (!entry) {
      return;
    }

    const targetBookId = bookId;
    const openGen = bookOpenGenRef.current;
    const remainingRedo = stack.slice(0, -1);

    isReplayingHistoryRef.current = true;
    setIsReplayingHistory(true);
    setPaneError(null);

    try {
      switch (entry.kind) {
        case 'highlight-create': {
          const recreated = await writeStore(() => ashApi.libraryCreateHighlight({
            bookId: entry.highlight.bookId,
            pageIndex: entry.highlight.pageIndex,
            rects: entry.highlight.rects,
            colorKey: entry.highlight.colorKey,
            quotedText: entry.highlight.quotedText,
            noteText: entry.highlight.noteText,
            termTags: entry.highlight.termTags,
          }));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const remappedUndo = remapHighlightIdInHistory(
            undoStackRef.current,
            entry.highlight.id,
            recreated.id,
          );
          const remappedRedo = remapHighlightIdInHistory(
            remainingRedo,
            entry.highlight.id,
            recreated.id,
          );
          applyHighlightsList([...highlightsRef.current, recreated]);
          setSelectedHighlightId(recreated.id);
          onSelectHighlightRef.current?.(recreated.id);
          updateRedoStack(remappedRedo);
          updateUndoStack(
            pushHistoryEntry(remappedUndo, {
              kind: 'highlight-create',
              highlight: recreated,
            }),
          );
          scrollIfDifferentPageRef.current(targetBookId, recreated.pageIndex);
          showUndoToast('Đã làm lại highlight');
          break;
        }
        case 'highlight-update': {
          const updated = await writeStore(() => ashApi.libraryUpdateHighlight(entry.after.id, {
            colorKey: entry.after.colorKey,
            noteText: entry.after.noteText,
            termTags: entry.after.termTags,
          }));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const nextList = highlightsRef.current.some((item) => item.id === updated.id)
            ? highlightsRef.current.map((item) => (item.id === updated.id ? updated : item))
            : [...highlightsRef.current, updated];
          applyHighlightsList(nextList);
          updateRedoStack(remainingRedo);
          updateUndoStack(
            pushHistoryEntry(undoStackRef.current, {
              kind: 'highlight-update',
              before: entry.before,
              after: updated,
            }),
          );
          scrollIfDifferentPageRef.current(targetBookId, updated.pageIndex);
          showUndoToast('Đã làm lại chỉnh sửa highlight');
          break;
        }
        case 'highlight-delete': {
          await writeStore(() => ashApi.libraryDeleteHighlight(entry.highlight.id));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          applyHighlightsList(
            highlightsRef.current.filter((item) => item.id !== entry.highlight.id),
          );
          if (selectedHighlightIdRef.current === entry.highlight.id) {
            setSelectedHighlightId(null);
            onSelectHighlightRef.current?.(null);
          }
          updateRedoStack(remainingRedo);
          updateUndoStack(pushHistoryEntry(undoStackRef.current, entry));
          scrollIfDifferentPageRef.current(targetBookId, entry.highlight.pageIndex);
          showUndoToast('Đã làm lại xóa highlight');
          break;
        }
        case 'bookmark-create': {
          const recreated = await writeStore(() => ashApi.libraryCreateBookmark(
            entry.bookmark.bookId,
            entry.bookmark.pageIndex,
            entry.bookmark.label,
          ));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const remappedUndo = remapBookmarkIdInHistory(
            undoStackRef.current,
            entry.bookmark.id,
            recreated.id,
          );
          const remappedRedo = remapBookmarkIdInHistory(
            remainingRedo,
            entry.bookmark.id,
            recreated.id,
          );
          const nextList = [...bookmarksRef.current, recreated].sort(
            (a, b) => a.pageIndex - b.pageIndex,
          );
          applyBookmarksList(nextList);
          updateRedoStack(remappedRedo);
          updateUndoStack(
            pushHistoryEntry(remappedUndo, {
              kind: 'bookmark-create',
              bookmark: recreated,
            }),
          );
          scrollIfDifferentPageRef.current(targetBookId, recreated.pageIndex);
          showUndoToast('Đã làm lại dấu trang');
          break;
        }
        case 'bookmark-update': {
          const updated = await writeStore(() => ashApi.libraryUpdateBookmark(entry.after.id, entry.after.label));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          const nextList = bookmarksRef.current.some((b) => b.id === updated.id)
            ? bookmarksRef.current.map((b) => (b.id === updated.id ? updated : b))
            : [...bookmarksRef.current, updated].sort((a, b) => a.pageIndex - b.pageIndex);
          applyBookmarksList(nextList);
          updateRedoStack(remainingRedo);
          updateUndoStack(
            pushHistoryEntry(undoStackRef.current, {
              kind: 'bookmark-update',
              before: entry.before,
              after: updated,
            }),
          );
          scrollIfDifferentPageRef.current(targetBookId, updated.pageIndex);
          showUndoToast('Đã làm lại sửa dấu trang');
          break;
        }
        case 'bookmark-delete': {
          await writeStore(() => ashApi.libraryDeleteBookmark(entry.bookmark.id));
          if (unmountedRef.current || bookOpenGenRef.current !== openGen) {
            return;
          }
          applyBookmarksList(bookmarksRef.current.filter((b) => b.id !== entry.bookmark.id));
          updateRedoStack(remainingRedo);
          updateUndoStack(pushHistoryEntry(undoStackRef.current, entry));
          scrollIfDifferentPageRef.current(targetBookId, entry.bookmark.pageIndex);
          showUndoToast('Đã làm lại gỡ dấu trang');
          break;
        }
      }
    } catch (err) {
      reportError(String(err));
    } finally {
      isReplayingHistoryRef.current = false;
      if (!unmountedRef.current) {
        setIsReplayingHistory(false);
      }
    }
  }, [
    applyBookmarksList,
    applyHighlightsList,
    bookId,
    bookOpenGenRef,
    bookmarksRef,
    highlightsRef,
    isSavingBookmarkRef,
    isSavingHighlightRef,
    onSelectHighlightRef,
    reportError,
    scrollIfDifferentPageRef,
    selectedHighlightIdRef,
    setPaneError,
    setSelectedHighlightId,
    showUndoToast,
    unmountedRef,
    updateRedoStack,
    updateUndoStack,
    writeStore,
  ]);

  return {
    undoStack,
    undoStackRef,
    redoStackRef,
    isReplayingHistory,
    undoToast,
    recordHistory,
    showUndoToast,
    handleUndo,
    handleRedo,
    resetHistoryForBook,
  };
}
