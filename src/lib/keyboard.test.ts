import { describe, expect, it } from 'vitest';
import {
  isAltChordShortcut,
  isGlobalChordShortcut,
  isSingleKeyShortcut,
  isSplitToggleShortcut,
  shouldIgnoreGlobalShortcut,
} from './keyboard';

describe('shouldIgnoreGlobalShortcut', () => {
  it('ignores_shortcuts_inside_input_textarea_and_contenteditable', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const ev = { isComposing: false, keyCode: 67 };
    expect(shouldIgnoreGlobalShortcut(ev, input, false)).toBe(true);
    expect(shouldIgnoreGlobalShortcut(ev, textarea, false)).toBe(true);
    expect(shouldIgnoreGlobalShortcut(ev, editable, false)).toBe(true);
  });

  it('ignores_shortcuts_during_ime_composition_isComposing_or_compositionstart_to_end', () => {
    const div = document.createElement('div');
    expect(shouldIgnoreGlobalShortcut({ isComposing: true, keyCode: 72 }, div, false)).toBe(true);
    expect(shouldIgnoreGlobalShortcut({ isComposing: false, keyCode: 229 }, div, false)).toBe(true);
    expect(shouldIgnoreGlobalShortcut({ isComposing: false, keyCode: 72 }, div, true)).toBe(true);
  });

  it('allows_study_shortcuts_outside_inputs_when_not_composing', () => {
    const button = document.createElement('button');
    expect(shouldIgnoreGlobalShortcut({ isComposing: false, keyCode: 72 }, button, false)).toBe(false);
  });
});

describe('isGlobalChordShortcut', () => {
  it('detects_ctrl_k_and_ctrl_f_only_when_not_composing', () => {
    const searchInput = document.createElement('input');
    document.body.appendChild(searchInput);
    searchInput.focus();

    try {
      expect(document.activeElement).toBe(searchInput);

      expect(
        isGlobalChordShortcut(
          {
            ctrlKey: true,
            metaKey: false,
            altKey: false,
            key: 'k',
            isComposing: false,
            keyCode: 75,
          },
          'k',
          false,
        ),
      ).toBe(true);

      expect(
        isGlobalChordShortcut(
          {
            ctrlKey: false,
            metaKey: true,
            altKey: false,
            key: 'K',
            isComposing: false,
            keyCode: 75,
          },
          'k',
          false,
        ),
      ).toBe(true);

      expect(
        isGlobalChordShortcut(
          {
            ctrlKey: true,
            metaKey: false,
            altKey: false,
            key: 'f',
            isComposing: false,
            keyCode: 70,
          },
          'f',
          false,
        ),
      ).toBe(true);

      expect(
        isGlobalChordShortcut(
          {
            ctrlKey: true,
            metaKey: false,
            altKey: false,
            key: 'k',
            isComposing: true,
            keyCode: 75,
          },
          'k',
          false,
        ),
      ).toBe(false);

      expect(
        isGlobalChordShortcut(
          {
            ctrlKey: true,
            metaKey: false,
            altKey: false,
            key: 'f',
            isComposing: false,
            keyCode: 229,
          },
          'f',
          false,
        ),
      ).toBe(false);

      expect(
        isGlobalChordShortcut(
          {
            ctrlKey: true,
            metaKey: false,
            altKey: false,
            key: 'k',
            isComposing: false,
            keyCode: 75,
          },
          'k',
          true,
        ),
      ).toBe(false);

      expect(
        isGlobalChordShortcut(
          {
            ctrlKey: false,
            metaKey: false,
            altKey: false,
            key: 'k',
            isComposing: false,
            keyCode: 75,
          },
          'k',
          false,
        ),
      ).toBe(false);

      expect(
        isGlobalChordShortcut(
          {
            ctrlKey: true,
            metaKey: false,
            altKey: true,
            key: 'k',
            isComposing: false,
            keyCode: 75,
          },
          'k',
          false,
        ),
      ).toBe(false);
    } finally {
      searchInput.remove();
    }
  });
});

