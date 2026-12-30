import { useEffect, useMemo, useState } from 'react';
import {
  ashApi,
  type QBankFilterCatalog,
  type QBankLessonKey,
  type QuestionPoolFilter,
} from '../../lib/tauriApi';

const EMPTY_LESSON_KEYS: readonly QBankLessonKey[] = [];

type SharedCountEntry = {
  promise: Promise<number>;
  subscribers: number;
};

const activeCountsByCatalog = new WeakMap<QBankFilterCatalog, Map<string, SharedCountEntry>>();

// Dùng chung một bộ lắng nghe visibilitychange và bộ đếm chu kỳ 60s cho dueSrs
// để mọi hook cùng bộ lọc cùng tăng epoch một lượt và tiếp tục khử trùng IPC.
let visibilityEpoch = 0;
let dueSrsTick = 0;
const visibilityListeners = new Set<() => void>();
const dueSrsListeners = new Set<() => void>();
let dueSrsTimer: number | undefined;

function handleDocumentVisibility() {
  if (document.hidden) return;
  visibilityEpoch += 1;
  for (const listener of visibilityListeners) listener();
}

function subscribeVisibility(listener: () => void): () => void {
  if (visibilityListeners.size === 0) {
    document.addEventListener('visibilitychange', handleDocumentVisibility);
  }
  visibilityListeners.add(listener);
  return () => {
    visibilityListeners.delete(listener);
    if (visibilityListeners.size === 0) {
      document.removeEventListener('visibilitychange', handleDocumentVisibility);
    }
  };
}

function subscribeDueSrsTick(listener: () => void): () => void {
  dueSrsListeners.add(listener);
  if (dueSrsTimer === undefined) {
    dueSrsTimer = window.setInterval(() => {
      if (document.hidden) return;
      dueSrsTick += 1;
      for (const fn of dueSrsListeners) fn();
    }, 60000);
  }
  return () => {
    dueSrsListeners.delete(listener);
    if (dueSrsListeners.size === 0 && dueSrsTimer !== undefined) {
      window.clearInterval(dueSrsTimer);
      dueSrsTimer = undefined;
    }
  };
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeCountInput(
  pool: QuestionPoolFilter,
  moduleExternalIds: string[],
  lessonExternalIds: string[],
  difficulties: number[],
  lessonKeys: readonly QBankLessonKey[] = EMPTY_LESSON_KEYS,
) {
  return {
    pool,
    moduleExternalIds: [...moduleExternalIds].sort(),
    lessonExternalIds: [...lessonExternalIds].sort(),
    lessonKeys: [...lessonKeys]
      .map((item) => ({
        moduleExternalId: item.moduleExternalId,
        lessonExternalId: item.lessonExternalId,
      }))
      .sort(
        (a, b) =>
          compareCodeUnits(a.moduleExternalId, b.moduleExternalId) ||
          compareCodeUnits(a.lessonExternalId, b.lessonExternalId),
      ),
    difficulties: [...difficulties].sort((a, b) => a - b),
  };
}

function buildFilterKey(
  input: ReturnType<typeof normalizeCountInput>,
  sharedEpoch: number,
  sharedDueTick: number,
  manualRevision: number,
  creationError: string | null,
): string {
  return JSON.stringify({
    input,
    sharedEpoch,
    sharedDueTick: input.pool === 'dueSrs' ? sharedDueTick : 0,
    manualRevision,
    creationError: creationError ?? null,
  });
}

function subscribeMatchingCount(
  catalog: QBankFilterCatalog,
  key: string,
  input: {
    pool: QuestionPoolFilter;
    moduleExternalIds: string[];
    lessonExternalIds: string[];
    lessonKeys?: QBankLessonKey[];
    difficulties: number[];
  },
): { entry: SharedCountEntry; release: () => void } {
  let map = activeCountsByCatalog.get(catalog);
  if (!map) {
    map = new Map();
    activeCountsByCatalog.set(catalog, map);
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
  lessonKeys: readonly QBankLessonKey[] = EMPTY_LESSON_KEYS,
) {
  const [manualRevision, setManualRevision] = useState(0);
  const [sharedEpoch, setSharedEpoch] = useState(() => visibilityEpoch);
  const [sharedDueTick, setSharedDueTick] = useState(() => dueSrsTick);
  const refresh = () => setManualRevision((value) => value + 1);
  const supported = catalog?.masteredCount !== undefined;
  const normalizedInput = useMemo(
    () => normalizeCountInput(pool, moduleExternalIds, lessonExternalIds, difficulties, lessonKeys),
    [pool, moduleExternalIds, lessonExternalIds, difficulties, lessonKeys],
  );
  const filterKey = useMemo(
    () => buildFilterKey(normalizedInput, sharedEpoch, sharedDueTick, manualRevision, creationError),
    [normalizedInput, sharedEpoch, sharedDueTick, manualRevision, creationError],
  );
  const request = useMemo(() => ({
    input: {
      pool,
      moduleExternalIds,
      lessonExternalIds,
      ...(lessonKeys.length > 0 ? { lessonKeys: [...lessonKeys] } : {}),
      difficulties,
    },
    filterKey, catalog, loading,
  }), [pool, moduleExternalIds, lessonExternalIds, lessonKeys, difficulties, filterKey, catalog, loading]);
  const [result, setResult] = useState<{ request: typeof request; count: number | null }>();

  useEffect(() => {
    if (!supported || loading || !catalog) return;
    const unsubVis = subscribeVisibility(() => setSharedEpoch(visibilityEpoch));
    const unsubDue = pool === 'dueSrs' ? subscribeDueSrsTick(() => setSharedDueTick(dueSrsTick)) : undefined;
    return () => {
      unsubVis();
      unsubDue?.();
    };
  }, [supported, loading, catalog, pool]);

  useEffect(() => {
    if (!supported || loading || !catalog) return;
    let current = true;
    const { entry, release } = subscribeMatchingCount(catalog, request.filterKey, request.input);
    void entry.promise.then(
      (matchedCount) => { if (current) setResult({request, count: matchedCount}); },
      () => { if (current) setResult({request, count: null}); },
    );
    return () => {
      current = false;
      release();
    };
  }, [supported, loading, catalog, request]);
  return { supported, count: result?.request === request ? result.count : undefined, refresh };
}
