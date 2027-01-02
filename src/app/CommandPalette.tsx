import {
  type LucideIcon,
  BookOpen,
  Calculator,
  Gauge,
  GitBranch,
  Keyboard,
  Layers,
  Delete,
  Moon,
  Pill,
  Search,
  Stethoscope,
  Sun,
  Type,
  Workflow,
  X,
} from 'lucide-react';
import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ashApi, type FtsSearchHit, type LibraryBook, type ResourceSearchHitDto } from '../lib/tauriApi';
import { CrossBookPanel, CrossBookToolbar, useCrossBook, type OpenPage } from './CrossBookSearch';
import { clipWords } from './excerpt';
import { formatActionErrorVi } from '../lib/restoreErrors';
import { bookEditions } from '../lib/bookEditions';
import { useModal } from '../lib/useModal';
import { requestLeave } from '../components/ConfirmDialog';
import { readingFontChoice } from '../lib/readingFont';
import { hasKeyboard, ShortcutsContext } from './ShortcutsDialog';
import { PRIMARY_NAV_ITEMS, type AppSection } from './AppShell';

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSection: (section: AppSection) => void;
  onOpenPage?: OpenPage;
  onOpenBook: (bookId: string) => void;
  onOpenQuestion: (questionId: number) => void;
  onOpenFlashcard?: (flashcardId: string) => void;
  onOpenResource?: (itemId: string) => void;
  onToggleTheme: () => void;
  onToggleSerif: () => void;
  theme: 'dark' | 'light';
  serifReading: boolean;
  strictExam?: boolean;
  onOpenContentSettings?: () => void;
  onDataChanged?: () => void;
}

interface PaletteItem {
  icon: LucideIcon;
  id: string;
  // Loại kết quả, chỉ hiện một lần ở dòng phụ.
  group: 'Sách PDF' | 'Câu hỏi' | 'Thẻ ghi nhớ' | 'Điều hướng' | 'Chế độ' | 'Trợ giúp' | ResourceKind;
  title: string;
  subtitle?: string;
  originBadge?: string;
  keywords?: string;
  // Thông tin thêm ở cuối hàng, không lặp lại loại.
  meta?: string;
  run: () => void;
}

