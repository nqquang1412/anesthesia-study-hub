import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import type { InputChoices, Inputs, Variable } from './model';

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
