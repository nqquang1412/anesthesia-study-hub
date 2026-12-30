import { Eye, Info, RotateCcw } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Body, Edge, NodeTone, Step } from '../model';

type LadderTier = {
  branch: Step;
  branchIdx: number;
  escalateEdge: Edge;
  exitEdge: Edge;
  exitNode: Step;
  exitIdx: number;
  renderExitHere: boolean;
};

type LadderPlan = {
  prefix: { node: Step; idx: number }[];
  tiers: LadderTier[];
  rescue?: { node: Step; idx: number; viaEdge: Edge };
  endNode: { node: Step; idx: number };
};

type Block =
  | { kind: 'single'; node: Step; idx: number }
  | {
      kind: 'sym-fork';
      branch: Step;
      branchIdx: number;
      columns: { node: Step; idx: number; edge: Edge }[];
      reconverges: boolean;
    }
  | {
      kind: 'asym-fork';
      branch: Step;
      branchIdx: number;
      lanes: (
        | { type: 'chain'; edge: Edge; steps: { node: Step; idx: number }[] }
        | { type: 'bypass'; edge: Edge; targetId: string }
      )[];
    };

type SvgConnector = {
  key: string;
  d: string;
  tone: 'neutral' | 'ok' | 'warn' | 'danger' | 'loop';
  dashed?: boolean;
  marker?: 'neutral' | 'ok' | 'warn' | 'danger' | 'loop';
};

type BoxRect = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
};

function inferTone(n: Step, idx: number): NodeTone {
  if (n.tone) return n.tone;
  if (n.kind === 'end') return 'end';
  if (n.kind === 'branch') return 'decision';
  if (n.parallel && n.parallel.length >= 2) return 'parallel';
  if (idx === 0) return 'action';
  return 'action';
}

function pillToneForLabel(label: string, targetTone?: NodeTone): 'ok' | 'warn' | 'danger' {
  const folded = label.toLowerCase();
  if (
    targetTone === 'end' ||
    /ổn định|đáp ứng|xác nhận|thông khí được|phục hồi|có lại sóng|mở được|cải thiện/.test(folded)
  ) {
    return 'ok';
  }
  if (
    targetTone === 'critical' ||
    /thất bại|cico|không thể|kháng trị|tắc hoàn toàn|nặng|ngưng tim|vô mạch|sốc điện/.test(folded)
  ) {
    return 'danger';
  }
  return 'warn';
}

function detectEscalationLadder(nodes: Step[]): LadderPlan | null {
  if (nodes.length < 5) return null;
  const byId = new Map(nodes.map((n, idx) => [n.id, { node: n, idx }]));
  const endEntry = { node: nodes[nodes.length - 1], idx: nodes.length - 1 };
  if (endEntry.node.kind !== 'end') return null;

  const prefix: { node: Step; idx: number }[] = [];
  let cursorId: string | undefined = nodes[0].id;
  while (cursorId) {
    const cur = byId.get(cursorId);
    if (!cur) return null;
    if (cur.node.kind === 'step' && cur.node.edges.length === 1) {
      const next = byId.get(cur.node.edges[0].target);
      if (next && next.node.kind === 'branch') {
        prefix.push(cur);
        cursorId = next.node.id;
        break;
      }
      if (next && next.node.kind === 'step') {
        prefix.push(cur);
        cursorId = next.node.id;
        continue;
      }
      return null;
    }
    if (cur.node.kind === 'branch') break;
    return null;
  }

  const tiers: LadderTier[] = [];
  const placedExits = new Set<string>();
  const usedIds = new Set<string>(prefix.map((p) => p.node.id));
  usedIds.add(endEntry.node.id);

  let rescue: LadderPlan['rescue'];
  let guard = 0;
  while (cursorId && guard < 16) {
    guard += 1;
    const cur = byId.get(cursorId);
    if (!cur || cur.node.kind !== 'branch' || cur.node.edges.length !== 2) return null;
    if (usedIds.has(cur.node.id)) return null;
    usedIds.add(cur.node.id);

    const [e0, e1] = cur.node.edges;
    const t0 = byId.get(e0.target);
    const t1 = byId.get(e1.target);
    if (!t0 || !t1) return null;

    const isExitCandidate = (entry: { node: Step; idx: number }) =>
      entry.node.kind === 'step' &&
      entry.node.edges.length === 1 &&
      entry.node.edges[0].target === endEntry.node.id;

    let exitEdge: Edge | null = null;
    let exitEntry: { node: Step; idx: number } | null = null;
    let escalateEdge: Edge | null = null;
    let escalateEntry: { node: Step; idx: number } | null = null;

    if (isExitCandidate(t0) && t1.node.kind === 'branch') {
      exitEdge = e0;
      exitEntry = t0;
      escalateEdge = e1;
      escalateEntry = t1;
    } else if (isExitCandidate(t1) && t0.node.kind === 'branch') {
      exitEdge = e1;
      exitEntry = t1;
      escalateEdge = e0;
      escalateEntry = t0;
    } else if (isExitCandidate(t0) && isExitCandidate(t1)) {
      if (placedExits.has(t0.node.id) || (!placedExits.has(t1.node.id) && t0.idx < t1.idx)) {
        exitEdge = e0;
        exitEntry = t0;
        escalateEdge = e1;
        escalateEntry = t1;
      } else {
        exitEdge = e1;
        exitEntry = t1;
        escalateEdge = e0;
        escalateEntry = t0;
      }
    } else {
      return null;
    }

    const renderExitHere = !placedExits.has(exitEntry.node.id);
    placedExits.add(exitEntry.node.id);
    usedIds.add(exitEntry.node.id);

    tiers.push({
      branch: cur.node,
      branchIdx: cur.idx,
      escalateEdge,
      exitEdge,
      exitNode: exitEntry.node,
      exitIdx: exitEntry.idx,
      renderExitHere,
    });

    if (escalateEntry.node.kind === 'branch') {
      cursorId = escalateEntry.node.id;
    } else {
      usedIds.add(escalateEntry.node.id);
      rescue = { node: escalateEntry.node, idx: escalateEntry.idx, viaEdge: escalateEdge };
      cursorId = undefined;
    }
  }

  if (tiers.length < 2 || usedIds.size !== nodes.length) return null;

  const emittedOrder: number[] = [
    ...prefix.map((p) => p.idx),
    ...tiers.flatMap((t) => (t.renderExitHere ? [t.branchIdx, t.exitIdx] : [t.branchIdx])),
    ...(rescue ? [rescue.idx] : []),
    endEntry.idx,
  ];
  for (let i = 1; i < emittedOrder.length; i += 1) {
    if (emittedOrder[i] < emittedOrder[i - 1]) return null;
  }

  return { prefix, tiers, rescue, endNode: endEntry };
}

