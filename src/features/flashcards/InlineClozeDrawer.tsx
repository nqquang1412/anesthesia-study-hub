import { Check, Layers, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  ashApi,
  type FlashcardDeckRecord,
  type FlashcardRecord,
  type FlashcardSourceKind,
} from '../../lib/tauriApi';
import {
  hasValidClozeMarkup,
  parseClozeSegments,
  wrapSelectionAsCloze,
} from './cloze';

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
}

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

export function InlineClozeDrawer({
  seed,
  compact = false,
  onClose,
  onSaved,
}: InlineClozeDrawerProps) {
  const unmountedRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);

  const [decks, setDecks] = useState<FlashcardDeckRecord[]>([FALLBACK_DEFAULT_DECK]);
  const [selectedDeckId, setSelectedDeckId] = useState<string>('deck-default');
  const [clozeTemplate, setClozeTemplate] = useState<string>(() => seed.quotedText.trim());
  const [extraNote, setExtraNote] = useState<string>(() => seed.extraNote?.trim() ?? '');
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedCard, setSavedCard] = useState<FlashcardRecord | null>(null);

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
  ]);
  const prevSeedKeyRef = useRef<string>(seedKey);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (prevSeedKeyRef.current === seedKey) {
      return;
    }
    prevSeedKeyRef.current = seedKey;
    setClozeTemplate(seed.quotedText.trim());
    setExtraNote(seed.extraNote?.trim() ?? '');
    setErrorMessage(null);
    setSavedCard(null);
  }, [seedKey, seed.quotedText, seed.extraNote]);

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
      setErrorMessage('Hãy bôi đen cụm từ cần che trong ô Cloze trước khi bọc.');
      return;
    }

    setClozeTemplate(next);
  };

  const handleSave = async () => {
    if (isSaving) {
      return;
    }
    const trimmed = clozeTemplate.trim();
    if (!hasValidClozeMarkup(trimmed)) {
      setErrorMessage('Cần ít nhất một chỗ trống hợp lệ dạng {{c1::đáp án}}.');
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
        cardType: 'cloze',
        front: '',
        back: '',
        clozeTemplate: trimmed,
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

  const segments = parseClozeSegments(clozeTemplate);
  const selectedDeck = decks.find((d) => d.id === selectedDeckId) ?? decks[0];
  const headerContext =
    seed.pageIndex !== null && seed.pageIndex !== undefined
      ? `Tạo thẻ Cloze · trang ${seed.pageIndex + 1}`
      : seed.sourceQuestionExternalId
        ? `Tạo thẻ Cloze · ${seed.sourceQuestionExternalId}`
        : 'Tạo thẻ Cloze tại chỗ';

  return (
    <section
      className="inline-cloze-drawer"
      aria-label="Khung tạo thẻ Cloze nhanh"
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
          <button
            type="button"
            onClick={handleWrapSelection}
            className="ghost-btn min-h-12 md:h-8 md:min-h-8"
          >
            <span>Bọc {'{{c1::...}}'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng khung tạo thẻ Cloze"
            className="ghost-btn min-h-12 min-w-12 md:h-8 md:min-h-8 md:min-w-8 md:px-2"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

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
        onKeyDown={(e) => {
          if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) {
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          }
        }}
        aria-label="Nội dung thẻ Cloze"
        placeholder="Nhập nội dung Cloze tiếng Việt có dấu, bôi đen cụm từ và bấm Bọc {{c1::...}}"
        className="field-textarea"
      />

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

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex min-w-0 items-center gap-2 text-xs">
          <span className="shrink-0" style={{ color: 'var(--text-muted)' }}>
            Bộ thẻ
          </span>
          <select
            aria-label="Chọn bộ thẻ lưu Cloze"
            value={selectedDeckId}
            onChange={(e) => setSelectedDeckId(e.target.value)}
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
          onChange={(e) => setExtraNote(e.target.value)}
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
        <p className="m-0 text-xs" style={{ color: 'var(--danger)' }}>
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
