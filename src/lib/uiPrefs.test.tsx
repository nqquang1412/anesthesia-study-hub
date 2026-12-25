import indexHtml from '../../index.html?raw';
import { invoke } from '@tauri-apps/api/core';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FsrsForecastChart } from '../features/dashboard/DashboardCharts';
import { StudySetupPanel } from '../features/workbench/StudySetupPanel';
import { BUILTIN_STUDY_PRESETS, CUSTOM_STUDY_PRESETS_STORAGE_KEY } from '../features/workbench/studyPresets';
import { exportLegacyPrefs, UiPrefsContext, useUiPrefs } from './uiPrefs';
import { isSingleKeyShortcut } from './keyboard';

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
    <UiPrefsContext.Provider value={prefs.context}>
      <FsrsForecastChart buckets={[{
        dayOffset: 0, dateYmd: '2026-12-18', labelShort: 'Hôm nay',
        qbankDue: 20, flashcardDue: 5, totalDue: 25, isToday: true,
      }]} overdueCount={0} />
      {prefs.context?.windows && prefs.customStudyPresets && (
        <StudySetupPanel
          catalog={{ totalQuestions: 5, unansweredCount: 5, dueSrsCount: 0, incorrectCount: 0, flaggedCount: 0, modules: [] }}
          sessions={[]} practice={null} isLoading={false} isSubmitting={false} errorMessage={null}
          onStartSession={vi.fn()} onResumeOrOpenSession={vi.fn()} onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()} onClearError={vi.fn()}
        />
      )}
      {prefs.notice}
    </UiPrefsContext.Provider>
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
  delete (window as Window & { __ASH_STARTUP_THEME__?: unknown }).__ASH_STARTUP_THEME__;
  delete (window as Window & { __ASH_STARTUP_FONT_SCALE__?: unknown }).__ASH_STARTUP_FONT_SCALE__;
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

it.each(['Windows NT 10.0', 'Android 15'])('%s lưu phím tắt qua IPC, mở lại từ tệp v1 và bỏ qua phản hồi cũ', async ua => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
  const off = { ...file, singleKeyShortcuts: false, revision: 2 };
  const key = () => isSingleKeyShortcut(new KeyboardEvent('keydown', { key: '1' }), '1', document.body, false);
  ipc.mockResolvedValueOnce(file).mockResolvedValueOnce(off).mockResolvedValueOnce(off);
  await mount();
  expect(prefs.singleKeyShortcuts).toBe(true);
  expect(key()).toBe(true);
  await act(async () => prefs.save({ singleKeyShortcuts: false }));
  expect(ipc).toHaveBeenLastCalledWith('ui_prefs_set', { patch: { singleKeyShortcuts: false }, sequence });
  expect(key()).toBe(false);
  expect(localStorage.getItem('ash-single-key-shortcuts')).toBe(ua.startsWith('Windows') ? null : 'false');
  localStorage.clear();
  await mount(1);
  expect(prefs.singleKeyShortcuts).toBe(false);
  expect(key()).toBe(false);
  await act(async () => {
    for (const listener of listeners) listener({ payload: { ...file, singleKeyShortcuts: true, revision: 1 } });
  });
  expect(key()).toBe(false);
  ipc.mockResolvedValueOnce({ ...file, singleKeyShortcuts: true, revision: 3 });
  await act(async () => prefs.save({ singleKeyShortcuts: true }));
  expect(ipc).toHaveBeenLastCalledWith('ui_prefs_set', { patch: { singleKeyShortcuts: true }, sequence });
  expect(key()).toBe(true);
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

it('Windows nạp tệp v1 trước khi cho sửa, lưu qua IPC khi WebView2 chặn localStorage', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
  const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error('blocked'); });
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  const saved = {
    ...file, colorScheme: 'light', surfaceMode: 'uniform', readingSerif: true, dailyReviewGoal: 19,
    pdfReadingTone: 'night', osceViewMode: 'rubric', customStudyPresets: [],
  };
  let resolve!: (value: unknown) => void;
  ipc.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await mount();
  expect(prefs.ready).toBe(false);
  await act(async () => resolve(saved));
  expect(prefs.ready).toBe(true);
  expect(prefs.notice).toBeNull();
  expect(prefs).toMatchObject({ colorScheme: 'light', surfaceMode: 'uniform', readingSerif: true });
  expect(prefs.context).toMatchObject({ windows: true, pdfReadingTone: 'night', osceViewMode: 'rubric', customStudyPresets: [] });
  expect(container.textContent).toContain('Mục tiêu 19 mục/ngày');
  const patch = { colorScheme: 'dark', pdfReadingTone: 'sepia', osceViewMode: 'flow' } as const;
  ipc.mockResolvedValueOnce({ ...saved, ...patch });
  await act(async () => prefs.save(patch));
  const click = (label: string) => act(async () => {
    Array.from(container.querySelectorAll('button')).find(b => b.textContent === label)!.click();
  });
  await click('Sửa mục tiêu');
  ipc.mockResolvedValueOnce({ ...saved, ...patch, dailyReviewGoal: undefined });
  await click('Bỏ mục tiêu');
  expect(ipc.mock.calls).toEqual([
    ['ui_prefs_get'], ['ui_prefs_set', { patch, sequence }],
    ['ui_prefs_set', { patch: { dailyReviewGoal: null }, sequence }],
  ]);
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it.each(['empty', 'done'])('Windows không báo hoặc nhập lại từ hồ sơ mới khi có cờ %s', async marker => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows NT 10.0');
  ipc.mockResolvedValue({ ...file, webview2LegacyMigration: marker });
  localStorage.setItem(goalKey, '20');
  localStorage.setItem('ash-color-scheme', 'light');
  const read = vi.spyOn(Storage.prototype, 'getItem');
  await mount();
  expect(prefs.notice).toBeNull();
  expect(prefs).toMatchObject({ dailyReviewGoal: null, colorScheme: 'dark' });
  expect(read).not.toHaveBeenCalled();
  expect(ipc.mock.calls).toEqual([['ui_prefs_get']]);
});

