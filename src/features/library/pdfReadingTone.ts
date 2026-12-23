import type { PdfTocItem } from '../../lib/tauriApi';

export type PdfReadingTone = 'original' | 'sepia' | 'night';

export const PDF_READING_TONE_KEY = 'ash-pdf-reading-tone';
export const PDF_READING_TONE_EVENT = 'ash-pdf-reading-tone-change';

export interface PdfReadingToneOption {
  value: PdfReadingTone;
  shortLabel: string;
  label: string;
  hint: string;
  swatchBg: string;
  swatchFg: string;
}

export const PDF_READING_TONE_OPTIONS: readonly PdfReadingToneOption[] = [
  {
    value: 'original',
    shortLabel: 'Gốc',
    label: 'Nền gốc',
    hint: 'Màu trắng gốc cho ảnh giải phẫu, siêu âm và đồ thị.',
    swatchBg: 'var(--reader-tone-original-bg)',
    swatchFg: 'var(--reader-tone-original-fg)',
  },
  {
    value: 'sepia',
    shortLabel: 'Giấy ấm',
    label: 'Giấy ấm',
    hint: 'Sắc giấy ngà ấm dịu mắt khi đọc lâu.',
    swatchBg: 'var(--reader-tone-sepia-bg)',
    swatchFg: 'var(--reader-tone-sepia-fg)',
  },
  {
    value: 'night',
    shortLabel: 'Đêm OLED',
    label: 'Đêm OLED',
    hint: 'Nền tối hòa viền OLED giảm chói khi trực đêm.',
    swatchBg: 'var(--reader-tone-night-bg)',
    swatchFg: 'var(--reader-tone-night-fg)',
  },
];

export interface ActiveTocPath {
  activeKey: string | null;
  ancestorKeys: string[];
}

export function resolveActiveTocPath(
  tocItems: readonly PdfTocItem[],
  pageIndex: number,
  prefix = 'toc',
): ActiveTocPath {
  if (!Number.isFinite(pageIndex) || pageIndex < 0) {
    return { activeKey: null, ancestorKeys: [] };
  }
  let bestPage = -1;
  let bestKey: string | null = null;
  let bestAncestors: string[] = [];

  const visit = (items: readonly PdfTocItem[], parentPrefix: string, ancestors: readonly string[]) => {
    items.forEach((item, idx) => {
      const nodeKey = `${parentPrefix}-${idx}`;
      if (item.pageIndex !== null && item.pageIndex <= pageIndex && item.pageIndex >= bestPage) {
        bestPage = item.pageIndex;
        bestKey = nodeKey;
        bestAncestors = [...ancestors];
      }
      if (item.children.length > 0) {
        visit(item.children, nodeKey, [...ancestors, nodeKey]);
      }
    });
  };

  visit(tocItems, prefix, []);
  return { activeKey: bestKey, ancestorKeys: bestAncestors };
}

export function resolveActiveTocTitle(
  tocItems: readonly PdfTocItem[],
  pageIndex: number,
): string | null {
  let bestPage = -1;
  let bestTitle: string | null = null;
  const visit = (items: readonly PdfTocItem[]) => {
    for (const item of items) {
      if (item.pageIndex !== null && item.pageIndex <= pageIndex && item.pageIndex >= bestPage) {
        bestPage = item.pageIndex;
        bestTitle = item.title;
      }
      if (item.children.length > 0) {
        visit(item.children);
      }
    }
  };
  visit(tocItems);
  return bestTitle;
}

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
