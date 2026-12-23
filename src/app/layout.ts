import { useLayoutEffect, useState, type RefObject } from 'react';

export const LARGE_TEXT_ZOOM_THRESHOLD = 1.5;
const BASE_FONT_SIZE_PX = 16;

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

export function viewportHeight() {
  return window.innerHeight;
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

export function useViewportHeight() {
  const [height, setHeight] = useState(viewportHeight);
  useLayoutEffect(() => {
    const update = () => setHeight(viewportHeight());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);
  return height;
}

function parseElementFontScale(el: Element | null): number | null {
  if (!el || typeof getComputedStyle !== 'function') return null;
  const raw = getComputedStyle(el).fontSize.trim();
  const pxMatch = /^(\d+(?:\.\d+)?)px$/i.exec(raw);
  if (pxMatch) {
    const px = Number.parseFloat(pxMatch[1]);
    return Number.isFinite(px) && px > 0 ? px / BASE_FONT_SIZE_PX : null;
  }
  const pctMatch = /^(\d+(?:\.\d+)?)%$/i.exec(raw);
  if (pctMatch) {
    const pct = Number.parseFloat(pctMatch[1]);
    return Number.isFinite(pct) && pct > 0 ? pct / 100 : null;
  }
  return null;
}

export function readAndroidTextZoomScale(probe?: Element | null): number {
  if (typeof document === 'undefined' || !androidHost()) return 1;
  const rootScale = parseElementFontScale(document.documentElement) ?? 1;
  const bodyScale = parseElementFontScale(document.body) ?? 1;
  const probeScale = parseElementFontScale(probe ?? null) ?? 1;
  return Math.max(rootScale, bodyScale, probeScale);
}

const zoomListeners = new Set<(large: boolean) => void>();
let zoomActive = false;
let zoomProbe: HTMLDivElement | null = null;
let zoomTeardown: (() => void) | null = null;

function applyTextZoomAttr(root: HTMLElement, large: boolean) {
  if (large) {
    if (root.dataset.textZoom !== 'large') root.dataset.textZoom = 'large';
  } else if ('textZoom' in root.dataset) {
    delete root.dataset.textZoom;
  }
}

function syncAndroidTextZoom(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;
  if (!androidHost()) {
    applyTextZoomAttr(root, false);
    if (zoomActive) {
      zoomActive = false;
      for (const listener of zoomListeners) listener(false);
    }
    return false;
  }
  const next = readAndroidTextZoomScale(zoomProbe) >= LARGE_TEXT_ZOOM_THRESHOLD;
  applyTextZoomAttr(root, next);
  if (next !== zoomActive) {
    zoomActive = next;
    for (const listener of zoomListeners) listener(next);
  }
  return next;
}

function mountAndroidTextZoomMonitor() {
  if (zoomTeardown || typeof document === 'undefined') return;
  if (!androidHost()) {
    applyTextZoomAttr(document.documentElement, false);
    zoomActive = false;
    return;
  }
  const root = document.documentElement;
  const probe = document.createElement('div');
  probe.className = 'ash-text-zoom-probe';
  probe.setAttribute('aria-hidden', 'true');
  probe.textContent = '\u00A0';
  document.body?.appendChild(probe);
  zoomProbe = probe;

  const update = () => {
    syncAndroidTextZoom();
  };
  const listeners = new AbortController();
  const { signal } = listeners;
  window.addEventListener('resize', update, { signal });
  window.addEventListener('orientationchange', update, { signal });
  window.addEventListener('focus', update, { signal });
  window.addEventListener('ash-ime', update, { signal });
  document.addEventListener('visibilitychange', update, { signal });
  document.fonts?.addEventListener?.('loadingdone', update);

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
  ro?.observe(probe);
  ro?.observe(root);

  const mo = typeof MutationObserver === 'function' ? new MutationObserver(update) : null;
  mo?.observe(root, { attributes: true, attributeFilter: ['style', 'class'] });

  syncAndroidTextZoom();

  zoomTeardown = () => {
    listeners.abort();
    document.fonts?.removeEventListener?.('loadingdone', update);
    ro?.disconnect();
    mo?.disconnect();
    probe.remove();
    if (zoomProbe === probe) zoomProbe = null;
    applyTextZoomAttr(root, false);
    zoomActive = false;
  };
}

// WebView Android phóng chữ qua textZoom giữ nguyên 1rem = 16px trong @media/@container.
// Chỉ bật data-text-zoom="large" trên Android từ 150% trở lên và tắt gọn khi cỡ chữ giảm lại.
export function useLargeTextZoom(): boolean {
  const [large, setLarge] = useState<boolean>(
    () => readAndroidTextZoomScale(zoomProbe) >= LARGE_TEXT_ZOOM_THRESHOLD,
  );
  useLayoutEffect(() => {
    const listener = (next: boolean) => setLarge(next);
    zoomListeners.add(listener);
    mountAndroidTextZoomMonitor();
    const current = syncAndroidTextZoom();
    setLarge(current);
    return () => {
      zoomListeners.delete(listener);
      if (zoomListeners.size === 0) {
        zoomTeardown?.();
        zoomTeardown = null;
      }
    };
  }, []);
  return large;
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
