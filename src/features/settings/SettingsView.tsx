import {
  Archive,
  FileUp,
  FolderOpen,
  Image as ImageIcon,
  Moon,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sun,
  Type,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import type { SurfaceMode } from '../../app/AppShell';
import { shouldIgnoreGlobalShortcut } from '../../lib/keyboard';
import { buildSvgMediaUrl } from '../../lib/protocol';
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
import { SyncAndBackupPanel } from './SyncAndBackupPanel';

export type SettingsTab = 'general' | 'content' | 'sync' | 'diagnostics';

export interface SettingsViewProps {
  theme?: 'dark' | 'light';
  onToggleTheme?: () => void;
  surfaceMode?: SurfaceMode;
  onSurfaceModeChange?: (mode: SurfaceMode) => void;
  serifReading?: boolean;
  onToggleSerif?: () => void;
  initialTab?: SettingsTab;
  settingsTabSeq?: number;
  onTabChange?: (tab: SettingsTab) => void;
}

const SETTINGS_TABS: { id: SettingsTab; label: string }[] = [
  { id: 'general', label: 'Chung' },
  { id: 'content', label: 'Học liệu' },
  { id: 'sync', label: 'Đồng bộ & Sao lưu' },
  { id: 'diagnostics', label: 'Kỹ thuật' },
];

const TRACKED_STUDY_KEYS = new Set(['1', '2', '3', '4', 'h', 'H', 'c', 'C', ' ', 'Enter']);

export function SettingsView({
  theme = 'dark',
  onToggleTheme,
  surfaceMode = 'hybrid',
  onSurfaceModeChange,
  serifReading = false,
  onToggleSerif,
  initialTab = 'general',
  settingsTabSeq = 0,
  onTabChange,
}: SettingsViewProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);

  useEffect(() => setActiveTab(initialTab), [initialTab, settingsTabSeq]);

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

  const [telexInput, setTelexInput] = useState<string>('');
  const [telexNote, setTelexNote] = useState<string>('');
  const [clipboardProbe, setClipboardProbe] = useState<string>('');
  const [shortcutHits, setShortcutHits] = useState<number>(0);
  const [lastShortcutKey, setLastShortcutKey] = useState<string>('—');
  const [isComposing, setIsComposing] = useState<boolean>(false);

  const [keystoreStatus, setKeystoreStatus] = useState<string>('Chưa kiểm tra');
  const [secretSealerStatus, setSecretSealerStatus] = useState<string>('Chưa kiểm tra');

  const [slice1Status, setSlice1Status] = useState<string>('Sẵn sàng');
  const [slice1Error, setSlice1Error] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const busyRef = useRef<boolean>(false);

  const [svgCheck, setSvgCheck] = useState<SvgSelfCheckResult | null>(null);
  const [svgRunSeq, setSvgRunSeq] = useState<number>(0);
  const [svgImgStatus, setSvgImgStatus] = useState<string>('Chưa kiểm tra');
  const svgImgStartRef = useRef<number>(0);

  const [gmhsZipPath, setGmhsZipPath] = useState<string>('');
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
  const [importMs, setImportMs] = useState<number | null>(null);
  const [qbankStats, setQbankStats] = useState<QBankStats | null>(null);
  const [qbankStatsError, setQbankStatsError] = useState<string | null>(null);

  const ftsReqSeqRef = useRef<number>(0);
  const ftsComposingRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);
  const loadSeqRef = useRef({
    metrics: 0,
    knowledge: 0,
    qbank: 0,
    books: 0,
    backups: 0,
    runtime: 0,
  });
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
        const msg = String(err);
        setQbankStatsError(msg);
        setSlice1Error(msg);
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
          setRuntimeError(String(err));
        }
      });

    refreshMetrics();
    refreshQBankStats();
    refreshKnowledgeStats();
    refreshSummaryCounts();
    return () => {
      unmountedRef.current = true;
    };
  }, [refreshMetrics, refreshQBankStats, refreshKnowledgeStats, refreshSummaryCounts]);

  useEffect(() => {
    if (activeTab !== 'diagnostics') {
      return;
    }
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
  }, [activeTab, isComposing]);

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
      if (!unmountedRef.current) {
        setIsBusy(false);
      }
    }
  };

  const handleSvgSelfCheck = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang kiểm tra vẽ SVG Arimo...');
      try {
        const res = await ashApi.svgRenderSelfCheck();
        svgImgStartRef.current = performance.now();
        setSvgRunSeq((seq) => seq + 1);
        setSvgCheck(res);
        setSvgImgStatus('Đang tải ảnh...');
        setSlice1Status(
          `SVG Arimo đạt: ${res.width}x${res.height} px, ${res.pngBytes} B (${res.renderMs.toFixed(2)} ms)`,
        );
      } catch (err) {
        setSlice1Error(String(err));
        setSlice1Status('Kiểm tra SVG thất bại');
      }
    });

  const handleSecretSealerSelfCheck = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      try {
        const res = await ashApi.secretSealerSelfCheck();
        setSecretSealerStatus(res);
        setSlice1Status(`Secret Sealer: ${res}`);
      } catch (err) {
        const msg = String(err);
        setSecretSealerStatus(`Lỗi: ${msg}`);
        setSlice1Error(msg);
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

  const handlePickGmhsPath = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      try {
        const path = await ashApi.qbankPickGmhsZipWindows();
        if (path !== null) setGmhsZipPath(path);
      } catch (err) {
        setSlice1Error(String(err));
      }
    });

  const handleImportGmhsPath = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      const trimmed = gmhsZipPath.trim();
      if (!trimmed) {
        setSlice1Error('Chưa nhập đường dẫn tệp .zip');
        return;
      }
      setSlice1Status('Đang nhập bộ đề GMHS...');
      const started = performance.now();
      try {
        const summary = await ashApi.qbankImportGmhsZip(trimmed);
        const elapsed = performance.now() - started;
        setImportSummary(summary);
        setImportMs(elapsed);
        setSlice1Status(
          `Đã nhập ${summary.catalogId} v${summary.catalogVersion} trong ${elapsed.toFixed(1)} ms`,
        );
        refreshQBankStats();
        refreshKnowledgeStats();
      } catch (err) {
        setSlice1Error(String(err));
      }
    });

  const handleAndroidSafImportGmhs = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      setSlice1Status('Đang mở chọn tệp bộ đề...');
      const started = performance.now();
      try {
        const summary = await ashApi.qbankPickAndImportGmhsZipAndroid();
        const elapsed = performance.now() - started;
        setImportSummary(summary);
        setImportMs(elapsed);
        setSlice1Status(
          `Đã nhập ${summary.catalogId} v${summary.catalogVersion} trong ${elapsed.toFixed(1)} ms`,
        );
        refreshQBankStats();
        refreshKnowledgeStats();
      } catch (err) {
        setSlice1Error(String(err));
      }
    });

  const runFtsSearch = async (queryText: string) => {
    const reqId = ++ftsReqSeqRef.current;
    setSlice1Error(null);
    const started = performance.now();
    try {
      const hits = await ashApi.qbankSearchFts(queryText, null, 20);
      if (unmountedRef.current || reqId !== ftsReqSeqRef.current) {
        return;
      }
      const elapsed = performance.now() - started;
      setFtsHits(hits);
      setFtsMs(elapsed);
    } catch (err) {
      if (unmountedRef.current || reqId !== ftsReqSeqRef.current) {
        return;
      }
      setSlice1Error(String(err));
    }
  };

  const handleSearchFts = async (event: FormEvent) => {
    event.preventDefault();
    await runFtsSearch(ftsQuery);
  };

  const handleCreateBackup = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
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
        refreshSummaryCounts();
      } catch (err) {
        setSlice1Error(String(err));
      }
    });

  const handleRestoreBackup = async () =>
    runBusyAction(async () => {
      setSlice1Error(null);
      const started = performance.now();
      try {
        const res = await ashApi.backupRestoreArchive(restoreZipInput);
        const elapsed = performance.now() - started;
        setRestoreResult(res);
        setRestoreMs(elapsed);
        refreshQBankStats();
        refreshKnowledgeStats();
        refreshMetrics();
        refreshSummaryCounts();
      } catch (err) {
        setSlice1Error(String(err));
      }
    });

  const cacheMiB = (pdfMetrics.tile_cache_bytes / (1024 * 1024)).toFixed(2);
  const isLightTheme = theme === 'light';

  return (
    <div className="settings-wrap" data-testid="settings-view">
      <h1 className="settings-title">Cài đặt</h1>

      <div className="settings-tabs" role="tablist" aria-label="Nhóm cài đặt">
        {SETTINGS_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`settings-tab-${tab.id}`}
            aria-selected={activeTab === tab.id}
            aria-controls={`settings-panel-${tab.id}`}
            onClick={() => {
              setActiveTab(tab.id);
              onTabChange?.(tab.id);
            }}
            className="settings-tab"
          >
            {tab.label}
          </button>
        ))}
      </div>

      {slice1Error && (
        <div
          role="alert"
          className="settings-alert"
          style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
        >
          {slice1Error}
        </div>
      )}

      {/* TAB 1: CHUNG */}
      {activeTab === 'general' && (
        <div
          id="settings-panel-general"
          role="tabpanel"
          aria-labelledby="settings-tab-general"
          className="flex flex-col gap-6"
        >
          <section className="settings-section" aria-label="Hiển thị">
            <h2 className="settings-section-title">Hiển thị</h2>

            <div className="settings-group ash-paper-surface">
              <div className="settings-row">
                <div className="settings-row-main">
                  <div className="settings-row-label">Giao diện</div>
                  <div className="settings-row-desc">
                    Chọn nền sáng hoặc tối cho khung ứng dụng.
                  </div>
                </div>
                <div className="settings-segmented" role="group" aria-label="Chọn giao diện">
                  <button
                    type="button"
                    aria-pressed={!isLightTheme}
                    onClick={() => {
                      if (isLightTheme) {
                        onToggleTheme?.();
                      }
                    }}
                    className="settings-seg-btn"
                  >
                    <Moon size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Tối</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={isLightTheme}
                    onClick={() => {
                      if (!isLightTheme) {
                        onToggleTheme?.();
                      }
                    }}
                    className="settings-seg-btn"
                  >
                    <Sun size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Sáng</span>
                  </button>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-main">
                  <div className="settings-row-label">Nền khi dùng giao diện tối</div>
                  <div className="settings-row-desc" id="surface-mode-hint">
                    {isLightTheme
                      ? 'Lựa chọn này có hiệu lực khi chuyển sang giao diện tối.'
                      : surfaceMode === 'uniform'
                        ? 'Nền giấy ngà đã tắt để giảm chói khi trực đêm.'
                        : 'Chọn Thuần tối để tắt nền giấy ngà khi trực đêm.'}
                  </div>
                </div>
                <div
                  className="settings-segmented"
                  role="group"
                  aria-label="Nền khi dùng giao diện tối"
                  aria-describedby="surface-mode-hint"
                >
                  <button
                    type="button"
                    className="settings-seg-btn"
                    aria-pressed={surfaceMode === 'hybrid'}
                    onClick={() => onSurfaceModeChange?.('hybrid')}
                  >
                    Giấy ngà
                  </button>
                  <button
                    type="button"
                    className="settings-seg-btn"
                    aria-pressed={surfaceMode === 'uniform'}
                    onClick={() => onSurfaceModeChange?.('uniform')}
                  >
                    Thuần tối
                  </button>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-main">
                  <div className="settings-row-label">Phông chữ đọc</div>
                  <div className="settings-row-desc">
                    Áp dụng cho văn bản câu hỏi và giải thích
                  </div>
                </div>
                <div className="settings-segmented" role="group" aria-label="Chọn phông chữ đọc">
                  <button
                    type="button"
                    aria-pressed={!serifReading}
                    onClick={() => {
                      if (serifReading) {
                        onToggleSerif?.();
                      }
                    }}
                    className="settings-seg-btn"
                  >
                    <Type size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Sans</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={Boolean(serifReading)}
                    onClick={() => {
                      if (!serifReading) {
                        onToggleSerif?.();
                      }
                    }}
                    className="settings-seg-btn"
                  >
                    <Type size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Serif</span>
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section className="settings-section" aria-label="Kho học tập">
            <h2 className="settings-section-title">Kho học tập</h2>

            <div className="settings-group settings-stats-strip">
              <div className="settings-stat-cell">
                <span className="settings-row-desc">Câu hỏi QBank</span>
                <span className="settings-stat-num">
                  {qbankStats ? qbankStats.questionCount : '—'}
                </span>
                <span className="settings-row-meta">
                  {qbankStats ? `${qbankStats.moduleCount} chuyên đề` : 'Chưa tải'}
                </span>
              </div>

              <div className="settings-stat-cell">
                <span className="settings-row-desc">Sách PDF</span>
                <span className="settings-stat-num">
                  {bookCount !== null ? bookCount : '—'}
                </span>
                <span className="settings-row-meta">Thư viện trên máy</span>
              </div>

              <div className="settings-stat-cell">
                <span className="settings-row-desc">Bản sao lưu</span>
                <span className="settings-stat-num">
                  {backupCount !== null ? backupCount : '—'}
                </span>
                <span className="settings-row-meta">Giữ tối đa 7 bản</span>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: HỌC LIỆU */}
      {activeTab === 'content' && (
        <div
          id="settings-panel-content"
          role="tabpanel"
          aria-labelledby="settings-tab-content"
          className="flex flex-col gap-6"
        >
          <section className="settings-section" aria-label="Nhập bộ đề GMHS">
            <h2 className="settings-section-title">Thêm bộ câu hỏi</h2>

            <div className="settings-group">
              <div className="settings-row">
                <div className="settings-row-main">
                  <label htmlFor="settings-gmhs-zip-input" className="settings-row-label block">
                    Bộ câu hỏi gây mê hồi sức (.zip)
                  </label>
                  <div className="settings-row-desc">
                    Chọn tệp GMHS v1 (.zip) để thêm câu hỏi hoặc cập nhật bộ đề đã có
                  </div>
                </div>

                {runtimeInfo?.platform === 'windows' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handlePickGmhsPath()}
                    className="settings-btn-ghost"
                  >
                    <FolderOpen size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Chọn tệp .zip</span>
                  </button>
                )}
                {runtimeInfo?.platform === 'android' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleAndroidSafImportGmhs()}
                    className="settings-btn-primary"
                  >
                    <FileUp size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Chọn bộ câu hỏi (.zip)</span>
                  </button>
                )}
              </div>

              {runtimeInfo?.platform !== 'android' && (
              <div className="settings-row">
                <div className="flex w-full flex-wrap items-center gap-2">
                  <input
                    id="settings-gmhs-zip-input"
                    type="text"
                    value={gmhsZipPath}
                    onChange={(e) => setGmhsZipPath(e.target.value)}
                    placeholder="Đường dẫn tệp GMHS v1 (.zip)"
                    className="settings-input font-mono min-w-0 flex-1"
                  />
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleImportGmhsPath()}
                    className="settings-btn-primary shrink-0"
                  >
                    <FileUp size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Nhập gói</span>
                  </button>
                </div>
              </div>
              )}

              {importSummary && (
                <div className="settings-inline-note" style={{ color: 'var(--ok)' }}>
                  {importSummary.catalogId} v{importSummary.catalogVersion} · +{importSummary.newCount} mới · {importSummary.changedCount} cập nhật · {importSummary.svgAssetCount} SVG · {importMs !== null ? `${importMs.toFixed(1)} ms` : '—'}
                </div>
              )}
            </div>
          </section>
          <section className="settings-section" aria-label="Ngân hàng câu hỏi">
            <div className="flex items-center justify-between gap-2">
              <h2 className="settings-section-title">Ngân hàng câu hỏi</h2>
              <button
                type="button"
                disabled={isBusy}
                onClick={refreshQBankStats}
                className="settings-btn-ghost"
              >
                <RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Làm mới</span>
              </button>
            </div>

            <div className="settings-group settings-stats-strip settings-stats-strip--4">
              <div className="settings-stat-cell">
                <span className="settings-row-desc">Câu hỏi</span>
                <span className="settings-stat-num">
                  {qbankStats ? qbankStats.questionCount : '—'}
                </span>
              </div>
              <div className="settings-stat-cell">
                <span className="settings-row-desc">Chuyên đề</span>
                <span className="settings-stat-num">
                  {qbankStats ? qbankStats.moduleCount : '—'}
                </span>
              </div>
              <div className="settings-stat-cell">
                <span className="settings-row-desc">Ca lâm sàng</span>
                <span className="settings-stat-num">
                  {qbankStats ? qbankStats.caseCount : '—'}
                </span>
              </div>
              <div className="settings-stat-cell">
                <span className="settings-row-desc">Hình minh họa</span>
                <span className="settings-stat-num">
                  {qbankStats ? qbankStats.svgAssetCount : '—'}
                </span>
              </div>
            </div>
          </section>


        </div>
      )}

      {/* TAB 3: ĐỒNG BỘ & SAO LƯU */}
      {activeTab === 'sync' && (
        <div
          id="settings-panel-sync"
          role="tabpanel"
          aria-labelledby="settings-tab-sync"
        >
          <SyncAndBackupPanel
            platform={runtimeInfo?.platform}
            onDataChanged={() => {
              refreshQBankStats();
              refreshKnowledgeStats();
              refreshMetrics();
              refreshSummaryCounts();
            }}
          />
        </div>
      )}

      {/* TAB 4: KỸ THUẬT */}
      {activeTab === 'diagnostics' && (
        <div
          id="settings-panel-diagnostics"
          role="tabpanel"
          aria-labelledby="settings-tab-diagnostics"
          className="flex flex-col gap-6"
        >
          <section className="settings-section" aria-label="Thông số hệ thống">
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
                className="settings-btn-ghost"
              >
                <RefreshCw size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Làm mới</span>
              </button>
            </div>

            <div className="settings-group">
              <div className="settings-row">
                <div className="settings-row-main">
                  <div className="settings-row-label">Kho dữ liệu</div>
                  <div className="settings-row-meta break-all">
                    {runtimeError
                      ? runtimeError
                      : runtimeInfo
                        ? `${runtimeInfo.platform.toUpperCase()} · ${runtimeInfo.dataRoot}`
                        : 'Đang đọc runtime...'}
                  </div>
                </div>
                <div className="settings-row-meta">{slice1Status}</div>
              </div>

              <div className="settings-row">
                <div className="settings-row-main">
                  <div className="settings-row-label">Bộ nhớ PDFium &amp; KnowledgeIndex</div>
                  <div className="settings-row-meta">
                    Cache {cacheMiB} MiB ({pdfMetrics.tile_cache_entries} tiles) · Mở {pdfMetrics.open_doc_count}/2 ·{' '}
                    {knowledgeStats
                      ? `${knowledgeStats.uniqueTermCount} thuật ngữ (${knowledgeStats.evidenceCount} dẫn chứng · ${knowledgeStats.buildMs} ms)`
                      : 'Chưa lập chỉ mục'}
                  </div>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-main">
                  <div className="settings-row-label">Thống kê Schema v1</div>
                  <div className="settings-row-meta">
                    {qbankStats
                      ? `Sources: ${qbankStats.sourceCount} · Releases: ${qbankStats.releaseCount} · Modules: ${qbankStats.moduleCount} · Lessons: ${qbankStats.lessonCount} · Questions: ${qbankStats.questionCount} · Cases: ${qbankStats.caseCount} · SVG: ${qbankStats.svgAssetCount}`
                      : qbankStatsError ?? 'Đang tải...'}
                  </div>
                </div>
              </div>
            </div>
          </section>

          <section className="settings-section" aria-label="Công cụ kiểm thử nội bộ">
            <h2 className="settings-section-title">Tìm kiếm FTS5 &amp; Mã hóa phần cứng</h2>

            <div className="settings-group">
              <div className="settings-row">
                <form onSubmit={(e) => void handleSearchFts(e)} className="flex w-full flex-wrap items-center gap-2">
                  <input
                    id="settings-fts-query-input"
                    aria-label="Từ khóa tìm kiếm FTS5 tiếng Việt"
                    type="text"
                    value={ftsQuery}
                    onChange={(e) => setFtsQuery(e.target.value)}
                    onCompositionStart={() => {
                      ftsComposingRef.current = true;
                    }}
                    onCompositionEnd={() => {
                      ftsComposingRef.current = false;
                    }}
                    onKeyDown={(e) => {
                      if (
                        e.key === 'Enter' &&
                        (ftsComposingRef.current || e.nativeEvent.isComposing || e.keyCode === 229)
                      ) {
                        e.preventDefault();
                      }
                    }}
                    placeholder="Thử FTS5 tiếng Việt (ví dụ: đường thở khó)"
                    className="settings-input min-w-0 flex-1"
                  />
                  <button type="submit" className="settings-btn-secondary shrink-0">
                    <Search size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Tìm FTS5</span>
                  </button>
                </form>

                <div className="flex w-full flex-wrap items-center gap-2 pt-1">
                  {(['đường thở khó', 'duong tho kho', 'gây mê hồi sức'] as const).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setFtsQuery(preset);
                        void runFtsSearch(preset);
                      }}
                      className="settings-btn-ghost"
                    >
                      {preset}
                    </button>
                  ))}
                  {ftsMs !== null && (
                    <span className="settings-row-meta ml-auto" style={{ color: 'var(--ok)' }}>
                      {ftsHits.length} hits · {ftsMs.toFixed(2)} ms
                    </span>
                  )}
                </div>

                {ftsHits.length > 0 && (
                  <div className="mt-2 flex max-h-48 w-full flex-col gap-2 overflow-auto">
                    {ftsHits.map((hit) => (
                      <div
                        key={`${hit.entity_kind}:${hit.entity_id}`}
                        className="border-t pt-2 text-xs"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <div className="settings-row-meta">
                          [{hit.entity_kind}] {hit.entity_id} · rank {hit.rank.toFixed(3)}
                        </div>
                        <div className="mt-0.5 font-medium">{hit.title_nfc}</div>
                        <div className="settings-row-desc">{hit.snippet}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="settings-row">
                <div className="settings-row-main">
                  <div className="settings-row-label">Vẽ SVG Arimo &amp; Secret Sealer</div>
                  <div className="settings-row-meta">
                    Sealer: {secretSealerStatus} · Bridge: {keystoreStatus}
                  </div>
                </div>
                <div className="settings-row-actions">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleSvgSelfCheck()}
                    className="settings-btn-secondary"
                  >
                    <ImageIcon size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>SVG Arimo</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleSecretSealerSelfCheck()}
                    className="settings-btn-secondary"
                  >
                    <ShieldCheck size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>DPAPI / Keystore</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleKeystoreBridgeSelfCheck()}
                    className="settings-btn-ghost"
                  >
                    <span>Bridge</span>
                  </button>
                </div>
              </div>

              {svgCheck && (
                <div className="settings-row">
                  <div className="w-full">
                    <div className="settings-row-meta">
                      {svgCheck.width}x{svgCheck.height} px · {svgCheck.pngBytes} B · {svgCheck.renderMs.toFixed(2)} ms · {svgImgStatus}
                    </div>
                    <img
                      key={svgRunSeq}
                      src={buildSvgMediaUrl(svgCheck.sha256, 1500)}
                      alt="gmhs svg arimo self check"
                      onLoad={() => {
                        const elapsed = performance.now() - svgImgStartRef.current;
                        setSvgImgStatus(`ashmedia OK (${elapsed.toFixed(1)} ms)`);
                      }}
                      onError={() => setSvgImgStatus('Lỗi ashmedia')}
                      className="mt-2 h-auto max-w-full rounded border"
                      style={{ borderColor: 'var(--border)' }}
                    />
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="settings-section" aria-label="Sao lưu đường dẫn thủ công">
            <h2 className="settings-section-title">Sao lưu đường dẫn thủ công</h2>

            <div className="settings-group">
              <label
                htmlFor="settings-backup-include-pdfs"
                className="settings-row min-h-12 cursor-pointer"
              >
                <div className="settings-row-main">
                  <div className="settings-row-label">Bao gồm PDF (includePdfs)</div>
                </div>
                <span className="inline-flex min-h-12 min-w-12 items-center justify-center md:min-h-8 md:min-w-0">
                  <input
                    id="settings-backup-include-pdfs"
                    type="checkbox"
                    checked={includePdfsBackup}
                    onChange={(e) => setIncludePdfsBackup(e.target.checked)}
                  />
                </span>
              </label>

              <div className="settings-row">
                <div className="flex w-full flex-wrap items-center gap-2">
                  <input
                    id="settings-backup-dest-input"
                    aria-label="Đường dẫn tệp sao lưu đích"
                    type="text"
                    value={backupDestInput}
                    onChange={(e) => setBackupDestInput(e.target.value)}
                    placeholder="Để trống để ghi vào data/backups/"
                    className="settings-input font-mono min-w-0 flex-1"
                  />
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleCreateBackup()}
                    className="settings-btn-secondary shrink-0"
                  >
                    <Archive size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Tạo Backup</span>
                  </button>
                </div>
                {backupResult && (
                  <div className="settings-row-meta w-full break-all" style={{ color: 'var(--ok)' }}>
                    {backupResult.archivePath} · {backupResult.archiveBytes} B · {backupMs !== null ? `${backupMs.toFixed(1)} ms` : '—'}
                  </div>
                )}
              </div>

              <div className="settings-row">
                <div className="flex w-full flex-wrap items-center gap-2">
                  <input
                    id="settings-restore-zip-input"
                    aria-label="Đường dẫn tệp sao lưu để khôi phục"
                    type="text"
                    value={restoreZipInput}
                    onChange={(e) => setRestoreZipInput(e.target.value)}
                    placeholder="Đường dẫn tệp ash_backup_*.zip"
                    className="settings-input font-mono min-w-0 flex-1"
                  />
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleRestoreBackup()}
                    className="settings-btn-secondary shrink-0"
                  >
                    <RotateCcw size={15} strokeWidth={1.5} aria-hidden="true" />
                    <span>Khôi phục Backup</span>
                  </button>
                </div>
                {restoreResult && (
                  <div className="settings-row-meta w-full" style={{ color: 'var(--ok)' }}>
                    Khôi phục schema v{restoreResult.schemaVersion} · {restoreResult.restoredFiles} tệp · {restoreMs !== null ? `${restoreMs.toFixed(1)} ms` : '—'}
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="settings-section" aria-label="Kiểm thử bộ gõ Telex và phím tắt">
            <div className="flex items-center justify-between gap-2">
              <h2 className="settings-section-title">Bộ gõ Telex / VNI &amp; Phím tắt</h2>
              <span className="settings-row-meta">
                {isComposing ? 'IME composing' : 'IME idle'} · Hits: {shortcutHits} ({lastShortcutKey})
              </span>
            </div>

            <div className="settings-group">
              <div className="settings-row">
                <div className="grid w-full gap-3 md:grid-cols-3">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="settings-telex-input" className="settings-row-desc">
                      Kiểm tra UniKey / Gboard
                    </label>
                    <input
                      id="settings-telex-input"
                      type="text"
                      value={telexInput}
                      onChange={(e) => setTelexInput(e.target.value)}
                      placeholder="Gõ tiếng Việt có dấu"
                      className="settings-input"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="settings-clipboard-probe" className="settings-row-desc">
                      Dán từ PDF (Ctrl+C)
                    </label>
                    <input
                      id="settings-clipboard-probe"
                      type="text"
                      value={clipboardProbe}
                      onChange={(e) => setClipboardProbe(e.target.value)}
                      placeholder="Dán chữ từ PDF"
                      className="settings-input font-mono"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="settings-telex-note" className="settings-row-desc">
                      Ghi chú nhiều dòng
                    </label>
                    <textarea
                      id="settings-telex-note"
                      rows={2}
                      value={telexNote}
                      onChange={(e) => setTelexNote(e.target.value)}
                      placeholder="Gõ câu lâm sàng"
                      className="settings-input py-2"
                    />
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
