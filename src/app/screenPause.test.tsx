import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { __resetStoreGenerationForTest, invalidateStoreGeneration } from '../lib/storeGeneration';
import { screenPause, useScreenChange } from './screenPause';

const host = (ua: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
let hidden = false;
const setHidden = (value: boolean) => {
  hidden = value;
  document.dispatchEvent(new Event('visibilitychange'));
};
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  __resetStoreGenerationForTest();
});

it.each([[0, 100], [60, 40], [99.5, 1], [100, 0], [900, 0]])(
  'Android: IPC đã mất %f ms thì chỉ chờ thêm %i ms', async (spent, wait) => {
    host('Android 16');
    const done = vi.fn();
    void screenPause(performance.now() - spent).then(done);
    if (wait > 0) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(done).not.toHaveBeenCalled();
    }
    await vi.advanceTimersByTimeAsync(wait > 0 ? 1 : 0);
    expect(done).toHaveBeenCalledExactlyOnceWith(true);
    expect(vi.getTimerCount()).toBe(0);
  });

it.each([
  ['ẩn app', () => setHidden(true)],
  ['đổi kho', () => { invalidateStoreGeneration(); }],
])('Android: %s thì thôi chờ ngay và báo không đổi màn', async (_, leave) => {
  host('Android 16');
  const done = vi.fn();
  void screenPause(performance.now()).then(done);
  leave();
  await vi.advanceTimersByTimeAsync(0);
  expect(done).toHaveBeenCalledExactlyOnceWith(false);
  expect(vi.getTimerCount()).toBe(0);
});

it('Windows: không đặt đồng hồ, đổi màn ngay trong lần bấm', async () => {
  host('Windows NT 10.0');
  const done = vi.fn();
  void screenPause(performance.now()).then(done);
  await Promise.resolve();
  expect(done).toHaveBeenCalledExactlyOnceWith(true);
  expect(vi.getTimerCount()).toBe(0);
  const { press, change, unmount } = await mountChange();
  press();
  expect(change).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  await unmount();
});

async function mountChange() {
  const change = vi.fn();
  let press!: () => void;
  function Screen({ place }: { place: string }) {
    const run = useScreenChange(place);
    press = () => run(change);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const go = (place: string) => act(async () => root.render(<Screen place={place} />));
  await go('a');
  return { press: () => press(), change, go, unmount: () => act(async () => root.unmount()) };
}

it('Android: bấm đúp chỉ đổi màn một lần, sau 100 ms', async () => {
  host('Android 16');
  const { press, change, unmount } = await mountChange();
  press();
  await vi.advanceTimersByTimeAsync(50);
  press();
  await vi.advanceTimersByTimeAsync(49);
  expect(change).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(500);
  expect(change).toHaveBeenCalledOnce();
  press();
  await vi.advanceTimersByTimeAsync(100);
  expect(change).toHaveBeenCalledTimes(2);
  await unmount();
});

it.each(['sang chỗ khác', 'gỡ màn', 'ẩn app'])('Android: %s trong lúc chờ thì không đổi màn', async (how) => {
  host('Android 16');
  const { press, change, go, unmount } = await mountChange();
  press();
  if (how === 'sang chỗ khác') await go('b');
  else if (how === 'gỡ màn') await unmount();
  else setHidden(true);
  await vi.advanceTimersByTimeAsync(500);
  expect(change).not.toHaveBeenCalled();
  if (how !== 'gỡ màn') await unmount();
});
