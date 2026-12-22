import { invoke, isTauri } from '@tauri-apps/api/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tokensCss } from '../styles/testCss';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: vi.fn(() => false),
  invoke: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../lib/tauriApi', () => ({
  ashApi: {
    syncGetStatus: vi.fn(),
  },
}));

import { AppShell } from './AppShell';
import { handleBack } from './backStack';
import { ashApi, type SyncDeviceStatusDto } from '../lib/tauriApi';
import { SettingsView } from '../features/settings/SettingsView';

vi.mock('../features/settings/SettingsView', () => ({
  SettingsView: (props: { onDataChanged?: (cause?: 'restore' | 'qbank') => void }) => (
    <div data-testid="mock-settings-view">
      <button type="button" data-testid="trigger-restore" onClick={() => props.onDataChanged?.('restore')}>
        Khôi phục thử
      </button>
    </div>
  ),
}));

const mockedApi = vi.mocked(ashApi);
const offlineStatus: SyncDeviceStatusDto = {
  deviceId: 'device-topnav-1',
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
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.clearAllMocks();
  mockedApi.syncGetStatus.mockResolvedValue(offlineStatus);
  vi.mocked(isTauri).mockReturnValue(false);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
  }
  container?.remove();
  container = null;
  root = null;
  document.documentElement.removeAttribute('data-surface-tone');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function renderShell(overrides: Partial<React.ComponentProps<typeof AppShell>> = {}) {
  const props: React.ComponentProps<typeof AppShell> = {
    activeSection: 'dashboard',
    onSelectSection: vi.fn(),
    theme: 'dark',
    surfaceMode: 'hybrid',
    onToggleTheme: vi.fn(),
    serifReading: false,
    onToggleSerif: vi.fn(),
    onOpenCommandPalette: vi.fn(),
    breadcrumbTitle: 'Hôm nay',
    children: <div data-testid="stage-body">Nội dung chính</div>,
    ...overrides,
  };
  await act(async () => {
    root!.render(<AppShell {...props} />);
  });
  return props;
}

