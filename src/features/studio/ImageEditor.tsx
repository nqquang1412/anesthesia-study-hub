import { invoke } from '@tauri-apps/api/core';
import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState, useLayoutEffect } from 'react';
import { ashApi, type FlashcardDeckRecord, type LibraryBook } from '../../lib/tauriApi';
import { getStoreGeneration, isStoreGenerationCurrent, runStoreWrite } from '../../lib/storeGeneration';
import { formatRestoreErrorVi } from '../../lib/restoreErrors';
import { useBusyAction } from '../../lib/useDelayedBusy';
import { useModal } from '../../lib/useModal';
import { buildPdfTileUrl } from '../../lib/protocol';
import './studio.css';
import './image.css';
import { useImageUrl } from './useImageUrl';
import { shouldIgnoreGlobalShortcut } from '../../lib/keyboard';
import { ImageEditorCanvas, type Preview, type Tool } from './ImageEditorCanvas';
import {
  begin, commit, full, recrop, sameRect, setCoordinate, step, type Geometry, type History, type Rect,
} from './imageGeometry';
import { Radio, RadioGroup } from '../../components/RadioGroup';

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

export function ImageCreator({ book, page, onSaved }: { book: LibraryBook; page: number; onSaved?: () => void }) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  return (
    <>
      <button
        type="button"
        className="ash-btn oc-create"
        data-variant="secondary"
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
            if (ok) onSaved?.();
          }}
        />
      )}
    </>
  );
}
export function ImageEditor(props: Props) {
  const { book, id, page } = props;
  const key = id ?? [book?.id, book?.fileSha256, page].join('/');
  return <EditorSession key={key} {...props} />;
}

function geometry(group: Group): Geometry {
  return {
    crop: group.source.crop,
    regions: group.questions.map(({ id, rect }) => ({ id, rect })),
    active: group.questions.length ? 0 : -1,
  };
}

