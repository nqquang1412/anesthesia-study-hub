import { invoke, isTauri } from '@tauri-apps/api/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cssSection, expandCssImports, keyboardHintsCss, tokensCss } from '../styles/testCss';
import { useConfirm } from '../components/ConfirmDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: vi.fn(() => false),
  invoke: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../lib/tauriApi', () => ({
  ashApi: {
    studyListSessions: vi.fn(async () => []),
    practiceGetSession: vi.fn(async () => null),
    libraryListBooks: vi.fn(),
    qbankSearchFts: vi.fn(),
    resourceSearch: vi.fn(async () => []),
    spikeGetRuntimeInfo: vi.fn(),
    spikeGetPdfMetrics: vi.fn(),
    qbankGetStats: vi.fn(),
    gmhsBuiltinQBankInfo: vi.fn(async () => ({ status: 'unavailable', questionCount: 0, sha256: null })),
    knowledgeGetStats: vi.fn(),
    svgRenderSelfCheck: vi.fn(),
    secretSealerSelfCheck: vi.fn(),
    spikeSealUnsealSelfCheck: vi.fn(),
    qbankImportGmhsZip: vi.fn(),
    qbankPickGmhsZipWindows: vi.fn(),
    qbankCountMatchingQuestions: vi.fn(),
    qbankGetPreviewQuestion: vi.fn(),
    flashcardCreateCard: vi.fn(),
    srsGetQueueCounts: vi.fn(),
    flashcardListDecks: vi.fn(),
    flashcardListCards: vi.fn(),
    flashcardGetDueQueue: vi.fn(),
    flashcardUpdateDeck: vi.fn(),
    qbankPickAndImportGmhsZipAndroid: vi.fn(),
    backupCreateArchive: vi.fn(),
    dashboardGetSnapshot: vi.fn(),
    syncGetStatus: vi.fn(),
    syncExportLocalZip: vi.fn(),
    syncImportLocalZip: vi.fn(),
    syncGoogleSignIn: vi.fn(),
    syncGoogleSignOut: vi.fn(),
    syncGoogleRunNow: vi.fn(),
    syncResumeAfterRestore: vi.fn(),
    syncResetFromDrive: vi.fn(),
    syncDriveListBooks: vi.fn(),
    syncDriveUploadBook: vi.fn(),
    syncDriveDownloadBook: vi.fn(),
    backupListVerified: vi.fn(),
    backupRunDailyAutoCheck: vi.fn(),
    backupExportZipDialog: vi.fn(),
    backupPreflightZipDialog: vi.fn(),
    backupPreflightInternal: vi.fn(),
    backupConfirmRestore: vi.fn(),
    backupCancelRestorePreflight: vi.fn(),
    androidTakePendingSafNotice: vi.fn(),
  },
}));

import { makeAppSmokeSnapshot } from './appSmokeFixture';
import { clearDrafts, flushDrafts, writeDraft } from '../features/workbench/sessionDrafts';
import { __resetStoreGenerationForTest, getStoreGeneration, invalidateStoreGeneration } from '../lib/storeGeneration';
import { create } from '../features/resources/model';
import { ashApi, type SyncDeviceStatusDto } from '../lib/tauriApi';
import { SettingsView } from '../features/settings/SettingsView';
import { FlashcardsView } from '../features/flashcards/FlashcardsView';
import { type WorkbenchLaunchPreset, type WorkbenchReturnContext } from '../features/workbench/WorkbenchView';
import { App } from '../App';
import { AppShell } from './AppShell';
import { CommandPalette } from './CommandPalette';

vi.mock('../features/workbench/WorkbenchView', () => ({
  WorkbenchView: (props: {
    selectedQuestionId?: number | null;
    initialPreviewChecked?: boolean;
    initialSessionId?: string | null;
    initialSessionOrdinal?: number | null;
    initialLaunchPreset?: WorkbenchLaunchPreset | null;
    onSessionModeChange?: (active: boolean) => void;
    onFocusedModeChange?: (v: boolean) => void;
    onReturnContextChange?: (ctx: WorkbenchReturnContext | null, previewChecked?: boolean) => void;
    onJumpToLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null, returnContext?: WorkbenchReturnContext) => void;
    onDataChanged?: () => void;
    onAutoStartShortfall?: (actualCount: number) => void;
    onAutoStartEmpty?: () => void;
  }) => (
    <div
      data-testid="mock-workbench"
      data-question-id={props.selectedQuestionId ?? ''}
      data-preview-checked={String(Boolean(props.initialPreviewChecked))}
      data-session-id={props.initialSessionId ?? ''}
      data-session-ordinal={props.initialSessionOrdinal ?? ''}
      data-preset-auto={String(Boolean(props.initialLaunchPreset?.autoStart))}
      data-preset-quick={String(Boolean(props.initialLaunchPreset?.quickMode))}
      data-preset-pool={props.initialLaunchPreset?.pool ?? ''}
      data-preset-limit={props.initialLaunchPreset?.questionLimit ?? ''}
      data-preset-mode={props.initialLaunchPreset?.mode}
      data-preset-modules={(props.initialLaunchPreset?.moduleExternalIds ?? []).join(',')}
      data-preset-lessons={(props.initialLaunchPreset?.lessonExternalIds ?? []).join(',')}
    >
      <button type="button" onClick={() => props.onSessionModeChange?.(true)}>
        mock-session-active-on
      </button>
      <button type="button" onClick={() => props.onSessionModeChange?.(false)}>
        mock-session-active-off
      </button>
      <button type="button" onClick={() => props.onDataChanged?.()}>
        mock-wb-data-changed
      </button>
      <button type="button" onClick={() => props.onAutoStartShortfall?.(3)}>
        mock-wb-shortfall
      </button>
      <button type="button" onClick={() => props.onAutoStartEmpty?.()}>
        mock-wb-empty
      </button>
      <button type="button" onClick={() => props.onFocusedModeChange?.(true)}>
        mock-exam-focus-on
      </button>
      <button type="button" onClick={() => props.onFocusedModeChange?.(false)}>
        mock-exam-focus-off
      </button>
      <button data-testid="mock-jump-library-session" onClick={() => props.onJumpToLibrary?.('book-1', 4, 'hl-1', {
        kind: 'session', sessionId: 'sess-77', itemOrdinal: 3, externalId: 'QB-303',
      })}>mock-jump-library-session</button>
      <button data-testid="mock-jump-library-preview" onClick={() => props.onJumpToLibrary?.('book-1', 4, null, {
        kind: 'preview', questionId: 88, externalId: 'QB-88',
      })}>mock-jump-library-preview</button>
      <button
        data-testid="mock-activate-preset-session"
        onClick={() =>
          props.onReturnContextChange?.(
            { kind: 'session', sessionId: 'sess-quick-5', itemOrdinal: 2, externalId: 'QB-2' },
            false,
          )
        }
      >
        mock-activate-preset-session
      </button>
    </div>
  ),
}));

vi.mock('../features/library/LibraryView', () => ({
  LibraryView: (props: {
    initialBookId?: string | null;
    jumpTarget?: { bookId: string; pageIndex: number; highlightId?: string | null } | null;
    returnToQuestion?: WorkbenchReturnContext | null;
    onReturnToQuestion?: () => void;
    onDismissReturnToQuestion?: () => void;
    onDataChanged?: () => void;
  }) => (
    <div
      data-testid="mock-library"
      data-book-id={props.initialBookId ?? ''}
      data-jump-page={props.jumpTarget?.pageIndex ?? ''}
      data-jump-highlight={props.jumpTarget?.highlightId ?? ''}
      data-return-kind={props.returnToQuestion?.kind ?? ''}
      data-return-ordinal={props.returnToQuestion?.kind === 'session' ? props.returnToQuestion.itemOrdinal : ''}
    >
      <button type="button" data-testid="mock-library-cloze-saved" onClick={() => props.onDataChanged?.()}>
        mock-library-cloze-saved
      </button>
      {props.returnToQuestion && <>
        <button data-testid="mock-return-to-question" onClick={props.onReturnToQuestion}>Về câu hỏi</button>
        <button data-testid="mock-dismiss-return" onClick={props.onDismissReturnToQuestion}>Ẩn</button>
      </>}
    </div>
  ),
}));

vi.mock('../features/flashcards/FlashcardsView', () => ({
  FlashcardsView: vi.fn((props: {
    initialCardId?: string | null;
    onDueCountChange?: (dueCount: number) => void;
    onDataChanged?: () => void;
    onJumpToQuestion?: (questionId: number) => void;
    onJumpToLibrary?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
  }) => (
    <div data-testid="mock-flashcards" data-card-id={props.initialCardId ?? ''}>
      <button type="button" onClick={() => props.onDueCountChange?.(9)}>
        mock-fc-due-9
      </button>
      <button type="button" onClick={() => props.onDueCountChange?.(0)}>
        mock-fc-due-0
      </button>
      <button type="button" onClick={() => props.onDataChanged?.()}>
        mock-fc-data-changed
      </button>
      <button type="button" onClick={() => props.onJumpToQuestion?.(77)}>
        mock-jump-question
      </button>
      <button type="button" onClick={() => props.onJumpToLibrary?.('book-1', 12, 'hl-9')}>
        mock-jump-library
      </button>
    </div>
  )),
}));

