import { type MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  ashApi,
  type QBankPreviewDetail,
  type QBankPreviewListItem,
} from '../../lib/tauriApi';
import type { WorkbenchViewMode } from './workbenchHelpers';

export interface UseWorkbenchPreviewOptions {
  viewMode: WorkbenchViewMode;
  selectedQuestionId: number | null;
  isStrictExam: boolean;
  isDesktop: boolean;
  isWideSplit: boolean;
  unmountedRef: MutableRefObject<boolean>;
  onSelectQuestionIdRef: MutableRefObject<((questionId: number | null) => void) | undefined>;
  onEnterQuickPreview: () => void;
  onResetEvidenceForPreview: () => void;
  onOpenExplanationSplit: () => void;
}

export function useWorkbenchPreview({
  viewMode,
  selectedQuestionId,
  isStrictExam,
  isDesktop,
  isWideSplit,
  unmountedRef,
  onSelectQuestionIdRef,
  onEnterQuickPreview,
  onResetEvidenceForPreview,
  onOpenExplanationSplit,
}: UseWorkbenchPreviewOptions) {
  const onEnterQuickPreviewRef = useRef(onEnterQuickPreview);
  onEnterQuickPreviewRef.current = onEnterQuickPreview;
  const onResetEvidenceForPreviewRef = useRef(onResetEvidenceForPreview);
  onResetEvidenceForPreviewRef.current = onResetEvidenceForPreview;

  const [previewQuestions, setPreviewQuestions] = useState<QBankPreviewListItem[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [activePreviewQuestionId, setActivePreviewQuestionId] = useState<number | null>(
    selectedQuestionId,
  );
  const [result, setResult] = useState<{
    questionId: number;
    detail: QBankPreviewDetail | null;
    error: string | null;
  } | null>(null);
  const [previewPickedOrdinal, setPreviewPickedOrdinal] = useState<number | null>(null);
  const [previewChecked, setPreviewChecked] = useState<boolean>(false);
  const [previewStruck, setPreviewStruck] = useState<number[]>([]);

  // The list supplies navigation, never a replacement for an explicit question.
  useEffect(() => {
    if (viewMode !== 'quickPreview') {
      setPreviewQuestions(null);
      setActivePreviewQuestionId(null);
      setListError(null);
      return;
    }
    let current = true;
    void Promise.resolve(ashApi.qbankListPreviewQuestions(50, 0)).then(
      (list) => {
        if (!current || unmountedRef.current) return;
        setPreviewQuestions(list);
        setActivePreviewQuestionId((id) => id ?? list[0]?.questionId ?? null);
      },
      (err) => {
        if (current && !unmountedRef.current) {
          setListError(err instanceof Error ? err.message : String(err));
        }
      },
    );
    return () => { current = false; };
  }, [viewMode, unmountedRef]);

  // Open selectedQuestionId in Quick Preview when not locked in active Exam
  useEffect(() => {
    if (isStrictExam) {
      if (selectedQuestionId != null) {
        onSelectQuestionIdRef.current?.(null);
      }
      return;
    }
    if (selectedQuestionId != null) {
      setActivePreviewQuestionId(selectedQuestionId);
      onEnterQuickPreviewRef.current();
    }
  }, [selectedQuestionId, isStrictExam, onSelectQuestionIdRef]);

  // Hide stale content in the render that changes the ID, before effects run.
  const activeResult = viewMode === 'quickPreview' && result?.questionId === activePreviewQuestionId
    ? result
    : null;
  const previewDetail = activeResult?.detail ?? null;
  const previewError = activePreviewQuestionId === null ? listError : activeResult?.error ?? null;
  const isLoadingPreview = viewMode === 'quickPreview' && (activePreviewQuestionId === null
    ? previewQuestions === null && listError === null
    : activeResult === null);

  useEffect(() => {
    setResult(null);
    setPreviewPickedOrdinal(null);
    setPreviewChecked(false);
    setPreviewStruck([]);
    if (viewMode !== 'quickPreview' || activePreviewQuestionId === null) return;

    const questionId = activePreviewQuestionId;
    let current = true;
    onResetEvidenceForPreviewRef.current();
    void Promise.resolve(ashApi.qbankGetPreviewQuestion(questionId)).then(
      (detail) => {
        if (!current || unmountedRef.current) return;
        if (detail?.questionId === questionId) {
          setResult({ questionId, detail, error: null });
        } else {
          setResult({ questionId, detail: null, error: 'Không tìm thấy câu hỏi #' + questionId + '.' });
        }
      },
      (err) => {
        if (current && !unmountedRef.current) {
          setResult({ questionId, detail: null, error: err instanceof Error ? err.message : String(err) });
        }
      },
    );
    return () => { current = false; };
  }, [viewMode, activePreviewQuestionId, unmountedRef]);

  const handleCheckPreview = useCallback(() => {
    if (!previewDetail || previewChecked) return;
    setPreviewChecked(true);
    if (isDesktop && isWideSplit) {
      onOpenExplanationSplit();
    }
  }, [isDesktop, isWideSplit, onOpenExplanationSplit, previewDetail, previewChecked]);

  const handleTogglePreviewOptionStrike = useCallback(
    (optionOrdinal: number) => {
      if (previewChecked) {
        return;
      }
      setPreviewStruck((prev) =>
        prev.includes(optionOrdinal)
          ? prev.filter((ord) => ord !== optionOrdinal)
          : [...prev, optionOrdinal],
      );
    },
    [previewChecked],
  );

  const handlePickPreviewOption = useCallback((ordinal: number) => {
    setPreviewPickedOrdinal(ordinal);
    setPreviewStruck((prev) => prev.filter((o) => o !== ordinal));
  }, []);

  return {
    previewQuestions: previewQuestions ?? [],
    activePreviewQuestionId,
    setActivePreviewQuestionId,
    previewDetail,
    isLoadingPreview,
    previewError,
    previewPickedOrdinal,
    setPreviewPickedOrdinal,
    previewChecked,
    previewStruck,
    handleCheckPreview,
    handlePickPreviewOption,
    handleTogglePreviewOptionStrike,
  };
}
