import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../lib/tauriApi', () => ({
  ashApi: {
    libraryListBooks: vi.fn(),
    qbankSearchFts: vi.fn(),
    spikeGetRuntimeInfo: vi.fn(),
    spikeGetPdfMetrics: vi.fn(),
    qbankGetStats: vi.fn(),
    knowledgeGetStats: vi.fn(),
    svgRenderSelfCheck: vi.fn(),
    secretSealerSelfCheck: vi.fn(),
    spikeSealUnsealSelfCheck: vi.fn(),
    qbankImportGmhsZip: vi.fn(),
    qbankPickAndImportGmhsZipAndroid: vi.fn(),
    backupCreateArchive: vi.fn(),
    backupRestoreArchive: vi.fn(),
  },
}));

import { ashApi } from '../lib/tauriApi';
import { SettingsView } from '../features/settings/SettingsView';
import { AppShell } from './AppShell';
import { CommandPalette } from './CommandPalette';

const mockedApi = vi.mocked(ashApi);

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  vi.clearAllMocks();
  mockedApi.libraryListBooks.mockResolvedValue([
    {
      id: '11111111-1111-4111-8111-111111111111',
      title: "Miller's Anesthesia, 9th ed.",
      authors: 'Michael A. Gropper',
      citationAliases: ['Millers', 'Miller'],
      pageLabelOffset: 0,
      fileRelPath: 'library/books/11111111-1111-4111-8111-111111111111.pdf',
      fileSha256: 'a'.repeat(64),
      pageCount: 3120,
      fileSizeBytes: 512000,
      lastOpenedMs: 1000,
      createdMs: 1000,
      updatedMs: 1000,
    },
  ]);
  mockedApi.qbankSearchFts.mockResolvedValue([
    {
      entity_kind: 'qbank_question',
      entity_id: '42',
      title_nfc: 'Đặt nội khí quản khó',
      snippet: 'Sử dụng chiến lược đường thở khó ASA',
      rank: -1.25,
    },
  ]);
  mockedApi.spikeGetRuntimeInfo.mockResolvedValue({
    platform: 'windows',
    dataRoot: 'd:\\Dev\\anesthesia-study-hub-rs\\data',
    booksDir: 'd:\\Dev\\anesthesia-study-hub-rs\\data\\library\\books',
    maxCacheBytes: 96 * 1024 * 1024,
    maxOpenDocs: 2,
  });
  mockedApi.spikeGetPdfMetrics.mockResolvedValue({
    open_doc_count: 1,
    tile_cache_bytes: 2 * 1024 * 1024,
    tile_cache_entries: 4,
  });
  mockedApi.qbankGetStats.mockResolvedValue({
    sourceCount: 1,
    releaseCount: 1,
    moduleCount: 3,
    lessonCount: 6,
    questionCount: 42,
    caseCount: 4,
    svgAssetCount: 8,
  });
  mockedApi.knowledgeGetStats.mockResolvedValue({
    uniqueTermCount: 12,
    evidenceCount: 19,
    buildMs: 3,
  });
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
  vi.useRealTimers();
});

