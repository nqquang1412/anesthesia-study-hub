import { useSingleKeyShortcuts } from '../../lib/uiPrefs';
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
  compact?: boolean;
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
    return `${failedPrefix}Đã lưu ${label} cho lượt này. Thẻ đã có lượt ôn khác — lịch hiện tại: ${describeCardSchedule(srs)}`;
  }
  const prefix = srs.ratingSource === 'auto' ? 'Đã lưu (tự chấm)' : 'Đã lưu';
  return `${failedPrefix}${prefix}: ${label}, ${describeCardSchedule(srs)}`;
}

/** Dòng lưu 1 dòng gọn cho điện thoại: "Đã lưu, ôn lại 26/12" (khác năm ghi năm). */
export function describeSavedRatingCompact(
  srs: SrsState,
  isSaving: boolean,
  saveFailed = false,
  referenceDate: Date = new Date(),
): string {
  if (isSaving) {
    return 'Đang lưu mức mới…';
  }
  if (!srs.lastLogId || !srs.currentRating) {
    return saveFailed ? 'Không lưu được mức nhớ.' : 'Chưa lưu mức nhớ.';
  }
  if (saveFailed) {
    return 'Không lưu được mức mới.';
  }
  if (srs.scheduledDays <= 0) {
    return 'Đã lưu, ôn lại sau 10 phút';
  }
  const d = new Date(srs.dueEpochMs);
  const dateText =
    d.getFullYear() === referenceDate.getFullYear()
      ? `${d.getDate()}/${d.getMonth() + 1}`
      : `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`;
  return `Đã lưu, ôn lại ${dateText}`;
}

export function WorkbenchFsrsBar({
  isStrictExam,
  srs,
  isOverridingSrs,
  compact = false,
  onOverrideSrsRating,
}: WorkbenchFsrsBarProps) {
  const shortcuts = useSingleKeyShortcuts();
  if (isStrictExam || !srs) {
    return null;
  }
  const saveFailed = !isOverridingSrs && srs.overrideFailedRating != null;
  const savedCode = srs.lastLogId && srs.currentRating ? ratingToCode(srs.currentRating) : null;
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
    <div className="study-fsrs-block">
      <div
        className="fsrs-row fsrs-row--dock"
        role="group"
        aria-label="Mức nhớ FSRS-5 cho câu này"
        title={describeAdvisedReason(srs.advisedReasonCode)}
      >
        <span className="fsrs-dock-prompt text-label">
          Bạn nhớ câu này ở mức nào?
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
              title={shortcuts && srs.lastLogId ? `${RATING_LABELS_VI[ratingKey]} (${code})` : undefined}
              aria-keyshortcuts={shortcuts && srs.lastLogId ? String(code) : undefined}
              aria-pressed={isSelected}
              onClick={() => onOverrideSrsRating(code)}
              className={`rate-btn ${isSelected ? 'is-advised' : ''}`}
            >
              <span className="rate-btn-label">
                {shortcuts && srs.lastLogId && (
                  <span className="fsrs-key-prefix" aria-hidden="true">{code}</span>
                )}
                <span>{RATING_LABELS_VI[ratingKey]}</span>
              </span>
              {showIntervals && (
                <span className="rate-btn-interval num text-caption">
                  {preview.labelVi}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p
        className="fsrs-status text-label"
        role="status"
        aria-live="polite"
        data-testid="fsrs-saved-status"
        data-state={isOverridingSrs ? 'saving' : saveFailed ? 'error' : 'idle'}
      >
        {compact
          ? describeSavedRatingCompact(srs, isOverridingSrs, saveFailed)
          : describeSavedRating(srs, isOverridingSrs, saveFailed)}
      </p>
    </div>
  );
}
