import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { readSourceCss } from '../../../styles/testCss';
import { create, type Body, type Draft } from '../model';
import { Editor } from './Editor';
import apfel from '../../../../crates/ash-core/src/resources/r1/apfel.json';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const mock = vi.mocked(invoke);
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  mock.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const button = (text: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text)!;

it('#449 · chỉ ghim Kiểm tra và Lưu vào toàn bộ trình soạn khi mở IME', async () => {
  container.className = 'rs-root';
  await act(async () => root.render(
    <>
      <style>{readSourceCss('src/styles/components/ime.css')}</style>
      <style>{readSourceCss('src/features/resources/resources.css')}</style>
      <Editor initial={create('formula')} done={vi.fn()} close={vi.fn()} />
    </>,
  ));
  const actions = container.querySelector('.rs-editor .ime-actions')!;
  const save = button('Lưu và kích hoạt');
  expect([...actions.querySelectorAll('button')]).toEqual([button('Kiểm tra'), save]);
  expect(getComputedStyle(actions).flexDirection).toBe('column');
  expect(save.disabled).toBe(true);
  await act(async () => container.querySelector<HTMLInputElement>('.rs-editor-confirm input')!.click());
  document.documentElement.setAttribute('data-ime-open', '');
  try {
    // Mọi hộp giữa hàng nút và tờ biên soạn đều có thể giới hạn phạm vi sticky.
    const sheet = actions.closest('.rs-editor-sheet')!;
    expect(getComputedStyle(sheet).display).toBe('flex');
    for (let parent = actions.parentElement!; parent !== sheet; parent = parent.parentElement!) {
      expect(getComputedStyle(parent).display).toBe('contents');
    }
    expect(getComputedStyle(actions).position).toBe('sticky');
    expect(getComputedStyle(actions).bottom).toBe('0px');
    expect(getComputedStyle(actions).flexDirection).toBe('row');
    expect(save.disabled).toBe(false);
  } finally {
    document.documentElement.removeAttribute('data-ime-open');
  }
  expect(getComputedStyle(actions).position).not.toBe('sticky');
  expect(getComputedStyle(actions).flexDirection).toBe('column');
  expect(getComputedStyle(actions.parentElement!).display).toBe('flex');
});

it('invalidates author confirmation on changes and preserves stable node IDs on undo', async () => {
  const initial = create('osce');
  await act(async () => root.render(<Editor initial={initial} done={vi.fn()} close={vi.fn()} />));
  await act(async () => container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  expect(button('Lưu và kích hoạt').disabled).toBe(false);
  await act(async () => button('Thêm bước').click());
  expect(button('Lưu và kích hoạt').disabled).toBe(true);
  await act(async () => button('Hoàn tác').click());
  await act(async () => button('Đóng và giữ nháp').click());
  expect(mock).toHaveBeenCalledWith('resource_draft', {
    request: expect.objectContaining(initial),
  });
});

it('Editor Studio · Tạo bản riêng Sổ tay Apfel gập gọn nguồn đã điền, gom 16 ví dụ vào 1 bàn chuyển ca không vỡ lưới và hỗ trợ Xem thử', async () => {
  const clonedApfel: Draft = {
    itemId: 'apfel-clone-1',
    baseRevisionId: null,
    payload: {
      ...(structuredClone(apfel.payload) as unknown as Body),
      nodes: [],
      title: 'Apfel rút gọn (bản sao)',
      origin: apfel.revisionId,
    },
  };

  await act(async () =>
    root.render(<Editor initial={clonedApfel} done={vi.fn()} close={vi.fn()} />),
  );

  // 1. Tiêu đề chính hiển thị tên học liệu, không lộ chuỗi UUID thô "Phiên bản gốc · ee25f503..."
  expect(container.querySelector('.rs-editor h2')?.textContent).toBe('Apfel rút gọn (bản sao)');
  expect(container.textContent).not.toContain(apfel.revisionId);
  expect(container.textContent).toContain('Tạo bản riêng từ học liệu gốc');

  // 2. Hai nguồn đã có dữ liệu sẵn tự thu gọn mặc định; bấm Thêm nguồn mới sẽ tự mở nguồn mới
  const sourceAccs = () =>
    Array.from(container.querySelectorAll<HTMLDetailsElement>('details.rs-source-acc'));
  expect(sourceAccs().map((d) => d.open)).toEqual([false, false]);
  await act(async () => button('Thêm nguồn').click());
  expect(sourceAccs().map((d) => d.open)).toEqual([false, false, true]);

  // 3. 16 ví dụ kiểm chứng của Apfel chỉ dựng 1 khung active tại một thời điểm (0 lặp 16 hộp, 0 lưới 210px)
  expect(container.querySelectorAll('.rs-example-stage')).toHaveLength(1);
  expect(container.querySelector('.rs-example-stage-head')?.textContent).toContain(
    'Ví dụ kiểm chứng 1 / 16',
  );
  const caseChips = () =>
    Array.from(container.querySelectorAll<HTMLButtonElement>('.rs-example-chip'));
  expect(caseChips()).toHaveLength(16);
  await act(async () => caseChips()[3].click());
  expect(container.querySelector('.rs-example-stage-head')?.textContent).toContain(
    'Ví dụ kiểm chứng 4 / 16',
  );

  // Bấm "Giữ 2 ca chuẩn" -> rút gọn 16 ca xuống còn 2 ca khác nhau để dễ tùy biến tiêu chí
  await act(async () => button('Giữ 2 ca chuẩn').click());
  expect(caseChips()).toHaveLength(2);
  expect(container.querySelector('.rs-example-stage-head')?.textContent).toContain(
    'Ví dụ kiểm chứng 1 / 2',
  );

  // 4. Chế độ Xem thử dựng trực tiếp Bài tập giả định (xem thử) cho Thang điểm thay vì trang trống
  await act(async () => button('Xem thử').click());
  expect(container.textContent).toContain('Bài tập giả định (xem thử)');
  expect(container.textContent).toContain('Công thức tham chiếu');
});

it('Editor Xem thử công thức tính đúng khi chọn ví dụ và không vỡ khi chia cho 0', async () => {
  const draft = create('formula');
  draft.payload.title = 'Tỷ số thử nghiệm';
  draft.payload.formula = {
    version: 1,
    vars: [
      { id: 'a', label: 'Tử số', unit: 'mg', min: '0', max: '100' },
      { id: 'b', label: 'Mẫu số', unit: 'kg', min: '0', max: '100' },
    ],
    unit: 'mg/kg',
    digits: 2,
    expr: { op: '/', left: { op: 'var', id: 'a' }, right: { op: 'var', id: 'b' } },
    examples: [
      { inputs: { a: { value: '150', unit: 'mg' }, b: { value: '60', unit: 'kg' } }, expected: '2.5' },
      { inputs: { a: { value: '100', unit: 'mg' }, b: { value: '0', unit: 'kg' } }, expected: '' },
    ],
  };

  await act(async () => root.render(<Editor initial={draft} done={vi.fn()} close={vi.fn()} />));
  await act(async () => button('Xem thử').click());

  const select = container.querySelector<HTMLSelectElement>('select.rs-examples')!;
  act(() => {
    select.value = '0';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.querySelector('output')?.textContent).toBe('2,50 mg/kg');

  // Chia cho 0 trả kết quả trống an toàn thay vì Infinity/NaN
  act(() => {
    select.value = '1';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.querySelector('output')).toBeNull();
});
