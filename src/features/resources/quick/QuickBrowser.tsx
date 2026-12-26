import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useBackLayer } from '../../../app/backStack';
import { useLargeTextZoom, usePaneWidth } from '../../../app/layout';
import { InlineStatus } from '../../../components/InlineStatus';
import { Radio, RadioGroup } from '../../../components/RadioGroup';
import { getStoreGeneration, isStoreGenerationCurrent } from '../../../lib/storeGeneration';
import { keys, message } from '../model';
import { categories, category, searchQuick, type Category } from './catalog';
import { quickGet, type QuickCatalog, type QuickDetail, type QuickSummary, type QuickTarget } from './model';
import { QuickArticle } from './QuickArticle';
import './quick.css';

export type QuickPosition = {
  target?: QuickTarget;
  category?: Category;
  query?: string;
  menuTop?: number;
  articleTop?: number;
};

type Props = {
  catalog: QuickCatalog;
  position: RefObject<QuickPosition>;
  onChange: () => void;
  onOpenR1: (item: QuickDetail) => void;
};

const searchLabel = 'Tìm thuốc, công thức, lưu đồ';

export function QuickBrowser({ catalog: { items, skipped }, position, onChange, onOpenR1 }: Props) {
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
  const scale = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const split = width >= 53 * scale && !large;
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
    position.current.target = selected && {
      kind: 'quick', itemId: selected.itemId, revisionId: selected.revisionId,
    };
  }, [width, selected, kind, query, position]);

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
    if (detail) panel.scrollTop = position.current.articleTop ?? 0;
  }, [detail, selected, retry, position]);

  function choose(item?: QuickSummary, focus = true) {
    onChange();
    report('');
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
  useBackLayer(!!selected && !split, () => {
    const disclosure = article.current?.querySelector('details[open]');
    if (disclosure) {
      disclosure.removeAttribute('open');
      disclosure.querySelector('summary')?.focus();
    } else back();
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
      <div ref={root} className="quick-layout" data-split={split && !!selected} data-wide={split}>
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
            onScroll={event => { position.current.articleTop = event.currentTarget.scrollTop; }}>
            <div className="quick-body" data-kind={selected.kind}>
              <header>
                <h2 tabIndex={-1} data-keyboard={keyboardOpen.current || undefined}>{selected.title}</h2>
                {detail && <span>{detail.content.kind === 'drug' ? detail.content.class.value
                  : detail.kind === 'score' ? 'Thang điểm' : detail.aliases[0]}</span>}
                {!split && <button type="button" className="ash-btn" data-variant="ghost" onClick={back}>Danh mục</button>}
              </header>
              {detail ? <QuickArticle item={detail} onOpenR1={onOpenR1} /> : (
                <InlineStatus busy={!error} busyLabel="Đang mở…" error={error || null} errorFormatted
                  action={error && <button type="button" className="ash-btn" data-variant="secondary"
                    onClick={() => choose(selected)}>Thử lại</button>} />
              )}
            </div>
          </article>
        )}
      </div>
    </>
  );
}