const mockedApi = vi.mocked(ashApi);
const offlineStatus: SyncDeviceStatusDto = {
  deviceId: 'device-smoke-1',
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

async function clickButton(selector: string) {
  await act(async () => {
    container!.querySelector<HTMLButtonElement>(selector)!.click();
  });
}

function contrastRatio(foreground: string, background: string) {
  function luminance(hex: string) {
    const [r, g, b] = [1, 3, 5].map((offset) => {
      const v = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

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
    {
      entity_kind: 'flashcard',
      entity_id: 'fc-99',
      title_nfc: 'Thẻ Propofol liều dẫn mê',
      snippet: '1.5–2.5 mg/kg IV cho người lớn khỏe mạnh',
      rank: -0.95,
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
  mockedApi.androidTakePendingSafNotice.mockResolvedValue(null);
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
  mockedApi.dashboardGetSnapshot.mockResolvedValue(makeAppSmokeSnapshot());
  mockedApi.qbankCountMatchingQuestions.mockResolvedValue({
    matchedCount: 100,
    asOfEpochMs: 1_765_324_800_000,
  });
  mockedApi.srsGetQueueCounts.mockResolvedValue(makeAppSmokeSnapshot().queue);
  mockedApi.resourceSearch.mockResolvedValue([]);
  mockedApi.syncGetStatus.mockResolvedValue(offlineStatus);
  mockedApi.backupListVerified.mockResolvedValue([]);
  mockedApi.backupCancelRestorePreflight.mockResolvedValue(undefined);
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
  document.documentElement.removeAttribute('data-surface-mode');
  document.documentElement.removeAttribute('data-theme');
  vi.restoreAllMocks();
  localStorage.removeItem('ash-surface-mode');
  localStorage.removeItem('ash-color-scheme');
  localStorage.removeItem('ash-reading-serif');
  vi.mocked(isTauri).mockReturnValue(false);
  mockedApi.studyListSessions.mockResolvedValue([]);
  mockedApi.practiceGetSession.mockResolvedValue(null);
  __resetStoreGenerationForTest();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('CSS của AppShell', () => {
  const expand = (files: Record<string, string>) => expandCssImports(file => files[file]);

  it('mở rộng theo thứ tự import, giữ layer và cho phép nhập lại sau khi rời nhánh', () => {
    const css = expand({
      'tokens.css': '@import "./ui/z.css" layer(components); @import "./a.css";',
      'a.css': '.first {}',
      'ui/z.css': '@import "../a.css"; .second {}',
    });
    expect(css).toMatch(/@layer components\s*\{\s*\.first \{\}\s*\.second \{\}\s*\}\s*\.first \{\}/);
  });

  it('báo lỗi khi thiếu tệp, có vòng lặp hoặc import ngoài', () => {
    const entry = { 'tokens.css': '@import "./ui/a.css";' };
    expect(() => expand(entry)).toThrow('Thiếu tệp CSS: ui/a.css');
    expect(() => expand({ ...entry, 'ui/a.css': '@import "../tokens.css";' }))
      .toThrow('Vòng lặp CSS');
    expect(() => expand({ 'tokens.css': '@import "//example.invalid/a.css";' }))
      .toThrow('Import CSS không hỗ trợ');
    expect(() => expand({ 'tokens.css': '@import "../a.css";' })).toThrow('Ngoài src/styles');
  });

  it.each(['a', 'b', 'b a', 'a   b'])('chặn đoạn CSS trống, thiếu hoặc đảo mốc (%s)', css => {
    expect(() => cssSection(css, 'a', 'b')).toThrow('Đoạn CSS');
  });

  it('lấy đến hết CSS khi bỏ mốc cuối và vẫn chặn mốc đầu thiếu hoặc đoạn trống', () => {
    expect(cssSection('a {} b {} c {}', 'b')).toBe('b {} c {}');
    expect(() => cssSection('a {}', 'b')).toThrow('Đoạn CSS');
    expect(() => cssSection('a {} b   ', 'b')).toThrow('Đoạn CSS');
  });

  it('giữ phạm vi quét Tailwind và đủ các khai báo font cục bộ', () => {
    expect(tokensCss).toContain('@import "tailwindcss" source("../")');
    expect(tokensCss).toContain('@source "../../index.html"');
    expect(tokensCss.match(/@font-face\b/g)).toHaveLength(13);
  });

  it('giữ thứ tự gợi ý phím trước Palette và vùng an toàn khi mở IME', () => {
    expect(keyboardHintsCss).toMatch(/\.top-nav \.keycap[\s\S]*\.fsrs-dock-prefix[\s\S]*attr\(data-rating-label\)[\s\S]*attr\(aria-keyshortcuts\)/);
    const imeShell = cssSection(tokensCss, ':root[data-ime-open] .ash-shell', ':root[data-ime-open] .rs-root');
    expect(imeShell).toMatch(/position: fixed[\s\S]*--safe-foot: 8px[\s\S]*\.floating-pill\s*\{\s*display: none;\s*\}[\s\S]*\.main-stage\s*\{\s*scroll-padding-block: 8px;/);
  });
});

describe('AppShell', () => {
  it('Android gửi surfaceTone theo bề mặt khi đổi giao diện, mở Reader và đóng lớp phủ', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    vi.mocked(isTauri).mockReturnValue(true);
    const render = (theme: 'light' | 'dark', reader = false) => act(async () => {
      root!.render(
        <AppShell activeSection={reader ? 'library' : 'dashboard'} onSelectSection={vi.fn()}
          theme={theme} onToggleTheme={vi.fn()} serifReading={false} onToggleSerif={vi.fn()}
          onOpenCommandPalette={vi.fn()} breadcrumbTitle="Kiểm thử" hideMobileChrome={reader}>
          {reader && <div className="pdf-reader" data-immersive="true" data-reading-tone="night" />}
          <dialog className="studio-dialog overlay-fullscreen" />
        </AppShell>,
      );
    });
    const expectTone = (theme: string, surfaceTone: string) => {
      expect(document.documentElement.dataset.surfaceTone).toBe(surfaceTone);
      expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'set_system_bar_theme').at(-1))
        .toEqual(['set_system_bar_theme', { theme, surfaceTone }]);
    };
    await render('dark');
    expectTone('dark', 'dark');
    await render('light');
    expectTone('light', 'light');
    const dialog = container!.querySelector('dialog')!;
    await act(async () => { dialog.open = true; });
    expectTone('light', 'dark');
    await act(async () => { dialog.open = false; });
    expectTone('light', 'light');
    await render('light', true);
    expectTone('light', 'dark');
    await act(async () => { container!.querySelector<HTMLElement>('.pdf-reader')!.dataset.readingTone = 'sepia'; });
    expectTone('light', 'light');
  });

  it.each([640, 1280])('Windows %i px có cảm ứng, gợi ý theo bàn phím và giữ phím trong tooltip', async width => {
    vi.stubGlobal('innerWidth', width);
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(any-pointer: coarse)' }));
    await act(async () => root!.render(
      <AppShell activeSection="workbench" onSelectSection={vi.fn()} theme="dark" onToggleTheme={vi.fn()}
        serifReading={false} onToggleSerif={vi.fn()} onOpenCommandPalette={vi.fn()} breadcrumbTitle="Bàn học">
        <input />
        <div contentEditable><span tabIndex={0} /></div>
      </AppShell>,
    ));
    const main = container!.querySelector('main')!;
    const search = container!.querySelector<HTMLButtonElement>('.top-nav-search')!;
    const hints = () => document.documentElement.dataset.kbd;
    const press = (init: KeyboardEventInit = {}) => document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: '1', bubbles: true, ...init }),
    );
    expect(hints()).toBe('0');
    expect(search.title).toContain('Ctrl+K');
    expect(search.getAttribute('aria-keyshortcuts')).toBe('Control+k');
    expect(search.querySelector('.keycap')?.textContent).toBe('Ctrl+K');
    main.focus();
    press({ key: '1', isComposing: true });
    press({ key: '2', keyCode: 229 });
    press({ key: 'h', isComposing: true });
    press({ key: 'c', keyCode: 229 });
    press({ key: 'k', ctrlKey: true, isComposing: true });
    press({ key: '1', altKey: true, keyCode: 229 });
    press({ key: 'Unidentified' });
    main.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    press({ key: '3' });
    main.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    expect(hints()).toBe('0');
    for (const control of main.querySelectorAll<HTMLElement>('input, [contenteditable] span')) {
      control.focus();
      press();
      expect(hints()).toBe('0');
    }
    main.focus();
    press();
    expect(hints()).toBe('1');
    const pointer = (pointerType: string) => main.dispatchEvent(Object.assign(
      new Event('pointerdown', { bubbles: true }), { pointerType },
    ));
    pointer('mouse');
    expect(hints()).toBe('1');
    pointer('touch');
    expect(hints()).toBe('0');
    press({ key: 'Tab' });
    expect(hints()).toBe('1');
    await act(async () => root!.render(null));
    expect(hints()).toBeUndefined();
  });

  it('Windows có pointer: fine hiện gợi ý ban đầu, chạm sẽ ẩn lại', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: fine)' }));
    await act(async () => root!.render(<App />));
    expect(document.documentElement.dataset.kbd).toBe('1');
    window.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch' }));
    expect(document.documentElement.dataset.kbd).toBe('0');
  });

  it('giữ data-android-touch và vùng safe-area ở Android Ngang nhưng không tác động Windows Desktop', async () => {
    expect(tokensCss).toContain('.ash-shell[data-desktop][data-android-touch]');
    expect(tokensCss).toMatch(/\.ash-shell\[data-desktop\]\[data-android-touch\]\s*\{[\s\S]*grid-template-rows:\s*minmax\(calc\(var\(--control-touch\) \+ var\(--safe-head\)\), auto\) minmax\(0, 1fr\) var\(--safe-foot\)/);
    expect(tokensCss).toContain('--space-12: 12px;');
    expect(tokensCss).toMatch(/\.ash-shell\[data-desktop\]\[data-android-touch\] \.top-nav\s*\{[\s\S]*padding-top:\s*var\(--safe-head\);/);

    const oldWidth = window.innerWidth;
    const oldPlatform = Object.getOwnPropertyDescriptor(navigator, 'platform');
    const ua = vi.spyOn(navigator, 'userAgent', 'get');
    const resize = (w: number) => act(async () => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: w, writable: true });
      window.dispatchEvent(new Event('resize'));
    });

    try {
      ua.mockReturnValue('Mozilla/5.0 (Linux; Android 15; NP05J) AppleWebKit/537.36');
      await resize(668);
      await act(async () => {
        root!.render(
          <AppShell activeSection="dashboard" onSelectSection={vi.fn()} theme="dark" onToggleTheme={vi.fn()}
            serifReading={false} onToggleSerif={vi.fn()} onOpenCommandPalette={vi.fn()} breadcrumbTitle="Hôm nay">
            <div>Nội dung</div>
          </AppShell>,
        );
      });
      const shell = container!.querySelector('.ash-shell') as HTMLElement;
      expect(shell.dataset.androidTouch).toBe('true');
      expect(shell.dataset.desktop).toBeUndefined();

      await resize(1067);
      expect(shell.dataset.androidTouch).toBe('true');
      expect(shell.dataset.desktop).toBe('true');
      expect(document.documentElement.dataset.kbd).toBe('0');
      const keycap = container!.querySelector<HTMLElement>('.top-nav .keycap')!;
      const style = document.createElement('style');
      style.textContent = keyboardHintsCss;
      container!.append(style);
      expect(getComputedStyle(keycap).display).toBe('none');
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
      expect(getComputedStyle(keycap).display).not.toBe('none');
      expect(container!.querySelector('button[aria-label="Mở bảng lệnh nhanh · Ctrl+K"]')).not.toBeNull();

      await act(async () => {
        root!.render(
          <AppShell activeSection="flashcards" onSelectSection={vi.fn()} theme="dark" onToggleTheme={vi.fn()}
            serifReading={false} onToggleSerif={vi.fn()} hideMobileChrome={true} onOpenCommandPalette={vi.fn()} breadcrumbTitle="Thẻ ghi nhớ">
            <div>Ôn tập trung</div>
          </AppShell>,
        );
      });
      expect(shell.dataset.androidTouch).toBe('true');
      expect(shell.dataset.studyFocus).toBe('true');
      expect(shell.dataset.desktop).toBeUndefined();

      ua.mockReturnValue('Mozilla/5.0 (Windows NT 10.0; Win64; x64)');
      Object.defineProperty(navigator, 'platform', { configurable: true, value: 'Win32' });
      await resize(1280);
      await act(async () => {
        root!.render(
          <AppShell activeSection="dashboard" onSelectSection={vi.fn()} theme="dark" onToggleTheme={vi.fn()}
            serifReading={false} onToggleSerif={vi.fn()} onOpenCommandPalette={vi.fn()} breadcrumbTitle="Hôm nay">
            <div>Windows</div>
          </AppShell>,
        );
      });
      expect(shell.dataset.desktop).toBe('true');
      expect(shell.dataset.androidTouch).toBeUndefined();
      expect(container!.querySelector('.top-nav .keycap')?.textContent).toBe('Ctrl+K');
    } finally {
      if (oldPlatform) Object.defineProperty(navigator, 'platform', oldPlatform);
      else Reflect.deleteProperty(navigator, 'platform');
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: oldWidth, writable: true });
      ua.mockRestore();
    }
  });

  it('applies_light_theme_tokens_to_ash_shell_even_when_meta_color_scheme_is_dark', async () => {
    expect(tokensCss).toContain(':where(:root:has(> head > meta[name="color-scheme"][content="dark"]))');
    expect(tokensCss).toContain(':where(:root:has(> head > meta[name="color-scheme"][content="light"]))');
    expect(tokensCss).not.toMatch(/^:root\[data-theme=/m);
    expect(tokensCss).not.toMatch(/(?:url\(|@import\s+)['"]?(?:https?:)?\/\//i);

    const themeCss = cssSection(tokensCss, ':root {', '@theme inline') +
      cssSection(tokensCss, ':where(:root)', '@layer base');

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
            breadcrumbTitle="Thư viện"
          >
            <div>Nội dung</div>
          </AppShell>,
        );
      });

      const shell = container!.querySelector('.ash-shell') as HTMLElement;
      expect(shell.getAttribute('data-theme')).toBe('light');
      const lightComputed = getComputedStyle(shell);
      expect(lightComputed.getPropertyValue('--bg-sidebar').trim()).toBe('#EEF2F8');
      expect(lightComputed.getPropertyValue('--bg-page').trim()).toBe('#FBFCFD');
      expect(lightComputed.getPropertyValue('--text-primary').trim()).toBe('#14213D');
      expect(lightComputed.getPropertyValue('--text-secondary').trim()).toBe('#44516A');
      expect(lightComputed.getPropertyValue('--text-muted').trim()).toBe('#5B6880');
      expect(lightComputed.getPropertyValue('--bg-card').trim()).toBe('#FFFFFF');
      expect(lightComputed.getPropertyValue('--border').trim()).toBe('#D9E0EA');
      expect(lightComputed.getPropertyValue('--accent').trim()).toBe('#1F4AA8');
      expect(lightComputed.getPropertyValue('--accent-hover').trim()).toBe('#173A87');
      expect(lightComputed.getPropertyValue('--accent-soft').trim()).toBe('#E6EDFA');
      expect(lightComputed.getPropertyValue('--accent-on-soft').trim()).toBe('#173A87');
      expect(lightComputed.getPropertyValue('--border-input').trim()).toBe('#7A889E');
      expect(lightComputed.getPropertyValue('--btn-primary-bg').trim()).toBe('#1F4AA8');
      expect(lightComputed.getPropertyValue('--btn-primary-fg').trim()).toBe('#FFFFFF');
      expect(lightComputed.getPropertyValue('--focus-ring').trim()).toBe('#C2571A');
      expect(lightComputed.getPropertyValue('--due').trim()).toBe('#8A4A10');
      expect(lightComputed.getPropertyValue('--hl-teal-swatch').trim()).toBe('#82D5DA');
      expect(lightComputed.getPropertyValue('--hl-teal-edge').trim()).toBe('#0C7F94');
      expect(lightComputed.getPropertyValue('--ash-surface-alt').trim()).toBe('#F1F5FB');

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
            breadcrumbTitle="Thư viện"
          >
            <div>Nội dung</div>
          </AppShell>,
        );
      });

      const darkComputed = getComputedStyle(shell);
      expect(shell.getAttribute('data-theme')).toBe('dark');
      expect(darkComputed.getPropertyValue('--bg-sidebar').trim()).toBe('#0C1016');
      expect(darkComputed.getPropertyValue('--bg-page').trim()).toBe('#10151C');
      expect(darkComputed.getPropertyValue('--bg-recessed').trim()).toBe('#141B24');
      expect(darkComputed.getPropertyValue('--bg-card').trim()).toBe('#18202B');
      expect(darkComputed.getPropertyValue('--border').trim()).toBe('#2C3746');
      expect(darkComputed.getPropertyValue('--text-primary').trim()).toBe('#EEF2F8');
      expect(darkComputed.getPropertyValue('--text-secondary').trim()).toBe('#BCC7D8');
      expect(darkComputed.getPropertyValue('--text-muted').trim()).toBe('#9AA8BD');
      expect(darkComputed.getPropertyValue('--accent').trim()).toBe('#A5C1FF');
      expect(darkComputed.getPropertyValue('--accent-hover').trim()).toBe('#C1D4FF');
      expect(darkComputed.getPropertyValue('--accent-soft').trim()).toBe('#1F3052');
      expect(darkComputed.getPropertyValue('--accent-on-soft').trim()).toBe('#C1D4FF');
      expect(darkComputed.getPropertyValue('--border-input').trim()).toBe('#74849B');
      expect(darkComputed.getPropertyValue('--btn-primary-bg').trim()).toBe('#A5C1FF');
      expect(darkComputed.getPropertyValue('--btn-primary-fg').trim()).toBe('#0F1B36');
      expect(darkComputed.getPropertyValue('--focus-ring').trim()).toBe('#FFC48A');
      expect(darkComputed.getPropertyValue('--due').trim()).toBe('#F0B56C');
      expect(darkComputed.getPropertyValue('--hl-teal-swatch').trim()).toBe('#82D5DA');
      expect(darkComputed.getPropertyValue('--hl-teal-edge').trim()).toBe('#3CC8D9');
      expect(darkComputed.getPropertyValue('--danger-action-fg').trim()).toBe('#FFFFFF');
      expect(darkComputed.getPropertyValue('--ash-surface-alt').trim()).toBe('#1C2531');
      expect(darkComputed.getPropertyValue('--monitor-ecg').trim()).toBe('#4CA87A');
      expect(darkComputed.getPropertyValue('--monitor-capno').trim()).toBe('#E09F3E');
      expect(darkComputed.getPropertyValue('--monitor-spo2').trim()).toBe('#4AA3DF');
      expect(darkComputed.getPropertyValue('--monitor-alert').trim()).toBe('#D9534F');

      const parseRgba = (raw: string) => {
        const s = raw.trim();
        if (/^#[\da-f]{6}$/i.test(s)) {
          return {
            r: Number.parseInt(s.slice(1, 3), 16),
            g: Number.parseInt(s.slice(3, 5), 16),
            b: Number.parseInt(s.slice(5, 7), 16),
            a: 1,
          };
        }
        const m = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i);
        if (!m) throw new Error(`Không phân tích được màu: ${raw}`);
        return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
      };
      const compositeHex = (fgRaw: string, bgHex: string) => {
        const fg = parseRgba(fgRaw);
        const bg = parseRgba(bgHex);
        const ch = (a: number, b: number) => Math.round(a * fg.a + b * (1 - fg.a)).toString(16).padStart(2, '0');
        return `#${ch(fg.r, bg.r)}${ch(fg.g, bg.g)}${ch(fg.b, bg.b)}`;
      };
      const ratioOver = (fgRaw: string, bgHex: string) => contrastRatio(compositeHex(fgRaw, bgHex), bgHex);
      const validateSurfaceContract = (
        palette: {
          bgs: Record<string, string>;
          border: string;
          borderInput: string;
          accentSoft: string;
          accentOnSoft: string;
          focusRing: string;
          btnFg: string;
          btnBg: string;
          btnHover: string;
          dangerFg: string;
          dangerBg: string;
          dangerHover: string;
          pdfFocusInk: string;
          pdfFocusHalo: string;
          monitorTokens: Record<string, string>;
          softStatus: Record<'--ok-soft' | '--warn-soft' | '--info-soft' | '--danger-soft', string>;
          textTokens: Record<string, string>;
        },
        cssText: string,
      ) => {
        const violations: string[] = [];
        const bgList = Object.entries(palette.bgs);
        if (palette.borderInput === palette.border) {
          violations.push('--border-input trùng --border');
        }
        for (const [bgName, bgHex] of bgList) {
          if (ratioOver(palette.borderInput, bgHex) < 3.0) {
            violations.push(`--border-input trên ${bgName} < 3.0:1`);
          }
          if (ratioOver(palette.focusRing, bgHex) < 3.0) {
            violations.push(`--focus-ring trên ${bgName} < 3.0:1`);
          }
          for (const [token, color] of Object.entries(palette.monitorTokens)) {
            if (ratioOver(color, bgHex) < 3.0) {
              violations.push(`${token} trên ${bgName} < 3.0:1`);
            }
          }
          for (const [token, color] of Object.entries(palette.textTokens)) {
            if (ratioOver(color, bgHex) < 4.5) {
              violations.push(`${token} trên ${bgName} < 4.5:1`);
            }
          }
          for (const [fgToken, softToken] of [
            ['--ok', '--ok-soft'],
            ['--warn', '--warn-soft'],
            ['--info', '--info-soft'],
            ['--danger', '--danger-soft'],
          ] as const) {
            const soft1 = compositeHex(palette.softStatus[softToken], bgHex);
            const soft2 = compositeHex(palette.softStatus[softToken], soft1);
            if (ratioOver(palette.textTokens[fgToken], soft1) < 4.5) {
              violations.push(`${fgToken} trên 1×${softToken} (${bgName}) < 4.5:1`);
            }
            if (ratioOver(palette.textTokens[fgToken], soft2) < 4.5) {
              violations.push(`${fgToken} trên 2×${softToken} (${bgName}) < 4.5:1`);
            }
          }
        }
        for (const [tone, pageHex] of [['white', '#FFFFFF'], ['sepia', '#F4ECD8'], ['night', '#14171C']] as const) {
          const hotspotHex = compositeHex('rgba(20, 184, 166, 0.14)', pageHex);
          for (const [label, targetBg] of [[tone, pageHex], [`${tone}+hotspot`, hotspotHex]] as const) {
            const bestRing = Math.max(
              ratioOver(palette.pdfFocusInk, targetBg),
              ratioOver(palette.pdfFocusHalo, targetBg),
            );
            if (bestRing < 3.0) {
              violations.push(`viền focus PDF trên ${label} < 3.0:1`);
            }
          }
        }
        if (ratioOver(palette.pdfFocusInk, palette.pdfFocusHalo) < 3.0) {
          violations.push('hai lớp viền focus PDF < 3.0:1');
        }
        for (const [label, color] of [
          ['--accent-on-soft', palette.accentOnSoft],
          ['--text-primary', palette.textTokens['--text-primary']],
          ['--text-secondary', palette.textTokens['--text-secondary']],
          ['--text-muted', palette.textTokens['--text-muted']],
        ] as const) {
          if (ratioOver(color, palette.accentSoft) < 4.5) {
            violations.push(`${label} trên --accent-soft < 4.5:1`);
          }
        }
        if (ratioOver(palette.focusRing, palette.accentSoft) < 3.0) {
          violations.push('--focus-ring trên --accent-soft < 3.0:1');
        }
        for (const [fg, bg, tag] of [
          [palette.btnFg, palette.btnBg, 'nút chính'],
          [palette.btnFg, palette.btnHover, 'nút chính hover'],
          [palette.dangerFg, palette.dangerBg, 'nút nguy hiểm'],
          [palette.dangerFg, palette.dangerHover, 'nút nguy hiểm hover'],
        ] as const) {
          if (ratioOver(fg, bg) < 4.5) violations.push(`${tag} < 4.5:1`);
        }
        if (/(?:^|[;{]\s*)color\s*:\s*[^;{}]*var\(\s*--(?:coral|monitor-[\w-]+)\b/i.test(cssText)) {
          violations.push('dùng --coral hoặc --monitor-* làm màu chữ');
        }
        return violations;
      };

      const readPalette = (el: Element) => {
        const css = getComputedStyle(el);
        const get = (prop: string) => css.getPropertyValue(prop).trim();
        return {
          bgs: {
            '--bg-sidebar': get('--bg-sidebar'),
            '--bg-page': get('--bg-page'),
            '--bg-card': get('--bg-card'),
            '--bg-recessed': get('--bg-recessed'),
            '--bg-raised': get('--bg-raised'),
          },
          border: get('--border'),
          borderInput: get('--border-input'),
          accentSoft: get('--accent-soft'),
          accentOnSoft: get('--accent-on-soft'),
          focusRing: get('--focus-ring'),
          btnFg: get('--btn-primary-fg'),
          btnBg: get('--btn-primary-bg'),
          btnHover: get('--accent-hover'),
          dangerFg: get('--danger-action-fg'),
          dangerBg: get('--danger-action'),
          dangerHover: get('--danger-hover'),
          pdfFocusInk: get('--pdf-link-focus-ink'),
          pdfFocusHalo: get('--pdf-link-focus-halo'),
          monitorTokens: Object.fromEntries(
            ['--monitor-ecg', '--monitor-capno', '--monitor-spo2', '--monitor-alert'].map((token) => [token, get(token)]),
          ),
          softStatus: {
            '--ok-soft': get('--ok-soft'),
            '--warn-soft': get('--warn-soft'),
            '--info-soft': get('--info-soft'),
            '--danger-soft': get('--danger-soft'),
          },
          textTokens: Object.fromEntries(
            ['--text-primary', '--text-secondary', '--text-muted', '--accent', '--accent-hover', '--accent-on-soft', '--due', '--ok', '--warn', '--info', '--danger']
              .map((token) => [token, get(token)]),
          ),
        };
      };

      const paper = document.createElement('div');
      paper.className = 'ash-paper-surface';
      shell.appendChild(paper);
      const checkSurface = (
        el: Element,
        expected: {
          sidebar: string; page: string; card: string; recessed: string; raised: string; ink: string;
          accent: string; hover: string; fg: string; soft: string; onSoft: string;
          borderInput: string; focus: string; due: string;
        },
      ) => {
        const css = getComputedStyle(el);
        const palette = readPalette(el);
        expect(palette.bgs['--bg-sidebar']).toBe(expected.sidebar);
        expect(palette.bgs['--bg-page']).toBe(expected.page);
        expect(palette.bgs['--bg-card']).toBe(expected.card);
        expect(palette.bgs['--bg-recessed']).toBe(expected.recessed);
        expect(palette.bgs['--bg-raised']).toBe(expected.raised);
        expect(palette.textTokens['--text-primary']).toBe(expected.ink);
        expect(css.getPropertyValue('--control-touch').trim()).toBe('48px');
        expect(css.getPropertyValue('--control-radius').trim()).toBe('8px');
        expect(css.getPropertyValue('--control-gap').trim()).toBe('8px');
        expect(css.getPropertyValue('--ash-border')).toBe(css.getPropertyValue('--border'));
        expect(css.getPropertyValue('--shadow-float')).toBe(css.getPropertyValue('--shadow-3'));
        expect(palette.textTokens['--accent']).toBe(expected.accent);
        expect(palette.btnFg).toBe(expected.fg);
        expect(palette.btnBg).toBe(expected.accent);
        expect(palette.btnHover).toBe(expected.hover);
        expect(palette.accentSoft).toBe(expected.soft);
        expect(palette.accentOnSoft).toBe(expected.onSoft);
        expect(palette.borderInput).toBe(expected.borderInput);
        expect(palette.focusRing).toBe(expected.focus);
        expect(palette.textTokens['--due']).toBe(expected.due);
        expect(validateSurfaceContract(palette, tokensCss)).toEqual([]);
        // Badge thu phóng .pdf-tone-zoom-badge trên 3 trạng thái: thường (--bg-recessed), hover (--bg-raised), mở popover (--accent-soft).
        for (const badgeBg of [expected.recessed, expected.raised, expected.soft]) {
          expect(ratioOver(palette.textTokens['--text-secondary'], badgeBg)).toBeGreaterThanOrEqual(4.5);
          expect(ratioOver(palette.textTokens['--text-primary'], badgeBg)).toBeGreaterThanOrEqual(4.5);
        }
        return palette;
      };
      const lightExpected = {
        sidebar: '#EEF2F8',
        page: '#FBFCFD',
        card: '#FFFFFF',
        recessed: '#EEF2F8',
        raised: '#F1F5FB',
        ink: '#14213D',
        accent: '#1F4AA8',
        hover: '#173A87',
        fg: '#FFFFFF',
        soft: '#E6EDFA',
        onSoft: '#173A87',
        borderInput: '#7A889E',
        focus: '#C2571A',
        due: '#8A4A10',
      };
      const darkExpected = {
        sidebar: '#0C1016',
        page: '#10151C',
        card: '#18202B',
        recessed: '#141B24',
        raised: '#1C2531',
        ink: '#EEF2F8',
        accent: '#A5C1FF',
        hover: '#C1D4FF',
        fg: '#0F1B36',
        soft: '#1F3052',
        onSoft: '#C1D4FF',
        borderInput: '#74849B',
        focus: '#FFC48A',
        due: '#F0B56C',
      };
      // Hybrid: vỏ tối + vùng giấy .ash-paper-surface
      const hybridChrome = checkSurface(shell, darkExpected);
      const hybridPaper = checkSurface(paper, lightExpected);
      expect(getComputedStyle(paper).getPropertyValue('--surface-paper-bg').trim()).toBe('#FBFCFD');
      // Obsidian (dark + uniform)
      shell.dataset.surfaceMode = 'uniform';
      checkSurface(shell, darkExpected);
      checkSurface(paper, darkExpected);
      expect(getComputedStyle(paper).getPropertyValue('--surface-paper-bg').trim()).toBe('#18202B');
      // Ivory (light)
      shell.dataset.theme = 'light';
      checkSurface(shell, lightExpected);
      checkSurface(paper, lightExpected);

      // Xác nhận gỡ opacity-80 khỏi .pdf-tone-zoom-badge trong PdfReaderToolbar.tsx.
      const builtinFs = 'fs';
      const { readFileSync, existsSync } = (await import(/* @vite-ignore */ `node:${builtinFs}`)) as {
        readFileSync: (path: string, encoding: string) => string;
        existsSync: (path: string) => boolean;
      };
      const toolbarSrc = readFileSync('src/features/library/PdfReaderToolbar.tsx', 'utf8');
      const zoomBadgeTag = toolbarSrc.match(/<span[^>]*pdf-tone-zoom-badge[^>]*>/)?.[0] ?? '';
      expect(zoomBadgeTag).toContain('pdf-tone-zoom-badge');
      expect(zoomBadgeTag).not.toMatch(/\bopacity-/);

      // Xác nhận đóng gói ngoại tuyến phông Literata (400/500/600, latin-vietnamese + clinical, kèm OFL) và chuỗi dự phòng serif.
      expect(darkComputed.getPropertyValue('--font-serif').trim())
        .toBe('"Literata", "Georgia", "Cambria", "Times New Roman", serif');
      const literataFaces = [...tokensCss.matchAll(/@font-face\s*\{[^}]*font-family:\s*"Literata"[^}]*\}/g)].map((m) => m[0]);
      expect(literataFaces).toHaveLength(6);
      for (const face of literataFaces) {
        expect(face).toContain('font-style: normal');
        expect(face).not.toMatch(/italic/i);
      }
      const builtinZlib = 'zlib';
      const { brotliDecompressSync } = (await import(/* @vite-ignore */ `node:${builtinZlib}`)) as {
        brotliDecompressSync: (input: Uint8Array) => Uint8Array;
      };
      const { readFileSync: readRawSync } = (await import(/* @vite-ignore */ `node:${builtinFs}`)) as {
        readFileSync: (path: string) => Uint8Array;
      };
      const knownWoff2Tags = [
        'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm',
        'loca', 'glyf', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern',
        'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB',
      ];
      const readWoff2Cmap = (file: string) => {
        const buf = readRawSync(file);
        const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
        const numTables = dv.getUint16(12);
        const compLen = dv.getUint32(20);
        let pos = 48;
        const readU128 = () => {
          let v = 0;
          for (let i = 0; i < 5; i++) {
            const b = buf[pos++];
            v = (v << 7) | (b & 0x7f);
            if (!(b & 0x80)) return v;
          }
          throw new Error('u128');
        };
        const tables: Array<{ tag: string; len: number }> = [];
        for (let t = 0; t < numTables; t++) {
          const flags = buf[pos++];
          const idx = flags & 0x3f;
          const tag = idx === 63
            ? String.fromCharCode(buf[pos++], buf[pos++], buf[pos++], buf[pos++])
            : knownWoff2Tags[idx] ?? '????';
          const origLen = readU128();
          const tx = (flags >> 6) & 3;
          let len = origLen;
          if ((tag === 'glyf' || tag === 'loca') && tx === 0) len = readU128();
          else if (tag !== 'glyf' && tag !== 'loca' && tx !== 0) len = readU128();
          tables.push({ tag, len });
        }
        const raw = brotliDecompressSync(buf.subarray(pos, pos + compLen));
        let off = 0;
        let cmapOff = -1;
        const tags = new Set<string>();
        for (const t of tables) {
          tags.add(t.tag);
          if (t.tag === 'cmap') cmapOff = off;
          off += t.len;
        }
        const cps = new Set<number>();
        const cv = new DataView(raw.buffer, raw.byteOffset + cmapOff);
        const nSub = cv.getUint16(2);
        for (let i = 0; i < nSub; i++) {
          const sub = cv.getUint32(8 + i * 8);
          const fmt = cv.getUint16(sub);
          if (fmt === 4) {
            const segCount = cv.getUint16(sub + 6) / 2;
            for (let s = 0; s < segCount; s++) {
              const end = cv.getUint16(sub + 14 + s * 2);
              const start = cv.getUint16(sub + 16 + segCount * 2 + s * 2);
              if (start === 0xffff) continue;
              for (let cp = start; cp <= end; cp++) cps.add(cp);
            }
          } else if (fmt === 12) {
            const nG = cv.getUint32(sub + 12);
            for (let g = 0; g < nG; g++) {
              const start = cv.getUint32(sub + 16 + g * 12);
              const end = cv.getUint32(sub + 20 + g * 12);
              for (let cp = start; cp <= end; cp++) cps.add(cp);
            }
          }
        }
        return { size: buf.byteLength, cps, tags };
      };
      // Toàn bộ 134 chữ tiếng Việt có dấu (hoa + thường) ở cả NFC và NFD, gồm đủ 8 dấu tổ hợp (U+0300..0303, U+0306, U+0309, U+031B, U+0323).
      const vi134 =
        'àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ' +
        'ÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ';
      expect([...vi134]).toHaveLength(134);
      const viNfcAndNfdCps = new Set<number>([0x0300, 0x0301, 0x0302, 0x0303, 0x0306, 0x0309, 0x031B, 0x0323]);
      for (const ch of vi134) {
        viNfcAndNfdCps.add(ch.codePointAt(0)!);
        for (const part of ch.normalize('NFD')) viNfcAndNfdCps.add(part.codePointAt(0)!);
      }
      let clinicalBytes = 0;
      const clinicalCps = [
        0x2070, 0x2074, 0x2075, 0x2076, 0x2077, 0x2078, 0x2079,
        0x2080, 0x2081, 0x2082, 0x2083, 0x2084, 0x2085, 0x2086, 0x2087, 0x2088, 0x2089,
        0x2264, 0x2265, 0x2248, 0x2192, 0x03BC,
      ];
      for (const subset of ['latin-vietnamese', 'clinical']) {
        for (const weight of [400, 500, 600]) {
          const rel = `src/assets/fonts/literata-${subset}-${weight}-normal.woff2`;
          expect(existsSync(rel), rel).toBe(true);
          const { size, cps, tags } = readWoff2Cmap(rel);
          if (subset === 'latin-vietnamese') {
            expect(tags.has('GPOS'), `${rel} thiếu bảng GPOS`).toBe(true);
            for (const cp of viNfcAndNfdCps) {
              expect(cps.has(cp), `${rel} thiếu U+${cp.toString(16).toUpperCase()}`).toBe(true);
            }
          } else {
            clinicalBytes += size;
            for (const cp of clinicalCps) {
              expect(cps.has(cp), `${rel} thiếu U+${cp.toString(16).toUpperCase()}`).toBe(true);
            }
          }
        }
      }
      expect(clinicalBytes).toBeLessThanOrEqual(40 * 1024);
      // Xác nhận đóng gói ngoại tuyến phông Inter (400/500/600, một tệp latin-vietnamese đủ 134 chữ tiếng Việt NFC/NFD + 8 dấu tổ hợp + GPOS, #204).
      const interFaces = [...tokensCss.matchAll(/@font-face\s*\{[^}]*font-family:\s*"Inter"[^}]*\}/g)].map((m) => m[0]);
      expect(interFaces).toHaveLength(3);
      for (const weight of [400, 500, 600]) {
        const rel = `src/assets/fonts/inter-latin-vietnamese-${weight}-normal.woff2`;
        expect(existsSync(rel), rel).toBe(true);
        const { cps, tags } = readWoff2Cmap(rel);
        expect(tags.has('GPOS'), `${rel} thiếu bảng GPOS`).toBe(true);
        for (const cp of viNfcAndNfdCps) {
          expect(cps.has(cp), `${rel} thiếu U+${cp.toString(16).toUpperCase()}`).toBe(true);
        }
        const byWeight = interFaces.filter((f) => new RegExp(`font-weight:\\s*${weight}\\b`).test(f));
        expect(byWeight, `Inter weight ${weight} phải gộp trong 1 tệp`).toHaveLength(1);
        const range = byWeight[0].match(/unicode-range:\s*([^;]+)/)?.[1] ?? '';
        const set = new Set<number>();
        for (const seg of range.split(',')) {
          const m = seg.trim().match(/^U\+([\da-f]+)(?:-([\da-f]+))?$/i);
          if (!m) continue;
          const lo = Number.parseInt(m[1], 16);
          const hi = m[2] ? Number.parseInt(m[2], 16) : lo;
          for (let cp = lo; cp <= hi; cp++) set.add(cp);
        }
        for (const cp of viNfcAndNfdCps) {
          expect(set.has(cp), `Inter weight ${weight} unicode-range thiếu U+${cp.toString(16).toUpperCase()}`).toBe(true);
        }
      }
      for (const [licFile, holder] of [
        ['public/licenses/OFL-Inter.txt', 'Inter'],
        ['public/licenses/OFL-JetBrains-Mono.txt', 'JetBrains Mono'],
        ['public/licenses/OFL-Literata.txt', 'Literata'],
      ] as const) {
        expect(existsSync(licFile), licFile).toBe(true);
        const licText = readFileSync(licFile, 'utf8');
        expect(licText, licFile).toContain('SIL OPEN FONT LICENSE Version 1.1');
        expect(licText, licFile).toContain(holder);
      }
      // Kiểm unicode-range Literata theo từng độ đậm (400/500/600): đủ 134 chữ tiếng Việt NFC+NFD trong cùng tệp latin-vietnamese + ký hiệu lâm sàng và KHÔNG chồng lấn giữa các subset cùng độ đậm (bắt M5).
      const requiredLiterataCps = [
        ...viNfcAndNfdCps,
        0x00B1, 0x00D7, 0x00B5, 0x03BC, 0x2070, 0x2074, 0x2075, 0x2076, 0x2077, 0x2078, 0x2079,
        0x2080, 0x2081, 0x2082, 0x2083, 0x2084, 0x2085, 0x2086, 0x2087, 0x2088, 0x2089,
        0x2192, 0x2248, 0x2264, 0x2265,
      ];
      const parseUnicodeRange = (rangeText: string) => {
        const cps = new Set<number>();
        for (const seg of rangeText.split(',')) {
          const m = seg.trim().match(/^U\+([\da-f]+)(?:-([\da-f]+))?$/i);
          if (!m) continue;
          const lo = Number.parseInt(m[1], 16);
          const hi = m[2] ? Number.parseInt(m[2], 16) : lo;
          for (let cp = lo; cp <= hi; cp++) cps.add(cp);
        }
        return cps;
      };
      const validateLiterataUnicodeRanges = (cssText: string) => {
        const errors: string[] = [];
        const faces = [...cssText.matchAll(/@font-face\s*\{[^}]*font-family:\s*"Literata"[^}]*\}/g)].map((m) => m[0]);
        for (const weight of [400, 500, 600]) {
          const byWeight = faces.filter((f) => new RegExp(`font-weight:\\s*${weight}\\b`).test(f));
          if (byWeight.length !== 2) {
            errors.push(`weight ${weight}: cần 2 subset, thấy ${byWeight.length}`);
          }
          const covered = new Set<number>();
          let latViSet: Set<number> | null = null;
          for (const face of byWeight) {
            const srcName = face.match(/literata-([a-z0-9-]+)\.woff2/i)?.[1] ?? 'unknown';
            const range = face.match(/unicode-range:\s*([^;]+)/)?.[1] ?? '';
            const set = parseUnicodeRange(range);
            if (srcName.startsWith('latin-vietnamese-')) latViSet = set;
            for (const cp of set) {
              if (covered.has(cp)) {
                errors.push(`weight ${weight}: chồng lấn U+${cp.toString(16).toUpperCase()} (${srcName})`);
              }
              covered.add(cp);
            }
          }
          for (const cp of viNfcAndNfdCps) {
            if (!latViSet?.has(cp)) {
              errors.push(`weight ${weight}: latin-vietnamese thiếu U+${cp.toString(16).toUpperCase()}`);
            }
          }
          for (const cp of requiredLiterataCps) {
            if (!covered.has(cp)) {
              errors.push(`weight ${weight}: thiếu U+${cp.toString(16).toUpperCase()}`);
            }
          }
        }
        return errors;
      };
      expect(validateLiterataUnicodeRanges(tokensCss)).toEqual([]);
      // Đột biến M5: bỏ subset clinical, bỏ U+2082/U+0306 ở một độ đậm, hoặc chồng lấn codepoint giữa 2 subset cùng độ đậm đều phải bị bắt.
      const m5Drop500Clinical = tokensCss.replace(
        /@font-face\s*\{[^}]*literata-clinical-500-normal\.woff2[^}]*\}/,
        '',
      );
      expect(validateLiterataUnicodeRanges(m5Drop500Clinical))
        .toContain('weight 500: thiếu U+2082');
      const m5Drop600Sub2 = tokensCss.replace(
        /(literata-clinical-600-normal\.woff2[\s\S]*?)U\+2080-2089/,
        '$1U+2080-2081, U+2083-2089',
      );
      expect(validateLiterataUnicodeRanges(m5Drop600Sub2))
        .toContain('weight 600: thiếu U+2082');
      const m5Drop500Breve = tokensCss.replace(
        /(literata-latin-vietnamese-500-normal\.woff2[\s\S]*?)U\+0306,\s*/,
        '$1',
      );
      expect(validateLiterataUnicodeRanges(m5Drop500Breve))
        .toContain('weight 500: latin-vietnamese thiếu U+306');
      const m5Overlap500 = tokensCss.replace(
        /(literata-latin-vietnamese-500-normal\.woff2[\s\S]*?)U\+0329,/,
        '$1U+0329, U+03BC,',
      );
      expect(validateLiterataUnicodeRanges(m5Overlap500))
        .toContain('weight 500: chồng lấn U+3BC (clinical-500-normal)');

      // Xác nhận nền khởi động index.html khớp PO06 (#10151C / #FBFCFD) và hộp khôi phục gắn accent-color: var(--accent).
      const indexHtml = readFileSync('index.html', 'utf8');
      expect(indexHtml).toContain('#10151C');
      expect(indexHtml).toContain('#FBFCFD');
      expect(indexHtml).not.toMatch(/#FBF9F5|#F3EFE6/i);
      expect(tokensCss).toMatch(/dialog\.restore-preflight input\[type="checkbox"\]\s*\{\s*accent-color:\s*var\(--accent\);/);

      // Kiểm âm: hạ chữ < 4,5:1, hạ alpha *-soft, hạ --monitor-* sáng, hạ viền focus PDF, hạ --border-input < 3,0:1 (hoặc trùng --border), hoặc dùng --coral/--monitor-* làm màu chữ đều phải thất bại.
      expect(validateSurfaceContract({ ...hybridPaper, accentOnSoft: '#7390D4' }, tokensCss))
        .toContain('--accent-on-soft trên --accent-soft < 4.5:1');
      expect(validateSurfaceContract({ ...hybridChrome, textTokens: { ...hybridChrome.textTokens, '--ok': '#4CA87A' } }, tokensCss))
        .toContain('--ok trên 1×--ok-soft (--bg-raised) < 4.5:1');
      expect(validateSurfaceContract({ ...hybridChrome, textTokens: { ...hybridChrome.textTokens, '--info': '#4AA3DF' } }, tokensCss))
        .toContain('--info trên 2×--info-soft (--bg-raised) < 4.5:1');
      expect(validateSurfaceContract({ ...hybridChrome, textTokens: { ...hybridChrome.textTokens, '--info': '#3E92CC' } }, tokensCss))
        .toContain('--info trên 1×--info-soft (--bg-raised) < 4.5:1');
      expect(validateSurfaceContract({ ...hybridPaper, monitorTokens: { ...hybridPaper.monitorTokens, '--monitor-capno': '#E09F3E' } }, tokensCss))
        .toContain('--monitor-capno trên --bg-page < 3.0:1');
      expect(validateSurfaceContract({ ...hybridChrome, pdfFocusInk: '#FFC48A', pdfFocusHalo: '#FFC48A' }, tokensCss))
        .toContain('viền focus PDF trên white < 3.0:1');
      expect(validateSurfaceContract({ ...hybridPaper, borderInput: '#7F8DA3' }, tokensCss))
        .toContain('--border-input trên --bg-recessed < 3.0:1');
      expect(validateSurfaceContract({ ...hybridChrome, borderInput: 'rgba(237, 237, 237, 0.15)' }, tokensCss))
        .toContain('--border-input trên --bg-card < 3.0:1');
      expect(validateSurfaceContract({ ...hybridChrome, borderInput: hybridChrome.border }, tokensCss))
        .toContain('--border-input trùng --border');
      expect(validateSurfaceContract(hybridChrome, '.bad { color: var(--coral); }'))
        .toContain('dùng --coral hoặc --monitor-* làm màu chữ');
      expect(validateSurfaceContract(hybridChrome, '.bad { color: var(--monitor-ecg); }'))
        .toContain('dùng --coral hoặc --monitor-* làm màu chữ');
      // Kiểm viền focus PDF độc lập khỏi --focus-ring và không bị control-states.css ghi đè.
      expect(tokensCss).toContain(':not(.pdf-link-hotspot):focus-visible');
      expect(tokensCss).toMatch(/\.pdf-link-hotspot:focus-visible\s*\{[\s\S]*var\(--pdf-link-focus-ink\)[\s\S]*var\(--pdf-link-focus-halo\)/);
      expect(tokensCss).toMatch(/\.setup-check-box\s*\{[\s\S]*border:\s*1px solid var\(--border-input\)/);
    } finally {
      styleEl.remove();
      meta.remove();
    }
  });
});

