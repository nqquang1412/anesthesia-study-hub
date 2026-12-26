import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { handleBack } from '../../../app/backStack';
import { invalidateStoreGeneration } from '../../../lib/storeGeneration';
import { ashApi, type PdfPageMetrics, type PdfSearchBatchResult } from '../../../lib/tauriApi';
import { QuickSourcePane } from './QuickSourcePane';
import type { QuickMatch, QuickPreview, QuickSource } from './model';

vi.mock('@tauri-apps/api/core', async importOriginal => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(), invoke: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rects = [
  { x: 0.78, y: 0.5, w: 0.16, h: 0.02 },
  { x: 0.78, y: 0.54, w: 0.12, h: 0.02 },
];

function source(handleId = 'handle-a', pageIndex = 2, bookId = 'a') {
  const preview: QuickPreview = {
    handleId, bookId, fileSha256: 'a'.repeat(64), pageCount: 5,
    firstPageWidthPt: 400, firstPageHeightPt: 600, storeGeneration: 3,
  };
  const match: Extract<QuickMatch, { status: 'verified' }> = {
    status: 'verified', editionId: 'vi', title: 'Tài liệu hình học', language: 'vi', edition: 'I',
    bookId, pageCount: 5, fileSha256: preview.fileSha256,
    pages: [{ pdfPage: pageIndex + 1, pageIndex, printedLabel: 'iv', translationNote: null, rects }],
  };
  return { status: 'editions' as const, storeGeneration: 3, preview, results: [match] };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

let host: HTMLElement;
let root: Root;
let trigger: HTMLButtonElement;
let seq: number;
const close = vi.fn();
const ipc = vi.mocked(invoke);
const query = <T extends HTMLElement = HTMLElement>(css: string) => host.querySelector<T>(css)!;
const marks = () => Array.from(host.querySelectorAll<HTMLElement>('[data-source-rect]'));
const click = (label: string) => act(async () => query(`[aria-label="${label}"]`).click());
const show = (anchorId = 'a', fullScreen = false, jumpSeq = ++seq) => act(async () => {
  root.render(<QuickSourcePane selection={{
    itemId: 'item', revisionId: 'rev', anchorId, rowId: anchorId, jumpSeq,
    label: 'Hình học · Dòng 3', triggerId: trigger.id,
  }} fullScreen={fullScreen} onClose={close} />);
});
const hide = () => act(async () => root.render(null));
const closed = () => ipc.mock.calls.filter(([cmd]) => cmd === 'library_close_book').map(([, args]) => args);
const key = (target: Element, args: KeyboardEventInit) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...args });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  ipc.mockReset().mockResolvedValue(undefined);
  host = document.createElement('div');
  trigger = document.createElement('button');
  trigger.id = 'row-3';
  document.body.append(trigger, host);
  trigger.focus();
  root = createRoot(host);
  seq = 0;
  close.mockImplementation(() => root.render(null));
  vi.spyOn(ashApi, 'libraryGetPageMetricsWindow').mockResolvedValue([]);
  vi.spyOn(ashApi, 'libraryCancelBookSearch').mockResolvedValue(2);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  trigger.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('đợi 140 ms mới báo, đóng trước khi xong vẫn nhả đúng handle', async () => {
  const late = deferred<QuickSource>();
  ipc.mockReturnValueOnce(late.promise);
  await show();
  await act(async () => vi.advanceTimersByTime(139));
  expect(host.textContent).not.toContain('Đang kiểm tra sách');
  await act(async () => vi.advanceTimersByTime(1));
  expect(query('[role=status]').textContent).toContain('Đang kiểm tra sách');
  await hide();
  await act(async () => late.resolve(source()));
  expect(closed()).toEqual([{ bookId: 'handle-a' }]);
  expect(ashApi.libraryGetPageMetricsWindow).not.toHaveBeenCalled();
});

