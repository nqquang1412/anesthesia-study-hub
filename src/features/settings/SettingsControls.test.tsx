import { invoke } from '@tauri-apps/api/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RestorePreflightDialog } from './RestorePreflightDialog';
import { SettingsView } from './SettingsView';
import { UiPrefsContext } from '../../lib/uiPrefs';
import type { RestorePreflightDto } from '../../lib/tauriApi';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

let platform: 'windows' | 'android' = 'windows';
let builtinInfo: { status: 'unavailable' | 'available' | 'installed' | 'conflict'; questionCount: number; sha256: string | null } = {
  status: 'unavailable',
  questionCount: 0,
  sha256: null,
};
let container: HTMLDivElement;
let root: Root;

const preflightSample: RestorePreflightDto = {
  token: 'tok-rm16a',
  sourceKind: 'internalBackup',
  sourceFileName: 'ash_backup_auto_20261222T010000_000Z.zip',
  displayName: 'ash_backup_auto_20261222T010000_000Z.zip',
  archiveSha256: 'a'.repeat(64),
  archiveBytes: 24_576,
  totalExpandedBytes: 49_152,
  ttlSeconds: 300,
  createdAtUtc: '2026-12-22T01:00:00Z',
  schemaVersion: 1,
  includesPdfs: false,
  fileCount: 4,
  pdfFileCount: 0,
  mediaFileCount: 1,
  liveStoreUnavailable: false,
  isLiveStoreEmpty: false,
  requiresOverwriteAck: true,
  rescueCopyRequired: false,
  preRestoreWillIncludePdfs: false,
  requiredDiskBytes: 65_536,
  availableDiskBytes: 1_073_741_824,
  insufficientDiskSpace: false,
  liveCounts: { questionCount: 120, flashcardCount: 15, srsReviewCount: 30, bookCount: 2, hasInProgressExam: false },
  backupCounts: { questionCount: 120, flashcardCount: 14, srsReviewCount: 28, bookCount: 2, hasInProgressExam: false },
  livePendingSyncOutboxCount: 1,
  livePendingResourceOutboxCount: 0,
  liveOpenTutorOrPracticeCount: 0,
  liveResourceDraftCount: 0,
  pdfsRemovedOnRestoreCount: 0,
  pdfsOverwrittenOnRestoreCount: 0,
  backupBooksMissingPdfOnDeviceCount: 0,
  backupBooksMismatchedPdfOnDeviceCount: 0,
};

const VIETNAMESE_DIACRITIC_RE = /[À-ÃÈ-ÊÌ-ÍÒ-ÕÙ-ÚÝà-ãè-êì-íò-õù-úýĂăĐđĨĩŨũƠơƯưẠ-ỹ\u0300-\u0303\u0306\u0309\u031B\u0323]/;

function assertCleanSettingsDom(scope: ParentNode) {
  expect(scope.querySelectorAll('.settings-btn-primary, .settings-btn-secondary, .settings-btn-ghost, .settings-seg-btn, .settings-segmented')).toHaveLength(0);
  expect(scope.querySelectorAll('[style]')).toHaveLength(0);
  for (const el of scope.querySelectorAll('[class]')) {
    const cls = el.getAttribute('class') ?? '';
    expect(cls).not.toMatch(/\bmin-h-(?:12|\[48px\])\b/);
    expect(cls).not.toMatch(/\btext-(?:\[10px\]|\[11px\]|xs|sm|base|lg|xl|2xl)\b/);
    expect(cls).not.toMatch(/\bfont-(?:bold|extrabold|black)\b/);
  }
  for (const monoEl of scope.querySelectorAll('.font-mono, .mono')) {
    const text = (monoEl.textContent ?? '').trim();
    expect(text, `Phần tử font-mono không được chứa chữ tiếng Việt có dấu: "${text}"`).not.toMatch(VIETNAMESE_DIACRITIC_RE);
  }
}

