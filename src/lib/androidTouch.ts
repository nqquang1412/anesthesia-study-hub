declare global {
  interface Window {
    /** MainActivity.kt gắn vào WebView. Windows và trình duyệt không có. */
    __ashTouch?: { setPdfSelection(active: boolean): void; swipeThreshold(): void };
  }
}

const EDITABLE = 'input, textarea, select, [contenteditable="true"]';
const surfaces = new Set<Element>();

const inPdfPage = (node: Node | null) => [...surfaces].some((surface) => surface.contains(node));
const isEditable = (target: EventTarget | null) =>
  target instanceof Element && target.closest(EDITABLE) !== null;

// Android tắt cờ ở mỗi lần chạm, trước khi trang nhận pointerdown. Chạm ra ngoài trang mà chữ vẫn
// đang được chọn thì giữ cờ, để WebView không tự mở lại menu của nó khi app quay lại màn hình.
function handlePointerDown(event: PointerEvent) {
  const selection = window.getSelection();
  const keepsSelection =
    !isEditable(event.target) &&
    selection !== null &&
    !selection.isCollapsed &&
    inPdfPage(selection.anchorNode);
  window.__ashTouch?.setPdfSelection(inPdfPage(event.target as Node | null) || keepsSelection);
}

function handleFocusIn(event: FocusEvent) {
  if (isEditable(event.target)) window.__ashTouch?.setPdfSelection(false);
}

/** Trong các trang đã đăng ký, thanh chọn chữ của app thay menu chọn chữ của WebView. */
export function watchPdfSelection(surface: Element): () => void {
  if (!window.__ashTouch) return () => {};
  if (surfaces.size === 0) {
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('focusin', handleFocusIn, true);
  }
  surfaces.add(surface);
  return () => {
    surfaces.delete(surface);
    if (surfaces.size > 0) return;
    document.removeEventListener('pointerdown', handlePointerDown, true);
    document.removeEventListener('focusin', handleFocusIn, true);
    window.__ashTouch?.setPdfSelection(false);
  };
}

/** Rung nhẹ khi thẻ vừa qua ngưỡng chấm. */
export function tickSwipeThreshold() {
  window.__ashTouch?.swipeThreshold();
}
