import { invoke } from '@tauri-apps/api/core';
import { ArrowLeft, BookOpen, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LibraryBook, NormalizedRect } from '../lib/tauriApi';
import { bookEditions } from '../lib/bookEditions';
import { busyButtonProps, useDelayedBusy } from '../lib/useDelayedBusy';
import { InlineStatus } from '../components/InlineStatus';
import { requestLeave } from '../components/ConfirmDialog';
import { viewportWidth } from '../lib/layout';
import { InlineClozeDrawer, type InlineClozeSeed } from '../features/flashcards/InlineClozeDrawer';
import { clipParts } from './excerpt';
import { Radio, RadioGroup } from '../components/RadioGroup';
import './crossBook.css';

type Hit = {
  bookId: string;
  version: string;
  pageIndex: number;
  pageLabel: string | null;
  parts: { text: string; matched: boolean }[];
};
type Progress = { bookId: string; pageCount: number; indexedPageCount: number; errors: number; empty: number };
type Status = { generation: string; books: Progress[]; missing: string[]; blocked: string[] };
type Results = {
  requestId: number; generation: string; hits: Hit[]; partial: boolean;
  replace: boolean; nextCursor: object | null;
};
type Location = { requestId: number; bookId: string; pageIndex: number; rects: NormalizedRect[] };
export type OpenPage = (bookId: string, page: number, highlight: null, rects: NormalizedRect[]) => void;
const key = (h: Hit) => h.bookId + '/' + h.pageIndex;

export function pageTitle(hit: Hit, book?: LibraryBook) {
  const n = hit.pageIndex + 1;
  const printed = n - (book?.pageLabelOffset ?? 0);
  const label = hit.pageLabel?.trim() || (printed > 0 ? String(printed) : '');
  if (!label) return 'PDF trang ' + n;
  return 'Trang ' + label + (String(n) === label ? '' : ' · PDF ' + n);
}
export function buildCrossBookClozeSeed(hit: Hit, book?: LibraryBook): InlineClozeSeed | null {
  const quotedText = hit.parts.map((p) => p.text).join('').trim();
  if (!quotedText) return null;
  const bookLabel = book?.title?.trim() || 'Giáo trình';
  const loc = pageTitle(hit, book);
  return {
    sourceKind: 'manual',
    allowBasicToggle: true,
    quotedText,
    bookId: hit.bookId,
    bookTitle: book?.title ?? null,
    pageIndex: hit.pageIndex,
    basicFrontDefault: `${bookLabel} — ${loc}`,
    basicBackDefault: quotedText,
    extraNote: `Nguồn trích dẫn: ${bookLabel} · ${loc} · Học liệu tham khảo, không thay thế phán đoán lâm sàng (non-CDS).`,
  };
}
function message(e: unknown) {
  switch (String(e)) {
    case 'exam_active': return 'Tìm trong giáo trình tạm khóa khi đang thi.';
    case 'preparing': return 'Đang kiểm tra giáo trình…';
    case 'query_limit': return 'Hãy nhập tối đa 24 từ và 256 ký tự.';
    case 'stale': return 'Thư viện vừa thay đổi. Hãy tìm lại.';
    default: return 'Không thể đọc chỉ mục. Kiểm tra dung lượng trống rồi thử lại.';
  }
}

