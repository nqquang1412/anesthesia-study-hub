import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActiveSessionCard } from '../../lib/tauriApi';
import { compareSessionsByUpdatedDesc, ResumeSessions } from './ResumeSessions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeSession(overrides: Partial<ActiveSessionCard>): ActiveSessionCard {
  return {
    id: 'sess-default',
    mode: 'tutor',
    status: 'inProgress',
    title: 'Gia sư mẫu',
    answeredCount: 2,
    totalItems: 10,
    currentItemOrdinal: 3,
    remainingMs: null,
    updatedAtUtc: '2026-12-10T08:00:00Z',
    ...overrides,
  };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('ResumeSessions (#161) · comparator không bao giờ trả NaN khi thiếu updatedAtUtc', () => {
  it('compareSessionsByUpdatedDesc trả về 0 thay vì NaN khi cả 2 phiên đều thiếu hoặc hỏng updatedAtUtc', () => {
    const missingA = makeSession({ id: 'missing-a', updatedAtUtc: '' });
    const missingB = makeSession({ id: 'missing-b', updatedAtUtc: 'invalid-date' });
    const older = makeSession({ id: 'older', updatedAtUtc: '2026-12-10T07:00:00Z' });
    const newer = makeSession({ id: 'newer', updatedAtUtc: '2026-12-10T09:00:00Z' });

    const tieMissing = compareSessionsByUpdatedDesc(missingA, missingB);
    expect(Number.isNaN(tieMissing)).toBe(false);
    expect(tieMissing).toBe(0);
    expect(compareSessionsByUpdatedDesc(newer, older)).toBe(-1);
    expect(compareSessionsByUpdatedDesc(older, newer)).toBe(1);
    expect(compareSessionsByUpdatedDesc(newer, missingA)).toBe(-1);
    expect(compareSessionsByUpdatedDesc(missingA, newer)).toBe(1);
    expect(compareSessionsByUpdatedDesc(newer, makeSession({ id: 'same', updatedAtUtc: '2026-12-10T09:00:00Z' }))).toBe(0);
  });

  it('không trả NaN khi có >= 2 phiên thiếu hoặc hỏng updatedAtUtc và giữ thứ tự xác định', async () => {
    const comparatorResults: number[] = [];
    const origSort = Array.prototype.sort;
    vi.spyOn(Array.prototype, 'sort').mockImplementation(function (this: unknown[], compareFn) {
      return origSort.call(
        this,
        compareFn
          ? (a, b) => {
              const result = compareFn(a, b);
              comparatorResults.push(result);
              return result;
            }
          : undefined,
      );
    });

    const onResume = vi.fn();
    const sessions: ActiveSessionCard[] = [
      makeSession({ id: 'missing-1', title: 'Phiên trống 1', updatedAtUtc: '' }),
      makeSession({ id: 'valid-1', title: 'Phiên hợp lệ', updatedAtUtc: '2026-12-10T09:00:00Z' }),
      makeSession({ id: 'missing-2', title: 'Phiên hỏng 2', updatedAtUtc: 'not-a-date' }),
      makeSession({ id: 'missing-3', title: 'Phiên trống 3', updatedAtUtc: '   ' }),
    ];

    await act(async () => {
      root.render(
        <ResumeSessions sessions={sessions} canReadTopic={false} onResume={onResume} />,
      );
    });

    expect(comparatorResults.length).toBeGreaterThan(0);
    expect(comparatorResults.some((value) => Number.isNaN(value))).toBe(false);
    expect(comparatorResults.every((value) => value === -1 || value === 0 || value === 1)).toBe(true);

    const moreBtn = host.querySelector<HTMLButtonElement>('.dash-more-sessions')!;
    expect(moreBtn).not.toBeNull();
    await act(async () => {
      moreBtn.click();
    });

    const resumeButtons = [...host.querySelectorAll<HTMLButtonElement>('button[aria-label^="Tiếp tục:"]')];
    expect(resumeButtons).toHaveLength(4);
    for (const btn of resumeButtons) {
      await act(async () => {
        btn.click();
      });
    }
    expect(onResume.mock.calls).toEqual([
      ['valid-1'],
      ['missing-1'],
      ['missing-2'],
      ['missing-3'],
    ]);
    expect(host.textContent).not.toContain('Invalid Date');
    expect(resumeButtons[1].getAttribute('aria-label')).toContain('chưa rõ thời điểm cập nhật');
    expect(resumeButtons[2].getAttribute('aria-label')).toContain('chưa rõ thời điểm cập nhật');
  });

  it('gộp trùng ID và ưu tiên bài Thi thử đang dở khi examLocked dù nhiều phiên thiếu updatedAtUtc', async () => {
    const comparatorResults: number[] = [];
    const origSort = Array.prototype.sort;
    vi.spyOn(Array.prototype, 'sort').mockImplementation(function (this: unknown[], compareFn) {
      return origSort.call(
        this,
        compareFn
          ? (a, b) => {
              const result = compareFn(a, b);
              comparatorResults.push(result);
              return result;
            }
          : undefined,
      );
    });

    const onResume = vi.fn();
    const sessions: ActiveSessionCard[] = [
      makeSession({ id: 'dup-tutor', title: 'Gia sư cũ', answeredCount: 1, updatedAtUtc: '' }),
      makeSession({ id: 'missing-tutor', title: 'Gia sư thiếu giờ', updatedAtUtc: 'bad-utc' }),
      makeSession({
        id: 'active-exam',
        mode: 'exam',
        status: 'in_progress',
        title: 'Thi thử 60 phút',
        remainingMs: 300_000,
        updatedAtUtc: '',
      }),
      makeSession({
        id: 'dup-tutor',
        title: 'Gia sư mới hơn',
        answeredCount: 5,
        updatedAtUtc: '2026-12-10T10:00:00Z',
      }),
    ];

    await act(async () => {
      root.render(
        <ResumeSessions
          sessions={sessions}
          canReadTopic={false}
          examLocked={true}
          onResume={onResume}
        />,
      );
    });

    expect(comparatorResults.length).toBeGreaterThan(0);
    expect(comparatorResults.some((value) => Number.isNaN(value))).toBe(false);

    const moreBtn = host.querySelector<HTMLButtonElement>('.dash-more-sessions')!;
    await act(async () => {
      moreBtn.click();
    });

    const rows = [...host.querySelectorAll('.resumable-card')];
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('Thi thử 60 phút');
    expect(rows[1].textContent).toContain('Gia sư mới hơn');
    expect(rows[2].textContent).toContain('Gia sư thiếu giờ');

    const buttons = [...host.querySelectorAll<HTMLButtonElement>('button[aria-label^="Tiếp tục:"]')];
    expect(buttons[0].disabled).toBe(false);
    expect(buttons[1].disabled).toBe(true);
    expect(buttons[2].disabled).toBe(true);
  });
});
