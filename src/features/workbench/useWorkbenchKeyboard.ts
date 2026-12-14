import { useEffect, useRef } from 'react';
import {
  isAltChordShortcut,
  isSingleKeyShortcut,
  isSplitToggleShortcut,
  shouldIgnoreGlobalShortcut,
} from '../../lib/keyboard';
import type {
  QBankPreviewDetail,
  SrsRatingCode,
  StudySessionStateDto,
} from '../../lib/tauriApi';
import type { WorkbenchViewMode } from './workbenchHelpers';

export interface UseWorkbenchKeyboardOptions {
  viewMode: WorkbenchViewMode;
  isStrictExam: boolean;
  isDesktop: boolean;
  splitOpen: boolean;
  currentSession: StudySessionStateDto['session'] | null;
  activeItem: StudySessionStateDto['activeItem'] | null;
  selectedOptionOrdinal: number | null;
  previewDetail: QBankPreviewDetail | null;
  previewChecked: boolean;
  onToggleSplitPane: () => void;
  onToggleSplitSwapped: () => void;
  onPickSessionOption: (ordinal: number) => void;
  onPickPreviewOption: (ordinal: number) => void;
  onOverrideSrsRating: (code: SrsRatingCode) => void;
  onToggleClues: () => void;
  onOpenInlineClozeFromQuestion: () => void;
  onSubmitTutorItem: () => void;
  onCheckPreview: () => void;
}

export function useWorkbenchKeyboard({
  viewMode,
  isStrictExam,
  isDesktop,
  splitOpen,
  currentSession,
  activeItem,
  selectedOptionOrdinal,
  previewDetail,
  previewChecked,
  onToggleSplitPane,
  onToggleSplitSwapped,
  onPickSessionOption,
  onPickPreviewOption,
  onOverrideSrsRating,
  onToggleClues,
  onOpenInlineClozeFromQuestion,
  onSubmitTutorItem,
  onCheckPreview,
}: UseWorkbenchKeyboardOptions): void {
  const composingRef = useRef(false);

  useEffect(() => {
    const onCompositionStart = () => {
      composingRef.current = true;
    };
    const onCompositionEnd = () => {
      composingRef.current = false;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || viewMode === 'setup') {
        return;
      }

      const activeEl = document.activeElement;
      if (
        document.querySelector('dialog[open]:not(.is-docked), .evidence-sheet.is-open') !== null ||
        activeEl?.closest?.('dialog[open]:not(.is-docked)') != null
      ) {
        return;
      }

      if (isSplitToggleShortcut(event, activeEl, composingRef.current)) {
        if (!isStrictExam && isDesktop) {
          event.preventDefault();
          onToggleSplitPane();
        }
        return;
      }

      if (isAltChordShortcut(event, 's', activeEl, composingRef.current)) {
        if (!isStrictExam && isDesktop && splitOpen) {
          event.preventDefault();
          onToggleSplitSwapped();
        }
        return;
      }

      if (shouldIgnoreGlobalShortcut(event, activeEl, composingRef.current)) {
        return;
      }

      // 1-4: either select option OR 1-tap FSRS override when revealed
      for (const digit of ['1', '2', '3', '4'] as const) {
        if (isSingleKeyShortcut(event, digit, activeEl, composingRef.current)) {
          const num = Number.parseInt(digit, 10);
          if (viewMode === 'session' && currentSession && activeItem) {
            const reveal =
              (currentSession.mode === 'tutor' && activeItem.isSubmitted) ||
              (currentSession.mode === 'exam' && currentSession.status === 'submitted');
            if (
              !activeItem.isLocked &&
              !activeItem.isSubmitted &&
              currentSession.status === 'inProgress'
            ) {
              const opt = activeItem.options[num - 1];
              if (opt) {
                event.preventDefault();
                onPickSessionOption(opt.ordinal);
              }
            } else if (reveal && !isStrictExam && activeItem.srs?.lastLogId) {
              event.preventDefault();
              onOverrideSrsRating(num as SrsRatingCode);
            }
          } else if (viewMode === 'quickPreview' && previewDetail && !previewChecked) {
            const opt = previewDetail.options[num - 1];
            if (opt) {
              event.preventDefault();
              onPickPreviewOption(opt.ordinal);
            }
          }
          return;
        }
      }

      if (isSingleKeyShortcut(event, 'h', activeEl, composingRef.current)) {
        if (isStrictExam) {
          return;
        }
        const phrases =
          viewMode === 'session'
            ? activeItem && !activeItem.isLocked
              ? activeItem.keyInfoPhrases
              : []
            : [];
        if (phrases.length > 0) {
          event.preventDefault();
          onToggleClues();
        }
        return;
      }

      if (isSingleKeyShortcut(event, 'c', activeEl, composingRef.current)) {
        if (!isStrictExam) {
          event.preventDefault();
          onOpenInlineClozeFromQuestion();
        }
        return;
      }

      if (isSingleKeyShortcut(event, 'Enter', activeEl, composingRef.current)) {
        // Allow native Enter activation on focused non-option buttons
        if (
          activeEl &&
          activeEl.tagName?.toUpperCase() === 'BUTTON' &&
          !activeEl.classList.contains('option-btn')
        ) {
          return;
        }
        if (
          viewMode === 'session' &&
          currentSession?.mode === 'tutor' &&
          currentSession.status === 'inProgress' &&
          activeItem &&
          !activeItem.isLocked &&
          !activeItem.isSubmitted &&
          selectedOptionOrdinal !== null
        ) {
          event.preventDefault();
          onSubmitTutorItem();
        } else if (viewMode === 'quickPreview' && previewDetail && !previewChecked) {
          event.preventDefault();
          onCheckPreview();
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
    viewMode,
    isStrictExam,
    isDesktop,
    splitOpen,
    currentSession,
    activeItem,
    selectedOptionOrdinal,
    previewDetail,
    previewChecked,
    onToggleSplitPane,
    onToggleSplitSwapped,
    onPickSessionOption,
    onPickPreviewOption,
    onOverrideSrsRating,
    onToggleClues,
    onOpenInlineClozeFromQuestion,
    onSubmitTutorItem,
    onCheckPreview,
  ]);
}
