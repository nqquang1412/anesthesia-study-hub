import type { QBankFilterLessonDto, QBankLessonKey } from '../../lib/tauriApi';

export interface LessonSelection {
  /** Các bài đã định danh theo cặp (moduleExternalId, lessonExternalId). */
  keys: QBankLessonKey[];
  /**
   * Mã bài phẳng cũ nạp từ preset/initialPreset chỉ có lessonExternalIds.
   * Chỉ giữ lại cho các mã chưa ánh xạ hoặc chờ catalog tải xong để bảo toàn tương thích ngược.
   */
  legacyIds: string[];
}

export interface ResolvedLessonSelection {
  /** Tập khóa cặp đang được chọn (để bật aria-pressed đúng từng bài theo chuyên đề). */
  selectedKeySet: ReadonlySet<string>;
  /** Danh sách cặp gửi lên IPC lessonKeys (rỗng khi còn mã cũ chưa ánh xạ được để không bỏ sót). */
  lessonKeys: QBankLessonKey[];
  /** Danh sách mã bài phẳng đã khử trùng để tương thích ngược bộ lọc/preset cũ. */
  lessonExternalIds: string[];
  /** Tổng số bài đang chọn (gồm cả cặp đã ánh xạ và mã cũ ngoài phạm vi). */
  selectedCount: number;
  /** Nhãn các bài đang chọn nhưng ngoài phạm vi chuyên đề hiện tại hoặc không còn trong catalog. */
  unavailableLabels: string[];
}

export const EMPTY_LESSON_SELECTION: LessonSelection = {
  keys: [],
  legacyIds: [],
};

export function lessonPairKey(moduleExternalId: string, lessonExternalId: string): string {
  return JSON.stringify([moduleExternalId, lessonExternalId]);
}

export function dedupeLessonKeys(keys: readonly QBankLessonKey[]): QBankLessonKey[] {
  const seen = new Set<string>();
  const out: QBankLessonKey[] = [];
  for (const item of keys) {
    const moduleExternalId = item.moduleExternalId.trim();
    const lessonExternalId = item.lessonExternalId.trim();
    if (!moduleExternalId || !lessonExternalId) continue;
    const token = lessonPairKey(moduleExternalId, lessonExternalId);
    if (seen.has(token)) continue;
    seen.add(token);
    out.push({ moduleExternalId, lessonExternalId });
  }
  return out;
}

function dedupeStrings(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function createLessonSelection(
  source?: {
    lessonKeys?: readonly QBankLessonKey[];
    lessonExternalIds?: readonly string[];
  } | null,
): LessonSelection {
  const keys = source?.lessonKeys ? dedupeLessonKeys(source.lessonKeys) : [];
  if (keys.length > 0) {
    return { keys, legacyIds: [] };
  }
  const legacyIds = source?.lessonExternalIds ? dedupeStrings(source.lessonExternalIds) : [];
  if (legacyIds.length > 0) {
    return { keys: [], legacyIds };
  }
  return EMPTY_LESSON_SELECTION;
}

function expandSelection(
  selection: LessonSelection,
  availableLessons: readonly QBankFilterLessonDto[],
): { keys: QBankLessonKey[]; unresolvedLegacyIds: string[] } {
  const keys = dedupeLessonKeys(selection.keys);
  const seen = new Set(keys.map((k) => lessonPairKey(k.moduleExternalId, k.lessonExternalId)));
  const unresolvedLegacyIds: string[] = [];

  for (const legacyId of dedupeStrings(selection.legacyIds)) {
    const matches = availableLessons.filter((lesson) => lesson.externalId === legacyId);
    if (matches.length === 0) {
      unresolvedLegacyIds.push(legacyId);
      continue;
    }
    for (const match of matches) {
      const token = lessonPairKey(match.moduleExternalId, match.externalId);
      if (seen.has(token)) continue;
      seen.add(token);
      keys.push({
        moduleExternalId: match.moduleExternalId,
        lessonExternalId: match.externalId,
      });
    }
  }

  return { keys, unresolvedLegacyIds };
}

export function materializeLessonSelection(
  selection: LessonSelection,
  availableLessons: readonly QBankFilterLessonDto[],
): LessonSelection {
  if (selection.legacyIds.length === 0) {
    return selection;
  }
  const { keys, unresolvedLegacyIds } = expandSelection(selection, availableLessons);
  return { keys, legacyIds: unresolvedLegacyIds };
}

export function toggleLessonSelection(
  selection: LessonSelection,
  lesson: Pick<QBankFilterLessonDto, 'moduleExternalId' | 'externalId'>,
  availableLessons: readonly QBankFilterLessonDto[],
): LessonSelection {
  const materialized = materializeLessonSelection(selection, availableLessons);
  const targetToken = lessonPairKey(lesson.moduleExternalId, lesson.externalId);
  const exists = materialized.keys.some(
    (item) => lessonPairKey(item.moduleExternalId, item.lessonExternalId) === targetToken,
  );
  const nextKeys = exists
    ? materialized.keys.filter(
        (item) => lessonPairKey(item.moduleExternalId, item.lessonExternalId) !== targetToken,
      )
    : [
        ...materialized.keys,
        {
          moduleExternalId: lesson.moduleExternalId,
          lessonExternalId: lesson.externalId,
        },
      ];
  return {
    keys: nextKeys,
    legacyIds: materialized.legacyIds,
  };
}

export function collectDuplicateLessonNames(
  lessons: readonly Pick<QBankFilterLessonDto, 'name'>[],
): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const lesson of lessons) {
    if (seen.has(lesson.name)) {
      duplicates.add(lesson.name);
    } else {
      seen.add(lesson.name);
    }
  }
  return duplicates;
}

