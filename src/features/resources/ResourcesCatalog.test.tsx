import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { Resources } from './Resources';
import { create, type Catalog, type Detail } from './model';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

type Search = { osce: boolean; query: string; filter: string; offset: number };
let root: Root, host: HTMLDivElement;
let list: (params: Search) => Catalog | Promise<Catalog>;
let read: (id: string) => Detail | Promise<Detail>;

function catalog(...ids: string[]): Catalog {
  return {
    items: ids.map((itemId) => ({
      itemId, title: 'Mục ' + itemId, source: 'QA', version: '1', kind: 'osce',
      builtin: false, saved: false, conflict: false, due: null, last: null,
    })),
    total: ids.length, drafts: [], pending: 0, packErrors: [],
  };
}

function detail(itemId: string, bodyRev = 'b1', noteRev = 'n1'): Detail {
  const payload = create('osce').payload;
  payload.title = 'Mục ' + itemId;
  return {
    itemId, due: null, history: [],
    heads: [{ revisionId: bodyRev, deleted: false, updated: 1, payload }],
    notes: [{
      revisionId: noteRev, deleted: false, updated: 1,
      payload: { text: 'Gốc ' + itemId + ' ' + noteRev, saved: false },
    }],
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  list = () => catalog('A', 'B');
  read = (id) => detail(id);
  vi.mocked(invoke).mockReset().mockImplementation(async (op, args) => {
    if (op === 'quick_list') return { items: [], skipped: 0 };
    const { request } = args as { request: Search & { itemId: string } };
    if (op === 'resource_list') return list(request);
    if (op === 'resource_get') return read(request.itemId);
    throw new Error('IPC ngoài dự kiến: ' + op);
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const entries = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.rs-entry'));
const input = () => host.querySelector<HTMLInputElement>('input[type=search]')!;
const note = () => host.querySelector<HTMLTextAreaElement>('[aria-label="Ghi chú cá nhân"]');
const checked = () => host.querySelector<HTMLInputElement>('.rs-check input')!;
const button = (label: string) =>
  Array.from(host.querySelectorAll('button')).find((el) => el.textContent === label)!;
const flushList = () => act(async () => { await vi.advanceTimersByTimeAsync(100); });
const click = (el: HTMLElement) => act(async () => { el.click(); });

function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  act(() => {
    el.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
function filter(value: string) {
  const el = host.querySelector('select')!;
  act(() => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function mount(initial?: string) {
  await act(async () => {
    root.render(<Resources initial={initial} openBook={vi.fn()} exit={vi.fn()} />);
  });
  await flushList();
}

it('ô tìm có tên theo danh mục dù ô vẫn trống', async () => {
  await mount();
  expect(input().getAttribute('aria-label')).toBe('Tìm trong Lưu đồ OSCE');
  await click(button('Sổ tay'));
  await flushList();
  expect(input().getAttribute('aria-label')).toBe('Tìm trong Sổ tay');
  expect(input().closest('[tabindex="0"][aria-label], [tabindex="0"][aria-labelledby]')).toBeNull();
});

it('StrictMode chỉ đọc trạm một lần và chỉ mở lại sau Back khi có seq mới', async () => {
  const render = (seq: number) => act(async () => {
    root.render(<StrictMode>
      <Resources initial={{ id: 'A', seq }} openBook={vi.fn()} exit={vi.fn()} />
    </StrictMode>);
  });
  const reads = () => vi.mocked(invoke).mock.calls.filter(([op]) => op === 'resource_get').length;
  await render(1);
  await flushList();
  expect(reads()).toBe(1);
  expect(note()?.value).toBe('Gốc A n1');
  await act(async () => {
    expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
  });
  expect(note()).toBeNull();
  const before = reads();
  await render(1);
  await flushList();
  expect(reads()).toBe(before);
  expect(note()).toBeNull();
  await render(2);
  expect(reads()).toBe(before + 1);
  expect(note()?.value).toBe('Gốc A n1');
});

it('Back đóng nguồn trước, giữ nháp ghi chú khi hủy và chỉ rời chi tiết sau xác nhận', async () => {
  await mount();
  const back = () => act(async () => {
    expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
  });
  await click(entries()[0]);
  type(note()!, 'Nháp QA');
  const trigger = button('Xem nguồn');
  trigger.focus();
  await click(trigger);
  await back();
  expect(host.querySelector('.rs-sources')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(note()?.value).toBe('Nháp QA');
  await back();
  expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
  await back();
  expect(note()?.value).toBe('Nháp QA');
  await back();
  await click(document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!);
  expect(note()).toBeNull();
  await click(entries()[0]);
  expect(note()?.value).toBe('Gốc A n1');
});

it('ẩn hàng cũ ngay khi gõ và bỏ danh sách về trễ, kể cả trước khi hết debounce', async () => {
  const first = deferred<Catalog>();
  list = ({ query }) => query === 'cũ' ? first.promise : catalog(query || 'A');
  await mount();
  expect(entries()).toHaveLength(1);
  type(input(), 'cũ');
  expect(entries()).toHaveLength(0);
  expect(host.querySelector('.rs-menu [role=status]')).not.toBeNull();
  await flushList();
  type(input(), 'mới');
  await flushList();
  await act(async () => first.resolve(catalog('cũ')));
  expect(entries()).toHaveLength(1);
  expect(entries()[0].textContent).toContain('Mục mới');
  expect(document.activeElement).toBe(input());
});

it('không mở chi tiết cũ khi đổi bộ lọc hoặc chọn mục khác', async () => {
  const first = deferred<Detail>();
  read = (id) => id === 'A' ? first.promise : detail(id);
  list = ({ filter }) => filter ? catalog('B') : catalog('A', 'B');
  await mount();
  await click(entries()[0]);
  filter('personal');
  expect(entries()).toHaveLength(0);
  await act(async () => first.resolve(detail('A')));
  expect(note()).toBeNull();
  await flushList();
  expect(entries()[0].textContent).toContain('Mục B');
  expect(note()).toBeNull();
});

it('chỉ mở mục được chọn cuối cùng khi hai yêu cầu chi tiết về ngược thứ tự', async () => {
  const first = deferred<Detail>();
  read = (id) => id === 'A' ? first.promise : detail(id);
  await mount();
  await click(entries()[0]);
  await click(entries()[1]);
  await act(async () => first.resolve(detail('A')));
  expect(note()?.value).toBe('Gốc B n1');
});

it('giữ ghi chú nếu còn khớp; xóa bộ lọc không tự mở lại, lưu hay giành tiêu điểm', async () => {
  list = ({ query }) => query === 'B' ? catalog('B') : catalog('A', 'B');
  await mount();
  await click(entries()[0]);
  const original = note()!;
  type(original, 'Nháp riêng A');
  await click(checked());
  type(input(), 'A');
  await flushList();
  expect(note()).toBe(original);
  expect(note()?.value).toBe('Nháp riêng A');
  expect(checked().checked).toBe(true);
  type(input(), 'B');
  await flushList();
  expect(note()).toBeNull();
  await click(button('Xóa bộ lọc'));
  expect(document.activeElement).toBe(input());
  expect(input().value).toBe('');
  const next = host.querySelector('select')!;
  next.focus();
  await flushList();
  expect(document.activeElement).toBe(next);
  expect(note()).toBeNull();
  await click(entries()[1]);
  expect(note()?.value).toBe('Gốc B n1');
  expect(checked().checked).toBe(false);
  await click(entries()[0]);
  expect(note()?.value).toBe('Nháp riêng A');
  expect(checked().checked).toBe(true);
  expect(vi.mocked(invoke).mock.calls.map(([op]) => op).filter(
    (op) => op !== 'resource_list' && op !== 'resource_get',
  )).toEqual(['quick_list']);
});

it.each([['b2', 'n1'], ['b1', 'n2']])(
  'không gắn nháp cũ vào phiên bản nội dung %s / ghi chú %s',
  async (bodyRev, noteRev) => {
    await mount();
    await click(entries()[0]);
    type(note()!, 'Nháp ở b1 / n1');
    await click(entries()[1]);
    read = (id) => detail(id, bodyRev, noteRev);
    await click(entries()[0]);
    expect(note()?.value).toBe('Gốc A ' + noteRev);
    expect(vi.mocked(invoke).mock.calls.some(([op]) => op === 'resource_note')).toBe(false);
  },
);

it('thử lại đúng bộ lọc sau lỗi, không phục hồi danh sách hay chi tiết cũ', async () => {
  await mount();
  await click(entries()[0]);
  list = () => Promise.reject(new Error('QA'));
  filter('saved');
  await flushList();
  expect(entries()).toHaveLength(0);
  expect(note()).toBeNull();
  expect(host.querySelector('.rs-menu [role=alert]')).not.toBeNull();
  list = ({ filter }) => filter === 'saved' ? catalog('B') : catalog('A');
  await click(button('Thử lại'));
  await flushList();
  expect(entries()).toHaveLength(1);
  expect(entries()[0].textContent).toContain('Mục B');
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(note()).toBeNull();
});

it('chi tiết trả về trễ không thay thế trình soạn trạm mới', async () => {
  const first = deferred<Detail>();
  read = () => first.promise;
  await mount();
  await click(entries()[0]);
  await click(button('Tạo trạm'));
  expect(host.querySelector('.rs-editor')).not.toBeNull();
  await act(async () => first.resolve(detail('A')));
  expect(host.querySelector('.rs-editor')).not.toBeNull();
  expect(note()).toBeNull();
});

it('giữ trạm được mở trực tiếp khi trạm không ở trang danh mục đầu tiên', async () => {
  await mount('khác');
  expect(note()?.value).toBe('Gốc khác n1');
});

it('không để bản nháp soạn trạm trả về trễ tự chen vào bộ lọc mới', async () => {
  const pending = deferred<ReturnType<typeof create>>();
  list = ({ query }) => query ? catalog('B') : {
    ...catalog('A'), drafts: [{ itemId: 'D', title: 'Nháp D' }],
  };
  await mount();
  vi.mocked(invoke).mockReturnValueOnce(pending.promise);
  await click(button('Nháp D'));
  type(input(), 'B');
  await flushList();
  await act(async () => pending.resolve(create('osce')));
  expect(host.querySelector('.rs-editor')).toBeNull();
  expect(entries()[0].textContent).toContain('Mục B');
});

it('chỉ lưu ghi chú khi bấm lưu, dùng đúng phiên bản và không mở lại mục sau khi lọc', async () => {
  const saved = deferred<void>();
  list = ({ query }) => query ? catalog('B') : catalog('A');
  await mount();
  await click(entries()[0]);
  type(note()!, 'Nội dung mới');
  vi.mocked(invoke).mockReturnValueOnce(saved.promise);
  await click(button('Lưu ghi chú'));
  expect(invoke).toHaveBeenCalledWith('resource_note', {
    request: expect.objectContaining({
      itemId: 'A', baseRevisionId: 'n1', payload: { text: 'Nội dung mới', saved: false },
    }),
  });
  type(input(), 'B');
  await flushList();
  await act(async () => saved.resolve());
  expect(note()).toBeNull();
  expect(document.activeElement).toBe(input());
  expect(vi.mocked(invoke).mock.calls.filter(([op]) => op === 'resource_note')).toHaveLength(1);
});

it('khóa sửa ghi chú đến khi lấy được phiên bản mới sau lần lưu thủ công', async () => {
  const saved = deferred<void>();
  const refreshed = deferred<Detail>();
  await mount();
  await click(entries()[0]);
  type(note()!, 'Nháp cần lưu');
  await click(checked());
  vi.mocked(invoke).mockReturnValueOnce(saved.promise);
  read = () => refreshed.promise;
  await click(button('Lưu ghi chú'));
  expect(note()?.disabled).toBe(true);
  expect(checked().disabled).toBe(true);
  await act(async () => saved.resolve());
  expect(note()?.disabled).toBe(true);
  expect(checked().disabled).toBe(true);
  const updated = detail('A', 'b1', 'n2');
  updated.notes[0].payload = { text: 'Nháp cần lưu', saved: true };
  await act(async () => refreshed.resolve(updated));
  expect(note()?.value).toBe('Nháp cần lưu');
  expect(note()?.disabled).toBe(false);
  expect(checked().checked).toBe(true);
  expect(checked().disabled).toBe(false);
  expect(host.textContent).not.toContain('Ghi chú chưa lưu');
});

it('lọc vẫn khớp trong lúc tải lại ghi chú: lần lưu sau phải dựa trên phiên bản mới', async () => {
  await mount();
  await click(entries()[0]);
  type(note()!, 'Lần thứ nhất');
  const fresh = deferred<Detail>();
  read = () => fresh.promise;
  vi.mocked(invoke).mockResolvedValueOnce({ itemId: 'A', revisionId: 'n2' });
  await click(button('Lưu ghi chú'));
  expect(note()?.disabled).toBe(true);
  type(input(), 'A');
  await flushList();
  const updated = detail('A', 'b1', 'n2');
  updated.notes[0].payload.text = 'Lần thứ nhất';
  await act(async () => fresh.resolve(updated));
  expect(host.textContent).not.toContain('Ghi chú chưa lưu');
  expect(document.activeElement).toBe(input());
  expect(note()?.disabled).toBe(false);
  type(note()!, 'Lần thứ hai');
  read = () => detail('A', 'b1', 'n3');
  vi.mocked(invoke).mockResolvedValueOnce({ itemId: 'A', revisionId: 'n3' });
  await click(button('Lưu ghi chú'));
  const writes = vi.mocked(invoke).mock.calls.filter(([op]) => op === 'resource_note');
  expect(writes).toHaveLength(2);
  expect(writes[1][1]).toMatchObject({
    request: { itemId: 'A', baseRevisionId: 'n2', payload: { text: 'Lần thứ hai' } },
  });
});

it.each(['lỗi', 'bản cũ'])(
  'lưu thành công nhưng tải lại gặp %s: khóa ghi trên bản cũ, thử lại chỉ đọc',
  async (mode) => {
    await mount();
    await click(entries()[0]);
    type(note()!, 'Ghi chú đã lưu');
    vi.mocked(invoke).mockResolvedValueOnce({ itemId: 'A', revisionId: 'n2' });
    read = () => mode === 'lỗi' ? Promise.reject('stale_revision') : detail('A');
    await click(button('Lưu ghi chú'));
    expect(note()?.disabled).toBe(true);
    expect(checked().disabled).toBe(true);
    expect(button('Lưu ghi chú').disabled).toBe(true);
    expect(host.querySelector('fieldset [role=alert]')?.textContent).toContain('Đã lưu');
    await click(button('Lưu ghi chú'));
    read = () => detail('A', 'b1', 'n2');
    await click(button('Tải lại ghi chú'));
    expect(note()?.value).toBe('Gốc A n2');
    expect(note()?.disabled).toBe(false);
    expect(host.querySelector('fieldset [role=alert]')).toBeNull();
    expect(vi.mocked(invoke).mock.calls.filter(([op]) => op === 'resource_note')).toHaveLength(1);
  },
);

it('tải lại sau khi lưu không ghi đè lần mở mới của cùng mục', async () => {
  await mount();
  await click(entries()[0]);
  type(note()!, 'Ghi chú cũ');
  const sent = deferred<Detail>();
  read = () => sent.promise;
  vi.mocked(invoke).mockResolvedValueOnce({ itemId: 'A', revisionId: 'n2' });
  await click(button('Lưu ghi chú'));
  read = (id) => detail(id, 'b1', 'n3');
  await click(entries()[1]);
  await click(entries()[0]);
  expect(note()?.value).toBe('Gốc A n3');
  await act(async () => sent.resolve(detail('A', 'b1', 'n2')));
  expect(note()?.value).toBe('Gốc A n3');
});

it.each(['same-row', 'via-B'])(
  'giữ đúng n2 khi mở lại A trong lúc đang ghi (%s)',
  async (route) => {
    await mount();
    await click(entries()[0]);
    type(note()!, 'Ghi lần 1');
    const save = deferred<{ itemId: string; revisionId: string }>();
    vi.mocked(invoke).mockReturnValueOnce(save.promise);
    await click(button('Lưu ghi chú'));
    expect(note()?.disabled).toBe(true);
    if (route === 'via-B') await click(entries()[1]);
    await click(entries()[0]);
    expect(note()?.value).toBe('Ghi lần 1');
    const lockedDuring = note()?.disabled;
    const saved = detail('A', 'b1', 'n2');
    saved.notes[0].payload.text = 'Ghi lần 1';
    read = () => saved;
    await act(async () => save.resolve({ itemId: 'A', revisionId: 'n2' }));
    expect(note()?.disabled).toBe(false);
    const dirty = host.textContent?.includes('Ghi chú chưa lưu');
    type(note()!, 'Ghi lần 2');
    vi.mocked(invoke).mockResolvedValueOnce({ itemId: 'A', revisionId: 'n3' });
    read = () => detail('A', 'b1', 'n3');
    await click(button('Lưu ghi chú'));
    const writes = vi.mocked(invoke).mock.calls.filter(([op]) => op === 'resource_note');
    const bases = writes.map(([, args]) => (args as { request: { baseRevisionId: string } }).request.baseRevisionId);
    expect({lockedDuring, dirty, bases}).toEqual({lockedDuring: true, dirty: false, bases: ['n1','n2']});
  },
);

it.each(['before-save', 'during-save'])(
  'lọc kết quả n1 đến trễ sau khi đã lưu n2, không quay về bản cũ (%s)',
  async (when) => {
    await mount();
    await click(entries()[0]);
    type(note()!, 'Lần 1');
    const late = deferred<Detail>();
    const saving = deferred<void>();
    read = () => late.promise;
    if (when === 'before-save') await click(entries()[0]);
    vi.mocked(invoke).mockReturnValueOnce(saving.promise);
    await click(button('Lưu ghi chú'));
    if (when === 'during-save') await click(entries()[0]);
    read = () => detail('A', 'b1', 'n2');
    await act(async () => saving.resolve());
    expect(note()?.value).toBe('Gốc A n2');
    await act(async () => late.resolve(detail('A')));
    expect(note()?.value).toBe('Gốc A n2');
  },
);

it('đóng Danh mục rồi mở lại khi đang lưu: ghi lỗi vẫn giữ nháp và cho thử lại', async () => {
  await mount();
  await click(entries()[0]);
  type(note()!, 'Nháp của A');
  let reject!: (e: string) => void;
  vi.mocked(invoke).mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  await click(button('Lưu ghi chú'));
  await click(button('Danh mục'));
  await click(entries()[0]);
  expect(note()?.disabled).toBe(true);
  await act(async () => reject('stale_revision'));
  expect(note()?.disabled).toBe(false);
  expect(note()?.value).toBe('Nháp của A');
  expect(host.querySelector('fieldset [role=alert]')).not.toBeNull();
  expect(vi.mocked(invoke).mock.calls.filter(([op]) => op === 'resource_note')).toHaveLength(1);
});

it('lưu A không hủy yêu cầu mở B, không để nháp A ghi đè B', async () => {
  await mount();
  await click(entries()[0]);
  type(note()!, 'Nháp của A');
  const saving = deferred<void>();
  vi.mocked(invoke).mockReturnValueOnce(saving.promise);
  await click(button('Lưu ghi chú'));
  const b = deferred<Detail>();
  read = (id) => id === 'B' ? b.promise : detail('A', 'b1', 'n2');
  await click(entries()[1]);
  await act(async () => saving.resolve());
  await act(async () => b.resolve(detail('B')));
  expect(note()?.value).toBe('Gốc B n1');
  expect(note()?.disabled).toBe(false);
});

it('rời màn hình trong khi đang lưu không đọc thêm và không để lại nháp cho phiên sau', async () => {
  await mount();
  await click(entries()[0]);
  type(note()!, 'Riêng phiên trước');
  const saving = deferred<void>();
  vi.mocked(invoke).mockReturnValueOnce(saving.promise);
  await click(button('Lưu ghi chú'));
  await act(async () => root.render(null));
  const calls = vi.mocked(invoke).mock.calls.length;
  await act(async () => saving.resolve());
  expect(invoke).toHaveBeenCalledTimes(calls);
  await mount();
  await click(entries()[0]);
  expect(note()?.value).toBe('Gốc A n1');
  expect(note()?.disabled).toBe(false);
});

it.each(['B', 'Danh mục', 'hủy', 'đổi thẻ', 'lọc'])(
  'n1 đến sau n2: chỉ mở lại A khi yêu cầu vẫn còn hiệu lực (%s)',
  async (route) => {
    await mount();
    await click(entries()[0]);
    type(note()!, 'Bản mới của A');
    const saving = deferred<void>();
    vi.mocked(invoke).mockReturnValueOnce(saving.promise);
    await click(button('Lưu ghi chú'));
    if (route === 'Danh mục') await click(button('Danh mục'));
    else await click(entries()[1]);
    const delayed = deferred<Detail>();
    read = () => delayed.promise;
    await click(entries()[0]);
    read = () => detail('A', 'b1', 'n2');
    await act(async () => saving.resolve());
    if (route === 'hủy') await click(button('Danh mục'));
    if (route === 'đổi thẻ') await click(button('Sổ tay'));
    if (route === 'lọc') type(input(), 'B');
    await act(async () => delayed.resolve(detail('A')));
    if (route === 'hủy' || route === 'đổi thẻ') expect(note()).toBeNull();
    else expect(note()?.value).toBe(route === 'lọc' ? 'Gốc B n1' : 'Gốc A n2');
  },
);

it('n1 trả về sau hai lần ghi không lùi n3 hoặc xóa nháp vừa gõ', async () => {
  await mount();
  await click(entries()[0]);
  const delayed = deferred<Detail>();
  read = () => delayed.promise;
  await click(entries()[0]);
  for (const revision of ['n2', 'n3']) {
    type(note()!, 'Lần ghi ' + revision);
    read = () => detail('A', 'b1', revision);
    vi.mocked(invoke).mockResolvedValueOnce({ itemId: 'A', revisionId: revision });
    await click(button('Lưu ghi chú'));
    expect(note()?.value).toBe('Gốc A ' + revision);
  }
  type(note()!, 'Nháp trên n3');
  await act(async () => delayed.resolve(detail('A')));
  expect(note()?.value).toBe('Nháp trên n3');
});

it('tự chọn mục đầu ở màn ngang >= 848px với silentFocus, gọn 2 dòng và gập ghi chú khi rỗng', async () => {
  const layoutWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return (this as HTMLElement).classList?.contains('rs-layout') ? 1000 : 0;
    },
  });
  try {
    read = (id) => ({
      ...detail(id),
      notes: [{ revisionId: 'n0', deleted: false, updated: 1, payload: { text: '', saved: false } }],
    });
    await mount();
    expect(entries()[0].textContent).not.toContain('Mã mục');
    expect(entries()[0].textContent).not.toContain('Chưa xếp lịch');
    expect(host.querySelector('.rs-reading h2')?.textContent).toBe('Mục A');
    expect(document.activeElement).not.toBe(host.querySelector('.rs-reading h2'));
    const noteDetails = host.querySelector<HTMLDetailsElement>('.rs-note-details')!;
    expect(noteDetails.open).toBe(false);
    await click(noteDetails.querySelector('summary')!);
    expect(noteDetails.open).toBe(true);
  } finally {
    if (layoutWidthDesc) Object.defineProperty(HTMLElement.prototype, 'clientWidth', layoutWidthDesc);
    else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  }
});
