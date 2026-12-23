import { act, StrictMode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn(async () => undefined) }));
vi.mock('../lib/tauriApi', () => ({ ashApi: {
  syncGetStatus: async () => ({ syncStatus: 'disabled', oauthConfigured: false, hasSealedToken: false }),
  libraryListBooks: async () => [],
} }));
vi.mock('../features/settings/SettingsView', () => ({ SettingsView: () => null }));

import { AppShell } from './AppShell';
import { CommandPalette } from './CommandPalette';
import { UiPrefsContext } from '../lib/uiPrefs';

let host: HTMLElement;
let root: Root;
const text = () => document.activeElement?.textContent ?? '';
const key = (init: KeyboardEventInit) => act(async () => {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
});

function Shell({ children }: { children?: React.ReactNode }) {
  const [palette, setPalette] = useState(false);
  return (
    <AppShell activeSection="workbench" onSelectSection={() => {}} theme="dark" onToggleTheme={() => {}}
      serifReading={false} onToggleSerif={() => {}} onOpenCommandPalette={() => setPalette(true)}
      breadcrumbTitle="Bàn học">
      {children}
      <CommandPalette isOpen={palette} onClose={() => setPalette(false)} onSelectSection={() => {}}
        onOpenBook={() => {}} onOpenQuestion={() => {}} onToggleTheme={() => {}} onToggleSerif={() => {}}
        theme="dark" serifReading={false} />
    </AppShell>
  );
}
const render = (children?: React.ReactNode) => act(async () => root.render(<StrictMode><Shell>{children}</Shell></StrictMode>));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('innerWidth', 1280);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const android = () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android');
  vi.stubGlobal('innerWidth', 390);
};

