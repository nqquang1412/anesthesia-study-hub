import { deck, imeFile, imeNames, settings } from './ds-source.mjs';

export const dialog = settings + 'RestorePreflightDialog.tsx';
export const panel = settings + 'SyncAndBackupPanel.tsx';
export const css = 'src/features/example/demo.css';
export const tsx = 'src/features/example/Demo.tsx';
export const primitive = 'src/styles/tokens/primitives.css';

export function fixture() {
  return new Map([
    [primitive, ':where(:root), [data-theme] { --ink: #123456; --control-touch: 48px; }'],
    ['src/styles/tokens/scales.css', `
      :root { --z-overlay: 8; --radius-8: 8px; --motion-short: 120ms; --space-4: 4px; }
      @theme inline { --spacing-touch: var(--control-touch); }
      @source inline("min-h-touch");
    `],
    [imeFile, `const root = document.documentElement;
      ${imeNames.map(name => "root.style.setProperty('" + name + "', `${size}px`);").join('\n')}`],
    [deck + 'clozeReview.css', '.flashcards-page { --deck-teal: var(--ink); }'],
    [deck + 'FlashcardsView.tsx', "const option = { cssVar: 'var(--deck-teal)' };"],
    [css, `
      .demo {
        color: var(--ink);
        z-index: var(--z-overlay);
        border-radius: var(--radius-8);
        transition: opacity var(--motion-short) ease;
        padding: var(--space-4);
        top: max(${imeNames.map(name => 'var(' + name + ')').join(', ')});
      }
      @media (max-width: 767px) { .old { font-size: 13px; } }
      @container (360px < width <= 500px) { .demo { display: grid; } }
    `],
    [tsx, `const Demo = () => <div data-testid="old" style={{ zIndex: 'var(--z-overlay)' }}
       className="min-h-touch md:z-(--z-overlay) text-[var(--ink)]" />;`],
    [dialog, `function RestorePreflightDialog() {
      return <dialog data-testid="restore-preflight-dialog">
        <div data-testid="restore-preflight-meta" className="meta" style={{ background: 'var(--bg-surface)' }} />
        <table data-testid="restore-preflight-comparison" className="table"><thead>
          <tr style={{ background: 'var(--bg-surface)' }} />
        </thead></table>
        <div data-testid="restore-preflight-disk-info" className="disk" style={{ background: 'var(--bg-surface)' }} />
        {preflight.requiresOverwriteAck && <label className="ack" style={{ background: 'var(--bg-surface)' }} />}
      </dialog>;
    }`],
    [panel, `function SyncAndBackupPanel() {
      return <div data-testid="verified-backups-list">
        <span data-testid={\`backup-kind-\${entry.fileName}\`} className="badge" style={{ background: 'var(--bg-surface)' }} />
      </div>;
    }`],
  ]);
}