export function useCrossBook(enabled: boolean, query: string, openPage?: OpenPage) {
  const [expanded, setExpanded] = useState(false);
  const [bookId, filter] = useState('');
  const [status, setStatus] = useState<Status>();
  const [results, setResults] = useState<Results>();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, select] = useState('');
  const [detail, showDetail] = useState(false);
  const [revision, refresh] = useState(0);
  const [opening, setOpening] = useState(false);
  const [clozeOpen, setClozeOpen] = useState(false);
  const openingId = useRef(0);
  const [retrying, setRetrying] = useState(false);
  const request = useRef(0);
  const generation = status?.generation;
  const trimmed = query.trim();
  const active = enabled && !!openPage;
  const scope = expanded ? bookId || null : null;

  useEffect(() => {
    if (!enabled) {
      setRetrying(false);
      openingId.current++;
      setExpanded(false);
      setClozeOpen(false);
      filter('');
      setStatus(undefined);
      setProblem('');
    }
  }, [enabled]);

  useEffect(() => {
    if (!active) return;
    let disposed = false;
    let timer: number;
    const poll = async () => {
      try {
        const next = await invoke<Status>('library_pdf_index_status');
        if (disposed) return;
        setStatus(next);
        setRetrying(false);
        setProblem(old => old === message('preparing') ? '' : old);
      } catch (e) {
        if (disposed) return;
        setStatus(undefined);
        setResults(undefined);
        setProblem(message(e));
        setRetrying(false);
      }
      if (!disposed) timer = window.setTimeout(poll, 1000);
    };
    void poll();
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [active, revision]);

  const search = useCallback(async (cursor: object | null) => {
    const id = ++request.current;
    setBusy(true);
    setProblem('');
    try {
      const next = await invoke<Results>('library_search_pdf_pages', {
        query: trimmed, bookId: scope, cursor, requestId: id,
      });
      if (id !== request.current || next.requestId !== id || next.generation !== generation) return;
      setResults(previous => {
        if (!previous || next.replace) return next;
        const unique = new Map([...previous.hits, ...next.hits].map(h => [key(h), h]));
        return { ...next, hits: [...unique.values()] };
      });
    } catch (e) {
      if (id === request.current) { setResults(undefined); setProblem(message(e)); }
    } finally {
      if (id === request.current) setBusy(false);
    }
  }, [trimmed, scope, generation]);

  useEffect(() => {
    setResults(undefined);
    setOpening(false);
    setClozeOpen(false);
    setBusy(false);
    showDetail(false);
    select('');
    if (!active || !trimmed || !generation) return;
    setBusy(true);
    const timer = window.setTimeout(() => void search(null), 120);
    return () => { request.current++; window.clearTimeout(timer); };
  }, [active, trimmed, generation, search, revision]);

  const hits = useMemo(() => {
    const groups = new Map<string, Hit[]>();
    for (const h of results?.hits ?? []) {
      if (!groups.has(h.bookId)) groups.set(h.bookId, []);
      groups.get(h.bookId)!.push(h);
    }
    return [...groups.values()].flat();
  }, [results]);
  const current = hits.find(h => key(h) === selected) ?? hits[0];
  const target = useMemo(() => current && results && ({
    bookId: current.bookId, version: current.version, pageIndex: current.pageIndex,
    generation: results.generation, query: trimmed, requestId: results.requestId,
  }), [current, results, trimmed]);

  // Khi rời danh sách hoặc đổi truy vấn, bỏ cả yêu cầu mở trang đang chờ.
  useEffect(() => {
    setOpening(false);
    setClozeOpen(false);
    return () => { openingId.current++; };
  }, [expanded, active, trimmed, scope, generation]);
  useEffect(() => {
    setClozeOpen(false);
  }, [selected]);

  const open = async () => {
    if (!target || opening || busy || !expanded) return;
    const id = request.current;
    const token = ++openingId.current;
    setOpening(true);
    try {
      const loc = await invoke<Location>('library_resolve_pdf_hit', { target });
      if (id === request.current && token === openingId.current && loc.requestId === target.requestId
          && loc.bookId === target.bookId && loc.pageIndex === target.pageIndex) {
        openPage?.(loc.bookId, loc.pageIndex, null, loc.rects);
      }
    } catch (e) {
      if (id === request.current && token === openingId.current) setProblem(message(e));
    } finally { if (id === request.current) setOpening(false); }
  };
  const retry = async () => {
    setRetrying(true);
    try {
      await invoke('library_retry_pdf_index', { bookId: scope });
      setStatus(undefined);
      refresh(n => n + 1);
    } catch (e) { setProblem(message(e)); setRetrying(false); }
  };
  const choose = (h: Hit) => {
    const nextKey = key(h);
    const apply = () => {
      openingId.current++;
      select(nextKey);
      setExpanded(true);
      if (viewportWidth() < 1024) { showDetail(true); (document.activeElement as HTMLElement)?.blur(); }
    };
    if (clozeOpen && nextKey !== selected) {
      requestLeave(() => {
        setClozeOpen(false);
        apply();
      });
      return;
    }
    apply();
  };
  const back = () => {
    if (clozeOpen) {
      requestLeave(() => setClozeOpen(false));
      return true;
    }
    if (!expanded || !detail || viewportWidth() >= 1024) return false;
    openingId.current++;
    showDetail(false);
    return true;
  };
  function navigate(k: string) {
    if (clozeOpen || !expanded || !current) return false;
    if (k === 'Enter') { void open(); return true; }
    if (!['ArrowDown', 'ArrowUp'].includes(k)) return false;
    const next = hits[(hits.indexOf(current) + (k === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length];
    openingId.current++;
    select(key(next));
    requestAnimationFrame(() => document.querySelector('.cb-list [aria-selected=true]')?.scrollIntoView?.({ block: 'nearest' }));
    return true;
  }
  return { active, expanded, setExpanded, bookId, filter, status, problem, busy, detail, retrying,
    clozeOpen, setClozeOpen,
    hits, current, target, choose, back, open, opening, navigate, retry, results,
    loadMore: () => search(results?.nextCursor ?? null), reload: () => refresh(i => i + 1) };
}
type Model = ReturnType<typeof useCrossBook>;
type Props = { model: Model; books: LibraryBook[]; strictExam?: boolean; onDataChanged?: () => void };

function Preview({ model, books, strictExam = false, onDataChanged }: Props) {
  const { current, target } = model;
  const book = books.find(b => b.id === current?.bookId);
  const clozeSeed = useMemo(
    () => (current && !strictExam ? buildCrossBookClozeSeed(current, book) : null),
    [current, book, strictExam],
  );
  const [image, setImage] = useState<{ url: string; rects: NormalizedRect[] }>();
  const [failed, setFailed] = useState(false);
  const [clozeNotice, setClozeNotice] = useState<string | null>(null);
  const showOpenBusy = useDelayedBusy(model.opening, { resetImmediate: Boolean(model.problem) });
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setClozeNotice(null);
  }, [current?.bookId, current?.pageIndex]);
  useEffect(() => {
    if (!target) return;
    setImage(undefined);
    setFailed(false);
    let disposed = false;
    let url = '';
    const timer = window.setTimeout(async () => {
      try {
        const bytes = await invoke<ArrayBuffer>('library_preview_pdf_hit', { target });
        if (disposed) return;
        const size = new DataView(bytes).getUint32(0, true);
        const header: Location = JSON.parse(new TextDecoder().decode(bytes.slice(4, size + 4)));
        if (header.requestId !== target.requestId || header.bookId !== target.bookId || header.pageIndex !== target.pageIndex) return;
        url = URL.createObjectURL(new Blob([bytes.slice(size + 4)], { type: 'image/png' }));
        setImage({ url, rects: header.rects });
      } catch { if (!disposed) setFailed(true); }
    }, 100);
    return () => { disposed = true; window.clearTimeout(timer); if (url) URL.revokeObjectURL(url); };
  }, [target]);
  if (!current) return null;
  return <section className="cb-preview" aria-label="Xem trước trang PDF">
    <div className="cb-heading">
      <button type="button" className="ash-btn cb-back" data-variant="ghost" data-size="icon" aria-label="Về danh sách" onClick={model.back}>
        <ArrowLeft size={20} aria-hidden="true" />
      </button>
      <div className="min-w-0 flex-1"><strong className="block truncate">{book?.title}</strong>{pageTitle(current, book)}</div>
      <div className="cb-heading-actions">
        {clozeSeed && (
          <button
            type="button"
            className="ash-btn min-h-touch"
            data-variant="secondary"
            data-testid="cb-create-cloze-btn"
            aria-expanded={model.clozeOpen}
            onClick={() => {
              if (model.clozeOpen) {
                requestLeave(() => model.setClozeOpen(false));
              } else {
                setClozeNotice(null);
                model.setClozeOpen(true);
              }
            }}
          >
            <Plus size={16} aria-hidden="true" />
            <span>Tạo thẻ Cloze</span>
          </button>
        )}
        <button
          type="button"
          className="ash-btn cb-open-btn min-h-touch"
          data-variant={model.clozeOpen && clozeSeed ? 'secondary' : 'primary'}
          disabled={model.opening || model.busy}
          {...busyButtonProps(showOpenBusy)}
          onClick={() => {
            if (model.clozeOpen) {
              requestLeave(() => {
                model.setClozeOpen(false);
                void model.open();
              });
            } else {
              void model.open();
            }
          }}
        >
          Mở trang
        </button>
      </div>
    </div>
    {clozeNotice && !model.clozeOpen && (
      <div className="cb-cloze-notice" role="status" data-testid="cb-cloze-notice">
        <span>{clozeNotice}</span>
        {clozeSeed && (
          <button
            type="button"
            className="ash-btn"
            data-variant="ghost"
            data-size="sm"
            onClick={() => {
              setClozeNotice(null);
              model.setClozeOpen(true);
            }}
          >
            Tạo thẻ khác
          </button>
        )}
      </div>
    )}
    {model.clozeOpen && clozeSeed && (
      <div className="cb-cloze-wrap" data-testid="cb-cloze-drawer-wrap">
        <InlineClozeDrawer
          seed={clozeSeed}
          compact={true}
          onClose={() => model.setClozeOpen(false)}
          onSaved={() => {
            model.setClozeOpen(false);
            setClozeNotice('Đã lưu thẻ Cloze vào FSRS-5.');
            onDataChanged?.();
          }}
        />
      </div>
    )}
    <div ref={scroll} className="cb-page" tabIndex={0}>
      {failed ? <p>Chưa thể xem trước. Bạn vẫn có thể mở trang trong Thư viện.</p> : image ?
        <div className="relative">
          <img alt={pageTitle(current, book)} src={image.url} onError={() => setFailed(true)} onLoad={e => {
            if (scroll.current) scroll.current.scrollTop = Math.max(0, (image.rects[0]?.y ?? 0) * e.currentTarget.height - 60);
          }} />
          {image.rects.map((r, i) => <i key={i} style={{ left: r.x*100+'%', top: r.y*100+'%', width: r.w*100+'%', height: r.h*100+'%' }} />)}
        </div> : <InlineStatus busy={true} busyLabel="Đang tải trang…" />}
    </div>
  </section>;
}

