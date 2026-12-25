import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resetAndroidAxResetStateForTests,
  useAndroidAxReset,
} from './androidAxReset';

function Harness({ ready }: { ready: boolean }) {
  useAndroidAxReset(ready);
  return createElement(
    'div',
    { className: 'app-shell' },
    createElement(
      'nav',
      { 'aria-label': 'Điều hướng chính' },
      createElement('button', { type: 'button' }, 'Tổng quan'),
      createElement('button', { type: 'button' }, 'Thư viện'),
    ),
    createElement(
      'main',
      null,
      createElement(
        'section',
        { className: 'today-card' },
        createElement('button', { type: 'button' }, 'Mở danh mục'),
        createElement('input', {
          type: 'search',
          'aria-label': 'Tìm bài',
          defaultValue: 'thuoc me',
        }),
      ),
      createElement(
        'div',
        { role: 'status', 'aria-live': 'polite', 'data-testid': 'live-status' },
        createElement('button', { type: 'button' }, 'Đóng thông báo'),
      ),
      createElement(
        'div',
        { 'aria-hidden': 'true', 'data-testid': 'hidden-box' },
        createElement('button', { type: 'button' }, 'Ẩn'),
      ),
      createElement(
        'ul',
        { className: 'today-next-list', 'data-testid': 'next-list' },
        createElement('li', { 'data-testid': 'item-first' }, createElement('button', { type: 'button' }, 'Mục 1')),
        createElement('li', { 'data-testid': 'item-last' }, createElement('button', { type: 'button' }, 'Mục 2')),
      ),
    ),
  );
}

describe('useAndroidAxReset', () => {
  let host: HTMLDivElement;
  let root: Root;
  let rafQueue: FrameRequestCallback[];

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    resetAndroidAxResetStateForTests();
    rafQueue = [];
    vi.useFakeTimers();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    host = document.createElement('div');
    host.id = 'root';
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    resetAndroidAxResetStateForTests();
  });

  const flushRaf = () => {
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const cb of batch) cb(performance.now());
  };

  it('trả về wait-ready khi trang chưa dựng xong hoặc còn khung xương dash-loading', () => {
    act(() => root.render(createElement(Harness, { ready: false })));
    expect(window.__ashRefreshAndroidAx?.(1)).toBe('wait-ready');
    expect(document.querySelectorAll('[data-ash-ax-probe]').length).toBe(0);

    act(() => root.render(createElement(Harness, { ready: true })));
    const skeleton = document.createElement('div');
    skeleton.className = 'dash-loading';
    host.appendChild(skeleton);
    expect(window.__ashRefreshAndroidAx?.(1)).toBe('wait-ready');
    expect(document.querySelectorAll('[data-ash-ax-probe]').length).toBe(0);

    skeleton.remove();
    expect(window.__ashRefreshAndroidAx?.(1)).toBe('scheduled');
  });

  it('hoãn làm mới khi đang gõ dở Telex/VNI (compositionstart), giữ probe đủ 2 rAF + 60 ms trên máy chậm và có dự phòng khi rAF treo', () => {
    act(() => root.render(createElement(Harness, { ready: true })));

    const input = host.querySelector('input')!;
    input.focus();
    input.setSelectionRange(3, 6);
    const onBlur = vi.fn();
    input.addEventListener('blur', onBlur);

    input.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    expect(window.__ashRefreshAndroidAx?.(1)).toBe('wait-composing');
    expect(document.querySelectorAll('[data-ash-ax-probe]').length).toBe(0);

    input.dispatchEvent(new Event('compositionend', { bubbles: true }));
    expect(window.__ashRefreshAndroidAx?.(1)).toBe('scheduled');
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(3);
    expect(input.selectionEnd).toBe(6);
    expect(input.value).toBe('thuoc me');
    expect(onBlur).not.toHaveBeenCalled();

    const probes = [...document.querySelectorAll<HTMLElement>('[data-ash-ax-probe]')];
    expect(probes.length).toBeGreaterThan(0);
    const nextList = host.querySelector<HTMLElement>('[data-testid="next-list"]')!;
    expect(nextList.querySelector(':scope > [data-ash-ax-probe]')).not.toBeNull();
    expect(nextList.firstElementChild?.getAttribute('data-testid')).toBe('item-first');
    expect(nextList.lastElementChild?.getAttribute('data-testid')).toBe('item-last');
    expect(nextList.querySelector('li:last-child')?.getAttribute('data-testid')).toBe('item-last');
    for (const probe of probes) {
      expect(probe.getAttribute('role')).toBe('group');
      expect(probe.getAttribute('aria-label')).toBeNull();
      expect(probe.getAttribute('aria-live')).toBeNull();
      expect(probe.getAttribute('tabindex')).toBeNull();
      expect(probe.textContent).toBe('');
      expect(probe.style.position).toBe('fixed');
      expect(probe.style.opacity).toBe('0');
      expect(probe.style.pointerEvents).toBe('none');
      expect(probe.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
      expect(probe.closest('[aria-hidden="true"]')).toBeNull();
      expect(probe.closest('button, input, textarea, select, a')).toBeNull();
    }

    // Máy chậm: khung hình 1 đến ở 80 ms, quá 100 ms vẫn chưa có khung hình 2 -> KHÔNG được gỡ sớm ở 90 ms!
    act(() => {
      vi.advanceTimersByTime(80);
      flushRaf();
      vi.advanceTimersByTime(40);
    });
    expect(document.querySelectorAll('[data-ash-ax-probe]').length).toBeGreaterThan(0);

    // Khung hình 2 hoàn tất: vẫn phải giữ thêm đúng 60 ms như thực nghiệm H1 chứng minh.
    act(() => {
      flushRaf();
      vi.advanceTimersByTime(59);
    });
    expect(document.querySelectorAll('[data-ash-ax-probe]').length).toBeGreaterThan(0);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.querySelectorAll('[data-ash-ax-probe]').length).toBe(0);
    expect(document.activeElement).toBe(input);
    expect(onBlur).not.toHaveBeenCalled();

    expect(window.__ashRefreshAndroidAx?.(1)).toBe('already-done');

    // Dự phòng khi rAF hoàn toàn không chạy (ví dụ bộ lập lịch khung hình bị đình trệ): vẫn tự dọn sau hạn dự phòng.
    expect(window.__ashRefreshAndroidAx?.(2)).toBe('scheduled');
    expect(document.querySelectorAll('[data-ash-ax-probe]').length).toBeGreaterThan(0);
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(document.querySelectorAll('[data-ash-ax-probe]').length).toBe(0);
  });
});
