import { ChevronDown } from 'lucide-react';
import { useBackLayer } from '../../../lib/backStack';
import { useConfirm, requestLeave } from '../../../components/ConfirmDialog';
import { screenPause } from '../../../lib/screenPause';
import { isSingleKeyShortcut } from '../../../lib/keyboard';
import {
  getStoreGeneration,
  isStoreGenerationCurrent,
  runStoreWrite,
  subscribeStoreGeneration,
} from '../../../lib/storeGeneration';
import { busyButtonProps, useDelayedBusy } from '../../../lib/useDelayedBusy';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  InlineClozeDrawer,
  type InlineClozeSeed,
} from '../../flashcards/InlineClozeDrawer';
import {
  banner,
  conflictOf,
  date,
  keys,
  message,
  request,
  type Detail,
  type Mark,
  type RecordStep,
  type Run,
  type Source,
  type Step,
} from '../model';
import { Citation } from '../Citation';

const marks = { known: 'Nhớ đủ', again: 'Cần ôn', skip: 'Bỏ qua' };
const ratings = ['', 'Quên', 'Khó', 'Tốt', 'Dễ'];
const duration = (ms: number | null) =>
  ms == null
    ? 'Chưa ghi nhận'
    : ms < 1000
      ? 'Dưới 1 giây'
      : Math.round(ms / 1000).toLocaleString('vi-VN') + ' giây';
const progress = ({ step, stepTotal, stepTotalExact }: Run) =>
  stepTotal == null
    ? `Bước ${step.ordinal}`
    : stepTotalExact
      ? `Bước ${step.ordinal}/${stepTotal}`
      : `Bước ${step.ordinal} · tối đa ${stepTotal}`;