export function CrossBookToolbar({ model: m, books }: Props) {
  const { status } = m;
  const sum = (field: keyof Omit<Progress, 'bookId'>) => status?.books.reduce((n,b) => n+b[field],0) ?? 0;
  const ready = status?.books.filter(b => b.indexedPageCount === b.pageCount && !b.errors).length ?? 0;
  const issue = !!(status?.missing.length || status?.blocked?.length || sum('errors'));
  const editions = useMemo(() => bookEditions(books), [books]);
  return <div className="cb-toolbar">
    <div className="cb-controls">
      <RadioGroup className="ash-seg-group cb-scope-group" aria-label="Phạm vi tìm kiếm">
        <Radio
          className="ash-seg"
          checked={!m.expanded}
          onClick={() => {
            if (m.clozeOpen) {
              requestLeave(() => {
                m.setClozeOpen(false);
                m.setExpanded(false);
                m.filter('');
              });
            } else {
              m.setExpanded(false);
              m.filter('');
            }
          }}
        >
          Tất cả
        </Radio>
        <Radio className="ash-seg" checked={m.expanded} onClick={() => m.setExpanded(true)}>Trong giáo trình</Radio>
      </RadioGroup>
      {m.expanded && <select
        aria-label="Lọc giáo trình"
        value={m.bookId}
        onChange={e => {
          const nextBook = e.target.value;
          if (m.clozeOpen) {
            requestLeave(() => {
              m.setClozeOpen(false);
              m.filter(nextBook);
            });
          } else {
            m.filter(nextBook);
          }
        }}
      >
        <option value="">Tất cả sách</option>{books.map(b => <option key={b.id} value={b.id}>{[b.title, editions.get(b.id)].filter(Boolean).join(' · ')}</option>)}
      </select>}
    </div>
    {m.expanded && <div className="cb-status" aria-live="polite">
      <span>{m.problem || (!status ? 'Đang kiểm tra giáo trình…' :
        'Đã xử lý ' + sum('indexedPageCount') + '/' + sum('pageCount') + ' trang · ' + ready + '/' + books.length + ' sách hoàn tất')}
        {sum('empty') > 0 && ' · ' + sum('empty') + ' trang không có chữ'}
        {sum('errors') > 0 && ' · ' + sum('errors') + ' trang lỗi'}
        {!!status?.blocked?.length && ' · Không mở được ' + status.blocked.length + ' sách'}
        {!!status?.missing.length && ' · Thiếu hoặc sai tệp PDF của ' + status.missing.length + ' sách'}
      </span>
      {issue || (m.problem && m.problem !== message('preparing') && m.problem !== message('query_limit')) ?
        <button type="button" className="ash-btn" data-variant="secondary" data-size="sm" onClick={m.retry} disabled={m.retrying}>Thử lại</button> :
        <button type="button" className="ash-btn" data-variant="ghost" data-size="icon" aria-label="Làm mới" title="Làm mới" onClick={m.reload}><RefreshCw size={16} aria-hidden="true" /></button>}
    </div>}
  </div>;
}

