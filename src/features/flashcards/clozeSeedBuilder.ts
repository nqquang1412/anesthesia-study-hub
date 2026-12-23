import type { InlineCardSourcePreset, InlineClozeSeed } from './InlineClozeDrawer';

export interface QBankClozeSeedOption {
  optionText: string;
  isCorrect: boolean | null;
  rationale?: string | null;
}

export interface QBankClozeSeedInput {
  questionId: number;
  externalId: string;
  stem: string;
  attendingTip?: string | null;
  keyLearningPoint?: string | null;
  options: readonly QBankClozeSeedOption[];
  revealed?: boolean;
}

export function buildInlineClozeSeed(input: QBankClozeSeedInput): InlineClozeSeed {
  const revealed = input.revealed ?? true;
  if (!revealed) {
    return {
      quotedText: input.stem,
      extraNote: '',
      sourceKind: 'qbank',
      sourceQuestionId: input.questionId,
      sourceQuestionExternalId: input.externalId,
      allowBasicToggle: true,
      basicFrontDefault: input.stem,
      basicBackDefault: '',
    };
  }

  const cleanStem = input.stem.trim();
  const cleanTip = input.attendingTip?.trim() ?? '';
  const cleanKeyPoint = input.keyLearningPoint?.trim() ?? '';
  const correctOpt = input.options.find((o) => o.isCorrect === true);
  const optText = correctOpt?.optionText.trim() ?? '';
  const optRationale = correctOpt?.rationale?.trim() ?? '';
  const combinedCorrect =
    optText && optRationale ? `${optText} — ${optRationale}` : optText || optRationale;

  const presets: InlineCardSourcePreset[] = [];
  if (cleanTip) {
    presets.push({
      id: 'attendingTip',
      label: 'Điểm lâm sàng cốt lõi',
      text: cleanTip,
      basicFront: cleanStem,
      extraNote: '',
    });
  }
  if (cleanKeyPoint) {
    presets.push({
      id: 'keyLearningPoint',
      label: 'Giải thích',
      text: cleanKeyPoint,
      basicFront: cleanStem,
      extraNote: cleanTip,
    });
  }
  if (combinedCorrect) {
    presets.push({
      id: 'correctRationale',
      label: 'Đáp án đúng',
      text: combinedCorrect,
      basicFront: cleanStem,
      extraNote: cleanTip,
    });
  }

  const defaultPreset =
    presets.find((p) => p.id === 'keyLearningPoint') ??
    presets.find((p) => p.id === 'attendingTip') ??
    presets.find((p) => p.id === 'correctRationale') ??
    null;

  const quotedText = defaultPreset?.text ?? input.stem;
  return {
    quotedText,
    extraNote: defaultPreset?.extraNote ?? cleanTip,
    sourceKind: 'qbank',
    sourceQuestionId: input.questionId,
    sourceQuestionExternalId: input.externalId,
    allowBasicToggle: true,
    basicFrontDefault: input.stem,
    basicBackDefault: quotedText,
    sourcePresets: presets.length > 0 ? presets : undefined,
    defaultPresetId: defaultPreset?.id,
  };
}
