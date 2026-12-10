import {
  Archive,
  BookOpen,
  Database,
  FileArchive,
  FileUp,
  FolderOpen,
  Image as ImageIcon,
  Keyboard,
  Moon,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sun,
  Type,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { shouldIgnoreGlobalShortcut } from '../../lib/keyboard';
import { buildSvgMediaUrl } from '../../lib/protocol';
import { SyncAndBackupPanel } from './SyncAndBackupPanel';
import {
  ashApi,
  type BackupResult,
  type FtsSearchHit,
  type ImportSummary,
  type KnowledgeIndexStats,
  type PdfMemoryStats,
  type QBankStats,
  type RestoreResult,
  type SpikeRuntimeInfo,
  type SvgSelfCheckResult,
} from '../../lib/tauriApi';

export interface SettingsViewProps {
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  serifReading?: boolean;
  onToggleSerif?: () => void;
}

const TRACKED_STUDY_KEYS = new Set(['1', '2', '3', '4', 'h', 'H', 'c', 'C', ' ', 'Enter']);

export function SettingsView({
  theme,
  onToggleTheme,
  serifReading,
  onToggleSerif,
}: SettingsViewProps) {
  const [runtimeInfo, setRuntimeInfo] = useState<SpikeRuntimeInfo | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  const [pdfMetrics, setPdfMetrics] = useState<PdfMemoryStats>({
    open_doc_count: 0,
    tile_cache_bytes: 0,
    tile_cache_entries: 0,
  });
  const [knowledgeStats, setKnowledgeStats] = useState<KnowledgeIndexStats | null>(null);

  const [telexInput, setTelexInput] = useState<string>('');
  const [telexNote, setTelexNote] = useState<string>('');
  const [clipboardProbe, setClipboardProbe] = useState<string>('');
  const [shortcutHits, setShortcutHits] = useState<number>(0);
  const [lastShortcutKey, setLastShortcutKey] = useState<string>('—');
  const [isComposing, setIsComposing] = useState<boolean>(false);

  const [keystoreStatus, setKeystoreStatus] = useState<string>('Chưa kiểm tra');
  const [secretSealerStatus, setSecretSealerStatus] = useState<string>('Chưa kiểm tra');

  const [slice1Status, setSlice1Status] = useState<string>('Sẵn sàng kiểm chứng Slice 1 & 2');
  const [slice1Error, setSlice1Error] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const busyRef = useRef<boolean>(false);

  const [svgCheck, setSvgCheck] = useState<SvgSelfCheckResult | null>(null);
  const [svgRunSeq, setSvgRunSeq] = useState<number>(0);
  const [svgImgStatus, setSvgImgStatus] = useState<string>('Chưa kiểm tra');
  const svgImgStartRef = useRef<number>(0);

  const [gmhsZipPath, setGmhsZipPath] = useState<string>(
    'd:\\Dev\\anesthesia-study-hub-rs\\data\\tmp\\gmhs_slice1_test.zip',
  );
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
  const [importMs, setImportMs] = useState<number | null>(null);
  const [qbankStats, setQbankStats] = useState<QBankStats | null>(null);
  const [qbankStatsError, setQbankStatsError] = useState<string | null>(null);

  const ftsReqSeqRef = useRef<number>(0);
  const [ftsQuery, setFtsQuery] = useState<string>('');
  const [ftsHits, setFtsHits] = useState<FtsSearchHit[]>([]);
  const [ftsMs, setFtsMs] = useState<number | null>(null);

  const [includePdfsBackup, setIncludePdfsBackup] = useState<boolean>(false);
  const [backupDestInput, setBackupDestInput] = useState<string>('');
  const [backupResult, setBackupResult] = useState<BackupResult | null>(null);
  const [backupMs, setBackupMs] = useState<number | null>(null);
  const [restoreZipInput, setRestoreZipInput] = useState<string>('');
  const [restoreResult, setRestoreResult] = useState<RestoreResult | null>(null);
  const [restoreMs, setRestoreMs] = useState<number | null>(null);

  const refreshMetrics = useCallback(() => {
    ashApi
      .spikeGetPdfMetrics()
      .then((m) => setPdfMetrics(m))
      .catch(() => {});
  }, []);

  const refreshKnowledgeStats = useCallback(() => {
    ashApi
      .knowledgeGetStats()
      .then((stats) => setKnowledgeStats(stats))
      .catch(() => {});
  }, []);

  const refreshQBankStats = useCallback(() => {
    setQbankStatsError(null);
    ashApi
      .qbankGetStats()
      .then((stats) => {
        setQbankStats(stats);
        setQbankStatsError(null);
      })
      .catch((err) => {
        const msg = String(err);
        setQbankStatsError(msg);
        setSlice1Error(msg);
      });
  }, []);

  useEffect(() => {
    ashApi
      .spikeGetRuntimeInfo()
      .then((info) => {
        setRuntimeInfo(info);
        if (info.platform === 'android') {
          setGmhsZipPath('');
        }
      })
      .catch((err) => setRuntimeError(String(err)));

    refreshMetrics();
    refreshQBankStats();
    refreshKnowledgeStats();
  }, [refreshMetrics, refreshQBankStats, refreshKnowledgeStats]);

  useEffect(() => {
    const onCompositionStart = () => setIsComposing(true);
    const onCompositionEnd = () => setIsComposing(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (!TRACKED_STUDY_KEYS.has(event.key)) {
        return;
      }
      if (shouldIgnoreGlobalShortcut(event, document.activeElement, isComposing)) {
        return;
      }
      setShortcutHits((count) => count + 1);
      setLastShortcutKey(event.key === ' ' ? 'Space' : event.key);
    };

    window.addEventListener('compositionstart', onCompositionStart, true);
    window.addEventListener('compositionend', onCompositionEnd, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('compositionstart', onCompositionStart, true);
      window.removeEventListener('compositionend', onCompositionEnd, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isComposing]);

  const runBusyAction = async (action: () => Promise<void>) => {
    if (busyRef.current) {
      return;
    }
    busyRef.current = true;
    setIsBusy(true);
    try {
      await action();
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  const handleSvgSelfCheck = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang chạy svg_render_self_check (resvg + Arimo)...');
      try {
        const res = await ashApi.svgRenderSelfCheck();
        svgImgStartRef.current = performance.now();
        setSvgRunSeq((seq) => seq + 1);
        setSvgCheck(res);
        setSvgImgStatus('Đang nạp PNG qua ashmedia://...');
        setSlice1Status(
          `SVG Arimo OK: ${res.width}x${res.height} px, ${res.pngBytes} B (${res.renderMs.toFixed(2)} ms)`,
        );
      } catch (err) {
        setSlice1Error(String(err));
        setSlice1Status('svg_render_self_check thất bại');
      }
    });

  const handleSecretSealerSelfCheck = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang kiểm tra DPAPI / AndroidKeyStore...');
      try {
        const res = await ashApi.secretSealerSelfCheck();
        setSecretSealerStatus(res);
        setSlice1Status(`Secret Sealer: ${res}`);
      } catch (err) {
        const msg = String(err);
        setSecretSealerStatus(`Lỗi: ${msg}`);
        setSlice1Error(msg);
        setSlice1Status('Kiểm tra Secret Sealer thất bại');
      }
    });

  const handleKeystoreBridgeSelfCheck = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      try {
        const res = await ashApi.spikeSealUnsealSelfCheck();
        setKeystoreStatus(res);
      } catch (err) {
        setKeystoreStatus(`Lỗi: ${String(err)}`);
      }
    });

  const handleImportGmhsPath = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang nhập gói GMHS v1 (.zip)...');
      const started = performance.now();
      try {
        const summary = await ashApi.qbankImportGmhsZip(gmhsZipPath);
        const elapsed = performance.now() - started;
        setImportSummary(summary);
        setImportMs(elapsed);
        setSlice1Status(
          `Đã nhập GMHS ${summary.catalogId} v${summary.catalogVersion} trong ${elapsed.toFixed(1)} ms`,
        );
        refreshQBankStats();
        refreshKnowledgeStats();
      } catch (err) {
        setSlice1Error(String(err));
        setSlice1Status('Nhập gói GMHS v1 thất bại');
      }
    });

  const handleAndroidSafImportGmhs = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang mở Android SAF chọn gói GMHS v1 (.zip)...');
      const started = performance.now();
      try {
        const summary = await ashApi.qbankPickAndImportGmhsZipAndroid();
        const elapsed = performance.now() - started;
        setImportSummary(summary);
        setImportMs(elapsed);
        setSlice1Status(
          `Đã nhập SAF GMHS ${summary.catalogId} v${summary.catalogVersion} trong ${elapsed.toFixed(1)} ms`,
        );
        refreshQBankStats();
        refreshKnowledgeStats();
      } catch (err) {
        setSlice1Error(String(err));
        setSlice1Status('Nhập SAF GMHS v1 thất bại');
      }
    });

  const runFtsSearch = async (queryText: string) => {
    const reqId = ++ftsReqSeqRef.current;
    setSlice1Error(null);
    setSlice1Status('Đang truy vấn FTS5 tiếng Việt...');
    const started = performance.now();
    try {
      const hits = await ashApi.qbankSearchFts(queryText, null, 20);
      if (reqId !== ftsReqSeqRef.current) {
        return;
      }
      const elapsed = performance.now() - started;
      setFtsHits(hits);
      setFtsMs(elapsed);
      setSlice1Status(`FTS5 trả ${hits.length} kết quả trong ${elapsed.toFixed(2)} ms`);
    } catch (err) {
      if (reqId !== ftsReqSeqRef.current) {
        return;
      }
      setSlice1Error(String(err));
      setSlice1Status('Truy vấn FTS5 thất bại');
    }
  };

  const handleSearchFts = async (event: FormEvent) => {
    event.preventDefault();
    await runFtsSearch(ftsQuery);
  };

  const handleCreateBackup = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang tạo bản sao lưu ash_backup_v1.zip...');
      const started = performance.now();
      try {
        const trimmedDest = backupDestInput.trim();
        const res = await ashApi.backupCreateArchive(
          trimmedDest.length > 0 ? trimmedDest : null,
          includePdfsBackup,
        );
        const elapsed = performance.now() - started;
        setBackupResult(res);
        setBackupMs(elapsed);
        setRestoreZipInput(res.archivePath);
        setSlice1Status(
          `Đã tạo backup ${res.fileCount} tệp (${res.archiveBytes} B) trong ${elapsed.toFixed(1)} ms`,
        );
      } catch (err) {
        setSlice1Error(String(err));
        setSlice1Status('Tạo bản sao lưu thất bại');
      }
    });

  const handleRestoreBackup = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang khôi phục từ ash_backup_v1.zip...');
      const started = performance.now();
      try {
        const res = await ashApi.backupRestoreArchive(restoreZipInput);
        const elapsed = performance.now() - started;
        setRestoreResult(res);
        setRestoreMs(elapsed);
        setSlice1Status(
          `Đã khôi phục schema v${res.schemaVersion}: ${res.restoredFiles} tệp trong ${elapsed.toFixed(1)} ms`,
        );
        refreshQBankStats();
        refreshKnowledgeStats();
        refreshMetrics();
      } catch (err) {
        setSlice1Error(String(err));
        setSlice1Status('Khôi phục bản sao lưu thất bại');
      }
    });

  const cacheMiB = (pdfMetrics.tile_cache_bytes / (1024 * 1024)).toFixed(2);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-4 md:px-7 md:py-6">
      <section
        aria-label="Thông tin hệ thống và Giao diện"
        className="flex flex-col gap-4 rounded-xl border p-4"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-base font-semibold tracking-tight">
              Cài đặt, Nhập gói GMHS v1 &amp; Tự kiểm tra Hệ thống
            </h1>
            <p className="font-mono mt-1 break-all text-xs" style={{ color: runtimeError ? 'var(--danger)' : 'var(--text-muted)' }}>
              {runtimeError
                ? runtimeError
                : runtimeInfo
                  ? `${runtimeInfo.platform.toUpperCase()} · Kho: ${runtimeInfo.dataRoot}`
                  : 'Đang đọc thông tin runtime...'}
            </p>
          </div>

          {(onToggleTheme || onToggleSerif) && (
            <div className="flex flex-wrap items-center gap-2">
              {onToggleTheme && (
                <button
                  type="button"
                  onClick={onToggleTheme}
                  className="inline-flex min-h-12 items-center gap-2 rounded-lg border px-3 text-xs font-medium md:min-h-10"
                  style={{
                    backgroundColor: 'var(--bg-raised)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {theme === 'dark' ? (
                    <Moon size={15} aria-hidden="true" />
                  ) : (
                    <Sun size={15} aria-hidden="true" />
                  )}
                  <span>{theme === 'dark' ? 'Matte Obsidian (Tối)' : 'Warm Archival Ivory (Sáng)'}</span>
                </button>
              )}
              {onToggleSerif && (
                <button
                  type="button"
                  onClick={onToggleSerif}
                  aria-pressed={serifReading}
                  className="inline-flex min-h-12 items-center gap-2 rounded-lg border px-3 text-xs font-medium md:min-h-10"
                  style={{
                    backgroundColor: serifReading ? 'var(--accent-soft)' : 'var(--bg-raised)',
                    borderColor: serifReading ? 'var(--accent)' : 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <Type size={15} aria-hidden="true" />
                  <span>{serifReading ? 'Kiểu chữ đọc: Serif' : 'Kiểu chữ đọc: Sans'}</span>
                </button>
              )}
            </div>
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div
            className="rounded-lg border p-3"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
          >
            <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
              <span>LRU Cache PDFium</span>
              <button
                type="button"
                onClick={refreshMetrics}
                className="inline-flex min-h-12 min-w-12 items-center justify-center gap-1 rounded px-1.5 text-xs md:min-h-8 md:min-w-8"
                style={{ color: 'var(--text-secondary)' }}
                aria-label="Làm mới chỉ số bộ nhớ PDF"
              >
                <RefreshCw size={12} aria-hidden="true" />
              </button>
            </div>
            <div className="font-mono tabular-nums mt-1 text-base font-semibold">
              {cacheMiB} MiB
            </div>
            <div className="font-mono tabular-nums mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              {pdfMetrics.tile_cache_entries} tiles
            </div>
          </div>

          <div
            className="rounded-lg border p-3"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
          >
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Tài liệu PDF đang mở
            </div>
            <div className="font-mono tabular-nums mt-1 text-base font-semibold">
              {pdfMetrics.open_doc_count} / {runtimeInfo?.maxOpenDocs ?? 2}
            </div>
            <div className="font-mono tabular-nums mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              Trần bộ nhớ: {runtimeInfo ? `${Math.round(runtimeInfo.maxCacheBytes / (1024 * 1024))} MiB` : '96 MiB'}
            </div>
          </div>

          <div
            className="rounded-lg border p-3"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
          >
            <div className="flex items-center justify-between text-xs" style={{ color: 'var(--text-muted)' }}>
              <span className="inline-flex items-center gap-1">
                <BookOpen size={12} aria-hidden="true" />
                <span>KnowledgeIndex</span>
              </span>
              <button
                type="button"
                onClick={refreshKnowledgeStats}
                className="inline-flex min-h-12 min-w-12 items-center justify-center gap-1 rounded px-1.5 text-xs md:min-h-8 md:min-w-8"
                style={{ color: 'var(--text-secondary)' }}
                aria-label="Làm mới chỉ số KnowledgeIndex"
              >
                <RefreshCw size={12} aria-hidden="true" />
              </button>
            </div>
            <div className="font-mono tabular-nums mt-1 text-base font-semibold" style={{ color: 'var(--info)' }}>
              {knowledgeStats ? `${knowledgeStats.uniqueTermCount} thuật ngữ` : '—'}
            </div>
            <div className="font-mono tabular-nums mt-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              {knowledgeStats
                ? `${knowledgeStats.evidenceCount} dẫn chứng · ${knowledgeStats.buildMs} ms`
                : 'Đang nạp...'}
            </div>
          </div>

          <div
            className="rounded-lg border p-3"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
          >
            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Trạng thái kiểm chứng
            </div>
            <div
              className="mt-1 break-words text-xs font-medium"
              style={{ color: slice1Error ? 'var(--danger)' : 'var(--ok)' }}
            >
              {slice1Error ?? slice1Status}
            </div>
          </div>
        </div>
      </section>

      <SyncAndBackupPanel
        onDataChanged={() => {
          refreshQBankStats();
          refreshKnowledgeStats();
          refreshMetrics();
        }}
      />

      <section
        aria-label="Nhập gói GMHS v1 và thống kê QBank"
        className="flex min-w-0 flex-col gap-4 rounded-xl border p-4"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3" style={{ borderColor: 'var(--border)' }}>
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Database size={16} aria-hidden="true" />
            <span>Dữ liệu QBank (SQLite Schema v1 + GMHS v1)</span>
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div
              className="font-mono tabular-nums max-w-full break-words rounded-md border px-2.5 py-1.5 text-xs"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
            >
              {qbankStats
                ? `Sources: ${qbankStats.sourceCount} · Releases: ${qbankStats.releaseCount} · Modules: ${qbankStats.moduleCount} · Lessons: ${qbankStats.lessonCount} · Questions: ${qbankStats.questionCount} · Cases: ${qbankStats.caseCount} · SVG: ${qbankStats.svgAssetCount}`
                : qbankStatsError
                  ? `Không tải được QBankStats: ${qbankStatsError}`
                  : 'Đang tải QBankStats...'}
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={refreshQBankStats}
              className="inline-flex min-h-12 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-50 md:min-h-10"
              style={{
                backgroundColor: 'var(--bg-raised)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Làm mới QBankStats</span>
            </button>
          </div>
        </div>

        <div className="grid min-w-0 gap-4 lg:grid-cols-12">
          <div
            className="flex min-w-0 flex-col gap-3 rounded-lg border p-3 lg:col-span-6"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
          >
            <div className="flex items-center gap-2 text-sm font-medium">
              <FileArchive size={16} aria-hidden="true" />
              <span>Nhập gói GMHS v1 (.zip)</span>
            </div>

            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="settings-gmhs-zip-input" className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Đường dẫn gói GMHS v1 .zip (Desktop) hoặc chọn qua Android SAF
              </label>
              <div className="flex min-w-0 flex-wrap gap-2">
                <input
                  id="settings-gmhs-zip-input"
                  type="text"
                  value={gmhsZipPath}
                  onChange={(e) => setGmhsZipPath(e.target.value)}
                  placeholder="Nhập đường dẫn tệp GMHS v1 .zip..."
                  className="font-mono min-h-12 min-w-0 w-full flex-1 basis-48 rounded-lg border px-3 text-xs outline-none md:min-h-10"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleImportGmhsPath()}
                  className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-lg px-3 text-xs font-medium disabled:opacity-50 md:min-h-10"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--ash-accent-text)' }}
                >
                  <FolderOpen size={14} aria-hidden="true" />
                  <span>Nhập GMHS .zip</span>
                </button>
                {runtimeInfo?.platform === 'android' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleAndroidSafImportGmhs()}
                    className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium disabled:opacity-50 md:min-h-10"
                    style={{
                      backgroundColor: 'var(--bg-card)',
                      borderColor: 'var(--border-strong)',
                      color: 'var(--text-primary)',
                    }}
                  >
                    <FileUp size={14} aria-hidden="true" />
                    <span>Chọn GMHS qua SAF</span>
                  </button>
                )}
              </div>
            </div>

            {importSummary ? (
              <div
                className="font-mono tabular-nums flex min-w-0 flex-col gap-1 rounded-md border p-2.5 text-xs"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
              >
                <div className="break-words">
                  Catalog: {importSummary.catalogId} v{importSummary.catalogVersion} · Release #{importSummary.releaseId} · replay={String(importSummary.replay)} · {importMs !== null ? `${importMs.toFixed(1)} ms` : '—'}
                </div>
                <div style={{ color: 'var(--ok)' }}>
                  new={importSummary.newCount} · changed={importSummary.changedCount} · unchanged={importSummary.unchangedCount} · svg={importSummary.svgAssetCount} · srsReset={importSummary.srsCardsReset}
                </div>
                <div className="break-all" style={{ color: 'var(--text-muted)' }}>
                  runId: {importSummary.runId}
                </div>
              </div>
            ) : (
              <div
                className="rounded-md border border-dashed p-3 text-xs"
                style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
              >
                Chưa nhập gói GMHS v1 nào trong phiên này.
              </div>
            )}
          </div>

          <div
            className="flex min-w-0 flex-col gap-3 rounded-lg border p-3 lg:col-span-6"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Search size={16} aria-hidden="true" />
                <span>Tìm kiếm FTS5 tiếng Việt (có dấu &amp; không dấu / đ)</span>
              </div>
              <span className="font-mono tabular-nums text-xs" style={{ color: 'var(--ok)' }}>
                {ftsMs !== null ? `${ftsHits.length} hits · ${ftsMs.toFixed(2)} ms` : 'Chưa tìm'}
              </span>
            </div>

            <form onSubmit={(e) => void handleSearchFts(e)} className="flex min-w-0 flex-wrap gap-2">
              <input
                id="settings-fts-query-input"
                aria-label="Từ khóa tìm kiếm FTS5 tiếng Việt"
                type="text"
                value={ftsQuery}
                onChange={(e) => setFtsQuery(e.target.value)}
                placeholder="Ví dụ: đường thở khó hoặc duong tho kho..."
                className="min-h-12 min-w-0 w-full flex-1 basis-48 rounded-lg border px-3 text-sm outline-none md:min-h-10"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="submit"
                className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-lg px-4 text-xs font-medium md:min-h-10"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--ash-accent-text)' }}
              >
                <Search size={14} aria-hidden="true" />
                <span>Tìm FTS5</span>
              </button>
            </form>

            <div className="flex flex-wrap gap-1.5">
              {['đường thở khó', 'duong tho kho', 'gây mê hồi sức'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setFtsQuery(preset);
                    void runFtsSearch(preset);
                  }}
                  className="inline-flex min-h-12 items-center rounded-md border px-2.5 text-xs md:min-h-9"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="flex max-h-56 flex-col gap-2 overflow-auto">
              {ftsHits.length > 0 ? (
                ftsHits.map((hit) => (
                  <div
                    key={`${hit.entity_kind}:${hit.entity_id}`}
                    className="rounded-md border p-2 text-xs"
                    style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-semibold" style={{ color: 'var(--info)' }}>
                        [{hit.entity_kind}] {hit.entity_id}
                      </span>
                      <span className="font-mono tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        rank: {hit.rank.toFixed(3)}
                      </span>
                    </div>
                    <div className="mt-1 font-medium">{hit.title_nfc}</div>
                    <div className="mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {hit.snippet}
                    </div>
                  </div>
                ))
              ) : (
                <div
                  className="rounded-md border border-dashed p-3 text-xs"
                  style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
                >
                  Nhập từ khóa tiếng Việt có dấu hoặc không dấu (kể cả chữ đ/d) rồi nhấn Tìm FTS5.
                </div>
              )}
            </div>
          </div>

          <div
            className="flex min-w-0 flex-col gap-3 rounded-lg border p-3 lg:col-span-6"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium">
                <ImageIcon size={16} aria-hidden="true" />
                <span>Vẽ SVG nội tuyến (resvg + Arimo) &amp; Secret Sealer</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleSvgSelfCheck()}
                  className="inline-flex min-h-12 items-center gap-2 rounded-lg px-3 text-xs font-medium disabled:opacity-50 md:min-h-10"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--ash-accent-text)' }}
                >
                  <ImageIcon size={14} aria-hidden="true" />
                  <span>Kiểm tra SVG Arimo</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleSecretSealerSelfCheck()}
                  className="inline-flex min-h-12 items-center gap-2 rounded-lg border px-3 text-xs font-medium disabled:opacity-50 md:min-h-10"
                  style={{
                    backgroundColor: 'var(--bg-card)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <ShieldCheck size={14} aria-hidden="true" />
                  <span>Kiểm tra DPAPI / Keystore</span>
                </button>
              </div>
            </div>

            <div
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
            >
              <span style={{ color: 'var(--text-muted)' }}>Secret Sealer (DPAPI / AndroidKeyStore):</span>
              <span className="font-mono min-w-0 break-words" style={{ color: 'var(--info)' }}>
                {secretSealerStatus}
              </span>
            </div>

            <div
              className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-2 text-xs"
              style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
            >
              <span style={{ color: 'var(--text-muted)' }}>AndroidKeyStore Bridge (Slice 0):</span>
              <div className="flex items-center gap-2">
                <span className="font-mono break-words" style={{ color: 'var(--info)' }}>
                  {keystoreStatus}
                </span>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleKeystoreBridgeSelfCheck()}
                  className="inline-flex min-h-12 items-center gap-1 rounded-md border px-2.5 text-xs font-medium md:min-h-9"
                  style={{
                    backgroundColor: 'var(--bg-raised)',
                    borderColor: 'var(--border-strong)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <ShieldCheck size={13} aria-hidden="true" />
                  <span>Tự kiểm tra Bridge</span>
                </button>
              </div>
            </div>

            {svgCheck ? (
              <div
                className="flex min-w-0 flex-col gap-2 rounded-md border p-2.5"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
              >
                <div className="font-mono tabular-nums break-all text-xs" style={{ color: 'var(--text-muted)' }}>
                  sha256: {svgCheck.sha256}
                </div>
                <div className="font-mono tabular-nums break-words text-xs" style={{ color: 'var(--ok)' }}>
                  {svgCheck.width} x {svgCheck.height} px · {svgCheck.pngBytes} B · resvg {svgCheck.renderMs.toFixed(2)} ms · {svgImgStatus}
                </div>
                <img
                  key={svgRunSeq}
                  src={buildSvgMediaUrl(svgCheck.sha256, 1500)}
                  alt="gmhs svg arimo self check"
                  onLoad={() => {
                    const elapsed = performance.now() - svgImgStartRef.current;
                    setSvgImgStatus(`ashmedia:// PNG (${elapsed.toFixed(1)} ms)`);
                  }}
                  onError={() => {
                    setSvgImgStatus('Lỗi nạp ảnh qua ashmedia://');
                  }}
                  className="h-auto max-w-full rounded border"
                  style={{ borderColor: 'var(--border)' }}
                />
              </div>
            ) : (
              <div
                className="rounded-md border border-dashed p-3 text-xs"
                style={{ borderColor: 'var(--border)', color: 'var(--text-muted)' }}
              >
                Nhấn &ldquo;Kiểm tra SVG Arimo&rdquo; để vẽ SVG tiếng Việt qua resvg và tải từ https://ashmedia.localhost/svg/...
              </div>
            )}
          </div>

          <div
            className="flex min-w-0 flex-col gap-3 rounded-lg border p-3 lg:col-span-6"
            style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-raised)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium">
                <Archive size={16} aria-hidden="true" />
                <span>Sao lưu &amp; Khôi phục (ash_backup_v1.zip)</span>
              </div>
              <label className="inline-flex min-h-12 cursor-pointer items-center gap-2 text-xs md:min-h-10">
                <input
                  id="settings-backup-include-pdfs"
                  type="checkbox"
                  checked={includePdfsBackup}
                  onChange={(e) => setIncludePdfsBackup(e.target.checked)}
                />
                <span>Bao gồm PDF (includePdfs)</span>
              </label>
            </div>

            <div className="flex min-w-0 flex-wrap gap-2">
              <input
                id="settings-backup-dest-input"
                aria-label="Đường dẫn tệp sao lưu đích (tùy chọn)"
                type="text"
                value={backupDestInput}
                onChange={(e) => setBackupDestInput(e.target.value)}
                placeholder="Để trống để ghi mặc định vào data/backups/ash_backup_*.zip"
                className="font-mono min-h-12 min-w-0 w-full flex-1 basis-48 rounded-lg border px-3 text-xs outline-none md:min-h-10"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleCreateBackup()}
                className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-lg px-3 text-xs font-medium disabled:opacity-50 md:min-h-10"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--ash-accent-text)' }}
              >
                <Archive size={14} aria-hidden="true" />
                <span>Tạo Backup</span>
              </button>
            </div>

            {backupResult && (
              <div
                className="font-mono tabular-nums flex min-w-0 flex-col gap-1 rounded-md border p-2 text-xs"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)' }}
              >
                <div className="break-all">path: {backupResult.archivePath}</div>
                <div className="break-words" style={{ color: 'var(--ok)' }}>
                  {backupResult.archiveBytes} B · files={backupResult.fileCount} · includesPdfs={String(backupResult.includesPdfs)} · pruned={backupResult.prunedCount} · {backupMs !== null ? `${backupMs.toFixed(1)} ms` : '—'}
                </div>
                <div className="break-all" style={{ color: 'var(--text-muted)' }}>
                  sha256: {backupResult.archiveSha256}
                </div>
              </div>
            )}

            <div className="flex min-w-0 flex-wrap gap-2">
              <input
                id="settings-restore-zip-input"
                aria-label="Đường dẫn tệp sao lưu để khôi phục"
                type="text"
                value={restoreZipInput}
                onChange={(e) => setRestoreZipInput(e.target.value)}
                placeholder="Đường dẫn tệp ash_backup_*.zip để khôi phục..."
                className="font-mono min-h-12 min-w-0 w-full flex-1 basis-48 rounded-lg border px-3 text-xs outline-none md:min-h-10"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              />
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleRestoreBackup()}
                className="inline-flex min-h-12 shrink-0 items-center gap-2 rounded-lg border px-3 text-xs font-medium disabled:opacity-50 md:min-h-10"
                style={{
                  backgroundColor: 'var(--bg-card)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <RotateCcw size={14} aria-hidden="true" />
                <span>Khôi phục Backup</span>
              </button>
            </div>

            {restoreResult && (
              <div
                className="font-mono tabular-nums rounded-md border p-2 text-xs"
                style={{ borderColor: 'var(--border)', backgroundColor: 'var(--bg-card)', color: 'var(--ok)' }}
              >
                Khôi phục OK: schema v{restoreResult.schemaVersion} · restoredFiles={restoreResult.restoredFiles} · restoredPdfs={restoreResult.restoredPdfs} · {restoreMs !== null ? `${restoreMs.toFixed(1)} ms` : '—'}
              </div>
            )}
          </div>
        </div>
      </section>

      <section
        aria-label="Kiểm thử bộ gõ Telex và phím tắt"
        className="flex flex-col gap-3 rounded-xl border p-4"
        style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Keyboard size={16} aria-hidden="true" />
            <span>Kiểm thử gõ Telex / VNI &amp; An toàn Phím tắt</span>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="font-mono tabular-nums rounded px-2 py-0.5 text-xs font-medium"
              style={{ backgroundColor: 'var(--bg-raised)', color: isComposing ? 'var(--info)' : 'var(--text-muted)' }}
            >
              {isComposing ? 'IME composing' : 'IME idle'}
            </span>
            <span
              className="font-mono tabular-nums rounded px-2 py-0.5 text-xs font-medium"
              style={{ backgroundColor: 'var(--bg-raised)', color: 'var(--warn)' }}
            >
              Hits: {shortcutHits} ({lastShortcutKey})
            </span>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="settings-telex-input" className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
              Ô kiểm tra UniKey / Gboard (gõ: gây mê hồi sức)
            </label>
            <input
              id="settings-telex-input"
              type="text"
              value={telexInput}
              onChange={(e) => setTelexInput(e.target.value)}
              placeholder="Gõ tiếng Việt có dấu..."
              className="min-h-12 rounded-lg border px-3 text-sm outline-none md:min-h-10"
              style={{
                backgroundColor: 'var(--bg-raised)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="settings-clipboard-probe" className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
              Ô kiểm chứng văn bản sao chép (Ctrl+C từ PDF)
            </label>
            <input
              id="settings-clipboard-probe"
              type="text"
              value={clipboardProbe}
              onChange={(e) => setClipboardProbe(e.target.value)}
              placeholder="Dán đoạn chữ vừa chọn trên trang PDF..."
              className="font-mono min-h-12 rounded-lg border px-3 text-xs outline-none md:min-h-10"
              style={{
                backgroundColor: 'var(--bg-raised)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="settings-telex-note" className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
              Ghi chú nhiều dòng và kiểm tra dán chữ
            </label>
            <textarea
              id="settings-telex-note"
              rows={2}
              value={telexNote}
              onChange={(e) => setTelexNote(e.target.value)}
              placeholder="Gõ câu lâm sàng hoặc Ctrl+V văn bản PDF..."
              className="min-h-12 rounded-lg border p-2.5 text-sm outline-none"
              style={{
                backgroundColor: 'var(--bg-raised)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