export function CrossBookPanel({ model: m, books, strictExam = false, onDataChanged }: Props) {
  const { results } = m;
  const wide = useWide();
  const editions = useMemo(() => bookEditions(books), [books]);
  const shown = m.expanded ? m.hits : m.hits.slice(0,3);
  if (!m.expanded && !shown.length) return null;
  return <div className={'cb-body ' + (m.detail ? 'cb-detail' : '')}>
      <div className="cb-list">
        {m.expanded && !m.busy && results && !shown.length && <p role="status">{
          !books.length ? 'Thư viện chưa có giáo trình.' : results.partial ? 'Chưa tìm thấy trong phần đã lập chỉ mục.' : 'Không tìm thấy cụm từ trong giáo trình.'}</p>}
        <div id="cb-results" role="listbox" aria-label="Trang giáo trình">
          {shown.map((h,i) => {
            const book = books.find(b => b.id === h.bookId);
            return <button type="button" className="cb-hit" id={'cb-result-' + i} role="option" key={key(h)} aria-selected={m.expanded && h === m.current} onClick={() => m.choose(h)}>
              <strong className={i > 0 && shown[i-1].bookId === h.bookId ? 'sr-only' : undefined}>
                <BookOpen size={16} aria-hidden="true" />{[book?.title, editions.get(h.bookId)].filter(Boolean).join(' · ')}
              </strong>
              <span className="cb-label">{pageTitle(h,book)}</span>{' '}
              <span className="cb-excerpt">{clipParts(h.parts).map((p,j) => p.matched ? <mark key={j}>{p.text}</mark> : p.text)}</span>
            </button>;
          })}
        </div>
        {m.expanded && results?.nextCursor && <button type="button" className="ash-btn cb-more" data-variant="secondary" disabled={m.busy} onClick={m.loadMore}>Xem thêm</button>}
      </div>
      {m.expanded && m.current && (wide || m.detail) && <Preview key={key(m.current) + '/' + results?.requestId} model={m} books={books} strictExam={strictExam} onDataChanged={onDataChanged} />}
  </div>;
}

function useWide() {
  const [wide, setWide] = useState(() => viewportWidth() >= 1024);
  useEffect(() => {
    const resize = () => setWide(viewportWidth() >= 1024);
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  return wide;
}
