import {
  BookOpen,
  Layers,
  LayoutGrid,
  Moon,
  Search,
  Settings,
  Stethoscope,
  Sun,
  Type,
  X,
} from 'lucide-react';
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { ashApi, type FtsSearchHit, type LibraryBook } from '../lib/tauriApi';
import { type AppSection } from './AppShell';

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSection: (section: AppSection) => void;
  onOpenBook: (bookId: string) => void;
  onOpenQuestion: (questionId: number) => void;
  onOpenFlashcard?: (flashcardId: string) => void;
  onToggleTheme: () => void;
  onToggleSerif: () => void;
  theme: 'dark' | 'light';
  serifReading: boolean;
}

interface PaletteItem {
  id: string;
  group: 'Sách PDF' | 'QBank (FTS5)' | 'Thẻ Cloze (FTS5)' | 'Điều hướng' | 'Chế độ';
  title: string;
  subtitle?: string;
  meta: string;
  run: () => void;
}

function foldVietnameseClient(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

export function CommandPalette({
  isOpen,
  onClose,
  onSelectSection,
  onOpenBook,
  onOpenQuestion,
  onOpenFlashcard,
  onToggleTheme,
  onToggleSerif,
  theme,
  serifReading,
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pressedOutsideRef = useRef<boolean>(false);
  const ftsSeqRef = useRef<number>(0);
  const composingRef = useRef<boolean>(false);

  const [query, setQuery] = useState<string>('');
  const [isComposing, setIsComposing] = useState<boolean>(false);
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [ftsHits, setFtsHits] = useState<FtsSearchHit[]>([]);
  const [isLoadingBooks, setIsLoadingBooks] = useState<boolean>(false);
  const [isSearchingFts, setIsSearchingFts] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState<number>(0);

  const setComposingState = (next: boolean) => {
    composingRef.current = next;
    setIsComposing(next);
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (isOpen) {
      setComposingState(false);
      setQuery('');
      setFtsHits([]);
      setSearchError(null);
      setActiveIndex(0);
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    } else {
      setComposingState(false);
      if (dialog.open) {
        if (typeof dialog.close === 'function') {
          dialog.close();
        } else {
          dialog.removeAttribute('open');
        }
      }
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    let cancelled = false;
    setIsLoadingBooks(true);
    ashApi
      .libraryListBooks()
      .then((list) => {
        if (!cancelled) {
          setBooks(list);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSearchError(String(err));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingBooks(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const trimmed = query.trim();
    if (!trimmed) {
      ftsSeqRef.current += 1;
      setFtsHits([]);
      setIsSearchingFts(false);
      setSearchError(null);
      return;
    }

    const reqSeq = ++ftsSeqRef.current;
    setIsSearchingFts(true);
    setSearchError(null);

    const timer = window.setTimeout(() => {
      ashApi
        .qbankSearchFts(trimmed, null, 20)
        .then((hits) => {
          if (reqSeq === ftsSeqRef.current) {
            setFtsHits(hits);
            setIsSearchingFts(false);
          }
        })
        .catch((err) => {
          if (reqSeq === ftsSeqRef.current) {
            setSearchError(String(err));
            setIsSearchingFts(false);
          }
        });
    }, 120);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isOpen, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const trimmed = query.trim();
    const foldedQuery = foldVietnameseClient(trimmed);
    const result: PaletteItem[] = [];

    const matchedBookIds = new Set<string>();
    for (const book of books) {
      const searchable = foldVietnameseClient(
        `${book.title} ${book.authors} ${book.citationAliases.join(' ')}`,
      );
      if (!foldedQuery || searchable.includes(foldedQuery)) {
        matchedBookIds.add(book.id);
        result.push({
          id: `book:${book.id}`,
          group: 'Sách PDF',
          title: book.title,
          subtitle: book.authors || undefined,
          meta: `${book.pageCount} trang`,
          run: () => onOpenBook(book.id),
        });
      }
    }

    for (const hit of ftsHits) {
      if (hit.entity_kind === 'library_book') {
        if (!matchedBookIds.has(hit.entity_id)) {
          matchedBookIds.add(hit.entity_id);
          const knownBook = books.find((b) => b.id === hit.entity_id);
          result.push({
            id: `fts-book:${hit.entity_id}`,
            group: 'Sách PDF',
            title: hit.title_nfc || knownBook?.title || hit.entity_id,
            subtitle: hit.snippet || knownBook?.authors || undefined,
            meta: knownBook ? `${knownBook.pageCount} trang` : 'FTS5',
            run: () => onOpenBook(hit.entity_id),
          });
        }
        continue;
      }

      if (hit.entity_kind === 'qbank_question') {
        const questionId = Number.parseInt(hit.entity_id, 10);
        if (Number.isFinite(questionId) && questionId > 0) {
          result.push({
            id: `qbank:${hit.entity_id}`,
            group: 'QBank (FTS5)',
            title: hit.title_nfc || `Câu hỏi #${questionId}`,
            subtitle: hit.snippet || undefined,
            meta: `#${questionId}`,
            run: () => onOpenQuestion(questionId),
          });
        }
        continue;
      }

      if (hit.entity_kind === 'flashcard') {
        result.push({
          id: `flashcard:${hit.entity_id}`,
          group: 'Thẻ Cloze (FTS5)',
          title: hit.title_nfc || 'Thẻ ghi nhớ',
          subtitle: hit.snippet || undefined,
          meta: 'Thẻ',
          run: () =>
            onOpenFlashcard ? onOpenFlashcard(hit.entity_id) : onSelectSection('flashcards'),
        });
      }
    }

    const staticItems: PaletteItem[] = [
      {
        id: 'nav:dashboard',
        group: 'Điều hướng',
        title: 'Tổng quan Học tập & Tiến độ',
        subtitle: 'Hàng đợi FSRS-5, chuỗi ngày học và phân tích module',
        meta: 'Tổng quan',
        run: () => onSelectSection('dashboard'),
      },
      {
        id: 'nav:workbench',
        group: 'Điều hướng',
        title: 'Bàn học Lâm sàng (Tutor / Exam)',
        subtitle: 'Làm câu hỏi, ca tuần tự, Bedside Vitals & Split PDF',
        meta: 'Bàn học',
        run: () => onSelectSection('workbench'),
      },
      {
        id: 'nav:library',
        group: 'Điều hướng',
        title: 'Thư viện PDF thuần',
        subtitle: 'Mở tủ sách, đọc đa trang và ghi chú lề',
        meta: 'Thư viện',
        run: () => onSelectSection('library'),
      },
      {
        id: 'nav:flashcards',
        group: 'Điều hướng',
        title: 'Bộ thẻ Cloze & FSRS-5',
        subtitle: 'Ôn tập thẻ Cloze/Basic, gắn ảnh và vuốt 4 hướng',
        meta: 'Thẻ',
        run: () => onSelectSection('flashcards'),
      },
      {
        id: 'nav:settings',
        group: 'Điều hướng',
        title: 'Cài đặt, Nhập GMHS v1 & Sao lưu',
        subtitle: 'Quản lý dữ liệu, FTS5, sao lưu và đồng bộ Google Drive',
        meta: 'Cài đặt',
        run: () => onSelectSection('settings'),
      },
      {
        id: 'mode:theme',
        group: 'Chế độ',
        title:
          theme === 'dark'
            ? 'Chuyển sang Giao diện Sáng (Warm Archival Ivory)'
            : 'Chuyển sang Giao diện Tối (Matte Obsidian)',
        meta: theme === 'dark' ? 'Tối' : 'Sáng',
        run: onToggleTheme,
      },
      {
        id: 'mode:serif',
        group: 'Chế độ',
        title: serifReading ? 'Chuyển kiểu chữ đọc sang Sans' : 'Chuyển kiểu chữ đọc sang Serif',
        meta: serifReading ? 'Serif' : 'Sans',
        run: onToggleSerif,
      },
    ];

    for (const item of staticItems) {
      if (!foldedQuery) {
        result.push(item);
      } else {
        const haystack = foldVietnameseClient(`${item.title} ${item.subtitle ?? ''} ${item.meta}`);
        if (haystack.includes(foldedQuery)) {
          result.push(item);
        }
      }
    }

    return result;
  }, [
    books,
    ftsHits,
    query,
    theme,
    serifReading,
    onOpenBook,
    onOpenQuestion,
    onOpenFlashcard,
    onSelectSection,
    onToggleTheme,
    onToggleSerif,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [items.length, query]);

  const executeItem = (item: PaletteItem | undefined) => {
    if (!item) {
      return;
    }
    item.run();
    onClose();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (composingRef.current || isComposing || event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === 'ArrowDown') {
      if (items.length === 0) return;
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % items.length);
    } else if (event.key === 'ArrowUp') {
      if (items.length === 0) return;
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
    } else if (event.key === 'Enter') {
      if (items.length === 0) return;
      event.preventDefault();
      executeItem(items[activeIndex] ?? items[0]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  const isOutsideDialog = (clientX: number, clientY: number): boolean => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    );
  };

  return (
    <dialog
      ref={dialogRef}
      className="cmd-dialog"
      aria-labelledby="cmdDialogTitle"
      onCancel={(event) => {
        if (composingRef.current || isComposing) {
          event.preventDefault();
          return;
        }
        event.preventDefault();
        onClose();
      }}
      onClose={() => {
        if (isOpen) {
          onClose();
        }
      }}
      onPointerDown={(event) => {
        pressedOutsideRef.current = isOutsideDialog(event.clientX, event.clientY);
      }}
      onPointerUp={(event) => {
        if (pressedOutsideRef.current && isOutsideDialog(event.clientX, event.clientY)) {
          onClose();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div
        className="flex items-center gap-3 border-b px-4 py-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <Search size={16} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
        <input
          ref={inputRef}
          id="cmdSearchInput"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onCompositionStart={() => setComposingState(true)}
          onCompositionEnd={() => setComposingState(false)}
          onKeyDown={handleKeyDown}
          placeholder="Tìm sách PDF, câu hỏi QBank, thẻ Cloze (FTS5) hoặc lệnh nhanh..."
          aria-labelledby="cmdDialogTitle"
          className="min-h-11 min-w-0 flex-1 bg-transparent text-sm outline-none"
          style={{ color: 'var(--text-primary)' }}
        />
        <span id="cmdDialogTitle" className="sr-only">
          Bảng lệnh tìm nhanh
        </span>
        <button
          type="button"
          onClick={onClose}
          className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-lg border text-xs font-medium md:min-h-9 md:min-w-9"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--bg-raised)',
            color: 'var(--text-muted)',
          }}
          aria-label="Đóng bảng lệnh nhanh"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div
        className="flex items-center justify-between border-b px-4 py-1.5 text-xs"
        style={{
          borderColor: 'var(--border)',
          color: 'var(--text-muted)',
          backgroundColor: 'var(--bg-recessed)',
        }}
      >
        <span>
          {isLoadingBooks || isSearchingFts
            ? 'Đang tìm đồng thời thư viện PDF và FTS5...'
            : `${items.length} kết quả`}
        </span>
        <span className="tabular-nums font-mono">
          {isComposing ? 'Đang gõ IME' : 'Enter để mở · Esc để đóng'}
        </span>
      </div>

      {searchError && (
        <div
          className="border-b px-4 py-2 text-xs"
          style={{ borderColor: 'var(--border)', color: 'var(--danger)' }}
        >
          {searchError}
        </div>
      )}

      <div className="cmd-list" role="listbox" aria-label="Kết quả tìm nhanh">
        {items.length > 0 ? (
          items.map((item, idx) => {
            const isSelected = idx === activeIndex;
            const icon =
              item.group === 'Sách PDF' ? (
                <BookOpen size={15} style={{ color: 'var(--accent)' }} aria-hidden="true" />
              ) : item.group === 'QBank (FTS5)' ? (
                <Stethoscope size={15} style={{ color: 'var(--info)' }} aria-hidden="true" />
              ) : item.group === 'Thẻ Cloze (FTS5)' ? (
                <Layers size={15} style={{ color: 'var(--accent)' }} aria-hidden="true" />
              ) : item.id === 'nav:dashboard' ? (
                <LayoutGrid size={15} style={{ color: 'var(--accent)' }} aria-hidden="true" />
              ) : item.id === 'mode:theme' ? (
                theme === 'dark' ? (
                  <Moon size={15} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                ) : (
                  <Sun size={15} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
                )
              ) : item.id === 'mode:serif' ? (
                <Type size={15} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
              ) : (
                <Settings size={15} style={{ color: 'var(--text-muted)' }} aria-hidden="true" />
              );

            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => executeItem(item)}
                className={`cmd-row ${isSelected ? 'is-active' : ''}`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span className="mt-0.5 shrink-0">{icon}</span>
                  <div className="min-w-0 flex-1">
                    <div
                      className="truncate text-sm font-medium"
                      style={{ color: 'var(--text-primary)' }}
                    >
                      {item.title}
                    </div>
                    <div
                      className="truncate text-xs"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {item.group}
                      {item.subtitle ? ` · ${item.subtitle}` : ''}
                    </div>
                  </div>
                </div>
                <span className="keycap shrink-0">{item.meta}</span>
              </button>
            );
          })
        ) : (
          <div className="px-4 py-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
            Không tìm thấy sách PDF, câu hỏi QBank, thẻ Cloze hoặc lệnh phù hợp.
          </div>
        )}
      </div>
    </dialog>
  );
}
