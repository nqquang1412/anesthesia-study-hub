import { Channel, invoke } from '@tauri-apps/api/core';
import { notifyAndroidSafPickerStart } from './restoreErrors';

function invokeSafPicker<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  notifyAndroidSafPickerStart();
  return args === undefined ? invoke<T>(cmd) : invoke<T>(cmd, args);
}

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

export type PdfLinkTarget =
  | {
      kind: 'internal';
      pageIndex: number;
      yOffsetPermille?: number | null;
    }
  | {
      kind: 'external';
      url: string;
    };

export interface PdfPageLink {
  x: number;
  y: number;
  w: number;
  h: number;
  target: PdfLinkTarget;
}

export interface PdfPageTextLayout {
  page_index: number;
  width_pt: number;
  height_pt: number;
  spans: PdfCharBox[];
  links?: PdfPageLink[];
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

export type BuiltinQBankInfo =
  | { status: 'unavailable'; questionCount: 0; sha256: null }
  | { status: 'available' | 'installed' | 'conflict'; questionCount: number; sha256: string };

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
  displayName?: string | null;
  archiveSha256: string;
  archiveBytes: number;
  fileCount: number;
  includesPdfs: boolean;
  prunedCount: number;
}

export type BackupKind = 'auto' | 'preRestore' | 'manual';

export type RestoreSourceKind = 'externalZip' | 'internalBackup';

export interface StoreCountsSummary {
  questionCount: number;
  flashcardCount: number;
  srsReviewCount: number;
  bookCount: number;
  hasInProgressExam: boolean;
}

export interface RestorePreflightDto {
  token: string;
  sourceKind: RestoreSourceKind;
  sourceFileName: string | null;
  displayName: string | null;
  archiveSha256: string;
  archiveBytes: number;
  schemaVersion: number;
  createdAtUtc: string;
  includesPdfs: boolean;
  fileCount: number;
  pdfFileCount: number;
  mediaFileCount: number;
  totalExpandedBytes: number;
  backupCounts: StoreCountsSummary;
  liveStoreUnavailable: boolean;
  liveCounts: StoreCountsSummary | null;
  isLiveStoreEmpty: boolean;
  requiresOverwriteAck: boolean;
  preRestoreWillIncludePdfs: boolean;
  rescueCopyRequired: boolean;
  livePendingSyncOutboxCount: number | null;
  livePendingResourceOutboxCount: number | null;
  liveOpenTutorOrPracticeCount: number | null;
  liveResourceDraftCount: number | null;
  pdfsRemovedOnRestoreCount: number;
  pdfsOverwrittenOnRestoreCount: number;
  backupBooksMissingPdfOnDeviceCount: number;
  backupBooksMismatchedPdfOnDeviceCount: number;
  requiredDiskBytes: number;
  availableDiskBytes: number;
  insufficientDiskSpace: boolean;
  ttlSeconds: number;
}

export interface RestoreResult {
  schemaVersion: number;
  restoredFiles: number;
  restoredPdfs: number;
  syncPaused: boolean;
  preRestoreBackupFile: string | null;
  activeExamSessionId: string | null;
  recoveredFromLockedStore: boolean;
  cleanupWarning: string | null;
  restoredCounts?: StoreCountsSummary | null;
}

export interface QueueSummary {
  qbankDueCount: number;
  flashcardDueCount: number;
  totalDueCount: number;
  qbankTotalCount: number;
  flashcardTotalCount: number;
  suspendedCount: number;
}

export interface ActiveSessionCard {
  id: string;
  mode: string;
  status: string;
  title: string;
  answeredCount: number;
  totalItems: number;
  currentItemOrdinal: number;
  remainingMs: number | null;
  updatedAtUtc: string;
}

export interface RecentBookCard {
  bookId: string;
  title: string;
  authors: string;
  pageIndex: number;
  pageCount: number;
  lastOpenedMs: number;
}

export interface AccuracyMetric {
  correct: number;
  total: number;
  percent: number | null;
  recent30dCorrect: number;
  recent30dTotal: number;
  recent30dPercent: number | null;
  prev30dCorrect: number;
  prev30dTotal: number;
  prev30dPercent: number | null;
  deltaPercent: number | null;
}

export interface RetentionMetric {
  passed: number;
  total: number;
  percent: number | null;
  prev30dPassed: number;
  prev30dTotal: number;
  prev30dPercent: number | null;
  deltaPercent: number | null;
}

export interface MasteryBreakdown {
  mastered: number;
  learning: number;
  needsReview: number;
  unseen: number;
  totalActive: number;
}

