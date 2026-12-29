// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudySessionStateDto } from '../../lib/tauriApi';
import {
  WorkbenchFsrsBar,
  describeSavedRating,
  describeSavedRatingCompact,
} from './WorkbenchFsrsBar';
import { formatDueDateTimeVi, formatDueDateVi } from '../../lib/reviewFormatting';
import { WorkbenchActionBar } from './WorkbenchActionBar';
import { makeSrsOverrideKey } from './workbenchHelpers';

type Srs = NonNullable<StudySessionStateDto['activeItem']['srs']>;

const REVIEW_MS = Date.UTC(2026, 11, 17, 3, 0, 0);
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
/** Independent expectation of the calendar part (device time zone), not via formatDueDateVi. */
function ddmmyyyy(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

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

  function render(srs: Srs, isOverridingSrs = false, onOverride = vi.fn(), compact = false) {
    act(() => {
      root.render(
        <WorkbenchFsrsBar
          isStrictExam={false}
          srs={srs}
          isOverridingSrs={isOverridingSrs}
          compact={compact}
          onOverrideSrsRating={onOverride}
        />,
      );
    });
    return onOverride;
  }

  const status = () => container.querySelector('[data-testid="fsrs-saved-status"]') as HTMLElement;
  const buttons = () => Array.from(container.querySelectorAll('button.rate-btn')) as HTMLButtonElement[];

  it('chỉ gợi ý 1–4 khi có lượt ôn cho phép chỉnh mức nhớ và khoảng ngày không dùng font-mono', () => {
    render(makeSrs());
    buttons().forEach((button, index) => {
      const key = String(index + 1);
      expect(button.getAttribute('aria-keyshortcuts')).toBe(key);
      expect(button.title).toContain(`(${key})`);
      expect(button.querySelector('.fsrs-key-prefix')?.textContent).toBe(key);
      const intervalEl = button.querySelector('.rate-btn-interval');
      expect(intervalEl).not.toBeNull();
      expect(intervalEl!.classList.contains('font-mono')).toBe(false);
      expect(intervalEl!.classList.contains('num')).toBe(true);
      expect(intervalEl!.classList.contains('text-caption')).toBe(true);
      expect(intervalEl!.classList.contains('text-label')).toBe(false);
    });
    const promptEl = container.querySelector('.fsrs-dock-prompt');
    expect(promptEl?.classList.contains('text-label')).toBe(true);
    render(makeSrs({ lastLogId: null }));
    expect(container.querySelector('.fsrs-key-prefix, [aria-keyshortcuts]')).toBeNull();
  });

  it('shows the persisted auto rating with exact interval and stored due date', () => {
    render(makeSrs());
    expect(status().textContent).toBe(
      `Đã lưu (tự chấm): Tốt, ôn lại sau 49 ngày — ${formatDueDateVi(REVIEW_MS + 49 * DAY)}`,
    );
    expect(status().textContent).toContain(ddmmyyyy(REVIEW_MS + 49 * DAY));
    expect(formatDueDateVi(REVIEW_MS + 49 * DAY)).toMatch(/^(Thứ .+|Chủ nhật), \d{2}\/\d{2}\/\d{4}$/);
  });

  it('shows an override as saved only after the backend confirms it', () => {
    const srs = makeSrs();
    const onOverride = render(srs, true);
    expect(status().textContent).toBe('Đang lưu mức mới…');
    expect(status().textContent).not.toContain('Đã lưu');
    expect(buttons().every((b) => b.disabled)).toBe(true);
    // Ca phá (7): khi isOverridingSrs=true mọi nút đều bị khóa, bấm không gửi lệnh trùng
    act(() => {
      for (const b of buttons()) b.click();
    });
    expect(onOverride).not.toHaveBeenCalled();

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
      `Đã lưu: Dễ, ôn lại sau 82 ngày — ${formatDueDateVi(REVIEW_MS + 82 * DAY)}`,
    );
  });

  it('says the new rating was not saved when an override fails, keeping the old one', () => {
    const before = makeSrs();
    render(before, true);
    expect(status().textContent).toBe('Đang lưu mức mới…');
    // useWorkbenchSession records the failure from its own try/catch on this review.
    render({ ...before, overrideFailedRating: 4 }, false);
    expect(status().textContent).toMatch(/^Không lưu được mức mới\. Vẫn giữ — Đã lưu \(tự chấm\): Tốt/);
    expect(status().getAttribute('data-state')).toBe('error');
    // While retrying, the saving state wins over the stale failure.
    render({ ...before, overrideFailedRating: 4 }, true);
    expect(status().textContent).toBe('Đang lưu mức mới…');
    // A later success clears it (the hook sets overrideFailedRating: null).
    render(makeSrs({ lastLogId: 'log-3', currentRating: 'hard', ratingSource: 'userOverride', scheduledDays: 21, dueEpochMs: REVIEW_MS + 21 * DAY, overrideFailedRating: null }), false);
    expect(status().textContent).toMatch(/^Đã lưu: Khó, ôn lại sau 21 ngày — /);
    expect(status().getAttribute('data-state')).toBe('idle');
  });
  it('hides interval numbers (02-B) and reports the card schedule when previews are not exact', () => {
    const due = REVIEW_MS + 60 * DAY;
    render(makeSrs({ intervalPreviewsExact: false, scheduledDays: 5, dueEpochMs: due }));
    expect(buttons().map((b) => b.textContent)).toEqual(['1Lại', '2Khó', '3Tốt', '4Dễ']);
    expect(status().textContent).toBe(
      `Đã lưu Tốt cho lượt này. Thẻ đã có lượt ôn khác — lịch hiện tại: ôn lại sau 5 ngày — ${formatDueDateVi(due)}`,
    );
    expect(status().textContent).toContain(ddmmyyyy(due));
  });
  it('marks exactly the saved rating with aria-pressed and the raised selected style', () => {
    render(makeSrs());
    const pressed = buttons().filter((b) => b.getAttribute('aria-pressed') === 'true');
    expect(pressed).toHaveLength(1);
    expect(pressed[0].textContent).toContain('Tốt');
    expect(pressed[0].classList.contains('is-advised')).toBe(true);
    expect(container.querySelectorAll('.primary-btn, .ash-btn[data-variant="primary"]')).toHaveLength(0);
  });

  it('shows the 10-minute relearn delay with time and date, crossing midnight', () => {
    const lateNight = new Date(2026, 11, 18, 23, 55).getTime();
    const due = lateNight + 10 * 60_000;
    const text = describeSavedRating(
      makeSrs({ currentRating: 'again', ratingSource: 'userOverride', scheduledDays: 0, dueEpochMs: due }),
      false,
    );
    expect(text).toBe(`Đã lưu: Lại, ôn lại sau 10 phút — ${formatDueDateTimeVi(due)}`);
    expect(text).toContain('00:05');
    expect(text).toContain('19/12/2026');
  });

  it('compact mode formats single-line phone saved status (same year, different year, 10m)', () => {
    const ref2026 = new Date(2026, 11, 22, 10, 0);
    const dec26_2026 = new Date(2026, 11, 26, 10, 0).getTime();
    const feb5_2027 = new Date(2027, 1, 5, 10, 0).getTime();
    expect(
      describeSavedRatingCompact(makeSrs({ scheduledDays: 4, dueEpochMs: dec26_2026 }), false, false, ref2026),
    ).toBe('Đã lưu, ôn lại 26/12');
    expect(
      describeSavedRatingCompact(makeSrs({ scheduledDays: 45, dueEpochMs: feb5_2027 }), false, false, ref2026),
    ).toBe('Đã lưu, ôn lại 5/2/2027');
    expect(
      describeSavedRatingCompact(makeSrs({ scheduledDays: 0, dueEpochMs: dec26_2026 }), false, false, ref2026),
    ).toBe('Đã lưu, ôn lại sau 10 phút');
    render(makeSrs({ scheduledDays: 0 }), false, vi.fn(), true);
    expect(status().textContent).toBe('Đã lưu, ôn lại sau 10 phút');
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

  it('WorkbenchActionBar (#129): chỉ hiện "Đang lưu mức mới…" đúng câu khớp overridingSrsKey', () => {
    const session = {
      id: 'sess-bar-129',
      mode: 'tutor' as const,
      status: 'inProgress' as const,
      totalItems: 2,
    } as StudySessionStateDto['session'];
    const makeItem = (sessionItemId: number, itemOrdinal: number, lastLogId: string) => ({
      sessionItemId,
      itemOrdinal,
      options: [],
      isLocked: false,
      isSubmitted: true,
      srs: makeSrs({ lastLogId }),
    }) as unknown as StudySessionStateDto['activeItem'];
    const item1 = makeItem(101, 1, 'log-1');
    const item2 = makeItem(102, 2, 'log-2');
    const key1 = makeSrsOverrideKey(session.id, item1.sessionItemId, 'log-1');

    const renderBar = (activeItem: StudySessionStateDto['activeItem']) => {
      act(() => {
        root.render(
          <WorkbenchActionBar
            narrowHost={null}
            viewMode="session"
            currentSession={session}
            activeItem={activeItem}
            previewDetail={null}
            previewChecked={false}
            activePreviewIdx={-1}
            previewQuestions={[]}
            revealSessionAnswers={true}
            isStrictExam={false}
            isSessionBusy={false}
            isOverridingSrs={true}
            overridingSrsKey={key1}
            selectedOptionOrdinal={null}
            onOverrideSrsRating={vi.fn()}
            onJumpSessionOrdinal={vi.fn()}
            onReturnToSetup={vi.fn()}
            onSubmitTutorItem={vi.fn()}
            onLockExamCaseStep={vi.fn()}
            onFinishSession={vi.fn()}
            onCheckPreview={vi.fn()}
            onSelectPreviewQuestion={vi.fn()}
          />,
        );
      });
    };

    renderBar(item1);
    expect(status().textContent).toBe('Đang lưu mức mới…');
    expect(buttons().every((b) => b.disabled)).toBe(true);

    // Đổi sang câu 2 khi overridingSrsKey vẫn trỏ tới câu 1 -> câu 2 không hiện nhãn đang lưu
    renderBar(item2);
    expect(status().textContent).not.toContain('Đang lưu mức mới…');
    expect(buttons().every((b) => !b.disabled)).toBe(true);
  });
});
