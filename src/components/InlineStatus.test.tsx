import { act, useState } from 'react';
import { readSourceCss } from '../styles/testCss';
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
import { Editor } from '../features/resources/editor/Editor';
import { RestorePreflightDialog } from '../features/settings/RestorePreflightDialog';
import { SyncAndBackupPanel } from '../features/settings/SyncAndBackupPanel';
import { SettingsView } from '../features/settings/SettingsView';
import { LibraryView } from '../features/library/LibraryView';
import { LibraryBookshelf } from '../features/library/LibraryBookshelf';
import { DashboardView } from '../features/dashboard/DashboardView';
import { TodayHero } from '../features/dashboard/TodayHero';
import { ExamInsights } from '../features/workbench/ExamInsights';
import { MissedItems } from '../features/workbench/SubmittedSessionSummary';
import { Studio } from '../features/studio/Studio';
import { ImageEditor } from '../features/studio/ImageEditor';
import { CrossBookPanel } from '../app/CrossBookSearch';
import type {
  Catalog,
  Detail,
} from '../features/resources/model';
import { create } from '../features/resources/model';
import type {
  DashboardSnapshot,
  LibraryBook,
  RestorePreflightDto,
  StudySessionItemNavDto,
  StudySessionStateDto,
} from '../lib/tauriApi';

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

function makeExamSessionState(): StudySessionStateDto {
  const navItem: StudySessionItemNavDto = {
    sessionItemId: 102,
    itemOrdinal: 1,
    questionId: 501,
    externalId: 'GMHS-501',
    isLocked: false,
    isFlagged: false,
    isSubmitted: true,
    hasDraft: false,
    draftOptionOrdinal: null,
    isCorrect: false,
    isUnanswered: false,
    caseStepOrdinal: null,
    caseTotalSteps: null,
  };
  return {
    session: {
      id: 'exam-rm35',
      mode: 'exam',
      status: 'submitted',
      title: 'Thi thử GMHS',
      keepCaseOrder: false,
      totalItems: 1,
      currentItemOrdinal: 1,
      timeLimitSeconds: 1800,
      startedEpochMs: 1_700_000_000_000,
      deadlineEpochMs: 1_700_001_800_000,
      lastObservedEpochMs: 1_700_000_060_000,
      remainingMs: 0,
      pausedEpochMs: null,
      submittedEpochMs: 1_700_000_060_000,
      abandonedEpochMs: null,
      submissionReason: 'manual',
      answeredCount: 1,
      correctCount: 0,
      incorrectCount: 1,
      unansweredCount: 0,
      scorePercent: 0,
      createdAtUtc: '2026-12-23T00:00:00Z',
      updatedAtUtc: '2026-12-23T00:01:00Z',
    },
    navItems: [navItem],
    activeItem: {
      sessionItemId: 102,
      itemOrdinal: 1,
      questionId: 501,
      questionRevisionId: 1,
      externalId: 'GMHS-501',
      moduleExternalId: 'M1',
      moduleName: 'Hô hấp',
      lessonExternalId: 'L1',
      lessonName: 'Đặt nội khí quản',
      difficulty: 2,
      isLocked: false,
      isFlagged: false,
      isSubmitted: true,
      draftOptionOrdinal: null,
      selectedOptionOrdinal: 1,
      isCorrect: false,
      isUnanswered: false,
      activeFocusMs: 5000,
      stem: 'Nội dung câu hỏi',
      keyInfoPhrases: [],
      stemTermSpans: [],
      vitals: null,
      media: [],
      options: [{ ordinal: 1, optionLabel: 'A', optionText: 'Đáp án A', isCorrect: false, rationale: null }],
      attendingTip: null,
      keyLearningPoint: null,
      keyLearningTermSpans: [],
      referenceSource: null,
      caseContext: null,
      srs: null,
      previousAttempt: null,
    },
  };
}

function makeBook(id = 'book-1'): LibraryBook {
  return {
    id,
    title: 'Miller Anesthesia',
    authors: 'Gropper',
    citationAliases: ['Miller'],
    pageLabelOffset: 0,
    fileRelPath: 'books/miller.pdf',
    fileSha256: 'b'.repeat(64),
    pageCount: 100,
    fileSizeBytes: 1_024_000,
    lastOpenedMs: 1_700_000_000_000,
    createdMs: 1_700_000_000_000,
    updatedMs: 1_700_000_000_000,
    lastReadPageIndex: 0,
    highlightCount: 0,
  };
}

function makeDashboardSnapshot(): DashboardSnapshot {
  return {
    generatedEpochMs: 1_700_000_000_000,
    tzOffsetMinutes: 420,
    queue: {
      qbankDueCount: 4,
      qbankTotalCount: 20,
      flashcardDueCount: 2,
      flashcardTotalCount: 10,
      totalDueCount: 6,
      suspendedCount: 0,
    },
    resumableSessions: [],
    recentBook: null,
    tutorAccuracy: {
      correct: 8, total: 10, percent: 80,
      recent30dCorrect: 8, recent30dTotal: 10, recent30dPercent: 80,
      prev30dCorrect: 0, prev30dTotal: 0, prev30dPercent: null, deltaPercent: null,
    },
    examScore: {
      correct: 0, total: 0, percent: null,
      recent30dCorrect: 0, recent30dTotal: 0, recent30dPercent: null,
      prev30dCorrect: 0, prev30dTotal: 0, prev30dPercent: null, deltaPercent: null,
    },
    fsrsRetention30d: {
      passed: 9, total: 10, percent: 90,
      prev30dPassed: 0, prev30dTotal: 0, prev30dPercent: null, deltaPercent: null,
    },
    mastery: {
      mastered: 10,
      learning: 6,
      needsReview: 2,
      unseen: 2,
      totalActive: 20,
    },
    modules: [],
    lessons: [],
    tutorPace: null,
    trend30d: [],
    heatmap26w: [],
    currentStreakDays: 3,
    longestStreakDays: 5,
    forecast7d: [],
    forecastOverdueCount: 0,
  };
}