describe('CommandPalette', () => {
  it.each(['Điều hướng', 'Escape', 'Chế độ'])('sau %s chỉ chuyển tiêu điểm vào nội dung khi điều hướng', async action => {
    await act(async () => root!.render(<App />));
    const trigger = container!.querySelector<HTMLButtonElement>('header.top-nav nav button')!;
    trigger.focus();
    await act(async () => {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    });
    const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
    expect(document.activeElement).toBe(input);
    if (action === 'Escape') {
      await press(input, 'Escape');
    } else {
      const label = action === 'Điều hướng' ? 'Bàn học' : 'Chuyển sang giao diện';
      const row = [...container!.querySelectorAll<HTMLButtonElement>('.cmd-row')]
        .find(button => button.textContent?.includes(label))!;
      await act(async () => row.click());
    }
    expect(container!.querySelector('dialog[open]')).toBeNull();
    expect(document.activeElement).toBe(action === 'Điều hướng' ? container!.querySelector('main') : trigger);
  });

  const openPalette = async () => {
    const onClose = vi.fn();
    const onOpenBook = vi.fn();
    const onSelectSection = vi.fn();
    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={true}
          onClose={onClose}
          onSelectSection={onSelectSection}
          onOpenBook={onOpenBook}
          onOpenQuestion={vi.fn()}
          onOpenFlashcard={vi.fn()}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
          theme="dark"
          serifReading={false}
        />,
      );
    });

    return { input: container!.querySelector<HTMLInputElement>('#cmdSearchInput')!, onClose, onOpenBook, onSelectSection };
  };

  async function typeQuery(input: HTMLInputElement, query: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  async function press(input: HTMLInputElement, key: string, init: KeyboardEventInit = {}) {
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
    });
  }

  function selected(input: HTMLInputElement) {
    const option = container!.querySelectorAll('.cmd-row[aria-selected=true]');
    expect(option).toHaveLength(1);
    expect(input.getAttribute('aria-activedescendant')).toBe(option[0].id);
    return option[0];
  }

  function sampleBook(id: string) {
    return {
      id, title: 'Sổ học tập mẫu', authors: id, citationAliases: [], pageLabelOffset: 0,
      fileRelPath: id + '.pdf', fileSha256: 'a'.repeat(64), pageCount: 10, fileSizeBytes: 0,
      lastOpenedMs: null, createdMs: 0, updatedMs: 0,
    };
  }

  it.each(['resource trước', 'FTS trước', 'sách cuối'])('#241 · chỉ ghim mục mặc định sau khi mọi nguồn tải xong (%s), trước đó chọn mục đầu danh sách', async (order) => {
    vi.useFakeTimers();
    let finishBooks!: () => void;
    let finishFts!: () => void;
    let finishResources!: () => void;
    const bookHit = { ...sampleBook('b-propofol'), title: 'Giáo trình Propofol' };
    const ftsHit = {
      entity_kind: 'qbank_question' as const,
      entity_id: '42',
      title_nfc: 'Câu hỏi Propofol',
      snippet: 'Liều dẫn mê',
      rank: -1,
    };
    const resourceHit = {
      id: 'r1-propofol',
      kind: 'drug' as const,
      title: 'Thuốc Propofol',
      scope: 'Thuốc mê tĩnh mạch',
      tags: ['propofol'],
      origin: 'r1' as const,
      dueEpochMs: null,
    };
    mockedApi.libraryListBooks.mockImplementationOnce(() => new Promise(resolve => {
      finishBooks = () => resolve(order === 'sách cuối' ? [bookHit] : []);
    }));
    mockedApi.qbankSearchFts.mockImplementationOnce(() => new Promise(resolve => {
      finishFts = () => resolve([ftsHit]);
    }));
    mockedApi.resourceSearch.mockImplementationOnce(() => new Promise(resolve => {
      finishResources = () => resolve([resourceHit]);
    }));

    const onOpenBook = vi.fn();
    const onOpenQuestion = vi.fn();
    const onOpenResource = vi.fn();
    const onClose = vi.fn();
    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={true}
          onClose={onClose}
          onSelectSection={vi.fn()}
          onOpenBook={onOpenBook}
          onOpenQuestion={onOpenQuestion}
          onOpenResource={onOpenResource}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
          theme="dark"
          serifReading={false}
        />,
      );
    });
    const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
    await typeQuery(input, 'propofol');
    await act(async () => { vi.advanceTimersByTime(150); });

    if (order === 'resource trước') {
      await act(async () => { finishBooks(); finishResources(); });
      // Trước khi FTS xong, mục đầu danh sách (resource) tạm được chọn nhưng chưa bị ghim cứng.
      expect(selected(input).textContent).toContain('Thuốc Propofol');
      await act(async () => finishFts());
      expect(selected(input).textContent).toContain('Câu hỏi Propofol');
      await press(input, 'Enter');
      expect(onOpenQuestion).toHaveBeenCalledWith(42);
      expect(onOpenResource).not.toHaveBeenCalled();
    } else if (order === 'FTS trước') {
      await act(async () => { finishBooks(); finishFts(); });
      expect(selected(input).textContent).toContain('Câu hỏi Propofol');
      await act(async () => finishResources());
      expect(selected(input).textContent).toContain('Câu hỏi Propofol');
      await press(input, 'Enter');
      expect(onOpenQuestion).toHaveBeenCalledWith(42);
      expect(onOpenResource).not.toHaveBeenCalled();
    } else {
      await act(async () => { finishResources(); finishFts(); });
      expect(selected(input).textContent).toContain('Câu hỏi Propofol');
      await act(async () => finishBooks());
      expect(selected(input).textContent).toContain('Giáo trình Propofol');
      await press(input, 'Enter');
      expect(onOpenBook).toHaveBeenCalledWith('b-propofol');
      expect(onOpenQuestion).not.toHaveBeenCalled();
    }
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each(['sách trước', 'FTS trước', 'cùng lúc'])('giữ lệnh đang chọn khi nhận %s', async (order) => {
    vi.useFakeTimers();
    let books!: () => void;
    let fts!: () => void;
    mockedApi.libraryListBooks.mockImplementationOnce(() => new Promise(resolve => {
      books = () => resolve([sampleBook('a'), sampleBook('b')]);
    }));
    mockedApi.qbankSearchFts.mockImplementationOnce(() => new Promise(resolve => {
      fts = () => resolve([{
        entity_kind: 'qbank_question', entity_id: '42', title_nfc: 'Bài học', snippet: '', rank: 1,
      }]);
    }));

    const { input, onClose, onOpenBook, onSelectSection } = await openPalette();
    await typeQuery(input, 'học');
    await act(async () => { vi.advanceTimersByTime(150); });
    await press(input, 'ArrowDown');
    const target = selected(input);
    expect(target.textContent).toContain('OSCE');
    const scroll = vi.fn();
    Object.defineProperty(target, 'scrollIntoView', { value: scroll });
    if (order === 'cùng lúc') {
      await act(async () => { books(); fts(); });
    } else {
      const [first, last] = order === 'sách trước' ? [books, fts] : [fts, books];
      await act(async () => first());
      expect(selected(input)).toBe(target);
      await act(async () => last());
    }
    expect(selected(input)).toBe(target);
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    await press(input, 'Enter', { isComposing: true });
    await press(input, 'Enter', { keyCode: 229 });
    expect(onClose).not.toHaveBeenCalled();
    await press(input, 'Enter');
    expect(onSelectSection.mock.calls).toEqual([['resources']]);
    expect(onOpenBook).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('sửa truy vấn đưa danh sách về đầu, Enter không mở mục đang khuất (#271)', async () => {
    // jsdom không có layout: khung cao 200, mỗi hàng cao 60, vị trí tính theo scrollTop.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const index = Array.from(container!.querySelectorAll('.cmd-row')).indexOf(this);
      return index < 0 ? new DOMRect(0, 0, 100, 200)
        : new DOMRect(0, index * 60 - container!.querySelector('.cmd-list')!.scrollTop, 100, 60);
    });
    const { input, onClose } = await openPalette();
    const list = container!.querySelector('.cmd-list')!;
    const reveal = vi.fn(function (this: HTMLElement) { list.scrollTop = 0; });
    for (const row of container!.querySelectorAll('.cmd-row')) Object.defineProperty(row, 'scrollIntoView', { value: reveal });

    list.scrollTop = 300;
    await press(input, 'Enter');
    expect(onClose).not.toHaveBeenCalled();
    expect(reveal).toHaveBeenCalledTimes(1);

    await press(input, 'ArrowDown');
    list.scrollTop = 300;
    await typeQuery(input, 'học');
    expect(list.scrollTop).toBe(0);
    list.scrollTop = 300;
    await act(async () => container!.querySelector<HTMLButtonElement>('[aria-label="Xóa truy vấn"]')!.click());
    expect(list.scrollTop).toBe(0);

    await press(input, 'Enter');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'mục cao hơn khung', frame: 100, row: 160 },
    { name: 'mục cao gần bằng khung', frame: 100, row: 95 },
    { name: 'mục thấp hơn khung', frame: 200, row: 60 },
    { name: 'khung cao 0', frame: 0, row: 60 },
    { name: 'không có layout', frame: 0, row: 0 },
  ])('Enter mở mục đang chọn sau tối đa hai lần: $name (#271)', async ({ frame, row }) => {
    const pad = row ? 8 : 0;
    const list = () => container!.querySelector('.cmd-list')!;
    const rows = () => Array.from(container!.querySelectorAll('.cmd-row'));
    const top = (el: Element) => pad + rows().indexOf(el) * row - list().scrollTop;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.matches('.cmd-row') ? new DOMRect(0, top(this), 100, row) : new DOMRect(0, 0, 100, frame);
    });
    // Theo thuật toán nearest của CSSOM View, tính cả scroll-padding 8 px và giới hạn cuộn.
    const scrollIntoView = function (this: HTMLElement) {
      const start = top(this) - pad;
      const end = top(this) + row - (frame - pad);
      const tall = row > frame - 2 * pad;
      const move = (start < 0) === (end > 0) ? 0 : (start < 0) !== tall ? start : end;
      const max = Math.max(0, 2 * pad + rows().length * row - frame);
      list().scrollTop = Math.min(max, Math.max(0, list().scrollTop + move));
    };
    const { input, onClose } = await openPalette();
    for (const el of rows()) Object.defineProperty(el, 'scrollIntoView', { value: scrollIntoView });
    const last = rows().length - 1;
    for (let index = 0; index <= last; index++) {
      if (index) await press(input, 'ArrowDown');
      if (![0, last >> 1, last].includes(index)) continue;
      const option = selected(input) as HTMLElement;
      expect(rows().indexOf(option)).toBe(index);
      for (const from of [0, 40, index * row, 1e4]) {
        for (const target of [input, option]) {
          await act(async () => target.focus());
          list().scrollTop = Math.min(from, Math.max(0, 2 * pad + rows().length * row - frame));
          onClose.mockClear();
          let count = 0;
          let opened = false;
          while (!opened && count < 5) {
            count++;
            const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
            await act(async () => { target.dispatchEvent(event); });
            // Trên hàng, trình duyệt tự bấm nút khi Enter không bị chặn.
            opened = target === input ? onClose.mock.calls.length > 0 : !event.defaultPrevented;
          }
          expect(count, `mục ${index}, cuộn ${from}`).toBeLessThanOrEqual(2);
          if (frame && row) {
            const seen = Math.min(top(option) + row, frame) - Math.max(top(option), 0);
            expect(seen).toBeGreaterThanOrEqual(Math.min(row, frame - pad) - 2);
          }
        }
      }
      await act(async () => input.focus());
    }
  });

  it.each(['hàng đã chọn', 'nút đóng'])('cuộn kết quả muộn đúng theo tiêu điểm ở %s', async (focus) => {
    vi.useFakeTimers();
    let books!: () => void;
    let fts!: () => void;
    mockedApi.libraryListBooks.mockImplementationOnce(() => new Promise(resolve => {
      books = () => resolve([sampleBook('a'), sampleBook('b')]);
    }));
    mockedApi.qbankSearchFts.mockImplementationOnce(() => new Promise(resolve => {
      fts = () => resolve(Array.from({ length: 20 }, (_, i) => ({
        entity_kind: 'qbank_question', entity_id: String(i + 1), title_nfc: 'Bài học', snippet: '', rank: i,
      })));
    }));

    const { input, onClose } = await openPalette();
    await typeQuery(input, 'học');
    await act(async () => { vi.advanceTimersByTime(150); });
    await press(input, 'ArrowDown');
    const row = selected(input);
    expect(row.textContent).toContain('OSCE');
    const close = container!.querySelector<HTMLButtonElement>('[aria-label="Đóng bảng lệnh nhanh"]')!;
    if (focus === 'hàng đã chọn') {
      // Shift+Tab từ ô tìm: vòng Tab của hộp thoại đưa tiêu điểm đến hàng đã chọn.
      await press(input, 'Tab', { shiftKey: true });
    } else {
      await act(async () => close.focus());
    }
    const focused = focus === 'hàng đã chọn' ? row : close;
    expect(document.activeElement).toBe(focused);
    const scroll = vi.fn();
    Object.defineProperty(row, 'scrollIntoView', { value: scroll });
    await act(async () => { books(); fts(); });
    expect(container!.querySelectorAll('.cmd-row')).toHaveLength(25);
    expect(selected(input)).toBe(row);
    expect(document.activeElement).toBe(focused);
    if (focus === 'hàng đã chọn') {
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    } else {
      expect(scroll).not.toHaveBeenCalled();
    }
    await act(async () => {
      focused.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('giữ đúng ID khi sách trùng tên từ FTS đổi thứ tự mà số dòng không đổi', async () => {
    vi.useFakeTimers();
    let finish!: () => void;
    mockedApi.libraryListBooks.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve([sampleBook('a'), sampleBook('b')]);
    }));
    mockedApi.qbankSearchFts.mockResolvedValueOnce(['b', 'a'].map(id => ({
      entity_kind: 'library_book', entity_id: id, title_nfc: 'Sổ học tập mẫu', snippet: '', rank: 1,
    })));
    const { input, onOpenBook } = await openPalette();
    await typeQuery(input, 'mẫu');
    await act(async () => { vi.advanceTimersByTime(150); });
    const rows = () => container!.querySelectorAll<HTMLButtonElement>('.cmd-row');
    expect(rows()).toHaveLength(2);
    const target = rows()[1];
    await act(async () => { target.focus(); input.focus(); });
    expect(selected(input)).toBe(target);
    await act(async () => finish());
    expect(rows()).toHaveLength(2);
    expect(selected(input)).toBe(rows()[0]);
    await press(input, 'Enter');
    expect(onOpenBook.mock.calls).toEqual([['a']]);
  });

  it('mất mục sau khi thử lại thì chờ chọn lại; gõ hoặc xóa truy vấn đặt lại mặc định', async () => {
    vi.useFakeTimers();
    mockedApi.libraryListBooks.mockRejectedValueOnce('lỗi đọc').mockResolvedValueOnce([]);
    mockedApi.qbankSearchFts.mockResolvedValueOnce([{
      entity_kind: 'flashcard', entity_id: 'tmp', title_nfc: 'Bài học', snippet: '', rank: 1,
    }]).mockResolvedValueOnce([]);
    const { input, onClose } = await openPalette();
    await typeQuery(input, 'học');
    await act(async () => { vi.advanceTimersByTime(150); });
    const card = container!.querySelector<HTMLButtonElement>('.cmd-row')!;
    await act(async () => { card.focus(); input.focus(); });
    expect(selected(input).textContent).toContain('Bài học');
    await clickButton('.cmd-error button');
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    expect(container!.querySelector('.cmd-row[aria-selected=true]')).toBeNull();
    expect(container!.textContent).not.toContain('Enter để mở');
    await press(input, 'Enter');
    expect(onClose).not.toHaveBeenCalled();
    await press(input, 'ArrowUp');
    expect(selected(input)).toBe(container!.querySelector('.cmd-row:last-child'));
    await press(input, 'ArrowDown');
    expect(selected(input)).toBe(container!.querySelector('.cmd-row'));
    await typeQuery(input, 'serif');
    expect(selected(input).textContent).toContain('Chuyển sang chữ có chân');
    await clickButton('[aria-label="Xóa truy vấn"]');
    expect(selected(input).textContent).toContain('Hôm nay');
  });

  it.each(['co chan', 'khong chan', 'sans', 'serif'])('tìm phông bằng “%s” nhưng hiển thị tiếng Việt', async (query) => {
    vi.useFakeTimers();
    const { input } = await openPalette();
    await typeQuery(input, query);
    const option = container!.querySelector('[role="option"]');
    expect(option?.textContent).toContain('Chuyển sang chữ có chân');
    expect(option?.textContent).toContain('Không chân');
    expect(option?.textContent).not.toMatch(/sans|serif/i);
  });

  it('phân biệt xóa và đóng, ẩn gợi ý Enter khi rỗng, đưa focus về truy vấn', async () => {
    vi.useFakeTimers();
    mockedApi.qbankSearchFts.mockResolvedValue([]);
    const { input, onClose } = await openPalette();
    expect(document.activeElement).toBe(input);
    await typeQuery(input, 'zz-test-none');
    expect(container!.querySelector('[role=status]')?.getAttribute('aria-busy')).toBe('true');
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(container!.querySelector('.cmd-meta')?.textContent).toContain('0 kết quả');
    expect(container!.textContent).not.toContain('Enter để mở');
    await act(async () => { container!.querySelector<HTMLButtonElement>('[aria-label="Xóa truy vấn"]')!.click(); });
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    expect(onClose).not.toHaveBeenCalled();
    expect(container!.querySelector('[aria-label="Xóa truy vấn"]')).toBeNull();
    await act(async () => { container!.querySelector<HTMLButtonElement>('[aria-label="Đóng bảng lệnh nhanh"]')!.click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe('dấu cách ở đầu, cuối truy vấn (#279)', () => {
    const pending: { fts: Record<string, () => void>; resources: Record<string, () => void> } = { fts: {}, resources: {} };
    const status = () => container!.querySelector('.cmd-meta [role=status]')!;
    const titles = () => Array.from(container!.querySelectorAll('.cmd-row-title'), el => el.textContent);
    const debounce = () => act(async () => { vi.advanceTimersByTime(150); });
    const finish = (query: string) => act(async () => { pending.fts[query](); pending.resources[query](); });
    const expectResults = (query: string) => {
      expect(titles()).toEqual(expect.arrayContaining([`Câu ${query}`, `Trạm ${query}`]));
      expect(status().getAttribute('aria-busy')).toBe('false');
    };
    beforeEach(() => {
      vi.useFakeTimers();
      pending.fts = {};
      pending.resources = {};
      mockedApi.qbankSearchFts.mockReset().mockImplementation((query: string) => new Promise(resolve => {
        pending.fts[query] = () => resolve([
          { entity_kind: 'qbank_question', entity_id: '7', title_nfc: `Câu ${query}`, snippet: '', rank: 1 },
        ]);
      }));
      mockedApi.resourceSearch.mockReset().mockImplementation((query: string) => new Promise(resolve => {
        pending.resources[query] = () => resolve([
          { id: 'r', kind: 'osce', title: `Trạm ${query}`, scope: '', tags: [], origin: 'user' },
        ]);
      }));
    });

    it('thêm hoặc bớt dấu cách giữ kết quả, không tìm lại, danh sách vẫn về đầu', async () => {
      const { input } = await openPalette();
      await typeQuery(input, 'gây');
      await debounce();
      await finish('gây');
      for (const value of ['gây ', 'gây', ' gây', '  gây  ']) {
        await press(input, 'ArrowDown');
        container!.querySelector('.cmd-list')!.scrollTop = 300;
        await typeQuery(input, value);
        expectResults('gây');
        expect(container!.querySelector('.cmd-list')!.scrollTop).toBe(0);
        expect(selected(input)).toBe(container!.querySelector('.cmd-row'));
        await debounce();
        expectResults('gây');
      }
      expect(mockedApi.qbankSearchFts).toHaveBeenCalledTimes(1);
      expect(mockedApi.resourceSearch).toHaveBeenCalledTimes(1);
    });

    it.each(['trước', 'sau'])('thêm dấu cách %s khi lượt tìm được gửi vẫn nhận kết quả', async when => {
      const { input } = await openPalette();
      await typeQuery(input, 'gây');
      if (when === 'sau') await debounce();
      await typeQuery(input, 'gây ');
      expect(status().getAttribute('aria-busy')).toBe('true');
      await debounce();
      await finish('gây');
      expectResults('gây');
    });

    it('xóa bớt một từ thì bỏ kết quả cũ ngay và tìm lại, kết quả về muộn không ghi đè', async () => {
      const { input } = await openPalette();
      await typeQuery(input, 'gây tê');
      await debounce();
      await finish('gây tê');
      expectResults('gây tê');
      await typeQuery(input, 'gây mê');
      expect(titles()).not.toContain('Câu gây tê');
      expect(titles()).not.toContain('Trạm gây tê');
      await debounce();
      await typeQuery(input, 'gây ');
      await typeQuery(input, 'gây');
      await debounce();
      await finish('gây');
      await finish('gây mê');
      expectResults('gây');
      expect(titles()).not.toContain('Câu gây mê');
      expect(titles()).not.toContain('Trạm gây mê');
    });

    it('nút xóa bỏ kết quả và lượt tìm đang chạy, gõ lại cùng từ thì tìm lại', async () => {
      const { input } = await openPalette();
      await typeQuery(input, 'gây');
      await debounce();
      const late = [pending.fts['gây'], pending.resources['gây']];
      await clickButton('[aria-label="Xóa truy vấn"]');
      await act(async () => late.forEach(run => run()));
      expect(status().getAttribute('aria-busy')).toBe('false');
      expect(titles()).not.toContain('Câu gây');
      expect(titles()).not.toContain('Trạm gây');
      await typeQuery(input, 'gây ');
      await debounce();
      await finish('gây');
      expectResults('gây');
    });

    it('đang ghép chữ thì chưa tìm, dấu cách sau khi ghép xong không làm treo', async () => {
      const { input } = await openPalette();
      await act(async () => { input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })); });
      await typeQuery(input, 'gây');
      await debounce();
      expect(mockedApi.qbankSearchFts).not.toHaveBeenCalled();
      // #282: chưa tìm thì không báo số kết quả.
      expect(status().textContent).toBe('');
      expect(container!.querySelector('.cmd-meta')!.textContent).toBe('Đang gõ IME');
      await act(async () => { input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); });
      await typeQuery(input, 'gây ');
      await debounce();
      expect(mockedApi.qbankSearchFts.mock.calls.map(call => call[0])).toEqual(['gây']);
      await finish('gây');
      expectResults('gây');
    });

    it('Thi thử nghiêm ngặt không tìm học liệu và không treo', async () => {
      await act(async () => root!.render(<CommandPalette isOpen strictExam onClose={vi.fn()} onSelectSection={vi.fn()}
        onOpenBook={vi.fn()} onOpenQuestion={vi.fn()} onToggleTheme={vi.fn()} onToggleSerif={vi.fn()}
        theme="dark" serifReading={false} />));
      const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
      for (const value of ['gây', 'gây ', 'gây']) {
        await typeQuery(input, value);
        await debounce();
        expect(status().getAttribute('aria-busy')).toBe('false');
      }
      expect(mockedApi.qbankSearchFts).not.toHaveBeenCalled();
      expect(mockedApi.resourceSearch).not.toHaveBeenCalled();
    });
  });

  it('không mở kết quả từ truy vấn cũ trong khi chờ và cho thử lại khi lỗi', async () => {
    vi.useFakeTimers();
    const { input, onClose } = await openPalette();
    await typeQuery(input, 'zz-qa1');
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(container!.querySelectorAll('.cmd-row').length).toBeGreaterThan(0);
    mockedApi.qbankSearchFts.mockRejectedValueOnce(new Error('QA lỗi đọc'));
    await typeQuery(input, 'zz-qa2');
    await act(async () => { input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(container!.querySelector('[role=alert]')?.textContent).toContain('Chưa tìm được trong ngân hàng câu hỏi. Hãy thử lại.');
    await act(async () => { container!.querySelector<HTMLButtonElement>('.cmd-error button')!.click(); });
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(input.value).toBe('zz-qa2');
    expect(container!.querySelector('.cmd-error')).toBeNull();
    expect(mockedApi.qbankSearchFts).toHaveBeenCalledTimes(3);
  });

  it('Tab khép vòng trong Palette, không chiếm phím mã 229 và trả focus về nút mở', async () => {
    const button = document.createElement('button');
    document.body.append(button);
    try {
      button.focus();
      const { input } = await openPalette();
      const tab = (code: number) => input.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Tab', keyCode: code, bubbles: true, cancelable: true, shiftKey: true,
      }));
      expect(tab(229)).toBe(true);
      expect(document.activeElement).toBe(input);
      await act(async () => { expect(tab(9)).toBe(false); });
      expect(document.activeElement?.matches('dialog .cmd-row')).toBe(true);
      await act(async () => { root!.render(null); });
      expect(document.activeElement).toBe(button);
    } finally {
      button.remove();
    }
  });

  it('searches_books_qbank_and_flashcard_fts_and_respects_ime_composition', async () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const onOpenBook = vi.fn();
    const onOpenQuestion = vi.fn();
    const onOpenFlashcard = vi.fn();

    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={true}
          onClose={onClose}
          onSelectSection={vi.fn()}
          onOpenBook={onOpenBook}
          onOpenQuestion={onOpenQuestion}
          onOpenFlashcard={onOpenFlashcard}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
          theme="dark"
          serifReading={false}
        />,
      );
    });

    expect(mockedApi.libraryListBooks).toHaveBeenCalledTimes(1);

    const initialOptions = Array.from(container!.querySelectorAll('button[role="option"]')).map(
      (btn) => btn.textContent ?? '',
    );
    expect(initialOptions.some((txt) => txt.includes('Hôm nay'))).toBe(true);
    expect(initialOptions.some((txt) => txt.includes('Bàn học'))).toBe(true);
    expect(initialOptions.some((txt) => txt.includes('Thẻ ghi nhớ'))).toBe(true);
    expect(initialOptions.some((txt) => txt.toLowerCase().includes('qbank preview'))).toBe(false);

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

    const flashcardOption = optionButtons.find((btn) =>
      btn.textContent?.includes('Thẻ Propofol liều dẫn mê'),
    ) as HTMLButtonElement | undefined;
    expect(flashcardOption).toBeDefined();
    expect(flashcardOption?.textContent).toContain('Thẻ ghi nhớ');

    await act(async () => {
      qbankOption?.click();
    });
    expect(onOpenQuestion).toHaveBeenCalledWith(42);
    expect(onClose).toHaveBeenCalledTimes(1);

    await act(async () => {
      flashcardOption?.click();
    });
    expect(onOpenFlashcard).toHaveBeenCalledWith('fc-99');
    expect(onClose).toHaveBeenCalledTimes(2);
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

  it('Ctrl+K mở trực tiếp trạm OSCE R2 và giữ đúng nhãn nguồn', async () => {
    vi.useFakeTimers();
    const onOpenResource = vi.fn();
    mockedApi.qbankSearchFts.mockResolvedValue([]);
    mockedApi.resourceSearch.mockResolvedValue([{
      id: 'r2-puma-station',
      title: 'PUMA 2022 · Phòng ngừa đặt nhầm thực quản',
      kind: 'osce',
      tags: ['PUMA', 'EtCO2'],
      scope: 'Lưu đồ OSCE R2',
      origin: 'r2',
    }]);
    await act(async () => {
      root!.render(
        <CommandPalette isOpen onClose={vi.fn()} onSelectSection={vi.fn()} onOpenBook={vi.fn()}
          onOpenQuestion={vi.fn()} onOpenResource={onOpenResource}
          onToggleTheme={vi.fn()} onToggleSerif={vi.fn()} theme="dark" serifReading={false} />,
      );
    });
    await typeQuery(container!.querySelector<HTMLInputElement>('#cmdSearchInput')!, 'puma');
    await act(async () => { await vi.advanceTimersByTimeAsync(160); });
    const rows = [...container!.querySelectorAll<HTMLButtonElement>('.cmd-row')]
      .filter(row => row.textContent?.includes('PUMA 2022'));
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelector('.cmd-row-sub')?.textContent).toMatch(/^OSCE · R2/);
    await act(async () => rows[0].click());
    expect(onOpenResource).toHaveBeenCalledWith('r2-puma-station');
  });

  it('tìm OSCE & Sổ tay với debounce, sequence guard, huy hiệu loại/nguồn và tôn trọng Strict Exam', async () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const onOpenResource = vi.fn();

    let resolveFirst!: (hits: Awaited<ReturnType<typeof ashApi.resourceSearch>>) => void;
    mockedApi.qbankSearchFts.mockResolvedValue([]);
    mockedApi.resourceSearch
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce([
        {
          id: 'r1-apfel',
          kind: 'score',
          title: 'Thang điểm Apfel PONV',
          scope: 'Buồn nôn sau mổ',
          tags: ['ponv'],
          origin: 'r1',
          dueEpochMs: null,
        },
        {
          id: 'custom-osce-1',
          kind: 'osce',
          title: 'Đặt nội khí quản gây mê',
          scope: 'Đường thở',
          tags: ['gay me'],
          origin: 'custom',
          dueEpochMs: 1_765_324_800_000,
        },
      ]);

    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={true}
          onClose={onClose}
          onSelectSection={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenQuestion={vi.fn()}
          onOpenResource={onOpenResource}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
          theme="dark"
          serifReading={false}
          strictExam={false}
        />,
      );
    });

    // Query rỗng không gọi resourceSearch
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(mockedApi.resourceSearch).not.toHaveBeenCalled();

    const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
    await typeQuery(input, 'cu');
    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(mockedApi.resourceSearch).toHaveBeenCalledWith('cu', 20);

    // Query mới hủy kết quả cũ đến muộn
    await typeQuery(input, 'gay me');
    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(mockedApi.resourceSearch).toHaveBeenLastCalledWith('gay me', 20);

    await act(async () => {
      resolveFirst([
        {
          id: 'stale-hit',
          kind: 'drug',
          title: 'Kết quả cũ bị bỏ qua',
          scope: 'Stale',
          tags: [],
          origin: 'r1',
        },
      ]);
    });
    expect(container!.textContent).not.toContain('Kết quả cũ bị bỏ qua');

    const rows = Array.from(container!.querySelectorAll<HTMLButtonElement>('.cmd-row'));
    const apfelRow = rows.find((r) => r.textContent?.includes('Thang điểm Apfel PONV'));
    const osceRow = rows.find((r) => r.textContent?.includes('Đặt nội khí quản gây mê'));
    expect(apfelRow).toBeDefined();
    // Mỗi kết quả báo loại đúng một lần, không lặp ở nhãn cuối hàng.
    expect(apfelRow!.querySelector('.cmd-row-sub')?.textContent).toMatch(/^Thang điểm · R1/);
    expect(apfelRow!.querySelector('.keycap')).toBeNull();
    expect(apfelRow!.textContent).toContain('R1');
    expect(osceRow).toBeDefined();
    expect(osceRow!.textContent).toContain('Cá nhân');
    expect(osceRow!.textContent).toContain('OSCE');

    await act(async () => {
      apfelRow!.click();
    });
    expect(onOpenResource).toHaveBeenCalledWith('r1-apfel');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Strict Exam chặn hoàn toàn resourceSearch
    mockedApi.resourceSearch.mockClear();
    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={true}
          onClose={onClose}
          onSelectSection={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenQuestion={vi.fn()}
          onOpenResource={onOpenResource}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
          theme="dark"
          serifReading={false}
          strictExam={true}
        />,
      );
    });
    await typeQuery(container!.querySelector<HTMLInputElement>('#cmdSearchInput')!, 'apfel');
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    expect(mockedApi.resourceSearch).not.toHaveBeenCalled();
    expect(container!.textContent).not.toContain('Thang điểm Apfel PONV');
  });
});

describe('SettingsView', () => {
  it('đi qua bốn nhóm cài đặt bằng phím và bỏ qua IME cùng tổ hợp phím', async () => {
    await act(async () => { root!.render(<SettingsView />); });
    const tab = (id: string) => container!.querySelector<HTMLButtonElement>(`#settings-tab-${id}`)!;
    const key = (key: string, options: KeyboardEventInit = {}) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...options }));
    });
    tab('general').focus();
    await key('End', { isComposing: true });
    await key('ArrowRight', { keyCode: 229 });
    await key('ArrowLeft', { altKey: true });
    expect(document.activeElement).toBe(tab('general'));
    await key('ArrowLeft');
    expect(document.activeElement).toBe(tab('diagnostics'));
    await key('ArrowRight');
    expect(document.activeElement).toBe(tab('general'));
    await key('End');
    expect(tab('diagnostics').getAttribute('aria-selected')).toBe('true');
    await key('Home');
    expect(tab('general').tabIndex).toBe(0);
    expect(tab('diagnostics').tabIndex).toBe(-1);
  });

  it('chỉ hiển thị chẩn đoán đọc được, không đăng ký thao tác QA', async () => {
    const onToggleTheme = vi.fn();
    const onToggleSerif = vi.fn();

    await act(async () => {
      root!.render(
        <SettingsView
          theme="dark"
          onToggleTheme={onToggleTheme}
          serifReading={false}
          onToggleSerif={onToggleSerif}
        />,
      );
    });

    expect(mockedApi.spikeGetRuntimeInfo).toHaveBeenCalled();
    expect(mockedApi.qbankGetStats).toHaveBeenCalled();
    expect(mockedApi.knowledgeGetStats).toHaveBeenCalled();

    // Default tab is Chung (General), keeping technical diagnostics hidden
    expect(container!.textContent).toContain('Hiển thị');
    expect(container!.textContent).toContain('Kho học tập');
    expect(container!.querySelector('#settings-telex-input')).toBeNull();
    expect(container!.querySelector('[data-testid="sync-and-backup-panel"]')).toBeNull();

    // Switch to Học liệu tab
    await act(async () => {
      (container!.querySelector('#settings-tab-content') as HTMLButtonElement).click();
    });
    const gmhsInput = container!.querySelector('#settings-gmhs-zip-input') as HTMLInputElement;
    expect(gmhsInput).not.toBeNull();
    expect(gmhsInput.value).toBe('');

    // Switch to Đồng bộ & Sao lưu tab
    await act(async () => {
      (container!.querySelector('#settings-tab-sync') as HTMLButtonElement).click();
    });
    expect(container!.querySelector('[data-testid="sync-and-backup-panel"]')).not.toBeNull();

    // Chẩn đoán
    await act(async () => {
      (container!.querySelector('#settings-tab-diagnostics') as HTMLButtonElement).click();
    });
    expect(container!.textContent).toContain('12 thuật ngữ');
    expect(container!.textContent).toContain('42 câu hỏi');
    const panel = container!.querySelector('#settings-panel-diagnostics')!;
    expect(panel.querySelector('input,textarea,form,img')).toBeNull();
    expect(Array.from(panel.querySelectorAll('button'), b => b.textContent)).toEqual(['Làm mới']);
    expect(panel.textContent).not.toMatch(/Secret Sealer|Keystore|Telex|Hits:|FTS5/);
  });
});

