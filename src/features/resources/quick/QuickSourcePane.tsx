import { ArrowLeft, Library, Maximize2, Minimize2, X } from 'lucide-react';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useBackLayer } from '../../../app/backStack';
import { useLargeTextZoom, useViewportHeight, useViewportWidth } from '../../../app/layout';
import { useModal } from '../../../app/useModal';
import { PdfReaderPane, type PdfEvidenceHandle } from '../../library/PdfReaderPane';
import type { LibraryJumpTarget } from '../../library/LibraryView';
import { banner } from '../model';
import { type SourceSelection, useQuickPreview } from './useQuickPreview';
import './quick-source.css';

type Props = {
  selection: SourceSelection;
  onClose: () => void;
  fullScreen?: boolean;
  onLibrary?: (target?: LibraryJumpTarget) => void;
};

function language(code: 'vi' | 'en') {
  return code === 'vi' ? 'Bản tiếng Việt' : 'Bản tiếng Anh';
}

export function QuickSourcePane({ selection, onClose, fullScreen, onLibrary }: Props) {
  const width = useViewportWidth();
  const height = useViewportHeight();
  const large = useLargeTextZoom();
  const narrow = fullScreen ?? (width < 600 || height < 480 || large);
  const [expanded, setExpanded] = useState(false);
  const modal = narrow || expanded;
  const [page, setPage] = useState<number>();
  const reader = useRef<PdfEvidenceHandle>(null);
  const { state, slow, select, switchPage, label } = useQuickPreview(selection);
  const reading = 'reading' in state ? state.reading : undefined;
  const ready = state.kind === 'ready' ? state.reading : undefined;
  const close = () => {
    onClose();
    queueMicrotask(() => {
      // QuickBrowser có thể đã trả tiêu điểm về tiêu đề khi nhóm chứa nút đã thu gọn.
      if (document.activeElement !== document.body) return;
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

  const alternatives = selection.labels?.filter(p =>
    p.editionId !== label?.editionId || p.number !== label.number);
  const index = page ?? ready?.page.pageIndex ?? 0;
  const printed = ready && index === ready.page.pageIndex && ready.page.printedLabel;
  return (
    <dialog ref={dialog} aria-label="Đọc nguồn PDF"
      className={`quick-source ${modal ? 'is-full' : 'is-docked'}`}>
      {modal && <div className="rs-banner">{banner}</div>}
      <header>
        {modal && (
          <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-initial-focus onClick={dismiss}>
            <ArrowLeft size={20} aria-hidden="true" />Quay lại
          </button>
        )}
        <div className="quick-heading" tabIndex={-1}>
          <strong>{ready?.match.title ?? selection.label}</strong>
          {ready && <span role="status" aria-atomic="true">
            {language(ready.match.language)} · Trang PDF {index + 1}
            {printed && ` · Trang in ${printed}`}
          </span>}
          {modal && ready && <span>{selection.label}</span>}
          {ready?.page.translationNote && index === ready.page.pageIndex && <span>{ready.page.translationNote}</span>}
          {!ready && label && <span>{language(label.language)} · Trang PDF {label.number}</span>}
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
      {(!!alternatives?.length || (onLibrary && ready)) && (
        <div className="quick-actions">
          {alternatives?.map(p => (
            <button className="ash-btn min-h-touch" data-variant="ghost" type="button"
              key={JSON.stringify([p.editionId, p.number])}
              onClick={() => {
                dialog.current?.querySelector<HTMLElement>('.quick-heading')?.focus();
                switchPage(p);
              }}>
              {p.language === 'vi' ? 'Bản Việt' : 'Bản Anh'}
              {selection.labels?.some(l => l.language === p.language && l.editionId !== p.editionId)
                && ' ' + p.edition} · {p.number}
            </button>
          ))}
          {onLibrary && ready && (
            <button type="button" className="ash-btn min-h-touch" data-variant="ghost" onClick={() => {
              const position = reader.current?.sourcePosition?.();
              if (position) onLibrary({ bookId: ready.match.bookId, ...position, highlightId: null });
            }}>
              <Library size={16} aria-hidden="true" />Mở trong Thư viện
            </button>
          )}
        </div>
      )}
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
            {onLibrary && (
              <button type="button" className="ash-btn min-h-touch" data-variant="primary" onClick={() => onLibrary()}>
                Đến Thư viện
              </button>
            )}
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
