import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { ChartNoAxesColumn, X } from 'lucide-react';
import { ashApi } from '../../lib/tauriApi';
import { ImageReview } from './ImageReview';
import './studio.css';
type Plan = { items: [string, number][]; session: string | null; removed: number; added: number };
type Card = {
  session: string;
  turn: number;
  total: number;
  skipped: number;
  id: string | null;
  version: number;
  front: string;
  back: string | null;
  occlusion: boolean;
};

type Row = {
  id: string;
  title: string;
  topic: string;
  lesson: string;
  reasons: string[];
  updated: boolean;
  evidence: string;
  revision: number;
};
type Page = {
  asOf: number;
  total: number;
  samples: number;
  underSampled: number;
  skipped: number;
  topics: Record<string, string>;
  lessons: Record<string, string>;
  rows: Row[];
};
const kinds = [
  ['weak', 'Chuyên đề yếu'],
  ['slow', 'Đúng nhưng chậm'],
  ['repeat', 'Hay sai'],
];
export function Studio({ resume }: { resume: (id: string) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="secondary-btn studio-trigger"
        onClick={() => {
          setOpen(true);
          ref.current?.showModal();
        }}
      >
        <ChartNoAxesColumn size={16} />
        Điểm yếu
      </button>
      <dialog ref={ref} className="studio-dialog" aria-label="Điểm yếu" onClose={() => setOpen(false)}>
        {open && <Report close={() => ref.current?.close()} resume={resume} />}
      </dialog>
    </>
  );
}
function Report({ close, resume }: { close: () => void; resume: (id: string) => void }) {
  const [page, setPage] = useState<Page>();
  const [module, setModule] = useState(''),
    [lesson, setLesson] = useState('');
  const [groups, setGroups] = useState<string[]>([]);
  const [offset, setOffset] = useState(0),
    [error, setError] = useState('');
  const [selected, setSelected] = useState<Map<string, Row>>(new Map());
  const anchor = useRef<number | null>(null);
  const [pending, setPending] = useState(true);
  const [cards, setCards] = useState(false);
  const [card, setCard] = useState<Card | null>(null);
  const [draft, setDraft] = useState('');
  const [plan, setPlan] = useState<Plan>();
  const planPane = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dialog = planPane.current?.closest('dialog');
    if (!plan || !dialog) return;
    const back = (e: Event) => {
      e.preventDefault();
      setPlan(undefined);
    };
    dialog.addEventListener('cancel', back);
    return () => dialog.removeEventListener('cancel', back);
  }, [plan]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void Promise.all([
      invoke<Card | null>('studio_card_action', { action: 'get', turn: 0 }),
      ashApi.practiceGetSession(),
    ])
      .then(([c, d]) => {
        if (live) {
          setCard(c);
          setDraft(d?.state.session.id ?? '');
        }
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    return () => {
      live = false;
    };
  }, []);
  async function act(action: string) {
    setBusy(true);
    setError('');
    try {
      setCard(
        await invoke<Card | null>('studio_card_action', {
          action,
          session: card?.session,
          turn: card ? card.turn + card.skipped : 0,
        }),
      );
    } catch (e) {
      setError(String(e));
      if (action === 'reveal' && card?.occlusion) throw e;
    } finally {
      setBusy(false);
    }
  }
  async function start(expected?: Plan) {
    setBusy(true);
    setError('');
    try {
      const result = await invoke<Plan>('studio_cram', {
        cards,
        ids: [...selected.keys()],
        expected,
        filter: { asOf: anchor.current, groups, module, lesson, cards },
      });
      if (!expected) setPlan(result);
      else if (cards) {
        setPlan(undefined);
        await act('get');
      } else if (result.session) {
        close();
        resume(result.session);
      }
    } catch (e) {
      setPlan(undefined);
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let stale = false;
    setPending(true);
    setError('');
    void invoke<Page>('studio_report', {
      filter: { asOf: anchor.current, module, lesson, offset, groups, cards },
    })
      .then((p) => {
        if (!stale) {
          anchor.current = p.asOf;
          // Báo cáo từ Rust đã lọc theo điều kiện ôn. Một ID chỉ xuất hiện một lần trên trang.
          const rows = new Map(p.rows.filter(row => row.id.trim()).map(row => [row.id, row]));
          setPage({ ...p, rows: [...rows.values()] });
        }
      })
      .catch((e) => {
        if (!stale) {
          setPage(undefined);
          setError(String(e));
        }
      })
      .finally(() => {
        if (!stale) setPending(false);
      });
    return () => {
      stale = true;
    };
  }, [module, lesson, offset, groups, cards]);
  const reset = () => {
    setOffset(0);
    setSelected(new Map());
  };
  const visibleRows = pending ? [] : page?.rows ?? [];
  const checkedPage = visibleRows.length > 0 && visibleRows.every(row => selected.has(row.id));
  function togglePage() {
    if (!visibleRows.length || busy) return;
    setSelected(previous => {
      const next = new Map(previous);
      for (const row of visibleRows) {
        if (checkedPage) next.delete(row.id);
        else next.set(row.id, row);
      }
      return next;
    });
  }

  if (card)
    return (
      <div className="studio-pane">
        <header>
          <h2>Ôn cấp tốc · Không cập nhật FSRS</h2>
          <button className="ghost-btn" onClick={close}>
            Thu lại
          </button>
        </header>
        <p>
          {card.total} mục · {card.turn} lượt đã ôn · {card.skipped} lượt bỏ qua
        </p>
        {error && <p role="alert">{error}</p>}
        {card.id ? (
          card.occlusion ? (
            <ImageReview
              key={card.session + ':' + card.turn + ':' + card.skipped}
              id={card.id}
              version={card.version}
              front={card.front}
              busy={busy}
              onFlip={() => act('reveal')}
              skip={() => void act('skip')}
              repeat={(again) => void act(again ? 'again' : 'known')}
            />
          ) : (
            <section className="studio-list">
              <h3>{card.front}</h3>
              {card.back !== null && <p>{card.back}</p>}
            </section>
          )
        ) : (
          <h3>Đã hoàn tất phiên ôn</h3>
        )}
        <footer>
          <button className="secondary-btn" disabled={busy} onClick={() => void act('close')}>
            {card.id ? 'Bỏ phiên' : 'Đóng kết quả'}
          </button>
          {card.id &&
            !card.occlusion &&
            (card.back === null ? (
              <button className="primary-btn" disabled={busy} onClick={() => void act('reveal')}>
                Hiện đáp án
              </button>
            ) : (
              <>
                <button className="secondary-btn" disabled={busy} onClick={() => void act('again')}>
                  Ôn lại
                </button>
                <button className="primary-btn" disabled={busy} onClick={() => void act('known')}>
                  Đã nhớ
                </button>
              </>
            ))}
        </footer>
      </div>
    );
  if (plan)
    return (
      <div className="studio-pane" ref={planPane}>
        <h2>Ôn cấp tốc · Không cập nhật FSRS</h2>
        <p>
          {plan.items.length} {cards ? 'thẻ' : 'câu'} · Đã loại {plan.removed} mục không còn hợp lệ
          {!cards && ' · Thêm ' + plan.added + ' bước để giữ đủ ca'}
        </p>
        <footer>
          <button className="secondary-btn" disabled={busy} onClick={() => setPlan(undefined)}>
            Quay lại
          </button>
          <button
            className="primary-btn"
            disabled={!plan.items.length || busy}
            onClick={() => void start(plan)}
          >
            Bắt đầu
          </button>
        </footer>
      </div>
    );
  return (
    <div className="studio-pane">
      <header>
        <h2>Điểm yếu</h2>
        <button className="ghost-btn" aria-label="Đóng phân tích" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <fieldset className="studio-filters" disabled={busy}>
        {[false, true].map((v) => (
          <button
            key={String(v)}
            className="secondary-btn"
            aria-pressed={cards === v}
            onClick={() => {
              reset();
              setGroups([]);
              setModule('');
              setLesson('');
              setCards(v);
            }}
          >
            {v ? 'Thẻ' : 'Câu hỏi'}
          </button>
        ))}
      </fieldset>
      <fieldset className="studio-filters" disabled={busy}>
        <select
          aria-label={cards ? 'Bộ thẻ' : 'Chuyên đề'}
          value={module}
          onChange={(e) => {
            reset();
            setLesson('');
            setModule(e.target.value);
          }}
        >
          <option value="">{cards ? 'Mọi bộ thẻ' : 'Mọi chuyên đề'}</option>
          {Object.entries(page?.topics ?? {}).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        {!cards && (
          <select
            aria-label="Bài"
            value={lesson}
            onChange={(e) => {
              reset();
              setLesson(e.target.value);
            }}
          >
            <option value="">Mọi bài</option>
            {Object.entries(page?.lessons ?? {}).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        )}
        {(cards
          ? [
              ['lapses', 'Khó nhớ'],
              ['recent', 'Thẻ mới 7 ngày'],
            ]
          : kinds
        ).map(([id, name]) => (
          <button
            className="secondary-btn"
            key={id}
            aria-pressed={groups.includes(id)}
            onClick={() => {
              reset();
              setGroups((old) => (old.includes(id) ? old.filter((g) => g !== id) : [...old, id]));
            }}
          >
            {name}
          </button>
        ))}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {page && !pending && (
        <p role="status">
          {page.total} mục ·{' '}
          {cards
            ? page.samples + ' thẻ đang hoạt động'
            : page.samples +
              ' câu có đáp án · ' +
              page.skipped +
              ' lượt bỏ trống trong 30 ngày đến ' +
              new Date(page.asOf).toLocaleDateString('vi-VN') +
              (page.underSampled ? ' · ' + page.underSampled + ' chuyên đề chưa đủ 5 câu' : '')}
        </p>
      )}
      <div className="studio-list" key={offset} aria-busy={pending}>
        {pending
          ? 'Đang tổng hợp…'
          : page &&
            (!page.total ? (
              <p>
                {!cards &&
                (page.samples < 5 || page.underSampled > 0) &&
                groups.every((g) => g === 'weak')
                  ? 'Chưa đủ dữ liệu. Mỗi chuyên đề cần ít nhất 5 câu đã trả lời.'
                  : 'Không có mục phù hợp. Thử bỏ bớt bộ lọc.'}
              </p>
            ) : (
              page.rows.map((r) => (
                <article key={r.id}>
                  <label>
                    <input
                      type="checkbox"
                      disabled={busy || !!draft}
                      checked={selected.has(r.id)}
                      onChange={() =>
                        setSelected((old) => {
                          const next = new Map(old);
                          if (next.has(r.id)) next.delete(r.id);
                          else next.set(r.id, r);
                          return next;
                        })
                      }
                    />
                    <span>
                      <small>
                        {r.topic}
                        {r.lesson && ' · ' + r.lesson}
                        {r.updated && ' · Câu đã cập nhật'}
                      </small>
                      <strong>{r.title}</strong>
                      {r.reasons.join(' · ')}
                    </span>
                  </label>
                  <details>
                    <summary>Xem lại</summary>
                    {r.evidence}
                  </details>
                </article>
              ))
            ))}
      </div>
      <footer>
        <span role="status" aria-atomic="true">Đã chọn {selected.size.toLocaleString('vi-VN')}</span>
        {!draft && (
          <button type="button" className="secondary-btn studio-select-page"
            disabled={busy || !visibleRows.length} onClick={togglePage}>
            {checkedPage ? 'Bỏ chọn trang' : 'Chọn cả trang'}
          </button>
        )}
        {draft ? (
          <button
            className="secondary-btn"
            onClick={() => {
              close();
              resume(draft);
            }}
          >
            Quay lại phiên tạm
          </button>
        ) : (
          <button
            className="primary-btn"
            disabled={pending || busy || !page || !selected.size}
            onClick={() => void start()}
          >
            Ôn cấp tốc
          </button>
        )}
        {!!page && page.total > 50 && (
          <>
            <button
              className="secondary-btn"
              disabled={!offset || pending || busy}
              onClick={() => setOffset(offset - 50)}
            >
              Trước
            </button>
            <span>
              {offset / 50 + 1}/{Math.ceil(page.total / 50)}
            </span>
            <button
              className="secondary-btn"
              disabled={offset + 50 >= page.total || pending || busy}
              onClick={() => setOffset(offset + 50)}
            >
              Sau
            </button>
          </>
        )}
      </footer>
    </div>
  );
}
