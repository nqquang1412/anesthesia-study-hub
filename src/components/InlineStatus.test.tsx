import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { InlineStatus } from './InlineStatus';
import { ProgressBar } from './ProgressBar';
import {
  __resetStoreGenerationForTest,
  beginStoreRestore,
  invalidateStoreGeneration,
} from '../lib/storeGeneration';
import { BUSY_DELAY_MS, BUSY_MIN_HOLD_MS, useBusyAction } from '../lib/useDelayedBusy';
import { Resources } from '../features/resources/Resources';
import { RestorePreflightDialog } from '../features/settings/RestorePreflightDialog';
import { SyncAndBackupPanel } from '../features/settings/SyncAndBackupPanel';
import { LibraryView } from '../features/library/LibraryView';
import { DashboardView } from '../features/dashboard/DashboardView';
import type {
  Catalog,
  Detail,
} from '../features/resources/model';
import { create } from '../features/resources/model';
import type { RestorePreflightDto } from '../lib/tauriApi';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makePreflight(overrides: Partial<RestorePreflightDto> = {}): RestorePreflightDto {
  return {
    token: 'tok-rm35',
    sourceKind: 'externalZip',
    sourceFileName: null,
    displayName: 'ash_backup_rm35.zip',
    archiveSha256: 'a'.repeat(64),
    archiveBytes: 65_536,
    schemaVersion: 1,
    createdAtUtc: '2026-12-23T01:00:00Z',
    includesPdfs: false,
    fileCount: 3,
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
      questionCount: 10,
      flashcardCount: 5,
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

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  __resetStoreGenerationForTest();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.mocked(invoke).mockReset();
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  __resetStoreGenerationForTest();
  vi.useRealTimers();
});

