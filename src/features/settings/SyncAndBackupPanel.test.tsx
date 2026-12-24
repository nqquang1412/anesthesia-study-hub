import { act } from 'react';
import { beginStoreRestore, invalidateStoreGeneration } from '../../lib/storeGeneration';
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
    backupPreflightZipDialog: vi.fn(),
    backupPreflightInternal: vi.fn(),
    backupConfirmRestore: vi.fn(),
    backupCancelRestorePreflight: vi.fn(),
    libraryListBooks: vi.fn(),
  },
}));

import {
  ashApi,
  type BackupEntrySummary,
  type RestorePreflightDto,
  type RestoreResult,
  type SyncDeviceStatusDto,
} from '../../lib/tauriApi';
import { RESTORE_CLEANUP_WARNING_VI } from '../../lib/restoreErrors';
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
      backupKind: 'manual',
    },
  ];
}

function makePreflight(overrides: Partial<RestorePreflightDto> = {}): RestorePreflightDto {
  return {
    token: 'tok-1234',
    sourceKind: 'externalZip',
    sourceFileName: null,
    displayName: 'ash_backup.zip',
    archiveSha256: 'a'.repeat(64),
    archiveBytes: 65536,
    schemaVersion: 1,
    createdAtUtc: '2026-12-10T01:00:00Z',
    includesPdfs: false,
    fileCount: 2,
    pdfFileCount: 0,
    mediaFileCount: 0,
    totalExpandedBytes: 120_000,
    backupCounts: {
      questionCount: 10,
      flashcardCount: 5,
      srsReviewCount: 3,
      bookCount: 1,
      hasInProgressExam: false,
    },
    liveStoreUnavailable: false,
    liveCounts: {
      questionCount: 12,
      flashcardCount: 6,
      srsReviewCount: 3,
      bookCount: 1,
      hasInProgressExam: false,
    },
    isLiveStoreEmpty: false,
    requiresOverwriteAck: true,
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
    ...overrides,
  };
}

function makeRestoreResult(overrides: Partial<RestoreResult> = {}): RestoreResult {
  return {
    schemaVersion: 1,
    restoredFiles: 2,
    restoredPdfs: 0,
    syncPaused: false,
    preRestoreBackupFile: 'ash_backup_pre_restore_20261217.zip',
    activeExamSessionId: null,
    recoveredFromLockedStore: false,
    cleanupWarning: null,
    ...overrides,
  };
}

