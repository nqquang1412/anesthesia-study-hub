import { BookOpen, ChevronDown, Columns2, ExternalLink, Layers } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { FlashcardRecord, MatchedTermSpan } from '../../lib/tauriApi';
import { parseClozeSegments } from '../flashcards/cloze';
import { ClinicalText } from './ClinicalText';
import {
  formatOptionLetter,
  safeBuildSvgUrl,
  splitCitationSources,
  splitDiscrepancyNote,
} from './workbenchHelpers';

export interface ExplanationVerdict {
  isUnanswered: boolean | null;
  isCorrect: boolean | null;
  selectedLetter: string | null;
  correctLetter: string | null;
}

export interface ExplanationOptionItem {
  ordinal: number;
  optionLabel?: string | null;
  optionText: string;
  isCorrect: boolean | null;
  rationale: string | null;
}

export interface WorkbenchExplanationPanelProps {
  verdict: ExplanationVerdict | null;
  attendingTip: string | null;
  keyLearningPoint: string | null;
  keyLearningTermSpans: readonly MatchedTermSpan[];
  keyInfoPhrases: readonly string[];
  showCluesFlag: boolean;
  options: readonly ExplanationOptionItem[];
  pickedOrdinal: number | null;
  referenceSource: string | null;
  allowSidePopButton: boolean;
  questionKey?: number | string | null;
  tierOtherOpen?: boolean;
  tierDetailOpen?: boolean;
  onToggleTier?: (tierKey: string, tier: 'other' | 'detail', open: boolean) => void;
  linkedCards?: readonly FlashcardRecord[];
  selectedTerm: string | null;
  citationStatus: string | null;
  resolvingCitationSource: string | null;
  isResolvingCitation: boolean;
  onOpenInRightColumn: () => void;
  onOpenCreateCard?: () => void;
  onOpenLinkedCard?: (cardId: string) => void;
  onSelectTerm: (term: string) => void;
  onResolveCitation: (source: string) => void;
}

function renderCardPreview(card: FlashcardRecord) {
  if (card.cardType === 'cloze' && card.clozeTemplate) {
    return parseClozeSegments(card.clozeTemplate).map((seg, idx) =>
      seg.kind === 'blank' ? (
        <span key={idx} className="cloze-blank mx-0.5 py-0 text-[11px]">
          {seg.answer}
        </span>
      ) : (
        <span key={idx}>{seg.text}</span>
      ),
    );
  }
  return card.front;
}

interface IndexedExplanationOption {
  opt: ExplanationOptionItem;
  letter: string;
  isPicked: boolean;
  isRight: boolean;
}

