import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createStoreWriter } from '../../lib/storeGeneration';
import { ashApi, type FlashcardRecord, type FlashcardReviewItem, type SrsQueueCounts } from '../../lib/tauriApi';
import { useFlashcardQueue } from './useFlashcardQueue';

function card(id: string): FlashcardRecord {
  return {
    id, deckId: 'd', deckName: 'Bộ thẻ', cardType: 'basic', front: id, back: id,
    clozeTemplate: null, extraNote: null, imageRefs: [], sourceKind: 'manual', sourceRef: null,
    sourceQuestionId: null, sourceHighlightId: null, bookId: null, bookTitle: null, pageIndex: null,
    isSuspended: false, dueEpochMs: null, createdMs: 0, updatedMs: 0,
  };
}

function due(id: string) {
  return { card: card(id) } as FlashcardReviewItem;
}

function counts(n: number): SrsQueueCounts {
  return {
    flashcardDueCount: n, totalDueCount: n, qbankDueCount: 0,
    qbankTotalCount: 0, flashcardTotalCount: 1000, suspendedCount: 0,
  };
}

function pendingBatch() {
  let resolve!: (items: FlashcardReviewItem[]) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<FlashcardReviewItem[]>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  vi.mocked(ashApi.flashcardGetDueQueue).mockReturnValueOnce(promise);
  return { resolve, reject };
}

let root: Root;
let queue: ReturnType<typeof useFlashcardQueue>;
let context: Parameters<typeof useFlashcardQueue>[0];

function Probe() {
  queue = useFlashcardQueue(context);
  return null;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(ashApi, 'srsGetQueueCounts').mockResolvedValue(counts(3));
  vi.spyOn(ashApi, 'flashcardListDecks').mockResolvedValue([]);
  vi.spyOn(ashApi, 'flashcardListCards').mockResolvedValue([]);
  vi.spyOn(ashApi, 'flashcardGetDueQueue').mockResolvedValue([]);
  context = {
    writeStore: createStoreWriter(),
    unmountedRef: { current: false },
    reviewSessionIdRef: { current: 1 },
    submittingSessionRef: { current: null },
  };
  root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(Probe)));
});

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('tìm thẻ ở trang thứ ba, đọc tối đa 500 mỗi lần và bù ID trùng theo số dòng đã đọc', async () => {
  const cards = Array.from({ length: 602 }, (_, i) => card(String(i)));
  cards[500] = cards[499];
  const list = vi.mocked(ashApi.flashcardListCards).mockImplementation(async (_, limit, offset) =>
    cards.slice(offset!, offset! + limit!),
  );
  await act(async () => { await queue.loadWorkspaceData('d', 200, '550'); });

  expect(ashApi.srsGetQueueCounts).toHaveBeenCalledBefore(vi.mocked(ashApi.flashcardListDecks));
  expect(ashApi.flashcardListDecks).toHaveBeenCalledBefore(list);
  expect(list).toHaveBeenCalledBefore(vi.mocked(ashApi.flashcardGetDueQueue));
  expect(ashApi.flashcardGetDueQueue).toHaveBeenCalledWith('d', 100);
  expect(list.mock.calls).toEqual([
    ['d', 201, 0], ['d', 401, 0], ['d', 500, 0], ['d', 101, 500], ['d', 1, 601],
  ]);
  expect(queue.browseLimit).toBe(600);
  expect(queue.cards).toHaveLength(600);
  expect(queue.cards[549].id).toBe('550');
  expect(queue.hasMoreCards).toBe(true);
});