it('A → B → A bỏ qua cả tài liệu lẫn lỗi cũ, đóng đúng phiên khi đổi kho', async () => {
  const a = deferred<QuickSource>();
  const b = deferred<QuickSource>();
  ipc.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise).mockResolvedValueOnce(source('new'));
  await show('a');
  await show('b');
  await show('a');
  await act(async () => { a.resolve(source('old')); b.reject(new Error('old')); });
  await act(async () => vi.advanceTimersByTime(500));
  expect(host.textContent).not.toContain('Đang kiểm tra sách');
  expect(marks()).toHaveLength(2);
  expect(query('[aria-label^="Lớp chữ chọn"]:not([hidden])')).toBeNull();
  expect(closed()).toEqual([{ bookId: 'old' }]);
  await act(async () => { invalidateStoreGeneration(); });
  expect(marks()).toHaveLength(0);
  await hide();
  expect(closed()).toEqual([{ bookId: 'old' }, { bookId: 'new' }]);
});

it.each([1, 1.25, 1.5])('căn cả hai trục ở DPI ×%s, đổi khổ muộn, chọn lại cùng trang và giữ zoom', async dpi => {
  const metrics = deferred<PdfPageMetrics[]>();
  vi.mocked(ashApi.libraryGetPageMetricsWindow).mockReturnValueOnce(metrics.promise);
  const original = window.devicePixelRatio;
  Object.defineProperty(window, 'devicePixelRatio', { value: dpi, configurable: true });
  ipc.mockResolvedValueOnce(source());
  await show();
  const view = query('.ash-paper-surface');
  const surface = () => query('[data-page-canvas="2"]');
  Object.defineProperties(view, {
    clientWidth: { value: 300 }, clientHeight: { value: 240 },
    scrollWidth: { get: () => parseInt(surface()?.style.width || '300') },
  });
  await click('Phóng to trang');
  const zoom = query('.pdf-reader').dataset.scalePermille;
  const firstTop = view.scrollTop;
  await act(async () => metrics.resolve([
    { pageIndex: 0, widthPt: 600, heightPt: 400, label: null },
    { pageIndex: 2, widthPt: 600, heightPt: 400, label: null },
  ]));
  expect(view.scrollTop).toBeLessThan(firstTop);
  expect(view.scrollLeft).toBeGreaterThan(0);
  expect(view.scrollLeft + 300).toBeGreaterThanOrEqual(view.scrollWidth * 0.94);
  expect(marks().map(el => [el.style.left, el.style.top, el.style.width, el.style.height]))
    .toEqual([['78%', '50%', '16%', '2%'], ['78%', '54%', '12%', '2%']]);
  await click('Trang sau');
  expect(marks()).toHaveLength(0);
  await click('Trang trước');
  expect(marks()).toHaveLength(0);
  const { results, storeGeneration } = source();
  ipc.mockResolvedValueOnce({ results, storeGeneration });
  await show();
  expect(surface().querySelectorAll('[data-source-rect]')).toHaveLength(2);
  expect(query('.pdf-reader').dataset.scalePermille).toBe(zoom);
  expect(ipc).toHaveBeenCalledWith('quick_source', expect.objectContaining({
    preview: expect.objectContaining({ currentBookId: 'a', currentHandleId: 'handle-a', currentGeneration: 3 }),
  }));
  await act(async () => {
    view.scrollLeft = 0;
    view.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(450);
  });
  await click('Phóng to trang');
  expect(view.scrollLeft).toBe(0);
  await hide();
  expect(ipc.mock.calls.map(([cmd]) => cmd)).toEqual(['quick_source', 'quick_source', 'library_close_book']);
  Object.defineProperty(window, 'devicePixelRatio', { value: original, configurable: true });
});

it('sau Tìm → Escape, đổi độ rộng vẫn neo đúng trang nguồn và vị trí đang đọc', async () => {
  ipc.mockResolvedValueOnce(source());
  await show();
  const view = query('.ash-paper-surface');
  let width = 800;
  Object.defineProperties(view, {
    clientWidth: { get: () => width },
    clientHeight: { value: 240 },
  });
  const resize = () => act(async () => { window.dispatchEvent(new Event('resize')); });
  await resize();
  expect(marks()).toHaveLength(2);
  const page = () => query('[data-page-canvas="2"]');
  const height = () => parseFloat(page().style.height);
  const initialHeight = height();
  const initialTop = view.scrollTop;
  view.focus();
  await act(async () => { key(view, { key: 'f', ctrlKey: true }); });
  const input = query('[data-testid=pdf-search-input]');
  expect(input).toBeTruthy();
  await act(async () => { key(input, { key: 'Escape' }); });
  expect(query('[data-testid=pdf-search-input]')).toBeNull();
  expect(marks()).toHaveLength(0);

  width = 400;
  await resize();
  expect(height()).toBeLessThan(initialHeight);
  expect(view.scrollTop).toBeLessThan(initialTop);
  await act(async () => {
    view.scrollTop += 1;
    view.dispatchEvent(new Event('scroll'));
  });
  expect(query<HTMLInputElement>('[aria-label="Số trang PDF"]').value).toBe('3');
  width = 800;
  await resize();
  expect(Math.abs(view.scrollTop - initialTop)).toBeLessThan(5);
});

