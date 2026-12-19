import type { QuestionPoolFilter, StudyCreateSessionInput, StudyMode } from '../../lib/tauriApi';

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

// Chỉ dùng cho huy hiệu và mô tả tự sinh. Giữ nguyên tên người dùng và mẫu đã lưu.
export function presetDisplayText(text: string): string {
  return text
    .replace(/^Tutor(?= · |$)/, 'Gia sư')
    .replace(/^Exam(?= \d+ phút · | · |$)/, 'Thi thử');
}

export type StudyPresetCategory = 'exam' | 'tutor' | 'custom';

export interface StudyPreset {
  id: string;
  category: StudyPresetCategory;
  name: string;
  subtitle: string;
  badge: string;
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

export const BUILTIN_STUDY_PRESETS: readonly StudyPreset[] = [
  // Exam Presets
  {
    id: 'exam-hmu-nt',
    category: 'exam',
    name: 'Nội trú · Y Hà Nội (HMU)',
    subtitle: '100 câu · 90 phút · Độ khó 3–5 · Liền mạch ca lâm sàng',
    badge: 'HMU',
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
    category: 'exam',
    name: 'CK1 / Nội trú · Y Dược TP.HCM (UMP)',
    subtitle: '100 câu · 60 phút · Tốc độ nhanh 36s/câu · Độ khó 2–5',
    badge: 'UMP',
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
    category: 'exam',
    name: 'CK2 GMHS Chuyên sâu',
    subtitle: '80 câu · 90 phút · Độ khó 4–5 · Ca lâm sàng biến chứng',
    badge: 'CK2',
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
    category: 'exam',
    name: 'Thi thử · Y Huế / Y Cần Thơ',
    subtitle: '60 câu · 60 phút · Độ khó 2–4 · Tất cả chuyên đề',
    badge: '60c/60p',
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
    category: 'exam',
    name: 'Chuẩn Quốc tế (ABA / EDAIC)',
    subtitle: '100 câu · 120 phút · Độ khó 3–5 · Tổng hợp lâm sàng',
    badge: 'Quốc tế',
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
    category: 'exam',
    name: 'Kiểm tra nhanh (Sprint)',
    subtitle: '20 câu · 15 phút · Trộn ngẫu nhiên mọi độ khó',
    badge: 'Nhanh',
    mode: 'exam',
    pool: 'all',
    moduleExternalIds: [],
    difficulties: [],
    questionLimit: 20,
    examMinutes: 15,
    keepCaseOrder: false,
    shuffle: true,
  },

  // Tutor Presets
  {
    id: 'tutor-fresh-cases',
    category: 'tutor',
    name: 'Luyện ca lâm sàng mới',
    subtitle: '20 câu Chưa làm · Giữ liền mạch tình huống bệnh nhân',
    badge: 'Chưa làm',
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
    category: 'tutor',
    name: 'Săn lỗi sai gần nhất',
    subtitle: '20 câu làm sai · Trộn ngẫu nhiên để kiểm tra nhớ thật',
    badge: 'Sửa sai',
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
    category: 'tutor',
    name: 'Ôn tập đến hạn FSRS-5',
    subtitle: '40 câu đến hạn FSRS-5 · Giữ nhịp trí nhớ dài hạn',
    badge: 'FSRS-5',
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
    category: 'tutor',
    name: 'Nền tảng GMHS & Dược lý',
    subtitle: '20 câu · GMHS cơ sở, cơ bản & Dược lâm sàng',
    badge: '3 chuyên đề',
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
    category: 'tutor',
    name: 'Chuyên khoa sâu (Sản · Nhi · TK · LN · CTCH)',
    subtitle: '20 câu · Độ khó 3–5 · 5 phân ngành phẫu thuật đặc biệt',
    badge: '5 chuyên đề',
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
    category: 'tutor',
    name: 'Hồi sức, Vô cảm vùng & Dinh dưỡng',
    subtitle: '20 câu · Hồi sức chuyên ngành, Vô cảm vùng & Dinh dưỡng chu phẫu',
    badge: '3 chuyên đề',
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
    badge: typeof obj.badge === 'string' && obj.badge ? obj.badge : studyModeLabel(obj.mode),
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