type ResourceKind = 'OSCE' | 'Công thức' | 'Thang điểm' | 'Thuốc' | 'Sổ tay';
const RESOURCE_KIND_META: Record<string, { label: ResourceKind; icon: LucideIcon }> = {
  osce: { label: 'OSCE', icon: GitBranch },
  formula: { label: 'Công thức', icon: Calculator },
  score: { label: 'Thang điểm', icon: Gauge },
  drug: { label: 'Thuốc', icon: Pill },
};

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
  onOpenPage,
  onOpenBook,
  onOpenQuestion,
  onOpenFlashcard,
  onOpenResource,
  onToggleTheme,
  onToggleSerif,
  theme,
  serifReading,
  strictExam = false,
  onOpenContentSettings,
  onDataChanged,
}: CommandPaletteProps) {
  const dialogRef = useModal(isOpen);
  const showShortcuts = useContext(ShortcutsContext);
  const openShortcuts = isOpen && hasKeyboard() ? showShortcuts : null;
  const focusAfterNavigation = useRef(false);
  useLayoutEffect(() => {
    // useModal đã đóng dialog và trả tiêu điểm cho nút mở ở bước dọn dẹp.
    if (isOpen || !focusAfterNavigation.current) return;
    focusAfterNavigation.current = false;
    const main = dialogRef.current?.closest('main') ?? document.querySelector('main');
    if (!main?.closest('[inert]') && !document.querySelector('dialog[open]:not(.is-docked)')) {
      main?.focus({ preventScroll: true });
    }
  }, [isOpen, dialogRef]);
  const [booksError, setBooksError] = useState(false);
  const [retry, setRetry] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pressedOutsideRef = useRef<boolean>(false);
  const ftsSeqRef = useRef<number>(0);
  const resourceSeqRef = useRef<number>(0);
  const composingRef = useRef<boolean>(false);
  const dialogComposingRef = useRef<boolean>(false);
  // Người học đã tự chọn mục hay chưa. Chưa chọn thì danh sách bắt đầu từ đầu.
  const movedRef = useRef<boolean>(false);

  const [query, setQuery] = useState<string>('');
  const [isComposing, setIsComposing] = useState<boolean>(false);
  const [books, setBooks] = useState<LibraryBook[]>([]);
  const [learningItemCount, setLearningItemCount] = useState<number | null>(null);
  const [ftsHits, setFtsHits] = useState<FtsSearchHit[]>([]);
  const [resourceHits, setResourceHits] = useState<ResourceSearchHitDto[]>([]);
  const [isLoadingBooks, setIsLoadingBooks] = useState<boolean>(false);
  const [isSearchingFts, setIsSearchingFts] = useState<boolean>(false);
  const [isSearchingResources, setIsSearchingResources] = useState<boolean>(false);
  const [booksDoneKey, setBooksDoneKey] = useState<string>('');
  const [ftsDoneKey, setFtsDoneKey] = useState<string>('');
  const [resourceDoneKey, setResourceDoneKey] = useState<string>('');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [resourceSearchError, setResourceSearchError] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);

  const pdf = useCrossBook(isOpen && !!query.trim(), isComposing ? '' : query, onOpenPage && ((...args) => {
    focusAfterNavigation.current = true;
    onOpenPage(...args);
  }));
  const inBooks = pdf.active && pdf.expanded;
  const booksKey = isOpen ? String(retry) : '';
  const trimmedSearch = strictExam || isComposing || inBooks ? '' : query.trim();
  const searchKey = isOpen && trimmedSearch ? `${retry}\0${trimmedSearch}` : '';
  const hasResourceSearch = typeof ashApi.resourceSearch === 'function';

  const setComposingState = (next: boolean) => {
    composingRef.current = next;
    setIsComposing(next);
  };

  useEffect(() => {
    setComposingState(false);
    dialogComposingRef.current = false;
    movedRef.current = false;
    if (isOpen) return;
    setQuery('');
    setBooks([]);
    setFtsHits([]);
    setResourceHits([]);
    setBooksDoneKey('');
    setFtsDoneKey('');
    setResourceDoneKey('');
    setSearchError(null);
    setResourceSearchError(null);
    setActiveId(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    let cancelled = false;
    setLearningItemCount(null);
    if (typeof ashApi.srsGetQueueCounts === 'function') {
      void ashApi.srsGetQueueCounts().then((counts) => {
        if (!cancelled) setLearningItemCount(counts.qbankTotalCount + counts.flashcardTotalCount);
      }).catch(() => {});
    }
    setIsLoadingBooks(true);
    setBooksError(false);
    setBooks([]);
    ashApi
      .libraryListBooks()
      .then((list) => {
        if (!cancelled) {
          setBooks(list);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBooksError(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingBooks(false);
          setBooksDoneKey(booksKey);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, retry, booksKey]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    if (!trimmedSearch) {
      ftsSeqRef.current += 1;
      setFtsHits([]);
      setIsSearchingFts(false);
      setFtsDoneKey('');
      setSearchError(null);
      return;
    }

    const reqSeq = ++ftsSeqRef.current;
    setFtsHits([]);
    setIsSearchingFts(true);
    setSearchError(null);

    const timer = window.setTimeout(() => {
      ashApi
        .qbankSearchFts(trimmedSearch, null, 20)
        .then((hits) => {
          if (reqSeq === ftsSeqRef.current) {
            setFtsHits(hits);
            setIsSearchingFts(false);
            setFtsDoneKey(searchKey);
          }
        })
        .catch((err) => {
          if (reqSeq === ftsSeqRef.current) {
            setSearchError(formatActionErrorVi(err, 'Chưa tìm được trong ngân hàng câu hỏi. Hãy thử lại.'));
            setIsSearchingFts(false);
            setFtsDoneKey(searchKey);
          }
        });
    }, 120);

    return () => {
      ftsSeqRef.current++;
      window.clearTimeout(timer);
    };
  }, [isOpen, trimmedSearch, searchKey, retry]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    if (!trimmedSearch || !hasResourceSearch) {
      resourceSeqRef.current += 1;
      setResourceHits([]);
      setIsSearchingResources(false);
      setResourceDoneKey('');
      setResourceSearchError(null);
      return;
    }

    const reqSeq = ++resourceSeqRef.current;
    setResourceHits([]);
    setIsSearchingResources(true);
    setResourceSearchError(null);

    const timer = window.setTimeout(() => {
      ashApi
        .resourceSearch(trimmedSearch, 20)
        .then((hits) => {
          if (reqSeq === resourceSeqRef.current) {
            setResourceHits(hits);
            setIsSearchingResources(false);
            setResourceDoneKey(searchKey);
          }
        })
        .catch((err) => {
          if (reqSeq === resourceSeqRef.current) {
            setResourceSearchError(
              String(err).includes('exam_active')
                ? 'Đang thi nghiêm ngặt — khóa tìm kiếm OSCE & Sổ tay.'
                : formatActionErrorVi(err, 'Chưa tìm được trong OSCE & Sổ tay. Hãy thử lại.'),
            );
            setIsSearchingResources(false);
            setResourceDoneKey(searchKey);
          }
        });
    }, 120);

    return () => {
      resourceSeqRef.current++;
      window.clearTimeout(timer);
    };
  }, [isOpen, trimmedSearch, searchKey, hasResourceSearch, retry]);

  const items = useMemo<PaletteItem[]>(() => {
    const trimmed = query.trim();
    const foldedQuery = foldVietnameseClient(trimmed);
    const result: PaletteItem[] = [];

    const editions = bookEditions(books);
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
          icon: BookOpen,
          title: book.title,
          subtitle: [editions.get(book.id), book.authors].filter(Boolean).join(' · '),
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
            id: `book:${hit.entity_id}`,
            group: 'Sách PDF',
            icon: BookOpen,
            title: hit.title_nfc || knownBook?.title || hit.entity_id,
            subtitle: hit.snippet || knownBook?.authors || undefined,
            meta: knownBook ? `${knownBook.pageCount} trang` : undefined,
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
            group: 'Câu hỏi',
            icon: Stethoscope,
            title: hit.title_nfc || 'Chưa có tiêu đề',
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
          group: 'Thẻ ghi nhớ',
          icon: Layers,
          title: hit.title_nfc || 'Chưa có tiêu đề',
          subtitle: hit.snippet || undefined,
          run: () =>
            onOpenFlashcard ? onOpenFlashcard(hit.entity_id) : onSelectSection('flashcards'),
        });
      }
    }

    if (!strictExam) {
      for (const hit of resourceHits) {
        const kindMeta = RESOURCE_KIND_META[hit.kind] ?? { label: 'Sổ tay', icon: Workflow };
        const originBadge =
          hit.origin === 'r1'
            ? 'R1'
            : hit.origin === 'r2'
              ? 'R2'
              : hit.origin === 'r3'
                ? 'R3'
                : 'Cá nhân';
        result.push({
          id: `resource:${hit.id}`,
          group: kindMeta.label,
          icon: kindMeta.icon,
          title: hit.title,
          subtitle: hit.scope || (hit.tags.length ? hit.tags.join(', ') : undefined),
          originBadge,
          run: () =>
            onOpenResource
              ? onOpenResource(hit.id)
              : onSelectSection(hit.kind === 'osce' ? 'resources' : 'handbook'),
        });
      }
    }

    const font = readingFontChoice(serifReading);
    const staticItems: PaletteItem[] = [
      ...PRIMARY_NAV_ITEMS.map(({ id, title, subtitle, meta, keywords, icon }): PaletteItem => ({
        icon,
        id: 'nav:' + id,
        group: 'Điều hướng',
        title,
        subtitle,
        keywords: `${meta} ${keywords ?? ''}`,
        run: () => onSelectSection(id),
      })),
      {
        id: 'mode:theme',
        icon: theme === 'dark' ? Sun : Moon,
        group: 'Chế độ',
        title:
          theme === 'dark'
            ? 'Chuyển sang giao diện sáng'
            : 'Chuyển sang giao diện tối',
        meta: theme === 'dark' ? 'Tối' : 'Sáng',
        run: onToggleTheme,
      },
      {
        id: 'mode:serif',
        icon: Type,
        group: 'Chế độ',
        title: font.action,
        subtitle: `Đang dùng: ${font.current}`,
        keywords: 'Sans Serif phông chữ đọc kiểu chữ đọc',
        run: onToggleSerif,
      },
    ];
    if (openShortcuts) staticItems.push({
      id: 'help:shortcuts',
      icon: Keyboard,
      group: 'Trợ giúp',
      title: 'Phím tắt',
      meta: 'Ctrl+/',
      keywords: 'bàn phím keyboard shortcuts',
      run: openShortcuts,
    });

    for (const item of staticItems) {
      if (!foldedQuery) {
        result.push(item);
      } else {
        const haystack = foldVietnameseClient(
          `${item.title} ${item.subtitle ?? ''} ${item.meta ?? ''} ${item.keywords ?? ''}`,
        );
        if (haystack.includes(foldedQuery)) {
          result.push(item);
        }
      }
    }

    return result;
  }, [
    books,
    ftsHits,
    resourceHits,
    strictExam,
    query,
    theme,
    serifReading,
    onOpenBook,
    onOpenQuestion,
    onOpenFlashcard,
    onOpenResource,
    onSelectSection,
    onToggleTheme,
    onToggleSerif,
    openShortcuts,
  ]);

  // Chỉ ghim mục mặc định khi mọi nguồn đã tải xong để tránh cuộc đua giữa sách, FTS và tài liệu.
  const booksPending = isLoadingBooks || (Boolean(booksKey) && booksDoneKey !== booksKey);
  const ftsPending = isSearchingFts || (Boolean(searchKey) && ftsDoneKey !== searchKey);
  const resourcesPending =
    isSearchingResources || (Boolean(searchKey) && hasResourceSearch && resourceDoneKey !== searchKey);
  const sourcesReady = !booksPending && !ftsPending && !resourcesPending && !isComposing;
  const firstId = items[0]?.id;
  const activeIndex = activeId === null
    ? (items.length ? 0 : -1)
    : items.findIndex(item => item.id === activeId);
  const selectionLost = !inBooks && activeId !== null && activeIndex < 0;
  useEffect(() => {
    if (isOpen && !inBooks && sourcesReady && activeId === null && firstId) setActiveId(firstId);
  }, [isOpen, inBooks, sourcesReady, activeId, firstId]);

  // Từ cuối còn đang ghép thì chưa tìm, nên chưa có số kết quả để báo.
  const unsearched = isComposing && !!query.trim();
  const busy = booksPending || ftsPending || resourcesPending || pdf.busy;
  const count = inBooks ? pdf.hits.length : items.length + Math.min(3, pdf.hits.length);
  const pdfTarget = pdf.current && !pdf.busy && !pdf.opening;
  const hasTarget = !selectionLost && ((!inBooks && activeIndex >= 0) || Boolean(pdfTarget));
  const error = booksError ? 'Không tải được danh sách sách PDF.' : searchError ?? resourceSearchError;
  // Cuộn tới mục đang chọn. Trả về true khi mục đó vốn đã nằm trong khung nhìn, hoặc không
  // cuộn thêm được nữa (mục cao hơn khung), nên Enter không bao giờ cần quá hai lần.
  const revealActive = useCallback(() => {
    const list = dialogRef.current?.querySelector<HTMLElement>('.cmd-list');
    const option = list?.querySelector<HTMLElement>('.cmd-row[aria-selected="true"]');
    if (!list || !option) return true;
    const frame = list.getBoundingClientRect();
    const row = option.getBoundingClientRect();
    const seen = Math.min(row.bottom, frame.bottom) - Math.max(row.top, frame.top);
    const before = list.scrollTop;
    option.scrollIntoView?.({ block: 'nearest' });
    return seen >= Math.min(row.height, frame.height) - 2 || Math.abs(list.scrollTop - before) <= 1;
  }, [dialogRef]);
  useLayoutEffect(() => {
    if (!isOpen || inBooks) return;
    const list = dialogRef.current?.querySelector<HTMLElement>('.cmd-list');
    if (list && !movedRef.current) list.scrollTop = 0;
    // Kết quả về muộn có thể đẩy cả hàng đang giữ focus ra ngoài vùng cuộn.
    const focused = document.activeElement;
    if (focused === inputRef.current || focused?.matches('.cmd-row[aria-selected="true"]')) revealActive();
  }, [activeIndex, dialogRef, error, isOpen, inBooks, items.length, pdf.hits.length, query, revealActive, sourcesReady]);
  const wasPreview = useRef(false);
  useEffect(() => {
    if (isOpen && pdf.detail && !wasPreview.current) {
      dialogRef.current?.querySelector<HTMLElement>('.cb-back')?.focus();
    } else if (isOpen && !pdf.detail && wasPreview.current) {
      const row = dialogRef.current?.querySelector<HTMLElement>('.cb-hit[aria-selected=true]');
      (row ?? inputRef.current)?.focus();
    }
    wasPreview.current = pdf.detail;
  }, [pdf.detail, isOpen, dialogRef]);

  const executeItem = (item: PaletteItem | undefined) => {
    if (!item || composingRef.current || isComposing) {
      return;
    }
    focusAfterNavigation.current = item.group !== 'Chế độ' && item.group !== 'Trợ giúp';
    item.run();
    onClose();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (composingRef.current || isComposing || event.nativeEvent.isComposing || event.keyCode === 229) {
      if (event.key === 'Escape') event.preventDefault();
      return;
    }
    if (!inBooks && pdf.current && !items.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      pdf.setExpanded(true);
      return;
    }
    if (event.key === 'Enter' && !hasTarget) {
      event.preventDefault();
      return;
    }
    if (inBooks && pdf.navigate(event.key)) { event.preventDefault(); return; }
    if (inBooks && event.key !== 'Escape') return;
    if (!items.length && event.key === 'Enter' && pdf.current) {
      event.preventDefault();
      pdf.choose(pdf.current);
      return;
    }
    if (event.key === 'ArrowDown') {
      if (items.length === 0) return;
      event.preventDefault();
      movedRef.current = true;
      setActiveId(items[(activeIndex + 1) % items.length].id);
    } else if (event.key === 'ArrowUp') {
      if (items.length === 0) return;
      event.preventDefault();
      movedRef.current = true;
      setActiveId(items[activeIndex <= 0 ? items.length - 1 : activeIndex - 1].id);
    } else if (event.key === 'Enter') {
      if (items.length === 0) return;
      event.preventDefault();
      // Danh sách có thể đã bị cuộn đi. Lần Enter đầu chỉ đưa mục đang chọn về chỗ thấy được.
      if (revealActive()) executeItem(items[activeIndex]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      if (!pdf.back()) onClose();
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

  const requestClosePalette = () => {
    if (pdf.clozeOpen) {
      requestLeave(onClose);
      return;
    }
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      data-palette
      className={inBooks ? 'cmd-dialog cb-expanded' : 'cmd-dialog'}
      aria-labelledby="cmdDialogTitle"
      onCompositionStart={() => { dialogComposingRef.current = true; }}
      onCompositionEnd={() => { dialogComposingRef.current = false; }}
      onCancel={(event) => {
        if (composingRef.current || isComposing || dialogComposingRef.current) {
          event.preventDefault();
          return;
        }
        event.preventDefault();
        if (!pdf.back()) onClose();
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        if (
          !composingRef.current &&
          !dialogComposingRef.current &&
          !event.nativeEvent.isComposing &&
          event.keyCode !== 229 &&
          !pdf.back()
        ) {
          onClose();
        }
      }}
      onPointerDown={(event) => {
        pressedOutsideRef.current = isOutsideDialog(event.clientX, event.clientY);
      }}
      onPointerUp={(event) => {
        if (pressedOutsideRef.current && isOutsideDialog(event.clientX, event.clientY)) {
          requestClosePalette();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div className="cmd-search flex items-center gap-2 border-b px-3 py-2">
        <Search size={16} className="cmd-search-icon" aria-hidden="true" />
        <input
          ref={inputRef}
          id="cmdSearchInput"
          type="search"
          data-initial-focus
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={inBooks ? 'cb-results' : 'cmd-results'}
          aria-activedescendant={inBooks
            ? pdf.current ? 'cb-result-' + pdf.hits.indexOf(pdf.current) : undefined
            : items[activeIndex] ? 'cmd-result-' + activeIndex : undefined}
          value={query}
          onChange={(e) => {
            const nextValue = e.target.value;
            const applyChange = () => {
              // Chỉ thêm hay bớt dấu cách thì từ khóa không đổi, nên giữ kết quả và lượt tìm đang chạy.
              if (nextValue.trim() !== query.trim()) {
                ftsSeqRef.current++;
                resourceSeqRef.current++;
                setFtsHits([]);
                setResourceHits([]);
                setFtsDoneKey('');
                setResourceDoneKey('');
              }
              movedRef.current = false;
              setActiveId(null);
              setQuery(nextValue);
            };
            if (pdf.clozeOpen && nextValue.trim() !== query.trim()) {
              requestLeave(() => {
                pdf.setClozeOpen(false);
                applyChange();
              });
              return;
            }
            applyChange();
          }}
          onCompositionStart={() => setComposingState(true)}
          onCompositionEnd={() => setComposingState(false)}
          onKeyDown={handleKeyDown}
          placeholder="Tìm sách, câu hỏi, thẻ ghi nhớ, OSCE hoặc sổ tay"
          aria-labelledby="cmdDialogTitle"
          className="min-h-touch min-w-0 flex-1 bg-transparent text-reading outline-none"
        />
        <span id="cmdDialogTitle" className="sr-only">
          Bảng lệnh tìm nhanh
        </span>
        {query && (
          <button
            type="button"
            className="ash-btn"
            data-variant="ghost"
            data-size="icon"
            aria-label="Xóa truy vấn"
            title="Xóa truy vấn"
            onClick={() => {
              const clearSearch = () => {
                resourceSeqRef.current++;
                setQuery('');
                setFtsHits([]);
                setResourceHits([]);
                setFtsDoneKey('');
                setResourceDoneKey('');
                movedRef.current = false;
                setActiveId(null);
                setComposingState(false);
                inputRef.current?.focus();
              };
              if (pdf.clozeOpen) {
                requestLeave(() => {
                  pdf.setClozeOpen(false);
                  clearSearch();
                });
                return;
              }
              clearSearch();
            }}
          >
            <Delete size={20} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          onClick={requestClosePalette}
          className="ash-btn"
          data-variant="ghost"
          data-size="icon"
          title="Đóng bảng lệnh nhanh"
          aria-label="Đóng bảng lệnh nhanh"
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <div className="cmd-meta">
        <span role="status" aria-atomic="true" aria-busy={busy}>
          {busy ? 'Đang tìm học liệu…' : unsearched ? '' : selectionLost && count
            ? 'Kết quả đã thay đổi. Hãy chọn lại.'
            : count.toLocaleString('vi-VN') + ' kết quả'}
        </span>
        <span className={unsearched ? 'num' : 'hidden num md:inline'}>
          {isComposing ? 'Đang gõ IME' : hasTarget ? 'Enter để mở · Esc để đóng' : 'Esc để đóng'}
        </span>
      </div>
      {pdf.active && <CrossBookToolbar model={pdf} books={books} />}
      {!inBooks && error && (
        <div className="cmd-error">
          <span role="alert">{error}</span>
          <button type="button" className="ash-btn" data-variant="secondary" onClick={() => {
            setRetry(n => n + 1);
            inputRef.current?.focus();
          }}>Thử lại</button>
        </div>
      )}
      <div className={inBooks ? 'cmd-books' : 'cmd-list'}>
        {pdf.active && <CrossBookPanel model={pdf} books={books} strictExam={strictExam} onDataChanged={onDataChanged} />}
        {!inBooks && <>
        <div id="cmd-results" role="listbox" aria-label="Kết quả tìm nhanh" className="cmd-results-list">
          {items.map((item, idx) => {
            const isSelected = idx === activeIndex;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                id={'cmd-result-' + idx}
                tabIndex={isSelected ? 0 : -1}
                onFocus={() => {
                  movedRef.current = true;
                  setActiveId(item.id);
                }}
                type="button"
                role="option"
                aria-selected={isSelected}
                onMouseMove={event => {
                  // Không để danh sách trượt dưới con trỏ đứng yên lấy mất lựa chọn bàn phím.
                  if ((event.movementX || event.movementY) && !document.activeElement?.matches('.cmd-row')) {
                    movedRef.current = true;
                    setActiveId(item.id);
                  }
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229 || !revealActive())) {
                    event.preventDefault();
                  }
                }}
                onClick={() => executeItem(item)}
                className={`cmd-row min-h-touch ${isSelected ? 'is-active' : ''}`}
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <Icon size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="cmd-row-title text-body font-medium">
                      {item.title}
                    </div>
                    <div className="cmd-row-sub text-label">
                      {item.group}
                      {item.originBadge ? ` · ${item.originBadge}` : ''}
                      {item.subtitle ? ` · ${clipWords(item.subtitle, 140)}` : ''}
                    </div>
                  </div>
                </div>
                {item.meta && <span className="keycap shrink-0">{item.meta}</span>}
              </button>
            );
          })}
        </div>
        {items.length === 0 && !pdf.hits.length && !busy && !error && !isComposing && (
          <div className="cmd-empty flex flex-col items-center gap-4 px-4 py-8 text-center text-body">
            <p className="m-0">
              {learningItemCount === 0 && books.length === 0
                ? 'Kho học liệu đang trống. Thêm bộ câu hỏi hoặc sách PDF để bắt đầu tìm kiếm'
                : 'Không tìm thấy học liệu phù hợp. Thử tên chủ đề hoặc từ khóa khác'}
            </p>
            {learningItemCount === 0 && books.length === 0 && onOpenContentSettings && (
              <button type="button" className="ash-btn" data-variant="primary" onClick={() => {
                focusAfterNavigation.current = true;
                onClose();
                onOpenContentSettings();
              }}>
                Thêm bộ câu hỏi
              </button>
            )}
          </div>
        )}
        </>}
      </div>
    </dialog>
  );
}
