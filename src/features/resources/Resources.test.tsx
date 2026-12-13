import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { Calculate, Practice } from './Practice';
import { Editor } from './Editor';
import { create, formula, type Run } from './model';
import { Resources } from './Resources';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const mock = vi.mocked(invoke);
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  mock.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const button = (text: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text)!;
it('keeps the disclaimer above the scroll region and ignores IME Escape', async () => {
  const exit = vi.fn();
  await act(async () => root.render(<Resources openBook={vi.fn()} exit={exit} />));
  expect(container.querySelector('.rs-banner')?.textContent).toBe(
    'Phục vụ học tập, không thay thế phác đồ lâm sàng',
  );
  act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true })));
  expect(exit).not.toHaveBeenCalled();
});
it('does not render an answer before reveal and stops focus timing on blur', async () => {
  const r = {
    title: 'QA',
    scope: 'Test',
    step: { revealed: false, ordinal: 1 },
    prompt: 'A',
    runId: '1',
    seq: 2,
    status: 'open',
  } as Run;
  mock.mockResolvedValue({ ...r, paused: true, seq: 3 });
  await act(async () => root.render(<Practice initial={r} open={vi.fn()} close={vi.fn()} />));
  expect(button('Đối chiếu')).toBeDefined();
  expect(button('Nhớ đủ')).toBeUndefined();
  await act(async () => {
    window.dispatchEvent(new Event('blur'));
  });
  expect(mock).toHaveBeenCalledWith('osce_pause', {
    request: expect.objectContaining({ action: 'pause', expectedSeq: 2, elapsed: expect.any(Number) }),
  });
  expect(button('Tiếp tục')).toBeDefined();
});
it('rejects a late calculation after clearing input', async () => {
  let finish!: (x: unknown) => void;
  mock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await act(async () =>
    root.render(<Calculate f={formula(false)} score={false} itemId="i" revisionId="r" />),
  );
  await act(async () => button('Tính kết quả').click());
  await act(async () => button('Xóa dữ liệu thử').click());
  await act(async () => finish({ value: '987', unit: 'mg', revisionId: 'r', steps: [] }));
  expect(container.querySelector('output')).toBeNull();
});
it('invalidates author confirmation on changes and preserves stable node IDs on undo', async () => {
  const initial = create('osce');
  await act(async () => root.render(<Editor initial={initial} done={vi.fn()} close={vi.fn()} />));
  await act(async () => container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  expect(button('Lưu và kích hoạt').disabled).toBe(false);
  await act(async () => button('Thêm bước').click());
  expect(button('Lưu và kích hoạt').disabled).toBe(true);
  await act(async () => button('Hoàn tác').click());
  await act(async () => button('Đóng và giữ nháp').click());
  expect(mock).toHaveBeenCalledWith('resource_draft', { request: expect.objectContaining(initial) });
});

it('limits the built-in Devine coefficient to two explicit choices without a default', async () => {
  const f = formula(false);
  f.vars = [{ id: 'b', label: 'Hệ số', unit: 'kg', min: '45.5', max: '50' }];
  const choices = { b: [{ value: '50', label: 'Nam' }, { value: '45.5', label: 'Nữ' }] };
  await act(async () => root.render(
    <Calculate f={f} score={false} itemId="i" revisionId="r" choices={choices} />,
  ));
  const select = container.querySelector('select')!;
  expect(select.value).toBe('');
  expect(Array.from(select.options, (o) => o.value)).toEqual(['', '50', '45.5']);
  expect(container.querySelector('input')).toBeNull();
  act(() => {
    select.value = '45.5';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(select.value).toBe('45.5');
  act(() => button('Xóa dữ liệu thử').click());
  expect(select.value).toBe('');
});
