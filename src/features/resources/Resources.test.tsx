import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import {
  __resetStoreGenerationForTest,
  beginStoreRestore,
  invalidateStoreGeneration,
} from '../../lib/storeGeneration';
import { Editor } from './editor/Editor';
import { Calculate } from './handbook/Calculate';
import {
  banner,
  create,
  source as makeSource,
  type Formula,
  type Run,
} from './model';
import { Practice } from './osce/Practice';
import { Resources } from './Resources';
import ibw from '../../../crates/ash-core/src/resources/r1/ibw.json';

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
  __resetStoreGenerationForTest();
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

  // 2. Trình soạn thảo Editor.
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

  // 3. Bài tập giả định Calculate và phiên luyện Practice.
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

it('open() bỏ qua phản hồi resource_get về muộn sau khi đổi thế hệ kho hoặc đã unmount (cả resolve lẫn reject)', async () => {
  const drugBody = create('drug').payload;
  drugBody.title = 'Thuốc thế hệ cũ';
  const onTabSynced = vi.fn();
  const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

  let resolveGet!: (value: unknown) => void;
  let rejectGet!: (reason?: unknown) => void;

  try {
    // 1) Đổi thế hệ kho (invalidateStoreGeneration) khi resource_get đang chờ -> bỏ qua cả resolve lẫn reject
    mock.mockImplementation((op) => {
      if (op === 'resource_get') {
        return new Promise((resolve, reject) => {
          resolveGet = resolve;
          rejectGet = reject;
        });
      }
      return Promise.resolve({ items: [], total: 0, drafts: [], pending: 0, packErrors: [] });
    });

    await act(async () =>
      root.render(
        <Resources
          mode="osce"
          initial={{ id: 'drug-stale-ok', seq: 1 }}
          onTabSynced={onTabSynced}
          openBook={vi.fn()}
          exit={vi.fn()}
        />,
      ),
    );
    act(() => {
      invalidateStoreGeneration();
    });
    await act(async () => {
      resolveGet({
        itemId: 'drug-stale-ok',
        heads: [{ revisionId: 'rev-1', payload: drugBody, deleted: false, updated: 1 }],
        notes: [],
        due: null,
        history: [],
      });
      await Promise.resolve();
    });
    expect(container.querySelector('.rs-article-heading')).toBeNull();
    expect(onTabSynced).not.toHaveBeenCalled();

    // Gọi open() mới sau khi thế hệ kho đã đổi trên cùng mount -> chặn ngay, không bắn thêm resource_get
    const callsAfterInvalidate = mock.mock.calls.filter(([op]) => op === 'resource_get').length;
    await act(async () =>
      root.render(
        <Resources
          mode="osce"
          initial={{ id: 'drug-stale-after', seq: 2 }}
          onTabSynced={onTabSynced}
          openBook={vi.fn()}
          exit={vi.fn()}
        />,
      ),
    );
    expect(mock.mock.calls.filter(([op]) => op === 'resource_get').length).toBe(callsAfterInvalidate);

    // 2) Reject về muộn sau invalidateStoreGeneration -> không hiển thị alert lỗi cũ
    act(() => {
      __resetStoreGenerationForTest();
    });
    await act(async () =>
      root.render(
        <Resources
          key="stale-err"
          mode="osce"
          initial={{ id: 'drug-stale-err', seq: 1 }}
          onTabSynced={onTabSynced}
          openBook={vi.fn()}
          exit={vi.fn()}
        />,
      ),
    );
    act(() => {
      invalidateStoreGeneration();
    });
    await act(async () => {
      rejectGet('stale');
      await Promise.resolve();
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();

    // 3a) Unmount thực sự khi resource_get đang chờ (resolve) -> bỏ qua, không gọi onTabSynced
    act(() => {
      __resetStoreGenerationForTest();
    });
    await act(async () =>
      root.render(
        <Resources
          key="unmount-open-resolve"
          mode="osce"
          initial={{ id: 'drug-unmounted', seq: 1 }}
          onTabSynced={onTabSynced}
          openBook={vi.fn()}
          exit={vi.fn()}
        />,
      ),
    );
    await act(async () => root.render(null));
    await act(async () => {
      resolveGet({
        itemId: 'drug-unmounted',
        heads: [{ revisionId: 'rev-2', payload: drugBody, deleted: false, updated: 1 }],
        notes: [],
        due: null,
        history: [],
      });
      await Promise.resolve();
    });
    expect(onTabSynced).not.toHaveBeenCalled();

    // 3b) Unmount thực sự khi resource_get đang chờ (reject) -> bỏ qua sạch, không lỗi/không setState sau unmount
    await act(async () =>
      root.render(
        <Resources
          key="unmount-open-reject"
          mode="osce"
          initial={{ id: 'drug-unmounted-err', seq: 1 }}
          onTabSynced={onTabSynced}
          openBook={vi.fn()}
          exit={vi.fn()}
        />,
      ),
    );
    await act(async () => root.render(null));
    await act(async () => {
      rejectGet('stale');
      await Promise.resolve();
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(onTabSynced).not.toHaveBeenCalled();

    // 4) StrictMode double-invoke mount effect vẫn mở trạm bình thường khi live.current=true và thế hệ còn hiệu lực
    await act(async () =>
      root.render(
        <StrictMode>
          <Resources
            key="strict-open"
            mode="osce"
            initial={{ id: 'drug-strict', seq: 1 }}
            onTabSynced={onTabSynced}
            openBook={vi.fn()}
            exit={vi.fn()}
          />
        </StrictMode>,
      ),
    );
    await act(async () => {
      resolveGet({
        itemId: 'drug-strict',
        heads: [{ revisionId: 'rev-3', payload: drugBody, deleted: false, updated: 1 }],
        notes: [],
        due: null,
        history: [],
      });
      await Promise.resolve();
    });
    expect(container.querySelector('.rs-article-heading h2')?.textContent).toBe('Thuốc thế hệ cũ');
    expect(onTabSynced).toHaveBeenLastCalledWith('handbook');
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  } finally {
    consoleErrorSpy.mockRestore();
  }
});

it('openDraft() và resource_list bỏ qua kết quả/lỗi về muộn hoặc chặn gọi mới sau khi đổi thế hệ kho', async () => {
  vi.useFakeTimers();
  const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  let resolveDraft!: (value: unknown) => void;
  let rejectDraft!: (reason?: unknown) => void;
  let resolveList!: (value: unknown) => void;

  try {
    // 1) openDraft(): đổi thế hệ kho khi resource_draft_get đang chờ -> không mở Editor
    mock.mockImplementation((op) => {
      if (op === 'resource_list') {
        return Promise.resolve({
          items: [],
          total: 0,
          drafts: [{ itemId: 'draft-1', title: 'Nháp thế hệ cũ' }],
          pending: 0,
          packErrors: [],
        });
      }
      if (op === 'resource_draft_get') {
        return new Promise((resolve, reject) => {
          resolveDraft = resolve;
          rejectDraft = reject;
        });
      }
      return Promise.resolve(undefined);
    });

    await act(async () => root.render(<Resources key="draft-ok" openBook={vi.fn()} exit={vi.fn()} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    await act(async () => button('Nháp thế hệ cũ').click());
    act(() => {
      invalidateStoreGeneration();
    });
    await act(async () => {
      resolveDraft(create('osce'));
      await Promise.resolve();
    });
    expect(container.querySelector('.rs-editor')).toBeNull();

    // Bấm mở nháp lần nữa sau khi đã đổi thế hệ kho -> chặn ngay, không gọi thêm resource_draft_get
    const draftCallsAfterInvalidate = mock.mock.calls.filter(([op]) => op === 'resource_draft_get').length;
    await act(async () => button('Nháp thế hệ cũ').click());
    expect(mock.mock.calls.filter(([op]) => op === 'resource_draft_get').length).toBe(
      draftCallsAfterInvalidate,
    );

    // 2) openDraft() reject về muộn sau đổi thế hệ kho -> không hiện alert cũ
    act(() => {
      __resetStoreGenerationForTest();
    });
    await act(async () => root.render(<Resources key="draft-err" openBook={vi.fn()} exit={vi.fn()} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    await act(async () => button('Nháp thế hệ cũ').click());
    act(() => {
      invalidateStoreGeneration();
    });
    await act(async () => {
      rejectDraft('stale');
      await Promise.resolve();
    });
    expect(container.querySelector('[role="alert"]')).toBeNull();

    // 3) resource_list đang bay mà đổi thế hệ kho -> bỏ kết quả về muộn, không đổ danh mục cũ
    act(() => {
      __resetStoreGenerationForTest();
    });
    mock.mockImplementation((op) => {
      if (op === 'resource_list') {
        return new Promise((resolve) => {
          resolveList = resolve;
        });
      }
      return Promise.resolve(undefined);
    });
    await act(async () => root.render(<Resources key="list-stale" openBook={vi.fn()} exit={vi.fn()} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    act(() => {
      invalidateStoreGeneration();
    });
    await act(async () => {
      resolveList({
        items: [
          {
            itemId: 'stale-item',
            title: 'Mục thế hệ cũ',
            source: 'QA',
            version: '1',
            kind: 'osce',
            builtin: false,
            saved: false,
            conflict: false,
            due: null,
            last: null,
          },
        ],
        total: 1,
        drafts: [],
        pending: 0,
        packErrors: [],
      });
      await Promise.resolve();
    });
    expect(container.querySelectorAll('.rs-entry')).toHaveLength(0);
    expect(consoleErrorSpy).not.toHaveBeenCalled();
  } finally {
    consoleErrorSpy.mockRestore();
    vi.useRealTimers();
  }
});

it('open() silentFocus bị thay thế không xóa cờ suppressFocus của lượt silentFocus mới hơn', async () => {
  vi.useFakeTimers();
  const layoutWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return (this as HTMLElement).classList?.contains('rs-layout') ? 1000 : 0;
    },
  });
  const pendingGets = new Map<string, (value: unknown) => void>();
  const osceBody = create('osce').payload;
  osceBody.title = 'Trạm A';
  const handbookBody = create('drug').payload;
  handbookBody.title = 'Thuốc B';

  mock.mockImplementation((op, args) => {
    const req = (args as { request?: { osce?: boolean; itemId?: string } })?.request;
    if (op === 'resource_list') {
      const isOsce = req?.osce !== false;
      return Promise.resolve({
        items: [
          {
            itemId: isOsce ? 'osce-a' : 'drug-b',
            title: isOsce ? 'Trạm A' : 'Thuốc B',
            source: 'QA',
            version: '1',
            kind: isOsce ? 'osce' : 'drug',
            builtin: false,
            saved: false,
            conflict: false,
            due: null,
            last: null,
          },
        ],
        total: 1,
        drafts: [],
        pending: 0,
        packErrors: [],
      });
    }
    if (op === 'resource_get' && req?.itemId) {
      return new Promise((resolve) => {
        pendingGets.set(req.itemId!, resolve);
      });
    }
    return Promise.resolve(undefined);
  });

  try {
    await act(async () => root.render(<Resources openBook={vi.fn()} exit={vi.fn()} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(pendingGets.has('osce-a')).toBe(true);

    // Chuyển sang tab Sổ tay khi osce-a (silentFocus) chưa trả về -> tự chọn drug-b (silentFocus mới)
    const handbookTab = button('Sổ tay');
    await act(async () => handbookTab.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(pendingGets.has('drug-b')).toBe(true);

    // Đặt tiêu điểm về tab Sổ tay trước khi lượt cũ (osce-a) kết thúc trước lượt mới (drug-b)
    handbookTab.focus();
    expect(document.activeElement).toBe(handbookTab);

    await act(async () => {
      pendingGets.get('osce-a')!({
        itemId: 'osce-a',
        heads: [{ revisionId: 'r-a', payload: osceBody, deleted: false, updated: 1 }],
        notes: [],
        due: null,
        history: [],
      });
      await Promise.resolve();
    });

    await act(async () => {
      pendingGets.get('drug-b')!({
        itemId: 'drug-b',
        heads: [{ revisionId: 'r-b', payload: handbookBody, deleted: false, updated: 1 }],
        notes: [],
        due: null,
        history: [],
      });
      await Promise.resolve();
    });

    expect(container.querySelector('.rs-reading h2')?.textContent).toBe('Thuốc B');
    expect(document.activeElement).not.toBe(container.querySelector('.rs-reading h2'));
  } finally {
    if (layoutWidthDesc) Object.defineProperty(HTMLElement.prototype, 'clientWidth', layoutWidthDesc);
    else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    vi.useRealTimers();
  }
});

it('Sources.find() bỏ qua kết quả/lỗi về muộn và chặn gọi mới sau khi đổi thế hệ kho', async () => {
  const body = create('osce').payload;
  body.sources[0].author = 'Tác giả QA';
  let resolveSources!: (value: unknown) => void;
  let rejectSources!: (reason?: unknown) => void;

  // 1) Resolve về muộn sau invalidateStoreGeneration -> bỏ qua, đồng thời chặn lần bấm mới
  mock.mockImplementation((op) => {
    if (op === 'resource_get') {
      return Promise.resolve({
        itemId: 'qa-src-ok',
        heads: [{ revisionId: 'r1', payload: body, deleted: false, updated: 1 }],
        notes: [],
        due: null,
        history: [],
      });
    }
    if (op === 'resource_sources') {
      return new Promise((resolve, reject) => {
        resolveSources = resolve;
        rejectSources = reject;
      });
    }
    return Promise.resolve({ items: [], total: 0, drafts: [], pending: 0, packErrors: [] });
  });

  await act(async () => root.render(<Resources key="src-ok" initial="qa-src-ok" openBook={vi.fn()} exit={vi.fn()} />));
  await act(async () => button('Xem nguồn').click());
  const dialogOk = container.querySelector('dialog.rs-sources[open]')!;
  const findBtnOk = Array.from(dialogOk.querySelectorAll('button')).find((b) => b.textContent === 'Tìm trong Thư viện')!;
  await act(async () => findBtnOk.click());
  expect(mock.mock.calls.filter(([op]) => op === 'resource_sources')).toHaveLength(1);

  act(() => {
    invalidateStoreGeneration();
  });
  await act(async () => {
    resolveSources([{ bookId: 'b1', bookTitle: 'Giáo trình cũ', pageIndex: 4 }]);
    await Promise.resolve();
  });
  expect(dialogOk.textContent).not.toContain('Giáo trình cũ');

  // Bấm tìm lại trên cùng mount sau khi đổi thế hệ kho -> chặn ngay, không gọi thêm resource_sources
  await act(async () => findBtnOk.click());
  expect(mock.mock.calls.filter(([op]) => op === 'resource_sources')).toHaveLength(1);

  // 2) Reject về muộn sau invalidateStoreGeneration -> không hiển thị alert lỗi cũ
  act(() => {
    __resetStoreGenerationForTest();
  });
  await act(async () => root.render(<Resources key="src-err" initial="qa-src-err" openBook={vi.fn()} exit={vi.fn()} />));
  await act(async () => button('Xem nguồn').click());
  const dialogErr = container.querySelector('dialog.rs-sources[open]')!;
  const findBtnErr = Array.from(dialogErr.querySelectorAll('button')).find((b) => b.textContent === 'Tìm trong Thư viện')!;
  await act(async () => findBtnErr.click());

  act(() => {
    invalidateStoreGeneration();
  });
  await act(async () => {
    rejectSources('stale_store');
    await Promise.resolve();
  });
  expect(dialogErr.querySelector('[role="alert"]')).toBeNull();
});

it.each(['startEditing', 'close', 'changeResults'] as const)(
  'reset suppressFocusRef trong %s để không nuốt tiêu điểm sau lượt silentFocus bị hủy',
  async (scenario) => {
    vi.useFakeTimers();
    const layoutWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).classList?.contains('rs-layout') ? 1000 : 0;
      },
    });
    const pendingGets = new Map<string, (value: unknown) => void>();
    const osceBody = create('osce').payload;
    osceBody.title = 'Trạm A';

    mock.mockImplementation((op, args) => {
      const req = (args as { request?: { osce?: boolean; filter?: string; itemId?: string } })?.request;
      if (op === 'resource_list') {
        if (req?.osce === false || req?.filter === 'due') {
          return Promise.resolve({ items: [], total: 0, drafts: [], pending: 0, packErrors: [] });
        }
        return Promise.resolve({
          items: [
            {
              itemId: 'osce-a',
              title: 'Trạm A',
              source: 'QA',
              version: '1',
              kind: 'osce',
              builtin: false,
              saved: false,
              conflict: false,
              due: null,
              last: null,
            },
          ],
          total: 1,
          drafts: [],
          pending: 0,
          packErrors: [],
        });
      }
      if (op === 'resource_get' && req?.itemId) {
        return new Promise((resolve) => {
          pendingGets.set(req.itemId!, resolve);
        });
      }
      return Promise.resolve(undefined);
    });

    try {
      await act(async () => root.render(<Resources key={`suppress-${scenario}`} openBook={vi.fn()} exit={vi.fn()} />));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      // Auto-select đã bật silentFocus và đang chờ resource_get('osce-a')
      expect(pendingGets.has('osce-a')).toBe(true);

      if (scenario === 'startEditing') {
        await act(async () => button('Tạo trạm').click());
      } else if (scenario === 'close') {
        // Đổi tab sang Sổ tay gọi close(), danh mục rỗng nên không chạy silentFocus thứ hai
        await act(async () => button('Sổ tay').click());
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });
        await act(async () => button('Thêm mục').click());
      } else {
        // Đổi bộ lọc gọi changeResults(), hủy lượt silentFocus đang bay
        await act(async () => button('Đến hạn').click());
        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });
        await act(async () => button('Tạo trạm').click());
      }

      // Lượt resource_get cũ trả về muộn vẫn bị bỏ qua và không cướp tiêu điểm khỏi trình soạn thảo
      await act(async () => {
        pendingGets.get('osce-a')!({
          itemId: 'osce-a',
          heads: [{ revisionId: 'r-a', payload: osceBody, deleted: false, updated: 1 }],
          notes: [],
          due: null,
          history: [],
        });
        await Promise.resolve();
      });

      const editorHeading = container.querySelector<HTMLElement>('.rs-panel:not(.rs-menu) h2');
      expect(editorHeading).not.toBeNull();
      expect(document.activeElement).toBe(editorHeading);
    } finally {
      if (layoutWidthDesc) Object.defineProperty(HTMLElement.prototype, 'clientWidth', layoutWidthDesc);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      vi.useRealTimers();
    }
  },
);

it('#533 · đóng Phản xạ 5 phút khôi phục tiêu điểm về nút handbook-quick-recall-btn sau khi React commit', async () => {
  mock.mockImplementation(async (cmd) => {
    if (cmd === 'resource_list') {
      return { pending: 0, packErrors: [], drafts: [], total: 0, items: [] };
    }
    return null;
  });
  await act(async () => {
    root.render(<Resources mode="handbook" openBook={vi.fn()} exit={vi.fn()} />);
  });
  const trigger = container.querySelector<HTMLButtonElement>('[data-testid="handbook-quick-recall-btn"]')!;
  expect(trigger).not.toBeNull();
  trigger.focus();
  await act(async () => {
    trigger.click();
  });
  const closeBtn = container.querySelector<HTMLButtonElement>('[data-testid="quick-recall-close-btn"]')!;
  expect(closeBtn).not.toBeNull();
  await act(async () => {
    closeBtn.click();
  });
  const restored = container.querySelector<HTMLButtonElement>('[data-testid="handbook-quick-recall-btn"]');
  expect(restored).not.toBeNull();
  expect(document.activeElement).toBe(restored);
});