describe('App integration smoke', () => {
  describe('Bộ thẻ mở từ Palette qua Cài đặt', () => {
    const deck = {
      id: 'deck-a', name: 'Bộ A', description: null, colorToken: 'teal', sortOrder: 3,
      isDefault: false, cardCount: 1, createdMs: 1, updatedMs: 1,
    };
    const back = () => act(async () => { expect(window.__ashHandleBack!()).toBe(true); });
    const settings = '.mobile-topbar [aria-label="Cài đặt"]';
    const selectDeck = '.flashcards-decks button:nth-child(2)';
    const enter = (input: HTMLInputElement, value: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    async function openCard() {
      await clickButton('.mobile-topbar [aria-label="Tìm nhanh"]');
      await enter(container!.querySelector<HTMLInputElement>('#cmdSearchInput')!, 'khi quan');
      await act(async () => vi.advanceTimersByTimeAsync(150));
      const option = Array.from(container!.querySelectorAll<HTMLButtonElement>('button[role="option"]'))
        .find(button => button.textContent?.includes('Thẻ Propofol'))!;
      await act(async () => option.click());
      expect(container!.querySelector('[data-focused-card="true"]')?.textContent).toContain('Thẻ Propofol');
    }
    beforeEach(async () => {
      const actual = await vi.importActual<typeof import('../features/flashcards/FlashcardsView')>(
        '../features/flashcards/FlashcardsView',
      );
      vi.mocked(FlashcardsView).mockImplementation(actual.FlashcardsView);
      vi.useFakeTimers();
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
      vi.stubGlobal('innerWidth', 390);
      mockedApi.flashcardListDecks.mockResolvedValue([deck]);
      mockedApi.flashcardListCards.mockResolvedValue([{
        id: 'fc-99', deckId: deck.id, deckName: deck.name, cardType: 'basic',
        front: 'Thẻ Propofol', back: 'Mặt sau', clozeTemplate: null, extraNote: null, imageRefs: [],
        sourceKind: 'manual', sourceRef: null, sourceQuestionId: null, sourceHighlightId: null,
        bookId: null, bookTitle: null, pageIndex: null, isSuspended: false, dueEpochMs: null,
        createdMs: 1, updatedMs: 1,
      }]);
      mockedApi.flashcardGetDueQueue.mockResolvedValue([]);
      await act(async () => root!.render(<App />));
      await openCard();
      await clickButton(selectDeck);
    });
    afterEach(() => { vi.mocked(FlashcardsView).mockReset(); });

    it('giữ bộ đang sửa và lưu đúng ID sau Back từ Cài đặt', async () => {
      mockedApi.flashcardUpdateDeck.mockResolvedValue({ ...deck, name: 'Bộ A mới' });
      await clickButton('[aria-label="Sửa bộ thẻ đang chọn"]');
      const name = () => container!.querySelector<HTMLInputElement>('[aria-label="Tên bộ thẻ"]');
      await enter(name()!, 'Bộ A mới');
      await clickButton(settings);
      expect(container!.querySelector('#settings-tab-general')).toBeTruthy();
      await back();
      expect(name()?.value).toBe('Bộ A mới');
      expect(container!.querySelector(selectDeck)?.getAttribute('aria-checked')).toBe('true');
      const save = Array.from(container!.querySelectorAll('button')).find(b => b.textContent === 'Lưu bộ thẻ')!;
      await act(async () => save.click());
      expect(mockedApi.flashcardUpdateDeck).toHaveBeenCalledExactlyOnceWith('deck-a', 'Bộ A mới', null, 'teal', 3);
      expect(name()).toBeNull();
    });

    it('giữ xác nhận xóa qua Cài đặt, mở lại cùng thẻ từ Palette gỡ lớp Back đã ẩn', async () => {
      const confirm = () => container!.querySelector('[aria-label="Xác nhận xóa bộ thẻ"]');
      await clickButton('[aria-label="Xóa bộ thẻ đang chọn"]');
      await clickButton(settings);
      await back();
      expect(confirm()).toBeTruthy();
      await openCard();
      expect(container!.querySelector(selectDeck)?.getAttribute('aria-checked')).toBe('false');
      expect(confirm()).toBeNull();
      await back();
      expect(container!.querySelector('[data-testid="dashboard-view"]')).toBeTruthy();
    });
  });

  describe('Cài đặt từ topbar khi mở trạm OSCE từ Tổng quan', () => {
    const back = () => act(async () => { expect(window.__ashHandleBack!()).toBe(true); });
    const settings = '.mobile-topbar [aria-label="Cài đặt"]';
    const openStation = () => clickButton('[data-testid="dash-cta-osce"]');
    const note = () => container!.querySelector<HTMLTextAreaElement>('[aria-label="Ghi chú cá nhân"]');
    const reads = () => vi.mocked(invoke).mock.calls.filter(([op]) => op === 'resource_get').length;
    let waitForRead: Promise<void> | undefined;

    beforeEach(async () => {
      vi.useFakeTimers();
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
      vi.stubGlobal('innerWidth', 390);
      const snapshot = makeAppSmokeSnapshot();
      snapshot.osce = {
        dueCount: 1, scheduledCount: 1, inProgressCount: 0,
        nextTarget: { id: 'A', title: 'Trạm A', scope: 'QA', status: 'due' },
      };
      mockedApi.dashboardGetSnapshot.mockResolvedValue(snapshot);
      waitForRead = undefined;
      vi.mocked(invoke).mockImplementation(async op => {
        if (op === 'resource_get') {
          await waitForRead;
          return {
            itemId: 'A', due: null, history: [], notes: [],
            heads: [{ revisionId: 'a1', deleted: false, updated: 1,
              payload: { ...create('osce').payload, title: 'Trạm A' } }],
          };
        }
        if (op === 'resource_list') return { items: [], total: 0, drafts: [], pending: 0, packErrors: [] };
      });
      await act(async () => root!.render(<App />));
    });
    afterEach(() => { vi.mocked(invoke).mockResolvedValue(undefined); });

    it('Cài đặt giữ Tab trong dialog, chặn phím tắt nền và trả focus khi Esc hoặc đóng', async () => {
      const trigger = container!.querySelector<HTMLButtonElement>(settings)!;
      const key = (key: string, init: KeyboardEventInit = {}) => act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', {
          key, bubbles: true, cancelable: true, ...init,
        }));
      });
      trigger.focus();
      await clickButton(settings);
      const dialog = container!.querySelector<HTMLDialogElement>('dialog[open][aria-modal="true"]')!;
      expect(dialog.closest('[inert]')).toBeNull();
      expect(dialog.querySelector(`#${dialog.getAttribute('aria-labelledby')}`)?.textContent).toBe('Cài đặt');
      const close = dialog.querySelector('[aria-label="Đóng Cài đặt"]')!;
      expect(document.activeElement).toBe(close);
      await key('Tab', { shiftKey: true });
      expect(document.activeElement).not.toBe(close);
      expect(dialog.contains(document.activeElement)).toBe(true);
      await key('Tab');
      expect(document.activeElement).toBe(close);
      await key('k', { ctrlKey: true });
      await key('3', { altKey: true });
      await key('Escape', { isComposing: true });
      await key('Escape', { keyCode: 229 });
      expect(container!.querySelector('[data-palette][open]')).toBeNull();
      expect(dialog.open).toBe(true);
      await clickButton('#settings-tab-content');
      dialog.querySelector<HTMLInputElement>('#settings-gmhs-zip-input')!.focus();
      await key('Escape');
      expect(dialog.open).toBe(true);
      dialog.querySelector<HTMLElement>('#settings-tab-content')!.focus();
      await key('Escape');
      expect(dialog.isConnected).toBe(false);
      expect(document.activeElement).toBe(trigger);
      expect(trigger.closest('[inert], [aria-hidden="true"]')).toBeNull();
      await clickButton(settings);
      await clickButton('[aria-label="Đóng Cài đặt"]');
      expect(document.activeElement).toBe(trigger);
      expect(window.__ashHandleBack!()).toBe(false);
    });

    it('Tạo trạm → Xem thử → Cài đặt → Back → Back đóng Xem thử trước trình sửa', async () => {
      await openStation();
      await back();
      await clickButton('.rs-create-btn');
      const preview = container!.querySelector<HTMLButtonElement>('.rs-editor button[aria-pressed]')!;
      expect(preview.textContent).toContain('Xem thử');
      await act(async () => preview.click());
      await clickButton(settings);
      expect(container!.querySelector('#settings-tab-general')).toBeTruthy();
      await back();
      expect(container!.querySelector('#settings-tab-general')).toBeNull();
      expect(preview.getAttribute('aria-pressed')).toBe('true');
      await back();
      expect(document.querySelector('.ash-confirm')).toBeNull();
      expect(preview.getAttribute('aria-pressed')).toBe('false');
      expect(container!.querySelector('.rs-editor fieldset')).toBeTruthy();
    });

    it('Back về danh mục rồi mở và đóng Cài đặt không đọc lại trạm A', async () => {
      await openStation();
      expect(note()).toBeTruthy();
      expect(reads()).toBe(1);
      await back();
      expect(note()).toBeNull();
      const catalog = container!.querySelector('.rs-menu')!;
      await clickButton(settings);
      expect(container!.querySelector('#settings-tab-general')).toBeTruthy();
      expect(catalog.isConnected).toBe(true);
      expect(catalog.closest('[inert][aria-hidden="true"]')).toBeTruthy();
      expect(catalog.closest<HTMLElement>('.rs-root')?.style.display).not.toBe('none');
      await back();
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(container!.querySelector('#settings-tab-general')).toBeNull();
      expect(container!.querySelector('.rs-menu')).toBe(catalog);
      expect(catalog.closest('[inert]')).toBeNull();
      expect(document.activeElement).toBe(container!.querySelector(settings));
      expect(note()).toBeNull();
      expect(reads()).toBe(1);
    });

    it('nhận kết quả đọc trạm đang chờ dưới lớp Cài đặt đúng một lần', async () => {
      let finish!: () => void;
      waitForRead = new Promise(resolve => { finish = resolve; });
      await openStation();
      expect(reads()).toBe(1);
      expect(note()).toBeNull();
      await clickButton(settings);
      await act(async () => finish());
      expect(container!.querySelector('#settings-tab-general')).toBeTruthy();
      expect(note()?.closest('[inert]')).toBeTruthy();
      expect(document.activeElement?.closest('dialog[open]')).toBeTruthy();
      await back();
      expect(note()).toBeTruthy();
      expect(reads()).toBe(1);
    });

    it('giữ nháp ghi chú qua Cài đặt và hỏi trước khi rời OSCE bằng tab', async () => {
      await openStation();
      await act(async () => container!.querySelector<HTMLElement>('.rs-note-details summary')!.click());
      const field = note()!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Nháp A');
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await clickButton(settings);
      expect(container!.querySelector('#settings-tab-general')).toBeTruthy();
      expect(document.querySelector('.ash-confirm')).toBeNull();
      await back();
      expect(note()).toBe(field);
      expect(note()?.value).toBe('Nháp A');
      expect(reads()).toBe(1);
      await clickButton('[data-testid="resources-return-btn"]');
      expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
      await back();
      expect(note()?.value).toBe('Nháp A');
      await clickButton('.floating-pill button:first-child');
      expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
      await back();
      expect(note()?.value).toBe('Nháp A');
      await clickButton('.floating-pill button:first-child');
      await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
      expect(container!.querySelector('[data-testid="dashboard-view"]')).toBeTruthy();
      expect(note()).toBeNull();
    });
  });

  it('mở sách từ bảng lệnh xóa ngữ cảnh quay về câu hỏi', async () => {
    vi.useFakeTimers();
    await act(async () => root!.render(<App />));
    await clickButton('[data-testid="dash-cta-mcq-due"]');
    await clickButton('[data-testid="mock-jump-library-session"]');
    await clickButton('button[aria-label="Mở bảng lệnh nhanh · Ctrl+K"]');
    const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Miller');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { vi.advanceTimersByTime(150); });
    const book = [...container!.querySelectorAll<HTMLButtonElement>('button[role="option"]')]
      .find(b => b.textContent?.includes("Miller's Anesthesia"))!;
    await act(async () => book.click());
    expect(container!.querySelector('[data-testid="mock-library"]')?.getAttribute('data-book-id'))
      .toBe('11111111-1111-4111-8111-111111111111');
    expect(container!.querySelector('[data-testid="mock-return-to-question"]')).toBeNull();
  });
  it.each(['session', 'preview'])('quay về đúng câu sau tra PDF: %s', async (kind) => {
    await act(async () => root!.render(<App />));
    await clickButton('[data-testid="dash-cta-mcq-due"]');
    await clickButton(`[data-testid="mock-jump-library-${kind}"]`);
    expect(container!.querySelector('[data-testid="mock-library"]')?.getAttribute('data-return-kind')).toBe(kind);
    await clickButton('[data-testid="mock-return-to-question"]');
    const wb = container!.querySelector('[data-testid="mock-workbench"]')!;
    expect(wb.getAttribute('data-session-id')).toBe(kind === 'session' ? 'sess-77' : '');
    expect(wb.getAttribute('data-session-ordinal')).toBe(kind === 'session' ? '3' : '');
    expect(wb.getAttribute('data-question-id')).toBe(kind === 'preview' ? '88' : '');
    await clickButton('header.top-nav button[aria-label="Thư viện"]');
    expect(container!.querySelector('[data-testid="mock-return-to-question"]')).toBeNull();
  });

  it('xóa ngữ cảnh khi ẩn hoặc chuyển mục và chặn nhảy khỏi Strict Exam', async () => {
    await act(async () => root!.render(<App />));
    await clickButton('[data-testid="dash-cta-mcq-due"]');
    await clickButton('[data-testid="mock-jump-library-session"]');
    await clickButton('[data-testid="mock-dismiss-return"]');
    expect(container!.querySelector('[data-testid="mock-return-to-question"]')).toBeNull();
    await clickButton('header.top-nav button[aria-label^="Bàn học"]');
    await clickButton('[data-testid="mock-jump-library-session"]');
    await clickButton('header.top-nav button[aria-label^="Thẻ ghi nhớ"]');
    await clickButton('header.top-nav button[aria-label="Thư viện"]');
    expect(container!.querySelector('[data-testid="mock-return-to-question"]')).toBeNull();
    await clickButton('header.top-nav button[aria-label^="Bàn học"]');
    const focus = [...container!.querySelectorAll('button')].find(b => b.textContent === 'mock-exam-focus-on')!;
    await act(async () => focus.click());
    await clickButton('[data-testid="mock-jump-library-session"]');
    expect(container!.querySelector('[data-testid="mock-library"]')).toBeNull();
  });
  it('từ thanh bên vào Sổ tay, đổi tìm kiếm ẩn hàng cũ trước khi tải lại', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('innerWidth', 1280);
    await act(async () => { root!.render(<App />); });
    const ipc = vi.mocked(invoke);
    ipc.mockImplementation(async (op, args) => {
      if (op !== 'resource_list') return;
      const { request } = args as { request: { osce: boolean; query: string } };
      const items = request.osce || request.query ? [] : [{
        itemId: 'qa', kind: 'drug', title: 'Mục thử', source: 'QA', version: '1',
      }];
      return { items, total: items.length, drafts: [], pending: 0, packErrors: [] };
    });
    try {
      await clickButton('header.top-nav [aria-label="Sổ tay"]');
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(container!.querySelector('.rs-entry')?.textContent).toContain('Mục thử');
      const input = container!.querySelector<HTMLInputElement>('.rs-menu input[type=search]')!;
      act(() => {
        input.focus();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'khác');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(container!.querySelector('.rs-entry')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      expect(container!.querySelector('.rs-menu')?.textContent).toContain('Không tìm thấy mục phù hợp');
      expect(document.activeElement).toBe(input);
      expect(ipc.mock.calls.some(([op]) => op === 'resource_get')).toBe(false);
    } finally {
      ipc.mockResolvedValue(undefined);
    }
  });

  it.each([
    [767, null, 'uniform'],
    [768, null, 'hybrid'],
    [768, 'invalid', 'hybrid'],
    [390, 'hybrid', 'hybrid'],
    [1280, 'uniform', 'uniform'],
  ] as const)('khởi tạo bề mặt ở %ipx với lựa chọn %s', async (width, saved, expected) => {
    vi.stubGlobal('innerWidth', width);
    if (saved) localStorage.setItem('ash-surface-mode', saved);
    await act(async () => { root!.render(<App />); });
    expect(document.documentElement.dataset.surfaceMode).toBe(expected);
    expect(container!.querySelector('.ash-shell')?.getAttribute('data-surface-mode')).toBe(expected);
  });

  it('mẫu đọc theo phông đã lưu, đổi qua Cài đặt và Ctrl+K, giữ nguyên nền sau khi mở lại', async () => {
    vi.stubGlobal('innerWidth', 1440);
    localStorage.setItem('ash-reading-serif', 'true');
    localStorage.setItem('ash-surface-mode', 'uniform');
    const fonts = '[aria-label="Chọn phông chữ đọc"]';
    const preview = () => container!.querySelector('#settings-panel-general .reading-copy');
    const selected = () => container!.querySelector(fonts + ' [aria-checked="true"]')?.textContent;
    await act(async () => { root!.render(<App />); });
    await clickButton('header.top-nav [aria-label="Cài đặt"]');
    expect(preview()?.textContent).toContain('trang sách');
    expect(preview()?.closest('.reading-serif')).not.toBeNull();
    expect(selected()).toBe('Có chân');
    await clickButton(fonts + ' button:last-child');
    expect(localStorage.getItem('ash-reading-serif')).toBe('true');
    await clickButton(fonts + ' button:first-child');
    expect(preview()?.closest('.reading-serif')).toBeNull();
    expect(selected()).toBe('Không chân');
    expect(localStorage.getItem('ash-reading-serif')).toBe('false');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    });
    const action = Array.from(container!.querySelectorAll<HTMLButtonElement>('[role="option"]'))
      .find(button => button.textContent?.includes('Chuyển sang chữ có chân'));
    await act(async () => { action!.click(); });
    expect(selected()).toBe('Có chân');
    expect(preview()?.closest('.reading-serif')).not.toBeNull();
    expect(localStorage.getItem('ash-reading-serif')).toBe('true');
    await act(async () => { root!.render(<App key="reload" />); });
    await clickButton('header.top-nav [aria-label="Cài đặt"]');
    expect(selected()).toBe('Có chân');
    expect(preview()?.closest('[data-surface-mode="uniform"]')).not.toBeNull();
    await clickButton('.top-nav-display-btn');
    expect(container!.querySelector('#top-nav-display-popover [aria-label="Phông chữ đọc"] [aria-checked="true"]')?.textContent).toContain('Có chân');
  });

  it('Android giữ theme mới trong phiên và báo lỗi khi IPC ghi thất bại', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
    vi.stubGlobal('innerWidth', 390);
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockImplementation(async (name) => {
      if (name === 'ui_prefs_get') return { version: 1, exists: true, corrupt: false, colorScheme: 'dark' };
      if (name === 'ui_prefs_set') throw Error('write failed');
    });
    try {
      await act(async () => { root!.render(<App />); });
      await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
      await clickButton('[aria-label="Chọn giao diện"] button:last-child');
      expect(invoke).toHaveBeenCalledWith('ui_prefs_set', { patch: { colorScheme: 'light' } });
      expect(invoke).toHaveBeenCalledWith('set_system_bar_theme', { theme: 'light', surfaceTone: 'light' });
      expect(document.documentElement.dataset.surfaceTone).toBe('light');
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(localStorage.getItem('ash-color-scheme')).toBe('light');
      expect(container!.textContent).toContain('Không lưu được tùy chọn giao diện');
      expect(container!.textContent).not.toMatch(/đã lưu/i);
    } finally {
      vi.mocked(invoke).mockResolvedValue(undefined);
    }
  });

  it('lưu nền giấy độc lập với theme và chỉ cập nhật thanh hệ thống khi đổi theme', async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    localStorage.setItem('ash-color-scheme', 'dark');
    await act(async () => { root!.render(<App />); });
    const shell = container!.querySelector<HTMLElement>('.ash-shell')!;
    expect(shell.dataset.surfaceMode).toBe('hybrid');
    expect(invoke).toHaveBeenCalledWith('set_system_bar_theme', { theme: 'dark' });
    await clickButton('header.top-nav [aria-label="Cài đặt"]');
    expect(container!.querySelector('#settings-panel-general .settings-group')).not.toBeNull();
    expect(container!.querySelector('#settings-panel-general .ash-paper-surface')).toBeNull();
    await clickButton('[aria-label="Nền khi dùng giao diện tối"] button:last-child');
    expect(container!.querySelector('#surface-mode-hint')?.textContent).toContain('đã tắt');
    expect(container!.querySelector('[aria-label="Nền khi dùng giao diện tối"] [aria-checked="true"]')?.textContent).toBe('Thuần tối');
    expect(shell.dataset.surfaceMode).toBe('uniform');
    expect(document.documentElement.dataset.surfaceMode).toBe('uniform');
    expect(localStorage.getItem('ash-surface-mode')).toBe('uniform');
    expect(localStorage.getItem('ash-color-scheme')).toBe('dark');
    const themeCalls = () => vi.mocked(invoke).mock.calls.filter(([name]) => name === 'set_system_bar_theme');
    expect(invoke).toHaveBeenCalledWith('library_pdf_index_visibility', { visible: true });
    expect(themeCalls()).toHaveLength(1);

    await clickButton('[aria-label="Chọn giao diện"] button:last-child');
    expect(shell.dataset.theme).toBe('light');
    expect(localStorage.getItem('ash-color-scheme')).toBe('light');
    expect(invoke).toHaveBeenLastCalledWith('set_system_bar_theme', { theme: 'light' });
    expect(localStorage.getItem('ash-surface-mode')).toBe('uniform');
    expect(container!.querySelector('#surface-mode-hint')?.textContent).toContain('khi chuyển sang giao diện tối');
    await clickButton('[aria-label="Nền khi dùng giao diện tối"] button:first-child');
    expect(shell.dataset.theme).toBe('light');
    expect(themeCalls()).toHaveLength(2);
    await clickButton('[aria-label="Chọn giao diện"] button:first-child');
    expect(shell.dataset.theme).toBe('dark');
    expect(shell.dataset.surfaceMode).toBe('hybrid');
    expect(invoke).toHaveBeenLastCalledWith('set_system_bar_theme', { theme: 'dark' });
    await clickButton('[aria-label="Nền khi dùng giao diện tối"] button:last-child');
    await act(async () => { root!.render(<App key="reload" />); });
    expect(container!.querySelector('.ash-shell')?.getAttribute('data-surface-mode')).toBe('uniform');
    expect(vi.mocked(invoke).mock.calls.some(([name]) => name.startsWith('ui_prefs_'))).toBe(false);
  });

  it('dùng nền đồng nhất trên mobile khi lựa chọn lưu không hợp lệ và cho phép bật lại giấy ngà', async () => {
    vi.stubGlobal('innerWidth', 390);
    localStorage.setItem('ash-surface-mode', 'invalid');
    await act(async () => { root!.render(<App />); });
    expect(document.documentElement.dataset.surfaceMode).toBe('uniform');
    await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
    await clickButton('[aria-label="Nền khi dùng giao diện tối"] button:first-child');
    expect(document.documentElement.dataset.surfaceMode).toBe('hybrid');
    expect(localStorage.getItem('ash-surface-mode')).toBe('hybrid');
  });

  it('vẫn chuyển được sang Thuần tối khi localStorage bị chặn', async () => {
    const deny = () => { throw new DOMException('Bị chặn', 'SecurityError'); };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(deny);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(deny);
    await act(async () => { root!.render(<App />); });
    await clickButton('header.top-nav [aria-label="Cài đặt"]');
    await clickButton('[aria-label="Nền khi dùng giao diện tối"] button:last-child');
    expect(document.documentElement.dataset.surfaceMode).toBe('uniform');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('chặn Ctrl+K và Alt+5 khi đang gõ tiếng Việt hoặc nhập liệu', async () => {
    await act(async () => { root!.render(<App />); });
    const tryShortcuts = async (ime: KeyboardEventInit) => {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, ...ime }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '5', altKey: true, ...ime }));
      });
      expect(container!.querySelector('dialog[open]')).toBeNull();
      expect(container!.querySelector('[data-testid="dashboard-view"]')).not.toBeNull();
    };
    await tryShortcuts({ isComposing: true });
    await tryShortcuts({ keyCode: 229 });
    for (const tag of ['input', 'textarea', 'select', 'div']) {
      const input = document.createElement(tag);
      if (tag === 'div') input.setAttribute('contenteditable', 'true');
      container!.appendChild(input);
      input.focus();
      expect(document.activeElement).toBe(input);
      await tryShortcuts({});
      input.remove();
    }
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    });
    expect(container!.querySelector('dialog[open] #cmdSearchInput')).not.toBeNull();
  });

  it.each([
    ['ready', 'Drive cần đăng nhập'],
    ['pausedAfterRestore', 'Drive tạm dừng'],
    ['authRequired', 'Drive cần đăng nhập'],
    ['error', 'Lỗi đồng bộ Drive'],
  ] as const)('hiển thị đúng trạng thái %s khi chưa có phiên Drive', async (syncStatus, label) => {
    mockedApi.syncGetStatus.mockResolvedValue({ ...offlineStatus, oauthConfigured: true, syncStatus });
    await act(async () => { root!.render(<App />); });
    expect(container!.querySelector('.top-nav [role="status"]')?.textContent).toBe(label);
  });

  it('không hiện kết quả cũ khi rời tab Đồng bộ trước khi truy vấn đầu tiên kết thúc', async () => {
    let resolveFirst!: (status: SyncDeviceStatusDto) => void;
    mockedApi.syncGetStatus.mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }));
    await act(async () => { root!.render(<App />); });
    const pill = () => container!.querySelector('.sync-status-pill')?.textContent;
    expect(pill()).toBe('Đang kiểm tra Drive…');
    await clickButton('header.top-nav [aria-label="Cài đặt"]');
    await clickButton('#settings-tab-sync');
    expect(pill()).toBeUndefined();
    await clickButton('#settings-tab-general');
    expect(pill()).toBe('Chưa bật Drive');
    await act(async () => { resolveFirst({ ...offlineStatus, syncStatus: 'error' }); });
    expect(pill()).toBe('Chưa bật Drive');
  });

  it('không báo Drive sẵn sàng khi thiết bị thiếu cấu hình OAuth', async () => {
    mockedApi.syncGetStatus.mockResolvedValue({ ...offlineStatus, syncStatus: 'ready', hasSealedToken: true });
    await act(async () => { root!.render(<App />); });
    expect(container!.querySelector('.top-nav [role="status"]')?.textContent).toBe('Chưa bật Drive');
  });

  it('không suy đoán trạng thái khi không đọc được thông tin Drive', async () => {
    mockedApi.syncGetStatus.mockRejectedValueOnce(new Error('Không đọc được trạng thái'));
    await act(async () => { root!.render(<App />); });
    expect(container!.querySelector('.top-nav [role="status"]')?.textContent).toBe('Chưa rõ trạng thái Drive');
  });

  it('hiển thị trạng thái Drive khi trở về từ bảng đồng bộ', async () => {
    await act(async () => { root!.render(<App />); });
    const header = container!.querySelector('.top-nav')!;
    expect(header.textContent).toContain('Chưa bật Drive');
    await clickButton('header.top-nav [aria-label="Cài đặt"]');
    await clickButton('#settings-tab-sync');
    expect(header.querySelector('.sync-status-pill')).toBeNull();
    mockedApi.syncGetStatus.mockResolvedValue({
      ...offlineStatus,
      syncStatus: 'ready',
      oauthConfigured: true,
      hasSealedToken: true,
    });
    await clickButton('#settings-tab-general');
    expect(header.textContent).toContain('Google Drive');
    expect(header.textContent).not.toContain('Chưa bật Drive');
  });

  it('defaults_to_dashboard_wires_split_and_exam_chrome_and_jumps_from_flashcards', async () => {
    await act(async () => {
      root!.render(<App />);
    });

    expect(container!.querySelector('[data-testid="dashboard-view"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="mock-workbench"]')).toBeNull();

    // Launch Due MCQ from Dashboard Hero CTA -> opens Workbench with autoStart dueSrs preset
    const mcqDueBtn = container!.querySelector(
      '[data-testid="dash-cta-mcq-due"]',
    ) as HTMLButtonElement;
    expect(mcqDueBtn).not.toBeNull();
    await act(async () => {
      mcqDueBtn.click();
    });
    const workbenchAfterDue = container!.querySelector('[data-testid="mock-workbench"]');
    expect(workbenchAfterDue).not.toBeNull();
    expect(workbenchAfterDue?.getAttribute('data-preset-auto')).toBe('true');
    expect(workbenchAfterDue?.getAttribute('data-preset-pool')).toBe('dueSrs');
    expect(workbenchAfterDue?.getAttribute('data-preset-limit')).toBe('12');
    expect(workbenchAfterDue?.getAttribute('data-preset-mode')).toBe('tutor');

    // Return to Dashboard and click Phiên nhanh 5 câu -> launches quickMode autoStart preset
    await clickButton('header.top-nav button[aria-label="Hôm nay"]');
    await clickButton('[data-testid="dash-quick-study-5"]');
    const workbenchAfterQuick = container!.querySelector('[data-testid="mock-workbench"]');
    expect(workbenchAfterQuick?.getAttribute('data-preset-auto')).toBe('true');
    expect(workbenchAfterQuick?.getAttribute('data-preset-quick')).toBe('true');
    expect(workbenchAfterQuick?.getAttribute('data-preset-pool')).toBe('dueSrs');
    expect(workbenchAfterQuick?.getAttribute('data-preset-limit')).toBe('5');
    expect(workbenchAfterQuick?.getAttribute('data-preset-mode')).toBe('tutor');

    // Strict Exam focus hides mobile chrome and locks non-active navigation (desktop + mobile)
    const examOnBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent === 'mock-exam-focus-on',
    ) as HTMLButtonElement;
    await act(async () => {
      examOnBtn.click();
    });
    const mobilePill = container!.querySelector('nav.floating-pill');
    expect(mobilePill?.classList.contains('is-hidden')).toBe(true);

    const desktopLibBtn = container!.querySelector(
      'header.top-nav button[aria-label="Thư viện"]',
    ) as HTMLButtonElement;
    const desktopCardsBtn = container!.querySelector(
      'header.top-nav button[aria-label="Thẻ ghi nhớ"]',
    ) as HTMLButtonElement;
    const desktopSettingsBtn = container!.querySelector(
      'header.top-nav button[aria-label="Cài đặt"]',
    ) as HTMLButtonElement;
    expect(desktopLibBtn.disabled).toBe(true);
    expect(desktopCardsBtn.disabled).toBe(true);
    expect(desktopSettingsBtn.disabled).toBe(true);

    const cardsPillBtn = Array.from(mobilePill!.querySelectorAll('button.pill-tab')).find(
      (b) => b.textContent?.includes('Thẻ'),
    ) as HTMLButtonElement;
    expect(cardsPillBtn.disabled).toBe(true);
    await act(async () => {
      cardsPillBtn.click();
    });
    expect(container!.querySelector('[data-testid="mock-flashcards"]')).toBeNull();

    const examOffForSwitchBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent === 'mock-exam-focus-off',
    ) as HTMLButtonElement;
    await act(async () => {
      examOffForSwitchBtn.click();
    });
    expect(cardsPillBtn.disabled).toBe(false);

    // Switch to Flashcards via mobile pill -> renders FlashcardsView
    await act(async () => {
      cardsPillBtn.click();
    });
    expect(mobilePill?.classList.contains('is-hidden')).toBe(false);
    expect(container!.querySelector('[data-testid="mock-flashcards"]')).not.toBeNull();

    // Jump from Flashcard source to Workbench question #77
    const jumpQuestionBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent === 'mock-jump-question',
    ) as HTMLButtonElement;
    await act(async () => {
      jumpQuestionBtn.click();
    });
    const workbenchEl = container!.querySelector('[data-testid="mock-workbench"]');
    expect(workbenchEl?.getAttribute('data-question-id')).toBe('77');

    // Switch back to Dashboard and navigate to Flashcards via Dashboard Cloze CTA
    const dashboardBtn = container!.querySelector(
      'header.top-nav button[aria-label="Hôm nay"]',
    ) as HTMLButtonElement;
    await act(async () => {
      dashboardBtn.click();
    });
    expect(container!.querySelector('[data-testid="dashboard-view"]')).not.toBeNull();

    const flashcardsCtaBtn = container!.querySelector(
      '[data-testid="dash-cta-flashcards-due"]',
    ) as HTMLButtonElement;
    await act(async () => {
      flashcardsCtaBtn.click();
    });
    expect(container!.querySelector('[data-testid="mock-flashcards"]')).not.toBeNull();
  });

  it('clears_stale_jump_targets_across_navigation_and_direct_section_clicks', async () => {
    vi.useFakeTimers();
    await act(async () => {
      root!.render(<App />);
    });

    const openPaletteAndSearch = async (q: string) => {
      const openBtn = container!.querySelector(
        'button[aria-label="Mở bảng lệnh nhanh · Ctrl+K"]',
      ) as HTMLButtonElement;
      await act(async () => {
        openBtn.click();
      });
      const input = container!.querySelector('#cmdSearchInput') as HTMLInputElement;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, q);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(150);
      });
    };

    // 1. Open question #42 from CommandPalette -> navigate away -> back to Bàn học clears stale question
    await openPaletteAndSearch('khi quan');
    const qOption = Array.from(container!.querySelectorAll('button[role="option"]')).find((b) =>
      b.textContent?.includes('Đặt nội khí quản khó'),
    ) as HTMLButtonElement;
    await act(async () => {
      qOption.click();
    });
    expect(
      container!.querySelector('[data-testid="mock-workbench"]')?.getAttribute('data-question-id'),
    ).toBe('42');

    const libraryNavBtn = container!.querySelector(
      'header.top-nav button[aria-label="Thư viện"]',
    ) as HTMLButtonElement;
    await act(async () => {
      libraryNavBtn.click();
    });
    expect(container!.querySelector('[data-testid="mock-library"]')).not.toBeNull();

    const workbenchNavBtn = container!.querySelector(
      'header.top-nav button[aria-label^="Bàn học"]',
    ) as HTMLButtonElement;
    await act(async () => {
      workbenchNavBtn.click();
    });
    expect(
      container!.querySelector('[data-testid="mock-workbench"]')?.getAttribute('data-question-id'),
    ).toBe('');

    // 2. Open flashcard fc-99 from CommandPalette -> navigate away -> back to Thẻ Cloze clears stale flashcard
    await openPaletteAndSearch('khi quan');
    const fcOption = Array.from(container!.querySelectorAll('button[role="option"]')).find((b) =>
      b.textContent?.includes('Thẻ Propofol liều dẫn mê'),
    ) as HTMLButtonElement;
    await act(async () => {
      fcOption.click();
    });
    expect(
      container!.querySelector('[data-testid="mock-flashcards"]')?.getAttribute('data-card-id'),
    ).toBe('fc-99');

    await act(async () => {
      libraryNavBtn.click();
    });
    const flashcardsNavBtn = container!.querySelector(
      'header.top-nav button[aria-label^="Thẻ ghi nhớ"]',
    ) as HTMLButtonElement;
    await act(async () => {
      flashcardsNavBtn.click();
    });
    expect(
      container!.querySelector('[data-testid="mock-flashcards"]')?.getAttribute('data-card-id'),
    ).toBe('');

    // 3. Clicking Thẻ Cloze directly while on fc-99 clears stale card id
    await openPaletteAndSearch('khi quan');
    const fcOptionAgain = Array.from(container!.querySelectorAll('button[role="option"]')).find(
      (b) => b.textContent?.includes('Thẻ Propofol liều dẫn mê'),
    ) as HTMLButtonElement;
    await act(async () => {
      fcOptionAgain.click();
    });
    expect(
      container!.querySelector('[data-testid="mock-flashcards"]')?.getAttribute('data-card-id'),
    ).toBe('fc-99');
    await act(async () => {
      flashcardsNavBtn.click();
    });
    expect(
      container!.querySelector('[data-testid="mock-flashcards"]')?.getAttribute('data-card-id'),
    ).toBe('');

    // 4. Clicking Bàn học directly while on #42 clears stale question id
    await openPaletteAndSearch('khi quan');
    const qOptionAgain = Array.from(container!.querySelectorAll('button[role="option"]')).find((b) =>
      b.textContent?.includes('Đặt nội khí quản khó'),
    ) as HTMLButtonElement;
    await act(async () => {
      qOptionAgain.click();
    });
    expect(
      container!.querySelector('[data-testid="mock-workbench"]')?.getAttribute('data-question-id'),
    ).toBe('42');
    await act(async () => {
      workbenchNavBtn.click();
    });
    expect(
      container!.querySelector('[data-testid="mock-workbench"]')?.getAttribute('data-question-id'),
    ).toBe('');
  });

  it('preserves_strict_exam_chrome_lock_when_command_palette_triggers_onOpenQuestion', async () => {
    vi.useFakeTimers();
    await act(async () => {
      root!.render(<App />);
    });

    const workbenchNavBtn = container!.querySelector(
      'header.top-nav button[aria-label^="Bàn học"]',
    ) as HTMLButtonElement;
    await act(async () => {
      workbenchNavBtn.click();
    });

    const openBtn = container!.querySelector(
      'button[aria-label="Mở bảng lệnh nhanh · Ctrl+K"]',
    ) as HTMLButtonElement;
    const mobilePaletteBtn = container!.querySelector(
      'header.mobile-topbar button[aria-label="Tìm nhanh"]',
    ) as HTMLButtonElement;
    const mobileSettingsBtn = container!.querySelector(
      'header.mobile-topbar button[aria-label="Cài đặt"]',
    ) as HTMLButtonElement;

    // Open CommandPalette before Strict Exam starts, then verify turning on Exam closes and locks it
    await act(async () => {
      openBtn.click();
    });
    expect(container!.querySelector('#cmdSearchInput')).not.toBeNull();

    const examOnBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent === 'mock-exam-focus-on',
    ) as HTMLButtonElement;
    await act(async () => {
      examOnBtn.click();
    });

    const mobilePill = container!.querySelector('nav.floating-pill');
    const mobileTopbar = container!.querySelector('header.mobile-topbar');
    expect(mobilePill?.classList.contains('is-hidden')).toBe(true);
    expect(mobileTopbar?.classList.contains('is-hidden')).toBe(true);
    expect(container!.querySelector('dialog[open]')).toBeNull();

    // All CommandPalette triggers, desktop/mobile nav away from Workbench, and Ctrl+K hotkey must be locked during Strict Exam
    const desktopLibBtn = container!.querySelector(
      'header.top-nav button[aria-label="Thư viện"]',
    ) as HTMLButtonElement;
    const desktopSettingsBtn = container!.querySelector(
      'header.top-nav button[aria-label="Cài đặt"]',
    ) as HTMLButtonElement;
    expect(openBtn.disabled).toBe(true);
    expect(container!.querySelector('aside.sidebar')).toBeNull();
    expect(mobilePaletteBtn.disabled).toBe(true);
    expect(mobileSettingsBtn.disabled).toBe(true);
    expect(desktopLibBtn.disabled).toBe(true);
    expect(desktopSettingsBtn.disabled).toBe(true);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
      openBtn.click();
    });
    expect(container!.querySelector('dialog[open]')).toBeNull();
    expect(
      container!.querySelector('[data-testid="mock-workbench"]')?.getAttribute('data-question-id'),
    ).toBe('');

    // Turning off Exam restores triggers without any queued post-exam question redirect
    const examOffBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent === 'mock-exam-focus-off',
    ) as HTMLButtonElement;
    await act(async () => {
      examOffBtn.click();
    });
    expect(openBtn.disabled).toBe(false);
    expect(mobileSettingsBtn.disabled).toBe(false);
    expect(desktopLibBtn.disabled).toBe(false);
    expect(desktopSettingsBtn.disabled).toBe(false);
    expect(mobilePill?.classList.contains('is-hidden')).toBe(false);
    expect(
      container!.querySelector('[data-testid="mock-workbench"]')?.getAttribute('data-question-id'),
    ).toBe('');
  });

  it('không mở bảng lệnh khi kiểm tra phiên thi lỗi và cho thử lại', async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    mockedApi.studyListSessions.mockRejectedValueOnce('không đọc được');
    await act(async () => root!.render(<App />));
    expect(container!.querySelector('[role="alert"]')).not.toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })); });
    expect(container!.querySelector('dialog[open]')).toBeNull();
    await act(async () => container!.querySelector<HTMLButtonElement>('main button')!.click());
    expect(container!.querySelector('[data-testid="dashboard-view"]')).not.toBeNull();
  });

  it('giữ khóa khi không đọc được phiên luyện dù danh sách trống, kể cả sau Thử lại', async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    mockedApi.practiceGetSession.mockRejectedValue('không đọc được dữ liệu');
    await act(async () => root!.render(<App />));
    expect(container!.querySelector('[role="alert"]')).not.toBeNull();
    await act(async () => container!.querySelector<HTMLButtonElement>('main button')!.click());
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', altKey: true })); });
    expect(container!.querySelector('[role="alert"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="dashboard-view"]')).toBeNull();
  });

  it('mở lại phiên thi khi WebView tải lại và giữ khóa điều hướng', async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    mockedApi.studyListSessions.mockResolvedValueOnce([
      { id: 'exam-restore', mode: 'exam', status: 'inProgress' } as Awaited<ReturnType<typeof ashApi.studyListSessions>>[number],
    ]);
    await act(async () => root!.render(<App />));
    expect(container!.querySelector('[data-testid="mock-workbench"]')).not.toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: '6', altKey: true })); });
    expect(container!.querySelector('[data-testid="mock-workbench"]')).not.toBeNull();
  });

  it('mounts_ash_view_stage_and_supports_Alt_1_to_6_with_strict_exam_and_dialog_guards', async () => {
    await act(async () => {
      root!.render(<App />);
    });

    expect(container!.querySelector('.ash-view-stage')).not.toBeNull();
    expect(container!.querySelector('[data-testid="dashboard-view"]')).not.toBeNull();

    const items = [...container!.querySelectorAll<HTMLButtonElement>('header.top-nav nav button, header.top-nav .top-nav-settings')];
    expect(items).toHaveLength(7);
    for (const i of [7, 6, 5, 4, 3, 2, 1]) {
      items[0].focus();
      expect(items[i - 1].title).toContain('Alt+' + i);
      expect(items[i - 1].getAttribute('aria-keyshortcuts')).toBe('Alt+' + i);
      await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: String(i), altKey: true })); });
      expect(items[i - 1].getAttribute('aria-current')).toBe('page');
      expect(document.activeElement).toBe(container!.querySelector('main'));
    }

    // Alt+3 switches to Library
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', altKey: true, bubbles: true }));
    });
    expect(container!.querySelector('[data-testid="mock-library"]')).not.toBeNull();

    // Alt+2 switches to Workbench
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2', altKey: true, bubbles: true }));
    });
    expect(container!.querySelector('[data-testid="mock-workbench"]')).not.toBeNull();

    // Strict Exam lock blocks Alt+1 navigation away from Workbench
    const examOnBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent === 'mock-exam-focus-on',
    ) as HTMLButtonElement;
    await act(async () => {
      examOnBtn.click();
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1', altKey: true, bubbles: true }));
    });
    expect(container!.querySelector('[data-testid="mock-workbench"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="dashboard-view"]')).toBeNull();

    // Turning off Exam allows Alt+4 to switch to Flashcards
    const examOffBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent === 'mock-exam-focus-off',
    ) as HTMLButtonElement;
    await act(async () => {
      examOffBtn.click();
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '4', altKey: true, bubbles: true }));
    });
    expect(container!.querySelector('[data-testid="mock-flashcards"]')).not.toBeNull();

    // Open <dialog open> blocks Alt+5
    const dlg = document.createElement('dialog');
    dlg.setAttribute('open', '');
    document.body.appendChild(dlg);
    try {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '5', altKey: true, bubbles: true }));
      });
      expect(container!.querySelector('[data-testid="mock-flashcards"]')).not.toBeNull();
      expect(container!.querySelector('[data-testid="mock-settings"]')).toBeNull();
    } finally {
      dlg.remove();
    }
  });
});


