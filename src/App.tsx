import { invoke } from '@tauri-apps/api/core';
import {
  Archive,
  ChevronLeft,
  ChevronRight,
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
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PdfSpikeViewer } from './components/PdfSpikeViewer';
import { shouldIgnoreGlobalShortcut } from './lib/keyboard';
import { buildSvgMediaUrl } from './lib/protocol';

interface SpikeRuntimeInfo {
  platform: string;
  dataRoot: string;
  booksDir: string;
  maxCacheBytes: number;
  maxOpenDocs: number;
}

interface SpikeOpenPdfResult {
  bookId: string;
  pageCount: number;
  firstPageWidthPt: number;
  firstPageHeightPt: number;
  openMs: number;
}

interface PdfMemoryStats {
  open_doc_count: number;
  tile_cache_bytes: number;
  tile_cache_entries: number;
}

interface PickAndImportResult {
  bookId: string;
  destPath: string;
  byteLength: number;
}

interface SvgSelfCheckResult {
  sha256: string;
  width: number;
  height: number;
  pngBytes: number;
  renderMs: number;
}

interface ImportSummary {
  runId: string;
  releaseId: number;
  catalogId: string;
  catalogVersion: number;
  replay: boolean;
  newCount: number;
  changedCount: number;
  unchangedCount: number;
  svgAssetCount: number;
  srsCardsReset: number;
}

interface QBankStats {
  sourceCount: number;
  releaseCount: number;
  moduleCount: number;
  lessonCount: number;
  questionCount: number;
  caseCount: number;
  svgAssetCount: number;
}

interface FtsSearchHit {
  entity_kind: string;
  entity_id: string;
  title_nfc: string;
  snippet: string;
  rank: number;
}

interface BackupResult {
  archivePath: string;
  archiveSha256: string;
  archiveBytes: number;
  fileCount: number;
  includesPdfs: boolean;
  prunedCount: number;
}

interface RestoreResult {
  schemaVersion: number;
  restoredFiles: number;
  restoredPdfs: number;
}

const TRACKED_STUDY_KEYS = new Set(['1', '2', '3', '4', 'h', 'H', 'c', 'C', ' ', 'Enter']);

