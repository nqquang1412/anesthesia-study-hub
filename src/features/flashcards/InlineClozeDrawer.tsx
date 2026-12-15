import { requestLeave, useConfirm } from '../../app/ConfirmDialog';
import { shouldIgnoreGlobalShortcut } from '../../lib/keyboard';
import { Check, Layers, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ashApi,
  type FlashcardCardType,
  type FlashcardDeckRecord,
  type FlashcardRecord,
  type FlashcardSourceKind,
} from '../../lib/tauriApi';
import {
  hasValidClozeMarkup,
  parseClozeSegments,
  toggleClozeTokenAt,
  tokenizeClozeInteractive,
  wrapSelectionAsCloze,
} from './cloze';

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
}>();

export interface InlineClozeDrawerProps {
  seed: InlineClozeSeed;
  compact?: boolean;
  onClose: () => void;
  onSaved?: (card: FlashcardRecord) => void;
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
}: InlineClozeDrawerProps) {
  const confirm = useConfirm();
  const unmountedRef = useRef(false);
  const containerRef = useRef<HTMLElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const basicFrontRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);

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
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedCard, setSavedCard] = useState<FlashcardRecord | null>(previous?.saved ?? null);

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
  ]);

  useEffect(() => {
    unmountedRef.current = false;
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
  }, [
    seed,
    seedKey,
  ]);

  useEffect(() => {
    if (typeof ashApi.flashcardListDecks !== 'function') {
      return;
    }
    void Promise.resolve(ashApi.flashcardListDecks())
      .then((list) => {
        if (unmountedRef.current || list.length === 0) {
          return;
        }
        setDecks(list);
        setSelectedDeckId((prev) => {
          if (list.some((d) => d.id === prev)) {
            return prev;
          }
          return list.find((d) => d.isDefault)?.id ?? list[0].id;
        });
      })
      .catch(() => {});
  }, []);

  const currentBasePreset =
    (activePresetId ? seed.sourcePresets?.find((p) => p.id === activePresetId) : null) ??
    initialPreset;
  const baseTemplate = (currentBasePreset?.text ?? seed.quotedText).trim();
  const baseNote = (currentBasePreset?.extraNote ?? seed.extraNote ?? '').trim();
  const baseBasicFront = (currentBasePreset?.basicFront ?? seed.basicFrontDefault ?? '').trim();
  const baseBasicBack = (
    activePresetId && currentBasePreset
      ? currentBasePreset.text
      : seed.basicBackDefault ?? currentBasePreset?.text ?? seed.quotedText
  ).trim();
  const defaultDeckId = (decks.find((deck) => deck.isDefault) ?? decks[0])?.id;
  const dirty =
    !savedCard &&
    (clozeTemplate !== baseTemplate ||
      basicFront !== baseBasicFront ||
      basicBack !== baseBasicBack ||
      extraNote !== baseNote ||
      selectedDeckId !== defaultDeckId);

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
    const back = (event: Event) => {
      const blockedByOuterModal = Array.from(
        document.querySelectorAll('dialog[open]:not(.is-docked), .evidence-sheet.is-open'),
      ).some((layer) => !layer.contains(containerRef.current));
      if (blockedByOuterModal) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      requestLeave(onClose);
    };
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !event.repeat &&
        !shouldIgnoreGlobalShortcut(event, document.activeElement, composingRef.current)
      ) {
        back(event);
      }
    };
    window.addEventListener('resource-leave', leave);
    window.addEventListener('resource-back', back);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('resource-leave', leave);
      window.removeEventListener('resource-back', back);
      window.removeEventListener('keydown', escape);
    };
  }, [confirm, dirty, isSaving, onClose, seed]);

  const handleSelectSourcePreset = (preset: InlineCardSourcePreset) => {
    setActivePresetId(preset.id);
    setClozeTemplate(preset.text.trim());
    setBasicBack(preset.text.trim());
    if (!basicFrontEdited && preset.basicFront !== undefined) {
      setBasicFront(preset.basicFront.trim());
    }
    setExtraNote(preset.extraNote?.trim() ?? '');
    setErrorMessage(null);
    setSavedCard(null);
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
      setErrorMessage('Hãy bôi đen hoặc chạm từ cần che trước khi bọc.');
      return;
    }

    setClozeTemplate(next);
  };

  const handleToggleToken = (start: number, end: number) => {
    setErrorMessage(null);
    setSavedCard(null);
    setClozeTemplate((prev) => toggleClozeTokenAt(prev, start, end));
  };

  const handleSave = async () => {
    if (isSaving) {
      return;
    }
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

    setIsSaving(true);
    setErrorMessage(null);
    try {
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

      const created = await ashApi.flashcardCreateCard({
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
      });

      if (unmountedRef.current) {
        return;
      }
      setSavedCard(created);
      onSaved?.(created);
    } catch (err) {
      if (!unmountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current) {
        setIsSaving(false);
      }
    }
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
          <Layers size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} aria-hidden="true" />
          <span
            className="truncate text-xs font-medium"
            style={{ color: 'var(--text-primary)' }}
          >
            {headerContext}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {cardType === 'cloze' && (
            <button
              type="button"
              onClick={handleWrapSelection}
              className="ghost-btn min-h-12 md:h-8 md:min-h-8"
            >
              <span>Bọc {'{{c1::...}}'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => requestLeave(onClose)}
            aria-label="Đóng khung tạo thẻ"
            className="ghost-btn min-h-12 min-w-12 md:h-8 md:min-h-8 md:min-w-8 md:px-2"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {(showCardTypeToggle || showSourcePresets) && (
        <div className="flex flex-wrap items-center gap-2">
          {showCardTypeToggle && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Loại thẻ ghi nhớ">
              <button
                type="button"
                aria-pressed={cardType === 'cloze'}
                onClick={() => {
                  setCardType('cloze');
                  setErrorMessage(null);
                  setSavedCard(null);
                }}
                className={`ghost-btn min-h-12 px-3 text-xs md:h-8 md:min-h-8 ${cardType === 'cloze' ? 'is-active' : ''}`}
              >
                Cloze
              </button>
              <button
                type="button"
                aria-pressed={cardType === 'basic'}
                onClick={() => {
                  setCardType('basic');
                  setErrorMessage(null);
                  setSavedCard(null);
                }}
                className={`ghost-btn min-h-12 px-3 text-xs md:h-8 md:min-h-8 ${cardType === 'basic' ? 'is-active' : ''}`}
              >
                Thẻ cơ bản
              </button>
            </div>
          )}

          {showSourcePresets && seed.sourcePresets && (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Chọn đoạn nguồn">
              {seed.sourcePresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`source-preset-${preset.id}`}
                  aria-pressed={activePresetId === preset.id}
                  onClick={() => handleSelectSourcePreset(preset)}
                  className={`ghost-btn min-h-12 px-2.5 text-xs md:h-8 md:min-h-8 ${
                    activePresetId === preset.id ? 'is-active' : ''
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {cardType === 'cloze' ? (
        <>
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
            placeholder="Nhập nội dung Cloze tiếng Việt có dấu, chạm từ bên dưới hoặc bôi đen và bấm Bọc {{c1::...}}"
            className="field-textarea"
          />

          {interactiveTokens.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Chạm 1 lần vào từ/liều để ẩn hoặc bỏ ẩn chỗ trống Cloze:
              </span>
              <div
                data-testid="cloze-tap-tokens"
                className="cloze-tap-tokens"
              >
                {interactiveTokens.map((tok) => {
                  const isBlank = tok.kind === 'blank';
                  const display = isBlank ? (tok.answer ?? tok.text) : tok.text;
                  return (
                    <button
                      key={`${tok.start}:${tok.end}:${tok.text}`}
                      type="button"
                      aria-pressed={isBlank}
                      aria-label={
                        isBlank
                          ? `Bỏ ẩn chỗ trống ${display}`
                          : `Ẩn từ ${display} làm chỗ trống Cloze`
                      }
                      onClick={() => handleToggleToken(tok.start, tok.end)}
                      className={`cloze-token-chip min-h-12 px-2.5 text-xs md:min-h-7 ${
                        isBlank ? 'is-blank' : ''
                      }`}
                    >
                      {isBlank && tok.blankIndex !== undefined && (
                        <span className="font-mono text-[10px] opacity-80">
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

          {segments.some((s) => s.kind === 'blank') && (
            <div
              className="rounded-lg border px-3 py-2 text-xs leading-6"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--bg-page)',
                color: 'var(--text-secondary)',
              }}
            >
              {segments.map((seg, idx) =>
                seg.kind === 'blank' ? (
                  <span key={`seg-${idx}`} className="cloze-blank mx-0.5">
                    {seg.answer}
                  </span>
                ) : (
                  <span key={`seg-${idx}`}>{seg.text}</span>
                ),
              )}
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-xs">
            <span style={{ color: 'var(--text-muted)' }}>Mặt trước (Câu hỏi / Khái niệm)</span>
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
          <label className="flex flex-col gap-1 text-xs">
            <span style={{ color: 'var(--text-muted)' }}>Mặt sau (Đáp án / Giải thích)</span>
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
              placeholder="Nhập đáp án hoặc điểm lâm sàng..."
              className="field-textarea"
            />
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 items-center gap-2 text-xs">
          <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>
            Bộ thẻ
          </span>
          <select
            aria-label="Chọn bộ thẻ lưu Cloze"
            value={selectedDeckId}
            onChange={(e) => {
              setSelectedDeckId(e.target.value);
              setSavedCard(null);
            }}
            className="field-input min-h-12 w-auto max-w-[220px] py-1 md:min-h-8"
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
          className="field-input min-h-12 min-w-[160px] flex-1 py-1 md:min-h-8"
        />
      </div>

      {errorMessage && (
        <p role="alert" className="m-0 text-xs" style={{ color: 'var(--danger)' }}>
          {errorMessage}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs" style={{ color: savedCard ? 'var(--ok)' : 'var(--text-muted)' }}>
          {savedCard ? (
            <span className="inline-flex items-center gap-1.5">
              <Check size={13} aria-hidden="true" />
              <span>Đã lưu vào {savedCard.deckName}</span>
            </span>
          ) : (
            `Lưu vào ${selectedDeck?.name ?? 'Bộ thẻ mặc định'}`
          )}
        </span>

        <button
          type="button"
          disabled={isSaving}
          onClick={() => void handleSave()}
          className="secondary-btn min-h-12 px-3 text-xs disabled:opacity-50 md:h-8 md:min-h-8"
        >
          <span>{isSaving ? 'Đang lưu...' : 'Lưu vào FSRS'}</span>
        </button>
      </div>
    </section>
  );
}
