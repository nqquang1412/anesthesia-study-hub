import { type FormEvent, type MutableRefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ashApi,
  type LibraryBookmark,
  type LibraryHighlight,
  type NormalizedRect,
} from '../../lib/tauriApi';
import { useSectionDraft } from '../../app/ConfirmDialog';
import { type HighlightDraft, type HighlightDraftStore, isDraftDirty, type SavingDraft } from './PdfAnnotationSidebar';
import {
  type HighlightColorKey,
  type PageSelectionPayload,
  resolveHighlightColorOption,
} from './PdfPageCanvas';
import type { PendingTouchSelection } from './PdfQuickHighlightPill';
import type { PdfHighlightClozeTarget } from './PdfReaderPane';
import type { PdfHistoryEntry } from './pdfHistory';

export interface UsePdfAnnotationsOptions {
  bookId: string;
  bookTitle: string;
  visiblePage: number;
  highlights: LibraryHighlight[];
  highlightsRef: MutableRefObject<LibraryHighlight[]>;
  bookmarks: LibraryBookmark[];
  bookmarksRef: MutableRefObject<LibraryBookmark[]>;
  selectedHighlightId: string | null;
  setSelectedHighlightId: (id: string | null) => void;
  unmountedRef: MutableRefObject<boolean>;
  composingRef: MutableRefObject<boolean>;
  isComposing: boolean;
  onSelectHighlightRef: MutableRefObject<((highlightId: string | null) => void) | undefined>;
  onCreateClozeFromHighlightRef: MutableRefObject<
    ((target: PdfHighlightClozeTarget) => void) | undefined
  >;
  isSavingHighlightRef: MutableRefObject<boolean>;
  isSavingBookmarkRef: MutableRefObject<boolean>;
  pendingTouchRef: MutableRefObject<PendingTouchSelection | null>;
  applyHighlightsList: (nextList: LibraryHighlight[]) => void;
  applyBookmarksList: (nextList: LibraryBookmark[]) => void;
  recordHistory: (entry: PdfHistoryEntry) => void;
  setPaneError: (msg: string | null) => void;
  reportError: (msg: string) => void;
  draftStore?: HighlightDraftStore;
}

