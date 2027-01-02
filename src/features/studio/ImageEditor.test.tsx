import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { ashApi, type FlashcardDeckRecord, type LibraryBook } from '../../lib/tauriApi';
import { ImageCreator, ImageEditor } from './ImageEditor';
import {
  __resetStoreGenerationForTest,
  beginStoreRestore,
  invalidateStoreGeneration,
} from '../../lib/storeGeneration';
import { begin, commit, dragRect, full, hitRegion, recrop, relativePoint, step } from './imageGeometry';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../../lib/tauriApi', () => ({ ashApi: { flashcardListDecks: vi.fn(async () => []) } }));
const ipc = vi.mocked(invoke);
const mockedListDecks = vi.mocked(ashApi.flashcardListDecks);
const book = { id: 'book', fileSha256: 'abc' } as LibraryBook;
const group = {
  group: 'group', deck: null, onlyTarget: false, expected: { card: 42 },
  source: { book: book.id, fileSha: book.fileSha256, page: 2, crop: { x: .1, y: .2, w: .8, h: .5 } },
  questions: [{ id: 'one', rect: { x: .25, y: .25, w: .5, h: .5 }, answer: 'Tên vùng', pearl: 'Ghi chú' }],
};
const png = 'data:image/png;base64,YWJj';
let host: HTMLElement, root: Root;
const close = vi.fn();
const editor = async (id?: string) =>
  act(async () => root.render(<ImageEditor book={id ? undefined : book} id={id} page={2} close={close} />));
const button = (label: string) =>
  Array.from(host.querySelectorAll('button')).find(b => b.textContent === label)!;
const click = (label: string) => act(async () => button(label).click());
const field = (name: string) => host.querySelector<HTMLInputElement>('input[name=' + name + ']')!;
const canvas = () => host.querySelector<HTMLDivElement>('.oc-canvas')!;
async function load() {
  const img = host.querySelector('img')!;
  Object.defineProperties(img, { naturalWidth: { value: 800 }, naturalHeight: { value: 600 } });
  await act(async () => { img.dispatchEvent(new Event('load')); });
  canvas().getBoundingClientRect = () => new DOMRect(50, 25, 400, 200);
  canvas().setPointerCapture = vi.fn();
}
async function pointer(event: string, x: number, y: number, target: Element = canvas(), id = 1) {
  const e = new MouseEvent(event, { bubbles: true, clientX: x + 50, clientY: y + 25 });
  Object.assign(e, { pointerId: id, isPrimary: id === 1 });
  await act(async () => { target.dispatchEvent(e); });
}
async function type(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  el.focus();
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => el.blur());
}
async function key(options: KeyboardEventInit = {}, el: Element = host.querySelector('dialog')!) {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, ...options }));
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:source'), revokeObjectURL: vi.fn() });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  ipc.mockReset();
  close.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('giữ tọa độ trên trang khi cắt lại, từ chối mất mép và thao tác lệch khỏi hình', () => {
  const shape = { crop: group.source.crop, regions: group.questions, active: 0 };
  const page = recrop(shape, full)!;
  expect(page.regions[0].rect.x).toBeCloseTo(.3);
  expect(page.regions[0].rect.y).toBeCloseTo(.325);
  expect(recrop(page, shape.crop)!.regions[0].rect.w).toBeCloseTo(.5);
  expect(recrop(page, { ...full, w: .699 })).toBeUndefined();
  expect(relativePoint({ x: 70, y: 200 }, new DOMRect(-30, -200, 400, 800))).toEqual({ x: .25, y: .5 });
  expect(hitRegion([full, full], 0, { x: .3, y: .5 })).toBe(0);
  expect(hitRegion([full, full], -1, { x: .3, y: .5 })).toBe(1);
  const r = group.questions[0].rect;
  for (const corner of ['nw', 'ne', 'sw', 'se'] as const) {
    const next = dragRect(corner, r, { x: .5, y: .5 }, { x: 1, y: 0 });
    expect(next.x + next.w).toBeLessThanOrEqual(1);
    expect(next.y).toBeGreaterThanOrEqual(0);
    expect(Math.min(next.w, next.h)).toBeGreaterThan(0);
  }
});
it('giới hạn 50 bước hình học và bỏ nhánh làm lại khi sửa mới', () => {
  let s = begin(0);
  for (let i = 1; i <= 56; i++) s = commit(s, i);
  expect(s.past).toHaveLength(50);
  s = step(s, false);
  expect(step(s, true).current).toBe(56);
  expect(commit(s, 90).future).toHaveLength(0);
});