export interface ModuleCompetencyRow {
  externalId: string;
  code: number;
  name: string;
  orderIndex: number;
  totalQuestions: number;
  mastered: number;
  learning: number;
  needsReview: number;
  unseen: number;
  dueSrsCount: number;
  attemptsCorrect: number;
  attemptsTotal: number;
  accuracyPercent: number | null;
}

export interface LessonCompetencyRow {
  externalId: string;
  moduleExternalId: string;
  name: string;
  orderIndex: number;
  totalQuestions: number;
  mastered: number;
  learning: number;
  needsReview: number;
  unseen: number;
  dueSrsCount: number;
}

export interface TutorPace {
  medianFocusMs: number;
  sampleSize: number;
}

export interface DailyTrendPoint {
  dateYmd: string;
  labelDm: string;
  attemptsTotal: number;
  attemptsCorrect: number;
  accuracyPercent: number | null;
  srsReviews: number;
  srsPassed: number;
  srsRetentionPercent: number | null;
  activityTotal: number;
}

export interface HeatmapDayCell {
  dateYmd: string;
  weekdayMon0: number;
  weekIndex: number;
  attemptsCount: number;
  srsReviewsCount: number;
  totalActivity: number;
  intensityLevel: number;
}

export interface ForecastDayBucket {
  dayOffset: number;
  dateYmd: string;
  labelShort: string;
  qbankDue: number;
  flashcardDue: number;
  totalDue: number;
  isToday: boolean;
}

export interface OsceDueTargetDto {
  id: string;
  title: string;
  scope: string;
  status: string;
}

export interface OsceDashboardSummaryDto {
  dueCount: number;
  scheduledCount: number;
  inProgressCount: number;
  nextTarget: OsceDueTargetDto | null;
}

export interface ResourceSearchHitDto {
  id: string;
  kind: 'osce' | 'formula' | 'score' | 'drug' | string;
  title: string;
  scope: string;
  tags: string[];
  origin: 'r1' | 'custom' | string;
  dueEpochMs?: number | null;
}

export interface DashboardSnapshot {
  generatedEpochMs: number;
  tzOffsetMinutes: number;
  queue: QueueSummary;
  osce?: OsceDashboardSummaryDto | null;
  resumableSessions: ActiveSessionCard[];
  recentBook: RecentBookCard | null;
  tutorAccuracy: AccuracyMetric;
  examScore: AccuracyMetric;
  fsrsRetention30d: RetentionMetric;
  mastery: MasteryBreakdown;
  modules: ModuleCompetencyRow[];
  lessons: LessonCompetencyRow[];
  tutorPace: TutorPace | null;
  trend30d: DailyTrendPoint[];
  heatmap26w: HeatmapDayCell[];
  currentStreakDays: number;
  longestStreakDays: number;
  forecast7d: ForecastDayBucket[];
  forecastOverdueCount: number;
  weakQuestionCount?: number;
  leechCardCount?: number;
}

export type SyncStatusKind =
  | 'disabled'
  | 'ready'
  | 'pausedAfterRestore'
  | 'authRequired'
  | 'error';

export interface SyncDeviceStatusDto {
  deviceId: string;
  syncStatus: SyncStatusKind;
  driveFolderId: string | null;
  driveFolderName: string;
  accountLabel: string | null;
  pendingOutboxCount: number;
  appliedEventsCount: number;
  lastSuccessfulSyncMs: number | null;
  lastErrorCode: string | null;
  oauthConfigured: boolean;
  hasSealedToken: boolean;
}

export interface DeferredSyncSourceDto {
  kind: 'book' | 'qbank' | 'flashcard' | 'reviewParent' | 'other' | string;
  key: string;
  label: string;
  eventCount: number;
}

export interface SyncApplyReport {
  envelopesProcessed: number;
  eventsApplied: number;
  eventsSkipped: number;
  eventsDeferred: number;
  blobsImported: number;
  fsrsCardsReplayed: number;
  sessionsImported: number;
  deferredSources?: DeferredSyncSourceDto[];
}

export type SyncApplyReportDto = SyncApplyReport;

export interface LocalSyncExportResult {
  archivePath: string;
  archiveSha256: string;
  archiveBytes: number;
  eventCount: number;
  blobCount: number;
}

export interface SyncRunReport {
  uploadedEvents: number;
  uploadedBlobs: number;
  pulledEnvelopes: number;
  applyReport: SyncApplyReport;
  syncedAtMs: number;
}

export interface RemoteBookEntry {
  driveFileId: string;
  name: string;
  sizeBytes: number;
  modifiedTime: string | null;
  ashBookId: string | null;
  ashSha256: string | null;
  localPresent: boolean;
}

