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

export interface BusyActionOptions {
  delayMs?: number;
  minHoldMs?: number;
  /** Xóa ngay trạng thái chờ hiển thị (ví dụ khi lỗi nằm ở state ngoài hook). */
  resetImmediate?: boolean;
  /** Gọi khi thế hệ kho thay đổi (nếu không bị bỏ qua bởi ignoreStoreGenerationChange). */
  onStoreGenerationChange?: () => void;
  /** Trả về true để không nhả khóa khi chính thao tác này đang commit thế hệ kho mới. */
  ignoreStoreGenerationChange?: () => boolean;
}

export interface BusyActionState<K extends string = string> {
  /** Khóa chống bấm lặp theo Promise IPC thật (tách khỏi 500 ms giữ hiển thị). */
  pending: boolean;
  /** Đọc đồng bộ khóa Ref hiện tại (tránh tạo ref khóa thứ hai). */
  isBusy: () => boolean;
  /** Khóa tác vụ đang chạy (null khi không chạy). */
  activeKey: K | null;
  /** Khóa gần nhất vừa chạy (dùng cho nhãn/nhánh hiển thị trong cửa sổ giữ 500 ms). */
  lastKey: K | null;
  /** Khóa đang hiển thị trạng thái bận (giữ nguyên đủ >= 500 ms sau khi xuất hiện). */
  displayKey: K | null;
  /** Cờ hiển thị trạng thái bận (trì hoãn 300 ms, giữ tối thiểu 500 ms). */
  showBusy: boolean;
  run: {
    <T>(action: () => Promise<T>): Promise<T | undefined>;
    <T>(key: K, action: () => Promise<T>): Promise<T | undefined>;
  };
  /** Xóa ngay trạng thái bận hiển thị (ví dụ khi action tự bắt lỗi mà không ném ra ngoài). */
  resetVisual: () => void;
  /** Kiểm tra khóa (hoặc thao tác mặc định) có đang hiển thị trạng thái bận. */
  isBusyKey: (key?: K) => boolean;
  buttonProps: {
    (extraDisabled?: boolean): BusyButtonAttributes & { disabled: boolean };
    (key: K, extraDisabled?: boolean): BusyButtonAttributes & { disabled: boolean };
  };
}

const DEFAULT_BUSY_KEY = '__default__';

/**
 * Cơ chế duy nhất điều phối thao tác IPC gắn trên `.ash-btn` và hộp thoại:
 * - Chặn bấm lặp đồng bộ ngay từ 0 ms bằng khóa Ref thật (`inFlightRef`).
 * - Chỉ bật `data-state="busy"` và `aria-busy="true"` khi quá 300 ms và giữ >= 500 ms trên đúng nút kích hoạt.
 * - Luôn nhả khóa trong `finally`, khi lỗi hoặc khi thế hệ kho thay đổi.
 */
export function useBusyAction<K extends string = string>(
  options: BusyActionOptions = {},
): BusyActionState<K> {
  const {
    delayMs,
    minHoldMs,
    resetImmediate = false,
    onStoreGenerationChange,
    ignoreStoreGenerationChange,
  } = options;
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [activeKey, setActiveKey] = useState<K | null>(null);
  const [lastKey, setLastKey] = useState<K | null>(null);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const runIdRef = useRef(0);
  const onStoreGenChangeRef = useRef(onStoreGenerationChange);
  onStoreGenChangeRef.current = onStoreGenerationChange;
  const ignoreStoreGenChangeRef = useRef(ignoreStoreGenerationChange);
  ignoreStoreGenChangeRef.current = ignoreStoreGenerationChange;

  useEffect(() => {
    mountedRef.current = true;
    const unsubscribe = subscribeStoreGeneration(() => {
      if (ignoreStoreGenChangeRef.current?.()) {
        return;
      }
      runIdRef.current += 1;
      inFlightRef.current = false;
      if (mountedRef.current) {
        setPending(false);
        setActiveKey(null);
        setLastKey(null);
        setFailed(true);
      }
      onStoreGenChangeRef.current?.();
    });
    return () => {
      mountedRef.current = false;
      unsubscribe();
    };
  }, []);

  const showBusy = useDelayedBusy(pending, {
    delayMs,
    minHoldMs,
    resetImmediate: failed || resetImmediate,
  });

  const displayKey = showBusy ? (activeKey ?? lastKey) : null;

  const isBusy = useCallback(() => inFlightRef.current, []);

  const resetVisual = useCallback(() => {
    if (mountedRef.current) {
      setFailed(true);
    }
  }, []);

  const runImpl = useCallback(
    async <T,>(
      keyOrAction: K | (() => Promise<T>),
      maybeAction?: () => Promise<T>,
    ): Promise<T | undefined> => {
      if (inFlightRef.current) {
        return undefined;
      }
      const key = (typeof keyOrAction === 'function' ? DEFAULT_BUSY_KEY : keyOrAction) as K;
      const action = (typeof keyOrAction === 'function' ? keyOrAction : maybeAction)!;
      const runId = ++runIdRef.current;
      inFlightRef.current = true;
      setFailed(false);
      setActiveKey(key);
      setLastKey(key);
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
            setActiveKey(null);
          }
        }
      }
    },
    [],
  );

  const isBusyKey = useCallback(
    (key?: K) => (key === undefined ? showBusy : displayKey === key),
    [displayKey, showBusy],
  );

  const buttonPropsImpl = useCallback(
    (keyOrDisabled?: K | boolean, maybeExtraDisabled?: boolean) => {
      if (typeof keyOrDisabled === 'string') {
        return {
          disabled: Boolean(maybeExtraDisabled) || pending,
          ...busyButtonProps(displayKey === keyOrDisabled),
        };
      }
      return {
        disabled: Boolean(keyOrDisabled) || pending,
        ...busyButtonProps(showBusy),
      };
    },
    [displayKey, pending, showBusy],
  );

  return {
    pending,
    isBusy,
    activeKey,
    lastKey,
    displayKey,
    showBusy,
    run: runImpl as BusyActionState<K>['run'],
    resetVisual,
    isBusyKey,
    buttonProps: buttonPropsImpl as BusyActionState<K>['buttonProps'],
  };
}
