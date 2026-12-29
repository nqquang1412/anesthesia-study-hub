export const READING_FONT = { sans: 'Không chân', serif: 'Có chân' } as const;

export function readingFontChoice(serif: boolean) {
  const current = serif ? READING_FONT.serif : READING_FONT.sans;
  const next = serif ? READING_FONT.sans : READING_FONT.serif;
  return { current, action: `Chuyển sang chữ ${next.toLowerCase()}` };
}
