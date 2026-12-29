import { invoke } from '@tauri-apps/api/core';
import { act, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', () => ({
  isTauri: vi.fn(() => false),
  invoke: vi.fn(),
}));

vi.mock('./tauriApi', () => ({
  ashApi: {
    libraryOpenBook: vi.fn(),
    libraryCloseBook: vi.fn(),
    libraryListHighlights: vi.fn(),
    libraryListBookmarks: vi.fn(),
    libraryGetPageMetricsWindow: vi.fn(),
    librarySaveReadingPosition: vi.fn(),
    libraryListBooks: vi.fn(),
    syncGetStatus: vi.fn(),
    syncResetFromDrive: vi.fn(),
    backupListVerified: vi.fn(),
    backupRunDailyAutoCheck: vi.fn(),
    backupPreflightZipDialog: vi.fn(),
    backupConfirmRestore: vi.fn(),
    backupCancelRestorePreflight: vi.fn(),
    spikeGetRuntimeInfo: vi.fn(),
  },
}));

import { ashApi } from './tauriApi';
import {
  __resetStoreGenerationForTest,
  beginStoreRestore,
  getInFlightStoreWriteCount,
  getStoreGeneration,
  invalidateStoreGeneration,
  isStoreRestoring,
  runStoreWrite,
} from './storeGeneration';
import { clearAllDrafts, flushDrafts, writeDraft } from '../features/workbench/sessionDrafts';
import { Editor } from '../features/resources/editor/Editor';
import { Practice } from '../features/resources/osce/Practice';
import { Resources } from '../features/resources/Resources';
import { create, type Catalog, type Detail, type Draft, type Run } from '../features/resources/model';
import { usePdfViewportScroll } from '../features/library/usePdfViewportScroll';
import { SyncAndBackupPanel } from '../features/settings/SyncAndBackupPanel';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

const mockedInvoke = vi.mocked(invoke);
const mockedApi = vi.mocked(ashApi);

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  __resetStoreGenerationForTest();
  clearAllDrafts();
  mockedApi.libraryListBooks.mockResolvedValue([]);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  vi.useRealTimers();
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
  clearAllDrafts();
  __resetStoreGenerationForTest();
});

