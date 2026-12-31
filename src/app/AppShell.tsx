import { useModal } from '../lib/useModal';
import { useImeSafeFocus } from './useImeSafeFocus';
import { BackLayersInert } from '../lib/backStack';
import { useShellKeys } from './regions';
import { ShortcutsContext, ShortcutsDialog } from './ShortcutsDialog';
import { desktopHost, useLargeTextZoom, useViewportWidth } from '../lib/layout';
import { LOCKED_TOOLTIP, TopNav, formatNavBadge, navAccessibleName } from './TopNav';
import { invoke, isTauri } from '@tauri-apps/api/core';
import {
  BookMarked,
  BookOpen,
  X,
  Workflow,
  Layers,
  LayoutGrid,
  Search,
  Settings,
  Stethoscope,
} from 'lucide-react';
import { Children, cloneElement, Fragment, isValidElement, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isEditableTarget, shouldIgnoreGlobalShortcut } from '../lib/keyboard';

export type AppSection = 'workbench' | 'library' | 'flashcards' | 'settings' | 'dashboard' | 'resources' | 'handbook';
export type SurfaceMode = 'hybrid' | 'uniform';
export type RestoreNoticeKind = 'restore' | 'driveReset';

export interface AppShellProps {
  activeSection: AppSection;
  onSelectSection: (s: AppSection) => void;
  onOpenTopbarSettings?: () => void;
  settingsOverlay?: {
    content: ReactNode | ((notifyRestore: (kind: RestoreNoticeKind) => void) => ReactNode);
    onClose: () => void;
  };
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
  keywords?: string;
  icon: typeof BookOpen;
}

export const PRIMARY_NAV_ITEMS: NavItemConfig[] = [
  {
    id: 'dashboard', label: 'Hôm nay', navLabel: 'Hôm nay', mobileLabel: 'Hôm nay', icon: LayoutGrid,
    title: 'Hôm nay', meta: 'Hôm nay', subtitle: 'Lịch ôn tập và tiến độ theo chuyên đề',
    keywords: 'tổng quan',
  },
  {
    id: 'workbench', label: 'Bàn học', navLabel: 'Bàn học', mobileLabel: 'Học', icon: Stethoscope,
    title: 'Bàn học', meta: 'Bàn học', subtitle: 'Luyện tập, thi thử và tra cứu giáo trình',
    keywords: 'luyện câu hỏi học qbank',
  },
  {
    id: 'library', label: 'Thư viện', navLabel: 'Thư viện', mobileLabel: 'Thư viện', icon: BookOpen,
    title: 'Thư viện', meta: 'Thư viện', subtitle: 'Mở tủ sách, đọc đa trang và ghi chú lề',
    keywords: 'thư viện pdf tủ sách kệ sách',
  },
  {
    id: 'flashcards', label: 'Thẻ ghi nhớ', navLabel: 'Thẻ ghi nhớ', mobileLabel: 'Thẻ', icon: Layers,
    title: 'Thẻ ghi nhớ', meta: 'Thẻ', subtitle: 'Tạo thẻ và ôn tập theo lịch',
  },
  {
    id: 'resources', label: 'OSCE', navLabel: 'OSCE', mobileLabel: 'OSCE', icon: Workflow,
    title: 'OSCE', meta: 'OSCE', subtitle: 'Lưu đồ xử trí cấp cứu và luyện chạy trạm vấn đáp',
    keywords: 'học liệu osce lưu đồ cấp cứu',
  },
  {
    id: 'handbook', label: 'Sổ tay', navLabel: 'Sổ tay', mobileLabel: 'Sổ tay', icon: BookMarked,
    title: 'Sổ tay', meta: 'Sổ tay', subtitle: 'Tra thuốc GMHS, máy tính công thức và thang điểm MDCalc',
    keywords: 'sổ tay tra thuốc công thức thang điểm mdcalc',
  },
  {
    id: 'settings', label: 'Cài đặt', navLabel: 'Cài đặt', mobileLabel: 'Cài đặt', icon: Settings,
    title: 'Cài đặt', meta: 'Cài đặt', subtitle: 'Giao diện đọc, nhập bộ đề, sao lưu và Google Drive',
    keywords: 'cài đặt & đồng bộ học liệu bộ câu hỏi',
  },
];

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

