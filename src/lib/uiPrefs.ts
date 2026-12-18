import { invoke, isTauri } from '@tauri-apps/api/core';
import { createContext, useCallback, useEffect, useRef, useState } from 'react';
import type { SurfaceMode } from '../app/AppShell';

interface UiPrefs {
  colorScheme: 'light' | 'dark';
  surfaceMode: SurfaceMode;
  readingSerif: boolean;
  dailyReviewGoal: number | null;
}

type Patch = Partial<UiPrefs>;
type UiPrefsDto = Patch & { version: 1; exists: boolean; corrupt: boolean };
const keys = {
  colorScheme: 'ash-color-scheme',
  surfaceMode: 'ash-surface-mode',
  readingSerif: 'ash-reading-serif',
  dailyReviewGoal: 'ash.dashboard.dailyReviewGoal.v1',
};

export function parseReviewGoal(raw: string | null) {
  const value = raw?.trim() ?? '';
  const n = Number(value);
  return /^[0-9]+$/.test(value) && Number.isSafeInteger(n) && n > 0 ? n : null;
}

function cached(key: keyof UiPrefs) {
  try {
    return localStorage.getItem(keys[key]);
  } catch {
    return null;
  }
}

export function readReviewGoal() {
  return parseReviewGoal(cached('dailyReviewGoal'));
}

export function storeReviewGoal(goal: number | null) {
  if (goal === null) localStorage.removeItem(keys.dailyReviewGoal);
  else localStorage.setItem(keys.dailyReviewGoal, String(goal));
}

function readLocal(): Patch {
  const patch: Patch = {};
  const color = cached('colorScheme');
  const surface = cached('surfaceMode');
  const serif = cached('readingSerif');
  const goal = readReviewGoal();
  if (color === 'dark' || color === 'light') patch.colorScheme = color;
  if (surface === 'hybrid' || surface === 'uniform') patch.surfaceMode = surface;
  if (serif === 'true' || serif === 'false') patch.readingSerif = serif === 'true';
  if (goal !== null) patch.dailyReviewGoal = goal;
  return patch;
}

function mirror(patch: Patch) {
  for (const key of Object.keys(patch) as (keyof UiPrefs)[]) {
    try {
      if (key === 'dailyReviewGoal') storeReviewGoal(patch[key] ?? null);
      else localStorage.setItem(keys[key], String(patch[key]));
    } catch {
      // WebView có thể chặn localStorage. Vẫn giữ trạng thái React và ghi IPC.
    }
  }
}

export const AndroidGoalContext = createContext<{
  goal: number | null;
  save: (patch: Patch) => Promise<void>;
} | null>(null);

const saveError = 'Không lưu được tùy chọn giao diện. Thay đổi có thể mất khi thoát.';

export function useUiPrefs() {
  const [android] = useState(() => /Android/i.test(navigator.userAgent) && isTauri());
  const [local] = useState(readLocal);
  const [prefs, setPrefs] = useState<UiPrefs>(() => {
    const meta = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content');
    return {
      colorScheme: !android && (meta === 'light' || meta === 'dark') ? meta : local.colorScheme ?? 'dark',
      surfaceMode: local.surfaceMode ?? (window.innerWidth < 768 ? 'uniform' : 'hybrid'),
      readingSerif: local.readingSerif ?? false,
      dailyReviewGoal: local.dailyReviewGoal ?? null,
    };
  });
  const [notice, setNotice] = useState<string | null>(null);
  const edits = useRef<Patch>({});
  const queue = useRef<Promise<void> | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!android || queue.current) return;
    // Một lần cho cả StrictMode. Di trú chỉ dùng khóa hợp lệ trước khi áp dụng mặc định.
    queue.current = (async () => {
      let dto: UiPrefsDto;
      try {
        dto = await invoke<UiPrefsDto>('ui_prefs_get');
      } catch {
        setNotice('Không đọc được tùy chọn giao diện. Đang dùng tùy chọn trong WebView.');
        return;
      }
      if (dto.corrupt) {
        setNotice('Tệp tùy chọn giao diện bị hỏng. Đang dùng tùy chọn trên thiết bị.');
        return;
      }
      if (!dto.exists) {
        await invoke('ui_prefs_set', { patch: { ...local, ...edits.current } });
        return;
      }
      // Không khôi phục mục tiêu đã bỏ từ cache WebView chưa kịp cập nhật.
      const loaded: Patch = { dailyReviewGoal: dto.dailyReviewGoal ?? null };
      if (dto.colorScheme !== undefined) loaded.colorScheme = dto.colorScheme;
      if (dto.surfaceMode !== undefined) loaded.surfaceMode = dto.surfaceMode;
      if (dto.readingSerif !== undefined) loaded.readingSerif = dto.readingSerif;
      const patch = { ...loaded, ...edits.current };
      mirror(patch);
      setPrefs(prev => ({ ...prev, ...patch }));
    })().catch(() => setNotice(saveError));
  }, [android, local]);

  // Windows vẫn ghi từng khóa khi mount và khi chính giá trị đó thay đổi.
  useEffect(() => {
    if (!android) mirror({ colorScheme: prefs.colorScheme });
  }, [android, prefs.colorScheme]);
  useEffect(() => {
    if (!android) mirror({ surfaceMode: prefs.surfaceMode });
  }, [android, prefs.surfaceMode]);
  useEffect(() => {
    if (!android) mirror({ readingSerif: prefs.readingSerif });
  }, [android, prefs.readingSerif]);

  const save = useCallback(async (patch: Patch) => {
    setPrefs(prev => ({ ...prev, ...patch }));
    if (!android) return;
    Object.assign(edits.current, patch);
    mirror(patch);
    // Tuần tự hóa cả lần đọc đầu và các lần chạm liên tiếp, kể cả sau một lỗi ghi.
    const previous = queue.current;
    queue.current = (async () => {
      await previous;
      await invoke('ui_prefs_set', { patch });
    })().catch(() => setNotice(saveError));
    await queue.current;
  }, [android]);

  return { ...prefs, save, notice, androidGoal: android ? { goal: prefs.dailyReviewGoal, save } : null };
}
