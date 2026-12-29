export type PdfReadingTone = 'original' | 'sepia' | 'night';

export const PDF_READING_TONE_KEY = 'ash-pdf-reading-tone';

export function isPdfReadingTone(value: unknown): value is PdfReadingTone {
  return value === 'original' || value === 'sepia' || value === 'night';
}