interface RestoreNotifyingProps {
  onDataChanged?: (cause?: string, sessionId?: string | null) => void;
  inDialog?: boolean;
  onRestoreRejected?: unknown;
  onSurfaceModeChange?: unknown;
}

// Khi khôi phục hoặc tải lại từ Drive thành công, App dựng lại các màn nền.
// Chỉ báo kết quả từ callback đã xác nhận, không suy đoán từ thao tác đóng.
function withRestoreNotice(content: ReactNode, notify: (kind: RestoreNoticeKind) => void): ReactNode {
  return Children.map(content, child => {
    if (isValidElement<{ children: ReactNode }>(child) && child.type === Fragment) {
      return cloneElement(child, {}, withRestoreNotice(child.props.children, notify));
    }
    if (
      !isValidElement<RestoreNotifyingProps>(child) ||
      typeof child.type === 'string' ||
      !(
        'inDialog' in child.props ||
        'onRestoreRejected' in child.props ||
        'onDataChanged' in child.props ||
        'onSurfaceModeChange' in child.props
      )
    ) {
      return child;
    }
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
  const tabletPortraitDock = !desktop && width >= 600;
  const narrowWindows = !touchHost && width < 768;
  const covered = !!settingsOverlay;
  const [restoreNotice, setRestoreNotice] = useState<RestoreNoticeKind | null>(null);
  const notifyRestore = useCallback((kind: RestoreNoticeKind) => setRestoreNotice(kind), []);
  useEffect(() => {
    if (!restoreNotice) return;
    const timer = window.setTimeout(() => setRestoreNotice(null), 8000);
    return () => window.clearTimeout(timer);
  }, [restoreNotice]);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  const closeShortcuts = useCallback(() => setShortcutsOpen(false), []);
  useShellKeys(openShortcuts);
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
  useLargeTextZoom();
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
      {!touchHost && (
        <a href="#main" className="skip-link" onClick={event => {
          event.preventDefault();
          main.current?.focus({ preventScroll: true });
        }}>
          Tới nội dung chính
        </a>
      )}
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
        <div className="flex min-w-0 flex-1 items-baseline gap-2 pl-1">
          <span className="mobile-topbar-brand text-headline">ASH</span>
          {activeSection !== 'dashboard' && (
            <>
              <span className="mobile-topbar-sep text-label" aria-hidden="true">/</span>
              <div className="min-w-0">
                <div className="truncate text-body font-medium">{breadcrumbTitle}</div>
                {breadcrumbSub && (
                  <div className="mobile-topbar-sub truncate text-label">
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
            onClick={onOpenCommandPalette}
            className="ash-btn mobile-topbar-btn min-h-touch min-w-12"
            data-variant="ghost"
            data-size="icon"
            aria-label="Tìm nhanh"
            title={commandPaletteLocked ? LOCKED_TOOLTIP : 'Tìm nhanh (Ctrl+K)'}
            aria-keyshortcuts={commandPaletteLocked ? undefined : 'Control+k'}
          >
            <Search size={20} aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={commandPaletteLocked}
            aria-disabled={commandPaletteLocked || undefined}
            ref={settingsButton}
            aria-haspopup={onOpenTopbarSettings && activeSection !== 'settings' ? 'dialog' : undefined}
            onClick={() => onOpenTopbarSettings
              ? onOpenTopbarSettings()
              : navigate('settings')}
            className="ash-btn mobile-topbar-btn min-h-touch min-w-12"
            data-variant="ghost"
            data-size="icon"
            aria-label="Cài đặt"
            title={commandPaletteLocked ? LOCKED_TOOLTIP : 'Cài đặt'}
            aria-current={activeSection === 'settings' ? 'page' : undefined}
          >
            <Settings size={20} aria-hidden="true" />
          </button>
        </div>
      </header>

      <main ref={main} id="main" tabIndex={-1} className={`main-stage${focus ? ' mobile-focus' : ''}`}>
        <div className="ash-view-stage">
          <ShortcutsContext.Provider value={openShortcuts}>
            <BackLayersInert.Provider value={covered}>{children}</BackLayersInert.Provider>
          </ShortcutsContext.Provider>
        </div>
      </main>

      <nav
        className={`floating-pill ${hideMobileChrome ? 'is-hidden' : ''}`}
        data-tabs={tabletPortraitDock ? '6' : '5'}
        aria-label="Điều hướng di động"
        aria-hidden={hideMobileChrome || undefined}
        inert={hideMobileChrome ? true : undefined}
      >
        {PRIMARY_NAV_ITEMS.slice(0, tabletPortraitDock ? 6 : 5).map(({ id, icon: Icon, label, mobileLabel, badge }, index) => {
          const isHandbookSlot = !tabletPortraitDock && id === 'resources' && activeSection === 'handbook';
          const SlotIcon = isHandbookSlot ? BookMarked : Icon;
          const slotLabel = isHandbookSlot ? 'Sổ tay' : label;
          const slotMobileLabel = isHandbookSlot
            ? 'Sổ tay'
            : tabletPortraitDock && id === 'workbench'
              ? label
              : mobileLabel;
          const isActivePill = activeSection === id || isHandbookSlot;
          const isNavLocked = commandPaletteLocked && !isActivePill;
          const { display: badgeDisplay, full: badgeFull } = isHandbookSlot
            ? { display: undefined, full: undefined }
            : formatNavBadge(navBadges?.[id], badge);
          const accessibleName = navAccessibleName(
            slotLabel,
            badgeFull,
            slotMobileLabel,
            badgeDisplay,
          );
          const shortcutIndex = isHandbookSlot ? 6 : index + 1;
          return (
            <button
              key={id}
              type="button"
              disabled={isNavLocked}
              aria-disabled={isNavLocked || undefined}
              onClick={() => navigate(isHandbookSlot ? 'handbook' : id)}
              title={isNavLocked ? LOCKED_TOOLTIP : `${accessibleName} (Alt+${shortcutIndex})`}
              aria-label={accessibleName}
              aria-keyshortcuts={isNavLocked ? undefined : `Alt+${shortcutIndex}`}
              className="pill-tab min-h-touch disabled:cursor-not-allowed"
              aria-current={isActivePill ? 'page' : undefined}
            >
              <span className="pill-tab-label">{slotMobileLabel}</span>
              {badgeDisplay && ' '}
              <span className="pill-tab-icon">
                <SlotIcon size={20} aria-hidden="true" />
                {badgeDisplay && (
                  <span className="pill-tab-badge" aria-hidden="true">
                    {badgeDisplay}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
    {shortcutsOpen && <ShortcutsDialog onClose={closeShortcuts} />}
    {settingsOverlay && (
      <dialog ref={settingsDialog} aria-modal="true" aria-labelledby="settings-title"
        className="settings-overlay fixed inset-x-0 m-0 w-full max-w-none max-h-none overflow-y-auto overscroll-contain border-0 p-0">
        <header className="settings-overlay-head sticky top-0 z-(--z-overlay) flex items-center justify-between gap-2 border-b px-4">
          <h1 id="settings-title" className="m-0 text-title font-semibold">Cài đặt</h1>
          <button type="button" data-initial-focus aria-label="Đóng Cài đặt"
            className="ash-btn min-h-touch min-w-12" data-variant="ghost" data-size="icon" onClick={settingsOverlay.onClose}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        {typeof settingsOverlay.content === 'function'
          ? settingsOverlay.content(notifyRestore)
          : withRestoreNotice(settingsOverlay.content, notifyRestore)}
      </dialog>
    )}
    {restoreNotice && !covered && (
      <div role="status" className="restore-notice-toast pointer-events-none fixed inset-x-3 z-(--z-front) mx-auto w-fit rounded-lg border px-4 py-3 text-body shadow-md">
        {restoreNotice === 'driveReset'
          ? 'Đã tải lại dữ liệu từ Google Drive.'
          : 'Đã khôi phục dữ liệu từ bản sao lưu.'}
      </div>
    )}
  </>);
}
