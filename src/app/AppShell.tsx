import {
  BookOpen,
  Workflow,
  Layers,
  LayoutGrid,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Stethoscope,
  Sun,
  Type,
} from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ashApi, type SyncStatusKind } from '../lib/tauriApi';

export type AppSection = 'workbench' | 'library' | 'flashcards' | 'settings' | 'dashboard' | 'resources';
export type SurfaceMode = 'hybrid' | 'uniform';

export interface AppShellProps {
  activeSection: AppSection;
  onSelectSection: (s: AppSection) => void;
  theme: 'dark' | 'light';
  surfaceMode?: SurfaceMode;
  syncPanelOpen?: boolean;
  onToggleTheme: () => void;
  serifReading: boolean;
  onToggleSerif: () => void;
  hideMobileChrome?: boolean;
  autoCollapseSidebar?: boolean;
  commandPaletteLocked?: boolean;
  onOpenCommandPalette: () => void;
  breadcrumbTitle: string;
  breadcrumbSub?: string;
  navBadges?: Partial<Record<AppSection, number>>;
  children: ReactNode;
}

interface NavItemConfig {
  id: AppSection;
  label: string;
  badge?: string;
  icon: typeof BookOpen;
}

const PRIMARY_NAV_ITEMS: NavItemConfig[] = [
  { id: 'dashboard', label: 'Tổng quan', icon: LayoutGrid },
  { id: 'workbench', label: 'Bàn học', icon: Stethoscope },
  { id: 'library', label: 'Thư viện PDF', icon: BookOpen },
  { id: 'flashcards', label: 'Thẻ Cloze', icon: Layers },
  { id: 'resources', label: 'OSCE & Sổ tay', icon: Workflow },
  { id: 'settings', label: 'Cài đặt', icon: Settings },
];

function SectionIcon({ section, size }: { section: AppSection; size: number }) {
  switch (section) {
    case 'workbench':
      return <Stethoscope size={size} aria-hidden="true" />;
    case 'library':
      return <BookOpen size={size} aria-hidden="true" />;
    case 'flashcards':
      return <Layers size={size} aria-hidden="true" />;
    case 'resources':
      return <Workflow size={size} aria-hidden="true" />;
    case 'settings':
      return <Settings size={size} aria-hidden="true" />;
    case 'dashboard':
      return <LayoutGrid size={size} aria-hidden="true" />;
  }
}

const SYNC_LABELS: Record<SyncStatusKind | 'loading' | 'unknown', string> = {
  loading: 'Đang kiểm tra Drive…',
  disabled: 'Ngoại tuyến',
  ready: 'Google Drive',
  pausedAfterRestore: 'Drive tạm dừng',
  authRequired: 'Drive cần đăng nhập',
  error: 'Lỗi đồng bộ Drive',
  unknown: 'Chưa rõ trạng thái Drive',
};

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

  return (
    <span className="sync-status-pill" data-status={status} role="status">
      {SYNC_LABELS[status]}
    </span>
  );
}

