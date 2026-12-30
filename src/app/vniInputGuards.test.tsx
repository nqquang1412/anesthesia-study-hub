import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from './CommandPalette';
import { PdfAnnotationSidebar } from '../features/library/PdfAnnotationSidebar';
import { Editor } from '../features/resources/editor/Editor';
import { create } from '../features/resources/model';
import { FlashcardEditorModal } from '../features/flashcards/FlashcardEditorModal';
import { registerBackLayer, handleBack } from '../lib/backStack';
import {
  isAltChordShortcut,
  isGlobalChordShortcut,
  isSingleKeyShortcut,
  shouldIgnoreGlobalShortcut,
} from '../lib/keyboard';
import { ashApi, type FlashcardDeckRecord } from '../lib/tauriApi';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const VNI_EXPECTED_NFC = 'Gây mê hồi sức';
const VNI_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
const VNI_SEQUENCE = 'Ga6y me6 ho62i su71c';

const DEFAULT_DECK: FlashcardDeckRecord = {
  id: 'deck-default',
  name: 'Bộ thẻ mặc định',
  description: null,
  colorToken: null,
  sortOrder: 0,
  isDefault: true,
  cardCount: 0,
  createdMs: 1735516800000,
  updatedMs: 1735516800000,
};

function setNativeInputValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const proto = el instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

// Mô phỏng listener phím tắt toàn cục của App.tsx (phím số 0-9 và Alt+1..7) để chống false pass.
function attachGlobalAppShortcuts() {
  const triggered: string[] = [];
  let explicitComposing = false;
  const onCompStart = () => { explicitComposing = true; };
  const onCompEnd = () => { explicitComposing = false; };
  const onKeyDown = (e: KeyboardEvent) => {
    for (const digit of VNI_DIGITS) {
      if (isSingleKeyShortcut(e, digit, document.activeElement, explicitComposing)) {
        e.preventDefault();
        triggered.push(`digit:${digit}`);
        return;
      }
    }
    for (const digit of ['1', '2', '3', '4', '5', '6', '7']) {
      if (isAltChordShortcut(e, digit, document.activeElement, explicitComposing)) {
        e.preventDefault();
        triggered.push(`alt+${digit}`);
        return;
      }
    }
  };
  window.addEventListener('compositionstart', onCompStart, true);
  window.addEventListener('compositionend', onCompEnd, true);
  window.addEventListener('keydown', onKeyDown);
  return {
    triggered,
    detach() {
      window.removeEventListener('compositionstart', onCompStart, true);
      window.removeEventListener('compositionend', onCompEnd, true);
      window.removeEventListener('keydown', onKeyDown);
    },
  };
}

