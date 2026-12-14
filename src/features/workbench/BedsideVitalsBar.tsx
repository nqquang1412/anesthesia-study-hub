import { type BedsideVitals } from '../../lib/tauriApi';

export interface BedsideVitalsBarProps {
  vitals: BedsideVitals | null | undefined;
}

interface ScalarFieldSpec {
  key: keyof Pick<BedsideVitals, 'hr' | 'bp' | 'spo2' | 'etco2' | 'rr' | 'temp'>;
  label: string;
}

const SCALAR_FIELDS: readonly ScalarFieldSpec[] = [
  { key: 'hr', label: 'HR' },
  { key: 'bp', label: 'BP' },
  { key: 'spo2', label: 'SpO2' },
  { key: 'etco2', label: 'EtCO2' },
  { key: 'rr', label: 'RR' },
  { key: 'temp', label: 'T°' },
];

const flagLabels: ReadonlyMap<string, string> = new Map([
  ['high', 'Cao'], ['low', 'Thấp'], ['normal', 'Bình thường'],
]);

function isNeutralSourceFlag(rawFlag: string): boolean {
  const normalized = rawFlag.trim().toLowerCase();
  return normalized.length === 0 || normalized === 'normal' || normalized === 'bình thường';
}

export function BedsideVitalsBar({ vitals }: BedsideVitalsBarProps) {
  if (!vitals || !vitals.enabled) {
    return null;
  }

  const scalarEntries = SCALAR_FIELDS.flatMap((field) => {
    const raw = vitals[field.key];
    if (typeof raw !== 'string') {
      return [];
    }
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return [];
    }
    return [{ key: field.key, label: field.label, value: trimmed }];
  });

  const labs = (vitals.abgOrLabs ?? []).filter(({ label, value }) => label.trim() && value.trim());

  if (scalarEntries.length === 0 && labs.length === 0) {
    return null;
  }

  return (
    <section className="monitor-bar" aria-label="Dải sinh hiệu lâm sàng">
      {scalarEntries.length > 0 && (
        <dl className="vitals-row">
          {scalarEntries.map(({ key, label, value }) => (
            <div key={key} className="vital-chip" data-vital={key}>
              <dt className="vital-k">{label}</dt>
              <dd className="vital-v">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {labs.length > 0 && (
        <div className="monitor-labs">
          <span className="vital-k">Khí máu / Xét nghiệm</span>
          {labs.map((row, idx) => {
            const flag = row.flag.trim();
            const neutral = isNeutralSourceFlag(flag);
            return (
              <span
                key={`${row.label}-${idx}`}
                className="inline-flex flex-wrap items-baseline gap-1.5"
                {...(!neutral ? { 'data-abg-flag': flag } : {})}
              >
                <span className="font-mono tabular-nums" style={{ color: 'var(--text-primary)' }}>
                  {row.label}: {row.value}
                </span>
                {flag.length > 0 && (
                  <span
                    title={flag}
                    className="rounded px-1.5 py-0.5 text-[11px] font-medium"
                    style={
                      neutral
                        ? {
                            color: 'var(--text-muted)',
                            backgroundColor: 'var(--bg-page)',
                          }
                        : {
                            color: 'var(--warn)',
                            backgroundColor: 'var(--warn-soft)',
                          }
                    }
                  >
                    ({flagLabels.get(flag.toLowerCase()) ?? flag})
                  </span>
                )}
              </span>
            );
          })}
        </div>
      )}
    </section>
  );
}
