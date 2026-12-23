import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { AlertTriangle, CheckCircle2, FileArchive, HardDrive, RefreshCw, ShieldAlert } from 'lucide-react';
import { openModal } from '../../app/useModal';
import { androidHost, useViewportWidth } from '../../app/layout';
import { formatBytesVi } from '../../lib/restoreErrors';
import { busyButtonProps, useDelayedBusy } from '../../lib/useDelayedBusy';
import { InlineStatus } from '../../components/InlineStatus';
import type { RestorePreflightDto, StoreCountsSummary } from '../../lib/tauriApi';
import { formatVi } from './formatVi';

export interface RestorePreflightDialogProps {
  preflight: RestorePreflightDto | null;
  confirming: boolean;
  rechecking: boolean;
  confirmError: string | null;
  recheckRequired: boolean;
  onConfirm: (overwriteAck: boolean) => void;
  onCancel: () => void;
  onRecheckInternal?: (fileName: string) => void;
  onRepickExternal?: () => void;
}

function formatUtcDisplayVi(raw: string): string {
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) {
    return raw;
  }
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(parsed));
}

function renderLiveCell(
  liveUnavailable: boolean,
  liveCounts: StoreCountsSummary | null,
  renderValue: (c: StoreCountsSummary) => string,
): string {
  if (liveUnavailable || !liveCounts) {
    return 'Không đọc được (kho đang khóa)';
  }
  return renderValue(liveCounts);
}

