import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import {
  __resetStoreGenerationForTest,
  invalidateStoreGeneration,
} from '../../../lib/storeGeneration';
import { create, source as makeSource, type Run } from '../model';
import { Preview } from '../Preview';
import { Resources } from '../Resources';
import { splitClinicalBullets } from './OsceRubric';
import { Practice } from './Practice';
import last from '../../../../crates/ash-core/src/resources/r1/last.json';
import das from '../../../../crates/ash-core/src/resources/r1/das.json';
import mh from '../../../../crates/ash-core/src/resources/r1/mh.json';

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
const stationNote = () => container.querySelector('#rs-station-note')?.textContent;
const starts = () => mock.mock.calls.filter(([op]) => op === 'osce_start');
const renderDone = (extra: Partial<Run> = {}) =>
  act(async () => root.render(<Practice initial={doneRun(extra)} open={vi.fn()} close={vi.fn()} />));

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
  const completedRun: Run = {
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
  const ratedRun: Run = { ...completedRun, seq: 3, intervals: [] };
  const onDataChanged = vi.fn();
  const close = vi.fn();

  mock.mockImplementation(async (op) =>
    op === 'osce_step' ? completedRun : op === 'osce_rate' ? ratedRun : station268(1),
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
  expect(container.querySelectorAll('h1')).toHaveLength(1);
  expect(container.querySelector('h1')?.textContent).toBe('Lưu đồ OSCE');
  expect(container.querySelectorAll('[role="group"][aria-label="Chú giải màu lưu đồ"] .rs-legend-item'))
    .toHaveLength(4);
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
  const step3Inspect = container.querySelector<HTMLButtonElement>('button[aria-label="OSCE · Chi tiết bước 3"]')!;
  expect(step3Inspect.textContent).toBe('OSCE');
  expect(step3Inspect.getAttribute('aria-expanded')).toBe('false');
  await act(async () => step3Inspect.click());
  expect(step3Inspect.textContent).toBe('Đóng');
  expect(step3Inspect.getAttribute('aria-label')).toBe('Đóng chi tiết bước 3');
  expect(step3Inspect.getAttribute('aria-expanded')).toBe('true');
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

it('splitClinicalBullets tách ý rõ ràng, gộp đoạn mở đầu ngắn và trả rỗng khi chuỗi trắng', () => {
  expect(splitClinicalBullets('   ')).toEqual([]);
  expect(splitClinicalBullets('Ngừng tiêm thuốc tê. Gọi hỗ trợ khẩn cấp.')).toEqual([
    'Ngừng tiêm thuốc tê.',
    'Gọi hỗ trợ khẩn cấp.',
  ]);
  expect(splitClinicalBullets('Bước 1. Kiểm soát đường thở ngay.\nĐặt đường truyền lớn.')).toEqual([
    'Bước 1. Kiểm soát đường thở ngay.',
    'Đặt đường truyền lớn.',
  ]);
});

it('Preview và OsceRubric giữ trạng thái tick khi chuyển qua lại Lưu đồ ↔ Bảng chấm và đặt lại khi đổi trạm', async () => {
  const body = create('osce').payload;
  body.title = 'Trạm kiểm tra Rubric';
  body.nodes = [
    {
      id: 'n1',
      kind: 'end',
      prompt: 'Bước xử trí chính',
      answer: 'Gọi hỗ trợ khẩn cấp. Bảo đảm thông khí oxy 100%.',
      source: body.sources[0].sourceId,
      edges: [],
    },
  ];

  await act(async () =>
    root.render(<Preview body={body} osceViewMode="rubric" stationKey="station-a:r1" />),
  );
  expect(container.querySelector('[data-testid="osce-rubric-progress"]')?.textContent).toBe('Đã đạt 0 / 2 ý');
  await act(async () =>
    container.querySelector<HTMLInputElement>('table.rs-rubric-table input[type="checkbox"]')!.click(),
  );
  expect(container.querySelector('[data-testid="osce-rubric-progress"]')?.textContent).toBe('Đã đạt 1 / 2 ý');

  // Chuyển sang Lưu đồ rồi quay lại Bảng chấm cùng trạm -> giữ nguyên 1/2 ý đã tick
  await act(async () =>
    root.render(<Preview body={body} osceViewMode="flow" stationKey="station-a:r1" />),
  );
  expect(container.querySelector('table.rs-rubric-table')).toBeNull();
  await act(async () =>
    root.render(<Preview body={body} osceViewMode="rubric" stationKey="station-a:r1" />),
  );
  expect(container.querySelector('[data-testid="osce-rubric-progress"]')?.textContent).toBe('Đã đạt 1 / 2 ý');

  // Đổi sang trạm mới -> đặt lại sạch tiến độ bảng chấm về 0/2
  await act(async () =>
    root.render(<Preview body={body} osceViewMode="rubric" stationKey="station-b:r1" />),
  );
  expect(container.querySelector('[data-testid="osce-rubric-progress"]')?.textContent).toBe('Đã đạt 0 / 2 ý');
});

describe('#514 · OSCE Practice Cần ôn → Tạo thẻ InlineClozeDrawer', () => {
  const defaultDeck = {
    id: 'deck-default',
    name: 'Bộ thẻ mặc định',
    description: null,
    colorToken: 'teal',
    sortOrder: 0,
    isDefault: true,
    cardCount: 0,
    createdMs: 0,
    updatedMs: 0,
  };
  const savedCardFixture = {
    id: 'fc-osce-1',
    deckId: 'deck-default',
    cardType: 'cloze',
    front: '',
    back: '',
    clozeTemplate: '{{c1::Xử trí}}',
    extraNote: null,
    sourceKind: 'manual',
    sourceRef: {},
    sourceQuestionId: null,
    sourceHighlightId: null,
    state: 'new',
    dueEpochMs: null,
    stability: 0,
    difficulty: 0,
    reps: 0,
    lapses: 0,
    isSuspended: false,
    createdMs: 1,
    updatedMs: 1,
  };

  function makeStationDetail(revisionId = 'r1') {
    const src = {
      ...makeSource(),
      sourceId: 'src-asra',
      title: 'ASRA LAST Checklist',
      version: '2020',
      edition: 'v3',
      location: 'Mục 2',
    };
    const body = create('osce').payload;
    body.title = 'Ngộ độc thuốc tê (LAST)';
    body.sources = [src];
    body.nodes = [
      {
        id: 'n1',
        kind: 'step',
        prompt: 'Ngừng tiêm thuốc tê',
        answer: 'Ngừng ngay truyền/tiêm thuốc tê và gọi hỗ trợ.',
        source: src.sourceId,
        edges: [],
      },
      {
        id: 'n2',
        kind: 'branch',
        prompt: 'Xử trí triệu chứng thần kinh',
        answer: 'Ưu tiên Benzodiazepine; tránh Propofol liều cao khi tụt huyết áp.',
        source: src.sourceId,
        edges: [],
      },
      {
        id: 'n3',
        kind: 'step',
        prompt: 'Truyền Lipid 20%',
        answer: 'Bolus 1,5 mL/kg trong 2–3 phút rồi truyền 0,25 mL/kg/phút.',
        source: src.sourceId,
        edges: [],
      },
    ];
    return {
      itemId: 'osce-514',
      due: null,
      notes: [],
      history: [],
      heads: [{ revisionId, updated: 1, deleted: false, payload: body }],
    };
  }

  function makeRun514(steps: NonNullable<Run['steps']>, revisionId = 'r1'): Run {
    return {
      itemId: 'osce-514',
      revisionId,
      runId: 'run-514',
      seq: 8,
      title: 'Ngộ độc thuốc tê (LAST)',
      scope: 'Cấp cứu chu phẫu',
      sourceLabel: 'ASRA · 2020',
      paused: false,
      scheduled: false,
      status: 'done',
      canSkip: true,
      prompt: steps[steps.length - 1].prompt,
      step: steps[steps.length - 1],
      steps,
    };
  }

  function setFieldValue(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  it('chỉ bước Cần ôn có nút Tạo thẻ >= 48dp, mở InlineClozeDrawer điền sẵn non-CDS và lưu sourceKind=manual, sourceRef={}', async () => {
    const detail = makeStationDetail('r1');
    const onDataChanged = vi.fn();
    mock.mockImplementation(async (op) => {
      if (op === 'resource_get') return detail;
      if (op === 'flashcard_list_decks') return [defaultDeck];
      if (op === 'flashcard_create_card') return savedCardFixture;
      return undefined;
    });

    const run = makeRun514([
      { node: 'n1', ordinal: 1, prompt: 'Ngừng tiêm thuốc tê', revealed: true, mark: 'known', choice: '', elapsed: 3000 },
      { node: 'n2', ordinal: 2, prompt: 'Xử trí triệu chứng thần kinh', revealed: true, mark: 'again', choice: 'Co giật', elapsed: 6000 },
      { node: 'n3', ordinal: 3, prompt: 'Truyền Lipid 20%', revealed: true, mark: 'skip', choice: '', elapsed: 2000 },
    ]);

    await act(async () =>
      root.render(<Practice initial={run} open={vi.fn()} close={vi.fn()} onDataChanged={onDataChanged} />),
    );

    expect(container.querySelector('[data-testid="osce-step-create-card-1"]')).toBeNull();
    expect(container.querySelector('[data-testid="osce-step-create-card-3"]')).toBeNull();
    const createBtn = container.querySelector<HTMLButtonElement>('[data-testid="osce-step-create-card-2"]')!;
    expect(createBtn).not.toBeNull();
    expect(createBtn.classList.contains('min-h-touch')).toBe(true);
    expect(createBtn.getAttribute('data-variant')).toBe('secondary');
    expect(createBtn.getAttribute('data-size')).toBeNull();
    expect(createBtn.getAttribute('aria-label')).toBe('Tạo thẻ cho bước 2');
    expect(createBtn.getAttribute('aria-expanded')).toBe('false');
    expect(createBtn.disabled).toBe(false);

    // Mở InlineClozeDrawer
    await act(async () => createBtn.click());
    expect(createBtn.getAttribute('aria-expanded')).toBe('true');
    const drawer = container.querySelector('.rs-practice-cloze .inline-cloze-drawer')!;
    expect(drawer).not.toBeNull();

    const clozeField = drawer.querySelector<HTMLTextAreaElement>('textarea[aria-label="Nội dung thẻ Cloze"]')!;
    expect(clozeField.value).toBe(
      'Xử trí triệu chứng thần kinh (Co giật) — Ưu tiên Benzodiazepine; tránh Propofol liều cao khi tụt huyết áp.',
    );

    const noteField = drawer.querySelector<HTMLInputElement>('input[aria-label="Ghi chú bổ sung cho thẻ"]')!;
    expect(noteField.value).toContain('OSCE · Ngộ độc thuốc tê (LAST) (Bước 2)');
    expect(noteField.value).toContain('Nguồn: ASRA LAST Checklist · 2020 · v3 · Mục 2');
    expect(noteField.value).toContain('Phục vụ học tập, không thay thế phác đồ lâm sàng');
    expect(noteField.value).not.toContain('\n');

    // Chuyển Cloze -> Thẻ cơ bản kiểm tra mặc định mặt trước/sau rồi quay lại Cloze
    const basicRadio = Array.from(drawer.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find(
      (b) => b.textContent === 'Thẻ cơ bản',
    )!;
    const clozeRadio = Array.from(drawer.querySelectorAll<HTMLButtonElement>('[role="radio"]')).find(
      (b) => b.textContent === 'Cloze',
    )!;
    await act(async () => basicRadio.click());
    const frontField = drawer.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mặt trước thẻ cơ bản"]')!;
    const backField = drawer.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mặt sau thẻ cơ bản"]')!;
    expect(frontField.value).toBe('Ngộ độc thuốc tê (LAST) · Bước 2: Xử trí triệu chứng thần kinh (Co giật)');
    expect(backField.value).toBe('Ưu tiên Benzodiazepine; tránh Propofol liều cao khi tụt huyết áp.');

    await act(async () => clozeRadio.click());
    const wrapBtn = Array.from(drawer.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Bọc {{c1::...}}'),
    )!;
    await act(async () => wrapBtn.click());

    const saveBtn = Array.from(drawer.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Lưu vào FSRS'),
    )!;
    await act(async () => saveBtn.click());

    const createCall = mock.mock.calls.find(([op]) => op === 'flashcard_create_card');
    expect(createCall).toBeDefined();
    const payload = (createCall![1] as { input: Record<string, unknown> }).input;
    expect(payload.sourceKind).toBe('manual');
    expect(payload.sourceRef).toEqual({});
    expect('osce' in (payload.sourceRef as Record<string, unknown>)).toBe(false);
    expect(payload.sourceQuestionId).toBeNull();
    expect(payload.sourceHighlightId).toBeNull();
    expect(String(payload.extraNote)).toContain('Phục vụ học tập, không thay thế phác đồ lâm sàng');

    expect(container.textContent).toContain('Đã lưu thẻ cho bước 2 vào FSRS.');
    expect(onDataChanged).toHaveBeenCalledTimes(1);

    // Đóng khung trả tiêu điểm về nút Tạo thẻ bước 2
    const closeBtn = drawer.querySelector<HTMLButtonElement>('button[aria-label="Đóng khung tạo thẻ"]')!;
    await act(async () => closeBtn.click());
    expect(container.querySelector('.rs-practice-cloze')).toBeNull();
    expect(document.activeElement).toBe(createBtn);
  });

  it('khóa trung thực nút Tạo thẻ khi trạm bị xóa, lỗi đọc, xung đột hoặc nút cũ bị đổi; Thử lại thành công mở khóa lại', async () => {
    const runWithAgain = makeRun514([
      { node: 'n1', ordinal: 1, prompt: 'Ngừng tiêm thuốc tê', revealed: true, mark: 'known', choice: '', elapsed: 1000 },
      { node: 'n2', ordinal: 2, prompt: 'Xử trí triệu chứng thần kinh', revealed: true, mark: 'again', choice: '', elapsed: 4000 },
    ]);

    // 1. Trạm bị xóa (missing_resource)
    mock.mockRejectedValue('missing_resource');
    await act(async () =>
      root.render(<Practice key="gone" initial={runWithAgain} open={vi.fn()} close={vi.fn()} />),
    );
    const goneBtn = container.querySelector<HTMLButtonElement>('[data-testid="osce-step-create-card-2"]')!;
    expect(goneBtn.disabled).toBe(true);
    expect(goneBtn.getAttribute('aria-describedby')).toBe('rs-station-note');
    expect(stationNote()).toBe('Trạm này không còn trong kho.');

    // 2. Lỗi đọc tạm thời (database is locked) -> Thử lại thành công -> mở khóa & mở drawer
    let fail = true;
    const detail = makeStationDetail('r1');
    mock.mockImplementation(async (op) => {
      if (op === 'resource_get') {
        if (fail) throw 'database is locked';
        return detail;
      }
      if (op === 'flashcard_list_decks') return [defaultDeck];
      return undefined;
    });
    await act(async () =>
      root.render(<Practice key="failed" initial={runWithAgain} open={vi.fn()} close={vi.fn()} />),
    );
    const failedBtn = container.querySelector<HTMLButtonElement>('[data-testid="osce-step-create-card-2"]')!;
    expect(failedBtn.disabled).toBe(true);
    expect(failedBtn.getAttribute('aria-describedby')).toBe('rs-station-note');
    expect(stationNote()).toBe('Chưa đọc được trạm. Hãy thử lại để luyện tiếp hoặc xem lịch ôn.');

    fail = false;
    await act(async () => button('Thử lại').click());
    expect(stationNote()).toBeUndefined();
    expect(failedBtn.disabled).toBe(false);
    expect(failedBtn.getAttribute('aria-describedby')).toBeNull();
    await act(async () => failedBtn.click());
    expect(container.querySelector('.rs-practice-cloze .inline-cloze-drawer')).not.toBeNull();

    // 3. Trạm xung đột (2 heads)
    mock.mockImplementation(async (op) => {
      if (op === 'resource_get') {
        return { ...detail, heads: [detail.heads[0], { ...detail.heads[0], revisionId: 'r2' }] };
      }
      return undefined;
    });
    await act(async () =>
      root.render(<Practice key="conflict" initial={runWithAgain} open={vi.fn()} close={vi.fn()} />),
    );
    const conflictBtn = container.querySelector<HTMLButtonElement>('[data-testid="osce-step-create-card-2"]')!;
    expect(conflictBtn.disabled).toBe(true);
    expect(conflictBtn.getAttribute('aria-describedby')).toBe('rs-station-note');
    expect(stationNote()).toContain('Có nhiều phiên bản');

    // 4. Bước có s.node không còn trong phiên bản trạm hiện tại -> khóa & giải thích, tuyệt đối không đoán nút khác
    const runRemovedNode = makeRun514([
      { node: 'n1', ordinal: 1, prompt: 'Ngừng tiêm thuốc tê', revealed: true, mark: 'known', choice: '', elapsed: 1000 },
      { node: 'n-deleted', ordinal: 2, prompt: 'Xử trí triệu chứng thần kinh', revealed: true, mark: 'again', choice: '', elapsed: 4000 },
    ]);
    mock.mockImplementation(async (op) => (op === 'resource_get' ? detail : undefined));
    await act(async () =>
      root.render(<Practice key="changed" initial={runRemovedNode} open={vi.fn()} close={vi.fn()} />),
    );
    const changedBtn = container.querySelector<HTMLButtonElement>('[data-testid="osce-step-create-card-2"]')!;
    expect(changedBtn.disabled).toBe(true);
    expect(changedBtn.getAttribute('aria-describedby')).toBe('rs-step-note-2');
    expect(container.querySelector('#rs-step-note-2')?.textContent).toBe(
      'Bước này đã thay đổi trong phiên bản trạm hiện tại nên chưa thể điền sẵn thẻ.',
    );
  });

  it('bảo vệ nháp InlineClozeDrawer bằng hộp xác nhận Bỏ thẻ chưa lưu? khi chuyển bước Cần ôn khác hoặc bấm Về danh mục', async () => {
    const detail = makeStationDetail('r1');
    const close = vi.fn();
    mock.mockImplementation(async (op) => {
      if (op === 'resource_get') return detail;
      if (op === 'flashcard_list_decks') return [defaultDeck];
      return undefined;
    });

    const runTwoAgain = makeRun514([
      { node: 'n1', ordinal: 1, prompt: 'Ngừng tiêm thuốc tê', revealed: true, mark: 'again', choice: '', elapsed: 1000 },
      { node: 'n2', ordinal: 2, prompt: 'Xử trí triệu chứng thần kinh', revealed: true, mark: 'again', choice: '', elapsed: 4000 },
    ]);

    await act(async () =>
      root.render(<Practice initial={runTwoAgain} open={vi.fn()} close={close} />),
    );

    const btn1 = container.querySelector<HTMLButtonElement>('[data-testid="osce-step-create-card-1"]')!;
    const btn2 = container.querySelector<HTMLButtonElement>('[data-testid="osce-step-create-card-2"]')!;

    await act(async () => btn1.click());
    const note1 = container.querySelector<HTMLInputElement>('input[aria-label="Ghi chú bổ sung cho thẻ"]')!;
    await act(async () => setFieldValue(note1, 'Nháp đang sửa ở bước 1'));

    // Bấm Tạo thẻ của bước 2 -> hiện hộp xác nhận Bỏ thẻ chưa lưu?
    await act(async () => btn2.click());
    const dlgSwitch = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
    expect(dlgSwitch).not.toBeNull();
    expect(dlgSwitch.textContent).toContain('Bỏ thẻ chưa lưu?');

    // Chọn Tiếp tục sửa -> giữ nguyên bước 1 và nháp đang sửa
    await act(async () => dlgSwitch.querySelector<HTMLButtonElement>('[data-confirm="cancel"]')!.click());
    expect(btn1.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Ghi chú bổ sung cho thẻ"]')!.value).toBe(
      'Nháp đang sửa ở bước 1',
    );

    // Bấm Tạo thẻ bước 2 lần nữa và chấp nhận Bỏ thẻ chưa lưu -> chuyển sang bước 2
    await act(async () => btn2.click());
    await act(async () =>
      document.querySelector<HTMLButtonElement>('dialog.ash-confirm[open] [data-confirm="accept"]')!.click(),
    );
    expect(btn1.getAttribute('aria-expanded')).toBe('false');
    expect(btn2.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Ghi chú bổ sung cho thẻ"]')!.value).toContain(
      'Bước 2',
    );

    // Sửa nháp ở bước 2 rồi bấm Về danh mục -> hiện hộp xác nhận Bỏ thẻ chưa lưu?
    const note2 = container.querySelector<HTMLInputElement>('input[aria-label="Ghi chú bổ sung cho thẻ"]')!;
    await act(async () => setFieldValue(note2, 'Nháp đang sửa ở bước 2'));
    await act(async () => button('Về danh mục').click());
    const dlgLeave = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]')!;
    expect(dlgLeave).not.toBeNull();
    expect(dlgLeave.textContent).toContain('Bỏ thẻ chưa lưu?');
    expect(close).not.toHaveBeenCalled();

    // Hủy rời -> giữ nguyên; bấm lại và chấp nhận -> gọi close()
    await act(async () => dlgLeave.querySelector<HTMLButtonElement>('[data-confirm="cancel"]')!.click());
    expect(close).not.toHaveBeenCalled();

    await act(async () => button('Về danh mục').click());
    await act(async () =>
      document.querySelector<HTMLButtonElement>('dialog.ash-confirm[open] [data-confirm="accept"]')!.click(),
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('gõ Space và tổ hợp Telex/VNI (isComposing, keyCode=229) trong InlineClozeDrawer không bị cướp phím và giữ nháp khi xoay màn hình', async () => {
    const detail = makeStationDetail('r1');
    mock.mockImplementation(async (op) => {
      if (op === 'resource_get') return detail;
      if (op === 'flashcard_list_decks') return [defaultDeck];
      return undefined;
    });

    const run = makeRun514([
      { node: 'n2', ordinal: 1, prompt: 'Xử trí triệu chứng thần kinh', revealed: true, mark: 'again', choice: '', elapsed: 3000 },
    ]);

    await act(async () =>
      root.render(<Practice initial={run} open={vi.fn()} close={vi.fn()} />),
    );
    await act(async () =>
      container.querySelector<HTMLButtonElement>('[data-testid="osce-step-create-card-1"]')!.click(),
    );

    const drawer = container.querySelector('.rs-practice-cloze .inline-cloze-drawer')!;
    const clozeField = drawer.querySelector<HTMLTextAreaElement>('textarea[aria-label="Nội dung thẻ Cloze"]')!;
    const noteField = drawer.querySelector<HTMLInputElement>('input[aria-label="Ghi chú bổ sung cho thẻ"]')!;

    await act(async () => {
      clozeField.focus();
      setFieldValue(clozeField, 'Nháp tiếng Việt {{c1::co giật}}');
    });

    for (const target of [clozeField, noteField]) {
      target.focus();
      const spaceEvt = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
      const composingEvt = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
      Object.defineProperty(composingEvt, 'isComposing', { value: true });
      const key229Evt = new KeyboardEvent('keydown', { key: 's', keyCode: 229, bubbles: true, cancelable: true });

      target.dispatchEvent(spaceEvt);
      target.dispatchEvent(composingEvt);
      target.dispatchEvent(key229Evt);

      expect(spaceEvt.defaultPrevented).toBe(false);
      expect(composingEvt.defaultPrevented).toBe(false);
      expect(key229Evt.defaultPrevented).toBe(false);
    }

    // Enter khi Telex/VNI đang composing trên nút Lưu vào FSRS bị chặn (không gửi flashcard_create_card)
    const saveBtn = Array.from(drawer.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Lưu vào FSRS'),
    )!;
    const enterComposing = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    Object.defineProperty(enterComposing, 'isComposing', { value: true });
    const enter229 = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true });
    saveBtn.dispatchEvent(enterComposing);
    saveBtn.dispatchEvent(enter229);
    expect(enterComposing.defaultPrevented).toBe(true);
    expect(enter229.defaultPrevented).toBe(true);
    expect(mock).not.toHaveBeenCalledWith('flashcard_create_card', expect.anything());

    // Xoay kích thước màn hình Red Magic Astra Dọc <-> Ngang giữ nguyên drawer và nội dung nháp
    const resize = async (width: number, height: number) =>
      act(async () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
        window.dispatchEvent(new Event('resize'));
      });
    await resize(1440, 900);
    await resize(900, 1440);
    expect(container.querySelector('.rs-practice-cloze .inline-cloze-drawer')).not.toBeNull();
    expect(
      container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Nội dung thẻ Cloze"]')!.value,
    ).toBe('Nháp tiếng Việt {{c1::co giật}}');
  });
});
