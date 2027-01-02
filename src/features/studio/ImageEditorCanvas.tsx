import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { corners, dragRect, full, hitRegion, rawRelativePoint, relativePoint, type Gesture, type Point, type Rect } from './imageGeometry';

export type Tool = 'draw' | 'select' | 'pan';
export type Preview = 'question' | 'answer' | undefined;
type Props = {
  url: string;
  tool: Tool;
  crop: Rect;
  cropping: boolean;
  rects: Rect[];
  active: number;
  preview: Preview;
  onlyTarget: boolean;
  image?: HTMLImageElement;
  loaded: (image?: HTMLImageElement) => void;
  apply: (index: number, rect: Rect) => void;
};
type Drag = {
  pointer: number;
  kind: Gesture | 'pan';
  index: number;
  start: Point;
  bounds: DOMRect;
  rect: Rect;
  scrollLeft: number;
  scrollTop: number;
};
const percent = (n: number) => n * 100 + '%';
const position = (r: Rect) => ({
  left: percent(r.x), top: percent(r.y), width: percent(r.w), height: percent(r.h),
});

// Bản nháp chưa có thẻ trong kho. Chỉ dựng một bitmap đã che để đối chiếu ở trình sửa.
// Luồng ôn luôn dùng PNG do Rust cấp và không dùng ảnh biên tập này.
function DraftPicture({ image, crop, active, onlyTarget, rects }: Pick<Props,
  'crop' | 'active' | 'onlyTarget' | 'rects'> & { image: HTMLImageElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const { naturalWidth: w, naturalHeight: h } = image;
    const width = canvas.width = Math.ceil(w * crop.w);
    const height = canvas.height = Math.ceil(h * crop.h);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(image, w * crop.x, h * crop.y, w * crop.w, h * crop.h, 0, 0, width, height);
    const cover = (rect: Rect, color: string) => {
      const x = Math.floor(rect.x * width), y = Math.floor(rect.y * height);
      ctx.fillStyle = color;
      ctx.fillRect(x, y, Math.ceil((rect.x + rect.w) * width) - x, Math.ceil((rect.y + rect.h) * height) - y);
    };
    const computed = typeof getComputedStyle === 'function' ? getComputedStyle(canvas) : null;
    const idleColor = computed?.getPropertyValue('--mask-fill').trim() || 'rgb(40, 57, 67)';
    const activeColor = computed?.getPropertyValue('--mask-selected').trim() || 'rgb(195, 80, 57)';
    if (!onlyTarget) rects.forEach((r, i) => { if (i !== active) cover(r, idleColor); });
    cover(rects[active], activeColor);
  }, [image, crop, active, onlyTarget, rects]);
  return <canvas ref={ref} role="img" aria-label="Bản nháp đã che vùng hỏi" />;
}

