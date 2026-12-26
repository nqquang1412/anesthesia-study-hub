import { ArrowLeft, Maximize2, Minimize2, X } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useBackLayer } from '../../../app/backStack';
import { useLargeTextZoom, useViewportHeight, useViewportWidth } from '../../../app/layout';
import { useModal } from '../../../app/useModal';
import { PdfReaderPane, type PdfEvidenceHandle } from '../../library/PdfReaderPane';
import { banner } from '../model';
import { type SourceSelection, useQuickPreview } from './useQuickPreview';
import './quick-source.css';

type Props = {
  selection: SourceSelection;
  onClose: () => void;
  fullScreen?: boolean;
};

function language(code: 'vi' | 'en') {
  return code === 'vi' ? 'Bản tiếng Việt' : 'Bản tiếng Anh';
}

export function QuickSourcePane({ selection, onClose, fullScreen }: Props) {
  const width = useViewportWidth();
  const height = useViewportHeight();
  const large = useLargeTextZoom();
  const narrow = fullScreen ?? (width < 600 || height < 480 || large);
  const [expanded, setExpanded] = useState(false);
  const modal = narrow || expanded;
  const [page, setPage] = useState<number>();
  const reader = useRef<PdfEvidenceHandle>(null);
  const { state, slow, select } = useQuickPreview(selection);
  const reading = 'reading' in state ? state.reading : undefined;
  const ready = state.kind === 'ready' ? state.reading : undefined;
  const close = () => {
    onClose();
    queueMicrotask(() => {
      const trigger = document.getElementById(selection.triggerId);
      const fallback = selection.fallbackId ? document.getElementById(selection.fallbackId) : null;
      (trigger ?? fallback)?.focus({ preventScroll: true });
    });
  };
  const back = useRef<() => void>(() => {});
  back.current = () => {
    if (reader.current?.dismissActiveLayer?.()) return;
    if (expanded && !narrow) setExpanded(false);
    else close();
  };
  const dismiss = useCallback(() => back.current(), []);
  const dialog = useModal(modal, dismiss);
  useBackLayer(!modal, () => {
    dismiss();
    return 'handled';
  });
  useLayoutEffect(() => {
    const panel = dialog.current;
    if (!panel || modal) return;
    panel.open = true;
    return () => { panel.open = false; };
  }, [dialog, modal]);
  useLayoutEffect(() => {
    if (state.kind === 'loading') {
      reader.current?.dismissSearch();
      setPage(undefined);
    }
  }, [state.kind]);

  const index = page ?? ready?.page.pageIndex ?? 0;
  const printed = ready && index === ready.page.pageIndex && ready.page.printedLabel;
  return (
    <dialog ref={dialog} aria-label="Đọc nguồn PDF"
      className={`quick-source ${modal ? 'is-full' : 'is-docked'}`}>
      {modal && <div className="rs-banner">{banner}</div>}
      <header>
        {modal && (
          <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-initial-focus onClick={close}>
            <ArrowLeft size={20} aria-hidden="true" />Quay lại
          </button>
        )}
        <div className="quick-heading">
          <strong>{ready?.match.title ?? selection.label}</strong>
          {ready && <span role="status" aria-atomic="true">
            {language(ready.match.language)} · Trang PDF {index + 1}
            {printed && ` · Trang in ${printed}`}
          </span>}
          {modal && ready && <span>{selection.label}</span>}
        </div>
        {!narrow && (
          <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="icon"
            aria-label={expanded ? 'Thu về khung bên cạnh' : 'Đọc toàn màn hình'}
            onClick={() => setExpanded(!expanded)}>
            {expanded ? <Minimize2 size={20} aria-hidden="true" /> : <Maximize2 size={20} aria-hidden="true" />}
          </button>
        )}
        {!modal && (
          <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="icon"
            aria-label="Đóng khung đọc" onClick={close}>
            <X size={20} aria-hidden="true" />
          </button>
        )}
      </header>
      <div className="quick-pages">
        {reading && (
          <div className="quick-document" inert={!ready} aria-hidden={!ready || undefined}>
            <PdfReaderPane key={reading.document.handleId} compact readOnly evidenceToolbar evidenceRef={reader}
              book={{
                id: reading.document.handleId, title: reading.match.title,
                pageCount: reading.document.pageCount, preview: reading.document,
              }}
              jumpToPage={reading.page.pageIndex} jumpSeq={reading.jumpSeq} matchRects={reading.page.rects}
              activeHighlightId={null} onCurrentPageChange={setPage} />
          </div>
        )}
        {state.kind === 'loading' && slow && <p role="status">Đang kiểm tra sách…</p>}
        {state.kind === 'error' && (
          <div className="quick-options">
            <p role="status">{state.message}</p>
            <button type="button" className="ash-btn min-h-touch" data-variant="secondary" onClick={() => select()}>
              Thử lại
            </button>
          </div>
        )}
        {state.kind === 'choose' && (
          <div className="quick-options">
            <p role="status">Chọn trang cần đọc</p>
            {state.options.map(option => {
              const { match, page } = option;
              return (
                <button type="button" className="ash-btn min-h-touch" data-variant="secondary"
                  key={`${match.editionId}:${match.bookId}:${page.pdfPage}`} onClick={() => select(option)}>
                  {match.title} · {match.edition} · {language(match.language)} · PDF {page.pdfPage}
                  {state.options.some(other => other.match.editionId === match.editionId
                    && other.match.bookId !== match.bookId) && ` · ${match.bookId.slice(0, 8)}`}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </dialog>
  );
}