export function usePdfAnnotations({
  bookId,
  bookTitle,
  visiblePage,
  highlights,
  highlightsRef,
  bookmarks,
  bookmarksRef,
  selectedHighlightId,
  setSelectedHighlightId,
  unmountedRef,
  composingRef,
  isComposing,
  onSelectHighlightRef,
  onCreateClozeFromHighlightRef,
  isSavingHighlightRef,
  isSavingBookmarkRef,
  pendingTouchRef,
  applyHighlightsList,
  applyBookmarksList,
  recordHistory,
  setPaneError,
  reportError,
  draftStore,
}: UsePdfAnnotationsOptions) {
  const suggestSeqRef = useRef<number>(0);
  const capturingTouchBtnRef = useRef<boolean>(false);
  const bookIdRef = useRef<string>(bookId);
  bookIdRef.current = bookId;

  const [preferredColor, setPreferredColor] = useState<HighlightColorKey>('amber');
  const [kept] = useState(() => (draftStore?.current?.bookId === bookId ? draftStore.current : null));
  const [highlightDraft, setHighlightDraft] = useState<HighlightDraft | null>(kept?.draft ?? null);
  const [customTagInput, setCustomTagInput] = useState<string>(kept?.customTagInput ?? '');
  const [isSavingHighlight, setIsSavingHighlight] = useState<boolean>(false);
  // Nháp khung trước đã gửi đi. Chưa biết kết quả thì không hiện, để khỏi lưu trùng; lỗi thì trả lại.
  const [handedOver, setHandedOver] = useState<SavingDraft[]>(() => draftStore?.current?.saving ?? []);
  const savingRef = useRef<SavingDraft | null>(null);
  // Không theo bookId: khi đổi sách, nháp ở đây vẫn thuộc sách cũ cho tới lúc được xóa.
  useLayoutEffect(() => {
    if (!draftStore) return;
    const own = highlightDraft && isSavingHighlight ? savingRef.current : null;
    const saving = own ? [...handedOver, own] : handedOver;
    const draft = isSavingHighlight ? null : highlightDraft;
    draftStore.current = draft || saving.length > 0 ? { bookId, draft, customTagInput, saving } : null;
  }, [draftStore, highlightDraft, customTagInput, isSavingHighlight, handedOver]);
  useSectionDraft(() => handedOver.length === 0 ? 'clean' : handedOver.every((item) => item.failed) ? 'dirty' : 'busy');

  useEffect(() => {
    let live = true;
    for (const item of handedOver) {
      if (item.failed) continue;
      item.result.then(() => {
        if (!live) return;
        setHandedOver((list) => list.filter((other) => other !== item));
        // Khung này có thể đã tải danh sách trước khi lần lưu kia xong.
        const shown = highlightsRef.current;
        void Promise.resolve(ashApi.libraryListHighlights(item.bookId)).then((list) => {
          if (!unmountedRef.current && highlightsRef.current === shown) applyHighlightsList(list);
        }).catch(() => {});
      }, (err) => {
        if (!live) return;
        setHandedOver((list) => list.map((other) => other === item ? { ...item, failed: true } : other));
        reportError(String(err));
      });
    }
    return () => { live = false; };
  }, [handedOver]);

  useEffect(() => {
    const lost = handedOver.find((item) => item.failed && item.bookId === bookId);
    if (!lost || isSavingHighlight) return;
    if (highlightDraft) {
      // Highlight khác đang mở thì chờ đóng. Cùng highlight mà đã sửa tiếp thì giữ bản mới.
      if (!lost.draft.highlightId || lost.draft.highlightId !== highlightDraft.highlightId) return;
      if (isDraftDirty(highlightDraft, customTagInput)) {
        setHandedOver((list) => list.filter((item) => item !== lost));
        return;
      }
    }
    setHandedOver((list) => list.filter((item) => item !== lost));
    setHighlightDraft(lost.draft);
    setCustomTagInput(lost.customTagInput);
    if (lost.draft.highlightId) setSelectedHighlightId(lost.draft.highlightId);
  }, [handedOver, highlightDraft, customTagInput, isSavingHighlight, bookId]);

  /** Ghi lại nháp đi cùng yêu cầu, phòng khi khung bị dựng lại trước lúc có kết quả. */
  const sendDraft = <T,>(draft: HighlightDraft | null, request: Promise<T>): Promise<T> => {
    savingRef.current = draft && { bookId, draft, customTagInput, result: Promise.resolve(request) };
    // Lần gửi này thay mọi bản cũ của cùng highlight.
    if (draft?.highlightId) {
      setHandedOver((list) => list.some((item) => item.draft.highlightId === draft.highlightId)
        ? list.filter((item) => item.draft.highlightId !== draft.highlightId) : list);
    }
    return request;
  };
  isSavingHighlightRef.current = isSavingHighlight;

  const [pendingTouchSelection, setPendingTouchSelection] =
    useState<PendingTouchSelection | null>(null);
  const [bookmarkPopoverOpen, setBookmarkPopoverOpen] = useState<boolean>(false);
  const [bookmarkLabelInput, setBookmarkLabelInput] = useState<string>('');
  const [isSavingBookmark, setIsSavingBookmark] = useState<boolean>(false);
  const bookmarkSaveRef = useRef<{ bookId: string; pageIndex: number; edited: boolean } | null>(null);
  isSavingBookmarkRef.current = isSavingBookmark;

  const clearBookmarkSave = useCallback(() => {
    bookmarkSaveRef.current = null;
    setIsSavingBookmark(false);
  }, []);

  const setBookmarkPopoverOpenSafe = useCallback((next: boolean) => {
    if (!next) {
      bookmarkSaveRef.current = null;
      setIsSavingBookmark(false);
    }
    setBookmarkPopoverOpen(next);
  }, []);

  const updateBookmarkLabelInput = useCallback((next: string) => {
    if (bookmarkSaveRef.current) {
      bookmarkSaveRef.current.edited = true;
    }
    setBookmarkLabelInput(next);
  }, []);

  const clearNativeSelection = useCallback(() => {
    capturingTouchBtnRef.current = false;
    pendingTouchRef.current = null;
    setPendingTouchSelection(null);
    if (typeof window !== 'undefined') {
      window.getSelection()?.removeAllRanges();
    }
  }, [pendingTouchRef]);

  const handleTouchSelectionChange = useCallback(
    (pageIndex: number, payload: PageSelectionPayload | null) => {
      if (!payload) {
        if (capturingTouchBtnRef.current) {
          return;
        }
        if (pendingTouchRef.current?.pageIndex === pageIndex) {
          pendingTouchRef.current = null;
          setPendingTouchSelection(null);
        }
        return;
      }
      const next = { pageIndex, ...payload };
      pendingTouchRef.current = next;
      setPendingTouchSelection(next);
    },
    [pendingTouchRef],
  );

  useEffect(() => {
    const onTouchBtnRelease = () => {
      if (!capturingTouchBtnRef.current) {
        return;
      }
      window.setTimeout(() => {
        capturingTouchBtnRef.current = false;
      }, 120);
    };
    window.addEventListener('mouseup', onTouchBtnRelease);
    window.addEventListener('pointercancel', onTouchBtnRelease);
    return () => {
      window.removeEventListener('mouseup', onTouchBtnRelease);
      window.removeEventListener('pointercancel', onTouchBtnRelease);
    };
  }, []);

  const closeHighlightDraft = useCallback(() => {
    setHighlightDraft(null);
    clearNativeSelection();
  }, [clearNativeSelection]);

  const resetAnnotationsForBook = useCallback(() => {
    if (draftStore?.current?.bookId !== bookId) setHighlightDraft(null);
    setHandedOver((list) => list.every((item) => item.bookId === bookId)
      ? list : list.filter((item) => item.bookId === bookId));
    setBookmarkPopoverOpenSafe(false);
  }, [draftStore, bookId, setBookmarkPopoverOpenSafe]);

  const currentPageBookmark = useMemo(
    () => bookmarks.find((bm) => bm.pageIndex === visiblePage) ?? null,
    [bookmarks, visiblePage],
  );

  const openBookmarkPopover = useCallback(() => {
    if (bookmarkPopoverOpen) return;
    clearNativeSelection();
    clearBookmarkSave();
    setBookmarkLabelInput(
      currentPageBookmark?.label ?? `Trang ${visiblePage + 1}`,
    );
    setBookmarkPopoverOpen(true);
  }, [bookmarkPopoverOpen, clearBookmarkSave, clearNativeSelection, currentPageBookmark, visiblePage]);

  const handleTextSelection = useCallback(
    (pageIndex: number, quotedText: string, rects: NormalizedRect[]) => {
      const suggestSeq = ++suggestSeqRef.current;
      clearNativeSelection();
      setCustomTagInput('');
      setHighlightDraft({
        mode: 'create',
        pageIndex,
        rects,
        quotedText,
        colorKey: preferredColor,
        noteText: '',
        termTags: [],
        suggestedTags: [],
        base: { colorKey: preferredColor, noteText: '', termTags: [] },
      });

      void Promise.resolve(ashApi.librarySuggestTermTags(quotedText))
        .then((suggestions) => {
          if (unmountedRef.current || suggestSeqRef.current !== suggestSeq) {
            return;
          }
          setHighlightDraft((prev) =>
            prev && prev.mode === 'create' ? { ...prev, suggestedTags: suggestions } : prev,
          );
        })
        .catch(() => {});
    },
    [clearNativeSelection, preferredColor, unmountedRef],
  );

  const handleSelectHighlight = useCallback(
    (hl: LibraryHighlight) => {
      clearNativeSelection();
      setSelectedHighlightId(hl.id);
      onSelectHighlightRef.current?.(hl.id);
      setCustomTagInput('');
      const base = {
        colorKey: resolveHighlightColorOption(hl.colorKey).key,
        noteText: hl.noteText,
        termTags: [...hl.termTags],
      };
      setHighlightDraft({
        mode: 'edit',
        highlightId: hl.id,
        pageIndex: hl.pageIndex,
        rects: hl.rects,
        quotedText: hl.quotedText,
        ...base,
        suggestedTags: [],
        base,
      });

      const suggestSeq = ++suggestSeqRef.current;
      void Promise.resolve(ashApi.librarySuggestTermTags(hl.quotedText))
        .then((suggestions) => {
          if (unmountedRef.current || suggestSeqRef.current !== suggestSeq) {
            return;
          }
          setHighlightDraft((prev) =>
            prev && prev.mode === 'edit' && prev.highlightId === hl.id
              ? { ...prev, suggestedTags: suggestions }
              : prev,
          );
        })
        .catch(() => {});
    },
    [clearNativeSelection, onSelectHighlightRef, setSelectedHighlightId, unmountedRef],
  );

  const toggleDraftTag = useCallback((tag: string) => {
    const clean = tag.trim();
    if (!clean) {
      return;
    }
    setHighlightDraft((prev) => {
      if (!prev) {
        return prev;
      }
      const exists = prev.termTags.some((t) => t.toLowerCase() === clean.toLowerCase());
      const nextTags = exists
        ? prev.termTags.filter((t) => t.toLowerCase() !== clean.toLowerCase())
        : [...prev.termTags, clean];
      return { ...prev, termTags: nextTags };
    });
  }, []);

  const addCustomTagToDraft = useCallback(() => {
    const clean = customTagInput.trim();
    if (!clean || !highlightDraft) {
      return;
    }
    if (!highlightDraft.termTags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setHighlightDraft((prev) =>
        prev ? { ...prev, termTags: [...prev.termTags, clean] } : prev,
      );
    }
    setCustomTagInput('');
  }, [customTagInput, highlightDraft]);

  const handleSaveHighlight = useCallback(async () => {
    if (!highlightDraft || isSavingHighlight) {
      return;
    }
    setIsSavingHighlight(true);
    setPaneError(null);
    try {
      if (highlightDraft.mode === 'create') {
        const created = await sendDraft(highlightDraft, ashApi.libraryCreateHighlight({
          bookId,
          pageIndex: highlightDraft.pageIndex,
          rects: highlightDraft.rects,
          colorKey: highlightDraft.colorKey,
          quotedText: highlightDraft.quotedText,
          noteText: highlightDraft.noteText,
          termTags: highlightDraft.termTags,
        }));
        if (unmountedRef.current) {
          return;
        }
        applyHighlightsList([...highlightsRef.current, created]);
        recordHistory({ kind: 'highlight-create', highlight: created });
        setSelectedHighlightId(created.id);
        onSelectHighlightRef.current?.(created.id);
        closeHighlightDraft();
      } else if (highlightDraft.highlightId) {
        const before = highlightsRef.current.find(
          (item) => item.id === highlightDraft.highlightId,
        );
        const updated = await sendDraft(highlightDraft, ashApi.libraryUpdateHighlight(highlightDraft.highlightId, {
          colorKey: highlightDraft.colorKey,
          noteText: highlightDraft.noteText,
          termTags: highlightDraft.termTags,
        }));
        if (unmountedRef.current) {
          return;
        }
        const nextList = highlightsRef.current.map((item) =>
          item.id === updated.id ? updated : item,
        );
        applyHighlightsList(nextList);
        if (before) {
          recordHistory({ kind: 'highlight-update', before, after: updated });
        }
        closeHighlightDraft();
      }
    } catch (err) {
      reportError(String(err));
    } finally {
      if (!unmountedRef.current) {
        setIsSavingHighlight(false);
      }
    }
  }, [
    applyHighlightsList,
    bookId,
    closeHighlightDraft,
    customTagInput,
    highlightDraft,
    highlightsRef,
    isSavingHighlight,
    onSelectHighlightRef,
    recordHistory,
    reportError,
    setPaneError,
    setSelectedHighlightId,
    unmountedRef,
  ]);

  const handleCreateClozeFromDraft = useCallback(async () => {
    if (!highlightDraft || isSavingHighlight || !onCreateClozeFromHighlightRef.current) {
      return;
    }
    if (highlightDraft.mode === 'edit' && highlightDraft.highlightId) {
      onCreateClozeFromHighlightRef.current({
        highlightId: highlightDraft.highlightId,
        bookId,
        bookTitle,
        pageIndex: highlightDraft.pageIndex,
        quotedText: highlightDraft.quotedText,
        noteText: highlightDraft.noteText,
      });
      closeHighlightDraft();
      return;
    }

    setIsSavingHighlight(true);
    setPaneError(null);
    try {
      const created = await sendDraft(highlightDraft, ashApi.libraryCreateHighlight({
        bookId,
        pageIndex: highlightDraft.pageIndex,
        rects: highlightDraft.rects,
        colorKey: highlightDraft.colorKey,
        quotedText: highlightDraft.quotedText,
        noteText: highlightDraft.noteText,
        termTags: highlightDraft.termTags,
      }));
      if (unmountedRef.current) {
        return;
      }
      applyHighlightsList([...highlightsRef.current, created]);
      recordHistory({ kind: 'highlight-create', highlight: created });
      setSelectedHighlightId(created.id);
      onSelectHighlightRef.current?.(created.id);
      closeHighlightDraft();
      onCreateClozeFromHighlightRef.current({
        highlightId: created.id,
        bookId,
        bookTitle,
        pageIndex: created.pageIndex,
        quotedText: created.quotedText,
        noteText: created.noteText,
      });
    } catch (err) {
      reportError(String(err));
    } finally {
      if (!unmountedRef.current) {
        setIsSavingHighlight(false);
      }
    }
  }, [
    applyHighlightsList,
    bookId,
    bookTitle,
    closeHighlightDraft,
    customTagInput,
    highlightDraft,
    highlightsRef,
    isSavingHighlight,
    onCreateClozeFromHighlightRef,
    onSelectHighlightRef,
    recordHistory,
    reportError,
    setPaneError,
    setSelectedHighlightId,
    unmountedRef,
  ]);

  const handleQuickCreateHighlight = useCallback(
    async (
      target: { pageIndex: number; quotedText: string; rects: NormalizedRect[] },
      colorKey: HighlightColorKey,
    ) => {
      if (isSavingHighlight) {
        return;
      }
      setPreferredColor(colorKey);
      setIsSavingHighlight(true);
      setPaneError(null);
      clearNativeSelection();
      try {
        const created = await ashApi.libraryCreateHighlight({
          bookId,
          pageIndex: target.pageIndex,
          rects: target.rects,
          colorKey,
          quotedText: target.quotedText,
          noteText: '',
          termTags: [],
        });
        if (unmountedRef.current) {
          return;
        }
        applyHighlightsList([...highlightsRef.current, created]);
        recordHistory({ kind: 'highlight-create', highlight: created });
        setSelectedHighlightId(created.id);
        onSelectHighlightRef.current?.(created.id);
      } catch (err) {
        reportError(String(err));
      } finally {
        if (!unmountedRef.current) {
          setIsSavingHighlight(false);
        }
      }
    },
    [
      applyHighlightsList,
      bookId,
      clearNativeSelection,
      highlightsRef,
      isSavingHighlight,
      onSelectHighlightRef,
      recordHistory,
      reportError,
      setPaneError,
      setSelectedHighlightId,
      unmountedRef,
    ],
  );

  const handleQuickCreateCloze = useCallback(
    async (target: { pageIndex: number; quotedText: string; rects: NormalizedRect[] }) => {
      if (isSavingHighlight || !onCreateClozeFromHighlightRef.current) {
        return;
      }
      setIsSavingHighlight(true);
      setPaneError(null);
      clearNativeSelection();
      try {
        const created = await ashApi.libraryCreateHighlight({
          bookId,
          pageIndex: target.pageIndex,
          rects: target.rects,
          colorKey: preferredColor,
          quotedText: target.quotedText,
          noteText: '',
          termTags: [],
        });
        if (unmountedRef.current) {
          return;
        }
        applyHighlightsList([...highlightsRef.current, created]);
        recordHistory({ kind: 'highlight-create', highlight: created });
        setSelectedHighlightId(created.id);
        onSelectHighlightRef.current?.(created.id);
        onCreateClozeFromHighlightRef.current?.({
          highlightId: created.id,
          bookId,
          bookTitle,
          pageIndex: created.pageIndex,
          quotedText: created.quotedText,
          noteText: created.noteText,
        });
      } catch (err) {
        reportError(String(err));
      } finally {
        if (!unmountedRef.current) {
          setIsSavingHighlight(false);
        }
      }
    },
    [
      applyHighlightsList,
      bookId,
      bookTitle,
      clearNativeSelection,
      highlightsRef,
      isSavingHighlight,
      onCreateClozeFromHighlightRef,
      onSelectHighlightRef,
      preferredColor,
      recordHistory,
      reportError,
      setPaneError,
      setSelectedHighlightId,
      unmountedRef,
    ],
  );

  const handleDeleteHighlight = useCallback(
    async (highlightId: string) => {
      if (isSavingHighlight) {
        return;
      }
      const removed = highlightsRef.current.find((item) => item.id === highlightId);
      setIsSavingHighlight(true);
      setPaneError(null);
      try {
        await sendDraft(highlightDraft, ashApi.libraryDeleteHighlight(highlightId));
        if (unmountedRef.current) {
          return;
        }
        applyHighlightsList(highlightsRef.current.filter((item) => item.id !== highlightId));
        if (removed) {
          recordHistory({ kind: 'highlight-delete', highlight: removed });
        }
        if (selectedHighlightId === highlightId) {
          setSelectedHighlightId(null);
          onSelectHighlightRef.current?.(null);
        }
        closeHighlightDraft();
      } catch (err) {
        reportError(String(err));
      } finally {
        if (!unmountedRef.current) {
          setIsSavingHighlight(false);
        }
      }
    },
    [
      applyHighlightsList,
      closeHighlightDraft,
      customTagInput,
      highlightDraft,
      highlightsRef,
      isSavingHighlight,
      onSelectHighlightRef,
      recordHistory,
      reportError,
      selectedHighlightId,
      setPaneError,
      setSelectedHighlightId,
      unmountedRef,
    ],
  );

  const handleSaveBookmark = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (composingRef.current || isComposing || bookmarkSaveRef.current) {
        return;
      }
      const cleanLabel = bookmarkLabelInput.trim() || `Trang ${visiblePage + 1}`;
      const existingBookmark = currentPageBookmark;
      const save = { bookId, pageIndex: visiblePage, edited: false };
      bookmarkSaveRef.current = save;
      setIsSavingBookmark(true);
      setPaneError(null);
      try {
        if (existingBookmark) {
          const updated = await ashApi.libraryUpdateBookmark(existingBookmark.id, cleanLabel);
          if (unmountedRef.current || bookIdRef.current !== save.bookId) {
            return;
          }
          applyBookmarksList(
            bookmarksRef.current.map((b) => (b.id === updated.id ? updated : b)),
          );
          recordHistory({ kind: 'bookmark-update', before: existingBookmark, after: updated });
        } else {
          const created = await ashApi.libraryCreateBookmark(bookId, visiblePage, cleanLabel);
          if (unmountedRef.current || bookIdRef.current !== save.bookId) {
            return;
          }
          applyBookmarksList(
            [...bookmarksRef.current, created].sort((a, b) => a.pageIndex - b.pageIndex),
          );
          recordHistory({ kind: 'bookmark-create', bookmark: created });
        }
        if (bookmarkSaveRef.current === save && !save.edited) {
          setBookmarkPopoverOpen(false);
        }
      } catch (err) {
        if (!unmountedRef.current && bookmarkSaveRef.current === save) {
          reportError(String(err));
        }
      } finally {
        if (!unmountedRef.current && bookmarkSaveRef.current === save) {
          clearBookmarkSave();
        }
      }
    },
    [
      applyBookmarksList,
      bookId,
      bookmarkLabelInput,
      bookmarksRef,
      clearBookmarkSave,
      composingRef,
      currentPageBookmark,
      isComposing,
      recordHistory,
      reportError,
      setPaneError,
      unmountedRef,
      visiblePage,
    ],
  );

  const handleRemoveBookmark = useCallback(async () => {
    if (!currentPageBookmark || bookmarkSaveRef.current) {
      return;
    }
    const removed = currentPageBookmark;
    const save = { bookId, pageIndex: visiblePage, edited: false };
    bookmarkSaveRef.current = save;
    setIsSavingBookmark(true);
    setPaneError(null);
    try {
      await ashApi.libraryDeleteBookmark(removed.id);
      if (unmountedRef.current || bookIdRef.current !== save.bookId) {
        return;
      }
      applyBookmarksList(bookmarksRef.current.filter((b) => b.id !== removed.id));
      recordHistory({ kind: 'bookmark-delete', bookmark: removed });
      if (bookmarkSaveRef.current === save && !save.edited) {
        setBookmarkPopoverOpen(false);
      }
    } catch (err) {
      if (!unmountedRef.current && bookmarkSaveRef.current === save) {
        reportError(String(err));
      }
    } finally {
      if (!unmountedRef.current && bookmarkSaveRef.current === save) {
        clearBookmarkSave();
      }
    }
  }, [
    applyBookmarksList,
    bookId,
    bookmarksRef,
    clearBookmarkSave,
    currentPageBookmark,
    recordHistory,
    reportError,
    setPaneError,
    unmountedRef,
    visiblePage,
  ]);

  const highlightsByPage = useMemo(() => {
    const map = new Map<number, LibraryHighlight[]>();
    for (const hl of highlights) {
      const list = map.get(hl.pageIndex);
      if (list) {
        list.push(hl);
      } else {
        map.set(hl.pageIndex, [hl]);
      }
    }
    return map;
  }, [highlights]);

  return {
    preferredColor,
    setPreferredColor,
    highlightDraft,
    setHighlightDraft,
    customTagInput,
    setCustomTagInput,
    isSavingHighlight,
    pendingTouchSelection,
    capturingTouchBtnRef,
    bookmarkPopoverOpen,
    setBookmarkPopoverOpen: setBookmarkPopoverOpenSafe,
    bookmarkLabelInput,
    setBookmarkLabelInput: updateBookmarkLabelInput,
    isSavingBookmark,
    currentPageBookmark,
    highlightsByPage,
    clearNativeSelection,
    handleTouchSelectionChange,
    closeHighlightDraft,
    resetAnnotationsForBook,
    openBookmarkPopover,
    handleTextSelection,
    handleSelectHighlight,
    toggleDraftTag,
    addCustomTagToDraft,
    handleSaveHighlight,
    handleCreateClozeFromDraft,
    handleQuickCreateHighlight,
    handleQuickCreateCloze,
    handleDeleteHighlight,
    handleSaveBookmark,
    handleRemoveBookmark,
  };
}