describe('RM-35 · Hồi quy 5 nhóm review (khóa hộp thoại, useBusyAction chống ghi kép, nhả lỗi/thế hệ & giữ 500 ms, aria-live, lọc lỗi)', () => {
  it('Nhóm 1: đang backup_confirm_restore khóa đóng RestorePreflightDialog, gắn data-blocking-progress và không báo "Đã hủy"', async () => {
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
    const backupTab = container.querySelector<HTMLButtonElement>('[aria-controls="settings-sync-backup"]')!;
    await act(async () => backupTab.click());
    const restoreBtn = container.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!;
    await act(async () => restoreBtn.click());

    const dialog = document.querySelector<HTMLDialogElement>('[data-testid="restore-preflight-dialog"]')!;
    const cancelBtn = document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-cancel-btn"]')!;
    const ack = document.querySelector<HTMLInputElement>('[data-testid="restore-overwrite-ack-checkbox"]')!;
    const confirmBtn = document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!;
    expect(dialog.hasAttribute('data-blocking-progress')).toBe(false);
    expect(cancelBtn.disabled).toBe(false);

    await act(async () => ack.click());
    await act(async () => confirmBtn.click());

    expect(dialog.hasAttribute('data-blocking-progress')).toBe(true);
    expect(cancelBtn.disabled).toBe(true);

    // Thử đóng bằng nút hủy, Escape, cancel event và cả khi gỡ thuộc tính disabled DOM (chặn ở handler).
    await act(async () => {
      cancelBtn.click();
      dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      cancelBtn.disabled = false;
      cancelBtn.click();
    });
    expect(document.querySelector('[data-testid="restore-preflight-dialog"]')).not.toBeNull();
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'backup_cancel_restore_preflight')).toHaveLength(0);
    expect(container.textContent).not.toContain('Đã hủy');

    // Khi lỗi xảy ra, mở khóa hộp thoại để đóng an toàn.
    await act(async () => {
      confirmReq.reject(new Error('live_store_changed_recheck'));
      await Promise.resolve();
    });
    expect(dialog.hasAttribute('data-blocking-progress')).toBe(false);
    expect(document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-cancel-btn"]')!.disabled).toBe(false);
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-cancel-btn"]')!.click();
    });
    expect(document.querySelector('[data-testid="restore-preflight-dialog"]')).toBeNull();
  });

  it('Nhóm 1 & 2: ExamInsights khóa đóng hộp thoại + chặn ghi kép studio_exam khi đang lưu nhãn', async () => {
    const saveReq = deferred<unknown>();
    const initialReport = {
      tracked: 1,
      changed: 0,
      blank: 0,
      untagged: 1,
      tags: {},
      transitions: [0, 0, 0, 0],
      times: {},
      items: { 102: { wrong: true, first: 1, changes: 0, tag: null } },
    };
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === 'studio_exam') {
        const req = args as { item?: number };
        if (req.item !== undefined) return saveReq.promise;
        return initialReport;
      }
      return null;
    });

    await act(async () => root.render(<ExamInsights state={makeExamSessionState()} />));
    const openBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Phân tích bài thi'),
    )!;
    await act(async () => openBtn.click());

    const dialog = container.querySelector<HTMLDialogElement>('dialog.exam-insights')!;
    const closeBtn = Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Đóng')!;
    const select = dialog.querySelector<HTMLSelectElement>('select')!;

    // Gửi 2 lần đổi nhãn liên tiếp trong cùng tick (< 300 ms): chỉ gửi 1 lệnh ghi studio_exam.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, 'reading');
      select.dispatchEvent(new Event('change', { bubbles: true }));
      setter.call(select, 'dose');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const writeCalls = vi
      .mocked(invoke)
      .mock.calls.filter(([cmd, args]) => cmd === 'studio_exam' && (args as { item?: number }).item === 102);
    expect(writeCalls).toHaveLength(1);
    expect(dialog.hasAttribute('data-blocking-progress')).toBe(true);
    expect(closeBtn.disabled).toBe(true);

    // Đang lưu nhãn: không đóng được bằng cancel hay nút Đóng.
    await act(async () => {
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      closeBtn.click();
    });
    expect(dialog.hasAttribute('open')).toBe(true);

    // Sau khi xong, nhả khóa và đóng được.
    await act(async () => {
      saveReq.resolve({
        ...initialReport,
        untagged: 0,
        tags: { reading: 1 },
        items: { 102: { wrong: true, first: 1, changes: 0, tag: 'reading' } },
      });
      await Promise.resolve();
    });
    expect(dialog.hasAttribute('data-blocking-progress')).toBe(false);
    expect(closeBtn.disabled).toBe(false);
    await act(async () => closeBtn.click());
    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('Nhóm 2: bấm đúp < 300 ms không gửi kép IPC tại Resources.saveNote, Editor.submit, Studio và LibraryBookshelf', async () => {
    // 2a. Resources.saveNote
    const payload = create('osce').payload;
    payload.title = 'Trạm Đúp';
    const d: Detail = {
      itemId: 'DUP', due: null, history: [],
      heads: [{ revisionId: 'b1', deleted: false, updated: 1, payload }],
      notes: [{ revisionId: 'n1', deleted: false, updated: 1, payload: { text: 'Gốc', saved: false } }],
    };
    const noteReq = deferred<void>();
    vi.mocked(invoke).mockImplementation(async (op) => {
      if (op === 'resource_list') {
        return {
          items: [{
            itemId: 'DUP', title: 'Trạm Đúp', source: 'QA', version: '1', kind: 'osce',
            builtin: false, saved: false, conflict: false, due: null, last: null,
          }],
          total: 1, drafts: [], pending: 0, packErrors: [],
        };
      }
      if (op === 'resource_get') return d;
      if (op === 'resource_note') return noteReq.promise;
      return null;
    });
    await act(async () => root.render(<Resources initial="DUP" openBook={vi.fn()} exit={vi.fn()} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    const saveNoteBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Lưu ghi chú')!;
    await act(async () => {
      saveNoteBtn.click();
      saveNoteBtn.click();
    });
    expect(vi.mocked(invoke).mock.calls.filter(([op]) => op === 'resource_note')).toHaveLength(1);

    // 2b. Editor.submit và Đóng và giữ nháp
    vi.mocked(invoke).mockReset();
    const draftReq = deferred<void>();
    vi.mocked(invoke).mockImplementation(async (op) => {
      if (op === 'resource_draft') return draftReq.promise;
      if (op === 'resource_save') return { itemId: 'ed-1' };
      return null;
    });
    const draft = create('drug');
    draft.payload.title = 'Propofol';
    await act(async () => root.render(<Editor initial={draft} done={vi.fn()} close={vi.fn()} />));
    const checkInput = container.querySelector<HTMLInputElement>('.rs-check input[type="checkbox"]')!;
    await act(async () => checkInput.click());
    const saveEditorBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Lưu và kích hoạt',
    )!;
    await act(async () => {
      saveEditorBtn.click();
      saveEditorBtn.click();
    });
    expect(vi.mocked(invoke).mock.calls.filter(([op]) => op === 'resource_draft')).toHaveLength(1);
    await act(async () => {
      draftReq.resolve();
      await Promise.resolve();
    });
    expect(vi.mocked(invoke).mock.calls.filter(([op]) => op === 'resource_save')).toHaveLength(1);

    // 2b-ii. Editor "Đóng và giữ nháp" bấm đúp < 300 ms chỉ gọi 1 resource_draft
    vi.mocked(invoke).mockReset();
    const closeDraftReq = deferred<void>();
    vi.mocked(invoke).mockImplementation(async (op) => {
      if (op === 'resource_draft') return closeDraftReq.promise;
      return null;
    });
    await act(async () => root.render(<Editor key="ed-close" initial={draft} done={vi.fn()} close={vi.fn()} />));
    const closeDraftBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent === 'Đóng và giữ nháp',
    )!;
    await act(async () => {
      closeDraftBtn.click();
      closeDraftBtn.click();
    });
    expect(vi.mocked(invoke).mock.calls.filter(([op]) => op === 'resource_draft')).toHaveLength(1);

    // 2c. Studio (handleOpenCloze + handleCramQuestion + start)
    vi.mocked(invoke).mockReset();
    const clozeReq = deferred<null>();
    const cramReq = deferred<null>();
    const studioCramReq = deferred<{ items: [string, number][]; session: null; removed: number; added: number }>();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'studio_card_action') return null;
      if (cmd === 'practice_get_session') return null;
      if (cmd === 'studio_report') {
        return {
          asOf: 1_700_000_000_000,
          total: 1,
          samples: 10,
          underSampled: 0,
          skipped: 0,
          topics: {},
          lessons: {},
          rows: [{
            id: '101',
            title: 'Câu yếu 101',
            topic: 'Hô hấp',
            lesson: 'Đặt NKQ',
            updated: false,
            reasons: ['weak'],
            evidence: 'Sai 2 lần',
          }],
        };
      }
      if (cmd === 'qbank_get_preview_question') return clozeReq.promise;
      if (cmd === 'practice_cram_questions') return cramReq.promise;
      if (cmd === 'studio_cram') return studioCramReq.promise;
      return null;
    });
    await act(async () => root.render(<Studio resume={vi.fn()} />));
    await act(async () => container.querySelector<HTMLButtonElement>('.studio-trigger')!.click());
    const clozeBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === 'Tạo Cloze')!;
    await act(async () => {
      clozeBtn.click();
      clozeBtn.click();
    });
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'qbank_get_preview_question')).toHaveLength(1);
    await act(async () => {
      clozeReq.resolve(null);
      await Promise.resolve();
    });

    const rowCramBtn = container.querySelector<HTMLButtonElement>('[data-testid="studio-row-cram-101"]')!;
    await act(async () => {
      rowCramBtn.click();
      rowCramBtn.click();
    });
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'practice_cram_questions')).toHaveLength(1);
    await act(async () => {
      cramReq.resolve(null);
      await Promise.resolve();
    });

    const rowCheckbox = container.querySelector<HTMLInputElement>('.studio-list input[type="checkbox"]')!;
    await act(async () => rowCheckbox.click());
    const footerCramBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('footer button')).find(
      (b) => b.textContent === 'Ôn cấp tốc',
    )!;
    await act(async () => {
      footerCramBtn.click();
      footerCramBtn.click();
    });
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === 'studio_cram')).toHaveLength(1);

    // 2c-ii. Studio act('reveal') bấm đúp < 300 ms chỉ gọi 1 studio_card_action
    vi.mocked(invoke).mockReset();
    const revealReq = deferred<null>();
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === 'practice_get_session') return null;
      if (cmd === 'studio_card_action') {
        const req = args as { action?: string };
        if (req.action === 'get') {
          return { session: 's1', turn: 0, total: 1, skipped: 0, id: 'c1', version: 1, front: 'Mặt trước', back: null, occlusion: false };
        }
        return revealReq.promise;
      }
      if (cmd === 'studio_report') {
        return { asOf: 1_700_000_000_000, total: 0, samples: 0, underSampled: 0, skipped: 0, topics: {}, lessons: {}, rows: [] };
      }
      return null;
    });
    await act(async () => root.render(<Studio key="st-act-dup" resume={vi.fn()} />));
    await act(async () => container.querySelector<HTMLButtonElement>('.studio-trigger')!.click());
    const revealCardBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('footer button')).find(
      (b) => b.textContent === 'Hiện đáp án',
    )!;
    await act(async () => {
      revealCardBtn.click();
      revealCardBtn.click();
    });
    expect(
      vi.mocked(invoke).mock.calls.filter(
        ([cmd, args]) => cmd === 'studio_card_action' && (args as { action?: string }).action === 'reveal',
      ),
    ).toHaveLength(1);

    // 2d. LibraryBookshelf (handleSaveMetadata + handleConfirmDelete)
    const metaReq = deferred<boolean>();
    const delReq = deferred<boolean>();
    const onUpdateBookMetadata = vi.fn(() => metaReq.promise);
    const onDeleteBook = vi.fn(() => delReq.promise);
    await act(async () =>
      root.render(
        <LibraryBookshelf
          returnTo={null}
          books={[makeBook('b-1')]}
          platform="windows"
          isLoading={false}
          isImporting={false}
          statusMessage={null}
          errorMessage={null}
          importBanner={null}
          onOpenBook={vi.fn()}
          onImportPdf={vi.fn()}
          onUpdateBookMetadata={onUpdateBookMetadata}
          onDeleteBook={onDeleteBook}
        />,
      ),
    );
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="bookshelf-more-b-1"]')!.click());
    const editBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Sửa thông tin'))!;
    await act(async () => editBtn.click());
    const metaForm = container.querySelector<HTMLFormElement>('form')!;
    await act(async () => {
      metaForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      metaForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onUpdateBookMetadata).toHaveBeenCalledTimes(1);
    await act(async () => {
      metaReq.resolve(true);
      await Promise.resolve();
    });

    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="bookshelf-more-b-1"]')!.click());
    const delMenuBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Xóa sách'))!;
    await act(async () => delMenuBtn.click());
    const confirmDelBtn = container.querySelector<HTMLButtonElement>('[data-library-confirm-delete]')!;
    await act(async () => {
      confirmDelBtn.click();
      confirmDelBtn.click();
    });
    expect(onDeleteBook).toHaveBeenCalledTimes(1);
  });

  it('Nhóm 3a: xóa bận ngay khi lỗi (0 ms) tại Editor, LibraryView reader, CrossBookSearch và SettingsView builtin', async () => {
    // Editor validate lỗi -> mất data-state="busy" ngay
    const valReq = deferred<never>();
    vi.mocked(invoke).mockImplementation(async (op) => {
      if (op === 'resource_draft') return null;
      if (op === 'resource_validate') return valReq.promise;
      return null;
    });
    await act(async () => root.render(<Editor initial={create('drug')} done={vi.fn()} close={vi.fn()} />));
    const validateBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Kiểm tra')!;
    await act(async () => validateBtn.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS); });
    expect(validateBtn.getAttribute('data-state')).toBe('busy');
    await act(async () => {
      valReq.reject(new Error('invalid_payload'));
      await Promise.resolve();
    });
    expect(validateBtn.getAttribute('data-state')).toBeNull();

    // LibraryView reader empty state nhập PDF lỗi -> tắt library-reader-import-progress ngay
    vi.mocked(invoke).mockReset();
    const pickErrReq = deferred<never>();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'spike_get_runtime_info') {
        return { platform: 'windows', dataRoot: 'D:\\d', booksDir: 'D:\\d\\b', maxCacheBytes: 1024, maxOpenDocs: 2 };
      }
      if (cmd === 'library_list_books') return [];
      if (cmd === 'library_pick_pdf_files') return pickErrReq.promise;
      return null;
    });
    await act(async () => root.render(<LibraryView initialViewMode="reader" />));
    const readerImportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nhập giáo trình PDF'),
    )!;
    await act(async () => readerImportBtn.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS); });
    expect(container.querySelector('[data-testid="library-reader-import-progress"] [role="progressbar"]')).not.toBeNull();
    await act(async () => {
      pickErrReq.reject(new Error('disk_full'));
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="library-reader-import-progress"]')).toBeNull();

    // CrossBookSearch Preview: problem xuất hiện -> xóa busy ngay (không giữ 500 ms)
    const hit = { bookId: 'b1', version: 'v1', pageIndex: 0, pageLabel: '1', parts: [{ text: 'Propofol', matched: true }] };
    const baseModel = {
      active: true,
      expanded: true,
      setExpanded: vi.fn(),
      bookId: '',
      filter: vi.fn(),
      status: { generation: 'g1', books: [], missing: [], blocked: [] },
      problem: '',
      busy: false,
      detail: true,
      retrying: false,
      hits: [hit],
      current: hit,
      target: undefined,
      choose: vi.fn(),
      back: vi.fn(),
      open: vi.fn(),
      opening: true,
      clozeOpen: false,
      setClozeOpen: vi.fn(),
      navigate: vi.fn(),
      retry: vi.fn(),
      results: { requestId: 1, generation: 'g1', hits: [hit], partial: false, replace: true, nextCursor: null },
      loadMore: vi.fn(),
      reload: vi.fn(),
    } as Parameters<typeof CrossBookPanel>[0]['model'];
    await act(async () => root.render(<CrossBookPanel model={baseModel} books={[makeBook('b1')]} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS); });
    expect(container.querySelector('.cb-open-btn')?.getAttribute('data-state')).toBe('busy');
    await act(async () =>
      root.render(<CrossBookPanel model={{ ...baseModel, opening: false, problem: 'Thư viện vừa thay đổi.' }} books={[makeBook('b1')]} />),
    );
    expect(container.querySelector('.cb-open-btn')?.getAttribute('data-state')).toBeNull();

    // SettingsView builtin import thất bại -> tắt ProgressBar và data-state="busy" ngay
    vi.mocked(invoke).mockReset();
    const builtinReq = deferred<never>();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      switch (cmd) {
        case 'spike_get_runtime_info':
          return { platform: 'windows', dataRoot: 'D:\\d', booksDir: 'D:\\d\\b', maxCacheBytes: 1024, maxOpenDocs: 2 };
        case 'spike_get_pdf_metrics':
          return { open_doc_count: 0, tile_cache_bytes: 0, tile_cache_entries: 0 };
        case 'qbank_get_stats':
          return { questionCount: 0, moduleCount: 0, lessonCount: 0, dueCount: 0 };
        case 'knowledge_get_stats':
          return { totalIndexed: 0, questionCount: 0, flashcardCount: 0, bookCount: 0, highlightCount: 0 };
        case 'library_list_books':
          return [];
        case 'backup_list_verified':
          return [];
        case 'gmhs_builtin_qbank_info':
          return { status: 'available', questionCount: 100, sha256: 'c'.repeat(64) };
        case 'gmhs_import_builtin_qbank':
          return builtinReq.promise;
        default:
          return null;
      }
    });
    await act(async () => root.render(<SettingsView initialTab="content" />));
    const builtinBtn = container.querySelector<HTMLButtonElement>('#settings-gmhs-builtin')!;
    await act(async () => builtinBtn.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS); });
    expect(builtinBtn.getAttribute('data-state')).toBe('busy');
    expect(container.querySelector('[data-testid="settings-gmhs-progress"]')).not.toBeNull();
    await act(async () => {
      builtinReq.reject(new Error('builtin_corrupt'));
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="settings-gmhs-progress"]')).toBeNull();
    expect(container.querySelector('#settings-gmhs-builtin')?.getAttribute('data-state')).toBeNull();
  });

  it('Nhóm 3b: invalidateStoreGeneration() nhả khóa treo tại ImageEditor, SyncAndBackupPanel và SettingsView', async () => {
    // ImageEditor: studio_save_image treo -> đổi thế hệ kho phải nhả khóa đóng dialog
    const hangingSave = deferred<never>();
    const group = {
      group: 'g1',
      deck: null,
      onlyTarget: false,
      expected: {},
      source: { book: 'b1', fileSha: 'abc', page: 0, crop: { x: 0, y: 0, w: 1, h: 1 } },
      questions: [{ id: 'q1', rect: { x: 0.1, y: 0.1, w: 0.4, h: 0.2 }, answer: 'Propofol', pearl: null }],
    };
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'flashcard_list_decks') return [];
      if (cmd === 'studio_edit_image') return [group, 'data:image/png;base64,YWJj'];
      if (cmd === 'studio_save_image') return hangingSave.promise;
      return null;
    });
    const onCloseImg = vi.fn();
    await act(async () => root.render(<ImageEditor id="g1" close={onCloseImg} />));
    const img = container.querySelector('img')!;
    Object.defineProperties(img, { naturalWidth: { value: 800 }, naturalHeight: { value: 600 } });
    await act(async () => { img.dispatchEvent(new Event('load')); });
    const savePromptBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Lưu 1 thẻ')!;
    await act(async () => savePromptBtn.click());
    const confirmSaveBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Xác nhận lưu')!;
    await act(async () => confirmSaveBtn.click());
    const imgCloseBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('header button')).find((b) => b.textContent === 'Đóng')!;
    expect(imgCloseBtn.disabled).toBe(true);

    await act(async () => {
      invalidateStoreGeneration();
      await Promise.resolve();
    });
    expect(imgCloseBtn.disabled).toBe(false);
    // Lần 1 thoát màn xác nhận lưu, lần 2 đóng hộp thoại.
    await act(async () => imgCloseBtn.click());
    await act(async () => imgCloseBtn.click());
    expect(onCloseImg).toHaveBeenCalledWith(false);

    // SyncAndBackupPanel: runBusy treo -> đổi thế hệ kho nhả nút ngay
    vi.mocked(invoke).mockReset();
    const hangingExport = deferred<never>();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'backup_list_verified') return [];
      if (cmd === 'library_list_books') return [];
      if (cmd === 'sync_get_status') {
        return {
          deviceId: 'd1', syncStatus: 'disabled', driveFolderId: null, driveFolderName: 'ASH',
          accountLabel: null, pendingOutboxCount: 0, appliedEventsCount: 0,
          lastSuccessfulSyncMs: null, lastErrorCode: null, oauthConfigured: false, hasSealedToken: false,
        };
      }
      if (cmd === 'sync_export_local_zip') return hangingExport.promise;
      return null;
    });
    await act(async () => root.render(<SyncAndBackupPanel />));
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-controls="settings-sync-zip"]')!.click());
    const exportBtn = container.querySelector<HTMLButtonElement>('[data-testid="sync-export-local-btn"]')!;
    await act(async () => exportBtn.click());
    expect(exportBtn.disabled).toBe(true);
    await act(async () => {
      invalidateStoreGeneration();
      await Promise.resolve();
    });
    expect(exportBtn.disabled).toBe(false);
    expect(exportBtn.getAttribute('data-state')).toBeNull();

    // SettingsView: qbank_import_gmhs_zip treo -> đổi thế hệ kho nhả nút ngay
    vi.mocked(invoke).mockReset();
    const hangingZip = deferred<never>();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      switch (cmd) {
        case 'spike_get_runtime_info':
          return { platform: 'windows', dataRoot: 'D:\\d', booksDir: 'D:\\d\\b', maxCacheBytes: 1024, maxOpenDocs: 2 };
        case 'spike_get_pdf_metrics':
          return { open_doc_count: 0, tile_cache_bytes: 0, tile_cache_entries: 0 };
        case 'qbank_get_stats':
          return { questionCount: 0, moduleCount: 0, lessonCount: 0, dueCount: 0 };
        case 'knowledge_get_stats':
          return { totalIndexed: 0, questionCount: 0, flashcardCount: 0, bookCount: 0, highlightCount: 0 };
        case 'library_list_books':
          return [];
        case 'backup_list_verified':
          return [];
        case 'gmhs_builtin_qbank_info':
          return { status: 'unavailable' };
        case 'qbank_import_gmhs_zip':
          return hangingZip.promise;
        default:
          return null;
      }
    });
    await act(async () => root.render(<SettingsView initialTab="content" />));
    const zipInput = container.querySelector<HTMLInputElement>('#settings-gmhs-zip-input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(zipInput, 'D:\\gmhs.zip');
      zipInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const importZipBtn = container.querySelector<HTMLButtonElement>('#settings-gmhs-import')!;
    await act(async () => importZipBtn.click());
    expect(importZipBtn.disabled).toBe(true);
    await act(async () => {
      invalidateStoreGeneration();
      await Promise.resolve();
    });
    expect(importZipBtn.disabled).toBe(false);
    expect(importZipBtn.getAttribute('data-state')).toBeNull();
  });

  it('Nhóm 3c: giữ đủ 500 ms trên đúng nút kích hoạt sau khi IPC xong lúc 350 ms (SubmittedSessionSummary & Studio)', async () => {
    const missedItem: StudySessionItemNavDto = {
      sessionItemId: 12,
      itemOrdinal: 2,
      questionId: 902,
      externalId: 'GMHS-902',
      isLocked: false,
      isFlagged: false,
      isSubmitted: true,
      hasDraft: false,
      draftOptionOrdinal: null,
      isCorrect: false,
      isUnanswered: false,
      caseStepOrdinal: null,
      caseTotalSteps: null,
    };
    await act(async () =>
      root.render(
        <MissedItems
          items={[missedItem]}
          isSessionBusy={false}
          loadingClozeOrdinal={2}
          onJumpToItem={vi.fn()}
          onCreateClozeForItem={vi.fn()}
        />,
      ),
    );
    const getClozeBtn = () =>
      Array.from(container.querySelectorAll('button')).find((b) => {
        const label = b.getAttribute('aria-label') ?? '';
        return label.includes('câu 2') && (label.includes('Tạo Cloze') || label.includes('Đang tải'));
      })!;
    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS); });
    expect(getClozeBtn().getAttribute('data-state')).toBe('busy');
    expect(getClozeBtn().getAttribute('aria-busy')).toBe('true');

    // Kết thúc tại t = 350 ms -> nút vẫn giữ data-state="busy" và aria-busy="true" cho tới t = 800 ms.
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await act(async () =>
      root.render(
        <MissedItems
          items={[missedItem]}
          isSessionBusy={false}
          loadingClozeOrdinal={null}
          onJumpToItem={vi.fn()}
          onCreateClozeForItem={vi.fn()}
        />,
      ),
    );
    expect(getClozeBtn().disabled).toBe(false);
    expect(getClozeBtn().getAttribute('data-state')).toBe('busy');
    expect(getClozeBtn().getAttribute('aria-busy')).toBe('true');

    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_MIN_HOLD_MS - 50); });
    expect(getClozeBtn().getAttribute('data-state')).toBeNull();

    // Studio Tạo Cloze giữ 500 ms trên đúng nút sau khi IPC xong tại 350 ms.
    vi.mocked(invoke).mockReset();
    const previewReq = deferred<unknown>();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'studio_card_action') return null;
      if (cmd === 'practice_get_session') return null;
      if (cmd === 'studio_report') {
        return {
          asOf: 1_700_000_000_000,
          total: 1,
          samples: 10,
          underSampled: 0,
          skipped: 0,
          topics: {},
          lessons: {},
          rows: [{ id: '101', title: 'Câu 101', topic: 'Hô hấp', lesson: '', updated: false, reasons: ['weak'], evidence: '' }],
        };
      }
      if (cmd === 'qbank_get_preview_question') return previewReq.promise;
      return null;
    });
    await act(async () => root.render(<Studio resume={vi.fn()} />));
    await act(async () => container.querySelector<HTMLButtonElement>('.studio-trigger')!.click());
    const studioClozeBtn = () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('.studio-row-actions button')).find(
        (b) => b.textContent === 'Tạo Cloze' || b.textContent === 'Đang tải…',
      )!;
    await act(async () => studioClozeBtn().click());
    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS); });
    expect(studioClozeBtn().getAttribute('data-state')).toBe('busy');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
      previewReq.resolve({
        questionId: 101,
        externalId: 'GMHS-101',
        stem: 'Câu hỏi',
        attendingTip: null,
        keyLearningPoint: 'Điểm chính',
        options: [{ optionOrdinal: 1, label: 'A', optionText: 'Đáp án', isCorrect: true, rationale: null }],
      });
      await Promise.resolve();
    });
    expect(studioClozeBtn().disabled).toBe(false);
    expect(studioClozeBtn().getAttribute('data-state')).toBe('busy');
    expect(studioClozeBtn().getAttribute('aria-busy')).toBe('true');

    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_MIN_HOLD_MS - 50); });
    expect(studioClozeBtn().getAttribute('data-state')).toBeNull();

    // Studio Ôn cấp tốc hàng 101 giữ 500 ms sau khi IPC xong tại 350 ms (không đóng khi không có session trả về).
    const rowCramHoldReq = deferred<null>();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'practice_cram_questions') return rowCramHoldReq.promise;
      return null;
    });
    const rowCramBtn = () => container.querySelector<HTMLButtonElement>('[data-testid="studio-row-cram-101"]')!;
    await act(async () => rowCramBtn().click());
    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS); });
    expect(rowCramBtn().getAttribute('data-state')).toBe('busy');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
      rowCramHoldReq.resolve(null);
      await Promise.resolve();
    });
    expect(rowCramBtn().disabled).toBe(false);
    expect(rowCramBtn().getAttribute('data-state')).toBe('busy');
    expect(rowCramBtn().getAttribute('aria-busy')).toBe('true');
    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_MIN_HOLD_MS - 50); });
    expect(rowCramBtn().getAttribute('data-state')).toBeNull();

    // LibraryBookshelf Xác nhận xóa: lỗi (trả false) nhả data-state="busy" ngay (0 ms), không kẹt 500 ms.
    const delFailReq = deferred<boolean>();
    await act(async () =>
      root.render(
        <LibraryBookshelf
          returnTo={null}
          books={[makeBook('b-hold')]}
          platform="windows"
          isLoading={false}
          isImporting={false}
          statusMessage={null}
          errorMessage={null}
          importBanner={null}
          onOpenBook={vi.fn()}
          onImportPdf={vi.fn()}
          onUpdateBookMetadata={vi.fn(async () => true)}
          onDeleteBook={vi.fn(() => delFailReq.promise)}
        />,
      ),
    );
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="bookshelf-more-b-hold"]')!.click());
    const delBtnMenu = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Xóa sách'))!;
    await act(async () => delBtnMenu.click());
    const delConfirmBtn = () => container.querySelector<HTMLButtonElement>('[data-library-confirm-delete]')!;
    await act(async () => delConfirmBtn().click());
    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS); });
    expect(delConfirmBtn().getAttribute('data-state')).toBe('busy');
    await act(async () => {
      delFailReq.resolve(false);
      await Promise.resolve();
    });
    expect(delConfirmBtn().getAttribute('data-state')).toBeNull();
  });

  it('Nhóm 4: InlineStatus tách aria-live khỏi aria-busy và TodayHero đồng bộ aria-busy với 300/500 ms', async () => {
    await act(async () =>
      root.render(<InlineStatus busy={true} busyLabel="Đang đồng bộ…" progress testId="st-aria" />),
    );
    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS); });
    const liveNode = container.querySelector('[role="status"]')!;
    expect(liveNode).not.toBeNull();
    expect(liveNode.getAttribute('aria-live')).toBe('polite');
    expect(liveNode.getAttribute('aria-busy')).toBeNull();
    expect(liveNode.closest('[aria-busy="true"]')).toBeNull();
    expect(container.querySelector('[data-testid="st-aria"]')?.getAttribute('data-state')).toBe('busy');

    // TodayHero refresh button: 0..299 ms không có aria-busy/data-state, >=300 ms có cả hai, 500 ms giữ cả hai.
    const snap = makeDashboardSnapshot();
    const renderHero = (loading: boolean, hasError = false) =>
      root.render(
        <TodayHero
          snapshot={snap}
          dateLabel="Thứ Tư, 23/12"
          qbankPoolTotal={20}
          loading={loading}
          hasError={hasError}
          quickStudyLocked={false}
          activeExam={null}
          onRefresh={vi.fn()}
          onResumeSession={vi.fn()}
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onOpenSettings={vi.fn()}
          continueSlot={null}
        />,
      );
    await act(async () => renderHero(true));
    const refreshBtn = () => container.querySelector<HTMLButtonElement>('.today-refresh-btn')!;
    expect(refreshBtn().disabled).toBe(true);
    expect(refreshBtn().getAttribute('data-state')).toBeNull();
    expect(refreshBtn().getAttribute('aria-busy')).toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS - 1); });
    expect(refreshBtn().getAttribute('aria-busy')).toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(refreshBtn().getAttribute('data-state')).toBe('busy');
    expect(refreshBtn().getAttribute('aria-busy')).toBe('true');

    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    await act(async () => renderHero(false));
    expect(refreshBtn().disabled).toBe(false);
    expect(refreshBtn().getAttribute('data-state')).toBe('busy');
    expect(refreshBtn().getAttribute('aria-busy')).toBe('true');

    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_MIN_HOLD_MS - 50); });
    expect(refreshBtn().getAttribute('data-state')).toBeNull();
    expect(refreshBtn().getAttribute('aria-busy')).toBeNull();
  });

  it('Nhóm 5: DashboardView và Studio lọc lỗi qua formatRestoreErrorVi, không lộ chuỗi thô ra role="alert"', async () => {
    const rawLeak = 'SQLITE_CORRUPT D:\\secret\\ash.sqlite Bearer ya29.leaked_token';
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'dashboard_get_snapshot') throw new Error(rawLeak);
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
    const dashAlert = container.querySelector('[role="alert"]')?.textContent ?? '';
    expect(dashAlert).toContain('Không thể tải dữ liệu Hôm nay');
    expect(dashAlert).not.toContain('SQLITE_CORRUPT');
    expect(dashAlert).not.toContain('D:\\secret');
    expect(dashAlert).not.toContain('ya29.leaked_token');

    // Studio: studio_report lỗi -> lọc sạch
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'studio_card_action') return null;
      if (cmd === 'practice_get_session') return null;
      if (cmd === 'studio_report') throw new Error(rawLeak);
      return null;
    });
    await act(async () => root.render(<Studio key="st-rep" resume={vi.fn()} />));
    await act(async () => container.querySelector<HTMLButtonElement>('.studio-trigger')!.click());
    const reportAlert = container.querySelector('[role="alert"]')?.textContent ?? '';
    expect(reportAlert.length).toBeGreaterThan(0);
    expect(reportAlert).not.toContain('SQLITE_CORRUPT');
    expect(reportAlert).not.toContain('ya29.leaked_token');

    // Studio: studio_cram lỗi -> lọc sạch
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'studio_card_action') return null;
      if (cmd === 'practice_get_session') return null;
      if (cmd === 'studio_report') {
        return {
          asOf: 1_700_000_000_000,
          total: 1,
          samples: 10,
          underSampled: 0,
          skipped: 0,
          topics: {},
          lessons: {},
          rows: [{ id: '101', title: 'Câu 101', topic: 'Hô hấp', lesson: '', updated: false, reasons: ['weak'], evidence: '' }],
        };
      }
      if (cmd === 'studio_cram') throw new Error(rawLeak);
      return null;
    });
    await act(async () => root.render(<Studio key="st-cram" resume={vi.fn()} />));
    await act(async () => container.querySelector<HTMLButtonElement>('.studio-trigger')!.click());
    await act(async () => container.querySelector<HTMLInputElement>('.studio-list input[type="checkbox"]')!.click());
    const cramBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('footer button')).find((b) => b.textContent === 'Ôn cấp tốc')!;
    await act(async () => cramBtn.click());
    const cramAlert = container.querySelector('[role="alert"]')?.textContent ?? '';
    expect(cramAlert.length).toBeGreaterThan(0);
    expect(cramAlert).not.toContain('SQLITE_CORRUPT');
    expect(cramAlert).not.toContain('ya29.leaked_token');

    // Studio: studio_card_action lỗi -> lọc sạch
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === 'practice_get_session') return null;
      if (cmd === 'studio_card_action') {
        const req = args as { action?: string };
        if (req.action === 'get') {
          return { session: 's1', turn: 0, total: 1, skipped: 0, id: 'c1', version: 1, front: 'Mặt trước', back: null, occlusion: false };
        }
        throw new Error(rawLeak);
      }
      if (cmd === 'studio_report') {
        return { asOf: 1_700_000_000_000, total: 0, samples: 0, underSampled: 0, skipped: 0, topics: {}, lessons: {}, rows: [] };
      }
      return null;
    });
    await act(async () => root.render(<Studio key="st-act" resume={vi.fn()} />));
    await act(async () => container.querySelector<HTMLButtonElement>('.studio-trigger')!.click());
    const revealBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('footer button')).find((b) => b.textContent === 'Hiện đáp án')!;
    await act(async () => revealBtn.click());
    const actAlert = container.querySelector('[role="alert"]')?.textContent ?? '';
    expect(actAlert.length).toBeGreaterThan(0);
    expect(actAlert).not.toContain('SQLITE_CORRUPT');
    expect(actAlert).not.toContain('ya29.leaked_token');
  });

  it('AVD-35: giữ bề rộng nút LibraryBookshelf, ổn định skeleton/meta Tài liệu và chừa chỗ sẵn cho tiến trình Sao lưu', async () => {
    // 1. LibraryBookshelf: khóa bề rộng bằng .ash-btn-label-lock[data-reserve] mà không làm bẩn textContent.
    await act(async () =>
      root.render(
        <LibraryBookshelf
          returnTo={null}
          books={[makeBook('b-avd')]}
          platform="windows"
          isLoading={false}
          isImporting={false}
          statusMessage={null}
          errorMessage={null}
          importBanner={null}
          onOpenBook={vi.fn()}
          onImportPdf={vi.fn()}
          onUpdateBookMetadata={vi.fn(async () => true)}
          onDeleteBook={vi.fn(async () => true)}
        />,
      ),
    );
    const importBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Nhập giáo trình PDF'),
    )!;
    expect(importBtn.querySelector('.ash-btn-label-lock')?.getAttribute('data-reserve')).toBe(
      'Nhập giáo trình PDF',
    );
    expect(importBtn.textContent?.trim()).toBe('Nhập giáo trình PDF');

    await act(async () =>
      root.render(
        <LibraryBookshelf
          returnTo={null}
          books={[makeBook('b-avd')]}
          platform="windows"
          isLoading={false}
          isImporting={true}
          statusMessage={null}
          errorMessage={null}
          importBanner={null}
          onOpenBook={vi.fn()}
          onImportPdf={vi.fn()}
          onUpdateBookMetadata={vi.fn(async () => true)}
          onDeleteBook={vi.fn(async () => true)}
        />,
      ),
    );
    expect(importBtn.textContent?.trim()).toBe('Đang nhập...');
    expect(importBtn.querySelector('.ash-btn-label-lock')?.getAttribute('data-reserve')).toBe(
      'Nhập giáo trình PDF',
    );

    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="bookshelf-more-b-avd"]')!.click());
    const editBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Sửa thông tin'),
    )!;
    await act(async () => editBtn.click());
    const saveMetaBtn = container.querySelector<HTMLButtonElement>('.shelf-meta-form button[type="submit"]')!;
    expect(saveMetaBtn.querySelector('.ash-btn-label-lock')?.getAttribute('data-reserve')).toBe('Lưu thông tin');
    expect(saveMetaBtn.textContent?.trim()).toBe('Lưu thông tin');

    // 2. Resources: .rs-menu-count giữ data-reserve khi !catalog, .rs-catalog-stage bọc skeleton + overlay busy, CSS skeleton theo font-size/line-height.
    vi.mocked(invoke).mockReset();
    const listHold = deferred<Catalog>();
    vi.mocked(invoke).mockImplementation(async (op) => {
      if (op === 'resource_list') return listHold.promise;
      return null;
    });
    await act(async () => root.render(<Resources openBook={vi.fn()} exit={vi.fn()} />));
    const countEl = container.querySelector<HTMLElement>('.rs-menu-meta .rs-menu-count')!;
    expect(countEl).not.toBeNull();
    expect(countEl.getAttribute('data-reserve')).toBeTruthy();
    const stageEl = container.querySelector<HTMLElement>('.rs-catalog-stage')!;
    expect(stageEl).not.toBeNull();
    expect(stageEl.querySelector('[data-testid="resources-catalog-skeleton"]')).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(BUSY_DELAY_MS); });
    const catalogBusyEl = stageEl.querySelector<HTMLElement>('.rs-catalog-busy-status[data-state="busy"]')!;
    expect(catalogBusyEl).not.toBeNull();

    const resourcesCss = readSourceCss('src/features/resources/resources.css');
    const busyStatusCss = readSourceCss('src/styles/components/busy-status.css');
    expect(resourcesCss).toMatch(/\.rs-catalog-busy-status\[data-state='busy'\]\s*\{[^}]*position:\s*absolute;/s);
    expect(resourcesCss).toMatch(/\.rs-skeleton-line::before\s*\{\s*content:\s*"\\00a0";\s*\}/);
    expect(resourcesCss).toMatch(/\.rs-skeleton-title\s*\{[^}]*font-size:\s*var\(--type-label\);[^}]*line-height:\s*var\(--type-label-lh\);/s);
    expect(resourcesCss).toMatch(/\.rs-skeleton-meta\s*\{[^}]*font-size:\s*var\(--type-caption\);[^}]*line-height:\s*var\(--type-caption-lh\);/s);
    expect(busyStatusCss).toMatch(/\.ash-btn-label-lock::before\s*\{[^}]*content:\s*attr\(data-reserve\);/s);
    expect(busyStatusCss).toMatch(/\.ash-inline-status-sizer::before\s*\{[^}]*content:\s*attr\(data-reserve\);/s);

    // 3. SyncAndBackupPanel: thanh tiến trình Sao lưu chừa chỗ sẵn bằng .ash-inline-status-slot/.ash-inline-status-sizer trước khi bận.
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'backup_list_verified') return [];
      if (cmd === 'library_list_books') return [];
      if (cmd === 'sync_get_status') {
        return {
          deviceId: 'd1', syncStatus: 'disabled', driveFolderId: null, driveFolderName: 'ASH',
          accountLabel: null, pendingOutboxCount: 0, appliedEventsCount: 0,
          lastSuccessfulSyncMs: null, lastErrorCode: null, oauthConfigured: false, hasSealedToken: false,
        };
      }
      return null;
    });
    await act(async () => root.render(<SyncAndBackupPanel />));
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-controls="settings-sync-backup"]')!.click());
    const backupSection = container.querySelector('#settings-sync-backup')!;
    const reservedSlot = backupSection.querySelector('.ash-inline-status-slot');
    const sizer = reservedSlot?.querySelector('.ash-inline-status-sizer');
    expect(reservedSlot).not.toBeNull();
    expect(sizer?.getAttribute('aria-hidden')).toBe('true');
    expect(sizer?.getAttribute('data-progress')).toBe('true');
    expect(sizer?.getAttribute('data-reserve')).toContain('Đang kiểm tra bản sao lưu');
    expect(backupSection.querySelector('[data-testid="backup-zip-progress"]')).toBeNull();
    expect(backupSection.textContent).not.toContain('Đang kiểm tra bản sao lưu');
  });
});
