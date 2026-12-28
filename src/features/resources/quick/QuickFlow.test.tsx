import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { QuickDetail } from './model';
import { QuickFlow, type FlowPosition } from './QuickFlow';
import { quantityText } from './quantityText';
import { ReferenceProvider } from './References';

const items = import.meta.glob<Pick<QuickDetail, 'itemId' | 'revisionId'> & { payload: QuickDetail }>(
  '../../../../crates/ash-core/src/resources/quick/v1/items/*.json',
  { eager: true, import: 'default' },
);
const flows = Object.values(items).flatMap(({ payload, itemId, revisionId }) =>
  payload.content.kind === 'flowchart'
    ? [{ item: { ...payload, itemId, revisionId }, nodes: payload.content.nodes }] : []);
const larynx = flows.find(({ item }) => item.itemId === 'quick-co-that-thanh-quan')!;
const remember = vi.fn<(position: FlowPosition) => void>();
let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('article');
  document.body.append(host);
  root = createRoot(host);
  remember.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function show({ item, nodes } = larynx, initial?: FlowPosition) {
  act(() => root.render(
    <ReferenceProvider key={item.itemId} item={item} onSelect={vi.fn()}>
      <QuickFlow nodes={nodes} onRemember={remember} preferMap={false} initial={initial}
        scope={<p className="quick-scope">{item.scope}</p>} />
    </ReferenceProvider>,
  ));
}
const query = (selector: string) => host.querySelector<HTMLButtonElement>(selector)!;
const button = (label: string) => Array.from(host.querySelectorAll('button')).find(b => b.textContent === label)!;
const click = (b: HTMLButtonElement) => act(() => { b.focus(); b.click(); });

it('chỉ giữ phím mũi tên khi sơ đồ thực sự cuộn theo hướng đó', () => {
  show(larynx, { mode: 'map', trail: [larynx.nodes[0].id], zoom: 0 });
  const area = query('.quick-map');
  let top = 0;
  Object.defineProperty(area, 'scrollTop', {
    get: () => top,
    set: (n: number) => { top = Math.max(0, Math.min(n, 30)); },
  });
  const arrow = (key: string) => area.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  expect(arrow('ArrowUp')).toBe(true);
  expect(arrow('ArrowDown')).toBe(false);
  expect(top).toBe(30);
  expect(arrow('ArrowDown')).toBe(true);
});

it('rút gọn đủ 9 lưu đồ, 59 bước và 66 cạnh theo đúng số và tên của từng bước', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(48);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(48);
  let steps = 0, edges = 0;
  for (const flow of flows) {
    const { nodes } = flow;
    show(flow, { mode: 'map', trail: [nodes[0].id], zoom: 0 });
    expect(query('.quick-map[data-compact] .quick-graph').style.transform).toBe('');
    expect(query('.quick-node, [data-jump], .quick-ref, .quick-explain')).toBeNull();
    const numbered = Array.from(host.querySelectorAll<HTMLButtonElement>('button[data-step]'));
    const names = Array.from(host.querySelectorAll<HTMLButtonElement>('button[data-pick]'));
    const paths = host.querySelectorAll('path[data-from][data-to]');
    steps += numbered.length;
    edges += paths.length;
    expect(numbered).toHaveLength(nodes.length);
    expect(names).toHaveLength(nodes.length);
    nodes.forEach((node, i) => {
      const number = numbered.find(b => b.dataset.step === node.id)!;
      expect(number.textContent).toBe(String(i + 1));
      expect(number.getAttribute('aria-label')).toContain(node.prompt);
      expect(names[i].dataset.pick).toBe(node.id);
      expect(names[i].textContent).toContain(node.prompt);
      expect(names[i].hasAttribute('aria-current')).toBe(i === 0);
    });
    expect(Array.from(paths, p => [p.getAttribute('data-from'), p.getAttribute('data-to')]))
      .toEqual(nodes.flatMap(n => n.edges.map(e => [n.id, e.target])));
  }
  expect([flows.length, steps, edges]).toEqual([9, 59, 66]);
});

