import { createStoreWriter } from '../../lib/storeGeneration';
import { type FormEvent, type MutableRefObject, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ashApi,
  type LibraryBookmark,
  type LibraryHighlight,
  type NormalizedRect,
} from '../../lib/tauriApi';
import { useSectionDraft } from '../../components/ConfirmDialog';
import type { HighlightDraft, HighlightDraftState, HighlightDraftStore, HighlightEditor, HighlightWrite } from './PdfAnnotationSidebar';
import {
  type HighlightColorKey,
  type PageSelectionPayload,
  resolveHighlightColorOption,
} from './PdfPageCanvas';
import type { PendingTouchSelection } from './PdfQuickHighlightPill';
import type { PdfHighlightClozeTarget } from './PdfReaderPane';
import type { PdfHistoryEntry } from './pdfHistory';

// Mỗi khung đọc chỉ giữ các lần ghi của một sách. Đổi bố cục giữ nguyên
// định danh nháp, kể cả khi lúc đó chưa có khung nào để nhận kết quả IPC.
function openDrafts(bookId: string, store?: HighlightDraftStore): HighlightDraftState {
  const saved = store?.current;
  if (!saved || saved.bookId !== bookId) return { bookId, editor: null, writes: [], waiting: [] };
  const editor = saved.editor;
  const submitted = saved.writes.find(write => write.editor?.id === editor?.id)?.editor;
  // Đã gửi nguyên nháp thì ẩn tạm. Khi mở lại cùng pin phải dùng chính
  // bản đã gửi (và khóa của nó), không dùng dữ liệu cũ vừa đọc từ SQLite.
  return submitted && editor?.version === submitted.version ? { ...saved, editor: null } : saved;
}

function upsert<T extends { id: string }>(list: T[], saved: T) {
  return list.some(item => item.id === saved.id)
    ? list.map(item => item.id === saved.id ? saved : item)
    : [...list, saved];
}

