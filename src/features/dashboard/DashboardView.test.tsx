import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    dashboardGetSnapshot: vi.fn(),
  },
}));

import { ashApi, type DashboardSnapshot } from '../../lib/tauriApi';
import { formatDeltaVi } from './DashboardCharts';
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

describe('DashboardView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it('renders em-dash without fabricated percentages on empty database', async () => {
    vi.mocked(ashApi.dashboardGetSnapshot).mockResolvedValueOnce(makeEmptySnapshot());

    await act(async () => {
      root!.render(
        <DashboardView
          theme="dark"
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

    expect(container!.querySelector('[data-testid="kpi-tutor-percent"]')?.textContent).toBe('—');
    expect(container!.querySelector('[data-testid="kpi-exam-percent"]')?.textContent).toBe('—');
    expect(container!.querySelector('[data-testid="kpi-fsrs-retention"]')?.textContent).toBe('—');
    expect(container!.textContent).toContain('0 / 0 câu');
    expect(container!.textContent).toContain('Chưa có dữ liệu trả lời trong 30 ngày qua');
    expect(container!.textContent).toContain('Bắt đầu học MCQ');
    expect(container!.textContent).toContain('Mở kho thẻ Cloze');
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
          theme="light"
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

    const heroImg = container!.querySelector('img.hero-object-img') as HTMLImageElement | null;
    expect(heroImg?.getAttribute('src')).toContain('anesthesia_hero_light');

    await act(async () => {
      (container!.querySelector('[data-testid="dash-cta-mcq-due"]') as HTMLButtonElement).click();
      (
        container!.querySelector('[data-testid="dash-cta-flashcards-due"]') as HTMLButtonElement
      ).click();
      (
        container!.querySelector('[data-testid="dash-module-mod-airway"]') as HTMLButtonElement
      ).click();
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
          theme="light"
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
          theme="dark"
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

    expect(container!.textContent).toContain('MCQ: 0 đến hạn · 6.741 câu');
    expect(container!.textContent).toContain('Bắt đầu học MCQ');
    expect(container!.textContent).toContain('Mở kho thẻ Cloze');
    expect(container!.textContent).toContain('6.741 câu hoạt động');
    expect(container!.textContent).toContain('Trang 234/3.393');
    expect(container!.textContent).toContain('Cần thêm ngày học để vẽ đường xu hướng');
    expect(container!.querySelector('.dash-bottom-grid')).toBeNull();
    expect(container!.querySelector('.module-matrix')).not.toBeNull();
    const bookTitleEl = container!.querySelector(
      'span[title="Miller Anesthesia 10th Edition Very Long Medical Book Title For Tooltip"]',
    );
    expect(bookTitleEl).not.toBeNull();
  });
});
