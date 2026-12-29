import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { __resetStoreGenerationForTest, beginStoreRestore } from '../../lib/storeGeneration';
import { ashApi, type SrsReviewOutcome, type StudySessionStateDto } from '../../lib/tauriApi';
import { useWorkbenchRating } from './useWorkbenchRating';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../../lib/tauriApi', () => ({ ashApi: { srsOverrideReview: vi.fn() } }));

const override = vi.mocked(ashApi.srsOverrideReview);
const onDataChangedRef = { current: vi.fn() };
const busyRef = { current: false };
const unmountedRef = { current: false };

function item(sessionItemId = 1, lastLogId = 'a', id = 'session') {
  return {
    session: { id },
    activeItem: { sessionItemId, srs: { lastLogId, currentRating: 'good', scheduledDays: 3 } },
  } as StudySessionStateDto;
}

function saved(id: string): SrsReviewOutcome {
  const preview = (rating: number) => ({ rating, scheduledDays: rating, dueEpochMs: 0, labelVi: rating + ' ngày' });
  return {
    card: {
      cardId: 'card', cardKind: 'qbank', questionId: 1, flashcardId: null, pinnedRevisionId: 1,
      schedulerVersion: 'fsrs-5', state: 'review', stability: 5, difficulty: 3, elapsedDays: 1,
      scheduledDays: 8, dueEpochMs: 10, lastReviewEpochMs: 2, reps: 2, lapses: 0,
      isSuspended: false, createdMs: 1, updatedMs: 2,
    },
    log: {
      id, cardId: 'card', idempotencyKey: 'key', supersedesLogId: 'a', attemptId: 1,
      rating: 'easy', ratingSource: 'userOverride', stateBefore: 'review', stateAfter: 'review',
      stabilityBefore: 3, stabilityAfter: 5, difficultyBefore: 4, difficultyAfter: 3,
      elapsedDays: 1, scheduledDays: 8, reviewEpochMs: 2, dueEpochMsAfter: 10,
      activeFocusMs: 300, schedulerVersion: 'fsrs-5', sourceDeviceId: null, createdMs: 2,
    },
    idempotentReplay: false,
    intervalPreviews: [preview(1), preview(2), preview(3), preview(4)],
  };
}

function delayWrite() {
  let resolve!: (value: SrsReviewOutcome) => void;
  let reject!: (error: Error) => void;
  override.mockReturnValueOnce(new Promise((ok, fail) => { resolve = ok; reject = fail; }));
  return { resolve, reject };
}

let root: Root;
let rating: ReturnType<typeof useWorkbenchRating>;
let show: (next: StudySessionStateDto) => void;
let current: StudySessionStateDto | null;
let error: string | null;

function Harness({ isStrictExam = false, isSessionBusy = false }) {
  const [sessionState, setSessionState] = useState<StudySessionStateDto | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  rating = useWorkbenchRating({
    sessionState, setSessionState, setSessionError, onDataChangedRef,
    isStrictExam, isSessionBusy, busyRef, unmountedRef,
  });
  current = sessionState;
  error = sessionError;
  show = next => {
    setSessionState(rating.reconcileSrsOverride(next));
    setSessionError(null);
  };
  return null;
}

beforeEach(async () => {
  vi.resetAllMocks();
  busyRef.current = false;
  unmountedRef.current = false;
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Harness />));
  await act(async () => show(item()));
});

afterEach(async () => {
  unmountedRef.current = true;
  await act(async () => root.unmount());
  __resetStoreGenerationForTest();
});

it('chặn gửi trùng và ghép lần ghi A vào bản tải cũ khi đang ghi B', async () => {
  const a = delayWrite();
  const b = delayWrite();
  const reconcile = rating.reconcileSrsOverride;
  await act(async () => {
    void rating.handleOverrideSrsRating(4);
    void rating.handleOverrideSrsRating(2);
  });
  expect(override).toHaveBeenCalledTimes(1);
  expect(rating.isOverridingSrs).toBe(true);
  await act(async () => show(item(2, 'b')));
  expect(rating.isOverridingSrs).toBe(false);
  await act(async () => { void rating.handleOverrideSrsRating(2); });
  await act(async () => a.resolve(saved('a2')));
  expect(rating.overridingSrsKey).toBe('session:2:b');
  expect(current?.activeItem.srs?.lastLogId).toBe('b');
  await act(async () => show(item()));
  expect(rating.reconcileSrsOverride).toBe(reconcile);
  expect(current?.activeItem.srs).toMatchObject({ lastLogId: 'a2', currentRating: 'easy', scheduledDays: 8 });
  await act(async () => b.reject(new Error('lỗi câu B')));
  expect(error).toBeNull();
  expect(current?.activeItem.srs?.overrideFailedRating).toBeNull();
  await act(async () => show(item(2, 'b')));
  expect(current?.activeItem.srs?.overrideFailedRating).toBe(2);
  expect(onDataChangedRef.current).toHaveBeenCalledTimes(1);
});

