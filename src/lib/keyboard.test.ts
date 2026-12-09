import { describe, expect, it } from 'vitest';
import { shouldIgnoreGlobalShortcut } from './keyboard';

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
