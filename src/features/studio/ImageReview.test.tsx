import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { ImageEditor } from './ImageEditor';
import { ImageReview } from './ImageReview';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const ipc = vi.mocked(invoke);
const png = 'data:image/png;base64,YWJj';
let host: HTMLElement, root: Root;
const skip = vi.fn();
const mount = async (id = 'a') =>
  act(async () => {
    root.render(<ImageReview key={id} id={id} version={100} front="Câu hỏi" busy={false} skip={skip} />);
  });
const press = (options: KeyboardEventInit) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', ...options }));
  });
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  ipc.mockReset();
  skip.mockReset();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
describe('Ôn thẻ ảnh', () => {
  it('chỉ lật khi chủ động, bỏ qua IME và không gắn ảnh data vào DOM', async () => {
    ipc
      .mockResolvedValueOnce({ png })
      .mockResolvedValueOnce({ png, answer: 'Trả lời', pearl: 'Ghi chú' });
    await mount();
    expect(host.querySelector('img')?.getAttribute('src')).toBe('blob:preview');
    expect(host.innerHTML).not.toContain('Trả lời');
    await press({});
    expect(ipc).toHaveBeenCalledTimes(1);
    await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('load')); });
    await press({ isComposing: true });
    await press({ keyCode: 229 });
    const input = document.createElement('input');
    host.append(input);
    input.focus();
    await press({});
    input.remove();
    const button = host.querySelector<HTMLButtonElement>('button:not(:disabled)')!;
    button.focus();
    await press({});
    button.blur();
    expect(ipc).toHaveBeenCalledTimes(1);
    await press({});
    expect(ipc).toHaveBeenLastCalledWith('studio_image', {
      id: 'a',
      version: 100,
      reveal: true,
      cram: true,
    });
    expect(host.textContent).toContain('Mẹo lâm sàng');
    expect(host.textContent).toContain('Ghi chú');
    expect(host.textContent).toContain('Đã nhớ');
  });
  it('loại phản hồi cũ khi đổi thẻ và chặn chấm khi thiếu ảnh', async () => {
    let resolve!: (value: unknown) => void;
    ipc
      .mockReturnValueOnce(
        new Promise((r) => {
          resolve = r;
        }),
      )
      .mockRejectedValueOnce('missing');
    await mount();
    await mount('b');
    await act(async () => resolve({ png, answer: 'Đáp án cũ' }));
    expect(host.textContent).not.toContain('Đáp án cũ');
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('[role=alert]')).toBeTruthy();
    expect(host.textContent).not.toContain('Đã nhớ');
    await act(async () =>
      Array.from(host.querySelectorAll('button'))
        .find((b) => b.textContent === 'Bỏ qua')!
        .click(),
    );
    expect(skip).toHaveBeenCalledOnce();
  });
});

it('khóa lật đúp, chặn chấm khi chưa tải xong hoặc lỗi giải mã ảnh', async () => {
  const repeat = vi.fn();
  ipc.mockResolvedValueOnce({ png }).mockResolvedValueOnce({ png, answer: 'B' });
  await act(async () => root.render(
    <ImageReview id="qa" version={1} front="Vùng nào?" busy={false} skip={skip} repeat={repeat} />,
  ));
  const reveal = host.querySelector<HTMLButtonElement>('.oc-dock .ash-btn[data-variant="primary"]')!;
  expect(reveal.disabled).toBe(true);
  await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('load')); });
  // Đo từ lúc lật, không phụ thuộc tốc độ giải mã ảnh hay tải của máy chạy test.
  const now = vi.spyOn(performance, 'now').mockReturnValue(1_000);
  try {
    await act(async () => { reveal.click(); reveal.click(); });
    expect(ipc).toHaveBeenCalledTimes(2);
    const grade = host.querySelector<HTMLButtonElement>('.oc-dock .ash-btn[data-variant="primary"]')!;
    expect(grade.disabled).toBe(true);
    now.mockReturnValue(1_200);
    await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('load')); });
    expect(grade.disabled).toBe(false);
    const click = () => act(async () => {
      grade.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    });
    now.mockReturnValue(1_349);
    await click();
    expect(repeat).not.toHaveBeenCalled();
    now.mockReturnValue(1_350);
    await click();
    expect(repeat).toHaveBeenCalledExactlyOnceWith(false);
  } finally {
    now.mockRestore();
  }
  await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('error')); });
  expect(host.querySelector('.oc-dock .ash-btn[data-variant="primary"]')).toBeNull();
  expect(host.querySelector('.oc-dock .ash-btn[data-variant="ghost"]')).not.toBeNull();
});

it.each([
  ['vào đáp án', false],
  ['ở lại ô đang nhập', true],
])('#282 · Hiện đáp án thẻ ảnh giữ tiêu điểm %s', async (_, typing) => {
  let resolve!: (value: unknown) => void;
  ipc.mockResolvedValueOnce({ png }).mockReturnValueOnce(new Promise((r) => { resolve = r; }));
  await mount();
  await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('load')); });
  const reveal = host.querySelector<HTMLButtonElement>('.oc-dock .ash-btn[data-variant="primary"]')!;
  reveal.focus();
  await act(async () => reveal.click());
  const input = document.createElement('input');
  host.append(input);
  if (typing) input.focus();
  await act(async () => resolve({ png, answer: 'Trả lời' }));
  expect(document.activeElement).toBe(typing ? input : host.querySelector('.oc-answer'));
  input.remove();
});

