import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tickSwipeThreshold, watchPdfSelection } from './androidTouch';

const bridge = { setPdfSelection: vi.fn(), swipeThreshold: vi.fn() };
const cleanups: (() => void)[] = [];
const down = (selector: string) =>
  document.querySelector(selector)!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
const watch = (selector: string) => {
  const stop = watchPdfSelection(document.querySelector(selector)!);
  cleanups.push(stop);
  return stop;
};

beforeEach(() => {
  window.__ashTouch = bridge;
  document.body.innerHTML = `
    <div id="page1"><span id="text1">Propofol</span></div>
    <div id="page2"><span id="text2">Sevoflurane</span></div>
    <p id="other">Mục lục</p><button id="btn">Sao chép</button><input id="note">`;
});

afterEach(() => {
  cleanups.splice(0).forEach((stop) => stop());
  window.getSelection()?.removeAllRanges();
  delete window.__ashTouch;
  vi.clearAllMocks();
});

it('chỉ báo vùng PDF khi chạm vào trang đã đăng ký, chạm chữ khác hoặc ô nhập thì tắt', () => {
  watch('#page1');
  watch('#page2');
  for (const [selector, active] of [['#text1', true], ['#other', false], ['#text2', true], ['#note', false]] as const) {
    down(selector);
    expect(bridge.setPdfSelection, selector).toHaveBeenLastCalledWith(active);
  }
  expect(bridge.setPdfSelection).toHaveBeenCalledTimes(4);
});

it('giữ vùng PDF khi chạm nút lúc chữ trên trang còn được chọn, vẫn nhường ô nhập', () => {
  watch('#page1');
  const range = document.createRange();
  range.selectNodeContents(document.querySelector('#text1')!);
  window.getSelection()!.addRange(range);
  down('#btn');
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(true);
  down('#note');
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(false);
});

it('tắt vùng PDF khi tiêu điểm vào ô nhập và khi trang cuối cùng rời màn hình', () => {
  const stop1 = watch('#page1');
  const stop2 = watch('#page2');
  down('#text1');
  document.querySelector<HTMLInputElement>('#note')!.focus();
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(false);

  down('#text1');
  stop1();
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(true);
  stop2();
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(false);
  bridge.setPdfSelection.mockClear();
  down('#text1');
  expect(bridge.setPdfSelection).not.toHaveBeenCalled();
});

it('không làm gì khi không có cầu nối Android', () => {
  delete window.__ashTouch;
  watch('#page1');
  down('#text1');
  expect(() => tickSwipeThreshold()).not.toThrow();
  expect(bridge.setPdfSelection).not.toHaveBeenCalled();
});
