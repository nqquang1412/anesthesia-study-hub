import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ArrowLeft, Crosshair, Maximize, Minus, Plus } from 'lucide-react';
import { shouldIgnoreGlobalShortcut } from '../../../lib/keyboard';
import type { Step } from '../model';
import { flowLayers, flowRoutes, type FlowBox } from './flowLayout';
import { References } from './References';
import { Explanation } from './ReadingFrame';
import { quantityText } from './quantityText';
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
  scope?: ReactNode;
  onRemember: (position: FlowPosition) => void;
};

type Navigate = (from: string, to: string) => void;
type View = { nodes: Step[]; current: string; go: Navigate };
const stepId = (id: string) => 'quick-step-' + id;

function Node({ node, nodes, current, go, map, scope }: View & { node: Step; map: boolean; scope?: ReactNode }) {
  const selected = current === node.id;
  return (
    <section className="quick-node" data-step={node.id} data-type={node.kind}
      aria-labelledby={stepId(node.id)} aria-current={selected ? 'step' : undefined}>
      <h3 id={stepId(node.id)} tabIndex={-1}>{quantityText(node.prompt)}</h3>
      {scope}
      <p>{quantityText(node.answer)}</p>
      <div className="quick-step-source">
        <References ids={[node.source]} rowId={node.id} context={node.prompt} />
        <Explanation id={'step:' + node.id} title={node.prompt} ids={[node.source]} />
      </div>
      {map && <button type="button" className="ash-btn quick-pick" data-variant="ghost"
        aria-pressed={selected} aria-label={(selected ? 'Đang xem · ' : 'Chọn bước · ') + node.prompt}
        onClick={() => go(node.id, node.id)}>{selected ? 'Đang xem' : 'Chọn bước'}</button>}
      {node.edges.length > 0 && (
        <div className="quick-links">
          {node.edges.map((edge, index) => {
            const target = nodes.find(n => n.id === edge.target);
            return (
              <button key={index} type="button" data-jump={edge.target} className="ash-btn"
                data-variant="ghost" disabled={!target} onClick={() => go(node.id, edge.target)}>
                <span>{quantityText(edge.label || 'Tiếp')} → {quantityText(target?.prompt ?? 'Không có bước đích')}</span>
                {edge.reason && <small>{quantityText(edge.reason)}</small>}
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
function useMapGeometry(graph: RefObject<HTMLDivElement | null>, nodes: Step[], compact: boolean) {
  const [size, setSize] = useState({ width: 0, height: 0, vertical: false, routes: [] as ReturnType<typeof flowRoutes> });
  useLayoutEffect(() => {
    const root = graph.current;
    if (!root) return;
    const cards = Array.from(root.querySelectorAll<HTMLElement>('[data-step]'));
    function measure() {
      if (!root || !root.offsetWidth) return;
      // Sơ đồ dọc dùng chung thuật toán đi dây. Đổi trục khi đo rồi đổi lại riêng lớp SVG.
      const vertical = compact && getComputedStyle(root).flexDirection === 'column';
      const boxes = new Map<string, FlowBox>();
      for (const card of cards) {
        const id = card.dataset.step!;
        const x = vertical ? card.offsetTop : card.offsetLeft;
        const y = vertical ? card.offsetLeft : card.offsetTop;
        const width = vertical ? card.offsetHeight : card.offsetWidth;
        const height = vertical ? card.offsetWidth : card.offsetHeight;
        const ports = compact
          ? nodes.find(node => node.id === id)!.edges.map((_, i, edges) => y + height * (i + 1) / (edges.length + 1))
          : Array.from(card.querySelectorAll<HTMLElement>('[data-jump]'),
            link => y + card.clientTop + link.offsetTop + link.offsetHeight / 2);
        boxes.set(id, { x, y, width, height, ports });
      }
      const width = root.offsetWidth;
      const height = root.offsetHeight;
      const routes = flowRoutes(nodes, boxes, vertical ? height : width, vertical ? width : height);
      setSize({ width, height, vertical, routes });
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
  }, [graph, nodes, compact]);
  return size;
}

function Overview({ nodes, current, go, zoom, setZoom, read }: View & {
  zoom: number; setZoom: (n: number) => void; read: (id: string) => void;
}) {
  const layers = useMemo(() => flowLayers(nodes), [nodes]);
  const numbers = useMemo(() => new Map(nodes.map((node, i) => [node.id, i + 1])), [nodes]);
  const viewport = useRef<HTMLDivElement>(null);
  const graph = useRef<HTMLDivElement>(null);
  const marker = useId();
  // Dưới 100%, thu cả thẻ sẽ làm vùng chạm nhỏ hơn 48 px.
  const compact = zoom < 1;
  const { width, height, vertical, routes } = useMapGeometry(graph, nodes, compact);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  function recenter() {
    const target = document.getElementById(stepId(current))?.closest<HTMLElement>('[data-step]');
    if (viewport.current && target) center(viewport.current, target);
  }
  useLayoutEffect(() => {
    const area = viewport.current!;
    const diagram = graph.current!;
    const stage = diagram.parentElement!;
    stage.style.width = compact ? '' : width * zoom + 'px';
    stage.style.height = compact ? '' : height * zoom + 'px';
    diagram.style.transform = compact ? '' : 'scale(' + zoom + ')';
    // Nguồn có thể nằm xa bước đã chọn khi người đọc kéo sơ đồ.
    // Chỉ căn đúng được sau khi đo lại kích thước của toàn bộ sơ đồ.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && area.contains(focused) && focused.closest('.quick-ref')) {
      center(area, focused);
    } else if (current !== nodes[0].id) recenter();
    else { area.scrollTop = 0; area.scrollLeft = 0; }
  }, [compact, zoom, current, width, height, nodes]);
  return (
    <>
      <div className="quick-map-tools" role="group" aria-label="Điều chỉnh sơ đồ">
        <button className="ash-btn" data-variant="ghost" type="button" aria-label="Thu nhỏ"
          disabled={compact} onClick={() => setZoom(zoom <= 1 ? 0 : zoom - 0.25)}><Minus size={16} /></button>
        <output>{compact ? 'Rút gọn' : Math.round(100 * zoom) + '%'}</output>
        <button className="ash-btn" data-variant="ghost" type="button" aria-label="Phóng to"
          disabled={zoom >= 2} onClick={() => setZoom(compact ? 1 : Math.min(2, zoom + 0.25))}><Plus size={16} /></button>
        <button className="ash-btn" data-variant="ghost" type="button" aria-pressed={compact}
          onClick={() => setZoom(0)}><Maximize size={16} />Vừa khung</button>
        <button className="ash-btn" data-variant="ghost" type="button"
          onClick={() => { setZoom(1); recenter(); }}><Crosshair size={16} />Căn lại</button>
      </div>
      <div className="quick-map" data-compact={compact || undefined} ref={viewport} tabIndex={0} role="region"
        aria-label={compact ? 'Sơ đồ rút gọn. Chọn số bước để đọc.' : 'Toàn cảnh lưu đồ. Dùng phím mũi tên hoặc kéo để di chuyển.'}
        onKeyDown={e => {
          if (e.currentTarget !== e.target || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey ||
            shouldIgnoreGlobalShortcut(e.nativeEvent, e.currentTarget, false)) return;
          const delta = { ArrowLeft: [-64, 0], ArrowRight: [64, 0], ArrowUp: [0, -64], ArrowDown: [0, 64] }[e.key];
          if (delta) {
            const area = e.currentTarget;
            const { scrollLeft, scrollTop } = area;
            area.scrollLeft += delta[0];
            area.scrollTop += delta[1];
            // Ở biên sơ đồ, để trình duyệt cuộn tiếp phần bài đang đọc.
            if (scrollLeft !== area.scrollLeft || scrollTop !== area.scrollTop) e.preventDefault();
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
              <defs><marker id={marker} markerWidth={compact ? 4 : 7} markerHeight={compact ? 4 : 7}
                viewBox="0 0 7 7" refX="7" refY="3.5" orient="auto">
                <path d="M0 0L7 3.5L0 7Z" fill="currentColor" />
              </marker></defs>
              <g transform={vertical ? 'matrix(0 1 1 0 0 0)' : undefined}>
                {routes.map(route => <path key={JSON.stringify([route.from, route.index])}
                  data-from={route.from} data-to={route.to} d={route.d} fill="none" stroke="currentColor"
                  strokeWidth="1.5" markerEnd={'url(#' + marker + ')'} />)}
              </g>
            </svg>
            {layers.map((layer, index) => (
              <div className="quick-layer" key={index}>
                {layer.map(node => compact ? (
                  <button key={node.id} type="button" className="ash-btn quick-step-number" id={stepId(node.id)}
                    data-step={node.id} aria-current={current === node.id ? 'step' : undefined}
                    aria-label={'Bước ' + numbers.get(node.id) + ' · ' + node.prompt}
                    title={node.prompt} onClick={() => read(node.id)}>{numbers.get(node.id)}</button>
                ) : <Node key={node.id} node={node} nodes={nodes} current={current} go={go} map />)}
              </div>
            ))}
          </div>
        </div>
      </div>
      {compact && (
        <div className="quick-step-index" role="group" aria-label="Chọn bước để đọc">
          {nodes.map(node => (
            <button type="button" key={node.id} className="ash-btn min-h-touch" data-variant="ghost" data-pick={node.id}
              aria-current={current === node.id ? 'step' : undefined} onClick={() => read(node.id)}>
              <strong>{numbers.get(node.id)}</strong>
              <span>{quantityText(node.prompt)}</span>
              {node.edges.length > 0 && <span className="quick-step-destinations">
                <span className="sr-only">Bước tiếp theo </span><span aria-hidden="true">→ </span>
                {node.edges.map(e => numbers.get(e.target) ?? '–').join(', ')}
              </span>}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function QuickFlow({ nodes, initial, preferMap, onRemember, scope }: FlowProps) {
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
        {(mode === 'map' || trail.length > 1) && <button type="button" className="ash-btn" data-variant="ghost" disabled={trail.length < 2}
          onClick={() => move({ ...position, trail: trail.slice(0, -1) })}>
          <ArrowLeft size={16} aria-hidden="true" />Bước trước
        </button>}
      </div>
      {mode === 'map' && scope}
      {mode === 'map' ? <Overview nodes={nodes} go={go} current={current} zoom={zoom}
        read={id => move({ ...position, mode: 'step', trail: id === current ? trail : [...trail, id] })}
        setZoom={next => {
          if ((next < 1) !== (zoom < 1)) move({ ...position, zoom: next });
          else setPosition({ ...position, zoom: next });
        }} />
        : <Node nodes={nodes} current={current} node={node} go={go} map={false} scope={scope} />}
    </div>
  );
}