export function RestorePreflightDialog({
  preflight,
  confirming,
  rechecking,
  confirmError,
  recheckRequired,
  onConfirm,
  onCancel,
  onRecheckInternal,
  onRepickExternal,
}: RestorePreflightDialogProps) {
  const compact = useViewportWidth() < 480;
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const [ackChecked, setAckChecked] = useState(false);

  const titleId = useId();
  const descId = useId();
  const isBusy = confirming || rechecking;
  const showConfirmBusy = useDelayedBusy(confirming, { resetImmediate: Boolean(confirmError) });
  const showRecheckBusy = useDelayedBusy(rechecking, { resetImmediate: Boolean(confirmError) });

  // Luôn reset checkbox ACK mỗi khi mở vé Preflight mới hoặc kiểm tra lại.
  useEffect(() => {
    setAckChecked(false);
  }, [preflight?.token]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !preflight) {
      return;
    }
    const close = openModal(dialog, cancelBtnRef.current);
    return close;
  }, [preflight?.token]);

  if (!preflight) {
    return null;
  }

  const handleDialogKeyDown = (e: KeyboardEvent<HTMLDialogElement>) => {
    e.stopPropagation();
    // Bảo toàn bộ gõ tiếng Việt (Telex/VNI) và bỏ qua key repeat (`T17`, `PO-20`).
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.repeat) {
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!isBusy) {
        onCancel();
      }
    }
  };

  const canConfirm =
    (!preflight.requiresOverwriteAck || ackChecked) &&
    !preflight.insufficientDiskSpace &&
    !recheckRequired &&
    !isBusy;

  const hasOutboxOrDraftActivity =
    (preflight.livePendingSyncOutboxCount ?? 0) > 0 ||
    (preflight.livePendingResourceOutboxCount ?? 0) > 0 ||
    (preflight.liveOpenTutorOrPracticeCount ?? 0) > 0 ||
    (preflight.liveResourceDraftCount ?? 0) > 0;

  const emptyPdfFlagWarning = preflight.includesPdfs && preflight.pdfFileCount === 0;
  const { liveStoreUnavailable, liveCounts, backupCounts } = preflight;
  const live = (value: (counts: StoreCountsSummary) => string) =>
    renderLiveCell(liveStoreUnavailable, liveCounts, value);
  const comparison = [
    ['Câu hỏi ngân hàng đề', live(c => formatVi(c.questionCount)), formatVi(backupCounts.questionCount)],
    ['Thẻ ghi nhớ (Flashcards)', live(c => formatVi(c.flashcardCount)), formatVi(backupCounts.flashcardCount)],
    ['Lượt ôn tập FSRS-5', live(c => formatVi(c.srsReviewCount)), formatVi(backupCounts.srsReviewCount)],
    ['Giáo trình PDF', live(c => formatVi(c.bookCount)), formatVi(backupCounts.bookCount)],
    ['Bài thi (Exam) đang dở', live(c => c.hasInProgressExam ? 'Có' : 'Không'),
      backupCounts.hasInProgressExam ? 'Có (sẽ mở ngay)' : 'Không'],
  ];
  const hasPdfAlerts =
    emptyPdfFlagWarning ||
    preflight.pdfsRemovedOnRestoreCount > 0 ||
    preflight.pdfsOverwrittenOnRestoreCount > 0 ||
    preflight.backupBooksMissingPdfOnDeviceCount > 0 ||
    preflight.backupBooksMismatchedPdfOnDeviceCount > 0;

  return (
    <dialog
      ref={dialogRef}
      data-testid="restore-preflight-dialog"
      data-blocking-progress={isBusy ? '' : undefined}
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(e) => {
        e.preventDefault();
        if (!isBusy) {
          onCancel();
        }
      }}
      onKeyDown={handleDialogKeyDown}
      className="overlay-fullscreen restore-preflight m-auto w-[min(42rem,calc(100vw-2rem))] gap-3 rounded-2xl border p-3 md:gap-5 md:p-5"
    >
      {/* Android WebView có thể ẩn nội dung con khỏi TalkBack nếu vùng cuộn vừa có tên vừa nhận focus.
          Ngoài Android, cho phép Tab đến vùng cuộn cả khi kho trống và không có checkbox ghi đè. */}
      <div
        className="min-h-0 overflow-auto"
        data-testid="restore-preflight-body"
        tabIndex={androidHost() ? undefined : 0}
      >
        <div className="flex items-start gap-3">
          <div
            className="preflight-icon flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
            data-tone={preflight.liveStoreUnavailable ? 'danger' : 'warn'}
          >
            <ShieldAlert size={20} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-title font-semibold">
              {preflight.liveStoreUnavailable
                ? 'Xác nhận cứu hộ toàn kho từ bản sao lưu'
                : 'Kiểm tra & xác nhận khôi phục dữ liệu'}
            </h2>
            <p id={descId} className="preflight-muted mt-1 text-body">
              Đối chiếu dữ liệu giữa kho hiện tại và bản sao lưu trước khi thay thế. Không có thay đổi nào được ghi cho tới khi bạn xác nhận.
            </p>
          </div>
        </div>

        {/* Thông tin nguồn ZIP */}
        <div
          data-testid="restore-preflight-meta"
          className="preflight-box mt-4 rounded-xl border p-3 text-label"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 font-medium">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <FileArchive size={16} aria-hidden="true" />
              <span>
                {preflight.sourceKind === 'internalBackup' ? 'Bản sao lưu nội bộ: ' : 'Tệp ZIP ngoài: '}
                {preflight.displayName ?? preflight.sourceFileName ?? 'Bản sao lưu'}
              </span>
            </span>
            <span className="preflight-muted num">
              {formatBytesVi(preflight.archiveBytes)} · {formatUtcDisplayVi(preflight.createdAtUtc)}
            </span>
          </div>
          <div className="preflight-muted mt-1 flex flex-wrap gap-x-4 gap-y-1 num">
            <span>
              SHA-256:{' '}
              <code className="font-mono break-all">{preflight.archiveSha256.slice(0, 12)}…</code>
            </span>
            <span>Schema v{preflight.schemaVersion}</span>
            <span>{formatVi(preflight.fileCount)} tệp ({formatVi(preflight.pdfFileCount)} PDF, {formatVi(preflight.mediaFileCount)} media)</span>
          </div>
        </div>

        <div className="preflight-table-wrap mt-4 rounded-xl border text-label num">
          {compact ? (
            <dl data-testid="restore-preflight-comparison" className="divide-y divide-(--border)">
              {comparison.map(([label, current, backup]) => (
                <div className="p-3" key={label}>
                  <dt className="font-semibold">{label}</dt>
                  <dd className="mt-1">Kho trên máy hiện tại: {current}</dd>
                  <dd>Trong bản sao lưu: {backup}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <table data-testid="restore-preflight-comparison" className="w-full border-collapse text-left">
              <colgroup>
                <col className="w-[42%]" />
                <col className="w-[29%]" />
                <col className="w-[29%]" />
              </colgroup>
              <thead>
                <tr>
                  <th className="px-3 py-2 font-semibold">Thành phần</th>
                  <th className="px-3 py-2 font-semibold">Kho trên máy hiện tại</th>
                  <th className="px-3 py-2 font-semibold">Trong bản sao lưu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-(--border)">
                {comparison.map(([label, current, backup]) => (
                  <tr key={label}>
                    <th scope="row" className="px-3 py-2 font-medium">{label}</th>
                    <td className="px-3 py-2">{current}</td>
                    <td className="px-3 py-2">{backup}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Cảnh báo thay đổi chưa đồng bộ / nháp / phiên học mở */}
        {hasOutboxOrDraftActivity && (
          <div
            data-testid="restore-preflight-outbox-warning"
            role="note"
            className="preflight-callout mt-3 rounded-xl border p-3 text-label"
            data-tone="warn"
          >
            <div className="preflight-callout-title flex items-center gap-1.5 font-semibold">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>Dữ liệu chưa đồng bộ hoặc đang soạn thảo sẽ bị ghi đè</span>
            </div>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 num">
              {(preflight.livePendingSyncOutboxCount ?? 0) > 0 && (
                <li>{formatVi(preflight.livePendingSyncOutboxCount!)} sự kiện đồng bộ đang chờ tải lên Drive</li>
              )}
              {(preflight.livePendingResourceOutboxCount ?? 0) > 0 && (
                <li>{formatVi(preflight.livePendingResourceOutboxCount!)} thay đổi học liệu lâm sàng chưa đồng bộ</li>
              )}
              {(preflight.liveOpenTutorOrPracticeCount ?? 0) > 0 && (
                <li>{formatVi(preflight.liveOpenTutorOrPracticeCount!)} phiên Tutor / Practice đang mở dở</li>
              )}
              {(preflight.liveResourceDraftCount ?? 0) > 0 && (
                <li>{formatVi(preflight.liveResourceDraftCount!)} bản nháp ghi chú lâm sàng chưa chốt</li>
              )}
            </ul>
          </div>
        )}

        {/* Cảnh báo PDF thực tế */}
        {hasPdfAlerts && (
          <div
            data-testid="restore-preflight-pdf-alerts"
            role="alert"
            className="preflight-callout mt-3 rounded-xl border p-3 text-label"
            data-tone="warn"
          >
            <div className="preflight-callout-title flex items-center gap-1.5 font-semibold">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>Tác động lên giáo trình PDF trên thiết bị</span>
            </div>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 num">
              {emptyPdfFlagWarning && (
                <li>
                  Bản sao lưu đánh dấu kèm PDF nhưng danh sách tệp có 0 giáo trình PDF — các tệp PDF đang có trên máy có thể bị xóa sạch khi khôi phục.
                </li>
              )}
              {preflight.pdfsRemovedOnRestoreCount > 0 && (
                <li>{formatVi(preflight.pdfsRemovedOnRestoreCount)} tệp PDF trên thiết bị sẽ bị xóa khỏi kho sau khôi phục.</li>
              )}
              {preflight.pdfsOverwrittenOnRestoreCount > 0 && (
                <li>{formatVi(preflight.pdfsOverwrittenOnRestoreCount)} tệp PDF trên máy sẽ bị ghi đè bởi nội dung khác.</li>
              )}
              {preflight.backupBooksMissingPdfOnDeviceCount > 0 && (
                <li>{formatVi(preflight.backupBooksMissingPdfOnDeviceCount)} sách trong bản sao lưu hiện chưa có tệp PDF trên thiết bị.</li>
              )}
              {preflight.backupBooksMismatchedPdfOnDeviceCount > 0 && (
                <li>
                  {formatVi(preflight.backupBooksMismatchedPdfOnDeviceCount)} sách trùng đường dẫn trên máy nhưng khác mã SHA-256 (sẽ bị chặn mở tới khi nạp đúng tệp PDF).
                </li>
              )}
            </ul>
          </div>
        )}

        {/* Thông tin dung lượng & bảo hiểm */}
        <div
          data-testid="restore-preflight-disk-info"
          className="preflight-box mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3 text-label"
        >
          <div className="inline-flex items-center gap-2">
            <HardDrive size={16} aria-hidden="true" />
            <span className="num">
              Cần dung lượng trống: <strong>{formatBytesVi(preflight.requiredDiskBytes)}</strong> · Hiện có:{' '}
              <strong>{formatBytesVi(preflight.availableDiskBytes)}</strong>
            </span>
          </div>
          <span className="preflight-muted inline-flex items-center gap-1">
            <CheckCircle2 size={16} aria-hidden="true" />
            {preflight.rescueCopyRequired
              ? 'Sẽ sao chép bảo tồn hiện trường trước cứu hộ'
              : preflight.isLiveStoreEmpty
                ? 'Kho hiện tại trống'
                : preflight.preRestoreWillIncludePdfs
                  ? 'Sẽ tạo bản bảo hiểm kèm PDF trước khi thay'
                  : 'Sẽ tạo bản bảo hiểm dữ liệu trước khi thay'}
          </span>
        </div>

        {preflight.insufficientDiskSpace && (
          <div
            data-testid="restore-preflight-disk-error"
            role="alert"
            className="preflight-callout mt-3 rounded-xl border p-3 text-label font-medium"
            data-tone="danger"
          >
            Không đủ dung lượng đĩa trống tối thiểu để khôi phục an toàn (kèm phần dự phòng và bản bảo hiểm). Vui lòng giải phóng bộ nhớ rồi thử lại.
          </div>
        )}

        {confirmError && (
          <div
            data-testid="restore-preflight-error"
            role="alert"
            className="preflight-callout mt-3 rounded-xl border p-3 text-label"
            data-tone="danger"
          >
            <div>{confirmError}</div>
            {recheckRequired && (
              <div className="mt-2">
                {preflight.sourceKind === 'internalBackup' &&
                preflight.sourceFileName &&
                onRecheckInternal ? (
                  <button
                    type="button"
                    data-testid="restore-preflight-recheck-btn"
                    disabled={isBusy}
                    {...busyButtonProps(showRecheckBusy)}
                    onClick={() => onRecheckInternal(preflight.sourceFileName!)}
                    className="ash-btn min-h-touch"
                    data-variant="secondary"
                  >
                    <RefreshCw size={16} aria-hidden="true" />
                    <span>{rechecking ? 'Đang kiểm tra lại…' : 'Kiểm tra lại bản sao lưu này'}</span>
                  </button>
                ) : (
                  onRepickExternal && (
                    <button
                      type="button"
                      data-testid="restore-preflight-repick-btn"
                      disabled={isBusy}
                      {...busyButtonProps(showRecheckBusy)}
                      onClick={onRepickExternal}
                      className="ash-btn min-h-touch"
                      data-variant="secondary"
                    >
                      <RefreshCw size={16} aria-hidden="true" />
                      <span>{rechecking ? 'Đang chọn lại…' : 'Chọn lại tệp ZIP để kiểm tra'}</span>
                    </button>
                  )
                )}
              </div>
            )}
          </div>
        )}

        {/* Checkbox xác nhận ghi đè bắt buộc (`G3-3A`) */}
        {preflight.requiresOverwriteAck && (
          <label
            className="preflight-box mt-4 flex min-h-touch cursor-pointer items-start gap-3 rounded-xl border p-3 text-label"
          >
            <input
              type="checkbox"
              data-testid="restore-overwrite-ack-checkbox"
              checked={ackChecked}
              disabled={isBusy || preflight.insufficientDiskSpace || recheckRequired}
              onChange={(e) => setAckChecked(e.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0"
            />
            <span>
              Tôi đã đối chiếu số liệu và hiểu rằng toàn bộ dữ liệu hiện có trên máy (kể cả thay đổi chưa đồng bộ hoặc nháp đang mở) sẽ bị thay thế bởi bản sao lưu này.
            </span>
          </label>
        )}
        <InlineStatus
          busy={isBusy}
          busyLabel={
            confirming
              ? 'Đang khôi phục dữ liệu từ tệp ZIP…'
              : 'Đang kiểm tra lại bản sao lưu…'
          }
          progress
          progressLabel={
            confirming
              ? 'Tiến trình khôi phục tệp ZIP'
              : 'Tiến trình kiểm tra tệp ZIP'
          }
          resetImmediate={Boolean(confirmError)}
          className="mt-3"
          testId="restore-preflight-progress"
        />
      </div>

      {/* Khi xoay ngang, cho chữ xuống dòng trong từng nút để dành chỗ cho nội dung.
          Padding giữ viền focus bên trong khung cuộn của footer. */}
      <footer className="-m-1.5 flex max-h-[calc(var(--dialog-limit)/2)] shrink-0 flex-wrap justify-end gap-(--control-gap) overflow-y-auto p-1.5 landscape:flex-nowrap">
        <button
          ref={cancelBtnRef}
          type="button"
          data-testid="restore-preflight-cancel-btn"
          disabled={isBusy}
          onClick={() => {
            if (!isBusy) {
              onCancel();
            }
          }}
          className="ash-btn min-h-touch"
          data-variant="secondary"
        >
          Giữ dữ liệu hiện tại
        </button>
        <button
          type="button"
          data-testid="restore-preflight-confirm-btn"
          disabled={!canConfirm}
          {...busyButtonProps(showConfirmBusy)}
          onClick={() => onConfirm(preflight.requiresOverwriteAck ? ackChecked : false)}
          className="ash-btn min-h-touch"
          data-variant="primary"
        >
          {confirming ? 'Đang khôi phục…' : 'Xác nhận khôi phục'}
        </button>
      </footer>
    </dialog>
  );
}
