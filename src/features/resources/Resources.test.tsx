import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import {
  __resetStoreGenerationForTest,
  beginStoreRestore,
  invalidateStoreGeneration,
} from '../../lib/storeGeneration';
import { Calculate, Practice } from './Practice';
import { Editor } from './Editor';
import {
  banner,
  create,
  formula,
  source as makeSource,
  type Body,
  type Draft,
  type Formula,
  type Run,
} from './model';
import { Resources } from './Resources';
import ibw from '../../../crates/ash-core/src/resources/r1/ibw.json';
import apfel from '../../../crates/ash-core/src/resources/r1/apfel.json';
import pro from '../../../crates/ash-core/src/resources/r1/pro.json';
import last from '../../../crates/ash-core/src/resources/r1/last.json';
import das from '../../../crates/ash-core/src/resources/r1/das.json';
import mh from '../../../crates/ash-core/src/resources/r1/mh.json';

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
it('Back trong luyện OSCE đóng nguồn, hỏi, giữ bước khi hủy và tạm dừng trước khi về trạm', async () => {
  const initial: Run = {
    itemId: 'item', revisionId: 'r1', title: 'QA', runId: 'run', seq: 2, status: 'open',
    step: { revealed: true, ordinal: 2, prompt: 'QA', choice: '', elapsed: 0, mark: 'skip' },
    source: makeSource(), prompt: 'QA', scope: 'QA', sourceLabel: 'QA',
    paused: false, scheduled: false, canSkip: false,
  };
  const leave = vi.fn();
  const close = vi.fn();
  mock.mockResolvedValue({ ...initial, paused: true, seq: 3 });
  await act(async () => root.render(<Practice initial={initial} open={vi.fn()} close={close} onBack={leave} />));
  const back = () => act(async () => {
    expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
  });
  const source = container.querySelector('details')!;
  source.open = true;
  await back();
  expect(source.open).toBe(false);
  expect(document.querySelector('.ash-confirm')).toBeNull();
  await back();
  expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
  await back();
  expect(container.textContent).toContain('Bước 2');
  expect(mock).not.toHaveBeenCalled();
  await back();
  await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
  expect(mock).toHaveBeenCalledWith('osce_pause', { request: expect.objectContaining({ action: 'pause' }) });
  expect(leave).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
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
  expect(container.querySelector('.rs-progress')?.textContent).toContain('Bước 3');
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
  // #282: đối chiếu xong đọc tiếp từ đáp án, không về câu dẫn; đáp án không kèm lời báo thứ hai.
  expect(document.activeElement?.textContent).toBe('Đáp án ẩn');
  expect(document.activeElement?.closest('[role=status], [aria-live]')).toBeNull();
  expect(button('Nhớ đủ').disabled).toBe(true);
  act(() => container.querySelectorAll<HTMLInputElement>('[name=branch]')[1].click());
  expect(container.textContent).toContain('Vì B');
  mock.mockResolvedValueOnce({ ...revealed, paused: true, seq: 4 });
  await act(async () => button('Tạm dừng').click());
  expect(container.textContent).not.toContain('Đáp án ẩn');
  expect(container.querySelector('.rs-paused')?.textContent).toContain('· 1 giây');
  mock.mockResolvedValueOnce({ ...revealed, seq: 5 });
  await act(async () => button('Tiếp tục').click());
  expect(document.activeElement).toBe(container.querySelector('h3'));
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
  expect(document.activeElement).toBe(container.querySelector('h3'));
  expect(container.textContent).not.toContain('Đáp án ẩn');
});

describe('#282 · tiêu điểm ở bước rẽ nhánh', () => {
  const asked = {
    itemId: 'i', revisionId: 'r', title: 'Phản vệ', scope: '', sourceLabel: 'QA', runId: 'run', seq: 5,
    status: 'open', paused: false, scheduled: false, canSkip: false, prompt: 'Diễn biến nào?',
    step: { ordinal: 3, revealed: false },
  } as unknown as Run;
  const shown = {
    ...asked, seq: 6, answer: 'Đánh giá lại huyết áp', step: { ...asked.step, revealed: true },
    edges: [{ label: 'Đáp ứng kém', reason: 'Vì A' }, { label: 'Đã ổn định', reason: 'Vì B' }],
  } as Run;
  const press = (text: string) => act(async () => { button(text).focus(); button(text).click(); });
  const reply = () => {
    let done!: (r: Run) => void;
    mock.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    return (r: Run) => act(async () => done(r));
  };

  it('nút Đối chiếu giữ tiêu điểm trong lúc chờ, bấm lặp không gửi lần hai, xong thì vào đáp án', async () => {
    await act(async () => root.render(<Practice initial={asked} open={vi.fn()} close={vi.fn()} />));
    const finish = reply();
    await press('Đối chiếu');
    // jsdom không thả tiêu điểm khi nút bị khóa như Chromium, nên phải xét cả thuộc tính disabled.
    expect(button('Đối chiếu').disabled).toBe(false);
    expect(document.activeElement).toBe(button('Đối chiếu'));
    expect(button('Tạm dừng').disabled).toBe(true);
    await press('Đối chiếu');
    expect(mock).toHaveBeenCalledTimes(1);
    await finish(shown);
    expect(document.activeElement?.textContent).toBe('Đánh giá lại huyết áp');
  });

  it('dữ liệu cập nhật thêm hai lần ở cùng bước không kéo tiêu điểm khỏi đáp án hay ô tình tiết', async () => {
    await act(async () => root.render(<Practice initial={asked} open={vi.fn()} close={vi.fn()} />));
    mock.mockResolvedValueOnce(shown);
    await press('Đối chiếu');
    // Máy trả lại đúng trạng thái đang xem, chỉ khác seq.
    const refresh = (seq: number) => act(async () => {
      mock.mockResolvedValueOnce({ ...shown, seq });
      window.dispatchEvent(new Event('blur'));
    });
    await refresh(7);
    expect(document.activeElement?.textContent).toBe('Đánh giá lại huyết áp');
    const option = container.querySelectorAll<HTMLInputElement>('[name=branch]')[0];
    act(() => { option.focus(); option.click(); });
    expect(option.checked).toBe(true);
    expect(document.activeElement).toBe(option);
    await refresh(8);
    expect(mock).toHaveBeenCalledTimes(3);
    expect(document.activeElement).toBe(option);
    expect(option.checked).toBe(true);

    const next = reply();
    await press('Nhớ đủ');
    expect(button('Nhớ đủ').disabled).toBe(false);
    expect(button('Cần ôn').disabled).toBe(true);
    await next({ ...asked, seq: 9, prompt: 'Bước sau', step: { ...asked.step, ordinal: 4 } });
    expect(document.activeElement?.textContent).toBe('Bước sau');
  });
});