function buildOsceStepClozeSeed(
  s: RecordStep,
  stationTitle: string,
  node: Step,
  src?: Source,
  fallbackSourceLabel?: string,
): InlineClozeSeed {
  const promptLabel = s.choice ? `${node.prompt.trim()} (${s.choice})` : node.prompt.trim();
  const answerText = node.answer.trim();
  const citationSummary =
    [src?.title, src?.version, src?.edition, src?.location]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(' · ') || (fallbackSourceLabel ?? '').trim();
  const extraNote = [
    `OSCE · ${stationTitle} (Bước ${s.ordinal})`,
    citationSummary ? `Nguồn: ${citationSummary}` : '',
    banner,
  ]
    .filter(Boolean)
    .join(' — ');
  return {
    sourceKind: 'manual',
    allowBasicToggle: true,
    quotedText: `${promptLabel} — ${answerText}`,
    basicFrontDefault: `${stationTitle} · Bước ${s.ordinal}: ${promptLabel}`,
    basicBackDefault: answerText,
    extraNote,
  };
}
export function Practice({
  initial,
  close,
  onBack = close,
  open,
  onDataChanged,
}: {
  initial: Run;
  close: () => void;
  onBack?: () => void;
  open: (id: string) => void;
  onDataChanged?: () => void;
}) {
  const confirm = useConfirm();
  const [run, set] = useState(initial),
    [busyAction, setBusyAction] = useState<string | null>(null),
    [lastBusyAction, setLastBusyAction] = useState<string | null>(null),
    [choice, choose] = useState(''),
    [station, setStation] = useState<Detail>(),
    [stationError, setStationError] = useState<'gone' | 'failed' | null>(null),
    [reloading, setReloading] = useState(false),
    [enrolled, setEnrolled] = useState(false),
    [error, tell] = useState(''),
    [activeCloze, setActiveCloze] = useState<{ ordinal: number; seed: InlineClozeSeed } | null>(null),
    [clozeNotice, setClozeNotice] = useState<string | null>(null);
  const busy = busyAction !== null;
  // Khóa nút đang giữ tiêu điểm sẽ thả tiêu điểm về body trong lúc chờ và TalkBack đọc lại từ đầu trang.
  // Vì vậy nút vừa bấm không khóa; `pending` đã chặn bấm lặp.
  const locked = (actionKey: string) => busy && busyAction !== actionKey;
  const showBusy = useDelayedBusy(busy, { resetImmediate: Boolean(error) });
  const showReloading = useDelayedBusy(reloading);
  const displayBusyAction = showBusy ? (busyAction ?? lastBusyAction) : null;
  const pending = useRef(false),
    inflightRef = useRef<Promise<void> | null>(null),
    start = useRef<number | null>(null),
    latest = useRef(run),
    suspend = useRef(false),
    liveRef = useRef(true),
    mountGen = useRef(getStoreGeneration()).current;
  useEffect(() => {
    liveRef.current = true;
    const unsubscribe = subscribeStoreGeneration(() => {
      pending.current = false;
      inflightRef.current = null;
      suspend.current = false;
      if (liveRef.current) setBusyAction(null);
    });
    return () => {
      liveRef.current = false;
      suspend.current = false;
      unsubscribe();
    };
  }, []);
  const title = useRef<HTMLHeadingElement>(null);
  const answer = useRef<HTMLParagraphElement>(null);
  const recalling = useRef(false);
  const again = useRef<HTMLButtonElement>(null);
  const clozeTriggerRef = useRef<HTMLButtonElement | null>(null);
  const stationSeq = useRef(0);
  const handleCloseCloze = useCallback(() => {
    setActiveCloze(null);
    const trigger = clozeTriggerRef.current;
    if (trigger && trigger.isConnected && !trigger.disabled) {
      trigger.focus();
    } else {
      title.current?.focus();
    }
  }, []);
  const active = run.status === 'open' && !run.paused;
  useLayoutEffect(() => {
    latest.current = run;
    if (active && !run.step.revealed && !document.hidden) start.current = performance.now();
    if (active && document.hidden) pause();
  }, [run, active]);
  // Chỉ dời tiêu điểm khi màn thật sự đổi chỗ; dữ liệu mới của cùng một chỗ thì để yên.
  const place = [run.runId, run.status, run.step.ordinal, run.step.revealed, run.paused, run.log].join();
  useLayoutEffect(() => {
    // Vừa đối chiếu thì đọc tiếp từ đáp án, không quay lại câu dẫn.
    const compared = recalling.current && active && run.step.revealed;
    recalling.current = active && !run.step.revealed;
    (compared ? answer : title).current?.focus();
  }, [place]);
  function elapsed() {
    const before = start.current;
    start.current = null;
    return before == null ? undefined : Math.round(performance.now() - before);
  }
  async function act(action: string, data: object = {}, actionKey = action) {
    if (pending.current) return inflightRef.current ?? undefined;
    if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
    const pressedAt = performance.now();
    pending.current = true;
    setBusyAction(actionKey);
    setLastBusyAction(actionKey);
    tell('');
    const runPromise = (async () => {
      const r = latest.current;
      const op =
        action === 'restart'
          ? 'osce_start'
          : action === 'rate'
            ? 'osce_rate'
            : action === 'pause' || action === 'resume'
              ? 'osce_pause'
              : action === 'abandon'
                ? 'osce_finish'
                : 'osce_step';
      try {
        const res = await runStoreWrite(
          mountGen,
          () =>
            request<Run>(
              op,
              action === 'restart'
                ? data
                : {
                    runId: r.runId,
                    expectedSeq: r.seq,
                    action,
                    elapsed: elapsed(),
                    choice,
                    ...data,
                  },
            ),
          () => liveRef.current,
        );
        if (!res.executed || !liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
        const next = res.value;
        if (
          op === 'osce_rate' ||
          op === 'osce_start' ||
          next.status === 'done' ||
          next.status === 'abandoned'
        ) {
          onDataChanged?.();
        }
        await screenPause(pressedAt);
        if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
        if (next.status === 'abandoned') {
          close();
          return;
        }
        latest.current = next;
        set(next);
        if (action !== 'pause' && action !== 'resume') choose('');
      } catch (e) {
        if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
        tell(message(e));
        if (r.status === 'open' && !r.step.revealed && !r.paused) start.current = performance.now();
      } finally {
        pending.current = false;
        inflightRef.current = null;
        if (liveRef.current) setBusyAction(null);
        if (suspend.current) {
          suspend.current = false;
          if (liveRef.current && isStoreGenerationCurrent(mountGen)) pause();
        }
      }
    })();
    inflightRef.current = runPromise;
    return runPromise;
  }
  // Tổng kết cần biết trạm còn không, có lịch chưa và phiên bản nào là hiện hành.
  const done = run.status === 'done';
  const hasStationConflict = station != null && conflictOf(station) !== null;
  async function loadStation(): Promise<Detail | undefined> {
    const n = ++stationSeq.current;
    const fresh = () =>
      n === stationSeq.current && liveRef.current && isStoreGenerationCurrent(mountGen);
    try {
      const d = await request<Detail>('resource_get', { itemId: run.itemId });
      if (!fresh()) return;
      setStation(d);
      setStationError(null);
      return d;
    } catch (e) {
      if (!fresh()) return;
      setStation(undefined);
      setStationError(String(e).split(': ')[0] === 'missing_resource' ? 'gone' : 'failed');
    }
  }
  useEffect(() => {
    if (!done) return;
    void loadStation();
    return () => {
      stationSeq.current++;
      setStation(undefined);
      setStationError(null);
      setEnrolled(false);
      setActiveCloze(null);
      setClozeNotice(null);
    };
  }, [done, run.runId]);
  useEffect(() => {
    if (!done || stationError !== null || hasStationConflict) {
      setActiveCloze(null);
    }
  }, [done, run.runId, stationError, hasStationConflict]);
  // Đọc lại trạm ngay trước khi ghi để không gửi phiên bản cũ.
  async function withStation(actionKey: string, write: (d: Detail) => Promise<void>) {
    if (pending.current || !liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
    pending.current = true;
    setBusyAction(actionKey);
    setLastBusyAction(actionKey);
    tell('');
    const d = await loadStation();
    pending.current = false;
    if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
    if (d && !conflictOf(d)) await write(d);
    else setBusyAction(null);
  }
  const restart = () =>
    withStation('restart', async (d) =>
      act('restart', { itemId: d.itemId, revisionId: d.heads[0].revisionId, mode: 'free' }),
    );
  const enroll = () =>
    withStation('schedule', async (d) => {
      pending.current = true;
      try {
        if (d.due == null) {
          const res = await runStoreWrite(
            mountGen,
            () =>
              request('resource_schedule', {
                itemId: d.itemId,
                baseRevisionId: d.heads[0].revisionId,
                enabled: true,
              }),
            () => liveRef.current,
          );
          if (!res.executed || !liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
          onDataChanged?.();
        }
        setEnrolled(true);
      } catch (e) {
        if (liveRef.current && isStoreGenerationCurrent(mountGen)) tell(message(e));
      } finally {
        pending.current = false;
        if (liveRef.current) setBusyAction(null);
      }
    });
  async function retryStation() {
    if (reloading || pending.current) return;
    setReloading(true);
    await loadStation();
    if (liveRef.current) setReloading(false);
  }
  useEffect(() => {
    // Nút vừa bấm biến mất nên chuyển tiêu điểm sang chỗ còn dùng được.
    if (busy || reloading || document.activeElement !== document.body) return;
    if (done) (again.current?.disabled ? title : again).current?.focus();
  }, [enrolled, stationError, busy, reloading]);
  function pause() {
    if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
    const r = latest.current;
    if (r.status !== 'open' || r.paused) return;
    if (pending.current) {
      suspend.current = true;
      return;
    }
    void act('pause');
  }
  useEffect(() => {
    if (!active || run.step.revealed) return;
    const reveal = (e: KeyboardEvent) => {
      if (
        !isSingleKeyShortcut(e, ' ', document.activeElement, false) ||
        e.defaultPrevented ||
        e.repeat ||
        e.shiftKey ||
        document.hidden ||
        document.querySelector('dialog[open]') ||
        document.activeElement !== title.current ||
        (e.target instanceof Element &&
          e.target.closest('button, input, textarea, select, [contenteditable]'))
      )
        return;
      e.preventDefault();
      void act('reveal');
    };
    window.addEventListener('keydown', reveal);
    return () => window.removeEventListener('keydown', reveal);
  }, [active, run]);
  useEffect(() => {
    const visibility = () => {
      if (document.hidden) pause();
    };
    const overlay = new MutationObserver(() => {
      if (document.querySelector('dialog[open]:not(.ash-confirm)')) pause();
    });
    overlay.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
      childList: true,
    });
    const leave = (e: Event) => {
      if (latest.current.status !== 'open') return;
      e.preventDefault();
      const resume = (e as CustomEvent<() => void>).detail;
      void confirm({
        title: 'Tạm dừng và rời lượt luyện?',
        message: 'Bạn có thể tiếp tục từ bước hiện tại khi quay lại trạm.',
        accept: 'Tạm dừng và rời',
        cancel: 'Ở lại',
        variant: 'primary',
      }).then(async (ok) => {
        if (!ok) return;
        while (inflightRef.current) {
          await inflightRef.current;
        }
        if (latest.current.status !== 'open') return;
        if (!latest.current.paused) await act('pause');
        if (latest.current.paused) resume?.();
      });
    };
    window.addEventListener('resource-leave', leave);
    window.addEventListener('blur', pause);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      overlay.disconnect();
      window.removeEventListener('blur', pause);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('resource-leave', leave);
    };
  }, []);
  useBackLayer(true, () => {
    const source = document.querySelector<HTMLDetailsElement>('.rs-practice details[open]');
    if (source) {
      source.open = false;
      source.querySelector('summary')?.focus();
    } else if (latest.current.status === 'done') {
      if (!pending.current) onBack();
    } else requestLeave(onBack);
    return 'handled';
  });
  const steps = run.steps ?? [];
  const unrated = run.scheduled && !!run.intervals?.length;
  const stationNote =
    stationError === 'gone'
      ? 'Trạm này không còn trong kho.'
      : stationError
        ? 'Chưa đọc được trạm. Hãy thử lại để luyện tiếp hoặc xem lịch ôn.'
        : station && conflictOf(station)
          ? message('conflict')
          : null;
  // Lỗi đọc tạm thời không khóa: nút tự đọc lại trạm trước khi mở phiên mới.
  const blocked = stationNote !== null && stationError !== 'failed';
  const counts = (m: Mark) => steps.filter((s) => s.mark === m).length;
  const activeHead =
    !stationError && station && !hasStationConflict
      ? (station.heads.find((h) => !h.deleted && h.revisionId === run.revisionId) ??
          station.heads.find((h) => !h.deleted))
      : undefined;
  const stationTitle = run.title.trim() || activeHead?.payload.title.trim() || '';
  const resolveStepContext = (s: RecordStep): { node?: Step; source?: Source } => {
    if (!activeHead) return {};
    const matchedNode: Step | undefined = s.node
      ? activeHead.payload.nodes.find((n) => n.id === s.node)
      : (activeHead.payload.nodes.find((n) => n.prompt === s.prompt) ??
          (activeHead.payload.nodes.length === steps.length
            ? activeHead.payload.nodes[s.ordinal - 1]
            : undefined));
    const matchedSource = matchedNode
      ? activeHead.payload.sources.find((src) => src.sourceId === matchedNode.source)
      : undefined;
    return { node: matchedNode, source: matchedSource };
  };
  const stationUnavailable =
    stationError === 'gone' || stationError === 'failed' || hasStationConflict;
  const stationLoading = !station && !stationError;
  return (
    <section className="rs-panel rs-practice">
      <small>
        {run.scheduled ? 'Ôn theo lịch' : 'Luyện tự do'} · {run.sourceLabel}
      </small>
      <h2>{run.title}</h2>
      <p>{run.scope}</p>
      {error && <p role="alert">{error}</p>}
      {run.status === 'done' ? (
        <>
          <h3 ref={title} tabIndex={-1}>
            Nhớ đủ {counts('known')}/{steps.length} bước · Cần ôn {counts('again')} · Bỏ qua{' '}
            {counts('skip')}
          </h3>
          <ol>
            {steps.map((s) => {
              const isAgain = s.mark === 'again';
              const { node: matchedNode, source: matchedSource } = isAgain
                ? resolveStepContext(s)
                : {};
              const stepChanged =
                Boolean(station) &&
                !stationError &&
                !hasStationConflict &&
                (!matchedNode || !matchedNode.answer.trim());
              const canCreateCard =
                isAgain &&
                !stationUnavailable &&
                !stationLoading &&
                !stepChanged &&
                matchedNode != null;
              const createCardDescribedBy = stationUnavailable
                ? 'rs-station-note'
                : stepChanged
                  ? `rs-step-note-${s.ordinal}`
                  : undefined;
              return (
                <li key={s.ordinal}>
                  <strong>
                    {s.ordinal}. {s.prompt}
                  </strong>{' '}
                  {s.choice && ' → ' + s.choice}
                  <div className="rs-practice-step-meta">
                    <p>
                      {marks[s.mark]} · {duration(s.elapsed)}
                    </p>
                    {isAgain && (
                      <button
                        type="button"
                        className="ash-btn min-h-touch"
                        data-variant="secondary"
                        data-testid={`osce-step-create-card-${s.ordinal}`}
                        aria-label={`Tạo thẻ cho bước ${s.ordinal}`}
                        aria-expanded={activeCloze?.ordinal === s.ordinal}
                        aria-describedby={createCardDescribedBy}
                        disabled={!canCreateCard}
                        onClick={(event) => {
                          if (!matchedNode || !canCreateCard) return;
                          const trigger = event.currentTarget;
                          if (activeCloze?.ordinal === s.ordinal) {
                            requestLeave(handleCloseCloze);
                            return;
                          }
                          const seed = buildOsceStepClozeSeed(
                            s,
                            stationTitle,
                            matchedNode,
                            matchedSource,
                            run.sourceLabel,
                          );
                          requestLeave(() => {
                            clozeTriggerRef.current = trigger;
                            setClozeNotice(null);
                            setActiveCloze({ ordinal: s.ordinal, seed });
                            if (trigger.isConnected && !trigger.disabled) trigger.focus();
                          });
                        }}
                      >
                        Tạo thẻ
                      </button>
                    )}
                  </div>
                  {isAgain && stepChanged && (
                    <small id={`rs-step-note-${s.ordinal}`} className="rs-practice-step-note">
                      Bước này đã thay đổi trong phiên bản trạm hiện tại nên chưa thể điền sẵn thẻ.
                    </small>
                  )}
                </li>
              );
            })}
          </ol>
          {clozeNotice && <p role="status">{clozeNotice}</p>}
          {activeCloze && !stationError && !hasStationConflict && (
            <div className="rs-practice-cloze">
              <InlineClozeDrawer
                seed={activeCloze.seed}
                compact={true}
                onClose={handleCloseCloze}
                onSaved={() => {
                  setClozeNotice(`Đã lưu thẻ cho bước ${activeCloze.ordinal} vào FSRS.`);
                  onDataChanged?.();
                }}
              />
            </div>
          )}
          {unrated && (
            <>
              <h3>Tự chấm toàn trạm</h3>
              <p id="rs-rate-first">Chấm xong mới luyện lại được.</p>
              <div className="rs-row">
                {run.intervals!.map((v) => (
                  <button
                    type="button"
                    className="ash-btn"
                    data-variant="secondary"
                    disabled={locked(`rate:${v.rating}`)}
                    {...busyButtonProps(displayBusyAction === `rate:${v.rating}`)}
                    key={v.rating}
                    onClick={() => void act('rate', { rating: v.rating }, `rate:${v.rating}`)}
                  >
                    {ratings[v.rating]} · {v.labelVi}
                  </button>
                ))}
              </div>
            </>
          )}
          {run.log ? (
            <p>Đã ghi lượt ôn · Hạn mới {date(run.due!)}</p>
          ) : (
            run.scheduled &&
            !run.intervals && (
              <p>Lịch hoặc phiên bản đã thay đổi. Kiểm tra lại trạm trước khi ôn.</p>
            )
          )}
          {enrolled && <p role="status">Đã đưa vào lịch ôn.</p>}
          {stationNote && (
            <div className="rs-row">
              <span id="rs-station-note" role="status">
                {stationNote}
              </span>
              {stationError === 'failed' && (
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="secondary"
                  {...busyButtonProps(showReloading)}
                  onClick={() => void retryStation()}
                >
                  Thử lại
                </button>
              )}
            </div>
          )}
          <div className="rs-row">
            <button
              ref={again}
              type="button"
              className="ash-btn"
              data-variant={unrated || blocked ? 'secondary' : 'primary'}
              disabled={locked('restart') || unrated || blocked}
              aria-describedby={
                blocked ? 'rs-station-note' : unrated ? 'rs-rate-first' : undefined
              }
              {...busyButtonProps(displayBusyAction === 'restart')}
              onClick={() => {
                if (activeCloze !== null) requestLeave(() => void restart());
                else void restart();
              }}
            >
              Luyện lại
            </button>
            {station && !blocked && station.due == null && !enrolled && (
              <button
                type="button"
                className="ash-btn"
                data-variant="secondary"
                disabled={locked('schedule')}
                {...busyButtonProps(displayBusyAction === 'schedule')}
                onClick={() => void enroll()}
              >
                Đưa vào lịch ôn
              </button>
            )}
            <button
              type="button"
              className="ash-btn"
              data-variant="secondary"
              disabled={stationError === 'gone'}
              onClick={() => {
                if (activeCloze !== null) requestLeave(() => open(run.itemId));
                else open(run.itemId);
              }}
            >
              Xem trạm và nguồn
            </button>
            <button
              type="button"
              className="ash-btn"
              data-variant="ghost"
              onClick={() => {
                if (activeCloze !== null) requestLeave(close);
                else close();
              }}
            >
              {unrated ? 'Kết thúc không chấm' : 'Về danh mục'}
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="rs-row rs-progress">
            <span id="rs-progress">
              <strong>{progress(run)}</strong>
            </span>
            {!run.paused && (
              <button
                type="button"
                className="ash-btn"
                data-variant="secondary"
                data-size="sm"
                disabled={locked('pause')}
                {...busyButtonProps(displayBusyAction === 'pause')}
                onClick={pause}
              >
                Tạm dừng
              </button>
            )}
          </div>
          {run.paused ? (
            <div className="rs-paused ash-paper-surface">
              <h3 ref={title} tabIndex={-1} aria-describedby="rs-progress">
                Đã tạm dừng
              </h3>
              <p>Thời gian nhớ lại ở bước này · {duration(run.step.elapsed)}</p>
              <div className="rs-row">
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="primary"
                  disabled={locked('resume')}
                  {...busyButtonProps(displayBusyAction === 'resume')}
                  onClick={() => void act('resume')}
                >
                  Tiếp tục
                </button>
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="secondary"
                  disabled={busy}
                  onClick={() => open(run.itemId)}
                >
                  Xem toàn bộ trạm
                </button>
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="ghost"
                  disabled={busy}
                  onClick={close}
                >
                  Về danh mục
                </button>
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="ghost"
                  disabled={locked('abandon')}
                  onClick={async () => {
                    if (pending.current) return;
                    if (
                      (await confirm({
                        title: 'Bỏ lượt đang luyện?',
                        message: 'Không thể tiếp tục lượt này. Lịch ôn sẽ giữ nguyên.',
                        accept: 'Bỏ lượt',
                        cancel: 'Giữ lượt',
                      })) &&
                      latest.current.seq === run.seq
                    )
                      void act('abandon', { confirmed: true });
                  }}
                >
                  Bỏ lượt
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="rs-recall ash-paper-surface reading-copy">
                <h3 ref={title} tabIndex={-1} aria-describedby="rs-progress">
                  {run.prompt}
                </h3>
                {!run.step.revealed ? (
                  <>
                    <p>Tự kể lại bước này trước khi xem đáp án.</p>
                    <div className="rs-row">
                      <button
                        type="button"
                        className="ash-btn"
                        data-variant="primary"
                        aria-keyshortcuts="Space"
                        disabled={locked('reveal')}
                        {...busyButtonProps(displayBusyAction === 'reveal')}
                        onClick={() => void act('reveal')}
                      >
                        Đối chiếu
                      </button>
                      {run.canSkip && (
                        <button
                          type="button"
                          className="ash-btn"
                          data-variant="ghost"
                          disabled={locked('advance:skip')}
                          {...busyButtonProps(displayBusyAction === 'advance:skip')}
                          onClick={() => void act('advance', { mark: 'skip' }, 'advance:skip')}
                        >
                          Bỏ qua
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <p ref={answer} tabIndex={-1}>{run.answer}</p>
                    {run.source && (
                      <details>
                        <summary>
                          <span>Xem nguồn</span>
                          <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
                        </summary>
                        <Citation s={run.source} />
                      </details>
                    )}
                    {(run.edges?.length ?? 0) > 1 && (
                      <fieldset>
                        <legend>Chọn tình tiết</legend>
                        {run.edges!.map((e) => (
                          <label className="rs-check" key={e.label}>
                            <input
                              type="radio"
                              name="branch"
                              checked={choice === e.label}
                              onChange={() => choose(e.label)}
                            />
                            {e.label}
                          </label>
                        ))}
                        <p role="status">{run.edges!.find((e) => e.label === choice)?.reason}</p>
                      </fieldset>
                    )}
                    <div className="rs-row">
                      {keys(marks).map((mark) => (
                        <button
                          type="button"
                          className="ash-btn"
                          data-variant="secondary"
                          key={mark}
                          disabled={locked(`advance:${mark}`) || ((run.edges?.length ?? 0) > 1 && !choice)}
                          {...busyButtonProps(displayBusyAction === `advance:${mark}`)}
                          onClick={() => void act('advance', { mark }, `advance:${mark}`)}
                        >
                          {marks[mark]}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              {!run.scheduled && run.step.ordinal > 1 && (
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="ghost"
                  data-size="sm"
                  disabled={locked('back')}
                  onClick={async () => {
                    if (pending.current) return;
                    if (
                      (await confirm({
                        title: 'Chọn lại nhánh?',
                        message: 'Kết quả từ bước trước sẽ bị xóa khi bạn quay lại.',
                        accept: 'Bỏ kết quả và quay lại',
                        cancel: 'Giữ kết quả',
                      })) &&
                      latest.current.seq === run.seq
                    )
                      void act('back', { confirmed: true });
                  }}
                >
                  Quay lại bước trước
                </button>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
