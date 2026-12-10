import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FocusStopwatch,
  MAX_ACTIVE_FOCUS_MS,
  useFocusStopwatch,
  type UseFocusStopwatchOptions,
  type UseFocusStopwatchResult,
} from './useFocusStopwatch';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('FocusStopwatch', () => {
  it('tracks_accumulated_time_pauses_resumes_and_caps_at_300_000ms', () => {
    const sw = new FocusStopwatch();
    expect(sw.elapsedMs(1000)).toBe(0);

    sw.start(1000);
    expect(sw.elapsedMs(3500)).toBe(2500);

    sw.pause(5000);
    expect(sw.elapsedMs(20_000)).toBe(4000);

    sw.start(20_000);
    expect(sw.elapsedMs(21_500)).toBe(5500);

    // Hard cap at MAX_ACTIVE_FOCUS_MS (300_000)
    expect(sw.elapsedMs(500_000)).toBe(MAX_ACTIVE_FOCUS_MS);
    sw.pause(500_000);
    expect(sw.elapsedMs(600_000)).toBe(MAX_ACTIVE_FOCUS_MS);
  });
});

describe('useFocusStopwatch', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  let hiddenValue = false;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    hiddenValue = false;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hiddenValue,
    });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
    }
    container?.remove();
    root = null;
    container = null;
    vi.useRealTimers();
    delete (document as { hidden?: boolean }).hidden;
  });

  function renderHarness(options: UseFocusStopwatchOptions) {
    let latest: UseFocusStopwatchResult | null = null;

    function Harness({ opts }: { opts: UseFocusStopwatchOptions }) {
      latest = useFocusStopwatch(opts);
      return null;
    }

    const mount = async (nextOpts: UseFocusStopwatchOptions) => {
      await act(async () => {
        root!.render(createElement(Harness, { opts: nextOpts }));
      });
    };

    return {
      mount,
      getLatest: () => {
        if (!latest) {
          throw new Error('Hook did not render');
        }
        return latest;
      },
      initialMount: () => mount(options),
    };
  }

  it('pauses_on_document_hidden_and_exam_inactive_and_clamps_to_300_000ms', async () => {
    const harness = renderHarness({
      isActive: true,
      status: 'inProgress',
      resetKey: 'session-1:item-1',
      tickIntervalMs: 1000,
    });

    await harness.initialMount();
    expect(harness.getLatest().activeFocusMs).toBe(0);
    expect(harness.getLatest().isRunning).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(4000);
    });
    expect(harness.getLatest().activeFocusMs).toBe(4000);
    expect(harness.getLatest().getActiveFocusMs()).toBe(4000);

    // Simulate switching tab / minimizing window
    await act(async () => {
      hiddenValue = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(harness.getLatest().isRunning).toBe(false);

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(harness.getLatest().activeFocusMs).toBe(4000);
    expect(harness.getLatest().getActiveFocusMs()).toBe(4000);

    // Return to tab
    await act(async () => {
      hiddenValue = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(harness.getLatest().isRunning).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(harness.getLatest().getActiveFocusMs()).toBe(6500);

    // Switching to Exam inactive (submitted) must pause stopwatch
    await harness.mount({
      isActive: true,
      status: 'submitted',
      resetKey: 'session-1:item-1',
      tickIntervalMs: 1000,
    });
    expect(harness.getLatest().isRunning).toBe(false);

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(harness.getLatest().getActiveFocusMs()).toBe(6500);

    // Switching to new item resets and caps at 300_000ms
    await harness.mount({
      isActive: true,
      status: 'inProgress',
      resetKey: 'session-1:item-2',
      tickIntervalMs: 1000,
    });
    expect(harness.getLatest().activeFocusMs).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(450_000);
    });
    expect(harness.getLatest().activeFocusMs).toBe(MAX_ACTIVE_FOCUS_MS);
    expect(harness.getLatest().getActiveFocusMs()).toBe(MAX_ACTIVE_FOCUS_MS);
  });
});
