import { describe, expect, it } from 'vitest';
import type { Catalog } from '../model';
import { findRelatedResources } from './resourceMatcher';
import matcherSource from './resourceMatcher.ts?raw';

function makeItem(
  itemId: string,
  title: string,
  kind: Catalog['items'][number]['kind'],
  extra: Partial<Catalog['items'][number]> = {},
): Catalog['items'][number] {
  return {
    builtin: true,
    itemId,
    kind,
    title,
    source: 'Test',
    version: '1',
    conflict: false,
    saved: false,
    due: null,
    last: null,
    ...extra,
  };
}

const CATALOG: Catalog['items'] = [
  makeItem('dd84ca13-dbb3-5627-b384-95d68ed5fb1d', 'Ngộ độc thuốc tê toàn thân (LAST)', 'osce'),
  makeItem('e1ce958a-6456-5281-8b3c-4c9d024f5f5c', 'Sốt cao ác tính (MH)', 'osce'),
  makeItem('17f28e85-e1e1-5404-9c35-436cdf55cc13', 'Đường thở khó (DAS)', 'osce'),
  makeItem('d4d6c3c3-4cb7-55d6-a482-0aa1a2ec8034', 'Đặt nhầm nội khí quản thực quản (PUMA)', 'osce'),
  makeItem('drug-bupi', 'Bupivacaine · Thuốc tê amide', 'drug', { isoClass: 'local_anesthetic', highAlert: true }),
  makeItem('drug-prop', 'Propofol · Khởi mê tĩnh mạch', 'drug', { isoClass: 'induction', highAlert: false }),
  makeItem('09df0180-a11a-5626-ab45-3e957188ef34', 'Thang điểm Apfel (PONV)', 'score'),
  makeItem('54cf7133-0b26-5d09-bdc2-bc5b87d410ea', 'Thang điểm STOP-Bang', 'score'),
  makeItem('5a635641-0ca2-5ad5-9d06-37aeb3beb344', 'Chỉ số RCRI (Lee)', 'score'),
  makeItem('26c4db88-c4f9-44d2-ac8c-74334b1402ac', 'Thang điểm Aldrete hồi tỉnh', 'score'),
  makeItem('2f28d72f-8fa4-449d-b878-be1cf59b50f2', 'Công thức bù dịch bỏng 24 giờ đầu (Parkland)', 'formula'),
  makeItem('custom-item', 'Phác đồ Chườm ấm · Cá nhân', 'formula', { builtin: false }),
  makeItem('conflict-osce', 'Đặt nhầm thực quản · Bản xung đột', 'osce', { conflict: true }),
];

describe('findRelatedResources', () => {
  it('trả về rỗng khi không có văn bản hoặc danh mục', () => {
    expect(findRelatedResources({ pageTexts: [], chapterTexts: [], items: CATALOG })).toEqual([]);
    expect(findRelatedResources({ pageTexts: ['   ', null], chapterTexts: [undefined], items: CATALOG })).toEqual([]);
    expect(findRelatedResources({ pageTexts: ['Propofol'], chapterTexts: [], items: [] })).toEqual([]);
  });

  it('khớp LAST qua ngộ độc thuốc tê / Intralipid nhưng không dương tính giả với từ tiếng Anh "last"', () => {
    const falsePos = findRelatedResources({
      pageTexts: ['In the last 2 hours the patient remained stable.'],
      chapterTexts: [],
      items: CATALOG,
    });
    expect(falsePos).toEqual([]);

    const real = findRelatedResources({
      pageTexts: ['Xử trí ngộ độc thuốc tê bằng Intralipid và Bupivacaine toxicity'],
      chapterTexts: [],
      items: CATALOG,
    });
    expect(real.map((r) => r.itemId)).toContain('dd84ca13-dbb3-5627-b384-95d68ed5fb1d');
  });

  it('ưu tiên page trước chapter, thứ tự OSCE → High-Alert drug → drug thường → score/formula, loại trừ conflict', () => {
    const results = findRelatedResources({
      pageTexts: [
        'Đánh giá Apfel PONV trước mổ, dùng Propofol và Bupivacaine, đề phòng sốt cao ác tính dantrolene.',
      ],
      chapterTexts: [
        'Chương về đường thở khó CICO và STOP-Bang và đặt nhầm thực quản PUMA.',
      ],
      items: CATALOG,
      maxCount: 6,
    });

    expect(results).toHaveLength(6);
    expect(results.some((r) => r.itemId === 'conflict-osce')).toBe(false);
    expect(results.slice(0, 4).map((r) => [r.itemId, r.matchScope])).toEqual([
      ['e1ce958a-6456-5281-8b3c-4c9d024f5f5c', 'page'],
      ['drug-bupi', 'page'],
      ['drug-prop', 'page'],
      ['09df0180-a11a-5626-ab45-3e957188ef34', 'page'],
    ]);
    expect(results[1].isoClass).toBe('local_anesthetic');
    expect(results[1].highAlert).toBe(true);
    // Chapter hits come after page hits, with OSCE before score.
    expect(results[4].matchScope).toBe('chapter');
    expect(results[4].kind).toBe('osce');
  });

  it('khớp thang điểm/công thức song ngữ, mục cá nhân theo tiêu đề trước dấu · và tôn trọng maxCount', () => {
    const results = findRelatedResources({
      pageTexts: ['Áp dụng STOP-Bang, RCRI, Aldrete, Parkland và Phác đồ Chườm ấm cho bệnh nhân.'],
      chapterTexts: [],
      items: CATALOG,
      maxCount: 4,
    });
    expect(results).toHaveLength(4);
    const full = findRelatedResources({
      pageTexts: ['Áp dụng STOP-Bang, RCRI, Aldrete, Parkland và Phác đồ Chườm ấm cho bệnh nhân.'],
      chapterTexts: [],
      items: CATALOG,
      maxCount: 10,
    });
    expect(full.map((r) => r.itemId)).toEqual(
      expect.arrayContaining([
        '54cf7133-0b26-5d09-bdc2-bc5b87d410ea',
        '5a635641-0ca2-5ad5-9d06-37aeb3beb344',
        '26c4db88-c4f9-44d2-ac8c-74334b1402ac',
        '2f28d72f-8fa4-449d-b878-be1cf59b50f2',
        'custom-item',
      ]),
    );
  });

  it('mọi UUID ánh xạ trong resourceMatcher.ts đều tồn tại thật trong crates/ash-core/src/resources/r1|r2|r3/*.json', () => {
    const resourceFiles = import.meta.glob<string>(
      ['/crates/ash-core/src/resources/r1/*.json', '/crates/ash-core/src/resources/r2/*.json', '/crates/ash-core/src/resources/r3/*.json'],
      { query: '?raw', import: 'default', eager: true },
    );
    const knownIds = new Set<string>();
    for (const raw of Object.values(resourceFiles)) {
      const parsed = JSON.parse(raw) as { itemId?: string };
      if (parsed.itemId) knownIds.add(parsed.itemId);
    }
    expect(knownIds.size).toBeGreaterThanOrEqual(51);
    const mappedIds = [
      ...matcherSource.matchAll(/'([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})'/g),
    ].map((m) => m[1]);
    expect(mappedIds).toHaveLength(30);
    expect(mappedIds.filter((id) => !knownIds.has(id))).toEqual([]);
  });
});
