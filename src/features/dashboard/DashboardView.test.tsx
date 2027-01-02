import { parse as parseCss } from 'postcss';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSourceCss } from '../../styles/testCss';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    dashboardGetSnapshot: vi.fn(),
    studyGetSessionState: vi.fn(),
    qbankCountMatchingQuestions: vi.fn(),
    practiceGetSession: vi.fn(async () => null),
  },
}));

import { ashApi, type DashboardSnapshot, type StudySessionStateDto } from '../../lib/tauriApi';
import { AccuracyTrendChart, ActivityHeatmapChart, FsrsForecastChart, formatDeltaVi, parseReviewGoal } from './DashboardCharts';
import {
  __resetStoreGenerationForTest,
  beginStoreRestore,
  invalidateStoreGeneration,
} from '../../lib/storeGeneration';
import { DashboardView, type DashboardUiState } from './DashboardView';
import { LessonPoolActions } from './ModuleBook';
import { resolveQuickCountOptions } from './TimeFit';
import {
  clampQuickStudyCount,
  computeTimeFitCount,
  computeTimeFitPlan,
  formatRemainingMinutesVi,
  normalizeViSearch,
  QUICK_STUDY_MAX_QUESTIONS,
} from './dashboardHelpers';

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
    vi.mocked(ashApi.qbankCountMatchingQuestions).mockResolvedValue({
      matchedCount: 0,
      asOfEpochMs: 1_765_324_800_000,
    });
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
        expect(rects.map((r) => r.textContent?.split(': ')[0])).toEqual(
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
    expect(cols[0].getAttribute('aria-label')).toContain('8 câu QBank, 4 thẻ');
    expect(cols[0].querySelector('strong')?.textContent).toBe('12');
    expect(cols[0].querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 32 168');
    expect(cols[0].querySelector('.forecast-seg-qbank')).not.toBeNull();
    expect(cols[0].querySelector('.forecast-seg-cards')).not.toBeNull();
    expect(container!.textContent).toContain('18 mục');
    expect(container!.textContent).toContain('Câu hỏi');
    expect(container!.textContent).toContain('Thẻ ghi nhớ');
    expect(container!.textContent).toContain('Hôm nay gồm 5 mục quá hạn');
  });

  it('phân biệt một ngày đạt 0% với thiếu dữ liệu và không nối qua ngày trống', async () => {
    const points = makePopulatedSnapshot().trend30d.map((pt, i) => ({
      ...pt, attemptsCorrect: 0, accuracyPercent: i === 0 ? 0 : null, srsRetentionPercent: null,
    }));
    await act(async () => { root!.render(<AccuracyTrendChart points={points} />); });
    expect(container!.querySelector('.trend-single')?.textContent).toContain('1 ngày, 08/12, 0,0%');
    expect(container!.querySelector('svg.today-trend-svg')).not.toBeNull();
    expect(container!.querySelector('svg path')).toBeNull();
    expect(container!.querySelectorAll('.today-trend-point')).toHaveLength(1);
    await act(async () => { container!.querySelectorAll('button')[1].click(); });
    expect(container!.textContent).toContain('Chưa có dữ liệu ôn FSRS');
    expect(container!.textContent).not.toContain('0,0%');
    expect(container!.querySelector('svg.today-trend-svg')).not.toBeNull();
    expect(container!.querySelectorAll('.today-trend-point')).toHaveLength(0);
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
    expect(status()).toContain('11/11, 11,0%');
    await point(12, 'mouseover');
    expect(status()).toContain('13/11, 13,0%');
    expect(trendSelect().selectedOptions[0].text).toBe('11/11');
    await leave();
    expect(status()).toContain('11/11, 11,0%');

    await point(14, 'click');
    await point(17, 'mouseover');
    await leave();
    expect(status()).toContain('15/11, 15,0%');
    expect(trendSelect().selectedOptions[0].text).toBe('15/11');
    await point(18, 'mouseover');
    await pickTrendDay('10/11');
    expect(status()).toContain('10/11, 10,0%');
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
        container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới Hôm nay"]')!.click();
      });
      expect(trendSelect().selectedOptions[0].text).toBe('30/11');
      await pickTrendDay('11/11');
      await refresh();
      expect(trendSelect().selectedOptions[0].text).toBe('11/11');
      expect(container!.textContent).toContain('11/11, 11,0%');
      await refresh();
      expect(trendSelect().selectedOptions[0].text).toBe('10/12');
      expect(container!.textContent).toContain('10/12, 10,0%');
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
    expect(container!.textContent).toContain('30/11, 0,0%');
    await act(async () => { container!.querySelectorAll('button')[0].click(); });
    expect(container!.textContent).toContain('30/11, 30,0%');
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
    expect(container!.querySelector('[role=status]')!.textContent).toBe('T2: Vượt 3 mục');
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
      await act(async () => { container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới Hôm nay"]')!.click(); });
      await act(async () => { root!.render(null); });
      await vi.runAllTimersAsync();
      expect(load).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the due total distinct from the quick review limit and retries a failed snapshot', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [snap.resumableSessions[0]];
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
    const alertText = container!.querySelector('[role="alert"]')?.textContent ?? '';
    expect(alertText).toContain('Không thể tải dữ liệu Hôm nay');
    expect(alertText).not.toContain('offline');
    expect(container!.querySelector('.today-hero')).toBeNull();
    // Major-5: tên truy cập của nút "Thử lại" phải chứa chữ nhìn thấy "Thử lại" (WCAG 2.5.3).
    const retryBtn = container!.querySelector<HTMLButtonElement>('[role="alert"] button')!;
    expect(retryBtn.textContent?.trim()).toBe('Thử lại');
    expect(retryBtn.getAttribute('aria-label')).toContain('Thử lại');
    await act(async () => {
      retryBtn.click();
    });
    expect(container!.querySelector('.today-heading')?.textContent).toBe('42 mục cần ôn');
    expect(container!.querySelector('.today-lede')?.textContent).toContain('37 câu hỏi và 5 thẻ ghi nhớ đến hạn');
    const button = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-mcq-due"]')!;
    expect(button.textContent).toContain('Ôn tối đa 20 câu hỏi');
    await act(async () => {
      button.click();
    });
    expect(start).toHaveBeenCalledExactlyOnceWith(20);
  });

  it('giữ hàng đợi trước phiên mới nhất, sách và OSCE khi đổi khổ, không mất focus hay ngày đã chọn', async () => {
    const snap = makePopulatedSnapshot();
    snap.trend30d = trendWindow(1);
    snap.resumableSessions = [
      snap.resumableSessions[0],
      {
        ...snap.resumableSessions[0],
        id: 'sess-2',
        title: 'Gia sư Hồi sức',
        answeredCount: 2,
        totalItems: 15,
        updatedAtUtc: '2026-12-10T08:00:00Z',
      },
      { ...snap.resumableSessions[0], id: 'sess-3' },
    ];
    const resize = (width: number) => act(async () => {
      vi.stubGlobal('innerWidth', width);
      window.dispatchEvent(new Event('resize'));
    });
    const controls = () => Array.from(container!.querySelectorAll<HTMLButtonElement>(
      '.today-acts button, .resumable-card > button, .today-next-row button',
    ));
    try {
      await resize(320);
      const { onResumeSession } = await renderDashboard(snap);
      await pickTrendDay('11/11');
      const [mcq, flashcards, weakspots, first, read, osce, quickRecall] = controls();
      expect(controls()).toHaveLength(7);
      expect(mcq.dataset.testid).toBe('dash-cta-mcq-due');
      expect(flashcards.dataset.testid).toBe('dash-cta-flashcards-due');
      expect(weakspots.textContent?.trim()).toBe('Điểm yếu');
      expect(first.getAttribute('aria-label')).toContain('Tiếp tục: Gia sư Hồi sức, 2/15 câu');
      expect(read.textContent).toContain('Đọc tiếp');
      expect(osce.dataset.testid).toBe('dash-cta-osce');
      expect(quickRecall.dataset.testid).toBe('dash-cta-quick-recall');
      expect(ashApi.studyGetSessionState).not.toHaveBeenCalled();
      first.focus();
      for (const width of [360, 412, 640, 752, 1200, 1280]) {
        await resize(width);
        expect(controls()).toEqual([mcq, flashcards, weakspots, first, read, osce, quickRecall]);
        expect([...container!.querySelectorAll('.ash-btn[data-variant="primary"]')]).toEqual([mcq]);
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

  it('gộp theo ID, bỏ chuyên đề và giờ ở phiên đầu, hiện giờ và chuyên đề khi mở các phiên khác', async () => {
    const snap = makePopulatedSnapshot();
    const tutor = {
      ...snap.resumableSessions[0], title: 'Gia sư 50 câu', answeredCount: 1,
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
    const nextCol = container!.querySelector('.today-next')!;
    expect(nextCol.querySelector('h2')!.textContent).toContain('Học tiếp');
    const section = container!.querySelector('.dash-sessions')!;
    expect(section.querySelectorAll('.resumable-card')).toHaveLength(1);
    expect(section.textContent).toContain('Đã làm 1/50 câu');
    expect(section.textContent).not.toContain('0/50 câu');
    expect(section.textContent).not.toContain('Chuyên đề câu');
    expect(section.textContent).not.toContain('cập nhật');
    expect(section.textContent!.match(/Gia sư/g)).toHaveLength(1);
    expect(section.querySelector('progress')?.value).toBe(1);
    expect(section.querySelector('progress')?.max).toBe(50);
    expect(getSession).not.toHaveBeenCalled();
    const more = section.querySelector<HTMLButtonElement>('.today-session-meta-row [aria-expanded]')!;
    expect(more.textContent).toContain('Và 2 phiên khác');
    expect(more.getAttribute('aria-expanded')).toBe('false');
    await act(async () => { more.click(); });
    expect(more.getAttribute('aria-expanded')).toBe('true');
    const rows = [...section.querySelectorAll('.resumable-card')];
    expect(rows).toHaveLength(3);
    expect(rows[1].textContent).toContain('Chuyên đề câu 2, Kiểm soát đường thở');
    expect(rows[1].textContent).toContain(new Date('2026-12-10T07:00:00Z')
      .toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }));
    expect(new Set(rows.map(row => row.textContent)).size).toBe(3);
    expect(getSession.mock.calls).toEqual([['b'], ['c']]);
    for (const row of rows) {
      await act(async () => {
        row.querySelector<HTMLButtonElement>('button[aria-label^="Tiếp tục:"]')!.click();
      });
    }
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
    expect(section.textContent).toContain('Gia sư, đã làm 4/10 câu');
    expect(section.textContent).not.toMatch(/Invalid Date|Chuyên đề câu|cập nhật/);
    const resumeBtn = section.querySelector<HTMLButtonElement>('button[aria-label^="Tiếp tục:"]')!;
    expect(resumeBtn.getAttribute('aria-label')).toContain('chưa rõ thời điểm cập nhật');
    const library = container!.querySelector<HTMLButtonElement>('.today-next-row[data-empty] button')!;
    expect(library.textContent).toContain('Mở thư viện');
    await act(async () => { library.click(); resumeBtn.click(); });
    expect(onOpenLibrary).toHaveBeenCalledOnce();
    expect(onResumeSession).toHaveBeenCalledExactlyOnceWith('sess-1');
  });

  it('không đọc chi tiết phiên khi Thi thử đang chạy với trạng thái in_progress từ snapshot', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions[1].status = 'in_progress';
    snap.resumableSessions.push({
      ...snap.resumableSessions[0],
      id: 'sess-tutor-2',
      title: 'Thông khí phổi',
      updatedAtUtc: '2026-12-10T06:30:00Z',
    });
    await renderDashboard(snap);
    expect(container!.querySelector('.today-heading')?.textContent).toBe('Bài thi đang dở');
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
    const primary = container!.querySelector<HTMLButtonElement>('.ash-btn[data-variant="primary"]')!;
    expect(container!.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(1);
    expect(primary).toBe(container!.querySelector('.today-acts button'));
    expect(primary.textContent).toBe('Ôn 3 thẻ');
    expect(container!.querySelector('.today-heading')!.textContent).toBe('3 mục cần ôn');
    expect(container!.querySelector('.today-lede')!.textContent).toContain('0 câu hỏi và 3 thẻ ghi nhớ đến hạn.');
    await act(async () => { primary.click(); });
    expect(onStartFlashcardsDue).toHaveBeenCalledOnce();
    expect(onOpenWorkbenchDefault).not.toHaveBeenCalled();
  });

  it('phân biệt độ chính xác theo lượt làm ở Kết quả với số câu thành thạo ở Học phần', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    snap.modules[0] = {
      ...snap.modules[0], attemptsCorrect: 2, attemptsTotal: 18, accuracyPercent: (100 * 2) / 18,
    };
    snap.lessons = [
      {
        externalId: 'les-airway-1',
        moduleExternalId: 'mod-airway',
        name: 'Đánh giá đường thở',
        orderIndex: 1,
        totalQuestions: 25,
        mastered: 10,
        learning: 5,
        needsReview: 2,
        unseen: 8,
        dueSrsCount: 4,
      },
    ];
    await renderDashboard(snap);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-airway"]')!.click();
    });
    const lessonRow = container!.querySelector('#dash-panel-mod .today-lesson-card')!;
    expect(lessonRow.textContent).toContain('10/25');
    const weakSection = container!.querySelector('[aria-label="Cần xem lại"]')!;
    expect(weakSection.textContent).toContain('Kiểm soát đường thở');
    expect(weakSection.textContent).toContain('2/18 lượt đúng (11,1%)');
    expect(weakSection.textContent).not.toContain('Dược lý thuốc mê tĩnh mạch');
  });

  it('tô đúng tỷ lệ thành thạo từng bài bằng SVG (0/n, n/n, hỗn hợp, 0/0), đọc đủ bốn số và giữ phân bố ở Dự báo', async () => {
    const snap = makePopulatedSnapshot();
    snap.lessons = [
      [0, 0, 0, 0],
      [0, 5, 0, 5],
      [0, 9, 0, 0],
      [2, 9, 3, 1],
      [10, 25, 5, 2],
      [8, 8, 0, 0],
    ].map(([mastered, totalQuestions, learning, needsReview], i) => ({
      externalId: `les-${i}`,
      moduleExternalId: 'mod-airway',
      name: i === 1 ? 'Đánh giá đường thở' : `Bài ${i + 1}`,
      orderIndex: i + 1,
      totalQuestions,
      mastered,
      learning,
      needsReview,
      unseen: totalQuestions - mastered - learning - needsReview,
      dueSrsCount: i === 3 ? 2 : 0,
    }));
    await renderDashboard(snap);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-airway"]')!.click();
    });
    const panel = container!.querySelector('#dash-panel-mod')!;
    expect(panel.hasAttribute('hidden')).toBe(false);
    expect(panel.textContent).toContain('Thành thạo: đúng 2 lượt gần nhất trên phiên bản hiện tại');
    expect(panel.textContent).toContain('Đang học');
    expect(panel.textContent).toContain('Cần ôn lại hoặc chưa làm');
    const rows = panel.querySelectorAll('.today-lesson-card');
    snap.lessons.forEach(({ mastered, learning, needsReview, unseen, totalQuestions }, index) => {
      const cell = rows[index].querySelector('.today-cell-prog')!;
      expect(cell.textContent).toContain(`Thành thạo ${mastered}/${totalQuestions}`);
      const svg = cell.querySelector<SVGSVGElement>('svg.today-prog-svg')!;
      expect(svg.getAttribute('role')).toBe('img');
      expect(svg.getAttribute('aria-label')).toBe(
        `Thành thạo ${mastered}, đang học ${learning}, cần ôn lại ${needsReview}, chưa làm ${unseen} trong ${totalQuestions} câu`,
      );
      const masteredRect = cell.querySelector<SVGRectElement>('.today-prog-mastered');
      const learningRect = cell.querySelector<SVGRectElement>('.today-prog-learning');
      const expectedMasteredPct = totalQuestions > 0 ? (mastered / totalQuestions) * 100 : 0;
      if (mastered === 0 || totalQuestions === 0) {
        expect(masteredRect).toBeNull();
      } else {
        const w = Number(masteredRect!.getAttribute('width'));
        expect(Number.isNaN(w)).toBe(false);
        expect(w).toBeCloseTo(expectedMasteredPct, 3);
      }
      if (learning === 0 || totalQuestions === 0) {
        expect(learningRect).toBeNull();
      } else {
        const x = Number(learningRect!.getAttribute('x'));
        const w = Number(learningRect!.getAttribute('width'));
        expect(Number.isNaN(x)).toBe(false);
        expect(Number.isNaN(w)).toBe(false);
        expect(x).toBeCloseTo(expectedMasteredPct, 3);
        expect(w).toBeCloseTo((learning / totalQuestions) * 100, 3);
      }
    });
    // Bài 0/5 toàn Cần ôn lại (Đánh giá đường thở): thanh trống hoàn toàn (chỉ còn rãnh nền).
    expect(rows[1].querySelectorAll('.today-prog-svg rect')).toHaveLength(1);
    expect(rows[1].querySelector('.today-prog-mastered')).toBeNull();
    expect(rows[1].querySelector('.today-prog-learning')).toBeNull();
    // Bài 8/8 toàn Thành thạo: tô kín 100% bằng --accent.
    expect(Number(rows[5].querySelector('.today-prog-mastered')!.getAttribute('width'))).toBeCloseTo(100, 3);
    expect(rows[5].querySelector('.today-prog-learning')).toBeNull();
    expect(container!.querySelectorAll('.today-bento-forecast .today-mastery-svg rect')).toHaveLength(5);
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
    expect(container!.querySelector('.today-heading')?.textContent).toBe('Bắt đầu với bộ câu hỏi');
    expect(container!.querySelector('.ash-btn[data-variant="primary"]')?.textContent).toBe('Thêm bộ câu hỏi');
    expect(container!.querySelector('.studio-trigger')).toBeNull();
    expect(container!.textContent).not.toMatch(/đã hoàn thành|đã ôn xong|0 mục cần ôn/i);
    expect(container!.querySelector('[data-testid="dash-modules-empty"]')).not.toBeNull();
    expect(container!.querySelector('[data-testid="kpi-tutor-percent"]')?.textContent).toBe('—');
    expect(container!.querySelector('[data-testid="kpi-exam-percent"]')?.textContent).toBe('—');
    expect(container!.querySelector('[data-testid="kpi-fsrs-retention"]')?.textContent).toBe('—');
    expect(container!.textContent).toContain('0 đúng trong 0 lượt');
    expect(container!.textContent).toContain('Chưa có dữ liệu trả lời trong 30 ngày qua');
    expect(container!.textContent).toContain('Thêm bộ câu hỏi');
    expect(container!.textContent).toContain('Mở thẻ ghi nhớ');
  });

  it('renders populated metrics, single lung SVG, and dispatches click callbacks', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [snap.resumableSessions[0]];
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValue(snap);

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

    // Đã xóa hình phổi wireframe, thay bằng TodayQueueRing determinate SVG không chứa mã màu hex cứng.
    expect(container!.querySelectorAll('svg.today-engraving')).toHaveLength(0);
    const rings = container!.querySelectorAll<SVGSVGElement>('[data-testid="today-queue-ring"]');
    expect(rings).toHaveLength(1);
    expect(rings[0].getAttribute('role')).toBe('img');
    expect(rings[0].getAttribute('aria-label')).toContain('17 mục cần ôn');
    expect(rings[0].outerHTML).not.toMatch(/#[0-9a-f]{3,6}\b/i);

    // Không còn hàng nút riêng trên đầu màn; Điểm yếu nằm cạnh 2 nút chính, Làm mới là nút biểu tượng cạnh ngày.
    expect(container!.querySelector('.today-utility-bar')).toBeNull();
    expect(container!.querySelector('.today-acts .studio-trigger')?.textContent?.trim()).toBe('Điểm yếu');
    const refreshBtn = container!.querySelector<HTMLButtonElement>('.today-date-row [aria-label="Làm mới Hôm nay"]')!;
    expect(refreshBtn).not.toBeNull();
    expect(refreshBtn.className).toContain('ash-btn');
    expect(refreshBtn.className).toContain('min-h-touch');
    expect(refreshBtn.className).not.toMatch(/(?:^|\s)md:(?:min-)?[hw]-/);

    expect(container!.querySelector('[data-testid="kpi-tutor-percent"]')?.textContent).toBe('80,0%');
    expect(container!.querySelector('[data-testid="kpi-exam-percent"]')?.textContent).toBe('50,0%');
    expect(container!.querySelector('[data-testid="kpi-fsrs-retention"]')?.textContent).toBe('90,0%');
    expect(container!.textContent).toContain('8 đúng trong 10 lượt đã nộp');
    expect(container!.textContent).toContain('5 đúng trong 10 lượt');
    expect(container!.textContent).toContain('Kiểm soát đường thở');
    expect(container!.textContent).toContain('Dược lý thuốc mê tĩnh mạch');
    expect(container!.textContent).toContain('Morgan & Mikhail Lâm sàng');

    await act(async () => {
      (container!.querySelector('[data-testid="dash-cta-mcq-due"]') as HTMLButtonElement).click();
      (container!.querySelector('[data-testid="dash-cta-flashcards-due"]') as HTMLButtonElement).click();
      (container!.querySelector('[data-testid="dash-mod-card-mod-airway"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      (container!.querySelector('[data-testid="dash-module-mod-airway"]') as HTMLButtonElement).click();
    });

    expect(onStartMcqDue).toHaveBeenCalledExactlyOnceWith(12);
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

    expect(onResumeSession).toHaveBeenCalledWith('sess-1');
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
    expect(container!.textContent).toContain('2026-12-10: 6 câu QBank, 5 lượt FSRS');
  });

  it('formats large QBank totals, recent book tooltips, and single-day trend hint', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [snap.resumableSessions[0]];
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

    expect(container!.querySelector('.today-heading')?.textContent).toBe('Chưa có mục đến hạn');
    expect(container!.textContent).toContain('Luyện thêm câu hỏi');
    expect(container!.textContent).toContain('Mở thẻ ghi nhớ');
    expect(container!.textContent).toContain('6.741 câu hoạt động');
    expect(container!.textContent).toContain('Trang 234/3.393');
    expect(container!.textContent).toContain('Cần thêm ngày học để vẽ đường xu hướng');
    const bookTitleEl = container!.querySelector(
      'strong[title="Miller Anesthesia 10th Edition Very Long Medical Book Title For Tooltip"]',
    );
    expect(bookTitleEl).not.toBeNull();
  });

  it('hiển thị lựa chọn 5/10/20 câu khi tutorPace null (không nói về nhịp), vùng chạm min-h-touch, khóa khi Thi thử hoặc kho nhỏ/rỗng', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    snap.tutorPace = null;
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

    const fitCard = container!.querySelector('[data-testid="dashboard-quick-study"]')!;
    expect(fitCard.querySelector('.today-item-title')?.textContent).toBe('Làm bao nhiêu câu?');
    expect(fitCard.textContent).not.toContain('Bạn có bao lâu?');
    expect(fitCard.textContent).not.toMatch(/nhịp|mỗi câu|20 lượt|phút/i);
    const btn5 = container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-5"]')!;
    const btn10 = container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-10"]')!;
    const btn20 = container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-20"]')!;
    expect(btn5.className).toContain('min-h-touch');
    expect(btn10.className).toContain('min-h-touch');
    expect(btn20.className).toContain('min-h-touch');
    expect(btn5.disabled).toBe(false);
    expect(btn10.disabled).toBe(false);
    expect(btn20.disabled).toBe(false);

    await act(async () => {
      btn5.click();
      btn10.click();
      btn20.click();
    });
    expect(onQuickStudy).toHaveBeenNthCalledWith(1, 5);
    expect(onQuickStudy).toHaveBeenNthCalledWith(2, 10);
    expect(onQuickStudy).toHaveBeenNthCalledWith(3, 20);

    // Khóa khi Thi thử nghiêm ngặt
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
    const q5 = container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-5"]')!;
    const q10 = container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-10"]')!;
    const q20 = container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-20"]')!;
    expect(q5.disabled).toBe(true);
    expect(q10.disabled).toBe(true);
    expect(q20.disabled).toBe(true);
    expect(q5.getAttribute('aria-describedby')).toBe('today-exam-lock-note');
    expect(container!.querySelector('#today-exam-lock-note')?.textContent).toBe(
      'Các mục khác mở lại sau khi bạn nộp bài.',
    );
    expect(fitCard.textContent).not.toContain('khóa phiên nhanh');

    // Kho dưới 5 câu (3 câu): ẩn 5/10/20 và chỉ hiện đúng 1 nút "3 câu"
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
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới Hôm nay"]')!.click();
    });
    expect(fitCard.textContent).toContain('Hiện có 3 câu khả dụng');
    expect(container!.querySelector('[data-testid="dash-quick-study-5"]')).toBeNull();
    expect(container!.querySelector('[data-testid="dash-quick-study-10"]')).toBeNull();
    expect(container!.querySelector('[data-testid="dash-quick-study-20"]')).toBeNull();
    const q3 = container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-3"]')!;
    expect(q3.textContent?.trim()).toBe('3 câu');
    await act(async () => {
      q3.click();
    });
    expect(onQuickStudy).toHaveBeenLastCalledWith(3);

    // Kho 7 câu: chỉ hiện mốc 5 câu, ẩn 10 câu và 20 câu
    const sevenSnap = makeEmptySnapshot();
    sevenSnap.mastery.totalActive = 7;
    sevenSnap.queue.qbankTotalCount = 7;
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(sevenSnap);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới Hôm nay"]')!.click();
    });
    expect(fitCard.textContent).toContain('Hiện có 7 câu khả dụng');
    expect(container!.querySelector('[data-testid="dash-quick-study-5"]')?.textContent?.trim()).toBe('5 câu');
    expect(container!.querySelector('[data-testid="dash-quick-study-10"]')).toBeNull();
    expect(container!.querySelector('[data-testid="dash-quick-study-20"]')).toBeNull();
    expect(resolveQuickCountOptions(0)).toEqual([]);
    expect(resolveQuickCountOptions(1)).toEqual([1]);
    expect(resolveQuickCountOptions(4)).toEqual([4]);
    expect(resolveQuickCountOptions(7)).toEqual([5]);
    expect(resolveQuickCountOptions(15)).toEqual([5, 10]);
    expect(resolveQuickCountOptions(20)).toEqual([5, 10, 20]);
  });

  it('tính số câu Bạn có bao lâu? theo tutorPace, khớp session.rs và chặn ở tổng số câu kho', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    snap.queue.qbankDueCount = 6;
    snap.mastery.totalActive = 50;
    snap.tutorPace = { medianFocusMs: 75_000, sampleSize: 25 };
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
        />,
      );
    });
    await flushUi();

    const fitCard = container!.querySelector('[data-testid="dashboard-quick-study"]')!;
    expect(fitCard.querySelector('.today-item-title')?.textContent).toBe('Bạn có bao lâu?');
    expect(fitCard.textContent).not.toContain('Làm bao nhiêu câu?');
    // Mặc định 10 phút: floor(600000 / 75000) = 8 câu, gồm 6 đến hạn + thêm câu sai/mới (không nói "2 câu chưa làm")
    expect(fitCard.textContent).toContain('8 câu (6 đến hạn, thêm câu sai/mới), khoảng 1 phút 15 giây mỗi câu.');
    expect(fitCard.textContent).not.toContain('2 câu chưa làm');

    // Chọn 5 phút: floor(300000 / 75000) = 4 <= 6 -> 4 câu đến hạn
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-time-fit-5"]')!.click();
    });
    expect(fitCard.textContent).toContain('4 câu đến hạn, khoảng 1 phút 15 giây mỗi câu.');

    // Chọn 20 phút: floor(1200000 / 75000) = 16 -> bấm Bắt đầu gọi onQuickStudy(16)
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-time-fit-20"]')!.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-time-fit-start"]')!.click();
    });
    expect(onQuickStudy).toHaveBeenCalledExactlyOnceWith(16);

    // Chặn tối đa bằng tổng số câu kho (5) và tối thiểu 1 câu khi nhịp chậm
    const cappedSnap = makePopulatedSnapshot();
    cappedSnap.resumableSessions = [];
    cappedSnap.mastery.totalActive = 5;
    cappedSnap.queue.qbankTotalCount = 5;
    cappedSnap.queue.qbankDueCount = 0;
    cappedSnap.tutorPace = { medianFocusMs: 60_000, sampleSize: 20 };
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(cappedSnap);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới Hôm nay"]')!.click();
    });
    expect(fitCard.textContent).toContain('giới hạn theo kho hiện có 5 câu');
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-time-fit-start"]')!.click();
    });
    expect(onQuickStudy).toHaveBeenLastCalledWith(5);
  });

  it('đặt OSCE trong Học tiếp, giữ Truth-telling UI khi trống, tiêu đề dài + lịch lên kế hoạch và khóa khi Strict Exam', async () => {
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

    const osceCard = container!.querySelector('[data-testid="dashboard-osce-card"]')!;
    expect(osceCard.textContent).toContain('Chưa có trạm OSCE đến hạn');
    const emptyBtn = osceCard.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!;
    // Minor-2a: không lặp chữ "OSCE" trong tên truy cập nút khi chưa có trạm.
    expect(emptyBtn.textContent).toBe('Mở danh mục OSCE');
    expect(emptyBtn.className).toContain('min-h-touch');
    expect(emptyBtn.disabled).toBe(false);
    await act(async () => {
      emptyBtn.click();
    });
    expect(onOpenOsce).toHaveBeenCalledWith();

    // OSCE chỉ có lịch lên kế hoạch + tiêu đề dài (khôi phục ca 24d066a)
    const scheduledSnap = makePopulatedSnapshot();
    scheduledSnap.resumableSessions = [];
    const longOsceTitle = 'Xử trí phản vệ nặng trong gây mê toàn thân ở phòng mổ cấp cứu tuyến cuối';
    scheduledSnap.osce = {
      dueCount: 0,
      scheduledCount: 4,
      inProgressCount: 0,
      nextTarget: {
        id: 'osce-anaph-1',
        title: longOsceTitle,
        scope: 'Cấp cứu',
        status: 'scheduled',
      },
    };
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(scheduledSnap);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới Hôm nay"]')!.click();
    });
    expect(osceCard.textContent).toContain('4 đã lên lịch');
    expect(osceCard.querySelector(`small[title="${longOsceTitle}"]`)).not.toBeNull();
    const scheduledBtn = osceCard.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!;
    expect(scheduledBtn.textContent).toBe(`Mở trạm OSCE: ${longOsceTitle}`);

    // OSCE open_run: nút ngắn gọn, tên truy cập chứa chữ nhìn thấy và tên trạm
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
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới Hôm nay"]')!.click();
    });
    expect(osceCard.textContent).toContain('2 trạm đến hạn, 1 đang dở');
    const openRunBtn = osceCard.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!;
    expect(openRunBtn.textContent).toBe('Tiếp tục OSCE: Đặt nội khí quản khó');
    await act(async () => {
      openRunBtn.click();
    });
    expect(onOpenOsce).toHaveBeenLastCalledWith('osce-airway-1');

    // OSCE due target: hiển thị "Ôn trạm", tên truy cập đầy đủ "Ôn trạm OSCE đến hạn"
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
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới Hôm nay"]')!.click();
    });
    expect(osceCard.textContent).toContain('1 trạm đến hạn');
    const dueBtn = osceCard.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!;
    expect(dueBtn.textContent).toBe('Ôn trạm OSCE đến hạn');
    expect(dueBtn.querySelector('.sr-only')?.textContent).toBe(' OSCE đến hạn');
    await act(async () => {
      dueBtn.click();
    });
    expect(onOpenOsce).toHaveBeenLastCalledWith('osce-mh-1');

    // Strict Exam khóa OSCE CTA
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
    const lockedOsceBtn = osceCard.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!;
    expect(lockedOsceBtn.disabled).toBe(true);
    expect(lockedOsceBtn.getAttribute('aria-describedby')).toBe('today-exam-lock-note');
    expect(osceCard.textContent).toContain('1 trạm đến hạn');
    expect(osceCard.textContent).not.toContain('khóa OSCE');
  });

  it('hiển thị trực tiếp 5 khối Bento trên mặt tiền (0 tablist cũ), chặn IME 229 & isComposing ở ô Tìm bài và giữ Sheet Học phần khi xoay khổ 668px ↔ 1067px', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);
    const resize = (width: number) => act(async () => {
      vi.stubGlobal('innerWidth', width);
      window.dispatchEvent(new Event('resize'));
    });

    try {
      await resize(668);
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

      // Xóa bỏ hoàn toàn thanh 3 tab cũ
      expect(container!.querySelector('[role="tablist"]')).toBeNull();
      expect(container!.querySelector('[data-testid="dash-tab-mod"]')).toBeNull();
      expect(container!.querySelector('[data-testid="dash-tab-plan"]')).toBeNull();
      expect(container!.querySelector('[data-testid="dash-tab-res"]')).toBeNull();

      // Cả 5 khối Bento hiển thị trực tiếp ngay trên mặt tiền không bị hidden
      const bentoBlocks = [
        container!.querySelector('.today-hero'),
        container!.querySelector('.today-bento-continue'),
        container!.querySelector('.today-bento-results'),
        container!.querySelector('.today-bento-forecast'),
        container!.querySelector('.today-bento-heatmap'),
      ];
      for (const block of bentoBlocks) {
        expect(block).not.toBeNull();
        expect(block!.closest('[hidden]')).toBeNull();
      }

      // Chặn IME keyCode 229 và isComposing: true khi nhấn Escape trong ô Tìm bài
      const searchInput = container!.querySelector<HTMLInputElement>('input[aria-label="Tìm bài"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchInput, 'đường thở');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(searchInput.value).toBe('đường thở');

      await act(async () => {
        searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 229, bubbles: true }));
      });
      expect(searchInput.value).toBe('đường thở');

      await act(async () => {
        searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }));
      });
      expect(searchInput.value).toBe('đường thở');

      await act(async () => {
        searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(searchInput.value).toBe('');

      // Mở Sheet Học phần ở khổ Astra dọc 668px rồi xoay sang Astra ngang 1067px và điện thoại 390px
      await act(async () => {
        container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-airway"]')!.click();
      });
      expect(container!.querySelector('[data-testid="dash-mod-sheet"]')).not.toBeNull();

      await resize(1067);
      expect(container!.querySelector('[data-testid="dash-mod-sheet"]')).not.toBeNull();
      expect(container!.querySelector('[data-testid="dash-module-mod-airway"]')).not.toBeNull();

      await resize(390);
      expect(container!.querySelector('[data-testid="dash-mod-sheet"]')).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('mở bài tại chỗ với 4 trạng thái khớp tổng, lọc/tìm không dấu có đ, sắp xếp, lọc rỗng và nút theo bài đúng định nghĩa pool', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    snap.queue.qbankDueCount = 5;
    snap.queue.flashcardDueCount = 3;
    snap.queue.totalDueCount = 8;
    snap.modules[0].dueSrsCount = 5;
    snap.modules[1].dueSrsCount = 0;
    snap.lessons = [
      {
        externalId: 'les-capno',
        moduleExternalId: 'mod-airway',
        name: 'Thán đồ',
        orderIndex: 1,
        totalQuestions: 12,
        mastered: 3,
        learning: 2,
        needsReview: 2,
        unseen: 5,
        dueSrsCount: 2,
      },
      {
        externalId: 'les-intub',
        moduleExternalId: 'mod-airway',
        name: 'Đặt nội khí quản',
        orderIndex: 2,
        totalQuestions: 13,
        mastered: 7,
        learning: 3,
        needsReview: 0,
        unseen: 3,
        dueSrsCount: 3,
      },
      {
        externalId: 'les-propofol',
        moduleExternalId: 'mod-pharma',
        name: 'Propofol tĩnh mạch',
        orderIndex: 1,
        totalQuestions: 25,
        mastered: 5,
        learning: 5,
        needsReview: 3,
        unseen: 12,
        dueSrsCount: 0,
      },
    ];

    const onStartLesson = vi.fn();
    const persistedStateRef: { current: DashboardUiState | null } = { current: null };
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValue(snap);
    vi.mocked(ashApi.qbankCountMatchingQuestions).mockImplementation(async ({ pool }) => ({
      matchedCount: pool === 'dueSrs' ? 2 : pool === 'incorrect' ? 2 : 5,
      asOfEpochMs: 1_765_324_800_000,
    }));

    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onStartLesson={onStartLesson}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
          persistedStateRef={persistedStateRef}
        />,
      );
    });
    await flushUi();

    // Tổng khớp: 5 + 3 = 8 mục cần ôn; thẻ học phần 1 có 2 + 3 = 5 đến hạn
    expect(container!.querySelector('.today-heading')?.textContent).toBe('8 mục cần ôn');
    expect(
      container!.querySelector('[data-testid="dash-mod-card-mod-airway"] .today-due-pill')?.textContent,
    ).toBe('5');

    // Mở Sheet học phần 1 để thao tác trên danh sách bài học 2 tầng
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-airway"]')!.click();
    });

    // Minor-2b: khi bài đóng, không gắn aria-controls tới id chưa mount.
    const capnoBtn = Array.from(container!.querySelectorAll<HTMLButtonElement>('.today-lesson-btn')).find((b) =>
      b.textContent?.includes('Thán đồ'),
    )!;
    expect(capnoBtn.getAttribute('aria-controls')).toBeNull();
    await act(async () => {
      capnoBtn.click();
    });
    await flushUi();
    expect(capnoBtn.getAttribute('aria-expanded')).toBe('true');
    expect(capnoBtn.getAttribute('aria-controls')).toBe('dash-lesson-detail-mod-airway-les-capno');
    const states = container!.querySelector('.today-states')!;
    expect(states.textContent).toContain('Thành thạo3');
    expect(states.textContent).toContain('Đang học2');
    expect(states.textContent).toContain('Cần ôn lại2');
    expect(states.textContent).toContain('Chưa làm5');

    // Major-1: nút theo bài dùng số đếm thật từ qbankCountMatchingQuestions với đúng bộ lọc bài.
    const detailRow = container!.querySelector('.today-lesson-open')!;
    const detailButtons = Array.from(detailRow.querySelectorAll<HTMLButtonElement>('button'));
    expect(detailButtons.map((b) => b.textContent)).toEqual([
      'Ôn 2 câu đến hạn',
      'Làm lại 2 câu sai',
      'Làm 5 câu mới',
    ]);
    expect(ashApi.qbankCountMatchingQuestions).toHaveBeenCalledWith({
      pool: 'dueSrs',
      moduleExternalIds: ['mod-airway'],
      lessonExternalIds: ['les-capno'],
      difficulties: [],
    });
    expect(ashApi.qbankCountMatchingQuestions).toHaveBeenCalledWith({
      pool: 'incorrect',
      moduleExternalIds: ['mod-airway'],
      lessonExternalIds: ['les-capno'],
      difficulties: [],
    });
    expect(ashApi.qbankCountMatchingQuestions).toHaveBeenCalledWith({
      pool: 'unanswered',
      moduleExternalIds: ['mod-airway'],
      lessonExternalIds: ['les-capno'],
      difficulties: [],
    });
    await act(async () => {
      detailButtons[0].click();
      detailButtons[1].click();
      detailButtons[2].click();
    });
    expect(onStartLesson).toHaveBeenNthCalledWith(1, {
      moduleExternalId: 'mod-airway',
      lessonExternalId: 'les-capno',
      pool: 'dueSrs',
      questionLimit: 2,
    });
    expect(onStartLesson).toHaveBeenNthCalledWith(2, {
      moduleExternalId: 'mod-airway',
      lessonExternalId: 'les-capno',
      pool: 'incorrect',
      questionLimit: 2,
    });
    expect(onStartLesson).toHaveBeenNthCalledWith(3, {
      moduleExternalId: 'mod-airway',
      lessonExternalId: 'les-capno',
      pool: 'unanswered',
      questionLimit: 5,
    });

    // Sắp xếp "Cần ôn nhiều trước": Thán đồ (2+2=4) đứng trước Đặt nội khí quản (0+3=3)
    const sortSelect = container!.querySelector<HTMLSelectElement>('select[aria-label="Sắp xếp bài"]')!;
    await act(async () => {
      sortSelect.value = 'weak';
      sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const orderedNames = Array.from(container!.querySelectorAll('.today-lesson-label'), (el) => el.textContent);
    expect(orderedNames).toEqual(['Thán đồ', 'Đặt nội khí quản']);

    // Tìm không dấu có "đ" ("dat noi khi quan" khớp "Đặt nội khí quản")
    const searchInput = container!.querySelector<HTMLInputElement>('input[aria-label="Tìm bài"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        searchInput,
        'dat noi khi quan',
      );
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(Array.from(container!.querySelectorAll('.today-lesson-label'), (el) => el.textContent)).toEqual([
      'Đặt nội khí quản',
    ]);

    // Lọc rỗng + Xóa bộ lọc
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        searchInput,
        'khong ton tai',
      );
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const emptyFilter = container!.querySelector('[data-testid="dash-filter-empty"]')!;
    expect(emptyFilter.textContent).toContain('khong ton tai');
    await act(async () => {
      emptyFilter.querySelector<HTMLButtonElement>('button')!.click();
    });
    expect(container!.querySelector('[data-testid="dash-filter-empty"]')).toBeNull();

    // Quay lại màn trong cùng phiên giữ tab, học phần và bài đang mở
    await act(async () => {
      root!.render(null);
    });
    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onStartLesson={onStartLesson}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
          persistedStateRef={persistedStateRef}
        />,
      );
    });
    await flushUi();
    expect(container!.querySelector('.today-lesson-open')).not.toBeNull();
    expect(container!.querySelector<HTMLSelectElement>('select[aria-label="Sắp xếp bài"]')!.value).toBe('weak');
  });

  it('giữ nút Đặt mục tiêu cùng hàng tiêu đề trong Dự báo FSRS 7 ngày ở Lịch ôn', async () => {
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

    const forecastHead = container!.querySelector('.dash-forecast-head')!;
    expect(forecastHead).not.toBeNull();
    expect(forecastHead.querySelector('.dash-forecast-meta')?.textContent).toContain('Dự báo FSRS 7 ngày');
    expect(forecastHead.querySelector('.dash-forecast-meta')?.textContent).toContain('23 mục');
    const goalBtn = forecastHead.querySelector<HTMLButtonElement>('.dash-goal-btn')!;
    expect(goalBtn.textContent).toBe('Đặt mục tiêu');

    await act(async () => {
      goalBtn.click();
    });
    expect([...container!.querySelectorAll('.ash-btn[data-variant="primary"]')]).toEqual([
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

  it('ưu tiên CTA Ôn N thẻ làm nút primary (.ash-btn[data-variant="primary"]) khi QBank rỗng nhưng có thẻ đến hạn', async () => {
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
    expect(mcqBtn.className).toContain('ash-btn');
    expect(mcqBtn.dataset.variant).toBe('secondary');
    expect(fcBtn.className).toContain('ash-btn');
    expect(fcBtn.dataset.variant).toBe('primary');
    expect(fcBtn.textContent).toContain('Ôn 4 thẻ');
    expect(container!.querySelector('.today-heading')?.textContent).toBe('4 mục cần ôn');
    expect(container!.querySelector('.today-lede')?.textContent).toContain('0 câu hỏi và 4 thẻ ghi nhớ đến hạn.');
    expect(container!.querySelector('[data-testid="kpi-tutor-percent"]')?.textContent).toBe('—');
  });

  it('Major-1: đếm thật câu sai/mới theo bài, ẩn nút khi bằng 0 (kể cả câu lên phiên bản mới), giữ chỗ khi tải, lỗi vẫn dùng được và hủy kết quả cũ khi đổi bài nhanh', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    snap.lessons = [
      {
        externalId: 'les-upgraded',
        moduleExternalId: 'mod-airway',
        name: 'Bài nâng phiên bản câu hỏi',
        orderIndex: 1,
        totalQuestions: 10,
        mastered: 2,
        learning: 1,
        needsReview: 2,
        // dashboard.rs tính unseen=5 trên active_revision_id mới, nhưng session.rs PRED_UNANSWERED trả 0.
        unseen: 5,
        dueSrsCount: 1,
      },
      {
        externalId: 'les-blank-exam',
        moduleExternalId: 'mod-airway',
        name: 'Bài có câu bỏ trống khi Thi thử',
        orderIndex: 2,
        totalQuestions: 8,
        mastered: 6,
        learning: 0,
        needsReview: 2,
        // dashboard.rs xếp câu bỏ trống vào needsReview (unseen=0), nhưng PRED_UNANSWERED vẫn chọn 2 câu.
        unseen: 0,
        dueSrsCount: 0,
      },
    ];

    let resolveSlowDue!: (v: { matchedCount: number; asOfEpochMs: number }) => void;
    let resolveSlowIncorrect!: (v: { matchedCount: number; asOfEpochMs: number }) => void;
    let resolveSlowUnanswered!: (v: { matchedCount: number; asOfEpochMs: number }) => void;
    let phase: 'upgraded' | 'race-slow' | 'race-fast' | 'error' = 'upgraded';

    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValue(snap);
    vi.mocked(ashApi.qbankCountMatchingQuestions).mockImplementation(async ({ pool, lessonExternalIds }) => {
      const lessonId = lessonExternalIds?.[0];
      if (phase === 'upgraded') {
        if (lessonId === 'les-upgraded') {
          return {
            matchedCount: pool === 'dueSrs' ? 1 : pool === 'incorrect' ? 3 : 0,
            asOfEpochMs: 1,
          };
        }
        return { matchedCount: pool === 'unanswered' ? 2 : 0, asOfEpochMs: 1 };
      }
      if (phase === 'race-slow' && lessonId === 'les-upgraded') {
        return new Promise((resolve) => {
          if (pool === 'dueSrs') resolveSlowDue = resolve;
          else if (pool === 'incorrect') resolveSlowIncorrect = resolve;
          else resolveSlowUnanswered = resolve;
        });
      }
      if (phase === 'race-fast' && lessonId === 'les-blank-exam') {
        return {
          matchedCount: pool === 'dueSrs' ? 0 : pool === 'incorrect' ? 1 : 4,
          asOfEpochMs: 1,
        };
      }
      throw new Error('count ipc failed');
    });

    const onStartLesson = vi.fn();
    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onStartLesson={onStartLesson}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );
    });
    await flushUi();
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-airway"]')!.click();
    });

    const lessonBtn = (name: string) =>
      Array.from(container!.querySelectorAll<HTMLButtonElement>('.today-lesson-btn')).find((b) =>
        b.textContent?.includes(name),
      )!;

    // 1. Ca câu cũ lên phiên bản mới: unseen=5 nhưng IPC trả 0 -> KHÔNG hiện nút "Làm ... câu mới"; hiện "Làm lại 3 câu sai".
    await act(async () => {
      lessonBtn('Bài nâng phiên bản câu hỏi').click();
    });
    await flushUi();
    expect(
      Array.from(container!.querySelectorAll('.today-lesson-open button'), (b) => b.textContent),
    ).toEqual(['Ôn 1 câu đến hạn', 'Làm lại 3 câu sai']);

    // 2. Ca câu bỏ trống khi Thi thử: unseen=0 nhưng IPC trả 2 -> HIỆN nút "Làm 2 câu mới", ẩn "Làm lại ... câu sai".
    await act(async () => {
      lessonBtn('Bài có câu bỏ trống khi Thi thử').click();
    });
    await flushUi();
    expect(
      Array.from(container!.querySelectorAll('.today-lesson-open button'), (b) => b.textContent),
    ).toEqual(['Làm 2 câu mới']);

    // 3. Đổi bài nhanh: mở bài 1 (đang tải -> giữ chỗ aria-busy), chuyển ngay sang bài 2, rồi bài 1 trả 99 muộn -> hủy kết quả cũ!
    phase = 'race-slow';
    await act(async () => {
      lessonBtn('Bài nâng phiên bản câu hỏi').click();
    });
    expect(container!.querySelector('.today-lesson-actions')?.getAttribute('aria-busy')).toBe('true');
    expect(container!.querySelector('.today-count-pending')?.textContent).toContain('Đang đếm');

    phase = 'race-fast';
    await act(async () => {
      lessonBtn('Bài có câu bỏ trống khi Thi thử').click();
    });
    await flushUi();
    expect(
      Array.from(container!.querySelectorAll('.today-lesson-open button'), (b) => b.textContent),
    ).toEqual(['Làm lại 1 câu sai', 'Làm 4 câu mới']);

    await act(async () => {
      resolveSlowDue({ matchedCount: 77, asOfEpochMs: 2 });
      resolveSlowIncorrect({ matchedCount: 99, asOfEpochMs: 2 });
      resolveSlowUnanswered({ matchedCount: 88, asOfEpochMs: 2 });
    });
    await flushUi();
    expect(
      Array.from(container!.querySelectorAll('.today-lesson-open button'), (b) => b.textContent),
    ).toEqual(['Làm lại 1 câu sai', 'Làm 4 câu mới']);

    // 4. Đếm lỗi: cả 3 nút giữ nhãn không ghi số và bấm chạy với questionLimit: null.
    phase = 'error';
    await act(async () => {
      lessonBtn('Bài nâng phiên bản câu hỏi').click();
    });
    await flushUi();
    const fallbackButtons = Array.from(
      container!.querySelectorAll<HTMLButtonElement>('.today-lesson-open button'),
    );
    expect(fallbackButtons.map((b) => b.textContent)).toEqual([
      'Ôn câu đến hạn',
      'Làm lại câu sai',
      'Làm câu mới',
    ]);
    await act(async () => {
      fallbackButtons[0].click();
      fallbackButtons[1].click();
    });
    expect(onStartLesson).toHaveBeenCalledWith({
      moduleExternalId: 'mod-airway',
      lessonExternalId: 'les-upgraded',
      pool: 'dueSrs',
      questionLimit: null,
    });
    expect(onStartLesson).toHaveBeenCalledWith({
      moduleExternalId: 'mod-airway',
      lessonExternalId: 'les-upgraded',
      pool: 'incorrect',
      questionLimit: null,
    });
  });

  it('Major-2: khóa trần 60 câu cho phiên nhanh và an toàn với mọi đầu vào biên', async () => {
    expect(QUICK_STUDY_MAX_QUESTIONS).toBe(60);
    expect(clampQuickStudyCount(NaN)).toBe(0);
    expect(clampQuickStudyCount(Infinity)).toBe(0);
    expect(clampQuickStudyCount(-Infinity)).toBe(0);
    expect(clampQuickStudyCount(0)).toBe(0);
    expect(clampQuickStudyCount(-5)).toBe(0);
    expect(clampQuickStudyCount(0.9)).toBe(0);
    expect(clampQuickStudyCount(5e9)).toBe(60);
    expect(clampQuickStudyCount(5e9, 12)).toBe(12);
    expect(computeTimeFitCount(20, 1000, 6741)).toBe(60);
    expect(computeTimeFitPlan(20, 1000, 6741)).toMatchObject({
      count: 60,
      cappedByLimit: true,
      cappedByPool: false,
    });
    expect(computeTimeFitPlan(20, 60_000, 5)).toMatchObject({
      count: 5,
      cappedByLimit: false,
      cappedByPool: true,
    });

    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    snap.mastery.totalActive = 6741;
    snap.queue.qbankDueCount = 80;
    snap.tutorPace = { medianFocusMs: 1000, sampleSize: 40 };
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
        />,
      );
    });
    await flushUi();
    const fitCard = container!.querySelector('[data-testid="dashboard-quick-study"]')!;
    expect(fitCard.textContent).toContain('60 câu đến hạn, tối đa 60 câu mỗi phiên nhanh');
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-time-fit-start"]')!.click();
    });
    expect(onQuickStudy).toHaveBeenCalledExactlyOnceWith(60);
  });

  it('Major-3: đang có phiên Thi thử đổi Hero sang Bài thi đang dở, không lặp phiên thi ở Học tiếp, bỏ dòng lý do lặp nhưng khóa và gắn aria-describedby cho mọi nút', async () => {
    const snap = makePopulatedSnapshot();
    // Phiên Gia sư mới hơn phiên Thi thử; chỉ phiên thi hiện ở Hero và không lặp trong Học tiếp.
    snap.resumableSessions = [
      { ...snap.resumableSessions[0], id: 'tutor-newer', updatedAtUtc: '2026-12-10T09:30:00Z' },
      {
        ...snap.resumableSessions[1],
        id: 'exam-active',
        answeredCount: 6,
        totalItems: 20,
        remainingMs: 720_000,
        updatedAtUtc: '2026-12-10T08:00:00Z',
      },
    ];
    snap.modules[0].attemptsTotal = 18;
    snap.modules[0].attemptsCorrect = 6;
    snap.modules[0].accuracyPercent = 33.33;
    snap.lessons = [
      {
        externalId: 'les-1',
        moduleExternalId: 'mod-airway',
        name: 'Bài đường thở',
        orderIndex: 1,
        totalQuestions: 10,
        mastered: 1,
        learning: 2,
        needsReview: 2,
        unseen: 5,
        dueSrsCount: 2,
      },
    ];
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);
    const onResumeSession = vi.fn();
    const onOpenModule = vi.fn();
    const onStartLesson = vi.fn();
    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={onResumeSession}
          onOpenModule={onOpenModule}
          onStartLesson={onStartLesson}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenOsce={vi.fn()}
          onQuickStudy={vi.fn()}
        />,
      );
    });
    await flushUi();

    // Hero đổi sang việc thật sự làm được: Bài thi đang dở + 1 nút chính Tiếp tục thi + 1 câu ngắn.
    expect(container!.querySelector('.today-heading')?.textContent).toBe('Bài thi đang dở');
    expect(container!.querySelector('.today-lede')?.textContent).toBe('Đã làm 6/20 câu, còn 12 phút.');
    expect(container!.querySelectorAll('.today-acts button')).toHaveLength(1);
    const resumeExamBtn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-resume-exam"]')!;
    expect(resumeExamBtn.textContent?.trim()).toBe('Tiếp tục thi');
    expect(resumeExamBtn.className).toContain('ash-btn');
    expect(resumeExamBtn.dataset.variant).toBe('primary');
    expect(resumeExamBtn.disabled).toBe(false);
    expect(container!.querySelector('[data-testid="dash-cta-mcq-due"]')).toBeNull();
    expect(container!.querySelector('[data-testid="dash-cta-flashcards-due"]')).toBeNull();
    expect(container!.querySelector('.today-acts .studio-trigger')).toBeNull();
    expect(container!.querySelector('.today-lock-banner')).toBeNull();

    const lockNote = container!.querySelector('#today-exam-lock-note[role="status"]')!;
    expect(lockNote.textContent).toBe('Các mục khác mở lại sau khi bạn nộp bài.');

    await act(async () => {
      resumeExamBtn.click();
    });
    expect(onResumeSession).toHaveBeenCalledExactlyOnceWith('exam-active');

    // Phiên thi KHÔNG lặp lại ở Học tiếp; chỉ còn phiên Gia sư và bị khóa với aria-describedby.
    const continueCol = container!.querySelector('.today-next')!;
    expect(continueCol.textContent).not.toContain('Thi thử Hồi sức');
    expect(continueCol.textContent).not.toMatch(/tạm khóa|khóa OSCE|khóa phiên/i);
    const sessionButtons = Array.from(
      continueCol.querySelectorAll<HTMLButtonElement>('.resumable-card > button'),
    );
    expect(sessionButtons).toHaveLength(1);
    expect(sessionButtons[0].disabled).toBe(true);
    expect(sessionButtons[0].getAttribute('aria-describedby')).toBe('today-exam-lock-note');
    expect(sessionButtons[0].getAttribute('aria-label')).toContain('Ôn đường thở khó');

    // Sách PDF, OSCE, TimeFit giữ dòng thông tin thật, không lặp lý do, nút bị khóa có aria-describedby.
    const bookRow = Array.from(continueCol.querySelectorAll('.today-next-row')).find((row) =>
      row.textContent?.includes('Morgan & Mikhail'),
    )!;
    expect(bookRow.textContent).toContain('Trang 5/120');
    const bookBtn = bookRow.querySelector<HTMLButtonElement>('button')!;
    expect(bookBtn.disabled).toBe(true);
    expect(bookBtn.getAttribute('aria-describedby')).toBe('today-exam-lock-note');

    const osceBtn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-osce"]')!;
    expect(osceBtn.disabled).toBe(true);
    expect(osceBtn.getAttribute('aria-describedby')).toBe('today-exam-lock-note');

    const fitBtn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-quick-study-5"]')!;
    expect(fitBtn.disabled).toBe(true);
    expect(fitBtn.getAttribute('aria-describedby')).toBe('today-exam-lock-note');

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-airway"]')!.click();
    });
    const modBtn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-module-mod-airway"]')!;
    expect(modBtn.disabled).toBe(true);
    expect(modBtn.getAttribute('aria-describedby')).toBe('today-exam-lock-note');

    // Mở bài học và khối Cần xem lại: không có dòng lý do lặp, mọi nút bị khóa với aria-describedby.
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.today-lesson-btn')!.click();
    });
    await flushUi();
    expect(container!.querySelector('.today-lesson-open')?.textContent).not.toContain('Đang Thi thử');
    for (const btn of container!.querySelectorAll<HTMLButtonElement>('.today-lesson-open button')) {
      expect(btn.disabled).toBe(true);
      expect(btn.getAttribute('aria-describedby')).toBe('today-exam-lock-note');
    }
    const weakBtn = container!.querySelector<HTMLButtonElement>('[aria-label="Cần xem lại"] button')!;
    expect(weakBtn.disabled).toBe(true);
    expect(weakBtn.getAttribute('aria-describedby')).toBe('today-exam-lock-note');

    // Nếu phiên thi là phiên duy nhất, khối .dash-sessions không xuất hiện trong Học tiếp.
    const examOnlySnap = makePopulatedSnapshot();
    examOnlySnap.resumableSessions = [snap.resumableSessions[1]];
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(examOnlySnap);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới Hôm nay"]')!.click();
    });
    await flushUi();
    expect(container!.querySelector('.dash-sessions')).toBeNull();
    expect(container!.querySelector('[data-testid="dash-cta-resume-exam"]')).not.toBeNull();
  });

  it('Major-4 & Minor-3: giữ scrollTop, tab, học phần và fitMinutes khi rời màn và quay lại (không bị clobber về 0 khi đang tải)', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    snap.tutorPace = { medianFocusMs: 75_000, sampleSize: 30 };
    const persistedStateRef: { current: DashboardUiState | null } = { current: null };

    await act(async () => {
      root!.unmount();
    });
    const stage = document.createElement('div');
    stage.className = 'main-stage';
    container!.appendChild(stage);
    root = createRoot(stage);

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
          persistedStateRef={persistedStateRef}
        />,
      );
    });
    await flushUi();

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-time-fit-20"]')!.click();
      stage.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-pharma"]')!.click();
    });
    stage.scrollTop = 420;
    await act(async () => {
      stage.dispatchEvent(new Event('scroll'));
    });
    expect(persistedStateRef.current).toMatchObject({
      moduleId: 'mod-pharma',
      fitMinutes: 20,
      scrollTop: 420,
    });

    // Giả lập DOM màn mới ngắn hơn kéo stage.scrollTop = 0 trước khi cleanup chạy.
    stage.scrollTop = 0;
    await act(async () => {
      root!.render(null);
    });
    expect(persistedStateRef.current?.scrollTop).toBe(420);

    // Quay lại màn: trong khi snapshot chưa về, sự kiện scroll ở 0 không được ghi đè scrollTop đã lưu.
    let resolveReturn!: (data: DashboardSnapshot) => void;
    vi.mocked(ashApi.dashboardGetSnapshot).mockImplementationOnce(
      () => new Promise((resolve) => { resolveReturn = resolve; }),
    );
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
          persistedStateRef={persistedStateRef}
        />,
      );
    });
    stage.scrollTop = 0;
    await act(async () => {
      stage.dispatchEvent(new Event('scroll'));
    });
    expect(persistedStateRef.current?.scrollTop).toBe(420);

    await act(async () => {
      resolveReturn(snap);
    });
    await flushUi();
    expect(stage.scrollTop).toBe(420);
    expect(stage.querySelector('[data-testid="dash-module-mod-pharma"]')).not.toBeNull();
    expect(stage.querySelector<HTMLButtonElement>('[data-testid="dash-time-fit-20"]')!.getAttribute('aria-checked')).toBe('true');
  });

  it('Minor-1, Minor-2 & Minor-3: lọc đủ 3 trạng thái, giữ học phần không bài khi lọc/tìm, ẩn sắp xếp khi không có bài, đổi học phần gửi đúng ID, nút Luyện Kết quả hoạt động và đồng bộ tiêu đề h2', async () => {
    expect(normalizeViSearch('  Đặt Nội Khí Quản  ')).toBe('dat noi khi quan');

    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    snap.modules[0].attemptsTotal = 15;
    snap.modules[0].attemptsCorrect = 5;
    snap.modules[0].accuracyPercent = 33.33;
    snap.modules[1].dueSrsCount = 4;
    snap.modules[1].totalQuestions = 25;
    snap.modules[1].attemptsTotal = 12;
    snap.modules[1].attemptsCorrect = 9;
    snap.modules[1].accuracyPercent = 75.0;
    // Học phần 1 có 3 bài ở 3 trạng thái khác nhau; Học phần 2 KHÔNG có danh sách bài (lessons=[]).
    snap.lessons = [
      {
        externalId: 'les-due',
        moduleExternalId: 'mod-airway',
        name: 'Bài đến hạn',
        orderIndex: 1,
        totalQuestions: 10,
        mastered: 2,
        learning: 2,
        needsReview: 1,
        unseen: 5,
        dueSrsCount: 3,
      },
      {
        externalId: 'les-on',
        moduleExternalId: 'mod-airway',
        name: 'Bài đang học',
        orderIndex: 2,
        totalQuestions: 8,
        mastered: 1,
        learning: 2,
        needsReview: 0,
        unseen: 5,
        dueSrsCount: 0,
      },
      {
        externalId: 'les-new',
        moduleExternalId: 'mod-airway',
        name: 'Bài chưa học',
        orderIndex: 3,
        totalQuestions: 7,
        mastered: 0,
        learning: 0,
        needsReview: 0,
        unseen: 7,
        dueSrsCount: 0,
      },
    ];
    const onOpenModule = vi.fn();
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);
    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={onOpenModule}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );
    });
    await flushUi();

    // Minor-2d: toàn bộ tiêu đề cấp 1 trong các khối Bento Dự báo, Nhịp học tập và Kết quả đều là h2 (không lẫn h3).
    expect(container!.querySelectorAll('.today-bento-forecast h3, .today-bento-heatmap h3, .today-bento-results h3')).toHaveLength(0);
    expect(container!.querySelectorAll('.today-bento-forecast h2, .today-bento-heatmap h2').length).toBeGreaterThanOrEqual(3);
    expect(container!.querySelectorAll('.today-bento-results h2').length).toBeGreaterThanOrEqual(3);

    // Minor-3 ca phá #1: kiểm tra cả 3 bộ lọc trạng thái due / on / new xuyên học phần.
    const filterSelect = container!.querySelector<HTMLSelectElement>('select[aria-label="Lọc bài"]')!;
    const lessonNames = () =>
      Array.from(container!.querySelectorAll('.today-lesson-label'), (el) => el.textContent);

    await act(async () => {
      filterSelect.value = 'due';
      filterSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(lessonNames()).toEqual(['Bài đến hạn']);
    // Minor-1: Học phần 2 không có bài nhưng dueSrsCount=4 vẫn KHÔNG bị ẩn khi lọc 'due'!
    expect(container!.querySelector('.today-modonly-card')?.textContent).toContain('Dược lý thuốc mê tĩnh mạch');

    await act(async () => {
      filterSelect.value = 'on';
      filterSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(lessonNames()).toEqual(['Bài đến hạn', 'Bài đang học']);

    await act(async () => {
      filterSelect.value = 'new';
      filterSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(lessonNames()).toEqual(['Bài chưa học']);

    await act(async () => {
      filterSelect.value = 'all';
      filterSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });

    // Minor-3 ca phá #6 & #7: mở Học phần 2 (không có bài) hiện .today-module-summary và gửi đúng 'mod-pharma'.
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-pharma"]')!.click();
    });
    expect(container!.querySelector('.today-module-summary')?.textContent).toContain('Chưa có dữ liệu phân tách theo từng bài');
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-module-mod-pharma"]')!.click();
    });
    expect(onOpenModule).toHaveBeenCalledWith('mod-pharma');

    // Minor-3 ca phá #3: bấm "Luyện" trong khối Bento Kết quả -> "Cần xem lại" gọi onOpenModule đúng học phần yếu nhất.
    const weakButtons = Array.from(
      container!.querySelectorAll<HTMLButtonElement>('[aria-label="Cần xem lại"] button'),
    );
    expect(weakButtons[0].getAttribute('aria-label')).toBe('Luyện Kiểm soát đường thở');
    await act(async () => {
      weakButtons[0].click();
    });
    expect(onOpenModule).toHaveBeenLastCalledWith('mod-airway');

    // Minor-1: khi toàn bộ kho không có danh sách bài (lessons=[]), ẩn select "Sắp xếp bài".
    const noLessonSnap = makePopulatedSnapshot();
    noLessonSnap.resumableSessions = [];
    noLessonSnap.lessons = [];
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(noLessonSnap);
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới Hôm nay"]')!.click();
    });
    expect(container!.querySelector('select[aria-label="Sắp xếp bài"]')).toBeNull();
  });

  it('Minor-3 ca phá #5: tự tải lại khi qua ngày mới (30s) và khi cửa sổ hiện lại (visibilitychange)', async () => {
    vi.useFakeTimers();
    const hiddenDesc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    let isHidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => isHidden });
    try {
      vi.setSystemTime(new Date(2026, 11, 22, 23, 59, 45));
      const snap = makePopulatedSnapshot();
      snap.resumableSessions = [];
      const load = vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValue(snap);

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
      const initialDate = container!.querySelector('.today-date')?.textContent;
      expect(load).toHaveBeenCalledTimes(1);

      // Qua nửa đêm sang ngày 23/12 -> bộ đếm 30s tự gọi lại snapshot và cập nhật dateLabel.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(load).toHaveBeenCalledTimes(2);
      expect(container!.querySelector('.today-date')?.textContent).not.toBe(initialDate);

      // Khi document.hidden = true: visibilitychange không gọi lại.
      isHidden = true;
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(load).toHaveBeenCalledTimes(2);

      // Khi document.hidden = false trở lại: visibilitychange tự tải lại.
      isHidden = false;
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(load).toHaveBeenCalledTimes(3);
    } finally {
      if (hiddenDesc) {
        Object.defineProperty(Document.prototype, 'hidden', hiddenDesc);
      } else {
        delete (document as unknown as { hidden?: boolean }).hidden;
      }
      vi.useRealTimers();
    }
  });

  it('xử lý dữ liệu lớn: 12 học phần, 40 bài trong một học phần với tên dài 120 ký tự', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    const modules = Array.from({ length: 12 }, (_, idx) => ({
      externalId: `mod-${idx + 1}`,
      code: idx + 1,
      name: `Học phần chuyên sâu số ${idx + 1} về Gây mê Hồi sức`,
      orderIndex: idx + 1,
      totalQuestions: idx === 0 ? 400 : 20,
      mastered: idx === 0 ? 80 : 4,
      learning: idx === 0 ? 60 : 4,
      needsReview: idx === 0 ? 40 : 2,
      unseen: idx === 0 ? 220 : 10,
      dueSrsCount: idx === 0 ? 20 : 1,
      attemptsCorrect: 12,
      attemptsTotal: 20,
      accuracyPercent: 60,
    }));
    const longBase =
      'Đánh giá đường thở khó, dự phòng trào ngược dạ dày và chiến lược đặt nội khí quản chuỗi nhanh cho bệnh nhân nguy cơ cao ';
    const lessons = Array.from({ length: 40 }, (_, idx) => {
      const suffix = `#${String(idx + 1).padStart(2, '0')}`;
      const name = `${longBase.slice(0, 120 - suffix.length)}${suffix}`;
      return {
        externalId: `les-1-${idx + 1}`,
        moduleExternalId: 'mod-1',
        name,
        orderIndex: idx + 1,
        totalQuestions: 10,
        mastered: idx % 4,
        learning: 2,
        needsReview: idx % 2,
        unseen: 10 - (idx % 4) - 2 - (idx % 2),
        dueSrsCount: idx % 2 === 0 ? 1 : 0,
      };
    });
    expect(lessons[0].name).toHaveLength(120);
    snap.modules = modules;
    snap.lessons = lessons;
    snap.mastery.totalActive = 620;
    snap.queue.qbankTotalCount = 620;
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);

    await act(async () => {
      root!.render(
        <DashboardView
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onStartLesson={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
        />,
      );
    });
    await flushUi();

    // Mặc định hiển thị lưới 12 thẻ học phần đóng gọn (0 dòng bài học xổ sẵn trên mặt tiền)
    expect(container!.querySelectorAll('[data-testid^="dash-mod-card-"]')).toHaveLength(12);
    expect(container!.querySelectorAll('#dash-panel-mod .today-lesson-card')).toHaveLength(0);

    // Chạm mở thẻ học phần 1 -> mở Sheet chứa đủ 40 dòng bài học 2 tầng rộng 100%
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-1"]')!.click();
    });
    expect(container!.querySelectorAll('#dash-panel-mod .today-lesson-card')).toHaveLength(40);
    expect(container!.querySelector('.today-lesson-label')?.textContent).toHaveLength(120);

    // Tìm bài #40 không dấu
    const input = container!.querySelector<HTMLInputElement>('input[aria-label="Tìm bài"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '#40');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container!.querySelectorAll('#dash-panel-mod .today-lesson-card')).toHaveLength(1);
    expect(container!.querySelector('.today-lesson-label')?.textContent).toContain('#40');
  });

  it('Minor-2 (M8): làm tròn lên số phút còn lại của bài thi (30 giây vẫn báo còn 1 phút, không báo 0 phút)', async () => {
    expect(formatRemainingMinutesVi(30_000)).toBe('còn 1 phút');
    expect(formatRemainingMinutesVi(1)).toBe('còn 1 phút');
    expect(formatRemainingMinutesVi(60_000)).toBe('còn 1 phút');
    expect(formatRemainingMinutesVi(60_001)).toBe('còn 2 phút');
    expect(formatRemainingMinutesVi(0)).toBe('còn 0 phút');
    expect(formatRemainingMinutesVi(-5_000)).toBe('còn 0 phút');

    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [
      {
        ...snap.resumableSessions[1],
        id: 'exam-30s',
        mode: 'exam',
        status: 'inProgress',
        answeredCount: 19,
        totalItems: 20,
        remainingMs: 30_000,
      },
    ];
    await renderDashboard(snap);
    expect(container!.querySelector('.today-lede')?.textContent).toBe('Đã làm 19/20 câu, còn 1 phút.');
  });

  it('Minor-2 (M2): LessonPoolActions cùng instance xóa nút cũ ngay khi đổi bài (state.key) và hủy phản hồi muộn (cancelled)', async () => {
    const lessonA = {
      externalId: 'les-a',
      moduleExternalId: 'mod-airway',
      name: 'Bài A',
      orderIndex: 1,
      totalQuestions: 10,
      mastered: 1,
      learning: 2,
      needsReview: 3,
      unseen: 4,
      dueSrsCount: 2,
    };
    const lessonB = {
      externalId: 'les-b',
      moduleExternalId: 'mod-airway',
      name: 'Bài B',
      orderIndex: 2,
      totalQuestions: 8,
      mastered: 0,
      learning: 1,
      needsReview: 1,
      unseen: 6,
      dueSrsCount: 1,
    };

    const resolversA: Array<(v: { matchedCount: number; asOfEpochMs: number }) => void> = [];
    const resolversB: Array<(v: { matchedCount: number; asOfEpochMs: number }) => void> = [];
    let slowMode = false;

    vi.mocked(ashApi.qbankCountMatchingQuestions).mockImplementation(async ({ pool, lessonExternalIds }) => {
      const id = lessonExternalIds?.[0];
      if (!slowMode && id === 'les-a') {
        return { matchedCount: pool === 'dueSrs' ? 2 : pool === 'incorrect' ? 3 : 4, asOfEpochMs: 1 };
      }
      if (slowMode && id === 'les-a') {
        return new Promise((resolve) => {
          resolversA.push(resolve);
        });
      }
      if (!slowMode && id === 'les-b') {
        return new Promise((resolve) => {
          resolversB.push(resolve);
        });
      }
      return { matchedCount: 1, asOfEpochMs: 2 };
    });

    const onStartLesson = vi.fn();
    await act(async () => {
      root!.render(
        <LessonPoolActions lesson={lessonA} quickStudyLocked={false} onStartLesson={onStartLesson} />,
      );
    });
    await flushUi();
    expect(Array.from(container!.querySelectorAll('button'), (b) => b.textContent)).toEqual([
      'Ôn 2 câu đến hạn',
      'Làm lại 3 câu sai',
      'Làm 4 câu mới',
    ]);

    // 1. Đổi sang Bài B trên CÙNG instance (không đổi key) khi Bài B chưa resolve:
    // Phải chuyển sang trạng thái đang đếm ngay, không giữ nút cũ của Bài A (bắt lỗi xóa state.key).
    await act(async () => {
      root!.render(
        <LessonPoolActions lesson={lessonB} quickStudyLocked={false} onStartLesson={onStartLesson} />,
      );
    });
    expect(container!.querySelector('.today-lesson-actions')?.getAttribute('aria-busy')).toBe('true');
    expect(container!.querySelectorAll('button')).toHaveLength(0);

    // 2. Chuyển sang Bài A (treo chậm), rồi chuyển ngay sang Bài B (resolve 1/1/1),
    // sau đó mới cho Bài A trả 99 -> kết quả muộn của Bài A phải bị hủy (bắt lỗi xóa cancelled).
    slowMode = true;
    await act(async () => {
      root!.render(
        <LessonPoolActions lesson={lessonA} quickStudyLocked={false} onStartLesson={onStartLesson} />,
      );
    });
    expect(resolversA).toHaveLength(3);

    await act(async () => {
      root!.render(
        <LessonPoolActions lesson={lessonB} quickStudyLocked={false} onStartLesson={onStartLesson} />,
      );
    });
    await flushUi();
    expect(Array.from(container!.querySelectorAll('button'), (b) => b.textContent)).toEqual([
      'Ôn 1 câu đến hạn',
      'Làm lại 1 câu sai',
      'Làm 1 câu mới',
    ]);

    await act(async () => {
      for (const resolve of resolversA) {
        resolve({ matchedCount: 99, asOfEpochMs: 3 });
      }
      for (const resolve of resolversB) {
        resolve({ matchedCount: 88, asOfEpochMs: 3 });
      }
    });
    await flushUi();
    expect(Array.from(container!.querySelectorAll('button'), (b) => b.textContent)).toEqual([
      'Ôn 1 câu đến hạn',
      'Làm lại 1 câu sai',
      'Làm 1 câu mới',
    ]);
  });

  it('refreshSeq làm mới Hôm nay và đếm lại bài đang mở mà không mất tab hay vị trí cuộn', async () => {
    const stage = document.createElement('div');
    stage.className = 'main-stage';
    container!.appendChild(stage);
    const stageRoot = createRoot(stage);

    const snap1 = makePopulatedSnapshot();
    snap1.resumableSessions = [];
    snap1.queue.qbankDueCount = 4;
    snap1.queue.flashcardDueCount = 2;
    snap1.queue.totalDueCount = 6;
    const snap2 = makePopulatedSnapshot();
    snap2.resumableSessions = [];
    snap2.queue.qbankDueCount = 4;
    snap2.queue.flashcardDueCount = 3;
    snap2.queue.totalDueCount = 7;

    vi.mocked(ashApi.dashboardGetSnapshot)
      .mockResolvedValueOnce(snap1)
      .mockResolvedValueOnce(snap2);

    try {
      await act(async () => {
        stageRoot.render(
          <DashboardView
            refreshSeq={0}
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

      // Mở Sheet học phần mod-airway và cuộn xuống 180px.
      await act(async () => {
        stage.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-airway"]')!.click();
      });
      stage.scrollTop = 180;
      stage.dispatchEvent(new Event('scroll'));

      // Tăng refreshSeq -> tải lại dữ liệu nhưng giữ nguyên Sheet học phần đang mở và scrollTop=180.
      await act(async () => {
        stageRoot.render(
          <DashboardView
            refreshSeq={1}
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

      expect(stage.querySelector('.today-heading')?.textContent).toBe('7 mục cần ôn');
      expect(stage.querySelector('[data-testid="dash-module-mod-airway"]')).not.toBeNull();
      expect(stage.scrollTop).toBe(180);
    } finally {
      await act(async () => {
        stageRoot.unmount();
      });
    }
  });

  it('RM-16d4 (#220) · Hôm nay dùng .ash-btn, 0 lớp nút cũ ngoài DashboardCharts/Studio, <= 1 nút primary và không dùng md:min-h-* đè cảm ứng', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [
      snap.resumableSessions[0],
      {
        ...snap.resumableSessions[0],
        id: 'sess-second',
        title: 'Phiên ôn phụ',
        updatedAtUtc: '2026-12-21T08:00:00Z',
      },
    ];
    snap.modules[0] = {
      ...snap.modules[0],
      attemptsCorrect: 4,
      attemptsTotal: 15,
      accuracyPercent: (100 * 4) / 15,
    };
    snap.lessons = [
      {
        externalId: 'les-1',
        moduleExternalId: 'mod-airway',
        name: 'Đặt nội khí quản khó',
        orderIndex: 1,
        totalQuestions: 20,
        mastered: 5,
        learning: 5,
        needsReview: 5,
        unseen: 5,
        dueSrsCount: 3,
      },
    ];
    vi.mocked(ashApi.qbankCountMatchingQuestions).mockResolvedValue({ matchedCount: 3, asOfEpochMs: 1 });
    await renderDashboard(snap);

    const assertCleanDashboard = (label: string) => {
      const page = container!.querySelector<HTMLElement>('.today-page')!;
      // Loại trừ phạm vi của worker khác (Studio trigger và DashboardCharts).
      const inScopeButtons = Array.from(page.querySelectorAll<HTMLButtonElement>('button')).filter(
        (btn) => !btn.closest('.studio-dialog, .dash-forecast, .dash-heatmap, .today-trend-wrap') && !btn.classList.contains('studio-trigger'),
      );
      for (const btn of inScopeButtons) {
        expect(btn.className, `${label}: còn lớp nút cũ trên ${btn.textContent}`).not.toMatch(
          /\b(?:primary-btn|secondary-btn|ghost-btn|icon-btn|segmented-btn)\b/,
        );
        expect(btn.className, `${label}: còn disabled:opacity-*`).not.toMatch(/\bdisabled:opacity-/);
        if (btn.classList.contains('ash-btn')) {
          expect(btn.getAttribute('data-size'), `${label}: không dùng data-size="lg" làm phình bề rộng CTA trên ${btn.textContent}`).not.toBe('lg');
        }
      }
      const inScopeAshButtons = inScopeButtons.filter((btn) => btn.classList.contains('ash-btn'));
      for (const el of inScopeAshButtons) {
        expect(el.className, `${label}: nút .ash-btn không dùng md:min-h-* / md:h-* trên ${el.textContent}`).not.toMatch(
          /(?:^|\s)(?:sm|md|lg|xl|2xl):(?:min-)?[hw]-(?:\d+(?:\.\d+)?|\[[^\]]+\])(?=\s|$)/,
        );
      }
      const moreLink = page.querySelector<HTMLButtonElement>('.today-more-link');
      if (moreLink) {
        expect(moreLink.className).toContain('min-h-touch');
        expect(moreLink.className).toContain('md:min-h-0');
      }
      for (const el of Array.from(
        page.querySelectorAll<HTMLElement>('.today-input, .today-select, .today-mod-card, .today-lesson-btn, .today-lesson-actions, .today-count-pending'),
      )) {
        expect(el.className, `${label}: giữ min-h-touch cho ${el.className}`).toContain('min-h-touch');
        expect(el.className, `${label}: không khóa md:min-h-11 làm đè 48dp trên tablet cảm ứng ngang cho ${el.className}`).not.toContain('md:min-h-11');
      }
      expect(page.querySelectorAll('.ash-btn[data-variant="primary"]').length).toBeLessThanOrEqual(1);
    };

    const todayModulesSheet = parseCss(readSourceCss('src/features/dashboard/todayModules.css'));
    const expectedTodayTouchSelector =
      ':where(.today-input, .today-select, .today-mod-card, .today-lesson-btn, .today-lesson-actions, .today-count-pending)';
    const matchedTodayTouchMinHeights: string[] = [];
    todayModulesSheet.walkRules((rule) => {
      if (rule.parent?.type === 'atrule' && rule.parent.name === 'layer') return;
      if (rule.selector.replace(/\s+/g, ' ').trim() !== expectedTodayTouchSelector) return;
      rule.walkDecls('min-height', (decl) => {
        matchedTodayTouchMinHeights.push(decl.value.trim());
      });
    });
    expect(matchedTodayTouchMinHeights).toContain('max(2.75rem, var(--control-min))');

    assertCleanDashboard('Lưới Học phần mặc định');

    // Mở Sheet học phần, danh sách phiên phụ và chi tiết bài học
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-airway"]')?.click();
      container!.querySelector<HTMLButtonElement>('.today-more-link')?.click();
    });
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.today-lesson-btn')?.click();
    });
    await flushUi();
    assertCleanDashboard('Mở Sheet học phần, phiên phụ và chi tiết bài');
  });

  it('RM-17d · Hôm nay giữ phân cấp hero/h2/h3 rõ ràng trên lưới Bento và Sheet Học phần', async () => {
    const snap = makePopulatedSnapshot();
    await renderDashboard(snap);

    const hero = container!.querySelector<HTMLHeadingElement>('h1.today-heading')!;
    const continueTitle = container!.querySelector<HTMLHeadingElement>('h2.today-col-title')!;
    const planTitles = Array.from(
      container!.querySelectorAll<HTMLHeadingElement>('.today-bento-forecast h2.panel-title, .today-bento-heatmap h2.panel-title'),
    );
    const resHeadings = Array.from(
      container!.querySelectorAll<HTMLHeadingElement>('.today-bento-results h2.today-panel-heading'),
    );

    expect(hero.classList.contains('text-display')).toBe(true);
    expect(continueTitle.classList.contains('text-subhead')).toBe(true);
    expect(planTitles.length).toBeGreaterThanOrEqual(2);
    for (const h of planTitles) {
      expect(h.classList.contains('text-subhead')).toBe(true);
    }
    expect(resHeadings.length).toBe(2);
    for (const h of resHeadings) {
      expect(h.classList.contains('text-subhead')).toBe(true);
    }
    const rateFig = container!.querySelector<HTMLElement>('.today-bento-results .today-rate-figure');
    expect(rateFig?.classList.contains('text-headline')).toBe(true);

    // Mở Sheet học phần -> tiêu đề học phần dùng text-headline
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-airway"]')!.click();
    });
    const modHead = container!.querySelector<HTMLHeadingElement>('h3.today-modhead-title')!;
    expect(modHead.classList.contains('text-headline')).toBe(true);
  });

  it('#314 · ResumeSessions TutorTopic đi qua cổng thế hệ: không gọi studyGetSessionState sang kho mới khi commit và bỏ kết quả trễ', async () => {
    try {
      const snap = makePopulatedSnapshot();
      const baseTutor = {
        ...snap.resumableSessions[0],
        mode: 'tutor' as const,
        status: 'inProgress',
        currentItemOrdinal: 2,
      };
      snap.resumableSessions = [
        { ...baseTutor, id: 'tutor-primary', updatedAtUtc: '2026-12-10T09:00:00Z' },
        { ...baseTutor, id: 'tutor-secondary', updatedAtUtc: '2026-12-10T08:00:00Z' },
      ];
      vi.mocked(ashApi.studyGetSessionState).mockReset();
      await renderDashboard(snap);

      const guard = await beginStoreRestore();
      const more = container!.querySelector<HTMLButtonElement>('.dash-more-sessions')!;
      await act(async () => { more.click(); });
      expect(ashApi.studyGetSessionState).not.toHaveBeenCalled();
      await act(async () => {
        guard.commit();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(ashApi.studyGetSessionState).not.toHaveBeenCalled();

      // Đóng rồi mở lại sau khi đổi kho: lời gọi đang bay mà đổi kho tiếp -> bỏ kết quả trễ.
      let resolveTopic!: (dto: StudySessionStateDto) => void;
      vi.mocked(ashApi.studyGetSessionState).mockImplementationOnce(
        () => new Promise<StudySessionStateDto>((resolve) => { resolveTopic = resolve; }),
      );
      await act(async () => { more.click(); });
      await act(async () => { more.click(); });
      expect(ashApi.studyGetSessionState).toHaveBeenCalledTimes(1);
      invalidateStoreGeneration();
      await act(async () => {
        resolveTopic({
          session: { id: 'tutor-secondary' },
          activeItem: { itemOrdinal: 2, moduleName: 'Chuyên đề kho cũ trễ' },
        } as StudySessionStateDto);
        await Promise.resolve();
      });
      expect(container!.textContent).not.toContain('Chuyên đề kho cũ trễ');
    } finally {
      __resetStoreGenerationForTest();
    }
  });

  it('#521-1 & #521-2 · Lưới 14 Thẻ Học phần không còn <table> 4 cột (.today-table) hay .today-modlist, mở/đóng Sheet 2 tầng rộng 100% và tìm bài xuyên 14 học phần', async () => {
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    snap.modules = Array.from({ length: 14 }, (_, idx) => ({
      externalId: `mod-${idx + 1}`,
      code: idx + 1,
      name:
        idx === 0
          ? 'GMHS cơ sở'
          : idx === 2
            ? 'Dược lâm sàng trong GMHS'
            : `Học phần chuyên ngành ${idx + 1}`,
      orderIndex: idx + 1,
      totalQuestions: 50,
      mastered: 15,
      learning: 10,
      needsReview: 5,
      unseen: 20,
      dueSrsCount: idx === 0 ? 4 : 0,
      attemptsCorrect: 8,
      attemptsTotal: 10,
      accuracyPercent: 80,
    }));
    snap.lessons = [
      {
        externalId: 'les-pacu',
        moduleExternalId: 'mod-1',
        name: 'Các biến chứng thường gặp trong giai đoạn hồi tỉnh',
        orderIndex: 1,
        totalQuestions: 30,
        mastered: 10,
        learning: 6,
        needsReview: 3,
        unseen: 11,
        dueSrsCount: 4,
      },
      {
        externalId: 'les-abx',
        moduleExternalId: 'mod-1',
        name: 'Nguyên tắc kháng sinh dự phòng ngoại khoa',
        orderIndex: 2,
        totalQuestions: 20,
        mastered: 5,
        learning: 4,
        needsReview: 2,
        unseen: 9,
        dueSrsCount: 0,
      },
      {
        externalId: 'les-propofol',
        moduleExternalId: 'mod-3',
        name: 'Thuốc giãn cơ và hóa giải giãn cơ tồn dư giai đoạn hồi tỉnh',
        orderIndex: 1,
        totalQuestions: 50,
        mastered: 15,
        learning: 10,
        needsReview: 5,
        unseen: 20,
        dueSrsCount: 0,
      },
    ];
    await renderDashboard(snap);

    // 1. Mặc định: 0 <table>, 0 .today-table, 0 .today-modlist, render đủ 14 thẻ học phần đóng gọn.
    expect(container!.querySelector('table')).toBeNull();
    expect(container!.querySelector('.today-table')).toBeNull();
    expect(container!.querySelector('.today-modlist')).toBeNull();
    expect(container!.querySelectorAll('[data-testid^="dash-mod-card-"]')).toHaveLength(14);
    expect(container!.querySelector('[data-testid="dash-mod-sheet"]')).toBeNull();

    // 2. Chạm thẻ mod-1 mở Sheet Bài học 2 tầng rộng 100%, vẫn 0 <table>; bấm dash-mod-back đóng về lưới 14 thẻ.
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-card-mod-1"]')!.click();
    });
    expect(container!.querySelector('[data-testid="dash-mod-sheet"]')).not.toBeNull();
    expect(container!.querySelector('table')).toBeNull();
    expect(
      Array.from(container!.querySelectorAll('.today-lesson-label'), (el) => el.textContent),
    ).toEqual([
      'Các biến chứng thường gặp trong giai đoạn hồi tỉnh',
      'Nguyên tắc kháng sinh dự phòng ngoại khoa',
    ]);

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-mod-back"]')!.click();
    });
    expect(container!.querySelector('[data-testid="dash-mod-sheet"]')).toBeNull();
    expect(container!.querySelectorAll('[data-testid^="dash-mod-card-"]')).toHaveLength(14);

    // 3. Gõ từ khóa tiếng Việt vào "Tìm bài" khi đang ở lưới -> trả thẳng các dòng bài học 2 tầng xuyên 14 học phần kèm nhãn tên học phần.
    const searchInput = container!.querySelector<HTMLInputElement>('input[aria-label="Tìm bài"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        searchInput,
        'hoi tinh',
      );
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(container!.querySelector('[data-testid="dash-filter-results"]')).not.toBeNull();
    expect(container!.querySelector('table')).toBeNull();
    const matchedCards = Array.from(container!.querySelectorAll('#dash-panel-mod .today-lesson-card'));
    expect(matchedCards).toHaveLength(2);
    expect(matchedCards.map((c) => c.querySelector('.today-lesson-modtag')?.textContent)).toEqual([
      'GMHS cơ sở',
      'Dược lâm sàng trong GMHS',
    ]);

    // Xóa bộ lọc trả về đúng Lưới 14 Thẻ Học phần.
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="dash-filter-clear"]')!.click();
    });
    expect(container!.querySelectorAll('[data-testid^="dash-mod-card-"]')).toHaveLength(14);
  });

  it('#521-3 · Thẻ Đọc tiếp render ảnh bìa PDF thật qua buildPdfCoverUrl, tự chuyển sang fallback khi lỗi tải ảnh và khôi phục khi đổi sách', async () => {
    const snap1 = makePopulatedSnapshot();
    snap1.resumableSessions = [];
    snap1.recentBook = {
      bookId: 'atlas-us-nerve',
      title: 'Atlas Thủ thuật Nhắm đích Thần kinh dưới Siêu âm',
      authors: 'Paul Winston',
      pageIndex: 147,
      pageCount: 512,
      lastOpenedMs: 1_765_320_000_000,
    };
    const snap2 = {
      ...snap1,
      recentBook: {
        ...snap1.recentBook,
        bookId: 'miller-10e',
        title: 'Miller Anesthesia 10th Edition',
      },
    };
    vi.mocked(ashApi.dashboardGetSnapshot)
      .mockResolvedValueOnce(snap1)
      .mockResolvedValueOnce(snap2);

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

    const coverImg = container!.querySelector<HTMLImageElement>('[data-testid="dash-recent-book-cover"]');
    expect(coverImg).not.toBeNull();
    expect(coverImg!.getAttribute('src')).toBe('https://ashpdf.localhost/cover/atlas-us-nerve');
    expect(container!.querySelector('[data-testid="dash-recent-book-cover-fallback"]')).toBeNull();
    expect(container!.textContent).toContain('Trang 148/512 (29%)');

    // Khi ảnh bắn sự kiện error -> tự chuyển sang khung fallback icon BookOpen.
    await act(async () => {
      coverImg!.dispatchEvent(new Event('error'));
    });
    expect(container!.querySelector('[data-testid="dash-recent-book-cover"]')).toBeNull();
    expect(container!.querySelector('[data-testid="dash-recent-book-cover-fallback"]')).not.toBeNull();

    // Khi làm mới sang cuốn sách khác (bookId đổi) -> reset trạng thái lỗi và nạp ảnh bìa mới.
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[aria-label="Làm mới Hôm nay"]')!.click();
    });
    await flushUi();
    const nextCoverImg = container!.querySelector<HTMLImageElement>('[data-testid="dash-recent-book-cover"]');
    expect(nextCoverImg).not.toBeNull();
    expect(nextCoverImg!.getAttribute('src')).toBe('https://ashpdf.localhost/cover/miller-10e');
  });

  it('#521-4 · Day-0 Visual Telemetry (0 lượt trả lời): giữ nguyên mọi khung đồ họa <svg> thật trên DOM và giữ "—" cho 3 ô KPI 0/0', async () => {
    const dayZeroSnap = makeEmptySnapshot();
    dayZeroSnap.queue.qbankTotalCount = 2450;
    dayZeroSnap.mastery = {
      mastered: 0,
      learning: 0,
      needsReview: 0,
      unseen: 2450,
      totalActive: 2450,
    };
    dayZeroSnap.forecast7d = Array.from({ length: 7 }, (_, idx) => ({
      dayOffset: idx,
      dateYmd: `2026-12-${10 + idx}`,
      labelShort: idx === 0 ? 'Hôm nay' : `T${idx + 1}`,
      qbankDue: 0,
      flashcardDue: 0,
      totalDue: 0,
      isToday: idx === 0,
    }));
    await renderDashboard(dayZeroSnap);

    // Cả 5 đồ họa SVG thật luôn hiện diện trên DOM ngay ở trạng thái 0 lượt làm bài
    const ringSvg = container!.querySelector<SVGSVGElement>('svg[data-testid="today-queue-ring"]');
    const trendSvg = container!.querySelector<SVGSVGElement>('svg.today-trend-svg');
    const forecastSvgs = container!.querySelectorAll<SVGSVGElement>('svg.forecast-bar-svg');
    const masterySvg = container!.querySelector<SVGSVGElement>('svg.today-mastery-svg');
    const heatmapSvg = container!.querySelector<SVGSVGElement>('svg[aria-label^="Bản đồ nhiệt"]');

    expect(ringSvg).not.toBeNull();
    expect(ringSvg!.textContent).toContain('0');
    expect(ringSvg!.textContent).toContain('đến hạn');

    expect(trendSvg).not.toBeNull();
    expect(trendSvg!.querySelectorAll('line')).toHaveLength(3);
    expect(trendSvg!.querySelector('path')).toBeNull();

    expect(forecastSvgs).toHaveLength(7);
    expect(masterySvg).not.toBeNull();
    expect(heatmapSvg).not.toBeNull();

    // Truth-telling UI: KPI 0/0 bắt buộc hiển thị '—', tuyệt đối không bịa 0% hay số liệu giả
    expect(container!.querySelector('[data-testid="kpi-tutor-percent"]')?.textContent).toBe('—');
    expect(container!.querySelector('[data-testid="kpi-exam-percent"]')?.textContent).toBe('—');
    expect(container!.querySelector('[data-testid="kpi-fsrs-retention"]')?.textContent).toBe('—');
  });

  it('#529 · lối tắt 1 chạm Thẻ khó nhớ/Điểm yếu và Phản xạ 5 phút giữ đúng single primary & khóa khi Thi thử', async () => {
    let renderSeq = 0;
    const renderWith = async (snap: DashboardSnapshot, opts?: { isStrictExam?: boolean; onOpenQuickRecall?: () => void }) => {
      vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);
      await act(async () => {
        root!.render(
          <DashboardView
            key={`qr-529-${++renderSeq}`}
            onStartMcqDue={vi.fn()}
            onStartFlashcardsDue={vi.fn()}
            onOpenWorkbenchDefault={vi.fn()}
            onResumeSession={vi.fn()}
            onOpenModule={vi.fn()}
            onOpenBook={vi.fn()}
            onOpenSettings={vi.fn()}
            onOpenQuickRecall={opts?.onOpenQuickRecall}
            isStrictExam={opts?.isStrictExam}
          />,
        );
      });
      await flushUi();
    };

    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    snap.leechCardCount = 12;
    snap.weakQuestionCount = 8;
    const onOpenQuickRecall = vi.fn();
    await renderWith(snap, { onOpenQuickRecall });

    // Giữ duy nhất 1 nút data-variant="primary" trên màn Hôm nay
    expect(container!.querySelectorAll('button[data-variant="primary"]')).toHaveLength(1);
    const oneTapBtn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-one-tap-weak"]');
    expect(oneTapBtn).not.toBeNull();
    expect(oneTapBtn!.getAttribute('data-variant')).toBe('secondary');
    expect(oneTapBtn!.textContent).toBe('Ôn 10/12 thẻ khó nhớ');

    const qrBtn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-quick-recall"]');
    expect(qrBtn).not.toBeNull();
    expect(qrBtn!.textContent).toContain('Luyện 5 phút');
    expect(qrBtn!.disabled).toBe(false);
    expect(container!.querySelector('[data-testid="dashboard-quick-recall-card"]')?.textContent).toContain(
      '21 thuốc ISO 26825 · 20 thang điểm & công thức',
    );

    // Click nút 1 chạm mở ngay khung Studio (stub __TAURI_INTERNALS__ tạm thời để tránh unhandled rejection)
    const g = globalThis as { __TAURI_INTERNALS__?: { invoke: (cmd: string) => Promise<unknown> } };
    const prevInternals = g.__TAURI_INTERNALS__;
    g.__TAURI_INTERNALS__ = {
      invoke: async (cmd: string) =>
        cmd === 'studio_report'
          ? { asOf: 1, total: 0, samples: 0, underSampled: 0, skipped: 0, topics: {}, lessons: {}, rows: [] }
          : null,
    };
    try {
      await act(async () => {
        oneTapBtn!.click();
      });
      await flushUi();
      expect(container!.querySelector('.studio-dialog .studio-pane')).not.toBeNull();
    } finally {
      if (prevInternals === undefined) delete g.__TAURI_INTERNALS__;
      else g.__TAURI_INTERNALS__ = prevInternals;
    }

    // Fallback sang câu điểm yếu khi leechCardCount = 0 (cả <= 10 và > 10)
    const weakOnlySnap = makePopulatedSnapshot();
    weakOnlySnap.resumableSessions = [];
    weakOnlySnap.leechCardCount = 0;
    weakOnlySnap.weakQuestionCount = 4;
    await renderWith(weakOnlySnap, { onOpenQuickRecall });
    expect(container!.querySelector('[data-testid="dash-cta-one-tap-weak"]')?.textContent).toBe('Ôn 4 câu điểm yếu');

    const weakOverTenSnap = makePopulatedSnapshot();
    weakOverTenSnap.resumableSessions = [];
    weakOverTenSnap.leechCardCount = 0;
    weakOverTenSnap.weakQuestionCount = 14;
    await renderWith(weakOverTenSnap, { onOpenQuickRecall });
    expect(container!.querySelector('[data-testid="dash-cta-one-tap-weak"]')?.textContent).toBe('Ôn 10/14 câu điểm yếu');

    // Tự ẩn nút 1 chạm khi cả 2 đều bằng 0 hoặc undefined
    const zeroWeakSnap = makePopulatedSnapshot();
    zeroWeakSnap.resumableSessions = [];
    zeroWeakSnap.leechCardCount = 0;
    zeroWeakSnap.weakQuestionCount = 0;
    await renderWith(zeroWeakSnap, { onOpenQuickRecall });
    expect(container!.querySelector('[data-testid="dash-cta-one-tap-weak"]')).toBeNull();

    const undefWeakSnap = makePopulatedSnapshot();
    undefWeakSnap.resumableSessions = [];
    delete undefWeakSnap.leechCardCount;
    delete undefWeakSnap.weakQuestionCount;
    await renderWith(undefWeakSnap, { onOpenQuickRecall });
    expect(container!.querySelector('[data-testid="dash-cta-one-tap-weak"]')).toBeNull();

    // Khóa cứng cả hai lối tắt khi isStrictExam = true
    await renderWith(snap, { isStrictExam: true, onOpenQuickRecall });
    expect(container!.querySelector('[data-testid="dash-cta-one-tap-weak"]')).toBeNull();
    const lockedQrBtn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-quick-recall"]');
    expect(lockedQrBtn?.disabled).toBe(true);
    expect(lockedQrBtn?.getAttribute('aria-describedby')).toBe('today-exam-lock-note');

    // Cũng tự khóa cứng khi snapshot chứa phiên Thi thử đang dở
    const activeExamSnap = makePopulatedSnapshot();
    activeExamSnap.leechCardCount = 5;
    await renderWith(activeExamSnap, { onOpenQuickRecall });
    expect(container!.querySelector('[data-testid="dash-cta-one-tap-weak"]')).toBeNull();
    expect(container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-quick-recall"]')?.disabled).toBe(true);
  });

  it('#529 · nút Phản xạ 5 phút trong ContinueList gọi callback onOpenQuickRecall', async () => {
    const onOpenQuickRecall = vi.fn();
    const snap = makePopulatedSnapshot();
    snap.resumableSessions = [];
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(snap);
    await act(async () => {
      root!.render(
        <DashboardView
          key="qr-click-529"
          onStartMcqDue={vi.fn()}
          onStartFlashcardsDue={vi.fn()}
          onOpenWorkbenchDefault={vi.fn()}
          onResumeSession={vi.fn()}
          onOpenModule={vi.fn()}
          onOpenBook={vi.fn()}
          onOpenSettings={vi.fn()}
          onOpenQuickRecall={onOpenQuickRecall}
        />,
      );
    });
    await flushUi();
    const qrBtn = container!.querySelector<HTMLButtonElement>('[data-testid="dash-cta-quick-recall"]')!;
    await act(async () => {
      qrBtn.click();
    });
    expect(onOpenQuickRecall).toHaveBeenCalledTimes(1);
  });
});