it('Windows chỉ báo failed một lần, giữ tùy chọn đã có khi khởi động lại', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows NT 10.0');
  const failed = { ...file, webview2LegacyMigration: 'failed', dailyReviewGoal: 11 };
  ipc.mockResolvedValueOnce({ ...failed, migrationFailed: true }).mockResolvedValue(failed);
  await mount();
  expect(container.textContent).toContain('Không chuyển được tùy chọn giao diện cũ');
  expect(prefs.notice).toContain('mặc định');
  expect(prefs.dailyReviewGoal).toBe(11);
  await mount(1);
  expect(prefs.notice).toBeNull();
  expect(prefs.dailyReviewGoal).toBe(11);
  expect(ipc.mock.calls).toEqual([['ui_prefs_get'], ['ui_prefs_get']]);
});

it('Windows chỉ nhập tùy chọn hợp lệ, gộp mẫu v1 và v2, bỏ nội dung học', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows NT 10.0');
  const basic = { ...BUILTIN_STUDY_PRESETS[0], category: 'custom' };
  const advanced = { ...basic, id: 'p2', lessonExternalIds: ['L1'], pool: 'mastered' };
  localStorage.setItem(CUSTOM_STUDY_PRESETS_STORAGE_KEY, JSON.stringify([{ ...basic, answers: [1] }, {}]));
  localStorage.setItem('ash.study.customPresets.v2', JSON.stringify([advanced]));
  localStorage.setItem('ash-color-scheme', 'light');
  localStorage.setItem('ash-surface-mode', 'uniform');
  localStorage.setItem('ash-reading-serif', 'false');
  localStorage.setItem(goalKey, '20');
  localStorage.setItem('ash-osce-view-mode', 'rubric');
  localStorage.setItem('ash-pdf-reading-tone', 'sepia');
  localStorage.setItem('answers', '[1]');
  const initial = {
    colorScheme: 'light', surfaceMode: 'uniform', readingSerif: false, dailyReviewGoal: 20,
    osceViewMode: 'rubric', pdfReadingTone: 'sepia', customStudyPresets: [advanced, basic],
  };
  await exportLegacyPrefs();
  const patch = { ...initial, webview2LegacyMigration: 'done' };
  expect(ipc.mock.calls).toEqual([['ui_prefs_set', { patch, sequence }]]);
  localStorage.clear();
  ipc.mockResolvedValue({ ...file, ...patch });
  await mount();
  expect(prefs.notice).toBeNull();
  expect(prefs).toMatchObject(initial);
  const selectCustom = container.querySelector<HTMLButtonElement>('[aria-label="Phân loại mẫu đề"] button:last-child')!;
  expect(selectCustom.textContent).toBe('Của tôi (2)');
  await act(async () => selectCustom.click());
  await act(async () => container.querySelector<HTMLButtonElement>('.preset-delete')!.click());
  expect(ipc).toHaveBeenLastCalledWith('ui_prefs_set', { patch: { customStudyPresets: [basic] }, sequence });
  await act(async () => container.querySelector<HTMLButtonElement>('.preset-delete')!.click());
  expect(ipc).toHaveBeenLastCalledWith('ui_prefs_set', { patch: { customStudyPresets: [] }, sequence });
  expect(prefs.customStudyPresets).toEqual([]);
  expect(selectCustom.textContent).toBe('Của tôi (0)');
  expect(localStorage.length).toBe(0);
});

