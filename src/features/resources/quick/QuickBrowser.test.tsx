import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { __resetStoreGenerationForTest, invalidateStoreGeneration } from '../../../lib/storeGeneration';
import { ashApi } from '../../../lib/tauriApi';
import { searchQuick } from './catalog';
import type { QuickReturn } from './QuickBrowser';
import { readSourceCss } from '../../../styles/testCss';
import { banner, create, type Detail } from '../model';
import { Resources, type ResourceInitialTarget } from '../Resources';
import { type QuickCatalog, type QuickDetail, type QuickSummary } from './model';
import drug from '../../../../crates/ash-core/src/resources/quick/tests/drug.json';
import formula from '../../../../crates/ash-core/src/resources/quick/tests/formula.json';
import score from '../../../../crates/ash-core/src/resources/quick/tests/score.json';
import flow from '../../../../crates/ash-core/src/resources/quick/tests/flow.json';

vi.mock('@tauri-apps/api/core', async importOriginal => ({
  ...await importOriginal<typeof import('@tauri-apps/api/core')>(), invoke: vi.fn(),
}));

const payloads = { drug, formula, score, flowchart: flow };
const link = { itemId: 'station', revisionId: 'rev', sha256: 'a'.repeat(64) };
function group(kind: QuickSummary['kind'], count: number, name: string): QuickSummary[] {
  return Array.from({ length: count }, (_, index) => ({
    itemId: kind + index, revisionId: 'v1', kind, title: name + ' ' + index,
    group: 'Nhóm ' + kind, aliases: [], r1: null,
  }));
}
function pack(): QuickCatalog {
  const drugs = group('drug', 25, 'Thuốc');
  const formulas = group('formula', 11, 'Công thức');
  const flows = group('flowchart', 9, 'Lưu đồ');
  drugs[0].aliases = ['Đối chiếu', 'Comparison', 'DTC'];
  drugs[1].aliases = ['Đổi đơn vị µ', 'BC'];
  formulas[0].aliases = ['DTC'];
  flows[0].aliases = ['DTC'];
  flows[0].r1 = link;
  return { items: [...drugs, ...formulas, ...group('score', 1, 'Điểm'), ...flows], skipped: 0 };
}
function read(summary: QuickSummary) {
  const { language, reviewedOn, payload } = payloads[summary.kind as keyof typeof payloads];
  return structuredClone({ ...payload, ...summary, language, reviewedOn }) as unknown as QuickDetail;
}

let host: HTMLDivElement, root: Root, catalog: QuickCatalog, station: Detail;
let resolveDetail: (summary: QuickSummary) => QuickDetail | Promise<QuickDetail>;
const mock = vi.mocked(invoke);
const exit = vi.fn();
const calls = (op: string) => mock.mock.calls.filter(([key]) => key === op);
const menu = () => Array.from(host.querySelectorAll<HTMLButtonElement>('.quick-entry'));
const page = () => host.querySelector<HTMLElement>('.quick-page');
const search = () => host.querySelector<HTMLInputElement>('input[type=search]')!;
const button = (label: string) => Array.from(host.querySelectorAll('button')).find(b => b.textContent === label)!;
const click = (element: HTMLElement) => act(async () => { element.focus(); element.click(); });
const back = () => act(async () => { window.dispatchEvent(new Event('resource-back', { cancelable: true })); });
const mount = (initial?: ResourceInitialTarget) => act(async () => {
  root.render(<StrictMode><Resources openBook={vi.fn()} exit={exit} initial={initial} /></StrictMode>);
});
function type(value: string) {
  act(() => {
    const input = search();
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const enter = (options: KeyboardEventInit = {}) => act(async () => {
  search().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...options }));
});

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  exit.mockReset();
  catalog = pack();
  resolveDetail = read;
  const payload = create('osce').payload;
  payload.title = 'Trạm tích hợp';
  station = {
    itemId: link.itemId, heads: [{ revisionId: link.revisionId, updated: 1, deleted: false, payload }],
    pack: { packVersion: 'R1', reviewedOn: '2026-12-25', ...link }, notes: [], due: null, history: [],
  };
  mock.mockReset().mockImplementation(async (op, args) => {
    if (op === 'quick_list') return catalog;
    if (op === 'quick_get') return resolveDetail(catalog.items.find(i => i.itemId === (args as QuickSummary).itemId)!);
    if (op === 'resource_get') return station;
    if (op === 'resource_list') return { items: [], drafts: [], total: 0, pending: 0, packErrors: [] };
    throw new Error(op);
  });
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  __resetStoreGenerationForTest();
  vi.useRealTimers();
});

it('ẩn Tra nhanh khi gói trống hoặc trạm chưa tạm dừng, vẫn cho vào OSCE', async () => {
  catalog.items = [];
  await mount();
  expect(button('Tra nhanh')).toBeUndefined();
  expect(button('Lưu đồ OSCE').getAttribute('aria-checked')).toBe('true');
  await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  expect(calls('resource_list')).toHaveLength(1);
  act(() => root.unmount());
  root = createRoot(host);
  mock.mockRejectedValueOnce('osce_active');
  await mount();
  expect(button('Tra nhanh')).toBeUndefined();
  expect(calls('quick_get')).toHaveLength(0);
});

it('mặc định Tra nhanh, lọc 25/12/9 theo nhóm, không tự mở lượt luyện', async () => {
  catalog.skipped = 2;
  catalog.pausedRun = 'paused';
  await mount();
  expect(host.querySelector('.rs-banner')?.textContent).toBe(banner);
  expect(host.querySelector('.rs-tabs button')).toBe(button('Tra nhanh'));
  expect(button('Tra nhanh').getAttribute('aria-checked')).toBe('true');
  expect(button('Mở lại lượt OSCE')).toBeDefined();
  expect(host.textContent).toContain('Không mở được 2 mục');
  expect(menu()).toHaveLength(25);
  await click(button('Công thức'));
  expect(menu()).toHaveLength(12);
  expect(menu().at(-1)?.textContent).toContain('Điểm');
  await click(button('Lưu đồ'));
  expect(menu()).toHaveLength(9);
  await act(async () => { await vi.advanceTimersByTimeAsync(120); });
  expect(mock.mock.calls).toEqual([['quick_list']]);
});

it('đọc một cột giữ cảnh báo, chuyển tiêu điểm đến liều rồi trở về tên bài và danh mục', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(412);
  await mount();
  await click(menu()[0]);
  expect(host.querySelector('.rs-banner')?.textContent).toBe(banner);
  expect(host.querySelector('.quick-compact-bar')).toBeTruthy();
  await click(button('Bảng liều'));
  expect(document.activeElement).toBe(page()!.querySelector('#quick-doses'));
  const panel = page()!;
  act(() => {
    panel.scrollTop = 350;
    panel.dispatchEvent(new Event('scroll'));
  });
  const title = host.querySelector<HTMLButtonElement>('.quick-current')!;
  expect(title.textContent).toBe('Thuốc 0');
  await click(title);
  expect(document.activeElement).toBe(panel.querySelector('h2'));
  expect(panel.scrollTop).toBe(0);
  await click(button('Danh mục'));
  expect(host.querySelector('.quick-compact-bar')).toBeNull();
  expect(menu()).toHaveLength(25);
});

