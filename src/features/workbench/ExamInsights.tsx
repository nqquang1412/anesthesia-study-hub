import './workbenchControls.css';
import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useModal } from '../../app/useModal';
import { InlineStatus } from '../../components/InlineStatus';
import { formatRestoreErrorVi } from '../../lib/restoreErrors';
import { createStoreWriter } from '../../lib/storeGeneration';
import { useBusyAction, type BusyActionState } from '../../lib/useDelayedBusy';
import type { StudySessionStateDto } from '../../lib/tauriApi';
import { seconds } from './examStatistics';

const labels: Record<string, string> = {
  knowledge: 'Hổng kiến thức',
  reading: 'Đọc sót dữ kiện',
  dose: 'Nhầm liều/phác đồ',
  changed: 'Đổi đúng thành sai',
  other: 'Khác',
};

interface Report {
  tracked: number;
  changed: number;
  blank: number;
  untagged: number;
  tags: Record<string, number>;
  transitions: number[];
  times: Record<string, [number, number]>;
  items: Record<number, {
    wrong: boolean;
    first: number | null;
    changes: number | null;
    tag: string | null;
  }>;
}

interface InsightsProps {
  state: StudySessionStateDto;
  overview?: boolean;
}

export function ExamInsights({ state, overview }: InsightsProps) {
  const [open, setOpen] = useState(false);
  const saveAction = useBusyAction();
  const tryClose = useCallback(() => {
    if (!saveAction.isBusy()) setOpen(false);
  }, [saveAction.isBusy]);
  const ref = useModal(open, tryClose);
  const { session, activeItem } = state;
  if (session.mode !== 'exam' || session.status !== 'submitted' ||
      session.id.startsWith('practice:') || (!overview && activeItem.isLocked)) return null;
  return (
    <>
      <button type="button" aria-haspopup="dialog" className="ash-btn min-h-touch" data-variant="ghost"
        data-size={overview ? undefined : 'sm'}
        onClick={() => setOpen(true)}>Phân tích bài thi</button>
      <dialog ref={ref} className="exam-insights insight-sheet exam-report" aria-label="Phân tích bài thi"
        data-blocking-progress={saveAction.pending ? '' : undefined}
        onCancel={event => { event.preventDefault(); tryClose(); }}>
        <header className="flex items-center justify-between gap-2">
          <h2>Phân tích bài thi</h2>
          <button type="button" className="ash-btn min-h-touch shrink-0" data-variant="ghost" data-initial-focus
            disabled={saveAction.pending}
            onClick={tryClose}>Đóng</button>
        </header>
        {open && <ReportBody key={session.id} state={state} overview={overview} saveAction={saveAction} />}
      </dialog>
    </>
  );
}

function ReportBody({
  state: { session, activeItem },
  overview,
  saveAction,
}: InsightsProps & { saveAction: BusyActionState }) {
  const [report, setReport] = useState<Report>();
  const [writeStore] = useState(createStoreWriter);
  const [error, setError] = useState('');
  const liveRef = useRef(true);
  useEffect(() => {
    liveRef.current = true;
    void invoke<Report>('studio_exam', { session: session.id })
      .then(data => { if (liveRef.current) setReport(data); })
      .catch(reason => { if (liveRef.current) setError(formatRestoreErrorVi(reason)); });
    return () => { liveRef.current = false; };
  }, [session.id]);

  async function save(tag: string) {
    await saveAction.run(async () => {
      setError('');
      try {
        const next = await writeStore(() => invoke<Report>('studio_exam', {
          session: session.id, item: activeItem.sessionItemId, tag: tag || null,
        }));
        if (liveRef.current) setReport(next);
      } catch (reason) {
        saveAction.resetVisual();
        if (liveRef.current) setError(formatRestoreErrorVi(reason));
      }
    });
  }

  if (!report) {
    return (
      <InlineStatus
        busy={!error}
        busyLabel="Đang tải phân tích…"
        error={error || null}
        errorFormatted
      />
    );
  }
  const { items, tracked, changed, times } = report;
  const current = items[activeItem.sessionItemId];
  const timed = Object.entries(times).filter(([, [ms, n]]) => ms > 0 && n > 0);
  return (
    <>
      <p>Chỉ tính lượt thi này trên thiết bị này.</p>
      {error && <p role="alert">{error}</p>}
      {!overview && (
        <section aria-label={`Câu ${activeItem.itemOrdinal}`}>
          <h3>Câu {activeItem.itemOrdinal}</h3>
          <p>{activeItem.isUnanswered ? 'Bỏ trống.' :
            current?.first != null && current.changes != null
              ? `Lựa chọn đầu tiên: ${String.fromCharCode(64 + current.first)} · Tổng số lần đổi đáp án: ${current.changes}.`
              : 'Chưa ghi nhận lịch sử chọn đáp án của câu này.'}</p>
          {activeItem.activeFocusMs != null && activeItem.activeFocusMs > 0 && (
            <p>Tổng thời gian tập trung: {seconds(activeItem.activeFocusMs)}.</p>
          )}
          {current?.wrong && (
            <label>Nguyên nhân sai{' '}
              <select className="min-h-touch" disabled={saveAction.pending} value={current.tag ?? ''} onChange={e => void save(e.target.value)}>
                <option value="">Chưa phân loại</option>
                {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
          )}
        </section>
      )}
      <section aria-label="Cả bài">
        <h3>Cả bài · {session.totalItems} câu</h3>
        {Object.keys(items).length === 0 ? <p>Chưa có dữ liệu phân tích cho lượt thi này.</p> : (
          <>
            {tracked > 0 ? (
              <>
                <p>Đã đổi đáp án ở {changed}/{tracked} câu có lịch sử lựa chọn ({Math.round(100 * changed / tracked)}%).</p>
                <div className="exam-scale" aria-hidden="true">
                  <span>0%</span><meter min={0} max={tracked} value={changed} /><span>100%</span>
                </div>
              </>
            ) : <p>Chưa ghi nhận lịch sử lựa chọn để tính tỷ lệ đổi đáp án.</p>}
            {changed > 0 && (
              <p>Từ lựa chọn đầu đến cuối: {['Đúng → sai', 'Sai → đúng', 'Sai → sai', 'Đúng → đúng']
                .map((label, i) => `${label} ${report.transitions[i]} câu`).join(' · ')}</p>
            )}
            <p>Bỏ trống {report.blank} câu · Chưa phân loại {report.untagged} câu sai.</p>
            {Object.entries(report.tags).map(([key, n]) => <p key={key}>{labels[key]}: {n} câu sai</p>)}
            <h4>Thời gian tập trung theo chuyên đề</h4>
            {timed.length === 0 && <p>Chưa ghi nhận thời gian từng câu.</p>}
            {timed.map(([name, [ms, n]]) => (
              <p key={name}><strong>{name}</strong> · Tổng {seconds(ms)} · Trung bình {seconds(ms / n)}/câu
                {' '}({n} câu có ghi nhận thời gian)</p>
            ))}
          </>
        )}
      </section>
    </>
  );
}