// Chỉ cần giữ phần thay đổi trong lúc Promise.all mở PDF và tải danh sách.
// null đánh dấu mục đã xóa để bản đọc cũ không đưa nó trở lại.
function mergeLoaded<T extends { id: string }>(loaded: T[], changes?: Map<string, T | null>) {
  if (!changes?.size) return loaded;
  const items = new Map(loaded.map(item => [item.id, item]));
  for (const [id, item] of changes) {
    if (item) items.set(id, item);
    else items.delete(id);
  }
  return [...items.values()];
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
  const capturingTouchBtnRef = useRef(false);
  const [writeStore] = useState(createStoreWriter);
  const [preferredColor, setPreferredColor] = useState<HighlightColorKey>('amber');
  const [drafts, setDrafts] = useState(() => openDrafts(bookId, draftStore));
  // Khóa ngay trong cùng lượt bấm, trước khi React vẽ lại.
  const current = useRef(drafts);
  const publish = useCallback((next: HighlightDraftState) => {
    current.current = next;
    if (draftStore) draftStore.current = next.editor || next.writes.length || next.waiting.length ? next : null;
    setDrafts(next);
  }, [draftStore]);
  useLayoutEffect(() => {
    if (current.current.bookId !== bookId) publish(openDrafts(bookId, draftStore));
  }, [bookId, draftStore, publish]);

  const { editor, writes, waiting } = drafts;
  const highlightDraft = editor?.draft ?? null;
  const customTagInput = editor?.customTagInput ?? '';
  // Khóa nút theo nháp, còn hoàn tác phải đợi tất cả lần ghi của sách.
  const isSavingHighlight = writes.some(write => write.editor?.id === editor?.id);
  const hasPendingHighlightWrite = writes.length > 0;
  isSavingHighlightRef.current = hasPendingHighlightWrite;
  useSectionDraft(() => writes.some(write => write.editor) ? 'busy' : waiting.length ? 'dirty' : 'clean');

  const changeEditor = (update: (entry: HighlightEditor) => HighlightEditor) => {
    const state = current.current;
    if (state.editor && state.editor.id === editor?.id) {
      publish({ ...state, editor: { ...update(state.editor), version: state.editor.version + 1 } });
    }
  };
  const updateHighlightDraft = (update: (draft: HighlightDraft) => HighlightDraft) =>
    changeEditor(entry => ({ ...entry, draft: update(entry.draft) }));
  const updateCustomTagInput = (value: string) =>
    changeEditor(entry => ({ ...entry, customTagInput: value }));

  const loading = useRef<{
    highlights: Map<string, LibraryHighlight | null>;
    bookmarks: Map<string, LibraryBookmark | null>;
  } | null>(null);

  const applyLoadedAnnotations = (loadedHighlights: LibraryHighlight[], loadedBookmarks: LibraryBookmark[]) => {
    const changes = loading.current;
    loading.current = null;
    applyHighlightsList(mergeLoaded(loadedHighlights, changes?.highlights));
    const next = mergeLoaded(loadedBookmarks, changes?.bookmarks);
    if (changes?.bookmarks.size) next.sort((a, b) => a.pageIndex - b.pageIndex);
    applyBookmarksList(next);
  };

  const [pendingTouchSelection, setPendingTouchSelection] =
    useState<PendingTouchSelection | null>(null);
  const [bookmarkTarget, setBookmarkTarget] = useState<{
    pageIndex: number;
    bookmark: LibraryBookmark | null;
  } | null>(null);
  const bookmarkPopoverOpen = bookmarkTarget !== null;
  const [bookmarkLabelInput, setBookmarkLabelInput] = useState('');
  const [isSavingBookmark, setIsSavingBookmark] = useState(false);
  const bookmarkSaveRef = useRef<{ edited: boolean } | null>(null);
  isSavingBookmarkRef.current = isSavingBookmark;

  const closeBookmark = useCallback(() => {
    bookmarkSaveRef.current = null;
    setIsSavingBookmark(false);
    setBookmarkTarget(null);
  }, []);

  const markBookmarkEdited = () => {
    if (bookmarkSaveRef.current) bookmarkSaveRef.current.edited = true;
  };
  const updateBookmarkLabelInput = (next: string) => {
    markBookmarkEdited();
    setBookmarkLabelInput(next);
  };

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
    const state = current.current;
    publish({ ...state, editor: null });
    clearNativeSelection();
  }, [clearNativeSelection, publish]);

  const resetAnnotationsForBook = useCallback(() => {
    loading.current = { highlights: new Map(), bookmarks: new Map() };
    closeBookmark();
  }, [closeBookmark]);

  // Một trang có thể có nhiều dấu. Giữ cả trang và ID lúc mở khung,
  // kể cả khi cuộn hoặc khi danh sách tải về sau lần tạo đầu tiên.
  const currentPageBookmark = bookmarkTarget
    ? bookmarkTarget.bookmark
    : bookmarks.find(bm => bm.pageIndex === visiblePage) ?? null;
  const openBookmarkPopover = useCallback(() => {
    if (bookmarkPopoverOpen) return;
    clearNativeSelection();
    setBookmarkLabelInput(currentPageBookmark?.label ?? `Trang ${visiblePage + 1}`);
    setBookmarkTarget({ pageIndex: visiblePage, bookmark: currentPageBookmark });
  }, [bookmarkPopoverOpen, clearNativeSelection, currentPageBookmark, visiblePage]);

  const select = (id: string | null) => {
    setSelectedHighlightId(id);
    onSelectHighlightRef.current?.(id);
  };

  const openEditor = (draft: HighlightDraft) => {
    clearNativeSelection();
    const state = current.current;
    const id = draft.highlightId;
    const pending = id && state.writes.find(write => write.editor?.draft.highlightId === id)?.editor;
    const failed = id && state.waiting.find(entry => entry.draft.highlightId === id);
    const entry = pending || failed || { id: Symbol(), version: 0, draft, customTagInput: '' };
    publish({
      ...state,
      editor: pending ? { ...pending, version: pending.version + 1 } : entry,
      waiting: failed ? state.waiting.filter(item => item !== failed) : state.waiting,
    });
    if (id) select(id);
    void Promise.resolve(ashApi.librarySuggestTermTags(draft.quotedText)).then(suggestedTags => {
      const latest = current.current;
      if (unmountedRef.current || latest.editor?.id !== entry.id) return;
      // Gợi ý tự động không phải thao tác gõ thêm.
      publish({ ...latest, editor: { ...latest.editor, draft: { ...latest.editor.draft, suggestedTags } } });
    }).catch(() => {});
  };

  const handleTextSelection = (pageIndex: number, quotedText: string, rects: NormalizedRect[]) => {
    const base = { colorKey: preferredColor, noteText: '', termTags: [] };
    openEditor({ mode: 'create', pageIndex, rects, quotedText, ...base, suggestedTags: [], base });
  };

  const handleSelectHighlight = (hl: LibraryHighlight) => {
    if (hl.bookId !== bookId) return;
    const base = makeHighlightBase(hl);
    openEditor({
      mode: 'edit', highlightId: hl.id, pageIndex: hl.pageIndex, rects: hl.rects,
      quotedText: hl.quotedText, ...base, suggestedTags: [], base,
    });
  };

  const toggleDraftTag = (tag: string) => {
    const clean = tag.trim();
    if (!clean) return;
    updateHighlightDraft(draft => {
      const has = draft.termTags.some(t => t.toLowerCase() === clean.toLowerCase());
      const termTags = has
        ? draft.termTags.filter(t => t.toLowerCase() !== clean.toLowerCase())
        : [...draft.termTags, clean];
      return { ...draft, termTags };
    });
  };

  const addCustomTagToDraft = () => {
    const clean = customTagInput.trim();
    if (!clean || !highlightDraft) return;
    if (!highlightDraft.termTags.some(t => t.toLowerCase() === clean.toLowerCase())) toggleDraftTag(clean);
    updateCustomTagInput('');
  };

  // Chỉ lần ghi của đúng sách và đúng nháp được đóng hoặc cập nhật khung.
  const finishWrite = useEffectEvent((write: HighlightWrite, result: Awaited<HighlightWrite['result']>) => {
    const state = current.current;
    if (state.bookId !== bookId || !state.writes.includes(write)) return;
    const next = { ...state, writes: state.writes.filter(item => item !== write) };
    const submitted = write.editor;
    const active = submitted && submitted.id === state.editor?.id ? state.editor : null;
    if ('error' in result) {
      if (submitted && !active) next.waiting = [...state.waiting, submitted];
      publish(next);
      reportError(String(result.error));
      return;
    }

    const saved = result.saved;
    const deleteId = write.kind === 'delete' && submitted?.draft.highlightId;
    const before = write.before;
    if (saved) {
      loading.current?.highlights.set(saved.id, saved);
      applyHighlightsList(upsert(highlightsRef.current, saved));
      if (!submitted?.draft.highlightId) recordHistory({ kind: 'highlight-create', highlight: saved });
      else if (before) recordHistory({ kind: 'highlight-update', before, after: saved });
      if (!submitted?.draft.highlightId && (!state.editor || active)) select(saved.id);
    } else if (deleteId) {
      loading.current?.highlights.set(deleteId, null);
      applyHighlightsList(highlightsRef.current.filter(item => item.id !== deleteId));
      if (before) recordHistory({ kind: 'highlight-delete', highlight: before });
      if (selectedHighlightId === deleteId && (!state.editor || active)) select(null);
    }

    if (active && submitted) {
      if (saved && active.version !== submitted.version) {
        next.editor = {
          ...active,
          draft: { ...active.draft, mode: 'edit', highlightId: saved.id, base: makeHighlightBase(saved) },
        };
      } else {
        next.editor = null;
        clearNativeSelection();
      }
    }
    publish(next);
    // Sau khi xoay, nháp đã gửi có thể đang ẩn. Mở thẻ nếu không còn khung đang sửa.
    if (write.kind === 'cloze' && saved && !next.editor) {
      onCreateClozeFromHighlightRef.current?.({
        highlightId: saved.id, bookId, bookTitle, pageIndex: saved.pageIndex,
        quotedText: saved.quotedText, noteText: saved.noteText,
      });
    }
  });

  // Dựng lại khung khi xoay máy thì nhận tiếp kết quả đang chờ, kể cả
  // Promise đã kết thúc trong khoảng thời gian không có khung nào.
  useLayoutEffect(() => {
    let live = true;
    for (const write of writes) {
      void write.result.then(result => {
        if (live) finishWrite(write, result);
      });
    }
    return () => { live = false; };
  }, [writes]);

  useEffect(() => {
    const state = current.current;
    if (state.editor || !state.waiting.length) return;
    const [first, ...rest] = state.waiting;
    publish({ ...state, editor: first, waiting: rest });
    if (first.draft.highlightId) select(first.draft.highlightId);
  }, [editor, waiting]);

  const writeHighlight = (
    entry: HighlightEditor | null,
    kind: HighlightWrite['kind'],
    send: () => Promise<LibraryHighlight | void>,
  ) => {
    const state = current.current;
    if (state.bookId !== bookId || state.writes.some(item => item.editor?.id === entry?.id)) return;
    const target = entry?.draft.highlightId;
    const before = target ? highlightsRef.current.find(item => item.id === target) : undefined;
    // Luôn nhận cả lỗi ngay khi gửi, dù khung đã gỡ trước khi IPC trả về.
    const result = Promise.resolve().then(() => writeStore(send)).then(
      saved => ({ saved }),
      (error: unknown) => ({ error }),
    );
    const write: HighlightWrite = { editor: entry, before, kind, result };
    setPaneError(null);
    publish({ ...state, writes: [...state.writes, write] });
    return result;
  };

  const handleSaveHighlight = (kind: 'save' | 'cloze' = 'save') => {
    const entry = current.current.editor;
    if (!entry || entry.id !== editor?.id) return;
    const { highlightId, pageIndex, rects, quotedText, colorKey, noteText, termTags } = entry.draft;
    const fields = { colorKey, noteText, termTags };
    return writeHighlight(entry, kind, () => highlightId
      ? ashApi.libraryUpdateHighlight(highlightId, fields)
      : ashApi.libraryCreateHighlight({ bookId, pageIndex, rects, quotedText, ...fields }));
  };

  const handleCreateClozeFromDraft = () => {
    if (!highlightDraft || isSavingHighlight || !onCreateClozeFromHighlightRef.current) return;
    const { highlightId, pageIndex, quotedText, noteText } = highlightDraft;
    if (!highlightId) return handleSaveHighlight('cloze');
    onCreateClozeFromHighlightRef.current({ highlightId, bookId, bookTitle, pageIndex, quotedText, noteText });
    closeHighlightDraft();
  };

  type Selection = Pick<HighlightDraft, 'pageIndex' | 'quotedText' | 'rects'>;
  const quickCreate = (target: Selection, colorKey: HighlightColorKey, kind: 'save' | 'cloze') => {
    if (current.current.editor || (kind === 'cloze' && !onCreateClozeFromHighlightRef.current)) return;
    setPreferredColor(colorKey);
    clearNativeSelection();
    const { pageIndex, quotedText, rects } = target;
    return writeHighlight(null, kind, () => ashApi.libraryCreateHighlight({
      bookId, pageIndex, rects, quotedText, colorKey, noteText: '', termTags: [],
    }));
  };

  const handleDeleteHighlight = (id: string) => {
    const entry = current.current.editor;
    if (entry?.draft.highlightId !== id) return;
    return writeHighlight(entry, 'delete', () => ashApi.libraryDeleteHighlight(id));
  };

  const writeBookmark = async (remove: boolean) => {
    if (!bookmarkTarget || bookmarkSaveRef.current || (!remove && (composingRef.current || isComposing))) return;
    const { pageIndex, bookmark: existing } = bookmarkTarget;
    if (remove && !existing) return;
    const label = bookmarkLabelInput.trim() || `Trang ${pageIndex + 1}`;
    const save = { edited: false };
    bookmarkSaveRef.current = save;
    setIsSavingBookmark(true);
    setPaneError(null);
    const currentSave = () => !unmountedRef.current && current.current.bookId === bookId && bookmarkSaveRef.current === save;
    try {
      let saved: LibraryBookmark | null = null;
      if (remove && existing) {
        await writeStore(() => ashApi.libraryDeleteBookmark(existing.id));
        if (!currentSave()) return;
        loading.current?.bookmarks.set(existing.id, null);
        applyBookmarksList(bookmarksRef.current.filter(item => item.id !== existing.id));
        recordHistory({ kind: 'bookmark-delete', bookmark: existing });
      } else {
        saved = await writeStore(() => existing
          ? ashApi.libraryUpdateBookmark(existing.id, label)
          : ashApi.libraryCreateBookmark(bookId, pageIndex, label));
        if (!currentSave()) return;
        loading.current?.bookmarks.set(saved.id, saved);
        applyBookmarksList(upsert(bookmarksRef.current, saved).sort((a, b) => a.pageIndex - b.pageIndex));
        recordHistory(existing
          ? { kind: 'bookmark-update', before: existing, after: saved }
          : { kind: 'bookmark-create', bookmark: saved });
      }
      setBookmarkTarget(save.edited ? { pageIndex, bookmark: saved } : null);
    } catch (err) {
      if (currentSave()) reportError(String(err));
    } finally {
      if (currentSave()) {
        bookmarkSaveRef.current = null;
        setIsSavingBookmark(false);
      }
    }
  };

  const handleSaveBookmark = (event: FormEvent) => {
    event.preventDefault();
    return writeBookmark(false);
  };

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
    hasPendingHighlightWrite,
    pendingTouchSelection,
    capturingTouchBtnRef,
    bookmarkPopoverOpen,
    closeBookmark,
    markBookmarkEdited,
    markHighlightEdited: () => changeEditor(entry => entry),
    applyLoadedAnnotations,
    bookmarkPage: bookmarkTarget?.pageIndex ?? visiblePage,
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
    handleQuickCreateHighlight: (target: Selection, color: HighlightColorKey) => quickCreate(target, color, 'save'),
    handleQuickCreateCloze: (target: Selection) => quickCreate(target, preferredColor, 'cloze'),
    handleDeleteHighlight,
    handleSaveBookmark,
    handleRemoveBookmark: () => writeBookmark(true),
  };
}