it.each([['log', item(1, 'new')], ['phiên', item(1, 'a', 'other')]] as const)(
  'bỏ phản hồi muộn khi đổi %s trên cùng mã câu', async (_, next) => {
    const pending = delayWrite();
    await act(async () => { void rating.handleOverrideSrsRating(4); });
    await act(async () => show(next));
    await act(async () => pending.resolve(saved('old')));
    expect(current).toBe(next);
    expect(rating.isOverridingSrs).toBe(false);
    expect(onDataChangedRef.current).not.toHaveBeenCalled();
  },
);

it('báo lỗi trên câu hiện tại, thử lại bằng khóa mới và dùng log mới cho lần kế tiếp', async () => {
  override.mockRejectedValueOnce(new Error('failed')).mockResolvedValueOnce(saved('a2'))
    .mockResolvedValueOnce({ ...saved('a3'), intervalPreviewsExact: false });
  await act(() => rating.handleOverrideSrsRating(4));
  expect(error).toBe('Chưa lưu được mức nhớ. Hãy chọn lại.');
  expect(current?.activeItem.srs?.overrideFailedRating).toBe(4);
  expect(rating.isOverridingSrs).toBe(false);
  await act(() => rating.handleOverrideSrsRating(4));
  expect(error).toBeNull();
  expect(current?.activeItem.srs).toMatchObject({ overrideFailedRating: null, intervalPreviewsExact: true });
  expect(override.mock.calls[0][2]).not.toBe(override.mock.calls[1][2]);
  await act(() => rating.handleOverrideSrsRating(4));
  expect(override).toHaveBeenLastCalledWith('a2', 4, expect.stringMatching(/^override:a2:4:/));
  expect(current?.activeItem.srs?.intervalPreviewsExact).toBe(false);
  expect(onDataChangedRef.current).toHaveBeenCalledTimes(2);
});

it('hủy ghi vẫn cho chấm lại câu hiện tại, quên câu thì chặn cả callback cũ', async () => {
  const first = delayWrite();
  const second = delayWrite();
  await act(async () => { void rating.handleOverrideSrsRating(4); });
  await act(async () => rating.clearSrsOverride());
  expect(rating.isOverridingSrs).toBe(false);
  await act(async () => { void rating.handleOverrideSrsRating(4); });
  await act(async () => first.resolve(saved('old')));
  expect(rating.isOverridingSrs).toBe(true);
  expect(current?.activeItem.srs?.lastLogId).toBe('a');
  await act(async () => second.resolve(saved('a2')));
  await act(async () => rating.forgetVisibleRating());
  await act(() => rating.handleOverrideSrsRating(4));
  expect(override).toHaveBeenCalledTimes(2);
  expect(onDataChangedRef.current).toHaveBeenCalledTimes(1);
});

it('khôi phục thành công hủy ghi đang giữ, hủy khôi phục gửi tiếp đúng một lần', async () => {
  const first = await beginStoreRestore();
  await act(async () => { void rating.handleOverrideSrsRating(4); });
  expect(override).not.toHaveBeenCalled();
  await act(async () => { first.commit(); });
  expect(rating.isOverridingSrs).toBe(false);
  expect(error).toBeNull();
  expect(override).not.toHaveBeenCalled();
  const second = await beginStoreRestore();
  override.mockResolvedValueOnce(saved('a2'));
  await act(async () => { void rating.handleOverrideSrsRating(4); });
  expect(override).not.toHaveBeenCalled();
  await act(async () => second.abort());
  expect(override).toHaveBeenCalledTimes(1);
  expect(current?.activeItem.srs?.lastLogId).toBe('a2');
  const third = await beginStoreRestore();
  third.commit();
  await act(async () => show(item()));
  expect(current?.activeItem.srs?.lastLogId).toBe('a');
});

it('bỏ phản hồi của kho cũ sau khi hết thời gian chờ khôi phục', async () => {
  const old = delayWrite();
  await act(async () => { void rating.handleOverrideSrsRating(4); });
  (await beginStoreRestore(0)).commit();
  await act(async () => old.resolve(saved('old')));
  expect(current?.activeItem.srs?.lastLogId).toBe('a');
  expect(rating.isOverridingSrs).toBe(false);
  expect(onDataChangedRef.current).not.toHaveBeenCalled();
});

it('chặn chấm trong Strict Exam hoặc khi phiên đang bận', async () => {
  busyRef.current = true;
  await act(() => rating.handleOverrideSrsRating(4));
  busyRef.current = false;
  await act(async () => root.render(<Harness isSessionBusy />));
  await act(() => rating.handleOverrideSrsRating(4));
  await act(async () => root.render(<Harness isStrictExam />));
  await act(() => rating.handleOverrideSrsRating(4));
  expect(override).not.toHaveBeenCalled();
});
