import { useCallback, useEffect, useRef, useState } from 'react';
import type { StudySessionStatus } from '../../lib/tauriApi';

export const MAX_ACTIVE_FOCUS_MS = 300_000;

export function clampActiveFocusMs(rawMs: number): number {
  if (!Number.isFinite(rawMs)) {
    return 0;
  }
  return Math.min(MAX_ACTIVE_FOCUS_MS, Math.max(0, Math.trunc(rawMs)));
}

export class FocusStopwatch {
  private accumulatedMs: number;
  private runningSinceMs: number | null = null;

  constructor(initialMs = 0) {
    this.accumulatedMs = clampActiveFocusMs(initialMs);
  }

  start(nowMs: number): void {
    if (this.runningSinceMs === null) {
      this.runningSinceMs = nowMs;
    }
  }

  pause(nowMs: number): void {
    if (this.runningSinceMs !== null) {
      const delta = Math.max(0, nowMs - this.runningSinceMs);
      this.accumulatedMs = clampActiveFocusMs(this.accumulatedMs + delta);
      this.runningSinceMs = null;
    }
  }

  elapsedMs(nowMs: number): number {
    const runningDelta =
      this.runningSinceMs !== null ? Math.max(0, nowMs - this.runningSinceMs) : 0;
    return clampActiveFocusMs(this.accumulatedMs + runningDelta);
  }

  reset(initialMs = 0): void {
    this.accumulatedMs = clampActiveFocusMs(initialMs);
    this.runningSinceMs = null;
  }

  isRunning(): boolean {
    return this.runningSinceMs !== null;
  }
}

export interface UseFocusStopwatchOptions {
  isActive?: boolean;
  status?: StudySessionStatus;
  resetKey?: string | number | null;
  initialMs?: number;
  tickIntervalMs?: number;
  now?: () => number;
}

export interface UseFocusStopwatchResult {
  activeFocusMs: number;
  isRunning: boolean;
  getActiveFocusMs: () => number;
  pause: () => void;
  resume: () => void;
  reset: (nextInitialMs?: number) => void;
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && Boolean(document.hidden);
}

export function useFocusStopwatch(
  options: UseFocusStopwatchOptions = {},
): UseFocusStopwatchResult {
  const {
    isActive = true,
    status,
    resetKey,
    initialMs = 0,
    tickIntervalMs = 1000,
    now = () => Date.now(),
  } = options;

  const effectiveActive = isActive && (status === undefined || status === 'inProgress');

  const nowRef = useRef(now);
  nowRef.current = now;

  const stopwatchRef = useRef<FocusStopwatch>(new FocusStopwatch(initialMs));
  const manualPausedRef = useRef(false);
  const lastResetKeyRef = useRef<string | number | null | undefined>(resetKey);

  const [activeFocusMs, setActiveFocusMs] = useState(() => clampActiveFocusMs(initialMs));
  const [isRunning, setIsRunning] = useState(false);

  const syncFromClock = useCallback(() => {
    const elapsed = stopwatchRef.current.elapsedMs(nowRef.current());
    setActiveFocusMs(elapsed);
    setIsRunning(stopwatchRef.current.isRunning());
    return elapsed;
  }, []);

  const syncRunningState = useCallback(
    (shouldRun: boolean) => {
      const currentMs = nowRef.current();
      if (shouldRun && !isDocumentHidden() && !manualPausedRef.current) {
        stopwatchRef.current.start(currentMs);
      } else {
        stopwatchRef.current.pause(currentMs);
      }
      syncFromClock();
    },
    [syncFromClock],
  );

  useEffect(() => {
    if (lastResetKeyRef.current !== resetKey) {
      lastResetKeyRef.current = resetKey;
      manualPausedRef.current = false;
      stopwatchRef.current.reset(initialMs);
    }
    syncRunningState(effectiveActive);
  }, [effectiveActive, initialMs, resetKey, syncRunningState]);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return undefined;
    }
    const handleVisibilityChange = () => {
      syncRunningState(effectiveActive);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [effectiveActive, syncRunningState]);

  useEffect(() => {
    if (!isRunning || tickIntervalMs <= 0) {
      return undefined;
    }
    const timer = window.setInterval(() => {
      setActiveFocusMs(stopwatchRef.current.elapsedMs(nowRef.current()));
    }, tickIntervalMs);
    return () => {
      window.clearInterval(timer);
    };
  }, [isRunning, tickIntervalMs]);

  const getActiveFocusMs = useCallback(
    () => stopwatchRef.current.elapsedMs(nowRef.current()),
    [],
  );

  const pause = useCallback(() => {
    manualPausedRef.current = true;
    stopwatchRef.current.pause(nowRef.current());
    syncFromClock();
  }, [syncFromClock]);

  const resume = useCallback(() => {
    manualPausedRef.current = false;
    syncRunningState(effectiveActive);
  }, [effectiveActive, syncRunningState]);

  const reset = useCallback(
    (nextInitialMs = 0) => {
      manualPausedRef.current = false;
      stopwatchRef.current.reset(nextInitialMs);
      syncRunningState(effectiveActive);
    },
    [effectiveActive, syncRunningState],
  );

  return {
    activeFocusMs,
    isRunning,
    getActiveFocusMs,
    pause,
    resume,
    reset,
  };
}