it('chọn số hoặc tên để đọc, giữ nhánh đã đi, căn lại và trở về đúng tiêu điểm', () => {
  show();
  expect(button('Bước trước')).toBeUndefined();
  expect(query('h3 + .quick-scope').textContent).toBe(larynx.item.scope);
  click(button('Toàn cảnh'));
  click(button('Vừa khung'));
  expect(document.activeElement).toBe(query('[data-step=b1]'));
  expect(host.querySelectorAll('.quick-scope')).toHaveLength(1);
  click(query('[data-pick=b2]'));
  expect(document.activeElement).toBe(query('[data-step=b2] h3'));
  expect(query('[data-step=b2] .quick-quantity-text').textContent).toBe('40 cmH₂O');
  expect(query('[data-step=b2] p:not(.quick-scope)').textContent).toBe(larynx.nodes[1].answer);
  click(query('[data-jump=b8]'));
  click(button('Toàn cảnh'));
  expect(document.activeElement).toBe(query('[data-step=b8]'));
  click(button('Bước trước'));
  expect(document.activeElement).toBe(query('[data-step=b2]'));
  click(query('[data-step=b2]'));
  expect(remember).toHaveBeenLastCalledWith({ mode: 'step', trail: ['b1', 'b2'], zoom: 0 });
  click(button('Toàn cảnh'));
  click(query('[aria-label="Phóng to"]'));
  expect(query('output').textContent).toBe('100%');
  expect(document.activeElement).toBe(query('[data-step=b2] h3'));
  click(query('[aria-label="Thu nhỏ"]'));
  expect(query('[aria-label="Thu nhỏ"]').disabled).toBe(true);
  expect(query('output').textContent).toBe('Rút gọn');
  click(button('Căn lại'));
  expect(remember).toHaveBeenLastCalledWith({ mode: 'map', trail: ['b1', 'b2'], zoom: 1 });
});

it('xoay sơ đồ số chỉ đổi trục mũi tên, giữ điểm chọn và không bắt phím bộ gõ', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(48);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(48);
  const position: FlowPosition = { mode: 'map', trail: ['b1', 'b2', 'b8'], zoom: 0.5 };
  show(larynx, position);
  const area = query('.quick-map');
  const current = query('[data-step=b8]');
  current.focus();
  const rotate = (direction: string) => act(() => {
    query('.quick-graph').style.flexDirection = direction;
    window.dispatchEvent(new Event('resize'));
  });
  rotate('column');
  expect(query('.quick-routes g').getAttribute('transform')).toBe('matrix(0 1 1 0 0 0)');
  expect(query('path[data-from=b2][data-to=b8]')).toBeTruthy();
  rotate('row');
  expect(query('.quick-routes g').hasAttribute('transform')).toBe(false);
  expect(document.activeElement).toBe(current);
  expect(remember).toHaveBeenLastCalledWith(position);
  area.focus();
  const right = (options: KeyboardEventInit) => area.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true, ...options }));
  expect(right({ isComposing: true })).toBe(true);
  expect(right({ keyCode: 229 })).toBe(true);
  expect(right({})).toBe(false);
});

it('giữ nguyên văn, dấu so sánh, khoảng số và đơn vị trong từng cụm', () => {
  const text = 'N2O · > 1 000 mL, 1–1,5 mg/kg, 80–90 mmHg, 6 đơn vị, 24 giờ, 47 mmHg ở 37°C.';
  act(() => root.render(<p>{quantityText(text)}</p>));
  expect(host.textContent).toBe(text);
  expect(query('sub').textContent).toBe('2');
  expect(Array.from(host.querySelectorAll('.quick-quantity-text'), el => el.textContent)).toEqual([
    '> 1 000 mL', '1–1,5 mg/kg', '80–90 mmHg', '6 đơn vị', '24 giờ', '47 mmHg', '37°C',
  ]);
});