it('khung hẹp đặt biểu thức hoặc tên bước trước phần phạm vi, mỗi bài giữ đúng một phạm vi', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(320);
  await mount();
  for (const [kind, selector] of [['Công thức', '.quick-equation'], ['Lưu đồ', '.quick-node h3']]) {
    await click(button(kind));
    await click(menu()[0]);
    const scope = page()!.querySelectorAll('.quick-scope');
    expect(scope).toHaveLength(1);
    expect(page()!.querySelector(selector)!.compareDocumentPosition(scope[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await click(button('Danh mục'));
  }
});

it('NFC/NFD, đ, µ, tên khác, tên tắt trùng cả ba nhóm và Enter với Telex/VNI', async () => {
  await mount();
  type('Dtc');
  expect(menu()).toHaveLength(3);
  await enter();
  expect(calls('quick_get')).toHaveLength(0);
  type('không thấy');
  await enter();
  expect(host.querySelector('[role=status]')?.textContent).toContain('Không tìm thấy');
  type('nhom flowchart');
  expect(menu()).toHaveLength(9);
  for (const value of ['doi don vi μ', 'ĐỔI ĐƠN VỊ', 'Đổi đơn vị'.normalize('NFD')]) {
    type(value);
    expect(menu().map(b => b.dataset.item)).toEqual(['drug1']);
  }
  type('comparison');
  await enter({ isComposing: true });
  await enter({ keyCode: 229 });
  await enter({ repeat: true });
  act(() => { search().dispatchEvent(new Event('compositionstart', { bubbles: true })); });
  await enter();
  expect(calls('quick_get')).toHaveLength(0);
  act(() => { search().dispatchEvent(new Event('compositionend', { bubbles: true })); });
  await enter();
  expect(calls('quick_get')).toEqual([['quick_get', { itemId: 'drug0', revisionId: 'v1' }]]);
  expect(document.activeElement).toBe(page()?.querySelector('h2'));
  await back();
  expect(search().value).toBe('comparison');
  expect(document.activeElement).toBe(search());
  expect(exit).not.toHaveBeenCalled();
});

it('giữ nguyên bối cảnh từng ô, nhiều mốc và nguồn phụ, không suy ra tuổi hoặc điền ô khuyết', async () => {
  resolveDetail = item => {
    const next = read(item);
    if (next.content.kind === 'drug') {
      const other = { ...next.content.doses[0], rowId: 'next', displayGroup: 'Khác', unit: 'µg·m⁻²' };
      next.content.doses.push(other);
    }
    return next;
  };
  await mount();
  await click(menu()[0]);
  const rows = page()!.querySelectorAll('.quick-row');
  expect(rows).toHaveLength(2);
  expect(page()!.textContent).not.toContain('Người lớn');
  expect(page()!.querySelector('.quick-doses h3')?.textContent).toBe('Liều chung');
  expect(page()!.textContent).not.toContain('không nêu');
  expect(rows[0].querySelector('[data-row=dose-1]')?.textContent).toContain('Đường B');
  expect(page()!.querySelectorAll('.quick-extra')).toHaveLength(2);
  expect(rows[0].querySelector('[data-row=dose-0] .quick-ref')?.textContent).toContain('Mục giả 5');
  const notes = rows[0].nextElementSibling!.querySelector('[data-notes-for=dose-0]')!;
  expect(notes.getAttribute('aria-colspan')).toBe('3');
  expect(rows[0].querySelector('[role=cell]')?.getAttribute('aria-describedby')).toBe(notes.id);
  expect(rows[0].querySelector('[data-row=dose-1]')?.hasAttribute('aria-describedby')).toBe(false);
  expect(notes.querySelector('.quick-note-target')?.textContent).toContain('Tài liệu giả a');
  expect(notes.querySelector('.quick-note[data-source=b]')?.textContent).toContain('Tài liệu giả b');
  expect(notes.querySelectorAll('.quick-note .quick-ref')).toHaveLength(3);
  expect(notes.textContent).toContain('Câu C.');
  expect(rows[1].querySelector('.quick-empty')?.textContent).toBe('–');
  expect(rows[1].textContent).toContain('µg·m⁻²');
  expect(page()!.textContent).not.toContain('Thiếu dữ liệu thử');
  await click(button('Danh mục'));
  expect(document.activeElement).toBe(menu()[0]);
});

it('biểu thức nhiều trường hợp và thang điểm chỉ đọc, không nhận dữ liệu để tính', async () => {
  await mount();
  await click(button('Công thức'));
  await click(menu()[0]);
  expect(page()!.textContent).toContain('√(x × K)');
  expect(page()!.textContent).toContain('Miền giả');
  expect(page()!.textContent).toContain('Giới hạn mẫu');
  expect(page()!.querySelector('input, select, textarea')).toBeNull();
  expect(button('Mở trong Sổ tay')).toBeUndefined();
  await back();
  await click(menu()[11]);
  expect(page()!.textContent).toContain('Thang điểm');
  expect(page()!.textContent).toContain('Tiêu chí giả');
  expect(page()!.textContent).toContain('Tổng mẫu');
  expect(page()!.textContent).toContain('Kết quả giả');
  expect(page()!.querySelector('input, select, textarea')).toBeNull();
  expect(mock.mock.calls.map(([op]) => op)).toEqual(['quick_list', 'quick_get', 'quick_get']);
});

it('đích Tra nhanh từ Ctrl+K, nhánh đi theo ID và chỉ liên kết sang R1 đúng bản', async () => {
  await mount({ kind: 'quick', itemId: 'flowchart0', revisionId: 'v1', seq: 1 });
  expect(page()!.querySelectorAll('.quick-node')).toHaveLength(1);
  expect(page()!.querySelectorAll('.quick-links button')).toHaveLength(2);
  await click(page()!.querySelectorAll<HTMLButtonElement>('.quick-links button')[1]);
  expect(document.activeElement?.textContent).toBe('Câu mẫu end');
  expect(calls('resource_get')).toHaveLength(0);
  await click(button('Mở trạm OSCE'));
  expect(calls('resource_get')[0][1]).toMatchObject({ request: { itemId: 'station' } });
  expect(button('Lưu đồ OSCE').getAttribute('aria-checked')).toBe('true');
  expect(host.textContent).toContain('Trạm tích hợp');
  expect(calls('osce_start')).toHaveLength(0);
  await click(button('Tra nhanh'));
  expect(page()!.querySelector('h2')?.textContent).toBe('Lưu đồ 0');
  await mount({ id: 'station', seq: 2 });
  expect(button('Lưu đồ OSCE').getAttribute('aria-checked')).toBe('true');
  expect(host.textContent).toContain('Trạm tích hợp');
});

it.each(['revision', 'digest', 'personal', 'conflict'])('chặn liên kết R1 khi đổi %s', async reason => {
  if (reason === 'revision') station.heads[0].revisionId = 'v2';
  if (reason === 'digest') station.pack!.sha256 = 'b'.repeat(64);
  if (reason === 'personal') station.pack = undefined;
  if (reason === 'conflict') station.heads.push(station.heads[0]);
  await mount();
  await click(button('Lưu đồ'));
  await click(menu()[0]);
  await click(button('Mở trạm OSCE'));
  expect(page()).not.toBeNull();
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Phiên bản');
  expect(calls('osce_start')).toHaveLength(0);
});

it('mở công thức R1 từ Tra nhanh và giữ bài tập, ghi chú, từ khóa khi chuyển qua lại', async () => {
  const item = catalog.items.find(row => row.itemId === 'formula8')!;
  item.r1 = link;
  const formula = create('formula').payload;
  formula.title = 'Công thức tích hợp';
  station.heads[0].payload = formula;
  await mount();
  type('Công thức 8');
  await enter();
  await click(button('Mở trong Sổ tay'));
  expect(button('Sổ tay').getAttribute('aria-checked')).toBe('true');
  const field = () => host.querySelector<HTMLInputElement>('.rs-calculator input')!;
  const note = () => host.querySelector<HTMLTextAreaElement>('[aria-label="Ghi chú cá nhân"]')!;
  for (const [el, value] of [[field(), '21'], [note(), 'Nháp thử']] as const) {
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  await click(button('Tra nhanh'));
  expect(page()!.textContent).toContain('Công thức 8');
  await back();
  expect(search().value).toBe('Công thức 8');
  await click(button('Sổ tay'));
  expect(field().value).toBe('21');
  expect(note().value).toBe('Nháp thử');
  expect(calls('resource_note')).toHaveLength(0);
  expect(calls('resource_calculate')).toHaveLength(0);
});

it('mở đúng đích Ctrl+K kế tiếp và bỏ đích sai phiên bản, không chuyển mã tra cứu vào resource_get', async () => {
  await mount({ kind: 'quick', itemId: 'drug0', revisionId: 'v1', seq: 1 });
  await mount({ kind: 'quick', itemId: 'formula0', revisionId: 'v1', seq: 2 });
  expect(page()!.querySelector('h2')?.textContent).toBe('Công thức 0');
  await mount({ kind: 'quick', itemId: 'formula0', revisionId: 'v2', seq: 3 });
  expect(page()).toBeNull();
  expect(host.querySelector('[role=alert]')?.textContent).toContain('đã thay đổi');
  expect(calls('resource_get')).toHaveLength(0);
});

it('màn rộng tự mở thuốc đầu tiên, không tải trạm, giữ danh mục riêng khi đổi tab', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1100);
  catalog.items.reverse();
  await mount();
  expect(page()!.querySelector('h2')?.textContent).toBe('Thuốc 24');
  await click(button('Công thức'));
  await click(menu()[3]);
  const selected = page()!.querySelector('h2')?.textContent;
  await click(button('Lưu đồ OSCE'));
  type('Trạm đang tìm');
  await click(button('Tra nhanh'));
  expect(page()!.querySelector('h2')?.textContent).toBe(selected);
  expect(calls('resource_get')).toHaveLength(0);
  await click(button('Lưu đồ OSCE'));
  expect(search().value).toBe('Trạm đang tìm');
});

it('bỏ qua phản hồi cũ khi đổi mục, tải lại nguồn khi mở lại và bỏ chi tiết khi đổi kho', async () => {
  let finish!: (result: QuickDetail) => void;
  resolveDetail = summary => summary.itemId === 'drug0'
    ? new Promise(resolve => { finish = resolve; }) : read(summary);
  await mount();
  await click(menu()[0]);
  await back();
  await click(menu()[1]);
  await act(async () => { finish(read(catalog.items[0])); });
  expect(page()!.querySelector('h2')?.textContent).toBe('Thuốc 1');
  await back();
  resolveDetail = summary => {
    const changed = read(summary);
    changed.sources[0].title = 'Tên nguồn mới';
    return changed;
  };
  await click(menu()[1]);
  expect(page()!.textContent).toContain('Tên nguồn mới');
  expect(page()!.textContent).not.toContain('Tài liệu giả a');
  act(() => { invalidateStoreGeneration(); });
  expect(page()).toBeNull();
  expect(button('Tra nhanh')).toBeUndefined();
});

it('đặt đúng sách ở từng cột, giữ cả hai ô trống và dòng chỉ có nguồn bổ sung', async () => {
  resolveDetail = summary => {
    const item = read(summary);
    if (item.content.kind === 'drug') {
      const [a, b, c] = item.content.doses;
      item.content.doses = [b, a, { ...c, displayGroup: 'Riêng', level: 'additional', purpose: 'Mục phụ', notes: a.notes }];
    }
    return item;
  };
  await mount();
  await click(menu()[0]);
  const table = page()!.querySelector('[role=table][aria-label="Liều theo nguồn"]')!;
  const headers = Array.from(table.querySelectorAll('[role=columnheader]'), cell => cell.textContent);
  expect(headers.slice(1)).toEqual(['Tài liệu giả a QA', 'Tài liệu giả b QA']);
  const rows = table.querySelectorAll('.quick-row[role=row]');
  expect(rows).toHaveLength(2);
  const cells = rows[0].querySelectorAll('[role=cell]');
  expect(cells[0].querySelector('[data-row]')?.getAttribute('data-row')).toBe('dose-0');
  expect(cells[0].textContent).toContain('Giá trị giả');
  expect(cells[1].querySelector('[data-row]')?.getAttribute('data-row')).toBe('dose-1');
  expect(cells[1].textContent).toContain('Tương đối theo mẫu');
  expect(rows[1].querySelector('[role=rowheader]')?.textContent).toContain('Mục phụ');
  expect(Array.from(rows[1].querySelectorAll('[role=cell] .quick-empty'), el => el.textContent)).toEqual(['–', '–']);
  expect(rows[1].querySelector('[data-row]')).toBeNull();
  expect(rows[1].nextElementSibling?.querySelector('[aria-colspan="2"]')?.textContent)
    .toContain('Tài liệu giả c QA');
  expect(rows[1].nextElementSibling?.querySelector('[data-row=dose-2]')?.textContent).toContain('Mẫu C');
  const notes = rows[1].nextElementSibling!.nextElementSibling!.querySelector('[data-notes-for=dose-2]')!;
  expect(notes.querySelector('.quick-note-target')?.textContent).toContain('Tài liệu giả c QA');
  expect(notes.querySelector('.quick-note-source')?.textContent).toBe('Tài liệu giả b QA');
  expect(rows[1].nextElementSibling?.querySelector('[role=cell]')?.getAttribute('aria-describedby')).toBe(notes.id);
  expect(button('Xem thêm 1 dòng liều')).toBeUndefined();
});

it('xếp nhóm theo đối tượng, giữ điều kiện và ghi chú cạnh từng liều thêm', async () => {
  resolveDetail = summary => {
    const item = read(summary);
    if (item.content.kind === 'drug') {
      const base = item.content.doses[0];
      const contexts = ['sản phụ', 'trẻ sơ sinh', 'người lớn 70 kg', 'trên 60 tuổi', 'trẻ em',
        'chưa tiền mê', 'không nêu', 'không nêu'];
      item.content.doses = contexts.map((population, i) => ({
        ...base, population, displayGroup: String(i), rowId: String(i), unit: i ? 'mcg/kg/phút' : null,
        amount: { ...base.amount, value: i ? '25–75' : '40–80 mcg mỗi 3–5 phút, nếu có điều kiện thử' },
        level: i >= 6 ? 'additional' : 'primary',
      }));
      const time = item.content.onset[0];
      const primary = { ...time, level: 'primary' as const };
      item.content.onset = [primary, primary, time];
      item.content.duration = [primary, time];
    }
    return item;
  };
  await mount();
  await click(menu()[0]);
  const root = page()!;
  const groups = root.querySelectorAll('[role=rowgroup]');
  expect(Array.from(groups, g => g.getAttribute('aria-label'))).toEqual(['Liều chung', 'Người lớn', 'Trẻ em', 'Sản khoa']);
  expect(groups[0].querySelector('.quick-purpose small')?.textContent).toBe('chưa tiền mê');
  expect(groups[1].textContent).toContain('trên 60 tuổi');
  expect(groups[1].textContent).toContain('người lớn 70 kg');
  expect(groups[2].textContent).toContain('trẻ sơ sinh');
  expect(groups[3].querySelector('.quick-quantity strong')).toBeNull();
  expect(groups[3].textContent).toContain('40–80 mcg mỗi 3–5 phút, nếu có điều kiện thử');
  expect(root.querySelector('[data-row="6"]')).toBeNull();
  await click(button('Xem thêm 2 dòng liều'));
  for (const id of [6, 7]) {
    const cell = groups[0].querySelector('[data-row="' + id + '"]')!;
    expect(cell.querySelector('strong')?.textContent).toBe('25–75');
    expect(cell.querySelector('.quick-quantity small')?.textContent).toBe('mcg/kg/phút');
    const notes = groups[0].querySelector('[data-notes-for="' + id + '"]')!;
    expect(cell.getAttribute('aria-describedby')).toBe(notes.id);
    expect(notes.querySelector('.quick-note')?.textContent).toContain('Câu A.');
  }
  expect(root.querySelector('.quick-facts')?.textContent?.match(/Khởi phát/g)).toHaveLength(1);
  expect(root.querySelector('details summary')?.textContent).toContain('Xem thêm 2 mốc thời gian');
  expect(root.querySelector('details .quick-facts')?.children).toHaveLength(2);
});

it('giữ bảng khi lọc trên màn rộng, Escape và Back về nơi gọi', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1100);
  await mount();
  const first = page()!;
  first.scrollTop = 180;
  for (const value of ['DTC', 'không thấy', '']) {
    type(value);
    expect(page()).toBe(first);
    expect(first.scrollTop).toBe(180);
  }
  expect(calls('quick_get')).toHaveLength(1);
  type('BC');
  await enter();
  expect(page()!.querySelector('h2')?.textContent).toBe('Thuốc 1');
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(exit).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(page()!.querySelector('h2'));
  await back();
  expect(exit).toHaveBeenCalledTimes(2);
});

