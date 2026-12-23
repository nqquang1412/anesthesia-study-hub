import { describe, expect, it } from 'vitest';
import { clipParts, clipWords } from './excerpt';

describe('Cắt trích đoạn ở ranh giới từ (#271)', () => {
  it('giữ nguyên chuỗi ngắn, đổi dấu ba chấm của FTS', () => {
    expect(clipWords('Gây mê\n hồi sức', 40)).toBe('Gây mê hồi sức');
    expect(clipWords('...liều dẫn mê ở người lớn...', 40)).toBe('…liều dẫn mê ở người lớn…');
  });

  it('mọi giới hạn đều dừng ở từ trọn vẹn', () => {
    const text = 'Đặt nội khí quản khó, thông khí được bằng mặt nạ thanh quản';
    const words = new Set(text.split(/[\s,]+/));
    for (let max = 4; max < text.length; max++) {
      const out = clipWords(text, max);
      expect(out.endsWith('…')).toBe(true);
      expect(Array.from(out).length).toBeLessThanOrEqual(max + 1);
      for (const word of out.slice(0, -1).split(/[\s,]+/).filter(Boolean)) expect(words.has(word), out).toBe(true);
    }
  });

  it('không tách dấu tổ hợp khỏi chữ khi một từ dài hơn giới hạn', () => {
    const word = 'ế'.normalize('NFD').repeat(5);
    for (let max = 1; max < 12; max++) {
      const out = clipWords(word, max).slice(0, -1);
      expect(Array.from(out).length % 3).toBe(0);
    }
  });

  it('giữ cụm khớp, cắt lại hai mép Rust đã làm đứt', () => {
    const left = 'ủy sống ' + 'trước khi gây tê cần kiểm tra đông máu và tiểu cầu của người bệnh '.repeat(2);
    const right = ' ở tư thế ngồi hoặc nằm nghiêng'.repeat(8).slice(0, 150) + ' ngh';
    const out = clipParts([
      { text: left.slice(0, 80), matched: false }, { text: 'Tê tủy sống', matched: true }, { text: right, matched: false },
    ]);
    const whole = new Set((left + right).split(/\s+/));
    expect(out.map(part => part.matched)).toEqual([false, true, false]);
    expect(out[1].text).toBe('Tê tủy sống');
    expect(out[0].text).toMatch(/^…\S/);
    expect(out[2].text).toMatch(/^ \S.*…$/);
    expect(out[2].text).not.toContain('ngh…');
    expect(whole.has(out[0].text.slice(1).split(' ')[0])).toBe(true);
    expect(Array.from(out.map(part => part.text).join('')).length).toBeLessThanOrEqual(152);
  });

  it('cụm khớp dài hơn giới hạn chỉ có một dấu ba chấm', () => {
    for (const long of ['tê tủy sống '.repeat(5).trim(), 'x'.repeat(60)]) {
      const text = clipParts([{ text: long, matched: true }, { text: ' ở tư thế ngồi', matched: false }], 30)
        .map(part => part.text).join('');
      expect(text.match(/…/g)).toHaveLength(1);
      expect(text.endsWith('…')).toBe(true);
    }
  });

  it('không có cụm khớp thì cắt cuối, cụm khớp đứng một mình thì giữ nguyên', () => {
    expect(clipParts([{ text: 'mê '.repeat(80), matched: false }])[0].text).toMatch(/ mê…$/);
    expect(clipParts([{ text: '<b>Tê tủy sống</b>', matched: true }])).toEqual([{ text: '<b>Tê tủy sống</b>', matched: true }]);
  });
});
