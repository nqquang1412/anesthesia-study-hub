import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import appShellSource from './app/AppShell.tsx?raw';
import appSource from './App.tsx?raw';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: vi.fn(() => false),
  invoke: vi.fn().mockResolvedValue(undefined),
}));

import { AppShell, type RestoreNoticeKind } from './app/AppShell';

describe('#508 · React.lazy bundle split & gỡ phụ thuộc AppShell -> SettingsView', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('AppShell.tsx không còn import SettingsView', () => {
    expect(appShellSource).not.toMatch(/features\/settings\/SettingsView/);
    expect(appShellSource).not.toMatch(/\bSettingsView\b/);
    expect(appShellSource).toMatch(/export type RestoreNoticeKind\s*=/);
  });

  it('App.tsx giữ import tĩnh AppShell & DashboardView và dùng React.lazy cho 7 phân hệ lớn', () => {
    expect(appSource).toMatch(/import\s+\{[^}]*\bAppShell\b[^}]*\}\s+from\s+'\.\/app\/AppShell'/);
    expect(appSource).toMatch(/import\s+\{[^}]*\bDashboardView\b[^}]*\}\s+from\s+'\.\/features\/dashboard\/DashboardView'/);

    const lazyTargets = [
      { symbol: 'Resources', path: './features/resources/Resources' },
      { symbol: 'WorkbenchView', path: './features/workbench/WorkbenchView' },
      { symbol: 'LibraryView', path: './features/library/LibraryView' },
      { symbol: 'FlashcardsView', path: './features/flashcards/FlashcardsView' },
      { symbol: 'SettingsView', path: './features/settings/SettingsView' },
      { symbol: 'SyncAndBackupPanel', path: './features/settings/SyncAndBackupPanel' },
      { symbol: 'CommandPalette', path: './app/CommandPalette' },
    ];

    expect(appSource).toMatch(/\blazy\(/);
    for (const { symbol, path } of lazyTargets) {
      const escapedPath = path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      expect(appSource).toMatch(new RegExp(`import\\('${escapedPath}'\\)`));
      expect(appSource).toMatch(new RegExp(`const Lazy${symbol}\\s*=`));
      expect(appSource).not.toMatch(
        new RegExp(`^import\\s+(?!type\\b)[^;]*\\b${symbol}\\b[^;]*from\\s+'${escapedPath}'`, 'm'),
      );
    }
  });

  it('AppShell hỗ trợ settingsOverlay.content dạng callback notifyRestore và giữ overlay khi xoay màn hình', async () => {
    const oldWidth = window.innerWidth;
    const oldHeight = window.innerHeight;
    let notifyFn: ((kind: RestoreNoticeKind) => void) | null = null;

    const renderShell = (open: boolean) =>
      act(async () => {
        root.render(
          <AppShell
            activeSection="dashboard"
            onSelectSection={vi.fn()}
            onOpenTopbarSettings={vi.fn()}
            settingsOverlay={
              open
                ? {
                    content: (notifyRestore) => {
                      notifyFn = notifyRestore;
                      return (
                        <div data-testid="lazy-settings-slot">
                          <button
                            type="button"
                            data-testid="cb-restore"
                            onClick={() => notifyRestore('restore')}
                          >
                            Khôi phục
                          </button>
                          <button
                            type="button"
                            data-testid="cb-drive-reset"
                            onClick={() => notifyRestore('driveReset')}
                          >
                            Tải lại Drive
                          </button>
                        </div>
                      );
                    },
                    onClose: vi.fn(),
                  }
                : undefined
            }
            theme="dark"
            onToggleTheme={vi.fn()}
            serifReading={false}
            onToggleSerif={vi.fn()}
            onOpenCommandPalette={vi.fn()}
            breadcrumbTitle="Hôm nay"
          >
            <div>Nội dung chính</div>
          </AppShell>,
        );
      });

    try {
      await renderShell(true);
      expect(notifyFn).toBeTypeOf('function');
      expect(host.querySelector('[data-testid="lazy-settings-slot"]')).not.toBeNull();

      // Xoay màn hình Dọc <-> Ngang (Red Magic Astra 900x1440 <-> 1440x900) giữ nguyên overlay.
      await act(async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
        window.dispatchEvent(new Event('resize'));
      });
      await act(async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 900 });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1440 });
        window.dispatchEvent(new Event('resize'));
      });
      expect(host.querySelector('[data-testid="lazy-settings-slot"]')).not.toBeNull();

      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="cb-restore"]')!.click();
      });
      await renderShell(false);
      expect(host.textContent).toContain('Đã khôi phục dữ liệu từ bản sao lưu.');

      await renderShell(true);
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="cb-drive-reset"]')!.click();
      });
      await renderShell(false);
      expect(host.textContent).toContain('Đã tải lại dữ liệu từ Google Drive.');
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: oldWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: oldHeight });
    }
  });
});
