import { handleBack, registerBackLayer, useBackLayerOrder } from './backStack';
import { isEditableTarget } from '../lib/keyboard';
import { useLayoutEffect, useRef } from 'react';

// showModal khóa nền. Khép vòng Tab tại hai biên để focus không đi ra chrome WebView.
export function openModal(
  dialog: HTMLDialogElement, initial?: HTMLElement | null, onBack?: () => void, order?: number,
) {
  const trigger = document.activeElement;
  if (dialog.showModal) dialog.showModal();
  else dialog.open = true;
  (initial ?? dialog.querySelector<HTMLElement>('[data-initial-focus]'))?.focus();

  const close = () => {
    if (dialog.close) dialog.close();
    else dialog.open = false;
  };
  dialog.setAttribute('data-back-layer', '');
  // Sheet có lớp con chuyển cancel gốc qua ngăn xếp đúng một lần.
  // Back từ thiết bị vẫn đến được lớp nháp khi ô nhập đang có focus.
  const cancel = (event: Event) => {
    if (event.target !== dialog) return;
    event.preventDefault();
    if (!isEditableTarget(document.activeElement)) handleBack();
  };
  if (onBack) dialog.addEventListener('cancel', cancel);
  const unregister = registerBackLayer(() => {
    if (!dialog.isConnected || !dialog.open) return 'pass';
    if (onBack) onBack();
    else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) close();
    return 'handled';
  }, order);

  const keepTabInside = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if ((e.target as Element).closest('dialog') !== dialog) return;
    const hasLayout = dialog.getClientRects().length > 0;
    const stops = Array.from(dialog.querySelectorAll<HTMLElement>(
      'button, a[href], input, select, textarea, summary, [tabindex]',
    )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled, [type=hidden]') &&
      !el.closest('[inert], [hidden]') && getComputedStyle(el).visibility !== 'hidden' &&
      (!hasLayout || el.getClientRects().length > 0));
    const edge = e.shiftKey ? stops[0] : stops.at(-1);
    if (!edge || edge === document.activeElement || !stops.includes(document.activeElement as HTMLElement)) {
      e.preventDefault();
      (e.shiftKey ? stops.at(-1) : stops[0])?.focus();
    }
  };
  dialog.addEventListener('keydown', keepTabInside);
  return () => {
    unregister();
    dialog.removeEventListener('cancel', cancel);
    dialog.removeAttribute('data-back-layer');
    dialog.removeEventListener('keydown', keepTabInside);
    close();
    if (trigger instanceof HTMLElement && trigger.isConnected &&
        (document.activeElement === document.body || dialog.contains(document.activeElement))) {
      trigger.focus();
    }
  };
}

export function useModal(isOpen: boolean, onBack?: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  const openOrder = useBackLayerOrder(isOpen);
  useLayoutEffect(() => {
    if (isOpen && ref.current) return openModal(ref.current, null, onBack, openOrder.current);
  }, [isOpen, onBack, openOrder]);
  return ref;
}
