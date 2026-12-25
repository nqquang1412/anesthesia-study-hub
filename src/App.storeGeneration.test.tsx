import { act, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: vi.fn(() => false),
  invoke: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('./lib/tauriApi', () => ({
  ashApi: {
    studyListSessions: vi.fn(async () => []),
    practiceGetSession: vi.fn(async () => null),
    libraryListBooks: vi.fn(async () => []),
    qbankSearchFts: vi.fn(async () => []),
    resourceSearch: vi.fn(async () => []),
    dashboardGetSnapshot: vi.fn(),
    srsGetQueueCounts: vi.fn(),
    syncGetStatus: vi.fn(),
    backupListVerified: vi.fn(async () => []),
  },
}));

const unmountFlushSpy = vi.fn(async () => {});
let libraryMountCount = 0;

vi.mock('./features/library/LibraryView', async () => {
  const { getStoreGeneration, runStoreWrite } = await import('./lib/storeGeneration');
  return {
    LibraryView: () => {
      const mountGen = useRef(getStoreGeneration()).current;
      useEffect(() => {
        libraryMountCount += 1;
        return () => {
          void runStoreWrite(mountGen, () => unmountFlushSpy()).catch(() => {});
        };
      }, [mountGen]);
      return <div data-testid="probe-library" data-mount-gen={mountGen} />;
    },
  };
});

vi.mock('./features/settings/SettingsView', () => ({
  SettingsView: (props: {
    onDataChanged?: (cause?: 'restore' | 'driveReset' | 'qbank', activeExamSessionId?: string | null) => void;
  }) => (
    <div data-testid="probe-settings">
      <button type="button" data-testid="direct-restore" onClick={() => props.onDataChanged?.('restore', null)}>
        restore
      </button>
      <button type="button" data-testid="direct-drive-reset" onClick={() => props.onDataChanged?.('driveReset')}>
        driveReset
      </button>
      <button type="button" data-testid="direct-qbank" onClick={() => props.onDataChanged?.('qbank')}>
        qbank
      </button>
      <button type="button" data-testid="direct-none" onClick={() => props.onDataChanged?.()}>
        none
      </button>
    </div>
  ),
}));

vi.mock('./features/workbench/WorkbenchView', () => ({
  WorkbenchView: () => <div data-testid="probe-workbench" />,
}));

vi.mock('./features/flashcards/FlashcardsView', () => ({
  FlashcardsView: () => <div data-testid="probe-flashcards" />,
}));

vi.mock('./features/dashboard/DashboardView', () => ({
  DashboardView: () => <div data-testid="probe-dashboard" />,
}));

import { App } from './App';
import { ashApi } from './lib/tauriApi';
import { __resetStoreGenerationForTest, getStoreGeneration } from './lib/storeGeneration';
import { clearAllDrafts, writeDraft } from './features/workbench/sessionDrafts';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

async function flushMicrotasks(turns = 8) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

const mockedApi = vi.mocked(ashApi);

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  __resetStoreGenerationForTest();
  clearAllDrafts();
  libraryMountCount = 0;
  mockedApi.syncGetStatus.mockResolvedValue({
    deviceId: 'dev-app-gen',
    syncStatus: 'disabled',
    driveFolderId: null,
    driveFolderName: 'AnesthesiaStudyHub_Sync',
    accountLabel: null,
    pendingOutboxCount: 0,
    appliedEventsCount: 0,
    lastSuccessfulSyncMs: null,
    lastErrorCode: null,
    oauthConfigured: false,
    hasSealedToken: false,
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  clearAllDrafts();
  __resetStoreGenerationForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('App.invalidateStoreGeneration · chặn ghi muộn khi onDataChanged không đi qua beginStoreRestore', () => {
  it.each([
    { cause: 'restore', testId: 'direct-restore' },
    { cause: 'driveReset', testId: 'direct-drive-reset' },
  ] as const)(
    'onDataChanged($cause) tăng thế hệ trước lúc unmount nền, chặn flush vị trí đọc và chặn writeDraft #2 xếp hàng',
    async ({ testId }) => {
      vi.stubGlobal('innerWidth', 390);
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
      await act(async () => { root!.render(<App />); });

      // Mở Thư viện PDF ở thế hệ ban đầu (gen0) rồi mở overlay Cài đặt trên mobile.
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('nav.floating-pill button[aria-label^="Thư viện"]')!.click();
      });
      const libBefore = container!.querySelector<HTMLElement>('[data-testid="probe-library"]')!;
      const gen0 = getStoreGeneration();
      expect(libBefore.dataset.mountGen).toBe(String(gen0));
      expect(libraryMountCount).toBe(1);

      // Giả lập lệnh ghi #1 đang bay và #2 xếp hàng trước khi nhận onDataChanged trực tiếp.
      const p1 = deferred<void>();
      const fn1 = vi.fn(() => p1.promise);
      const fn2 = vi.fn(async () => {});
      const w1 = writeDraft('app-direct-race', '1:opt', fn1);
      const w2 = writeDraft('app-direct-race', '1:flag', fn2);
      await flushMicrotasks();
      expect(fn1).toHaveBeenCalledTimes(1);
      expect(fn2).not.toHaveBeenCalled();

      await act(async () => {
        container!.querySelector<HTMLButtonElement>('.mobile-topbar [aria-label="Cài đặt"]')!.click();
      });

      // Kích hoạt onDataChanged trực tiếp (không gọi beginStoreRestore): App phải gọi invalidateStoreGeneration() trước lúc unmount LibraryView!
      await act(async () => {
        container!.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!.click();
      });
      await flushMicrotasks();

      expect(getStoreGeneration()).toBe(gen0 + 1);
      expect(libraryMountCount).toBe(2);
      // Cleanup khi unmount LibraryView cũ không được phép bắn ghi vào kho mới.
      expect(unmountFlushSpy).not.toHaveBeenCalled();
      const libAfter = container!.querySelector<HTMLElement>('[data-testid="probe-library"]')!;
      expect(libAfter).not.toBe(libBefore);
      expect(libAfter.dataset.mountGen).toBe(String(gen0 + 1));

      // p1 trả về muộn sau khi App đã tăng thế hệ -> fn2 xếp hàng tuyệt đối không chạy.
      p1.resolve();
      await w1;
      await w2;
      await flushMicrotasks();
      expect(fn2).not.toHaveBeenCalled();

      // Unmount bình thường ở thế hệ mới vẫn cho phép flush như cũ.
      await act(async () => { root!.unmount(); });
      root = null;
      await flushMicrotasks();
      expect(unmountFlushSpy).toHaveBeenCalledTimes(1);
    },
  );

  it('onDataChanged(qbank) và onDataChanged() không tăng thế hệ, không dựng lại màn nền và không hủy nháp đang chờ', async () => {
    vi.stubGlobal('innerWidth', 390);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    await act(async () => { root!.render(<App />); });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('nav.floating-pill button[aria-label^="Thư viện"]')!.click();
    });
    const libBefore = container!.querySelector<HTMLElement>('[data-testid="probe-library"]')!;
    const gen0 = getStoreGeneration();

    const p1 = deferred<void>();
    const fn2 = vi.fn(async () => {});
    const w1 = writeDraft('app-noop-race', '1:opt', () => p1.promise);
    const w2 = writeDraft('app-noop-race', '1:flag', fn2);
    await flushMicrotasks();

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.mobile-topbar [aria-label="Cài đặt"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="direct-qbank"]')!.click();
      container!.querySelector<HTMLButtonElement>('[data-testid="direct-none"]')!.click();
    });

    expect(getStoreGeneration()).toBe(gen0);
    expect(libraryMountCount).toBe(1);
    expect(container!.querySelector<HTMLElement>('[data-testid="probe-library"]')).toBe(libBefore);
    p1.resolve();
    await w1;
    await w2;
    expect(fn2).toHaveBeenCalledTimes(1);
  });

  it('gắn window.__ashRefreshAndroidAx khi mount App và gỡ sạch khi unmount App', async () => {
    expect(window.__ashRefreshAndroidAx).toBeUndefined();
    await act(async () => {
      root!.render(<App />);
    });
    expect(typeof window.__ashRefreshAndroidAx).toBe('function');

    await act(async () => {
      root!.unmount();
    });
    root = null;
    expect(window.__ashRefreshAndroidAx).toBeUndefined();
  });
});