export function AppShell({
  activeSection,
  onSelectSection,
  theme,
  surfaceMode = 'hybrid',
  syncPanelOpen = false,
  onToggleTheme,
  serifReading,
  onToggleSerif,
  hideMobileChrome = false,
  autoCollapseSidebar = false,
  commandPaletteLocked = false,
  onOpenCommandPalette,
  breadcrumbTitle,
  breadcrumbSub,
  navBadges,
  children,
}: AppShellProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const sidebarCollapsedRef = useRef<boolean>(sidebarCollapsed);
  sidebarCollapsedRef.current = sidebarCollapsed;
  const prevManualCollapsedRef = useRef<boolean | null>(null);
  const prevAutoCollapseRef = useRef<boolean>(false);
  const navBtnRefs = useRef<Partial<Record<AppSection, HTMLButtonElement | null>>>({});
  const [navIndicator, setNavIndicator] = useState<{ top: number; height: number } | null>(null);

  useEffect(() => {
    const viewport = window.visualViewport;
    const syncViewport = () => {
      document.documentElement.style.setProperty('--visible-height', `${viewport?.height ?? window.innerHeight}px`);
      document.documentElement.style.setProperty('--visible-top', `${viewport?.offsetTop ?? 0}px`);
    };
    syncViewport();
    viewport?.addEventListener('resize', syncViewport);
    viewport?.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);
    return () => {
      viewport?.removeEventListener('resize', syncViewport);
      viewport?.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);
    };
  }, []);

  useLayoutEffect(() => {
    const syncIndicator = () => {
      const activeBtn = navBtnRefs.current[activeSection];
      if (!activeBtn || activeBtn.offsetHeight <= 0) {
        setNavIndicator(null);
        return;
      }
      setNavIndicator({
        top: activeBtn.offsetTop,
        height: activeBtn.offsetHeight,
      });
    };
    syncIndicator();
    window.addEventListener('resize', syncIndicator);
    return () => {
      window.removeEventListener('resize', syncIndicator);
    };
  }, [activeSection, sidebarCollapsed]);

  useEffect(() => {
    if (autoCollapseSidebar && !prevAutoCollapseRef.current) {
      prevManualCollapsedRef.current = sidebarCollapsedRef.current;
      setSidebarCollapsed(true);
    } else if (!autoCollapseSidebar && prevAutoCollapseRef.current) {
      if (prevManualCollapsedRef.current !== null) {
        setSidebarCollapsed(prevManualCollapsedRef.current);
        prevManualCollapsedRef.current = null;
      }
    }
    prevAutoCollapseRef.current = autoCollapseSidebar;
  }, [autoCollapseSidebar]);

  return (
    <div
      data-theme={theme}
      data-surface-mode={surfaceMode}
      className={`ash-shell ${sidebarCollapsed ? 'is-collapsed' : ''} ${serifReading ? 'reading-serif' : ''}`}
    >
      <aside className="sidebar" aria-label="Điều hướng chính">
        <div className="sb-head">
          {!sidebarCollapsed ? (
            <span className="brand-lockup">
              <span className="brand-dot">
                <Stethoscope size={14} aria-hidden="true" />
              </span>
              <span>Anesthesia</span>
            </span>
          ) : (
            <span className="brand-dot" title="Anesthesia Study Hub">
              <Stethoscope size={14} aria-hidden="true" />
            </span>
          )}

          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              className="sb-collapse-btn"
              title="Thu gọn thanh bên"
              aria-label="Thu gọn thanh bên"
            >
              <PanelLeftClose size={15} aria-hidden="true" />
            </button>
          )}
        </div>

        {!sidebarCollapsed ? (
          <button
            type="button"
            disabled={commandPaletteLocked}
            onClick={onOpenCommandPalette}
            className="sb-search disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Tìm nhanh (Ctrl+K)"
          >
            <span className="inline-flex items-center gap-2">
              <Search size={14} aria-hidden="true" />
              <span>Tìm nhanh</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="keycap">Ctrl</span>
              <span className="keycap">K</span>
            </span>
          </button>
        ) : (
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              className="sb-collapse-btn"
              title="Mở rộng thanh bên"
              aria-label="Mở rộng thanh bên"
            >
              <PanelLeftOpen size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={commandPaletteLocked}
              onClick={onOpenCommandPalette}
              className="sb-collapse-btn disabled:cursor-not-allowed disabled:opacity-40"
              title="Tìm nhanh (Ctrl+K)"
              aria-label="Tìm nhanh (Ctrl+K)"
            >
              <Search size={16} aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="sb-divider" />
        {!sidebarCollapsed && <span className="sb-section-label">Điều hướng</span>}

        <nav className={`sb-nav ${navIndicator ? 'has-indicator' : ''}`} aria-label="4 trụ cột chính">
          {navIndicator && (
            <span
              data-testid="sb-active-indicator"
              aria-hidden="true"
              className="sb-active-indicator"
              style={{
                transform: `translateY(${navIndicator.top}px)`,
                height: `${navIndicator.height}px`,
              }}
            />
          )}
          {PRIMARY_NAV_ITEMS.map((item, idx) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            const isNavLocked = commandPaletteLocked && !isActive;
            const badgeCount = navBadges?.[item.id];
            const badgeText =
              badgeCount !== undefined && badgeCount > 0 ? String(badgeCount) : item.badge;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  navBtnRefs.current[item.id] = el;
                }}
                type="button"
                disabled={isNavLocked}
                aria-disabled={isNavLocked || undefined}
                onClick={() => onSelectSection(item.id)}
                className="sb-row disabled:cursor-not-allowed disabled:opacity-45"
                title={
                  isNavLocked
                    ? 'Đang trong chế độ Thi nghiêm ngặt — nộp bài hoặc thoát phiên để chuyển mục'
                    : `${item.label} (Alt+${idx + 1})`
                }
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
              >
                <span className="inline-flex justify-center">
                  <Icon size={17} aria-hidden="true" />
                </span>
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                {!sidebarCollapsed && badgeText && (
                  <span className="font-mono text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>
                    {badgeText}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="sb-footer">
          {!sidebarCollapsed ? (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onToggleTheme}
                className="ghost-btn flex-1 justify-center"
                title={
                  theme === 'dark'
                    ? 'Đang dùng Obsidian Slate · chuyển sang Warm Archival Ivory'
                    : 'Đang dùng Warm Archival Ivory · chuyển sang Obsidian Slate'
                }
                aria-label={theme === 'dark' ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
              >
                {theme === 'dark' ? (
                  <Moon size={14} aria-hidden="true" />
                ) : (
                  <Sun size={14} aria-hidden="true" />
                )}
                <span>{theme === 'dark' ? 'Tối' : 'Sáng'}</span>
              </button>
              <button
                type="button"
                onClick={onToggleSerif}
                aria-pressed={serifReading}
                className={`ghost-btn flex-1 justify-center ${serifReading ? 'is-active' : ''}`}
                title="Chuyển kiểu chữ đọc sách Serif / Sans"
                aria-label={serifReading ? 'Đang bật chữ Serif' : 'Đang bật chữ Sans'}
              >
                <Type size={14} aria-hidden="true" />
                <span>{serifReading ? 'Serif' : 'Sans'}</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                onClick={onToggleTheme}
                className="sb-row"
                title={theme === 'dark' ? 'Chuyển sang Warm Archival Ivory' : 'Chuyển sang Obsidian Slate'}
                aria-label="Đổi giao diện Sáng / Tối"
              >
                {theme === 'dark' ? (
                  <Moon size={16} aria-hidden="true" />
                ) : (
                  <Sun size={16} aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={onToggleSerif}
                aria-pressed={serifReading}
                className="sb-row"
                title={serifReading ? 'Kiểu chữ đọc: Serif' : 'Kiểu chữ đọc: Sans'}
                aria-label="Đổi kiểu chữ Serif / Sans"
              >
                <Type size={16} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </aside>

      <header className="top-crumb" aria-label="Thanh tiêu đề">
        <div key={breadcrumbTitle} className="crumb-left ash-crumb-enter">
          <SectionIcon section={activeSection} size={16} />
          <span className="truncate">{breadcrumbTitle}</span>
          {breadcrumbSub && (
            <>
              <span style={{ color: 'var(--text-muted)' }}>·</span>
              <span className="truncate font-normal" style={{ color: 'var(--text-secondary)' }}>
                {breadcrumbSub}
              </span>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <button
            type="button"
            disabled={commandPaletteLocked}
            onClick={onOpenCommandPalette}
            className="ghost-btn disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Mở bảng lệnh nhanh"
          >
            <Search size={14} aria-hidden="true" />
            <span className="keycap">Ctrl+K</span>
          </button>
          {/* Tab Đồng bộ hiển thị trạng thái trực tiếp. Đọc lại khi rời tab. */}
          {!syncPanelOpen && <SyncStatusPill />}
        </div>
      </header>

      <header
        className={`mobile-topbar ${hideMobileChrome ? 'is-hidden' : ''}`}
        aria-label="Thanh tiêu đề di động"
        aria-hidden={hideMobileChrome || undefined}
        inert={hideMobileChrome ? true : undefined}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 pl-1">
          <SectionIcon section={activeSection} size={16} />
          <div className="min-w-0">
            <div className="truncate text-sm font-medium">{breadcrumbTitle}</div>
            {breadcrumbSub && (
              <div className="truncate text-xs" style={{ color: 'var(--text-muted)' }}>
                {breadcrumbSub}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={commandPaletteLocked}
            onClick={() => onSelectSection('settings')}
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border disabled:cursor-not-allowed disabled:opacity-40"
            style={{
              backgroundColor:
                activeSection === 'settings' ? 'var(--accent-soft)' : 'var(--bg-card)',
              borderColor:
                activeSection === 'settings' ? 'var(--border-strong)' : 'var(--border)',
              color:
                activeSection === 'settings' ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
            aria-label="Cài đặt"
            aria-current={activeSection === 'settings' ? 'page' : undefined}
          >
            <Settings size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={commandPaletteLocked}
            onClick={onOpenCommandPalette}
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border disabled:cursor-not-allowed disabled:opacity-40"
            style={{
              backgroundColor: 'var(--bg-card)',
              borderColor: 'var(--border)',
              color: 'var(--text-secondary)',
            }}
            aria-label="Tìm nhanh"
          >
            <Search size={18} aria-hidden="true" />
          </button>

        </div>
      </header>

      <main className={`main-stage ${hideMobileChrome ? 'pb-4 md:pb-0' : 'pb-24 md:pb-0'}`}>
        <div key={activeSection} className="ash-view-stage">
          {children}
        </div>
      </main>

      <nav
        className={`floating-pill ${hideMobileChrome ? 'is-hidden' : ''}`}
        aria-label="Điều hướng di động 4 trụ cột"
        aria-hidden={hideMobileChrome || undefined}
        inert={hideMobileChrome ? true : undefined}
      >
        <button
          type="button"
          disabled={commandPaletteLocked && activeSection !== 'dashboard'}
          aria-disabled={(commandPaletteLocked && activeSection !== 'dashboard') || undefined}
          onClick={() => onSelectSection('dashboard')}
          className="pill-tab min-h-12 disabled:cursor-not-allowed disabled:opacity-45"
          aria-current={activeSection === 'dashboard' ? 'page' : undefined}
        >
          <LayoutGrid size={18} aria-hidden="true" />
          <span>Tổng quan</span>
        </button>

        <button
          type="button"
          disabled={commandPaletteLocked && activeSection !== 'workbench'}
          aria-disabled={(commandPaletteLocked && activeSection !== 'workbench') || undefined}
          onClick={() => onSelectSection('workbench')}
          className="pill-tab min-h-12 disabled:cursor-not-allowed disabled:opacity-45"
          aria-current={activeSection === 'workbench' ? 'page' : undefined}
        >
          <Stethoscope size={18} aria-hidden="true" />
          <span>Học</span>
        </button>

        <button
          type="button"
          disabled={commandPaletteLocked && activeSection !== 'library'}
          aria-disabled={(commandPaletteLocked && activeSection !== 'library') || undefined}
          onClick={() => onSelectSection('library')}
          className="pill-tab min-h-12 disabled:cursor-not-allowed disabled:opacity-45"
          aria-current={activeSection === 'library' ? 'page' : undefined}
        >
          <BookOpen size={18} aria-hidden="true" />
          <span>Thư viện</span>
        </button>

        <button
          type="button"
          disabled={commandPaletteLocked && activeSection !== 'flashcards'}
          aria-disabled={(commandPaletteLocked && activeSection !== 'flashcards') || undefined}
          onClick={() => onSelectSection('flashcards')}
          className="pill-tab min-h-12 disabled:cursor-not-allowed disabled:opacity-45"
          aria-current={activeSection === 'flashcards' ? 'page' : undefined}
        >
          <Layers size={18} aria-hidden="true" />
          <span>Thẻ</span>
        </button>
      </nav>
    </div>
  );
}
