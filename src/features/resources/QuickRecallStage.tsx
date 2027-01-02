import { ArrowLeft, BookOpen, Eye, Plus, RotateCcw, ShieldCheck, Shuffle, Zap } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Radio, RadioGroup } from '../../components/RadioGroup';
import { isEditableTarget, isSingleKeyShortcut } from '../../lib/keyboard';
import { getStoreGeneration, isStoreGenerationCurrent } from '../../lib/storeGeneration';
import { InlineClozeDrawer, type InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import {
  allCategories,
  banner,
  conflictOf,
  isoClassMeta,
  message,
  request,
  type Catalog,
  type Detail,
  type IsoDrugClass,
} from './model';

export type QuickRecallFilter = 'high_alert' | 'drug' | 'calc' | 'saved' | 'all';

export interface QuickRecallCard {
  itemId: string;
  title: string;
  kind: 'drug' | 'formula' | 'score';
  categoryLabel?: string;
  isoClass?: IsoDrugClass;
  highAlert: boolean;
  saved: boolean;
  promptTitle: string;
  promptLines: string[];
  answerLines: string[];
  safetyNote?: string;
  sourceSummary: string;
}

export interface QuickRecallStageProps {
  onClose: () => void;
  onOpenItem: (itemId: string) => void;
  onDataChanged?: () => void;
}

const MAX_CATALOG_ITEMS = 200;
const CATALOG_PAGE_SIZE = 50;
const DETAIL_CONCURRENCY = 8;
const DEFAULT_ROUND_LIMIT = 10;

const FILTER_OPTIONS: ReadonlyArray<[QuickRecallFilter, string]> = [
  ['high_alert', 'Thuốc High-Alert'],
  ['drug', 'Thuốc ISO 26825'],
  ['calc', 'Công thức & Thang điểm'],
  ['saved', 'Đã ghim'],
  ['all', 'Tất cả'],
];

function summarizePrimarySource(detail: Detail): string {
  const src = detail.heads[0]?.payload.sources[0];
  if (!src) return '';
  return [src.title, src.edition ? `Ấn bản ${src.edition}` : '', src.version, src.location]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' · ');
}

