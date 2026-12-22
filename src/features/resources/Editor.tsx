import { ChevronDown } from 'lucide-react';
import { useBackLayer } from '../../app/backStack';
import { useConfirm } from '../../app/ConfirmDialog';
import {
  getStoreGeneration,
  isStoreGenerationCurrent,
  runStoreWrite,
  subscribeStoreGeneration,
} from '../../lib/storeGeneration';
import { busyButtonProps, useDelayedBusy } from '../../lib/useDelayedBusy';
import { useEffect, useId, useRef, useState } from 'react';
import {
  create,
  drugFields,
  expression,
  formula,
  keys,
  kinds,
  message,
  request,
  source,
  sourceFields,
  step,
  uid,
  variable,
  type Body,
  type Draft,
  type Expr,
  type Formula,
  type Inputs,
  type InputChoices,
  type Variable,
} from './model';
const units = ['1', 'cm', 'kg', 'mg', 'µg', 'mL', 'phút', 'giờ', 'điểm'];
function Unit({ value, set }: { value: string; set: (v: string) => void }) {
  return (
    <label>
      Đơn vị
      <select value={value} onChange={(e) => set(e.target.value)}>
        {units.map((u) => (
          <option key={u}>{u}</option>
        ))}
      </select>
    </label>
  );
}
export function Variables({
  vars,
  inputs,
  set,
  score,
  invalid,
  choices,
}: {
  choices?: InputChoices;
  vars: Variable[];
  inputs: Inputs;
  set: (v: Inputs) => void;
  score: boolean;
  invalid?: { field: string; text: string };
}) {
  const errorId = useId();
  const fields = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (invalid) fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [invalid]);
  return (
    <div className="rs-fields" ref={fields}>
      {vars.map((v) => {
        const change = (value: string) => set({ ...inputs, [v.id]: { value, unit: v.unit } });
        const value = inputs[v.id]?.value ?? '';
        const error = invalid?.field === v.id ? invalid.text : '';
        const validation = error ? { 'aria-invalid': true, 'aria-describedby': errorId } : {};
        return (
          <div key={v.id}>
            <label>
              {v.label || v.id} · {v.unit}
              {choices?.[v.id] ? (
                <select {...validation} value={value} onChange={(e) => change(e.target.value)}>
                  <option value="">Chưa chọn</option>
                  {choices[v.id].map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : score ? (
                <select {...validation} value={value} onChange={(e) => change(e.target.value)}>
                  <option value="">Chưa trả lời</option>
                  <option value="0">Không</option>
                  <option value="1">Có</option>
                </select>
              ) : (
                <input
                  {...validation}
                  autoComplete="off"
                  inputMode="decimal"
                  placeholder={v.min + ' – ' + v.max}
                  value={value}
                  onChange={(e) => change(e.target.value)}
                />
              )}
            </label>
            {error && (
              <small id={errorId} role="alert">
                {error}
              </small>
            )}
          </div>
        );
      })}
    </div>
  );
}
function Tree({
  node,
  vars,
  set,
  depth = 1,
}: {
  node: Expr;
  vars: Variable[];
  set: (v: Expr) => void;
  depth?: number;
}) {
  const leaf: Expr = { op: 'var', id: vars[0].id };
  return (
    <fieldset className="rs-tree">
      <div className="rs-row">
        <label>
          Thành phần
          <select
            value={node.op}
            onChange={(e) => {
              const op = e.target.value as Expr['op'];
              set(
                op === 'var'
                  ? leaf
                  : op === 'const'
                    ? { op, value: '', unit: '1' }
                    : { op, left: node, right: leaf },
              );
            }}
          >
            <option value="var">Biến</option>
            <option value="const">Hằng số</option>
            {['+', '-', '*', '/'].map((op) => (
              <option key={op} disabled={depth >= 12}>
                {op}
              </option>
            ))}
          </select>
        </label>
        {node.op === 'var' ? (
          <label>
            Chọn biến
            <select value={node.id} onChange={(e) => set({ ...node, id: e.target.value })}>
              {vars.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.id} · {v.label}
                </option>
              ))}
            </select>
          </label>
        ) : node.op === 'const' ? (
          <>
            <label>
              Giá trị
              <input value={node.value} onChange={(e) => set({ ...node, value: e.target.value })} />
            </label>
            <Unit value={node.unit} set={(unit) => set({ ...node, unit })} />
          </>
        ) : null}
      </div>
      {'left' in node && (
        <>
          <Tree
            depth={depth + 1}
            node={node.left}
            vars={vars}
            set={(left) => set({ ...node, left })}
          />
          <strong>{node.op}</strong>
          <Tree
            depth={depth + 1}
            node={node.right}
            vars={vars}
            set={(right) => set({ ...node, right })}
          />
        </>
      )}
    </fieldset>
  );
}
function FormulaEditor({
  f,
  score,
  set,
}: {
  f: Formula;
  score: boolean;
  set: (f: Formula) => void;
}) {
  function variables(vars: Variable[]) {
    function sum(v: Variable[]): Expr {
      const mid = Math.floor(v.length / 2);
      return v.length === 1
        ? { op: 'var', id: v[0].id }
        : { op: '+', left: sum(v.slice(0, mid)), right: sum(v.slice(mid)) };
    }
    const expr = score ? sum(vars) : f.expr;
    set({
      ...f,
      vars,
      expr,
      examples: f.examples.map((ex) => ({
        ...ex,
        inputs: Object.fromEntries(
          vars
            .filter((v) => ex.inputs[v.id])
            .map((v) => [v.id, { ...ex.inputs[v.id], unit: v.unit }]),
        ),
      })),
    });
  }
  return (
    <>
      <h3>{score ? 'Tiêu chí cộng điểm' : 'Biến và đơn vị'}</h3>
      {f.vars.map((v, i) => {
        const update = (p: Partial<Variable>) =>
          variables(f.vars.map((x) => (x === v ? { ...x, ...p } : x)));
        return (
          <div className="rs-row" key={v.id}>
            <label>
              {v.id} · Tên
              <input value={v.label} onChange={(e) => update({ label: e.target.value })} />
            </label>
            {!score && (
              <>
                <Unit value={v.unit} set={(unit) => update({ unit })} />
                {(['min', 'max'] as const).map((k) => (
                  <label key={k}>
                    {k === 'min' ? 'Tối thiểu' : 'Tối đa'}
                    <input value={v[k]} onChange={(e) => update({ [k]: e.target.value })} />
                  </label>
                ))}
              </>
            )}
            <button
              type="button"
              className="ash-btn"
              data-variant="ghost"
              data-size="sm"
              disabled={f.vars.length === 1}
              onClick={() => variables(f.vars.filter((_, j) => i !== j))}
            >
              Bỏ {v.id}
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="ash-btn"
        data-variant="secondary"
        data-size="sm"
        disabled={f.vars.length >= 16}
        onClick={() => {
          let i = 2;
          while (f.vars.some((v) => v.id === 'x' + i)) i++;
          variables([...f.vars, variable('x' + i, score)]);
        }}
      >
        Thêm {score ? 'tiêu chí' : 'biến'}
      </button>
      <h3>Biểu thức · {expression(f.expr)}</h3>
      {!score && (
        <>
          <Tree node={f.expr} vars={f.vars} set={(expr) => set({ ...f, expr })} />
          <div className="rs-row">
            <Unit value={f.unit} set={(unit) => set({ ...f, unit })} />
            <label>
              Chữ số thập phân
              <input
                type="number"
                min={0}
                max={8}
                value={f.digits}
                onChange={(e) => set({ ...f, digits: Number(e.target.value) })}
              />
            </label>
          </div>
        </>
      )}
      {f.examples.map((ex, i) => {
        const update = (p: Partial<typeof ex>) =>
          set({ ...f, examples: f.examples.map((x) => (x === ex ? { ...x, ...p } : x)) });
        return (
          <fieldset key={i}>
            <legend>Ví dụ kiểm chứng {i + 1}</legend>
            <Variables
              vars={f.vars}
              inputs={ex.inputs}
              set={(inputs) => update({ inputs })}
              score={score}
            />
            <label>
              Kết quả mong đợi · {f.unit}
              <input value={ex.expected} onChange={(e) => update({ expected: e.target.value })} />
            </label>
          </fieldset>
        );
      })}
    </>
  );
}
export type OsceViewMode = 'flow' | 'rubric';

export function splitClinicalBullets(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }
  const parts = trimmed
    .split(/\n+/)
    .flatMap((line) => line.trim().split(/(?<=[.!?])\s+(?=[\p{Lu}0-9])/u))
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    return parts;
  }
  const merged: string[] = [];
  for (const item of parts) {
    const prev = merged[merged.length - 1];
    if (prev && prev.length <= 12) {
      merged[merged.length - 1] = `${prev} ${item}`;
    } else {
      merged.push(item);
    }
  }
  return merged;
}

export function Preview({
  body: b,
  osceViewMode = 'flow',
  stationKey,
}: {
  body: Body;
  osceViewMode?: OsceViewMode;
  stationKey?: string;
}) {
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  useEffect(() => {
    setCheckedMap({});
  }, [stationKey, b.title]);

  const indexById = new Map(b.nodes.map((n, idx) => [n.id, idx]));
  const incomingCount = new Map<string, number>();
  const incomingBranchTag = new Map<string, string>();
  for (const node of b.nodes) {
    for (const edge of node.edges) {
      incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
      if (node.kind === 'branch' && edge.label.trim() && !incomingBranchTag.has(edge.target)) {
        incomingBranchTag.set(edge.target, edge.label.trim());
      }
    }
  }

  const renderBullets = (answer: string) => {
    const bullets = splitClinicalBullets(answer);
    if (bullets.length === 0) {
      return null;
    }
    return (
      <ul className="rs-step-bullets">
        {bullets.map((line, idx) => (
          <li key={idx}>{line}</li>
        ))}
      </ul>
    );
  };

  const renderRubric = () => {
    const stepBullets = b.nodes.map((n) => splitClinicalBullets(n.answer));
    const totalCount = stepBullets.reduce((sum, list) => sum + list.length, 0);
    const doneCount = b.nodes.reduce(
      (sum, n, idx) =>
        sum + stepBullets[idx].filter((_, bIdx) => Boolean(checkedMap[`${n.id}:${bIdx}`])).length,
      0,
    );

    return (
      <div className="rs-rubric-wrap">
        <div className="rs-rubric-bar">
          <span className="rs-rubric-desc">
            <strong>Phiếu chấm chuẩn giám khảo</strong> · Tự tick ý đã nêu khi chạy trạm
          </span>
          <div className="rs-rubric-stats">
            <span
              data-testid="osce-rubric-progress"
              className="rs-rubric-progress"
              data-complete={totalCount > 0 && doneCount === totalCount ? 'true' : undefined}
            >
              Đã đạt {doneCount} / {totalCount} ý
            </span>
            <button
              type="button"
              data-testid="osce-rubric-reset"
              className="ash-btn rs-rubric-reset-btn"
              data-variant="secondary"
              data-size="sm"
              disabled={doneCount === 0}
              onClick={() => setCheckedMap({})}
            >
              Đặt lại
            </button>
          </div>
        </div>
        <table className="rs-rubric-table">
          <thead>
            <tr>
              <th>Bước</th>
              <th>Tình huống / Câu hỏi giám khảo</th>
              <th>Checklist ý chuẩn cần nêu</th>
            </tr>
          </thead>
          <tbody>
            {b.nodes.map((n, i) => {
              const stepCode = String(i + 1).padStart(2, '0');
              const tag = incomingBranchTag.get(n.id) ?? (n.kind === 'end' ? 'Bàn giao' : '');
              const bullets = stepBullets[i];
              return (
                <tr className="rs-node" id={`rs-step-${n.id}`} key={n.id}>
                  <td data-col="Bước" className="rs-rubric-step-cell">
                    <span className="rs-step-badge">{stepCode}</span>
                    {tag && <span className="rs-rubric-tag">{tag}</span>}
                  </td>
                  <td data-col="Tình huống" className="rs-rubric-prompt-cell">
                    <p>{n.prompt}</p>
                    {n.kind === 'branch' && n.edges.length > 0 && (
                      <div className="rs-rubric-branch-hints">
                        {n.edges.map((e, j) => {
                          const targetIdx = indexById.get(e.target);
                          return (
                            <span key={j} className="rs-rubric-branch-chip">
                              {e.label}
                              {targetIdx != null ? ` → ${String(targetIdx + 1).padStart(2, '0')}` : ''}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </td>
                  <td data-col="Checklist ý chuẩn" className="rs-rubric-checks-cell">
                    {bullets.map((line, bIdx) => {
                      const key = `${n.id}:${bIdx}`;
                      const checked = Boolean(checkedMap[key]);
                      return (
                        <label
                          key={key}
                          className={`rs-rubric-check${checked ? ' is-checked' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setCheckedMap((prev) => ({
                                ...prev,
                                [key]: !prev[key],
                              }))
                            }
                          />
                          <span>{line}</span>
                        </label>
                      );
                    })}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  const renderFlow = () => {
    const consumedIds = new Set<string>();
    const elements: import('react').ReactNode[] = [];
    const primarySourceId = b.sources[0]?.sourceId;

    for (let i = 0; i < b.nodes.length; i += 1) {
      const n = b.nodes[i];
      if (consumedIds.has(n.id)) {
        continue;
      }

      const first = b.nodes[i + 1];
      const second = b.nodes[i + 2];
      const isParallelPair = Boolean(
        n.kind === 'branch' &&
          n.edges.length === 2 &&
          first &&
          second &&
          first.id === n.edges[0].target &&
          second.id === n.edges[1].target &&
          first.kind !== 'branch' &&
          second.kind !== 'branch' &&
          incomingCount.get(first.id) === 1 &&
          incomingCount.get(second.id) === 1 &&
          ((first.kind === 'end' && second.kind === 'end') ||
            (Boolean(first.edges[0]?.target) && first.edges[0]?.target === second.edges[0]?.target)),
      );

      if (isParallelPair && first && second) {
        consumedIds.add(first.id);
        consumedIds.add(second.id);
      }

      const stepCode = String(i + 1).padStart(2, '0');
      const altSource =
        b.sources.length > 1 && n.source !== primarySourceId
          ? b.sources.find((s) => s.sourceId === n.source)?.title
          : undefined;
      const singleNext = n.edges.length === 1 ? n.edges[0] : null;
      const showSingleEdge = Boolean(
        singleNext &&
          (singleNext.target !== b.nodes[i + 1]?.id || Boolean(singleNext.reason.trim())),
      );

      elements.push(
        <div className="rs-flow-block" key={n.id}>
          <article
            id={`rs-step-${n.id}`}
            className={`rs-node${n.kind === 'end' ? ' rs-node-end' : ''}${n.kind === 'branch' ? ' rs-node-branch' : ''}`}
          >
            <div className="rs-step-head">
              <span className="rs-step-badge">{stepCode}</span>
              <h3>{n.prompt}</h3>
              {altSource && <small className="rs-step-source">{altSource}</small>}
            </div>
            {renderBullets(n.answer)}
            {showSingleEdge && singleNext && (
              <p className="rs-step-next">
                {singleNext.label || 'Tiếp'} → Bước{' '}
                {String((indexById.get(singleNext.target) ?? i + 1) + 1).padStart(2, '0')}
                {singleNext.reason ? ` · ${singleNext.reason}` : ''}
              </p>
            )}
            {n.kind === 'branch' && !isParallelPair && n.edges.length > 0 && (
              <div className="rs-decision-grid">
                {n.edges.map((e, j) => {
                  const targetIdx = indexById.get(e.target);
                  return (
                    <button
                      key={j}
                      type="button"
                      className="ash-btn rs-decision-chip"
                      data-variant="secondary"
                      onClick={() => {
                        const behavior =
                          typeof window !== 'undefined' &&
                          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
                            ? 'instant'
                            : 'smooth';
                        document
                          .getElementById(`rs-step-${e.target}`)
                          ?.scrollIntoView?.({ behavior, block: 'nearest' });
                      }}
                    >
                      <span className="rs-decision-label">
                        {e.label || 'Nhánh'} → Bước{' '}
                        {targetIdx != null ? String(targetIdx + 1).padStart(2, '0') : '?'}
                      </span>
                      {e.reason && <small>{e.reason}</small>}
                    </button>
                  );
                })}
              </div>
            )}
          </article>

          {isParallelPair && first && second && (
            <div className="rs-branch-grid" data-testid="osce-branch-grid">
              {[first, second].map((branchNode, colIdx) => {
                const branchIdx = i + 1 + colIdx;
                const branchMeta = n.edges[colIdx];
                const branchSource =
                  b.sources.length > 1 && branchNode.source !== primarySourceId
                    ? b.sources.find((s) => s.sourceId === branchNode.source)?.title
                    : undefined;
                return (
                  <article
                    key={branchNode.id}
                    id={`rs-step-${branchNode.id}`}
                    className={`rs-node rs-branch-col${colIdx === 1 ? ' is-alt' : ''}`}
                  >
                    <div className="rs-branch-col-head">
                      <span className="rs-branch-col-tag">
                        {branchMeta.label || `Nhánh ${colIdx + 1}`}
                      </span>
                      <span className="rs-step-badge">{String(branchIdx + 1).padStart(2, '0')}</span>
                    </div>
                    <h3>{branchNode.prompt}</h3>
                    {branchSource && <small className="rs-step-source">{branchSource}</small>}
                    {branchMeta.reason && <small className="rs-branch-reason">{branchMeta.reason}</small>}
                    {renderBullets(branchNode.answer)}
                  </article>
                );
              })}
            </div>
          )}
        </div>,
      );
    }

    return <div className="rs-flow-list">{elements}</div>;
  };

  return (
    <>
      {b.nodes.length > 0 &&
        (b.kind === 'osce' && osceViewMode === 'rubric' ? renderRubric() : renderFlow())}
      {b.drug &&
        keys(drugFields).map((k) => (
          <article key={k}>
            <h3>{drugFields[k]}</h3>
            <p>{b.drug![k]}</p>
          </article>
        ))}
      {b.formula && (
        <p className="rs-math">
          {expression(b.formula.expr)} → {b.formula.unit}
        </p>
      )}
    </>
  );
}
export function Editor({
  initial,
  done,
  close,
}: {
  initial: Draft;
  done: (id: string) => void;
  close: () => void;
}) {
  const confirm = useConfirm();
  const [d, set] = useState(initial);
  const [checked, check] = useState(false),
    [notice, tell] = useState(''),
    [busyAction, setBusyAction] = useState<'close' | 'validate' | 'save' | 'leave' | null>(null),
    [lastBusyAction, setLastBusyAction] = useState<'close' | 'validate' | 'save' | 'leave' | null>(null),
    [preview, show] = useState(false);
  const busy = busyAction !== null;
  const showBusy = useDelayedBusy(busy);
  const displayBusyAction = showBusy ? (busyAction ?? lastBusyAction) : null;
  useBackLayer(preview, () => {
    show(false);
    return 'handled';
  });
  const history = useRef<Draft[]>([]),
    queue = useRef(Promise.resolve()),
    saved = useRef(initial),
    liveRef = useRef(true),
    mountGen = useRef(getStoreGeneration()).current;
  useEffect(() => {
    liveRef.current = true;
    const unsubscribe = subscribeStoreGeneration(() => {
      if (liveRef.current) setBusyAction(null);
    });
    return () => {
      liveRef.current = false;
      unsubscribe();
    };
  }, []);
  function saveDraft(v: Draft): Promise<boolean> {
    let executed = false;
    const next = queue.current
      .catch(() => {})
      .then(async () => {
        if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
        const res = await runStoreWrite(mountGen, () => request('resource_draft', v), () => liveRef.current);
        if (res.executed) {
          executed = true;
          saved.current = v;
        }
      });
    queue.current = next;
    return next.then(() => executed);
  }
  useEffect(() => {
    if (busy || d === saved.current) return;
    const timer = setTimeout(
      () =>
        void saveDraft(d).then(
          (savedOk) => {
            if (savedOk && liveRef.current) tell('Đã lưu nháp trên máy');
          },
          (e) => {
            if (liveRef.current) tell(message(e));
          },
        ),
      650,
    );
    return () => clearTimeout(timer);
  }, [d, initial, busy]);
  useEffect(() => {
    const leave = async (e: Event) => {
      e.preventDefault();
      if (
        busy ||
        !(await confirm({
          title: 'Lưu nháp và rời trình sửa?',
          message: 'Bản nháp sẽ được giữ trên máy để bạn sửa tiếp.',
          accept: 'Lưu và rời',
          cancel: 'Sửa tiếp',
          variant: 'primary',
        }))
      )
        return;
      setBusyAction('leave');
      try {
        await saveDraft(d);
        (e as CustomEvent<() => void>).detail?.();
      } catch (err) {
        if (liveRef.current) tell(message(err));
      } finally {
        if (liveRef.current) setBusyAction(null);
      }
    };
    window.addEventListener('resource-leave', leave);
    return () => window.removeEventListener('resource-leave', leave);
  }, [d, busy]);
  const b = d.payload;
  function change(edit: (b: Body) => void) {
    const next = structuredClone(d);
    edit(next.payload);
    history.current = [...history.current.slice(-24), d];
    check(false);
    set(next);
    tell('');
  }
  async function submit(validate = false) {
    if (busy) return;
    const nextAction = validate ? 'validate' : 'save';
    setBusyAction(nextAction);
    setLastBusyAction(nextAction);
    tell('');
    try {
      await saveDraft(d);
      if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
      const res = await runStoreWrite(
        mountGen,
        () => request(validate ? 'resource_validate' : 'resource_save', { ...d, confirmed: checked }),
        () => liveRef.current,
      );
      if (!res.executed || !liveRef.current) return;
      if (validate) tell('Đã kiểm tra cấu trúc và các ví dụ.');
      else done(d.itemId);
    } catch (e) {
      if (liveRef.current && isStoreGenerationCurrent(mountGen)) tell(message(e));
    } finally {
      if (liveRef.current) setBusyAction(null);
    }
  }
  return (
    <section className="rs-panel rs-editor ime-form">
      <div className="rs-row">
        <button
          type="button"
          className="ash-btn"
          data-variant="ghost"
          data-size="sm"
          disabled={busy}
          {...busyButtonProps(displayBusyAction === 'close')}
          onClick={async () => {
            if (busy) return;
            setBusyAction('close');
            setLastBusyAction('close');
            try {
              await saveDraft(d);
              close();
            } catch (e) {
              if (liveRef.current) tell(message(e));
            } finally {
              if (liveRef.current) setBusyAction(null);
            }
          }}
        >
          Đóng và giữ nháp
        </button>
        <button
          type="button"
          className="ash-btn"
          data-variant="secondary"
          data-size="sm"
          disabled={busy || !history.current.length}
          onClick={() => {
            set(history.current.pop()!);
            check(false);
          }}
        >
          Hoàn tác
        </button>
        <button
          type="button"
          className="ash-btn"
          data-variant="secondary"
          data-size="sm"
          aria-pressed={preview}
          onClick={() => show(!preview)}
        >
          Xem thử
        </button>
      </div>
      <h2>{kinds[b.kind]} · Bản cá nhân</h2>
      {b.origin && <small>Phiên bản gốc · {b.origin}</small>}
      {preview ? (
        <>
          <h3>{b.title}</h3>
          <p>{b.scope}</p>
          <Preview body={b} />
        </>
      ) : (
        <fieldset disabled={busy} className="rs-plain">
          {!d.baseRevisionId && !b.origin && b.kind !== 'osce' && (
            <label>
              Loại mục
              <select
                value={b.kind}
                onChange={(e) => {
                  const kind = e.target.value as Body['kind'];
                  change((x) =>
                    Object.assign(
                      x,
                      { formula: undefined, drug: undefined },
                      create(kind).payload,
                      {
                        title: b.title,
                        tags: b.tags,
                        scope: b.scope,
                        sources: b.sources,
                      },
                    ),
                  );
                }}
              >
                {keys(kinds)
                  .filter((k) => k !== 'osce')
                  .map((k) => (
                    <option value={k} key={k}>
                      {kinds[k]}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <label>
            {b.kind === 'drug' ? 'Tên hoạt chất' : 'Tên học liệu'}
            <input value={b.title} onChange={(e) => change((x) => (x.title = e.target.value))} />
          </label>
          <label>
            Phạm vi và tình huống giả định
            <textarea value={b.scope} onChange={(e) => change((x) => (x.scope = e.target.value))} />
          </label>
          <label>
            Viết tắt và thẻ chủ đề
            <input value={b.tags} onChange={(e) => change((x) => (x.tags = e.target.value))} />
          </label>
          {b.sources.map((s, i) => (
            <fieldset key={s.sourceId}>
              <legend>Nguồn {i + 1}</legend>
              <div className="rs-fields">
                {keys(sourceFields).map((k) => (
                  <label key={k}>
                    {sourceFields[k]}
                    <input
                      value={s[k]}
                      onChange={(e) => change((x) => (x.sources[i][k] = e.target.value))}
                    />
                  </label>
                ))}
              </div>
              {i > 0 && (
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="ghost"
                  data-size="sm"
                  disabled={b.nodes.some((n) => n.source === s.sourceId)}
                  onClick={() => change((x) => x.sources.splice(i, 1))}
                >
                  Bỏ nguồn
                </button>
              )}
            </fieldset>
          ))}
          <button
            type="button"
            className="ash-btn"
            data-variant="secondary"
            data-size="sm"
            onClick={() => change((x) => x.sources.push(source()))}
          >
            Thêm nguồn
          </button>
          {b.nodes.map((n, i) => {
            const edit = (p: Partial<typeof n>) => change((x) => Object.assign(x.nodes[i], p));
            const move = (j: number) =>
              change((x) => {
                x.nodes.splice(j, 0, ...x.nodes.splice(i, 1));
              });
            const incoming = b.nodes.flatMap((x, j) =>
              x.edges.some((e) => e.target === n.id) ? [j + 1] : [],
            );
            return (
              <fieldset key={n.id}>
                <legend>Bước {i + 1}</legend>
                <div className="rs-row">
                  <label>
                    Loại bước
                    <select
                      value={n.kind}
                      onChange={(e) => {
                        const kind = e.target.value;
                        edit({
                          kind,
                          edges: Array.from(
                            { length: kind === 'end' ? 0 : kind === 'step' ? 1 : 2 },
                            (_, j) =>
                              n.edges[j] ?? {
                                target: b.nodes[i + 1 + j]?.id ?? '',
                                reason: '',
                                label: '',
                              },
                          ),
                        });
                      }}
                    >
                      <option value="step">Tiếp nối</option>
                      <option value="branch">Rẽ nhánh</option>
                      <option value="end">Kết thúc</option>
                    </select>
                  </label>
                  <label>
                    Nguồn
                    <select value={n.source} onChange={(e) => edit({ source: e.target.value })}>
                      {b.sources.map((s, j) => (
                        <option value={s.sourceId} key={s.sourceId}>
                          {s.title || 'Nguồn ' + (j + 1)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label>
                  Câu dẫn
                  <input value={n.prompt} onChange={(e) => edit({ prompt: e.target.value })} />
                </label>
                <label>
                  Nội dung đối chiếu
                  <textarea value={n.answer} onChange={(e) => edit({ answer: e.target.value })} />
                </label>
                {n.edges.map((edge, j) => (
                  <div className="rs-row" key={j}>
                    {n.kind === 'branch' &&
                      (['label', 'reason'] as const).map((k) => (
                        <label key={k}>
                          {k === 'label' ? 'Tình tiết' : 'Lý do'}
                          <input
                            value={edge[k]}
                            onChange={(e) =>
                              change((x) => (x.nodes[i].edges[j][k] = e.target.value))
                            }
                          />
                        </label>
                      ))}
                    <label>
                      Đi đến
                      <select
                        value={edge.target}
                        onChange={(e) =>
                          change((x) => (x.nodes[i].edges[j].target = e.target.value))
                        }
                      >
                        <option value="">Chọn bước</option>
                        {b.nodes.map(
                          (m, k) =>
                            m !== n && (
                              <option value={m.id} key={m.id}>
                                Bước {k + 1} · {m.prompt}
                              </option>
                            ),
                        )}
                      </select>
                    </label>
                    {n.edges.length > 2 && (
                      <button
                        type="button"
                        className="ash-btn"
                        data-variant="ghost"
                        data-size="sm"
                        onClick={() => change((x) => x.nodes[i].edges.splice(j, 1))}
                      >
                        Bỏ nhánh
                      </button>
                    )}
                  </div>
                ))}
                <div className="rs-row">
                  {n.kind === 'branch' && n.edges.length < 8 && (
                    <button
                      type="button"
                      className="ash-btn"
                      data-variant="secondary"
                      data-size="sm"
                      onClick={() =>
                        edit({ edges: [...n.edges, { target: '', reason: '', label: '' }] })
                      }
                    >
                      Thêm nhánh
                    </button>
                  )}
                  <button
                    type="button"
                    className="ash-btn"
                    data-variant="secondary"
                    data-size="sm"
                    disabled={!i}
                    onClick={() => move(i - 1)}
                  >
                    Lên
                  </button>
                  <button
                    type="button"
                    className="ash-btn"
                    data-variant="secondary"
                    data-size="sm"
                    disabled={i === b.nodes.length - 1}
                    onClick={() => move(i + 1)}
                  >
                    Xuống
                  </button>
                  <button
                    type="button"
                    className="ash-btn"
                    data-variant="secondary"
                    data-size="sm"
                    disabled={b.nodes.length >= 100}
                    onClick={() =>
                      change((x) => x.nodes.splice(i + 1, 0, { ...structuredClone(n), id: uid() }))
                    }
                  >
                    Nhân bản bước
                  </button>
                  <button
                    type="button"
                    className="ash-btn"
                    data-variant="ghost"
                    data-size="sm"
                    disabled={b.nodes.length === 1}
                    onClick={() =>
                      incoming.length
                        ? tell('Cần sửa liên kết ở bước ' + incoming.join(', '))
                        : change((x) => x.nodes.splice(i, 1))
                    }
                  >
                    Xóa bước
                  </button>
                </div>
              </fieldset>
            );
          })}
          {b.kind === 'osce' && (
            <button
              type="button"
              className="ash-btn"
              data-variant="secondary"
              data-size="sm"
              disabled={b.nodes.length >= 100}
              onClick={() =>
                change((x) => {
                  const next = step(x.sources[0].sourceId);
                  const last = x.nodes[x.nodes.length - 1];
                  if (last.kind === 'end') {
                    last.kind = 'step';
                    last.edges = [{ target: next.id, label: '', reason: '' }];
                  }
                  x.nodes.push(next);
                })
              }
            >
              Thêm bước
            </button>
          )}
          {b.drug && (
            <>
              {keys(drugFields).map((k) => (
                <label key={k}>
                  {drugFields[k]}
                  <textarea
                    value={b.drug![k]}
                    onChange={(e) => change((x) => (x.drug![k] = e.target.value))}
                  />
                </label>
              ))}
              <button
                type="button"
                className="ash-btn"
                data-variant="secondary"
                data-size="sm"
                onClick={() => change((x) => (x.formula = x.formula ? undefined : formula(false)))}
              >
                {b.formula ? 'Bỏ' : 'Thêm'} bài tập quy đổi
              </button>
            </>
          )}
          {b.formula && (
            <FormulaEditor
              f={b.formula}
              score={b.kind === 'score'}
              set={(f) => change((x) => (x.formula = f))}
            />
          )}
        </fieldset>
      )}
      {d.baseRevisionId && (
        <details>
          <summary>
            <span>So sánh với bản đã mở</span>
            <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
          </summary>
          {[initial.payload, b].map((body, i) => (
            <article key={i}>
              <h3>
                {i ? 'Đang sửa' : 'Trước khi sửa'} · {body.title}
              </h3>
              <p>{body.scope}</p>
              <p>{body.tags}</p>
              <Preview body={body} />
              {body.sources.map((s) => (
                <p key={s.sourceId}>
                  {keys(sourceFields)
                    .map((k) => s[k])
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              ))}
            </article>
          ))}
        </details>
      )}
      <label className="rs-check">
        <input type="checkbox" checked={checked} onChange={(e) => check(e.target.checked)} />
        Tôi đã đối chiếu nội dung với nguồn.
      </label>
      <div className="rs-row ime-actions">
        <button
          type="button"
          className="ash-btn"
          data-variant="secondary"
          disabled={busy}
          {...busyButtonProps(displayBusyAction === 'validate')}
          onClick={() => void submit(true)}
        >
          Kiểm tra
        </button>
        <button
          type="button"
          className="ash-btn"
          data-variant="primary"
          disabled={!checked || busy}
          {...busyButtonProps(displayBusyAction === 'save')}
          onClick={() => void submit()}
        >
          Lưu và kích hoạt
        </button>
      </div>
      <div className="rs-notice" role="status">
        {notice}
      </div>
    </section>
  );
}
