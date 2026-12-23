import { formatVi } from './formatVi';
import { useConfirm } from '../../app/ConfirmDialog';
import { useModal } from '../../app/useModal';
import {
  Archive,
  ChevronDown,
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
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ashApi,
  type AutoBackupOutcome,
  type BackupEntrySummary,
  type BackupKind,
  type BackupResult,
  type DeferredSyncSourceDto,
  type LibraryBook,
  type LocalSyncExportResult,
  type RemoteBookEntry,
  type RestorePreflightDto,
  type RestoreResult,
  type StoreCountsSummary,
  type SyncApplyReport,
  type SyncDeviceStatusDto,
  type SyncRunReport,
  type SyncStatusKind,
} from '../../lib/tauriApi';
import {
  extractErrorRawString,
  formatBytesVi,
  formatRestoreErrorVi,
  isStoreLockedError,
  parseRestoreErrorCode,
  RESTORE_CLEANUP_WARNING_VI,
  sanitizeBookLabel,
} from '../../lib/restoreErrors';
import { RestorePreflightDialog } from './RestorePreflightDialog';
import { beginStoreRestore, getStoreGeneration, isStoreGenerationCurrent } from '../../lib/storeGeneration';
import { busyButtonProps, useBusyAction, useDelayedBusy } from '../../lib/useDelayedBusy';
import { InlineStatus } from '../../components/InlineStatus';

export interface SyncAndBackupPanelProps {
  platform?: string;
  rescueMode?: boolean;
  rescueNotice?: string | null;
  onDataChanged?: (cause?: 'restore' | 'driveReset', activeExamSessionId?: string | null) => void;
  onRecoveryRequired?: (errorMessage: string) => void;
  onRestoreRejected?: (errorMessage: string | null) => void;
}

const blockProgressDismiss = () => {};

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
          <div role="status" data-testid="sync-deferred-sources" className="settings-apply-deferred mt-1.5 flex flex-col gap-1">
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
          <div role="status" className="settings-apply-deferred">
            Hãy nhập gói GMHS .zip hoặc bổ sung các sách còn thiếu trong bộ 6 PDF, rồi đồng bộ lại.
          </div>
        )
      )}
    </>
  );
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
  tone: 'ok' | 'warn' | 'danger' | 'muted';
} {
  switch (status) {
    case 'ready':
      return { label: 'Sẵn sàng', tone: 'ok' };
    case 'pausedAfterRestore':
      return { label: 'Tạm dừng sau khôi phục', tone: 'warn' };
    case 'authRequired':
      return { label: 'Cần đăng nhập lại', tone: 'warn' };
    case 'error':
      return { label: 'Lỗi đồng bộ', tone: 'danger' };
    case 'disabled':
    default:
      return { label: 'Chưa kết nối', tone: 'muted' };
  }
}

function formatBackupKindVi(kind: BackupKind | undefined): string {
  switch (kind) {
    case 'auto':
      return 'Tự động';
    case 'preRestore':
      return 'Trước khôi phục';
    case 'manual':
    default:
      return 'Thủ công';
  }
}

function extractSafeFileName(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const cleaned = raw.replace(/\0/g, '').trim();
  if (!cleaned || cleaned.endsWith('/') || cleaned.endsWith('\\')) {
    return null;
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(cleaned) || /^[a-z]:$/i.test(cleaned)) {
    return null;
  }
  const sepIdx = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'));
  const base = (sepIdx >= 0 ? cleaned.slice(sepIdx + 1) : cleaned).trim();
  if (!base || base === '.' || base === '..' || /[\u0000-\u001f\u007f]/.test(base)) {
    return null;
  }
  return base;
}

function resolveExportedFileName(
  result: Pick<BackupResult, 'archivePath' | 'displayName'>,
): string | null {
  if (result.displayName !== undefined) {
    return extractSafeFileName(result.displayName);
  }
  return extractSafeFileName(result.archivePath);
}

function pickLatestVerifiedBackup(backups: BackupEntrySummary[]): BackupEntrySummary | null {
  if (backups.length === 0) {
    return null;
  }
  let latest = backups[0];
  let latestMs = Date.parse(latest.createdAtUtc);
  for (let i = 1; i < backups.length; i += 1) {
    const candidate = backups[i];
    const candidateMs = Date.parse(candidate.createdAtUtc);
    if (Number.isFinite(candidateMs) && (!Number.isFinite(latestMs) || candidateMs > latestMs)) {
      latest = candidate;
      latestMs = candidateMs;
    }
  }
  return latest;
}

type RestoreFeedbackState = {
  result: RestoreResult;
  counts: StoreCountsSummary;
  countsSource: 'restoredStore' | 'confirmedPreflight';
  sourceFileName: string | null;
  preRestoreBackupFile: string | null;
};

type RescueRestoreHandoff = {
  feedback: RestoreFeedbackState;
  statusMessage: string;
  hasCleanupWarning: boolean;
  committedGeneration: number;
  claimed: boolean;
};

// Khi thoát Rescue Mode thành công, App.tsx tháo nhánh cứu hộ và dựng mới SyncAndBackupPanel trong Cài đặt.
// Handoff dùng một lần giúp giữ nguyên tab Sao lưu và kết quả vừa khôi phục qua lần dựng mới đó.
let pendingRescueRestoreHandoff: RescueRestoreHandoff | null = null;

const syncSections = [
  { id: 'drive', label: 'Drive', icon: Cloud },
  { id: 'zip', label: 'Gói ZIP', icon: FolderSync },
  { id: 'backup', label: 'Sao lưu', icon: Archive },
] as const;

type SyncBusyOp =
  | 'refresh'
  | 'exportLocalZip'
  | 'importLocalZip'
  | 'googleSignIn'
  | 'googleSignOut'
  | 'googleSyncNow'
  | 'resumeAfterRestore'
  | 'resetFromDrive'
  | 'loadRemoteBooks'
  | 'uploadBook'
  | 'downloadBook'
  | 'batchUpload'
  | 'batchDownload'
  | 'dailyAutoBackup'
  | 'exportBackupZip'
  | 'preflightExternal'
  | 'preflightInternal';

