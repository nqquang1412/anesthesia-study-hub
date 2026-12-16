import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    syncGetStatus: vi.fn(),
    syncExportLocalZip: vi.fn(),
    syncImportLocalZip: vi.fn(),
    syncGoogleSignIn: vi.fn(),
    syncGoogleCancelSignIn: vi.fn(),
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
    backupRestoreZipDialog: vi.fn(),
    libraryListBooks: vi.fn(),
  },
}));

import {
  ashApi,
  type BackupEntrySummary,
  type SyncDeviceStatusDto,
} from '../../lib/tauriApi';
import { SyncAndBackupPanel } from './SyncAndBackupPanel';

const mockedApi = vi.mocked(ashApi);

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function makeStatus(overrides: Partial<SyncDeviceStatusDto> = {}): SyncDeviceStatusDto {
  return {
    deviceId: 'device-12345678-abcd',
    syncStatus: 'disabled',
    driveFolderId: null,
    driveFolderName: 'AnesthesiaStudyHub_Sync',
    accountLabel: null,
    pendingOutboxCount: 3,
    appliedEventsCount: 9,
    lastSuccessfulSyncMs: null,
    lastErrorCode: null,
    oauthConfigured: false,
    hasSealedToken: false,
    ...overrides,
  };
}

function makeBackups(): BackupEntrySummary[] {
  return [
    {
      fileName: 'ash_backup_20261210_010000Z.zip',
      archivePath: 'd:\\data\\backups\\ash_backup_20261210_010000Z.zip',
      createdAtUtc: '2026-12-10T01:00:00Z',
      schemaVersion: 1,
      fileCount: 2,
      includesPdfs: false,
      archiveBytes: 65536,
    },
  ];
}

async function openSection(id: 'drive' | 'zip' | 'backup') {
  const button = container!.querySelector<HTMLButtonElement>(`[aria-controls="settings-sync-${id}"]`)!;
  await act(async () => button.click());
  expect(button.getAttribute('aria-pressed')).toBe('true');
  const visible = container!.querySelectorAll('.settings-section:not([hidden])');
  expect(visible).toHaveLength(1);
  expect(visible[0].id).toBe(`settings-sync-${id}`);
}

it('giữ lựa chọn PDF qua các nhóm và không tự ghi khi chuyển nhóm', async () => {
  await act(async () => { root!.render(<SyncAndBackupPanel />); });
  await openSection('backup');
  const include = container!.querySelector<HTMLInputElement>('#settings-sync-backup input[type=checkbox]')!;
  await act(async () => include.click());
  await openSection('zip');
  await openSection('drive');
  await openSection('backup');
  expect(include.checked).toBe(true);
  expect(mockedApi.backupRestoreZipDialog).not.toHaveBeenCalled();
  expect(mockedApi.syncImportLocalZip).not.toHaveBeenCalled();
});

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.clearAllMocks();

  mockedApi.syncGetStatus.mockResolvedValue(makeStatus());
  mockedApi.backupListVerified.mockResolvedValue(makeBackups());
  mockedApi.libraryListBooks.mockResolvedValue([]);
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
});

