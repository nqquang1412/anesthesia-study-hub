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
type UiPrefsDto = Patch & { version: 1; exists: boolean; corrupt: boolean; sequence?: number };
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
  const lifecycle = useRef<'idle' | 'mounted' | 'unmounted'>('idle');
  const needsInitial = useRef(true);
  const sequenced = useRef(true);
  const retry = useRef<Patch>({});

  const applyFile = useCallback((dto: UiPrefsDto) => {
    if (lifecycle.current !== 'mounted') return;
    needsInitial.current = false;
    if (dto.corrupt) {
      setNotice('Tệp tùy chọn giao diện bị hỏng. Đang dùng tùy chọn trên thiết bị.');
      return;
    }
    // GET hoặc di trú có thể về sau thao tác mới, kể cả khi đang chờ bỏ mục tiêu.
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
    try {
      const saved = await invoke<UiPrefsDto>('ui_prefs_set', {
        patch: changes,
        ...(sequenced.current && { sequence: nextSequence() }),
        ...(initializing && { initial: local }),
      });
      if (lifecycle.current !== 'mounted') return;
      if (needsInitial.current) applyFile(saved);
      if (changes.dailyReviewGoal === null && edits.current.dailyReviewGoal === null
          && saved.dailyReviewGoal == null) {
        mirror({ dailyReviewGoal: null });
      }
    } catch {
      if (lifecycle.current !== 'mounted') return;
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
    // StrictMode dùng lại cùng GET. Bỏ qua phản hồi của phiên đã unmount.
    const first = lifecycle.current === 'idle';
    lifecycle.current = 'mounted';
    const cleanup = () => { lifecycle.current = 'unmounted'; };
    if (!first) return cleanup;
    void (async () => {
      let dto: UiPrefsDto;
      try {
        dto = await invoke<UiPrefsDto>('ui_prefs_get');
        if (lifecycle.current !== 'mounted') return;
        // Bản bridge cũ chỉ nhận patch.
        sequenced.current = dto.sequence !== undefined;
        lastSequence = Math.max(lastSequence, dto.sequence ?? 0);
      } catch {
        setNotice('Không đọc được tùy chọn giao diện. Đang dùng tùy chọn trong WebView.');
        return;
      }
      if (!needsInitial.current) return;
      if (dto.exists) applyFile(dto);
      else await write();
    })().catch(() => setNotice(saveError));
    return cleanup;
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
