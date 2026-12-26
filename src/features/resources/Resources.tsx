import { useConfirm, requestLeave, useSectionDraft, useSectionLeave } from '../../app/ConfirmDialog';
import { desktopHost } from '../../app/layout';
import { useModal } from '../../app/useModal';
import { InlineStatus } from '../../components/InlineStatus';
import { useWindowsPrefs } from '../../lib/uiPrefs';
import {
  getStoreGeneration,
  isStoreGenerationCurrent,
  runStoreWrite,
} from '../../lib/storeGeneration';
import { busyButtonProps, useBusyAction } from '../../lib/useDelayedBusy';
import { useBackLayer } from '../../app/backStack';
import { Activity, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, ChevronDown, ChevronRight, GitBranch, Plus, Search, ShieldCheck } from 'lucide-react';
import {
  banner,
  conflictOf,
  create,
  date,
  kinds,
  message,
  request,
  uid,
  type Body,
  type Catalog,
  type Detail,
  type Draft,
  type Run,
} from './model';
import { Editor, Preview, type OsceViewMode } from './Editor';
import { Calculate, Citation, Practice } from './Practice';
import { Radio, RadioGroup } from '../../components/RadioGroup';
import './resources.css';
import { QuickBrowser, type QuickPosition, type OpenQuickLibrary, type QuickReturn } from './quick/QuickBrowser';
import { matchesR1, useQuickCatalog } from './quick/catalog';
import type { QuickDetail, QuickTarget } from './quick/model';

export type ResourceInitialTarget = string | { id: string; seq?: number } | (QuickTarget & { seq: number; position?: QuickReturn });
type Props = {
  initial?: ResourceInitialTarget;
  openBook: (id: string, page: number) => void;
  openQuickLibrary?: OpenQuickLibrary;
  exit: () => void;
  onPracticeChange?: (active: boolean) => void;
  onDataChanged?: () => void;
  returnContextLabel?: string | null;
  onReturnToContext?: () => void;
};
type Match = {
  bookId: string;
  bookTitle: string;
  pageIndex: number;
  printedPage?: string | null;
  pageApproximate?: boolean;
};
function itemCode(id: string, items: Catalog['items']) {
  const suffix = id.slice(-8);
  return items.some((v) => v.itemId !== id && v.itemId.endsWith(suffix)) ? id : suffix;
}

function Sources({
  body,
  itemId,
  revisionId,
  openBook,
  close,
}: {
  body: Body;
  itemId: string;
  revisionId: string;
  openBook: Props['openBook'];
  close: () => void;
}) {
  const dialog = useModal(true);
  const [matches, set] = useState<Record<string, Match[]>>({}),
    [error, tell] = useState('');
  const liveRef = useRef(true);
  useEffect(() => {
    liveRef.current = true;
    return () => {
      liveRef.current = false;
    };
  }, []);
  const findAction = useBusyAction<string>({ resetImmediate: Boolean(error) });
  async function find(source: string) {
    await findAction.run(source, async () => {
      tell('');
      try {
        const found = await request<Match[]>('resource_sources', { itemId, revisionId, source });
        if (liveRef.current) {
          set((prev) => ({ ...prev, [source]: found }));
        }
      } catch (e) {
        findAction.resetVisual();
        if (liveRef.current) tell(message(e));
      }
    });
  }
  return (
    <dialog
      className="rs-sources"
      ref={dialog}
      aria-labelledby="rs-source-heading"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h3 id="rs-source-heading">Nguồn đối chiếu</h3>
        <button
          type="button"
          className="ash-btn"
          data-variant="ghost"
          data-size="sm"
          data-initial-focus
          onClick={close}
        >
          Đóng nguồn
        </button>
      </header>
      <small>{banner}</small>
      <div className="rs-panel">
        {body.sources.map((s) => (
          <div key={s.sourceId}>
            <Citation s={s} />
            <button
              type="button"
              className="ash-btn"
              data-variant="secondary"
              data-size="sm"
              {...findAction.buttonProps(s.sourceId)}
              onClick={() => void find(s.sourceId)}
            >
              {findAction.isBusyKey(s.sourceId) ? 'Đang tìm trong Thư viện…' : 'Tìm trong Thư viện'}
            </button>
            {matches[s.sourceId]?.length === 0 && (
              <p role="status">Chưa khớp sách và trang trong kho.</p>
            )}
            {matches[s.sourceId]?.map((m) => (
              <div key={m.bookId}>
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="secondary"
                  data-size="sm"
                  onClick={() => openBook(m.bookId, m.pageIndex)}
                >
                  {m.bookTitle} · Trang PDF {m.pageIndex + 1}
                </button>
                {m.pageApproximate && (
                  <p role="status">
                    Trang gần đúng — sách không có số trang này hoặc thiếu số in, sẽ mở trang gần nhất.
                  </p>
                )}
              </div>
            ))}
          </div>
        ))}
        {error && <p role="alert">{error}</p>}
      </div>
    </dialog>
  );
}
type PersonalNote = Detail['notes'][number]['payload'];
type NoteState = 'pending' | 'retry' | { error: string };
function noteKey(d: Detail) {
  return JSON.stringify([d.itemId, d.heads[0].revisionId, d.notes[0]?.revisionId ?? null]);
}

