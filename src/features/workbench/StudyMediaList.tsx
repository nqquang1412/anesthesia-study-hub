import './workbenchControls.css';
import { Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useModal } from '../../app/useModal';
import { buildSvgMediaUrl } from '../../lib/protocol';
import { safeBuildSvgUrl } from './workbenchHelpers';

export interface SvgMediaItem {
  ordinal: number;
  assetSha256: string;
  width: number;
  height: number;
  caption: string;
}

// Mức phóng tính theo bề ngang của hình trong câu hỏi. Mức 1 là vừa khung.
const MAX_ZOOM = 4;
// Mức đầu sau vừa khung phải lớn hơn thấy rõ. Ở cửa sổ nhỏ, 2 lần có khi còn hẹp hơn khung.
const MIN_STEP = 1.1;
// Nhãn trục cỡ 12 trong hình gốc cần phóng chừng này mới đạt 16 dp.
const READABLE_SCALE = 1.4;

export function StudyMediaList({
  mediaList,
  externalId,
}: {
  mediaList: readonly SvgMediaItem[];
  externalId: string;
}) {
  const [zoomed, setZoomed] = useState<SvgMediaItem | null>(null);
  const [level, setLevel] = useState(2);
  const [baseWidth, setBaseWidth] = useState(0);
  const [fitWidth, setFitWidth] = useState(0);
  const image = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const dialogRef = useModal(zoomed !== null);

  useEffect(() => {
    setZoomed(null);
  }, [externalId, mediaList]);

  const firstZoom = Math.max(2, baseWidth ? Math.floor((fitWidth * MIN_STEP) / baseWidth) + 1 : 2);
  const maxZoom = Math.max(MAX_ZOOM, firstZoom);
  const shown = level === 1 ? 1 : Math.min(maxZoom, Math.max(firstZoom, level));

  // Đo bề ngang lúc vừa khung, đo lại khi cửa sổ đổi cỡ.
  useLayoutEffect(() => {
    drag.current = null;
    if (!zoomed) return;
    const measure = () => {
      const img = image.current;
      if (!img) return;
      const { width } = img.style;
      const fit = img.hasAttribute('data-fit');
      img.style.width = '';
      img.toggleAttribute('data-fit', true);
      setFitWidth(img.getBoundingClientRect().width);
      img.toggleAttribute('data-fit', fit);
      img.style.width = width;
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [zoomed]);

  useLayoutEffect(() => {
    if (zoomed && image.current) image.current.style.width = shown === 1 ? '' : `${baseWidth * shown}px`;
  }, [zoomed, shown, baseWidth]);

  if (mediaList.length === 0) {
    return null;
  }

  let zoomedUrl: string | null = null;
  if (zoomed) {
    try {
      zoomedUrl = buildSvgMediaUrl(zoomed.assetSha256, 3000);
    } catch {
      zoomedUrl = null;
    }
  }

  const open = (media: SvgMediaItem, button: HTMLElement) => {
    const inline = button.closest('.study-plate-frame')?.querySelector('img');
    const width = inline?.getBoundingClientRect().width || media.width;
    setBaseWidth(width);
    setLevel(Math.min(MAX_ZOOM, Math.max(2, Math.ceil((media.width * READABLE_SCALE) / width))));
    setZoomed(media);
  };

  // Cảm ứng cuộn bằng thao tác gốc của trình duyệt, chỉ chuột cần kéo.
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'mouse' || event.button !== 0 || event.target === event.currentTarget) return;
    const box = event.currentTarget;
    drag.current = { x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop };
    box.setPointerCapture?.(event.pointerId);
  };
  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const from = drag.current;
    if (!from) return;
    event.currentTarget.scrollLeft = from.left - (event.clientX - from.x);
    event.currentTarget.scrollTop = from.top - (event.clientY - from.y);
  };
  const endDrag = () => { drag.current = null; };

  return (
    <div className="study-media-list">
      {mediaList.map((media) => {
        const built = safeBuildSvgUrl(media.assetSha256);
        const alt = media.caption || `Hình minh họa ${externalId}`;
        return (
          <figure key={`${media.ordinal}:${media.assetSha256}`} className="study-plate">
            {built.url ? (
              <div className="study-plate-frame">
                <img
                  src={built.url}
                  alt={alt}
                  width={media.width}
                  height={media.height}
                  className="study-plate-img"
                />
                <button
                  type="button"
                  className="ash-btn study-plate-zoom"
                  data-variant="secondary"
                  aria-label={`Phóng to ${alt}`}
                  title="Phóng to hình"
                  onClick={(event) => open(media, event.currentTarget)}
                >
                  <Maximize2 size={16} aria-hidden="true" />
                  <span>Phóng to</span>
                </button>
              </div>
            ) : (
              <div className="study-plate-error" role="alert">
                Không mở được hình này.
              </div>
            )}
            {media.caption && <figcaption className="study-plate-caption">{media.caption}</figcaption>}
          </figure>
        );
      })}

      {zoomed && (
        <dialog
          ref={dialogRef}
          className="study-lightbox"
          aria-label={zoomed.caption || `Hình minh họa ${externalId}`}
          onCancel={(event) => {
            event.preventDefault();
            setZoomed(null);
          }}
        >
          <header className="study-lightbox-head">
            <span className="line-clamp-2 min-w-0 flex-1 text-body font-medium">
              {zoomed.caption || `Hình minh họa ${externalId}`}
            </span>
            <div className="study-lightbox-tools">
              <button
                type="button"
                className="ash-btn min-h-touch"
                data-variant="ghost"
                aria-label="Thu nhỏ hình"
                title="Thu nhỏ"
                aria-disabled={shown === 1}
                onClick={() => setLevel(shown <= firstZoom ? 1 : shown - 1)}
              >
                <ZoomOut size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ash-btn min-h-touch"
                data-variant="ghost"
                aria-label="Phóng to hình"
                title="Phóng to"
                aria-disabled={shown === maxZoom}
                onClick={() => setLevel(shown === 1 ? firstZoom : Math.min(maxZoom, shown + 1))}
              >
                <ZoomIn size={20} aria-hidden="true" />
              </button>
              <button
                type="button"
                data-initial-focus
                className="ash-btn min-h-touch"
                data-variant="ghost"
                aria-label="Đóng hình phóng to"
                title="Đóng"
                onClick={() => setZoomed(null)}
              >
                <X size={20} aria-hidden="true" />
              </button>
            </div>
            <span className="sr-only" role="status">
              {shown === 1 ? 'Vừa khung' : `Phóng ${shown} lần`}
            </span>
          </header>
          <div
            className="study-lightbox-body"
            role="region"
            aria-label="Hình, cuộn để xem"
            tabIndex={0}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
          >
            {zoomedUrl && (
              <img
                ref={image}
                src={zoomedUrl}
                alt={zoomed.caption || `Hình minh họa ${externalId}`}
                width={zoomed.width}
                height={zoomed.height}
                draggable={false}
                className="study-lightbox-img"
                data-fit={shown === 1 ? '' : undefined}
              />
            )}
          </div>
        </dialog>
      )}
    </div>
  );
}
