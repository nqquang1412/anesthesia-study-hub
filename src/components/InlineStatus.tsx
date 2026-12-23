import type { ReactNode } from 'react';
import { formatRestoreErrorVi } from '../lib/restoreErrors';
import { BUSY_DELAY_MS, BUSY_MIN_HOLD_MS, useDelayedBusy } from '../lib/useDelayedBusy';
import { ProgressBar } from './ProgressBar';

export interface InlineStatusProps {
  busy?: boolean;
  busyLabel?: string;
  progress?: boolean;
  progressLabel?: string;
  progressValue?: number | null;
  /** Lỗi cần hiển thị ngay qua role="alert". Tự động lọc qua formatRestoreErrorVi trừ khi đã lọc sẵn. */
  error?: unknown;
  /** Đặt true khi lỗi đã đi qua đường lọc tiếng Việt an toàn (ví dụ formatImportErrorVi hoặc resources/model). */
  errorFormatted?: boolean;
  /** Thông báo tĩnh khi không bận và không lỗi. */
  message?: string | null;
  tone?: 'neutral' | 'ok' | 'warn' | 'danger';
  action?: ReactNode;
  className?: string;
  testId?: string;
  /** Xóa ngay trạng thái chờ hiển thị (ví dụ khi hộp thoại/màn hình đã hiện lỗi ở vùng riêng). */
  resetImmediate?: boolean;
  delayMs?: number;
  minHoldMs?: number;
}

export function InlineStatus({
  busy = false,
  busyLabel = 'Đang xử lý…',
  progress = false,
  progressLabel,
  progressValue = null,
  error = null,
  errorFormatted = false,
  message = null,
  tone = 'neutral',
  action,
  className,
  testId,
  resetImmediate = false,
  delayMs = BUSY_DELAY_MS,
  minHoldMs = BUSY_MIN_HOLD_MS,
}: InlineStatusProps) {
  const hasError = error !== null && error !== undefined && error !== '' && error !== false;
  const errorText = hasError
    ? errorFormatted && typeof error === 'string'
      ? error
      : formatRestoreErrorVi(error)
    : null;

  const showBusy = useDelayedBusy(busy && !hasError, {
    delayMs,
    minHoldMs,
    resetImmediate: hasError || resetImmediate,
  });

  if (errorText) {
    return (
      <div
        role="alert"
        aria-atomic="true"
        data-tone="danger"
        data-testid={testId}
        className={className ? `ash-inline-status ${className}` : 'ash-inline-status'}
      >
        <div className="ash-inline-status-row">
          <span className="ash-inline-status-text text-label">{errorText}</span>
          {action}
        </div>
      </div>
    );
  }

  if (showBusy) {
    return (
      <div
        data-state="busy"
        data-testid={testId}
        className={className ? `ash-inline-status ${className}` : 'ash-inline-status'}
      >
        <div className="ash-inline-status-row">
          <span
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="ash-inline-status-text text-label"
          >
            {busyLabel}
          </span>
          {action}
        </div>
        {progress && (
          <ProgressBar
            label={progressLabel ?? busyLabel}
            value={progressValue}
            compact
          />
        )}
      </div>
    );
  }

  if (busy) {
    // Vùng live trống trong cửa sổ trì hoãn < 300 ms: không chiếm khoảng trống bố cục, không gắn aria-busy.
    return <span role="status" aria-live="polite" aria-atomic="true" className="sr-only" />;
  }

  if (message) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-tone={tone}
        data-testid={testId}
        className={className ? `ash-inline-status ${className}` : 'ash-inline-status'}
      >
        <div className="ash-inline-status-row">
          <span className="ash-inline-status-text text-label">{message}</span>
          {action}
        </div>
      </div>
    );
  }

  return null;
}
