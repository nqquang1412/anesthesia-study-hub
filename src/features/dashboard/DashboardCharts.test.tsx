import { parse } from 'postcss';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { storeReviewGoal } from '../../lib/uiPrefs';
import { tokensCss } from '../../styles/testCss';
import { AccuracyTrendChart, ActivityHeatmapChart, FsrsForecastChart, formatDeltaVi } from './DashboardCharts';

const loadBuiltin = (name: string) => import(/* @vite-ignore */ `node:${name}`);
const { readFileSync } = await loadBuiltin('fs');
const confirmCss: string = readFileSync('src/app/confirm.css', 'utf8');
const crossBookCss: string = readFileSync('src/app/crossBook.css', 'utf8');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
  window.localStorage.clear();
});

describe('DashboardCharts · RM-16d3', () => {
  it('chuyển toàn bộ điều khiển biểu đồ sang .ash-seg-group/.ash-seg và .ash-btn, giữ <= 1 primary toàn vùng', async () => {
    const trendPoints = [
      {
        dateYmd: '2026-12-20',
        labelDm: '20/12',
        attemptsTotal: 10,
        attemptsCorrect: 8,
        accuracyPercent: 80,
        srsReviews: 5,
        srsPassed: 4,
        srsRetentionPercent: 80,
        activityTotal: 15,
      },
      {
        dateYmd: '2026-12-21',
        labelDm: '21/12',
        attemptsTotal: 10,
        attemptsCorrect: 9,
        accuracyPercent: 90,
        srsReviews: 5,
        srsPassed: 5,
        srsRetentionPercent: 100,
        activityTotal: 15,
      },
    ];
    const heatmapCells = [
      {
        dateYmd: '2026-12-21',
        weekIndex: 0,
        weekdayMon0: 0,
        attemptsCount: 6,
        srsReviewsCount: 4,
        totalActivity: 10,
        intensityLevel: 3 as const,
      },
    ];
    const forecastBuckets = [
      {
        dateYmd: '2026-12-22',
        labelShort: 'Hôm nay',
        dayOffset: 0,
        isToday: true,
        qbankDue: 12,
        flashcardDue: 5,
        totalDue: 17,
      },
    ];

    storeReviewGoal(15);

    await act(async () => {
      root.render(
        <div>
          <AccuracyTrendChart points={trendPoints} />
          <ActivityHeatmapChart cells={heatmapCells} currentStreakDays={2} longestStreakDays={4} />
          <FsrsForecastChart buckets={forecastBuckets} overdueCount={2} />
        </div>,
      );
    });

    const segGroups = [...host.querySelectorAll('.ash-seg-group.dash-seg-group')];
    expect(segGroups).toHaveLength(2);
    expect(host.querySelectorAll('.segmented, .segmented-btn')).toHaveLength(0);
    const segBtns = [...host.querySelectorAll<HTMLButtonElement>('.ash-seg-group .ash-seg')];
    expect(segBtns).toHaveLength(4);
    expect(segBtns.map(b => b.getAttribute('aria-checked'))).toEqual(['true', 'false', 'true', 'false']);

    // Mở form sửa mục tiêu để kiểm tra đủ 3 nút Lưu / Hủy / Bỏ mục tiêu.
    const editBtn = host.querySelector<HTMLButtonElement>('.dash-goal-btn')!;
    expect(editBtn.classList.contains('ash-btn')).toBe(true);
    expect(editBtn.dataset.variant).toBe('secondary');
    await act(async () => editBtn.click());

    const formButtons = [...host.querySelectorAll<HTMLButtonElement>('.forecast-goal button')];
    expect(formButtons.map(b => b.textContent?.trim())).toEqual(['Lưu', 'Hủy', 'Bỏ mục tiêu']);
    expect(formButtons.map(b => b.dataset.variant)).toEqual(['secondary', 'ghost', 'ghost']);
    for (const btn of formButtons) {
      expect(btn.classList.contains('ash-btn')).toBe(true);
    }

    // Biểu đồ không chiếm nút primary của trang Hôm nay và không có lớp cũ / md:min-h-* / disabled:opacity-*.
    expect(host.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(0);
    for (const el of host.querySelectorAll<HTMLElement>('button, input, select')) {
      const cls = el.getAttribute('class') ?? '';
      expect(cls).not.toMatch(/\b(?:primary|secondary|ghost|icon|segmented)-btn\b|disabled:opacity-|md:min-h-|min-h-12/);
    }
  });

  it('CSS biểu đồ và dialog dùng chung không còn lớp nút cũ cục bộ và khai báo đúng wrap không ngắt giữa từ trên từng rule', () => {
    const declsOf = (css: string, selector: string) => {
      const sheet = parse(css);
      const map = new Map<string, string>();
      sheet.walkRules(rule => {
        if (rule.parent?.type === 'atrule' && rule.parent.name === 'media') return;
        if (rule.selectors.some(sel => sel.trim() === selector)) {
          rule.walkDecls(d => { map.set(d.prop, d.value.trim()); });
        }
      });
      return map;
    };

    expect(declsOf(tokensCss, '.dash-seg-group').get('display')).toBe('flex');
    expect(declsOf(tokensCss, '.dash-seg-group').get('flex-wrap')).toBe('wrap');
    expect(declsOf(tokensCss, '.dash-seg-group .ash-seg').get('overflow-wrap')).toBe('break-word');

    expect(confirmCss).not.toMatch(/\.(?:primary|secondary|ghost|icon|segmented)-btn\b/);
    expect(crossBookCss).not.toMatch(/\.(?:primary|secondary|ghost|icon|segmented)-btn\b/);
    expect(declsOf(crossBookCss, '.cb-scope-group').get('display')).toBe('flex');
    expect(declsOf(crossBookCss, '.cb-scope-group').get('flex-wrap')).toBe('wrap');
    expect(declsOf(crossBookCss, '.cb-scope-group .ash-seg').get('overflow-wrap')).toBe('break-word');
  });

  it('RM-28 · formatDeltaVi dùng formatPercentVi chuẩn vi-VN không dùng .toFixed(', () => {
    expect(formatDeltaVi(5.2)).toBe('+5,2%');
    expect(formatDeltaVi(-3.45)).toBe('-3,5%');
    expect(formatDeltaVi(0.01)).toBe('0,0%');
    expect(formatDeltaVi(-0.01)).toBe('0,0%');
    expect(formatDeltaVi(null)).toBeNull();
  });

  it('#521 · Day-0 & Day-1 Visual Telemetry: giữ nguyên khung đồ họa <svg> trên DOM khi 0 hoặc 1 ngày dữ liệu', async () => {
    const emptyTrend = [
      {
        dateYmd: '2026-12-20',
        labelDm: '20/12',
        attemptsTotal: 0,
        attemptsCorrect: 0,
        accuracyPercent: null,
        srsReviews: 0,
        srsPassed: 0,
        srsRetentionPercent: null,
        activityTotal: 0,
      },
      {
        dateYmd: '2026-12-21',
        labelDm: '21/12',
        attemptsTotal: 0,
        attemptsCorrect: 0,
        accuracyPercent: null,
        srsReviews: 0,
        srsPassed: 0,
        srsRetentionPercent: null,
        activityTotal: 0,
      },
    ];
    const zeroForecast = Array.from({ length: 7 }, (_, idx) => ({
      dateYmd: `2026-12-${20 + idx}`,
      labelShort: idx === 0 ? 'Hôm nay' : `T${idx + 1}`,
      dayOffset: idx,
      isToday: idx === 0,
      qbankDue: 0,
      flashcardDue: 0,
      totalDue: 0,
    }));

    await act(async () => {
      root.render(
        <div>
          <AccuracyTrendChart points={emptyTrend} />
          <ActivityHeatmapChart cells={[]} currentStreakDays={0} longestStreakDays={0} />
          <FsrsForecastChart buckets={zeroForecast} overdueCount={0} />
        </div>,
      );
    });

    const trendSvg = host.querySelector<SVGSVGElement>('svg.today-trend-svg');
    expect(trendSvg).not.toBeNull();
    expect(trendSvg!.querySelectorAll('line')).toHaveLength(3);
    expect(trendSvg!.querySelector('path')).toBeNull();
    expect(trendSvg!.querySelectorAll('.today-trend-point')).toHaveLength(0);
    expect(host.textContent).toContain('Chưa có dữ liệu trả lời trong 30 ngày qua');

    const heatmapSvg = host.querySelector<SVGSVGElement>('svg[aria-label^="Bản đồ nhiệt"]');
    expect(heatmapSvg).not.toBeNull();
    expect(heatmapSvg!.querySelectorAll('rect')).toHaveLength(84);

    expect(host.querySelectorAll('.forecast-bar-svg')).toHaveLength(7);
    expect(host.querySelectorAll('.forecast-seg-empty')).toHaveLength(7);

    // Day-1: có đúng 1 ngày dữ liệu -> vẽ 1 chấm tròn thật trên khung lưới, không bịa đường nối.
    const oneDayTrend = [
      emptyTrend[0],
      {
        ...emptyTrend[1],
        attemptsTotal: 5,
        attemptsCorrect: 4,
        accuracyPercent: 80,
      },
    ];
    await act(async () => {
      root.render(<AccuracyTrendChart points={oneDayTrend} />);
    });
    const oneDaySvg = host.querySelector<SVGSVGElement>('svg.today-trend-svg')!;
    expect(oneDaySvg).not.toBeNull();
    expect(oneDaySvg.querySelector('path')).toBeNull();
    expect(oneDaySvg.querySelectorAll('.today-trend-point')).toHaveLength(1);
  });
});