it('hiển thị nút Quay lại dưới banner non-CDS và hỗ trợ initial { id, seq } chuyển tab sạch sẽ', async () => {
  const osceBody = create('osce').payload;
  osceBody.title = 'Trạm OSCE Test';
  const formulaBody = create('formula').payload;
  formulaBody.title = 'Công thức Test';

  mock.mockImplementation(async (op, args) => {
    if (op === 'resource_list') {
      return { items: [], total: 0, drafts: [], pending: 0, packErrors: [] };
    }
    if (op === 'resource_get') {
      const { request } = args as { request: { itemId: string } };
      const payload = request.itemId === 'f-1' ? formulaBody : osceBody;
      return { itemId: request.itemId, heads: [{ revisionId: 'r1', payload }], notes: [], history: [] };
    }
    return undefined;
  });

  const onReturn = vi.fn();
  await act(async () =>
    root.render(
      <Resources
        initial={{ id: 'osce-1', seq: 1 }}
        openBook={vi.fn()}
        exit={vi.fn()}
        returnContextLabel="Quay lại Thư viện PDF"
        onReturnToContext={onReturn}
      />,
    ),
  );

  const bannerEl = container.querySelector('.rs-banner')!;
  const returnBtn = container.querySelector<HTMLButtonElement>('[data-testid="resources-return-btn"]')!;
  expect(bannerEl.textContent).toBe(banner);
  expect(returnBtn.textContent).toContain('Quay lại Thư viện PDF');
  expect(returnBtn.className).toContain('min-h-touch');
  expect(returnBtn.className).toContain('ash-btn');
  expect(Boolean(bannerEl.compareDocumentPosition(returnBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  expect(container.querySelector('.rs-tabs button:first-child')?.getAttribute('aria-checked')).toBe('true');

  // Mở lại cùng item với seq tăng lên vẫn gọi resource_get
  const getCountBefore = mock.mock.calls.filter(([op]) => op === 'resource_get').length;
  await act(async () =>
    root.render(
      <Resources
        initial={{ id: 'osce-1', seq: 2 }}
        openBook={vi.fn()}
        exit={vi.fn()}
        returnContextLabel="Quay lại Thư viện PDF"
        onReturnToContext={onReturn}
      />,
    ),
  );
  expect(mock.mock.calls.filter(([op]) => op === 'resource_get').length).toBe(getCountBefore + 1);

  // Chuyển sang mục Sổ tay (formula) tự đổi tab sang Sổ tay
  await act(async () =>
    root.render(
      <Resources
        initial={{ id: 'f-1', seq: 3 }}
        openBook={vi.fn()}
        exit={vi.fn()}
        returnContextLabel="Quay lại Thư viện PDF"
        onReturnToContext={onReturn}
      />,
    ),
  );
  expect(container.querySelector('.rs-tabs button:last-child')?.getAttribute('aria-checked')).toBe('true');
  expect(container.textContent).toContain('Công thức Test');

  await act(async () => {
    returnBtn.click();
  });
  expect(onReturn).toHaveBeenCalledTimes(1);
});

it('bọc Quay lại trong requestLeave để hỏi xác nhận khi đang có lượt OSCE mở', async () => {
  const osceBody = create('osce').payload;
  osceBody.title = 'Trạm đang luyện';
  const openRun = {
    itemId: 'osce-run',
    revisionId: 'r1',
    runId: 'run-1',
    seq: 1,
    title: 'Trạm đang luyện',
    scope: 'Test',
    sourceLabel: 'QA',
    paused: false,
    scheduled: false,
    status: 'open',
    canSkip: true,
    step: { ordinal: 1, revealed: false, mark: 'skip', choice: '', elapsed: null },
    prompt: 'Bước 1',
  } as Run;

  mock.mockImplementation(async (op) => {
    if (op === 'resource_list') {
      return { items: [], total: 0, drafts: [], pending: 0, packErrors: [] };
    }
    if (op === 'resource_get') {
      return {
        itemId: 'osce-run',
        heads: [{ revisionId: 'r1', payload: osceBody }],
        notes: [],
        history: [],
      };
    }
    if (op === 'osce_start') return openRun;
    if (op === 'osce_pause') return { ...openRun, paused: true, seq: 2 };
    return undefined;
  });

  const onReturn = vi.fn();
  await act(async () =>
    root.render(
      <Resources
        initial={{ id: 'osce-run', seq: 1 }}
        openBook={vi.fn()}
        exit={vi.fn()}
        returnContextLabel="Quay lại Tổng quan"
        onReturnToContext={onReturn}
      />,
    ),
  );

  await act(async () => button('Luyện tự do').click());
  expect(container.querySelector('.rs-practice')).not.toBeNull();

  // Bấm Quay lại -> hiện hộp xác nhận, chọn Ở lại thì không rời
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[data-testid="resources-return-btn"]')!.click();
  });
  const confirmDlg = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
  expect(confirmDlg).not.toBeNull();
  await act(async () => {
    confirmDlg.querySelector<HTMLButtonElement>('[data-confirm="cancel"]')!.click();
  });
  expect(onReturn).not.toHaveBeenCalled();

  // Bấm Quay lại lần nữa -> xác nhận Tạm dừng và rời -> gọi osce_pause rồi onReturn
  await act(async () => {
    container.querySelector<HTMLButtonElement>('[data-testid="resources-return-btn"]')!.click();
  });
  const confirmDlg2 = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
  await act(async () => {
    confirmDlg2.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!.click();
  });
  expect(mock).toHaveBeenCalledWith('osce_pause', expect.anything());
  expect(onReturn).toHaveBeenCalledTimes(1);
});

it('hiển thị hộp thoại xác nhận và gọi resume khi osce_pause từ dialog open vẫn đang pending', async () => {
  const openRun = {
    itemId: 'osce-pending',
    revisionId: 'r1',
    runId: 'run-pending',
    seq: 1,
    title: 'Trạm đang mở dialog',
    scope: 'Test',
    sourceLabel: 'QA',
    paused: false,
    scheduled: false,
    status: 'open',
    canSkip: true,
    step: { ordinal: 1, revealed: false, mark: 'skip', choice: '', elapsed: null },
    prompt: 'Bước 1',
  } as Run;

  let resolvePause!: (value: Run) => void;
  mock.mockImplementation((op) => {
    if (op === 'osce_pause') {
      return new Promise<Run>((resolve) => {
        resolvePause = resolve;
      });
    }
    return Promise.resolve(undefined);
  });

  await act(async () => root.render(<Practice initial={openRun} open={vi.fn()} close={vi.fn()} />));

  // Mở 1 dialog khác (như CommandPalette) khiến MutationObserver gọi pause() và để osce_pause ở trạng thái pending
  const paletteDlg = document.createElement('dialog');
  paletteDlg.setAttribute('data-palette', '');
  paletteDlg.setAttribute('open', '');
  await act(async () => {
    document.body.appendChild(paletteDlg);
  });
  expect(mock).toHaveBeenCalledWith('osce_pause', expect.anything());

  // Trong lúc osce_pause chưa resolve, dispatch resource-leave -> vẫn mở hộp xác nhận
  const resume = vi.fn();
  const leaveEvent = new CustomEvent('resource-leave', { cancelable: true, detail: resume });
  await act(async () => {
    window.dispatchEvent(leaveEvent);
  });
  expect(leaveEvent.defaultPrevented).toBe(true);

  const confirmDlg = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
  expect(confirmDlg).not.toBeNull();

  // Xác nhận rời trước khi osce_pause resolve -> chờ osce_pause resolve rồi gọi resume()
  await act(async () => {
    confirmDlg.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!.click();
  });
  expect(resume).not.toHaveBeenCalled();

  await act(async () => {
    resolvePause({ ...openRun, paused: true, seq: 2 });
  });
  expect(resume).toHaveBeenCalledTimes(1);
  expect(mock.mock.calls.filter(([op]) => op === 'osce_pause')).toHaveLength(1);
  paletteDlg.remove();
});

it('xếp 2 cột rẽ nhánh Lưu đồ OSCE, bỏ Tiếp → Bước lặp và cho phép chuyển sang Bảng chấm có tick kiểm tra', async () => {
  localStorage.removeItem('ash-osce-view-mode');
  vi.useFakeTimers();
  try {
    mock.mockImplementation(async (op) => {
      if (op === 'resource_list') {
        return {
          items: [
            {
              builtin: true,
              itemId: last.itemId,
              kind: 'osce',
              title: last.payload.title,
              source: 'Local Anesthetic Systemic Toxicity Checklist',
              version: '2020',
              conflict: false,
              saved: false,
              due: null,
              last: null,
            },
          ],
          total: 1,
          pending: 0,
          drafts: [],
          packErrors: [],
        };
      }
      if (op === 'resource_get') {
        return {
          itemId: last.itemId,
          heads: [{ revisionId: last.revisionId, payload: last.payload, deleted: false, updated: 1 }],
          notes: [],
          due: null,
          history: [],
          pack: { packVersion: last.packVersion, reviewedOn: last.reviewedOn },
        };
      }
      return undefined;
    });

    await act(async () => root.render(<Resources openBook={vi.fn()} exit={vi.fn()} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    // Thanh tab giữ đúng 2 tab OSCE / Sổ tay và Filter Chip tinh gọn theo ngữ cảnh (Hướng 1)
    expect(container.querySelector('.rs-tabs')?.querySelectorAll('button')).toHaveLength(2);
    expect(
      Array.from(container.querySelectorAll<HTMLElement>('[data-filter-chip]'), (n) =>
        n.getAttribute('data-filter-chip'),
      ),
    ).toEqual(['all', 'due']);
    const dueChip = container.querySelector<HTMLButtonElement>('[data-filter-chip="due"]')!;
    expect(dueChip).not.toBeNull();
    await act(async () => dueChip.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(mock).toHaveBeenCalledWith('resource_list', {
      request: expect.objectContaining({ filter: 'due', osce: true }),
    });

    // Chọn trạm LAST -> mặc định Lưu đồ: có 2 cột nhánh song song & không lặp Tiếp → Bước 2
    await act(async () => container.querySelector<HTMLButtonElement>('.rs-entry')!.click());
    const toggle = container.querySelector('[data-testid="osce-view-mode-toggle"]')!;
    expect(toggle).not.toBeNull();
    expect(button('Lưu đồ').getAttribute('aria-checked')).toBe('true');
    const branchGrid = container.querySelector('[data-testid="osce-branch-grid"]')!;
    expect(branchGrid).not.toBeNull();
    expect(branchGrid.querySelectorAll('.rs-branch-col')).toHaveLength(2);
    // #268: hai cột phân biệt bằng nhãn, cùng lớp; số bước không đệm 0.
    expect(new Set(Array.from(branchGrid.querySelectorAll('.rs-branch-col'), (n) => n.className)).size).toBe(1);
    expect(Array.from(branchGrid.querySelectorAll('.rs-branch-col-tag'), (n) => n.textContent)).toEqual([
      'Co giật', 'Loạn nhịp hoặc tụt huyết áp',
    ]);
    const badges = () => Array.from(container.querySelectorAll('.rs-step-badge'), (n) => n.textContent);
    expect(badges()).toEqual(['1', '2', '3', '4', '5']);
    expect(container.textContent).not.toContain('Tiếp → Bước 2');

    // Chuyển sang Bảng chấm -> bảng 3 cột + checkbox tick tăng đếm + Đặt lại
    await act(async () => button('Bảng chấm').click());
    expect(localStorage.getItem('ash-osce-view-mode')).toBe('rubric');
    const table = container.querySelector('table.rs-rubric-table')!;
    expect(table).not.toBeNull();
    expect(badges()).toEqual(['1', '2', '3', '4', '5']);
    expect(Array.from(table.querySelectorAll('.rs-rubric-branch-chip'), (n) => n.textContent)).toEqual([
      'Co giật → 3', 'Loạn nhịp hoặc tụt huyết áp → 4',
    ]);
    const progress = container.querySelector('[data-testid="osce-rubric-progress"]')!;
    expect(progress.textContent).toContain('Đã đạt 0 /');
    const firstCheck = table.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    await act(async () => firstCheck.click());
    expect(progress.textContent).toContain('Đã đạt 1 /');
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="osce-rubric-reset"]')!.click());
    expect(progress.textContent).toContain('Đã đạt 0 /');
  } finally {
    localStorage.removeItem('ash-osce-view-mode');
    vi.useRealTimers();
  }
});

it('gọi onDataChanged khi đổi lịch ôn, sửa lưu hoặc xóa mục OSCE', async () => {
  const osceBody = create('osce').payload;
  osceBody.title = 'Trạm OSCE cá nhân';
  osceBody.scope = 'Cấp cứu';
  osceBody.sources = [{ ...makeSource(), sourceId: 's1', title: 'Miller', version: '9e' }];
  osceBody.nodes = [
    { id: 'n1', kind: 'step', prompt: 'Bước 1', answer: 'Đáp án 1', source: 's1', edges: [] },
  ];
  let due: number | null = null;
  mock.mockImplementation(async (op) => {
    if (op === 'resource_list') {
      return {
        items: [{ itemId: 'osce-personal-1', kind: 'osce', title: osceBody.title, builtin: false, saved: false, due, last: null, conflict: false, source: 'Miller', version: '9e' }],
        total: 1,
        drafts: [],
        pending: 0,
        packErrors: [],
      };
    }
    if (op === 'resource_get') {
      return {
        itemId: 'osce-personal-1',
        due,
        heads: [{ revisionId: 'rev-1', updated: 1000, deleted: false, payload: osceBody }],
        notes: [],
        history: [],
      };
    }
    if (op === 'resource_schedule') {
      due = Date.now() - 1000;
      return undefined;
    }
    if (op === 'resource_draft_save' || op === 'resource_save' || op === 'resource_delete') {
      return undefined;
    }
    return undefined;
  });

  const onDataChanged = vi.fn();
  await act(async () =>
    root.render(
      <Resources
        initial={{ id: 'osce-personal-1', seq: 1 }}
        openBook={vi.fn()}
        exit={vi.fn()}
        onDataChanged={onDataChanged}
      />,
    ),
  );

  // 1. Đưa vào lịch ôn -> gọi onDataChanged ngay.
  await act(async () => button('Đưa vào lịch ôn').click());
  expect(mock).toHaveBeenCalledWith('resource_schedule', {
    request: expect.objectContaining({ itemId: 'osce-personal-1', enabled: true }),
  });
  expect(onDataChanged).toHaveBeenCalledTimes(1);

  // 2. Chỉnh sửa và lưu mục OSCE -> Editor.done gọi onDataChanged ngay.
  await act(async () => button('Chỉnh sửa').click());
  const confirmBox = container.querySelector<HTMLInputElement>('.rs-editor input[type="checkbox"]')!;
  await act(async () => confirmBox.click());
  await act(async () => button('Lưu và kích hoạt').click());
  expect(mock).toHaveBeenCalledWith('resource_save', {
    request: expect.objectContaining({ itemId: 'osce-personal-1', confirmed: true }),
  });
  expect(onDataChanged).toHaveBeenCalledTimes(2);

  // 3. Xóa mục OSCE -> gọi onDataChanged.
  await act(async () => button('Xóa mục').click());
  await act(async () =>
    document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click(),
  );
  expect(mock).toHaveBeenCalledWith('resource_delete', {
    request: expect.objectContaining({ itemId: 'osce-personal-1' }),
  });
  expect(onDataChanged).toHaveBeenCalledTimes(3);
});

it('Practice gọi onDataChanged ngay khi hoàn thành trạm (done), chấm mức nhớ (osce_rate) và bỏ lượt (abandoned)', async () => {
  const openRun: Run = {
    itemId: 'osce-p1',
    revisionId: 'r1',
    title: 'Đặt nội khí quản khó',
    runId: 'run-p1',
    seq: 1,
    status: 'open',
    step: { revealed: true, ordinal: 1, prompt: 'Gọi hỗ trợ', choice: '', elapsed: 1000, mark: 'known' },
    source: makeSource(),
    prompt: 'Gọi hỗ trợ',
    scope: 'Đường thở',
    sourceLabel: 'DAS',
    paused: false,
    scheduled: true,
    canSkip: false,
  };
  const doneRun: Run = {
    ...openRun,
    seq: 2,
    status: 'done',
    steps: [openRun.step],
    intervals: [
      { rating: 1, labelVi: '10 phút' },
      { rating: 2, labelVi: '1 ngày' },
      { rating: 3, labelVi: '3 ngày' },
      { rating: 4, labelVi: '7 ngày' },
    ],
  };
  const ratedRun: Run = { ...doneRun, seq: 3, intervals: [] };
  const onDataChanged = vi.fn();
  const close = vi.fn();

  mock.mockImplementation(async (op) =>
    op === 'osce_step' ? doneRun : op === 'osce_rate' ? ratedRun : station268(1),
  );

  await act(async () =>
    root.render(<Practice initial={openRun} open={vi.fn()} close={close} onDataChanged={onDataChanged} />),
  );

  // 1. Hoàn thành bước cuối -> status === 'done' gọi onDataChanged dù Practice chưa đóng.
  await act(async () => button('Nhớ đủ').click());
  expect(mock).toHaveBeenCalledWith('osce_step', expect.any(Object));
  expect(onDataChanged).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();

  // 2. Chấm mức nhớ (osce_rate) -> gọi onDataChanged ngay.
  const goodBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes('Tốt'),
  )!;
  await act(async () => goodBtn.click());
  expect(mock).toHaveBeenCalledWith('osce_rate', expect.any(Object));
  expect(onDataChanged).toHaveBeenCalledTimes(2);

  // 3. Bỏ lượt (abandoned) -> gọi onDataChanged và đóng.
  const pausedRun: Run = { ...openRun, paused: true };
  const abandonRun: Run = { ...openRun, seq: 2, status: 'abandoned' };
  mock.mockResolvedValue(abandonRun);
  await act(async () =>
    root.render(<Practice key="abandon-run" initial={pausedRun} open={vi.fn()} close={close} onDataChanged={onDataChanged} />),
  );
  await act(async () => button('Bỏ lượt').click());
  await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
  expect(mock).toHaveBeenCalledWith('osce_finish', expect.any(Object));
  expect(onDataChanged).toHaveBeenCalledTimes(3);
  expect(close).toHaveBeenCalledTimes(1);
});

it('Resources chặn mọi lệnh ghi qua cổng thế hệ kho (runStoreWrite) và không gọi onDataChanged/refresh khi đổi thế hệ giữa chừng', async () => {
  const osceBody = create('osce').payload;
  osceBody.title = 'Trạm OSCE cổng kho';
  osceBody.scope = 'Hồi sức';
  osceBody.sources = [{ ...makeSource(), sourceId: 's1', title: 'Miller', version: '9e' }];
  osceBody.nodes = [
    { id: 'n1', kind: 'step', prompt: 'Bước 1', answer: 'Đáp án 1', source: 's1', edges: [] },
  ];
  const onDataChanged = vi.fn();
  let resolveSchedule!: () => void;
  let getCount = 0;

  mock.mockImplementation(async (op) => {
    if (op === 'resource_list') {
      return {
        items: [{ itemId: 'osce-gate-1', kind: 'osce', title: osceBody.title, builtin: false, saved: false, due: null, last: null, conflict: false, source: 'Miller', version: '9e' }],
        total: 1,
        drafts: [{ itemId: 'draft-gate-1', title: 'Nháp cổng kho' }],
        pending: 0,
        packErrors: [],
        active: 'run-open-1',
      };
    }
    if (op === 'resource_get') {
      getCount += 1;
      return {
        itemId: 'osce-gate-1',
        due: null,
        heads: [{ revisionId: 'rev-1', updated: 1000, deleted: false, payload: osceBody }],
        notes: [],
        history: [],
      };
    }
    if (op === 'resource_schedule') {
      return new Promise<void>((resolve) => {
        resolveSchedule = resolve;
      });
    }
    if (op === 'osce_resume') {
      return {
        itemId: 'osce-gate-1',
        revisionId: 'rev-1',
        title: osceBody.title,
        runId: 'run-open-1',
        seq: 1,
        status: 'open',
        step: { revealed: false, ordinal: 1, prompt: 'Bước 1', choice: '', elapsed: 0, mark: 'known' },
        prompt: 'Bước 1',
        scope: 'Hồi sức',
        sourceLabel: 'Miller',
        paused: false,
        scheduled: false,
        canSkip: false,
      };
    }
    return undefined;
  });

  try {
    await act(async () =>
      root.render(
        <Resources
          initial={{ id: 'osce-gate-1', seq: 1 }}
          openBook={vi.fn()}
          exit={vi.fn()}
          onDataChanged={onDataChanged}
        />,
      ),
    );
    const initialGetCount = getCount;

    // 1. Article.action đang chờ await mà thế hệ kho đổi -> KHÔNG gọi onDataChanged và KHÔNG refresh (resource_get).
    act(() => {
      button('Đưa vào lịch ôn').click();
    });
    expect(mock).toHaveBeenCalledWith('resource_schedule', expect.any(Object));
    invalidateStoreGeneration();
    await act(async () => {
      resolveSchedule();
      await Promise.resolve();
    });
    expect(onDataChanged).not.toHaveBeenCalled();
    expect(getCount).toBe(initialGetCount);

    // 2. Mở cổng beginStoreRestore rồi commit() -> chặn cả Article.action (osce_start), resource_discard và resume (osce_pause).
    mock.mockClear();
    await act(async () =>
      root.render(
        <Resources
          key="gate-blocked"
          initial={{ id: 'osce-gate-1', seq: 2 }}
          openBook={vi.fn()}
          exit={vi.fn()}
          onDataChanged={onDataChanged}
        />,
      ),
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });
    const guard = await beginStoreRestore();
    act(() => {
      button('Luyện tự do').click();
    });
    expect(mock).not.toHaveBeenCalledWith('osce_start', expect.any(Object));

    await act(async () => {
      button('Xóa nháp').click();
    });
    act(() => {
      document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click();
    });
    expect(mock).not.toHaveBeenCalledWith('resource_discard', expect.any(Object));

    act(() => {
      button('Mở lại lượt OSCE').click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(mock).not.toHaveBeenCalledWith('osce_pause', expect.any(Object));

    await act(async () => {
      guard.commit();
      await Promise.resolve();
    });
    expect(mock).not.toHaveBeenCalledWith('osce_start', expect.any(Object));
    expect(mock).not.toHaveBeenCalledWith('resource_discard', expect.any(Object));
    expect(mock).not.toHaveBeenCalledWith('osce_pause', expect.any(Object));
    expect(onDataChanged).not.toHaveBeenCalled();

    // 3. Khi osce_resume lỗi và chọn Bỏ lượt trong cửa sổ khôi phục -> osce_finish cũng bị chặn qua runStoreWrite.
    mock.mockImplementation(async (op) => {
      if (op === 'resource_list') {
        return {
          items: [],
          total: 0,
          drafts: [],
          pending: 0,
          packErrors: [],
          active: 'run-broken-1',
        };
      }
      if (op === 'osce_resume') throw new Error('run_corrupted');
      return undefined;
    });
    await act(async () =>
      root.render(
        <Resources
          key="gate-abandon"
          openBook={vi.fn()}
          exit={vi.fn()}
          onDataChanged={onDataChanged}
        />,
      ),
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 120));
    });
    await act(async () => {
      button('Mở lại lượt OSCE').click();
    });
    const guard2 = await beginStoreRestore();
    act(() => {
      document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click();
    });
    await act(async () => {
      guard2.commit();
      await Promise.resolve();
    });
    expect(mock).not.toHaveBeenCalledWith('osce_finish', expect.any(Object));
    expect(onDataChanged).not.toHaveBeenCalled();
  } finally {
    __resetStoreGenerationForTest();
  }
});

