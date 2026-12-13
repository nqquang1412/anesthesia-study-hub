import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { ashApi, type FlashcardDeckRecord, type LibraryBook } from '../../lib/tauriApi';
import { buildPdfTileUrl } from '../../lib/protocol';
import './studio.css';
import './image.css';
import { useImageUrl } from './useImageUrl';
type Rect = { x: number; y: number; w: number; h: number };
type Question = { id: string; rect: Rect; answer: string; pearl: string | null };
type Group = {
  group: string;
  deck: string | null;
  source: { book: string; fileSha: string; page: number; crop: Rect };
  questions: Question[];
  onlyTarget: boolean;
  expected: Record<string, number>;
};
type Props = { id?: string; book?: LibraryBook; page?: number; close: (saved: boolean) => void };
const full = { x: 0, y: 0, w: 1, h: 1 };
const percent = (n: number) => n * 100 + '%';
const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));
export function ImageCreator({ book, page }: { book: LibraryBook; page: number }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <>
      <button
        className="secondary-btn oc-create"
        onClick={() => {
          setOpen(true);
          setSaved(false);
        }}
      >
        Tạo thẻ ảnh
      </button>
      {saved && <span role="status">Đã lưu thẻ ảnh</span>}
      {open && (
        <ImageEditor
          book={book}
          page={page}
          close={(ok) => {
            setOpen(false);
            setSaved(ok);
          }}
        />
      )}
    </>
  );
}
export function ImageEditor({ book, id, page = 0, close }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [decks, setDecks] = useState<FlashcardDeckRecord[]>([]);
  const [g, setGroup] = useState<Group>(() => ({
    group: crypto.randomUUID(),
    deck: null,
    source: { book: book?.id ?? '', page, fileSha: book?.fileSha256 ?? '', crop: full },
    questions: [],
    onlyTarget: false,
    expected: {},
  }));
  const [src, setSrc] = useState(() => (book ? buildPdfTileUrl(book.id, page, 1250) : ''));
  const url = useImageUrl(src);
  const [aspect, setAspect] = useState(0);
  const [history, setHistory] = useState<Group[]>([]);
  const [cropping, setCropping] = useState(!id);
  const [active, setActive] = useState(-1);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState(false);
  const [scale, setScale] = useState(2000);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<'save' | 'discard'>();
  const [drag, setDrag] = useState<Rect>();
  const start = useRef<{ x: number; y: number } | null>(null);
  const initial = useRef<string[]>([]);
  useEffect(() => {
    const el = ref.current!;
    if (!el.open) el.showModal();
    let live = true;
    void ashApi
      .flashcardListDecks()
      .then((rows) => {
        if (live) setDecks(rows);
      })
      .catch((e) => {
        if (live) setError(String(e));
      });
    if (id)
      void invoke<[Group, string]>('studio_edit_image', { id })
        .then(([group, img]) => {
          if (live) {
            setGroup(group);
            setSrc(img);
            setActive(0);
            initial.current = group.questions.map((q) => q.id);
          }
        })
        .catch(() => {
          if (live) setError('Không đọc được nhóm thẻ. Hãy đồng bộ hoặc khôi phục bản sao lưu.');
        });
    return () => {
      live = false;
      el.close();
    };
  }, [id]);
  const q = g.questions[active];
  const crop = cropping || id ? full : g.source.crop;
  const rect = cropping ? g.source.crop : q?.rect;
  function change(next: Group) {
    setHistory((old) => [...old.slice(-49), g]);
    setGroup(next);
  }
  function update(p: Partial<Question>) {
    change({ ...g, questions: g.questions.map((a, i) => (i === active ? { ...a, ...p } : a)) });
  }
  function add(r: Rect) {
    if (g.questions.length >= 100) return;
    setActive(g.questions.length);
    change({
      ...g,
      questions: [...g.questions, { rect: r, id: crypto.randomUUID(), answer: '', pearl: null }],
    });
  }
  function apply(r: Rect) {
    if (cropping) change({ ...g, source: { ...g.source, crop: r } });
    else update({ rect: r });
  }
  function pt(e: PointerEvent<HTMLDivElement>) {
    const b = e.currentTarget.getBoundingClientRect();
    return { x: clamp((e.clientX - b.left) / b.width), y: clamp((e.clientY - b.top) / b.height) };
  }
  function box(e: PointerEvent<HTMLDivElement>) {
    const a = start.current!,
      b = pt(e);
    return {
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.abs(a.x - b.x),
      h: Math.abs(a.y - b.y),
    };
  }
  function cancel() {
    if (busy) return;
    if (confirm) setConfirm(undefined);
    else if (preview) setPreview(false);
    else if (history.length) setConfirm('discard');
    else close(false);
  }
  async function save() {
    setBusy(true);
    setError('');
    try {
      await invoke('studio_save_image', { group: { ...g, confirmDelete: true }, scale });
      close(true);
    } catch (e) {
      setError(String(e) + ' Hãy thử giảm độ phân giải hoặc cắt lại.');
      setConfirm(undefined);
    } finally {
      setBusy(false);
    }
  }
  const deleted = initial.current.filter((k) => !g.questions.some((a) => k === a.id)).length;
  const regions = cropping ? [g.source.crop] : g.questions.map((a) => a.rect);
  return (
    <dialog
      className="studio-dialog oc-editor"
      aria-label="Chỉnh thẻ ảnh"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <div className="studio-pane">
        <header>
          <h2>
            {id ? 'Sửa nhóm thẻ ảnh' : 'Tạo thẻ ảnh'} · Trang {g.source.page + 1}
          </h2>
          <button className="ghost-btn" disabled={busy} onClick={cancel}>
            Đóng
          </button>
        </header>
        {error && <p role="alert">{error}</p>}
        {confirm ? (
          <section>
            <p>
              {confirm === 'discard'
                ? 'Bỏ các thay đổi chưa lưu?'
                : 'Lưu ' + g.questions.length + ' thẻ vào bộ đã chọn?'}
              {confirm === 'save' && deleted > 0 && ' Sẽ xóa ' + deleted + ' thẻ cùng vùng tương ứng.'}
            </p>
            <div className="studio-filters">
              <button className="secondary-btn" disabled={busy} onClick={() => setConfirm(undefined)}>
                Quay lại
              </button>
              <button
                className="primary-btn"
                disabled={busy}
                onClick={() => (confirm === 'discard' ? close(false) : void save())}
              >
                {confirm === 'discard' ? 'Bỏ thay đổi' : busy ? 'Đang lưu…' : 'Xác nhận lưu'}
              </button>
            </div>
          </section>
        ) : (
          <div className="oc-grid">
            <div className="oc-picture">
              <div className="studio-filters">
                <span>
                  {pan
                    ? 'Kéo để di chuyển'
                    : cropping
                      ? 'Kéo để cắt hình'
                      : preview
                        ? 'Xem thử vùng ' + (active + 1)
                        : 'Kéo để thêm vùng che'}
                </span>
                <button className="secondary-btn" aria-pressed={pan} onClick={() => setPan(!pan)}>
                  {pan ? 'Vẽ vùng' : 'Di chuyển'}
                </button>
                <button className="ghost-btn" disabled={zoom === 1} onClick={() => setZoom(zoom - 1)}>
                  −
                </button>
                {zoom * 100}%
                <button className="ghost-btn" disabled={zoom === 4} onClick={() => setZoom(zoom + 1)}>
                  +
                </button>
              </div>
              <div className="oc-scroll">
                {url && (
                  <div
                    className="oc-canvas"
                    style={{
                      width: percent(zoom),
                      aspectRatio: aspect ? (aspect * crop.w) / crop.h : undefined,
                      touchAction: preview || pan ? 'auto' : 'none',
                    }}
                    onPointerDown={(e) => {
                      if (pan || preview || !aspect || !e.isPrimary || e.button !== 0) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      start.current = pt(e);
                    }}
                    onPointerMove={(e) => {
                      if (start.current && e.isPrimary) setDrag(box(e));
                    }}
                    onPointerCancel={() => {
                      start.current = null;
                      setDrag(undefined);
                    }}
                    onPointerUp={(e) => {
                      if (!start.current || !e.isPrimary) return;
                      const r = box(e);
                      start.current = null;
                      setDrag(undefined);
                      if (r.w > 0.003 && r.h > 0.003) {
                        if (cropping) apply(r);
                        else add(r);
                      }
                    }}
                  >
                    <img
                      src={url}
                      alt="Hình nguồn đang chỉnh sửa"
                      draggable={false}
                      onLoad={(e) =>
                        setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)
                      }
                      onError={() => setError('Không mở được hình nguồn.')}
                      style={{
                        position: aspect ? 'absolute' : 'relative',
                        width: percent(1 / crop.w),
                        top: percent(-crop.y / crop.h),
                        left: percent(-crop.x / crop.w),
                      }}
                    />
                    {[...regions, ...(drag ? [drag] : [])].map((r, i) =>
                      preview && g.onlyTarget && i !== active ? null : (
                        <span
                          key={i}
                          className={cropping ? 'oc-crop' : 'oc-mask'}
                          data-active={i === active}
                          data-preview={preview}
                          style={{
                            left: percent(r.x),
                            top: percent(r.y),
                            width: percent(r.w),
                            height: percent(r.h),
                          }}
                        >
                          {!cropping && i + 1}
                        </span>
                      ),
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="oc-prompt">
              {!cropping && (
                <div className="studio-filters">
                  {g.questions.map((a, i) => (
                    <button
                      key={a.id}
                      className="secondary-btn"
                      aria-pressed={i === active}
                      onClick={() => setActive(i)}
                    >
                      Vùng {i + 1}
                    </button>
                  ))}
                </div>
              )}
              {!preview && (
                <>
                  {!cropping && (
                    <div className="studio-filters">
                      <button
                        className="secondary-btn"
                        disabled={g.questions.length >= 100}
                        onClick={() => add({ x: 0.2, y: 0.2, w: 0.3, h: 0.1 })}
                      >
                        Thêm vùng
                      </button>
                      {q && (
                        <button
                          className="ghost-btn"
                          onClick={() => {
                            change({ ...g, questions: g.questions.filter((_, i) => i !== active) });
                            setActive(Math.max(0, active - 1));
                          }}
                        >
                          Xóa vùng
                        </button>
                      )}
                    </div>
                  )}
                  {rect && (
                    <div className="oc-coords">
                      {(['x', 'y', 'w', 'h'] as const).map((k, i) => (
                        <label key={k}>
                          {['Trái', 'Trên', 'Rộng', 'Cao'][i]} %
                          <input
                            type="number"
                            min={i < 2 ? 0 : 0.1}
                            max={100}
                            step={0.1}
                            value={Number((rect[k] * 100).toFixed(2))}
                            onChange={(e) => {
                              const next = {
                                ...rect,
                                [k]: clamp(Number(e.target.value) / 100, i < 2 ? 0 : 0.001),
                              };
                              if (k === 'x' || k === 'y') {
                                next.x = Math.min(next.x, 1 - next.w);
                                next.y = Math.min(next.y, 1 - next.h);
                              } else {
                                next.w = Math.min(next.w, 1 - next.x);
                                next.h = Math.min(next.h, 1 - next.y);
                              }
                              apply(next);
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  )}
                  <div className="studio-filters">
                    <button
                      className="ghost-btn"
                      disabled={!history.length}
                      onClick={() => {
                        const prev = history[history.length - 1];
                        setGroup(prev);
                        setActive(Math.min(active, prev.questions.length - 1));
                        setHistory(history.slice(0, -1));
                      }}
                    >
                      Hoàn tác
                    </button>
                    {!id && !cropping && (
                      <button className="ghost-btn" onClick={() => setCropping(true)}>
                        Cắt lại
                      </button>
                    )}
                  </div>
                </>
              )}
              {cropping ? (
                <>
                  <label>
                    Độ phân giải{' '}
                    <select value={scale} onChange={(e) => setScale(+e.target.value)}>
                      {[750, 1000, 1500, 2000, 2500, 3000].map((n) => (
                        <option key={n} value={n}>
                          {n / 10}%
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="primary-btn"
                    disabled={!aspect}
                    onClick={() => {
                      setCropping(false);
                      setZoom(1);
                    }}
                  >
                    Dùng vùng cắt
                  </button>
                </>
              ) : (
                <>
                  {!preview && q && (
                    <>
                      <label>
                        Đáp án vùng {active + 1}
                        <textarea
                          key={q.id}
                          value={q.answer}
                          onChange={(e) => update({ answer: e.target.value })}
                        />
                      </label>
                      <label>
                        Clinical Pearl (tùy chọn)
                        <textarea
                          value={q.pearl ?? ''}
                          onChange={(e) => update({ pearl: e.target.value })}
                        />
                      </label>
                    </>
                  )}
                  {!preview && (
                    <>
                      <label>
                        Bộ thẻ
                        <select
                          value={g.deck ?? ''}
                          onChange={(e) => change({ ...g, deck: e.target.value || null })}
                        >
                          <option value="">Mặc định</option>
                          {decks.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <input
                          type="checkbox"
                          checked={g.onlyTarget}
                          onChange={(e) => change({ ...g, onlyTarget: e.target.checked })}
                        />{' '}
                        Chỉ che vùng đang hỏi
                      </label>
                    </>
                  )}
                  <button className="secondary-btn" disabled={!q} onClick={() => setPreview(!preview)}>
                    {preview ? 'Tiếp tục sửa' : 'Xem thử'}
                  </button>
                  <button
                    className="primary-btn"
                    disabled={
                      !aspect || !g.questions.length || g.questions.some((a) => !a.answer.trim())
                    }
                    onClick={() => setConfirm('save')}
                  >
                    Lưu {g.questions.length} thẻ
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
