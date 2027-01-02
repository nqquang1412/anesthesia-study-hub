import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChartNoAxesColumn, ChevronDown, X } from 'lucide-react';
import { useBackLayer } from '../../lib/backStack';
import { isCardCountsRecord } from '../../lib/cardCounts';
import { useModal } from '../../lib/useModal';
import { requestLeave } from '../../components/ConfirmDialog';
import { formatAccuracyVi } from '../../lib/formatAccuracyVi';
import { formatActionErrorVi } from '../../lib/restoreErrors';
import { getStoreGeneration, isStoreGenerationCurrent } from '../../lib/storeGeneration';
import { useBusyAction } from '../../lib/useDelayedBusy';
import { ashApi, type StudioRowDto } from '../../lib/tauriApi';
import { buildInlineClozeSeed } from '../flashcards/clozeSeedBuilder';
import { InlineClozeDrawer, type InlineClozeSeed } from '../flashcards/InlineClozeDrawer';
import { ImageReview } from './ImageReview';
import { Radio, RadioGroup } from '../../components/RadioGroup';
import './studio.css';
type Plan = { items: [string, number][]; session: string | null; removed: number; added: number };
type Card = {
  session: string;
  turn: number;
  total: number;
  skipped: number;
  id: string | null;
  version: number;
  front: string;
  back: string | null;
  occlusion: boolean;
  sourceQuestionId?: number;
  sourceHighlightId?: string;
  bookId?: string;
  bookTitle?: string;
  pageIndex?: number;
};

type Row = StudioRowDto;
type Page = {
  asOf: number;
  total: number;
  samples: number;
  underSampled: number;
  skipped: number;
  topics: Record<string, string>;
  lessons: Record<string, string>;
  rows: Row[];
};
const kinds = [
  ['weak', 'Chuyên đề yếu'],
  ['slow', 'Đúng nhưng chậm'],
  ['repeat', 'Hay sai'],
];

function formatQuestionReasons(reasons: string[]): string {
  // IPC chỉ gửi lý do dạng chữ. Dùng phân số gốc vì phần trăm đã làm tròn đến số nguyên.
  return reasons.join(' · ').replace(
    /(^| · )(\d+)\/(\d+) câu đúng \(\d+%\)(?= · |$)/g,
    (_, separator, correct, total) =>
      separator + formatAccuracyVi({ correct: Number(correct), total: Number(total), unit: 'câu' }),
  );
}

function toneOfReason(part: string): 'warn' | 'danger' | 'info' | 'neutral' {
  if (/chuyên đề yếu|chưa đủ/i.test(part)) return 'warn';
  if (/sai|khó nhớ|lapses|lần quên/i.test(part)) return 'danger';
  if (/chậm|đúng sau\s+\d+\s*giây|mới|tạo trong 7 ngày/i.test(part)) return 'info';
  return 'neutral';
}

function resolveRowQuestionId(row: Row, isCards: boolean): number | null {
  if (isCards) return null;
  if (typeof row.questionId === 'number' && Number.isInteger(row.questionId) && row.questionId > 0) {
    return row.questionId;
  }
  return /^\d+$/.test(row.id) ? Number(row.id) : null;
}

