import { invoke, isTauri } from '@tauri-apps/api/core';
import { parse } from 'postcss';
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
import { formatNavBadge, LOCKED_TOOLTIP } from './TopNav';
import { handleBack } from '../lib/backStack';
import { ashApi, type SyncDeviceStatusDto } from '../lib/tauriApi';
import { SettingsView } from '../features/settings/SettingsView';

vi.mock('../features/settings/SettingsView', () => ({
  SettingsView: (props: { onDataChanged?: (cause?: 'restore' | 'driveReset' | 'qbank') => void }) => (
    <div data-testid="mock-settings-view">
      <button type="button" data-testid="trigger-restore" onClick={() => props.onDataChanged?.('restore')}>
        Khôi phục thử
      </button>
      <button type="button" data-testid="trigger-drive-reset" onClick={() => props.onDataChanged?.('driveReset')}>
        Tải lại Drive thử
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
  it('hiển thị thanh trên với ASH, 5 đích, nhãn truy cập đầy đủ, badge > 99 (99+ / số thật), aria-hidden badge, tìm nhanh, Sync và Cài đặt Alt+6', async () => {
    const onSelect = vi.fn();
    await renderShell({
      activeSection: 'resources',
      onSelectSection: onSelect,
      breadcrumbTitle: 'OSCE & Sổ tay',
      breadcrumbSub: "Miller's Anesthesia, 9th ed.",
      navBadges: { workbench: 128, library: 3, flashcards: 6, resources: 2 },
    });

    expect(container!.querySelector('aside.sidebar, .sb-nav, .sb-row, .sb-active-indicator, .top-crumb')).toBeNull();
    const header = container!.querySelector<HTMLElement>('header.top-nav')!;
    expect(header).not.toBeNull();
    expect(header.querySelector('.top-nav-brand')?.textContent).toBe('ASH');

    const navLinks = [...header.querySelectorAll<HTMLButtonElement>('nav.top-nav-links button')];
    expect(navLinks).toHaveLength(6);
    expect(navLinks.map(b => b.querySelector('.top-nav-label')?.textContent)).toEqual([
      'Hôm nay',
      'Bàn học',
      'Thư viện',
      'Thẻ ghi nhớ',
      'OSCE',
      'Sổ tay',
    ]);
    expect(navLinks.map(b => b.getAttribute('aria-label'))).toEqual([
      'Hôm nay',
      'Bàn học 99+, 128 đến hạn',
      'Thư viện 3 đến hạn',
      'Thẻ ghi nhớ 6 đến hạn',
      'OSCE 2 đến hạn',
      'Sổ tay',
    ]);
    // WCAG 2.5.3: tên đọc chứa nguyên văn chữ hiển thị theo đúng thứ tự (có khoảng trắng tách nhãn và số), badge có aria-hidden="true", và > 99 vẫn giữ cả "99+" lẫn số thật 128.
    for (const btn of navLinks) {
      const visibleText = (btn.textContent ?? '').replace(/\s+/g, ' ').trim();
      const badgeEl = btn.querySelector('.top-nav-badge');
      const ariaName = btn.getAttribute('aria-label')!;
      expect(ariaName).toContain(visibleText);
      if (badgeEl) expect(badgeEl.getAttribute('aria-hidden')).toBe('true');
    }
    expect(navLinks.map(b => b.getAttribute('aria-keyshortcuts'))).toEqual([
      'Alt+1', 'Alt+2', 'Alt+3', 'Alt+4', 'Alt+5', 'Alt+6',
    ]);
    expect(navLinks[4].getAttribute('aria-current')).toBe('page');
    expect(navLinks[1].querySelector('.top-nav-badge')?.textContent).toBe('99+');
    expect(navLinks[2].querySelector('.top-nav-badge')?.textContent).toBe('3');
    expect(navLinks[3].querySelector('.top-nav-badge')?.textContent).toBe('6');
    expect(navLinks[4].querySelector('.top-nav-badge')?.textContent).toBe('2');
    // Biên 99 vs 100: đúng 99 vẫn hiện "99", từ 100 trở đi hiện "99+" và giữ cả "99+" lẫn số thật ở aria-label.
    expect(formatNavBadge(99)).toEqual({ display: '99', full: '99' });
    expect(formatNavBadge(100)).toEqual({ display: '99+', full: '100' });
    await renderShell({ activeSection: 'dashboard', navBadges: { workbench: 99, flashcards: 100 } });
    const wb99 = container!.querySelector<HTMLButtonElement>('header.top-nav button[aria-label^="Bàn học"]')!;
    const fc100 = container!.querySelector<HTMLButtonElement>('header.top-nav button[aria-label^="Thẻ ghi nhớ"]')!;
    expect(wb99.querySelector('.top-nav-badge')?.textContent).toBe('99');
    expect(wb99.getAttribute('aria-label')).toBe('Bàn học 99 đến hạn');
    expect(fc100.querySelector('.top-nav-badge')?.textContent).toBe('99+');
    expect(fc100.getAttribute('aria-label')).toBe('Thẻ ghi nhớ 99+, 100 đến hạn');
    await renderShell({
      activeSection: 'resources',
      onSelectSection: onSelect,
      breadcrumbSub: "Miller's Anesthesia, 9th ed.",
      navBadges: { workbench: 128, library: 3, flashcards: 6, resources: 2 },
    });
    const navLinksAfter = [...container!.querySelectorAll<HTMLButtonElement>('header.top-nav nav.top-nav-links button')];
    for (const btn of navLinksAfter) expect(btn.classList.contains('min-h-touch')).toBe(true);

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
    expect(syncPill.textContent).toBe('Chưa bật Drive');
    expect(syncPill.getAttribute('aria-label')).toBe('Chưa bật Drive');
    expect(syncPill.title).toBe('Chưa bật Drive');
    expect(syncPill.dataset.urgent).toBeUndefined();

    const displayBtn = header.querySelector<HTMLButtonElement>('.top-nav-display-btn')!;
    const settingsBtn = header.querySelector<HTMLButtonElement>('.top-nav-settings')!;
    expect(displayBtn.classList.contains('ghost-btn')).toBe(false);
    expect(settingsBtn.classList.contains('ghost-btn')).toBe(false);
    expect(settingsBtn.getAttribute('aria-label')).toBe('Cài đặt');
    expect(settingsBtn.getAttribute('aria-keyshortcuts')).toBe('Alt+7');
    expect(settingsBtn.classList.contains('min-h-touch')).toBe(true);

    // Chuyển mục từ thanh trên trả tiêu điểm về main.
    navLinksAfter[0].focus();
    await act(async () => navLinksAfter[0].click());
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

    // Mở bằng bàn phím (detail=0) đưa tiêu điểm vào tùy chọn đầu tiên.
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
    expect(document.activeElement).toBe(opts[0]);
    expect(opts.map(b => b.textContent?.trim())).toEqual(['Sáng', 'Tối', 'Không chân', 'Có chân']);
    expect(opts.map(b => b.getAttribute('aria-checked'))).toEqual(['false', 'true', 'true', 'false']);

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
    await act(async () => {
      stage.focus();
      stage.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    });
    expect(container!.querySelector('#top-nav-display-popover')).toBeNull();
    expect(document.activeElement).toBe(stage);

    // Mở lại bằng bàn phím rồi chuyển tiêu điểm thực sang Cài đặt (Tab rời cuối popover) -> đóng popover và GIỮ focus trên Cài đặt (không bị giật về Hiển thị).
    trigger.focus();
    await act(async () => trigger.click());
    expect(container!.querySelector('#top-nav-display-popover')).not.toBeNull();
    const settingsBtn = container!.querySelector<HTMLButtonElement>('.top-nav-settings')!;
    await act(async () => {
      settingsBtn.focus();
      await Promise.resolve();
    });
    expect(container!.querySelector('#top-nav-display-popover')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(settingsBtn);

    // Mở lại bằng bàn phím rồi Shift+Tab ngược về nút Hiển thị (vẫn mở) -> tiếp sang nút Tìm kiếm (đóng và giữ focus trên Tìm kiếm).
    trigger.focus();
    await act(async () => trigger.click());
    expect(container!.querySelector('#top-nav-display-popover')).not.toBeNull();
    await act(async () => {
      trigger.focus();
      await Promise.resolve();
    });
    expect(container!.querySelector('#top-nav-display-popover')).not.toBeNull();
    const searchBtn = container!.querySelector<HTMLButtonElement>('.top-nav-search')!;
    await act(async () => {
      searchBtn.focus();
      await Promise.resolve();
    });
    expect(container!.querySelector('#top-nav-display-popover')).toBeNull();
    expect(document.activeElement).toBe(searchBtn);

    // Mở bằng chuột (detail=1) không giật tiêu điểm sang tùy chọn đầu.
    trigger.focus();
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    expect(container!.querySelector('#top-nav-display-popover')).not.toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Gọi handleBack() (nút Back Android) -> đóng bảng và trả focus.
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
      expect(header.querySelectorAll('nav.top-nav-links button')).toHaveLength(6);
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
    expect(tokensCss).toContain('container: pillnav / inline-size;');
    expect(tokensCss).toContain('@container pillnav (width < 17rem)');
    expect(tokensCss).toMatch(/\.top-nav-link\s*\{[\s\S]*min-width:\s*40px;[\s\S]*padding-inline:\s*var\(--space-12\);[\s\S]*font-size:\s*var\(--reading-size\);/);
    expect(tokensCss).toMatch(/\.ash-shell\[data-android-touch\]\s*:is\(\.top-nav-link,\s*\.top-nav-search,\s*\.top-nav-display-btn,\s*\.top-nav-settings\)\s*\{[\s\S]*min-width:\s*var\(--control-touch\);/);
    expect(tokensCss).toMatch(/\.ash-shell\s*:is\(\.top-nav-link,\s*\.top-nav-settings\):disabled\s*\{[\s\S]*background-color:\s*transparent;[\s\S]*color:\s*var\(--disabled-fg\);/);
    expect(tokensCss).toMatch(/\.ash-shell\s*\.pill-tab:disabled\s*\{[\s\S]*background-color:\s*transparent;[\s\S]*color:\s*var\(--disabled-fg\);/);
    expect(tokensCss).toMatch(/\.top-nav-display-btn,\s*\.top-nav-settings\s*\{[\s\S]*min-width:\s*40px;[\s\S]*border:\s*0;[\s\S]*background:\s*transparent;/);
    expect(tokensCss).toMatch(/\.top-nav-display-popover\s*\{[\s\S]*width:\s*min\(17rem,\s*calc\(100cqi - var\(--space-16\)\)\);/);
    expect(tokensCss).toMatch(/\.top-nav-search-box\s*\{[\s\S]*min-height:\s*var\(--space-32\);[\s\S]*border:\s*1px solid var\(--border-input\);/);
    expect(tokensCss).toMatch(/\.top-nav-display-opt\[aria-checked="true"\]\s*\{[\s\S]*background:\s*var\(--accent-soft\);[\s\S]*color:\s*var\(--accent-on-soft\);/);
    expect(tokensCss).toMatch(/\.top-nav \.sync-status-pill\s*\{[\s\S]*min-height:\s*var\(--space-32\);/);
    expect(tokensCss).toMatch(/\.top-nav \.sync-status-pill:not\(\[data-urgent="true"\]\)/);
    expect(tokensCss).toMatch(/\.top-nav-badge\s*\{[^}]*color:\s*var\(--due\);[^}]*font-variant-numeric:\s*tabular-nums;/);
    expect(tokensCss).not.toMatch(/\.top-nav-badge\s*\{[^}]*(?:--accent|--font-mono)/);
    expect(tokensCss).toMatch(/\.pill-tab-icon\s*\{[^}]*display:\s*grid;[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto\s+minmax\(max-content,\s*1fr\);/);
    expect(tokensCss).toMatch(/\.pill-tab-badge\s*\{[^}]*grid-column:\s*3;[^}]*background:\s*var\(--due\);[^}]*color:\s*var\(--btn-primary-fg\);[^}]*font-size:\s*var\(--type-caption\);[^}]*font-variant-numeric:\s*tabular-nums;/);
    expect(tokensCss).not.toMatch(/\.pill-tab-badge\s*\{[^}]*(?:position:\s*absolute|--btn-primary-bg|--accent|--font-mono)/);
    expect(tokensCss).toMatch(/\.pill-tab-label\s*\{[^}]*white-space:\s*normal;/);
    expect(tokensCss).not.toMatch(/\.pill-tab-label\s*\{[^}]*text-overflow:\s*ellipsis;/);
    expect(tokensCss).toMatch(/\.top-nav-link\[aria-current="page"\][^{]*\{[^}]*background:\s*var\(--accent-soft\);[^}]*color:\s*var\(--accent-on-soft\);/);
    expect(tokensCss).not.toMatch(/\.top-nav-link\[aria-current="page"\]::after/);
    expect(tokensCss).toMatch(/\.sync-status-pill\[data-status="disabled"\]/);
    expect(tokensCss).toMatch(/\.floating-pill\[data-tabs="6"\]\s*\{[^}]*repeat\(6,\s*minmax\(0,\s*1fr\)\)/);
    expect(tokensCss).not.toMatch(/\.sidebar\b|\.sb-row\b/);
  });

  it('huy hiệu --due đạt tương phản >= 4,5:1 trên thanh trên và thanh dưới ở cả ba giao diện, kể cả mục đang chọn', () => {
    const lum = (hex: string) => {
      const rgb = hex.replace('#', '').match(/../g)!.map(h => parseInt(h, 16) / 255);
      const lin = rgb.map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
    };
    const ratio = (a: string, b: string) => {
      const [lo, hi] = [lum(a), lum(b)].sort((x, y) => x - y);
      return (hi + 0.05) / (lo + 0.05);
    };
    const palettes = [
      { name: 'ivory', due: '#8A4A10', onDue: '#FFFFFF', bgPage: '#FBF9F5', bgCard: '#FBF9F5', bgRaised: '#F4F0E9', activePill: '#FBF9F5' },
      { name: 'hybrid', due: '#F0B56C', onDue: '#0F1B36', bgPage: '#161A20', bgCard: '#1D222B', bgRaised: '#282F3A', activePill: '#282F3A' },
      { name: 'obsidian', due: '#F0B56C', onDue: '#0F1B36', bgPage: '#161A20', bgCard: '#1D222B', bgRaised: '#282F3A', activePill: '#282F3A' },
    ];
    for (const p of palettes) {
      // Thanh trên (thường, đang chọn, hover): chữ --due trên --bg-page, --bg-card, --bg-raised
      expect(ratio(p.due, p.bgPage), `${p.name} top-nav page`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(p.due, p.bgCard), `${p.name} top-nav card`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(p.due, p.bgRaised), `${p.name} top-nav hover`).toBeGreaterThanOrEqual(4.5);
      // Thanh dưới (thường và đang chọn): chữ --btn-primary-fg trên nền --due >= 4,5:1; viên --due nổi trên --bg-card & --active-pill-bg >= 3,0:1
      expect(ratio(p.onDue, p.due), `${p.name} pill-tab-badge text`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(p.due, p.bgCard), `${p.name} pill-tab-badge vs bar`).toBeGreaterThanOrEqual(3.0);
      expect(ratio(p.due, p.activePill), `${p.name} pill-tab-badge vs active tab`).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('SyncStatusPill trạng thái unknown (lỗi IPC) gắn data-urgent=true để không bị ẩn khi hẹp', async () => {
    mockedApi.syncGetStatus.mockRejectedValueOnce(new Error('IPC error'));
    await renderShell();
    const pill = container!.querySelector<HTMLElement>('.top-nav .sync-status-pill')!;
    expect(pill.dataset.status).toBe('unknown');
    expect(pill.dataset.urgent).toBe('true');
    expect(pill.getAttribute('aria-label')).toBe('Chưa rõ trạng thái Drive');
    expect(pill.title).toBe('Chưa rõ trạng thái Drive');
  });

  it.each([
    ['authRequired', 'Drive cần đăng nhập', true],
    ['error', 'Lỗi đồng bộ Drive', true],
    ['pausedAfterRestore', 'Drive tạm dừng', true],
    ['ready', 'Google Drive', false],
    ['disabled', 'Chưa bật Drive', false],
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
    expect(Boolean(pill.querySelector('.sync-status-ico'))).toBe(syncStatus === 'disabled');
  });

  it('điện thoại dùng thanh dưới 5 đích, tablet dọc (>= 600px) mở 6 đích thêm Sổ tay, và đồng bộ thứ tự Tìm nhanh → Cài đặt', async () => {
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
        const isTabletPortrait = w >= 600;
        await resize(w);
        await renderShell({
          activeSection: 'dashboard',
          onSelectSection: onSelect,
          onOpenTopbarSettings: onOpenSettings,
          serifReading: true,
          navBadges: { workbench: 128, library: 3, flashcards: 6, resources: 2 },
        });
        const shell = container!.querySelector<HTMLElement>('.ash-shell')!;
        expect(shell.dataset.desktop).toBeUndefined();
        expect(shell.classList.contains('reading-serif')).toBe(true);

        // Ở màn Hôm nay: thanh trên hiện chữ ASH thay vì lặp "Hôm nay".
        const mobileTopbar = container!.querySelector<HTMLElement>('header.mobile-topbar')!;
        expect(mobileTopbar.querySelector('.mobile-topbar-brand')?.textContent).toBe('ASH');
        expect(mobileTopbar.textContent).not.toContain('Hôm nay');

        const pill = container!.querySelector<HTMLElement>('nav.floating-pill')!;
        expect(pill.dataset.tabs).toBe(isTabletPortrait ? '6' : '5');
        const tabs = [...pill.querySelectorAll<HTMLButtonElement>('button.pill-tab')];
        expect(tabs.map(b => b.querySelector('.pill-tab-label')?.textContent)).toEqual(
          isTabletPortrait
            ? ['Hôm nay', 'Bàn học', 'Thư viện', 'Thẻ', 'OSCE', 'Sổ tay']
            : ['Hôm nay', 'Học', 'Thư viện', 'Thẻ', 'OSCE'],
        );
        expect(tabs.map(b => b.getAttribute('aria-label'))).toEqual(
          isTabletPortrait
            ? [
                'Hôm nay',
                'Bàn học 99+, 128 đến hạn',
                'Thư viện 3 đến hạn',
                'Thẻ 6 đến hạn, Thẻ ghi nhớ',
                'OSCE 2 đến hạn',
                'Sổ tay',
              ]
            : [
                'Hôm nay',
                'Học 99+, 128 đến hạn, Bàn học',
                'Thư viện 3 đến hạn',
                'Thẻ 6 đến hạn, Thẻ ghi nhớ',
                'OSCE 2 đến hạn',
              ],
        );
        if (isTabletPortrait) {
          expect(tabs[5].getAttribute('aria-keyshortcuts')).toBe('Alt+6');
        }
        // Huy hiệu đặt ở góc biểu tượng (.pill-tab-icon), nhãn đặt trước số trong DOM (column-reverse giữ nguyên hình), aria-hidden="true", >99 hiện "99+".
        expect(tabs[1].querySelector('.pill-tab-icon .pill-tab-badge')?.textContent).toBe('99+');
        expect(tabs[2].querySelector('.pill-tab-icon .pill-tab-badge')?.textContent).toBe('3');
        expect(tabs[3].querySelector('.pill-tab-icon .pill-tab-badge')?.textContent).toBe('6');
        expect(tabs[4].querySelector('.pill-tab-icon .pill-tab-badge')?.textContent).toBe('2');
        expect(tabs[1].querySelector('.pill-tab-label .pill-tab-badge')).toBeNull();
        for (const tab of tabs) {
          const vis = (tab.textContent ?? '').replace(/\s+/g, ' ').trim();
          const labelEl = tab.querySelector('.pill-tab-label')!;
          const badge = tab.querySelector('.pill-tab-badge');
          const aria = tab.getAttribute('aria-label')!;
          expect(aria).toContain(vis);
          if (badge) {
            expect(badge.getAttribute('aria-hidden')).toBe('true');
            expect(labelEl.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
          }
          expect(tab.classList.contains('min-h-touch')).toBe(true);
        }
        expect(pill.querySelector('[aria-haspopup]')).toBeNull();
        expect(container!.querySelector('.mobile-destinations')).toBeNull();

        const settingsBtn = container!.querySelector<HTMLButtonElement>('header.mobile-topbar button[aria-label="Cài đặt"]')!;
        const searchBtn = container!.querySelector<HTMLButtonElement>('header.mobile-topbar button[aria-label="Tìm nhanh"]')!;
        expect(settingsBtn).not.toBeNull();
        expect(settingsBtn.classList.contains('min-h-touch')).toBe(true);
        expect(settingsBtn.classList.contains('min-w-12')).toBe(true);
        expect(searchBtn.classList.contains('min-w-12')).toBe(true);
        expect(settingsBtn.getAttribute('aria-haspopup')).toBe('dialog');
        // Đồng bộ thứ tự không gian với màn ngang: Tìm nhanh nằm trước Cài đặt.
        expect(searchBtn.compareDocumentPosition(settingsBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }

      // Khi không truyền onOpenTopbarSettings, bấm nút Cài đặt rơi về navigate('settings').
      await resize(390);
      await renderShell({ activeSection: 'dashboard', onSelectSection: onSelect });
      await act(async () => container!.querySelector<HTMLButtonElement>('header.mobile-topbar button[aria-label="Cài đặt"]')!.click());
      expect(onSelect).toHaveBeenLastCalledWith('settings');

      // Khóa Thi thử trên mobile: tất cả nút bị khóa đều có lý do LOCKED_TOOLTIP, aria-disabled và gỡ aria-keyshortcuts.
      await renderShell({ activeSection: 'workbench', commandPaletteLocked: true });
      const lockedMobileTabs = [...container!.querySelectorAll<HTMLButtonElement>('nav.floating-pill button.pill-tab:disabled')];
      expect(lockedMobileTabs).toHaveLength(4);
      for (const tab of lockedMobileTabs) {
        expect(tab.getAttribute('aria-disabled')).toBe('true');
        expect(tab.title).toBe(LOCKED_TOOLTIP);
        expect(tab.getAttribute('aria-keyshortcuts')).toBeNull();
      }
      const lockedTopbarSettings = container!.querySelector<HTMLButtonElement>('header.mobile-topbar button[aria-label="Cài đặt"]')!;
      const lockedTopbarSearch = container!.querySelector<HTMLButtonElement>('header.mobile-topbar button[aria-label="Tìm nhanh"]')!;
      expect(lockedTopbarSettings.disabled).toBe(true);
      expect(lockedTopbarSettings.getAttribute('aria-disabled')).toBe('true');
      expect(lockedTopbarSettings.title).toBe(LOCKED_TOOLTIP);
      expect(lockedTopbarSearch.disabled).toBe(true);
      expect(lockedTopbarSearch.getAttribute('aria-disabled')).toBe('true');
      expect(lockedTopbarSearch.title).toBe(LOCKED_TOOLTIP);
      expect(lockedTopbarSearch.getAttribute('aria-keyshortcuts')).toBeNull();

      // Các màn khác hiển thị ASH kèm tên màn hiện tại ở mobile-topbar.
      await renderShell({ activeSection: 'library', breadcrumbTitle: 'Thư viện', breadcrumbSub: "Miller's" });
      const libTopbar = container!.querySelector<HTMLElement>('header.mobile-topbar')!;
      expect(libTopbar.querySelector('.mobile-topbar-brand')?.textContent).toBe('ASH');
      expect(libTopbar.textContent).toContain('Thư viện');
      expect(libTopbar.textContent).toContain("Miller's");

      // Bấm OSCE trực tiếp trên thanh dưới trả tiêu điểm về main.
      await renderShell({ activeSection: 'dashboard', onSelectSection: onSelect });
      const osceTab = container!.querySelector<HTMLButtonElement>('nav.floating-pill button[aria-label="OSCE"]')!;
      osceTab.focus();
      await act(async () => osceTab.click());
      expect(onSelect).toHaveBeenLastCalledWith('resources');
      expect(document.activeElement).toBe(container!.querySelector('main'));

      // Xoay ngang 1200px chuyển sang thanh trên, xoay ngang khi hideMobileChrome giữ data-study-focus và ẩn mobile-topbar + floating-pill.
      await resize(1200);
      expect(container!.querySelector<HTMLElement>('.ash-shell')!.dataset.desktop).toBe('true');

      await renderShell({ activeSection: 'workbench', hideMobileChrome: true });
      expect(container!.querySelector<HTMLElement>('.ash-shell')!.dataset.desktop).toBeUndefined();
      expect(container!.querySelector<HTMLElement>('.ash-shell')!.dataset.studyFocus).toBe('true');
      const hiddenTopbar = container!.querySelector<HTMLElement>('header.mobile-topbar')!;
      expect(hiddenTopbar.classList.contains('is-hidden')).toBe(true);
      expect(hiddenTopbar.getAttribute('aria-hidden')).toBe('true');
      expect(hiddenTopbar.hasAttribute('inert')).toBe(true);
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
        'header.top-nav button[aria-label="Thư viện"]',
        'header.top-nav button[aria-label="Thẻ ghi nhớ"]',
        'header.top-nav button[aria-label="OSCE"]',
        'header.top-nav button[aria-label="Sổ tay"]',
        'header.top-nav button[aria-label="Cài đặt"]',
        'header.top-nav .top-nav-search',
      ];
      for (const sel of lockedButtons) {
        const btn = container!.querySelector<HTMLButtonElement>(sel)!;
        expect(btn.disabled).toBe(true);
        expect(btn.getAttribute('aria-disabled')).toBe('true');
        expect(btn.title).toBe(LOCKED_TOOLTIP);
        expect(btn.getAttribute('aria-keyshortcuts')).toBeNull();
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

      await renderOverlay(true);
      await act(async () => container!.querySelector<HTMLButtonElement>('[data-testid="trigger-drive-reset"]')!.click());
      await renderOverlay(false);
      expect(container!.textContent).toContain('Đã tải lại dữ liệu từ Google Drive.');
      expect(container!.textContent).not.toContain('Đã khôi phục dữ liệu từ bản sao lưu.');

      // Mở overlay ở 390px rồi xoay ngang lên 1200px (desktop=true, ẩn mobile-topbar) trước khi đóng -> phải trả focus về <main> thay vì nút Cài đặt bị ẩn.
      await resize(390);
      await renderOverlay(true);
      await resize(1200);
      await renderOverlay(false);
      expect(shell.dataset.desktop).toBe('true');
      expect(document.activeElement).toBe(container!.querySelector('main'));
    } finally {
      await resize(oldWidth);
      ua.mockRestore();
    }
  });

  it('tự nhận biết tràn nội dung thật bằng ResizeObserver khi textZoom 200% (rem vẫn 16px): thu gọn theo bậc, chống dao động ở biên và đo lại khi cỡ chữ/phông/huy hiệu đổi', async () => {
    const observers: Array<{ cb: ResizeObserverCallback; targets: Set<Element> }> = [];
    class FakeResizeObserver {
      private record: { cb: ResizeObserverCallback; targets: Set<Element> };
      constructor(cb: ResizeObserverCallback) {
        this.record = { cb, targets: new Set() };
        observers.push(this.record);
      }
      observe(el: Element) { this.record.targets.add(el); }
      unobserve(el: Element) { this.record.targets.delete(el); }
      disconnect() { this.record.targets.clear(); }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const fireResize = async () => {
      await act(async () => {
        for (const obs of observers) {
          if (obs.targets.size > 0) obs.cb([], {} as ResizeObserver);
        }
        await Promise.resolve();
      });
    };

    // Mô hình đo hình học thực tế theo data-fit (giống Android WebView textZoom=200 mà rem vẫn 16px).
    const sim = {
      available: 1200,
      brandW: 85,
      brandH: 56,
      brandFont: '40px',
      needByFit: {
        full: 1351,
        compact: 1053,
        stacked: 820,
        icons: 520,
        'icons-stacked': 270,
      } as Record<string, number>,
      stackedLinksNeed: 820,
    };

    const installMetrics = (header: HTMLElement) => {
      const bar = header.querySelector<HTMLElement>('.top-nav-bar')!;
      const brand = header.querySelector<HTMLElement>('.top-nav-brand')!;
      const links = header.querySelector<HTMLElement>('.top-nav-links')!;
      const settingsBtn = header.querySelector<HTMLElement>('.top-nav-settings')!;
      const fit = () => header.dataset.fit ?? 'full';

      Object.defineProperty(bar, 'clientWidth', { configurable: true, get: () => sim.available });
      Object.defineProperty(bar, 'scrollWidth', {
        configurable: true,
        get: () => {
          const mode = fit();
          return Math.max(sim.available, sim.needByFit[mode] ?? sim.available);
        },
      });
      bar.getBoundingClientRect = () =>
        ({ left: 0, right: sim.available, top: 0, bottom: 48, width: sim.available, height: 48 } as DOMRect);

      Object.defineProperty(brand, 'offsetWidth', { configurable: true, get: () => sim.brandW });
      Object.defineProperty(brand, 'offsetHeight', { configurable: true, get: () => sim.brandH });
      brand.getBoundingClientRect = () =>
        ({ left: 8, right: 8 + sim.brandW, top: 0, bottom: sim.brandH, width: sim.brandW, height: sim.brandH } as DOMRect);

      Object.defineProperty(links, 'clientWidth', {
        configurable: true,
        get: () => (fit() === 'stacked' ? Math.max(0, sim.available - 16) : 740),
      });
      Object.defineProperty(links, 'scrollWidth', {
        configurable: true,
        get: () => (fit() === 'stacked' ? sim.stackedLinksNeed : 740),
      });

      settingsBtn.getBoundingClientRect = () => {
        const right = sim.needByFit[fit()] ?? sim.available;
        return { left: right - 48, right, top: 0, bottom: 48, width: 48, height: 48 } as DOMRect;
      };
    };

    // 1) 1200x752 font_scale 2.0 (tràn 151px ở full, 1053px ở compact): tự hạ xuống compact.
    await renderShell({ activeSection: 'dashboard', serifReading: false });
    const header = container!.querySelector<HTMLElement>('header.top-nav')!;
    installMetrics(header);
    // Đảm bảo ResizeObserver quan sát cả bar và brand (phát hiện textZoom).
    expect(observers.some(o => o.targets.has(header.querySelector('.top-nav-bar')!) && o.targets.has(header.querySelector('.top-nav-brand')!))).toBe(true);

    await fireResize();
    expect(header.dataset.fit).toBe('compact');

    // 2) Chống dao động ở biên (hysteresis = 24px):
    // full cần 1351 -> mở rộng trong vùng chết [1200..1374] KHÔNG được bật lại full!
    const transitions: Array<string | undefined> = [];
    const mo = new MutationObserver(() => transitions.push(header.dataset.fit));
    mo.observe(header, { attributes: true, attributeFilter: ['data-fit'] });
    for (const w of [1200, 1280, 1350, 1351, 1360, 1374]) {
      sim.available = w;
      await fireResize();
      expect(header.dataset.fit).toBe('compact');
    }
    expect(transitions).toHaveLength(0);

    // Vượt qua biên trễ 1351 + 24 = 1375 -> mở lại full.
    sim.available = 1375;
    await fireResize();
    expect(header.dataset.fit).toBeUndefined();

    // Dao động ngược trong vùng [1374..1351] vẫn đủ chỗ cho full -> KHÔNG giật lại compact.
    transitions.length = 0;
    for (const w of [1374, 1360, 1352, 1351]) {
      sim.available = w;
      await fireResize();
      expect(header.dataset.fit).toBeUndefined();
    }
    expect(transitions).toHaveLength(0);

    // Ca đối kháng: hạ xuống compact ở 1349, rồi phóng lên 1375 nhưng giả lập full bất ngờ cần 1385
    // -> chỉ thử mở 1 lần rồi dừng hẳn ở compact, không vòng lặp.
    sim.available = 1349;
    await fireResize();
    expect(header.dataset.fit).toBe('compact');
    sim.needByFit.full = 1385;
    sim.available = 1375;
    transitions.length = 0;
    for (let i = 0; i < 6; i++) await fireResize();
    expect(header.dataset.fit).toBe('compact');
    expect(transitions.length).toBeLessThanOrEqual(2);
    mo.disconnect();

    // 3) Có huy hiệu làm compact vẫn tràn (1225 > 1200) -> tự xuống 2 dòng (stacked);
    //    hẹp xuống 768 mà hàng chữ 2 vẫn tràn (820 > 752) -> xuống icons;
    //    hẹp xuống 360 mà 1 dòng icon tràn (520 > 360) -> xuống icons-stacked.
    sim.available = 1200;
    sim.needByFit.full = 1407;
    sim.needByFit.compact = 1225;
    sim.stackedLinksNeed = 820;
    await renderShell({
      activeSection: 'dashboard',
      navBadges: { workbench: 128, flashcards: 6, resources: 2 },
    });
    expect(header.dataset.fit).toBe('stacked');

    sim.available = 768;
    await fireResize();
    expect(header.dataset.fit).toBe('icons');

    sim.available = 360;
    await fireResize();
    expect(header.dataset.fit).toBe('icons-stacked');

    // 4) Đổi lại cỡ chữ (font_scale 2.0 -> 1.0, brand thu nhỏ ở nguyên 1200px) -> tự phục hồi full.
    sim.available = 1200;
    sim.brandW = 44;
    sim.brandH = 28;
    sim.needByFit.full = 900;
    sim.needByFit.compact = 740;
    await fireResize();
    expect(header.dataset.fit).toBeUndefined();

    // 5) Đổi phông (serifReading) và đổi huy hiệu / data-kbd đều kích hoạt đo lại.
    sim.needByFit.full = 1240;
    sim.needByFit.compact = 980;
    await renderShell({ activeSection: 'dashboard', serifReading: true, navBadges: { workbench: 128 } });
    expect(header.dataset.fit).toBe('compact');

    sim.needByFit.full = 920;
    await renderShell({ activeSection: 'dashboard', serifReading: false, navBadges: {} });
    expect(header.dataset.fit).toBeUndefined();

    // 6) Đổi data-kbd (hiện/ẩn phím tắt Ctrl+K) và font web nạp xong (loadingdone) đều đo lại.
    sim.needByFit.full = 1230;
    sim.needByFit.compact = 980;
    await act(async () => {
      document.documentElement.dataset.kbd = document.documentElement.dataset.kbd === '1' ? '0' : '1';
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(header.dataset.fit).toBe('compact');

    sim.needByFit.full = 900;
    await act(async () => {
      document.documentElement.style.fontSize = '100%';
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(header.dataset.fit).toBeUndefined();
    await act(async () => {
      document.documentElement.style.fontSize = '';
      await Promise.resolve();
    });

    // CSS giữ nguyên 3 mốc @container chuẩn và có đủ 4 bậc data-fit dùng token.
    expect(tokensCss).toContain('data-fit="compact"');
    expect(tokensCss).toContain('data-fit="stacked"');
    expect(tokensCss).toContain('data-fit="icons"');
    expect(tokensCss).toContain('data-fit="icons-stacked"');
  });

  it('đo lại khi document.fonts loadingdone hoàn tất và khi cửa sổ Windows hẹp vẫn tràn 1 dòng biểu tượng', async () => {
    const observers: Array<{ cb: ResizeObserverCallback; targets: Set<Element> }> = [];
    class FakeResizeObserver {
      private record: { cb: ResizeObserverCallback; targets: Set<Element> };
      constructor(cb: ResizeObserverCallback) {
        this.record = { cb, targets: new Set() };
        observers.push(this.record);
      }
      observe(el: Element) { this.record.targets.add(el); }
      unobserve(el: Element) { this.record.targets.delete(el); }
      disconnect() { this.record.targets.clear(); }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const listeners = new Set<() => void>();
    const fakeFonts = {
      status: 'loaded',
      ready: Promise.resolve(),
      addEventListener: (_: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    };
    const oldFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    const oldPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
    const oldWidth = window.innerWidth;
    Object.defineProperty(document, 'fonts', { configurable: true, value: fakeFonts });
    Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Win32' });
    try {
      await renderShell({ activeSection: 'dashboard' });
      const header = container!.querySelector<HTMLElement>('header.top-nav')!;
      const bar = header.querySelector<HTMLElement>('.top-nav-bar')!;
      let available = 1200;
      let fullNeed = 1240;
      Object.defineProperty(bar, 'clientWidth', { configurable: true, get: () => available });
      Object.defineProperty(bar, 'scrollWidth', {
        configurable: true,
        get: () => (header.dataset.fit ? Math.min(available, 960) : fullNeed),
      });
      await act(async () => {
        for (const o of observers) if (o.targets.size > 0) o.cb([], {} as ResizeObserver);
        await Promise.resolve();
      });
      expect(header.dataset.fit).toBe('compact');

      // Webfont tải xong làm chữ gọn lại -> tự mở về full.
      fullNeed = 900;
      await act(async () => {
        for (const fn of listeners) fn();
        await Promise.resolve();
      });
      expect(header.dataset.fit).toBeUndefined();

      // Windows hẹp (<768px) ở 340px vẫn tràn 1 dòng biểu tượng -> nhảy thẳng icons-stacked.
      available = 340;
      fullNeed = 420;
      await act(async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 340, writable: true });
        window.dispatchEvent(new Event('resize'));
      });
      expect(header.dataset.narrowWin).toBe('true');
      expect(header.dataset.fit).toBe('icons-stacked');
    } finally {
      if (oldFonts) Object.defineProperty(document, 'fonts', oldFonts);
      else Reflect.deleteProperty(document, 'fonts');
      if (oldPlatform) Object.defineProperty(navigator, 'platform', oldPlatform);
      else Reflect.deleteProperty(navigator, 'platform');
      await act(async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: oldWidth, writable: true });
        window.dispatchEvent(new Event('resize'));
      });
    }
  });

  it('RM-16d3 · khung AppShell/TopNav dùng .ash-btn, bỏ disabled:opacity-* và không ngắt giữa từ ở 200%', async () => {
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
    const oldWidth = window.innerWidth;
    try {
      await act(async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390, writable: true });
        window.dispatchEvent(new Event('resize'));
      });
      await renderShell({
        activeSection: 'dashboard',
        commandPaletteLocked: true,
        settingsOverlay: { content: <div>Nội dung</div>, onClose: vi.fn() },
      });

      const mobileSettings = container!.querySelector<HTMLButtonElement>('header.mobile-topbar button[aria-label="Cài đặt"]')!;
      const mobileSearch = container!.querySelector<HTMLButtonElement>('header.mobile-topbar button[aria-label="Tìm nhanh"]')!;
      const overlayClose = container!.querySelector<HTMLButtonElement>('dialog.settings-overlay button[aria-label="Đóng Cài đặt"]')!;
      for (const btn of [mobileSettings, mobileSearch, overlayClose]) {
        expect(btn.classList.contains('ash-btn')).toBe(true);
        expect(btn.classList.contains('min-h-touch')).toBe(true);
        expect(btn.dataset.size).toBe('icon');
        expect(btn.className).not.toMatch(/\b(?:primary|secondary|ghost|icon|segmented)-btn\b|disabled:opacity-|md:min-h-/);
      }
      expect(container!.querySelectorAll('dialog.settings-overlay [style], dialog.settings-overlay[style]')).toHaveLength(0);

      // Mở bảng Hiển thị trên desktop: 4 tùy chọn dùng .ash-btn (0 ghost-btn) + min-h-touch.
      await act(async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280, writable: true });
        window.dispatchEvent(new Event('resize'));
      });
      await renderShell({ activeSection: 'dashboard' });
      await act(async () => container!.querySelector<HTMLButtonElement>('.top-nav-display-btn')!.click());
      const displayOpts = [...container!.querySelectorAll<HTMLButtonElement>('#top-nav-display-popover button.top-nav-display-opt')];
      expect(displayOpts).toHaveLength(4);
      for (const opt of displayOpts) {
        expect(opt.classList.contains('ash-btn')).toBe(true);
        expect(opt.classList.contains('min-h-touch')).toBe(true);
        expect(opt.dataset.variant).toBe('secondary');
        expect(opt.classList.contains('ghost-btn')).toBe(false);
        expect(opt.className).not.toMatch(/md:min-h-|disabled:opacity-/);
      }
    } finally {
      await act(async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: oldWidth, writable: true });
        window.dispatchEvent(new Event('resize'));
      });
      ua.mockRestore();
    }

    // Kiểm tra hợp đồng CSS RM-16d3 bằng AST PostCSS trên đúng từng rule (không dùng regex xuyên ngoặc):
    // .ash-btn/.ash-seg/.top-nav-display-opt dùng overflow-wrap: break-word, và hàng Hiển thị thẳng cột 50/50 ở 100% + tự wrap ở 200%.
    const sheet = parse(tokensCss);
    const declsOf = (selector: string) => {
      const map = new Map<string, string>();
      sheet.walkRules(rule => {
        if (rule.parent?.type === 'atrule' && rule.parent.name === 'media') return;
        if (rule.selectors.some(sel => sel.trim() === selector)) {
          rule.walkDecls(d => { map.set(d.prop, d.value.trim()); });
        }
      });
      return map;
    };
    expect(declsOf('.ash-btn').get('overflow-wrap')).toBe('break-word');
    expect(declsOf('.ash-seg').get('overflow-wrap')).toBe('break-word');
    expect(declsOf('.top-nav-display-row').get('display')).toBe('flex');
    expect(declsOf('.top-nav-display-row').get('flex-wrap')).toBe('wrap');
    expect(declsOf('.top-nav-display-opt').get('overflow-wrap')).toBe('break-word');
    expect(declsOf('.top-nav-display-opt').get('flex')).toBe('1 1 calc(50% - var(--space-6) / 2)');
    expect(declsOf('.pill-tab').get('flex-direction')).toBe('column-reverse');
  });

  it('#241 · tên đọc thanh trên và thanh dưới chứa nguyên văn chữ hiển thị theo đúng thứ tự, và thanh trên đo lại độ vừa khi nội dung Reader đổi ở 960px', async () => {
    await renderShell({
      activeSection: 'dashboard',
      navBadges: { workbench: 10, flashcards: 6 },
    });
    const topWb = container!.querySelector<HTMLButtonElement>('header.top-nav button[aria-label="Bàn học 10 đến hạn"]')!;
    const topFc = container!.querySelector<HTMLButtonElement>('header.top-nav button[aria-label="Thẻ ghi nhớ 6 đến hạn"]')!;
    expect(topWb.textContent).toBe('Bàn học 10');
    expect(topFc.textContent).toBe('Thẻ ghi nhớ 6');

    const pillWb = container!.querySelector<HTMLButtonElement>('nav.floating-pill button[aria-label="Học 10 đến hạn, Bàn học"]')!;
    const pillFc = container!.querySelector<HTMLButtonElement>('nav.floating-pill button[aria-label="Thẻ 6 đến hạn, Thẻ ghi nhớ"]')!;
    expect(pillWb.textContent).toBe('Học 10');
    expect(pillFc.textContent).toBe('Thẻ 6');
    expect(pillWb.firstElementChild?.classList.contains('pill-tab-label')).toBe(true);
    expect(pillFc.firstElementChild?.classList.contains('pill-tab-label')).toBe(true);

    // Thanh trên ở Reader 960px: không nhảy vọt sang stacked khi Observer gọi lại trước commit, và đo lại khi breadcrumbSub / theme đổi.
    const observers: Array<{ cb: ResizeObserverCallback; targets: Set<Element> }> = [];
    class FakeResizeObserver {
      private record: { cb: ResizeObserverCallback; targets: Set<Element> };
      constructor(cb: ResizeObserverCallback) {
        this.record = { cb, targets: new Set() };
        observers.push(this.record);
      }
      observe(el: Element) { this.record.targets.add(el); }
      unobserve(el: Element) { this.record.targets.delete(el); }
      disconnect() { this.record.targets.clear(); }
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    await renderShell({
      activeSection: 'library',
      theme: 'dark',
      surfaceMode: 'hybrid',
      navBadges: { workbench: 10, flashcards: 6 },
    });
    const header = container!.querySelector<HTMLElement>('header.top-nav')!;
    const bar = header.querySelector<HTMLElement>('.top-nav-bar')!;
    const need = () => {
      if (header.dataset.fit) return 724;
      return header.querySelector('.top-nav-sub') ? 970 : 954;
    };
    Object.defineProperty(bar, 'clientWidth', { configurable: true, get: () => 960 });
    Object.defineProperty(bar, 'scrollWidth', { configurable: true, get: () => Math.max(960, need()) });

    // Mở sách (thêm breadcrumbSub) ở 960px trên cả 3 giao diện -> chuyển gọn sang compact, không tràn và không nhảy sang stacked.
    for (const [theme, surfaceMode] of [['light', 'hybrid'], ['dark', 'hybrid'], ['dark', 'uniform']] as const) {
      await renderShell({
        activeSection: 'library',
        theme,
        surfaceMode,
        breadcrumbSub: 'Giáo trình Gây mê Hồi sức tổng hợp (QA synthetic)',
        navBadges: { workbench: 10, flashcards: 6 },
      });
      expect(header.dataset.fit, `${theme}/${surfaceMode}`).toBe('compact');
      expect(bar.scrollWidth).toBeLessThanOrEqual(bar.clientWidth);
    }

    // Về Tủ sách (bỏ breadcrumbSub) -> tự đo lại và phục hồi full.
    await renderShell({
      activeSection: 'library',
      theme: 'dark',
      surfaceMode: 'hybrid',
      breadcrumbSub: undefined,
      navBadges: { workbench: 10, flashcards: 6 },
    });
    expect(header.dataset.fit).toBeUndefined();
  });
});
