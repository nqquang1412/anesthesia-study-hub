import { useEffect, useMemo, useState } from 'react';
import { ashApi, type QBankFilterCatalog, type QuestionPoolFilter } from '../../lib/tauriApi';

export function useMatchingCount(
  catalog: QBankFilterCatalog | null, pool: QuestionPoolFilter,
  moduleExternalIds: string[], lessonExternalIds: string[], difficulties: number[],
  loading: boolean, creationError: string | null,
) {
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  const supported = catalog?.masteredCount !== undefined;
  const request = useMemo(() => ({
    input: {pool, moduleExternalIds, lessonExternalIds, difficulties},
    catalog, revision, loading, creationError,
  }), [pool, moduleExternalIds, lessonExternalIds, difficulties, catalog, revision, loading, creationError]);
  const [result, setResult] = useState<{ request: typeof request; count: number | null }>();
  useEffect(() => {
    if (!supported || loading) return;
    let current = true;
    const update = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener('visibilitychange', update);
    const timer = pool === 'dueSrs' ? window.setInterval(update, 60000) : undefined;
    void ashApi.qbankCountMatchingQuestions(request.input).then(
      ({matchedCount}) => { if (current) setResult({request, count: matchedCount}); },
      () => { if (current) setResult({request, count: null}); },
    );
    return () => {
      current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [supported, loading, request, pool]);
  return { supported, count: result?.request === request ? result.count : undefined, refresh };
}
