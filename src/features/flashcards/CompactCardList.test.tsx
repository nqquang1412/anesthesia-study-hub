import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FlashcardDeckRecord, FlashcardRecord } from '../../lib/tauriApi';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let store: FlashcardRecord[] = [];
let decks: FlashcardDeckRecord[] = [];
const api = vi.hoisted(() => ({ remove: vi.fn(), list: vi.fn(), counts: vi.fn(), due: vi.fn() }));
vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    flashcardListDecks: async () => decks.map((d) => ({ ...d, cardCount: store.filter((c) => c.deckId === d.id).length })),
    flashcardListCards: api.list,
    flashcardGetDueQueue: api.due,
    srsGetQueueCounts: api.counts,
    flashcardDeleteCard: api.remove,
    flashcardSetSuspended: async (_: string, isSuspended: boolean) => ({ isSuspended }),
  },
}));

import { FlashcardsView } from './FlashcardsView';

const deck = (id: string): FlashcardDeckRecord => ({
  id, name: `Bộ ${id}`, description: null, colorToken: 'teal', sortOrder: 0, isDefault: id === 'a',
  cardCount: 0, createdMs: 1, updatedMs: 1,
});
const card = (n: number, over: Partial<FlashcardRecord> = {}): FlashcardRecord => ({
  id: `c${n}`, deckId: 'a', deckName: 'Bộ a', cardType: 'basic', front: `Câu ${n}`, back: 'Đáp', clozeTemplate: null,
  extraNote: null, imageRefs: [], sourceKind: 'manual', sourceRef: null, sourceQuestionId: null,
  sourceHighlightId: null, bookId: null, bookTitle: null, pageIndex: null, isSuspended: false,
  dueEpochMs: 1, createdMs: 1, updatedMs: 1, ...over,
} as FlashcardRecord);

const ANDROID = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36';

