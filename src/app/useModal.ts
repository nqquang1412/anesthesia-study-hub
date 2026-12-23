import { BackLayersInert, handleBack, registerBackLayer, useBackLayer } from './backStack';
import { isEditableTarget } from '../lib/keyboard';
import { useContext, useLayoutEffect, useRef } from 'react';

function closeDialog(dialog: HTMLDialogElement) {
  if (dialog.close) dialog.close();
  else dialog.open = false;
}

function backFromDialog(dialog: HTMLDialogElement | null, onBack?: () => void) {
  if (!dialog?.isConnected || !dialog.open) return 'pass';
  if (onBack) onBack();
  else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) closeDialog(dialog);
  return 'handled';
}

// Các điểm dừng Tab đang dùng được trong một vùng. Môi trường không có layout thì bỏ qua kích thước.
export function tabStops(root: HTMLElement) {
  const hasLayout = root.getClientRects().length > 0;
  return Array.from(root.querySelectorAll<HTMLElement>(
    'button, a[href], input, select, textarea, summary, [tabindex]',
  )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled, [type=hidden]') &&
    !el.closest('[inert], [hidden]') && getComputedStyle(el).visibility !== 'hidden' &&
    (!hasLayout || el.getClientRects().length > 0));
}

// showModal khóa nền. Khép vòng Tab tại hai biên để focus không đi ra chrome WebView.
function showDialog(dialog: HTMLDialogElement, initial?: HTMLElement | null, onBack?: () => void) {
  const trigger = document.activeElement;
  // WebView 124 (Chromium 124): khi DOM vừa thay đổi cùng nhịp commit (như tháo nút
  // live-region .sr-only của InlineStatus), gọi showModal() trên cây layout bẩn có thể
  // khiến hộp thoại top-layer bị kẹt 0×0. Chốt layout trước showModal() cho mọi dialog/sheet.
  if (!dialog.open) dialog.getBoundingClientRect?.();
  // showModal() tự focus phần tử đầu tiên nhận được focus. Trên WebView 124 đó có thể là ô chọn
  // cuối vùng cuộn, làm hộp mở ra ở cuối và khuất tiêu đề. Đánh dấu trước đích focus thật.
  const target = initial ?? dialog.querySelector<HTMLElement>('[data-initial-focus]');
  const marked = target && !target.hasAttribute('autofocus') ? target : null;
  marked?.setAttribute('autofocus', '');
  if (dialog.showModal) dialog.showModal();
  else dialog.open = true;
  marked?.removeAttribute('autofocus');
  target?.focus();

  dialog.setAttribute('data-back-layer', '');
  // Sheet có lớp con chuyển cancel gốc qua ngăn xếp đúng một lần.
  // Back từ thiết bị vẫn đến được lớp nháp khi ô nhập đang có focus.
  const cancel = (event: Event) => {
    if (event.target !== dialog) return;
    event.preventDefault();
    if (!isEditableTarget(document.activeElement)) handleBack();
  };
  if (onBack) dialog.addEventListener('cancel', cancel);

  const keepTabInside = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if ((e.target as Element).closest('dialog') !== dialog) return;
    const stops = tabStops(dialog);
    const edge = e.shiftKey ? stops[0] : stops.at(-1);
    if (!edge || edge === document.activeElement || !stops.includes(document.activeElement as HTMLElement)) {
      e.preventDefault();
      (e.shiftKey ? stops.at(-1) : stops[0])?.focus();
    }
  };
  dialog.addEventListener('keydown', keepTabInside);
  return () => {
    dialog.removeEventListener('cancel', cancel);
    dialog.removeAttribute('data-back-layer');
    dialog.removeEventListener('keydown', keepTabInside);
    closeDialog(dialog);
    if (
      trigger instanceof HTMLElement &&
      trigger.isConnected &&
      !trigger.matches(':disabled') &&
      !trigger.closest('[inert], [hidden], dialog:not([open])') &&
      getComputedStyle(trigger).display !== 'none' &&
      getComputedStyle(trigger).visibility !== 'hidden' &&
      (document.activeElement === document.body || dialog.contains(document.activeElement))
    ) {
      trigger.focus();
    }
  };
}

export function openModal(dialog: HTMLDialogElement, initial?: HTMLElement | null, onBack?: () => void) {
  const close = showDialog(dialog, initial, onBack);
  const unregister = registerBackLayer(() => backFromDialog(dialog, onBack));
  return () => {
    unregister();
    close();
  };
}

export function useModal(isOpen: boolean, onBack?: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const inert = useContext(BackLayersInert);
  useBackLayer(isOpen, () => backFromDialog(ref.current, onBack));
  useLayoutEffect(() => {
    // showModal có thể vượt qua inert của cha nếu IPC mở dialog ở màn nền.
    if (isOpen && !inert && ref.current) return showDialog(ref.current, null, onBack);
  }, [isOpen, inert, onBack]);
  return ref;
}
