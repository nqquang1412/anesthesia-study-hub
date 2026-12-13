import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import './studio.css';
const labels: Record<string, string> = {
  knowledge: 'Hổng kiến thức',
  reading: 'Đọc sót dữ kiện',
  dose: 'Nhầm liều/phác đồ',
  changed: 'Đổi đúng thành sai',
  other: 'Khác',
};
type Report = {
  tracked: number;
  changed: number;
  blank: number;
  untagged: number;
  tags: Record<string, number>;
  transitions: number[];
  times: Record<string, [number, number]>;
  items: Record<
    number,
    { wrong: boolean; first: number | null; changes: number | null; tag: string | null }
  >;
};
export function ExamInsights({ session, item }: { session: string; item: number }) {
  const [data, setData] = useState<Report>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void invoke<Report>('studio_exam', { session })
      .then((r) => {
        if (live) setData(r);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, [session]);
  const current = data?.items[item];
  async function save(tag: string) {
    setPending(true);
    setError('');
    try {
      setData(await invoke<Report>('studio_exam', { session, item, tag: tag || null }));
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <details className="exam-insights">
      <summary>Phân tích bài thi · Chỉ trên thiết bị này</summary>
      {error && <p role="alert">{error}</p>}
      {current && (
        <div className="studio-filters">
          {current.wrong && (
            <label>
              Nguyên nhân sai{' '}
              <select
                disabled={pending}
                value={current.tag ?? ''}
                onChange={(e) => void save(e.target.value)}
              >
                <option value="">Chưa phân loại</option>
                {Object.entries(labels).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span>
            {current.first
              ? 'Chọn đầu tiên ' +
                String.fromCharCode(current.first + 64) +
                ' · Đổi ' +
                current.changes +
                ' lần'
              : 'Không có dữ liệu đổi đáp án'}
          </span>
        </div>
      )}
      {data && (
        <>
          <p>
            {data.tracked
              ? 'Đã đổi ' +
                data.changed +
                '/' +
                data.tracked +
                ' câu (' +
                Math.round((100 * data.changed) / data.tracked) +
                '%)'
              : 'Không có dữ liệu đổi đáp án'}{' '}
            · Chưa phân loại {data.untagged} · Bỏ trống {data.blank}
          </p>
          <p>
            {Object.entries(data.tags)
              .map(([k, v]) => labels[k] + ' ' + v)
              .join(' · ')}
          </p>
          {!!data.changed && (
            <p>
              {['Đúng → sai', 'Sai → đúng', 'Sai → sai', 'Đúng → đúng']
                .map((s, i) => s + ' ' + data.transitions[i])
                .join(' · ')}
            </p>
          )}
          {Object.entries(data.times).map(([name, [ms, n]]) => (
            <p key={name}>
              {name} · {Math.round(ms / 1000)} giây trên {n} câu có thời gian
            </p>
          ))}
        </>
      )}
    </details>
  );
}
