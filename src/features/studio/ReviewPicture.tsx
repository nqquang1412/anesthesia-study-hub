import { Expand, Minus, Plus, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useModal } from '../../lib/useModal';

export function fitImageWidth(w: number, h: number, width: number, height: number, zoom = 1) {
  if (Math.min(w, h, width, height) <= 0) return 0;
  return Math.min(width, height * w / h) * zoom;
}

interface PictureProps {
  url: string;
  alt: string;
  loaded: () => void;
  failed: () => void;
}

function Picture({ url, alt, loaded, failed, expand }: PictureProps & { expand?: () => void }) {
  const [zoom, setZoom] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);

  useLayoutEffect(() => {
    const box = viewport.current!;
    const img = image.current!;
    const fit = () => {
      const height = parseFloat(getComputedStyle(box).maxHeight) || box.clientHeight;
      // Dùng chiều rộng trước khi thanh cuộn xuất hiện để 4× luôn bằng bốn lần mức vừa khung.
      const width = fitImageWidth(img.naturalWidth, img.naturalHeight, box.getBoundingClientRect().width, height, zoom);
      if (!width) return;
      const centerX = (box.scrollLeft + box.clientWidth / 2) / box.scrollWidth;
      const centerY = (box.scrollTop + box.clientHeight / 2) / box.scrollHeight;
      img.style.width = width + 'px';
      box.scrollLeft = zoom === 1 ? 0 : centerX * box.scrollWidth - box.clientWidth / 2;
      box.scrollTop = zoom === 1 ? 0 : centerY * box.scrollHeight - box.clientHeight / 2;
    };
    fit();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    observer?.observe(box);
    img.addEventListener('load', fit);
    window.addEventListener('resize', fit);
    return () => {
      observer?.disconnect();
      img.removeEventListener('load', fit);
      window.removeEventListener('resize', fit);
    };
  }, [url, zoom]);

  return (
    <div className="oc-picture">
      <div ref={viewport} className="oc-scroll" tabIndex={zoom > 1 ? 0 : undefined}
        role="region" aria-label="Vùng xem ảnh">
        <img ref={image} key={url} src={url} alt={alt} draggable={false} onLoad={loaded} onError={failed} />
      </div>
      <div className="oc-zoom" role="group" aria-label="Kích thước ảnh">
        <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="icon" disabled={zoom <= 1}
          onClick={() => setZoom(zoom - 0.5)} aria-label="Thu nhỏ"><Minus size={16} aria-hidden="true" /></button>
        <button type="button" className="ash-btn min-h-touch" data-variant="ghost" aria-label={`Vừa khung · ${zoom * 100}%`}
          title="Vừa khung" onClick={() => setZoom(1)}>
          <span className="num" aria-live="polite">{zoom * 100}%</span>
        </button>
        <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="icon" disabled={zoom >= 4}
          onClick={() => setZoom(zoom + 0.5)} aria-label="Phóng to"><Plus size={16} aria-hidden="true" /></button>
        {expand && <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="icon" aria-label="Xem ảnh toàn khung"
          onClick={expand}><Expand size={16} aria-hidden="true" /></button>}
      </div>
    </div>
  );
}

export function ReviewPicture(props: PictureProps) {
  const [expanded, setExpanded] = useState(false);
  const panel = useModal(expanded);
  return (
    <>
      <Picture {...props} expand={() => setExpanded(true)} />
      {expanded && (
        <dialog ref={panel} className="oc-full" aria-label="Xem ảnh toàn khung"
          onCancel={event => { event.preventDefault(); setExpanded(false); }}>
          <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-initial-focus
            onClick={() => setExpanded(false)}><X size={16} aria-hidden="true" /> Đóng ảnh</button>
          <Picture {...props} />
        </dialog>
      )}
    </>
  );
}
