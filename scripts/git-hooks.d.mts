export interface HookStream {
  write: (chunk: string) => unknown;
}

export interface SecretDiffFinding {
  rule: string;
  file: string;
}

export interface PrePushRefUpdate {
  localRef: string;
  localOid: string;
  remoteRef: string;
  remoteOid: string;
}

export interface ObjectMeta {
  oid: string;
  type: string;
  size: number;
}

export interface RunPreCommitOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  stdout?: HookStream;
  stderr?: HookStream;
}

export interface RunPrePushOptions extends RunPreCommitOptions {
  stdinText?: string;
  remoteName?: string;
  remoteUrl?: string;
}

export const ZERO_OID: string;
export const MAX_ALLOWED_IMAGE_BYTES: number;
export const MAX_QA_TEXT_DUMP_BYTES: number;
export const MAX_GENERIC_STAGED_BLOB_BYTES: number;
export const MAX_GITLEAKS_NOT_REFS: number;

export function resolveRepoRoot(cwd?: string): string;

export function checkQaArtifactPath(
  repoRelPath: string,
  blobSizeBytes: number,
): string | null;

export function findHighConfidenceSecretsInDiff(
  diffText: string,
): SecretDiffFinding[];

export function parsePrePushStdin(stdinText: string): PrePushRefUpdate[];

export function detectGitleaksBinary(
  env?: Record<string, string | undefined>,
): string | null;

export function getObjectsMetaBatch(
  repoRoot: string,
  objectSpecs: readonly string[],
): Map<string, ObjectMeta | null>;

export function filterExistingLocalCommits(
  repoRoot: string,
  candidateOids: readonly string[],
): string[];

export function resolveVerifiedTargetRemoteCommits(
  repoRoot: string,
  refs: readonly PrePushRefUpdate[],
  remoteName?: string,
  remoteUrl?: string,
  env?: Record<string, string | undefined>,
  stderr?: HookStream,
): string[];

export function listOutgoingCommits(
  repoRoot: string,
  localOid: string,
  verifiedRemoteCommits: readonly string[],
): string[];

export function buildGitleaksLogOptsList(
  localOid: string,
  commits: readonly string[],
  verifiedRemoteCommits: readonly string[],
): string[];

export function loadApprovedHistoricalQaBlobs(
  repoRoot: string,
): Map<string, Set<string>>;

export function isApprovedHistoricalQaBlob(
  approvedMap: ReadonlyMap<string, ReadonlySet<string>>,
  repoRelPath: string,
  blobOid: string | undefined,
): boolean;

export function runPreCommit(options?: RunPreCommitOptions): number;

export function runPrePush(options?: RunPrePushOptions): number;

export function runGitHooksCli(argv?: string[]): number;
