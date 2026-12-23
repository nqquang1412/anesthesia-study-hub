export interface ProgressBarProps {
  /** Nhãn truy cập bắt buộc cho role="progressbar" (WCAG/Axe). */
  label: string;
  /** Tiến độ 0..100 khi xác định; bỏ trống hoặc null cho tiến trình chưa rõ phần trăm. */
  value?: number | null;
  caption?: string;
  compact?: boolean;
  testId?: string;
}

export function ProgressBar({
  label,
  value = null,
  caption,
  compact = false,
  testId,
}: ProgressBarProps) {
  const determinate = typeof value === 'number' && Number.isFinite(value);
  const clamped = determinate ? Math.min(100, Math.max(0, Math.round(value))) : undefined;

  return (
    <div
      className={compact ? 'ash-progress ash-progress--compact' : 'ash-progress'}
      data-testid={testId}
    >
      {caption && <span className="ash-progress-caption text-label">{caption}</span>}
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={determinate ? 0 : undefined}
        aria-valuemax={determinate ? 100 : undefined}
        aria-valuenow={clamped}
        data-indeterminate={determinate ? undefined : 'true'}
        className="ash-progressbar"
      >
        {determinate ? (
          <svg
            viewBox="0 0 100 4"
            preserveAspectRatio="none"
            className="ash-progressbar-svg"
            aria-hidden="true"
          >
            <rect x="0" y="0" width={clamped} height="4" className="ash-progressbar-bar" />
          </svg>
        ) : (
          <span
            className="ash-progressbar-fill animate-pulse motion-reduce:animate-none"
            aria-hidden="true"
          />
        )}
      </div>
    </div>
  );
}