function Article({
  detail: d,
  osceViewMode,
  onChangeOsceViewMode,
  noteDrafts,
  noteState,
  showNoteBusy,
  saveNote,
  edit,
  openBook,
  refresh,
  close,
  run,
  mountGen,
  onDataChanged,
}: {
  detail: Detail;
  osceViewMode: OsceViewMode;
  onChangeOsceViewMode: (mode: OsceViewMode) => void;
  noteDrafts: Map<string, PersonalNote>;
  noteState?: NoteState;
  showNoteBusy: boolean;
  saveNote: (previous: Detail, note?: PersonalNote) => Promise<void>;
  edit: (d: Draft) => void;
  openBook: Props['openBook'];
  refresh: (previous: Detail) => Promise<void>;
  close: () => void;
  run: (r: Run) => void;
  mountGen: number;
  onDataChanged?: () => void;
}) {
  const confirm = useConfirm();
  const liveRef = useRef(true);
  useEffect(() => {
    liveRef.current = true;
    return () => {
      liveRef.current = false;
    };
  }, []);
  const h = d.heads[0],
    b = h.payload,
    rev = h.revisionId,
    id = d.itemId;
  const key = noteKey(d);
  const original = d.notes[0]?.payload ?? { text: '', saved: false };
  const [note, setNote] = useState(() => noteDrafts.get(key) ?? original),
    [error, tell] = useState('');
  const opAction = useBusyAction<string>({ resetImmediate: Boolean(error) });
  const [sources, show] = useState(false);
  const busy = opAction.pending || noteState === 'pending';
  const displayActingKey = opAction.displayKey;
  const readFailed = noteState === 'retry';
  const hasNoteContent = Boolean(
    note.text.trim() ||
      note.saved ||
      noteState ||
      note.text !== original.text ||
      note.saved !== original.saved,
  );
  const [noteExpanded, setNoteExpanded] = useState(hasNoteContent);
  useEffect(() => {
    if (noteState || note.text !== original.text || note.saved !== original.saved) {
      setNoteExpanded(true);
    }
  }, [noteState, note.text, note.saved, original.text, original.saved]);
  function update(next: PersonalNote) {
    if (next.text === original.text && next.saved === original.saved) noteDrafts.delete(key);
    else noteDrafts.set(key, next);
    setNote(next);
  }
  const osce = b.kind === 'osce',
    due = d.due != null && d.due <= Date.now();
  const conflict = conflictOf(d);
  async function action(op: string, data: object = {}, actionKey = op) {
    if (noteState === 'pending' || !isStoreGenerationCurrent(mountGen)) return;
    await opAction.run(actionKey, async () => {
      tell('');
      try {
        const payload = {
          itemId: id,
          revisionId: rev,
          baseRevisionId: rev,
          ...data,
        };
        if (op === 'osce_history') {
          const result = await request<Run>(op, payload);
          if (!liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
          run(result);
          return;
        }
        const res = await runStoreWrite(
          mountGen,
          () => request<Run>(op, payload),
          () => liveRef.current,
        );
        if (!res.executed || !liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
        const result = res.value;
        if (op.startsWith('osce_')) {
          onDataChanged?.();
          run(result);
        } else if (op === 'resource_delete' || op === 'resource_resolve_conflict') {
          onDataChanged?.();
          close();
        } else {
          onDataChanged?.();
          await refresh(d);
        }
      } catch (e) {
        opAction.resetVisual();
        if (liveRef.current && isStoreGenerationCurrent(mountGen)) tell(message(e));
      }
    });
  }
  if (conflict) {
    const versions = conflict === 'body' ? d.heads : d.notes;
    return (
      <section className="rs-panel">
        <button type="button" className="ash-btn" data-variant="ghost" data-size="sm" onClick={close}>
          Danh mục
        </button>
        <h2>So sánh phiên bản</h2>
        <p>Chọn phiên bản cần giữ để tiếp tục.</p>
        {error && <p role="alert">{error}</p>}
        {versions.map((v, i) => {
          const resolve = (both: boolean) =>
            void action(
              'resource_resolve_conflict',
              {
                channel: conflict,
                parents: versions.map((x) => x.revisionId),
                keep: v.revisionId,
                both,
              },
              `conflict:${v.revisionId}:${both ? 'both' : 'one'}`,
            );
          return (
            <article key={v.revisionId}>
              <h3>
                Bản {i + 1} · {date(v.updated)}
              </h3>
              {'kind' in v.payload ? (
                <>
                  <h3>{v.payload.title}</h3>
                  <p>{v.payload.scope}</p>
                  <Preview body={v.payload} />
                  {v.payload.sources.map((s) => (
                    <Citation key={s.sourceId} s={s} />
                  ))}
                </>
              ) : (
                <p>
                  {v.payload.text} · {v.payload.saved ? 'Đã lưu' : 'Chưa lưu'}
                </p>
              )}
              <div className="rs-row">
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="secondary"
                  disabled={busy}
                  {...busyButtonProps(displayActingKey === `conflict:${v.revisionId}:one`)}
                  onClick={() => resolve(false)}
                >
                  {v.deleted ? 'Xác nhận xóa' : 'Giữ bản này'}
                </button>
                {conflict === 'body' && !versions.some((x) => x.deleted) && i === 0 && (
                  <button
                    type="button"
                    className="ash-btn"
                    data-variant="ghost"
                    disabled={busy}
                    {...busyButtonProps(displayActingKey === `conflict:${v.revisionId}:both`)}
                    onClick={() => resolve(true)}
                  >
                    Giữ cả hai
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </section>
    );
  }
  return (
    <div className="rs-reading">
      <section className="rs-panel ash-paper-surface">
        <div className="rs-article-top">
          <div className="rs-row">
            <button
              type="button"
              className="ash-btn rs-back-btn"
              data-variant="ghost"
              data-size="sm"
              onClick={close}
            >
              Danh mục
            </button>
            <small className="rs-article-kicker">
              {d.pack
                ? ['Mẫu tích hợp', d.pack.packVersion, d.pack.reviewer, d.pack.reviewedOn]
                    .filter(Boolean)
                    .join(' · ')
                : 'Cá nhân · Chưa được thẩm định'}
            </small>
          </div>
          {osce && (
            <RadioGroup
              className="rs-view-seg ash-seg-group"
              aria-label="Chế độ xem OSCE"
              data-testid="osce-view-mode-toggle"
            >
              <Radio
                className="ash-seg"
                checked={osceViewMode === 'flow'}
                onClick={() => onChangeOsceViewMode('flow')}
              >
                Lưu đồ
              </Radio>
              <Radio
                className="ash-seg"
                checked={osceViewMode === 'rubric'}
                onClick={() => onChangeOsceViewMode('rubric')}
              >
                Bảng chấm
              </Radio>
            </RadioGroup>
          )}
        </div>
        <div className="rs-article-header">
          <div className="rs-article-heading">
            <h2>{b.title}</h2>
            <small className="rs-article-source">
              {[b.sources[0]?.title, b.sources[0]?.version]
                .filter(Boolean)
                .join(' · ')}
            </small>
          </div>
          <div className="rs-row rs-article-actions">
            {osce && (
              <>
                {due && (
                  <button
                    type="button"
                    disabled={busy}
                    className="ash-btn"
                    data-variant="primary"
                    data-size="sm"
                    {...busyButtonProps(displayActingKey === 'osce_start:scheduled')}
                    onClick={() => void action('osce_start', { mode: 'scheduled' }, 'osce_start:scheduled')}
                  >
                    Ôn theo lịch
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  className="ash-btn"
                  data-variant={due ? 'secondary' : 'primary'}
                  data-size="sm"
                  {...busyButtonProps(displayActingKey === 'osce_start:free')}
                  onClick={() => void action('osce_start', { mode: 'free' }, 'osce_start:free')}
                >
                  Luyện tự do
                </button>
                <button
                  type="button"
                  disabled={busy}
                  className="ash-btn"
                  data-variant="secondary"
                  data-size="sm"
                  {...busyButtonProps(displayActingKey === 'resource_schedule')}
                  onClick={() => void action('resource_schedule', { enabled: d.due == null })}
                >
                  {d.due == null ? 'Đưa vào lịch ôn' : 'Tạm ngưng lịch'}
                </button>
              </>
            )}
            <button
              type="button"
              className="ash-btn"
              data-variant="ghost"
              data-size="sm"
              aria-haspopup="dialog"
              onClick={() => show(true)}
            >
              Xem nguồn
            </button>
          </div>
        </div>
        <p className="rs-article-scope">{b.scope}</p>
        {error && <p role="alert">{error}</p>}
        {osce && d.due != null && <small>Hạn ôn · {date(d.due)}</small>}
        {b.formula && (
          <Calculate
            f={b.formula}
            score={b.kind === 'score'}
            itemId={id}
            revisionId={rev}
            choices={d.pack?.inputChoices}
          />
        )}
        <Preview
          body={b}
          osceViewMode={osce ? osceViewMode : 'flow'}
          stationKey={`${id}:${rev}`}
        />
        <details className="rs-note-details ime-form" open={noteExpanded}>
          <summary
            onClick={(e) => {
              e.preventDefault();
              setNoteExpanded((prev) => !prev);
            }}
          >
            <span>Ghi chú cá nhân</span>
            <span className="rs-note-meta">
              <small>
                {note.saved
                  ? 'Đã lưu'
                  : note.text.trim()
                    ? 'Có ghi chú'
                    : desktopHost() ? 'Trống · bấm để ghi chú' : 'Trống · chạm để ghi chú'}
              </small>
              <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
            </span>
          </summary>
          <fieldset>
            <legend className="sr-only">Ghi chú cá nhân</legend>
            <textarea
              aria-label="Ghi chú cá nhân"
              disabled={busy || readFailed}
              value={note.text}
              onChange={(e) => update({ ...note, text: e.target.value })}
            />
            <label className="rs-check">
              <input
                type="checkbox"
                disabled={busy || readFailed}
                checked={note.saved}
                onChange={(e) => update({ ...note, saved: e.target.checked })}
              />
              Đánh dấu đã lưu
            </label>
            {typeof noteState === 'object' && <div role="alert">{noteState.error}</div>}
            {readFailed ? (
              <div role="alert">
                Đã lưu ghi chú nhưng chưa tải được phiên bản mới. Hãy tải lại trước khi sửa tiếp.
                <button
                  type="button"
                  className="ash-btn"
                  data-variant="secondary"
                  data-size="sm"
                  disabled={busy}
                  {...busyButtonProps(showNoteBusy)}
                  onClick={() => void saveNote(d)}
                >
                  Tải lại ghi chú
                </button>
              </div>
            ) : (note.text !== original.text || note.saved !== original.saved) && (
              <small>Ghi chú chưa lưu. Bản nháp chỉ giữ khi còn ở OSCE &amp; Sổ tay.</small>
            )}
            <button
              type="button"
              className="ash-btn ime-actions"
              data-variant="secondary"
              disabled={busy || readFailed}
              {...busyButtonProps(showNoteBusy)}
              onClick={() => void saveNote(d, note)}
            >
              Lưu ghi chú
            </button>
          </fieldset>
        </details>
        {d.history.length > 0 && (
          <details>
            <summary>
              <span>Lịch sử trên máy</span>
              <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
            </summary>
            {d.history.map((x) => (
              <button
                type="button"
                className="ash-btn"
                data-variant="ghost"
                data-size="sm"
                key={x.id}
                disabled={busy}
                {...busyButtonProps(displayActingKey === `osce_history:${x.id}`)}
                onClick={() => void action('osce_history', { runId: x.id }, `osce_history:${x.id}`)}
              >
                {date(x.updated)}
              </button>
            ))}
          </details>
        )}
        <div className="rs-row">
          {!d.pack && (
            <button
              type="button"
              className="ash-btn"
              data-variant="secondary"
              data-size="sm"
              onClick={() => edit({ itemId: id, baseRevisionId: rev, payload: b })}
            >
              Chỉnh sửa
            </button>
          )}
          <button
            type="button"
            className="ash-btn"
            data-variant="secondary"
            data-size="sm"
            onClick={() =>
              edit({
                itemId: uid(),
                baseRevisionId: null,
                payload: { ...b, title: b.title + ' (bản sao)', origin: rev },
              })
            }
          >
            Tạo bản riêng
          </button>
          {!d.pack && (
            <button
              type="button"
              className="ash-btn"
              data-variant="ghost"
              data-size="sm"
              disabled={busy}
              {...busyButtonProps(displayActingKey === 'resource_delete')}
              onClick={async () => {
                if (
                  await confirm({
                    title: 'Xóa mục này?',
                    message: `“${b.title}” sẽ bị xóa và lịch ôn liên kết sẽ tạm ngưng.`,
                    accept: 'Xóa mục',
                    cancel: 'Giữ mục',
                  })
                )
                  void action('resource_delete');
              }}
            >
              Xóa mục
            </button>
          )}
        </div>
      </section>
      {sources && (
        <Sources
          body={b}
          itemId={id}
          revisionId={rev}
          openBook={openBook}
          close={() => show(false)}
        />
      )}
    </div>
  );
}

export function Resources({
  initial,
  openBook,
  exit,
  onPracticeChange,
  onDataChanged,
  openQuickLibrary,
  returnContextLabel,
  onReturnToContext,
}: Props) {
  const initialId = typeof initial === 'string' ? initial : initial && 'id' in initial ? initial.id : undefined;
  const quickTarget = initial && typeof initial === 'object' && 'kind' in initial ? initial : undefined;
  const initialSeq = typeof initial === 'string' ? undefined : initial?.seq;
  const consumedInitial = useRef<{ id: string; seq?: number } | null>(null);
  const confirm = useConfirm();
  const windows = useWindowsPrefs();
  const [osce, tab] = useState(true),
    [localViewMode, setOsceViewMode] = useState<OsceViewMode>(() => {
      if (windows) return 'flow';
      try {
        return typeof window !== 'undefined' &&
          window.localStorage?.getItem('ash-osce-view-mode') === 'rubric'
          ? 'rubric'
          : 'flow';
      } catch {
        return 'flow';
      }
    }),
    [query, search] = useState(''),
    [filter, select] = useState(''),
    [offset, page] = useState(0);
  const osceViewMode = windows?.osceViewMode ?? localViewMode;
  const changeOsceViewMode = (mode: OsceViewMode) => {
    if (windows) {
      void windows.save({ osceViewMode: mode });
      return;
    }
    setOsceViewMode(mode);
    try {
      window.localStorage?.setItem('ash-osce-view-mode', mode);
    } catch {
      // Ignore restricted storage environments.
    }
  };
  const osceRef = useRef(osce);
  osceRef.current = osce;
  const [catalog, list] = useState<Catalog>(),
    [detail, set] = useState<Detail>(),
    [draft, edit] = useState<Draft>(),
    [practice, run] = useState<Run>(),
    [error, tell] = useState('');
  const [listError, reportListError] = useState('');
  const [classic, showClassic] = useState(!!initialId);
  const quick = useQuickCatalog(!practice);
  const hasQuick = !!quick?.items.length;
  const checkingQuick = !classic && quick === undefined && !practice;
  // Luôn cho chọn hai tab cũ. Nếu IPC chậm, mở OSCE và không để kết quả
  // đến muộn giành lại màn người học đã bắt đầu dùng.
  useEffect(() => {
    if (!checkingQuick || quickTarget) return;
    const timer = setTimeout(() => showClassic(true), 500);
    return () => clearTimeout(timer);
  }, [checkingQuick, quickTarget]);
  const showingQuick = !classic && hasQuick;
  const quickPosition = useMemo<{ current: QuickPosition }>(() => ({ current: { ...quickTarget?.position, target: quickTarget } }),
    [quickTarget?.itemId, quickTarget?.revisionId, quickTarget?.seq]);
  const classicVisible = !checkingQuick && !showingQuick;
  const lastCatalogMetaRef = useRef('10 mục');
  const [noteStates, setNoteStates] = useState(() => new Map<string, NoteState>());
  const live = useRef(true);
  const noteAction = useBusyAction<string>({
    onStoreGenerationChange: () => {
      if (!live.current) return;
      setNoteStates((old) => {
        let changed = false;
        const next = new Map(old);
        for (const [k, v] of next) {
          if (v === 'pending') {
            next.delete(k);
            changed = true;
          }
        }
        return changed ? next : old;
      });
    },
  });
  const mountGen = useRef(getStoreGeneration()).current;
  const opening = useRef<{ itemId: string; seq: number; updates: Map<string, Detail> } | null>(null);
  const autoSelectPendingRef = useRef(!initialId);
  const suppressFocusRef = useRef(false);
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const practiceRef = useRef(practice);
  practiceRef.current = practice;
  const [epoch, reload] = useState(0),
    seq = useRef(0),
    listSeq = useRef(0),
    checkSelection = useRef(false),
    searchField = useRef<HTMLInputElement>(null),
    noteDrafts = useRef(new Map<string, PersonalNote>()),
    menu = useRef<HTMLElement>(null),
    scroll = useRef(0);
  const focused = (classicVisible && !!detail) || !!draft || !!practice;
  const leaveSection = useSectionLeave();
  useSectionDraft(() => {
    if (Array.from(noteStates.values()).includes('pending')) return 'busy';
    // Editor tự lưu nháp qua resource-leave trước khi đổi mục.
    return noteDrafts.current.size ? 'dirty' : 'clean';
  });
  const previousFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!classicVisible) return;
    if (!focused) {
      previousFocus.current?.focus({ preventScroll: true });
      return;
    }
    if (suppressFocusRef.current) {
      suppressFocusRef.current = false;
      return;
    }
    if (practice || document.activeElement === searchField.current) return;
    const heading = document.querySelector<HTMLElement>('.rs-root .rs-panel:not(.rs-menu) h2');
    if (heading && !heading.closest('[inert]')) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, [detail?.itemId, draft, practice?.runId, focused]);
  function close() {
    seq.current++;
    set(undefined);
    edit(undefined);
    run(undefined);
    tell('');
    reload((x) => x + 1);
  }
  function startEditing(next: Draft) {
    seq.current++;
    tell('');
    edit(next);
  }
  async function openDraft(item: Catalog['drafts'][number]) {
    const n = ++seq.current;
    try {
      const next = await request<Draft>('resource_draft_get', item);
      if (n === seq.current) startEditing(next);
    } catch (e) {
      if (n === seq.current) tell(message(e));
    }
  }
  function train(r: Run) {
    showClassic(true);
    close();
    run(r);
  }
  async function open(itemId: string, options?: { silentFocus?: boolean; fromQuick?: QuickDetail }) {
    autoSelectPendingRef.current = false;
    suppressFocusRef.current = Boolean(options?.silentFocus);
    if (!options?.silentFocus && menu.current?.contains(document.activeElement))
      previousFocus.current = document.activeElement as HTMLElement;
    const n = ++seq.current;
    const pending = { itemId, seq: n, updates: new Map<string, Detail>() };
    opening.current = pending;
    tell('');
    let opened = false;
    try {
      const d = await request<Detail>('resource_get', { itemId });
      if (n === seq.current && live.current && isStoreGenerationCurrent(mountGen)) {
        if (options?.fromQuick && !matchesR1(options.fromQuick, d)) throw 'stale_revision';
        opened = true;
        showClassic(true);
        // Vẫn mở đúng mục được yêu cầu nếu bản đọc cũ về sau khi lưu.
        // Không thay một bản mới hơn hoặc trạng thái xung đột đang hiển thị.
        const updated = d.heads.length === 1 && d.notes.length <= 1
          ? pending.updates.get(noteKey(d))
          : undefined;
        const nextOsce = d.heads[0].payload.kind === 'osce';
        if (osceRef.current !== nextOsce) {
          page(0);
          select('');
          search('');
          scroll.current = 0;
        }
        tab(nextOsce);
        set((current) => updated && current?.itemId === itemId ? current : updated ?? d);
        run(undefined);
        edit(undefined);
        reload((x) => x + 1);
      }
    } catch (e) {
      if (n === seq.current && isStoreGenerationCurrent(mountGen)) tell(message(e));
    } finally {
      if (!opened && options?.silentFocus) suppressFocusRef.current = false;
      if (opening.current === pending) opening.current = null;
    }
  }
  async function refresh(previous: Detail, afterNote = false) {
    const next = await request<Detail>('resource_get', { itemId: previous.itemId });
    if (!live.current || !isStoreGenerationCurrent(mountGen)) return;
    if (next.itemId !== previous.itemId || (afterNote && (
      next.notes.length === 0 ||
      (next.notes.length === 1 && next.notes[0].revisionId === previous.notes[0]?.revisionId)
    ))) throw new Error('stale_revision');

    const key = noteKey(previous);
    // Chỉ ghi nhận quan hệ phiên bản đã quan sát trong lần mở đang chờ.
    // Gộp n1 → n2 → n3 theo khóa khớp, không suy diễn thứ tự từ mã phiên bản.
    const pending = opening.current;
    if (afterNote && pending?.itemId === previous.itemId) {
      for (const [source, result] of pending.updates) {
        if (noteKey(result) === key) pending.updates.set(source, next);
      }
      pending.updates.set(key, next);
    }
    set((current) => {
      if (current === previous) return next;
      if (afterNote && current && current.heads.length === 1 && current.notes.length <= 1 &&
          noteKey(current) === key) return next;
      return current;
    });
    reload((x) => x + 1);
  }
  // Phiên ghi thuộc màn hình, không thuộc Article có thể bị tháo khi đổi mục.
  async function saveNote(previous: Detail, note?: PersonalNote) {
    const key = noteKey(previous);
    if (!live.current || !isStoreGenerationCurrent(mountGen)) return;
    if (note && noteStates.get(key) === 'retry') return;
    function state(value?: NoteState) {
      if (!live.current) return;
      if (value !== undefined && !isStoreGenerationCurrent(mountGen)) return;
      setNoteStates((old) => {
        const next = new Map(old);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      });
    }
    await noteAction.run(previous.itemId, async () => {
      state('pending');
      if (note) {
        try {
          const res = await runStoreWrite(
            mountGen,
            () =>
              request('resource_note', {
                itemId: previous.itemId,
                revisionId: previous.heads[0].revisionId,
                baseRevisionId: previous.notes[0]?.revisionId ?? null,
                payload: note,
              }),
            () => live.current,
          );
          if (!res.executed) {
            state();
            return;
          }
        } catch (e) {
          noteAction.resetVisual();
          if (!isStoreGenerationCurrent(mountGen)) {
            state();
            return;
          }
          state({ error: message(e) });
          return;
        }
        if (!live.current || !isStoreGenerationCurrent(mountGen)) {
          state();
          return;
        }
        if (noteDrafts.current.get(key) === note) noteDrafts.current.delete(key);
      }
      try {
        await refresh(previous, true);
        state();
      } catch {
        // Đã ghi thành công; thử lại chỉ được đọc, không được ghi trên base cũ.
        noteAction.resetVisual();
        if (!isStoreGenerationCurrent(mountGen)) {
          state();
          return;
        }
        state('retry');
      }
    });
  }
  async function resume(runId: string) {
    if (!isStoreGenerationCurrent(mountGen)) return;
    const n = ++seq.current;
    try {
      let r = await request<Run>('osce_resume', { runId });
      if (n !== seq.current || !live.current || !isStoreGenerationCurrent(mountGen)) return;
      if (r.status === 'open' && !r.paused) {
        const paused = await runStoreWrite(
          mountGen,
          () => request<Run>('osce_pause', { runId, action: 'pause', expectedSeq: r.seq }),
          () => live.current && n === seq.current,
        );
        if (!paused.executed || n !== seq.current || !live.current || !isStoreGenerationCurrent(mountGen)) {
          return;
        }
        r = paused.value;
      }
      if (n === seq.current && live.current && isStoreGenerationCurrent(mountGen)) train(r);
    } catch (e) {
      if (n !== seq.current || !live.current || !isStoreGenerationCurrent(mountGen)) return;
      tell(message(e));
      if (
        (await confirm({
          title: 'Bỏ lượt không mở được?',
          message: 'Lượt này sẽ kết thúc. Lịch sử đã ghi vẫn được giữ.',
          accept: 'Bỏ lượt',
          cancel: 'Giữ lượt',
        })) &&
        n === seq.current &&
        live.current &&
        isStoreGenerationCurrent(mountGen)
      ) {
        try {
          const abandoned = await runStoreWrite(
            mountGen,
            () =>
              request('osce_finish', {
                runId,
                action: 'abandon',
                confirmed: true,
                missing: true,
              }),
            () => live.current,
          );
          if (!abandoned.executed || !live.current || !isStoreGenerationCurrent(mountGen)) return;
          onDataChanged?.();
          close();
        } catch (e) {
          if (live.current && isStoreGenerationCurrent(mountGen)) tell(message(e));
        }
      }
    }
  }
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      if (opening.current?.seq !== seq.current) seq.current++;
    };
  }, []);
  useEffect(() => {
    // Mỗi lệnh mở trạm chỉ đọc một lần, kể cả khi StrictMode chạy lại effect.
    if (quickTarget) {
      consumedInitial.current = null;
      // App đã qua leaveSection (lưu nháp hoặc tạm dừng) trước khi đổi đích.
      edit(undefined);
      run(undefined);
      enterQuick();
    } else if (!initialId) {
      if (consumedInitial.current) seq.current++;
      consumedInitial.current = null;
    } else if (consumedInitial.current?.id !== initialId || consumedInitial.current.seq !== initialSeq) {
      consumedInitial.current = { id: initialId, seq: initialSeq };
      showClassic(true);
      void open(initialId);
    }
  }, [initialId, initialSeq, quickPosition]);
  useEffect(() => {
    if (!classicVisible) return;
    const n = ++listSeq.current;
    const timer = setTimeout(
      () =>
        void request<Catalog>('resource_list', { osce, query, filter, offset }).then(
          (c) => {
            if (n !== listSeq.current) return;
            reportListError('');
            list(c);
            // Trạm mở từ Tổng quan có thể nằm ngoài trang đầu.
            // Chỉ đối chiếu khi người học thay đổi tìm kiếm, bộ lọc hoặc trang.
            if (checkSelection.current) {
              checkSelection.current = false;
              set((current) => current && c.items.some((item) => item.itemId === current.itemId)
                ? current
                : undefined);
            } else if (
              autoSelectPendingRef.current &&
              !initialId &&
              !query &&
              !filter &&
              offset === 0 &&
              !detailRef.current &&
              !draftRef.current &&
              !practiceRef.current &&
              c.items.length > 0 &&
              (menu.current?.parentElement?.clientWidth ?? 0) >= 848
            ) {
              autoSelectPendingRef.current = false;
              void open(c.items[0].itemId, { silentFocus: true });
            } else {
              autoSelectPendingRef.current = false;
            }
          },
          (e) => {
            if (n !== listSeq.current) return;
            list(undefined);
            reportListError(message(e));
            if (checkSelection.current) {
              checkSelection.current = false;
              set(undefined);
            }
          },
        ),
      80,
    );
    return () => {
      listSeq.current++;
      clearTimeout(timer);
    };
  }, [classicVisible, osce, query, filter, offset, epoch]);
  useEffect(() => {
    if (classicVisible && menu.current) menu.current.scrollTop = scroll.current;
  }, [classicVisible, focused]);
  const practicing = !!practice;
  useEffect(() => {
    onPracticeChange?.(practicing);
    return () => onPracticeChange?.(false);
  }, [practicing, onPracticeChange]);

  useBackLayer(!practice, () => {
    const layer = classicVisible && document.querySelector<HTMLDetailsElement>('.rs-root details[open]:not(.rs-note-details)');
    if (layer) {
      layer.open = false;
      layer.querySelector('summary')?.focus();
    } else if (draft) {
      requestLeave(() => {
        if (detail) edit(undefined);
        else close();
      });
    } else if (detail && classicVisible) {
      const key = noteKey(detail);
      if (noteStates.get(key) === 'pending') return 'handled';
      if (noteDrafts.current.has(key)) {
        void confirm({
          title: 'Bỏ ghi chú chưa lưu?',
          message: 'Ghi chú bạn vừa sửa sẽ mất khi trở về danh mục.',
          accept: 'Bỏ ghi chú',
          cancel: 'Ở lại',
        }).then(ok => {
          if (ok && detailRef.current === detail) {
            noteDrafts.current.delete(key);
            close();
          }
        });
      } else close();
    } else if (showingQuick) {
      if (onReturnToContext) leaveSection(onReturnToContext);
      else exit();
    } else if (noteDrafts.current.size) {
      void confirm({
        title: 'Bỏ ghi chú chưa lưu?',
        message: 'Các ghi chú vừa sửa sẽ mất khi rời OSCE & Sổ tay.',
        accept: 'Bỏ ghi chú',
        cancel: 'Ở lại',
      }).then(ok => {
        if (!ok) return;
        noteDrafts.current.clear();
        exit();
      });
    } else exit();
    return 'handled';
  });
  function changeResults(nextQuery: string, nextFilter: string, nextOffset = 0) {
    if (query === nextQuery && filter === nextFilter && offset === nextOffset) return;
    // Loại phản hồi cũ ngay, không đợi hết thời gian debounce.
    autoSelectPendingRef.current = false;
    seq.current++;
    listSeq.current++;
    previousFocus.current = null;
    checkSelection.current = true;
    reportListError('');
    tell('');
    list(undefined);
    search(nextQuery);
    select(nextFilter);
    page(nextOffset);
  }
  function enterQuick() {
    seq.current++;
    listSeq.current++;
    previousFocus.current = null;
    tell('');
    showClassic(false);
  }
  function changeTab(value: boolean) {
    showClassic(true);
    if (showingQuick && value === osce) {
      seq.current++;
      tell('');
      return;
    }
    autoSelectPendingRef.current = !initialId;
    listSeq.current++;
    checkSelection.current = false;
    reportListError('');
    close();
    list(undefined);
    tab(value);
    page(0);
    select('');
    search('');
    scroll.current = 0;
  }
  const name = osce ? 'Lưu đồ OSCE' : 'Sổ tay';
  const normalizedReturnLabel = returnContextLabel
    ? returnContextLabel.startsWith('Quay lại')
      ? returnContextLabel
      : `Quay lại ${returnContextLabel}`
    : null;
  return (
    <div className="rs-root">
      <div className="rs-banner">
        <ShieldCheck size={20} aria-hidden="true" />
        <span>{banner}</span>
      </div>
      {normalizedReturnLabel && onReturnToContext && (
        <div className="rs-return-bar flex flex-none items-center border-b px-4 py-2">
          <button
            type="button"
            data-testid="resources-return-btn"
            className="ash-btn min-h-touch"
            data-variant="ghost"
            onClick={() => leaveSection(onReturnToContext)}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span>{normalizedReturnLabel}</span>
          </button>
        </div>
      )}
      {error && (
        <div role="alert">
          {error}{' '}
          <button type="button" className="ash-btn" data-variant="secondary" data-size="sm" onClick={showingQuick ? () => tell('') : close}>
            {showingQuick ? 'Đóng' : 'Về danh mục'}
          </button>
        </div>
      )}
      {draft ? (
        <Editor
          initial={draft}
          done={(id) => {
            edit(undefined);
            onDataChanged?.();
            void open(id);
          }}
          close={close}
        />
      ) : practice ? (
        <Practice initial={practice} close={close} open={(id) => void open(id)}
          onBack={() => void open(practice.itemId)} onDataChanged={onDataChanged} />
      ) : (
        <div className="rs-switches">
          <div className="rs-panel rs-tabs-bar" data-quick={hasQuick || undefined}>
            <RadioGroup className="rs-tabs" aria-label="Loại học liệu">
              {hasQuick && (
                <Radio checked={showingQuick} onClick={enterQuick}>
                  <Search size={16} aria-hidden="true" />
                  Tra nhanh
                </Radio>
              )}
              <Radio checked={!showingQuick && osce} onClick={() => changeTab(true)}>
                <GitBranch size={16} aria-hidden="true" />
                Lưu đồ OSCE
              </Radio>
              <Radio checked={!showingQuick && !osce} onClick={() => changeTab(false)}>
                <BookOpen size={16} aria-hidden="true" />
                Sổ tay
              </Radio>
            </RadioGroup>
            {checkingQuick ? null : showingQuick ? quick?.pausedRun && (
              <button type="button" className="ash-btn" data-variant="secondary" data-size="sm"
                onClick={() => void resume(quick.pausedRun!)}>
                Mở lại lượt OSCE
              </button>
            ) : <button
              type="button"
              className="ash-btn rs-create-btn"
              data-variant={!detail && !catalog?.active ? 'primary' : 'secondary'}
              data-size="sm"
              onClick={() => startEditing(create(osce ? 'osce' : 'formula'))}
            >
              <Plus size={16} aria-hidden="true" />
              {osce ? 'Tạo trạm' : 'Thêm mục'}
            </button>}
          </div>
          {checkingQuick && <InlineStatus busy busyLabel="Đang tải danh mục…" />}
          {showingQuick && quick ? (
            <QuickBrowser
              key={quickTarget?.seq}
              catalog={quick}
              position={quickPosition}
              onLibrary={openQuickLibrary}
              onChange={() => { seq.current++; tell(''); }}
              onOpenR1={(item) => void open(item.r1!.itemId, { fromQuick: item })}
            />
          ) : null}
          {/* Giữ cả giá trị trong bài tập và vị trí đọc khi ghé Tra nhanh. */}
          {(classicVisible || detail) && <Activity mode={showingQuick ? 'hidden' : 'visible'}>
          <div className={'rs-layout ' + (detail ? 'rs-detail' : '')}>
            <nav
              ref={menu}
              className="rs-panel rs-menu"
              aria-label="Danh mục học liệu"
              onScroll={(e) => (scroll.current = e.currentTarget.scrollTop)}
            >
              {catalog?.active && (
                <button
                  type="button"
                  className="ash-btn"
                  data-variant={!detail ? 'primary' : 'secondary'}
                  data-size="sm"
                  onClick={() => void resume(catalog.active!)}
                >
                  Mở lại lượt OSCE
                </button>
              )}
              <div className="rs-search-box">
                <Search size={16} aria-hidden="true" className="rs-search-icon" />
                <input
                  ref={searchField}
                  type="search"
                  className="rs-compact-ctl"
                  aria-label={`Tìm trong ${name}`}
                  placeholder={osce ? 'Tìm tên trạm, viết tắt...' : 'Tìm tên mục, công thức...'}
                  title={osce ? 'Tên trạm, viết tắt, chủ đề' : 'Thuốc, công thức, điểm'}
                  value={query}
                  onChange={(e) => changeResults(e.target.value, filter)}
                />
              </div>
              <RadioGroup className="rs-filter-chips" aria-label="Bộ lọc nhanh">
                {(osce
                  ? [
                      ['', 'Tất cả'],
                      ['builtin', 'Mẫu tích hợp'],
                      ['personal', 'Cá nhân'],
                      ['saved', 'Đã lưu'],
                      ['due', 'Đến hạn'],
                    ]
                  : [
                      ['', 'Tất cả'],
                      ['builtin', 'Mẫu tích hợp'],
                      ['personal', 'Cá nhân'],
                      ['saved', 'Đã lưu'],
                    ]
                ).map(([value, label]) => (
                  <Radio
                    key={value}
                    className="ash-chip rs-filter-chip"
                    data-size="sm"
                    data-filter-chip={value || 'all'}
                    checked={filter === value}
                    onClick={() => changeResults(query, value)}
                  >
                    {label}
                  </Radio>
                ))}
              </RadioGroup>
              {(query || filter) && (
                <button
                  type="button"
                  className="ash-btn rs-clear-filter-btn"
                  data-variant="ghost"
                  data-size="sm"
                  onClick={() => {
                    changeResults('', '');
                    searchField.current?.focus({ preventScroll: true });
                  }}
                >
                  Xóa bộ lọc
                </button>
              )}
              <div className="rs-menu-meta">
                {(() => {
                  const metaText = catalog
                    ? `${catalog.total} mục${catalog.pending > 0 ? ` · ${catalog.pending} chờ Drive` : ''}`
                    : null;
                  if (metaText) lastCatalogMetaRef.current = metaText;
                  return (
                    <small
                      className="rs-menu-count"
                      data-reserve={lastCatalogMetaRef.current}
                      aria-hidden={!catalog || undefined}
                    >
                      <span>{metaText ?? '\u00A0'}</span>
                    </small>
                  );
                })()}
                <select
                  aria-label="Lọc học liệu"
                  className="rs-compact-ctl rs-filter-select"
                  value={filter}
                  onChange={(e) => changeResults(query, e.target.value)}
                >
                  <option value="">Tất cả</option>
                  <option value="personal">Cá nhân</option>
                  <option value="builtin">Mẫu tích hợp</option>
                  <option value="saved">Đã lưu</option>
                  {osce && <option value="due">Đến hạn</option>}
                </select>
              </div>
              <div className="rs-catalog-stage">
                <InlineStatus
                  busy={!catalog && !listError}
                  busyLabel="Đang tải danh mục…"
                  error={listError || null}
                  errorFormatted
                  className="rs-catalog-busy-status"
                  action={
                    listError ? (
                      <button
                        type="button"
                        className="ash-btn"
                        data-variant="secondary"
                        data-size="sm"
                        onClick={() => {
                          reportListError('');
                          reload((x) => x + 1);
                        }}
                      >
                        Thử lại
                      </button>
                    ) : undefined
                  }
                />
                {!listError && !catalog && (
                  <div
                    className="rs-skeleton-list"
                    aria-hidden="true"
                    data-testid="resources-catalog-skeleton"
                  >
                    {[0, 1, 2, 3, 4, 5].map((row) => (
                      <div key={row} className="rs-skeleton-entry">
                        <span className="rs-skeleton-line rs-skeleton-title" />
                        <span className="rs-skeleton-line rs-skeleton-meta" />
                      </div>
                    ))}
                  </div>
                )}
                {catalog && (
                <>
                  {catalog.packErrors.map((reason) => (
                    <p role="alert" key={reason}>
                      {reason}
                    </p>
                  ))}
                  {(() => {
                    const titleCounts = new Map<string, number>();
                    for (const item of catalog.items) {
                      titleCounts.set(item.title, (titleCounts.get(item.title) ?? 0) + 1);
                    }
                    return catalog.items.map((v) => {
                      const duplicateTitle = (titleCounts.get(v.title) ?? 0) > 1;
                      const dueLabel = osce
                        ? v.due == null
                          ? null
                          : v.due <= Date.now()
                            ? 'Đến hạn'
                            : 'Ôn ' + date(v.due)
                        : null;
                      const metaParts = [
                        osce ? null : kinds[v.kind],
                        v.source || (v.builtin ? 'Mẫu tích hợp' : 'Cá nhân'),
                        v.saved ? 'Đã lưu' : null,
                        dueLabel,
                        v.last ? 'Lần cuối ' + date(v.last) : null,
                      ].filter(Boolean);
                      return (
                        <button
                          className="rs-entry"
                          aria-current={detail?.itemId === v.itemId}
                          key={v.itemId}
                          onClick={() => void open(v.itemId)}
                        >
                          <div className="rs-entry-body">
                            <span className="rs-entry-head">
                              <strong className="line-clamp-2">{v.title}</strong>
                              {(duplicateTitle || v.conflict) && (
                                <span className="rs-entry-code">{itemCode(v.itemId, catalog.items)}</span>
                              )}
                              {v.conflict && <span className="rs-conflict-pill">Cần so sánh</span>}
                            </span>
                            <small className="rs-entry-meta line-clamp-1">
                              {metaParts.join(' · ')}
                            </small>
                          </div>
                          <ChevronRight size={16} aria-hidden="true" className="rs-entry-chev" />
                        </button>
                      );
                    });
                  })()}
                  {!catalog.total && (
                    <p>
                      {filter === 'builtin'
                        ? 'Không tìm thấy mẫu tích hợp phù hợp.'
                        : filter || query
                          ? 'Không tìm thấy mục phù hợp.'
                          : 'Chưa có mục cá nhân. Hãy chuẩn bị nguồn trước khi biên soạn.'}
                    </p>
                  )}
                  {catalog.total > 50 && (
                    <div className="rs-row">
                      <button
                        type="button"
                        className="ash-btn"
                        data-variant="secondary"
                        data-size="sm"
                        disabled={!offset}
                        onClick={() => changeResults(query, filter, offset - 50)}
                      >
                        Trước
                      </button>
                      <button
                        type="button"
                        className="ash-btn"
                        data-variant="secondary"
                        data-size="sm"
                        disabled={offset + 50 >= catalog.total}
                        onClick={() => changeResults(query, filter, offset + 50)}
                      >
                        Sau
                      </button>
                    </div>
                  )}
                  {catalog.drafts.length > 0 && <h3>Nháp trên máy</h3>}
                  {catalog.drafts.map((v) => (
                    <div key={v.itemId} className="rs-row">
                      <button
                        type="button"
                        className="ash-btn"
                        data-variant="secondary"
                        data-size="sm"
                        onClick={() => void openDraft(v)}
                      >
                        {v.title || 'Chưa đặt tên'}
                      </button>
                      <button
                        type="button"
                        className="ash-btn"
                        data-variant="ghost"
                        data-size="sm"
                        onClick={async () => {
                          if (
                            await confirm({
                              title: 'Xóa vĩnh viễn bản nháp?',
                              message:
                                'Không thể khôi phục “' +
                                (v.title || 'Chưa đặt tên') +
                                '” sau khi xóa.',
                              accept: 'Xóa nháp',
                              cancel: 'Giữ nháp',
                            })
                          ) {
                            void runStoreWrite(
                              mountGen,
                              () => request('resource_discard', v),
                              () => live.current,
                            ).then(
                              (res) => {
                                if (res.executed && live.current && isStoreGenerationCurrent(mountGen)) {
                                  close();
                                }
                              },
                              (e) => {
                                if (live.current && isStoreGenerationCurrent(mountGen)) tell(message(e));
                              },
                            );
                          }
                        }}
                      >
                        Xóa nháp
                      </button>
                    </div>
                  ))}
                </>
              )}
              </div>
            </nav>
            {detail ? (
              <Article
                key={noteKey(detail)}
                detail={detail}
                osceViewMode={osceViewMode}
                onChangeOsceViewMode={changeOsceViewMode}
                noteDrafts={noteDrafts.current}
                noteState={noteStates.get(noteKey(detail))}
                showNoteBusy={noteAction.isBusyKey(detail.itemId)}
                saveNote={saveNote}
                edit={startEditing}
                openBook={openBook}
                refresh={refresh}
                close={close}
                run={train}
                mountGen={mountGen}
                onDataChanged={onDataChanged}
              />
            ) : (
              <section className="rs-intro rs-panel">
                {osce ? <GitBranch size={20} /> : <BookOpen size={20} />}
                <h2>{name}</h2>
                <p>
                  {osce
                    ? 'Chọn trạm để xem các nhánh hoặc tự kể lại từng bước. Bạn có thể xếp lịch ôn cho cả trạm.'
                    : 'Chọn công thức, thang điểm hoặc thẻ thuốc. Dữ liệu bài tập giả định chỉ giữ trong lần mở này.'}
                </p>
              </section>
            )}
          </div>
          </Activity>}
        </div>
      )}
    </div>
  );
}
