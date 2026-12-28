import { ChevronDown } from 'lucide-react';
import { Explanation } from './ReadingFrame';
import type { Content, Dose } from './model';
import { inlineText } from './inlineText';
import { Notes, References, useBookName } from './References';

type DrugContent = Extract<Content, { kind: 'drug' }>;
type Row = Dose[];

function groupBy<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = key(item);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(item);
  }
  return groups;
}

function shared(row: Row, key: 'purpose' | 'route') {
  return row.every(d => d[key] === row[0][key]) ? row[0][key] : '';
}

const groups = ['Liều chung', 'Người lớn', 'Trẻ em', 'Sản khoa'];
function populationGroup({ population }: Dose) {
  const name = population.toLowerCase();
  if (/^(người lớn|trên 60 tuổi)( |$)/.test(name)) return groups[1];
  if (/^(trẻ|nhũ nhi)( |$)/.test(name)) return groups[2];
  if (/^(sản phụ|thai nhi)( |$)/.test(name)) return groups[3];
  // Vẫn in nguyên đối tượng cụ thể dưới chỉ định, không đoán tuổi.
  return groups[0];
}

function routeLabel(route: string) {
  return route.toLowerCase() === 'không nêu' ? '' : route;
}

function Amount({ dose, row }: { dose: Dose; row: Row }) {
  const { amount, unit } = dose;
  return (
    <div className="quick-amount" data-row={dose.rowId}>
      {!shared(row, 'purpose') && <span>{inlineText(dose.purpose)}</span>}
      {!shared(row, 'route') && routeLabel(dose.route) && <small>{dose.route}</small>}
      <div className="quick-quantity">
        {unit ? <><strong>{amount.value}</strong> <small>{unit}</small></> : <span>{inlineText(amount.value)}</span>}
        <References ids={amount.anchorIds} rowId={dose.rowId} inColumn
          context={[dose.purpose, dose.population, routeLabel(dose.route)].filter(Boolean).join(' · ')} />
      </div>
      <Notes notes={dose.notes} rowId={dose.rowId} />
    </div>
  );
}

function DoseRow({ row, books }: { row: Row; books: string[] }) {
  const book = useBookName();
  const extra = row.filter(d => d.column === 'supplementary');
  const population = row[0].population;
  const specific = !['không nêu', 'người lớn', 'trẻ em'].includes(population.toLowerCase());
  const purpose = shared(row, 'purpose');
  const route = routeLabel(shared(row, 'route'));
  return (
    <>
      <div role="row" className="quick-row">
        <div role="rowheader" className="quick-purpose">
          <span>{inlineText(purpose)}</span>
          {route && <small>{route}</small>}
          {specific && <small className="quick-population">{inlineText(population)}</small>}
          <Explanation id={'dose:' + row[0].rowId}
            title={[purpose || row[0].purpose, specific && population, route].filter(Boolean).join(' · ')}
            ids={row.flatMap(d => [...d.amount.anchorIds, ...d.notes.flatMap(n => n.anchorIds)])} />
        </div>
        {(['first', 'second'] as const).map((column, index) => {
          const dose = row.find(d => d.column === column);
          return (
            <div role="cell" className="quick-cell" key={column}>
              <span className="quick-column" aria-hidden="true">{books[index]}</span>
              {dose ? <Amount dose={dose} row={row} /> : <span className="quick-empty">–</span>}
            </div>
          );
        })}
      </div>
      {extra.map(dose => (
        <div role="row" className="quick-extra" key={dose.rowId}>
          <span role="rowheader" className="sr-only">{purpose} {specific && population} {route}</span>
          <div role="cell" aria-colspan={2}>
            <span>{book(dose.amount.sourceId)}</span>
            <Amount dose={dose} row={row} />
          </div>
        </div>
      ))}
    </>
  );
}

export type Expansion = {
  expanded: ReadonlySet<string>;
  toggleGroup: (name: string, open: boolean) => void;
};

