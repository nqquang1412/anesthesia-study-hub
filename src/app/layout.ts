import { useLayoutEffect, useState, type RefObject } from 'react';

export function androidHost() {
  return /Android/i.test(navigator.userAgent);
}

export function viewportWidth() {
  const w = window.innerWidth;
  if (typeof window.matchMedia === 'function' && window.matchMedia(`(width < ${w}px)`)?.matches) {
    return w - 0.5;
  }
  return w;
}

// Cửa sổ WebView2 thu hẹp vẫn dùng điều hướng Windows. Android xoay ngang
// giữ cùng luồng tra nguồn. Trình duyệt thường dùng chiều rộng làm dự phòng.
export function desktopHost() {
  if (androidHost()) return false;
  return /^Win/.test(navigator.platform) || viewportWidth() >= 768;
}

export function useViewportWidth() {
  const [width, setWidth] = useState(viewportWidth);
  useLayoutEffect(() => {
    const update = () => setWidth(viewportWidth());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return width;
}

// Theo dõi cả khi chỉ một thanh bên thay đổi, không có window.resize.
export function usePaneWidth(ref: RefObject<HTMLElement | null>, mounted: boolean) {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!mounted || !el) return;
    const update = () => setWidth(Math.floor(el.getBoundingClientRect().width) || el.clientWidth);
    update();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    window.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [ref, mounted]);
  return width;
}
