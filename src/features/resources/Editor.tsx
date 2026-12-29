import { ArrowLeft, ChevronDown } from 'lucide-react';
import { DrugMonograph, type SiblingDrugItem } from './DrugMonograph';
import { VisualFlowchart } from './VisualFlowchart';
import { useBackLayer } from '../../lib/backStack';
import { useConfirm } from '../../components/ConfirmDialog';
import {
  getStoreGeneration,
  isStoreGenerationCurrent,
  runStoreWrite,
} from '../../lib/storeGeneration';
import { useBusyAction } from '../../lib/useDelayedBusy';
import { useEffect, useId, useRef, useState } from 'react';
import {
  banner,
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
  const baseId = useId();
  const errorId = `${baseId}-err`;
  const fields = useRef<HTMLDivElement>(null);
  const latestInputs = useRef(inputs);
  latestInputs.current = inputs;
  useEffect(() => {
    if (invalid) fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [invalid]);
  return (
    <div className="rs-fields" data-score={score ? 'true' : undefined} ref={fields}>
      {vars.map((v) => {
        const change = (value: string) => {
          const next = { ...latestInputs.current, [v.id]: { value, unit: v.unit } };
          latestInputs.current = next;
          set(next);
        };
        const value = inputs[v.id]?.value ?? '';
        const filled = value !== '' ? 'true' : undefined;
        const error = invalid?.field === v.id ? invalid.text : '';
        const validation = error ? { 'aria-invalid': true, 'aria-describedby': errorId } : {};
        const fieldId = `${baseId}-${v.id}`;
        const segChoices = choices?.[v.id]
          ? choices[v.id].length <= 3
            ? choices[v.id]
            : null
          : score
            ? [
                { value: '0', label: 'Không' },
                { value: '1', label: 'Có' },
              ]
            : null;
        const stackedSeg = segChoices
          ? segChoices.length > 2 || segChoices.some((o) => o.label.length > 8)
          : false;
        return (
          <div
            key={v.id}
            className="rs-field-row"
            data-active={filled}
            data-positive={score && value === '1' ? 'true' : undefined}
          >
            {segChoices ? (
              <div
                className="rs-field-seg-row"
                data-stacked={stackedSeg ? 'true' : undefined}
              >
                <label className="rs-field-seg-label" htmlFor={fieldId}>
                  <span className="rs-field-name">
                    <span className="rs-field-title">{v.label || v.id}</span>
                    <span className={score ? 'sr-only' : 'rs-field-unit'}> · {v.unit}</span>
                  </span>
                  <select
                    id={fieldId}
                    className="sr-only rs-native-select"
                    {...validation}
                    data-active={filled}
                    value={value}
                    onChange={(e) => change(e.target.value)}
                  >
                    <option value="">{choices?.[v.id] ? 'Chưa chọn' : 'Chưa trả lời'}</option>
                    {segChoices.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <div
                  className="ash-seg-group rs-binary-seg"
                  role="group"
                  aria-label={v.label || v.id}
                  data-invalid={error ? 'true' : undefined}
                >
                  {segChoices.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className="ash-seg"
                      aria-pressed={value === option.value}
                      onClick={() => change(option.value)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <label className="rs-field-label">
                <span className="rs-field-name">
                  <span className="rs-field-title">{v.label || v.id}</span>
                  <span className="rs-field-unit"> · {v.unit}</span>
                </span>
                {choices?.[v.id] ? (
                  <span className="rs-select-wrap">
                    <select
                      {...validation}
                      data-active={filled}
                      value={value}
                      onChange={(e) => change(e.target.value)}
                    >
                      <option value="">Chưa chọn</option>
                      {choices[v.id].map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={16} aria-hidden="true" className="rs-select-chevron" />
                  </span>
                ) : (
                  <input
                    {...validation}
                    data-active={filled}
                    autoComplete="off"
                    inputMode="decimal"
                    placeholder={v.min + ' – ' + v.max}
                    value={value}
                    onChange={(e) => change(e.target.value)}
                  />
                )}
              </label>
            )}
            {error && (
              <small id={errorId} role="alert" className="rs-field-error">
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

function evaluatePreviewExpr(node: Expr, inputs: Inputs): number | null {
  if (node.op === 'var') {
    const raw = inputs[node.id]?.value?.trim() ?? '';
    if (!raw) return null;
    const parsed = Number(raw.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (node.op === 'const') {
    const parsed = Number(node.value.trim().replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : null;
  }
  const left = evaluatePreviewExpr(node.left, inputs);
  const right = evaluatePreviewExpr(node.right, inputs);
  if (left === null || right === null) return null;
  if (node.op === '+') return left + right;
  if (node.op === '-') return left - right;
  if (node.op === '*') return left * right;
  if (right === 0) return null;
  return left / right;
}

export function Preview({
  body: b,
  osceViewMode = 'flow',
  stationKey,
  hideDoses: controlledHideDoses,
  onToggleHideDoses,
  selectedNodeId: controlledSelectedNodeId,
  onSelectNode,
  showFormulaPreview = false,
  currentItemId,
  siblingDrugs,
  onSelectSibling,
  onOpenSources,
}: {
  body: Body;
  osceViewMode?: OsceViewMode;
  stationKey?: string;
  hideDoses?: boolean;
  onToggleHideDoses?: () => void;
  selectedNodeId?: string | null;
  onSelectNode?: (id: string | null) => void;
  showFormulaPreview?: boolean;
  currentItemId?: string;
  siblingDrugs?: SiblingDrugItem[];
  onSelectSibling?: (itemId: string) => void;
  onOpenSources?: () => void;
}) {
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [localHideDoses, setLocalHideDoses] = useState(false);
  const [localSelectedNodeId, setLocalSelectedNodeId] = useState<string | null>(null);
  const [previewInputs, setPreviewInputs] = useState<Inputs>({});
  useEffect(() => {
    setCheckedMap({});
    setLocalSelectedNodeId(null);
    setPreviewInputs({});
  }, [stationKey, b.title]);

  const hideDoses = controlledHideDoses ?? localHideDoses;
  const toggleHideDoses = onToggleHideDoses ?? (() => setLocalHideDoses((v) => !v));
  const selectedNodeId =
    controlledSelectedNodeId !== undefined ? controlledSelectedNodeId : localSelectedNodeId;
  const selectNode = onSelectNode ?? setLocalSelectedNodeId;

  const nodes = b.nodes ?? [];
  const indexById = new Map(nodes.map((n, idx) => [n.id, idx]));
  const incomingBranchTag = new Map<string, string>();
  for (const node of nodes) {
    for (const edge of node.edges) {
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
    const stepBullets = nodes.map((n) => splitClinicalBullets(n.answer));
    const totalCount = stepBullets.reduce((sum, list) => sum + list.length, 0);
    const doneCount = nodes.reduce(
      (sum, n, idx) =>
        sum + stepBullets[idx].filter((_, bIdx) => Boolean(checkedMap[`${n.id}:${bIdx}`])).length,
      0,
    );

    return (
      <div className="rs-rubric-wrap">
        <div className="rs-rubric-bar">
          <span className="rs-rubric-desc">
            <strong>Phiếu chấm giám khảo</strong>
          </span>
          <div className="rs-rubric-stats">
            <progress
              className="rs-rubric-meter"
              value={doneCount}
              max={Math.max(totalCount, 1)}
              data-complete={totalCount > 0 && doneCount === totalCount ? 'true' : undefined}
              aria-hidden="true"
            />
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
            {nodes.map((n, i) => {
              const tag = incomingBranchTag.get(n.id) ?? (n.kind === 'end' ? 'Bàn giao' : '');
              const bullets = stepBullets[i];
              return (
                <tr className="rs-node" id={`rs-step-${n.id}`} key={n.id}>
                  <td data-col="Bước" className="rs-rubric-step-cell">
                    <span className="rs-step-badge">{i + 1}</span>
                  </td>
                  <td data-col="Tình huống" className="rs-rubric-prompt-cell">
                    {tag && <span className="rs-rubric-tag">{tag}</span>}
                    <p>{n.prompt}</p>
                    {n.kind === 'branch' && n.edges.length > 0 && (
                      <div className="rs-rubric-branch-hints">
                        {n.edges.map((e, j) => {
                          const targetIdx = indexById.get(e.target);
                          return (
                            <span key={j} className="rs-rubric-branch-chip">
                              {e.label}
                              {targetIdx != null ? ` → ${targetIdx + 1}` : ''}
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

  return (
    <>
      {nodes.length > 0 &&
        (b.kind === 'osce' && osceViewMode === 'rubric' ? (
          renderRubric()
        ) : (
          <VisualFlowchart
            body={b}
            hideDoses={hideDoses}
            onToggleHideDoses={toggleHideDoses}
            selectedNodeId={selectedNodeId}
            onSelectNode={selectNode}
            renderBullets={renderBullets}
          />
        ))}
      {(b.drugSpec || b.drug) && (
        <DrugMonograph
          body={b}
          stationKey={stationKey ?? b.title}
          currentItemId={currentItemId}
          siblingDrugs={siblingDrugs}
          onSelectSibling={onSelectSibling}
          onOpenSources={onOpenSources}
        />
      )}
      {showFormulaPreview && b.formula && (() => {
        const f = b.formula;
        const isScore = b.kind === 'score';
        const allFilled = f.vars.every((v) => (previewInputs[v.id]?.value?.trim() ?? '') !== '');
        const rawVal = allFilled ? evaluatePreviewExpr(f.expr, previewInputs) : null;
        const formattedVal =
          rawVal !== null
            ? new Intl.NumberFormat('vi-VN', {
                minimumFractionDigits: isScore ? 0 : f.digits,
                maximumFractionDigits: isScore ? 0 : f.digits,
              }).format(rawVal)
            : null;
        const positiveLabels = isScore
          ? f.vars
              .filter((v) => previewInputs[v.id]?.value === '1')
              .map((v) => v.label || v.id)
          : [];
        const hasAnyInput = Object.values(previewInputs).some((v) => v.value !== '');
        return (
          <section className="rs-exercise">
            <div className="rs-exercise-head">
              <h3>Bài tập giả định (xem thử)</h3>
            </div>
            <div className="rs-calculator">
              <div className="rs-calc-inputs">
                <Variables
                  vars={f.vars}
                  inputs={previewInputs}
                  set={setPreviewInputs}
                  score={isScore}
                />
                <div className="rs-calc-toolbar">
                  <div className="rs-row">
                    <button
                      type="button"
                      className="ash-btn"
                      data-variant="secondary"
                      data-size="sm"
                      disabled={!hasAnyInput}
                      onClick={() => setPreviewInputs({})}
                    >
                      Xóa dữ liệu thử
                    </button>
                  </div>
                  {f.examples.length > 0 && (
                    <label className="rs-examples-wrap">
                      <span>Điền từ ví dụ</span>
                      <span className="rs-select-wrap">
                        <select
                          className="rs-examples"
                          value=""
                          onChange={(e) => {
                            const picked = f.examples[Number(e.target.value)];
                            if (picked) setPreviewInputs(picked.inputs);
                          }}
                        >
                          <option value="">Chọn ví dụ</option>
                          {f.examples.map((_, idx) => (
                            <option key={idx} value={idx}>
                              Ví dụ {idx + 1}
                            </option>
                          ))}
                        </select>
                        <ChevronDown
                          size={16}
                          aria-hidden="true"
                          className="rs-select-chevron"
                        />
                      </span>
                    </label>
                  )}
                </div>
              </div>
              <div className="rs-result" data-has-result={formattedVal !== null ? 'true' : undefined}>
                <div className="rs-result-main">
                  <strong className="rs-result-title">Kết quả xem thử</strong>
                  {formattedVal !== null ? (
                    <output>
                      {formattedVal} {f.unit}
                    </output>
                  ) : (
                    <p className="rs-result-placeholder">
                      {isScore
                        ? 'Chọn Không / Có ở đủ các tiêu chí để xem tổng điểm.'
                        : 'Nhập đủ thông số hoặc chọn một ví dụ để kiểm tra kết quả.'}
                    </p>
                  )}
                  <small>{banner}</small>
                </div>
                {formattedVal !== null && isScore && (
                  <div className="rs-result-steps">
                    <span className="rs-summary-heading">
                      Ghi nhận {positiveLabels.length} / {f.vars.length} tiêu chí dương tính
                    </span>
                    {positiveLabels.length > 0 ? (
                      <ul className="rs-summary-list">
                        {positiveLabels.map((lbl, idx) => (
                          <li key={idx}>{lbl}</li>
                        ))}
                      </ul>
                    ) : (
                      <p>Không có yếu tố nguy cơ nào được chọn.</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>
        );
      })()}
      {b.formula && (b.kind !== 'score' || showFormulaPreview) && (
        <p className="rs-math">
          <span className="rs-math-label">Công thức tham chiếu</span>
          <span className="rs-math-expr">
            {expression(b.formula.expr)} → {b.formula.unit}
          </span>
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
