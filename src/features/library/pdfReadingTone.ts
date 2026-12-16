export type PdfReadingTone = 'original' | 'sepia' | 'night';

export const PDF_READING_TONE_KEY = 'ash-pdf-reading-tone';
export const PDF_READING_TONE_EVENT = 'ash-pdf-reading-tone-change';

export interface PdfReadingToneOption {
  value: PdfReadingTone;
  shortLabel: string;
  label: string;
  hint: string;
}

export const PDF_READING_TONE_OPTIONS: readonly PdfReadingToneOption[] = [
  {
    value: 'original',
    shortLabel: 'Gốc',
    label: 'Nền gốc',
    hint: 'Giữ nguyên màu gốc cho ảnh giải phẫu, siêu âm và đồ thị.',
  },
  {
    value: 'sepia',
    shortLabel: 'Giấy dịu',
    label: 'Giấy dịu',
    hint: 'Làm dịu nền trắng bằng sắc giấy ấm nhẹ.',
  },
  {
    value: 'night',
    shortLabel: 'Đêm dịu',
    label: 'Đêm dịu',
    hint: 'Đảo tối nền trang PDF để giảm chói khi trực đêm.',
  },
];

export function isPdfReadingTone(value: unknown): value is PdfReadingTone {
  return value === 'original' || value === 'sepia' || value === 'night';
}

export function readSavedPdfReadingTone(): PdfReadingTone | null {
  try {
    if (typeof localStorage === 'undefined') {
      return null;
    }
    const saved = localStorage.getItem(PDF_READING_TONE_KEY);
    return isPdfReadingTone(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function getDefaultPdfReadingTone(): PdfReadingTone {
  if (typeof document === 'undefined') {
    return 'original';
  }
  const root = document.documentElement;
  const theme = root.getAttribute('data-theme');
  if (theme !== 'dark') {
    return 'original';
  }
  const surfaceMode = root.getAttribute('data-surface-mode');
  return surfaceMode === 'uniform' ? 'night' : 'sepia';
}

export function resolveEffectivePdfReadingTone(
  saved: PdfReadingTone | null,
  fallback: PdfReadingTone = getDefaultPdfReadingTone(),
): PdfReadingTone {
  return saved ?? fallback;
}

export function nextPdfReadingTone(current: PdfReadingTone): PdfReadingTone {
  if (current === 'original') return 'sepia';
  if (current === 'sepia') return 'night';
  return 'original';
}

export function savePdfReadingTone(tone: PdfReadingTone): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PDF_READING_TONE_KEY, tone);
    }
  } catch {
    // Bỏ qua lỗi bộ nhớ bị hạn chế để vẫn đổi chế độ trong phiên hiện tại.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<PdfReadingTone>(PDF_READING_TONE_EVENT, { detail: tone }));
  }
}
