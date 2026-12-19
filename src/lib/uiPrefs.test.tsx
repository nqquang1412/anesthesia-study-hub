import { invoke } from '@tauri-apps/api/core';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FsrsForecastChart } from '../features/dashboard/DashboardCharts';
import { AndroidGoalContext, useUiPrefs } from './uiPrefs';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }));
const listeners = new Set<(event: { payload: unknown }) => void>();
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, callback: (event: { payload: unknown }) => void) => {
    if (name !== 'ui-prefs-changed') throw Error('unexpected event');
    listeners.add(callback);
    return () => listeners.delete(callback);
  },
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ipc = vi.mocked(invoke);
const goalKey = 'ash.dashboard.dailyReviewGoal.v1';
const file = { version: 1, exists: true, corrupt: false, sequence: 0 };
const sequence = expect.any(Number);
let root: Root;
let container: HTMLDivElement;
let prefs: ReturnType<typeof useUiPrefs>;

function Harness() {
  prefs = useUiPrefs();
  return (
    <AndroidGoalContext.Provider value={prefs.androidGoal}>
      <FsrsForecastChart buckets={[{
        dayOffset: 0, dateYmd: '2026-12-18', labelShort: 'Hôm nay',
        qbankDue: 20, flashcardDue: 5, totalDue: 25, isToday: true,
      }]} overdueCount={0} />
      {prefs.notice}
    </AndroidGoalContext.Provider>
  );
}

async function mount(key = 0) {
  await act(async () => { root.render(<StrictMode><Harness key={key} /></StrictMode>); });
}

beforeEach(() => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
  ipc.mockReset();
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  expect(listeners.size).toBe(0);
  vi.restoreAllMocks();
  localStorage.clear();
});

it('Android chỉ di trú các khóa hợp lệ một lần qua StrictMode và lần mở lại', async () => {
  localStorage.setItem('ash-color-scheme', 'light');
  localStorage.setItem('ash-surface-mode', 'bad');
  localStorage.setItem('ash-reading-serif', 'false');
  localStorage.setItem(goalKey, ' 20 ');
  const patch = { colorScheme: 'light', readingSerif: false, dailyReviewGoal: 20 };
  ipc.mockResolvedValueOnce({ ...file, exists: false }).mockResolvedValue({ ...file, ...patch });
  await mount();
  await mount(1);
  expect(ipc.mock.calls).toEqual([
    ['ui_prefs_get'], ['ui_prefs_set', { patch: {}, initial: patch, sequence }], ['ui_prefs_get'],
  ]);
});

it('không gửi mặc định khi mọi khóa cũ đều thiếu hoặc không hợp lệ', async () => {
  localStorage.setItem('ash-reading-serif', 'yes');
  localStorage.setItem(goalKey, '1e3');
  ipc.mockResolvedValueOnce({ ...file, exists: false }).mockResolvedValueOnce(file);
  await mount();
  expect(ipc).toHaveBeenLastCalledWith('ui_prefs_set', { patch: {}, initial: {}, sequence });
});

it('render từ cache rồi áp dụng tệp, kể cả khi dashboard đã mount, không ghi ngược mặc định', async () => {
  localStorage.setItem('ash-color-scheme', 'light');
  localStorage.setItem('ash-reading-serif', 'true');
  localStorage.setItem(goalKey, '7');
  let resolve!: (value: unknown) => void;
  ipc.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await mount();
  expect(prefs.colorScheme).toBe('light');
  expect(container.textContent).toContain('Mục tiêu 7 mục/ngày');
  await act(async () => resolve({
    ...file, colorScheme: 'dark', readingSerif: false, surfaceMode: 'uniform', dailyReviewGoal: 19,
  }));
  expect(prefs).toMatchObject({ colorScheme: 'dark', surfaceMode: 'uniform', readingSerif: false });
  expect(container.textContent).toContain('Mục tiêu 19 mục/ngày');
  expect(localStorage.getItem('ash-color-scheme')).toBe('dark');
  expect(localStorage.getItem('ash-surface-mode')).toBe('uniform');
  expect(localStorage.getItem('ash-reading-serif')).toBe('false');
  expect(localStorage.getItem(goalKey)).toBe('19');
  expect(ipc.mock.calls).toEqual([['ui_prefs_get']]);
  const click = async (label: string) => act(async () => {
    Array.from(container.querySelectorAll('button')).find(b => b.textContent === label)!.click();
  });
  await click('Sửa mục tiêu');
  ipc.mockResolvedValueOnce(file);
  await click('Bỏ mục tiêu');
  expect(ipc).toHaveBeenLastCalledWith('ui_prefs_set', { patch: { dailyReviewGoal: null }, sequence });
  expect(localStorage.getItem(goalKey)).toBeNull();
  localStorage.setItem(goalKey, '19');
  ipc.mockResolvedValueOnce(file);
  await mount(1);
  expect(container.textContent).toContain('Đặt mục tiêu');
  expect(localStorage.getItem(goalKey)).toBeNull();
});

