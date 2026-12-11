import { Camera, ImagePlus, Layers, Trash2, Upload, X } from 'lucide-react';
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
import { hasValidClozeMarkup, wrapSelectionAsCloze } from './cloze';
import { ClozeContentText, safeBuildFlashcardMediaUrl } from './SwipeableClozeStack';

export const MAX_FLASHCARD_IMAGE_BYTES = 5 * 1024 * 1024;

const IMAGE_TOO_LARGE_ERROR =
  'Ảnh vượt quá giới hạn 5 MiB. Vui lòng chọn tệp nhỏ hơn hoặc nén ảnh trước khi đính kèm.';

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
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const clozeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef<boolean>(false);
  const pressedOutsideRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);
  const modalSessionRef = useRef<number>(0);

  const defaultDeckId =
    initialDeckId ?? decks.find((d) => d.isDefault)?.id ?? decks[0]?.id ?? 'deck-default';

  const [deckId, setDeckId] = useState<string>(defaultDeckId);
  const [cardType, setCardType] = useState<FlashcardCardType>('cloze');
  const [front, setFront] = useState<string>('');
  const [back, setBack] = useState<string>('');
  const [clozeTemplate, setClozeTemplate] = useState<string>('');
  const [extraNote, setExtraNote] = useState<string>('');
  const [imageRefs, setImageRefs] = useState<FlashcardImageRef[]>([]);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isAttachingImage, setIsAttachingImage] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    modalSessionRef.current += 1;
    setIsAttachingImage(false);
    setIsSaving(false);
    if (isOpen) {
      composingRef.current = false;
      setErrorMessage(null);
      if (editingCard) {
        setDeckId(editingCard.deckId);
        setCardType(editingCard.cardType);
        setFront(editingCard.front);
        setBack(editingCard.back);
        setClozeTemplate(editingCard.clozeTemplate ?? editingCard.front);
        setExtraNote(editingCard.extraNote ?? '');
        setImageRefs(editingCard.imageRefs ?? []);
      } else {
        setDeckId(defaultDeckId);
        setCardType('cloze');
        setFront('');
        setBack('');
        setClozeTemplate('');
        setExtraNote('');
        setImageRefs([]);
      }

      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
    } else {
      composingRef.current = false;
      if (dialog.open) {
        if (typeof dialog.close === 'function') {
          dialog.close();
        } else {
          dialog.removeAttribute('open');
        }
      }
    }
  }, [isOpen, editingCard, defaultDeckId]);

  const handleAttachBytesFile = async (file: File) => {
    setErrorMessage(null);
    if (file.size > MAX_FLASHCARD_IMAGE_BYTES) {
      setErrorMessage(IMAGE_TOO_LARGE_ERROR);
      return;
    }
    const sessionId = modalSessionRef.current;
    setIsAttachingImage(true);
    try {
      const buffer = await file.arrayBuffer();
      if (unmountedRef.current || modalSessionRef.current !== sessionId) {
        return;
      }
      const bytes = new Uint8Array(buffer);
      const blob = await ashApi.flashcardImportImageBytes(bytes);
      if (unmountedRef.current || modalSessionRef.current !== sessionId) {
        return;
      }
      setImageRefs((prev) => appendUniqueImageRef(prev, blob.sha256));
    } catch (err) {
      if (!unmountedRef.current && modalSessionRef.current === sessionId) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current && modalSessionRef.current === sessionId) {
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
    void handleAttachBytesFile(imageFile);
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    e.target.value = '';
    if (!file) {
      return;
    }
    void handleAttachBytesFile(file);
  };

  const handleDesktopPicker = async () => {
    if (isAttachingImage) {
      return;
    }
    const sessionId = modalSessionRef.current;
    setErrorMessage(null);
    setIsAttachingImage(true);
    try {
      const path = await ashApi.flashcardPickImageFile();
      if (!path || unmountedRef.current || modalSessionRef.current !== sessionId) {
        return;
      }
      const blob = await ashApi.flashcardImportImagePath(path);
      if (unmountedRef.current || modalSessionRef.current !== sessionId) {
        return;
      }
      setImageRefs((prev) => appendUniqueImageRef(prev, blob.sha256));
    } catch (err) {
      if (!unmountedRef.current && modalSessionRef.current === sessionId) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current && modalSessionRef.current === sessionId) {
        setIsAttachingImage(false);
      }
    }
  };

  const handleAndroidPick = async (source: 'gallery' | 'camera') => {
    if (isAttachingImage) {
      return;
    }
    const sessionId = modalSessionRef.current;
    setErrorMessage(null);
    setIsAttachingImage(true);
    try {
      const blob =
        source === 'camera'
          ? await ashApi.flashcardCaptureImageAndroid()
          : await ashApi.flashcardPickImageAndroid();
      if (unmountedRef.current || modalSessionRef.current !== sessionId) {
        return;
      }
      setImageRefs((prev) => appendUniqueImageRef(prev, blob.sha256));
    } catch (err) {
      if (!unmountedRef.current && modalSessionRef.current === sessionId) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!unmountedRef.current && modalSessionRef.current === sessionId) {
        setIsAttachingImage(false);
      }
    }
  };

  const handleWrapSelection = () => {
    setErrorMessage(null);
    const el = clozeTextareaRef.current;
    const rawStart = el?.selectionStart ?? 0;
    const rawEnd = el?.selectionEnd ?? 0;

    if (rawEnd > rawStart) {
      setClozeTemplate(wrapSelectionAsCloze(clozeTemplate, rawStart, rawEnd));
      return;
    }
    if (!hasValidClozeMarkup(clozeTemplate) && clozeTemplate.trim().length > 0) {
      setClozeTemplate(wrapSelectionAsCloze(clozeTemplate, 0, clozeTemplate.length));
      return;
    }
    setErrorMessage('Hãy bôi đen cụm từ cần che trong ô Cloze trước khi bọc.');
  };

  const handleSave = async () => {
    if (isSaving) {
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
        sourceKind: editingCard?.sourceKind ?? 'manual',
        sourceRef: editingCard?.sourceRef ?? {},
        sourceQuestionId: editingCard?.sourceQuestionId ?? null,
        sourceHighlightId: editingCard?.sourceHighlightId ?? null,
      };

      const saved = editingCard
        ? await ashApi.flashcardUpdateCard(editingCard.id, payload)
        : await ashApi.flashcardCreateCard(payload);

      if (unmountedRef.current) {
        return;
      }
      onSaved(saved, Boolean(editingCard));
      onClose();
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

  const handleDialogKeyDown = (e: ReactKeyboardEvent<HTMLDialogElement>) => {
    if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const isAndroid = platform.toLowerCase() === 'android';

  return (
    <dialog
      ref={dialogRef}
      data-testid="flashcard-editor-dialog"
      aria-label={editingCard ? 'Chỉnh sửa thẻ ghi nhớ' : 'Tạo thẻ ghi nhớ mới'}
      className="cmd-dialog flashcard-editor"
      onCancel={(e) => {
        e.preventDefault();
        if (!composingRef.current) {
          onClose();
        }
      }}
      onMouseDown={(e) => {
        pressedOutsideRef.current = e.target === dialogRef.current;
      }}
      onClick={(e) => {
        if (pressedOutsideRef.current && e.target === dialogRef.current) {
          onClose();
        }
        pressedOutsideRef.current = false;
      }}
      onKeyDown={handleDialogKeyDown}
      onPaste={handlePaste}
    >
      <div
        className="flex items-center justify-between gap-2 border-b px-4 py-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <div className="flex items-center gap-2">
          <Layers size={16} style={{ color: 'var(--accent)' }} aria-hidden="true" />
          <h2 className="m-0 text-sm font-medium" style={{ color: 'var(--text-primary)' }}>
            {editingCard ? 'Chỉnh sửa thẻ ghi nhớ' : 'Tạo thẻ ghi nhớ mới'}
          </h2>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng hộp thoại thẻ"
          className="ghost-btn min-h-12 min-w-12 md:h-8 md:min-h-8 md:min-w-8 md:px-2"
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2" role="group" aria-label="Loại thẻ">
            <button
              type="button"
              onClick={() => {
                setCardType('cloze');
                setErrorMessage(null);
              }}
              className={`ghost-btn min-h-12 md:h-8 md:min-h-8 ${cardType === 'cloze' ? 'is-active' : ''}`}
            >
              <span>Ẩn từ (Cloze)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCardType('basic');
                setErrorMessage(null);
              }}
              className={`ghost-btn min-h-12 md:h-8 md:min-h-8 ${cardType === 'basic' ? 'is-active' : ''}`}
            >
              <span>Thẻ cơ bản</span>
            </button>
          </div>

          <label className="flex items-center gap-2 text-xs">
            <span style={{ color: 'var(--text-muted)' }}>Bộ thẻ</span>
            <select
              aria-label="Chọn bộ thẻ"
              value={deckId}
              onChange={(e) => setDeckId(e.target.value)}
              className="field-input min-h-12 w-auto max-w-[220px] py-1 md:min-h-8"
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
            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                Mặt trước
              </span>
              <textarea
                rows={3}
                aria-label="Mặt trước thẻ"
                value={front}
                onChange={(e) => {
                  setFront(e.target.value);
                  setErrorMessage(null);
                }}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
                placeholder="Nhập câu hỏi hoặc khái niệm cần nhớ..."
                className="field-textarea"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs">
              <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
                Mặt sau
              </span>
              <textarea
                rows={3}
                aria-label="Mặt sau thẻ"
                value={back}
                onChange={(e) => {
                  setBack(e.target.value);
                  setErrorMessage(null);
                }}
                onCompositionStart={() => {
                  composingRef.current = true;
                }}
                onCompositionEnd={() => {
                  composingRef.current = false;
                }}
                placeholder="Nhập đáp án hoặc giải thích..."
                className="field-textarea"
              />
            </label>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                Nội dung Cloze
              </span>
              <button
                type="button"
                onClick={handleWrapSelection}
                className="ghost-btn min-h-12 md:h-8 md:min-h-8"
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
                setClozeTemplate(e.target.value);
                setErrorMessage(null);
              }}
              onCompositionStart={() => {
                composingRef.current = true;
              }}
              onCompositionEnd={() => {
                composingRef.current = false;
              }}
              placeholder="Nhập câu cần nhớ, chọn cụm từ rồi bấm Ẩn cụm từ đã chọn"
              className="field-textarea"
            />

            {clozeTemplate.trim().length > 0 && (
              <div
                className="rounded-lg border px-3 py-2 text-xs leading-6"
                style={{
                  borderColor: 'var(--border)',
                  backgroundColor: 'var(--bg-page)',
                  color: 'var(--text-secondary)',
                }}
              >
                <ClozeContentText template={clozeTemplate} revealed={true} />
              </div>
            )}
          </div>
        )}

        <label className="flex flex-col gap-1 text-xs">
          <span className="font-medium" style={{ color: 'var(--text-secondary)' }}>
            Ghi chú bổ sung
          </span>
          <input
            type="text"
            aria-label="Ghi chú bổ sung"
            value={extraNote}
            onChange={(e) => setExtraNote(e.target.value)}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
            placeholder="Mẹo nhớ lâm sàng, chống chỉ định (tùy chọn)..."
            className="field-input min-h-12 md:min-h-8"
          />
        </label>

        <div
          className="flex flex-col gap-3 rounded-xl border p-3"
          style={{
            borderColor: 'var(--border)',
            backgroundColor: 'var(--bg-page)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
              Ảnh đính kèm (tối đa 5 MiB)
            </span>

            <div className="flex flex-wrap items-center gap-2">
              {isAndroid ? (
                <>
                  <button
                    type="button"
                    disabled={isAttachingImage}
                    onClick={() => void handleAndroidPick('gallery')}
                    className="ghost-btn min-h-12 px-3 text-xs disabled:opacity-50 md:h-8 md:min-h-8"
                  >
                    <ImagePlus size={14} aria-hidden="true" />
                    <span>Chọn từ thư viện ảnh</span>
                  </button>
                  <button
                    type="button"
                    disabled={isAttachingImage}
                    onClick={() => void handleAndroidPick('camera')}
                    className="ghost-btn min-h-12 px-3 text-xs disabled:opacity-50 md:h-8 md:min-h-8"
                  >
                    <Camera size={14} aria-hidden="true" />
                    <span>Chụp ảnh mới</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={isAttachingImage}
                  onClick={() => void handleDesktopPicker()}
                  className="ghost-btn min-h-12 px-3 text-xs disabled:opacity-50 md:h-8 md:min-h-8"
                >
                  <ImagePlus size={14} aria-hidden="true" />
                  <span>Chọn ảnh từ máy</span>
                </button>
              )}

              <label className="ghost-btn min-h-12 cursor-pointer px-3 text-xs md:h-8 md:min-h-8">
                <Upload size={14} aria-hidden="true" />
                <span>Tải tệp ảnh</span>
                <input
                  type="file"
                  accept="image/*"
                  aria-label="Chọn tệp ảnh đính kèm"
                  onChange={handleFileInputChange}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          {imageRefs.length > 0 && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {imageRefs.map((ref) => {
                const mediaUrl = safeBuildFlashcardMediaUrl(ref.sha256);
                return (
                  <div
                    key={ref.sha256}
                    className="flex flex-col gap-1.5 rounded-lg border p-2"
                    style={{
                      borderColor: 'var(--border)',
                      backgroundColor: 'var(--bg-card)',
                    }}
                  >
                    {mediaUrl ? (
                      <img
                        src={mediaUrl}
                        alt={ref.caption ?? 'Ảnh đính kèm thẻ ghi nhớ'}
                        className="h-24 w-full rounded object-contain"
                      />
                    ) : (
                      <div
                        className="flex h-24 items-center justify-center text-xs"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        Mã ảnh không hợp lệ
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setImageRefs((prev) => prev.filter((item) => item.sha256 !== ref.sha256))
                      }
                      className="ghost-btn min-h-12 justify-center text-xs md:h-7 md:min-h-7"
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
          <p
            role="alert"
            className="m-0 rounded-lg border px-3 py-2 text-xs"
            style={{
              borderColor: 'var(--danger)',
              backgroundColor: 'var(--danger-soft)',
              color: 'var(--danger)',
            }}
          >
            {errorMessage}
          </p>
        )}
      </div>

      <div
        className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-3"
        style={{ borderColor: 'var(--border)' }}
      >
        <button type="button" onClick={onClose} className="ghost-btn min-h-12 px-4 md:h-9 md:min-h-9">
          <span>Hủy</span>
        </button>
        <button
          type="button"
          disabled={isSaving || isAttachingImage}
          onClick={() => void handleSave()}
          className="primary-btn min-h-12 px-4 disabled:opacity-50 md:h-9 md:min-h-9"
        >
          <span>{isSaving ? 'Đang lưu...' : 'Lưu thẻ'}</span>
        </button>
      </div>
    </dialog>
  );
}