it('vẽ ngược, kéo, chỉnh góc và hủy gesture không ghi thêm bước', async () => {
  await editor();
  await load();
  expect(button('Dùng vùng cắt').matches('.studio-pane > footer > button')).toBe(true);
  await click('Dùng vùng cắt');
  await load();
  expect(button('Lưu 0 thẻ').disabled).toBe(true);
  await pointer('pointerdown', 300, 150);
  await pointer('pointerup', 100, 50);
  expect(field('x').value).toBe('25');
  for (const event of ['pointercancel', 'lostpointercapture', 'pointerdown', 'Escape']) {
    await pointer('pointerdown', 200, 100);
    await pointer('pointermove', 260, 120);
    if (event === 'Escape') await key({ key: 'Escape', ctrlKey: false });
    else await pointer(event, 280, 140, canvas(), event === 'pointerdown' ? 2 : 1);
    await pointer('pointerup', 280, 140);
    expect(field('x').value).toBe('25');
  }
  await pointer('pointerdown', 200, 100);
  await pointer('pointermove', 250, 100);
  await pointer('pointermove', 300, 100);
  await pointer('pointerup', 800, 100);
  expect(field('x').value).toBe('50');
  await pointer('pointerdown', 400, 150, host.querySelector('[data-corner=se]')!);
  await pointer('pointerup', 300, 125);
  expect(field('w').value).toBe('25');
  await type(host.querySelector('textarea')!, 'Đáp án');
  await key({ isComposing: true });
  await key({ keyCode: 229 });
  await key({}, host.querySelector('textarea')!);
  expect(field('w').value).toBe('25');
  await key();
  expect(field('w').value).toBe('50');
  await click('Hoàn tác');
  expect(field('x').value).toBe('25');
  await click('Hoàn tác');
  expect(button('Lưu 0 thẻ').disabled).toBe(true);
  await key({ shiftKey: true });
  expect(host.querySelector('textarea')!.value).toBe('Đáp án');
});

it('nhập bằng số, giữ đáp án sau khi xóa rồi hoàn tác, lưu đúng crop và phiên bản', async () => {
  ipc.mockResolvedValueOnce([group, png]).mockResolvedValueOnce(1);
  await editor('a');
  await load();
  expect(button('Cắt lại')).toBeUndefined();
  await type(field('x'), '23.12345');
  expect(field('x').value).toBe('23.1');
  await click('Xóa vùng');
  await click('Hoàn tác');
  expect(host.querySelector('textarea')!.value).toBe('Tên vùng');
  expect(button('Lưu 1 thẻ').matches('.studio-pane > footer > button')).toBe(true);
  await click('Lưu 1 thẻ');
  expect(button('Xác nhận lưu').matches('.studio-pane > footer > button')).toBe(true);
  await click('Xác nhận lưu');
  expect(ipc).toHaveBeenLastCalledWith('studio_save_image', {
    group: { ...group, confirmDelete: true,
      questions: [{ ...group.questions[0], rect: { ...group.questions[0].rect, x: 23.12345 / 100 } }] },
    scale: 2000,
  });
  expect(close).toHaveBeenCalledExactlyOnceWith(true);
});

it('hỏi trước khi lưu: tiêu điểm sang nút mới có câu hỏi đi kèm, quay lại thì về nút Lưu (#288)', async () => {
  ipc.mockResolvedValueOnce([group, png]);
  await editor('a');
  await load();
  const save = button('Lưu 1 thẻ');
  save.focus();
  await click('Lưu 1 thẻ');
  const back = button('Quay lại');
  // Dùng lại chính phần tử cũ thì tiêu điểm không đổi và trình đọc im lặng.
  expect(save.isConnected).toBe(false);
  expect(document.activeElement).toBe(back);
  expect(document.getElementById(back.getAttribute('aria-describedby')!)!.textContent).toBe('Lưu 1 thẻ vào bộ đã chọn?');
  await click('Quay lại');
  expect(document.activeElement).toBe(button('Lưu 1 thẻ'));
});

