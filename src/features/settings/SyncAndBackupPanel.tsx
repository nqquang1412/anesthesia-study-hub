import {
  Archive,
  BookOpen,
  Cloud,
  CloudOff,
  Download,
  FolderSync,
  HardDriveDownload,
  LogIn,
  LogOut,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ashApi,
  type AutoBackupOutcome,
  type BackupEntrySummary,
  type BackupResult,
  type LibraryBook,
  type LocalSyncExportResult,
  type RemoteBookEntry,
  type RestoreResult,
  type SyncApplyReport,
  type SyncDeviceStatusDto,
  type SyncRunReport,
  type SyncStatusKind,
} from '../../lib/tauriApi';

export interface SyncAndBackupPanelProps {
  onDataChanged?: () => void;
}

function formatBytesVi(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatEpochMsVi(epochMs: number | null | undefined): string {
  if (!epochMs || !Number.isFinite(epochMs)) {
    return 'Chưa đồng bộ';
  }
  try {
    return new Intl.DateTimeFormat('vi-VN', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date(epochMs));
  } catch {
    return new Date(epochMs).toISOString();
  }
}

function getSyncStatusMeta(status: SyncStatusKind | undefined): {
  label: string;
  color: string;
} {
  switch (status) {
    case 'ready':
      return { label: 'Sẵn sàng', color: 'var(--ok)' };
    case 'pausedAfterRestore':
      return { label: 'Tạm dừng sau khôi phục', color: 'var(--warn)' };
    case 'authRequired':
      return { label: 'Cần đăng nhập lại', color: 'var(--warn)' };
    case 'error':
      return { label: 'Lỗi đồng bộ', color: 'var(--danger)' };
    case 'disabled':
    default:
      return { label: 'Chưa kết nối', color: 'var(--text-muted)' };
  }
}

export function SyncAndBackupPanel({ onDataChanged }: SyncAndBackupPanelProps) {
  const unmountedRef = useRef(false);
  const busyRef = useRef(false);

  const [syncStatus, setSyncStatus] = useState<SyncDeviceStatusDto | null>(null);
  const [verifiedBackups, setVerifiedBackups] = useState<BackupEntrySummary[]>([]);
  const [localBooks, setLocalBooks] = useState<LibraryBook[]>([]);
  const [remoteBooks, setRemoteBooks] = useState<RemoteBookEntry[] | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [isBusy, setIsBusy] = useState<boolean>(false);

  const [includePdfsBackup, setIncludePdfsBackup] = useState<boolean>(false);
  const [selectedUploadBookId, setSelectedUploadBookId] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [localExportResult, setLocalExportResult] = useState<LocalSyncExportResult | null>(null);
  const [applyReport, setApplyReport] = useState<SyncApplyReport | null>(null);
  const [cloudRunReport, setCloudRunReport] = useState<SyncRunReport | null>(null);
  const [autoBackupOutcome, setAutoBackupOutcome] = useState<AutoBackupOutcome | null>(null);
  const [dialogBackupResult, setDialogBackupResult] = useState<BackupResult | null>(null);
  const [dialogRestoreResult, setDialogRestoreResult] = useState<RestoreResult | null>(null);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const refreshPanelState = useCallback(async () => {
    if (!unmountedRef.current) {
      setLoading(true);
    }
    try {
      const [statusData, backupsData, booksData] = await Promise.all([
        typeof ashApi.syncGetStatus === 'function'
          ? ashApi.syncGetStatus()
          : Promise.resolve(null),
        typeof ashApi.backupListVerified === 'function'
          ? ashApi.backupListVerified()
          : Promise.resolve([]),
        typeof ashApi.libraryListBooks === 'function'
          ? ashApi.libraryListBooks().catch(() => [] as LibraryBook[])
          : Promise.resolve([] as LibraryBook[]),
      ]);
      if (unmountedRef.current) {
        return;
      }
      if (statusData) {
        setSyncStatus(statusData);
      }
      setVerifiedBackups(backupsData);
      setLocalBooks(booksData);
      setSelectedUploadBookId((prev) =>
        prev && booksData.some((b) => b.id === prev) ? prev : (booksData[0]?.id ?? ''),
      );
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(String(err));
      }
    } finally {
      if (!unmountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void refreshPanelState();
  }, [refreshPanelState]);

  const runBusy = async (action: () => Promise<void>) => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setIsBusy(true);
    setErrorMessage(null);
    try {
      await action();
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(String(err));
      }
    } finally {
      busyRef.current = false;
      if (!unmountedRef.current) {
        setIsBusy(false);
      }
    }
  };

  const handleExportLocalSyncZip = () =>
    void runBusy(async () => {
      const res = await ashApi.syncExportLocalZip();
      if (unmountedRef.current) {
        return;
      }
      if (!res) {
        setStatusMessage('Đã hủy xuất gói đồng bộ cục bộ.');
        return;
      }
      setLocalExportResult(res);
      setStatusMessage(
        `Đã xuất gói đồng bộ (${res.eventCount} sự kiện, ${res.blobCount} tệp media).`,
      );
      await refreshPanelState();
    });

  const handleImportLocalSyncZip = () =>
    void runBusy(async () => {
      const report = await ashApi.syncImportLocalZip();
      if (unmountedRef.current) {
        return;
      }
      if (!report) {
        setStatusMessage('Đã hủy nhập gói đồng bộ cục bộ.');
        return;
      }
      setApplyReport(report);
      setStatusMessage(
        `Đã nhập gói đồng bộ: áp dụng ${report.eventsApplied} sự kiện, tính lại ${report.fsrsCardsReplayed} thẻ FSRS.`,
      );
      await refreshPanelState();
      onDataChanged?.();
    });

  const handleGoogleSignIn = () =>
    void runBusy(async () => {
      const updated = await ashApi.syncGoogleSignIn();
      if (unmountedRef.current) {
        return;
      }
      setSyncStatus(updated);
      setStatusMessage(
        updated.accountLabel
          ? `Đã kết nối Google Drive (${updated.accountLabel}).`
          : 'Đã kết nối Google Drive thành công.',
      );
    });

  const handleGoogleSignOut = () =>
    void runBusy(async () => {
      const updated = await ashApi.syncGoogleSignOut();
      if (unmountedRef.current) {
        return;
      }
      setSyncStatus(updated);
      setRemoteBooks(null);
      setCloudRunReport(null);
      setStatusMessage('Đã ngắt kết nối tài khoản Google Drive khỏi thiết bị này.');
    });

  const handleGoogleSyncNow = () =>
    void runBusy(async () => {
      const report = await ashApi.syncGoogleRunNow();
      if (unmountedRef.current) {
        return;
      }
      setCloudRunReport(report);
      setApplyReport(report.applyReport);
      setStatusMessage(
        `Đồng bộ Google Drive hoàn tất: đẩy ${report.uploadedEvents} sự kiện, kéo ${report.pulledEnvelopes} gói.`,
      );
      await refreshPanelState();
      onDataChanged?.();
    });

  const handleResumeAfterRestore = () =>
    void runBusy(async () => {
      const updated = await ashApi.syncResumeAfterRestore();
      if (unmountedRef.current) {
        return;
      }
      setSyncStatus(updated);
      setStatusMessage('Đã mở khóa đồng bộ sau khi khôi phục sao lưu.');
    });

  const handleResetFromDrive = () =>
    void runBusy(async () => {
      const report = await ashApi.syncResetFromDrive();
      if (unmountedRef.current) {
        return;
      }
      setApplyReport(report);
      setStatusMessage(
        `Đã đồng bộ lại từ Google Drive: áp dụng ${report.eventsApplied} sự kiện.`,
      );
      await refreshPanelState();
      onDataChanged?.();
    });

  const handleLoadRemoteBooks = () =>
    void runBusy(async () => {
      const list = await ashApi.syncDriveListBooks();
      if (unmountedRef.current) {
        return;
      }
      setRemoteBooks(list);
      setStatusMessage(`Tìm thấy ${list.length} sách PDF trong thư mục Drive books/.`);
    });

  const handleUploadSelectedBook = () =>
    void runBusy(async () => {
      if (!selectedUploadBookId) {
        return;
      }
      const entry = await ashApi.syncDriveUploadBook(selectedUploadBookId);
      if (unmountedRef.current) {
        return;
      }
      setStatusMessage(`Đã tải lên Google Drive: ${entry.name} (${formatBytesVi(entry.sizeBytes)}).`);
      const list = await ashApi.syncDriveListBooks();
      if (!unmountedRef.current) {
        setRemoteBooks(list);
      }
    });

  const handleDownloadRemoteBook = (book: RemoteBookEntry) =>
    void runBusy(async () => {
      const imported = await ashApi.syncDriveDownloadBook(book.driveFileId);
      if (unmountedRef.current) {
        return;
      }
      setStatusMessage(
        `Đã tải sách "${imported.book.title}" về thư viện máy (${imported.book.pageCount} trang).`,
      );
      const list = await ashApi.syncDriveListBooks();
      if (!unmountedRef.current) {
        setRemoteBooks(list);
      }
      await refreshPanelState();
      onDataChanged?.();
    });

  const handleRunDailyAutoBackupCheck = () =>
    void runBusy(async () => {
      const outcome = await ashApi.backupRunDailyAutoCheck();
      if (unmountedRef.current) {
        return;
      }
      setAutoBackupOutcome(outcome);
      setStatusMessage(
        outcome.created
          ? `Đã tạo bản sao lưu hằng ngày mới (${outcome.verifiedCount}/7 bản được giữ lại).`
          : `Hôm nay đã có bản sao lưu hợp lệ (${outcome.verifiedCount}/7 bản được giữ lại).`,
      );
      await refreshPanelState();
    });

  const handleExportBackupDialog = () =>
    void runBusy(async () => {
      const res = await ashApi.backupExportZipDialog(includePdfsBackup);
      if (unmountedRef.current) {
        return;
      }
      if (!res) {
        setStatusMessage('Đã hủy xuất tệp sao lưu.');
        return;
      }
      setDialogBackupResult(res);
      setStatusMessage(`Đã xuất sao lưu: ${res.archivePath}`);
      await refreshPanelState();
    });

  const handleRestoreBackupDialog = () =>
    void runBusy(async () => {
      const res = await ashApi.backupRestoreZipDialog();
      if (unmountedRef.current) {
        return;
      }
      if (!res) {
        setStatusMessage('Đã hủy khôi phục sao lưu.');
        return;
      }
      setDialogRestoreResult(res);
      setStatusMessage(
        `Khôi phục hoàn tất (${res.restoredFiles} tệp). Đồng bộ đám mây tạm dừng an toàn cho đến khi bạn xác nhận.`,
      );
      await refreshPanelState();
      onDataChanged?.();
    });

  const syncMeta = getSyncStatusMeta(syncStatus?.syncStatus);
  const canSignInCloud = Boolean(syncStatus?.oauthConfigured);
  const isSignedIn = Boolean(
    syncStatus &&
      syncStatus.hasSealedToken &&
      syncStatus.syncStatus !== 'disabled' &&
      syncStatus.syncStatus !== 'authRequired',
  );
  const isPausedAfterRestore = syncStatus?.syncStatus === 'pausedAfterRestore';
  const canUseDriveBooks = Boolean(
    syncStatus?.oauthConfigured &&
      syncStatus?.hasSealedToken &&
      syncStatus?.syncStatus === 'ready',
  );

  return (
    <section
      aria-label="Đồng bộ 2 lớp và Sao lưu hằng ngày"
      data-testid="sync-and-backup-panel"
      className="flex min-w-0 flex-col gap-4 rounded-xl border p-4"
      style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
    >
      <div
        className="flex flex-wrap items-center justify-between gap-3 border-b pb-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-2 text-sm font-semibold">
          <FolderSync size={16} aria-hidden="true" style={{ color: 'var(--accent)' }} />
          <span>Đồng bộ Đa thiết bị (2 lớp) &amp; Sao lưu hằng ngày</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {syncStatus && (
            <span
              className="font-mono tabular-nums rounded-md border px-2.5 py-1 text-xs font-medium"
              data-testid="sync-status-badge"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--bg-raised)',
                color: syncMeta.color,
              }}
            >
              {syncMeta.label}
            </span>
          )}
          <button
            type="button"
            disabled={isBusy || loading}
            onClick={() => void refreshPanelState()}
            className="inline-flex min-h-12 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50 md:min-h-9"
            style={{
              backgroundColor: 'var(--bg-raised)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Làm mới</span>
          </button>
        </div>
      </div>

      {statusMessage && (
        <div
          className="rounded-lg border px-3 py-2 text-xs"
          style={{
            borderColor: 'var(--ok)',
            backgroundColor: 'var(--bg-raised)',
            color: 'var(--ok)',
          }}
        >
          {statusMessage}
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border px-3 py-2 text-xs"
          style={{
            borderColor: 'var(--danger)',
            backgroundColor: 'var(--bg-raised)',
            color: 'var(--danger)',
          }}
        >
          {errorMessage}
        </div>
      )}

      {isPausedAfterRestore && (
        <div
          role="status"
          data-testid="sync-paused-after-restore-banner"
          className="flex flex-col gap-3 rounded-lg border p-3"
          style={{
            borderColor: 'var(--warn)',
            backgroundColor: 'var(--bg-raised)',
          }}
        >
          <div className="flex items-start gap-2">
            <ShieldAlert
              size={16}
              aria-hidden="true"
              style={{ color: 'var(--warn)', flexShrink: 0, marginTop: '2px' }}
            />
            <div className="min-w-0 flex-1 text-xs">
              <div className="font-semibold" style={{ color: 'var(--warn)' }}>
                Đồng bộ đám mây đang tạm dừng sau khi khôi phục sao lưu
              </div>
              <p className="mt-1 mb-0 leading-5" style={{ color: 'var(--text-secondary)' }}>
                Cơ chế bảo vệ đã tạm dừng đẩy dữ liệu lên Google Drive để tránh ghi đè lịch sử trên máy khác. Hãy chọn giữ bản vừa khôi phục làm mốc mới hoặc tải lại các gói sự kiện từ Google Drive.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={handleResumeAfterRestore}
              data-testid="sync-resume-after-restore-btn"
              className="inline-flex min-h-12 items-center gap-1.5 rounded-lg px-3 text-xs font-medium disabled:opacity-50 md:min-h-9"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--ash-accent-text)',
              }}
            >
              <FolderSync size={14} aria-hidden="true" />
              <span>Tiếp tục đồng bộ từ bản hiện tại</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={handleResetFromDrive}
              data-testid="sync-reset-from-drive-btn"
              className="inline-flex min-h-12 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50 md:min-h-9"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <RotateCcw size={14} aria-hidden="true" />
              <span>Tải lại trạng thái từ Google Drive</span>
            </button>
          </div>
        </div>
      )}

      <div className="grid min-w-0 gap-4 lg:grid-cols-12">
        {/* Layer 1: Local Encrypted/Deterministic Sync ZIP */}
        <div
          className="flex min-w-0 flex-col gap-3 rounded-lg border p-3 lg:col-span-6"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Archive size={16} aria-hidden="true" />
              <span>Lớp 1 · Đồng bộ cục bộ (ash_sync_v1.zip)</span>
            </div>
            <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Hoạt động 100% ngoại tuyến
            </span>
          </div>

          {syncStatus ? (
            <div
              className="font-mono tabular-nums grid grid-cols-3 gap-2 rounded-md border p-2.5 text-xs"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
            >
              <div className="min-w-0">
                <div style={{ color: 'var(--text-muted)' }}>Device</div>
                <div className="truncate font-medium" title={syncStatus.deviceId}>
                  {syncStatus.deviceId.slice(0, 8)}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)' }}>Outbox chờ</div>
                <div className="font-semibold" data-testid="sync-pending-outbox">
                  {syncStatus.pendingOutboxCount}
                </div>
              </div>
              <div>
                <div style={{ color: 'var(--text-muted)' }}>Đã áp dụng</div>
                <div className="font-semibold">{syncStatus.appliedEventsCount}</div>
              </div>
            </div>
          ) : (
            <div
              className="rounded-md border border-dashed p-2.5 text-xs"
              style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
            >
              Đang đọc trạng thái thiết bị...
            </div>
          )}

          <p className="m-0 text-xs leading-5" style={{ color: 'var(--text-secondary)' }}>
            Xuất lịch sử ôn tập FSRS-5, nhật ký câu hỏi, thẻ Cloze và chú thích PDF ra tệp .zip tất định để hợp nhất an toàn sang máy khác mà không cần Internet.
          </p>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={handleExportLocalSyncZip}
              data-testid="sync-export-local-btn"
              className="inline-flex min-h-12 items-center gap-1.5 rounded-lg px-3 text-xs font-medium disabled:opacity-50 md:min-h-9"
              style={{
                backgroundColor: 'var(--accent)',
                color: 'var(--ash-accent-text)',
              }}
            >
              <Upload size={14} aria-hidden="true" />
              <span>Xuất gói đồng bộ (.zip)</span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={handleImportLocalSyncZip}
              data-testid="sync-import-local-btn"
              className="inline-flex min-h-12 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50 md:min-h-9"
              style={{
                backgroundColor: 'var(--bg-card)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <Download size={14} aria-hidden="true" />
              <span>Nhập gói đồng bộ (.zip)</span>
            </button>
          </div>

          {localExportResult && (
            <div
              className="font-mono tabular-nums break-all rounded-md border p-2 text-xs"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
            >
              <div>Tệp xuất: {localExportResult.archivePath}</div>
              <div style={{ color: 'var(--text-muted)' }}>
                {formatBytesVi(localExportResult.archiveBytes)} · {localExportResult.eventCount} sự kiện · {localExportResult.blobCount} media
              </div>
            </div>
          )}

          {applyReport && (
            <div
              className="font-mono tabular-nums rounded-md border p-2 text-xs"
              data-testid="sync-apply-report"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--ok)',
              }}
            >
              Hợp nhất: {applyReport.envelopesProcessed} gói · +{applyReport.eventsApplied} áp dụng · {applyReport.eventsSkipped} bỏ qua · {applyReport.fsrsCardsReplayed} FSRS tính lại · {applyReport.sessionsImported} phiên học
            </div>
          )}
        </div>

        {/* Layer 2: Google Drive Cloud Sync (Build-time OAuth only) */}
        <div
          className="flex min-w-0 flex-col gap-3 rounded-lg border p-3 lg:col-span-6"
          style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              {canSignInCloud ? (
                <Cloud size={16} aria-hidden="true" />
              ) : (
                <CloudOff size={16} aria-hidden="true" />
              )}
              <span>Lớp 2 · Google Drive ({syncStatus?.driveFolderName ?? 'AnesthesiaStudyHub_Sync'})</span>
            </div>
          </div>

          <div
            className="font-mono tabular-nums flex flex-col gap-1 rounded-md border p-2.5 text-xs"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span style={{ color: 'var(--text-muted)' }}>Tài khoản Google:</span>
              <span className="font-medium">
                {syncStatus?.accountLabel ?? (isSignedIn ? 'Đã kết nối (drive.file)' : 'Chưa đăng nhập')}
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span style={{ color: 'var(--text-muted)' }}>Đồng bộ gần nhất:</span>
              <span>{formatEpochMsVi(syncStatus?.lastSuccessfulSyncMs)}</span>
            </div>
            {syncStatus?.lastErrorCode && (
              <div className="break-words" style={{ color: 'var(--danger)' }}>
                Mã lỗi: {syncStatus.lastErrorCode}
              </div>
            )}
          </div>

          {!canSignInCloud ? (
            <div
              data-testid="sync-oauth-unconfigured-note"
              className="rounded-md border border-dashed p-2.5 text-xs leading-5"
              style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
            >
              Bản build này chưa gắn cấu hình OAuth Google Drive trong .env.local lúc biên dịch. Hãy xem hướng dẫn tại docs/guides/google-drive-oauth-setup.md để cấu hình Google Cloud Console (OAuth Client Desktop &amp; Android, phạm vi drive.file), hoặc dùng Lớp 1 đồng bộ qua tệp .zip ngay bây giờ.
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {!isSignedIn ? (
                <button
                  type="button"
                  disabled={isBusy || isPausedAfterRestore}
                  onClick={handleGoogleSignIn}
                  data-testid="sync-google-signin-btn"
                  className="inline-flex min-h-12 items-center gap-1.5 rounded-lg px-3 text-xs font-medium disabled:opacity-50 md:min-h-9"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--ash-accent-text)',
                  }}
                >
                  <LogIn size={14} aria-hidden="true" />
                  <span>Đăng nhập Google Drive</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={isBusy || isPausedAfterRestore}
                    onClick={handleGoogleSyncNow}
                    data-testid="sync-google-run-now-btn"
                    className="inline-flex min-h-12 items-center gap-1.5 rounded-lg px-3 text-xs font-medium disabled:opacity-50 md:min-h-9"
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--ash-accent-text)',
                    }}
                  >
                    <FolderSync size={14} aria-hidden="true" />
                    <span>Đồng bộ ngay</span>
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleGoogleSignOut}
                    data-testid="sync-google-signout-btn"
                    className="inline-flex min-h-12 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50 md:min-h-9"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <LogOut size={14} aria-hidden="true" />
                    <span>Đăng xuất Google</span>
                  </button>
                </>
              )}
            </div>
          )}

          {cloudRunReport && (
            <div
              className="font-mono tabular-nums rounded-md border p-2 text-xs"
              data-testid="sync-cloud-run-report"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--bg-card)',
                color: 'var(--ok)',
              }}
            >
              Đẩy: {cloudRunReport.uploadedEvents} sự kiện, {cloudRunReport.uploadedBlobs} media · Kéo: {cloudRunReport.pulledEnvelopes} gói · Áp dụng: {cloudRunReport.applyReport.eventsApplied}
            </div>
          )}

          {canUseDriveBooks && (
            <div
              className="flex flex-col gap-2 rounded-md border p-2.5"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <BookOpen size={14} aria-hidden="true" />
                  <span>Sách PDF trên Drive (books/ · tùy chọn)</span>
                </span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleLoadRemoteBooks}
                  data-testid="sync-drive-list-books-btn"
                  className="inline-flex min-h-12 items-center gap-1 rounded-md border px-2.5 text-xs font-medium disabled:opacity-50 md:min-h-8"
                  style={{
                    backgroundColor: 'var(--bg-raised)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <RefreshCw size={12} aria-hidden="true" />
                  <span>Liệt kê PDF Drive</span>
                </button>
              </div>

              {localBooks.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Chọn sách PDF trên máy để tải lên Google Drive"
                    value={selectedUploadBookId}
                    onChange={(e) => setSelectedUploadBookId(e.target.value)}
                    className="min-h-12 min-w-0 flex-1 rounded-md border px-2 text-xs md:min-h-8"
                    style={{
                      backgroundColor: 'var(--bg-raised)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    {localBooks.map((book) => (
                      <option key={book.id} value={book.id}>
                        {book.title} ({book.pageCount} tr.)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={isBusy || !selectedUploadBookId}
                    onClick={handleUploadSelectedBook}
                    data-testid="sync-drive-upload-book-btn"
                    className="inline-flex min-h-12 shrink-0 items-center gap-1 rounded-md border px-2.5 text-xs font-medium disabled:opacity-50 md:min-h-8"
                    style={{
                      backgroundColor: 'var(--bg-raised)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <Upload size={12} aria-hidden="true" />
                    <span>Tải PDF lên Drive</span>
                  </button>
                </div>
              )}

              {remoteBooks !== null && (
                <div className="flex max-h-40 flex-col gap-1.5 overflow-auto">
                  {remoteBooks.length === 0 ? (
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Chưa có tệp PDF nào trong thư mục books/ trên Drive.
                    </div>
                  ) : (
                    remoteBooks.map((rb) => (
                      <div
                        key={rb.driveFileId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border px-2 py-1.5 text-xs"
                        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{rb.name}</div>
                          <div className="font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                            {formatBytesVi(rb.sizeBytes)} · {rb.localPresent ? 'Đã có trên máy' : 'Chưa tải về'}
                          </div>
                        </div>
                        {!rb.localPresent && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDownloadRemoteBook(rb)}
                            data-testid={`sync-drive-download-${rb.driveFileId}`}
                            className="inline-flex min-h-12 shrink-0 items-center gap-1 rounded-md px-2.5 text-xs font-medium disabled:opacity-50 md:min-h-8"
                            style={{
                              backgroundColor: 'var(--accent)',
                              color: 'var(--ash-accent-text)',
                            }}
                          >
                            <Download size={12} aria-hidden="true" />
                            <span>Tải về</span>
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Daily Verified Auto-Backup Rotation (max 7 copies) */}
      <div
        className="flex min-w-0 flex-col gap-3 rounded-lg border p-3"
        style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-medium">
            <HardDriveDownload size={16} aria-hidden="true" />
            <span>Sao lưu tự động hằng ngày (tối đa 7 bản đã xác minh SHA-256)</span>
          </div>

          <label className="inline-flex min-h-12 cursor-pointer items-center gap-2 text-xs md:min-h-9">
            <input
              type="checkbox"
              checked={includePdfsBackup}
              onChange={(e) => setIncludePdfsBackup(e.target.checked)}
            />
            <span>Kèm PDF khi xuất qua hộp thoại</span>
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={handleRunDailyAutoBackupCheck}
            data-testid="backup-daily-check-btn"
            className="inline-flex min-h-12 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50 md:min-h-9"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Kiểm tra &amp; tạo sao lưu hôm nay</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={handleExportBackupDialog}
            data-testid="backup-export-dialog-btn"
            className="inline-flex min-h-12 items-center gap-1.5 rounded-lg px-3 text-xs font-medium disabled:opacity-50 md:min-h-9"
            style={{
              backgroundColor: 'var(--accent)',
              color: 'var(--ash-accent-text)',
            }}
          >
            <Archive size={14} aria-hidden="true" />
            <span>Xuất sao lưu qua hộp thoại...</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={handleRestoreBackupDialog}
            data-testid="backup-restore-dialog-btn"
            className="inline-flex min-h-12 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50 md:min-h-9"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <RotateCcw size={14} aria-hidden="true" />
            <span>Khôi phục từ tệp sao lưu...</span>
          </button>
        </div>

        {autoBackupOutcome && (
          <div
            className="font-mono tabular-nums rounded-md border p-2 text-xs"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
          >
            Auto-backup: created={String(autoBackupOutcome.created)} · verified={autoBackupOutcome.verifiedCount} · pruned={autoBackupOutcome.prunedCount}
          </div>
        )}

        {dialogBackupResult && (
          <div
            className="font-mono tabular-nums break-all rounded-md border p-2 text-xs"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)', color: 'var(--ok)' }}
          >
            {dialogBackupResult.archivePath} ({formatBytesVi(dialogBackupResult.archiveBytes)}, {dialogBackupResult.fileCount} tệp)
          </div>
        )}

        {dialogRestoreResult && (
          <div
            className="font-mono tabular-nums rounded-md border p-2 text-xs"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)', color: 'var(--ok)' }}
          >
            Đã khôi phục schema v{dialogRestoreResult.schemaVersion} · {dialogRestoreResult.restoredFiles} tệp · {dialogRestoreResult.restoredPdfs} PDF
          </div>
        )}

        <div className="flex flex-col gap-1.5" data-testid="verified-backups-list">
          {verifiedBackups.length === 0 ? (
            <div
              className="rounded-md border border-dashed p-3 text-xs"
              style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
            >
              Chưa có bản sao lưu tự động nào được ghi nhận trong data/backups/.
            </div>
          ) : (
            verifiedBackups.map((entry) => (
              <div
                key={entry.fileName}
                className="font-mono tabular-nums flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
              >
                <span className="truncate font-medium">{entry.fileName}</span>
                <span style={{ color: 'var(--text-muted)' }}>
                  {entry.createdAtUtc} · v{entry.schemaVersion} · {entry.fileCount} tệp · {formatBytesVi(entry.archiveBytes)} · {entry.includesPdfs ? 'Có PDF' : 'Chỉ dữ liệu'}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
