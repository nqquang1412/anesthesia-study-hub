import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { Calculate, Practice } from './Practice';
import { Editor } from './Editor';
import { banner, create, formula, type Formula, type Run } from './model';
import { Resources } from './Resources';
import ibw from '../../../crates/ash-core/src/resources/r1/ibw.json';
import apfel from '../../../crates/ash-core/src/resources/r1/apfel.json';
import pro from '../../../crates/ash-core/src/resources/r1/pro.json';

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
it('keeps the disclaimer above the scroll region and ignores IME Escape', async () => {
  const exit = vi.fn();
  await act(async () => root.render(<Resources openBook={vi.fn()} exit={exit} />));
  expect(container.querySelector('.rs-banner')?.textContent).toBe(
    'Phục vụ học tập, không thay thế phác đồ lâm sàng',
  );
  act(() =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true })),
  );
  expect(exit).not.toHaveBeenCalled();
});
it('does not render an answer before reveal and stops focus timing on blur', async () => {
  const r = {
    title: 'QA',
    scope: 'Test',
    step: { revealed: false, ordinal: 1 },
    prompt: 'A',
    runId: '1',
    seq: 2,
    status: 'open',
  } as Run;
  mock.mockResolvedValue({ ...r, paused: true, seq: 3 });
  await act(async () => root.render(<Practice initial={r} open={vi.fn()} close={vi.fn()} />));
  expect(button('Đối chiếu')).toBeDefined();
  expect(button('Nhớ đủ')).toBeUndefined();
  await act(async () => {
    window.dispatchEvent(new Event('blur'));
  });
  expect(mock).toHaveBeenCalledWith('osce_pause', {
    request: expect.objectContaining({
      action: 'pause',
      expectedSeq: 2,
      elapsed: expect.any(Number),
    }),
  });
  expect(button('Tiếp tục')).toBeDefined();
});
it('rejects a late calculation after clearing input', async () => {
  let finish!: (x: unknown) => void;
  mock.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await act(async () =>
    root.render(<Calculate f={formula(false)} score={false} itemId="i" revisionId="r" />),
  );
  await act(async () => button('Tính kết quả').click());
  await act(async () => button('Xóa dữ liệu thử').click());
  await act(async () => finish({ value: '987', unit: 'mg', revisionId: 'r', steps: [] }));
  expect(container.querySelector('output')).toBeNull();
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

it('limits the built-in Devine coefficient to two explicit choices without a default', async () => {
  const f = formula(false);
  f.vars = [{ id: 'b', label: 'Hệ số', unit: 'kg', min: '45.5', max: '50' }];
  const choices = {
    b: [
      { value: '50', label: 'Nam' },
      { value: '45.5', label: 'Nữ' },
    ],
  };
  await act(async () =>
    root.render(<Calculate f={f} score={false} itemId="i" revisionId="r" choices={choices} />),
  );
  const select = container.querySelector('select')!;
  expect(select.value).toBe('');
  expect(Array.from(select.options, (o) => o.value)).toEqual(['', '50', '45.5']);
  expect(container.querySelector('input')).toBeNull();
  act(() => {
    select.value = '45.5';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(select.value).toBe('45.5');
  act(() => button('Xóa dữ liệu thử').click());
  expect(select.value).toBe('');
});

it('gửi đúng biến và revision của 26 ví dụ R1, gắn đơn vị và cảnh báo với kết quả', async () => {
  let count = 0;
  for (const pack of [ibw, apfel, pro]) {
    const { itemId, revisionId, payload } = pack;
    const f = payload.formula as Formula;
    await act(async () =>
      root.render(
        <Calculate
          key={revisionId}
          f={f}
          itemId={itemId}
          revisionId={revisionId}
          score={payload.kind === 'score'}
          choices={'inputChoices' in pack ? pack.inputChoices : undefined}
        />,
      ),
    );
    const select = container.querySelector<HTMLSelectElement>('.rs-examples')!;
    expect(select.options.length).toBe(f.examples.length + 1);
    for (const [i, example] of f.examples.entries()) {
      count++;
      act(() => {
        select.value = String(i);
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(container.querySelector('output')).toBeNull();
      const fields = container.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
        '.rs-fields input, .rs-fields select',
      );
      expect(fields.length).toBe(f.vars.length);
      f.vars.forEach((v, j) => {
        expect(fields[j].value).toBe(example.inputs[v.id].value);
        expect(fields[j].labels![0].textContent).toContain(v.unit);
      });
      mock.mockResolvedValueOnce({
        revisionId,
        value: example.expected,
        unit: f.unit,
        steps: ['QA'],
      });
      await act(async () => button('Tính kết quả').click());
      expect(mock).toHaveBeenLastCalledWith('resource_calculate', {
        request: { itemId, revisionId, requestId: expect.any(String), inputs: example.inputs },
      });
      const output = container.querySelector('output')!;
      expect(output.textContent).toBe(example.expected.replace('.', ',') + ' ' + f.unit);
      expect(document.getElementById(output.getAttribute('aria-describedby')!)?.textContent).toBe(
        banner,
      );
    }
  }
  expect(count).toBe(26);
  expect(mock).toHaveBeenCalledTimes(26);
});

it('đặt lỗi Rust ở đúng trường và bỏ kết quả sai revision', async () => {
  await act(async () =>
    root.render(<Calculate f={formula(true)} score itemId="i" revisionId="r" />),
  );
  mock.mockRejectedValueOnce('missing_field: x');
  await act(async () => button('Tính kết quả').click());
  const field = container.querySelector<HTMLSelectElement>('.rs-fields select')!;
  expect(document.activeElement).toBe(field);
  expect(field.getAttribute('aria-invalid')).toBe('true');
  expect(container.querySelectorAll('[role=alert]')).toHaveLength(1);
  expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toContain(
    'Còn thiếu',
  );
  act(() => {
    field.value = '0';
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(field.hasAttribute('aria-invalid')).toBe(false);
  mock.mockResolvedValueOnce({ revisionId: 'old', value: '99', unit: 'điểm', steps: [] });
  await act(async () => button('Tính kết quả').click());
  expect(container.querySelector('output')).toBeNull();
  expect(container.querySelector('[role=alert]')?.textContent).toContain('Kho đã thay đổi');
});

it('mở nguồn theo yêu cầu, đóng bằng Back và giữ nguyên vị trí xem trạm', async () => {
  const body = create('osce').payload;
  body.sources[0].author = 'Tác giả QA';
  body.nodes[0].prompt = 'Bước đầu QA';
  mock.mockImplementation(async (op) =>
    op === 'resource_get'
      ? { itemId: 'qa', heads: [{ revisionId: 'r', payload: body }], notes: [], history: [] }
      : undefined,
  );
  await act(async () => root.render(<Resources initial="qa" openBook={vi.fn()} exit={vi.fn()} />));
  const step = container.querySelector('.rs-node')!;
  expect(step.textContent).toContain('Bước đầu QA');
  expect(container.textContent).not.toContain('Tác giả QA');
  const trigger = button('Xem nguồn');
  trigger.focus();
  await act(async () => trigger.click());
  const dialog = container.querySelector('dialog.rs-sources[open]')!;
  expect(dialog.textContent).toContain('Tác giả QA');
  expect(document.activeElement).toBe(button('Đóng nguồn'));
  act(() => {
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
  });
  expect(container.querySelector('dialog')).toBeNull();
  expect(container.querySelector('.rs-node')).toBe(step);
  expect(document.activeElement).toBe(trigger);
});

it('phân biệt các bản trùng tên và trùng đuôi mã, kể cả khi cần so sánh', async () => {
  const ids = ['a-12345678', 'b-12345678'];
  const items = ids.map((itemId) => ({
    itemId,
    title: 'Trùng tên',
    source: 'QA',
    version: '1',
    kind: 'osce',
    builtin: false,
    conflict: true,
    due: null,
    last: 123456789,
  }));
  mock.mockResolvedValue({ items, total: 2, pending: 0, drafts: [], packErrors: [] });
  vi.useFakeTimers();
  try {
    await act(async () => root.render(<Resources openBook={vi.fn()} exit={vi.fn()} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    const entries = container.querySelectorAll('.rs-entry');
    expect(entries).toHaveLength(2);
    entries.forEach((el, i) => {
      expect(el.textContent).toContain(ids[i]);
      expect(el.textContent).toContain('Cần so sánh');
      expect(el.textContent).toContain('Lần cuối');
    });
    act(() => button('Sổ tay').click());
    expect(container.querySelector('.rs-entry')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('chỉ mở bước hiện tại, bảo vệ IME và giữ nhánh đã chọn khi tạm dừng', async () => {
  const r = {
    title: 'QA',
    scope: 'Tình huống',
    prompt: 'Câu dẫn',
    answer: 'Đáp án ẩn',
    runId: 'run',
    seq: 2,
    status: 'open',
    canSkip: false,
    step: { ordinal: 3, revealed: false, elapsed: 1250 },
    edges: [
      { label: 'A', reason: 'Vì A' },
      { label: 'B', reason: 'Vì B' },
    ],
  } as Run;
  await act(async () => root.render(<Practice initial={r} open={vi.fn()} close={vi.fn()} />));
  const prompt = container.querySelector('h3')!;
  expect(document.activeElement).toBe(prompt);
  expect(container.textContent).not.toContain('Đáp án ẩn');
  expect(container.querySelector('.rs-progress')?.textContent).toContain('Đã qua 2 bước');
  expect(button('Bỏ qua')).toBeUndefined();
  const press = (extra: KeyboardEventInit) =>
    prompt.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, ...extra }));
  press({ isComposing: true });
  press({ keyCode: 229 });
  press({ repeat: true });
  expect(mock).not.toHaveBeenCalled();
  const revealed = { ...r, seq: 3, step: { ...r.step, revealed: true } };
  mock.mockResolvedValueOnce(revealed);
  await act(async () => {
    press({});
  });
  expect(button('Nhớ đủ').disabled).toBe(true);
  act(() => container.querySelectorAll<HTMLInputElement>('[name=branch]')[1].click());
  expect(container.textContent).toContain('Vì B');
  mock.mockResolvedValueOnce({ ...revealed, paused: true, seq: 4 });
  await act(async () => button('Tạm dừng').click());
  expect(container.textContent).not.toContain('Đáp án ẩn');
  expect(container.querySelector('.rs-paused')?.textContent).toContain('1,25 giây');
  mock.mockResolvedValueOnce({ ...revealed, seq: 5 });
  await act(async () => button('Tiếp tục').click());
  expect(button('Nhớ đủ').disabled).toBe(false);
  mock.mockResolvedValueOnce({ ...r, seq: 6, step: { ordinal: 4, revealed: false } });
  await act(async () => button('Nhớ đủ').click());
  expect(mock).toHaveBeenLastCalledWith('osce_step', {
    request: expect.objectContaining({
      expectedSeq: 5,
      action: 'advance',
      choice: 'B',
      mark: 'known',
    }),
  });
  expect(container.textContent).not.toContain('Đáp án ẩn');
});
