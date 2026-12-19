import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { invoke, createRoot, loadApp } = vi.hoisted(() => ({
  invoke: vi.fn(), createRoot: vi.fn(), loadApp: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke }));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ label: 'legacy-prefs' }) }));
vi.mock('react-dom/client', () => ({ createRoot }));
vi.mock('./App', () => {
  loadApp();
  return { App: () => null };
});

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  history.replaceState(null, '', '/index.html?ashLegacyPrefsExport=1');
});

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  history.replaceState(null, '', '/');
  expect(loadApp).not.toHaveBeenCalled();
  expect(createRoot).not.toHaveBeenCalled();
});

it('ashLegacyPrefsExport chỉ đọc tám khóa cho phép và gửi một SET, bỏ khóa sai kiểu', async () => {
  localStorage.setItem('ash-color-scheme', 'light');
  localStorage.setItem('ash-surface-mode', 'uniform');
  localStorage.setItem('ash-reading-serif', 'true');
  localStorage.setItem('ash.dashboard.dailyReviewGoal.v1', ' 20 ');
  localStorage.setItem('ash-pdf-reading-tone', 'false');
  localStorage.setItem('ash-osce-view-mode', '123');
  localStorage.setItem('ash.study.customPresets.v1', '{}');
  localStorage.setItem('ash.study.customPresets.v2', '{');
  localStorage.setItem('answers', '[1]');
  const read = vi.spyOn(Storage.prototype, 'getItem');
  const write = vi.spyOn(Storage.prototype, 'setItem');
  const remove = vi.spyOn(Storage.prototype, 'removeItem');
  await import('./main');
  expect(read.mock.calls.map(([key]) => key).sort()).toEqual([
    'ash-color-scheme', 'ash-surface-mode', 'ash-reading-serif', 'ash.dashboard.dailyReviewGoal.v1',
    'ash-pdf-reading-tone', 'ash-osce-view-mode', 'ash.study.customPresets.v1', 'ash.study.customPresets.v2',
  ].sort());
  expect(write).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
  expect(invoke.mock.calls).toEqual([['ui_prefs_set', {
    patch: {
      webview2LegacyMigration: 'done', colorScheme: 'light', surfaceMode: 'uniform',
      readingSerif: true, dailyReviewGoal: 20,
    },
    sequence: expect.any(Number),
  }]]);
});

it.each([false, true])('ashLegacyPrefsExport gửi empty khi không có giá trị hợp lệ, có khóa sai = %s', async invalid => {
  if (invalid) {
    localStorage.setItem('ash-color-scheme', 'system');
    localStorage.setItem('ash-surface-mode', '"uniform"');
    localStorage.setItem('ash-reading-serif', '1');
    localStorage.setItem('ash.dashboard.dailyReviewGoal.v1', '3.5');
    localStorage.setItem('ash.study.customPresets.v1', '[null, 1, {}]');
  }
  await import('./main');
  expect(invoke.mock.calls).toEqual([['ui_prefs_set', {
    patch: { webview2LegacyMigration: 'empty' }, sequence: expect.any(Number),
  }]]);
});

it('ashLegacyPrefsExport báo failed khi WebView chặn đọc, không gửi dữ liệu dở dang', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockReturnValueOnce('dark').mockImplementation(() => {
    throw Error('blocked');
  });
  await import('./main');
  expect(invoke.mock.calls).toEqual([['ui_prefs_set', {
    patch: { webview2LegacyMigration: 'failed' }, sequence: expect.any(Number),
  }]]);
});

it('cửa sổ di trú thiếu tham số không nạp ứng dụng hoặc gọi IPC', async () => {
  history.replaceState(null, '', '/');
  await import('./main');
  expect(invoke).not.toHaveBeenCalled();
});
