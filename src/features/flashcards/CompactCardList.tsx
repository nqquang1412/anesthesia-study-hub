import { Fragment, memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, ReactNode, RefObject } from 'react';
import { useBackLayer } from '../../lib/backStack';
import { shouldIgnoreGlobalShortcut } from '../../lib/keyboard';
import type { FlashcardRecord } from '../../lib/tauriApi';
import { busyButtonProps, useDelayedBusy } from '../../lib/useDelayedBusy';
import { isImage } from '../studio/ImageReview';
import { ClozeContentText } from './SwipeableClozeStack';
import './clozeReview.css';

export function stationId(source: unknown) {
  return (source as { osce?: { itemId?: string } } | null)?.osce?.itemId;
}

export function cardTypeLabel(card: FlashcardRecord) {
  if (isImage(card.sourceRef)) return 'Che vùng ảnh';
  return card.cardType === 'cloze' ? 'Cloze' : 'Thẻ cơ bản';
}

export function cardFrontText(front: string) {
  return front.replace(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi, '')
    .replace(/\{\{\.\.\.\}\}/g, '[…]').replace(/\s+/g, ' ').trim();
}

const rowId = (id: string) => `fc-row-${id}`;

// Danh sách bắt sự kiện chung, nên di chuyển một dòng không vẽ lại các dòng khác.
const Row = memo(function Row({ card, index, selected, active, focused, showDeck }: {
  card: FlashcardRecord;
  index: number;
  selected: boolean;
  active: boolean;
  focused: boolean;
  showDeck: boolean;
}) {
  return (
    <div
      role="option"
      id={rowId(card.id)}
      data-card-id={card.id}
      data-active={active || undefined}
      data-focused-card={focused ? 'true' : undefined}
      aria-selected={selected}
      className="fc-compact-row"
    >
      <span className="fc-compact-front">
        {card.cardType === 'cloze' && !isImage(card.sourceRef)
          ? <ClozeContentText template={card.clozeTemplate ?? card.front} revealed={true} />
          : cardFrontText(card.front) || `Thẻ số ${index + 1}`}
      </span>
      {card.isSuspended && <span className="fc-suspended-badge rounded-sm px-2 font-medium">Đang tạm hoãn</span>}
      <span className="fc-text-muted">{cardTypeLabel(card)}</span>
      {showDeck && <span className="fc-compact-deck fc-text-secondary">{card.deckName}</span>}
    </div>
  );
});

export interface CompactCardListProps {
  cards: FlashcardRecord[];
  showDeck: boolean;
  focusedCardId: string | null;
  /** Nơi nhận focus khi danh sách không còn thẻ nào. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  deleteProgress: { done: number; total: number } | null;
  /** Xóa lần lượt, trả về các thẻ đã xóa được. */
  onDelete: (ids: string[]) => Promise<ReadonlySet<string>>;
  /** Thao tác khi đang chọn đúng một thẻ. */
  renderActions: (card: FlashcardRecord) => ReactNode;
  onSelectionChange: () => void;
  /** Báo thẻ đang xem chi tiết cho khung Master–Detail (nếu có). */
  onActiveCardChange?: (cardId: string | null) => void;
  /** Nội dung khi danh sách trống. */
  children: ReactNode;
}

/**
 * Danh sách một dòng mỗi thẻ, chọn nhiều theo mẫu listbox. Focus luôn ở khung danh sách,
 * dòng đang trỏ báo qua aria-activedescendant nên xóa dòng không làm rơi focus.
 * Nơi gọi đổi key theo bộ lọc: thẻ khuất khỏi màn không bao giờ còn được chọn.
 */