export interface BackupEntrySummary {
  fileName: string;
  archivePath: string;
  createdAtUtc: string;
  schemaVersion: number;
  fileCount: number;
  includesPdfs: boolean;
  archiveBytes: number;
  backupKind: BackupKind;
}

export interface AutoBackupOutcome {
  created: boolean;
  backup: Omit<BackupResult, 'prunedCount'> | null;
  existingTodayPath: string | null;
  prunedCount: number;
  verifiedCount: number;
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
  lastReadPageIndex?: number | null;
  highlightCount?: number;
}

export interface BookImportResult {
  book: LibraryBook;
  deduplicated: boolean;
}

export interface LibraryBatchImportFailure {
  displayName: string | null;
  reason: string;
}

export interface LibraryBatchImportResult {
  imported: BookImportResult[];
  deduplicated: BookImportResult[];
  failed: LibraryBatchImportFailure[];
}

export type LibraryBatchImportResultDto = LibraryBatchImportResult;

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
  pageApproximate?: boolean;
}

export interface BookQuestionStudyLink {
  questionId: number;
  externalId: string;
  stemPreview: string;
  referenceSource: string;
  pageIndex: number | null;
  printedPage: string | null;
  chapterHint: string | null;
  pageApproximate: boolean;
  confidence: string;
  masteryStatus: 'unseen' | 'wrong' | 'learning' | 'mastered' | string;
  wrongAttempts: number;
  totalAttempts: number;
}

export interface BookFlashcardStudyLink {
  flashcardId: string;
  cardType: string;
  isOcclusion?: boolean;
  frontPreview: string;
  sourceKind: string;
  pageIndex: number | null;
  chapterHint: string | null;
  pageApproximate: boolean;
  sourceHighlightId: string | null;
  sourceQuestionId: number | null;
  dueEpochMs: number | null;
  lapses: number;
}

