import type { Step } from '../model';

// Chỉ thứ tự xử lý phụ thuộc vào cạnh. Trong cùng tầng vẫn đọc theo thứ tự của gói.
export function flowLayers(nodes: Step[]): Step[][] {
  const pending = new Map(nodes.map(node => [node.id, node]));
  const incoming = new Map(nodes.map(node => [node.id, 0]));
  const depth = new Map(nodes.map(node => [node.id, 0]));
  for (const node of nodes) {
    for (const { target } of node.edges) {
      if (pending.has(target)) incoming.set(target, incoming.get(target)! + 1);
    }
  }
  while (pending.size) {
    const candidates = [...pending.values()];
    // Nếu còn chu trình, lấy bước đầu tiên còn lại và giữ cả cạnh quay lại khi vẽ.
    const node = candidates.find(n => !incoming.get(n.id)) ?? candidates[0];
    pending.delete(node.id);
    for (const { target } of node.edges) {
      if (!pending.has(target)) continue;
      depth.set(target, Math.max(depth.get(target)!, depth.get(node.id)! + 1));
      incoming.set(target, incoming.get(target)! - 1);
    }
  }
  const layers: Step[][] = [];
  for (const node of nodes) (layers[depth.get(node.id)!] ??= []).push(node);
  return layers;
}

export type FlowBox = { x: number; y: number; width: number; height: number; ports: number[] };
type Link = {
  from: string; to: string; index: number;
  start: FlowBox; end: FlowBox;
  exit: number; entry: number; // Khe dọc bên phải bước nguồn và bên trái bước đích.
  y: number; destY: number;
  via: 'top' | 'bottom' | 'direct';
  outerY: number; exitX: number; entryX: number;
};

// Đường đi xa nhất nằm ngoài cùng, chừa phía trong cho các nhánh ngắn hơn.
function outerLanes(links: Link[], side: 'top' | 'bottom', edge: number, limit: number) {
  const paths = links.filter(l => l.via === side)
    .sort((a, b) => Math.abs(a.entry - a.exit) - Math.abs(b.entry - b.exit));
  paths.forEach((path, i) => {
    path.outerY = edge + (limit - edge) * (i + 1) / (paths.length + 1);
  });
}

// Mỗi đích có các điểm đến riêng, kể cả khi cùng bước có nhiều lựa chọn tới đích đó.
function destinations(links: Link[], box: FlowBox) {
  const incoming = links.filter(l => l.end === box);
  if (!incoming.length) return;
  const order = (link: Link) => link.via === 'direct' ? link.y : link.outerY;
  incoming.sort((a, b) => order(a) - order(b));
  const ports = links.filter(l => l.exit === incoming[0].entry).map(l => l.y);
  const slot = box.height / (incoming.length + 1);
  incoming.forEach((link, i) => {
    const y = box.y + Math.min(22, slot) + Math.min(14, slot) * i;
    // Tránh trùng đoạn ngang với đầu ra của một thẻ ở cột bên trái.
    link.destY = ports.some(p => Math.abs(p - y) < 2) ? y + Math.min(4, slot / 3) : y;
  });
}

// Một khe có cả đường đi thẳng sang cột kế tiếp và hai đầu các đường vòng.
// Đường ra ngoài bám phía trái khe, đường trở vào bám phía phải.
function verticalLanes(links: Link[], gap: number, left: number, right: number) {
  const outgoing = links.filter(l => l.exit === gap && l.via !== 'direct')
    .sort((a, b) => (a.via === 'top' ? a.y : -a.y) - (b.via === 'top' ? b.y : -b.y));
  const direct = links.filter(l => l.exit === gap && l.via === 'direct')
    .sort((a, b) => (a.destY < a.y ? a.y : -a.y) - (b.destY < b.y ? b.y : -b.y));
  const incoming = links.filter(l => l.entry === gap && l.via !== 'direct')
    .sort((a, b) => (a.via === 'top' ? -a.destY : a.destY) - (b.via === 'top' ? -b.destY : b.destY));
  const lanes = [...outgoing, ...direct, ...incoming];
  lanes.forEach((link, i) => {
    const x = left + (right - left) * (i + 1) / (lanes.length + 1);
    if (link.exit === gap) link.exitX = x;
    if (link.entry === gap) link.entryX = x;
  });
}

export function flowRoutes(nodes: Step[], boxes: Map<string, FlowBox>, width: number, height: number) {
  if (!boxes.size || width <= 0 || height <= 0) return [];
  const cards = [...boxes.values()];
  const columns = [...new Set(cards.map(box => box.x))].sort((a, b) => a - b);
  const top = Math.min(...cards.map(box => box.y));
  const bottom = Math.max(...cards.map(box => box.y + box.height));
  const links: Link[] = [];
  for (const node of nodes) {
    const start = boxes.get(node.id);
    if (!start) continue;
    node.edges.forEach(({ target }, index) => {
      const end = boxes.get(target);
      const y = start.ports[index];
      if (!end || !Number.isFinite(y)) return;
      const exit = columns.indexOf(start.x) + 1;
      const entry = columns.indexOf(end.x);
      links.push({ from: node.id, to: target, index, start, end, exit, entry, y,
        destY: 0, via: 'direct', outerY: 0, exitX: 0, entryX: 0 });
    });
  }
  for (const link of links) {
    if (link.exit === link.entry) continue;
    // Ưu tiên phía có ít nhánh phải đi cắt qua hơn, sau đó chọn quãng ngắn hơn.
    let above = 0;
    for (const other of links) {
      if (other.exit === link.exit) above += Math.sign(link.y - other.y);
      if (other.entry === link.entry) above += Math.sign(link.end.y - other.end.y);
    }
    link.via = (above || link.y + link.end.y - top - bottom) < 0 ? 'top' : 'bottom';
  }
  outerLanes(links, 'top', top, 0);
  outerLanes(links, 'bottom', bottom, height);
  for (const card of cards) destinations(links, card);
  for (let gap = 0; gap <= columns.length; gap++) {
    const left = gap ? Math.max(...cards.filter(b => b.x === columns[gap - 1]).map(b => b.x + b.width)) : 0;
    verticalLanes(links, gap, left, columns[gap] ?? width);
  }
  return links.map(({ from, to, index, start, end, y, destY, exitX, entryX, outerY, via }) => {
    const detour = via === 'direct' ? '' : ` V ${outerY} H ${entryX}`;
    const d = `M ${start.x + start.width} ${y} H ${exitX}${detour} V ${destY} H ${end.x}`;
    return { from, to, index, d };
  });
}