it('gửi ngay từng thay đổi trước khi GET trả về và giữ thao tác mới sau lỗi ghi', async () => {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  let finishSecond!: (value: unknown) => void;
  ipc.mockReturnValueOnce(new Promise(done => { resolve = done; }))
    .mockImplementationOnce(() => new Promise((_, fail) => { reject = fail; }))
    .mockImplementationOnce(() => new Promise(done => { finishSecond = done; }));
  await mount();
  let saved!: Promise<void>;
  await act(async () => {
    void prefs.save({ colorScheme: 'light' });
    saved = prefs.save({ readingSerif: true });
  });
  expect(prefs.colorScheme).toBe('light');
  await act(async () => resolve({ ...file, colorScheme: 'dark', surfaceMode: 'uniform' }));
  expect(prefs).toMatchObject({ colorScheme: 'light', surfaceMode: 'uniform', readingSerif: true });
  expect(localStorage.getItem('ash-color-scheme')).toBe('light');
  expect(ipc.mock.calls).toEqual([
    ['ui_prefs_get'],
    ['ui_prefs_set', { patch: { colorScheme: 'light' }, initial: {}, sequence }],
    ['ui_prefs_set', { patch: { readingSerif: true }, initial: {}, sequence }],
  ]);
  await act(async () => {
    finishSecond({ ...file, readingSerif: true, surfaceMode: 'uniform' });
    reject(Error('write failed'));
    await saved;
  });
  expect(container.textContent).toContain('Không lưu được');
  expect(container.textContent).not.toMatch(/đã lưu/i);
});

it('không di trú khi tệp hỏng hoặc đọc IPC lỗi', async () => {
  ipc.mockResolvedValueOnce({ ...file, corrupt: true }).mockRejectedValueOnce(Error('read failed'));
  await mount();
  expect(prefs.notice).toContain('bị hỏng');
  await mount(1);
  expect(prefs.notice).toContain('Không đọc được');
  expect(ipc.mock.calls).toEqual([['ui_prefs_get'], ['ui_prefs_get']]);
});

it('GET cũ về sau khi mở lại không được di trú đè lên phiên mới', async () => {
  localStorage.setItem(goalKey, '20');
  let complete!: (value: unknown) => void;
  ipc.mockReturnValueOnce(new Promise(done => { complete = done; }))
    .mockResolvedValueOnce({ ...file, dailyReviewGoal: 30 });
  await mount();
  await mount(1);
  await act(async () => complete({ ...file, exists: false }));
  expect(ipc.mock.calls).toEqual([['ui_prefs_get'], ['ui_prefs_get']]);
  expect(localStorage.getItem(goalKey)).toBe('30');
});

it('lỗi di trú vẫn giữ cache và cho phép lưu thay đổi sau đó', async () => {
  localStorage.setItem('ash-surface-mode', 'uniform');
  ipc.mockResolvedValueOnce({ ...file, exists: false }).mockRejectedValueOnce(Error('write failed'));
  await mount();
  expect(prefs.surfaceMode).toBe('uniform');
  expect(prefs.notice).toContain('Không lưu được');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  ipc.mockResolvedValueOnce({ ...file, surfaceMode: 'hybrid' });
  await act(async () => prefs.save({ surfaceMode: 'hybrid' }));
  expect(prefs.surfaceMode).toBe('hybrid');
  expect(ipc).toHaveBeenLastCalledWith('ui_prefs_set', {
    patch: { surfaceMode: 'hybrid' }, initial: { surfaceMode: 'uniform' }, sequence,
  });
});

it('di trú lỗi rồi đổi theme thành công vẫn giữ mục tiêu 20 khi mở lại', async () => {
  localStorage.setItem(goalKey, '20');
  let disk = { ...file, exists: false };
  ipc.mockResolvedValueOnce(disk).mockRejectedValueOnce(Error('write failed'))
    .mockImplementation(async (command, args) => {
      if (command === 'ui_prefs_set') {
        const { patch, initial, sequence } = args as { patch: object; initial: object; sequence: number };
        disk = { ...disk, ...(!disk.exists && initial), ...patch, sequence, exists: true };
      }
      return disk;
    });
  await mount();
  expect(prefs.notice).toContain('Không lưu được');
  expect(localStorage.getItem(goalKey)).toBe('20');
  await act(async () => prefs.save({ colorScheme: 'light' }));
  expect(disk).toMatchObject({ colorScheme: 'light', dailyReviewGoal: 20 });
  localStorage.clear();
  await mount(1);
  expect(prefs).toMatchObject({ colorScheme: 'light', dailyReviewGoal: 20 });
  expect(localStorage.getItem(goalKey)).toBe('20');
});

