import { expect, it } from 'vitest';
import { bookEditions } from './bookEditions';
import type { LibraryBook } from './tauriApi';

it('chỉ đánh dấu sách cùng tên và phân biệt cả ID trùng tiền tố', () => {
  const books = [
    { id: 'abcdefgh-01', title: 'Gây mê' },
    { id: 'abcdefgh-02', title: ' GÂY MÊ '.normalize('NFD') },
    { id: 'other', title: 'Sổ tay' },
  ] as LibraryBook[];
  const labels = bookEditions(books);
  expect(new Set(labels.values()).size).toBe(2);
  expect(labels.has('other')).toBe(false);
  expect(bookEditions([...books].reverse())).toEqual(labels);
});