export interface BookStudyLinksSnapshot {
  bookId: string;
  questions: BookQuestionStudyLink[];
  flashcards: BookFlashcardStudyLink[];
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

export type SrsRating = 'again' | 'hard' | 'good' | 'easy';
export type SrsRatingCode = 1 | 2 | 3 | 4;
export type SrsRatingInput = SrsRatingCode | SrsRating;
export type SrsCardStateKind = 'new' | 'learning' | 'review' | 'relearning';
export type SrsCardKind = 'qbank' | 'flashcard';
export type RatingSource = 'auto' | 'userOverride' | 'manual';

export interface RatingIntervalPreview {
  rating: number;
  scheduledDays: number;
  dueEpochMs: number;
  labelVi: string;
}

export interface SrsCardRecord {
  cardId: string;
  cardKind: SrsCardKind;
  questionId: number | null;
  flashcardId: string | null;
  pinnedRevisionId: number | null;
  schedulerVersion: string;
  state: SrsCardStateKind;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  dueEpochMs: number;
  lastReviewEpochMs: number | null;
  reps: number;
  lapses: number;
  isSuspended: boolean;
  createdMs: number;
  updatedMs: number;
}

export interface SrsReviewLogRecord {
  id: string;
  cardId: string;
  idempotencyKey: string;
  supersedesLogId: string | null;
  attemptId: number | null;
  rating: SrsRating;
  ratingSource: RatingSource;
  stateBefore: SrsCardStateKind;
  stateAfter: SrsCardStateKind;
  stabilityBefore: number;
  stabilityAfter: number;
  difficultyBefore: number;
  difficultyAfter: number;
  elapsedDays: number;
  scheduledDays: number;
  reviewEpochMs: number;
  dueEpochMsAfter: number;
  activeFocusMs: number | null;
  schedulerVersion: string;
  sourceDeviceId: string | null;
  createdMs: number;
}

export interface SrsReviewOutcome {
  card: SrsCardRecord;
  log: SrsReviewLogRecord;
  idempotentReplay: boolean;
  intervalPreviews: [
    RatingIntervalPreview,
    RatingIntervalPreview,
    RatingIntervalPreview,
    RatingIntervalPreview,
  ];
  /** `false`: previews are not the card's next schedule (older or same-time review) — hide numbers (02-B). Absent = `true`. */
  intervalPreviewsExact?: boolean;
}

export interface SrsQueueCounts {
  qbankDueCount: number;
  flashcardDueCount: number;
  totalDueCount: number;
  qbankTotalCount: number;
  flashcardTotalCount: number;
  suspendedCount: number;
  flashcardSuspendedCount?: number;
}

export type StudyMode = 'tutor' | 'exam';
export type StudySessionStatus = 'inProgress' | 'paused' | 'submitted' | 'abandoned';
export type QuestionPoolFilter = 'all' | 'unanswered' | 'dueSrs' | 'incorrect' | 'flagged' | 'mastered';

export interface QBankFilterLessonDto {
  externalId: string;
  moduleExternalId: string;
  name: string;
  orderIndex: number;
  questionCount: number;
}

export interface QBankFilterModuleDto {
  externalId: string;
  code: number;
  name: string;
  orderIndex: number;
  questionCount: number;
  lessons: QBankFilterLessonDto[];
}

export interface QBankFilterCatalog {
  totalQuestions: number;
  unansweredCount: number;
  dueSrsCount: number;
  incorrectCount: number;
  flaggedCount: number;
  masteredCount?: number;
  modules: QBankFilterModuleDto[];
}

export type PracticeAction =
  | { type: 'openItem'; itemOrdinal: number }
  | { type: 'updateDraft'; itemOrdinal: number; selectedOptionOrdinal: number | null; isFlagged: boolean | null }
  | { type: 'submitTutor' | 'lockStep'; itemOrdinal: number; selectedOptionOrdinal: number }
  | { type: 'observeClock' | 'pause' | 'resume' | 'finish' | 'abandon' | 'dismiss' };

export interface PracticeResponse {
  kind: 'practice';
  state: StudySessionStateDto;
}

export interface QBankLessonKey {
  moduleExternalId: string;
  lessonExternalId: string;
}

export interface StudyCreateSessionInput {
  mode: StudyMode;
  title?: string | null;
  pool?: QuestionPoolFilter;
  moduleExternalIds?: string[];
  lessonExternalIds?: string[];
  lessonKeys?: QBankLessonKey[];
  difficulties?: number[];
  questionLimit?: number | null;
  keepCaseOrder?: boolean;
  shuffle?: boolean;
  timeLimitSeconds?: number | null;
  questionIds?: number[];
  quickMode?: boolean;
}

export interface StudioRowDto {
  id: string;
  title: string;
  topic: string;
  lesson: string;
  reasons: string[];
  updated: boolean;
  evidence: string;
  revision: number;
  questionId?: number;
  sourceQuestionId?: number;
  sourceHighlightId?: string;
  bookId?: string;
  bookTitle?: string;
  pageIndex?: number;
}

export interface StudioCramPlan {
  items: [string, number][];
  added: number;
  removed: number;
  session: string | null;
}

export interface ExamMissedCardsPlan {
  missedQuestionCount: number;
  coveredQuestionCount: number;
  plan: StudioCramPlan;
}

export interface VitalsLabRow {
  flag: string;
  label: string;
  value: string;
}

export interface BedsideVitals {
  enabled: boolean;
  rr: string | null;
  bp: string | null;
  temp: string | null;
  hr: string | null;
  spo2: string | null;
  etco2: string | null;
  abgOrLabs: VitalsLabRow[];
}

export interface ClinicalCaseStepContext {
  caseRevisionId: number;
  caseExternalId: string;
  scenarioBase: string;
  stepOrdinal: number;
  totalSteps: number;
  stepNewInfo: string | null;
  previousStepItemOrdinal: number | null;
}

export interface StudySessionOptionDto {
  ordinal: number;
  optionLabel: string;
  optionText: string;
  isCorrect: boolean | null;
  rationale: string | null;
}

export interface StudySessionSrsStateDto {
  cardId: string;
  state: SrsCardStateKind;
  stability: number;
  difficulty: number;
  scheduledDays: number;
  dueEpochMs: number;
  lastReviewEpochMs: number | null;
  reps: number;
  lapses: number;
  isSuspended: boolean;
  lastLogId: string | null;
  currentRating: SrsRating | null;
  ratingSource: RatingSource | null;
  advisedRating: SrsRating;
  advisedReasonCode: string;
  intervalPreviews: [
    RatingIntervalPreview,
    RatingIntervalPreview,
    RatingIntervalPreview,
    RatingIntervalPreview,
  ];
  /** `false`: previews are not the card's next schedule (older or same-time review) — hide numbers (02-B). Absent = `true`. */
  intervalPreviewsExact?: boolean;
  /** Client-only (never sent by the backend): rating code of the last override that failed for this review; cleared on success. */
  overrideFailedRating?: SrsRatingCode | null;
}

export interface StudySessionItemNavDto {
  sessionItemId: number;
  itemOrdinal: number;
  questionId: number;
  externalId: string;
  isLocked: boolean;
  isFlagged: boolean;
  isSubmitted: boolean;
  hasDraft: boolean;
  draftOptionOrdinal: number | null;
  isCorrect: boolean | null;
  isUnanswered: boolean | null;
  caseStepOrdinal: number | null;
  caseTotalSteps: number | null;
}

export interface PreviousAttemptDto {
  selectedOptionOrdinal: number | null;
  isCorrect: boolean;
  submittedEpochMs: number;
  mode: StudyMode;
}

export interface StudySessionItemDetailDto {
  sessionItemId: number;
  itemOrdinal: number;
  questionId: number;
  questionRevisionId: number;
  externalId: string;
  moduleExternalId: string;
  moduleName: string;
  lessonExternalId: string;
  lessonName: string;
  difficulty: number;
  isLocked: boolean;
  isFlagged: boolean;
  isSubmitted: boolean;
  draftOptionOrdinal: number | null;
  selectedOptionOrdinal: number | null;
  isCorrect: boolean | null;
  isUnanswered: boolean | null;
  activeFocusMs: number | null;
  stem: string;
  keyInfoPhrases: string[];
  stemTermSpans: MatchedTermSpan[];
  vitals: BedsideVitals | null;
  media: QBankPreviewMedia[];
  options: StudySessionOptionDto[];
  attendingTip: string | null;
  keyLearningPoint: string | null;
  keyLearningTermSpans: MatchedTermSpan[];
  referenceSource: string | null;
  caseContext: ClinicalCaseStepContext | null;
  srs: StudySessionSrsStateDto | null;
  previousAttempt: PreviousAttemptDto | null;
}

export interface StudySessionSummaryDto {
  id: string;
  mode: StudyMode;
  status: StudySessionStatus;
  title: string;
  keepCaseOrder: boolean;
  totalItems: number;
  currentItemOrdinal: number;
  timeLimitSeconds: number | null;
  startedEpochMs: number;
  deadlineEpochMs: number | null;
  lastObservedEpochMs: number;
  remainingMs: number | null;
  pausedEpochMs: number | null;
  submittedEpochMs: number | null;
  abandonedEpochMs: number | null;
  submissionReason: string | null;
  answeredCount: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  scorePercent: number | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface StudySessionStateDto {
  session: StudySessionSummaryDto;
  activeItem: StudySessionItemDetailDto;
  navItems: StudySessionItemNavDto[];
}

export type FlashcardCardType = 'basic' | 'cloze';
export type FlashcardSourceKind = 'manual' | 'qbank' | 'libraryHighlight';

export interface FlashcardDeckRecord {
  id: string;
  name: string;
  description: string | null;
  colorToken: string | null;
  sortOrder: number;
  isDefault: boolean;
  cardCount: number;
  createdMs: number;
  updatedMs: number;
}

export interface FlashcardImageRef {
  sha256: string;
  caption?: string | null;
}

export interface FlashcardMediaBlobRecord {
  sha256: string;
  mimeType: string;
  fileExt: string;
  byteLength: number;
  width: number;
  height: number;
  createdMs: number;
  diskPath: string;
  deduplicated: boolean;
}

export interface FlashcardRecord {
  id: string;
  deckId: string;
  deckName: string;
  cardType: FlashcardCardType;
  front: string;
  back: string;
  clozeTemplate: string | null;
  extraNote: string | null;
  imageRefs: FlashcardImageRef[];
  sourceKind: FlashcardSourceKind;
  sourceRef: unknown;
  sourceQuestionId: number | null;
  sourceHighlightId: string | null;
  bookId: string | null;
  bookTitle: string | null;
  pageIndex: number | null;
  isSuspended: boolean;
  dueEpochMs: number | null;
  createdMs: number;
  updatedMs: number;
}

export interface ClozeBlank {
  index: number;
  answer: string;
  hint: string | null;
  rawStartByte: number;
  rawEndByte: number;
}

export interface FlashcardReviewItem {
  card: FlashcardRecord;
  srs: SrsCardRecord;
  clozeBlanks: ClozeBlank[];
  intervalPreviews: [
    RatingIntervalPreview,
    RatingIntervalPreview,
    RatingIntervalPreview,
    RatingIntervalPreview,
  ];
}

export interface FlashcardCardPayload {
  deckId?: string | null;
  cardType: FlashcardCardType;
  front?: string;
  back?: string;
  clozeTemplate?: string | null;
  extraNote?: string | null;
  imageRefs?: FlashcardImageRef[];
  sourceKind?: FlashcardSourceKind;
  sourceRef?: unknown;
  sourceQuestionId?: number | null;
  sourceHighlightId?: string | null;
}

export const ashApi = {
  spikeGetRuntimeInfo: () => invoke<SpikeRuntimeInfo>('spike_get_runtime_info'),
  spikeOpenPdfPath: (path: string) => invoke<SpikeOpenPdfResult>('spike_open_pdf_path', { path }),
  spikeGetPageTextLayout: (bookId: string, pageIndex: number) =>
    invoke<PdfPageTextLayout>('spike_get_page_text_layout', { bookId, pageIndex }),
  spikeGetPdfMetrics: () => invoke<PdfMemoryStats>('spike_get_pdf_metrics'),
  spikeCloseBook: (bookId: string) => invoke<void>('spike_close_book', { bookId }),
  androidTakePendingSafNotice: () => invoke<string | null>('android_take_pending_saf_notice'),
  spikePickAndImportPdf: () => invokeSafPicker<PickAndImportResult>('spike_pick_and_import_pdf'),
  spikeSealUnsealSelfCheck: () => invoke<string>('spike_seal_unseal_self_check'),

  gmhsBuiltinQBankInfo: () => invoke<BuiltinQBankInfo>('gmhs_builtin_qbank_info'),
  gmhsImportBuiltinQBank: () => invoke<ImportSummary>('gmhs_import_builtin_qbank'),
  qbankImportGmhsZip: (path: string) => invoke<ImportSummary>('qbank_import_gmhs_zip', { path }),
  qbankPickGmhsZipWindows: () => invoke<string | null>('qbank_pick_gmhs_zip_windows'),
  qbankPickAndImportGmhsZipAndroid: () =>
    invokeSafPicker<ImportSummary>('qbank_pick_and_import_gmhs_zip_android'),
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

  libraryPickPdfFile: () => invoke<string | null>('library_pick_pdf_file'),
  libraryPickPdfFiles: () => invoke<string[]>('library_pick_pdf_files'),
  libraryImportPdfPath: (path: string) => invoke<BookImportResult>('library_import_pdf_path', { path }),
  libraryImportPdfPaths: (paths: string[]) =>
    invoke<LibraryBatchImportResult>('library_import_pdf_paths', { paths }),
  libraryPickAndImportPdfAndroid: () =>
    invokeSafPicker<BookImportResult>('library_pick_and_import_pdf_android'),
  libraryPickAndImportPdfsAndroid: () =>
    invokeSafPicker<LibraryBatchImportResult>('library_pick_and_import_pdfs_android'),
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
  libraryOpenExternalUrl: (url: string) => invoke<void>('library_open_external_url', { url }),

  knowledgeGetStats: () => invoke<KnowledgeIndexStats>('knowledge_get_stats'),
  knowledgeScanText: (text: string) =>
    invoke<MatchedTermSpan[]>('knowledge_scan_text', { text }),
  knowledgeLookupTerm: (term: string) =>
    invoke<TermEvidenceItem[]>('knowledge_lookup_term', { term }),
  knowledgeResolveCitation: (referenceSource: string) =>
    invoke<ResolvedCitation | null>('knowledge_resolve_citation', { referenceSource }),
  knowledgeListBookStudyLinks: (bookId: string) =>
    invoke<BookStudyLinksSnapshot>('knowledge_list_book_study_links', { bookId }),

  qbankListPreviewQuestions: (limit?: number | null, offset?: number | null) =>
    invoke<QBankPreviewListItem[]>('qbank_list_preview_questions', {
      limit: limit ?? null,
      offset: offset ?? null,
    }),
  qbankGetPreviewQuestion: (questionId: number) =>
    invoke<QBankPreviewDetail | null>('qbank_get_preview_question', { questionId }),

  qbankCountMatchingQuestions: (input: Pick<StudyCreateSessionInput,
    'pool' | 'moduleExternalIds' | 'lessonExternalIds' | 'lessonKeys' | 'difficulties' | 'quickMode'>) =>
    invoke<{ matchedCount: number; asOfEpochMs: number }>('qbank_count_matching_questions', { input }),
  qbankGetFilterCatalog: () => invoke<QBankFilterCatalog>('qbank_get_filter_catalog'),
  studyListSessions: (limit?: number | null) =>
    invoke<StudySessionSummaryDto[]>('study_list_sessions', { limit: limit ?? null }),
  practiceCreateSession: (input: StudyCreateSessionInput) =>
    invoke<PracticeResponse>('practice_create_session', { input }),
  practiceCramQuestions: (questionIds: number[]) =>
    invoke<PracticeResponse>('practice_cram_questions', { questionIds }),
  practiceGetSession: () => invoke<PracticeResponse | null>('practice_get_session'),
  practiceApply: (sessionId: string, action: PracticeAction) =>
    invoke<PracticeResponse | null>('practice_apply', { sessionId, action }),
  studyCreateSession: (input: StudyCreateSessionInput) =>
    invoke<StudySessionStateDto>('study_create_session', { input }),
  studyGetSessionState: (sessionId: string, itemOrdinal?: number | null) =>
    invoke<StudySessionStateDto>('study_get_session_state', {
      sessionId,
      itemOrdinal: itemOrdinal ?? null,
    }),
  studyObserveClock: (sessionId: string) =>
    invoke<StudySessionStateDto>('study_observe_clock', { sessionId }),
  studyUpdateItemDraft: (
    sessionId: string,
    itemOrdinal: number,
    draftOptionOrdinal?: number | null,
    isFlagged?: boolean | null,
  ) =>
    invoke<void>('study_update_item_draft', {
      sessionId,
      itemOrdinal,
      draftOptionOrdinal: draftOptionOrdinal ?? null,
      isFlagged: isFlagged ?? null,
    }),
  studyLockExamCaseStep: (
    sessionId: string,
    itemOrdinal: number,
    selectedOptionOrdinal: number,
  ) =>
    invoke<StudySessionStateDto>('study_lock_exam_case_step', {
      sessionId,
      itemOrdinal,
      selectedOptionOrdinal,
    }),
  studySubmitTutorItem: (
    sessionId: string,
    itemOrdinal: number,
    selectedOptionOrdinal: number,
    activeFocusMs: number,
  ) =>
    invoke<StudySessionStateDto>('study_submit_tutor_item', {
      sessionId,
      itemOrdinal,
      selectedOptionOrdinal,
      activeFocusMs,
    }),
  studyPauseTutorSession: (sessionId: string) =>
    invoke<StudySessionSummaryDto>('study_pause_tutor_session', { sessionId }),
  studyResumeTutorSession: (sessionId: string) =>
    invoke<StudySessionStateDto>('study_resume_tutor_session', { sessionId }),
  studyFinishOrAbandonSession: (
    sessionId: string,
    abandon: boolean,
    focusMsByItem?: Record<number, number> | null,
  ) =>
    invoke<StudySessionStateDto>('study_finish_or_abandon_session', {
      sessionId,
      abandon,
      focusMsByItem: focusMsByItem ?? null,
    }),
  srsOverrideReview: (
    targetLogId: string,
    newRating: SrsRatingInput,
    idempotencyKey: string,
  ) =>
    invoke<SrsReviewOutcome>('srs_override_review', {
      targetLogId,
      newRating,
      idempotencyKey,
    }),
  srsGetQueueCounts: () => invoke<SrsQueueCounts>('srs_get_queue_counts'),

  flashcardListDecks: () => invoke<FlashcardDeckRecord[]>('flashcard_list_decks'),
  flashcardCreateDeck: (
    name: string,
    description?: string | null,
    colorToken?: string | null,
  ) =>
    invoke<FlashcardDeckRecord>('flashcard_create_deck', {
      name,
      description: description ?? null,
      colorToken: colorToken ?? null,
    }),
  flashcardUpdateDeck: (
    deckId: string,
    name: string,
    description?: string | null,
    colorToken?: string | null,
    sortOrder?: number | null,
  ) =>
    invoke<FlashcardDeckRecord>('flashcard_update_deck', {
      deckId,
      name,
      description: description ?? null,
      colorToken: colorToken ?? null,
      sortOrder: sortOrder ?? null,
    }),
  flashcardDeleteDeck: (deckId: string) =>
    invoke<void>('flashcard_delete_deck', { deckId }),
  flashcardListCards: (
    deckId?: string | null,
    limit?: number | null,
    offset?: number | null,
  ) =>
    invoke<FlashcardRecord[]>('flashcard_list_cards', {
      deckId: deckId ?? null,
      limit: limit ?? null,
      offset: offset ?? null,
    }),
  flashcardListByQuestion: (questionId: number) =>
    invoke<FlashcardRecord[]>('flashcard_list_by_question', { questionId }),
  flashcardCountsByBookHighlights: (bookId: string) =>
    invoke<Record<string, number>>('flashcard_counts_by_book_highlights', { bookId }),
  flashcardCountsByQuestions: (questionIds: readonly number[]) =>
    invoke<Record<string, number>>('flashcard_counts_by_questions', { questionIds }),
  flashcardCreateCard: (input: FlashcardCardPayload) =>
    invoke<FlashcardRecord>('flashcard_create_card', { input }),
  flashcardUpdateCard: (flashcardId: string, input: FlashcardCardPayload) =>
    invoke<FlashcardRecord>('flashcard_update_card', { flashcardId, input }),
  flashcardDeleteCard: (flashcardId: string) =>
    invoke<void>('flashcard_delete_card', { flashcardId }),
  flashcardGetDueQueue: (deckId?: string | null, limit?: number | null) =>
    invoke<FlashcardReviewItem[]>('flashcard_get_due_queue', {
      deckId: deckId ?? null,
      limit: limit ?? null,
    }),
  flashcardReviewCard: (
    flashcardId: string,
    rating: SrsRatingInput,
    idempotencyKey: string,
    activeFocusMs?: number | null,
  ) =>
    invoke<SrsReviewOutcome>('flashcard_review_card', {
      flashcardId,
      rating,
      idempotencyKey,
      activeFocusMs: activeFocusMs ?? null,
    }),
  flashcardSetSuspended: (flashcardId: string, isSuspended: boolean) =>
    invoke<SrsCardRecord>('flashcard_set_suspended', { flashcardId, isSuspended }),
  flashcardPickImageFile: () => invoke<string | null>('flashcard_pick_image_file'),
  flashcardImportImagePath: (path: string) =>
    invoke<FlashcardMediaBlobRecord>('flashcard_import_image_path', { path }),
  flashcardImportImageBytes: (bytes: number[] | Uint8Array) =>
    invoke<FlashcardMediaBlobRecord>('flashcard_import_image_bytes', {
      bytes: Array.isArray(bytes) ? bytes : Array.from(bytes),
    }),
  flashcardPickImageAndroid: () =>
    invokeSafPicker<FlashcardMediaBlobRecord>('flashcard_pick_image_android'),
  flashcardCaptureImageAndroid: () =>
    invokeSafPicker<FlashcardMediaBlobRecord>('flashcard_capture_image_android'),

  dashboardGetSnapshot: (tzOffsetMinutes: number) =>
    invoke<DashboardSnapshot>('dashboard_get_snapshot', { tzOffsetMinutes }),
  backupListVerified: () => invoke<BackupEntrySummary[]>('backup_list_verified'),
  backupRunDailyAutoCheck: () =>
    invoke<AutoBackupOutcome>('backup_run_daily_auto_check'),
  backupExportZipDialog: (includePdfs: boolean) =>
    invokeSafPicker<BackupResult | null>('backup_export_zip_dialog', { includePdfs }),
  backupPreflightZipDialog: () =>
    invokeSafPicker<RestorePreflightDto | null>('backup_preflight_zip_dialog'),
  backupPreflightInternal: (fileName: string) =>
    invoke<RestorePreflightDto>('backup_preflight_internal', { fileName }),
  backupConfirmRestore: (token: string, overwriteAck: boolean) =>
    invoke<RestoreResult>('backup_confirm_restore', { token, overwriteAck }),
  backupCancelRestorePreflight: (token: string) =>
    invoke<void>('backup_cancel_restore_preflight', { token }),

  syncGetStatus: () => invoke<SyncDeviceStatusDto>('sync_get_status'),
  syncExportLocalZip: (destPath?: string | null) =>
    invokeSafPicker<LocalSyncExportResult | null>('sync_export_local_zip', {
      destPath: destPath ?? null,
    }),
  syncImportLocalZip: (zipPath?: string | null) =>
    invokeSafPicker<SyncApplyReport | null>('sync_import_local_zip', {
      zipPath: zipPath ?? null,
    }),
  syncGoogleSignIn: (attempt?: string) => invoke<SyncDeviceStatusDto>('sync_google_sign_in', { attempt }),
  syncGoogleCancelSignIn: (attempt: string) => invoke<boolean>('sync_google_cancel_sign_in', { attempt }),
  syncGoogleSignOut: () => invoke<SyncDeviceStatusDto>('sync_google_sign_out'),
  syncGoogleRunNow: () => invoke<SyncRunReport>('sync_google_run_now'),
  syncResumeAfterRestore: () =>
    invoke<SyncDeviceStatusDto>('sync_resume_after_restore'),
  syncResetFromDrive: () => invoke<SyncApplyReport>('sync_reset_from_drive'),
  syncDriveListBooks: () => invoke<RemoteBookEntry[]>('sync_drive_list_books'),
  syncDriveUploadBook: (bookId: string, onProgress?: (percent: number) => void) => {
    const progress = new Channel<number>(onProgress);
    return invoke<RemoteBookEntry>('sync_drive_upload_book', { bookId, progress });
  },
  syncDriveDownloadBook: (driveFileId: string, onProgress?: (percent: number) => void) => {
    const progress = new Channel<number>(onProgress);
    return invoke<BookImportResult>('sync_drive_download_book', { driveFileId, progress });
  },
  resourceSearch: (query: string, limit?: number) =>
    invoke<ResourceSearchHitDto[]>('resource_search', { query, limit: limit ?? null }),
  studioExamMissedCardsCram: (
    sessionId: string,
    expected?: StudioCramPlan | null,
  ) =>
    invoke<ExamMissedCardsPlan>('studio_exam_missed_cards_cram', {
      sessionId,
      expected: expected ?? null,
    }),
} as const;