it('Windows không ghi đè khi đọc lỗi hoặc tệp hỏng, kể cả khi người dùng đổi giao diện', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows NT 10.0');
  ipc.mockRejectedValueOnce(Error('I/O')).mockResolvedValueOnce({ ...file, corrupt: true });
  await mount();
  expect(prefs.ready).toBe(true);
  expect(prefs.notice).toContain('Không đọc được');
  await act(async () => prefs.save({ readingSerif: true }));
  expect(prefs.notice).toContain('trong phiên này');
  await mount(1);
  expect(prefs.notice).toContain('bị hỏng');
  await act(async () => prefs.save({ colorScheme: 'light' }));
  expect(ipc.mock.calls).toEqual([['ui_prefs_get'], ['ui_prefs_get']]);
});

it('Windows báo lỗi di trú cả khi chưa thể ghi cờ và không lấy giá trị từ WebView mới', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows NT 10.0');
  localStorage.setItem(goalKey, '22');
  ipc.mockResolvedValueOnce({ ...file, exists: false, migrationFailed: true });
  await mount();
  expect(prefs.notice).toContain('Không lưu được kết quả di trú vào ui-prefs.json');
  expect(prefs.dailyReviewGoal).toBeNull();
  expect(prefs.ready).toBe(true);
  expect(ipc.mock.calls).toEqual([['ui_prefs_get']]);
});

it('Windows khởi tạo ngay giao diện từ __ASH_STARTUP_THEME__ cho phép, không nháy tối trước khi GET xong', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
  (window as Window & { __ASH_STARTUP_THEME__?: unknown }).__ASH_STARTUP_THEME__ = 'light';
  let resolve!: (value: unknown) => void;
  ipc.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await mount();
  expect(prefs.ready).toBe(false);
  expect(prefs.colorScheme).toBe('light');
  await act(async () => resolve({ ...file, colorScheme: 'light', surfaceMode: 'hybrid' }));
  expect(prefs.ready).toBe(true);
  expect(prefs.colorScheme).toBe('light');

  // Giá trị ngoài danh sách cho phép bị bỏ qua và rơi về dark mặc định.
  (window as Window & { __ASH_STARTUP_THEME__?: unknown }).__ASH_STARTUP_THEME__ = 'sepia';
  ipc.mockResolvedValueOnce({ ...file, exists: false });
  await mount(1);
  expect(prefs.colorScheme).toBe('dark');
});

it('Android ưu tiên __ASH_STARTUP_THEME__=dark từ Rust khi tệp hỏng, kể cả khi localStorage còn lưu light', async () => {
  localStorage.setItem('ash-color-scheme', 'light');
  (window as Window & { __ASH_STARTUP_THEME__?: unknown }).__ASH_STARTUP_THEME__ = 'dark';
  ipc.mockResolvedValueOnce({ ...file, corrupt: true });
  await mount();
  expect(prefs.colorScheme).toBe('dark');
  expect(prefs.notice).toContain('bị hỏng');
});

