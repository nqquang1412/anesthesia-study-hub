import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { FlowLinks } from '../Editor';
import type { Step } from '../model';
import { Drug, type Expansion } from './Drug';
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

function Formula({ content }: { content: Extract<Content, { kind: 'formula' }> }) {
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
      <table className="quick-symbols" aria-label="Ký hiệu trong công thức">
        <thead><tr>{['Ký hiệu', 'Ý nghĩa', 'Miền giá trị', 'Đơn vị', 'Nguồn'].map(label =>
          <th scope="col" key={label}>{label}</th>)}</tr></thead>
        <tbody>
          {content.symbols.map(symbol => (
            <tr key={symbol.id}>
              <th scope="row"><i>{symbol.id}</i></th>
              <td data-label="Ý nghĩa">{symbol.label}</td>
              <td data-label="Miền giá trị">{symbol.domain}</td>
              <td data-label="Đơn vị">{symbol.unit || '–'}</td>
              <td data-label="Nguồn">
                <References ids={symbol.anchorIds} rowId={'symbol:' + symbol.id} context={symbol.label} />
                <Explanation id={'symbol:' + symbol.id} title={symbol.id + ' · ' + symbol.label} ids={symbol.anchorIds} />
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

// Các cạnh không kề nhau cần bám vào vị trí sau khi xuống dòng hoặc đổi cỡ chữ.
// Cạnh kề dùng CSS. Tất cả đích đều có nút mang nhãn, kể cả trên màn hẹp.
function FlowConnections({ nodes }: { nodes: Step[] }) {
  const layer = useRef<SVGSVGElement>(null);
  const [paths, draw] = useState<string[]>([]);
  useLayoutEffect(() => {
    const svg = layer.current!;
    const list = svg.nextElementSibling!;
    const blocks = Array.from(list.querySelectorAll('.quick-node'));
    const drawEdges = () => {
      const origin = svg.getBoundingClientRect();
      if (!origin.width) return;
      const routes: string[] = [];
      for (const link of list.querySelectorAll<HTMLElement>('[data-jump]')) {
        const index = nodes.findIndex(n => n.id === link.dataset.jump);
        const target = blocks[index];
        if (!target) continue;
        const start = link.getBoundingClientRect();
        const end = target.getBoundingClientRect();
        const side = !!link.closest('.quick-side');
        const targetSide = !!target.closest('.quick-side');
        const y = start.top + start.height / 2 - origin.top;
        const x = (side || targetSide ? start.right : start.left) - origin.left;
        const destY = end.top + Math.min(24, end.height / 2) - origin.top;
        const destX = (side ? end.right : end.left) - origin.left;
        const gutter = side ? origin.width - 5 : targetSide ? destX - 12 : 5;
        routes.push('M' + x + ' ' + y + ' H' + gutter + ' V' + destY + ' H' + destX +
          ' m' + (side ? 6 : -6) + ' -4 L' + destX + ' ' + destY + ' l' + (side ? 6 : -6) + ' 4');
      }
      draw(routes);
    };
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(drawEdges);
    observer.observe(list);
    for (const block of blocks) observer.observe(block);
    return () => observer.disconnect();
  }, [nodes]);
  return (
    <svg ref={layer} aria-hidden="true" className="quick-routes">
      {paths.map((d, i) => <path key={i} d={d} />)}
    </svg>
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
    <div className="quick-graph">
      <FlowConnections nodes={nodes} />
      <ol className="quick-flow" role="list">
        {nodes.map((node, index) => {
          const fork = forks[index];
          const side = forks[index - 1];
          const rest = fork ? node.edges.slice(1) : node.edges;
          const below = side ? undefined : nodes[index + (fork ? 2 : 1)]?.id;
          const down = rest.find(edge => edge.target === below);
          const jumps = rest.filter(edge => edge !== down);
          return (
            <li key={node.id} className={side ? 'quick-side' : fork ? 'quick-fork' : undefined}>
              <div className="quick-node">
                <h3 id={'quick-step-' + node.id} tabIndex={-1}>{node.prompt}</h3>
                <p>{node.answer} <References ids={[node.source]} rowId={node.id} context={node.prompt} /></p>
              </div>
              {fork && <div className="quick-across">
                <FlowLinks edges={node.edges.slice(0, 1)} label={label} reading />
              </div>}
              {(down || jumps.length > 0) && (
                <div className={down ? 'quick-down' : 'quick-jump'}>
                  {jumps.map((edge, i) => (
                    <div key={i} data-jump={edge.target}>
                      <FlowLinks edges={[edge]} label={label} reading />
                    </div>
                  ))}
                  {down && <FlowLinks edges={[down]} label={label} reading />}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function QuickArticle({ item, onOpenR1, active, onSelect, ...expansion }: ReferenceProps & Expansion & {
  onOpenR1: (item: QuickDetail) => void;
}) {
  const { content, r1 } = item;
  return (
    <ReferenceProvider item={item} active={active} onSelect={onSelect}>
      <p className="quick-scope">{item.scope}</p>
      {content.kind === 'drug' && <Drug content={content} {...expansion} />}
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
