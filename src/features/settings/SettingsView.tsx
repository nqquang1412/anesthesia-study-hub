import {
  FileUp,
  FolderOpen,
  Moon,
  RefreshCw,
  Sun,
} from 'lucide-react';
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  normalizeUiFontScale,
  UI_FONT_SCALE_DEFAULT,
  UI_FONT_SCALE_PRESETS,
  UiPrefsContext,
} from '../../lib/uiPrefs';
import {
  extractErrorRawString,
  formatImportErrorVi,
  formatRestoreErrorVi,
} from '../../lib/restoreErrors';
import {
  createStoreWriter, getStoreGeneration, isStoreGenerationCurrent, STORE_CHANGED_MESSAGE, subscribeStoreGeneration,
} from '../../lib/storeGeneration';
import { useBusyAction, useDelayedBusy } from '../../lib/useDelayedBusy';
import { ProgressBar } from '../../components/ProgressBar';
import { useConfirm } from '../../components/ConfirmDialog';
import type { SurfaceMode } from '../../app/AppShell';
import { READING_FONT } from '../../lib/readingFont';
import {
  ashApi,
  type ImportSummary,
  type KnowledgeIndexStats,
  type PdfMemoryStats,
  type QBankStats,
  type SpikeRuntimeInfo,
} from '../../lib/tauriApi';
import { BuiltinQBankRow } from './BuiltinQBankRow';
import { formatVi } from './formatVi';
import { SyncAndBackupPanel } from './SyncAndBackupPanel';
import { Radio, RadioGroup } from '../../components/RadioGroup';

export type SettingsTab = 'general' | 'content' | 'sync' | 'diagnostics';

export interface SettingsViewProps {
  inDialog?: boolean;
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  surfaceMode?: SurfaceMode;
  onSurfaceModeChange?: (mode: SurfaceMode) => void;
  serifReading?: boolean;
  onToggleSerif?: () => void;
  uiFontScale?: number;
  onUiFontScaleChange?: (scale: number) => void;
  initialTab?: SettingsTab;
  settingsTabSeq?: number;
  onTabChange?: (tab: SettingsTab) => void;
  rescueMode?: boolean;
  rescueNotice?: string | null;
  onDataChanged?: (cause?: 'restore' | 'driveReset' | 'qbank', activeExamSessionId?: string | null) => void;
  onRecoveryRequired?: (errorMessage: string) => void;
  onRestoreRejected?: (errorMessage: string | null) => void;
}

const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: 'general', label: 'Chung' },
  { id: 'content', label: 'Bộ câu hỏi' },
  { id: 'sync', label: 'Đồng bộ & Sao lưu' },
  { id: 'diagnostics', label: 'Chẩn đoán' },
];

// Đánh dấu phía còn tab bị khuất để CSS làm mờ đúng mép đó.
function markHiddenTabs(list: HTMLElement) {
  const start = list.scrollLeft > 1;
  const end = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
  if (start || end) list.dataset.more = start && end ? 'both' : start ? 'start' : 'end';
  else delete list.dataset.more;
}

// Chỉ cuộn hàng tab. scrollIntoView có thể kéo cả trang theo chiều dọc.
function revealTab(list: HTMLElement, tab = list.querySelector<HTMLElement>('[aria-selected="true"]')) {
  if (tab) list.scrollLeft = tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2;
  markHiddenTabs(list);
}

// Rời Cài đặt không hủy giao dịch Rust. Màn hình mở lại theo dõi đúng lượt đang chạy.
async function importBuiltin() {
  const started = performance.now();
  const writeStore = createStoreWriter();
  try {
    const summary = await writeStore(() => ashApi.gmhsImportBuiltinQBank());
    return { summary, elapsed: performance.now() - started };
  } catch (error) {
    return { error: extractErrorRawString(error) };
  }
}
let builtinInFlight: ReturnType<typeof importBuiltin> | null = null;