it('nâng cấp từ bản cũ chọn Ivory chưa có ui-prefs.json: thoát sớm trước khi ghi rồi mở lại vẫn giữ Ivory ở mọi bước', async () => {
  localStorage.setItem('ash-color-scheme', 'light');
  // Rust không bơm __ASH_STARTUP_THEME__ khi tệp ui-prefs.json thiếu.
  delete (window as Window & { __ASH_STARTUP_THEME__?: unknown }).__ASH_STARTUP_THEME__;

  // Lần mở 1: di trú chưa kịp ghi thì thoát sớm.
  ipc.mockResolvedValueOnce({ ...file, exists: false }).mockReturnValueOnce(new Promise(() => {}));
  await mount();
  expect(prefs.colorScheme).toBe('light');
  expect(ipc).toHaveBeenLastCalledWith('ui_prefs_set', { patch: {}, initial: { colorScheme: 'light' }, sequence });
  await act(async () => { root.render(null); });
  expect(localStorage.getItem('ash-color-scheme')).toBe('light');

  // Lần mở 2: vẫn chưa có ui-prefs.json, mở lên vẫn Ivory ngay lập tức và hoàn tất di trú.
  ipc.mockResolvedValueOnce({ ...file, exists: false }).mockResolvedValueOnce({ ...file, colorScheme: 'light' });
  await mount(1);
  expect(prefs.colorScheme).toBe('light');
  expect(localStorage.getItem('ash-color-scheme')).toBe('light');
});

it.each([
  ['light', 'dark'],
  ['dark', 'light'],
] as const)('đổi giao diện %s -> %s rồi tải lại trang: giá trị trong phiên thắng __ASH_STARTUP_THEME__ cũ và không sống qua lần mở sau', async (initial, next) => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
  (window as Window & { __ASH_STARTUP_THEME__?: unknown }).__ASH_STARTUP_THEME__ = initial;
  ipc.mockResolvedValueOnce({ ...file, colorScheme: initial }).mockResolvedValueOnce({ ...file, colorScheme: next });
  await mount();
  expect(prefs.colorScheme).toBe(initial);
  await act(async () => prefs.save({ colorScheme: next }));
  expect(prefs.colorScheme).toBe(next);
  expect(sessionStorage.getItem('ash-session-theme')).toBe(next);

  // Mô phỏng F5/reload: WebView chạy lại __ASH_STARTUP_THEME__ cũ, sessionStorage phải thắng ngay trước khi GET xong.
  let resolveReload!: (value: unknown) => void;
  ipc.mockReturnValueOnce(new Promise(done => { resolveReload = done; }));
  await mount(1);
  expect(prefs.ready).toBe(false);
  expect(prefs.colorScheme).toBe(next);
  await act(async () => resolveReload({ ...file, colorScheme: next }));
  expect(prefs.colorScheme).toBe(next);

  // Lần mở app sau: sessionStorage sạch, giá trị từ cửa sổ mới quyết định.
  sessionStorage.clear();
  (window as Window & { __ASH_STARTUP_THEME__?: unknown }).__ASH_STARTUP_THEME__ = initial;
  ipc.mockResolvedValueOnce({ ...file, colorScheme: initial });
  await mount(2);
  expect(prefs.colorScheme).toBe(initial);
});

