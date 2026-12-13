import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  date,
  keys,
  message,
  request,
  sourceFields,
  type Run,
  type Mark,
  type Source,
  type Inputs,
  type InputChoices,
  type Formula,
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

export function Calculate({
  f,
  score,
  itemId,
  revisionId,
  choices,
}: {
  choices?: InputChoices;
  f: Formula;
  score: boolean;
  itemId: string;
  revisionId: string;
}) {
  const [inputs, update] = useState<Inputs>({}),
    [error, tell] = useState(''),
    [out, set] = useState<{ steps: string[]; value: string; unit: string }>();
  const seq = useRef(0);
  function change(v: Inputs) {
    seq.current++;
    update(v);
    tell('');
    set(undefined);
  }
  useEffect(
    () => () => {
      seq.current++;
    },
    [],
  );
  async function calculate() {
    const current = ++seq.current;
    set(undefined);
    tell('');
    try {
      const result = await request<{ revisionId: string; steps: string[]; value: string; unit: string }>(
        'resource_calculate',
        { itemId, revisionId, inputs },
      );
      if (current === seq.current && revisionId === result.revisionId) set(result);
    } catch (e) {
      if (current === seq.current) tell(message(e));
    }
  }
  return (
    <section className="rs-exercise">
      <h3>Bài tập giả định</h3>
      <div className="rs-row">
        {f.examples.map((ex, i) => (
          <button key={i} onClick={() => change(ex.inputs)}>
            Ví dụ {i + 1}
          </button>
        ))}
      </div>
      <Variables choices={choices} score={score} vars={f.vars} inputs={inputs} set={change} invalid={error} />
      <div className="rs-row">
        <button className="rs-primary" onClick={() => void calculate()}>
          Tính kết quả
        </button>
        <button onClick={() => change({})}>Xóa dữ liệu thử</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {out && (
        <output>
          <h2>
            {out.value.replace('.', ',')} {out.unit}
          </h2>
          {out.steps.map((s, i) => (
            <p key={i}>{s}</p>
          ))}
        </output>
      )}
    </section>
  );
}

