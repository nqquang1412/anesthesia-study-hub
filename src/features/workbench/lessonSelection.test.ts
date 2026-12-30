import { describe, expect, it } from 'vitest';
import type { QBankFilterLessonDto } from '../../lib/tauriApi';
import {
  EMPTY_LESSON_SELECTION,
  createLessonSelection,
  lessonPairKey,
  materializeLessonSelection,
  resolveLessonSelection,
  toggleLessonSelection,
} from './lessonSelection';

const LESSONS_M1: QBankFilterLessonDto[] = [
  {
    moduleExternalId: 'M1',
    externalId: 'SHARED-L1',
    name: 'Đường thở cơ sở',
    orderIndex: 1,
    questionCount: 5,
  },
  {
    moduleExternalId: 'M1',
    externalId: 'L-ONLY-A',
    name: 'Dược lý A',
    orderIndex: 2,
    questionCount: 4,
  },
];

const LESSONS_M2: QBankFilterLessonDto[] = [
  {
    moduleExternalId: 'M2',
    externalId: 'SHARED-L1',
    name: 'Đường thở nâng cao',
    orderIndex: 1,
    questionCount: 7,
  },
  {
    moduleExternalId: 'M2',
    externalId: 'L-ONLY-B',
    name: 'Huyết động B',
    orderIndex: 2,
    questionCount: 6,
  },
];

const ALL_LESSONS = [...LESSONS_M1, ...LESSONS_M2];

describe('lessonSelection', () => {
  it('tạo khóa cặp đơn ánh kể cả khi mã chứa dấu / hoặc dấu phẩy', () => {
    expect(lessonPairKey('a/b', 'c')).not.toBe(lessonPairKey('a', 'b/c'));
    expect(lessonPairKey('a,b', 'c')).not.toBe(lessonPairKey('a', 'b,c'));
  });

  it('ưu tiên lessonKeys hơn lessonExternalIds giống hợp đồng Rust', () => {
    const sel = createLessonSelection({
      lessonKeys: [{ moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' }],
      lessonExternalIds: ['SHARED-L1', 'L-ONLY-B'],
    });
    expect(sel).toEqual({
      keys: [{ moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' }],
      legacyIds: [],
    });
  });

  it('bật tắt độc lập hai bài trùng externalId giữa hai chuyên đề và báo ngoài phạm vi theo đúng cặp', () => {
    let sel = toggleLessonSelection(EMPTY_LESSON_SELECTION, LESSONS_M1[0], ALL_LESSONS);
    let resolved = resolveLessonSelection(sel, ALL_LESSONS, ALL_LESSONS);
    expect(resolved.lessonKeys).toEqual([{ moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' }]);
    expect(resolved.selectedKeySet.has(lessonPairKey('M1', 'SHARED-L1'))).toBe(true);
    expect(resolved.selectedKeySet.has(lessonPairKey('M2', 'SHARED-L1'))).toBe(false);

    sel = toggleLessonSelection(sel, LESSONS_M2[1], ALL_LESSONS);
    resolved = resolveLessonSelection(sel, ALL_LESSONS, ALL_LESSONS);
    expect(resolved.lessonKeys).toEqual([
      { moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' },
      { moduleExternalId: 'M2', lessonExternalId: 'L-ONLY-B' },
    ]);

    // Khi thu hẹp chuyên đề chỉ còn M2: (M1, SHARED-L1) phải bị báo ngoài phạm vi bằng đúng tên ở M1.
    const narrowed = resolveLessonSelection(sel, LESSONS_M2, ALL_LESSONS);
    expect(narrowed.unavailableLabels).toEqual(['Đường thở cơ sở']);
    expect(narrowed.selectedKeySet.has(lessonPairKey('M2', 'SHARED-L1'))).toBe(false);
  });

  it('ánh xạ tương thích ngược preset cũ chỉ có lessonExternalIds và giữ nguyên khi không khớp phạm vi', () => {
    const legacy = createLessonSelection({ lessonExternalIds: ['SHARED-L1'] });
    const scopedToM1 = materializeLessonSelection(legacy, LESSONS_M1);
    expect(scopedToM1).toEqual({
      keys: [{ moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' }],
      legacyIds: [],
    });

    const missing = createLessonSelection({ lessonExternalIds: ['MISSING-L'] });
    const resolvedMissing = resolveLessonSelection(missing, ALL_LESSONS, ALL_LESSONS);
    expect(resolvedMissing.lessonKeys).toEqual([]);
    expect(resolvedMissing.lessonExternalIds).toEqual(['MISSING-L']);
    expect(resolvedMissing.unavailableLabels).toEqual(['MISSING-L']);
  });

  it('gắn thêm tên chuyên đề trong nhãn ngoài phạm vi khi hai bài ở hai chuyên đề trùng cả tên hiển thị', () => {
    const sameNameCatalog: QBankFilterLessonDto[] = [
      { moduleExternalId: 'M1', externalId: 'SHARED-L1', name: 'Tổng quan', orderIndex: 1, questionCount: 3 },
      { moduleExternalId: 'M2', externalId: 'SHARED-L1', name: 'Tổng quan', orderIndex: 1, questionCount: 4 },
    ];
    const moduleNames = new Map([
      ['M1', 'Chuyên đề 1'],
      ['M2', 'Chuyên đề 2'],
    ]);
    const sel = createLessonSelection({
      lessonKeys: [{ moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' }],
    });
    const resolved = resolveLessonSelection(sel, [sameNameCatalog[1]], sameNameCatalog, moduleNames);
    expect(resolved.unavailableLabels).toEqual(['Tổng quan (Chuyên đề 1)']);
  });
});
