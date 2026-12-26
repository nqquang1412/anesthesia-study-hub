import { createContext, useContext, useMemo, type KeyboardEvent, type ReactNode } from 'react';
import { shouldIgnoreGlobalShortcut } from '../../../lib/keyboard';
import { inlineText } from './inlineText';
import type { Cited, QuickDetail } from './model';
import type { SourceSelection } from './useQuickPreview';

export type ReferenceProps = {
  item: QuickDetail;
  active?: string;
  onSelect: (source: Omit<SourceSelection, 'jumpSeq'>) => void;
};

const ReferenceContext = createContext<(ReferenceProps & {
  book: (id?: string) => string | undefined;
  anchors: Map<string, QuickDetail['anchors'][number]>;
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

export function References({ ids, rowId, context, inColumn }: Props) {
  const { anchors, book, item, active, onSelect } = useContext(ReferenceContext)!;
  const { itemId, revisionId } = item;
  return (
    <small className="quick-ref">
      {Array.from(new Set(ids), id => {
        const anchor = anchors.get(id);
        if (!anchor) return null;
        const title = book(anchor.sourceId);
        const labels = anchor.labels ?? [];
        if (!labels.length) return (
          <span key={id}>{!inColumn && title + ' '}{inlineText(anchor.location)}</span>
        );
        // Không gom theo location. Cùng nhãn và cùng trang vẫn có thể trỏ đến hai dòng khác nhau.
        const primary = labels.some(l => l.language === 'vi') ? 'vi' : 'en';
        const pages = labels.filter(l => l.language === primary);
        return pages.map(page => {
          const key = JSON.stringify([itemId, revisionId, rowId, id, page.editionId, page.number]);
          const triggerId = 'quick-ref-' + encodeURIComponent(key);
          const edition = pages.some(p => p.editionId !== page.editionId) ? page.edition + ' ' : '';
          const label = [item.title, context, title].filter(Boolean).join(' · ');
          return (
            <button type="button" key={key} id={triggerId} data-anchor={id} className="ash-btn min-h-touch"
              data-variant="ghost" aria-current={active === triggerId || undefined}
              aria-label={label + '. Mở ' + edition + (primary === 'en' ? 'bản Anh' : 'bản Việt')
                + ' trang PDF ' + page.number}
              onKeyDown={move} onClick={() => onSelect({
                itemId, revisionId, rowId, anchorId: id, label, triggerId, labels, page,
                fallbackId: 'quick-title',
              })}>
              {!inColumn && title + ' '}{edition}{primary === 'en' && 'Anh '}<span>{page.number}</span>
            </button>
          );
        });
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
