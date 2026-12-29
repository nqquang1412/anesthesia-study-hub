import type { Step } from '../model';

export function splitClinicalBullets(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }
  const parts = trimmed
    .split(/\n+/)
    .flatMap((line) => line.trim().split(/(?<=[.!?])\s+(?=[\p{Lu}0-9])/u))
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length <= 1) {
    return parts;
  }
  const merged: string[] = [];
  for (const item of parts) {
    const prev = merged[merged.length - 1];
    if (prev && prev.length <= 12) {
      merged[merged.length - 1] = `${prev} ${item}`;
    } else {
      merged.push(item);
    }
  }
  return merged;
}

export function OsceRubric({
  nodes,
  checkedMap,
  onToggleCheck,
  onResetChecks,
}: {
  nodes: Step[];
  checkedMap: Record<string, boolean>;
  onToggleCheck: (key: string) => void;
  onResetChecks: () => void;
}) {
  const indexById = new Map(nodes.map((n, idx) => [n.id, idx]));
  const incomingBranchTag = new Map<string, string>();
  for (const node of nodes) {
    for (const edge of node.edges) {
      if (node.kind === 'branch' && edge.label.trim() && !incomingBranchTag.has(edge.target)) {
        incomingBranchTag.set(edge.target, edge.label.trim());
      }
    }
  }
  const stepBullets = nodes.map((n) => splitClinicalBullets(n.answer));
  const totalCount = stepBullets.reduce((sum, list) => sum + list.length, 0);
  const doneCount = nodes.reduce(
    (sum, n, idx) =>
      sum + stepBullets[idx].filter((_, bIdx) => Boolean(checkedMap[`${n.id}:${bIdx}`])).length,
    0,
  );

  return (
    <div className="rs-rubric-wrap">
      <div className="rs-rubric-bar">
        <span className="rs-rubric-desc">
          <strong>Phiếu chấm giám khảo</strong>
        </span>
        <div className="rs-rubric-stats">
          <progress
            className="rs-rubric-meter"
            value={doneCount}
            max={Math.max(totalCount, 1)}
            data-complete={totalCount > 0 && doneCount === totalCount ? 'true' : undefined}
            aria-hidden="true"
          />
          <span
            data-testid="osce-rubric-progress"
            className="rs-rubric-progress"
            data-complete={totalCount > 0 && doneCount === totalCount ? 'true' : undefined}
          >
            Đã đạt {doneCount} / {totalCount} ý
          </span>
          <button
            type="button"
            data-testid="osce-rubric-reset"
            className="ash-btn rs-rubric-reset-btn"
            data-variant="secondary"
            data-size="sm"
            disabled={doneCount === 0}
            onClick={onResetChecks}
          >
            Đặt lại
          </button>
        </div>
      </div>
      <table className="rs-rubric-table">
        <thead>
          <tr>
            <th>Bước</th>
            <th>Tình huống / Câu hỏi giám khảo</th>
            <th>Checklist ý chuẩn cần nêu</th>
          </tr>
        </thead>
        <tbody>
          {nodes.map((n, i) => {
            const tag = incomingBranchTag.get(n.id) ?? (n.kind === 'end' ? 'Bàn giao' : '');
            const bullets = stepBullets[i];
            return (
              <tr className="rs-node" id={`rs-step-${n.id}`} key={n.id}>
                <td data-col="Bước" className="rs-rubric-step-cell">
                  <span className="rs-step-badge">{i + 1}</span>
                </td>
                <td data-col="Tình huống" className="rs-rubric-prompt-cell">
                  {tag && <span className="rs-rubric-tag">{tag}</span>}
                  <p>{n.prompt}</p>
                  {n.kind === 'branch' && n.edges.length > 0 && (
                    <div className="rs-rubric-branch-hints">
                      {n.edges.map((e, j) => {
                        const targetIdx = indexById.get(e.target);
                        return (
                          <span key={j} className="rs-rubric-branch-chip">
                            {e.label}
                            {targetIdx != null ? ` → ${targetIdx + 1}` : ''}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </td>
                <td data-col="Checklist ý chuẩn" className="rs-rubric-checks-cell">
                  {bullets.map((line, bIdx) => {
                    const key = `${n.id}:${bIdx}`;
                    const checked = Boolean(checkedMap[key]);
                    return (
                      <label
                        key={key}
                        className={`rs-rubric-check${checked ? ' is-checked' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleCheck(key)}
                        />
                        <span>{line}</span>
                      </label>
                    );
                  })}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