function dispatchVniCompositionKeys(target: HTMLInputElement | HTMLTextAreaElement) {
  const preventedDigits: string[] = [];
  target.focus();
  target.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: 'a' }));

  for (const ch of VNI_SEQUENCE) {
    const isDigit = /[0-9]/.test(ch);
    const ev = new KeyboardEvent('keydown', {
      key: ch,
      keyCode: isDigit ? 229 : ch.toUpperCase().charCodeAt(0),
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(ev);
    if (isDigit && ev.defaultPrevented) preventedDigits.push(ch);
  }

  // Mô phỏng phím số VNI không có cờ isComposing khi vẫn focus trong ô nhập + tổ hợp Alt+2.
  const plainDigitEv = new KeyboardEvent('keydown', {
    key: '6',
    keyCode: 54,
    isComposing: false,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(plainDigitEv);
  if (plainDigitEv.defaultPrevented) preventedDigits.push('6-plain');

  const altDigitEv = new KeyboardEvent('keydown', {
    key: '2',
    altKey: true,
    keyCode: 50,
    isComposing: false,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(altDigitEv);
  if (altDigitEv.defaultPrevented) preventedDigits.push('alt+2');

  // Mô phỏng sửa dấu bằng Backspace trong lúc đang ghép.
  const bsEv = new KeyboardEvent('keydown', {
    key: 'Backspace',
    keyCode: 229,
    isComposing: true,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(bsEv);

  target.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: VNI_EXPECTED_NFC }));
  return { preventedDigits, backspacePrevented: bsEv.defaultPrevented };
}

describe('Bộ gõ VNI (phím số 0-9 + composing) trên 5 ô trọng điểm (#458)', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    vi.spyOn(ashApi, 'libraryListBooks').mockResolvedValue([]);
    vi.spyOn(ashApi, 'qbankSearchFts').mockResolvedValue([]);
    vi.spyOn(ashApi, 'resourceSearch').mockResolvedValue([]);
    vi.spyOn(ashApi, 'srsGetQueueCounts').mockResolvedValue({
      qbankDueCount: 0,
      qbankTotalCount: 0,
      flashcardDueCount: 0,
      flashcardTotalCount: 0,
    } as never);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('chặn toàn bộ phím số VNI 0-9, Alt+1..7 và Ctrl+K khi focus ô nhập hoặc đang composing; kích hoạt lại ngoài ô nhập', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const button = document.createElement('button');
    host.append(input, textarea, button);

    for (const digit of VNI_DIGITS) {
      const code = 48 + Number(digit);
      for (const el of [input, textarea]) {
        expect(shouldIgnoreGlobalShortcut({ key: digit, isComposing: false, keyCode: code }, el, false)).toBe(true);
        expect(isSingleKeyShortcut({ ctrlKey: false, metaKey: false, altKey: false, key: digit, isComposing: false, keyCode: code }, digit, el, false)).toBe(false);
        expect(isAltChordShortcut({ ctrlKey: false, metaKey: false, altKey: true, key: digit, isComposing: false, keyCode: code }, digit, el, false)).toBe(false);
      }
      expect(isSingleKeyShortcut({ ctrlKey: false, metaKey: false, altKey: false, key: digit, isComposing: true, keyCode: code }, digit, button, false)).toBe(false);
      expect(isSingleKeyShortcut({ ctrlKey: false, metaKey: false, altKey: false, key: digit, isComposing: false, keyCode: 229 }, digit, button, false)).toBe(false);
      expect(isSingleKeyShortcut({ ctrlKey: false, metaKey: false, altKey: false, key: digit, isComposing: false, keyCode: code }, digit, button, true)).toBe(false);
      expect(isAltChordShortcut({ ctrlKey: false, metaKey: false, altKey: true, key: digit, isComposing: true, keyCode: code }, digit, button, false)).toBe(false);
      expect(isAltChordShortcut({ ctrlKey: false, metaKey: false, altKey: true, key: digit, isComposing: false, keyCode: 229 }, digit, button, false)).toBe(false);
    }
    expect(isGlobalChordShortcut({ ctrlKey: true, metaKey: false, altKey: false, key: 'k', isComposing: true, keyCode: 75 }, 'k', false)).toBe(false);
    expect(isGlobalChordShortcut({ ctrlKey: true, metaKey: false, altKey: false, key: 'k', isComposing: false, keyCode: 229 }, 'k', false)).toBe(false);

    // Đối chứng dương tính chống false pass: listener toàn cục phải bắt '1' và 'Alt+2' khi focus ở button và không composing.
    const globalShortcuts = attachGlobalAppShortcuts();
    try {
      button.focus();
      button.dispatchEvent(new KeyboardEvent('keydown', { key: '1', keyCode: 49, bubbles: true, cancelable: true }));
      button.dispatchEvent(new KeyboardEvent('keydown', { key: '2', altKey: true, keyCode: 50, bubbles: true, cancelable: true }));
      expect(globalShortcuts.triggered).toEqual(['digit:1', 'alt+2']);
    } finally {
      globalShortcuts.detach();
    }
  });

  it('ô 1 & 2 (reader-tag và reader-note) · gõ chuỗi số VNI không nộp sớm (cả nhánh ref & 229), không kích hoạt phím tắt toàn cục hay đóng lớp Back', () => {
    const onAddCustomTag = vi.fn();
    const onCloseDraft = vi.fn();
    const onBackSpy = vi.fn(() => 'handled' as const);
    const removeBack = registerBackLayer(onBackSpy);
    const globalShortcuts = attachGlobalAppShortcuts();

    function Harness() {
      const [noteText, setNoteText] = useState('');
      const [customTag, setCustomTag] = useState('');
      const [composing, setComposing] = useState(false);
      const composingRef = useRef(false);
      const handleSetComposing = (next: boolean) => {
        composingRef.current = next;
        setComposing(next);
      };
      return (
        <PdfAnnotationSidebar
          highlightDraft={{
            mode: 'create',
            pageIndex: 0,
            rects: [],
            quotedText: 'Trích đoạn QA',
            colorKey: 'amber',
            noteText,
            termTags: [],
            suggestedTags: [],
            base: { colorKey: 'amber', noteText: '', termTags: [] },
          }}
          customTagInput={customTag}
          isSavingHighlight={false}
          canCreateCloze
          composingRef={composingRef}
          isComposing={composing}
          onSetComposingState={handleSetComposing}
          onCloseDraft={onCloseDraft}
          onSelectColor={vi.fn()}
          onNoteChange={setNoteText}
          onToggleTag={vi.fn()}
          onCustomTagInputChange={setCustomTag}
          onAddCustomTag={onAddCustomTag}
          onDeleteHighlight={vi.fn()}
          onCreateClozeFromDraft={vi.fn()}
          onSaveHighlight={vi.fn()}
        />
      );
    }

    try {
      act(() => root.render(<Harness />));
      const tagInput = host.querySelector<HTMLInputElement>('input[aria-label="Thêm thẻ thuật ngữ"]')!;
      const noteInput = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Ghi chú lề"]')!;
      expect(tagInput).toBeTruthy();
      expect(noteInput).toBeTruthy();

      // Ô 1: Thẻ thuật ngữ — bắn đủ chuỗi số VNI và kiểm cả hai ca Enter lúc composing (229 và WebView keyCode=13 khi composingRef=true).
      let tagResult!: ReturnType<typeof dispatchVniCompositionKeys>;
      act(() => {
        tagResult = dispatchVniCompositionKeys(tagInput);
      });
      expect(tagResult.preventedDigits).toEqual([]);
      expect(tagResult.backspacePrevented).toBe(false);

      act(() => {
        tagInput.focus();
        tagInput.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      });
      act(() => {
        expect(handleBack()).toBe(true);
        expect(onBackSpy).not.toHaveBeenCalled();
        const enter229 = new KeyboardEvent('keydown', {
          key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true,
        });
        tagInput.dispatchEvent(enter229);
        expect(enter229.defaultPrevented).toBe(false);
        // Nhánh WebView gửi isComposing=false, keyCode=13 trong khi composingRef.current=true.
        const enterRefGuard = new KeyboardEvent('keydown', {
          key: 'Enter', keyCode: 13, isComposing: false, bubbles: true, cancelable: true,
        });
        tagInput.dispatchEvent(enterRefGuard);
        expect(enterRefGuard.defaultPrevented).toBe(false);
        setNativeInputValue(tagInput, VNI_EXPECTED_NFC);
      });
      expect(onAddCustomTag).not.toHaveBeenCalled();

      act(() => {
        tagInput.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      });
      expect(tagInput.value.normalize('NFC')).toBe(VNI_EXPECTED_NFC);
      // Đối chứng dương tính: sau compositionend, Enter thật phải gọi onAddCustomTag.
      act(() => {
        tagInput.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Enter', keyCode: 13, isComposing: false, bubbles: true, cancelable: true,
        }));
      });
      expect(onAddCustomTag).toHaveBeenCalledTimes(1);

      // Ô 2: Ghi chú lề — gõ chuỗi số VNI và Backspace không bị listener toàn cục chặn.
      let noteResult!: ReturnType<typeof dispatchVniCompositionKeys>;
      act(() => {
        noteResult = dispatchVniCompositionKeys(noteInput);
        setNativeInputValue(noteInput, VNI_EXPECTED_NFC);
      });
      expect(noteResult.preventedDigits).toEqual([]);
      expect(noteResult.backspacePrevented).toBe(false);
      expect(noteInput.value.normalize('NFC')).toBe(VNI_EXPECTED_NFC);
      expect(globalShortcuts.triggered).toEqual([]);
      expect(onCloseDraft).not.toHaveBeenCalled();
    } finally {
      globalShortcuts.detach();
      removeBack();
    }
  });

  it('ô 3 (handbook-title) · nhập chuỗi số VNI vào Tên học liệu giữ nguyên NFC và không bị listener phím tắt toàn cục nuốt', async () => {
    const close = vi.fn();
    const globalShortcuts = attachGlobalAppShortcuts();
    try {
      await act(async () => {
        root.render(<Editor initial={create('formula')} done={vi.fn()} close={close} />);
      });
      const titleInput = host.querySelector<HTMLInputElement>('.rs-editor-title-field input')!;
      expect(titleInput).toBeTruthy();

      let res!: ReturnType<typeof dispatchVniCompositionKeys>;
      act(() => {
        res = dispatchVniCompositionKeys(titleInput);
        setNativeInputValue(titleInput, VNI_EXPECTED_NFC);
      });

      expect(res.preventedDigits).toEqual([]);
      expect(res.backspacePrevented).toBe(false);
      expect(globalShortcuts.triggered).toEqual([]);
      expect(titleInput.value.normalize('NFC')).toBe(VNI_EXPECTED_NFC);
      expect(close).not.toHaveBeenCalled();
    } finally {
      globalShortcuts.detach();
    }
  });

  it('ô 4 (card-front) · nhập chuỗi số VNI vào Mặt trước thẻ không bị listener toàn cục nuốt và Esc lúc composing không đóng modal', async () => {
    const onClose = vi.fn();
    const globalShortcuts = attachGlobalAppShortcuts();
    try {
      await act(async () => {
        root.render(
          <FlashcardEditorModal
            isOpen
            decks={[DEFAULT_DECK]}
            platform="android"
            onClose={onClose}
            onSaved={vi.fn()}
          />,
        );
      });
      const basicBtn = Array.from(host.querySelectorAll<HTMLButtonElement>('button[role="radio"]'))
        .find((b) => b.textContent?.includes('Thẻ cơ bản'));
      expect(basicBtn).toBeTruthy();
      await act(async () => { basicBtn!.click(); });

      const frontInput = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mặt trước thẻ"]')!;
      expect(frontInput).toBeTruthy();

      let res!: ReturnType<typeof dispatchVniCompositionKeys>;
      act(() => {
        frontInput.focus();
        frontInput.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        const escDuringVni = new KeyboardEvent('keydown', {
          key: 'Escape', keyCode: 229, isComposing: true, bubbles: true, cancelable: true,
        });
        frontInput.dispatchEvent(escDuringVni);
        expect(escDuringVni.defaultPrevented).toBe(true);
        frontInput.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));

        res = dispatchVniCompositionKeys(frontInput);
        setNativeInputValue(frontInput, VNI_EXPECTED_NFC);
      });

      expect(res.preventedDigits).toEqual([]);
      expect(res.backspacePrevented).toBe(false);
      expect(globalShortcuts.triggered).toEqual([]);
      expect(frontInput.value.normalize('NFC')).toBe(VNI_EXPECTED_NFC);
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      globalShortcuts.detach();
    }
  });

  it('ô 5 (palette-search) · khi danh sách có sẵn mục điều hướng, Enter/Esc lúc composing VNI bị chặn và Enter sau compositionend hoạt động lại', async () => {
    const onClose = vi.fn();
    const onSelectSection = vi.fn();
    const globalShortcuts = attachGlobalAppShortcuts();
    try {
      await act(async () => {
        root.render(
          <CommandPalette
            isOpen
            onClose={onClose}
            onSelectSection={onSelectSection}
            onOpenBook={vi.fn()}
            onOpenQuestion={vi.fn()}
            onToggleTheme={vi.fn()}
            onToggleSerif={vi.fn()}
            theme="dark"
            serifReading={false}
          />,
        );
      });

      const searchInput = host.querySelector<HTMLInputElement>('#cmdSearchInput')!;
      expect(searchInput).toBeTruthy();
      // Đảm bảo items.length > 0 trước khi kiểm Enter lúc composing (chống false pass).
      expect(host.querySelectorAll('[role="option"]').length).toBeGreaterThan(0);

      act(() => {
        searchInput.focus();
        searchInput.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      });
      expect(host.textContent).toContain('Đang gõ IME');

      act(() => {
        for (const digit of ['6', '2', '7', '1']) {
          const digitEv = new KeyboardEvent('keydown', {
            key: digit, keyCode: 229, isComposing: true, bubbles: true, cancelable: true,
          });
          searchInput.dispatchEvent(digitEv);
          expect(digitEv.defaultPrevented).toBe(false);
        }
        searchInput.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Enter', keyCode: 229, isComposing: true, bubbles: true, cancelable: true,
        }));
        searchInput.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Escape', keyCode: 229, isComposing: true, bubbles: true, cancelable: true,
        }));
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(onSelectSection).not.toHaveBeenCalled();
      expect(globalShortcuts.triggered).toEqual([]);

      // Đối chứng dương tính: sau compositionend, bấm Enter trên mục đang chọn phải kích hoạt điều hướng.
      act(() => {
        searchInput.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      });
      expect(host.textContent).not.toContain('Đang gõ IME');
      act(() => {
        searchInput.dispatchEvent(new KeyboardEvent('keydown', {
          key: 'Enter', keyCode: 13, isComposing: false, bubbles: true, cancelable: true,
        }));
      });
      expect(onSelectSection).toHaveBeenCalledTimes(1);

      // Xác minh nhập chuỗi kết quả NFC giữ nguyên giá trị sau khi ghép xong.
      act(() => {
        setNativeInputValue(searchInput, VNI_EXPECTED_NFC);
      });
      expect(searchInput.value.normalize('NFC')).toBe(VNI_EXPECTED_NFC);
    } finally {
      globalShortcuts.detach();
    }
  });
});
