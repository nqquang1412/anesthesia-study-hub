import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BookOpenText, X } from 'lucide-react';
import { References, useBookName } from './References';
import type { QuickDetail } from './model';

type Reading = {
  selected?: string;
  select: (key?: string) => void;
  item?: QuickDetail;
  preview: boolean;
  rail: HTMLDivElement | null;
};

const Context = createContext<Reading | null>(null);

export function ReadingFrame({ item, selected, select, preview, wide, kind, children }:
  Omit<Reading, 'rail'> & { wide: boolean; kind: QuickDetail['kind']; children: ReactNode }) {
  const [rail, setRail] = useState<HTMLDivElement | null>(null);
  return (
    <Context.Provider value={{ item, selected, select, preview, rail: wide ? rail : null }}>
      <div className="quick-frame" data-kind={kind}>
        <div className="quick-body" data-kind={kind}>{children}</div>
        <div className="quick-rail" ref={setRail} hidden={preview} />
      </div>
    </Context.Provider>
  );
}

// Vẫn giữ một bản duy nhất của ví dụ khi người đọc đang xem chi tiết khác.
export function Examples({ children }: { children: ReactNode }) {
  const state = useContext(Context);
  const rail = state?.rail && !state.selected && !state.preview ? state.rail : null;
  const focused = useRef('');
  useLayoutEffect(() => {
    if (state?.preview) focused.current = '';
    if (focused.current && document.activeElement === document.body) {
      document.getElementById(focused.current)?.focus();
    }
  }, [rail, state?.preview]);
  const section = (
    <section className={rail ? 'quick-examples quick-explanation' : 'quick-examples'}
      onFocusCapture={e => { focused.current = e.target.id; }}
      onBlurCapture={e => { if (e.relatedTarget) focused.current = ''; }}>
      {children}
    </section>
  );
  return rail ? createPortal(section, rail) : section;
}

export const detailId = (id: string) => 'quick-detail-' + encodeURIComponent(id);

export function Explanation({ id, title, ids, children }: {
  id: string; title: string; ids: string[]; children?: ReactNode;
}) {
  const state = useContext(Context);
  const book = useBookName();
  const heading = useRef<HTMLHeadingElement>(null);
  const requested = useRef(false);
  const focused = useRef<string | undefined>(undefined);
  const open = state?.selected === id;
  useLayoutEffect(() => {
    if (!open || state?.preview) {
      focused.current = undefined;
      return;
    }
    if (open && requested.current) {
      requested.current = false;
      heading.current?.focus();
    } else if (focused.current && document.activeElement === document.body) {
      document.getElementById(focused.current)?.focus();
    }
  }, [open, state?.rail, state?.preview]);
  if (!state?.item) return null;
  const { item, preview, rail, select } = state;
  const anchors = open ? Array.from(new Set(ids)).flatMap(id =>
    item.anchors.filter(a => a.anchorId === id)) : [];
  if (!children && !(open ? anchors.length : item.anchors.some(a => ids.includes(a.anchorId)))) return null;
  const trigger = detailId(id);
  const panel = open && !preview && (
    <aside className="quick-explanation" id={trigger + '-panel'} aria-labelledby={trigger + '-heading'}
      onFocusCapture={e => { focused.current = e.target.id; }}
      onBlurCapture={e => { if (e.relatedTarget) focused.current = undefined; }}>
      <div className="quick-explanation-title">
        <h3 id={trigger + '-heading'} ref={heading} tabIndex={-1}>{title}</h3>
        <button type="button" id={trigger + '-close'} aria-label="Đóng chi tiết" className="ash-btn" data-variant="ghost"
          onClick={() => select()}><X size={20} aria-hidden="true" /></button>
      </div>
      {children}
      {anchors.map((a, index) => (
        <div className="quick-origin" key={a.anchorId}>
          <strong>{anchors.length > 1 && 'Vị trí ' + (index + 1) + ' · '}{book(a.sourceId)}</strong>
          {a.labels?.length ? <>
            <span>{a.location}</span>
            <References ids={[a.anchorId]} context={title + ' · Vị trí ' + (index + 1)} inColumn rowId={'detail:' + id + ':' + a.anchorId} />
          </> : <span>{a.location}</span>}
        </div>
      ))}
    </aside>
  );
  return (
    <>
      <button type="button" className="ash-btn quick-explain" data-variant="ghost"
        id={trigger} disabled={preview} aria-expanded={open && !preview} aria-controls={panel ? trigger + '-panel' : undefined}
        aria-label={'Chi tiết · ' + title} title={'Chi tiết · ' + title}
        onClick={() => {
          requested.current = !open;
          select(open ? undefined : id);
        }}>
        <BookOpenText size={16} aria-hidden="true" /><span>Chi tiết</span>
      </button>
      {rail && panel ? createPortal(panel, rail) : panel}
    </>
  );
}
