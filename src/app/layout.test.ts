import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAndroidTextZoomScale, useLargeTextZoom, viewportWidth } from './layout';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stubViewport(realWidth: number, roundedInnerWidth = Math.round(realWidth)) {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(roundedInnerWidth);
  vi.stubGlobal('matchMedia', (query: string) => {
    const m = /\(width\s*<\s*(\d+(?:\.\d+)?)px\)/.exec(query);
    return { matches: m ? realWidth < Number(m[1]) : false } as MediaQueryList;
  });
}

describe('viewportWidth', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    { realWidth: 599.5, rounded: 600, expected: 599.5, breakpoint: 600, below: true },
    { realWidth: 600, rounded: 600, expected: 600, breakpoint: 600, below: false },
    { realWidth: 767.5, rounded: 768, expected: 767.5, breakpoint: 768, below: true },
    { realWidth: 767.98, rounded: 768, expected: 767.5, breakpoint: 768, below: true },
    { realWidth: 768, rounded: 768, expected: 768, breakpoint: 768, below: false },
    { realWidth: 1023.5, rounded: 1024, expected: 1023.5, breakpoint: 1024, below: true },
    { realWidth: 1024, rounded: 1024, expected: 1024, breakpoint: 1024, below: false },
  ])('khớp bề rộng CSS thực $realWidth px (innerWidth=$rounded) với mốc $breakpoint px', ({ realWidth, rounded, expected, breakpoint, below }) => {
    stubViewport(realWidth, rounded);
    const width = viewportWidth();
    expect(width).toBe(expected);
    expect(width < breakpoint).toBe(below);
  });

  it('trả về window.innerWidth khi thiếu matchMedia', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1024);
    vi.stubGlobal('matchMedia', undefined);
    expect(viewportWidth()).toBe(1024);
  });
});

describe('useLargeTextZoom (#253, #243)', () => {
  let host: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
    }
    host?.remove();
    host = null;
    root = null;
    document.documentElement.style.fontSize = '';
    delete document.documentElement.dataset.textZoom;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function mountProbe() {
    let latest = false;
    function Harness() {
      latest = useLargeTextZoom();
      return createElement('div', { 'data-large': String(latest) });
    }
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    return {
      render: () => act(async () => { root!.render(createElement(Harness)); }),
      get value() { return latest; },
    };
  }

  it('không bật trên desktop/Windows dù chữ phóng 200%', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
    document.documentElement.style.fontSize = '32px';
    expect(readAndroidTextZoomScale()).toBe(1);
    const probe = mountProbe();
    await probe.render();
    expect(probe.value).toBe(false);
    expect(document.documentElement.dataset.textZoom).toBeUndefined();
    expect(document.querySelector('.ash-text-zoom-probe')).toBeNull();
  });

  it('chỉ bật trên Android từ 150% và tắt gọn khi cỡ chữ đổi lại lúc app đang chạy', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15)');
    document.documentElement.style.fontSize = '16px';
    const probe = mountProbe();
    await probe.render();
    expect(probe.value).toBe(false);
    expect(document.documentElement.dataset.textZoom).toBeUndefined();

    // 130% (20.8px) vẫn chưa bật
    await act(async () => {
      document.documentElement.style.fontSize = '20.8px';
      await Promise.resolve();
    });
    expect(probe.value).toBe(false);
    expect(document.documentElement.dataset.textZoom).toBeUndefined();

    // 150% (24px) bật data-text-zoom="large"
    await act(async () => {
      document.documentElement.style.fontSize = '24px';
      await Promise.resolve();
    });
    expect(probe.value).toBe(true);
    expect(document.documentElement.dataset.textZoom).toBe('large');

    // 200% (32px) giữ bật
    await act(async () => {
      document.documentElement.style.fontSize = '32px';
      await Promise.resolve();
    });
    expect(probe.value).toBe(true);
    expect(document.documentElement.dataset.textZoom).toBe('large');

    // Giảm lại 100% lúc app đang chạy -> tắt gọn
    await act(async () => {
      document.documentElement.style.fontSize = '16px';
      await Promise.resolve();
    });
    expect(probe.value).toBe(false);
    expect(document.documentElement.dataset.textZoom).toBeUndefined();

    // Gỡ component -> dọn sạch probe
    await act(async () => {
      root!.unmount();
    });
    root = null;
    expect(document.querySelector('.ash-text-zoom-probe')).toBeNull();
  });

  it('chỉ ghi hoặc xóa data-text-zoom trên documentElement khi giá trị thật sự đổi', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15)');
    document.documentElement.style.fontSize = '16px';
    const mutations: MutationRecord[] = [];
    const mo = new MutationObserver(records => { mutations.push(...records); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-text-zoom'] });
    try {
      const probe = mountProbe();
      await probe.render();
      expect(mutations.length + mo.takeRecords().length).toBe(0);

      // Vẫn dưới ngưỡng (130%) + resize -> không ghi thuộc tính
      await act(async () => {
        document.documentElement.style.fontSize = '20.8px';
        window.dispatchEvent(new Event('resize'));
        await Promise.resolve();
      });
      expect(mutations.length + mo.takeRecords().length).toBe(0);

      // Chuyển sang >= 150% -> ghi đúng 1 lần
      await act(async () => {
        document.documentElement.style.fontSize = '24px';
        await Promise.resolve();
      });
      expect(mutations.length + mo.takeRecords().length).toBe(1);
      mutations.length = 0;

      // Vẫn >= 150% (200%) + resize/focus -> không ghi lại thuộc tính
      await act(async () => {
        document.documentElement.style.fontSize = '32px';
        window.dispatchEvent(new Event('resize'));
        window.dispatchEvent(new Event('focus'));
        await Promise.resolve();
      });
      expect(mutations.length + mo.takeRecords().length).toBe(0);

      // Hạ về 100% -> xóa đúng 1 lần
      await act(async () => {
        document.documentElement.style.fontSize = '16px';
        await Promise.resolve();
      });
      expect(mutations.length + mo.takeRecords().length).toBe(1);
      mutations.length = 0;

      // Resize lại ở 100% và unmount -> không ghi/xóa thêm
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
        root!.unmount();
        await Promise.resolve();
      });
      root = null;
      expect(mutations.length + mo.takeRecords().length).toBe(0);
    } finally {
      mo.disconnect();
    }
  });
});