export function CompactCardList({
  cards,
  showDeck,
  focusedCardId,
  fallbackFocusRef,
  deleteProgress,
  onDelete,
  renderActions,
  onSelectionChange,
  onActiveCardChange,
  children,
}: CompactCardListProps) {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(focusedCardId ? [focusedCardId] : []),
  );
  const [activeId, setActiveId] = useState<string | null>(focusedCardId);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState('');
  const anchorId = useRef<string | null>(focusedCardId);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef(false);

  const deleting = deleteProgress !== null;
  const showDeleting = useDelayedBusy(deleting);
  const selected = cards.filter((card) => selectedIds.has(card.id));
  // Thẻ của trạm OSCE chỉ xóa cùng trạm.
  const deletable = selected.filter((card) => !stationId(card.sourceRef));
  const kept = selected.length - deletable.length;
  const activeIndex = Math.max(0, cards.findIndex((card) => card.id === activeId));
  const active = cards[activeIndex];
  const inspectedId = selected.length === 1 ? selected[0].id : (active?.id ?? null);

  useEffect(() => {
    onActiveCardChange?.(inspectedId);
  }, [inspectedId, onActiveCardChange]);

  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    // Chỉ nhận lại focus khi nút vừa bấm đã biến mất, không giành của phần khác.
    if (document.activeElement && document.activeElement !== document.body) return;
    (listRef.current ?? fallbackFocusRef.current)?.focus({ preventScroll: true });
  }, [cards, confirming, fallbackFocusRef]);

  const select = (ids: Iterable<string>) => {
    setSelectedIds(new Set(ids));
    setConfirming(false);
    setNotice('');
    onSelectionChange();
  };

  const closeConfirm = () => {
    restoreFocus.current = true;
    setConfirming(false);
  };

  useBackLayer(selected.length > 0, () => {
    if (deleting) return 'handled';
    if (confirming) closeConfirm();
    else select([]);
    return 'handled';
  });

  const moveTo = (index: number) => {
    const card = cards[index];
    setActiveId(card.id);
    const row = document.getElementById(rowId(card.id));
    if (typeof row?.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
    return card.id;
  };

  const selectRange = (index: number, add: boolean) => {
    const found = cards.findIndex((card) => card.id === anchorId.current);
    const from = found < 0 ? activeIndex : found;
    anchorId.current = cards[from].id;
    const range = cards.slice(Math.min(from, index), Math.max(from, index) + 1).map((card) => card.id);
    select(add ? [...selected.map((card) => card.id), ...range] : range);
  };

  const toggle = (id: string) => {
    anchorId.current = id;
    const next = new Set(selected.map((card) => card.id));
    if (!next.delete(id)) next.add(id);
    select(next);
  };

  const rowIndex = (event: MouseEvent) => {
    const row = event.target instanceof Element && event.target.closest<HTMLElement>('[role="option"]');
    return row ? cards.findIndex((card) => card.id === row.dataset.cardId) : -1;
  };

  const onClick = (event: MouseEvent) => {
    const index = rowIndex(event);
    if (index < 0 || deleting) return;
    const id = cards[index].id;
    const add = event.ctrlKey || event.metaKey;
    if (event.shiftKey) selectRange(index, add);
    else if (add) toggle(id);
    else {
      anchorId.current = id;
      select([id]);
    }
    setActiveId(id);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (deleting || event.altKey || event.target !== event.currentTarget ||
        shouldIgnoreGlobalShortcut(event.nativeEvent, document.activeElement, false)) return;
    const ctrl = event.ctrlKey || event.metaKey;
    const last = cards.length - 1;
    const target = {
      ArrowUp: Math.max(0, activeIndex - 1),
      ArrowDown: Math.min(last, activeIndex + 1),
      Home: 0,
      End: last,
    }[event.key];

    if (target !== undefined) {
      // Lần đầu vào danh sách, mũi tên chọn chính dòng đang trỏ thay vì bỏ qua nó.
      const first = !activeId && !event.shiftKey && event.key.startsWith('Arrow');
      const index = first ? activeIndex : target;
      if (event.shiftKey) selectRange(index, ctrl);
      const id = moveTo(index);
      if (!event.shiftKey && !ctrl) {
        anchorId.current = id;
        select([id]);
      }
    } else if (event.key === ' ') {
      if (event.shiftKey) selectRange(activeIndex, ctrl);
      else toggle(active.id);
      setActiveId(active.id);
    } else if (ctrl && !event.shiftKey && event.key.toLowerCase() === 'a') {
      select(cards.map((card) => card.id));
    } else if (event.key === 'Delete' && !ctrl && !event.shiftKey) {
      if (deletable.length > 0 && !event.repeat) setConfirming(true);
    } else return;
    event.preventDefault();
  };

  const confirmDelete = async () => {
    if (deleting) return;
    const firstIndex = cards.indexOf(deletable[0]);
    const deleted = await onDelete(deletable.map((card) => card.id));
    const stays = (card: FlashcardRecord) => !deleted.has(card.id);
    const next = cards.slice(firstIndex).find(stays) ?? cards.slice(0, firstIndex).filter(stays).pop();
    const nextId = next?.id ?? null;
    anchorId.current = nextId;
    restoreFocus.current = true;
    setActiveId(nextId);
    // Thẻ chưa xóa được vẫn đang chọn.
    setSelectedIds((prev) => new Set([...prev].filter((id) => !deleted.has(id))));
    setNotice(deleted.size === deletable.length ? `Đã xóa ${deleted.size} thẻ` : '');
    setConfirming(false);
  };

  return (
    <div className="fc-compact fc-card-surface rounded-xl border">
      <div className="fc-compact-bar" role="group" aria-label="Thao tác với thẻ đã chọn">
        <span role="status" className="num font-medium">
          {notice || (selected.length > 0 ? `Đã chọn ${selected.length} thẻ` : '')}
        </span>
        {selected.length === 0 && !notice && cards.length > 1 && (
          <span className="fc-text-muted">Giữ Ctrl hoặc Shift để chọn nhiều thẻ</span>
        )}
        {kept > 0 && selected.length > 1 && (
          <span className="fc-text-muted num">{kept} thẻ của trạm OSCE được giữ lại</span>
        )}
        <div
          className="fc-compact-actions"
          onClickCapture={() => { restoreFocus.current = true; }}
        >
          {confirming || deleting ? (
            <Fragment key="confirm">
              <button
                type="button"
                aria-disabled={deleting || undefined}
                {...busyButtonProps(showDeleting)}
                onClick={() => void confirmDelete()}
                className="ash-btn min-h-touch num"
                data-variant="danger"
                data-size="sm"
              >
                {showDeleting && deleteProgress
                  ? `Đang xóa ${deleteProgress.done}/${deleteProgress.total}`
                  : `Xác nhận xóa ${deleteProgress?.total ?? deletable.length} thẻ`}
              </button>
              {!deleting && (
                <button
                  type="button"
                  autoFocus
                  onClick={closeConfirm}
                  className="ash-btn min-h-touch"
                  data-variant="ghost"
                  data-size="sm"
                >
                  Hủy
                </button>
              )}
            </Fragment>
          ) : (
            <Fragment key="actions">
              {selected.length === 1 && renderActions(selected[0])}
              {deletable.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirming(true)}
                  className="ash-btn min-h-touch num"
                  data-variant="ghost"
                  data-size="sm"
                >
                  Xóa {deletable.length} thẻ
                </button>
              )}
            </Fragment>
          )}
        </div>
      </div>

      {cards.length === 0 ? children : (
        <div
          ref={listRef}
          role="listbox"
          tabIndex={0}
          aria-label="Thẻ ghi nhớ"
          aria-multiselectable="true"
          aria-activedescendant={rowId(active.id)}
          aria-keyshortcuts="Control+A Delete"
          className="fc-compact-list"
          onMouseDown={(event) => {
            const index = rowIndex(event);
            if (index >= 0 && !deleting && !event.shiftKey) setActiveId(cards[index].id);
          }}
          onClick={onClick}
          onKeyDown={onKeyDown}
        >
          {cards.map((card, index) => (
            <Row
              key={card.id}
              card={card}
              index={index}
              selected={selectedIds.has(card.id)}
              active={index === activeIndex}
              focused={card.id === focusedCardId}
              showDeck={showDeck}
            />
          ))}
        </div>
      )}
    </div>
  );
}
