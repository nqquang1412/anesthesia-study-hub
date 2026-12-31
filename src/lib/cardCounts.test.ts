import { describe, expect, it } from 'vitest';
import { isCardCountsRecord } from './cardCounts';

describe('isCardCountsRecord', () => {
  it('chấp nhận object rỗng và bản đồ số nguyên không âm', () => {
    expect(isCardCountsRecord({})).toBe(true);
    expect(isCardCountsRecord({ '101': 0, '102': 3 })).toBe(true);
  });

  it('từ chối null, mảng, số thực, số âm, NaN, Infinity và chuỗi', () => {
    expect(isCardCountsRecord(null)).toBe(false);
    expect(isCardCountsRecord(undefined)).toBe(false);
    expect(isCardCountsRecord([])).toBe(false);
    expect(isCardCountsRecord({ '101': 1.5 })).toBe(false);
    expect(isCardCountsRecord({ '101': -1 })).toBe(false);
    expect(isCardCountsRecord({ '101': Number.NaN })).toBe(false);
    expect(isCardCountsRecord({ '101': Number.POSITIVE_INFINITY })).toBe(false);
    expect(isCardCountsRecord({ '101': '2' })).toBe(false);
  });
});