const doneRun = (extra: Partial<Run> = {}): Run => {
  const s = (ordinal: number, elapsed: number | null) => ({
    ordinal, elapsed, prompt: `Câu ${ordinal}`, revealed: true, mark: 'known' as const, choice: '',
  });
  return {
    itemId: 'osce-268', revisionId: 'r1', runId: 'run-1', seq: 9, title: 'QA', scope: 'QA', sourceLabel: 'QA',
    paused: false, scheduled: false, status: 'done', canSkip: true, prompt: 'Câu 5',
    step: s(5, 0), steps: [s(1, 7351), s(2, 999), s(3, null), s(4, 65499), s(5, 0)], ...extra,
  };
};
const station268 = (due: number | null) => ({
  itemId: 'osce-268', due, notes: [], history: [],
  heads: [{ revisionId: 'r2', updated: 1, deleted: false, payload: create('osce').payload }],
});

it('#268 · đang luyện chỉ ghi tổng số bước chắc chắn khi không còn nhánh lệch, không lộ bước sau', async () => {
  const open = doneRun({ status: 'open', steps: undefined, step: { ...doneRun().step, ordinal: 2, revealed: false } });
  const shown = async (extra: Partial<Run>) => {
    await act(async () =>
      root.render(<Practice key={JSON.stringify(extra)} initial={{ ...open, ...extra }} open={vi.fn()} close={vi.fn()} />),
    );
    return container.querySelector('#rs-progress')?.textContent;
  };
  expect(await shown({ stepTotal: 5, stepTotalExact: true })).toBe('Bước 2/5');
  expect(await shown({ stepTotal: 6, stepTotalExact: false })).toBe('Bước 2 · tối đa 6');
  expect(await shown({})).toBe('Bước 2');
});

