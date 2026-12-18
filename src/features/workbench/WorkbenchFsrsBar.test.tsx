// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudySessionStateDto } from '../../lib/tauriApi';
import { WorkbenchFsrsBar, describeSavedRating, formatDueDateVi } from './WorkbenchFsrsBar';

type Srs = NonNullable<StudySessionStateDto['activeItem']['srs']>;

const REVIEW_MS = Date.UTC(2026, 11, 17, 3, 0, 0);
const DAY = 86_400_000;

function makeSrs(overrides: Partial<Srs> = {}): Srs {
  return {
    cardId: 'qbank:1:QA-Q001',
    state: 'review',
    stability: 40,
    difficulty: 5,
    scheduledDays: 49,
    dueEpochMs: REVIEW_MS + 49 * DAY,
    lastReviewEpochMs: REVIEW_MS,
    reps: 3,
    lapses: 0,
    isSuspended: false,
    lastLogId: 'log-1',
    currentRating: 'good',
    ratingSource: 'auto',
    advisedRating: 'good',
    advisedReasonCode: 'correct_normal',
    intervalPreviews: [
      { rating: 1, scheduledDays: 0, dueEpochMs: REVIEW_MS + 600_000, labelVi: '10 phút' },
      { rating: 2, scheduledDays: 21, dueEpochMs: REVIEW_MS + 21 * DAY, labelVi: '21 ngày' },
      { rating: 3, scheduledDays: 49, dueEpochMs: REVIEW_MS + 49 * DAY, labelVi: '2 tháng' },
      { rating: 4, scheduledDays: 82, dueEpochMs: REVIEW_MS + 82 * DAY, labelVi: '3 tháng' },
    ],
    ...overrides,
  } as Srs;
}

describe('WorkbenchFsrsBar (RM-04 · 02-A)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(srs: Srs, isOverridingSrs = false, onOverride = vi.fn()) {
    act(() => {
      root.render(
        <WorkbenchFsrsBar
          isStrictExam={false}
          srs={srs}
          isOverridingSrs={isOverridingSrs}
          onOverrideSrsRating={onOverride}
        />,
      );
    });
    return onOverride;
  }

  const status = () => container.querySelector('[role="status"]') as HTMLElement;
  const buttons = () => Array.from(container.querySelectorAll('button.rate-btn')) as HTMLButtonElement[];

  it('announces the persisted auto rating with exact interval and stored due date', () => {
    render(makeSrs());
    expect(status().textContent).toBe(
      `Đã lưu (tự chấm): Tốt · ôn lại sau 49 ngày — ${formatDueDateVi(REVIEW_MS + 49 * DAY)}`,
    );
    expect(status().getAttribute('aria-live')).toBe('polite');
    expect(formatDueDateVi(REVIEW_MS + 49 * DAY)).toMatch(/^Thứ .+, \d{2}\/\d{2}\/\d{4}$|^Chủ nhật, /i);
  });

  it('announces an override as saved only after the backend confirms it', () => {
    const srs = makeSrs();
    render(srs, true);
    expect(status().textContent).toBe('Đang lưu mức mới…');
    expect(status().textContent).not.toContain('Đã lưu');
    expect(buttons().every((b) => b.disabled)).toBe(true);

    render(
      makeSrs({
        currentRating: 'easy',
        ratingSource: 'userOverride',
        scheduledDays: 82,
        dueEpochMs: REVIEW_MS + 82 * DAY,
        lastLogId: 'log-2',
      }),
    );
    expect(status().textContent).toBe(
      `Đã lưu: Dễ · ôn lại sau 82 ngày — ${formatDueDateVi(REVIEW_MS + 82 * DAY)}`,
    );
  });

  it('keeps the previous saved rating when an override fails (no optimistic claim)', () => {
    const before = makeSrs();
    render(before, true);
    // Failure: parent keeps the old srs and clears the saving flag.
    render(before, false);
    expect(status().textContent).toContain('Đã lưu (tự chấm): Tốt');
  });

  it('marks exactly the saved rating with aria-pressed and the raised selected style', () => {
    render(makeSrs());
    const pressed = buttons().filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed).toHaveLength(1);
    expect(pressed[0].textContent).toContain('Tốt');
    expect(pressed[0].classList.contains('is-advised')).toBe(true);
    expect(container.querySelectorAll('.primary-btn')).toHaveLength(0);
  });

  it('shows the 10-minute relearn delay for Again without a calendar date', () => {
    expect(
      describeSavedRating(
        makeSrs({ currentRating: 'again', ratingSource: 'userOverride', scheduledDays: 0 }),
        false,
      ),
    ).toBe('Đã lưu: Lại · ôn lại sau 10 phút');
  });

  it('does not show an unsaved advisor suggestion as selected', () => {
    render(makeSrs({ lastLogId: null, currentRating: null, ratingSource: null }));
    expect(status().textContent).toBe('Chưa lưu mức nhớ cho câu này.');
    expect(buttons().some((b) => b.getAttribute('aria-pressed') === 'true')).toBe(false);
    expect(buttons().every((b) => b.disabled)).toBe(true);
  });

  it('renders nothing in strict exam', () => {
    act(() => {
      root.render(
        <WorkbenchFsrsBar isStrictExam srs={makeSrs()} isOverridingSrs={false} onOverrideSrsRating={vi.fn()} />,
      );
    });
    expect(container.innerHTML).toBe('');
  });

  it('sends the tapped rating code', () => {
    const onOverride = render(makeSrs());
    act(() => buttons()[3].click());
    expect(onOverride).toHaveBeenCalledWith(4);
  });
});
