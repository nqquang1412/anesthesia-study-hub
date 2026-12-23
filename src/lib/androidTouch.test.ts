import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tickSwipeThreshold, watchPdfSelection } from './androidTouch';

const bridge = { setPdfSelection: vi.fn(), swipeThreshold: vi.fn() };
const cleanups: (() => void)[] = [];
const down = (selector: string) =>
  document.querySelector(selector)!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
const fire = (type: string) => document.dispatchEvent(new Event(type));
const select = (from: string, to = from) => {
  const range = document.createRange();
  range.setStart(document.querySelector(from)!.firstChild!, 0);
  range.setEnd(document.querySelector(to)!.firstChild!, 4);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  bridge.setPdfSelection.mockClear();
};
const watch = (selector: string) => {
  const page = document.querySelector(selector)!;
  const stop = watchPdfSelection(page, page.querySelector('div')!);
  cleanups.push(stop);
  return stop;
};

beforeEach(() => {
  window.__ashTouch = bridge;
  document.body.innerHTML = `
    <div id="page1"><div><span id="text1">Propofol</span></div></div>
    <div id="page2"><div><span id="text2">Sevoflurane</span></div></div>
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

it('thả tay nắm khi trang không nhận được lần chạm: vùng chọn thật bật lại cờ trước khi menu mở', () => {
  watch('#page1');
  down('#text1');
  select('#text1');
  // Android tắt cờ ở ACTION_DOWN rồi WebView nuốt sự kiện, chỉ còn `contextmenu` lúc thả tay nắm.
  bridge.setPdfSelection.mockClear();
  fire('contextmenu');
  expect(bridge.setPdfSelection).toHaveBeenCalledExactlyOnceWith(true);
});

it('đang chọn chữ PDF rồi nhấn giữ chữ ngoài trang thì trả menu hệ thống', () => {
  watch('#page1');
  down('#text1');
  select('#text1');
  fire('selectionchange');
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(true);
  down('#other');
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(false);
  select('#other');
  fire('contextmenu');
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(false);
});

it('chạm nút ngoài trang mà chữ PDF còn được chọn thì khi nhấc tay cờ bật lại', () => {
  watch('#page1');
  select('#text1');
  down('#btn');
  fire('pointerup');
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(true);
  down('#note');
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(false);
});

it('chọn vượt sang trang khác thì trả menu hệ thống, kéo về một trang thì chặn lại', () => {
  watch('#page1');
  watch('#page2');
  down('#text1');
  select('#text1', '#text2');
  fire('contextmenu');
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(false);
  select('#text1');
  fire('contextmenu');
  expect(bridge.setPdfSelection).toHaveBeenLastCalledWith(true);
});

it('tắt cờ khi trang web bị tải lại', () => {
  watch('#page1');
  down('#text1');
  window.dispatchEvent(new Event('pagehide'));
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
