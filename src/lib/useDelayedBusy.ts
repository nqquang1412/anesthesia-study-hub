import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribeStoreGeneration } from './storeGeneration';

export const BUSY_DELAY_MS = 300;
export const BUSY_MIN_HOLD_MS = 500;

export interface DelayedBusyOptions {
  delayMs?: number;
  minHoldMs?: number;
  /** Xóa ngay trạng thái chờ hiển thị (ví dụ khi vừa xuất hiện thông báo lỗi). */
  resetImmediate?: boolean;
}

export interface BusyButtonAttributes {
  'data-state'?: 'busy';
  'aria-busy'?: 'true';
}

export function busyButtonProps(showBusy: boolean): BusyButtonAttributes {
  return showBusy ? { 'data-state': 'busy', 'aria-busy': 'true' } : {};
}

/**
 * Chuẩn hiển thị trạng thái chờ theo RM-35:
 * - Tác vụ < 300 ms: không bật trạng thái chờ để tránh nháy màn hình.
 * - Tác vụ >= 300 ms: bật hiển thị và giữ tối thiểu 500 ms sau khi xuất hiện.
 * - Nhả ngay khi có lỗi (resetImmediate), khi thế hệ kho thay đổi hoặc khi unmount.
 */
export function useDelayedBusy(busy: boolean, options: DelayedBusyOptions = {}): boolean {
  const {
    delayMs = BUSY_DELAY_MS,
    minHoldMs = BUSY_MIN_HOLD_MS,
    resetImmediate = false,
  } = options;
  const [visible, setVisible] = useState(false);
  const visibleRef = useRef(false);
  const shownAtRef = useRef<number | null>(null);
  const delayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (delayTimerRef.current !== null) {
      clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  const hideNow = useCallback(() => {
    clearTimers();
    shownAtRef.current = null;
    if (visibleRef.current) {
      visibleRef.current = false;
      setVisible(false);
    }
  }, [clearTimers]);

  useEffect(() => {
    const unsubscribe = subscribeStoreGeneration(() => {
      hideNow();
    });
    return () => {
      unsubscribe();
      clearTimers();
    };
  }, [clearTimers, hideNow]);

  useEffect(() => {
    if (resetImmediate) {
      hideNow();
      return;
    }

    if (busy) {
      if (holdTimerRef.current !== null) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      if (visibleRef.current) {
        if (shownAtRef.current === null) {
          shownAtRef.current = Date.now();
        }
        return;
      }
      if (delayMs <= 0) {
        shownAtRef.current = Date.now();
        visibleRef.current = true;
        setVisible(true);
        return;
      }
      if (delayTimerRef.current === null) {
        delayTimerRef.current = setTimeout(() => {
          delayTimerRef.current = null;
          shownAtRef.current = Date.now();
          visibleRef.current = true;
          setVisible(true);
        }, delayMs);
      }
      return;
    }

    if (delayTimerRef.current !== null) {
      clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }

    if (!visibleRef.current) {
      return;
    }

    const elapsed = shownAtRef.current === null ? minHoldMs : Date.now() - shownAtRef.current;
    const remaining = Math.max(0, minHoldMs - elapsed);
    if (remaining <= 0) {
      shownAtRef.current = null;
      visibleRef.current = false;
      setVisible(false);
      return;
    }
    if (holdTimerRef.current === null) {
      holdTimerRef.current = setTimeout(() => {
        holdTimerRef.current = null;
        shownAtRef.current = null;
        visibleRef.current = false;
        setVisible(false);
      }, remaining);
    }
  }, [busy, delayMs, minHoldMs, resetImmediate, hideNow]);

  return visible;
}

export interface BusyActionState {
  /** Khóa chống bấm lặp theo Promise IPC thật (tách khỏi 500 ms giữ hiển thị). */
  pending: boolean;
  /** Cờ hiển thị trạng thái bận (trì hoãn 300 ms, giữ tối thiểu 500 ms). */
  showBusy: boolean;
  run: <T>(action: () => Promise<T>) => Promise<T | undefined>;
  buttonProps: (extraDisabled?: boolean) => BusyButtonAttributes & { disabled: boolean };
}

/**
 * Điều phối một thao tác IPC gắn trên `.ash-btn`:
 * - Chặn bấm lặp ngay từ 0 ms bằng khóa Promise thật (`pending`).
 * - Chỉ bật `data-state="busy"` và `aria-busy="true"` khi quá 300 ms và giữ >= 500 ms.
 * - Luôn nhả khóa khi lỗi, khi unmount hoặc khi thế hệ kho thay đổi.
 */
export function useBusyAction(
  options: Omit<DelayedBusyOptions, 'resetImmediate'> = {},
): BusyActionState {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const runIdRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = subscribeStoreGeneration(() => {
      runIdRef.current += 1;
      inFlightRef.current = false;
      if (mountedRef.current) {
        setPending(false);
        setFailed(true);
      }
    });
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      inFlightRef.current = false;
      unsubscribe();
    };
  }, []);

  const showBusy = useDelayedBusy(pending, {
    delayMs: options.delayMs,
    minHoldMs: options.minHoldMs,
    resetImmediate: failed,
  });

  const run = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    if (inFlightRef.current) {
      return undefined;
    }
    const runId = ++runIdRef.current;
    inFlightRef.current = true;
    setFailed(false);
    setPending(true);
    try {
      return await action();
    } catch (err) {
      if (mountedRef.current && runIdRef.current === runId) {
        setFailed(true);
      }
      throw err;
    } finally {
      if (runIdRef.current === runId) {
        inFlightRef.current = false;
        if (mountedRef.current) {
          setPending(false);
        }
      }
    }
  }, []);

  const buttonProps = useCallback(
    (extraDisabled = false) => ({
      disabled: extraDisabled || pending,
      ...busyButtonProps(showBusy),
    }),
    [pending, showBusy],
  );

  return { pending, showBusy, run, buttonProps };
}
