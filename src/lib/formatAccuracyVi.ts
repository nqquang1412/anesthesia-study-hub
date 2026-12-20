const percentDigits = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function formatPercentVi(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return `${percentDigits.format(value)}%`;
}

interface Accuracy {
  correct: number;
  total: number;
  unit: 'lượt' | 'câu';
  // Tổng quan có sẵn tỷ lệ từ IPC. Giữ nguyên cả trường hợp chưa có tỷ lệ.
  percent?: number | null;
}

export function formatAccuracyVi({ correct, total, unit, percent }: Accuracy): string {
  if (correct === 0 && total === 0) return 'Chưa làm';
  if (!Number.isSafeInteger(correct) || !Number.isSafeInteger(total) || correct < 0 || correct > total) {
    return '—';
  }
  const fraction = `${correct.toLocaleString('vi-VN')}/${total.toLocaleString('vi-VN')} ${unit} đúng`;
  const rate = percent === undefined ? (100 * correct) / total : percent;
  return rate != null && rate >= 0 && rate <= 100 ? `${fraction} (${formatPercentVi(rate)})` : fraction;
}