it('opens Học liệu from the dashboard and reopens it via Ctrl+K after a manual tab change', async () => {
  vi.useFakeTimers();
  const snapshot = makeAppSmokeSnapshot();
  snapshot.queue.qbankTotalCount = 0;
  snapshot.queue.qbankDueCount = 0;
  snapshot.queue.flashcardTotalCount = 0;
  snapshot.queue.flashcardDueCount = 0;
  snapshot.queue.totalDueCount = 0;
  snapshot.mastery.totalActive = 0;
  mockedApi.srsGetQueueCounts.mockResolvedValue(snapshot.queue);
  mockedApi.libraryListBooks.mockResolvedValue([]);
  mockedApi.qbankSearchFts.mockResolvedValue([]);
  mockedApi.dashboardGetSnapshot.mockResolvedValue(snapshot);
  await act(async () => { root!.render(<App />); });
  const addQuestions = container!.querySelector('[data-testid="dash-cta-mcq-due"]') as HTMLButtonElement;
  expect(addQuestions.textContent).toContain('Thêm bộ câu hỏi');
  await act(async () => { addQuestions.click(); });
  expect(container!.querySelector('#settings-tab-content')?.getAttribute('aria-selected')).toBe('true');
  const panel = container!.querySelector('#settings-panel-content');
  expect(panel?.querySelector('section')?.getAttribute('aria-label')).toBe('Nhập bộ đề GMHS');

  for (const tab of ['general', 'sync']) {
    await act(async () => {
      container!.querySelector<HTMLButtonElement>(`#settings-tab-${tab}`)!.click();
    });
    expect(container!.querySelector('#settings-panel-content')).toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    });
    await act(async () => {
      const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'xyzxyz');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { vi.advanceTimersByTime(150); });
    const add = container!.querySelector<HTMLButtonElement>('dialog .ash-btn[data-variant="primary"]')!;
    expect(add.textContent).toContain('Thêm bộ câu hỏi');
    await act(async () => { add.click(); });
    expect(container!.querySelector('#settings-tab-content')?.getAttribute('aria-selected')).toBe('true');
  }
});

it.each(['khi chọn', 'sau khi chọn'])('#211: đổi kho %s ZIP QBank buộc chọn lại', async when => {
  mockedApi.qbankPickGmhsZipWindows.mockImplementationOnce(async () => {
    if (when === 'khi chọn') invalidateStoreGeneration();
    return 'test.zip';
  });
  await act(async () => root!.render(<SettingsView initialTab="content" />));
  const click = (label: string) => act(async () => Array.from(container!.querySelectorAll('button'))
    .find(button => button.textContent === label)!.click());
  await click('Chọn tệp .zip');
  if (when === 'sau khi chọn') await act(async () => { invalidateStoreGeneration(); });
  await click('Nhập gói');
  expect(mockedApi.qbankImportGmhsZip).not.toHaveBeenCalled();
  expect(container!.textContent).toContain('Kho dữ liệu đã thay đổi');
});

it('keeps a picked Windows ZIP until explicit import, including on cancel or dialog error', async () => {
  const path = 'D:\\Học liệu\\GMHS.zip';
  mockedApi.qbankPickGmhsZipWindows.mockResolvedValueOnce(path).mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('Không mở được hộp thoại'));
  mockedApi.qbankImportGmhsZip.mockResolvedValue({
    runId: 'run1', releaseId: 1, catalogId: 'GMHS', catalogVersion: 1, replay: false,
    newCount: 12, changedCount: 0, unchangedCount: 0, svgAssetCount: 0, srsCardsReset: 0,
  });
  await act(async () => { root!.render(<SettingsView initialTab="content" />); });
  const button = (label: string) => Array.from(container!.querySelectorAll('button'))
    .find((b) => b.textContent === label)!;
  const input = container!.querySelector<HTMLInputElement>('#settings-gmhs-zip-input')!;
  expect(button('Nhập gói').disabled).toBe(true);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '   ');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(button('Nhập gói').disabled).toBe(true);
  for (let i = 0; i < 3; i++) {
    await act(async () => { button('Chọn tệp .zip').click(); });
    expect(input.value).toBe(path);
    if (i < 2) expect(container!.querySelector('[role="alert"]')).toBeNull();
  }
  expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Không mở được hộp thoại');
  expect(mockedApi.qbankImportGmhsZip).not.toHaveBeenCalled();
  await act(async () => { button('Nhập gói').click(); });
  expect(mockedApi.qbankImportGmhsZip).toHaveBeenCalledWith(path);
  expect(container!.textContent).toContain('GMHS v1 · +12 mới');
  expect(container!.querySelector('[role="alert"]')).toBeNull();
});

it('keeps the SAF picker and hides Windows path controls on Android', async () => {
  mockedApi.spikeGetRuntimeInfo.mockResolvedValue({
    platform: 'android', dataRoot: '/files/ash_data', booksDir: '/files/ash_data/library/books',
    maxCacheBytes: 1024, maxOpenDocs: 2,
  });
  await act(async () => { root!.render(<SettingsView initialTab="content" />); });
  expect(container!.textContent).toContain('Chọn bộ câu hỏi (.zip)');
  expect(container!.textContent).not.toContain('Chọn tệp .zip');
  expect(container!.querySelector('#settings-gmhs-zip-input')).toBeNull();
});

it('phân biệt hủy SAF và lỗi đọc bộ câu hỏi trên Android', async () => {
  mockedApi.spikeGetRuntimeInfo.mockResolvedValue({
    platform: 'android', dataRoot: '/files/ash_data', booksDir: '/files/ash_data/library/books',
    maxCacheBytes: 1024, maxOpenDocs: 2,
  });
  mockedApi.qbankPickAndImportGmhsZipAndroid
    .mockRejectedValueOnce('plugin invoke failed: Người dùng đã hủy chọn tệp ZIP')
    .mockRejectedValueOnce('plugin invoke failed: Không đọc được tệp');
  await act(async () => { root!.render(<SettingsView initialTab="content" />); });
  const picker = container!.querySelector<HTMLButtonElement>('#settings-gmhs-saf')!;
  await act(async () => picker.click());
  expect(container!.querySelector('[role="alert"]')).toBeNull();
  expect(container!.querySelector('#settings-import-status')?.textContent).toBe('Đã hủy chọn tệp.');
  await act(async () => picker.click());
  expect(container!.querySelector('[role="alert"]')?.textContent).toMatch(/^Không đọc được tệp.*Hãy .*Tải xuống/);
});

function mockSettingsPreflight({ empty = false } = {}) {
  mockedApi.backupPreflightZipDialog.mockResolvedValueOnce({
    token: 'tok-settings-reg-1',
    sourceKind: 'externalZip',
    sourceFileName: null,
    displayName: 'backup.zip',
    archiveSha256: 'a'.repeat(64),
    archiveBytes: 1024,
    schemaVersion: 1,
    createdAtUtc: '2026-12-10T01:00:00Z',
    includesPdfs: false,
    fileCount: 1,
    pdfFileCount: 0,
    mediaFileCount: 0,
    totalExpandedBytes: 2048,
    backupCounts: { questionCount: 0, flashcardCount: 0, srsReviewCount: 0, bookCount: 0, hasInProgressExam: false },
    liveStoreUnavailable: false,
    liveCounts: { questionCount: empty ? 0 : 4, flashcardCount: 0, srsReviewCount: 0, bookCount: 0, hasInProgressExam: false },
    isLiveStoreEmpty: empty,
    requiresOverwriteAck: !empty,
    preRestoreWillIncludePdfs: false,
    rescueCopyRequired: false,
    livePendingSyncOutboxCount: 0,
    livePendingResourceOutboxCount: 0,
    liveOpenTutorOrPracticeCount: 0,
    liveResourceDraftCount: 0,
    pdfsRemovedOnRestoreCount: 0,
    pdfsOverwrittenOnRestoreCount: 0,
    backupBooksMissingPdfOnDeviceCount: 0,
    backupBooksMismatchedPdfOnDeviceCount: 0,
    requiredDiskBytes: 256_000_000,
    availableDiskBytes: 2_000_000_000,
    insufficientDiskSpace: false,
    ttlSeconds: 600,
  });
}

function mockSettingsRestore() {
  mockSettingsPreflight();
  mockedApi.backupConfirmRestore.mockResolvedValueOnce({
    restoredFiles: 1,
    schemaVersion: 1,
    restoredPdfs: 0,
    syncPaused: false,
    preRestoreBackupFile: 'ash_backup_pre_restore_1.zip',
    activeExamSessionId: null,
    recoveredFromLockedStore: false,
    cleanupWarning: null,
  });
}

