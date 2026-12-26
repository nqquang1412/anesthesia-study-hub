import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { inlineText } from './inlineText';
import type { Cited, QuickDetail } from './model';

type Anchor = QuickDetail['anchors'][number];

function references({ anchors, sources, content }: QuickDetail) {
  const names = new Map(sources.map(s => [s.sourceId, [s.title, s.edition].filter(Boolean).join(' ')]));
  const byId = new Map(anchors.map(a => [a.anchorId, a]));
  const key = (a: Anchor) => JSON.stringify([a.sourceId, a.location]);

  function locations(ids: string[], covered: string[] = []) {
    const seen = new Set<string>();
    const unique: Anchor[] = [];
    for (const id of [...covered, ...ids]) {
      const a = byId.get(id);
      if (!a || seen.has(key(a))) continue;
      seen.add(key(a));
      if (!covered.includes(id)) unique.push(a);
    }
    return unique;
  }

  // Số trong ngoặc vuông trỏ đến nguồn cuối bài, không phải số trang PDF.
  const notes = content.kind === 'flowchart' ? locations(content.nodes.map(n => n.source))
    : locations(anchors.map(a => a.anchorId)).filter(a => a.location.length > 10);
  const indices = new Map(notes.map((a, index) => [key(a), index + 1]));
  return {
    book: (id?: string) => id ? names.get(id) : undefined,
    locations, notes, index: (a: Anchor) => indices.get(key(a)),
    single: content.kind === 'flowchart' && notes.length === 1,
  };
}

const ReferenceContext = createContext<ReturnType<typeof references> | null>(null);

export function ReferenceProvider({ item, children }: { item: QuickDetail; children: ReactNode }) {
  const value = useMemo(() => references(item), [item]);
  return <ReferenceContext.Provider value={value}>{children}</ReferenceContext.Provider>;
}

export function useBookName() {
  return useContext(ReferenceContext)!.book;
}

export function Endnotes() {
  const { notes, book, single } = useContext(ReferenceContext)!;
  if (single) return <p>{inlineText(notes[0].location)}</p>;
  return notes.map((a, i) => (
    <p className="quick-note" key={a.anchorId}>[{i + 1}] {book(a.sourceId)} · {inlineText(a.location)}</p>
  ));
}

export function References({ ids, inColumn, covered }: { ids: string[]; inColumn?: boolean; covered?: string[] }) {
  const { locations, index, single, book } = useContext(ReferenceContext)!;
  const unique = locations(ids, covered);
  if (!unique.length || single) return null;
  return (
    <small className="quick-ref">
      {unique.map(a => {
        const n = index(a);
        if (n) return <span key={a.anchorId}>[{n}]</span>;
        return <span key={a.anchorId}>{!inColumn && book(a.sourceId) + ' '}{inlineText(a.location)}</span>;
      })}
    </small>
  );
}

export function Notes({ notes, covered }: { notes: Cited[]; covered?: string[] }) {
  return notes.map((note, index) => (
    <p className="quick-note" key={index}>{inlineText(note.value)} <References ids={note.anchorIds} covered={covered} /></p>
  ));
}
