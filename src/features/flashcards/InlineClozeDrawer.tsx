import { requestLeave, useConfirm } from '../../components/ConfirmDialog';
import { desktopHost } from '../../lib/layout';
import { useBackLayer } from '../../lib/backStack';
import { Layers, X } from 'lucide-react';
import { type RefObject, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ashApi,
  type FlashcardCardType,
  type FlashcardDeckRecord,
  type FlashcardRecord,
  type FlashcardSourceKind,
} from '../../lib/tauriApi';
import {
  getStoreGeneration,
  isStoreGenerationCurrent,
  runStoreWrite,
  type StoreWriteResult,
} from '../../lib/storeGeneration';
import {
  hasValidClozeMarkup,
  parseClozeSegments,
  toggleClozeTokenAt,
  tokenizeClozeInteractive,
  wrapSelectionAsCloze,
} from './cloze';
import { formatActionErrorVi } from '../../lib/restoreErrors';
import { Radio, RadioGroup } from '../../components/RadioGroup';
import './clozeReview.css';

export interface InlineCardSourcePreset {
  id: 'attendingTip' | 'keyLearningPoint' | 'correctRationale' | 'stem';
  label: string;
  text: string;
  basicFront?: string;
  extraNote?: string;
}

export interface InlineClozeSeed {
  quotedText: string;
  extraNote?: string | null;
  bookId?: string | null;
  bookTitle?: string | null;
  pageIndex?: number | null;
  highlightId?: string | null;
  sourceKind: FlashcardSourceKind;
  sourceQuestionId?: number | null;
  sourceQuestionExternalId?: string | null;
  initialCardType?: FlashcardCardType;
  allowBasicToggle?: boolean;
  basicFrontDefault?: string | null;
  basicBackDefault?: string | null;
  sourcePresets?: readonly InlineCardSourcePreset[];
  defaultPresetId?: InlineCardSourcePreset['id'];
}

// Cùng nguồn được dựng lại khi đổi giữa bố cục một và hai cột.
const localDrafts = new WeakMap<InlineClozeSeed, {
  cardType: FlashcardCardType;
  activePresetId: InlineCardSourcePreset['id'] | null;
  template: string;
  basicFront: string;
  basicBack: string;
  basicFrontEdited: boolean;
  note: string;
  deck: string;
  saved: FlashcardRecord | null;
  baseline: DraftBaseline | null;
}>();

// Nội dung đã gửi sau khi lưu. Ô chưa gửi giữ mốc trước đó để vẫn hỏi khi sắp mất.
interface DraftBaseline {
  template?: string;
  front?: string;
  back?: string;
  note?: string;
  deck?: string;
}

// Lệnh lưu đang chờ sống lâu hơn khung, vì Bàn học dựng lại khung khi đổi bố cục.
interface PendingSave {
  seed: InlineClozeSeed;
  seedKey: string;
  // Bản đã gửi. Kết quả chỉ được áp khi nội dung trên màn hình vẫn đúng bản này.
  sent: string;
  gen: number;
  result: Promise<StoreWriteResult<FlashcardRecord>>;
}

const pendingSaves = new WeakMap<InlineClozeSeed, PendingSave>();

function clearBlanks(template: string): string {
  return parseClozeSegments(template)
    .map((seg) => (seg.kind === 'blank' ? (seg.answer ?? '') : seg.text))
    .join('');
}

// Nơi chứa khung đọc trạng thái nháp để gộp câu hỏi khi rời. Không truyền thì khung tự hỏi như cũ.
export interface InlineClozeDraft {
  state: 'clean' | 'dirty' | 'busy';
  discard: () => void;
}

export interface InlineClozeDrawerProps {
  seed: InlineClozeSeed;
  compact?: boolean;
  onClose: () => void;
  onSaved?: (card: FlashcardRecord) => void;
  draftRef?: RefObject<InlineClozeDraft | null>;
}