describe('AppShell', () => {
  it('renders_four_pillar_mobile_pill_with_48px_targets_and_supports_chrome_hide_and_serif', async () => {
    const onSelectSection = vi.fn();

    await act(async () => {
      root!.render(
        <AppShell
          activeSection="library"
          onSelectSection={onSelectSection}
          theme="light"
          onToggleTheme={vi.fn()}
          serifReading={true}
          onToggleSerif={vi.fn()}
          hideMobileChrome={true}
          onOpenCommandPalette={vi.fn()}
          breadcrumbTitle="Thư viện PDF"
          breadcrumbSub="Miller's"
        >
          <div data-testid="stage-child">Nội dung</div>
        </AppShell>,
      );
    });

    const shell = container!.querySelector('.ash-shell');
    expect(shell).not.toBeNull();
    expect(shell?.getAttribute('data-theme')).toBe('light');
    expect(shell?.classList.contains('reading-serif')).toBe(true);

    const mobilePill = container!.querySelector('nav.floating-pill');
    expect(mobilePill?.classList.contains('is-hidden')).toBe(true);

    const pillButtons = Array.from(mobilePill!.querySelectorAll('button.pill-tab'));
    expect(pillButtons.map((b) => b.textContent?.trim())).toEqual([
      'Thư viện',
      'QBank',
      'Cài đặt',
      'Sắp mở',
    ]);
    for (const btn of pillButtons) {
      expect(btn.classList.contains('min-h-12')).toBe(true);
    }
    expect(pillButtons[0].getAttribute('aria-current')).toBe('page');

    await act(async () => {
      (pillButtons[1] as HTMLButtonElement).click();
    });
    expect(onSelectSection).toHaveBeenCalledWith('qbank-preview');
  });

  it('applies_light_theme_tokens_to_ash_shell_even_when_meta_color_scheme_is_dark', async () => {
    const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);
    const fsMod = await loadBuiltin('fs');
    const pathMod = await loadBuiltin('path');
    const cwd =
      (globalThis as unknown as { process?: { cwd: () => string } }).process?.cwd() ?? '.';
    const tokensPath = pathMod.resolve(cwd, 'src/styles/tokens.css');
    const tokensCss: string = fsMod.readFileSync(tokensPath, 'utf8');

    expect(tokensCss).toContain(':where(:root:has(> head > meta[name="color-scheme"][content="dark"]))');
    expect(tokensCss).toContain(':where(:root:has(> head > meta[name="color-scheme"][content="light"]))');
    expect(tokensCss).not.toMatch(/^:root\[data-theme=/m);

    const themeCssStart = tokensCss.indexOf(':where(:root)');
    const baseLayerStart = tokensCss.indexOf('@layer base');
    const themeCss = tokensCss.slice(themeCssStart, baseLayerStart);

    const meta = document.createElement('meta');
    meta.setAttribute('name', 'color-scheme');
    meta.setAttribute('content', 'dark');
    document.head.appendChild(meta);

    const styleEl = document.createElement('style');
    styleEl.textContent = themeCss;
    document.head.appendChild(styleEl);

    try {
      await act(async () => {
        root!.render(
          <AppShell
            activeSection="library"
            onSelectSection={vi.fn()}
            theme="light"
            onToggleTheme={vi.fn()}
            serifReading={false}
            onToggleSerif={vi.fn()}
            onOpenCommandPalette={vi.fn()}
            breadcrumbTitle="Thư viện PDF"
          >
            <div>Nội dung</div>
          </AppShell>,
        );
      });

      const shell = container!.querySelector('.ash-shell') as HTMLElement;
      expect(shell.getAttribute('data-theme')).toBe('light');
      const lightComputed = getComputedStyle(shell);
      expect(lightComputed.getPropertyValue('--bg-page').trim()).toBe('#F8F6F1');
      expect(lightComputed.getPropertyValue('--text-primary').trim()).toBe('#1F1B16');
      expect(lightComputed.getPropertyValue('--ash-bg').trim()).toBe('#F8F6F1');
      expect(lightComputed.getPropertyValue('--ash-accent-text').trim()).toBe('#FFFDF9');

      // Also verify dark theme overrides light meta color-scheme cleanly
      meta.setAttribute('content', 'light');
      await act(async () => {
        root!.render(
          <AppShell
            activeSection="library"
            onSelectSection={vi.fn()}
            theme="dark"
            onToggleTheme={vi.fn()}
            serifReading={false}
            onToggleSerif={vi.fn()}
            onOpenCommandPalette={vi.fn()}
            breadcrumbTitle="Thư viện PDF"
          >
            <div>Nội dung</div>
          </AppShell>,
        );
      });

      const darkComputed = getComputedStyle(shell);
      expect(shell.getAttribute('data-theme')).toBe('dark');
      expect(darkComputed.getPropertyValue('--bg-page').trim()).toBe('#131315');
      expect(darkComputed.getPropertyValue('--text-primary').trim()).toBe('#EDEDED');
      expect(darkComputed.getPropertyValue('--ash-bg').trim()).toBe('#131315');
      expect(darkComputed.getPropertyValue('--ash-accent-text').trim()).toBe('#0C0E12');
    } finally {
      styleEl.remove();
      meta.remove();
    }
  });
});

