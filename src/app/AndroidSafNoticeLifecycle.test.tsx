import { invoke, isTauri } from '@tauri-apps/api/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: vi.fn(() => true),
  invoke: vi.fn(),
  Channel: class MockChannel {
    onmessage?: (msg: unknown) => void;
    constructor(onmessage?: (msg: unknown) => void) {
      this.onmessage = onmessage;
    }
  },
}));

import { App } from '../App';
import { makeAppSmokeSnapshot } from './appSmokeFixture';
import { __resetStoreGenerationForTest } from '../lib/storeGeneration';
import { ashApi } from '../lib/tauriApi';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function defaultSyncStatus() {
  return {
    deviceId: 'dev-android-324',
    deviceName: 'Android Tablet',
    localSchemaVersion: 1,
    pendingOutboxCount: 0,
    lastSyncMs: null,
    lastSyncStatus: 'idle',
    lastError: null,
    googleConnected: false,
    googleEmail: null,
    googleAuthConfigured: false,
    needsRestoreResume: false,
    backupDir: '/data/data/app.anesthesiastudyhub.rs/files/ash_data/backups',
  };
}

function defaultRuntimeInfo() {
  return {
    platform: 'android',
    os: 'android',
    arch: 'aarch64',
    projectRoot: '/data/data/app.anesthesiastudyhub.rs/files',
    dataDir: '/data/data/app.anesthesiastudyhub.rs/files/ash_data',
    dbPath: '/data/data/app.anesthesiastudyhub.rs/files/ash_data/db/anesthesia.sqlite',
    pdfiumPath: '/data/app/libpdfium.so',
    pdfiumLoaded: true,
    sqliteSchemaVersion: 1,
    appVersion: '0.5.1',
  };
}

