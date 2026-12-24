// @vitest-environment node
import ts from 'typescript';
import { expect, it } from 'vitest';

// Lệnh chưa phân loại phải qua cổng hoặc có lý do trong docs/review/store-writes-211.md.
const outsideGate = new Set(`
  backupCancelRestorePreflight backupConfirmRestore backupListVerified backupPreflightInternal backupPreflightZipDialog
  syncGetStatus syncGoogleCancelSignIn syncResetFromDrive
  dashboardGetSnapshot studyListSessions practiceGetSession srsGetQueueCounts
  flashcardCountsByBookHighlights flashcardGetDueQueue flashcardListByQuestion flashcardListCards flashcardPickImageFile
  gmhsBuiltinQBankInfo knowledgeGetStats knowledgeLookupTerm knowledgeResolveCitation
  libraryBeginBookSearch libraryCancelBookSearch libraryCloseBook libraryGetBook libraryGetPageMetricsWindow
  libraryGetPageTextLayout libraryGetToc libraryListBookmarks libraryListBooks libraryListHighlights
  libraryOpenExternalUrl libraryPickPdfFiles libraryResolvePrintedPage librarySearchBookBatch librarySuggestTermTags
  library_pdf_index_status library_pdf_index_visibility library_preview_pdf_hit library_resolve_pdf_hit
  library_retry_pdf_index library_search_pdf_pages
  qbankCountMatchingQuestions qbankGetFilterCatalog qbankGetPreviewQuestion qbankGetStats
  qbankListPreviewQuestions qbankPickGmhsZipWindows qbankSearchFts
  resourceSearch resource_calculate resource_draft_get resource_get resource_list resource_sources osce_resume
  set_system_bar_theme set_window_title spikeGetPdfMetrics spikeGetRuntimeInfo spike_get_page_text_layout
  studio_card_action studio_cram studio_edit_image studio_image studio_report ui_prefs_get ui_prefs_set
  InlineClozeDrawer.tsx:flashcardListDecks ImageEditor.tsx:flashcardListDecks Studio.tsx:practiceCramQuestions
  WorkbenchView.tsx:practiceApply useWorkbenchSession.ts:practiceApply
  WorkbenchView.tsx:studyGetSessionState useWorkbenchSession.ts:studyGetSessionState ResumeSessions.tsx:studyGetSessionState
  model.ts:op
`.trim().split(/\s+/));

function command(node: ts.CallExpression) {
  const callee = node.expression;
  if (ts.isPropertyAccessExpression(callee) && callee.expression.getText() === 'ashApi') {
    return callee.name.text;
  }
  if (!ts.isIdentifier(callee) || !['invoke', 'request'].includes(callee.text)) return;
  const arg = node.arguments[0];
  if (callee.text === 'request' && arg.getText() === 'op' && ts.findAncestor(node, parent =>
    ts.isIfStatement(parent) && parent.expression.getText() === "op === 'osce_history'",
  )) return;
  if (!ts.isStringLiteral(arg)) return arg.getText();
  const payload = node.arguments[1];
  if (arg.text === 'studio_exam' && payload && ts.isObjectLiteralExpression(payload)
    && payload.properties.length === 1 && payload.properties[0].name?.getText() === 'session') return;
  return arg.text;
}

it('#211: IPC mới phải qua cổng ghi hoặc được phân loại', () => {
  const sources = import.meta.glob<string>([
    '/src/**/*.{ts,tsx}', '!/src/**/*.test.*', '!/src/lib/tauriApi.ts',
  ], { query: '?raw', import: 'default', eager: true });
  expect(sources).toHaveProperty('/src/features/settings/SettingsView.tsx');
  const missing = new Set<string>();
  const gates = new Set(['runStoreWrite', 'writeStore', 'writeDraft', 'writeHighlight']);
  for (const [path, text] of Object.entries(sources)) {
    if (!/ashApi|invoke|request/.test(text)) continue;
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node)) {
        const name = command(node);
        const site = `${path.split('/').at(-1)}:${name}`;
        if (name && !outsideGate.has(name) && !outsideGate.has(site) && !ts.findAncestor(node.parent, parent =>
          ts.isCallExpression(parent) && gates.has(parent.expression.getText()),
        )) missing.add(site);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  expect([...missing].sort()).toEqual([]);
});
