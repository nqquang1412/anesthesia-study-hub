declare global {
  interface Window {
    /** MainActivity.kt gắn vào WebView. Windows và trình duyệt không có. */
    __ashTouch?: { setPdfSelection(active: boolean): void; swipeThreshold(): void };
  }
}

const EDITABLE = 'input, textarea, select, [contenteditable="true"]';
/** Mỗi trang PDF đang hiện và lớp chữ của nó. */
const pages = new Map<Element, Element>();
let pressInPage = false;

const send = (active: boolean) => window.__ashTouch?.setPdfSelection(active);

function handlePointerDown(event: PointerEvent) {
  const target = event.target as Node | null;
  pressInPage = [...pages.keys()].some((surface) => surface.contains(target));
  send(pressInPage);
}

// WebView mở lại menu mỗi khi cần hiện, ngay sau `contextmenu`, kể cả khi thả tay nắm mà trang không
// nhận được lần chạm nào. Vùng chọn thật quyết định; chưa chọn gì thì xét nơi bắt đầu nhấn.
function syncSelection() {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    send(pressInPage);
    return;
  }
  // Chọn vượt sang trang khác thì app không có thanh chọn chữ, nên phải trả menu hệ thống.
  const { startContainer, endContainer } = selection.getRangeAt(0);
  send([...pages.values()].some((text) => text.contains(startContainer) && text.contains(endContainer)));
}

function handleFocusIn(event: FocusEvent) {
  if (event.target instanceof Element && event.target.closest(EDITABLE)) reset();
}

function reset() {
  pressInPage = false;
  send(false);
}

const SYNC_EVENTS = ['pointerup', 'pointercancel', 'selectionchange', 'contextmenu'];

/** Trong các trang đã đăng ký, thanh chọn chữ của app thay menu chọn chữ của WebView. */
export function watchPdfSelection(surface: Element, textLayer: Element): () => void {
  if (!window.__ashTouch) return () => {};
  if (pages.size === 0) {
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('focusin', handleFocusIn, true);
    for (const type of SYNC_EVENTS) document.addEventListener(type, syncSelection, true);
    window.addEventListener('pagehide', reset);
  }
  pages.set(surface, textLayer);
  return () => {
    pages.delete(surface);
    if (pages.size > 0) return;
    document.removeEventListener('pointerdown', handlePointerDown, true);
    document.removeEventListener('focusin', handleFocusIn, true);
    for (const type of SYNC_EVENTS) document.removeEventListener(type, syncSelection, true);
    window.removeEventListener('pagehide', reset);
    reset();
  };
}

/** Rung nhẹ khi thẻ vừa qua ngưỡng chấm. */
export function tickSwipeThreshold() {
  window.__ashTouch?.swipeThreshold();
}