it('#268 · tổng kết ghi giây tròn, đưa trạm chưa có lịch vào lịch ôn rồi luyện lại bằng phiên tự do mới', async () => {
  const onDataChanged = vi.fn();
  mock.mockImplementation(async (op) => {
    if (op === 'resource_get') return station268(null);
    if (op === 'osce_start')
      return doneRun({ runId: 'run-2', seq: 0, status: 'open', steps: undefined, stepTotal: 5, stepTotalExact: true,
        step: { ...doneRun().step, ordinal: 1, revealed: false } });
    return true;
  });
  await act(async () =>
    root.render(<Practice initial={doneRun()} open={vi.fn()} close={vi.fn()} onDataChanged={onDataChanged} />),
  );
  expect(Array.from(container.querySelectorAll('li p'), (p) => p.textContent!.split(' · ')[1])).toEqual([
    '7 giây', 'Dưới 1 giây', 'Chưa ghi nhận', '65 giây', 'Dưới 1 giây',
  ]);
  expect(container.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(1);

  button('Đưa vào lịch ôn').focus();
  await act(async () => button('Đưa vào lịch ôn').click());
  expect(mock).toHaveBeenCalledWith('resource_schedule', {
    request: expect.objectContaining({ itemId: 'osce-268', baseRevisionId: 'r2', enabled: true }),
  });
  expect(button('Đưa vào lịch ôn')).toBeUndefined();
  expect(container.querySelector('[role=status]')?.textContent).toBe('Đã đưa vào lịch ôn.');
  expect(document.activeElement).toBe(button('Luyện lại'));
  expect(onDataChanged).toHaveBeenCalledTimes(1);

  await act(async () => button('Luyện lại').click());
  expect(mock).toHaveBeenLastCalledWith('osce_start', {
    request: { requestId: expect.any(String), itemId: 'osce-268', revisionId: 'r2', mode: 'free' },
  });
  expect(container.querySelector('#rs-progress')?.textContent).toBe('Bước 1/5');
  expect(document.activeElement).toBe(container.querySelector('h3'));
  expect(onDataChanged).toHaveBeenCalledTimes(2);
});

it('#268 · phiên theo lịch chưa tự chấm giữ bước chấm, chấm xong mới luyện lại; trạm có lịch không mời thêm', async () => {
  const scheduled = doneRun({ scheduled: true, intervals: [{ rating: 3, labelVi: '3 ngày' }] });
  mock.mockImplementation(async (op) =>
    op === 'resource_get' ? station268(1) : { ...scheduled, intervals: undefined, log: 'log', due: 5 },
  );
  await act(async () => root.render(<Practice initial={scheduled} open={vi.fn()} close={vi.fn()} />));
  expect(button('Luyện lại').disabled).toBe(true);
  expect(document.getElementById(button('Luyện lại').getAttribute('aria-describedby')!)).not.toBeNull();
  expect(button('Đưa vào lịch ôn')).toBeUndefined();
  await act(async () => button('Luyện lại').click());
  expect(mock).not.toHaveBeenCalledWith('osce_start', expect.anything());
  await act(async () => button('Tốt · 3 ngày').click());
  expect(button('Luyện lại').disabled).toBe(false);
  expect(button('Đưa vào lịch ôn')).toBeUndefined();
});

it('#268 · không mở được phiên mới thì giữ nguyên tổng kết và báo lý do', async () => {
  mock.mockImplementation(async (op) => {
    if (op === 'osce_start') throw 'run_active';
    return station268(1);
  });
  await act(async () => root.render(<Practice initial={doneRun()} open={vi.fn()} close={vi.fn()} />));
  await act(async () => button('Luyện lại').click());
  expect(container.querySelector('[role=alert]')?.textContent).toContain('lượt luyện đang mở');
  expect(container.querySelectorAll('ol li')).toHaveLength(5);
});

const stationNote = () => container.querySelector('#rs-station-note')?.textContent;
const starts = () => mock.mock.calls.filter(([op]) => op === 'osce_start');
const renderDone = (extra: Partial<Run> = {}) =>
  act(async () => root.render(<Practice initial={doneRun(extra)} open={vi.fn()} close={vi.fn()} />));

it('#268 · không đọc được trạm thì báo, thử lại được, và không mở phiên bằng phiên bản cũ', async () => {
  let fail = true;
  mock.mockImplementation(async (op) => {
    if (op !== 'resource_get') return true;
    if (fail) throw 'database is locked';
    return station268(null);
  });
  await renderDone();
  expect(stationNote()).toBe('Chưa đọc được trạm. Hãy thử lại để luyện tiếp hoặc xem lịch ôn.');
  expect(container.querySelectorAll('ol li')).toHaveLength(5);
  expect(container.querySelector('[role=alert]')).toBeNull();
  expect(button('Đưa vào lịch ôn')).toBeUndefined();

  // Luyện lại tự đọc lại trạm; vẫn lỗi thì không gửi phiên bản của lượt cũ.
  await act(async () => button('Luyện lại').click());
  expect(starts()).toHaveLength(0);
  expect(button('Luyện lại').disabled).toBe(false);

  fail = false;
  button('Thử lại').focus();
  await act(async () => button('Thử lại').click());
  expect(stationNote()).toBeUndefined();
  expect(button('Thử lại')).toBeUndefined();
  expect(button('Đưa vào lịch ôn')).toBeDefined();
  expect(document.activeElement).toBe(button('Luyện lại'));
});

it('#268 · trạm đã xóa thì nói không còn và không mời thử lại', async () => {
  mock.mockImplementation(async () => {
    throw 'missing_resource';
  });
  await renderDone();
  expect(stationNote()).toBe('Trạm này không còn trong kho.');
  expect(button('Thử lại')).toBeUndefined();
  expect(button('Đưa vào lịch ôn')).toBeUndefined();
  expect(button('Luyện lại').disabled).toBe(true);
  expect(button('Xem trạm và nguồn').disabled).toBe(true);
  expect(button('Về danh mục').disabled).toBe(false);
  expect(container.querySelectorAll('ol li')).toHaveLength(5);
});

it('#268 · trạm có bản mới trong lúc xem tổng kết: xếp lịch và luyện lại đều dùng bản mới nhất', async () => {
  let rev = 'r2';
  mock.mockImplementation(async (op) => {
    if (op === 'resource_get') {
      const d = station268(null);
      return { ...d, heads: [{ ...d.heads[0], revisionId: rev }] };
    }
    if (op === 'osce_start') return doneRun({ runId: 'run-2', status: 'open', steps: undefined });
    return true;
  });
  await renderDone();
  rev = 'r3';
  await act(async () => button('Đưa vào lịch ôn').click());
  expect(mock).toHaveBeenLastCalledWith('resource_schedule', {
    request: expect.objectContaining({ baseRevisionId: 'r3' }),
  });
  rev = 'r4';
  await act(async () => button('Luyện lại').click());
  expect(starts().map(([, a]) => (a as { request: { revisionId: string } }).request.revisionId)).toEqual(['r4']);
});

it('#268 · ghi chú hoặc nội dung đang xung đột thì khóa luyện lại, không mời xếp lịch, vẫn mở được trạm', async () => {
  const d = station268(null);
  const note = { revisionId: 'n1', updated: 1, deleted: false, payload: { text: '', saved: false } };
  for (const [key, conflicted] of Object.entries({
    note: { ...d, notes: [note, { ...note, revisionId: 'n2' }] },
    body: { ...d, heads: [d.heads[0], { ...d.heads[0], revisionId: 'r9' }] },
  })) {
    mock.mockImplementation(async () => conflicted);
    await act(async () => root.render(<Practice key={key} initial={doneRun()} open={vi.fn()} close={vi.fn()} />));
    expect(stationNote()).toContain('Có nhiều phiên bản');
    expect(button('Luyện lại').disabled).toBe(true);
    expect(button('Luyện lại').getAttribute('aria-describedby')).toBe('rs-station-note');
    expect(button('Đưa vào lịch ôn')).toBeUndefined();
    expect(button('Thử lại')).toBeUndefined();
    expect(button('Xem trạm và nguồn').disabled).toBe(false);
  }
  expect(starts()).toHaveLength(0);
});

it('#268 · phiên theo lịch chưa chấm vẫn chấm được khi không đọc được trạm', async () => {
  const scheduled = doneRun({ scheduled: true, intervals: [{ rating: 3, labelVi: '3 ngày' }] });
  mock.mockImplementation(async (op) => {
    if (op === 'osce_rate') return { ...scheduled, intervals: undefined, log: 'log', due: 5 };
    throw 'database is locked';
  });
  await renderDone(scheduled);
  expect(stationNote()).toBe('Chưa đọc được trạm. Hãy thử lại để luyện tiếp hoặc xem lịch ôn.');
  expect(button('Tốt · 3 ngày').disabled).toBe(false);
  expect(button('Luyện lại').disabled).toBe(true);
  await act(async () => button('Thử lại').click());
  expect(button('Tốt · 3 ngày')).toBeDefined();
  await act(async () => button('Tốt · 3 ngày').click());
  expect(mock).toHaveBeenCalledWith('osce_rate', { request: expect.objectContaining({ rating: 3 }) });
  expect(container.textContent).toContain('Đã ghi lượt ôn');
  expect(button('Luyện lại').disabled).toBe(false);
});

it('RM-16d2 · Tài liệu/OSCE dùng .ash-btn/.ash-seg/.ash-chip, 0 .rs-primary/lớp cũ và <= 1 nút primary mỗi màn', async () => {
  mock.mockImplementation(async (op) => {
    if (op === 'resource_list') {
      return {
        items: [
          {
            itemId: 'osce-1',
            kind: 'osce',
            title: 'Trạm phản vệ',
            builtin: true,
            saved: false,
            due: Date.now() - 1000,
            conflict: false,
          },
        ],
        total: 1,
        drafts: [],
        pending: 0,
        packErrors: [],
        active: 'run-open-1',
      };
    }
    if (op === 'resource_get') {
      return {
        itemId: 'osce-1',
        heads: [
          {
            revisionId: 'r1',
            updated: 1700000000000,
            deleted: false,
            payload: {
              kind: 'osce',
              title: 'Trạm phản vệ',
              tags: 'anaphylaxis',
              scope: 'Giả định',
              sources: [{ sourceId: 's1', title: 'AAGBI', version: '2021', section: '', page: '', quote: '' }],
              nodes: [{ id: 'n1', kind: 'end', prompt: 'Bước 1', answer: 'Gọi hỗ trợ. Tiêm Adrenaline.', source: 's1', edges: [] }],
            },
          },
        ],
        notes: [],
        history: [],
        due: Date.now() - 1000,
      };
    }
    return undefined;
  });

  await act(async () => root.render(<Resources initial="osce-1" openBook={vi.fn()} exit={vi.fn()} />));
  await act(async () => {
    await new Promise((r) => setTimeout(r, 120));
  });

  expect(container.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn, .segmented-btn, .rs-primary')).toHaveLength(0);
  expect(container.querySelectorAll('[data-testid="osce-view-mode-toggle"].ash-seg-group .ash-seg')).toHaveLength(2);
  expect(container.querySelectorAll('.rs-filter-chips .ash-chip').length).toBeGreaterThanOrEqual(2);
  expect(container.querySelector('[data-filter-chip="due"]')?.textContent).toBe('Đến hạn (1)');
  expect(container.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(1);
});

it('RM-16d2 · resources.css dùng :where(:not(...)) giữ kiểu tab OSCE/Sổ tay và không ép display:flex lên .ash-btn', async () => {
  const fsMod = (await import(/* @vite-ignore */ `node:${'fs'}`)) as {
    readFileSync: (path: string, encoding: string) => string;
  };
  const css = fsMod.readFileSync('src/features/resources/resources.css', 'utf8');
  expect(css).not.toMatch(/\.rs-root\s+button\s*,/);
  expect(css).not.toMatch(/\.rs-root\s+button:not\(/);
  expect(css).not.toMatch(/uppercase|is-alt/);
  expect(css).toContain('.rs-root button:where(:not(.ash-btn, .ash-seg, .ash-chip))');
  expect(css).toMatch(/\.rs-tabs\s+button\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;[^}]*min-height:\s*max\(40px,\s*var\(--control-min\)\);[^}]*box-shadow:\s*none;/s);
  // RM-16d5 (#226): huy hiệu số bước OSCE không bị ngắt giữa hai chữ số ở font_scale 2.0.
  expect(css).toMatch(/\.rs-step-badge\s*\{[^}]*flex-shrink:\s*0;[^}]*white-space:\s*nowrap;[^}]*overflow-wrap:\s*normal;[^}]*word-break:\s*normal;/s);
  expect(css).toMatch(/\.rs-branch-col-head\s*\{[^}]*flex-wrap:\s*wrap;/s);
});