export function SettingsView({
  inDialog = false,
  theme = 'dark',
  onToggleTheme,
  surfaceMode = 'hybrid',
  onSurfaceModeChange,
  serifReading = false,
  onToggleSerif,
  uiFontScale,
  onUiFontScaleChange,
  initialTab = 'general',
  settingsTabSeq = 0,
  onTabChange,
  rescueMode = false,
  rescueNotice = null,
  onDataChanged,
  onRecoveryRequired,
  onRestoreRejected,
}: SettingsViewProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(() => (rescueMode ? 'sync' : initialTab));
  const [restoreRejectedMessage, setRestoreRejectedMessage] = useState<string | null>(null);
  const confirm = useConfirm();
  const [resettingPrefs, setResettingPrefs] = useState(false);
  const resettingPrefsRef = useRef(false);
  const [resetPrefsError, setResetPrefsError] = useState<string | null>(null);
  const [resetPrefsSuccess, setResetPrefsSuccess] = useState<string | null>(null);
  const [pendingResetFocus, setPendingResetFocus] = useState<'success' | 'retry' | null>(null);
  const resetPrefsBtnRef = useRef<HTMLButtonElement>(null);
  const displayHeadingRef = useRef<HTMLHeadingElement>(null);
  const prefs = useContext(UiPrefsContext);
  const shortcuts = prefs?.singleKeyShortcuts ?? true;
  const fontScale = normalizeUiFontScale(uiFontScale ?? prefs?.uiFontScale ?? UI_FONT_SCALE_DEFAULT);

  useEffect(() => {
    if (!prefs?.corruptBlocked) {
      setResetPrefsError(null);
    }
  }, [prefs?.corruptBlocked]);

  useLayoutEffect(() => {
    if (pendingResetFocus === 'success') {
      setPendingResetFocus(null);
      const target =
        displayHeadingRef.current ??
        tabListRef.current?.querySelector<HTMLElement>('[aria-selected="true"]') ??
        null;
      target?.focus({ preventScroll: true });
    } else if (pendingResetFocus === 'retry') {
      setPendingResetFocus(null);
      resetPrefsBtnRef.current?.focus({ preventScroll: true });
    }
  }, [pendingResetFocus]);

  useEffect(() => setActiveTab(rescueMode ? 'sync' : initialTab), [initialTab, settingsTabSeq, rescueMode]);

  const tabListRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (tabListRef.current) revealTab(tabListRef.current);
  }, [activeTab]);
  useLayoutEffect(() => {
    const list = tabListRef.current;
    if (!list || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => revealTab(list));
    observer.observe(list);
    // Chữ phóng to làm tab rộng ra trong khi bề rộng hàng không đổi.
    for (const tab of list.children) observer.observe(tab);
    return () => observer.disconnect();
  }, []);

  const [runtimeInfo, setRuntimeInfo] = useState<SpikeRuntimeInfo | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  const [pdfMetrics, setPdfMetrics] = useState<PdfMemoryStats>({
    open_doc_count: 0,
    tile_cache_bytes: 0,
    tile_cache_entries: 0,
  });
  const [knowledgeStats, setKnowledgeStats] = useState<KnowledgeIndexStats | null>(null);
  const [bookCount, setBookCount] = useState<number | null>(null);
  const [backupCount, setBackupCount] = useState<number | null>(null);

  const [importStatus, setImportStatus] = useState<string>('Sẵn sàng');
  const [importError, setImportError] = useState<string | null>(null);
  const [importFailed, setImportFailed] = useState(false);
  const [builtinJob, setBuiltinJob] = useState(builtinInFlight);
  const [builtinRevision, setBuiltinRevision] = useState(0);
  const [builtinAvailable, setBuiltinAvailable] = useState(false);
  const importStatusRef = useRef<HTMLDivElement>(null);
  const resetImportBusy = Boolean(importError) || importFailed;
  const manualImportAction = useBusyAction<'pickZip' | 'importZip' | 'androidZip'>({
    resetImmediate: resetImportBusy,
  });
  const isBusy = manualImportAction.pending || builtinJob !== null;
  const showBuiltinBusy = useDelayedBusy(builtinJob !== null, { resetImmediate: resetImportBusy });
  const showImportBusy = manualImportAction.showBusy || showBuiltinBusy;
  const displayImportOp = manualImportAction.displayKey ?? (showBuiltinBusy ? 'builtin' : null);

  const [{ path: gmhsZipPath, generation: zipGeneration }, setGmhsZip] = useState(
    () => ({ path: '', generation: getStoreGeneration() }),
  );
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
  const [importMs, setImportMs] = useState<number | null>(null);
  const [qbankStats, setQbankStats] = useState<QBankStats | null>(null);
  const [qbankStatsError, setQbankStatsError] = useState<string | null>(null);
  const showQbankStatsWait = useDelayedBusy(!qbankStats && qbankStatsError === null, {
    resetImmediate: qbankStatsError !== null,
  });

  const unmountedRef = useRef<boolean>(false);
  const loadSeqRef = useRef({
    metrics: 0,
    knowledge: 0,
    qbank: 0,
    books: 0,
    backups: 0,
    runtime: 0,
  });
  const refreshMetrics = useCallback(() => {
    const seq = ++loadSeqRef.current.metrics;
    ashApi
      .spikeGetPdfMetrics()
      .then((m) => {
        if (!unmountedRef.current && loadSeqRef.current.metrics === seq) {
          setPdfMetrics(m);
        }
      })
      .catch(() => {});
  }, []);

  const refreshKnowledgeStats = useCallback(() => {
    const seq = ++loadSeqRef.current.knowledge;
    ashApi
      .knowledgeGetStats()
      .then((stats) => {
        if (!unmountedRef.current && loadSeqRef.current.knowledge === seq) {
          setKnowledgeStats(stats);
        }
      })
      .catch(() => {});
  }, []);

  const refreshQBankStats = useCallback(() => {
    const seq = ++loadSeqRef.current.qbank;
    // Sau khi nhập, số liệu cũ không còn phản ánh bộ câu hỏi hiện tại.
    setQbankStats(null);
    setQbankStatsError(null);
    ashApi
      .qbankGetStats()
      .then((stats) => {
        if (unmountedRef.current || loadSeqRef.current.qbank !== seq) {
          return;
        }
        setQbankStats(stats);
        setQbankStatsError(null);
      })
      .catch((err) => {
        if (unmountedRef.current || loadSeqRef.current.qbank !== seq) {
          return;
        }
        setQbankStatsError(formatRestoreErrorVi(err));
      });
  }, []);

  const refreshSummaryCounts = useCallback(() => {
    if (typeof ashApi.libraryListBooks === 'function') {
      const seq = ++loadSeqRef.current.books;
      ashApi
        .libraryListBooks()
        .then((books) => {
          if (!unmountedRef.current && loadSeqRef.current.books === seq) {
            setBookCount(books.length);
          }
        })
        .catch(() => {});
    }
    if (typeof ashApi.backupListVerified === 'function') {
      const seq = ++loadSeqRef.current.backups;
      ashApi
        .backupListVerified()
        .then((list) => {
          if (!unmountedRef.current && loadSeqRef.current.backups === seq) {
            setBackupCount(list.length);
          }
        })
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    const runtimeSeq = ++loadSeqRef.current.runtime;
    ashApi
      .spikeGetRuntimeInfo()
      .then((info) => {
        if (!unmountedRef.current && loadSeqRef.current.runtime === runtimeSeq) {
          setRuntimeInfo(info);
        }
      })
      .catch((err) => {
        if (!unmountedRef.current && loadSeqRef.current.runtime === runtimeSeq) {
          setRuntimeError(formatRestoreErrorVi(err));
        }
      });

    if (!rescueMode) {
      refreshMetrics();
      refreshQBankStats();
      refreshKnowledgeStats();
      refreshSummaryCounts();
    }
    return () => {
      unmountedRef.current = true;
    };
  }, [rescueMode, refreshMetrics, refreshQBankStats, refreshKnowledgeStats, refreshSummaryCounts]);

  useEffect(() => {
    return subscribeStoreGeneration(() => {
      if (builtinInFlight && !unmountedRef.current) {
        setBuiltinJob(null);
        setImportError(STORE_CHANGED_MESSAGE);
      }
      builtinInFlight = null;
    });
  }, []);

  const handleBuiltinImport = () => {
    if (manualImportAction.isBusy() || builtinInFlight || builtinJob) return;
    setImportError(null);
    setImportFailed(false);
    setImportSummary(null);
    importStatusRef.current?.focus({ preventScroll: true });
    // Báo cho App đúng một lần, kể cả khi Cài đặt đã đóng trước khi IPC hoàn tất.
    const job = importBuiltin().then(result => {
      if (result.summary) onDataChanged?.('qbank');
      return result;
    }).finally(() => { if (builtinInFlight === job) builtinInFlight = null; });
    builtinInFlight = job;
    setBuiltinJob(job);
  };

  useEffect(() => {
    if (!builtinJob) return;
    let current = true;
    void builtinJob.then(({ summary, elapsed, error }) => {
      if (!current) return;
      setBuiltinJob(null);
      setBuiltinRevision((value) => value + 1);
      if (summary) {
        setImportFailed(false);
        setImportSummary(summary);
        setImportMs(elapsed);
        const count = summary.newCount + summary.changedCount + summary.unchangedCount;
        setImportStatus(summary.replay
          ? 'Bộ câu hỏi đi kèm đã có trên máy.'
          : `Đã nạp ${formatVi(count)} câu từ gói đi kèm.`);
      } else {
        setImportFailed(true);
        setImportStatus(formatImportErrorVi(error, 'builtin'));
      }
      refreshQBankStats();
      refreshKnowledgeStats();
    });
    return () => { current = false; };
  }, [builtinJob, refreshKnowledgeStats, refreshQBankStats]);

  const runBusyAction = async (
    op: 'pickZip' | 'importZip' | 'androidZip',
    action: () => Promise<void>,
  ) => {
    if (builtinInFlight || builtinJob) {
      return;
    }
    await manualImportAction.run(op, async () => {
      setImportFailed(false);
      await action();
    });
  };

  const handlePickGmhsPath = async () =>
    runBusyAction('pickZip', async () => {
      setImportError(null);
      setImportSummary(null);
      try {
        const generation = getStoreGeneration();
        const path = await ashApi.qbankPickGmhsZipWindows();
        if (path !== null) {
          if (!isStoreGenerationCurrent(generation)) {
            manualImportAction.resetVisual();
            setImportError(`${STORE_CHANGED_MESSAGE} Hãy chọn lại tệp ZIP.`);
            return;
          }
          setGmhsZip({ path, generation });
          setImportStatus('Đã chọn tệp. Nhấn Nhập gói để tiếp tục.');
        } else {
          setImportStatus('Đã hủy chọn tệp.');
        }
      } catch (err) {
        manualImportAction.resetVisual();
        setImportError(formatImportErrorVi(err, 'gmhs'));
      }
    });

  const completeZipImport = (summary: ImportSummary, started: number) => {
    const elapsed = performance.now() - started;
    onDataChanged?.('qbank');
    if (unmountedRef.current) return;
    setImportSummary(summary);
    setImportMs(elapsed);
    setImportStatus(
      `Đã nhập ${summary.catalogId} v${summary.catalogVersion} trong ${formatVi(elapsed, 1)} ms`,
    );
    setBuiltinRevision((value) => value + 1);
    refreshQBankStats();
    refreshKnowledgeStats();
  };

  const handleImportGmhsPath = async () =>
    runBusyAction('importZip', async () => {
      setImportError(null);
      const trimmed = gmhsZipPath.trim();
      if (!trimmed) {
        manualImportAction.resetVisual();
        setImportError('Chưa có đường dẫn. Hãy chọn tệp ZIP của bộ câu hỏi GMHS.');
        return;
      }
      setImportSummary(null);
      setImportStatus('Đang nhập bộ đề GMHS...');
      const started = performance.now();
      try {
        const writeStore = createStoreWriter(zipGeneration);
        const summary = await writeStore(() => ashApi.qbankImportGmhsZip(trimmed));
        completeZipImport(summary, started);
      } catch (err) {
        manualImportAction.resetVisual();
        setImportError(isStoreGenerationCurrent(zipGeneration)
          ? formatImportErrorVi(err, 'gmhs')
          : `${STORE_CHANGED_MESSAGE} Hãy chọn lại tệp ZIP.`);
      }
    });

  const handleAndroidSafImportGmhs = async () =>
    runBusyAction('androidZip', async () => {
      setImportError(null);
      setImportSummary(null);
      setImportStatus('Đang mở chọn tệp bộ đề...');
      const started = performance.now();
      try {
        const writeStore = createStoreWriter();
        const summary = await writeStore(() => ashApi.qbankPickAndImportGmhsZipAndroid());
        completeZipImport(summary, started);
      } catch (err) {
        const message = extractErrorRawString(err).replace(/^plugin invoke failed:\s*/i, '');
        if (/^Người dùng đã hủy chọn tệp ZIP[.!]?$/i.test(message)) {
          setImportStatus('Đã hủy chọn tệp.');
        } else {
          manualImportAction.resetVisual();
          setImportError(formatImportErrorVi(message, 'gmhs'));
        }
      }
    });

  const cacheMiB = formatVi(pdfMetrics.tile_cache_bytes / (1024 * 1024), 2);
  const isLightTheme = theme === 'light';
  const showFontScale = prefs ? prefs.windows : runtimeInfo?.platform === 'windows';
  const isCustomFontScale = !UI_FONT_SCALE_PRESETS.some(preset => preset === fontScale);
  const handleFontScaleChange = (next: number) => {
    const safe = normalizeUiFontScale(next);
    if (safe === fontScale) return;
    if (onUiFontScaleChange) {
      onUiFontScaleChange(safe);
    } else {
      void prefs?.save({ uiFontScale: safe });
    }
  };

  const handleResetCorruptPrefs = async () => {
    if (resettingPrefsRef.current || !prefs?.resetCorruptPrefs) return;
    const confirmed = await confirm({
      title: 'Đặt lại tùy chọn giao diện?',
      message:
        'Giao diện, cỡ chữ, mục tiêu ôn và mẫu đề tự lưu sẽ trở về mặc định.\n\n' +
        'Tệp cũ bị hỏng được giữ lại trong thư mục data. Dữ liệu học không bị ảnh hưởng.',
      accept: 'Đặt lại',
      cancel: 'Hủy',
      variant: 'primary',
      trigger: resetPrefsBtnRef.current,
    });
    if (!confirmed || unmountedRef.current) return;
    resettingPrefsRef.current = true;
    setResettingPrefs(true);
    setResetPrefsError(null);
    setResetPrefsSuccess(null);
    try {
      const ok = await prefs.resetCorruptPrefs();
      if (unmountedRef.current) return;
      if (!ok) {
        setResetPrefsError('Chưa đặt lại được tùy chọn giao diện. Tệp cũ vẫn còn trong thư mục data. Hãy thử lại.');
        setPendingResetFocus('retry');
        return;
      }
      setResetPrefsSuccess('Đã đặt lại tùy chọn giao diện về mặc định. Các thay đổi mới sẽ được lưu ngay.');
      setPendingResetFocus('success');
    } catch {
      if (unmountedRef.current) return;
      setResetPrefsError('Chưa đặt lại được tùy chọn giao diện. Tệp cũ vẫn còn trong thư mục data. Hãy thử lại.');
      setPendingResetFocus('retry');
    } finally {
      resettingPrefsRef.current = false;
      if (!unmountedRef.current) setResettingPrefs(false);
    }
  };

  return (
    <div className="settings-wrap" data-testid="settings-view">
      {!inDialog && <h1 className="settings-title sr-only">Cài đặt</h1>}
      <div
        role="status"
        aria-live="polite"
        className="sr-only"
        data-testid="ui-prefs-reset-live"
      >
        {resetPrefsSuccess ?? ''}
      </div>

      <div
        ref={tabListRef}
        className="settings-tabs"
        role="tablist"
        aria-label="Nhóm cài đặt"
        onScroll={(event) => markHiddenTabs(event.currentTarget)}
        onFocus={(event) => {
          // Chỉ khi vào bằng bàn phím; chạm hoặc vuốt giữ nguyên vị trí người dùng đang xem.
          if (event.target.matches(':focus-visible')) revealTab(event.currentTarget, event.target);
        }}
      >
        {SETTINGS_TABS.map((tab, index) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`settings-tab-${tab.id}`}
            aria-selected={activeTab === tab.id}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229 ||
                  event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
              const count = SETTINGS_TABS.length;
              let next: number;
              switch (event.key) {
                case 'ArrowRight': next = (index + 1) % count; break;
                case 'ArrowLeft': next = (index + count - 1) % count; break;
                case 'Home': next = 0; break;
                case 'End': next = count - 1; break;
                default: return;
              }
              event.preventDefault();
              const target = event.currentTarget.parentElement?.querySelectorAll('button')[next];
              target?.focus();
              if (next !== index) target?.click();
            }}
            aria-controls={`settings-panel-${tab.id}`}
            onClick={() => {
              if (document.querySelector('dialog[data-blocking-progress][open]')) return;
              setActiveTab(tab.id);
              onTabChange?.(tab.id);
            }}
            className="settings-tab"
          >
            {tab.label}
          </button>
        ))}
      </div>

      {restoreRejectedMessage && (
        <div
          role="alert"
          data-testid="settings-restore-rejected-alert"
          className="settings-alert flex items-center justify-between gap-3"
        >
          <span>{restoreRejectedMessage}</span>
          <button
            type="button"
            className="ash-btn min-h-touch shrink-0"
            data-variant="ghost"
            onClick={() => setRestoreRejectedMessage(null)}
          >
            Đóng
          </button>
        </div>
      )}

      {prefs?.corruptBlocked && !rescueMode && (
        <div
          role="alert"
          data-tone="warn"
          data-testid="ui-prefs-corrupt-alert"
          className="settings-alert flex flex-wrap items-center justify-between gap-3"
        >
          <span className="min-w-0 basis-64 flex-1">
            Tệp tùy chọn giao diện bị hỏng hoặc không tương thích nên chưa thể lưu thay đổi mới.
            Ứng dụng giữ nguyên tệp cũ trong thư mục data và tạm dùng mặc định.
          </span>
          <button
            ref={resetPrefsBtnRef}
            type="button"
            className="ash-btn min-h-touch shrink-0"
            data-variant="secondary"
            data-testid="ui-prefs-reset-btn"
            disabled={resettingPrefs}
            onClick={() => void handleResetCorruptPrefs()}
          >
            {resettingPrefs ? 'Đang đặt lại…' : 'Đặt lại tùy chọn giao diện'}
          </button>
        </div>
      )}

      {prefs?.corruptBlocked && !rescueMode && resetPrefsError && (
        <div
          role="alert"
          data-tone="danger"
          data-testid="ui-prefs-reset-error"
          className="settings-alert"
        >
          {resetPrefsError}
        </div>
      )}

      {resetPrefsSuccess && !prefs?.corruptBlocked && !rescueMode && (
        <div
          data-tone="ok"
          data-testid="ui-prefs-reset-success"
          className="settings-alert flex flex-wrap items-center justify-between gap-3"
        >
          <span>{resetPrefsSuccess}</span>
          <button
            type="button"
            className="ash-btn min-h-touch shrink-0"
            data-variant="ghost"
            onClick={() => setResetPrefsSuccess(null)}
          >
            Đóng
          </button>
        </div>
      )}

      {activeTab === 'content' && importError && (
        <div
          role="alert"
          className="settings-alert"
          data-tone="danger"
        >
          {importError}
        </div>
      )}

      {/* TAB 1: CHUNG */}
      {activeTab === 'general' && (
        <div
          id="settings-panel-general"
          role="tabpanel"
          aria-labelledby="settings-tab-general"
          className="settings-bento-grid"
        >
          <div className="settings-bento-col">
            <section className="settings-section" aria-label="Hiển thị">
            <h2 ref={displayHeadingRef} tabIndex={-1} className="settings-section-title">Hiển thị</h2>

            <div className="settings-group settings-display">
              <div className="settings-row">
                <div className="settings-row-main">
                  <div className="settings-row-label">Giao diện</div>
                  <div className="settings-row-desc">
                    Chọn nền sáng hoặc tối cho khung ứng dụng.
                  </div>
                </div>
                <RadioGroup className="ash-seg-group" aria-label="Chọn giao diện">
                  <Radio
                    checked={!isLightTheme}
                    onClick={() => {
                      if (isLightTheme) {
                        onToggleTheme?.();
                      }
                    }}
                    className="ash-seg"
                  >
                    <Moon size={16} aria-hidden="true" />
                    <span>Tối</span>
                  </Radio>
                  <Radio
                    checked={isLightTheme}
                    onClick={() => {
                      if (!isLightTheme) {
                        onToggleTheme?.();
                      }
                    }}
                    className="ash-seg"
                  >
                    <Sun size={16} aria-hidden="true" />
                    <span>Sáng</span>
                  </Radio>
                </RadioGroup>
              </div>

              <div className="settings-row">
                <div className="settings-row-main">
                  <div className="settings-row-label">Nền khi dùng giao diện tối</div>
                  <div className="settings-row-desc" id="surface-mode-hint">
                    {isLightTheme
                      ? 'Lựa chọn này có hiệu lực khi chuyển sang giao diện tối.'
                      : surfaceMode === 'uniform'
                        ? 'Nền giấy ngà đã tắt để giảm chói khi trực đêm.'
                        : 'Đề bài, lời giải và nội dung đọc dùng giấy ngà. Các bảng điều khiển vẫn tối.'}
                  </div>
                </div>
                <RadioGroup
                  className="ash-seg-group"
                  aria-label="Nền khi dùng giao diện tối"
                  aria-describedby="surface-mode-hint"
                >
                  <Radio
                    className="ash-seg"
                    checked={surfaceMode === 'hybrid'}
                    onClick={() => onSurfaceModeChange?.('hybrid')}
                  >
                    Giấy ngà
                  </Radio>
                  <Radio
                    className="ash-seg"
                    checked={surfaceMode === 'uniform'}
                    onClick={() => onSurfaceModeChange?.('uniform')}
                  >
                    Thuần tối
                  </Radio>
                </RadioGroup>
              </div>

              <div className="settings-row">
                <div className="settings-row-main">
                  <div className="settings-row-label">Phông chữ đọc</div>
                  <div className="settings-row-desc">
                    Xem trước cách hiển thị câu hỏi và lời giải.
                  </div>
                </div>
                <RadioGroup
                  className="ash-seg-group"
                  aria-label="Chọn phông chữ đọc"
                  aria-describedby="reading-font-preview"
                >
                  <Radio
                    checked={!serifReading}
                    onClick={() => {
                      if (serifReading) {
                        onToggleSerif?.();
                      }
                    }}
                    className="ash-seg"
                  >
                    {READING_FONT.sans}
                  </Radio>
                  <Radio
                    checked={Boolean(serifReading)}
                    onClick={() => {
                      if (!serifReading) {
                        onToggleSerif?.();
                      }
                    }}
                    className="ash-seg"
                  >
                    {READING_FONT.serif}
                  </Radio>
                </RadioGroup>
                <p id="reading-font-preview" className="settings-reading-preview reading-copy" lang="vi">
                  Theo trang sách: EtCO2 35&nbsp;mmHg, SpO2 98%; đường capnography đều, rõ từng nhịp thở.
                </p>
              </div>

              {showFontScale && (
                <div className="settings-row">
                  <div className="settings-row-main">
                    <div className="settings-row-label" id="ui-font-scale-label">
                      Cỡ chữ
                      {isCustomFontScale && (
                        <>
                          {' '}
                          <span className="settings-kind-tag num" data-testid="settings-font-scale-custom">
                            {fontScale}%
                          </span>
                        </>
                      )}
                    </div>
                    <div className="settings-row-desc" id="ui-font-scale-hint">
                      Phóng chữ giao diện 100–200% (Ctrl+= / - / 0 ngoài khung đọc).
                    </div>
                  </div>
                  <RadioGroup
                    className="settings-row-actions"
                    aria-labelledby="ui-font-scale-label"
                    aria-describedby="ui-font-scale-hint"
                  >
                    {UI_FONT_SCALE_PRESETS.map((scale) => (
                      <Radio
                        key={scale}
                        className="ash-btn num"
                        data-variant="secondary"
                        checked={fontScale === scale}
                        onClick={() => handleFontScaleChange(scale)}
                      >
                        {scale}%
                      </Radio>
                    ))}
                  </RadioGroup>
                </div>
              )}
            </div>
          </section>
          </div>

          <div className="settings-bento-col">
          <section className="settings-section" aria-label="Bàn phím">
            <h2 className="settings-section-title">Bàn phím</h2>
            <div className="settings-group">
              <div className="settings-row">
                <div className="settings-row-main">
                  <div className="settings-row-label" id="single-key-label">Phím tắt một phím</div>
                  <div className="settings-row-desc" id="single-key-hint">
                    Dùng phím chữ hoặc số để chọn đáp án, xem manh mối và chấm thẻ.
                    Khi tắt, bạn vẫn dùng được tổ hợp phím như Ctrl+K.
                  </div>
                </div>
                <RadioGroup className="ash-seg-group"
                  aria-labelledby="single-key-label" aria-describedby="single-key-hint">
                  {[true, false].map(enabled => (
                    <Radio key={String(enabled)} className="ash-seg"
                      checked={shortcuts === enabled}
                      onClick={() => {
                        if (shortcuts !== enabled) void prefs?.save({ singleKeyShortcuts: enabled });
                      }}>
                      {enabled ? 'Bật' : 'Tắt'}
                    </Radio>
                  ))}
                </RadioGroup>
              </div>
            </div>
          </section>

          <section className="settings-section" aria-label="Kho học tập">
            <h2 className="settings-section-title">Kho học tập</h2>

            <div className="settings-group settings-stats-strip">
              <div className="settings-stat-cell">
                <span className="settings-row-desc">Câu hỏi QBank</span>
                <span className="settings-stat-num">
                  {qbankStats ? formatVi(qbankStats.questionCount) : '—'}
                </span>
                <span className="settings-row-meta">
                  {qbankStats ? `${formatVi(qbankStats.moduleCount)} chuyên đề` : 'Chưa tải'}
                </span>
              </div>

              <div className="settings-stat-cell">
                <span className="settings-row-desc">Sách PDF</span>
                <span className="settings-stat-num">
                  {bookCount !== null ? formatVi(bookCount) : '—'}
                </span>
                <span className="settings-row-meta">Thư viện trên máy</span>
              </div>

              <div className="settings-stat-cell">
                <span className="settings-row-desc">Bản sao lưu</span>
                <span className="settings-stat-num">
                  {backupCount !== null ? formatVi(backupCount) : '—'}
                </span>
                <span className="settings-row-meta">Giữ tối đa 7 bản</span>
              </div>
            </div>
          </section>
          </div>
        </div>
      )}

      {/* TAB 2: BỘ CÂU HỎI */}
      {activeTab === 'content' && (
        <div
          id="settings-panel-content"
          role="tabpanel"
          aria-labelledby="settings-tab-content"
          className="settings-bento-grid"
        >
          <div className="settings-bento-col">
          <section className="settings-section" aria-label="Nhập bộ đề GMHS">
            <h2 className="settings-section-title">Thêm bộ câu hỏi</h2>

            <div className="settings-group">
              <BuiltinQBankRow
                key={builtinRevision}
                busy={isBusy}
                showBusy={displayImportOp === 'builtin'}
                onImport={handleBuiltinImport}
                onAvailabilityChange={setBuiltinAvailable}
              />
              <div className="settings-row">
                <div className="settings-row-main">
                  <label htmlFor={runtimeInfo?.platform === 'windows' ? 'settings-gmhs-zip-input' : 'settings-gmhs-saf'} className="settings-row-label block">
                    Bộ câu hỏi gây mê hồi sức (.zip)
                  </label>
                  <div className="settings-row-desc">
                    Chọn tệp GMHS v1 (.zip) để thêm câu hỏi hoặc cập nhật bộ đề đã có
                  </div>
                </div>

                {runtimeInfo?.platform === 'windows' && (
                  <button
                    type="button"
                    {...manualImportAction.buttonProps('pickZip', builtinJob !== null)}
                    onClick={() => void handlePickGmhsPath()}
                    className="ash-btn"
                    data-variant="ghost"
                  >
                    <FolderOpen size={16} aria-hidden="true" />
                    <span>Chọn tệp .zip</span>
                  </button>
                )}
                {runtimeInfo?.platform === 'android' && (
                  <button
                    type="button"
                    {...manualImportAction.buttonProps('androidZip', builtinJob !== null)}
                    id="settings-gmhs-saf"
                    onClick={() => void handleAndroidSafImportGmhs()}
                    className="ash-btn"
                    data-variant={builtinAvailable ? 'secondary' : 'primary'}
                  >
                    <FileUp size={16} aria-hidden="true" />
                    <span>Chọn bộ câu hỏi (.zip)</span>
                  </button>
                )}
              </div>

              {runtimeInfo?.platform === 'windows' && (
              <div className="settings-row">
                <div className="flex w-full flex-wrap items-center gap-2">
                  <input
                    id="settings-gmhs-zip-input"
                    type="text"
                    disabled={isBusy}
                    aria-describedby="settings-import-status"
                    value={gmhsZipPath}
                    onChange={(e) => {
                      setGmhsZip({ path: e.target.value, generation: getStoreGeneration() });
                      setImportError(null);
                      setImportFailed(false);
                      setImportSummary(null);
                      setImportStatus('Sẵn sàng');
                    }}
                    placeholder="Đường dẫn tệp GMHS v1 (.zip)"
                    className="settings-input font-mono min-w-0 flex-1"
                  />
                  <button
                    id="settings-gmhs-import"
                    type="button"
                    {...manualImportAction.buttonProps('importZip', builtinJob !== null || !gmhsZipPath.trim())}
                    onClick={() => void handleImportGmhsPath()}
                    className="ash-btn shrink-0"
                    data-variant={builtinAvailable ? 'secondary' : 'primary'}
                  >
                    <FileUp size={16} aria-hidden="true" />
                    <span>Nhập gói</span>
                  </button>
                </div>
              </div>
              )}

              <div ref={importStatusRef} tabIndex={-1} role="status" className="settings-inline-note" id="settings-import-status">
                {builtinJob ? 'Đang nạp bộ câu hỏi đi kèm…' : importError ? 'Chưa nhập bộ câu hỏi.' : importStatus}
                {showImportBusy &&
                  (displayImportOp === 'importZip' ||
                    displayImportOp === 'androidZip' ||
                    displayImportOp === 'builtin') && (
                    <ProgressBar
                      label="Tiến trình nhập bộ câu hỏi (.zip)"
                      compact
                      testId="settings-gmhs-progress"
                    />
                  )}
              </div>
              {importSummary && (
                <div className="settings-inline-note" data-tone="ok">
                  {importSummary.catalogId} v{importSummary.catalogVersion} · +{formatVi(importSummary.newCount)} mới · {formatVi(importSummary.changedCount)} cập nhật · {formatVi(importSummary.svgAssetCount)} SVG · {importMs !== null ? `${formatVi(importMs, 1)} ms` : '—'}
                </div>
              )}
            </div>
          </section>
          </div>
          <div className="settings-bento-col">
          <section className="settings-section" aria-label="Ngân hàng câu hỏi">
            <div className="flex items-center justify-between gap-2">
              <h2 className="settings-section-title">Ngân hàng câu hỏi</h2>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  setBuiltinRevision((value) => value + 1);
                  refreshQBankStats();
                }}
                className="ash-btn"
                data-variant="ghost"
              >
                <RefreshCw size={16} aria-hidden="true" />
                <span>Làm mới</span>
              </button>
            </div>

            {qbankStatsError !== null && (
              <div role="alert" className="settings-alert">
                Chưa tải được thống kê. Nút “Làm mới” chỉ đọc lại số liệu, không nhập gói.
              </div>
            )}
            <div className="settings-group settings-stats-strip settings-stats-strip--4">
              <div className="settings-stat-cell">
                <span className="settings-row-desc">Câu hỏi</span>
                <span className="settings-stat-num">
                  {qbankStats ? formatVi(qbankStats.questionCount) : '—'}
                </span>
              </div>
              <div className="settings-stat-cell">
                <span className="settings-row-desc">Chuyên đề</span>
                <span className="settings-stat-num">
                  {qbankStats ? formatVi(qbankStats.moduleCount) : '—'}
                </span>
              </div>
              <div className="settings-stat-cell">
                <span className="settings-row-desc">Ca lâm sàng</span>
                <span className="settings-stat-num">
                  {qbankStats ? formatVi(qbankStats.caseCount) : '—'}
                </span>
              </div>
              <div className="settings-stat-cell">
                <span className="settings-row-desc">Hình minh họa</span>
                <span className="settings-stat-num">
                  {qbankStats ? formatVi(qbankStats.svgAssetCount) : '—'}
                </span>
              </div>
            </div>
          </section>
          </div>
        </div>
      )}

      {/* TAB 3: ĐỒNG BỘ & SAO LƯU */}
      {activeTab === 'sync' && (
        <div
          id="settings-panel-sync"
          role="tabpanel"
          aria-labelledby="settings-tab-sync"
        >
          {builtinJob ? (
            <p className="settings-row-desc" role="status">Đang nạp bộ câu hỏi. Đồng bộ và sao lưu sẽ sẵn sàng sau khi nạp xong.</p>
          ) : <SyncAndBackupPanel
            platform={runtimeInfo?.platform}
            rescueMode={rescueMode}
            rescueNotice={rescueNotice}
            onRecoveryRequired={onRecoveryRequired}
            onRestoreRejected={(msg) => {
              if (onRestoreRejected) {
                onRestoreRejected(msg);
              } else if (!unmountedRef.current) {
                setRestoreRejectedMessage(msg);
              }
            }}
            onDataChanged={(cause, activeExamSessionId) => {
              if (!unmountedRef.current) {
                if (cause === 'restore') {
                  // Kết quả nhập thuộc kho cũ, không áp dụng cho bản vừa khôi phục.
                  setImportSummary(null);
                  setImportMs(null);
                  setImportError(null);
                  setImportStatus('Sẵn sàng');
                }
                if (!rescueMode || cause === 'restore') {
                  refreshQBankStats();
                  refreshKnowledgeStats();
                  refreshMetrics();
                  refreshSummaryCounts();
                }
              }
              onDataChanged?.(cause, activeExamSessionId);
            }}
          />}
        </div>
      )}

      {/* TAB 4: CHẨN ĐOÁN */}
      {activeTab === 'diagnostics' && (
        <div
          id="settings-panel-diagnostics"
          role="tabpanel"
          aria-labelledby="settings-tab-diagnostics"
          className="flex flex-col gap-6"
        >
          <section className="settings-section" aria-label="Thông số hệ thống">
            <p className="settings-row-desc">Thông tin chỉ đọc để hỗ trợ kỹ thuật. Đường dẫn có thể chứa tên tài khoản máy tính.</p>
            <div className="flex items-center justify-between gap-2">
              <h2 className="settings-section-title">Hệ thống &amp; Bộ nhớ</h2>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  refreshMetrics();
                  refreshQBankStats();
                  refreshKnowledgeStats();
                }}
                className="ash-btn"
                data-variant="ghost"
              >
                <RefreshCw size={16} aria-hidden="true" />
                <span>Làm mới</span>
              </button>
            </div>

            <div className="settings-bento-grid settings-bento-grid--equal">
              <div className="settings-group">
                <div className="settings-row">
                  <div className="settings-row-main">
                    <div className="settings-row-label">Kho dữ liệu</div>
                    <div className="settings-row-meta break-all">
                      {runtimeError
                        ? runtimeError
                        : runtimeInfo
                          ? (
                            <>
                              <span className="font-mono">{runtimeInfo.platform.toUpperCase()}</span>
                              {' · '}
                              <span className="font-mono">{runtimeInfo.dataRoot}</span>
                            </>
                          )
                          : 'Đang đọc thông tin hệ thống…'}
                    </div>
                  </div>
                </div>

                <div className="settings-row">
                  <div className="settings-row-main">
                    <div className="settings-row-label">Thống kê Schema v1</div>
                    <div className="settings-row-meta">
                      {qbankStats
                        ? `${formatVi(qbankStats.sourceCount)} nguồn · ${formatVi(qbankStats.releaseCount)} phiên bản · ${formatVi(qbankStats.moduleCount)} chuyên đề · ${formatVi(qbankStats.lessonCount)} bài · ${formatVi(qbankStats.questionCount)} câu hỏi · ${formatVi(qbankStats.caseCount)} ca · ${formatVi(qbankStats.svgAssetCount)} hình SVG`
                        : qbankStatsError ?? (showQbankStatsWait ? 'Đang tải…' : '—')}
                    </div>
                  </div>
                </div>
              </div>

              <div className="settings-group">
                <div className="settings-row">
                  <div className="settings-row-main">
                    <div className="settings-row-label">Bộ nhớ PDFium &amp; KnowledgeIndex</div>
                    <div className="settings-row-meta">
                      Bộ đệm {cacheMiB} MiB ({formatVi(pdfMetrics.tile_cache_entries)} ô ảnh) · Đang mở {pdfMetrics.open_doc_count}/{runtimeInfo?.maxOpenDocs ?? 2} ·{' '}
                      {knowledgeStats
                        ? `${formatVi(knowledgeStats.uniqueTermCount)} thuật ngữ (${formatVi(knowledgeStats.evidenceCount)} dẫn chứng · ${formatVi(knowledgeStats.buildMs)} ms)`
                        : 'Chưa lập chỉ mục'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

        </div>
      )}
    </div>
  );
}