describe('SyncAndBackupPanel', () => {
  it('cancels only the pending Windows login while the panel is busy', async () => {
    mockedApi.syncGetStatus.mockResolvedValue(makeStatus({ oauthConfigured: true }));
    let cancel!: (reason: string) => void;
    mockedApi.syncGoogleSignIn.mockImplementationOnce(() => new Promise((_, reject) => { cancel = reject; }));
    mockedApi.syncGoogleCancelSignIn.mockImplementationOnce(async () => {
      cancel('Đã hủy đăng nhập Google.');
      return true;
    });
    await act(async () => { root!.render(<SyncAndBackupPanel platform="windows" />); });
    const click = (id: string) => container!.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click();
    await act(async () => click('sync-google-signin-btn'));
    expect(container!.querySelector<HTMLButtonElement>('[aria-controls="settings-sync-zip"]')!.disabled).toBe(true);
    await act(async () => click('sync-google-cancel-btn'));
    expect(mockedApi.syncGoogleCancelSignIn).toHaveBeenCalledWith(mockedApi.syncGoogleSignIn.mock.calls[0][0]);
    expect(container!.textContent).toContain('Đã hủy đăng nhập Google.');
    expect(container!.querySelector('[data-testid="sync-google-cancel-btn"]')).toBeNull();
  });

  it('shows confirmed upload progress and clears it after an error', async () => {
    mockedApi.syncGetStatus.mockResolvedValue(makeStatus({ oauthConfigured: true, hasSealedToken: true, syncStatus: 'ready' }));
    mockedApi.libraryListBooks.mockResolvedValue([{ id: 'id', title: 'QA', pageCount: 2 } as import('../../lib/tauriApi').LibraryBook]);
    let fail!: (reason: string) => void;
    mockedApi.syncDriveUploadBook.mockImplementationOnce((_, notify) => {
      notify?.(45);
      return new Promise((_, reject) => { fail = reject; });
    });
    await act(async () => { root!.render(<SyncAndBackupPanel platform="android" />); });
    await act(async () => container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-upload-book-btn"]')!.click());
    expect(container!.querySelector('progress')?.value).toBe(45);
    await act(async () => fail('Lỗi mạng'));
    expect(container!.querySelector('progress')).toBeNull();
    expect(container!.textContent).toContain('Lỗi mạng');
  });

  it('renders_unconfigured_oauth_without_credential_inputs_and_handles_local_zip_sync', async () => {
    const onDataChanged = vi.fn();
    mockedApi.syncExportLocalZip.mockResolvedValue({
      archivePath: 'd:\\sync\\ash_sync_v1.zip',
      archiveSha256: 'a'.repeat(64),
      archiveBytes: 24576,
      eventCount: 5,
      blobCount: 1,
    });
    mockedApi.syncImportLocalZip.mockResolvedValue({
      envelopesProcessed: 2,
      eventsApplied: 7,
      eventsSkipped: 1,
      eventsDeferred: 0,
      blobsImported: 1,
      fsrsCardsReplayed: 3,
      sessionsImported: 1,
    });

    await act(async () => {
      root!.render(<SyncAndBackupPanel onDataChanged={onDataChanged} />);
    });

    const panel = container!.querySelector('[data-testid="sync-and-backup-panel"]') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.querySelectorAll('input[type="text"], input[type="password"], input:not([type])')).toHaveLength(0);
    expect(panel.querySelector('[data-testid="sync-oauth-unconfigured-note"]')?.textContent).toContain(
      'docs/guides/google-drive-oauth-setup.md',
    );
    expect(panel.querySelector('[data-testid="sync-pending-outbox"]')?.textContent).toBe('3');
    expect(panel.textContent).toContain('ash_backup_20261210_010000Z.zip');

    await openSection('zip');
    await act(async () => {
      (panel.querySelector('[data-testid="sync-export-local-btn"]') as HTMLButtonElement).click();
    });
    expect(mockedApi.syncExportLocalZip).toHaveBeenCalledTimes(1);
    expect(panel.textContent).toContain('ash_sync_v1.zip');

    await act(async () => {
      (panel.querySelector('[data-testid="sync-import-local-btn"]') as HTMLButtonElement).click();
    });
    expect(mockedApi.syncImportLocalZip).toHaveBeenCalledTimes(1);
    expect(onDataChanged).toHaveBeenCalledTimes(1);
    expect(panel.querySelector('[data-testid="sync-apply-report"]')?.textContent).toContain('+7 áp dụng');
    expect(panel.querySelector('[data-testid="sync-apply-report"]')?.textContent).toContain('3 FSRS tính lại');
    expect(panel.textContent).toContain('Tạm hoãn: 0');
    expect(panel.textContent).not.toContain('GMHS .zip');
  });

  it('explains deferred ZIP events when no events could be applied', async () => {
    mockedApi.syncImportLocalZip.mockResolvedValue({
      envelopesProcessed: 1, eventsApplied: 0, eventsSkipped: 0, eventsDeferred: 7,
      blobsImported: 0, fsrsCardsReplayed: 0, sessionsImported: 0,
    });
    await act(async () => { root!.render(<SyncAndBackupPanel />); });
    await openSection('zip');
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-import-local-btn"]')!.click();
    });
    const report = container!.querySelector('[data-testid="sync-apply-report"]')!;
    expect(report.textContent).toContain('Tạm hoãn: 7');
    expect(report.textContent).toMatch(/GMHS \.zip.*6 PDF.*đồng bộ lại/);
  });

  it('displays_paused_after_restore_banner_with_resume_and_reset_actions', async () => {
    const onDataChanged = vi.fn();
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({
        syncStatus: 'pausedAfterRestore',
        oauthConfigured: true,
        hasSealedToken: true,
        accountLabel: 'bs.noitru@example.org',
      }),
    );
    mockedApi.syncResumeAfterRestore.mockResolvedValue(
      makeStatus({
        syncStatus: 'ready',
        oauthConfigured: true,
        hasSealedToken: true,
        accountLabel: 'bs.noitru@example.org',
      }),
    );
    mockedApi.syncResetFromDrive.mockResolvedValue({
      envelopesProcessed: 3,
      eventsApplied: 14,
      eventsSkipped: 0,
      eventsDeferred: 0,
      blobsImported: 2,
      fsrsCardsReplayed: 6,
      sessionsImported: 2,
    });

    await act(async () => {
      root!.render(<SyncAndBackupPanel onDataChanged={onDataChanged} />);
    });

    const banner = container!.querySelector('[data-testid="sync-paused-after-restore-banner"]');
    expect(banner).not.toBeNull();
    const runNowBtn = container!.querySelector('[data-testid="sync-google-run-now-btn"]') as HTMLButtonElement;
    expect(runNowBtn.disabled).toBe(true);

    const reset = container!.querySelector<HTMLButtonElement>('[data-testid="sync-reset-from-drive-btn"]')!;
    await act(async () => reset.click());
    expect(document.querySelector('.ash-confirm')?.textContent).toContain('chưa gửi');
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm .secondary-btn')!.click());
    expect(mockedApi.syncResetFromDrive).not.toHaveBeenCalled();
    await act(async () => reset.click());
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm .primary-btn')!.click());
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(1);
    expect(onDataChanged).toHaveBeenCalledTimes(1);

    await act(async () => {
      (container!.querySelector('[data-testid="sync-resume-after-restore-btn"]') as HTMLButtonElement).click();
    });
    expect(mockedApi.syncResumeAfterRestore).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[data-testid="sync-paused-after-restore-banner"]')).toBeNull();
  });

  it('runs_cloud_sync_lists_and_downloads_drive_books_and_runs_daily_backup_check', async () => {
    const onDataChanged = vi.fn();
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({
        syncStatus: 'ready',
        oauthConfigured: true,
        hasSealedToken: true,
        accountLabel: 'bs.gayme@example.org',
        driveFolderId: 'drv-folder-1',
        lastSuccessfulSyncMs: 1_765_324_800_000,
      }),
    );
    mockedApi.syncGoogleRunNow.mockResolvedValue({
      uploadedEvents: 4,
      uploadedBlobs: 1,
      pulledEnvelopes: 2,
      syncedAtMs: 1_765_325_000_000,
      applyReport: {
        envelopesProcessed: 2,
        eventsApplied: 5,
        eventsSkipped: 0,
        eventsDeferred: 3,
        blobsImported: 1,
        fsrsCardsReplayed: 2,
        sessionsImported: 1,
      },
    });
    mockedApi.syncDriveListBooks.mockResolvedValue([
      {
        driveFileId: 'drv-pdf-1',
        name: 'Miller_9e_Airway.pdf',
        sizeBytes: 4 * 1024 * 1024,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'book-miller-1',
        ashSha256: 'b'.repeat(64),
        localPresent: false,
      },
    ]);
    mockedApi.syncDriveDownloadBook.mockResolvedValue({
      book: {
        id: 'book-miller-1',
        title: "Miller's Airway",
        authors: 'Gropper',
        citationAliases: ['Millers'],
        pageLabelOffset: 0,
        fileRelPath: 'library/books/book-miller-1.pdf',
        fileSha256: 'b'.repeat(64),
        pageCount: 92,
        fileSizeBytes: 4 * 1024 * 1024,
        lastOpenedMs: 0,
        createdMs: 1000,
        updatedMs: 1000,
      },
      deduplicated: false,
    });
    mockedApi.backupRunDailyAutoCheck.mockResolvedValue({
      created: true,
      backup: {
        archivePath: 'd:\\data\\backups\\ash_backup_20261210_090000Z.zip',
        archiveSha256: 'c'.repeat(64),
        archiveBytes: 81920,
        fileCount: 3,
        includesPdfs: false,
      },
      existingTodayPath: null,
      prunedCount: 0,
      verifiedCount: 2,
    });
    mockedApi.syncGoogleSignOut.mockResolvedValue(
      makeStatus({
        syncStatus: 'authRequired',
        oauthConfigured: true,
        hasSealedToken: false,
      }),
    );

    await act(async () => {
      root!.render(<SyncAndBackupPanel onDataChanged={onDataChanged} />);
    });

    await act(async () => {
      (container!.querySelector('[data-testid="sync-google-run-now-btn"]') as HTMLButtonElement).click();
    });
    expect(mockedApi.syncGoogleRunNow).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[data-testid="sync-cloud-run-report"]')?.textContent).toContain(
      'Đẩy: 4 sự kiện, 1 media',
    );
    expect(container!.querySelector('[data-testid="sync-cloud-run-report"]')?.textContent)
      .toMatch(/Tạm hoãn: 3.*GMHS \.zip.*6 PDF/);
    expect(container!.textContent?.match(/GMHS \.zip/g)).toHaveLength(1);

    await act(async () => {
      (container!.querySelector('[data-testid="sync-drive-list-books-btn"]') as HTMLButtonElement).click();
    });
    expect(mockedApi.syncDriveListBooks).toHaveBeenCalledTimes(1);
    expect(container!.textContent).toContain('Miller_9e_Airway.pdf');

    await act(async () => {
      (container!.querySelector('[data-testid="sync-drive-download-drv-pdf-1"]') as HTMLButtonElement).click();
    });
    expect(mockedApi.syncDriveDownloadBook).toHaveBeenCalledWith('drv-pdf-1', expect.any(Function));

    await openSection('backup');
    await act(async () => {
      (container!.querySelector('[data-testid="backup-daily-check-btn"]') as HTMLButtonElement).click();
    });
    expect(mockedApi.backupRunDailyAutoCheck).toHaveBeenCalledTimes(1);

    await act(async () => {
      (container!.querySelector('[data-testid="sync-google-signout-btn"]') as HTMLButtonElement).click();
    });
    expect(mockedApi.syncGoogleSignOut).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[data-testid="sync-google-signin-btn"]')).not.toBeNull();
  });

  it('refreshes_status_on_401_error_shows_signout_with_token_and_allows_signin_when_paused', async () => {
    mockedApi.syncGetStatus.mockResolvedValueOnce(
      makeStatus({
        syncStatus: 'pausedAfterRestore',
        oauthConfigured: true,
        hasSealedToken: false,
      }),
    );

    await act(async () => {
      root!.render(<SyncAndBackupPanel />);
    });

    const signInPausedBtn = container!.querySelector(
      '[data-testid="sync-google-signin-btn"]',
    ) as HTMLButtonElement;
    const resetNoTokenBtn = container!.querySelector(
      '[data-testid="sync-reset-from-drive-btn"]',
    ) as HTMLButtonElement;
    expect(signInPausedBtn.disabled).toBe(false);
    expect(resetNoTokenBtn.disabled).toBe(true);
    expect(container!.querySelector('[data-testid="sync-google-signout-btn"]')).toBeNull();

    // Now simulate an active ready session whose sync fails with http_401 while keeping a sealed token
    mockedApi.syncGetStatus
      .mockResolvedValueOnce(
        makeStatus({
          syncStatus: 'ready',
          oauthConfigured: true,
          hasSealedToken: true,
          accountLabel: 'bs.gayme@example.org',
        }),
      )
      .mockResolvedValueOnce(
        makeStatus({
          syncStatus: 'authRequired',
          oauthConfigured: true,
          hasSealedToken: true,
          lastErrorCode: 'http_401',
        }),
      );
    mockedApi.syncGoogleRunNow.mockRejectedValueOnce(new Error('http_401'));

    await act(async () => {
      root!.render(<SyncAndBackupPanel key="reauth-flow" />);
    });

    await act(async () => {
      (container!.querySelector('[data-testid="sync-google-run-now-btn"]') as HTMLButtonElement).click();
    });

    expect(container!.querySelector('[data-testid="sync-status-badge"]')?.textContent).toContain(
      'Cần đăng nhập lại',
    );
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('http_401');
    expect(container!.querySelector('[data-testid="sync-google-signin-btn"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="sync-google-signout-btn"]')).not.toBeNull();
  });

  it('preserves_downloaded_book_success_when_followup_drive_list_fails', async () => {
    const onDataChanged = vi.fn();
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({
        syncStatus: 'ready',
        oauthConfigured: true,
        hasSealedToken: true,
      }),
    );
    mockedApi.syncDriveListBooks
      .mockResolvedValueOnce([
        {
          driveFileId: 'drv-pdf-2',
          name: 'Barash_Airway.pdf',
          sizeBytes: 1024 * 1024,
          modifiedTime: '2026-12-10T07:00:00Z',
          ashBookId: 'book-barash-1',
          ashSha256: 'd'.repeat(64),
          localPresent: false,
        },
      ])
      .mockRejectedValueOnce(new Error('network blip'));
    mockedApi.syncDriveDownloadBook.mockResolvedValueOnce({
      book: {
        id: 'book-barash-1',
        title: 'Barash Clinical Anesthesia',
        authors: 'Barash',
        citationAliases: ['Barash'],
        pageLabelOffset: 0,
        fileRelPath: 'library/books/book-barash-1.pdf',
        fileSha256: 'd'.repeat(64),
        pageCount: 64,
        fileSizeBytes: 1024 * 1024,
        lastOpenedMs: 0,
        createdMs: 1000,
        updatedMs: 1000,
      },
      deduplicated: false,
    });

    await act(async () => {
      root!.render(<SyncAndBackupPanel onDataChanged={onDataChanged} />);
    });

    await act(async () => {
      (container!.querySelector('[data-testid="sync-drive-list-books-btn"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container!.querySelector('[data-testid="sync-drive-download-drv-pdf-2"]') as HTMLButtonElement).click();
    });

    expect(onDataChanged).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[role="alert"]')).toBeNull();
    expect(container!.textContent).toContain('Đã tải "Barash Clinical Anesthesia" (64 trang)');
  });

  it('auto_runs_google_sync_after_downloading_remote_book_when_signed_in_and_active', async () => {
    const onDataChanged = vi.fn();
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({
        syncStatus: 'ready',
        oauthConfigured: true,
        hasSealedToken: true,
      }),
    );
    mockedApi.syncDriveListBooks.mockResolvedValue([
      {
        driveFileId: 'drv-pdf-miller',
        name: 'Miller_9e.pdf',
        sizeBytes: 649 * 1024 * 1024,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'book-miller-9e',
        ashSha256: 'e'.repeat(64),
        localPresent: false,
      },
    ]);
    mockedApi.syncDriveDownloadBook.mockResolvedValueOnce({
      book: {
        id: 'book-miller-9e',
        title: 'Miller 9e',
        authors: 'Gropper',
        citationAliases: ['Miller 9e'],
        pageLabelOffset: 0,
        fileRelPath: 'library/books/book-miller-9e.pdf',
        fileSha256: 'e'.repeat(64),
        pageCount: 120,
        fileSizeBytes: 649 * 1024 * 1024,
        lastOpenedMs: 0,
        createdMs: 1000,
        updatedMs: 0,
      },
      deduplicated: false,
    });
    mockedApi.syncGoogleRunNow.mockResolvedValueOnce({
      uploadedEvents: 0,
      uploadedBlobs: 0,
      pulledEnvelopes: 1,
      syncedAtMs: 2000,
      applyReport: {
        envelopesProcessed: 1,
        eventsApplied: 4,
        eventsSkipped: 0,
        eventsDeferred: 0,
        blobsImported: 0,
        fsrsCardsReplayed: 0,
        sessionsImported: 0,
      },
    });

    await act(async () => {
      root!.render(<SyncAndBackupPanel onDataChanged={onDataChanged} />);
    });

    await act(async () => {
      (container!.querySelector('[data-testid="sync-drive-list-books-btn"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container!.querySelector('[data-testid="sync-drive-download-drv-pdf-miller"]') as HTMLButtonElement).click();
    });

    expect(mockedApi.syncDriveDownloadBook).toHaveBeenCalledWith('drv-pdf-miller', expect.any(Function));
    expect(mockedApi.syncGoogleRunNow).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[role="alert"]')).toBeNull();
    expect(container!.textContent).toContain('Đã tải "Miller 9e" (120 trang)');
    expect(container!.textContent).toContain('Đã đồng bộ metadata/ghi chú (+4)');
    expect(container!.querySelector('[data-testid="sync-cloud-run-report"]')?.textContent)
      .toContain('Tạm hoãn: 0');
    expect(container!.textContent).not.toContain('GMHS .zip');
  });

  it('keeps_book_download_success_and_skips_alert_if_auto_sync_after_download_fails', async () => {
    const onDataChanged = vi.fn();
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({
        syncStatus: 'ready',
        oauthConfigured: true,
        hasSealedToken: true,
      }),
    );
    mockedApi.syncDriveListBooks.mockResolvedValue([
      {
        driveFileId: 'drv-pdf-miller-2',
        name: 'Miller_9e.pdf',
        sizeBytes: 649 * 1024 * 1024,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'book-miller-9e-2',
        ashSha256: 'f'.repeat(64),
        localPresent: false,
      },
    ]);
    mockedApi.syncDriveDownloadBook.mockResolvedValueOnce({
      book: {
        id: 'book-miller-9e-2',
        title: 'Miller 9e',
        authors: 'Gropper',
        citationAliases: ['Miller 9e'],
        pageLabelOffset: 0,
        fileRelPath: 'library/books/book-miller-9e-2.pdf',
        fileSha256: 'f'.repeat(64),
        pageCount: 120,
        fileSizeBytes: 649 * 1024 * 1024,
        lastOpenedMs: 0,
        createdMs: 1000,
        updatedMs: 0,
      },
      deduplicated: false,
    });
    mockedApi.syncGoogleRunNow.mockRejectedValueOnce(new Error('network offline'));

    await act(async () => {
      root!.render(<SyncAndBackupPanel onDataChanged={onDataChanged} />);
    });

    await act(async () => {
      (container!.querySelector('[data-testid="sync-drive-list-books-btn"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container!.querySelector('[data-testid="sync-drive-download-drv-pdf-miller-2"]') as HTMLButtonElement).click();
    });

    expect(mockedApi.syncGoogleRunNow).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[role="alert"]')).toBeNull();
    expect(container!.textContent).toContain('Đã tải "Miller 9e" (120 trang)');
  });
});

it('chặn khôi phục trước picker, hủy picker và báo ZIP lỗi', async () => {
  const changed = vi.fn();
  await act(async () => root!.render(<SyncAndBackupPanel onDataChanged={changed} />));
  const click = (s: string) => act(async () => document.querySelector<HTMLButtonElement>(s)!.click());
  await openSection('backup');
  const restore = '[data-testid="backup-restore-dialog-btn"]';
  await click(restore);
  expect(document.querySelector('.ash-confirm')?.textContent).toContain('Ngay khi bạn chọn tệp ZIP');
  await click('.ash-confirm .secondary-btn');
  expect(mockedApi.backupRestoreZipDialog).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(document.querySelector(restore));
  mockedApi.backupRestoreZipDialog.mockResolvedValueOnce(null).mockRejectedValueOnce('ZIP hỏng');
  await click(restore);
  await click('.ash-confirm .primary-btn');
  expect(container!.textContent).toContain('Đã hủy khôi phục');
  await click(restore);
  await click('.ash-confirm .primary-btn');
  expect(container!.textContent).toContain('ZIP hỏng');
  expect(changed).not.toHaveBeenCalled();
});

it('không reset khi không đọc được outbox hoặc số thay đổi trong lúc xác nhận', async () => {
  const status = makeStatus({ oauthConfigured: true, hasSealedToken: true, syncStatus: 'pausedAfterRestore', pendingOutboxCount: 0 });
  mockedApi.syncGetStatus.mockResolvedValue(status);
  await act(async () => root!.render(<SyncAndBackupPanel />));
  const reset = container!.querySelector<HTMLButtonElement>('[data-testid="sync-reset-from-drive-btn"]')!;
  mockedApi.syncGetStatus.mockRejectedValueOnce('Không đọc được');
  await act(async () => reset.click());
  expect(document.querySelector('.ash-confirm')).toBeNull();
  await act(async () => reset.click());
  expect(document.querySelector('.ash-confirm')?.textContent).toContain('0 thay đổi chưa gửi');
  mockedApi.syncGetStatus.mockResolvedValueOnce({ ...status, pendingOutboxCount: 2 });
  await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm .primary-btn')!.click());
  expect(mockedApi.syncResetFromDrive).not.toHaveBeenCalled();
  expect(container!.textContent).toContain('Trạng thái đồng bộ đã thay đổi');
});

describe('SyncAndBackupPanel · Pitch #5 batch & reconciliation', () => {
  function makeLocalBook(
    id: string,
    title: string,
    sha256: string,
    fileSizeBytes: number,
  ): import('../../lib/tauriApi').LibraryBook {
    return {
      id,
      title,
      authors: '',
      citationAliases: [],
      pageLabelOffset: 0,
      fileRelPath: `library/books/${id}.pdf`,
      fileSha256: sha256,
      pageCount: 50,
      fileSizeBytes,
      lastOpenedMs: null,
      createdMs: 1000,
      updatedMs: 1000,
    };
  }

  it('shows_drive_pending_outbox_immediately_and_reconciles_by_file_size_and_sha256', async () => {
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({
        syncStatus: 'ready',
        oauthConfigured: true,
        hasSealedToken: true,
        pendingOutboxCount: 7,
      }),
    );
    mockedApi.libraryListBooks.mockResolvedValue([
      makeLocalBook('b-local-only', 'Miller Local Only', '1'.repeat(64), 5_000_000),
      makeLocalBook('b-meta-only', 'Barash Metadata Only', '2'.repeat(64), 0),
      makeLocalBook('b-synced', 'Stoelting Synced', '3'.repeat(64), 3_000_000),
    ]);
    mockedApi.syncDriveListBooks.mockResolvedValue([
      {
        driveFileId: 'drv-meta-only',
        name: 'Barash.pdf',
        sizeBytes: 4_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'b-meta-only',
        ashSha256: '2'.repeat(64),
        localPresent: true, // Backend reported true from metadata, but local fileSizeBytes === 0
      },
      {
        driveFileId: 'drv-synced',
        name: 'Stoelting.pdf',
        sizeBytes: 3_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'b-synced',
        ashSha256: '3'.repeat(64),
        localPresent: true,
      },
      {
        driveFileId: 'drv-remote-only',
        name: 'Morgan.pdf',
        sizeBytes: 6_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'b-remote-only',
        ashSha256: '4'.repeat(64),
        localPresent: false,
      },
    ]);

    await act(async () => {
      root!.render(<SyncAndBackupPanel />);
    });

    expect(container!.querySelector('[data-testid="drive-pending-outbox"]')?.textContent).toContain('7');

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-list-books-btn"]')!.click();
    });

    const missingOnDrive = container!.querySelector('[data-testid="drive-missing-on-drive"]')!;
    expect(missingOnDrive.textContent).toContain('Miller Local Only');
    expect(missingOnDrive.textContent).not.toContain('Barash Metadata Only');
    const uploadMissingBtn = container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-upload-missing-btn"]')!;
    expect(uploadMissingBtn.textContent).toContain('Tải lên tất cả sách thiếu (1)');
    expect(uploadMissingBtn.className).toContain('min-h-[48px]');

    const missingLocally = container!.querySelector('[data-testid="drive-missing-locally"]')!;
    expect(missingLocally.textContent).toContain('Barash.pdf');
    expect(missingLocally.textContent).toContain('Morgan.pdf');
    const downloadMissingBtn = container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-download-missing-btn"]')!;
    expect(downloadMissingBtn.textContent).toContain('Tải về tất cả sách thiếu (2)');
    expect(downloadMissingBtn.className).toContain('min-h-[48px]');

    const syncedBooks = container!.querySelector('[data-testid="drive-synced-books"]')!;
    expect(syncedBooks.textContent).toContain('Stoelting.pdf');
  });

  it('batch_upload_sequential_with_progress_and_safe_cancel', async () => {
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({ syncStatus: 'ready', oauthConfigured: true, hasSealedToken: true }),
    );
    mockedApi.libraryListBooks.mockResolvedValue([
      makeLocalBook('b-up-1', 'Book One', 'a'.repeat(64), 2_000_000),
      makeLocalBook('b-up-2', 'Book Two', 'b'.repeat(64), 3_000_000),
    ]);
    mockedApi.syncDriveListBooks.mockResolvedValue([]);

    let resolveFirst!: (entry: import('../../lib/tauriApi').RemoteBookEntry) => void;
    mockedApi.syncDriveUploadBook.mockImplementationOnce((_bookId, onProgress) => {
      onProgress?.(60);
      return new Promise((resolve) => {
        resolveFirst = resolve;
      });
    });

    await act(async () => {
      root!.render(<SyncAndBackupPanel />);
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-list-books-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-upload-missing-btn"]')!.click();
    });

    expect(mockedApi.syncDriveUploadBook).toHaveBeenCalledTimes(1);
    expect(container!.querySelector<HTMLProgressElement>('[data-testid="drive-book-progress"]')?.value).toBe(60);
    expect(container!.querySelector('[data-testid="drive-batch-progress"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="drive-transfer-progress"]')?.textContent).toContain('1/2');

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-batch-cancel-btn"]')!.click();
    });
    expect(container!.querySelector('[data-testid="drive-transfer-progress"]')?.textContent).toContain(
      'Đang dừng sau khi hoàn tất cuốn hiện tại...',
    );

    await act(async () => {
      resolveFirst({
        driveFileId: 'drv-up-1',
        name: 'Book_One.pdf',
        sizeBytes: 2_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'b-up-1',
        ashSha256: 'a'.repeat(64),
        localPresent: true,
      });
    });

    expect(mockedApi.syncDriveUploadBook).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[data-testid="drive-transfer-progress"]')).toBeNull();
    expect(container!.textContent).toContain('Đã dừng tải lên theo yêu cầu (1/2 cuốn đã hoàn tất)');
  });

  it('batch_download_sequential_with_progress_single_post_sync_and_fail_stop', async () => {
    const onDataChanged = vi.fn();
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({ syncStatus: 'ready', oauthConfigured: true, hasSealedToken: true }),
    );
    mockedApi.libraryListBooks.mockResolvedValue([]);
    mockedApi.syncDriveListBooks.mockResolvedValue([
      {
        driveFileId: 'drv-1',
        name: 'Book_1.pdf',
        sizeBytes: 2_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'b-1',
        ashSha256: '1'.repeat(64),
        localPresent: false,
      },
      {
        driveFileId: 'drv-2',
        name: 'Book_2.pdf',
        sizeBytes: 2_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'b-2',
        ashSha256: '2'.repeat(64),
        localPresent: false,
      },
      {
        driveFileId: 'drv-3',
        name: 'Book_3.pdf',
        sizeBytes: 2_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'b-3',
        ashSha256: '3'.repeat(64),
        localPresent: false,
      },
    ]);

    let resolveFirst!: (res: import('../../lib/tauriApi').BookImportResult) => void;
    mockedApi.syncDriveDownloadBook
      .mockImplementationOnce((_id, onProgress) => {
        onProgress?.(50);
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      })
      .mockRejectedValueOnce(new Error('Mất kết nối Drive'));

    mockedApi.syncGoogleRunNow.mockResolvedValueOnce({
      uploadedEvents: 0,
      uploadedBlobs: 0,
      pulledEnvelopes: 1,
      syncedAtMs: 5000,
      applyReport: {
        envelopesProcessed: 1,
        eventsApplied: 3,
        eventsSkipped: 0,
        eventsDeferred: 0,
        blobsImported: 0,
        fsrsCardsReplayed: 0,
        sessionsImported: 0,
      },
    });

    await act(async () => {
      root!.render(<SyncAndBackupPanel onDataChanged={onDataChanged} />);
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-list-books-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-download-missing-btn"]')!.click();
    });

    expect(mockedApi.syncDriveDownloadBook).toHaveBeenCalledTimes(1);
    expect(container!.querySelector<HTMLProgressElement>('[data-testid="drive-book-progress"]')?.value).toBe(50);
    expect(mockedApi.syncGoogleRunNow).not.toHaveBeenCalled();

    await act(async () => {
      resolveFirst({
        book: makeLocalBook('b-1', 'Book 1', '1'.repeat(64), 2_000_000),
        deduplicated: false,
      });
    });

    // Book 2 failed -> Book 3 never attempted, syncGoogleRunNow runs once for the 1 completed book
    expect(mockedApi.syncDriveDownloadBook).toHaveBeenCalledTimes(2);
    expect(mockedApi.syncGoogleRunNow).toHaveBeenCalledTimes(1);
    expect(onDataChanged).toHaveBeenCalledTimes(1);
    const alertText = container!.querySelector('[role="alert"]')?.textContent ?? '';
    expect(alertText).toContain('Book_2.pdf');
    expect(alertText).toContain('Mất kết nối Drive');
    expect(alertText).toContain('1/3');
  });

  it('shows_synced_empty_state_when_no_books_missing', async () => {
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({ syncStatus: 'ready', oauthConfigured: true, hasSealedToken: true }),
    );
    mockedApi.libraryListBooks.mockResolvedValue([
      makeLocalBook('b-ok', 'Miller 9e', '9'.repeat(64), 4_000_000),
    ]);
    mockedApi.syncDriveListBooks.mockResolvedValue([
      {
        driveFileId: 'drv-ok',
        name: 'Miller_9e.pdf',
        sizeBytes: 4_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'b-ok',
        ashSha256: '9'.repeat(64),
        localPresent: true,
      },
    ]);

    await act(async () => {
      root!.render(<SyncAndBackupPanel />);
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-list-books-btn"]')!.click();
    });

    expect(container!.querySelector('[data-testid="drive-books-synced-empty"]')?.textContent).toContain(
      'đồng bộ đầy đủ',
    );
  });

  it('renders_deferred_sources_list_and_preserves_legacy_fallback_when_empty', async () => {
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({ syncStatus: 'ready', oauthConfigured: true, hasSealedToken: true }),
    );
    mockedApi.syncGoogleRunNow.mockResolvedValueOnce({
      uploadedEvents: 0,
      uploadedBlobs: 0,
      pulledEnvelopes: 1,
      syncedAtMs: 5000,
      applyReport: {
        envelopesProcessed: 1,
        eventsApplied: 1,
        eventsSkipped: 0,
        eventsDeferred: 6,
        blobsImported: 0,
        fsrsCardsReplayed: 0,
        sessionsImported: 0,
        deferredSources: [
          { kind: 'book', key: 'sha1', label: 'Miller 9e', eventCount: 4 },
          { kind: 'flashcard', key: 'blob1', label: 'Ảnh thẻ ghi nhớ (abcd1234)', eventCount: 2 },
        ],
      },
    });

    await act(async () => {
      root!.render(<SyncAndBackupPanel />);
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-google-run-now-btn"]')!.click();
    });

    const deferredList = container!.querySelector('[data-testid="sync-deferred-sources"]')!;
    expect(deferredList).not.toBeNull();
    expect(deferredList.textContent).toContain('Miller 9e');
    expect(deferredList.textContent).toContain('4 sự kiện');
    expect(deferredList.textContent).toContain('Ảnh thẻ ghi nhớ (abcd1234)');
    expect(deferredList.textContent).toContain('2 sự kiện');
    expect(container!.textContent).not.toContain('GMHS .zip');

    // Legacy fallback when deferredSources is empty
    mockedApi.syncImportLocalZip.mockResolvedValueOnce({
      envelopesProcessed: 1,
      eventsApplied: 0,
      eventsSkipped: 0,
      eventsDeferred: 2,
      blobsImported: 0,
      fsrsCardsReplayed: 0,
      sessionsImported: 0,
      deferredSources: [],
    });
    await openSection('zip');
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-import-local-btn"]')!.click();
    });
    expect(container!.querySelector('[data-testid="sync-apply-report"]')?.textContent).toMatch(
      /GMHS \.zip.*6 PDF.*đồng bộ lại/,
    );
  });

  it('batch_download_safe_cancel_during_book_1_of_3_runs_single_sync_and_keeps_remaining_books', async () => {
    const onDataChanged = vi.fn();
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({ syncStatus: 'ready', oauthConfigured: true, hasSealedToken: true }),
    );
    const remoteList: import('../../lib/tauriApi').RemoteBookEntry[] = [
      {
        driveFileId: 'drv-c1',
        name: 'Book_1.pdf',
        sizeBytes: 1_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'bc-1',
        ashSha256: '1'.repeat(64),
        localPresent: false,
      },
      {
        driveFileId: 'drv-c2',
        name: 'Book_2.pdf',
        sizeBytes: 1_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'bc-2',
        ashSha256: '2'.repeat(64),
        localPresent: false,
      },
      {
        driveFileId: 'drv-c3',
        name: 'Book_3.pdf',
        sizeBytes: 1_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'bc-3',
        ashSha256: '3'.repeat(64),
        localPresent: false,
      },
    ];
    mockedApi.libraryListBooks
      .mockResolvedValueOnce([])
      .mockResolvedValue([makeLocalBook('bc-1', 'Book 1', '1'.repeat(64), 1_000_000)]);
    mockedApi.syncDriveListBooks.mockResolvedValue(remoteList);

    let resolveFirst!: (res: import('../../lib/tauriApi').BookImportResult) => void;
    mockedApi.syncDriveDownloadBook.mockImplementationOnce((_id, onProgress) => {
      onProgress?.(40);
      return new Promise((resolve) => {
        resolveFirst = resolve;
      });
    });
    mockedApi.syncGoogleRunNow.mockResolvedValueOnce({
      uploadedEvents: 0,
      uploadedBlobs: 0,
      pulledEnvelopes: 1,
      syncedAtMs: 5000,
      applyReport: {
        envelopesProcessed: 1,
        eventsApplied: 2,
        eventsSkipped: 0,
        eventsDeferred: 0,
        blobsImported: 0,
        fsrsCardsReplayed: 0,
        sessionsImported: 0,
      },
    });

    await act(async () => {
      root!.render(<SyncAndBackupPanel onDataChanged={onDataChanged} />);
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-list-books-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-download-missing-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-batch-cancel-btn"]')!.click();
    });

    await act(async () => {
      resolveFirst({
        book: makeLocalBook('bc-1', 'Book 1', '1'.repeat(64), 1_000_000),
        deduplicated: false,
      });
    });

    expect(mockedApi.syncDriveDownloadBook).toHaveBeenCalledTimes(1);
    expect(mockedApi.syncGoogleRunNow).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[role="alert"]')).toBeNull();
    expect(container!.textContent).toContain('Đã dừng tải về theo yêu cầu (1/3 cuốn đã tải xong)');
    const missingLocally = container!.querySelector('[data-testid="drive-missing-locally"]')!;
    expect(missingLocally.textContent).not.toContain('Book_1.pdf');
    expect(missingLocally.textContent).toContain('Book_2.pdf');
    expect(missingLocally.textContent).toContain('Book_3.pdf');
  });

  it('batch_upload_book_2_of_3_failure_stops_before_book_3_and_names_book_2', async () => {
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({ syncStatus: 'ready', oauthConfigured: true, hasSealedToken: true }),
    );
    mockedApi.libraryListBooks.mockResolvedValue([
      makeLocalBook('bu-1', 'Upload One', 'a'.repeat(64), 1_000_000),
      makeLocalBook('bu-2', 'Upload Two', 'b'.repeat(64), 1_000_000),
      makeLocalBook('bu-3', 'Upload Three', 'c'.repeat(64), 1_000_000),
    ]);
    mockedApi.syncDriveListBooks.mockResolvedValue([]);

    mockedApi.syncDriveUploadBook
      .mockResolvedValueOnce({
        driveFileId: 'drv-u1',
        name: 'Upload_One.pdf',
        sizeBytes: 1_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'bu-1',
        ashSha256: 'a'.repeat(64),
        localPresent: true,
      })
      .mockRejectedValueOnce(new Error('HTTP 503 Drive busy'));

    await act(async () => {
      root!.render(<SyncAndBackupPanel />);
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-list-books-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-upload-missing-btn"]')!.click();
    });

    expect(mockedApi.syncDriveUploadBook).toHaveBeenCalledTimes(2);
    expect(mockedApi.syncGoogleRunNow).not.toHaveBeenCalled();
    const alertText = container!.querySelector('[role="alert"]')?.textContent ?? '';
    expect(alertText).toContain('Upload Two');
    expect(alertText).toContain('HTTP 503 Drive busy');
    expect(alertText).toContain('1/3');
  });

  it('batch_download_book_1_failure_skips_post_sync', async () => {
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({ syncStatus: 'ready', oauthConfigured: true, hasSealedToken: true }),
    );
    mockedApi.libraryListBooks.mockResolvedValue([]);
    mockedApi.syncDriveListBooks.mockResolvedValue([
      {
        driveFileId: 'drv-f1',
        name: 'Fail_First.pdf',
        sizeBytes: 1_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'bf-1',
        ashSha256: '1'.repeat(64),
        localPresent: false,
      },
      {
        driveFileId: 'drv-f2',
        name: 'Never_Started.pdf',
        sizeBytes: 1_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'bf-2',
        ashSha256: '2'.repeat(64),
        localPresent: false,
      },
    ]);
    mockedApi.syncDriveDownloadBook.mockRejectedValueOnce(new Error('SHA-256 mismatch'));

    await act(async () => {
      root!.render(<SyncAndBackupPanel />);
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-list-books-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-download-missing-btn"]')!.click();
    });

    expect(mockedApi.syncDriveDownloadBook).toHaveBeenCalledTimes(1);
    expect(mockedApi.syncGoogleRunNow).not.toHaveBeenCalled();
    const alertText = container!.querySelector('[role="alert"]')?.textContent ?? '';
    expect(alertText).toContain('Fail_First.pdf');
    expect(alertText).toContain('0/2');
  });
});