it('xem nháp che tròn ra ngoài, bỏ nguồn và lời giải khỏi mặt hỏi', async () => {
  const ctx = { fillRect: vi.fn(), drawImage: vi.fn(), fillStyle: '' };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  ipc.mockResolvedValueOnce([group, png]);
  await editor('a');
  await load();
  await type(field('x'), '25.1');
  await click('Xem thử');
  expect(ctx.fillRect).toHaveBeenCalledWith(200, 150, 401, 300);
  expect(ctx.fillStyle).toBe('rgb(195, 80, 57)');
  expect(host.querySelector('img')).toBeNull();
  expect(host.innerHTML).not.toMatch(/Tên vùng|Ghi chú|blob:source/);
  await click('Lưu 1 thẻ');
  await click('Quay lại');
  expect(host.querySelector('canvas')).toBeTruthy();
  expect(host.innerHTML).not.toMatch(/Tên vùng|Ghi chú|blob:source/);
  await click('Hiện đáp án');
  expect(host.textContent).toContain('Tên vùng');
  expect(host.textContent).toContain('Mẹo lâm sàng');
  expect(host.textContent).toContain('Ghi chú');
  await click('Tiếp tục sửa');
  expect(host.textContent).toContain('Mẹo lâm sàng (Clinical Pearl, tùy chọn)');
  expect(host.querySelector('textarea')!.value).toBe('Tên vùng');
  const coordsDisclosure = host.querySelector<HTMLDetailsElement>('details.oc-coords-disclosure')!;
  expect(coordsDisclosure.open).toBe(false);
  await act(async () => { coordsDisclosure.querySelector('summary')!.click(); });
  expect(coordsDisclosure.open).toBe(true);
  await act(async () => { coordsDisclosure.querySelector('summary')!.click(); });
  expect(coordsDisclosure.open).toBe(false);
  expect(host.querySelector('.oc-toolbar .oc-tool-seg')).not.toBeNull();
});

it('tạo nhóm theo số không cần kéo, chặn cắt mất vùng và lưu tọa độ sau cắt', async () => {
  ipc.mockResolvedValueOnce(1);
  await editor();
  await load();
  expect(host.querySelector<HTMLDetailsElement>('details.oc-coords-disclosure')!.open).toBe(true);
  await type(field('x'), '25');
  await type(field('w'), '50');
  await click('Dùng vùng cắt');
  await load();
  await click('Thêm vùng');
  await type(field('x'), '10');
  await type(field('w'), '40');
  await type(host.querySelector('textarea')!, 'Đáp án thử');
  await click('Cắt lại');
  await type(field('x'), '60');
  expect(button('Dùng vùng cắt').disabled).toBe(true);
  await click('Hoàn tác');
  await type(field('x'), '0');
  await type(field('w'), '100');
  await click('Dùng vùng cắt');
  expect(field('x').value).toBe('30');
  expect(field('w').value).toBe('20');
  await click('Hoàn tác');
  expect(field('x').value).toBe('10');
  await click('Làm lại');
  await click('Lưu 1 thẻ');
  await click('Xác nhận lưu');
  expect(ipc).toHaveBeenCalledWith('studio_save_image', expect.objectContaining({
    group: expect.objectContaining({
      source: { book: book.id, page: 2, fileSha: book.fileSha256, crop: full },
      questions: [expect.objectContaining({
        answer: 'Đáp án thử', rect: { x: .3, y: .2, w: .2, h: .1 },
      })],
    }),
  }));
});

it('loại phản hồi sửa nhóm cũ và chặn ảnh lỗi', async () => {
  let finish!: (value: unknown) => void;
  ipc.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce([group, 'data:image/png;base64,%%%']);
  await editor('a');
  await editor('b');
  await act(async () => finish([group, png]));
  expect(host.querySelector('img')).toBeNull();
  expect(host.querySelector('textarea')).toBeNull();
  expect(host.querySelector('[role=alert]')).toBeTruthy();
  expect(close).not.toHaveBeenCalled();
});

it('xóa vùng đã lưu có cảnh báo, lỗi stale giữ bản sửa, phản hồi cũ không đóng nhóm mới', async () => {
  let finish!: (n: number) => void;
  ipc.mockResolvedValueOnce([group, png]).mockRejectedValueOnce('stale')
    .mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce([group, png]);
  await editor('a');
  await load();
  await click('Xóa vùng');
  await click('Thêm vùng');
  await type(host.querySelector('textarea')!, 'Bản sửa');
  await click('Lưu 1 thẻ');
  expect(host.textContent).toContain('1 thẻ liên kết');
  await click('Xác nhận lưu');
  expect(close).not.toHaveBeenCalled();
  expect(host.textContent).toContain('đã thay đổi');
  expect(host.querySelector('textarea')!.value).toBe('Bản sửa');
  await load();
  await click('Lưu 1 thẻ');
  await act(async () => { button('Xác nhận lưu').click(); button('Xác nhận lưu').click(); });
  expect(ipc).toHaveBeenCalledTimes(3);
  await editor('b');
  await act(async () => finish(1));
  expect(close).not.toHaveBeenCalled();
  expect(host.querySelector('textarea')!.value).toBe('Tên vùng');
});