it('đoạn script khởi động trong index.html ưu tiên đúng sessionStorage -> __ASH_STARTUP_THEME__ -> localStorage và chặn giá trị lạ', () => {
  const match = indexHtml.match(/<script>([\s\S]*?)<\/script>/);
  expect(match?.[1]).toBeTruthy();
  const inlineScript = match![1];

  const run = (opts: {
    session?: string | null;
    injected?: unknown;
    local?: string | null;
    blockSession?: boolean;
    blockLocal?: boolean;
  }) => {
    vi.restoreAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    let meta = document.querySelector('meta[name="color-scheme"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'color-scheme');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', 'dark');
    if (opts.session != null) sessionStorage.setItem('ash-session-theme', opts.session);
    if (opts.local != null) localStorage.setItem('ash-color-scheme', opts.local);
    if (opts.injected === undefined) {
      delete (window as Window & { __ASH_STARTUP_THEME__?: unknown }).__ASH_STARTUP_THEME__;
    } else {
      (window as Window & { __ASH_STARTUP_THEME__?: unknown }).__ASH_STARTUP_THEME__ = opts.injected;
    }
    if (opts.blockSession || opts.blockLocal) {
      const orig = Storage.prototype.getItem;
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key: string) {
        if (opts.blockSession && this === sessionStorage) throw Error('session blocked');
        if (opts.blockLocal && this === localStorage) throw Error('local blocked');
        return orig.call(this, key);
      });
    }
    new Function(inlineScript)();
    return {
      meta: meta.getAttribute('content'),
      dataTheme: document.documentElement.getAttribute('data-theme'),
    };
  };

  // Đổi giao diện trong phiên rồi tải lại (hai chiều): sessionStorage thắng __ASH_STARTUP_THEME__ cũ.
  expect(run({ session: 'dark', injected: 'light', local: 'light' })).toEqual({ meta: 'dark', dataTheme: 'dark' });
  expect(run({ session: 'light', injected: 'dark', local: 'dark' })).toEqual({ meta: 'light', dataTheme: 'light' });
  // Lần mở bình thường: __ASH_STARTUP_THEME__ thắng localStorage cũ (kể cả tệp hỏng ép dark).
  expect(run({ injected: 'light', local: 'dark' })).toEqual({ meta: 'light', dataTheme: 'light' });
  expect(run({ injected: 'dark', local: 'light' })).toEqual({ meta: 'dark', dataTheme: 'dark' });
  // Tệp thiếu (không bơm __ASH_STARTUP_THEME__): giữ localStorage của bản cũ hoặc mặc định dark.
  expect(run({ local: 'light' })).toEqual({ meta: 'light', dataTheme: 'light' });
  expect(run({})).toEqual({ meta: 'dark', dataTheme: null });
  // Giá trị lạ bị loại ở từng tầng và rơi sang tầng hợp lệ tiếp theo (hoặc mặc định dark).
  expect(run({ session: 'sepia', injected: 'light', local: 'dark' })).toEqual({ meta: 'light', dataTheme: 'light' });
  expect(run({ session: 'bad', injected: 'light";alert(1)', local: 'light' })).toEqual({ meta: 'light', dataTheme: 'light' });
  expect(run({ session: 'system', injected: 123, local: 'ivory' })).toEqual({ meta: 'dark', dataTheme: null });
  // WebView chặn sessionStorage/localStorage vẫn đọc được __ASH_STARTUP_THEME__.
  expect(run({ injected: 'light', blockSession: true, blockLocal: true })).toEqual({ meta: 'light', dataTheme: 'light' });
});

