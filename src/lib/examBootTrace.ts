type ExamBootCommand = 'study_list_sessions' | 'practice_get_session';

// Opt-in for an isolated QA build. Observe the original promise without swallowing
// errors, changing its value, delaying its consumers or starting another request.
export function traceExamBootCommand<T>(command: ExamBootCommand, run: () => Promise<T>): Promise<T> {
  if (import.meta.env.VITE_ASH_QA_EXAM_BOOT_TRACE !== '1') return run();

  const started = performance.now();
  const report = (status: 'ok' | 'state_unmanaged' | 'rejected') => {
    const elapsedMs = Math.round(performance.now() - started);
    console.info(`[ash-exam-boot] command=${command} status=${status} elapsed_ms=${elapsedMs}`);
  };
  const notManaged =
    `state not managed for field \`state\` on command \`${command}\`. You must call \`.manage()\` before using this command`;
  const result = run();
  void result.then(
    () => report('ok'),
    (error: unknown) => report(error === notManaged ? 'state_unmanaged' : 'rejected'),
  ).catch(() => { /* Diagnostics must not interfere with exam recovery. */ });
  return result;
}