function DoseGroup({ name, doses, books, expanded: groupsOpen, toggleGroup }: Expansion & { name: string; doses: Dose[]; books: string[] }) {
  const expanded = groupsOpen.has(name);
  // Một mã hiển thị không được ghép các đối tượng khác nhau vào cùng hàng.
  const rows = Array.from(groupBy(doses, d => JSON.stringify([d.population, d.displayGroup])));
  const main = rows.filter(([, row]) => row.some(d => d.level === 'primary'));
  const more = rows.filter(([, row]) => row.every(d => d.level === 'additional'));
  const collapse = main.length > 0 && more.length > 1;
  const render = ([key, row]: [string, Row]) => <DoseRow key={key} row={row} books={books} />;
  return (
    <div role="rowgroup" aria-label={name}>
      <div role="row"><div role="cell" aria-colspan={3}><h3>{name}</h3></div></div>
      {main.map(render)}
      {collapse && (
        <div role="row"><div role="cell" aria-colspan={3}>
          <button type="button" className="ash-btn quick-more" data-variant="ghost"
            aria-expanded={expanded} onClick={() => toggleGroup(name, !expanded)}>
            <ChevronDown size={16} aria-hidden="true" />{expanded ? 'Thu gọn' : 'Thêm ' + more.length + ' liều'}
          </button>
        </div></div>
      )}
      {(!collapse || expanded) && more.map(render)}
    </div>
  );
}

function Doses({ doses, ...expansion }: Expansion & { doses: Dose[] }) {
  const book = useBookName();
  if (!doses.length) return null;
  const books = ['first', 'second'].map(column =>
    book(doses.find(d => d.column === column)?.amount.sourceId) ?? '–');
  const byPopulation = groupBy(doses, populationGroup);
  return (
    <div className="quick-doses" role="table" aria-label="Liều theo nguồn">
      <div role="row" className="quick-columns">
        <div role="columnheader" className="quick-purpose"><span>Chỉ định</span><span>Đường</span></div>
        <strong role="columnheader">{books[0]}</strong>
        <strong role="columnheader">{books[1]}</strong>
      </div>
      {groups.map(name => {
        const values = byPopulation.get(name);
        return values && <DoseGroup key={name} name={name} doses={values} books={books} {...expansion} />;
      })}
    </div>
  );
}

function Facts({ content, expanded, toggleGroup }: Expansion & { content: DrugContent }) {
  const sections = [
    { title: 'Khởi phát', values: content.onset },
    { title: 'Thời gian tác dụng', values: content.duration },
  ];
  function times(additional: boolean) {
    return sections.map(({ title, values }) => {
      const primary = values.some(value => value.level === 'primary');
      return values.filter(value => (primary && value.level === 'additional') === additional)
        .map((value, index) => (
          <div className="quick-fact" key={title + index}>
            <span>{!index && title}</span>
            <strong>{inlineText(value.time.value)}{value.unit && <> <span className="quick-unbroken">{value.unit}</span></>}</strong>
            <div>{inlineText(value.condition)}<Notes notes={value.notes} rowId={title + additional + index} /></div>
            <References ids={value.time.anchorIds} rowId={title + additional + index} context={title + " " + value.condition} />
          </div>
        ));
    }).flat();
  }
  const more = times(true);
  return (
    <>
      <div className="quick-facts">
        {times(false)}
        {content.forms.map((form, index) => (
          <div className="quick-fact" key={index}>
            <span>{!index && 'Dạng thuốc'}</span>
            <div>{inlineText(form.value)}</div>
            <References ids={form.anchorIds} rowId={"form:" + index} context="Dạng thuốc" />
          </div>
        ))}
      </div>
      {!!more.length && (
        <details open={expanded.has('times')} onToggle={e => toggleGroup('times', e.currentTarget.open)}>
          <summary><ChevronDown size={16} aria-hidden="true" />Thêm {more.length} mốc thời gian</summary>
          <div className="quick-facts">{more}</div>
        </details>
      )}
    </>
  );
}

export function Drug({ content, ...expansion }: Expansion & { content: DrugContent }) {
  return (
    <>
      <Facts content={content} {...expansion} />
      <Doses doses={content.doses} {...expansion} />
      {!!content.cautions.length && <h3>Lưu ý</h3>}
      <Notes notes={content.cautions} rowId="caution" />
    </>
  );
}
