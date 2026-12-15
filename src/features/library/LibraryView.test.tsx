import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    spikeGetRuntimeInfo: vi.fn(),
    libraryListBooks: vi.fn(),
    libraryPickPdfFile: vi.fn(),
    libraryImportPdfPath: vi.fn(),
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
    libraryListBookmarks: vi.fn(),
    librarySuggestTermTags: vi.fn(),
    libraryOpenExternalUrl: vi.fn(),
    libraryResolvePrintedPage: vi.fn(),
    librarySaveReadingPosition: vi.fn(),
    libraryBeginBookSearch: vi.fn(),
    libraryCancelBookSearch: vi.fn(),
    librarySearchBookBatch: vi.fn(),
    syncGetStatus: vi.fn(),
    syncGoogleRunNow: vi.fn(),
  },
}));

import { ashApi, type LibraryBook } from '../../lib/tauriApi';
import { LibraryView } from './LibraryView';

const mockedApi = vi.mocked(ashApi);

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
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('Không nhận được URI');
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
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain(failure);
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

    const searchInput = container!.querySelector(
      'input[aria-label="Tìm sách trong tủ sách"]',
    ) as HTMLInputElement;
    const searchLabel = searchInput.closest('label') as HTMLLabelElement;
    expect(searchLabel.className).toContain('min-w-0');
    expect(searchLabel.className).toContain('sm:min-w-[210px]');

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
  });
});