describe('TopNav và khung điều hướng mới (#192)', () => {
  it('hiển thị thanh trên với ASH, 5 đích, nhãn truy cập đầy đủ, badge đến hạn, phụ đề rút gọn, tìm nhanh, Sync và Cài đặt Alt+6', async () => {
    const onSelect = vi.fn();
    await renderShell({
      activeSection: 'resources',
      onSelectSection: onSelect,
      breadcrumbTitle: 'OSCE & Sổ tay',
      breadcrumbSub: "Miller's Anesthesia, 9th ed.",
      navBadges: { workbench: 12, library: 3, flashcards: 5 },
    });

    expect(container!.querySelector('aside.sidebar, .sb-nav, .sb-row, .sb-active-indicator, .top-crumb')).toBeNull();
    const header = container!.querySelector<HTMLElement>('header.top-nav')!;
    expect(header).not.toBeNull();
    expect(header.querySelector('.top-nav-brand')?.textContent).toBe('ASH');

    const navLinks = [...header.querySelectorAll<HTMLButtonElement>('nav.top-nav-links button')];
    expect(navLinks).toHaveLength(5);
    expect(navLinks.map(b => b.querySelector('.top-nav-label')?.textContent)).toEqual([
      'Hôm nay',
      'Bàn học',
      'Thư viện',
      'Thẻ ghi nhớ',
      'OSCE',
    ]);
    expect(navLinks.map(b => b.getAttribute('aria-label'))).toEqual([
      'Hôm nay',
      'Bàn học, 12 đến hạn',
      'Thư viện PDF, 3 đến hạn',
      'Thẻ ghi nhớ, 5 đến hạn',
      'OSCE & Sổ tay',
    ]);
    // Kiểm nhãn nhìn thấy nằm đúng thứ tự trong aria-label khi có badge > 0 (kể cả Thư viện PDF).
    for (const btn of navLinks) {
      const visibleLabel = btn.querySelector('.top-nav-label')!.textContent!;
      const visibleBadge = btn.querySelector('.top-nav-badge')?.textContent;
      const ariaName = btn.getAttribute('aria-label')!;
      const labelIdx = ariaName.indexOf(visibleLabel);
      expect(labelIdx).toBeGreaterThanOrEqual(0);
      if (visibleBadge) {
        expect(ariaName.indexOf(visibleBadge, labelIdx + visibleLabel.length)).toBeGreaterThan(labelIdx);
      }
    }
    expect(navLinks.map(b => b.getAttribute('aria-keyshortcuts'))).toEqual([
      'Alt+1', 'Alt+2', 'Alt+3', 'Alt+4', 'Alt+5',
    ]);
    expect(navLinks[4].getAttribute('aria-current')).toBe('page');
    expect(navLinks[1].querySelector('.top-nav-badge')?.textContent).toBe('12');
    expect(navLinks[2].querySelector('.top-nav-badge')?.textContent).toBe('3');
    expect(navLinks[3].querySelector('.top-nav-badge')?.textContent).toBe('5');
    for (const btn of navLinks) expect(btn.classList.contains('min-h-touch')).toBe(true);

    expect(header.querySelector('.top-nav-sub')?.textContent).toBe("Miller's Anesthesia, 9th ed.");

    const search = header.querySelector<HTMLButtonElement>('.top-nav-search')!;
    expect(search.classList.contains('min-h-touch')).toBe(true);
    expect(search.classList.contains('ghost-btn')).toBe(false);
    expect(search.querySelector('.top-nav-search-box')).not.toBeNull();
    expect(search.textContent).toContain('Ctrl+K');
    expect(search.getAttribute('aria-label')).toContain('Ctrl+K');
    expect(search.getAttribute('aria-label')).toContain(search.textContent);
    expect(search.getAttribute('aria-keyshortcuts')).toBe('Control+k');
    const syncPill = header.querySelector<HTMLElement>('.sync-status-pill')!;
    expect(syncPill.textContent).toBe('Ngoại tuyến');
    expect(syncPill.getAttribute('aria-label')).toBe('Ngoại tuyến');
    expect(syncPill.title).toBe('Ngoại tuyến');
    expect(syncPill.dataset.urgent).toBeUndefined();

    const displayBtn = header.querySelector<HTMLButtonElement>('.top-nav-display-btn')!;
    const settingsBtn = header.querySelector<HTMLButtonElement>('.top-nav-settings')!;
    expect(displayBtn.classList.contains('ghost-btn')).toBe(false);
    expect(settingsBtn.classList.contains('ghost-btn')).toBe(false);
    expect(settingsBtn.getAttribute('aria-label')).toBe('Cài đặt');
    expect(settingsBtn.getAttribute('aria-keyshortcuts')).toBe('Alt+6');
    expect(settingsBtn.classList.contains('min-h-touch')).toBe(true);

    // Chuyển mục từ thanh trên trả tiêu điểm về main.
    navLinks[0].focus();
    await act(async () => navLinks[0].click());
    expect(onSelect).toHaveBeenCalledWith('dashboard');
    expect(document.activeElement).toBe(container!.querySelector('main'));

    settingsBtn.focus();
    await act(async () => settingsBtn.click());
    expect(onSelect).toHaveBeenCalledWith('settings');
    expect(document.activeElement).toBe(container!.querySelector('main'));
  });

  it('bảng Hiển thị đổi giao diện và phông đọc, Escape trả focus, bỏ qua IME, bấm ngoài đóng và không bẫy focus', async () => {
    const onToggleTheme = vi.fn();
    const onToggleSerif = vi.fn();
    await renderShell({ theme: 'dark', serifReading: false, onToggleTheme, onToggleSerif });

    const trigger = container!.querySelector<HTMLButtonElement>('.top-nav-display-btn')!;
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(container!.querySelector('#top-nav-display-popover')).toBeNull();

    trigger.focus();
    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const popover = container!.querySelector<HTMLElement>('#top-nav-display-popover')!;
    expect(popover).not.toBeNull();
    expect(popover.tagName).toBe('DIV');
    expect(popover.getAttribute('role')).toBe('dialog');
    // Không dùng <dialog open> để không bẫy focus và không kích hoạt scrim tối trên system bar.
    expect(container!.querySelector('dialog[open]')).toBeNull();

    const opts = [...popover.querySelectorAll<HTMLButtonElement>('button.top-nav-display-opt')];
    expect(opts.map(b => b.textContent?.trim())).toEqual(['Sáng', 'Tối', 'Không chân', 'Có chân']);
    expect(opts.map(b => b.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'true', 'false']);

    // Bấm lại mục đang chọn không đảo trạng thái.
    await act(async () => opts[1].click());
    await act(async () => opts[2].click());
    expect(onToggleTheme).not.toHaveBeenCalled();
    expect(onToggleSerif).not.toHaveBeenCalled();

    // Bấm mục khác gọi callback tương ứng.
    await act(async () => opts[0].click());
    await act(async () => opts[3].click());
    expect(onToggleTheme).toHaveBeenCalledTimes(1);
    expect(onToggleSerif).toHaveBeenCalledTimes(1);

    // Escape trong lúc gõ IME (isComposing / keyCode 229 / compositionstart) không đóng bảng.
    opts[0].focus();
    await act(async () => {
      opts[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }));
      opts[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, keyCode: 229 }));
      window.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      opts[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      window.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    expect(container!.querySelector('#top-nav-display-popover')).not.toBeNull();

    // Escape bình thường đóng bảng và trả focus về nút Hiển thị.
    await act(async () => {
      opts[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(container!.querySelector('#top-nav-display-popover')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    // Mở lại rồi bấm ra ngoài -> đóng bảng mà không kéo ngược tiêu điểm.
    await act(async () => trigger.click());
    expect(container!.querySelector('#top-nav-display-popover')).not.toBeNull();
    const stage = container!.querySelector<HTMLElement>('main')!;
    stage.focus();
    await act(async () => {
      stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(container!.querySelector('#top-nav-display-popover')).toBeNull();
    expect(document.activeElement).toBe(stage);

    // Mở lại rồi gọi handleBack() (nút Back Android) -> đóng bảng và trả focus.
    await act(async () => trigger.click());
    expect(container!.querySelector('#top-nav-display-popover')).not.toBeNull();
    let handled = false;
    await act(async () => { handled = handleBack(); });
    expect(handled).toBe(true);
    expect(container!.querySelector('#top-nav-display-popover')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('cửa sổ Windows dưới 768px giữ thanh trên dạng biểu tượng và CSS chỉ dùng 3 mốc container chuẩn', async () => {
    const oldWidth = window.innerWidth;
    const oldPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
    Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Win32' });
    const resize = (w: number) => act(async () => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: w, writable: true });
      window.dispatchEvent(new Event('resize'));
    });

    try {
      await resize(767);
      await renderShell();
      const shell = container!.querySelector<HTMLElement>('.ash-shell')!;
      const header = container!.querySelector<HTMLElement>('header.top-nav')!;
      expect(shell.dataset.desktop).toBe('true');
      expect(header.dataset.narrowWin).toBe('true');
      expect(header.querySelectorAll('nav.top-nav-links button')).toHaveLength(5);
      expect(header.querySelector('.top-nav-settings')).not.toBeNull();

      await resize(768);
      expect(shell.dataset.desktop).toBe('true');
      expect(header.dataset.narrowWin).toBeUndefined();
    } finally {
      if (oldPlatform) Object.defineProperty(navigator, 'platform', oldPlatform);
      else Reflect.deleteProperty(navigator, 'platform');
      await resize(oldWidth);
    }

    expect(tokensCss).toContain('container: topnav / inline-size;');
    expect(tokensCss).toContain('@container topnav (width < 50rem)');
    expect(tokensCss).toContain('@container topnav (width < 36rem)');
    expect(tokensCss).toContain('@container topnav (width < 17rem)');
    expect(tokensCss).toMatch(/\.top-nav-link\s*\{[\s\S]*padding-inline:\s*var\(--space-12\);[\s\S]*font-size:\s*var\(--reading-size\);/);
    expect(tokensCss).toMatch(/\.top-nav-display-btn,\s*\.top-nav-settings\s*\{[\s\S]*border:\s*0;[\s\S]*background:\s*transparent;/);
    expect(tokensCss).toMatch(/\.top-nav-search-box\s*\{[\s\S]*min-height:\s*var\(--space-32\);[\s\S]*border:\s*1px solid var\(--border\);/);
    expect(tokensCss).toMatch(/\.top-nav \.sync-status-pill\s*\{[\s\S]*min-height:\s*var\(--space-32\);/);
    expect(tokensCss).toMatch(/\.top-nav \.sync-status-pill:not\(\[data-urgent="true"\]\)/);
    expect(tokensCss).toMatch(/\.top-nav-link\[aria-current="page"\]::after[\s\S]*height:\s*3px;[\s\S]*background:\s*var\(--accent\);/);
    expect(tokensCss).not.toMatch(/\.sidebar\b|\.sb-row\b/);
  });

  it.each([
    ['authRequired', 'Drive cần đăng nhập', true],
    ['error', 'Lỗi đồng bộ Drive', true],
    ['pausedAfterRestore', 'Drive tạm dừng', true],
    ['ready', 'Google Drive', false],
    ['disabled', 'Ngoại tuyến', false],
  ] as const)('SyncStatusPill gắn tên truy cập đầy đủ và đánh dấu urgent đúng trạng thái (%s)', async (syncStatus, expectedLabel, urgent) => {
    mockedApi.syncGetStatus.mockResolvedValueOnce({
      ...offlineStatus,
      syncStatus,
      oauthConfigured: syncStatus !== 'disabled',
      hasSealedToken: syncStatus === 'ready',
    });
    await renderShell();
    const pill = container!.querySelector<HTMLElement>('.top-nav .sync-status-pill')!;
    expect(pill.getAttribute('aria-label')).toBe(expectedLabel);
    expect(pill.title).toBe(expectedLabel);
    expect(pill.querySelector('.sync-status-text')?.textContent).toBe(expectedLabel);
    expect(pill.dataset.urgent).toBe(urgent ? 'true' : undefined);
  });

  it('điện thoại và tablet dọc dùng thanh dưới 5 đích (có badge > 0), thanh trên hiện ASH ở Hôm nay và giữ tên màn khác', async () => {
    const onSelect = vi.fn();
    const onOpenSettings = vi.fn();
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
    const oldWidth = window.innerWidth;
    const resize = (w: number) => act(async () => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: w, writable: true });
      window.dispatchEvent(new Event('resize'));
    });

    try {
      for (const w of [320, 390, 752, 767]) {
        await resize(w);
        await renderShell({
          activeSection: 'dashboard',
          onSelectSection: onSelect,
          onOpenTopbarSettings: onOpenSettings,
          navBadges: { workbench: 10, library: 3, flashcards: 5 },
        });
        const shell = container!.querySelector<HTMLElement>('.ash-shell')!;
        expect(shell.dataset.desktop).toBeUndefined();

        // Ở màn Hôm nay: thanh trên hiện chữ ASH thay vì lặp "Hôm nay".
        const mobileTopbar = container!.querySelector<HTMLElement>('header.mobile-topbar')!;
        expect(mobileTopbar.querySelector('.mobile-topbar-brand')?.textContent).toBe('ASH');
        expect(mobileTopbar.textContent).not.toContain('Hôm nay');

        const pill = container!.querySelector<HTMLElement>('nav.floating-pill')!;
        expect(pill.hasAttribute('data-tablet-tabs')).toBe(false);
        const tabs = [...pill.querySelectorAll<HTMLButtonElement>('button.pill-tab')];
        expect(tabs.map(b => b.querySelector('.pill-tab-label > span:first-child')?.textContent)).toEqual([
          'Hôm nay', 'Bàn học', 'Thư viện', 'Thẻ', 'OSCE',
        ]);
        expect(tabs.map(b => b.getAttribute('aria-label'))).toEqual([
          'Hôm nay', 'Bàn học, 10 đến hạn', 'Thư viện PDF, 3 đến hạn', 'Thẻ ghi nhớ, 5 đến hạn', 'OSCE & Sổ tay',
        ]);
        expect(tabs[1].querySelector('.pill-tab-badge')?.textContent).toBe('10');
        expect(tabs[2].querySelector('.pill-tab-badge')?.textContent).toBe('3');
        expect(tabs[3].querySelector('.pill-tab-badge')?.textContent).toBe('5');
        for (const tab of tabs) {
          const vis = tab.querySelector('.pill-tab-label > span:first-child')!.textContent!;
          const badge = tab.querySelector('.pill-tab-badge')?.textContent;
          const aria = tab.getAttribute('aria-label')!;
          const idx = aria.indexOf(vis);
          expect(idx).toBeGreaterThanOrEqual(0);
          if (badge) expect(aria.indexOf(badge, idx + vis.length)).toBeGreaterThan(idx);
          expect(tab.classList.contains('min-h-touch')).toBe(true);
        }
        expect(pill.querySelector('[aria-haspopup]')).toBeNull();
        expect(container!.querySelector('.mobile-destinations')).toBeNull();

        const settingsBtn = container!.querySelector<HTMLButtonElement>('header.mobile-topbar button[aria-label="Cài đặt"]')!;
        expect(settingsBtn).not.toBeNull();
        expect(settingsBtn.classList.contains('min-h-touch')).toBe(true);
        expect(settingsBtn.getAttribute('aria-haspopup')).toBe('dialog');
      }

      // Các màn khác vẫn giữ tên màn ở mobile-topbar.
      await resize(390);
      await renderShell({ activeSection: 'library', breadcrumbTitle: 'Thư viện PDF', breadcrumbSub: "Miller's" });
      const libTopbar = container!.querySelector<HTMLElement>('header.mobile-topbar')!;
      expect(libTopbar.querySelector('.mobile-topbar-brand')).toBeNull();
      expect(libTopbar.textContent).toContain('Thư viện PDF');
      expect(libTopbar.textContent).toContain("Miller's");

      // Bấm OSCE trực tiếp trên thanh dưới trả tiêu điểm về main.
      await renderShell({ activeSection: 'dashboard', onSelectSection: onSelect });
      const osceTab = container!.querySelector<HTMLButtonElement>('nav.floating-pill button[aria-label="OSCE & Sổ tay"]')!;
      osceTab.focus();
      await act(async () => osceTab.click());
      expect(onSelect).toHaveBeenLastCalledWith('resources');
      expect(document.activeElement).toBe(container!.querySelector('main'));

      // Xoay ngang 1200px chuyển sang thanh trên, xoay ngang khi hideMobileChrome vẫn giữ data-study-focus.
      await resize(1200);
      expect(container!.querySelector<HTMLElement>('.ash-shell')!.dataset.desktop).toBe('true');

      await renderShell({ activeSection: 'workbench', hideMobileChrome: true });
      expect(container!.querySelector<HTMLElement>('.ash-shell')!.dataset.desktop).toBeUndefined();
      expect(container!.querySelector<HTMLElement>('.ash-shell')!.dataset.studyFocus).toBe('true');
      expect(container!.querySelector('nav.floating-pill')?.hasAttribute('inert')).toBe(true);
    } finally {
      await resize(oldWidth);
      ua.mockRestore();
    }
  });

  it('giữ khóa Thi nghiêm ngặt, inert/aria-hidden lớp Cài đặt, thông báo khôi phục và system bar 3 theme', async () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    vi.mocked(isTauri).mockReturnValue(true);
    const oldWidth = window.innerWidth;
    const resize = (w: number) => act(async () => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: w, writable: true });
      window.dispatchEvent(new Event('resize'));
    });

    try {
      // 3 theme trên Android ngang (Ivory, Hybrid, Obsidian): system bar khớp nền thanh trên var(--bg-page).
      await resize(1200);
      for (const [theme, surfaceMode, expectedTone] of [
        ['light', 'hybrid', 'light'],
        ['dark', 'hybrid', 'dark'],
        ['dark', 'uniform', 'dark'],
      ] as const) {
        await renderShell({ theme, surfaceMode });
        expect(document.documentElement.dataset.surfaceTone).toBe(expectedTone);
        expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'set_system_bar_theme').at(-1))
          .toEqual(['set_system_bar_theme', { theme, surfaceTone: expectedTone }]);
      }

      // Mở bảng Hiển thị ở Ivory không làm đổi màu system bar sang tối.
      await renderShell({ theme: 'light', surfaceMode: 'hybrid' });
      await act(async () => container!.querySelector<HTMLButtonElement>('.top-nav-display-btn')!.click());
      expect(document.documentElement.dataset.surfaceTone).toBe('light');

      // Khóa điều hướng Thi nghiêm ngặt: khóa mọi đích khác & Ctrl+K, vẫn cho mở Hiển thị.
      await renderShell({ activeSection: 'workbench', commandPaletteLocked: true });
      const lockedButtons = [
        'header.top-nav button[aria-label="Hôm nay"]',
        'header.top-nav button[aria-label="Thư viện PDF"]',
        'header.top-nav button[aria-label="Thẻ ghi nhớ"]',
        'header.top-nav button[aria-label="OSCE & Sổ tay"]',
        'header.top-nav button[aria-label="Cài đặt"]',
        'header.top-nav .top-nav-search',
      ];
      for (const sel of lockedButtons) {
        expect(container!.querySelector<HTMLButtonElement>(sel)!.disabled).toBe(true);
      }
      expect(container!.querySelector<HTMLButtonElement>('header.top-nav button[aria-label="Bàn học"]')!.disabled).toBe(false);
      expect(container!.querySelector<HTMLButtonElement>('.top-nav-display-btn')!.disabled).toBe(false);

      // Mở overlay Cài đặt trên mobile: shell inert/aria-hidden, đóng trả focus nút Cài đặt, khôi phục hiện thông báo.
      await resize(390);
      const onClose = vi.fn();
      const renderOverlay = (open: boolean) => renderShell({
        activeSection: 'dashboard',
        onOpenTopbarSettings: vi.fn(),
        settingsOverlay: open ? {
          content: <SettingsView theme="dark" surfaceMode="hybrid" onSurfaceModeChange={vi.fn()} onToggleTheme={vi.fn()} serifReading={false} onToggleSerif={vi.fn()} />,
          onClose,
        } : undefined,
      });
      await renderOverlay(true);
      const shell = container!.querySelector<HTMLElement>('.ash-shell')!;
      expect(shell.hasAttribute('inert')).toBe(true);
      expect(shell.getAttribute('aria-hidden')).toBe('true');

      await act(async () => container!.querySelector<HTMLButtonElement>('[data-testid="trigger-restore"]')!.click());
      await renderOverlay(false);
      expect(shell.hasAttribute('inert')).toBe(false);
      expect(document.activeElement).toBe(container!.querySelector('header.mobile-topbar button[aria-label="Cài đặt"]'));
      expect(container!.textContent).toContain('Đã khôi phục dữ liệu từ bản sao lưu.');
    } finally {
      await resize(oldWidth);
      ua.mockRestore();
    }
  });
});
