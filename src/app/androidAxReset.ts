import { useEffect } from 'react';

export type AndroidAxRefreshResult =
  | 'scheduled'
  | 'wait-ready'
  | 'wait-composing'
  | 'already-done';

declare global {
  interface Window {
    __ashRefreshAndroidAx?: (generation: number) => AndroidAxRefreshResult;
  }
}

const CONTAINER_TAGS = new Set([
  'BODY',
  'MAIN',
  'DIV',
  'SECTION',
  'NAV',
  'HEADER',
  'FOOTER',
  'ASIDE',
  'ARTICLE',
  'FORM',
  'FIELDSET',
  'UL',
  'OL',
  'LI',
  'DIALOG',
]);

const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'input',
  'select',
  'textarea',
  '[role="button"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="switch"]',
].join(', ');

const LIVE_REGION_SELECTOR =
  '[aria-live], [role="alert"], [role="status"], [role="log"], [role="marquee"], [role="timer"]';

const HIDDEN_OR_INERT_SELECTOR =
  '[hidden], [inert], [aria-hidden="true"], dialog:not([open])';

const EDITABLE_SELECTOR =
  'input, textarea, select, button, a, [contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';

const PROBE_ATTR = 'data-ash-ax-probe';
const PROBE_STYLE =
  'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden;contain:strict';

let appReadyState = false;
let lastScheduledGeneration = 0;
let compositionTarget: EventTarget | null = null;
let listenersAttached = false;
let pendingCleanupTimer: number | null = null;

function isComposingNow(): boolean {
  if (compositionTarget instanceof Element && !compositionTarget.isConnected) {
    compositionTarget = null;
  }
  return compositionTarget !== null;
}

function handleCompositionEvent(event: Event): void {
  if (event.type === 'compositionstart') {
    compositionTarget = event.target;
  } else if (event.type === 'compositionend' || event.target === compositionTarget) {
    compositionTarget = null;
  }
}

function attachCompositionListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;
  window.addEventListener('compositionstart', handleCompositionEvent, true);
  window.addEventListener('compositionend', handleCompositionEvent, true);
  window.addEventListener('focusout', handleCompositionEvent, true);
}

function detachCompositionListeners(): void {
  if (!listenersAttached || typeof window === 'undefined') return;
  listenersAttached = false;
  window.removeEventListener('compositionstart', handleCompositionEvent, true);
  window.removeEventListener('compositionend', handleCompositionEvent, true);
  window.removeEventListener('focusout', handleCompositionEvent, true);
  compositionTarget = null;
}

function removeAllProbes(): void {
  if (pendingCleanupTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(pendingCleanupTimer);
    pendingCleanupTimer = null;
  }
  if (typeof document === 'undefined') return;
  for (const node of document.querySelectorAll(`[${PROBE_ATTR}]`)) {
    node.remove();
  }
}

function isSafeStructuralContainer(el: Element): boolean {
  if (!CONTAINER_TAGS.has(el.tagName.toUpperCase())) return false;
  if (el.closest(HIDDEN_OR_INERT_SELECTOR) !== null) return false;
  if (el.closest(LIVE_REGION_SELECTOR) !== null) return false;
  if (el.closest(EDITABLE_SELECTOR) !== null) return false;
  if ((el as HTMLElement).isContentEditable) return false;
  return true;
}

function collectStructuralContainers(scopeRoot: Element): Element[] {
  const targets = new Set<Element>();
  if (document.body && isSafeStructuralContainer(document.body)) {
    targets.add(document.body);
  }
  if (isSafeStructuralContainer(scopeRoot)) {
    targets.add(scopeRoot);
  }
  for (const control of scopeRoot.querySelectorAll(INTERACTIVE_SELECTOR)) {
    if (control.closest(HIDDEN_OR_INERT_SELECTOR) !== null) continue;
    let cur = control.parentElement;
    while (cur && cur !== document.documentElement) {
      if (isSafeStructuralContainer(cur)) {
        targets.add(cur);
      }
      cur = cur.parentElement;
    }
  }
  return [...targets];
}

export function refreshAndroidAxTree(generation: number): AndroidAxRefreshResult {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return 'wait-ready';
  }
  if (!Number.isInteger(generation) || generation <= 0) {
    return 'already-done';
  }
  if (generation <= lastScheduledGeneration) {
    return 'already-done';
  }
  if (!appReadyState || document.readyState === 'loading') {
    return 'wait-ready';
  }
  const root = document.getElementById('root') ?? document.body;
  if (!root || root.querySelector('.dash-loading') !== null) {
    return 'wait-ready';
  }
  if (root.querySelector(INTERACTIVE_SELECTOR) === null) {
    return 'wait-ready';
  }
  if (isComposingNow()) {
    return 'wait-composing';
  }

  const containers = collectStructuralContainers(root);
  if (containers.length === 0) {
    return 'wait-ready';
  }

  removeAllProbes();
  lastScheduledGeneration = generation;

  const probes: HTMLSpanElement[] = [];
  for (const container of containers) {
    const probe = document.createElement('span');
    probe.setAttribute(PROBE_ATTR, '');
    probe.setAttribute('role', 'group');
    probe.style.cssText = PROBE_STYLE;
    container.appendChild(probe);
    probes.push(probe);
  }

  let cleaned = false;
  const finish = () => {
    if (cleaned) return;
    cleaned = true;
    if (pendingCleanupTimer !== null) {
      window.clearTimeout(pendingCleanupTimer);
      pendingCleanupTimer = null;
    }
    for (const probe of probes) {
      probe.remove();
    }
  };

  pendingCleanupTimer = window.setTimeout(finish, 90);
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(finish);
  });

  return 'scheduled';
}

export function useAndroidAxReset(ready: boolean): void {
  appReadyState = ready;
  useEffect(() => {
    appReadyState = ready;
  }, [ready]);

  useEffect(() => {
    attachCompositionListeners();
    window.__ashRefreshAndroidAx = refreshAndroidAxTree;
    return () => {
      appReadyState = false;
      removeAllProbes();
      delete window.__ashRefreshAndroidAx;
      detachCompositionListeners();
    };
  }, []);
}

export function resetAndroidAxResetStateForTests(): void {
  appReadyState = false;
  lastScheduledGeneration = 0;
  removeAllProbes();
  detachCompositionListeners();
}