beforeEach(() => {
  platform = 'windows';
  builtinInfo = { status: 'unavailable', questionCount: 0, sha256: null };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.mocked(invoke).mockReset().mockImplementation(async <T,>(cmd: string) => {
    switch (cmd) {
      case 'spike_get_runtime_info':
        return { platform, dataRoot: 'D:\\data', booksDir: 'D:\\data\\books', maxCacheBytes: 1024, maxOpenDocs: 2 } as T;
      case 'spike_get_pdf_metrics':
        return { open_doc_count: 0, tile_cache_bytes: 0, tile_cache_entries: 0 } as T;
      case 'knowledge_get_stats':
        return { uniqueTermCount: 10, evidenceCount: 20, buildMs: 5 } as T;
      case 'qbank_get_stats':
        return { sourceCount: 1, releaseCount: 1, moduleCount: 3, lessonCount: 12, questionCount: 120, caseCount: 2, svgAssetCount: 4 } as T;
      case 'gmhs_builtin_qbank_info':
        return builtinInfo as T;
      case 'library_list_books':
        return [
          { id: 'b1', title: 'Miller Local', pageCount: 100, fileSizeBytes: 1024, fileSha256: 'b'.repeat(64) },
          { id: 'b2', title: 'Stoelting Synced', pageCount: 80, fileSizeBytes: 2048, fileSha256: 'c'.repeat(64) },
        ] as T;
      case 'sync_drive_list_books':
        return [
          { driveFileId: 'drv-1', name: 'Barash Remote.pdf', sizeBytes: 4096, ashSha256: 'd'.repeat(64), modifiedTime: '2026-12-22T01:00:00Z' },
          { driveFileId: 'drv-2', name: 'Stoelting.pdf', sizeBytes: 2048, ashSha256: 'c'.repeat(64), modifiedTime: '2026-12-22T01:00:00Z' },
        ] as T;
      case 'backup_list_verified':
        return [{
          fileName: 'ash_backup_auto_20261222T010000_000Z.zip',
          createdAtUtc: '2026-12-22T01:00:00Z',
          archiveBytes: 24_576,
          includesPdfs: false,
          backupKind: 'auto',
        }] as T;
      case 'sync_get_status':
        return {
          syncStatus: 'ready',
          oauthConfigured: true,
          hasSealedToken: true,
          accountLabel: 'bs@example.test',
          driveFolderName: 'AnesthesiaStudyHub',
          pendingOutboxCount: 2,
          appliedEventsCount: 5,
          lastSuccessfulSyncMs: null,
          lastErrorCode: null,
        } as T;
      default:
        return null as T;
    }
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('RM-16a · Họ điều khiển dùng chung trên Cài đặt và Hộp khôi phục', () => {
  it('dùng .ash-btn/.ash-seg, 0 style nội tuyến, 0 lớp cũ và <= 1 nút chính mỗi vùng thẻ qua 4 tab', async () => {
    for (const tab of ['general', 'content', 'sync', 'diagnostics'] as const) {
      await act(async () => root.render(<SettingsView initialTab={tab} />));
      assertCleanSettingsDom(container);
      for (const card of container.querySelectorAll('.settings-group')) {
        const primaries = card.querySelectorAll('.ash-btn[data-variant="primary"]');
        expect(primaries.length, `Tab ${tab} vượt quá 1 nút chính trong .settings-group`).toBeLessThanOrEqual(1);
      }
    }

    // Kiểm cả 3 nhánh con của tab Đồng bộ & Sao lưu (Drive, Gói ZIP, Sao lưu).
    await act(async () => root.render(<SettingsView initialTab="sync" />));
    const segButtons = container.querySelectorAll<HTMLButtonElement>('.settings-sync-switch .ash-seg');
    expect(segButtons).toHaveLength(3);
    for (const seg of segButtons) {
      expect(seg.className).toContain('min-h-touch');
      await act(async () => seg.click());
      expect(seg.getAttribute('aria-checked')).toBe('true');
      assertCleanSettingsDom(container);
      for (const card of container.querySelectorAll('.settings-group')) {
        expect(card.querySelectorAll('.ash-btn[data-variant="primary"]').length).toBeLessThanOrEqual(1);
      }
    }
  });

  it('#272 · tab đang chọn tự cuộn vào giữa hàng và đánh dấu phía còn tab bị khuất', async () => {
    await act(async () => root.render(<SettingsView />));
    const list = container.querySelector<HTMLElement>('.settings-tabs')!;
    const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(list.dataset.more).toBeUndefined();

    let scrollLeft = 0;
    const define = (el: HTMLElement, values: Record<string, number>) => {
      for (const [name, value] of Object.entries(values)) Object.defineProperty(el, name, { configurable: true, value });
    };
    define(list, { clientWidth: 300, scrollWidth: 600 });
    Object.defineProperty(list, 'scrollLeft', {
      configurable: true,
      get: () => scrollLeft,
      set: (value: number) => { scrollLeft = Math.max(0, Math.min(300, value)); },
    });
    tabs.forEach((tab, index) => define(tab, { offsetLeft: index * 150, offsetWidth: 150 }));

    const press = (key: string) => act(async () => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });
    tabs[0].focus();
    await press('ArrowRight');
    expect([scrollLeft, list.dataset.more]).toEqual([75, 'both']);
    await press('End');
    expect([scrollLeft, list.dataset.more]).toEqual([300, 'start']);
    await press('Home');
    expect([scrollLeft, list.dataset.more]).toEqual([0, 'end']);

    // Người dùng tự vuốt hàng tab: dấu hiệu đổi theo, tab đang chọn giữ nguyên.
    scrollLeft = 120;
    await act(async () => { list.dispatchEvent(new Event('scroll')); });
    expect(list.dataset.more).toBe('both');
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');

    // Nhận tiêu điểm khi không dùng bàn phím thì giữ chỗ đang vuốt; dùng bàn phím thì đưa tab vào tầm nhìn.
    let keyboard = false;
    tabs[0].matches = (selector) =>
      selector === ':focus-visible' ? keyboard : Element.prototype.matches.call(tabs[0], selector);
    const refocus = () => act(async () => { tabs[0].blur(); tabs[0].focus(); });
    await refocus();
    expect(scrollLeft).toBe(120);
    keyboard = true;
    await refocus();
    expect([scrollLeft, list.dataset.more]).toEqual([0, 'end']);
  });

  it('hộp RestorePreflightDialog dùng .ash-btn, min-h-touch, 0 style nội tuyến và đúng 1 nút chính', async () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); });
    const close = vi.fn(function (this: HTMLDialogElement) { this.removeAttribute('open'); });
    HTMLDialogElement.prototype.showModal = showModal;
    HTMLDialogElement.prototype.close = close;

    await act(async () => root.render(
      <RestorePreflightDialog
        preflight={preflightSample}
        confirming={false}
        rechecking={false}
        confirmError="Kho đã thay đổi"
        recheckRequired={true}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
        onRecheckInternal={vi.fn()}
      />,
    ));

    assertCleanSettingsDom(container);
    const dialog = container.querySelector('dialog[data-testid="restore-preflight-dialog"]')!;
    expect(dialog.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(1);
    expect(dialog.querySelectorAll('.ash-btn[data-variant="secondary"]')).toHaveLength(2);
    for (const btn of dialog.querySelectorAll('.ash-btn')) {
      expect(btn.className).toContain('min-h-touch');
    }
    const ackLabel = dialog.querySelector('label');
    expect(ackLabel?.className).toContain('min-h-touch');
    expect(dialog.querySelector('[data-testid="restore-preflight-meta"]')?.textContent).toContain('24,0 KiB');
    expect(dialog.querySelector('[data-testid="restore-preflight-disk-info"]')?.textContent).toContain('64,0 KiB');
    expect(dialog.querySelector('[data-testid="restore-preflight-disk-info"]')?.textContent).toContain('1,00 GiB');

    await act(async () => root.render(
      <RestorePreflightDialog
        preflight={{ ...preflightSample, archiveBytes: 646_656 }}
        confirming={false}
        rechecking={false}
        confirmError={null}
        recheckRequired={false}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    ));
    expect(container.querySelector('[data-testid="restore-preflight-meta"]')?.textContent).toContain('631,5 KiB');
  });

  it('nhánh remoteBooks trong Đồng bộ Google Drive giữ sạch style/lớp cũ và chỉ còn 1 nút primary', async () => {
    await act(async () => root.render(<SettingsView initialTab="sync" />));
    const listBtn = container.querySelector<HTMLButtonElement>('[data-testid="sync-drive-list-books-btn"]')!;
    await act(async () => listBtn.click());

    expect(container.querySelector('[data-testid="drive-missing-on-drive"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="drive-missing-locally"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="drive-synced-books"]')).not.toBeNull();
    assertCleanSettingsDom(container);

    expect(container.querySelector('[data-testid="sync-drive-upload-missing-btn"]')?.getAttribute('data-variant')).toBe('secondary');
    expect(container.querySelector('[data-testid="sync-drive-download-missing-btn"]')?.getAttribute('data-variant')).toBe('secondary');

    const driveGroup = container.querySelector('#settings-sync-drive .settings-group')!;
    const primaries = driveGroup.querySelectorAll('.ash-btn[data-variant="primary"]');
    expect(primaries).toHaveLength(1);
    expect(primaries[0]?.getAttribute('data-testid')).toBe('sync-google-run-now-btn');
  });

  it.each(['windows', 'android'] as const)(
    'nhánh QBank đi kèm available trên %s chỉ giữ đúng 1 nút primary trong cùng .settings-group',
    async (targetPlatform) => {
      platform = targetPlatform;
      builtinInfo = { status: 'available', questionCount: 1234, sha256: 'a'.repeat(64) };
      await act(async () => root.render(<SettingsView initialTab="content" />));

      assertCleanSettingsDom(container);
      const importGroup = container.querySelector('section[aria-label="Nhập bộ đề GMHS"] .settings-group')!;
      const primaries = importGroup.querySelectorAll('.ash-btn[data-variant="primary"]');
      expect(primaries).toHaveLength(1);
      expect(primaries[0]?.id).toBe('settings-gmhs-builtin');

      const manualId = targetPlatform === 'windows' ? 'settings-gmhs-import' : 'settings-gmhs-saf';
      expect(importGroup.querySelector(`#${manualId}`)?.getAttribute('data-variant')).toBe('secondary');
    },
  );

  it('RM-17a · giữ font-mono cho mã SHA-256, đường dẫn và tên tệp sao lưu; áp .num cho số liệu tiếng Việt', async () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); });
    const close = vi.fn(function (this: HTMLDialogElement) { this.removeAttribute('open'); });
    HTMLDialogElement.prototype.showModal = showModal;
    HTMLDialogElement.prototype.close = close;

    // 1) Tab Học liệu: giữ font-mono trên ô đường dẫn .zip.
    await act(async () => root.render(<SettingsView initialTab="content" />));
    const zipInput = container.querySelector('#settings-gmhs-zip-input');
    expect(zipInput?.className).toContain('font-mono');
    assertCleanSettingsDom(container);

    // 2) Tab Chẩn đoán: đường dẫn dataRoot giữ font-mono, số liệu tiếng Việt không dùng font-mono.
    await act(async () => root.render(<SettingsView initialTab="diagnostics" />));
    const diagMonos = [...container.querySelectorAll('.font-mono')].map(el => el.textContent);
    expect(diagMonos).toContain('WINDOWS');
    expect(diagMonos).toContain('D:\\data');
    assertCleanSettingsDom(container);

    // 3) Tab Sao lưu: tên tệp backup giữ font-mono, nhãn dung lượng/tiếng Việt dùng .num.
    await act(async () => root.render(<SettingsView initialTab="sync" />));
    const backupSeg = container.querySelector<HTMLButtonElement>('[aria-controls="settings-sync-backup"]')!;
    await act(async () => backupSeg.click());
    const backupMonos = [...container.querySelectorAll('#settings-sync-backup .font-mono')].map(el => el.textContent);
    expect(backupMonos).toContain('ash_backup_auto_20261222T010000_000Z.zip');
    expect(container.querySelectorAll('#settings-sync-backup .num').length).toBeGreaterThanOrEqual(1);
    assertCleanSettingsDom(container);

    // 4) RestorePreflightDialog: giữ font-mono cho SHA-256 với break-all, bảng số liệu dùng text-label + .num, heading dùng text-title.
    await act(async () => root.render(
      <RestorePreflightDialog
        preflight={preflightSample}
        confirming={false}
        rechecking={false}
        confirmError={null}
        recheckRequired={false}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />,
    ));
    const dialog = container.querySelector('dialog[data-testid="restore-preflight-dialog"]')!;
    const heading = dialog.querySelector('h2')!;
    expect(heading.className).toContain('text-title');
    const shaCode = dialog.querySelector('code.font-mono')!;
    expect(shaCode.className).toContain('break-all');
    expect(shaCode.textContent).toBe(`${'a'.repeat(12)}…`);
    expect(dialog.querySelector('.preflight-table-wrap')?.className).toContain('text-label');
    expect(dialog.querySelector('.preflight-table-wrap')?.className).toContain('num');
    assertCleanSettingsDom(container);
  });

  it('RM-17a · RestorePreflightDialog giữ dạng <dl> ở 400–412 dp để không ngắt giữa từ và chuyển sang <table> từ 480 dp', async () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); });
    const close = vi.fn(function (this: HTMLDialogElement) { this.removeAttribute('open'); });
    HTMLDialogElement.prototype.showModal = showModal;
    HTMLDialogElement.prototype.close = close;
    const prevWidth = window.innerWidth;

    try {
      for (const width of [400, 412]) {
        vi.stubGlobal('innerWidth', width);
        await act(async () => root.render(
          <RestorePreflightDialog
            preflight={preflightSample}
            confirming={false}
            rechecking={false}
            confirmError={null}
            recheckRequired={false}
            onConfirm={vi.fn()}
            onCancel={vi.fn()}
          />,
        ));
        await act(async () => {
          window.dispatchEvent(new Event('resize'));
        });
        const dialog = container.querySelector('dialog[data-testid="restore-preflight-dialog"]')!;
        expect(dialog.querySelector('table'), `Ở ${width}dp phải giữ <dl>`).toBeNull();
        expect(dialog.querySelectorAll('dl dt')).toHaveLength(5);
      }

      vi.stubGlobal('innerWidth', 480);
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });
      const dialog = container.querySelector('dialog[data-testid="restore-preflight-dialog"]')!;
      expect(dialog.querySelector('dl')).toBeNull();
      expect(dialog.querySelectorAll('tbody tr')).toHaveLength(5);
      expect(dialog.querySelectorAll('colgroup col')).toHaveLength(3);
    } finally {
      vi.stubGlobal('innerWidth', prevWidth);
    }
  });

  it('RM-27 · Cài đặt hiện mục Cỡ chữ 100–200% chỉ trên Windows, lưu qua UiPrefsContext và ẩn trên Android', async () => {
    const save = vi.fn(async () => {});
    const winPrefs = {
      colorScheme: 'dark' as const,
      surfaceMode: 'hybrid' as const,
      readingSerif: false,
      singleKeyShortcuts: true,
      uiFontScale: 100,
      dailyReviewGoal: null,
      windows: true,
      save,
    };

    await act(async () => root.render(
      <UiPrefsContext.Provider value={winPrefs}>
        <SettingsView initialTab="general" />
      </UiPrefsContext.Provider>,
    ));
    assertCleanSettingsDom(container);
    const group = container.querySelector('[role="radiogroup"][aria-labelledby="ui-font-scale-label"]');
    expect(group).not.toBeNull();
    const buttons = [...group!.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons.map(b => b.textContent)).toEqual(['100%', '125%', '150%', '175%', '200%']);
    expect(buttons[0]?.getAttribute('aria-checked')).toBe('true');

    await act(async () => buttons[4]!.click());
    expect(save).toHaveBeenCalledWith({ uiFontScale: 200 });

    // Giá trị ngoài 5 mức chuẩn vẫn hiển thị rõ bằng nhãn phụ.
    await act(async () => root.render(
      <UiPrefsContext.Provider value={{ ...winPrefs, uiFontScale: 135 }}>
        <SettingsView initialTab="general" />
      </UiPrefsContext.Provider>,
    ));
    expect(container.querySelector('[data-testid="settings-font-scale-custom"]')?.textContent).toBe('135%');
    assertCleanSettingsDom(container);

    // Trên Android: ẩn mục Cỡ chữ để giữ theo cỡ chữ hệ thống.
    platform = 'android';
    await act(async () => root.render(
      <UiPrefsContext.Provider value={{ ...winPrefs, windows: false }}>
        <SettingsView initialTab="general" />
      </UiPrefsContext.Provider>,
    ));
    expect(container.querySelector('[role="radiogroup"][aria-labelledby="ui-font-scale-label"]')).toBeNull();
  });

  it('#164 · Cài đặt hiện nút Đặt lại tùy chọn giao diện khi ui-prefs.json hỏng (hủy, đồng ý, lỗi) và ẩn trên Android', async () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) { this.setAttribute('open', ''); });
    const close = vi.fn(function (this: HTMLDialogElement) { this.removeAttribute('open'); });
    HTMLDialogElement.prototype.showModal = showModal;
    HTMLDialogElement.prototype.close = close;

    const save = vi.fn(async () => {});
    const resetCorruptPrefs = vi.fn(async () => true);
    const makePrefs = (overrides: Record<string, unknown> = {}) => ({
      colorScheme: 'dark' as const,
      surfaceMode: 'hybrid' as const,
      readingSerif: false,
      singleKeyShortcuts: true,
      uiFontScale: 100,
      dailyReviewGoal: null,
      windows: true,
      corruptBlocked: true,
      save,
      resetCorruptPrefs,
      ...overrides,
    });

    // 1) Android không hiện nút đặt lại.
    platform = 'android';
    await act(async () => root.render(
      <UiPrefsContext.Provider value={makePrefs({ windows: false, corruptBlocked: false })}>
        <SettingsView initialTab="general" />
      </UiPrefsContext.Provider>,
    ));
    expect(container.querySelector('[data-testid="ui-prefs-reset-btn"]')).toBeNull();

    // 2) Windows bình thường không hiện nút đặt lại.
    platform = 'windows';
    await act(async () => root.render(
      <UiPrefsContext.Provider value={makePrefs({ corruptBlocked: false })}>
        <SettingsView initialTab="general" />
      </UiPrefsContext.Provider>,
    ));
    expect(container.querySelector('[data-testid="ui-prefs-reset-btn"]')).toBeNull();

    // 3) Windows tệp hỏng: hiện giải thích ngắn + nút, đạt chuẩn sạch DOM.
    await act(async () => root.render(
      <UiPrefsContext.Provider value={makePrefs()}>
        <SettingsView initialTab="general" />
      </UiPrefsContext.Provider>,
    ));
    assertCleanSettingsDom(container);
    const resetBtn = container.querySelector<HTMLButtonElement>('[data-testid="ui-prefs-reset-btn"]');
    expect(resetBtn).not.toBeNull();
    expect(resetBtn?.textContent).toContain('Đặt lại tùy chọn giao diện');

    // 3a) Hủy hộp xác nhận: đủ nội dung bắt buộc, không gọi reset, trả tiêu điểm về nút.
    await act(async () => {
      resetBtn!.focus();
      resetBtn!.click();
    });
    const dialog = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]');
    expect(dialog).not.toBeNull();
    const dialogText = dialog!.textContent ?? '';
    expect(dialogText).toMatch(/giao diện/i);
    expect(dialogText).toMatch(/cỡ chữ/i);
    expect(dialogText).toMatch(/mục tiêu ôn/i);
    expect(dialogText).toMatch(/mẫu đề tự lưu/i);
    expect(dialogText).toMatch(/thư mục data/i);
    expect(dialogText).toMatch(/dữ liệu học không bị ảnh hưởng/i);
    const cancelBtn = dialog!.querySelector<HTMLButtonElement>('[data-confirm="cancel"]')!;
    await act(async () => cancelBtn.click());
    expect(document.querySelector('dialog.ash-confirm[open]')).toBeNull();
    expect(resetCorruptPrefs).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(resetBtn);

    // 3b) Đồng ý nhưng lỗi: báo tiếng Việt, không lộ đường dẫn, giữ nút và trả tiêu điểm về nút.
    resetCorruptPrefs.mockRejectedValueOnce(new Error('C:\\Users\\bacsi\\data\\ui-prefs.json: Access is denied'));
    await act(async () => resetBtn!.click());
    const acceptErr = document.querySelector<HTMLButtonElement>('dialog.ash-confirm[open] [data-confirm="accept"]')!;
    await act(async () => acceptErr.click());
    expect(resetCorruptPrefs).toHaveBeenCalledTimes(1);
    const errEl = container.querySelector('[data-testid="ui-prefs-reset-error"]');
    expect(errEl).not.toBeNull();
    expect(errEl?.textContent).not.toContain('C:\\Users');
    expect(errEl?.textContent).not.toContain('bacsi');
    expect(errEl?.textContent).not.toContain('Tệp hiện tại được giữ nguyên');
    expect(errEl?.textContent).toBe('Chưa đặt lại được tùy chọn giao diện. Tệp cũ vẫn còn trong thư mục data. Hãy thử lại.');
    expect(document.activeElement).toBe(container.querySelector('[data-testid="ui-prefs-reset-btn"]'));

    // 3c) Đồng ý và thành công: gọi reset, ẩn cảnh báo, thông báo trình đọc màn hình, chuyển tiêu điểm an toàn.
    resetCorruptPrefs.mockResolvedValueOnce(true);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="ui-prefs-reset-btn"]')!.click());
    const acceptOk = document.querySelector<HTMLButtonElement>('dialog.ash-confirm[open] [data-confirm="accept"]')!;
    await act(async () => acceptOk.click());
    await act(async () => root.render(
      <UiPrefsContext.Provider value={makePrefs({ corruptBlocked: false })}>
        <SettingsView initialTab="general" />
      </UiPrefsContext.Provider>,
    ));
    expect(container.querySelector('[data-testid="ui-prefs-reset-btn"]')).toBeNull();
    const liveStatus = container.querySelector('[role="status"][data-testid="ui-prefs-reset-live"]');
    expect(liveStatus?.textContent).toMatch(/Đã đặt lại tùy chọn giao diện/i);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('#525 · Cài đặt dùng lưới Bento .settings-bento-grid trên tab Chung, Bộ câu hỏi và Chẩn đoán', async () => {
    for (const [tab, selector] of [
      ['general', '#settings-panel-general.settings-bento-grid'],
      ['content', '#settings-panel-content.settings-bento-grid'],
      ['diagnostics', '#settings-panel-diagnostics .settings-bento-grid.settings-bento-grid--equal'],
    ] as const) {
      await act(async () => root.render(<SettingsView initialTab={tab} />));
      expect(container.querySelector(selector), `Tab ${tab} thiếu ${selector}`).not.toBeNull();
      assertCleanSettingsDom(container);
    }
  });
});