it('RM-16d2 · kiểm nhánh phụ dialog Nguồn (Resources:81), Editor (Editor:1129), Calculate và Practice (Practice:139)', async () => {
  // 1. Dialog Nguồn đối chiếu (Resources:81).
  const body = create('osce').payload;
  body.sources[0].title = 'AAGBI LAST';
  const openBook = vi.fn();
  mock.mockImplementation(async (op) => {
    if (op === 'resource_get') {
      return { itemId: 'qa-src', heads: [{ revisionId: 'r1', payload: body }], notes: [], history: [] };
    }
    if (op === 'resource_sources') {
      return [{ bookId: 'b-1', bookTitle: 'Miller', pageIndex: 8 }];
    }
    return undefined;
  });
  await act(async () => root.render(<Resources initial="qa-src" openBook={openBook} exit={vi.fn()} />));
  await act(async () => button('Xem nguồn').click());
  const dialog = container.querySelector<HTMLDialogElement>('dialog.rs-sources[open]')!;
  expect(dialog).not.toBeNull();
  const findPdfBtn = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes('Tìm trong Thư viện'),
  )!;
  expect(findPdfBtn.className).toContain('ash-btn');
  expect(findPdfBtn.dataset.variant).toBe('secondary');
  await act(async () => findPdfBtn.click());
  const matchBtn = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
    b.textContent?.includes('Miller · Trang PDF 9'),
  )!;
  expect(matchBtn.className).toContain('ash-btn');
  expect(matchBtn.dataset.variant).toBe('secondary');
  expect(dialog.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn, .rs-primary')).toHaveLength(0);
  expect(dialog.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(0);

  // 2. Trình soạn thảo Editor (Editor:1129).
  await act(async () =>
    root.render(<Editor initial={create('drug')} close={vi.fn()} done={vi.fn()} />),
  );
  const checkBtn = button('Kiểm tra');
  const saveActivateBtn = button('Lưu và kích hoạt');
  expect(checkBtn.className).toContain('ash-btn');
  expect(checkBtn.dataset.variant).toBe('secondary');
  expect(saveActivateBtn.className).toContain('ash-btn');
  expect(saveActivateBtn.dataset.variant).toBe('primary');
  expect(saveActivateBtn.disabled).toBe(true);
  expect(saveActivateBtn.className).not.toContain('disabled:opacity-');
  expect(container.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn, .rs-primary')).toHaveLength(0);
  expect(container.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(1);

  // 3. Bài tập giả định Calculate (Practice:139) và phiên luyện Practice.
  await act(async () =>
    root.render(
      <Calculate
        f={ibw.payload.formula as Formula}
        score={false}
        itemId={ibw.itemId}
        revisionId={ibw.revisionId}
      />,
    ),
  );
  const calcBtn = button('Tính kết quả');
  const clearBtn = button('Xóa dữ liệu thử');
  expect(calcBtn.className).toContain('ash-btn');
  expect(calcBtn.dataset.variant).toBe('primary');
  expect(clearBtn.className).toContain('ash-btn');
  expect(clearBtn.dataset.variant).toBe('secondary');
  expect(container.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn, .rs-primary')).toHaveLength(0);
  expect(container.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(1);

  const activeRun: Run = {
    itemId: 'item-p', revisionId: 'r1', title: 'Trạm luyện', runId: 'run-p', seq: 1, status: 'open',
    step: { revealed: true, ordinal: 1, prompt: 'Câu hỏi', choice: '', elapsed: 0, mark: 'skip' },
    source: makeSource(), prompt: 'Câu hỏi', answer: 'Đáp án mẫu', scope: 'Giả định', sourceLabel: 'QA',
    paused: false, scheduled: false, canSkip: true,
  };
  await act(async () => root.render(<Practice initial={activeRun} open={vi.fn()} close={vi.fn()} />));
  expect(container.querySelectorAll('.primary-btn, .secondary-btn, .ghost-btn, .icon-btn, .rs-primary')).toHaveLength(0);
  expect(container.querySelectorAll('.ash-btn[data-variant="primary"]').length).toBeLessThanOrEqual(1);
  for (const btn of Array.from(container.querySelectorAll<HTMLButtonElement>('button'))) {
    expect(btn.className).toContain('ash-btn');
    expect(btn.className).not.toMatch(/disabled:opacity-|\bmd:(?:min-)?h-/);
  }
});

it('RM-19 · nút rẽ nhánh lưu đồ OSCE tôn trọng prefers-reduced-motion khi gọi scrollIntoView', async () => {
  const body = create('osce').payload;
  body.title = 'Trạm rẽ nhánh';
  body.nodes = [
    {
      id: 'n1',
      kind: 'branch',
      prompt: 'Đánh giá ban đầu',
      answer: 'Kiểm tra đường thở',
      source: body.sources[0].sourceId,
      edges: [
        { label: 'Nhánh 1', target: 'n2', reason: 'Ưu tiên 1' },
        { label: 'Nhánh 2', target: 'n3', reason: 'Ưu tiên 2' },
        { label: 'Nhánh 3', target: 'n4', reason: 'Ưu tiên 3' },
      ],
    },
    { id: 'n2', kind: 'step', prompt: 'Bước 2', answer: 'Xử trí 2', source: body.sources[0].sourceId, edges: [] },
    { id: 'n3', kind: 'step', prompt: 'Bước 3', answer: 'Xử trí 3', source: body.sources[0].sourceId, edges: [] },
    { id: 'n4', kind: 'end', prompt: 'Bước 4', answer: 'Kết thúc', source: body.sources[0].sourceId, edges: [] },
  ];
  mock.mockImplementation(async (op) =>
    op === 'resource_get'
      ? { itemId: 'osce-branch', heads: [{ revisionId: 'r1', payload: body }], notes: [], history: [] }
      : { items: [], total: 0, drafts: [], pending: 0, packErrors: [] },
  );

  let reduceMotion = true;
  const originalMatchMedia = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' ? reduceMotion : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
  try {
    await act(async () => root.render(<Resources initial="osce-branch" openBook={vi.fn()} exit={vi.fn()} />));
    const targetStep = document.getElementById('rs-step-n2')!;
    const scrollSpy = vi.fn();
    targetStep.scrollIntoView = scrollSpy;
    const chip = container.querySelector<HTMLButtonElement>('.rs-decision-chip')!;
    expect(chip).not.toBeNull();

    await act(async () => chip.click());
    expect(scrollSpy).toHaveBeenLastCalledWith({ behavior: 'instant', block: 'nearest' });

    reduceMotion = false;
    await act(async () => chip.click());
    expect(scrollSpy).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'nearest' });
  } finally {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  }
});

describe('#293 · nhịp đổi màn OSCE trên Android', () => {
  const asked = {
    itemId: 'i', revisionId: 'r', title: 'Phản vệ', scope: '', sourceLabel: 'QA', runId: 'run', seq: 5,
    status: 'open', paused: false, scheduled: false, canSkip: false, prompt: 'Bước này làm gì?',
    step: { ordinal: 3, revealed: false },
  } as unknown as Run;
  const shown = { ...asked, seq: 6, answer: 'Tiêm adrenaline', step: { ...asked.step, revealed: true } } as Run;
  const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  const answered = () => container.textContent!.includes('Tiêm adrenaline');
  let hidden = false;
  const start = async (ua: string) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
    await act(async () => root.render(<Practice initial={asked} open={vi.fn()} close={vi.fn()} />));
    await act(async () => { button('Đối chiếu').focus(); button('Đối chiếu').click(); });
  };
  beforeEach(() => {
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
    vi.useFakeTimers();
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); __resetStoreGenerationForTest(); });

  it('IPC trả ngay thì vẫn đợi đủ 100 ms, bấm lặp không gửi lần hai, thời gian làm bài không đổi', async () => {
    mock.mockResolvedValueOnce(shown);
    await start('Android 16');
    await wait(60);
    await act(async () => button('Đối chiếu').click());
    await wait(39);
    expect(answered()).toBe(false);
    expect(document.activeElement).toBe(button('Đối chiếu'));
    await wait(1);
    expect(document.activeElement?.textContent).toBe('Tiêm adrenaline');
    expect(mock).toHaveBeenCalledTimes(1);
    expect(mock).toHaveBeenCalledWith('osce_step', { request: expect.objectContaining({ elapsed: 0 }) });
  });

  it('IPC đã lâu hơn 100 ms thì không chờ thêm, Windows không chờ', async () => {
    let done!: (r: Run) => void;
    mock.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
    await start('Android 16');
    await wait(150);
    await act(async () => done(shown));
    expect(answered()).toBe(true);
    await act(async () => root.render(null));
    mock.mockResolvedValueOnce(shown);
    await start('Windows NT 10.0');
    expect(answered()).toBe(true);
  });

  it('chuyển nền trong lúc chờ: bước đã ghi hiện ngay rồi tạm dừng, không đổi muộn', async () => {
    mock.mockResolvedValueOnce(shown).mockResolvedValueOnce({ ...shown, paused: true, seq: 7 });
    await start('Android 16');
    await wait(20);
    await act(async () => { hidden = true; document.dispatchEvent(new Event('visibilitychange')); });
    expect(mock).toHaveBeenCalledTimes(2);
    expect(mock).toHaveBeenLastCalledWith('osce_pause', { request: expect.objectContaining({ expectedSeq: 6, action: 'pause' }) });
    expect(container.querySelector('.rs-paused')).toBeTruthy();
  });

  it.each(['rời màn', 'đổi kho'])('%s trong lúc chờ thì không đổi màn nữa', async (how) => {
    mock.mockResolvedValueOnce(shown);
    await start('Android 16');
    if (how === 'rời màn') await act(async () => root.render(<p>Trang khác</p>));
    else await act(async () => { invalidateStoreGeneration(); });
    await wait(500);
    expect(answered()).toBe(false);
    expect(mock).toHaveBeenCalledTimes(1);
  });
});

it('#320 · Tìm trong Thư viện báo Trang gần đúng khi pageApproximate=true và không báo khi chính xác', async () => {
  const body = create('osce').payload;
  body.sources = [
    { ...body.sources[0], sourceId: 's-approx', title: "Miller's Anesthesia", location: 'tr. 2212' },
    { ...body.sources[0], sourceId: 's-exact', title: "Miller's Anesthesia", location: 'tr. 1397.e2' },
  ];
  const openBook = vi.fn();
  mock.mockImplementation(async (op, args) => {
    if (op === 'resource_get') {
      return { itemId: 'qa-320', heads: [{ revisionId: 'r1', payload: body }], notes: [], history: [] };
    }
    if (op === 'resource_sources') {
      const req = (args as { request?: { source?: string } })?.request;
      if (req?.source === 's-approx') {
        return [{ bookId: 'b-1', bookTitle: "Miller's Anesthesia", pageIndex: 2763, printedPage: '2212', pageApproximate: true }];
      }
      return [{ bookId: 'b-1', bookTitle: "Miller's Anesthesia", pageIndex: 1796, printedPage: '1397.e2', pageApproximate: false }];
    }
    return undefined;
  });
  await act(async () => root.render(<Resources initial="qa-320" openBook={openBook} exit={vi.fn()} />));
  await act(async () => button('Xem nguồn').click());
  const dialog = container.querySelector<HTMLDialogElement>('dialog.rs-sources[open]')!;
  const findBtns = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).filter((b) =>
    b.textContent?.includes('Tìm trong Thư viện'),
  );
  expect(findBtns).toHaveLength(2);

  await act(async () => findBtns[0].click());
  expect(dialog.textContent).toContain("Miller's Anesthesia · Trang PDF 2764");
  expect(dialog.textContent).toContain('Trang gần đúng');

  await act(async () => findBtns[1].click());
  expect(dialog.textContent).toContain("Miller's Anesthesia · Trang PDF 1797");
  const approxStatuses = Array.from(dialog.querySelectorAll('[role="status"]')).filter((el) =>
    el.textContent?.includes('Trang gần đúng'),
  );
  expect(approxStatuses).toHaveLength(1);
});

