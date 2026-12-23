import { useLayoutEffect } from 'react';
import { isEditableTarget } from '../lib/keyboard';

// Bỏ qua dao động nhỏ do thanh công cụ khi không có tín hiệu native.
const MIN_IME_SHRINK_PX = 80;

declare global {
  interface Window {
    // MainActivity gửi px vật lý, có thể trước khi AppShell được gắn.
    __ashIme?: { open: boolean; inset: number; height: number; top?: number; bottom?: number };
  }
}

function revealField(top: number, bottom: number) {
  const field = document.activeElement;
  if (!(field instanceof HTMLElement) || !isEditableTarget(field) ||
      field.matches('select, input:is([type=checkbox], [type=radio], [type=range], [type=file])')) return;

  // Ô vẫn có thể nằm dưới nút ghim hoặc ngoài khung cuộn của sheet.
  const actions = field.closest('.ime-form')?.querySelector('.ime-actions') ??
    field.closest('.inline-cloze-drawer, .reader-toc > form')?.lastElementChild;
  if (actions) bottom = Math.min(bottom, actions.getBoundingClientRect().top);
  const scrollers: HTMLElement[] = [];
  for (let el = field.parentElement; el; el = el.parentElement) {
    const { overflowY, position } = getComputedStyle(el);
    if (['auto', 'scroll'].includes(overflowY)) {
      const bounds = el.getBoundingClientRect();
      top = Math.max(top, bounds.top);
      bottom = Math.min(bottom, bounds.bottom);
      if (el.scrollHeight > el.clientHeight) scrollers.push(el);
    }
    // Hộp nổi không bị khung cuộn của màn phía sau cắt.
    if (position === 'fixed') break;
  }
  const rect = field.getBoundingClientRect();
  if (rect.bottom <= bottom - 8 && rect.top >= top) return;
  // scrollIntoView căn giữa toàn panel, kể cả phần nằm dưới hàng nút.
  // Dịch đúng phần bị che, chỉ trong các vùng cuộn chứa ô đang nhập.
  if (scrollers.length && bottom > top) {
    const target = Math.max(top, Math.min(rect.top, bottom - 8 - rect.height));
    let delta = rect.top < target ? Math.floor(rect.top - target) : Math.ceil(rect.top - target);
    for (const el of scrollers) {
      const before = el.scrollTop;
      el.scrollTop += delta;
      delta -= el.scrollTop - before;
      if (Math.abs(delta) < 1) break;
    }
    return;
  }
  field.scrollIntoView({
    block: 'center', inline: 'nearest',
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
}

export function useImeSafeFocus() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const viewport = window.visualViewport;
    const listeners = new AbortController();
    const { signal } = listeners;
    const android = /Android/i.test(navigator.userAgent);
    let frame = 0;
    let open = false;
    let composing = false;
    let deferred = false;
    let top = 0;
    let height = 0;

    function schedule() {
      if (frame) cancelAnimationFrame(frame);
      deferred = false;
      if (!open) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        deferred = composing;
        if (!deferred) revealField(top, top + height);
      });
    }

    function syncViewport() {
      const layout = window.innerHeight;
      top = viewport?.offsetTop ?? 0;
      height = viewport?.height ?? layout;
      if (android) {
        const native = window.__ashIme;
        // Pan chỉ thay đổi phần còn bị che, không làm bàn phím đóng.
        const shrink = layout - height;
        const nextOpen = native?.open ?? (viewport?.scale === 1 && shrink >= MIN_IME_SHRINK_PX);
        if (open !== nextOpen) composing = false;
        open = nextOpen;
        // WebView có thể tự co layout viewport mà không đổi kích thước View.
        // So sánh hai mép dưới thay vì trừ inset khỏi visualViewport.height.
        const dpr = window.devicePixelRatio;
        if (native?.top != null) {
          root.style.setProperty('--android-inset-top', `${Math.ceil(native.top / dpr)}px`);
        }
        // Dành chỗ cho thanh ba nút đến khi WebView gửi số đo đầu tiên, kể cả 0.
        const bottom = native?.bottom == null ? 48 : Math.ceil(native.bottom / dpr);
        root.style.setProperty('--android-inset-bottom', `${bottom}px`);
        const layoutOverlap = native
          ? Math.min(native.inset / dpr, Math.max(0, layout - (native.height - native.inset) / dpr))
          : shrink;
        const inset = Math.max(0, layoutOverlap - top);
        root.style.setProperty('--ime-inset', `${open ? inset : 0}px`);
        root.toggleAttribute('data-ime-open', open);
        if (open) height = Math.max(0, Math.min(height, layout - inset - top));
        schedule();
      }
      root.style.setProperty('--visible-height', `${height}px`);
      root.style.setProperty('--visible-top', `${top}px`);
    }

    function composition(event: Event) {
      composing = event.type === 'compositionstart';
      if (event.type === 'compositionend' && deferred) schedule();
    }
    function keyboard(event: KeyboardEvent) {
      // Tín hiệu phím chỉ có hiệu lực trong sự kiện này. Frame kiểm tra phiên ghép.
      if (event.isComposing || event.keyCode === 229) schedule();
    }

    syncViewport();
    viewport?.addEventListener('resize', syncViewport, { signal });
    viewport?.addEventListener('scroll', syncViewport, { signal });
    window.addEventListener('resize', syncViewport, { signal });
    if (android) {
      window.addEventListener('ash-ime', syncViewport, { signal });
      document.addEventListener('focusin', schedule, { signal });
      const capture = { signal, capture: true };
      document.addEventListener('focusout', composition, capture);
      document.addEventListener('compositionstart', composition, capture);
      document.addEventListener('compositionend', composition, capture);
      document.addEventListener('keydown', keyboard, capture);
      document.addEventListener('keyup', keyboard, capture);
    }
    return () => {
      listeners.abort();
      if (android) {
        if (frame) cancelAnimationFrame(frame);
        root.style.removeProperty('--ime-inset');
        root.style.removeProperty('--android-inset-top');
        root.style.removeProperty('--android-inset-bottom');
        root.removeAttribute('data-ime-open');
      }
    };
  }, []);
}