it('ImageCreator gọi onSaved khi lưu thẻ ảnh và đi qua cổng runStoreWrite khi khôi phục kho', async () => {
  const onSaved = vi.fn();
  ipc.mockResolvedValue(1);
  await act(async () => root.render(<ImageCreator book={book} page={2} onSaved={onSaved} />));
  await click('Tạo thẻ ảnh');
  await load();
  await click('Dùng vùng cắt');
  await load();
  await click('Thêm vùng');
  await type(host.querySelector('textarea')!, 'Đáp án ảnh');
  await click('Lưu 1 thẻ');
  await click('Xác nhận lưu');
  expect(ipc).toHaveBeenCalledWith('studio_save_image', expect.any(Object));
  expect(onSaved).toHaveBeenCalledTimes(1);

  // Mở lại và chặn bằng beginStoreRestore -> không gọi studio_save_image và không gọi onSaved sau commit().
  ipc.mockClear();
  try {
    await click('Tạo thẻ ảnh');
    await load();
    await click('Dùng vùng cắt');
    await load();
    await click('Thêm vùng');
    await type(host.querySelector('textarea')!, 'Đáp án bị chặn');
    await click('Lưu 1 thẻ');
    const guard = await beginStoreRestore();
    act(() => {
      button('Xác nhận lưu').click();
    });
    expect(ipc).not.toHaveBeenCalled();
    await act(async () => {
      guard.commit();
      await Promise.resolve();
    });
    expect(ipc).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledTimes(1);
  } finally {
    __resetStoreGenerationForTest();
  }
});

it('nhánh catch khi thế hệ kho đổi vẫn nhả saving và busy để người dùng đóng hộp thoại', async () => {
  let rejectSave!: (reason?: unknown) => void;
  ipc.mockReturnValueOnce(new Promise((_, reject) => { rejectSave = reject; }));
  try {
    await editor();
    await load();
    await click('Dùng vùng cắt');
    await load();
    await click('Thêm vùng');
    await type(host.querySelector('textarea')!, 'Đáp án gặp lỗi sau đổi thế hệ');
    await click('Lưu 1 thẻ');
    act(() => {
      button('Xác nhận lưu').click();
    });
    expect(ipc).toHaveBeenCalledWith('studio_save_image', expect.any(Object));
    expect(button('Đóng').disabled).toBe(true);

    invalidateStoreGeneration();
    await act(async () => {
      rejectSave(new Error('store_replaced'));
      await Promise.resolve();
    });

    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(button('Đóng').disabled).toBe(false);
    // Kiểm chứng saving.current đã được nhả: cancel() thoát lớp xác nhận lưu (không bị kẹt return sớm).
    await click('Đóng');
    expect(host.querySelector('textarea')).not.toBeNull();
  } finally {
    __resetStoreGenerationForTest();
  }
});

