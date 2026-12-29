import { ashApi, type FlashcardRecord } from '../../lib/tauriApi';

export const BROWSE_PAGE_SIZE = 200;
// Bằng MAX_LIST_LIMIT của ash-core: mỗi lượt đọc trả tối đa từng này thẻ.
export const LIST_READ_MAX = 500;

export async function readCards(deckId: string | null, count: number): Promise<FlashcardRecord[]> {
  const cards = new Map<string, FlashcardRecord>();
  for (let offset = 0; cards.size < count;) {
    const size = Math.min(count - cards.size, LIST_READ_MAX);
    const page = await ashApi.flashcardListCards(deckId, size, offset);
    for (const card of page) cards.set(card.id, card);
    if (page.length < size) break;
    offset += page.length;
  }
  return [...cards.values()];
}

// Đọc lùi một thẻ để phát hiện kho đã đổi. Khi đó phải đọc lại từ đầu để không sót.
export function scanPage(cards: FlashcardRecord[], page: FlashcardRecord[]) {
  const last = cards.at(-1);
  const known = new Set(cards.map((c) => c.id));
  const fresh = page.filter((c) => !known.has(c.id));
  if (last && (page[0]?.id !== last.id || fresh.length !== page.length - 1)) return null;
  return { fresh, hasMore: page.length === LIST_READ_MAX };
}
