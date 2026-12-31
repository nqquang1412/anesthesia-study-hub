// @vitest-environment jsdom
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StudySessionItemNavDto, StudySessionStateDto } from '../../lib/tauriApi';
import { WorkbenchSubbar } from './WorkbenchSubbar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeSessionFixtures(total: number, currentOrdinal: number) {
  const navItems: StudySessionItemNavDto[] = Array.from({ length: total }, (_, i) => ({
    sessionItemId: 1000 + i,
    itemOrdinal: i + 1,
    questionId: 5000 + i,
    externalId: `Q-${i + 1}`,
    isLocked: false,
    isFlagged: false,
    isSubmitted: false,
    hasDraft: false,
    draftOptionOrdinal: null,
    isCorrect: null,
    isUnanswered: false,
    caseStepOrdinal: null,
    caseTotalSteps: null,
  }));

  const session: StudySessionStateDto['session'] = {
    id: `sess-${total}`,
    mode: 'tutor',
    status: 'inProgress',
    title: 'Ôn tập Gây mê Hồi sức',
    keepCaseOrder: false,
    totalItems: total,
    currentItemOrdinal: currentOrdinal,
    timeLimitSeconds: null,
    startedEpochMs: 1000,
    deadlineEpochMs: null,
    lastObservedEpochMs: 1000,
    remainingMs: null,
    pausedEpochMs: null,
    submittedEpochMs: null,
    abandonedEpochMs: null,
    submissionReason: null,
    answeredCount: 0,
    correctCount: 0,
    incorrectCount: 0,
    unansweredCount: 0,
    scorePercent: null,
    createdAtUtc: '2026-12-23T00:00:00Z',
    updatedAtUtc: '2026-12-23T00:00:00Z',
  };

  const activeItem: StudySessionStateDto['activeItem'] = {
    sessionItemId: 1000 + currentOrdinal - 1,
    itemOrdinal: currentOrdinal,
    questionId: 5000 + currentOrdinal - 1,
    questionRevisionId: 9000 + currentOrdinal - 1,
    externalId: `Q-${currentOrdinal}`,
    moduleExternalId: 'MOD-1',
    moduleName: 'Hô hấp',
    lessonExternalId: 'LES-1',
    lessonName: 'Đường thở',
    difficulty: 2,
    isLocked: false,
    isFlagged: false,
    isSubmitted: false,
    draftOptionOrdinal: null,
    selectedOptionOrdinal: null,
    isCorrect: null,
    isUnanswered: false,
    activeFocusMs: null,
    stem: `Câu hỏi ${currentOrdinal}`,
    keyInfoPhrases: [],
    stemTermSpans: [],
    vitals: null,
    media: [],
    options: [
      { ordinal: 1, optionLabel: 'A', optionText: 'Phương án A', isCorrect: null, rationale: null },
      { ordinal: 2, optionLabel: 'B', optionText: 'Phương án B', isCorrect: null, rationale: null },
    ],
    attendingTip: null,
    keyLearningPoint: null,
    keyLearningTermSpans: [],
    referenceSource: null,
    caseContext: null,
    srs: null,
    previousAttempt: null,
  };

  return { navItems, session, activeItem };
}

function makeRect(width: number, height = 40): DOMRect {
  return {
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  };
}

interface NavSweepScenario {
  label: 'desktop-100pct' | 'touch-200pct';
  coarse: boolean;
  fontPx: number;
  gapW: number;
  btnW: (digits: number) => number;
  minNoOverflowW: number;
  expectedAt320: number;
  wideW: number;
  expectedWideSlots: number;
}

interface NavSweepCase {
  scenario: NavSweepScenario;
  ordinal: number;
  strict: boolean;
}

const SWEEP_CASE_TIMEOUT_MS = 15_000;

const NAV_SWEEP_CRITICAL_WIDTHS = [126, 130, 134, 152, 165, 198, 200, 226, 250, 293, 320] as const;

const NAV_SWEEP_SCENARIOS: readonly NavSweepScenario[] = [
  {
    label: 'desktop-100pct',
    coarse: false,
    fontPx: 16,
    gapW: 28,
    btnW: (digits: number) => (digits >= 3 ? 34 : digits === 2 ? 31 : 30),
    minNoOverflowW: 100,
    expectedAt320: Math.floor((320 + 2) / (34 + 2)),
    wideW: 520,
    expectedWideSlots: Math.floor((520 + 2) / (34 + 2)),
  },
  {
    label: 'touch-200pct',
    coarse: true,
    fontPx: 32,
    gapW: 48,
    btnW: (digits: number) => (digits >= 3 ? 56 : 48),
    minNoOverflowW: 3 * 56 + 2 * 2,
    expectedAt320: Math.floor((320 + 2) / (56 + 2)),
    wideW: 640,
    expectedWideSlots: Math.floor((640 + 2) / (56 + 2)),
  },
];