it('Windows áp cỡ chữ 100–200% trước khi GET xong, lưu bền qua IPC, kẹp giá trị và Android không đổi', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
  (window as Window & { __ASH_STARTUP_FONT_SCALE__?: unknown }).__ASH_STARTUP_FONT_SCALE__ = 150;
  let resolve!: (value: unknown) => void;
  ipc.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await mount();
  expect(prefs.ready).toBe(false);
  expect(prefs.uiFontScale).toBe(150);
  expect(document.documentElement.style.fontSize).toBe('150%');

  await act(async () => resolve({ ...file, uiFontScale: 150 }));
  expect(prefs.ready).toBe(true);
  expect(document.documentElement.style.fontSize).toBe('150%');

  // Lưu mức 200% (vượt biên 250 bị kẹp về 200) và cập nhật sessionStorage.
  ipc.mockResolvedValueOnce({ ...file, uiFontScale: 200, revision: 2 });
  await act(async () => prefs.save({ uiFontScale: 250 }));
  expect(ipc).toHaveBeenLastCalledWith('ui_prefs_set', { patch: { uiFontScale: 200 }, sequence });
  expect(prefs.uiFontScale).toBe(200);
  expect(document.documentElement.style.fontSize).toBe('200%');
  expect(sessionStorage.getItem('ash-session-font-scale')).toBe('200');

  // Tải lại trong phiên: sessionStorage (200) thắng __ASH_STARTUP_FONT_SCALE__ cũ (150).
  let resolveReload!: (value: unknown) => void;
  ipc.mockReturnValueOnce(new Promise(done => { resolveReload = done; }));
  await mount(1);
  expect(prefs.ready).toBe(false);
  expect(prefs.uiFontScale).toBe(200);
  expect(document.documentElement.style.fontSize).toBe('200%');
  await act(async () => resolveReload({ ...file, uiFontScale: 100, revision: 3 }));
  expect(prefs.uiFontScale).toBe(100);
  expect(document.documentElement.style.fontSize).toBe('');

  // Android không bao giờ đổi documentElement.style.fontSize.
  sessionStorage.setItem('ash-session-font-scale', '175');
  (window as Window & { __ASH_STARTUP_FONT_SCALE__?: unknown }).__ASH_STARTUP_FONT_SCALE__ = 175;
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
  ipc.mockResolvedValueOnce({ ...file, uiFontScale: 175, revision: 4 });
  await mount(2);
  expect(prefs.uiFontScale).toBe(100);
  expect(document.documentElement.style.fontSize).toBe('');
});

it('script khởi động index.html áp cỡ chữ Windows trước lần vẽ đầu, bỏ qua giá trị lạ và bỏ qua trên Android', () => {
  const match = indexHtml.match(/<script>([\s\S]*?)<\/script>/);
  expect(match?.[1]).toBeTruthy();
  const inlineScript = match![1];

  const run = (opts: { ua: string; session?: string | null; injected?: unknown }) => {
    vi.restoreAllMocks();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(opts.ua);
    sessionStorage.clear();
    localStorage.clear();
    document.documentElement.style.fontSize = '';
    if (opts.session != null) sessionStorage.setItem('ash-session-font-scale', opts.session);
    if (opts.injected === undefined) {
      delete (window as Window & { __ASH_STARTUP_FONT_SCALE__?: unknown }).__ASH_STARTUP_FONT_SCALE__;
    } else {
      (window as Window & { __ASH_STARTUP_FONT_SCALE__?: unknown }).__ASH_STARTUP_FONT_SCALE__ = opts.injected;
    }
    new Function(inlineScript)();
    return document.documentElement.style.fontSize;
  };

  expect(run({ ua: 'Windows NT 10.0', injected: 150 })).toBe('150%');
  expect(run({ ua: 'Windows NT 10.0', session: '200', injected: 125 })).toBe('200%');
  expect(run({ ua: 'Windows NT 10.0', injected: 100 })).toBe('');
  expect(run({ ua: 'Windows NT 10.0', session: '100', injected: 175 })).toBe('');
  expect(run({ ua: 'Windows NT 10.0', session: '99', injected: 150 })).toBe('150%');
  expect(run({ ua: 'Windows NT 10.0', session: '250', injected: '150;alert(1)' })).toBe('');
  expect(run({ ua: 'Windows NT 10.0', injected: 125.5 })).toBe('');
  expect(run({ ua: 'Android 15', session: '200', injected: 200 })).toBe('');
});

