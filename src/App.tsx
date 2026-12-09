import { invoke } from '@tauri-apps/api/core';
import {
  ChevronLeft,
  ChevronRight,
  FileUp,
  FolderOpen,
  Keyboard,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { PdfSpikeViewer } from './components/PdfSpikeViewer';
import { shouldIgnoreGlobalShortcut } from './lib/keyboard';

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

  const refreshMetrics = useCallback(() => {
    invoke<PdfMemoryStats>('spike_get_pdf_metrics')
      .then((m) => setMetrics(m))
      .catch(() => {});
  }, []);

  useEffect(() => {
    invoke<SpikeRuntimeInfo>('spike_get_runtime_info')
      .then((info) => {
        setRuntimeInfo(info);
        if (info.platform === 'android') {
          setPdfPathInput('');
        }
      })
      .catch((err) => setErrorMessage(String(err)));
    refreshMetrics();
  }, [refreshMetrics]);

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
              Anesthesia Study Hub — Slice 0 Spike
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
      </div>
    </div>
  );
}

export default App;
