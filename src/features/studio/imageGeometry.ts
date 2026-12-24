export type Rect = { x: number; y: number; w: number; h: number };
export type Point = Pick<Rect, 'x' | 'y'>;
export type Region = { id: string; rect: Rect };
export type Geometry = { crop: Rect; regions: Region[]; active: number };
export type Corner = 'nw' | 'ne' | 'sw' | 'se';
export type Gesture = 'draw' | 'move' | Corner;
export const full = { x: 0, y: 0, w: 1, h: 1 };
export const corners: Corner[] = ['nw', 'ne', 'sw', 'se'];
const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(max, n));
export const sameRect = (a: Rect, b: Rect) =>
  a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

// Khung đo là phần hình đã cắt và thu phóng, không bao gồm lề của vùng cuộn.
export function rawRelativePoint(p: Point, box: DOMRect): Point {
  return { x: (p.x - box.left) / box.width, y: (p.y - box.top) / box.height };
}

export function relativePoint(p: Point, box: DOMRect): Point {
  const raw = rawRelativePoint(p, box);
  return { x: clamp(raw.x), y: clamp(raw.y) };
}

export function hitRegion(regions: Rect[], active: number, p: Point) {
  const contains = (r: Rect) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  if (regions[active] && contains(regions[active])) return active;
  for (let i = regions.length - 1; i >= 0; i--) if (contains(regions[i])) return i;
  return -1;
}

export function dragRect(kind: Gesture, r: Rect, start: Point, end: Point): Rect {
  const dx = end.x - start.x, dy = end.y - start.y;
  if (kind === 'draw') return {
    x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), w: Math.abs(dx), h: Math.abs(dy),
  };
  if (kind === 'move') return { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) };
  // Giữ cố định góc đối diện, kể cả khi đặt ngón tay lệch tâm tay nắm.
  const right = r.x + r.w, bottom = r.y + r.h;
  const x = kind.endsWith('w') ? clamp(r.x + dx, 0, right - Math.min(.001, r.w)) : r.x;
  const y = kind.startsWith('n') ? clamp(r.y + dy, 0, bottom - Math.min(.001, r.h)) : r.y;
  return {
    x, y,
    w: dx === 0 ? r.w : kind.endsWith('w') ? right - x : clamp(r.w + dx, Math.min(.001, r.w), 1 - x),
    h: dy === 0 ? r.h : kind.startsWith('n') ? bottom - y : clamp(r.h + dy, Math.min(.001, r.h), 1 - y),
  };
}

export function setCoordinate(r: Rect, key: keyof Rect, value: number): Rect {
  if (key === 'x' || key === 'y') {
    const size = key === 'x' ? 'w' : 'h';
    const offset = clamp(value, 0, .999);
    return { ...r, [key]: offset, [size]: Math.min(r[size], 1 - offset) };
  }
  return { ...r, [key]: clamp(value, .001, 1 - (key === 'w' ? r.x : r.y)) };
}

// Giữ nguyên nhãn trên trang. Không tự cắt bớt hay xóa vùng đã tạo.
export function recrop(current: Geometry, crop: Rect): Geometry | undefined {
  if (sameRect(current.crop, crop)) return current;
  const regions = [];
  for (const { id, rect } of current.regions) {
    const x = (current.crop.x + rect.x * current.crop.w - crop.x) / crop.w;
    const y = (current.crop.y + rect.y * current.crop.h - crop.y) / crop.h;
    const w = rect.w * current.crop.w / crop.w, h = rect.h * current.crop.h / crop.h;
    const epsilon = 1e-10;
    if (Math.min(x, y) < -epsilon || Math.max(x + w, y + h) > 1 + epsilon) return;
    regions.push({ id, rect: {
      x: clamp(x), y: clamp(y), w: Math.min(w, 1 - clamp(x)), h: Math.min(h, 1 - clamp(y)),
    } });
  }
  return { ...current, crop, regions };
}

// Một bước cho mỗi lần thả hoặc xác nhận số. Đáp án và ảnh nằm ngoài lịch sử.
export type History<T> = { past: T[]; current: T; future: T[] };
export function begin<T>(current: T): History<T> {
  return { past: [], current, future: [] };
}
export function commit<T>(state: History<T>, current: T): History<T> {
  if (current === state.current) return state;
  return { past: [...state.past.slice(-49), state.current], current, future: [] };
}
export function step<T>(state: History<T>, redo: boolean): History<T> {
  const { past, current, future } = state;
  const next = redo ? future.at(-1) : past.at(-1);
  if (!next) return state;
  return redo
    ? { past: [...past, current], current: next, future: future.slice(0, -1) }
    : { past: past.slice(0, -1), current: next, future: [...future, current] };
}
