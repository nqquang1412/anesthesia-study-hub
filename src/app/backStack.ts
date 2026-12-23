import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { isEditableTarget, isSingleKeyShortcut } from '../lib/keyboard';

type OnBack = () => 'handled' | 'pass';
type Layer = { id: symbol; order: number; onBack: OnBack };
const layers: Layer[] = [];
let lastOpened = 0;
let route: (() => boolean) | undefined;
let compositionTarget: EventTarget | null = null;

// Các khung nhập liệu có lớp Back riêng. Ngoài các khung này, Esc trong ô nhập
// không được rời màn hình hay phiên đang làm. Cài đặt phủ kín màn cũng là một màn hình.
const FRAMES = [
  'dialog[data-back-layer]:not(.settings-overlay)', '.inline-cloze-drawer', '.pdf-annotation', '.pdf-bookmark-form',
  '.fc-deck-form', '.shelf-meta-form', '.reader-toc form',
].join();
// Ô số trang, ô tìm trong sách và ô tìm của bảng lệnh tự xử lý Esc.
const OWN_ESCAPE = '.pdf-toolbar form input, .pdf-scrubber-jump input, .pdf-search-input, #cmdSearchInput';

function closesFrame(field: Element) {
  // Trình duyệt dùng Esc đầu tiên để xóa chữ trong ô tìm kiếm.
  if (field.matches(OWN_ESCAPE) || (field instanceof HTMLInputElement && field.type === 'search' && field.value)) return false;
  return field.closest(FRAMES) !== null;
}

function isComposing() {
  // WebView có thể gỡ ô nhập trước khi phát compositionend.
  if (compositionTarget instanceof Element && !compositionTarget.isConnected) compositionTarget = null;
  return compositionTarget !== null;
}

declare global {
  interface Window {
    __ashHandleBack?: () => boolean;
  }
}

// Chụp thứ tự trước khi gọi. Hộp xác nhận vừa mở phải đợi lần Back kế tiếp.
export function handleBack(): boolean {
  if (isComposing()) return true;
  return closeTopLayer() || (route?.() ?? false);
}

function closeTopLayer() {
  return layers.slice().reverse().some(layer => layers.includes(layer) && layer.onBack() === 'handled');
}

function resourceBack(event: Event) {
  if (!event.defaultPrevented && handleBack()) event.preventDefault();
}

function composition(event: Event) {
  if (event.type === 'compositionstart') compositionTarget = event.target;
  else if (event.type === 'compositionend' || event.target === compositionTarget) compositionTarget = null;
}

function escape(event: KeyboardEvent) {
  // Để thao tác kéo trên canvas nhận Esc ở pha capture của window trước.
  if (event.currentTarget === window && event.target !== window) return;
  if (event.defaultPrevented || event.repeat || event.shiftKey ||
      !isSingleKeyShortcut(event, 'Escape', null, isComposing())) return;
  const field = [event.target, document.activeElement]
    .find((el): el is Element => el instanceof Element && isEditableTarget(el));
  if (field && !closesFrame(field)) return;
  const dialog = event.target instanceof Element && event.target.closest('dialog[open]');
  if (dialog && !dialog.hasAttribute('data-back-layer') && !dialog.matches('.is-docked')) return;
  if (field ? closeTopLayer() : handleBack()) {
    event.preventDefault();
    // Chặn cả cancel mặc định của <dialog> và phím tắt cục bộ bên dưới.
    event.stopImmediatePropagation();
  }
}

let listening = false;
function syncListeners() {
  const needed = !!(layers.length || route);
  if (listening === needed) return;
  listening = needed;
  if (needed) {
    window.addEventListener('resource-back', resourceBack);
    window.addEventListener('compositionstart', composition, true);
    window.addEventListener('compositionend', composition, true);
    window.addEventListener('focusout', composition, true);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('keydown', escape);
  } else {
    window.removeEventListener('resource-back', resourceBack);
    window.removeEventListener('compositionstart', composition, true);
    window.removeEventListener('compositionend', composition, true);
    window.removeEventListener('focusout', composition, true);
    document.removeEventListener('keydown', escape, true);
    window.removeEventListener('keydown', escape);
    compositionTarget = null;
  }
}

export function registerBackLayer(onBack: OnBack, order = ++lastOpened) {
  const layer = { id: Symbol(), order, onBack };
  layers.push(layer);
  layers.sort((a, b) => a.order - b.order);
  syncListeners();
  return () => {
    const index = layers.findIndex(item => item.id === layer.id);
    if (index < 0) return;
    layers.splice(index, 1);
    syncListeners();
  };
}

// IPC có thể mở một lớp mới (ví dụ Reader) trong khi màn bên dưới đang inert.
export const BackLayersInert = createContext(false);

function useBackLayerOrder(active: boolean) {
  const openOrder = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    // Chỉ quên thứ tự mở khi lớp thật sự đóng.
    if (active) openOrder.current ??= ++lastOpened;
    else openOrder.current = undefined;
  }, [active]);
  return openOrder;
}

export function useBackLayer(active: boolean, onBack: OnBack) {
  const inert = useContext(BackLayersInert);
  const latest = useRef(onBack);
  const openOrder = useBackLayerOrder(active);
  useLayoutEffect(() => { latest.current = inert ? () => 'pass' : onBack; });
  useLayoutEffect(() => {
    if (!active) return;
    const trigger = document.activeElement;
    const remove = registerBackLayer(() => latest.current(), openOrder.current);
    return () => {
      remove();
      // Đợi React gỡ phần tử đang focus, không giành focus của lớp mới.
      queueMicrotask(() => {
        if (document.activeElement === document.body && trigger instanceof HTMLElement &&
            trigger.isConnected && !trigger.closest('[inert], [hidden], dialog:not([open])')) {
          trigger.focus({ preventScroll: true });
        }
      });
    };
  }, [active, openOrder]);
}

export function useBackNavigation(fallback: () => boolean) {
  const latest = useRef(fallback);
  useLayoutEffect(() => { latest.current = fallback; });
  useLayoutEffect(() => {
    route = () => latest.current();
    window.__ashHandleBack = handleBack;
    syncListeners();
    return () => {
      delete window.__ashHandleBack;
      route = undefined;
      syncListeners();
    };
  }, []);
}