it('lượt đọc cũ không khôi phục thẻ đã chấm, thẻ đã xóa hoặc số đếm trước khi làm mới', async () => {
  const batch = pendingBatch();
  vi.mocked(ashApi.flashcardListCards).mockResolvedValue(['a', 'b', 'c'].map(card));
  let load!: Promise<boolean>;
  act(() => { load = queue.loadWorkspaceData(null); });

  vi.mocked(ashApi.srsGetQueueCounts).mockResolvedValue(counts(1));
  await act(async () => {
    queue.recordReviewSave('a').countReview();
    queue.recordDeletion('b');
    queue.refreshCountsSilently();
  });
  expect(queue.queueCounts?.flashcardDueCount).toBe(1);
  await act(async () => {
    batch.resolve(['a', 'b', 'c'].map(due));
    expect(await load).toBe(true);
  });
  expect(queue.cards.map(c => c.id)).toEqual(['a', 'c']);
  expect(queue.dueQueue.map(item => item.card.id)).toEqual(['c']);
  expect(queue.queueCounts?.flashcardDueCount).toBe(1);
});

it('lô tiếp trả về sau khi xóa không đưa thẻ đã xóa trở lại hàng đợi', async () => {
  vi.mocked(ashApi.flashcardListCards).mockResolvedValue(['a', 'b', 'c'].map(card));
  await act(async () => { await queue.loadWorkspaceData('d'); });
  const batch = pendingBatch();
  let load!: Promise<void>;
  act(() => { load = queue.loadNextDueBatch('d'); });
  vi.mocked(ashApi.srsGetQueueCounts).mockResolvedValue(counts(2));
  await act(async () => {
    queue.recordDeletion('b');
    queue.dropDeletedCards(new Set(['b']));
  });
  await act(async () => {
    batch.resolve(['a', 'b', 'c'].map(due));
    await load;
  });
  expect(queue.cards.map(c => c.id)).toEqual(['a', 'c']);
  expect(queue.dueQueue.map(item => item.card.id)).toEqual(['a', 'c']);
  expect(queue.queueCounts?.flashcardDueCount).toBe(2);
  expect(queue.isLoadingNextBatch).toBe(false);
});

it('lỗi lô ôn cũ không báo lỗi hoặc hạ cờ bận khi lượt tải thêm đang chờ', async () => {
  const stale = pendingBatch();
  const latest = pendingBatch();
  let first!: Promise<void>;
  let second!: Promise<boolean>;
  act(() => {
    first = queue.loadNextDueBatch(null);
    second = queue.loadWorkspaceData('d', 400, null, true);
  });
  await act(async () => {
    stale.reject(new Error('Lô cũ'));
    await first;
  });
  expect(queue.errorMessage).toBeNull();
  expect(queue.nextBatchError).toBeNull();
  expect(queue.isLoadingMore).toBe(true);
  expect(queue.isLoadingNextBatch).toBe(true);

  await act(async () => {
    latest.resolve([due('c')]);
    await second;
  });
  expect(queue.isLoading).toBe(false);
  expect(queue.isLoadingMore).toBe(false);
  expect(queue.isLoadingNextBatch).toBe(false);
  expect(queue.dueQueue[0].card.id).toBe('c');
});

it('đổi phiên loại cả số đếm của lô ôn cũ, còn lượt tải kho vẫn trả danh sách và số đếm', async () => {
  await act(async () => {
    const batch = queue.loadNextDueBatch('d');
    context.reviewSessionIdRef.current++;
    await batch;
  });
  expect(queue.queueCounts).toBeNull();
  vi.mocked(ashApi.flashcardListCards).mockResolvedValue([card('a')]);
  vi.mocked(ashApi.flashcardGetDueQueue).mockResolvedValue([due('a')]);
  await act(async () => {
    const load = queue.loadWorkspaceData('d');
    context.reviewSessionIdRef.current++;
    await load;
  });
  expect(queue.cards[0].id).toBe('a');
  expect(queue.queueCounts?.flashcardDueCount).toBe(3);
  expect(queue.dueQueue).toEqual([]);
});

it('bỏ kết quả đã đọc khi rời màn hình', async () => {
  vi.mocked(ashApi.flashcardListCards).mockResolvedValue([card('a')]);
  await act(async () => {
    const load = queue.loadWorkspaceData('d');
    context.unmountedRef.current = true;
    expect(await load).toBe(false);
  });
  expect(queue.cards).toEqual([]);
  expect(queue.queueCounts).toBeNull();
});
