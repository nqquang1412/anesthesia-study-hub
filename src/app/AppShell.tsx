import { useModal } from './useModal';
import { useImeSafeFocus } from './useImeSafeFocus';
import { BackLayersInert } from './backStack';
import { desktopHost, useViewportWidth } from './layout';
import { LOCKED_TOOLTIP, TopNav, formatNavBadge, navAccessibleName } from './TopNav';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { SettingsView, type SettingsViewProps } from '../features/settings/SettingsView';
import {
  BookOpen,
  X,
  Workflow,
  Layers,
  LayoutGrid,
  Search,
  Settings,
  Stethoscope,
} from 'lucide-react';
import { Children, cloneElement, Fragment, isValidElement, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isEditableTarget, shouldIgnoreGlobalShortcut } from '../lib/keyboard';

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
  commandPaletteLocked?: boolean;
  onOpenCommandPalette: () => void;
  breadcrumbTitle: string;
  breadcrumbSub?: string;
  navBadges?: Partial<Record<AppSection, number>>;
  children: ReactNode;
}

export interface NavItemConfig {
  id: AppSection;
  label: string;
  navLabel: string;
  mobileLabel: string;
  badge?: string;
  title: string;
  subtitle: string;
  meta: string;
  icon: typeof BookOpen;
}

export const PRIMARY_NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'dashboard', label: 'Hôm nay', navLabel: 'Hôm nay', mobileLabel: 'Hôm nay', icon: LayoutGrid,
    title: 'Hôm nay', meta: 'Hôm nay', subtitle: 'Lịch ôn tập và tiến độ theo chuyên đề',
  },
  {
    id: 'workbench', label: 'Bàn học', navLabel: 'Bàn học', mobileLabel: 'Bàn học', icon: Stethoscope,
    title: 'Luyện câu hỏi', meta: 'Bàn học', subtitle: 'Luyện tập, thi thử và tra cứu giáo trình',
  },
  {
    id: 'library', label: 'Thư viện PDF', navLabel: 'Thư viện', mobileLabel: 'Thư viện', icon: BookOpen,
    title: 'Thư viện PDF', meta: 'Thư viện', subtitle: 'Mở tủ sách, đọc đa trang và ghi chú lề',
  },
  {
    id: 'flashcards', label: 'Thẻ ghi nhớ', navLabel: 'Thẻ ghi nhớ', mobileLabel: 'Thẻ', icon: Layers,
    title: 'Thẻ ghi nhớ', meta: 'Thẻ', subtitle: 'Tạo thẻ và ôn tập theo lịch',
  },
  {
    id: 'resources', label: 'OSCE & Sổ tay', navLabel: 'OSCE', mobileLabel: 'OSCE', icon: Workflow,
    title: 'OSCE & Sổ tay', meta: 'Học liệu', subtitle: 'Lưu đồ, công thức, thang điểm và thuốc',
  },
  {
    id: 'settings', label: 'Cài đặt', navLabel: 'Cài đặt', mobileLabel: 'Cài đặt', icon: Settings,
    title: 'Cài đặt & Đồng bộ', meta: 'Cài đặt', subtitle: 'Giao diện đọc, nhập bộ đề, sao lưu và Google Drive',
  },
];

function SectionIcon({ section, size }: { section: AppSection; size: number }) {
  const Icon = PRIMARY_NAV_ITEMS.find(item => item.id === section)!.icon;
  return <Icon size={size} aria-hidden="true" />;
}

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

type RestoreNoticeKind = 'restore' | 'driveReset';