it('dựng lưu đồ trực quan kiểu NYSORA/DAS/QRH (T-fan, bậc thang DAS, nhánh tắt MH, hộp tham chiếu, Ẩn liều & ngăn OSCE)', async () => {
  const docs: Record<string, typeof last | typeof das | typeof mh> = {
    [last.itemId]: last,
    [das.itemId]: das,
    [mh.itemId]: mh,
  };
  mock.mockImplementation(async (op, args) => {
    const req = (args as { request?: { itemId?: string } })?.request;
    if (op === 'resource_get' && req?.itemId && docs[req.itemId]) {
      const doc = docs[req.itemId];
      return {
        itemId: doc.itemId,
        heads: [{ revisionId: doc.revisionId, payload: doc.payload, deleted: false, updated: 1 }],
        notes: [],
        due: null,
        history: [],
        pack: { packVersion: doc.packVersion, reviewedOn: doc.reviewedOn },
      };
    }
    return { items: [], total: 0, pending: 0, drafts: [], packErrors: [] };
  });

  // 1) Trạm LAST: Chạc 3 đồng thời T-fan + Hộp tham chiếu độc lập + Nút Ẩn liều + Ngăn vấn đáp OSCE
  await act(async () => root.render(<Resources initial={last.itemId} openBook={vi.fn()} exit={vi.fn()} />));
  expect(container.querySelectorAll('.rs-tfan-card')).toHaveLength(3);
  expect(container.querySelector('[data-testid="osce-detached-callout"]')?.textContent).toContain('ASRA 2020');
  expect(container.querySelectorAll('.rs-loop-badge')).toHaveLength(1);

  const doseToggle = container.querySelector<HTMLButtonElement>('[data-testid="osce-hide-doses-toggle"]')!;
  expect(doseToggle.getAttribute('aria-pressed')).toBe('false');
  expect(container.textContent).toContain('Ưu tiên Benzodiazepine');

  // Bật Ẩn liều -> ẩn chip liều trên các nút và ẩn bảng tham chiếu ở cột phải
  await act(async () => doseToggle.click());
  expect(doseToggle.getAttribute('aria-pressed')).toBe('true');
  expect(container.textContent).not.toContain('Ưu tiên Benzodiazepine');
  expect(container.querySelector('[data-testid="osce-detached-callout"]')?.textContent).toContain('Đang ẩn liều tham chiếu');

  // Bấm nút OSCE trên Bước 3 -> mở ngăn chi tiết vấn đáp ở cột phải và mở riêng liều của Bước 3
  const step3Inspect = container.querySelector<HTMLButtonElement>('button[aria-label="Chi tiết bước 3"]')!;
  await act(async () => step3Inspect.click());
  const inspector = container.querySelector('[data-testid="osce-node-inspector"]')!;
  expect(inspector).not.toBeNull();
  expect(inspector.textContent).toContain('Bước 3 · Vấn đáp OSCE');
  expect(inspector.textContent).toContain(last.payload.nodes[2].prompt);

  // 2) Trạm DAS 2025: Bậc thang leo thang 2 cột (Plan A -> B -> C -> D) giữ nguyên thứ tự huy hiệu 1..8
  await act(async () => root.render(<Resources initial={das.itemId} openBook={vi.fn()} exit={vi.fn()} />));
  expect(container.querySelector('[data-testid="osce-escalation-ladder"]')).not.toBeNull();
  expect(Array.from(container.querySelectorAll('.rs-step-badge'), (n) => n.textContent)).toEqual([
    '1', '2', '3', '4', '5', '6', '7', '8',
  ]);

  // 3) Trạm Tăng thân nhiệt ác tính (MH): Nhánh bất đối xứng có làn chuyển thẳng (Express Bypass) giữ thứ tự 1..5
  await act(async () => root.render(<Resources initial={mh.itemId} openBook={vi.fn()} exit={vi.fn()} />));
  expect(container.querySelector('[data-testid="osce-asym-branch-grid"]')).not.toBeNull();
  expect(Array.from(container.querySelectorAll('.rs-step-badge'), (n) => n.textContent)).toEqual([
    '1', '2', '3', '4', '5',
  ]);
});

