import { useEffect, useMemo, useState } from 'react';
import {
  type DailyTrendPoint,
  type ForecastDayBucket,
  type HeatmapDayCell,
} from '../../lib/tauriApi';

export function formatIntVi(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '0';
  }
  return Math.trunc(value).toLocaleString('vi-VN');
}

export function formatPercentVi(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  return `${value.toFixed(1).replace('.', ',')}%`;
}

export function formatDeltaVi(delta: number | null | undefined): string | null {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return null;
  }
  const normalized = Math.abs(delta) < 0.05 ? 0 : delta;
  const sign = normalized > 0 ? '+' : '';
  return `${sign}${normalized.toFixed(1).replace('.', ',')}%`;
}

type TrendMetricMode = 'accuracy' | 'retention';

interface AccuracyTrendChartProps {
  points: DailyTrendPoint[];
}

export function AccuracyTrendChart({ points }: AccuracyTrendChartProps) {
  const [mode, setMode] = useState<TrendMetricMode>('accuracy');
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const validPoints = useMemo(
    () =>
      points.map((pt, idx) => {
        const val = mode === 'accuracy' ? pt.accuracyPercent : pt.srsRetentionPercent;
        return { pt, idx, val };
      }),
    [points, mode],
  );

  const nonNullEntries = validPoints.filter(
    (item): item is { pt: DailyTrendPoint; idx: number; val: number } =>
      item.val !== null && Number.isFinite(item.val),
  );

  const selectedEntry =
    activeIdx !== null && activeIdx >= 0 && activeIdx < validPoints.length
      ? validPoints[activeIdx]
      : nonNullEntries.length > 0
        ? nonNullEntries[nonNullEntries.length - 1]
        : null;

  const width = 640;
  const height = 170;
  const padX = 28;
  const padY = 18;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const toCoords = (idx: number, val: number) => {
    const x =
      points.length <= 1 ? padX + plotW / 2 : padX + (idx / (points.length - 1)) * plotW;
    const clamped = Math.max(0, Math.min(100, val));
    const y = padY + (1 - clamped / 100) * plotH;
    return { x, y };
  };

  // Build disconnected SVG path segments across contiguous non-null days (never fabricate 0%).
  const segments = useMemo(() => {
    const out: Array<Array<{ x: number; y: number; idx: number }>> = [];
    let current: Array<{ x: number; y: number; idx: number }> = [];
    for (const item of validPoints) {
      if (item.val === null || !Number.isFinite(item.val)) {
        if (current.length > 0) {
          out.push(current);
          current = [];
        }
      } else {
        const { x, y } = toCoords(item.idx, item.val);
        current.push({ x, y, idx: item.idx });
      }
    }
    if (current.length > 0) {
      out.push(current);
    }
    return out;
  }, [validPoints, points.length]);

  const strokeColor = mode === 'accuracy' ? 'var(--accent)' : 'var(--ok)';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div className="panel-head">
        <div>
          <h3 className="panel-title">Xu hướng 30 ngày gần nhất</h3>
          <div className="panel-sub" style={{ marginTop: '2px' }}>
            {selectedEntry && selectedEntry.val !== null ? (
              mode === 'accuracy' ? (
                <span>
                  {selectedEntry.pt.labelDm}:{' '}
                  <strong>{formatPercentVi(selectedEntry.val)}</strong> (
                  {formatIntVi(selectedEntry.pt.attemptsCorrect)}/
                  {formatIntVi(selectedEntry.pt.attemptsTotal)} câu)
                  {nonNullEntries.length === 1 && ' · Cần thêm ngày học để vẽ đường xu hướng'}
                </span>
              ) : (
                <span>
                  {selectedEntry.pt.labelDm}:{' '}
                  <strong>{formatPercentVi(selectedEntry.val)}</strong> (
                  {formatIntVi(selectedEntry.pt.srsPassed)}/
                  {formatIntVi(selectedEntry.pt.srsReviews)} lượt FSRS)
                  {nonNullEntries.length === 1 && ' · Cần thêm ngày học để vẽ đường xu hướng'}
                </span>
              )
            ) : (
              <span>Chưa có dữ liệu trả lời trong 30 ngày qua</span>
            )}
          </div>
        </div>

        <div className="segmented" role="tablist" aria-label="Chọn chỉ số xu hướng">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'accuracy'}
            className={`segmented-btn ${mode === 'accuracy' ? 'is-active' : ''}`}
            onClick={() => {
              setMode('accuracy');
              setActiveIdx(null);
            }}
          >
            Chính xác QBank
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'retention'}
            className={`segmented-btn ${mode === 'retention' ? 'is-active' : ''}`}
            onClick={() => {
              setMode('retention');
              setActiveIdx(null);
            }}
          >
            Giữ nhớ FSRS
          </button>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        style={{ height: '170px', overflow: 'visible' }}
        role="img"
        aria-label="Biểu đồ xu hướng học tập 30 ngày"
        onMouseLeave={() => setActiveIdx(null)}
      >
        <defs>
          <linearGradient id="ashTrendFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.18" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
          </linearGradient>
        </defs>

        {[0, 50, 100].map((tick) => {
          const y = padY + (1 - tick / 100) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                stroke="var(--border)"
                strokeWidth="1"
                strokeDasharray={tick === 50 ? '4 4' : undefined}
              />
              <text
                x={0}
                y={y + 4}
                fill="var(--text-muted)"
                fontSize="10"
                fontFamily="var(--font-mono)"
              >
                {tick}%
              </text>
            </g>
          );
        })}

        {segments.map((seg, segIdx) => {
          if (seg.length === 1) {
            return null;
          }
          const lineD = seg
            .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
            .join(' ');
          const baseY = (padY + plotH).toFixed(1);
          const areaD = `${lineD} L ${seg[seg.length - 1].x.toFixed(1)} ${baseY} L ${seg[0].x.toFixed(1)} ${baseY} Z`;
          return (
            <g key={segIdx}>
              <path d={areaD} fill="url(#ashTrendFill)" />
              <path
                d={lineD}
                fill="none"
                stroke={strokeColor}
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          );
        })}

        {nonNullEntries.map(({ idx, val }) => {
          const { x, y } = toCoords(idx, val);
          const isSelected = selectedEntry?.idx === idx;
          return (
            <g
              key={idx}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setActiveIdx(idx)}
              onClick={() => setActiveIdx(idx)}
            >
              {nonNullEntries.length === 1 && (
                <circle cx={x} cy={y} r={8} fill={strokeColor} fillOpacity="0.16" />
              )}
              <circle cx={x} cy={y} r={10} fill="transparent" />
              <circle
                cx={x}
                cy={y}
                r={isSelected ? 4.5 : 3}
                fill={strokeColor}
                stroke="var(--bg-card)"
                strokeWidth="1.5"
              />
            </g>
          );
        })}

        {points.length > 0 && (
          <>
            <text
              x={padX}
              y={height - 1}
              fill="var(--text-muted)"
              fontSize="10"
              fontFamily="var(--font-mono)"
            >
              {points[0].labelDm}
            </text>
            <text
              x={width - padX}
              y={height - 1}
              textAnchor="end"
              fill="var(--text-muted)"
              fontSize="10"
              fontFamily="var(--font-mono)"
            >
              {points[points.length - 1].labelDm}
            </text>
          </>
        )}
      </svg>
    </div>
  );
}

