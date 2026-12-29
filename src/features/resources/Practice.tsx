import { ChevronDown } from 'lucide-react';
import { useBackLayer } from '../../lib/backStack';
import { useConfirm, requestLeave } from '../../components/ConfirmDialog';
import { screenPause } from '../../lib/screenPause';
import { isSingleKeyShortcut } from '../../lib/keyboard';
import {
  getStoreGeneration,
  isStoreGenerationCurrent,
  runStoreWrite,
  subscribeStoreGeneration,
} from '../../lib/storeGeneration';
import { busyButtonProps, useDelayedBusy } from '../../lib/useDelayedBusy';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  banner,
  conflictOf,
  date,
  keys,
  message,
  request,
  sourceFields,
  type Detail,
  type Run,
  type Mark,
  type Source,
  type Inputs,
  type InputChoices,
  type Formula,
  type FormulaTier,
} from './model';
import { Variables } from './Editor';

export function Citation({ s }: { s: Source }) {
  return (
    <article>
      <h3>
        {s.title} · {s.version}
      </h3>
      {keys(sourceFields).map((k) =>
        k !== 'title' && k !== 'version' && s[k] ? (
          <p key={k}>
            <strong>{sourceFields[k]}</strong> · {s[k]}
          </p>
        ) : null,
      )}
    </article>
  );
}

function findClientMatchedTier(tiers: FormulaTier[], rawValue: string): number {
  const num = Number(rawValue.trim().replace(',', '.'));
  if (!Number.isFinite(num)) return -1;
  return tiers.findIndex((t) => {
    const lo = t.min !== undefined ? Number(t.min.replace(',', '.')) : null;
    const hi = t.max !== undefined ? Number(t.max.replace(',', '.')) : null;
    const okLo = lo === null || !Number.isFinite(lo) || num >= lo - 1e-9;
    const okHi = hi === null || !Number.isFinite(hi) || num <= hi + 1e-9;
    return okLo && okHi && (lo !== null || hi !== null);
  });
}

