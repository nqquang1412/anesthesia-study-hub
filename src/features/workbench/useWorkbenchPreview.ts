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
  const previewListSeqRef = useRef(0);
  const previewDetailSeqRef = useRef(0);
  const onEnterQuickPreviewRef = useRef(onEnterQuickPreview);
  onEnterQuickPreviewRef.current = onEnterQuickPreview;
  const onResetEvidenceForPreviewRef = useRef(onResetEvidenceForPreview);
  onResetEvidenceForPreviewRef.current = onResetEvidenceForPreview;

  const [previewQuestions, setPreviewQuestions] = useState<QBankPreviewListItem[]>([]);
  const [activePreviewQuestionId, setActivePreviewQuestionId] = useState<number | null>(
    selectedQuestionId,
  );
  const [previewDetail, setPreviewDetail] = useState<QBankPreviewDetail | null>(null);
  const [isLoadingPreview, setIsLoadingPreview] = useState<boolean>(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewPickedOrdinal, setPreviewPickedOrdinal] = useState<number | null>(null);
  const [previewChecked, setPreviewChecked] = useState<boolean>(false);
  const [previewStruck, setPreviewStruck] = useState<number[]>([]);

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

  // Quick Preview list loading
  useEffect(() => {
    if (viewMode !== 'quickPreview') {
      return;
    }
    const seq = ++previewListSeqRef.current;
    setIsLoadingPreview(true);
    setPreviewError(null);
    void Promise.resolve(ashApi.qbankListPreviewQuestions(50, 0))
      .then((list) => {
        if (unmountedRef.current || previewListSeqRef.current !== seq) {
          return;
        }
        setPreviewQuestions(list);
        setActivePreviewQuestionId((prev) => {
          if (selectedQuestionId != null) {
            return selectedQuestionId;
          }
          if (prev != null && list.some((q) => q.questionId === prev)) {
            return prev;
          }
          return list[0]?.questionId ?? null;
        });
      })
      .catch((err) => {
        if (!unmountedRef.current && previewListSeqRef.current === seq) {
          setPreviewError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!unmountedRef.current && previewListSeqRef.current === seq) {
          setIsLoadingPreview(false);
        }
      });
  }, [viewMode, selectedQuestionId, unmountedRef]);

  // Quick Preview question detail loading
  useEffect(() => {
    if (viewMode !== 'quickPreview' || activePreviewQuestionId == null) {
      if (viewMode !== 'quickPreview') {
        setPreviewDetail(null);
      }
      return;
    }
    const seq = ++previewDetailSeqRef.current;
    setIsLoadingPreview(true);
    setPreviewError(null);
    setPreviewPickedOrdinal(null);
    setPreviewChecked(false);
    setPreviewStruck([]);
    onResetEvidenceForPreviewRef.current();
    void Promise.resolve(ashApi.qbankGetPreviewQuestion(activePreviewQuestionId))
      .then((detail) => {
        if (unmountedRef.current || previewDetailSeqRef.current !== seq) {
          return;
        }
        if (!detail) {
          setPreviewDetail(null);
          setPreviewError(`Không tìm thấy câu hỏi #${activePreviewQuestionId}.`);
        } else {
          setPreviewDetail(detail);
        }
      })
      .catch((err) => {
        if (!unmountedRef.current && previewDetailSeqRef.current === seq) {
          setPreviewError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!unmountedRef.current && previewDetailSeqRef.current === seq) {
          setIsLoadingPreview(false);
        }
      });
  }, [viewMode, activePreviewQuestionId, unmountedRef]);

  const handleCheckPreview = useCallback(() => {
    setPreviewChecked(true);
    if (isDesktop && isWideSplit) {
      onOpenExplanationSplit();
    }
  }, [isDesktop, isWideSplit, onOpenExplanationSplit]);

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
    previewQuestions,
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
