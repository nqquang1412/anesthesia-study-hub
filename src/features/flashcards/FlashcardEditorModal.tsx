import { Camera, ImagePlus, Layers, Trash2, X } from 'lucide-react';
import {
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  ashApi,
  type FlashcardCardType,
  type FlashcardDeckRecord,
  type FlashcardImageRef,
  type FlashcardRecord,
} from '../../lib/tauriApi';
import { useDraftDismiss } from '../../components/ConfirmDialog';
import { useModal } from '../../lib/useModal';
import { createStoreWriter, StoreChangedError } from '../../lib/storeGeneration';
import { hasValidClozeMarkup, wrapSelectionAsCloze } from './cloze';
import { ClozeContentText, safeBuildFlashcardMediaUrl } from './SwipeableClozeStack';
import { FLASHCARD_IMAGE_TOO_LARGE_VI, formatActionErrorVi } from '../../lib/restoreErrors';
import { Radio, RadioGroup } from '../../components/RadioGroup';
import './clozeReview.css';

export const MAX_FLASHCARD_IMAGE_BYTES = 5 * 1024 * 1024;

export interface FlashcardEditorModalProps {
  isOpen: boolean;
  decks: FlashcardDeckRecord[];
  initialDeckId?: string | null;
  editingCard?: FlashcardRecord | null;
  platform?: string;
  onClose: () => void;
  onSaved: (card: FlashcardRecord, isEdit: boolean) => void;
}

function appendUniqueImageRef(
  prev: FlashcardImageRef[],
  sha256: string,
): FlashcardImageRef[] {
  if (prev.some((item) => item.sha256 === sha256)) {
    return prev;
  }
  return [...prev, { sha256, caption: null }];
}

function extractImageFileFromClipboard(e: ClipboardEvent<HTMLElement>): File | null {
  const files = e.clipboardData?.files;
  if (files && files.length > 0) {
    for (let i = 0; i < files.length; i += 1) {
      const f = files[i];
      if (!f.type || f.type.startsWith('image/')) {
        return f;
      }
    }
  }
  const items = e.clipboardData?.items;
  if (items && items.length > 0) {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file' && (!item.type || item.type.startsWith('image/'))) {
        const f = item.getAsFile();
        if (f) {
          return f;
        }
      }
    }
  }
  return null;
}

