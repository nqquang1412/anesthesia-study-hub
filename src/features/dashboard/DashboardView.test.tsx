import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    dashboardGetSnapshot: vi.fn(),
    studyGetSessionState: vi.fn(),
  },
}));

import { ashApi, type DashboardSnapshot, type StudySessionStateDto } from '../../lib/tauriApi';
import { AccuracyTrendChart, ActivityHeatmapChart, FsrsForecastChart, formatDeltaVi, parseReviewGoal } from './DashboardCharts';
import { DashboardView } from './DashboardView';

function makeEmptySnapshot(): DashboardSnapshot {
  return {
    generatedEpochMs: 1_765_324_800_000,
    tzOffsetMinutes: 420,
    queue: {
      qbankDueCount: 0,
      flashcardDueCount: 0,
      totalDueCount: 0,
      qbankTotalCount: 0,
      flashcardTotalCount: 0,
      suspendedCount: 0,
    },
    resumableSessions: [],
    recentBook: null,
    tutorAccuracy: {
      correct: 0,
      total: 0,
      percent: null,
      recent30dCorrect: 0,
      recent30dTotal: 0,
      recent30dPercent: null,
      prev30dCorrect: 0,
      prev30dTotal: 0,
      prev30dPercent: null,
      deltaPercent: null,
    },
    examScore: {
      correct: 0,
      total: 0,
      percent: null,
      recent30dCorrect: 0,
      recent30dTotal: 0,
      recent30dPercent: null,
      prev30dCorrect: 0,
      prev30dTotal: 0,
      prev30dPercent: null,
      deltaPercent: null,
    },
    fsrsRetention30d: {
      passed: 0,
      total: 0,
      percent: null,
      prev30dPassed: 0,
      prev30dTotal: 0,
      prev30dPercent: null,
      deltaPercent: null,
    },
    mastery: {
      mastered: 0,
      learning: 0,
      needsReview: 0,
      unseen: 0,
      totalActive: 0,
    },
    modules: [],
    lessons: [],
    tutorPace: null,
    trend30d: [],
    heatmap26w: [],
    currentStreakDays: 0,
    longestStreakDays: 0,
    forecast7d: [
      {
        dayOffset: 0,
        dateYmd: '2026-12-10',
        labelShort: 'Hôm nay',
        qbankDue: 0,
        flashcardDue: 0,
        totalDue: 0,
        isToday: true,
      },
    ],
    forecastOverdueCount: 0,
  };
}

function makePopulatedSnapshot(): DashboardSnapshot {
  return {
    generatedEpochMs: 1_765_324_800_000,
    tzOffsetMinutes: 420,
    queue: {
      qbankDueCount: 12,
      flashcardDueCount: 5,
      totalDueCount: 17,
      qbankTotalCount: 50,
      flashcardTotalCount: 20,
      suspendedCount: 2,
    },
    resumableSessions: [
      {
        id: 'sess-1',
        mode: 'tutor',
        status: 'paused',
        title: 'Ôn đường thở khó',
        answeredCount: 4,
        totalItems: 10,
        currentItemOrdinal: 5,
        remainingMs: null,
        updatedAtUtc: '2026-12-10T07:00:00Z',
      },
      {
        id: 'sess-2',
        mode: 'exam',
        status: 'inProgress',
        title: 'Thi thử Hồi sức',
        answeredCount: 2,
        totalItems: 15,
        currentItemOrdinal: 3,
        remainingMs: 720_000,
        updatedAtUtc: '2026-12-10T08:00:00Z',
      },
    ],
    recentBook: {
      bookId: 'book-1',
      title: 'Morgan & Mikhail Lâm sàng',
      authors: 'Butterworth',
      pageIndex: 4,
      pageCount: 120,
      lastOpenedMs: 1_765_320_000_000,
    },
    tutorAccuracy: {
      correct: 8,
      total: 10,
      percent: 80.0,
      recent30dCorrect: 8,
      recent30dTotal: 10,
      recent30dPercent: 80.0,
      prev30dCorrect: 6,
      prev30dTotal: 10,
      prev30dPercent: 60.0,
      deltaPercent: 20.0,
    },
    examScore: {
      correct: 5,
      total: 10,
      percent: 50.0,
      recent30dCorrect: 5,
      recent30dTotal: 10,
      recent30dPercent: 50.0,
      prev30dCorrect: 0,
      prev30dTotal: 0,
      prev30dPercent: null,
      deltaPercent: null,
    },
    fsrsRetention30d: {
      passed: 18,
      total: 20,
      percent: 90.0,
      prev30dPassed: 8,
      prev30dTotal: 10,
      prev30dPercent: 80.0,
      deltaPercent: 10.0,
    },
    mastery: {
      mastered: 15,
      learning: 10,
      needsReview: 5,
      unseen: 20,
      totalActive: 50,
    },
    modules: [
      {
        externalId: 'mod-airway',
        code: 1,
        name: 'Kiểm soát đường thở',
        orderIndex: 1,
        totalQuestions: 25,
        mastered: 10,
        learning: 5,
        needsReview: 2,
        unseen: 8,
        dueSrsCount: 4,
        attemptsCorrect: 6,
        attemptsTotal: 8,
        accuracyPercent: 75.0,
      },
      {
        externalId: 'mod-pharma',
        code: 2,
        name: 'Dược lý thuốc mê tĩnh mạch',
        orderIndex: 2,
        totalQuestions: 25,
        mastered: 5,
        learning: 5,
        needsReview: 3,
        unseen: 12,
        dueSrsCount: 0,
        attemptsCorrect: 0,
        attemptsTotal: 0,
        accuracyPercent: null,
      },
    ],
    lessons: [],
    tutorPace: null,
    trend30d: [
      {
        dateYmd: '2026-12-08',
        labelDm: '08/12',
        attemptsTotal: 4,
        attemptsCorrect: 3,
        accuracyPercent: 75.0,
        srsReviews: 4,
        srsPassed: 4,
        srsRetentionPercent: 100.0,
        activityTotal: 8,
      },
      {
        dateYmd: '2026-12-09',
        labelDm: '09/12',
        attemptsTotal: 0,
        attemptsCorrect: 0,
        accuracyPercent: null,
        srsReviews: 0,
        srsPassed: 0,
        srsRetentionPercent: null,
        activityTotal: 0,
      },
      {
        dateYmd: '2026-12-10',
        labelDm: '10/12',
        attemptsTotal: 6,
        attemptsCorrect: 5,
        accuracyPercent: 83.33,
        srsReviews: 5,
        srsPassed: 4,
        srsRetentionPercent: 80.0,
        activityTotal: 11,
      },
    ],
    heatmap26w: [
      {
        dateYmd: '2026-12-10',
        weekdayMon0: 3,
        weekIndex: 25,
        attemptsCount: 6,
        srsReviewsCount: 5,
        totalActivity: 11,
        intensityLevel: 3,
      },
    ],
    currentStreakDays: 3,
    longestStreakDays: 7,
    forecast7d: [
      {
        dayOffset: 0,
        dateYmd: '2026-12-10',
        labelShort: 'Hôm nay',
        qbankDue: 12,
        flashcardDue: 5,
        totalDue: 17,
        isToday: true,
      },
      {
        dayOffset: 1,
        dateYmd: '2026-12-11',
        labelShort: 'T6',
        qbankDue: 4,
        flashcardDue: 2,
        totalDue: 6,
        isToday: false,
      },
    ],
    forecastOverdueCount: 3,
  };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function flushUi() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

async function renderDashboard(snapshot: DashboardSnapshot) {
  vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snapshot);
  const actions = {
    onStartMcqDue: vi.fn(),
    onStartFlashcardsDue: vi.fn(),
    onOpenWorkbenchDefault: vi.fn(),
    onResumeSession: vi.fn(),
    onOpenModule: vi.fn(),
    onOpenBook: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenLibrary: vi.fn(),
  };
  await act(async () => { root!.render(<DashboardView {...actions} />); });
  return actions;
}

