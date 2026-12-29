import { useEffect, useRef } from 'react';
import { isEditableTarget, isGlobalChordShortcut, shouldIgnoreGlobalShortcut } from '../lib/keyboard';
import { tabStops } from '../lib/useModal';

const MAIN = 'main.main-stage';
// Thứ tự F6 trên màn hình. Mỗi dòng là một loại vùng, màn không có thì bỏ qua.
const REGIONS = [
  '.top-nav, .mobile-topbar',
  `${MAIN} :is(.workbench-subbar, .pdf-toolbar)`,
  MAIN,
  `${MAIN} :is(aside, nav, dialog.is-docked[open])`,
  `${MAIN} :is(.study-dock, .pdf-scrubber-bar)`,
  '.floating-pill',
];
const OVERLAY = 'dialog[open]:not(.is-docked), .evidence-sheet.is-open, .top-nav-display-popover';

function shown(el: Element) {
  if (el.closest('[inert], [hidden], [aria-hidden="true"], dialog:not([open])')) return false;
  for (let node: Element | null = el; node; node = node.parentElement) {
    if (getComputedStyle(node).display === 'none') return false;
  }
  return true;
}

// Không dừng ở ô nhập và thanh trượt, vì phím tắt bị bỏ qua ở đó và F6 sẽ kẹt lại.
const regionStops = (region: HTMLElement) => tabStops(region).filter(el => !isEditableTarget(el));

function visibleRegions() {
  const found = REGIONS.flatMap(selector => [...document.querySelectorAll<HTMLElement>(selector)]).filter(shown);
  return found.filter(el => el.matches(MAIN) || (
    // Thanh công cụ nằm trong khung bên thuộc về khung đó.
    !found.some(other => other !== el && !other.matches(MAIN) && other.contains(el)) && regionStops(el).length > 0));
}

function focusRegion(region: HTMLElement) {
  if (region.matches(MAIN)) {
    // Trang sách tự cuộn bằng phím, còn <main> thì không.
    const paper = [...region.querySelectorAll<HTMLElement>('.ash-paper-surface[tabindex]')]
      .find(el => shown(el) && !el.closest('dialog, aside'));
    (paper ?? region).focus({ preventScroll: true });
    return;
  }
  const stops = regionStops(region);
  (stops.find(el => el.matches('[aria-current]')) ?? stops[0]).focus();
}

export function moveRegion(step: 1 | -1) {
  const regions = visibleRegions();
  if (!regions.length) return;
  const inside = regions.filter(el => el.contains(document.activeElement));
  const at = regions.indexOf(inside.find(el => !el.matches(MAIN)) ?? inside[0]);
  const next = at < 0 ? (step > 0 ? 0 : regions.length - 1) : (at + step + regions.length) % regions.length;
  focusRegion(regions[next]);
}

export function useShellKeys(openShortcuts: () => void) {
  const latest = useRef(openShortcuts);
  latest.current = openShortcuts;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const region = event.key === 'F6' && !event.ctrlKey && !event.metaKey && !event.altKey;
      if (!region && !isGlobalChordShortcut(event, '/', false)) return;
      if (event.defaultPrevented || event.repeat || document.querySelector(OVERLAY) ||
          shouldIgnoreGlobalShortcut(event, document.activeElement, false)) return;
      event.preventDefault();
      if (region) moveRegion(event.shiftKey ? -1 : 1);
      else latest.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