it('#164 · Windows đặt lại ui-prefs.json hỏng về mặc định, mở khóa lưu ngay và Android không bị chặn', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
  ipc
    .mockResolvedValueOnce({ ...file, corrupt: true, revision: 1 })
    .mockResolvedValueOnce({ ...file, exists: true, corrupt: false, webview2LegacyMigration: 'empty', revision: 2, sequence: 100 })
    .mockResolvedValueOnce({ ...file, exists: true, corrupt: false, colorScheme: 'light', revision: 3, sequence: 101 });

  await mount();
  const winPrefs = prefs as ReturnType<typeof useUiPrefs> & {
    corruptBlocked?: boolean;
    resetCorruptPrefs?: () => Promise<boolean>;
  };
  expect(winPrefs.corruptBlocked).toBe(true);
  expect(winPrefs.context.corruptBlocked).toBe(true);
  expect(typeof winPrefs.resetCorruptPrefs).toBe('function');

  // Chỉnh tạm trong phiên khi tệp đang hỏng không gọi ui_prefs_set.
  await act(async () => prefs.save({ colorScheme: 'light', uiFontScale: 150, dailyReviewGoal: 25 }));
  expect(prefs.colorScheme).toBe('light');
  expect(prefs.uiFontScale).toBe(150);
  expect(ipc.mock.calls).toEqual([['ui_prefs_get']]);

  // Đặt lại: gọi ui_prefs_reset, đưa toàn bộ tùy chọn về mặc định và cho phép lưu ngay.
  let ok = false;
  await act(async () => {
    ok = await (prefs as typeof winPrefs).resetCorruptPrefs!();
  });
  expect(ok).toBe(true);
  expect(ipc.mock.calls[1]).toEqual(['ui_prefs_reset', { sequence }]);
  expect((prefs as typeof winPrefs).corruptBlocked).toBe(false);
  expect(prefs.colorScheme).toBe('dark');
  expect(prefs.uiFontScale).toBe(100);
  expect(prefs.dailyReviewGoal).toBeNull();
  expect(document.documentElement.style.fontSize).toBe('');

  await act(async () => prefs.save({ colorScheme: 'light' }));
  expect(ipc.mock.calls[2]).toEqual(['ui_prefs_set', { patch: { colorScheme: 'light' }, sequence }]);

  // Lỗi I/O khi đọc trên Windows không bật corruptBlocked.
  ipc.mockRejectedValueOnce(Error('permission denied'));
  await mount(1);
  expect((prefs as typeof winPrefs).corruptBlocked).toBe(false);

  // Android: tệp hỏng không chặn lưu và không bật corruptBlocked.
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
  ipc
    .mockResolvedValueOnce({ ...file, corrupt: true, revision: 1 })
    .mockResolvedValueOnce({ ...file, corrupt: false, colorScheme: 'light', revision: 2 });
  await mount(2);
  expect((prefs as typeof winPrefs).corruptBlocked).toBe(false);
  await act(async () => prefs.save({ colorScheme: 'light' }));
  expect(ipc).toHaveBeenLastCalledWith('ui_prefs_set', { patch: { colorScheme: 'light' }, sequence });
});

it('#164 · ui_prefs_set đang bay lúc đặt lại không ghi đè sai mặc định hoặc hiện lỗi lưu cũ', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
  let rejectInFlightSet!: (err: Error) => void;
  ipc
    .mockResolvedValueOnce({ ...file, colorScheme: 'dark', revision: 1, sequence: 1 })
    .mockImplementationOnce(() => new Promise((_, fail) => { rejectInFlightSet = fail; }))
    .mockResolvedValueOnce({ ...file, exists: true, corrupt: false, webview2LegacyMigration: 'empty', revision: 3, sequence: 999 });

  await mount();
  const winPrefs = prefs as ReturnType<typeof useUiPrefs> & {
    resetCorruptPrefs?: () => Promise<boolean>;
  };
  let setPromise!: Promise<void>;
  await act(async () => {
    setPromise = prefs.save({ colorScheme: 'light', dailyReviewGoal: 20 });
  });
  expect(ipc.mock.calls[1]?.[0]).toBe('ui_prefs_set');

  // Sự kiện tệp hỏng đến trong lúc SET đang bay, rồi người dùng đặt lại.
  await act(async () => {
    for (const listener of listeners) {
      listener({ payload: { ...file, corrupt: true, revision: 2, sequence: 1 } });
    }
  });
  await act(async () => {
    await winPrefs.resetCorruptPrefs!();
  });
  expect(prefs.colorScheme).toBe('dark');
  expect(prefs.dailyReviewGoal).toBeNull();

  // SET cũ thất bại sau khi đặt lại không được báo lỗi lưu hay khôi phục giá trị cũ.
  await act(async () => {
    rejectInFlightSet(Error('corrupt'));
    await setPromise;
  });
  expect(prefs.colorScheme).toBe('dark');
  expect(prefs.dailyReviewGoal).toBeNull();
  expect(prefs.notice).not.toContain('Không lưu được');
});
