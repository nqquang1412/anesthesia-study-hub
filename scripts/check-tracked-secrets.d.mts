export interface ForbiddenTrackedViolation {
  path: string;
  reason: string;
}

export interface GuardStream {
  write: (chunk: string) => unknown;
}

export interface RunTrackedSecretsGuardOptions {
  cwd?: string;
  paths?: readonly string[];
  stdout?: GuardStream;
  stderr?: GuardStream;
}

export function parseGitLsFilesZ(raw: string | Uint8Array): string[];

export function isForbiddenTrackedPath(repoRelPath: string): string | null;

export function findForbiddenTrackedPaths(
  paths: readonly string[],
): ForbiddenTrackedViolation[];

export function listTrackedFiles(cwd?: string): string[];

export function runTrackedSecretsGuard(
  options?: RunTrackedSecretsGuardOptions,
): number;

export function isMainEntry(
  metaUrl: string,
  argv1: string | undefined,
  platform?: string,
): boolean;
