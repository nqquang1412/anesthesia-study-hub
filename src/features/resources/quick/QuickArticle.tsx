import { type ReactNode } from 'react';
import { FlowLinks } from '../Editor';
import type { Step } from '../model';
import { Drug } from './Drug';
import { Notes, ReferenceContext, References } from './References';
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
            <dd><strong>{row.value}</strong> <References ids={row.anchorIds} /></dd>
          </div>
        ))}
      </dl>
    </>
  );
}

const operators = { add: '+', subtract: '−', multiply: '×', divide: '÷' };

function expression(node: Expression, citations: Lookup[], nested = false): ReactNode {
  switch (node.kind) {
    case 'symbol': return <i>{node.id}</i>;
    case 'coefficient':
      citations.push({ label: node.value, value: node.unit ?? '', anchorIds: node.anchorIds });
      return node.value;
    case 'sqrt': return <>√({expression(node.operand, citations)})</>;
    case 'cases':
      return (
        <span className="quick-cases">
          {node.branches.map((branch, index) => (
            <span key={index}>
              <span>{branch.condition} <References ids={branch.anchorIds} /></span>
              {expression(branch.expression, citations)}
            </span>
          ))}
        </span>
      );
    case 'binary': {
      const fraction = node.op === 'divide';
      const left = expression(node.left, citations, !fraction);
      const right = expression(node.right, citations, !fraction);
      return fraction ? (
        <span className="quick-fraction">
          <span>{left}</span><span className="sr-only">chia cho</span><span>{right}</span>
        </span>
      ) : <>{nested && '('}{left} {operators[node.op]} {right}{nested && ')'}</>;
    }
  }
}

function Formula({ content }: { content: Extract<Content, { kind: 'formula' }> }) {
  const coefficients: Lookup[] = [];
  const body = expression(content.expression, coefficients);
  return (
    <>
      <div className="quick-equation">
        <strong>{content.result}</strong> = {body} {content.unit && <small>{content.unit}</small>}
      </div>
      <table>
        <thead><tr><th>Ký hiệu</th><th>Ý nghĩa</th><th>Giá trị</th></tr></thead>
        <tbody>
          {content.symbols.map(symbol => (
            <tr key={symbol.id}>
              <th scope="row"><i>{symbol.id}</i></th>
              <td>{symbol.label}</td>
              <td>{symbol.domain} {symbol.unit} <References ids={symbol.anchorIds} /></td>
            </tr>
          ))}
          {coefficients.map((row, i) => (
            <tr key={i}>
              <th scope="row">{row.label}</th>
              <td>Hệ số</td>
              <td>{row.value} <References ids={row.anchorIds} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <LookupTable title="Giá trị tính sẵn" rows={content.reference} />
      {!!content.limits.length && <h3>Giới hạn áp dụng</h3>}
      <Notes notes={content.limits} />
    </>
  );
}

function Flow({ nodes }: { nodes: Step[] }) {
  const prompts = new Map(nodes.map(n => [n.id, n.prompt]));
  // Chỉ đặt nhánh ngang khi hai đích thực sự nằm kề theo thứ tự đọc.
  // Đồ thị hội tụ hoặc có đích ở xa vẫn có liên kết đến đúng nút, không nhân bản bước.
  const forks = nodes.map((node, index) => node.edges.length === 2 &&
    node.edges[0].target === nodes[index + 1]?.id && nodes[index + 1].kind !== 'branch' &&
    node.edges[1].target === nodes[index + 2]?.id);
  const label = (target: string) => prompts.get(target)!;
  return (
    <ol className="quick-flow" role="list">
      {nodes.map((node, index) => {
        const fork = forks[index];
        const side = forks[index - 1];
        const rest = fork ? node.edges.slice(1) : node.edges;
        const down = !side && rest.length === 1 && rest[0].target === nodes[index + (fork ? 2 : 1)]?.id;
        return (
          <li key={node.id} className={side ? 'quick-side' : fork ? 'quick-fork' : undefined}>
            <div className="quick-node">
              <h3 id={'quick-step-' + node.id} tabIndex={-1}>{node.prompt}</h3>
              <p>{node.answer} <References ids={[node.source]} /></p>
            </div>
            {fork && <div className="quick-across">
              <FlowLinks edges={node.edges.slice(0, 1)} label={label} reading />
            </div>}
            {!!rest.length && (
              <div className={down ? 'quick-down' : 'quick-jump'}>
                <FlowLinks edges={rest} label={label} reading />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function QuickArticle({ item, onOpenR1 }: {
  item: QuickDetail;
  onOpenR1: (item: QuickDetail) => void;
}) {
  const { content, r1 } = item;
  return (
    <ReferenceContext.Provider value={item}>
      <p className="quick-scope">{item.scope}</p>
      {content.kind === 'drug' && <Drug content={content} />}
      {content.kind === 'formula' && <Formula content={content} />}
      {content.kind === 'score' && (
        <>
          <LookupTable title="Tiêu chí" rows={content.criteria} />
          <h3>Tổng điểm</h3>
          <p>{content.total}</p>
          <LookupTable title="Diễn giải" rows={content.interpretations} />
        </>
      )}
      {content.kind === 'flowchart' && <Flow nodes={content.nodes} />}
      {content.kind !== 'drug' && r1 && (
        <button type="button" className="ash-btn" data-variant="secondary" onClick={() => onOpenR1(item)}>
          {content.kind === 'flowchart' ? 'Mở trạm OSCE' : 'Mở trong Sổ tay'}
        </button>
      )}
      <h3>Nguồn</h3>
      {content.kind === 'drug' && <Notes notes={[content.class]} />}
      {item.sources.map(source => (
        <p className="quick-note" key={source.sourceId}>
          {[source.author, source.title, source.edition, source.version, source.location, source.url]
            .filter(Boolean).join(' · ')}
        </p>
      ))}
    </ReferenceContext.Provider>
  );
}
