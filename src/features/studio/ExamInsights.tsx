import { useModal } from '../../app/useModal';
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
  const [open, setOpen] = useState(false);
  const ref = useModal(open);
  const [data, setData] = useState<Report>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open || data) return;
    let live = true;
    setError('');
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
  }, [open, session, data]);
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
    <>
      <button type="button" className="ash-btn min-h-touch" data-variant="secondary" data-size="sm" aria-haspopup="dialog"
        onClick={() => setOpen(true)}>Phân tích bài thi</button>
      <dialog ref={ref} className="exam-insights insight-sheet" aria-label="Phân tích bài thi"
        onCancel={e => { e.preventDefault(); setOpen(false); }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>Phân tích bài thi · Chỉ trên thiết bị này</h2>
          <button type="button" data-initial-focus className="ash-btn min-h-touch shrink-0" data-variant="ghost" onClick={() => setOpen(false)}>Đóng</button>
        </div>
        {!data && !error && <p role="status">Đang tải phân tích…</p>}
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
      </dialog>
    </>
  );
}
