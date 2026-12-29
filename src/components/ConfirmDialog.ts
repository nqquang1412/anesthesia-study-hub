import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useBackLayer } from '../lib/backStack';
import { openModal } from '../lib/useModal';
import '../app/confirm.css';

interface Confirmation {
  title: string;
  message: string;
  accept: string;
  cancel?: string;
  variant?: 'danger' | 'primary';
  trigger?: HTMLElement | null;
  fallbackFocus?: () => HTMLElement | null;
  clock?: () => string;
  signal?: AbortSignal;
}

function isFocusableControl(el: HTMLElement | null): el is HTMLElement {
  if (!el || !el.isConnected || el.matches(':disabled')) return false;
  if (el.closest('[inert], [hidden], dialog:not([open])')) return false;
  for (let cur: HTMLElement | null = el; cur; cur = cur.parentElement) {
    const style = getComputedStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
  }
  if (document.body.getClientRects().length > 0 && el.getClientRects().length === 0) {
    return false;
  }
  return true;
}

function focusReturnTarget(
  trigger: HTMLElement,
  fallbackFocus?: () => HTMLElement | null,
): boolean {
  if (document.querySelector('dialog.ash-confirm[open]')) return false;
  const candidates: Array<HTMLElement | null> = [
    trigger,
    fallbackFocus?.() ?? null,
    document.querySelector<HTMLElement>('main h1[tabindex], main [tabindex="-1"], main, [role="main"]'),
  ];
  for (const candidate of candidates) {
    if (!isFocusableControl(candidate)) continue;
    const isMainFallback = candidate.tagName === 'MAIN' || candidate.getAttribute('role') === 'main';
    if (isMainFallback && candidate.tabIndex < 0 && !candidate.hasAttribute('tabindex')) {
      candidate.setAttribute('tabindex', '-1');
    }
    candidate.focus({ preventScroll: true });
    if (document.activeElement === candidate) return true;
  }
  return false;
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
    const activeBeforeOpen = document.activeElement;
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
    cancel.className = 'ash-btn min-h-touch';
    cancel.dataset.variant = 'secondary';
    cancel.dataset.confirm = 'cancel';
    cancel.textContent = options.cancel ?? 'Hủy';
    cancel.autofocus = true;
    const accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'ash-btn min-h-touch';
    accept.dataset.variant = options.variant ?? 'danger';
    accept.dataset.confirm = 'accept';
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
          focusReturnTarget(trigger, options.fallbackFocus);
        };
        if (!trigger.isConnected) {
          restore();
        } else if (!trigger.matches(':disabled')) {
          restore();
        } else {
          // React chỉ mở khóa nút sau khi promise xác nhận đã trả về.
          const shouldRestore = () =>
            document.activeElement === document.body ||
            document.activeElement === null ||
            document.activeElement === activeBeforeOpen;
          const observer = new MutationObserver(() => {
            if (trigger.matches(':disabled')) return;
            observer.disconnect();
            if (mounted.current && shouldRestore()) {
              restore();
            }
          });
          observer.observe(trigger, { attributes: true, attributeFilter: ['disabled'] });
          window.setTimeout(() => {
            observer.disconnect();
            if (mounted.current && shouldRestore()) {
              restore();
            }
          }, 1500);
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

type DraftCheck = () => 'clean' | 'dirty' | 'busy';
export const SectionDrafts = createContext<{
  checks: Set<DraftCheck>;
  leaveSection: (next: () => void) => void;
} | null>(null);

// Chỉ hỏi khi rời hẳn một mục. Back trong mục vẫn do từng lớp xử lý.
export function useSectionDraft(check: DraftCheck) {
  const checks = useContext(SectionDrafts)?.checks;
  useLayoutEffect(() => {
    if (!checks) return;
    checks.add(check);
    return () => { checks.delete(check); };
  }, [checks, check]);
}

export function useSectionLeave() {
  return useContext(SectionDrafts)?.leaveSection ?? requestLeave;
}

function guardDraft(confirm: ReturnType<typeof useConfirm>, dirty: boolean, busy: boolean, close: () => void) {
  if (busy) return;
  if (!dirty) return close();
  void confirm({
    title: 'Bỏ thay đổi chưa lưu?',
    message: 'Nếu bỏ, bạn sẽ mất những thay đổi vừa nhập.',
    accept: 'Bỏ thay đổi',
    cancel: 'Ở lại',
  }).then(ok => { if (ok) close(); });
}

export function useSectionDrafts() {
  const confirm = useConfirm();
  const [checks] = useState(() => new Set<DraftCheck>());
  const checkDrafts = useCallback(() => {
    const states = Array.from(checks, check => check());
    return states.includes('busy') ? 'busy' : states.includes('dirty') ? 'dirty' : 'clean';
  }, [checks]);
  const leaveDrafts = useCallback((next: () => void) => {
    const state = checkDrafts();
    guardDraft(confirm, state === 'dirty', state === 'busy', next);
  }, [checkDrafts, confirm]);
  const leaveSection = useCallback(
    (next: () => void) => leaveDrafts(() => requestLeave(next)),
    [leaveDrafts],
  );
  return useMemo(
    () => ({ checks, checkDrafts, leaveDrafts, leaveSection }),
    [checks, checkDrafts, leaveDrafts, leaveSection],
  );
}

// Giữ nguyên lớp đang sửa trong khi hỏi. Back trên hộp xác nhận tương đương ở lại.
export function useDraftGuard(dirty: boolean, busy = false) {
  useSectionDraft(() => busy ? 'busy' : dirty ? 'dirty' : 'clean');
  const confirm = useConfirm();
  return (close: () => void) => guardDraft(confirm, dirty, busy, close);
}

export function useDraftDismiss(dirty: boolean, close: () => void, busy = false) {
  const confirm = useConfirm();
  return () => guardDraft(confirm, dirty, busy, close);
}

export function useDraftBack(active: boolean, dirty: boolean, close: () => void, busy = false) {
  const guard = useDraftGuard(active && dirty, active && busy);
  const dismiss = () => guard(close);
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