async function openSection(id: 'drive' | 'zip' | 'backup') {
  const button = container!.querySelector<HTMLButtonElement>(`[aria-controls="settings-sync-${id}"]`)!;
  await act(async () => button.click());
  expect(button.getAttribute('aria-checked')).toBe('true');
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
  expect(mockedApi.backupPreflightZipDialog).not.toHaveBeenCalled();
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
    await act(async () => fail('Google Drive API error: Tải lên bị gián đoạn. Hãy kiểm tra mạng và thử lại.'));
    expect(container!.querySelector('progress')).toBeNull();
    expect(container!.textContent).toContain('Tải lên bị gián đoạn. Hãy kiểm tra mạng và thử lại.');
    expect(container!.textContent).not.toContain('Google Drive API error');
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

  it('#211: đổi kho khi đợi nhập ZIP đồng bộ thì báo lỗi', async () => {
    await act(async () => root!.render(<SyncAndBackupPanel />));
    await openSection('zip');
    const guard = await beginStoreRestore();
    await act(async () => container!.querySelector<HTMLButtonElement>('[data-testid="sync-import-local-btn"]')!.click());
    await act(async () => { guard.commit(); });
    expect(mockedApi.syncImportLocalZip).not.toHaveBeenCalled();
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Kho dữ liệu đã thay đổi');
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
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="cancel"]')!.click());
    expect(mockedApi.syncResetFromDrive).not.toHaveBeenCalled();
    await act(async () => reset.click());
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(1);
    expect(onDataChanged).toHaveBeenCalledTimes(1);
    expect(onDataChanged).toHaveBeenCalledWith('driveReset');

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

  it.each([
    ['windows', 'http_401', 'Đã hủy đăng nhập Google.'],
    ['android', 'auth_required', 'network offline'],
  ])('giữ tạm dừng sau khôi phục khi đăng nhập lại trên %s (%s)', async (platform, lastErrorCode, failure) => {
    const paused = makeStatus({
      syncStatus: 'pausedAfterRestore', oauthConfigured: true, hasSealedToken: true, lastErrorCode,
    });
    mockedApi.syncGetStatus.mockResolvedValue(paused);
    await act(async () => root!.render(<SyncAndBackupPanel platform={platform} />));
    const button = (id: string) => container!.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
    const signIn = () => button('sync-google-signin-btn');
    expect(signIn()?.disabled).toBe(false);
    expect(button('sync-google-signout-btn')).not.toBeNull();
    mockedApi.syncGoogleSignIn.mockRejectedValueOnce(failure);
    await act(async () => signIn()!.click());
    expect(signIn()?.disabled).toBe(false);
    expect(container!.textContent).toContain(lastErrorCode);
    expect(container!.querySelector('[data-testid="sync-paused-after-restore-banner"]')).not.toBeNull();

    mockedApi.syncGoogleSignIn.mockResolvedValueOnce({ ...paused, lastErrorCode: null });
    await act(async () => signIn()!.click());
    expect(mockedApi.syncGoogleSignIn).toHaveBeenCalledTimes(2);
    expect(signIn()).toBeNull();
    expect(container!.textContent).not.toContain(lastErrorCode);
    expect(button('sync-google-run-now-btn')?.disabled).toBe(true);
    expect(button('sync-resume-after-restore-btn')?.disabled).toBe(false);
    expect(button('sync-reset-from-drive-btn')?.disabled).toBe(false);
    expect(mockedApi.syncGoogleSignOut).not.toHaveBeenCalled();
    expect(mockedApi.syncResumeAfterRestore).not.toHaveBeenCalled();
    expect(mockedApi.syncResetFromDrive).not.toHaveBeenCalled();
    expect(mockedApi.syncGoogleRunNow).not.toHaveBeenCalled();
  });

  it('không yêu cầu đăng nhập lại vì lỗi khác khi đang tạm dừng', async () => {
    mockedApi.syncGetStatus.mockResolvedValue(makeStatus({
      syncStatus: 'pausedAfterRestore', oauthConfigured: true, hasSealedToken: true, lastErrorCode: 'http_503',
    }));
    await act(async () => root!.render(<SyncAndBackupPanel />));
    expect(container!.querySelector('[data-testid="sync-google-signin-btn"]')).toBeNull();
    expect(container!.querySelector<HTMLButtonElement>('[data-testid="sync-google-run-now-btn"]')?.disabled).toBe(true);
  });

  it('vẫn báo lỗi học liệu khi trạng thái v1 đã sẵn sàng', async () => {
    const ready = makeStatus({ syncStatus: 'ready', oauthConfigured: true, hasSealedToken: true });
    mockedApi.syncGetStatus.mockResolvedValueOnce(ready).mockResolvedValueOnce({ ...ready, pendingOutboxCount: 0 });
    const message = 'Đã đồng bộ v1. Chưa thể đồng bộ học liệu, hãy thử lại.';
    mockedApi.syncGoogleRunNow.mockRejectedValueOnce(`invalid sync envelope or archive: OSCE & Sổ tay: ${message}`);
    await act(async () => root!.render(<SyncAndBackupPanel />));
    const run = container!.querySelector<HTMLButtonElement>('[data-testid="sync-google-run-now-btn"]')!;
    await act(async () => run.click());
    expect(mockedApi.syncGetStatus).toHaveBeenCalledTimes(2);
    expect(container!.querySelector('[data-testid="sync-status-badge"]')?.textContent).toContain('Sẵn sàng');
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain(message);
    expect(run.disabled).toBe(false);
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
    const alertText = container!.querySelector('[role="alert"]')?.textContent ?? '';
    expect(alertText).toContain('Phiên đăng nhập Google Drive');
    expect(alertText).toContain('Hãy đăng nhập lại');
    expect(alertText).not.toContain('http_401');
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

it('mở Preflight trước khi khôi phục, chặn khi thiếu ACK, tôn trọng IME/Escape và hủy vé sạch sẽ (T15, T17)', async () => {
  const changed = vi.fn();
  await act(async () => root!.render(<SyncAndBackupPanel onDataChanged={changed} />));
  const click = (s: string) => act(async () => document.querySelector<HTMLButtonElement>(s)!.click());
  await openSection('backup');
  const restoreSel = '[data-testid="backup-restore-dialog-btn"]';

  // 1) Người dùng hủy picker (null) -> báo hủy, không mở modal, trả focus
  mockedApi.backupPreflightZipDialog.mockResolvedValueOnce(null);
  await click(restoreSel);
  expect(container!.textContent).toContain('Đã hủy khôi phục');
  expect(document.querySelector('[data-testid="restore-preflight-dialog"]')).toBeNull();
  expect(changed).not.toHaveBeenCalled();

  // 2) Preflight thành công -> mở RestorePreflightDialog, Confirm bị khóa tới khi tích checkbox (kể cả khi srsReviewCount bằng nhau - T15)
  const dto1 = makePreflight({
    token: 'tok-ack-1',
    livePendingResourceOutboxCount: 2,
  });
  mockedApi.backupPreflightZipDialog.mockResolvedValueOnce(dto1);
  await click(restoreSel);
  const dialog = document.querySelector<HTMLDialogElement>('[data-testid="restore-preflight-dialog"]')!;
  expect(dialog).not.toBeNull();
  expect(dialog.textContent).toContain('2 thay đổi học liệu lâm sàng chưa đồng bộ');

  const confirmBtn = () => document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!;
  const ackCheckbox = () => document.querySelector<HTMLInputElement>('[data-testid="restore-overwrite-ack-checkbox"]')!;
  expect(confirmBtn().disabled).toBe(true);

  // T17: IME đang soạn (isComposing / keyCode 229) trên phím Escape KHÔNG được đóng modal!
  await act(async () => {
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true, cancelable: true }));
  });
  expect(document.querySelector('[data-testid="restore-preflight-dialog"]')).not.toBeNull();
  expect(mockedApi.backupCancelRestorePreflight).not.toHaveBeenCalled();

  // Escape thật (hoặc Android Back cancel) hủy vé và gọi backupCancelRestorePreflight
  await act(async () => {
    dialog.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }));
  });
  expect(document.querySelector('[data-testid="restore-preflight-dialog"]')).toBeNull();
  expect(mockedApi.backupCancelRestorePreflight).toHaveBeenCalledWith('tok-ack-1');
  expect(changed).not.toHaveBeenCalled();

  // 3) Mở lại, tích checkbox và xác nhận -> gọi backupConfirmRestore('tok-ack-2', true) + T35 cleanupWarning!
  mockedApi.backupPreflightZipDialog.mockResolvedValueOnce(makePreflight({ token: 'tok-ack-2' }));
  mockedApi.backupConfirmRestore.mockResolvedValueOnce(
    makeRestoreResult({
      restoredFiles: 7,
      cleanupWarning: 'Xóa tệp ZIP tạm sau khi khôi phục gặp lỗi: C:\\Users\\dr\\tmp\\bk.zip (os error 5)',
    }),
  );
  await click(restoreSel);
  await act(async () => ackCheckbox().click());
  expect(confirmBtn().disabled).toBe(false);
  await act(async () => confirmBtn().click());
  expect(mockedApi.backupConfirmRestore).toHaveBeenCalledWith('tok-ack-2', true);
  expect(changed).toHaveBeenCalledWith('restore', null);
  const cleanupEl = container!.querySelector('[data-testid="restore-cleanup-warning"]');
  expect(cleanupEl?.textContent).toBe(RESTORE_CLEANUP_WARNING_VI);
  expect(cleanupEl?.textContent).not.toMatch(/C:\\|bk\.zip|os error/i);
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
  await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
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

  it('#211: đổi kho sau cuốn đầu chặn tải tiếp và đồng bộ tự động', async () => {
    mockedApi.syncGetStatus.mockResolvedValue(makeStatus({ syncStatus: 'ready', oauthConfigured: true, hasSealedToken: true }));
    mockedApi.syncDriveListBooks.mockResolvedValue([1, 2].map(i => ({
      driveFileId: 'd' + i, name: i + '.pdf', sizeBytes: 100, modifiedTime: '2026-12-10T07:00:00Z',
      ashBookId: 'b' + i, ashSha256: String(i).repeat(64), localPresent: false,
    })));
    mockedApi.syncDriveDownloadBook.mockImplementationOnce(async () => {
      invalidateStoreGeneration();
      return { book: makeLocalBook('b1', '1.pdf', '1'.repeat(64), 100), deduplicated: false };
    });
    await act(async () => root!.render(<SyncAndBackupPanel />));
    const click = (id: string) => act(async () => container!.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!.click());
    await click('sync-drive-list-books-btn');
    await click('sync-drive-download-missing-btn');
    expect(mockedApi.syncDriveDownloadBook).toHaveBeenCalledTimes(1);
    expect(mockedApi.syncGoogleRunNow).not.toHaveBeenCalled();
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Kho dữ liệu đã thay đổi');
  });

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
    expect(uploadMissingBtn.className).toContain('min-h-touch');

    const missingLocally = container!.querySelector('[data-testid="drive-missing-locally"]')!;
    expect(missingLocally.textContent).toContain('Barash.pdf');
    expect(missingLocally.textContent).toContain('Morgan.pdf');
    const downloadMissingBtn = container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-download-missing-btn"]')!;
    expect(downloadMissingBtn.textContent).toContain('Tải về tất cả sách thiếu (2)');
    expect(downloadMissingBtn.className).toContain('min-h-touch');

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
      .mockRejectedValueOnce(new Error('Google Drive API error: WinHTTP WinHttpSendRequest failed with Win32 error 12007'));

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
    expect(alertText).toContain('Không thể kết nối hoặc đồng bộ với Google Drive lúc này');
    expect(alertText).not.toContain('WinHTTP');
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
    expect(alertText).not.toContain('HTTP 503 Drive busy');
    expect(alertText).toContain('Không thể kết nối hoặc đồng bộ với Google Drive lúc này');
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
    expect(alertText).not.toContain('SHA-256 mismatch');
    expect(alertText).toContain('không khớp mã kiểm tra toàn vẹn');
    expect(alertText).toContain('0/2');
  });

  it('RM-28 · lọc chuỗi IPC thô ở tải lên/tải về hàng loạt và rescueNotice (không rò URI/token/java/mã lỗi)', async () => {
    mockedApi.syncGetStatus.mockResolvedValue(
      makeStatus({ syncStatus: 'ready', oauthConfigured: true, hasSealedToken: true }),
    );
    mockedApi.libraryListBooks.mockResolvedValue([
      makeLocalBook('leak-u1', 'C:\\Users\\dr\\Miller.pdf', 'a'.repeat(64), 1_000_000),
    ]);
    mockedApi.syncDriveListBooks.mockResolvedValue([
      {
        driveFileId: 'drv-leak-1',
        name: '{"token":"ya29.leak"}',
        sizeBytes: 1_000_000,
        modifiedTime: '2026-12-10T07:00:00Z',
        ashBookId: 'bf-leak-1',
        ashSha256: '9'.repeat(64),
        localPresent: false,
      },
    ]);
    mockedApi.syncDriveUploadBook.mockRejectedValueOnce(
      new Error(
        'Google Drive API error: plugin invoke failed: HTTP_ERROR: java.io.IOException: Bearer ya29.secretToken content://com.android.providers.downloads/document/7 (os error 5)',
      ),
    );
    mockedApi.syncDriveDownloadBook.mockRejectedValueOnce(
      new Error('HTTP request failed (status=401): Unauthorized Bearer ya29.secretToken'),
    );

    await act(async () => root!.render(<SyncAndBackupPanel />));
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-list-books-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-upload-missing-btn"]')!.click();
    });
    const uploadAlert = container!.querySelector('[role="alert"]')?.textContent ?? '';
    expect(uploadAlert).toContain('"tệp sách"');
    expect(uploadAlert).not.toMatch(/C:\\|Miller\.pdf|plugin invoke failed|HTTP_ERROR|java\.|Bearer|ya29\.|content:\/\/|os error/i);
    expect(uploadAlert).toContain('Google Drive');

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="sync-drive-download-missing-btn"]')!.click();
    });
    const downloadAlert = container!.querySelector('[role="alert"]')?.textContent ?? '';
    expect(downloadAlert).toContain('"tệp sách"');
    expect(downloadAlert).not.toMatch(/token|HTTP request failed|status=401|Unauthorized|Bearer|ya29\./i);
    expect(downloadAlert).toContain('Phiên đăng nhập Google Drive đã hết hạn');

    await act(async () =>
      root!.render(
        <SyncAndBackupPanel
          rescueMode={true}
          rescueNotice="unsupported_schema_version:2"
        />,
      ),
    );
    const rescueBanner = container!.querySelector('[data-testid="rescue-mode-banner"]')?.textContent ?? '';
    expect(rescueBanner).toContain('Kho hiện tại dùng cấu trúc dữ liệu phiên bản 2');
    expect(rescueBanner).not.toContain('unsupported_schema_version');
  });

  it('T16/G4-Có: khôi phục từ danh sách sao lưu nội bộ giữ tab Sao lưu, hiện nhãn backupKind và nút >=48dp', async () => {
    mockedApi.backupListVerified.mockResolvedValue([
      {
        fileName: 'ash_backup_auto_20261210T010000_000Z.zip',
        archivePath: 'd:\\data\\backups\\ash_backup_auto_20261210T010000_000Z.zip',
        createdAtUtc: '2026-12-10T01:00:00Z',
        schemaVersion: 1,
        fileCount: 4,
        includesPdfs: true,
        archiveBytes: 131072,
        backupKind: 'auto',
      },
      {
        fileName: 'ash_backup_pre_restore_20261211T010000_000Z.zip',
        archivePath: 'd:\\data\\backups\\ash_backup_pre_restore_20261211T010000_000Z.zip',
        createdAtUtc: '2026-12-11T01:00:00Z',
        schemaVersion: 1,
        fileCount: 3,
        includesPdfs: false,
        archiveBytes: 65536,
        backupKind: 'preRestore',
      },
    ]);
    mockedApi.backupPreflightInternal.mockResolvedValueOnce(
      makePreflight({
        token: 'tok-int-1',
        sourceKind: 'internalBackup',
        sourceFileName: 'ash_backup_auto_20261210T010000_000Z.zip',
        displayName: 'ash_backup_auto_20261210T010000_000Z.zip',
        isLiveStoreEmpty: true,
        requiresOverwriteAck: false,
      }),
    );
    mockedApi.backupConfirmRestore.mockResolvedValueOnce(makeRestoreResult());

    await act(async () => root!.render(<SyncAndBackupPanel />));
    await openSection('backup');

    expect(
      container!.querySelector('[data-testid="backup-kind-ash_backup_auto_20261210T010000_000Z.zip"]')?.textContent,
    ).toBe('Hằng ngày');
    expect(
      container!.querySelector('[data-testid="backup-kind-ash_backup_pre_restore_20261211T010000_000Z.zip"]')?.textContent,
    ).toBe('Trước khôi phục');

    const intBtn = container!.querySelector<HTMLButtonElement>(
      '[data-testid="backup-restore-internal-ash_backup_auto_20261210T010000_000Z.zip"]',
    )!;
    expect(intBtn.className).toContain('min-h-touch');
    await act(async () => intBtn.click());
    expect(mockedApi.backupPreflightInternal).toHaveBeenCalledWith(
      'ash_backup_auto_20261210T010000_000Z.zip',
    );
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click();
    });
    expect(mockedApi.backupConfirmRestore).toHaveBeenCalledWith('tok-int-1', false);

    // T16: Không nhảy tab sang 'drive' khi khôi phục kho thường!
    const backupTabBtn = container!.querySelector<HTMLButtonElement>('[aria-controls="settings-sync-backup"]')!;
    expect(backupTabBtn.getAttribute('aria-checked')).toBe('true');
  });

  it('T27/T50/T33/T34/T49: cảnh báo PDF rỗng/lệch SHA, thiếu đĩa và nút Kiểm tra lại khi live_store_changed_recheck', async () => {
    await act(async () => root!.render(<SyncAndBackupPanel />));
    await openSection('backup');

    // Preflight hiển thị cảnh báo T33 (gắn cờ PDF nhưng 0 tệp), T34 (lệch SHA-256) và thiếu đĩa
    mockedApi.backupPreflightInternal.mockResolvedValueOnce(
      makePreflight({
        token: 'tok-recheck-old',
        sourceKind: 'internalBackup',
        sourceFileName: 'ash_backup_20261210_010000Z.zip',
        displayName: 'ash_backup_20261210_010000Z.zip',
        includesPdfs: true,
        pdfFileCount: 0,
        backupBooksMismatchedPdfOnDeviceCount: 2,
        insufficientDiskSpace: true,
      }),
    );
    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>(
          '[data-testid="backup-restore-internal-ash_backup_20261210_010000Z.zip"]',
        )!
        .click();
    });
    expect(document.querySelector('[data-testid="restore-preflight-pdf-alerts"]')?.textContent).toContain(
      '0 giáo trình PDF',
    );
    expect(document.querySelector('[data-testid="restore-preflight-pdf-alerts"]')?.textContent).toContain(
      'khác mã SHA-256',
    );
    expect(document.querySelector('[data-testid="restore-preflight-disk-error"]')).not.toBeNull();
    expect(
      document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.disabled,
    ).toBe(true);
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-cancel-btn"]')!.click();
    });

    // Khi confirm gặp live_store_changed_recheck -> giữ dialog mở + hiện nút Kiểm tra lại 1 chạm
    mockedApi.backupPreflightInternal
      .mockResolvedValueOnce(
        makePreflight({
          token: 'tok-stale',
          sourceKind: 'internalBackup',
          sourceFileName: 'ash_backup_20261210_010000Z.zip',
          displayName: 'ash_backup_20261210_010000Z.zip',
        }),
      )
      .mockResolvedValueOnce(
        makePreflight({
          token: 'tok-fresh',
          sourceKind: 'internalBackup',
          sourceFileName: 'ash_backup_20261210_010000Z.zip',
          displayName: 'ash_backup_20261210_010000Z.zip',
          livePendingSyncOutboxCount: 4,
        }),
      );
    mockedApi.backupConfirmRestore
      .mockRejectedValueOnce('live_store_changed_recheck')
      .mockResolvedValueOnce(makeRestoreResult());

    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>(
          '[data-testid="backup-restore-internal-ash_backup_20261210_010000Z.zip"]',
        )!
        .click();
    });
    await act(async () => {
      document.querySelector<HTMLInputElement>('[data-testid="restore-overwrite-ack-checkbox"]')!.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click();
    });

    const recheckBtn = document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-recheck-btn"]')!;
    expect(recheckBtn).not.toBeNull();
    expect(
      document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.disabled,
    ).toBe(true);

    await act(async () => recheckBtn.click());
    expect(document.querySelector('[data-testid="restore-preflight-outbox-warning"]')?.textContent).toContain(
      '4 sự kiện đồng bộ',
    );
    await act(async () => {
      document.querySelector<HTMLInputElement>('[data-testid="restore-overwrite-ack-checkbox"]')!.click();
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click();
    });
    expect(mockedApi.backupConfirmRestore).toHaveBeenLastCalledWith('tok-fresh', true);
  });

  it('T41/T42: tải danh sách sao lưu độc lập khi Sync lỗi và hoạt động đầy đủ ở rescueMode', async () => {
    // T41 case 1: Sync & Library lỗi nhưng backupListVerified vẫn hiện bình thường
    mockedApi.syncGetStatus.mockRejectedValueOnce(new Error('Sync tạm thời lỗi'));
    mockedApi.libraryListBooks.mockRejectedValueOnce(new Error('Thư viện lỗi'));
    mockedApi.backupListVerified.mockResolvedValueOnce(makeBackups());

    await act(async () => root!.render(<SyncAndBackupPanel />));
    await openSection('backup');
    expect(container!.querySelector('#settings-sync-backup')?.textContent).toContain(
      'ash_backup_20261210_010000Z.zip',
    );

    // T41 case 2 & T42: rescueMode không gọi syncGetStatus/libraryListBooks, lỗi backupListVerified vẫn cho chọn ZIP ngoài
    vi.clearAllMocks();
    mockedApi.backupListVerified.mockRejectedValueOnce(new Error('Thư mục backup lỗi'));
    mockedApi.backupPreflightZipDialog.mockResolvedValueOnce(
      makePreflight({
        token: 'tok-rescue',
        liveStoreUnavailable: true,
        liveCounts: null,
        rescueCopyRequired: true,
        requiresOverwriteAck: true,
      }),
    );

    await act(async () =>
      root!.render(<SyncAndBackupPanel rescueMode={true} rescueNotice="Kho đang khóa (recovery_required)" />),
    );
    expect(mockedApi.syncGetStatus).not.toHaveBeenCalled();
    expect(mockedApi.libraryListBooks).not.toHaveBeenCalled();
    const rescueText = container!.querySelector('[data-testid="rescue-mode-banner"]')?.textContent ?? '';
    expect(rescueText).toContain('chế độ Cứu hộ');
    expect(rescueText).not.toContain('recovery_required');
    expect(container!.querySelector('[data-testid="backup-daily-check-btn"]')).toBeNull();
    expect(container!.querySelector('[data-testid="backup-list-error"]')).not.toBeNull();

    const extRestoreBtn = container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!;
    expect(extRestoreBtn.disabled).toBe(false);
    await act(async () => extRestoreBtn.click());
    expect(
      document.querySelector('[data-testid="restore-preflight-comparison"]')?.textContent,
    ).toContain('Không đọc được (kho đang khóa)');
  });

  it('T35/T36: hủy vé preflight khi phản hồi về muộn sau unmount và chặn nhấn Xác nhận hai lần', async () => {
    // T36: double-click Confirm chỉ gửi 1 IPC backupConfirmRestore
    let resolveConfirm!: (value: RestoreResult) => void;
    mockedApi.backupPreflightZipDialog.mockResolvedValueOnce(
      makePreflight({ token: 'tok-single-confirm', isLiveStoreEmpty: true, requiresOverwriteAck: false }),
    );
    mockedApi.backupConfirmRestore.mockImplementationOnce(
      () =>
        new Promise<RestoreResult>((resolve) => {
          resolveConfirm = resolve;
        }),
    );

    await act(async () => root!.render(<SyncAndBackupPanel />));
    await openSection('backup');
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
    });

    const confirmBtn = document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!;
    await act(async () => {
      confirmBtn.click();
      confirmBtn.click();
    });
    expect(mockedApi.backupConfirmRestore).toHaveBeenCalledTimes(1);
    expect(mockedApi.backupConfirmRestore).toHaveBeenCalledWith('tok-single-confirm', false);

    await act(async () => {
      resolveConfirm({
        schemaVersion: 1,
        restoredFiles: 2,
        restoredPdfs: 0,
        syncPaused: true,
        preRestoreBackupFile: 'ash_backup_pre_restore_20261217.zip',
        activeExamSessionId: null,
        recoveredFromLockedStore: false,
        cleanupWarning: null,
      });
    });

    // T35: preflight về muộn sau khi component unmount phải tự hủy vé thay vì bỏ mồ côi
    let resolveLatePreflight!: (value: RestorePreflightDto | null) => void;
    mockedApi.backupPreflightZipDialog.mockImplementationOnce(
      () =>
        new Promise<RestorePreflightDto | null>((resolve) => {
          resolveLatePreflight = resolve;
        }),
    );
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
    });
    await act(async () => {
      root!.unmount();
    });
    root = null;
    await act(async () => {
      resolveLatePreflight(makePreflight({ token: 'tok-late-unmount' }));
    });
    expect(mockedApi.backupCancelRestorePreflight).toHaveBeenCalledWith('tok-late-unmount');
  });

  it('QA-W2-01: hiển thị thông báo tệp đang bị khóa (storage_busy) thay vì báo nhầm gói ZIP hỏng', async () => {
    mockedApi.backupPreflightZipDialog.mockRejectedValueOnce('storage_busy');

    await act(async () => root!.render(<SyncAndBackupPanel />));
    await openSection('backup');
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
    });

    const alertText = container!.querySelector('[role="alert"]')?.textContent ?? '';
    expect(alertText).toContain('tệp đang bị khóa');
    expect(alertText).not.toContain('không hợp lệ hoặc sai chữ ký toàn vẹn');
  });

  describe('Issue #247 (RM-29) · phản hồi xuất, khôi phục và sao lưu gần nhất', () => {
    it('xuất xong chỉ báo một nơi gọn, bọc tên bằng <bdi>, bỏ ký tự điều khiển/bidi, không lộ đường dẫn/URI', async () => {
      await act(async () => root!.render(<SyncAndBackupPanel />));
      await openSection('backup');

      // 1) Windows: chỉ một thông báo gọn "Đã lưu <tên tệp> · 631,5 KiB", không còn khối phụ
      mockedApi.backupExportZipDialog.mockResolvedValueOnce({
        archivePath: 'D:\\Users\\dr.ngoc\\Backups\\gmhs_ca_nhan.zip',
        displayName: 'gmhs_ca_nhan.zip',
        archiveSha256: '1'.repeat(64),
        archiveBytes: 646_656,
        fileCount: 8,
        includesPdfs: false,
        prunedCount: 0,
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-export-dialog-btn"]')!.click();
      });
      expect(container!.querySelector('[data-testid="backup-export-result"]')).toBeNull();
      expect(container!.textContent).not.toContain('Đã xuất bản sao thủ công');
      const statusEl = container!.querySelector('[role="status"]')!;
      expect(statusEl.textContent).toBe('Đã lưu gmhs_ca_nhan.zip · 631,5 KiB');
      const exportBdi = statusEl.querySelector<HTMLElement>('[data-testid="backup-export-filename"]')!;
      expect(exportBdi.tagName).toBe('BDI');
      expect(exportBdi.className).toContain('wrap-anywhere');
      expect(container!.textContent).not.toContain('D:\\Users\\dr.ngoc');

      // 2) Ký tự C0/C1/bidi bị bỏ mà không cắt tên dài
      const longClean = `${'ban_sao_dai_'.repeat(12)}.zip`;
      mockedApi.backupExportZipDialog.mockResolvedValueOnce({
        archivePath: `C:\\Backups\\${longClean}`,
        displayName: `\u202E\u200E\u0085${longClean}\u2066`,
        archiveSha256: '2'.repeat(64),
        archiveBytes: 120_000,
        fileCount: 4,
        includesPdfs: true,
        prunedCount: 0,
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-export-dialog-btn"]')!.click();
      });
      expect(container!.querySelector('[data-testid="backup-export-filename"]')?.textContent).toBe(
        longClean,
      );
      expect(container!.textContent).not.toContain('C:\\Backups');

      // 3) Android SAF không lấy được tên -> báo đúng ngắn gọn, không đoán
      mockedApi.backupExportZipDialog.mockResolvedValueOnce({
        archivePath: '',
        archiveSha256: '4'.repeat(64),
        archiveBytes: 646_656,
        fileCount: 5,
        includesPdfs: false,
        prunedCount: 0,
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-export-dialog-btn"]')!.click();
      });
      expect(container!.querySelector('[data-testid="backup-export-filename"]')).toBeNull();
      expect(container!.querySelector('[role="status"]')?.textContent).toBe(
        'Đã lưu bản sao · 631,5 KiB. Không đọc được tên tệp.',
      );

      // 4) URI lọt vào displayName -> từ chối, không rò content://
      mockedApi.backupExportZipDialog.mockResolvedValueOnce({
        archivePath: 'content://com.android.externalstorage.documents/document/primary%3Asecret.zip',
        displayName: 'content://com.android.externalstorage.documents/document/primary%3Asecret.zip',
        archiveSha256: '5'.repeat(64),
        archiveBytes: 128_000,
        fileCount: 3,
        includesPdfs: false,
        prunedCount: 0,
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-export-dialog-btn"]')!.click();
      });
      expect(container!.querySelector('[data-testid="backup-export-filename"]')).toBeNull();
      expect(container!.textContent).not.toContain('content://');

      // 5) Sao lưu tự động xong: không có hộp kết quả riêng (chỉ status + cập nhật danh sách/Sao lưu gần nhất)
      mockedApi.backupRunDailyAutoCheck.mockResolvedValueOnce({
        created: true,
        backup: {
          archivePath: 'D:\\data\\backups\\ash_backup_auto_today.zip',
          archiveSha256: '6'.repeat(64),
          archiveBytes: 64_000,
          fileCount: 3,
          includesPdfs: false,
        },
        existingTodayPath: null,
        prunedCount: 0,
        verifiedCount: 2,
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-daily-check-btn"]')!.click();
      });
      expect(container!.querySelector('[data-testid="backup-auto-result"]')).toBeNull();
    });

    it('hiện đủ 4 số liệu gọn, dòng nguồn ngắn, bản bảo hiểm bọc <bdi> và bỏ số tệp cạnh số sách', async () => {
      await act(async () => root!.render(<SyncAndBackupPanel />));
      await openSection('backup');

      // Case 1: Backend trả restoredCounts thật từ kho mới + preRestoreBackupFile
      mockedApi.backupPreflightZipDialog.mockResolvedValueOnce(
        makePreflight({
          token: 'tok-counts-real',
          displayName: 'D:\\SecretDir\\gmhs_restore_source.zip',
          backupCounts: {
            questionCount: 120,
            flashcardCount: 45,
            srsReviewCount: 310,
            bookCount: 3,
            hasInProgressExam: false,
          },
          isLiveStoreEmpty: false,
          requiresOverwriteAck: true,
        }),
      );
      mockedApi.backupConfirmRestore.mockResolvedValueOnce(
        makeRestoreResult({
          restoredFiles: 9,
          restoredPdfs: 2,
          preRestoreBackupFile: 'D:\\data\\backups\\ash_backup_pre_restore_20261223.zip',
          restoredCounts: {
            questionCount: 120,
            flashcardCount: 45,
            srsReviewCount: 310,
            bookCount: 3,
            hasInProgressExam: false,
          },
        }),
      );

      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
      });
      await act(async () => {
        document.querySelector<HTMLInputElement>('[data-testid="restore-overwrite-ack-checkbox"]')!.click();
      });
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click();
      });

      const restoreBox = container!.querySelector('[data-testid="backup-restore-result"]')!;
      expect(restoreBox).not.toBeNull();
      expect(restoreBox.textContent).not.toContain('9 tệp');
      expect(restoreBox.textContent).not.toContain('2 PDF');
      expect(restoreBox.querySelector('[data-testid="backup-restore-counts-source"]')?.textContent).toContain(
        'Đếm từ kho mới',
      );
      const sourceBdi = restoreBox.querySelector<HTMLElement>('[data-testid="backup-restore-source-file"]')!;
      expect(sourceBdi.tagName).toBe('BDI');
      expect(sourceBdi.textContent).toBe('gmhs_restore_source.zip');
      const countsText = restoreBox.querySelector('[data-testid="backup-restore-counts"]')?.textContent ?? '';
      expect(countsText).toContain('Câu hỏi');
      expect(countsText).toContain('120');
      expect(countsText).toContain('Thẻ ghi nhớ');
      expect(countsText).toContain('45');
      expect(countsText).toContain('Lượt ôn FSRS-5');
      expect(countsText).toContain('310');
      expect(countsText).toContain('Giáo trình PDF');
      expect(countsText).toContain('3');
      const safetyRow = restoreBox.querySelector('[data-testid="backup-restore-safety-file"]')!;
      expect(safetyRow.textContent).toBe('Bản bảo hiểm: ash_backup_pre_restore_20261223.zip');
      expect(safetyRow.querySelector('bdi')?.textContent).toBe('ash_backup_pre_restore_20261223.zip');
      expect(restoreBox.textContent).not.toContain('D:\\SecretDir');
      expect(restoreBox.textContent).not.toContain('D:\\data\\backups');

      // Case 2: Backend trả restoredCounts = null (lỗi đếm sau commit bị nuốt) -> dùng số preflight và ghi "Theo bảng đối chiếu"
      mockedApi.backupPreflightZipDialog.mockResolvedValueOnce(
        makePreflight({
          token: 'tok-counts-preflight',
          displayName: 'kho_cu.zip',
          backupCounts: {
            questionCount: 15,
            flashcardCount: 8,
            srsReviewCount: 20,
            bookCount: 1,
            hasInProgressExam: false,
          },
          isLiveStoreEmpty: true,
          requiresOverwriteAck: false,
        }),
      );
      mockedApi.backupConfirmRestore.mockResolvedValueOnce(
        makeRestoreResult({
          restoredFiles: 4,
          restoredPdfs: 0,
          preRestoreBackupFile: null,
          restoredCounts: null,
        }),
      );

      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
      });
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click();
      });

      const fallbackBox = container!.querySelector('[data-testid="backup-restore-result"]')!;
      expect(fallbackBox.querySelector('[data-testid="backup-restore-counts-source"]')?.textContent).toContain(
        'Theo bảng đối chiếu',
      );
      expect(fallbackBox.querySelector('[data-testid="backup-restore-counts"]')?.textContent).toContain('15');
      expect(fallbackBox.querySelector('[data-testid="backup-restore-safety-file"]')).toBeNull();
    });

    it('hiện Sao lưu gần nhất một lần kèm nút Khôi phục, thêm Chưa tính tệp đã xuất ra ngoài', async () => {
      // 1) Chỉ có bản hằng ngày: không gọi là tự động vì "Sao lưu ngay" cũng tạo loại này
      mockedApi.backupListVerified.mockResolvedValueOnce([
        {
          fileName: 'ash_backup_auto_20261223T020000_000Z.zip',
          archivePath: 'D:\\data\\backups\\ash_backup_auto_20261223T020000_000Z.zip',
          createdAtUtc: '2026-12-23T02:00:00Z',
          schemaVersion: 1,
          fileCount: 4,
          includesPdfs: false,
          archiveBytes: 98_304,
          backupKind: 'auto',
        },
        {
          fileName: 'ash_backup_auto_20261222T020000_000Z.zip',
          archivePath: 'D:\\data\\backups\\ash_backup_auto_20261222T020000_000Z.zip',
          createdAtUtc: '2026-12-22T02:00:00Z',
          schemaVersion: 1,
          fileCount: 4,
          includesPdfs: false,
          archiveBytes: 90_000,
          backupKind: 'auto',
        },
      ]);
      await act(async () => root!.render(<SyncAndBackupPanel key="latest-auto" />));
      await openSection('backup');
      const autoSummary = container!.querySelector('[data-testid="backup-latest-summary"]')!;
      expect(autoSummary.textContent).toContain('Sao lưu gần nhất');
      expect(autoSummary.querySelector('.settings-kind-tag')?.textContent).toBe('Hằng ngày');
      expect(autoSummary.querySelector('[data-testid="backup-latest-source"]')?.textContent).toBe(
        'Chưa tính tệp đã xuất ra ngoài',
      );
      const latestFile = 'ash_backup_auto_20261223T020000_000Z.zip';
      const restoreLatest = `[data-testid="backup-restore-internal-${latestFile}"]`;
      expect(autoSummary.querySelector('bdi')?.textContent).toBe(latestFile);
      expect(autoSummary.querySelector(restoreLatest)).toBeTruthy();
      expect(container!.querySelectorAll(restoreLatest)).toHaveLength(1);
      const earlier = container!.querySelector('[data-testid="verified-backups-list"]')!;
      expect([...earlier.querySelectorAll('bdi')].map((el) => el.textContent)).toEqual([
        'ash_backup_auto_20261222T020000_000Z.zip',
      ]);
      expect(container!.querySelector('#settings-sync-backup')?.textContent).not.toContain('Tự động');

      // 2) Hỗn hợp nội bộ (Trước khôi phục mới hơn)
      mockedApi.backupListVerified.mockResolvedValueOnce([
        {
          fileName: 'ash_backup_auto_20261220T010000_000Z.zip',
          archivePath: 'D:\\data\\backups\\ash_backup_auto_20261220T010000_000Z.zip',
          createdAtUtc: '2026-12-20T01:00:00Z',
          schemaVersion: 1,
          fileCount: 3,
          includesPdfs: false,
          archiveBytes: 65_536,
          backupKind: 'auto',
        },
        {
          fileName: 'ash_backup_pre_restore_20261223T073000_000Z.zip',
          archivePath: 'D:\\data\\backups\\ash_backup_pre_restore_20261223T073000_000Z.zip',
          createdAtUtc: '2026-12-23T07:30:00Z',
          schemaVersion: 1,
          fileCount: 5,
          includesPdfs: true,
          archiveBytes: 512_000,
          backupKind: 'preRestore',
        },
      ]);
      await act(async () => root!.render(<SyncAndBackupPanel key="latest-mixed" />));
      await openSection('backup');
      const mixedSummary = container!.querySelector('[data-testid="backup-latest-summary"]')!;
      expect(mixedSummary.querySelector('.settings-kind-tag')?.textContent).toBe('Trước khôi phục');
      expect(container!.querySelector('[data-testid="verified-backups-list"] bdi')?.textContent).toBe(
        'ash_backup_auto_20261220T010000_000Z.zip',
      );
      expect(mixedSummary.querySelector('[data-testid="backup-latest-source"]')?.textContent).toBe(
        'Chưa tính tệp đã xuất ra ngoài',
      );

      // 3) Kho nội bộ trống
      mockedApi.backupListVerified.mockResolvedValueOnce([]);
      await act(async () => root!.render(<SyncAndBackupPanel key="latest-empty" />));
      await openSection('backup');
      expect(container!.querySelector('[data-testid="backup-latest-summary"]')?.textContent).toContain(
        'Chưa tính tệp đã xuất ra ngoài',
      );
      expect(container!.querySelector('[data-testid="verified-backups-list"]')).toBeNull();

      // 4) Lỗi đọc thư mục sao lưu nội bộ
      mockedApi.backupListVerified.mockRejectedValueOnce(new Error('IO denied'));
      await act(async () => root!.render(<SyncAndBackupPanel key="latest-err" />));
      await openSection('backup');
      expect(container!.querySelector('[data-testid="backup-latest-summary"]')?.textContent).toContain(
        'Không đọc được danh sách sao lưu nội bộ',
      );
    });

    it('xóa kết quả khôi phục/xuất cũ khi lượt 2 lỗi hoặc bắt đầu thao tác thay dữ liệu (nhập gói, đồng bộ, tải lại từ Drive)', async () => {
      mockedApi.syncGetStatus.mockResolvedValue(
        makeStatus({
          syncStatus: 'ready',
          oauthConfigured: true,
          hasSealedToken: true,
          pendingOutboxCount: 0,
        }),
      );
      await act(async () => root!.render(<SyncAndBackupPanel />));
      await openSection('backup');

      const restoreOnce = async (tok: string) => {
        mockedApi.backupPreflightZipDialog.mockResolvedValueOnce(
          makePreflight({ token: tok, isLiveStoreEmpty: true, requiresOverwriteAck: false }),
        );
        mockedApi.backupConfirmRestore.mockResolvedValueOnce(
          makeRestoreResult({
            restoredCounts: {
              questionCount: 77,
              flashcardCount: 19,
              srsReviewCount: 55,
              bookCount: 2,
              hasInProgressExam: false,
            },
          }),
        );
        await act(async () => {
          container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
        });
        await act(async () => {
          document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click();
        });
        expect(container!.querySelector('[data-testid="backup-restore-result"]')?.textContent).toContain('77');
      };

      // 1) Lần 2 lỗi ở preflight -> không còn số liệu lần 1
      await restoreOnce('tok-clear-1');
      mockedApi.backupPreflightZipDialog.mockRejectedValueOnce('invalid_backup_archive');
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
      });
      expect(container!.querySelector('[data-testid="backup-restore-result"]')).toBeNull();
      expect(container!.textContent).not.toContain('Đếm từ kho mới');

      // 2) Lần 2 lỗi ở confirm -> không còn số liệu lần 1
      await restoreOnce('tok-clear-2');
      mockedApi.backupPreflightZipDialog.mockResolvedValueOnce(
        makePreflight({ token: 'tok-fail-confirm', isLiveStoreEmpty: true, requiresOverwriteAck: false }),
      );
      mockedApi.backupConfirmRestore.mockRejectedValueOnce('swap_failed_rolled_back');
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
      });
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click();
      });
      expect(container!.querySelector('[data-testid="backup-restore-result"]')).toBeNull();

      // 3) Nhập gói ZIP -> xóa số liệu khôi phục cũ
      await restoreOnce('tok-clear-3');
      await openSection('zip');
      mockedApi.syncImportLocalZip.mockRejectedValueOnce(new Error('invalid sync'));
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="sync-import-local-btn"]')!.click();
      });
      await openSection('backup');
      expect(container!.querySelector('[data-testid="backup-restore-result"]')).toBeNull();

      // 4) Đồng bộ Drive -> xóa số liệu khôi phục cũ
      await restoreOnce('tok-clear-4');
      await openSection('drive');
      mockedApi.syncGoogleRunNow.mockRejectedValueOnce(new Error('HTTP 503'));
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="sync-google-run-now-btn"]')!.click();
      });
      await openSection('backup');
      expect(container!.querySelector('[data-testid="backup-restore-result"]')).toBeNull();

      // 5) Tải lại từ Drive -> xóa số liệu khôi phục cũ
      mockedApi.syncGetStatus.mockResolvedValue(
        makeStatus({
          syncStatus: 'pausedAfterRestore',
          oauthConfigured: true,
          hasSealedToken: true,
          pendingOutboxCount: 0,
        }),
      );
      await restoreOnce('tok-clear-5');
      mockedApi.syncResetFromDrive.mockRejectedValueOnce(new Error('HTTP 503'));
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="sync-reset-from-drive-btn"]')!.click();
      });
      await act(async () => {
        document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click();
      });
      expect(container!.querySelector('[data-testid="backup-restore-result"]')).toBeNull();

      // 6) Xuất lần 1 xong -> xuất lần 2 lỗi -> xóa thông báo xuất lần 1
      mockedApi.backupExportZipDialog.mockResolvedValueOnce({
        archivePath: 'D:\\Backups\\lan1.zip',
        displayName: 'lan1.zip',
        archiveSha256: 'a'.repeat(64),
        archiveBytes: 2048,
        fileCount: 2,
        includesPdfs: false,
        prunedCount: 0,
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-export-dialog-btn"]')!.click();
      });
      expect(container!.querySelector('[data-testid="backup-export-filename"]')?.textContent).toBe('lan1.zip');
      mockedApi.backupExportZipDialog.mockRejectedValueOnce('storage_busy');
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-export-dialog-btn"]')!.click();
      });
      expect(container!.querySelector('[data-testid="backup-export-filename"]')).toBeNull();
    });

    it('chế độ cứu hộ dùng số preflight khi restoredCounts là null, bọc tên dài <bdi> wrap-anywhere và không rò handoff sang mount mới', async () => {
      const longRescueFile = `${'cuu_ho_sao_luu_ten_rat_dai_'.repeat(6)}.zip`;
      mockedApi.backupListVerified.mockResolvedValue([
        {
          fileName: longRescueFile,
          archivePath: `D:\\data\\backups\\${longRescueFile}`,
          createdAtUtc: '2026-12-23T06:00:00Z',
          schemaVersion: 1,
          fileCount: 6,
          includesPdfs: false,
          archiveBytes: 128_000,
          backupKind: 'auto',
        },
      ]);
      mockedApi.backupPreflightZipDialog.mockResolvedValueOnce(
        makePreflight({
          token: 'tok-rescue-fallback',
          displayName: longRescueFile,
          liveStoreUnavailable: true,
          liveCounts: null,
          rescueCopyRequired: true,
          requiresOverwriteAck: true,
          backupCounts: {
            questionCount: 88,
            flashcardCount: 24,
            srsReviewCount: 150,
            bookCount: 2,
            hasInProgressExam: false,
          },
        }),
      );
      mockedApi.backupConfirmRestore.mockResolvedValueOnce(
        makeRestoreResult({
          restoredFiles: 6,
          restoredPdfs: 0,
          preRestoreBackupFile: null,
          recoveredFromLockedStore: true,
          restoredCounts: null,
        }),
      );

      await act(async () =>
        root!.render(
          <SyncAndBackupPanel
            rescueMode={true}
            rescueNotice="recovery_required:corrupt_live_database:none"
          />,
        ),
      );
      const listBdi = container!.querySelector<HTMLElement>('[data-testid="backup-latest-summary"] bdi')!;
      expect(listBdi.textContent).toBe(longRescueFile);
      expect(listBdi.className).toContain('wrap-anywhere');

      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
      });
      await act(async () => {
        document.querySelector<HTMLInputElement>('[data-testid="restore-overwrite-ack-checkbox"]')!.click();
      });
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click();
      });

      const restoreBox = container!.querySelector('[data-testid="backup-restore-result"]')!;
      expect(restoreBox.className).toContain('wrap-anywhere');
      expect(restoreBox.textContent).toContain('Kết quả cứu hộ');
      expect(restoreBox.querySelector('[data-testid="backup-restore-counts-source"]')?.textContent).toContain(
        'Theo bảng đối chiếu',
      );
      const srcBdi = restoreBox.querySelector<HTMLElement>('[data-testid="backup-restore-source-file"]')!;
      expect(srcBdi.tagName).toBe('BDI');
      expect(srcBdi.className).toContain('wrap-anywhere');
      expect(srcBdi.textContent).toBe(longRescueFile);
      expect(restoreBox.textContent).toContain('88');
      expect(restoreBox.textContent).toContain('150');

      // Không có module-level handoff: dựng panel thường mới giữ hành vi như main (mặc định tab Drive, không mang kết quả cũ)
      await act(async () => root!.render(<SyncAndBackupPanel key="fresh-after-rescue" rescueMode={false} />));
      expect(
        container!.querySelector<HTMLButtonElement>('[aria-controls="settings-sync-drive"]')?.getAttribute('aria-checked'),
      ).toBe('true');
      expect(container!.querySelector('[data-testid="backup-restore-result"]')).toBeNull();
    });
  });
});
