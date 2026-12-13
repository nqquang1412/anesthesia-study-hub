import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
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
