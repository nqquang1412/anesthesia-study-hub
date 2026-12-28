import { useEffect, useState } from 'react';
import { getStoreGeneration, isStoreGenerationCurrent, subscribeStoreGeneration } from '../../../lib/storeGeneration';
import { normalizeViSearch } from '../../../lib/vietnameseSearch';
import type { Detail } from '../model';
import { quickList, type QuickCatalog, type QuickDetail, type QuickSummary } from './model';

export const categories = { drug: 'Thuốc', formula: 'Công thức', flowchart: 'Lưu đồ', guideline: 'Khuyến cáo' };
export type Category = keyof typeof categories;
export const category = (item: QuickSummary): Category => item.kind === 'score' ? 'formula' : item.kind;

function searchKey(value: string) {
  return normalizeViSearch(value).replaceAll('µ', 'μ').replace(/\s+/g, ' ');
}

export function searchQuick(items: QuickSummary[], query: string) {
  const key = searchKey(query);
  if (!key) return [];
  const words = key.split(' ');
  return items.filter(item => {
    const text = searchKey([item.title, ...item.aliases, item.group].join(' '));
    return words.every(word => text.includes(word));
  });
}

// Rust xác thực liên kết trên quick_get. Đối chiếu lại ngay khi nhận resource_get,
// trước khi cho phép màn luyện hoặc trình tính hiện hữu sử dụng bản này.
export function matchesR1(item: QuickDetail, detail: Detail) {
  const { r1, kind } = item;
  const { pack, heads } = detail;
  const allowedKinds = kind === 'guideline'
    ? ['osce', 'score', 'formula']
    : [kind === 'flowchart' ? 'osce' : kind];
  return Boolean(
    r1 && kind !== 'drug' && detail.itemId === r1.itemId &&
    (pack?.packVersion === 'R1' || pack?.packVersion === 'R2') &&
    pack.itemId === r1.itemId &&
    pack.revisionId === r1.revisionId && pack.sha256 === r1.sha256 &&
    heads.length === 1 && !heads[0].deleted && heads[0].revisionId === r1.revisionId &&
    allowedKinds.includes(heads[0].payload.kind) &&
    (!r1.targetKind || heads[0].payload.kind === r1.targetKind),
  );
}

export function useQuickCatalog(enabled: boolean) {
  const [catalog, set] = useState<QuickCatalog | null>();
  useEffect(() => {
    if (!enabled) {
      set(undefined);
      return;
    }
    let live = true;
    const generation = getStoreGeneration();
    const unsubscribe = subscribeStoreGeneration(() => set(null));
    // Không khởi tạo hai lần dưới StrictMode, không giữ kết quả qua lần đổi kho.
    void Promise.resolve().then(async () => {
      if (!live) return;
      try {
        const next = await quickList();
        if (live && isStoreGenerationCurrent(generation)) set(next ?? null);
      } catch {
        if (live) set(null);
      }
    });
    return () => {
      live = false;
      unsubscribe();
    };
  }, [enabled]);
  return enabled ? catalog : undefined;
}