it('gửi mọi patch trước unmount khi Back nhanh, không đợi IPC trước', async () => {
  const replies: Array<(value: unknown) => void> = [];
  ipc.mockResolvedValueOnce(file).mockImplementation(() => new Promise(done => replies.push(done)));
  await mount();
  const changes = [{ readingSerif: true }, { colorScheme: 'light' }, { colorScheme: 'dark' }] as const;
  const writes: Promise<void>[] = [];
  act(() => {
    for (const patch of changes) writes.push(prefs.save(patch));
    expect(ipc.mock.calls.slice(1)).toEqual(changes.map(patch => ['ui_prefs_set', { patch, sequence }]));
    root.render(null);
  });
  const ids = ipc.mock.calls.slice(1).map(([, args]) => (args as { sequence: number }).sequence);
  expect(ids[0]).toBeLessThan(ids[1]);
  expect(ids[1]).toBeLessThan(ids[2]);
  for (const reply of replies.reverse()) reply(file);
  await Promise.all(writes);
  expect(localStorage.getItem('ash-color-scheme')).toBe('dark');
});

it('GET phiên B vượt SET bỏ mục tiêu của A rồi di trú sau SET, không khôi phục 20', async () => {
  localStorage.setItem(goalKey, '20');
  let disk: typeof file & { dailyReviewGoal?: number } = { ...file, exists: false };
  const writes: Array<() => void> = [];
  ipc.mockImplementation((command, args) => {
    if (command === 'ui_prefs_get') return Promise.resolve({ ...disk });
    return new Promise(done => writes.push(() => {
      const { initial, patch } = args as { initial: object; patch: { dailyReviewGoal?: number | null } };
      if (!disk.exists) disk = { ...file, ...initial };
      if (patch.dailyReviewGoal === null) delete disk.dailyReviewGoal;
      else if (patch.dailyReviewGoal !== undefined) disk.dailyReviewGoal = patch.dailyReviewGoal;
      done({ ...disk });
    }));
  });
  // A rời màn hình trước cả phản hồi GET. Cache chỉ được xóa khi SET thành công.
  let getA!: (dto: unknown) => void;
  ipc.mockReturnValueOnce(new Promise(done => { getA = done; }));
  await mount();
  act(() => { void prefs.save({ dailyReviewGoal: null }); });
  await mount(1);
  expect(prefs.dailyReviewGoal).toBe(20);
  const initial = { dailyReviewGoal: 20 };
  expect(ipc.mock.calls).toEqual([
    ['ui_prefs_get'], ['ui_prefs_set', { patch: { dailyReviewGoal: null }, initial, sequence }],
    ['ui_prefs_get'], ['ui_prefs_set', { patch: {}, initial, sequence }],
  ]);
  await act(async () => { getA(disk); writes[0](); });
  expect(localStorage.getItem(goalKey)).toBe('20');
  await act(async () => writes[1]());
  expect(disk.dailyReviewGoal).toBeUndefined();
  expect(prefs.dailyReviewGoal).toBeNull();
  expect(localStorage.getItem(goalKey)).toBeNull();
  expect(container.textContent).toContain('Đặt mục tiêu');
  await mount(2);
  expect(prefs.dailyReviewGoal).toBeNull();
});

it.each([true, false])('B di trú 20 trước khi A bỏ mục tiêu, đồng bộ cảnh báo khi có sự kiện = %s', async (emit) => {
  localStorage.setItem(goalKey, '20');
  let clearA!: (dto: unknown) => void;
  let staleB!: (dto: unknown) => void;
  const missing = { ...file, exists: false, revision: 1 };
  const migrated = { ...file, dailyReviewGoal: 20, revision: 3 };
  const cleared = { ...file, revision: 5, sequence: 2 };
  ipc.mockReturnValueOnce(new Promise(() => {}))
    .mockImplementationOnce(() => new Promise(done => { clearA = done; }))
    .mockResolvedValueOnce(missing)
    .mockResolvedValueOnce(migrated)
    .mockImplementationOnce(() => new Promise(done => { staleB = done; }))
    .mockResolvedValueOnce({ ...cleared, revision: 6, colorScheme: 'light', readingSerif: true });
  await mount();
  act(() => { void prefs.save({ dailyReviewGoal: null }); });
  await mount(1);
  expect(listeners.size).toBe(1);
  expect(ipc.mock.calls[1]).toEqual(['ui_prefs_set', {
    initial: { dailyReviewGoal: 20 }, patch: { dailyReviewGoal: null }, sequence,
  }]);
  expect(ipc.mock.calls[3]).toEqual(['ui_prefs_set', {
    initial: { dailyReviewGoal: 20 }, patch: {}, sequence,
  }]);
  expect(container.textContent).toContain('Mục tiêu 20 mục/ngày');
  expect(container.textContent).toContain('Vượt 5 mục');
  act(() => { void prefs.save({ readingSerif: true }); });
  const assertCleared = () => {
    expect(prefs.dailyReviewGoal).toBeNull();
    expect(localStorage.getItem(goalKey)).toBeNull();
    expect(container.textContent).toContain('Đặt mục tiêu');
    expect(container.textContent).not.toMatch(/Mục tiêu 20|Vượt 5 mục/);
    expect(container.querySelector('[data-over]')).toBeNull();
  };
  await act(async () => {
    clearA(cleared);
    if (emit) listeners.forEach(listener => listener({ payload: cleared }));
  });
  if (emit) assertCleared();
  await act(async () => prefs.save({ colorScheme: 'light' }));
  assertCleared();
  await act(async () => {
    staleB({ ...migrated, revision: 4 });
    listeners.forEach(listener => listener({ payload: migrated }));
  });
  assertCleared();
  expect(prefs).toMatchObject({ colorScheme: 'light', readingSerif: true });
});

