const TEXT_INPUT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function isEditableTarget(element: Element | null): boolean {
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
  event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>,
  activeElement: Element | null,
  isExplicitlyComposing: boolean,
): boolean {
  if (isEditableTarget(activeElement)) {
    return true;
  }
  if (event.isComposing || event.keyCode === 229 || isExplicitlyComposing) {
    return true;
  }
  return false;
}

export function isGlobalChordShortcut(
  event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'key' | 'isComposing' | 'keyCode'>,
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
