import { invoke } from '@tauri-apps/api/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { banner, type Catalog, type Detail } from './model';
import {
  buildQuickRecallClozeSeed,
  buildQuickRecallDeck,
  QuickRecallStage,
} from './QuickRecallStage';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../flashcards/InlineClozeDrawer', () => ({
  InlineClozeDrawer: ({ seed, onSaved, onClose }: { seed: { extraNote?: string; sourceKind: string }; onSaved: () => void; onClose: () => void }) => (
    <div data-testid="mock-cloze-drawer" data-source-kind={seed.sourceKind}>
      <span data-testid="mock-cloze-note">{seed.extraNote}</span>
      <button type="button" onClick={onSaved}>Lưu Cloze</button>
      <button type="button" onClick={onClose}>Đóng Cloze</button>
    </div>
  ),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeDrugDetail(id: string, title: string, highAlert: boolean, saved = false): Detail {
  return {
    itemId: id,
    heads: [
      {
        revisionId: `${id}-r1`,
        deleted: false,
        updated: 1,
        payload: {
          kind: 'drug',
          title,
          scope: 'Nội dung học tập giả định',
          tags: '',
          category: 'iv_anesthetic',
          nodes: [],
          sources: [
            {
              sourceId: 'S1',
              author: 'Morgan',
              title: "Morgan & Mikhail's Clinical Anesthesiology",
              version: '7e',
              edition: '7',
              location: 'Ch. 9, tr. 240',
              checked: '2026-12-14',
              rights: 'local',
              url: '',
            },
          ],
          drugSpec: {
            isoClass: 'induction',
            highAlert,
            pk: {
              weightBasis: 'LBW (khởi mê)',
              onset: '15–45 giây',
              peak: '90 giây',
              duration: '5–10 phút',
              elimination: 'Gan',
            },
            dosing: [
              {
                indication: 'Khởi mê người lớn',
                route: 'IV bolus chậm',
                dose: '1–2,5 mg/kg',
              },
            ],
            safety: {
              contraindications: ['Sốc mất bù chưa tối ưu tiền gánh'],
            },
          },
        },
      },
    ],
    notes: saved ? [{ revisionId: `${id}-n1`, deleted: false, updated: 1, payload: { text: '', saved: true } }] : [],
    due: null,
    history: [],
  };
}

function makeScoreDetail(id: string, title: string, saved = false): Detail {
  return {
    itemId: id,
    heads: [
      {
        revisionId: `${id}-r1`,
        deleted: false,
        updated: 1,
        payload: {
          kind: 'score',
          title,
          scope: 'Ước tính nguy cơ PONV ở người lớn',
          tags: 'APFEL',
          category: 'periop_recovery',
          nodes: [],
          sources: [
            {
              sourceId: 'S1',
              author: 'Apfel',
              title: 'Apfel 1999',
              version: '1999',
              edition: '',
              location: 'Anesthesiology 91(3)',
              checked: '2026-12-14',
              rights: 'local',
              url: '',
            },
          ],
          formula: {
            version: 1,
            vars: [{ id: 'a', label: 'Giới nữ', unit: 'điểm', min: '0', max: '1' }],
            unit: 'điểm',
            digits: 0,
            expr: { op: 'var', id: 'a' },
            examples: [],
            tiers: [
              { min: '0', max: '0', rangeLabel: '0 điểm', summary: 'Nguy cơ thấp (~10%)', source: 'S1' },
            ],
          },
        },
      },
    ],
    notes: saved ? [{ revisionId: `${id}-n1`, deleted: false, updated: 1, payload: { text: '', saved: true } }] : [],
    due: null,
    history: [],
  };
}

function makeConflictDetail(id: string): Detail {
  const base = makeScoreDetail(id, 'Mục xung đột');
  return {
    ...base,
    heads: [base.heads[0], { ...base.heads[0], revisionId: `${id}-r2` }],
  };
}

function makeOsceDetail(id: string): Detail {
  const base = makeScoreDetail(id, 'Trạm OSCE');
  return {
    ...base,
    heads: [{ ...base.heads[0], payload: { ...base.heads[0].payload, kind: 'osce' } }],
  };
}

