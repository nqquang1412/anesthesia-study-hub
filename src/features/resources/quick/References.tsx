import { createContext, useContext } from 'react';
import type { Cited, QuickDetail } from './model';

export const ReferenceContext = createContext<Pick<QuickDetail, 'sources' | 'anchors'>>({ sources: [], anchors: [] });

export function useBookName() {
  const { sources } = useContext(ReferenceContext);
  return (id?: string) => {
    const source = sources.find(s => s.sourceId === id);
    return source && [source.title, source.edition].filter(Boolean).join(' ');
  };
}

// Chỉ hiển thị vị trí đã biên tập. Không suy ra trang PDF từ chuỗi trích dẫn.
export function References({ ids, inColumn }: { ids: string[]; inColumn?: boolean }) {
  const { anchors } = useContext(ReferenceContext);
  const book = useBookName();
  return (
    <small className="quick-ref">
      {ids.map(id => {
        const anchor = anchors.find(a => a.anchorId === id);
        return anchor && (
          <span key={id}>
            <span className={inColumn ? 'sr-only' : undefined}>{book(anchor.sourceId)} </span>
            {anchor.location}
          </span>
        );
      })}
    </small>
  );
}

export function Notes({ notes }: { notes: Cited[] }) {
  return notes.map((note, index) => (
    <p className="quick-note" key={index}>{note.value} <References ids={note.anchorIds} /></p>
  ));
}
