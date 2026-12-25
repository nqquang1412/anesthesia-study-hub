import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { setSingleKeyShortcuts } from './keyboard';
import type { SurfaceMode } from '../app/AppShell';
import { viewportWidth } from '../app/layout';
import { isPdfReadingTone, PDF_READING_TONE_KEY, type PdfReadingTone } from '../features/library/pdfReadingTone';
import type { OsceViewMode } from '../features/resources/Editor';
import { loadCustomStudyPresets, type StudyPreset } from '../features/workbench/studyPresets';

export const UI_FONT_SCALE_MIN = 100;
export const UI_FONT_SCALE_MAX = 200;
export const UI_FONT_SCALE_DEFAULT = 100;
export const UI_FONT_SCALE_PRESETS = [100, 125, 150, 175, 200] as const;

export function normalizeUiFontScale(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || !Number.isInteger(raw)) {
    return UI_FONT_SCALE_DEFAULT;
  }
  return Math.min(UI_FONT_SCALE_MAX, Math.max(UI_FONT_SCALE_MIN, raw));
}

export function stepUiFontScale(current: number, direction: -1 | 1): number {
  const safe = normalizeUiFontScale(current);
  if (direction > 0) {
    return UI_FONT_SCALE_PRESETS.find(step => step > safe) ?? UI_FONT_SCALE_MAX;
  }
  for (let i = UI_FONT_SCALE_PRESETS.length - 1; i >= 0; i -= 1) {
    if (UI_FONT_SCALE_PRESETS[i] < safe) return UI_FONT_SCALE_PRESETS[i];
  }
  return UI_FONT_SCALE_MIN;
}

interface UiPrefs {
  colorScheme: 'light' | 'dark';
  surfaceMode: SurfaceMode;
  readingSerif: boolean;
  singleKeyShortcuts?: boolean;
  uiFontScale?: number;
  dailyReviewGoal: number | null;
  pdfReadingTone?: PdfReadingTone;
  osceViewMode?: OsceViewMode;
  customStudyPresets?: StudyPreset[];
}

type Patch = Partial<UiPrefs>;
type UiPrefsDto = Patch & {
  version: 1; exists: boolean; corrupt: boolean; sequence?: number; revision?: number;
  webview2LegacyMigration?: 'done' | 'empty' | 'failed';
  migrationFailed?: boolean;
};
const keys = {
  colorScheme: 'ash-color-scheme',
  surfaceMode: 'ash-surface-mode',
  readingSerif: 'ash-reading-serif',
  singleKeyShortcuts: 'ash-single-key-shortcuts',
  dailyReviewGoal: 'ash.dashboard.dailyReviewGoal.v1',
};

export function parseReviewGoal(raw: string | null) {
  const value = raw?.trim() ?? '';
  const n = Number(value);
  return /^[0-9]+$/.test(value) && Number.isSafeInteger(n) && n > 0 ? n : null;
}

