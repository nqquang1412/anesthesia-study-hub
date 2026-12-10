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

  const labs = vitals.abgOrLabs ?? [];

  if (scalarEntries.length === 0 && labs.length === 0) {
    return null;
  }

  return (
    <section className="monitor-bar" aria-label="Dải sinh hiệu lâm sàng">
      <div className="monitor-top">
        <div className="vitals-row">
          {scalarEntries.map((entry) => (
            <span key={entry.key} className="vital-chip">
              <span className="vital-k">{entry.label}</span>
              <span className="vital-v">{entry.value}</span>
            </span>
          ))}
        </div>

        <svg width="96" height="24" viewBox="0 0 96 24" aria-hidden="true">
          <line
            x1="0"
            y1="20"
            x2="96"
            y2="20"
            stroke="var(--border)"
            strokeWidth="1"
            strokeDasharray="2 2"
          />
          <path
            d="M2 20 L10 20 C12 20 13 8 15 7 L29 4.5 C30 4.5 31 20 33 20 L42 20 C44 20 45 7 47 6 L61 3.5 C62 3.5 63 20 65 20 L74 20 C76 20 77 6 79 5 L94 2.5"
            fill="none"
            stroke="var(--accent)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>

      {labs.length > 0 && (
        <div
          className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5 border-t pt-2 text-xs"
          style={{ borderColor: 'var(--border)' }}
        >
          <span className="vital-k">Khí máu / Xét nghiệm</span>
          {labs.map((row, idx) => {
            const flag = row.flag.trim();
            const neutral = isNeutralSourceFlag(flag);
            return (
              <span
                key={`${row.label}-${idx}`}
                className="inline-flex items-baseline gap-1.5"
                {...(!neutral ? { 'data-abg-flag': flag } : {})}
              >
                <span className="font-mono tabular-nums" style={{ color: 'var(--text-primary)' }}>
                  {row.label}: {row.value}
                </span>
                {flag.length > 0 && (
                  <span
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
                    ({flag})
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
