import { ChevronDown } from 'lucide-react';
import type { Content, Dose } from './model';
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
  return Array.from(groups.entries());
}

function shared(row: Row, key: 'purpose' | 'population' | 'route') {
  return row.every(d => d[key] === row[0][key]) ? row[0][key] : '';
}

function Amount({ dose, row }: { dose: Dose; row: Row }) {
  return (
    <div className="quick-amount" data-row={dose.rowId}>
      {!shared(row, 'purpose') && <span>{dose.purpose}</span>}
      {!shared(row, 'population') && <span>{dose.population}</span>}
      {!shared(row, 'route') && <small>{dose.route}</small>}
      <div>
        <strong>{dose.amount.value}</strong>{dose.unit && <small> {dose.unit}</small>}
      </div>
      <References ids={dose.amount.anchorIds} inColumn />
      <Notes notes={dose.notes} />
    </div>
  );
}

function DoseRow({ row, books }: { row: Row; books: string[] }) {
  const book = useBookName();
  const extra = row.filter(d => d.column === 'supplementary');
  return (
    <div className="quick-row">
      <div className="quick-purpose">
        <span>{shared(row, 'purpose')}</span>
        <small>{shared(row, 'route')}</small>
      </div>
      {(['first', 'second'] as const).map((column, index) => {
        const dose = row.find(d => d.column === column);
        return (
          <div className="quick-cell" key={column}>
            <span className="quick-column">{books[index]}</span>
            {dose ? <Amount dose={dose} row={row} /> : <span className="quick-empty">–</span>}
          </div>
        );
      })}
      {extra.map(dose => (
        <div className="quick-extra" key={dose.rowId}>
          <span>{book(dose.amount.sourceId)}</span>
          <Amount dose={dose} row={row} />
        </div>
      ))}
    </div>
  );
}

function Doses({ doses }: { doses: Dose[] }) {
  const book = useBookName();
  if (!doses.length) return null;
  const books = ['first', 'second'].map(column =>
    book(doses.find(d => d.column === column)?.amount.sourceId) ?? '–');
  // Một nhóm đã biên tập có thể có nhiều đường dùng và cả nguồn bổ sung.
  // Không suy ra đối tượng, gộp theo tên hay dùng nguồn phụ lấp ô trống.
  const rows = groupBy(doses, d => d.displayGroup).map(([, cells]) => cells);
  const render = (row: Row) => <DoseRow key={row[0].displayGroup} row={row} books={books} />;
  return (
    <section className="quick-doses" aria-label="Liều theo nguồn">
      <div className="quick-columns" aria-hidden="true">
        <div className="quick-purpose"><span>Chỉ định</span><span>Đường</span></div>
        <strong>{books[0]}</strong>
        <strong>{books[1]}</strong>
      </div>
      {groupBy(rows, row => shared(row, 'population')).map(([population, group]) => {
        const main = group.filter(row => row.some(d => d.level === 'primary'));
        const more = group.filter(row => row.every(d => d.level === 'additional'));
        return (
          <section key={population}>
            <h3>{population || 'Theo từng nguồn'}</h3>
            {(main.length ? main : more).map(render)}
            {main.length > 0 && more.length > 0 && (
              <details>
                <summary><ChevronDown size={16} aria-hidden="true" />Thêm {more.length} liều</summary>
                {more.map(render)}
              </details>
            )}
          </section>
        );
      })}
    </section>
  );
}

function Facts({ title, values }: { title: string; values: DrugContent['onset'] }) {
  const render = (value: DrugContent['onset'][number], index: number) => (
    <div className="quick-fact" key={index}>
      <span>{title}</span>
      <strong>{value.time.value}{value.unit && ' ' + value.unit}</strong>
      <div>{value.condition}<Notes notes={value.notes} /></div>
      <References ids={value.time.anchorIds} />
    </div>
  );
  const main = values.filter(value => value.level === 'primary');
  const more = values.filter(value => value.level === 'additional');
  return (
    <>
      {(main.length ? main : more).map(render)}
      {!!main.length && !!more.length && (
        <details>
          <summary><ChevronDown size={16} aria-hidden="true" />Thêm {more.length} mốc {title.toLowerCase()}</summary>
          {more.map(render)}
        </details>
      )}
    </>
  );
}

export function Drug({ content }: { content: DrugContent }) {
  return (
    <>
      <Facts title="Khởi phát" values={content.onset} />
      <Facts title="Thời gian tác dụng" values={content.duration} />
      {content.forms.map((form, index) => (
        <div className="quick-fact" key={index}>
          <span>Dạng thuốc</span>
          <div>{form.value}</div>
          <References ids={form.anchorIds} />
        </div>
      ))}
      <Doses doses={content.doses} />
      {!!content.cautions.length && <h3>Lưu ý</h3>}
      <Notes notes={content.cautions} />
      {content.missing.map((text, index) => <p key={index}>{text}</p>)}
    </>
  );
}
