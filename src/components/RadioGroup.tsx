import { useLayoutEffect, useRef, type ComponentProps, type KeyboardEvent } from 'react';
import { isSingleKeyShortcut } from '../lib/keyboard';

// Một điểm Tab cho cả nhóm: mục đang giữ tiêu điểm, rồi mục đang chọn, rồi mục đầu còn dùng được.
function syncTabStop(group: HTMLElement, leaving = false) {
  const radios = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
  const usable = radios.filter(radio => !radio.matches(':disabled'));
  const stop = (leaving ? undefined : usable.find(radio => radio === document.activeElement)) ??
    usable.find(radio => radio.getAttribute('aria-checked') === 'true') ?? usable[0];
  // Chỉ ghi khi đổi: ghi tabindex lên nút vừa bị ẩn làm Chromium bỏ tiêu điểm ngay, trước khi nơi khác kịp nhận.
  for (const radio of radios) {
    const tabIndex = radio === stop ? 0 : -1;
    if (radio.tabIndex !== tabIndex || !radio.hasAttribute('tabindex')) radio.tabIndex = tabIndex;
  }
}

/**
 * Nhóm chọn đúng một mục. Như danh sách đáp án, mũi tên chỉ dời tiêu điểm;
 * chọn bằng Space, Enter hoặc chạm để không đổi cài đặt ngoài ý muốn.
 */
export function RadioGroup(props: Omit<ComponentProps<'div'>, 'role' | 'ref' | 'onKeyDown' | 'onFocus' | 'onBlur'>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (ref.current) syncTabStop(ref.current); });
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    const pressed = (key: string) => isSingleKeyShortcut(event.nativeEvent, key, document.activeElement, false);
    const step = pressed('ArrowDown') || pressed('ArrowRight') ? 1 : pressed('ArrowUp') || pressed('ArrowLeft') ? -1 : 0;
    if (!step || event.shiftKey) return;
    const radios = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'));
    const index = radios.findIndex(radio => radio === event.target);
    if (index < 0) return;
    event.preventDefault();
    radios[(index + step + radios.length) % radios.length].focus();
  };
  return (
    <div {...props} ref={ref} role="radiogroup" onKeyDown={moveFocus}
      onFocus={event => syncTabStop(event.currentTarget)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) syncTabStop(event.currentTarget, true);
      }} />
  );
}

export function Radio({ checked, className = '', ...props }: Omit<ComponentProps<'button'>, 'role' | 'type' | 'tabIndex'> & {
  checked: boolean;
}) {
  return (
    <button {...props} type="button" role="radio" aria-checked={checked}
      className={checked ? `${className} is-active` : className} />
  );
}