it.each([
  ['flashcard image exceeds maximum size of 5242880 bytes', 'Ảnh cắt vượt quá 5 MiB nên chưa lưu được. Các vùng đã vẽ vẫn còn. Hãy chọn Cắt lại, rồi thu nhỏ vùng cắt hoặc chọn độ phân giải 75%.'],
  ['PDFium render failed: Hãy thu nhỏ vùng cắt.', 'Hãy thu nhỏ vùng cắt.'],
])('lưu ảnh nguyên trang lỗi "%s" thì báo đúng lý do và giữ phần đã vẽ (#287)', async (raw, shown) => {
  ipc.mockRejectedValueOnce(raw).mockResolvedValueOnce(1);
  await editor();
  await load();
  await click('Dùng vùng cắt');
  await load();
  await click('Thêm vùng');
  await type(host.querySelector('textarea')!, 'Đáp án giữ lại');
  await click('Lưu 1 thẻ');
  await click('Xác nhận lưu');
  const alert = host.querySelector('[role=alert]')!;
  expect(alert.textContent).toContain(shown);
  expect(alert.textContent).not.toContain('Không thể mở tệp PDF');
  expect(close).not.toHaveBeenCalled();
  expect(host.querySelector('textarea')!.value).toBe('Đáp án giữ lại');

  // Làm theo lời báo: cắt lại, giảm độ phân giải rồi lưu, vùng đã vẽ vẫn còn.
  await click('Cắt lại');
  await load();
  const scale = host.querySelector<HTMLSelectElement>('select')!;
  await act(async () => {
    scale.value = '750';
    scale.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('Dùng vùng cắt');
  await load();
  await click('Lưu 1 thẻ');
  await click('Xác nhận lưu');
  expect(ipc).toHaveBeenLastCalledWith('studio_save_image', expect.objectContaining({
    scale: 750,
    group: expect.objectContaining({ questions: [expect.objectContaining({ answer: 'Đáp án giữ lại' })] }),
  }));
  expect(close).toHaveBeenCalledWith(true);
});

it('#228 · ảnh cắt nằm trong lớp .oc-stage không tràn và kéo góc 48x48 lệch ngoài mép giữ đủ độ dịch', async () => {
  ipc.mockResolvedValueOnce([
    {
      ...group,
      source: { ...group.source, crop: { x: .1, y: .15, w: .2, h: .2 } },
      questions: [{ id: 'edge', rect: { x: 0, y: 0, w: .5, h: .5 }, answer: 'Mép', pearl: null }],
    },
    png,
  ]);
  await editor('edge-group');
  await load();

  const img = host.querySelector('img')!;
  expect(img.parentElement?.classList.contains('oc-stage')).toBe(true);
  expect(img.style.clipPath).toBe('');

  // Kéo góc nw từ tâm tay nắm lệch ngoài mép ảnh (-24px, -24px) sang (+6px, +6px) = dịch 30px trên khung 400x200.
  const nw = host.querySelector('[data-corner=nw]')!;
  await pointer('pointerdown', -24, -24, nw);
  await pointer('pointerup', 6, 6, nw);
  // 30 / 400 = 7.5%, 30 / 200 = 15% (nếu bị clamp trước thì chỉ dịch 6 / 400 = 1.5% và 6 / 200 = 3%).
  expect(field('x').value).toBe('7.5');
  expect(field('y').value).toBe('15');
  expect(field('w').value).toBe('42.5');
  expect(field('h').value).toBe('35');

  // Kéo ngược ra ngoài mép trên/trái thì kết quả vẫn clamp về 0%.
  await pointer('pointerdown', -24, -24, nw);
  await pointer('pointerup', -84, -84, nw);
  expect(field('x').value).toBe('0');
  expect(field('y').value).toBe('0');
  expect(field('w').value).toBe('50');
  expect(field('h').value).toBe('50');
});

it('#314 · flashcardListDecks trong ImageEditor đi qua cổng thế hệ và bỏ kết quả trễ', async () => {
  try {
    mockedListDecks.mockReset();
    mockedListDecks.mockResolvedValue([]);
    const guard = await beginStoreRestore();
    await editor();
    expect(mockedListDecks).not.toHaveBeenCalled();
    await act(async () => {
      guard.commit();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockedListDecks).not.toHaveBeenCalled();
    expect(host.querySelector('[role=alert]')).toBeNull();

    let resolveDecks!: (decks: FlashcardDeckRecord[]) => void;
    mockedListDecks.mockImplementationOnce(
      () => new Promise<FlashcardDeckRecord[]>((resolve) => { resolveDecks = resolve; }),
    );
    await act(async () => root.render(<ImageEditor key="late-deck" book={book} page={2} close={close} />));
    expect(mockedListDecks).toHaveBeenCalledTimes(1);
    invalidateStoreGeneration();
    await act(async () => {
      resolveDecks([
        {
          id: 'deck-stale-img',
          name: 'Bộ cũ trễ ảnh',
          description: null,
          colorToken: 'teal',
          sortOrder: 1,
          isDefault: false,
          cardCount: 0,
          createdMs: 1,
          updatedMs: 1,
        },
      ]);
      await Promise.resolve();
    });
    expect(host.textContent).not.toContain('Bộ cũ trễ ảnh');
  } finally {
    __resetStoreGenerationForTest();
    mockedListDecks.mockResolvedValue([]);
  }
});