function detailToCard(detail: Detail): QuickRecallCard | null {
  if (conflictOf(detail) !== null) return null;
  const head = detail.heads[0];
  if (!head || head.deleted) return null;
  const body = head.payload;
  if (body.kind === 'osce') return null;

  const saved = Boolean(detail.notes[0]?.payload?.saved);
  const categoryLabel = body.category ? allCategories[body.category] : undefined;
  const sourceSummary = summarizePrimarySource(detail);

  if (body.kind === 'drug') {
    const spec = body.drugSpec;
    if (spec) {
      const primaryIndication = spec.dosing[0]?.indication?.trim() || 'Chỉ định & liều chuẩn';
      const promptLines = [
        'Tự nhẩm: liều chuẩn & đường dùng',
        'Cơ sở cân nặng (IBW / LBW / TBW)',
        'Khởi phát & thời gian tác dụng',
      ];
      const answerLines: string[] = [];
      for (const row of spec.dosing.slice(0, 3)) {
        const routePart = row.route?.trim() ? ` (${row.route.trim()})` : '';
        answerLines.push(`${row.indication.trim()}: ${row.dose.trim()}${routePart}`);
      }
      if (spec.pk.weightBasis?.trim()) {
        answerLines.push(`Cơ sở cân nặng: ${spec.pk.weightBasis.trim()}`);
      }
      const pkTiming = [
        spec.pk.onset?.trim() ? `Khởi phát: ${spec.pk.onset.trim()}` : '',
        spec.pk.duration?.trim() ? `Tác dụng: ${spec.pk.duration.trim()}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      if (pkTiming) {
        answerLines.push(pkTiming);
      }
      const safetyNote =
        spec.safety.contraindications?.[0]?.trim() ||
        spec.safety.adverse?.[0]?.trim() ||
        undefined;

      return {
        itemId: detail.itemId,
        title: body.title,
        kind: 'drug',
        categoryLabel,
        isoClass: spec.isoClass,
        highAlert: Boolean(spec.highAlert),
        saved,
        promptTitle: primaryIndication,
        promptLines,
        answerLines,
        safetyNote,
        sourceSummary,
      };
    }

    const promptLines = [body.drug?.group?.trim(), body.drug?.form?.trim()].filter(
      (line): line is string => Boolean(line),
    );
    const answerLines = [
      body.drug?.mechanism?.trim(),
      body.drug?.notes?.trim(),
      body.drug?.contexts?.trim(),
    ].filter((line): line is string => Boolean(line));
    return {
      itemId: detail.itemId,
      title: body.title,
      kind: 'drug',
      categoryLabel,
      highAlert: false,
      saved,
      promptTitle: 'Cơ chế & điểm cần nhớ',
      promptLines: promptLines.length > 0 ? promptLines : ['Nhận diện dạng dùng & nhóm thuốc'],
      answerLines: answerLines.length > 0 ? answerLines : [body.scope.trim() || 'Xem thẻ gốc để đối chiếu.'],
      sourceSummary,
    };
  }

  const vars = body.formula?.vars ?? [];
  const promptLines = vars
    .slice(0, 4)
    .map((v) => `${v.label.trim()}${v.unit?.trim() ? ` (${v.unit.trim()})` : ''}`);
  const tiers = body.formula?.tiers ?? [];
  const answerLines: string[] = [];
  if (tiers.length > 0) {
    for (const tier of tiers.slice(0, 4)) {
      answerLines.push(`${tier.rangeLabel.trim()}: ${tier.summary.trim()}`);
    }
  } else {
    if (body.formula?.unit?.trim()) {
      answerLines.push(`Đơn vị kết quả: ${body.formula.unit.trim()}`);
    }
    if (body.scope.trim()) {
      answerLines.push(body.scope.trim());
    }
  }
  if (answerLines.length === 0) {
    answerLines.push(body.scope.trim() || 'Xem chi tiết công thức để đối chiếu.');
  }

  return {
    itemId: detail.itemId,
    title: body.title,
    kind: body.kind,
    categoryLabel,
    highAlert: false,
    saved,
    promptTitle:
      body.scope.trim() ||
      (body.kind === 'score' ? 'Thang điểm & ngưỡng phân tầng' : 'Biến số & công thức áp dụng'),
    promptLines:
      promptLines.length > 0
        ? promptLines
        : ['Tự nhẩm tiêu chí đầu vào & ngưỡng phân tầng lâm sàng'],
    answerLines,
    sourceSummary,
  };
}

export function buildQuickRecallDeck(
  details: Detail[],
  filter: QuickRecallFilter,
  limit = DEFAULT_ROUND_LIMIT,
): QuickRecallCard[] {
  const safeLimit = Math.max(0, Math.trunc(limit));
  const cards: QuickRecallCard[] = [];
  for (const detail of details) {
    const card = detailToCard(detail);
    if (!card) continue;
    if (filter === 'high_alert' && !(card.kind === 'drug' && card.highAlert)) continue;
    if (filter === 'drug' && card.kind !== 'drug') continue;
    if (filter === 'calc' && !(card.kind === 'formula' || card.kind === 'score')) continue;
    if (filter === 'saved' && !card.saved) continue;
    cards.push(card);
  }
  return safeLimit > 0 ? cards.slice(0, safeLimit) : [];
}

export function buildQuickRecallClozeSeed(card: QuickRecallCard): InlineClozeSeed {
  const quotedText = [card.title, ...card.answerLines].filter(Boolean).join(' — ');
  const extraNote = [
    card.sourceSummary ? `Nguồn: ${card.sourceSummary}` : '',
    banner,
  ]
    .filter(Boolean)
    .join(' — ');
  return {
    sourceKind: 'manual',
    allowBasicToggle: true,
    quotedText,
    basicFrontDefault: `${card.title} — ${card.promptTitle}`,
    basicBackDefault: card.answerLines.join('\n'),
    extraNote,
  };
}

function shuffleCards<T>(items: readonly T[]): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function fetchHandbookDetails(mountGen: number, isLive: () => boolean): Promise<Detail[]> {
  const itemIds: string[] = [];
  let offset = 0;
  while (itemIds.length < MAX_CATALOG_ITEMS) {
    const catalog = await request<Catalog>('resource_list', {
      osce: false,
      query: '',
      filter: '',
      offset,
    });
    if (!isLive() || !isStoreGenerationCurrent(mountGen)) return [];
    for (const item of catalog.items) {
      if (item.kind !== 'osce' && !item.conflict) {
        itemIds.push(item.itemId);
      }
      if (itemIds.length >= MAX_CATALOG_ITEMS) break;
    }
    if (
      catalog.items.length === 0 ||
      offset + catalog.items.length >= catalog.total ||
      offset + CATALOG_PAGE_SIZE >= MAX_CATALOG_ITEMS
    ) {
      break;
    }
    offset += CATALOG_PAGE_SIZE;
  }

  const results: Detail[] = [];
  for (let i = 0; i < itemIds.length; i += DETAIL_CONCURRENCY) {
    if (!isLive() || !isStoreGenerationCurrent(mountGen)) return [];
    const batch = itemIds.slice(i, i + DETAIL_CONCURRENCY);
    const settled = await Promise.all(
      batch.map((itemId) => request<Detail>('resource_get', { itemId })),
    );
    if (!isLive() || !isStoreGenerationCurrent(mountGen)) return [];
    results.push(...settled);
  }
  return results;
}

export function QuickRecallStage({
  onClose,
  onOpenItem,
  onDataChanged,
}: QuickRecallStageProps) {
  const mountGen = useRef(getStoreGeneration()).current;
  const liveRef = useRef(true);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  const [details, setDetails] = useState<Detail[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retrySeq, setRetrySeq] = useState(0);

  const [filter, setFilter] = useState<QuickRecallFilter>('all');
  const [roundSeed, setRoundSeed] = useState(0);
  const [queue, setQueue] = useState<QuickRecallCard[]>([]);
  const [initialTotal, setInitialTotal] = useState(0);
  const [masteredCount, setMasteredCount] = useState(0);
  const [requeuedCount, setRequeuedCount] = useState(0);
  const [revealed, setRevealed] = useState(false);

  const [clozeSeed, setClozeSeed] = useState<InlineClozeSeed | null>(null);
  const [clozeNotice, setClozeNotice] = useState<string | null>(null);

  useEffect(() => {
    liveRef.current = true;
    headingRef.current?.focus({ preventScroll: true });
    return () => {
      liveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isStoreGenerationCurrent(mountGen)) return;
    let active = true;
    setLoading(true);
    setError('');
    void fetchHandbookDetails(mountGen, () => liveRef.current && active).then(
      (loaded) => {
        if (!active || !liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
        setDetails(loaded);
        setLoading(false);
      },
      (err) => {
        if (!active || !liveRef.current || !isStoreGenerationCurrent(mountGen)) return;
        setDetails(null);
        setError(message(err));
        setLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [mountGen, retrySeq]);

  const filterCounts = useMemo(() => {
    if (!details) return null;
    return {
      high_alert: buildQuickRecallDeck(details, 'high_alert', MAX_CATALOG_ITEMS).length,
      drug: buildQuickRecallDeck(details, 'drug', MAX_CATALOG_ITEMS).length,
      calc: buildQuickRecallDeck(details, 'calc', MAX_CATALOG_ITEMS).length,
      saved: buildQuickRecallDeck(details, 'saved', MAX_CATALOG_ITEMS).length,
      all: buildQuickRecallDeck(details, 'all', MAX_CATALOG_ITEMS).length,
    };
  }, [details]);

  useEffect(() => {
    if (!details) {
      setQueue([]);
      setInitialTotal(0);
      return;
    }
    const pool = buildQuickRecallDeck(details, filter, MAX_CATALOG_ITEMS);
    const ordered = roundSeed > 0 ? shuffleCards(pool) : pool;
    const round = ordered.slice(0, DEFAULT_ROUND_LIMIT);
    setQueue(round);
    setInitialTotal(round.length);
    setMasteredCount(0);
    setRequeuedCount(0);
    setRevealed(false);
    setClozeSeed(null);
    setClozeNotice(null);
  }, [details, filter, roundSeed]);

  const currentCard = queue[0] ?? null;
  const progressPct =
    initialTotal > 0 ? Math.min(100, Math.round((masteredCount / initialTotal) * 100)) : 0;

  const handleReveal = useCallback(() => {
    if (!currentCard || revealed || clozeSeed) return;
    setRevealed(true);
    setClozeNotice(null);
  }, [currentCard, revealed, clozeSeed]);

  const handleKnown = useCallback(() => {
    if (!currentCard || !revealed || clozeSeed) return;
    setQueue((prev) => prev.slice(1));
    setMasteredCount((n) => n + 1);
    setRevealed(false);
    setClozeNotice(null);
  }, [currentCard, revealed, clozeSeed]);

  const handleAgain = useCallback(() => {
    if (!currentCard || !revealed || clozeSeed) return;
    setQueue((prev) => {
      if (prev.length <= 1) return prev;
      return [...prev.slice(1), prev[0]];
    });
    setRequeuedCount((n) => n + 1);
    setRevealed(false);
    setClozeNotice(null);
  }, [currentCard, revealed, clozeSeed]);

  const handleNewRound = useCallback(() => {
    setRoundSeed((s) => s + 1);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || clozeSeed || loading || error) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (!currentCard) return;
      const target = event.target instanceof Element ? event.target : null;
      if (event.key === ' ' || event.key === 'Enter') {
        if (
          isEditableTarget(target) ||
          isEditableTarget(document.activeElement) ||
          target?.closest('dialog[open], button, a, summary, [role="radio"], [role="button"], [role="tab"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="option"]')
        ) {
          return;
        }
        if (!revealed) {
          event.preventDefault();
          handleReveal();
        }
        return;
      }
      if (!revealed) return;
      const active = document.activeElement;
      if (target?.closest('dialog[open]') || active?.closest('dialog[open]')) return;
      if (isSingleKeyShortcut(event, '1', active, false)) {
        event.preventDefault();
        handleAgain();
      } else if (isSingleKeyShortcut(event, '2', active, false)) {
        event.preventDefault();
        handleKnown();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clozeSeed, loading, error, currentCard, revealed, handleReveal, handleAgain, handleKnown]);

  const stageAllowPrimary = !clozeSeed;

  return (
    <section
      className="rs-panel qr-stage ash-paper-surface"
      aria-label="Phản xạ 5 phút"
      data-testid="quick-recall-stage"
    >
      <header className="qr-header">
        <div className="qr-title-block">
          <h2 ref={headingRef} tabIndex={-1} className="qr-title">
            <Zap size={16} aria-hidden="true" />
            <span>Phản xạ 5 phút</span>
          </h2>
          <p className="qr-subtitle">
            Thẻ lật chủ động từ Sổ tay Thuốc ISO 26825 &amp; Công thức/Thang điểm (10 mục/lượt).
          </p>
        </div>
        <div className="qr-head-actions">
          <button
            type="button"
            className="ash-btn min-h-touch"
            data-variant="ghost"
            data-size="sm"
            onClick={onClose}
            data-testid="quick-recall-close-btn"
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Về Sổ tay</span>
          </button>
        </div>
      </header>

      <div className="qr-safety-note" role="note">
        <ShieldCheck size={16} aria-hidden="true" />
        <span>Tự nhẩm trước khi lật đáp án · Học liệu tham khảo, không thay thế phán đoán lâm sàng (non-CDS).</span>
      </div>

      <RadioGroup className="qr-filter-bar" aria-label="Lọc bộ phản xạ">
        {FILTER_OPTIONS.map(([key, label]) => {
          const count = filterCounts ? filterCounts[key] : null;
          return (
            <Radio
              key={key}
              className="ash-chip qr-filter-chip min-h-touch"
              data-size="sm"
              data-testid={`quick-recall-filter-${key}`}
              checked={filter === key}
              onClick={() => setFilter(key)}
            >
              {count !== null ? `${label} (${count.toLocaleString('vi-VN')})` : label}
            </Radio>
          );
        })}
      </RadioGroup>

      {loading && (
        <div className="qr-state" role="status">
          <p>Đang nạp dữ liệu Sổ tay cho lượt phản xạ…</p>
        </div>
      )}

      {!loading && error && (
        <div className="qr-state" role="alert">
          <p>Chưa tải được dữ liệu Phản xạ 5 phút: {error}</p>
          <button
            type="button"
            className="ash-btn min-h-touch"
            data-variant="secondary"
            onClick={() => setRetrySeq((s) => s + 1)}
          >
            <RotateCcw size={16} aria-hidden="true" />
            <span>Thử lại</span>
          </button>
        </div>
      )}

      {!loading && !error && initialTotal === 0 && (
        <div className="qr-state" data-testid="quick-recall-empty">
          <p>
            {filter === 'saved'
              ? 'Bạn chưa ghim mục nào trong Sổ tay.'
              : 'Chưa có mục phù hợp với bộ lọc này.'}
          </p>
          {filter !== 'all' && (
            <button
              type="button"
              className="ash-btn min-h-touch"
              data-variant="secondary"
              onClick={() => setFilter('all')}
            >
              Chuyển sang Tất cả
            </button>
          )}
        </div>
      )}

      {!loading && !error && initialTotal > 0 && (
        <>
          <div className="qr-telemetry">
            <div className="qr-telemetry-row num">
              <span data-testid="quick-recall-progress-label">
                Đã nhớ {masteredCount.toLocaleString('vi-VN')}/{initialTotal.toLocaleString('vi-VN')}
                {requeuedCount > 0 ? ` · Xoay lại ${requeuedCount.toLocaleString('vi-VN')} lần` : ''}
              </span>
              <span className="qr-progress-pct">{progressPct}%</span>
            </div>
            <svg
              className="qr-progress-svg"
              viewBox="0 0 100 6"
              width="100%"
              height="6"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <rect x="0" y="0" width="100" height="6" rx="0" className="qr-progress-track" />
              <rect x="0" y="0" width={progressPct} height="6" rx="0" className="qr-progress-fill" />
            </svg>
          </div>

          {clozeNotice && (
            <p role="status" className="qr-notice">
              {clozeNotice}
            </p>
          )}

          {currentCard ? (
            <article className="qr-card" data-testid="quick-recall-card">
              <div className="qr-card-badges">
                {currentCard.categoryLabel && (
                  <span className="qr-chip">{currentCard.categoryLabel}</span>
                )}
                {currentCard.isoClass && (
                  <span className="qr-chip qr-iso-chip">
                    <span
                      className="rs-iso-swatch"
                      data-iso-class={currentCard.isoClass}
                      aria-hidden="true"
                    />
                    <span>{isoClassMeta[currentCard.isoClass].shortLabel}</span>
                  </span>
                )}
                {currentCard.highAlert && (
                  <span className="qr-chip qr-alert-chip">High-Alert</span>
                )}
                {currentCard.saved && <span className="qr-chip">Đã ghim</span>}
              </div>

              <div className="qr-card-body">
                <h3 className="qr-card-title">{currentCard.title}</h3>
                <p className="qr-card-prompt">{currentCard.promptTitle}</p>
                <ul className="qr-lines">
                  {currentCard.promptLines.map((line, idx) => (
                    <li key={`${currentCard.itemId}-p-${idx}`}>{line}</li>
                  ))}
                </ul>

                {revealed && (
                  <div className="qr-answer" data-testid="quick-recall-answer">
                    <h4 className="qr-answer-head">Đáp án đối chiếu</h4>
                    <ul className="qr-answer-list">
                      {currentCard.answerLines.map((line, idx) => (
                        <li key={`${currentCard.itemId}-a-${idx}`}>{line}</li>
                      ))}
                    </ul>
                    {currentCard.safetyNote && (
                      <p className="qr-safety-callout">{currentCard.safetyNote}</p>
                    )}
                    {currentCard.sourceSummary && (
                      <p className="qr-source-line">Nguồn: {currentCard.sourceSummary}</p>
                    )}
                  </div>
                )}
              </div>

              <footer className="qr-actions">
                <button
                  type="button"
                  className="ash-btn min-h-touch"
                  data-variant="ghost"
                  data-size="sm"
                  onClick={() => onOpenItem(currentCard.itemId)}
                >
                  <BookOpen size={16} aria-hidden="true" />
                  <span>Xem thẻ gốc</span>
                </button>

                {!revealed ? (
                  <button
                    type="button"
                    className="ash-btn min-h-touch"
                    data-variant={stageAllowPrimary ? 'primary' : 'secondary'}
                    data-testid="quick-recall-reveal-btn"
                    onClick={handleReveal}
                  >
                    <Eye size={16} aria-hidden="true" />
                    <span>Lật đáp án</span>
                  </button>
                ) : (
                  <div className="qr-grade-group">
                    <button
                      type="button"
                      className="ash-btn min-h-touch"
                      data-variant="secondary"
                      data-testid="quick-recall-create-cloze-btn"
                      onClick={() => setClozeSeed(buildQuickRecallClozeSeed(currentCard))}
                    >
                      <Plus size={16} aria-hidden="true" />
                      <span>Tạo thẻ Cloze</span>
                    </button>
                    <button
                      type="button"
                      className="ash-btn min-h-touch"
                      data-variant="secondary"
                      data-testid="quick-recall-again-btn"
                      onClick={handleAgain}
                    >
                      Cần ôn
                    </button>
                    <button
                      type="button"
                      className="ash-btn min-h-touch"
                      data-variant={stageAllowPrimary ? 'primary' : 'secondary'}
                      data-testid="quick-recall-known-btn"
                      onClick={handleKnown}
                    >
                      Nhớ chuẩn
                    </button>
                  </div>
                )}
              </footer>
            </article>
          ) : (
            <div className="qr-done" data-testid="quick-recall-done">
              <h3>Hoàn tất lượt Phản xạ 5 phút</h3>
              <p className="num">
                Đã nhớ chuẩn {masteredCount.toLocaleString('vi-VN')}/{initialTotal.toLocaleString('vi-VN')} mục
                {requeuedCount > 0 ? ` · ${requeuedCount.toLocaleString('vi-VN')} lượt ôn lại` : ''}.
              </p>
              <div className="qr-done-actions">
                <button
                  type="button"
                  className="ash-btn min-h-touch"
                  data-variant="secondary"
                  onClick={onClose}
                >
                  Về Sổ tay
                </button>
                <button
                  type="button"
                  className="ash-btn min-h-touch"
                  data-variant={stageAllowPrimary ? 'primary' : 'secondary'}
                  data-testid="quick-recall-new-round-btn"
                  onClick={handleNewRound}
                >
                  <Shuffle size={16} aria-hidden="true" />
                  <span>Lượt mới</span>
                </button>
              </div>
            </div>
          )}

          {clozeSeed && (
            <div className="qr-cloze-wrap" data-testid="quick-recall-cloze-drawer">
              <InlineClozeDrawer
                seed={clozeSeed}
                compact
                onClose={() => setClozeSeed(null)}
                onSaved={() => {
                  setClozeSeed(null);
                  setClozeNotice('Đã lưu thẻ Cloze vào FSRS-5.');
                  onDataChanged?.();
                }}
              />
            </div>
          )}
        </>
      )}
    </section>
  );
}