it('Esc ở trình sửa ảnh chỉ tác động tới hộp con và bỏ qua IME', async () => {
  ipc.mockResolvedValue([]);
  const close = vi.fn();
  const parent = vi.fn();
  await act(async () => {
    root.render(<div onKeyDown={parent}><ImageEditor close={close} /></div>);
  });
  const dialog = host.querySelector<HTMLDialogElement>('dialog.oc-editor')!;
  const escape = (keyCode: number) => dialog.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Escape', keyCode, bubbles: true, cancelable: true,
  }));
  expect(dialog.open).toBe(true);
  expect(escape(229)).toBe(false);
  expect(close).not.toHaveBeenCalled();
  expect(escape(27)).toBe(false);
  expect(parent).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledExactlyOnceWith(false);
});

it('vừa khung ở cả hai chiều, giữ tỷ lệ ảnh gốc từ 1× đến 4×', async () => {
  const { fitImageWidth } = await import('./ReviewPicture');
  expect(fitImageWidth(800, 1600, 320, 240)).toBe(120);
  expect(fitImageWidth(1600, 800, 320, 240)).toBe(320);
  expect(fitImageWidth(1600, 800, 320, 240, 4)).toBe(1280);
  expect(fitImageWidth(0, 0, 320, 240)).toBe(0);
});

it('từ chối ảnh mặt hỏi có kèm lời giải và không cho chấm', async () => {
  ipc.mockResolvedValueOnce({ png, answer: 'Lộ đáp án', pearl: 'Không được lộ' });
  await mount();
  expect(host.textContent).not.toContain('Lộ đáp án');
  expect(host.textContent).not.toContain('Không được lộ');
  expect(host.querySelector('img')).toBeNull();
  expect(host.querySelector('[role=alert]')).toBeTruthy();
});

it('mở toàn khung, đặt lại tỷ lệ và đóng mà không lật hoặc chấm', async () => {
  ipc.mockResolvedValueOnce({ png });
  await mount();
  await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('load')); });
  const expand = host.querySelector<HTMLButtonElement>('[aria-label="Xem ảnh toàn khung"]')!;
  expand.focus();
  await act(async () => expand.click());
  const panel = host.querySelector<HTMLDialogElement>('dialog[open]')!;
  await act(async () => panel.querySelector<HTMLButtonElement>('[aria-label="Phóng to"]')!.click());
  expect(panel.textContent).toContain('150%');
  await act(async () => panel.querySelector<HTMLButtonElement>('[aria-label^="Vừa khung"]')!.click());
  expect(panel.textContent).toContain('100%');
  await act(async () => { panel.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(document.activeElement).toBe(expand);
  expect(ipc).toHaveBeenCalledTimes(1);
});

describe('#293 · nhịp lật thẻ ảnh trên Android', () => {
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const onFlip = vi.fn(async () => {});
  const flip = async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    ipc.mockResolvedValueOnce({ png }).mockResolvedValueOnce({ png, answer: 'Đáp án ảnh' });
    await act(async () => root.render(
      <ImageReview key="a" id="a" version={1} front="Vùng nào?" busy={false} skip={skip} onFlip={onFlip} />,
    ));
    await act(async () => { host.querySelector('img')!.dispatchEvent(new Event('load')); });
    const reveal = host.querySelector<HTMLButtonElement>('.oc-dock .ash-btn[data-variant="primary"]')!;
    await act(async () => { reveal.focus(); reveal.click(); });
  };
  beforeEach(() => { onFlip.mockClear(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('đáp án chỉ hiện sau 100 ms và nhận tiêu điểm', async () => {
    await flip();
    await wait(99);
    expect(host.textContent).not.toContain('Đáp án ảnh');
    expect(onFlip).not.toHaveBeenCalled();
    await wait(1);
    expect(document.activeElement?.textContent).toBe('Đáp án ảnh');
    expect(onFlip).toHaveBeenCalledOnce();
  });

  it.each(['đổi thẻ', 'chuyển nền'])('%s trong lúc chờ thì không lật và không ghi lượt lật', async (how) => {
    await flip();
    if (how === 'đổi thẻ') {
      ipc.mockResolvedValueOnce({ png });
      await mount('b');
    } else {
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      hidden.mockReturnValue(false);
    }
    await wait(500);
    expect(host.textContent).not.toContain('Đáp án ảnh');
    expect(onFlip).not.toHaveBeenCalled();
    // Quay lại vẫn lật được.
    if (how === 'chuyển nền') expect(host.querySelector<HTMLButtonElement>('.oc-dock .ash-btn')!.disabled).toBe(false);
  });
});
