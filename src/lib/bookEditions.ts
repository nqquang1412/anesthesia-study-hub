import type { LibraryBook } from './tauriApi';

/** Giữ mã phân biệt khi lọc, sắp xếp hoặc mở lại một cuốn khác cùng tên. */
export function bookEditions(books: readonly LibraryBook[]) {
  const groups = new Map<string, LibraryBook[]>();
  for (const book of books) {
    const title = book.title.trim().normalize().toLocaleLowerCase('vi-VN');
    const group = groups.get(title) ?? [];
    group.push(book);
    groups.set(title, group);
  }
  const editions = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    let length = 8;
    const ids = [...new Set(group.map(book => book.id))];
    while (new Set(ids.map(id => id.slice(0, length))).size < ids.length) length += 4;
    for (const id of ids) editions.set(id, 'Bản ' + id.slice(0, length));
  }
  return editions;
}
