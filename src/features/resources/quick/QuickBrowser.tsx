import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft } from 'lucide-react';
import { useBackLayer } from '../../../app/backStack';
import { useLargeTextZoom, usePaneWidth } from '../../../app/layout';
import { InlineStatus } from '../../../components/InlineStatus';
import { Radio, RadioGroup } from '../../../components/RadioGroup';
import { getStoreGeneration, isStoreGenerationCurrent } from '../../../lib/storeGeneration';
import { keys, message } from '../model';
import { categories, category, searchQuick, type Category } from './catalog';
import { quickGet, type QuickCatalog, type QuickDetail, type QuickSummary, type QuickTarget } from './model';
import type { LibraryJumpTarget } from '../../library/LibraryView';
import type { SourceSelection } from './useQuickPreview';
import { useSourceLayout } from './useSourceLayout';
import { QuickSourcePane } from './QuickSourcePane';
import { QuickArticle } from './QuickArticle';
import type { FlowPosition } from './QuickFlow';
import { detailId, ReadingFrame } from './ReadingFrame';
import './quick.css';

export type QuickPosition = {
  target?: QuickTarget;
  category?: Category;
  query?: string;
  menuTop?: number;
  articleTop?: number;
  expanded?: Set<string>;
  explanation?: string;
  flow?: FlowPosition;
  focus?: { id: string; offset: number; origin?: { id: string; offset: number; articleTop: number } };
};

export type QuickReturn = QuickPosition & { target: QuickTarget };
export type OpenQuickLibrary = (position: QuickReturn, target?: LibraryJumpTarget) => void;

function offset(panel: HTMLElement, button: HTMLElement) {
  return button.getBoundingClientRect().top - panel.getBoundingClientRect().top;
}

function restoreRow(panel: HTMLElement, point: NonNullable<QuickPosition['focus']>, focus: boolean) {
  if (point.origin) {
    panel.scrollTop = point.origin.articleTop;
    if (point.origin.id && panel.getClientRects().length) restoreRow(panel, point.origin, false);
  }
  const row = document.getElementById(point.id);
  if (row && panel.contains(row) && !row.closest('details:not([open]), [hidden], [inert]') &&
      (!panel.getClientRects().length || row.getClientRects().length > 0)) {
    if (row.closest('.quick-rail')) {
      if (focus) row.focus();
      return;
    }
    const top = panel.querySelector('.quick-columns')?.clientHeight ?? 0;
    const y = Math.max(top, Math.min(point.offset, panel.clientHeight - row.offsetHeight));
    panel.scrollTop += offset(panel, row) - y;
    if (focus) {
      row.focus({ preventScroll: true });
      if (row.closest('.quick-map')) row.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }
  } else if (focus) {
    panel.querySelector('h2')?.focus();
  }
}

type Props = {
  catalog: QuickCatalog;
  position: RefObject<QuickPosition>;
  onChange: () => void;
  onOpenR1: (item: QuickDetail) => void;
  onLibrary?: OpenQuickLibrary;
};

const searchLabel = 'Tìm thuốc, công thức, lưu đồ, khuyến cáo';

