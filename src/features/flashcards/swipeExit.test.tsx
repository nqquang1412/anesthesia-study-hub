import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { SwipeableClozeStackProps } from './SwipeableClozeStack';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let stack!: SwipeableClozeStackProps;
vi.mock('./SwipeableClozeStack', async (original) => ({
  ...await original<typeof import('./SwipeableClozeStack')>(),
  SwipeableClozeStack: (props: SwipeableClozeStackProps) => { stack = props; return null; },
}));
vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    flashcardListDecks: async () => [],
    flashcardListCards: async () => [],
    flashcardGetDueQueue: async () => [{
      card: { id: 'fc-1', deckName: 'Bộ thẻ', cardType: 'basic', front: 'Trước', back: 'Sau', sourceRef: null, imageRefs: [] },
      srs: { state: 'new', reps: 0 }, clozeBlanks: [], intervalPreviews: [],
    }],
    flashcardReviewCard: async () => ({ card: null, log: null }),
  },
}));

import { FlashcardsView } from './FlashcardsView';

it('#260 · hủy lúc thẻ đang bay ra thì lượt chấm vẫn kết thúc, không treo lời hứa', async () => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(<FlashcardsView />));
  // Giữ đồng hồ đứng yên: chỉ việc hủy mới có thể kết thúc lời hứa.
  vi.useFakeTimers();
  try {
    let saved: unknown = 'treo';
    await act(async () => {
      stack.onCommitStateChange?.(true);
      void Promise.resolve(stack.onRate('fc-1', 3)).then((result) => { saved = result; });
    });
    expect(saved).toBe('treo');
    await act(async () => root.unmount());
    expect(saved).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