const FALLBACK_DEFAULT_DECK: FlashcardDeckRecord = {
  id: 'deck-default',
  name: 'Bộ thẻ mặc định',
  description: null,
  colorToken: 'teal',
  sortOrder: 0,
  isDefault: true,
  cardCount: 0,
  createdMs: 0,
  updatedMs: 0,
};

function resolveInitialPreset(seed: InlineClozeSeed): InlineCardSourcePreset | null {
  if (!seed.sourcePresets || seed.sourcePresets.length === 0) {
    return null;
  }
  if (seed.defaultPresetId) {
    const matched = seed.sourcePresets.find((p) => p.id === seed.defaultPresetId);
    if (matched) {
      return matched;
    }
  }
  return seed.sourcePresets[0] ?? null;
}

export function InlineClozeDrawer({
  seed,
  compact = false,
  onClose,
  onSaved,
  draftRef,
}: InlineClozeDrawerProps) {
  const confirm = useConfirm();
  const pick = desktopHost() ? 'chọn' : 'chạm';
  const mountGen = useRef(getStoreGeneration()).current;
  const unmountedRef = useRef(false);
  const containerRef = useRef<HTMLElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const basicFrontRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const saveButtonRef = useRef<HTMLButtonElement | null>(null);
  const savedStatusRef = useRef<HTMLSpanElement | null>(null);
  const presetConfirmRef = useRef<AbortController | null>(null);

  const initialPreset = resolveInitialPreset(seed);
  const initialCardType: FlashcardCardType = seed.initialCardType ?? 'cloze';
  const initialTemplate = (initialPreset?.text ?? seed.quotedText).trim();
  const initialNote = (initialPreset?.extraNote ?? seed.extraNote ?? '').trim();
  const initialBasicFront = (initialPreset?.basicFront ?? seed.basicFrontDefault ?? '').trim();
  const initialBasicBack = (seed.basicBackDefault ?? initialPreset?.text ?? seed.quotedText).trim();

  const [decks, setDecks] = useState<FlashcardDeckRecord[]>([FALLBACK_DEFAULT_DECK]);
  const previous = localDrafts.get(seed);
  const [selectedDeckId, setSelectedDeckId] = useState<string>(previous?.deck ?? 'deck-default');
  const [cardType, setCardType] = useState<FlashcardCardType>(previous?.cardType ?? initialCardType);
  const [activePresetId, setActivePresetId] = useState<InlineCardSourcePreset['id'] | null>(
    previous ? previous.activePresetId : (initialPreset?.id ?? null),
  );
  const [clozeTemplate, setClozeTemplate] = useState<string>(
    () => previous?.template ?? initialTemplate,
  );
  const [basicFront, setBasicFront] = useState<string>(
    () => previous?.basicFront ?? initialBasicFront,
  );
  const [basicBack, setBasicBack] = useState<string>(
    () => previous?.basicBack ?? initialBasicBack,
  );
  const [basicFrontEdited, setBasicFrontEdited] = useState<boolean>(
    () => previous?.basicFrontEdited ?? false,
  );
  const [extraNote, setExtraNote] = useState<string>(() => previous?.note ?? initialNote);
  const [pending, setPending] = useState<PendingSave | null>(() => pendingSaves.get(seed) ?? null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedCard, setSavedCard] = useState<FlashcardRecord | null>(previous?.saved ?? null);
  const [baseline, setBaseline] = useState<DraftBaseline | null>(previous?.baseline ?? null);

  const seedKey = JSON.stringify([
    seed.sourceKind,
    seed.quotedText,
    seed.extraNote ?? '',
    seed.bookId ?? null,
    seed.bookTitle ?? null,
    seed.pageIndex ?? null,
    seed.highlightId ?? null,
    seed.sourceQuestionId ?? null,
    seed.sourceQuestionExternalId ?? null,
    seed.initialCardType ?? 'cloze',
    Boolean(seed.allowBasicToggle),
    seed.basicFrontDefault ?? '',
    seed.basicBackDefault ?? '',
    seed.defaultPresetId ?? null,
    seed.sourcePresets?.map((p) => [p.id, p.label, p.text, p.basicFront ?? '', p.extraNote ?? '']) ??
      null,
  ]);
  const isSaving = pending?.seedKey === seedKey;
  const live = {
    seedKey,
    isSaving,
    basicFrontEdited,
    content: JSON.stringify([
      seedKey, cardType, activePresetId, clozeTemplate, basicFront, basicBack, extraNote,
      selectedDeckId,
    ]),
    cardType,
    template: clozeTemplate,
    front: basicFront,
    back: basicBack,
    note: extraNote,
    deck: selectedDeckId,
    onSaved,
  };
  const liveRef = useRef(live);
  useLayoutEffect(() => {
    liveRef.current = live;
  });
  useLayoutEffect(() => {
    return () => {
      presetConfirmRef.current?.abort();
      presetConfirmRef.current = null;
    };
  }, [seedKey]);
  const prevSeedKeyRef = useRef<string>(seedKey);
  useEffect(() => {
    if (prevSeedKeyRef.current === seedKey) {
      localDrafts.set(seed, {
        cardType,
        activePresetId,
        template: clozeTemplate,
        basicFront,
        basicBack,
        basicFrontEdited,
        note: extraNote,
        deck: selectedDeckId,
        saved: savedCard,
        baseline,
      });
    }
  }, [
    seed,
    seedKey,
    cardType,
    activePresetId,
    clozeTemplate,
    basicFront,
    basicBack,
    basicFrontEdited,
    extraNote,
    selectedDeckId,
    savedCard,
    baseline,
  ]);

  useEffect(() => {
    unmountedRef.current = false;
    // Khung vừa dựng lại nhận tiếp kết quả của lệnh lưu đang chờ.
    const inherited = pendingSaves.get(seed);
    if (inherited) void settleSave(inherited);
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  useEffect(() => {
    containerRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [seedKey]);

  useEffect(() => {
    if (prevSeedKeyRef.current === seedKey) {
      return;
    }
    prevSeedKeyRef.current = seedKey;
    const nextPreset = resolveInitialPreset(seed);
    setCardType(seed.initialCardType ?? 'cloze');
    setActivePresetId(nextPreset?.id ?? null);
    setClozeTemplate((nextPreset?.text ?? seed.quotedText).trim());
    setBasicFront((nextPreset?.basicFront ?? seed.basicFrontDefault ?? '').trim());
    setBasicBack((seed.basicBackDefault ?? nextPreset?.text ?? seed.quotedText).trim());
    setBasicFrontEdited(false);
    setExtraNote((nextPreset?.extraNote ?? seed.extraNote ?? '').trim());
    setErrorMessage(null);
    setSavedCard(null);
    setBaseline(null);
    setPending(pendingSaves.get(seed) ?? null);
  }, [
    seed,
    seedKey,
  ]);

  useEffect(() => {
    if (typeof ashApi.flashcardListDecks !== 'function') {
      return;
    }
    void runStoreWrite(
      mountGen,
      () => Promise.resolve(ashApi.flashcardListDecks()),
      () => !unmountedRef.current,
    )
      .then((res) => {
        if (!res.executed || unmountedRef.current || !isStoreGenerationCurrent(mountGen) || res.value.length === 0) {
          return;
        }
        const list = res.value;
        setDecks(list);
        setSelectedDeckId((prev) => {
          if (list.some((d) => d.id === prev)) {
            return prev;
          }
          return list.find((d) => d.isDefault)?.id ?? list[0].id;
        });
      })
      .catch(() => {});
  }, [mountGen]);

  const presetNote = (preset: InlineCardSourcePreset | null) =>
    (preset
      ? (preset.extraNote ?? (preset.id === initialPreset?.id ? (seed.extraNote ?? '') : ''))
      : (seed.extraNote ?? '')).trim();

  const currentBasePreset =
    (activePresetId ? seed.sourcePresets?.find((p) => p.id === activePresetId) : null) ??
    initialPreset;
  const baseTemplate = (currentBasePreset?.text ?? seed.quotedText).trim();
  const baseNote = presetNote(currentBasePreset);
  const baseBasicFront = (currentBasePreset?.basicFront ?? seed.basicFrontDefault ?? '').trim();
  const baseBasicBack = (
    activePresetId && currentBasePreset
      ? currentBasePreset.text
      : seed.basicBackDefault ?? currentBasePreset?.text ?? seed.quotedText
  ).trim();
  const defaultDeckId = (decks.find((deck) => deck.isDefault) ?? decks[0])?.id;
  // Phần sẽ bị thay khi chọn đoạn nguồn khác, bỏ qua khoảng trắng đầu cuối. Mặt trước đã sửa tay luôn được giữ.
  const sourceDirty =
    clozeTemplate.trim() !== (baseline?.template ?? baseTemplate).trim() ||
    basicBack.trim() !== (baseline?.back ?? baseBasicBack).trim() ||
    extraNote.trim() !== (baseline?.note ?? baseNote).trim();
  const dirty =
    sourceDirty ||
    basicFront.trim() !== (baseline?.front ?? baseBasicFront).trim() ||
    selectedDeckId !== (baseline?.deck ?? defaultDeckId);

  useEffect(() => {
    const leave = (event: Event) => {
      if (!dirty && !isSaving) return;
      event.preventDefault();
      if (isSaving) return;
      void confirm({
        title: 'Bỏ thẻ chưa lưu?',
        message: 'Nội dung vừa chỉnh sửa sẽ mất khi bạn rời khung tạo thẻ.',
        accept: 'Bỏ thẻ chưa lưu',
        cancel: 'Tiếp tục sửa',
      }).then((ok) => {
        if (!ok || unmountedRef.current) return;
        localDrafts.delete(seed);
        const resume = (event as CustomEvent<() => void>).detail;
        onClose();
        if (resume !== onClose) resume?.();
      });
    };
    window.addEventListener('resource-leave', leave);
    return () => window.removeEventListener('resource-leave', leave);
  }, [confirm, dirty, isSaving, onClose, seed]);

  useImperativeHandle<InlineClozeDraft | null, InlineClozeDraft>(draftRef, () => ({
    state: isSaving ? 'busy' : dirty ? 'dirty' : 'clean',
    discard: () => {
      localDrafts.delete(seed);
      onClose();
    },
  }), [dirty, isSaving, onClose, seed]);

  useBackLayer(true, () => {
    requestLeave(onClose);
    return 'handled';
  });

  // Đặt hay bỏ chỗ trống vẫn là cùng đoạn nguồn; sửa chữ ở một trong ba ô thì không còn.
  const isPresetShown = (preset: InlineCardSourcePreset) =>
    activePresetId === preset.id &&
    clearBlanks(clozeTemplate).trim() === clearBlanks(preset.text).trim() &&
    basicBack.trim() === preset.text.trim() &&
    extraNote.trim() === presetNote(preset);

  const isSaveInFlight = () =>
    liveRef.current.isSaving || pendingSaves.get(seed)?.seedKey === seedKey;

  const handleSelectSourcePreset = async (
    preset: InlineCardSourcePreset,
    trigger?: HTMLElement | null,
  ) => {
    if (isSaveInFlight() || presetConfirmRef.current) return;
    if (isPresetShown(preset)) return;
    if (sourceDirty) {
      const controller = new AbortController();
      presetConfirmRef.current = controller;
      const ok = await confirm({
        signal: controller.signal,
        trigger: trigger ?? (document.activeElement as HTMLElement | null),
        fallbackFocus: () =>
          containerRef.current?.querySelector<HTMLElement>('[data-testid^="source-preset-"]') ??
          closeButtonRef.current,
        title: 'Thay nội dung đang sửa?',
        message: 'Chữ bạn vừa sửa sẽ bị thay bằng đoạn nguồn này.',
        accept: 'Thay nội dung',
        cancel: 'Giữ lại',
      });
      if (presetConfirmRef.current === controller) {
        presetConfirmRef.current = null;
      }
      if (
        !ok ||
        unmountedRef.current ||
        controller.signal.aborted ||
        liveRef.current.seedKey !== seedKey ||
        isSaveInFlight()
      ) {
        return;
      }
    }
    setActivePresetId(preset.id);
    setClozeTemplate(preset.text.trim());
    setBasicBack(preset.text.trim());
    if (!liveRef.current.basicFrontEdited && preset.basicFront !== undefined) {
      setBasicFront(preset.basicFront.trim());
    }
    setExtraNote(presetNote(preset));
    setErrorMessage(null);
    setSavedCard(null);
    setBaseline(null);
  };

  const handleWrapSelection = () => {
    setErrorMessage(null);
    setSavedCard(null);
    const el = textareaRef.current;
    const rawStart = el?.selectionStart ?? 0;
    const rawEnd = el?.selectionEnd ?? 0;

    let next: string;
    if (rawEnd > rawStart) {
      next = wrapSelectionAsCloze(clozeTemplate, rawStart, rawEnd);
    } else if (!hasValidClozeMarkup(clozeTemplate) && clozeTemplate.trim().length > 0) {
      next = wrapSelectionAsCloze(clozeTemplate, 0, clozeTemplate.length);
    } else {
      setErrorMessage(`Hãy bôi đen hoặc ${pick} từ cần che trước khi bọc.`);
      return;
    }

    setClozeTemplate(next);
  };

  const handleToggleToken = (start: number, end: number) => {
    setErrorMessage(null);
    setSavedCard(null);
    setClozeTemplate((prev) => toggleClozeTokenAt(prev, start, end));
  };

  async function settleSave(save: PendingSave) {
    let card: FlashcardRecord | null = null;
    let failure: string | null = null;
    try {
      const res = await save.result;
      if (res.executed) card = res.value;
    } catch (err) {
      failure = formatActionErrorVi(err, 'Chưa lưu được thẻ. Hãy thử lại.');
    }
    // Khung đã gỡ thì để lại kết quả cho khung dựng lại. Mỗi kết quả chỉ nhận một lần.
    if (unmountedRef.current || pendingSaves.get(save.seed) !== save) return;
    pendingSaves.delete(save.seed);
    setPending((current) => (current === save ? null : current));
    if (!isStoreGenerationCurrent(save.gen)) return;

    const now = liveRef.current;
    if (failure !== null) {
      if (now.seedKey === save.seedKey) setErrorMessage(failure);
      return;
    }
    if (!card) return;
    if (now.content === save.sent) {
      const basic = now.cardType === 'basic';
      if (basic) {
        setBasicFront('');
        setBasicFrontEdited(false);
        setBaseline((prev) => ({
          ...prev,
          front: '',
          back: now.back,
          note: now.note,
          deck: now.deck,
        }));
      } else {
        const template = clearBlanks(now.template);
        setClozeTemplate(template);
        setBaseline((prev) => ({
          ...prev,
          template,
          note: now.note,
          deck: now.deck,
        }));
      }
      setSavedCard(card);
    }
    now.onSaved?.(card);
  }

  const handleSave = () => {
    // Bản ghi chờ chặn ngay lần bấm thứ hai, trước khi React kịp khóa nút.
    if (isSaving || pendingSaves.has(seed) || savedCard || !isStoreGenerationCurrent(mountGen)) {
      return;
    }
    presetConfirmRef.current?.abort();
    presetConfirmRef.current = null;
    const trimmedCloze = clozeTemplate.trim();
    const trimmedBasicFront = basicFront.trim();
    const trimmedBasicBack = basicBack.trim();
    if (cardType === 'cloze') {
      if (!hasValidClozeMarkup(trimmedCloze)) {
        setErrorMessage('Cần ít nhất một chỗ trống hợp lệ dạng {{c1::đáp án}}.');
        return;
      }
    } else if (trimmedBasicFront.length === 0) {
      setErrorMessage('Cần nhập mặt trước cho thẻ cơ bản.');
      basicFrontRef.current?.focus();
      return;
    }

    setErrorMessage(null);
    // Nút Lưu sắp bị khóa. Giữ tiêu điểm trong khung để phím bấm tiếp không lọt ra ngoài.
    if (document.activeElement === saveButtonRef.current) {
      savedStatusRef.current?.focus({ preventScroll: true });
    }
    const sourceRef: Record<string, unknown> = {};
    if (seed.bookId) {
      sourceRef.bookId = seed.bookId;
    }
    if (seed.bookTitle) {
      sourceRef.bookTitle = seed.bookTitle;
    }
    if (seed.pageIndex !== null && seed.pageIndex !== undefined) {
      sourceRef.pageIndex = seed.pageIndex;
    }
    if (seed.sourceQuestionExternalId) {
      sourceRef.questionExternalId = seed.sourceQuestionExternalId;
    }

    const result = runStoreWrite(
      mountGen,
      () =>
        ashApi.flashcardCreateCard({
          deckId: selectedDeckId || null,
          cardType,
          front: cardType === 'basic' ? trimmedBasicFront : '',
          back: cardType === 'basic' ? trimmedBasicBack : '',
          clozeTemplate: cardType === 'cloze' ? trimmedCloze : null,
          extraNote: extraNote.trim() || null,
          sourceKind: seed.sourceKind,
          sourceRef,
          sourceQuestionId:
            seed.sourceKind === 'qbank' ? (seed.sourceQuestionId ?? null) : null,
          sourceHighlightId:
            seed.sourceKind === 'libraryHighlight' ? (seed.highlightId ?? null) : null,
        }),
    );

    const save: PendingSave = { seed, seedKey, sent: live.content, gen: mountGen, result };
    pendingSaves.set(seed, save);
    setPending(save);
    void settleSave(save);
  };

  const handleCreateAnother = () => {
    setSavedCard(null);
    setErrorMessage(null);
    const next =
      cardType === 'basic'
        ? basicFrontRef.current
        : containerRef.current?.querySelector<HTMLElement>('.cloze-tap-tokens button') ??
          textareaRef.current;
    next?.focus();
  };

  const segments = useMemo(() => parseClozeSegments(clozeTemplate), [clozeTemplate]);
  const interactiveTokens = useMemo(
    () => tokenizeClozeInteractive(clozeTemplate).filter((tok) => tok.kind !== 'other'),
    [clozeTemplate],
  );
  const selectedDeck = decks.find((d) => d.id === selectedDeckId) ?? decks[0];
  const showCardTypeToggle = Boolean(seed.allowBasicToggle || seed.sourceKind === 'qbank');
  const showSourcePresets = Boolean(seed.sourcePresets && seed.sourcePresets.length > 1);
  const titlePrefix = cardType === 'basic' ? 'Tạo thẻ cơ bản' : 'Tạo thẻ Cloze';
  const headerContext =
    seed.pageIndex !== null && seed.pageIndex !== undefined
      ? `${titlePrefix} · trang ${seed.pageIndex + 1}`
      : seed.sourceQuestionExternalId
        ? `${titlePrefix} · ${seed.sourceQuestionExternalId}`
        : `${titlePrefix} tại chỗ`;

  return (
    <section
      ref={containerRef}
      className="inline-cloze-drawer"
      aria-label="Khung tạo thẻ ghi nhớ nhanh"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Layers size={16} className="fc-icon-accent" aria-hidden="true" />
          <span className="fc-text-primary truncate text-label font-medium">
            {headerContext}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {cardType === 'cloze' && (
            <button
              type="button"
              onClick={handleWrapSelection}
              className="ash-btn min-h-touch"
              data-variant="secondary"
              data-size="sm"
            >
              <span>Bọc {'{{c1::...}}'}</span>
            </button>
          )}
          <button
            ref={closeButtonRef}
            type="button"
            onClick={() => requestLeave(onClose)}
            aria-label="Đóng khung tạo thẻ"
            className="ash-btn min-h-touch min-w-12 shrink-0"
            data-variant="ghost"
            data-size="icon"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </div>

      {(showCardTypeToggle || showSourcePresets) && (
        <div className="flex flex-wrap items-center gap-2">
          {showCardTypeToggle && (
            <RadioGroup className="ash-seg-group fc-seg-wrap" aria-label="Loại thẻ ghi nhớ">
              <Radio
                checked={cardType === 'cloze'}
                onClick={() => {
                  setCardType('cloze');
                  setErrorMessage(null);
                  setSavedCard(null);
                }}
                className="ash-seg min-h-touch"
              >
                Cloze
              </Radio>
              <Radio
                checked={cardType === 'basic'}
                onClick={() => {
                  setCardType('basic');
                  setErrorMessage(null);
                  setSavedCard(null);
                }}
                className="ash-seg min-h-touch"
              >
                Thẻ cơ bản
              </Radio>
            </RadioGroup>
          )}

          {showSourcePresets && seed.sourcePresets && (
            <RadioGroup className="flex flex-wrap items-center gap-1.5" aria-label="Chọn đoạn nguồn">
              {seed.sourcePresets.map((preset) => (
                <Radio
                  key={preset.id}
                  data-testid={`source-preset-${preset.id}`}
                  checked={isPresetShown(preset)}
                  aria-disabled={isSaving || undefined}
                  onKeyDown={(e) => {
                    if (
                      (e.key === 'Enter' || e.key === ' ') &&
                      (e.repeat || composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229)
                    ) {
                      e.preventDefault();
                    }
                  }}
                  onClick={(e) => void handleSelectSourcePreset(preset, e.currentTarget)}
                  className="ash-chip min-h-touch"
                >
                  {preset.label}
                </Radio>
              ))}
            </RadioGroup>
          )}
        </div>
      )}

      {cardType === 'cloze' ? (
        <>
          {clozeTemplate.trim() && (
            <div
              role="group"
              aria-label="Đoạn nguồn"
              className="cloze-source fc-page-preview rounded-lg border px-3 py-2 text-label leading-6"
            >
              {segments.map((seg, idx) =>
                seg.kind === 'blank' ? (
                  <mark key={`seg-${idx}`} className="cloze-blank mx-0.5">
                    {seg.answer}
                  </mark>
                ) : (
                  <span key={`seg-${idx}`}>{seg.text}</span>
                ),
              )}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={compact ? 2 : 3}
            value={clozeTemplate}
            onChange={(e) => {
              setClozeTemplate(e.target.value);
              setSavedCard(null);
              setErrorMessage(null);
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            aria-label="Nội dung thẻ Cloze"
            placeholder={`Nhập nội dung Cloze tiếng Việt có dấu, ${pick} từ bên dưới hoặc bôi đen và bấm Bọc {{c1::...}}`}
            className="field-textarea"
          />

          {interactiveTokens.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="fc-micro fc-text-muted">
                {pick === 'chọn' ? 'Chọn từ/liều' : 'Chạm 1 lần vào từ/liều'} để ẩn hoặc bỏ ẩn chỗ trống Cloze:
              </span>
              <div
                data-testid="cloze-tap-tokens"
                className="cloze-tap-tokens"
              >
                {interactiveTokens.map((tok, index) => {
                  const isBlank = tok.kind === 'blank';
                  const display = isBlank ? (tok.answer ?? tok.text) : tok.text;
                  return (
                    <button
                      // Giữ nút khi bật hoặc tắt chỗ trống để tiêu điểm bàn phím không rơi ra ngoài khung.
                      key={index}
                      type="button"
                      aria-pressed={isBlank}
                      aria-label={
                        isBlank
                          ? `Bỏ ẩn chỗ trống ${display}`
                          : `Ẩn từ ${display} làm chỗ trống Cloze`
                      }
                      onClick={() => handleToggleToken(tok.start, tok.end)}
                      className={`cloze-token-chip min-h-touch px-2.5 text-label ${
                        isBlank ? 'is-blank' : ''
                      }`}
                    >
                      {isBlank && tok.blankIndex !== undefined && (
                        <span className="fc-micro num opacity-80">
                          c{tok.blankIndex}:
                        </span>
                      )}
                      <span>{display}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-label">
            <span className="fc-text-muted">Mặt trước (Câu hỏi / Khái niệm)</span>
            <textarea
              ref={basicFrontRef}
              rows={2}
              value={basicFront}
              onChange={(e) => {
                setBasicFront(e.target.value);
                setBasicFrontEdited(true);
                setSavedCard(null);
                setErrorMessage(null);
              }}
              onCompositionStart={() => {
                composingRef.current = true;
              }}
              onCompositionEnd={() => {
                composingRef.current = false;
              }}
              aria-label="Mặt trước thẻ cơ bản"
              placeholder="Nhập câu hỏi hoặc thuật ngữ cần nhớ..."
              className="field-textarea"
            />
          </label>
          <label className="flex flex-col gap-1 text-label">
            <span className="fc-text-muted">Mặt sau (Đáp án / Giải thích)</span>
            <textarea
              rows={compact ? 2 : 3}
              value={basicBack}
              onChange={(e) => {
                setBasicBack(e.target.value);
                setSavedCard(null);
                setErrorMessage(null);
              }}
              onCompositionStart={() => {
                composingRef.current = true;
              }}
              onCompositionEnd={() => {
                composingRef.current = false;
              }}
              aria-label="Mặt sau thẻ cơ bản"
              placeholder="Nhập đáp án hoặc mẹo lâm sàng..."
              className="field-textarea"
            />
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-label">
          <span className="fc-text-muted shrink-0">
            Bộ thẻ
          </span>
          <select
            aria-label="Chọn bộ thẻ lưu Cloze"
            value={selectedDeckId}
            onChange={(e) => {
              setSelectedDeckId(e.target.value);
              setSavedCard(null);
            }}
            className="field-input min-h-touch w-auto max-w-full py-1"
          >
            {decks.map((deck) => (
              <option key={deck.id} value={deck.id}>
                {deck.name}
              </option>
            ))}
          </select>
        </label>

        <input
          type="text"
          value={extraNote}
          onChange={(e) => {
            setExtraNote(e.target.value);
            setSavedCard(null);
          }}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          aria-label="Ghi chú bổ sung cho thẻ"
          placeholder="Ghi chú thêm (tùy chọn)..."
          className="field-input min-h-touch min-w-[160px] flex-1 py-1"
        />
      </div>

      {errorMessage && (
        <p role="alert" className="fc-text-danger m-0 text-label">
          {errorMessage}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={`flex min-w-0 items-center gap-1 text-label ${savedCard ? 'flex-wrap' : 'flex-1'}`}>
          <span
            ref={savedStatusRef}
            tabIndex={-1}
            role="status"
            className={savedCard ? 'fc-text-ok' : 'fc-text-muted truncate'}
          >
            {savedCard ? 'Đã lưu ✓' : `Lưu vào ${selectedDeck?.name ?? 'Bộ thẻ mặc định'}`}
          </span>
          {savedCard && (
            <>
              <span className="fc-text-muted" aria-hidden="true">·</span>
              <button
                type="button"
                onClick={handleCreateAnother}
                className="ash-btn min-h-touch"
                data-variant="ghost"
                data-size="sm"
              >
                Tạo thẻ khác
              </button>
            </>
          )}
        </div>

        <button
          ref={saveButtonRef}
          type="button"
          disabled={isSaving || savedCard !== null}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              (e.repeat || composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229)
            ) {
              e.preventDefault();
            }
          }}
          onClick={handleSave}
          className="ash-btn min-h-touch"
          data-variant="secondary"
          data-size="sm"
        >
          <span>{isSaving ? 'Đang lưu...' : 'Lưu vào FSRS'}</span>
        </button>
      </div>
    </section>
  );
}