it('Hướng 1 · bộ lọc ngữ cảnh tinh gọn ở Lưu đồ OSCE (Tất cả · Đến hạn · Cá nhân động) và Sổ tay (Thang điểm · Công thức · Thẻ thuốc)', async () => {
  vi.useFakeTimers();
  try {
    let hasPersonalOsce = false;
    mock.mockImplementation(async (op, args) => {
      if (op === 'resource_list') {
        const req = (args as { request: { osce: boolean; filter: string; query: string } }).request;
        if (req.osce) {
          const items =
            req.filter === 'due'
              ? []
              : [
                  {
                    builtin: true,
                    itemId: 'osce-b1',
                    kind: 'osce',
                    title: 'Ngộ độc thuốc tê toàn thân',
                    source: 'ASRA',
                    version: '2020',
                    conflict: false,
                    saved: false,
                    due: null,
                    last: null,
                  },
                ];
          return {
            items,
            total: items.length,
            hasPersonal: hasPersonalOsce,
            dueCount: 0,
            pending: 0,
            drafts: [],
            packErrors: [],
          };
        }
        const hbItems = [
          {
            builtin: true,
            itemId: 'hb-score',
            kind: 'score',
            title: 'Apfel rút gọn',
            source: 'Apfel',
            version: '1999',
            conflict: false,
            saved: false,
            due: null,
            last: null,
          },
          {
            builtin: true,
            itemId: 'hb-formula',
            kind: 'formula',
            title: 'Cân nặng lý tưởng Devine',
            source: 'Devine',
            version: '1974',
            conflict: false,
            saved: false,
            due: null,
            last: null,
          },
          {
            builtin: true,
            itemId: 'hb-drug',
            kind: 'drug',
            title: 'Propofol 10 mg/mL',
            source: 'FDA',
            version: '2022',
            conflict: false,
            saved: false,
            due: null,
            last: null,
          },
        ].filter((v) => !req.filter || v.kind === req.filter);
        return {
          items: hbItems,
          total: hbItems.length,
          hasPersonal: false,
          dueCount: 0,
          pending: 0,
          drafts: [],
          packErrors: [],
        };
      }
      return undefined;
    });

    const chipKeys = () =>
      Array.from(container.querySelectorAll<HTMLElement>('[data-filter-chip]'), (el) =>
        el.getAttribute('data-filter-chip'),
      );

    await act(async () => root.render(<Resources openBook={vi.fn()} exit={vi.fn()} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    // 1. Lưu đồ OSCE chưa có trạm tự tạo -> chỉ hiện Tất cả & Đến hạn (ẩn Tích hợp, Đã lưu, Cá nhân)
    expect(chipKeys()).toEqual(['all', 'due']);

    // 2. Khi có ít nhất 1 trạm cá nhân -> chip Cá nhân tự xuất hiện và giữ ổn định kể cả khi bấm Đến hạn (0 mục)
    hasPersonalOsce = true;
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[data-filter-chip="due"]')!.click(),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(chipKeys()).toEqual(['all', 'due', 'personal']);
    expect(container.textContent).toContain('Chưa có trạm OSCE nào đến hạn ôn hôm nay.');

    // 3. Chuyển sang Sổ tay -> hàng chip đổi sang bộ lọc chuyên môn (Tất cả · Thang điểm · Công thức · Thẻ thuốc)
    await act(async () => button('Sổ tay').click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(chipKeys()).toEqual(['all', 'score', 'formula', 'drug']);

    await act(async () =>
      container.querySelector<HTMLButtonElement>('[data-filter-chip="score"]')!.click(),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(mock).toHaveBeenCalledWith('resource_list', {
      request: expect.objectContaining({ osce: false, filter: 'score' }),
    });
    expect(Array.from(container.querySelectorAll('.rs-entry strong'), (n) => n.textContent)).toEqual([
      'Apfel rút gọn',
    ]);
  } finally {
    vi.useRealTimers();
  }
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

it('Cách B · Sổ tay chuyên khảo thuốc GMHS (DrugMonograph + bàn tính nháp liều/bơm tiêm), MDCalc Live Auto-Calculate + bảng phân tầng và Ghim 1 chạm', async () => {
  vi.useFakeTimers();
  try {
    let pinned = false;
    const drugBody: Body = {
      kind: 'drug',
      category: 'vasoactive',
      title: 'Norepinephrine · 1 mg/mL (pha 16 µg/mL)',
      scope: 'Vận mạch hàng đầu sốc nhiễm khuẩn. Phục vụ học tập (non-CDS).',
      tags: 'NORADRENALINE VAN MACH',
      nodes: [],
      sources: [
        {
          sourceId: 'S1',
          author: 'Gropper MA',
          title: "Miller's Anesthesia",
          version: '2024',
          edition: '10',
          location: 'Chương 25',
          checked: '2026-12-28',
          rights: 'Học tập',
          url: '',
        },
      ],
      drug: {
        form: 'Ống 4 mg / 4 mL, pha 4 mg trong 250 mL = 16 µg/mL',
        group: 'Cường giao cảm α1 >> β1',
        mechanism: 'Co mạch ngoại biên tăng SVR và MAP',
        notes: 'Ưu tiên đường trung tâm hoặc ngoại biên lớn',
        contexts: 'Tụt huyết áp giãn mạch chu phẫu',
      },
      drugSpec: {
        pk: {
          weightBasis: 'TBW',
          weightNote: 'Chuẩn độ theo đáp ứng MAP',
          onset: '< 1 phút',
          peak: '1 – 2 phút',
          duration: '2 – 5 phút sau ngừng truyền',
          elimination: 'MAO & COMT',
        },
        dosing: [
          {
            indication: 'Tụt huyết áp giãn mạch / sốc nhiễm khuẩn',
            route: 'Bơm tiêm điện',
            dose: '0,02 – 0,5 µg/kg/phút',
            notes: 'Đích MAP >= 65 mmHg',
          },
        ],
        populations: [{ group: 'Sản khoa / Suy thận', guidance: 'Chuẩn độ theo huyết áp' }],
        safety: {
          contraindications: ['Thiếu dịch lòng mạch chưa bù'],
          adverse: ['Thiếu máu ngoại vi khi thoát mạch'],
          dilutionCompat: ['Pha 4 mg / 250 mL D5W hoặc NaCl 0,9% = 16 µg/mL'],
        },
        quickCalc: {
          concentrationMgPerMl: '0.016',
          concentrationLabel: 'Pha loãng chuẩn 16 µg/mL',
          weightBasis: 'TBW',
          defaultBolusPerKg: '0.1',
          bolusUnit: 'µg/kg',
          bolusRangeHint: '0,05 – 0,2 µg/kg',
          defaultInfusionRate: '0.1',
          infusionUnit: 'µg/kg/phút',
          infusionConcMcgPerMl: '16',
          infusionRangeHint: '0,02 – 0,5 µg/kg/phút',
        },
      },
    };

    const scoreWithTiers: Body = {
      ...(structuredClone(apfel.payload) as unknown as Body),
      nodes: [],
      category: 'periop_recovery',
      formula: {
        ...(structuredClone(apfel.payload.formula) as unknown as Formula),
        tiers: [
          { min: '0', max: '1', rangeLabel: '0 – 1 điểm', summary: 'Nguy cơ thấp (10–21%)', tone: 'low', source: 'S1' },
          { min: '2', max: '4', rangeLabel: '2 – 4 điểm', summary: 'Nguy cơ trung bình – cao (39–79%)', tone: 'high', source: 'S1' },
        ],
      },
    };

    mock.mockImplementation(async (op, args) => {
      const req = (args as { request: Record<string, unknown> })?.request ?? {};
      if (op === 'resource_list') {
        return {
          items: [
            {
              builtin: true,
              itemId: 'drug-nor',
              kind: 'drug',
              category: 'vasoactive',
              title: drugBody.title,
              source: "Miller's Anesthesia",
              version: '2024',
              conflict: false,
              saved: pinned,
              due: null,
              last: null,
            },
            {
              builtin: true,
              itemId: apfel.itemId,
              kind: 'score',
              category: 'periop_recovery',
              title: scoreWithTiers.title,
              source: 'Apfel',
              version: '1999',
              conflict: false,
              saved: false,
              due: null,
              last: null,
            },
          ],
          total: 2,
          hasPersonal: false,
          dueCount: 0,
          savedCount: pinned ? 1 : 0,
          pending: 0,
          drafts: [],
          packErrors: [],
        };
      }
      if (op === 'resource_get') {
        if (req.itemId === 'drug-nor') {
          return {
            itemId: 'drug-nor',
            heads: [{ revisionId: 'rev-nor-1', payload: drugBody, deleted: false, updated: 1 }],
            notes: pinned ? [{ revisionId: 'n-pin-1', payload: { text: '', saved: true }, deleted: false, updated: 2 }] : [],
            due: null,
            history: [],
            pack: { packVersion: 'R3', reviewedOn: '2026-12-28' },
          };
        }
        return {
          itemId: apfel.itemId,
          heads: [{ revisionId: apfel.revisionId, payload: scoreWithTiers, deleted: false, updated: 1 }],
          notes: [],
          due: null,
          history: [],
          pack: { packVersion: 'R1', reviewedOn: '2026-12-14' },
        };
      }
      if (op === 'resource_pin') {
        pinned = Boolean(req.saved);
        return { itemId: req.itemId, revisionId: 'n-pin-1', saved: pinned };
      }
      if (op === 'resource_calculate') {
        return {
          revisionId: apfel.revisionId,
          value: '3',
          unit: 'điểm',
          steps: ['3 điểm'],
          tiers: scoreWithTiers.formula!.tiers,
          matchedTier: 1,
        };
      }
      return undefined;
    });

    await act(async () =>
      root.render(<Resources mode="handbook" initial="drug-nor" openBook={vi.fn()} exit={vi.fn()} />),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    // 1. DrugMonograph dựng PK grid + bàn tính nháp liều/bơm tiêm điện: 0.1 µg/kg/phút × 60 kg × 60 / 16 µg/mL = 22,5 mL/giờ
    expect(container.querySelector('[data-testid="drug-structured-monograph"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="drug-quick-calc"]')?.textContent).toContain('22,5 mL/giờ');

    // 2. Ghim mục 1 chạm -> gọi resource_pin, đổi nhãn sang "Đã ghim" và hiện chip "Đã ghim (1)"
    const pinBtn = container.querySelector<HTMLButtonElement>('[data-testid="handbook-pin-btn"]')!;
    expect(pinBtn.textContent).toBe('Ghim mục');
    await act(async () => pinBtn.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(mock).toHaveBeenCalledWith('resource_pin', {
      request: expect.objectContaining({ itemId: 'drug-nor', saved: true }),
    });
    expect(container.querySelector('[data-testid="handbook-pin-btn"]')?.textContent).toBe('Đã ghim');
    expect(container.querySelector('[data-filter-chip="saved"]')?.textContent).toBe('Đã ghim (1)');

    // 3. Bấm chip Thẻ thuốc -> hiện hàng chip lọc sâu theo 6 nhóm dược lý
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[data-filter-chip="drug"]')!.click(),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(container.querySelector('[data-category-chip="vasoactive"]')?.textContent).toBe(
      'Vận mạch & Tim mạch',
    );

    // 4. Mở Apfel trên Sổ tay -> chọn Ví dụ 1 -> Auto-Calculate tự tính sau 120ms và tô sáng bậc phân tầng Đang khớp
    await act(async () =>
      root.render(<Resources mode="handbook" initial={apfel.itemId} openBook={vi.fn()} exit={vi.fn()} />),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(container.querySelector('[data-testid="mdcalc-tiers-table"]')).not.toBeNull();
    const exSelect = container.querySelector<HTMLSelectElement>('select.rs-examples')!;
    act(() => {
      exSelect.value = '0';
      exSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(container.querySelector('output')?.textContent).toBe('3 điểm');
    expect(
      container.querySelector('.rs-tier-row[data-matched="true"]')?.textContent,
    ).toContain('Đang khớp');
  } finally {
    vi.useRealTimers();
  }
});

it('Nâng cấp Tra thuốc GMHS · ISO 26825, cân nặng phiên RAM, đa nồng độ pha, ma trận chuẩn độ, Soft-Stop LA Max, Active Recall và So sánh cùng nhóm', async () => {
  vi.useFakeTimers();
  try {
    const norBody: Body = {
      kind: 'drug',
      category: 'vasoactive',
      title: 'Norepinephrine (Noradrenaline) · 1 mg/mL',
      scope: 'Vận mạch hàng đầu. Phục vụ học tập (non-CDS).',
      tags: 'NORADRENALINE',
      nodes: [],
      sources: [
        {
          sourceId: 'S1',
          author: 'Miller',
          title: "Miller's Anesthesia",
          version: '2024',
          edition: '10',
          location: 'Ch. 25',
          checked: '2026-12-29',
          rights: 'Học tập',
          url: '',
        },
      ],
      drug: {
        form: 'Ống 4 mg / 4 mL',
        group: 'Vận mạch',
        mechanism: 'Chủ vận α1 mạnh, β1 vừa.',
        notes: 'CVC ưu tiên.',
        contexts: 'Sốc giãn mạch',
      },
      drugSpec: {
        isoClass: 'vasopressor',
        highAlert: true,
        tallMan: 'NORepinephrine',
        pk: {
          weightBasis: 'TBW',
          onset: '< 1 phút',
          peak: '1 – 2 phút',
          duration: '2 – 5 phút',
          elimination: 'MAO & COMT',
        },
        dosing: [
          {
            indication: 'Sốc nhiễm khuẩn',
            route: 'Bơm tiêm điện',
            dose: '0,02 – 0,5 µg/kg/phút',
            notes: 'Đích MAP ≥ 65 mmHg',
          },
        ],
        populations: [],
        safety: {
          contraindications: ['Thiếu dịch'],
          adverse: ['Hoại tử khi thoát mạch'],
          dilutionCompat: ['Glucose 5%'],
        },
        quickCalc: {
          concentrationMgPerMl: '0.016',
          concentrationLabel: '16 µg/mL',
          weightBasis: 'TBW',
          defaultInfusionRate: '0.1',
          infusionUnit: 'µg/kg/phút',
          infusionConcMcgPerMl: '16',
          infusionRangeHint: '0,02 – 0,5 µg/kg/phút',
          infusionMinRate: '0.02',
          infusionMaxRate: '0.5',
          infusionSteps: ['0.05', '0.1', '0.2'],
          concentrations: [
            {
              label: '16 µg/mL (Chuẩn)',
              mgPerMl: '0.016',
              mcgPerMl: '16',
              prepNote: '1 ống 4 mg pha trong 250 mL',
            },
            {
              label: '64 µg/mL (ICU · CVC)',
              mgPerMl: '0.064',
              mcgPerMl: '64',
              prepNote: '4 ống 16 mg pha trong 250 mL qua CVC',
            },
          ],
        },
        receptorProfile: [
          { target: 'α1', level: 4, effect: 'Co mạch mạnh' },
          { target: 'β1', level: 2, effect: 'Tăng co bóp vừa' },
        ],
      },
    };

    const bupiBody: Body = {
      kind: 'drug',
      category: 'local_anesthetic',
      title: 'Bupivacaine · 0,5% (5 mg/mL)',
      scope: 'Thuốc tê nhóm amide. Phục vụ học tập (non-CDS).',
      tags: 'BUPIVACAINE LAST',
      nodes: [],
      sources: norBody.sources,
      drug: {
        form: 'Lọ 0,5% · 5 mg/mL',
        group: 'Thuốc tê',
        mechanism: 'Chẹn kênh Na+ phụ thuộc điện thế.',
        notes: 'Cảnh giác độc tính tim.',
        contexts: 'Tê tủy sống / tê vùng',
      },
      drugSpec: {
        isoClass: 'local_anesthetic',
        highAlert: true,
        tallMan: 'BUPIvacaine',
        pk: {
          weightBasis: 'IBW',
          onset: '5 – 10 phút',
          peak: '30 – 45 phút',
          duration: '2 – 8 giờ',
          elimination: 'Gan CYP3A4',
        },
        dosing: [
          {
            indication: 'Phong bế thần kinh ngoại biên',
            route: 'Tê vùng',
            dose: 'Tối đa 2,5 mg/kg',
            notes: 'Hút kiểm tra mạch máu',
          },
        ],
        populations: [],
        safety: {
          contraindications: ['Tiêm tĩnh mạch'],
          adverse: ['LAST'],
          dilutionCompat: ['NaCl 0,9%'],
        },
        quickCalc: {
          concentrationMgPerMl: '5',
          concentrationLabel: '0,5% · 5 mg/mL',
          weightBasis: 'IBW',
          defaultBolusPerKg: '2',
          bolusUnit: 'mg/kg',
          bolusRangeHint: '0,5 – 2,5 mg/kg',
          bolusMinPerKg: '0.5',
          bolusMaxPerKg: '2.5',
          maxSingleDoseMg: '175',
          laMaxMgPerKg: '2.5',
          laMaxWithEpiMgPerKg: '3',
          pediatricPresets: true,
        },
      },
    };

    mock.mockImplementation(async (op, args) => {
      const req = (args as { request: Record<string, unknown> })?.request ?? {};
      if (op === 'resource_list') {
        return {
          items: [
            {
              builtin: true,
              itemId: 'drug-nor',
              kind: 'drug',
              category: 'vasoactive',
              title: norBody.title,
              source: "Miller's Anesthesia",
              version: '2024',
              conflict: false,
              saved: false,
              due: null,
              last: null,
              isoClass: 'vasopressor',
              highAlert: true,
              drugSummary: {
                weightBasis: 'TBW',
                onset: '< 1 phút',
                duration: '2 – 5 phút',
                primaryDose: '0,02 – 0,5 µg/kg/phút',
              },
            },
            {
              builtin: true,
              itemId: 'drug-phe',
              kind: 'drug',
              category: 'vasoactive',
              title: 'Phenylephrine · 100 µg/mL',
              source: "Miller's Anesthesia",
              version: '2024',
              conflict: false,
              saved: false,
              due: null,
              last: null,
              isoClass: 'vasopressor',
              highAlert: false,
              drugSummary: {
                weightBasis: 'TBW',
                onset: '< 1 phút',
                duration: '5 – 15 phút',
                primaryDose: '50 – 100 µg bolus',
              },
            },
            {
              builtin: true,
              itemId: 'drug-bupi',
              kind: 'drug',
              category: 'local_anesthetic',
              title: bupiBody.title,
              source: "Miller's Anesthesia",
              version: '2024',
              conflict: false,
              saved: false,
              due: null,
              last: null,
              isoClass: 'local_anesthetic',
              highAlert: true,
              drugSummary: {
                weightBasis: 'IBW',
                onset: '5 – 10 phút',
                duration: '2 – 8 giờ',
                primaryDose: 'Tối đa 2,5 mg/kg',
              },
            },
          ],
          total: 3,
          hasPersonal: false,
          dueCount: 0,
          savedCount: 0,
          pending: 0,
          drafts: [],
          packErrors: [],
        };
      }
      if (op === 'resource_get') {
        if (req.itemId === 'drug-bupi') {
          return {
            itemId: 'drug-bupi',
            heads: [{ revisionId: 'rev-bupi-1', payload: bupiBody, deleted: false, updated: 1 }],
            notes: [],
            due: null,
            history: [],
            pack: { packVersion: 'R3', reviewedOn: '2026-12-29' },
          };
        }
        return {
          itemId: 'drug-nor',
          heads: [{ revisionId: 'rev-nor-1', payload: norBody, deleted: false, updated: 1 }],
          notes: [],
          due: null,
          history: [],
          pack: { packVersion: 'R3', reviewedOn: '2026-12-29' },
        };
      }
      return undefined;
    });

    await act(async () =>
      root.render(<Resources mode="handbook" initial="drug-nor" openBook={vi.fn()} exit={vi.fn()} />),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    // 1. Dải ISO 26825 + Tall-Man + High-Alert + Hồ sơ thụ thể + Bảng so sánh cùng nhóm + Khối Tài liệu tham khảo cuối thẻ
    expect(container.querySelector('[data-testid="drug-iso-bar"]')?.getAttribute('data-iso-class')).toBe('vasopressor');
    expect(container.querySelector('[data-testid="drug-tallman"]')?.textContent).toContain('NORepinephrine');
    expect(container.querySelector('[data-testid="drug-high-alert"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="drug-receptor-profile"]')?.textContent).toContain('α1');
    expect(container.querySelector('[data-testid="drug-peer-compare"]')?.textContent).toContain('Phenylephrine');
    expect(container.querySelector('.rs-entry[data-iso-class="vasopressor"]')).not.toBeNull();
    const refsFooter = container.querySelector('[data-testid="drug-references-footer"]');
    expect(refsFooter?.textContent).toContain('Tài liệu tham khảo');
    expect(refsFooter?.textContent).toContain("Miller's Anesthesia");
    const openPdfRefsBtn = Array.from(refsFooter!.querySelectorAll<HTMLButtonElement>('button')).find(
      (b) => b.textContent?.includes('Tra cứu sách PDF'),
    )!;
    await act(async () => openPdfRefsBtn.click());
    expect(container.querySelector('dialog.rs-sources')?.hasAttribute('open')).toBe(true);
    const closeSourcesBtn = Array.from(
      container.querySelectorAll<HTMLButtonElement>('dialog.rs-sources button'),
    ).find((b) => b.textContent?.includes('Đóng nguồn'))!;
    await act(async () => closeSourcesBtn.click());

    // 2. Đổi nồng độ 16 -> 64 µg/mL: tốc độ mL/giờ giảm 4× (22,5 -> 5,6 mL/giờ) + cập nhật Syringe Prep
    expect(container.querySelector('[data-testid="drug-quick-calc"]')?.textContent).toContain('22,5 mL/giờ');
    const conc64 = container.querySelector<HTMLButtonElement>('[data-conc-idx="1"]')!;
    await act(async () => conc64.click());
    expect(container.querySelector('[data-testid="drug-quick-calc"]')?.textContent).toContain('5,6 mL/giờ');
    expect(container.querySelector('[data-testid="drug-syringe-prep"]')?.textContent).toContain('qua CVC');

    // 3. Chạm hàng 0,2 µg/kg/phút trong ma trận chuẩn độ -> cập nhật ngay sang 11,3 mL/giờ
    const gridRows = container.querySelectorAll<HTMLButtonElement>('.rs-titration-row');
    expect(gridRows.length).toBe(3);
    await act(async () => gridRows[2].click());
    expect(container.querySelector('[data-testid="drug-quick-calc"]')?.textContent).toContain('11,3 mL/giờ');

    // 4. Bật chế độ Active Recall (Ẩn liều & PK) -> che Onset và cho lật từng ô
    const recallBtn = container.querySelector<HTMLButtonElement>('[data-testid="drug-recall-toggle"]')!;
    await act(async () => recallBtn.click());
    expect(recallBtn.getAttribute('aria-pressed')).toBe('true');
    const recallPills = container.querySelectorAll<HTMLButtonElement>('.rs-recall-pill');
    expect(recallPills.length).toBeGreaterThanOrEqual(3);
    await act(async () => recallPills[0].click());
    expect(container.querySelectorAll('.rs-recall-pill').length).toBe(recallPills.length - 1);

    // 5. Đổi cân nặng sang 80 kg rồi mở Bupivacaine -> giữ nguyên 80 kg trong RAM + thử vượt trần LA Max
    const w80 = Array.from(container.querySelectorAll<HTMLButtonElement>('.rs-weight-chip')).find(
      (b) => b.textContent?.trim() === '80 kg',
    )!;
    await act(async () => w80.click());
    const bupiEntry = Array.from(container.querySelectorAll<HTMLButtonElement>('.rs-entry')).find(
      (b) => b.textContent?.includes('Bupivacaine'),
    )!;
    await act(async () => bupiEntry.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    const weightInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="Cân nặng giả định tính liều thuốc"]',
    )!;
    expect(weightInput.value).toBe('80');
    expect(container.querySelector('[data-testid="drug-la-max-strip"]')?.textContent).toMatch(/175\s+mg.*trần đơn liều/);

    // Nhập liều 3.5 mg/kg vượt trần LA Max (kể cả có Adrenaline) -> hiện cảnh báo đỏ Soft-Stop
    const bolusInput = container.querySelector<HTMLInputElement>('input[id^="bolus-"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(bolusInput, '3.5');
      bolusInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="drug-guardrail-danger"]')?.textContent).toContain('LA Max');

    // Đặt lại cân nặng phiên về 60 kg để giữ sạch cho các test sau
    const reset60 = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Đặt lại cân nặng về 60 kg"]',
    )!;
    await act(async () => reset60.click());
    expect(weightInput.value).toBe('60');
  } finally {
    vi.useRealTimers();
  }
});

it('PR #388 review hồi quy · togglePin giữ nguyên nháp ghi chú không rò dirty, hoàn tác khi lỗi và cảnh báo trần µg chính xác', async () => {
  vi.useFakeTimers();
  try {
    const pheBody: Body = {
      kind: 'drug',
      category: 'vasoactive',
      title: 'Phenylephrine · 100 µg/mL',
      scope: 'Chủ vận alpha-1 thuần. Phục vụ học tập (non-CDS).',
      tags: 'PHE',
      nodes: [],
      sources: [
        {
          sourceId: 'S1',
          author: 'Miller',
          title: "Miller's Anesthesia",
          version: '2024',
          edition: '10',
          location: 'Ch. 50',
          checked: '2026-12-29',
          rights: 'Học tập',
          url: '',
        },
      ],
      drug: {
        form: 'Ống 10 mg / 1 mL',
        group: 'Vận mạch',
        mechanism: 'Chủ vận α1 thuần.',
        notes: 'Theo dõi nhịp chậm phản xạ.',
        contexts: 'Tụt huyết áp do tê tủy sống',
      },
      drugSpec: {
        isoClass: 'vasopressor',
        highAlert: false,
        pk: {
          weightBasis: 'TBW',
          onset: '< 1 phút',
          peak: '1 – 2 phút',
          duration: '5 – 15 phút',
          elimination: 'MAO',
        },
        dosing: [],
        populations: [],
        safety: { contraindications: [], adverse: [], dilutionCompat: [] },
        quickCalc: {
          concentrationMgPerMl: '0.1',
          concentrationLabel: '100 µg/mL',
          weightBasis: 'TBW',
          defaultBolusPerKg: '4',
          bolusUnit: 'µg/kg',
          bolusMinPerKg: '0.5',
          bolusMaxPerKg: '2',
          maxSingleDoseMg: '0.2',
        },
      },
    };

    let pinned = false;
    let pinRev = 0;
    let failNextPin = true;

    mock.mockImplementation(async (op, args) => {
      const req = (args as { request: Record<string, unknown> })?.request ?? {};
      if (op === 'resource_list') {
        return {
          items: [
            {
              builtin: true,
              itemId: 'drug-phe-reg',
              kind: 'drug',
              category: 'vasoactive',
              title: pheBody.title,
              source: "Miller's Anesthesia",
              version: '2024',
              conflict: false,
              saved: pinned,
              due: null,
              last: null,
              isoClass: 'vasopressor',
              highAlert: false,
            },
          ],
          total: 1,
          hasPersonal: false,
          dueCount: 0,
          savedCount: pinned ? 1 : 0,
          pending: 0,
          drafts: [],
          packErrors: [],
        };
      }
      if (op === 'resource_get') {
        return {
          itemId: 'drug-phe-reg',
          heads: [{ revisionId: 'rev-phe-1', payload: pheBody, deleted: false, updated: 1 }],
          notes:
            pinRev > 0
              ? [{ revisionId: `n-phe-${pinRev}`, payload: { text: '', saved: pinned }, deleted: false, updated: 2 }]
              : [],
          due: null,
          history: [],
          pack: { packVersion: 'R3', reviewedOn: '2026-12-29' },
        };
      }
      if (op === 'resource_pin') {
        if (failNextPin) {
          failNextPin = false;
          throw new Error('pin_network_fail');
        }
        pinned = Boolean(req.saved);
        pinRev += 1;
        return { itemId: req.itemId, revisionId: `n-phe-${pinRev}`, saved: pinned };
      }
      return undefined;
    });

    await act(async () =>
      root.render(<Resources mode="handbook" initial="drug-phe-reg" openBook={vi.fn()} exit={vi.fn()} />),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    // 1. Phenylephrine 4 µg/kg × 60 kg = 240 µg > trần 200 µg (0.2 mg) -> hiển thị đơn vị µg rõ ràng
    const dangerBanner = container.querySelector('[data-testid="drug-guardrail-danger"]')?.textContent ?? '';
    expect(dangerBanner).toContain('240 µg');
    expect(dangerBanner).toContain('200 µg');

    // 2. Mở ghi chú, gõ nháp chưa lưu
    const noteSummary = container.querySelector<HTMLElement>('.rs-note-details summary')!;
    await act(async () => noteSummary.click());
    const textarea = container.querySelector<HTMLTextAreaElement>('.rs-note-details textarea')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(textarea, 'Nháp pha 10 mg / 100 mL');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(textarea.value).toBe('Nháp pha 10 mg / 100 mL');

    // 3. Bấm Ghim mục lần 1 (lỗi IPC): giữ nguyên trạng thái chưa ghim & giữ nguyên văn bản nháp
    const pinBtn = container.querySelector<HTMLButtonElement>('[data-testid="handbook-pin-btn"]')!;
    await act(async () => pinBtn.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(container.querySelector('[data-testid="handbook-pin-btn"]')?.textContent).toBe('Ghim mục');
    expect(container.querySelector<HTMLTextAreaElement>('.rs-note-details textarea')?.value).toBe(
      'Nháp pha 10 mg / 100 mL',
    );

    // 4. Bấm Ghim mục lần 2 (thành công, đổi revisionId): vẫn bảo toàn nháp đang gõ trên Article mới
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="handbook-pin-btn"]')!.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(container.querySelector('[data-testid="handbook-pin-btn"]')?.textContent).toBe('Đã ghim');
    expect(container.querySelector<HTMLTextAreaElement>('.rs-note-details textarea')?.value).toBe(
      'Nháp pha 10 mg / 100 mL',
    );
  } finally {
    vi.useRealTimers();
  }
});

it('PR #388 hồi quy · đổi đồng thời mode và initial không hủy phiên open(initial) đang chạy', async () => {
  vi.useFakeTimers();
  try {
    const drugBody = create('drug').payload;
    drugBody.title = 'Rocuronium · 10 mg/mL';
    const onTabSynced = vi.fn();

    mock.mockImplementation(async (op) => {
      if (op === 'resource_list') {
        return {
          items: [],
          total: 0,
          hasPersonal: false,
          dueCount: 0,
          savedCount: 0,
          pending: 0,
          drafts: [],
          packErrors: [],
        };
      }
      if (op === 'resource_get') {
        await Promise.resolve();
        return {
          itemId: 'drug-roc',
          heads: [{ revisionId: 'rev-roc-1', payload: drugBody, deleted: false, updated: 1 }],
          notes: [],
          due: null,
          history: [],
        };
      }
      return undefined;
    });

    await act(async () =>
      root.render(<Resources mode="handbook" onTabSynced={onTabSynced} openBook={vi.fn()} exit={vi.fn()} />),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    // Giả lập đổi đồng thời mode ('handbook' -> 'osce') và initial mới trong cùng một render
    await act(async () =>
      root.render(
        <Resources
          mode="osce"
          initial={{ id: 'drug-roc', seq: 1 }}
          onTabSynced={onTabSynced}
          openBook={vi.fn()}
          exit={vi.fn()}
        />,
      ),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(container.querySelector('.rs-article-heading h2')?.textContent).toBe('Rocuronium · 10 mg/mL');
    expect(onTabSynced).toHaveBeenLastCalledWith('handbook');
  } finally {
    vi.useRealTimers();
  }
});
