import {
  CloudOff,
  Moon,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  Type,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useBackLayer } from '../lib/backStack';
import { ashApi, type SyncStatusKind } from '../lib/tauriApi';
import type { AppSection, NavItemConfig } from './AppShell';
import { Radio, RadioGroup } from '../components/RadioGroup';

const SYNC_LABELS: Record<SyncStatusKind | 'loading' | 'unknown', string> = {
  loading: 'Đang kiểm tra Drive…',
  disabled: 'Chưa bật Drive',
  ready: 'Google Drive',
  pausedAfterRestore: 'Drive tạm dừng',
  authRequired: 'Drive cần đăng nhập',
  error: 'Lỗi đồng bộ Drive',
  unknown: 'Chưa rõ trạng thái Drive',
};

export const LOCKED_TOOLTIP = 'Đang trong chế độ Thi nghiêm ngặt — nộp bài hoặc thoát phiên để chuyển mục';
export type TopNavFitMode = 'full' | 'compact' | 'stacked' | 'icons' | 'icons-stacked';
export const TOP_NAV_FIT_HYSTERESIS_PX = 24;

const FIT_ORDER: readonly TopNavFitMode[] = [
  'full',
  'compact',
  'stacked',
  'icons',
  'icons-stacked',
];

const ACTION_REQUIRED_STATUSES = new Set<keyof typeof SYNC_LABELS>([
  'authRequired',
  'error',
  'pausedAfterRestore',
  'unknown',
]);

function readRootAttrSig(): string {
  const root = document.documentElement;
  return `${root.dataset.kbd ?? ''}|${root.style.fontSize}|${root.className}`;
}

function readBrandSig(brand: HTMLElement | null): string {
  if (!brand) return '';
  const fontSize = typeof getComputedStyle === 'function' ? getComputedStyle(brand).fontSize : '';
  const rect = brand.getBoundingClientRect();
  const w = Math.round(brand.offsetWidth || rect.width);
  const h = Math.round(brand.offsetHeight || rect.height);
  return `${w}x${h}@${fontSize}`;
}

function measureTopNavOverflow(
  bar: HTMLElement,
  brand: HTMLElement | null,
  links: HTMLElement | null,
  tools: HTMLElement | null,
  level: number,
): { available: number; needed: number; overflows: boolean } {
  const available = bar.clientWidth;
  if (available <= 0) {
    return { available: 0, needed: 0, overflows: false };
  }

  let needed = bar.scrollWidth;
  let overflows = bar.scrollWidth > available + 1;

  if (links && links.clientWidth > 0 && links.scrollWidth > links.clientWidth + 1) {
    const outerPad = Math.max(0, available - links.clientWidth);
    needed = Math.max(needed, links.scrollWidth + outerPad);
    overflows = true;
  }

  const barRect = bar.getBoundingClientRect();
  if (barRect.width > 0) {
    const buttons = bar.querySelectorAll<HTMLButtonElement>(
      '.top-nav-link, .top-nav-search, .top-nav-display-btn, .top-nav-settings',
    );
    for (const btn of buttons) {
      const rect = btn.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (rect.right > barRect.right + 1) {
        overflows = true;
        needed = Math.max(needed, Math.ceil(rect.right - barRect.left));
      }
    }

    if (level === 2 && brand && tools) {
      const brandRect = brand.getBoundingClientRect();
      const toolsRect = tools.getBoundingClientRect();
      if (brandRect.height > 0 && toolsRect.height > 0 && toolsRect.top >= brandRect.bottom - 1) {
        overflows = true;
        needed = Math.max(needed, Math.ceil(available) + 1);
      }
    }
  }

  return { available, needed, overflows };
}

export function formatNavBadge(count?: number, fallback?: string): { display?: string; full?: string } {
  if (count !== undefined && count > 0) {
    return { display: count > 99 ? '99+' : String(count), full: String(count) };
  }
  return fallback ? { display: fallback, full: fallback } : {};
}

export function navAccessibleName(
  label: string,
  badgeFull?: string,
  visibleLabel: string = label,
  badgeDisplay: string | undefined = badgeFull,
): string {
  const shown = badgeDisplay ?? badgeFull;
  if (!shown) return label;
  const countPart =
    badgeFull && badgeFull !== shown ? `${shown}, ${badgeFull} đến hạn` : `${shown} đến hạn`;
  const base = `${visibleLabel} ${countPart}`;
  return visibleLabel === label ? base : `${base}, ${label}`;
}