export function resolveLessonSelection(
  selection: LessonSelection,
  availableLessons: readonly QBankFilterLessonDto[],
  allCatalogLessons: readonly QBankFilterLessonDto[],
  moduleNameById?: ReadonlyMap<string, string>,
): ResolvedLessonSelection {
  const { keys, unresolvedLegacyIds } = expandSelection(selection, availableLessons);
  const availablePairSet = new Set(
    availableLessons.map((lesson) => lessonPairKey(lesson.moduleExternalId, lesson.externalId)),
  );
  const selectedKeySet = new Set(
    keys.map((item) => lessonPairKey(item.moduleExternalId, item.lessonExternalId)),
  );
  const duplicateAllNames = collectDuplicateLessonNames(allCatalogLessons);

  const unavailableLabels: string[] = [];
  for (const item of keys) {
    const token = lessonPairKey(item.moduleExternalId, item.lessonExternalId);
    if (availablePairSet.has(token)) continue;
    const found = allCatalogLessons.find(
      (lesson) =>
        lesson.moduleExternalId === item.moduleExternalId &&
        lesson.externalId === item.lessonExternalId,
    );
    if (found) {
      const moduleName = moduleNameById?.get(found.moduleExternalId);
      unavailableLabels.push(
        duplicateAllNames.has(found.name) && moduleName
          ? `${found.name} (${moduleName})`
          : found.name,
      );
    } else {
      unavailableLabels.push(item.lessonExternalId);
    }
  }

  for (const legacyId of unresolvedLegacyIds) {
    const found = allCatalogLessons.find((lesson) => lesson.externalId === legacyId);
    unavailableLabels.push(found?.name ?? legacyId);
  }

  const lessonExternalIds = dedupeStrings([
    ...keys.map((item) => item.lessonExternalId),
    ...unresolvedLegacyIds,
  ]);
  // Khi còn mã cũ chưa ánh xạ, không gửi lessonKeys để Rust vẫn bám theo lessonExternalIds
  // (vì session.rs ưu tiên lesson_keys khi không rỗng và bỏ qua mệnh đề lesson_external_ids).
  const lessonKeys = unresolvedLegacyIds.length === 0 ? keys : [];

  return {
    selectedKeySet,
    lessonKeys,
    lessonExternalIds,
    selectedCount: keys.length + unresolvedLegacyIds.length,
    unavailableLabels,
  };
}