interface ActivityHeatmapChartProps {
  cells: HeatmapDayCell[];
  currentStreakDays: number;
  longestStreakDays: number;
}

const HEATMAP_OPACITY = [0.0, 0.25, 0.48, 0.72, 1.0];

export function ActivityHeatmapChart({
  cells,
  currentStreakDays,
  longestStreakDays,
}: ActivityHeatmapChartProps) {
  const [weeksWindow, setWeeksWindow] = useState<12 | 26>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 12 : 26,
  );
  const [hoveredCell, setHoveredCell] = useState<HeatmapDayCell | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.innerWidth < 768) {
      setWeeksWindow(12);
    }
  }, []);

  const maxWeekIndex = useMemo(
    () => cells.reduce((max, c) => Math.max(max, c.weekIndex), 0),
    [cells],
  );
  const minWeek = Math.max(0, maxWeekIndex - weeksWindow + 1);
  const visibleCells = useMemo(
    () => cells.filter((c) => c.weekIndex >= minWeek),
    [cells, minWeek],
  );

  const actualMinWeek =
    visibleCells.length > 0
      ? visibleCells.reduce((min, c) => Math.min(min, c.weekIndex), Number.POSITIVE_INFINITY)
      : minWeek;
  const actualMaxWeek =
    visibleCells.length > 0
      ? visibleCells.reduce((max, c) => Math.max(max, c.weekIndex), 0)
      : minWeek + weeksWindow - 1;
  const colCount = Math.max(1, actualMaxWeek - actualMinWeek + 1);

  const cellSize = 11;
  const gap = 3;
  const step = cellSize + gap;
  const svgW = colCount * step;
  const svgH = 7 * step;

  return (
    <div className="chart-panel">
      <div className="panel-head">
        <div>
          <h3 className="panel-title">Nhịp học tập đều đặn</h3>
          <div className="panel-sub" style={{ marginTop: '2px' }}>
            {hoveredCell ? (
              <span>
                {hoveredCell.dateYmd}: {formatIntVi(hoveredCell.attemptsCount)} câu QBank ·{' '}
                {formatIntVi(hoveredCell.srsReviewsCount)} lượt FSRS
              </span>
            ) : (
              <span>
                Chuỗi hiện tại: <strong>{formatIntVi(currentStreakDays)}</strong> ngày · Kỷ lục:{' '}
                <strong>{formatIntVi(longestStreakDays)}</strong> ngày
              </span>
            )}
          </div>
        </div>

        <div className="segmented" role="tablist" aria-label="Khoảng thời gian heatmap">
          <button
            type="button"
            role="tab"
            aria-selected={weeksWindow === 12}
            className={`segmented-btn ${weeksWindow === 12 ? 'is-active' : ''}`}
            onClick={() => setWeeksWindow(12)}
          >
            12 tuần
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={weeksWindow === 26}
            className={`segmented-btn ${weeksWindow === 26 ? 'is-active' : ''}`}
            onClick={() => setWeeksWindow(26)}
          >
            26 tuần
          </button>
        </div>
      </div>

      <div style={{ overflowX: 'auto' }}>
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          style={{ width: '100%', maxWidth: `${svgW * 1.45}px`, height: 'auto', display: 'block' }}
          role="img"
          aria-label={`Bản đồ nhiệt hoạt động học tập ${weeksWindow} tuần`}
          onMouseLeave={() => setHoveredCell(null)}
        >
          {visibleCells.map((cell) => {
            const x = (cell.weekIndex - actualMinWeek) * step;
            const y = cell.weekdayMon0 * step;
            const level = Math.max(0, Math.min(4, cell.intensityLevel));
            return (
              <rect
                key={cell.dateYmd}
                x={x}
                y={y}
                width={cellSize}
                height={cellSize}
                rx={2.5}
                fill={level === 0 ? 'var(--bg-raised)' : 'var(--ok)'}
                fillOpacity={level === 0 ? 1 : HEATMAP_OPACITY[level]}
                stroke={
                  hoveredCell?.dateYmd === cell.dateYmd ? 'var(--text-primary)' : 'transparent'
                }
                strokeWidth="1"
                onMouseEnter={() => setHoveredCell(cell)}
                onClick={() =>
                  setHoveredCell((prev) => (prev?.dateYmd === cell.dateYmd ? null : cell))
                }
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}

interface FsrsForecastChartProps {
  buckets: ForecastDayBucket[];
  overdueCount: number;
}

export function FsrsForecastChart({ buckets, overdueCount }: FsrsForecastChartProps) {
  const maxTotal = Math.max(1, ...buckets.map((b) => b.totalDue));
  const totalWeek = buckets.reduce((acc, b) => acc + b.totalDue, 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div className="panel-head">
        <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)' }}>
          Dự báo FSRS 7 ngày tới
        </span>
        <span className="panel-sub">
          {formatIntVi(totalWeek)} thẻ{' '}
          {overdueCount > 0 ? `(gồm ${formatIntVi(overdueCount)} quá hạn)` : ''}
        </span>
      </div>

      <div className="forecast-strip" role="img" aria-label="Biểu đồ dự báo thẻ FSRS 7 ngày tới">
        {buckets.map((b) => {
          const totalPx = b.totalDue === 0 ? 4 : Math.max(8, Math.round((b.totalDue / maxTotal) * 46));
          const qbankPx =
            b.totalDue > 0 ? Math.round((b.qbankDue / b.totalDue) * totalPx) : 0;
          const flashPx = Math.max(0, totalPx - qbankPx);
          return (
            <div
              key={b.dateYmd}
              className="forecast-col"
              title={`${b.dateYmd}: ${formatIntVi(b.totalDue)} thẻ`}
            >
              <span
                style={{
                  fontSize: '11px',
                  fontFamily: 'var(--font-mono)',
                  color: b.isToday ? 'var(--accent)' : 'var(--text-secondary)',
                }}
              >
                {formatIntVi(b.totalDue)}
              </span>
              <svg
                width="22"
                height="48"
                viewBox="0 0 22 48"
                aria-hidden="true"
                style={{ display: 'block' }}
              >
                {flashPx > 0 && (
                  <rect
                    x="3"
                    y={48 - totalPx}
                    width="16"
                    height={flashPx}
                    rx="2.5"
                    fill={b.isToday ? 'var(--info)' : 'var(--border-strong)'}
                  />
                )}
                {qbankPx > 0 && (
                  <rect
                    x="3"
                    y={48 - qbankPx}
                    width="16"
                    height={qbankPx}
                    rx="2.5"
                    fill={b.isToday ? 'var(--accent)' : 'var(--text-muted)'}
                  />
                )}
                {b.totalDue === 0 && (
                  <rect x="3" y="44" width="16" height="4" rx="2" fill="var(--bg-raised)" />
                )}
              </svg>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{b.labelShort}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
