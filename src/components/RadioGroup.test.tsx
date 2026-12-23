import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Radio, RadioGroup } from './RadioGroup';

let host: HTMLElement, root: Root;
const pick = vi.fn();
const radios = () => Array.from(host.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
const stops = () => radios().map(radio => radio.tabIndex);
const render = (checked: number, disabled: number[] = []) => act(async () => root.render(
  <RadioGroup aria-label="Nhóm">
    {[0, 1, 2].map(i => (
      <Radio key={i} className="ash-seg" checked={i === checked} disabled={disabled.includes(i)} onClick={() => pick(i)}>
        Mục {i}
      </Radio>
    ))}
  </RadioGroup>,
));
const press = (key: string, extra: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  act(() => { document.activeElement!.dispatchEvent(event); });
  return event.defaultPrevented;
};
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  pick.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('đọc được trạng thái và chỉ có một điểm Tab ở mục đang chọn', async () => {
  await render(1);
  expect(host.querySelector('[role="radiogroup"]')?.getAttribute('aria-label')).toBe('Nhóm');
  expect(radios().map(radio => radio.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
  expect(radios()[1].className).toBe('ash-seg is-active');
  expect(stops()).toEqual([-1, 0, -1]);
  await render(2);
  expect(stops()).toEqual([-1, -1, 0]);
  await render(-1);
  expect(stops()).toEqual([0, -1, -1]);
  await render(0, [0]);
  expect(stops()).toEqual([-1, 0, -1]);
});

it('mũi tên chỉ dời tiêu điểm, bỏ qua mục khóa; rời nhóm thì điểm Tab về mục đang chọn', async () => {
  await render(0, [1]);
  radios()[0].focus();
  expect(press('ArrowRight')).toBe(true);
  expect(document.activeElement).toBe(radios()[2]);
  expect(stops()).toEqual([-1, -1, 0]);
  press('ArrowDown');
  expect(document.activeElement).toBe(radios()[0]);
  press('ArrowLeft');
  expect(document.activeElement).toBe(radios()[2]);
  press('ArrowUp');
  press('ArrowUp');
  expect(document.activeElement).toBe(radios()[2]);
  expect(pick).not.toHaveBeenCalled();
  act(() => radios()[2].blur());
  expect(stops()).toEqual([0, -1, -1]);
});

it('vẽ lại mà điểm Tab không đổi thì không ghi tabindex, để nút bị ẩn chưa mất tiêu điểm', async () => {
  await render(0);
  radios()[1].focus();
  let writes = 0;
  const observer = new MutationObserver(records => { writes += records.length; });
  observer.observe(host, { subtree: true, attributes: true, attributeFilter: ['tabindex'] });
  await render(1);
  expect(writes + observer.takeRecords().length).toBe(0);
  observer.disconnect();
});

it('bỏ qua phím khi đang ghép chữ hoặc kèm phím tổ hợp', async () => {
  await render(0);
  radios()[0].focus();
  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { ctrlKey: true }, { altKey: true }, { shiftKey: true }]) {
    expect(press('ArrowRight', extra)).toBe(false);
  }
  expect(press('1')).toBe(false);
  expect(document.activeElement).toBe(radios()[0]);
});