export function SyncAndBackupPanel({
  onDataChanged,
  platform,
  rescueMode = false,
  rescueNotice = null,
  onRecoveryRequired,
  onRestoreRejected,
}: SyncAndBackupPanelProps) {
  const initialRescueHandoffRef = useRef<RescueRestoreHandoff | null | undefined>(undefined);
  if (initialRescueHandoffRef.current === undefined) {
    const genDelta =
      pendingRescueRestoreHandoff !== null
        ? getStoreGeneration() - pendingRescueRestoreHandoff.committedGeneration
        : -1;
    if (!rescueMode && pendingRescueRestoreHandoff !== null && genDelta >= 0 && genDelta <= 1) {
      pendingRescueRestoreHandoff.claimed = true;
      initialRescueHandoffRef.current = pendingRescueRestoreHandoff;
    } else {
      initialRescueHandoffRef.current = null;
    }
  }
  const initialHandoff = initialRescueHandoffRef.current;
  const ownedRescueHandoffRef = useRef<RescueRestoreHandoff | null>(null);

  const [section, setSection] = useState<typeof syncSections[number]['id']>(() =>
    rescueMode || initialHandoff !== null ? 'backup' : 'drive',
  );
  const unmountedRef = useRef(false);
  const refreshSeqRef = useRef(0);
  const preflightReqSeqRef = useRef(0);
  const resettingFromDriveRef = useRef(false);
  const restoreTriggerRef = useRef<HTMLElement | null>(null);
  const pendingResetFocusRef = useRef<HTMLElement | null>(null);
  const statusMessageRef = useRef<HTMLDivElement | null>(null);
  const errorMessageRef = useRef<HTMLDivElement | null>(null);
  const onRestoreRejectedRef = useRef(onRestoreRejected);
  onRestoreRejectedRef.current = onRestoreRejected;
  const recheckReasonRef = useRef<string | null>(null);
  const cancelRequestedRef = useRef(false);
  const confirm = useConfirm();
  const [loginAttempt, setLoginAttempt] = useState<string | null>(null);
  const [bookTransferProgress, setBookTransferProgress] = useState<BookTransferProgress | null>(null);
  const [isResettingFromDrive, setIsResettingFromDrive] = useState<boolean>(false);
  const resetProgressDialogRef = useModal(isResettingFromDrive, blockProgressDismiss);
  const resetProgressTitleId = useId();
  const resetProgressDescId = useId();

  const [syncStatus, setSyncStatus] = useState<SyncDeviceStatusDto | null>(null);
  const [verifiedBackups, setVerifiedBackups] = useState<BackupEntrySummary[]>([]);
  const [backupListError, setBackupListError] = useState<string | null>(null);
  const [localBooks, setLocalBooks] = useState<LibraryBook[]>([]);
  const [remoteBooks, setRemoteBooks] = useState<RemoteBookEntry[] | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [activeDownloadId, setActiveDownloadId] = useState<string | null>(null);
  const [lastDownloadId, setLastDownloadId] = useState<string | null>(null);
  const [activeInternalFile, setActiveInternalFile] = useState<string | null>(null);
  const [lastInternalFile, setLastInternalFile] = useState<string | null>(null);

  const [includePdfsBackup, setIncludePdfsBackup] = useState<boolean>(false);
  const [selectedUploadBookId, setSelectedUploadBookId] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string | null>(
    () => initialHandoff?.statusMessage ?? null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [activePreflight, setActivePreflight] = useState<RestorePreflightDto | null>(null);
  const activePreflightRef = useRef<RestorePreflightDto | null>(null);
  activePreflightRef.current = activePreflight;
  const [isPreflighting, setIsPreflighting] = useState<boolean>(false);
  const [preflightRechecking, setPreflightRechecking] = useState<boolean>(false);
  const [preflightDialogError, setPreflightDialogError] = useState<string | null>(null);
  const [preflightRecheckRequired, setPreflightRecheckRequired] = useState<boolean>(false);
  recheckReasonRef.current = preflightRecheckRequired ? preflightDialogError : null;
  const [hasCleanupWarning, setHasCleanupWarning] = useState<boolean>(
    () => initialHandoff?.hasCleanupWarning ?? false,
  );

  const restoreAction = useBusyAction({ ignoreStoreGenerationChange: () => true });
  const preflightConfirming = restoreAction.pending;
  const opAction = useBusyAction<SyncBusyOp>({
    resetImmediate: Boolean(errorMessage),
    ignoreStoreGenerationChange: () => restoreAction.isBusy() || resettingFromDriveRef.current,
    onStoreGenerationChange: () => {
      preflightReqSeqRef.current += 1;
      if (!unmountedRef.current) {
        setIsPreflighting(false);
        setPreflightRechecking(false);
        setActiveDownloadId(null);
        setActiveInternalFile(null);
      }
    },
  });
  const isBusy = opAction.pending && !isPreflighting;
  const activeOp = opAction.activeKey;
  const lastOp = opAction.lastKey;

  const [localExportResult, setLocalExportResult] = useState<LocalSyncExportResult | null>(null);
  const [lastReport, setLastReport] = useState<SyncApplyReport | SyncRunReport | null>(null);
  const cloudRunReport = lastReport && 'applyReport' in lastReport ? lastReport : null;
  const applyReport = lastReport && 'eventsApplied' in lastReport ? lastReport : null;
  const [autoBackupOutcome, setAutoBackupOutcome] = useState<AutoBackupOutcome | null>(null);
  const [dialogBackupResult, setDialogBackupResult] = useState<BackupResult | null>(null);
  const [restoreFeedback, setRestoreFeedback] = useState<RestoreFeedbackState | null>(
    () => initialHandoff?.feedback ?? null,
  );

  useEffect(() => {
    const consumed = initialRescueHandoffRef.current;
    if (!consumed) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (pendingRescueRestoreHandoff === consumed) {
        pendingRescueRestoreHandoff = null;
      }
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (rescueMode) {
      setSection('backup');
    }
  }, [rescueMode]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      const ownedHandoff = ownedRescueHandoffRef.current;
      if (ownedHandoff && !ownedHandoff.claimed && pendingRescueRestoreHandoff === ownedHandoff) {
        pendingRescueRestoreHandoff = null;
      }
      if (recheckReasonRef.current) {
        const pendingReason = recheckReasonRef.current;
        recheckReasonRef.current = null;
        onRestoreRejectedRef.current?.(pendingReason);
      }
      const pendingToken = activePreflightRef.current?.token;
      if (pendingToken && !restoreAction.isBusy() && typeof ashApi.backupCancelRestorePreflight === 'function') {
        void Promise.resolve(ashApi.backupCancelRestorePreflight(pendingToken)).catch(() => {});
      }
    };
  }, [restoreAction.isBusy]);

  useEffect(() => {
    if (isResettingFromDrive || isBusy || !pendingResetFocusRef.current) {
      return;
    }
    const trigger = pendingResetFocusRef.current;
    pendingResetFocusRef.current = null;
    if (trigger.isConnected && !trigger.matches(':disabled') && !trigger.closest('[inert], [hidden]')) {
      trigger.focus({ preventScroll: true });
    } else {
      (statusMessageRef.current ?? errorMessageRef.current)?.focus({ preventScroll: true });
    }
  }, [isResettingFromDrive, isBusy]);

  const refreshPanelState = useCallback(
    async (opts?: { clearError?: boolean; rescueOverride?: boolean }) => {
      const reqSeq = ++refreshSeqRef.current;
      const clearError = opts?.clearError ?? true;
      const isRescue = opts?.rescueOverride ?? rescueMode;
      if (!unmountedRef.current) {
        setLoading(true);
        setBackupListError(null);
        if (clearError) {
          setErrorMessage(null);
        }
      }

      const listPromise =
        typeof ashApi.backupListVerified === 'function'
          ? ashApi
              .backupListVerified()
              .then((list) => {
                if (!unmountedRef.current && refreshSeqRef.current === reqSeq) {
                  setVerifiedBackups(list);
                  setBackupListError(null);
                }
              })
              .catch((err) => {
                if (!unmountedRef.current && refreshSeqRef.current === reqSeq) {
                  setVerifiedBackups([]);
                  setBackupListError(formatRestoreErrorVi(err));
                }
              })
          : Promise.resolve();

      const syncAndLibraryPromise = isRescue
        ? Promise.resolve()
        : (async () => {
            const [statusRes, booksRes] = await Promise.allSettled([
              typeof ashApi.syncGetStatus === 'function'
                ? ashApi.syncGetStatus()
                : Promise.resolve(null),
              typeof ashApi.libraryListBooks === 'function'
                ? ashApi.libraryListBooks()
                : Promise.resolve([] as LibraryBook[]),
            ]);
            if (unmountedRef.current || refreshSeqRef.current !== reqSeq) {
              return;
            }
            if (statusRes.status === 'fulfilled') {
              if (statusRes.value) {
                setSyncStatus(statusRes.value);
              }
            } else {
              const raw = extractErrorRawString(statusRes.reason);
              if (isStoreLockedError(raw)) {
                onRecoveryRequired?.(raw);
              } else {
                setErrorMessage(formatRestoreErrorVi(statusRes.reason));
              }
            }
            if (booksRes.status === 'fulfilled') {
              setLocalBooks(booksRes.value);
              setSelectedUploadBookId((prev) =>
                prev && booksRes.value.some((b) => b.id === prev)
                  ? prev
                  : (booksRes.value[0]?.id ?? ''),
              );
            } else {
              const raw = extractErrorRawString(booksRes.reason);
              if (isStoreLockedError(raw)) {
                onRecoveryRequired?.(raw);
              } else {
                setLocalBooks([]);
              }
            }
          })();

      try {
        await Promise.all([listPromise, syncAndLibraryPromise]);
      } finally {
        if (!unmountedRef.current && refreshSeqRef.current === reqSeq) {
          setLoading(false);
        }
      }
    },
    [rescueMode, onRecoveryRequired],
  );

  useEffect(() => {
    void refreshPanelState();
  }, [refreshPanelState]);

  const runBusy = async (op: SyncBusyOp, action: () => Promise<void>) => {
    if (restoreAction.isBusy()) {
      return;
    }
    const gen = getStoreGeneration();
    await opAction.run(op, async () => {
      setStatusMessage(null);
      setErrorMessage(null);
      setHasCleanupWarning(false);
      try {
        await action();
      } catch (err) {
        opAction.resetVisual();
        if (!unmountedRef.current && (isStoreGenerationCurrent(gen) || resettingFromDriveRef.current)) {
          const raw = extractErrorRawString(err);
          if (isStoreLockedError(raw)) {
            onRecoveryRequired?.(raw);
          }
          setErrorMessage(formatRestoreErrorVi(err));
        }
      } finally {
        if (!unmountedRef.current) {
          setActiveDownloadId(null);
        }
      }
    });
  };

  const handleExportLocalSyncZip = () =>
    void runBusy('exportLocalZip', async () => {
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
    void runBusy('importLocalZip', async () => {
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
    void runBusy('googleSignIn', async () => {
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
    void runBusy('googleSignOut', async () => {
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
    void runBusy('googleSyncNow', async () => {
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
    void runBusy('resumeAfterRestore', async () => {
      const updated = await ashApi.syncResumeAfterRestore();
      if (unmountedRef.current) {
        return;
      }
      setSyncStatus(updated);
      setStatusMessage('Đã mở khóa đồng bộ sau khôi phục');
    });

  const handleResetFromDrive = (trigger: HTMLButtonElement) =>
    void runBusy('resetFromDrive', async () => {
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
        if (unmountedRef.current) return;
        pendingResetFocusRef.current = trigger;
        resettingFromDriveRef.current = true;
        setIsResettingFromDrive(true);
        let restoreGuard: Awaited<ReturnType<typeof beginStoreRestore>> | null = null;
        let committed = false;
        try {
          restoreGuard = await beginStoreRestore();
          if (unmountedRef.current) return;
          const after = await ashApi.syncGetStatus();
          if (unmountedRef.current) return;
          if (after.pendingOutboxCount !== pending || after.syncStatus !== before.syncStatus ||
              after.deviceId !== before.deviceId || after.driveFolderId !== before.driveFolderId ||
              after.accountLabel !== before.accountLabel || !after.hasSealedToken) {
            throw new Error('Trạng thái đồng bộ đã thay đổi. Hãy kiểm tra và xác nhận lại.');
          }
          const report = await ashApi.syncResetFromDrive();
          committed = true;
          restoreGuard.commit();
          if (!unmountedRef.current) {
            setLastReport(report);
            setStatusMessage(`Đã tải lại ${formatVi(report.eventsApplied)} sự kiện từ Google Drive`);
          }
          onDataChanged?.('driveReset');
        } finally {
          if (!committed) restoreGuard?.abort();
          resettingFromDriveRef.current = false;
          if (!unmountedRef.current) {
            setIsResettingFromDrive(false);
          }
        }
      } finally {
        if (!unmountedRef.current) {
          await refreshPanelState({ clearError: false });
        }
      }
    });

  const handleLoadRemoteBooks = () =>
    void runBusy('loadRemoteBooks', async () => {
      const list = await ashApi.syncDriveListBooks();
      if (unmountedRef.current) {
        return;
      }
      setRemoteBooks(list);
      setStatusMessage(`Có ${list.length} sách PDF trên Google Drive`);
    });

  const handleUploadSelectedBook = () =>
    void runBusy('uploadBook', async () => {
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
    void runBusy('downloadBook', async () => {
      setActiveDownloadId(book.driveFileId);
      setLastDownloadId(book.driveFileId);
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
    void runBusy('batchUpload', async () => {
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
            failedError = formatRestoreErrorVi(err);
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
        const safeTitle = sanitizeBookLabel(failedBookTitle);
        const sanitizedError = formatRestoreErrorVi(failedError).replace(/\.+$/, '');
        setErrorMessage(
          `Đã dừng tải lên tại "${safeTitle}": ${sanitizedError}. Đã hoàn tất ${formatVi(uploadedCount)}/${formatVi(booksToUpload.length)} cuốn trước khi lỗi.`,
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
    void runBusy('batchDownload', async () => {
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
            failedError = formatRestoreErrorVi(err);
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
        const safeTitle = sanitizeBookLabel(failedBookTitle);
        const sanitizedError = formatRestoreErrorVi(failedError).replace(/\.+$/, '');
        setErrorMessage(
          `Đã dừng tải về tại "${safeTitle}": ${sanitizedError}. Đã giữ nguyên ${formatVi(downloadedCount)}/${formatVi(booksToDownload.length)} cuốn đã tải xong${syncSuffix}.`,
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
    void runBusy('dailyAutoBackup', async () => {
      const outcome = await ashApi.backupRunDailyAutoCheck();
      if (unmountedRef.current) {
        return;
      }
      setAutoBackupOutcome(outcome);
      const autoFileName = extractSafeFileName(
        outcome.backup?.displayName ?? outcome.backup?.archivePath ?? outcome.existingTodayPath,
      );
      setStatusMessage(
        outcome.created
          ? autoFileName
            ? `Đã tạo bản sao lưu hôm nay ${autoFileName} (${outcome.verifiedCount}/7 bản)`
            : `Đã tạo bản sao lưu hôm nay (${outcome.verifiedCount}/7 bản)`
          : `Hôm nay đã có bản sao lưu (${outcome.verifiedCount}/7 bản)`,
      );
      await refreshPanelState();
    });

  const handleExportBackupDialog = () =>
    void runBusy('exportBackupZip', async () => {
      const res = await ashApi.backupExportZipDialog(includePdfsBackup);
      if (unmountedRef.current) {
        return;
      }
      if (!res) {
        setStatusMessage('Đã hủy xuất sao lưu');
        return;
      }
      setDialogBackupResult(res);
      const exportedFileName = resolveExportedFileName(res);
      setStatusMessage(
        exportedFileName
          ? `Đã lưu tệp sao lưu ${exportedFileName} (${formatBytesVi(res.archiveBytes)})`
          : `Đã lưu tệp sao lưu (${formatBytesVi(res.archiveBytes)}). Chưa lấy được tên tệp từ hệ thống.`,
      );
      await refreshPanelState();
    });

  const restoreFocusToTrigger = () => {
    const trigger = restoreTriggerRef.current;
    if (!trigger) {
      return;
    }
    const focusNow = () => {
      if (trigger.isConnected && !trigger.matches(':disabled')) {
        trigger.focus();
      }
    };
    window.setTimeout(focusNow, 0);
  };

  const startPreflightRequest = async (
    loader: () => Promise<RestorePreflightDto | null>,
    opts?: { trigger?: HTMLElement | null; isRecheck?: boolean; internalFileName?: string },
  ) => {
    if (restoreAction.isBusy()) {
      return;
    }
    const op: SyncBusyOp = opts?.internalFileName ? 'preflightInternal' : 'preflightExternal';
    await opAction.run(op, async () => {
      if (opts?.trigger) {
        restoreTriggerRef.current = opts.trigger;
      }
      setIsPreflighting(true);
      if (opts?.internalFileName) {
        setActiveInternalFile(opts.internalFileName);
        setLastInternalFile(opts.internalFileName);
      }
      if (opts?.isRecheck) {
        setPreflightRechecking(true);
      }
      setStatusMessage(null);
      setErrorMessage(null);
      setHasCleanupWarning(false);
      onRestoreRejected?.(null);
      const reqSeq = ++preflightReqSeqRef.current;
      try {
        const dto = await loader();
        if (unmountedRef.current || preflightReqSeqRef.current !== reqSeq) {
          if (dto?.token && typeof ashApi.backupCancelRestorePreflight === 'function') {
            void Promise.resolve(ashApi.backupCancelRestorePreflight(dto.token)).catch(() => {});
          }
          return;
        }
        if (!dto) {
          setStatusMessage('Đã hủy khôi phục sao lưu');
          if (!activePreflightRef.current) {
            restoreFocusToTrigger();
          }
          return;
        }
        setPreflightDialogError(null);
        setPreflightRecheckRequired(false);
        setActivePreflight(dto);
      } catch (err) {
        opAction.resetVisual();
        if (unmountedRef.current || preflightReqSeqRef.current !== reqSeq) {
          return;
        }
        const raw = extractErrorRawString(err);
        if (isStoreLockedError(raw)) {
          onRecoveryRequired?.(raw);
        }
        const formatted = formatRestoreErrorVi(err);
        if (activePreflightRef.current) {
          setPreflightDialogError(formatted);
        } else {
          setErrorMessage(formatted);
        }
      } finally {
        if (!unmountedRef.current) {
          setIsPreflighting(false);
          setPreflightRechecking(false);
          setActiveInternalFile(null);
        }
      }
    });
  };

  const handleRestoreBackupDialog = async (trigger: HTMLButtonElement) => {
    await startPreflightRequest(() => ashApi.backupPreflightZipDialog(), { trigger });
  };

  const handlePreflightInternal = async (fileName: string, trigger: HTMLButtonElement) => {
    await startPreflightRequest(() => ashApi.backupPreflightInternal(fileName), {
      trigger,
      internalFileName: fileName,
    });
  };

  const handleCancelPreflight = () => {
    if (restoreAction.isBusy() || opAction.isBusy()) {
      return;
    }
    const pendingToken = activePreflightRef.current?.token;
    const recheckReason = preflightRecheckRequired ? preflightDialogError : null;
    recheckReasonRef.current = null;
    activePreflightRef.current = null;
    setActivePreflight(null);
    setPreflightDialogError(null);
    setPreflightRecheckRequired(false);
    if (recheckReason) {
      if (onRestoreRejected) {
        onRestoreRejected(recheckReason);
      } else {
        setErrorMessage(recheckReason);
      }
    } else {
      setStatusMessage('Đã hủy khôi phục sao lưu');
    }
    if (pendingToken && !restoreAction.isBusy() && typeof ashApi.backupCancelRestorePreflight === 'function') {
      void Promise.resolve(ashApi.backupCancelRestorePreflight(pendingToken)).catch(() => {});
    }
    restoreFocusToTrigger();
  };

  const handleConfirmPreflight = async (overwriteAck: boolean) => {
    const current = activePreflightRef.current;
    if (!current || opAction.isBusy()) {
      return;
    }
    await restoreAction.run(async () => {
      setPreflightDialogError(null);
      setHasCleanupWarning(false);
      onRestoreRejected?.(null);
      let restoreGuard: Awaited<ReturnType<typeof beginStoreRestore>> | null = null;
      let committed = false;
      try {
        restoreGuard = await beginStoreRestore();
        const res = await ashApi.backupConfirmRestore(current.token, overwriteAck);
        committed = true;
        restoreGuard.commit();
        const restoredCounts = res.restoredCounts ?? current.backupCounts;
        const countsSource: RestoreFeedbackState['countsSource'] = res.restoredCounts
          ? 'restoredStore'
          : 'confirmedPreflight';
        const nextFeedback: RestoreFeedbackState = {
          result: res,
          counts: restoredCounts,
          countsSource,
          sourceFileName: extractSafeFileName(current.displayName ?? current.sourceFileName),
          preRestoreBackupFile: extractSafeFileName(res.preRestoreBackupFile),
        };
        const nextStatusMessage = res.recoveredFromLockedStore
          ? `Đã cứu hộ toàn kho thành công (${formatVi(res.restoredFiles)} tệp).`
          : `Đã khôi phục ${formatVi(res.restoredFiles)} tệp.`;
        const nextCleanupWarning = Boolean(res.cleanupWarning);
        if (rescueMode && !res.activeExamSessionId) {
          const handoff: RescueRestoreHandoff = {
            feedback: nextFeedback,
            statusMessage: nextStatusMessage,
            hasCleanupWarning: nextCleanupWarning,
            committedGeneration: getStoreGeneration(),
            claimed: false,
          };
          pendingRescueRestoreHandoff = handoff;
          ownedRescueHandoffRef.current = handoff;
        }
        // Vé đã được tiêu thụ: xóa ref trước onDataChanged để unmount từ Rescue Mode không hủy lại vé vừa confirm.
        activePreflightRef.current = null;
        if (!unmountedRef.current) {
          setActivePreflight(null);
          setPreflightRecheckRequired(false);
          setDialogBackupResult(null);
          setAutoBackupOutcome(null);
          setRestoreFeedback(nextFeedback);
          if (nextCleanupWarning) {
            setHasCleanupWarning(true);
          }
          setStatusMessage(nextStatusMessage);
        }
        onRestoreRejected?.(null);
        onDataChanged?.('restore', res.activeExamSessionId ?? null);
        if (!unmountedRef.current) {
          await refreshPanelState({ clearError: true, rescueOverride: false });
        }
      } catch (err) {
        restoreGuard?.abort();
        restoreAction.resetVisual();
        const raw = extractErrorRawString(err);
        const code = parseRestoreErrorCode(raw);
        const formatted = formatRestoreErrorVi(err);
        if (unmountedRef.current) {
          if (isStoreLockedError(raw)) {
            onRecoveryRequired?.(raw);
          } else if (code === 'live_store_changed_recheck') {
            onRestoreRejected?.(formatted);
          }
          return;
        }
        if (isStoreLockedError(raw)) {
          setActivePreflight(null);
          setPreflightRecheckRequired(false);
          setErrorMessage(formatted);
          onRecoveryRequired?.(raw);
        } else if (code === 'live_store_changed_recheck') {
          if (activePreflightRef.current) {
            setPreflightRecheckRequired(true);
            setPreflightDialogError(formatted);
          } else if (onRestoreRejected) {
            onRestoreRejected(formatted);
          } else {
            setErrorMessage(formatted);
          }
        } else if (code === 'overwrite_ack_required') {
          if (activePreflightRef.current) {
            setPreflightDialogError(formatted);
          } else {
            setErrorMessage(formatted);
          }
        } else {
          setActivePreflight(null);
          setPreflightRecheckRequired(false);
          setErrorMessage(formatted);
          restoreFocusToTrigger();
        }
      } finally {
        if (!committed) restoreGuard?.abort();
      }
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

  const latestBackup = useMemo(
    () => pickLatestVerifiedBackup(verifiedBackups),
    [verifiedBackups],
  );
  const latestBackupIsAutoOnly =
    verifiedBackups.length > 0 && verifiedBackups.every((b) => b.backupKind === 'auto');
  const latestBackupSafeName = extractSafeFileName(latestBackup?.fileName);
  const exportedBackupFileName = dialogBackupResult
    ? resolveExportedFileName(dialogBackupResult)
    : null;
  const autoBackupFileName = autoBackupOutcome
    ? extractSafeFileName(
        autoBackupOutcome.backup?.displayName ??
          autoBackupOutcome.backup?.archivePath ??
          autoBackupOutcome.existingTodayPath,
      )
    : null;

  const visibleSections = rescueMode
    ? syncSections.filter((s) => s.id === 'backup')
    : syncSections;

  const displayOp = opAction.displayKey;
  const displayDownloadId = displayOp === 'downloadBook' ? (activeDownloadId ?? lastDownloadId) : null;
  const displayInternalFile =
    displayOp === 'preflightInternal' ? (activeInternalFile ?? lastInternalFile) : null;
  const isLocalZipBusy = isBusy && (activeOp === 'exportLocalZip' || activeOp === 'importLocalZip');
  const localZipLabel =
    (activeOp ?? lastOp) === 'exportLocalZip'
      ? 'Đang xuất gói đồng bộ (.zip)…'
      : 'Đang nhập gói đồng bộ (.zip)…';
  const isBackupZipBusy =
    (isBusy && (activeOp === 'dailyAutoBackup' || activeOp === 'exportBackupZip')) ||
    (isPreflighting && !activePreflight);
  const backupZipOp = activeOp ?? lastOp;
  const backupZipLabel =
    backupZipOp === 'dailyAutoBackup'
      ? 'Đang tạo bản sao lưu…'
      : backupZipOp === 'exportBackupZip'
        ? 'Đang xuất bản sao lưu (.zip)…'
        : 'Đang kiểm tra bản sao lưu (.zip)…';
  const showRefreshBusy = useDelayedBusy(loading && !isBusy && !isPreflighting, {
    resetImmediate: Boolean(errorMessage),
  });

  return (
    <div
      data-testid="sync-and-backup-panel"
      className="flex flex-col gap-6"
    >
      {rescueMode && (
        <div
          role="alert"
          data-testid="rescue-mode-banner"
          className="settings-alert"
          data-tone="danger-soft"
        >
          {rescueNotice
            ? formatRestoreErrorVi(rescueNotice, { startupContext: true })
            : 'Kho dữ liệu đang bị khóa để bảo toàn hiện trường. Chỉ cho phép chọn bản sao lưu để cứu hộ toàn kho.'}
        </div>
      )}

      {!rescueMode && (
        <div className="ash-seg-group settings-sync-switch" role="group" aria-label="Tác vụ đồng bộ và sao lưu">
          {visibleSections.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className="ash-seg min-h-touch"
              aria-pressed={section === id}
              aria-controls={`settings-sync-${id}`}
              disabled={(isBusy || isPreflighting || preflightConfirming) && section !== id}
              onClick={() => setSection(id)}
            >
              <Icon size={16} aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      )}

      {hasCleanupWarning && (
        <div
          role="status"
          data-testid="restore-cleanup-warning"
          className="settings-alert"
          data-tone="warn-soft"
        >
          {RESTORE_CLEANUP_WARNING_VI}
        </div>
      )}

      {isPausedAfterRestore && (
        <div
          role="status"
          data-testid="sync-paused-after-restore-banner"
          className="settings-row settings-paused-banner"
        >
          <div className="settings-row-main">
            <div className="settings-row-label">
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
              {...busyButtonProps(displayOp === 'resumeAfterRestore')}
              onClick={handleResumeAfterRestore}
              data-testid="sync-resume-after-restore-btn"
              className="ash-btn"
              data-variant="primary"
            >
              <FolderSync size={16} aria-hidden="true" />
              <span>Tiếp tục từ bản hiện tại</span>
            </button>
            <button
              type="button"
              disabled={
                isBusy || !syncStatus?.oauthConfigured || !syncStatus?.hasSealedToken
              }
              {...busyButtonProps(displayOp === 'resetFromDrive')}
              onClick={e => handleResetFromDrive(e.currentTarget)}
              data-testid="sync-reset-from-drive-btn"
              className="ash-btn"
              data-variant="secondary"
            >
              <RotateCcw size={16} aria-hidden="true" />
              <span>Tải lại từ Drive</span>
            </button>
          </div>
        </div>
      )}

      {statusMessage && (
        <div
          ref={statusMessageRef}
          tabIndex={-1}
          role="status"
          className="settings-alert"
          data-tone="ok"
        >
          {statusMessage}
        </div>
      )}

      {errorMessage && (
        <div
          ref={errorMessageRef}
          tabIndex={-1}
          role="alert"
          className="settings-alert"
          data-tone="danger"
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
            {...busyButtonProps(showRefreshBusy)}
            onClick={() => void refreshPanelState()}
            className="ash-btn"
            data-variant="ghost"
            aria-label="Làm mới trạng thái đồng bộ"
          >
            <RefreshCw size={16} aria-hidden="true" />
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
                  className="settings-status-badge inline-flex items-center gap-1.5 text-label font-medium"
                  data-testid="sync-status-badge"
                  data-tone={syncMeta.tone}
                >
                  <span
                    className="settings-dot"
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
                className="settings-row-desc num"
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
                    className="ash-btn"
                    data-variant="secondary"
                    data-testid="sync-google-cancel-btn"
                    onClick={() => {
                      void ashApi.syncGoogleCancelSignIn(loginAttempt).catch((error) => {
                        if (!unmountedRef.current) setErrorMessage(formatRestoreErrorVi(error));
                      });
                    }}
                  >
                    Hủy chờ đăng nhập
                  </button>
                ) : !isSignedIn ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    {...busyButtonProps(displayOp === 'googleSignIn')}
                    onClick={handleGoogleSignIn}
                    data-testid="sync-google-signin-btn"
                    className="ash-btn"
                    data-variant="primary"
                  >
                    <LogIn size={16} aria-hidden="true" />
                    <span>Đăng nhập Google</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy || isPausedAfterRestore}
                    {...busyButtonProps(displayOp === 'googleSyncNow')}
                    onClick={handleGoogleSyncNow}
                    data-testid="sync-google-run-now-btn"
                    className="ash-btn"
                    data-variant="primary"
                  >
                    <Cloud size={16} aria-hidden="true" />
                    <span>Đồng bộ ngay</span>
                  </button>
                )}
                {Boolean(syncStatus?.hasSealedToken) && (
                  <button
                    type="button"
                    disabled={isBusy}
                    {...busyButtonProps(displayOp === 'googleSignOut')}
                    onClick={handleGoogleSignOut}
                    data-testid="sync-google-signout-btn"
                    className="ash-btn"
                    data-variant="ghost"
                  >
                    <LogOut size={16} aria-hidden="true" />
                    <span>Đăng xuất</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {!canSignInCloud && (
            <details className="settings-details">
              <summary>
                <span>Chưa bật OAuth Google Drive · Xem cách cấu hình</span>
                <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
              </summary>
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
              data-tone="ok"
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
                  {...busyButtonProps(displayOp === 'loadRemoteBooks')}
                  onClick={handleLoadRemoteBooks}
                  data-testid="sync-drive-list-books-btn"
                  className="ash-btn"
                  data-variant="secondary"
                >
                  <RefreshCw size={16} aria-hidden="true" />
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
                    {...busyButtonProps(displayOp === 'uploadBook')}
                    onClick={handleUploadSelectedBook}
                    data-testid="sync-drive-upload-book-btn"
                    className="ash-btn shrink-0"
                    data-variant="secondary"
                  >
                    <Upload size={16} aria-hidden="true" />
                    <span>Tải lên Drive</span>
                  </button>
                </div>
              )}

              {bookTransferProgress && (
                <div
                  data-testid="drive-transfer-progress"
                  className="settings-subpanel settings-subpanel--recessed mt-2 flex w-full flex-col gap-2 rounded-lg border p-3 text-body"
                >
                  {bookTransferProgress.isBatch && (
                    <label className="flex w-full flex-col gap-1 text-label">
                      <span className="num">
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
                  <label className="flex w-full flex-col gap-1 text-body">
                    <span className="truncate num">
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
                        <span className="settings-tone-warn text-label">
                          Đang dừng sau khi hoàn tất cuốn hiện tại...
                        </span>
                      ) : (
                        <span className="settings-tone-muted text-label">
                          Đang xử lý tuần tự từng cuốn để bảo toàn dữ liệu.
                        </span>
                      )}
                      <button
                        type="button"
                        disabled={bookTransferProgress.cancelling}
                        onClick={handleRequestCancelBatch}
                        data-testid="sync-drive-batch-cancel-btn"
                        className="ash-btn min-h-touch"
                        data-variant="secondary"
                      >
                        <PauseCircle size={16} aria-hidden="true" />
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
                      className="settings-subpanel rounded-lg border px-3 py-2 text-label"
                      data-tone="ok"
                    >
                      {remoteBooks.length === 0 && localBooks.filter((b) => b.fileSizeBytes > 0).length === 0
                        ? 'Chưa có tệp PDF nào trên máy hoặc trên Drive'
                        : 'Tất cả sách PDF đã đồng bộ đầy đủ giữa thiết bị này và Google Drive.'}
                    </div>
                  ) : null}

                  {missingOnDrive.length > 0 && (
                    <div
                      data-testid="drive-missing-on-drive"
                      className="settings-subpanel flex flex-col gap-2 rounded-lg border p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="settings-subpanel-title text-body font-semibold num">
                          Thiếu trên Drive ({formatVi(missingOnDrive.length)})
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          {...busyButtonProps(displayOp === 'batchUpload')}
                          onClick={() => handleBatchUploadMissing(missingOnDrive)}
                          data-testid="sync-drive-upload-missing-btn"
                          className="ash-btn min-h-touch"
                          data-variant="secondary"
                        >
                          <Upload size={16} aria-hidden="true" />
                          <span>Tải lên tất cả sách thiếu ({formatVi(missingOnDrive.length)})</span>
                        </button>
                      </div>
                      {missingOnDrive.map((book) => (
                        <div
                          key={book.id}
                          className="settings-subpanel-item flex flex-wrap items-center justify-between gap-2 border-t pt-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-body font-medium">{book.title}</div>
                            <div className="settings-row-meta num">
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
                      className="settings-subpanel flex flex-col gap-2 rounded-lg border p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="settings-subpanel-title text-body font-semibold num">
                          Thiếu trên thiết bị này ({formatVi(missingLocally.length)})
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          {...busyButtonProps(displayOp === 'batchDownload')}
                          onClick={() => handleBatchDownloadMissing(missingLocally)}
                          data-testid="sync-drive-download-missing-btn"
                          className="ash-btn min-h-touch"
                          data-variant="secondary"
                        >
                          <Download size={16} aria-hidden="true" />
                          <span>Tải về tất cả sách thiếu ({formatVi(missingLocally.length)})</span>
                        </button>
                      </div>
                      {missingLocally.map((rb) => (
                        <div
                          key={rb.driveFileId}
                          className="settings-subpanel-item flex flex-wrap items-center justify-between gap-2 border-t pt-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-body font-medium">{rb.name}</div>
                            <div className="settings-row-meta num">
                              {formatBytesVi(rb.sizeBytes)} · Chưa có tệp PDF trên máy
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isBusy}
                            {...busyButtonProps(displayDownloadId === rb.driveFileId)}
                            onClick={() => handleDownloadRemoteBook(rb)}
                            data-testid={`sync-drive-download-${rb.driveFileId}`}
                            className="ash-btn min-h-touch"
                            data-variant="secondary"
                          >
                            <Download size={16} aria-hidden="true" />
                            <span>Tải về</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {syncedRemoteBooks.length > 0 && (
                    <details
                      data-testid="drive-synced-books"
                      className="settings-subpanel rounded-lg border p-3"
                    >
                      <summary
                        className="settings-subpanel-summary flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-body font-semibold num md:min-h-8 [&::-webkit-details-marker]:hidden"
                      >
                        <span>Đã có trên cả máy và Drive ({formatVi(syncedRemoteBooks.length)})</span>
                        <span className="settings-tone-muted inline-flex items-center gap-1.5 font-normal">
                          <span>Chạm để xem</span>
                          <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
                        </span>
                      </summary>
                      <div className="mt-2 flex flex-col gap-2">
                        {syncedRemoteBooks.map((rb) => (
                          <div
                            key={rb.driveFileId}
                            className="settings-subpanel-item flex flex-wrap items-center justify-between gap-2 border-t pt-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-body font-medium">{rb.name}</div>
                              <div className="settings-row-meta num">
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
                <span data-testid="sync-pending-outbox" className="num">
                  {formatVi(syncStatus?.pendingOutboxCount ?? 0)}
                </span>{' '}
                thay đổi chờ ·{' '}
                <span className="num">{formatVi(syncStatus?.appliedEventsCount ?? 0)}</span>{' '}
                đã hợp nhất
              </div>
            </div>

            <div className="settings-row-actions">
              <button
                type="button"
                disabled={isBusy}
                {...busyButtonProps(displayOp === 'exportLocalZip')}
                onClick={handleExportLocalSyncZip}
                data-testid="sync-export-local-btn"
                className="ash-btn"
                data-variant="secondary"
              >
                <Upload size={16} aria-hidden="true" />
                <span>Xuất gói .zip</span>
              </button>
              <button
                type="button"
                disabled={isBusy}
                {...busyButtonProps(displayOp === 'importLocalZip')}
                onClick={handleImportLocalSyncZip}
                data-testid="sync-import-local-btn"
                className="ash-btn"
                data-variant="secondary"
              >
                <Download size={16} aria-hidden="true" />
                <span>Nhập gói .zip</span>
              </button>
            </div>
          </div>

          <InlineStatus
            busy={isLocalZipBusy}
            busyLabel={localZipLabel}
            progress
            progressLabel={localZipLabel}
            resetImmediate={Boolean(errorMessage)}
            testId="sync-local-zip-progress"
          />

          {localExportResult && (
            <div className="settings-inline-note break-all">
              <span className="font-mono">{localExportResult.archivePath}</span> ·{' '}
              <span className="num">{formatBytesVi(localExportResult.archiveBytes)}</span>
            </div>
          )}

          {applyReport && (
            <div
              className="settings-inline-note"
              data-testid="sync-apply-report"
              data-tone="ok"
            >
              Hợp nhất: {formatVi(applyReport.envelopesProcessed)} gói · +{formatVi(applyReport.eventsApplied)} áp dụng
              <ApplyDetails report={applyReport} />
            </div>
          )}
        </div>
      </section>

      {/* 3. Daily Auto-Backup */}
      <section id="settings-sync-backup" hidden={!rescueMode && section !== 'backup'} className="settings-section" aria-label="Sao lưu dữ liệu">
        <h2 className="settings-section-title">Sao lưu</h2>

        <div className="settings-group">
          <div className="settings-row" data-testid="backup-latest-summary">
            <div className="settings-row-main">
              <div className="flex flex-wrap items-center gap-2">
                <span className="settings-row-label">Sao lưu gần nhất</span>
                {latestBackup && (
                  <span className="settings-kind-tag" data-testid="backup-latest-kind">
                    {formatBackupKindVi(latestBackup.backupKind)}
                  </span>
                )}
              </div>
              {loading && !backupListError && verifiedBackups.length === 0 ? (
                <div className="settings-row-desc">Đang kiểm tra bản sao lưu trên máy…</div>
              ) : backupListError ? (
                <div className="settings-row-desc">Không đọc được danh sách sao lưu nội bộ</div>
              ) : latestBackup ? (
                <>
                  <div className="settings-row-desc num" data-testid="backup-latest-time">
                    {formatBackupTimestampVi(latestBackup.createdAtUtc)}
                    {' · '}
                    {formatBytesVi(latestBackup.archiveBytes)}
                    {' · '}
                    {latestBackup.includesPdfs ? 'Gồm PDF' : 'Chỉ dữ liệu'}
                  </div>
                  <div className="settings-row-meta" data-testid="backup-latest-source">
                    {latestBackupIsAutoOnly
                      ? 'Chỉ tính bản tự động trên máy'
                      : 'Chỉ tính bản nội bộ trên máy'}
                    {latestBackupSafeName && (
                      <>
                        {' · '}
                        <span className="font-mono">{latestBackupSafeName}</span>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <div className="settings-row-desc">
                  Chưa có bản sao lưu nội bộ trên máy
                </div>
              )}
            </div>
          </div>

          {!rescueMode && (
            <>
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
                    disabled={isBusy || isPreflighting || preflightConfirming}
                    {...busyButtonProps(displayOp === 'dailyAutoBackup')}
                    onClick={handleRunDailyAutoBackupCheck}
                    data-testid="backup-daily-check-btn"
                    className="ash-btn"
                    data-variant="secondary"
                  >
                    <Archive size={16} aria-hidden="true" />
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
                  <label className="inline-flex min-h-touch min-w-12 cursor-pointer items-center justify-center gap-2 text-label">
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
                    disabled={isBusy || isPreflighting || preflightConfirming}
                    {...busyButtonProps(displayOp === 'exportBackupZip')}
                    onClick={handleExportBackupDialog}
                    data-testid="backup-export-dialog-btn"
                    className="ash-btn"
                    data-variant="secondary"
                  >
                    <Upload size={16} aria-hidden="true" /> Xuất bản sao…
                  </button>
                </div>
              </div>
            </>
          )}

          <div className="settings-row">
            <div className="settings-row-main">
              <div className="settings-row-label">Khôi phục từ tệp ZIP</div>
              <div className="settings-row-desc">Kiểm tra đối chiếu nội dung trước khi thay thế dữ liệu trên máy.</div>
            </div>
            <button
              type="button"
              disabled={isBusy || isPreflighting || preflightConfirming}
              {...busyButtonProps(displayOp === 'preflightExternal')}
              onClick={e => void handleRestoreBackupDialog(e.currentTarget)}
              data-testid="backup-restore-dialog-btn"
              className="ash-btn min-h-touch"
              data-variant="secondary"
            >
              <RotateCcw size={16} aria-hidden="true" /> Khôi phục…
            </button>
          </div>

          <InlineStatus
            busy={isBackupZipBusy}
            busyLabel={backupZipLabel}
            progress
            progressLabel={backupZipLabel}
            reserveSpace
            reserveLabel="Đang kiểm tra bản sao lưu (.zip)…"
            resetImmediate={Boolean(errorMessage)}
            testId="backup-zip-progress"
          />

          {autoBackupOutcome && (
            <div className="settings-inline-note" data-testid="backup-auto-result">
              {autoBackupOutcome.created
                ? `Hôm nay: ${formatVi(autoBackupOutcome.verifiedCount)}/7 bản tự động được giữ`
                : `Hôm nay đã có bản tự động (${formatVi(autoBackupOutcome.verifiedCount)}/7 bản)`}
              {autoBackupFileName && (
                <>
                  {' · '}
                  <span className="font-mono">{autoBackupFileName}</span>
                </>
              )}
            </div>
          )}

          {dialogBackupResult && (
            <div className="settings-inline-note" data-testid="backup-export-result">
              <div className="settings-row-label">
                {exportedBackupFileName
                  ? 'Đã xuất bản sao thủ công'
                  : 'Đã xuất bản sao thủ công (chưa lấy được tên tệp)'}
              </div>
              <div className="settings-row-desc mt-1">
                {exportedBackupFileName ? (
                  <>
                    Tệp đã lưu:{' '}
                    <span
                      className="font-mono"
                      data-testid="backup-export-filename"
                    >
                      {exportedBackupFileName}
                    </span>
                  </>
                ) : (
                  <span data-testid="backup-export-filename-missing">
                    Hệ thống không trả về tên tệp đã lưu.
                  </span>
                )}
              </div>
              <div className="settings-row-meta mt-1 num">
                {formatBytesVi(dialogBackupResult.archiveBytes)}
                {' · '}
                {formatVi(dialogBackupResult.fileCount)} tệp
                {' · '}
                {dialogBackupResult.includesPdfs ? 'Gồm PDF' : 'Chỉ dữ liệu'}
              </div>
            </div>
          )}

          {restoreFeedback && (
            <div className="settings-inline-note" data-testid="backup-restore-result">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="settings-row-label">
                  {restoreFeedback.result.recoveredFromLockedStore
                    ? 'Kết quả cứu hộ toàn kho'
                    : 'Kết quả khôi phục'}
                </span>
                <span className="settings-row-meta num">
                  {formatVi(restoreFeedback.result.restoredFiles)} tệp
                  {restoreFeedback.result.restoredPdfs > 0
                    ? ` (${formatVi(restoreFeedback.result.restoredPdfs)} PDF)`
                    : ''}
                </span>
              </div>
              <div className="settings-row-meta mt-1" data-testid="backup-restore-counts-source">
                {restoreFeedback.countsSource === 'restoredStore'
                  ? 'Số liệu đếm trực tiếp từ kho vừa khôi phục'
                  : 'Số liệu theo bảng đối chiếu đã xác nhận'}
                {restoreFeedback.sourceFileName && (
                  <>
                    {' · Nguồn: '}
                    <span
                      className="font-mono"
                      data-testid="backup-restore-source-file"
                    >
                      {restoreFeedback.sourceFileName}
                    </span>
                  </>
                )}
              </div>
              <dl
                className="mt-2 flex flex-wrap gap-x-6 gap-y-2"
                data-testid="backup-restore-counts"
              >
                <div className="min-w-0">
                  <dt className="settings-row-meta">Câu hỏi</dt>
                  <dd className="settings-row-label m-0 font-semibold num">
                    {formatVi(restoreFeedback.counts.questionCount)}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="settings-row-meta">Thẻ ghi nhớ</dt>
                  <dd className="settings-row-label m-0 font-semibold num">
                    {formatVi(restoreFeedback.counts.flashcardCount)}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="settings-row-meta">Lượt ôn FSRS-5</dt>
                  <dd className="settings-row-label m-0 font-semibold num">
                    {formatVi(restoreFeedback.counts.srsReviewCount)}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="settings-row-meta">Giáo trình PDF</dt>
                  <dd className="settings-row-label m-0 font-semibold num">
                    {formatVi(restoreFeedback.counts.bookCount)}
                  </dd>
                </div>
              </dl>
              {restoreFeedback.preRestoreBackupFile && (
                <div className="settings-row-desc mt-2" data-testid="backup-restore-safety-file">
                  Bản bảo hiểm trước khôi phục:{' '}
                  <span className="font-mono">
                    {restoreFeedback.preRestoreBackupFile}
                  </span>
                </div>
              )}
            </div>
          )}

          {backupListError && (
            <div
              role="alert"
              data-testid="backup-list-error"
              className="settings-alert"
              data-tone="warn"
            >
              Không tải được danh sách sao lưu nội bộ ({backupListError}). Bạn vẫn có thể chọn tệp ZIP ngoài ở trên.
            </div>
          )}

          <div
            data-testid="verified-backups-list"
            className="settings-subpanel-item border-t"
          >
            {verifiedBackups.length === 0 ? (
              <div className="settings-row">
                <div className="settings-row-desc">Chưa có bản sao lưu nào</div>
              </div>
            ) : (
              verifiedBackups.map((entry) => (
                <div key={entry.fileName} className="settings-row">
                  <div className="settings-row-main">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="settings-row-label">
                        {formatBackupTimestampVi(entry.createdAtUtc)}
                      </span>
                      <span
                        data-testid={`backup-kind-${entry.fileName}`}
                        className="settings-kind-tag"
                      >
                        {formatBackupKindVi(entry.backupKind)}
                      </span>
                    </div>
                    <div className="settings-row-meta font-mono truncate" title={entry.fileName}>
                      {entry.fileName}
                    </div>
                  </div>
                  <div className="settings-row-actions flex items-center gap-3">
                    <div className="settings-row-meta text-right num">
                      {formatBytesVi(entry.archiveBytes)} ·{' '}
                      {entry.includesPdfs ? 'Gồm PDF' : 'Chỉ dữ liệu'}
                    </div>
                    <button
                      type="button"
                      data-testid={`backup-restore-internal-${entry.fileName}`}
                      disabled={isBusy || isPreflighting || preflightConfirming}
                      {...busyButtonProps(displayInternalFile === entry.fileName)}
                      onClick={(e) => void handlePreflightInternal(entry.fileName, e.currentTarget)}
                      className="ash-btn min-h-touch"
                      data-variant="secondary"
                    >
                      <RotateCcw size={16} aria-hidden="true" />
                      <span>Khôi phục</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {isResettingFromDrive && (
        <dialog
          ref={resetProgressDialogRef}
          data-testid="sync-reset-progress-dialog"
          data-blocking-progress=""
          className="ash-confirm"
          role="alertdialog"
          aria-modal="true"
          aria-busy="true"
          aria-labelledby={resetProgressTitleId}
          aria-describedby={resetProgressDescId}
          onCancel={(e) => {
            e.preventDefault();
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Escape') {
              e.preventDefault();
            }
          }}
        >
          <h2 id={resetProgressTitleId} tabIndex={-1} data-initial-focus>
            Đang tải lại từ Google Drive
          </h2>
          <p id={resetProgressDescId} role="status" aria-live="polite" aria-atomic="true">
            Đang tải lại dữ liệu từ Google Drive. Việc này có thể mất vài phút nếu mạng chậm. Hãy giữ ứng dụng mở.
          </p>
        </dialog>
      )}

      <RestorePreflightDialog
        preflight={activePreflight}
        confirming={preflightConfirming}
        rechecking={preflightRechecking}
        confirmError={preflightDialogError}
        recheckRequired={preflightRecheckRequired}
        onConfirm={(ack) => void handleConfirmPreflight(ack)}
        onCancel={handleCancelPreflight}
        onRecheckInternal={(fileName) =>
          void startPreflightRequest(() => ashApi.backupPreflightInternal(fileName), {
            isRecheck: true,
            internalFileName: fileName,
          })
        }
        onRepickExternal={() =>
          void startPreflightRequest(() => ashApi.backupPreflightZipDialog(), {
            isRecheck: true,
          })
        }
      />
    </div>
  );
}