const NAV_SWEEP_ORDINALS = [1, 2, 60, 120] as const;

const NAV_SWEEP_CASES: readonly NavSweepCase[] = NAV_SWEEP_SCENARIOS.flatMap((scenario) =>
  NAV_SWEEP_ORDINALS.map((ordinal) => ({
    scenario,
    ordinal,
    strict: ordinal === 60,
  })),
);

function buildNavSweepWidths(): number[] {
  const widths = new Set<number>();
  for (let w = 100; w <= 320; w += 4) widths.add(w);
  for (const critical of NAV_SWEEP_CRITICAL_WIDTHS) widths.add(critical);
  return Array.from(widths).sort((a, b) => a - b);
}

function dispatchResize(): void {
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
}

describe('WorkbenchSubbar (#241 · dải số câu ổn định)', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  const origClientWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  const origScrollWidthDesc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
  const origGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
  const origInnerWidthDesc = Object.getOwnPropertyDescriptor(window, 'innerWidth');

  beforeEach(() => {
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
    container = null;
    root = null;
    document.documentElement.style.fontSize = '';
    HTMLElement.prototype.getBoundingClientRect = origGetBoundingClientRect;
    if (origClientWidthDesc) {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidthDesc);
    } else {
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
    }
    if (origScrollWidthDesc) {
      Object.defineProperty(HTMLElement.prototype, 'scrollWidth', origScrollWidthDesc);
    } else {
      delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
    }
    if (origInnerWidthDesc) {
      Object.defineProperty(window, 'innerWidth', origInnerWidthDesc);
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function stubCoarsePointer(getCoarse: () => boolean) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(any-pointer: coarse)' ? getCoarse() : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  }

  function installGeometryMocks(opts: {
    getNavWidth: () => number;
    getStageWidth: () => number;
    getGapWidth: () => number;
    getButtonWidth: (digits: number) => number;
    gapPx?: number;
  }) {
    const gapPx = opts.gapPx ?? 2;
    const widthOfChild = (el: Element): number => {
      if (!(el instanceof HTMLElement)) return 0;
      if (el.classList.contains('study-qs-gap')) return opts.getGapWidth();
      if (el.classList.contains('study-qs-btn')) {
        const digits = (el.textContent ?? '').trim().length;
        return opts.getButtonWidth(digits);
      }
      return 0;
    };

    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        if (this instanceof HTMLElement) {
          if (this.classList.contains('study-nav-center') || this.classList.contains('study-qs')) {
            return opts.getNavWidth();
          }
          if (this.classList.contains('workbench-subbar')) {
            return opts.getStageWidth();
          }
        }
        return origClientWidthDesc?.get ? origClientWidthDesc.get.call(this) : 0;
      },
    });

    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get() {
        if (this instanceof HTMLElement && this.classList.contains('study-qs')) {
          const children = Array.from(this.children);
          if (children.length === 0) return 0;
          const total = children.reduce((sum, ch) => sum + widthOfChild(ch), 0);
          return total + (children.length - 1) * gapPx;
        }
        return origScrollWidthDesc?.get ? origScrollWidthDesc.get.call(this) : 0;
      },
    });

    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this instanceof HTMLElement) {
        if (this.classList.contains('study-qs-gap') || this.classList.contains('study-qs-btn')) {
          return makeRect(widthOfChild(this));
        }
        if (this.classList.contains('workbench-subbar')) {
          return makeRect(opts.getStageWidth(), 56);
        }
      }
      return origGetBoundingClientRect.call(this);
    };
  }

  async function renderSubbar(total: number, ordinal: number, strict = false) {
    const { navItems, session, activeItem } = makeSessionFixtures(total, ordinal);
    const el = (
      <WorkbenchSubbar
        viewMode="session"
        isStrictExam={false}
        isDesktop={true}
        isSessionBusy={false}
        currentSession={session}
        activeItem={activeItem}
        navItems={navItems}
        selectedOptionOrdinal={null}
        struckOptions={[]}
        examRemainingMs={null}
        activePreviewIdx={-1}
        previewQuestions={[]}
        previewDetail={null}
        hasCluesAvailable={false}
        showClues={false}
        splitOpen={false}
        rightTab="pdf"
        hasMobileBooks={false}
        hasTermsAvailable={false}
        linkedCardsCount={0}
        canStrikeOptions={false}
        strikeOptionChoices={[]}
        onBackToSetup={vi.fn()}
        onJumpSessionOrdinal={vi.fn()}
        onSelectPreviewQuestion={vi.fn()}
        onToggleFlag={vi.fn()}
        onToggleClues={vi.fn()}
        onToggleSplitPane={vi.fn()}
        onOpenMobilePdf={vi.fn()}
        onOpenTermInspector={vi.fn()}
        onOpenInlineClozeFromQuestion={vi.fn()}
        onOpenCreateBasicCard={vi.fn()}
        onToggleOptionStrike={vi.fn()}
        onPauseOrResumeTutor={vi.fn()}
        onFinishSession={vi.fn()}
      />
    );
    await act(async () => {
      root!.render(strict ? <StrictMode>{el}</StrictMode> : el);
    });
  }

  it('cấu hình quét #241 gồm 64 mốc tăng dần không trùng, 8 cặp kịch bản độc lập (StrictMode tại câu 60) và timeout 10–15 giây', () => {
    const widths = buildNavSweepWidths();
    expect(widths).toHaveLength(64);
    expect(widths[0]).toBe(100);
    expect(widths[widths.length - 1]).toBe(320);
    expect(new Set(widths).size).toBe(64);
    for (let i = 1; i < widths.length; i += 1) {
      expect(widths[i]).toBeGreaterThan(widths[i - 1]);
    }

    // Mọi mốc bước 4 từ 100..320 và toàn bộ mốc tới hạn đều có mặt
    for (let w = 100; w <= 320; w += 4) {
      expect(widths).toContain(w);
    }
    for (const critical of [126, 130, 134, 152, 165, 198, 200, 226, 250, 293, 320]) {
      expect(widths).toContain(critical);
    }
    // Biên ngoài phạm vi và mốc lẻ ngoài danh sách tới hạn không được lọt vào
    for (const excluded of [96, 99, 101, 127, 319, 321, 324]) {
      expect(widths).not.toContain(excluded);
    }

    // Ma trận 8 ca độc lập (2 kịch bản × 4 vị trí), StrictMode chỉ bật tại câu 60
    expect(NAV_SWEEP_CASES).toHaveLength(8);
    expect(
      NAV_SWEEP_CASES.map((entry) => ({
        label: entry.scenario.label,
        ordinal: entry.ordinal,
        strict: entry.strict,
      })),
    ).toEqual([
      { label: 'desktop-100pct', ordinal: 1, strict: false },
      { label: 'desktop-100pct', ordinal: 2, strict: false },
      { label: 'desktop-100pct', ordinal: 60, strict: true },
      { label: 'desktop-100pct', ordinal: 120, strict: false },
      { label: 'touch-200pct', ordinal: 1, strict: false },
      { label: 'touch-200pct', ordinal: 2, strict: false },
      { label: 'touch-200pct', ordinal: 60, strict: true },
      { label: 'touch-200pct', ordinal: 120, strict: false },
    ]);

    const touchCases = NAV_SWEEP_CASES.filter((entry) => entry.scenario.label === 'touch-200pct');
    expect(touchCases).toHaveLength(4);
    for (const entry of touchCases) {
      expect(entry.scenario.coarse).toBe(true);
      expect(entry.scenario.gapW).toBeGreaterThanOrEqual(48);
      expect(entry.scenario.btnW(1)).toBeGreaterThanOrEqual(48);
      expect(entry.scenario.btnW(2)).toBeGreaterThanOrEqual(48);
      expect(entry.scenario.btnW(3)).toBeGreaterThanOrEqual(48);
    }

    // Timeout riêng cho từng ca quét nằm trong [10_000, 15_000] ms (> 5_000 ms mặc định)
    expect(Number.isInteger(SWEEP_CASE_TIMEOUT_MS)).toBe(true);
    expect(SWEEP_CASE_TIMEOUT_MS).toBeGreaterThanOrEqual(10_000);
    expect(SWEEP_CASE_TIMEOUT_MS).toBeLessThanOrEqual(15_000);
  });

  it.each(NAV_SWEEP_CASES)(
    'phiên 120 câu ($scenario.label · câu $ordinal) quét navCenterWidth 100–320px không lặp vô hạn, hội tụ, không tràn và hiện đủ ô khi rộng trở lại',
    async ({ scenario, ordinal, strict }) => {
      let navW = scenario.coarse ? 200 : 130;
      const stageW = 1024;
      document.documentElement.style.fontSize = `${scenario.fontPx}px`;
      stubCoarsePointer(() => scenario.coarse);
      installGeometryMocks({
        getNavWidth: () => navW,
        getStageWidth: () => stageW,
        getGapWidth: () => scenario.gapW,
        getButtonWidth: scenario.btnW,
      });

      const sweepWidths = buildNavSweepWidths();
      await renderSubbar(120, ordinal, strict);

      for (const w of sweepWidths) {
        navW = w;
        dispatchResize();

        const qs = container!.querySelector<HTMLElement>('nav.study-qs')!;
        const count = qs.children.length;
        expect(count, `${scenario.label} q=${ordinal} w=${w}`).toBeGreaterThanOrEqual(3);
        expect(
          qs.querySelector('[aria-current="step"]'),
          `${scenario.label} current q=${ordinal} w=${w}`,
        ).not.toBeNull();
        if (w >= scenario.minNoOverflowW) {
          expect(qs.scrollWidth, `${scenario.label} overflow q=${ordinal} w=${w}`).toBeLessThanOrEqual(
            qs.clientWidth,
          );
        }

        // Resize lặp lại cùng chiều rộng phải giữ nguyên số ô (đã hội tụ)
        dispatchResize();
        expect(qs.children.length, `${scenario.label} stable q=${ordinal} w=${w}`).toBe(count);
      }

      expect(
        container!.querySelector<HTMLElement>('nav.study-qs')!.children.length,
        `${scenario.label} at 320 q=${ordinal}`,
      ).toBe(scenario.expectedAt320);

      // Mở rộng trở lại: hiện lại đủ ô tương ứng chiều rộng mới
      navW = scenario.wideW;
      dispatchResize();
      const qsWide = container!.querySelector<HTMLElement>('nav.study-qs')!;
      expect(qsWide.children.length, `${scenario.label} wide q=${ordinal}`).toBe(scenario.expectedWideSlots);
      expect(qsWide.scrollWidth).toBeLessThanOrEqual(qsWide.clientWidth);
    },
    SWEEP_CASE_TIMEOUT_MS,
  );

  it('đổi khóa (cỡ chữ gốc, kiểu con trỏ, sân khấu <768, số chữ số tổng câu) đo lại từ đầu thay vì kẹt bề rộng cũ', async () => {
    let navW = 320;
    let stageW = 1024;
    let coarse = false;
    let fontPx = 32;
    let btnWidthFor = (_digits: number) => 62;
    let gapW = 48;

    document.documentElement.style.fontSize = `${fontPx}px`;
    stubCoarsePointer(() => coarse);
    installGeometryMocks({
      getNavWidth: () => navW,
      getStageWidth: () => stageW,
      getGapWidth: () => gapW,
      getButtonWidth: (digits) => btnWidthFor(digits),
    });

    // 1) Cỡ chữ gốc: 200% (62px -> <=5 ô ở 320px) hạ về 100% (30px -> đủ 10 ô)
    await renderSubbar(10, 1);
    const qs = () => container!.querySelector<HTMLElement>('nav.study-qs')!;
    expect(qs().children.length).toBeLessThanOrEqual(5);

    fontPx = 16;
    document.documentElement.style.fontSize = `${fontPx}px`;
    gapW = 28;
    btnWidthFor = () => 30;
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(qs().children.length).toBe(10);

    // 2) Kiểu con trỏ: coarse (48px -> 6 ô) đổi sang fine (30px -> 10 ô)
    coarse = true;
    gapW = 48;
    btnWidthFor = () => 48;
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(qs().children.length).toBe(6);

    coarse = false;
    gapW = 28;
    btnWidthFor = () => 30;
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(qs().children.length).toBe(10);

    // 3) Ngưỡng sân khấu <768: 720px (48px -> 6 ô) mở rộng lên 1024px (30px -> 10 ô)
    stageW = 720;
    gapW = 48;
    btnWidthFor = () => 48;
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(qs().children.length).toBe(6);

    stageW = 1024;
    gapW = 28;
    btnWidthFor = () => 30;
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(qs().children.length).toBe(10);

    // 4) Số chữ số của tổng câu: phiên 120 câu (3 chữ số, nút rộng 44px -> 7 ô) sang phiên 10 câu (2 chữ số, nút 30px -> đủ 10 ô)
    btnWidthFor = (digits) => (digits >= 3 ? 44 : 30);
    await renderSubbar(120, 1);
    expect(qs().children.length).toBe(7);

    await renderSubbar(10, 1);
    expect(qs().children.length).toBe(10);
  });
});