describe('RM-35 · useBusyAction, InlineStatus (300/500 ms) và ProgressBar', () => {
  function BusyHarness({ task }: { task: () => Promise<void> }) {
    const { pending, run, buttonProps } = useBusyAction();
    const [err, setErr] = useState<unknown>(null);
    return (
      <div>
        <button
          type="button"
          className="ash-btn"
          data-testid="busy-btn"
          {...buttonProps()}
          onClick={() => {
            setErr(null);
            void run(task).catch((reason) => setErr(reason));
          }}
        >
          Thực hiện
        </button>
        <InlineStatus
          busy={pending}
          busyLabel="Đang đồng bộ…"
          progress
          progressLabel="Tiến trình đồng bộ"
          error={err}
          testId="inline-status"
        />
      </div>
    );
  }

  it('IPC < 300 ms không hiện trạng thái chờ và không gắn data-state="busy"', async () => {
    const req = deferred<void>();
    const task = vi.fn(() => req.promise);
    await act(async () => root.render(<BusyHarness task={task} />));

    const btn = container.querySelector<HTMLButtonElement>('[data-testid="busy-btn"]')!;
    await act(async () => btn.click());
    expect(task).toHaveBeenCalledTimes(1);
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('data-state')).toBeNull();
    expect(btn.getAttribute('aria-busy')).toBeNull();
    expect(container.querySelector('[data-testid="inline-status"]')).toBeNull();
    expect(container.textContent).not.toContain('Đang đồng bộ');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS - 1);
    });
    expect(btn.getAttribute('data-state')).toBeNull();
    expect(btn.getAttribute('aria-busy')).toBeNull();
    expect(container.querySelector('[role="progressbar"]')).toBeNull();

    await act(async () => {
      req.resolve();
      await Promise.resolve();
    });
    expect(btn.disabled).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(btn.getAttribute('data-state')).toBeNull();
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('IPC >= 300 ms gắn data-state="busy" + aria-busy="true", chặn gọi lặp 1 lượt, tách khóa Promise khỏi giữ 500 ms và dọn sạch timer khi unmount', async () => {
    const req = deferred<void>();
    const task = vi.fn(() => req.promise);
    await act(async () => root.render(<BusyHarness task={task} />));

    const btn = container.querySelector<HTMLButtonElement>('[data-testid="busy-btn"]')!;
    await act(async () => {
      btn.click();
      btn.click();
      btn.click();
    });
    expect(task).toHaveBeenCalledTimes(1);
    expect(btn.disabled).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS);
    });
    expect(btn.getAttribute('data-state')).toBe('busy');
    expect(btn.getAttribute('aria-busy')).toBe('true');
    const bar = container.querySelector('[role="progressbar"]')!;
    expect(bar).not.toBeNull();
    expect(bar.getAttribute('aria-label')).toBe('Tiến trình đồng bộ');
    expect(bar.getAttribute('aria-valuenow')).toBeNull();
    expect(container.querySelectorAll('[style]')).toHaveLength(0);

    // Kết thúc tại t = 350 ms: khóa Promise nhả ngay (disabled=false), nhưng hiển thị giữ đủ 500 ms tới t = 800 ms.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
      req.resolve();
      await Promise.resolve();
    });
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('data-state')).toBe('busy');
    expect(btn.getAttribute('aria-busy')).toBe('true');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_MIN_HOLD_MS - 51);
    });
    expect(btn.getAttribute('data-state')).toBe('busy');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(btn.getAttribute('data-state')).toBeNull();
    expect(btn.getAttribute('aria-busy')).toBeNull();
    expect(container.querySelector('[role="progressbar"]')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    // Kiểm tra unmount trong lúc đang chờ 300 ms / giữ 500 ms phải hủy toàn bộ timer.
    const req2 = deferred<void>();
    task.mockReturnValueOnce(req2.promise);
    await act(async () => btn.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS);
    });
    expect(btn.getAttribute('data-state')).toBe('busy');
    await act(async () => {
      req2.resolve();
      await Promise.resolve();
    });
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    await act(async () => root.render(null));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('nhả ngay khóa và trạng thái bận khi lỗi (lọc qua formatRestoreErrorVi) hoặc khi thế hệ kho thay đổi', async () => {
    const reqErr = deferred<void>();
    const task = vi.fn(() => reqErr.promise);
    await act(async () => root.render(<BusyHarness task={task} />));

    const btn = container.querySelector<HTMLButtonElement>('[data-testid="busy-btn"]')!;
    await act(async () => btn.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS + 20);
    });
    expect(btn.getAttribute('data-state')).toBe('busy');

    await act(async () => {
      reqErr.reject(new Error('HTTP request failed (status=500): Bearer ya29.leaked-secret D:\\private\\file'));
      await Promise.resolve();
    });
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('data-state')).toBeNull();
    expect(btn.getAttribute('aria-busy')).toBeNull();
    const alert = container.querySelector('[role="alert"]')!;
    expect(alert).not.toBeNull();
    expect(alert.textContent).not.toContain('ya29');
    expect(alert.textContent).not.toContain('D:\\private');
    expect(alert.textContent).toContain('Google Drive');

    // Khi thế hệ kho đổi giữa lúc IPC treo: nhả ngay cả khóa lẫn hiển thị bận.
    const hanging = deferred<void>();
    task.mockReturnValueOnce(hanging.promise);
    await act(async () => btn.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS + 20);
    });
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('data-state')).toBe('busy');

    await act(async () => {
      invalidateStoreGeneration();
      await Promise.resolve();
    });
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('data-state')).toBeNull();
    expect(btn.getAttribute('aria-busy')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ProgressBar xác định và không xác định hợp lệ ARIA, 0 inline style và có motion-reduce:animate-none', async () => {
    await act(async () =>
      root.render(
        <div>
          <ProgressBar label="Nhập PDF" value={null} testId="pb-indet" />
          <ProgressBar label="Tải sách" value={64} caption="64%" testId="pb-det" />
        </div>,
      ),
    );
    expect(container.querySelectorAll('[style]')).toHaveLength(0);

    const indet = container.querySelector('[data-testid="pb-indet"] [role="progressbar"]')!;
    expect(indet.getAttribute('aria-label')).toBe('Nhập PDF');
    expect(indet.getAttribute('aria-valuenow')).toBeNull();
    expect(indet.querySelector('.ash-progressbar-fill')?.className).toContain('motion-reduce:animate-none');

    const det = container.querySelector('[data-testid="pb-det"] [role="progressbar"]')!;
    expect(det.getAttribute('aria-label')).toBe('Tải sách');
    expect(det.getAttribute('aria-valuemin')).toBe('0');
    expect(det.getAttribute('aria-valuemax')).toBe('100');
    expect(det.getAttribute('aria-valuenow')).toBe('64');
  });
});