describe('Phím cấp khung (#271)', () => {
  it('liên kết bỏ qua đứng đầu và đưa tiêu điểm vào nội dung, Android không có', async () => {
    await render();
    const link = host.querySelector<HTMLElement>('.ash-shell')!.querySelector<HTMLElement>('a, button')!;
    expect(link.textContent).toBe('Tới nội dung chính');
    await act(async () => link.click());
    expect(document.activeElement).toBe(host.querySelector('main'));
    expect(location.hash).toBe('');
    await act(async () => root.render(null));
    android();
    await render();
    expect(host.querySelector('.skip-link')).toBeNull();
  });

  it('F6 và Shift+F6 vòng qua các vùng đang hiện, bỏ vùng ẩn và thanh công cụ lồng', async () => {
    await render(<>
      <div className="workbench-subbar"><button>Thiết lập</button></div>
      <button>Đáp án</button>
      <input aria-label="Ghi chú" />
      <dialog open className="split-pane is-docked">
        <div className="pdf-toolbar"><button>Trang trước</button></div>
      </dialog>
      <dialog><aside><button>Mục lục đóng</button></aside></dialog>
      <aside inert><button>Khung ẩn</button></aside>
      <aside>Chỉ có chữ</aside>
    </>);
    host.querySelector<HTMLElement>('.mobile-topbar')!.style.display = 'none';
    host.querySelector<HTMLElement>('.floating-pill')!.style.display = 'none';
    const main = host.querySelector('main');
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) {
      await key({ key: 'F6' });
      seen.push(document.activeElement === main ? 'main' : text());
    }
    expect(seen).toEqual(['Bàn học', 'Thiết lập', 'main', 'Trang trước', 'Bàn học']);
    await key({ key: 'F6', shiftKey: true });
    expect(text()).toBe('Trang trước');

    // Ô nhập, bộ gõ và hộp đang mở giữ nguyên tiêu điểm.
    const input = host.querySelector('input')!;
    input.focus();
    await key({ key: 'F6' });
    await key({ key: '/', ctrlKey: true });
    expect(document.activeElement).toBe(input);
    host.querySelector<HTMLElement>('.workbench-subbar button')!.focus();
    await key({ key: 'F6', keyCode: 229 });
    await key({ key: 'F6', isComposing: true });
    expect(text()).toBe('Thiết lập');
    await key({ key: '/', ctrlKey: true });
    const close = document.activeElement;
    expect(close?.getAttribute('aria-label')).toBe('Đóng bảng phím tắt');
    await key({ key: 'F6' });
    expect(document.activeElement).toBe(close);
    await key({ key: 'Escape' });
    expect(host.querySelector('.shortcuts-dialog')).toBeNull();
    expect(text()).toBe('Thiết lập');
  });

  it('F6 vào trang sách thay cho main để cuộn được bằng phím', async () => {
    await render(<div className="ash-paper-surface" tabIndex={0}>Trang sách</div>);
    host.querySelector<HTMLElement>('main')!.focus();
    await key({ key: 'F6', shiftKey: true });
    await key({ key: 'F6' });
    expect(text()).toBe('Trang sách');
  });

  it('F6 không dừng ở thanh trượt hay ô nhập, vì phím tắt bị bỏ qua ở đó', async () => {
    await render(<div className="pdf-scrubber-bar"><input type="range" /><button>Trang sau</button></div>);
    host.querySelector<HTMLElement>('main')!.focus();
    await key({ key: 'F6' });
    expect(text()).toBe('Trang sau');
  });

  it('F6 bỏ qua vùng chỉ còn ô nhập và vùng nằm trong thẻ cha đang ẩn', async () => {
    await render(<>
      <div style={{ display: 'none' }}><div className="workbench-subbar"><button>Thanh ẩn</button></div></div>
      <div className="pdf-scrubber-bar">
        <button disabled>Trang trước</button><input type="range" /><input inputMode="numeric" /><button disabled>Trang sau</button>
      </div>
    </>);
    host.querySelector<HTMLElement>('.mobile-topbar')!.style.display = 'none';
    host.querySelector<HTMLElement>('.floating-pill')!.style.display = 'none';
    const main = host.querySelector('main')!;
    for (const shiftKey of [false, true]) {
      main.focus();
      const seen: string[] = [];
      for (let i = 0; i < 3; i++) {
        await key({ key: 'F6', shiftKey });
        seen.push(document.activeElement === main ? 'main' : text());
      }
      expect(seen).toEqual(['Bàn học', 'main', 'Bàn học']);
    }
  });

  it('bảng lệnh mở bảng phím tắt, ẩn phím một ký tự khi đã tắt', async () => {
    const prefs = { singleKeyShortcuts: false, windows: false } as unknown as React.ContextType<typeof UiPrefsContext>;
    await act(async () => root.render(<UiPrefsContext.Provider value={prefs}><Shell /></UiPrefsContext.Provider>));
    await act(async () => host.querySelector<HTMLElement>('.top-nav-search')!.click());
    const row = [...host.querySelectorAll<HTMLElement>('.cmd-row')].find(el => el.textContent?.includes('Phím tắt'))!;
    await act(async () => row.click());
    const dialogs = host.querySelectorAll('dialog[open]');
    expect(dialogs).toHaveLength(1);
    const keys = [...dialogs[0].querySelectorAll('kbd')].map(el => el.textContent);
    expect(keys).toEqual(expect.arrayContaining(['Ctrl+K', 'F6', 'Enter', 'Space', 'Ctrl+F']));
    for (const single of ['H', 'C', 'B', '1', '4', '5']) expect(keys).not.toContain(single);
    expect(dialogs[0].textContent).toContain('đang tắt trong Cài đặt');
    expect(dialogs[0].textContent).not.toContain('Cỡ chữ giao diện');
  });

  it('Android chỉ có lối vào khi đã nhận bàn phím rời', async () => {
    android();
    await render();
    const open = () => act(async () => {
      const button = host.querySelector<HTMLElement>('.mobile-topbar [aria-label="Tìm nhanh"]')!;
      button.focus();
      button.click();
    });
    const has = () => [...host.querySelectorAll('.cmd-row')].some(el => el.textContent?.includes('Phím tắt'));
    await open();
    expect(has()).toBe(false);
    await key({ key: 'Escape' });
    await key({ key: 'Tab' });
    await open();
    expect(has()).toBe(true);
  });
});