let box: HTMLDivElement;
let root: Root;
const text = (label: string) => [...box.querySelectorAll('button')].find((b) => b.textContent?.trim() === label);
const click = (el: Element | undefined, init: MouseEventInit = {}) => act(async () => {
  el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
});
// Hộp soạn thẻ đang đóng cũng có nút Hủy.
const cancel = () => [...box.querySelectorAll<HTMLElement>('.fc-compact-bar button')].find((b) => b.textContent === 'Hủy');
const list = () => box.querySelector<HTMLElement>('[role="listbox"]')!;
const rows = () => [...box.querySelectorAll<HTMLElement>('[role="option"]')];
const picked = () => rows().filter((r) => r.getAttribute('aria-selected') === 'true').map((r) => r.dataset.cardId);
const status = () => box.querySelector('.fc-compact-bar [role="status"]')!.textContent;
const key = (k: string, init: KeyboardEventInit = {}, target: HTMLElement = list()) => act(async () => {
  target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
});
const typeSearch = (value: string) => act(async () => {
  const input = box.querySelector<HTMLInputElement>('input[type="search"]')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const openList = async (props: Partial<React.ComponentProps<typeof FlashcardsView>> = {}) => {
  await act(async () => root.render(<FlashcardsView {...props} />));
  await click(box.querySelectorAll('.flashcards-mode-switch button')[1]);
};

beforeEach(() => {
  localStorage.setItem('ash-flashcards-compact', 'true');
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  decks = [deck('a')];
  store = Array.from({ length: 6 }, (_, i) => card(i + 1));
  api.counts.mockReset().mockResolvedValue(null);
  api.due.mockReset().mockResolvedValue([]);
  // Như ash-core: mỗi lượt đọc trả tối đa 500 thẻ.
  api.list.mockReset().mockImplementation(async (deckId: string | null, limit: number, offset: number) =>
    store.filter((c) => !deckId || c.deckId === deckId).slice(offset, offset + Math.min(limit, 500)));
  api.remove.mockReset().mockImplementation(async (id: string) => { store = store.filter((c) => c.id !== id); });
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  localStorage.clear();
  vi.restoreAllMocks();
});

it('Gọn: bật tắt được, nhớ lựa chọn, chỉ hiện nhãn bộ khi có từ hai bộ', async () => {
  localStorage.clear();
  await openList();
  expect(rows()).toHaveLength(0);
  expect(box.querySelectorAll('article')).toHaveLength(6);
  expect(box.querySelector('article')!.textContent).not.toContain('Bộ a');
  await click(text('Gọn'));
  expect(rows()).toHaveLength(6);
  expect(rows()[0].textContent).toBe('Câu 1Thẻ cơ bản');
  expect(localStorage.getItem('ash-flashcards-compact')).toBe('true');

  await act(async () => root.unmount());
  decks = [deck('a'), deck('b')];
  root = createRoot(box);
  await openList();
  expect(rows()[0].textContent).toContain('Bộ a');
});

it.each(['Windows', 'Android'])('%s · tổng số thẻ hiện tối đa hai lần, kể cả khi mọi thẻ đều khớp chữ tìm', async (host) => {
  if (host === 'Android') vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ANDROID);
  store = Array.from({ length: 237 }, (_, i) => card(i + 1, { front: 'Câu hỏi' }));
  await openList();
  const totals = () => box.textContent!.match(/237/g);
  expect(totals()).toHaveLength(2);
  await typeSearch('câu hỏi');
  expect(box.textContent).toContain('Đang hiển thị 200 thẻ');
  expect(totals()).toHaveLength(2);
  await typeSearch('');
  await click([...box.querySelectorAll('.flashcards-decks button')][1]);
  expect(totals()).toHaveLength(2);
});

it('Android rộng giữ danh sách đầy đủ dù kho lựa chọn ghi Gọn, chỉ hiện nhãn bộ khi có từ hai bộ', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ANDROID);
  await openList();
  expect(text('Gọn')).toBeUndefined();
  expect(box.querySelectorAll('article')).toHaveLength(6);
  expect(box.querySelector('article')!.textContent).not.toContain('Bộ a');
  expect(box.textContent).toContain('Tạm hoãn: 0');

  await act(async () => root.unmount());
  decks = [deck('a'), deck('b')];
  root = createRoot(box);
  await openList();
  expect(box.querySelector('article')!.textContent).toContain('Bộ a');
});

it('chuột: bấm, Ctrl và Shift; số đang chọn được đọc lên', async () => {
  await openList();
  expect(list().getAttribute('aria-multiselectable')).toBe('true');
  await click(rows()[1]);
  expect(picked()).toEqual(['c2']);
  await click(rows()[4], { ctrlKey: true });
  expect(picked()).toEqual(['c2', 'c5']);
  await click(rows()[2], { shiftKey: true });
  expect(picked()).toEqual(['c3', 'c4', 'c5']);
  await click(rows()[0], { ctrlKey: true });
  await click(rows()[1], { ctrlKey: true, shiftKey: true });
  expect(picked()).toEqual(['c1', 'c2', 'c3', 'c4', 'c5']);
  expect(status()).toBe('Đã chọn 5 thẻ');
  await click(rows()[0], { ctrlKey: true });
  expect(status()).toBe('Đã chọn 4 thẻ');
});

it('bàn phím: mũi tên, Shift, Ctrl, Space, Home/End, Ctrl+A và Esc', async () => {
  await openList();
  list().focus();
  await key('ArrowDown');
  expect(picked()).toEqual(['c1']);
  await key('ArrowDown', { shiftKey: true });
  await key('ArrowDown', { shiftKey: true });
  expect(picked()).toEqual(['c1', 'c2', 'c3']);
  await key('ArrowUp', { shiftKey: true });
  expect(picked()).toEqual(['c1', 'c2']);
  await key('End', { ctrlKey: true });
  expect(picked()).toEqual(['c1', 'c2']);
  expect(document.getElementById(list().getAttribute('aria-activedescendant')!)!.dataset.cardId).toBe('c6');
  await key(' ', { ctrlKey: true });
  expect(picked()).toEqual(['c1', 'c2', 'c6']);
  await key('Home', { shiftKey: true });
  expect(picked()).toHaveLength(6);
  await key('Escape');
  expect(picked()).toEqual([]);
  await key('a', { ctrlKey: true });
  expect(status()).toBe('Đã chọn 6 thẻ');
});

