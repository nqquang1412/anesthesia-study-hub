import { describe, expect, it } from 'vitest';
import { READING_FONT, readingFontChoice } from './readingFont';

describe('readingFont', () => {
  it('giữ nhãn tiếng Việt chuẩn cho phông chữ đọc không chân và có chân', () => {
    expect(READING_FONT).toEqual({ sans: 'Không chân', serif: 'Có chân' });
  });

  it('trả về trạng thái hiện tại và nhãn thao tác chuyển đổi cho cả hai chế độ phông', () => {
    expect(readingFontChoice(false)).toEqual({
      current: 'Không chân',
      action: 'Chuyển sang chữ có chân',
    });
    expect(readingFontChoice(true)).toEqual({
      current: 'Có chân',
      action: 'Chuyển sang chữ không chân',
    });
  });
});