describe('isSingleKeyShortcut', () => {
  it('matches_single_keys_outside_inputs_without_modifiers_or_ime', () => {
    const button = document.createElement('button');

    expect(
      isSingleKeyShortcut(
        { ctrlKey: false, metaKey: false, altKey: false, key: '1', isComposing: false, keyCode: 49 },
        '1',
        button,
        false,
      ),
    ).toBe(true);
    expect(
      isSingleKeyShortcut(
        { ctrlKey: false, metaKey: false, altKey: false, key: 'H', isComposing: false, keyCode: 72 },
        'h',
        button,
        false,
      ),
    ).toBe(true);
    expect(
      isSingleKeyShortcut(
        { ctrlKey: false, metaKey: false, altKey: false, key: ' ', isComposing: false, keyCode: 32 },
        ' ',
        button,
        false,
      ),
    ).toBe(true);
    expect(
      isSingleKeyShortcut(
        { ctrlKey: false, metaKey: false, altKey: false, key: 'Enter', isComposing: false, keyCode: 13 },
        'Enter',
        button,
        false,
      ),
    ).toBe(true);
  });

  it('rejects_modifier_chords_like_ctrl_c_and_ime_or_editable_targets', () => {
    const button = document.createElement('button');
    const select = document.createElement('select');
    const textarea = document.createElement('textarea');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');

    // Ctrl+C must NEVER trigger 'c' flashcard creation shortcut
    expect(
      isSingleKeyShortcut(
        { ctrlKey: true, metaKey: false, altKey: false, key: 'c', isComposing: false, keyCode: 67 },
        'c',
        button,
        false,
      ),
    ).toBe(false);
    expect(
      isSingleKeyShortcut(
        { ctrlKey: false, metaKey: true, altKey: false, key: 'c', isComposing: false, keyCode: 67 },
        'c',
        button,
        false,
      ),
    ).toBe(false);
    expect(
      isSingleKeyShortcut(
        { ctrlKey: false, metaKey: false, altKey: true, key: 'h', isComposing: false, keyCode: 72 },
        'h',
        button,
        false,
      ),
    ).toBe(false);

    // Editable elements
    for (const el of [select, textarea, editable]) {
      expect(
        isSingleKeyShortcut(
          { ctrlKey: false, metaKey: false, altKey: false, key: 'c', isComposing: false, keyCode: 67 },
          'c',
          el,
          false,
        ),
      ).toBe(false);
    }

    // IME Telex/VNI composition guards
    expect(
      isSingleKeyShortcut(
        { ctrlKey: false, metaKey: false, altKey: false, key: 'h', isComposing: true, keyCode: 72 },
        'h',
        button,
        false,
      ),
    ).toBe(false);
    expect(
      isSingleKeyShortcut(
        { ctrlKey: false, metaKey: false, altKey: false, key: 'h', isComposing: false, keyCode: 229 },
        'h',
        button,
        false,
      ),
    ).toBe(false);
    expect(
      isSingleKeyShortcut(
        { ctrlKey: false, metaKey: false, altKey: false, key: 'h', isComposing: false, keyCode: 72 },
        'h',
        button,
        true,
      ),
    ).toBe(false);
  });
});

describe('isAltChordShortcut', () => {
  it('matches_alt_s_only_when_not_editable_or_composing', () => {
    const button = document.createElement('button');
    const input = document.createElement('input');

    expect(
      isAltChordShortcut(
        { ctrlKey: false, metaKey: false, altKey: true, key: 's', isComposing: false, keyCode: 83 },
        's',
        button,
        false,
      ),
    ).toBe(true);
    expect(
      isAltChordShortcut(
        { ctrlKey: false, metaKey: false, altKey: true, key: 'S', isComposing: false, keyCode: 83 },
        's',
        button,
        false,
      ),
    ).toBe(true);
    expect(
      isAltChordShortcut(
        { ctrlKey: true, metaKey: false, altKey: true, key: 's', isComposing: false, keyCode: 83 },
        's',
        button,
        false,
      ),
    ).toBe(false);
    expect(
      isAltChordShortcut(
        { ctrlKey: false, metaKey: false, altKey: true, key: 's', isComposing: false, keyCode: 83 },
        's',
        input,
        false,
      ),
    ).toBe(false);
    expect(
      isAltChordShortcut(
        { ctrlKey: false, metaKey: false, altKey: true, key: 's', isComposing: true, keyCode: 83 },
        's',
        button,
        false,
      ),
    ).toBe(false);
    expect(
      isAltChordShortcut(
        { ctrlKey: false, metaKey: false, altKey: true, key: 's', isComposing: false, keyCode: 229 },
        's',
        button,
        false,
      ),
    ).toBe(false);
    expect(
      isAltChordShortcut(
        { ctrlKey: false, metaKey: false, altKey: true, key: 's', isComposing: false, keyCode: 83 },
        's',
        button,
        true,
      ),
    ).toBe(false);
  });
});

describe('isSplitToggleShortcut', () => {
  it('matches_ctrl_or_cmd_backslash_only_when_not_editable_or_composing', () => {
    const button = document.createElement('button');
    const textarea = document.createElement('textarea');

    expect(
      isSplitToggleShortcut(
        { ctrlKey: true, metaKey: false, altKey: false, key: '\\', isComposing: false, keyCode: 220 },
        button,
        false,
      ),
    ).toBe(true);
    expect(
      isSplitToggleShortcut(
        { ctrlKey: false, metaKey: true, altKey: false, key: '\\', isComposing: false, keyCode: 220 },
        button,
        false,
      ),
    ).toBe(true);
    expect(
      isSplitToggleShortcut(
        { ctrlKey: true, metaKey: false, altKey: true, key: '\\', isComposing: false, keyCode: 220 },
        button,
        false,
      ),
    ).toBe(false);
    expect(
      isSplitToggleShortcut(
        { ctrlKey: false, metaKey: false, altKey: false, key: '\\', isComposing: false, keyCode: 220 },
        button,
        false,
      ),
    ).toBe(false);
    expect(
      isSplitToggleShortcut(
        { ctrlKey: true, metaKey: false, altKey: false, key: '\\', isComposing: false, keyCode: 220 },
        textarea,
        false,
      ),
    ).toBe(false);
    expect(
      isSplitToggleShortcut(
        { ctrlKey: true, metaKey: false, altKey: false, key: '\\', isComposing: true, keyCode: 220 },
        button,
        false,
      ),
    ).toBe(false);
    expect(
      isSplitToggleShortcut(
        { ctrlKey: true, metaKey: false, altKey: false, key: '\\', isComposing: false, keyCode: 229 },
        button,
        false,
      ),
    ).toBe(false);
    expect(
      isSplitToggleShortcut(
        { ctrlKey: true, metaKey: false, altKey: false, key: '\\', isComposing: false, keyCode: 220 },
        button,
        true,
      ),
    ).toBe(false);
  });
});
