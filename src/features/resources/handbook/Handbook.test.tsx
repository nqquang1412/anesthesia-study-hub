import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { banner, formula, type Body, type Formula } from '../model';
import { Resources } from '../Resources';
import { Calculate } from './Calculate';
import {
  findMatchingDrugForTerm,
  findMentionedDrugs,
  type CatalogDrugEntry,
} from './drugMatcher';
import {
  getDrugSessionWeight,
  resetDrugSessionWeight,
  setDrugSessionWeight,
  useDrugSessionWeight,
} from './drugSessionWeight';
import ibw from '../../../../crates/ash-core/src/resources/r1/ibw.json';
import apfel from '../../../../crates/ash-core/src/resources/r1/apfel.json';
import pro from '../../../../crates/ash-core/src/resources/r1/pro.json';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
const mock = vi.mocked(invoke);
let root: Root, container: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  mock.mockReset();
  resetDrugSessionWeight();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetDrugSessionWeight();
});
const button = (text: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text)!;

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

it('drugMatcher khớp tên thuốc, biệt dược/đồng nghĩa tiếng Việt, tôn trọng ranh giới từ và xử lý đầu vào rỗng', () => {
  const catalog: CatalogDrugEntry[] = [
    { itemId: 'd-txa', title: 'Tranexamic Acid (TXA) · 100 mg/mL', isoClass: 'misc' },
    { itemId: 'd-nor', title: 'Norepinephrine · 1 mg/mL', isoClass: 'vasopressor', highAlert: true },
    { itemId: 'd-pro', title: 'Propofol · 10 mg/mL', isoClass: 'induction' },
  ];

  expect(findMentionedDrugs([], catalog)).toEqual([]);
  expect(findMentionedDrugs(['   ', null, undefined], catalog)).toEqual([]);
  expect(findMentionedDrugs(['Propofol'], [])).toEqual([]);

  const hits = findMentionedDrugs(
    ['Truyền Axit Tranexamic trước rạch da, duy trì Noradrenaline và Diprivan.'],
    catalog,
  );
  expect(hits.map((h) => h.itemId)).toEqual(['d-txa', 'd-nor', 'd-pro']);
  expect(hits[0].shortName).toBe('Tranexamic Acid');

  // Không khớp dính bên trong từ khác (ranh giới chữ/số)
  expect(findMentionedDrugs(['MicropropofolX và ATXAb'], catalog)).toEqual([]);

  expect(findMatchingDrugForTerm('Levophed', catalog)?.itemId).toBe('d-nor');
  expect(findMatchingDrugForTerm('  ', catalog)).toBeNull();
});

it('drugSessionWeight giữ duy nhất 1 nguồn trạng thái RAM dùng chung và không ghi localStorage/sessionStorage', async () => {
  const lsSpy = vi.spyOn(Storage.prototype, 'setItem');
  try {
    function Probe({ id }: { id: string }) {
      const [w, setW, resetW] = useDrugSessionWeight();
      return (
        <div>
          <span data-testid={`w-${id}`}>{w}</span>
          <button type="button" data-testid={`set-${id}`} onClick={() => setW('75')}>
            Set
          </button>
          <button type="button" data-testid={`reset-${id}`} onClick={resetW}>
            Reset
          </button>
        </div>
      );
    }

    await act(async () =>
      root.render(
        <>
          <Probe id="a" />
          <Probe id="b" />
        </>,
      ),
    );
    expect(getDrugSessionWeight()).toBe('60');
    expect(container.querySelector('[data-testid="w-a"]')?.textContent).toBe('60');
    expect(container.querySelector('[data-testid="w-b"]')?.textContent).toBe('60');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="set-a"]')!.click();
    });
    expect(getDrugSessionWeight()).toBe('75');
    expect(container.querySelector('[data-testid="w-a"]')?.textContent).toBe('75');
    expect(container.querySelector('[data-testid="w-b"]')?.textContent).toBe('75');

    act(() => setDrugSessionWeight('82'));
    expect(container.querySelector('[data-testid="w-b"]')?.textContent).toBe('82');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="reset-b"]')!.click();
    });
    expect(getDrugSessionWeight()).toBe('60');
    expect(container.querySelector('[data-testid="w-a"]')?.textContent).toBe('60');
    expect(lsSpy).not.toHaveBeenCalled();
  } finally {
    lsSpy.mockRestore();
  }
});