function SyncStatusPill({
  onStatusChange,
}: {
  onStatusChange?: (status: keyof typeof SYNC_LABELS) => void;
}) {
  const [status, setStatus] = useState<keyof typeof SYNC_LABELS>('loading');

  useEffect(() => {
    let cancelled = false;
    ashApi
      .syncGetStatus()
      .then(({ syncStatus, hasSealedToken, oauthConfigured }) => {
        if (cancelled) return;
        const next: keyof typeof SYNC_LABELS =
          syncStatus === 'ready' && (!oauthConfigured || !hasSealedToken)
            ? (oauthConfigured ? 'authRequired' : 'disabled')
            : syncStatus;
        setStatus(next);
        onStatusChange?.(next);
      })
      .catch(() => {
        if (!cancelled) {
          setStatus('unknown');
          onStatusChange?.('unknown');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [onStatusChange]);

  const label = SYNC_LABELS[status];
  const urgent = ACTION_REQUIRED_STATUSES.has(status);
  return (
    <span
      className="sync-status-pill"
      data-status={status}
      data-urgent={urgent ? 'true' : undefined}
      role="status"
      aria-label={label}
      title={label}
    >
      {status === 'disabled' && <CloudOff size={16} className="sync-status-ico" aria-hidden="true" />}
      <span className="sync-status-text">{label}</span>
    </span>
  );
}

export interface TopNavProps {
  items: NavItemConfig[];
  activeSection: AppSection;
  onNavigate: (section: AppSection) => void;
  desktop: boolean;
  narrowWindows: boolean;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  serifReading: boolean;
  onToggleSerif: () => void;
  syncPanelOpen: boolean;
  commandPaletteLocked: boolean;
  onOpenCommandPalette: () => void;
  breadcrumbSub?: string;
  navBadges?: Partial<Record<AppSection, number>>;
}

export function TopNav({
  items,
  activeSection,
  onNavigate,
  desktop,
  narrowWindows,
  theme,
  onToggleTheme,
  serifReading,
  onToggleSerif,
  syncPanelOpen,
  commandPaletteLocked,
  onOpenCommandPalette,
  breadcrumbSub,
  navBadges,
}: TopNavProps) {
  const [displayOpen, setDisplayOpen] = useState(false);
  const [fitLevel, setFitLevel] = useState(0);
  const [syncStatus, setSyncStatus] = useState<keyof typeof SYNC_LABELS>('loading');
  const fontsVersionRef = useRef(0);
  const headerRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const brandRef = useRef<HTMLSpanElement>(null);
  const linksRef = useRef<HTMLElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const fitLevelRef = useRef(0);
  const pendingLevelRef = useRef<number | null>(null);
  const thresholdsRef = useRef<Partial<Record<number, number>>>({});
  const lastSigRef = useRef('');
  const triedExpandRef = useRef<{ key: string; levels: Set<number> }>({ key: '', levels: new Set() });
  const displayAnchorRef = useRef<HTMLDivElement>(null);
  const displayButtonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const focusPopoverOnOpenRef = useRef(false);

  useEffect(() => {
    if (!desktop) setDisplayOpen(false);
  }, [desktop]);

  const primaryItems = items.filter(item => item.id !== 'settings');
  const badgesKey = primaryItems
    .map((item) => {
      const { display } = formatNavBadge(navBadges?.[item.id], item.badge);
      return `${item.id}:${item.navLabel}:${display ?? ''}`;
    })
    .join('|');
  const propContentSig = [
    desktop ? '1' : '0',
    narrowWindows ? '1' : '0',
    activeSection,
    theme,
    serifReading ? '1' : '0',
    syncPanelOpen ? '1' : '0',
    commandPaletteLocked ? '1' : '0',
    syncStatus,
    breadcrumbSub ?? '',
    badgesKey,
  ].join('\u001f');

  const evaluateFit = useCallback(() => {
    const header = headerRef.current;
    const bar = barRef.current;
    if (!desktop || !bar) {
      thresholdsRef.current = {};
      triedExpandRef.current = { key: '', levels: new Set() };
      lastSigRef.current = '';
      if (fitLevelRef.current !== 0) {
        pendingLevelRef.current = 0;
        setFitLevel(0);
      }
      return;
    }

    if (pendingLevelRef.current !== null && pendingLevelRef.current !== fitLevelRef.current) {
      return;
    }
    if (header) {
      const domFit = header.dataset.fit;
      const domLevel = domFit ? FIT_ORDER.indexOf(domFit as TopNavFitMode) : 0;
      if (domLevel !== fitLevelRef.current) {
        return;
      }
    }

    const availableNow = bar.clientWidth;
    if (availableNow <= 0) return;

    const brandSig = readBrandSig(brandRef.current);
    const fullSig = `${propContentSig}\u001f${brandSig}\u001f${readRootAttrSig()}\u001f${fontsVersionRef.current}`;
    const currentLevel = fitLevelRef.current;

    if (lastSigRef.current && lastSigRef.current !== fullSig) {
      lastSigRef.current = fullSig;
      thresholdsRef.current = {};
      triedExpandRef.current = { key: '', levels: new Set() };
      if (currentLevel !== 0) {
        pendingLevelRef.current = 0;
        setFitLevel(0);
        return;
      }
    } else if (!lastSigRef.current) {
      lastSigRef.current = fullSig;
    }

    const { available, needed, overflows } = measureTopNavOverflow(
      bar,
      brandRef.current,
      linksRef.current,
      toolsRef.current,
      currentLevel,
    );
    if (available <= 0) return;

    const attemptKey = `${Math.round(available)}|${fullSig}`;
    if (triedExpandRef.current.key !== attemptKey) {
      triedExpandRef.current = { key: attemptKey, levels: new Set() };
    }

    const maxLevel = FIT_ORDER.length - 1;
    if (overflows && currentLevel < maxLevel) {
      const recordedNeed = Math.max(Math.ceil(needed), Math.ceil(available) + 1);
      thresholdsRef.current[currentLevel] = Math.max(
        thresholdsRef.current[currentLevel] ?? 0,
        recordedNeed,
      );
      const nextLevel = narrowWindows && currentLevel === 0 ? maxLevel : currentLevel + 1;
      pendingLevelRef.current = nextLevel;
      setFitLevel(nextLevel);
      return;
    }

    if (!overflows && currentLevel > 0) {
      const prevLevel = narrowWindows && currentLevel === maxLevel ? 0 : currentLevel - 1;
      const prevThreshold = thresholdsRef.current[prevLevel];
      if (
        prevThreshold !== undefined &&
        available >= prevThreshold + TOP_NAV_FIT_HYSTERESIS_PX &&
        !triedExpandRef.current.levels.has(prevLevel)
      ) {
        triedExpandRef.current.levels.add(prevLevel);
        delete thresholdsRef.current[prevLevel];
        pendingLevelRef.current = prevLevel;
        setFitLevel(prevLevel);
      }
    }
  }, [desktop, narrowWindows, propContentSig]);

  const evaluateFitRef = useRef(evaluateFit);
  evaluateFitRef.current = evaluateFit;

  useLayoutEffect(() => {
    fitLevelRef.current = fitLevel;
    if (pendingLevelRef.current === fitLevel) {
      pendingLevelRef.current = null;
    }
    evaluateFit();
  }, [evaluateFit, fitLevel]);

  useEffect(() => {
    if (!desktop) return;
    const bar = barRef.current;
    if (!bar) return;
    const handleWindowResize = () => {
      evaluateFitRef.current();
    };
    window.addEventListener('resize', handleWindowResize);
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        window.removeEventListener('resize', handleWindowResize);
      };
    }
    let rafId: number | null = null;
    let scheduled = false;
    const schedule = () => {
      if (scheduled) return;
      scheduled = true;
      const run = () => {
        scheduled = false;
        rafId = null;
        evaluateFitRef.current();
      };
      if (typeof requestAnimationFrame === 'function') {
        const id = requestAnimationFrame(run);
        if (scheduled) rafId = id;
      } else {
        run();
      }
    };
    const ro = new ResizeObserver(schedule);
    ro.observe(bar);
    if (brandRef.current) ro.observe(brandRef.current);
    if (linksRef.current) ro.observe(linksRef.current);
    if (toolsRef.current) ro.observe(toolsRef.current);
    return () => {
      window.removeEventListener('resize', handleWindowResize);
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      ro.disconnect();
    };
  }, [desktop]);

  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts) return;
    let active = true;
    const bump = () => {
      if (!active) return;
      fontsVersionRef.current += 1;
      evaluateFitRef.current();
    };
    if (fonts.status !== 'loaded') {
      void fonts.ready.then(bump);
    }
    fonts.addEventListener?.('loadingdone', bump);
    return () => {
      active = false;
      fonts.removeEventListener?.('loadingdone', bump);
    };
  }, []);

  useEffect(() => {
    if (!desktop || typeof MutationObserver === 'undefined') return;
    const root = document.documentElement;
    let prev = readRootAttrSig();
    const mo = new MutationObserver(() => {
      const next = readRootAttrSig();
      if (next !== prev) {
        prev = next;
        evaluateFitRef.current();
      }
    });
    mo.observe(root, { attributes: true, attributeFilter: ['data-kbd', 'style', 'class'] });
    return () => mo.disconnect();
  }, [desktop]);

  useEffect(() => {
    if (displayOpen && focusPopoverOnOpenRef.current) {
      focusPopoverOnOpenRef.current = false;
      popoverRef.current?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
    }
  }, [displayOpen]);

  useBackLayer(displayOpen && desktop, () => {
    setDisplayOpen(false);
    displayButtonRef.current?.focus({ preventScroll: true });
    return 'handled';
  });

  useEffect(() => {
    if (!displayOpen) return;
    const handleOutside = (event: Event) => {
      const target = event.target as Node | null;
      if (target && displayAnchorRef.current && !displayAnchorRef.current.contains(target)) {
        setDisplayOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('focusin', handleOutside);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('focusin', handleOutside);
    };
  }, [displayOpen]);

  const settingsIndex = items.findIndex(item => item.id === 'settings');
  const settingsItem = settingsIndex >= 0 ? items[settingsIndex] : undefined;
  const settingsActive = activeSection === 'settings';
  const settingsLocked = commandPaletteLocked && !settingsActive;
  const fitMode = FIT_ORDER[fitLevel];

  return (
    <header
      ref={headerRef}
      className="top-nav"
      aria-label="Thanh điều hướng chính"
      data-narrow-win={narrowWindows || undefined}
      data-fit={fitLevel > 0 ? fitMode : undefined}
      aria-hidden={!desktop || undefined}
      inert={!desktop ? true : undefined}
    >
      <div ref={barRef} className="top-nav-bar min-h-touch">
        <span ref={brandRef} className="top-nav-brand text-headline">ASH</span>

        <nav ref={linksRef} className="top-nav-links" aria-label="Điều hướng chính">
          {primaryItems.map((item, idx) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            const isNavLocked = commandPaletteLocked && !isActive;
            const { display: badgeDisplay, full: badgeFull } = formatNavBadge(navBadges?.[item.id], item.badge);
            const accessibleName = navAccessibleName(item.label, badgeFull, item.navLabel, badgeDisplay);
            return (
              <button
                key={item.id}
                type="button"
                disabled={isNavLocked}
                aria-disabled={isNavLocked || undefined}
                onClick={() => {
                  setDisplayOpen(false);
                  onNavigate(item.id);
                }}
                aria-keyshortcuts={isNavLocked ? undefined : `Alt+${idx + 1}`}
                className="top-nav-link min-h-touch disabled:cursor-not-allowed"
                title={isNavLocked ? LOCKED_TOOLTIP : `${accessibleName} (Alt+${idx + 1})`}
                aria-label={accessibleName}
                aria-current={isActive ? 'page' : undefined}
              >
                <Icon size={20} className="top-nav-ico" aria-hidden="true" />
                <span className="top-nav-label">{item.navLabel}</span>
                {badgeDisplay && (
                  <>
                    {' '}
                    <span className="top-nav-badge" aria-hidden="true">
                      {badgeDisplay}
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </nav>

        {breadcrumbSub && (
          <span className="top-nav-sub" title={breadcrumbSub}>
            {breadcrumbSub}
          </span>
        )}

        <div ref={toolsRef} className="top-nav-tools">
          <button
            type="button"
            disabled={commandPaletteLocked}
            aria-disabled={commandPaletteLocked || undefined}
            onClick={() => {
              setDisplayOpen(false);
              onOpenCommandPalette();
            }}
            className="top-nav-search min-h-touch disabled:cursor-not-allowed"
            title={commandPaletteLocked ? LOCKED_TOOLTIP : 'Tìm nhanh (Ctrl+K)'}
            aria-keyshortcuts={commandPaletteLocked ? undefined : 'Control+k'}
            aria-label="Mở bảng lệnh nhanh · Ctrl+K"
          >
            <span className="top-nav-search-box">
              <Search size={16} aria-hidden="true" />
              <span className="keycap">Ctrl+K</span>
            </span>
          </button>

          {/* Tab Đồng bộ hiển thị trạng thái trực tiếp. Đọc lại khi rời tab. */}
          {!syncPanelOpen && <SyncStatusPill onStatusChange={setSyncStatus} />}

          <div
            ref={displayAnchorRef}
            className="top-nav-display-anchor"
          >
            <button
              ref={displayButtonRef}
              type="button"
              className="top-nav-display-btn min-h-touch"
              aria-label="Hiển thị"
              aria-haspopup="dialog"
              aria-expanded={displayOpen}
              aria-controls={displayOpen ? 'top-nav-display-popover' : undefined}
              title="Hiển thị: giao diện và phông chữ đọc"
              onClick={(event) => {
                if (!displayOpen) {
                  focusPopoverOnOpenRef.current = event.detail === 0;
                }
                setDisplayOpen(prev => !prev);
              }}
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
              <span className="top-nav-display-label">Hiển thị</span>
            </button>

            {displayOpen && (
              <div
                ref={popoverRef}
                id="top-nav-display-popover"
                role="dialog"
                aria-label="Hiển thị"
                className="top-nav-display-popover"
              >
                <RadioGroup className="top-nav-display-group" aria-label="Giao diện">
                  <span className="top-nav-display-heading">Giao diện</span>
                  <div className="top-nav-display-row">
                    <Radio
                      className="ash-btn top-nav-display-opt min-h-touch"
                      data-variant="secondary"
                      checked={theme === 'light'}
                      onClick={() => {
                        if (theme !== 'light') onToggleTheme();
                      }}
                    >
                      <Sun size={16} aria-hidden="true" />
                      <span>Sáng</span>
                    </Radio>
                    <Radio
                      className="ash-btn top-nav-display-opt min-h-touch"
                      data-variant="secondary"
                      checked={theme === 'dark'}
                      onClick={() => {
                        if (theme !== 'dark') onToggleTheme();
                      }}
                    >
                      <Moon size={16} aria-hidden="true" />
                      <span>Tối</span>
                    </Radio>
                  </div>
                </RadioGroup>

                <RadioGroup className="top-nav-display-group" aria-label="Phông chữ đọc">
                  <span className="top-nav-display-heading">Phông chữ đọc</span>
                  <div className="top-nav-display-row">
                    <Radio
                      className="ash-btn top-nav-display-opt min-h-touch"
                      data-variant="secondary"
                      checked={!serifReading}
                      onClick={() => {
                        if (serifReading) onToggleSerif();
                      }}
                    >
                      <Type size={16} aria-hidden="true" />
                      <span>Không chân</span>
                    </Radio>
                    <Radio
                      className="ash-btn top-nav-display-opt min-h-touch"
                      data-variant="secondary"
                      checked={serifReading}
                      onClick={() => {
                        if (!serifReading) onToggleSerif();
                      }}
                    >
                      <Type size={16} aria-hidden="true" />
                      <span>Có chân</span>
                    </Radio>
                  </div>
                </RadioGroup>
              </div>
            )}
          </div>

          {settingsItem && (
            <button
              type="button"
              disabled={settingsLocked}
              aria-disabled={settingsLocked || undefined}
              onClick={() => {
                setDisplayOpen(false);
                onNavigate('settings');
              }}
              aria-keyshortcuts={settingsLocked ? undefined : `Alt+${settingsIndex + 1}`}
              aria-label={settingsItem.label}
              aria-current={settingsActive ? 'page' : undefined}
              title={settingsLocked ? LOCKED_TOOLTIP : `${settingsItem.label} (Alt+${settingsIndex + 1})`}
              className="top-nav-settings min-h-touch disabled:cursor-not-allowed"
            >
              <Settings size={20} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
