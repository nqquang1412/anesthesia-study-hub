export interface PreToolUseDecision {
  decision: 'allow' | 'deny' | 'force_ask';
  reason?: string;
}

export interface SessionStartHookResult {
  injectSteps: Array<{
    systemMessage: {
      systemMessage: string;
    };
  }>;
}

export interface AgentHookStream {
  write: (chunk: string) => unknown;
}

export interface EvaluateHookOptions {
  cwd?: string;
  currentBranch?: string;
}

export interface RunAgentHookCliOptions extends EvaluateHookOptions {
  stdinText?: string;
  stdout?: AgentHookStream;
  stderr?: AgentHookStream;
}

export function normalizeCandidatePath(
  rawPath: string,
  repoRoot?: string,
  baseCwd?: string,
): string;

export function extractCandidatePaths(args: unknown): string[];

export function extractCandidateCommands(args: unknown): string[];

export function evaluatePreToolUse(
  payload: Record<string, unknown>,
  options?: EvaluateHookOptions,
): PreToolUseDecision;

export function buildSessionStartResult(
  payload: Record<string, unknown>,
  options?: EvaluateHookOptions,
): SessionStartHookResult;

export function runAgentHooksCli(
  argv?: string[],
  options?: RunAgentHookCliOptions,
): number;
