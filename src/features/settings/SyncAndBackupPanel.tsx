import { formatVi } from './formatVi';
import { useConfirm } from '../../app/ConfirmDialog';
import {
  Archive,
  Cloud,
  Download,
  FolderSync,
  LogIn,
  LogOut,
  PauseCircle,
  RefreshCw,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ashApi,
  type AutoBackupOutcome,
  type BackupEntrySummary,
  type BackupResult,
  type DeferredSyncSourceDto,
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
  platform?: string;
  onDataChanged?: (cause?: 'restore') => void;
}

type BookTransferProgress = {
  direction: 'upload' | 'download';
  isBatch: boolean;
  currentIndex: number;
  total: number;
  bookTitle: string;
  bookPercent: number;
  completedCount: number;
  cancelling: boolean;
};

function formatDeferredSourceKindVi(kind: DeferredSyncSourceDto['kind']): string {
  switch (kind) {
    case 'book':
      return 'Sách PDF còn thiếu';
    case 'qbank':
      return 'Bộ đề QBank còn thiếu';
    case 'flashcard':
      return 'Thẻ ghi nhớ / ảnh media còn thiếu';
    case 'reviewParent':
      return 'Thẻ gốc còn thiếu';
    default:
      return 'Nguồn dữ liệu còn thiếu';
  }
}

function getDeferredGuidance(sources: DeferredSyncSourceDto[]): string {
  const hasBook = sources.some((s) => s.kind === 'book');
  const hasQbank = sources.some((s) => s.kind === 'qbank');
  if (hasBook && hasQbank) {
    return 'Hãy bổ sung sách PDF còn thiếu trong Tủ sách / Drive và nhập lại gói GMHS .zip, rồi đồng bộ lại.';
  }
  if (hasBook) {
    return 'Hãy tải về hoặc nhập các sách PDF còn thiếu ở trên rồi đồng bộ lại để áp dụng ghi chú và vị trí đọc.';
  }
  if (hasQbank) {
    return 'Hãy nhập lại gói GMHS .zip để bổ sung bộ đề còn thiếu, rồi đồng bộ lại.';
  }
  return 'Hãy bổ sung các nguồn dữ liệu còn thiếu trên rồi đồng bộ lại.';
}

function ApplyDetails({ report }: { report: SyncApplyReport }) {
  const deferredSources = report.deferredSources;
  return (
    <>
      {' · '}{report.eventsSkipped} bỏ qua · {formatVi(report.fsrsCardsReplayed)} FSRS tính lại · {report.sessionsImported} phiên học
      {' · '}Tạm hoãn: {report.eventsDeferred}
      {report.eventsDeferred > 0 && (
        deferredSources && deferredSources.length > 0 ? (
          <div role="status" data-testid="sync-deferred-sources" className="mt-1.5 flex flex-col gap-1" style={{ color: 'var(--text-primary)' }}>
            <ul className="m-0 list-disc pl-4">
              {deferredSources.map((src) => (
                <li key={`${src.kind}:${src.key}`}>
                  {formatDeferredSourceKindVi(src.kind)}: <strong>{src.label}</strong> ({formatVi(src.eventCount)} sự kiện)
                </li>
              ))}
            </ul>
            <div>{getDeferredGuidance(deferredSources)}</div>
          </div>
        ) : (
          <div role="status" style={{ color: 'var(--text-primary)' }}>
            Hãy nhập gói GMHS .zip hoặc bổ sung các sách còn thiếu trong bộ 6 PDF, rồi đồng bộ lại.
          </div>
        )
      )}
    </>
  );
}

