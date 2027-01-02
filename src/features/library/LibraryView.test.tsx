import { act } from 'react';
import { invalidateStoreGeneration } from '../../lib/storeGeneration';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    spikeGetRuntimeInfo: vi.fn(),
    libraryListBooks: vi.fn(),
    libraryPickPdfFile: vi.fn(),
    libraryPickPdfFiles: vi.fn(),
    libraryImportPdfPath: vi.fn(),
    libraryImportPdfPaths: vi.fn(),
    libraryPickAndImportPdfAndroid: vi.fn(),
    libraryPickAndImportPdfsAndroid: vi.fn(),
    libraryUpdateBookMetadata: vi.fn(),
    libraryDeleteBook: vi.fn(),
    libraryOpenBook: vi.fn(),
    libraryCloseBook: vi.fn(),
    libraryGetToc: vi.fn(),
    libraryGetPageMetricsWindow: vi.fn(),
    libraryGetPageTextLayout: vi.fn(),
    libraryPrefetchPages: vi.fn(),
    libraryListHighlights: vi.fn(),
    libraryCreateHighlight: vi.fn(),
    libraryListBookmarks: vi.fn(),
    libraryUpdateBookmark: vi.fn(),
    librarySuggestTermTags: vi.fn(),
    libraryOpenExternalUrl: vi.fn(),
    libraryResolvePrintedPage: vi.fn(),
    librarySaveReadingPosition: vi.fn(),
    libraryBeginBookSearch: vi.fn(),
    libraryCancelBookSearch: vi.fn(),
    librarySearchBookBatch: vi.fn(),
    flashcardListDecks: vi.fn(),
    flashcardCreateCard: vi.fn(),
    flashcardCountsByBookHighlights: vi.fn(),
    knowledgeListBookStudyLinks: vi.fn(),
    syncGetStatus: vi.fn(),
    syncGoogleRunNow: vi.fn(),
  },
}));

import { invoke } from '@tauri-apps/api/core';
import { SectionDrafts, useSectionDrafts } from '../../components/ConfirmDialog';
import { ashApi, type LibraryBook } from '../../lib/tauriApi';
import { LibrarySidebar } from './LibrarySidebar';
import { LibraryView } from './LibraryView';

const mockedApi = vi.mocked(ashApi);
const mockedInvoke = vi.mocked(invoke);

function makeBook(id: string, title: string): LibraryBook {
  return {
    id,
    title,
    authors: '',
    citationAliases: [],
    pageLabelOffset: 0,
    fileRelPath: `library/books/${id}.pdf`,
    fileSha256: 'a'.repeat(64),
    pageCount: 40,
    fileSizeBytes: 2 * 1024 * 1024,
    lastOpenedMs: null,
    createdMs: 1000,
    updatedMs: 0,
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.clearAllMocks();

  mockedApi.spikeGetRuntimeInfo.mockResolvedValue({
    platform: 'android',
    dataRoot: '/data/user/0/app.anesthesiastudyhub.rs/files/ash_data',
    booksDir: '/data/user/0/app.anesthesiastudyhub.rs/files/ash_data/library/books',
    maxCacheBytes: 96 * 1024 * 1024,
    maxOpenDocs: 2,
  });
  mockedApi.libraryListBooks.mockResolvedValue([]);
  mockedApi.libraryGetToc.mockResolvedValue([]);
  mockedApi.libraryOpenBook.mockImplementation(async (bookId) => ({
    book: makeBook(bookId, 'Single Book'),
    metadata: {
      bookId,
      pageCount: 10,
      firstPageWidthPt: 612,
      firstPageHeightPt: 792,
      title: 'Single Book',
      author: null,
      openMs: 5,
    },
    position: null,
  }));
  mockedApi.libraryGetPageMetricsWindow.mockResolvedValue([
    { pageIndex: 0, widthPt: 612, heightPt: 792, label: '1' },
  ]);
  mockedApi.libraryGetPageTextLayout.mockResolvedValue({
    page_index: 0,
    width_pt: 612,
    height_pt: 792,
    spans: [],
  });
  mockedApi.libraryPrefetchPages.mockResolvedValue(undefined);
  mockedApi.libraryListHighlights.mockResolvedValue([]);
  mockedApi.libraryListBookmarks.mockResolvedValue([]);
  mockedApi.libraryCloseBook.mockResolvedValue(undefined);
  mockedApi.flashcardCountsByBookHighlights.mockResolvedValue({});
  mockedApi.knowledgeListBookStudyLinks.mockResolvedValue({ bookId: 'a', questions: [], flashcards: [] });
  mockedApi.flashcardListDecks.mockResolvedValue([
    {
      id: 'deck-default',
      name: 'Bộ thẻ mặc định',
      description: null,
      colorToken: 'teal',
      sortOrder: 0,
      isDefault: true,
      cardCount: 0,
      createdMs: 1000,
      updatedMs: 1000,
    },
  ]);
});

afterEach(async () => {
  if (root) {
    await act(async () => {
      root?.unmount();
    });
  }
  container?.remove();
  container = null;
  root = null;
});

describe('LibrarySidebar · bảo vệ nháp', () => {
  const bookmarkA = { id: 'b', bookId: 'a', pageIndex: 0, label: 'Mốc A', createdMs: 0, updatedMs: 0 };
  const click = (label: string) => act(async () => {
    const scope = document.querySelector('.ash-confirm[open]') ?? container!.querySelector('.toc-sheet[open]') ?? container!;
    const target = Array.from(scope.querySelectorAll('button')).find(button =>
      button.getAttribute('aria-label') === label || button.textContent === label,
    );
    expect(target, label).toBeTruthy();
    target!.click();
  });
  const field = (label: string) => container!.querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
  const edit = (label: string, value = 'Nháp mới') => act(async () => {
    const input = field(label)!;
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  beforeEach(async () => {
    vi.stubGlobal('innerWidth', 390);
    mockedApi.libraryListBooks.mockResolvedValue([makeBook('a', 'Sách A')]);
    mockedApi.libraryListBookmarks.mockResolvedValue([
      bookmarkA,
      { ...bookmarkA, id: 'c', pageIndex: 1, label: 'Mốc B' },
    ]);
    await act(async () => root!.render(<LibraryView initialBookId="a" />));
    await click('Hiện mục lục');
    await click('Dấu (2)');
    await click('Đổi tên');
    await edit('Sửa nhãn dấu trang');
  });
  afterEach(() => vi.unstubAllGlobals());

  it('#129: đổi tên dấu trang không mất lượt ghép chữ trước input và lưu tiếp được sau blur', async () => {
    const label = field('Sửa nhãn dấu trang')!;
    let finish!: () => void;
    mockedApi.libraryUpdateBookmark.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ ...bookmarkA, label: 'Nháp mới' });
    }));
    await click('Lưu nhãn dấu trang');
    await act(async () => {
      label.focus();
      label.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    });
    await act(async () => finish());
    expect(document.activeElement).toBe(label);
    await edit('Sửa nhãn dấu trang', 'Đã ghép');
    await act(async () => label.blur());
    mockedApi.libraryUpdateBookmark.mockResolvedValueOnce({ ...bookmarkA, label: 'Đã ghép' });
    await click('Lưu nhãn dấu trang');
    expect(mockedApi.libraryUpdateBookmark).toHaveBeenLastCalledWith(bookmarkA.id, 'Đã ghép');
    expect(label.isConnected).toBe(false);
  });

  it.each(['chuyển sang B', 'mở lại A', 'gõ tiếp trên A'])(
    'lưu nhãn A xong giữ nháp khi %s (#129)',
    async mode => {
      const label = 'Sửa nhãn dấu trang';
      let finish!: () => void;
      mockedApi.libraryUpdateBookmark.mockReturnValueOnce(new Promise(resolve => {
        finish = () => resolve({ ...bookmarkA, label: 'Nháp mới' });
      }));
      await click('Lưu nhãn dấu trang');
      expect(mockedApi.libraryUpdateBookmark).toHaveBeenCalledExactlyOnceWith(bookmarkA.id, 'Nháp mới');
      if (mode === 'chuyển sang B') {
        const renameB = Array.from(container!.querySelectorAll<HTMLButtonElement>('.toc-sheet button'))
          .find(button => button.textContent === 'Đổi tên' && !button.disabled)!;
        await act(async () => renameB.click());
        await click('Bỏ thay đổi');
        expect(field(label)?.value).toBe('Mốc B');
      } else if (mode === 'mở lại A') {
        await click('Hủy đổi tên dấu trang');
        await click('Bỏ thay đổi');
        await click('Đổi tên');
        expect(field(label)?.value).toBe('Mốc A');
      }
      await edit(label, 'Đang gõ');
      await act(async () => finish());
      expect(field(label)?.value).toBe('Đang gõ');
      await click('Hủy đổi tên dấu trang');
      await click('Bỏ thay đổi');
      expect(container!.querySelector('.toc-sheet')?.textContent).toContain('Nháp mới');
    },
  );

  it('Esc trong ô sửa không bỏ nháp, Hủy, Đóng và Back cùng hỏi trước khi bỏ', async () => {
    const check = async (label: string, cancel: string) => {
      const input = field(label)!;
      for (const ime of [{ isComposing: true }, { keyCode: 229 }, {}]) {
        await act(async () => {
          input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...ime }));
        });
        expect(field(label)?.value).toBe('Nháp mới');
        expect(document.querySelector('.ash-confirm')).toBeNull();
      }
      await click(cancel);
      await click('Ở lại');
      await click('Đóng mục lục');
      await click('Ở lại');
      expect(field(label)?.value).toBe('Nháp mới');
      await act(async () => {
        expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
      });
      await click('Bỏ thay đổi');
      expect(field(label)).toBeNull();
    };
    await check('Sửa nhãn dấu trang', 'Hủy đổi tên dấu trang');
    await click('Tùy chọn sách');
    await click('Sửa thông tin');
    await edit('Tên sách');
    await check('Tên sách', 'Đóng biểu mẫu sửa sách');
  });

  it('đổi tab hỏi trước khi bỏ nhãn, không giữ lớp Back ở tab đã ẩn', async () => {
    await click('Mục lục');
    await click('Ở lại');
    expect(field('Sửa nhãn dấu trang')?.value).toBe('Nháp mới');
    await click('Ghi chú (0)');
    await click('Bỏ thay đổi');
    expect(container!.querySelector('.toc-sheet [aria-selected=true]')?.textContent).toBe('Ghi chú (0)');
    await click('Dấu (2)');
    expect(field('Sửa nhãn dấu trang')).toBeNull();
    expect(container!.textContent).toContain('Mốc A');
    await click('Mục lục');
    await act(async () => {
      expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
    });
    expect(document.querySelector('.ash-confirm')).toBeNull();
    expect(container!.querySelector('.toc-sheet[open]')).toBeNull();
  });

  it('đăng ký trạng thái busy qua useSectionDraft/useDraftGuard khi libraryUpdateBookmark đang chạy và mở lại sau khi hoàn tất/lỗi', async () => {
    let outerDrafts!: ReturnType<typeof useSectionDrafts>;
    function Probe({ children }: { children: React.ReactNode }) {
      outerDrafts = useSectionDrafts();
      return <SectionDrafts.Provider value={outerDrafts}>{children}</SectionDrafts.Provider>;
    }

    await act(async () => root!.render(<Probe><LibraryView initialBookId="a" /></Probe>));
    await click('Hiện mục lục');
    await click('Dấu (2)');
    await click('Đổi tên');
    await edit('Sửa nhãn dấu trang', 'Nhãn đang lưu');

    let finishA!: (value: typeof bookmarkA) => void;
    mockedApi.libraryUpdateBookmark.mockReturnValueOnce(new Promise(resolve => {
      finishA = resolve;
    }));
    await click('Lưu nhãn dấu trang');
    expect(outerDrafts.checkDrafts()).toBe('busy');

    // Khi đang lưu: rời mục và đóng thanh bên bị chặn im lặng (không hiện hộp xác nhận, không đóng ngăn kéo)
    const onLeave = vi.fn();
    await act(async () => outerDrafts.leaveSection(onLeave));
    expect(onLeave).not.toHaveBeenCalled();
    expect(document.querySelector('.ash-confirm')).toBeNull();

    await click('Đóng mục lục');
    expect(container!.querySelector('.toc-sheet[open]')).not.toBeNull();
    expect(document.querySelector('.ash-confirm')).toBeNull();

    // Kể cả khi hủy cục bộ ô sửa (bookmarkDirty=false) nhưng IPC lưu A vẫn đang chạy -> vẫn giữ busy
    await click('Hủy đổi tên dấu trang');
    await click('Bỏ thay đổi');
    expect(field('Sửa nhãn dấu trang')).toBeNull();
    expect(outerDrafts.checkDrafts()).toBe('busy');
    await click('Đóng mục lục');
    expect(container!.querySelector('.toc-sheet[open]')).not.toBeNull();

    // Mở sửa B và gửi lưu B song song trong khi A chưa xong -> giải quyết A xong vẫn phải còn busy cho tới khi B xong
    const renameB = Array.from(container!.querySelectorAll<HTMLButtonElement>('.toc-sheet button'))
      .find(button => button.textContent === 'Đổi tên' && !button.disabled && button.closest('.lib-surface-recessed')?.textContent?.includes('Mốc B'))!;
    await act(async () => renameB.click());
    await edit('Sửa nhãn dấu trang', 'Nhãn B mới');
    let finishB!: (value: typeof bookmarkA) => void;
    mockedApi.libraryUpdateBookmark.mockReturnValueOnce(new Promise(resolve => {
      finishB = resolve;
    }));
    await click('Lưu nhãn dấu trang');

    await act(async () => finishA({ ...bookmarkA, label: 'Nhãn đang lưu' }));
    expect(outerDrafts.checkDrafts()).toBe('busy');

    await act(async () => finishB({ ...bookmarkA, id: 'c', pageIndex: 1, label: 'Nhãn B mới' }));
    expect(outerDrafts.checkDrafts()).toBe('clean');
    await click('Đóng mục lục');
    expect(container!.querySelector('.toc-sheet[open]')).toBeNull();
    await act(async () => outerDrafts.leaveSection(onLeave));
    expect(onLeave).toHaveBeenCalledTimes(1);

    // Nhánh lỗi: khi libraryUpdateBookmark reject, busy phải xả về dirty chứ không kẹt
    await click('Hiện mục lục');
    await click('Đổi tên');
    await edit('Sửa nhãn dấu trang', 'Nhãn gặp lỗi');
    let rejectSave!: (err: unknown) => void;
    mockedApi.libraryUpdateBookmark.mockReturnValueOnce(new Promise((_, reject) => {
      rejectSave = reject;
    }));
    await click('Lưu nhãn dấu trang');
    expect(outerDrafts.checkDrafts()).toBe('busy');
    await act(async () => rejectSave(new Error('sqlite_busy')));
    expect(outerDrafts.checkDrafts()).toBe('dirty');
    await click('Đóng mục lục');
    expect(document.querySelector('.ash-confirm[open]')).not.toBeNull();
    await click('Bỏ thay đổi');
    expect(container!.querySelector('.toc-sheet[open]')).toBeNull();
  });

  it('LibrarySidebar dựng độc lập và thanh bên ghim chặn đồng bộ ngay trong cùng tick khi lưu dấu trang', async () => {
    // 1) Dựng độc lập LibrarySidebar không truyền isSavingBookmark -> kiểm tra khóa đồng bộ ngay trong cùng tick submit
    let standaloneDrafts!: ReturnType<typeof useSectionDrafts>;
    const standaloneGuard: { current: ((leave: () => void) => void) | null } = { current: null };
    let resolveStandalone!: (ok: boolean) => void;
    let stateDuringSubmit: 'clean' | 'dirty' | 'busy' | null = null;
    const sameTickLeave = vi.fn();

    function StandaloneProbe() {
      standaloneDrafts = useSectionDrafts();
      return (
        <SectionDrafts.Provider value={standaloneDrafts}>
          <LibrarySidebar
            leaveGuardRef={standaloneGuard}
            books={[makeBook('a', 'Sách A')]}
            selectedBookId="a"
            currentPageIndex={0}
            platform="windows"
            tocItems={[]}
            bookmarks={[bookmarkA]}
            highlights={[]}
            activeHighlightId={null}
            activeTab="bookmarks"
            setActiveTab={vi.fn()}
            highlightCardCounts={{}}
            loadingCounts={false}
            retryCounts={vi.fn()}
            onlyWithoutCard={false}
            setOnlyWithoutCard={vi.fn()}
            notesAnnouncement=""
            statusMessage={null}
            errorMessage={null}
            onSelectBook={vi.fn()}
            onUpdateBookMetadata={vi.fn().mockResolvedValue(true)}
            onDeleteBook={vi.fn().mockResolvedValue(true)}
            onJumpToPage={vi.fn()}
            onRenameBookmark={() => {
              stateDuringSubmit = standaloneDrafts.checkDrafts();
              standaloneGuard.current?.(sameTickLeave);
              return new Promise<boolean>((resolve) => {
                resolveStandalone = resolve;
              });
            }}
            onDeleteBookmark={vi.fn().mockResolvedValue(true)}
          />
        </SectionDrafts.Provider>
      );
    }

    await act(async () => root!.render(<StandaloneProbe />));
    await click('Đổi tên');
    // Giữ nguyên nhãn (bookmarkDirty = false) rồi gửi lưu -> vẫn phải báo busy và chặn đồng bộ ngay trong cùng tick
    await click('Lưu nhãn dấu trang');
    expect(stateDuringSubmit).toBe('busy');
    expect(sameTickLeave).not.toHaveBeenCalled();
    expect(standaloneDrafts.checkDrafts()).toBe('busy');
    expect(document.querySelector('.ash-confirm')).toBeNull();

    await act(async () => resolveStandalone(true));
    expect(standaloneDrafts.checkDrafts()).toBe('clean');
    const afterDoneLeave = vi.fn();
    await act(async () => standaloneGuard.current?.(afterDoneLeave));
    expect(afterDoneLeave).toHaveBeenCalledTimes(1);

    // 2) Bố cục desktop ghim thanh bên -> chặn cả Ẩn thanh bên và Tủ sách (handleReturnToShelf) trong lúc đang lưu
    vi.stubGlobal('innerWidth', 1280);
    await act(async () => root!.render(<LibraryView initialBookId="a" />));
    await click('Dấu (2)');
    await click('Đổi tên');
    let resolvePinned!: (value: typeof bookmarkA) => void;
    mockedApi.libraryUpdateBookmark.mockReturnValueOnce(new Promise((resolve) => {
      resolvePinned = resolve;
    }));
    await click('Lưu nhãn dấu trang');

    await click('Ẩn thanh bên');
    expect(container!.querySelector('aside[aria-label="Tủ sách và điều hướng tài liệu"]')).not.toBeNull();
    const shelfBtn = container!.querySelector<HTMLButtonElement>('[data-testid="sidebar-open-shelf-btn"]')!;
    await act(async () => shelfBtn.click());
    expect(container!.querySelector('.library-reader-host')).not.toBeNull();

    await act(async () => resolvePinned({ ...bookmarkA, label: 'Mốc A' }));
    await click('Ẩn thanh bên');
    expect(container!.querySelector('aside[aria-label="Tủ sách và điều hướng tài liệu"]')).toBeNull();
  });
});