it('di trú đang chờ chỉ đi kèm trường vừa đổi và không khôi phục mục tiêu cũ', async () => {
  localStorage.setItem(goalKey, '20');
  const replies: Array<(value: unknown) => void> = [];
  ipc.mockResolvedValueOnce({ ...file, exists: false })
    .mockImplementation(() => new Promise(done => replies.push(done)));
  await mount();
  act(() => {
    void prefs.save({ dailyReviewGoal: 30 });
    void prefs.save({ readingSerif: true });
    void prefs.save({ colorScheme: 'light' });
  });
  const initial = { dailyReviewGoal: 20 };
  expect(ipc.mock.calls.slice(1)).toEqual([
    ['ui_prefs_set', { patch: {}, initial, sequence }],
    ['ui_prefs_set', { patch: { dailyReviewGoal: 30 }, initial, sequence }],
    ['ui_prefs_set', { patch: { readingSerif: true }, initial, sequence }],
    ['ui_prefs_set', { patch: { colorScheme: 'light' }, initial, sequence }],
  ]);
  await act(async () => {
    for (const reply of replies.reverse()) reply({ ...file, dailyReviewGoal: 30 });
  });
  expect(localStorage.getItem(goalKey)).toBe('30');
});

it('phản hồi di trú cũ không xóa giá trị mới chưa ghi được', async () => {
  localStorage.setItem(goalKey, '20');
  let complete!: (value: unknown) => void;
  ipc.mockResolvedValueOnce({ ...file, exists: false })
    .mockImplementationOnce(() => new Promise(done => { complete = done; }))
    .mockRejectedValueOnce(Error('write failed'))
    .mockResolvedValueOnce({ ...file, dailyReviewGoal: 30 });
  await mount();
  await act(async () => prefs.save({ dailyReviewGoal: 30 }));
  await act(async () => complete({ ...file, dailyReviewGoal: 20 }));
  await act(async () => prefs.save({ colorScheme: 'light' }));
  expect(ipc).toHaveBeenLastCalledWith('ui_prefs_set', {
    patch: { dailyReviewGoal: 30, colorScheme: 'light' }, sequence,
  });
});

it('không xóa mục tiêu trong cache nếu lệnh bỏ mục tiêu thất bại hoặc trả muộn', async () => {
  let complete!: (value: unknown) => void;
  ipc.mockResolvedValueOnce({ ...file, dailyReviewGoal: 20 })
    .mockRejectedValueOnce(Error('write failed'))
    .mockImplementationOnce(() => new Promise(done => { complete = done; }))
    .mockResolvedValueOnce({ ...file, dailyReviewGoal: 30 });
  await mount();
  await act(async () => prefs.save({ dailyReviewGoal: null }));
  expect(localStorage.getItem(goalKey)).toBe('20');
  await act(async () => { void prefs.save({ dailyReviewGoal: null }); });
  expect(localStorage.getItem(goalKey)).toBe('20');
  await act(async () => prefs.save({ dailyReviewGoal: 30 }));
  await act(async () => complete(file));
  expect(localStorage.getItem(goalKey)).toBe('30');
});

it('Windows Tauri vẫn lưu bằng localStorage và không gọi IPC tùy chọn', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows NT 10.0');
  await mount();
  await act(async () => prefs.save({ colorScheme: 'light', surfaceMode: 'uniform', readingSerif: true }));
  expect(localStorage.getItem('ash-color-scheme')).toBe('light');
  expect(localStorage.getItem('ash-surface-mode')).toBe('uniform');
  expect(localStorage.getItem('ash-reading-serif')).toBe('true');
  expect(prefs.androidGoal).toBeNull();
  expect(ipc).not.toHaveBeenCalled();
});
