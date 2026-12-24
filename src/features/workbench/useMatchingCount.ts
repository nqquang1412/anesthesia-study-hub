import { useEffect, useMemo, useState } from 'react';
import { ashApi, type QBankFilterCatalog, type QuestionPoolFilter } from '../../lib/tauriApi';

type SharedCountEntry = {
  promise: Promise<number>;
  subscribers: number;
};

const activeCountsByCatalog = new WeakMap<QBankFilterCatalog, Map<string, SharedCountEntry>>();

function buildFilterKey(
  pool: QuestionPoolFilter,
  moduleExternalIds: string[],
  lessonExternalIds: string[],
  difficulties: number[],
): string {
  const mods = [...moduleExternalIds].sort().join(',');
  const lessons = [...lessonExternalIds].sort().join(',');
  const diffs = [...difficulties].sort((a, b) => a - b).join(',');
  return `${pool}|${mods}|${lessons}|${diffs}`;
}

function subscribeMatchingCount(
  catalog: QBankFilterCatalog,
  key: string,
  input: {
    pool: QuestionPoolFilter;
    moduleExternalIds: string[];
    lessonExternalIds: string[];
    difficulties: number[];
  },
  forceFresh: boolean,
): { entry: SharedCountEntry; release: () => void } {
  let map = activeCountsByCatalog.get(catalog);
  if (!map) {
    map = new Map();
    activeCountsByCatalog.set(catalog, map);
  }
  if (forceFresh) {
    map.delete(key);
  }
  let entry = map.get(key);
  if (!entry) {
    const promise = ashApi.qbankCountMatchingQuestions(input).then(({ matchedCount }) => matchedCount);
    entry = { promise, subscribers: 0 };
    map.set(key, entry);
  }
  entry.subscribers += 1;
  const bound = entry;
  return {
    entry: bound,
    release: () => {
      bound.subscribers -= 1;
      if (bound.subscribers <= 0 && map.get(key) === bound) {
        map.delete(key);
      }
    },
  };
}

export function useMatchingCount(
  catalog: QBankFilterCatalog | null, pool: QuestionPoolFilter,
  moduleExternalIds: string[], lessonExternalIds: string[], difficulties: number[],
  loading: boolean, creationError: string | null,
) {
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  const supported = catalog?.masteredCount !== undefined;
  const filterKey = useMemo(
    () => buildFilterKey(pool, moduleExternalIds, lessonExternalIds, difficulties),
    [pool, moduleExternalIds, lessonExternalIds, difficulties],
  );
  const request = useMemo(() => ({
    input: {pool, moduleExternalIds, lessonExternalIds, difficulties},
    filterKey, catalog, revision, loading, creationError,
  }), [pool, moduleExternalIds, lessonExternalIds, difficulties, filterKey, catalog, revision, loading, creationError]);
  const [result, setResult] = useState<{ request: typeof request; count: number | null }>();
  useEffect(() => {
    if (!supported || loading || !catalog) return;
    let current = true;
    const update = () => {
      if (!document.hidden) refresh();
    };
    document.addEventListener('visibilitychange', update);
    const timer = pool === 'dueSrs' ? window.setInterval(update, 60000) : undefined;
    const forceFresh = revision > 0 || Boolean(creationError);
    const { entry, release } = subscribeMatchingCount(catalog, request.filterKey, request.input, forceFresh);
    void entry.promise.then(
      (matchedCount) => { if (current) setResult({request, count: matchedCount}); },
      () => { if (current) setResult({request, count: null}); },
    );
    return () => {
      current = false;
      release();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [supported, loading, catalog, request, pool, revision, creationError]);
  return { supported, count: result?.request === request ? result.count : undefined, refresh };
}