function parsePositiveId(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function parseNonNegativePageIndex(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

function parseNonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

export interface StudioQuickLaunch {
  mode: 'leeches' | 'weak_questions';
  seq: number;
}

export interface StudioProps {
  resume: (id: string) => void;
  onOpenQuestion?: (questionId: number) => void;
  onOpenBook?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
  onDataChanged?: () => void;
  isStrictExam?: boolean;
  triggerDisabled?: boolean;
  quickLaunch?: StudioQuickLaunch | null;
}

export function Studio({
  resume,
  onOpenQuestion,
  onOpenBook,
  onDataChanged,
  isStrictExam = false,
  triggerDisabled = false,
  quickLaunch = null,
}: StudioProps) {
  const [open, setOpen] = useState(false);
  const [activeQuickLaunch, setActiveQuickLaunch] = useState<StudioQuickLaunch | null>(null);
  const consumedQuickLaunchSeqRef = useRef<number | null>(null);
  const closeSheet = useCallback(() => {
    setOpen(false);
    setActiveQuickLaunch(null);
  }, []);
  const ref = useModal(open, closeSheet);
  useEffect(() => {
    if (!quickLaunch) return;
    if (consumedQuickLaunchSeqRef.current === quickLaunch.seq) return;
    consumedQuickLaunchSeqRef.current = quickLaunch.seq;
    if (triggerDisabled || isStrictExam) return;
    setActiveQuickLaunch(quickLaunch);
    setOpen(true);
  }, [quickLaunch, triggerDisabled, isStrictExam]);
  return (
    <>
      <button
        type="button"
        className="ash-btn studio-trigger min-h-touch"
        data-variant="secondary"
        disabled={triggerDisabled}
        onClick={() => {
          setActiveQuickLaunch(null);
          setOpen(true);
        }}
      >
        <ChartNoAxesColumn size={16} aria-hidden="true" />
        Điểm yếu
      </button>
      <dialog ref={ref} className="studio-dialog overlay-fullscreen" aria-label="Điểm yếu"
        onClose={e => {
          if (!e.currentTarget.open) {
            setOpen(false);
            setActiveQuickLaunch(null);
          }
        }}>
        {open && (
          <Report
            close={() => {
              setActiveQuickLaunch(null);
              if (ref.current?.close) ref.current.close();
              else setOpen(false);
            }}
            resume={resume}
            onOpenQuestion={onOpenQuestion}
            onOpenBook={onOpenBook}
            onDataChanged={onDataChanged}
            isStrictExam={isStrictExam}
            quickLaunch={activeQuickLaunch}
          />
        )}
      </dialog>
    </>
  );
}
function Report({
  close,
  resume,
  onOpenQuestion,
  onOpenBook,
  onDataChanged,
  isStrictExam = false,
  quickLaunch = null,
}: {
  close: () => void;
  resume: (id: string) => void;
  onOpenQuestion?: (questionId: number) => void;
  onOpenBook?: (bookId: string, pageIndex: number, highlightId?: string | null) => void;
  onDataChanged?: () => void;
  isStrictExam?: boolean;
  quickLaunch?: StudioQuickLaunch | null;
}) {
  const [page, setPage] = useState<Page>();
  const [module, setModule] = useState(''),
    [lesson, setLesson] = useState('');
  const [groups, setGroups] = useState<string[]>([]);
  const [offset, setOffset] = useState(0),
    [error, setError] = useState('');
  const [selected, setSelected] = useState<Map<string, Row>>(new Map());
  const anchor = useRef<number | null>(null);
  const [pending, setPending] = useState(true);
  const [cards, setCards] = useState(quickLaunch?.mode === 'leeches');
  const [quickLaunching, setQuickLaunching] = useState(Boolean(quickLaunch && !isStrictExam));
  const handledQuickLaunchRef = useRef<number | null>(null);
  const preserveErrorOnNextReportRef = useRef(false);
  const [card, setCard] = useState<Card | null>(null);
  const [draft, setDraft] = useState('');
  const [plan, setPlan] = useState<Plan>();
  useBackLayer(!!plan, () => {
    setPlan(undefined);
    return 'handled';
  });
  const studioAction = useBusyAction<string>({ resetImmediate: Boolean(error) });
  const busy = studioAction.pending;
  const [clozeSeed, setClozeSeed] = useState<InlineClozeSeed | null>(null);
  const [clozeNotice, setClozeNotice] = useState<string | null>(null);
  const [onlyWithoutCard, setOnlyWithoutCard] = useState(false);
  const [cardCounts, setCardCounts] = useState<Record<string, number> | null>(null);
  const [countsLoading, setCountsLoading] = useState(false);
  const [countsError, setCountsError] = useState(false);
  const [countsRefreshSeq, setCountsRefreshSeq] = useState(0);
  const [countsRetrySeq, setCountsRetrySeq] = useState(0);
  const prevCountsIdsKeyRef = useRef<string | null>(null);
  const prevCountsRefreshRef = useRef(0);
  const hasCardCountsRef = useRef(false);
  const paneRef = useRef<HTMLDivElement>(null);
  const clozePanel = useRef<HTMLDivElement>(null);
  const clozeTrigger = useRef<HTMLButtonElement | null>(null);
  const unmountedRef = useRef(false);

  useLayoutEffect(() => {
    if (clozeSeed) {
      clozePanel.current?.focus({ preventScroll: true });
    } else if (clozeTrigger.current) {
      const trigger = clozeTrigger.current;
      clozeTrigger.current = null;
      if (trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      } else {
        const dialog = paneRef.current?.closest('dialog.studio-dialog');
        const fallback =
          dialog?.querySelector<HTMLButtonElement>('.studio-list .studio-row-actions button:not(:disabled)') ??
          dialog?.querySelector<HTMLButtonElement>('[aria-label="Lọc theo thẻ FSRS-5"] button[aria-checked="true"]:not(:disabled)') ??
          dialog?.querySelector<HTMLButtonElement>('[aria-label="Lọc theo thẻ FSRS-5"] button:not(:disabled)');
        fallback?.focus({ preventScroll: true });
      }
    }
  }, [clozeSeed]);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  useEffect(() => {
    if (isStrictExam && clozeSeed) {
      setClozeSeed(null);
    }
  }, [isStrictExam, clozeSeed]);

  async function handleOpenCloze(questionId: number, trigger: HTMLButtonElement) {
    if (isStrictExam) {
      setError('Đang trong chế độ Thi thử nghiêm ngặt: khóa tạo thẻ Cloze.');
      return;
    }
    const gen = getStoreGeneration();
    await studioAction.run(`cloze:${questionId}`, async () => {
      setError('');
      setClozeNotice(null);
      try {
        const detail = await ashApi.qbankGetPreviewQuestion(questionId);
        if (unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        if (!detail) {
          studioAction.resetVisual();
          setError(`Không tìm thấy câu hỏi #${questionId}.`);
          return;
        }
        clozeTrigger.current = trigger;
        setClozeSeed(
          buildInlineClozeSeed({
            questionId: detail.questionId,
            externalId: detail.externalId,
            stem: detail.stem,
            attendingTip: detail.attendingTip,
            keyLearningPoint: detail.keyLearningPoint,
            options: detail.options,
            revealed: true,
          }),
        );
      } catch (e) {
        studioAction.resetVisual();
        if (!unmountedRef.current && isStoreGenerationCurrent(gen)) {
          const msg = e instanceof Error ? e.message : String(e);
          setError(
            msg.includes('exam_active')
              ? 'Đang trong phiên Thi thử nghiêm ngặt. Hãy nộp bài trước khi tạo thẻ Cloze.'
              : formatActionErrorVi(e, 'Chưa mở được câu hỏi để tạo thẻ. Hãy thử lại.'),
          );
        }
      }
    });
  }

  async function handleCramQuestion(questionId: number) {
    if (isStrictExam) {
      setError('Đang trong chế độ Thi thử nghiêm ngặt: khóa ôn cấp tốc.');
      return;
    }
    if (draft) return;
    const gen = getStoreGeneration();
    await studioAction.run(`cram:${questionId}`, async () => {
      setError('');
      try {
        const res = await ashApi.practiceCramQuestions([questionId]);
        if (unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        if (res?.state?.session?.id) {
          onDataChanged?.();
          close();
          resume(res.state.session.id);
        }
      } catch (e) {
        studioAction.resetVisual();
        if (!unmountedRef.current && isStoreGenerationCurrent(gen)) {
          const msg = e instanceof Error ? e.message : String(e);
          setError(
            msg.includes('exam_active')
              ? 'Đang trong phiên Thi thử nghiêm ngặt. Hãy nộp bài trước khi ôn cấp tốc.'
              : formatActionErrorVi(e, 'Chưa mở được phiên ôn cấp tốc. Hãy thử lại.'),
          );
        }
      }
    });
  }
  useEffect(() => {
    let live = true;
    void Promise.all([
      invoke<Card | null>('studio_card_action', { action: 'get', turn: 0 }),
      ashApi.practiceGetSession(),
    ])
      .then(([c, d]) => {
        if (live) {
          setCard(c);
          setDraft(d && d.state.session.status !== 'submitted' ? d.state.session.id : '');
        }
      })
      .catch((e) => {
        if (live) setError(formatActionErrorVi(e, 'Chưa tải được phiên ôn đang mở. Hãy thử lại.'));
      });
    return () => {
      live = false;
    };
  }, []);
  async function runCardAction(action: string, gen: number): Promise<boolean> {
    setError('');
    try {
      const next = await invoke<Card | null>('studio_card_action', {
        action,
        session: card?.session,
        turn: card ? card.turn + card.skipped : 0,
      });
      if (!unmountedRef.current && isStoreGenerationCurrent(gen)) {
        setCard(next);
      }
      return true;
    } catch (e) {
      studioAction.resetVisual();
      if (!unmountedRef.current && isStoreGenerationCurrent(gen)) {
        setError(formatActionErrorVi(e, 'Chưa thực hiện được thao tác với thẻ. Hãy thử lại.'));
      }
      if (action === 'reveal' && card?.occlusion) throw e;
      return false;
    }
  }
  async function act(action: string): Promise<void> {
    const gen = getStoreGeneration();
    await studioAction.run(`act:${action}`, () => runCardAction(action, gen));
  }
  async function start(expected?: Plan) {
    const gen = getStoreGeneration();
    await studioAction.run(expected ? 'start:confirm' : 'start:plan', async () => {
      setError('');
      try {
        const result = await invoke<Plan>('studio_cram', {
          cards,
          ids: [...selected.keys()],
          expected,
          filter: { asOf: anchor.current, groups, module, lesson, cards },
        });
        if (unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        if (!expected) setPlan(result);
        else if (cards) {
          onDataChanged?.();
          setPlan(undefined);
          await runCardAction('get', gen);
        } else if (result.session) {
          onDataChanged?.();
          close();
          resume(result.session);
        }
      } catch (e) {
        studioAction.resetVisual();
        if (!unmountedRef.current && isStoreGenerationCurrent(gen)) {
          setPlan(undefined);
          setError(formatActionErrorVi(e, 'Chưa mở được phiên ôn cấp tốc. Hãy thử lại.'));
        }
      }
    });
  }
  useEffect(() => {
    if (!quickLaunch) return;
    if (handledQuickLaunchRef.current === quickLaunch.seq) return;
    handledQuickLaunchRef.current = quickLaunch.seq;
    if (isStrictExam) {
      preserveErrorOnNextReportRef.current = true;
      setQuickLaunching(false);
      setError('Đang trong chế độ Thi thử nghiêm ngặt: khóa ôn cấp tốc.');
      return;
    }
    const gen = getStoreGeneration();
    const isCards = quickLaunch.mode === 'leeches';
    setQuickLaunching(true);
    preserveErrorOnNextReportRef.current = false;
    setError('');
    setCards(isCards);
    void (async () => {
      try {
        if (isCards) {
          const existingCard = await invoke<Card | null>('studio_card_action', {
            action: 'get',
            turn: 0,
          });
          if (unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
          if (existingCard) {
            setCard(existingCard);
            return;
          }
        } else {
          const existingDraft = await ashApi.practiceGetSession();
          if (unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
          if (existingDraft && existingDraft.state.session.status !== 'submitted') {
            preserveErrorOnNextReportRef.current = true;
            setDraft(existingDraft.state.session.id);
            setError('Bạn đang có một phiên ôn cấp tốc câu hỏi chưa nộp. Hãy tiếp tục hoặc nộp trước khi mở lượt mới.');
            return;
          }
        }
        const filter = { asOf: null, module: '', lesson: '', offset: 0, groups: [], cards: isCards };
        const reportPage = await invoke<Page>('studio_report', { filter });
        if (unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        anchor.current = reportPage.asOf;
        const rows = reportPage.rows.filter((r) => r.id.trim());
        const topRows = rows.slice(0, 10);
        if (!topRows.length) {
          preserveErrorOnNextReportRef.current = true;
          setPage({ ...reportPage, rows });
          setPending(false);
          setError(
            isCards
              ? 'Hiện chưa có thẻ khó nhớ cần ôn cấp tốc.'
              : 'Hiện chưa có câu điểm yếu cần ôn cấp tốc.',
          );
          return;
        }
        const ids = topRows.map((r) => r.id);
        const cramFilter = { asOf: reportPage.asOf, groups: [], module: '', lesson: '', cards: isCards };
        const planResult = await invoke<Plan>('studio_cram', {
          cards: isCards,
          ids,
          expected: undefined,
          filter: cramFilter,
        });
        if (unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        if (!planResult.items.length) {
          preserveErrorOnNextReportRef.current = true;
          setPage({ ...reportPage, rows });
          setPending(false);
          setError('Các mục đã thay đổi trạng thái. Hãy chọn lại trong danh sách.');
          return;
        }
        const confirmed = await invoke<Plan>('studio_cram', {
          cards: isCards,
          ids,
          expected: planResult,
          filter: cramFilter,
        });
        if (unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        if (isCards) {
          onDataChanged?.();
          const ok = await runCardAction('get', gen);
          if (!ok && !unmountedRef.current && isStoreGenerationCurrent(gen)) {
            preserveErrorOnNextReportRef.current = true;
          }
        } else if (confirmed.session) {
          onDataChanged?.();
          close();
          resume(confirmed.session);
        } else {
          preserveErrorOnNextReportRef.current = true;
          setError('Chưa mở được phiên ôn cấp tốc. Hãy thử lại.');
        }
      } catch (e) {
        if (!unmountedRef.current && isStoreGenerationCurrent(gen)) {
          preserveErrorOnNextReportRef.current = true;
          const msg = e instanceof Error ? e.message : String(e);
          setError(
            msg.includes('exam_active') || msg.includes('Hãy kết thúc bài thi')
              ? 'Đang trong phiên Thi thử nghiêm ngặt. Hãy nộp bài trước khi ôn cấp tốc.'
              : formatActionErrorVi(e, 'Chưa mở được phiên ôn cấp tốc. Hãy thử lại.'),
          );
        }
      } finally {
        if (!unmountedRef.current) {
          setQuickLaunching(false);
        }
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickLaunch?.seq, isStrictExam]);
  useEffect(() => {
    if (quickLaunching) return;
    let stale = false;
    setPending(true);
    if (preserveErrorOnNextReportRef.current) {
      preserveErrorOnNextReportRef.current = false;
    } else {
      setError('');
    }
    void invoke<Page>('studio_report', {
      filter: { asOf: anchor.current, module, lesson, offset, groups, cards },
    })
      .then((p) => {
        if (!stale) {
          anchor.current = p.asOf;
          // Báo cáo từ Rust đã lọc theo điều kiện ôn. Một ID chỉ xuất hiện một lần trên trang.
          const rows = new Map(p.rows.filter(row => row.id.trim()).map(row => [row.id, row]));
          setPage({ ...p, rows: [...rows.values()] });
        }
      })
      .catch((e) => {
        if (!stale) {
          setPage(undefined);
          setError(formatActionErrorVi(e, 'Chưa tải được phân tích. Hãy thử lại.'));
        }
      })
      .finally(() => {
        if (!stale) setPending(false);
      });
    return () => {
      stale = true;
    };
  }, [module, lesson, offset, groups, cards, quickLaunching]);
  const visiblePageQuestionIdsKey = useMemo(() => {
    if (cards || pending || !page) return '';
    const unique = new Set<number>();
    for (const row of page.rows) {
      const qid = resolveRowQuestionId(row, false);
      if (qid !== null && Number.isInteger(qid) && qid > 0) unique.add(qid);
    }
    return [...unique].sort((a, b) => a - b).join(',');
  }, [cards, pending, page]);
  useEffect(() => {
    if (cards || pending || !page) {
      prevCountsIdsKeyRef.current = null;
      return;
    }
    if (!visiblePageQuestionIdsKey) {
      prevCountsIdsKeyRef.current = '';
      prevCountsRefreshRef.current = countsRefreshSeq;
      hasCardCountsRef.current = true;
      setCardCounts({});
      setCountsError(false);
      setCountsLoading(false);
      return;
    }
    const ids = visiblePageQuestionIdsKey.split(',').map(Number);
    const sameKey = prevCountsIdsKeyRef.current === visiblePageQuestionIdsKey;
    const isBackgroundRefresh =
      sameKey && prevCountsRefreshRef.current !== countsRefreshSeq && hasCardCountsRef.current;
    prevCountsIdsKeyRef.current = visiblePageQuestionIdsKey;
    prevCountsRefreshRef.current = countsRefreshSeq;
    const gen = getStoreGeneration();
    let stale = false;
    if (!isBackgroundRefresh) {
      hasCardCountsRef.current = false;
      setCardCounts(null);
      setCountsLoading(true);
    }
    setCountsError(false);
    if (typeof ashApi.flashcardCountsByQuestions !== 'function') {
      hasCardCountsRef.current = false;
      setCardCounts(null);
      setCountsError(true);
      setCountsLoading(false);
      return;
    }
    let req: Promise<Record<string, number>>;
    try {
      req = ashApi.flashcardCountsByQuestions(ids);
    } catch {
      hasCardCountsRef.current = false;
      setCardCounts(null);
      setCountsError(true);
      setCountsLoading(false);
      return;
    }
    void Promise.resolve(req)
      .then((res) => {
        if (stale || unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        if (!isCardCountsRecord(res)) {
          hasCardCountsRef.current = false;
          setCardCounts(null);
          setCountsError(true);
          return;
        }
        hasCardCountsRef.current = true;
        setCardCounts(res);
        setCountsError(false);
      })
      .catch(() => {
        if (stale || unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        hasCardCountsRef.current = false;
        setCardCounts(null);
        setCountsError(true);
      })
      .finally(() => {
        if (stale || unmountedRef.current || !isStoreGenerationCurrent(gen)) return;
        setCountsLoading(false);
      });
    return () => {
      stale = true;
    };
  }, [cards, pending, page, visiblePageQuestionIdsKey, countsRefreshSeq, countsRetrySeq]);
  const reset = () => {
    setOffset(0);
    setSelected(new Map());
  };
  const visibleRows = pending ? [] : page?.rows ?? [];
  const withoutCardRows = !cards && cardCounts !== null
    ? visibleRows.filter((r) => {
        const qid = resolveRowQuestionId(r, false);
        return qid === null || (cardCounts[String(qid)] ?? 0) === 0;
      })
    : null;
  const filteredWithoutCard = !cards && onlyWithoutCard && withoutCardRows !== null;
  const displayedRows = filteredWithoutCard && withoutCardRows ? withoutCardRows : visibleRows;
  const checkedPage = displayedRows.length > 0 && displayedRows.every(row => selected.has(row.id));
  function togglePage() {
    if (!displayedRows.length || busy) return;
    setSelected(previous => {
      const next = new Map(previous);
      for (const row of displayedRows) {
        if (checkedPage) next.delete(row.id);
        else next.set(row.id, row);
      }
      return next;
    });
  }
  function selectFirstTen() {
    if (!displayedRows.length || busy) return;
    setSelected(new Map(displayedRows.slice(0, 10).map(row => [row.id, row])));
  }

  const clozeTitle = clozeSeed
    ? (page?.rows.find((row) => resolveRowQuestionId(row, false) === clozeSeed.sourceQuestionId)?.title ?? '')
    : '';

  if (quickLaunching) {
    return (
      <div className="studio-pane" data-testid="studio-quick-launching">
        <header>
          <h2>Ôn cấp tốc · Không cập nhật FSRS</h2>
          <button type="button" className="ash-btn" data-variant="ghost" onClick={close}>
            Đóng
          </button>
        </header>
        <p role="status">Đang chuẩn bị phiên ôn cấp tốc 10 mục…</p>
      </div>
    );
  }
  if (card) {
    const cardSourceQuestionId = parsePositiveId(card.sourceQuestionId);
    const cardSourceBookId = parseNonEmptyString(card.bookId);
    const cardSourcePageIndex = parseNonNegativePageIndex(card.pageIndex);
    const cardSourceHighlightId = parseNonEmptyString(card.sourceHighlightId);
    const canOpenCardQuestion = !isStrictExam && cardSourceQuestionId !== null && Boolean(onOpenQuestion);
    const canOpenCardPdf =
      !isStrictExam && cardSourceBookId !== null && cardSourcePageIndex !== null && Boolean(onOpenBook);
    const progressPct =
      card.total > 0 ? Math.min(100, Math.round(((card.turn + card.skipped) / card.total) * 100)) : 0;
    return (
      <div className="studio-pane">
        <header>
          <h2>Ôn cấp tốc · Không cập nhật FSRS</h2>
          <button type="button" className="ash-btn" data-variant="ghost" onClick={close}>
            Thu lại
          </button>
        </header>
        <div className="studio-cram-telemetry">
          <p className="num">
            {card.total} mục · {card.turn} lượt đã ôn · {card.skipped} lượt bỏ qua
          </p>
          <svg
            className="studio-cram-progress"
            viewBox="0 0 100 6"
            width="100%"
            height="6"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <rect x="0" y="0" width="100" height="6" rx="0" className="studio-cram-track" />
            <rect x="0" y="0" width={progressPct} height="6" rx="0" className="studio-cram-fill" />
          </svg>
        </div>
        {isStrictExam && (
        <p role="status" className="m-0 text-label font-medium studio-notice" data-tone="warn">
          Đang trong chế độ Thi thử nghiêm ngặt: khóa mở câu hỏi, tạo thẻ Cloze và ôn cấp tốc.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {clozeNotice && (
        <p role="status" className="m-0 text-label studio-notice" data-tone="ok">
          {clozeNotice}
        </p>
      )}
        {card.id ? (
          card.occlusion ? (
            <ImageReview
              key={card.session + ':' + card.turn + ':' + card.skipped}
              id={card.id}
              version={card.version}
              front={card.front}
              busy={busy}
              onFlip={() => act('reveal')}
              skip={() => void act('skip')}
              repeat={(again) => void act(again ? 'again' : 'known')}
            />
          ) : (
            <section className="studio-list studio-cram-stage">
              <article className="studio-cram-card">
                <h3>{card.front}</h3>
                {card.back !== null && (
                  <div className="studio-cram-answer">
                    <p>{card.back}</p>
                  </div>
                )}
              </article>
            </section>
          )
        ) : (
          <div className="studio-cram-done">
            <h3>Đã hoàn tất phiên ôn</h3>
          </div>
        )}
        {card.id && (canOpenCardQuestion || canOpenCardPdf) && (
          <div className="studio-source-actions">
            {canOpenCardQuestion && cardSourceQuestionId !== null && onOpenQuestion && (
              <button
                type="button"
                className="ash-btn min-h-touch text-label"
                data-variant="secondary"
                data-size="sm"
                disabled={busy || isStrictExam}
                onClick={() => {
                  if (isStrictExam) return;
                  requestLeave(() => {
                    close();
                    onOpenQuestion(cardSourceQuestionId);
                  });
                }}
              >
                Xem câu hỏi nguồn
              </button>
            )}
            {canOpenCardPdf && cardSourceBookId !== null && cardSourcePageIndex !== null && onOpenBook && (
              <button
                type="button"
                className="ash-btn min-h-touch text-label"
                data-variant="secondary"
                data-size="sm"
                disabled={busy || isStrictExam}
                title={card.bookTitle ? `Mở sách: ${card.bookTitle}` : undefined}
                onClick={() => {
                  if (isStrictExam) return;
                  requestLeave(() => {
                    close();
                    onOpenBook(cardSourceBookId, cardSourcePageIndex, cardSourceHighlightId);
                  });
                }}
              >
                Xem PDF nguồn
              </button>
            )}
          </div>
        )}
        <footer>
          <button type="button" className="ash-btn" data-variant="secondary" {...studioAction.buttonProps('act:close')} onClick={() => void act('close')}>
            {card.id ? 'Bỏ phiên' : 'Đóng kết quả'}
          </button>
          {card.id &&
            !card.occlusion &&
            (card.back === null ? (
              <button type="button" className="ash-btn" data-variant="primary" {...studioAction.buttonProps('act:reveal')} onClick={() => void act('reveal')}>
                Hiện đáp án
              </button>
            ) : (
              <>
                <button type="button" className="ash-btn" data-variant="secondary" {...studioAction.buttonProps('act:again')} onClick={() => void act('again')}>
                  Ôn lại
                </button>
                <button type="button" className="ash-btn" data-variant="primary" {...studioAction.buttonProps('act:known')} onClick={() => void act('known')}>
                  Đã nhớ
                </button>
              </>
            ))}
        </footer>
      </div>
    );
  }
  if (plan)
    return (
      <div className="studio-pane">
        <h2>Ôn cấp tốc · Không cập nhật FSRS</h2>
        <p className="num">
          {plan.items.length} {cards ? 'thẻ' : 'câu'} · Đã loại {plan.removed} mục không còn hợp lệ
          {!cards && ' · Thêm ' + plan.added + ' bước để giữ đủ ca'}
        </p>
        <footer>
          <button type="button" className="ash-btn" data-variant="secondary" disabled={busy} onClick={() => setPlan(undefined)}>
            Quay lại
          </button>
          <button
            type="button"
            className="ash-btn"
            data-variant="primary"
            {...studioAction.buttonProps('start:confirm', !plan.items.length)}
            onClick={() => void start(plan)}
          >
            Bắt đầu
          </button>
        </footer>
      </div>
    );
  return (
    <div ref={paneRef} className="studio-pane studio-report">
      <div className="studio-report-head">
        <header className="studio-head-bar">
          <h2>Điểm yếu</h2>
          <RadioGroup className="studio-mode-switch ash-seg-group" aria-label="Loại nội dung">
            {[false, true].map((v) => (
              <Radio
                key={String(v)}
                className="ash-seg"
                checked={cards === v}
                disabled={busy}
                onClick={() => {
                  requestLeave(() => {
                    setClozeSeed(null);
                    setClozeNotice(null);
                    setOnlyWithoutCard(false);
                    reset();
                    setGroups([]);
                    setModule('');
                    setLesson('');
                    setCards(v);
                  });
                }}
              >
                {v ? 'Thẻ' : 'Câu hỏi'}
              </Radio>
            ))}
          </RadioGroup>
          <button type="button" className="ash-btn" data-variant="ghost" data-size="icon" aria-label="Đóng phân tích" onClick={() => requestLeave(close)}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        <fieldset className="studio-filters" disabled={busy}>
          <select
            aria-label={cards ? 'Bộ thẻ' : 'Chuyên đề'}
            value={module}
            onChange={(e) => {
              reset();
              setLesson('');
              setModule(e.target.value);
            }}
          >
            <option value="">{cards ? 'Mọi bộ thẻ' : 'Mọi chuyên đề'}</option>
            {Object.entries(page?.topics ?? {}).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          {!cards && (
            <select
              aria-label="Bài"
              value={lesson}
              onChange={(e) => {
                reset();
                setLesson(e.target.value);
              }}
            >
              <option value="">Mọi bài</option>
              {Object.entries(page?.lessons ?? {}).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          )}
          <div className="ash-filter-chips" role="group" aria-label="Nhóm tiêu chí">
            {(cards
              ? [
                  ['lapses', 'Khó nhớ'],
                  ['recent', 'Thẻ mới 7 ngày'],
                ]
              : kinds
            ).map(([id, name]) => (
              <button
                type="button"
                className="ash-chip"
                key={id}
                aria-pressed={groups.includes(id)}
                onClick={() => {
                  reset();
                  setGroups((old) => (old.includes(id) ? old.filter((g) => g !== id) : [...old, id]));
                }}
              >
                {name}
              </button>
            ))}
          </div>
        </fieldset>
        {page && !pending && (
          <p className="studio-summary num" role="status">
            {page.total} mục ·{' '}
            {cards
              ? page.samples + ' thẻ đang hoạt động'
              : page.samples +
                ' câu có đáp án · ' +
                page.skipped +
                ' lượt bỏ trống trong 30 ngày đến ' +
                new Date(page.asOf).toLocaleDateString('vi-VN') +
                (page.underSampled ? ' · ' + page.underSampled + ' chuyên đề chưa đủ 5 câu' : '')}
          </p>
        )}
        {isStrictExam && (
          <p role="status" className="m-0 text-label font-medium studio-notice" data-tone="warn">
            Đang trong chế độ Thi thử nghiêm ngặt: khóa mở câu hỏi, tạo thẻ Cloze và ôn cấp tốc.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {clozeNotice && (
          <p role="status" className="m-0 text-label studio-notice" data-tone="ok">
            {clozeNotice}
          </p>
        )}
        {!cards && page && !pending && page.rows.length > 0 && (
          <div className="studio-card-filter-bar">
            <RadioGroup aria-label="Lọc theo thẻ FSRS-5" className="ash-seg-group">
              <Radio
                checked={!filteredWithoutCard}
                className="ash-seg min-h-touch tabular-nums"
                disabled={busy}
                onClick={() => setOnlyWithoutCard(false)}
              >
                Tất cả ({visibleRows.length.toLocaleString('vi-VN')})
              </Radio>
              <Radio
                checked={filteredWithoutCard}
                className="ash-seg min-h-touch tabular-nums"
                disabled={busy || !withoutCardRows}
                onClick={() => setOnlyWithoutCard(true)}
              >
                Chưa có thẻ ({withoutCardRows ? withoutCardRows.length.toLocaleString('vi-VN') : '—'})
              </Radio>
            </RadioGroup>
            {!withoutCardRows && (
              <div className="studio-card-filter-status">
                <span role="status" className="text-label">
                  {countsError ? 'Chưa xác định số thẻ.' : 'Đang tải số thẻ…'}
                </span>
                {!countsLoading && countsError && (
                  <button
                    type="button"
                    className="ash-btn min-h-touch text-label"
                    data-variant="secondary"
                    data-size="sm"
                    onClick={() => setCountsRetrySeq((s) => s + 1)}
                  >
                    Thử lại
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <div className="studio-list" key={offset} aria-busy={pending}>
        {pending
          ? 'Đang tổng hợp…'
          : page &&
            (!page.total ? (
              <p>
                {!cards &&
                (page.samples < 5 || page.underSampled > 0) &&
                groups.every((g) => g === 'weak')
                  ? 'Chưa đủ dữ liệu. Mỗi chuyên đề cần ít nhất 5 câu đã trả lời.'
                  : 'Không có mục phù hợp. Thử bỏ bớt bộ lọc.'}
              </p>
            ) : visibleRows.length > 0 && displayedRows.length === 0 ? (
              <div className="studio-empty-filter">
                <p>Tất cả câu ở trang này đều đã có thẻ FSRS-5.</p>
                <button
                  type="button"
                  className="ash-btn min-h-touch text-label"
                  data-variant="secondary"
                  onClick={() => setOnlyWithoutCard(false)}
                >
                  Hiện tất cả
                </button>
              </div>
            ) : (
              displayedRows.map((r) => {
                const qid = resolveRowQuestionId(r, cards);
                const rowCardCount = !cards && qid !== null && cardCounts !== null ? (cardCounts[String(qid)] ?? 0) : 0;
                const sourceQuestionId = cards ? parsePositiveId(r.sourceQuestionId) : null;
                const sourceBookId = cards ? parseNonEmptyString(r.bookId) : null;
                const sourcePageIndex = cards ? parseNonNegativePageIndex(r.pageIndex) : null;
                const sourceHighlightId = cards ? parseNonEmptyString(r.sourceHighlightId) : null;
                const canOpenQuestion = !isStrictExam && sourceQuestionId !== null && Boolean(onOpenQuestion);
                const canOpenPdf =
                  !isStrictExam && sourceBookId !== null && sourcePageIndex !== null && Boolean(onOpenBook);
                const reasonParts = cards
                  ? r.reasons.filter((s) => s.trim().length > 0)
                  : r.reasons.map((s) => formatQuestionReasons([s])).filter((s) => s.trim().length > 0);
                return (
                  <article
                    key={r.id}
                    className="studio-item-card"
                    data-selected={selected.has(r.id) ? 'true' : undefined}
                  >
                    <label className="min-h-touch">
                      <input
                        type="checkbox"
                        disabled={busy || !!draft}
                        checked={selected.has(r.id)}
                        onChange={() =>
                          setSelected((old) => {
                            const next = new Map(old);
                            if (next.has(r.id)) next.delete(r.id);
                            else next.set(r.id, r);
                            return next;
                          })
                        }
                      />
                      <span className="num studio-item-content">
                        <small>
                          {r.topic}
                          {r.lesson && ' · ' + r.lesson}
                          {r.updated && ' · Câu đã cập nhật'}
                        </small>
                        <strong>{r.title}</strong>
                        {reasonParts.length > 0 && (
                          <span className="studio-reason-chips">
                            {reasonParts.map((part, idx) => (
                              <span key={`${r.id}-r-${idx}`} className="studio-reason-item">
                                {idx > 0 && <span className="sr-only">{' · '}</span>}
                                <span className="studio-reason-chip" data-tone={toneOfReason(part)}>
                                  {part}
                                </span>
                              </span>
                            ))}
                          </span>
                        )}
                        {!cards && qid !== null && rowCardCount > 0 && (
                          <span
                            className="studio-card-badge num"
                            data-testid={`studio-row-card-count-${qid}`}
                          >
                            Đã có {rowCardCount.toLocaleString('vi-VN')} thẻ
                          </span>
                        )}
                      </span>
                    </label>
                    {qid !== null && (
                      <div className="studio-row-actions">
                        {onOpenQuestion && (
                          <button
                            type="button"
                            className="ash-btn min-h-touch text-label"
                            data-variant="secondary"
                            data-size="sm"
                            disabled={busy || isStrictExam}
                            onClick={() => {
                              if (isStrictExam) {
                                setError('Đang trong chế độ Thi thử nghiêm ngặt: khóa mở câu hỏi.');
                                return;
                              }
                              requestLeave(() => {
                                close();
                                onOpenQuestion(qid);
                              });
                            }}
                          >
                            Mở câu hỏi
                          </button>
                        )}
                        <button
                          type="button"
                          className="ash-btn min-h-touch text-label"
                          data-variant="secondary"
                          data-size="sm"
                          {...studioAction.buttonProps(`cloze:${qid}`, isStrictExam)}
                          onClick={event => {
                            const trigger = event.currentTarget;
                            requestLeave(() => void handleOpenCloze(qid, trigger));
                          }}
                        >
                          {studioAction.activeKey === `cloze:${qid}` ? 'Đang tải…' : 'Tạo Cloze'}
                        </button>
                        <button
                          type="button"
                          data-testid={`studio-row-cram-${qid}`}
                          className="ash-btn min-h-touch text-label"
                          data-variant="ghost"
                          data-size="sm"
                          {...studioAction.buttonProps(`cram:${qid}`, !!draft || isStrictExam)}
                          title="Ôn cấp tốc · Không cập nhật FSRS"
                          aria-label={`Ôn cấp tốc câu hỏi ${qid} (Không cập nhật FSRS)`}
                          onClick={() => requestLeave(() => void handleCramQuestion(qid))}
                        >
                          {studioAction.activeKey === `cram:${qid}`
                            ? 'Đang mở…'
                            : 'Ôn cấp tốc'}
                        </button>
                      </div>
                    )}
                    {cards && (canOpenQuestion || canOpenPdf) && (
                      <div className="studio-row-actions">
                        {canOpenQuestion && sourceQuestionId !== null && onOpenQuestion && (
                          <button
                            type="button"
                            className="ash-btn min-h-touch text-label"
                            data-variant="secondary"
                            data-size="sm"
                            disabled={busy || isStrictExam}
                            onClick={() => {
                              if (isStrictExam) return;
                              requestLeave(() => {
                                close();
                                onOpenQuestion(sourceQuestionId);
                              });
                            }}
                          >
                            Xem câu hỏi nguồn
                          </button>
                        )}
                        {canOpenPdf && sourceBookId !== null && sourcePageIndex !== null && onOpenBook && (
                          <button
                            type="button"
                            className="ash-btn min-h-touch text-label"
                            data-variant="secondary"
                            data-size="sm"
                            disabled={busy || isStrictExam}
                            title={r.bookTitle ? `Mở sách: ${r.bookTitle}` : undefined}
                            onClick={() => {
                              if (isStrictExam) return;
                              requestLeave(() => {
                                close();
                                onOpenBook(sourceBookId, sourcePageIndex, sourceHighlightId);
                              });
                            }}
                          >
                            Xem PDF nguồn
                          </button>
                        )}
                      </div>
                    )}
                    <details>
                      <summary>
                        <span>Xem lại</span>
                        <ChevronDown size={16} className="ash-summary-chevron" aria-hidden="true" />
                      </summary>
                      {r.evidence}
                    </details>
                  </article>
                );
              })
            ))}
      </div>
      {clozeSeed && !isStrictExam && (
        <div
          ref={clozePanel}
          tabIndex={-1}
          className="studio-cloze"
        >
          <div className="studio-cloze-bar">
            <button
              type="button"
              className="ash-btn min-h-touch text-label"
              data-variant="ghost"
              data-size="sm"
              onClick={() => setClozeSeed(null)}
            >
              ← Quay lại danh sách
            </button>
            <span className="studio-cloze-context num">
              {clozeSeed.sourceQuestionId ? `Câu #${clozeSeed.sourceQuestionId}` : 'Tạo thẻ Cloze'}
              {clozeTitle ? ` · ${clozeTitle}` : ''}
            </span>
          </div>
          <InlineClozeDrawer
            seed={clozeSeed}
            compact={true}
            onClose={() => setClozeSeed(null)}
            onSaved={(savedCard) => {
              const savedQid = parsePositiveId(savedCard?.sourceQuestionId ?? clozeSeed?.sourceQuestionId);
              if (savedQid !== null) {
                setCardCounts((prev) =>
                  prev ? { ...prev, [String(savedQid)]: (prev[String(savedQid)] ?? 0) + 1 } : prev,
                );
              }
              setCountsRefreshSeq((s) => s + 1);
              setClozeNotice('Đã lưu thẻ Cloze vào FSRS.');
              onDataChanged?.();
            }}
          />
        </div>
      )}
      <footer>
        <span role="status" aria-atomic="true" className="num">Đã chọn {selected.size.toLocaleString('vi-VN')}</span>
        {!draft && (
          <>
            <button
              type="button"
              data-testid="studio-select-first-10"
              className="ash-btn min-h-touch"
              data-variant="secondary"
              disabled={busy || !displayedRows.length}
              onClick={selectFirstTen}
            >
              Chọn 10 mục đầu
            </button>
            <button type="button" className="ash-btn studio-select-page min-h-touch" data-variant="secondary"
              disabled={busy || !displayedRows.length} onClick={togglePage}>
              {checkedPage ? 'Bỏ chọn trang' : 'Chọn cả trang'}
            </button>
          </>
        )}
        {draft ? (
          <button
            type="button"
            className="ash-btn"
            data-variant="secondary"
            onClick={() => {
              requestLeave(() => {
                close();
                resume(draft);
              });
            }}
          >
            Quay lại phiên tạm
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <small className="text-caption studio-cram-hint">
              Ôn cấp tốc · Không cập nhật FSRS
            </small>
            <button
              type="button"
              className="ash-btn"
              data-variant="primary"
              title="Ôn cấp tốc · Không cập nhật FSRS"
              {...studioAction.buttonProps('start:plan', pending || !page || !selected.size || isStrictExam)}
              onClick={() => void start()}
            >
              Ôn cấp tốc
            </button>
          </div>
        )}
        {!!page && page.total > 50 && (
          <>
            <button
              type="button"
              className="ash-btn"
              data-variant="secondary"
              disabled={!offset || pending || busy}
              onClick={() => setOffset(offset - 50)}
            >
              Trước
            </button>
            <span className="num">
              {offset / 50 + 1}/{Math.ceil(page.total / 50)}
            </span>
            <button
              type="button"
              className="ash-btn"
              data-variant="secondary"
              disabled={offset + 50 >= page.total || pending || busy}
              onClick={() => setOffset(offset + 50)}
            >
              Sau
            </button>
          </>
        )}
      </footer>
    </div>
  );
}
