import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { invokeMock, isTauriMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  isTauriMock: vi.fn(() => true),
}));

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: isTauriMock,
  invoke: invokeMock,
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock('./lib/tauriApi', () => ({
  ashApi: {
    studyListSessions: vi.fn(async () => []),
    practiceGetSession: vi.fn(async () => null),
    libraryListBooks: vi.fn(async () => []),
    qbankSearchFts: vi.fn(async () => []),
    resourceSearch: vi.fn(async () => []),
    dashboardGetSnapshot: vi.fn(async () => null),
    srsGetQueueCounts: vi.fn(async () => ({ qbankDueCount: 0, flashcardDueCount: 0 })),
    syncGetStatus: vi.fn(async () => ({
      deviceId: 'dev-win',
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
    })),
    backupListVerified: vi.fn(async () => []),
  },
}));

vi.mock('./features/dashboard/DashboardView', () => ({
  DashboardView: () => (
    <div data-testid="win-dashboard">
      <input data-testid="win-input" type="text" />
    </div>
  ),
}));

vi.mock('./features/library/LibraryView', () => ({
  LibraryView: (props: { onActiveBookChange?: (book: { id: string; title: string } | null) => void }) => (
    <div data-testid="win-library">
      <button
        type="button"
        data-testid="open-book-btn"
        onClick={() => props.onActiveBookChange?.({ id: 'b1', title: 'Miller Anesthesia' })}
      >
        Mở sách
      </button>
      <div className="pdf-reader" data-testid="mock-reader" />
    </div>
  ),
}));

vi.mock('./features/workbench/WorkbenchView', () => ({
  WorkbenchView: () => <div data-testid="win-workbench" />,
}));

vi.mock('./features/flashcards/FlashcardsView', () => ({
  FlashcardsView: () => <div data-testid="win-flashcards" />,
}));

vi.mock('./features/resources/Resources', () => ({
  Resources: () => <div data-testid="win-resources" />,
}));

vi.mock('./features/settings/SettingsView', () => ({
  SettingsView: () => <div data-testid="win-settings" />,
}));

import { App } from './App';

let container: HTMLDivElement;
let root: Root;

function setupPrefsIpc(initialScale?: number) {
  let revision = 1;
  let prefs: Record<string, unknown> = {
    version: 1,
    exists: true,
    corrupt: false,
    sequence: 1,
    ...(initialScale !== undefined ? { uiFontScale: initialScale } : {}),
  };
  invokeMock.mockImplementation(async (cmd: string, args?: { patch?: Record<string, unknown>; sequence?: number }) => {
    if (cmd === 'ui_prefs_get') return { ...prefs, revision };
    if (cmd === 'ui_prefs_set') {
      revision += 1;
      prefs = { ...prefs, ...(args?.patch ?? {}), sequence: args?.sequence ?? 1 };
      return { ...prefs, revision };
    }
    return null;
  });
}

beforeEach(() => {
  invokeMock.mockReset();
  isTauriMock.mockReturnValue(true);
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
  setupPrefsIpc();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.documentElement.style.fontSize = '';
  delete (window as Window & { __ASH_STARTUP_FONT_SCALE__?: unknown }).__ASH_STARTUP_FONT_SCALE__;
  sessionStorage.clear();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('RM-27 · Phím Ctrl + = / - / 0 trên Windows ngoài Reader', () => {
  it('tăng, giảm, đặt lại cỡ chữ ngoài Reader và bỏ qua trong ô nhập, IME và trong Reader', async () => {
    await act(async () => root.render(<App />));
    expect(document.documentElement.style.fontSize).toBe('');

    const dispatch = (init: KeyboardEventInit, target: EventTarget = window) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      act(() => {
        target.dispatchEvent(event);
      });
      return event;
    };

    // Ctrl+= tăng 100 -> 125 -> 150, Ctrl+- giảm 150 -> 125, Ctrl+0 về 100.
    expect(dispatch({ key: '=', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(document.documentElement.style.fontSize).toBe('125%');

    expect(dispatch({ key: '+', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(document.documentElement.style.fontSize).toBe('150%');

    expect(dispatch({ key: '-', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(document.documentElement.style.fontSize).toBe('125%');

    // Khi focus ô nhập liệu hoặc đang gõ IME: bỏ qua hoàn toàn.
    const input = container.querySelector<HTMLInputElement>('[data-testid="win-input"]')!;
    input.focus();
    expect(dispatch({ key: '=', ctrlKey: true }, input).defaultPrevented).toBe(false);
    expect(document.documentElement.style.fontSize).toBe('125%');
    input.blur();

    expect(dispatch({ key: '=', ctrlKey: true, isComposing: true }).defaultPrevented).toBe(false);
    expect(dispatch({ key: '=', ctrlKey: true, keyCode: 229 }).defaultPrevented).toBe(false);
    expect(document.documentElement.style.fontSize).toBe('125%');

    // Ctrl+0 đặt lại 100%.
    expect(dispatch({ key: '0', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(document.documentElement.style.fontSize).toBe('');

    // Trong Reader (.pdf-reader hiện diện): App không chặn Ctrl+=/−/0 để Reader tự zoom trang PDF.
    const libBtn = container.querySelector<HTMLButtonElement>('header.top-nav button[aria-label^="Thư viện"]')!;
    await act(async () => libBtn.click());
    expect(container.querySelector('.pdf-reader')).not.toBeNull();
    const setCallsBefore = invokeMock.mock.calls.filter(([cmd]) => cmd === 'ui_prefs_set').length;
    expect(dispatch({ key: '=', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(dispatch({ key: '-', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(dispatch({ key: '0', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'ui_prefs_set').length).toBe(setCallsBefore);
    expect(document.documentElement.style.fontSize).toBe('');
  });

  it('Android không kích hoạt phím cỡ chữ và không sửa documentElement.style.fontSize', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
    await act(async () => root.render(<App />));
    const event = new KeyboardEvent('keydown', { key: '=', ctrlKey: true, bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(false);
    expect(document.documentElement.style.fontSize).toBe('');
  });
});