describe('CommandPalette', () => {
  it('searches_books_and_qbank_fts_and_respects_ime_composition', async () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const onOpenBook = vi.fn();
    const onOpenQuestion = vi.fn();

    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={true}
          onClose={onClose}
          onSelectSection={vi.fn()}
          onOpenBook={onOpenBook}
          onOpenQuestion={onOpenQuestion}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
          theme="dark"
          serifReading={false}
        />,
      );
    });

    expect(mockedApi.libraryListBooks).toHaveBeenCalledTimes(1);

    const input = container!.querySelector('#cmdSearchInput') as HTMLInputElement;
    expect(input).not.toBeNull();

    // IME composing blocks Enter & Escape inside the palette
    await act(async () => {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onOpenBook).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });

    // Type query and run debounced FTS5 search
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(input, 'khi quan');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      vi.advanceTimersByTime(150);
    });

    expect(mockedApi.qbankSearchFts).toHaveBeenCalledWith('khi quan', null, 20);

    const optionButtons = Array.from(container!.querySelectorAll('button[role="option"]'));
    const qbankOption = optionButtons.find((btn) =>
      btn.textContent?.includes('Đặt nội khí quản khó'),
    ) as HTMLButtonElement | undefined;
    expect(qbankOption).toBeDefined();

    await act(async () => {
      qbankOption?.click();
    });
    expect(onOpenQuestion).toHaveBeenCalledWith(42);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('guards_same_tick_cancel_during_composition_and_resets_isComposing_on_reopen', async () => {
    const onClose = vi.fn();

    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={true}
          onClose={onClose}
          onSelectSection={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenQuestion={vi.fn()}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
          theme="dark"
          serifReading={false}
        />,
      );
    });

    const dialog = container!.querySelector('dialog') as HTMLDialogElement;
    const input = container!.querySelector('#cmdSearchInput') as HTMLInputElement;

    // Trigger compositionstart and cancel in the same tick to test composingRef sync guard
    let cancelEvent: Event | null = null;
    await act(async () => {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      cancelEvent = new Event('cancel', { cancelable: true });
      dialog.dispatchEvent(cancelEvent);
    });
    expect(cancelEvent!.defaultPrevented).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(container!.textContent).toContain('Đang gõ IME');

    // Close palette mid-composition (e.g., backdrop click) and reopen
    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={false}
          onClose={onClose}
          onSelectSection={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenQuestion={vi.fn()}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
          theme="dark"
          serifReading={false}
        />,
      );
    });

    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={true}
          onClose={onClose}
          onSelectSection={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenQuestion={vi.fn()}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
          theme="dark"
          serifReading={false}
        />,
      );
    });

    expect(container!.textContent).not.toContain('Đang gõ IME');
    const reopenedInput = container!.querySelector('#cmdSearchInput') as HTMLInputElement;
    await act(async () => {
      reopenedInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('SettingsView', () => {
  it('renders_slice1_and_slice2_diagnostics_and_gates_telex_shortcuts', async () => {
    await act(async () => {
      root!.render(<SettingsView theme="dark" onToggleTheme={vi.fn()} />);
    });

    expect(mockedApi.spikeGetRuntimeInfo).toHaveBeenCalled();
    expect(mockedApi.qbankGetStats).toHaveBeenCalled();
    expect(mockedApi.knowledgeGetStats).toHaveBeenCalled();
    expect(container!.textContent).toContain('12 thuật ngữ');
    expect(container!.textContent).toContain('Questions: 42');

    const telexInput = container!.querySelector('#settings-telex-input') as HTMLInputElement;
    telexInput.focus();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
    });
    expect(container!.textContent).toContain('Hits: 0');

    telexInput.blur();
    (document.body as HTMLElement).focus();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
    });
    expect(container!.textContent).toContain('Hits: 1 (h)');
  });
});