describe('#80 · Ghi chú chưa có thẻ', () => {
  const book = makeBook('a', 'Sách A');
  const notes = ['Một', 'Hai', 'Ba'].map((text, i) => ({
    id: String(i), bookId: book.id, pageIndex: i, colorKey: 'teal',
    quotedText: `Đoạn ${text}`, noteText: '', termTags: [], createdMs: 1, updatedMs: 1,
    rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.03 }],
  }));
  const find = (selector: string) => container!.querySelector<HTMLButtonElement>(selector);
  const button = (label: string) => [...container!.querySelectorAll('button')].find(b =>
    b.getAttribute('aria-label') === label || b.textContent === label);
  const click = (label: string) => act(async () => {
    const target = button(label);
    expect(target, label).toBeTruthy();
    target!.click();
  });
  const list = () => [...container!.querySelectorAll<HTMLElement>('[data-highlight-card]')]
    .map(row => row.dataset.highlightCard);
  const open = async () => {
    await act(async () => root!.render(<LibraryView initialBookId={book.id} />));
    if (!find('[role="tab"]')) await click('Hiện mục lục');
    await click('Ghi chú (3)');
  };
  const create = (id: string) => act(async () => find(`[data-testid="sidebar-hl-cloze-${id}"]`)!.click());
  const card = (id: string) => ({
    id: 'card-' + id, deckId: 'deck-default', deckName: 'Ôn tập', cardType: 'cloze' as const,
    front: '', back: '', clozeTemplate: '{{c1::Đoạn}}', extraNote: '', imageRefs: [],
    sourceKind: 'libraryHighlight' as const, sourceRef: { bookId: book.id, highlightId: id },
    sourceQuestionId: null, sourceHighlightId: id, bookId: book.id, bookTitle: book.title,
    pageIndex: Number(id), isSuspended: false, dueEpochMs: 1, createdMs: 1, updatedMs: 1,
  });
  const save = async (id: string) => {
    mockedApi.flashcardCreateCard.mockResolvedValueOnce(card(id));
    await create(id);
    await click('Đoạn');
    await click('Lưu vào FSRS');
  };
  // Lưu chậm: trả về hàm cho IPC trả kết quả.
  const slowSave = async (id: string) => {
    let finish!: () => void;
    mockedApi.flashcardCreateCard.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve(card(id));
    }));
    await create(id);
    await click('Đoạn');
    await click('Lưu vào FSRS');
    return () => act(async () => finish());
  };
  const clozeField = () => container!.querySelector<HTMLTextAreaElement>('[aria-label="Nội dung thẻ Cloze"]');
  const typeCloze = (value: string) => act(async () => {
    const field = clozeField()!;
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const focusedRow = () => document.activeElement?.closest('[data-highlight-card]')?.getAttribute('data-highlight-card');
  const announcement = () => find('.reader-toc .sr-only[role="status"]')?.textContent;
  beforeEach(() => {
    mockedApi.libraryListBooks.mockResolvedValue([book]);
    mockedApi.libraryListHighlights.mockResolvedValue(notes);
    mockedApi.librarySuggestTermTags.mockResolvedValue([]);
    mockedApi.flashcardCountsByBookHighlights.mockResolvedValue({ '1': 2 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([752, 1280])('lọc, hủy, lưu, chuyển tiêu điểm và trở về tất cả ở %i px', async width => {
    vi.stubGlobal('innerWidth', width);
    await open();
    await click('Chưa có thẻ (2)');
    expect(list()).toEqual(['0', '2']);
    await create('0');
    await click('Đóng khung tạo thẻ');
    expect(list()).toEqual(['0', '2']);
    expect(mockedApi.flashcardCreateCard).not.toHaveBeenCalled();
    await save('0');
    expect(list()).toEqual(['2']);
    expect(document.activeElement?.closest('[data-highlight-card]')?.getAttribute('data-highlight-card')).toBe('2');
    expect(find('.reader-toc [role="status"]')?.textContent).toContain('Đã tạo thẻ. Còn 1 đoạn');
    await save('2');
    expect(list()).toEqual([]);
    expect(document.activeElement).toBe(button('Chưa có thẻ (0)'));
    expect(container!.textContent).toContain('Tất cả các đoạn đã có thẻ');
    await click('Xem tất cả');
    expect(list()).toEqual(['0', '1', '2']);
    expect(button('Tất cả (3)')?.getAttribute('aria-checked')).toBe('true');
  });

  it('chưa rõ số thẻ khi đang tải hoặc lỗi, thử lại mới cho lọc', async () => {
    let fail!: () => void;
    mockedApi.flashcardCountsByBookHighlights.mockReturnValueOnce(new Promise((_, reject) => {
      fail = () => reject(new Error('offline'));
    }));
    await open();
    expect(button('Chưa có thẻ (—)')?.disabled).toBe(true);
    expect(list()).toHaveLength(3);
    await act(async () => fail());
    expect(container!.textContent).toContain('Chưa xác định số thẻ');
    expect(button('Chưa có thẻ (—)')?.disabled).toBe(true);
    expect(list()).toHaveLength(3);
    await click('Thử lại');
    await click('Chưa có thẻ (2)');
    expect(list()).toEqual(['0', '2']);
  });

  it('đổi sách về Tất cả và dùng số thẻ của sách mới', async () => {
    mockedApi.libraryListBooks.mockResolvedValue([book, makeBook('b', 'Sách B')]);
    await open();
    await click('Chưa có thẻ (2)');
    mockedApi.libraryListHighlights.mockResolvedValue(notes.map(n => ({ ...n, bookId: 'b' })));
    mockedApi.flashcardCountsByBookHighlights.mockResolvedValue({ '2': 1 });
    await act(async () => root!.render(<LibraryView jumpTarget={{ bookId: 'b', pageIndex: 0 }} />));
    // Như trước #80: sách mới mở ở Mục lục.
    expect(find('[role="tab"][aria-selected="true"]')?.textContent).toBe('Mục lục');
    await click('Ghi chú (3)');
    expect(button('Tất cả (3)')?.getAttribute('aria-checked')).toBe('true');
    await click('Chưa có thẻ (2)');
    expect(list()).toEqual(['0', '1']);
  });

  it('đọc lại số thẻ đã xóa khi mở lại cùng sách từ kệ', async () => {
    await open();
    await click('Chưa có thẻ (2)');
    await act(async () => find('[data-testid="sidebar-open-shelf-btn"]')!.click());
    mockedApi.flashcardCountsByBookHighlights.mockResolvedValue({});
    await act(async () => find('[aria-label^="Mở sách "]')!.click());
    await click('Ghi chú (3)');
    await click('Chưa có thẻ (3)');
    expect(list()).toEqual(['0', '1', '2']);
  });

  it('#211 bỏ kết quả số thẻ trả về sau khi khôi phục kho', async () => {
    let finish!: () => void;
    mockedApi.flashcardCountsByBookHighlights.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ '1': 2 });
    }));
    await open();
    await act(async () => { invalidateStoreGeneration(); finish(); });
    expect(find('[data-testid="highlight-has-card-1"]')).toBeNull();
    expect(button('Chưa có thẻ (—)')?.disabled).toBe(true);
    // Không dựng lại khung vẫn phải đếm lại được từ kho mới.
    await click('Thử lại');
    expect(button('Chưa có thẻ (2)')?.disabled).toBe(false);
    expect(find('[data-testid="highlight-has-card-1"]')).toBeTruthy();
  });

  it.each([752, 1280])('gõ thêm lúc đang lưu giữ khung Cloze và tiêu điểm, chỉ cập nhật số đếm ở %i px', async width => {
    vi.stubGlobal('innerWidth', width);
    await open();
    await click('Chưa có thẻ (2)');
    const finish = await slowSave('0');
    await typeCloze('Gõ thêm');
    const field = clozeField()!;
    await finish();
    expect(container!.querySelector('.toc-sheet[open]')).toBeNull();
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe('Gõ thêm');
    expect(document.activeElement).toBe(field);
    if (width < 888) await click('Hiện mục lục');
    expect(list()).toEqual(['2']);
  });

  it('#129 vừa bắt đầu ghép chữ lúc lưu xong không gỡ khung Cloze', async () => {
    vi.stubGlobal('innerWidth', 1280);
    await open();
    await click('Chưa có thẻ (2)');
    const finish = await slowSave('0');
    const field = clozeField()!;
    await act(async () => {
      field.focus();
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    });
    await finish();
    expect(field.isConnected).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(list()).toEqual(['2']);
  });

  it('bỏ nháp để mở Cloze khác từ trang PDF không quay về Ghi chú', async () => {
    vi.stubGlobal('innerWidth', 752);
    await open();
    await click('Chưa có thẻ (2)');
    await create('2');
    await typeCloze('Nháp dở');
    await act(async () => find('[data-highlight-pin="0"]')!.click());
    await click('Tạo thẻ Cloze');
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
    expect(container!.querySelector('.toc-sheet[open]')).toBeNull();
    expect(container!.querySelector('.inline-cloze-drawer')?.textContent).toContain('trang 1');
  });

  it('lưu đoạn cuối danh sách lọc chuyển tiêu điểm lên đoạn còn lại gần nhất', async () => {
    vi.stubGlobal('innerWidth', 1280);
    await open();
    await click('Chưa có thẻ (2)');
    await save('2');
    expect(list()).toEqual(['0']);
    expect(focusedRow()).toBe('0');
  });

  it('đếm lại số thẻ sau khi đồng bộ thành công', async () => {
    vi.stubGlobal('innerWidth', 1280);
    mockedApi.libraryPickAndImportPdfsAndroid.mockResolvedValueOnce({
      imported: [], deduplicated: [{ book, deduplicated: true }], failed: [],
    });
    mockedApi.syncGetStatus.mockResolvedValueOnce({
      deviceId: 'dev-android', syncStatus: 'ready', driveFolderId: 'drv-1', driveFolderName: 'ASH',
      accountLabel: null, pendingOutboxCount: 0, appliedEventsCount: 0, lastSuccessfulSyncMs: null,
      lastErrorCode: null, oauthConfigured: true, hasSealedToken: true,
    });
    mockedApi.syncGoogleRunNow.mockResolvedValueOnce({
      uploadedEvents: 0, uploadedBlobs: 0, pulledEnvelopes: 1, syncedAtMs: 2,
      applyReport: {
        envelopesProcessed: 1, eventsApplied: 1, eventsSkipped: 0, eventsDeferred: 0,
        blobsImported: 0, fsrsCardsReplayed: 0, sessionsImported: 0,
      },
    });
    await act(async () => root!.render(<LibraryView />));
    await act(async () => find('[data-testid="bookshelf-import-btn"]')!.click());
    await act(async () => find('[data-testid="library-open-imported-book"]')!.click());
    await click('Ghi chú (3)');
    expect(button('Chưa có thẻ (2)')).toBeTruthy();
    mockedApi.flashcardCountsByBookHighlights.mockResolvedValue({ '0': 1, '1': 2 });
    await act(async () => find('[data-testid="library-post-import-sync-btn"]')!.click());
    expect(button('Chưa có thẻ (1)')).toBeTruthy();
  });

  it('không đọc lại thông báo tạo thẻ khi đổi tab hoặc mở lại sách, không nháy "Chưa xác định số thẻ"', async () => {
    vi.stubGlobal('innerWidth', 1280);
    await open();
    await click('Chưa có thẻ (2)');
    await save('0');
    expect(announcement()).toContain('Đã tạo thẻ.');
    await click('Mục lục');
    await click('Ghi chú (3)');
    expect(announcement()).toBe('');
    await save('2');
    expect(announcement()).toContain('Đã tạo thẻ.');
    await act(async () => find('[data-testid="sidebar-open-shelf-btn"]')!.click());
    const seen: string[] = [];
    const observer = new MutationObserver(records => {
      for (const r of records) {
        if (r.oldValue) seen.push(r.oldValue);
        for (const node of [...r.addedNodes, ...r.removedNodes]) seen.push(node.textContent ?? '');
      }
    });
    observer.observe(container!, { subtree: true, childList: true, characterData: true, characterDataOldValue: true });
    mockedApi.flashcardCountsByBookHighlights.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => find('[aria-label^="Mở sách "]')!.click());
    observer.takeRecords().forEach(r => { if (r.oldValue) seen.push(r.oldValue); });
    observer.disconnect();
    expect(seen.join('\n')).not.toContain('Chưa xác định số thẻ');
    expect(announcement()).toBe('');
  });

  it.each(['lưu', 'hủy'])('màn hẹp đóng bảng sau khi %s đưa tiêu điểm về nút Hiện mục lục', async mode => {
    vi.stubGlobal('innerWidth', 752);
    await open();
    await click('Chưa có thẻ (2)');
    if (mode === 'lưu') await save('0');
    else {
      await create('0');
      await click('Đóng khung tạo thẻ');
    }
    expect(container!.querySelector('.toc-sheet[open]')).toBeTruthy();
    await click('Đóng mục lục');
    expect(container!.querySelector('.toc-sheet[open]')).toBeNull();
    expect(document.activeElement).toBe(button('Hiện mục lục'));
  });

  it('xoay tablet 752×1200 → 1200×752 → 752×1200 giữ lọc và trang đang đọc', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android');
    const rotate = (width: number, height: number) => act(async () => {
      vi.stubGlobal('innerWidth', width);
      vi.stubGlobal('innerHeight', height);
      window.dispatchEvent(new Event('resize'));
    });
    await rotate(752, 1200);
    await open();
    await click('Chưa có thẻ (2)');
    await act(async () => find('[data-highlight-card="2"] button')!.click());
    await click('Hiện mục lục');
    for (const [w, h] of [[1200, 752], [752, 1200]]) {
      await rotate(w, h);
      expect(list()).toEqual(['0', '2']);
      expect(container!.querySelector<HTMLInputElement>('[aria-label^="Nhảy tới số trang"]')?.value).toBe('3');
    }
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledTimes(1);
  });

  it('thêm highlight khi đang lọc cập nhật ngay danh sách và số đoạn', async () => {
    mockedApi.libraryGetPageTextLayout.mockResolvedValue({
      page_index: 0, width_pt: 612, height_pt: 792,
      spans: [{ text: 'Đoạn mới', x: 0.1, y: 0.6, w: 0.2, h: 0.03 }],
    });
    mockedApi.libraryCreateHighlight.mockResolvedValueOnce({ ...notes[0], id: 'new', quotedText: 'Đoạn mới' });
    await open();
    await click('Chưa có thẻ (2)');
    const page = find('[data-page-canvas="0"]')!;
    vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 600, 800));
    const range = document.createRange();
    range.selectNodeContents(page.querySelector('.pdf-text-span')!.firstChild!);
    Object.defineProperty(range, 'getClientRects', { value: () => [new DOMRect(60, 480, 120, 24)] });
    window.getSelection()!.addRange(range);
    await act(async () => { page.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); });
    await act(async () => find('[data-testid="quick-hl-teal"]')!.click());
    expect(list()).toEqual(['0', '2', 'new']);
    expect(button('Chưa có thẻ (3)')?.getAttribute('aria-checked')).toBe('true');
  });
});

