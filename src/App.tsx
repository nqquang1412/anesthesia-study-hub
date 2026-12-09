import { BookOpen, Layers, LayoutGrid, Settings, Stethoscope } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppShell, type AppSection } from './app/AppShell';
import { CommandPalette } from './app/CommandPalette';
import { type LibraryJumpTarget, LibraryView } from './features/library/LibraryView';
import { QBankPreviewView } from './features/qbank-preview/QBankPreviewView';
import { SettingsView } from './features/settings/SettingsView';
import { isGlobalChordShortcut, shouldIgnoreGlobalShortcut } from './lib/keyboard';
import { type LibraryBook } from './lib/tauriApi';

function getInitialTheme(): 'dark' | 'light' {
  if (typeof document !== 'undefined') {
    const meta = document
      .querySelector('meta[name="color-scheme"]')
      ?.getAttribute('content');
    if (meta === 'light' || meta === 'dark') {
      return meta;
    }
  }
  try {
    const saved = localStorage.getItem('ash-color-scheme');
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
  } catch {
    // Ignore restricted storage access
  }
  return 'dark';
}

function getInitialSerifReading(): boolean {
  try {
    return localStorage.getItem('ash-reading-serif') === 'true';
  } catch {
    return false;
  }
}

export function App() {
  const jumpSeqRef = useRef<number>(0);
  const composingRef = useRef<boolean>(false);

  const [activeSection, setActiveSection] = useState<AppSection>('library');
  const [theme, setTheme] = useState<'dark' | 'light'>(getInitialTheme);
  const [serifReading, setSerifReading] = useState<boolean>(getInitialSerifReading);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [hideMobileChrome, setHideMobileChrome] = useState<boolean>(false);

  const [activeBook, setActiveBook] = useState<LibraryBook | null>(null);
  const [initialBookId, setInitialBookId] = useState<string | null>(null);
  const [libraryMountKey, setLibraryMountKey] = useState<number>(0);
  const [jumpTarget, setJumpTarget] = useState<LibraryJumpTarget | null>(null);
  const [selectedQuestionId, setSelectedQuestionId] = useState<number | null>(null);

  useEffect(() => {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', theme);
    }
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('ash-color-scheme', theme);
    } catch {
      // Ignore storage errors inside restricted environments.
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem('ash-reading-serif', serifReading ? 'true' : 'false');
    } catch {
      // Ignore storage errors inside restricted environments.
    }
  }, [serifReading]);

  useEffect(() => {
    const onCompositionStart = () => {
      composingRef.current = true;
    };
    const onCompositionEnd = () => {
      composingRef.current = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (shouldIgnoreGlobalShortcut(event, document.activeElement, composingRef.current)) {
        return;
      }
      if (isGlobalChordShortcut(event, 'k', composingRef.current)) {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };

    window.addEventListener('compositionstart', onCompositionStart, true);
    window.addEventListener('compositionend', onCompositionEnd, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('compositionstart', onCompositionStart, true);
      window.removeEventListener('compositionend', onCompositionEnd, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const toggleSerifReading = useCallback(() => {
    setSerifReading((prev) => !prev);
  }, []);

  const handleSelectSection = useCallback((nextSection: AppSection) => {
    setActiveSection(nextSection);
    if (nextSection !== 'library') {
      setHideMobileChrome(false);
    }
  }, []);

  const handleOpenBookFromPalette = useCallback((bookId: string) => {
    setJumpTarget(null);
    setInitialBookId(bookId);
    setLibraryMountKey((k) => k + 1);
    setActiveSection('library');
    setHideMobileChrome(false);
  }, []);

  const handleJumpToLibrary = useCallback(
    (bookId: string, pageIndex: number, highlightId?: string | null) => {
      setInitialBookId(bookId);
      setJumpTarget({
        bookId,
        pageIndex,
        highlightId: highlightId ?? null,
        seq: ++jumpSeqRef.current,
      });
      setActiveSection('library');
      setHideMobileChrome(false);
    },
    [],
  );

  const handleOpenQuestionFromPalette = useCallback((questionId: number) => {
    setSelectedQuestionId(questionId);
    setActiveSection('qbank-preview');
    setHideMobileChrome(false);
  }, []);

  let breadcrumbTitle = 'Thư viện PDF';
  let breadcrumbSub: string | undefined = activeBook?.title;

  if (activeSection === 'qbank-preview') {
    breadcrumbTitle = 'QBank Preview';
    breadcrumbSub = 'Tra cứu thuật ngữ cá nhân';
  } else if (activeSection === 'settings') {
    breadcrumbTitle = 'Cài đặt';
    breadcrumbSub = 'GMHS v1 · FTS5 · Sao lưu';
  } else if (activeSection === 'dashboard') {
    breadcrumbTitle = 'Tổng quan';
    breadcrumbSub = 'Lộ trình Slice 3–4';
  } else if (activeSection === 'flashcards') {
    breadcrumbTitle = 'Thẻ Cloze';
    breadcrumbSub = 'Lộ trình Slice 3–4';
  }

  return (
    <AppShell
      activeSection={activeSection}
      onSelectSection={handleSelectSection}
      theme={theme}
      onToggleTheme={toggleTheme}
      serifReading={serifReading}
      onToggleSerif={toggleSerifReading}
      hideMobileChrome={activeSection === 'library' && hideMobileChrome}
      onOpenCommandPalette={() => setPaletteOpen(true)}
      breadcrumbTitle={breadcrumbTitle}
      breadcrumbSub={breadcrumbSub}
    >
      {activeSection === 'library' && (
        <LibraryView
          key={libraryMountKey}
          initialBookId={initialBookId}
          jumpTarget={jumpTarget}
          onActiveBookChange={setActiveBook}
          hideMobileChrome={hideMobileChrome}
          onToggleMobileChrome={() => setHideMobileChrome((prev) => !prev)}
          onSetMobileChromeHidden={setHideMobileChrome}
        />
      )}

      {activeSection === 'qbank-preview' && (
        <QBankPreviewView
          selectedQuestionId={selectedQuestionId}
          onSelectQuestionId={setSelectedQuestionId}
          onJumpToLibrary={handleJumpToLibrary}
          onOpenSettings={() => handleSelectSection('settings')}
          activeLibraryBookId={activeBook?.id ?? null}
        />
      )}

      {activeSection === 'settings' && (
        <SettingsView
          theme={theme}
          onToggleTheme={toggleTheme}
          serifReading={serifReading}
          onToggleSerif={toggleSerifReading}
        />
      )}

      {(activeSection === 'dashboard' || activeSection === 'flashcards') && (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6 md:px-7 md:py-10">
          <section
            className="flex flex-col gap-4 rounded-xl border p-6"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                {activeSection === 'dashboard' ? (
                  <LayoutGrid size={18} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                ) : (
                  <Layers size={18} style={{ color: 'var(--info)' }} aria-hidden="true" />
                )}
                <h1 className="m-0 text-base font-semibold">
                  {activeSection === 'dashboard'
                    ? 'Tổng quan Học tập Lâm sàng'
                    : 'Bộ thẻ Cloze & FSRS-5'}
                </h1>
              </div>
              <span className="keycap">Lộ trình Slice 3–4</span>
            </div>

            <p className="m-0 text-sm leading-6" style={{ color: 'var(--text-secondary)' }}>
              {activeSection === 'dashboard'
                ? 'Bảng tổng quan tiến độ học tập, chuỗi ngày ôn tập và thống kê câu hỏi theo từng chuyên đề đang được hoàn thiện ở Slice 3–4. Trong Slice 2, bạn đã có thể đọc sách giáo khoa PDF thuần, đánh dấu 5 màu và tra cứu thuật ngữ trực tiếp trên câu hỏi QBank.'
                : 'Trình ôn tập thẻ Cloze và Basic theo thuật toán FSRS-5 sẽ kích hoạt ở Slice 4. Các thẻ Cloze và Basic hiện có trong kho SQLite đã được lập chỉ mục vào KnowledgeIndex để tra cứu ngay trong QBank Preview.'}
            </p>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleSelectSection('library')}
                className="primary-btn min-h-12 md:min-h-9"
              >
                <BookOpen size={15} aria-hidden="true" />
                <span>Mở Thư viện PDF</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectSection('qbank-preview')}
                className="secondary-btn min-h-12 md:min-h-9"
              >
                <Stethoscope size={15} aria-hidden="true" />
                <span>Mở QBank Preview</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectSection('settings')}
                className="ghost-btn min-h-12 md:min-h-9"
              >
                <Settings size={15} aria-hidden="true" />
                <span>Cài đặt</span>
              </button>
            </div>
          </section>
        </div>
      )}

      <CommandPalette
        isOpen={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectSection={handleSelectSection}
        onOpenBook={handleOpenBookFromPalette}
        onOpenQuestion={handleOpenQuestionFromPalette}
        onToggleTheme={toggleTheme}
        onToggleSerif={toggleSerifReading}
        theme={theme}
        serifReading={serifReading}
      />
    </AppShell>
  );
}

export default App;
