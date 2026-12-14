export interface CanonicalizeOptions {
  platform?: string;
  realpathNative?: (targetPath: string) => string;
}

export interface BuildSpawnOptionsInput extends CanonicalizeOptions {
  cwd: string;
  env?: Record<string, string | undefined>;
}

export interface VitestSpawnOptions {
  cwd: string;
  env: Record<string, string | undefined>;
  stdio: 'inherit';
}

export function canonicalizeWorkingDir(
  cwd: string,
  options?: CanonicalizeOptions,
): string;

export function resolveVitestBin(
  projectRoot: string,
  options?: CanonicalizeOptions,
): string;

export function buildSpawnOptions(
  input: BuildSpawnOptionsInput,
): VitestSpawnOptions;

export function isMainEntry(
  metaUrl: string,
  argv1: string | undefined,
  options?: CanonicalizeOptions,
): boolean;

export function runVitestCli(argv?: string[]): number;