describe('RestorePreflightDialog từ Cài đặt trên thanh tiêu đề', () => {
  it.each([
    { platform: 'Win32', width: 1280 },
    { platform: 'Linux x86_64', width: 640 },
  ])('Tab đến vùng cuộn khi kho trống trên $platform ở chiều rộng $width', async ({ platform, width }) => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
    vi.stubGlobal('innerWidth', width);
    mockSettingsPreflight({ empty: true });
    await act(async () => root!.render(<SettingsView initialTab="sync" />));
    await clickButton('[aria-controls="settings-sync-backup"]');
    await clickButton('[data-testid="backup-restore-dialog-btn"]');

    const dialog = container!.querySelector<HTMLDialogElement>('dialog.restore-preflight[open]')!;
    const body = dialog.querySelector<HTMLElement>('[data-testid="restore-preflight-body"]')!;
    expect(body.querySelector('input, button')).toBeNull();
    expect(body.getAttribute('tabindex')).toBe('0');
    expect(body.matches('[role], [aria-label], [aria-labelledby]')).toBe(false);
    expect(document.activeElement).toBe(dialog.querySelector('[data-testid="restore-preflight-cancel-btn"]'));

    // Tab từ nút cuối khép vòng về vùng cuộn ngay cả khi không có checkbox ghi đè.
    const confirm = dialog.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!;
    confirm.focus();
    confirm.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(body);
  });

  it('Back hủy đúng lớp, trả focus về nút khôi phục và không báo thành công', async () => {
    vi.stubGlobal('innerWidth', 360);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    mockSettingsPreflight();
    await act(async () => root!.render(<App />));
    const trigger = container!.querySelector<HTMLButtonElement>('.mobile-topbar [aria-label="Cài đặt"]')!;
    trigger.focus();
    await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
    await clickButton('#settings-tab-sync');
    await clickButton('[aria-controls="settings-sync-backup"]');
    const restore = container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!;
    restore.focus();
    await act(async () => restore.click());
    expect(container!.querySelectorAll('dialog[open]')).toHaveLength(2);
    await act(async () => { expect(window.__ashHandleBack!()).toBe(true); });
    expect(container!.querySelector('dialog.restore-preflight')).toBeNull();
    expect(container!.querySelector('dialog.settings-overlay[open]')).not.toBeNull();
    expect(document.activeElement).toBe(restore);
    await act(async () => { expect(window.__ashHandleBack!()).toBe(true); });
    expect(document.activeElement).toBe(trigger);
    expect(mockedApi.backupConfirmRestore).not.toHaveBeenCalled();
    expect(container!.textContent).not.toContain('Đã khôi phục dữ liệu từ bản sao lưu.');
  });

  it.each([
    { width: 393, height: 873, dpr: 2.75, bottom: 84, inset: 31 },
    { width: 360, height: 640, dpr: 3, bottom: 144, inset: 48 },
  ])('giữ hai nút ngoài vùng cuộn ở $width×$height và báo thành công sau khi đóng dialog', async ({
    width, height, dpr, bottom, inset,
  }) => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', height);
    vi.stubGlobal('devicePixelRatio', dpr);
    vi.stubGlobal('__ashIme', { open: false, inset: 0, height: Math.round(height * dpr), top: 24 * dpr, bottom });
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    vi.mocked(isTauri).mockReturnValue(true);
    localStorage.setItem('ash-color-scheme', 'light');
    mockSettingsRestore();
    await act(async () => root!.render(<App />));
    await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
    await clickButton('#settings-tab-sync');
    await clickButton('[aria-controls="settings-sync-backup"]');
    await clickButton('[data-testid="backup-restore-dialog-btn"]');
    const dialog = container!.querySelector<HTMLDialogElement>('dialog.restore-preflight[open]')!;
    expect(dialog.classList.contains('overlay-fullscreen')).toBe(true);
    expect(document.documentElement.dataset.surfaceTone).toBe('dark');
    expect(dialog.querySelector('table')).toBeNull();
    expect(dialog.querySelectorAll('dl dt')).toHaveLength(5);
    expect(dialog.querySelectorAll('dl dd')).toHaveLength(10);
    expect(dialog.querySelector('dl dd')?.textContent).toContain('Kho trên máy hiện tại: 4');
    expect(dialog.querySelector('dl dd + dd')?.textContent).toContain('Trong bản sao lưu: 0');
    const viewport = document.documentElement.style;
    expect(viewport.getPropertyValue('--visible-height')).toBe(`${height}px`);
    expect(viewport.getPropertyValue('--android-inset-bottom')).toBe(`${inset}px`);
    const body = dialog.querySelector<HTMLElement>(':scope > [data-testid="restore-preflight-body"]')!;
    // Hồi quy Android WebView: vùng cuộn có tên + focus được che toàn bộ nội dung khỏi cây accessibility.
    for (const attr of ['role', 'aria-labelledby', 'aria-label', 'tabindex']) expect(body.hasAttribute(attr)).toBe(false);
    const footer = dialog.querySelector<HTMLElement>(':scope > footer')!;
    expect(body.matches('.min-h-0.overflow-auto')).toBe(true);
    expect(body.querySelector('dl')).not.toBeNull();
    expect(body.querySelector('[data-testid="restore-overwrite-ack-checkbox"]')).not.toBeNull();
    expect(footer.matches('.shrink-0.flex-wrap.overflow-y-auto')).toBe(true);
    expect(footer.classList.contains('max-h-[calc(var(--dialog-limit)/2)]')).toBe(true);
    const cancel = footer.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-cancel-btn"]')!;
    const confirm = footer.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!;
    expect(document.activeElement).toBe(cancel);
    expect(confirm.disabled).toBe(true);
    // jsdom chỉ kiểm tra cấu trúc và inset. Đo cả khi tăng cỡ chữ nếu trình duyệt dựng layout.
    if (dialog.clientWidth > 0) {
      const initialSize = viewport.fontSize;
      try {
        for (const size of ['100%', '130%', '200%']) {
          viewport.fontSize = size;
          for (const area of [dialog, body, footer]) {
            expect(area.scrollWidth).toBeLessThanOrEqual(area.clientWidth);
          }
          const bounds = footer.getBoundingClientRect();
          expect(body.getBoundingClientRect().bottom).toBeLessThanOrEqual(bounds.top);
          expect(body.clientHeight).toBeGreaterThanOrEqual(footer.clientHeight);
          expect(bounds.bottom).toBeLessThanOrEqual(height - inset - 8);
          for (const button of [cancel, confirm]) {
            const rect = button.getBoundingClientRect();
            expect(rect.top).toBeGreaterThanOrEqual(bounds.top);
            expect(rect.bottom).toBeLessThanOrEqual(bounds.bottom);
            expect(rect.height).toBeGreaterThanOrEqual(48);
          }
          body.scrollTop = body.scrollHeight;
          expect(footer.getBoundingClientRect().bottom).toBe(bounds.bottom);
        }
      } finally {
        viewport.fontSize = initialSize;
      }
    }
    await act(async () => {
      vi.stubGlobal('innerWidth', 412);
      window.dispatchEvent(new Event('resize'));
    });
    expect(dialog.querySelector('table')).toBeNull();
    expect(dialog.querySelectorAll('dl dt')).toHaveLength(5);
    await act(async () => {
      vi.stubGlobal('innerWidth', 480);
      window.dispatchEvent(new Event('resize'));
    });
    expect(dialog.querySelectorAll('tbody tr')).toHaveLength(5);
    expect(dialog.querySelector('dl')).toBeNull();
    await clickButton('[data-testid="restore-overwrite-ack-checkbox"]');
    await clickButton('[data-testid="restore-preflight-confirm-btn"]');
    expect(mockedApi.backupConfirmRestore).toHaveBeenCalledWith('tok-settings-reg-1', true);
    expect(container!.querySelector('dialog.restore-preflight')).toBeNull();
    expect(container!.querySelector('dialog.settings-overlay[open]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="settings-view"]')).not.toBeNull();
    expect(container!.textContent).toContain('Đã khôi phục 1 tệp.');
    expect(mockedApi.backupCancelRestorePreflight).not.toHaveBeenCalled();

    await clickButton('dialog.settings-overlay [aria-label="Đóng Cài đặt"]');
    expect(container!.querySelector('dialog[open]')).toBeNull();
    expect(container!.textContent).toContain('Đã khôi phục dữ liệu từ bản sao lưu.');
  });

  it.each([
    { label: 'không lỗi dọn dẹp', cleanupWarning: null },
    { label: 'có cảnh báo dọn dẹp', cleanupWarning: 'Xóa tệp ZIP tạm sau khi khôi phục gặp lỗi: C:\\Users\\dr\\tmp\\bk.zip (os error 5)' },
  ])('khôi phục ở điện thoại 390px giữ hộp Cài đặt mở và hiện đủ kết quả ($label)', async ({ cleanupWarning }) => {
    vi.stubGlobal('innerWidth', 390);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    mockSettingsPreflight();
    mockedApi.backupConfirmRestore.mockResolvedValueOnce({
      restoredFiles: 7,
      schemaVersion: 1,
      restoredPdfs: 1,
      syncPaused: true,
      preRestoreBackupFile: 'ash_backup_pre_restore_390.zip',
      activeExamSessionId: null,
      recoveredFromLockedStore: false,
      cleanupWarning,
    });
    await act(async () => root!.render(<App />));
    await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
    const overlayBefore = container!.querySelector<HTMLDialogElement>('dialog.settings-overlay[open]')!;
    expect(overlayBefore).not.toBeNull();
    await clickButton('#settings-tab-sync');
    await clickButton('[aria-controls="settings-sync-backup"]');
    const panelBefore = container!.querySelector('#settings-sync-backup')!;
    expect(panelBefore).not.toBeNull();
    await clickButton('[data-testid="backup-restore-dialog-btn"]');
    await clickButton('[data-testid="restore-overwrite-ack-checkbox"]');
    await clickButton('[data-testid="restore-preflight-confirm-btn"]');

    expect(mockedApi.backupConfirmRestore).toHaveBeenCalledWith('tok-settings-reg-1', true);
    expect(container!.querySelector('dialog.restore-preflight')).toBeNull();
    expect(container!.querySelector('dialog.settings-overlay[open]')).toBe(overlayBefore);
    // Không tháo và dựng lại SyncAndBackupPanel.
    expect(container!.querySelector('#settings-sync-backup')).toBe(panelBefore);
    expect(container!.textContent).toContain('Đã khôi phục 7 tệp.');
    if (cleanupWarning) {
      const cleanupText = container!.querySelector('[data-testid="restore-cleanup-warning"]')?.textContent ?? '';
      expect(cleanupText).toContain('Khôi phục đã hoàn tất nhưng chưa dọn được một số tệp tạm trên thiết bị.');
      expect(cleanupText).not.toMatch(/C:\\|bk\.zip|os error/i);
    }

    await clickButton('dialog.settings-overlay [aria-label="Đóng Cài đặt"]');
    expect(container!.querySelector('dialog[open]')).toBeNull();
    expect(container!.textContent).toContain('Đã khôi phục dữ liệu từ bản sao lưu.');
  });

  it('khôi phục trên mobile 390px dựng lại toàn bộ 5 màn nền dưới <main>, bỏ nháp/phiên cũ mà vẫn giữ dialog Cài đặt', async () => {
    vi.stubGlobal('innerWidth', 390);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    const emptySnap = {
      ...makeAppSmokeSnapshot(),
      queue: { ...makeAppSmokeSnapshot().queue, qbankDueCount: 0, flashcardDueCount: 0, totalDueCount: 0 },
    };
    const restoredSnap = makeAppSmokeSnapshot(); // totalDueCount: 17

    const openMobileSettingsAndRestore = async () => {
      mockSettingsPreflight();
      mockedApi.backupConfirmRestore.mockResolvedValueOnce({
        restoredFiles: 7,
        schemaVersion: 1,
        restoredPdfs: 1,
        syncPaused: true,
        preRestoreBackupFile: 'ash_backup_pre_restore_remount.zip',
        activeExamSessionId: null,
        recoveredFromLockedStore: false,
        cleanupWarning: null,
      });
      await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
      const overlayBefore = container!.querySelector<HTMLDialogElement>('dialog.settings-overlay[open]')!;
      await clickButton('#settings-tab-sync');
      await clickButton('[aria-controls="settings-sync-backup"]');
      const panelBefore = container!.querySelector('#settings-sync-backup')!;
      await clickButton('[data-testid="backup-restore-dialog-btn"]');
      await clickButton('[data-testid="restore-overwrite-ack-checkbox"]');
      await clickButton('[data-testid="restore-preflight-confirm-btn"]');
      expect(container!.querySelector('dialog.settings-overlay[open]')).toBe(overlayBefore);
      expect(container!.querySelector('#settings-sync-backup')).toBe(panelBefore);
      expect(container!.textContent).toContain('Đã khôi phục 7 tệp.');
      await clickButton('dialog.settings-overlay [aria-label="Đóng Cài đặt"]');
    };

    // 1. Hôm nay (DashboardView thật): gọi lại dashboardGetSnapshot (1 -> 2) và hiện dữ liệu kho mới sau khi đóng Cài đặt.
    mockedApi.dashboardGetSnapshot.mockResolvedValueOnce(emptySnap).mockResolvedValueOnce(restoredSnap);
    await act(async () => root!.render(<App />));
    expect(mockedApi.dashboardGetSnapshot).toHaveBeenCalledTimes(1);
    expect(container!.textContent).toContain('Chưa có mục đến hạn');
    const dashBefore = container!.querySelector('[data-testid="dashboard-view"]')!;
    await openMobileSettingsAndRestore();
    expect(mockedApi.dashboardGetSnapshot).toHaveBeenCalledTimes(2);
    expect(container!.querySelector('[data-testid="dashboard-view"]')).not.toBe(dashBefore);
    expect(container!.textContent).toContain('17 mục cần ôn');

    // 2. Bàn học (Workbench): remount sạch + xóa sạch hàng đợi nháp sessionDrafts của kho cũ.
    await clickButton('nav.floating-pill button[aria-label*="Bàn học"]');
    const wbBefore = container!.querySelector('[data-testid="mock-workbench"]')!;
    await writeDraft('old-store-session', 'opt', () => Promise.reject(new Error('old store failed'))).catch(() => {});
    await openMobileSettingsAndRestore();
    expect(container!.querySelector('[data-testid="mock-workbench"]')).not.toBe(wbBefore);
    await expect(flushDrafts('old-store-session')).resolves.toBeUndefined();

    // 3. Thẻ ghi nhớ (Flashcards): remount sạch sau khôi phục.
    await clickButton('nav.floating-pill button[aria-label^="Thẻ"]');
    const fcBefore = container!.querySelector('[data-testid="mock-flashcards"]')!;
    await openMobileSettingsAndRestore();
    expect(container!.querySelector('[data-testid="mock-flashcards"]')).not.toBe(fcBefore);

    // 4. OSCE & Sổ tay (Resources thật): remount sạch và xóa ô lọc/nháp cũ.
    await clickButton('nav.floating-pill button[aria-label^="OSCE"]');
    const resSearchBefore = container!.querySelector<HTMLInputElement>('main input[type="search"], main input')!;
    expect(resSearchBefore).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(resSearchBefore, 'nhap-kho-cu');
      resSearchBefore.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(resSearchBefore.value).toBe('nhap-kho-cu');
    await openMobileSettingsAndRestore();
    const resSearchAfter = container!.querySelector<HTMLInputElement>('main input[type="search"], main input')!;
    expect(resSearchAfter).not.toBe(resSearchBefore);
    expect(resSearchAfter.value).toBe('');

    // 5. Thư viện PDF (Library): remount sạch sau khôi phục.
    await clickButton('nav.floating-pill button[aria-label^="Thư viện"]');
    const libBefore = container!.querySelector('[data-testid="mock-library"]')!;
    await openMobileSettingsAndRestore();
    expect(container!.querySelector('[data-testid="mock-library"]')).not.toBe(libBefore);
  });

  it('khôi phục bị hủy hoặc lỗi trên mobile 390px KHÔNG dựng lại màn nền và KHÔNG làm mất nháp', async () => {
    vi.stubGlobal('innerWidth', 390);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    await act(async () => root!.render(<App />));
    const dashCallsBefore = mockedApi.dashboardGetSnapshot.mock.calls.length;

    await clickButton('nav.floating-pill button[aria-label^="OSCE"]');
    const resSearch = container!.querySelector<HTMLInputElement>('main input[type="search"], main input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(resSearch, 'giu-nhap-osce');
      resSearch.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await writeDraft('keep-draft-session', 'opt', () => Promise.reject(new Error('keep failed'))).catch(() => {});
    try {
      // Ca 1: Hủy preflight khôi phục -> không dựng lại, giữ nguyên DOM & nháp.
      mockSettingsPreflight();
      mockedApi.backupCancelRestorePreflight.mockResolvedValueOnce(undefined);
      await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
      await clickButton('#settings-tab-sync');
      await clickButton('[aria-controls="settings-sync-backup"]');
      await clickButton('[data-testid="backup-restore-dialog-btn"]');
      await clickButton('[data-testid="restore-preflight-cancel-btn"]');
      await clickButton('dialog.settings-overlay [aria-label="Đóng Cài đặt"]');
      expect(container!.querySelector<HTMLInputElement>('main input[type="search"], main input')).toBe(resSearch);
      expect(resSearch.value).toBe('giu-nhap-osce');
      expect(mockedApi.dashboardGetSnapshot.mock.calls.length).toBe(dashCallsBefore);

      // Ca 2: Khôi phục trả lỗi IPC -> không dựng lại, giữ nguyên DOM & nháp.
      mockSettingsPreflight();
      mockedApi.backupConfirmRestore.mockRejectedValueOnce(new Error('invalid_backup_archive'));
      await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
      await clickButton('#settings-tab-sync');
      await clickButton('[aria-controls="settings-sync-backup"]');
      await clickButton('[data-testid="backup-restore-dialog-btn"]');
      await clickButton('[data-testid="restore-overwrite-ack-checkbox"]');
      await clickButton('[data-testid="restore-preflight-confirm-btn"]');
      expect(container!.textContent).toContain('Tệp ZIP sao lưu không hợp lệ hoặc đã bị thay đổi');
      await clickButton('dialog.settings-overlay [aria-label="Đóng Cài đặt"]');
      expect(container!.querySelector<HTMLInputElement>('main input[type="search"], main input')).toBe(resSearch);
      expect(resSearch.value).toBe('giu-nhap-osce');
      await expect(flushDrafts('keep-draft-session')).rejects.toThrow();
    } finally {
      clearDrafts('keep-draft-session');
    }
  });

  it('sau khôi phục trên mobile 390px, Hôm nay tải lại số liệu + huy hiệu và bỏ qua phản hồi muộn của kho cũ', async () => {
    vi.stubGlobal('innerWidth', 390);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');

    const base = makeAppSmokeSnapshot();
    const oldSnap = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 41, flashcardDueCount: 19, totalDueCount: 60 },
      osce: { dueCount: 4, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };
    const lateOldSnap = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 88, flashcardDueCount: 33, totalDueCount: 121 },
      osce: { dueCount: 7, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };
    const restoredSnap = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 5, flashcardDueCount: 2, totalDueCount: 7 },
      osce: { dueCount: 1, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };

    let resolveLateOld!: (snap: typeof lateOldSnap) => void;
    mockedApi.dashboardGetSnapshot
      .mockResolvedValueOnce(oldSnap)
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveLateOld = resolve;
        }),
      )
      .mockResolvedValueOnce(restoredSnap);

    await act(async () => root!.render(<App />));
    expect(container!.textContent).toContain('60 mục cần ôn');
    expect(
      container!.querySelector('nav.floating-pill button[aria-label="Học 41 đến hạn, Bàn học"] .pill-tab-badge')?.textContent,
    ).toBe('41');

    // Kích hoạt lượt tải kho cũ đang bay trước khi khôi phục.
    await clickButton('[aria-label="Làm mới Hôm nay"]');

    mockSettingsPreflight();
    mockedApi.backupConfirmRestore.mockResolvedValueOnce({
      restoredFiles: 7,
      schemaVersion: 1,
      restoredPdfs: 1,
      syncPaused: true,
      preRestoreBackupFile: 'ash_backup_pre_restore_race.zip',
      activeExamSessionId: null,
      recoveredFromLockedStore: false,
      cleanupWarning: null,
    });
    await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
    await clickButton('#settings-tab-sync');
    await clickButton('[aria-controls="settings-sync-backup"]');
    await clickButton('[data-testid="backup-restore-dialog-btn"]');
    await clickButton('[data-testid="restore-overwrite-ack-checkbox"]');
    await clickButton('[data-testid="restore-preflight-confirm-btn"]');
    await clickButton('dialog.settings-overlay [aria-label="Đóng Cài đặt"]');

    // Hôm nay và huy hiệu đã chuyển sang kho mới.
    expect(container!.textContent).toContain('7 mục cần ôn');
    expect(
      container!.querySelector('nav.floating-pill button[aria-label="Học 5 đến hạn, Bàn học"] .pill-tab-badge')?.textContent,
    ).toBe('5');
    expect(
      container!.querySelector('nav.floating-pill button[aria-label="Thẻ 2 đến hạn, Thẻ ghi nhớ"] .pill-tab-badge')?.textContent,
    ).toBe('2');
    expect(
      container!.querySelector('nav.floating-pill button[aria-label="OSCE 1 đến hạn"] .pill-tab-badge')?.textContent,
    ).toBe('1');

    // Phản hồi muộn của kho cũ về sau khi khôi phục KHÔNG được ghi đè số liệu hay huy hiệu.
    await act(async () => {
      resolveLateOld(lateOldSnap);
      await Promise.resolve();
    });
    expect(container!.textContent).toContain('7 mục cần ôn');
    expect(container!.textContent).not.toContain('121 mục cần ôn');
    expect(
      container!.querySelector('nav.floating-pill button[aria-label="Học 5 đến hạn, Bàn học"] .pill-tab-badge')?.textContent,
    ).toBe('5');
    expect(
      container!.querySelector('nav.floating-pill button[aria-label="Thẻ 2 đến hạn, Thẻ ghi nhớ"] .pill-tab-badge')?.textContent,
    ).toBe('2');
    expect(
      container!.querySelector('nav.floating-pill button[aria-label="OSCE 1 đến hạn"] .pill-tab-badge')?.textContent,
    ).toBe('1');
  });

  it('sau khôi phục từ Cài đặt desktop 1280px, huy hiệu TopNav cập nhật kho mới và bỏ qua refreshNavBadges muộn của kho cũ', async () => {
    vi.stubGlobal('innerWidth', 1280);
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');

    const base = makeAppSmokeSnapshot();
    const oldSnap = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 41, flashcardDueCount: 19, totalDueCount: 60 },
      osce: { dueCount: 4, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };
    const lateBadgeSnap = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 88, flashcardDueCount: 33, totalDueCount: 121 },
      osce: { dueCount: 7, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };
    const restoredSnap = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 5, flashcardDueCount: 2, totalDueCount: 7 },
      osce: { dueCount: 1, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };

    let resolveLateBadges!: (snap: typeof lateBadgeSnap) => void;
    mockedApi.dashboardGetSnapshot
      .mockResolvedValueOnce(oldSnap)
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveLateBadges = resolve;
        }),
      )
      .mockResolvedValueOnce(restoredSnap)
      .mockResolvedValueOnce(restoredSnap);

    await act(async () => root!.render(<App />));
    const badgeMap = () =>
      Object.fromEntries(
        Array.from(container!.querySelectorAll('.top-nav-link'), (btn) => [
          btn.querySelector('.top-nav-label')?.textContent ?? '',
          btn.querySelector('.top-nav-badge')?.textContent ?? null,
        ]),
      );
    expect(badgeMap()).toMatchObject({ 'Bàn học': '41', 'Thẻ ghi nhớ': '19', OSCE: '4' });

    // Vào Bàn học kết thúc phiên để kích hoạt refreshNavBadges kho cũ đang bay.
    await clickButton('header.top-nav button[aria-label^="Bàn học"]');
    const wb = container!.querySelector('[data-testid="mock-workbench"]')!;
    await act(async () => {
      Array.from(wb.querySelectorAll('button')).find((b) => b.textContent === 'mock-session-active-on')!.click();
    });
    await act(async () => {
      Array.from(wb.querySelectorAll('button')).find((b) => b.textContent === 'mock-session-active-off')!.click();
    });

    // Mở Cài đặt desktop và khôi phục bản sao lưu.
    mockSettingsRestore();
    await clickButton('header.top-nav button[aria-label="Cài đặt"]');
    await clickButton('#settings-tab-sync');
    await clickButton('[aria-controls="settings-sync-backup"]');
    await clickButton('[data-testid="backup-restore-dialog-btn"]');
    await clickButton('[data-testid="restore-overwrite-ack-checkbox"]');
    await clickButton('[data-testid="restore-preflight-confirm-btn"]');

    // Huy hiệu trên TopNav cập nhật ngay sang kho mới.
    expect(badgeMap()).toMatchObject({ 'Bàn học': '5', 'Thẻ ghi nhớ': '2', OSCE: '1' });

    // Phản hồi muộn của kho cũ về sau KHÔNG được ghi đè huy hiệu.
    await act(async () => {
      resolveLateBadges(lateBadgeSnap);
      await Promise.resolve();
    });
    expect(badgeMap()).toMatchObject({ 'Bàn học': '5', 'Thẻ ghi nhớ': '2', OSCE: '1' });

    // Quay về Hôm nay thấy đúng số liệu kho mới và huy hiệu giữ nguyên.
    await clickButton('header.top-nav button[aria-label="Hôm nay"]');
    expect(container!.textContent).toContain('7 mục cần ôn');
    expect(badgeMap()).toMatchObject({ 'Bàn học': '5', 'Thẻ ghi nhớ': '2', OSCE: '1' });
  });

  it('tải lại từ Drive trên mobile 390px đi qua beginStoreRestore: hủy/lỗi giữ nháp & màn nền, thành công dựng lại màn nền và báo đúng nguồn Drive', async () => {
    vi.stubGlobal('innerWidth', 390);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    const pausedDriveStatus: SyncDeviceStatusDto = {
      ...offlineStatus,
      syncStatus: 'pausedAfterRestore',
      oauthConfigured: true,
      hasSealedToken: true,
      accountLabel: 'bs.noitru@example.org',
      pendingOutboxCount: 1,
    };
    const driveReport = {
      envelopesProcessed: 2,
      eventsApplied: 14,
      eventsSkipped: 0,
      eventsDeferred: 0,
      blobsImported: 1,
      fsrsCardsReplayed: 4,
      sessionsImported: 1,
    };
    const emptySnap = {
      ...makeAppSmokeSnapshot(),
      queue: { ...makeAppSmokeSnapshot().queue, qbankDueCount: 0, flashcardDueCount: 0, totalDueCount: 0 },
    };
    const syncedSnap = makeAppSmokeSnapshot(); // totalDueCount: 17
    const makeDeferred = <T,>() => {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };
    const flush = async (n = 8) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

    mockedApi.syncGetStatus.mockResolvedValue(pausedDriveStatus);
    mockedApi.dashboardGetSnapshot
      .mockResolvedValueOnce(emptySnap)
      .mockResolvedValueOnce(syncedSnap);

    await act(async () => root!.render(<App />));
    expect(mockedApi.dashboardGetSnapshot).toHaveBeenCalledTimes(1);
    expect(container!.textContent).toContain('Chưa có mục đến hạn');
    const dashBefore = container!.querySelector('[data-testid="dashboard-view"]')!;
    const gen0 = getStoreGeneration();

    // 1) Ca hủy: không gọi syncResetFromDrive, không dựng lại màn nền, không đổi thế hệ, không mất nháp.
    await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
    await clickButton('#settings-tab-sync');
    await clickButton('[data-testid="sync-reset-from-drive-btn"]');
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="cancel"]')!.click());
    await clickButton('dialog.settings-overlay [aria-label="Đóng Cài đặt"]');
    expect(mockedApi.syncResetFromDrive).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="dashboard-view"]')).toBe(dashBefore);
    expect(getStoreGeneration()).toBe(gen0);
    expect(container!.textContent).not.toContain('Đã tải lại dữ liệu từ Google Drive.');

    // 2) Ca lỗi với promise điều khiển được: chờ ghi đang bay, tạm giữ ghi mới, lỗi thì ghi tiếp và giữ nguyên màn nền.
    const errReset = makeDeferred<Awaited<ReturnType<typeof ashApi.syncResetFromDrive>>>();
    mockedApi.syncResetFromDrive.mockReturnValueOnce(errReset.promise);
    const p1 = makeDeferred<void>();
    const fn2 = vi.fn(async () => {});
    const w1 = writeDraft('app-drive-err', '1:opt', () => p1.promise);
    const w2 = writeDraft('app-drive-err', '1:flag', fn2);
    await flush();

    await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
    await clickButton('#settings-tab-sync');
    await clickButton('[data-testid="sync-reset-from-drive-btn"]');
    await act(async () => {
      document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click();
      await flush();
    });
    expect(mockedApi.syncResetFromDrive).not.toHaveBeenCalled();

    // Hộp tiến trình khóa thao tác mở ngay từ lúc xác nhận (kể cả khi đang chờ drain).
    const progressOnErr = container!.querySelector<HTMLDialogElement>('[data-testid="sync-reset-progress-dialog"]')!;
    expect(progressOnErr).not.toBeNull();
    expect(progressOnErr.open).toBe(true);
    expect(progressOnErr.getAttribute('role')).toBe('alertdialog');
    expect(progressOnErr.getAttribute('aria-modal')).toBe('true');
    expect(progressOnErr.getAttribute('aria-busy')).toBe('true');
    expect(progressOnErr.textContent).toContain(
      'Đang tải lại dữ liệu từ Google Drive. Việc này có thể mất vài phút nếu mạng chậm. Hãy giữ ứng dụng mở.',
    );

    // Không đóng được bằng Escape, cancel gốc, bấm ngoài, nút Đóng Cài đặt, chuyển tab hay nút Back Android.
    await act(async () => {
      progressOnErr.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      progressOnErr.dispatchEvent(new Event('cancel', { cancelable: true }));
      progressOnErr.click();
      container!.querySelector<HTMLButtonElement>('dialog.settings-overlay [aria-label="Đóng Cài đặt"]')?.click();
      container!.querySelector<HTMLButtonElement>('#settings-tab-general')?.click();
      expect(window.__ashHandleBack!()).toBe(true);
    });
    expect(container!.querySelector<HTMLDialogElement>('[data-testid="sync-reset-progress-dialog"]')?.open).toBe(true);
    expect(container!.querySelector('dialog.settings-overlay[open]')).not.toBeNull();
    expect(container!.querySelector('#settings-tab-sync')?.getAttribute('aria-selected')).toBe('true');

    p1.resolve();
    await w1;
    await flush(10);
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(1);
    expect(fn2).not.toHaveBeenCalled();

    await act(async () => {
      errReset.reject(new Error('Google Drive API error: WinHTTP WinHttpSendRequest failed with Win32 error 12007'));
      await flush(10);
    });
    await w2;
    expect(fn2).toHaveBeenCalledTimes(1);
    expect(getStoreGeneration()).toBe(gen0);
    expect(container!.querySelector('[data-testid="sync-reset-progress-dialog"]')).toBeNull();
    expect(container!.textContent).toContain('Không thể kết nối hoặc đồng bộ với Google Drive lúc này');
    expect(container!.textContent).not.toContain('WinHTTP');
    // Lỗi mạng: hộp tiến trình tự đóng, focus về nút ban đầu, không kẹt khóa -> đóng được Cài đặt ngay.
    expect(document.activeElement).toBe(container!.querySelector('[data-testid="sync-reset-from-drive-btn"]'));
    await clickButton('dialog.settings-overlay [aria-label="Đóng Cài đặt"]');
    expect(container!.querySelector('dialog.settings-overlay[open]')).toBeNull();
    expect(container!.querySelector('[data-testid="dashboard-view"]')).toBe(dashBefore);
    expect(mockedApi.dashboardGetSnapshot).toHaveBeenCalledTimes(1);
    expect(container!.textContent).not.toContain('Đã tải lại dữ liệu từ Google Drive.');

    // 3) Ca thành công với promise điều khiển được: khóa trong suốt thời gian tải, xong tự đóng, focus về thông báo kết quả (khi banner tạm dừng biến mất), dựng lại màn nền và báo đúng nguồn Drive.
    const okReset = makeDeferred<Awaited<ReturnType<typeof ashApi.syncResetFromDrive>>>();
    mockedApi.syncResetFromDrive.mockReturnValueOnce(okReset.promise);
    const p3 = makeDeferred<void>();
    const fn4 = vi.fn(async () => {});
    const w3 = writeDraft('app-drive-ok', '2:opt', () => p3.promise);
    const w4 = writeDraft('app-drive-ok', '2:flag', fn4);
    await flush();

    await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
    const overlayBefore = container!.querySelector<HTMLDialogElement>('dialog.settings-overlay[open]')!;
    await clickButton('#settings-tab-sync');
    await clickButton('[data-testid="sync-reset-from-drive-btn"]');
    await act(async () => {
      document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click();
      await flush();
    });
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(1);
    expect(container!.querySelector<HTMLDialogElement>('[data-testid="sync-reset-progress-dialog"]')?.open).toBe(true);

    p3.resolve();
    await w3;
    await flush(10);
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(2);
    expect(fn4).not.toHaveBeenCalled();

    // Sau khi tải lại thành công, trạng thái chuyển sang ready -> banner tạm dừng ẩn, focus chuyển sang thông báo kết quả.
    mockedApi.syncGetStatus.mockResolvedValue({ ...pausedDriveStatus, syncStatus: 'ready', pendingOutboxCount: 0 });
    await act(async () => {
      okReset.resolve(driveReport);
      await flush(10);
    });
    await w4;
    expect(fn4).not.toHaveBeenCalled();
    expect(getStoreGeneration()).toBeGreaterThan(gen0);
    expect(container!.querySelector('[data-testid="sync-reset-progress-dialog"]')).toBeNull();
    expect(container!.querySelector('dialog.settings-overlay[open]')).toBe(overlayBefore);
    expect(container!.textContent).toContain('Đã tải lại 14 sự kiện từ Google Drive');
    expect(document.activeElement?.textContent).toContain('Đã tải lại 14 sự kiện từ Google Drive');
    expect(mockedApi.dashboardGetSnapshot).toHaveBeenCalledTimes(2);
    const dashAfter = container!.querySelector('[data-testid="dashboard-view"]')!;
    expect(dashAfter).not.toBe(dashBefore);

    await clickButton('dialog.settings-overlay [aria-label="Đóng Cài đặt"]');
    expect(container!.textContent).toContain('17 mục cần ôn');
    expect(container!.textContent).toContain('Đã tải lại dữ liệu từ Google Drive.');
    expect(container!.textContent).not.toContain('Đã khôi phục dữ liệu từ bản sao lưu.');
  });

  it('khôi phục bị từ chối vì dữ liệu vừa đổi (live_store_changed_recheck): luôn hiện lý do cả khi đã rời tab Cài đặt', async () => {
    const makeDeferred = <T,>() => {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
      return { promise, resolve, reject };
    };
    const flush = async (n = 10) => { for (let i = 0; i < n; i++) await Promise.resolve(); };
    const expectedReason = 'Dữ liệu trên máy vừa thay đổi. Hãy kiểm tra lại để xem đối chiếu mới nhất.';

    // 1) Desktop: rời hẳn tab Cài đặt sang Hôm nay trong lúc backupConfirmRestore đang bay -> vẫn hiện lý do rõ ràng.
    vi.stubGlobal('innerWidth', 1280);
    await act(async () => root!.render(<App />));
    await clickButton('header.top-nav .top-nav-settings');
    await clickButton('#settings-tab-sync');
    await clickButton('[aria-controls="settings-sync-backup"]');
    mockSettingsPreflight();
    const confirmDef = makeDeferred<Awaited<ReturnType<typeof ashApi.backupConfirmRestore>>>();
    mockedApi.backupConfirmRestore.mockReturnValueOnce(confirmDef.promise);
    await clickButton('[data-testid="backup-restore-dialog-btn"]');
    await clickButton('[data-testid="restore-overwrite-ack-checkbox"]');
    act(() => {
      container!.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click();
    });
    await flush();
    expect(mockedApi.backupConfirmRestore).toHaveBeenCalledTimes(1);

    // Đang backupConfirmRestore: data-blocking-progress chặn rời tab Cài đặt giữa lúc đang ghi kho.
    await clickButton('header.top-nav button[aria-label="Hôm nay"]');
    expect(container!.querySelector('[data-testid="restore-preflight-dialog"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="settings-view"]')).not.toBeNull();

    await act(async () => {
      confirmDef.reject('live_store_changed_recheck');
      await flush();
    });
    expect(container!.querySelector('[data-testid="restore-preflight-error"]')?.textContent).toContain(expectedReason);
    // Sau khi lỗi và đóng hộp thoại, rời hẳn tab Cài đặt sang Hôm nay vẫn giữ thông báo lý do trên màn nền.
    await clickButton('[data-testid="restore-preflight-cancel-btn"]');
    await clickButton('header.top-nav button[aria-label="Hôm nay"]');
    expect(container!.querySelector('[data-testid="dashboard-view"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="settings-view"]')).toBeNull();

    const alert = container!.querySelector<HTMLElement>('[data-testid="restore-rejected-notice"]')!;
    expect(alert).not.toBeNull();
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain(expectedReason);
    const closeNoticeBtn = alert.querySelector<HTMLButtonElement>('button')!;
    expect(closeNoticeBtn.classList.contains('ash-btn')).toBe(true);
    expect(closeNoticeBtn.classList.contains('min-h-touch')).toBe(true);
    expect(closeNoticeBtn.dataset.variant).toBe('ghost');
    expect(closeNoticeBtn.className).not.toMatch(/\b(?:primary|secondary|ghost|icon|segmented)-btn\b|disabled:opacity-|md:min-h-/);
    await clickButton('[data-testid="restore-rejected-notice"] button');
    expect(container!.querySelector('[data-testid="restore-rejected-notice"]')).toBeNull();

    // 2) Mobile 390px: gặp live_store_changed_recheck trong hộp preflight rồi đóng hộp & rời Cài đặt -> vẫn giữ lý do trên màn nền.
    await act(async () => { root!.unmount(); });
    root = createRoot(container!);
    vi.stubGlobal('innerWidth', 390);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');
    await act(async () => root!.render(<App />));
    await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
    await clickButton('#settings-tab-sync');
    await clickButton('[aria-controls="settings-sync-backup"]');
    mockSettingsPreflight();
    mockedApi.backupConfirmRestore.mockRejectedValueOnce('live_store_changed_recheck');
    await clickButton('[data-testid="backup-restore-dialog-btn"]');
    await clickButton('[data-testid="restore-overwrite-ack-checkbox"]');
    await clickButton('[data-testid="restore-preflight-confirm-btn"]');
    expect(container!.querySelector('[data-testid="restore-preflight-error"]')?.textContent).toContain(expectedReason);

    await clickButton('[data-testid="restore-preflight-cancel-btn"]');
    await clickButton('dialog.settings-overlay [aria-label="Đóng Cài đặt"]');
    expect(container!.querySelector('[data-testid="restore-rejected-notice"]')?.textContent).toContain(expectedReason);

    // 3) SettingsView độc lập: đang khôi phục thì chặn đổi tab; sau khi bị từ chối và đóng hộp thoại, đổi sang tab Chung vẫn hiện lý do.
    await act(async () => { root!.unmount(); });
    root = createRoot(container!);
    await act(async () => root!.render(<SettingsView initialTab="sync" />));
    await clickButton('[aria-controls="settings-sync-backup"]');
    mockSettingsPreflight();
    const tabSwitchDef = makeDeferred<Awaited<ReturnType<typeof ashApi.backupConfirmRestore>>>();
    mockedApi.backupConfirmRestore.mockReturnValueOnce(tabSwitchDef.promise);
    await clickButton('[data-testid="backup-restore-dialog-btn"]');
    await clickButton('[data-testid="restore-overwrite-ack-checkbox"]');
    act(() => {
      container!.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click();
    });
    await flush();
    await clickButton('#settings-tab-general');
    expect(container!.querySelector('[data-testid="sync-and-backup-panel"]')).not.toBeNull();
    await act(async () => {
      tabSwitchDef.reject('live_store_changed_recheck');
      await flush();
    });
    await clickButton('[data-testid="restore-preflight-cancel-btn"]');
    await clickButton('#settings-tab-general');
    expect(container!.querySelector('[data-testid="sync-and-backup-panel"]')).toBeNull();
    const settingsAlert = container!.querySelector<HTMLElement>('[data-testid="settings-restore-rejected-alert"]')!;
    expect(settingsAlert).not.toBeNull();
    expect(settingsAlert.getAttribute('role')).toBe('alert');
    expect(settingsAlert.textContent).toContain(expectedReason);
  });
});

describe('Cài đặt: kết quả nhập độc lập với thống kê QBank', () => {
  const empty = {
    sourceCount: 0, releaseCount: 0, moduleCount: 0, lessonCount: 0,
    questionCount: 0, caseCount: 0, svgAssetCount: 0,
  };
  const summary = {
    runId: 'test', releaseId: 1, catalogId: 'GMHS', catalogVersion: 1, replay: false,
    newCount: 4, changedCount: 0, unchangedCount: 0, svgAssetCount: 0, srsCardsReset: 0,
  };
  const status = () => container!.querySelector('#settings-import-status')?.textContent;
  const stats = () => container!.querySelector('section[aria-label="Ngân hàng câu hỏi"]')!;
  const refresh = () => act(async () => stats().querySelector('button')!.click());

  async function open(platform: 'windows' | 'android') {
    mockedApi.spikeGetRuntimeInfo.mockResolvedValueOnce({
      platform, dataRoot: '', booksDir: '', maxCacheBytes: 1024, maxOpenDocs: 2,
    });
    await act(async () => { root!.render(<SettingsView initialTab="content" />); });
    if (platform === 'windows') {
      mockedApi.qbankPickGmhsZipWindows.mockResolvedValueOnce('D:\\Test.zip');
      await clickButton('[aria-label="Nhập bộ đề GMHS"] .ash-btn[data-variant="ghost"]');
    }
    return container!.querySelector<HTMLButtonElement>('[aria-label="Nhập bộ đề GMHS"] .ash-btn[data-variant="primary"]')!;
  }

  for (const platform of ['windows', 'android'] as const) {
    const write = platform === 'windows' ? mockedApi.qbankImportGmhsZip : mockedApi.qbankPickAndImportGmhsZipAndroid;

    it(`${platform}: không báo nhập thất bại hoặc nhập lại khi chỉ lỗi thống kê`, async () => {
      mockedApi.qbankGetStats.mockResolvedValueOnce(empty).mockRejectedValueOnce('Lỗi đọc')
        .mockResolvedValueOnce({ ...empty, questionCount: 4 });
      write.mockResolvedValueOnce(summary);
      const button = await open(platform);
      await act(async () => { button.click(); button.click(); });
      expect(status()).toContain('Đã nhập GMHS v1');
      expect(container!.textContent).toContain('+4 mới');
      expect(stats().querySelector('[role="alert"]')?.textContent).toContain('thống kê');
      expect(stats().querySelector('.settings-stat-num')?.textContent).toBe('—');

      await refresh();
      expect(container!.querySelector('[role="alert"]')).toBeNull();
      expect(stats().querySelector('.settings-stat-num')?.textContent).toBe('4');
      expect(status()).toContain('Đã nhập GMHS v1');
      expect(container!.textContent).toContain('+4 mới');
      expect(mockedApi.qbankGetStats).toHaveBeenCalledTimes(3);
      expect(write).toHaveBeenCalledTimes(1);
    });

    it(`${platform}: làm mới không đè lỗi nhập thật`, async () => {
      write.mockRejectedValueOnce(new Error('invalid GMHS archive: invalid_zip'));
      const button = await open(platform);
      await act(async () => button.click());
      expect(mockedApi.qbankGetStats).toHaveBeenCalledTimes(1);
      mockedApi.qbankGetStats.mockRejectedValueOnce('Lỗi đọc');
      await refresh();
      expect(container!.textContent).toContain('ZIP không hợp lệ');
      expect(container!.textContent).toContain('Hãy tải lại gói GMHS');
      expect(container!.textContent).not.toContain('invalid_zip');
      await refresh();
      expect(status()).toBe('Chưa nhập bộ câu hỏi.');
      expect(container!.textContent).toContain('ZIP không hợp lệ');
      expect(stats().querySelector('[role="alert"]')).toBeNull();
      expect(write).toHaveBeenCalledTimes(1);
    });
  }

  it('không dùng lần nhập cũ để khẳng định tình trạng gói sau khôi phục', async () => {
    const button = await open('windows');
    mockedApi.qbankImportGmhsZip.mockResolvedValueOnce(summary);
    await act(async () => button.click());
    expect(container!.textContent).toContain('+4 mới');

    await clickButton('#settings-tab-sync');
    await clickButton('[aria-controls="settings-sync-backup"]');
    mockSettingsRestore();
    mockedApi.qbankGetStats.mockRejectedValueOnce('Lỗi đọc dữ liệu đã khôi phục');
    await clickButton('[data-testid="backup-restore-dialog-btn"]');
    await act(async () => document.querySelector<HTMLInputElement>('[data-testid="restore-overwrite-ack-checkbox"]')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click());
    await clickButton('#settings-tab-content');
    expect(stats().querySelector('[role="alert"]')?.textContent).toContain('thống kê');
    expect(container!.textContent).not.toContain('Không cần nhập lại gói');
    expect(status()).toBe('Sẵn sàng');
    expect(container!.textContent).not.toContain('+4 mới');
    mockedApi.qbankGetStats.mockResolvedValueOnce(empty);
    await refresh();
    expect(stats().querySelector('.settings-stat-num')?.textContent).toBe('0');
    expect(mockedApi.qbankImportGmhsZip).toHaveBeenCalledTimes(1);
  });

  it('giữ kết quả nhập khi người dùng hủy khôi phục', async () => {
    const button = await open('android');
    mockedApi.qbankPickAndImportGmhsZipAndroid.mockResolvedValueOnce(summary);
    await act(async () => button.click());
    await clickButton('#settings-tab-sync');
    await clickButton('[aria-controls="settings-sync-backup"]');
    mockedApi.backupPreflightZipDialog.mockResolvedValueOnce(null);
    await clickButton('[data-testid="backup-restore-dialog-btn"]');
    expect(mockedApi.backupPreflightZipDialog).toHaveBeenCalledTimes(1);
    expect(mockedApi.backupConfirmRestore).not.toHaveBeenCalled();
    await clickButton('#settings-tab-content');
    expect(status()).toContain('Đã nhập GMHS v1');
    expect(container!.textContent).toContain('+4 mới');
    expect(mockedApi.qbankGetStats).toHaveBeenCalledTimes(2);
  });

  it('giữ trạng thái hủy khi thống kê lỗi và bỏ qua phản hồi cũ trả về muộn', async () => {
    let rejectLate!: (error: string) => void;
    mockedApi.qbankGetStats.mockRejectedValueOnce('Lỗi tải ban đầu')
      .mockImplementationOnce(() => new Promise((_, reject) => { rejectLate = reject; }));
    mockedApi.qbankPickAndImportGmhsZipAndroid.mockRejectedValueOnce('Người dùng đã hủy chọn tệp ZIP');
    const button = await open('android');
    expect(status()).toBe('Sẵn sàng');
    await act(async () => button.click());
    expect(status()).toBe('Đã hủy chọn tệp.');
    expect(stats().querySelector('[role="alert"]')).not.toBeNull();
    await refresh();
    await refresh();
    await act(async () => rejectLate('Lỗi cũ'));
    expect(container!.querySelector('[role="alert"]')).toBeNull();
    expect(status()).toBe('Đã hủy chọn tệp.');
    expect(stats().querySelector('.settings-stat-num')?.textContent).toBe('42');
    expect(mockedApi.qbankPickAndImportGmhsZipAndroid).toHaveBeenCalledTimes(1);
  });
});