function EditorSession({ book, id, page = 0, close }: Props) {
  const ref = useModal(true);
  const mountGen = useRef(getStoreGeneration()).current;
  const composing = useRef(false);
  const live = useRef(false);
  const [decks, setDecks] = useState<FlashcardDeckRecord[]>([]);
  const [initial, setInitial] = useState<Group>(() => ({
    group: crypto.randomUUID(), deck: null,
    source: { book: book?.id ?? '', page, fileSha: book?.fileSha256 ?? '', crop: full },
    questions: [], onlyTarget: false, expected: {},
  }));
  const [history, setHistory] = useState(() => begin(geometry(initial)));
  const [crop, setCrop] = useState<History<Rect> | undefined>(() => id ? undefined : begin(full));
  const [texts, setTexts] = useState<Record<string, Pick<Question, 'answer' | 'pearl'>>>({});
  const [deck, setDeck] = useState<string | null>(null);
  const [onlyTarget, setOnlyTarget] = useState(false);
  const [src, setSrc] = useState(() => (book ? buildPdfTileUrl(book.id, page, 1250) : ''));
  const url = useImageUrl(src);
  const [image, setImage] = useState<HTMLImageElement>();
  const ready = !!image;
  const [tool, setTool] = useState<Tool>(id ? 'select' : 'draw');
  const [scale, setScale] = useState(2000);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');
  const saveAction = useBusyAction({ resetImmediate: Boolean(error) });
  const busy = saveAction.pending;
  const [confirm, setConfirm] = useState<'save' | 'discard'>();
  const back = useRef<HTMLButtonElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  const questionId = useId();

  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  useLayoutEffect(() => {
    if (confirm) back.current?.focus();
    else if (asked.current) primary.current?.focus();
    asked.current = !!confirm;
  }, [confirm]);
  useEffect(() => {
    let current = true;
    void runStoreWrite(mountGen, () => ashApi.flashcardListDecks(), () => current)
      .then(res => {
        if (res.executed && current && isStoreGenerationCurrent(mountGen)) setDecks(res.value);
      })
      .catch(() => {
        if (current && isStoreGenerationCurrent(mountGen)) setError('Không đọc được danh sách bộ thẻ.');
      });
    if (id) void invoke<[Group, string]>('studio_edit_image', { id })
      .then(([group, img]) => {
        if (!current) return;
        if (!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(img) ||
            img.slice(img.indexOf(',') + 1).length % 4 || !group.questions.length) throw Error();
        setHistory(begin(geometry(group)));
        setTexts(Object.fromEntries(group.questions.map(({ id, answer, pearl }) => [id, { answer, pearl }])));
        setInitial(group);
        setOnlyTarget(group.onlyTarget);
        setDeck(group.deck);
        setSrc(img);
      }).catch(() => {
        if (current) setError('Không đọc được nhóm thẻ. Hãy đồng bộ hoặc khôi phục bản sao lưu.');
      });
    return () => { current = false; };
  }, [id]);

  const { active, regions } = history.current;
  const questions = regions.map(r => ({ ...r, ...texts[r.id] }));
  const q = questions[active];
  const rect = crop ? crop.current : q?.rect;
  const projected = crop && recrop(history.current, crop.current);
  const deleted = initial.questions.filter(old => !regions.some(r => r.id === old.id)).length;
  const missing = questions.filter(a => !a.answer.trim()).length;
  const canSave = ready && !!questions.length && !missing && !crop;
  const undo = crop ?? history;

  function change(next: Geometry) {
    const updated = commit(history, next);
    setHistory(updated);
    // Một vùng đã xóa vẫn cần lời giải đến khi rời khỏi lịch sử hoàn tác.
    const kept = new Set([...updated.past, next].flatMap(s => s.regions.map(r => r.id)));
    setTexts(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => kept.has(id))));
  }
  function add(rect: Rect) {
    if (regions.length >= 100) return;
    const id = crypto.randomUUID();
    setTexts(prev => ({ ...prev, [id]: { answer: '', pearl: null } }));
    change({ ...history.current, active: regions.length, regions: [...regions, { id, rect }] });
    setTool('select');
  }
  function select(index: number) {
    setHistory({ ...history, current: { ...history.current, active: index } });
    setTool('select');
    if (preview) setPreview('question');
  }
  function apply(index: number, next: Rect) {
    setTool('select');
    if (crop) {
      if (!sameRect(next, crop.current)) setCrop(commit(crop, next));
    } else if (index < 0) add(next);
    else if (sameRect(next, regions[index].rect)) select(index);
    else change({ ...history.current, active: index,
      regions: regions.map((r, i) => i === index ? { ...r, rect: next } : r) });
  }
  function travel(redo: boolean) {
    if (crop) setCrop(step(crop, redo));
    else setHistory(step(history, redo));
    setTool('select');
  }
  function cancel() {
    if (saveAction.isBusy()) return;
    if (confirm) setConfirm(undefined);
    else if (preview) setPreview(undefined);
    else if (history.past.length || crop?.past.length || scale !== 2000 ||
      deck !== initial.deck || onlyTarget !== initial.onlyTarget ||
      questions.some((a, i) => a.answer !== initial.questions[i]?.answer || a.pearl !== initial.questions[i]?.pearl))
      setConfirm('discard');
    else close(false);
  }
  async function save() {
    if (!canSave || !isStoreGenerationCurrent(mountGen)) return;
    await saveAction.run(async () => {
      setError('');
      const group = { ...initial, questions, deck, onlyTarget, confirmDelete: true,
        source: { ...initial.source, crop: history.current.crop } };
      try {
        const res = await runStoreWrite(
          mountGen,
          () => invoke('studio_save_image', { group, scale }),
          () => live.current,
        );
        if (!res.executed || !live.current || !isStoreGenerationCurrent(mountGen)) {
          return;
        }
        close(true);
      } catch (e) {
        saveAction.resetVisual();
        if (!live.current) return;
        if (!isStoreGenerationCurrent(mountGen)) {
          return;
        }
        setError(/stale|đã thay đổi/.test(String(e))
          ? 'Nguồn hoặc nhóm thẻ đã thay đổi. Hãy mở lại để kiểm tra trước khi lưu.'
          : /flashcard image exceeds maximum size/.test(String(e))
            ? 'Ảnh cắt vượt quá 5 MiB nên chưa lưu được. Các vùng đã vẽ vẫn còn. Hãy chọn Cắt lại, rồi thu nhỏ vùng cắt hoặc chọn độ phân giải 75%.'
            : formatRestoreErrorVi(e));
        setConfirm(undefined);
      }
    });
  }

  return (
    <dialog className="studio-dialog oc-editor overlay-fullscreen" aria-label="Chỉnh thẻ ảnh" ref={ref}
      data-blocking-progress={busy ? '' : undefined}
      onCompositionStart={() => { composing.current = true; }}
      onCompositionEnd={() => { composing.current = false; }}
      onKeyDown={e => {
        if (e.defaultPrevented) return;
        const ignore = shouldIgnoreGlobalShortcut(e.nativeEvent, e.target as Element, composing.current);
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          if (!ignore && !e.repeat) cancel();
        } else if (!ignore && !preview && !confirm && !e.altKey && (e.ctrlKey || e.metaKey)
          && ['z', 'y'].includes(e.key.toLowerCase())) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) travel(e.shiftKey || e.key.toLowerCase() === 'y');
        }
      }}
      onCancel={e => {
        e.preventDefault();
        if (!composing.current) cancel();
      }}>
      <div className="studio-pane">
        <header>
          <h2 className="num">{id ? 'Sửa nhóm thẻ ảnh' : 'Tạo thẻ ảnh'} · Trang {initial.source.page + 1}</h2>
          <button type="button" className="ash-btn" data-variant="ghost" disabled={busy} onClick={cancel}>Đóng</button>
        </header>
        {error && <p role="alert">{error}</p>}
        {confirm ? (
          <section>
            <p id={questionId} className="num">{confirm === 'discard' ? 'Bỏ các thay đổi chưa lưu?' : 'Lưu ' + questions.length + ' thẻ vào bộ đã chọn?'}</p>
            {confirm === 'save' && deleted > 0 && (
              <p role="alert" className="num">Bạn đã bỏ {deleted} vùng. Khi lưu, {deleted} thẻ liên kết sẽ bị xóa khỏi bộ và ngừng ôn.</p>
            )}
          </section>
        ) : !url ? (!error && <p role="status">Đang mở hình nguồn…</p>) : (
          <div className="oc-grid">
            <div className="oc-picture">
              {!preview && (
                <div className="oc-toolbar">
                  <RadioGroup className="ash-seg-group oc-tool-seg" aria-label="Công cụ ảnh">
                    {(['draw', 'select', 'pan'] as const).map((mode, i) => (
                      <Radio key={mode} className="ash-seg min-h-touch" checked={mode === tool}
                        disabled={!ready || (mode === 'draw' && !crop && regions.length >= 100)}
                        onClick={() => setTool(mode)}>{['Vẽ', 'Chọn', 'Di chuyển'][i]}</Radio>
                    ))}
                  </RadioGroup>
                  <div className="oc-toolbar-actions">
                    <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="sm" disabled={!undo.past.length}
                      onClick={() => travel(false)}>Hoàn tác</button>
                    <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="sm" disabled={!undo.future.length}
                      onClick={() => travel(true)}>Làm lại</button>
                    {!id && !crop && <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="sm"
                      onClick={() => { setCrop(begin(history.current.crop)); setTool('draw'); }}>Cắt lại</button>}
                    {!crop && q && <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="sm" onClick={() => {
                      change({ ...history.current, active: Math.min(active, regions.length - 2),
                        regions: regions.filter((_, i) => i !== active) });
                    }}>Xóa vùng</button>}
                  </div>
                </div>
              )}
              <p role="status" className="num">
                {preview ? 'Xem thử vùng ' + (active + 1) + (preview === 'question' ? ' · Mặt hỏi' : ' · Mặt sau')
                  : tool === 'draw' ? crop ? 'Kéo để cắt hình hoặc nhập tọa độ.' : 'Kéo để vẽ hoặc chọn Thêm vùng.'
                  : tool === 'select' ? 'Kéo vùng để di chuyển hoặc kéo góc để đổi kích thước.'
                  : 'Kéo để xem phần khác của hình đã phóng to.'}
              </p>
              <ImageEditorCanvas key={crop ? 'crop' : 'masks'} url={url} tool={tool}
                crop={crop || id ? full : history.current.crop} cropping={!!crop}
                rects={crop ? [crop.current] : regions.map(r => r.rect)} active={crop ? 0 : active}
                preview={preview} onlyTarget={onlyTarget} apply={apply}
                image={image} loaded={source => {
                  setImage(source);
                  if (!source) setError('Không mở được hình nguồn.');
                }} />
            </div>
            <div className="oc-prompt">
              {!crop && (
                <div className="studio-filters oc-regions">
                  <RadioGroup className="contents" aria-label="Chọn vùng che">
                    {regions.map((r, i) => (
                      <Radio className="ash-btn num" data-variant="secondary" key={r.id} checked={i === active}
                        onClick={() => select(i)}>Vùng {i + 1}</Radio>
                    ))}
                  </RadioGroup>
                  {!preview && <button type="button" className="ash-btn" data-variant="secondary" disabled={!ready || regions.length >= 100}
                    onClick={() => add({ x: .2, y: .2, w: .3, h: .1 })}>Thêm vùng</button>}
                </div>
              )}
              {!preview && rect && (
                <details className="oc-coords-disclosure" open={Boolean(crop)}>
                  <summary className="min-h-touch">
                    <span>Tọa độ chính xác (%)</span>
                    <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
                  </summary>
                  <Coordinates key={crop ? 'crop' : q.id} rect={rect}
                    apply={next => apply(active, next)} />
                </details>
              )}
              {crop ? (
                <>
                  <label>Độ phân giải
                    <select className="num" value={scale} onChange={e => setScale(+e.target.value)}>
                      {[750, 1000, 1500, 2000, 2500, 3000].map(n => (
                        <option key={n} value={n}>{n / 10}%</option>
                      ))}
                    </select>
                  </label>
                  {!projected && <p role="alert">Khung cắt phải chứa trọn các vùng đã vẽ.</p>}
                </>
              ) : (
                <>
                  {preview ? (
                    <>
                      {preview === 'question' ? (
                        <button type="button" className="ash-btn" data-variant="primary" onClick={() => setPreview('answer')}>Hiện đáp án</button>
                      ) : (
                        <>
                          <p className="oc-answer">{q.answer || 'Chưa nhập đáp án'}</p>
                          {q.pearl && <aside><strong>Mẹo lâm sàng</strong><p>{q.pearl}</p></aside>}
                        </>
                      )}
                      <button type="button" className="ash-btn" data-variant="secondary" onClick={() => setPreview(undefined)}>Tiếp tục sửa</button>
                    </>
                  ) : (
                    <>
                      {q && (
                        <>
                          <label className="num">Đáp án vùng {active + 1}
                            <textarea key={q.id} value={q.answer} onChange={e =>
                              setTexts({ ...texts, [q.id]: { answer: e.target.value, pearl: q.pearl } })} />
                          </label>
                          <label>Mẹo lâm sàng (Clinical Pearl, tùy chọn)
                            <textarea key={q.id} value={q.pearl ?? ''} onChange={e =>
                              setTexts({ ...texts, [q.id]: { answer: q.answer, pearl: e.target.value } })} />
                          </label>
                        </>
                      )}
                      <label>Bộ thẻ
                        <select value={deck ?? ''} onChange={e => setDeck(e.target.value || null)}>
                          <option value="">Mặc định</option>
                          {decks.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                        </select>
                      </label>
                      <label className="oc-target"><input type="checkbox" checked={onlyTarget}
                        onChange={e => setOnlyTarget(e.target.checked)} /> Chỉ che vùng đang hỏi</label>
                      <button type="button" className="ash-btn" data-variant="secondary" disabled={!ready || !q}
                        onClick={() => setPreview('question')}>Xem thử</button>
                    </>
                  )}
                  {(!q || !!missing) && <p role="status" className="num">{!q ? 'Thêm ít nhất một vùng để lưu thẻ.'
                    : 'Còn ' + missing + ' vùng chưa có đáp án.'}</p>}
                </>
              )}
            </div>
          </div>
        )}
        {confirm ? (
          // Khóa riêng: không có thì React dùng lại nút Lưu làm nút Quay lại, tiêu điểm không đổi nên không được đọc.
          <footer key="confirm">
            <button type="button" ref={back} aria-describedby={questionId} className="ash-btn" data-variant="secondary" disabled={busy} onClick={() => setConfirm(undefined)}>
              Quay lại
            </button>
            <button
              type="button"
              className="ash-btn"
              data-variant={confirm === 'discard' ? 'danger' : 'primary'}
              {...(confirm === 'save' ? saveAction.buttonProps() : { disabled: busy })}
              onClick={() => confirm === 'discard' ? close(false) : void save()}
            >
              {confirm === 'discard' ? 'Bỏ thay đổi' : busy ? 'Đang lưu…' : 'Xác nhận lưu'}
            </button>
          </footer>
        ) : url && (
          <footer>
            {crop ? (
              <button type="button" ref={primary} className="ash-btn" data-variant="primary" disabled={!ready || !projected} onClick={() => {
                if (!projected) return;
                change(projected);
                setCrop(undefined);
                setTool(regions.length ? 'select' : 'draw');
              }}>Dùng vùng cắt</button>
            ) : (
              <button type="button" ref={primary} className="ash-btn num" data-variant={preview === 'question' ? 'secondary' : 'primary'} disabled={!canSave}
                onClick={() => setConfirm('save')}>Lưu {questions.length} thẻ</button>
            )}
          </footer>
        )}
      </div>
    </dialog>
  );
}

function Coordinates({ rect, apply }: { rect: Rect; apply: (next: Rect) => void }) {
  const [draft, setDraft] = useState<{ key: keyof Rect; value: string }>();
  return (
    <div className="oc-coords" role="group" aria-label="Tọa độ theo phần trăm">
      {(['x', 'y', 'w', 'h'] as const).map((key, i) => (
        <label key={key}>{['Trái', 'Trên', 'Rộng', 'Cao'][i]} %
          <input className="num" name={key} type="number" min={i < 2 ? 0 : .1} max={i < 2 ? 99.9 : 100} step={.1}
            inputMode="decimal"
            value={draft?.key === key ? draft.value : Math.round(rect[key] * 1000) / 10}
            onChange={e => setDraft({ key, value: e.target.value })}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) e.currentTarget.blur();
            }}
            onBlur={e => {
              const value = e.target.valueAsNumber;
              if (draft?.key === key && Number.isFinite(value)) apply(setCoordinate(rect, key, value / 100));
              setDraft(undefined);
            }} />
        </label>
      ))}
    </div>
  );
}