it('không khóa hai tab cũ khi quick_list treo, không đổi tab lúc lệnh trả muộn', async () => {
  let finish!: (result: QuickCatalog) => void;
  mock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await mount();
  expect(button('Tra nhanh')).toBeUndefined();
  expect(button('Sổ tay')).toBeDefined();
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  await act(async () => { await vi.advanceTimersByTimeAsync(80); });
  expect(calls('resource_list')).toHaveLength(1);
  await click(button('Sổ tay'));
  await act(async () => { finish(catalog); });
  expect(button('Sổ tay').getAttribute('aria-checked')).toBe('true');
  expect(button('Tra nhanh').getAttribute('aria-checked')).toBe('false');
});

it('giữ trục chính, nhánh quay lại và nguồn ở từng bước lưu đồ', async () => {
  resolveDetail = summary => {
    const item = read(summary);
    if (item.content.kind === 'flowchart') {
      item.content.nodes[0].edges = item.content.nodes[0].edges.slice(0, 1);
      item.content.nodes[1].edges.unshift({ target: 'start', label: 'Trở lại', reason: '' });
    }
    return item;
  };
  await mount({ kind: 'quick', itemId: 'flowchart0', revisionId: 'v1', seq: 1 });
  await click(button('Toàn cảnh'));
  expect(page()!.querySelectorAll('.quick-layer')).toHaveLength(3);
  expect(page()!.querySelectorAll('.quick-node .quick-ref')).toHaveLength(3);
  const jump = page()!.querySelector<HTMLButtonElement>('button[data-jump=start]')!;
  await click(jump);
  expect(document.activeElement?.textContent).toBe('Câu mẫu start');
  await click(button('Từng bước'));
  await click(button('Bước trước'));
  expect(document.activeElement?.textContent).toBe('Câu mẫu left');
});