it('bỏ qua phím khi đang gõ tiếng Việt, ở ô tìm kiếm hoặc ngoài danh sách', async () => {
  await openList();
  await click(rows()[0]);
  list().focus();
  await key('Delete', { isComposing: true });
  await key('Delete', { keyCode: 229 });
  await key('a', { ctrlKey: true, keyCode: 229 });
  const search = box.querySelector<HTMLInputElement>('input[type="search"]')!;
  search.focus();
  await key('Delete', {}, search);
  await key('a', { ctrlKey: true }, search);
  await key('Delete', {}, text('Gọn')!);
  await key('Delete', {}, document.body);
  expect(picked()).toEqual(['c1']);
  expect(cancel()).toBeUndefined();
});

it('xóa N thẻ với một lần xác nhận, tuần tự, focus về danh sách ở thẻ kế tiếp', async () => {
  let running = 0;
  api.remove.mockImplementation(async (id: string) => {
    expect(++running).toBe(1);
    await Promise.resolve();
    running -= 1;
    store = store.filter((c) => c.id !== id);
  });
  await openList();
  list().focus();
  await click(rows()[1]);
  await click(rows()[3], { shiftKey: true });
  await key('Delete');
  expect(api.remove).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(cancel());
  await key('Escape', {}, cancel()!);
  expect(document.activeElement).toBe(list());
  expect(picked()).toHaveLength(3);
  await key('Delete');
  text('Xác nhận xóa 3 thẻ')!.focus();
  await click(text('Xác nhận xóa 3 thẻ'));
  expect(api.remove.mock.calls.map(([id]) => id)).toEqual(['c2', 'c3', 'c4']);
  expect(rows().map((r) => r.dataset.cardId)).toEqual(['c1', 'c5', 'c6']);
  expect(status()).toBe('Đã xóa 3 thẻ');
  expect(document.activeElement).toBe(list());
  expect(list().getAttribute('aria-activedescendant')).toBe('fc-row-c5');
  expect(text('Quản lý thẻ (3)')).toBeDefined();
  expect(box.querySelectorAll('.flashcards-decks button')[1].textContent).toBe('Bộ a3');
});

it.each([
  ['Xóa bộ thẻ đang chọn', false],
  ['Xác nhận xóa bộ thẻ', true],
])('đang xóa thì khóa chip bộ thẻ, nút Gọn và nút "%s", xong thì mở lại với số thẻ đúng', async (label, confirmDeck) => {
  // Bộ mặc định không xóa được nên dùng bộ b.
  decks = [deck('b')];
  store = store.map((c) => ({ ...c, deckId: 'b', deckName: 'Bộ b' }));
  let finish!: () => void;
  api.remove.mockImplementationOnce((id: string) => new Promise<void>((resolve) => {
    finish = () => { store = store.filter((c) => c.id !== id); resolve(); };
  }));
  await openList();
  await click(box.querySelectorAll('.flashcards-decks button')[1]);
  if (confirmDeck) await click(text('Xóa bộ thẻ'));
  await click(rows()[0]);
  await click(rows()[1], { ctrlKey: true });
  await click(text('Xóa 2 thẻ'));
  await click(text('Xác nhận xóa 2 thẻ'));
  const locked = () => [
    ...box.querySelectorAll<HTMLButtonElement>('.flashcards-decks button'),
    text('Gọn')!,
    box.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!,
  ];
  expect(locked().map((b) => b.disabled)).toEqual([true, true, true, true]);
  const loads = api.list.mock.calls.length;
  await act(async () => locked().forEach((b) => b.click()));
  expect(api.list).toHaveBeenCalledTimes(loads);
  expect(rows()).toHaveLength(6);
  await act(async () => finish());
  expect(locked().map((b) => b.disabled)).toEqual([false, false, false, false]);
  expect(locked()[1].textContent).toBe('Bộ b4');
  expect(text('Quản lý thẻ (4)')).toBeDefined();
});

