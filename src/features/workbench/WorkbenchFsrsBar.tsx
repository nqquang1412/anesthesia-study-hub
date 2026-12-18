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

function capitalizeFirst(text: string): string {
  return text.charAt(0).toLocaleUpperCase('vi-VN') + text.slice(1);
}

/** "Thứ Năm, 04/02/2027" from the persisted `dueEpochMs` (local time zone). */
export function formatDueDateVi(dueEpochMs: number): string {
  return capitalizeFirst(DUE_DATE_FORMAT.format(new Date(dueEpochMs)));
}

/**
 * Status line text (Truth-telling, ASH-UX-004): only claims "Đã lưu" for a rating the backend
 * has persisted, and takes the interval and date from the stored card schedule, never from a
 * preview. While a new rating is being saved it says so instead of pre-announcing it.
 */
export function describeSavedRating(srs: SrsState, isSaving: boolean): string {
  if (isSaving) {
    return 'Đang lưu mức mới…';
  }
  if (!srs.lastLogId || !srs.currentRating) {
    return 'Chưa lưu mức nhớ cho câu này.';
  }
  const label = RATING_LABELS_VI[srs.currentRating];
  const prefix = srs.ratingSource === 'auto' ? 'Đã lưu (tự chấm)' : 'Đã lưu';
  if (srs.scheduledDays <= 0) {
    return `${prefix}: ${label} · ôn lại sau 10 phút`;
  }
  return `${prefix}: ${label} · ôn lại sau ${srs.scheduledDays} ngày — ${formatDueDateVi(srs.dueEpochMs)}`;
}

export function WorkbenchFsrsBar({
  isStrictExam,
  srs,
  isOverridingSrs,
  onOverrideSrsRating,
}: WorkbenchFsrsBarProps) {
  if (isStrictExam || !srs) {
    return null;
  }
  // Only a persisted rating is shown as selected; the advisor's suggestion stays in the tooltip.
  const savedCode = srs.lastLogId && srs.currentRating ? ratingToCode(srs.currentRating) : null;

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
              <span
                className="font-mono tabular-nums whitespace-nowrap text-[11px]"
                style={{ color: isSelected ? 'var(--text-secondary)' : 'var(--text-muted)' }}
              >
                {preview.labelVi}
              </span>
            </button>
          );
        })}
      </div>
      <p
        className="fsrs-status basis-full text-xs"
        role="status"
        aria-live="polite"
        data-testid="fsrs-saved-status"
      >
        {describeSavedRating(srs, isOverridingSrs)}
      </p>
    </>
  );
}