// Khi khôi phục hoặc tải lại từ Drive thành công, App dựng lại các màn nền.
// Chỉ báo kết quả từ callback đã xác nhận, không suy đoán từ thao tác đóng.
function withRestoreNotice(content: ReactNode, notify: (kind: RestoreNoticeKind) => void): ReactNode {
  return Children.map(content, child => {
    if (isValidElement<{ children: ReactNode }>(child) && child.type === Fragment) {
      return cloneElement(child, {}, withRestoreNotice(child.props.children, notify));
    }
    if (!isValidElement<SettingsViewProps>(child) || child.type !== SettingsView) return child;
    return cloneElement(child, {
      onDataChanged(cause, sessionId) {
        if (cause === 'restore' || cause === 'driveReset') notify(cause);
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
      // còn thanh điều hướng và Cài đặt dùng nền trang (--bg-page).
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
  commandPaletteLocked = false,
  onOpenCommandPalette,
  breadcrumbTitle,
  breadcrumbSub,
  navBadges,
  children,
}: AppShellProps) {
  const width = useViewportWidth();
  // Xoay ngang không làm mất chế độ tập trung của phiên trên Android.
  const touchHost = !desktopHost();
  const focus = hideMobileChrome && touchHost;
  const desktop = !focus && (!touchHost || width >= 768);
  const narrowWindows = !touchHost && width < 768;
  const covered = !!settingsOverlay;
  const [restoreNotice, setRestoreNotice] = useState<RestoreNoticeKind | null>(null);
  useEffect(() => {
    if (!restoreNotice) return;
    const timer = window.setTimeout(() => setRestoreNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [restoreNotice]);
  const settingsDialog = useModal(covered, settingsOverlay?.onClose);
  const settingsButton = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const previousSection = useRef(activeSection);
  const navigate = (section: AppSection) => {
    // Bấm lại mục hiện tại không làm đổi activeSection.
    main.current?.focus({ preventScroll: true });
    onSelectSection(section);
  };
  useLayoutEffect(() => {
    const fromNav = previousSection.current !== activeSection &&
      document.activeElement?.closest('.top-nav, .floating-pill');
    previousSection.current = activeSection;
    if (fromNav && !covered && !document.querySelector('dialog[open]:not(.is-docked)')) {
      main.current?.focus({ preventScroll: true });
    }
  }, [activeSection, covered]);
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

  useImeSafeFocus();
  useSystemBarTone(activeSection, covered, theme, surfaceMode);
  useKeyboardHints();

  return (<>
    <div
      inert={covered || undefined}
      aria-hidden={covered || undefined}
      data-desktop={desktop || undefined}
      data-android-touch={touchHost || undefined}
      data-study-focus={focus || undefined}
      data-theme={theme}
      data-surface-mode={surfaceMode}
      className={`ash-shell ${serifReading ? 'reading-serif' : ''}`}
    >
      <TopNav
        items={PRIMARY_NAV_ITEMS}
        activeSection={activeSection}
        onNavigate={navigate}
        desktop={desktop}
        narrowWindows={narrowWindows}
        theme={theme}
        onToggleTheme={onToggleTheme}
        serifReading={serifReading}
        onToggleSerif={onToggleSerif}
        syncPanelOpen={syncPanelOpen}
        commandPaletteLocked={commandPaletteLocked}
        onOpenCommandPalette={onOpenCommandPalette}
        breadcrumbSub={breadcrumbSub}
        navBadges={navBadges}
      />

      <header
        className={`mobile-topbar ${hideMobileChrome ? 'is-hidden' : ''}`}
        aria-label="Thanh tiêu đề di động"
        aria-hidden={hideMobileChrome || undefined}
        inert={hideMobileChrome ? true : undefined}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 pl-1">
          {activeSection === 'dashboard' ? (
            <span className="mobile-topbar-brand text-xl">ASH</span>
          ) : (
            <>
              <SectionIcon section={activeSection} size={16} />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{breadcrumbTitle}</div>
                {breadcrumbSub && (
                  <div className="mobile-topbar-sub truncate text-xs">
                    {breadcrumbSub}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            disabled={commandPaletteLocked}
            aria-disabled={commandPaletteLocked || undefined}
            ref={settingsButton}
            aria-haspopup={onOpenTopbarSettings && activeSection !== 'settings' ? 'dialog' : undefined}
            onClick={() => onOpenTopbarSettings
              ? onOpenTopbarSettings()
              : navigate('settings')}
            className="mobile-topbar-btn inline-flex min-h-touch min-w-12 items-center justify-center rounded-lg border disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Cài đặt"
            title={commandPaletteLocked ? LOCKED_TOOLTIP : 'Cài đặt'}
            aria-current={activeSection === 'settings' ? 'page' : undefined}
          >
            <Settings size={18} aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={commandPaletteLocked}
            aria-disabled={commandPaletteLocked || undefined}
            onClick={onOpenCommandPalette}
            className="mobile-topbar-btn inline-flex min-h-touch min-w-12 items-center justify-center rounded-lg border disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Tìm nhanh"
            title={commandPaletteLocked ? LOCKED_TOOLTIP : 'Tìm nhanh (Ctrl+K)'}
            aria-keyshortcuts={commandPaletteLocked ? undefined : 'Control+k'}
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
        className={`floating-pill ${hideMobileChrome ? 'is-hidden' : ''}`}
        aria-label="Điều hướng di động"
        aria-hidden={hideMobileChrome || undefined}
        inert={hideMobileChrome ? true : undefined}
      >
        {PRIMARY_NAV_ITEMS.slice(0, 5).map(({ id, icon: Icon, label, mobileLabel, badge }, index) => {
          const isNavLocked = commandPaletteLocked && activeSection !== id;
          const { display: badgeDisplay, full: badgeFull } = formatNavBadge(navBadges?.[id], badge);
          const accessibleName = navAccessibleName(label, badgeFull);
          return (
            <button
              key={id}
              type="button"
              disabled={isNavLocked}
              aria-disabled={isNavLocked || undefined}
              onClick={() => navigate(id)}
              title={isNavLocked ? LOCKED_TOOLTIP : `${accessibleName} (Alt+${index + 1})`}
              aria-label={accessibleName}
              aria-keyshortcuts={isNavLocked ? undefined : `Alt+${index + 1}`}
              className="pill-tab min-h-touch disabled:cursor-not-allowed"
              aria-current={activeSection === id ? 'page' : undefined}
            >
              <span className="pill-tab-icon">
                <Icon size={18} aria-hidden="true" />
                {badgeDisplay && (
                  <span className="pill-tab-badge" aria-hidden="true">
                    {badgeDisplay}
                  </span>
                )}
              </span>
              <span className="pill-tab-label">{mobileLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
    {settingsOverlay && (
      <dialog ref={settingsDialog} aria-modal="true" aria-labelledby="settings-title"
        className="settings-overlay fixed inset-x-0 m-0 w-full max-w-none max-h-none overflow-y-auto overscroll-contain border-0 p-0"
        style={{
          top: 'var(--visible-top, 0px)', height: 'var(--visible-height, 100dvh)',
          background: 'var(--bg-page)', color: 'var(--text-primary)',
          paddingBottom: 'max(var(--dock-inset, 0px), 20px)',
        }}>
        <header className="sticky top-0 z-(--z-overlay) flex items-center justify-between gap-2 border-b px-4"
          style={{ background: 'var(--bg-page)', borderColor: 'var(--border)',
            paddingTop: 'max(var(--status-inset), 32px)' }}>
          <h1 id="settings-title" className="m-0 text-base font-semibold">Cài đặt</h1>
          <button type="button" data-initial-focus aria-label="Đóng Cài đặt"
            className="ghost-btn min-h-touch min-w-12 justify-center" onClick={settingsOverlay.onClose}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        {withRestoreNotice(settingsOverlay.content, kind => setRestoreNotice(kind))}
      </dialog>
    )}
    {restoreNotice && !covered && (
      <div role="status" className="pointer-events-none fixed inset-x-3 z-(--z-front) mx-auto w-fit rounded-lg border px-4 py-3 text-sm shadow-md"
        style={{ top: 'calc(var(--visible-top, 0px) + var(--dialog-top))', background: 'var(--bg-card)',
          borderColor: 'var(--border-strong)', color: 'var(--text-primary)' }}>
        {restoreNotice === 'driveReset'
          ? 'Đã tải lại dữ liệu từ Google Drive.'
          : 'Đã khôi phục dữ liệu từ bản sao lưu.'}
      </div>
    )}
  </>);
}