it('lỗi giữa chừng: báo đúng số, thẻ lỗi vẫn còn và vẫn được chọn', async () => {
  api.remove.mockImplementation(async (id: string) => {
    if (id === 'c2') throw new Error('database error: sqlite error: database is locked');
    store = store.filter((c) => c.id !== id);
  });
  await openList();
  list().focus();
  await key('a', { ctrlKey: true });
  await key('Delete');
  await click(text('Xác nhận xóa 6 thẻ'));
  expect(box.querySelector('[role="alert"]')!.textContent)
    .toBe('Đã xóa 5/6 thẻ. Còn 1 thẻ chưa xóa được: Kho dữ liệu đang bận. Hãy thử lại sau giây lát.');
  expect(rows().map((r) => r.dataset.cardId)).toEqual(['c2']);
  expect(picked()).toEqual(['c2']);
  expect(status()).toBe('Đã chọn 1 thẻ');
  expect(document.activeElement).toBe(list());
});

it('đổi tìm kiếm hoặc bộ lọc bỏ chọn, không xóa thẻ đã khuất', async () => {
  await openList();
  await click(rows()[0]);
  await click(rows()[1], { ctrlKey: true });
  await click(text('Xóa 2 thẻ'));
  await typeSearch('Câu 2');
  expect(rows()).toHaveLength(1);
  expect(picked()).toEqual([]);
  expect(cancel()).toBeUndefined();
  await typeSearch('');
  expect(picked()).toEqual([]);
  // Thẻ rời khỏi bộ lọc vì đổi trạng thái cũng không còn được tính.
  await click(text('Đang học'));
  await click(rows()[0]);
  await click(box.querySelector('[aria-label="Tạm hoãn thẻ: Câu 1"]')!);
  expect(rows()).toHaveLength(5);
  expect(text('Xóa 1 thẻ')).toBeUndefined();
  expect(api.remove).not.toHaveBeenCalled();
});

it('thẻ của trạm OSCE được giữ lại và nói rõ trước khi xóa', async () => {
  store[0] = card(1, { sourceRef: { osce: { itemId: 's1' } } } as Partial<FlashcardRecord>);
  await openList();
  await key('a', { ctrlKey: true });
  expect(box.querySelector('.fc-compact-bar')!.textContent).toContain('1 thẻ của trạm OSCE được giữ lại');
  await key('Delete');
  await click(text('Xác nhận xóa 5 thẻ'));
  expect(rows().map((r) => r.dataset.cardId)).toEqual(['c1']);
  expect(box.querySelector('[role="alert"]')).toBeNull();
  await click(rows()[0]);
  expect(text('Mở trạm')).toBeDefined();
  expect(text('Xóa 1 thẻ')).toBeUndefined();
});

it('xóa hết phần đã tải thì nạp bù trang sau; xóa hết kho thì focus về ô tìm', async () => {
  store = Array.from({ length: 203 }, (_, i) => card(i + 1));
  await openList();
  list().focus();
  await key('a', { ctrlKey: true });
  await key('Delete');
  await click(text('Xác nhận xóa 200 thẻ'));
  expect(rows().map((r) => r.dataset.cardId)).toEqual(['c201', 'c202', 'c203']);
  expect(document.activeElement).toBe(list());
  await key('a', { ctrlKey: true });
  await key('Delete');
  await click(text('Xác nhận xóa 3 thẻ'));
  expect(rows()).toHaveLength(0);
  expect(document.activeElement).toBe(box.querySelector('input[type="search"]'));
});

