import type { QuestionPoolFilter, StudyMode } from './tauriApi';

export type StudyPresetCategory = 'exam' | 'tutor' | 'custom';

export interface StudyPreset {
  id: string;
  category: StudyPresetCategory;
  name: string;
  subtitle: string;
  mode: StudyMode;
  pool: QuestionPoolFilter;
  moduleExternalIds: string[];
  lessonExternalIds?: string[];
  difficulties: number[];
  questionLimit: number | null;
  examMinutes: number;
  keepCaseOrder: boolean;
  shuffle: boolean;
}

export const CUSTOM_STUDY_PRESETS_STORAGE_KEY = 'ash.study.customPresets.v1';

const advancedKey = 'ash.study.customPresets.v2';

function isValidStudyMode(v: unknown): v is StudyMode {
  return v === 'tutor' || v === 'exam';
}

function isValidPoolFilter(v: unknown): v is QuestionPoolFilter {
  return v === 'all' || v === 'unanswered' || v === 'dueSrs' || v === 'incorrect' || v === 'flagged' || v === 'mastered';
}

function sanitizeStoredPreset(raw: unknown): StudyPreset | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim() || typeof obj.name !== 'string' || !obj.name.trim()) {
    return null;
  }
  if (!isValidStudyMode(obj.mode) || !isValidPoolFilter(obj.pool)) {
    return null;
  }
  const moduleExternalIds = Array.isArray(obj.moduleExternalIds)
    ? obj.moduleExternalIds.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : [];
  const difficulties = Array.isArray(obj.difficulties)
    ? obj.difficulties.filter(
        (d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 5,
      )
    : [];
  const questionLimit =
    obj.questionLimit === null
      ? null
      : typeof obj.questionLimit === 'number' && Number.isInteger(obj.questionLimit) && obj.questionLimit > 0 && obj.questionLimit <= 0xffff_ffff
        ? Math.trunc(obj.questionLimit)
        : 20;
  const examMinutes =
    typeof obj.examMinutes === 'number' && Number.isFinite(obj.examMinutes) && obj.examMinutes >= 1
      ? Math.min(240, Math.trunc(obj.examMinutes))
      : 15;

  return {
    id: obj.id,
    category: 'custom',
    name: obj.name.trim(),
    subtitle: typeof obj.subtitle === 'string' ? obj.subtitle : '',
    mode: obj.mode,
    pool: obj.pool,
    moduleExternalIds,
    lessonExternalIds: Array.isArray(obj.lessonExternalIds)
      ? obj.lessonExternalIds.filter((v): v is string => typeof v === 'string' && !!v.trim())
      : undefined,
    difficulties,
    questionLimit,
    examMinutes,
    keepCaseOrder: typeof obj.keepCaseOrder === 'boolean' ? obj.keepCaseOrder : true,
    shuffle: typeof obj.shuffle === 'boolean' ? obj.shuffle : false,
  };
}

function loadPresets(key: string, migrating: boolean): StudyPreset[] {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(key);
  } catch (error) {
    // Không coi lỗi truy cập hồ sơ là danh sách trống.
    if (migrating) throw error;
    return [];
  }
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(sanitizeStoredPreset).filter((item): item is StudyPreset => item !== null);
  } catch {
    // Bỏ riêng khóa sai định dạng, vẫn nhập các tùy chọn hợp lệ khác.
    return [];
  }
}

export function loadCustomStudyPresets(migrating = false): StudyPreset[] {
  const presets = [
    ...loadPresets(advancedKey, migrating),
    ...loadPresets(CUSTOM_STUDY_PRESETS_STORAGE_KEY, migrating),
  ];
  return [...new Map(presets.map((p) => [p.id, p])).values()];
}

export function saveCustomStudyPresets(presets: readonly StudyPreset[]): boolean {
  try {
    const advanced = (p: StudyPreset) => p.pool === 'mastered' || !!p.lessonExternalIds?.length;
    window.localStorage.setItem(advancedKey, JSON.stringify(presets.filter(advanced)));
    window.localStorage.setItem(CUSTOM_STUDY_PRESETS_STORAGE_KEY, JSON.stringify(presets.filter((p) => !advanced(p))));
    return true;
  } catch {
    return false;
  }
}
