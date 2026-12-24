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

function isLibraryHighlight(value: unknown): value is LibraryHighlight {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'id' in value &&
      typeof (value as { id?: unknown }).id === 'string' &&
      'bookId' in value &&
      'pageIndex' in value,
  );
}

function makeHighlightBase(hl: LibraryHighlight) {
  return {
    colorKey: resolveHighlightColorOption(hl.colorKey).key,
    noteText: hl.noteText,
    termTags: [...hl.termTags],
  };
}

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
  const draftRef = useRef<HighlightDraft | null>(highlightDraft);
  draftRef.current = highlightDraft;
  const [customTagInput, setCustomTagInput] = useState<string>(kept?.customTagInput ?? '');
  const [resumedSave, setResumedSave] = useState<SavingDraft | null>(() => kept?.activeSave ?? null);
  const [isSavingHighlight, setIsSavingHighlight] = useState<boolean>(() => Boolean(kept?.activeSave));
  // Nháp khung trước đã gửi đi. Chưa biết kết quả thì không hiện, để khỏi lưu trùng; lỗi thì trả lại.
  const [handedOver, setHandedOver] = useState<SavingDraft[]>(() => draftStore?.current?.saving ?? []);
  const savingRef = useRef<SavingDraft | null>(kept?.activeSave ?? null);
  // Không theo bookId: khi đổi sách, nháp ở đây vẫn thuộc sách cũ cho tới lúc được xóa.
  useLayoutEffect(() => {
    if (!draftStore) return;
    const own = highlightDraft && isSavingHighlight ? savingRef.current : null;
    const keepOpen = Boolean(own && own.kind !== 'delete' && own.edited);
    if (own && keepOpen && highlightDraft) {
      own.draft = highlightDraft;
      own.customTagInput = customTagInput;
    }
    const saving = own && !keepOpen ? [...handedOver, own] : handedOver;
    const draft = keepOpen ? highlightDraft : isSavingHighlight ? null : highlightDraft;
    const activeSave = keepOpen ? own : null;
    draftStore.current = draft || saving.length > 0 || activeSave
      ? { bookId, draft, customTagInput, saving, activeSave }
      : null;
  }, [draftStore, highlightDraft, customTagInput, isSavingHighlight, handedOver]);
  useSectionDraft(() => handedOver.length === 0 ? 'clean' : handedOver.every((item) => item.failed) ? 'dirty' : 'busy');

  const markHighlightEdited = useCallback(() => {
    if (savingRef.current && savingRef.current.kind !== 'delete') {
      savingRef.current.edited = true;
    }
  }, []);

  const clearHighlightSave = useCallback(() => {
    savingRef.current = null;
    setResumedSave(null);
    setIsSavingHighlight(false);
  }, []);

  const isCurrentHighlightSave = (save: SavingDraft | null): save is SavingDraft =>
    save !== null && savingRef.current === save;

  const updateHighlightDraft = useCallback(
    (updater: HighlightDraft | null | ((prev: HighlightDraft | null) => HighlightDraft | null)) => {
      markHighlightEdited();
      setHighlightDraft(updater);
    },
    [markHighlightEdited],
  );

  const updateCustomTagInput = useCallback(
    (next: string) => {
      markHighlightEdited();
      setCustomTagInput(next);
    },
    [markHighlightEdited],
  );

  useEffect(() => {
    if (!resumedSave) return;
    let live = true;
    resumedSave.result.then((value) => {
      if (!live) return;
      const saved = isLibraryHighlight(value) ? value : null;
      if (saved && bookIdRef.current === resumedSave.bookId) {
        const exists = highlightsRef.current.some((item) => item.id === saved.id);
        applyHighlightsList(
          exists
            ? highlightsRef.current.map((item) => (item.id === saved.id ? saved : item))
            : [...highlightsRef.current, saved],
        );
        setSelectedHighlightId(saved.id);
        onSelectHighlightRef.current?.(saved.id);
      } else {
        const shown = highlightsRef.current;
        void Promise.resolve(ashApi.libraryListHighlights(resumedSave.bookId)).then((list) => {
          if (!unmountedRef.current && highlightsRef.current === shown) applyHighlightsList(list);
        }).catch(() => {});
      }
      if (savingRef.current === resumedSave) {
        savingRef.current = null;
        setResumedSave(null);
        setIsSavingHighlight(false);
        if (saved) {
          const savedBase = makeHighlightBase(saved);
          setHighlightDraft((prev) =>
            prev && (!prev.highlightId || prev.highlightId === saved.id)
              ? {
                  ...prev,
                  mode: 'edit',
                  highlightId: saved.id,
                  base: savedBase,
                }
              : prev,
          );
        }
      }
    }, (err) => {
      if (!live) return;
      if (savingRef.current === resumedSave) {
        savingRef.current = null;
        setResumedSave(null);
        setIsSavingHighlight(false);
      }
      reportError(String(err));
    });
    return () => { live = false; };
  }, [resumedSave]);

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
  const sendDraft = <T,>(
    draft: HighlightDraft | null,
    request: Promise<T>,
    kind: 'save' | 'delete' = 'save',
  ): { save: SavingDraft | null; request: Promise<T> } => {
    const save: SavingDraft | null = draft
      ? { bookId, draft, customTagInput, result: Promise.resolve(request), kind, edited: false }
      : null;
    savingRef.current = save;
    // Lần gửi này thay mọi bản cũ của cùng highlight.
    if (draft?.highlightId) {
      setHandedOver((list) => list.some((item) => item.draft.highlightId === draft.highlightId)
        ? list.filter((item) => item.draft.highlightId !== draft.highlightId) : list);
    }
    return { save, request };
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
    clearHighlightSave();
    setHighlightDraft(null);
    clearNativeSelection();
  }, [clearHighlightSave, clearNativeSelection]);

  const resetAnnotationsForBook = useCallback(() => {
    if (draftStore?.current?.bookId !== bookId) {
      setHighlightDraft(null);
      if (savingRef.current && savingRef.current.bookId !== bookId) {
        clearHighlightSave();
      }
    }
    setHandedOver((list) => list.every((item) => item.bookId === bookId)
      ? list : list.filter((item) => item.bookId === bookId));
    setBookmarkPopoverOpenSafe(false);
  }, [draftStore, bookId, clearHighlightSave, setBookmarkPopoverOpenSafe]);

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
      clearHighlightSave();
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
    [clearHighlightSave, clearNativeSelection, preferredColor, unmountedRef],
  );

  const handleSelectHighlight = useCallback(
    (hl: LibraryHighlight) => {
      clearHighlightSave();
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
    [clearHighlightSave, clearNativeSelection, onSelectHighlightRef, setSelectedHighlightId, unmountedRef],
  );

  const toggleDraftTag = useCallback((tag: string) => {
    const clean = tag.trim();
    if (!clean) {
      return;
    }
    markHighlightEdited();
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
  }, [markHighlightEdited]);

  const addCustomTagToDraft = useCallback(() => {
    const clean = customTagInput.trim();
    if (!clean || !highlightDraft) {
      return;
    }
    markHighlightEdited();
    if (!highlightDraft.termTags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      setHighlightDraft((prev) =>
        prev ? { ...prev, termTags: [...prev.termTags, clean] } : prev,
      );
    }
    setCustomTagInput('');
  }, [customTagInput, highlightDraft, markHighlightEdited]);

  const handleSaveHighlight = useCallback(async () => {
    if (!highlightDraft || isSavingHighlight || savingRef.current) {
      return;
    }
    const draftToSave = highlightDraft;
    setIsSavingHighlight(true);
    setPaneError(null);
    let activeSave: SavingDraft | null = null;
    try {
      if (draftToSave.mode === 'create') {
        const sent = sendDraft(draftToSave, ashApi.libraryCreateHighlight({
          bookId,
          pageIndex: draftToSave.pageIndex,
          rects: draftToSave.rects,
          colorKey: draftToSave.colorKey,
          quotedText: draftToSave.quotedText,
          noteText: draftToSave.noteText,
          termTags: draftToSave.termTags,
        }), 'save');
        activeSave = sent.save;
        const created = await sent.request;
        if (unmountedRef.current || bookIdRef.current !== bookId) {
          return;
        }
        applyHighlightsList([...highlightsRef.current, created]);
        recordHistory({ kind: 'highlight-create', highlight: created });
        setSelectedHighlightId(created.id);
        onSelectHighlightRef.current?.(created.id);
        if (isCurrentHighlightSave(activeSave)) {
          if (activeSave.edited) {
            const savedBase = makeHighlightBase(created);
            setHighlightDraft((prev) =>
              prev && (!prev.highlightId || prev.highlightId === created.id)
                ? {
                    ...prev,
                    mode: 'edit',
                    highlightId: created.id,
                    base: savedBase,
                  }
                : prev,
            );
          } else {
            closeHighlightDraft();
          }
        }
      } else if (draftToSave.highlightId) {
        const before = highlightsRef.current.find(
          (item) => item.id === draftToSave.highlightId,
        );
        const sent = sendDraft(draftToSave, ashApi.libraryUpdateHighlight(draftToSave.highlightId, {
          colorKey: draftToSave.colorKey,
          noteText: draftToSave.noteText,
          termTags: draftToSave.termTags,
        }), 'save');
        activeSave = sent.save;
        const updated = await sent.request;
        if (unmountedRef.current || bookIdRef.current !== bookId) {
          return;
        }
        const nextList = highlightsRef.current.map((item) =>
          item.id === updated.id ? updated : item,
        );
        applyHighlightsList(nextList);
        if (before) {
          recordHistory({ kind: 'highlight-update', before, after: updated });
        }
        if (isCurrentHighlightSave(activeSave)) {
          if (activeSave.edited) {
            const savedBase = makeHighlightBase(updated);
            setHighlightDraft((prev) =>
              prev && prev.highlightId === updated.id
                ? {
                    ...prev,
                    base: savedBase,
                  }
                : prev,
            );
          } else {
            closeHighlightDraft();
          }
        }
      }
    } catch (err) {
      if (!unmountedRef.current && (!activeSave || isCurrentHighlightSave(activeSave))) {
        reportError(String(err));
      }
    } finally {
      if (!unmountedRef.current && (!activeSave || isCurrentHighlightSave(activeSave))) {
        savingRef.current = null;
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
    if (!highlightDraft || isSavingHighlight || savingRef.current || !onCreateClozeFromHighlightRef.current) {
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

    const draftToSave = highlightDraft;
    setIsSavingHighlight(true);
    setPaneError(null);
    let activeSave: SavingDraft | null = null;
    try {
      const sent = sendDraft(draftToSave, ashApi.libraryCreateHighlight({
        bookId,
        pageIndex: draftToSave.pageIndex,
        rects: draftToSave.rects,
        colorKey: draftToSave.colorKey,
        quotedText: draftToSave.quotedText,
        noteText: draftToSave.noteText,
        termTags: draftToSave.termTags,
      }), 'save');
      activeSave = sent.save;
      const created = await sent.request;
      if (unmountedRef.current || bookIdRef.current !== bookId) {
        return;
      }
      applyHighlightsList([...highlightsRef.current, created]);
      recordHistory({ kind: 'highlight-create', highlight: created });
      setSelectedHighlightId(created.id);
      onSelectHighlightRef.current?.(created.id);
      if (isCurrentHighlightSave(activeSave)) {
        if (activeSave.edited) {
          const savedBase = makeHighlightBase(created);
          setHighlightDraft((prev) =>
            prev && (!prev.highlightId || prev.highlightId === created.id)
              ? {
                  ...prev,
                  mode: 'edit',
                  highlightId: created.id,
                  base: savedBase,
                }
              : prev,
          );
        } else {
          closeHighlightDraft();
          onCreateClozeFromHighlightRef.current({
            highlightId: created.id,
            bookId,
            bookTitle,
            pageIndex: created.pageIndex,
            quotedText: created.quotedText,
            noteText: created.noteText,
          });
        }
      }
    } catch (err) {
      if (!unmountedRef.current && (!activeSave || isCurrentHighlightSave(activeSave))) {
        reportError(String(err));
      }
    } finally {
      if (!unmountedRef.current && (!activeSave || isCurrentHighlightSave(activeSave))) {
        savingRef.current = null;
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
      if (isSavingHighlight || savingRef.current) {
        return;
      }
      const removed = highlightsRef.current.find((item) => item.id === highlightId);
      setIsSavingHighlight(true);
      setPaneError(null);
      let activeSave: SavingDraft | null = null;
      try {
        const sent = sendDraft(highlightDraft, ashApi.libraryDeleteHighlight(highlightId), 'delete');
        activeSave = sent.save;
        await sent.request;
        if (unmountedRef.current || bookIdRef.current !== bookId) {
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
        // Xóa thắng cho chính highlight vừa xóa, không đóng nhầm nháp của highlight khác.
        if (draftRef.current?.highlightId === highlightId) {
          clearNativeSelection();
        }
        setHighlightDraft((current) =>
          current?.highlightId === highlightId ? null : current,
        );
      } catch (err) {
        if (!unmountedRef.current && (!activeSave || isCurrentHighlightSave(activeSave))) {
          reportError(String(err));
        }
      } finally {
        if (!unmountedRef.current && (!activeSave || isCurrentHighlightSave(activeSave))) {
          savingRef.current = null;
          setIsSavingHighlight(false);
        }
      }
    },
    [
      applyHighlightsList,
      bookId,
      clearNativeSelection,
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
    setHighlightDraft: updateHighlightDraft,
    customTagInput,
    setCustomTagInput: updateCustomTagInput,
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
