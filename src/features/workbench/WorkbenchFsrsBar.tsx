import { useEffect, useRef, useState } from 'react';
import type {
  RatingIntervalPreview,
  SrsRatingCode,
  StudySessionStateDto,
} from '../../lib/tauriApi';
import {
  RATING_LABELS_VI,
  codeToRating,
  describeAdvisedReason,
  ratingToCode,
} from './workbenchHelpers';

export interface WorkbenchFsrsBarProps {
  isStrictExam: boolean;
  srs: StudySessionStateDto['activeItem']['srs'] | null | undefined;
  isOverridingSrs: boolean;
  onOverrideSrsRating: (code: SrsRatingCode) => void;
}

type SrsState = NonNullable<WorkbenchFsrsBarProps['srs']>;

const DUE_DATE_FORMAT = new Intl.DateTimeFormat('vi-VN', {
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const DUE_TIME_FORMAT = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' });

function capitalizeFirst(text: string): string {
  return text.charAt(0).toLocaleUpperCase('vi-VN') + text.slice(1);
}

/** "Thứ Năm, 04/02/2027" from a persisted epoch (device time zone). */
export function formatDueDateVi(dueEpochMs: number): string {
  return capitalizeFirst(DUE_DATE_FORMAT.format(new Date(dueEpochMs)));
}

/** "00:05, Thứ Sáu, 19/12/2026" — used for the 10-minute relearn delay, which can cross midnight. */
export function formatDueDateTimeVi(dueEpochMs: number): string {
  return `${DUE_TIME_FORMAT.format(new Date(dueEpochMs))}, ${formatDueDateVi(dueEpochMs)}`;
}

function describeCardSchedule(srs: SrsState): string {
  return srs.scheduledDays <= 0
    ? `ôn lại sau 10 phút — ${formatDueDateTimeVi(srs.dueEpochMs)}`
    : `ôn lại sau ${srs.scheduledDays} ngày — ${formatDueDateVi(srs.dueEpochMs)}`;
}

/**
 * Status line text (Truth-telling, ASH-UX-004). Only claims "Đã lưu" for a rating the backend
 * has persisted, takes the interval/date from the stored card schedule (never from a preview),
 * never pre-announces a rating while it is being saved, and says so when saving failed.
 */
export function describeSavedRating(
  srs: SrsState,
  isSaving: boolean,
  saveFailed = false,
): string {
  if (isSaving) {
    return 'Đang lưu mức mới…';
  }
  if (!srs.lastLogId || !srs.currentRating) {
    return saveFailed ? 'Không lưu được mức nhớ.' : 'Chưa lưu mức nhớ cho câu này.';
  }
  const label = RATING_LABELS_VI[srs.currentRating];
  const failedPrefix = saveFailed ? 'Không lưu được mức mới. Vẫn giữ — ' : '';
  if (srs.intervalPreviewsExact === false) {
    // The attempt's review is not the card's latest (or shares its timestamp with another one):
    // the card's next due is driven by that other review, so report the card's real schedule.
    return `${failedPrefix}Đã lưu ${label} cho lượt này. Thẻ đã có lượt ôn khác — lịch hiện tại: ${describeCardSchedule(srs)}`;
  }
  const prefix = srs.ratingSource === 'auto' ? 'Đã lưu (tự chấm)' : 'Đã lưu';
  return `${failedPrefix}${prefix}: ${label} · ${describeCardSchedule(srs)}`;
}

/**
 * Detects a failed override without extra plumbing: saving ended (`isOverridingSrs` true → false)
 * while the persisted log id stayed the same. Cleared on the next save or when the item changes.
 */
function useOverrideFailed(srs: SrsState | null | undefined, isOverridingSrs: boolean): boolean {
  const [failed, setFailed] = useState(false);
  const pendingFromLogId = useRef<string | null | undefined>(undefined);
  const cardId = srs?.cardId;
  const lastLogId = srs?.lastLogId ?? null;

  useEffect(() => {
    if (isOverridingSrs) {
      pendingFromLogId.current = lastLogId;
      setFailed(false);
      return;
    }
    if (pendingFromLogId.current !== undefined) {
      setFailed(pendingFromLogId.current === lastLogId);
      pendingFromLogId.current = undefined;
    }
  }, [isOverridingSrs, lastLogId]);

  useEffect(() => {
    setFailed(false);
    pendingFromLogId.current = undefined;
  }, [cardId]);

  return failed;
}

export function WorkbenchFsrsBar({
  isStrictExam,
  srs,
  isOverridingSrs,
  onOverrideSrsRating,
}: WorkbenchFsrsBarProps) {
  const saveFailed = useOverrideFailed(srs, isOverridingSrs);
  if (isStrictExam || !srs) {
    return null;
  }
  // Only a persisted rating is shown as selected; the advisor's suggestion stays in the tooltip.
  const savedCode = srs.lastLogId && srs.currentRating ? ratingToCode(srs.currentRating) : null;
  // 02-B fallback: hide interval numbers when they would not be the card's next schedule.
  const showIntervals = srs.intervalPreviewsExact !== false;

  const previews: readonly RatingIntervalPreview[] =
    srs.intervalPreviews.length === 4
      ? srs.intervalPreviews
      : [1, 2, 3, 4].map((r) => ({
          rating: r,
          scheduledDays: 0,
          dueEpochMs: 0,
          labelVi: `${r}`,
        }));

  return (
    <>
      <div
        className="fsrs-row fsrs-row--dock"
        role="group"
        aria-label="Mức nhớ FSRS-5 cho câu này"
        title={describeAdvisedReason(srs.advisedReasonCode)}
      >
        <span className="fsrs-dock-prefix hidden text-xs font-medium lg:inline" style={{ color: 'var(--text-muted)' }}>
          FSRS-5{srs.ratingSource === 'userOverride' ? ' · Đã chỉnh' : ''}:
        </span>
        {previews.map((preview) => {
          const code = Math.min(4, Math.max(1, Math.trunc(preview.rating))) as SrsRatingCode;
          const ratingKey = codeToRating(code);
          const isSelected = code === savedCode;
          return (
            <button
              key={code}
              type="button"
              disabled={isOverridingSrs || !srs.lastLogId}
              aria-pressed={isSelected}
              onClick={() => onOverrideSrsRating(code)}
              className={`rate-btn ${isSelected ? 'is-advised' : ''}`}
            >
              <span className="whitespace-nowrap font-medium">
                <span className="fsrs-key-prefix">{code} · </span>{RATING_LABELS_VI[ratingKey]}
              </span>
              {showIntervals && (
                <span
                  className="font-mono tabular-nums whitespace-nowrap text-[11px]"
                  style={{ color: isSelected ? 'var(--text-secondary)' : 'var(--text-muted)' }}
                >
                  {preview.labelVi}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p
        className="fsrs-status basis-full text-xs"
        role="status"
        aria-live="polite"
        data-testid="fsrs-saved-status"
        data-state={isOverridingSrs ? 'saving' : saveFailed ? 'error' : 'idle'}
      >
        {describeSavedRating(srs, isOverridingSrs, saveFailed)}
      </p>
    </>
  );
}