function cached(key: keyof typeof keys) {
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

function readLocal(get = cached): Patch {
  const patch: Patch = {};
  const color = get('colorScheme');
  const surface = get('surfaceMode');
  const serif = get('readingSerif');
  const shortcuts = get('singleKeyShortcuts');
  const goal = parseReviewGoal(get('dailyReviewGoal'));
  if (color === 'dark' || color === 'light') patch.colorScheme = color;
  if (surface === 'hybrid' || surface === 'uniform') patch.surfaceMode = surface;
  if (serif === 'true' || serif === 'false') patch.readingSerif = serif === 'true';
  if (shortcuts === 'true' || shortcuts === 'false') patch.singleKeyShortcuts = shortcuts === 'true';
  if (goal !== null) patch.dailyReviewGoal = goal;
  return patch;
}

// Chỉ gọi từ cửa sổ ẩn dùng hồ sơ mặc định cũ của Windows.
function readWindowsMigration(): Patch {
  // Tùy chọn phím tắt ra đời sau khi chuyển hồ sơ, không đọc thêm khóa từ hồ sơ cũ.
  const patch = readLocal(key => key === 'singleKeyShortcuts' ? null : localStorage.getItem(keys[key]));
  const tone = localStorage.getItem(PDF_READING_TONE_KEY);
  const mode = localStorage.getItem('ash-osce-view-mode');
  const presets = loadCustomStudyPresets(true);
  if (isPdfReadingTone(tone)) patch.pdfReadingTone = tone;
  if (mode === 'flow' || mode === 'rubric') patch.osceViewMode = mode;
  if (presets.length) patch.customStudyPresets = presets;
  return patch;
}

export async function exportLegacyPrefs() {
  let patch: Patch & Pick<UiPrefsDto, 'webview2LegacyMigration'>;
  try {
    const prefs = readWindowsMigration();
    patch = { ...prefs, webview2LegacyMigration: Object.keys(prefs).length ? 'done' : 'empty' };
  } catch {
    patch = { webview2LegacyMigration: 'failed' };
  }
  try {
    // Một SET duy nhất, đồng thời báo Rust kết thúc chờ. Không GET hồ sơ portable.
    await invoke('ui_prefs_set', { patch, sequence: nextSequence() });
  } catch {
    // Rust tự ghi failed khi hết hạn nếu IPC không đến được.
  }
}

function mirror(patch: Patch) {
  let saved = true;
  for (const key of Object.keys(keys) as (keyof typeof keys)[]) {
    if (patch[key] === undefined) continue;
    try {
      if (key === 'dailyReviewGoal') storeReviewGoal(patch[key] ?? null);
      else localStorage.setItem(keys[key], String(patch[key]));
    } catch {
      // WebView có thể chặn localStorage. Vẫn giữ trạng thái React và ghi IPC.
      saved = false;
    }
  }
  return saved;
}

export const UiPrefsContext = createContext<UiPrefs & {
  windows: boolean;
  corruptBlocked?: boolean;
  save: (patch: Patch) => Promise<void>;
  resetCorruptPrefs?: () => Promise<boolean>;
} | null>(null);

export function useWindowsPrefs() {
  const prefs = useContext(UiPrefsContext);
  return prefs?.windows ? prefs : null;
}

export function useSingleKeyShortcuts() {
  return useContext(UiPrefsContext)?.singleKeyShortcuts ?? true;
}

const saveError = 'Không lưu được tùy chọn giao diện. Thay đổi có thể mất khi thoát.';

// Cùng mốc thời gian giữa các WebView. Tăng cả khi nhiều thao tác trùng một nhịp đồng hồ.
let lastSequence = 0;
function nextSequence() {
  lastSequence = Math.max(lastSequence + 1, Math.floor((performance.timeOrigin + performance.now()) * 1000));
  return lastSequence;
}

const SESSION_THEME_KEY = 'ash-session-theme';
const SESSION_FONT_SCALE_KEY = 'ash-session-font-scale';

function readSessionTheme(): 'light' | 'dark' | null {
  try {
    const value = sessionStorage.getItem(SESSION_THEME_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

function writeSessionTheme(theme: 'light' | 'dark') {
  try {
    sessionStorage.setItem(SESSION_THEME_KEY, theme);
  } catch {
    // WebView có thể chặn sessionStorage.
  }
}

function readInjectedStartupTheme(): 'light' | 'dark' | null {
  const value = (window as Window & { __ASH_STARTUP_THEME__?: unknown }).__ASH_STARTUP_THEME__;
  return value === 'light' || value === 'dark' ? value : null;
}

function readStartupTheme(): 'light' | 'dark' | null {
  const injected = readInjectedStartupTheme();
  if (!injected) return null;
  return readSessionTheme() ?? injected;
}

function parseStartupFontScale(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= UI_FONT_SCALE_MIN && value <= UI_FONT_SCALE_MAX
      ? value
      : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isInteger(parsed) && parsed >= UI_FONT_SCALE_MIN && parsed <= UI_FONT_SCALE_MAX
      ? parsed
      : null;
  }
  return null;
}

function readSessionFontScale(): number | null {
  try {
    return parseStartupFontScale(sessionStorage.getItem(SESSION_FONT_SCALE_KEY));
  } catch {
    return null;
  }
}

function writeSessionFontScale(scale: number) {
  try {
    sessionStorage.setItem(SESSION_FONT_SCALE_KEY, String(normalizeUiFontScale(scale)));
  } catch {
    // WebView có thể chặn sessionStorage.
  }
}

function readInjectedStartupFontScale(): number | null {
  const value = (window as Window & { __ASH_STARTUP_FONT_SCALE__?: unknown }).__ASH_STARTUP_FONT_SCALE__;
  return parseStartupFontScale(value);
}

function readStartupFontScale(windows: boolean): number {
  if (!windows) return UI_FONT_SCALE_DEFAULT;
  const injected = readInjectedStartupFontScale();
  if (injected === null) return UI_FONT_SCALE_DEFAULT;
  return readSessionFontScale() ?? injected;
}

function defaultUiPrefs(): UiPrefs {
  return {
    colorScheme: 'dark',
    surfaceMode: viewportWidth() < 768 ? 'uniform' : 'hybrid',
    readingSerif: false,
    singleKeyShortcuts: true,
    uiFontScale: UI_FONT_SCALE_DEFAULT,
    dailyReviewGoal: null,
  };
}

export function useUiPrefs() {
  const [platform] = useState(() => {
    if (/Android/i.test(navigator.userAgent) && isTauri()) return 'android';
    if (/Windows NT/i.test(navigator.userAgent) && isTauri()) return 'windows';
    return 'web';
  });
  const windows = platform === 'windows';
  const native = platform !== 'web';
  const [ready, setReady] = useState(!windows);
  const [local] = useState<Patch>(() => windows ? {} : readLocal());
  const initial = useRef(local);
  const blocked = useRef(false);
  const corruptBlockedRef = useRef(false);
  const [corruptBlocked, setCorruptBlocked] = useState(false);
  const resetEpoch = useRef(0);
  const [prefs, setPrefs] = useState<UiPrefs>(() => {
    const injected = readStartupTheme();
    const meta = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content');
    return {
      colorScheme: injected ?? (!native && (meta === 'light' || meta === 'dark') ? meta : local.colorScheme ?? 'dark'),
      surfaceMode: local.surfaceMode ?? (viewportWidth() < 768 ? 'uniform' : 'hybrid'),
      readingSerif: local.readingSerif ?? false,
      singleKeyShortcuts: local.singleKeyShortcuts ?? true,
      uiFontScale: readStartupFontScale(windows),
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

  useLayoutEffect(() => {
    setSingleKeyShortcuts(prefs.singleKeyShortcuts ?? true);
    return () => setSingleKeyShortcuts(true);
  }, [prefs.singleKeyShortcuts]);

  useLayoutEffect(() => {
    if (!windows) return;
    const root = document.documentElement;
    const scale = normalizeUiFontScale(prefs.uiFontScale);
    if (scale === UI_FONT_SCALE_DEFAULT) {
      root.style.removeProperty('font-size');
    } else {
      root.style.fontSize = `${scale}%`;
    }
    return () => {
      root.style.removeProperty('font-size');
    };
  }, [windows, prefs.uiFontScale]);

  const applyFile = useCallback((dto: UiPrefsDto, request: number, fromReset = false) => {
    // Rust đánh số theo thứ tự chụp dưới mutex. Bridge cũ chỉ có thứ tự gửi IPC.
    const revision = dto.revision ?? request;
    if (!mounted.current || revision <= applied.current) return;
    applied.current = revision;
    lastSequence = Math.max(lastSequence, dto.sequence ?? 0);
    needsInitial.current = false;
    if (dto.corrupt) {
      blocked.current = windows;
      corruptBlockedRef.current = windows;
      setCorruptBlocked(windows);
      setNotice(windows
        ? 'Tệp tùy chọn giao diện bị hỏng hoặc không tương thích. Ứng dụng giữ nguyên tệp và tạm dùng mặc định. Mở Cài đặt để đặt lại.'
        : 'Tệp tùy chọn giao diện bị hỏng. Đang dùng tùy chọn trên thiết bị.');
      return;
    }
    const recovered = fromReset || corruptBlockedRef.current;
    if (recovered) {
      blocked.current = false;
      corruptBlockedRef.current = false;
      setCorruptBlocked(false);
      edits.current = {};
      retry.current = {};
      resetEpoch.current += 1;
    }
    // Đồng bộ cả SET và thay đổi từ WebView khác, giữ các trường vừa chỉnh ở phiên này.
    const loaded: Patch = { dailyReviewGoal: dto.dailyReviewGoal ?? null };
    if (dto.colorScheme !== undefined) loaded.colorScheme = dto.colorScheme;
    if (dto.surfaceMode !== undefined) loaded.surfaceMode = dto.surfaceMode;
    if (dto.readingSerif !== undefined) loaded.readingSerif = dto.readingSerif;
    if (dto.singleKeyShortcuts !== undefined) loaded.singleKeyShortcuts = dto.singleKeyShortcuts;
    if (windows) {
      loaded.uiFontScale = dto.uiFontScale === undefined
        ? UI_FONT_SCALE_DEFAULT
        : normalizeUiFontScale(dto.uiFontScale);
      if (dto.pdfReadingTone !== undefined) loaded.pdfReadingTone = dto.pdfReadingTone;
      if (dto.osceViewMode !== undefined) loaded.osceViewMode = dto.osceViewMode;
      if (dto.customStudyPresets !== undefined) loaded.customStudyPresets = dto.customStudyPresets;
    }
    if (recovered) {
      const next: UiPrefs = { ...defaultUiPrefs(), ...loaded };
      if (readInjectedStartupTheme()) writeSessionTheme(next.colorScheme);
      if (windows && readInjectedStartupFontScale() !== null) {
        writeSessionFontScale(next.uiFontScale ?? UI_FONT_SCALE_DEFAULT);
      }
      if (!windows) mirror(next);
      setPrefs(next);
      return;
    }
    for (const key of Object.keys(edits.current) as (keyof UiPrefs)[]) delete loaded[key];
    if (!windows) mirror(loaded);
    setPrefs(prev => ({ ...prev, ...loaded }));
  }, [windows]);

  const write = useCallback(async (patch?: Patch) => {
    // Cache chỉ khởi tạo tệp. Chỉ thử lại thao tác người dùng đã thất bại khi di trú.
    const changes = patch ? { ...retry.current, ...patch } : {};
    if (patch) retry.current = {};
    const initializing = needsInitial.current;
    const epoch = resetEpoch.current;
    const request = ++issued.current;
    try {
      const saved = await invoke<UiPrefsDto>('ui_prefs_set', {
        patch: changes,
        ...(sequenced.current && { sequence: nextSequence() }),
        ...(initializing && { initial: initial.current }),
      });
      if (!mounted.current || epoch !== resetEpoch.current) return;
      applyFile(saved, request);
      if (!windows && changes.dailyReviewGoal === null && edits.current.dailyReviewGoal === null
          && saved.dailyReviewGoal == null) {
        mirror({ dailyReviewGoal: null });
      }
      return saved;
    } catch {
      if (!mounted.current || epoch !== resetEpoch.current) return;
      if (initializing) {
        for (const key of Object.keys(changes) as (keyof UiPrefs)[]) {
          if (edits.current[key] === changes[key]) Object.assign(retry.current, { [key]: changes[key] });
        }
      }
      setNotice(saveError);
    }
  }, [applyFile, windows]);

  const resetCorruptPrefs = useCallback(async () => {
    if (!native) return false;
    const request = ++issued.current;
    const saved = await invoke<UiPrefsDto>('ui_prefs_reset', {
      ...(sequenced.current && { sequence: nextSequence() }),
    });
    if (!mounted.current) return !saved.corrupt;
    applyFile(saved, request, true);
    return !saved.corrupt;
  }, [applyFile, native]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!native) return;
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
          blocked.current = windows;
          corruptBlockedRef.current = false;
          setCorruptBlocked(false);
          setNotice(windows
            ? 'Không đọc được ui-prefs.json. Ứng dụng tạm dùng mặc định và sẽ không ghi đè tệp trong phiên này.'
            : 'Không đọc được tùy chọn giao diện. Đang dùng tùy chọn trong WebView.');
        }
        return;
      }
      if (windows || dto.corrupt || dto.exists) {
        applyFile(dto, request);
        if (windows && !dto.corrupt && dto.migrationFailed) {
          setNotice(dto.webview2LegacyMigration === 'failed'
            ? 'Không chuyển được tùy chọn giao diện cũ. Ứng dụng dùng giá trị mặc định cho các tùy chọn chưa lưu.'
            : 'Không lưu được kết quả di trú vào ui-prefs.json. Ứng dụng dùng mặc định cho các tùy chọn chưa lưu và có thể thử lại khi mở lần sau.');
        }
        return;
      }
      if (!needsInitial.current) return;
      await write();
    })().catch(() => {
      if (!disposed) setNotice(saveError);
    }).finally(() => {
      if (!disposed) setReady(true);
    });
    return () => {
      disposed = true;
      mounted.current = false;
      stop?.();
    };
  }, [native, windows, applyFile, write]);

  // Chỉ bản web và các nền tảng khác còn lưu trực tiếp từng khóa khi mount.
  useEffect(() => {
    if (!native) mirror({ colorScheme: prefs.colorScheme });
  }, [native, prefs.colorScheme]);
  useEffect(() => {
    if (!native) mirror({ surfaceMode: prefs.surfaceMode });
  }, [native, prefs.surfaceMode]);
  useEffect(() => {
    if (!native) mirror({ readingSerif: prefs.readingSerif });
  }, [native, prefs.readingSerif]);

  const save = useCallback(async (patch: Patch) => {
    const nextPatch = patch.uiFontScale !== undefined
      ? { ...patch, uiFontScale: normalizeUiFontScale(patch.uiFontScale) }
      : patch;
    setPrefs(prev => ({ ...prev, ...nextPatch }));
    if ((nextPatch.colorScheme === 'light' || nextPatch.colorScheme === 'dark') && readInjectedStartupTheme()) {
      writeSessionTheme(nextPatch.colorScheme);
    }
    if (nextPatch.uiFontScale !== undefined && windows && readInjectedStartupFontScale() !== null) {
      writeSessionFontScale(nextPatch.uiFontScale);
    }
    if (!native) {
      const { singleKeyShortcuts, dailyReviewGoal } = nextPatch;
      if (!mirror({ singleKeyShortcuts, dailyReviewGoal })) setNotice(saveError);
      return;
    }
    if (blocked.current) {
      setNotice(corruptBlockedRef.current
        ? 'Tệp tùy chọn giao diện bị hỏng. Thay đổi chỉ có hiệu lực trong phiên này; mở Cài đặt để đặt lại.'
        : 'Chưa đọc được tệp tùy chọn. Thay đổi chỉ có hiệu lực trong phiên này.');
      return;
    }
    Object.assign(edits.current, nextPatch);
    if (!windows) {
      const cache = { ...nextPatch };
      if (cache.dailyReviewGoal === null) delete cache.dailyReviewGoal;
      mirror(cache);
    }
    await write(nextPatch);
  }, [native, windows, write]);

  const context = useMemo(
    () => ({ ...prefs, save, windows, corruptBlocked, resetCorruptPrefs }),
    [prefs, save, windows, corruptBlocked, resetCorruptPrefs],
  );
  return { ...prefs, save, notice, ready, context, corruptBlocked, resetCorruptPrefs };
}
