import {
  Moon,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  Type,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useBackLayer } from './backStack';
import { ashApi, type SyncStatusKind } from '../lib/tauriApi';
import type { AppSection, NavItemConfig } from './AppShell';

const SYNC_LABELS: Record<SyncStatusKind | 'loading' | 'unknown', string> = {
  loading: 'Đang kiểm tra Drive…',
  disabled: 'Ngoại tuyến',
  ready: 'Google Drive',
  pausedAfterRestore: 'Drive tạm dừng',
  authRequired: 'Drive cần đăng nhập',
  error: 'Lỗi đồng bộ Drive',
  unknown: 'Chưa rõ trạng thái Drive',
};

export const LOCKED_TOOLTIP = 'Đang trong chế độ Thi nghiêm ngặt — nộp bài hoặc thoát phiên để chuyển mục';
const ACTION_REQUIRED_STATUSES = new Set<keyof typeof SYNC_LABELS>([
  'authRequired',
  'error',
  'pausedAfterRestore',
  'unknown',
]);

export function formatNavBadge(count?: number, fallback?: string): { display?: string; full?: string } {
  if (count !== undefined && count > 0) {
    return { display: count > 99 ? '99+' : String(count), full: String(count) };
  }
  return fallback ? { display: fallback, full: fallback } : {};
}

export function navAccessibleName(label: string, badgeFull?: string): string {
  return badgeFull ? `${label}, ${badgeFull} đến hạn` : label;
}

function SyncStatusPill() {
  const [status, setStatus] = useState<keyof typeof SYNC_LABELS>('loading');

  useEffect(() => {
    let cancelled = false;
    ashApi
      .syncGetStatus()
      .then(({ syncStatus, hasSealedToken, oauthConfigured }) => {
        if (cancelled) return;
        if (syncStatus === 'ready' && (!oauthConfigured || !hasSealedToken)) {
          setStatus(oauthConfigured ? 'authRequired' : 'disabled');
        } else {
          setStatus(syncStatus);
        }
      })
      .catch(() => {
        if (!cancelled) setStatus('unknown');
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
  const displayAnchorRef = useRef<HTMLDivElement>(null);
  const displayButtonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const focusPopoverOnOpenRef = useRef(false);

  useEffect(() => {
    if (!desktop) setDisplayOpen(false);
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
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [displayOpen]);

  const primaryItems = items.filter(item => item.id !== 'settings');
  const settingsIndex = items.findIndex(item => item.id === 'settings');
  const settingsItem = settingsIndex >= 0 ? items[settingsIndex] : undefined;
  const settingsActive = activeSection === 'settings';
  const settingsLocked = commandPaletteLocked && !settingsActive;

  return (
    <header
      className="top-nav"
      aria-label="Thanh điều hướng chính"
      data-narrow-win={narrowWindows || undefined}
      aria-hidden={!desktop || undefined}
      inert={!desktop ? true : undefined}
    >
      <div className="top-nav-bar min-h-touch">
        <span className="top-nav-brand text-xl">ASH</span>

        <nav className="top-nav-links" aria-label="Điều hướng chính">
          {primaryItems.map((item, idx) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            const isNavLocked = commandPaletteLocked && !isActive;
            const { display: badgeDisplay, full: badgeFull } = formatNavBadge(navBadges?.[item.id], item.badge);
            const accessibleName = navAccessibleName(item.label, badgeFull);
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
                <Icon size={18} className="top-nav-ico" aria-hidden="true" />
                <span className="top-nav-label">{item.navLabel}</span>
                {badgeDisplay && (
                  <span className="top-nav-badge" aria-hidden="true">
                    {badgeDisplay}
                  </span>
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

        <div className="top-nav-tools">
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
              <Search size={15} aria-hidden="true" />
              <span className="keycap">Ctrl+K</span>
            </span>
          </button>

          {/* Tab Đồng bộ hiển thị trạng thái trực tiếp. Đọc lại khi rời tab. */}
          {!syncPanelOpen && <SyncStatusPill />}

          <div
            ref={displayAnchorRef}
            className="top-nav-display-anchor"
            onBlur={(event) => {
              const next = event.relatedTarget as Node | null;
              if (displayOpen && next && displayAnchorRef.current && !displayAnchorRef.current.contains(next)) {
                setDisplayOpen(false);
              }
            }}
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
                <div className="top-nav-display-group" role="group" aria-label="Giao diện">
                  <span className="top-nav-display-heading">Giao diện</span>
                  <div className="top-nav-display-row">
                    <button
                      type="button"
                      className="ghost-btn top-nav-display-opt min-h-touch"
                      aria-pressed={theme === 'light'}
                      onClick={() => {
                        if (theme !== 'light') onToggleTheme();
                      }}
                    >
                      <Sun size={15} aria-hidden="true" />
                      <span>Sáng</span>
                    </button>
                    <button
                      type="button"
                      className="ghost-btn top-nav-display-opt min-h-touch"
                      aria-pressed={theme === 'dark'}
                      onClick={() => {
                        if (theme !== 'dark') onToggleTheme();
                      }}
                    >
                      <Moon size={15} aria-hidden="true" />
                      <span>Tối</span>
                    </button>
                  </div>
                </div>

                <div className="top-nav-display-group" role="group" aria-label="Phông chữ đọc">
                  <span className="top-nav-display-heading">Phông chữ đọc</span>
                  <div className="top-nav-display-row">
                    <button
                      type="button"
                      className="ghost-btn top-nav-display-opt min-h-touch"
                      aria-pressed={!serifReading}
                      onClick={() => {
                        if (serifReading) onToggleSerif();
                      }}
                    >
                      <Type size={15} aria-hidden="true" />
                      <span>Không chân</span>
                    </button>
                    <button
                      type="button"
                      className="ghost-btn top-nav-display-opt min-h-touch"
                      aria-pressed={serifReading}
                      onClick={() => {
                        if (!serifReading) onToggleSerif();
                      }}
                    >
                      <Type size={15} aria-hidden="true" />
                      <span>Có chân</span>
                    </button>
                  </div>
                </div>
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
              <Settings size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
