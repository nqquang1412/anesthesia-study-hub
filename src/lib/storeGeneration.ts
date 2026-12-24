const DEFAULT_DRAIN_TIMEOUT_MS = 1500;

export const STORE_CHANGED_MESSAGE = 'Kho dữ liệu đã thay đổi. Không thể tiếp tục thao tác này.';

export class StoreChangedError extends Error {
  constructor() {
    super(STORE_CHANGED_MESSAGE);
  }

  override toString() {
    return this.message;
  }
}

export type StoreWriteResult<T> =
  | { executed: true; value: T }
  | { executed: false };

export interface StoreRestoreGuard {
  /** Khôi phục thành công: tăng thế hệ kho và mở cổng để các lệnh ghi cũ tự hủy. */
  commit: () => number;
  /** Khôi phục bị hủy hoặc lỗi: giữ nguyên thế hệ kho và mở cổng để các lệnh đang giữ gửi tiếp. */
  abort: () => void;
}

let generation = 0;
let restoring = false;
const inFlight = new Set<Promise<unknown>>();
let gatePromise: Promise<void> | null = null;
let releaseGate: (() => void) | null = null;
let drainWaiters: Array<() => void> = [];
const generationListeners = new Set<(nextGeneration: number) => void>();

function notifyGenerationChanged(nextGeneration: number) {
  for (const listener of [...generationListeners]) {
    try {
      listener(nextGeneration);
    } catch {
      // Không để lỗi từ bộ nghe giao diện làm gián đoạn cam kết đổi thế hệ kho.
    }
  }
}

export function subscribeStoreGeneration(
  listener: (nextGeneration: number) => void,
): () => void {
  generationListeners.add(listener);
  return () => {
    generationListeners.delete(listener);
  };
}

function notifyDrained() {
  if (inFlight.size > 0) return;
  const waiters = drainWaiters;
  drainWaiters = [];
  for (const resolve of waiters) resolve();
}

function waitForInFlightDrain(timeoutMs: number): Promise<void> {
  if (inFlight.size === 0 || timeoutMs <= 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer !== null) clearTimeout(timer);
      const idx = drainWaiters.indexOf(finish);
      if (idx >= 0) drainWaiters.splice(idx, 1);
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    drainWaiters.push(finish);
  });
}

function executeTrackedWrite<T>(write: () => Promise<T>): Promise<StoreWriteResult<T>> {
  let op: Promise<T>;
  try {
    op = Promise.resolve(write());
  } catch (err) {
    return Promise.reject(err);
  }
  const tracked = op.then((value): StoreWriteResult<T> => ({ executed: true, value }));
  inFlight.add(tracked);
  const cleanup = () => {
    inFlight.delete(tracked);
    if (inFlight.size === 0) notifyDrained();
  };
  tracked.then(cleanup, cleanup);
  return tracked;
}

async function runHeldStoreWrite<T>(
  capturedGeneration: number,
  write: () => Promise<T>,
  isStillValid?: () => boolean,
): Promise<StoreWriteResult<T>> {
  while (restoring) {
    if (capturedGeneration !== generation) return { executed: false };
    await gatePromise;
  }
  if (capturedGeneration !== generation || (isStillValid && !isStillValid())) {
    return { executed: false };
  }
  return executeTrackedWrite(write);
}

export function getStoreGeneration(): number {
  return generation;
}

export function isStoreGenerationCurrent(capturedGeneration: number): boolean {
  return capturedGeneration === generation;
}

export function isStoreRestoring(): boolean {
  return restoring;
}

export function getInFlightStoreWriteCount(): number {
  return inFlight.size;
}

/** Đánh dấu kho đã thay thế (dùng khi đường gọi không đi qua beginStoreRestore). */
export function invalidateStoreGeneration(): number {
  generation += 1;
  notifyGenerationChanged(generation);
  return generation;
}

/**
 * Chạy một lệnh ghi vào kho gắn với thế hệ tại thời điểm tạo thao tác.
 * - Nếu đang khôi phục: tạm giữ đến khi khôi phục kết thúc.
 * - Nếu thế hệ đã đổi (khôi phục thành công) hoặc ngữ cảnh không còn hợp lệ: bỏ qua không gọi IPC.
 * - Nếu khôi phục bị hủy/lỗi: giữ nguyên thế hệ và gửi tiếp để không mất nháp.
 */
export function runStoreWrite<T>(
  capturedGeneration: number,
  write: () => Promise<T>,
  isStillValid?: () => boolean,
): Promise<StoreWriteResult<T>> {
  if (!restoring) {
    if (capturedGeneration !== generation || (isStillValid && !isStillValid())) {
      return Promise.resolve({ executed: false });
    }
    return executeTrackedWrite(write);
  }
  return runHeldStoreWrite(capturedGeneration, write, isStillValid);
}

/** Chốt một thế hệ cho cả thao tác. Mỗi IPC được kiểm tra riêng, kể cả sau khi chọn tệp. */
export function createStoreWriter(gen = getStoreGeneration()) {
  return async function writeStore<T>(send: () => Promise<T>): Promise<T> {
    const result = await runStoreWrite(gen, send);
    // Kho cũng có thể đổi trong khi IPC đang chạy nếu quá thời hạn chờ khôi phục.
    if (!result.executed || !isStoreGenerationCurrent(gen)) throw new StoreChangedError();
    return result.value;
  };
}

/**
 * Mở cửa sổ khôi phục kho:
 * 1) Tạm giữ ngay mọi lệnh ghi mới phát sinh.
 * 2) Chờ các lệnh ghi đã gửi vào Rust hoàn tất (giới hạn `drainTimeoutMs`).
 * 3) Trả về `commit()` (khôi phục xong -> tăng thế hệ, hủy lệnh giữ) và `abort()` (hủy/lỗi -> gửi tiếp).
 */
export async function beginStoreRestore(
  drainTimeoutMs = DEFAULT_DRAIN_TIMEOUT_MS,
): Promise<StoreRestoreGuard> {
  while (restoring) {
    await gatePromise;
  }
  restoring = true;
  gatePromise = new Promise<void>((resolve) => {
    releaseGate = resolve;
  });

  await waitForInFlightDrain(drainTimeoutMs);

  let settled = false;
  const unlock = () => {
    restoring = false;
    const release = releaseGate;
    gatePromise = null;
    releaseGate = null;
    release?.();
  };

  return {
    commit() {
      if (settled) return generation;
      settled = true;
      generation += 1;
      unlock();
      notifyGenerationChanged(generation);
      return generation;
    },
    abort() {
      if (settled) return;
      settled = true;
      unlock();
    },
  };
}

export function __resetStoreGenerationForTest() {
  generation = 0;
  restoring = false;
  inFlight.clear();
  const release = releaseGate;
  gatePromise = null;
  releaseGate = null;
  release?.();
  notifyDrained();
}
