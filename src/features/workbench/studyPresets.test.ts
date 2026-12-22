import { afterEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_STUDY_PRESETS,
  CUSTOM_STUDY_PRESETS_STORAGE_KEY,
  loadCustomStudyPresets,
  presetDisplayText,
  resolvePresetModules,
  saveCustomStudyPresets,
  type StudyPreset,
} from './studyPresets';

describe('studyPresets', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('giữ ID và mô tả mẫu theo tham số, không gắn tên trường hay chuẩn thi', () => {
    const ids = new Set(BUILTIN_STUDY_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(BUILTIN_STUDY_PRESETS.length);
    const examPresets = BUILTIN_STUDY_PRESETS.filter((p) => p.category === 'exam');
    const tutorPresets = BUILTIN_STUDY_PRESETS.filter((p) => p.category === 'tutor');
    expect(examPresets.length).toBeGreaterThanOrEqual(5);
    expect(tutorPresets.length).toBeGreaterThanOrEqual(5);
    expect(examPresets.some((p) => p.id === 'exam-hmu-nt' && p.questionLimit === 100 && p.examMinutes === 90)).toBe(true);
    for (const preset of BUILTIN_STUDY_PRESETS) {
      expect('badge' in preset).toBe(false);
      expect(`${preset.name} ${preset.subtitle}`).not.toMatch(
        /HMU|UMP|ABA|EDAIC|Y Hà Nội|Y Dược|Y Huế|Cần Thơ|chuẩn quốc tế|CK[12]|\d+ câu đến hạn/i,
      );
      expect(preset.subtitle).toContain(`Yêu cầu ${preset.questionLimit} câu`);
      if (preset.mode === 'exam') expect(preset.name).toContain(`${preset.examMinutes} phút`);
    }
  });

  it('intersects preset module IDs safely against partial or synthetic catalogs', () => {
    expect(
      resolvePresetModules(
        ['mod-01-gmhs-co-so', 'mod-02-gmhs-co-ban', 'mod-missing'],
        [{ externalId: 'mod-02-gmhs-co-ban' }, { externalId: 'mod-09' }],
      ),
    ).toEqual(['mod-02-gmhs-co-ban']);

    expect(
      resolvePresetModules(['mod-01-gmhs-co-so'], [{ externalId: 'synthetic-mod-1' }]),
    ).toEqual([]);

    expect(resolvePresetModules([], [{ externalId: 'mod-01-gmhs-co-so' }])).toEqual([]);
  });

  it('dịch nhãn mẫu cũ, giữ nguyên tên tự đặt và dữ liệu đã lưu', () => {
    const preset = {
      ...BUILTIN_STUDY_PRESETS[0],
      name: 'Exam · 5 câu',
      subtitle: 'Exam 15 phút · Tất cả',
      badge: 'Exam',
    };
    const before = JSON.stringify([preset]);
    window.localStorage.setItem(CUSTOM_STUDY_PRESETS_STORAGE_KEY, before);
    const [loaded] = loadCustomStudyPresets();
    expect(loaded.name).toBe(preset.name);
    expect('badge' in loaded).toBe(false);
    expect(presetDisplayText(loaded.subtitle)).toBe('Thi thử 15 phút · Tất cả');
    expect(presetDisplayText('Exam')).toBe('Thi thử');
    expect(presetDisplayText('Tutor · 5 câu')).toBe('Gia sư · 5 câu');
    expect(presetDisplayText('Tutorial')).toBe('Tutorial');
    expect(window.localStorage.getItem(CUSTOM_STUDY_PRESETS_STORAGE_KEY)).toBe(before);
  });

  it('round-trips custom presets through localStorage and recovers from corrupt JSON', () => {
    window.localStorage.setItem(CUSTOM_STUDY_PRESETS_STORAGE_KEY, '{broken-json');
    expect(loadCustomStudyPresets()).toEqual([]);

    const custom: StudyPreset = {
      id: 'custom-1',
      category: 'custom',
      name: 'Đề ôn riêng của tôi',
      subtitle: '40 câu · 45 phút',
      mode: 'exam',
      pool: 'unanswered',
      moduleExternalIds: ['mod-06-hoi-suc-chuyen-nganh'],
      difficulties: [3, 4],
      questionLimit: 40,
      examMinutes: 45,
      keepCaseOrder: true,
      shuffle: false,
    };
    saveCustomStudyPresets([custom]);
    expect(loadCustomStudyPresets()).toEqual([custom]);
    const advanced: StudyPreset = { ...custom, id: 'custom-2', pool: 'mastered', lessonExternalIds: ['L1'] };
    expect(saveCustomStudyPresets([advanced, custom])).toBe(true);
    expect(JSON.parse(localStorage.getItem(CUSTOM_STUDY_PRESETS_STORAGE_KEY)!)).toEqual([custom]);
    expect(loadCustomStudyPresets()).toEqual([advanced, custom]);
  });
});
