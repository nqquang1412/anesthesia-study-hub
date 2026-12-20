import { useModal } from './useModal';
import { useImeSafeFocus } from './useImeSafeFocus';
import { BackLayersInert } from './backStack';
import { readingFontChoice } from './readingFont';
import { desktopHost, useViewportWidth } from './layout';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { SettingsView, type SettingsViewProps } from '../features/settings/SettingsView';
import {
  BookOpen,
  Ellipsis,
  X,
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
import { Children, cloneElement, Fragment, isValidElement, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isEditableTarget, shouldIgnoreGlobalShortcut } from '../lib/keyboard';
import { ashApi, type SyncStatusKind } from '../lib/tauriApi';

export type AppSection = 'workbench' | 'library' | 'flashcards' | 'settings' | 'dashboard' | 'resources';
export type SurfaceMode = 'hybrid' | 'uniform';

export interface AppShellProps {
  activeSection: AppSection;
  onSelectSection: (s: AppSection) => void;
  onOpenTopbarSettings?: () => void;
  settingsOverlay?: { content: ReactNode; onClose: () => void };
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
  title: string;
  subtitle: string;
  meta: string;
  icon: typeof BookOpen;
}

export const PRIMARY_NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'dashboard', label: 'Tổng quan', icon: LayoutGrid,
    title: 'Tổng quan học tập', meta: 'Tổng quan', subtitle: 'Lịch ôn tập và tiến độ theo chuyên đề',
  },
  {
    id: 'workbench', label: 'Bàn học', icon: Stethoscope,
    title: 'Luyện câu hỏi', meta: 'Bàn học', subtitle: 'Luyện tập, thi thử và tra cứu giáo trình',
  },
  {
    id: 'library', label: 'Thư viện PDF', icon: BookOpen,
    title: 'Thư viện PDF', meta: 'Thư viện', subtitle: 'Mở tủ sách, đọc đa trang và ghi chú lề',
  },
  {
    id: 'flashcards', label: 'Thẻ ghi nhớ', icon: Layers,
    title: 'Thẻ ghi nhớ', meta: 'Thẻ', subtitle: 'Tạo thẻ và ôn tập theo lịch',
  },
  {
    id: 'resources', label: 'OSCE & Sổ tay', icon: Workflow,
    title: 'OSCE & Sổ tay', meta: 'Học liệu', subtitle: 'Lưu đồ, công thức, thang điểm và thuốc',
  },
  {
    id: 'settings', label: 'Cài đặt', icon: Settings,
    title: 'Cài đặt & Đồng bộ', meta: 'Cài đặt', subtitle: 'Giao diện đọc, nhập bộ đề, sao lưu và Google Drive',
  },
];

function SectionIcon({ section, size }: { section: AppSection; size: number }) {
  const Icon = PRIMARY_NAV_ITEMS.find(item => item.id === section)!.icon;
  return <Icon size={size} aria-hidden="true" />;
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

function useKeyboardHints() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    // Android có thể nhận chuột hoặc bút trước khi người học gắn bàn phím.
    const fine = !/Android/i.test(navigator.userAgent) && window.matchMedia?.('(pointer: fine)').matches;
    root.dataset.kbd = fine ? '1' : '0';
    let composing = false;
    const start = () => { composing = true; };
    const end = () => { composing = false; };
    const keyDown = (event: KeyboardEvent) => {
      if (event.repeat || !event.key || ['Unidentified', 'Process', 'Dead'].includes(event.key) ||
          shouldIgnoreGlobalShortcut(event, document.activeElement, composing) ||
          (event.target instanceof Element && isEditableTarget(event.target))) return;
      if (root.dataset.kbd !== '1') root.dataset.kbd = '1';
    };
    const pointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'touch') root.dataset.kbd = '0';
    };
    const listeners = new AbortController();
    const capture = { capture: true, signal: listeners.signal };
    window.addEventListener('compositionstart', start, capture);
    window.addEventListener('compositionend', end, capture);
    window.addEventListener('keydown', keyDown, capture);
    window.addEventListener('pointerdown', pointerDown, capture);
    return () => {
      listeners.abort();
      delete root.dataset.kbd;
    };
  }, []);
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

  return (
    <span className="sync-status-pill" data-status={status} role="status">
      {SYNC_LABELS[status]}
    </span>
  );
}

