import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { createContext, useCallback, useEffect, useRef, useState } from 'react';
import type { SurfaceMode } from '../app/AppShell';

interface UiPrefs {
  colorScheme: 'light' | 'dark';
  surfaceMode: SurfaceMode;
  readingSerif: boolean;
  dailyReviewGoal: number | null;
}

type Patch = Partial<UiPrefs>;
type UiPrefsDto = Patch & {
  version: 1; exists: boolean; corrupt: boolean; sequence?: number; revision?: number;
};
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

// Cùng mốc thời gian giữa các WebView. Tăng cả khi nhiều thao tác trùng một nhịp đồng hồ.
let lastSequence = 0;
function nextSequence() {
  lastSequence = Math.max(lastSequence + 1, Math.floor((performance.timeOrigin + performance.now()) * 1000));
  return lastSequence;
}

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
  const mounted = useRef(false);
  const issued = useRef(0);
  const applied = useRef(0);
  const needsInitial = useRef(true);
  const sequenced = useRef(true);
  const retry = useRef<Patch>({});

  const applyFile = useCallback((dto: UiPrefsDto, request: number) => {
    // Rust đánh số theo thứ tự chụp dưới mutex. Bridge cũ chỉ có thứ tự gửi IPC.
    const revision = dto.revision ?? request;
    if (!mounted.current || revision <= applied.current) return;
    applied.current = revision;
    lastSequence = Math.max(lastSequence, dto.sequence ?? 0);
    needsInitial.current = false;
    if (dto.corrupt) {
      setNotice('Tệp tùy chọn giao diện bị hỏng. Đang dùng tùy chọn trên thiết bị.');
      return;
    }
    // Đồng bộ cả SET và thay đổi từ WebView khác, giữ các trường vừa chỉnh ở phiên này.
    const loaded: Patch = { dailyReviewGoal: dto.dailyReviewGoal ?? null };
    if (dto.colorScheme !== undefined) loaded.colorScheme = dto.colorScheme;
    if (dto.surfaceMode !== undefined) loaded.surfaceMode = dto.surfaceMode;
    if (dto.readingSerif !== undefined) loaded.readingSerif = dto.readingSerif;
    for (const key of Object.keys(edits.current) as (keyof UiPrefs)[]) delete loaded[key];
    mirror(loaded);
    setPrefs(prev => ({ ...prev, ...loaded }));
  }, []);

  const write = useCallback(async (patch?: Patch) => {
    // Cache chỉ khởi tạo tệp. Chỉ thử lại thao tác người dùng đã thất bại khi di trú.
    const changes = patch ? { ...retry.current, ...patch } : {};
    if (patch) retry.current = {};
    const initializing = needsInitial.current;
    const request = ++issued.current;
    try {
      const saved = await invoke<UiPrefsDto>('ui_prefs_set', {
        patch: changes,
        ...(sequenced.current && { sequence: nextSequence() }),
        ...(initializing && { initial: local }),
      });
      if (!mounted.current) return;
      applyFile(saved, request);
      if (changes.dailyReviewGoal === null && edits.current.dailyReviewGoal === null
          && saved.dailyReviewGoal == null) {
        mirror({ dailyReviewGoal: null });
      }
    } catch {
      if (!mounted.current) return;
      if (initializing) {
        for (const key of Object.keys(changes) as (keyof UiPrefs)[]) {
          if (edits.current[key] === changes[key]) Object.assign(retry.current, { [key]: changes[key] });
        }
      }
      setNotice(saveError);
    }
  }, [applyFile, local]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!android) return;
    mounted.current = true;
    let disposed = false;
    let stop: UnlistenFn | undefined;
    void (async () => {
      // Đăng ký trước GET để không bỏ lỡ SET từ phiên đã đóng trong lúc di trú.
      try {
        stop = await listen<UiPrefsDto>('ui-prefs-changed', ({ payload }) => {
          if (!disposed) applyFile(payload, 0);
        });
      } catch {
        // Vẫn nhận được snapshot qua GET và SET khi bridge cũ không hỗ trợ sự kiện.
      }
      if (disposed) {
        stop?.();
        return;
      }
      const request = ++issued.current;
      let dto: UiPrefsDto;
      try {
        dto = await invoke<UiPrefsDto>('ui_prefs_get');
        if (disposed) return;
        // Bản bridge cũ chỉ nhận patch.
        sequenced.current = dto.sequence !== undefined;
        lastSequence = Math.max(lastSequence, dto.sequence ?? 0);
      } catch {
        if (!disposed && needsInitial.current) {
          setNotice('Không đọc được tùy chọn giao diện. Đang dùng tùy chọn trong WebView.');
        }
        return;
      }
      if (dto.exists) applyFile(dto, request);
      else if (needsInitial.current) await write();
    })().catch(() => setNotice(saveError));
    return () => {
      disposed = true;
      mounted.current = false;
      stop?.();
    };
  }, [android, applyFile, write]);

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
    const cache = { ...patch };
    if (cache.dailyReviewGoal === null) delete cache.dailyReviewGoal;
    mirror(cache);
    await write(patch);
  }, [android, write]);

  return { ...prefs, save, notice, androidGoal: android ? { goal: prefs.dailyReviewGoal, save } : null };
}