it('đổi hướng, thu phóng và mở nguồn không thay đường đã chọn trong lưu đồ', async () => {
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(820);
  resolveDetail = labeled;
  await mount({ kind: 'quick', itemId: 'flowchart0', revisionId: 'v1', seq: 5 });
  expect(button('Toàn cảnh').getAttribute('aria-pressed')).toBe('true');
  await click(page()!.querySelector<HTMLButtonElement>('[data-jump=left]')!);
  await click(page()!.querySelector<HTMLButtonElement>('[data-step=start] .quick-explain')!);
  expect(page()!.querySelectorAll('.quick-explanation')).toHaveLength(1);
  await click(page()!.querySelector<HTMLButtonElement>('[aria-label="Phóng to"]')!);
  expect(page()!.querySelector('output')?.textContent).toBe('125%');
  const area = page()!.querySelector<HTMLElement>('.quick-map')!;
  area.focus();
  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { altKey: true }]) {
    area.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight', ...extra }));
    expect(area.scrollLeft).toBe(0);
  }
  area.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
  expect(area.scrollLeft).toBe(64);
  width.mockReturnValue(390);
  await act(async () => { window.dispatchEvent(new Event('resize')); });
  expect(button('Toàn cảnh').getAttribute('aria-pressed')).toBe('true');
  await click(button('Từng bước'));
  expect(page()!.querySelector('.quick-explanation')).toBeNull();
  await click(page()!.querySelector<HTMLButtonElement>('[data-jump=end]')!);
  const source = page()!.querySelector<HTMLButtonElement>('.quick-node .quick-ref button')!;
  mock.mockResolvedValueOnce({ results: [{ status: 'notInLibrary' }] });
  await click(source);
  await back();
  expect(document.activeElement).toBe(source);
  await click(button('Toàn cảnh'));
  expect(page()!.querySelector('output')?.textContent).toBe('125%');
  await click(button('Bước trước'));
  expect(page()!.querySelector('.quick-node[aria-current]')?.getAttribute('data-step')).toBe('left');
  await click(button('Bước trước'));
  expect(button('Bước trước').disabled).toBe(true);
});

it('về từ Thư viện đưa đích PDF ngoài khung vào tầm nhìn mà không đổi bước', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(3000);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(1400);
  const rect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.matches('[data-step=end] .quick-ref button')) {
      const area = this.closest('.quick-map')!;
      return new DOMRect(2700 - area.scrollLeft, 1100 - area.scrollTop, 60, 48);
    }
    if (this.matches('.quick-map')) return new DOMRect(0, 0, 1600, 800);
    return rect.call(this);
  });
  resolveDetail = labeled;
  const open = vi.fn();
  await act(async () => root.render(<Resources openBook={vi.fn()} openQuickLibrary={open} exit={exit} />));
  await click(button('Lưu đồ'));
  const source = page()!.querySelector<HTMLButtonElement>('[data-step=end] .quick-ref button')!;
  mock.mockResolvedValueOnce({ results: [{ status: 'notInLibrary' }] });
  await click(source);
  await click(button('Đến Thư viện'));
  const [position] = open.mock.calls[0] as [QuickReturn];
  await act(async () => root.render(null));
  await mount({ ...position.target, position, seq: 11 });
  expect(document.activeElement?.id).toBe(source.id);
  const bounds = document.activeElement!.getBoundingClientRect();
  expect(bounds.left).toBeGreaterThanOrEqual(0);
  expect(bounds.right).toBeLessThanOrEqual(1600);
  expect(bounds.top).toBeGreaterThanOrEqual(0);
  expect(bounds.bottom).toBeLessThanOrEqual(800);
  expect(page()!.querySelector('.quick-node[aria-current]')?.getAttribute('data-step')).toBe('start');
  expect(button('Bước trước').disabled).toBe(true);
});

it('giữ ngoặc cần thiết, không lặp hệ số trong bảng ký hiệu', async () => {
  resolveDetail = summary => {
    const item = read(summary);
    if (item.content.kind === 'formula') {
      const x = { kind: 'symbol' as const, id: 'x' };
      const k = { kind: 'coefficient' as const, value: '3', unit: null, anchorIds: ['ref'] };
      item.content.expression = {
        kind: 'binary', op: 'add', left: k,
        right: { kind: 'binary', op: 'multiply', left: k,
          right: { kind: 'binary', op: 'subtract', left: x, right: k } },
      };
    }
    return item;
  };
  await mount({ kind: 'quick', itemId: 'formula0', revisionId: 'v1', seq: 1 });
  expect(page()!.querySelector('.quick-equation')?.textContent).toContain('3 + 3 × (x − 3)');
  expect(page()!.querySelector('tbody')?.textContent).not.toContain('Hệ số');
  expect(page()!.querySelectorAll('.quick-coefficients > span')).toHaveLength(1);
});

it('giữ đích Tra nhanh từ Ctrl+K khi quick_list mất 900 ms', async () => {
  mock.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(catalog), 900)));
  await mount({ kind: 'quick', itemId: 'drug7', revisionId: 'v1', seq: 1 });
  await act(async () => { await vi.advanceTimersByTimeAsync(500); });
  await act(async () => { await vi.advanceTimersByTimeAsync(399); });
  expect(calls('resource_list')).toHaveLength(0);
  expect(button('Sổ tay')).toBeDefined();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(button('Tra nhanh').getAttribute('aria-checked')).toBe('true');
  expect(page()?.querySelector('h2')?.textContent).toBe('Thuốc 7');
  expect(calls('quick_get')).toEqual([['quick_get', { itemId: 'drug7', revisionId: 'v1' }]]);
});

it('tách hàng khác đối tượng dù cùng displayGroup và cùng nhóm tuổi', async () => {
  resolveDetail = summary => {
    const item = read(summary);
    if (item.content.kind === 'drug') {
      const [a, b] = item.content.doses;
      item.content.doses = [{ ...a, population: 'người lớn 70 kg' }, { ...b, population: 'trên 60 tuổi' }];
    }
    return item;
  };
  await mount();
  await click(menu()[0]);
  const rows = page()!.querySelectorAll('[aria-label="Người lớn"] .quick-row');
  expect(rows).toHaveLength(2);
  expect(rows[0].querySelector('[role=rowheader]')?.textContent).toContain('người lớn 70 kg');
  expect(rows[1].querySelector('[role=rowheader]')?.textContent).toContain('trên 60 tuổi');
  expect(rows[0].querySelector('[data-row=dose-1]')).toBeNull();
  expect(rows[1].querySelector('[data-row=dose-0]')).toBeNull();
});

it('giữ nguyên khoảng số, đơn vị, ghi chú và mốc thời gian khi dàn dòng', async () => {
  const value = '40–80 mcg mỗi 3–5 phút, thử 2 đơn vị/kg';
  resolveDetail = summary => {
    const item = read(summary);
    if (item.content.kind === 'drug') {
      const [a, b] = item.content.doses;
      item.content.doses = [
        { ...a, amount: { ...a.amount, value: '0,15–0,25' }, unit: 'mcg/kg/phút',
          notes: [{ ...a.amount, value: 'Mẫu N2O 0,005–0,03 mcg/kg/giờ.' }] },
        { ...b, amount: { ...b.amount, value }, unit: null },
      ];
      const onset = item.content.onset[0];
      item.content.onset = [{ ...onset, time: { ...onset.time, value: '1–2 phút' } }];
      item.content.duration = [{ ...onset, condition: 'Thử với 1,5–2,5 mg/kg' }];
    }
    return item;
  };
  await mount();
  await click(menu()[0]);
  const style = document.createElement('style');
  style.textContent = readSourceCss('src/features/resources/quick/quick.css');
  host.append(style);
  const first = page()!.querySelector('[data-row=dose-0]')!;
  const notes = page()!.querySelector('[data-notes-for=dose-0]')!;
  expect(getComputedStyle(first.querySelector('.quick-quantity')!).flexWrap).toBe('wrap');
  for (const atom of page()!.querySelectorAll('.quick-quantity > strong, .quick-quantity > small:not(.quick-ref), .quick-unbroken')) {
    expect(getComputedStyle(atom).whiteSpace).toBe('nowrap');
  }
  expect(first.querySelector('.quick-quantity > strong')?.textContent).toBe('0,15–0,25');
  expect(first.querySelector('.quick-quantity > small')?.textContent).toBe('mcg/kg/phút');
  expect(notes.querySelector('.quick-note')?.textContent).toContain('Mẫu N2O 0,005–0,03 mcg/kg/giờ.');
  expect(notes.querySelector('sub')?.textContent).toBe('2');
  const plain = page()!.querySelector('[data-row=dose-1] .quick-quantity > span')!;
  expect(plain.textContent).toBe(value);
  const parts = (root: Element) => Array.from(root.querySelectorAll('.quick-unbroken'), e => e.textContent);
  expect(parts(plain)).toEqual(['40–80', '3–5', 'đơn vị/kg']);
  expect(parts(notes)).toEqual(['N2O', '0,005–0,03', 'mcg/kg/giờ']);
  expect(parts(page()!.querySelector('.quick-facts')!)).toEqual(['1–2', '1,5–2,5', 'mg/kg']);
});

