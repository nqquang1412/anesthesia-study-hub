import { type MutableRefObject, type RefObject, useEffect } from 'react';
import { isGlobalChordShortcut, shouldIgnoreGlobalShortcut } from '../../lib/keyboard';
import { HIGHLIGHT_COLOR_OPTIONS, type HighlightColorKey } from './PdfPageCanvas';
import type { NavHistoryEntry } from './PdfReaderToolbar';
import type { PdfHistoryEntry } from './pdfHistory';

export interface UsePdfReaderShortcutsOptions {
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  searchInputRef: RefObject<HTMLInputElement | null>;
  composingRef: MutableRefObject<boolean>;
  setComposingState: (next: boolean) => void;
  scalePermilleRef: MutableRefObject<number>;
  changeScale: (nextScale: number, immediateRender?: boolean) => void;
  undoStackRef: MutableRefObject<PdfHistoryEntry[]>;
  redoStackRef: MutableRefObject<PdfHistoryEntry[]>;
  navBackStackRef: MutableRefObject<NavHistoryEntry[]>;
  navForwardStackRef: MutableRefObject<NavHistoryEntry[]>;
  pendingTouchRef: MutableRefObject<{ pageIndex: number } | null>;
  hasHighlightDraft: boolean;
  bookmarkPopoverOpen: boolean;
  searchOpen: boolean;
  clearNativeSelection: () => void;
  setSearchOpen: (open: boolean) => void;
  closeSearchBar: () => void;
  closeHighlightDraft: () => void;
  setBookmarkPopoverOpen: (open: boolean) => void;
  openBookmarkPopover: () => void;
  setPreferredColor: (colorKey: HighlightColorKey) => void;
  handleUndo: () => Promise<void>;
  handleRedo: () => Promise<void>;
  handleNavBack: () => void;
  handleNavForward: () => void;
}

