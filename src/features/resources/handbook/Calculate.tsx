import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  banner,
  message,
  request,
  type Formula,
  type FormulaTier,
  type InputChoices,
  type Inputs,
} from '../model';
import { Variables } from '../Variables';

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