it('bọc trọn biểu thức của mỗi trường hợp, gom hệ số có cùng nguồn', async () => {
  resolveDetail = summary => {
    const item = read(summary);
    if (item.content.kind === 'formula') {
      const id = { kind: 'symbol' as const, id: 'x' };
      const coefficient = (value: string) => ({ kind: 'coefficient' as const, value, unit: null, anchorIds: ['ref'] });
      item.content.expression = {
        kind: 'cases',
        branches: ['A', 'B'].map((condition, index) => ({
          condition, anchorIds: ['ref'], expression: {
            kind: 'binary', op: 'add', left: coefficient(String(index + 1)),
            right: { kind: 'binary', op: 'subtract',
              left: { kind: 'binary', op: 'divide', left: id, right: coefficient('2,54') },
              right: coefficient('60') },
          },
        })),
      };
    }
    return item;
  };
  await mount({ kind: 'quick', itemId: 'formula0', revisionId: 'v1', seq: 1 });
  const cases = page()!.querySelectorAll('.quick-cases > span');
  expect(cases).toHaveLength(2);
  for (const [i, branch] of Array.from(cases).entries()) {
    expect(branch.childNodes).toHaveLength(2);
    const expression = branch.lastElementChild!;
    expect(expression.querySelector('.quick-fraction')).not.toBeNull();
    expect(expression.textContent).toBe((i + 1) + ' + xchia cho2,54 − 60');
  }
  expect(page()!.querySelectorAll('.quick-coefficients .quick-ref')).toHaveLength(1);
});

const viLabel = { editionId: 'viet', language: 'vi' as const, edition: 'I', number: 3 };
const enLabel = { editionId: 'anh', language: 'en' as const, edition: 'II', number: 9 };
function labeled(summary: QuickSummary) {
  const item = read(summary);
  for (const a of item.anchors) {
    a.labels = [enLabel, viLabel];
    a.location = 'tr. 678, vị trí không dùng để nhảy';
  }
  return item;
}

it.each(['drug', 'formula', 'score', 'flowchart'] as const)('nút trang tại từng vị trí %s, giữ cả nguồn trùng nhãn', async kind => {
  resolveDetail = summary => {
    const item = labeled(summary);
    if (item.content.kind === 'drug') {
      const amount = item.content.doses[0].amount;
      const anchor = item.anchors.find(a => a.anchorId === amount.anchorIds[0])!;
      item.anchors.push({ ...anchor, anchorId: 'other', labels: [viLabel, { ...viLabel, number: 4 }] });
      amount.anchorIds = [anchor.anchorId, 'other'];
    }
    return item;
  };
  await mount({ kind: 'quick', itemId: kind + 0, revisionId: 'v1', seq: 3 });
  const refs = page()!.querySelectorAll<HTMLButtonElement>('.quick-ref button');
  expect(refs.length).toBeGreaterThan(0);
  expect(new Set(Array.from(refs, b => b.id)).size).toBe(refs.length);
  expect(page()!.querySelectorAll('.quick-ref:not(:has(button))')).toHaveLength(0);
  expect(page()!.textContent).not.toContain('678');
  if (kind === 'drug') {
    const amounts = page()!.querySelectorAll<HTMLButtonElement>('[data-row=dose-0] .quick-quantity button');
    expect(Array.from(amounts, b => b.textContent)).toEqual(['3', '3', '4']);
    await act(async () => amounts[0].focus());
    for (const extra of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, { ctrlKey: true }]) {
      amounts[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight', ...extra }));
      expect(document.activeElement).toBe(amounts[0]);
    }
    amounts[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    expect(document.activeElement).toBe(amounts[1]);
    mock.mockResolvedValueOnce({ results: [{ status: 'differentEdition' }] });
    await click(amounts[2]);
    expect(calls('quick_source').at(-1)?.[1]).toMatchObject({ anchorId: 'other', preview: { editionId: 'viet' } });
    expect(host.textContent).toContain('Khác bản PDF');
    expect(host.querySelector('.pdf-reader')).toBeNull();
    await back();
    expect(document.activeElement).toBe(amounts[2]);
  }
});

it('giữ thứ tự neo của ô liều khi nhiều đoạn cùng một trang có thứ tự khai báo khác', async () => {
  resolveDetail = summary => {
    const item = labeled(summary);
    if (item.content.kind === 'drug') {
      const [a, b] = item.anchors;
      item.content.doses[0].amount.anchorIds = [b.anchorId, a.anchorId];
    }
    return item;
  };
  await mount({ kind: 'quick', itemId: 'drug0', revisionId: 'v1', seq: 41 });
  await click(page()!.querySelector<HTMLButtonElement>('.quick-explain')!);
  const ids = Array.from(page()!.querySelectorAll('.quick-origin [data-anchor]'), el => el.getAttribute('data-anchor'));
  const [a, b] = drug.payload.anchors;
  expect(ids.slice(0, 2)).toEqual([b.anchorId, a.anchorId]);
});

it('chỉ dựng một phần chi tiết, trả đúng nguồn khi đóng PDF và nút khi Back', async () => {
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(760);
  resolveDetail = labeled;
  await mount();
  const panel = page()!;
  const trigger = panel.querySelector<HTMLButtonElement>('.quick-explain')!;
  await click(trigger);
  expect(panel.querySelectorAll('.quick-explanation')).toHaveLength(1);
  const source = panel.querySelector<HTMLButtonElement>('.quick-rail .quick-ref button')!;
  mock.mockResolvedValueOnce({ results: [{ status: 'differentEdition' }] });
  await click(source);
  expect(panel.querySelector('.quick-explanation')).toBeNull();
  expect(trigger.disabled).toBe(true);
  expect(document.activeElement).toBe(host.querySelector('.quick-source .quick-heading'));
  const divider = host.querySelector<HTMLElement>('.quick-divider')!;
  await act(async () => {
    divider.focus();
    divider.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(divider.getAttribute('aria-valuenow')).toBe('52');
  expect(document.activeElement).toBe(divider);
  expect(menu()).toHaveLength(0);
  await back();
  expect(document.activeElement?.id).toBe(source.id);
  width.mockReturnValue(720);
  await act(async () => { window.dispatchEvent(new Event('resize')); });
  expect(panel.querySelectorAll('.quick-explanation')).toHaveLength(1);
  expect(panel.querySelector('.quick-body .quick-explanation')).toBeTruthy();
  expect(document.activeElement?.id).toBe(source.id);
  await back();
  expect(document.activeElement).toBe(trigger);
  expect(panel.querySelector('.quick-explanation')).toBeNull();
});

it('giữ tiêu điểm nguồn ví dụ khi đổi cột và trở về từ Thư viện', async () => {
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(760);
  resolveDetail = labeled;
  const open = vi.fn();
  await act(async () => root.render(<Resources openBook={vi.fn()} openQuickLibrary={open} exit={exit} />));
  await click(button('Công thức'));
  const source = page()!.querySelector<HTMLButtonElement>('.quick-rail .quick-examples .quick-ref button')!;
  await act(async () => source.focus());
  for (const w of [720, 1600]) {
    width.mockReturnValue(w);
    await act(async () => { window.dispatchEvent(new Event('resize')); });
    expect(document.activeElement?.id).toBe(source.id);
    expect(page()!.querySelectorAll('.quick-examples')).toHaveLength(1);
  }
  page()!.scrollTop = 325;
  mock.mockResolvedValueOnce({ results: [{ status: 'notInLibrary' }] });
  await click(document.getElementById(source.id)!);
  expect(document.activeElement).toBe(host.querySelector('.quick-source .quick-heading'));
  await click(button('Đến Thư viện'));
  const [position] = open.mock.calls[0] as [QuickReturn];
  await act(async () => root.render(null));
  await mount({ ...position.target, position, seq: 9 });
  expect(page()!.scrollTop).toBe(325);
  expect(document.activeElement?.id).toBe(source.id);
});

it('trở về từ Thư viện giữ cả vị trí bài và tiêu điểm nguồn nằm ở cột chi tiết', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1600);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(760);
  resolveDetail = labeled;
  const open = vi.fn();
  await act(async () => root.render(<Resources openBook={vi.fn()} openQuickLibrary={open} exit={exit} />));
  await click(page()!.querySelector<HTMLButtonElement>('.quick-explain')!);
  page()!.scrollTop = 925;
  const source = page()!.querySelector<HTMLButtonElement>('.quick-rail .quick-ref button')!;
  mock.mockResolvedValueOnce({ results: [{ status: 'notInLibrary' }] });
  await click(source);
  await click(button('Đến Thư viện'));
  const [position] = open.mock.calls[0] as [QuickReturn];
  await act(async () => root.render(null));
  await mount({ ...position.target, position, seq: 9 });
  expect(page()!.scrollTop).toBe(925);
  expect(document.activeElement?.id).toBe(source.id);
});

it('màn rộng đóng mốc thời gian trước khi thoát, trả tiêu điểm về tiêu đề nếu nút nguồn đã ẩn', async () => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1100);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(640);
  resolveDetail = summary => {
    const item = labeled(summary);
    if (item.content.kind === 'drug') {
      const time = item.content.onset[0];
      item.content.onset = [{ ...time, level: 'primary' }, time];
    }
    return item;
  };
  await mount();
  const details = page()!.querySelector('details')!;
  const summary = details.querySelector('summary')!;
  await click(summary);
  await back();
  expect(details.open).toBe(false);
  expect(document.activeElement).toBe(summary);
  expect(exit).not.toHaveBeenCalled();

  await click(summary);
  mock.mockResolvedValueOnce({ results: [{ status: 'notInLibrary' }] });
  await click(details.querySelector<HTMLButtonElement>('.quick-ref button')!);
  await click(summary);
  expect(details.open).toBe(false);
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Đóng khung đọc"]')!);
  expect(document.activeElement).toBe(page()!.querySelector('h2'));
  await back();
  expect(exit).toHaveBeenCalledTimes(1);
});

