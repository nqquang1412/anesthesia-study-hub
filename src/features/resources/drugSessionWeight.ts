import { useSyncExternalStore } from 'react';

const DEFAULT_WEIGHT = '60';

let sessionWeight = DEFAULT_WEIGHT;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

export function getDrugSessionWeight(): string {
  return sessionWeight;
}

export function setDrugSessionWeight(next: string): void {
  if (sessionWeight === next) return;
  sessionWeight = next;
  emit();
}

export function resetDrugSessionWeight(): void {
  setDrugSessionWeight(DEFAULT_WEIGHT);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Cân nặng giả định dùng chung giữa các chuyên khảo thuốc trong phiên học hiện tại.
 * Chỉ lưu trong RAM (Zero-PHI): tuyệt đối không ghi localStorage, sessionStorage hay SQLite.
 */
export function useDrugSessionWeight(): [string, (next: string) => void, () => void] {
  const weight = useSyncExternalStore(subscribe, getDrugSessionWeight, getDrugSessionWeight);
  return [weight, setDrugSessionWeight, resetDrugSessionWeight];
}
