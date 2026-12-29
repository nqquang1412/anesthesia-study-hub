import type { StudyPreset } from '../../lib/customStudyPresets';
import type { StudyCreateSessionInput, StudyMode } from '../../lib/tauriApi';

export {
  CUSTOM_STUDY_PRESETS_STORAGE_KEY,
  loadCustomStudyPresets,
  saveCustomStudyPresets,
  type StudyPreset,
  type StudyPresetCategory,
} from '../../lib/customStudyPresets';

export function createQuickStudyInput(count: 5 | 10): StudyCreateSessionInput {
  return {
    mode: 'tutor',
    pool: 'dueSrs',
    quickMode: true,
    questionLimit: count,
    keepCaseOrder: false,
    shuffle: true,
  };
}

export function studyModeLabel(mode: StudyMode): string {
  return mode === 'exam' ? 'Thi thử' : 'Gia sư';
}

// Chỉ dùng cho mô tả tự sinh. Giữ nguyên tên người dùng và mẫu đã lưu.
export function presetDisplayText(text: string): string {
  return text
    .replace(/^Tutor(?= · |$)/, 'Gia sư')
    .replace(/^Exam(?= \d+ phút · | · |$)/, 'Thi thử');
}

type PresetSettings = Omit<StudyPreset, 'category' | 'subtitle' | 'name'>;

export function difficultyLabel(levels: number[]): string {
  if (!levels.length) return 'Mọi độ khó';
  const sorted = [...levels].sort((a, b) => a - b);
  const contiguous = sorted.length > 1 && sorted.every((d, i) => d === sorted[0] + i);
  return `Độ khó ${contiguous ? `${sorted[0]}–${sorted[sorted.length - 1]}` : sorted.join(', ')}`;
}

// Giới hạn là yêu cầu khi tạo phiên. Số câu khớp được đếm riêng theo bộ lọc.
export function presetParameters(preset: PresetSettings, customPoolLabel?: string): string {
  const parts: string[] = [];
  if (customPoolLabel) {
    parts.push(preset.mode === 'exam' ? `Thi thử ${preset.examMinutes} phút` : 'Chấm từng câu', customPoolLabel);
    if (preset.moduleExternalIds.length) parts.push(`${preset.moduleExternalIds.length} chuyên đề`);
    if (preset.lessonExternalIds?.length) parts.push(`${preset.lessonExternalIds.length} bài`);
  }
  if ((customPoolLabel || preset.mode === 'tutor') && preset.difficulties.length) {
    parts.push(difficultyLabel(preset.difficulties));
  }
  parts.push(preset.questionLimit === null
    ? 'Tất cả câu khớp'
    : `Yêu cầu ${preset.questionLimit.toLocaleString('vi-VN')} câu`);
  if (preset.keepCaseOrder && preset.shuffle) parts.push('Trộn, giữ thứ tự trong ca');
  else if (preset.keepCaseOrder) parts.push('Giữ thứ tự trong ca');
  else if (preset.shuffle) parts.push('Trộn câu');
  return parts.join(' · ');
}

type BuiltinSettings = PresetSettings & ({ mode: 'exam' } | { mode: 'tutor'; name: string });