export function ImageEditorCanvas({ url, tool, crop, cropping, rects, active, preview, onlyTarget,
  image, loaded, apply }: Props) {
  const [zoom, setZoom] = useState(1);
  const [draft, setDraft] = useState<{ index: number; rect: Rect }>();
  const drag = useRef<Drag | null>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const mode = preview ? 'pan' : tool;
  const aspect = image ? (image.naturalWidth * crop.w) / (image.naturalHeight * crop.h) : 1;

  function abort() {
    drag.current = null;
    setDraft(undefined);
  }
  useLayoutEffect(() => {
    const cancelSecond = (e: globalThis.PointerEvent) => {
      if (drag.current && drag.current.pointer !== e.pointerId) abort();
    };
    const escape = (e: KeyboardEvent) => {
      if (!drag.current || e.key !== 'Escape' || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      abort();
    };
    window.addEventListener('pointerdown', cancelSecond, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', abort);
    window.addEventListener('resize', abort);
    return () => {
      window.removeEventListener('pointerdown', cancelSecond, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', abort);
      window.removeEventListener('resize', abort);
    };
  }, []);
  useLayoutEffect(() => {
    abort();
    const view = viewport.current!;
    // Căn giữa phần đang xem khi đổi mức thu phóng, bỏ qua khoảng trống hai bên.
    const box = canvas.current!;
    const x = (view.scrollLeft + view.clientWidth / 2) / view.scrollWidth;
    const y = (view.scrollTop + view.clientHeight / 2) / view.scrollHeight;
    box.style.width = 'calc(min(100%, var(--oc-height) * ' + aspect + ') * ' + zoom + ')';
    view.scrollLeft = zoom === 1 ? 0 : view.scrollWidth * x - view.clientWidth / 2;
    view.scrollTop = zoom === 1 ? 0 : view.scrollHeight * y - view.clientHeight / 2;
  }, [aspect, zoom, mode, active, preview]);

  function start(e: PointerEvent<HTMLDivElement>) {
    if (!image || !e.isPrimary || e.button !== 0 || drag.current) return;
    if (mode === 'pan' && e.pointerType === 'touch') return;
    const bounds = e.currentTarget.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const clampedPoint = relativePoint({ x: e.clientX, y: e.clientY }, bounds);
    const rawPoint = rawRelativePoint({ x: e.clientX, y: e.clientY }, bounds);
    const corner = corners.find(c => c === (e.target as HTMLElement).dataset.corner);
    let index = cropping ? 0 : -1;
    if (mode === 'select') {
      index = corner ? active : hitRegion(rects, active, clampedPoint);
      if (index === -1) return;
    }
    if (mode === 'draw' && !cropping && rects.length >= 100) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { scrollLeft, scrollTop } = viewport.current!;
    const kind: Drag['kind'] = mode === 'select' ? corner ?? 'move' : mode;
    drag.current = {
      pointer: e.pointerId,
      kind,
      index,
      bounds,
      start: kind === 'pan' ? { x: e.clientX, y: e.clientY } : kind === 'draw' ? clampedPoint : rawPoint,
      rect: rects[index] ?? full,
      scrollLeft,
      scrollTop,
    };
  }

  function move(e: PointerEvent<HTMLDivElement>, finish: boolean) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    if (d.kind === 'pan') {
      viewport.current!.scrollLeft = d.scrollLeft + d.start.x - e.clientX;
      viewport.current!.scrollTop = d.scrollTop + d.start.y - e.clientY;
      if (finish) abort();
      return;
    }
    const bounds = e.currentTarget.getBoundingClientRect();
    if (bounds.width !== d.bounds.width || bounds.height !== d.bounds.height ||
        bounds.left !== d.bounds.left || bounds.top !== d.bounds.top) return abort();
    const point = d.kind === 'draw'
      ? relativePoint({ x: e.clientX, y: e.clientY }, bounds)
      : rawRelativePoint({ x: e.clientX, y: e.clientY }, bounds);
    const rect = dragRect(d.kind, d.rect, d.start, point);
    if (!finish) return setDraft({ index: d.index, rect });
    abort();
    if (d.kind === 'draw' && (rect.w < .001 || rect.h < .001)) return;
    apply(d.index, rect);
  }

  const selected = draft?.index ?? active;
  const visible = draft?.index === -1 ? [...rects, draft.rect] :
    rects.map((r, i) => i === draft?.index ? draft.rect : r);
  return (
    <>
      <div className="oc-scroll" ref={viewport} role="region" aria-label="Hình đang chỉnh sửa"
        tabIndex={zoom > 1 ? 0 : undefined}>
        <div className="oc-canvas" ref={canvas} data-tool={mode} style={{ aspectRatio: aspect }}
          onPointerDown={start} onPointerMove={e => move(e, false)} onPointerUp={e => move(e, true)}
          onPointerCancel={abort} onLostPointerCapture={abort}>
          <div className="oc-stage">
            {preview === 'question' ? (
              image && <DraftPicture image={image} crop={crop} active={active} onlyTarget={onlyTarget} rects={rects} />
            ) : (
              <img src={url} alt="Hình nguồn đang chỉnh sửa" draggable={false}
                onLoad={e => {
                  if (!e.currentTarget.naturalWidth || !e.currentTarget.naturalHeight) return loaded();
                  loaded(e.currentTarget);
                }}
                onError={() => loaded()}
                style={position({ x: -crop.x / crop.w, y: -crop.y / crop.h, w: 1 / crop.w, h: 1 / crop.h })} />
            )}
          </div>
          {!preview && visible.map((r, i) => (
            <span key={i} className={cropping ? 'oc-crop' : 'oc-mask'} aria-hidden="true"
              data-active={i === selected || (i === rects.length && selected === -1)} style={position(r)}>
              {!cropping && i + 1}
              {mode === 'select' && i === selected && corners.map(c =>
                <i key={c} className="oc-handle" data-corner={c} />)}
            </span>
          ))}
        </div>
      </div>
      <div className="oc-zoom" role="group" aria-label="Kích thước ảnh">
        <button type="button" className="ash-btn" data-variant="ghost" data-size="icon" aria-label="Thu nhỏ" disabled={zoom <= 1}
          onClick={() => setZoom(zoom - .5)}>−</button>
        <button type="button" className="ash-btn num" data-variant="ghost" aria-label={`Vừa khung · ${zoom * 100}%`}
          title="Vừa khung" onClick={() => setZoom(1)}>{zoom * 100}%</button>
        <button type="button" className="ash-btn" data-variant="ghost" data-size="icon" aria-label="Phóng to" disabled={zoom >= 4}
          onClick={() => setZoom(zoom + .5)}>+</button>
      </div>
    </>
  );
}