it('trang tải trước lúc xóa về sau không đưa thẻ đã xóa trở lại', async () => {
  store = Array.from({ length: 201 }, (_, i) => card(i + 1));
  await openList();
  let finish!: () => void;
  const stale = [...store];
  api.list.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(stale); }));
  await click(text('Tải thêm thẻ'));
  api.list.mockRejectedValue(new Error('database error: sqlite error: database is locked'));
  await click(rows()[0]);
  // Chặn lượt nạp bù để lượt tải cũ vẫn là lượt mới nhất.
  let removed!: () => void;
  api.remove.mockImplementationOnce(() => new Promise<void>((resolve) => { removed = resolve; }));
  await click(text('Xóa 1 thẻ'));
  await click(text('Xác nhận xóa 1 thẻ'));
  await act(async () => { removed(); finish(); });
  expect(rows().some((r) => r.dataset.cardId === 'c1')).toBe(false);
});

const NOT_FOUND = 'Không tìm thấy thẻ nào khớp';
const rowIds = () => rows().map((r) => r.dataset.cardId);

it('#266 · tìm và lọc thấy thẻ ngoài phần đã tải, chỉ báo không có khi đã đọc hết kho', async () => {
  store = Array.from({ length: 1203 }, (_, i) => card(i + 1));
  store[1201] = card(1202, { front: 'Ngộ độc thuốc tê', isSuspended: true });
  await openList();
  expect(api.list).toHaveBeenCalledTimes(1);

  let finish!: () => void;
  api.list.mockImplementationOnce((_: unknown, limit: number, offset: number) => new Promise((resolve) => {
    finish = () => resolve(store.slice(offset, offset + limit));
  }));
  await typeSearch('ngo doc');
  expect(rows()).toHaveLength(0);
  expect(box.textContent).not.toContain(NOT_FOUND);
  await act(async () => finish());
  expect(rowIds()).toEqual(['c1202']);

  await typeSearch('không có thật');
  expect(box.textContent).toContain(NOT_FOUND);
  await typeSearch('');
  // Xóa chữ tìm không đổ cả kho ra màn.
  expect(rows()).toHaveLength(200);
  await click(text('Tạm hoãn'));
  expect(rowIds()).toEqual(['c1202']);
});

it('#266 · chỉ lọc trạng thái cũng đọc hết kho', async () => {
  store = Array.from({ length: 700 }, (_, i) => card(i + 1, { isSuspended: i === 650 }));
  await openList();
  await click(text('Tạm hoãn'));
  expect(rowIds()).toEqual(['c651']);
});

it('#266 · nhiều kết quả thì hiện từng 200 thẻ; chọn tất cả chỉ xóa thẻ đang hiện', async () => {
  store = Array.from({ length: 451 }, (_, i) => card(i + 1, i === 450 ? { front: 'Khác' } : {}));
  await openList();
  await typeSearch('câu');
  expect(rows()).toHaveLength(200);
  expect(box.textContent).toContain('Đang hiển thị 200 / 450 thẻ');
  await key('a', { ctrlKey: true });
  await key('Delete');
  await click(text('Xác nhận xóa 200 thẻ'));
  expect(api.remove.mock.calls.map(([id]) => id)).toEqual(Array.from({ length: 200 }, (_, i) => `c${i + 1}`));
  expect(rows()[0].dataset.cardId).toBe('c201');
  expect(picked()).toEqual([]);
  await click(text('Tải thêm thẻ'));
  expect(rows()).toHaveLength(250);
});

it('#266 · bỏ tìm giữa chừng thì ngừng đọc, trang về sau bị bỏ', async () => {
  store = Array.from({ length: 1500 }, (_, i) => card(i + 1));
  await openList();
  let finish!: () => void;
  api.list.mockImplementationOnce((_: unknown, limit: number, offset: number) => new Promise((resolve) => {
    finish = () => resolve(store.slice(offset, offset + limit));
  }));
  await typeSearch('Câu 14');
  const reads = api.list.mock.calls.length;
  await typeSearch('');
  await act(async () => finish());
  expect(api.list).toHaveBeenCalledTimes(reads);
  expect(rows()).toHaveLength(200);
  expect(text('Tải thêm thẻ')).toBeDefined();
});

