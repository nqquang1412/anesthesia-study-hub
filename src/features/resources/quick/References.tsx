import { createContext, Fragment, useContext, useMemo, type KeyboardEvent, type ReactNode } from 'react';
import { shouldIgnoreGlobalShortcut } from '../../../lib/keyboard';
import { inlineText } from './inlineText';
import type { Cited, PageLabel, QuickDetail } from './model';
import type { SourceSelection } from './useQuickPreview';
import './references.css';

type Anchor = QuickDetail['anchors'][number];

export type ReferenceProps = {
  item: QuickDetail;
  active?: string;
  onSelect: (source: Omit<SourceSelection, 'jumpSeq'>) => void;
};

const ReferenceContext = createContext<(ReferenceProps & {
  book: (id?: string) => string | undefined;
  anchors: Map<string, Anchor>;
}) | null>(null);

export function ReferenceProvider({ item, children, active, onSelect }: ReferenceProps & { children: ReactNode }) {
  const index = useMemo(() => {
    const names = new Map(item.sources.map(s => [
      s.sourceId, [s.title, s.edition !== s.title && s.edition].filter(Boolean).join(' '),
    ]));
    return {
      book: (id?: string) => id ? names.get(id) : undefined,
      anchors: new Map(item.anchors.map(a => [a.anchorId, a])),
    };
  }, [item]);
  return <ReferenceContext.Provider value={{ ...index, item, active, onSelect }}>{children}</ReferenceContext.Provider>;
}

export function useBookName() {
  return useContext(ReferenceContext)!.book;
}

function move(event: KeyboardEvent<HTMLButtonElement>) {
  const button = event.currentTarget;
  if (event.target !== button || document.activeElement !== button || event.repeat ||
      event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
      shouldIgnoreGlobalShortcut(event.nativeEvent, button, false)) return;
  if (event.key === 'Tab' && button.hasAttribute('aria-current')) {
    const pane = button.closest('.quick-layout')?.querySelector('.quick-source.is-docked');
    const target = pane?.querySelector<HTMLElement>('.quick-document:not([inert]) .ash-paper-surface')
      ?? pane?.querySelector<HTMLElement>('button');
    if (target) {
      event.preventDefault();
      target.focus();
    }
    return;
  }
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!step) return;
  const buttons = Array.from(button.closest('article')!.querySelectorAll<HTMLButtonElement>('.quick-ref button'))
    .filter(b => !b.closest('details:not([open])'));
  const next = buttons[buttons.indexOf(button) + step];
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

type Props = { ids: string[]; rowId: string; context: string; inColumn?: boolean };

// Chỉ dùng chung nhãn cho các mốc liền nhau có đúng một trang cùng bản.
// Mỗi mốc vẫn mở đoạn và bản dịch riêng, theo đúng thứ tự biên tập.
function groupPages(ids: string[], anchors: Map<string, Anchor>) {
  const groups: { targets: Anchor[]; pages: PageLabel[] }[] = [];
  for (const id of new Set(ids)) {
    const anchor = anchors.get(id);
    if (!anchor) continue;
    const labels = anchor.labels ?? [];
    const primary = labels.some(l => l.language === 'vi') ? 'vi' : 'en';
    const pages = labels.filter(l => l.language === primary);
    const last = groups.at(-1);
    if (pages.length === 1 && last?.pages.length === 1 && last.targets[0].sourceId === anchor.sourceId &&
        last.pages[0].editionId === pages[0].editionId && last.pages[0].language === primary &&
        last.pages[0].number === pages[0].number) {
      last.targets.push(anchor);
    } else {
      groups.push({ targets: [anchor], pages });
    }
  }
  return groups;
}

export function References({ ids, rowId, context, inColumn }: Props) {
  const { anchors, book, item, active, onSelect } = useContext(ReferenceContext)!;
  const { itemId, revisionId } = item;
  const section = [item.title, context].filter(Boolean).join(' · ');
  return (
    <small className="quick-ref">
      {groupPages(ids, anchors).map(({ targets, pages }) => {
        const anchor = targets[0];
        const title = book(anchor.sourceId);
        if (!pages.length) return (
          <span key={anchor.anchorId} data-anchor={anchor.anchorId} className="quick-ref-location">{!inColumn && title + ' '}{anchor.location}</span>
        );
        const grouped = targets.length > 1;
        return (
          <Fragment key={anchor.anchorId}>
            {grouped && <span className="quick-ref-shared">
              {!inColumn && title + ' · '}{pages[0].language === 'en' && 'Anh '}tr. {pages[0].number} · Đoạn
            </span>}
            {targets.map(({ anchorId, labels }, index) => pages.map(page => {
              const key = JSON.stringify([itemId, revisionId, rowId, anchorId, page.editionId, page.number]);
              const triggerId = 'quick-ref-' + encodeURIComponent(key);
              const edition = pages.some(p => p.editionId !== page.editionId) && page.edition;
              const segment = grouped ? 'Đoạn ' + (index + 1) : '';
              const label = [section, title, segment].filter(Boolean).join(' · ');
              const caption = [!inColumn && title, edition, page.language === 'en' && 'Anh'].filter(Boolean).join(' ');
              const prefix = !grouped && caption ? caption + ' ' : '';
              const number = grouped ? index + 1 : page.number;
              const name = prefix + number + ' · ' + (grouped || inColumn ? label : section);
              return (
                <button type="button" key={key} id={triggerId} data-anchor={anchorId} className="ash-btn min-h-touch"
                  data-segment={grouped ? index + 1 : undefined} data-variant="ghost" aria-current={active === triggerId || undefined}
                  aria-label={name + '. Mở ' + (page.language === 'en' ? 'bản Anh' : 'bản Việt')
                    + ' trang PDF ' + page.number}
                  onKeyDown={move} onClick={() => onSelect({
                    itemId, revisionId, rowId, anchorId, label, triggerId, labels, page,
                    fallbackId: 'quick-title',
                  })}>
                  {prefix}<span>{number}</span>
                </button>
              );
            }))}
          </Fragment>
        );
      })}
    </small>
  );
}

export function Notes({ notes, rowId }: { notes: Cited[]; rowId: string }) {
  return notes.map((note, index) => (
    <p className="quick-note" key={index}>
      {inlineText(note.value)} <References ids={note.anchorIds} rowId={rowId + ':note:' + index} context={note.value} />
    </p>
  ));
}