export function WorkbenchExplanationPanel({
  verdict,
  attendingTip,
  keyLearningPoint,
  keyLearningTermSpans,
  keyInfoPhrases,
  showCluesFlag,
  options,
  pickedOrdinal,
  referenceSource,
  allowSidePopButton,
  questionKey,
  tierOtherOpen,
  tierDetailOpen,
  onToggleTier,
  linkedCards = [],
  selectedTerm,
  citationStatus,
  resolvingCitationSource,
  isResolvingCitation,
  onOpenInRightColumn,
  onOpenCreateCard,
  onOpenLinkedCard,
  onSelectTerm,
  onResolveCitation,
}: WorkbenchExplanationPanelProps) {
  const [showLinkedCards, setShowLinkedCards] = useState(false);

  useEffect(() => {
    setShowLinkedCards(false);
  }, [questionKey]);

  useEffect(() => {
    if (linkedCards.length === 0) {
      setShowLinkedCards(false);
    }
  }, [linkedCards.length]);

  const splitPoint = keyLearningPoint
    ? splitDiscrepancyNote(keyLearningPoint, keyLearningTermSpans)
    : null;
  const citationSources = referenceSource ? splitCitationSources(referenceSource) : [];
  const emphasizedCreate = verdict?.isCorrect === false;
  const tierKey = String(questionKey ?? 'none');

  const indexedOptions: IndexedExplanationOption[] = options.map((opt, idx) => ({
    opt,
    letter: formatOptionLetter(opt, idx),
    isPicked: pickedOrdinal === opt.ordinal,
    isRight: opt.isCorrect === true,
  }));
  const matchedPrimary = indexedOptions.filter((item) => item.isRight || item.isPicked);
  const primaryOptions = matchedPrimary.length > 0 ? matchedPrimary : indexedOptions;
  const otherOptions =
    matchedPrimary.length > 0
      ? indexedOptions.filter((item) => !item.isRight && !item.isPicked)
      : [];
  const otherLetters = otherOptions.map((item) => item.letter).join(', ');

  const hasAttendingTip = Boolean(attendingTip?.trim());
  const hasPrimaryRationale = primaryOptions.some((item) => Boolean(item.opt.rationale?.trim()));
  const hasTier1Summary = hasAttendingTip || hasPrimaryRationale;
  const hasDetailText = Boolean(splitPoint?.mainText?.trim());
  const otherDefaultOpen = tierOtherOpen ?? false;
  const detailDefaultOpen = tierDetailOpen ?? !hasTier1Summary;
  const otherRef = useRef<HTMLDetailsElement | null>(null);
  const detailRef = useRef<HTMLDetailsElement | null>(null);

  useLayoutEffect(() => {
    // Khôi phục trạng thái phương án nhiễu khi remount cùng câu và tự reset khi đổi câu.
    if (otherRef.current && otherRef.current.open !== otherDefaultOpen) {
      otherRef.current.open = otherDefaultOpen;
    }
  }, [tierKey, otherOptions.length, otherDefaultOpen]);

  useLayoutEffect(() => {
    // Khôi phục hoặc tự mở Giải thích chi tiết khi remount cùng câu (chuyển tab / xoay tablet).
    if (detailRef.current && detailRef.current.open !== detailDefaultOpen) {
      detailRef.current.open = detailDefaultOpen;
    }
  }, [tierKey, hasDetailText, detailDefaultOpen]);

  const renderOptionCard = ({ opt, letter, isPicked, isRight }: IndexedExplanationOption) => {
    const cardCls = isRight ? 'is-correct' : isPicked ? 'is-picked-wrong' : '';
    const hasRationale = Boolean(opt.rationale?.trim());
    return (
      <div key={opt.ordinal} className={`rationale-card ${cardCls}`}>
        <div
          className={`rationale-heading${hasRationale ? ' is-compact' : ''}`}
          title={hasRationale ? opt.optionText : undefined}
        >
          <span className="option-badge">{letter}</span>
          {!hasRationale && (
            <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
              {opt.optionText}
            </span>
          )}
          <span
            className="rationale-verdict"
            style={{
              color: isRight ? 'var(--ok)' : isPicked ? 'var(--danger)' : 'var(--text-muted)',
            }}
          >
            {isRight ? 'Đáp án đúng' : isPicked ? 'Bạn chọn · Sai' : 'Sai'}
          </span>
        </div>
        {hasRationale && (
          <p className="rationale-copy reading-copy" style={{ color: 'var(--text-secondary)' }}>
            {opt.rationale}
          </p>
        )}
      </div>
    );
  };

  const hasHeaderActions = Boolean(onOpenCreateCard || linkedCards.length > 0 || allowSidePopButton);

  return (
    <div className="explain-pane ash-paper-surface">
      <div className="explain-header-row">
        {verdict ? (
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-block h-2 w-2 rounded-full"
              style={{
                backgroundColor: verdict.isCorrect ? 'var(--ok)' : 'var(--danger)',
              }}
              aria-hidden="true"
            />
            <span
              className="text-sm font-semibold"
              style={{
                color: verdict.isCorrect ? 'var(--ok)' : 'var(--danger)',
              }}
            >
              {verdict.isUnanswered
                ? 'Chưa trả lời'
                : verdict.isCorrect
                  ? 'Đáp án đúng'
                  : 'Đáp án chưa chính xác'}
            </span>
            {!verdict.isCorrect && verdict.correctLetter && (
              <span className="font-mono text-xs" style={{ color: 'var(--text-muted)' }}>
                {verdict.selectedLetter
                  ? `Bạn chọn ${verdict.selectedLetter} · Đúng: ${verdict.correctLetter}`
                  : `Đáp án đúng: ${verdict.correctLetter}`}
              </span>
            )}
          </div>
        ) : (
          <span className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Giải thích câu hỏi
          </span>
        )}

        {hasHeaderActions && (
          <div className="explain-header-actions">
            {onOpenCreateCard && (
              <button
                type="button"
                data-testid="explain-create-card-btn"
                onClick={onOpenCreateCard}
                className={`${emphasizedCreate ? 'primary-btn' : 'secondary-btn'} min-h-12 px-3 text-xs md:h-8 md:min-h-8`}
              >
                <Layers size={14} aria-hidden="true" />
                <span>{emphasizedCreate ? 'Tạo thẻ ghi nhớ' : 'Tạo thẻ'}</span>
              </button>
            )}
            {linkedCards.length > 0 && (
              <button
                type="button"
                data-testid="explain-linked-cards-toggle"
                aria-expanded={showLinkedCards}
                onClick={() => setShowLinkedCards((prev) => !prev)}
                className={`ghost-btn min-h-12 px-3 text-xs md:h-8 md:min-h-8 ${showLinkedCards ? 'is-active' : ''}`}
              >
                <Layers size={13} aria-hidden="true" />
                <span className="font-mono tabular-nums">Đã có {linkedCards.length} thẻ</span>
              </button>
            )}
            {allowSidePopButton && (
              <button
                type="button"
                onClick={onOpenInRightColumn}
                className="ghost-btn min-h-12 px-2.5 text-xs md:h-8 md:min-h-8"
              >
                <Columns2 size={13} aria-hidden="true" />
                <span>Mở ở cột phải</span>
              </button>
            )}
          </div>
        )}
      </div>

      {showLinkedCards && linkedCards.length > 0 && (
        <div
          data-testid="explain-linked-cards-list"
          className="flex max-h-56 flex-col gap-2 overflow-y-auto rounded-lg border p-2.5"
          style={{
            borderColor: 'var(--border-strong)',
            backgroundColor: 'var(--bg-page)',
          }}
        >
          {linkedCards.map((card) => (
            <div
              key={card.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2"
              style={{
                borderColor: 'var(--border)',
                backgroundColor: 'var(--bg-card)',
              }}
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  <span
                    className="rounded px-1.5 py-0.5 font-medium"
                    style={{ backgroundColor: 'var(--bg-recessed)', color: 'var(--text-secondary)' }}
                  >
                    {card.cardType === 'cloze' ? 'Cloze' : 'Cơ bản'}
                  </span>
                  <span className="truncate">{card.deckName}</span>
                </div>
                <p className="reading-copy m-0 mt-1 line-clamp-2 text-xs" style={{ color: 'var(--text-primary)' }}>
                  {renderCardPreview(card)}
                </p>
              </div>
              {onOpenLinkedCard && (
                <button
                  type="button"
                  onClick={() => onOpenLinkedCard(card.id)}
                  className="ghost-btn min-h-12 shrink-0 px-2.5 text-xs md:h-8 md:min-h-8"
                >
                  <ExternalLink size={12} aria-hidden="true" />
                  <span>Mở thẻ</span>
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {hasAttendingTip && (
        <div className="explain-takeaway">
          <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
            Điểm lâm sàng cốt lõi
          </span>
          <div className="reading-copy text-xs leading-5" style={{ color: 'var(--text-primary)' }}>
            {attendingTip}
          </div>
        </div>
      )}

      {splitPoint?.discrepancyText && (
        <div className="explain-discrepancy">
          <span className="font-semibold" style={{ color: 'var(--warn)' }}>
            Lệch nguồn:{' '}
          </span>
          <ClinicalText
            text={splitPoint.discrepancyText}
            keyInfoPhrases={keyInfoPhrases}
            showClues={showCluesFlag}
            termSpans={splitPoint.discrepancySpans}
            selectedTerm={selectedTerm}
            onSelectTerm={onSelectTerm}
          />
        </div>
      )}

      {primaryOptions.length > 0 && (
        <div className="flex flex-col gap-2" data-testid="explain-primary-options">
          {primaryOptions.map(renderOptionCard)}
        </div>
      )}

      {otherOptions.length > 0 && (
        <details
          key={`other-${tierKey}`}
          ref={otherRef}
          data-tier-key={tierKey}
          data-testid="explain-other-options"
          className="explain-tier-details"
          onToggle={(event) => {
            if (event.currentTarget.dataset.tierKey === tierKey) {
              onToggleTier?.(tierKey, 'other', event.currentTarget.open);
            }
          }}
        >
          <summary className="explain-tier-summary">
            <span>Xem {otherOptions.length} phương án sai còn lại ({otherLetters})</span>
            <ChevronDown size={15} className="explain-tier-chevron shrink-0" aria-hidden="true" />
          </summary>
          <div className="explain-tier-body flex flex-col gap-2">
            {otherOptions.map(renderOptionCard)}
          </div>
        </details>
      )}

      {hasDetailText && splitPoint && (
        <details
          key={`detail-${tierKey}`}
          ref={detailRef}
          data-tier-key={tierKey}
          data-testid="explain-detail-toggle"
          className="explain-tier-details"
          onToggle={(event) => {
            if (event.currentTarget.dataset.tierKey === tierKey) {
              onToggleTier?.(tierKey, 'detail', event.currentTarget.open);
            }
          }}
        >
          <summary className="explain-tier-summary">
            <span>Giải thích chi tiết{splitPoint.discrepancyText ? ' · Có lệch nguồn' : ''}</span>
            <ChevronDown size={15} className="explain-tier-chevron shrink-0" aria-hidden="true" />
          </summary>
          <div className="explain-tier-body">
            <p className="reading-copy m-0 text-sm leading-6" style={{ color: 'var(--text-primary)' }}>
              <ClinicalText
                text={splitPoint.mainText}
                keyInfoPhrases={keyInfoPhrases}
                showClues={showCluesFlag}
                termSpans={splitPoint.mainSpans}
                selectedTerm={selectedTerm}
                onSelectTerm={onSelectTerm}
              />
            </p>
          </div>
        </details>
      )}

      {(citationSources.length > 0 || citationStatus) && (
        <div className="flex flex-col gap-1.5 pt-1">
          {citationSources.length > 1 && (
            <span className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
              Nguồn tham khảo ({citationSources.length})
            </span>
          )}
          {citationSources.map((src, idx) => {
            const isRowResolving = resolvingCitationSource === src;
            return (
              <button
                key={`${idx}:${src}`}
                type="button"
                data-testid="workbench-citation-btn"
                disabled={isResolvingCitation && !isRowResolving}
                aria-disabled={isRowResolving || undefined}
                aria-busy={isRowResolving || undefined}
                onClick={event => {
                  if (isResolvingCitation) return;
                  // Giữ focus trên nguồn khi IPC đang chạy để hộp PDF có đúng điểm quay về.
                  event.currentTarget.focus();
                  onResolveCitation(src);
                }}
                className="citation-card-btn disabled:opacity-50"
              >
                <BookOpen size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 break-words">
                  {isRowResolving ? 'Đang định vị PDF...' : src}
                </span>
              </button>
            );
          })}
          {citationStatus && (
            <p className="m-0 text-xs" style={{ color: 'var(--warn)' }}>
              {citationStatus}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export interface SvgMediaItem {
  ordinal: number;
  assetSha256: string;
  width: number;
  height: number;
  caption: string;
}

export function WorkbenchSvgMediaList({
  mediaList,
  externalId,
}: {
  mediaList: readonly SvgMediaItem[];
  externalId: string;
}) {
  if (mediaList.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-col gap-3">
      {mediaList.map((media) => {
        const built = safeBuildSvgUrl(media.assetSha256);
        return (
          <figure
            key={`${media.ordinal}:${media.assetSha256}`}
            className="m-0 flex flex-col gap-2 rounded-xl border p-3"
            style={{
              borderColor: 'var(--border)',
              backgroundColor: 'var(--bg-card)',
            }}
          >
            {built.url ? (
              <img
                src={built.url}
                alt={media.caption || `Hình minh họa ${externalId}`}
                width={media.width}
                height={media.height}
                className="mx-auto h-auto max-w-full rounded-lg border"
                style={{ borderColor: 'var(--border)' }}
              />
            ) : (
              <div
                className="rounded-lg border p-3 text-xs"
                style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}
              >
                {built.error}
              </div>
            )}
            {media.caption && (
              <figcaption className="text-center text-xs" style={{ color: 'var(--text-secondary)' }}>
                {media.caption}
              </figcaption>
            )}
          </figure>
        );
      })}
    </div>
  );
}