it('tìm rồi đổi trang nguồn khi số đo và kết quả cũ chưa về', async () => {
  const metrics = deferred<PdfPageMetrics[]>();
  vi.mocked(ashApi.libraryGetPageMetricsWindow).mockReturnValueOnce(metrics.promise);
  const search = deferred<PdfSearchBatchResult>();
  vi.spyOn(ashApi, 'libraryBeginBookSearch').mockResolvedValue(1);
  vi.spyOn(ashApi, 'librarySearchBookBatch').mockReturnValue(search.promise);
  ipc.mockResolvedValueOnce(source());
  await show();
  const view = query('.ash-paper-surface');
  view.focus();
  await act(async () => { expect(key(view, { key: 'f', ctrlKey: true })).toBe(true); });
  expect(marks()).toHaveLength(0);
  const input = query<HTMLInputElement>('[data-testid=pdf-search-input]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'hình');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(ashApi.librarySearchBookBatch).toHaveBeenCalled();
  const { results, storeGeneration } = source('unused', 4);
  ipc.mockResolvedValueOnce({ results, storeGeneration });
  await show('b');
  expect(ashApi.libraryCancelBookSearch).toHaveBeenCalled();
  await act(async () => {
    metrics.resolve([{ pageIndex: 4, widthPt: 650, heightPt: 300, label: null }]);
    search.resolve({
      query: 'hình', scannedPages: 5, nextPageIndex: null, done: true, cancelled: false,
      hits: [{ pageIndex: 0, pageLabel: null, snippet: 'qa', rects }],
    });
  });
  expect(query('[data-testid=pdf-search-input]')).toBeNull();
  expect(query('[data-page-canvas="4"]').querySelectorAll('[data-source-rect]')).toHaveLength(2);
  expect(query<HTMLButtonElement>('[aria-label="Trang sau"]').disabled).toBe(true);
});

it('không bắt Ctrl+F ngoài khung, khi gõ, đang ghép chữ hay lặp phím', async () => {
  ipc.mockResolvedValueOnce(source());
  await show();
  const search = { key: 'f', ctrlKey: true };
  expect(document.activeElement).toBe(trigger);
  expect(key(trigger, search)).toBe(false);
  const view = query('.ash-paper-surface');
  view.focus();
  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }]) {
    expect(key(view, { ...search, ...extra })).toBe(false);
  }
  const page = query('input');
  expect(key(page, search)).toBe(false);
  page.focus();
  expect(key(view, search)).toBe(false);
  expect(query('[data-testid=pdf-search-input]')).toBeNull();
});

it('toàn màn hình giữ reader, Back đóng tìm trước, Quay lại trả tiêu điểm đúng dòng', async () => {
  ipc.mockResolvedValueOnce(source());
  await show('a', false, 1);
  const view = query('.ash-paper-surface');
  await show('a', true, 1);
  expect(query('.ash-paper-surface')).toBe(view);
  expect(document.activeElement?.textContent).toBe('Quay lại');
  expect(host.textContent).toContain('Phục vụ học tập, không thay thế phác đồ lâm sàng');
  view.focus();
  await act(async () => { key(view, { key: 'f', ctrlKey: true }); });
  await act(async () => { handleBack(); });
  expect(close).not.toHaveBeenCalled();
  expect(query('[data-testid=pdf-search-input]')).toBeNull();
  await act(async () => query('[data-initial-focus]').click());
  expect(document.activeElement).toBe(trigger);
  expect(closed()).toHaveLength(1);
});

