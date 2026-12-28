import { useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowLeft, Crosshair, Maximize, Minus, Plus } from 'lucide-react';
import { shouldIgnoreGlobalShortcut } from '../../../lib/keyboard';
import type { Step } from '../model';
import { flowLayers, flowRoutes, type FlowBox } from './flowLayout';
import { References } from './References';
import { Explanation } from './ReadingFrame';
import './flow.css';

export type FlowPosition = {
  mode: 'map' | 'step';
  trail: string[];
  zoom: number;
};

export type FlowProps = {
  nodes: Step[];
  initial?: FlowPosition;
  preferMap: boolean;
  onRemember: (position: FlowPosition) => void;
};

type Navigate = (from: string, to: string) => void;
type View = { nodes: Step[]; current: string; go: Navigate };
const stepId = (id: string) => 'quick-step-' + id;

function Node({ node, nodes, current, go, map }: View & { node: Step; map: boolean }) {
  const selected = current === node.id;
  return (
    <section className="quick-node" data-step={node.id} data-type={node.kind}
      aria-labelledby={stepId(node.id)} aria-current={selected ? 'step' : undefined}>
      <h3 id={stepId(node.id)} tabIndex={-1}>{node.prompt}</h3>
      <p>{node.answer}</p>
      <div className="quick-step-source">
        <References ids={[node.source]} rowId={node.id} context={node.prompt} />
        <Explanation id={'step:' + node.id} title={node.prompt} ids={[node.source]} />
      </div>
      {map && <button type="button" className="ash-btn quick-pick" data-variant="ghost"
        aria-pressed={selected} aria-label={'Chọn bước · ' + node.prompt}
        onClick={() => go(node.id, node.id)}>{selected ? 'Đang xem' : 'Chọn bước'}</button>}
      {node.edges.length > 0 && (
        <div className="quick-links">
          {node.edges.map((edge, index) => {
            const target = nodes.find(n => n.id === edge.target);
            return (
              <button key={index} type="button" data-jump={edge.target} className="ash-btn"
                data-variant="ghost" disabled={!target} onClick={() => go(node.id, edge.target)}>
                <span>{edge.label || 'Tiếp'} → {target?.prompt ?? 'Không có bước đích'}</span>
                {edge.reason && <small>{edge.reason}</small>}
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function center(viewport: HTMLElement, target: HTMLElement) {
  const bounds = viewport.getBoundingClientRect();
  const box = target.getBoundingClientRect();
  if (!box.width || !box.height) return;
  viewport.scrollLeft += box.left - bounds.left - (viewport.clientWidth - box.width) / 2;
  viewport.scrollTop += box.top - bounds.top - Math.max(0, (viewport.clientHeight - box.height) / 2);
}

// Đo theo tọa độ chưa thu phóng để nét nối bám vào đúng nút khi chữ xuống dòng.
function useMapGeometry(graph: RefObject<HTMLDivElement | null>, nodes: Step[]) {
  const [size, setSize] = useState({ width: 0, height: 0, routes: [] as ReturnType<typeof flowRoutes> });
  useLayoutEffect(() => {
    const root = graph.current;
    if (!root) return;
    const cards = Array.from(root.querySelectorAll<HTMLElement>('.quick-node'));
    function measure() {
      if (!root || !root.offsetWidth) return;
      const boxes = new Map<string, FlowBox>();
      for (const card of cards) {
        const ports = Array.from(card.querySelectorAll<HTMLElement>('[data-jump]'),
          link => card.offsetTop + card.clientTop + link.offsetTop + link.offsetHeight / 2);
        boxes.set(card.dataset.step!, {
          x: card.offsetLeft, y: card.offsetTop, width: card.offsetWidth, height: card.offsetHeight, ports,
        });
      }
      const width = root.offsetWidth;
      const height = root.offsetHeight;
      setSize({ width, height, routes: flowRoutes(nodes, boxes, width, height) });
    }
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(root);
    for (const card of cards) {
      observer?.observe(card);
      card.querySelectorAll('[data-jump]').forEach(el => observer?.observe(el));
    }
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [graph, nodes]);
  return size;
}

function Overview({ nodes, current, go, zoom, setZoom }: View & { zoom: number; setZoom: (n: number) => void }) {
  const layers = useMemo(() => flowLayers(nodes), [nodes]);
  const viewport = useRef<HTMLDivElement>(null);
  const graph = useRef<HTMLDivElement>(null);
  const marker = useId();
  const { width, height, routes } = useMapGeometry(graph, nodes);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [fit, setFit] = useState(1);
  const factor = zoom || fit;
  function recenter() {
    const target = document.getElementById(stepId(current))?.closest<HTMLElement>('.quick-node');
    if (viewport.current && target) center(viewport.current, target);
  }
  useLayoutEffect(() => {
    const area = viewport.current!;
    const resize = () => {
      if (width && height) {
        setFit(Math.min(1, area.clientWidth / width, area.clientHeight / height));
      }
    };
    resize();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
    observer?.observe(area);
    return () => observer?.disconnect();
  }, [width, height]);
  useLayoutEffect(() => {
    const area = viewport.current!;
    const stage = graph.current!.parentElement!;
    stage.style.width = width * factor + 'px';
    stage.style.height = height * factor + 'px';
    graph.current!.style.transform = 'scale(' + factor + ')';
    // Nguồn có thể nằm xa bước đã chọn khi người đọc kéo sơ đồ.
    // Chỉ căn đúng được sau khi đo lại kích thước của toàn bộ sơ đồ.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && area.contains(focused) && focused.closest('.quick-ref')) {
      center(area, focused);
    } else if (zoom && current !== nodes[0].id) recenter();
    else { area.scrollTop = 0; area.scrollLeft = 0; }
  }, [factor, zoom, current, width, height, nodes]);
  return (
    <>
      <div className="quick-map-tools" role="group" aria-label="Điều chỉnh sơ đồ">
        <button className="ash-btn" data-variant="ghost" type="button" aria-label="Thu nhỏ"
          disabled={factor <= 0.25} onClick={() => setZoom(Math.max(0.25, factor - 0.25))}><Minus size={16} /></button>
        <output>{Math.round(100 * factor)}%</output>
        <button className="ash-btn" data-variant="ghost" type="button" aria-label="Phóng to"
          disabled={factor >= 2} onClick={() => setZoom(Math.min(2, factor + 0.25))}><Plus size={16} /></button>
        <button className="ash-btn" data-variant="ghost" type="button"
          onClick={() => setZoom(0)}><Maximize size={16} />Vừa khung</button>
        <button className="ash-btn" data-variant="ghost" type="button"
          onClick={() => { setZoom(1); recenter(); }}><Crosshair size={16} />Căn lại</button>
      </div>
      <div className="quick-map" ref={viewport} tabIndex={0} role="region"
        aria-label="Toàn cảnh lưu đồ. Dùng phím mũi tên hoặc kéo để di chuyển."
        onKeyDown={e => {
          if (e.currentTarget !== e.target || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey ||
            shouldIgnoreGlobalShortcut(e.nativeEvent, e.currentTarget, false)) return;
          const delta = { ArrowLeft: [-64, 0], ArrowRight: [64, 0], ArrowUp: [0, -64], ArrowDown: [0, 64] }[e.key];
          if (delta) {
            e.preventDefault();
            e.currentTarget.scrollLeft += delta[0];
            e.currentTarget.scrollTop += delta[1];
          }
        }}
        onPointerDown={e => {
          if (e.pointerType !== 'mouse' || e.button || (e.target as HTMLElement).closest('button')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, x: e.clientX + e.currentTarget.scrollLeft, y: e.clientY + e.currentTarget.scrollTop };
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onPointerMove={e => {
          if (drag.current?.id !== e.pointerId) return;
          e.currentTarget.scrollLeft = drag.current.x - e.clientX;
          e.currentTarget.scrollTop = drag.current.y - e.clientY;
        }}>
        <div className="quick-map-stage">
          <div className="quick-graph" ref={graph}>
            <svg aria-hidden="true" className="quick-routes">
              <defs><marker id={marker} markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto">
                <path d="M0 0L7 3.5L0 7Z" fill="currentColor" />
              </marker></defs>
              {routes.map(route => <path key={JSON.stringify([route.from, route.index])}
                data-from={route.from} data-to={route.to} d={route.d} fill="none" stroke="currentColor"
                strokeWidth="1.5" markerEnd={'url(#' + marker + ')'} />)}
            </svg>
            {layers.map((layer, index) => (
              <div className="quick-layer" key={index}>
                {layer.map(node => <Node key={node.id} node={node} nodes={nodes} current={current} go={go} map />)}
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

export function QuickFlow({ nodes, initial, preferMap, onRemember }: FlowProps) {
  const [position, setPosition] = useState<FlowPosition>(() => initial ?? {
    trail: nodes.length ? [nodes[0].id] : [], mode: preferMap ? 'map' : 'step', zoom: 1,
  });
  const { trail, mode, zoom } = position;
  const current = trail[trail.length - 1];
  const node = nodes.find(n => n.id === current);
  const pendingFocus = useRef(false);
  useLayoutEffect(() => {
    onRemember(position);
    if (!pendingFocus.current) return;
    pendingFocus.current = false;
    const heading = document.getElementById(stepId(current));
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [position, current, onRemember]);
  if (!node) return null;
  function move(next: FlowPosition) {
    pendingFocus.current = true;
    setPosition(next);
  }
  function go(from: string, to: string) {
    const path = current === from ? trail : [...trail, from];
    move({ ...position, trail: from === to ? path : [...path, to] });
  }
  return (
    <div className="quick-flow">
      <div className="quick-flow-mode">
        <div role="group" className="quick-mode-choices" aria-label="Cách đọc lưu đồ">
          <button type="button" className="ash-btn" data-variant="ghost" aria-pressed={mode === 'map'}
            onClick={() => move({ ...position, mode: 'map' })}>Toàn cảnh</button>
          <button type="button" className="ash-btn" data-variant="ghost" aria-pressed={mode === 'step'}
            onClick={() => move({ ...position, mode: 'step' })}>Từng bước</button>
        </div>
        <button type="button" className="ash-btn" data-variant="ghost" disabled={trail.length < 2}
          onClick={() => move({ ...position, trail: trail.slice(0, -1) })}>
          <ArrowLeft size={16} aria-hidden="true" />Bước trước
        </button>
      </div>
      {mode === 'map' ? <Overview nodes={nodes} go={go} current={current} zoom={zoom}
        setZoom={zoom => setPosition({ ...position, zoom })} />
        : <Node nodes={nodes} current={current} node={node} go={go} map={false} />}
    </div>
  );
}