function decomposeBlocks(nodes: Step[], incomingCount: Map<string, number>): Block[] {
  const byId = new Map(nodes.map((n, idx) => [n.id, { node: n, idx }]));
  const consumed = new Set<string>();
  const blocks: Block[] = [];

  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    if (consumed.has(n.id)) continue;

    if (n.kind === 'branch' && n.edges.length >= 2 && n.edges.length <= 4) {
      const symCols: { node: Step; idx: number; edge: Edge }[] = [];
      let symValid = true;
      for (let c = 0; c < n.edges.length; c += 1) {
        const expected = nodes[i + 1 + c];
        const edge = n.edges[c];
        if (
          !expected ||
          expected.id !== edge.target ||
          expected.kind === 'branch' ||
          incomingCount.get(expected.id) !== 1
        ) {
          symValid = false;
          break;
        }
        symCols.push({ node: expected, idx: i + 1 + c, edge });
      }
      if (symValid && symCols.length === n.edges.length) {
        const allEnd = symCols.every((c) => c.node.kind === 'end');
        const firstNext = symCols[0].node.edges[0]?.target;
        const sameNext = Boolean(firstNext) && symCols.every((c) => c.node.edges[0]?.target === firstNext);
        if (allEnd || sameNext) {
          for (const col of symCols) consumed.add(col.node.id);
          blocks.push({
            kind: 'sym-fork',
            branch: n,
            branchIdx: i,
            columns: symCols,
            reconverges: sameNext,
          });
          continue;
        }
      }

      if (n.edges.length === 2) {
        const traceChain = (startId: string) => {
          const steps: { node: Step; idx: number }[] = [];
          let curId: string | undefined = startId;
          while (curId && steps.length < 4) {
            const entry = byId.get(curId);
            if (!entry) return null;
            if ((incomingCount.get(curId) ?? 0) > 1) {
              return { steps, joinId: curId };
            }
            if (entry.node.kind !== 'step' || entry.node.edges.length !== 1) return null;
            steps.push(entry);
            curId = entry.node.edges[0].target;
          }
          return null;
        };

        const r0 = traceChain(n.edges[0].target);
        const r1 = traceChain(n.edges[1].target);
        if (
          r0 &&
          r1 &&
          r0.joinId === r1.joinId &&
          ((r0.steps.length >= 1 && r1.steps.length === 0) ||
            (r1.steps.length >= 1 && r0.steps.length === 0))
        ) {
          const activeSteps = r0.steps.length > 0 ? r0.steps : r1.steps;
          const consecutive = activeSteps.every((s, sIdx) => s.idx === i + 1 + sIdx);
          if (consecutive) {
            for (const s of activeSteps) consumed.add(s.node.id);
            blocks.push({
              kind: 'asym-fork',
              branch: n,
              branchIdx: i,
              lanes: [
                r0.steps.length > 0
                  ? { type: 'chain', edge: n.edges[0], steps: r0.steps }
                  : { type: 'bypass', edge: n.edges[0], targetId: r0.joinId },
                r1.steps.length > 0
                  ? { type: 'chain', edge: n.edges[1], steps: r1.steps }
                  : { type: 'bypass', edge: n.edges[1], targetId: r1.joinId },
              ],
            });
            continue;
          }
        }
      }
    }

    blocks.push({ kind: 'single', node: n, idx: i });
  }

  return blocks;
}

function orthoVertical(x1: number, y1: number, x2: number, y2: number, midY?: number): string {
  if (Math.abs(x1 - x2) < 1.5) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  const my = midY ?? Math.round((y1 + y2) / 2);
  const r = Math.min(8, Math.abs(x2 - x1) / 2, Math.abs(my - y1) / 2, Math.abs(y2 - my) / 2);
  const dx = x2 > x1 ? 1 : -1;
  const dy1 = my >= y1 ? 1 : -1;
  const dy2 = y2 >= my ? 1 : -1;
  if (r < 2) {
    return `M ${x1} ${y1} L ${x1} ${my} L ${x2} ${my} L ${x2} ${y2}`;
  }
  return [
    `M ${x1} ${y1}`,
    `L ${x1} ${my - dy1 * r}`,
    `Q ${x1} ${my} ${x1 + dx * r} ${my}`,
    `L ${x2 - dx * r} ${my}`,
    `Q ${x2} ${my} ${x2} ${my + dy2 * r}`,
    `L ${x2} ${y2}`,
  ].join(' ');
}