export function usePdfReaderShortcuts({
  scrollContainerRef,
  searchInputRef,
  composingRef,
  setComposingState,
  scalePermilleRef,
  changeScale,
  undoStackRef,
  redoStackRef,
  navBackStackRef,
  navForwardStackRef,
  pendingTouchRef,
  hasHighlightDraft,
  bookmarkPopoverOpen,
  searchOpen,
  clearNativeSelection,
  setSearchOpen,
  closeSearchBar,
  closeHighlightDraft,
  setBookmarkPopoverOpen,
  openBookmarkPopover,
  setPreferredColor,
  handleUndo,
  handleRedo,
  handleNavBack,
  handleNavForward,
}: UsePdfReaderShortcutsOptions): void {
  // Ctrl+Wheel / trackpad pinch zoom with smooth debounced PDFium re-rasterization
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) {
      return;
    }
    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }
      event.preventDefault();
      if (!Number.isFinite(event.deltaY) || event.deltaY === 0) {
        return;
      }
      const absY = Math.abs(event.deltaY);
      const deltaPermille =
        absY < 40
          ? Math.round((-event.deltaY * 6) / 50) * 50 || (event.deltaY < 0 ? 50 : -50)
          : event.deltaY < 0
            ? 100
            : -100;
      changeScale(scalePermilleRef.current + deltaPermille, false);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, [changeScale, scalePermilleRef, scrollContainerRef]);

  // Global keyboard shortcuts: Ctrl+F opens search; zoom, undo/redo, nav, & single-key shortcuts strictly gated by IME & editable elements
  useEffect(() => {
    const onCompositionStart = () => setComposingState(true);
    const onCompositionEnd = () => setComposingState(false);

    const onKeyDown = (event: KeyboardEvent) => {
      if (
        isGlobalChordShortcut(event, 'f', composingRef.current) &&
        !shouldIgnoreGlobalShortcut(event, document.activeElement, composingRef.current)
      ) {
        event.preventDefault();
        clearNativeSelection();
        setSearchOpen(true);
        requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
        return;
      }

      if ((event.ctrlKey || event.metaKey) && !event.altKey && !composingRef.current) {
        if (!event.isComposing && event.keyCode !== 229) {
          const activeEl = document.activeElement;
          const hasOpenNativeDialog =
            document.querySelector('dialog[open]') !== null ||
            activeEl?.closest?.('dialog[open]') != null;
          if (
            !hasOpenNativeDialog &&
            !hasHighlightDraft &&
            !bookmarkPopoverOpen &&
            !shouldIgnoreGlobalShortcut(event, activeEl, composingRef.current)
          ) {
            const lowerKey = event.key.toLowerCase();
            if (lowerKey === 'z' && !event.shiftKey) {
              if (undoStackRef.current.length > 0) {
                event.preventDefault();
                void handleUndo();
                return;
              }
            } else if ((lowerKey === 'z' && event.shiftKey) || (lowerKey === 'y' && !event.shiftKey)) {
              if (redoStackRef.current.length > 0) {
                event.preventDefault();
                void handleRedo();
                return;
              }
            }
          }
          if (event.key === '+' || event.key === '=') {
            event.preventDefault();
            changeScale(scalePermilleRef.current + 150, true);
            return;
          }
          if (event.key === '-' || event.key === '_') {
            event.preventDefault();
            changeScale(scalePermilleRef.current - 150, true);
            return;
          }
          if (event.key === '0') {
            event.preventDefault();
            changeScale(1000, true);
            return;
          }
        }
      }

      if (event.altKey && !event.ctrlKey && !event.metaKey && !composingRef.current) {
        if (!event.isComposing && event.keyCode !== 229) {
          const activeEl = document.activeElement;
          const hasOpenNativeDialog =
            document.querySelector('dialog[open]') !== null ||
            activeEl?.closest?.('dialog[open]') != null;
          if (
            !hasOpenNativeDialog &&
            !hasHighlightDraft &&
            !bookmarkPopoverOpen &&
            !shouldIgnoreGlobalShortcut(event, activeEl, composingRef.current)
          ) {
            if (event.key === 'ArrowLeft' && navBackStackRef.current.length > 0) {
              event.preventDefault();
              handleNavBack();
              return;
            }
            if (event.key === 'ArrowRight' && navForwardStackRef.current.length > 0) {
              event.preventDefault();
              handleNavForward();
              return;
            }
          }
        }
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (shouldIgnoreGlobalShortcut(event, document.activeElement, composingRef.current)) {
        return;
      }

      if (event.key === 'b' || event.key === 'B') {
        event.preventDefault();
        openBookmarkPopover();
      } else if (event.key >= '1' && event.key <= '5') {
        const idx = Number.parseInt(event.key, 10) - 1;
        const option = HIGHLIGHT_COLOR_OPTIONS[idx];
        if (option) {
          setPreferredColor(option.key);
        }
      } else if (event.key === 'Escape') {
        if (hasHighlightDraft) {
          closeHighlightDraft();
        } else if (bookmarkPopoverOpen) {
          setBookmarkPopoverOpen(false);
        } else if (searchOpen) {
          closeSearchBar();
        } else if (pendingTouchRef.current) {
          clearNativeSelection();
        }
      }
    };

    window.addEventListener('compositionstart', onCompositionStart, true);
    window.addEventListener('compositionend', onCompositionEnd, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('compositionstart', onCompositionStart, true);
      window.removeEventListener('compositionend', onCompositionEnd, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    bookmarkPopoverOpen,
    changeScale,
    clearNativeSelection,
    closeHighlightDraft,
    closeSearchBar,
    composingRef,
    handleNavBack,
    handleNavForward,
    handleRedo,
    handleUndo,
    hasHighlightDraft,
    navBackStackRef,
    navForwardStackRef,
    openBookmarkPopover,
    pendingTouchRef,
    redoStackRef,
    scalePermilleRef,
    searchInputRef,
    searchOpen,
    setBookmarkPopoverOpen,
    setComposingState,
    setPreferredColor,
    setSearchOpen,
    undoStackRef,
  ]);
}