it.each([
  ['notInLibrary', 'Chưa có bản này'],
  ['missingFile', 'Chưa có bản này'],
  ['differentEdition', 'Khác bản PDF'],
  ['digestMismatch', 'Khác bản PDF'],
  ['citationOnly', 'Chưa có mốc trang'],
])('không mở đoán hoặc để lại khung trước nếu %s', async (status, message) => {
  ipc.mockResolvedValueOnce(source());
  await show();
  ipc.mockResolvedValueOnce({ results: status === 'citationOnly' ? [] : [{ status }], storeGeneration: 3 });
  await show('b');
  expect(host.textContent).toContain(message);
  expect(query('.pdf-reader')).toBeNull();
  expect(closed()).toHaveLength(1);
});

it.each(['storeGeneration', 'bookId', 'fileSha256', 'pageCount', 'pageIndex'] as const)(
  'không vẽ trang nếu %s sai', async field => {
    const value = source();
    if (field === 'pageIndex') value.results[0].pages[0].pageIndex = 5;
    else Object.assign(value.preview, { [field]: 'sai' });
    ipc.mockResolvedValueOnce(value);
    await show();
    expect(query('.pdf-reader')).toBeNull();
    expect(closed()).toHaveLength(1);
  },
);

it('nhiều trang phải chọn, khung không hợp lệ chỉ mở trang và báo thiếu vùng tô', async () => {
  const value = source();
  const row = value.results[0];
  row.pages.push({ ...row.pages[0], pageIndex: 4, pdfPage: 5, rects: [{ x: 1, y: 0, w: 1, h: 1 }] });
  ipc.mockResolvedValueOnce({ results: [row], storeGeneration: 3 }).mockResolvedValueOnce(value);
  await show();
  expect(query('.pdf-reader')).toBeNull();
  await act(async () => query('.quick-options button:last-child').click());
  expect(query<HTMLInputElement>('[aria-label="Số trang PDF"]').value).toBe('5');
  expect(marks()).toHaveLength(0);
  expect(host.textContent).toContain('Chưa có vùng tô');
});

it('nguồn chỉ có trang không truyền khung rỗng làm Thư viện báo lỗi tìm cụm từ', async () => {
  const value = source();
  value.results[0].pages[0].rects = [];
  ipc.mockResolvedValueOnce(value);
  const open = vi.fn();
  await act(async () => root.render(<QuickSourcePane selection={{
    itemId: 'a', revisionId: 'r', rowId: '1', anchorId: 'a', jumpSeq: 1, label: 'Dòng 1', triggerId: trigger.id,
  }} fullScreen={false} onClose={close} onLibrary={open} />));
  expect(host.textContent).toContain('Chưa có vùng tô');
  await act(async () => query('.quick-actions button').click());
  expect(open).toHaveBeenCalledWith({ bookId: 'a', pageIndex: 2, highlightId: null, matchRects: undefined });
});

it('Quay lại lùi một lớp, không mang khung cũ sang Thư viện sau khi tìm hoặc chuyển trang', async () => {
  const open = vi.fn();
  ipc.mockResolvedValueOnce(source());
  await act(async () => root.render(<QuickSourcePane selection={{
    itemId: 'a', revisionId: 'r', rowId: '1', anchorId: 'a', jumpSeq: 1, label: 'Dòng 1', triggerId: trigger.id,
  }} fullScreen={false} onClose={close} onLibrary={open} />));
  const library = () => act(async () => query('.quick-actions button').click());
  await click('Đọc toàn màn hình');
  const view = query('.ash-paper-surface');
  view.focus();
  await act(async () => { key(view, { key: 'f', ctrlKey: true }); });
  await act(async () => query('[data-initial-focus]').click());
  expect(query('.is-full')).toBeTruthy();
  expect(query('[data-testid=pdf-search-input]')).toBeNull();
  await act(async () => query('[data-initial-focus]').click());
  expect(query('.is-docked')).toBeTruthy();
  expect(close).not.toHaveBeenCalled();
  await library();
  expect(open).toHaveBeenLastCalledWith({ bookId: 'a', pageIndex: 2, highlightId: null, matchRects: undefined });
  await click('Trang sau');
  await library();
  expect(open).toHaveBeenLastCalledWith({ bookId: 'a', pageIndex: 3, highlightId: null, matchRects: undefined });
});