function pushPillSplitEdge(
  out: SvgConnector[],
  keyBase: string,
  x1: number,
  y1: number,
  pill: BoxRect | null,
  x2: number,
  y2: number,
  tone: SvgConnector['tone'],
  busY?: number,
) {
  if (pill && pill.top > y1 + 2 && pill.bottom < y2 - 4) {
    out.push({
      key: `${keyBase}-pre`,
      d: orthoVertical(x1, y1, pill.cx, pill.top - 1, busY),
      tone,
    });
    out.push({
      key: `${keyBase}-post`,
      d: orthoVertical(pill.cx, pill.bottom + 1, x2, y2),
      tone,
      marker: tone,
    });
  } else {
    out.push({
      key: keyBase,
      d: orthoVertical(x1, y1, x2, y2, busY),
      tone,
      marker: tone,
    });
  }
}

export function VisualFlowchart({
  body: b,
  hideDoses,
  selectedNodeId,
  onSelectNode,
  renderBullets,
}: {
  body: Body;
  hideDoses: boolean;
  onToggleHideDoses?: () => void;
  selectedNodeId: string | null;
  onSelectNode: (id: string | null) => void;
  renderBullets: (answer: string) => import('react').ReactNode;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [svgState, setSvgState] = useState<{ w: number; h: number; paths: SvgConnector[] }>({
    w: 0,
    h: 0,
    paths: [],
  });

  const indexById = new Map(b.nodes.map((n, idx) => [n.id, idx]));
  const incomingCount = new Map<string, number>();
  for (const node of b.nodes) {
    for (const edge of node.edges) {
      incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
    }
  }

  const hasRichVisuals = b.nodes.some(
    (n) => Boolean(n.title) || Boolean(n.chips?.length) || Boolean(n.parallel?.length),
  );
  const loops = b.loops ?? [];
  const hasLeftLoop = loops.some((l) => l.side === 'left');
  const hasRightLoop = loops.some((l) => !l.side || l.side === 'right');

  const ladder = detectEscalationLadder(b.nodes);
  const blocks = ladder ? [] : decomposeBlocks(b.nodes, incomingCount);
  const primarySourceId = b.sources[0]?.sourceId;

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const measure = () => {
      const sRect = stage.getBoundingClientRect();
      if (sRect.width < 20 || sRect.height < 20) return;

      const rel = (el: Element | null): BoxRect | null => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return null;
        const left = r.left - sRect.left;
        const top = r.top - sRect.top;
        return {
          left,
          top,
          right: left + r.width,
          bottom: top + r.height,
          cx: left + r.width / 2,
          cy: top + r.height / 2,
          w: r.width,
          h: r.height,
        };
      };

      const pillOf = (key: string) =>
        rel(stage.querySelector(`[data-stem-pill="${CSS.escape(key)}"]`));

      const nodeRects = new Map<string, BoxRect>();
      for (const n of b.nodes) {
        const r = rel(stage.querySelector(`[data-node-id="${CSS.escape(n.id)}"]`));
        if (r) nodeRects.set(n.id, r);
      }
      if (nodeRects.size === 0) return;

      const nextPaths: SvgConnector[] = [];

      if (ladder) {
        for (let p = 0; p < ladder.prefix.length; p += 1) {
          const cur = nodeRects.get(ladder.prefix[p].node.id);
          const nxtId = ladder.prefix[p + 1]?.node.id ?? ladder.tiers[0]?.branch.id;
          const nxt = nxtId ? nodeRects.get(nxtId) : undefined;
          if (cur && nxt) {
            nextPaths.push({
              key: `lad-pre-${p}`,
              d: orthoVertical(cur.cx, cur.bottom, nxt.cx, nxt.top - 2),
              tone: 'neutral',
              marker: 'neutral',
            });
          }
        }

        const exitNodeIds = new Set<string>();
        for (let t = 0; t < ladder.tiers.length; t += 1) {
          const tier = ladder.tiers[t];
          const br = nodeRects.get(tier.branch.id);
          const ex = nodeRects.get(tier.exitNode.id);
          exitNodeIds.add(tier.exitNode.id);

          if (br && ex) {
            if (ex.left > br.right + 8) {
              if (tier.renderExitHere) {
                const y = Math.round((Math.max(br.top, ex.top) + Math.min(br.bottom, ex.bottom)) / 2);
                nextPaths.push({
                  key: `lad-exit-${t}`,
                  d: `M ${br.right} ${y} L ${ex.left - 3} ${y}`,
                  tone: 'ok',
                  marker: 'ok',
                });
              } else {
                const sharedPill = pillOf(`lad-shared-${tier.branch.id}`);
                if (sharedPill && sharedPill.left > br.right + 4 && sharedPill.top > ex.bottom + 4) {
                  const yHoriz = Math.round(sharedPill.cy);
                  nextPaths.push({
                    key: `lad-exit-shared-h-${t}`,
                    d: `M ${br.right} ${yHoriz} L ${sharedPill.left - 2} ${yHoriz}`,
                    tone: 'ok',
                  });
                  nextPaths.push({
                    key: `lad-exit-shared-v-${t}`,
                    d: orthoVertical(sharedPill.cx, sharedPill.top - 1, ex.cx, ex.bottom + 3),
                    tone: 'ok',
                    marker: 'ok',
                  });
                } else {
                  const xTurn = ex.cx;
                  const r = 10;
                  nextPaths.push({
                    key: `lad-exit-up-${t}`,
                    d: [
                      `M ${br.right} ${br.cy}`,
                      `L ${xTurn - r} ${br.cy}`,
                      `Q ${xTurn} ${br.cy} ${xTurn} ${br.cy - r}`,
                      `L ${xTurn} ${ex.bottom + 3}`,
                    ].join(' '),
                    tone: 'ok',
                    marker: 'ok',
                  });
                }
              }
            } else if (tier.renderExitHere) {
              nextPaths.push({
                key: `lad-exit-stack-${t}`,
                d: orthoVertical(br.cx, br.bottom, ex.cx, ex.top - 2),
                tone: 'ok',
                marker: 'ok',
              });
            }
          }

          const nextTier = ladder.tiers[t + 1];
          const nextDownId = nextTier?.branch.id ?? ladder.rescue?.node.id;
          const downRect = nextDownId ? nodeRects.get(nextDownId) : undefined;
          if (br && downRect) {
            const isCriticalDrop = !nextTier && Boolean(ladder.rescue);
            const tone = isCriticalDrop ? 'danger' : 'warn';
            const escPill = nextDownId ? pillOf(`lad-esc-${nextDownId}`) : null;
            pushPillSplitEdge(
              nextPaths,
              `lad-down-${t}`,
              br.cx,
              br.bottom,
              escPill,
              downRect.cx,
              downRect.top - 2,
              tone,
            );
          }
        }

        const endRect = nodeRects.get(ladder.endNode.node.id);
        if (endRect) {
          if (ladder.rescue) {
            const rRect = nodeRects.get(ladder.rescue.node.id);
            if (rRect) {
              nextPaths.push({
                key: 'lad-rescue-end',
                d: orthoVertical(
                  rRect.cx,
                  rRect.bottom,
                  endRect.cx,
                  endRect.top - 2,
                  endRect.top - 12,
                ),
                tone: 'neutral',
                marker: 'neutral',
              });
            }
          }
          const lowestExit = [...exitNodeIds]
            .map((id) => nodeRects.get(id))
            .filter((r): r is BoxRect => Boolean(r))
            .sort((a, b) => b.bottom - a.bottom)[0];
          if (lowestExit && lowestExit.top < endRect.top) {
            nextPaths.push({
              key: 'lad-exit-end',
              d: orthoVertical(
                lowestExit.cx,
                lowestExit.bottom,
                endRect.cx,
                endRect.top - 2,
                endRect.top - 12,
              ),
              tone: 'ok',
              marker: 'ok',
            });
          }
        }
      } else {
        for (let bIdx = 0; bIdx < blocks.length; bIdx += 1) {
          const blk = blocks[bIdx];
          const nextBlk = blocks[bIdx + 1];
          const nextEntryId =
            nextBlk?.kind === 'single'
              ? nextBlk.node.id
              : nextBlk
                ? nextBlk.branch.id
                : undefined;
          const nextEntryRect = nextEntryId ? nodeRects.get(nextEntryId) : undefined;

          if (blk.kind === 'single') {
            const src = nodeRects.get(blk.node.id);
            if (!src) continue;
            const tfanGroup = rel(
              stage.querySelector(`[data-tfan-group="${CSS.escape(blk.node.id)}"]`),
            );
            const tfanEls = Array.from(
              stage.querySelectorAll(`[data-tfan-of="${CSS.escape(blk.node.id)}"]`),
            )
              .map(rel)
              .filter((r): r is BoxRect => Boolean(r));

            if (tfanEls.length >= 2) {
              const isHorizontalTFan =
                Math.abs(tfanEls[0].top - tfanEls[tfanEls.length - 1].top) < 24;
              if (isHorizontalTFan) {
                const minTop = Math.min(...tfanEls.map((r) => r.top));
                const busTop = Math.round((src.bottom + minTop) / 2);
                for (let k = 0; k < tfanEls.length; k += 1) {
                  nextPaths.push({
                    key: `tfan-in-${blk.node.id}-${k}`,
                    d: orthoVertical(src.cx, src.bottom, tfanEls[k].cx, tfanEls[k].top - 2, busTop),
                    tone: 'neutral',
                    marker: 'neutral',
                  });
                }
                if (nextEntryRect) {
                  const maxBot = Math.max(...tfanEls.map((r) => r.bottom));
                  const busBot = Math.round((maxBot + nextEntryRect.top) / 2);
                  for (let k = 0; k < tfanEls.length; k += 1) {
                    nextPaths.push({
                      key: `tfan-out-${blk.node.id}-${k}`,
                      d: orthoVertical(
                        tfanEls[k].cx,
                        tfanEls[k].bottom,
                        nextEntryRect.cx,
                        nextEntryRect.top - 2,
                        busBot,
                      ),
                      tone: 'neutral',
                      marker: k === tfanEls.length - 1 ? 'neutral' : undefined,
                    });
                  }
                }
              } else if (tfanGroup) {
                // Stacked narrow/mobile view: connect into and out of the concurrent group as a single unit
                nextPaths.push({
                  key: `tfan-mob-in-${blk.node.id}`,
                  d: orthoVertical(src.cx, src.bottom, tfanGroup.cx, tfanGroup.top - 2),
                  tone: 'neutral',
                  marker: 'neutral',
                });
                if (nextEntryRect) {
                  nextPaths.push({
                    key: `tfan-mob-out-${blk.node.id}`,
                    d: orthoVertical(
                      tfanGroup.cx,
                      tfanGroup.bottom,
                      nextEntryRect.cx,
                      nextEntryRect.top - 2,
                    ),
                    tone: 'neutral',
                    marker: 'neutral',
                  });
                }
              }
            } else if (blk.node.edges.length === 1) {
              const tgt = nodeRects.get(blk.node.edges[0].target);
              if (tgt && tgt.top > src.bottom) {
                nextPaths.push({
                  key: `seq-${blk.node.id}`,
                  d: orthoVertical(src.cx, src.bottom, tgt.cx, tgt.top - 2),
                  tone: 'neutral',
                  marker: 'neutral',
                });
              }
            }
          } else if (blk.kind === 'sym-fork') {
            const br = nodeRects.get(blk.branch.id);
            if (!br) continue;
            const colRects = blk.columns
              .map((c) => ({
                col: c,
                rect: nodeRects.get(c.node.id),
                pill: pillOf(`sym-${blk.branch.id}-${c.node.id}`),
              }))
              .filter(
                (
                  x,
                ): x is {
                  col: (typeof blk.columns)[number];
                  rect: BoxRect;
                  pill: BoxRect | null;
                } => Boolean(x.rect),
              );
            if (colRects.length > 0) {
              const firstAnchorTop = Math.min(
                ...colRects.map((x) => (x.pill ? x.pill.top : x.rect.top)),
              );
              const splitBusY = Math.round((br.bottom + firstAnchorTop) / 2);
              for (const { col, rect, pill } of colRects) {
                const pTone = pillToneForLabel(col.edge.label, col.node.tone);
                const tone = pTone === 'ok' ? 'ok' : pTone === 'danger' ? 'danger' : 'warn';
                pushPillSplitEdge(
                  nextPaths,
                  `sym-in-${blk.branch.id}-${col.node.id}`,
                  br.cx,
                  br.bottom,
                  pill,
                  rect.cx,
                  rect.top - 2,
                  tone,
                  splitBusY,
                );
              }
              if (blk.reconverges && nextEntryRect) {
                const maxColBot = Math.max(...colRects.map((x) => x.rect.bottom));
                const mergeBusY = Math.round((maxColBot + nextEntryRect.top) / 2);
                colRects.forEach(({ col, rect }, idx) => {
                  nextPaths.push({
                    key: `sym-out-${col.node.id}`,
                    d: orthoVertical(
                      rect.cx,
                      rect.bottom,
                      nextEntryRect.cx,
                      nextEntryRect.top - 2,
                      mergeBusY,
                    ),
                    tone: 'neutral',
                    marker: idx === colRects.length - 1 ? 'neutral' : undefined,
                  });
                });
              }
            }
          } else if (blk.kind === 'asym-fork') {
            const br = nodeRects.get(blk.branch.id);
            if (!br) continue;
            const pillTops = blk.lanes
              .map((_, lIdx) => pillOf(`asym-${blk.branch.id}-${lIdx}`)?.top)
              .filter((t): t is number => t != null);
            const splitBusY = pillTops.length
              ? Math.round((br.bottom + Math.min(...pillTops)) / 2)
              : br.bottom + 10;
            const mergeBusY = nextEntryRect ? nextEntryRect.top - 12 : br.bottom + 80;

            blk.lanes.forEach((lane, lIdx) => {
              const lanePill = pillOf(`asym-${blk.branch.id}-${lIdx}`);
              if (lane.type === 'chain') {
                const firstRect = nodeRects.get(lane.steps[0].node.id);
                if (firstRect) {
                  const pTone = pillToneForLabel(lane.edge.label, lane.steps[0].node.tone);
                  const tone = pTone === 'danger' ? 'danger' : 'warn';
                  pushPillSplitEdge(
                    nextPaths,
                    `asym-chain-in-${blk.branch.id}-${lIdx}`,
                    br.cx,
                    br.bottom,
                    lanePill,
                    firstRect.cx,
                    firstRect.top - 2,
                    tone,
                    splitBusY,
                  );
                }
                for (let s = 0; s < lane.steps.length - 1; s += 1) {
                  const rA = nodeRects.get(lane.steps[s].node.id);
                  const rB = nodeRects.get(lane.steps[s + 1].node.id);
                  if (rA && rB) {
                    nextPaths.push({
                      key: `asym-chain-mid-${lane.steps[s].node.id}`,
                      d: orthoVertical(rA.cx, rA.bottom, rB.cx, rB.top - 2),
                      tone: 'neutral',
                      marker: 'neutral',
                    });
                  }
                }
                const lastRect = nodeRects.get(lane.steps[lane.steps.length - 1].node.id);
                if (lastRect && nextEntryRect) {
                  nextPaths.push({
                    key: `asym-chain-out-${blk.branch.id}-${lIdx}`,
                    d: orthoVertical(
                      lastRect.cx,
                      lastRect.bottom,
                      nextEntryRect.cx,
                      nextEntryRect.top - 2,
                      mergeBusY,
                    ),
                    tone: 'neutral',
                    marker: 'neutral',
                  });
                }
              } else if (lanePill && nextEntryRect) {
                nextPaths.push({
                  key: `asym-bypass-in-${blk.branch.id}-${lIdx}`,
                  d: orthoVertical(br.cx, br.bottom, lanePill.cx, lanePill.top - 1, splitBusY),
                  tone: 'ok',
                });
                nextPaths.push({
                  key: `asym-bypass-out-${blk.branch.id}-${lIdx}`,
                  d: orthoVertical(
                    lanePill.cx,
                    lanePill.bottom + 1,
                    nextEntryRect.cx,
                    nextEntryRect.top - 2,
                    mergeBusY,
                  ),
                  tone: 'ok',
                  marker: 'ok',
                });
              }
            });
          }
        }
      }

      let leftCount = 0;
      let rightCount = 0;
      for (let lIdx = 0; lIdx < loops.length; lIdx += 1) {
        const lp = loops[lIdx];
        const fromR = nodeRects.get(lp.from);
        const toR = nodeRects.get(lp.to);
        if (!fromR || !toR || fromR.cy <= toR.cy) continue;

        const isLeft = lp.side === 'left';
        const slot = isLeft ? leftCount++ : rightCount++;
        const railX = isLeft
          ? Math.max(8, 14 - slot * 8)
          : Math.min(sRect.width - 8, sRect.width - 14 + slot * 8);
        const startX = isLeft ? fromR.left : fromR.right;
        const endX = isLeft ? toR.left : toR.right;
        const startY = Math.round(fromR.cy);
        const endY = Math.round(toR.cy);
        const r = 12;
        const outDir = isLeft ? -1 : 1;

        const d = [
          `M ${startX} ${startY}`,
          `L ${railX - outDir * r} ${startY}`,
          `Q ${railX} ${startY} ${railX} ${startY - r}`,
          `L ${railX} ${endY + r}`,
          `Q ${railX} ${endY} ${railX - outDir * r} ${endY}`,
          `L ${endX + outDir * 3} ${endY}`,
        ].join(' ');

        nextPaths.push({
          key: `loop-${lIdx}-${lp.from}-${lp.to}`,
          d,
          tone: 'loop',
          marker: 'loop',
        });
      }

      setSvgState({
        w: Math.round(sRect.width),
        h: Math.round(sRect.height),
        paths: nextPaths,
      });
    };

    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure()) : null;
    if (ro) {
      ro.observe(stage);
      for (const el of stage.querySelectorAll('[data-node-id]')) {
        ro.observe(el);
      }
    }
    return () => ro?.disconnect();
  }, [b, hideDoses, selectedNodeId]);

  useEffect(() => {
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (stageRef.current) {
          window.dispatchEvent(new Event('resize'));
        }
      });
    }
  }, []);

  const outgoingLoopsByNode = new Map<string, typeof loops>();
  for (const lp of loops) {
    const list = outgoingLoopsByNode.get(lp.from) ?? [];
    list.push(lp);
    outgoingLoopsByNode.set(lp.from, list);
  }

  const renderNodeCard = (
    n: Step,
    stepIdx: number,
    options?: {
      isBranchCol?: boolean;
      extraHeaderTag?: string;
      inlineExitLabel?: string;
    },
  ) => {
    const tone = inferTone(n, stepIdx);
    const isSelected = selectedNodeId === n.id;
    const hasCuratedTitle = Boolean(n.title?.trim());
    const headline = n.title?.trim() || n.prompt;
    const chips = n.chips ?? [];
    const altSource =
      b.sources.length > 1 && n.source !== primarySourceId
        ? b.sources.find((s) => s.sourceId === n.source)?.title
        : undefined;
    const nodeLoops = outgoingLoopsByNode.get(n.id) ?? [];

    const className = options?.isBranchCol
      ? 'rs-node rs-branch-col'
      : `rs-node${n.kind === 'end' ? ' rs-node-end' : ''}${n.kind === 'branch' ? ' rs-node-branch' : ''}`;

    return (
      <article
        key={n.id}
        id={`rs-step-${n.id}`}
        data-node-id={n.id}
        data-tone={tone}
        data-selected={isSelected ? 'true' : undefined}
        data-compact={hasCuratedTitle ? 'true' : undefined}
        className={className}
      >
        {options?.inlineExitLabel && (
          <div className="rs-exit-eyebrow">
            <span className="rs-exit-inline-pill">→ {options.inlineExitLabel}</span>
          </div>
        )}
        <div className={options?.isBranchCol ? 'rs-vnode-top rs-branch-col-head' : 'rs-vnode-top'}>
          <span className="rs-step-badge">{stepIdx + 1}</span>
          <h3>{headline}</h3>
          {hasCuratedTitle && (
            <button
              type="button"
              className="ash-btn rs-vnode-inspect"
              data-variant="ghost"
              data-size="sm"
              aria-expanded={isSelected}
              aria-label={isSelected ? `Đóng chi tiết bước ${stepIdx + 1}` : `OSCE · Chi tiết bước ${stepIdx + 1}`}
              title={isSelected ? 'Đóng chi tiết bước' : 'Xem câu hỏi giám khảo & đáp án OSCE đầy đủ'}
              onClick={() => onSelectNode(isSelected ? null : n.id)}
            >
              <Info size={16} aria-hidden="true" />
              <span>{isSelected ? 'Đóng' : 'OSCE'}</span>
            </button>
          )}
        </div>

        {altSource && <small className="rs-step-source">{altSource}</small>}
        {options?.extraHeaderTag && <small className="rs-branch-reason">{options.extraHeaderTag}</small>}

        {chips.length > 0 && (
          <div className="rs-vnode-chips" data-masked={hideDoses && !isSelected ? 'true' : undefined}>
            {hideDoses && !isSelected ? (
              <button
                type="button"
                className="ash-chip rs-dose-mask-pill"
                data-size="sm"
                onClick={() => onSelectNode(n.id)}
              >
                <Eye size={12} aria-hidden="true" />
                <span>Đang ẩn {chips.length} ý liều/đích · bấm để đối chiếu</span>
              </button>
            ) : (
              chips.map((chip, cIdx) => (
                <span key={cIdx} className="rs-vnode-chip">
                  {chip}
                </span>
              ))
            )}
          </div>
        )}

        {!hasCuratedTitle && renderBullets(n.answer)}

        {hasCuratedTitle && isSelected && (
          <div className="rs-vnode-inline-detail">
            <p className="rs-vnode-prompt">{n.prompt}</p>
            {renderBullets(n.answer)}
          </div>
        )}

        {nodeLoops.length > 0 && (
          <div className="rs-vnode-loops">
            {nodeLoops.map((lp, lIdx) => {
              const targetStep = (indexById.get(lp.to) ?? 0) + 1;
              return (
                <button
                  key={lIdx}
                  type="button"
                  className="ash-chip rs-loop-badge"
                  data-size="sm"
                  onClick={() => {
                    onSelectNode(lp.to);
                    const behavior =
                      typeof window !== 'undefined' &&
                      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
                        ? 'instant'
                        : 'smooth';
                    document
                      .getElementById(`rs-step-${lp.to}`)
                      ?.scrollIntoView?.({ behavior, block: 'nearest' });
                  }}
                >
                  <RotateCcw size={12} aria-hidden="true" />
                  <span>
                    {lp.label}
                    {'\u00A0→\u00A0Bước\u00A0'}
                    {targetStep}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </article>
    );
  };

  const renderTFan = (n: Step) => {
    if (!n.parallel || n.parallel.length < 2) return null;
    const isSelected = selectedNodeId === n.id;
    return (
      <div className="rs-tfan-grid" data-cols={n.parallel.length} data-tfan-group={n.id}>
        {n.parallel.map((item, pIdx) => (
          <div
            key={pIdx}
            data-tfan-of={n.id}
            data-tone={item.tone ?? 'action'}
            className="rs-tfan-card"
          >
            <strong className="rs-tfan-title">{item.title}</strong>
            <span className="rs-tfan-detail">
              {hideDoses && !isSelected ? '••• Nhẩm thao tác / liều' : item.detail}
            </span>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="rs-vflow-wrap">
      {hasRichVisuals && (
        <div className="rs-vflow-legend" role="group" aria-label="Chú giải màu lưu đồ">
          <span className="rs-legend-item" data-tone="critical">
            Khẩn cấp / Dừng
          </span>
          <span className="rs-legend-item" data-tone="decision">
            Rẽ nhánh / Đánh giá
          </span>
          <span className="rs-legend-item" data-tone="action">
            Thao tác / Thuốc
          </span>
          <span className="rs-legend-item" data-tone="end">
            Ổn định / Bàn giao
          </span>
        </div>
      )}

      <div
        ref={stageRef}
        className="rs-vflow-stage"
        data-loop-left={hasLeftLoop ? 'true' : undefined}
        data-loop-right={hasRightLoop ? 'true' : undefined}
      >
        {svgState.w > 0 && svgState.h > 0 && (
          <svg
            className="rs-vflow-svg"
            width={svgState.w}
            height={svgState.h}
            viewBox={`0 0 ${svgState.w} ${svgState.h}`}
            aria-hidden="true"
          >
            <defs>
              {(['neutral', 'ok', 'warn', 'danger', 'loop'] as const).map((tone) => (
                <marker
                  key={tone}
                  id={`rs-arr-${tone}`}
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 1 1.5 L 9 5 L 1 8.5 z" className={`rs-svg-marker-${tone}`} />
                </marker>
              ))}
            </defs>
            {svgState.paths.map((p) => (
              <path
                key={p.key}
                d={p.d}
                data-tone={p.tone}
                strokeWidth={p.tone === 'loop' ? 2.25 : 2}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={p.tone === 'loop' || p.dashed ? '6 4' : undefined}
                className="rs-svg-edge"
                markerEnd={p.marker ? `url(#rs-arr-${p.marker})` : undefined}
              />
            ))}
          </svg>
        )}

        {ladder ? (
          <div className="rs-vflow-list">
            {ladder.prefix.map(({ node, idx }) => (
              <div key={node.id} className="rs-vflow-center-block">
                {renderNodeCard(node, idx)}
                {renderTFan(node)}
              </div>
            ))}

            <div className="rs-ladder-grid" data-testid="osce-escalation-ladder">
              {ladder.tiers.map((tier, tIdx) => {
                const prevEscalateLabel =
                  tIdx > 0 ? ladder.tiers[tIdx - 1].escalateEdge.label : '';
                return (
                  <div key={tier.branch.id} className="rs-ladder-row">
                    <div className="rs-ladder-spine-col">
                      {prevEscalateLabel && (
                        <div className="rs-stem-pill-wrap">
                          <span
                            className="rs-stem-pill"
                            data-stem-pill={`lad-esc-${tier.branch.id}`}
                            data-tone={pillToneForLabel(prevEscalateLabel, tier.branch.tone)}
                          >
                            {prevEscalateLabel}
                          </span>
                        </div>
                      )}
                      {renderNodeCard(tier.branch, tier.branchIdx)}
                    </div>
                    <div className="rs-ladder-exit-col">
                      {tier.renderExitHere ? (
                        renderNodeCard(tier.exitNode, tier.exitIdx, {
                          inlineExitLabel: tier.exitEdge.label,
                        })
                      ) : (
                        <div className="rs-ladder-shared-hint">
                          <span
                            className="rs-stem-pill"
                            data-stem-pill={`lad-shared-${tier.branch.id}`}
                            data-tone="ok"
                          >
                            {tier.exitEdge.label}
                            {'\u00A0↑\u00A0Bước\u00A0'}
                            {tier.exitIdx + 1}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

              {ladder.rescue && (
                <div className="rs-ladder-row">
                  <div className="rs-ladder-spine-col">
                    <div className="rs-stem-pill-wrap">
                      <span
                        className="rs-stem-pill"
                        data-stem-pill={`lad-esc-${ladder.rescue.node.id}`}
                        data-tone="danger"
                      >
                        {ladder.rescue.viaEdge.label}
                      </span>
                    </div>
                    {renderNodeCard(ladder.rescue.node, ladder.rescue.idx)}
                  </div>
                  <div className="rs-ladder-exit-col" aria-hidden="true" />
                </div>
              )}
            </div>

            <div className="rs-vflow-center-block">
              {renderNodeCard(ladder.endNode.node, ladder.endNode.idx)}
            </div>
          </div>
        ) : (
          <div className="rs-vflow-list">
            {blocks.map((blk) => {
              if (blk.kind === 'single') {
                const n = blk.node;
                const singleNext = n.edges.length === 1 ? n.edges[0] : null;
                const showJumpNote = Boolean(
                  !hasRichVisuals &&
                    singleNext &&
                    (singleNext.target !== b.nodes[blk.idx + 1]?.id ||
                      Boolean(singleNext.reason.trim())),
                );
                return (
                  <div key={n.id} className="rs-vflow-center-block">
                    {renderNodeCard(n, blk.idx)}
                    {renderTFan(n)}
                    {showJumpNote && singleNext && (
                      <p className="rs-step-next">
                        {singleNext.label || 'Tiếp'}
                        {'\u00A0→\u00A0Bước\u00A0'}
                        {(indexById.get(singleNext.target) ?? blk.idx + 1) + 1}
                        {singleNext.reason ? ` · ${singleNext.reason}` : ''}
                      </p>
                    )}
                    {n.kind === 'branch' && n.edges.length > 0 && (
                      <div className="rs-decision-grid">
                        {n.edges.map((e, j) => {
                          const targetIdx = indexById.get(e.target);
                          return (
                            <button
                              key={j}
                              type="button"
                              className="ash-btn rs-decision-chip"
                              data-variant="secondary"
                              onClick={() => {
                                const behavior =
                                  typeof window !== 'undefined' &&
                                  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
                                    ? 'instant'
                                    : 'smooth';
                                document
                                  .getElementById(`rs-step-${e.target}`)
                                  ?.scrollIntoView?.({ behavior, block: 'nearest' });
                              }}
                            >
                              <span className="rs-decision-label">
                                {e.label || 'Nhánh'}
                                {'\u00A0→\u00A0Bước\u00A0'}
                                {targetIdx != null ? targetIdx + 1 : '?'}
                              </span>
                              {e.reason && <small>{e.reason}</small>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }

              if (blk.kind === 'sym-fork') {
                return (
                  <div key={blk.branch.id} className="rs-vflow-fork-group">
                    <div className="rs-vflow-center-block">
                      {renderNodeCard(blk.branch, blk.branchIdx)}
                    </div>
                    <div
                      className="rs-branch-grid"
                      data-testid="osce-branch-grid"
                      data-cols={blk.columns.length}
                    >
                      {blk.columns.map((col, colIdx) => {
                        const pTone = pillToneForLabel(col.edge.label, col.node.tone);
                        return (
                          <div key={col.node.id} className="rs-branch-lane">
                            <div className="rs-stem-pill-wrap">
                              <span
                                className="rs-branch-col-tag"
                                data-stem-pill={`sym-${blk.branch.id}-${col.node.id}`}
                                data-tone={pTone}
                              >
                                {col.edge.label || `Nhánh ${colIdx + 1}`}
                              </span>
                            </div>
                            {renderNodeCard(col.node, col.idx, {
                              isBranchCol: true,
                              extraHeaderTag: hasRichVisuals ? undefined : col.edge.reason,
                            })}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              }

              return (
                <div key={blk.branch.id} className="rs-vflow-fork-group">
                  <div className="rs-vflow-center-block">
                    {renderNodeCard(blk.branch, blk.branchIdx)}
                  </div>
                  <div className="rs-asym-grid" data-testid="osce-asym-branch-grid">
                    {blk.lanes.map((lane, lIdx) => {
                      if (lane.type === 'chain') {
                        const pTone = pillToneForLabel(lane.edge.label, lane.steps[0].node.tone);
                        return (
                          <div key={`chain-${lIdx}`} className="rs-asym-chain-lane">
                            <div className="rs-stem-pill-wrap">
                              <span
                                className="rs-stem-pill"
                                data-stem-pill={`asym-${blk.branch.id}-${lIdx}`}
                                data-tone={pTone}
                              >
                                {lane.edge.label}
                              </span>
                            </div>
                            <div className="rs-asym-chain-stack">
                              {lane.steps.map((s) => renderNodeCard(s.node, s.idx))}
                            </div>
                          </div>
                        );
                      }
                      const targetStep = (indexById.get(lane.targetId) ?? 0) + 1;
                      return (
                        <div
                          key={`bypass-${lIdx}`}
                          data-bypass-lane={`${blk.branch.id}-${lIdx}`}
                          className="rs-asym-bypass-lane"
                        >
                          <div className="rs-stem-pill-wrap">
                            <span
                              className="rs-stem-pill"
                              data-stem-pill={`asym-${blk.branch.id}-${lIdx}`}
                              data-tone="ok"
                            >
                              {lane.edge.label}
                              {'\u00A0→\u00A0Bước\u00A0'}
                              {targetStep}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
