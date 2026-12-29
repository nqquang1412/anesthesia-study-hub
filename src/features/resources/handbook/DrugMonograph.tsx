import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  Eye,
  EyeOff,
  FlaskConical,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react';
import { useDrugSessionWeight } from './drugSessionWeight';
import {
  banner,
  drugFields,
  isoClassMeta,
  keys,
  type Body,
  type DrugQuickCalc,
  type DrugSpec,
  type DrugSummary,
  type IsoDrugClass,
} from '../model';
import '../resources.css';

const ADULT_WEIGHT_PRESETS = ['50', '60', '70', '80'] as const;
const PEDIATRIC_WEIGHT_PRESETS = ['10', '20', '30'] as const;

export type SiblingDrugItem = {
  itemId: string;
  title: string;
  isoClass?: IsoDrugClass;
  highAlert?: boolean;
  drugSummary?: DrugSummary;
};

function parsePositiveDecimal(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function formatViNumber(val: number, maxDigits = 2, minDigits = 0): string {
  return new Intl.NumberFormat('vi-VN', {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  }).format(val);
}

function roundClean(val: number): string {
  const rounded = Math.round(val * 10000) / 10000;
  return String(rounded);
}

function compactWeightBasis(raw: string | undefined): string {
  if (!raw) return '—';
  const codes = Array.from(new Set(raw.match(/\b(?:TBW|IBW|LBW|ABW)\b/g) ?? []));
  if (codes.length > 0) return codes.join(' / ');
  const trimmed = raw.replace(/\s*\([^)]*\)/g, '').trim();
  return trimmed.length > 18 ? `${trimmed.slice(0, 17)}…` : trimmed || raw;
}

function computeAutoStep(refValue: number): number {
  if (refValue <= 0.03) return 0.005;
  if (refValue <= 0.15) return 0.01;
  if (refValue <= 0.5) return 0.05;
  if (refValue <= 1.5) return 0.1;
  if (refValue <= 5) return 0.25;
  return 1;
}

function stepRateValue(
  currentRaw: string,
  direction: -1 | 1,
  fallbackRaw: string | undefined,
  rangeMax: number | null,
  steps?: string[],
): string {
  const parsedSteps = (steps ?? [])
    .map((s) => parsePositiveDecimal(s))
    .filter((n): n is number => n !== null)
    .sort((a, b) => a - b);

  const cur = parsePositiveDecimal(currentRaw) ?? parsePositiveDecimal(fallbackRaw);
  if (cur === null) {
    if (parsedSteps.length > 0) return roundClean(parsedSteps[0]);
    return fallbackRaw ?? '1';
  }

  if (parsedSteps.length >= 2) {
    if (direction === 1) {
      const nextStep = parsedSteps.find((s) => s > cur + 1e-6);
      if (nextStep !== undefined) return roundClean(nextStep);
      const tailDiff = parsedSteps[parsedSteps.length - 1] - parsedSteps[parsedSteps.length - 2];
      return roundClean(cur + Math.max(tailDiff, computeAutoStep(cur)));
    }
    for (let i = parsedSteps.length - 1; i >= 0; i -= 1) {
      if (parsedSteps[i] < cur - 1e-6) return roundClean(parsedSteps[i]);
    }
    const headDiff = parsedSteps[1] - parsedSteps[0];
    return roundClean(Math.max(parsedSteps[0] / 2, cur - Math.max(headDiff, computeAutoStep(cur))));
  }

  const delta = computeAutoStep(rangeMax ?? cur);
  const next = cur + direction * delta;
  return roundClean(Math.max(delta, next));
}

function calcInfusionRow(
  rate: number,
  weightKg: number,
  concMcgMl: number,
  unit: string,
): { mlPerHour: number; mlPerHourText: string; doseHourLabel: string } {
  const mcgPerHour =
    unit === 'mg/kg/giờ'
      ? rate * weightKg * 1000
      : unit === 'µg/kg/giờ'
        ? rate * weightKg
        : rate * weightKg * 60;
  const mlPerHour = mcgPerHour / concMcgMl;
  const doseHourLabel =
    unit === 'mg/kg/giờ'
      ? `${formatViNumber(rate * weightKg, 1)} mg/giờ`
      : `${formatViNumber(mcgPerHour / 60, 1)} µg/phút`;
  return {
    mlPerHour,
    mlPerHourText: `${formatViNumber(mlPerHour, 1, 1)} mL/giờ`,
    doseHourLabel,
  };
}

