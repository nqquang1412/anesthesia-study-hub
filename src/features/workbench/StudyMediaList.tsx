import './workbenchControls.css';
import { Maximize2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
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

export function StudyMediaList({
  mediaList,
  externalId,
}: {
  mediaList: readonly SvgMediaItem[];
  externalId: string;
}) {
  const [zoomed, setZoomed] = useState<SvgMediaItem | null>(null);
  const dialogRef = useModal(zoomed !== null);

  useEffect(() => {
    setZoomed(null);
  }, [externalId, mediaList]);

  if (mediaList.length === 0) {
    return null;
  }

  let zoomedUrl: string | null = null;
  if (zoomed) {
    try {
      zoomedUrl = buildSvgMediaUrl(zoomed.assetSha256, 2000);
    } catch {
      zoomedUrl = null;
    }
  }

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
                  onClick={() => setZoomed(media)}
                >
                  <Maximize2 size={15} aria-hidden="true" />
                  <span>Phóng to</span>
                </button>
              </div>
            ) : (
              <div className="study-plate-error" role="alert">
                {built.error}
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
            <span className="text-body font-medium">
              {zoomed.caption || `Hình minh họa ${externalId}`}
            </span>
            <button
              type="button"
              data-initial-focus
              className="ash-btn shrink-0"
              data-variant="ghost"
              aria-label="Đóng hình phóng to"
              onClick={() => setZoomed(null)}
            >
              <X size={16} aria-hidden="true" />
              <span>Đóng</span>
            </button>
          </header>
          <div className="study-lightbox-body">
            {zoomedUrl && (
              <img
                src={zoomedUrl}
                alt={zoomed.caption || `Hình minh họa ${externalId}`}
                width={zoomed.width}
                height={zoomed.height}
                className="study-lightbox-img"
              />
            )}
          </div>
        </dialog>
      )}
    </div>
  );
}