describe('Pitch #4 integration: OSCE Dashboard + CommandPalette + Return Context', () => {
  it('mở trạm OSCE từ Tổng quan, giữ banner non-CDS và quay lại Tổng quan; bảo toàn jumpTarget khi quay lại Thư viện từ CommandPalette', async () => {
    vi.useFakeTimers();
    const snap = makeAppSmokeSnapshot();
    snap.osce = {
      dueCount: 1,
      scheduledCount: 2,
      inProgressCount: 0,
      nextTarget: {
        id: 'osce-1',
        title: 'Sốc phản vệ trong gây mê',
        scope: 'Cấp cứu',
        status: 'due',
      },
    };
    mockedApi.dashboardGetSnapshot.mockResolvedValue(snap);
    mockedApi.qbankSearchFts.mockResolvedValue([]);
    mockedApi.resourceSearch.mockResolvedValue([
      {
        id: 'ibw-formula',
        kind: 'formula',
        title: 'Cân nặng lý tưởng IBW',
        scope: 'Tính liều',
        tags: ['ibw'],
        origin: 'r1',
        dueEpochMs: null,
      },
    ]);

    const ipc = vi.mocked(invoke);
    const makeDetail = (itemId: string, kind: 'osce' | 'formula', title: string) => ({
      itemId,
      due: null,
      history: [],
      heads: [
        {
          revisionId: `rev-${itemId}`,
          deleted: false,
          updated: 1,
          payload: {
            kind,
            title,
            scope: 'Phạm vi thử nghiệm',
            tags: '',
            sources: [
              {
                sourceId: 's1',
                title: 'Miller',
                version: '9th',
                author: '',
                edition: '',
                location: '',
                checked: '',
                rights: '',
                url: '',
              },
            ],
            nodes: kind === 'osce'
              ? [{ id: 'n1', kind: 'end', source: 's1', prompt: 'Bước 1', answer: 'Đáp án 1', edges: [] }]
              : [],
          },
        },
      ],
      notes: [],
    });

    ipc.mockImplementation(async (op, args) => {
      if (op === 'resource_list') {
        return { items: [], total: 0, drafts: [], pending: 0, packErrors: [] };
      }
      if (op === 'resource_get') {
        const { request } = args as { request: { itemId: string } };
        if (request.itemId === 'ibw-formula') {
          return makeDetail('ibw-formula', 'formula', 'Cân nặng lý tưởng IBW');
        }
        return makeDetail(request.itemId, 'osce', 'Sốc phản vệ trong gây mê');
      }
      if (op === 'osce_start' || op === 'osce_pause') return {
        itemId: 'osce-1', runId: 'test', title: 'Trạm QA', sourceLabel: 'QA', seq: 1,
        step: { ordinal: 1, revealed: false }, prompt: 'Bước 1', status: 'open', paused: op === 'osce_pause',
      };
      return undefined;
    });

    try {
      await act(async () => {
        root!.render(<App />);
      });

      // 1. Từ Dashboard bấm 1-tap OSCE CTA -> mở Resources với banner non-CDS + Quay lại Tổng quan
      const osceCta = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!;
      expect(osceCta.textContent).toContain('Ôn trạm OSCE đến hạn');
      await act(async () => {
        osceCta.click();
      });

      const bannerEl = container!.querySelector('.rs-banner');
      const returnBtn = container!.querySelector<HTMLButtonElement>('[data-testid="resources-return-btn"]');
      expect(bannerEl?.textContent).toContain('Phục vụ học tập, không thay thế phác đồ lâm sàng');
      expect(returnBtn?.textContent).toContain('Quay lại Hôm nay');
      expect(returnBtn?.className).toContain('min-h-touch');
      // .rs-banner đứng trước nút quay lại trong DOM
      expect(Boolean(bannerEl!.compareDocumentPosition(returnBtn!) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

      const train = Array.from(container!.querySelectorAll('button')).find(b => b.textContent === 'Luyện tự do')!;
      await act(async () => train.click());
      const navigation = container!.querySelector('.floating-pill')!;
      expect(navigation.getAttribute('aria-hidden')).toBe('true');
      expect(navigation.hasAttribute('inert')).toBe(true);
      await act(async () => { expect(window.__ashHandleBack!()).toBe(true); });
      expect(container!.querySelector('.rs-practice')).toBeTruthy();
      await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
      expect(container!.querySelector('.rs-practice')).toBeNull();
      expect(container!.querySelector('.rs-article-heading')).toBeTruthy();
      expect(navigation.hasAttribute('inert')).toBe(false);

      await act(async () => {
        returnBtn!.click();
      });
      expect(container!.querySelector('[data-testid="dashboard-view"]')).not.toBeNull();

      // 2. Từ Workbench -> Library (có jumpTarget) -> Ctrl+K chọn Công thức -> Quay lại Thư viện giữ nguyên jumpTarget!
      await clickButton('[data-testid="dash-cta-mcq-due"]');
      await clickButton('[data-testid="mock-jump-library-session"]');
      const libBefore = container!.querySelector('[data-testid="mock-library"]')!;
      expect(libBefore.getAttribute('data-book-id')).toBe('book-1');
      expect(libBefore.getAttribute('data-jump-page')).toBe('4');
      expect(libBefore.getAttribute('data-jump-highlight')).toBe('hl-1');

      await clickButton('button[aria-label="Mở bảng lệnh nhanh · Ctrl+K"]');
      const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'ibw');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(150);
      });
      const formulaOption = Array.from(container!.querySelectorAll<HTMLButtonElement>('button[role="option"]')).find(
        (b) => b.textContent?.includes('Cân nặng lý tưởng IBW'),
      )!;
      await act(async () => {
        formulaOption.click();
      });

      expect(container!.querySelector('.rs-root')).not.toBeNull();
      const libReturnBtn = container!.querySelector<HTMLButtonElement>('[data-testid="resources-return-btn"]')!;
      expect(libReturnBtn.textContent).toContain('Quay lại Thư viện');

      await act(async () => {
        libReturnBtn.click();
      });
      const libAfter = container!.querySelector('[data-testid="mock-library"]')!;
      expect(libAfter.getAttribute('data-book-id')).toBe('book-1');
      expect(libAfter.getAttribute('data-jump-page')).toBe('4');
      expect(libAfter.getAttribute('data-jump-highlight')).toBe('hl-1');
    } finally {
      ipc.mockResolvedValue(undefined);
    }
  });

  it('giữ CommandPalette dùng được khi resourceSearch lỗi nhưng qbankSearchFts thành công, và tôn trọng IME composition', async () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const onOpenQuestion = vi.fn();

    mockedApi.qbankSearchFts.mockResolvedValue([
      {
        entity_kind: 'qbank_question',
        entity_id: '42',
        title_nfc: 'Đặt nội khí quản khó',
        snippet: 'ASA',
        rank: -1,
      },
    ]);
    mockedApi.resourceSearch
      .mockRejectedValueOnce(new Error('database error: sqlite error: database is locked'))
      .mockResolvedValueOnce([
        {
          id: 'ibw-formula',
          kind: 'formula',
          title: 'Cân nặng lý tưởng IBW',
          scope: 'Tính liều',
          tags: ['ibw'],
          origin: 'r1',
          dueEpochMs: null,
        },
      ]);

    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={true}
          onClose={onClose}
          onSelectSection={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenQuestion={onOpenQuestion}
          onOpenResource={vi.fn()}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
          theme="dark"
          serifReading={false}
        />,
      );
    });

    const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;

    // During Vietnamese IME composition, resourceSearch must not fire and keyCode 229 is not swallowed
    await act(async () => {
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'gay');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(mockedApi.resourceSearch).not.toHaveBeenCalled();

    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(mockedApi.resourceSearch).toHaveBeenCalledTimes(1);

    // resourceSearch rejected, yet error banner + retry AND qbank FTS hits remain rendered and usable
    expect(container!.querySelector('.cmd-error [role="alert"]')?.textContent).toContain('Kho dữ liệu đang bận. Hãy thử lại sau giây lát.');
    expect(
      Array.from(container!.querySelectorAll<HTMLButtonElement>('.cmd-row')).some(
        (b) => b.textContent?.includes('Đặt nội khí quản khó'),
      ),
    ).toBe(true);

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.cmd-error button')!.click();
    });
    await act(async () => { vi.advanceTimersByTime(150); });
    expect(container!.querySelector('.cmd-error')).toBeNull();
    expect(container!.textContent).toContain('Cân nặng lý tưởng IBW');

    const qbankOption = Array.from(container!.querySelectorAll<HTMLButtonElement>('.cmd-row')).find(
      (b) => b.textContent?.includes('Đặt nội khí quản khó'),
    );
    expect(qbankOption).toBeDefined();
    await act(async () => {
      qbankOption!.click();
    });
    expect(onOpenQuestion).toHaveBeenCalledWith(42);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('xóa resourceReturnContext khi chuyển tab thủ công bằng sidebar và giữ bảo vệ requestLeave khi đang sửa draft trong Resources', async () => {
    vi.useFakeTimers();
    const snap = makeAppSmokeSnapshot();
    snap.osce = {
      dueCount: 1,
      scheduledCount: 1,
      inProgressCount: 0,
      nextTarget: {
        id: 'osce-1',
        title: 'Sốc phản vệ trong gây mê',
        scope: 'Cấp cứu',
        status: 'due',
      },
    };
    mockedApi.dashboardGetSnapshot.mockResolvedValue(snap);
    mockedApi.qbankSearchFts.mockResolvedValue([]);
    mockedApi.resourceSearch.mockResolvedValue([
      {
        id: 'ibw-formula',
        kind: 'formula',
        title: 'Cân nặng lý tưởng IBW',
        scope: 'Tính liều',
        tags: ['ibw'],
        origin: 'r1',
        dueEpochMs: null,
      },
    ]);

    const ipc = vi.mocked(invoke);
    ipc.mockImplementation(async (op, args) => {
      if (op === 'resource_list') {
        return { items: [], total: 0, drafts: [], pending: 0, packErrors: [] };
      }
      if (op === 'resource_get') {
        const { request } = args as { request: { itemId: string } };
        return {
          itemId: request.itemId,
          heads: [
            {
              revisionId: `rev-${request.itemId}`,
              deleted: false,
              updated: 1,
              payload: {
                kind: request.itemId === 'ibw-formula' ? 'formula' : 'osce',
                title: request.itemId === 'ibw-formula' ? 'Cân nặng lý tưởng IBW' : 'Sốc phản vệ trong gây mê',
                scope: 'Phạm vi thử nghiệm',
                tags: '',
                sources: [
                  {
                    sourceId: 's1',
                    title: 'Miller',
                    version: '9th',
                    author: '',
                    edition: '',
                    location: '',
                    checked: '',
                    rights: '',
                    url: '',
                  },
                ],
                nodes: request.itemId === 'ibw-formula'
                  ? []
                  : [{ id: 'n1', kind: 'end', source: 's1', prompt: 'Bước 1', answer: 'Đáp án 1', edges: [] }],
              },
            },
          ],
          notes: [],
          history: [],
        };
      }
      return undefined;
    });

    try {
      await act(async () => { root!.render(<App />); });

      // 1. Open Resources from Dashboard -> sets return context
      await clickButton('[data-testid="dash-cta-osce"]');
      expect(container!.querySelector('[data-testid="resources-return-btn"]')).not.toBeNull();

      // Switch manually via sidebar to Library, then back to Resources -> no stale Quay lại Tổng quan!
      await clickButton('header.top-nav button[aria-label="Thư viện"]');
      await clickButton('header.top-nav button[aria-label^="OSCE"]');
      expect(container!.querySelector('[data-testid="resources-return-btn"]')).toBeNull();

      // 2. Open Editor (Tạo trạm) on Resources, type draft, then open another resource from CommandPalette
      const createBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent?.includes('Tạo trạm'),
      )!;
      await act(async () => { createBtn.click(); });
      expect(container!.querySelector('.rs-editor')).not.toBeNull();

      await clickButton('button[aria-label="Mở bảng lệnh nhanh · Ctrl+K"]');
      const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'ibw');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => { vi.advanceTimersByTime(150); });
      const formulaOption = Array.from(container!.querySelectorAll<HTMLButtonElement>('button[role="option"]')).find(
        (b) => b.textContent?.includes('Cân nặng lý tưởng IBW'),
      )!;
      await act(async () => { formulaOption.click(); });

      // Editor's requestLeave confirmation dialog should appear; confirming saves draft and opens target
      const confirmDlg = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
      expect(confirmDlg).not.toBeNull();
      await act(async () => {
        confirmDlg.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!.click();
      });
      expect(ipc).toHaveBeenCalledWith('resource_draft', expect.anything());
      expect(container!.textContent).toContain('Cân nặng lý tưởng IBW');
    } finally {
      ipc.mockResolvedValue(undefined);
    }
  });

  it('bảo toàn sessionId và itemOrdinal khi vào phiên qua launchPreset rồi nhảy sang OSCE & Sổ tay từ CommandPalette', async () => {
    vi.useFakeTimers();
    const snap = makeAppSmokeSnapshot();
    mockedApi.dashboardGetSnapshot.mockResolvedValue(snap);
    mockedApi.qbankSearchFts.mockResolvedValue([]);
    mockedApi.resourceSearch.mockResolvedValue([
      {
        id: 'ibw-formula',
        kind: 'formula',
        title: 'Cân nặng lý tưởng IBW',
        scope: 'Tính liều',
        tags: ['ibw'],
        origin: 'r1',
        dueEpochMs: null,
      },
    ]);

    const ipc = vi.mocked(invoke);
    ipc.mockImplementation(async (op) => {
      if (op === 'resource_list') {
        return { items: [], total: 0, drafts: [], pending: 0, packErrors: [] };
      }
      if (op === 'resource_get') {
        return {
          itemId: 'ibw-formula',
          due: null,
          history: [],
          heads: [
            {
              revisionId: 'rev-ibw',
              deleted: false,
              updated: 1,
              payload: {
                kind: 'formula',
                title: 'Cân nặng lý tưởng IBW',
                scope: 'Tính liều',
                tags: '',
                sources: [
                  {
                    sourceId: 's1',
                    title: 'Miller',
                    version: '9th',
                    author: '',
                    edition: '',
                    location: '',
                    checked: '',
                    rights: '',
                    url: '',
                  },
                ],
                nodes: [],
              },
            },
          ],
          notes: [],
        };
      }
      return undefined;
    });

    try {
      await act(async () => {
        root!.render(<App />);
      });

      // 1. Vào Bàn học qua launchPreset từ Dashboard (Phiên nhanh 5 câu)
      await clickButton('[data-testid="dash-quick-study-5"]');
      const wbInitial = container!.querySelector('[data-testid="mock-workbench"]')!;
      expect(wbInitial.getAttribute('data-preset-auto')).toBe('true');
      expect(wbInitial.getAttribute('data-session-id')).toBe('');

      // Workbench bắt đầu phiên và báo cáo currentReturnContext cho App
      await clickButton('[data-testid="mock-activate-preset-session"]');

      // 2. Mở CommandPalette -> chọn Công thức -> sang Resources
      await clickButton('button[aria-label="Mở bảng lệnh nhanh · Ctrl+K"]');
      const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'ibw');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        vi.advanceTimersByTime(150);
      });
      const option = Array.from(container!.querySelectorAll<HTMLButtonElement>('button[role="option"]')).find(
        (b) => b.textContent?.includes('Cân nặng lý tưởng IBW'),
      )!;
      await act(async () => {
        option.click();
      });

      const returnBtn = container!.querySelector<HTMLButtonElement>('[data-testid="resources-return-btn"]')!;
      expect(returnBtn.textContent).toContain('Quay lại Bàn học');

      // 3. Bấm Quay lại Bàn học -> khôi phục đúng sessionId & itemOrdinal, xóa launchPreset
      await act(async () => {
        returnBtn.click();
      });
      const wbRestored = container!.querySelector('[data-testid="mock-workbench"]')!;
      expect(wbRestored.getAttribute('data-session-id')).toBe('sess-quick-5');
      expect(wbRestored.getAttribute('data-session-ordinal')).toBe('2');
      expect(wbRestored.getAttribute('data-preset-auto')).toBe('false');
    } finally {
      ipc.mockResolvedValue(undefined);
    }
  });

  it('T40/AC-9/T16: khởi động gặp recovery_required vào Chế độ Cứu hộ, cứu hộ thành công mở khóa app và mở Exam nếu có activeExamSessionId', async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    mockedApi.studyListSessions.mockRejectedValueOnce(
      'recovery_required:corrupt_live_database:none',
    );
    mockedApi.backupListVerified.mockResolvedValueOnce([
      {
        fileName: 'ash_backup_pre_restore_rescue.zip',
        archivePath: 'd:\\data\\backups\\ash_backup_pre_restore_rescue.zip',
        createdAtUtc: '2026-12-10T01:00:00Z',
        schemaVersion: 1,
        fileCount: 3,
        includesPdfs: false,
        archiveBytes: 65536,
        backupKind: 'preRestore',
      },
    ]);
    mockedApi.syncGetStatus.mockResolvedValue({
      deviceId: 'd1',
      syncStatus: 'disabled',
      driveFolderId: null,
      driveFolderName: 'ASH',
      accountLabel: null,
      pendingOutboxCount: 0,
      appliedEventsCount: 0,
      lastSuccessfulSyncMs: null,
      lastErrorCode: null,
      oauthConfigured: false,
      hasSealedToken: false,
    });
    mockedApi.libraryListBooks.mockResolvedValue([]);

    await act(async () => {
      root!.render(<App />);
    });

    // T40: Đang ở Chế độ Cứu hộ: không mount AppShell/Dashboard, không gọi syncGetStatus/libraryListBooks
    expect(container!.querySelector('[data-testid="app-rescue-mode"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="dashboard-view"]')).toBeNull();
    expect(mockedApi.syncGetStatus).not.toHaveBeenCalled();
    expect(mockedApi.libraryListBooks).not.toHaveBeenCalled();

    // Cứu hộ từ bản nội bộ có activeExamSessionId ('exam-rescued-77') -> mở khóa và chuyển ngay vào Bàn học Exam (T16)!
    mockedApi.backupPreflightInternal.mockResolvedValueOnce({
      token: 'tok-rescue-ok',
      sourceKind: 'internalBackup',
      sourceFileName: 'ash_backup_pre_restore_rescue.zip',
      displayName: 'ash_backup_pre_restore_rescue.zip',
      archiveSha256: 'b'.repeat(64),
      archiveBytes: 65536,
      schemaVersion: 1,
      createdAtUtc: '2026-12-10T01:00:00Z',
      includesPdfs: false,
      fileCount: 3,
      pdfFileCount: 0,
      mediaFileCount: 0,
      totalExpandedBytes: 120_000,
      backupCounts: {
        questionCount: 10,
        flashcardCount: 2,
        srsReviewCount: 0,
        bookCount: 0,
        hasInProgressExam: true,
      },
      liveStoreUnavailable: true,
      liveCounts: null,
      isLiveStoreEmpty: false,
      requiresOverwriteAck: true,
      preRestoreWillIncludePdfs: false,
      rescueCopyRequired: true,
      livePendingSyncOutboxCount: null,
      livePendingResourceOutboxCount: null,
      liveOpenTutorOrPracticeCount: null,
      liveResourceDraftCount: null,
      pdfsRemovedOnRestoreCount: 0,
      pdfsOverwrittenOnRestoreCount: 0,
      backupBooksMissingPdfOnDeviceCount: 0,
      backupBooksMismatchedPdfOnDeviceCount: 0,
      requiredDiskBytes: 256_000_000,
      availableDiskBytes: 2_000_000_000,
      insufficientDiskSpace: false,
      ttlSeconds: 600,
    });
    mockedApi.backupConfirmRestore.mockResolvedValueOnce({
      schemaVersion: 1,
      restoredFiles: 3,
      restoredPdfs: 0,
      syncPaused: false,
      preRestoreBackupFile: null,
      activeExamSessionId: 'exam-rescued-77',
      recoveredFromLockedStore: true,
      cleanupWarning: null,
    });

    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>(
          '[data-testid="backup-restore-internal-ash_backup_pre_restore_rescue.zip"]',
        )!
        .click();
    });
    await act(async () => {
      document
        .querySelector<HTMLInputElement>('[data-testid="restore-overwrite-ack-checkbox"]')!
        .click();
    });
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!
        .click();
    });

    expect(container!.querySelector('[data-testid="app-rescue-mode"]')).toBeNull();
    const wb = container!.querySelector('[data-testid="mock-workbench"]');
    expect(wb).not.toBeNull();
    expect(wb!.getAttribute('data-session-id')).toBe('exam-rescued-77');
    expect(mockedApi.backupCancelRestorePreflight).not.toHaveBeenCalled();
  });

  it('nối navBadges thật từ Hôm nay không gọi thêm IPC khởi động, ẩn khi Thi thử, cập nhật sau phiên ôn và khóa trần 60 câu', async () => {
    const baseSnap = makeAppSmokeSnapshot();
    const snapWithDue = {
      ...baseSnap,
      resumableSessions: [],
      queue: {
        ...baseSnap.queue,
        qbankDueCount: 128,
        flashcardDueCount: 6,
        totalDueCount: 134,
        qbankTotalCount: 500,
      },
      mastery: { ...baseSnap.mastery, totalActive: 500 },
      osce: {
        dueCount: 2,
        scheduledCount: 4,
        inProgressCount: 0,
        nextTarget: { id: 'osce-1', title: 'Đặt NKQ', scope: 'Đường thở', status: 'due' as const },
      },
      tutorPace: { medianFocusMs: 1000, sampleSize: 40 },
    };
    const snapAfterReview = {
      ...snapWithDue,
      queue: { ...snapWithDue.queue, qbankDueCount: 4, flashcardDueCount: 0, totalDueCount: 4 },
      osce: { ...snapWithDue.osce, dueCount: 0 },
    };
    const snapWithExam = {
      ...snapWithDue,
      resumableSessions: [
        {
          id: 'exam-live-1',
          mode: 'exam' as const,
          status: 'inProgress' as const,
          title: 'Thi thử Hồi sức',
          answeredCount: 1,
          totalItems: 20,
          currentItemOrdinal: 2,
          remainingMs: 600_000,
          updatedAtUtc: '2026-12-22T01:00:00Z',
        },
      ],
    };

    let resolveInitial!: (v: typeof snapWithDue) => void;
    mockedApi.dashboardGetSnapshot
      .mockImplementationOnce(() => new Promise((resolve) => { resolveInitial = resolve; }))
      .mockResolvedValueOnce(snapAfterReview)
      .mockResolvedValueOnce(snapWithExam);
    mockedApi.syncGetStatus.mockResolvedValue({
      deviceId: 'dev-badge',
      syncStatus: 'disabled',
      driveFolderId: null,
      driveFolderName: 'ASH',
      accountLabel: null,
      pendingOutboxCount: 0,
      appliedEventsCount: 0,
      lastSuccessfulSyncMs: null,
      lastErrorCode: null,
      oauthConfigured: false,
      hasSealedToken: false,
    });

    await act(async () => {
      root!.render(<App />);
    });

    // Chưa có số thì không hiện badge và chỉ gọi đúng 1 IPC dashboard_get_snapshot lúc khởi động.
    expect(mockedApi.dashboardGetSnapshot).toHaveBeenCalledTimes(1);
    expect(container!.querySelectorAll('.top-nav-badge')).toHaveLength(0);

    await act(async () => {
      resolveInitial(snapWithDue);
    });
    expect(mockedApi.dashboardGetSnapshot).toHaveBeenCalledTimes(1);
    const badgeTexts = () =>
      Array.from(container!.querySelectorAll('.top-nav-link'), (btn) => [
        btn.querySelector('.top-nav-label')?.textContent,
        btn.querySelector('.top-nav-badge')?.textContent ?? null,
      ]);
    expect(badgeTexts()).toContainEqual(['Bàn học', '99+']);
    expect(badgeTexts()).toContainEqual(['Thẻ ghi nhớ', '6']);
    expect(badgeTexts()).toContainEqual(['OSCE', '2']);
    expect(
      container!.querySelector<HTMLButtonElement>('header.top-nav button[aria-label="Bàn học 99+, 128 đến hạn"]'),
    ).not.toBeNull();
    // Thanh dưới di động cũng nhận đúng huy hiệu ở góc biểu tượng (.pill-tab-icon) và rút gọn "99+".
    expect(
      container!.querySelector<HTMLButtonElement>('nav.floating-pill button[aria-label="Học 99+, 128 đến hạn, Bàn học"] .pill-tab-icon .pill-tab-badge')
        ?.textContent,
    ).toBe('99+');
    expect(
      container!.querySelector<HTMLButtonElement>('nav.floating-pill button[aria-label="Thẻ 6 đến hạn, Thẻ ghi nhớ"] .pill-tab-icon .pill-tab-badge')
        ?.textContent,
    ).toBe('6');
    expect(
      container!.querySelector<HTMLButtonElement>('nav.floating-pill button[aria-label="OSCE 2 đến hạn"] .pill-tab-icon .pill-tab-badge')
        ?.textContent,
    ).toBe('2');

    // Chọn 20 phút ở nhịp nhanh 1s/câu -> khóa trần 60 câu (Major-2) khi truyền sang WorkbenchView.
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-time-fit-20"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-time-fit-start"]')!.click();
    });
    const wb = container!.querySelector('[data-testid="mock-workbench"]')!;
    expect(wb.getAttribute('data-preset-quick')).toBe('true');
    expect(wb.getAttribute('data-preset-limit')).toBe('60');

    // Kết thúc phiên ôn trên Bàn học -> cập nhật navBadges ngay, không giữ số cũ 10/6/2.
    await act(async () => {
      Array.from(wb.querySelectorAll('button')).find((b) => b.textContent === 'mock-session-active-on')!.click();
    });
    await act(async () => {
      Array.from(wb.querySelectorAll('button')).find((b) => b.textContent === 'mock-session-active-off')!.click();
    });
    expect(badgeTexts()).toContainEqual(['Bàn học', '4']);
    expect(badgeTexts()).toContainEqual(['Thẻ ghi nhớ', null]);
    expect(badgeTexts()).toContainEqual(['OSCE', null]);

    // Quay về Hôm nay với phiên Thi thử đang làm -> ẩn toàn bộ navBadges trên cả thanh trên và thanh dưới.
    await act(async () => {
      Array.from(container!.querySelectorAll<HTMLButtonElement>('.top-nav-link')).find((b) =>
        b.textContent?.includes('Hôm nay'),
      )!.click();
    });
    expect(container!.querySelectorAll('.top-nav-badge')).toHaveLength(0);
    expect(container!.querySelectorAll('.pill-tab-badge')).toHaveLength(0);
  });

  it('số trên nút không vượt N (questionLimit: N), còn M<N mở M và báo ngắn, M=0 không mở mà làm mới', async () => {
    vi.stubGlobal('innerWidth', 1280);
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');

    const base = makeAppSmokeSnapshot();
    const snap = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 10, flashcardDueCount: 4, totalDueCount: 14 },
      modules: [
        {
          externalId: 'mod-airway',
          code: 1,
          name: 'Đường thở',
          orderIndex: 1,
          totalQuestions: 10,
          mastered: 1,
          learning: 2,
          needsReview: 3,
          unseen: 4,
          dueSrsCount: 3,
          attemptsTotal: 10,
          attemptsCorrect: 6,
          accuracyPercent: 60,
        },
      ],
      lessons: [
        {
          externalId: 'les-airway-1',
          moduleExternalId: 'mod-airway',
          name: 'Đánh giá đường thở',
          orderIndex: 1,
          totalQuestions: 10,
          mastered: 1,
          learning: 2,
          needsReview: 3,
          unseen: 4,
          dueSrsCount: 3,
        },
      ],
    };
    const refreshedSnap = {
      ...snap,
      queue: { ...snap.queue, qbankDueCount: 0, flashcardDueCount: 4, totalDueCount: 4 },
    };

    mockedApi.dashboardGetSnapshot.mockResolvedValue(snap);
    mockedApi.qbankCountMatchingQuestions.mockResolvedValue({
      matchedCount: 15, // Nhiều hơn 10 trên nút Hero
      asOfEpochMs: 1_765_324_800_000,
    });

    await act(async () => {
      root!.render(<App />);
    });

    // 1. Nút Hero "Ôn 10 câu hỏi" khi DB tăng lên 15 câu đến hạn -> questionLimit giữ đúng 10 (không bao giờ > N).
    await clickButton('[data-testid="dash-cta-mcq-due"]');
    let wb = container!.querySelector('[data-testid="mock-workbench"]')!;
    expect(wb).not.toBeNull();
    expect(wb.getAttribute('data-preset-pool')).toBe('dueSrs');
    expect(wb.getAttribute('data-preset-limit')).toBe('10');
    expect(container!.textContent).not.toContain('Hiện còn');

    // Quay về Hôm nay.
    await clickButton('header.top-nav button[aria-label="Hôm nay"]');

    // 2. Lúc bấm Hero "Ôn 10 câu hỏi", kho chỉ còn M = 4 < 10 -> mở M=4 câu và báo ngắn "Hiện còn 4 câu" (không dialog chặn).
    mockedApi.qbankCountMatchingQuestions.mockResolvedValueOnce({
      matchedCount: 4,
      asOfEpochMs: 1_765_324_800_000,
    });
    await clickButton('[data-testid="dash-cta-mcq-due"]');
    expect(container!.querySelector('dialog[open]')).toBeNull();
    wb = container!.querySelector('[data-testid="mock-workbench"]')!;
    expect(wb).not.toBeNull();
    expect(wb.getAttribute('data-preset-limit')).toBe('4');
    expect(
      Array.from(container!.querySelectorAll('[role="status"]'), (el) => el.textContent).join(' '),
    ).toContain('Hiện còn 4 câu');

    // 3. Quay về Hôm nay, mở thẻ học phần rồi mở bài "Đánh giá đường thở" -> nút theo bài đếm qua qbankCountMatchingQuestions và truyền questionLimit=N.
    await clickButton('header.top-nav button[aria-label="Hôm nay"]');
    mockedApi.qbankCountMatchingQuestions.mockImplementation(async ({ pool }) => ({
      matchedCount: pool === 'dueSrs' ? 3 : pool === 'incorrect' ? 2 : 4,
      asOfEpochMs: 1_765_324_800_000,
    }));
    await clickButton('[data-testid="dash-mod-card-mod-airway"]');
    await clickButton('#dash-panel-mod .today-lesson-btn');
    const dueLessonBtn = Array.from(
      container!.querySelectorAll<HTMLButtonElement>('.today-lesson-open button'),
    ).find((b) => b.textContent === 'Ôn 3 câu đến hạn')!;
    expect(dueLessonBtn).toBeDefined();
    // Lúc bấm bài còn đúng 3 -> truyền questionLimit: 3 + đúng lessonExternalIds.
    await act(async () => {
      dueLessonBtn.click();
    });
    wb = container!.querySelector('[data-testid="mock-workbench"]')!;
    expect(wb.getAttribute('data-preset-limit')).toBe('3');
    expect(wb.getAttribute('data-preset-lessons')).toBe('les-airway-1');
    expect(wb.getAttribute('data-preset-modules')).toBe('mod-airway');

    // 4. Quay về Hôm nay, lúc bấm Hero "Ôn 10 câu hỏi" kho còn M = 0 -> KHÔNG mở Workbench, làm mới số và báo ngắn.
    await clickButton('header.top-nav button[aria-label="Hôm nay"]');
    const callsBeforeZero = mockedApi.dashboardGetSnapshot.mock.calls.length;
    mockedApi.dashboardGetSnapshot.mockResolvedValueOnce(refreshedSnap);
    mockedApi.qbankCountMatchingQuestions.mockResolvedValueOnce({
      matchedCount: 0,
      asOfEpochMs: 1_765_324_800_000,
    });
    await clickButton('[data-testid="dash-cta-mcq-due"]');
    expect(container!.querySelector('[data-testid="mock-workbench"]')).toBeNull();
    expect(container!.querySelector('[data-testid="dashboard-view"]')).not.toBeNull();
    expect(mockedApi.dashboardGetSnapshot.mock.calls.length).toBeGreaterThan(callsBeforeZero);
    expect(container!.textContent).toContain('4 mục cần ôn');
    expect(
      Array.from(container!.querySelectorAll('[role="status"]'), (el) => el.textContent).join(' '),
    ).toContain('Hiện không còn câu phù hợp');
  });

  it('tín hiệu đổi dữ liệu chung (M6, M7): QBank, Drive/ZIP sync, Thẻ ghi nhớ và gộp một nhịp', async () => {
    vi.stubGlobal('innerWidth', 1280);
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');

    const base = makeAppSmokeSnapshot();
    const snap1 = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 10, flashcardDueCount: 5, totalDueCount: 15 },
      osce: { dueCount: 1, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };
    const snapAfterQbank = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 18, flashcardDueCount: 5, totalDueCount: 23 },
      osce: { dueCount: 1, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };
    const snapAfterZipSync = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 22, flashcardDueCount: 8, totalDueCount: 30 },
      osce: { dueCount: 3, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };
    const snapAfterCoalesced = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 7, flashcardDueCount: 3, totalDueCount: 10 },
      osce: { dueCount: 0, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };

    const badgeMap = () =>
      Object.fromEntries(
        Array.from(container!.querySelectorAll('.top-nav-link'), (btn) => [
          btn.querySelector('.top-nav-label')?.textContent ?? '',
          btn.querySelector('.top-nav-badge')?.textContent ?? null,
        ]),
      );

    mockedApi.dashboardGetSnapshot.mockReset();
    mockedApi.dashboardGetSnapshot.mockResolvedValue(snap1);
    await act(async () => {
      root!.render(<App />);
    });
    expect(badgeMap()).toMatchObject({ 'Bàn học': '10', 'Thẻ ghi nhớ': '5', OSCE: '1' });

    // M7: onDueCountChange trên FlashcardsView cập nhật ngay huy hiệu Thẻ ghi nhớ (9 -> xóa khi 0).
    await clickButton('header.top-nav button[aria-label^="Thẻ ghi nhớ"]');
    await clickButton('[data-testid="mock-flashcards"] button:nth-of-type(1)'); // mock-fc-due-9
    expect(badgeMap()['Thẻ ghi nhớ']).toBe('9');
    await clickButton('[data-testid="mock-flashcards"] button:nth-of-type(2)'); // mock-fc-due-0
    expect(badgeMap()['Thẻ ghi nhớ']).toBeNull();

    // Gộp nhiều tín hiệu đổi dữ liệu trong cùng một nhịp thành đúng 1 lần gọi dashboardGetSnapshot.
    const callsBeforeBurst = mockedApi.dashboardGetSnapshot.mock.calls.length;
    mockedApi.dashboardGetSnapshot.mockResolvedValueOnce(snapAfterCoalesced);
    await act(async () => {
      const fcChangeBtn = container!.querySelector<HTMLButtonElement>(
        '[data-testid="mock-flashcards"] button:nth-of-type(3)',
      )!;
      fcChangeBtn.click();
      fcChangeBtn.click();
      fcChangeBtn.click();
    });
    expect(mockedApi.dashboardGetSnapshot.mock.calls.length).toBe(callsBeforeBurst + 1);
    expect(badgeMap()).toMatchObject({ 'Bàn học': '7', 'Thẻ ghi nhớ': '3', OSCE: null });

    // M6: Nhập QBank ở Cài đặt desktop (cause='qbank') phải làm mới navBadges.
    await clickButton('header.top-nav button[aria-label="Cài đặt"]');
    await clickButton('#settings-tab-content');
    mockedApi.dashboardGetSnapshot.mockResolvedValueOnce(snapAfterQbank);
    mockedApi.qbankPickGmhsZipWindows.mockResolvedValueOnce('D:\\qbank-m6.zip');
    mockedApi.qbankImportGmhsZip.mockResolvedValueOnce({
      runId: 'm6',
      releaseId: 2,
      catalogId: 'GMHS',
      catalogVersion: 2,
      replay: false,
      newCount: 8,
      changedCount: 0,
      unchangedCount: 0,
      svgAssetCount: 0,
      srsCardsReset: 0,
    });
    await clickButton('[aria-label="Nhập bộ đề GMHS"] .ash-btn[data-variant="ghost"]');
    await clickButton('[aria-label="Nhập bộ đề GMHS"] .ash-btn[data-variant="primary"]');
    expect(badgeMap()).toMatchObject({ 'Bàn học': '18', 'Thẻ ghi nhớ': '5', OSCE: '1' });

    // Major-2: Nhập gói đồng bộ ZIP (cause=undefined) ở Cài đặt phải làm mới navBadges.
    await clickButton('#settings-tab-sync');
    await clickButton('[aria-controls="settings-sync-zip"]');
    mockedApi.dashboardGetSnapshot.mockResolvedValueOnce(snapAfterZipSync);
    mockedApi.syncImportLocalZip.mockResolvedValueOnce({
      envelopesProcessed: 1,
      eventsApplied: 4,
      eventsSkipped: 0,
      eventsDeferred: 0,
      blobsImported: 0,
      fsrsCardsReplayed: 3,
      sessionsImported: 1,
    });
    await clickButton('[data-testid="sync-import-local-btn"]');
    expect(badgeMap()).toMatchObject({ 'Bàn học': '22', 'Thẻ ghi nhớ': '8', OSCE: '3' });
  });

  it('nhập QBank ở lớp phủ Cài đặt mobile 390px làm mới Hôm nay và huy hiệu mà vẫn giữ tab và vị trí cuộn', async () => {
    vi.stubGlobal('innerWidth', 390);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 16');

    const base = makeAppSmokeSnapshot();
    const snapBefore = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 6, flashcardDueCount: 2, totalDueCount: 8 },
      osce: { dueCount: 0, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
      modules: [
        {
          externalId: 'mod-airway',
          code: 1,
          name: 'Kiểm soát đường thở',
          orderIndex: 1,
          totalQuestions: 42,
          mastered: 10,
          learning: 12,
          needsReview: 5,
          unseen: 15,
          dueSrsCount: 6,
          attemptsCorrect: 15,
          attemptsTotal: 20,
          accuracyPercent: 75,
        },
      ],
    };
    const snapAfter = {
      ...snapBefore,
      queue: { ...base.queue, qbankDueCount: 11, flashcardDueCount: 2, totalDueCount: 13 },
      osce: { dueCount: 0, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };

    mockedApi.dashboardGetSnapshot.mockReset();
    mockedApi.dashboardGetSnapshot
      .mockResolvedValueOnce(snapBefore)
      .mockResolvedValueOnce(snapAfter);
    mockedApi.spikeGetRuntimeInfo.mockResolvedValue({
      platform: 'android',
      dataRoot: '/data/ash',
      booksDir: '/data/ash/books',
      maxCacheBytes: 64 * 1024 * 1024,
      maxOpenDocs: 2,
    });
    mockedApi.qbankPickAndImportGmhsZipAndroid.mockResolvedValueOnce({
      runId: 'mob-1',
      releaseId: 3,
      catalogId: 'GMHS',
      catalogVersion: 3,
      replay: false,
      newCount: 5,
      changedCount: 0,
      unchangedCount: 0,
      svgAssetCount: 0,
      srsCardsReset: 0,
    });

    await act(async () => {
      root!.render(<App />);
    });
    expect(container!.textContent).toContain('8 mục cần ôn');

    // Mở Sheet học phần mod-airway và cuộn .main-stage xuống 160px trước khi mở lớp phủ Cài đặt.
    await clickButton('[data-testid="dash-mod-card-mod-airway"]');
    const stage = container!.querySelector<HTMLElement>('.main-stage')!;
    stage.scrollTop = 160;
    stage.dispatchEvent(new Event('scroll'));

    await clickButton('.mobile-topbar [aria-label="Cài đặt"]');
    await clickButton('#settings-tab-content');
    await clickButton('[aria-label="Nhập bộ đề GMHS"] .ash-btn[data-variant="primary"]');
    await clickButton('dialog.settings-overlay [aria-label="Đóng Cài đặt"]');

    // Hôm nay và huy hiệu đã cập nhật sang 13/11, Sheet học phần đang mở và scrollTop=160 được giữ nguyên.
    expect(mockedApi.dashboardGetSnapshot).toHaveBeenCalledTimes(2);
    expect(container!.textContent).toContain('13 mục cần ôn');
    expect(container!.querySelector('[data-testid="dash-module-mod-airway"]')).not.toBeNull();
    expect(stage.scrollTop).toBe(160);
    expect(
      container!.querySelector('nav.floating-pill button[aria-label="Học 11 đến hạn, Bàn học"] .pill-tab-badge')?.textContent,
    ).toBe('11');
  });

  it('chặn bấm đúp khi qbankCountMatchingQuestions đang chờ (dashboardLaunchBusyRef) và làm mới huy hiệu ngay khi LibraryView/OSCE đổi dữ liệu', async () => {
    vi.stubGlobal('innerWidth', 1280);
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');

    const base = makeAppSmokeSnapshot();
    const snapInit = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 10, flashcardDueCount: 4, totalDueCount: 14 },
      osce: { dueCount: 1, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };
    const snapAfterLibCard = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 10, flashcardDueCount: 5, totalDueCount: 15 },
      osce: { dueCount: 1, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };
    const snapAfterOsceSchedule = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 10, flashcardDueCount: 5, totalDueCount: 15 },
      osce: { dueCount: 2, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
    };

    const badgeMap = () =>
      Object.fromEntries(
        Array.from(container!.querySelectorAll('.top-nav-link'), (btn) => [
          btn.querySelector('.top-nav-label')?.textContent ?? '',
          btn.querySelector('.top-nav-badge')?.textContent ?? null,
        ]),
      );

    mockedApi.dashboardGetSnapshot.mockReset();
    mockedApi.dashboardGetSnapshot.mockResolvedValue(snapInit);

    let resolvePendingCount!: (v: { matchedCount: number; asOfEpochMs: number }) => void;
    mockedApi.qbankCountMatchingQuestions.mockReset();
    mockedApi.qbankCountMatchingQuestions.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePendingCount = resolve;
        }),
    );

    await act(async () => {
      root!.render(<App />);
    });
    expect(badgeMap()).toMatchObject({ 'Bàn học': '10', 'Thẻ ghi nhớ': '4', OSCE: '1' });

    // 1. Bấm đúp nút Hero khi qbankCountMatchingQuestions chưa trả về -> chỉ gọi IPC đếm 1 lần và mở đúng 1 phiên.
    await act(async () => {
      const btn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-mcq-due"]')!;
      btn.click();
      btn.click();
    });
    expect(mockedApi.qbankCountMatchingQuestions).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[data-testid="mock-workbench"]')).toBeNull();

    await act(async () => {
      resolvePendingCount({ matchedCount: 10, asOfEpochMs: 1_765_324_800_000 });
    });
    const wb = container!.querySelector('[data-testid="mock-workbench"]')!;
    expect(wb).not.toBeNull();
    expect(wb.getAttribute('data-preset-limit')).toBe('10');

    // 2. Tạo thẻ Cloze từ đoạn tô trong LibraryView -> gọi notifyDataChanged cập nhật ngay huy hiệu Thẻ ghi nhớ (4 -> 5).
    await clickButton('header.top-nav button[aria-label^="Thư viện"]');
    mockedApi.dashboardGetSnapshot.mockResolvedValueOnce(snapAfterLibCard);
    await clickButton('[data-testid="mock-library-cloze-saved"]');
    expect(badgeMap()).toMatchObject({ 'Bàn học': '10', 'Thẻ ghi nhớ': '5', OSCE: '1' });

    // 3. Sửa lịch ôn mục OSCE trong Resources -> gọi notifyDataChanged cập nhật ngay huy hiệu OSCE (1 -> 2).
    const osceBody = create('osce').payload;
    osceBody.title = 'Trạm OSCE huy hiệu';
    let osceDue: number | null = null;
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'resource_list') {
        return {
          items: [
            {
              itemId: 'osce-badge-1',
              kind: 'osce',
              title: osceBody.title,
              builtin: false,
              saved: false,
              due: osceDue,
              last: null,
              conflict: false,
              source: 'QA',
            },
          ],
          total: 1,
          drafts: [],
          pending: 0,
          packErrors: [],
        };
      }
      if (cmd === 'resource_get') {
        return {
          itemId: 'osce-badge-1',
          due: osceDue,
          heads: [{ revisionId: 'r1', updated: 1000, payload: osceBody }],
          notes: [],
          history: [],
        };
      }
      if (cmd === 'resource_schedule') {
        osceDue = Date.now() - 1000;
        return undefined;
      }
      return undefined;
    });

    await clickButton('header.top-nav button[aria-label^="OSCE"]');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });
    const osceEntry = container!.querySelector<HTMLButtonElement>('.rs-entry')!;
    expect(osceEntry).not.toBeNull();
    await act(async () => {
      osceEntry.click();
    });
    mockedApi.dashboardGetSnapshot.mockResolvedValueOnce(snapAfterOsceSchedule);
    const scheduleBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.trim() === 'Đưa vào lịch ôn',
    )!;
    expect(scheduleBtn).toBeDefined();
    await act(async () => {
      scheduleBtn.click();
    });
    expect(badgeMap()).toMatchObject({ 'Bàn học': '10', 'Thẻ ghi nhớ': '5', OSCE: '2' });
  });

  it('nộp Thi thử xong (sessionActive vẫn true ở màn Xem lại) gỡ kẹt dashboardExamInProgress và cập nhật ngay huy hiệu thanh ngang', async () => {
    vi.stubGlobal('innerWidth', 1280);
    const base = makeAppSmokeSnapshot();
    const examSnap = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 10, flashcardDueCount: 4, totalDueCount: 14 },
      osce: { dueCount: 1, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
      resumableSessions: [
        {
          id: 'sess-exam-live',
          mode: 'exam' as const,
          status: 'inProgress' as const,
          title: 'Thi thử GMHS',
          answeredCount: 3,
          totalItems: 10,
          currentItemOrdinal: 4,
          remainingMs: 300_000,
          updatedAtUtc: '2026-12-22T01:00:00Z',
        },
      ],
    };
    const afterSubmitSnap = {
      ...base,
      queue: { ...base.queue, qbankDueCount: 7, flashcardDueCount: 4, totalDueCount: 11 },
      osce: { dueCount: 1, scheduledCount: 0, inProgressCount: 0, nextTarget: null },
      resumableSessions: [],
    };
    const afterTutorSnap = {
      ...afterSubmitSnap,
      queue: { ...afterSubmitSnap.queue, qbankDueCount: 6, totalDueCount: 10 },
    };

    const badgeMap = () =>
      Object.fromEntries(
        Array.from(container!.querySelectorAll('.top-nav-link'), (btn) => [
          btn.querySelector('.top-nav-label')?.textContent ?? '',
          btn.querySelector('.top-nav-badge')?.textContent ?? null,
        ]),
      );

    mockedApi.dashboardGetSnapshot.mockReset();
    mockedApi.dashboardGetSnapshot.mockResolvedValueOnce(examSnap);
    mockedApi.studyListSessions.mockResolvedValue([]);

    await act(async () => {
      root!.render(<App />);
    });

    // Trên Hôm nay khi đang có phiên Thi thử: huy hiệu ẩn (dashboardExamInProgress = true).
    expect(badgeMap()).toMatchObject({ 'Bàn học': null, 'Thẻ ghi nhớ': null, OSCE: null });

    // Mở tiếp Thi thử từ Hôm nay -> Workbench vào trạng thái thi tập trung.
    await clickButton('[data-testid="dash-cta-resume-exam"]');
    expect(container!.querySelector('[data-testid="mock-workbench"]')).not.toBeNull();
    await act(async () => {
      Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === 'mock-session-active-on',
      )!.click();
      Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === 'mock-exam-focus-on',
      )!.click();
    });
    expect(badgeMap()).toMatchObject({ 'Bàn học': null, 'Thẻ ghi nhớ': null, OSCE: null });

    // Nộp bài thi: isExamFocused về false nhưng sessionActive VẪN true (đang ở màn Kết quả/Xem lại).
    mockedApi.dashboardGetSnapshot.mockResolvedValueOnce(afterSubmitSnap);
    await act(async () => {
      Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === 'mock-exam-focus-off',
      )!.click();
    });
    expect(badgeMap()).toMatchObject({ 'Bàn học': '7', 'Thẻ ghi nhớ': '4', OSCE: '1' });

    // Chấm câu / ghi đè FSRS ngay trong phiên (sessionActive vẫn true) -> huy hiệu đổi ngay.
    mockedApi.dashboardGetSnapshot.mockResolvedValueOnce(afterTutorSnap);
    await act(async () => {
      Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent === 'mock-wb-data-changed',
      )!.click();
    });
    expect(badgeMap()).toMatchObject({ 'Bàn học': '6', 'Thẻ ghi nhớ': '4', OSCE: '1' });
  });

  it('RM-16d3 · CommandPalette, ConfirmDialog và App dùng họ .ash-btn, bỏ min-h-12/style tĩnh và không dùng md:min-h-*', async () => {
    // 1. Màn lỗi kiểm tra phiên thi ở App.tsx dùng .ash-btn + min-h-touch (không còn secondary-btn / min-h-12).
    vi.mocked(isTauri).mockReturnValue(true);
    mockedApi.studyListSessions.mockRejectedValueOnce(new Error('DB busy'));
    try {
      await act(async () => { root!.render(<App />); });
      const retryExamBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button'))
        .find(b => b.textContent?.trim() === 'Thử lại')!;
      expect(retryExamBtn).toBeTruthy();
      expect(retryExamBtn.classList.contains('ash-btn')).toBe(true);
      expect(retryExamBtn.classList.contains('min-h-touch')).toBe(true);
      expect(retryExamBtn.dataset.variant).toBe('secondary');
      expect(retryExamBtn.className).not.toMatch(/\b(?:primary|secondary|ghost|icon|segmented)-btn\b|min-h-12|md:min-h-|disabled:opacity-/);
    } finally {
      vi.mocked(isTauri).mockReturnValue(false);
    }

    // 2. CommandPalette: input dùng min-h-touch, nút dùng .ash-btn, <= 1 nút primary, 0 style tĩnh.
    mockedApi.libraryListBooks.mockResolvedValue([]);
    mockedApi.resourceSearch.mockResolvedValue([]);
    mockedApi.srsGetQueueCounts.mockResolvedValue({
      qbankDueCount: 0,
      flashcardDueCount: 0,
      totalDueCount: 0,
      qbankTotalCount: 0,
      flashcardTotalCount: 0,
      suspendedCount: 0,
    });
    mockedApi.qbankSearchFts.mockRejectedValueOnce(new Error('FTS fail'));
    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={true}
          onClose={vi.fn()}
          onOpenQuestion={vi.fn()}
          onOpenBook={vi.fn()}
          onSelectSection={vi.fn()}
          onOpenContentSettings={vi.fn()}
          theme="dark"
          serifReading={false}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
        />,
      );
    });
    const dialog = container!.querySelector<HTMLDialogElement>('dialog.cmd-dialog')!;
    const input = dialog.querySelector<HTMLInputElement>('#cmdSearchInput')!;
    expect(input.classList.contains('min-h-touch')).toBe(true);
    expect(input.classList.contains('min-h-12')).toBe(false);
    expect(dialog.querySelectorAll('[style]')).toHaveLength(0);

    // Gõ truy vấn lỗi -> hiện nút Xóa truy vấn + Đóng + Thử lại đều là .ash-btn.
    vi.useFakeTimers();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'propofol');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(180); });
    const clearBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Xóa truy vấn"]')!;
    const closeBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Đóng bảng lệnh nhanh"]')!;
    const retryBtn = dialog.querySelector<HTMLButtonElement>('.cmd-error button')!;
    for (const btn of [clearBtn, closeBtn, retryBtn]) {
      expect(btn.classList.contains('ash-btn')).toBe(true);
      expect(btn.className).not.toMatch(/\b(?:primary|secondary|ghost|icon|segmented)-btn\b|disabled:opacity-|md:min-h-/);
    }
    expect(clearBtn.dataset.size).toBe('icon');
    expect(closeBtn.dataset.size).toBe('icon');
    expect(retryBtn.dataset.variant).toBe('secondary');

    // Kho trống + không có kết quả -> nút primary duy nhất là "Thêm bộ câu hỏi",
    // và #cmd-results[role="listbox"] không chứa .cmd-empty hay button ngoài role="option" (WCAG 1.3.1).
    mockedApi.qbankSearchFts.mockResolvedValueOnce([]);
    await act(async () => { retryBtn.click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(180); });
    const listbox = dialog.querySelector<HTMLElement>('#cmd-results[role="listbox"]')!;
    expect(listbox).not.toBeNull();
    expect(listbox.children).toHaveLength(0);
    const emptyState = dialog.querySelector<HTMLElement>('.cmd-empty')!;
    expect(emptyState).not.toBeNull();
    expect(listbox.contains(emptyState)).toBe(false);
    const primaries = dialog.querySelectorAll<HTMLButtonElement>('.ash-btn[data-variant="primary"]');
    expect(primaries).toHaveLength(1);
    expect(primaries[0].textContent?.trim()).toBe('Thêm bộ câu hỏi');
    expect(listbox.contains(primaries[0])).toBe(false);
    vi.useRealTimers();

    // 3. ConfirmDialog dùng .ash-btn + min-h-touch + data-confirm (0 lớp cũ), mặc định danger và hỗ trợ variant="primary".
    let confirmFn!: ReturnType<typeof useConfirm>;
    function ProbeConfirm() {
      confirmFn = useConfirm();
      return null;
    }
    await act(async () => { root!.render(<ProbeConfirm />); });
    let resolved: boolean | undefined;
    await act(async () => {
      void confirmFn({ title: 'Xóa mục?', message: 'Sẽ mất dữ liệu.', accept: 'Xóa', cancel: 'Hủy' })
        .then((v: boolean) => { resolved = v; });
    });
    const confirmDlg = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
    const cancelBtn = confirmDlg.querySelector<HTMLButtonElement>('[data-confirm="cancel"]')!;
    const acceptBtn = confirmDlg.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!;
    expect(cancelBtn.classList.contains('ash-btn')).toBe(true);
    expect(cancelBtn.classList.contains('min-h-touch')).toBe(true);
    expect(cancelBtn.dataset.variant).toBe('secondary');
    expect(cancelBtn.className).not.toMatch(/\b(?:primary|secondary|ghost|icon|segmented)-btn\b/);
    expect(acceptBtn.classList.contains('ash-btn')).toBe(true);
    expect(acceptBtn.classList.contains('min-h-touch')).toBe(true);
    expect(acceptBtn.dataset.variant).toBe('danger');
    expect(acceptBtn.className).not.toMatch(/\b(?:primary|secondary|ghost|icon|segmented)-btn\b/);
    await act(async () => { cancelBtn.click(); });
    expect(resolved).toBe(false);

    // Xác nhận không hủy dữ liệu (Nộp bài / Lưu và rời) dùng variant="primary".
    let resolvedPrimary: boolean | undefined;
    await act(async () => {
      void confirmFn({ title: 'Nộp bài thi?', message: 'Xác nhận nộp.', accept: 'Xác nhận nộp bài', variant: 'primary' })
        .then((v: boolean) => { resolvedPrimary = v; });
    });
    const confirmPrimaryDlg = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
    const acceptPrimaryBtn = confirmPrimaryDlg.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!;
    expect(acceptPrimaryBtn.dataset.variant).toBe('primary');
    expect(acceptPrimaryBtn.classList.contains('min-h-touch')).toBe(true);
    expect(acceptPrimaryBtn.className).not.toMatch(/\b(?:primary|secondary|ghost|icon|segmented)-btn\b/);
    await act(async () => { acceptPrimaryBtn.click(); });
    expect(resolvedPrimary).toBe(true);
  });

  it('RM-21 (#248) · bảng route thống nhất tên chuẩn, rút gọn phone Học và bảng lệnh vẫn tìm ra tên cũ', async () => {
    const onSelectSection = vi.fn();
    await act(async () => {
      root!.render(
        <CommandPalette
          isOpen={true}
          onClose={vi.fn()}
          onSelectSection={onSelectSection}
          onOpenBook={vi.fn()}
          onOpenQuestion={vi.fn()}
          onToggleTheme={vi.fn()}
          onToggleSerif={vi.fn()}
          theme="dark"
          serifReading={false}
        />,
      );
    });
    const navOptions = () =>
      Array.from(container!.querySelectorAll<HTMLButtonElement>('#cmd-results button[role="option"]')).map(
        (b) => ({
          title: b.querySelector('.cmd-row-title')?.textContent?.trim(),
          meta: b.querySelector('.keycap')?.textContent?.trim(),
        }),
      );
    const initial = navOptions();
    expect(initial.map((r) => r.title)).toEqual(
      expect.arrayContaining(['Hôm nay', 'Bàn học', 'Thư viện', 'Thẻ ghi nhớ', 'OSCE', 'Sổ tay', 'Cài đặt']),
    );
    expect(initial.some((r) => r.title === 'Luyện câu hỏi' || r.title === 'Thư viện PDF' || r.title === 'Cài đặt & Đồng bộ')).toBe(false);
    expect(initial.find((r) => r.title === 'OSCE')?.meta).toBeUndefined();
    expect(initial.find((r) => r.title === 'Sổ tay')?.meta).toBeUndefined();

    const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
    const setSearch = async (val: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, val);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };

    for (const [legacyQuery, expectedTitle] of [
      ['kệ sách', 'Thư viện'],
      ['tủ sách', 'Thư viện'],
      ['thư viện pdf', 'Thư viện'],
      ['luyện câu hỏi', 'Bàn học'],
      ['học liệu', 'OSCE'],
      ['tra thuốc', 'Sổ tay'],
      ['cài đặt & đồng bộ', 'Cài đặt'],
    ] as const) {
      await setSearch(legacyQuery);
      expect(navOptions().some((r) => r.title === expectedTitle), `Tìm "${legacyQuery}" phải ra "${expectedTitle}"`).toBe(true);
    }
  });

  it('Android SAF recreate (#324) · lấy thông báo một lần sau khi sẵn sàng ở màn thường và màn Cứu hộ, không tự ẩn', async () => {
    vi.useFakeTimers();
    try {
      // 1) Màn thường: đọc đúng 1 lần khi sẵn sàng, hiện banner role=alert, không tự tắt sau 15 giây, đóng được bằng nút Đóng.
      mockedApi.androidTakePendingSafNotice.mockResolvedValueOnce('backup_restore');
      await act(async () => {
        root!.render(<App />);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockedApi.androidTakePendingSafNotice).toHaveBeenCalledTimes(1);
      const alert = container!.querySelector<HTMLElement>('[data-testid="saf-interrupted-notice"]');
      expect(alert).not.toBeNull();
      expect(alert!.getAttribute('role')).toBe('alert');
      expect(alert!.textContent).toContain(
        'Chưa khôi phục gì. Android đã tải lại ứng dụng khi bạn đang chọn tệp. Hãy chọn lại tệp.',
      );

      await act(async () => {
        vi.advanceTimersByTime(15_000);
      });
      expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).not.toBeNull();

      await clickButton('[data-testid="saf-interrupted-notice"] button');
      expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();

      // 2) Khi ứng dụng quay lại tiền cảnh (focus) sau lúc trình chọn tệp đóng: kéo thông báo mới (vd: backup_export).
      mockedApi.androidTakePendingSafNotice.mockResolvedValueOnce('backup_export');
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
        await Promise.resolve();
        await Promise.resolve();
      });
      const exportAlert = container!.querySelector<HTMLElement>('[data-testid="saf-interrupted-notice"]');
      expect(exportAlert?.textContent).toContain('Tệp vừa tạo có thể trống và chưa phải bản sao lưu');

      // 3) Màn Cứu hộ (store locked): không kéo trước khi sẵn sàng; khi vào Cứu hộ sẽ tự kéo và hiện banner role=alert.
      await act(async () => {
        root!.unmount();
      });
      root = createRoot(container!);
      vi.mocked(isTauri).mockReturnValue(true);
      try {
        mockedApi.androidTakePendingSafNotice.mockClear();
        let rejectSessions!: (reason: unknown) => void;
        const sessionsPromise = new Promise<Awaited<ReturnType<typeof ashApi.studyListSessions>>>((_, reject) => {
          rejectSessions = reject;
        });
        mockedApi.studyListSessions.mockReturnValueOnce(sessionsPromise);
        mockedApi.androidTakePendingSafNotice.mockResolvedValueOnce('backup_restore');
        await act(async () => {
          root!.render(<App />);
        });
        expect(mockedApi.androidTakePendingSafNotice).not.toHaveBeenCalled();

        await act(async () => {
          rejectSessions('recovery_required:corrupt_live_database:none');
          await Promise.resolve();
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(container!.querySelector('[data-testid="app-rescue-mode"]')).not.toBeNull();
        const rescueAlert = container!.querySelector<HTMLElement>('[data-testid="saf-interrupted-notice"]');
        expect(rescueAlert?.getAttribute('role')).toBe('alert');
        expect(rescueAlert?.textContent).toContain('Chưa khôi phục gì.');

        // 4) examCheck đổi giữa chừng khi lệnh lấy thông báo 1 lần chưa về: không được bỏ câu báo đã lấy.
        await act(async () => {
          root!.unmount();
        });
        root = createRoot(container!);
        mockedApi.androidTakePendingSafNotice.mockClear();
        mockedApi.studyListSessions.mockRejectedValueOnce(new Error('transient_check_fail'));
        let resolveNotice!: (value: string | null) => void;
        const pendingNotice = new Promise<string | null>((resolve) => {
          resolveNotice = resolve;
        });
        mockedApi.androidTakePendingSafNotice
          .mockReturnValueOnce(pendingNotice)
          .mockResolvedValue(null);
        await act(async () => {
          root!.render(<App />);
        });
        await act(async () => {
          await Promise.resolve();
          await Promise.resolve();
        });
        // Đã gọi lấy thông báo ở trạng thái failed và đang chờ trả về.
        expect(mockedApi.androidTakePendingSafNotice).toHaveBeenCalledTimes(1);
        const retryBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
          (b) => b.textContent?.trim() === 'Thử lại',
        )!;
        expect(retryBtn).toBeDefined();
        // Bấm Thử lại -> examCheck đổi failed -> checking -> ready làm effect chạy lại trong lúc pendingNotice chưa về.
        mockedApi.studyListSessions.mockResolvedValueOnce([]);
        await act(async () => {
          retryBtn.click();
          await Promise.resolve();
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(container!.querySelector('[data-testid="dashboard-view"]')).not.toBeNull();
        expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();

        await act(async () => {
          resolveNotice('backup_restore');
          await Promise.resolve();
          await Promise.resolve();
        });
        const lateAlerts = container!.querySelectorAll<HTMLElement>('[data-testid="saf-interrupted-notice"]');
        expect(lateAlerts.length).toBe(1);
        expect(lateAlerts[0].getAttribute('role')).toBe('alert');
        expect(lateAlerts[0].textContent).toContain(
          'Chưa khôi phục gì. Android đã tải lại ứng dụng khi bạn đang chọn tệp. Hãy chọn lại tệp.',
        );
      } finally {
        vi.mocked(isTauri).mockReturnValue(false);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('từ Sổ tay (handbook) mở thuốc hoặc trạm OSCE qua Ctrl+K không bị hủy resource_get do đổi mode đồng thời', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('innerWidth', 1280);
      mockedApi.dashboardGetSnapshot.mockResolvedValue(makeAppSmokeSnapshot());
      mockedApi.studyListSessions.mockResolvedValue([]);
      mockedApi.qbankSearchFts.mockResolvedValue([]);
      mockedApi.resourceSearch.mockResolvedValue([
        {
          id: 'drug-propofol',
          kind: 'drug',
          title: 'Propofol · 10 mg/mL',
          scope: 'Thuốc mê tĩnh mạch',
          tags: ['PRO'],
          origin: 'r1',
        },
        {
          id: 'osce-das',
          kind: 'osce',
          title: 'DAS 2025 · Đường thở khó',
          scope: 'Lưu đồ xử trí',
          tags: ['DAS'],
          origin: 'r1',
        },
      ]);

      const propofolPayload = create('drug').payload;
      propofolPayload.title = 'Propofol · 10 mg/mL';
      const dasPayload = create('osce').payload;
      dasPayload.title = 'DAS 2025 · Đường thở khó';

      const ipc = vi.mocked(invoke);
      ipc.mockImplementation(async (op, args) => {
        if (op === 'resource_list') {
          return { items: [], total: 0, drafts: [], pending: 0, packErrors: [] };
        }
        if (op === 'resource_get') {
          const { request } = args as { request: { itemId: string } };
          await Promise.resolve();
          if (request.itemId === 'drug-propofol') {
            return {
              itemId: 'drug-propofol',
              due: null,
              history: [],
              notes: [],
              heads: [{ revisionId: 'rev-pro', updated: 1, deleted: false, payload: propofolPayload }],
            };
          }
          return {
            itemId: 'osce-das',
            due: null,
            history: [],
            notes: [],
            heads: [{ revisionId: 'rev-das', updated: 1, deleted: false, payload: dasPayload }],
          };
        }
        return undefined;
      });

      try {
        await act(async () => {
          root!.render(<App />);
        });

        // Chuyển sang Sổ tay (activeSection === 'handbook')
        await clickButton('header.top-nav button[aria-label^="Sổ tay"]');
        expect(
          container!.querySelector('header.top-nav button[aria-label^="Sổ tay"]')?.getAttribute('aria-current'),
        ).toBe('page');

        // Mở Ctrl+K từ Sổ tay và chọn Propofol
        await clickButton('button[aria-label="Mở bảng lệnh nhanh · Ctrl+K"]');
        const input = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'propofol');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(150);
        });
        const propofolOption = Array.from(container!.querySelectorAll<HTMLButtonElement>('button[role="option"]')).find(
          (b) => b.textContent?.includes('Propofol · 10 mg/mL'),
        )!;
        expect(propofolOption).toBeDefined();
        await act(async () => {
          propofolOption.click();
          await Promise.resolve();
          await Promise.resolve();
        });

        expect(container!.querySelector('.rs-article-heading h2')?.textContent).toBe('Propofol · 10 mg/mL');
        expect(
          container!.querySelector('header.top-nav button[aria-label^="Sổ tay"]')?.getAttribute('aria-current'),
        ).toBe('page');

        // Tiếp tục mở Ctrl+K từ Sổ tay và chọn trạm OSCE -> mở đúng trạm và đồng bộ về tab OSCE
        await clickButton('button[aria-label="Mở bảng lệnh nhanh · Ctrl+K"]');
        const input2 = container!.querySelector<HTMLInputElement>('#cmdSearchInput')!;
        await act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input2, 'das');
          input2.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(150);
        });
        const dasOption = Array.from(container!.querySelectorAll<HTMLButtonElement>('button[role="option"]')).find(
          (b) => b.textContent?.includes('DAS 2025 · Đường thở khó'),
        )!;
        expect(dasOption).toBeDefined();
        await act(async () => {
          dasOption.click();
          await Promise.resolve();
          await Promise.resolve();
        });

        expect(container!.querySelector('.rs-article-heading h2')?.textContent).toBe('DAS 2025 · Đường thở khó');
        expect(
          container!.querySelector('header.top-nav button[aria-label^="OSCE"]')?.getAttribute('aria-current'),
        ).toBe('page');
      } finally {
        ipc.mockResolvedValue(undefined);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
