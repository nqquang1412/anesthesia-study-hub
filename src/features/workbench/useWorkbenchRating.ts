import { type Dispatch, type RefObject, type SetStateAction, useCallback, useRef, useState } from 'react';
import { formatActionErrorVi } from '../../lib/restoreErrors';
import { getStoreGeneration, isStoreGenerationCurrent, runStoreWrite } from '../../lib/storeGeneration';
import {
  ashApi,
  type SrsRatingCode,
  type StudySessionSrsStateDto,
  type StudySessionStateDto,
} from '../../lib/tauriApi';
import { makeOverrideIdempotencyKey, makeSrsOverrideKey } from './workbenchHelpers';

type WorkbenchRatingOptions = {
  sessionState: StudySessionStateDto | null;
  setSessionState: Dispatch<SetStateAction<StudySessionStateDto | null>>;
  setSessionError: (error: string | null) => void;
  onDataChangedRef: RefObject<(() => void) | undefined>;
  isStrictExam: boolean;
  isSessionBusy: boolean;
  busyRef: RefObject<boolean>;
  unmountedRef: RefObject<boolean>;
};

type RatingWrite = {
  key: string;
  generation: number;
  // Câu có thể được tải lại từ bản đọc bắt đầu trước khi ghi xong.
  patch?: Partial<StudySessionSrsStateDto>;
};

function ratingKey({ session, activeItem }: StudySessionStateDto) {
  return makeSrsOverrideKey(session.id, activeItem.sessionItemId, activeItem.srs?.lastLogId);
}

function applyRating(state: StudySessionStateDto, patch: Partial<StudySessionSrsStateDto>) {
  const item = state.activeItem;
  if (!item.srs) return state;
  return { ...state, activeItem: { ...item, srs: { ...item.srs, ...patch } } };
}

export function useWorkbenchRating({
  sessionState, setSessionState, setSessionError, onDataChangedRef,
  isStrictExam, isSessionBusy, busyRef, unmountedRef,
}: WorkbenchRatingOptions) {
  const ratings = useRef(new Map<number, RatingWrite>());
  const visibleRatingKey = useRef<string | null>(null);
  const overrideSeqRef = useRef(0);
  const [overridingSrsKey, setOverridingSrsKey] = useState<string | null>(null);
  const isOverridingSrs = overridingSrsKey !== null && !!sessionState && ratingKey(sessionState) === overridingSrsKey;

  // Giữ khóa câu đang hiển thị để có thể chấm lại nếu mở phiên khác thất bại.
  const clearSrsOverride = useCallback(() => {
    ratings.current.clear();
    if (!unmountedRef.current) setOverridingSrsKey(null);
  }, [unmountedRef]);

  const forgetVisibleRating = useCallback(() => {
    visibleRatingKey.current = null;
  }, []);

  const reconcileSrsOverride = useCallback((next: StudySessionStateDto) => {
    const itemId = next.activeItem.sessionItemId;
    const write = ratings.current.get(itemId);
    const key = ratingKey(next);
    if (write && write.key === key && isStoreGenerationCurrent(write.generation)) {
      if (write.patch) next = applyRating(next, write.patch);
      setOverridingSrsKey(write.patch ? null : key);
    } else {
      // Một log khác đã thay thế log đích. Không cho phản hồi cũ đè lên nó.
      ratings.current.delete(itemId);
      setOverridingSrsKey(null);
    }
    visibleRatingKey.current = ratingKey(next);
    return next;
  }, []);

  const handleOverrideSrsRating = useCallback(
    async (ratingCode: SrsRatingCode) => {
      const activeItem = sessionState?.activeItem;
      if (isStrictExam || busyRef.current || isSessionBusy || !sessionState || !activeItem?.srs?.lastLogId) return;
      const key = ratingKey(sessionState);
      if (!key || visibleRatingKey.current !== key) return;
      const itemId = activeItem.sessionItemId;
      const previous = ratings.current.get(itemId);
      if (previous?.key === key && !previous.patch && isStoreGenerationCurrent(previous.generation)) return;

      const logId = activeItem.srs.lastLogId;
      const gen = getStoreGeneration();
      const write: RatingWrite = { key, generation: gen };
      const idempotencyKey = makeOverrideIdempotencyKey(logId, ratingCode, ++overrideSeqRef.current);
      const current = () => !unmountedRef.current && ratings.current.get(itemId) === write;
      ratings.current.set(itemId, write);
      setOverridingSrsKey(key);
      setSessionError(null);
      try {
        const res = await runStoreWrite(gen, () => ashApi.srsOverrideReview(logId, ratingCode, idempotencyKey), current);
        if (!res.executed || !current() || !isStoreGenerationCurrent(gen)) return;
        const { card, log, intervalPreviews, intervalPreviewsExact } = res.value;
        write.patch = {
          state: card.state, stability: card.stability, difficulty: card.difficulty,
          scheduledDays: card.scheduledDays, dueEpochMs: card.dueEpochMs,
          lastReviewEpochMs: card.lastReviewEpochMs, reps: card.reps, lapses: card.lapses,
          lastLogId: log.id, currentRating: log.rating, ratingSource: log.ratingSource,
          intervalPreviews, intervalPreviewsExact: intervalPreviewsExact ?? true, overrideFailedRating: null,
        };
      } catch (err) {
        if (!current() || !isStoreGenerationCurrent(gen)) return;
        write.patch = { overrideFailedRating: ratingCode };
        if (visibleRatingKey.current === key) setSessionError(formatActionErrorVi(err, 'Chưa lưu được mức nhớ. Hãy chọn lại.'));
      } finally {
        if (current()) {
          const patch = write.patch;
          if (!patch) ratings.current.delete(itemId);
          if (visibleRatingKey.current === key) {
            setOverridingSrsKey(null);
            if (patch) {
              if (patch.lastLogId) {
                visibleRatingKey.current = makeSrsOverrideKey(sessionState.session.id, itemId, patch.lastLogId);
              }
              setSessionState(prev => prev && ratingKey(prev) === key ? applyRating(prev, patch) : prev);
            }
          }
        }
      }
      if (write.patch?.lastLogId) onDataChangedRef.current?.();
    },
    [isStrictExam, isSessionBusy, busyRef, sessionState, unmountedRef, setSessionState, setSessionError, onDataChangedRef],
  );

  return {
    isOverridingSrs,
    overridingSrsKey,
    handleOverrideSrsRating,
    reconcileSrsOverride,
    clearSrsOverride,
    forgetVisibleRating,
  };
}
