import { useContext, useMemo, useState } from 'react';
import { formatPercentVi } from '../../lib/formatAccuracyVi';
import { UiPrefsContext, parseReviewGoal, readReviewGoal, storeReviewGoal } from '../../lib/uiPrefs';
import { type DailyTrendPoint, type ForecastDayBucket, type HeatmapDayCell } from '../../lib/tauriApi';
import { Radio, RadioGroup } from '../../components/RadioGroup';

export function formatIntVi(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '0';
  }
  return Math.trunc(value).toLocaleString('vi-VN');
}

export function formatDeltaVi(delta: number | null | undefined): string | null {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) {
    return null;
  }
  const normalized = Math.abs(delta) < 0.05 ? 0 : delta;
  const sign = normalized > 0 ? '+' : '';
  return `${sign}${formatPercentVi(normalized)}`;
}

type TrendMetricMode = 'accuracy' | 'retention';

interface AccuracyTrendChartProps {
  points: DailyTrendPoint[];
}

export function AccuracyTrendChart({ points }: AccuracyTrendChartProps) {
  const [mode, setMode] = useState<TrendMetricMode>('accuracy');
  // Chỉ số mảng thay đổi khi cửa sổ 30 ngày trượt; giữ lựa chọn theo ngày địa phương.
  const [pickedDate, setPickedDate] = useState('');
  const [hoveredDate, setHoveredDate] = useState('');

  const pickDate = (date: string) => {
    setPickedDate(date);
    setHoveredDate('');
  };

  const changeMode = (next: TrendMetricMode) => {
    if (next === mode) return;
    setMode(next);
    pickDate('');
  };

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

  const selectedEntry = nonNullEntries.find(({ pt }) => pt.dateYmd === pickedDate) ?? nonNullEntries.at(-1);
  const preview = nonNullEntries.find(({ pt }) => pt.dateYmd === hoveredDate) ?? selectedEntry;
  const single = nonNullEntries.length === 1;

  const width = 640;
  const height = 170;
  const padX = 28;
  const padY = 18;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const toCoords = (idx: number, val: number) => {
    const x = points.length <= 1 ? padX + plotW / 2 : padX + (idx / (points.length - 1)) * plotW;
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

  const strokeColor = mode === 'accuracy' ? 'var(--accent)' : 'var(--monitor-ecg)';

  return (
    <div className="today-trend-wrap">
      <div className="panel-head">
        <div>
          <h2 className="panel-title text-subhead">Xu hướng 30 ngày gần nhất</h2>
          <div className={single ? 'trend-single' : 'panel-sub'} aria-live="polite" aria-atomic="true">
            {preview ? (
              <>
                {single && <span>Chỉ có dữ liệu 1 ngày, </span>}
                {preview.pt.labelDm}, <strong>{formatPercentVi(preview.val)}</strong>
                {mode === 'accuracy'
                  ? ` (${formatIntVi(preview.pt.attemptsCorrect)}/${formatIntVi(preview.pt.attemptsTotal)} câu)`
                  : ` (${formatIntVi(preview.pt.srsPassed)}/${formatIntVi(preview.pt.srsReviews)} lượt FSRS)`}
                {single && <p className="panel-sub">Cần thêm ngày học để vẽ đường xu hướng.</p>}
              </>
            ) : mode === 'accuracy'
              ? 'Chưa có dữ liệu trả lời trong 30 ngày qua'
              : 'Chưa có dữ liệu ôn FSRS trong 30 ngày qua'}
          </div>
        </div>

        <RadioGroup className="ash-seg-group dash-seg-group" aria-label="Chọn chỉ số xu hướng">
          <Radio
            checked={mode === 'accuracy'}
            className="ash-seg"
            onClick={() => changeMode('accuracy')}
          >
            Chính xác QBank
          </Radio>
          <Radio
            checked={mode === 'retention'}
            className="ash-seg"
            onClick={() => changeMode('retention')}
          >
            Giữ nhớ FSRS
          </Radio>
        </RadioGroup>
      </div>

      {nonNullEntries.length > 1 && (
        <select
          className="field-input self-start"
          aria-label="Xem chỉ số theo ngày"
          value={selectedEntry?.pt.dateYmd ?? ''}
          onChange={(e) => pickDate(e.target.value)}
        >
          {nonNullEntries.map(({ pt }) => (
            <option key={pt.dateYmd} value={pt.dateYmd}>
              {pt.labelDm}
            </option>
          ))}
        </select>
      )}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full today-trend-svg"
        role="img"
        aria-label={`Xu hướng ${mode === 'accuracy' ? 'chính xác QBank' : 'giữ nhớ FSRS'}, ${nonNullEntries.length} ngày có dữ liệu trong 30 ngày`}
        onMouseLeave={() => setHoveredDate('')}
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
              <text x={0} y={y + 4} fill="var(--text-muted)" fontSize="12" fontFamily="var(--font-sans)" className="num">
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

        {nonNullEntries.map(({ pt, idx, val }) => {
          const { x, y } = toCoords(idx, val);
          const isSelected = preview?.idx === idx;
          return (
            <g
              key={pt.dateYmd}
              className="today-trend-point"
              onMouseEnter={() => setHoveredDate(pt.dateYmd)}
              onClick={() => pickDate(pt.dateYmd)}
            >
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
              fontSize="12"
              fontFamily="var(--font-sans)"
              className="num"
            >
              {points[0].labelDm}
            </text>
            <text
              x={width - padX}
              y={height - 1}
              textAnchor="end"
              fill="var(--text-muted)"
              fontSize="12"
              fontFamily="var(--font-sans)"
              className="num"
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
  defaultWeeks?: 12 | 26;
}

const heatLevels = [
  'var(--bg-raised)',
  'color-mix(in srgb, var(--accent) 26%, var(--bg-card))',
  'color-mix(in srgb, var(--accent) 50%, var(--bg-card))',
  'color-mix(in srgb, var(--accent) 75%, var(--bg-card))',
  'var(--accent)',
];

export function ActivityHeatmapChart({
  cells,
  currentStreakDays,
  longestStreakDays,
  defaultWeeks = 12,
}: ActivityHeatmapChartProps) {
  const [weeksWindow, setWeeksWindow] = useState<12 | 26>(defaultWeeks);
  const [picked, setPicked] = useState('');
  const [hovered, setHovered] = useState('');
  // Rust trả đủ ngày địa phương theo thứ tự tăng dần, kể cả hôm nay.
  // Hai tuần lịch ở hai đầu có thể đều là tuần chưa đủ 7 ngày.
  const days = cells.slice(-weeksWindow * 7);
  const startWeek = days[0]?.weekIndex ?? 0;
  const columns = (days.at(-1)?.weekIndex ?? startWeek) - startWeek + 1;
  const selected = days.find((day) => day.dateYmd === (hovered || picked));

  return (
    <section className="chart-panel dash-heatmap">
      <div className="panel-head">
        <h2 className="panel-title text-subhead">Nhịp học tập</h2>
        <RadioGroup className="ash-seg-group dash-seg-group" aria-label="Khoảng thời gian heatmap">
          {([12, 26] as const).map((weeks) => (
            <Radio
              key={weeks}
              checked={weeksWindow === weeks}
              className="ash-seg"
              onClick={() => {
                setWeeksWindow(weeks);
                setPicked('');
                setHovered('');
              }}
            >
              {weeks} tuần
            </Radio>
          ))}
        </RadioGroup>
      </div>
      <div className="panel-sub">
        Chuỗi hiện tại <strong>{formatIntVi(currentStreakDays)} ngày</strong>, kỷ lục{' '}
        <strong>{formatIntVi(longestStreakDays)} ngày</strong>
      </div>
      {days.length > 0 ? (
        <>
          <div className="heat-grid">
            <div className="heat-weekdays" aria-hidden="true">
              {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            <svg
              viewBox={`0 0 ${columns * 20} 112`}
              preserveAspectRatio="none"
              role="img"
              aria-label={`Bản đồ nhiệt hoạt động học tập ${weeksWindow} tuần, ${days.length} ngày`}
              onMouseLeave={() => setHovered('')}
            >
              {days.map((cell) => (
                <rect
                  key={cell.dateYmd}
                  x={(cell.weekIndex - startWeek) * 20 + 1}
                  y={cell.weekdayMon0 * 16 + 1}
                  width={18}
                  height={14}
                  rx={2}
                  fill={heatLevels[cell.intensityLevel]}
                  stroke={selected === cell ? 'var(--text-primary)' : 'transparent'}
                  vectorEffect="non-scaling-stroke"
                  onMouseEnter={() => setHovered(cell.dateYmd)}
                  onClick={() => setPicked(cell.dateYmd)}
                >
                  <title>
                    {cell.dateYmd}: {formatIntVi(cell.totalActivity)} lượt
                  </title>
                </rect>
              ))}
            </svg>
          </div>
          <div className="panel-head">
            <div className="mastery-legend" aria-label="Số lượt mỗi ngày">
              {['0', '1–3', '4–9', '10–19', '20+'].map((label, i) => (
                <span key={label} className="legend-item">
                  <span className={`legend-dot today-heat-l${i}`} aria-hidden="true" />
                  {label}
                </span>
              ))}
            </div>
            <select
              aria-label="Xem hoạt động theo ngày"
              className="field-input"
              value={picked}
              onChange={(e) => setPicked(e.target.value)}
            >
              <option value="">Chọn ngày</option>
              {days
                .slice()
                .reverse()
                .map((day) => (
                  <option key={day.dateYmd}>{day.dateYmd}</option>
                ))}
            </select>
          </div>
          <div className="panel-sub" aria-live="polite">
            {selected
              ? `${selected.dateYmd}: ${formatIntVi(selected.attemptsCount)} câu QBank, ${formatIntVi(selected.srsReviewsCount)} lượt FSRS`
              : `${days[0].dateYmd} – ${days.at(-1)?.dateYmd}, ${days.filter((d) => d.totalActivity > 0).length}/${days.length} ngày có hoạt động`}
          </div>
        </>
      ) : (
        <>
          <div className="heat-grid">
            <div className="heat-weekdays" aria-hidden="true">
              {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((d) => (
                <span key={d}>{d}</span>
              ))}
            </div>
            <svg
              viewBox={`0 0 ${weeksWindow * 20} 112`}
              preserveAspectRatio="none"
              role="img"
              aria-label={`Bản đồ nhiệt hoạt động học tập ${weeksWindow} tuần, chưa có dữ liệu hoạt động`}
            >
              {Array.from({ length: weeksWindow * 7 }, (_, index) => {
                const col = Math.floor(index / 7);
                const row = index % 7;
                return (
                  <rect
                    key={index}
                    x={col * 20 + 1}
                    y={row * 16 + 1}
                    width={18}
                    height={14}
                    rx={2}
                    fill={heatLevels[0]}
                  />
                );
              })}
            </svg>
          </div>
          <p className="panel-sub">Chưa có dữ liệu hoạt động.</p>
        </>
      )}
    </section>
  );
}

export { parseReviewGoal };

interface FsrsForecastChartProps {
  buckets: ForecastDayBucket[];
  overdueCount: number;
}

export function FsrsForecastChart({ buckets, overdueCount }: FsrsForecastChartProps) {
  const prefs = useContext(UiPrefsContext);
  const [localGoal, setGoal] = useState(() => prefs ? null : readReviewGoal());
  const goal = prefs ? prefs.dailyReviewGoal : localGoal;
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const save = async (next: number | null) => {
    if (prefs) {
      setDraft(null);
      setError('');
      await prefs.save({ dailyReviewGoal: next });
      return;
    }
    try {
      storeReviewGoal(next);
      setGoal(next);
      setDraft(null);
      setError('');
    } catch {
      setError('Không thể lưu mục tiêu trên thiết bị này');
    }
  };
  const max = Math.max(1, ...buckets.map((b) => b.totalDue));
  const total = buckets.reduce((sum, b) => sum + b.totalDue, 0);
  const barHeight = 168;
  const segGap = 2;
  return (
    <div className="dash-forecast">
      <div className="panel-head dash-forecast-head">
        <div className="dash-forecast-meta">
          <h2 className="panel-title text-subhead">Dự báo FSRS 7 ngày</h2>
          <span className="panel-sub">
            {buckets.length ? `${formatIntVi(total)} mục` : 'Chưa có dữ liệu dự báo'}
            {draft === null && goal !== null ? `, Mục tiêu ${formatIntVi(goal)} mục/ngày` : ''}
          </span>
        </div>
        {draft === null && (
          <button
            className="ash-btn dash-goal-btn"
            data-variant="secondary"
            type="button"
            onClick={() => setDraft(goal?.toString() ?? '')}
          >
            {goal === null ? 'Đặt mục tiêu' : 'Sửa mục tiêu'}
          </button>
        )}
      </div>
      {draft !== null && (
        <form className="forecast-goal" onSubmit={(event) => {
          event.preventDefault();
          const next = parseReviewGoal(draft);
          if (next === null) setError('Nhập số nguyên dương cho mục tiêu ôn.');
          else save(next);
        }}>
          <label>Mục tiêu (mục/ngày)
            <input inputMode="numeric" autoFocus value={draft} onChange={(event) => {
              setDraft(event.target.value);
              setError('');
            }} />
          </label>
          <button className="ash-btn font-semibold" data-variant="secondary" type="submit">Lưu</button>
          <button className="ash-btn" data-variant="ghost" type="button" onClick={() => { setDraft(null); setError(''); }}>Hủy</button>
          {goal !== null && <button className="ash-btn" data-variant="ghost" type="button" onClick={() => save(null)}>Bỏ mục tiêu</button>}
          <span className="panel-sub">Chỉ lưu trên thiết bị này. Cảnh báo khi số mục dự báo vượt mục tiêu.</span>
          {error && <span role="alert">{error}</span>}
        </form>
      )}
      <div className="forecast-strip">
        {buckets.map((b) => {
          const detail = `${b.labelShort} (${b.dateYmd}): ${formatIntVi(b.totalDue)} mục, ${formatIntVi(b.qbankDue)} câu QBank, ${formatIntVi(b.flashcardDue)} thẻ`;
          const totalH = b.totalDue > 0 ? Math.max(4, (b.totalDue / max) * barHeight) : 0;
          const hasBoth = b.qbankDue > 0 && b.flashcardDue > 0;
          const usableH = hasBoth ? Math.max(4, totalH - segGap) : totalH;
          const qbankH = b.qbankDue > 0 ? Math.max(2, (b.qbankDue / b.totalDue) * usableH) : 0;
          const cardH = b.flashcardDue > 0 ? Math.max(2, usableH - qbankH) : 0;
          const qbankY = barHeight - qbankH;
          const cardY = hasBoth ? Math.max(0, qbankY - segGap - cardH) : barHeight - cardH;
          return (
            <div key={b.dateYmd} className="forecast-col" data-over={goal !== null && b.totalDue > goal || undefined} role="img" aria-label={detail} title={detail}>
              <strong>{formatIntVi(b.totalDue)}</strong>
              <div className="forecast-bar" data-empty={b.totalDue === 0 || undefined}>
                <svg
                  viewBox={`0 0 32 ${barHeight}`}
                  preserveAspectRatio="none"
                  className="forecast-bar-svg"
                  aria-hidden="true"
                >
                  {b.totalDue === 0 ? (
                    <rect
                      x="0"
                      y={barHeight - 2}
                      width="32"
                      height="2"
                      rx="1"
                      className="forecast-seg-empty"
                    />
                  ) : (
                    <>
                      {b.flashcardDue > 0 && (
                        <rect
                          x="0"
                          y={cardY}
                          width="32"
                          height={cardH}
                          rx="3"
                          className="forecast-seg-cards"
                        />
                      )}
                      {b.qbankDue > 0 && (
                        <rect
                          x="0"
                          y={qbankY}
                          width="32"
                          height={qbankH}
                          rx={hasBoth ? '1' : '3'}
                          className="forecast-seg-qbank"
                        />
                      )}
                    </>
                  )}
                </svg>
              </div>
              <span className="forecast-day">{b.labelShort}</span>
            </div>
          );
        })}
      </div>
      {goal !== null && (
        <div className="forecast-warnings" role="status">
          {buckets.filter((b) => b.totalDue > goal).map((b) => (
            <span key={b.dateYmd}>{b.labelShort}: Vượt {formatIntVi(b.totalDue - goal)} mục</span>
          ))}
        </div>
      )}
      <div className="mastery-legend">
        <span className="legend-item">
          <span className="legend-dot forecast-dot-qbank" aria-hidden="true" />
          Câu hỏi
        </span>
        <span className="legend-item">
          <span className="legend-dot forecast-dot-cards" aria-hidden="true" />
          Thẻ ghi nhớ
        </span>
        {overdueCount > 0 && <span>Hôm nay gồm {formatIntVi(overdueCount)} mục quá hạn</span>}
      </div>
    </div>
  );
}