it('thiếu sách đi kệ không kèm đích, trở về đúng dòng bổ sung, giữ nhóm, từ khóa và tiêu điểm', async () => {
  resolveDetail = summary => {
    const item = labeled(summary);
    if (item.content.kind === 'drug') {
      const doses = item.content.doses;
      for (const rowId of ['x', 'y']) {
        doses.push({ ...doses[0], rowId, displayGroup: rowId, level: 'additional' });
      }
    }
    return item;
  };
  const open = vi.fn();
  await act(async () => root.render(<Resources openBook={vi.fn()} openQuickLibrary={open} exit={exit} />));
  type('comparison');
  await enter();
  await click(button('Xem thêm 2 dòng liều'));
  const row = page()!.querySelector<HTMLButtonElement>('[data-row="y"] button')!;
  mock.mockResolvedValueOnce({ results: [{ status: 'notInLibrary' }] });
  await click(row);
  expect(host.textContent).toContain('Chưa có bản này');
  await click(button('Đến Thư viện'));
  const [position, target] = open.mock.calls[0] as [QuickReturn, unknown];
  expect(target).toBeUndefined();
  expect(position.query).toBe('comparison');
  expect(position.focus?.id).toBe(row.id);
  await act(async () => root.render(null));
  await mount({ ...position.target, position, seq: 7 });
  expect(document.activeElement?.id).toBe(row.id);
  expect(button('Thu gọn')).toBeDefined();
  await back();
  expect(search().value).toBe('comparison');
});

it('mở một chạm đúng trang, xoay giữ reader, chuyển Anh bằng ánh xạ riêng rồi mở Thư viện', async () => {
  resolveDetail = labeled;
  const open = vi.fn();
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1050);
  const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(620);
  vi.spyOn(ashApi, 'libraryGetPageMetricsWindow').mockResolvedValue([]);
  vi.spyOn(ashApi, 'libraryCloseBook').mockResolvedValue(undefined);
  const result = (label: typeof enLabel | typeof viLabel) => {
    const bookId = label.editionId;
    const rects = [{ x: label === viLabel ? 0.1 : 0.4, y: 0.2, w: 0.2, h: 0.1 }];
    const doc = { bookId, fileSha256: 'a'.repeat(64), pageCount: 10, storeGeneration: 1 };
    return {
      storeGeneration: 1, preview: { ...doc, handleId: 'tmp-' + bookId, firstPageWidthPt: 400, firstPageHeightPt: 600 },
      results: [{ ...doc, ...label, status: 'verified', title: 'Sách thử', pages: [
        { pdfPage: 2, pageIndex: 1, rects: [] }, { pdfPage: label.number, pageIndex: label.number - 1, rects },
      ] }],
    };
  };
  await act(async () => root.render(<Resources openBook={vi.fn()} openQuickLibrary={open} exit={exit} />));
  const row = page()!.querySelector<HTMLButtonElement>('.quick-quantity button')!;
  mock.mockResolvedValueOnce(result(viLabel));
  await click(row);
  const reader = host.querySelector('.pdf-reader');
  expect(reader?.querySelector('[data-page-canvas="2"] [data-source-rect]')).toBeTruthy();
  expect(document.activeElement).toBe(row);
  expect(host.querySelector('.quick-layout')?.getAttribute('data-reader')).toBe('side');
  row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  expect(document.activeElement).toBe(reader?.querySelector('.ash-paper-surface'));
  const rootStyle = document.documentElement.style;
  const previous = rootStyle.fontSize;
  try {
    for (const [w, h, size, mode] of [
      [1440, 900, 16, 'side'], [1200, 752, 16, 'side'], [1024, 768, 16, 'side'],
      [752, 1200, 16, 'stack'], [390, 844, 16, null], [390, 844, 32, null],
      [1200, 752, 32, null], [1200, 752, 16, 'side'],
    ] as const) {
      width.mockReturnValue(w);
      height.mockReturnValue(h);
      rootStyle.fontSize = size + 'px';
      await act(async () => { window.dispatchEvent(new Event('resize')); });
      expect(host.querySelector('.quick-layout')?.getAttribute('data-reader')).toBe(mode);
      expect(host.querySelector('.pdf-reader')).toBe(reader);
    }
  } finally {
    rootStyle.fontSize = previous;
  }
  expect(calls('quick_source')).toHaveLength(1);
  mock.mockResolvedValueOnce(result(enLabel));
  await click(button('Bản Anh · 9'));
  expect(calls('quick_source')[1][1]).toMatchObject({ preview: { editionId: 'anh', currentHandleId: 'tmp-viet' } });
  expect(host.querySelector('[data-page-canvas="8"] [data-source-rect]')).toBeTruthy();
  await click(button('Mở trong Thư viện'));
  expect(open.mock.calls[0][1]).toMatchObject({ bookId: 'anh', pageIndex: 8, highlightId: null, matchRects: [{ x: 0.4 }] });
  expect(calls('library_save_reading_position')).toHaveLength(0);
  await back();
  expect(document.activeElement).toBe(row);
  expect(ashApi.libraryCloseBook).toHaveBeenCalledTimes(2);
});