// Khi khôi phục thành công, App chuyển màn và gỡ cả cây Cài đặt trong dialog.
// Chỉ báo kết quả từ callback đã xác nhận, không suy đoán từ thao tác đóng.
function withRestoreNotice(content: ReactNode, notify: () => void): ReactNode {
  return Children.map(content, child => {
    if (isValidElement<{ children: ReactNode }>(child) && child.type === Fragment) {
      return cloneElement(child, {}, withRestoreNotice(child.props.children, notify));
    }
    if (!isValidElement<SettingsViewProps>(child) || child.type !== SettingsView) return child;
    return cloneElement(child, {
      onDataChanged(cause, sessionId) {
        if (cause === 'restore') notify();
        child.props.onDataChanged?.(cause, sessionId);
      },
    });
  });
}

function useSystemBarTone(section: AppSection, covered: boolean, theme: AppShellProps['theme'], mode: SurfaceMode) {
  useLayoutEffect(() => {
    if (!/Android/i.test(navigator.userAgent) || !isTauri()) return;
    const root = document.documentElement;
    const layers = 'dialog[open]:not(.is-docked, .settings-overlay)';
    const readerSelector = '.ash-shell[data-study-focus] .pdf-reader[data-immersive="true"]';
    let previous: Element | null | undefined;
    const sync = () => {
      const overlay = document.querySelector(layers);
      const reader = covered ? null : document.querySelector<HTMLElement>(readerSelector);
      const surface = overlay ?? reader;
      // Mép ngoài các dialog nằm trên nền che tối. Reader có nền riêng,
      // còn thanh tiêu đề Cài đặt và Tổng quan dùng nền trang.
      const surfaceTone = overlay || reader?.dataset.readingTone === 'night' ? 'dark'
        : reader?.dataset.readingTone === 'sepia' ? 'light' : theme;
      if (previous === surface && root.dataset.surfaceTone === surfaceTone) return;
      previous = surface;
      root.dataset.surfaceTone = surfaceTone;
      void invoke('set_system_bar_theme', { theme, surfaceTone }).catch(console.error);
    };
    sync();
    // Reader tải bất đồng bộ. Các dialog con tự gọi showModal/close.
    const observer = new MutationObserver(records => {
      if (previous?.isConnected === false || records.some(record =>
        record.type === 'attributes' || [...record.addedNodes].some(node =>
          node instanceof Element && (node.matches('dialog, .pdf-reader') || node.querySelector('dialog, .pdf-reader')),
        ),
      )) sync();
    });
    observer.observe(document.body, {
      subtree: true, childList: true,
      attributeFilter: ['open', 'data-study-focus', 'data-immersive', 'data-reading-tone'],
    });
    return () => {
      observer.disconnect();
      delete root.dataset.surfaceTone;
    };
  }, [section, covered, theme, mode]);
}