describe('storeGeneration · cơ chế thế hệ kho và cổng khôi phục dùng chung', () => {
  it('chờ lệnh đang bay hoàn tất, tạm giữ lệnh mới khi đang khôi phục, hủy khi commit và gửi tiếp khi abort', async () => {
    const gen0 = getStoreGeneration();
    const p1 = deferred<string>();
    const w1 = runStoreWrite(gen0, () => p1.promise);
    expect(getInFlightStoreWriteCount()).toBe(1);

    const fn2 = vi.fn(async () => 'w2-ok');
    let restoreReady = false;
    const restorePromise = beginStoreRestore(500).then((guard) => {
      restoreReady = true;
      return guard;
    });
    expect(isStoreRestoring()).toBe(true);

    // Lệnh mới phát sinh trong lúc đang chờ drain/khôi phục phải bị tạm giữ.
    const w2 = runStoreWrite(gen0, fn2);
    await flushMicrotasks();
    expect(restoreReady).toBe(false);
    expect(fn2).not.toHaveBeenCalled();

    // Khi p1 xong -> beginStoreRestore mới mở cho Rust chạy, nhưng w2 vẫn bị giữ.
    p1.resolve('w1-ok');
    const guard = await restorePromise;
    expect(await w1).toEqual({ executed: true, value: 'w1-ok' });
    await flushMicrotasks();
    expect(fn2).not.toHaveBeenCalled();

    // Khôi phục thành công -> tăng thế hệ, mở cổng và bỏ w2 (không gọi fn2).
    const gen1 = guard.commit();
    expect(gen1).toBe(gen0 + 1);
    expect(isStoreRestoring()).toBe(false);
    expect(await w2).toEqual({ executed: false });
    expect(fn2).not.toHaveBeenCalled();

    // Lần 2: khôi phục bị hủy/lỗi -> abort giữ nguyên thế hệ và gửi tiếp lệnh đang giữ, không mất nháp.
    const fn3 = vi.fn(async () => 'w3-ok');
    const guard2 = await beginStoreRestore(500);
    const w3 = runStoreWrite(gen1, fn3);
    await flushMicrotasks();
    expect(fn3).not.toHaveBeenCalled();

    guard2.abort();
    expect(getStoreGeneration()).toBe(gen1);
    expect(isStoreRestoring()).toBe(false);
    expect(await w3).toEqual({ executed: true, value: 'w3-ok' });
    expect(fn3).toHaveBeenCalledTimes(1);
  });

  it('giới hạn thời gian chờ lệnh đang bay để tránh treo khôi phục khi IPC bị kẹt', async () => {
    vi.useFakeTimers();
    const gen0 = getStoreGeneration();
    const hung = deferred<void>();
    void runStoreWrite(gen0, () => hung.promise);

    let resolved = false;
    const guardPromise = beginStoreRestore(40).then((g) => {
      resolved = true;
      return g;
    });
    await flushMicrotasks();
    expect(resolved).toBe(false);

    await vi.advanceTimersByTimeAsync(45);
    const guard = await guardPromise;
    expect(resolved).toBe(true);

    const lateFn = vi.fn(async () => {});
    const lateWrite = runStoreWrite(gen0, lateFn);
    guard.commit();
    expect(await lateWrite).toEqual({ executed: false });
    expect(lateFn).not.toHaveBeenCalled();
    hung.resolve();
    await flushMicrotasks();
  });

  it('ca (a) sessionDrafts: write1 trả về muộn sau khôi phục không chạy write2; hủy/lỗi thì write2 vẫn gửi đủ', async () => {
    // 1) Khôi phục thành công khi write1 đang bay và write2 xếp hàng sau write1.
    const p1 = deferred<void>();
    const fn1 = vi.fn(() => p1.promise);
    const fn2 = vi.fn(async () => {});
    const r1 = writeDraft('sess-a', '1:option', fn1);
    const r2 = writeDraft('sess-a', '1:flag', fn2);
    await flushMicrotasks();
    expect(fn1).toHaveBeenCalledTimes(1);
    expect(fn2).not.toHaveBeenCalled();

    const guard = await beginStoreRestore(0);
    guard.commit();
    clearAllDrafts();

    // p1 trả về muộn sau khi kho mới đã thay xong -> write2 tuyệt đối không được chạy.
    p1.resolve();
    await r1;
    await r2;
    await flushMicrotasks();
    expect(fn2).not.toHaveBeenCalled();
    await expect(flushDrafts('sess-a')).resolves.toBeUndefined();

    // 2) Trong lúc đang khôi phục, p1 xong -> write2 bị tạm giữ -> khôi phục lỗi/hủy (abort) -> write2 gửi tiếp không mất nháp.
    const p3 = deferred<void>();
    const fn3 = vi.fn(() => p3.promise);
    const fn4 = vi.fn(async () => {});
    const r3 = writeDraft('sess-b', '2:option', fn3);
    const r4 = writeDraft('sess-b', '2:flag', fn4);
    await flushMicrotasks();
    expect(fn3).toHaveBeenCalledTimes(1);

    const restorePromise = beginStoreRestore(500);
    p3.resolve();
    const guardAbort = await restorePromise;
    await r3;
    await flushMicrotasks();
    expect(fn4).not.toHaveBeenCalled();

    guardAbort.abort();
    await r4;
    expect(fn4).toHaveBeenCalledTimes(1);
  });

  it('ca (b) Editor OSCE: resource_draft #2 xếp hàng sau #1 chậm bị chặn khi khôi phục xong và chạy tiếp khi hủy/lỗi', async () => {
    vi.useFakeTimers();
    const makeDraft = (): Draft => create('osce');

    // 1) Khôi phục thành công + unmount Editor -> resource_draft #2 không được gọi vào kho mới.
    const draft1 = deferred<unknown>();
    mockedInvoke.mockImplementation((cmd) => {
      if (cmd === 'resource_draft') {
        const calls = mockedInvoke.mock.calls.filter(([op]) => op === 'resource_draft').length;
        return calls === 1 ? draft1.promise : Promise.resolve({ ok: true });
      }
      return Promise.resolve(undefined);
    });

    await act(async () => {
      root!.render(<Editor initial={makeDraft()} done={vi.fn()} close={vi.fn()} />);
    });
    const titleInput = container!.querySelector<HTMLInputElement>('input')!;
    const setTitle = async (val: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(titleInput, val);
        titleInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };

    await setTitle('Trạm cũ nhịp 1');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(mockedInvoke.mock.calls.filter(([op]) => op === 'resource_draft')).toHaveLength(1);

    await setTitle('Trạm cũ nhịp 2');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    // #2 đang chờ sau #1 trong queue.current.
    expect(mockedInvoke.mock.calls.filter(([op]) => op === 'resource_draft')).toHaveLength(1);

    const guard = await beginStoreRestore(0);
    guard.commit();
    await act(async () => {
      root!.unmount();
    });
    root = createRoot(container!);

    // #1 trả về muộn sau khôi phục -> #2 bị bỏ, tổng số lần gọi vẫn là 1.
    await act(async () => {
      draft1.resolve({ ok: true });
      await flushMicrotasks(10);
    });
    expect(mockedInvoke.mock.calls.filter(([op]) => op === 'resource_draft')).toHaveLength(1);

    // 2) Khôi phục bị hủy/lỗi (abort) -> Editor còn mở, #2 bị tạm giữ khi khôi phục rồi gửi tiếp đủ dữ liệu nhịp 2.
    mockedInvoke.mockClear();
    const draftAbort1 = deferred<unknown>();
    mockedInvoke.mockImplementation((cmd) => {
      if (cmd === 'resource_draft') {
        const calls = mockedInvoke.mock.calls.filter(([op]) => op === 'resource_draft').length;
        return calls === 1 ? draftAbort1.promise : Promise.resolve({ ok: true });
      }
      return Promise.resolve(undefined);
    });
    await act(async () => {
      root!.render(<Editor initial={makeDraft()} done={vi.fn()} close={vi.fn()} />);
    });
    const titleInput2 = container!.querySelector<HTMLInputElement>('input')!;
    const setTitle2 = async (val: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(titleInput2, val);
        titleInput2.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    await setTitle2('Giữ nháp 1');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    await setTitle2('Giữ nháp 2');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(mockedInvoke.mock.calls.filter(([op]) => op === 'resource_draft')).toHaveLength(1);

    let guardAbort!: Awaited<ReturnType<typeof beginStoreRestore>>;
    await act(async () => {
      const restoreP = beginStoreRestore(500);
      draftAbort1.resolve({ ok: true });
      guardAbort = await restoreP;
      await flushMicrotasks(10);
    });
    // Khi đang khôi phục, #2 vẫn phải bị tạm giữ.
    expect(mockedInvoke.mock.calls.filter(([op]) => op === 'resource_draft')).toHaveLength(1);

    await act(async () => {
      guardAbort.abort();
      await flushMicrotasks(10);
    });
    const draftCalls = mockedInvoke.mock.calls.filter(([op]) => op === 'resource_draft');
    expect(draftCalls).toHaveLength(2);
    expect(JSON.stringify(draftCalls[1][1])).toContain('Giữ nháp 2');
  });

  it('ca (c) usePdfViewportScroll: không flush vị trí đọc lúc unmount do khôi phục, giữ tạm khi đang khôi phục, và lưu đủ khi thường/hủy', async () => {
    vi.useFakeTimers();
    mockedApi.libraryOpenBook.mockResolvedValue({
      metadata: {
        id: 'book-1',
        title: 'Giáo trình GMHS',
        author: null,
        fileName: 'book.pdf',
        fileSha256: 'a'.repeat(64),
        fileSizeBytes: 1024,
        pageCount: 20,
        firstPageWidthPt: 612,
        firstPageHeightPt: 792,
        createdAtUtc: '2026-12-01T00:00:00Z',
        updatedAtUtc: '2026-12-01T00:00:00Z',
      },
      position: { bookId: 'book-1', pageIndex: 0, scrollOffsetPermille: 0, zoomPermille: 1000 },
      toc: [],
      pageLabels: [],
    } as unknown as Awaited<ReturnType<typeof ashApi.libraryOpenBook>>);
    mockedApi.libraryListHighlights.mockResolvedValue([]);
    mockedApi.libraryListBookmarks.mockResolvedValue([]);
    mockedApi.libraryGetPageMetricsWindow.mockResolvedValue([]);
    mockedApi.librarySaveReadingPosition.mockResolvedValue({
      bookId: 'book-1', pageIndex: 5, scrollOffsetPermille: 0, zoomPermille: 1000,
    } as Awaited<ReturnType<typeof ashApi.librarySaveReadingPosition>>);
    mockedApi.libraryCloseBook.mockResolvedValue(undefined);

    const setPaneError = vi.fn();
    const reportError = vi.fn();
    let apiRef: ReturnType<typeof usePdfViewportScroll> | null = null;
    function ScrollHarness() {
      const scrollRef = useRef<HTMLDivElement | null>(null);
      const unmountedRef = useRef(false);
      const openGenRef = useRef(0);
      const composingRef = useRef(false);
      const jumpToPageRef = useRef<number | null>(null);
      const clearSelRef = useRef(() => {});
      const showToastRef = useRef(() => {});
      const onCurrentPageChangeRef = useRef<((p: number) => void) | undefined>(undefined);
      const onBookOpenedRef = useRef<((id: string) => void) | undefined>(undefined);
      const onResetRef = useRef(() => {});
      const onApplyRef = useRef(() => {});
      useEffect(() => () => { unmountedRef.current = true; }, []);
      const hook = usePdfViewportScroll({
        bookId: 'book-1',
        bookPageCount: 20,
        compact: false,
        jumpToPage: null,
        jumpSeq: 0,
        jumpOffset: 0,
        scrollContainerRef: scrollRef,
        unmountedRef,
        bookOpenGenRef: openGenRef,
        composingRef,
        isComposing: false,
        jumpToPageRef,
        clearNativeSelectionRef: clearSelRef,
        showUndoToastRef: showToastRef,
        onCurrentPageChangeRef,
        onBookOpenedRef,
        onResetBookAuxStateRef: onResetRef,
        onApplyLoadedAnnotationsRef: onApplyRef,
        setPaneError,
        reportError,
      });
      apiRef = hook;
      return <div ref={scrollRef} />;
    }

    // 1) Unmount do khôi phục kho -> KHÔNG flush librarySaveReadingPosition vào kho mới.
    await act(async () => { root!.render(<ScrollHarness />); });
    await flushMicrotasks(8);
    await act(async () => { apiRef!.changePage(5); });
    const guard1 = await beginStoreRestore(0);
    guard1.commit();
    await act(async () => { root!.unmount(); });
    await flushMicrotasks(8);
    expect(mockedApi.librarySaveReadingPosition).not.toHaveBeenCalled();

    // 2) Debounce 350ms nổ trong lúc ĐANG khôi phục:
    //    - Nếu commit -> bỏ, 0 lần gọi.
    //    - Nếu abort (hủy/lỗi) -> gửi tiếp, không mất vị trí đọc.
    root = createRoot(container!);
    await act(async () => { root!.render(<ScrollHarness />); });
    await flushMicrotasks(8);
    await act(async () => { apiRef!.changePage(7); });
    const guard2 = await beginStoreRestore(500);
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(mockedApi.librarySaveReadingPosition).not.toHaveBeenCalled();
    guard2.commit();
    await flushMicrotasks(8);
    expect(mockedApi.librarySaveReadingPosition).not.toHaveBeenCalled();

    // Re-mount ở thế hệ mới, kiểm abort -> lưu đủ vị trí đọc trang 9.
    await act(async () => { root!.unmount(); });
    root = createRoot(container!);
    await act(async () => { root!.render(<ScrollHarness />); });
    await flushMicrotasks(8);
    await act(async () => { apiRef!.changePage(9); });
    const guard3 = await beginStoreRestore(500);
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(mockedApi.librarySaveReadingPosition).not.toHaveBeenCalled();
    guard3.abort();
    await flushMicrotasks(8);
    expect(mockedApi.librarySaveReadingPosition).toHaveBeenCalledTimes(1);
    expect(mockedApi.librarySaveReadingPosition).toHaveBeenCalledWith('book-1', 9, 0, 1000);

    // 3) Unmount bình thường (không khôi phục) vẫn flush dirtyPosition như cũ.
    mockedApi.librarySaveReadingPosition.mockClear();
    await act(async () => { apiRef!.changePage(11); });
    await act(async () => { root!.unmount(); });
    root = null;
    await flushMicrotasks(8);
    expect(mockedApi.librarySaveReadingPosition).toHaveBeenCalledTimes(1);
    expect(mockedApi.librarySaveReadingPosition).toHaveBeenCalledWith('book-1', 11, 0, 1000);
  });

  it('Practice OSCE: osce_step đang bay xong muộn sau khôi phục không bắn osce_pause vào kho mới', async () => {
    const stepDef = deferred<Run>();
    const initialRun: Run = {
      runId: 'run-1',
      itemId: 'osce-1',
      title: 'Đặt nội khí quản khó',
      scope: 'Đường thở',
      prompt: 'Bước 1: đánh giá Mallampati',
      canSkip: true,
      status: 'open',
      paused: false,
      scheduled: false,
      sourceLabel: 'Sổ tay',
      seq: 1,
      step: { ordinal: 1, elapsed: 0, revealed: false },
      steps: [],
    } as unknown as Run;
    mockedInvoke.mockImplementation((cmd) => {
      if (cmd === 'osce_step') return stepDef.promise;
      return Promise.resolve({ ...initialRun, paused: true, seq: 2 });
    });

    await act(async () => {
      root!.render(<Practice initial={initialRun} close={vi.fn()} open={vi.fn()} />);
    });
    const revealBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Đối chiếu'),
    );
    expect(revealBtn).toBeDefined();
    await act(async () => {
      revealBtn!.click();
    });
    expect(mockedInvoke).toHaveBeenCalledWith('osce_step', expect.anything());

    // Mở hộp Cài đặt (dialog[open]) đặt suspend=true trong khi osce_step đang bay.
    const dlg = document.createElement('dialog');
    dlg.setAttribute('open', '');
    document.body.appendChild(dlg);
    try {
      await flushMicrotasks();
      const guard = await beginStoreRestore(0);
      guard.commit();
      await act(async () => {
        root!.unmount();
      });
      root = null;
      await act(async () => {
        stepDef.resolve({ ...initialRun, seq: 2 });
        await flushMicrotasks(10);
      });
      expect(mockedInvoke.mock.calls.some(([op]) => op === 'osce_pause')).toBe(false);
    } finally {
      dlg.remove();
    }
  });

  it('SyncAndBackupPanel tích hợp beginStoreRestore: chờ lệnh đang bay, tạm giữ lệnh mới, gửi tiếp khi lỗi và hủy khi thành công', async () => {
    mockedApi.syncGetStatus.mockResolvedValue({
      deviceId: 'dev-1', syncStatus: 'disabled', driveFolderId: null, driveFolderName: 'AnesthesiaStudyHub_Sync',
      accountLabel: null, pendingOutboxCount: 0, appliedEventsCount: 0, lastSuccessfulSyncMs: null,
      lastErrorCode: null, oauthConfigured: false, hasSealedToken: false,
    });
    mockedApi.backupListVerified.mockResolvedValue([]);
    mockedApi.backupRunDailyAutoCheck.mockResolvedValue({
      created: false, backup: null, existingTodayPath: null, prunedCount: 0, verifiedCount: 0,
    } as Awaited<ReturnType<typeof ashApi.backupRunDailyAutoCheck>>);
    mockedApi.spikeGetRuntimeInfo.mockResolvedValue({ platform: 'android', dataRoot: '', booksDir: '', maxCacheBytes: 1024, maxOpenDocs: 2 });
    const preflightDto = {
      token: 'tok-gate-1', sourceKind: 'externalZip', sourceFileName: null, displayName: 'seed.zip',
      archiveSha256: 'a'.repeat(64), archiveBytes: 1024, schemaVersion: 1, createdAtUtc: '2026-12-01T00:00:00Z',
      includesPdfs: false, fileCount: 7, pdfFileCount: 0, mediaFileCount: 0, totalExpandedBytes: 2048,
      backupCounts: { questions: 10, flashcards: 5, studySessions: 1, pdfBooks: 0, resources: 1, osceRuns: 0 },
      liveStoreUnavailable: false,
      liveCounts: { questions: 1, flashcards: 0, studySessions: 0, pdfBooks: 0, resources: 0, osceRuns: 0 },
      isLiveStoreEmpty: false, requiresOverwriteAck: true, preRestoreWillIncludePdfs: false,
      rescueCopyRequired: false, livePendingSyncOutboxCount: 0, livePendingResourceOutboxCount: 0,
      liveOpenTutorOrPracticeCount: 0, liveResourceDraftCount: 0, pdfsRemovedOnRestoreCount: 0,
      pdfsOverwrittenOnRestoreCount: 0, backupBooksMissingPdfOnDeviceCount: 0, backupBooksMismatchedPdfOnDeviceCount: 0,
      requiredDiskBytes: 1024, availableDiskBytes: 1024 * 1024, insufficientDiskSpace: false, ttlSeconds: 300,
    } as unknown as Awaited<ReturnType<typeof ashApi.backupPreflightZipDialog>>;
    mockedApi.backupPreflightZipDialog.mockResolvedValue(preflightDto);

    const onDataChanged = vi.fn();
    await act(async () => {
      root!.render(<SyncAndBackupPanel onDataChanged={onDataChanged} />);
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-controls="settings-sync-backup"]')?.click();
    });

    // Ca 1: Khôi phục trả lỗi -> phải chờ p1 xong mới gọi backupConfirmRestore, tạm giữ w2 trong lúc chạy, lỗi thì gửi tiếp w2.
    const confirmErrDef = deferred<Awaited<ReturnType<typeof ashApi.backupConfirmRestore>>>();
    mockedApi.backupConfirmRestore.mockReturnValueOnce(confirmErrDef.promise);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLInputElement>('[data-testid="restore-overwrite-ack-checkbox"]')!.click();
    });

    const p1 = deferred<void>();
    const fn1 = vi.fn(() => p1.promise);
    const fn2 = vi.fn(async () => {});
    const w1 = writeDraft('sess-panel-err', '1:opt', fn1);
    const w2 = writeDraft('sess-panel-err', '1:flag', fn2);
    await flushMicrotasks();
    expect(fn1).toHaveBeenCalledTimes(1);

    const confirmBtn = container!.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!;
    act(() => { confirmBtn.click(); });
    await flushMicrotasks();
    // Chưa được gọi backupConfirmRestore khi p1 đang bay!
    expect(mockedApi.backupConfirmRestore).not.toHaveBeenCalled();

    p1.resolve();
    await w1;
    await flushMicrotasks(8);
    expect(mockedApi.backupConfirmRestore).toHaveBeenCalledTimes(1);
    // Trong lúc backupConfirmRestore đang chạy, fn2 vẫn phải bị tạm giữ.
    expect(fn2).not.toHaveBeenCalled();

    await act(async () => {
      confirmErrDef.reject(new Error('ZIP hỏng'));
      await flushMicrotasks(8);
    });
    await w2;
    expect(fn2).toHaveBeenCalledTimes(1);
    expect(onDataChanged).not.toHaveBeenCalledWith('restore', expect.anything());

    // Ca 2: Hủy preflight không tăng thế hệ, không làm mất nháp.
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-cancel-btn"]')?.click();
    });
    const fnCancel = vi.fn(async () => {});
    await writeDraft('sess-panel-cancel', '1:opt', fnCancel);
    expect(fnCancel).toHaveBeenCalledTimes(1);

    // Ca 3: Khôi phục thành công -> mở lại preflight, tạm giữ fn4, commit thì bỏ fn4 hoàn toàn!
    const confirmOkDef = deferred<Awaited<ReturnType<typeof ashApi.backupConfirmRestore>>>();
    mockedApi.backupConfirmRestore.mockReturnValueOnce(confirmOkDef.promise);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="backup-restore-dialog-btn"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLInputElement>('[data-testid="restore-overwrite-ack-checkbox"]')!.click();
    });
    const p3 = deferred<void>();
    const fn3 = vi.fn(() => p3.promise);
    const fn4 = vi.fn(async () => {});
    const w3 = writeDraft('sess-panel-ok', '2:opt', fn3);
    const w4 = writeDraft('sess-panel-ok', '2:flag', fn4);
    await flushMicrotasks();

    act(() => {
      container!.querySelector<HTMLButtonElement>('[data-testid="restore-preflight-confirm-btn"]')!.click();
    });
    await flushMicrotasks();
    expect(mockedApi.backupConfirmRestore).toHaveBeenCalledTimes(1);

    p3.resolve();
    await w3;
    await flushMicrotasks(8);
    expect(mockedApi.backupConfirmRestore).toHaveBeenCalledTimes(2);
    expect(fn4).not.toHaveBeenCalled();

    await act(async () => {
      confirmOkDef.resolve({
        restoredFiles: 7, schemaVersion: 1, restoredPdfs: 0, syncPaused: true,
        preRestoreBackupFile: 'pre.zip', activeExamSessionId: null, recoveredFromLockedStore: false, cleanupWarning: null,
      });
      await flushMicrotasks(8);
    });
    await w4;
    expect(fn4).not.toHaveBeenCalled();
    expect(onDataChanged).toHaveBeenCalledWith('restore', null);
  });

  it('Resources.saveNote: chờ ghi đang bay, tạm giữ khi đang khôi phục/tải lại, gửi tiếp khi abort, hủy khi commit và chặn bấm sau invalidate', async () => {
    vi.useFakeTimers();
    const makeCatalog = (): Catalog => ({
      items: [{
        itemId: 'A', title: 'Trạm A', source: 'QA', version: '1', kind: 'osce',
        builtin: false, saved: false, conflict: false, due: null, last: null,
      }],
      total: 1, drafts: [], pending: 0, packErrors: [],
    });
    const makeDetail = (noteRev = 'n1', text = 'Gốc A'): Detail => {
      const payload = create('osce').payload;
      payload.title = 'Trạm A';
      return {
        itemId: 'A', due: null, history: [],
        heads: [{ revisionId: 'b1', deleted: false, updated: 1, payload }],
        notes: [{ revisionId: noteRev, deleted: false, updated: 1, payload: { text, saved: false } }],
      };
    };

    let readHandler: () => Detail | Promise<Detail> = () => makeDetail('n1', 'Gốc A');
    let noteHandler: () => Promise<unknown> = () => Promise.resolve({ itemId: 'A', revisionId: 'n2' });
    mockedInvoke.mockImplementation((op) => {
      if (op === 'resource_list') return Promise.resolve(makeCatalog());
      if (op === 'resource_get') return Promise.resolve(readHandler());
      if (op === 'resource_note') return noteHandler();
      return Promise.resolve(undefined);
    });

    const mountResources = async () => {
      await act(async () => {
        root!.render(<Resources initial="A" openBook={vi.fn()} exit={vi.fn()} />);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
      await flushMicrotasks(8);
    };
    const noteBox = () => container!.querySelector<HTMLTextAreaElement>('[aria-label="Ghi chú cá nhân"]')!;
    const saveBtn = () => Array.from(container!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent === 'Lưu ghi chú',
    )!;
    const setNote = async (val: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(noteBox(), val);
        noteBox().dispatchEvent(new Event('input', { bubbles: true }));
      });
    };
    const noteCalls = () => mockedInvoke.mock.calls.filter(([op]) => op === 'resource_note');

    // 1) Ca đang bay: beginStoreRestore phải chờ resource_note hoàn tất; refresh về trễ sau commit không ghi đè state.
    await mountResources();
    const inFlightNote = deferred<{ itemId: string; revisionId: string }>();
    const lateRefresh = deferred<Detail>();
    noteHandler = () => inFlightNote.promise;
    readHandler = () => lateRefresh.promise;

    await setNote('Ghi chú đang bay');
    await act(async () => { saveBtn().click(); });
    expect(noteCalls()).toHaveLength(1);

    let restoreReady = false;
    const restoreP = beginStoreRestore(500).then((g) => {
      restoreReady = true;
      return g;
    });
    await flushMicrotasks();
    expect(restoreReady).toBe(false);

    await act(async () => {
      inFlightNote.resolve({ itemId: 'A', revisionId: 'n2' });
      await flushMicrotasks(8);
    });
    const guard1 = await restoreP;
    expect(restoreReady).toBe(true);
    guard1.commit();

    // resource_get (refresh) trả về muộn sau khi đã commit -> bị bỏ qua, không ghi đè UI hay chuyển lỗi.
    await act(async () => {
      lateRefresh.resolve(makeDetail('n2', 'Bản cũ về trễ'));
      await flushMicrotasks(8);
    });
    expect(noteBox().value).toBe('Ghi chú đang bay');

    // 2) Ca tạm giữ -> abort (lỗi/hủy): giữ nguyên nháp và gửi resource_note + tải lại phiên bản mới.
    await act(async () => { root!.unmount(); });
    root = createRoot(container!);
    mockedInvoke.mockClear();
    readHandler = () => makeDetail('n1', 'Gốc A');
    noteHandler = () => Promise.resolve({ itemId: 'A', revisionId: 'n2' });
    await mountResources();

    const guardAbort = await beginStoreRestore(500);
    await setNote('Nháp giữ khi hủy');
    readHandler = () => makeDetail('n2', 'Nháp giữ khi hủy');
    await act(async () => { saveBtn().click(); });
    await flushMicrotasks(8);
    expect(noteCalls()).toHaveLength(0);

    await act(async () => {
      guardAbort.abort();
      await flushMicrotasks(10);
    });
    expect(noteCalls()).toHaveLength(1);
    expect(JSON.stringify(noteCalls()[0][1])).toContain('Nháp giữ khi hủy');
    expect(noteBox().value).toBe('Nháp giữ khi hủy');
    expect(noteBox().disabled).toBe(false);

    // 3) Ca tạm giữ -> commit (thành công): hủy resource_note của kho cũ, 0 lệnh ghi được gửi.
    mockedInvoke.mockClear();
    const guardCommit = await beginStoreRestore(500);
    await setNote('Nháp kho cũ bị bỏ');
    await act(async () => { saveBtn().click(); });
    await flushMicrotasks(8);
    expect(noteCalls()).toHaveLength(0);

    await act(async () => {
      guardCommit.commit();
      await flushMicrotasks(10);
    });
    expect(noteCalls()).toHaveLength(0);

    // 4) Ca bấm lưu sau khi invalidateStoreGeneration() đã tăng thế hệ trước lúc unmount -> bị chặn ngay.
    await act(async () => { root!.unmount(); });
    root = createRoot(container!);
    mockedInvoke.mockClear();
    readHandler = () => makeDetail('n1', 'Gốc A');
    await mountResources();
    await setNote('Ghi sau invalidate');
    invalidateStoreGeneration();
    await act(async () => {
      saveBtn().click();
      await flushMicrotasks(8);
    });
    expect(noteCalls()).toHaveLength(0);
  });

  it('SyncAndBackupPanel.syncResetFromDrive dùng chung beginStoreRestore: hủy, lỗi, lệch outbox, thành công và unmount giữa chừng', async () => {
    const pausedStatus = {
      deviceId: 'dev-drive-1', syncStatus: 'pausedAfterRestore' as const, driveFolderId: 'drv-1',
      driveFolderName: 'AnesthesiaStudyHub_Sync', accountLabel: 'bs@example.org',
      pendingOutboxCount: 1, appliedEventsCount: 4, lastSuccessfulSyncMs: null,
      lastErrorCode: null, oauthConfigured: true, hasSealedToken: true,
    };
    const applyReport = {
      envelopesProcessed: 2, eventsApplied: 14, eventsSkipped: 0, eventsDeferred: 0,
      blobsImported: 1, fsrsCardsReplayed: 3, sessionsImported: 1,
    };
    mockedApi.syncGetStatus.mockResolvedValue(pausedStatus);
    mockedApi.backupListVerified.mockResolvedValue([]);
    mockedApi.libraryListBooks.mockResolvedValue([]);
    mockedApi.spikeGetRuntimeInfo.mockResolvedValue({
      platform: 'android', dataRoot: '', booksDir: '', maxCacheBytes: 1024, maxOpenDocs: 2,
    });

    const onDataChanged = vi.fn();
    await act(async () => {
      root!.render(<SyncAndBackupPanel onDataChanged={onDataChanged} />);
    });
    const resetBtn = () => container!.querySelector<HTMLButtonElement>('[data-testid="sync-reset-from-drive-btn"]')!;

    // Ca 1: Hủy hộp thoại xác nhận -> không tăng thế hệ, không gọi syncResetFromDrive, nháp vẫn gửi bình thường.
    const gen0 = getStoreGeneration();
    await act(async () => { resetBtn().click(); });
    await act(async () => { document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="cancel"]')!.click(); });
    expect(mockedApi.syncResetFromDrive).not.toHaveBeenCalled();
    expect(onDataChanged).not.toHaveBeenCalled();
    expect(getStoreGeneration()).toBe(gen0);
    expect(isStoreRestoring()).toBe(false);
    const fnCancel = vi.fn(async () => {});
    await writeDraft('drive-cancel', '1:opt', fnCancel);
    expect(fnCancel).toHaveBeenCalledTimes(1);

    // Ca 2: Lỗi syncResetFromDrive -> chờ p1 xong mới gọi, tạm giữ fn2, lỗi thì abort và gửi tiếp fn2 không mất nháp.
    const resetErrDef = deferred<Awaited<ReturnType<typeof ashApi.syncResetFromDrive>>>();
    mockedApi.syncResetFromDrive.mockReturnValueOnce(resetErrDef.promise);
    const p1 = deferred<void>();
    const fn1 = vi.fn(() => p1.promise);
    const fn2 = vi.fn(async () => {});
    const w1 = writeDraft('drive-err', '1:opt', fn1);
    const w2 = writeDraft('drive-err', '1:flag', fn2);
    await flushMicrotasks();
    expect(fn1).toHaveBeenCalledTimes(1);

    await act(async () => { resetBtn().click(); });
    await act(async () => {
      document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click();
      await flushMicrotasks(8);
    });
    expect(isStoreRestoring()).toBe(true);
    expect(mockedApi.syncResetFromDrive).not.toHaveBeenCalled();
    expect(container!.querySelector<HTMLDialogElement>('[data-testid="sync-reset-progress-dialog"]')?.open).toBe(true);

    p1.resolve();
    await w1;
    await flushMicrotasks(10);
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(1);
    expect(fn2).not.toHaveBeenCalled();

    await act(async () => {
      resetErrDef.reject(new Error('Google Drive API error: WinHTTP WinHttpSendRequest failed with Win32 error 12007'));
      await flushMicrotasks(10);
    });
    await w2;
    expect(isStoreRestoring()).toBe(false);
    expect(getStoreGeneration()).toBe(gen0);
    expect(fn2).toHaveBeenCalledTimes(1);
    expect(onDataChanged).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="sync-reset-progress-dialog"]')).toBeNull();
    const alertText = container!.querySelector('[role="alert"]')?.textContent ?? '';
    expect(alertText).toContain('Không thể kết nối hoặc đồng bộ với Google Drive lúc này');
    expect(alertText).not.toContain('WinHTTP');
    expect(document.activeElement).toBe(resetBtn());

    // Ca 3: Outbox đổi sau khi drain pOutbox -> từ chối trước syncResetFromDrive, abort nhả cổng và giữ đủ nháp fnOutbox2.
    const pOutbox = deferred<void>();
    const fnOutbox1 = vi.fn(() => pOutbox.promise);
    const fnOutbox2 = vi.fn(async () => {});
    const wOutbox1 = writeDraft('drive-outbox', '1:opt', fnOutbox1);
    const wOutbox2 = writeDraft('drive-outbox', '1:flag', fnOutbox2);
    await flushMicrotasks();

    await act(async () => { resetBtn().click(); });
    mockedApi.syncGetStatus.mockResolvedValueOnce({ ...pausedStatus, pendingOutboxCount: 2 });
    act(() => { document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click(); });
    await flushMicrotasks(8);
    expect(isStoreRestoring()).toBe(true);

    await act(async () => {
      pOutbox.resolve();
      await wOutbox1;
      await flushMicrotasks(10);
    });
    await wOutbox2;
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(1);
    expect(isStoreRestoring()).toBe(false);
    expect(getStoreGeneration()).toBe(gen0);
    expect(fnOutbox2).toHaveBeenCalledTimes(1);
    expect(onDataChanged).not.toHaveBeenCalled();

    // Ca 4: Thành công -> chờ p3, tạm giữ fn4, commit tăng thế hệ, bỏ fn4 hoàn toàn và gọi onDataChanged('driveReset').
    const resetOkDef = deferred<Awaited<ReturnType<typeof ashApi.syncResetFromDrive>>>();
    mockedApi.syncResetFromDrive.mockReturnValueOnce(resetOkDef.promise);
    const p3 = deferred<void>();
    const fn3 = vi.fn(() => p3.promise);
    const fn4 = vi.fn(async () => {});
    const w3 = writeDraft('drive-ok', '2:opt', fn3);
    const w4 = writeDraft('drive-ok', '2:flag', fn4);
    await flushMicrotasks();

    await act(async () => { resetBtn().click(); });
    act(() => { document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click(); });
    await flushMicrotasks(8);
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(1);

    p3.resolve();
    await w3;
    await flushMicrotasks(10);
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(2);
    expect(fn4).not.toHaveBeenCalled();

    await act(async () => {
      resetOkDef.resolve(applyReport);
      await flushMicrotasks(10);
    });
    await w4;
    expect(isStoreRestoring()).toBe(false);
    expect(getStoreGeneration()).toBe(gen0 + 1);
    expect(fn4).not.toHaveBeenCalled();
    expect(onDataChanged).toHaveBeenCalledTimes(1);
    expect(onDataChanged).toHaveBeenCalledWith('driveReset');

    // Ca 5: Unmount giữa chừng khi syncResetFromDrive đang bay -> khi xong vẫn commit, bỏ lệnh cũ và báo onDataChanged('driveReset').
    onDataChanged.mockClear();
    const genBeforeUnmount = getStoreGeneration();
    const resetUnmountDef = deferred<Awaited<ReturnType<typeof ashApi.syncResetFromDrive>>>();
    mockedApi.syncResetFromDrive.mockReturnValueOnce(resetUnmountDef.promise);
    await act(async () => { resetBtn().click(); });
    act(() => { document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click(); });
    await flushMicrotasks(10);
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(3);

    const fnDuringUnmount = vi.fn(async () => {});
    const wDuringUnmount = writeDraft('drive-unmount', '3:opt', fnDuringUnmount);
    await flushMicrotasks();
    expect(fnDuringUnmount).not.toHaveBeenCalled();

    await act(async () => { root!.unmount(); });
    root = createRoot(container!);

    await act(async () => {
      resetUnmountDef.resolve(applyReport);
      await flushMicrotasks(10);
    });
    await wDuringUnmount;
    expect(isStoreRestoring()).toBe(false);
    expect(getStoreGeneration()).toBe(genBeforeUnmount + 1);
    expect(fnDuringUnmount).not.toHaveBeenCalled();
    expect(onDataChanged).toHaveBeenCalledWith('driveReset');

    // Ca 6: Unmount khi đang chờ drain (trước lúc gọi syncResetFromDrive) -> abort nhả cổng, không gọi syncResetFromDrive.
    onDataChanged.mockClear();
    await act(async () => {
      root!.render(<SyncAndBackupPanel onDataChanged={onDataChanged} />);
    });
    const pDrain = deferred<void>();
    const fnDrain1 = vi.fn(() => pDrain.promise);
    const fnDrain2 = vi.fn(async () => {});
    const wDrain1 = writeDraft('drive-drain-unmount', '4:opt', fnDrain1);
    const wDrain2 = writeDraft('drive-drain-unmount', '4:flag', fnDrain2);
    await flushMicrotasks();

    await act(async () => { resetBtn().click(); });
    act(() => { document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click(); });
    await flushMicrotasks(8);
    expect(isStoreRestoring()).toBe(true);
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(3);

    await act(async () => { root!.unmount(); });
    root = null;
    pDrain.resolve();
    await wDrain1;
    await wDrain2;
    await flushMicrotasks(10);
    expect(mockedApi.syncResetFromDrive).toHaveBeenCalledTimes(3);
    expect(isStoreRestoring()).toBe(false);
    expect(fnDrain2).toHaveBeenCalledTimes(1);
    expect(onDataChanged).not.toHaveBeenCalled();
  });
});
