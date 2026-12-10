import { BookOpen, Layers, LayoutGrid, Settings, Stethoscope } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppShell, type AppSection } from './app/AppShell';
import { CommandPalette } from './app/CommandPalette';
import { FlashcardsView } from './features/flashcards/FlashcardsView';
import { type LibraryJumpTarget, LibraryView } from './features/library/LibraryView';
import { SettingsView } from './features/settings/SettingsView';
import { WorkbenchView } from './features/workbench/WorkbenchView';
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

  const [activeSection, setActiveSection] = useState<AppSection>('workbench');
  const activeSectionRef = useRef<AppSection>(activeSection);
  activeSectionRef.current = activeSection;
  const [theme, setTheme] = useState<'dark' | 'light'>(getInitialTheme);
  const [serifReading, setSerifReading] = useState<boolean>(getInitialSerifReading);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [hideMobileChrome, setHideMobileChrome] = useState<boolean>(false);
  const [isExamFocused, setIsExamFocused] = useState<boolean>(false);
  const isExamFocusedRef = useRef<boolean>(isExamFocused);
  isExamFocusedRef.current = isExamFocused;
  const [workbenchSplitOpen, setWorkbenchSplitOpen] = useState<boolean>(false);

  const [activeBook, setActiveBook] = useState<LibraryBook | null>(null);
  const [initialBookId, setInitialBookId] = useState<string | null>(null);
  const [libraryMountKey, setLibraryMountKey] = useState<number>(0);
  const [jumpTarget, setJumpTarget] = useState<LibraryJumpTarget | null>(null);
  const [selectedQuestionId, setSelectedQuestionId] = useState<number | null>(null);
  const [selectedFlashcardId, setSelectedFlashcardId] = useState<string | null>(null);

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
    if (isExamFocused) {
      setPaletteOpen(false);
    }
  }, [isExamFocused]);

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
        if (isExamFocusedRef.current) {
          return;
        }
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
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    if (nextSection !== 'library') {
      setHideMobileChrome(false);
    }
    if (nextSection !== 'workbench') {
      setIsExamFocused(false);
      setWorkbenchSplitOpen(false);
    }
  }, []);

  const handleOpenBookFromPalette = useCallback((bookId: string) => {
    setJumpTarget(null);
    setInitialBookId(bookId);
    setLibraryMountKey((k) => k + 1);
    setSelectedQuestionId(null);
    setSelectedFlashcardId(null);
    setActiveSection('library');
    setHideMobileChrome(false);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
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
      setSelectedQuestionId(null);
      setSelectedFlashcardId(null);
      setActiveSection('library');
      setHideMobileChrome(false);
      setIsExamFocused(false);
      setWorkbenchSplitOpen(false);
    },
    [],
  );

  const handleOpenQuestionFromPalette = useCallback((questionId: number) => {
    if (activeSectionRef.current === 'workbench' && isExamFocusedRef.current) {
      return;
    }
    setSelectedQuestionId(questionId);
    setSelectedFlashcardId(null);
    if (activeSectionRef.current !== 'workbench') {
      setIsExamFocused(false);
    }
    setActiveSection('workbench');
    setHideMobileChrome(false);
  }, []);

  const handleOpenFlashcardFromPalette = useCallback((flashcardId: string) => {
    setSelectedQuestionId(null);
    setSelectedFlashcardId(flashcardId);
    setActiveSection('flashcards');
    setHideMobileChrome(false);
    setIsExamFocused(false);
    setWorkbenchSplitOpen(false);
  }, []);

  let breadcrumbTitle = 'Bàn học Lâm sàng';
  let breadcrumbSub: string | undefined = 'Tutor / Exam · Bedside Vitals';

  if (activeSection === 'library') {
    breadcrumbTitle = 'Thư viện PDF';
    breadcrumbSub = activeBook?.title;
  } else if (activeSection === 'flashcards') {
    breadcrumbTitle = 'Thẻ Cloze';
    breadcrumbSub = 'FSRS-5 · Ghi nhớ chủ động';
  } else if (activeSection === 'settings') {
    breadcrumbTitle = 'Cài đặt';
    breadcrumbSub = 'GMHS v1 · FTS5 · Sao lưu';
  } else if (activeSection === 'dashboard') {
    breadcrumbTitle = 'Tổng quan';
    breadcrumbSub = 'Lộ trình Slice 4';
  }

  const effectiveHideMobileChrome =
    (activeSection === 'library' && hideMobileChrome) ||
    (activeSection === 'workbench' && isExamFocused);

  return (
    <AppShell
      activeSection={activeSection}
      onSelectSection={handleSelectSection}
      theme={theme}
      onToggleTheme={toggleTheme}
      serifReading={serifReading}
      onToggleSerif={toggleSerifReading}
      hideMobileChrome={effectiveHideMobileChrome}
      autoCollapseSidebar={activeSection === 'workbench' && workbenchSplitOpen}
      commandPaletteLocked={isExamFocused}
      onOpenCommandPalette={() => {
        if (isExamFocusedRef.current) {
          return;
        }
        setPaletteOpen(true);
      }}
      breadcrumbTitle={breadcrumbTitle}
      breadcrumbSub={breadcrumbSub}
    >
      {activeSection === 'workbench' && (
        <WorkbenchView
          selectedQuestionId={selectedQuestionId}
          onSelectQuestionId={setSelectedQuestionId}
          onJumpToLibrary={handleJumpToLibrary}
          onOpenSettings={() => handleSelectSection('settings')}
          activeLibraryBookId={activeBook?.id ?? null}
          onFocusedModeChange={setIsExamFocused}
          onSplitViewChange={setWorkbenchSplitOpen}
        />
      )}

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

      {activeSection === 'flashcards' && (
        <FlashcardsView
          initialCardId={selectedFlashcardId}
          onJumpToQuestion={handleOpenQuestionFromPalette}
          onJumpToLibrary={handleJumpToLibrary}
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

      {activeSection === 'dashboard' && (
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6 md:px-7 md:py-10">
          <section
            className="flex flex-col gap-4 rounded-xl border p-6"
            style={{ backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)' }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <LayoutGrid size={18} style={{ color: 'var(--accent)' }} aria-hidden="true" />
                <h1 className="m-0 text-base font-semibold">Tổng quan Học tập Lâm sàng</h1>
              </div>
              <span className="keycap">Lộ trình Slice 4</span>
            </div>

            <p className="m-0 text-sm leading-6" style={{ color: 'var(--text-secondary)' }}>
              Bảng tổng quan tiến độ học tập, chuỗi ngày ôn tập và biểu đồ phân tích theo từng chuyên đề gây mê hồi sức sẽ được hoàn thiện ở Slice 4. Hiện tại bạn có thể luyện đề trên Bàn học Lâm sàng, đọc sách giáo khoa PDF thuần và ôn tập thẻ Cloze FSRS-5.
            </p>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleSelectSection('workbench')}
                className="primary-btn min-h-12 md:min-h-9"
              >
                <Stethoscope size={15} aria-hidden="true" />
                <span>Mở Bàn học</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectSection('library')}
                className="secondary-btn min-h-12 md:min-h-9"
              >
                <BookOpen size={15} aria-hidden="true" />
                <span>Mở Thư viện PDF</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectSection('flashcards')}
                className="secondary-btn min-h-12 md:min-h-9"
              >
                <Layers size={15} aria-hidden="true" />
                <span>Mở Thẻ Cloze</span>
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
        isOpen={paletteOpen && !isExamFocused}
        onClose={() => setPaletteOpen(false)}
        onSelectSection={handleSelectSection}
        onOpenBook={handleOpenBookFromPalette}
        onOpenQuestion={handleOpenQuestionFromPalette}
        onOpenFlashcard={handleOpenFlashcardFromPalette}
        onToggleTheme={toggleTheme}
        onToggleSerif={toggleSerifReading}
        theme={theme}
        serifReading={serifReading}
      />
    </AppShell>
  );
}

export default App;