export function FlashcardEditorModal({
  isOpen,
  decks,
  initialDeckId = null,
  editingCard = null,
  platform = 'windows',
  onClose,
  onSaved,
}: FlashcardEditorModalProps) {
  const dialogRef = useModal(isOpen);
  const fallbackRef = useRef<HTMLInputElement>(null);
  const picking = useRef(false);
  const [fallback, setFallback] = useState(false);
  const [imageNotice, setImageNotice] = useState('');
  const clozeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef<boolean>(false);
  const pressedOutsideRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);
  const [writeStore] = useState(createStoreWriter);
  const modalSessionRef = useRef<number>(0);
  const saveRef = useRef<{ edited: boolean } | null>(null);

  const defaultDeckId =
    initialDeckId ?? decks.find((d) => d.isDefault)?.id ?? decks[0]?.id ?? 'deck-default';
  const initialCloze = editingCard?.clozeTemplate ?? editingCard?.front ?? '';

  const [savedCard, setSavedCard] = useState<FlashcardRecord | null>(null);
  const [deckId, setDeckId] = useState<string>(defaultDeckId);
  const [cardType, setCardType] = useState<FlashcardCardType>('cloze');
  const [front, setFront] = useState<string>('');
  const [back, setBack] = useState<string>('');
  const [clozeTemplate, setClozeTemplate] = useState<string>('');
  const [extraNote, setExtraNote] = useState<string>('');
  const [imageRefs, setImageRefs] = useState<FlashcardImageRef[]>([]);
  const imageRefsRef = useRef<FlashcardImageRef[]>([]);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isAttachingImage, setIsAttachingImage] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const updateImageRefs = (
    next: FlashcardImageRef[] | ((prev: FlashcardImageRef[]) => FlashcardImageRef[]),
  ) => {
    const resolved = typeof next === 'function' ? next(imageRefsRef.current) : next;
    imageRefsRef.current = resolved;
    setImageRefs(resolved);
  };

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  useEffect(() => {
    modalSessionRef.current += 1;
    saveRef.current = null;
    picking.current = false;
    setSavedCard(null);
    setFallback(false);
    setImageNotice('');
    setIsAttachingImage(false);
    setIsSaving(false);
    if (isOpen) {
      composingRef.current = false;
      setErrorMessage(null);
      setClozeTemplate(initialCloze);
      if (editingCard) {
        setDeckId(editingCard.deckId);
        setCardType(editingCard.cardType);
        setFront(editingCard.front);
        setBack(editingCard.back);
        setExtraNote(editingCard.extraNote ?? '');
        updateImageRefs(editingCard.imageRefs ?? []);
      } else {
        setDeckId(defaultDeckId);
        setCardType('cloze');
        setFront('');
        setBack('');
        setExtraNote('');
        updateImageRefs([]);
      }

    }
  }, [isOpen, editingCard, defaultDeckId, initialCloze]);

  useEffect(() => {
    const input = fallbackRef.current;
    if (!input || !isOpen) return;
    const cancel = (event: Event) => {
      event.stopPropagation();
      setImageNotice('Đã hủy chọn ảnh.');
    };
    input.addEventListener('cancel', cancel);
    return () => input.removeEventListener('cancel', cancel);
  }, [isOpen]);

  const attachImage = async (source: File | 'desktop' | 'gallery' | 'camera') => {
    if (!isOpen || picking.current || isSaving) return;
    const sessionId = modalSessionRef.current;
    const current = () => !unmountedRef.current && modalSessionRef.current === sessionId;
    picking.current = true;
    setErrorMessage(null);
    setImageNotice('');
    setIsAttachingImage(true);
    try {
      let blob;
      if (source === 'desktop') {
        const path = await ashApi.flashcardPickImageFile();
        if (!current()) return;
        if (!path) {
          setImageNotice('Đã hủy chọn ảnh.');
          return;
        }
        blob = await writeStore(() => ashApi.flashcardImportImagePath(path));
      } else if (source === 'gallery' || source === 'camera') {
        blob = await writeStore(() => source === 'camera'
          ? ashApi.flashcardCaptureImageAndroid() : ashApi.flashcardPickImageAndroid());
      } else {
        if (source.size > MAX_FLASHCARD_IMAGE_BYTES) throw new Error(FLASHCARD_IMAGE_TOO_LARGE_VI);
        const bytes = new Uint8Array(await source.arrayBuffer());
        if (!current()) return;
        blob = await writeStore(() => ashApi.flashcardImportImageBytes(bytes));
      }
      if (!current()) return;
      const alreadyAttached = imageRefsRef.current.some(item => item.sha256 === blob.sha256);
      updateImageRefs(appendUniqueImageRef(imageRefsRef.current, blob.sha256));
      setImageNotice(alreadyAttached ? 'Ảnh đã có trong thẻ.' : 'Đã đính kèm ảnh.');
    } catch (err) {
      if (!current()) return;
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof StoreChangedError) {
        setErrorMessage(message);
      } else if (/cancel|hủy|huỷ/i.test(message)) {
        setImageNotice('Đã hủy chọn ảnh.');
      } else if (source === 'desktop' || source === 'gallery') {
        setFallback(true);
        setErrorMessage('Không thể chọn ảnh. Hãy thử chọn tệp ảnh từ thiết bị.');
      } else {
        setErrorMessage(formatActionErrorVi(err, 'Chưa thêm được ảnh. Hãy thử lại hoặc chọn ảnh khác.'));
      }
    } finally {
      if (current()) {
        picking.current = false;
        setIsAttachingImage(false);
      }
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLDialogElement>) => {
    const imageFile = extractImageFileFromClipboard(e);
    if (!imageFile) {
      return;
    }
    e.preventDefault();
    void attachImage(imageFile);
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) {
      return;
    }
    void attachImage(file);
  };

  const currentCard = savedCard ?? editingCard;
  const markEdited = () => {
    if (saveRef.current) saveRef.current.edited = true;
  };

  const handleWrapSelection = () => {
    setErrorMessage(null);
    const el = clozeTextareaRef.current;
    const rawStart = el?.selectionStart ?? 0;
    const rawEnd = el?.selectionEnd ?? 0;

    if (rawEnd > rawStart) {
      markEdited();
      setClozeTemplate(wrapSelectionAsCloze(clozeTemplate, rawStart, rawEnd));
      return;
    }
    if (!hasValidClozeMarkup(clozeTemplate) && clozeTemplate.trim().length > 0) {
      markEdited();
      setClozeTemplate(wrapSelectionAsCloze(clozeTemplate, 0, clozeTemplate.length));
      return;
    }
    setErrorMessage('Hãy bôi đen cụm từ cần che trong ô Cloze trước khi bọc.');
  };

  const handleSave = async () => {
    if (saveRef.current || isSaving || picking.current) {
      return;
    }
    setErrorMessage(null);

    if (cardType === 'cloze') {
      const trimmedCloze = clozeTemplate.trim();
      if (!hasValidClozeMarkup(trimmedCloze)) {
        setErrorMessage('Cần ít nhất một chỗ trống hợp lệ dạng {{c1::đáp án}}.');
        return;
      }
    } else {
      if (front.trim().length === 0 || back.trim().length === 0) {
        setErrorMessage('Vui lòng nhập đầy đủ mặt trước và mặt sau cho thẻ cơ bản.');
        return;
      }
    }

    const targetCard = currentCard;
    const save = { edited: false };
    saveRef.current = save;
    setIsSaving(true);
    try {
      const payload = {
        deckId: deckId || null,
        cardType,
        front: cardType === 'basic' ? front.trim() : '',
        back: cardType === 'basic' ? back.trim() : '',
        clozeTemplate: cardType === 'cloze' ? clozeTemplate.trim() : null,
        extraNote: extraNote.trim() || null,
        imageRefs,
        sourceKind: targetCard?.sourceKind ?? 'manual',
        sourceRef: targetCard?.sourceRef ?? {},
        sourceQuestionId: targetCard?.sourceQuestionId ?? null,
        sourceHighlightId: targetCard?.sourceHighlightId ?? null,
      };

      const saved = await writeStore(() => targetCard
        ? ashApi.flashcardUpdateCard(targetCard.id, payload)
        : ashApi.flashcardCreateCard(payload));

      if (unmountedRef.current) {
        return;
      }
      onSaved(saved, Boolean(targetCard));
      if (saveRef.current === save) {
        // Nếu đang gõ tiếp khi tạo hoặc sửa, giữ khung mở để lần lưu sau sửa đúng thẻ vừa tạo.
        if (save.edited) {
          setSavedCard(saved);
        } else {
          onClose();
        }
      }
    } catch (err) {
      if (!unmountedRef.current && saveRef.current === save) {
        setErrorMessage(formatActionErrorVi(err, 'Chưa lưu được thẻ. Hãy thử lại.'));
      }
    } finally {
      if (!unmountedRef.current && saveRef.current === save) {
        saveRef.current = null;
        setIsSaving(false);
      }
    }
  };

  const dirty = deckId !== (currentCard?.deckId ?? defaultDeckId) ||
    cardType !== (currentCard?.cardType ?? 'cloze') ||
    front !== (currentCard?.front ?? '') || back !== (currentCard?.back ?? '') ||
    clozeTemplate !== (currentCard?.clozeTemplate ?? initialCloze) ||
    extraNote !== (currentCard?.extraNote ?? '') ||
    JSON.stringify(imageRefs) !== JSON.stringify(currentCard?.imageRefs ?? []);
  const dismiss = useDraftDismiss(dirty, onClose, isSaving || isAttachingImage);

  const handleDialogKeyDown = (e: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) {
      if (e.key === 'Escape') e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      if (!e.repeat && !(e.target as Element).closest('input, textarea, select, [contenteditable]')) dismiss();
    }
  };

  const isAndroid = platform.toLowerCase() === 'android';

  return (
    <dialog
      ref={dialogRef}
      data-testid="flashcard-editor-dialog"
      aria-label={currentCard ? 'Chỉnh sửa thẻ ghi nhớ' : 'Tạo thẻ ghi nhớ mới'}
      className="cmd-dialog flashcard-editor"
      onCancel={(e) => {
        e.preventDefault();
        if (!composingRef.current) {
          dismiss();
        }
      }}
      onMouseDown={(e) => {
        pressedOutsideRef.current = e.target === dialogRef.current;
      }}
      onClick={(e) => {
        if (pressedOutsideRef.current && e.target === dialogRef.current) {
          dismiss();
        }
        pressedOutsideRef.current = false;
      }}
      onKeyDown={handleDialogKeyDown}
      onPaste={handlePaste}
      onCompositionStart={() => {
        composingRef.current = true;
        markEdited();
      }}
      onCompositionEnd={() => { composingRef.current = false; }}
      onBlur={() => { composingRef.current = false; }}
    >
      <div className="flashcard-editor-head fc-border flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Layers size={16} className="fc-icon-accent" aria-hidden="true" />
          <h2 className="fc-text-primary m-0 text-title font-semibold">
            {currentCard ? 'Chỉnh sửa thẻ ghi nhớ' : 'Tạo thẻ ghi nhớ mới'}
          </h2>
        </div>

        <button
          type="button"
          onClick={dismiss}
          aria-label="Đóng hộp thoại thẻ"
          className="ash-btn min-h-touch min-w-12 shrink-0"
          data-variant="ghost"
          data-size="icon"
          data-initial-focus
        >
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <RadioGroup className="ash-seg-group fc-seg-wrap" aria-label="Loại thẻ">
            <Radio
              onClick={() => {
                markEdited();
                setCardType('cloze');
                setErrorMessage(null);
              }}
              checked={cardType === 'cloze'}
              className="ash-seg min-h-touch"
            >
              <span>Ẩn từ (Cloze)</span>
            </Radio>
            <Radio
              onClick={() => {
                markEdited();
                setCardType('basic');
                setErrorMessage(null);
              }}
              checked={cardType === 'basic'}
              className="ash-seg min-h-touch"
            >
              <span>Thẻ cơ bản</span>
            </Radio>
          </RadioGroup>

          <label className="flex min-w-0 max-w-full flex-wrap items-center gap-2 text-label">
            <span className="fc-text-muted">Bộ thẻ</span>
            <select
              aria-label="Chọn bộ thẻ"
              value={deckId}
              onChange={(e) => {
                markEdited();
                setDeckId(e.target.value);
              }}
              className="field-input min-h-touch w-auto max-w-full py-1"
            >
              {decks.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {cardType === 'basic' ? (
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-label">
              <span className="fc-text-secondary font-medium">
                Mặt trước
              </span>
              <textarea
                rows={3}
                aria-label="Mặt trước thẻ"
                value={front}
                onChange={(e) => {
                  markEdited();
                  setFront(e.target.value);
                  setErrorMessage(null);
                }}
                placeholder="Nhập câu hỏi hoặc khái niệm cần nhớ..."
                className="field-textarea"
              />
            </label>

            <label className="flex flex-col gap-1 text-label">
              <span className="fc-text-secondary font-medium">
                Mặt sau
              </span>
              <textarea
                rows={3}
                aria-label="Mặt sau thẻ"
                value={back}
                onChange={(e) => {
                  markEdited();
                  setBack(e.target.value);
                  setErrorMessage(null);
                }}
                placeholder="Nhập đáp án hoặc giải thích..."
                className="field-textarea"
              />
            </label>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="fc-text-secondary text-label font-medium">
                Nội dung Cloze
              </span>
              <button
                type="button"
                onClick={handleWrapSelection}
                className="ash-btn min-h-touch shrink-0"
                data-variant="secondary"
                data-size="sm"
              >
                <span>Ẩn cụm từ đã chọn</span>
              </button>
            </div>

            <textarea
              ref={clozeTextareaRef}
              rows={3}
              aria-label="Nội dung Cloze"
              value={clozeTemplate}
              onChange={(e) => {
                markEdited();
                setClozeTemplate(e.target.value);
                setErrorMessage(null);
              }}
              placeholder="Nhập câu cần nhớ, chọn cụm từ rồi bấm Ẩn cụm từ đã chọn"
              className="field-textarea"
            />

            {clozeTemplate.trim().length > 0 && (
              <div className="fc-page-preview rounded-lg border px-3 py-2 text-label leading-6">
                <ClozeContentText template={clozeTemplate} revealed={true} />
              </div>
            )}
          </div>
        )}

        <label className="flex flex-col gap-1 text-label">
          <span className="fc-text-secondary font-medium">
            Ghi chú bổ sung
          </span>
          <input
            type="text"
            aria-label="Ghi chú bổ sung"
            value={extraNote}
            onChange={(e) => {
              markEdited();
              setExtraNote(e.target.value);
            }}
            placeholder="Mẹo nhớ lâm sàng, chống chỉ định (tùy chọn)..."
            className="field-input min-h-touch"
          />
        </label>

        <div className="fc-page-box flex flex-col gap-3 rounded-xl border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="fc-text-secondary text-label font-medium">
              Ảnh đính kèm (tối đa 5 MiB)
            </span>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="ash-btn min-h-touch"
                data-variant="secondary"
                data-size="sm"
                disabled={isAttachingImage || isSaving}
                onClick={() => {
                  if (fallback) fallbackRef.current?.click();
                  else void attachImage(isAndroid ? 'gallery' : 'desktop');
                }}
              >
                <ImagePlus size={20} aria-hidden="true" />
                <span>{fallback ? 'Chọn tệp ảnh' : isAndroid ? 'Chọn từ thư viện ảnh' : 'Chọn ảnh từ máy'}</span>
              </button>
              <input
                ref={fallbackRef}
                type="file"
                accept="image/*"
                hidden
                aria-label="Chọn tệp ảnh đính kèm"
                onChange={handleFileInputChange}
              />
              {isAndroid && (
                <button
                  type="button"
                  className="ash-btn min-h-touch"
                  data-variant="secondary"
                  data-size="sm"
                  disabled={isAttachingImage || isSaving}
                  onClick={() => void attachImage('camera')}
                >
                  <Camera size={20} aria-hidden="true" />
                  <span>Chụp ảnh mới</span>
                </button>
              )}
            </div>
          </div>

          <span role="status" aria-busy={isAttachingImage} className="text-body">
            {isAttachingImage ? 'Đang thêm ảnh…' : imageNotice || 'Bạn cũng có thể dán ảnh vào thẻ.'}
          </span>
          {isAndroid && fallback && (
            <p
              data-testid="android-file-fallback-warning"
              className="fc-text-muted m-0 text-label"
            >
              Lưu ý trên Android: chế độ Chọn tệp ảnh dự phòng sẽ đóng thẻ chưa lưu mà không báo lại nếu hệ thống xoay hoặc tải lại màn hình trong lúc chọn tệp.
            </p>
          )}
          {imageRefs.length > 0 && (
            <div className="fc-media-grid">
              {imageRefs.map((ref, index) => {
                const mediaUrl = safeBuildFlashcardMediaUrl(ref.sha256);
                return (
                  <div
                    key={ref.sha256}
                    className="fc-card-surface flex flex-col gap-1.5 rounded-lg border p-2"
                  >
                    {mediaUrl ? (
                      <img
                        src={mediaUrl}
                        alt={ref.caption ?? 'Ảnh đính kèm thẻ ghi nhớ'}
                        className="h-24 w-full rounded object-contain"
                      />
                    ) : (
                      <div className="fc-text-muted flex h-24 items-center justify-center text-label">
                        Mã ảnh không hợp lệ
                      </div>
                    )}
                    <button
                      type="button"
                      aria-label={'Xóa ảnh ' + (index + 1)}
                      onClick={() => {
                        markEdited();
                        setImageNotice('Đã gỡ ảnh khỏi thẻ.');
                        updateImageRefs(prev => prev.filter(item => item.sha256 !== ref.sha256));
                      }}
                      className="ash-btn min-h-touch justify-center"
                      data-variant="ghost"
                      data-size="sm"
                    >
                      <Trash2 size={12} aria-hidden="true" />
                      <span>Xóa ảnh</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {errorMessage && (
          <p role="alert" className="fc-alert m-0 rounded-lg border px-3 py-2 text-label">
            {errorMessage}
          </p>
        )}
      </div>

      <div className="flashcard-editor-foot fc-border flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-4 py-3">
        <button
          type="button"
          onClick={dismiss}
          className="ash-btn min-h-touch"
          data-variant="ghost"
        >
          <span>Hủy</span>
        </button>
        <button
          type="button"
          disabled={isSaving || isAttachingImage}
          onClick={() => void handleSave()}
          className="ash-btn min-h-touch"
          data-variant="primary"
        >
          <span>{isSaving ? 'Đang lưu...' : 'Lưu thẻ'}</span>
        </button>
      </div>
    </dialog>
  );
}