describe('Android SAF notice lifecycle (#324) · xóa câu báo SAF khi bắt đầu lượt mới, giữ câu báo không phải SAF', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let pendingSafKind: string | null = null;
  let customHandlers: Record<string, (args?: unknown) => unknown> = {};

  const flush = async (ticks = 5) => {
    for (let i = 0; i < ticks; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  };

  const findButtonByText = (text: string, exact = false): HTMLButtonElement => {
    const buttons = Array.from(container!.querySelectorAll<HTMLButtonElement>('button'));
    const hit = buttons.find((btn) => {
      const label = (btn.textContent ?? '').trim();
      const aria = (btn.getAttribute('aria-label') ?? '').trim();
      return exact ? label === text || aria === text : label.includes(text) || aria.includes(text);
    });
    if (!hit) {
      throw new Error(
        `Button matching ${JSON.stringify(text)} not found. Available: ${buttons
          .map((b) => JSON.stringify((b.textContent ?? '').trim()))
          .join(', ')}`,
      );
    }
    return hit;
  };

  const clickButtonText = async (text: string, exact = false) => {
    const btn = findButtonByText(text, exact);
    await act(async () => {
      btn.click();
    });
    await flush(4);
  };

  const getAlerts = () =>
    Array.from(container!.querySelectorAll<HTMLElement>('[role="alert"]')).map((el) =>
      (el.textContent ?? '').trim(),
    );

  beforeEach(() => {
    __resetStoreGenerationForTest();
    pendingSafKind = null;
    customHandlers = {};
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (Object.hasOwn(customHandlers, cmd)) {
        return customHandlers[cmd](args);
      }
      switch (cmd) {
        case 'android_take_pending_saf_notice': {
          const val = pendingSafKind;
          pendingSafKind = null;
          return val;
        }
        case 'ui_prefs_get':
          return { theme: 'light', surfaceMode: 'comfort', serifReading: false };
        case 'set_system_bar_theme':
        case 'set_window_title':
          return undefined;
        case 'study_list_sessions':
          return [];
        case 'dashboard_get_snapshot':
          return makeAppSmokeSnapshot();
        case 'spike_get_runtime_info':
          return defaultRuntimeInfo();
        case 'spike_get_pdf_metrics':
          return {
            tile_cache_bytes: 0,
            tile_cache_max_bytes: 67_108_864,
            open_document_count: 0,
            page_cache_entries: 0,
          };
        case 'qbank_get_stats':
          return { totalQuestions: 0, totalPacks: 0, specialties: [] };
        case 'gmhs_builtin_qbank_info':
          return { status: 'unavailable', questionCount: 0, sha256: null };
        case 'knowledge_get_stats':
          return { totalTerms: 0, totalSources: 0 };
        case 'library_list_books':
          return [];
        case 'library_pdf_index_status':
          return { totalBooks: 0, indexedBooks: 0, failedBooks: 0, running: false, books: [] };
        case 'sync_get_status':
          return defaultSyncStatus();
        case 'backup_list_verified':
          return [];
        case 'backup_run_daily_auto_check':
          return { action: 'skipped_already_fresh', createdFile: null };
        default:
          return null;
      }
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
    }
    container?.remove();
    container = null;
    root = null;
    vi.clearAllMocks();
  });

  it('xuất bản sao lưu lại: xóa câu báo SAF ngay khi bắt đầu lưu và không còn sau khi xuất thành công', async () => {
    pendingSafKind = 'backup_export';
    const exportGate = deferred<{
      filePath: string;
      sha256: string;
      byteLength: number;
      fileCount: number;
      createdAtUtc: string;
      includesPdfs: boolean;
    } | null>();
    customHandlers.backup_export_zip_dialog = () => exportGate.promise;

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);

    expect(getAlerts().some((t) => t.includes('Chưa xuất bản sao lưu'))).toBe(true);

    await clickButtonText('Cài đặt');
    await clickButtonText('Đồng bộ & Sao lưu');
    await clickButtonText('Sao lưu', true);
    // Mở lượt xuất mới: câu báo SAF cũ phải biến mất NGAY KHI BẮT ĐẦU (trước cả khi dialog trả về)
    await clickButtonText('Xuất bản sao');
    expect(getAlerts().some((t) => t.includes('Chưa xuất bản sao lưu'))).toBe(false);

    exportGate.resolve({
      filePath: 'content://downloads/backup.zip',
      sha256: 'a'.repeat(64),
      byteLength: 42_000,
      fileCount: 3,
      createdAtUtc: '2026-12-26T00:00:00Z',
      includesPdfs: false,
    });
    await flush(5);
    expect(getAlerts().some((t) => t.includes('Chưa xuất bản sao lưu'))).toBe(false);
  });

  it('nhập PDF lại: xóa câu báo SAF ngay khi bắt đầu chọn tệp PDF mới và giữ sạch sau khi nhập xong', async () => {
    pendingSafKind = 'pdf_import';
    const pdfGate = deferred<{ imported: unknown[]; deduplicated: unknown[]; failed: unknown[] }>();
    customHandlers.library_pick_and_import_pdfs_android = () => pdfGate.promise;

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);

    expect(getAlerts().some((t) => t.includes('Chưa nhập sách PDF nào'))).toBe(true);

    await clickButtonText('Thư viện');
    await clickButtonText('PDF');
    expect(getAlerts().some((t) => t.includes('Chưa nhập sách PDF nào'))).toBe(false);

    pdfGate.resolve({ imported: [], deduplicated: [], failed: [] });
    await flush(5);
    expect(getAlerts().some((t) => t.includes('Chưa nhập sách PDF nào'))).toBe(false);
  });

  it('nhập bộ câu hỏi lại: xóa câu báo SAF ngay khi bắt đầu chọn gói câu hỏi mới', async () => {
    pendingSafKind = 'qbank_import';
    const qbankGate = deferred<{ importedCount: number; skippedCount: number; packTitle: string }>();
    customHandlers.qbank_pick_and_import_gmhs_zip_android = () => qbankGate.promise;

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);

    expect(getAlerts().some((t) => t.includes('Chưa nhập bộ câu hỏi nào'))).toBe(true);

    await clickButtonText('Cài đặt');
    await clickButtonText('Bộ câu hỏi');
    await clickButtonText('Chọn bộ câu hỏi (.zip)');
    expect(getAlerts().some((t) => t.includes('Chưa nhập bộ câu hỏi nào'))).toBe(false);

    qbankGate.resolve({ importedCount: 10, skippedCount: 0, packTitle: 'GMHS' });
    await flush(5);
    expect(getAlerts().some((t) => t.includes('Chưa nhập bộ câu hỏi nào'))).toBe(false);
  });

  it('nhập và xuất gói đồng bộ lại: xóa câu báo SAF ngay khi bắt đầu cho cả hai chiều', async () => {
    pendingSafKind = 'sync_import';
    const importGate = deferred<unknown>();
    const exportGate = deferred<unknown>();
    customHandlers.sync_import_local_zip = () => importGate.promise;
    customHandlers.sync_export_local_zip = () => exportGate.promise;

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);

    expect(getAlerts().some((t) => t.includes('Chưa nhập gói đồng bộ nào'))).toBe(true);

    await clickButtonText('Cài đặt');
    await clickButtonText('Đồng bộ & Sao lưu');
    await clickButtonText('Gói ZIP');
    await clickButtonText('Nhập gói .zip');
    expect(getAlerts().some((t) => t.includes('Chưa nhập gói đồng bộ nào'))).toBe(false);

    importGate.resolve({
      appliedEvents: 2,
      skippedEvents: 0,
      conflicts: 0,
      envelopeCount: 1,
    });
    await flush(5);
    expect(getAlerts().some((t) => t.includes('Chưa nhập gói đồng bộ nào'))).toBe(false);

    // Kéo thêm thông báo bị ngắt lúc xuất gói đồng bộ khi quay lại tiền cảnh
    pendingSafKind = 'sync_export';
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await flush(4);
    expect(getAlerts().some((t) => t.includes('Chưa xuất gói đồng bộ'))).toBe(true);

    await clickButtonText('Xuất gói .zip');
    expect(getAlerts().some((t) => t.includes('Chưa xuất gói đồng bộ'))).toBe(false);

    exportGate.resolve({
      filePath: 'content://downloads/ash_sync_v1.zip',
      exportedEvents: 2,
      byteLength: 2048,
    });
    await flush(5);
    expect(getAlerts().some((t) => t.includes('Chưa xuất gói đồng bộ'))).toBe(false);
  });

  it('màn Cứu hộ: xóa câu báo SAF ngay khi bắt đầu chọn tệp khôi phục lại', async () => {
    pendingSafKind = 'backup_restore';
    customHandlers.study_list_sessions = () => Promise.reject('recovery_required:corrupt_live_database:none');
    const preflightGate = deferred<unknown>();
    customHandlers.backup_preflight_zip_dialog = () => preflightGate.promise;

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);

    expect(container!.querySelector('[data-testid="app-rescue-mode"]')).not.toBeNull();
    expect(getAlerts().some((t) => t.includes('Chưa khôi phục gì'))).toBe(true);

    await clickButtonText('Khôi phục');
    expect(getAlerts().some((t) => t.includes('Chưa khôi phục gì'))).toBe(false);

    preflightGate.resolve(null);
    await flush(4);
    expect(getAlerts().some((t) => t.includes('Chưa khôi phục gì'))).toBe(false);
  });

  it('người dùng hủy ở lượt hai: câu báo SAF cũ đã mất ngay khi mở lượt hai và không hiện lại', async () => {
    pendingSafKind = 'backup_export';
    customHandlers.backup_export_zip_dialog = () => Promise.resolve(null);

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);
    expect(getAlerts().some((t) => t.includes('Chưa xuất bản sao lưu'))).toBe(true);

    await clickButtonText('Cài đặt');
    await clickButtonText('Đồng bộ & Sao lưu');
    await clickButtonText('Sao lưu', true);
    await clickButtonText('Xuất bản sao');
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await flush(4);
    expect(getAlerts().some((t) => t.includes('Chưa xuất bản sao lưu'))).toBe(false);
  });

  it('câu báo khác không phải SAF vẫn còn nguyên khi bắt đầu một thao tác SAF mới', async () => {
    // 1) Tạo câu báo từ chối khôi phục KHÔNG phải SAF ở [data-testid="restore-rejected-notice"]
    // qua luồng thật: preflight -> xác nhận bị live_store_changed_recheck -> đóng đối chiếu.
    customHandlers.backup_preflight_zip_dialog = () =>
      Promise.resolve({
        token: 'tok-324-nonsaf',
        sourceKind: 'externalZip',
        sourceFileName: null,
        displayName: 'ash_backup_324.zip',
        archiveSha256: 'b'.repeat(64),
        archiveBytes: 42_000,
        schemaVersion: 1,
        createdAtUtc: '2026-12-26T00:00:00Z',
        includesPdfs: false,
        fileCount: 3,
        pdfFileCount: 0,
        mediaFileCount: 0,
        totalExpandedBytes: 80_000,
        backupCounts: {
          questionCount: 0,
          flashcardCount: 0,
          srsReviewCount: 0,
          bookCount: 0,
          hasInProgressExam: false,
        },
        liveStoreUnavailable: false,
        liveCounts: {
          questionCount: 0,
          flashcardCount: 0,
          srsReviewCount: 0,
          bookCount: 0,
          hasInProgressExam: false,
        },
        isLiveStoreEmpty: true,
        requiresOverwriteAck: false,
        preRestoreWillIncludePdfs: false,
        rescueCopyRequired: false,
        livePendingSyncOutboxCount: 0,
        livePendingResourceOutboxCount: 0,
        liveOpenTutorOrPracticeCount: 0,
        liveResourceDraftCount: 0,
        pdfsRemovedOnRestoreCount: 0,
        pdfsOverwrittenOnRestoreCount: 0,
        backupBooksMissingPdfOnDeviceCount: 0,
      });
    customHandlers.backup_confirm_restore = () => Promise.reject('live_store_changed_recheck');
    const exportGate = deferred<null>();
    customHandlers.backup_export_zip_dialog = () => exportGate.promise;

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);

    await clickButtonText('Cài đặt');
    await clickButtonText('Đồng bộ & Sao lưu');
    await clickButtonText('Sao lưu', true);
    await clickButtonText('Khôi phục');
    await flush(4);
    await clickButtonText('Xác nhận khôi phục');
    await flush(4);
    await clickButtonText('Giữ dữ liệu hiện tại');
    await flush(4);

    // Xác nhận câu báo không phải SAF đang hiện ở banner restore-rejected-notice của App
    const nonSafText = 'Dữ liệu trên máy vừa thay đổi';
    expect(container!.querySelector('[data-testid="restore-rejected-notice"]')?.textContent).toContain(nonSafText);

    // 2) Đồng thời nhận thêm một câu báo SAF (backup_export)
    pendingSafKind = 'backup_export';
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await flush(4);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')?.textContent).toContain(
      'Chưa xuất bản sao lưu',
    );
    expect(container!.querySelector('[data-testid="restore-rejected-notice"]')?.textContent).toContain(nonSafText);

    // 3) Bắt đầu thao tác SAF mới (Xuất bản sao…): CHỈ xóa câu báo SAF, câu báo không phải SAF vẫn phải còn!
    await clickButtonText('Xuất bản sao');
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();
    expect(container!.querySelector('[data-testid="restore-rejected-notice"]')?.textContent).toContain(nonSafText);

    exportGate.resolve(null);
    await flush(4);
    expect(container!.querySelector('[data-testid="restore-rejected-notice"]')?.textContent).toContain(nonSafText);

    // 4) Nút Đóng chỉ xóa đúng câu báo của nó: khi cả hai cùng hiện, Đóng câu không phải SAF vẫn giữ câu SAF.
    pendingSafKind = 'backup_export';
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await flush(4);
    expect(container!.querySelector('[data-testid="restore-rejected-notice"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).not.toBeNull();

    const closeNonSaf = container!.querySelector<HTMLButtonElement>('[data-testid="restore-rejected-notice"] button')!;
    await act(async () => {
      closeNonSaf.click();
    });
    await flush(2);
    expect(container!.querySelector('[data-testid="restore-rejected-notice"]')).toBeNull();
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).not.toBeNull();
  });

  const makeInternalBackupEntry = () => ({
    fileName: 'ash_auto_20261225.zip',
    kind: 'dailyAuto',
    createdAtUtc: '2026-12-25T10:00:00Z',
    archiveBytes: 42_000,
    includesPdfs: false,
    sha256: 'c'.repeat(64),
  });

  const makeInternalPreflight = () => ({
    token: 't1',
    sourceKind: 'internalVerified',
    sourceFileName: 'ash_auto_20261225.zip',
    displayName: 'ash_auto_20261225.zip',
    archiveSha256: 'c'.repeat(64),
    archiveBytes: 42_000,
    schemaVersion: 1,
    createdAtUtc: '2026-12-25T10:00:00Z',
    includesPdfs: false,
    fileCount: 3,
    pdfFileCount: 0,
    mediaFileCount: 0,
    totalExpandedBytes: 80_000,
    backupCounts: {
      questionCount: 1,
      flashcardCount: 0,
      srsReviewCount: 0,
      bookCount: 0,
      hasInProgressExam: false,
    },
    liveStoreUnavailable: false,
    liveCounts: {
      questionCount: 0,
      flashcardCount: 0,
      srsReviewCount: 0,
      bookCount: 0,
      hasInProgressExam: false,
    },
    isLiveStoreEmpty: true,
    requiresOverwriteAck: false,
    preRestoreWillIncludePdfs: false,
    rescueCopyRequired: false,
    livePendingSyncOutboxCount: 0,
    livePendingResourceOutboxCount: 0,
    liveOpenTutorOrPracticeCount: 0,
    liveResourceDraftCount: 0,
    pdfsRemovedOnRestoreCount: 0,
    pdfsOverwrittenOnRestoreCount: 0,
    backupBooksMissingPdfOnDeviceCount: 0,
  });

  it('khôi phục bản sao lưu nội bộ: xóa câu báo SAF cũ ngay khi bắt đầu và sau khi khôi phục xong', async () => {
    pendingSafKind = 'backup_restore';
    customHandlers.backup_list_verified = () => Promise.resolve([makeInternalBackupEntry()]);
    customHandlers.backup_preflight_internal = () => Promise.resolve(makeInternalPreflight());
    customHandlers.backup_confirm_restore = () =>
      Promise.resolve({
        restoredSchemaVersion: 1,
        restoredFileCount: 3,
        preRestoreBackupFileName: null,
        cleanupWarning: false,
        activeExamSessionId: null,
      });

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')?.textContent).toContain(
      'Chưa khôi phục gì',
    );

    await clickButtonText('Cài đặt');
    await clickButtonText('Đồng bộ & Sao lưu');
    await clickButtonText('Sao lưu', true);
    const internalBtn = container!.querySelector<HTMLButtonElement>(
      '[data-testid="backup-restore-internal-ash_auto_20261225.zip"]',
    )!;
    expect(internalBtn).not.toBeNull();
    await act(async () => {
      internalBtn.click();
    });
    await flush(4);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();

    await clickButtonText('Xác nhận khôi phục');
    await flush(5);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();
  });

  it('khôi phục bản sao lưu nội bộ trong màn Cứu hộ: xóa câu báo SAF cũ ngay khi bắt đầu và sau khi khôi phục xong', async () => {
    pendingSafKind = 'backup_restore';
    customHandlers.study_list_sessions = () => Promise.reject('recovery_required:corrupt_live_database:none');
    customHandlers.backup_list_verified = () => Promise.resolve([makeInternalBackupEntry()]);
    customHandlers.backup_preflight_internal = () =>
      Promise.resolve({ ...makeInternalPreflight(), liveStoreUnavailable: true, liveCounts: null });
    customHandlers.backup_confirm_restore = () =>
      Promise.resolve({
        restoredSchemaVersion: 1,
        restoredFileCount: 3,
        preRestoreBackupFileName: null,
        cleanupWarning: false,
        activeExamSessionId: null,
      });

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);
    expect(container!.querySelector('[data-testid="app-rescue-mode"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')?.textContent).toContain(
      'Chưa khôi phục gì',
    );

    const internalBtn = container!.querySelector<HTMLButtonElement>(
      '[data-testid="backup-restore-internal-ash_auto_20261225.zip"]',
    )!;
    expect(internalBtn).not.toBeNull();
    await act(async () => {
      internalBtn.click();
    });
    await flush(4);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();

    await clickButtonText('Xác nhận khôi phục');
    await flush(5);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();
  });

  it('đặt lại từ Google Drive (driveReset): xóa câu báo SAF cũ sau khi tải lại từ Drive', async () => {
    pendingSafKind = 'backup_restore';
    let paused = true;
    customHandlers.sync_get_status = () =>
      Promise.resolve({
        ...defaultSyncStatus(),
        syncStatus: paused ? 'pausedAfterRestore' : 'connected',
        oauthConfigured: true,
        hasSealedToken: true,
        driveFolderId: 'folder-324',
        accountLabel: 'bacsi@example.com',
        pendingOutboxCount: 0,
      });
    customHandlers.sync_reset_from_drive = () => {
      paused = false;
      return Promise.resolve({
        eventsApplied: 5,
        eventsSkipped: 0,
        conflictsResolved: 0,
        envelopesApplied: 1,
      });
    };

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')?.textContent).toContain(
      'Chưa khôi phục gì',
    );

    await clickButtonText('Cài đặt');
    await clickButtonText('Đồng bộ & Sao lưu');
    const resetBtn = container!.querySelector<HTMLButtonElement>('[data-testid="sync-reset-from-drive-btn"]')!;
    expect(resetBtn).not.toBeNull();
    await act(async () => {
      resetBtn.click();
    });
    await flush(4);
    // Hộp xác nhận ConfirmDialog mở trên document.body với nút chấp nhận "Tải lại từ Drive"
    const confirmButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('dialog button, [role="alertdialog"] button, [role="dialog"] button'));
    const acceptBtn = confirmButtons.find((b) => (b.textContent ?? '').trim() === 'Tải lại từ Drive')!;
    expect(acceptBtn).toBeDefined();
    await act(async () => {
      acceptBtn.click();
    });
    await flush(6);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();
  });

  it('spikePickAndImportPdf đi qua invokeSafPicker và xóa câu báo SAF cũ ngay khi bắt đầu', async () => {
    pendingSafKind = 'pdf_import';
    const spikeGate = deferred<{ bookId: string; destPath: string; byteLength: number }>();
    customHandlers.spike_pick_and_import_pdf = () => spikeGate.promise;

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')?.textContent).toContain(
      'Chưa nhập sách PDF nào',
    );

    await act(async () => {
      void ashApi.spikePickAndImportPdf();
    });
    await flush(2);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();

    spikeGate.resolve({ bookId: 'b1', destPath: '/tmp/b1.pdf', byteLength: 1024 });
    await flush(2);
  });

  it('chọn ảnh & chụp ảnh thẻ ghi nhớ (#330): hiện câu báo nói thẻ đang soạn chưa lưu đã bị đóng và xóa qua invokeSafPicker khi làm lại hoặc hủy lượt 2', async () => {
    pendingSafKind = 'flashcard_image_pick';
    const pickGate = deferred<unknown>();
    const captureGate = deferred<unknown>();
    customHandlers.flashcard_pick_image_android = () => pickGate.promise;
    customHandlers.flashcard_capture_image_android = () => captureGate.promise;

    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);
    const pickNotice = container!.querySelector('[data-testid="saf-interrupted-notice"]')?.textContent ?? '';
    expect(pickNotice).toContain('thẻ đang soạn chưa lưu đã bị đóng');
    expect(pickNotice).toContain('chọn lại ảnh');

    // Làm lại chọn ảnh -> xóa câu báo cũ ngay khi bắt đầu qua invokeSafPicker (kể cả khi người dùng hủy ở lượt 2)
    await act(async () => {
      void ashApi.flashcardPickImageAndroid().catch(() => {});
    });
    await flush(2);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();
    pickGate.reject('Người dùng đã hủy chọn ảnh');
    await flush(2);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();

    // Tương tự cho chụp ảnh camera
    pendingSafKind = 'flashcard_image_capture';
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await flush(4);
    const captureNotice = container!.querySelector('[data-testid="saf-interrupted-notice"]')?.textContent ?? '';
    expect(captureNotice).toContain('thẻ đang soạn chưa lưu đã bị đóng');
    expect(captureNotice).toContain('chụp lại ảnh');

    await act(async () => {
      void ashApi.flashcardCaptureImageAndroid().catch(() => {});
    });
    await flush(2);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();
    captureGate.reject('Người dùng đã hủy chụp ảnh');
    await flush(2);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();
  });

  it('trình chọn ảnh bán trong suốt (PhotoPicker) đóng không bắn focus/visibilitychange: sự kiện ash-saf-notice-ready vẫn kéo thông báo một lần', async () => {
    // 1) App tái tạo sẵn phía sau PhotoPicker bán trong suốt -> lượt pull() đầu trả null
    pendingSafKind = null;
    await act(async () => {
      root!.render(<App />);
    });
    await flush(6);
    expect(container!.querySelector('[data-testid="saf-interrupted-notice"]')).toBeNull();

    // 2) Người dùng chọn xong ảnh trong PhotoPicker -> native ghi pending notice và bắn ash-saf-notice-ready
    pendingSafKind = 'flashcard_image_pick';
    await act(async () => {
      window.dispatchEvent(new Event('ash-saf-notice-ready'));
    });
    await flush(4);
    const notice = container!.querySelector('[data-testid="saf-interrupted-notice"]')?.textContent ?? '';
    expect(notice).toContain('thẻ đang soạn chưa lưu đã bị đóng');
    expect(notice).toContain('chọn lại ảnh');
  });
});