describe('LibraryView · bảo vệ nháp Reader và quay về QBank', () => {
  const context = { kind: 'session' as const, sessionId: 'sess-77', itemOrdinal: 3, externalId: 'QB-303' };
  const click = async (selector: string) => act(async () => {
    document.querySelector<HTMLButtonElement>(selector)!.click();
  });

  const setupBook = () => {
    const book = makeBook('book-guard', 'Sách thử');
    mockedApi.libraryListBooks.mockResolvedValue([book]);
    mockedApi.libraryListHighlights.mockResolvedValue([{
      id: 'hl-draft', bookId: book.id, pageIndex: 0, rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.03 }],
      colorKey: 'teal', quotedText: 'Đoạn đã chọn', noteText: '', termTags: [], createdMs: 1, updatedMs: 1,
    }]);
    mockedApi.librarySuggestTermTags.mockResolvedValue([]);
    return book;
  };
  const editDraft = async (label: string, open: string) => {
    await click(open);
    const field = container!.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[aria-label="${label}"]`)!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, 'Nháp đang sửa');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    return field;
  };

  it.each([
    [1, 'Ghi chú lề', '[data-highlight-pin="hl-draft"]'],
    [2, 'Nhãn dấu trang', '[data-testid="pdf-bookmark-toggle"]'],
    [1, 'không có nháp', null],
  ] as const)('nhập chậm %i PDF giữ nguyên Reader (%s) đến khi người dùng chọn mở', async (count, label, open) => {
    const book = setupBook();
    const added = [makeBook('new', 'Sách mới'), makeBook('second', 'Sách thứ hai')].slice(0, count);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    mockedApi.libraryPickAndImportPdfsAndroid.mockImplementationOnce(async () => {
      await pending;
      // Kể cả khi danh sách tải lại chỉ trả về các sách vừa nhập.
      mockedApi.libraryListBooks.mockResolvedValue(count === 2 ? added : [...added, { ...book }]);
      return { imported: added.map(book => ({ book, deduplicated: false })), deduplicated: [], failed: [] };
    });
    const back = () => act(async () => {
      expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
    });
    await act(async () => root!.render(<LibraryView />));
    await click('[data-testid="bookshelf-import-btn"]');
    await click('[aria-label^="Mở sách "]');
    const field = open && await editDraft(label, open);
    if (field) {
      await back();
      expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
      await back();
    }
    await act(async () => finish());
    expect(document.querySelector('.ash-confirm')).toBeNull();
    expect(container!.querySelector('[aria-label="Trình đọc PDF: Sách thử"]')).toBeTruthy();
    expect(container!.querySelector('[data-testid="library-bookshelf"]')).toBeNull();
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledExactlyOnceWith(book.id);
    expect(mockedApi.libraryCloseBook).not.toHaveBeenCalled();
    if (field) {
      expect(field.isConnected).toBe(true);
      expect(field.value).toBe('Nháp đang sửa');
    }
    expect(container!.querySelector('[role="status"]')?.textContent)
      .toContain(count === 1 ? 'Đã nhập Sách mới' : 'Đã nhập 2 sách');
    const action = '[data-testid="library-open-imported-book"]';
    if (count === 2) {
      expect(container!.querySelector(action)).toBeNull();
      return;
    }
    await click(action);
    if (field) {
      expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
      await back();
      expect(field.isConnected).toBe(true);
      expect(field.value).toBe('Nháp đang sửa');
      expect(mockedApi.libraryOpenBook).toHaveBeenCalledTimes(1);
      await click(action);
      await click('.ash-confirm [data-confirm="accept"]');
    }
    expect(document.querySelector('.ash-confirm')).toBeNull();
    expect(mockedApi.libraryOpenBook).toHaveBeenLastCalledWith(added[0].id);
  });

  it.each([
    ['Ghi chú lề', '[data-highlight-pin="hl-draft"]', 'library-back-to-shelf-btn'],
    ['Nhãn dấu trang', '[data-testid="pdf-bookmark-toggle"]', 'library-back-to-shelf-btn'],
    ['Ghi chú lề', '[data-highlight-pin="hl-draft"]', 'sidebar-open-shelf-btn'],
    ['Nhãn dấu trang', '[data-testid="pdf-bookmark-toggle"]', 'library-return-to-question-btn'],
  ])('giữ nháp %s khi hủy và chỉ rời Reader sau xác nhận (%s → %s)', async (label, open, exit) => {
    const book = setupBook();
    const returnToQuestion = vi.fn();
    await act(async () => root!.render(<LibraryView initialBookId={book.id} returnToQuestion={context}
      onReturnToQuestion={returnToQuestion} />));
    if (exit === 'library-back-to-shelf-btn') {
      await click('button[aria-label="Ẩn thanh bên"]');
    }
    const field = await editDraft(label, open);
    const leave = () => click(`[data-testid="${exit}"]`);
    await leave();
    expect(document.querySelectorAll('.ash-confirm[open]')).toHaveLength(1);
    expect(returnToQuestion).not.toHaveBeenCalled();
    await click('.ash-confirm [data-confirm="cancel"]');
    if (label === 'Nhãn dấu trang') await click(open);
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe('Nháp đang sửa');
    await leave();
    await click('.ash-confirm [data-confirm="accept"]');
    expect(document.querySelector('.ash-confirm')).toBeNull();
    if (exit === 'library-return-to-question-btn') expect(returnToQuestion).toHaveBeenCalledTimes(1);
    else expect(container!.querySelector('[data-testid="library-bookshelf"]')).toBeTruthy();
  });

  it('#80 #129 bật lọc khi đang ghép chữ giữ nguyên nháp của đoạn bị ẩn', async () => {
    const book = setupBook();
    mockedApi.flashcardCountsByBookHighlights.mockResolvedValue({ 'hl-draft': 1 });
    await act(async () => root!.render(<LibraryView initialBookId={book.id} />));
    const field = await editDraft('Ghi chú lề', '[data-highlight-pin="hl-draft"]');
    await click('[role="tab"]:last-child');
    await act(async () => {
      field.focus();
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Đang ghép chữ');
      field.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    });
    await click('.reader-toc [role="radio"]:last-child');
    expect(container!.querySelector('[data-highlight-card]')).toBeNull();
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe('Đang ghép chữ');
  });

  it('chọn highlight khác trong danh sách ghi chú vẫn giữ nháp đang sửa (#264)', async () => {
    const book = setupBook();
    const [first] = await mockedApi.libraryListHighlights(book.id);
    mockedApi.libraryListHighlights.mockResolvedValue([first, { ...first, id: 'hl-other', quotedText: 'Đoạn khác' }]);
    await act(async () => root!.render(<LibraryView initialBookId={book.id} />));
    const field = await editDraft('Ghi chú lề', '[data-highlight-pin="hl-draft"]');
    await act(async () => Array.from(container!.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      .find((tab) => tab.textContent?.startsWith('Ghi chú'))!.click());
    await click('[data-highlight-card="hl-other"] button');
    expect(document.querySelector('.ash-confirm')).toBeNull();
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe('Nháp đang sửa');
  });

  it('hiện câu 1-based và giữ thanh quay về khi rời trình đọc về tủ sách', async () => {
    const book = makeBook('book-return', 'Sách thử');
    mockedApi.libraryListBooks.mockResolvedValueOnce([book]);
    const back = vi.fn();
    await act(async () => root!.render(<LibraryView initialBookId={book.id} returnToQuestion={context} onReturnToQuestion={back} />));
    const btn = container!.querySelector('[data-testid="library-return-to-question-btn"]')!;
    expect(btn.textContent).toBe('Về câu #3');
    expect(btn.className).toContain('min-h-touch');
    await click('[data-testid="sidebar-open-shelf-btn"]');
    expect(container!.querySelector('[data-testid="library-bookshelf"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="library-return-to-question-btn"]')?.textContent).toBe('Về câu #3');
    await click('[data-testid="library-return-to-question-btn"]');
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('hiện nhãn preview và cho ẩn thanh quay về', async () => {
    const dismiss = vi.fn();
    await act(async () => root!.render(<LibraryView returnToQuestion={{ kind: 'preview', questionId: 301, externalId: 'QB-301' }}
      onReturnToQuestion={vi.fn()} onDismissReturnToQuestion={dismiss} />));
    expect(container!.querySelector('[data-testid="library-return-to-question-btn"]')?.textContent).toBe('Về QB-301');
    const btn = container!.querySelector('[data-testid="library-dismiss-return-btn"]')!;
    expect(btn.className).toContain('min-w-12');
    await click('[data-testid="library-dismiss-return-btn"]');
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it('giữ nháp khi hủy và chỉ xác nhận một lần khi quay về câu hỏi', async () => {
    const book = makeBook('book-dirty', 'Sách thử');
    mockedApi.libraryListBooks.mockResolvedValueOnce([book]);
    mockedApi.libraryListHighlights.mockResolvedValueOnce([{
      id: 'hl-return', bookId: book.id, pageIndex: 0, rects: [], colorKey: 'teal',
      quotedText: 'Nội dung học tập', noteText: '', termTags: [], createdMs: 1, updatedMs: 1,
    }]);
    const back = vi.fn();
    await act(async () => root!.render(<LibraryView initialBookId={book.id} returnToQuestion={context} onReturnToQuestion={back} />));
    const tab = [...container!.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(b => b.textContent?.includes('Ghi chú'))!;
    await act(async () => tab.click());
    await click('[data-testid="sidebar-hl-cloze-hl-return"]');
    const edit = container!.querySelector<HTMLTextAreaElement>('[aria-label="Nội dung thẻ Cloze"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(edit, 'Nháp chưa lưu');
      edit.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('[data-testid="library-return-to-question-btn"]');
    expect(document.querySelectorAll('dialog.ash-confirm[open]')).toHaveLength(1);
    expect(back).not.toHaveBeenCalled();
    await click('dialog.ash-confirm [data-confirm="cancel"]');
    expect(edit.value).toBe('Nháp chưa lưu');
    await click('[data-testid="library-return-to-question-btn"]');
    await click('dialog.ash-confirm [data-confirm="accept"]');
    expect(back).toHaveBeenCalledTimes(1);
    expect(document.querySelector('dialog.ash-confirm')).toBeNull();
    expect(container!.querySelector('.inline-cloze-drawer')).toBeNull();
  });
});

describe('LibraryView Android multi-PDF SAF & post-import sync', () => {
  it('android_pdf_cancel_is_neutral_and_retry_still_reports_a_real_failure', async () => {
    const cancelled = 'plugin invoke failed: Người dùng đã hủy chọn tệp PDF';
    const failure = 'plugin invoke failed: Không nhận được URI tệp PDF từ hệ thống';
    mockedApi.libraryPickAndImportPdfsAndroid.mockRejectedValueOnce(cancelled);

    await act(async () => { root!.render(<LibraryView />); });
    const button = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('Nhập giáo trình PDF'),
    )!;

    await act(async () => { button.click(); });
    expect(container!.querySelector('[role="alert"]')).toBeNull();
    expect(container!.querySelector('[role="status"]')?.textContent).toBe('Đã hủy chọn tệp.');
    expect(container!.textContent).not.toContain('plugin invoke failed');
    expect(button.disabled).toBe(false);

    mockedApi.libraryPickAndImportPdfsAndroid.mockRejectedValueOnce(failure);
    await act(async () => { button.click(); });
    expect(container!.querySelector('[role="status"]')).toBeNull();
    expect(container!.querySelector('[role="alert"]')?.textContent).toMatch(/Không đọc được tệp.*Hãy .*Tải xuống/);
    expect(mockedApi.libraryPickAndImportPdfsAndroid).toHaveBeenCalledTimes(2);
    expect(mockedApi.libraryListBooks).toHaveBeenCalledTimes(1);
    expect(mockedApi.syncGetStatus).not.toHaveBeenCalled();
    expect(mockedApi.syncGoogleRunNow).not.toHaveBeenCalled();
  });

  it('android_pdf_does_not_hide_a_different_error_containing_the_cancel_message', async () => {
    const failure = 'Người dùng đã hủy chọn tệp PDF: lỗi khi đóng trình chọn';
    mockedApi.libraryPickAndImportPdfsAndroid.mockRejectedValueOnce(new Error(failure));
    await act(async () => { root!.render(<LibraryView />); });
    const button = Array.from(container!.querySelectorAll('button')).find(
      (b) => b.textContent?.includes('Nhập giáo trình PDF'),
    )!;
    await act(async () => { button.click(); });
    expect(container!.querySelector('[role="alert"]')?.textContent).toMatch(/Không nhập được sách.*Hãy/);
    expect(container!.querySelector('[role="status"]')).toBeNull();
  });

  it('android_multi_pdf_import_shows_batch_summary_and_one_tap_sync_banner', async () => {
    const book1 = makeBook('11111111-1111-4111-8111-111111111111', 'Miller 9e');
    const book2 = makeBook('22222222-2222-4222-8222-222222222222', 'Barash 8e');
    mockedApi.libraryListBooks
      .mockResolvedValueOnce([])
      .mockResolvedValue([book1, book2]);
    mockedApi.libraryPickAndImportPdfsAndroid.mockResolvedValueOnce({
      imported: [
        { book: book1, deduplicated: false },
        { book: book2, deduplicated: false },
      ],
      deduplicated: [{ book: book1, deduplicated: true }],
      failed: [{ displayName: 'broken.pdf', reason: 'invalid PDF header' }],
    });
    mockedApi.syncGetStatus.mockResolvedValueOnce({
      deviceId: 'dev-android',
      syncStatus: 'ready',
      driveFolderId: 'drv-1',
      driveFolderName: 'AnesthesiaStudyHub',
      accountLabel: 'bs@example.org',
      pendingOutboxCount: 0,
      appliedEventsCount: 10,
      lastSuccessfulSyncMs: 1000,
      lastErrorCode: null,
      oauthConfigured: true,
      hasSealedToken: true,
    });
    mockedApi.syncGoogleRunNow.mockResolvedValueOnce({
      uploadedEvents: 0,
      uploadedBlobs: 0,
      pulledEnvelopes: 1,
      syncedAtMs: 2000,
      applyReport: {
        envelopesProcessed: 1,
        eventsApplied: 6,
        eventsSkipped: 0,
        eventsDeferred: 0,
        blobsImported: 0,
        fsrsCardsReplayed: 0,
        sessionsImported: 0,
      },
    });

    await act(async () => {
      root!.render(<LibraryView />);
    });

    const importBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nhập giáo trình PDF'),
    ) as HTMLButtonElement;
    expect(importBtn).toBeDefined();

    await act(async () => {
      importBtn.click();
    });

    expect(mockedApi.libraryPickAndImportPdfsAndroid).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[data-testid="library-bookshelf"]')).not.toBeNull();
    const statusText = container!.querySelector('[role="status"]')?.textContent ?? '';
    expect(statusText).toContain('Đã nhập 2 sách');
    expect(statusText).toContain('1 trùng lặp');
    expect(statusText).toContain('1 lỗi');
    expect(statusText).toContain('Hãy tải lại hoặc chọn tệp PDF khác.');
    expect(statusText).not.toContain('invalid PDF header');

    const syncBtn = container!.querySelector(
      '[data-testid="library-post-import-sync-btn"]',
    ) as HTMLButtonElement;
    expect(syncBtn).not.toBeNull();

    await act(async () => {
      syncBtn.click();
    });

    expect(mockedApi.syncGoogleRunNow).toHaveBeenCalledTimes(1);
    expect(mockedApi.libraryListBooks).toHaveBeenCalledTimes(3);
    expect(container!.querySelector('[data-testid="library-post-import-sync-btn"]')).toBeNull();
  });

  it('android_multi_pdf_import_hides_sync_banner_when_drive_not_ready', async () => {
    const book1 = makeBook('33333333-3333-4333-8333-333333333333', 'Stoelting');
    mockedApi.libraryListBooks
      .mockResolvedValueOnce([])
      .mockResolvedValue([book1]);
    mockedApi.libraryPickAndImportPdfsAndroid.mockResolvedValueOnce({
      imported: [{ book: book1, deduplicated: false }],
      deduplicated: [],
      failed: [],
    });
    mockedApi.syncGetStatus.mockResolvedValueOnce({
      deviceId: 'dev-android',
      syncStatus: 'disabled',
      driveFolderId: null,
      driveFolderName: 'AnesthesiaStudyHub',
      accountLabel: null,
      pendingOutboxCount: 0,
      appliedEventsCount: 0,
      lastSuccessfulSyncMs: null,
      lastErrorCode: null,
      oauthConfigured: false,
      hasSealedToken: false,
    });

    await act(async () => {
      root!.render(<LibraryView />);
    });

    const importBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nhập giáo trình PDF'),
    ) as HTMLButtonElement;

    await act(async () => {
      importBtn.click();
    });

    expect(mockedApi.libraryPickAndImportPdfsAndroid).toHaveBeenCalledTimes(1);
    expect(container!.querySelector('[data-testid="library-post-import-sync-btn"]')).toBeNull();
  });

  it('android_bookshelf_exposes_multi_pdf_labels_and_390px_safe_layout', async () => {
    const book = makeBook('44444444-4444-4444-8444-444444444444', 'Miller 9e');
    const book2 = makeBook('55555555-5555-4555-8555-555555555555', 'Barash 8e');
    mockedApi.libraryListBooks.mockResolvedValueOnce([]);

    await act(async () => {
      root!.render(<LibraryView />);
    });

    const emptyImportBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nhập giáo trình PDF'),
    );
    expect(emptyImportBtn).toBeDefined();

    mockedApi.libraryListBooks.mockResolvedValueOnce([book]);
    await act(async () => {
      root!.render(<LibraryView key="with-book" />);
    });

    const shelf = container!.querySelector('[data-testid="library-bookshelf"]') as HTMLElement;
    expect(shelf.className).toContain('pb-28');

    const headerImportBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nhập giáo trình PDF'),
    );
    expect(headerImportBtn).toBeDefined();

    // Tủ 1 sách: ẩn ô tìm kiếm thừa & hiển thị Kệ Bảo tàng Thuần Bìa và đúng một nút nhập
    expect(container!.querySelector('input[aria-label="Tìm sách trong tủ sách"]')).toBeNull();
    expect(container!.querySelector('.bookshelf-grid')?.getAttribute('data-layout')).toBe('museum');
    expect(Array.from(shelf.querySelectorAll('button')).filter(b => /Nhập|Thêm/.test(b.textContent!))).toHaveLength(1);
    expect(container!.querySelector('button[aria-label="Xóa sách Miller 9e"]')).toBeNull();

    const moreBtn = container!.querySelector(
      `[data-testid="bookshelf-more-${book.id}"]`,
    ) as HTMLButtonElement;
    expect(moreBtn).not.toBeNull();
    expect(moreBtn.className).toContain('min-h-touch');
    await act(async () => {
      moreBtn.click();
    });

    const delBtn = container!.querySelector(
      'button[aria-label="Xóa sách Miller 9e"]',
    ) as HTMLButtonElement;
    await act(async () => {
      delBtn.click();
    });
    const confirmDelBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Xác nhận xóa'),
    ) as HTMLButtonElement;
    expect(confirmDelBtn.parentElement?.className).toContain('flex-wrap');

    // Tủ >= 2 sách: hiển thị ô tìm kiếm responsive min-w-0 + max-w-full + md:min-w-60 (đủ chỗ placeholder ở 1280px)
    mockedApi.libraryListBooks.mockResolvedValueOnce([book, book2]);
    await act(async () => {
      root!.render(<LibraryView key="two-books" />);
    });
    const searchInput = container!.querySelector(
      'input[aria-label="Tìm sách trong tủ sách"]',
    ) as HTMLInputElement;
    const searchLabel = searchInput.closest('label') as HTMLLabelElement;
    expect(searchLabel.className).toContain('min-w-0');
    expect(searchLabel.className).toContain('max-w-full');
    expect(searchLabel.className).toContain('md:min-w-60');
    expect(searchLabel.className).not.toContain('md:min-w-[210px]');
    expect(searchLabel.className).not.toContain('sm:');
  });
});

describe('LibraryView · trở về tủ sách', () => {
  const ninth = { ...makeBook('aaaaaaaa-1111-4111-8111-111111111111', 'Sách thử'), authors: 'Ấn bản thứ 9' };
  const tenth = { ...makeBook('aaaaaaaa-2222-4222-8222-222222222222', 'Sách thử'), authors: 'Ấn bản thứ 10' };
  const shelf = () => container!.querySelector<HTMLElement>('[data-testid="library-bookshelf"]')!;
  const search = () => shelf().querySelector<HTMLInputElement>('input[type="search"]')!;
  const cover = (id: string) => shelf().querySelector<HTMLButtonElement>(
    `[data-library-book-card="${id}"] button[aria-label^="Mở sách"]`,
  )!;
  const button = (label: string) => [...container!.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label,
  )!;
  const click = async (el: HTMLButtonElement) => {
    await act(async () => { el.click(); });
  };
  const back = () => click(
    container!.querySelector<HTMLButtonElement>('[data-testid="library-back-to-shelf-btn"], [data-testid="sidebar-open-shelf-btn"]')!,
  );
  const filter = async (value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search(), value);
      search().dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const mount = async (books = [ninth, tenth]) => {
    mockedApi.libraryListBooks.mockResolvedValueOnce(books);
    await act(async () => { root!.render(<LibraryView />); });
  };

  it('tên nút mở sách chứa nhãn bìa, trang, ấn bản, tiến độ và ghi chú kể cả khi ảnh lỗi', async () => {
    await mount([{ ...ninth, lastReadPageIndex: 3, highlightCount: 2 }, tenth]);
    function check(button: HTMLButtonElement) {
      const label = button.textContent!.trim().replace(/\s+/g, ' ');
      expect(button.getAttribute('aria-label')).toContain(label);
    }
    check(cover(ninth.id));
    check(cover(tenth.id));
    expect(cover(ninth.id).getAttribute('aria-label')).toMatch(/Sách thử Bản .*Tr\. 4 10% 40 tr\. · 2 ghi chú/);
    await act(async () => { cover(ninth.id).querySelector('img')!.dispatchEvent(new Event('error')); });
    check(cover(ninth.id));
  });

  it('#489 · Bàn đọc tiếp 1 chạm, lọc Đang đọc/Ghi chú, sắp xếp A–Z, xóa từ khóa và Bottom Sheet trên Android dọc', async () => {
    const recentBook = {
      ...makeBook('11111111-aaaa-4aaa-8aaa-111111111111', 'Zeta Atlas Siêu âm'),
      authors: 'Paul Winston, Daniel Vincent',
      citationAliases: ['Winston Atlas'],
      lastReadPageIndex: 11,
      lastOpenedMs: 2000,
      highlightCount: 3,
    };
    const peerBook = {
      ...makeBook('22222222-bbbb-4bbb-8bbb-222222222222', 'Alpha Guyton Sinh lý'),
      authors: 'John E. Hall',
      citationAliases: ['Guyton 15'],
      lastReadPageIndex: 4,
      lastOpenedMs: 1000,
      highlightCount: 0,
    };
    const unreadBook = {
      ...makeBook('33333333-cccc-4ccc-8ccc-333333333333', 'Barash Gây mê Lâm sàng'),
      authors: 'Bruce F. Cullen',
      lastReadPageIndex: null,
      lastOpenedMs: null,
      highlightCount: 0,
    };

    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
    const oldWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 752, writable: true });
    try {
      await mount([recentBook, peerBook, unreadBook]);

      // 1) Bàn đọc tiếp hiển thị sách gần nhất + nút CTA chính duy nhất + sách mở song song.
      const desk = shelf().querySelector<HTMLElement>('[data-testid="bookshelf-resume-desk"]')!;
      expect(desk).not.toBeNull();
      expect(desk.textContent).toContain('Zeta Atlas Siêu âm');
      expect(desk.textContent).toContain('Đọc tiếp tr. 12');
      expect(desk.textContent).toContain('Guyton 15');
      expect(shelf().querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(1);
      // Chưa mở không hiện rãnh progressbar thừa; chỉ 2 sách đã đọc có rãnh tiến độ trên thẻ.
      expect(shelf().querySelectorAll('.bookshelf-grid progress.book-cover-groove')).toHaveLength(2);
      expect(shelf().textContent).not.toContain('Chưa mở');

      // 2) Lọc Ghi chú bằng chuột và điều hướng mũi tên trên RadioGroup; tự ẩn Bàn đọc tiếp khi lọc.
      const radios = [...shelf().querySelectorAll<HTMLButtonElement>('[role="radio"]')];
      const allFilter = radios.find((b) => b.textContent?.trim() === 'Tất cả')!;
      const readingFilter = radios.find((b) => b.textContent?.includes('Đang đọc'))!;
      const hlFilter = radios.find((b) => b.textContent?.includes('Ghi chú'))!;
      await click(hlFilter);
      expect(shelf().querySelectorAll('[data-library-book-card]')).toHaveLength(1);
      expect(shelf().querySelector('[data-testid="bookshelf-resume-desk"]')).toBeNull();
      await act(async () => {
        hlFilter.focus();
        hlFilter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      });
      expect(document.activeElement).toBe(readingFilter);
      await click(readingFilter);
      expect(shelf().querySelectorAll('[data-library-book-card]')).toHaveLength(2);

      // Quay lại Tất cả và sắp xếp A–Z.
      await click(allFilter);
      await click(shelf().querySelector<HTMLButtonElement>('[data-testid="bookshelf-sort-btn"]')!);
      const titles = [...shelf().querySelectorAll('.book-cover-title')].map((el) => el.textContent);
      expect(titles[0]).toBe('Alpha Guyton Sinh lý');

      // 3) Ô lọc hiển thị nút xóa nhanh 48dp khi có chữ.
      await filter('Barash');
      expect(shelf().querySelectorAll('[data-library-book-card]')).toHaveLength(1);
      const clearBtn = shelf().querySelector<HTMLButtonElement>('button[aria-label="Xóa từ khóa tìm kiếm"]')!;
      expect(clearBtn).not.toBeNull();
      await click(clearBtn);
      expect(search().value).toBe('');
      expect(shelf().querySelectorAll('[data-library-book-card]')).toHaveLength(3);

      // 4) Trên Android dọc 752px, bấm nút ⋮ mở Bottom Sheet <dialog open> top-layer, đóng bằng Back/scrim.
      await click(shelf().querySelector<HTMLButtonElement>(`[data-testid="bookshelf-more-${unreadBook.id}"]`)!);
      const sheet = shelf().querySelector<HTMLDialogElement>('dialog.shelf-action-sheet')!;
      expect(sheet).not.toBeNull();
      expect(sheet.open).toBe(true);
      expect(sheet.getAttribute('aria-modal')).toBe('true');
      const sheetMenu = sheet.querySelector<HTMLElement>('[role="menu"]')!;
      expect(sheetMenu).not.toBeNull();
      expect(sheetMenu.textContent).toContain('Mở giáo trình');
      expect(sheetMenu.querySelector(`button[aria-label="Sửa thông tin ${unreadBook.title}"]`)).not.toBeNull();
      expect(sheetMenu.querySelector(`button[aria-label="Xóa sách ${unreadBook.title}"]`)).not.toBeNull();
      await act(async () => {
        expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
      });
      expect(shelf().querySelector('dialog.shelf-action-sheet')).toBeNull();

      // Mở lại Bottom Sheet và đóng bằng chạm vùng nền scrim.
      await click(shelf().querySelector<HTMLButtonElement>(`[data-testid="bookshelf-more-${unreadBook.id}"]`)!);
      const sheetAgain = shelf().querySelector<HTMLDialogElement>('dialog.shelf-action-sheet')!;
      expect(sheetAgain).not.toBeNull();
      await act(async () => {
        sheetAgain.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 0, clientY: 0 }));
      });
      expect(shelf().querySelector('dialog.shelf-action-sheet')).toBeNull();

      // 5) Bấm CTA Đọc tiếp mở đúng sách gần nhất.
      await click(shelf().querySelector<HTMLButtonElement>('[data-testid="bookshelf-resume-primary-btn"]')!);
      expect(mockedApi.libraryOpenBook).toHaveBeenCalledWith(recentBook.id);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: oldWidth, writable: true });
      ua.mockRestore();
    }
  });

  it('#489 · Popover lật lên/căn trái ở cạnh màn hình, giữ mở khi đang xóa lúc pointerdown ngoài và tự reset bộ lọc khi còn 1 sách', async () => {
    const readBook = {
      ...makeBook('44444444-dddd-4ddd-8ddd-444444444444', 'Miller Tập 1'),
      authors: 'Michael A. Gropper',
      lastReadPageIndex: 19,
      lastOpenedMs: 3000,
      highlightCount: 1,
    };
    const removableBook = {
      ...makeBook('55555555-eeee-4eee-8eee-555555555555', 'Morgan & Mikhail'),
      authors: 'John F. Butterworth',
      lastReadPageIndex: 2,
      lastOpenedMs: 1000,
      highlightCount: 0,
    };
    const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows NT 10.0');
    const platform = vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    const oldWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390, writable: true });
    let finishDelete: (() => void) | null = null;

    try {
      await mount([readBook, removableBook]);
      const shelfEl = shelf();
      const moreBtn = shelfEl.querySelector<HTMLButtonElement>(`[data-testid="bookshelf-more-${removableBook.id}"]`)!;

      // Giả lập vị trí gần đáy & gần mép trái (cột 1 trên cửa sổ Windows hẹp 390px) -> bật cả data-flip="up" và data-align="left".
      const shelfRectSpy = vi.spyOn(shelfEl, 'getBoundingClientRect').mockReturnValue({
        left: 0, top: 0, right: 390, bottom: 600, width: 390, height: 600, x: 0, y: 0, toJSON: () => ({}),
      });
      const btnRectSpy = vi.spyOn(moreBtn, 'getBoundingClientRect').mockReturnValue({
        left: 126, top: 500, right: 174, bottom: 548, width: 48, height: 48, x: 126, y: 500, toJSON: () => ({}),
      });
      try {
        // Bật bộ lọc Đang đọc trước khi xóa 1 trong 2 cuốn.
        const readingFilter = [...shelfEl.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(
          (b) => b.textContent?.includes('Đang đọc'),
        )!;
        await click(readingFilter);
        expect(shelfEl.querySelector('[data-testid="bookshelf-resume-desk"]')).toBeNull();

        await click(moreBtn);
        const popover = shelfEl.querySelector<HTMLElement>('.book-card-popover')!;
        expect(popover).not.toBeNull();
        expect(popover.dataset.flip).toBe('up');
        expect(popover.dataset.align).toBe('left');

        // Bấm Xóa sách -> Xác nhận xóa -> khi IPC đang chạy, pointerdown ngoài không được đóng popover.
        mockedApi.libraryDeleteBook.mockReturnValueOnce(new Promise<void>((resolve) => { finishDelete = resolve; }));
        await click(popover.querySelector<HTMLButtonElement>(`button[aria-label="Xóa sách ${removableBook.title}"]`)!);
        await click(shelfEl.querySelector<HTMLButtonElement>('[data-library-confirm-delete]')!);
        await act(async () => {
          document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        });
        expect(shelfEl.querySelector('.book-card-popover')).not.toBeNull();

        // Khi xóa xong còn 1 cuốn, bộ lọc tự đặt lại về Tất cả nên Bàn đọc tiếp không bị kẹt ẩn.
        await act(async () => { finishDelete?.(); });
        expect(shelfEl.querySelectorAll('[data-library-book-card]')).toHaveLength(1);
        expect(shelfEl.querySelector('[data-testid="bookshelf-resume-desk"]')).not.toBeNull();
      } finally {
        shelfRectSpy.mockRestore();
        btnRectSpy.mockRestore();
      }
    } finally {
      mockedApi.libraryDeleteBook.mockReset();
      mockedApi.libraryDeleteBook.mockResolvedValue(undefined);
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: oldWidth, writable: true });
      platform.mockRestore();
      ua.mockRestore();
    }
  });

  it('Back đóng form sạch trả focus về tùy chọn đúng cuốn khi hai cuốn trùng tên', async () => {
    await mount();
    const trigger = shelf().querySelector<HTMLButtonElement>(`[data-testid="bookshelf-more-${tenth.id}"]`)!;
    trigger.focus();
    await click(trigger);
    const edit = shelf().querySelector<HTMLButtonElement>('[aria-label^="Sửa thông tin"]')!;
    edit.focus();
    await click(edit);
    expect(edit.isConnected).toBe(false);
    shelf().querySelector<HTMLInputElement>('[aria-label="Tên sách"]')!.focus();
    await act(async () => {
      expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
    });
    expect(shelf().querySelector('form')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('chỉ mở sách khác từ kệ sau khi xác nhận bỏ nháp metadata', async () => {
    await mount();
    await click(shelf().querySelector(`[data-testid="bookshelf-more-${ninth.id}"]`)!);
    await click(button('Sửa thông tin'));
    const field = shelf().querySelector<HTMLInputElement>('[aria-label="Tên sách"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Nháp');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(cover(tenth.id));
    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
    await click(document.querySelector('.ash-confirm [data-confirm="cancel"]')!);
    expect(field.value).toBe('Nháp');
    await click(cover(tenth.id));
    await click(document.querySelector('.ash-confirm [data-confirm="accept"]')!);
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledExactlyOnceWith(tenth.id);
    await back();
    expect(shelf().querySelector('form')).toBeNull();
    expect(document.activeElement).toBe(cover(tenth.id));
  });

  it('lọc bằng bàn phím ẩn sách đang mở menu thì gỡ luôn lớp Back', async () => {
    await mount();
    await click(shelf().querySelector<HTMLButtonElement>(`[data-testid="bookshelf-more-${ninth.id}"]`)!);
    expect(shelf().querySelector('[role="menu"]')).toBeTruthy();
    search().focus();
    await filter('thứ 10');
    expect(cover(ninth.id)).toBeNull();
    expect(cover(tenth.id)).toBeTruthy();
    expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(true);
    await filter('');
    expect(shelf().querySelector('[role="menu"]')).toBeNull();
  });

  it('chỉ mở lại cùng trang khi có lệnh nhảy mới', async () => {
    mockedApi.libraryListBooks.mockResolvedValueOnce([ninth]);
    const jump = (seq: number) => act(async () => {
      root!.render(<LibraryView jumpTarget={{ bookId: ninth.id, pageIndex: 3, seq }} />);
    });
    await jump(1);
    await back();
    await jump(1);
    expect(shelf()).toBeTruthy();
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledTimes(1);
    await jump(2);
    expect(shelf()).toBeNull();
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledTimes(2);
  });

  it('giữ nguyên truy vấn, vị trí cuộn và đúng ID khi lần lượt mở hai cuốn cùng tên', async () => {
    await mount();
    await filter('  An ban  ');
    shelf().scrollTop = 284;
    await click(cover(tenth.id));
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledWith(tenth.id);
    await back();
    expect(search().value).toBe('  An ban  ');
    expect(shelf().scrollTop).toBe(284);
    expect(document.activeElement).toBe(cover(tenth.id));

    search().focus();
    await filter('thứ 9');
    expect(cover(tenth.id)).toBeNull();
    expect(document.activeElement).toBe(search());
    shelf().scrollTop = 0;
    await click(cover(ninth.id));
    await back();
    expect(search().value).toBe('thứ 9');
    expect(shelf().scrollTop).toBe(0);
    expect(document.activeElement).toBe(cover(ninth.id));
    expect(mockedApi.libraryListBooks).toHaveBeenCalledTimes(1);
  });

  it.each([
    { width: 390, shortHeight: 303, tileHeight: 319, remaining: 0.5 },
    { width: 780, shortHeight: 387, tileHeight: 335, remaining: 2 },
    { width: 1440, shortHeight: 387, tileHeight: 356, remaining: 0.375 },
  ])('hiện nút đang có tiêu điểm sau khi cửa sổ $width px thấp đi', async ({
    width, shortHeight, tileHeight, remaining,
  }) => {
    const originalRect = Element.prototype.getBoundingClientRect;
    const originalWidth = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')!.get!;
    const originalHeight = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')!.get!;
    let height = 977;
    const initialScroll = 1900;
    const shelfTop = 83;
    // Ở vị trí cuộn cũ, nút chỉ lộ 0.375–2 px sau khi đổi chiều cao.
    const tileAbsoluteTop = initialScroll + shelfTop + shortHeight - remaining;
    const widthSpy = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(
      function (this: Element) {
        return this.matches('.library-shelf') ? width : originalWidth.call(this);
      },
    );
    const heightSpy = vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(
      function (this: Element) {
        return this.matches('.library-shelf') ? height : originalHeight.call(this);
      },
    );
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: Element) {
        if (this.matches('.library-shelf')) return new DOMRect(0, shelfTop, width, height);
        const scroller = this.closest<HTMLElement>('.library-shelf');
        if (this.matches('.book-cover-trigger') && scroller) {
          return new DOMRect(12, tileAbsoluteTop - scroller.scrollTop, 216, tileHeight);
        }
        return originalRect.call(this);
      },
    );

    try {
      await mount();
      await filter('  An ban  ');
      shelf().scrollTop = initialScroll;
      await click(cover(tenth.id));
      height = shortHeight;
      await back();
      expect(search().value).toBe('  An ban  ');
      expect(document.activeElement).toBe(cover(tenth.id));
      expect(shelf().scrollTop).toBeGreaterThan(initialScroll);
      const rect = cover(tenth.id).getBoundingClientRect();
      expect(rect.top).toBeGreaterThanOrEqual(shelfTop + 8);
      if (tileHeight <= height - 16) {
        expect(rect.bottom).toBeLessThanOrEqual(shelfTop + height - 8);
      } else {
        expect(rect.top).toBe(shelfTop + 8);
        expect(rect.bottom).toBeGreaterThanOrEqual(shelfTop + height);
      }
    } finally {
      widthSpy.mockRestore();
      heightSpy.mockRestore();
      rectSpy.mockRestore();
    }
  });

  it('xóa từ khóa không khớp một lần, không chỉnh sửa sách', async () => {
    await mount();
    await filter('không có');
    expect(shelf().querySelectorAll('[data-library-book-card]')).toHaveLength(0);
    const clear = button('Xóa từ khóa');
    expect(clear).toBeDefined();
    await click(clear);
    expect(search().value).toBe('');
    expect(document.activeElement).toBe(search());
    expect(shelf().querySelectorAll('[data-library-book-card]')).toHaveLength(2);
    expect(button('Xóa từ khóa')).toBeUndefined();
    expect(mockedApi.libraryDeleteBook).not.toHaveBeenCalled();
    expect(mockedApi.libraryUpdateBookMetadata).not.toHaveBeenCalled();
    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
  });

  it('đưa tiêu điểm về ô tìm, không tự chọn cuốn cùng tên khi cuốn cũ bị xóa', async () => {
    await mount();
    await filter('thứ 10');
    await click(cover(tenth.id));
    await click(container!.querySelector<HTMLButtonElement>('[data-testid="sidebar-book-more-btn"]')!);
    await click(button('Xóa'));
    await click(button('Xác nhận xóa'));
    await back();
    expect(search().value).toBe('thứ 10');
    expect(document.activeElement).toBe(search());
    expect(button('Xóa từ khóa')).toBeDefined();
    expect(mockedApi.libraryDeleteBook).toHaveBeenCalledWith(tenth.id);
  });

  it('chọn nút nhập khi xóa cuốn cuối trong trình đọc', async () => {
    await mount([tenth]);
    await click(cover(tenth.id));
    await click(container!.querySelector<HTMLButtonElement>('[data-testid="sidebar-book-more-btn"]')!);
    await click(button('Xóa'));
    await click(button('Xác nhận xóa'));
    expect(search()).toBeNull();
    expect(document.activeElement).toBe(button('Nhập giáo trình PDF'));
  });

  it('không giành lại tiêu điểm đã chuyển ra ngoài tủ sách', async () => {
    await mount();
    await filter('thứ 10');
    await click(cover(tenth.id));
    const elsewhere = document.createElement('button');
    document.body.appendChild(elsewhere);
    try {
      elsewhere.focus();
      await back();
      expect(document.activeElement).toBe(elsewhere);
      expect(search().value).toBe('thứ 10');
    } finally {
      elsewhere.remove();
    }
  });

  it('không dùng lại điểm quay về cũ sau khi nhảy vào PDF từ ngoài tủ', async () => {
    await mount();
    await filter('thứ 10');
    await click(cover(tenth.id));
    await act(async () => {
      root!.render(<LibraryView jumpTarget={{ bookId: ninth.id, pageIndex: 0, seq: 1 }} />);
    });
    expect(mockedApi.libraryOpenBook).toHaveBeenLastCalledWith(ninth.id);
    await back();
    expect(search().value).toBe('');
    expect(document.activeElement).not.toBe(cover(tenth.id));
  });

  it.each([true, false])('Back sau khi mở sách vừa nhập trả focus về thông báo nếu còn, nếu không về bìa (còn thông báo: %s)', async (keepNotice) => {
    await mount();
    await filter('thứ 10');
    await click(cover(tenth.id));
    await back();
    const added = makeBook('bbbbbbbb-3333-4333-8333-333333333333', 'Sách vừa nhập');
    mockedApi.libraryPickAndImportPdfsAndroid.mockResolvedValueOnce({
      // Trùng thì thông báo ở lại tới khi đóng; nhập thành công thì đi cùng lúc mở sách.
      imported: keepNotice ? [] : [{ book: added, deduplicated: false }],
      deduplicated: keepNotice ? [{ book: added, deduplicated: true }] : [],
      failed: [],
    });
    mockedApi.libraryListBooks.mockResolvedValueOnce([added, ninth, tenth]);
    await click(button('Nhập giáo trình PDF'));
    expect(search().value).toBe('thứ 10');
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledExactlyOnceWith(tenth.id);
    button('Mở sách').focus();
    await click(button('Mở sách'));
    expect(mockedApi.libraryOpenBook).toHaveBeenLastCalledWith(added.id);
    expect(Boolean(container!.querySelector('[data-testid="library-import-notice"]'))).toBe(keepNotice);
    await act(async () => {
      expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
    });
    expect(search().value).toBe('');
    expect(cover(added.id)).not.toBeNull();
    expect(document.activeElement).toBe(keepNotice ? button('Mở sách') : cover(added.id));
  });

  it('shows_card_count_badges_and_creates_cloze_from_library_sidebar_highlights_tab', async () => {
    const book = makeBook('cccccccc-3333-4333-8333-333333333333', 'Miller Clinical');
    mockedApi.libraryListBooks.mockResolvedValueOnce([book]);
    mockedApi.libraryOpenBook.mockResolvedValueOnce({
      book,
      metadata: {
        bookId: book.id,
        pageCount: 10,
        firstPageWidthPt: 612,
        firstPageHeightPt: 792,
        title: book.title,
        author: null,
        openMs: 5,
      },
      position: null,
    });
    mockedApi.libraryListHighlights.mockResolvedValueOnce([
      {
        id: 'hl-lib-1',
        bookId: book.id,
        pageIndex: 2,
        rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.04 }],
        colorKey: 'teal',
        quotedText: 'Ketamine preserves airway reflexes',
        noteText: 'Liều khởi mê',
        termTags: [],
        createdMs: 1000,
        updatedMs: 1000,
      },
    ]);
    mockedApi.flashcardCountsByBookHighlights.mockResolvedValueOnce({ 'hl-lib-1': 1 });
    mockedApi.flashcardCreateCard.mockResolvedValueOnce({
      id: 'fc-lib-new',
      deckId: 'deck-default',
      deckName: 'Bộ thẻ mặc định',
      cardType: 'cloze',
      front: '{{...}} preserves airway reflexes',
      back: '',
      clozeTemplate: '{{c1::Ketamine}} preserves airway reflexes',
      extraNote: 'Liều khởi mê',
      imageRefs: [],
      sourceKind: 'libraryHighlight',
      sourceRef: { bookId: book.id, highlightId: 'hl-lib-1' },
      sourceQuestionId: null,
      sourceHighlightId: 'hl-lib-1',
      bookId: book.id,
      bookTitle: book.title,
      pageIndex: 2,
      isSuspended: false,
      dueEpochMs: 2000,
      createdMs: 2000,
      updatedMs: 2000,
    });

    const onDataChanged = vi.fn();
    await act(async () => {
      root!.render(<LibraryView initialBookId={book.id} onDataChanged={onDataChanged} />);
    });

    expect(mockedApi.flashcardCountsByBookHighlights).toHaveBeenCalledWith(book.id);

    const highlightsTab = Array.from(container!.querySelectorAll('[role="tab"]')).find((el) =>
      el.textContent?.includes('Ghi chú'),
    ) as HTMLButtonElement;
    await act(async () => {
      highlightsTab.click();
    });

    const badge = container!.querySelector('[data-testid="highlight-has-card-hl-lib-1"]') as HTMLElement;
    expect(badge).not.toBeNull();
    expect(badge.textContent).toBe('Đã có thẻ');

    const clozeBtn = container!.querySelector('[data-testid="sidebar-hl-cloze-hl-lib-1"]') as HTMLButtonElement;
    expect(clozeBtn.closest('button')).toBe(clozeBtn); // Not nested inside another button
    expect(clozeBtn.className).toContain('min-h-touch');

    await act(async () => {
      clozeBtn.click();
    });

    const drawer = container!.querySelector('.inline-cloze-drawer') as HTMLElement;
    expect(drawer).not.toBeNull();

    const ketamineChip = Array.from(
      drawer.querySelector('[data-testid="cloze-tap-tokens"]')!.querySelectorAll('button'),
    ).find((b) => b.textContent === 'Ketamine') as HTMLButtonElement;
    await act(async () => {
      ketamineChip.click();
    });

    const saveBtn = Array.from(drawer.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Lưu vào FSRS'),
    ) as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });

    expect(mockedApi.flashcardCreateCard).toHaveBeenCalledWith(
      expect.objectContaining({
        cardType: 'cloze',
        clozeTemplate: '{{c1::Ketamine}} preserves airway reflexes',
        sourceKind: 'libraryHighlight',
        sourceHighlightId: 'hl-lib-1',
      }),
    );
    expect(
      container!.querySelector('[data-testid="highlight-has-card-hl-lib-1"]')?.textContent,
    ).toBe('Đã có 2 thẻ');
    expect(onDataChanged).toHaveBeenCalledTimes(1);
  });

  it('chọn highlight khác trên trang PDF hỏi trước khi bỏ thẻ chưa lưu', async () => {
    const book = makeBook('book-switch', 'Miller Anesthesia');
    mockedApi.libraryListBooks.mockResolvedValueOnce([book]);
    mockedApi.libraryListHighlights.mockResolvedValue(['Ketamine', 'Propofol'].map((drug, i) => ({
      id: `hl-${drug}`, bookId: book.id, pageIndex: 0, rects: [{ x: 0.1, y: 0.2 + i / 5, w: 0.3, h: 0.04 }],
      colorKey: 'teal', quotedText: `Liều ${drug}`, noteText: '', termTags: [], createdMs: 1000, updatedMs: 1000,
    })));
    await act(async () => root!.render(<LibraryView initialBookId={book.id} />));
    const open = async (drug: string) => {
      await act(async () => container!.querySelector<HTMLButtonElement>(`[data-highlight-pin="hl-${drug}"]`)!.click());
      await act(async () => [...container!.querySelectorAll<HTMLButtonElement>('.annotation-footer button')]
        .find((b) => b.textContent === 'Tạo thẻ Cloze')!.click());
    };
    const template = () => container!.querySelector<HTMLTextAreaElement>('[aria-label="Nội dung thẻ Cloze"]')!.value;
    const answer = (key: string) => act(async () =>
      document.querySelector<HTMLButtonElement>(`.ash-confirm [data-confirm="${key}"]`)!.click());

    await open('Ketamine');
    await act(async () => [...container!.querySelectorAll<HTMLButtonElement>('.cloze-tap-tokens button')]
      .find((b) => b.textContent === 'Ketamine')!.click());
    await open('Propofol');
    expect(document.querySelector('.ash-confirm')?.textContent).toContain('Bỏ thẻ chưa lưu?');
    await answer('cancel');
    expect(template()).toBe('Liều {{c1::Ketamine}}');
    await open('Propofol');
    await answer('accept');
    expect(template()).toBe('Liều Propofol');
  });

  it('tạo thẻ ảnh từ thanh công cụ PDF trong LibraryView gọi onDataChanged ngay sau khi lưu', async () => {
    const book = makeBook('book-img-card', 'Miller Anesthesia');
    mockedApi.libraryListBooks.mockResolvedValueOnce([book]);
    mockedApi.libraryOpenBook.mockResolvedValueOnce({
      book,
      metadata: {
        bookId: book.id,
        pageCount: 10,
        firstPageWidthPt: 612,
        firstPageHeightPt: 792,
        title: book.title,
        author: null,
        openMs: 5,
      },
      position: null,
    });
    mockedInvoke.mockResolvedValue(1);
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:lib-img-card');
    URL.revokeObjectURL = vi.fn();

    const onDataChanged = vi.fn();
    try {
      await act(async () => {
        root!.render(<LibraryView initialBookId={book.id} onDataChanged={onDataChanged} />);
      });
      const createImgBtn = container!.querySelector<HTMLButtonElement>('button.oc-create')!;
      expect(createImgBtn).not.toBeNull();
      await act(async () => {
        createImgBtn.click();
      });

      const dialog = container!.querySelector<HTMLDialogElement>('dialog.oc-editor')!;
      expect(dialog).not.toBeNull();
      const img = dialog.querySelector('img')!;
      Object.defineProperties(img, { naturalWidth: { value: 800 }, naturalHeight: { value: 600 } });
      await act(async () => {
        img.dispatchEvent(new Event('load'));
      });
      const btnByText = (label: string) =>
        Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent === label)!;
      await act(async () => btnByText('Dùng vùng cắt').click());
      const img2 = dialog.querySelector('img')!;
      Object.defineProperties(img2, { naturalWidth: { value: 800 }, naturalHeight: { value: 600 } });
      await act(async () => {
        img2.dispatchEvent(new Event('load'));
      });
      await act(async () => btnByText('Thêm vùng').click());
      const textarea = dialog.querySelector<HTMLTextAreaElement>('textarea')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, 'Thanh quản');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => btnByText('Lưu 1 thẻ').click());
      await act(async () => btnByText('Xác nhận lưu').click());

      expect(mockedInvoke).toHaveBeenCalledWith('studio_save_image', expect.any(Object));
      expect(onDataChanged).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });
});

describe('LibraryView · thông báo nhập PDF (#270)', () => {
  const old = makeBook('old', 'Sách cũ');
  const added = makeBook('new', 'Sách mới');
  const notice = () => container!.querySelector<HTMLElement>('[data-testid="library-import-notice"]');
  const click = (selector: string) => act(async () => container!.querySelector<HTMLButtonElement>(selector)!.click());
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const importBooks = async (batch: Partial<Awaited<ReturnType<typeof ashApi.libraryPickAndImportPdfsAndroid>>>) => {
    mockedApi.libraryListBooks.mockResolvedValue([old]);
    await act(async () => root!.render(<LibraryView />));
    mockedApi.libraryListBooks.mockResolvedValue([old, added]);
    mockedApi.libraryPickAndImportPdfsAndroid.mockResolvedValueOnce({ imported: [], deduplicated: [], failed: [], ...batch });
    await click('[data-testid="bookshelf-import-btn"]');
  };
  const success = { imported: [{ book: added, deduplicated: false }] };
  beforeEach(() => {
    vi.useFakeTimers();
    mockedApi.syncGetStatus.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('thông báo ở tủ sách nằm ngoài vùng cuộn để không đẩy sách (#340)', async () => {
    await importBooks(success);
    const scroll = container!.querySelector('[data-testid="library-bookshelf"]')!;
    expect(scroll.querySelector('[data-library-book-card="old"]')).not.toBeNull();
    expect(scroll.contains(notice())).toBe(false);
    expect(notice()!.compareDocumentPosition(scroll) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('nhập thành công tự ẩn sau 5 giây, chỉ câu thông báo được đọc', async () => {
    await importBooks(success);
    expect(notice()!.querySelector('[role="status"]')!.textContent).toBe('Đã nhập Sách mới');
    expect(notice()!.closest('[role="status"], [aria-live]')).toBeNull();
    await wait(4900);
    expect(notice()).not.toBeNull();
    await wait(200);
    expect(notice()).toBeNull();
  });

  it('không ẩn khi con trỏ hoặc tiêu điểm ở trong, rời ra thì đếm lại', async () => {
    await importBooks(success);
    const pointer = (type: string, relatedTarget: Element | null) => act(async () => {
      notice()!.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', relatedTarget }));
    });
    await wait(3000);
    await pointer('pointerover', document.body);
    await wait(12000);
    expect(notice()).not.toBeNull();
    await pointer('pointerout', document.body);
    await wait(4900);
    expect(notice()).not.toBeNull();
    const open = container!.querySelector<HTMLButtonElement>('[data-testid="library-open-imported-book"]')!;
    await act(async () => open.focus());
    await wait(12000);
    expect(notice()).not.toBeNull();
    await act(async () => open.blur());
    await wait(5100);
    expect(notice()).toBeNull();
  });

  it.each([
    ['trùng', { deduplicated: [{ book: added, deduplicated: true }] }],
    ['lỗi', { ...success, failed: [{ displayName: 'x.pdf', reason: 'PDF hỏng' }] }],
  ])('có %s thì giữ qua cả lúc mở sách, không đọc lại, tới khi đóng', async (_label, batch) => {
    await importBooks(batch);
    await wait(20000);
    expect(notice()).not.toBeNull();
    await click('[data-library-book-card="old"] .book-cover-trigger');
    expect(notice()).not.toBeNull();
    expect(notice()!.querySelector('[role="status"]')).toBeNull();
    await click('[aria-label="Đóng thông báo nhập PDF"]');
    expect(notice()).toBeNull();
  });

  it('nhập thành công không theo sang sách khác', async () => {
    await importBooks(success);
    await click('[data-library-book-card="old"] .book-cover-trigger');
    expect(container!.querySelector('.pdf-reader')).not.toBeNull();
    expect(notice()).toBeNull();
  });

  it('nút đồng bộ hiện sau thì đếm lại, đang đồng bộ không ẩn, đồng bộ lỗi thì giữ', async () => {
    let ready!: (value: unknown) => void;
    mockedApi.syncGetStatus.mockReturnValueOnce(new Promise(resolve => { ready = resolve; }) as never);
    await importBooks(success);
    await wait(4000);
    await act(async () => ready({ syncStatus: 'ready', hasSealedToken: true }));
    await wait(4000);
    let fail!: (reason: unknown) => void;
    mockedApi.syncGoogleRunNow.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }) as never);
    await click('[data-testid="library-post-import-sync-btn"]');
    await wait(30000);
    expect(notice()).not.toBeNull();
    await act(async () => fail('Mất mạng'));
    await wait(30000);
    expect(notice()!.querySelector('[data-testid="library-post-import-sync-btn"]')).not.toBeNull();
  });
});

describe('LibraryView · thanh bên và tiêu điểm khi đổi cỡ cửa sổ (#270)', () => {
  const initialWidth = window.innerWidth;
  const resize = (width: number) => act(async () => {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width });
    window.dispatchEvent(new Event('resize'));
  });
  const get = (selector: string) => container!.querySelector<HTMLElement>(selector);
  const sidebar = () => get('.library-layout[data-pinned] > .reader-toc');
  const toggle = () => get('.reader-library-nav button[aria-expanded]')!;
  const open = async (width: number) => {
    mockedApi.libraryListBooks.mockResolvedValue([makeBook('a', 'Sách A')]);
    mockedApi.libraryListBookmarks.mockResolvedValue([
      { id: 'b', bookId: 'a', pageIndex: 0, label: 'Mốc A', createdMs: 0, updatedMs: 0 },
    ]);
    await resize(width);
    await act(async () => root!.render(<LibraryView initialBookId="a" />));
  };
  // Khung Reader đo được bề rộng thật như trong app: ở kệ thì giữ số cũ tới khi mở lại sách.
  let paneWidth: { mockRestore: () => void };
  beforeEach(() => {
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth')!.get!;
    paneWidth = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
      return this.matches('.library-reader-host') ? window.innerWidth : original.call(this);
    });
  });
  afterEach(async () => {
    paneWidth.mockRestore();
    await resize(initialWidth);
  });

  it('960 mở sách không ghim sẵn; tự mở thì ở lại; 1280 vẫn ghim; luôn đúng một h1', async () => {
    await open(960);
    expect(sidebar()).toBeNull();
    expect(container!.querySelectorAll('h1')).toHaveLength(1);
    expect(get('h1')!.textContent).toBe('Sách A');
    await resize(1280);
    expect(sidebar()).not.toBeNull();
    await resize(960);
    expect(sidebar()).toBeNull();
    await act(async () => toggle().click());
    expect(sidebar()).not.toBeNull();
    for (const width of [1280, 960, 600, 960]) await resize(width);
    expect(sidebar()).not.toBeNull();
    await act(async () => toggle().click());
    await resize(1280);
    expect(sidebar()).toBeNull();
    expect(container!.querySelectorAll('h1')).toHaveLength(1);
  });

  it.each([960, 600])('thu từ 1280 về %i: tiêu điểm sang nút tương ứng, không cướp ở nơi khác', async (width) => {
    await open(1280);
    get('.reader-toc [role="tab"]')!.focus();
    await resize(width);
    expect(document.activeElement).toBe(toggle());
    await resize(1280);
    expect(document.activeElement).toBe(toggle());
    get('[data-testid="sidebar-open-shelf-btn"]')!.focus();
    await resize(width);
    expect(document.activeElement).toBe(get('[data-testid="library-back-to-shelf-btn"]'));
    await resize(1280);
    expect(document.activeElement).toBe(get('[data-testid="sidebar-open-shelf-btn"]'));
    get('.ash-paper-surface')!.focus();
    await resize(width);
    expect(document.activeElement).toBe(get('.ash-paper-surface'));
    get('[data-testid="library-back-to-shelf-btn"]')!.focus();
    await act(async () => (document.activeElement as HTMLElement).blur());
    await resize(1280);
    expect(document.activeElement).toBe(document.body);
  });

  it.each([960, 800])('về kệ, thu về %i rồi mở lại sách thì tiêu điểm không nhảy vào Reader', async (width) => {
    await open(1280);
    const shelf = get('[data-testid="sidebar-open-shelf-btn"]')!;
    shelf.focus();
    await act(async () => shelf.click());
    await resize(width);
    await act(async () => get('[data-library-book-card="a"] .book-cover-trigger')!.click());
    expect(get('.pdf-reader')).not.toBeNull();
    expect(sidebar()).toBeNull();
    expect(get('.library-reader-host')!.contains(document.activeElement)).toBe(false);
  });

  it('đổi sách làm mất nút đang giữ tiêu điểm thì đổi cỡ sau đó không kéo tiêu điểm về', async () => {
    await open(1280);
    mockedApi.libraryListBooks.mockResolvedValue([makeBook('a', 'Sách A'), makeBook('b', 'Sách B')]);
    await act(async () => Array.from(container!.querySelectorAll<HTMLButtonElement>('.reader-toc button'))
      .find(b => b.textContent === 'Dấu (1)')!.click());
    const rename = Array.from(container!.querySelectorAll<HTMLButtonElement>('.reader-toc button'))
      .find(b => b.textContent === 'Đổi tên')!;
    rename.focus();
    expect(document.activeElement).toBe(rename);
    mockedApi.libraryListBookmarks.mockResolvedValue([]);
    await act(async () => root!.render(
      <LibraryView initialBookId="a" jumpTarget={{ bookId: 'b', pageIndex: 0, seq: 1 }} />));
    expect(rename.isConnected).toBe(false);
    expect(get('h1')!.textContent).toBe('Sách B');
    await resize(960);
    expect(sidebar()).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('đang có dialog mở thì đổi cỡ không kéo tiêu điểm ra ngoài', async () => {
    await open(1280);
    get('.reader-toc [role="tab"]')!.focus();
    const dialog = document.createElement('dialog');
    dialog.open = true;
    document.body.append(dialog);
    try {
      await resize(960);
      expect(sidebar()).toBeNull();
      expect(document.activeElement).toBe(document.body);
    } finally { dialog.remove(); }
  });

  it('nới từ ngăn kéo sang ghim giữ tiêu điểm ở nút thanh bên', async () => {
    await open(600);
    toggle().focus();
    await act(async () => toggle().click());
    get('.toc-sheet [role="tab"]')!.focus();
    await resize(960);
    expect(sidebar()).not.toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  it('đang sửa dở trong thanh bên thì thu về 960 không mất nháp', async () => {
    await open(1280);
    const press = (text: string) => act(async () => Array.from(container!.querySelectorAll<HTMLButtonElement>('.reader-toc button'))
      .find(b => b.textContent === text || b.getAttribute('aria-label') === text)!.click());
    await press('Dấu (1)');
    await press('Đổi tên');
    const field = get('[aria-label="Sửa nhãn dấu trang"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Nháp mới');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await resize(960);
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe('Nháp mới');
  });

  const type = (selector: string, value: string) => act(async () => {
    const field = get(selector) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const press = (text: string) => act(async () => Array.from(container!.querySelectorAll<HTMLButtonElement>('.reader-toc button'))
    .find(b => b.textContent === text || b.getAttribute('aria-label') === text)!.click());
  const label = () => get('[aria-label="Sửa nhãn dấu trang"]') as HTMLInputElement | null;

  it.each([[1280, 600], [600, 1280], [600, 960]])('qua mốc ghim %i → %i rồi về thì còn nguyên nháp dấu trang (#340)', async (from, to) => {
    await open(from);
    if (from < 888) await act(async () => toggle().click());
    await press('Dấu (1)');
    await press('Đổi tên');
    await type('[aria-label="Sửa nhãn dấu trang"]', 'Nháp mới');
    for (const width of [to, from]) {
      await resize(width);
      expect(label()?.value).toBe('Nháp mới');
      expect(get('.toc-sheet .reader-toc') !== null).toBe(width < 888);
      expect(sidebar() !== null).toBe(width >= 888);
    }
  });

  it('qua mốc ghim thì còn nguyên nháp thông tin sách (#340)', async () => {
    await open(1280);
    await press('Tùy chọn sách');
    await act(async () => Array.from(container!.querySelectorAll<HTMLButtonElement>('.reader-toc [role="menuitem"]'))
      .find(b => b.textContent?.includes('Sửa'))!.click());
    await type('.reader-toc form input', 'Tên đang sửa');
    await resize(600);
    expect((get('.toc-sheet .reader-toc form input') as HTMLInputElement).value).toBe('Tên đang sửa');
  });

  it('thu hẹp khi đang hỏi bỏ nháp thì coi như ở lại, ngăn kéo vẫn đóng được (#340)', async () => {
    await open(1280);
    await press('Dấu (1)');
    await press('Đổi tên');
    await type('[aria-label="Sửa nhãn dấu trang"]', 'Nháp mới');
    await act(async () => get('[data-testid="sidebar-open-shelf-btn"]')!.click());
    expect(document.querySelector('dialog.ash-confirm')).not.toBeNull();
    await resize(600);
    expect(document.querySelector('dialog.ash-confirm')).toBeNull();
    expect(label()?.value).toBe('Nháp mới');
    await act(async () => get('[aria-label="Đóng mục lục"]')!.click());
    expect(document.querySelector('dialog.ash-confirm')).not.toBeNull();
    await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="cancel"]')!.click());
    expect(label()?.value).toBe('Nháp mới');
  });

  it('thu hẹp khi không có nháp thì không tự mở ngăn kéo (#340)', async () => {
    await open(1280);
    await resize(600);
    expect(get('.toc-sheet .reader-toc')).toBeNull();
  });

  it('nháp đã bỏ thì không sống lại khi mở lại thanh bên (#340)', async () => {
    await open(1280);
    await press('Dấu (1)');
    await press('Đổi tên');
    await type('[aria-label="Sửa nhãn dấu trang"]', 'Nháp mới');
    await resize(600);
    await act(async () => get('[aria-label="Đóng mục lục"]')!.click());
    await act(async () => Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
      .find(b => /^Bỏ /.test(b.textContent ?? ''))!.click());
    expect(get('.toc-sheet .reader-toc')).toBeNull();
    await act(async () => toggle().click());
    expect(get('.toc-sheet .reader-toc')).not.toBeNull();
    expect(label()).toBeNull();
  });
});

describe('LibraryView · Windows multi-PDF import', () => {
  beforeEach(() => {
    mockedApi.spikeGetRuntimeInfo.mockResolvedValue({
      platform: 'windows',
      dataRoot: 'D:\\ash\\data',
      booksDir: 'D:\\ash\\data\\library\\books',
      maxCacheBytes: 256 * 1024 * 1024,
      maxOpenDocs: 4,
    });
  });

  it('#211: đổi kho khi chọn PDF thì từ chối nhập và giải thích', async () => {
    mockedApi.libraryPickPdfFiles.mockImplementationOnce(async () => {
      invalidateStoreGeneration();
      return ['test.pdf'];
    });
    await act(async () => root!.render(<LibraryView />));
    await act(async () => Array.from(container!.querySelectorAll('button'))
      .find(b => b.textContent?.includes('Nhập giáo trình PDF'))!.click());
    expect(mockedApi.libraryImportPdfPaths).not.toHaveBeenCalled();
    expect(container!.textContent).toContain('Kho dữ liệu đã thay đổi');
  });

  it('windows_cancel_pick_does_nothing_cleanly', async () => {
    mockedApi.libraryPickPdfFiles.mockResolvedValueOnce([]);
    await act(async () => {
      root!.render(<LibraryView />);
    });
    const importBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nhập giáo trình PDF'),
    ) as HTMLButtonElement;
    await act(async () => {
      importBtn.click();
    });
    expect(mockedApi.libraryPickPdfFiles).toHaveBeenCalledTimes(1);
    expect(mockedApi.libraryImportPdfPaths).not.toHaveBeenCalled();
    expect(container!.querySelector('[role="alert"]')).toBeNull();
    expect(container!.querySelector('[role="status"]')).toBeNull();
  });

  it('Windows chỉ mở PDF vừa nhập khi bấm Mở sách', async () => {
    const book = makeBook('win-single-1', 'Stoelting Pharmacology');
    mockedApi.libraryPickPdfFiles.mockResolvedValueOnce(['D:\\PDFs\\stoelting.pdf']);
    mockedApi.libraryImportPdfPaths.mockResolvedValueOnce({
      imported: [{ book, deduplicated: false }],
      deduplicated: [],
      failed: [],
    });
    mockedApi.libraryListBooks
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([book]);

    await act(async () => {
      root!.render(<LibraryView />);
    });
    const importBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nhập giáo trình PDF'),
    ) as HTMLButtonElement;
    await act(async () => {
      importBtn.click();
    });

    expect(mockedApi.libraryImportPdfPaths).toHaveBeenCalledWith(['D:\\PDFs\\stoelting.pdf']);
    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
    const status = container!.querySelector('.shelf-notices [role="status"]')!;
    expect(status.textContent).toContain('Đã nhập Stoelting Pharmacology');
    const open = Array.from(status.parentElement!.querySelectorAll('button')).find(b => b.textContent === 'Mở sách')!;
    await act(async () => open.click());
    expect(mockedApi.libraryOpenBook).toHaveBeenCalledExactlyOnceWith('win-single-1');
    expect(container!.querySelector('[data-testid="library-bookshelf"]')).toBeNull();
  });

  it('windows_multi_pdf_shows_batch_summary_without_opening_reader', async () => {
    const book1 = makeBook('win-batch-1', 'Miller 9e');
    const book2 = makeBook('win-batch-2', 'Barash 8e');
    mockedApi.libraryPickPdfFiles.mockResolvedValueOnce([
      'D:\\PDFs\\miller.pdf',
      'D:\\PDFs\\barash.pdf',
      'D:\\PDFs\\corrupt.pdf',
    ]);
    mockedApi.libraryImportPdfPaths.mockResolvedValueOnce({
      imported: [{ book: book1, deduplicated: false }],
      deduplicated: [{ book: book2, deduplicated: true }],
      failed: [{ displayName: 'corrupt.pdf', reason: 'PDF không hợp lệ' }],
    });
    mockedApi.libraryListBooks
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([book1, book2]);

    await act(async () => {
      root!.render(<LibraryView />);
    });
    const importBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Nhập giáo trình PDF'),
    ) as HTMLButtonElement;
    await act(async () => {
      importBtn.click();
    });

    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="library-bookshelf"]')).not.toBeNull();
    const statusText = container!.querySelector('[role="status"]')?.textContent ?? '';
    expect(statusText).toContain('Đã nhập 1 sách');
    expect(statusText).toContain('1 trùng lặp');
    expect(statusText).not.toContain('SHA-256');
    expect(statusText).toContain('1 lỗi');
    expect(statusText).toContain('corrupt.pdf');
  });

  it('windows_batch_import_stays_on_shelf_for_imported_plus_dedup_and_all_failed', async () => {
    const book1 = makeBook('win-mix-1', 'Miller 9e');
    const book2 = makeBook('win-mix-2', 'Barash 8e');
    mockedApi.libraryPickPdfFiles.mockResolvedValueOnce([
      'D:\\PDFs\\miller.pdf',
      'D:\\PDFs\\barash_dup.pdf',
    ]);
    mockedApi.libraryImportPdfPaths.mockResolvedValueOnce({
      imported: [{ book: book1, deduplicated: false }],
      deduplicated: [{ book: book2, deduplicated: true }],
      failed: [],
    });
    mockedApi.libraryListBooks
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([book1, book2]);

    await act(async () => {
      root!.render(<LibraryView />);
    });
    const importBtn = () =>
      Array.from(container!.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Nhập giáo trình PDF'),
      ) as HTMLButtonElement;
    await act(async () => {
      importBtn().click();
    });

    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="library-bookshelf"]')).not.toBeNull();
    expect(container!.querySelector('[role="status"]')?.textContent).toBe(
      'Đã nhập 1 sách · 1 trùng lặp (SHA-256)',
    );

    // All-failed batch also stays on bookshelf showing failure details
    mockedApi.libraryPickPdfFiles.mockResolvedValueOnce(['D:\\PDFs\\bad.pdf']);
    mockedApi.libraryImportPdfPaths.mockResolvedValueOnce({
      imported: [],
      deduplicated: [],
      failed: [{ displayName: 'bad.pdf', reason: 'invalid PDF file: missing %PDF- header' }],
    });
    await act(async () => {
      importBtn().click();
    });
    expect(mockedApi.libraryOpenBook).not.toHaveBeenCalled();
    expect(container!.querySelector('[data-testid="library-bookshelf"]')).not.toBeNull();
    expect(container!.querySelector('[role="status"]')?.textContent).toContain(
      'Đã nhập 0 sách · 1 lỗi (bad.pdf: Tệp không đúng định dạng PDF hoặc đã bị hỏng. Hãy tải lại hoặc chọn tệp PDF khác.)',
    );
  });

  it('T52/AC-10: ánh xạ book_pdf_missing, book_pdf_mismatch và stale_store_generation sang thông báo tiếng Việt rõ ràng', async () => {
    const book = makeBook('11111111-1111-4111-8111-111111111111', 'Miller 10e');
    mockedApi.libraryListBooks.mockResolvedValue([book]);

    for (const [errCode, expectedSub] of [
      ['book_pdf_missing', 'Không tìm thấy tệp PDF gốc'],
      ['book_pdf_mismatch', 'Hãy chọn đúng bản PDF gốc'],
      ['stale_store_generation', 'thế hệ mới'],
    ] as const) {
      mockedApi.libraryOpenBook.mockRejectedValueOnce(errCode);
      await act(async () => {
        root!.render(
          <LibraryView key={errCode} initialBookId={book.id} initialViewMode="reader" />,
        );
      });
      await act(async () => {
        await Promise.resolve();
      });
      const text = container!.textContent ?? '';
      expect(text).toContain(expectedSub);
      expect(text).not.toContain(errCode);
    }
  });

  it('RM-16d1 · Tủ sách và thanh bên dùng .ash-btn/.ash-seg, 0 lớp nút cũ, 0 disabled:opacity-*, 0 sm: và 0 md:min-h-* đè chạm', async () => {
    const assertCleanSurface = (scope: ParentNode, label: string) => {
      const elements = Array.from(scope.querySelectorAll<HTMLElement>('*'));
      for (const el of elements) {
        const cls = el.getAttribute('class') ?? '';
        expect(cls, `${label} còn lớp nút cũ`).not.toMatch(/\b(?:primary-btn|secondary-btn|ghost-btn|icon-btn|segmented-btn)\b/);
        expect(cls, `${label} còn disabled:opacity-*`).not.toMatch(/\bdisabled:opacity-/);
        expect(cls, `${label} còn sm: ngoài mốc chuẩn`).not.toMatch(/(?:^|\s)sm:/);
      }
      const controls = Array.from(scope.querySelectorAll<HTMLElement>('button, input, select, textarea'));
      expect(controls.length, `${label} thiếu điều khiển`).toBeGreaterThan(0);
      for (const el of controls) {
        if (
          el.hasAttribute('data-highlight-pin') ||
          el.getAttribute('data-testid') === 'pdf-search-input' ||
          el.getAttribute('data-testid') === 'pdf-peek-original-btn'
        ) continue;
        const cls = el.getAttribute('class') ?? '';
        expect(cls, `${label} · ${el.tagName}.${cls} còn md:min-h-* / md:h-* đè chạm`)
          .not.toMatch(/(?:^|\s)(?:sm|md|lg|xl|2xl):(?:min-)?h-(?:\d+(?:\.\d+)?|\[[^\]]+\])(?=\s|$)/);
        if (/\bmin-w-(?:12|touch)\b/.test(cls)) {
          expect(cls, `${label} · ${el.tagName}.${cls} còn md:min-w-0 đè chạm`)
            .not.toMatch(/(?:^|\s)(?:sm|md|lg|xl|2xl):min-w-0(?=\s|$)/);
        }
      }
    };

    const book1 = makeBook('11111111-1111-4111-8111-111111111111', 'Miller 10e');
    const book2 = makeBook('22222222-2222-4222-8222-222222222222', 'Barash 9e');
    mockedApi.libraryListBooks.mockResolvedValue([book1, book2]);

    await act(async () => {
      root!.render(<LibraryView />);
    });

    // Tủ sách (2 sách + mở menu thẻ + mở biểu mẫu sửa)
    const shelf = container!.querySelector('[data-testid="library-bookshelf"]')!;
    expect(shelf.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(1);
    assertCleanSurface(shelf, 'Tủ sách mặc định');

    await act(async () => {
      shelf.querySelector<HTMLButtonElement>(`[data-testid="bookshelf-more-${book1.id}"]`)!.click();
    });
    const editMenuBtn = shelf.querySelector<HTMLButtonElement>(`button[aria-label="Sửa thông tin ${book1.title}"]`);
    const deleteMenuBtn = shelf.querySelector<HTMLButtonElement>(`button[aria-label="Xóa sách ${book1.title}"]`);
    expect(editMenuBtn?.classList.contains('shelf-text-primary')).toBe(true);
    expect(editMenuBtn?.getAttribute('data-size')).toBe('sm');
    expect(deleteMenuBtn?.classList.contains('shelf-menu-danger')).toBe(true);
    expect(deleteMenuBtn?.getAttribute('data-size')).toBe('sm');
    assertCleanSurface(shelf, 'Tủ sách menu thẻ');

    await act(async () => {
      editMenuBtn!.click();
    });
    assertCleanSurface(shelf, 'Tủ sách sửa thông tin');

    // Reader + thanh bên mục lục 3 tab dùng .ash-seg-group/.ash-seg
    await act(async () => {
      root!.render(<LibraryView key="reader-ds" initialBookId={book1.id} initialViewMode="reader" />);
    });
    const tablist = container!.querySelector<HTMLElement>('.reader-toc [role="tablist"]');
    expect(tablist?.classList.contains('ash-seg-group')).toBe(true);
    const tabs = Array.from(tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []);
    expect(tabs).toHaveLength(3);
    for (const tab of tabs) {
      expect(tab.classList.contains('ash-seg')).toBe(true);
      expect(tab.classList.contains('min-h-touch')).toBe(true);
    }
    assertCleanSurface(container!, 'Reader + thanh bên');
  });

  it('RM-21 (#248) · Reader 1280 mở/đóng thanh bên không lặp nút và chữ tên sách, giữ aria, điện thoại và cửa sổ hẹp đủ nút', async () => {
    const book1 = makeBook('11111111-1111-4111-8111-111111111111', 'Miller 10e');
    const book2 = makeBook('22222222-2222-4222-8222-222222222222', 'Barash 9e');
    mockedApi.libraryListBooks.mockResolvedValue([book1, book2]);

    const prevWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
    try {
      await act(async () => {
        root!.render(<LibraryView initialBookId={book1.id} initialViewMode="reader" />);
      });

      // 1) 1280px thanh bên MỞ (ghim): chỉ 1 nút Tủ sách (không còn "Kệ sách"), ẩn .pdf-hud-title nhưng giữ tên sách trong aria toolbar, không lặp nhãn "Mục lục".
      expect(container!.querySelector('[data-testid="library-back-to-shelf-btn"]')).toBeNull();
      const sidebarShelfBtn = container!.querySelector<HTMLButtonElement>('[data-testid="sidebar-open-shelf-btn"]')!;
      expect(sidebarShelfBtn).not.toBeNull();
      expect(sidebarShelfBtn.textContent).toBe('Tủ sách (2)');
      expect(container!.textContent).not.toContain('Kệ sách');

      const hideBtn = container!.querySelector<HTMLButtonElement>('button[aria-label="Ẩn thanh bên"]')!;
      expect(hideBtn).not.toBeNull();
      expect(hideBtn.textContent?.trim()).toBe('');
      expect(container!.querySelector('.pdf-hud-title')).toBeNull();
      expect(container!.querySelector('[role="group"][aria-label="Công cụ đọc PDF: Miller 10e"]')).not.toBeNull();

      // 2) Đóng thanh bên ở 1280px: hiện lại đủ nút Tủ sách, nút Mục lục và tiêu đề sách trên toolbar.
      await act(async () => { hideBtn.click(); });
      expect(container!.querySelector('[data-testid="sidebar-open-shelf-btn"]')).toBeNull();
      expect(container!.querySelector('[data-testid="library-back-to-shelf-btn"]')?.textContent).toBe('Tủ sách');
      expect(container!.querySelector('button[aria-label="Hiện mục lục"]')?.textContent).toBe('Mục lục');
      expect(container!.querySelector('.pdf-hud-title')?.textContent).toBe('Miller 10e');

      // 3) Cửa sổ hẹp 600px (không ghim được) & điện thoại 390px: luôn giữ đủ nút Tủ sách và Mục lục.
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 600 });
      await act(async () => { window.dispatchEvent(new Event('resize')); });
      expect(container!.querySelector('[data-testid="library-back-to-shelf-btn"]')).not.toBeNull();
      expect(container!.querySelector('button[aria-label="Hiện mục lục"]')).not.toBeNull();

      const uaSpy = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android 15');
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 390 });
      try {
        await act(async () => {
          root!.render(<LibraryView key="phone-390" initialBookId={book1.id} initialViewMode="reader" />);
        });
        expect(container!.querySelector('[data-testid="library-back-to-shelf-btn"]')).not.toBeNull();
        expect(container!.querySelector('button[aria-label="Hiện mục lục"]')).not.toBeNull();
      } finally {
        uaSpy.mockRestore();
      }
    } finally {
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: prevWidth });
    }
  });

  it('RM-23 (#253) · tự ẩn HUD ở màn ngang thấp Android, bật lại bằng chạm/bàn phím với IME guard và giữ HUD khi tìm kiếm/mở sheet/trình đọc màn hình', async () => {
    const book = makeBook('book-hud-253', 'Miller Landscape');
    mockedApi.libraryListBooks.mockResolvedValue([book]);
    const uaSpy = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 15)');
    const prevW = window.innerWidth;
    const prevH = window.innerHeight;
    const setSize = async (w: number, h: number) => {
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: w });
      Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: h });
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });
    };

    try {
      // 1) Mở trực tiếp ở điện thoại ngang 872x392 -> tự ẩn HUD và hiện nút khôi phục cho bàn phím/SR.
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 872 });
      Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: 392 });
      await act(async () => {
        root!.render(<LibraryView key="hud-land" initialBookId={book.id} initialViewMode="reader" />);
      });
      expect(container!.querySelector('.pdf-reader')?.getAttribute('data-hud-hidden')).toBe('true');
      const restoreBtn = container!.querySelector<HTMLButtonElement>('[data-testid="reader-show-hud-btn"]');
      expect(restoreBtn).not.toBeNull();

      // 2) IME composing / keyCode 229 KHÔNG được kích hoạt phím h hiện HUD.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', isComposing: true, bubbles: true }));
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', keyCode: 229, bubbles: true }));
      });
      expect(container!.querySelector('.pdf-reader')?.getAttribute('data-hud-hidden')).toBe('true');

      // 3) Nhấn phím h bình thường -> hiện lại HUD.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
      });
      expect(container!.querySelector('.pdf-reader')?.getAttribute('data-hud-hidden')).toBeNull();

      // 4) Bấm nút "Ẩn thanh công cụ" rồi khôi phục bằng nút keyboard/SR [data-testid="reader-show-hud-btn"].
      const hideBtn = Array.from(container!.querySelectorAll('button')).find(b => b.textContent?.includes('Ẩn thanh công cụ'))!;
      await act(async () => { hideBtn.click(); });
      expect(container!.querySelector('.pdf-reader')?.getAttribute('data-hud-hidden')).toBe('true');
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="reader-show-hud-btn"]')!.click();
      });
      expect(container!.querySelector('.pdf-reader')?.getAttribute('data-hud-hidden')).toBeNull();

      // 5) Đang xoay dọc (390x844) mở thanh Tìm kiếm, xoay sang ngang (872x392) -> KHÔNG tự ẩn HUD.
      await setSize(390, 844);
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="pdf-search-toggle"]')!.click();
      });
      expect(container!.querySelector('.pdf-search-bar')).not.toBeNull();
      await setSize(872, 392);
      expect(container!.querySelector('.pdf-reader')?.getAttribute('data-hud-hidden')).toBeNull();

      // 6) Đóng tìm kiếm, mở sheet Mục lục ở dọc, xoay ngang -> KHÔNG tự ẩn HUD.
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[aria-label="Đóng thanh tìm kiếm"]')!.click();
      });
      expect(container!.querySelector('.pdf-search-bar')).toBeNull();
      await setSize(390, 844);
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('button[aria-label="Hiện mục lục"]')!.click();
      });
      await setSize(872, 392);
      expect(container!.querySelector('.pdf-reader')?.getAttribute('data-hud-hidden')).toBeNull();
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('button[aria-label="Đóng mục lục"]')!.click();
      });

      // 7) Khi bàn phím đang focus trên HUD, xoay ngang KHÔNG tự ẩn HUD.
      await setSize(390, 844);
      document.documentElement.dataset.kbd = '1';
      container!.querySelector<HTMLButtonElement>('.pdf-hud-top button')?.focus();
      await setSize(872, 392);
      expect(container!.querySelector('.pdf-reader')?.getAttribute('data-hud-hidden')).toBeNull();
      delete document.documentElement.dataset.kbd;

      // 8) Xoay dọc bình thường -> xoay ngang -> tự ẩn; xoay lại dọc -> tự hiện lại.
      await setSize(390, 844);
      container!.querySelector<HTMLElement>('.pdf-reader .ash-paper-surface')?.focus();
      await setSize(872, 392);
      expect(container!.querySelector('.pdf-reader')?.getAttribute('data-hud-hidden')).toBe('true');
      await setSize(390, 844);
      expect(container!.querySelector('.pdf-reader')?.getAttribute('data-hud-hidden')).toBeNull();
    } finally {
      delete document.documentElement.dataset.kbd;
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: prevW });
      Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: prevH });
      uaSpy.mockRestore();
    }
  });
});

describe('Lưu thông tin sách chậm (#129)', () => {
  const setField = (label: string, value: string) => act(async () => {
    const input = container!.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    expect(input, label).not.toBeNull();
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const clickBtn = (matcher: (btn: HTMLButtonElement) => boolean, desc: string) => act(async () => {
    const scope = document.querySelector('.ash-confirm[open]') ?? container!;
    const btn = Array.from(scope.querySelectorAll<HTMLButtonElement>('button')).find(matcher);
    expect(btn, desc).toBeTruthy();
    btn!.click();
  });

  it.each(['shelf', 'reader'] as const)('#129: giữ tên sách đang ghép và cho lưu sau blur thiếu compositionend (%s)', async (mode) => {
    const book = makeBook('ime-book', 'Sách A');
    mockedApi.libraryListBooks.mockResolvedValue([book]);
    await act(async () => root!.render(<LibraryView initialBookId={book.id} initialViewMode={mode} />));
    await clickBtn(b => b.dataset.testid === (mode === 'reader' ? 'sidebar-book-more-btn' : 'bookshelf-more-ime-book'), 'menu');
    await clickBtn(b => !!b.textContent?.includes('Sửa thông tin'), 'sửa');
    await setField('Tên sách', 'Gửi đi');
    const submit = () => clickBtn(b => b.type === 'submit' && !!b.textContent?.includes('Lưu'), 'lưu');
    let finish!: () => void;
    mockedApi.libraryUpdateBookMetadata.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ ...book, title: 'Gửi đi' });
    }));
    await submit();
    const field = container!.querySelector<HTMLInputElement>('[aria-label="Tên sách"]')!;
    await act(async () => {
      field.focus();
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    });
    await act(async () => finish());
    expect(document.activeElement).toBe(field);
    await setField('Tên sách', 'Gõ tiếp');
    await act(async () => field.blur());
    mockedApi.libraryUpdateBookMetadata.mockResolvedValueOnce({ ...book, title: 'Gõ tiếp' });
    await submit();
    expect(mockedApi.libraryUpdateBookMetadata).toHaveBeenCalledTimes(2);
    expect(field.isConnected).toBe(false);
  });

  it('LibraryBookshelf: gõ thêm khi đang lưu thông tin sách giữ chữ và lưu tiếp được; lưu thường vẫn đóng; lưu lỗi giữ chữ', async () => {
    const bookA = makeBook('book-shelf-a', 'Sách A');
    const bookB = makeBook('book-shelf-b', 'Sách B');
    mockedApi.libraryListBooks.mockResolvedValue([bookA, bookB]);

    await act(async () => root!.render(<LibraryView />));

    // Mở biểu mẫu sửa sách A trên tủ sách
    await clickBtn((b) => b.dataset.testid === `bookshelf-more-${bookA.id}`, 'menu sách A');
    await clickBtn((b) => b.getAttribute('aria-label') === `Sửa thông tin ${bookA.title}`, 'sửa sách A');
    await setField('Tên sách', 'Tên đã gửi');

    let resolveFirst!: (book: LibraryBook) => void;
    mockedApi.libraryUpdateBookMetadata.mockReturnValueOnce(
      new Promise<LibraryBook>((resolve) => { resolveFirst = resolve; }),
    );
    await clickBtn((b) => b.type === 'submit' && (b.textContent?.includes('Lưu') ?? false), 'lưu lần 1');
    expect(mockedApi.libraryUpdateBookMetadata).toHaveBeenCalledTimes(1);

    // Gõ thêm trong lúc đang chờ lưu
    await setField('Tên sách', 'Tên gõ thêm');
    await act(async () => resolveFirst({ ...bookA, title: 'Tên đã gửi' }));

    // Biểu mẫu phải giữ mở với chữ mới gõ thêm
    const titleInput = container!.querySelector<HTMLInputElement>('input[aria-label="Tên sách"]');
    expect(titleInput).not.toBeNull();
    expect(titleInput?.value).toBe('Tên gõ thêm');

    // Lưu lần 2 bình thường (không gõ thêm) -> cập nhật đúng tên mới và đóng biểu mẫu
    mockedApi.libraryUpdateBookMetadata.mockResolvedValueOnce({ ...bookA, title: 'Tên gõ thêm' });
    await clickBtn((b) => b.type === 'submit' && (b.textContent?.includes('Lưu') ?? false), 'lưu lần 2');
    expect(mockedApi.libraryUpdateBookMetadata).toHaveBeenLastCalledWith(
      bookA.id,
      expect.objectContaining({ title: 'Tên gõ thêm' }),
    );
    expect(container!.querySelector('input[aria-label="Tên sách"]')).toBeNull();

    // Lưu lỗi -> giữ chữ và báo lỗi ở đúng màn tủ sách
    await clickBtn((b) => b.dataset.testid === `bookshelf-more-${bookA.id}`, 'menu sách A lần 2');
    await clickBtn((b) => b.getAttribute('aria-label') === 'Sửa thông tin Tên gõ thêm', 'sửa sách A lần 2');
    await setField('Tên sách', 'Tên bị lỗi');
    mockedApi.libraryUpdateBookMetadata.mockRejectedValueOnce(new Error('Kho bận tạm thời'));
    await clickBtn((b) => b.type === 'submit' && (b.textContent?.includes('Lưu') ?? false), 'lưu lỗi');
    expect(container!.querySelector<HTMLInputElement>('input[aria-label="Tên sách"]')?.value).toBe('Tên bị lỗi');
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Không thể hoàn tất thao tác');
  });

  it('LibraryBookshelf: sửa tác giả hoặc đang ghép chữ IME khi đang lưu không đóng mất chữ', async () => {
    const bookA = makeBook('book-shelf-a2', 'Sách A');
    mockedApi.libraryListBooks.mockResolvedValue([bookA]);

    await act(async () => root!.render(<LibraryView />));
    await clickBtn((b) => b.dataset.testid === `bookshelf-more-${bookA.id}`, 'menu sách A');
    await clickBtn((b) => b.getAttribute('aria-label') === `Sửa thông tin ${bookA.title}`, 'sửa sách A');
    await setField('Tác giả', 'Tác giả 1');

    // Khi đang ghép chữ IME (compositionstart), submit form không được gửi sớm
    const authorInput = container!.querySelector<HTMLInputElement>('input[aria-label="Tác giả"]')!;
    await act(async () => {
      authorInput.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    });
    await clickBtn((b) => b.type === 'submit' && (b.textContent?.includes('Lưu') ?? false), 'lưu khi đang ghép chữ');
    expect(mockedApi.libraryUpdateBookMetadata).not.toHaveBeenCalled();

    await act(async () => {
      authorInput.dispatchEvent(new Event('compositionend', { bubbles: true }));
    });

    let resolveA!: (book: LibraryBook) => void;
    mockedApi.libraryUpdateBookMetadata.mockReturnValueOnce(
      new Promise<LibraryBook>((resolve) => { resolveA = resolve; }),
    );
    await clickBtn((b) => b.type === 'submit' && (b.textContent?.includes('Lưu') ?? false), 'lưu A');

    // Đang ghép chữ thêm ở ô Tác giả khi A đang lưu -> lưu xong không được cắt ngang
    await act(async () => {
      authorInput.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    });
    await setField('Tác giả', 'Tác giả 1 đang ghép');
    await act(async () => resolveA({ ...bookA, authors: 'Tác giả 1' }));
    expect(container!.querySelector<HTMLInputElement>('input[aria-label="Tác giả"]')?.value).toBe('Tác giả 1 đang ghép');
  });

  it('LibrarySidebar: gõ thêm khi đang lưu thông tin sách giữ chữ và lưu tiếp được; lưu thường đóng; lưu lỗi giữ chữ', async () => {
    const prevW = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
    try {
      const bookA = makeBook('book-side-a', 'Sách Sidebar A');
      mockedApi.libraryListBooks.mockResolvedValue([bookA]);

      await act(async () => root!.render(<LibraryView initialBookId={bookA.id} initialViewMode="reader" />));
      await clickBtn((b) => b.getAttribute('aria-label') === 'Tùy chọn sách', 'mở tùy chọn sách');
      await clickBtn((b) => b.textContent?.trim() === 'Sửa thông tin', 'mở sửa thông tin');
      await setField('Tên sách', 'Tên sidebar gửi');

      let resolveFirst!: (book: LibraryBook) => void;
      mockedApi.libraryUpdateBookMetadata.mockReturnValueOnce(
        new Promise<LibraryBook>((resolve) => { resolveFirst = resolve; }),
      );
      await clickBtn((b) => b.type === 'submit' && (b.textContent?.includes('Lưu') ?? false), 'lưu sidebar 1');
      expect(mockedApi.libraryUpdateBookMetadata).toHaveBeenCalledTimes(1);

      // Đang chờ lưu mà gõ thêm
      await setField('Tên sách', 'Tên sidebar gõ thêm');
      await act(async () => resolveFirst({ ...bookA, title: 'Tên sidebar gửi' }));

      const input = container!.querySelector<HTMLInputElement>('input[aria-label="Tên sách"]');
      expect(input).not.toBeNull();
      expect(input?.value).toBe('Tên sidebar gõ thêm');

      // Lưu lần 2 không gõ thêm -> đóng biểu mẫu
      mockedApi.libraryUpdateBookMetadata.mockResolvedValueOnce({ ...bookA, title: 'Tên sidebar gõ thêm' });
      await clickBtn((b) => b.type === 'submit' && (b.textContent?.includes('Lưu') ?? false), 'lưu sidebar 2');
      expect(mockedApi.libraryUpdateBookMetadata).toHaveBeenLastCalledWith(
        bookA.id,
        expect.objectContaining({ title: 'Tên sidebar gõ thêm' }),
      );
      expect(container!.querySelector('input[aria-label="Tên sách"]')).toBeNull();

      // Lưu lỗi -> giữ chữ và báo lỗi
      await clickBtn((b) => b.getAttribute('aria-label') === 'Tùy chọn sách', 'mở tùy chọn sách 2');
      await clickBtn((b) => b.textContent?.trim() === 'Sửa thông tin', 'mở sửa thông tin 2');
      await setField('Tên sách', 'Tên sidebar lỗi');
      mockedApi.libraryUpdateBookMetadata.mockRejectedValueOnce(new Error('Lỗi ghi sidebar'));
      await clickBtn((b) => b.type === 'submit' && (b.textContent?.includes('Lưu') ?? false), 'lưu sidebar lỗi');
      expect(container!.querySelector<HTMLInputElement>('input[aria-label="Tên sách"]')?.value).toBe('Tên sidebar lỗi');
      expect(container!.querySelector('[data-error="true"]')?.textContent).toContain('Không thể hoàn tất thao tác');
    } finally {
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: prevW });
    }
  });
});

describe('LibraryView · Liên kết học PDF → QBank & Thẻ FSRS-5', () => {
  it('hiển thị huy hiệu khi có liên kết, ẩn khi rỗng hoặc isStrictExam, và báo lỗi trung thực khi IPC reject', async () => {
    const prevW = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1200 });
    try {
      const bookA = makeBook('book-links', 'Miller 10e');
      mockedApi.libraryListBooks.mockResolvedValue([bookA]);

      // 1) Có liên kết -> hiện huy hiệu & mở ngăn
      mockedApi.knowledgeListBookStudyLinks.mockResolvedValueOnce({
        bookId: bookA.id,
        questions: [
          {
            questionId: 77,
            externalId: 'Q-77',
            stemPreview: 'Câu hỏi Rocuronium',
            referenceSource: 'Miller 10e Ch. 24 tr. 688',
            pageIndex: 0,
            printedPage: '688',
            chapterHint: '24',
            pageApproximate: false,
            confidence: 'exact',
            masteryStatus: 'wrong',
            wrongAttempts: 1,
            totalAttempts: 1,
          },
        ],
        flashcards: [],
      });
      await act(async () => {
        root!.render(
          <LibraryView
            initialBookId={bookA.id}
            onOpenQuestionFromBook={vi.fn()}
          />,
        );
      });
      const pill = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-study-links-btn"]');
      expect(pill).not.toBeNull();
      expect(pill?.textContent).toContain('1 câu · 0 thẻ');

      // 2) Không có liên kết -> tự ẩn pill
      mockedApi.knowledgeListBookStudyLinks.mockResolvedValueOnce({
        bookId: bookA.id,
        questions: [],
        flashcards: [],
      });
      await act(async () => {
        root!.render(
          <LibraryView
            key="empty"
            initialBookId={bookA.id}
            onOpenQuestionFromBook={vi.fn()}
          />,
        );
      });
      expect(container!.querySelector('[data-testid="pdf-study-links-btn"]')).toBeNull();

      // 3) isStrictExam -> khóa hoàn toàn, không gọi IPC
      mockedApi.knowledgeListBookStudyLinks.mockClear();
      await act(async () => {
        root!.render(
          <LibraryView
            key="exam"
            initialBookId={bookA.id}
            isStrictExam={true}
            onOpenQuestionFromBook={vi.fn()}
          />,
        );
      });
      expect(container!.querySelector('[data-testid="pdf-study-links-btn"]')).toBeNull();
      expect(mockedApi.knowledgeListBookStudyLinks).not.toHaveBeenCalled();

      // 4) Lỗi đọc IPC -> hiện "Liên kết lỗi" trung thực
      mockedApi.knowledgeListBookStudyLinks.mockRejectedValueOnce(new Error('db_locked'));
      await act(async () => {
        root!.render(
          <LibraryView
            key="err"
            initialBookId={bookA.id}
            onOpenQuestionFromBook={vi.fn()}
          />,
        );
      });
      const errPill = container!.querySelector<HTMLButtonElement>('[data-testid="pdf-study-links-btn"]');
      expect(errPill?.textContent).toContain('Liên kết lỗi');
    } finally {
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: prevW });
    }
  });

  it('#535 · chỉ gọi resource_list khi mở ngăn Liên kết học, báo lỗi trung thực và trả đúng bookId/pageIndex', async () => {
    const prevW = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1200 });
    const onOpenResourceFromBook = vi.fn();
    const mockedInvoke = vi.mocked(invoke);
    try {
      const bookA = makeBook('book-rs', 'Miller Regional');
      mockedApi.libraryListBooks.mockResolvedValue([bookA]);
      mockedApi.knowledgeListBookStudyLinks.mockResolvedValue({
        bookId: bookA.id,
        questions: [
          {
            questionId: 91,
            externalId: 'Q-91',
            stemPreview: 'Xử trí ngộ độc thuốc tê với Intralipid và Bupivacaine',
            referenceSource: 'Miller Ch. 30',
            pageIndex: 0,
            printedPage: '900',
            chapterHint: '30',
            pageApproximate: false,
            confidence: 'exact',
            masteryStatus: 'unseen',
            wrongAttempts: 0,
            totalAttempts: 0,
          },
        ],
        flashcards: [],
      });
      mockedInvoke.mockClear();
      mockedInvoke.mockImplementation(async (cmd, args) => {
        if (cmd === 'resource_list') {
          const req = (args as { request: { osce: boolean } }).request;
          return req.osce
            ? {
                pending: 0,
                packErrors: [],
                drafts: [],
                total: 1,
                items: [
                  {
                    builtin: true,
                    itemId: 'dd84ca13-dbb3-5627-b384-95d68ed5fb1d',
                    kind: 'osce',
                    title: 'Ngộ độc thuốc tê toàn thân (LAST)',
                    source: 'ASRA',
                    version: '1',
                    conflict: false,
                    saved: false,
                    due: null,
                    last: null,
                  },
                ],
              }
            : {
                pending: 0,
                packErrors: [],
                drafts: [],
                total: 1,
                items: [
                  {
                    builtin: true,
                    itemId: 'drug-bupi',
                    kind: 'drug',
                    title: 'Bupivacaine · Thuốc tê amide',
                    isoClass: 'local_anesthetic',
                    highAlert: true,
                    source: 'ISO',
                    version: '1',
                    conflict: false,
                    saved: false,
                    due: null,
                    last: null,
                  },
                ],
              };
        }
        return undefined;
      });

      await act(async () => {
        root!.render(
          <LibraryView
            key="rs-lazy"
            initialBookId={bookA.id}
            onOpenResourceFromBook={onOpenResourceFromBook}
          />,
        );
      });
      // Ngăn chưa mở -> KHÔNG gọi resource_list
      expect(mockedInvoke.mock.calls.filter((c) => c[0] === 'resource_list')).toHaveLength(0);

      // Mở ngăn -> gọi resource_list cho OSCE và Sổ tay
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="pdf-study-links-btn"]')!.click();
      });
      expect(mockedInvoke.mock.calls.filter((c) => c[0] === 'resource_list').length).toBe(2);
      const sec = container!.querySelector('[data-testid="pdf-study-links-resources"]');
      expect(sec).not.toBeNull();
      expect(sec!.textContent).toContain('Ngộ độc thuốc tê toàn thân (LAST)');
      expect(sec!.textContent).toContain('Bupivacaine');

      // Bấm Mở lưu đồ -> chuyển đúng itemId, kind và ngữ cảnh trả về Thư viện
      const openBtn = [...sec!.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Mở lưu đồ'),
      )!;
      await act(async () => {
        openBtn.click();
      });
      expect(onOpenResourceFromBook).toHaveBeenCalledWith(
        'dd84ca13-dbb3-5627-b384-95d68ed5fb1d',
        'osce',
        { bookId: bookA.id, bookTitle: bookA.title, pageIndex: 0 },
      );

      // isStrictExam -> không gọi resource_list
      mockedInvoke.mockClear();
      await act(async () => {
        root!.render(
          <LibraryView
            key="rs-exam"
            initialBookId={bookA.id}
            isStrictExam={true}
            onOpenResourceFromBook={onOpenResourceFromBook}
          />,
        );
      });
      expect(mockedInvoke.mock.calls.filter((c) => c[0] === 'resource_list')).toHaveLength(0);

      // Lỗi nạp danh mục resource_list -> báo lỗi trung thực role="alert" và cho bấm Thử lại thành công
      let shouldFailResource = true;
      mockedInvoke.mockClear();
      mockedInvoke.mockImplementation(async (cmd, args) => {
        if (cmd === 'resource_list') {
          if (shouldFailResource) {
            throw new Error('db_locked');
          }
          const req = (args as { request: { osce: boolean } }).request;
          return {
            pending: 0,
            packErrors: [],
            drafts: [],
            total: req.osce ? 1 : 0,
            items: req.osce
              ? [
                  {
                    builtin: true,
                    itemId: 'dd84ca13-dbb3-5627-b384-95d68ed5fb1d',
                    kind: 'osce',
                    title: 'Ngộ độc thuốc tê toàn thân (LAST)',
                    source: 'ASRA',
                    version: '1',
                    conflict: false,
                    saved: false,
                    due: null,
                    last: null,
                  },
                ]
              : [],
          };
        }
        return undefined;
      });
      await act(async () => {
        root!.render(
          <LibraryView
            key="rs-err"
            initialBookId={bookA.id}
            onOpenResourceFromBook={onOpenResourceFromBook}
          />,
        );
      });
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="pdf-study-links-btn"]')!.click();
      });
      const errSec = container!.querySelector('[data-testid="pdf-study-links-resources"]');
      expect(errSec?.querySelector('[role="alert"]')).not.toBeNull();
      expect(errSec?.textContent).toContain('Chưa tải được danh mục OSCE & Sổ tay.');

      shouldFailResource = false;
      const retryBtn = [...errSec!.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Thử lại'),
      )!;
      await act(async () => {
        retryBtn.click();
      });
      expect(container!.querySelector('[data-testid="pdf-study-links-resources"]')?.textContent).toContain(
        'Ngộ độc thuốc tê toàn thân (LAST)',
      );
    } finally {
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: prevW });
    }
  });
});
