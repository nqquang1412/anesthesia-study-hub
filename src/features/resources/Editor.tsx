import { useConfirm } from '../../app/ConfirmDialog';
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
              disabled={f.vars.length === 1}
              onClick={() => variables(f.vars.filter((_, j) => i !== j))}
            >
              Bỏ {v.id}
            </button>
          </div>
        );
      })}
      <button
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
export function Preview({ body: b }: { body: Body }) {
  return (
    <>
      {b.nodes.map((n, i) => (
        <article className="rs-node" key={n.id}>
          <small>
            Bước {i + 1} · {b.sources.find((s) => s.sourceId === n.source)?.title}
          </small>
          <h3>{n.prompt}</h3>
          <p>{n.answer}</p>
          {n.edges.map((e, j) => (
            <p key={j}>
              {e.label} → Bước {b.nodes.findIndex((x) => x.id === e.target) + 1} {e.reason}
            </p>
          ))}
        </article>
      ))}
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
    [busy, lock] = useState(false),
    [preview, show] = useState(false);
  const history = useRef<Draft[]>([]),
    queue = useRef(Promise.resolve()),
    saved = useRef(initial);
  function saveDraft(v: Draft) {
    queue.current = queue.current
      .catch(() => {})
      .then(async () => {
        await request('resource_draft', v);
        saved.current = v;
      });
    return queue.current;
  }
  useEffect(() => {
    if (busy || d === saved.current) return;
    const timer = setTimeout(
      () =>
        void saveDraft(d).then(
          () => tell('Đã lưu nháp trên máy'),
          (e) => tell(message(e)),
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
        }))
      )
        return;
      lock(true);
      try {
        await saveDraft(d);
        (e as CustomEvent<() => void>).detail?.();
      } catch (err) {
        tell(message(err));
      } finally {
        lock(false);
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
    lock(true);
    tell('');
    try {
      await saveDraft(d);
      await request(validate ? 'resource_validate' : 'resource_save', { ...d, confirmed: checked });
      if (validate) tell('Đã kiểm tra cấu trúc và các ví dụ.');
      else done(d.itemId);
    } catch (e) {
      tell(message(e));
    } finally {
      lock(false);
    }
  }
  return (
    <section className="rs-panel rs-editor">
      <div className="rs-row">
        <button
          disabled={busy}
          onClick={async () => {
            try {
              lock(true);
              await saveDraft(d);
              close();
            } catch (e) {
              tell(message(e));
              lock(false);
            }
          }}
        >
          Đóng và giữ nháp
        </button>
        <button
          disabled={busy || !history.current.length}
          onClick={() => {
            set(history.current.pop()!);
            check(false);
          }}
        >
          Hoàn tác
        </button>
        <button aria-pressed={preview} onClick={() => show(!preview)}>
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
                  disabled={b.nodes.some((n) => n.source === s.sourceId)}
                  onClick={() => change((x) => x.sources.splice(i, 1))}
                >
                  Bỏ nguồn
                </button>
              )}
            </fieldset>
          ))}
          <button onClick={() => change((x) => x.sources.push(source()))}>Thêm nguồn</button>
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
                      <button onClick={() => change((x) => x.nodes[i].edges.splice(j, 1))}>
                        Bỏ nhánh
                      </button>
                    )}
                  </div>
                ))}
                <div className="rs-row">
                  {n.kind === 'branch' && n.edges.length < 8 && (
                    <button
                      onClick={() =>
                        edit({ edges: [...n.edges, { target: '', reason: '', label: '' }] })
                      }
                    >
                      Thêm nhánh
                    </button>
                  )}
                  <button disabled={!i} onClick={() => move(i - 1)}>
                    Lên
                  </button>
                  <button disabled={i === b.nodes.length - 1} onClick={() => move(i + 1)}>
                    Xuống
                  </button>
                  <button
                    disabled={b.nodes.length >= 100}
                    onClick={() =>
                      change((x) => x.nodes.splice(i + 1, 0, { ...structuredClone(n), id: uid() }))
                    }
                  >
                    Nhân bản bước
                  </button>
                  <button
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
          <summary>So sánh với bản đã mở</summary>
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
      <div className="rs-row">
        <button disabled={busy} onClick={() => void submit(true)}>
          Kiểm tra
        </button>
        <button className="rs-primary" disabled={!checked || busy} onClick={() => void submit()}>
          Lưu và kích hoạt
        </button>
      </div>
      <div className="rs-notice" role="status">
        {notice}
      </div>
    </section>
  );
}
