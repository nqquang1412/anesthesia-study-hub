import { useCallback, useLayoutEffect, useRef } from 'react';
import { subscribeStoreGeneration } from '../lib/storeGeneration';
import { androidHost } from './layout';

export const SCREEN_PAUSE_MS = 100;

/**
 * WebView Android bỏ sự kiện focus khi màn đổi quá sát lúc bấm, làm TalkBack mất vị trí (#293).
 * Chờ cho đủ SCREEN_PAUSE_MS tính từ lúc bấm, gồm cả thời gian IPC. Windows không chờ.
 * Ẩn app hoặc đổi kho thì thôi chờ ngay và trả false: việc chưa ghi thì bỏ, việc đã ghi thì áp luôn,
 * để không có màn nào đổi muộn sau khi người dùng đã rời.
 */
export function screenPause(pressedAt: number): Promise<boolean> {
  if (!androidHost()) return Promise.resolve(true);
  const left = SCREEN_PAUSE_MS - (performance.now() - pressedAt);
  if (left <= 0 || document.hidden) return Promise.resolve(!document.hidden);
  return new Promise((resolve) => {
    const finish = (shown: boolean) => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', stop);
      unsubscribe();
      resolve(shown);
    };
    const stop = () => finish(false);
    const timer = setTimeout(() => finish(true), Math.ceil(left));
    document.addEventListener('visibilitychange', stop);
    const unsubscribe = subscribeStoreGeneration(stop);
  });
}

/** Đổi màn không cần IPC. Bỏ lần bấm lặp; rời `place` hoặc gỡ màn trong lúc chờ thì không đổi nữa. */
export function useScreenChange(place: string) {
  const current = useRef<string | null>(null);
  const waiting = useRef(false);
  useLayoutEffect(() => {
    current.current = place;
    return () => { current.current = null; };
  }, [place]);
  return useCallback((change: () => void) => {
    if (!androidHost()) {
      change();
      return;
    }
    if (waiting.current) return;
    waiting.current = true;
    const from = current.current;
    void screenPause(performance.now()).then((shown) => {
      waiting.current = false;
      if (shown && from !== null && current.current === from) change();
    });
  }, []);
}
