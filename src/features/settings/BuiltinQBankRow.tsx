import { Database } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ashApi, type BuiltinQBankInfo } from '../../lib/tauriApi';
import { busyButtonProps } from '../../lib/useDelayedBusy';
import { formatVi } from './formatVi';

type VerifiedInfo = Exclude<BuiltinQBankInfo, { status: 'unavailable' }>;

interface Props {
  busy: boolean;
  showBusy?: boolean;
  onImport: () => void;
  onAvailabilityChange?: (available: boolean) => void;
}

export function BuiltinQBankRow({ busy, showBusy = false, onImport, onAvailabilityChange }: Props) {
  const [info, setInfo] = useState<VerifiedInfo | 'invalid' | null>(null);

  useEffect(() => {
    let current = true;
    onAvailabilityChange?.(false);
    // Chỉ Rust xác minh gói. Không suy ra trạng thái cài đặt từ tổng số câu trong kho.
    ashApi.gmhsBuiltinQBankInfo().then((result) => {
      if (!current) return;
      if (result?.status === 'unavailable') {
        onAvailabilityChange?.(false);
        return;
      }
      if (!result || !['available', 'conflict', 'installed'].includes(result.status)
        || !Number.isSafeInteger(result.questionCount) || result.questionCount <= 0
        || typeof result.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(result.sha256)) {
        setInfo('invalid');
        onAvailabilityChange?.(false);
        return;
      }
      setInfo(result);
      onAvailabilityChange?.(result.status === 'available');
    }).catch(() => {
      if (current) {
        setInfo('invalid');
        onAvailabilityChange?.(false);
      }
    });
    return () => {
      current = false;
      onAvailabilityChange?.(false);
    };
  }, [onAvailabilityChange]);

  if (!info) return null;
  if (info === 'invalid') {
    return (
      <div role="alert" className="settings-row settings-row-desc">
        Chưa xác minh được gói đi kèm. Nhấn “Làm mới” để kiểm tra lại hoặc chọn tệp .zip.
      </div>
    );
  }

  const count = formatVi(info.questionCount);
  return (
    <div className="settings-row" role="group" aria-labelledby="builtin-qbank-title">
      <div className="settings-row-main">
        <div id="builtin-qbank-title" className="settings-row-label">Bộ câu hỏi đi kèm</div>
        <div className="settings-row-desc" id="builtin-qbank-hint">
          {info.status === 'installed'
            ? `Đã có trên máy · ${count} câu. Không cần nạp lại.`
            : info.status === 'conflict'
              ? 'Kho hiện có phiên bản khác. Giữ nguyên bộ đang dùng và tiến độ học.'
              : 'GMHS · Dùng ngoại tuyến, không cần chọn tệp .zip.'}
        </div>
      </div>
      {info.status === 'available' && (
        <button
          id="settings-gmhs-builtin"
          type="button"
          disabled={busy}
          {...busyButtonProps(showBusy)}
          className="ash-btn num"
          data-variant="primary"
          aria-describedby="builtin-qbank-hint"
          onClick={onImport}
        >
          <Database size={16} aria-hidden="true" />
          <span>Nạp {count} câu</span>
        </button>
      )}
    </div>
  );
}