export function Calculate({
  f,
  score,
  itemId,
  revisionId,
  choices,
  autoCalculate = false,
}: {
  choices?: InputChoices;
  f: Formula;
  score: boolean;
  itemId: string;
  revisionId: string;
  autoCalculate?: boolean;
}) {
  const [inputs, update] = useState<Inputs>({}),
    [example, select] = useState(''),
    [error, tell] = useState<{ field: string; text: string }>(),
    [out, set] = useState<{
      steps: string[];
      value: string;
      unit: string;
      tiers?: FormulaTier[];
      matchedTier?: number | null;
    }>();
  const seq = useRef(0);
  const autoReadyRef = useRef(false);
  const disclaimerId = useId();
  const resultRegion = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!autoCalculate && (out || (error && !error.field)))
      resultRegion.current?.scrollIntoView?.({ block: 'nearest' });
  }, [out, error, autoCalculate]);
  function change(v: Inputs, index = '') {
    seq.current++;
    autoReadyRef.current = Object.keys(v).length > 0;
    select(index);
    update(v);
    tell(undefined);
    set(undefined);
  }
  useEffect(
    () => () => {
      seq.current++;
    },
    [],
  );
  async function calculate(currentInputs = inputs) {
    const current = ++seq.current;
    set(undefined);
    tell(undefined);
    try {
      const result = await request<{
        revisionId: string;
        steps: string[];
        value: string;
        unit: string;
        tiers?: FormulaTier[];
        matchedTier?: number | null;
      }>('resource_calculate', { itemId, revisionId, inputs: currentInputs });
      if (current !== seq.current) return;
      if (revisionId === result.revisionId) set(result);
      else tell({ field: '', text: message('stale') });
    } catch (e) {
      if (current !== seq.current) return;
      const [code, id] = String(e).split(': ');
      const field = f.vars.find((v) => v.id === id);
      tell(field ? { field: field.id, text: message(code) } : { field: '', text: message(e) });
    }
  }
  useEffect(() => {
    if (!autoCalculate || !autoReadyRef.current) return;
    const allFilled = f.vars.every((v) => (inputs[v.id]?.value?.trim() ?? '') !== '');
    if (!allFilled) return;
    const timer = setTimeout(() => {
      void calculate(inputs);
    }, 120);
    return () => clearTimeout(timer);
  }, [autoCalculate, inputs, f.vars, itemId, revisionId]);

  const activeTiers = out?.tiers?.length ? out.tiers : f.tiers ?? [];
  const matchedTierIdx =
    out && activeTiers.length > 0
      ? typeof out.matchedTier === 'number'
        ? out.matchedTier
        : findClientMatchedTier(activeTiers, out.value)
      : -1;
  return (
    <section className="rs-exercise">
      <div className="rs-exercise-head">
        <h3>Bài tập giả định</h3>
      </div>
      <div className="rs-calculator ime-form">
        <div className="rs-calc-inputs">
          <Variables
            choices={choices}
            score={score}
            vars={f.vars}
            inputs={inputs}
            set={change}
            invalid={error}
          />
          <div className="rs-calc-toolbar">
            <div className="rs-row ime-actions">
              <button
                type="button"
                className="ash-btn"
                data-variant="primary"
                onClick={() => void calculate()}
              >
                Tính kết quả
              </button>
              <button
                type="button"
                className="ash-btn"
                data-variant="secondary"
                onClick={() => change({})}
              >
                Xóa dữ liệu thử
              </button>
            </div>
            <label className="rs-examples-wrap">
              <span>Điền từ ví dụ</span>
              <span className="rs-select-wrap">
                <select
                  className="rs-examples"
                  value={example}
                  onChange={(e) => {
                    const index = e.target.value;
                    if (index !== '') change(f.examples[Number(index)].inputs, index);
                  }}
                >
                  <option value="" disabled>
                    Chọn ví dụ
                  </option>
                  {f.examples.map((_, i) => (
                    <option key={i} value={i}>
                      Ví dụ {i + 1}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} aria-hidden="true" className="rs-select-chevron" />
              </span>
            </label>
          </div>
        </div>
        <div className="rs-result" data-has-result={out ? 'true' : undefined}>
          <div className="rs-result-primary" ref={resultRegion}>
            <strong className="rs-result-title">Kết quả</strong>
            <div aria-live="polite" aria-atomic="true">
              {out ? (
                <output aria-label="Kết quả bài tập" aria-describedby={disclaimerId}>
                  {out.value.replace('.', ',')} {out.unit}
                </output>
              ) : (
                <p className="rs-result-placeholder">Chưa có kết quả</p>
              )}
            </div>
            <small id={disclaimerId} className="sr-only">
              {banner}
            </small>
            {error && !error.field && <p role="alert">{error.text}</p>}
          </div>
          {out && (
            <div className="rs-result-steps">
              {score ? (
                (() => {
                  const activeFactors = f.vars.filter((v) => inputs[v.id]?.value === '1');
                  return (
                    <>
                      <span className="rs-summary-heading">
                        Ghi nhận {activeFactors.length} / {f.vars.length} tiêu chí dương tính
                      </span>
                      {activeFactors.length > 0 ? (
                        <ul className="rs-summary-list">
                          {activeFactors.map((v) => (
                            <li key={v.id}>{v.label || v.id}</li>
                          ))}
                        </ul>
                      ) : (
                        <p>Tất cả tiêu chí đều chọn Không</p>
                      )}
                    </>
                  );
                })()
              ) : (
                <>
                  <span className="rs-summary-heading">Thông số đầu vào</span>
                  <ul className="rs-summary-list">
                    {f.vars.map((v) => {
                      const rawVal = inputs[v.id]?.value ?? '';
                      const choiceLabel = choices?.[v.id]?.find((c) => c.value === rawVal)?.label;
                      return (
                        <li key={v.id}>
                          {v.label || v.id}: {choiceLabel ? `${choiceLabel} (${rawVal.replace('.', ',')} ${v.unit})` : `${rawVal.replace('.', ',')} ${v.unit}`}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          )}
        </div>
        {activeTiers.length > 0 && (
          <div className="rs-tiers-card" data-testid="mdcalc-tiers-table">
            <div className="rs-tiers-head">
              <strong>Đối chiếu phân tầng theo nguồn trích dẫn</strong>
              <span>Tham chiếu học tập (non-CDS)</span>
            </div>
            <div className="rs-tiers-list">
              {activeTiers.map((tier, idx) => {
                const isMatched = idx === matchedTierIdx;
                return (
                  <div
                    key={idx}
                    className="rs-tier-row"
                    data-tone={tier.tone ?? 'neutral'}
                    data-matched={isMatched ? 'true' : undefined}
                  >
                    <div className="rs-tier-range">
                      <strong>{tier.rangeLabel}</strong>
                      {isMatched && <span className="rs-tier-match-pill">Đang khớp</span>}
                    </div>
                    <p className="rs-tier-summary">{tier.summary}</p>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

const marks = { known: 'Nhớ đủ', again: 'Cần ôn', skip: 'Bỏ qua' };
const ratings = ['', 'Quên', 'Khó', 'Tốt', 'Dễ'];
const duration = (ms: number | null) =>
  ms == null
    ? 'Chưa ghi nhận'
    : ms < 1000
      ? 'Dưới 1 giây'
      : Math.round(ms / 1000).toLocaleString('vi-VN') + ' giây';
const progress = ({ step, stepTotal, stepTotalExact }: Run) =>
  stepTotal == null
    ? `Bước ${step.ordinal}`
    : stepTotalExact
      ? `Bước ${step.ordinal}/${stepTotal}`
      : `Bước ${step.ordinal} · tối đa ${stepTotal}`;
export function Practice({
  initial,
  close,
  onBack = close,
  open,
  onDataChanged,
}: {
  initial: Run;
  close: () => void;
  onBack?: () => void;
  open: (id: string) => void;
  onDataChanged?: () => void;
}) {
  const confirm = useConfirm();
  const [run, set] = useState(initial),
    [busyAction, setBusyAction] = useState<string | null>(null),
    [lastBusyAction, setLastBusyAction] = useState<string | null>(null),
    [choice, choose] = useState(''),
    [station, setStation] = useState<Detail>(),
    [stationError, setStationError] = useState<'gone' | 'failed' | null>(null),
    [reloading, setReloading] = useState(false),
    [enrolled, setEnrolled] = useState(false),
    [error, tell] = useState('');
  const busy = busyAction !== null;
  // Khóa nút đang giữ tiêu điểm sẽ thả tiêu điểm về body trong lúc chờ và TalkBack đọc lại từ đầu trang.
  // Vì vậy nút vừa bấm không khóa; `pending` đã chặn bấm lặp.
  const locked = (actionKey: string) => busy && busyAction !== actionKey;
  const showBusy = useDelayedBusy(busy, { resetImmediate: Boolean(error) });
  const showReloading = useDelayedBusy(reloading);
  const displayBusyAction = showBusy ? (busyAction ?? lastBusyAction) : null;
  const pending = useRef(false),
    inflightRef = useRef<Promise<void> | null>(null),
    start = useRef<number | null>(null),
    latest = useRef(run),
    suspend = useRef(false),
    liveRef = useRef(true),
    mountGen = useRef(getStoreGeneration()).current;
  useEffect(() => {
    liveRef.current = true;
    const unsubscribe = subscribeStoreGeneration(() => {
      pending.current = false;
      inflightRef.current = null;
      suspend.current = false;
      if (liveRef.current) setBusyAction(null);
    });
    return () => {
      liveRef.current = false;
      suspend.current = false;
      unsubscribe();
    };
  }, []);
  const title = useRef<HTMLHeadingElement>(null);
  const answer = useRef<HTMLParagraphElement>(null);
  const recalling = useRef(false);
  const again = useRef<HTMLButtonElement>(null);
  const stationSeq = useRef(0);
  const active = run.status === 'open' && !run.paused;
  useLayoutEffect(() => {
    latest.current = run;
    if (active && !run.step.revealed && !document.hidden) start.current = performance.now();
    if (active && document.hidden) pause();
  }, [run, active]);
  // Chỉ dời tiêu điểm khi màn thật sự đổi chỗ; dữ liệu mới của cùng một chỗ thì để yên.
  const place = [run.runId, run.status, run.step.ordinal, run.step.revealed, run.paused, run.log].join();
  useLayoutEffect(() => {
    // Vừa đối chiếu thì đọc tiếp từ đáp án, không quay lại câu dẫn.
    const compared = recalling.current && active && run.step.revealed;
    recalling.current = active && !run.step.revealed;
    (compared ? answer : title).current?.focus();
  }, [place]);
  function elapsed() {
    const before = start.current;
    start.current = null;
    return before == null ? undefined : Math.round(performance.now() - before);
  }
  async function act(action: string, data: object = {}, actionKey = action) {
    if (pending.current) return inflightRef.current ?? undefined;
    if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
    const pressedAt = performance.now();
    pending.current = true;
    setBusyAction(actionKey);
    setLastBusyAction(actionKey);
    tell('');
    const runPromise = (async () => {
      const r = latest.current;
      const op =
        action === 'restart'
          ? 'osce_start'
          : action === 'rate'
            ? 'osce_rate'
            : action === 'pause' || action === 'resume'
              ? 'osce_pause'
              : action === 'abandon'
                ? 'osce_finish'
                : 'osce_step';
      try {
        const res = await runStoreWrite(
          mountGen,
          () =>
            request<Run>(
              op,
              action === 'restart'
                ? data
                : {
                    runId: r.runId,
                    expectedSeq: r.seq,
                    action,
                    elapsed: elapsed(),
                    choice,
                    ...data,
                  },
            ),
          () => liveRef.current,
        );
        if (!res.executed || !liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
        const next = res.value;
        if (
          op === 'osce_rate' ||
          op === 'osce_start' ||
          next.status === 'done' ||
          next.status === 'abandoned'
        ) {
          onDataChanged?.();
        }
        await screenPause(pressedAt);
        if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
        if (next.status === 'abandoned') {
          close();
          return;
        }
        latest.current = next;
        set(next);
        if (action !== 'pause' && action !== 'resume') choose('');
      } catch (e) {
        if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
        tell(message(e));
        if (r.status === 'open' && !r.step.revealed && !r.paused) start.current = performance.now();
      } finally {
        pending.current = false;
        inflightRef.current = null;
        if (liveRef.current) setBusyAction(null);
        if (suspend.current) {
          suspend.current = false;
          if (liveRef.current && isStoreGenerationCurrent(mountGen)) pause();
        }
      }
    })();
    inflightRef.current = runPromise;
    return runPromise;
  }
  // Tổng kết cần biết trạm còn không, có lịch chưa và phiên bản nào là hiện hành.
  const done = run.status === 'done';
  async function loadStation(): Promise<Detail | undefined> {
    const n = ++stationSeq.current;
    const fresh = () =>
      n === stationSeq.current && liveRef.current && isStoreGenerationCurrent(mountGen);
    try {
      const d = await request<Detail>('resource_get', { itemId: run.itemId });
      if (!fresh()) return;
      setStation(d);
      setStationError(null);
      return d;
    } catch (e) {
      if (!fresh()) return;
      setStation(undefined);
      setStationError(String(e).split(': ')[0] === 'missing_resource' ? 'gone' : 'failed');
    }
  }
  useEffect(() => {
    if (!done) return;
    void loadStation();
    return () => {
      stationSeq.current++;
      setStation(undefined);
      setStationError(null);
      setEnrolled(false);
    };
  }, [done, run.runId]);
  // Đọc lại trạm ngay trước khi ghi để không gửi phiên bản cũ.
  async function withStation(actionKey: string, write: (d: Detail) => Promise<void>) {
    if (pending.current || !liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
    pending.current = true;
    setBusyAction(actionKey);
    setLastBusyAction(actionKey);
    tell('');
    const d = await loadStation();
    pending.current = false;
    if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
    if (d && !conflictOf(d)) await write(d);
    else setBusyAction(null);
  }
  const restart = () =>
    withStation('restart', async (d) =>
      act('restart', { itemId: d.itemId, revisionId: d.heads[0].revisionId, mode: 'free' }),
    );
  const enroll = () =>
    withStation('schedule', async (d) => {
      pending.current = true;
      try {
        if (d.due == null) {
          const res = await runStoreWrite(
            mountGen,
            () =>
              request('resource_schedule', {
                itemId: d.itemId,
                baseRevisionId: d.heads[0].revisionId,
                enabled: true,
              }),
            () => liveRef.current,
          );
          if (!res.executed || !liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
          onDataChanged?.();
        }
        setEnrolled(true);
      } catch (e) {
        if (liveRef.current && isStoreGenerationCurrent(mountGen)) tell(message(e));
      } finally {
        pending.current = false;
        if (liveRef.current) setBusyAction(null);
      }
    });
  async function retryStation() {
    if (reloading || pending.current) return;
    setReloading(true);
    await loadStation();
    if (liveRef.current) setReloading(false);
  }
  useEffect(() => {
    // Nút vừa bấm biến mất nên chuyển tiêu điểm sang chỗ còn dùng được.
    if (busy || reloading || document.activeElement !== document.body) return;
    if (done) (again.current?.disabled ? title : again).current?.focus();
  }, [enrolled, stationError, busy, reloading]);
  function pause() {
    if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
    const r = latest.current;
    if (r.status !== 'open' || r.paused) return;
    if (pending.current) {
      suspend.current = true;
      return;
    }
    void act('pause');
  }
  useEffect(() => {
    if (!active || run.step.revealed) return;
    const reveal = (e: KeyboardEvent) => {
      if (
        !isSingleKeyShortcut(e, ' ', document.activeElement, false) ||
        e.defaultPrevented ||
        e.repeat ||
        e.shiftKey ||
        document.hidden ||
        document.querySelector('dialog[open]') ||
        document.activeElement !== title.current ||
        (e.target instanceof Element &&
          e.target.closest('button, input, textarea, select, [contenteditable]'))
      )
        return;
      e.preventDefault();
      void act('reveal');
    };
    window.addEventListener('keydown', reveal);
    return () => window.removeEventListener('keydown', reveal);
  }, [active, run]);
  useEffect(() => {
    const visibility = () => {
      if (document.hidden) pause();
    };
    const overlay = new MutationObserver(() => {
      if (document.querySelector('dialog[open]:not(.ash-confirm)')) pause();
    });
    overlay.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
      childList: true,
    });
    const leave = (e: Event) => {
      if (latest.current.status !== 'open') return;
      e.preventDefault();
      const resume = (e as CustomEvent<() => void>).detail;
      void confirm({
        title: 'Tạm dừng và rời lượt luyện?',
        message: 'Bạn có thể tiếp tục từ bước hiện tại khi quay lại trạm.',
        accept: 'Tạm dừng và rời',
        cancel: 'Ở lại',
        variant: 'primary',
      }).then(async (ok) => {
        if (!ok) return;
        while (inflightRef.current) {
          await inflightRef.current;
        }
        if (latest.current.status !== 'open') return;
        if (!latest.current.paused) await act('pause');
        if (latest.current.paused) resume?.();
      });
    };
    window.addEventListener('resource-leave', leave);
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      overlay.disconnect();
      window.removeEventListener('blur', pause);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('resource-leave', leave);
    };
  }, []);
  useBackLayer(true, () => {
    const source = document.querySelector<HTMLDetailsElement>('.rs-practice details[open]');
    if (source) {
      source.open = false;
      source.querySelector('summary')?.focus();
    } else if (latest.current.status === 'done') {
      if (!pending.current) onBack();
    } else requestLeave(onBack);
    return 'handled';
  });
  const steps = run.steps ?? [];
  const unrated = run.scheduled && !!run.intervals?.length;
  const stationNote =
    stationError === 'gone'
      ? 'Trạm này không còn trong kho.'
      : stationError
        ? 'Chưa đọc được trạm. Hãy thử lại để luyện tiếp hoặc xem lịch ôn.'
        : station && conflictOf(station)
          ? message('conflict')
          : null;
  // Lỗi đọc tạm thời không khóa: nút tự đọc lại trạm trước khi mở phiên mới.
  const blocked = stationNote !== null && stationError !== 'failed';
  const counts = (m: Mark) => steps.filter((s) => s.mark === m).length;
  return (
    <section className="rs-panel rs-practice">
      <small>
        {run.scheduled ? 'Ôn theo lịch' : 'Luyện tự do'} · {run.sourceLabel}
      </small>
      <h2>{run.title}</h2>
      <p>{run.scope}</p>
      {error && <p role="alert">{error}</p>}
      {run.status === 'done' ? (
        <>
          <h3 ref={title} tabIndex={-1}>
            Nhớ đủ {counts('known')}/{steps.length} bước · Cần ôn {counts('again')} · Bỏ qua{' '}
            {counts('skip')}
          </h3>
          <ol>
            {steps.map((s) => (
              <li key={s.ordinal}>
                <strong>
                  {s.ordinal}. {s.prompt}
                </strong>{' '}
                {s.choice && ' → ' + s.choice}
                <p>
                  {marks[s.mark]} · {duration(s.elapsed)}
                </p>
              </li>
            ))}
          </ol>
          {unrated && (
            <>
              <h3>Tự chấm toàn trạm</h3>
              <p id="rs-rate-first">Chấm xong mới luyện lại được.</p>
              <div className="rs-row">
                {run.intervals!.map((v) => (
                  <button
                    type="button"
                    className="ash-btn"
                    data-variant="secondary"
                    disabled={locked(`rate:${v.rating}`)}
                    {...busyButtonProps(displayBusyAction === `rate:${v.rating}`)}
                    key={v.rating}
                    onClick={() => void act('rate', { rating: v.rating }, `rate:${v.rating}`)}
                  >
                    {ratings[v.rating]} · {v.labelVi}
                  </button>
                ))}
              </div>
            </>
          )}
          {run.log ? (
            <p>Đã ghi lượt ôn · Hạn mới {date(run.due!)}</p>
          ) : (
            run.scheduled &&
            !run.intervals && (
              <p>Lịch hoặc phiên bản đã thay đổi. Kiểm tra lại trạm trước khi ôn.</p>
            )
          )}
          {enrolled && <p role="status">Đã đưa vào lịch ôn.</p>}
          {stationNote && (
            <div className="rs-row">
              <span id="rs-station-note" role="status">
                {stationNote}
              </span>
              {stationError === 'failed' && (
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="secondary"
                  {...busyButtonProps(showReloading)}
                  onClick={() => void retryStation()}
                >
                  Thử lại
                </button>
              )}
            </div>
          )}
          <div className="rs-row">
            <button
              ref={again}
              type="button"
              className="ash-btn"
              data-variant={unrated || blocked ? 'secondary' : 'primary'}
              disabled={locked('restart') || unrated || blocked}
              aria-describedby={
                blocked ? 'rs-station-note' : unrated ? 'rs-rate-first' : undefined
              }
              {...busyButtonProps(displayBusyAction === 'restart')}
              onClick={() => void restart()}
            >
              Luyện lại
            </button>
            {station && !blocked && station.due == null && !enrolled && (
              <button
                type="button"
                className="ash-btn"
                data-variant="secondary"
                disabled={locked('schedule')}
                {...busyButtonProps(displayBusyAction === 'schedule')}
                onClick={() => void enroll()}
              >
                Đưa vào lịch ôn
              </button>
            )}
            <button
              type="button"
              className="ash-btn"
              data-variant="secondary"
              disabled={stationError === 'gone'}
              onClick={() => open(run.itemId)}
            >
              Xem trạm và nguồn
            </button>
            <button type="button" className="ash-btn" data-variant="ghost" onClick={close}>
              {unrated ? 'Kết thúc không chấm' : 'Về danh mục'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="rs-row rs-progress">
            <span id="rs-progress">
              <strong>{progress(run)}</strong>
            </span>
            {!run.paused && (
              <button
                type="button"
                className="ash-btn"
                data-variant="secondary"
                data-size="sm"
                disabled={locked('pause')}
                {...busyButtonProps(displayBusyAction === 'pause')}
                onClick={pause}
              >
                Tạm dừng
              </button>
            )}
          </div>
          {run.paused ? (
            <div className="rs-paused ash-paper-surface">
              <h3 ref={title} tabIndex={-1} aria-describedby="rs-progress">
                Đã tạm dừng
              </h3>
              <p>Thời gian nhớ lại ở bước này · {duration(run.step.elapsed)}</p>
              <div className="rs-row">
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="primary"
                  disabled={locked('resume')}
                  {...busyButtonProps(displayBusyAction === 'resume')}
                  onClick={() => void act('resume')}
                >
                  Tiếp tục
                </button>
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="secondary"
                  disabled={busy}
                  onClick={() => open(run.itemId)}
                >
                  Xem toàn bộ trạm
                </button>
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="ghost"
                  disabled={busy}
                  onClick={close}
                >
                  Về danh mục
                </button>
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="ghost"
                  disabled={locked('abandon')}
                  onClick={async () => {
                    if (pending.current) return;
                    if (
                      (await confirm({
                        title: 'Bỏ lượt đang luyện?',
                        message: 'Không thể tiếp tục lượt này. Lịch ôn sẽ giữ nguyên.',
                        accept: 'Bỏ lượt',
                        cancel: 'Giữ lượt',
                      })) &&
                      latest.current.seq === run.seq
                    )
                      void act('abandon', { confirmed: true });
                  }}
                >
                  Bỏ lượt
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="rs-recall ash-paper-surface reading-copy">
                <h3 ref={title} tabIndex={-1} aria-describedby="rs-progress">
                  {run.prompt}
                </h3>
                {!run.step.revealed ? (
                  <>
                    <p>Tự kể lại bước này trước khi xem đáp án.</p>
                    <div className="rs-row">
                      <button
                        type="button"
                        className="ash-btn"
                        data-variant="primary"
                        aria-keyshortcuts="Space"
                        disabled={locked('reveal')}
                        {...busyButtonProps(displayBusyAction === 'reveal')}
                        onClick={() => void act('reveal')}
                      >
                        Đối chiếu
                      </button>
                      {run.canSkip && (
                        <button
                          type="button"
                          className="ash-btn"
                          data-variant="ghost"
                          disabled={locked('advance:skip')}
                          {...busyButtonProps(displayBusyAction === 'advance:skip')}
                          onClick={() => void act('advance', { mark: 'skip' }, 'advance:skip')}
                        >
                          Bỏ qua
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <p ref={answer} tabIndex={-1}>{run.answer}</p>
                    {run.source && (
                      <details>
                        <summary>
                          <span>Xem nguồn</span>
                          <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
                        </summary>
                        <Citation s={run.source} />
                      </details>
                    )}
                    {(run.edges?.length ?? 0) > 1 && (
                      <fieldset>
                        <legend>Chọn tình tiết</legend>
                        {run.edges!.map((e) => (
                          <label className="rs-check" key={e.label}>
                            <input
                              type="radio"
                              name="branch"
                              checked={choice === e.label}
                              onChange={() => choose(e.label)}
                            />
                            {e.label}
                          </label>
                        ))}
                        <p role="status">{run.edges!.find((e) => e.label === choice)?.reason}</p>
                      </fieldset>
                    )}
                    <div className="rs-row">
                      {keys(marks).map((mark) => (
                        <button
                          type="button"
                          className="ash-btn"
                          data-variant="secondary"
                          key={mark}
                          disabled={locked(`advance:${mark}`) || ((run.edges?.length ?? 0) > 1 && !choice)}
                          {...busyButtonProps(displayBusyAction === `advance:${mark}`)}
                          onClick={() => void act('advance', { mark }, `advance:${mark}`)}
                        >
                          {marks[mark]}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              {!run.scheduled && run.step.ordinal > 1 && (
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="ghost"
                  data-size="sm"
                  disabled={locked('back')}
                  onClick={async () => {
                    if (pending.current) return;
                    if (
                      (await confirm({
                        title: 'Chọn lại nhánh?',
                        message: 'Kết quả từ bước trước sẽ bị xóa khi bạn quay lại.',
                        accept: 'Bỏ kết quả và quay lại',
                        cancel: 'Giữ kết quả',
                      })) &&
                      latest.current.seq === run.seq
                    )
                      void act('back', { confirmed: true });
                  }}
                >
                  Quay lại bước trước
                </button>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