it('#266 · kho đổi giữa hai trang vẫn không sót thẻ', async () => {
  store = Array.from({ length: 900 }, (_, i) => card(i + 1));
  store[700] = card(701, { front: 'Thẻ cần tìm' });
  await openList();
  // Nơi khác xóa thẻ đầu kho nên mọi vị trí lùi một bậc.
  store = store.slice(1);
  await typeSearch('cần tìm');
  expect(rowIds()).toEqual(['c701']);
  await typeSearch('Câu 200');
  expect(rowIds()).toEqual(['c200']);
});

it('#266 · đang đọc tiếp mà xóa thẻ thì chỉ xóa thẻ đã xác nhận và vẫn đọc hết kho', async () => {
  store = Array.from({ length: 900 }, (_, i) => card(i + 1));
  await openList();
  api.list.mockImplementationOnce(() => new Promise(() => {}));
  await typeSearch('câu 1');
  await click(rows()[0]);
  await click(rows()[1], { ctrlKey: true });
  await click(text('Xóa 2 thẻ'));
  await click(text('Xác nhận xóa 2 thẻ'));
  expect(api.remove.mock.calls.map(([id]) => id)).toEqual(['c1', 'c10']);
  await typeSearch('Câu 899');
  expect(rowIds()).toEqual(['c899']);
});

it('#266 · lỗi khi đọc tiếp: không báo không có thẻ, không tự lặp, bấm Tìm tiếp thì tìm ra', async () => {
  store = Array.from({ length: 900 }, (_, i) => card(i + 1));
  await openList();
  api.list.mockRejectedValueOnce(new Error('database error: sqlite error: database is locked'));
  await typeSearch('Câu 899');
  expect(api.list).toHaveBeenCalledTimes(2);
  expect(box.querySelector('[role="alert"]')!.textContent).toContain('Kho dữ liệu đang bận. Hãy thử lại sau giây lát.');
  expect(box.textContent).not.toContain(NOT_FOUND);
  await click(text('Tìm tiếp'));
  expect(rowIds()).toEqual(['c899']);
  expect(box.querySelector('[role="alert"]')).toBeNull();
});

it('#266 · tải thêm đi qua được mốc 500 thẻ', async () => {
  store = Array.from({ length: 650 }, (_, i) => card(i + 1));
  await openList();
  for (const count of [400, 600, 650]) {
    await click(text('Tải thêm thẻ'));
    expect(rows()).toHaveLength(count);
  }
  expect(new Set(rowIds()).size).toBe(650);
  expect(text('Tải thêm thẻ')).toBeUndefined();
});

it('#266 · kho chỉ còn thẻ OSCE vẫn có thanh công cụ và Tạo thẻ mới, kể cả khi đang chọn bộ trống', async () => {
  decks = [deck('a'), deck('b')];
  store = [card(1, { sourceRef: { osce: { itemId: 's1' } } } as Partial<FlashcardRecord>)];
  // srsGetQueueCounts không đếm thẻ OSCE.
  api.counts.mockResolvedValue({ flashcardTotalCount: 0, flashcardDueCount: 0, flashcardSuspendedCount: 0, suspendedCount: 0 });
  await act(async () => root.render(<FlashcardsView />));
  const modes = () => box.querySelector('.flashcards-modes')!;
  expect(modes().classList.contains('hidden')).toBe(false);
  expect(modes().textContent).toContain('Tạo thẻ mới');
  expect(text('Quản lý thẻ (1)')).toBeDefined();
  expect(box.textContent).not.toContain('Tạo thẻ ghi nhớ đầu tiên');
  await click(box.querySelectorAll('.flashcards-decks button')[2]);
  expect(modes().classList.contains('hidden')).toBe(false);
});

