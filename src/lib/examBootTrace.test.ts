import { afterEach, describe, expect, it, vi } from 'vitest';
import { traceExamBootCommand } from './examBootTrace';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('exam boot diagnostics', () => {
  it('does not instrument ordinary builds and returns the original promise', async () => {
    vi.stubEnv('VITE_ASH_QA_EXAM_BOOT_TRACE', '');
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const promise = Promise.resolve(null);
    const run = vi.fn(() => promise);
    expect(traceExamBootCommand('practice_get_session', run)).toBe(promise);
    await promise;
    expect(run).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
  });

  it('classifies the exact state error for each boot command and preserves rejection', async () => {
    vi.stubEnv('VITE_ASH_QA_EXAM_BOOT_TRACE', '1');
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(performance, 'now').mockReturnValueOnce(100).mockReturnValueOnce(105)
      .mockReturnValueOnce(200).mockReturnValueOnce(214);
    for (const [command, elapsed] of [['study_list_sessions', 5], ['practice_get_session', 14]] as const) {
      const reason =
        `state not managed for field \`state\` on command \`${command}\`. You must call \`.manage()\` before using this command`;
      const promise = Promise.reject(reason);
      expect(traceExamBootCommand(command, () => promise)).toBe(promise);
      await expect(promise).rejects.toBe(reason);
      expect(log).toHaveBeenLastCalledWith(`[ash-exam-boot] command=${command} status=state_unmanaged elapsed_ms=${elapsed}`);
    }
  });

  it('does not log reply bodies, errors, identifiers or paths, including on retry', async () => {
    vi.stubEnv('VITE_ASH_QA_EXAM_BOOT_TRACE', '1');
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const reason = new Error('unclassified synthetic /test-private/example.db session=opaque-1');
    const reply = { id: 'opaque-1', content: 'test payload' };
    const run = vi.fn<() => Promise<typeof reply>>().mockRejectedValueOnce(reason).mockResolvedValueOnce(reply);
    await expect(traceExamBootCommand('study_list_sessions', run)).rejects.toBe(reason);
    await expect(traceExamBootCommand('study_list_sessions', run)).resolves.toBe(reply);
    expect(run).toHaveBeenCalledTimes(2);
    expect(log.mock.calls).toHaveLength(2);
    expect(log.mock.calls[0]).toEqual([
      expect.stringMatching(/^\[ash-exam-boot\] command=study_list_sessions status=rejected elapsed_ms=\d+$/),
    ]);
    expect(log.mock.calls[1]).toEqual([
      expect.stringMatching(/^\[ash-exam-boot\] command=study_list_sessions status=ok elapsed_ms=\d+$/),
    ]);
  });
});