function formatBytesVi(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${formatVi(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${formatVi(bytes / 1024, 1)} KiB`;
  }
  return `${formatVi(bytes / (1024 * 1024), 2)} MiB`;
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

function formatBackupTimestampVi(utcIso: string): string {
  const parsed = Date.parse(utcIso);
  if (!Number.isFinite(parsed)) {
    return utcIso;
  }
  const dt = new Date(parsed);
  const now = new Date();
  const isSameLocalDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();

  try {
    const timePart = new Intl.DateTimeFormat('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(dt);
    if (isSameLocalDay) {
      return `Hôm nay, ${timePart}`;
    }
    const datePart = new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(dt);
    return `${datePart}, ${timePart}`;
  } catch {
    return utcIso;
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

const syncSections = [
  { id: 'drive', label: 'Drive', icon: Cloud },
  { id: 'zip', label: 'Gói ZIP', icon: FolderSync },
  { id: 'backup', label: 'Sao lưu', icon: Archive },
] as const;

export function SyncAndBackupPanel({ onDataChanged, platform }: SyncAndBackupPanelProps) {
  const [section, setSection] = useState<typeof syncSections[number]['id']>('drive');
  const unmountedRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const busyRef = useRef(false);
  const cancelRequestedRef = useRef(false);
  const confirm = useConfirm();
  const [loginAttempt, setLoginAttempt] = useState<string | null>(null);
  const [bookTransferProgress, setBookTransferProgress] = useState<BookTransferProgress | null>(null);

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
  const [lastReport, setLastReport] = useState<SyncApplyReport | SyncRunReport | null>(null);
  const cloudRunReport = lastReport && 'applyReport' in lastReport ? lastReport : null;
  const applyReport = lastReport && 'eventsApplied' in lastReport ? lastReport : null;
  const [autoBackupOutcome, setAutoBackupOutcome] = useState<AutoBackupOutcome | null>(null);
  const [dialogBackupResult, setDialogBackupResult] = useState<BackupResult | null>(null);
  const [dialogRestoreResult, setDialogRestoreResult] = useState<RestoreResult | null>(null);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const refreshPanelState = useCallback(async (opts?: { clearError?: boolean }) => {
    const reqSeq = ++refreshSeqRef.current;
    const clearError = opts?.clearError ?? true;
    if (!unmountedRef.current) {
      setLoading(true);
      if (clearError) {
        setErrorMessage(null);
      }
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
      if (unmountedRef.current || refreshSeqRef.current !== reqSeq) {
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
      if (!unmountedRef.current && refreshSeqRef.current === reqSeq) {
        setErrorMessage(String(err));
      }
    } finally {
      if (!unmountedRef.current && refreshSeqRef.current === reqSeq) {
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
    setStatusMessage(null);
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
        setStatusMessage('Đã hủy xuất gói đồng bộ');
        return;
      }
      setLocalExportResult(res);
      setStatusMessage(
        `Đã xuất gói đồng bộ (${formatVi(res.eventCount)} sự kiện, ${formatVi(res.blobCount)} tệp đính kèm)`,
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
        setStatusMessage('Đã hủy nhập gói đồng bộ');
        return;
      }
      setLastReport(report);
      setStatusMessage(
        `Đã hợp nhất ${formatVi(report.eventsApplied)} sự kiện và tính lại ${formatVi(report.fsrsCardsReplayed)} thẻ FSRS`,
      );
      await refreshPanelState();
      onDataChanged?.();
    });

  const handleGoogleSignIn = () =>
    void runBusy(async () => {
      const attempt = platform === 'windows' ? crypto.randomUUID() : undefined;
      setLoginAttempt(attempt ?? null);
      let updated: SyncDeviceStatusDto;
      try {
        updated = await ashApi.syncGoogleSignIn(attempt);
      } catch (err) {
        if (String(err) !== 'Đã hủy đăng nhập Google.') throw err;
        if (!unmountedRef.current) setStatusMessage(String(err));
        return;
      } finally {
        if (!unmountedRef.current) setLoginAttempt(null);
      }
      if (unmountedRef.current) {
        return;
      }
      setSyncStatus(updated);
      setStatusMessage(
        updated.accountLabel
          ? `Đã kết nối Google Drive (${updated.accountLabel})`
          : 'Đã kết nối Google Drive',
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
      setLastReport(null);
      setStatusMessage('Đã đăng xuất khỏi Google Drive');
    });

  const handleGoogleSyncNow = () =>
    void runBusy(async () => {
      try {
        const report = await ashApi.syncGoogleRunNow();
        if (unmountedRef.current) {
          return;
        }
        setLastReport(report);
        setStatusMessage(
          `Đã đồng bộ Google Drive (đẩy ${formatVi(report.uploadedEvents)}, nhận ${formatVi(report.pulledEnvelopes)} gói)`,
        );
        onDataChanged?.();
      } finally {
        await refreshPanelState({ clearError: false });
      }
    });

  const handleResumeAfterRestore = () =>
    void runBusy(async () => {
      const updated = await ashApi.syncResumeAfterRestore();
      if (unmountedRef.current) {
        return;
      }
      setSyncStatus(updated);
      setStatusMessage('Đã mở khóa đồng bộ sau khôi phục');
    });

  const handleResetFromDrive = (trigger: HTMLButtonElement) =>
    void runBusy(async () => {
      try {
        const before = await ashApi.syncGetStatus();
        const pending = before.pendingOutboxCount;
        if (before.syncStatus !== 'pausedAfterRestore' || !before.hasSealedToken ||
            !Number.isSafeInteger(pending) || pending < 0) {
          throw new Error('Chưa kiểm tra được hàng đợi đồng bộ. Hãy thử lại.');
        }
        if (!await confirm({
          title: 'Tải lại dữ liệu từ Drive?',
          message: `Có ${pending} thay đổi chưa gửi. Tải lại có thể làm mất các thay đổi cục bộ này. Hãy sao lưu trước khi tiếp tục.`,
          accept: 'Tải lại từ Drive', cancel: 'Giữ dữ liệu trên máy', trigger,
        })) return;
        const after = await ashApi.syncGetStatus();
        if (unmountedRef.current) return;
        if (after.pendingOutboxCount !== pending || after.syncStatus !== before.syncStatus ||
            after.deviceId !== before.deviceId || after.driveFolderId !== before.driveFolderId ||
            after.accountLabel !== before.accountLabel || !after.hasSealedToken) {
          throw new Error('Trạng thái đồng bộ đã thay đổi. Hãy kiểm tra và xác nhận lại.');
        }
        const report = await ashApi.syncResetFromDrive();
        if (unmountedRef.current) {
          return;
        }
        setLastReport(report);
        setStatusMessage(`Đã tải lại ${formatVi(report.eventsApplied)} sự kiện từ Google Drive`);
        onDataChanged?.();
      } finally {
        await refreshPanelState({ clearError: false });
      }
    });

  const handleLoadRemoteBooks = () =>
    void runBusy(async () => {
      const list = await ashApi.syncDriveListBooks();
      if (unmountedRef.current) {
        return;
      }
      setRemoteBooks(list);
      setStatusMessage(`Có ${list.length} sách PDF trên Google Drive`);
    });

  const handleUploadSelectedBook = () =>
    void runBusy(async () => {
      if (!selectedUploadBookId) {
        return;
      }
      const selectedBook = localBooks.find((b) => b.id === selectedUploadBookId);
      let entry: RemoteBookEntry;
      let transferring = true;
      setBookTransferProgress({
        direction: 'upload',
        isBatch: false,
        currentIndex: 1,
        total: 1,
        bookTitle: selectedBook?.title ?? 'Sách PDF',
        bookPercent: 0,
        completedCount: 0,
        cancelling: false,
      });
      try {
        entry = await ashApi.syncDriveUploadBook(selectedUploadBookId, (percent) => {
          if (transferring && !unmountedRef.current) {
            setBookTransferProgress((prev) =>
              prev ? { ...prev, bookPercent: Math.max(0, Math.min(100, percent)) } : prev,
            );
          }
        });
      } finally {
        transferring = false;
        if (!unmountedRef.current) setBookTransferProgress(null);
      }
      if (unmountedRef.current) {
        return;
      }
      setStatusMessage(`Đã tải lên ${entry.name} (${formatBytesVi(entry.sizeBytes)})`);
      await refreshPanelState({ clearError: false });
      try {
        const list = await ashApi.syncDriveListBooks();
        if (!unmountedRef.current) {
          setRemoteBooks(list);
        }
      } catch {
        // Giữ nguyên trạng thái tải lên thành công nếu làm mới danh sách lỗi nhẹ.
      }
    });

  const handleDownloadRemoteBook = (book: RemoteBookEntry) =>
    void runBusy(async () => {
      let imported: Awaited<ReturnType<typeof ashApi.syncDriveDownloadBook>>;
      let transferring = true;
      setBookTransferProgress({
        direction: 'download',
        isBatch: false,
        currentIndex: 1,
        total: 1,
        bookTitle: book.name,
        bookPercent: 0,
        completedCount: 0,
        cancelling: false,
      });
      try {
        imported = await ashApi.syncDriveDownloadBook(book.driveFileId, (percent) => {
          if (transferring && !unmountedRef.current) {
            setBookTransferProgress((prev) =>
              prev ? { ...prev, bookPercent: Math.max(0, Math.min(100, percent)) } : prev,
            );
          }
        });
      } finally {
        transferring = false;
        if (!unmountedRef.current) setBookTransferProgress(null);
      }
      if (unmountedRef.current) {
        return;
      }
      let msg = `Đã tải "${imported.book.title}" (${formatVi(imported.book.pageCount)} trang)`;
      if (syncStatus?.syncStatus === 'ready' && syncStatus.hasSealedToken) {
        try {
          const report = await ashApi.syncGoogleRunNow();
          if (!unmountedRef.current && report?.applyReport) {
            setLastReport(report);
            msg += ` · Đã đồng bộ metadata/ghi chú (+${formatVi(report.applyReport.eventsApplied)})`;
          }
        } catch {
          if (!unmountedRef.current) {
            msg += ' · Chưa đồng bộ metadata tự động (thử lại sau)';
          }
        }
      }
      if (!unmountedRef.current) {
        setStatusMessage(msg);
      }
      await refreshPanelState({ clearError: false });
      onDataChanged?.();
      try {
        const list = await ashApi.syncDriveListBooks();
        if (!unmountedRef.current) {
          setRemoteBooks(list);
        }
      } catch {
        if (!unmountedRef.current) {
          setRemoteBooks((prev) =>
            prev
              ? prev.map((entry) =>
                  entry.driveFileId === book.driveFileId
                    ? { ...entry, localPresent: true }
                    : entry,
                )
              : prev,
          );
        }
      }
    });

  const handleRequestCancelBatch = () => {
    cancelRequestedRef.current = true;
    setBookTransferProgress((prev) => (prev ? { ...prev, cancelling: true } : prev));
  };

  const handleBatchUploadMissing = (booksToUpload: LibraryBook[]) =>
    void runBusy(async () => {
      if (booksToUpload.length === 0) {
        return;
      }
      cancelRequestedRef.current = false;
      let uploadedCount = 0;
      let failedBookTitle: string | null = null;
      let failedError: string | null = null;

      try {
        for (let i = 0; i < booksToUpload.length; i += 1) {
          if (cancelRequestedRef.current || unmountedRef.current) {
            break;
          }
          const book = booksToUpload[i];
          let transferring = true;
          setBookTransferProgress({
            direction: 'upload',
            isBatch: true,
            currentIndex: i + 1,
            total: booksToUpload.length,
            bookTitle: book.title,
            bookPercent: 0,
            completedCount: uploadedCount,
            cancelling: cancelRequestedRef.current,
          });
          try {
            await ashApi.syncDriveUploadBook(book.id, (percent) => {
              if (transferring && !unmountedRef.current) {
                setBookTransferProgress((prev) =>
                  prev ? { ...prev, bookPercent: Math.max(0, Math.min(100, percent)) } : prev,
                );
              }
            });
            uploadedCount += 1;
          } catch (err) {
            failedBookTitle = book.title;
            failedError = err instanceof Error ? err.message : String(err);
            break;
          } finally {
            transferring = false;
          }
        }
      } finally {
        if (!unmountedRef.current) {
          setBookTransferProgress(null);
        }
      }

      if (unmountedRef.current) {
        return;
      }

      await refreshPanelState({ clearError: false });
      try {
        const list = await ashApi.syncDriveListBooks();
        if (!unmountedRef.current) {
          setRemoteBooks(list);
        }
      } catch {
        // Giữ danh sách cũ nếu làm mới thất bại sau lô.
      }

      if (unmountedRef.current) {
        return;
      }
      if (failedError && failedBookTitle) {
        setErrorMessage(
          `Đã dừng tải lên tại "${failedBookTitle}": ${failedError}. Đã hoàn tất ${formatVi(uploadedCount)}/${formatVi(booksToUpload.length)} cuốn trước khi lỗi.`,
        );
      } else if (cancelRequestedRef.current) {
        setStatusMessage(
          `Đã dừng tải lên theo yêu cầu (${formatVi(uploadedCount)}/${formatVi(booksToUpload.length)} cuốn đã hoàn tất).`,
        );
      } else {
        setStatusMessage(
          `Đã tải lên ${formatVi(uploadedCount)}/${formatVi(booksToUpload.length)} sách PDF lên Google Drive.`,
        );
      }
    });

  const handleBatchDownloadMissing = (booksToDownload: RemoteBookEntry[]) =>
    void runBusy(async () => {
      if (booksToDownload.length === 0) {
        return;
      }
      cancelRequestedRef.current = false;
      let downloadedCount = 0;
      let failedBookTitle: string | null = null;
      let failedError: string | null = null;

      try {
        for (let i = 0; i < booksToDownload.length; i += 1) {
          if (cancelRequestedRef.current || unmountedRef.current) {
            break;
          }
          const rb = booksToDownload[i];
          let transferring = true;
          setBookTransferProgress({
            direction: 'download',
            isBatch: true,
            currentIndex: i + 1,
            total: booksToDownload.length,
            bookTitle: rb.name,
            bookPercent: 0,
            completedCount: downloadedCount,
            cancelling: cancelRequestedRef.current,
          });
          try {
            await ashApi.syncDriveDownloadBook(rb.driveFileId, (percent) => {
              if (transferring && !unmountedRef.current) {
                setBookTransferProgress((prev) =>
                  prev ? { ...prev, bookPercent: Math.max(0, Math.min(100, percent)) } : prev,
                );
              }
            });
            downloadedCount += 1;
          } catch (err) {
            failedBookTitle = rb.name;
            failedError = err instanceof Error ? err.message : String(err);
            break;
          } finally {
            transferring = false;
          }
        }
      } finally {
        if (!unmountedRef.current) {
          setBookTransferProgress(null);
        }
      }

      if (unmountedRef.current) {
        return;
      }

      let syncSuffix = '';
      if (downloadedCount >= 1 && syncStatus?.syncStatus === 'ready' && syncStatus.hasSealedToken) {
        try {
          const report = await ashApi.syncGoogleRunNow();
          if (!unmountedRef.current && report?.applyReport) {
            setLastReport(report);
            syncSuffix = ` · Đã đồng bộ metadata/ghi chú (+${formatVi(report.applyReport.eventsApplied)})`;
          }
        } catch {
          if (!unmountedRef.current) {
            syncSuffix = ' · Chưa đồng bộ metadata tự động (thử lại sau)';
          }
        }
      }

      await refreshPanelState({ clearError: false });
      if (downloadedCount > 0) {
        onDataChanged?.();
      }
      try {
        const list = await ashApi.syncDriveListBooks();
        if (!unmountedRef.current) {
          setRemoteBooks(list);
        }
      } catch {
        // Giữ trạng thái các cuốn đã tải xong nếu liệt kê lại bị lỗi mạng.
      }

      if (unmountedRef.current) {
        return;
      }
      if (failedError && failedBookTitle) {
        setErrorMessage(
          `Đã dừng tải về tại "${failedBookTitle}": ${failedError}. Đã giữ nguyên ${formatVi(downloadedCount)}/${formatVi(booksToDownload.length)} cuốn đã tải xong${syncSuffix}.`,
        );
      } else if (cancelRequestedRef.current) {
        setStatusMessage(
          `Đã dừng tải về theo yêu cầu (${formatVi(downloadedCount)}/${formatVi(booksToDownload.length)} cuốn đã tải xong)${syncSuffix}.`,
        );
      } else {
        setStatusMessage(
          `Đã tải về ${formatVi(downloadedCount)}/${formatVi(booksToDownload.length)} sách PDF${syncSuffix}.`,
        );
      }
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
          ? `Đã tạo bản sao lưu hôm nay (${outcome.verifiedCount}/7 bản)`
          : `Hôm nay đã có bản sao lưu (${outcome.verifiedCount}/7 bản)`,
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
        setStatusMessage('Đã hủy xuất sao lưu');
        return;
      }
      setDialogBackupResult(res);
      setStatusMessage(`Đã lưu tệp sao lưu (${formatBytesVi(res.archiveBytes)})`);
      await refreshPanelState();
    });

  const handleRestoreBackupDialog = async (trigger: HTMLButtonElement) => {
    if (busyRef.current || !await confirm({
      title: 'Khôi phục từ bản sao lưu?',
      message: 'Ngay khi bạn chọn tệp ZIP hợp lệ, dữ liệu trên máy sẽ được thay bằng bản sao lưu. Bạn có thể mất thay đổi mới hơn hoặc chưa gửi lên Drive. Nếu đã thiết lập đồng bộ, ứng dụng sẽ tạm dừng đồng bộ sau khi khôi phục.',
      accept: 'Chọn ZIP để khôi phục', cancel: 'Giữ dữ liệu hiện tại', trigger,
    })) return;
    await runBusy(async () => {
      const res = await ashApi.backupRestoreZipDialog();
      // Kho có thể đã bị thay cả khi người dùng vừa chuyển sang tab khác.
      if (res) onDataChanged?.('restore');
      if (unmountedRef.current) {
        return;
      }
      if (!res) {
        setStatusMessage('Đã hủy khôi phục sao lưu');
        return;
      }
      setDialogRestoreResult(res);
      setStatusMessage(`Đã khôi phục ${formatVi(res.restoredFiles)} tệp`);
      await refreshPanelState();
    });
  };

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

  const {
    missingOnDrive,
    missingLocally,
    syncedRemoteBooks,
  } = useMemo(() => {
    const presentLocalBooks = localBooks.filter((b) => b.fileSizeBytes > 0);
    const presentLocalShaSet = new Set(
      presentLocalBooks
        .map((b) => b.fileSha256?.toLowerCase())
        .filter((s): s is string => Boolean(s)),
    );
    const remoteList = remoteBooks ?? [];
    const remoteShaSet = new Set(
      remoteList
        .map((rb) => rb.ashSha256?.toLowerCase())
        .filter((s): s is string => Boolean(s)),
    );
    const onDriveMissing = presentLocalBooks.filter(
      (b) => !b.fileSha256 || !remoteShaSet.has(b.fileSha256.toLowerCase()),
    );
    const locallyMissing = remoteList.filter(
      (rb) => !rb.ashSha256 || !presentLocalShaSet.has(rb.ashSha256.toLowerCase()),
    );
    const syncedRemote = remoteList.filter(
      (rb) => Boolean(rb.ashSha256 && presentLocalShaSet.has(rb.ashSha256.toLowerCase())),
    );
    return {
      missingOnDrive: onDriveMissing,
      missingLocally: locallyMissing,
      syncedRemoteBooks: syncedRemote,
    };
  }, [localBooks, remoteBooks]);

  return (
    <div
      data-testid="sync-and-backup-panel"
      className="flex flex-col gap-6"
    >
      <div className="settings-segmented settings-sync-switch" role="group" aria-label="Tác vụ đồng bộ và sao lưu">
        {syncSections.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className="settings-seg-btn"
            aria-pressed={section === id}
            aria-controls={`settings-sync-${id}`}
            disabled={isBusy && section !== id}
            onClick={() => setSection(id)}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {isPausedAfterRestore && (
        <div
          role="status"
          data-testid="sync-paused-after-restore-banner"
          className="settings-row"
          style={{ backgroundColor: 'var(--warn-soft)' }}
        >
          <div className="settings-row-main">
            <div className="settings-row-label" style={{ color: 'var(--warn)' }}>
              Đồng bộ tạm dừng sau khi khôi phục sao lưu
            </div>
            <div className="settings-row-desc">
              Chọn giữ bản hiện tại hoặc tải lại lịch sử từ Google Drive
            </div>
          </div>
          <div className="settings-row-actions">
            <button
              type="button"
              disabled={isBusy}
              onClick={handleResumeAfterRestore}
              data-testid="sync-resume-after-restore-btn"
              className="settings-btn-primary"
            >
              <FolderSync size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>Tiếp tục từ bản hiện tại</span>
            </button>
            <button
              type="button"
              disabled={
                isBusy || !syncStatus?.oauthConfigured || !syncStatus?.hasSealedToken
              }
              onClick={e => handleResetFromDrive(e.currentTarget)}
              data-testid="sync-reset-from-drive-btn"
              className="settings-btn-secondary"
            >
              <RotateCcw size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>Tải lại từ Drive</span>
            </button>
          </div>
        </div>
      )}

      {statusMessage && (
        <div role="status"
          className="settings-alert"
          style={{ borderColor: 'var(--border-strong)', color: 'var(--ok)' }}
        >
          {statusMessage}
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="settings-alert"
          style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
        >
          {errorMessage}
        </div>
      )}

      {/* 1. Google Drive Sync */}
      <section id="settings-sync-drive" hidden={section !== 'drive'} className="settings-section" aria-label="Đồng bộ Google Drive">
        <div className="flex items-center justify-between gap-2">
          <h2 className="settings-section-title">Google Drive</h2>
          <button
            type="button"
            disabled={isBusy || loading}
            onClick={() => void refreshPanelState()}
            className="settings-btn-ghost"
            aria-label="Làm mới trạng thái đồng bộ"
          >
            <RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />
            <span>Làm mới</span>
          </button>
        </div>

        <div className="settings-group">
          <div className="settings-row">
            <div className="settings-row-main">
              <div className="flex items-center gap-2">
                <span className="settings-row-label">
                  {syncStatus?.accountLabel ?? 'Đồng bộ đám mây'}
                </span>
                <span
                  className="inline-flex items-center gap-1.5 text-xs font-medium"
                  data-testid="sync-status-badge"
                  style={{ color: syncMeta.color }}
                >
                  <span
                    className="settings-dot"
                    style={{ backgroundColor: syncMeta.color }}
                    aria-hidden="true"
                  />
                  <span>{syncMeta.label}</span>
                </span>
              </div>
              <div className="settings-row-desc">
                {syncStatus?.lastSuccessfulSyncMs
                  ? `Cập nhật ${formatEpochMsVi(syncStatus.lastSuccessfulSyncMs)}`
                  : `Thư mục ${syncStatus?.driveFolderName ?? 'AnesthesiaStudyHub'}`}
                {syncStatus?.lastErrorCode ? ` · Mã lỗi: ${syncStatus.lastErrorCode}` : ''}
              </div>
              <div
                data-testid="drive-pending-outbox"
                className="settings-row-desc tabular-nums"
              >
                {formatVi(syncStatus?.pendingOutboxCount ?? 0)} thay đổi cục bộ chờ đồng bộ
                {' · '}
                {formatVi(syncStatus?.appliedEventsCount ?? 0)} đã hợp nhất
              </div>
            </div>

            {canSignInCloud && (
              <div className="settings-row-actions">
                {loginAttempt ? (
                  <button
                    type="button"
                    className="settings-btn-secondary"
                    data-testid="sync-google-cancel-btn"
                    onClick={() => {
                      void ashApi.syncGoogleCancelSignIn(loginAttempt).catch((error) => {
                        if (!unmountedRef.current) setErrorMessage(String(error));
                      });
                    }}
                  >
                    Hủy chờ đăng nhập
                  </button>
                ) : !isSignedIn ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleGoogleSignIn}
                    data-testid="sync-google-signin-btn"
                    className="settings-btn-primary"
                  >
                    <LogIn size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Đăng nhập Google</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy || isPausedAfterRestore}
                    onClick={handleGoogleSyncNow}
                    data-testid="sync-google-run-now-btn"
                    className="settings-btn-primary"
                  >
                    <Cloud size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Đồng bộ ngay</span>
                  </button>
                )}
                {Boolean(syncStatus?.hasSealedToken) && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleGoogleSignOut}
                    data-testid="sync-google-signout-btn"
                    className="settings-btn-ghost"
                  >
                    <LogOut size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Đăng xuất</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {!canSignInCloud && (
            <details className="settings-details">
              <summary>Chưa bật OAuth Google Drive · Xem cách cấu hình</summary>
              <div
                data-testid="sync-oauth-unconfigured-note"
                className="settings-details-body"
              >
                Bản build này chưa gắn thông số OAuth trong .env.local lúc biên dịch. Hãy xem hướng dẫn tại docs/guides/google-drive-oauth-setup.md để cấu hình Google Cloud Console, hoặc dùng gói đồng bộ ngoại tuyến bên dưới.
              </div>
            </details>
          )}

          {cloudRunReport && (
            <div
              className="settings-inline-note"
              data-testid="sync-cloud-run-report"
              style={{ color: 'var(--ok)' }}
            >
              Đẩy: {formatVi(cloudRunReport.uploadedEvents)} sự kiện, {formatVi(cloudRunReport.uploadedBlobs)} media · Kéo: {formatVi(cloudRunReport.pulledEnvelopes)} gói · Áp dụng: {formatVi(cloudRunReport.applyReport.eventsApplied)}
              <ApplyDetails report={cloudRunReport.applyReport} />
            </div>
          )}

          {canUseDriveBooks && (
            <div className="settings-row">
              <div className="settings-row-main">
                <div className="settings-row-label">Sách PDF trên Drive</div>
                <div className="settings-row-desc">
                  Tải sách giáo khoa từ thư mục books/ giữa các máy
                </div>
              </div>
              <div className="settings-row-actions">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleLoadRemoteBooks}
                  data-testid="sync-drive-list-books-btn"
                  className="settings-btn-secondary"
                >
                  <RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />
                  <span>Liệt kê sách</span>
                </button>
              </div>

              {localBooks.length > 0 && (
                <div className="mt-2 flex w-full flex-wrap items-center gap-2">
                  <select
                    aria-label="Chọn sách PDF trên máy để tải lên Google Drive"
                    disabled={isBusy}
                    value={selectedUploadBookId}
                    onChange={(e) => setSelectedUploadBookId(e.target.value)}
                    className="settings-input min-w-0 flex-1"
                  >
                    {localBooks.map((book) => (
                      <option key={book.id} value={book.id}>
                        {book.title} ({formatVi(book.pageCount)} tr.)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={isBusy || !selectedUploadBookId}
                    onClick={handleUploadSelectedBook}
                    data-testid="sync-drive-upload-book-btn"
                    className="settings-btn-secondary shrink-0"
                  >
                    <Upload size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Tải lên Drive</span>
                  </button>
                </div>
              )}

              {bookTransferProgress && (
                <div
                  data-testid="drive-transfer-progress"
                  className="mt-2 flex w-full flex-col gap-2 rounded-lg border p-3 text-sm"
                  style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-recessed)' }}
                >
                  {bookTransferProgress.isBatch && (
                    <label className="flex w-full flex-col gap-1 text-xs">
                      <span className="tabular-nums">
                        Tiến trình lô ({bookTransferProgress.direction === 'upload' ? 'Tải lên' : 'Tải về'}): cuốn{' '}
                        {formatVi(bookTransferProgress.currentIndex)}/{formatVi(bookTransferProgress.total)} ·{' '}
                        {formatVi(
                          Math.min(
                            100,
                            Math.round(
                              ((bookTransferProgress.completedCount + bookTransferProgress.bookPercent / 100) /
                                Math.max(1, bookTransferProgress.total)) *
                                100,
                            ),
                          ),
                        )}
                        %
                      </span>
                      <progress
                        data-testid="drive-batch-progress"
                        className="w-full"
                        max={100}
                        value={Math.min(
                          100,
                          Math.round(
                            ((bookTransferProgress.completedCount + bookTransferProgress.bookPercent / 100) /
                              Math.max(1, bookTransferProgress.total)) *
                              100,
                          ),
                        )}
                      />
                    </label>
                  )}
                  <label className="flex w-full flex-col gap-1 text-sm">
                    <span className="truncate tabular-nums">
                      {bookTransferProgress.direction === 'upload' ? 'Đã tải lên Drive' : 'Đang tải về'}{' '}
                      {bookTransferProgress.isBatch ? `(${bookTransferProgress.bookTitle}) ` : ''}
                      {bookTransferProgress.bookPercent}%
                    </span>
                    <progress
                      data-testid="drive-book-progress"
                      className="w-full"
                      max={100}
                      value={bookTransferProgress.bookPercent}
                    />
                  </label>
                  {bookTransferProgress.isBatch && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {bookTransferProgress.cancelling ? (
                        <span className="text-xs" style={{ color: 'var(--warn)' }}>
                          Đang dừng sau khi hoàn tất cuốn hiện tại...
                        </span>
                      ) : (
                        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                          Đang xử lý tuần tự từng cuốn để bảo toàn dữ liệu.
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={bookTransferProgress.cancelling}
                        onClick={handleRequestCancelBatch}
                        data-testid="sync-drive-batch-cancel-btn"
                        className="settings-btn-secondary min-h-[48px]"
                      >
                        <PauseCircle size={15} strokeWidth={1.5} aria-hidden="true" />
                        <span>
                          {bookTransferProgress.cancelling
                            ? 'Đang dừng...'
                            : 'Dừng sau cuốn này'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {remoteBooks !== null && (
                <div data-testid="drive-reconciliation" className="mt-3 flex w-full flex-col gap-3">
                  {missingOnDrive.length === 0 && missingLocally.length === 0 ? (
                    <div
                      data-testid="drive-books-synced-empty"
                      className="rounded-lg border px-3 py-2 text-xs"
                      style={{ borderColor: 'var(--border)', color: 'var(--ok)' }}
                    >
                      {remoteBooks.length === 0 && localBooks.filter((b) => b.fileSizeBytes > 0).length === 0
                        ? 'Chưa có tệp PDF nào trên máy hoặc trên Drive'
                        : 'Tất cả sách PDF đã đồng bộ đầy đủ giữa thiết bị này và Google Drive.'}
                    </div>
                  ) : null}

                  {missingOnDrive.length > 0 && (
                    <div
                      data-testid="drive-missing-on-drive"
                      className="flex flex-col gap-2 rounded-lg border p-3"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                          Thiếu trên Drive ({formatVi(missingOnDrive.length)})
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleBatchUploadMissing(missingOnDrive)}
                          data-testid="sync-drive-upload-missing-btn"
                          className="settings-btn-primary min-h-[48px]"
                        >
                          <Upload size={15} strokeWidth={1.5} aria-hidden="true" />
                          <span>Tải lên tất cả sách thiếu ({formatVi(missingOnDrive.length)})</span>
                        </button>
                      </div>
                      {missingOnDrive.map((book) => (
                        <div
                          key={book.id}
                          className="flex flex-wrap items-center justify-between gap-2 border-t pt-2"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">{book.title}</div>
                            <div className="settings-row-meta tabular-nums">
                              {formatBytesVi(book.fileSizeBytes)} · {formatVi(book.pageCount)} trang · Chưa có trên Drive
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {missingLocally.length > 0 && (
                    <div
                      data-testid="drive-missing-locally"
                      className="flex flex-col gap-2 rounded-lg border p-3"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                          Thiếu trên thiết bị này ({formatVi(missingLocally.length)})
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleBatchDownloadMissing(missingLocally)}
                          data-testid="sync-drive-download-missing-btn"
                          className="settings-btn-primary min-h-[48px]"
                        >
                          <Download size={15} strokeWidth={1.5} aria-hidden="true" />
                          <span>Tải về tất cả sách thiếu ({formatVi(missingLocally.length)})</span>
                        </button>
                      </div>
                      {missingLocally.map((rb) => (
                        <div
                          key={rb.driveFileId}
                          className="flex flex-wrap items-center justify-between gap-2 border-t pt-2"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-medium">{rb.name}</div>
                            <div className="settings-row-meta tabular-nums">
                              {formatBytesVi(rb.sizeBytes)} · Chưa có tệp PDF trên máy
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDownloadRemoteBook(rb)}
                            data-testid={`sync-drive-download-${rb.driveFileId}`}
                            className="settings-btn-secondary min-h-[48px]"
                          >
                            <Download size={15} strokeWidth={1.5} aria-hidden="true" />
                            <span>Tải về</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {syncedRemoteBooks.length > 0 && (
                    <details
                      data-testid="drive-synced-books"
                      className="rounded-lg border p-3"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      <summary
                        className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold md:min-h-8 [&::-webkit-details-marker]:hidden"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        <span>Đã có trên cả máy và Drive ({formatVi(syncedRemoteBooks.length)})</span>
                        <span className="font-normal" style={{ color: 'var(--text-muted)' }}>
                          Chạm để xem
                        </span>
                      </summary>
                      <div className="mt-2 flex flex-col gap-2">
                        {syncedRemoteBooks.map((rb) => (
                          <div
                            key={rb.driveFileId}
                            className="flex flex-wrap items-center justify-between gap-2 border-t pt-2"
                            style={{ borderColor: 'var(--border)' }}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-medium">{rb.name}</div>
                              <div className="settings-row-meta tabular-nums">
                                {formatBytesVi(rb.sizeBytes)} · Đã có trên máy
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* 2. Layer 1: Offline Local ZIP Sync */}
      <section id="settings-sync-zip" hidden={section !== 'zip'} className="settings-section" aria-label="Đồng bộ ngoại tuyến">
        <h2 className="settings-section-title">Đồng bộ ngoại tuyến</h2>

        <div className="settings-group">
          <div className="settings-row">
            <div className="settings-row-main">
              <div className="settings-row-label">Gói đồng bộ (.zip)</div>
              <div className="settings-row-desc">Gói v1 có thẻ liên kết, không chứa lưu đồ và Sổ tay. Dùng sao lưu kho để giữ cả nháp và lịch sử luyện.</div>
              <div className="settings-row-desc">
                <span data-testid="sync-pending-outbox" className="tabular-nums">
                  {formatVi(syncStatus?.pendingOutboxCount ?? 0)}
                </span>{' '}
                thay đổi chờ ·{' '}
                <span className="tabular-nums">{formatVi(syncStatus?.appliedEventsCount ?? 0)}</span>{' '}
                đã hợp nhất
              </div>
            </div>

            <div className="settings-row-actions">
              <button
                type="button"
                disabled={isBusy}
                onClick={handleExportLocalSyncZip}
                data-testid="sync-export-local-btn"
                className="settings-btn-secondary"
              >
                <Upload size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Xuất gói .zip</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleImportLocalSyncZip}
                data-testid="sync-import-local-btn"
                className="settings-btn-secondary"
              >
                <Download size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Nhập gói .zip</span>
              </button>
            </div>
          </div>

          {localExportResult && (
            <div className="settings-inline-note break-all">
              {localExportResult.archivePath} · {formatBytesVi(localExportResult.archiveBytes)}
            </div>
          )}

          {applyReport && (
            <div
              className="settings-inline-note"
              data-testid="sync-apply-report"
              style={{ color: 'var(--ok)' }}
            >
              Hợp nhất: {formatVi(applyReport.envelopesProcessed)} gói · +{formatVi(applyReport.eventsApplied)} áp dụng
              <ApplyDetails report={applyReport} />
            </div>
          )}
        </div>
      </section>

      {/* 3. Daily Auto-Backup */}
      <section id="settings-sync-backup" hidden={section !== 'backup'} className="settings-section" aria-label="Sao lưu dữ liệu">
        <h2 className="settings-section-title">Sao lưu</h2>

        <div className="settings-group">
          <div className="settings-row">
            <div className="settings-row-main">
              <div className="settings-row-label">Sao lưu tự động hằng ngày</div>
              <div className="settings-row-desc">
                Tự lưu khi mở ứng dụng, giữ tối đa 7 bản mới nhất
              </div>
            </div>
            <div className="settings-row-actions">
              <button
                type="button"
                disabled={isBusy}
                onClick={handleRunDailyAutoBackupCheck}
                data-testid="backup-daily-check-btn"
                className="settings-btn-secondary"
              >
                <Archive size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Sao lưu ngay</span>
              </button>
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-main">
              <div className="settings-row-label">Xuất bản sao thủ công</div>
              <div className="settings-row-desc">
                Kèm sách PDF sẽ làm tệp sao lưu lớn hơn.
              </div>
            </div>
            <div className="settings-row-actions">
              <label className="inline-flex min-h-12 min-w-12 cursor-pointer items-center justify-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={includePdfsBackup}
                  onChange={(e) => setIncludePdfsBackup(e.target.checked)}
                  aria-label="Kèm sách PDF khi xuất thủ công"
                />
                Kèm sách PDF
              </label>
              <button
                type="button"
                disabled={isBusy}
                onClick={handleExportBackupDialog}
                data-testid="backup-export-dialog-btn"
                className="settings-btn-secondary"
              >
                <Upload size={15} aria-hidden="true" /> Xuất bản sao…
              </button>
            </div>
          </div>

          <div className="settings-row">
            <div className="settings-row-main">
              <div className="settings-row-label">Khôi phục từ tệp ZIP</div>
              <div className="settings-row-desc">Thay thế dữ liệu trên máy bằng bản sao lưu đã chọn.</div>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={e => void handleRestoreBackupDialog(e.currentTarget)}
              data-testid="backup-restore-dialog-btn"
              className="settings-btn-secondary"
            >
              <RotateCcw size={15} aria-hidden="true" /> Khôi phục…
            </button>
          </div>

          {(autoBackupOutcome || dialogBackupResult || dialogRestoreResult) && (
            <div className="settings-inline-note">
              {[
                autoBackupOutcome
                  ? `Hôm nay: ${autoBackupOutcome.verifiedCount}/7 bản được giữ`
                  : null,
                dialogBackupResult
                  ? `Đã xuất ${formatBytesVi(dialogBackupResult.archiveBytes)}`
                  : null,
                dialogRestoreResult
                  ? `Đã khôi phục ${dialogRestoreResult.restoredFiles} tệp`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          )}

          <div data-testid="verified-backups-list">
            {verifiedBackups.length === 0 ? (
              <div className="settings-row">
                <div className="settings-row-desc">Chưa có bản sao lưu nào</div>
              </div>
            ) : (
              verifiedBackups.map((entry) => (
                <div key={entry.fileName} className="settings-row">
                  <div className="settings-row-main">
                    <div className="settings-row-label">
                      {formatBackupTimestampVi(entry.createdAtUtc)}
                    </div>
                    <div className="settings-row-meta truncate" title={entry.fileName}>
                      {entry.fileName}
                    </div>
                  </div>
                  <div className="settings-row-meta text-right">
                    {formatBytesVi(entry.archiveBytes)} ·{' '}
                    {entry.includesPdfs ? 'Gồm PDF' : 'Chỉ dữ liệu'}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
