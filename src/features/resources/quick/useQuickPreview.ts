import { useLayoutEffect, useRef, useState } from 'react';
import { subscribeStoreGeneration } from '../../../lib/storeGeneration';
import { ashApi, type NormalizedRect } from '../../../lib/tauriApi';
import { previewSource, type PageLabel, type QuickMatch, type QuickPage, type QuickPreview } from './model';

export type SourceSelection = {
  itemId: string;
  revisionId: string;
  rowId: string;
  anchorId: string;
  jumpSeq: number;
  label: string;
  triggerId: string;
  fallbackId?: string;
  labels?: PageLabel[];
  page?: PageLabel;
};

type Verified = Extract<QuickMatch, { status: 'verified' }>;
type Option = { match: Verified; page: QuickPage };
type Reading = Option & { document: QuickPreview; jumpSeq: number };
type State =
  | { kind: 'loading'; reading?: Reading }
  | { kind: 'error'; message: string }
  | { kind: 'choose'; options: Option[] }
  | { kind: 'ready'; reading: Reading };

const invalid = 'Không xác minh được trang trong bản PDF này.';
const noPage = 'Chưa có mốc trang cho nguồn này.';

function unavailable(results: QuickMatch[]) {
  if (!results.length) return noPage;
  if (results.some(r => r.status === 'differentEdition' || r.status === 'digestMismatch'
      || r.status === 'pageCountMismatch')) return 'Khác bản PDF. Số trang có thể khác.';
  if (results.every(r => r.status === 'notInLibrary' || r.status === 'missingFile')) {
    return 'Chưa có bản này trong Thư viện.';
  }
  return invalid;
}

function validRect({ x, y, w, h }: NormalizedRect) {
  return [x, y, w, h].every(Number.isFinite)
    && x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 1 && y + h <= 1;
}

function resolve(
  results: QuickMatch[], generation: number, document: QuickPreview | undefined,
  choice: Option | undefined, jumpSeq: number, label?: PageLabel,
): State {
  const options = results.flatMap(match => match.status === 'verified'
    ? match.pages.filter(page => !label || (match.editionId === label.editionId &&
        match.language === label.language && page.pdfPage === label.number))
      .map(page => ({ match, page })) : []);
  if (!options.length) {
    return { kind: 'error', message: results.some(r => r.status === 'verified') ? invalid : unavailable(results) };
  }
  if (!choice && options.length > 1) return { kind: 'choose', options };
  const option = choice ? options.find(({ match, page }) =>
    match.editionId === choice.match.editionId && match.bookId === choice.match.bookId
    && page.pdfPage === choice.page.pdfPage) : options[0];
  if (!option || !document) return { kind: 'error', message: invalid };
  const { match, page } = option;
  if (document.storeGeneration !== generation || document.bookId !== match.bookId
    || document.fileSha256 !== match.fileSha256 || document.pageCount !== match.pageCount
    || !Number.isInteger(page.pageIndex) || page.pageIndex < 0 || page.pageIndex >= match.pageCount
    || page.pdfPage !== page.pageIndex + 1) return { kind: 'error', message: invalid };
  const checked = page.rects.every(validRect) ? page : { ...page, rects: [] };
  return { kind: 'ready', reading: { match, page: checked, document, jumpSeq } };
}

function release(document?: QuickPreview) {
  if (document) void ashApi.libraryCloseBook(document.handleId).catch(() => {});
}

export function useQuickPreview(selection: SourceSelection) {
  const { itemId, revisionId, anchorId, rowId, jumpSeq } = selection;
  const key = JSON.stringify([itemId, revisionId, rowId, anchorId, jumpSeq]);
  const [request, setRequest] = useState<{ key: string; choice?: Option; label?: PageLabel }>();
  const label = request?.key === key ? request.label : selection.page;
  const choice = request?.key === key ? request.choice : undefined;
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [slow, setSlow] = useState(false);
  const current = useRef<QuickPreview | undefined>(undefined);

  useLayoutEffect(() => () => {
    release(current.current);
    current.current = undefined;
  }, []);

  useLayoutEffect(() => {
    let live = true;
    setSlow(false);
    setState(previous => ({
      kind: 'loading', reading: 'reading' in previous ? previous.reading : undefined,
    }));
    const timer = window.setTimeout(() => setSlow(true), 140);
    const finish = (next: State) => {
      window.clearTimeout(timer);
      const keep = next.kind === 'ready' ? next.reading.document : undefined;
      if (current.current !== keep) release(current.current);
      current.current = keep;
      setState(next);
    };
    const unsubscribe = subscribeStoreGeneration(() => {
      live = false;
      finish({ kind: 'error', message: 'Kho dữ liệu đã thay đổi.' });
    });
    void Promise.resolve().then(async () => {
      if (!live) return;
      try {
        const { results, preview, storeGeneration } = await previewSource(
          { itemId, revisionId }, anchorId, choice?.match ?? label, current.current,
        );
        // Chỉ đóng handle mới của lượt trả muộn, kể cả khi đã quay lại cùng UUID sách.
        if (!live) return release(preview);
        const next = resolve(results, storeGeneration, preview ?? current.current, choice, jumpSeq, label);
        if (next.kind !== 'ready') release(preview);
        finish(next);
      } catch {
        if (live) finish({ kind: 'error', message: invalid });
      }
    });
    return () => {
      live = false;
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [key, itemId, revisionId, anchorId, jumpSeq, choice, request, label]);

  return {
    state, slow, label,
    select: (choice?: Option) => setRequest({ key, label, choice }),
    switchPage: (page: PageLabel) => setRequest({ key, label: page }),
  };
}
