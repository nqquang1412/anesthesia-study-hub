import { useCallback, useLayoutEffect, useRef } from 'react';
import { useBackLayer } from './backStack';
import { openModal } from './useModal';
import './confirm.css';

interface Confirmation {
  title: string;
  message: string;
  accept: string;
  cancel?: string;
  trigger?: HTMLElement | null;
  clock?: () => string;
  signal?: AbortSignal;
}

// Hộp native luôn nằm trên lớp đang thao tác, kể cả khi có dialog khác.
export function useConfirm() {
  const pending = useRef<(() => void) | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current?.();
    };
  }, []);

  return useCallback((options: Confirmation) => new Promise<boolean>((resolve) => {
    if (!mounted.current || options.signal?.aborted || document.querySelector('dialog.ash-confirm[open]')) {
      resolve(false);
      return;
    }
    const trigger = options.trigger ?? document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'ash-confirm';
    dialog.setAttribute('aria-labelledby', 'ash-confirm-title');
    dialog.setAttribute('aria-describedby', 'ash-confirm-message');
    const title = document.createElement('h2');
    title.id = 'ash-confirm-title';
    title.textContent = options.title;
    const message = document.createElement('p');
    message.id = 'ash-confirm-message';
    message.textContent = options.message;
    const clock = document.createElement('p');
    clock.setAttribute('role', 'timer');
    const update = () => {
      const next = options.clock?.() ?? '';
      if (clock.textContent !== next) clock.textContent = next;
    };
    const actions = document.createElement('div');
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'secondary-btn';
    cancel.textContent = options.cancel ?? 'Hủy';
    cancel.autofocus = true;
    const accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'primary-btn';
    accept.textContent = options.accept;
    actions.append(cancel, accept);
    dialog.append(title, message);
    if (options.clock) {
      update();
      dialog.append(clock);
    }
    dialog.append(actions);
    const timer = options.clock ? window.setInterval(update, 250) : undefined;
    const abort = () => finish(false);
    const finish = (value: boolean) => {
      if (pending.current !== abort) return;
      pending.current = null;
      window.clearInterval(timer);
      options.signal?.removeEventListener('abort', abort);
      closeModal();
      dialog.remove();
      resolve(value);
      if (!value && mounted.current && trigger instanceof HTMLElement) {
        const restore = () => {
          if (trigger.isConnected && !document.querySelector('.ash-confirm[open]')) trigger.focus();
        };
        if (!trigger.matches(':disabled')) {
          restore();
        } else {
          // React chỉ mở khóa nút sau khi promise xác nhận đã trả về.
          const observer = new MutationObserver(() => {
            if (trigger.matches(':disabled')) return;
            observer.disconnect();
            if (mounted.current && document.activeElement === document.body) restore();
          });
          observer.observe(trigger, { attributes: true, attributeFilter: ['disabled'] });
          window.setTimeout(() => observer.disconnect(), 1500);
        }
      }
    };
    pending.current = abort;
    options.signal?.addEventListener('abort', abort);
    dialog.oncancel = (e) => { e.preventDefault(); abort(); };
    dialog.onclose = abort;
    dialog.onkeydown = (e) => {
      e.stopPropagation();
      if (e.isComposing || e.keyCode === 229 || e.repeat) {
        e.preventDefault();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        abort();
      }
    };
    cancel.onclick = abort;
    accept.onclick = () => finish(true);
    document.body.append(dialog);
    const closeModal = openModal(dialog, cancel);
  }), []);
}

// Giữ nguyên lớp đang sửa trong khi hỏi. Back trên hộp xác nhận tương đương ở lại.
export function useDraftGuard(dirty: boolean, busy = false) {
  const confirm = useConfirm();
  return (close: () => void) => {
    if (busy) return;
    if (!dirty) return close();
    void confirm({
      title: 'Bỏ thay đổi chưa lưu?',
      message: 'Nếu bỏ, bạn sẽ mất những thay đổi vừa nhập.',
      accept: 'Bỏ thay đổi',
      cancel: 'Ở lại',
    }).then(ok => { if (ok) close(); });
  };
}

export function useDraftDismiss(dirty: boolean, close: () => void, busy = false) {
  const guard = useDraftGuard(dirty, busy);
  return () => guard(close);
}

export function useDraftBack(active: boolean, dirty: boolean, close: () => void, busy = false) {
  const dismiss = useDraftDismiss(dirty, close, busy);
  useBackLayer(active, () => {
    dismiss();
    return 'handled';
  });
  return dismiss;
}

// Chỉ chuyển màn sau khi nơi giữ nháp đã lưu thành công.
export function requestLeave(continueLeave: () => void) {
  const event = new CustomEvent('resource-leave', { cancelable: true, detail: continueLeave });
  if (window.dispatchEvent(event)) continueLeave();
}