it('#534 · dải Bento 4 ô KPI và khung xem trước Master–Detail cập nhật đúng theo thẻ đang chọn', async () => {
  localStorage.clear();
  store = [
    card(1, { cardType: 'cloze', clozeTemplate: 'Bolus {{c1::1,5 mL/kg}}', sourceQuestionId: 42 }),
    card(2, { cardType: 'basic', front: 'Câu thứ 2', back: 'Đáp 2', bookId: 'b1', pageIndex: 10, isSuspended: true }),
  ];
  await openList();

  expect(box.querySelector('[data-testid="fc-kpi-cloze-image"]')?.textContent).toContain('1 Cloze · 0 Che ảnh');
  expect(box.querySelector('[data-testid="fc-kpi-linked"]')?.textContent).toContain('1 QBank · 1 PDF');
  expect(box.querySelector('[data-testid="fc-kpi-suspended"]')?.textContent).toContain('Tạm hoãn: 1');

  const inspector = box.querySelector('[data-testid="fc-inspector-pane"]');
  expect(inspector).not.toBeNull();
  expect(inspector!.querySelector('[data-testid="fc-inspector-edit-btn"]')?.textContent).toContain('Chỉnh sửa thẻ này');
  expect(inspector!.querySelector('[data-testid="fc-inspector-suspend-btn"]')?.textContent).toContain('Tạm dừng ôn thẻ');

  // Chọn thẻ thứ 2 trên danh sách thường -> khung xem trước cập nhật sang Câu thứ 2 (đang tạm hoãn)
  await act(async () => {
    box.querySelectorAll('article')[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  expect(box.querySelectorAll('article')[1].getAttribute('data-inspected-card')).toBe('true');
  expect(inspector!.textContent).toContain('Câu thứ 2');
  expect(inspector!.querySelector('[data-testid="fc-inspector-suspend-btn"]')?.textContent).toContain('Đưa lại vào lịch ôn');

  // Chọn bằng phím Enter trên article đầu tiên.
  const firstArticle = box.querySelectorAll<HTMLElement>('article')[0];
  await act(async () => {
    firstArticle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
  expect(firstArticle.getAttribute('data-inspected-card')).toBe('true');
  expect(inspector!.textContent).toContain('1,5 mL/kg');
});

it('#534 · dải Bento ghi (đã tải) khi chưa tải hết, hiện số 10+ và inspector ẩn Sửa/Tạm hoãn với thẻ OSCE', async () => {
  localStorage.clear();
  store = [
    card(1, { sourceRef: { osce: { itemId: 's1' } } } as Partial<FlashcardRecord>),
    ...Array.from({ length: 210 }, (_, i) => card(i + 2, { front: `Thẻ ${i + 2}` })),
  ];
  api.due.mockResolvedValue(
    Array.from({ length: 100 }, (_, i) => ({
      card: card(i + 2, { front: `Thẻ ${i + 2}` }),
      srs: { cardId: `c${i + 2}`, state: 'new', dueEpochMs: 1, stability: 0, difficulty: 0, reps: 0, lapses: 0 },
      clozeBlanks: [],
      intervalPreviews: {},
    })),
  );
  api.counts.mockResolvedValue(null);
  await openList({ onOpenStation: vi.fn() });

  const strip = box.querySelector('[data-testid="fc-bento-strip"]')!;
  expect(strip.textContent).toContain('(đã tải)');
  expect(strip.textContent).toContain('100+');
  expect(box.querySelector('[data-testid="fc-inspector-pane"]')!.textContent).toContain('Xem lưu đồ OSCE gốc');
  expect(box.querySelector('[data-testid="fc-inspector-edit-btn"]')).toBeNull();
  expect(box.querySelector('[data-testid="fc-inspector-suspend-btn"]')).toBeNull();
});
