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
  /** Chừa chỗ sẵn để thanh tiến trình/trạng thái không đẩy nút bên dưới khi xuất hiện ở >= 300 ms. */
  reserveSpace?: boolean;
  /** Nhãn mẫu để giữ chiều cao khe chừa chỗ đồng nhất ở cả font_scale 1.0 và 2.0. */
  reserveLabel?: string;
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
  reserveSpace = false,
  reserveLabel,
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

  const statusClassName =
    !reserveSpace && className ? `ash-inline-status ${className}` : 'ash-inline-status';

  let content: ReactNode = null;
  if (errorText) {
    content = (
      <div
        role="alert"
        aria-atomic="true"
        data-tone="danger"
        data-testid={testId}
        className={statusClassName}
      >
        <div className="ash-inline-status-row">
          <span className="ash-inline-status-text text-label">{errorText}</span>
          {action}
        </div>
      </div>
    );
  } else if (showBusy) {
    content = (
      <div
        data-state="busy"
        data-testid={testId}
        className={statusClassName}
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
  } else if (busy) {
    // Vùng live trống trong cửa sổ trì hoãn < 300 ms: không chiếm khoảng trống bố cục, không gắn aria-busy.
    content = <span role="status" aria-live="polite" aria-atomic="true" className="sr-only" />;
  } else if (message) {
    content = (
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-tone={tone}
        data-testid={testId}
        className={statusClassName}
      >
        <div className="ash-inline-status-row">
          <span className="ash-inline-status-text text-label">{message}</span>
          {action}
        </div>
      </div>
    );
  }

  if (reserveSpace) {
    return (
      <div className={className ? `ash-inline-status-slot ${className}` : 'ash-inline-status-slot'}>
        <div
          className="ash-inline-status-sizer"
          aria-hidden="true"
          data-reserve={reserveLabel ?? busyLabel}
          data-progress={progress ? 'true' : undefined}
        />
        {content}
      </div>
    );
  }

  return content;
}
