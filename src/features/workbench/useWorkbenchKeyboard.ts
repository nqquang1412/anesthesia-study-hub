import { useEffect, useRef } from 'react';
import { useSingleKeyShortcuts } from '../../lib/uiPrefs';
import {
  isAltChordShortcut,
  isEditableTarget,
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

const optionSelector = '.option-list button.option-btn';
const optionKeys = ['1', '2', '3', '4'] as const;

// Phím số chuyển cả lựa chọn và tiêu điểm để Enter không kích hoạt nút cũ.
function followOptionFocus(index: number) {
  const target = document.querySelectorAll<HTMLButtonElement>(optionSelector)[index];
  if (!target || target.disabled) return;
  target.focus({ preventScroll: true });

  // Chỉ cuộn trong khung câu hỏi nếu lựa chọn bị khuất.
  const pane = target.closest<HTMLElement>('.desk-pane');
  if (!pane) return;
  const frame = pane.getBoundingClientRect();
  const item = target.getBoundingClientRect();
  if (item.top >= frame.top && item.bottom <= frame.bottom) return;
  const gap = 6;
  pane.scrollTop += item.top < frame.top || item.height > frame.height - 2 * gap
    ? item.top - frame.top - gap
    : item.bottom - frame.bottom + gap;
}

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
  const shortcuts = useSingleKeyShortcuts();

  useEffect(() => {
    if (!shortcuts || viewMode === 'setup') return;
    const options = document.querySelectorAll<HTMLButtonElement>(optionSelector);
    const annotated: HTMLButtonElement[] = [];
    optionKeys.forEach((key, index) => {
      const button = options[index];
      if (!button || button.disabled) return;
      annotated.push(button);
      button.setAttribute('aria-keyshortcuts', key);
      button.title = `Chọn đáp án ${button.querySelector('.option-badge')?.textContent ?? key} (${key})`;
    });
    return () => {
      annotated.forEach(button => {
        button.removeAttribute('aria-keyshortcuts');
        button.removeAttribute('title');
      });
    };
  }, [shortcuts, viewMode, currentSession, activeItem, previewDetail, previewChecked]);

  useEffect(() => {
    const onCompositionStart = () => {
      composingRef.current = true;
    };
    const onCompositionEnd = () => {
      composingRef.current = false;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || viewMode === 'setup' ||
          (event.target instanceof Element && isEditableTarget(event.target))) {
        return;
      }

      const activeEl = document.activeElement;
      // Khung tạo thẻ tự xử lý mọi phím bấm bên trong nó.
      if (activeEl?.closest('.inline-cloze-drawer')) return;
      if (
        document.querySelector('dialog[open]:not(.is-docked), .evidence-sheet.is-open') !== null ||
        activeEl?.closest?.('dialog[open]:not(.is-docked)') != null
      ) {
        return;
      }

      if (event.repeat) {
        // Browsers also repeat native Enter clicks. Holding Enter must not save the draft again.
        if (activeEl?.matches('button.option-btn') &&
            isSingleKeyShortcut(event, 'Enter', activeEl, composingRef.current)) {
          event.preventDefault();
        }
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
      for (const digit of optionKeys) {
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
                followOptionFocus(num - 1);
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
              followOptionFocus(num - 1);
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
        // Giữ Enter gốc cho đáp án chưa chọn, các nút chức năng và mục điều hướng KHÁC mục hiện tại.
        // Chỉ mục điều hướng đang chọn (aria-current="page") được coi là "đứng yên" để Enter nộp đáp án.
        if (activeEl?.matches('button, a[href], summary, [role="button"]') &&
            !activeEl.matches('.option-btn[aria-pressed="true"], .top-nav button[aria-current="page"], .floating-pill button[aria-current="page"]')) {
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
        } else if (
          viewMode === 'quickPreview' && previewDetail && !previewChecked &&
          document.querySelector(`${optionSelector}[aria-pressed="true"]`)
        ) {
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
