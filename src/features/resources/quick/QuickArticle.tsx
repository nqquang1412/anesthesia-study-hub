import type { ReactNode } from 'react';
import { QuickFlow, type FlowProps } from './QuickFlow';
import { quantityText } from './quantityText';
import { Drug, type Expansion } from './Drug';
import { GuidelineView } from './GuidelineView';
import { Examples, Explanation } from './ReadingFrame';
import './formula.css';
import { Notes, ReferenceProvider, References, type ReferenceProps } from './References';
import type { Content, Expression, Lookup, QuickDetail } from './model';

function LookupTable({ title, rows }: { title: string; rows: Lookup[] }) {
  if (!rows.length) return null;
  return (
    <>
      <h3>{title}</h3>
      <dl>
        {rows.map((row, index) => (
          <div className="quick-pair" key={index}>
            <dt>{row.label}</dt>
            <dd><strong>{row.value}</strong> <References ids={row.anchorIds} rowId={title + index} context={row.label} /></dd>
          </div>
        ))}
      </dl>
    </>
  );
}

const operators = { add: '+', subtract: '−', multiply: '×', divide: '÷' };

function expression(node: Expression, citations: Lookup[], precedence = 0, path = 'case'): ReactNode {
  switch (node.kind) {
    case 'symbol': return <i>{node.id}</i>;
    case 'coefficient':
      if (!citations.some(c => c.label === node.value && c.value === (node.unit ?? '') &&
          JSON.stringify(c.anchorIds) === JSON.stringify(node.anchorIds))) {
        citations.push({ label: node.value, value: node.unit ?? '', anchorIds: node.anchorIds });
      }
      return node.value;
    case 'sqrt': return <>√({expression(node.operand, citations, 0, path)})</>;
    case 'cases':
      return (
        <span className="quick-cases">
          {node.branches.map((branch, index) => (
            <span key={index}>
              <span>{branch.condition} <References ids={branch.anchorIds} rowId={path + ':' + index} context={branch.condition} /></span>
              <span className="quick-branch-expression">{expression(branch.expression, citations, 0, path + ':' + index)}</span>
            </span>
          ))}
        </span>
      );
    case 'binary': {
      const fraction = node.op === 'divide';
      const rank = node.op === 'multiply' ? 2 : 1;
      const nested = rank < precedence;
      const left = expression(node.left, citations, fraction ? 0 : rank, path + 'L');
      const right = expression(node.right, citations, fraction ? 0 : rank + Number(node.op === 'subtract'), path + 'R');
      return fraction ? (
        <span className="quick-fraction">
          <span>{left}</span><span className="sr-only">chia cho</span><span>{right}</span>
        </span>
      ) : <>{nested && '('}{left} {operators[node.op]} {right}{nested && ')'}</>;
    }
  }
}

function Formula({ content, scope }: { content: Extract<Content, { kind: 'formula' }>; scope?: ReactNode }) {
  const coefficients: Lookup[] = [];
  const body = expression(content.expression, coefficients);
  const bySource = new Map<string, Lookup[]>();
  for (const c of coefficients) {
    const key = JSON.stringify(c.anchorIds);
    if (!bySource.has(key)) bySource.set(key, []);
    bySource.get(key)!.push(c);
  }
  return (
    <>
      <div className="quick-equation" role="region" aria-label={'Biểu thức ' + content.result} tabIndex={0}>
        <strong>{content.result}</strong> = {body} {content.unit && <small>{content.unit}</small>}
      </div>
      {scope}
      <table className="quick-symbols" aria-label="Ký hiệu trong công thức">
        <thead><tr>{['Ký hiệu', 'Ý nghĩa', 'Miền giá trị', 'Đơn vị', 'Nguồn'].map(label =>
          <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>
          {content.symbols.map(symbol => (
            <tr key={symbol.id}>
              <th scope="row"><i>{symbol.id}</i></th>
              <td data-label="Ý nghĩa">{symbol.label}</td>
              <td data-label="Miền giá trị"><span>{quantityText(symbol.domain)}</span></td>
              <td data-label="Đơn vị">{symbol.unit || '–'}</td>
              <td data-label="Nguồn">
                <div className="quick-symbol-links">
                  <References ids={symbol.anchorIds} rowId={'symbol:' + symbol.id} context={symbol.label} />
                  <Explanation id={'symbol:' + symbol.id} title={symbol.id + ' · ' + symbol.label} ids={symbol.anchorIds} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!!coefficients.length && (
        <p className="quick-coefficients" aria-label="Nguồn hệ số">
          <strong>Hệ số</strong>
          {Array.from(bySource, ([key, rows]) => (
            <span key={key}>
              {rows.map(row => [row.label, row.value].filter(Boolean).join(' ')).join(' · ')}{' '}
              <References ids={rows[0].anchorIds} rowId={"coeff:" + key} context="Hệ số" />
            </span>
          ))}
        </p>
      )}
      {content.reference.length > 0 && <Examples>
        <LookupTable title="Giá trị tính sẵn" rows={content.reference} />
      </Examples>}
      {!!content.limits.length && <h3>Giới hạn áp dụng</h3>}
      <Notes notes={content.limits} rowId="limits" />
    </>
  );
}

export function QuickArticle({ item, onOpenR1, active, onSelect, flow, tight, ...expansion }: ReferenceProps & Expansion & {
  onOpenR1: (item: QuickDetail) => void;
  tight: boolean;
  flow: Omit<FlowProps, 'nodes'>;
}) {
  const { content, r1 } = item;
  const lead = tight && (content.kind === 'formula' || content.kind === 'flowchart');
  const scope = <div className="quick-scope">{item.scope}</div>;
  return (
    <ReferenceProvider item={item} active={active} onSelect={onSelect}>
      {!lead && scope}
      {content.kind === 'drug' && <Drug content={content} {...expansion} />}
      {content.kind === 'formula' && <Formula content={content} scope={lead && scope} />}
      {content.kind === 'score' && (
        <>
          <LookupTable title="Tiêu chí" rows={content.criteria} />
          <h3>Tổng điểm</h3>
          <p>{content.total}</p>
          <LookupTable title="Diễn giải" rows={content.interpretations} />
        </>
      )}
      {content.kind === 'flowchart' && <QuickFlow nodes={content.nodes} {...flow} scope={lead && scope} />}
      {content.kind === 'guideline' && <GuidelineView content={content} />}
      {content.kind !== 'drug' && r1 && (
        <button type="button" className="ash-btn" data-variant="secondary" onClick={() => onOpenR1(item)}>
          {(content.kind === 'flowchart' || r1.targetKind === 'osce') ? 'Mở trạm OSCE' : 'Mở trong Sổ tay'}
        </button>
      )}
      <h3>Nguồn</h3>
      {content.kind === 'drug' && <Notes notes={[content.class]} rowId="class" />}
      {item.sources.map(source => (
        <div className="quick-book" key={source.sourceId}>
          <strong>{[source.title, source.edition, source.version].filter(Boolean).join(' · ')}</strong>
          {source.author && <span>{source.author}</span>}
          {source.location && <span>{source.location}</span>}
          {source.url && <span>{source.url}</span>}
        </div>
      ))}
    </ReferenceProvider>
  );
}
