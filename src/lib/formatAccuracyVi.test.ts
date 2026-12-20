import { describe, expect, it } from 'vitest';
import { formatAccuracyVi } from './formatAccuracyVi';

describe('formatAccuracyVi', () => {
  it.each([
    [0, 0, 'Chưa làm'],
    [0, 9, '0/9 câu đúng (0,0%)'],
    [9, 9, '9/9 câu đúng (100,0%)'],
    [1, 9, '1/9 câu đúng (11,1%)'],
    [2, 3, '2/3 câu đúng (66,7%)'],
    [1, 16, '1/16 câu đúng (6,3%)'],
    [23, 2000, '23/2.000 câu đúng (1,2%)'],
    [1234, 2468, '1.234/2.468 câu đúng (50,0%)'],
  ] as const)('hiển thị %i/%i theo câu', (correct, total, expected) => {
    expect(formatAccuracyVi({ correct, total, unit: 'câu' })).toBe(expected);
  });

  it('ghi rõ lượt làm và không tự điền tỷ lệ khi IPC trả về null', () => {
    const attempts = { correct: 2, total: 18, unit: 'lượt' } as const;
    expect(formatAccuracyVi(attempts)).toBe('2/18 lượt đúng (11,1%)');
    expect(formatAccuracyVi({ ...attempts, percent: null })).toBe('2/18 lượt đúng');
  });

  it.each([[1, 0], [-1, 5], [NaN, 5], [2, Infinity]])(
    'không dựng tỷ lệ từ số đếm không hợp lệ %i/%i', (correct, total) => {
      expect(formatAccuracyVi({ correct, total, unit: 'câu' })).toBe('—');
    },
  );
});