export function AppShell({
  activeSection,
  onSelectSection,
  onOpenTopbarSettings,
  settingsOverlay,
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
  const width = useViewportWidth();
  const font = readingFontChoice(serifReading);
  const [railPreference, setRailPreference] = useState<'open' | 'closed' | null>(null);
  // Xoay ngang không làm mất chế độ tập trung của phiên trên Android.
  const touchHost = !desktopHost();
  const focus = hideMobileChrome && touchHost;
  const desktop = !focus && (!touchHost || width >= 768);
  const tabletPortraitNav = !desktop && width >= 600 && width < 768;
  const touchTabletLandscape = desktop && touchHost;
  const [showMore, setShowMore] = useState(false);
  const canOpenMore = !desktop && !tabletPortraitNav && !hideMobileChrome && !commandPaletteLocked;
  const moreDialog = useModal(showMore && canOpenMore);
  const covered = !!settingsOverlay;
  const [restoreNotice, setRestoreNotice] = useState(false);
  useEffect(() => {
    if (!restoreNotice) return;
    const timer = window.setTimeout(() => setRestoreNotice(false), 8000);
    return () => window.clearTimeout(timer);
  }, [restoreNotice]);
  const settingsDialog = useModal(covered, settingsOverlay?.onClose);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const focusAfterMore = useRef(false);
  const previousSection = useRef(activeSection);
  const navigate = (section: AppSection) => {
    if (showMore) {
      focusAfterMore.current = true;
      setShowMore(false);
    } else {
      // Bấm lại mục hiện tại không làm đổi activeSection.
      main.current?.focus({ preventScroll: true });
    }
    onSelectSection(section);
  };
  useLayoutEffect(() => {
    const fromNav = previousSection.current !== activeSection &&
      document.activeElement?.closest('.sb-nav, .floating-pill');
    previousSection.current = activeSection;
    if (!showMore && (focusAfterMore.current || fromNav)) {
      focusAfterMore.current = false;
      if (!covered && !document.querySelector('dialog[open]:not(.is-docked)')) {
        main.current?.focus({ preventScroll: true });
      }
    }
  }, [activeSection, covered, showMore]);
  const wasCovered = useRef(false);
  useLayoutEffect(() => {
    if (wasCovered.current && !covered && !document.querySelector('dialog[open]:not(.is-docked)')) {
      // Nhập một PDF có thể đã mở Reader và ẩn topbar trong lúc chờ.
      const trigger = settingsButton.current;
      const target = trigger && !trigger.closest('[inert]') && !desktop ? trigger : main.current;
      target?.focus({ preventScroll: true });
    }
    wasCovered.current = covered;
  }, [covered, desktop]);

  useEffect(() => {
    if (!canOpenMore) setShowMore(false);
  }, [canOpenMore]);

  const sidebarCollapsed = desktop && (width < 640 || (railPreference
    ? railPreference === 'closed'
    : autoCollapseSidebar || touchTabletLandscape || width < 960));
  const navBtnRefs = useRef<Partial<Record<AppSection, HTMLButtonElement | null>>>({});
  const [navIndicator, setNavIndicator] = useState<{ top: number; height: number } | null>(null);

  useImeSafeFocus();
  useSystemBarTone(activeSection, covered, theme, surfaceMode);
  useKeyboardHints();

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

  return (<>
    <div
      inert={covered || undefined}
      aria-hidden={covered || undefined}
      data-desktop={desktop || undefined}
      data-android-touch={touchHost || undefined}
      data-study-focus={focus || undefined}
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
              onClick={() => setRailPreference('closed')}
              className="sb-collapse-btn"
              title="Thu gọn thanh bên"
              aria-label="Thu gọn thanh bên"
            >
              <PanelLeftClose size={15} aria-hidden="true" />
            </button>
          )}
        </div>

        {sidebarCollapsed && width >= 640 && (
          <button type="button" onClick={() => setRailPreference('open')}
            className="sb-collapse-btn" title="Mở rộng thanh bên" aria-label="Mở rộng thanh bên">
            <PanelLeftOpen size={16} aria-hidden="true" />
          </button>
        )}

        <div className="sb-divider" />

        <nav className={`sb-nav ${navIndicator ? 'has-indicator' : ''}`} aria-label="Điều hướng chính">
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
                onClick={() => navigate(item.id)}
                aria-keyshortcuts={isNavLocked ? undefined : `Alt+${idx + 1}`}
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
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onToggleTheme}
                className="ghost-btn flex-auto justify-center"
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
                className={`ghost-btn flex-auto justify-center ${serifReading ? 'is-active' : ''}`}
                title={font.action}
                aria-label={`Phông chữ đọc: ${font.current}. ${font.action}`}
              >
                <Type size={14} aria-hidden="true" />
                <span>{font.current}</span>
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
                className="sb-row"
                title={font.action}
                aria-label={`Phông chữ đọc: ${font.current}. ${font.action}`}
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
            className="ghost-btn sb-search disabled:cursor-not-allowed disabled:opacity-40"
            title="Tìm nhanh (Ctrl+K)" aria-keyshortcuts="Control+k" aria-label="Mở bảng lệnh nhanh"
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
          {!tabletPortraitNav && (
            <button
              type="button"
              disabled={commandPaletteLocked}
              ref={settingsButton}
              aria-haspopup={onOpenTopbarSettings && activeSection !== 'settings' ? 'dialog' : undefined}
              onClick={() => onOpenTopbarSettings
                ? onOpenTopbarSettings()
                : navigate('settings')}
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
          )}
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
            title="Tìm nhanh (Ctrl+K)"
            aria-keyshortcuts="Control+k"
          >
            <Search size={18} aria-hidden="true" />
          </button>

        </div>
      </header>

      <main ref={main} tabIndex={-1} className={`main-stage${focus ? ' mobile-focus' : ''}`}>
        <div className="ash-view-stage">
          <BackLayersInert.Provider value={covered}>{children}</BackLayersInert.Provider>
        </div>
      </main>

      <nav
        data-tablet-tabs={tabletPortraitNav ? '6' : undefined}
        className={`floating-pill ${hideMobileChrome ? 'is-hidden' : ''}`}
        aria-label="Điều hướng di động"
        aria-hidden={hideMobileChrome || undefined}
        inert={hideMobileChrome ? true : undefined}
      >
        {(tabletPortraitNav ? PRIMARY_NAV_ITEMS : PRIMARY_NAV_ITEMS.slice(0, 4)).map(({ id, icon: Icon, label }, index) => (
          <button
            key={id}
            type="button"
            disabled={commandPaletteLocked && activeSection !== id}
            onClick={() => navigate(id)}
            title={commandPaletteLocked ? label : `${label} (Alt+${index + 1})`}
            aria-keyshortcuts={commandPaletteLocked ? undefined : `Alt+${index + 1}`}
            className="pill-tab min-h-12 disabled:cursor-not-allowed disabled:opacity-45"
            aria-current={activeSection === id ? 'page' : undefined}
          >
            <Icon size={18} aria-hidden="true" />
            <span>
              {(tabletPortraitNav
                ? ['Tổng quan', 'Bàn học', 'Thư viện', 'Thẻ', 'OSCE', 'Cài đặt']
                : ['Tổng quan', 'Học', 'Thư viện', 'Thẻ'])[index]}
            </span>
          </button>
        ))}
        {!tabletPortraitNav && (
          <button type="button" className="pill-tab min-h-12" aria-haspopup="dialog"
            disabled={commandPaletteLocked} aria-expanded={showMore && canOpenMore}
            aria-current={activeSection === 'resources' || activeSection === 'settings' ? 'page' : undefined}
            onClick={() => setShowMore(true)}>
            <Ellipsis size={18} aria-hidden="true" />
            <span>Thêm</span>
          </button>
        )}
      </nav>

      {showMore && canOpenMore && (
        <dialog className="study-tools mobile-destinations" ref={moreDialog} aria-label="Thêm mục điều hướng"
          onCancel={event => { event.preventDefault(); setShowMore(false); }}>
          <header>
            <strong>Thêm</strong>
            <button type="button" className="ghost-btn" aria-label="Đóng điều hướng"
              onClick={() => setShowMore(false)}><X size={18} aria-hidden="true" /></button>
          </header>
          <div>
            {PRIMARY_NAV_ITEMS.slice(4).map(({ id, label, icon: Icon }, index) => (
              <button type="button" key={id} className="ghost-btn" data-initial-focus={index === 0 || undefined}
                aria-current={activeSection === id ? 'page' : undefined}
                onClick={() => navigate(id)}>
                <Icon size={18} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </dialog>
      )}
    </div>
    {settingsOverlay && (
      <dialog ref={settingsDialog} aria-modal="true" aria-labelledby="settings-title"
        className="settings-overlay fixed inset-x-0 m-0 w-full max-w-none max-h-none overflow-y-auto overscroll-contain border-0 p-0"
        style={{
          top: 'var(--visible-top, 0px)', height: 'var(--visible-height, 100dvh)',
          background: 'var(--bg-page)', color: 'var(--text-primary)',
          paddingBottom: 'max(var(--dock-inset, 0px), 20px)',
        }}>
        <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b px-4"
          style={{ background: 'var(--bg-page)', borderColor: 'var(--border)',
            paddingTop: 'max(var(--status-inset), 32px)' }}>
          <h1 id="settings-title" className="m-0 text-base font-semibold">Cài đặt</h1>
          <button type="button" data-initial-focus aria-label="Đóng Cài đặt"
            className="ghost-btn min-h-12 min-w-12 justify-center" onClick={settingsOverlay.onClose}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        {withRestoreNotice(settingsOverlay.content, () => setRestoreNotice(true))}
      </dialog>
    )}
    {restoreNotice && !covered && (
      <div role="status" className="pointer-events-none fixed inset-x-3 z-50 mx-auto w-fit rounded-lg border px-4 py-3 text-sm shadow-md"
        style={{ top: 'calc(var(--visible-top, 0px) + var(--dialog-top))', background: 'var(--bg-card)',
          borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}>
        Đã khôi phục dữ liệu từ bản sao lưu.
      </div>
    )}
  </>);
}
