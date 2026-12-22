import { invoke } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import type { FlashcardRecord } from '../../lib/tauriApi';
import { useDelayedBusy } from '../../lib/useDelayedBusy';
import { useImageUrl } from '../studio/useImageUrl';
import './clozeReview.css';

type ImageFace = { png: string; answer?: string; pearl?: string };

function isQuestionFace({ png, answer, pearl }: ImageFace) {
  return answer == null && pearl == null && typeof png === 'string'
    && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(png)
    && png.slice('data:image/png;base64,'.length).length % 4 === 0;
}

// studio_image chỉ chấp nhận kết quả của yêu cầu mới nhất, kể cả khi khác thẻ.
let thumbnailQueue = Promise.resolve();

function MaskedImage({ id, version }: { id: string; version: number }) {
  const [png, setPng] = useState<string | null>();
  const url = useImageUrl(png ?? undefined);
  const showLoadingText = useDelayedBusy(!url && png !== null, { resetImmediate: png === null });

  useEffect(() => {
    let active = true;
    thumbnailQueue = thumbnailQueue.then(async () => {
      if (!active) return;
      try {
        // cram giữ nguyên quyền chấm thẻ FSRS khi chỉ xem ảnh trong danh sách.
        const face = await invoke<ImageFace>('studio_image', { id, version, reveal: false, cram: true });
        if (active) setPng(isQuestionFace(face) ? face.png : null);
      } catch {
        if (active) setPng(null);
      }
    });
    return () => { active = false; };
  }, [id, version]);

  if (png === null) return 'Không tải được ảnh';
  if (!url) return showLoadingText ? 'Đang tải ảnh…' : null;
  return (
    <img
      src={url}
      alt="Ảnh thu nhỏ thẻ che vùng ảnh"
      width={96}
      height={72}
      className="size-full object-contain"
      onError={() => setPng(null)}
    />
  );
}

export function OcclusionThumbnail({ card }: { card: FlashcardRecord }) {
  const frame = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || card.isSuspended) return;
    // Chỉ giữ ảnh đã che gần vùng nhìn thấy vì IPC trả về PNG đầy đủ.
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: '200px',
    });
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, [card.isSuspended]);

  return (
    <div
      ref={frame}
      className="fc-occlusion-thumb flex h-[72px] w-[96px] shrink-0 items-center justify-center overflow-hidden rounded-lg border text-center text-caption text-balance"
    >
      {card.isSuspended ? 'Tạm ẩn ảnh khi hoãn thẻ' : visible && (
        <MaskedImage key={card.updatedMs} id={card.id} version={card.updatedMs} />
      )}
    </div>
  );
}