export function QuickBrowser({ catalog: { items, skipped }, position, onChange, onOpenR1, onLibrary }: Props) {
  const { target } = position.current;
  const first = items.find(item => item.kind === 'drug') ?? items[0];
  const initial = items.find(item => item.itemId === target?.itemId && item.revisionId === target.revisionId);
  const [kind, setKind] = useState(() => initial ? category(initial) : position.current.category ?? category(first));
  const [query, setQuery] = useState(position.current.query ?? '');
  const [selected, select] = useState(initial);
  const [retry, reload] = useState(0);
  const [detail, setDetail] = useState<QuickDetail>();
  const [error, report] = useState(target && !initial ? 'Mục này đã thay đổi. Hãy chọn lại trong danh mục.' : '');
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<string | undefined>(initial?.itemId);
  const composing = useRef(false);
  const restoreFocus = useRef(false);
  const keyboardOpen = useRef(false);
  const focusHeading = useRef(!!initial && !position.current.category);
  const width = usePaneWidth(root, true);
  const large = useLargeTextZoom();
  const [source, setSource] = useState<SourceSelection>();
  const sequence = useRef(0);
  const [expanded, setExpanded] = useState(() => new Set(position.current.expanded));
  const [pastHeading, setPastHeading] = useState(false);
  function toggleGroup(name: string, open: boolean) {
    setExpanded(previous => {
      if (previous.has(name) === open) return previous;
      const next = new Set(previous);
      if (open) next.add(name);
      else next.delete(name);
      return next;
    });
  }
  const [explanation, explain] = useState(initial ? position.current.explanation : undefined);
  function selectExplanation(key?: string) {
    if (explanation && !key) document.getElementById(detailId(explanation))?.focus();
    explain(key);
    position.current.explanation = key;
  }
  useLayoutEffect(() => {
    if (detail && explanation && !document.getElementById(detailId(explanation))) {
      explain(undefined);
      position.current.explanation = undefined;
    }
  }, [detail, expanded, explanation, position]);
  const point = useRef(position.current.focus);
  const layout = useSourceLayout(root, width, large);
  const scale = layout.rem;
  const docked = source && layout.mode !== 'full';
  const menuFits = width >= 53 * scale && !large;
  const split = menuFits && !source;
  const compact = !!selected && !menuFits;
  const tight = large || (width > 0 && width < 24 * scale);
  // Đo khung trước khi chia cột để tránh dao động sát ngưỡng.
  const wide = menuFits && width - 14.5 * scale - 56 >= 64 * scale;
  const active = source?.triggerId;
  function selectSource(next: Omit<SourceSelection, 'jumpSeq'>) {
    const panel = article.current;
    const button = document.getElementById(next.triggerId);
    if (!panel || !button || !panel.contains(button)) return;
    const origin = explanation && button.closest('aside.quick-explanation')
      ? document.getElementById(detailId(explanation)) : null;
    const inRail = button.closest('.quick-rail');
    point.current = {
      id: button.id, offset: offset(panel, button),
      origin: origin || inRail ? {
        id: origin?.id ?? '', offset: origin ? offset(panel, origin) : 0, articleTop: panel.scrollTop,
      } : undefined,
    };
    setSource({ ...next, jumpSeq: ++sequence.current });
  }
  useLayoutEffect(() => {
    const panel = article.current;
    if (!panel || !detail || !point.current) return;
    restoreRow(panel, point.current, !active);
    if (active && point.current.origin && docked && document.activeElement === document.body) {
      root.current?.querySelector<HTMLElement>('.quick-source.is-docked .quick-heading')?.focus({ preventScroll: true });
    }
    if (!active) {
      point.current = undefined;
      position.current.focus = undefined;
    }
  }, [detail, active, docked, layout.mode, layout.percent, layout.height, width, scale, position]);
  const searching = !!query.trim();
  const results = searching ? searchQuick(items, query) : items.filter(item => category(item) === kind);
  const groups = new Map<string, QuickSummary[]>();
  for (const item of results) {
    const name = searching ? categories[category(item)] + ' · ' + item.group : item.group;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(item);
  }

  useLayoutEffect(() => {
    if (menu.current) menu.current.scrollTop = position.current.menuTop ?? 0;
    if (!target && !position.current.category && split && !error) select(first);
    if (restoreFocus.current && !selected) {
      restoreFocus.current = false;
      const button = Array.from(menu.current?.querySelectorAll('button') ?? [])
        .find(node => node.dataset.item === trigger.current);
      (button ?? input.current)?.focus({ preventScroll: true });
    }
  }, [split, first, position, target, selected, error]);

  useLayoutEffect(() => {
    if (width || query || selected) position.current.category = kind;
    position.current.query = query;
    position.current.expanded = expanded;
    position.current.target = selected && {
      kind: 'quick', itemId: selected.itemId, revisionId: selected.revisionId,
    };
  }, [width, selected, kind, query, expanded, position]);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    const generation = getStoreGeneration();
    void Promise.resolve().then(async () => {
      if (!live) return;
      try {
        const next = await quickGet(selected);
        if (next.itemId !== selected.itemId || next.revisionId !== selected.revisionId ||
            next.kind !== selected.kind || next.content.kind !== selected.kind) throw 'stale_revision';
        if (live && isStoreGenerationCurrent(generation)) setDetail(next);
      } catch (e) {
        if (live) report(e === 'osce_active' ? message('pause_first') : message(e));
      }
    });
    return () => { live = false; };
  }, [selected, retry]);

  useLayoutEffect(() => {
    const panel = article.current;
    if (!panel) return;
    if (focusHeading.current && !root.current?.closest('[inert]') && !document.querySelector('dialog[open]:not(.is-docked)')) {
      panel.querySelector('h2')?.focus({ preventScroll: true });
      focusHeading.current = false;
    }
    if (detail && !position.current.focus && !point.current && !panel.contains(document.activeElement)) panel.scrollTop = position.current.articleTop ?? 0;
  }, [detail, selected, retry, position]);

  function choose(item?: QuickSummary, focus = true) {
    onChange();
    setPastHeading(false);
    report('');
    setSource(undefined);
    setExpanded(new Set());
    position.current.flow = undefined;
    explain(undefined);
    position.current.explanation = undefined;
    point.current = undefined;
    position.current.focus = undefined;
    position.current.articleTop = 0;
    if (article.current) article.current.scrollTop = 0;
    focusHeading.current = focus && !!item;
    if (item) setKind(category(item));
    setDetail(undefined);
    select(item);
    if (selected === item) reload(n => n + 1);
  }
  function back() {
    restoreFocus.current = true;
    choose();
  }
  function jump(to: 'title' | 'doses') {
    const target = article.current?.querySelector<HTMLElement>('#quick-' + to);
    if (!target) return;
    target.focus({ preventScroll: true });
    if (to === 'title') article.current!.scrollTop = 0;
    else target.scrollIntoView?.({ block: 'start', inline: 'nearest' });
  }
  const doseLink = detail?.content.kind === 'drug' && detail.content.doses.length > 0 && (
    <button className="ash-btn quick-dose-link" type="button" data-variant="ghost"
      aria-label="Bảng liều" aria-controls="quick-doses" title="Đến bảng liều" onClick={() => jump('doses')}>
      <ArrowDown size={16} aria-hidden="true" /><span>Bảng liều</span>
    </button>
  );
  useBackLayer(!!selected, () => {
    if (source) return 'pass';
    if (explanation) {
      selectExplanation();
      return 'handled';
    }
    const disclosure = article.current?.querySelector('details[open]');
    if (disclosure) {
      disclosure.removeAttribute('open');
      disclosure.querySelector('summary')?.focus();
      return 'handled';
    }
    if (split) return 'pass';
    back();
    return 'handled';
  });

  return (
    <>
      <RadioGroup className="rs-tabs quick-kinds" aria-label="Tra nhanh">
        {keys(categories).map(value => (
          <Radio key={value} checked={kind === value} onClick={() => {
            setKind(value);
            setQuery('');
            position.current.menuTop = 0;
            if (menu.current) menu.current.scrollTop = 0;
            choose(split ? items.find(item => category(item) === value) : undefined, false);
          }}>{categories[value]}</Radio>
        ))}
      </RadioGroup>
      {compact && (
        <nav className="quick-compact-bar" aria-label="Điều hướng bài" data-scrolled={pastHeading || undefined}
          data-tight={tight || undefined}>
          <button type="button" className="ash-btn quick-index" data-variant="ghost"
            aria-label="Danh mục" title="Danh mục" onClick={back}>
            <ChevronLeft size={16} aria-hidden="true" /><span>Danh mục</span>
          </button>
          {pastHeading && (
            <button type="button" className="ash-btn quick-current" data-variant="ghost"
              aria-label={selected.title + ' · Về đầu bài'} onClick={() => jump('title')}>
              <span>{selected.title}</span><ArrowUp size={16} aria-hidden="true" />
            </button>
          )}
          {doseLink}
        </nav>
      )}
      <div ref={root} className="quick-layout" data-split={split && !!selected} data-wide={split}
        data-reader={docked ? layout.mode : undefined}>
        {(split || !selected) && (
          <nav className="rs-menu quick-menu" aria-label="Danh mục Tra nhanh">
            <input ref={input} type="search" className="rs-compact-ctl" aria-label={searchLabel}
              placeholder={large || width < 17 * scale ? 'Tìm mục' : searchLabel} value={query}
              onCompositionStart={() => { composing.current = true; }}
              onCompositionEnd={() => { composing.current = false; }}
              onChange={event => {
                setQuery(event.target.value);
                position.current.menuTop = 0;
                if (menu.current) menu.current.scrollTop = 0;
                if (!split && (selected || error)) choose();
              }}
              onKeyDown={event => {
                if (event.key !== 'Enter' || event.repeat || event.shiftKey || event.ctrlKey ||
                    event.altKey || event.metaKey || composing.current || event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229 || !searching || results.length !== 1) return;
                event.preventDefault();
                keyboardOpen.current = true;
                trigger.current = undefined;
                choose(results[0]);
              }} />
            <p role="status" className="quick-status">
              {!results.length ? 'Không tìm thấy mục phù hợp.' : searching ? results.length + ' kết quả' : ''}
              {skipped > 0 && <span>Không mở được {skipped} mục.</span>}
            </p>
            {error && !selected && <p role="alert">{error}</p>}
            <div ref={menu} className="quick-list" onScroll={event => { position.current.menuTop = event.currentTarget.scrollTop; }}>
              {Array.from(groups, ([name, group]) => (
                <section key={name}>
                  <h3>{name}</h3>
                  {group.map(item => (
                    <button key={item.itemId} type="button" className="ash-btn quick-entry"
                      data-variant="ghost" aria-current={selected === item || undefined}
                      data-item={item.itemId} onClick={event => {
                        keyboardOpen.current = event.isTrusted && event.detail === 0;
                        trigger.current = item.itemId;
                        choose(item);
                      }}>
                      {item.title}
                      {(searching || item.kind !== 'drug') && item.aliases[0] && <small>{item.aliases[0]}</small>}
                    </button>
                  ))}
                </section>
              ))}
            </div>
          </nav>
        )}
        {selected && (
          <article key={selected.itemId} ref={article} className="ash-paper-surface quick-page"
            aria-label={selected.title} tabIndex={0}
            onScroll={event => {
              const panel = event.currentTarget;
              position.current.articleTop = panel.scrollTop;
              const heading = panel.querySelector('h2');
              if (heading) {
                const past = panel.scrollTop > 0 && heading.getBoundingClientRect().bottom <= panel.getBoundingClientRect().top;
                if (past !== pastHeading) setPastHeading(past);
              }
              const row = active && document.getElementById(active);
              if (row && !point.current?.origin && !row.closest('.quick-rail')) {
                point.current = { id: row.id, offset: offset(panel, row) };
              }
            }}>
            <ReadingFrame kind={selected.kind} wide={wide} item={detail} preview={!!source}
              selected={explanation} select={selectExplanation}>
              <header>
                <h2 id="quick-title" tabIndex={-1} data-keyboard={keyboardOpen.current || undefined}>{selected.title}</h2>
                {detail && <span>{detail.content.kind === 'drug' ? detail.content.class.value
                  : detail.content.kind === 'guideline' ? detail.content.organization
                  : detail.kind === 'score' ? 'Thang điểm' : detail.aliases[0]}</span>}
                {split && doseLink}
                {!split && !compact && <button type="button" className="ash-btn" data-variant="ghost" onClick={back}>Danh mục</button>}
              </header>
              {detail ? <QuickArticle item={detail} onOpenR1={onOpenR1} active={active} tight={tight}
                flow={{
                  initial: position.current.flow,
                  onRemember: next => {
                    const previous = position.current.flow;
                    if (explanation && previous && (previous.trail !== next.trail || (next.mode === 'map' && next.zoom < 1) ||
                        (next.mode === 'step' && explanation !== 'step:' + next.trail.at(-1)))) {
                      explain(undefined);
                      position.current.explanation = undefined;
                    }
                    position.current.flow = next;
                  },
                  preferMap: !large && width - (menuFits ? 14.5 * scale : 0) - 56 >= 50 * scale,
                }}
                onSelect={selectSource} expanded={expanded} toggleGroup={toggleGroup} /> : (
                <InlineStatus busy={!error} busyLabel="Đang mở…" error={error || null} errorFormatted
                  action={error && <button type="button" className="ash-btn" data-variant="secondary"
                    onClick={() => choose(selected)}>Thử lại</button>} />
              )}
            </ReadingFrame>
          </article>
        )}
        {docked && layout.divider}
        {source && (
          <QuickSourcePane selection={source} fullScreen={!docked} onClose={() => setSource(undefined)}
            onLibrary={onLibrary && (jump => {
              const target = position.current.target;
              if (!target) return;
              onLibrary({
                ...position.current, target,
                articleTop: article.current?.scrollTop, focus: point.current,
              }, jump);
            })} />
        )}
      </div>
    </>
  );
}
