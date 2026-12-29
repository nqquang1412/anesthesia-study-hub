import { ArrowLeft, ChevronDown } from 'lucide-react';
import { useBackLayer } from '../../../lib/backStack';
import { useConfirm } from '../../../components/ConfirmDialog';
import {
  getStoreGeneration,
  isStoreGenerationCurrent,
  runStoreWrite,
} from '../../../lib/storeGeneration';
import { useBusyAction } from '../../../lib/useDelayedBusy';
import { useEffect, useRef, useState } from 'react';
import {
  calcCategories,
  create,
  drugCategories,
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
  type OsceViewMode,
  type Variable,
} from '../model';
import { Preview } from '../Preview';
import { Variables } from '../Variables';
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
const sourceOrder: (keyof typeof sourceFields)[] = [
  'title',
  'author',
  'version',
  'edition',
  'checked',
  'location',
  'rights',
  'url',
];

function FormulaEditor({
  f,
  score,
  set,
}: {
  f: Formula;
  score: boolean;
  set: (f: Formula) => void;
}) {
  const [activeExample, setActiveExample] = useState(0);
  const safeIdx = Math.min(activeExample, Math.max(f.examples.length - 1, 0));
  const currentExample = f.examples[safeIdx];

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

  function addExample() {
    const templateInputs: Inputs = Object.fromEntries(
      f.vars.map((v) => [v.id, { value: score ? '0' : v.min, unit: v.unit }]),
    );
    const nextExamples = [...f.examples, { inputs: templateInputs, expected: score ? '0' : '' }];
    set({ ...f, examples: nextExamples });
    setActiveExample(nextExamples.length - 1);
  }

  function keepTwoDistinctExamples() {
    if (f.examples.length <= 2) return;
    const first = f.examples[0];
    const firstSig = JSON.stringify(first.inputs);
    const second =
      f.examples.slice(1).find((ex) => JSON.stringify(ex.inputs) !== firstSig) ?? f.examples[1];
    set({ ...f, examples: [first, second] });
    setActiveExample(0);
  }

  function removeCurrentExample() {
    if (f.examples.length <= 2) return;
    const nextExamples = f.examples.filter((_, idx) => idx !== safeIdx);
    set({ ...f, examples: nextExamples });
    setActiveExample(Math.min(safeIdx, nextExamples.length - 1));
  }

  return (
    <>
      <div className="rs-editor-card">
        <div className="rs-editor-card-head">
          <h3>{score ? 'Tiêu chí cộng điểm' : 'Biến và đơn vị'}</h3>
          <span className="rs-editor-expr-tag">
            {expression(f.expr)} → {f.unit}
          </span>
        </div>
        <div className="rs-var-list">
          {f.vars.map((v, i) => {
            const update = (p: Partial<Variable>) =>
              variables(f.vars.map((x) => (x === v ? { ...x, ...p } : x)));
            return score ? (
              <div className="rs-var-score-row" key={v.id}>
                <span className="rs-var-badge">{v.id}</span>
                <input
                  aria-label={`${v.id} · Tên`}
                  placeholder="Mô tả tiêu chí cộng 1 điểm"
                  value={v.label}
                  onChange={(e) => update({ label: e.target.value })}
                />
                <span className="rs-var-pts">+1 điểm</span>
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
            ) : (
              <div className="rs-var-formula-row" key={v.id}>
                <span className="rs-var-badge">{v.id}</span>
                <label>
                  Tên biến
                  <input
                    placeholder="Tên thông số lâm sàng"
                    value={v.label}
                    onChange={(e) => update({ label: e.target.value })}
                  />
                </label>
                <Unit value={v.unit} set={(unit) => update({ unit })} />
                {(['min', 'max'] as const).map((k) => (
                  <label key={k}>
                    {k === 'min' ? 'Tối thiểu' : 'Tối đa'}
                    <input
                      inputMode="decimal"
                      value={v[k]}
                      onChange={(e) => update({ [k]: e.target.value })}
                    />
                  </label>
                ))}
                <button
                  type="button"
                  className="ash-btn rs-var-remove-btn"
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
        </div>
        <div className="rs-editor-card-foot">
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
        </div>
        {!score && (
          <div className="rs-formula-struct">
            <div className="rs-editor-subhead">
              <h4>Cấu trúc biểu thức &amp; làm tròn</h4>
            </div>
            <Tree node={f.expr} vars={f.vars} set={(expr) => set({ ...f, expr })} />
            <div className="rs-editor-two-col">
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
          </div>
        )}
      </div>

      <div className="rs-editor-card" data-testid="editor-examples-workbench">
        <div className="rs-editor-card-head">
          <div className="rs-editor-card-title-group">
            <h3>Ca kiểm chứng ({f.examples.length})</h3>
            <p className="rs-editor-hint">
              Cần tối thiểu 2 ca thử khác nhau khớp kết quả mong đợi để khóa an toàn tính toán.
            </p>
          </div>
          <div className="rs-editor-inline-actions">
            {f.examples.length > 2 && (
              <button
                type="button"
                className="ash-btn"
                data-variant="ghost"
                data-size="sm"
                onClick={keepTwoDistinctExamples}
              >
                Giữ 2 ca chuẩn
              </button>
            )}
            <button
              type="button"
              className="ash-btn"
              data-variant="secondary"
              data-size="sm"
              disabled={f.examples.length >= 32}
              onClick={addExample}
            >
              Thêm ca thử
            </button>
          </div>
        </div>

        <div className="rs-example-tabs" role="group" aria-label="Chọn ca kiểm chứng">
          {f.examples.map((ex, idx) => (
            <button
              key={idx}
              type="button"
              className="ash-chip rs-example-chip"
              data-size="sm"
              aria-pressed={idx === safeIdx}
              onClick={() => setActiveExample(idx)}
            >
              Ca {idx + 1}
              {ex.expected.trim() !== '' ? ` · ${ex.expected} ${f.unit}` : ''}
            </button>
          ))}
        </div>

        {currentExample && (
          <div className="rs-example-stage">
            <div className="rs-example-stage-head">
              <strong>
                Ví dụ kiểm chứng {safeIdx + 1} / {f.examples.length}
              </strong>
              {f.examples.length > 2 && (
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="ghost"
                  data-size="sm"
                  onClick={removeCurrentExample}
                >
                  Bỏ ca {safeIdx + 1}
                </button>
              )}
            </div>
            <Variables
              vars={f.vars}
              inputs={currentExample.inputs}
              set={(inputs) =>
                set({
                  ...f,
                  examples: f.examples.map((x, idx) => (idx === safeIdx ? { ...x, inputs } : x)),
                })
              }
              score={score}
            />
            <div className="rs-expected-row">
              <label className="rs-field-label">
                <span className="rs-field-name">
                  <span className="rs-field-title">Kết quả mong đợi</span>
                  <span className="rs-field-unit"> · {f.unit}</span>
                </span>
                <input
                  inputMode="decimal"
                  value={currentExample.expected}
                  onChange={(e) =>
                    set({
                      ...f,
                      examples: f.examples.map((x, idx) =>
                        idx === safeIdx ? { ...x, expected: e.target.value } : x,
                      ),
                    })
                  }
                />
              </label>
            </div>
          </div>
        )}
      </div>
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
    [noticeIsError, setNoticeIsError] = useState(false),
    [preview, show] = useState(false),
    [previewViewMode, setPreviewViewMode] = useState<OsceViewMode>('flow'),
    [openSources, setOpenSources] = useState<Record<string, boolean>>(() =>
      Object.fromEntries(
        initial.payload.sources.map((s) => [s.sourceId, !s.title.trim() && !s.author.trim()]),
      ),
    );
  const editorAction = useBusyAction<'close' | 'validate' | 'save' | 'leave'>({
    resetImmediate: noticeIsError,
  });
  const busy = editorAction.pending;
  const tellNotice = (text: string, isError = false) => {
    tell(text);
    setNoticeIsError(isError);
  };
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
    return () => {
      liveRef.current = false;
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
            if (savedOk && liveRef.current) tellNotice('Đã lưu nháp trên máy');
          },
          (e) => {
            if (liveRef.current) tellNotice(message(e), true);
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
        editorAction.isBusy() ||
        !(await confirm({
          title: 'Lưu nháp và rời trình sửa?',
          message: 'Bản nháp sẽ được giữ trên máy để bạn sửa tiếp.',
          accept: 'Lưu và rời',
          cancel: 'Sửa tiếp',
          variant: 'primary',
        }))
      )
        return;
      await editorAction.run('leave', async () => {
        try {
          await saveDraft(d);
          (e as CustomEvent<() => void>).detail?.();
        } catch (err) {
          editorAction.resetVisual();
          if (liveRef.current) tellNotice(message(err), true);
        }
      });
    };
    window.addEventListener('resource-leave', leave);
    return () => window.removeEventListener('resource-leave', leave);
  }, [d, confirm, editorAction.isBusy, editorAction.run, editorAction.resetVisual]);
  const b = d.payload;
  function change(edit: (b: Body) => void) {
    const next = structuredClone(d);
    edit(next.payload);
    history.current = [...history.current.slice(-24), d];
    check(false);
    set(next);
    tellNotice('');
  }
  async function submit(validate = false) {
    const nextAction = validate ? 'validate' : 'save';
    await editorAction.run(nextAction, async () => {
      tellNotice('');
      try {
        await saveDraft(d);
        if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
        const res = await runStoreWrite(
          mountGen,
          () => request(validate ? 'resource_validate' : 'resource_save', { ...d, confirmed: checked }),
          () => liveRef.current,
        );
        if (!res.executed || !liveRef.current) return;
        if (validate) tellNotice('Đã kiểm tra cấu trúc và các ví dụ.');
        else done(d.itemId);
      } catch (e) {
        editorAction.resetVisual();
        if (liveRef.current && isStoreGenerationCurrent(mountGen)) tellNotice(message(e), true);
      }
    });
  }
  const nodes = b.nodes ?? [];
  const filledSourcesCount = b.sources.filter((s) => s.title.trim() !== '').length;
  const structureSummary =
    b.kind === 'osce'
      ? `${nodes.length} bước lưu đồ`
      : b.kind === 'score'
        ? `${b.formula?.vars.length ?? 0} tiêu chí · ${b.formula?.examples.length ?? 0} ca thử`
        : b.kind === 'formula'
          ? `${b.formula?.vars.length ?? 0} biến · ${b.formula?.examples.length ?? 0} ca thử`
          : `5 mục dược lý${b.formula ? ' · có quy đổi' : ''}`;

  return (
    <section className="rs-panel rs-editor ime-form">
      <div className="rs-sheet rs-editor-sheet">
        <div className="rs-editor-topbar">
          <button
            type="button"
            className="ash-btn rs-editor-back"
            data-variant="ghost"
            data-size="sm"
            {...editorAction.buttonProps('close')}
            onClick={() =>
              void editorAction.run('close', async () => {
                tellNotice('');
                try {
                  await saveDraft(d);
                  close();
                } catch (e) {
                  editorAction.resetVisual();
                  if (liveRef.current) tellNotice(message(e), true);
                }
              })
            }
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Đóng và giữ nháp</span>
          </button>

          <div className="rs-editor-top-controls">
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
            <div className="ash-seg-group" role="group" aria-label="Chế độ biên soạn">
              <button
                type="button"
                className={'ash-seg' + (!preview ? ' is-active' : '')}
                onClick={() => show(false)}
              >
                Soạn thảo
              </button>
              <button
                type="button"
                className="ash-seg"
                aria-pressed={preview}
                onClick={() => show(true)}
              >
                Xem thử
              </button>
            </div>
          </div>
        </div>

        <header className="rs-masthead rs-editor-masthead">
          <div className="rs-article-header">
            <div className="rs-article-heading">
              <h2>{b.title.trim() || `${kinds[b.kind]} mới`}</h2>
              <div className="rs-masthead-meta">
                <span className="rs-article-source">{kinds[b.kind]}</span>
                <span className="rs-article-kicker">
                  {d.baseRevisionId
                    ? 'Chỉnh sửa bản cá nhân'
                    : b.origin
                      ? 'Tạo bản riêng từ học liệu gốc'
                      : 'Soạn mới bản cá nhân'}
                </span>
              </div>
            </div>
            {preview && b.kind === 'osce' && (
              <div className="ash-seg-group" role="group" aria-label="Chế độ xem thử lưu đồ">
                <button
                  type="button"
                  className="ash-seg"
                  aria-pressed={previewViewMode === 'flow'}
                  onClick={() => setPreviewViewMode('flow')}
                >
                  Lưu đồ
                </button>
                <button
                  type="button"
                  className="ash-seg"
                  aria-pressed={previewViewMode === 'rubric'}
                  onClick={() => setPreviewViewMode('rubric')}
                >
                  Bảng chấm
                </button>
              </div>
            )}
          </div>
        </header>

        <div className="rs-sheet-body">
          <div className="rs-sheet-main">
            {preview ? (
              <div className="rs-editor-preview-stage">
                {b.scope.trim() !== '' && <p className="rs-editor-preview-scope">{b.scope}</p>}
                <Preview body={b} osceViewMode={previewViewMode} showFormulaPreview />
              </div>
            ) : (
              <fieldset disabled={busy} className="rs-plain rs-editor-stack">
                <div className="rs-editor-card">
                  <div className="rs-editor-card-head">
                    <h3>Thông tin chung</h3>
                  </div>
                  <div
                    className="rs-editor-identity-grid"
                    data-has-kind={!d.baseRevisionId && !b.origin && b.kind !== 'osce' ? 'true' : undefined}
                  >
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
                    <label className="rs-editor-title-field">
                      {b.kind === 'drug' ? 'Tên hoạt chất' : 'Tên học liệu'}
                      <input
                        placeholder={
                          b.kind === 'drug'
                            ? 'VD: Propofol · 10 mg/mL'
                            : 'Nhập tiêu đề học liệu rõ ràng, dễ tra cứu'
                        }
                        value={b.title}
                        onChange={(e) => change((x) => (x.title = e.target.value))}
                      />
                    </label>
                    <label className="rs-editor-tags-field">
                      Viết tắt và thẻ chủ đề
                      <input
                        placeholder="VD: APFEL, PONV"
                        value={b.tags}
                        onChange={(e) => change((x) => (x.tags = e.target.value))}
                      />
                    </label>
                  </div>
                  {b.kind !== 'osce' && (
                    <label>
                      Nhóm chuyên môn Sổ tay
                      <select
                        value={b.category ?? ''}
                        onChange={(e) =>
                          change((x) => (x.category = e.target.value || undefined))
                        }
                      >
                        <option value="">Chưa phân nhóm</option>
                        {Object.entries(
                          b.kind === 'drug' ? drugCategories : calcCategories,
                        ).map(([catKey, catLabel]) => (
                          <option key={catKey} value={catKey}>
                            {catLabel}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Phạm vi và tình huống giả định
                    <textarea
                      rows={2}
                      placeholder="Nêu đối tượng áp dụng, giới hạn bối cảnh học tập (non-CDS)"
                      value={b.scope}
                      onChange={(e) => change((x) => (x.scope = e.target.value))}
                    />
                  </label>
                </div>

                <div className="rs-editor-card">
                  <div className="rs-editor-card-head">
                    <div className="rs-editor-card-title-group">
                      <h3>Nguồn đối chiếu ({b.sources.length})</h3>
                      <p className="rs-editor-hint">
                        Bấm vào từng nguồn để mở rộng hoặc thu gọn chi tiết xuất bản.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="ash-btn"
                      data-variant="secondary"
                      data-size="sm"
                      onClick={() => {
                        const nextSource = source();
                        setOpenSources((prev) => ({ ...prev, [nextSource.sourceId]: true }));
                        change((x) => x.sources.push(nextSource));
                      }}
                    >
                      Thêm nguồn
                    </button>
                  </div>
                  <div className="rs-source-list">
                    {b.sources.map((s, i) => {
                      const isOpen =
                        openSources[s.sourceId] ?? (!s.title.trim() && !s.author.trim());
                      const summaryText = s.title.trim()
                        ? `${s.title}${s.version.trim() ? ` (${s.version})` : ''}${s.author.trim() ? ` · ${s.author}` : ''}`
                        : 'Chưa nhập tên nguồn — bấm để điền thông tin';
                      return (
                        <details
                          className="rs-source-acc"
                          key={s.sourceId}
                          open={isOpen}
                        >
                          <summary
                            className="rs-source-summary"
                            onClick={(e) => {
                              e.preventDefault();
                              setOpenSources((prev) => ({ ...prev, [s.sourceId]: !isOpen }));
                            }}
                          >
                            <span className="rs-source-badge">Nguồn {i + 1}</span>
                            <span className="rs-source-summary-title">{summaryText}</span>
                            <ChevronDown
                              size={16}
                              className="ash-summary-chevron"
                              aria-hidden="true"
                            />
                          </summary>
                          <div className="rs-source-body">
                            <div className="rs-source-grid">
                              {sourceOrder.map((k) => (
                                <label
                                  key={k}
                                  className={
                                    k === 'title' || k === 'url' ? 'rs-source-wide' : undefined
                                  }
                                >
                                  {sourceFields[k]}
                                  <input
                                    value={s[k]}
                                    onChange={(e) =>
                                      change((x) => (x.sources[i][k] = e.target.value))
                                    }
                                  />
                                </label>
                              ))}
                            </div>
                            {i > 0 && (
                              <div className="rs-source-foot">
                                <button
                                  type="button"
                                  className="ash-btn"
                                  data-variant="ghost"
                                  data-size="sm"
                                  disabled={nodes.some((n) => n.source === s.sourceId)}
                                  onClick={() => change((x) => x.sources.splice(i, 1))}
                                >
                                  Bỏ nguồn
                                </button>
                              </div>
                            )}
                          </div>
                        </details>
                      );
                    })}
                  </div>
                </div>

                {b.kind === 'osce' && (
                  <div className="rs-editor-card">
                    <div className="rs-editor-card-head">
                      <h3>Các bước lưu đồ ({b.nodes.length})</h3>
                    </div>
                    <div className="rs-step-editor-list">
                      {b.nodes.map((n, i) => {
                        const edit = (p: Partial<typeof n>) =>
                          change((x) => Object.assign(x.nodes[i], p));
                        const move = (j: number) =>
                          change((x) => {
                            x.nodes.splice(j, 0, ...x.nodes.splice(i, 1));
                          });
                        const incoming = b.nodes.flatMap((x, j) =>
                          x.edges.some((e) => e.target === n.id) ? [j + 1] : [],
                        );
                        return (
                          <div className="rs-step-editor-item" key={n.id}>
                            <div className="rs-step-editor-head">
                              <div className="rs-step-editor-title">
                                <span className="rs-step-badge">{i + 1}</span>
                                <strong>Bước {i + 1}</strong>
                              </div>
                              <div className="rs-editor-inline-actions">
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
                                    change((x) =>
                                      x.nodes.splice(i + 1, 0, {
                                        ...structuredClone(n),
                                        id: uid(),
                                      }),
                                    )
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
                                      ? tellNotice(
                                          'Cần sửa liên kết ở bước ' + incoming.join(', '),
                                          true,
                                        )
                                      : change((x) => x.nodes.splice(i, 1))
                                  }
                                >
                                  Xóa bước
                                </button>
                              </div>
                            </div>

                            <div className="rs-editor-two-col">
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
                                <select
                                  value={n.source}
                                  onChange={(e) => edit({ source: e.target.value })}
                                >
                                  {b.sources.map((s, j) => (
                                    <option value={s.sourceId} key={s.sourceId}>
                                      {s.title || 'Nguồn ' + (j + 1)}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>

                            <label>
                              Tiêu đề hành động ngắn trên lưu đồ (tùy chọn)
                              <input
                                placeholder="VD: NGỪNG TIÊM THUỐC TÊ NGAY"
                                value={n.title ?? ''}
                                onChange={(e) =>
                                  edit({ title: e.target.value ? e.target.value : undefined })
                                }
                              />
                            </label>
                            <label>
                              Câu dẫn giám khảo
                              <input
                                value={n.prompt}
                                onChange={(e) => edit({ prompt: e.target.value })}
                              />
                            </label>
                            <label>
                              Nội dung đối chiếu
                              <textarea
                                rows={3}
                                value={n.answer}
                                onChange={(e) => edit({ answer: e.target.value })}
                              />
                            </label>

                            {n.edges.length > 0 && (
                              <div className="rs-step-edges">
                                {n.edges.map((edge, j) => (
                                  <div
                                    className="rs-step-edge-row"
                                    data-branch={n.kind === 'branch' ? 'true' : undefined}
                                    key={j}
                                  >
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
                                                Bước {k + 1} · {m.title || m.prompt}
                                              </option>
                                            ),
                                        )}
                                      </select>
                                    </label>
                                    {n.edges.length > 2 && (
                                      <button
                                        type="button"
                                        className="ash-btn rs-var-remove-btn"
                                        data-variant="ghost"
                                        data-size="sm"
                                        onClick={() => change((x) => x.nodes[i].edges.splice(j, 1))}
                                      >
                                        Bỏ nhánh
                                      </button>
                                    )}
                                  </div>
                                ))}
                                {n.kind === 'branch' && n.edges.length < 8 && (
                                  <div>
                                    <button
                                      type="button"
                                      className="ash-btn"
                                      data-variant="secondary"
                                      data-size="sm"
                                      onClick={() =>
                                        edit({
                                          edges: [
                                            ...n.edges,
                                            { target: '', reason: '', label: '' },
                                          ],
                                        })
                                      }
                                    >
                                      Thêm nhánh
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="rs-editor-card-foot">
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
                    </div>
                  </div>
                )}

                {b.drug && (
                  <div className="rs-editor-card">
                    <div className="rs-editor-card-head">
                      <h3>Hồ sơ dược lý học thuật</h3>
                      <button
                        type="button"
                        className="ash-btn"
                        data-variant="secondary"
                        data-size="sm"
                        onClick={() =>
                          change((x) => (x.formula = x.formula ? undefined : formula(false)))
                        }
                      >
                        {b.formula ? 'Bỏ' : 'Thêm'} bài tập quy đổi
                      </button>
                    </div>
                    <div className="rs-drug-editor-stack">
                      {keys(drugFields).map((k) => (
                        <label key={k}>
                          {drugFields[k]}
                          <textarea
                            rows={k === 'group' ? 2 : 3}
                            value={b.drug![k]}
                            onChange={(e) => change((x) => (x.drug![k] = e.target.value))}
                          />
                        </label>
                      ))}
                    </div>
                  </div>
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
          </div>

          <aside className="rs-sheet-rail rs-editor-rail" aria-label="Kiểm chứng và xuất bản">
            <section className="rs-rail-section rs-editor-publish">
              <h3 className="rs-rail-heading">Kiểm chứng &amp; lưu</h3>
              <dl className="rs-editor-kv">
                <div>
                  <dt>Phân loại</dt>
                  <dd>{kinds[b.kind]}</dd>
                </div>
                <div>
                  <dt>Nguồn trích dẫn</dt>
                  <dd>
                    {filledSourcesCount} / {b.sources.length} nguồn có tên
                  </dd>
                </div>
                <div>
                  <dt>Cấu trúc</dt>
                  <dd>{structureSummary}</dd>
                </div>
              </dl>

              <label className="rs-check rs-editor-confirm">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => check(e.target.checked)}
                />
                <span>Tôi đã đối chiếu nội dung với nguồn.</span>
              </label>

              <div className="rs-editor-submit-stack ime-actions">
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="secondary"
                  {...editorAction.buttonProps('validate')}
                  onClick={() => void submit(true)}
                >
                  Kiểm tra
                </button>
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="primary"
                  {...editorAction.buttonProps('save', !checked)}
                  onClick={() => void submit()}
                >
                  Lưu và kích hoạt
                </button>
              </div>

              <div
                className="rs-notice rs-editor-notice"
                data-error={noticeIsError ? 'true' : undefined}
                role={noticeIsError ? 'alert' : 'status'}
              >
                {notice}
              </div>
            </section>

            {d.baseRevisionId && (
              <details className="rs-history-details rs-editor-diff">
                <summary>
                  <span>So sánh với bản đã mở</span>
                  <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
                </summary>
                <div className="rs-editor-diff-body">
                  {[initial.payload, b].map((body, i) => (
                    <article key={i} className="rs-editor-diff-item">
                      <h4>
                        {i ? 'Đang sửa' : 'Trước khi sửa'} · {body.title}
                      </h4>
                      <p>{body.scope}</p>
                      <Preview body={body} showFormulaPreview />
                      {body.sources.map((s) => (
                        <p key={s.sourceId} className="rs-editor-diff-src">
                          {keys(sourceFields)
                            .map((k) => s[k])
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      ))}
                    </article>
                  ))}
                </div>
              </details>
            )}
          </aside>
        </div>
      </div>
    </section>
  );
}