export function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const meta = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content');
    return meta === 'light' ? 'light' : 'dark';
  });
  const [runtimeInfo, setRuntimeInfo] = useState<SpikeRuntimeInfo | null>(null);
  const [pdfPathInput, setPdfPathInput] = useState<string>(
    'd:\\Dev\\anesthesia-study-hub-rs\\data\\tmp\\bench_500mb.pdf',
  );
  const [openBook, setOpenBook] = useState<SpikeOpenPdfResult | null>(null);
  const [pageIndex, setPageIndex] = useState<number>(0);
  const [pageJumpInput, setPageJumpInput] = useState<string>('1');
  const [scalePermille, setScalePermille] = useState<number>(1500);
  const [ttfrMs, setTtfrMs] = useState<number | null>(null);
  const [metrics, setMetrics] = useState<PdfMemoryStats>({
    open_doc_count: 0,
    tile_cache_bytes: 0,
    tile_cache_entries: 0,
  });
  const [statusMessage, setStatusMessage] = useState<string>('Sẵn sàng kiểm chứng Slice 0');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [telexInput, setTelexInput] = useState<string>('');
  const [telexNote, setTelexNote] = useState<string>('');
  const [clipboardProbe, setClipboardProbe] = useState<string>('');
  const [shortcutHits, setShortcutHits] = useState<number>(0);
  const [lastShortcutKey, setLastShortcutKey] = useState<string>('—');
  const [isComposing, setIsComposing] = useState<boolean>(false);
  const [keystoreStatus, setKeystoreStatus] = useState<string>('Chưa kiểm tra');

  const [slice1Status, setSlice1Status] = useState<string>('Sẵn sàng kiểm chứng Slice 1');
  const [slice1Error, setSlice1Error] = useState<string | null>(null);
  const [svgCheck, setSvgCheck] = useState<SvgSelfCheckResult | null>(null);
  const [svgRunSeq, setSvgRunSeq] = useState<number>(0);
  const [svgImgStatus, setSvgImgStatus] = useState<string>('Chưa kiểm tra');
  const svgImgStartRef = useRef<number>(0);
  const [secretSealerStatus, setSecretSealerStatus] = useState<string>('Chưa kiểm tra');
  const [gmhsZipPath, setGmhsZipPath] = useState<string>(
    'd:\\Dev\\anesthesia-study-hub-rs\\data\\tmp\\gmhs_slice1_test.zip',
  );
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
  const [importMs, setImportMs] = useState<number | null>(null);
  const [qbankStats, setQbankStats] = useState<QBankStats | null>(null);
  const [qbankStatsError, setQbankStatsError] = useState<string | null>(null);
  const [isSlice1Busy, setIsSlice1Busy] = useState<boolean>(false);
  const slice1BusyRef = useRef<boolean>(false);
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
    invoke<PdfMemoryStats>('spike_get_pdf_metrics')
      .then((m) => setMetrics(m))
      .catch(() => {});
  }, []);

  const refreshQBankStats = useCallback(() => {
    setQbankStatsError(null);
    invoke<QBankStats>('qbank_get_stats')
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
    invoke<SpikeRuntimeInfo>('spike_get_runtime_info')
      .then((info) => {
        setRuntimeInfo(info);
        if (info.platform === 'android') {
          setPdfPathInput('');
          setGmhsZipPath('');
        }
      })
      .catch((err) => setErrorMessage(String(err)));
    refreshMetrics();
    refreshQBankStats();
  }, [refreshMetrics, refreshQBankStats]);

  useEffect(() => {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', theme);
    }
    try {
      localStorage.setItem('ash-color-scheme', theme);
    } catch {
      // Ignore storage errors inside restricted environments.
    }
  }, [theme]);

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

  const handleOpenPath = async (targetPath: string) => {
    setErrorMessage(null);
    setStatusMessage('Đang mở PDF qua PDFium...');
    try {
      const res = await invoke<SpikeOpenPdfResult>('spike_open_pdf_path', { path: targetPath });
      setOpenBook(res);
      setPageIndex(0);
      setPageJumpInput('1');
      setStatusMessage(
        `Đã mở ${res.pageCount} trang trong ${res.openMs.toFixed(2)} ms`,
      );
      refreshMetrics();
    } catch (err) {
      setErrorMessage(String(err));
      setStatusMessage('Mở PDF thất bại');
    }
  };

  const handleAndroidSafImport = async () => {
    setErrorMessage(null);
    setStatusMessage('Đang mở Android SAF Document Picker...');
    try {
      const imported = await invoke<PickAndImportResult>('spike_pick_and_import_pdf');
      setPdfPathInput(imported.destPath);
      setStatusMessage(
        `Đã nhập SAF ${(imported.byteLength / (1024 * 1024)).toFixed(2)} MiB vào kho nội bộ`,
      );
      await handleOpenPath(imported.destPath);
    } catch (err) {
      setErrorMessage(String(err));
      setStatusMessage('Nhập SAF thất bại');
    }
  };

  const handleKeystoreSelfCheck = async () => {
    setErrorMessage(null);
    try {
      const res = await invoke<string>('spike_seal_unseal_self_check');
      setKeystoreStatus(res);
    } catch (err) {
      setKeystoreStatus(`Lỗi: ${String(err)}`);
    }
  };

  const runSlice1Action = async (action: () => Promise<void>) => {
    if (slice1BusyRef.current) {
      return;
    }
    slice1BusyRef.current = true;
    setIsSlice1Busy(true);
    try {
      await action();
    } finally {
      slice1BusyRef.current = false;
      setIsSlice1Busy(false);
    }
  };

  const handleSvgSelfCheck = async () =>
    runSlice1Action(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang chạy svg_render_self_check (resvg + Arimo)...');
      try {
        const res = await invoke<SvgSelfCheckResult>('svg_render_self_check');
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
    runSlice1Action(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang kiểm tra DPAPI / AndroidKeyStore...');
      try {
        const res = await invoke<string>('secret_sealer_self_check');
        setSecretSealerStatus(res);
        setSlice1Status(`Secret Sealer: ${res}`);
      } catch (err) {
        const msg = String(err);
        setSecretSealerStatus(`Lỗi: ${msg}`);
        setSlice1Error(msg);
        setSlice1Status('Kiểm tra Secret Sealer thất bại');
      }
    });

  const handleImportGmhsPath = async () =>
    runSlice1Action(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang nhập gói GMHS v1 (.zip)...');
      const started = performance.now();
      try {
        const summary = await invoke<ImportSummary>('qbank_import_gmhs_zip', {
          path: gmhsZipPath,
        });
        const elapsed = performance.now() - started;
        setImportSummary(summary);
        setImportMs(elapsed);
        setSlice1Status(
          `Đã nhập GMHS ${summary.catalogId} v${summary.catalogVersion} trong ${elapsed.toFixed(1)} ms`,
        );
        refreshQBankStats();
      } catch (err) {
        setSlice1Error(String(err));
        setSlice1Status('Nhập gói GMHS v1 thất bại');
      }
    });

  const handleAndroidSafImportGmhs = async () =>
    runSlice1Action(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang mở Android SAF chọn gói GMHS v1 (.zip)...');
      const started = performance.now();
      try {
        const summary = await invoke<ImportSummary>('qbank_pick_and_import_gmhs_zip_android');
        const elapsed = performance.now() - started;
        setImportSummary(summary);
        setImportMs(elapsed);
        setSlice1Status(
          `Đã nhập SAF GMHS ${summary.catalogId} v${summary.catalogVersion} trong ${elapsed.toFixed(1)} ms`,
        );
        refreshQBankStats();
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
      const hits = await invoke<FtsSearchHit[]>('qbank_search_fts', {
        query: queryText,
        entityKind: null,
        limit: 20,
      });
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

  const handleSearchFts = async (e: React.FormEvent) => {
    e.preventDefault();
    await runFtsSearch(ftsQuery);
  };

  const handleCreateBackup = async () =>
    runSlice1Action(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang tạo bản sao lưu ash_backup_v1.zip...');
      const started = performance.now();
      try {
        const trimmedDest = backupDestInput.trim();
        const res = await invoke<BackupResult>('backup_create_archive', {
          destPath: trimmedDest.length > 0 ? trimmedDest : null,
          includePdfs: includePdfsBackup,
        });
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
    runSlice1Action(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang khôi phục từ ash_backup_v1.zip...');
      const started = performance.now();
      try {
        const res = await invoke<RestoreResult>('backup_restore_archive', {
          zipPath: restoreZipInput,
        });
        const elapsed = performance.now() - started;
        setRestoreResult(res);
        setRestoreMs(elapsed);
        setSlice1Status(
          `Đã khôi phục schema v${res.schemaVersion}: ${res.restoredFiles} tệp trong ${elapsed.toFixed(1)} ms`,
        );
        refreshQBankStats();
      } catch (err) {
        setSlice1Error(String(err));
        setSlice1Status('Khôi phục bản sao lưu thất bại');
      }
    });

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!openBook) return;
    const parsed = Number.parseInt(pageJumpInput, 10);
    if (Number.isFinite(parsed)) {
      const clamped = Math.max(0, Math.min(openBook.pageCount - 1, parsed - 1));
      setPageIndex(clamped);
      setPageJumpInput(String(clamped + 1));
    }
  };

  const cacheMiB = (metrics.tile_cache_bytes / (1024 * 1024)).toFixed(2);

  return (
    <div className="min-h-screen px-4 py-4 md:px-6" style={{ backgroundColor: 'var(--ash-bg)', color: 'var(--ash-text)' }}>
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        <header
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3"
          style={{ backgroundColor: 'var(--ash-surface)', borderColor: 'var(--ash-border)' }}
        >
          <div>
            <h1 className="text-base font-semibold tracking-tight">
              Anesthesia Study Hub — Kiểm chứng Slice 0 &amp; Slice 1
            </h1>
            <p className="font-mono text-xs" style={{ color: 'var(--ash-text-muted)' }}>
              {runtimeInfo
                ? `${runtimeInfo.platform.toUpperCase()} · Kho: ${runtimeInfo.dataRoot}`
                : 'Đang đọc thông tin runtime...'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              className="inline-flex min-h-11 items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium"
              style={{
                backgroundColor: 'var(--ash-surface-alt)',
                borderColor: 'var(--ash-border)',
                color: 'var(--ash-text)',
              }}
            >
              {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
              <span>{theme === 'dark' ? 'Warm Archival Ivory' : 'Matte Obsidian'}</span>
            </button>
          </div>
        </header>

        <section
          className="grid gap-3 rounded-lg border p-4 md:grid-cols-12"
          style={{ backgroundColor: 'var(--ash-surface)', borderColor: 'var(--ash-border)' }}
        >
          <div className="flex flex-col gap-2 md:col-span-8">
            <label htmlFor="pdf-path-input" className="text-xs font-medium" style={{ color: 'var(--ash-text-muted)' }}>
              Đường dẫn tệp PDF cục bộ
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="pdf-path-input"
                type="text"
                value={pdfPathInput}
                onChange={(e) => setPdfPathInput(e.target.value)}
                placeholder="Nhập đường dẫn tệp PDF..."
                className="font-mono min-h-11 flex-1 rounded-md border px-3 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--ash-surface-alt)',
                  borderColor: 'var(--ash-border)',
                  color: 'var(--ash-text)',
                }}
              />
              <button
                type="button"
                onClick={() => void handleOpenPath(pdfPathInput)}
                className="inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-sm font-medium"
                style={{ backgroundColor: 'var(--ash-accent)', color: 'var(--ash-accent-text)' }}
              >
                <FolderOpen size={16} />
                <span>Mở tệp PDF</span>
              </button>
              {runtimeInfo?.platform === 'android' && (
                <button
                  type="button"
                  onClick={() => void handleAndroidSafImport()}
                  className="inline-flex min-h-11 items-center gap-2 rounded-md border px-4 text-sm font-medium"
                  style={{
                    backgroundColor: 'var(--ash-surface-alt)',
                    borderColor: 'var(--ash-border)',
                    color: 'var(--ash-text)',
                  }}
                >
                  <FileUp size={16} />
                  <span>Chọn PDF qua SAF</span>
                </button>
              )}
            </div>
            <p className="text-xs" style={{ color: errorMessage ? 'var(--ash-danger)' : 'var(--ash-text-muted)' }}>
              {errorMessage ?? statusMessage}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2 md:col-span-4">
            <div className="rounded-md border p-2.5" style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface-alt)' }}>
              <div className="text-xs" style={{ color: 'var(--ash-text-muted)' }}>TTFR trang</div>
              <div className="font-mono tabular-nums mt-1 text-base font-semibold" style={{ color: 'var(--ash-emerald)' }}>
                {ttfrMs !== null ? `${ttfrMs.toFixed(1)} ms` : '—'}
              </div>
            </div>
            <div className="rounded-md border p-2.5" style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface-alt)' }}>
              <div className="text-xs" style={{ color: 'var(--ash-text-muted)' }}>LRU Cache</div>
              <div className="font-mono tabular-nums mt-1 text-base font-semibold">
                {cacheMiB} MiB
              </div>
            </div>
            <div className="rounded-md border p-2.5" style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface-alt)' }}>
              <div className="text-xs" style={{ color: 'var(--ash-text-muted)' }}>Sách mở</div>
              <div className="font-mono tabular-nums mt-1 text-base font-semibold">
                {metrics.open_doc_count} / {runtimeInfo?.maxOpenDocs ?? 2}
              </div>
            </div>
          </div>
        </section>

        <section className="grid gap-4 lg:grid-cols-12">
          <div
            className="flex flex-col gap-3 rounded-lg border p-4 lg:col-span-8"
            style={{ backgroundColor: 'var(--ash-surface)', borderColor: 'var(--ash-border)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!openBook || pageIndex <= 0}
                  onClick={() => {
                    const next = Math.max(0, pageIndex - 1);
                    setPageIndex(next);
                    setPageJumpInput(String(next + 1));
                  }}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-3 text-sm disabled:opacity-40"
                  style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface-alt)' }}
                >
                  <ChevronLeft size={16} />
                  <span>Trước</span>
                </button>
                <form onSubmit={handleJumpSubmit} className="flex items-center gap-1.5">
                  <label htmlFor="page-jump-input" className="text-xs" style={{ color: 'var(--ash-text-muted)' }}>
                    Trang
                  </label>
                  <input
                    id="page-jump-input"
                    type="number"
                    min={1}
                    max={openBook?.pageCount ?? 1}
                    value={pageJumpInput}
                    onChange={(e) => setPageJumpInput(e.target.value)}
                    className="font-mono tabular-nums min-h-11 w-20 rounded-md border px-2 text-center text-sm"
                    style={{
                      backgroundColor: 'var(--ash-surface-alt)',
                      borderColor: 'var(--ash-border)',
                      color: 'var(--ash-text)',
                    }}
                  />
                  <span className="font-mono tabular-nums text-xs" style={{ color: 'var(--ash-text-muted)' }}>
                    / {openBook?.pageCount ?? 0}
                  </span>
                </form>
                <button
                  type="button"
                  disabled={!openBook || pageIndex >= openBook.pageCount - 1}
                  onClick={() => {
                    if (!openBook) return;
                    const next = Math.min(openBook.pageCount - 1, pageIndex + 1);
                    setPageIndex(next);
                    setPageJumpInput(String(next + 1));
                  }}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md border px-3 text-sm disabled:opacity-40"
                  style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface-alt)' }}
                >
                  <span>Sau</span>
                  <ChevronRight size={16} />
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                {[1000, 1500, 2000].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setScalePermille(s)}
                    className="font-mono tabular-nums min-h-11 rounded-md border px-3 text-xs font-medium"
                    style={{
                      borderColor: 'var(--ash-border)',
                      backgroundColor: scalePermille === s ? 'var(--ash-accent)' : 'var(--ash-surface-alt)',
                      color: scalePermille === s ? 'var(--ash-accent-text)' : 'var(--ash-text)',
                    }}
                  >
                    {s / 10}%
                  </button>
                ))}
              </div>
            </div>

            {openBook ? (
              <PdfSpikeViewer
                bookId={openBook.bookId}
                pageCount={openBook.pageCount}
                pageIndex={pageIndex}
                scalePermille={scalePermille}
                onMeasureTtfrMs={setTtfrMs}
                onMetricsRefresh={refreshMetrics}
                onError={(msg) => setErrorMessage(msg)}
              />
            ) : (
              <div
                className="flex min-h-72 items-center justify-center rounded-md border border-dashed p-6 text-sm"
                style={{ borderColor: 'var(--ash-border)', color: 'var(--ash-text-muted)' }}
              >
                Chưa mở sách PDF. Nhập đường dẫn trên Windows hoặc chọn PDF qua SAF trên Android.
              </div>
            )}
          </div>

          <aside
            className="flex flex-col gap-4 rounded-lg border p-4 lg:col-span-4"
            style={{ backgroundColor: 'var(--ash-surface)', borderColor: 'var(--ash-border)' }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Keyboard size={16} />
                <span>Kiểm thử gõ Telex và phím tắt</span>
              </div>
              <span
                className="font-mono tabular-nums rounded px-2 py-0.5 text-xs font-medium"
                style={{ backgroundColor: 'var(--ash-surface-alt)', color: 'var(--ash-amber)' }}
              >
                Hits: {shortcutHits} ({lastShortcutKey})
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="telex-input" className="text-xs font-medium" style={{ color: 'var(--ash-text-muted)' }}>
                Ô kiểm tra UniKey / Gboard (gõ: gây mê hồi sức)
              </label>
              <input
                id="telex-input"
                type="text"
                value={telexInput}
                onChange={(e) => setTelexInput(e.target.value)}
                placeholder="Gõ tiếng Việt có dấu..."
                className="min-h-11 rounded-md border px-3 text-sm"
                style={{
                  backgroundColor: 'var(--ash-surface-alt)',
                  borderColor: 'var(--ash-border)',
                  color: 'var(--ash-text)',
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="telex-note" className="text-xs font-medium" style={{ color: 'var(--ash-text-muted)' }}>
                Ghi chú nhiều dòng và kiểm tra dán chữ từ PDF
              </label>
              <textarea
                id="telex-note"
                rows={4}
                value={telexNote}
                onChange={(e) => setTelexNote(e.target.value)}
                placeholder="Gõ câu lâm sàng hoặc Ctrl+V văn bản PDF vừa chọn..."
                className="rounded-md border p-3 text-sm"
                style={{
                  backgroundColor: 'var(--ash-surface-alt)',
                  borderColor: 'var(--ash-border)',
                  color: 'var(--ash-text)',
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="clipboard-probe" className="text-xs font-medium" style={{ color: 'var(--ash-text-muted)' }}>
                Ô kiểm chứng văn bản sao chép (Ctrl+C từ PDF)
              </label>
              <input
                id="clipboard-probe"
                type="text"
                value={clipboardProbe}
                onChange={(e) => setClipboardProbe(e.target.value)}
                placeholder="Dán đoạn chữ vừa chọn trên trang PDF..."
                className="font-mono min-h-11 rounded-md border px-3 text-xs"
                style={{
                  backgroundColor: 'var(--ash-surface-alt)',
                  borderColor: 'var(--ash-border)',
                  color: 'var(--ash-text)',
                }}
              />
            </div>

            <div className="border-t pt-3" style={{ borderColor: 'var(--ash-border)' }}>
              <div className="mb-2 flex items-center justify-between text-xs">
                <span style={{ color: 'var(--ash-text-muted)' }}>AndroidKeyStore AES-256-GCM</span>
                <span className="font-mono" style={{ color: 'var(--ash-cobalt)' }}>{keystoreStatus}</span>
              </div>
              <button
                type="button"
                onClick={() => void handleKeystoreSelfCheck()}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border px-3 text-sm font-medium"
                style={{
                  backgroundColor: 'var(--ash-surface-alt)',
                  borderColor: 'var(--ash-border)',
                  color: 'var(--ash-text)',
                }}
              >
                <ShieldCheck size={16} />
                <span>Tự kiểm tra Keystore Bridge</span>
              </button>
            </div>
          </aside>
        </section>

        <section
          aria-label="Kiểm chứng Slice 1"
          className="flex min-w-0 flex-col gap-4 rounded-lg border p-4"
          style={{ backgroundColor: 'var(--ash-surface)', borderColor: 'var(--ash-border)' }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3" style={{ borderColor: 'var(--ash-border)' }}>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Database size={16} />
                <span>Kiểm chứng Slice 1 — SQLite + GMHS v1 + resvg Arimo + Backup</span>
              </div>
              <p className="mt-1 break-words text-xs" style={{ color: slice1Error ? 'var(--ash-danger)' : 'var(--ash-text-muted)' }}>
                {slice1Error ?? slice1Status}
              </p>
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <div className="font-mono tabular-nums max-w-full break-words rounded-md border px-2.5 py-1.5 text-xs" style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface-alt)' }}>
                {qbankStats
                  ? `Sources: ${qbankStats.sourceCount} · Releases: ${qbankStats.releaseCount} · Modules: ${qbankStats.moduleCount} · Lessons: ${qbankStats.lessonCount} · Questions: ${qbankStats.questionCount} · Cases: ${qbankStats.caseCount} · SVG: ${qbankStats.svgAssetCount}`
                  : qbankStatsError
                    ? `Không tải được QBankStats: ${qbankStatsError}`
                    : 'Đang tải QBankStats...'}
              </div>
              <button
                type="button"
                disabled={isSlice1Busy}
                onClick={() => refreshQBankStats()}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-md border px-3 text-xs font-medium disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--ash-surface-alt)',
                  borderColor: 'var(--ash-border)',
                  color: 'var(--ash-text)',
                }}
              >
                <RefreshCw size={14} />
                <span>Làm mới QBankStats</span>
              </button>
            </div>
          </div>

          <div className="grid min-w-0 gap-4 lg:grid-cols-12">
            <div
              className="flex min-w-0 flex-col gap-3 rounded-md border p-3 lg:col-span-6"
              style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface-alt)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <ImageIcon size={16} />
                  <span>Vẽ SVG nội tuyến (resvg + Arimo) &amp; Secret Sealer</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={isSlice1Busy}
                    onClick={() => void handleSvgSelfCheck()}
                    className="inline-flex min-h-11 items-center gap-2 rounded-md px-3 text-xs font-medium disabled:opacity-50"
                    style={{ backgroundColor: 'var(--ash-accent)', color: 'var(--ash-accent-text)' }}
                  >
                    <ImageIcon size={14} />
                    <span>Kiểm tra SVG Arimo</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSlice1Busy}
                    onClick={() => void handleSecretSealerSelfCheck()}
                    className="inline-flex min-h-11 items-center gap-2 rounded-md border px-3 text-xs font-medium disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--ash-surface)',
                      borderColor: 'var(--ash-border)',
                      color: 'var(--ash-text)',
                    }}
                  >
                    <ShieldCheck size={14} />
                    <span>Kiểm tra DPAPI / Keystore</span>
                  </button>
                </div>
              </div>

              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded border px-2.5 py-2 text-xs" style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface)' }}>
                <span style={{ color: 'var(--ash-text-muted)' }}>Secret Sealer (DPAPI / AndroidKeyStore):</span>
                <span className="font-mono min-w-0 break-words" style={{ color: 'var(--ash-cobalt)' }}>{secretSealerStatus}</span>
              </div>

              {svgCheck ? (
                <div className="flex min-w-0 flex-col gap-2 rounded border p-2.5" style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface)' }}>
                  <div className="font-mono tabular-nums break-all text-xs" style={{ color: 'var(--ash-text-muted)' }}>
                    sha256: {svgCheck.sha256}
                  </div>
                  <div className="font-mono tabular-nums break-words text-xs" style={{ color: 'var(--ash-emerald)' }}>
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
                    style={{ borderColor: 'var(--ash-border)' }}
                  />
                </div>
              ) : (
                <div className="rounded border border-dashed p-3 text-xs" style={{ borderColor: 'var(--ash-border)', color: 'var(--ash-text-muted)' }}>
                  Nhấn &ldquo;Kiểm tra SVG Arimo&rdquo; để vẽ SVG tiếng Việt qua resvg và tải &lt;img&gt; từ https://ashmedia.localhost/svg/...
                </div>
              )}
            </div>

            <div
              className="flex min-w-0 flex-col gap-3 rounded-md border p-3 lg:col-span-6"
              style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface-alt)' }}
            >
              <div className="flex items-center gap-2 text-sm font-medium">
                <FileArchive size={16} />
                <span>Nhập gói GMHS v1 (.zip)</span>
              </div>

              <div className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor="gmhs-zip-input" className="text-xs" style={{ color: 'var(--ash-text-muted)' }}>
                  Đường dẫn gói GMHS v1 .zip (Desktop) hoặc chọn qua Android SAF
                </label>
                <div className="flex min-w-0 flex-wrap gap-2">
                  <input
                    id="gmhs-zip-input"
                    type="text"
                    value={gmhsZipPath}
                    onChange={(e) => setGmhsZipPath(e.target.value)}
                    placeholder="Nhập đường dẫn tệp GMHS v1 .zip..."
                    className="font-mono min-h-11 min-w-0 w-full flex-1 basis-48 rounded-md border px-3 text-xs outline-none"
                    style={{
                      backgroundColor: 'var(--ash-surface)',
                      borderColor: 'var(--ash-border)',
                      color: 'var(--ash-text)',
                    }}
                  />
                  <button
                    type="button"
                    disabled={isSlice1Busy}
                    onClick={() => void handleImportGmhsPath()}
                    className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md px-3 text-xs font-medium disabled:opacity-50"
                    style={{ backgroundColor: 'var(--ash-accent)', color: 'var(--ash-accent-text)' }}
                  >
                    <FolderOpen size={14} />
                    <span>Nhập GMHS .zip</span>
                  </button>
                  {runtimeInfo?.platform === 'android' && (
                    <button
                      type="button"
                      disabled={isSlice1Busy}
                      onClick={() => void handleAndroidSafImportGmhs()}
                      className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md border px-3 text-xs font-medium disabled:opacity-50"
                      style={{
                        backgroundColor: 'var(--ash-surface)',
                        borderColor: 'var(--ash-border)',
                        color: 'var(--ash-text)',
                      }}
                    >
                      <FileUp size={14} />
                      <span>Chọn GMHS qua SAF</span>
                    </button>
                  )}
                </div>
              </div>

              {importSummary ? (
                <div className="font-mono tabular-nums flex min-w-0 flex-col gap-1 rounded border p-2.5 text-xs" style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface)' }}>
                  <div className="break-words">
                    Catalog: {importSummary.catalogId} v{importSummary.catalogVersion} · Release #{importSummary.releaseId} · replay={String(importSummary.replay)} · {importMs !== null ? `${importMs.toFixed(1)} ms` : '—'}
                  </div>
                  <div style={{ color: 'var(--ash-emerald)' }}>
                    new={importSummary.newCount} · changed={importSummary.changedCount} · unchanged={importSummary.unchangedCount} · svg={importSummary.svgAssetCount} · srsReset={importSummary.srsCardsReset}
                  </div>
                  <div className="break-all" style={{ color: 'var(--ash-text-muted)' }}>runId: {importSummary.runId}</div>
                </div>
              ) : (
                <div className="rounded border border-dashed p-3 text-xs" style={{ borderColor: 'var(--ash-border)', color: 'var(--ash-text-muted)' }}>
                  Chưa nhập gói GMHS v1 nào trong phiên này.
                </div>
              )}
            </div>

            <div
              className="flex min-w-0 flex-col gap-3 rounded-md border p-3 lg:col-span-6"
              style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface-alt)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Search size={16} />
                  <span>Tìm kiếm FTS5 tiếng Việt (có dấu &amp; không dấu / đ)</span>
                </div>
                <span className="font-mono tabular-nums text-xs" style={{ color: 'var(--ash-emerald)' }}>
                  {ftsMs !== null ? `${ftsHits.length} hits · ${ftsMs.toFixed(2)} ms` : 'Chưa tìm'}
                </span>
              </div>

              <form onSubmit={(e) => void handleSearchFts(e)} className="flex min-w-0 flex-wrap gap-2">
                <input
                  id="fts-query-input"
                  aria-label="Từ khóa tìm kiếm FTS5 tiếng Việt"
                  type="text"
                  value={ftsQuery}
                  onChange={(e) => setFtsQuery(e.target.value)}
                  placeholder="Ví dụ: đường thở khó hoặc duong tho kho..."
                  className="min-h-11 min-w-0 w-full flex-1 basis-48 rounded-md border px-3 text-sm outline-none"
                  style={{
                    backgroundColor: 'var(--ash-surface)',
                    borderColor: 'var(--ash-border)',
                    color: 'var(--ash-text)',
                  }}
                />
                <button
                  type="submit"
                  className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md px-4 text-xs font-medium"
                  style={{ backgroundColor: 'var(--ash-accent)', color: 'var(--ash-accent-text)' }}
                >
                  <Search size={14} />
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
                    className="inline-flex min-h-11 items-center rounded border px-2.5 text-xs"
                    style={{
                      backgroundColor: 'var(--ash-surface)',
                      borderColor: 'var(--ash-border)',
                      color: 'var(--ash-text-muted)',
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
                      className="rounded border p-2 text-xs"
                      style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface)' }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold" style={{ color: 'var(--ash-cobalt)' }}>
                          [{hit.entity_kind}] {hit.entity_id}
                        </span>
                        <span className="font-mono tabular-nums" style={{ color: 'var(--ash-text-muted)' }}>
                          rank: {hit.rank.toFixed(3)}
                        </span>
                      </div>
                      <div className="mt-1 font-medium">{hit.title_nfc}</div>
                      <div className="mt-0.5" style={{ color: 'var(--ash-text-muted)' }}>
                        {hit.snippet}
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="rounded border border-dashed p-3 text-xs" style={{ borderColor: 'var(--ash-border)', color: 'var(--ash-text-muted)' }}>
                    Nhập từ khóa tiếng Việt có dấu hoặc không dấu (kể cả chữ đ/d) rồi nhấn Tìm FTS5.
                  </div>
                )}
              </div>
            </div>

            <div
              className="flex min-w-0 flex-col gap-3 rounded-md border p-3 lg:col-span-6"
              style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface-alt)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium">
                  <Archive size={16} />
                  <span>Sao lưu &amp; Khôi phục (ash_backup_v1.zip)</span>
                </div>
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 text-xs">
                  <input
                    id="backup-include-pdfs"
                    type="checkbox"
                    checked={includePdfsBackup}
                    onChange={(e) => setIncludePdfsBackup(e.target.checked)}
                  />
                  <span>Bao gồm PDF (includePdfs)</span>
                </label>
              </div>

              <div className="flex min-w-0 flex-wrap gap-2">
                <input
                  id="backup-dest-input"
                  aria-label="Đường dẫn tệp sao lưu đích (tùy chọn)"
                  type="text"
                  value={backupDestInput}
                  onChange={(e) => setBackupDestInput(e.target.value)}
                  placeholder="Để trống để ghi mặc định vào data/backups/ash_backup_*.zip"
                  className="font-mono min-h-11 min-w-0 w-full flex-1 basis-48 rounded-md border px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--ash-surface)',
                    borderColor: 'var(--ash-border)',
                    color: 'var(--ash-text)',
                  }}
                />
                <button
                  type="button"
                  disabled={isSlice1Busy}
                  onClick={() => void handleCreateBackup()}
                  className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md px-3 text-xs font-medium disabled:opacity-50"
                  style={{ backgroundColor: 'var(--ash-accent)', color: 'var(--ash-accent-text)' }}
                >
                  <Archive size={14} />
                  <span>Tạo Backup</span>
                </button>
              </div>

              {backupResult && (
                <div className="font-mono tabular-nums flex min-w-0 flex-col gap-1 rounded border p-2 text-xs" style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface)' }}>
                  <div className="break-all">path: {backupResult.archivePath}</div>
                  <div className="break-words" style={{ color: 'var(--ash-emerald)' }}>
                    {backupResult.archiveBytes} B · files={backupResult.fileCount} · includesPdfs={String(backupResult.includesPdfs)} · pruned={backupResult.prunedCount} · {backupMs !== null ? `${backupMs.toFixed(1)} ms` : '—'}
                  </div>
                  <div className="break-all" style={{ color: 'var(--ash-text-muted)' }}>
                    sha256: {backupResult.archiveSha256}
                  </div>
                </div>
              )}

              <div className="flex min-w-0 flex-wrap gap-2">
                <input
                  id="restore-zip-input"
                  aria-label="Đường dẫn tệp sao lưu để khôi phục"
                  type="text"
                  value={restoreZipInput}
                  onChange={(e) => setRestoreZipInput(e.target.value)}
                  placeholder="Đường dẫn tệp ash_backup_*.zip để khôi phục..."
                  className="font-mono min-h-11 min-w-0 w-full flex-1 basis-48 rounded-md border px-3 text-xs outline-none"
                  style={{
                    backgroundColor: 'var(--ash-surface)',
                    borderColor: 'var(--ash-border)',
                    color: 'var(--ash-text)',
                  }}
                />
                <button
                  type="button"
                  disabled={isSlice1Busy}
                  onClick={() => void handleRestoreBackup()}
                  className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-md border px-3 text-xs font-medium disabled:opacity-50"
                  style={{
                    backgroundColor: 'var(--ash-surface)',
                    borderColor: 'var(--ash-border)',
                    color: 'var(--ash-text)',
                  }}
                >
                  <RotateCcw size={14} />
                  <span>Khôi phục Backup</span>
                </button>
              </div>

              {restoreResult && (
                <div className="font-mono tabular-nums rounded border p-2 text-xs" style={{ borderColor: 'var(--ash-border)', backgroundColor: 'var(--ash-surface)', color: 'var(--ash-emerald)' }}>
                  Khôi phục OK: schema v{restoreResult.schemaVersion} · restoredFiles={restoreResult.restoredFiles} · restoredPdfs={restoreResult.restoredPdfs} · {restoreMs !== null ? `${restoreMs.toFixed(1)} ms` : '—'}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

export default App;
