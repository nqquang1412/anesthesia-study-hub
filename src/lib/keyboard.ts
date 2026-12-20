const TEXT_INPUT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

// Các trình xử lý keydown ngoài React dùng chung tùy chọn của WebView hiện tại.
let singleKeyShortcuts = true;

export function setSingleKeyShortcuts(enabled: boolean) {
  singleKeyShortcuts = enabled;
}

export function isEditableTarget(element: Element | null): boolean {
  if (!element) {
    return false;
  }
  const tag = element.tagName?.toUpperCase();
  if (tag && TEXT_INPUT_TAGS.has(tag)) {
    return true;
  }
  const attr = element.getAttribute('contenteditable');
  if (attr === '' || attr === 'true' || attr === 'plaintext-only') {
    return true;
  }
  if ((element as HTMLElement).isContentEditable) {
    return true;
  }
  if (typeof element.closest === 'function') {
    const ancestor = element.closest('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]');
    if (ancestor !== null) {
      return true;
    }
  }
  return false;
}

export function shouldIgnoreGlobalShortcut(
  event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'> & Partial<KeyboardShortcutEvent>,
  activeElement: Element | null,
  isExplicitlyComposing: boolean,
): boolean {
  if (isEditableTarget(activeElement)) {
    return true;
  }
  if (event.isComposing || event.keyCode === 229 || isExplicitlyComposing) {
    return true;
  }
  // Chỉ chặn phím ký tự. Giữ phím điều khiển (Enter, Space, Escape) và tổ hợp.
  return !singleKeyShortcuts && event.key?.length === 1 && event.key !== ' ' &&
    !event.ctrlKey && !event.metaKey && !event.altKey;
}

export type KeyboardShortcutEvent = Pick<
  KeyboardEvent,
  'ctrlKey' | 'metaKey' | 'altKey' | 'key' | 'isComposing' | 'keyCode'
>;

export function isGlobalChordShortcut(
  event: KeyboardShortcutEvent,
  expectedKey: string,
  isExplicitlyComposing: boolean,
): boolean {
  if (event.isComposing || event.keyCode === 229 || isExplicitlyComposing) {
    return false;
  }
  if (event.altKey || (!event.ctrlKey && !event.metaKey)) {
    return false;
  }
  return event.key.toLowerCase() === expectedKey.toLowerCase();
}

export function isSingleKeyShortcut(
  event: KeyboardShortcutEvent,
  expectedKey: string,
  activeElement: Element | null,
  isExplicitlyComposing: boolean,
): boolean {
  if (shouldIgnoreGlobalShortcut(event, activeElement, isExplicitlyComposing)) {
    return false;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) {
    return false;
  }
  if (expectedKey === ' ' || expectedKey.toLowerCase() === 'space') {
    return event.key === ' ' || event.key === 'Spacebar';
  }
  return event.key.toLowerCase() === expectedKey.toLowerCase();
}

export function isAltChordShortcut(
  event: KeyboardShortcutEvent,
  expectedKey: string,
  activeElement: Element | null,
  isExplicitlyComposing: boolean,
): boolean {
  if (shouldIgnoreGlobalShortcut(event, activeElement, isExplicitlyComposing)) {
    return false;
  }
  if (!event.altKey || event.ctrlKey || event.metaKey) {
    return false;
  }
  return event.key.toLowerCase() === expectedKey.toLowerCase();
}

export function isSplitToggleShortcut(
  event: KeyboardShortcutEvent,
  activeElement: Element | null,
  isExplicitlyComposing: boolean,
): boolean {
  if (shouldIgnoreGlobalShortcut(event, activeElement, isExplicitlyComposing)) {
    return false;
  }
  if (event.altKey || (!event.ctrlKey && !event.metaKey)) {
    return false;
  }
  return event.key === '\\';
}