const marks = { known: 'Nhớ đủ', again: 'Cần ôn', skip: 'Bỏ qua' };
const ratings = ['', 'Quên', 'Khó', 'Tốt', 'Dễ'];
export function Practice({
  initial,
  close,
  open,
}: {
  initial: Run;
  close: () => void;
  open: (id: string) => void;
}) {
  const [run, set] = useState(initial),
    [busy, lock] = useState(false),
    [choice, choose] = useState(''),
    [error, tell] = useState('');
  const pending = useRef(false),
    start = useRef<number | null>(null),
    latest = useRef(run),
    suspend = useRef(false);
  const title = useRef<HTMLHeadingElement>(null);
  const active = run.status === 'open' && !run.paused;
  useLayoutEffect(() => {
    latest.current = run;
    if (active && !run.step.revealed && !document.hidden) start.current = performance.now();
    title.current?.focus();
    if (active && document.hidden) pause();
  }, [run, active]);
  function elapsed() {
    const before = start.current;
    start.current = null;
    return before == null ? undefined : Math.round(performance.now() - before);
  }
  async function act(action: string, data: object = {}) {
    if (pending.current) return;
    pending.current = true;
    lock(true);
    tell('');
    const r = latest.current;
    const op =
      action === 'rate'
        ? 'osce_rate'
        : action === 'pause' || action === 'resume'
          ? 'osce_pause'
          : action === 'abandon'
            ? 'osce_finish'
            : 'osce_step';
    try {
      const next = await request<Run>(op, {
        runId: r.runId,
        expectedSeq: r.seq,
        action,
        elapsed: elapsed(),
        choice,
        ...data,
      });
      if (next.status === 'abandoned') {
        close();
        return;
      }
      latest.current = next;
      set(next);
      choose('');
    } catch (e) {
      tell(message(e));
      if (!r.step.revealed && !r.paused) start.current = performance.now();
    } finally {
      pending.current = false;
      lock(false);
      if (suspend.current) {
        suspend.current = false;
        pause();
      }
    }
  }
  function pause() {
    const r = latest.current;
    if (r.status !== 'open' || r.paused) return;
    if (pending.current) {
      suspend.current = true;
      return;
    }
    void act('pause');
  }
  useEffect(() => {
    const visibility = () => {
      if (document.hidden) pause();
    };
    const overlay = new MutationObserver(() => {
      if (document.querySelector('dialog[open]')) pause();
    });
    overlay.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
      childList: true,
    });
    const leave = (e: Event) => {
      pause();
      if (latest.current.status === 'open' && !window.confirm('Tạm dừng và rời lượt luyện?'))
        e.preventDefault();
    };
    const back = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      const source = document.querySelector<HTMLDetailsElement>('.rs-practice details[open]');
      if (source) {
        source.open = false;
        source.querySelector('summary')?.focus();
        return;
      }
      pause();
      if (latest.current.status === 'done' || window.confirm('Tạm dừng và về danh mục?')) close();
    };
    window.addEventListener('resource-leave', leave);
    window.addEventListener('resource-back', back);
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      overlay.disconnect();
      window.removeEventListener('blur', pause);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('resource-leave', leave);
      window.removeEventListener('resource-back', back);
    };
  }, []);
  const steps = run.steps ?? [];
  const counts = (m: Mark) => steps.filter((s) => s.mark === m).length;
  return (
    <section className="rs-panel rs-practice">
      <small>
        {run.scheduled ? 'Ôn theo lịch' : 'Luyện tự do'} · {run.sourceLabel}
      </small>
      <h2 ref={title} tabIndex={-1}>
        {run.title}
      </h2>
      <p>{run.scope}</p>
      {error && <p role="alert">{error}</p>}
      {run.status === 'done' ? (
        <>
          <h3>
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
                  {marks[s.mark]} ·{' '}
                  {s.elapsed == null
                    ? 'Chưa ghi nhận'
                    : (s.elapsed / 1000).toLocaleString('vi-VN') + ' giây'}
                </p>
              </li>
            ))}
          </ol>
          {run.intervals && (
            <>
              <h3>Tự chấm toàn trạm</h3>
              <div className="rs-row">
                {run.intervals.map((v) => (
                  <button
                    disabled={busy}
                    key={v.rating}
                    onClick={() => void act('rate', { rating: v.rating })}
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
            !run.intervals && <p>Lịch hoặc phiên bản đã thay đổi. Kiểm tra lại trạm trước khi ôn.</p>
          )}
          <div className="rs-row">
            <button onClick={() => open(run.itemId)}>Xem trạm và nguồn</button>
            <button onClick={close}>{run.intervals ? 'Kết thúc không chấm' : 'Về danh mục'}</button>
          </div>
        </>
      ) : (
        <>
          <div className="rs-row">
            <strong>Bước {run.step.ordinal}</strong>
            <button disabled={busy} onClick={() => void act(run.paused ? 'resume' : 'pause')}>
              {run.paused ? 'Tiếp tục' : 'Tạm dừng'}
            </button>
          </div>
          {run.paused ? (
            <div className="rs-row">
              <button onClick={() => open(run.itemId)}>Xem toàn bộ trạm</button>
              <button onClick={close}>Về danh mục</button>
              <button
                disabled={busy}
                onClick={() => {
                  if (window.confirm('Bỏ lượt đang luyện? Lịch ôn sẽ giữ nguyên.'))
                    void act('abandon', { confirmed: true });
                }}
              >
                Bỏ lượt
              </button>
            </div>
          ) : (
            <>
              <div className="rs-recall">
                <h3>{run.prompt}</h3>
                {!run.step.revealed ? (
                  <>
                    <p>Tự kể lại bước này trước khi xem đáp án.</p>
                    <button className="rs-primary" disabled={busy} onClick={() => void act('reveal')}>
                      Đối chiếu
                    </button>
                    {run.canSkip && (
                      <button disabled={busy} onClick={() => void act('advance', { mark: 'skip' })}>
                        Bỏ qua
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <p>{run.answer}</p>
                    {run.source && (
                      <details>
                        <summary>Xem nguồn</summary>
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
                        <p>{run.edges!.find((e) => e.label === choice)?.reason}</p>
                      </fieldset>
                    )}
                    <div className="rs-row">
                      {keys(marks).map((mark) => (
                        <button
                          key={mark}
                          disabled={busy || ((run.edges?.length ?? 0) > 1 && !choice)}
                          onClick={() => void act('advance', { mark })}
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
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm('Quay lại và bỏ kết quả từ bước trước để chọn lại nhánh?'))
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
