import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DrugMonograph, type SiblingDrugItem } from './handbook/DrugMonograph';
import { OsceRubric, splitClinicalBullets } from './osce/OsceRubric';
import { VisualFlowchart } from './osce/VisualFlowchart';
import { Variables } from './Variables';
import { banner, expression, type Body, type Expr, type Inputs, type OsceViewMode } from './model';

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

  return (
    <>
      {nodes.length > 0 &&
        (b.kind === 'osce' && osceViewMode === 'rubric' ? (
          <OsceRubric
            nodes={nodes}
            checkedMap={checkedMap}
            onToggleCheck={(key) =>
              setCheckedMap((prev) => ({
                ...prev,
                [key]: !prev[key],
              }))
            }
            onResetChecks={() => setCheckedMap({})}
          />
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
