import { useLayoutEffect, useState, type RefObject } from 'react';
import { shouldIgnoreGlobalShortcut } from '../../../lib/keyboard';

export function useSourceLayout(root: RefObject<HTMLElement | null>, width: number, large: boolean) {
  const [rem, setRem] = useState(16);
  const [height, setHeight] = useState(0);
  const [ratio, setRatio] = useState(50);
  useLayoutEffect(() => {
    const panel = root.current!;
    const measure = () => {
      setHeight(panel.clientHeight);
      setRem(parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(panel);
    // Đổi cỡ chữ có thể giữ nguyên cả hai kích thước vùng đọc.
    const fonts = new MutationObserver(measure);
    fonts.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      fonts.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [root]);

  const side = width >= 50 * rem + 12 && height >= 18 * rem;
  const mode = large ? 'full' : side ? 'side' : width >= 32 * rem && height >= 36 * rem ? 'stack' : 'full';
  const limit = Math.min(50, Math.max(35, Math.ceil(2500 * rem / Math.max(1, width - 12))));
  const clamp = (n: number) => Math.min(100 - limit, Math.max(limit, n));
  const percent = clamp(ratio);
  useLayoutEffect(() => {
    root.current?.style.setProperty('--quick-columns', `${percent}fr 12px ${100 - percent}fr`);
  }, [root, percent]);
  const divider = mode === 'side' && (
    <div className="quick-divider" role="separator" tabIndex={limit < 50 ? 0 : -1} aria-orientation="vertical"
      aria-label="Điều chỉnh độ rộng bảng" aria-valuemin={limit} aria-valuemax={100 - limit} aria-valuenow={percent}
      onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={event => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const left = root.current!.getBoundingClientRect().left;
        setRatio(clamp(Math.round(100 * (event.clientX - left - 6) / (width - 12))));
      }}
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat ||
            event.currentTarget !== document.activeElement ||
            shouldIgnoreGlobalShortcut(event.nativeEvent, document.activeElement, false)) return;
        const step = { ArrowLeft: -2, ArrowRight: 2 }[event.key];
        if (!step) return;
        event.preventDefault();
        setRatio(clamp(percent + step));
      }} />
  );
  return { mode, divider, percent, height, rem };
}
