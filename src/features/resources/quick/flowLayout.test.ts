// @vitest-environment node
import { expect, it } from 'vitest';
import type { Step } from '../model';
import { flowLayers, flowRoutes, type FlowBox } from './flowLayout';

const items = import.meta.glob<{ payload: { title: string; content: { kind: string; nodes: Step[] } } }>(
  '../../../../crates/ash-core/src/resources/quick/v1/items/*.json',
  { eager: true, import: 'default' },
);
const flows = Object.values(items).map(item => item.payload).filter(p => p.content.kind === 'flowchart');

function measure(layers: Step[][], rem: number) {
  const boxes = new Map<string, FlowBox>();
  let height = 0;
  let x = 54;
  for (const layer of layers) {
    let y = 76;
    for (const node of layer) {
      const first = y + (6 + Math.ceil(node.answer.length / 32)) * rem;
      const ports = node.edges.map((_, i) => first + (i + 0.5) * 4 * rem);
      const h = first - y + (node.edges.length * 4 + 1) * rem;
      boxes.set(node.id, { x, y, width: 18 * rem, height: h, ports });
      height = Math.max(height, y + h + 76);
      y += h + 32;
    }
    x += 18 * rem + 84;
  }
  return { boxes, width: x - 84 + 54, height };
}

type Segment = { axis: string; line: number; min: number; max: number };
function checkGeometry(nodes: Step[], rem: number) {
  const { boxes, width, height } = measure(flowLayers(nodes), rem);
  const routes = flowRoutes(nodes, boxes, width, height);
  expect(routes.map(({ from, to, index }) => [from, to, index])).toEqual(
    nodes.flatMap(node => node.edges.flatMap(({ target }, i) => boxes.has(target) ? [[node.id, target, i]] : [])),
  );
  const segments: Segment[] = [];
  const heads = new Map<string, number[]>();
  for (const { d, from, to, index } of routes) {
    const source = boxes.get(from)!;
    const dest = boxes.get(to)!;
    const [move, startX, startY, ...commands] = d.split(' ');
    let x = Number(startX), y = Number(startY);
    expect([move, x, y]).toEqual(['M', source.x + source.width, source.ports[index]]);
    for (let i = 0; i < commands.length; i += 2) {
      const axis = commands[i];
      const next = Number(commands[i + 1]);
      const horizontal = axis === 'H';
      const previous = horizontal ? x : y;
      const line = horizontal ? y : x;
      const min = Math.min(previous, next), max = Math.max(previous, next);
      expect(axis).toBe(i % 4 === 0 ? 'H' : 'V');
      expect(min).toBeGreaterThan(0);
      expect(max).toBeLessThan(horizontal ? width : height);
      for (const box of boxes.values()) {
        const crosses = horizontal
          ? line > box.y && line < box.y + box.height && min < box.x + box.width && max > box.x
          : line > box.x && line < box.x + box.width && min < box.y + box.height && max > box.y;
        expect(crosses, `${from} → ${to} đi xuyên thẻ`).toBe(false);
      }
      const overlap = segments.some(s => s.axis === axis && s.line === line && s.min < max && min < s.max);
      expect(overlap, `${from} → ${to} trùng nét`).toBe(false);
      segments.push({ axis, line, min, max });
      if (i === commands.length - 2) expect(next - x).toBeGreaterThan(8);
      if (horizontal) x = next;
      else y = next;
    }
    expect(x).toBe(dest.x);
    expect(y).toBeGreaterThan(dest.y);
    expect(y).toBeLessThan(dest.y + dest.height);
    const incoming = heads.get(to) ?? [];
    expect(incoming.every(other => Math.abs(y - other) >= 8)).toBe(true);
    heads.set(to, [...incoming, y]);
  }
}

it('đủ chín lưu đồ, giữ cạnh 6 → 5 của DAS và không nhân bản đích hội tụ', () => {
  expect(flows).toHaveLength(9);
  const das = flows.find(flow => flow.title.includes('(DAS)'))!;
  expect(flowLayers(das.content.nodes).map(layer => layer.map(n => n.id)))
    .toEqual([['1'], ['2'], ['3', '4'], ['6'], ['5', '7'], ['8']]);
});

it.each(flows)('$title · đúng tầng dài nhất, thứ tự, lựa chọn, làn nối và điểm đến', ({ content }) => {
  const { nodes } = content;
  const layers = flowLayers(nodes);
  expect(layers.flat()).toHaveLength(nodes.length);
  for (const layer of layers) expect(layer).toEqual(nodes.filter(n => layer.includes(n)));
  for (const node of nodes) {
    const parents = nodes.filter(n => n.edges.some(edge => edge.target === node.id));
    const depth = Math.max(0, ...parents.map(p => 1 + layers.findIndex(layer => layer.includes(p))));
    expect(layers[depth]).toContain(node);
  }
  for (const rem of [16, 20, 32]) checkGeometry(nodes, rem);
});

it('vòng lặp, cạnh tự quay lại và đích hỏng vẫn kết thúc, giữ chỉ số lựa chọn gốc', () => {
  const step = (id: string, ...targets: string[]): Step => ({
    id, source: '', kind: 'branch', prompt: '', answer: '',
    edges: targets.map(target => ({ target, label: target, reason: '' })),
  });
  const nodes = [step('a', 'b', 'missing', 'a'), step('b', 'c', 'a'), step('c', 'b')];
  expect(flowLayers(nodes)).toEqual(nodes.map(node => [node]));
  checkGeometry(nodes, 16);
  expect(flowLayers([])).toEqual([]);
  expect(flowRoutes(nodes, new Map(), 0, 0)).toEqual([]);
});
