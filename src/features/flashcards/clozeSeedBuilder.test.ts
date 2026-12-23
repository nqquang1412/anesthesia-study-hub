import { describe, expect, it } from 'vitest';
import { buildInlineClozeSeed } from './clozeSeedBuilder';

describe('buildInlineClozeSeed', () => {
  it('tạo đủ 3 preset (attendingTip, keyLearningPoint, correctRationale) và ưu tiên keyLearningPoint làm mặc định', () => {
    const seed = buildInlineClozeSeed({
      questionId: 42,
      externalId: 'GMHS-42',
      stem: 'Bệnh nhân co thắt thanh quản sau rút nội khí quản.',
      attendingTip: 'Duy trì CPAP 100% O2 và ép điểm Larson.',
      keyLearningPoint: 'Succinylcholine liều thấp 0,1-0,2 mg/kg IV khi co thắt dai dẳng.',
      options: [
        { optionText: 'Thở O2 mũi', isCorrect: false, rationale: 'Không đủ áp lực dương.' },
        {
          optionText: 'Ép điểm Larson + CPAP 100% O2',
          isCorrect: true,
          rationale: 'Giải quyết hầu hết co thắt thanh quản sớm.',
        },
      ],
    });

    expect(seed.sourceKind).toBe('qbank');
    expect(seed.sourceQuestionId).toBe(42);
    expect(seed.sourceQuestionExternalId).toBe('GMHS-42');
    expect(seed.allowBasicToggle).toBe(true);
    expect(seed.defaultPresetId).toBe('keyLearningPoint');
    expect(seed.quotedText).toBe('Succinylcholine liều thấp 0,1-0,2 mg/kg IV khi co thắt dai dẳng.');
    expect(seed.extraNote).toBe('Duy trì CPAP 100% O2 và ép điểm Larson.');
    expect(seed.sourcePresets?.map((p) => p.id)).toEqual([
      'attendingTip',
      'keyLearningPoint',
      'correctRationale',
    ]);
    expect(seed.sourcePresets?.[0].label).toBe('Điểm lâm sàng cốt lõi');
    expect(seed.sourcePresets?.[2].text).toBe(
      'Ép điểm Larson + CPAP 100% O2 — Giải quyết hầu hết co thắt thanh quản sớm.',
    );
  });

  it('trả về hạt giống chỉ gồm đề bài khi chưa mở đáp án (revealed=false)', () => {
    const seed = buildInlineClozeSeed({
      questionId: 7,
      externalId: 'GMHS-07',
      stem: 'Tính liều Propofol khởi mê.',
      attendingTip: 'Giảm liều ở người cao tuổi.',
      keyLearningPoint: '1,5-2,5 mg/kg IV.',
      options: [{ optionText: '2 mg/kg', isCorrect: true, rationale: 'Đúng.' }],
      revealed: false,
    });

    expect(seed.quotedText).toBe('Tính liều Propofol khởi mê.');
    expect(seed.extraNote).toBe('');
    expect(seed.basicBackDefault).toBe('');
    expect(seed.sourcePresets).toBeUndefined();
  });
});
