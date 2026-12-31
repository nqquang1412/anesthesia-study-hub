export function isCardCountsRecord(value: unknown): value is Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return Object.values(value).every(
    (count) => typeof count === 'number' && Number.isInteger(count) && count >= 0,
  );
}