function DrugQuickDosingCard({
  qc,
  isoClass,
  resetKey,
  compact,
  recallMode,
  isMasked,
  revealOne,
}: {
  qc: DrugQuickCalc;
  isoClass?: IsoDrugClass;
  resetKey: string;
  compact: boolean;
  recallMode: boolean;
  isMasked: (k: string) => boolean;
  revealOne: (k: string) => void;
}) {
  const [weightRaw, setWeightRaw, resetWeight] = useDrugSessionWeight();
  const [bolusRateRaw, setBolusRateRaw] = useState(qc.defaultBolusPerKg ?? '');
  const [infusionRateRaw, setInfusionRateRaw] = useState(qc.defaultInfusionRate ?? '');
  const [concIdx, setConcIdx] = useState(0);

  useEffect(() => {
    setBolusRateRaw(qc.defaultBolusPerKg ?? '');
    setInfusionRateRaw(qc.defaultInfusionRate ?? '');
    setConcIdx(0);
  }, [resetKey, qc.defaultBolusPerKg, qc.defaultInfusionRate]);

  const concentrations = qc.concentrations ?? [];
  const activeConc = concentrations[concIdx] ?? concentrations[0];
  const activeConcMgPerMl = parsePositiveDecimal(activeConc?.mgPerMl ?? qc.concentrationMgPerMl);
  const activeConcMcgPerMl = parsePositiveDecimal(
    activeConc?.mcgPerMl ?? qc.infusionConcMcgPerMl,
  );
  const activeConcMcgLabel = activeConc?.mcgPerMl ?? qc.infusionConcMcgPerMl;

  const weightKg = parsePositiveDecimal(weightRaw);
  const bolusPerKg = parsePositiveDecimal(bolusRateRaw);
  const infusionRate = parsePositiveDecimal(infusionRateRaw);
  const isBolusMcg = qc.bolusUnit === 'µg/kg';
  const hasBolus = Boolean(qc.defaultBolusPerKg);
  const hasInfusion = Boolean(qc.defaultInfusionRate && activeConcMcgPerMl !== null);
  const infUnit = qc.infusionUnit ?? 'µg/kg/phút';

  const bolusMin = parsePositiveDecimal(qc.bolusMinPerKg);
  const bolusMax = parsePositiveDecimal(qc.bolusMaxPerKg);
  const maxSingleDoseMg = parsePositiveDecimal(qc.maxSingleDoseMg);
  const laMax = parsePositiveDecimal(qc.laMaxMgPerKg);
  const laMaxEpi = parsePositiveDecimal(qc.laMaxWithEpiMgPerKg);
  const infMin = parsePositiveDecimal(qc.infusionMinRate);
  const infMax = parsePositiveDecimal(qc.infusionMaxRate);

  const weightGuardrail =
    weightKg !== null && (weightKg < 1 || weightKg > 250)
      ? `Kiểm tra lại dấu thập phân cân nặng (${formatViNumber(weightKg, 1)} kg nằm ngoài khoảng 1 – 250 kg).`
      : null;

  const bolusResult = (() => {
    if (!hasBolus || weightKg === null || bolusPerKg === null || activeConcMgPerMl === null) {
      return null;
    }
    if (isBolusMcg) {
      const totalMcg = weightKg * bolusPerKg;
      const totalMg = totalMcg / 1000;
      const volMl = totalMg / activeConcMgPerMl;
      return {
        totalMg,
        doseText: `${formatViNumber(totalMcg, 1)} µg`,
        volText: `${formatViNumber(volMl, 2)} mL`,
      };
    }
    const totalMg = weightKg * bolusPerKg;
    const volMl = totalMg / activeConcMgPerMl;
    return {
      totalMg,
      doseText: `${formatViNumber(totalMg, 1)} mg`,
      volText: `${formatViNumber(volMl, 2)} mL`,
    };
  })();

  const bolusGuardrail = ((): { tone: 'danger' | 'warn'; text: string } | null => {
    if (!hasBolus || weightKg === null || bolusPerKg === null || !bolusResult) return null;
    if (laMax !== null) {
      if (laMaxEpi !== null && bolusPerKg > laMaxEpi) {
        return {
          tone: 'danger',
          text: `Vượt trần độc tính thuốc tê (LA Max) kể cả khi có Adrenaline (> ${formatViNumber(laMaxEpi, 1)} mg/kg = ${formatViNumber(laMaxEpi * weightKg, 0)} mg). Nguy cơ ngộ độc thuốc tê toàn thân (LAST)!`,
        };
      }
      if (bolusPerKg > laMax) {
        const plainCapMg =
          maxSingleDoseMg !== null ? Math.min(laMax * weightKg, maxSingleDoseMg) : laMax * weightKg;
        return {
          tone: 'danger',
          text: laMaxEpi
            ? `Vượt trần LA Max đơn thuần (> ${formatViNumber(laMax, 1)} mg/kg, tối đa ${formatViNumber(plainCapMg, 0)} mg). Chỉ cân nhắc tới ${formatViNumber(laMaxEpi, 1)} mg/kg khi có Adrenaline và hút kiểm tra mạch kỹ.`
            : `Vượt trần LA Max tham chiếu (> ${formatViNumber(laMax, 1)} mg/kg, tối đa ${formatViNumber(plainCapMg, 0)} mg). Nguy cơ LAST.`,
        };
      }
    }
    if (maxSingleDoseMg !== null && bolusResult.totalMg > maxSingleDoseMg) {
      const useMcg = isBolusMcg || maxSingleDoseMg < 1;
      const actualStr = useMcg
        ? `${formatViNumber(bolusResult.totalMg * 1000, 0)} µg`
        : `${formatViNumber(bolusResult.totalMg, 1)} mg`;
      const capStr = useMcg
        ? `${formatViNumber(maxSingleDoseMg * 1000, 0)} µg`
        : `${formatViNumber(maxSingleDoseMg, 1)} mg`;
      return {
        tone: 'danger',
        text: `Tổng liều ${actualStr} vượt trần đơn liều tham chiếu (${capStr}). Hãy đối chiếu lại cân nặng hoặc mức liều.`,
      };
    }
    if (
      (bolusMin !== null && bolusPerKg < bolusMin) ||
      (bolusMax !== null && bolusPerKg > bolusMax)
    ) {
      const rangeStr =
        bolusMin !== null && bolusMax !== null
          ? `${formatViNumber(bolusMin, 2)} – ${formatViNumber(bolusMax, 2)} ${qc.bolusUnit ?? 'mg/kg'}`
          : qc.bolusRangeHint ?? '';
      return {
        tone: 'warn',
        text: `Mức liều ${formatViNumber(bolusPerKg, 2)} ${qc.bolusUnit ?? 'mg/kg'} nằm ngoài dải tham chiếu thường quy (${rangeStr}).`,
      };
    }
    return null;
  })();

  const infusionResult = (() => {
    if (!hasInfusion || weightKg === null || infusionRate === null || activeConcMcgPerMl === null) {
      return null;
    }
    return calcInfusionRow(infusionRate, weightKg, activeConcMcgPerMl, infUnit);
  })();

  const infusionGuardrail = ((): { tone: 'warn'; text: string } | null => {
    if (!hasInfusion || infusionRate === null) return null;
    if (
      (infMin !== null && infusionRate < infMin) ||
      (infMax !== null && infusionRate > infMax)
    ) {
      const rangeStr =
        infMin !== null && infMax !== null
          ? `${formatViNumber(infMin, 2)} – ${formatViNumber(infMax, 2)} ${infUnit}`
          : qc.infusionRangeHint ?? '';
      return {
        tone: 'warn',
        text: `Tốc độ ${formatViNumber(infusionRate, 2)} ${infUnit} nằm ngoài dải truyền tham chiếu (${rangeStr}).`,
      };
    }
    return null;
  })();

  const titrationRows = (() => {
    if (
      !hasInfusion ||
      !qc.infusionSteps ||
      qc.infusionSteps.length === 0 ||
      weightKg === null ||
      activeConcMcgPerMl === null
    ) {
      return [];
    }
    const parsed = qc.infusionSteps
      .map((raw) => ({ raw, val: parsePositiveDecimal(raw) }))
      .filter((x): x is { raw: string; val: number } => x.val !== null);
    let nearestIdx = -1;
    let bestDiff = Number.POSITIVE_INFINITY;
    if (infusionRate !== null) {
      parsed.forEach((item, idx) => {
        const diff = Math.abs(item.val - infusionRate);
        if (diff < bestDiff) {
          bestDiff = diff;
          nearestIdx = idx;
        }
      });
    }
    return parsed.map((item, idx) => ({
      ...item,
      nearest: idx === nearestIdx,
      ...calcInfusionRow(item.val, weightKg, activeConcMcgPerMl, infUnit),
    }));
  })();

  return (
    <section
      className="rs-drug-calc"
      data-testid="drug-quick-calc"
      data-iso-class={isoClass}
    >
      <div className="rs-drug-calc-head">
        <div>
          <h3>Tính nháp liều theo cân nặng &amp; bơm tiêm điện</h3>
          <p className="rs-drug-calc-sub">{activeConc?.label ?? qc.concentrationLabel}</p>
        </div>
        {qc.weightBasis && (
          <span className="rs-weight-basis-pill">
            {recallMode && isMasked('pk-weight') ? 'Cơ sở cân nặng đang ẩn' : `Tính theo ${qc.weightBasis}`}
          </span>
        )}
      </div>

      {concentrations.length > 1 && (
        <div className="rs-conc-switcher" role="group" aria-label="Chọn nồng độ pha">
          <span className="rs-conc-label">Nồng độ pha:</span>
          <div className="rs-conc-chips">
            {concentrations.map((opt, idx) => (
              <button
                key={opt.label}
                type="button"
                className="ash-chip rs-weight-chip"
                data-size="sm"
                data-conc-idx={idx}
                aria-pressed={concIdx === idx}
                onClick={() => setConcIdx(idx)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {activeConc?.prepNote && (
        <div className="rs-prep-strip" data-testid="drug-syringe-prep">
          <FlaskConical size={16} aria-hidden="true" className="rs-prep-icon" />
          <p>
            <strong>Cách pha chuẩn:</strong> {activeConc.prepNote}
          </p>
        </div>
      )}

      <div className="rs-drug-weight-bar">
        <label className="rs-drug-calc-field">
          <span>
            Cân nặng giả định
            {qc.weightBasis && !(recallMode && isMasked('pk-weight'))
              ? ` (${qc.weightBasis})`
              : ''}{' '}
            · kg
          </span>
          <input
            inputMode="decimal"
            autoComplete="off"
            aria-label="Cân nặng giả định tính liều thuốc"
            value={weightRaw}
            onChange={(e) => setWeightRaw(e.target.value)}
            placeholder="VD: 60"
          />
        </label>
        <div className="rs-drug-weight-presets" role="group" aria-label="Mức cân nặng mẫu">
          {qc.pediatricPresets && !compact && (
            <span className="rs-preset-group" aria-label="Mẫu nhi khoa">
              <span className="rs-preset-label">Nhi:</span>
              {PEDIATRIC_WEIGHT_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="ash-chip rs-weight-chip rs-weight-chip-peds"
                  data-size="sm"
                  aria-pressed={weightRaw.trim() === preset}
                  onClick={() => setWeightRaw(preset)}
                >
                  {preset} kg
                </button>
              ))}
            </span>
          )}
          {ADULT_WEIGHT_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              className="ash-chip rs-weight-chip"
              data-size="sm"
              aria-pressed={weightRaw.trim() === preset}
              onClick={() => setWeightRaw(preset)}
            >
              {preset} kg
            </button>
          ))}
          {weightRaw.trim() !== '60' && (
            <button
              type="button"
              className="ash-btn"
              data-variant="ghost"
              data-size="sm"
              aria-label="Đặt lại cân nặng về 60 kg"
              onClick={resetWeight}
            >
              <RotateCcw size={12} aria-hidden="true" />
              <span>60 kg</span>
            </button>
          )}
          <button
            type="button"
            className="ash-btn"
            data-variant="ghost"
            data-size="sm"
            onClick={() => setWeightRaw('')}
          >
            Xóa
          </button>
        </div>
      </div>

      {weightGuardrail && (
        <div
          className="rs-guardrail-banner"
          data-guardrail="warn"
          data-testid="drug-weight-guardrail"
          role="status"
        >
          <AlertTriangle size={16} aria-hidden="true" className="rs-guardrail-icon" />
          <span>{weightGuardrail}</span>
        </div>
      )}

      {laMax !== null && weightKg !== null && (() => {
        const rawPlainMaxMg = laMax * weightKg;
        const cappedPlain = maxSingleDoseMg !== null && rawPlainMaxMg > maxSingleDoseMg;
        const effectivePlainMaxMg = cappedPlain ? maxSingleDoseMg! : rawPlainMaxMg;
        return (
          <div className="rs-la-max-strip" data-testid="drug-la-max-strip">
            <span>
              <strong>Trần ngộ độc thuốc tê (LA Max · {formatViNumber(weightKg, 1)}{'\u00A0'}kg):</strong>{' '}
              Đơn thuần <strong>{formatViNumber(laMax, 1)}{'\u00A0'}mg/kg</strong> (
              {formatViNumber(effectivePlainMaxMg, 0)}{'\u00A0'}mg
              {cappedPlain ? ' · trần đơn liều' : ''}
              {activeConcMgPerMl
                ? ` ≈ ${formatViNumber(effectivePlainMaxMg / activeConcMgPerMl, 1)}\u00A0mL`
                : ''}
              )
              {laMaxEpi !== null && (
                <>
                  {' · '}Có Adrenaline <strong>{formatViNumber(laMaxEpi, 1)}{'\u00A0'}mg/kg</strong> (
                  {formatViNumber(laMaxEpi * weightKg, 0)}{'\u00A0'}mg
                  {activeConcMgPerMl
                    ? ` ≈ ${formatViNumber((laMaxEpi * weightKg) / activeConcMgPerMl, 1)}\u00A0mL`
                    : ''}
                  )
                </>
              )}
            </span>
          </div>
        );
      })()}

      <div
        className="rs-drug-calc-lanes"
        data-two-lanes={!compact && hasBolus && hasInfusion ? 'true' : undefined}
        data-single-lane={!compact && hasBolus !== hasInfusion ? 'true' : undefined}
      >
        {hasBolus && (
          <div className="rs-drug-lane">
            <div className="rs-drug-calc-field-group">
              <label className="rs-drug-calc-field" htmlFor={`bolus-${resetKey}`}>
                <span>Liều Bolus · {qc.bolusUnit ?? 'mg/kg'}</span>
              </label>
              <div className="rs-stepper-row">
                <button
                  type="button"
                  className="ash-btn rs-stepper-btn"
                  data-variant="secondary"
                  data-size="sm"
                  aria-label="Giảm liều bolus"
                  onClick={() =>
                    setBolusRateRaw((prev) =>
                      stepRateValue(prev, -1, qc.defaultBolusPerKg, bolusMax),
                    )
                  }
                >
                  <Minus size={16} aria-hidden="true" />
                </button>
                <input
                  id={`bolus-${resetKey}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={bolusRateRaw}
                  onChange={(e) => setBolusRateRaw(e.target.value)}
                />
                <button
                  type="button"
                  className="ash-btn rs-stepper-btn"
                  data-variant="secondary"
                  data-size="sm"
                  aria-label="Tăng liều bolus"
                  onClick={() =>
                    setBolusRateRaw((prev) =>
                      stepRateValue(prev, 1, qc.defaultBolusPerKg, bolusMax),
                    )
                  }
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              </div>
              {qc.bolusRangeHint && (
                <span className="rs-field-hint">Tham chiếu: {qc.bolusRangeHint}</span>
              )}
            </div>
            <div
              className="rs-drug-readout"
              data-active={bolusResult ? 'true' : undefined}
              data-danger={bolusGuardrail?.tone === 'danger' ? 'true' : undefined}
            >
              <span className="rs-drug-readout-label">
                Tổng liều &amp; thể tích rút
                {bolusGuardrail?.tone === 'danger' && (
                  <span className="rs-readout-danger-tag"> · Vượt trần</span>
                )}
              </span>
              {bolusResult ? (
                recallMode && isMasked('calc-bolus') ? (
                  <button
                    type="button"
                    className="rs-recall-pill"
                    onClick={() => revealOne('calc-bolus')}
                  >
                    <Eye size={12} aria-hidden="true" />
                    <span>Tự nhẩm tổng liều &amp; mL · Bấm xem</span>
                  </button>
                ) : (
                  <strong className="rs-drug-readout-val">
                    {bolusResult.doseText} <span className="rs-drug-readout-sep">→</span>{' '}
                    {bolusResult.volText}
                  </strong>
                )
              ) : (
                <span className="rs-drug-readout-empty">
                  Nhập cân nặng và mức liều để quy đổi
                </span>
              )}
            </div>
            {bolusGuardrail && (
              <div
                className="rs-guardrail-banner"
                data-guardrail={bolusGuardrail.tone}
                data-testid={`drug-guardrail-${bolusGuardrail.tone}`}
                role={bolusGuardrail.tone === 'danger' ? 'alert' : 'status'}
              >
                <AlertTriangle size={16} aria-hidden="true" className="rs-guardrail-icon" />
                <span>{bolusGuardrail.text}</span>
              </div>
            )}
          </div>
        )}

        {hasInfusion && (
          <div className="rs-drug-lane">
            <div className="rs-drug-calc-field-group">
              <label className="rs-drug-calc-field" htmlFor={`infusion-${resetKey}`}>
                <span>Truyền duy trì · {infUnit}</span>
              </label>
              <div className="rs-stepper-row">
                <button
                  type="button"
                  className="ash-btn rs-stepper-btn"
                  data-variant="secondary"
                  data-size="sm"
                  aria-label="Giảm tốc độ truyền"
                  onClick={() =>
                    setInfusionRateRaw((prev) =>
                      stepRateValue(prev, -1, qc.defaultInfusionRate, infMax, qc.infusionSteps),
                    )
                  }
                >
                  <Minus size={16} aria-hidden="true" />
                </button>
                <input
                  id={`infusion-${resetKey}`}
                  inputMode="decimal"
                  autoComplete="off"
                  value={infusionRateRaw}
                  onChange={(e) => setInfusionRateRaw(e.target.value)}
                />
                <button
                  type="button"
                  className="ash-btn rs-stepper-btn"
                  data-variant="secondary"
                  data-size="sm"
                  aria-label="Tăng tốc độ truyền"
                  onClick={() =>
                    setInfusionRateRaw((prev) =>
                      stepRateValue(prev, 1, qc.defaultInfusionRate, infMax, qc.infusionSteps),
                    )
                  }
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              </div>
              {qc.infusionRangeHint && (
                <span className="rs-field-hint">Tham chiếu: {qc.infusionRangeHint}</span>
              )}
            </div>
            <div className="rs-drug-readout" data-active={infusionResult ? 'true' : undefined}>
              <span className="rs-drug-readout-label">
                Tốc độ bơm tiêm điện (pha {activeConcMcgLabel} µg/mL)
              </span>
              {infusionResult ? (
                recallMode && isMasked('calc-infusion') ? (
                  <button
                    type="button"
                    className="rs-recall-pill"
                    onClick={() => revealOne('calc-infusion')}
                  >
                    <Eye size={12} aria-hidden="true" />
                    <span>Tự nhẩm mL/giờ · Bấm xem</span>
                  </button>
                ) : (
                  <strong className="rs-drug-readout-val">
                    {infusionResult.mlPerHourText}{' '}
                    <span className="rs-drug-readout-sub">({infusionResult.doseHourLabel})</span>
                  </strong>
                )
              ) : (
                <span className="rs-drug-readout-empty">
                  Nhập cân nặng và tốc độ truyền để quy đổi
                </span>
              )}
            </div>
            {infusionGuardrail && (
              <div
                className="rs-guardrail-banner"
                data-guardrail="warn"
                data-testid="drug-infusion-guardrail-warn"
                role="status"
              >
                <AlertTriangle size={16} aria-hidden="true" className="rs-guardrail-icon" />
                <span>{infusionGuardrail.text}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {titrationRows.length > 0 && !(recallMode && isMasked('calc-infusion')) && (
        <div className="rs-titration-wrap" data-testid="drug-titration-grid">
          <div className="rs-titration-head">
            <span>
              Bảng chuẩn độ nhanh ({formatViNumber(weightKg!, 1)} kg · pha {activeConcMcgLabel}{' '}
              µg/mL)
            </span>
            <span className="rs-titration-hint">Chạm một mức để nạp nhanh</span>
          </div>
          <div className="rs-titration-grid" role="list">
            {titrationRows.map((row) => (
              <button
                key={row.raw}
                type="button"
                role="listitem"
                className="rs-titration-row"
                data-nearest={row.nearest ? 'true' : undefined}
                onClick={() => setInfusionRateRaw(row.raw)}
              >
                <span className="rs-titration-rate">
                  {formatViNumber(row.val, 2)} {infUnit}
                </span>
                <span className="rs-titration-dose">{row.doseHourLabel}</span>
                <strong className="rs-titration-ml">{row.mlPerHourText}</strong>
              </button>
            ))}
          </div>
        </div>
      )}

      <p className="rs-drug-calc-foot">
        {banner} · Cân nặng phiên ({weightRaw.trim() || '—'} kg) chỉ giữ trong RAM phiên học này
        (Zero-PHI).
      </p>
    </section>
  );
}

function StructuredDrugMonograph({
  body,
  spec,
  stationKey,
  currentItemId,
  siblingDrugs,
  onSelectSibling,
  onOpenSources,
  compact,
}: {
  body: Body;
  spec: DrugSpec;
  stationKey: string;
  currentItemId?: string;
  siblingDrugs?: SiblingDrugItem[];
  onSelectSibling?: (itemId: string) => void;
  onOpenSources?: () => void;
  compact: boolean;
}) {
  const [recallMode, setRecallMode] = useState(false);
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(() => new Set());
  const [activeJump, setActiveJump] = useState<'pk' | 'calc' | 'dosing' | 'compare' | 'safety'>(
    'pk',
  );

  const pkRef = useRef<HTMLElement>(null);
  const calcRef = useRef<HTMLDivElement>(null);
  const dosingRef = useRef<HTMLElement>(null);
  const compareRef = useRef<HTMLDetailsElement>(null);
  const safetyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setRecallMode(false);
    setRevealedKeys(new Set());
    setActiveJump('pk');
  }, [stationKey]);

  const isMasked = (key: string) => recallMode && !revealedKeys.has(key);
  const isRevealed = (key: string) => recallMode && revealedKeys.has(key);
  const revealOne = (key: string) =>
    setRevealedKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  const hideOne = (key: string) =>
    setRevealedKeys((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });

  const isoInfo = spec.isoClass ? isoClassMeta[spec.isoClass] : null;
  const hasSiblings = !compact && Boolean(siblingDrugs && siblingDrugs.length > 1);
  const jumpTo = (
    section: 'pk' | 'calc' | 'dosing' | 'compare' | 'safety',
    el: HTMLElement | null,
  ) => {
    setActiveJump(section);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div
      className="rs-monograph-stack"
      data-testid="drug-structured-monograph"
      data-compact={compact ? 'true' : undefined}
    >
      {/* 0. Dải định danh chuẩn ISO 26825:2020 · Tall-Man · High-Alert · Active Recall */}
      {(isoInfo || spec.highAlert || spec.tallMan || !compact) && (
        <div
          className="rs-iso-bar"
          data-testid="drug-iso-bar"
          data-iso-class={spec.isoClass}
        >
          <div className="rs-iso-identity">
            {isoInfo && (
              <span className="rs-iso-badge">
                <span
                  className="rs-iso-swatch"
                  data-iso-class={spec.isoClass}
                  data-striped={isoInfo.striped ? 'true' : undefined}
                  aria-hidden="true"
                />
                <span>{compact ? isoInfo.shortLabel : isoInfo.label}</span>
              </span>
            )}
            {spec.tallMan && (
              <span className="rs-tallman-pill" data-testid="drug-tallman">
                LASA: <strong>{spec.tallMan}</strong>
              </span>
            )}
            {spec.highAlert && (
              <span
                className="rs-high-alert-pill"
                data-testid="drug-high-alert"
                title="Thuốc nguy cơ cao cần đối chiếu chéo nồng độ & liều (ISMP High-Alert)"
              >
                <AlertTriangle size={12} aria-hidden="true" />
                <span>High-Alert</span>
              </span>
            )}
          </div>
          {!compact && (
            <button
              type="button"
              className="ash-btn rs-recall-toggle"
              data-variant={recallMode ? 'primary' : 'secondary'}
              data-size="sm"
              aria-pressed={recallMode}
              data-testid="drug-recall-toggle"
              onClick={() => {
                setRecallMode((v) => !v);
                setRevealedKeys(new Set());
              }}
            >
              {recallMode ? (
                <Eye size={16} aria-hidden="true" />
              ) : (
                <EyeOff size={16} aria-hidden="true" />
              )}
              <span>{recallMode ? 'Hiện liều & PK' : 'Ẩn liều & PK'}</span>
            </button>
          )}
        </div>
      )}

      {/* Thanh nhảy mục nhanh cho Tablet dọc / Điện thoại (< 50rem) */}
      {!compact && (
        <nav className="rs-drug-jump-nav" aria-label="Nhảy nhanh tới phần trong chuyên khảo">
          <button
            type="button"
            className="ash-chip rs-jump-pill"
            data-size="sm"
            aria-current={activeJump === 'pk' ? 'true' : undefined}
            onClick={() => jumpTo('pk', pkRef.current)}
          >
            PK
          </button>
          {spec.quickCalc && (
            <button
              type="button"
              className="ash-chip rs-jump-pill"
              data-size="sm"
              aria-current={activeJump === 'calc' ? 'true' : undefined}
              onClick={() => jumpTo('calc', calcRef.current)}
            >
              Tính nháp
            </button>
          )}
          <button
            type="button"
            className="ash-chip rs-jump-pill"
            data-size="sm"
            aria-current={activeJump === 'dosing' ? 'true' : undefined}
            onClick={() => jumpTo('dosing', dosingRef.current)}
          >
            Liều dùng
          </button>
          {hasSiblings && (
            <button
              type="button"
              className="ash-chip rs-jump-pill"
              data-size="sm"
              aria-current={activeJump === 'compare' ? 'true' : undefined}
              onClick={() => {
                if (compareRef.current) compareRef.current.open = true;
                jumpTo('compare', compareRef.current);
              }}
            >
              So sánh
            </button>
          )}
          <button
            type="button"
            className="ash-chip rs-jump-pill"
            data-size="sm"
            aria-current={activeJump === 'safety' ? 'true' : undefined}
            onClick={() => jumpTo('safety', safetyRef.current)}
          >
            An toàn
          </button>
        </nav>
      )}

      {/* 1. Thanh Dược động học thực hành & Cơ sở tính liều */}
      <section ref={pkRef} className="rs-pk-grid" aria-label="Dược động học thực hành">
        <div className="rs-pk-cell" data-revealed={isRevealed('pk-weight') ? 'true' : undefined}>
          <div className="rs-pk-head">
            <span className="rs-pk-label">Cân nặng tính liều</span>
            {isRevealed('pk-weight') && (
              <button
                type="button"
                className="rs-recall-rehide"
                onClick={() => hideOne('pk-weight')}
              >
                <EyeOff size={12} aria-hidden="true" />
                <span>Ẩn lại</span>
              </button>
            )}
          </div>
          {isMasked('pk-weight') ? (
            <button
              type="button"
              className="rs-recall-pill"
              onClick={() => revealOne('pk-weight')}
            >
              <Eye size={12} aria-hidden="true" />
              <span>Tự nhẩm TBW/IBW/LBW · Bấm xem</span>
            </button>
          ) : (
            <>
              <strong className="rs-pk-val">{spec.pk.weightBasis}</strong>
              {spec.pk.weightNote && <span className="rs-pk-note">{spec.pk.weightNote}</span>}
            </>
          )}
        </div>
        <div className="rs-pk-cell" data-revealed={isRevealed('pk-onset') ? 'true' : undefined}>
          <div className="rs-pk-head">
            <span className="rs-pk-label">Khởi phát (Onset)</span>
            {isRevealed('pk-onset') && (
              <button
                type="button"
                className="rs-recall-rehide"
                onClick={() => hideOne('pk-onset')}
              >
                <EyeOff size={12} aria-hidden="true" />
                <span>Ẩn lại</span>
              </button>
            )}
          </div>
          {isMasked('pk-onset') ? (
            <button
              type="button"
              className="rs-recall-pill"
              onClick={() => revealOne('pk-onset')}
            >
              <Eye size={12} aria-hidden="true" />
              <span>Tự nhẩm Onset &amp; Đỉnh · Bấm xem</span>
            </button>
          ) : (
            <>
              <strong className="rs-pk-val">{spec.pk.onset}</strong>
              <span className="rs-pk-note">Đỉnh: {spec.pk.peak}</span>
            </>
          )}
        </div>
        <div className="rs-pk-cell" data-revealed={isRevealed('pk-duration') ? 'true' : undefined}>
          <div className="rs-pk-head">
            <span className="rs-pk-label">Thời gian tác dụng</span>
            {isRevealed('pk-duration') && (
              <button
                type="button"
                className="rs-recall-rehide"
                onClick={() => hideOne('pk-duration')}
              >
                <EyeOff size={12} aria-hidden="true" />
                <span>Ẩn lại</span>
              </button>
            )}
          </div>
          {isMasked('pk-duration') ? (
            <button
              type="button"
              className="rs-recall-pill"
              onClick={() => revealOne('pk-duration')}
            >
              <Eye size={12} aria-hidden="true" />
              <span>Tự nhẩm thời gian tác dụng · Bấm xem</span>
            </button>
          ) : (
            <strong className="rs-pk-val">{spec.pk.duration}</strong>
          )}
        </div>
        <div className="rs-pk-cell">
          <span className="rs-pk-label">Chuyển hóa &amp; Thải trừ</span>
          <span className="rs-pk-note rs-pk-prose">{spec.pk.elimination}</span>
        </div>
      </section>

      {/* 2. Máy tính nháp liều theo cân nặng & tốc độ bơm tiêm điện */}
      {spec.quickCalc && (
        <div ref={calcRef}>
          <DrugQuickDosingCard
            qc={spec.quickCalc}
            isoClass={spec.isoClass}
            resetKey={stationKey}
            compact={compact}
            recallMode={recallMode}
            isMasked={isMasked}
            revealOne={revealOne}
          />
        </div>
      )}

      {/* 3. Bảng liều chuẩn hóa theo chỉ định & đường dùng */}
      <section ref={dosingRef} className="rs-dosing-card">
        <div className="rs-dosing-head">
          <h3>Liều dùng &amp; Đường dùng theo chỉ định</h3>
          {body.drug?.form && <span className="rs-dosing-form">{body.drug.form}</span>}
        </div>
        <table className="rs-dosing-table">
          <thead>
            <tr>
              <th>Chỉ định lâm sàng</th>
              <th>Đường dùng</th>
              <th>Liều tham chiếu</th>
              <th>Lưu ý thực hành</th>
            </tr>
          </thead>
          <tbody>
            {spec.dosing.map((row, idx) => (
              <tr key={idx}>
                <td data-col="Chỉ định" className="rs-dosing-ind">
                  {row.indication}
                </td>
                <td data-col="Đường dùng">
                  <span className="rs-route-tag">{row.route}</span>
                </td>
                <td data-col="Liều tham chiếu" className="rs-dosing-amount">
                  {isMasked(`dose-${idx}`) ? (
                    <button
                      type="button"
                      className="rs-recall-pill"
                      onClick={() => revealOne(`dose-${idx}`)}
                    >
                      <Eye size={12} aria-hidden="true" />
                      <span>Tự nhẩm liều · Bấm xem</span>
                    </button>
                  ) : (
                    row.dose
                  )}
                </td>
                <td data-col="Lưu ý" className="rs-dosing-notes">
                  {row.notes || '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* 4. Cơ chế (+ Hồ sơ thụ thể) & Đối tượng đặc biệt */}
      <div className="rs-monograph-two-col">
        {body.drug?.mechanism && (
          <section className="rs-monograph-box">
            <h3>Cơ chế dược lý cốt lõi</h3>
            <p>{body.drug.mechanism}</p>
            {spec.receptorProfile && spec.receptorProfile.length > 0 && (
              <div className="rs-receptor-block" data-testid="drug-receptor-profile">
                <span className="rs-receptor-title">Ái lực thụ thể &amp; Tác động huyết động</span>
                <div className="rs-receptor-list">
                  {spec.receptorProfile.map((rec) => {
                    const clamped = Math.max(0, Math.min(4, Math.round(rec.level)));
                    return (
                      <div key={rec.target} className="rs-receptor-row">
                        <div className="rs-receptor-head">
                          <strong className="rs-receptor-target">{rec.target}</strong>
                          <span
                            className="rs-receptor-meter"
                            data-level={clamped}
                            aria-label={`${rec.target}: mức ${clamped} trên 4`}
                          >
                            <i className="rs-receptor-seg" aria-hidden="true" />
                            <i className="rs-receptor-seg" aria-hidden="true" />
                            <i className="rs-receptor-seg" aria-hidden="true" />
                            <i className="rs-receptor-seg" aria-hidden="true" />
                          </span>
                        </div>
                        {rec.effect && <span className="rs-receptor-effect">{rec.effect}</span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )}
        {spec.populations && spec.populations.length > 0 && (
          <section className="rs-monograph-box">
            <h3>Đối tượng đặc biệt</h3>
            <dl className="rs-pop-list">
              {spec.populations.map((pop, idx) => (
                <div key={idx} className="rs-pop-row">
                  <dt>{pop.group}</dt>
                  <dd>{pop.guidance}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}
      </div>

      {/* 5. So sánh nhanh cùng nhóm thuốc */}
      {hasSiblings && siblingDrugs && (
        <details
          ref={compareRef}
          className="rs-peer-compare"
          data-testid="drug-peer-compare"
        >
          <summary className="rs-peer-compare-summary">
            <span className="rs-peer-compare-title">
              <ChevronDown size={16} aria-hidden="true" className="rs-peer-chev" />
              <span>So sánh nhanh cùng nhóm thuốc ({siblingDrugs.length} thuốc)</span>
            </span>
            <span className="rs-peer-compare-hint">Bấm để đối chiếu Onset · Thời gian · Liều chính</span>
          </summary>
          <div className="rs-peer-table-wrap">
            <table className="rs-peer-table">
              <thead>
                <tr>
                  <th>Thuốc</th>
                  <th>Cân nặng</th>
                  <th>Khởi phát</th>
                  <th>Tác dụng</th>
                  <th>Liều chính</th>
                </tr>
              </thead>
              <tbody>
                {siblingDrugs.map((peer) => {
                  const isCurrent =
                    peer.itemId === currentItemId || peer.title === body.title;
                  const shortTitle = peer.title.split('·')[0].trim();
                  return (
                    <tr key={peer.itemId} data-current={isCurrent ? 'true' : undefined}>
                      <td data-col="Thuốc">
                        <div className="rs-peer-name-cell">
                          {peer.isoClass && (
                            <span
                              className="rs-drug-chip-dot"
                              data-iso-class={peer.isoClass}
                              data-striped={
                                peer.isoClass === 'nmba_reversal' ? 'true' : undefined
                              }
                              aria-hidden="true"
                            />
                          )}
                          {isCurrent || !onSelectSibling ? (
                            <strong>{shortTitle}</strong>
                          ) : (
                            <button
                              type="button"
                              className="rs-peer-link"
                              onClick={() => onSelectSibling(peer.itemId)}
                            >
                              {shortTitle}
                            </button>
                          )}
                        </div>
                      </td>
                      <td data-col="Cân nặng" className="rs-peer-weight">
                        {isCurrent && recallMode
                          ? '•••'
                          : compactWeightBasis(peer.drugSummary?.weightBasis)}
                      </td>
                      <td data-col="Khởi phát">
                        {isCurrent && recallMode ? '•••' : peer.drugSummary?.onset || '—'}
                      </td>
                      <td data-col="Tác dụng">
                        {isCurrent && recallMode ? '•••' : peer.drugSummary?.duration || '—'}
                      </td>
                      <td data-col="Liều chính" className="rs-peer-dose">
                        {isCurrent && recallMode ? '•••' : peer.drugSummary?.primaryDose || '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {/* 6. An toàn: Chống chỉ định · Tác dụng bất lợi · Pha loãng & Tương kỵ */}
      <div ref={safetyRef} className="rs-safety-grid">
        {spec.safety.contraindications && spec.safety.contraindications.length > 0 && (
          <section className="rs-safety-box" data-tone="danger">
            <h3>Chống chỉ định &amp; Cảnh báo</h3>
            <ul>
              {spec.safety.contraindications.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </section>
        )}
        {spec.safety.adverse && spec.safety.adverse.length > 0 && (
          <section className="rs-safety-box" data-tone="warn">
            <h3>Tác dụng bất lợi trọng tâm</h3>
            <ul>
              {spec.safety.adverse.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </section>
        )}
        {spec.safety.dilutionCompat && spec.safety.dilutionCompat.length > 0 && (
          <section className="rs-safety-box" data-tone="info">
            <h3>Pha loãng chuẩn &amp; Tương kỵ</h3>
            <ul>
              {spec.safety.dilutionCompat.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {/* 7. Tài liệu tham khảo gọn cuối chuyên khảo */}
      {!compact && body.sources && body.sources.length > 0 && (
        <section
          className="rs-drug-refs"
          aria-label="Tài liệu tham khảo"
          data-testid="drug-references-footer"
        >
          <header className="rs-drug-refs-head">
            <div className="rs-drug-refs-title">
              <BookOpen size={16} aria-hidden="true" />
              <h3>Tài liệu tham khảo</h3>
            </div>
            {onOpenSources && (
              <button
                type="button"
                className="ash-btn"
                data-variant="ghost"
                data-size="sm"
                onClick={onOpenSources}
              >
                Tra cứu sách PDF
              </button>
            )}
          </header>
          <ol className="rs-drug-refs-list">
            {body.sources.map((s) => {
              const ed = s.edition?.trim();
              const editionLabel = ed
                ? /^\d+$/.test(ed)
                  ? `Ấn bản ${ed}`
                  : ed
                : '';
              const ver = s.version?.trim();
              const versionLabel =
                ver && !ver.toLowerCase().includes('set id') ? ver : '';
              return (
                <li key={s.sourceId} className="rs-drug-refs-item">
                  <strong>{s.title}</strong>
                  {editionLabel && (
                    <span className="rs-drug-refs-meta"> · {editionLabel}</span>
                  )}
                  {versionLabel && (
                    <span className="rs-drug-refs-meta"> ({versionLabel})</span>
                  )}
                  {s.location && (
                    <span className="rs-drug-refs-loc"> — {s.location}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}
      {compact && !spec.quickCalc && (
        <p className="rs-drug-calc-foot">{banner}</p>
      )}
    </div>
  );
}

export function DrugMonograph({
  body,
  stationKey = body.title,
  currentItemId,
  siblingDrugs,
  onSelectSibling,
  onOpenSources,
  compact = false,
}: {
  body: Body;
  stationKey?: string;
  currentItemId?: string;
  siblingDrugs?: SiblingDrugItem[];
  onSelectSibling?: (itemId: string) => void;
  onOpenSources?: () => void;
  compact?: boolean;
}) {
  if (body.drugSpec) {
    return (
      <StructuredDrugMonograph
        body={body}
        spec={body.drugSpec}
        stationKey={stationKey}
        currentItemId={currentItemId}
        siblingDrugs={siblingDrugs}
        onSelectSibling={onSelectSibling}
        onOpenSources={onOpenSources}
        compact={compact}
      />
    );
  }
  if (!body.drug) return null;
  return (
    <>
      <div className="rs-drug-grid">
        {keys(drugFields).map((k) => (
          <article className="rs-drug-card" key={k}>
            <h3>{drugFields[k]}</h3>
            <p>{body.drug![k]}</p>
          </article>
        ))}
      </div>
      {compact && <p className="rs-drug-calc-foot">{banner}</p>}
    </>
  );
}