let container: HTMLDivElement;
let root: Root;

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('QuickRecallStage helpers & component', () => {
  it('buildQuickRecallDeck filters accurately and excludes OSCE and conflict items', () => {
    const details = [
      makeDrugDetail('d1', 'Propofol', true, true),
      makeDrugDetail('d2', 'Ondansetron', false, false),
      makeScoreDetail('s1', 'Apfel rút gọn', true),
      makeConflictDetail('c1'),
      makeOsceDetail('o1'),
    ];
    expect(buildQuickRecallDeck(details, 'all').map((c) => c.itemId)).toEqual(['d1', 'd2', 's1']);
    expect(buildQuickRecallDeck(details, 'high_alert').map((c) => c.itemId)).toEqual(['d1']);
    expect(buildQuickRecallDeck(details, 'drug').map((c) => c.itemId)).toEqual(['d1', 'd2']);
    expect(buildQuickRecallDeck(details, 'calc').map((c) => c.itemId)).toEqual(['s1']);
    expect(buildQuickRecallDeck(details, 'saved').map((c) => c.itemId)).toEqual(['d1', 's1']);
  });

  it('buildQuickRecallClozeSeed sets manual sourceKind, non-CDS banner, and no OSCE metadata', () => {
    const [card] = buildQuickRecallDeck([makeDrugDetail('d1', 'Propofol', true)], 'all');
    const seed = buildQuickRecallClozeSeed(card);
    expect(seed.sourceKind).toBe('manual');
    expect(seed.allowBasicToggle).toBe(true);
    expect(seed.extraNote).toContain(banner);
    expect(seed.extraNote).toContain("Morgan & Mikhail's Clinical Anesthesiology");
    expect(seed.extraNote).not.toContain('OSCE');
  });

  it('runs flip -> requeue -> known flow, guards IME Telex/VNI, opens Cloze, and keeps single primary', async () => {
    const d1 = makeDrugDetail('d1', 'Propofol', true, false);
    const s1 = makeScoreDetail('s1', 'Apfel rút gọn', false);
    const catalog: Catalog = {
      pending: 0,
      packErrors: [],
      drafts: [],
      total: 2,
      items: [
        { builtin: true, itemId: 'd1', kind: 'drug', title: 'Propofol', source: 'Morgan', version: '7', conflict: false, saved: false, due: null, last: null, highAlert: true },
        { builtin: true, itemId: 's1', kind: 'score', title: 'Apfel rút gọn', source: 'Apfel', version: '1999', conflict: false, saved: false, due: null, last: null },
      ],
    };
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === 'resource_list') return catalog;
      if (cmd === 'resource_get') {
        const { itemId } = (args as { request: { itemId: string } }).request;
        return itemId === 'd1' ? d1 : s1;
      }
      throw new Error(`unexpected ${cmd}`);
    });

    await act(async () => {
      root.render(<QuickRecallStage onClose={vi.fn()} onOpenItem={vi.fn()} />);
    });
    await flush();
    await flush();

    expect(container.querySelector('[data-testid="quick-recall-card"]')?.textContent).toContain('Propofol');
    expect(container.querySelectorAll('button[data-variant="primary"]')).toHaveLength(1);

    // Telex/VNI IME composing events and modifier combos MUST NOT flip the card.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', isComposing: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229 }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', altKey: true }));
    });
    expect(container.querySelector('[data-testid="quick-recall-answer"]')).toBeNull();

    // Flip card
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="quick-recall-reveal-btn"]')!.click();
    });
    expect(container.querySelector('[data-testid="quick-recall-answer"]')).not.toBeNull();
    expect(container.querySelectorAll('button[data-variant="primary"]')).toHaveLength(1);

    // Open Cloze drawer -> stage drops primary button so InlineClozeDrawer owns it.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="quick-recall-create-cloze-btn"]')!.click();
    });
    const drawer = container.querySelector('[data-testid="mock-cloze-drawer"]');
    expect(drawer?.getAttribute('data-source-kind')).toBe('manual');
    expect(container.querySelectorAll('button[data-variant="primary"]')).toHaveLength(0);
    await act(async () => {
      [...drawer!.querySelectorAll('button')].find((b) => b.textContent === 'Đóng Cloze')!.click();
    });

    // Requeue Propofol -> Apfel moves to front
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="quick-recall-again-btn"]')!.click();
    });
    expect(container.querySelector('[data-testid="quick-recall-card"]')?.textContent).toContain('Apfel rút gọn');
    expect(container.querySelector('[data-testid="quick-recall-progress-label"]')?.textContent).toContain('Xoay lại 1 lần');

    // Finish both cards -> completion screen
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="quick-recall-reveal-btn"]')!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="quick-recall-known-btn"]')!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="quick-recall-reveal-btn"]')!.click();
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="quick-recall-known-btn"]')!.click();
    });
    expect(container.querySelector('[data-testid="quick-recall-done"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="quick-recall-done"]')?.textContent).toContain('2/2');
  });

  it('shows honest error alert and retry button when resource_list fails', async () => {
    let calls = 0;
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'resource_list') {
        calls += 1;
        if (calls === 1) throw new Error('boom');
        return { pending: 0, packErrors: [], drafts: [], total: 0, items: [] } as Catalog;
      }
      return null;
    });
    await act(async () => {
      root.render(<QuickRecallStage onClose={vi.fn()} onOpenItem={vi.fn()} />);
    });
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Chưa tải được dữ liệu Phản xạ 5 phút');
    const retryBtn = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('Thử lại'))!;
    await act(async () => retryBtn.click());
    await flush();
    expect(container.querySelector('[data-testid="quick-recall-empty"]')).not.toBeNull();
  });

  it('supports non-IME Space/1/2 shortcuts, skips editable/dialog targets, switches filters, and surfaces resource_get errors', async () => {
    const d1 = makeDrugDetail('d1', 'Propofol', true, false);
    const s1 = makeScoreDetail('s1', 'Apfel rút gọn', true);
    const catalog: Catalog = {
      pending: 0,
      packErrors: [],
      drafts: [],
      total: 2,
      items: [
        { builtin: true, itemId: 'd1', kind: 'drug', title: 'Propofol', source: 'Morgan', version: '7', conflict: false, saved: false, due: null, last: null, highAlert: true },
        { builtin: true, itemId: 's1', kind: 'score', title: 'Apfel rút gọn', source: 'Apfel', version: '1999', conflict: false, saved: true, due: null, last: null },
      ],
    };
    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === 'resource_list') return catalog;
      if (cmd === 'resource_get') {
        const { itemId } = (args as { request: { itemId: string } }).request;
        return itemId === 'd1' ? d1 : s1;
      }
      throw new Error(`unexpected ${cmd}`);
    });

    await act(async () => {
      root.render(<QuickRecallStage onClose={vi.fn()} onOpenItem={vi.fn()} />);
    });
    await flush();
    await flush();

    // Target editable (contenteditable ancestor) không được kích hoạt lật thẻ
    const editableWrap = document.createElement('div');
    editableWrap.setAttribute('contenteditable', 'true');
    const innerSpan = document.createElement('span');
    editableWrap.appendChild(innerSpan);
    container.appendChild(editableWrap);
    await act(async () => {
      innerSpan.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="quick-recall-answer"]')).toBeNull();
    editableWrap.remove();

    // Space không IME lật thẻ; phím 1 trong <dialog open> không được xoay thẻ; phím 1 ngoài dialog xoay lại; Space -> 2 nhớ chuẩn
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    });
    expect(container.querySelector('[data-testid="quick-recall-answer"]')).not.toBeNull();
    const openDialog = document.createElement('dialog');
    openDialog.setAttribute('open', '');
    const dialogBtn = document.createElement('button');
    openDialog.appendChild(dialogBtn);
    container.appendChild(openDialog);
    await act(async () => {
      dialogBtn.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    });
    expect(container.querySelector('[data-testid="quick-recall-card"]')?.textContent).toContain('Propofol');
    openDialog.remove();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '1' }));
    });
    expect(container.querySelector('[data-testid="quick-recall-card"]')?.textContent).toContain('Apfel rút gọn');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '2' }));
    });
    expect(container.querySelector('[data-testid="quick-recall-card"]')?.textContent).toContain('Propofol');

    // Chuyển bộ lọc sang Đã ghim chỉ còn Apfel
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="quick-recall-filter-saved"]')!.click();
    });
    expect(container.querySelector('[data-testid="quick-recall-card"]')?.textContent).toContain('Apfel rút gọn');

    // Lỗi resource_get báo lỗi trung thực
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === 'resource_list') return catalog;
      if (cmd === 'resource_get') throw new Error('get-boom');
      return null;
    });
    await act(async () => {
      root.render(<QuickRecallStage key="qr-get-err" onClose={vi.fn()} onOpenItem={vi.fn()} />);
    });
    await flush();
    await flush();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Chưa tải được dữ liệu Phản xạ 5 phút');
  });
});
