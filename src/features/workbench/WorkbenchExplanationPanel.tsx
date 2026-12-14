import { BookOpen, Columns2 } from 'lucide-react';
import type { MatchedTermSpan } from '../../lib/tauriApi';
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
  selectedTerm: string | null;
  citationStatus: string | null;
  resolvingCitationSource: string | null;
  isResolvingCitation: boolean;
  onOpenInRightColumn: () => void;
  onSelectTerm: (term: string) => void;
  onResolveCitation: (source: string) => void;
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
  selectedTerm,
  citationStatus,
  resolvingCitationSource,
  isResolvingCitation,
  onOpenInRightColumn,
  onSelectTerm,
  onResolveCitation,
}: WorkbenchExplanationPanelProps) {
  const splitPoint = keyLearningPoint
    ? splitDiscrepancyNote(keyLearningPoint, keyLearningTermSpans)
    : null;
  const citationSources = referenceSource ? splitCitationSources(referenceSource) : [];

  return (
    <div className="explain-pane ash-paper-surface">
      <div className="flex flex-wrap items-center justify-between gap-2">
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

        {allowSidePopButton && (
          <button
            type="button"
            onClick={onOpenInRightColumn}
            className="ghost-btn md:h-7"
          >
            <Columns2 size={13} aria-hidden="true" />
            <span>Mở ở cột phải</span>
          </button>
        )}
      </div>

      {attendingTip && (
        <div className="explain-takeaway">
          <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
            Điểm lâm sàng cốt lõi
          </span>
          <div className="reading-copy text-xs leading-5" style={{ color: 'var(--text-primary)' }}>
            {attendingTip}
          </div>
        </div>
      )}

      {splitPoint && (
        <div className="flex flex-col gap-2.5">
          <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            Giải thích chi tiết
          </span>
          {splitPoint.mainText && (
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
          )}
          {splitPoint.discrepancyText && (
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
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
          Phân tích các phương án
        </span>
        <div className="flex flex-col gap-2">
          {options.map((opt, idx) => {
            const letter = formatOptionLetter(opt, idx);
            const isPicked = pickedOrdinal === opt.ordinal;
            const isRight = opt.isCorrect === true;
            const cardCls = isRight
              ? 'is-correct'
              : isPicked
                ? 'is-picked-wrong'
                : '';
            return (
              <div key={opt.ordinal} className={`rationale-card ${cardCls}`}>
                <div className="rationale-heading">
                    <span className="option-badge">{letter}</span>
                    <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                      {opt.optionText}
                    </span>
                  <span
                    className="rationale-verdict"
                    style={{
                      color: isRight
                        ? 'var(--ok)'
                        : isPicked
                          ? 'var(--danger)'
                          : 'var(--text-muted)',
                    }}
                  >
                    {isRight ? 'Đáp án đúng' : isPicked ? 'Bạn chọn · Sai' : 'Sai'}
                  </span>
                </div>
                {opt.rationale && (
                  <p
                    className="rationale-copy reading-copy"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {opt.rationale}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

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