it('gói thật 46/46 mục (25/12/9) đạt p95 tìm danh mục < 100 ms và dựng sạch trên 3 giao diện', async () => {
  vi.useRealTimers();
  interface RawQuickFile {
    itemId: string;
    revisionId: string;
    reviewedOn: string;
    language: 'vi';
    payload: {
      title: string;
      aliases: string[];
      group: string;
      r1?: QuickSummary['r1'];
      scope: string;
      content: QuickDetail['content'];
      sources: QuickDetail['sources'];
      anchors: Array<{
        anchorId: string;
        sourceId: string;
        location: string;
        pages: Array<{ editionId: string; pdfPage: number; printedLabel?: string }>;
      }>;
    };
  }
  const modules = import.meta.glob<RawQuickFile>(
    '../../../../crates/ash-core/src/resources/quick/v1/items/*.json',
    { eager: true, import: 'default' },
  );
  const rawList = Object.values(modules).sort((a, b) => a.itemId.localeCompare(b.itemId));
  expect(rawList).toHaveLength(74);

  const realDetails = new Map<string, QuickDetail>();
  const realSummaries: QuickSummary[] = rawList.map(raw => {
    expect(raw.revisionId).toMatch(/^[0-9a-f-]{36}$/);
    const p = raw.payload;
    const summary: QuickSummary = {
      itemId: raw.itemId,
      revisionId: raw.revisionId,
      kind: p.content.kind,
      title: p.title,
      aliases: p.aliases,
      group: p.group,
      r1: p.r1 ?? null,
    };
    realDetails.set(raw.itemId, {
      ...summary,
      language: raw.language,
      scope: p.scope,
      reviewedOn: raw.reviewedOn,
      content: p.content,
      sources: p.sources,
      anchors: p.anchors.map(a => ({
        anchorId: a.anchorId,
        sourceId: a.sourceId,
        location: a.location,
        labels: a.pages.map(pg => ({
          edition: pg.editionId,
          editionId: pg.editionId,
          language: pg.editionId.endsWith('_en') || pg.editionId.endsWith('_en_b') ? 'en' : 'vi',
          number: pg.pdfPage,
          printedLabel: pg.printedLabel ?? '',
        })),
      })),
    });
    return summary;
  });

  expect(realSummaries.filter(i => i.kind === 'drug')).toHaveLength(25);
  expect(realSummaries.filter(i => i.kind === 'formula' || i.kind === 'score')).toHaveLength(12);
  expect(realSummaries.filter(i => i.kind === 'flowchart')).toHaveLength(9);
  expect(realSummaries.filter(i => i.kind === 'guideline')).toHaveLength(28);

  const queries = [
    'propofol', 'ketamine', 'midazolam', 'fentanyl', 'remifentanil',
    'gian co', 'sugammadex', 'lidocaine', 'ropivacaine', 'epinephrine',
    'phenylephrine', 'ondansetron', 'naloxone', 'apfel', 'ibw',
    'anion gap', '4-2-1', 'noi khi quan tre em', 'co that thanh quan', 'phan ve',
    'tang than nhiet ac tinh', 'ngo doc thuoc te', 'chay mau lon', 'te tuy song', 'µg',
    'asra 2025', 'rivaroxaban', 'glp-1', 'puma 2022', 'aabb 2025', 'das 2025',
  ];
  const samples: number[] = [];
  for (let round = 0; round < 10; round++) {
    for (const q of queries) {
      const t0 = performance.now();
      const hits = searchQuick(realSummaries, q);
      samples.push(performance.now() - t0);
      if (q !== 'µg') expect(hits.length).toBeGreaterThan(0);
    }
  }
  samples.sort((a, b) => a - b);
  const p50 = samples[Math.floor((samples.length - 1) * 0.5)];
  const p95 = samples[Math.floor((samples.length - 1) * 0.95)];
  expect(p95).toBeLessThan(100);
  expect(p50).toBeLessThan(20);
  console.info(`STEP6_SEARCH_QUICK_MS=${JSON.stringify({ samples: samples.length, p50: Number(p50.toFixed(4)), p95: Number(p95.toFixed(4)) })}`);

  catalog = { items: realSummaries, skipped: 0 };
  resolveDetail = s => realDetails.get(s.itemId)!;
  const style = document.createElement('style');
  style.textContent = readSourceCss('src/features/resources/quick/quick.css');
  document.head.append(style);
  const prevTheme = document.documentElement.getAttribute('data-theme');
  try {
    await mount();
    expect(menu()).toHaveLength(25);
    await click(button('Công thức'));
    expect(menu()).toHaveLength(12);
    await click(button('Lưu đồ'));
    expect(menu()).toHaveLength(9);
    await click(button('Khuyến cáo'));
    expect(menu()).toHaveLength(28);

    const totals = { doses: 0, notes: 0, different: 0 };
    for (const [index, item] of realSummaries.entries()) {
      document.documentElement.setAttribute('data-theme', ['light', 'hybrid', 'dark'][index % 3]);
      await mount({ kind: 'quick', itemId: item.itemId, revisionId: item.revisionId, seq: samples.length + index });
      const panel = page()!;
      expect(panel.querySelector('h2')?.textContent).toBe(item.title);
      const { content, anchors } = realDetails.get(item.itemId)!;
      if (content.kind === 'drug') {
        for (const more of panel.querySelectorAll<HTMLButtonElement>('.quick-more[aria-expanded=false]')) await click(more);
        const amounts = Array.from(panel.querySelectorAll<HTMLElement>('.quick-amount[data-row]'));
        expect(amounts.map(e => e.dataset.row).sort()).toEqual(content.doses.map(d => d.rowId).sort());
        expect(panel.querySelectorAll('.quick-doses .quick-note')).toHaveLength(content.doses.flatMap(d => d.notes).length);
        const checkRefs = (el: Element, ids: string[]) => {
          const expected = ids.flatMap(id => {
            const labels = anchors.find(a => a.anchorId === id)!.labels!;
            const lang = labels.some(l => l.language === 'vi') ? 'vi' : 'en';
            return labels.filter(l => l.language === lang).map(l => [id, l.editionId, l.number]);
          });
          expect(Array.from(el.querySelectorAll('.quick-ref button'), b =>
            JSON.parse(decodeURIComponent(b.id.slice('quick-ref-'.length))).slice(-3))).toEqual(expected);
        };
        for (const dose of content.doses) {
          totals.doses++;
          const amount = amounts.find(el => el.dataset.row === dose.rowId)!;
          expect(amount.querySelector('.quick-quantity')?.textContent).toContain(dose.amount.value);
          if (dose.unit) expect(amount.textContent).toContain(dose.unit);
          checkRefs(amount, dose.amount.anchorIds);
          const group = panel.querySelector('[data-notes-for="' + dose.rowId + '"]');
          if (!dose.notes.length) {
            expect(group).toBeNull();
            continue;
          }
          expect(amount.getAttribute('aria-describedby')).toBe(group!.id);
          const notes = group!.querySelectorAll<HTMLElement>('.quick-note');
          expect(notes).toHaveLength(dose.notes.length);
          dose.notes.forEach((note, i) => {
            totals.notes++;
            if (note.sourceId !== dose.amount.sourceId) totals.different++;
            expect(notes[i].dataset.source).toBe(note.sourceId);
            expect(!!notes[i].querySelector('.quick-note-source')).toBe(
              note.sourceId !== (dose.notes[i - 1]?.sourceId ?? dose.amount.sourceId));
            expect(notes[i].textContent).toContain(note.value);
            checkRefs(notes[i], note.anchorIds);
          });
        }
      } else if (content.kind === 'formula') {
        const rows = panel.querySelectorAll('.quick-symbols tbody tr');
        expect(rows).toHaveLength(content.symbols.length);
        content.symbols.forEach((s, i) => {
          expect(rows[i].querySelector('th')?.textContent).toBe(s.id);
          expect(rows[i].querySelectorAll('td')[1].textContent).toBe(s.domain);
          expect(rows[i].querySelectorAll('td')[2].textContent).toBe(s.unit || '–');
        });
        expect(panel.querySelectorAll('.quick-pair')).toHaveLength(content.reference.length);
        expect(panel.querySelectorAll('.quick-note')).toHaveLength(content.limits.length);
        expect(panel.querySelector('input, select, textarea')).toBeNull();
      } else if (content.kind === 'score') {
        expect(panel.querySelectorAll('.quick-pair')).toHaveLength(content.criteria.length + content.interpretations.length);
        expect(panel.textContent).toContain(content.total);
        expect(panel.querySelector('input, select, textarea')).toBeNull();
      } else if (content.kind === 'guideline') {
        expect(panel.querySelector('.quick-gl-meta')?.textContent).toContain(content.organization);
        expect(panel.querySelector('.quick-gl-meta')?.textContent).toContain(String(content.publishedYear));
        expect(panel.querySelectorAll('.quick-gl-updates .quick-note')).toHaveLength(content.keyUpdates.length);
        expect(panel.querySelectorAll('.quick-gl-rec')).toHaveLength(content.recommendations.length);
        expect(panel.querySelectorAll('.quick-pair')).toHaveLength(content.thresholds?.length ?? 0);
        expect(panel.querySelectorAll('.quick-gl-pitfalls .quick-note')).toHaveLength(content.pitfalls?.length ?? 0);
        expect(panel.querySelector('input, select, textarea')).toBeNull();
      } else {
        const nodes = content.nodes;
        const step = () => panel.querySelector<HTMLElement>('.quick-node[aria-current]')!.dataset.step;
        const checkStep = (node: typeof nodes[number], card: HTMLElement) => {
          expect(card.querySelector('h3')?.textContent).toBe(node.prompt);
          expect(card.querySelector('p')?.textContent).toBe(node.answer);
          expect(card.querySelector('[data-anchor]')?.getAttribute('data-anchor')).toBe(node.source);
          const choices = card.querySelectorAll<HTMLButtonElement>('[data-jump]');
          expect(Array.from(choices, c => c.dataset.jump)).toEqual(node.edges.map(e => e.target));
          node.edges.forEach((edge, j) => {
            expect(choices[j].textContent).toContain(edge.label);
            expect(choices[j].textContent).toContain(edge.reason);
            expect(choices[j].textContent).toContain(nodes.find(n => n.id === edge.target)!.prompt);
          });
        };
        await click(button('Toàn cảnh'));
        expect(panel.querySelectorAll('.quick-node')).toHaveLength(nodes.length);
        for (const node of nodes) {
          const card = panel.querySelector<HTMLElement>('[data-step="' + node.id + '"]')!;
          checkStep(node, card);
          await click(card.querySelector<HTMLButtonElement>('.quick-pick')!);
          for (const [j, edge] of node.edges.entries()) {
            await click(card.querySelectorAll<HTMLButtonElement>('[data-jump]')[j]);
            expect(step()).toBe(edge.target);
            await click(button('Bước trước'));
            expect(step()).toBe(node.id);
          }
          await click(button('Từng bước'));
          expect(panel.querySelectorAll('.quick-node')).toHaveLength(1);
          checkStep(node, panel.querySelector('.quick-node')!);
          for (const [j, edge] of node.edges.entries()) {
            await click(panel.querySelectorAll<HTMLButtonElement>('[data-jump]')[j]);
            expect(step()).toBe(edge.target);
            await click(button('Bước trước'));
            expect(step()).toBe(node.id);
          }
          await click(button('Toàn cảnh'));
        }
        if (item.itemId === 'quick-co-that-thanh-quan') {
          const jump = (id: string) => click(panel.querySelector<HTMLButtonElement>(
            '.quick-node[aria-current] [data-jump="' + id + '"]')!);
          await click(panel.querySelector<HTMLButtonElement>('[data-step=b2] .quick-pick')!);
          await jump('b8');
          await click(button('Bước trước'));
          expect(step()).toBe('b2');
          await jump('b3');
          await jump('b8');
          await click(button('Từng bước'));
          await click(button('Bước trước'));
          expect(step()).toBe('b3');
        }
      }
      const ids = Array.from(panel.querySelectorAll('[id]'), el => el.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
    expect(totals).toEqual({ doses: 478, notes: 383, different: 20 });
  } finally {
    style.remove();
    if (prevTheme === null) document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', prevTheme);
  }
}, 60000);

it('tab Khuyến cáo hiển thị GuidelineView, tìm theo aliases an toàn Telex/VNI, mở trang PDF giáo trình và nối cầu R2', async () => {
  const r2StationLink = {
    itemId: 'r2-osce-station',
    revisionId: 'r2-rev-1',
    sha256: 'b'.repeat(64),
    targetKind: 'osce' as const,
  };
  const glSummary: QuickSummary = {
    itemId: 'quick-gl-asra-2025',
    revisionId: 'gl-rev-1',
    kind: 'guideline' as QuickSummary['kind'],
    title: 'ASRA 2025 · Thuốc chống huyết khối và gây tê vùng',
    group: 'Gây tê vùng & Đau',
    aliases: ['rivaroxaban', 'DOAC', 'khuyến cáo chống đông'],
    r1: r2StationLink,
  };
  const glDetail: QuickDetail = {
    ...glSummary,
    language: 'vi',
    reviewedOn: '2026-12-28',
    scope: 'Phục vụ học tập, không thay thế phác đồ lâm sàng (non-CDS).',
    sources: [
      {
        sourceId: 'asra2025',
        title: 'ASRA Antithrombotic Guidelines',
        edition: '5th Ed',
        version: '2025',
        author: 'ASRA Task Force',
        location: 'Bảng DOAC & P2Y12',
        url: '',
        checked: '2026-12-28',
        rights: 'Tóm tắt học tập ngoại tuyến',
      },
      {
        sourceId: 'miller10',
        title: "Miller's Anesthesia",
        edition: 'Ấn bản 10',
        version: '2024',
        author: 'Gropper MA',
        location: 'Chương 45',
        url: '',
        checked: '2026-12-28',
        rights: 'Đối chiếu giáo trình cá nhân',
      },
    ],
    anchors: [
      {
        anchorId: 'gl-main',
        sourceId: 'asra2025',
        location: 'Bảng 3 · DOAC liều cao',
        labels: [],
      },
      {
        anchorId: 'ml10-p1408',
        sourceId: 'miller10',
        location: 'Chương 45, tr. 1408',
        labels: [{ editionId: 'miller10', edition: 'Ấn bản 10', language: 'vi', number: 1408 }],
      },
    ],
    content: {
      kind: 'guideline',
      organization: 'ASRA · 2025 (5th Ed)',
      publishedYear: 2025,
      supersedes: 'Thay thế ASRA 4th Ed (2018)',
      keyUpdates: [
        {
          sourceId: 'asra2025',
          value: 'Ngưng rivaroxaban và apixaban liều cao tối thiểu 72 giờ trước gây tê trục thần kinh.',
          anchorIds: ['gl-main'],
        },
      ],
      thresholds: [
        {
          label: 'Rivaroxaban / Apixaban liều điều trị',
          value: 'Ngưng >= 72 giờ trước chọc kim; dùng lại >= 6–24 giờ sau rút catheter',
          anchorIds: ['gl-main', 'ml10-p1408'],
        },
      ],
      recommendations: [
        {
          section: 'Thuốc ức chế trực tiếp yếu tố Xa',
          strength: 'Grade 1B',
          statement: {
            sourceId: 'asra2025',
            value: 'Không dùng PT/INR thường quy để loại trừ nồng độ tồn dư rivaroxaban trước gây tê tủy sống.',
            anchorIds: ['gl-main'],
          },
          textbookAnchorIds: ['ml10-p1408'],
        },
      ],
      pitfalls: [
        {
          sourceId: 'asra2025',
          value: 'Rút catheter ngoài màng cứng khi chưa đủ 12 giờ sau liều enoxaparin dự phòng.',
          anchorIds: ['gl-main'],
        },
      ],
    } as QuickDetail['content'],
  };

  catalog.items.push(glSummary);
  const r2Payload = create('osce').payload;
  r2Payload.title = 'Trạm R2 Xử trí Tụ máu Trục thần kinh';
  const r2Station: Detail = {
    itemId: r2StationLink.itemId,
    heads: [{ revisionId: r2StationLink.revisionId, updated: 2, deleted: false, payload: r2Payload }],
    pack: {
      packVersion: 'R2',
      reviewedOn: '2026-12-28',
      itemId: r2StationLink.itemId,
      revisionId: r2StationLink.revisionId,
      sha256: r2StationLink.sha256,
    },
    notes: [],
    due: null,
    history: [],
  };
  mock.mockImplementation(async (op, args) => {
    if (op === 'quick_list') return catalog;
    if (op === 'quick_get') {
      const id = (args as QuickSummary).itemId;
      return id === glSummary.itemId ? glDetail : resolveDetail(catalog.items.find(i => i.itemId === id)!);
    }
    if (op === 'resource_get') {
      const reqId = (args as { request?: { itemId?: string }; itemId?: string }).request?.itemId
        ?? (args as { itemId?: string }).itemId;
      return reqId === r2StationLink.itemId ? r2Station : station;
    }
    if (op === 'resource_list') return { items: [], drafts: [], total: 0, pending: 0, packErrors: [] };
    if (op === 'quick_source') {
      return {
        storeGeneration: 0,
        status: 'editions',
        results: [{
          editionId: 'miller10',
          title: "Miller's Anesthesia",
          edition: 'Ấn bản 10',
          language: 'vi',
          status: 'notInLibrary',
        }],
      };
    }
    throw new Error(op);
  });

  await mount();
  await click(button('Khuyến cáo'));
  expect(menu()).toHaveLength(1);
  expect(menu()[0].textContent).toContain('ASRA 2025');

  // Tìm kiếm theo hoạt chất trong aliases & không dấu, bỏ qua Enter khi đang gõ Telex/VNI
  type('rivaroxaban');
  expect(menu().map(b => b.dataset.item)).toEqual(['quick-gl-asra-2025']);
  await enter({ isComposing: true });
  await enter({ keyCode: 229 });
  expect(calls('quick_get')).toHaveLength(0);
  await enter();

  const panel = page()!;
  expect(panel.querySelector('h2')?.textContent).toContain('ASRA 2025');
  expect(panel.querySelector('.quick-scope')?.textContent).toContain('non-CDS');
  expect(panel.querySelector('.quick-gl-meta')?.textContent).toContain('ASRA · 2025 (5th Ed)');
  expect(panel.querySelector('.quick-gl-meta')?.textContent).toContain('Thay thế ASRA 4th Ed (2018)');
  expect(panel.textContent).toContain('Điểm cập nhật cốt lõi');
  expect(panel.textContent).toContain('Mốc thời gian & ngưỡng lâm sàng');
  expect(panel.textContent).toContain('Khuyến cáo theo tình huống');
  expect(panel.textContent).toContain('Grade 1B');
  expect(panel.textContent).toContain('Bẫy lâm sàng & giới hạn');

  // Bấm nút trang PDF giáo trình từ textbookAnchorIds mở được QuickSourcePane
  const pdfBtn = Array.from(panel.querySelectorAll<HTMLButtonElement>('.quick-gl-rec .quick-ref button'))
    .find(b => b.textContent?.includes('1408'))!;
  expect(pdfBtn).toBeTruthy();
  await click(pdfBtn);
  expect(calls('quick_source')).toHaveLength(1);
  const closeSourceBtn = host.querySelector<HTMLButtonElement>('.quick-source button[aria-label="Đóng khung đọc"]')
    ?? Array.from(host.querySelectorAll('button')).find(b => b.textContent?.includes('Quay lại'))!;
  await click(closeSourceBtn);

  // Cầu nối sang trạm OSCE thuộc gói R2 hoạt động qua matchesR1
  const r2Btn = button('Mở trạm OSCE');
  expect(r2Btn).toBeTruthy();
  await click(r2Btn);
  expect(host.textContent).toContain('Trạm R2 Xử trí Tụ máu Trục thần kinh');
  expect(host.textContent).toContain('Mẫu tích hợp · R2');
});
