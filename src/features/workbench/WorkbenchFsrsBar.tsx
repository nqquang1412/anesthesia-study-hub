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

export function WorkbenchFsrsBar({
  isStrictExam,
  srs,
  isOverridingSrs,
  onOverrideSrsRating,
}: WorkbenchFsrsBarProps) {
  if (isStrictExam || !srs) {
    return null;
  }
  const activeRating = srs.currentRating ?? srs.advisedRating;
  const activeCode = ratingToCode(activeRating);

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
    <div
      className="fsrs-row fsrs-row--dock"
      role="group"
      aria-label="Đánh giá FSRS-5 sau câu hỏi"
      title={describeAdvisedReason(srs.advisedReasonCode)}
    >
      <span className="fsrs-dock-prefix hidden text-xs font-medium lg:inline" style={{ color: 'var(--text-muted)' }}>
        FSRS-5{srs.ratingSource === 'userOverride' ? ' · Đã chỉnh' : ''}:
      </span>
      {previews.map((preview) => {
        const code = Math.min(4, Math.max(1, Math.trunc(preview.rating))) as SrsRatingCode;
        const ratingKey = codeToRating(code);
        const isSelected = code === activeCode;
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
  );
}