const builtinSettings: BuiltinSettings[] = [
  {
    id: 'exam-hmu-nt',
    mode: 'exam',
    pool: 'all',
    moduleExternalIds: [],
    difficulties: [3, 4, 5],
    questionLimit: 100,
    examMinutes: 90,
    keepCaseOrder: true,
    shuffle: true,
  },
  {
    id: 'exam-ump-ck1',
    mode: 'exam',
    pool: 'all',
    moduleExternalIds: [],
    difficulties: [2, 3, 4, 5],
    questionLimit: 100,
    examMinutes: 60,
    keepCaseOrder: false,
    shuffle: true,
  },
  {
    id: 'exam-ck2-advanced',
    mode: 'exam',
    pool: 'all',
    moduleExternalIds: [],
    difficulties: [4, 5],
    questionLimit: 80,
    examMinutes: 90,
    keepCaseOrder: true,
    shuffle: true,
  },
  {
    id: 'exam-hue-ct',
    mode: 'exam',
    pool: 'all',
    moduleExternalIds: [],
    difficulties: [2, 3, 4],
    questionLimit: 60,
    examMinutes: 60,
    keepCaseOrder: true,
    shuffle: true,
  },
  {
    id: 'exam-aba-edaic',
    mode: 'exam',
    pool: 'all',
    moduleExternalIds: [],
    difficulties: [3, 4, 5],
    questionLimit: 100,
    examMinutes: 120,
    keepCaseOrder: true,
    shuffle: true,
  },
  {
    id: 'exam-sprint-15',
    mode: 'exam',
    pool: 'all',
    moduleExternalIds: [],
    difficulties: [],
    questionLimit: 20,
    examMinutes: 15,
    keepCaseOrder: false,
    shuffle: true,
  },

  {
    id: 'tutor-fresh-cases',
    name: 'Câu chưa làm',
    mode: 'tutor',
    pool: 'unanswered',
    moduleExternalIds: [],
    difficulties: [],
    questionLimit: 20,
    examMinutes: 15,
    keepCaseOrder: true,
    shuffle: false,
  },
  {
    id: 'tutor-wrong-drill',
    name: 'Câu sai gần nhất',
    mode: 'tutor',
    pool: 'incorrect',
    moduleExternalIds: [],
    difficulties: [],
    questionLimit: 20,
    examMinutes: 15,
    keepCaseOrder: false,
    shuffle: true,
  },
  {
    id: 'tutor-fsrs-due',
    name: 'Ôn đến hạn FSRS-5',
    mode: 'tutor',
    pool: 'dueSrs',
    moduleExternalIds: [],
    difficulties: [],
    questionLimit: 40,
    examMinutes: 15,
    keepCaseOrder: false,
    shuffle: true,
  },
  {
    id: 'tutor-foundations',
    name: 'Nền tảng GMHS & Dược lý',
    mode: 'tutor',
    pool: 'all',
    moduleExternalIds: [
      'mod-01-gmhs-co-so',
      'mod-02-gmhs-co-ban',
      'mod-03-duoc-lam-sang-trong-gmhs',
    ],
    difficulties: [],
    questionLimit: 20,
    examMinutes: 15,
    keepCaseOrder: true,
    shuffle: false,
  },
  {
    id: 'tutor-subspecialties',
    name: 'Chuyên khoa sâu (Sản · Nhi · TK · LN · CTCH)',
    mode: 'tutor',
    pool: 'all',
    moduleExternalIds: [
      'mod-08-gmhs-cho-pt-than-kinh',
      'mod-09-gmhs-cho-pt-chan-thuong-chinh-hinh-ctch',
      'mod-10-gmhs-san',
      'mod-11-gmhs-nhi',
      'mod-12-gmhs-cho-pt-long-nguc',
    ],
    difficulties: [3, 4, 5],
    questionLimit: 20,
    examMinutes: 15,
    keepCaseOrder: true,
    shuffle: true,
  },
  {
    id: 'tutor-icu-regional',
    name: 'Hồi sức, Vô cảm vùng & Dinh dưỡng',
    mode: 'tutor',
    pool: 'all',
    moduleExternalIds: [
      'mod-04-vo-cam-vung-va-dieu-tri-dau',
      'mod-06-hoi-suc-chuyen-nganh',
      'mod-13-dinh-duong-chu-phau',
    ],
    difficulties: [],
    questionLimit: 20,
    examMinutes: 15,
    keepCaseOrder: true,
    shuffle: false,
  },
];

export const BUILTIN_STUDY_PRESETS: readonly StudyPreset[] = builtinSettings.map((preset) => ({
  ...preset,
  category: preset.mode,
  name: preset.mode === 'exam' ? `${preset.examMinutes} phút · ${difficultyLabel(preset.difficulties)}` : preset.name,
  subtitle: presetParameters(preset),
}));

/**
 * Intersects preset module IDs with the active QBank catalog modules.
 * Returns `[]` (meaning all modules) when the preset targets all modules or none match.
 */
export function resolvePresetModules(
  presetModules: readonly string[],
  catalogModules: readonly { externalId: string }[],
): string[] {
  if (presetModules.length === 0 || catalogModules.length === 0) {
    return [];
  }
  const available = new Set(catalogModules.map((m) => m.externalId));
  return presetModules.filter((id) => available.has(id));
}