function trendWindow(firstDay: number) {
  return Array.from({ length: 30 }, (_, i) => {
    const dateYmd = new Date(Date.UTC(2026, 10, firstDay + i)).toISOString().slice(0, 10);
    const day = Number(dateYmd.slice(8));
    return {
      dateYmd,
      labelDm: dateYmd.slice(8) + '/' + dateYmd.slice(5, 7),
      attemptsTotal: 100,
      attemptsCorrect: day,
      accuracyPercent: day,
      srsReviews: 100,
      srsPassed: 100 - day,
      srsRetentionPercent: 100 - day,
      activityTotal: 200,
    };
  });
}

function trendSelect() {
  return container!.querySelector<HTMLSelectElement>('select[aria-label="Xem chỉ số theo ngày"]')!;
}

async function pickTrendDay(label: string) {
  const select = trendSelect();
  const option = Array.from(select.options).find((item) => item.text === label)!;
  await act(async () => {
    select.value = option.value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

describe('DashboardView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(ashApi.studyGetSessionState).mockRejectedValue(new Error('Chưa có chuyên đề'));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
  });

  it.each(['2026-12-14', '2026-12-13'])(
    'keeps the last 84 or 182 local dates through %s',
    async (today) => {
      const end = Date.parse(today);
      const days = Array.from({ length: 182 }, (_, i) => {
        const date = new Date(end - (181 - i) * 86400000);
        const weekdayMon0 = (date.getUTCDay() + 6) % 7;
        return {
          dateYmd: date.toISOString().slice(0, 10),
          weekdayMon0,
          weekIndex: Math.floor((i + (today.endsWith('14') ? 1 : 0)) / 7),
          attemptsCount: i,
          srsReviewsCount: 0,
          totalActivity: i,
          intensityLevel: i === 0 ? 0 : 4,
        };
      });
      await act(async () => {
        root!.render(<ActivityHeatmapChart cells={days} currentStreakDays={3} longestStreakDays={7} />);
      });
      const check = (count: number) => {
        const rects = Array.from(container!.querySelectorAll('rect'));
        expect(rects).toHaveLength(count);
        expect(rects.map((r) => r.textContent?.split(' · ')[0])).toEqual(
          days.slice(-count).map((d) => d.dateYmd),
        );
        expect(new Set(rects.map((r) => r.getAttribute('x') + ',' + r.getAttribute('y'))).size).toBe(
          count,
        );
      };
      check(84);
      const tabs = container!.querySelectorAll('button');
      await act(async () => {
        tabs[1].click();
      });
      check(182);
      expect(container!.querySelector('rect')?.getAttribute('fill')).toBe('var(--bg-raised)');
      await act(async () => {
        tabs[0].click();
      });
      check(84);
    },
  );

  it('shows seven forecast buckets with QBank and flashcards, counting overdue only once', async () => {
    const buckets = Array.from({ length: 7 }, (_, i) => ({
      dayOffset: i,
      dateYmd: `2026-12-${10 + i}`,
      isToday: i === 0,
      labelShort: i ? `T${i + 1}` : 'Hôm nay',
      qbankDue: i ? 1 : 8,
      flashcardDue: i ? 0 : 4,
      totalDue: i ? 1 : 12,
    }));
    await act(async () => {
      root!.render(<FsrsForecastChart buckets={buckets} overdueCount={5} />);
    });
    const cols = container!.querySelectorAll('.forecast-col');
    expect(cols).toHaveLength(7);
    expect(cols[0].getAttribute('aria-label')).toContain('8 câu QBank · 4 thẻ');
    expect(cols[0].querySelector('strong')?.textContent).toBe('12');
    expect(container!.textContent).toContain('18 mục');
    expect(container!.textContent).toContain('Hôm nay gồm 5 mục quá hạn');
  });

  it('phân biệt một ngày đạt 0% với thiếu dữ liệu và không nối qua ngày trống', async () => {
    const points = makePopulatedSnapshot().trend30d.map((pt, i) => ({
      ...pt, attemptsCorrect: 0, accuracyPercent: i === 0 ? 0 : null, srsRetentionPercent: null,
    }));
    await act(async () => { root!.render(<AccuracyTrendChart points={points} />); });
    expect(container!.querySelector('.trend-single')?.textContent).toContain('1 ngày · 08/12 · 0,0%');
    expect(container!.querySelector('svg')).toBeNull();
    await act(async () => { container!.querySelectorAll('button')[1].click(); });
    expect(container!.textContent).toContain('Chưa có dữ liệu ôn FSRS');
    expect(container!.textContent).not.toContain('0,0%');
    await act(async () => { container!.querySelectorAll('button')[0].click(); });
    await act(async () => { root!.render(<AccuracyTrendChart points={makePopulatedSnapshot().trend30d} />); });
    expect(container!.querySelectorAll('select option')).toHaveLength(2);
    expect(container!.querySelector('svg path')).toBeNull();
  });

  it('xem tạm không làm mất ngày đã chọn bằng danh sách hoặc nhấp trên biểu đồ', async () => {
    await act(async () => { root!.render(<AccuracyTrendChart points={trendWindow(1)} />); });
    const points = container!.querySelectorAll('svg circle[fill="transparent"]');
    const status = () => container!.querySelector('[aria-live="polite"]')?.textContent;
    const leave = () => act(async () => {
      container!.querySelector('svg')!.dispatchEvent(
        new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }),
      );
    });
    const point = (index: number, type: 'mouseover' | 'click') => act(async () => {
      points[index].dispatchEvent(new MouseEvent(type, { bubbles: true }));
    });

    await pickTrendDay('11/11');
    expect(status()).toContain('11/11 · 11,0%');
    await point(12, 'mouseover');
    expect(status()).toContain('13/11 · 13,0%');
    expect(trendSelect().selectedOptions[0].text).toBe('11/11');
    await leave();
    expect(status()).toContain('11/11 · 11,0%');

    await point(14, 'click');
    await point(17, 'mouseover');
    await leave();
    expect(status()).toContain('15/11 · 15,0%');
    expect(trendSelect().selectedOptions[0].text).toBe('15/11');
    await point(18, 'mouseover');
    await pickTrendDay('10/11');
    expect(status()).toContain('10/11 · 10,0%');
  });

  it('làm mới cửa sổ 30 ngày giữ ngày đã chọn, hết khoảng thì lấy ngày có dữ liệu cuối', async () => {
    const snap = makePopulatedSnapshot();
    const later = trendWindow(12).map((pt, i) =>
      i === 29 ? { ...pt, attemptsTotal: 0, attemptsCorrect: 0, accuracyPercent: null } : pt,
    );
    const load = vi.mocked(ashApi.dashboardGetSnapshot);
    try {
      load
        .mockResolvedValueOnce({ ...snap, trend30d: trendWindow(1) })
        .mockResolvedValueOnce({ ...snap, trend30d: trendWindow(2) })
        .mockResolvedValueOnce({ ...snap, trend30d: later });
      await act(async () => {
        root!.render(
          <DashboardView
            onStartMcqDue={vi.fn()}
            onStartFlashcardsDue={vi.fn()}
            onOpenWorkbenchDefault={vi.fn()}
            onResumeSession={vi.fn()}
            onOpenModule={vi.fn()}
            onOpenBook={vi.fn()}
            onOpenSettings={vi.fn()}
          />,
        );
      });
      const refresh = () => act(async () => {
        container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới tổng quan"]')!.click();
      });
      expect(trendSelect().selectedOptions[0].text).toBe('30/11');
      await pickTrendDay('11/11');
      await refresh();
      expect(trendSelect().selectedOptions[0].text).toBe('11/11');
      expect(container!.textContent).toContain('11/11 · 11,0%');
      await refresh();
      expect(trendSelect().selectedOptions[0].text).toBe('10/12');
      expect(container!.textContent).toContain('10/12 · 10,0%');
    } finally {
      // Không để phản hồi chưa dùng rơi sang ca sau nếu một kiểm tra dừng sớm.
      load.mockReset();
    }
  });

  it('đổi chỉ số bỏ ngày chọn và ngày xem tạm, giữ giá trị 0% khi có dữ liệu', async () => {
    const points = trendWindow(1);
    points[29].srsPassed = 0;
    points[29].srsRetentionPercent = 0;
    await act(async () => { root!.render(<AccuracyTrendChart points={points} />); });
    await pickTrendDay('11/11');
    await act(async () => {
      container!.querySelector('svg circle')!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    await act(async () => { container!.querySelectorAll('button')[1].click(); });
    expect(trendSelect().selectedOptions[0].text).toBe('30/11');
    expect(container!.textContent).toContain('30/11 · 0,0%');
    await act(async () => { container!.querySelectorAll('button')[0].click(); });
    expect(container!.textContent).toContain('30/11 · 30,0%');
  });

  it('ghi rõ cột dự báo bằng 0 và trạng thái không có dự báo', async () => {
    const {forecast7d} = makeEmptySnapshot();
    await act(async () => { root!.render(<FsrsForecastChart buckets={forecast7d} overdueCount={0} />); });
    expect(container!.querySelector('.forecast-col')?.getAttribute('aria-label')).toContain('0 mục');
    expect(container!.querySelector('.forecast-bar[data-empty]')).toBeTruthy();
    await act(async () => { root!.render(<FsrsForecastChart buckets={[]} overdueCount={0} />); });
    expect(container!.textContent).toContain('Chưa có dữ liệu dự báo');
    expect(container!.querySelector('.forecast-col')).toBeNull();
  });

  it('validates and persists a local target, warns only above it and preserves it on storage failure', async () => {
    for (const raw of [null, '', '0', '-1', '1.2', '1e3', '9007199254740992']) {
      expect(parseReviewGoal(raw)).toBeNull();
    }
    expect(parseReviewGoal(' 20 ')).toBe(20);
    const key = 'ash.dashboard.dailyReviewGoal.v1';
    const render = (id: number) => act(async () => {
      root!.render(<FsrsForecastChart key={id} overdueCount={5} buckets={[19,20,23].map((n, i) => ({
        dayOffset:i, dateYmd:String(i), isToday:i===0, labelShort:'T'+i, qbankDue:n-8, flashcardDue:8, totalDue:n,
      }))} />);
    });
    const click = (text: string) => act(async () => {
      Array.from(container!.querySelectorAll('button')).find((b) => b.textContent === text)!.click();
    });
    localStorage.setItem(key, 'bad');
    await render(1);
    expect(container!.textContent).not.toContain('Vượt');
    await click('Đặt mục tiêu');
    await act(async () => {
      const input = container!.querySelector('input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '20');
      input.dispatchEvent(new Event('input', {bubbles:true}));
    });
    await click('Lưu');
    expect(localStorage.getItem(key)).toBe('20');
    await render(2);
    expect(container!.querySelector('[role=status]')!.textContent).toBe('T2 · Vượt 3 mục');
    await click('Sửa mục tiêu');
    const fail = vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => {throw Error();});
    await click('Bỏ mục tiêu');
    fail.mockRestore();
    expect(container!.querySelector('[role=alert]')).toBeTruthy();
    await click('Hủy');
    expect(container!.textContent).toContain('Vượt 3 mục');
    await click('Sửa mục tiêu');
    await click('Bỏ mục tiêu');
    expect(localStorage.getItem(key)).toBeNull();
    expect(container!.textContent).not.toContain('Vượt');
  });

  it('waits for Tauri state on cold start and cancels retries on unmount', async () => {
    vi.useFakeTimers();
    try {
      const pending = 'state not managed for field `state` on command `dashboard_get_snapshot`';
      const load = vi.mocked(ashApi.dashboardGetSnapshot)
        .mockRejectedValueOnce(pending)
        .mockResolvedValueOnce(makeEmptySnapshot())
        .mockRejectedValueOnce(pending);
      const view = (
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      );
      await act(async () => { root!.render(view); });
      expect(container!.querySelector('[role="alert"]')).toBeNull();
      expect(container!.querySelector('.dash-loading[role="status"]')?.textContent).toContain('Đang tải');
      await act(async () => { await vi.advanceTimersByTimeAsync(250); });
      expect(container!.querySelector('.dash-loading')).toBeNull();
      expect(container!.textContent).toContain('Thêm bộ câu hỏi');
      await act(async () => { container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới tổng quan"]')!.click(); });
      await act(async () => { root!.render(null); });
      await vi.runAllTimersAsync();
      expect(load).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the due total distinct from the quick review limit and retries a failed snapshot', async () => {
    const snap = makePopulatedSnapshot();
    snap.queue.qbankDueCount = 37;
    snap.queue.totalDueCount = 42;
    vi.mocked(ashApi.dashboardGetSnapshot)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(snap);
    const start = vi.fn();
    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={start}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );
    });
    expect(container!.querySelector('[role="alert"]')?.textContent).toContain('offline');
    expect(container!.querySelector('.hero-card')).toBeNull();
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới tổng quan"]')!.click();
    });
    expect(container!.textContent).toContain('42 mục cần ôn');
    expect(container!.textContent).toContain('37 đến hạn');
    const button = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-mcq-due"]')!;
    expect(button.textContent).toContain('Ôn tối đa 20 câu MCQ');
    await act(async () => {
      button.click();
    });
    expect(start).toHaveBeenCalledOnce();
  });

  it('giữ hàng đợi trước phiên mới nhất, sách và OSCE khi đổi khổ, không mất focus hay ngày đã chọn', async () => {
    const snap = makePopulatedSnapshot();
    snap.trend30d = trendWindow(1);
    snap.resumableSessions.push({ ...snap.resumableSessions[0], id: 'sess-3' });
    const resize = (width: number) => act(async () => {
      vi.stubGlobal('innerWidth', width);
      window.dispatchEvent(new Event('resize'));
    });
    const controls = () => Array.from(container!.querySelectorAll<HTMLButtonElement>(
      '.hero-card button, .resumable-card button, [data-testid="dash-cta-osce"]',
    ));
    try {
      await resize(320);
      const { onResumeSession } = await renderDashboard(snap);
      await pickTrendDay('11/11');
      const [mcq, flashcards, first, read, osce] = controls();
      expect(controls()).toHaveLength(5);
      expect(mcq.dataset.testid).toBe('dash-cta-mcq-due');
      expect(flashcards.dataset.testid).toBe('dash-cta-flashcards-due');
      expect(first.getAttribute('aria-label')).toContain('Tiếp tục: Thi thử Hồi sức · 2/15 câu');
      expect(container!.querySelector('.resumable-card')?.textContent).toContain('Còn 12 phút');
      expect(read.textContent).toContain('Đọc tiếp');
      expect(osce.dataset.testid).toBe('dash-cta-osce');
      expect(ashApi.studyGetSessionState).not.toHaveBeenCalled();
      first.focus();
      for (const width of [360, 412, 640, 752, 1200, 1280]) {
        await resize(width);
        expect(controls()).toEqual([mcq, flashcards, first, read, osce]);
        expect([...container!.querySelectorAll('.primary-btn')]).toEqual([mcq]);
        expect(document.activeElement).toBe(first);
        expect(trendSelect().selectedOptions[0].text).toBe('11/11');
      }
      await act(async () => { first.click(); });
      expect(onResumeSession).toHaveBeenCalledExactlyOnceWith('sess-2');
      expect(ashApi.dashboardGetSnapshot).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('gộp theo ID, giữ từng phiên Gia sư 1/50 trùng tên và giờ, chỉ đọc chuyên đề khi hiện', async () => {
    const snap = makePopulatedSnapshot();
    const tutor = {
      ...snap.resumableSessions[0], title: 'Gia sư · 50 câu', answeredCount: 1,
      totalItems: 50, currentItemOrdinal: 2,
    };
    snap.resumableSessions = [
      { ...tutor, id: 'a', answeredCount: 0, updatedAtUtc: '2026-12-10T06:00:00Z' },
      { ...tutor, id: 'b' },
      { ...tutor, id: 'a', updatedAtUtc: '2026-12-10T08:00:00Z' },
      { ...tutor, id: 'c' },
    ];
    const getSession = vi.mocked(ashApi.studyGetSessionState).mockImplementation(async id => ({
      session: { id },
      activeItem: { itemOrdinal: 2, moduleName: 'Kiểm soát đường thở' },
    } as StudySessionStateDto));
    const { onResumeSession } = await renderDashboard(snap);
    const section = container!.querySelector('.dash-sessions')!;
    expect(section.querySelector('h2')!.textContent).toContain('Tiếp tục học');
    expect(section.querySelectorAll('.resumable-card')).toHaveLength(1);
    expect(section.textContent).toContain('Chuyên đề câu 2 · Kiểm soát đường thở');
    expect(section.textContent).toContain('1/50 câu');
    expect(section.textContent).not.toContain('0/50 câu');
    expect(section.textContent!.match(/Gia sư/g)).toHaveLength(1);
    expect(section.textContent).toContain(new Date('2026-12-10T08:00:00Z')
      .toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }));
    expect(section.querySelector('progress')?.value).toBe(1);
    expect(section.querySelector('progress')?.max).toBe(50);
    expect(getSession).toHaveBeenCalledExactlyOnceWith('a');
    const more = section.querySelector<HTMLButtonElement>('[aria-expanded]')!;
    expect(more.textContent).toContain('Và 2 phiên khác');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { more.click(); });
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const rows = [...section.querySelectorAll('.resumable-card')];
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map(row => row.textContent)).size).toBe(3);
    expect(getSession.mock.calls).toEqual([['a'], ['b'], ['c']]);
    for (const row of rows) await act(async () => { row.querySelector('button')!.click(); });
    expect(onResumeSession.mock.calls).toEqual([['a'], ['b'], ['c']]);
    await act(async () => { more.click(); });
    expect(section.querySelectorAll('.resumable-card')).toHaveLength(1);
  });

  it('vẫn mở đúng phiên và thư viện nếu thiếu giờ, chuyên đề hoặc sách', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [{ ...snap.resumableSessions[0], updatedAtUtc: '' }];
    snap.recentBook = null;
    vi.mocked(ashApi.studyGetSessionState).mockRejectedValueOnce(new Error('Không có dữ liệu'));
    const { onOpenLibrary, onResumeSession } = await renderDashboard(snap);
    const section = container!.querySelector('.dash-sessions')!;
    expect(section.querySelector('[aria-expanded]')).toBeNull();
    expect(section.textContent).toContain('Chưa rõ thời điểm cập nhật');
    expect(section.textContent).not.toMatch(/Invalid Date|Chuyên đề câu/);
    const library = container!.querySelector<HTMLButtonElement>('.hero-card[data-empty] button')!;
    expect(library.textContent).toContain('Mở thư viện');
    await act(async () => { library.click(); section.querySelector('button')!.click(); });
    expect(onOpenLibrary).toHaveBeenCalledOnce();
    expect(onResumeSession).toHaveBeenCalledExactlyOnceWith('sess-1');
  });

  it('không đọc chi tiết phiên khi Thi thử đang chạy với trạng thái in_progress từ snapshot', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions[1].status = 'in_progress';
    await renderDashboard(snap);
    await act(async () => { container!.querySelector<HTMLButtonElement>('.dash-more-sessions')!.click(); });
    expect(ashApi.studyGetSessionState).not.toHaveBeenCalled();
    expect(container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!.disabled).toBe(true);
    expect(container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-5"]')!.disabled).toBe(true);
  });

  it('ưu tiên thẻ đến hạn dù có QBank, phiên dở và trạm OSCE, mở đúng hàng đợi', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [snap.resumableSessions[0]];
    snap.queue = { ...snap.queue, qbankDueCount: 0, flashcardDueCount: 3, flashcardTotalCount: 7, totalDueCount: 3 };
    snap.osce = {
      dueCount: 1, scheduledCount: 1, inProgressCount: 0,
      nextTarget: { id: 's1', scope: 'QA', title: 'Trạm 1', status: 'due' },
    };
    const { onStartFlashcardsDue, onOpenWorkbenchDefault } = await renderDashboard(snap);
    const primary = container!.querySelector<HTMLButtonElement>('.primary-btn')!;
    expect(container!.querySelectorAll('.primary-btn')).toHaveLength(1);
    expect(primary).toBe(container!.querySelector('.dash-actions button'));
    expect(primary.textContent).toBe('Ôn 3 thẻ');
    expect(container!.querySelector('.dash-queue-counts')!.textContent).toContain('Thẻ: 3 đến hạn / 7');
    expect(container!.querySelector('.dash-queue-counts')!.textContent).toContain('MCQ: 0 đến hạn / 50 câu');
    expect(container!.querySelector('.dash-headline')!.textContent).toBe('3 mục cần ôn');
    await act(async () => { primary.click(); });
    expect(onStartFlashcardsDue).toHaveBeenCalledOnce();
    expect(onOpenWorkbenchDefault).not.toHaveBeenCalled();
  });

  it('phân biệt độ chính xác theo lượt làm với số câu thành thạo trong cùng chuyên đề', async () => {
    const snap = makePopulatedSnapshot();
    snap.modules[0] = {
      ...snap.modules[0], attemptsCorrect: 2, attemptsTotal: 18, accuracyPercent: 100 * 2 / 18,
    };
    await renderDashboard(snap);
    const rows = container!.querySelectorAll('.module-matrix tbody tr');
    expect(rows[0].querySelector('td')?.textContent).toBe('2/18 lượt đúng (11,1%)');
    expect(rows[0].querySelector('td:last-child')?.textContent).toContain('10/25 câu');
    expect(rows[1].querySelector('td')?.textContent).toBe('Chưa làm');
  });

  it('tô đúng tỷ lệ thành thạo của từng chuyên đề và giữ phân bố bốn mức ở Dự báo', async () => {
    const snap = makePopulatedSnapshot();
    snap.modules = [[0, 9], [2, 9], [10, 25], [8, 8], [0, 0]].map(([mastered, totalQuestions], i) => ({
      ...snap.modules[1], externalId: String(i), mastered, totalQuestions, unseen: totalQuestions - mastered,
    }));
    await renderDashboard(snap);
    const panel = container!.querySelector('#dash-panel-modules')!;
    expect(panel.hasAttribute('hidden')).toBe(false);
    expect(panel.textContent).toContain('đúng cả 2 lượt gần nhất trên phiên bản hiện tại của câu hỏi');
    expect(panel.textContent).toContain('tổng số câu đang hoạt động trong chuyên đề');
    const rows = panel.querySelectorAll('tbody tr');
    snap.modules.forEach(({ mastered, totalQuestions }, index) => {
      const cell = rows[index].querySelector('td:last-child')!;
      expect(rows[index].textContent).toContain('Chưa làm');
      expect(rows[index].textContent).not.toContain('(0/0)');
      if (totalQuestions === 0) {
        expect(cell.textContent).toContain('Chưa có câu hỏi');
        expect(cell.querySelector('.mastery-bar')).toBeNull();
        return;
      }
      expect(cell.textContent).toContain(`${mastered}/${totalQuestions} câu`);
      const fills = cell.querySelectorAll<HTMLElement>('.mastery-bar > span');
      expect(fills).toHaveLength(1);
      expect(fills[0].style.width).toMatch(/%$/);
      expect(parseFloat(fills[0].style.width)).toBeCloseTo((mastered / totalQuestions) * 100, 3);
      if (!mastered) expect(fills[0].style.width).toBe('0%');
    });
    expect(container!.querySelectorAll('#dash-panel-forecast .mastery-bar > span')).toHaveLength(4);
  });

  it('renders em-dash without fabricated percentages on empty database', async () => {
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(makeEmptySnapshot());

    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );
    });
    await flushUi();

    expect(container!.querySelector('.dash-sessions')).toBeNull();
    expect(container!.querySelector('.dash-today-title')?.textContent).toBe('Hôm nay');
    expect(container!.querySelector('.primary-btn')?.textContent).toBe('Thêm bộ câu hỏi');
    expect(container!.querySelector('.dash-queue-counts')).toBeNull();
    expect(container!.textContent).not.toMatch(/đã hoàn thành|đã ôn xong|0 mục cần ôn/i);
    expect(container!.querySelector('[data-testid="kpi-tutor-percent"]')?.textContent).toBe('—');
    expect(container!.querySelector('[data-testid="kpi-exam-percent"]')?.textContent).toBe('—');
    expect(container!.querySelector('[data-testid="kpi-fsrs-retention"]')?.textContent).toBe('—');
    expect(container!.textContent).toContain('0 / 0 câu');
    expect(container!.textContent).toContain('Chưa có dữ liệu trả lời trong 30 ngày qua');
    expect(container!.textContent).toContain('Thêm bộ câu hỏi');
    expect(container!.textContent).toContain('Mở thẻ ghi nhớ');
  });

  it('renders populated metrics, pure SVG charts, and dispatches click callbacks', async () => {
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValue(makePopulatedSnapshot());

    const onStartMcqDue = vi.fn();
    const onStartFlashcardsDue = vi.fn();
    const onResumeSession = vi.fn();
    const onOpenModule = vi.fn();
    const onOpenBook = vi.fn();

    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={onStartMcqDue}
          onStartFlashcardsDue={onStartFlashcardsDue}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={onResumeSession}
          onOpenModule={onOpenModule}
          onOpenBook={onOpenBook}
          onOpenSettings={vi.fn()}
        />,
      );
    });
    await flushUi();

    expect(container!.querySelector('[data-testid="kpi-tutor-percent"]')?.textContent).toBe('80,0%');
    expect(container!.querySelector('[data-testid="kpi-exam-percent"]')?.textContent).toBe('50,0%');
    expect(container!.querySelector('[data-testid="kpi-fsrs-retention"]')?.textContent).toBe('90,0%');
    expect(container!.textContent).toContain('8 / 10 câu đã nộp');
    expect(container!.textContent).toContain('5 / 10 câu');
    expect(container!.textContent).toContain('1. Kiểm soát đường thở');
    expect(container!.textContent).toContain('2. Dược lý thuốc mê tĩnh mạch');
    expect(container!.textContent).toContain('Morgan & Mikhail Lâm sàng');
    expect(container!.querySelectorAll('svg').length).toBeGreaterThanOrEqual(4);

    expect(container!.querySelector('.dash-cover img')?.getAttribute('src')).toBe(
      'https://ashpdf.localhost/cover/book-1',
    );
    expect(container!.querySelectorAll('.hero-card')).toHaveLength(2);
    expect(container!.querySelector('.hero-card.ash-paper-surface')).toBeNull();

    await act(async () => {
      (container!.querySelector('[data-testid="dash-cta-mcq-due"]') as HTMLButtonElement).click();
      (container!.querySelector('[data-testid="dash-cta-flashcards-due"]') as HTMLButtonElement).click();
      (container!.querySelector('[data-testid="dash-module-mod-airway"]') as HTMLButtonElement).click();
    });

    expect(onStartMcqDue).toHaveBeenCalledTimes(1);
    expect(onStartFlashcardsDue).toHaveBeenCalledTimes(1);
    expect(onOpenModule).toHaveBeenCalledWith('mod-airway');

    const buttons = Array.from(container!.querySelectorAll('button'));
    const resumeBtn = buttons.find((b) => b.textContent?.trim() === 'Tiếp tục');
    const readBookBtn = buttons.find((b) => b.textContent?.trim() === 'Đọc tiếp');
    expect(resumeBtn).toBeDefined();
    expect(readBookBtn).toBeDefined();

    await act(async () => {
      resumeBtn!.click();
      readBookBtn!.click();
    });

    expect(onResumeSession).toHaveBeenCalledWith('sess-2');
    expect(onOpenBook).toHaveBeenCalledWith('book-1', 4);
  });

  it('normalizes_near_zero_delta_and_supports_touch_click_on_heatmap_cells', async () => {
    expect(formatDeltaVi(-0.01)).toBe('0,0%');
    expect(formatDeltaVi(-0.04)).toBe('0,0%');

    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValue(makePopulatedSnapshot());
    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );
    });
    await flushUi();

    const heatmapRect = container!.querySelector(
      'svg[aria-label^="Bản đồ nhiệt"] rect',
    ) as SVGElement | null;
    expect(heatmapRect).not.toBeNull();
    await act(async () => {
      heatmapRect!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container!.textContent).toContain('2026-12-10: 6 câu QBank · 5 lượt FSRS');
  });

  it('formats large QBank totals, recent book tooltips, single-day trend hint, and full-width modules', async () => {
    const snap = makePopulatedSnapshot();
    snap.queue.qbankDueCount = 0;
    snap.queue.flashcardDueCount = 0;
    snap.queue.totalDueCount = 0;
    snap.queue.qbankTotalCount = 1;
    snap.mastery = {
      mastered: 0,
      learning: 2,
      needsReview: 0,
      unseen: 6739,
      totalActive: 6741,
    };
    snap.recentBook = {
      bookId: 'book-miller',
      title: 'Miller Anesthesia 10th Edition Very Long Medical Book Title For Tooltip',
      authors: 'Michael A. Gropper, Neal H. Cohen',
      pageIndex: 233,
      pageCount: 3393,
      lastOpenedMs: 1_765_320_000_000,
    };
    snap.trend30d = [
      {
        dateYmd: '2026-12-10',
        labelDm: '10/12',
        attemptsTotal: 2,
        attemptsCorrect: 2,
        accuracyPercent: 100.0,
        srsReviews: 2,
        srsPassed: 2,
        srsRetentionPercent: 100.0,
        activityTotal: 4,
      },
    ];

    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);
    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );
    });
    await flushUi();

    expect(container!.textContent).toContain('MCQ: 0 đến hạn / 6.741 câu');
    expect(container!.querySelector('.dash-headline')?.textContent).toBe('Chưa có mục đến hạn');
    expect(container!.textContent).toContain('Luyện thêm câu hỏi');
    expect(container!.textContent).toContain('Mở thẻ ghi nhớ');
    expect(container!.textContent).toContain('6.741 câu hoạt động');
    expect(container!.textContent).toContain('Trang 234/3.393');
    expect(container!.textContent).toContain('Cần thêm ngày học để vẽ đường xu hướng');
    expect(container!.querySelector('.dash-bottom-grid')).toBeNull();
    expect(container!.querySelector('.module-matrix')).not.toBeNull();
    expect(Array.from(container!.querySelectorAll('.module-matrix-head th[scope="col"]'), (cell) => cell.textContent))
      .toEqual(['Chuyên đề', 'Đúng / lượt làm', 'Đến hạn', 'Thành thạo']);
    expect(container!.querySelectorAll('.module-matrix th[scope="row"] button')).toHaveLength(snap.modules.length);
    const bookTitleEl = container!.querySelector(
      'span[title="Miller Anesthesia 10th Edition Very Long Medical Book Title For Tooltip"]',
    );
    expect(bookTitleEl).not.toBeNull();
  });

  it('hiển thị nút Phiên nhanh 5/10 câu với vùng chạm >= 48px, gọi onQuickStudy và khóa khi Strict Exam hoặc kho < 5 / rỗng', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    const onQuickStudy = vi.fn();
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);

    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
          onQuickStudy={onQuickStudy}
          isStrictExam={false}
        />,
      );
    });
    await flushUi();

    const btn5 = container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-5"]')!;
    const btn10 = container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-10"]')!;
    expect(btn5.className).toContain('min-h-[48px]');
    expect(btn10.className).toContain('min-h-[48px]');
    expect(btn5.disabled).toBe(false);
    expect(btn10.disabled).toBe(false);

    await act(async () => {
      btn5.click();
      btn10.click();
    });
    expect(onQuickStudy).toHaveBeenNthCalledWith(1, 5);
    expect(onQuickStudy).toHaveBeenNthCalledWith(2, 10);

    // Strict Exam lock
    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
          onQuickStudy={onQuickStudy}
          isStrictExam={true}
        />,
      );
    });
    expect(container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-5"]')!.disabled).toBe(true);
    expect(container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-10"]')!.disabled).toBe(true);
    expect(container!.textContent).toContain('khóa Phiên nhanh');

    // Truth-telling message when < 5 questions
    const smallSnap = makeEmptySnapshot();
    smallSnap.mastery.totalActive = 3;
    smallSnap.queue.qbankTotalCount = 3;
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(smallSnap);
    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
          onQuickStudy={onQuickStudy}
          isStrictExam={false}
        />,
      );
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới tổng quan"]')!.click();
    });
    expect(container!.textContent).toContain('Hiện có 3 câu khả dụng');
    expect(container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-5"]')!.disabled).toBe(false);
  });

  it('tách riêng thẻ OSCE & Trạm thực hành, giữ Truth-telling UI khi trống và gọi onOpenOsce khi có trạm đến hạn hoặc đang dở', async () => {
    const emptySnap = makeEmptySnapshot();
    const onOpenOsce = vi.fn();
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(emptySnap);

    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenOsce={onOpenOsce}
        />,
      );
    });
    await flushUi();

    const osceCard = container!.querySelector('[data-testid="dashboard-osce-card"]');
    expect(osceCard).not.toBeNull();
    expect(osceCard!.textContent).toContain('Chưa có trạm OSCE đến hạn');
    const emptyBtn = osceCard!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!;
    expect(emptyBtn.textContent).toContain('Mở danh mục OSCE');
    expect(emptyBtn.className).toContain('min-h-[48px]');
    expect(emptyBtn.disabled).toBe(false);
    await act(async () => {
      emptyBtn.click();
    });
    expect(onOpenOsce).toHaveBeenCalledWith();

    // Populated OSCE with open_run
    const openRunSnap = makePopulatedSnapshot();
    openRunSnap.resumableSessions = [];
    openRunSnap.osce = {
      dueCount: 2,
      scheduledCount: 4,
      inProgressCount: 1,
      nextTarget: {
        id: 'osce-airway-1',
        title: 'Đặt nội khí quản khó',
        scope: 'Gây mê cơ bản',
        status: 'open_run',
      },
    };
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(openRunSnap);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới tổng quan"]')!.click();
    });
    expect(osceCard!.textContent).toContain('2 trạm đến hạn');
    expect(osceCard!.textContent).toContain('1 lượt đang dở');
    expect(osceCard!.textContent).toContain('4 trạm đã lên lịch');
    const openRunBtn = osceCard!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!;
    expect(openRunBtn.textContent).toContain('Tiếp tục OSCE: Đặt nội khí quản khó');
    await act(async () => {
      openRunBtn.click();
    });
    expect(onOpenOsce).toHaveBeenLastCalledWith('osce-airway-1');

    // Populated OSCE with due target and Strict Exam lock check
    const dueSnap = makePopulatedSnapshot();
    dueSnap.resumableSessions = [];
    dueSnap.osce = {
      dueCount: 1,
      scheduledCount: 3,
      inProgressCount: 0,
      nextTarget: {
        id: 'osce-mh-1',
        title: 'Sốt cao ác tính',
        scope: 'Cấp cứu gây mê',
        status: 'due',
      },
    };
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(dueSnap);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới tổng quan"]')!.click();
    });
    expect(osceCard!.textContent).toContain('1 trạm đến hạn');
    expect(osceCard!.textContent).not.toContain('lượt đang dở');
    const dueBtn = osceCard!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!;
    expect(dueBtn.textContent).toContain('Ôn trạm OSCE đến hạn');
    await act(async () => {
      dueBtn.click();
    });
    expect(onOpenOsce).toHaveBeenLastCalledWith('osce-mh-1');

    // Strict Exam locks OSCE CTA
    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenOsce={onOpenOsce}
          isStrictExam={true}
        />,
      );
    });
    expect(osceCard!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!.disabled).toBe(true);
    expect(osceCard!.textContent).toContain('khóa OSCE & Sổ tay');
  });

  it('chuyển đổi 3 tab Phân tích, giữ tab đang chọn khi xoay 752 ↔ 1200 và rút gọn mô tả thừa', async () => {
    const snap = makePopulatedSnapshot();
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);
    const resize = (width: number) => act(async () => {
      vi.stubGlobal('innerWidth', width);
      window.dispatchEvent(new Event('resize'));
    });

    try {
      await resize(752);
      await act(async () => {
        root!.render(
          <DashboardView
            onStartMcqDue={vi.fn()}
            onStartFlashcardsDue={vi.fn()}
            onOpenWorkbenchDefault={vi.fn()}
            onResumeSession={vi.fn()}
            onOpenModule={vi.fn()}
            onOpenBook={vi.fn()}
            onOpenSettings={vi.fn()}
            onQuickStudy={vi.fn()}
          />,
        );
      });
      await flushUi();

      const quickCard = container!.querySelector('[data-testid="dashboard-quick-study"]')!;
      expect(quickCard.textContent).not.toContain('1 chạm vào thẳng bàn học');

      const tabModules = container!.querySelector<HTMLButtonElement>('[data-testid="dash-tab-modules"]')!;
      const tabForecast = container!.querySelector<HTMLButtonElement>('[data-testid="dash-tab-forecast"]')!;
      const tabTrend = container!.querySelector<HTMLButtonElement>('[data-testid="dash-tab-trend"]')!;
      const panelModules = container!.querySelector('#dash-panel-modules')!;
      const panelForecast = container!.querySelector('#dash-panel-forecast')!;
      const panelTrend = container!.querySelector('#dash-panel-trend')!;

      expect(tabModules.getAttribute('aria-selected')).toBe('true');
      expect(tabModules.tabIndex).toBe(0);
      expect(tabForecast.tabIndex).toBe(-1);
      expect(tabTrend.tabIndex).toBe(-1);
      expect(panelModules.hasAttribute('hidden')).toBe(false);
      expect(panelForecast.hasAttribute('hidden')).toBe(true);

      // Roving tabIndex + điều hướng bàn phím cho role="tablist" và chặn IME 229
      tabModules.focus();
      await act(async () => {
        tabModules.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', keyCode: 229, bubbles: true }));
      });
      expect(tabModules.getAttribute('aria-selected')).toBe('true');

      for (const modifier of [
        { shiftKey: true },
        { altKey: true },
        { ctrlKey: true },
        { metaKey: true },
      ]) {
        const cancelled = !tabModules.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', ...modifier, cancelable: true, bubbles: true }),
        );
        expect(cancelled).toBe(false);
        expect(tabModules.getAttribute('aria-selected')).toBe('true');
        expect(document.activeElement).toBe(tabModules);
      }

      await act(async () => {
        tabModules.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      expect(tabForecast.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(tabForecast);
      expect(tabForecast.tabIndex).toBe(0);
      expect(tabModules.tabIndex).toBe(-1);

      await act(async () => {
        tabForecast.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      });
      expect(tabTrend.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(tabTrend);

      await act(async () => {
        tabTrend.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      });
      expect(tabModules.getAttribute('aria-selected')).toBe('true');
      expect(document.activeElement).toBe(tabModules);

      await act(async () => {
        tabModules.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      });
      expect(tabTrend.getAttribute('aria-selected')).toBe('true');
      expect(panelTrend.hasAttribute('hidden')).toBe(false);

      await act(async () => { tabForecast.click(); });
      expect(tabForecast.getAttribute('aria-selected')).toBe('true');
      expect(panelForecast.hasAttribute('hidden')).toBe(false);
      expect(panelModules.hasAttribute('hidden')).toBe(true);

      await act(async () => { tabTrend.click(); });
      expect(tabTrend.getAttribute('aria-selected')).toBe('true');
      expect(panelTrend.hasAttribute('hidden')).toBe(false);

      await resize(1200);
      expect(tabTrend.getAttribute('aria-selected')).toBe('true');
      expect(panelTrend.hasAttribute('hidden')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('giữ Truth-telling UI khi kho có 7 câu (< 10) và không cắt nút OSCE tiêu đề dài', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    snap.mastery.totalActive = 7;
    snap.queue.qbankTotalCount = 7;
    snap.osce = {
      dueCount: 1,
      scheduledCount: 2,
      inProgressCount: 1,
      nextTarget: {
        id: 'osce-long',
        title: 'Xử trí ngộ độc thuốc tê nặng kéo dài cần hồi sức tích cực và nhũ dịch lipid tĩnh mạch',
        scope: 'Cấp cứu',
        status: 'open_run',
      },
    };
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);

    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
          onQuickStudy={vi.fn()}
          onOpenOsce={vi.fn()}
        />,
      );
    });
    await flushUi();

    const quickCard = container!.querySelector('[data-testid="dashboard-quick-study"]')!;
    expect(quickCard.textContent).toContain('Hiện có 7 câu khả dụng');
    expect(container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-10"]')!.disabled).toBe(false);

    const osceBtn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!;
    expect(osceBtn.className).toContain('max-w-full');
    expect(osceBtn.className).toContain('min-w-0');
    expect(osceBtn.className).toContain('whitespace-normal');
    expect(osceBtn.className).not.toContain('shrink-0');
  });

  it('giữ nút Đặt mục tiêu cùng hàng tiêu đề trong Dự báo FSRS 7 ngày và gắn bố cục dash-addon-row', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);

    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
          onQuickStudy={vi.fn()}
          onOpenOsce={vi.fn()}
        />,
      );
    });
    await flushUi();

    expect(container!.querySelectorAll('.dash-addon-row')).toHaveLength(2);
    expect(container!.querySelectorAll('.dash-addon-info')).toHaveLength(2);

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-tab-forecast"]')!.click();
    });

    const forecastHead = container!.querySelector('.dash-forecast-head')!;
    expect(forecastHead).not.toBeNull();
    expect(forecastHead.querySelector('.dash-forecast-meta')?.textContent).toContain('Dự báo FSRS 7 ngày');
    expect(forecastHead.querySelector('.dash-forecast-meta')?.textContent).toContain('23 mục');
    const goalBtn = forecastHead.querySelector<HTMLButtonElement>('.dash-goal-btn')!;
    expect(goalBtn.textContent).toBe('Đặt mục tiêu');

    await act(async () => {
      goalBtn.click();
    });
    expect([...container!.querySelectorAll('.primary-btn')]).toEqual([
      container!.querySelector('[data-testid="dash-cta-mcq-due"]'),
    ]);
    const input = container!.querySelector<HTMLInputElement>('.forecast-goal input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '15');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.forecast-goal button[type="submit"]')!.click();
    });
    expect(forecastHead.querySelector('.dash-forecast-meta')?.textContent).toContain('Mục tiêu 15 mục/ngày');
    expect(forecastHead.querySelector('.dash-goal-btn')?.textContent).toBe('Sửa mục tiêu');
    localStorage.removeItem('ash.dashboard.dailyReviewGoal.v1');
  });

  it('ưu tiên CTA Ôn N thẻ làm primary-btn khi QBank rỗng nhưng có thẻ đến hạn và cân đối header', async () => {
    const snap = makeEmptySnapshot();
    snap.queue.flashcardDueCount = 4;
    snap.queue.flashcardTotalCount = 12;
    snap.queue.totalDueCount = 4;
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);

    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );
    });
    await flushUi();

    const mcqBtn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-mcq-due"]')!;
    const fcBtn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-flashcards-due"]')!;
    expect(mcqBtn.className).toContain('secondary-btn');
    expect(fcBtn.className).toContain('primary-btn');
    expect(fcBtn.textContent).toContain('Ôn 4 thẻ');
    expect(container!.querySelector('.dash-headline')?.textContent).toBe('4 mục cần ôn');
    expect(container!.querySelector('.dash-queue-counts')?.textContent).toContain('Thẻ: 4 đến hạn / 12');
    expect(container!.querySelector('[data-testid="kpi-tutor-percent"]')?.textContent).toBe('—');
  });
});
