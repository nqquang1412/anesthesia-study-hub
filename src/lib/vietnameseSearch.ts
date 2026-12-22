/**
 * Chuẩn hóa chuỗi tiếng Việt để tìm kiếm không dấu, gộp `đ`/`Đ` về `d`.
 */
export function normalizeViSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replaceAll('đ', 'd')
    .trim();
}
