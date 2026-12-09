import { invoke } from '@tauri-apps/api/core';

export interface SpikeRuntimeInfo {
  platform: string;
  dataRoot: string;
  booksDir: string;
  maxCacheBytes: number;
  maxOpenDocs: number;
}

export interface SpikeOpenPdfResult {
  bookId: string;
  pageCount: number;
  firstPageWidthPt: number;
  firstPageHeightPt: number;
  openMs: number;
}

export interface PickAndImportResult {
  bookId: string;
  destPath: string;
  byteLength: number;
}

export interface PdfCharBox {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PdfPageTextLayout {
  page_index: number;
  width_pt: number;
  height_pt: number;
  spans: PdfCharBox[];
}

export interface PdfMemoryStats {
  open_doc_count: number;
  tile_cache_bytes: number;
  tile_cache_entries: number;
}

export interface SvgSelfCheckResult {
  sha256: string;
  width: number;
  height: number;
  pngBytes: number;
  renderMs: number;
}

export interface ImportSummary {
  runId: string;
  releaseId: number;
  catalogId: string;
  catalogVersion: number;
  replay: boolean;
  newCount: number;
  changedCount: number;
  unchangedCount: number;
  svgAssetCount: number;
  srsCardsReset: number;
}

export interface QBankStats {
  sourceCount: number;
  releaseCount: number;
  moduleCount: number;
  lessonCount: number;
  questionCount: number;
  caseCount: number;
  svgAssetCount: number;
}

export interface FtsSearchHit {
  entity_kind: string;
  entity_id: string;
  title_nfc: string;
  snippet: string;
  rank: number;
}

export interface BackupResult {
  archivePath: string;
  archiveSha256: string;
  archiveBytes: number;
  fileCount: number;
  includesPdfs: boolean;
  prunedCount: number;
}

export interface RestoreResult {
  schemaVersion: number;
  restoredFiles: number;
  restoredPdfs: number;
}

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LibraryBook {
  id: string;
  title: string;
  authors: string;
  citationAliases: string[];
  pageLabelOffset: number;
  fileRelPath: string;
  fileSha256: string;
  pageCount: number;
  fileSizeBytes: number;
  lastOpenedMs: number | null;
  createdMs: number;
  updatedMs: number;
}

export interface BookImportResult {
  book: LibraryBook;
  deduplicated: boolean;
}

export interface UpdateBookMetadataInput {
  title: string;
  authors: string;
  citationAliases: string[];
  pageLabelOffset: number;
}

export interface ReadingPosition {
  bookId: string;
  pageIndex: number;
  scrollOffsetPermille: number;
  zoomPermille: number;
  updatedMs: number;
}

export interface LibraryOpenBookMetadataDto {
  bookId: string;
  pageCount: number;
  firstPageWidthPt: number;
  firstPageHeightPt: number;
  title: string | null;
  author: string | null;
  openMs: number;
}

export interface LibraryOpenBookDto {
  book: LibraryBook;
  metadata: LibraryOpenBookMetadataDto;
  position: ReadingPosition | null;
}

export interface PdfPageMetrics {
  pageIndex: number;
  widthPt: number;
  heightPt: number;
  label: string | null;
}

export interface PdfTocItem {
  title: string;
  pageIndex: number | null;
  depth: number;
  children: PdfTocItem[];
}

export interface PdfSearchHit {
  pageIndex: number;
  pageLabel: string | null;
  snippet: string;
  rects: NormalizedRect[];
}

export interface PdfSearchBatchResult {
  query: string;
  scannedPages: number;
  nextPageIndex: number | null;
  done: boolean;
  cancelled: boolean;
  hits: PdfSearchHit[];
}

export interface LibraryBookmark {
  id: string;
  bookId: string;
  pageIndex: number;
  label: string;
  createdMs: number;
  updatedMs: number;
}

export interface LibraryHighlight {
  id: string;
  bookId: string;
  pageIndex: number;
  rects: NormalizedRect[];
  colorKey: string;
  quotedText: string;
  noteText: string;
  termTags: string[];
  createdMs: number;
  updatedMs: number;
}

export interface CreateHighlightInput {
  bookId: string;
  pageIndex: number;
  rects: NormalizedRect[];
  colorKey: string;
  quotedText: string;
  noteText: string;
  termTags: string[];
}

export interface UpdateHighlightInput {
  colorKey: string;
  noteText: string;
  termTags: string[];
}

export interface MatchedTermSpan {
  startUtf16: number;
  endUtf16: number;
  matchedText: string;
  canonicalTerm: string;
  evidenceCount: number;
}

export type TermSourceKind = 'highlightTag' | 'clozeAnswer' | 'basicCardFront' | 'bookmark';

export interface TermEvidenceItem {
  sourceKind: TermSourceKind;
  sourceId: string;
  bookId: string | null;
  bookTitle: string | null;
  pageIndex: number | null;
  highlightId: string | null;
  quoteText: string;
  noteText: string;
  extraContext: string | null;
  updatedMs: number;
}

export interface KnowledgeIndexStats {
  uniqueTermCount: number;
  evidenceCount: number;
  buildMs: number;
}

export interface ResolvedCitation {
  bookId: string;
  bookTitle: string;
  pageIndex: number;
  printedPage: string | null;
  confidence: string;
}

export interface QBankPreviewListItem {
  questionId: number;
  externalId: string;
  moduleName: string;
  lessonName: string;
  stemExcerpt: string;
  referenceSource: string;
  hasSvg: boolean;
}

export interface QBankPreviewOption {
  ordinal: number;
  optionLabel: string;
  optionText: string;
  isCorrect: boolean;
  rationale: string;
}

export interface QBankPreviewMedia {
  ordinal: number;
  assetSha256: string;
  width: number;
  height: number;
  caption: string;
}

export interface QBankPreviewDetail {
  questionId: number;
  revisionId: number;
  externalId: string;
  moduleName: string;
  lessonName: string;
  difficulty: number;
  stem: string;
  stemTermSpans: MatchedTermSpan[];
  options: QBankPreviewOption[];
  attendingTip: string;
  keyLearningPoint: string;
  keyLearningTermSpans: MatchedTermSpan[];
  referenceSource: string;
  media: QBankPreviewMedia[];
}

export const ashApi = {
  spikeGetRuntimeInfo: () => invoke<SpikeRuntimeInfo>('spike_get_runtime_info'),
  spikeOpenPdfPath: (path: string) => invoke<SpikeOpenPdfResult>('spike_open_pdf_path', { path }),
  spikeGetPageTextLayout: (bookId: string, pageIndex: number) =>
    invoke<PdfPageTextLayout>('spike_get_page_text_layout', { bookId, pageIndex }),
  spikeGetPdfMetrics: () => invoke<PdfMemoryStats>('spike_get_pdf_metrics'),
  spikeCloseBook: (bookId: string) => invoke<void>('spike_close_book', { bookId }),
  spikePickAndImportPdf: () => invoke<PickAndImportResult>('spike_pick_and_import_pdf'),
  spikeSealUnsealSelfCheck: () => invoke<string>('spike_seal_unseal_self_check'),

  qbankImportGmhsZip: (path: string) => invoke<ImportSummary>('qbank_import_gmhs_zip', { path }),
  qbankPickAndImportGmhsZipAndroid: () =>
    invoke<ImportSummary>('qbank_pick_and_import_gmhs_zip_android'),
  qbankGetStats: () => invoke<QBankStats>('qbank_get_stats'),
  qbankSearchFts: (query: string, entityKind?: string | null, limit?: number | null) =>
    invoke<FtsSearchHit[]>('qbank_search_fts', {
      query,
      entityKind: entityKind ?? null,
      limit: limit ?? null,
    }),
  svgRenderSelfCheck: () => invoke<SvgSelfCheckResult>('svg_render_self_check'),
  secretSealerSelfCheck: () => invoke<string>('secret_sealer_self_check'),
  backupCreateArchive: (destPath: string | null, includePdfs: boolean) =>
    invoke<BackupResult>('backup_create_archive', { destPath, includePdfs }),
  backupRestoreArchive: (zipPath: string) =>
    invoke<RestoreResult>('backup_restore_archive', { zipPath }),

  libraryPickPdfFile: () => invoke<string | null>('library_pick_pdf_file'),
  libraryImportPdfPath: (path: string) => invoke<BookImportResult>('library_import_pdf_path', { path }),
  libraryPickAndImportPdfAndroid: () =>
    invoke<BookImportResult>('library_pick_and_import_pdf_android'),
  libraryListBooks: () => invoke<LibraryBook[]>('library_list_books'),
  libraryGetBook: (bookId: string) => invoke<LibraryBook | null>('library_get_book', { bookId }),
  libraryUpdateBookMetadata: (bookId: string, input: UpdateBookMetadataInput) =>
    invoke<LibraryBook>('library_update_book_metadata', { bookId, input }),
  libraryDeleteBook: (bookId: string) => invoke<void>('library_delete_book', { bookId }),
  libraryOpenBook: (bookId: string) => invoke<LibraryOpenBookDto>('library_open_book', { bookId }),
  libraryCloseBook: (bookId: string) => invoke<void>('library_close_book', { bookId }),
  libraryGetPageMetricsWindow: (bookId: string, startPage: number, count: number) =>
    invoke<PdfPageMetrics[]>('library_get_page_metrics_window', { bookId, startPage, count }),
  libraryGetPageTextLayout: (bookId: string, pageIndex: number) =>
    invoke<PdfPageTextLayout>('library_get_page_text_layout', { bookId, pageIndex }),
  libraryGetToc: (bookId: string) => invoke<PdfTocItem[]>('library_get_toc', { bookId }),
  libraryResolvePrintedPage: (bookId: string, printedLabel: string) =>
    invoke<number | null>('library_resolve_printed_page', { bookId, printedLabel }),
  libraryPrefetchPages: (bookId: string, centerPage: number, scalePermille: number) =>
    invoke<void>('library_prefetch_pages', { bookId, centerPage, scalePermille }),
  libraryBeginBookSearch: () => invoke<number>('library_begin_book_search'),
  libraryCancelBookSearch: () => invoke<number>('library_cancel_book_search'),
  librarySearchBookBatch: (
    bookId: string,
    query: string,
    startPage: number,
    maxPages: number,
    searchSeq: number,
  ) =>
    invoke<PdfSearchBatchResult>('library_search_book_batch', {
      bookId,
      query,
      startPage,
      maxPages,
      searchSeq,
    }),
  libraryGetReadingPosition: (bookId: string) =>
    invoke<ReadingPosition | null>('library_get_reading_position', { bookId }),
  librarySaveReadingPosition: (
    bookId: string,
    pageIndex: number,
    scrollOffsetPermille: number,
    zoomPermille: number,
  ) =>
    invoke<ReadingPosition>('library_save_reading_position', {
      bookId,
      pageIndex,
      scrollOffsetPermille,
      zoomPermille,
    }),
  libraryListBookmarks: (bookId: string) =>
    invoke<LibraryBookmark[]>('library_list_bookmarks', { bookId }),
  libraryCreateBookmark: (bookId: string, pageIndex: number, label: string) =>
    invoke<LibraryBookmark>('library_create_bookmark', { bookId, pageIndex, label }),
  libraryUpdateBookmark: (bookmarkId: string, label: string) =>
    invoke<LibraryBookmark>('library_update_bookmark', { bookmarkId, label }),
  libraryDeleteBookmark: (bookmarkId: string) =>
    invoke<void>('library_delete_bookmark', { bookmarkId }),
  libraryListHighlights: (bookId: string, pageIndex?: number | null) =>
    invoke<LibraryHighlight[]>('library_list_highlights', {
      bookId,
      pageIndex: pageIndex ?? null,
    }),
  libraryCreateHighlight: (input: CreateHighlightInput) =>
    invoke<LibraryHighlight>('library_create_highlight', { input }),
  libraryUpdateHighlight: (highlightId: string, input: UpdateHighlightInput) =>
    invoke<LibraryHighlight>('library_update_highlight', { highlightId, input }),
  libraryDeleteHighlight: (highlightId: string) =>
    invoke<void>('library_delete_highlight', { highlightId }),
  librarySuggestTermTags: (quotedText: string) =>
    invoke<string[]>('library_suggest_term_tags', { quotedText }),

  knowledgeGetStats: () => invoke<KnowledgeIndexStats>('knowledge_get_stats'),
  knowledgeScanText: (text: string) =>
    invoke<MatchedTermSpan[]>('knowledge_scan_text', { text }),
  knowledgeLookupTerm: (term: string) =>
    invoke<TermEvidenceItem[]>('knowledge_lookup_term', { term }),
  knowledgeResolveCitation: (referenceSource: string) =>
    invoke<ResolvedCitation | null>('knowledge_resolve_citation', { referenceSource }),

  qbankListPreviewQuestions: (limit?: number | null, offset?: number | null) =>
    invoke<QBankPreviewListItem[]>('qbank_list_preview_questions', {
      limit: limit ?? null,
      offset: offset ?? null,
    }),
  qbankGetPreviewQuestion: (questionId: number) =>
    invoke<QBankPreviewDetail | null>('qbank_get_preview_question', { questionId }),
} as const;