describe('RM-35 · Tích hợp Tài liệu (skeleton CLS=0), Nhập PDF, Xuất/Khôi phục ZIP và nhả bận khi lỗi/đổi thế hệ', () => {
  it('mở OSCE & Sổ tay < 300 ms: 0 chữ "Đang tải…", có skeleton tĩnh và hiện danh mục sạch', async () => {
    const listReq = deferred<Catalog>();
    vi.mocked(invoke).mockImplementation(async (op) => {
      if (op === 'resource_list') return listReq.promise;
      throw new Error('Unexpected IPC: ' + op);
    });

    await act(async () => root.render(<Resources openBook={vi.fn()} exit={vi.fn()} />));
    // T = 0 ms và T = 150 ms (< 300 ms): không chứa 'Đang tải…', có skeleton tĩnh aria-hidden.
    expect(container.textContent).not.toContain('Đang tải');
    const skeleton = container.querySelector('[data-testid="resources-catalog-skeleton"]')!;
    expect(skeleton).not.toBeNull();
    expect(skeleton.getAttribute('aria-hidden')).toBe('true');
    expect(skeleton.querySelectorAll('.rs-skeleton-entry')).toHaveLength(6);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(container.textContent).not.toContain('Đang tải');

    await act(async () => {
      listReq.resolve({
        items: [{
          itemId: 'st-1', title: 'Sốc phản vệ', source: 'BYT', version: '2026', kind: 'osce',
          builtin: true, saved: false, conflict: false, due: null, last: null,
        }],
        total: 1, drafts: [], pending: 0, packErrors: [],
      });
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="resources-catalog-skeleton"]')).toBeNull();
    expect(container.textContent).toContain('Sốc phản vệ');
    expect(container.textContent).not.toContain('Đang tải');
  });

  it('saveNote trong Resources nhả trạng thái bận khi thế hệ kho thay đổi giữa chừng', async () => {
    const payload = create('osce').payload;
    payload.title = 'Trạm A';
    const d: Detail = {
      itemId: 'A', due: null, history: [],
      heads: [{ revisionId: 'b1', deleted: false, updated: 1, payload }],
      notes: [{ revisionId: 'n1', deleted: false, updated: 1, payload: { text: 'Gốc', saved: false } }],
    };
    const saveReq = deferred<void>();
    vi.mocked(invoke).mockImplementation(async (op) => {
      if (op === 'resource_list') {
        return {
          items: [{
            itemId: 'A', title: 'Trạm A', source: 'QA', version: '1', kind: 'osce',
            builtin: false, saved: false, conflict: false, due: null, last: null,
          }],
          total: 1, drafts: [], pending: 0, packErrors: [],
        };
      }
      if (op === 'resource_get') return d;
      if (op === 'resource_note') return saveReq.promise;
      throw new Error('Unexpected IPC: ' + op);
    });

    await act(async () => root.render(<Resources initial="A" openBook={vi.fn()} exit={vi.fn()} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    const textarea = container.querySelector<HTMLTextAreaElement>('[aria-label="Ghi chú cá nhân"]')!;
    const saveBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Lưu ghi chú')!;
    await act(async () => saveBtn.click());
    expect(textarea.disabled).toBe(true);
    expect(saveBtn.disabled).toBe(true);

    // Đổi thế hệ kho giữa lúc resource_note đang treo -> phải nhả bận ngay!
    await act(async () => {
      invalidateStoreGeneration();
      saveReq.reject(new Error('stale_store_generation'));
      await Promise.resolve();
    });
    expect(textarea.disabled).toBe(false);
    expect(saveBtn.disabled).toBe(false);
    expect(saveBtn.getAttribute('data-state')).toBeNull();
  });

  it('nhập PDF >= 1 s có role="progressbar" và data-state="busy" trên .ash-btn, chặn gọi lặp', async () => {
    const pickReq = deferred<string[]>();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      switch (cmd) {
        case 'spike_get_runtime_info':
          return { platform: 'windows', dataRoot: 'D:\\data', booksDir: 'D:\\data\\books', maxCacheBytes: 1024, maxOpenDocs: 2 };
        case 'library_list_books':
          return [];
        case 'library_pick_pdf_files':
          return pickReq.promise;
        default:
          return null;
      }
    });

    await act(async () => root.render(<LibraryView />));
    const importBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Nhập giáo trình PDF'),
    )!;
    await act(async () => {
      importBtn.click();
      importBtn.click();
    });
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'library_pick_pdf_files')).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(importBtn.getAttribute('data-state')).toBe('busy');
    expect(importBtn.getAttribute('aria-busy')).toBe('true');
    const progress = container.querySelector('[data-testid="library-import-progress"] [role="progressbar"]')!;
    expect(progress).not.toBeNull();
    expect(progress.getAttribute('aria-label')).toContain('PDF');

    await act(async () => {
      pickReq.resolve([]);
      await Promise.resolve();
    });
    expect(importBtn.disabled).toBe(false);
    expect(importBtn.getAttribute('data-state')).toBeNull();
  });

  it('xuất ZIP và khôi phục ZIP có role="progressbar", data-state="busy" và không chặn đóng hộp thoại khi lỗi', async () => {
    const exportReq = deferred<{ archivePath: string; archiveBytes: number; eventCount: number; blobCount: number } | null>();
    const confirmReq = deferred<never>();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      switch (cmd) {
        case 'backup_list_verified':
          return [];
        case 'sync_get_status':
          return {
            deviceId: 'dev-1', syncStatus: 'disabled', driveFolderId: null,
            driveFolderName: 'ASH', accountLabel: null, pendingOutboxCount: 0,
            appliedEventsCount: 0, lastSuccessfulSyncMs: null, lastErrorCode: null,
            oauthConfigured: false, hasSealedToken: false,
          };
        case 'library_list_books':
          return [];
        case 'sync_export_local_zip':
          return exportReq.promise;
        case 'backup_preflight_zip_dialog':
          return makePreflight();
        case 'backup_confirm_restore':
          return confirmReq.promise;
        case 'backup_cancel_restore_preflight':
          return null;
        default:
          return null;
      }
    });

    await act(async () => root.render(<SyncAndBackupPanel />));
    // Chuyển sang mục Gói ZIP và bấm Xuất gói .zip
    const zipTab = container.querySelector<HTMLButtonElement>('[aria-controls="settings-sync-zip"]')!;
    await act(async () => zipTab.click());
    const exportBtn = container.querySelector<HTMLButtonElement>('[data-testid="sync-export-local-btn"]')!;
    await act(async () => {
      exportBtn.click();
      exportBtn.click();
    });
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'sync_export_local_zip')).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS);
    });
    expect(exportBtn.getAttribute('data-state')).toBe('busy');
    expect(exportBtn.getAttribute('aria-busy')).toBe('true');
    expect(container.querySelector('[data-testid="sync-local-zip-progress"] [role="progressbar"]')).not.toBeNull();
    expect(container.querySelectorAll('[style]')).toHaveLength(0);

    await act(async () => {
      exportReq.resolve(null);
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(BUSY_MIN_HOLD_MS);
    });
    expect(exportBtn.getAttribute('data-state')).toBeNull();

    // Chuyển sang mục Sao lưu -> mở RestorePreflightDialog -> xác nhận khôi phục >= 300 ms -> lỗi -> đóng được hộp thoại.
    const backupTab = container.querySelector<HTMLButtonElement>('[aria-controls="settings-sync-backup"]')!;
    await act(async () => backupTab.click());
    const restoreBtn = container.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!;
    await act(async () => restoreBtn.click());
    const ack = document.querySelector<HTMLInputElement>('[data-testid="restore-overwrite-ack-checkbox"]')!;
    await act(async () => ack.click());
    const confirmBtn = document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!;
    await act(async () => confirmBtn.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS);
    });
    expect(confirmBtn.getAttribute('data-state')).toBe('busy');
    expect(confirmBtn.getAttribute('aria-busy')).toBe('true');
    expect(document.querySelector('[data-testid="restore-preflight-progress"] [role="progressbar"]')).not.toBeNull();
    expect(document.querySelectorAll('dialog[data-testid="restore-preflight-dialog"] [style]')).toHaveLength(0);

    // Gặp live_store_changed_recheck: giữ hộp thoại mở, nhả trạng thái bận và cho phép Escape đóng ngay!
    await act(async () => {
      confirmReq.reject(new Error('live_store_changed_recheck'));
      await Promise.resolve();
    });
    expect(confirmBtn.getAttribute('data-state')).toBeNull();
    const dialog = document.querySelector<HTMLDialogElement>('[data-testid="restore-preflight-dialog"]')!;
    expect(dialog).not.toBeNull();
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(document.querySelector('[data-testid="restore-preflight-dialog"]')).toBeNull();
  });

  it('RestorePreflightDialog vẫn cho đóng khi confirming chuyển false sau lỗi hoặc đổi thế hệ kho', async () => {
    const onCancel = vi.fn();
    const preflight = makePreflight();
    await act(async () =>
      root.render(
        <RestorePreflightDialog
          preflight={preflight}
          confirming={true}
          rechecking={false}
          confirmError={null}
          recheckRequired={false}
          onConfirm={vi.fn()}
          onCancel={onCancel}
        />,
      ),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS);
    });
    expect(document.querySelector('[data-testid="restore-preflight-progress"] [role="progressbar"]')).not.toBeNull();

    await act(async () =>
      root.render(
        <RestorePreflightDialog
          preflight={preflight}
          confirming={false}
          rechecking={false}
          confirmError="Dữ liệu trên máy vừa thay đổi."
          recheckRequired={true}
          onConfirm={vi.fn()}
          onCancel={onCancel}
        />,
      ),
    );
    expect(document.querySelector('[data-testid="restore-preflight-progress"]')).toBeNull();
    const dialog = document.querySelector<HTMLDialogElement>('[data-testid="restore-preflight-dialog"]')!;
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('DashboardView nhả loading khi thế hệ kho thay đổi trong lúc tải snapshot', async () => {
    const snapReq = deferred<never>();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'dashboard_get_snapshot') return snapReq.promise;
      return null;
    });
    await act(async () =>
      root.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      ),
    );
    expect(container.querySelector('.dash-loading')).not.toBeNull();

    const guard = await beginStoreRestore();
    guard.commit();
    await act(async () => {
      snapReq.reject(new Error('stale'));
      await Promise.resolve();
    });
    expect(container.querySelector('.dash-loading')).toBeNull();
  });
});
