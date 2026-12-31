import { parse as parseCss } from 'postcss';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSourceCss } from '../../styles/testCss';
import {
  ashApi,
  type QBankFilterCatalog,
  type StudySessionSummaryDto,
} from '../../lib/tauriApi';
import { StudySetupPanel } from './StudySetupPanel';

vi.mock('../../lib/tauriApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/tauriApi')>();
  return {
    ...actual,
    ashApi: {
      ...actual.ashApi,
      qbankCountMatchingQuestions: vi.fn(),
    },
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockedCount = vi.mocked(ashApi.qbankCountMatchingQuestions);

const CATALOG: QBankFilterCatalog = {
  totalQuestions: 200,
  unansweredCount: 80,
  dueSrsCount: 15,
  incorrectCount: 10,
  flaggedCount: 5,
  masteredCount: 40,
  modules: [
    {
      externalId: 'mod-01-gmhs-co-so',
      code: 1,
      name: 'Gây mê cơ sở',
      orderIndex: 1,
      questionCount: 120,
      lessons: [
        {
          moduleExternalId: 'mod-01-gmhs-co-so',
          externalId: 'les-01',
          name: 'Sinh lý hô hấp',
          orderIndex: 1,
          questionCount: 60,
        },
      ],
    },
    {
      externalId: 'mod-02-gmhs-co-ban',
      code: 2,
      name: 'Gây mê cơ bản',
      orderIndex: 2,
      questionCount: 80,
      lessons: [
        {
          moduleExternalId: 'mod-02-gmhs-co-ban',
          externalId: 'les-02',
          name: 'Theo dõi huyết động',
          orderIndex: 1,
          questionCount: 80,
        },
      ],
    },
  ],
};

function makeSession(overrides: Partial<StudySessionSummaryDto> = {}): StudySessionSummaryDto {
  return {
    id: 'sess-1',
    mode: 'tutor',
    status: 'submitted',
    title: 'Ôn gây mê gần đây',
    keepCaseOrder: true,
    totalItems: 20,
    currentItemOrdinal: 20,
    timeLimitSeconds: null,
    startedEpochMs: 1000,
    deadlineEpochMs: null,
    lastObservedEpochMs: 2000,
    remainingMs: null,
    pausedEpochMs: null,
    submittedEpochMs: 2000,
    abandonedEpochMs: null,
    submissionReason: 'manual',
    answeredCount: 20,
    correctCount: 18,
    incorrectCount: 2,
    unansweredCount: 0,
    scorePercent: 90,
    createdAtUtc: '2026-12-24T00:00:00Z',
    updatedAtUtc: '2026-12-24T01:00:00Z',
    ...overrides,
  };
}

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  Object.defineProperty(window, 'innerHeight', { value: height, configurable: true, writable: true });
  window.dispatchEvent(new Event('resize'));
}

describe('StudySetupPanel (#85 compact setup)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    mockedCount.mockReset();
    mockedCount.mockResolvedValue({ matchedCount: 25, asOfEpochMs: 1 });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  const click = async (el: Element | null) => {
    expect(el).not.toBeNull();
    await act(async () => {
      (el as HTMLElement).click();
    });
  };

  const fill = async (label: string, value: string) => {
    const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    expect(input, label).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  const launchBtn = () =>
    container.querySelector<HTMLButtonElement>('.setup-launch .ash-btn[data-variant="primary"]')!;

  const switchBtn = (label: RegExp) =>
    Array.from(container.querySelectorAll<HTMLButtonElement>('.setup-switch [role="radio"]')).find(
      (btn) => label.test(btn.textContent?.trim() ?? ''),
    ) ?? null;

  it('có 3 tab Mẫu đề · Bộ lọc · Gần đây, 1 bảng tóm tắt duy nhất, thẻ mẫu gọn chip số và gập Tùy chọn nâng cao', async () => {
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[makeSession()]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    // 3 tab trong setup-switch: Mẫu đề, Bộ lọc, Gần đây
    const tabs = container.querySelectorAll('.setup-switch [role="radio"]');
    expect(tabs).toHaveLength(3);
    expect(switchBtn(/^Mẫu đề/)).not.toBeNull();
    expect(switchBtn(/Bộ lọc/)).not.toBeNull();
    expect(switchBtn(/Gần đây/)).not.toBeNull();

    // Phiên học gần đây nằm trong tab Gần đây, ẩn khi đang ở Mẫu đề
    const recentTab = switchBtn(/Gần đây/)!;
    const recentPage = document.getElementById(recentTab.getAttribute('aria-controls')!)!;
    expect(recentPage.hidden).toBe(true);
    await click(recentTab);
    expect(recentPage.hidden).toBe(false);
    expect(recentPage.textContent).toContain('Ôn gây mê gần đây');
    await click(switchBtn(/^Mẫu đề/));

    // Phiên nhanh [5 câu] [10 câu] gom gọn cùng hàng tiêu đề, bỏ câu mô tả lặp
    expect(container.querySelector('[data-testid="setup-quick-study-5"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="setup-quick-study-10"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Ưu tiên câu đến hạn FSRS-5 và câu sai gần nhất. Chấm từng câu.');

    // Thẻ mẫu chỉ giữ tên + chip số, không còn văn xuôi dài "Giữ thứ tự trong ca" / "Trộn, giữ thứ tự trong ca"
    const freshCard = container.querySelector('[data-testid="study-preset-tutor-fresh-cases"]')!;
    expect(freshCard.textContent).toContain('Câu chưa làm');
    expect(freshCard.textContent).toContain('Yêu cầu 20 câu');
    expect(freshCard.textContent).toContain('Khớp 25 câu');
    expect(freshCard.textContent).not.toContain('Giữ thứ tự trong ca');
    expect(freshCard.querySelectorAll('.setup-preset-chips > span').length).toBeGreaterThanOrEqual(2);

    // 1 bảng tóm tắt duy nhất (gộp .setup-summary và .setup-launch-summary làm 1 khối)
    expect(container.querySelectorAll('.setup-summary')).toHaveLength(1);
    expect(container.querySelectorAll('.setup-launch-summary')).toHaveLength(1);
    expect(container.querySelector('.setup-summary')).toBe(container.querySelector('.setup-launch-summary'));

    // Tùy chọn nâng cao gập mặc định và chứa đủ 4 tùy chọn phụ
    const adv = container.querySelector<HTMLDetailsElement>('details.setup-advanced');
    expect(adv).not.toBeNull();
    expect(adv!.open).toBe(false);
    expect(adv!.querySelector('summary')?.textContent).toContain('Tùy chọn nâng cao');
    expect(adv!.querySelector('input[aria-label="Tên phiên học (tùy chọn)"]')).not.toBeNull();
    expect(adv!.textContent).toContain('Luyện nháp');
    expect(adv!.textContent).toContain('Giữ liền mạch ca lâm sàng tuần tự');
    expect(adv!.textContent).toContain('Trộn thứ tự');
  });

  it('xoay 752x1200 <-> 1200x752 giữ nguyên mọi bộ lọc và trạng thái Tùy chọn nâng cao đang mở', async () => {
    setViewport(752, 1200);
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[makeSession()]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    // Chuyển sang Bộ lọc và chọn chuyên đề, độ khó, số câu, nhóm câu hỏi, chế độ Thi thử + phút
    await click(container.querySelector('input[name="study-mode"][value="exam"]'));
    await click(switchBtn(/Bộ lọc/));
    const modBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('.setup-module-row')).find((b) =>
      b.textContent?.includes('Gây mê cơ sở'),
    )!;
    await click(modBtn);
    const diff4 = Array.from(container.querySelectorAll<HTMLButtonElement>('[aria-label="Độ khó"] button')).find(
      (b) => b.textContent?.trim() === '4',
    )!;
    await click(diff4);
    await fill('Số câu tùy chỉnh', '18');
    await fill('Số phút thi thử', '45');
    await click(container.querySelectorAll('.setup-pool-btn')[1]); // Chưa làm

    // Mở Tùy chọn nâng cao và nhập tên phiên + bật Luyện nháp + đổi Giữ ca & Trộn thứ tự
    const advSummary = container.querySelector('details.setup-advanced > summary')!;
    await click(advSummary);
    expect(container.querySelector<HTMLDetailsElement>('details.setup-advanced')!.open).toBe(true);
    await fill('Tên phiên học (tùy chọn)', 'Ôn xoay màn hình');
    const checkboxes = container.querySelectorAll<HTMLInputElement>('details.setup-advanced input[type="checkbox"]');
    expect(checkboxes).toHaveLength(3);
    await click(checkboxes[0]); // practiceOnly = true
    await click(checkboxes[1]); // keepCaseOrder = false
    await click(checkboxes[2]); // shuffle = true

    // Xoay ngang 1200x752
    await act(async () => {
      setViewport(1200, 752);
    });

    const assertPreserved = () => {
      expect(container.querySelector<HTMLInputElement>('input[name="study-mode"][value="exam"]')!.checked).toBe(true);
      expect(switchBtn(/Bộ lọc/)!.getAttribute('aria-checked')).toBe('true');
      expect(
        Array.from(container.querySelectorAll<HTMLButtonElement>('.setup-module-row'))
          .find((b) => b.textContent?.includes('Gây mê cơ sở'))!
          .getAttribute('aria-pressed'),
      ).toBe('true');
      expect(
        Array.from(container.querySelectorAll<HTMLButtonElement>('[aria-label="Độ khó"] button'))
          .find((b) => b.textContent?.trim() === '4')!
          .getAttribute('aria-pressed'),
      ).toBe('true');
      expect(container.querySelector<HTMLInputElement>('input[aria-label="Số câu tùy chỉnh"]')!.value).toBe('18');
      expect(container.querySelector<HTMLInputElement>('input[aria-label="Số phút thi thử"]')!.value).toBe('45');
      expect(container.querySelectorAll('.setup-pool-btn')[1].getAttribute('aria-checked')).toBe('true');
      const adv = container.querySelector<HTMLDetailsElement>('details.setup-advanced')!;
      expect(adv.open).toBe(true);
      expect(adv.querySelector<HTMLInputElement>('input[aria-label="Tên phiên học (tùy chọn)"]')!.value).toBe(
        'Ôn xoay màn hình',
      );
      const cbs = adv.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
      expect(cbs[0].checked).toBe(true);
      expect(cbs[1].checked).toBe(false);
      expect(cbs[2].checked).toBe(true);
    };

    assertPreserved();

    // Xoay dọc lại 752x1200
    await act(async () => {
      setViewport(752, 1200);
    });
    assertPreserved();
  });

  it('khóa nút Bắt đầu, nêu lý do và có nút Đặt lại bộ lọc khi available === 0, số câu/phút sai, hoặc có bài Thi thử đang chạy', async () => {
    // Ca 1: available === 0
    mockedCount.mockResolvedValue({ matchedCount: 0, asOfEpochMs: 1 });
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    await click(switchBtn(/Bộ lọc/));
    await click(container.querySelector('.setup-module-row'));
    expect(launchBtn().disabled).toBe(true);
    expect(container.querySelector('.setup-launch')?.textContent).toContain('Không có câu hỏi phù hợp');
    const resetBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Đặt lại bộ lọc'),
    );
    expect(resetBtn).toBeDefined();

    // Bấm Đặt lại bộ lọc -> khôi phục mặc định và mở khóa nếu có câu khớp
    mockedCount.mockResolvedValue({ matchedCount: 25, asOfEpochMs: 2 });
    await click(resetBtn!);
    expect(container.querySelector('.setup-module-row[aria-pressed="true"]')).toBeNull();
    expect(launchBtn().disabled).toBe(false);

    // Ca 2: số câu sai
    await fill('Số câu tùy chỉnh', '0');
    expect(launchBtn().disabled).toBe(true);
    expect(container.querySelector('.setup-launch [role="alert"]')?.textContent).toContain('số câu');
    const resetAfterBadLimit = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Đặt lại bộ lọc'),
    );
    expect(resetAfterBadLimit).toBeDefined();
    await click(resetAfterBadLimit!);
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Số câu tùy chỉnh"]')!.value).toBe('10');
    expect(launchBtn().disabled).toBe(false);

    // Ca 3: số phút thi thử sai
    await click(container.querySelector('input[name="study-mode"][value="exam"]'));
    await fill('Số phút thi thử', '999');
    expect(launchBtn().disabled).toBe(true);
    expect(container.querySelector('.setup-launch [role="alert"]')?.textContent).toContain('phút');
    const resetAfterBadMin = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes('Đặt lại bộ lọc'),
    );
    expect(resetAfterBadMin).toBeDefined();
    await click(resetAfterBadMin!);
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Số phút thi thử"]')!.value).toBe('15');
    expect(launchBtn().disabled).toBe(false);

    // Ca 4: có bài Thi thử đang chạy -> khóa cả Phiên nhanh lẫn nút Bắt đầu chính và nêu rõ lý do
    const activeExam = makeSession({
      id: 'sess-exam-running',
      mode: 'exam',
      status: 'inProgress',
      title: 'Thi thử đang chạy',
      timeLimitSeconds: 1800,
      remainingMs: 900_000,
    });
    const onResume = vi.fn();
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[activeExam]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={onResume}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });
    expect(launchBtn().disabled).toBe(true);
    expect(container.querySelector<HTMLButtonElement>('[data-testid="setup-quick-study-5"]')!.disabled).toBe(true);
    expect(container.querySelector('.setup-launch [role="alert"]')?.textContent).toContain('bài thi thử');
  });

  it('thứ tự Tab và trình đọc màn hình đi đúng thứ tự từ đầu trang -> tab -> tùy chọn -> nút Bắt đầu', async () => {
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[makeSession()]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    const panel = container.querySelector('[data-testid="study-setup-panel"]')!;
    const focusables = Array.from(
      panel.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), summary, [tabindex="0"]',
      ),
    ).filter((el) => {
      if (el.closest('[hidden]')) return false;
      const details = el.closest('details');
      if (details && !details.open && el.tagName !== 'SUMMARY') return false;
      return el.tabIndex >= 0;
    });

    const idxQuick5 = focusables.findIndex((el) => el.dataset.testid === 'setup-quick-study-5');
    const idxPreview = focusables.findIndex((el) => el.textContent?.includes('Duyệt nhanh'));
    const idxTabPresets = focusables.findIndex((el) => el.closest('.setup-switch') && el.textContent?.includes('Mẫu đề'));
    const idxPresetCard = focusables.findIndex((el) => el.classList.contains('preset-choice'));
    const idxAdvanced = focusables.findIndex((el) => el.tagName === 'SUMMARY' && el.textContent?.includes('Tùy chọn nâng cao'));
    const idxLaunch = focusables.findIndex((el) => el === launchBtn());

    expect(idxQuick5).toBeGreaterThanOrEqual(0);
    expect(idxPreview).toBeGreaterThan(idxQuick5);
    expect(idxTabPresets).toBeGreaterThan(idxPreview);
    expect(idxPresetCard).toBeGreaterThan(idxTabPresets);
    expect(idxAdvanced).toBeGreaterThan(idxPresetCard);
    expect(idxLaunch).toBeGreaterThan(idxAdvanced);

    // Kiểm aria-describedby nối nút Bắt đầu với bảng tóm tắt aria-live="polite"
    const summary = panel.querySelector('.setup-launch-summary')!;
    expect(summary.getAttribute('aria-live')).toBe('polite');
    expect(launchBtn().getAttribute('aria-describedby')).toBe(summary.id);
    // Đúng 1 nút primary trong toàn màn hình
    expect(panel.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(1);
  });

  it('gộp useMatchingCount cho bộ lọc trùng nhau mà không cần thêm IPC mới', async () => {
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    // Chuyển sang Thi thử: có 6 mẫu Exam, trong đó exam-hmu-nt & exam-aba-edaic trùng bộ lọc [3,4,5],
    // và exam-sprint-15 trùng bộ lọc all// với tóm tắt chính -> tổng IPC gọi cho Exam phải < 6
    mockedCount.mockClear();
    await click(container.querySelector('input[name="study-mode"][value="exam"]'));
    expect(mockedCount.mock.calls.length).toBeLessThan(6);
  });

  it('MAJOR-1: không trùng khóa khử trùng useMatchingCount khi mã chuyên đề chứa dấu phẩy', async () => {
    const trickyCatalog: QBankFilterCatalog = {
      ...CATALOG,
      modules: [
        { externalId: 'a,b', code: 1, name: 'Chuyên đề A,B', orderIndex: 1, questionCount: 10, lessons: [] },
        { externalId: 'a', code: 2, name: 'Chuyên đề A', orderIndex: 2, questionCount: 10, lessons: [] },
        { externalId: 'b', code: 3, name: 'Chuyên đề B', orderIndex: 3, questionCount: 10, lessons: [] },
      ],
    };
    window.localStorage.setItem(
      'ash.study.customPresets.v1',
      JSON.stringify([
        {
          id: 'custom-ab-single',
          category: 'custom',
          name: 'Mẫu 1 mã có phẩy',
          subtitle: '',
          mode: 'tutor',
          pool: 'all',
          moduleExternalIds: ['a,b'],
          difficulties: [],
          questionLimit: 10,
          examMinutes: 15,
          keepCaseOrder: true,
          shuffle: false,
        },
        {
          id: 'custom-a-and-b',
          category: 'custom',
          name: 'Mẫu 2 mã tách',
          subtitle: '',
          mode: 'tutor',
          pool: 'all',
          moduleExternalIds: ['a', 'b'],
          difficulties: [],
          questionLimit: 10,
          examMinutes: 15,
          keepCaseOrder: true,
          shuffle: false,
        },
      ]),
    );
    mockedCount.mockImplementation(async (input) => ({
      matchedCount: input.moduleExternalIds?.length === 1 && input.moduleExternalIds[0] === 'a,b' ? 7 : 19,
      asOfEpochMs: 1,
    }));

    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={trickyCatalog}
          sessions={[]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    await click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Của tôi'),
      )!,
    );
    expect(container.querySelector('[data-testid="study-preset-custom-ab-single"]')?.textContent).toContain('Khớp 7 câu');
    expect(container.querySelector('[data-testid="study-preset-custom-a-and-b"]')?.textContent).toContain('Khớp 19 câu');
  });

  it('MAJOR-2: cập nhật scrollPaddingBottom của .main-stage theo chiều cao thật của thanh ghim', async () => {
    const stage = document.createElement('main');
    stage.className = 'main-stage';
    container.appendChild(stage);
    const stageRoot = createRoot(stage);

    const origGetComputedStyle = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = origGetComputedStyle.call(window, el, pseudo);
      if ((el as HTMLElement).classList?.contains('setup-launch-bar')) {
        return new Proxy(style, {
          get(target, prop) {
            if (prop === 'position') return 'sticky';
            const value = Reflect.get(target, prop);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
      }
      return style;
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList?.contains('setup-launch-bar')) {
        return { top: 700, bottom: 792, left: 0, right: 752, width: 752, height: 92, x: 0, y: 700, toJSON: () => ({}) };
      }
      return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) };
    });

    try {
      await act(async () => {
        stageRoot.render(
          <StudySetupPanel
            catalog={CATALOG}
            sessions={[]}
            practice={null}
            isLoading={false}
            isSubmitting={false}
            errorMessage={null}
            onStartSession={vi.fn()}
            onResumeOrOpenSession={vi.fn()}
            onOpenQuickPreview={vi.fn()}
            onRefresh={vi.fn()}
            onClearError={vi.fn()}
          />,
        );
      });
      expect(Number.parseInt(stage.style.scrollPaddingBottom || '0', 10)).toBeGreaterThanOrEqual(92);

      // Chạm/nhấn vào thẻ mẫu sát mép thanh ghim tuyệt đối KHÔNG được tự cuộn .main-stage giữa pointerdown và pointerup
      Object.defineProperty(stage, 'scrollHeight', { value: 1600, configurable: true });
      Object.defineProperty(stage, 'clientHeight', { value: 792, configurable: true });
      stage.scrollTop = 22;
      const dueCard = stage.querySelector<HTMLButtonElement>('[data-testid="study-preset-tutor-fsrs-due"]')!;
      vi.spyOn(dueCard, 'getBoundingClientRect').mockReturnValue({
        top: 640, bottom: 710, left: 16, right: 374, width: 358, height: 70, x: 16, y: 640, toJSON: () => ({}),
      });
      await act(async () => {
        dueCard.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        dueCard.focus();
      });
      expect(stage.scrollTop).toBe(22);
    } finally {
      await act(async () => stageRoot.unmount());
      stage.remove();
    }
  });

  it('MAJOR-3: Đặt lại bộ lọc xóa tên phiên do mẫu tự điền, giữ tên người dùng tự gõ và giữ hành vi main khi tự đổi bộ lọc', async () => {
    mockedCount.mockResolvedValue({ matchedCount: 0, asOfEpochMs: 1 });
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    // 1. Chọn mẫu đề có sẵn -> tên tự điền -> bấm Đặt lại bộ lọc -> phải xóa tên tự điền
    await click(container.querySelector('[data-testid="study-preset-tutor-fsrs-due"]'));
    const titleInput = () => container.querySelector<HTMLInputElement>('input[aria-label="Tên phiên học (tùy chọn)"]')!;
    expect(titleInput().value).toBe('Ôn đến hạn FSRS-5');
    const resetBtn = () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Đặt lại bộ lọc'),
      )!;
    await click(resetBtn());
    expect(titleInput().value).toBe('');

    // 2. Chọn mẫu đề rồi tự gõ tên riêng -> bấm Đặt lại bộ lọc -> PHẢI giữ nguyên tên tự gõ
    await click(container.querySelector('[data-testid="study-preset-tutor-fsrs-due"]'));
    await fill('Tên phiên học (tùy chọn)', 'Tên tự đặt của tôi');
    await click(resetBtn());
    expect(titleInput().value).toBe('Tên tự đặt của tôi');

    // 3. Chọn mẫu có sẵn rồi tự đổi bộ lọc -> giống main: xóa tên tự sinh của mẫu
    await fill('Tên phiên học (tùy chọn)', '');
    await click(container.querySelector('[data-testid="study-preset-tutor-fsrs-due"]'));
    expect(titleInput().value).toBe('Ôn đến hạn FSRS-5');
    await click(switchBtn(/Bộ lọc/));
    await click(container.querySelector('.setup-module-row'));
    expect(titleInput().value).toBe('');
  });

  it('MINOR-4 & PR313: bài Thi thử quá hạn không tạo vòng lặp làm mới IPC, mở khóa nút, giữ nút Mở bài thi, hủy hẹn giờ khi rời màn', async () => {
    vi.useFakeTimers();
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
    const clearTimeoutSpy = vi.spyOn(window, 'clearTimeout');
    try {
      const now = 1_750_000_000_000;
      vi.setSystemTime(now);
      let refreshCalls = 0;
      let reloadSessions!: () => void;
      const onResume = vi.fn();

      const baseExam = makeSession({
        id: 'sess-exam-expiring',
        mode: 'exam',
        status: 'inProgress',
        title: 'Thi thử sắp hết giờ',
        timeLimitSeconds: 60,
        startedEpochMs: now - 58_000,
        deadlineEpochMs: now + 2_000,
        lastObservedEpochMs: now,
        remainingMs: 2_000,
      });

      function StatefulParent() {
        const [sessionList, setSessionList] = useState<StudySessionSummaryDto[]>([{ ...baseExam }]);
        const [errorMsg, setErrorMsg] = useState<string | null>(null);
        // Giả lập loadSetupData thật: study_list_sessions chỉ đọc nên vẫn trả inProgress với đối tượng mới.
        const handleRefresh = () => {
          refreshCalls += 1;
          if (refreshCalls > 50) return; // Chặn treo test khi tái hiện lỗi lặp vô hạn trên mã cũ
          setSessionList([{ ...baseExam }]);
        };
        reloadSessions = () => setSessionList([{ ...baseExam }]);
        return (
          <StudySetupPanel
            catalog={CATALOG}
            sessions={sessionList}
            practice={null}
            isLoading={false}
            isSubmitting={false}
            errorMessage={errorMsg}
            onStartSession={() => setErrorMsg('exam_active')}
            onResumeOrOpenSession={onResume}
            onOpenQuickPreview={vi.fn()}
            onRefresh={handleRefresh}
            onClearError={() => setErrorMsg(null)}
          />
        );
      }

      await act(async () => {
        root.render(<StatefulParent />);
      });

      // 1. Bài còn hạn: khóa nút Bắt đầu và Phiên nhanh, KHÔNG khóa Lưu mẫu
      expect(launchBtn().disabled).toBe(true);
      expect(container.querySelector<HTMLButtonElement>('[data-testid="setup-quick-study-5"]')!.disabled).toBe(true);
      expect(container.querySelector<HTMLButtonElement>('[data-testid="setup-quick-study-10"]')!.disabled).toBe(true);
      await click(container.querySelector('[data-testid="save-custom-preset-btn"]'));
      await fill('Tên mẫu đề tự lưu', 'Mẫu lưu lúc đang thi');
      const saveBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
        (b) => b.textContent?.trim() === 'Lưu mẫu',
      )!;
      expect(saveBtn.disabled).toBe(false);

      // 2. Tải lại danh sách nhiều lần (tạo đối tượng phiên mới cùng id + deadlineEpochMs): không sinh thêm hẹn giờ
      const timersBeforeReload = setTimeoutSpy.mock.calls.length;
      await act(async () => { reloadSessions(); });
      await act(async () => { reloadSessions(); });
      await act(async () => { reloadSessions(); });
      expect(setTimeoutSpy.mock.calls.length).toBe(timersBeforeReload);

      // 3. Qua hạn 60 giây giả lập: 0 lần gọi làm mới từ hẹn giờ, nút Bắt đầu và Phiên nhanh mở khóa
      await act(async () => {
        vi.advanceTimersByTime(62_000);
      });
      expect(refreshCalls).toBe(0);
      expect(launchBtn().disabled).toBe(false);
      expect(container.querySelector<HTMLButtonElement>('[data-testid="setup-quick-study-5"]')!.disabled).toBe(false);
      expect(container.querySelector<HTMLButtonElement>('[data-testid="setup-quick-study-10"]')!.disabled).toBe(false);

      // 4. Nút "Mở bài thi đang chạy" vẫn dùng được cho tới khi danh sách phiên được tải lại
      const resumeBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Mở bài thi đang chạy'),
      );
      expect(resumeBtn).toBeDefined();
      await click(resumeBtn!);
      expect(onResume).toHaveBeenCalledWith(expect.objectContaining({ id: 'sess-exam-expiring' }));

      // 5. Nếu Rust từ chối tạo phiên, giao diện hiện lỗi rõ, không nuốt lỗi
      await click(launchBtn());
      expect(container.querySelector('.setup-launch [role="alert"]')?.textContent).toContain('exam_active');

      // 6. Rời màn khi bài còn hạn thì hẹn giờ phải bị hủy
      const futureExam = { ...baseExam, id: 'sess-exam-unmount', deadlineEpochMs: Date.now() + 10_000, remainingMs: 10_000 };
      clearTimeoutSpy.mockClear();
      await act(async () => {
        root.render(
          <StudySetupPanel
            catalog={CATALOG}
            sessions={[futureExam]}
            practice={null}
            isLoading={false}
            isSubmitting={false}
            errorMessage={null}
            onStartSession={vi.fn()}
            onResumeOrOpenSession={vi.fn()}
            onOpenQuickPreview={vi.fn()}
            onRefresh={vi.fn()}
            onClearError={vi.fn()}
          />,
        );
      });
      await act(async () => {
        root.render(null);
      });
      expect(clearTimeoutSpy).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('MINOR-5: thanh ghim báo Chưa đếm được khi IPC đếm lỗi thay vì Đang đếm', async () => {
    mockedCount.mockRejectedValue(new Error('ipc fail'));
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    const barMeta = container.querySelector('.setup-launch-bar-meta')?.textContent ?? '';
    expect(barMeta).toContain('Chưa đếm được');
    expect(barMeta).not.toContain('Đang đếm');
  });

  it('MINOR-6: khử trùng useMatchingCount vẫn hoạt động sau visibilitychange', async () => {
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    await click(container.querySelector('input[name="study-mode"][value="exam"]'));
    mockedCount.mockClear();

    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // 1 tóm tắt (all//) + 6 mẫu Exam (trong đó exam-sprint-15 trùng all// và exam-aba-edaic trùng [3,4,5]) = tối đa 5 IPC, không phải 7
    expect(mockedCount.mock.calls.length).toBeLessThanOrEqual(5);
    expect(mockedCount.mock.calls.length).toBeGreaterThan(0);
  });

  it('MINOR-7: tiêu đề mục gập Tùy chọn nâng cao hiện tóm tắt ngắn các mục khác mặc định', async () => {
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    const summaryText = () => container.querySelector('details.setup-advanced > summary')?.textContent ?? '';
    expect(summaryText().trim()).toBe('Tùy chọn nâng cao');

    await click(container.querySelector('details.setup-advanced > summary'));
    await fill('Tên phiên học (tùy chọn)', 'Ôn sáng');
    const cbs = container.querySelectorAll<HTMLInputElement>('details.setup-advanced input[type="checkbox"]');
    await click(cbs[0]); // Luyện nháp = true
    await click(cbs[1]); // Giữ ca = false (khác mặc định)
    await click(cbs[2]); // Trộn = true (khác mặc định)
    await click(container.querySelector('details.setup-advanced > summary'));

    const text = summaryText();
    expect(text).toContain('Ôn sáng');
    expect(text).toContain('Luyện nháp');
    expect(text).toContain('Không giữ ca');
    expect(text).toContain('Trộn');
  });

  it('MINOR-8: thẻ mẫu có điều kiện độ khó (Chuyên khoa sâu và mẫu khác) hiện chip Độ khó', async () => {
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    const subCard = container.querySelector('[data-testid="study-preset-tutor-subspecialties"]')!;
    const subChips = Array.from(subCard.querySelectorAll('.setup-preset-chips > span')).map((s) => s.textContent?.trim());
    expect(subChips).toContain('Độ khó 3–5');

    // Chuyển sang Thi thử: mẫu có difficulties cũng hiện chip Độ khó
    await click(container.querySelector('input[name="study-mode"][value="exam"]'));
    const ck2Card = container.querySelector('[data-testid="study-preset-exam-ck2-advanced"]')!;
    const ck2Chips = Array.from(ck2Card.querySelectorAll('.setup-preset-chips > span')).map((s) => s.textContent?.trim());
    expect(ck2Chips).toContain('Độ khó 4–5');
  });

  describe('#463 · lọc bài học theo cặp (moduleExternalId, lessonExternalId)', () => {
    const SHARED_LESSON_CATALOG: QBankFilterCatalog = {
      totalQuestions: 30,
      unansweredCount: 20,
      dueSrsCount: 8,
      incorrectCount: 4,
      flaggedCount: 2,
      masteredCount: 6,
      modules: [
        {
          externalId: 'M1',
          code: 1,
          name: 'Gây mê cơ sở',
          orderIndex: 1,
          questionCount: 15,
          lessons: [
            {
              moduleExternalId: 'M1',
              externalId: 'SHARED-L1',
              name: 'Đường thở cơ sở',
              orderIndex: 1,
              questionCount: 9,
            },
            {
              moduleExternalId: 'M1',
              externalId: 'L-ONLY-A',
              name: 'Dược lý A',
              orderIndex: 2,
              questionCount: 6,
            },
          ],
        },
        {
          externalId: 'M2',
          code: 2,
          name: 'Hồi sức chuyên ngành',
          orderIndex: 2,
          questionCount: 15,
          lessons: [
            {
              moduleExternalId: 'M2',
              externalId: 'SHARED-L1',
              name: 'Đường thở hồi sức',
              orderIndex: 1,
              questionCount: 8,
            },
            {
              moduleExternalId: 'M2',
              externalId: 'L-ONLY-B',
              name: 'Huyết động B',
              orderIndex: 2,
              questionCount: 7,
            },
          ],
        },
      ],
    };

    const lessonChip = (moduleId: string, lessonId: string) =>
      container.querySelector<HTMLButtonElement>(
        `.setup-lessons button[data-module-id="${moduleId}"][data-lesson-id="${lessonId}"]`,
      )!;

    const moduleChip = (name: string) =>
      Array.from(
        container.querySelectorAll<HTMLButtonElement>('[aria-label="Danh sách chuyên đề"] button'),
      ).find((b) => b.textContent?.includes(name))!;

    it('chọn đúng từng cặp trùng externalId, gửi lessonKeys chính xác, không kéo lọt bài M2 và báo ngoài phạm vi đúng tên M1', async () => {
      const onStartSession = vi.fn();
      mockedCount.mockImplementation(async (input) => {
        const pairs = (input.lessonKeys ?? [])
          .map((k) => `${k.moduleExternalId}:${k.lessonExternalId}`)
          .sort()
          .join(',');
        if (pairs === 'M1:SHARED-L1') return { matchedCount: 9, asOfEpochMs: 1 };
        if (pairs === 'M2:SHARED-L1') return { matchedCount: 8, asOfEpochMs: 1 };
        if (pairs === 'M1:SHARED-L1,M2:L-ONLY-B') return { matchedCount: 16, asOfEpochMs: 1 };
        return { matchedCount: 30, asOfEpochMs: 1 };
      });

      await act(async () => {
        root.render(
          <StudySetupPanel
            catalog={SHARED_LESSON_CATALOG}
            sessions={[]}
            practice={null}
            isLoading={false}
            isSubmitting={false}
            errorMessage={null}
            onStartSession={onStartSession}
            onResumeOrOpenSession={vi.fn()}
            onOpenQuickPreview={vi.fn()}
            onRefresh={vi.fn()}
            onClearError={vi.fn()}
          />,
        );
      });

      await click(
        Array.from(container.querySelectorAll<HTMLButtonElement>('.setup-switch [role="radio"]')).find((b) =>
          b.textContent?.includes('Bộ lọc'),
        )!,
      );

      // 1. Chọn (M1, SHARED-L1): chỉ chip M1 bật aria-pressed="true", chip M2 vẫn false.
      await click(lessonChip('M1', 'SHARED-L1'));
      expect(lessonChip('M1', 'SHARED-L1').getAttribute('aria-pressed')).toBe('true');
      expect(lessonChip('M2', 'SHARED-L1').getAttribute('aria-pressed')).toBe('false');
      expect(mockedCount).toHaveBeenLastCalledWith(
        expect.objectContaining({
          lessonKeys: [{ moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' }],
        }),
      );
      expect(container.querySelector('.setup-launch-summary')?.textContent).toContain('Khớp 9 câu');

      // Giữ nguyên trạng thái chọn bài khi xoay kích thước màn hình (Dọc <-> Ngang).
      await act(async () => {
        setViewport(900, 1280);
        setViewport(1280, 900);
      });
      expect(lessonChip('M1', 'SHARED-L1').getAttribute('aria-pressed')).toBe('true');
      expect(lessonChip('M2', 'SHARED-L1').getAttribute('aria-pressed')).toBe('false');

      // 2. Khởi chạy phiên chỉ chọn (M1, SHARED-L1).
      await click(container.querySelector<HTMLButtonElement>('.setup-launch-submit')!);
      expect(onStartSession).toHaveBeenLastCalledWith(
        expect.objectContaining({
          lessonKeys: [{ moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' }],
        }),
        false,
      );

      // 3. Chọn thêm (M2, L-ONLY-B): gửi đúng 2 cặp, tuyệt đối không kéo lọt (M2, SHARED-L1).
      await click(lessonChip('M2', 'L-ONLY-B'));
      expect(lessonChip('M1', 'SHARED-L1').getAttribute('aria-pressed')).toBe('true');
      expect(lessonChip('M2', 'L-ONLY-B').getAttribute('aria-pressed')).toBe('true');
      expect(lessonChip('M2', 'SHARED-L1').getAttribute('aria-pressed')).toBe('false');
      expect(mockedCount).toHaveBeenLastCalledWith(
        expect.objectContaining({
          lessonKeys: [
            { moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' },
            { moduleExternalId: 'M2', lessonExternalId: 'L-ONLY-B' },
          ],
        }),
      );
      expect(container.querySelector('.setup-launch-summary')?.textContent).toContain('Khớp 16 câu');
      await click(container.querySelector<HTMLButtonElement>('.setup-launch-submit')!);
      expect(onStartSession).toHaveBeenLastCalledWith(
        expect.objectContaining({
          lessonKeys: [
            { moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' },
            { moduleExternalId: 'M2', lessonExternalId: 'L-ONLY-B' },
          ],
        }),
        false,
      );

      // 4. Lọc chỉ còn chuyên đề M2: (M1, SHARED-L1) báo ngoài phạm vi bằng tên của M1, chip (M2, SHARED-L1) vẫn false.
      await click(moduleChip('Hồi sức chuyên ngành'));
      expect(lessonChip('M2', 'SHARED-L1').getAttribute('aria-pressed')).toBe('false');
      const alertsText = Array.from(container.querySelectorAll('[role="alert"]'))
        .map((el) => el.textContent ?? '')
        .join(' ');
      expect(alertsText).toContain('Đường thở cơ sở');
      expect(alertsText).not.toContain('Đường thở hồi sức');
      expect(container.querySelector<HTMLButtonElement>('.setup-launch-submit')!.disabled).toBe(true);

      // 5. Bỏ chọn chuyên đề + bài rồi chọn riêng (M2, SHARED-L1): khóa khử trùng useMatchingCount phải phân biệt với M1.
      await click(
        Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
          (b) => b.textContent?.trim() === 'Bỏ chọn bài',
        )!,
      );
      await click(moduleChip('Hồi sức chuyên ngành'));
      await click(lessonChip('M2', 'SHARED-L1'));
      expect(lessonChip('M1', 'SHARED-L1').getAttribute('aria-pressed')).toBe('false');
      expect(lessonChip('M2', 'SHARED-L1').getAttribute('aria-pressed')).toBe('true');
      expect(container.querySelector('.setup-launch-summary')?.textContent).toContain('Khớp 8 câu');
    });

    it('tương thích ngược initialPreset chỉ có lessonExternalIds (kể cả khi catalog tải sau) và cho phép thu hẹp cặp', async () => {
      const onStartSession = vi.fn();
      mockedCount.mockImplementation(async (input) => ({
        matchedCount: input.lessonKeys?.length === 2 ? 17 : input.lessonKeys?.length === 1 ? 9 : 30,
        asOfEpochMs: 1,
      }));

      // Render ban đầu khi catalog chưa tải xong (null) với initialPreset cũ chỉ có lessonExternalIds.
      await act(async () => {
        root.render(
          <StudySetupPanel
            catalog={null}
            sessions={[]}
            practice={null}
            isLoading={true}
            isSubmitting={false}
            errorMessage={null}
            initialPreset={{ mode: 'tutor', pool: 'all', lessonExternalIds: ['SHARED-L1'] }}
            onStartSession={onStartSession}
            onResumeOrOpenSession={vi.fn()}
            onOpenQuickPreview={vi.fn()}
            onRefresh={vi.fn()}
            onClearError={vi.fn()}
          />,
        );
      });

      // Khi catalog tải xong, cả hai bài khớp SHARED-L1 đều được ánh xạ không mất bài.
      await act(async () => {
        root.render(
          <StudySetupPanel
            catalog={SHARED_LESSON_CATALOG}
            sessions={[]}
            practice={null}
            isLoading={false}
            isSubmitting={false}
            errorMessage={null}
            initialPreset={{ mode: 'tutor', pool: 'all', lessonExternalIds: ['SHARED-L1'] }}
            onStartSession={onStartSession}
            onResumeOrOpenSession={vi.fn()}
            onOpenQuickPreview={vi.fn()}
            onRefresh={vi.fn()}
            onClearError={vi.fn()}
          />,
        );
      });

      expect(lessonChip('M1', 'SHARED-L1').getAttribute('aria-pressed')).toBe('true');
      expect(lessonChip('M2', 'SHARED-L1').getAttribute('aria-pressed')).toBe('true');
      expect(container.querySelector('.setup-launch-summary')?.textContent).toContain('Khớp 17 câu');

      await click(container.querySelector<HTMLButtonElement>('.setup-launch-submit')!);
      expect(onStartSession).toHaveBeenLastCalledWith(
        expect.objectContaining({
          lessonExternalIds: ['SHARED-L1'],
          lessonKeys: [
            { moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' },
            { moduleExternalId: 'M2', lessonExternalId: 'SHARED-L1' },
          ],
        }),
        false,
      );

      // Bỏ chọn riêng (M2, SHARED-L1) sẽ giữ lại đúng (M1, SHARED-L1).
      await click(lessonChip('M2', 'SHARED-L1'));
      expect(lessonChip('M1', 'SHARED-L1').getAttribute('aria-pressed')).toBe('true');
      expect(lessonChip('M2', 'SHARED-L1').getAttribute('aria-pressed')).toBe('false');
      expect(container.querySelector('.setup-launch-summary')?.textContent).toContain('Khớp 9 câu');
    });

    it('tương thích ngược customStudyPresets cũ chỉ có lessonExternalIds trong localStorage và giữ phạm vi chuyên đề khi áp dụng', async () => {
      const onStartSession = vi.fn();
      window.localStorage.setItem(
        'ash.study.customPresets.v2',
        JSON.stringify([
          {
            id: 'custom-legacy-m1',
            category: 'custom',
            name: 'Mẫu cũ M1 · SHARED-L1',
            subtitle: 'Gia sư · 1 bài',
            mode: 'tutor',
            pool: 'all',
            moduleExternalIds: ['M1'],
            lessonExternalIds: ['SHARED-L1'],
            difficulties: [],
            questionLimit: 10,
            examMinutes: 15,
            keepCaseOrder: true,
            shuffle: false,
          },
        ]),
      );
      mockedCount.mockImplementation(async (input) => {
        const onlyM1Shared =
          input.lessonKeys?.length === 1 &&
          input.lessonKeys[0].moduleExternalId === 'M1' &&
          input.lessonKeys[0].lessonExternalId === 'SHARED-L1';
        return { matchedCount: onlyM1Shared ? 9 : 30, asOfEpochMs: 1 };
      });

      await act(async () => {
        root.render(
          <StudySetupPanel
            catalog={SHARED_LESSON_CATALOG}
            sessions={[]}
            practice={null}
            isLoading={false}
            isSubmitting={false}
            errorMessage={null}
            onStartSession={onStartSession}
            onResumeOrOpenSession={vi.fn()}
            onOpenQuickPreview={vi.fn()}
            onRefresh={vi.fn()}
            onClearError={vi.fn()}
          />,
        );
      });

      await click(
        Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
          b.textContent?.includes('Của tôi (1)'),
        )!,
      );
      const presetCard = container.querySelector<HTMLButtonElement>(
        '[data-testid="study-preset-custom-legacy-m1"]',
      )!;
      expect(presetCard.textContent).toContain('Khớp 9 câu');

      await click(presetCard);
      await click(container.querySelector<HTMLButtonElement>('.setup-launch-submit')!);
      expect(onStartSession).toHaveBeenLastCalledWith(
        expect.objectContaining({
          moduleExternalIds: ['M1'],
          lessonExternalIds: ['SHARED-L1'],
          lessonKeys: [{ moduleExternalId: 'M1', lessonExternalId: 'SHARED-L1' }],
        }),
        false,
      );

      // Khi người học bỏ chọn chuyên đề M1 sau khi áp mẫu cũ, bài vẫn ghim ở (M1, SHARED-L1), không nhảy sang M2.
      await click(
        Array.from(container.querySelectorAll<HTMLButtonElement>('.setup-switch [role="radio"]')).find((b) =>
          b.textContent?.includes('Bộ lọc'),
        )!,
      );
      await click(
        Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
          b.textContent?.includes('Bỏ chọn (1)'),
        )!,
      );
      expect(lessonChip('M1', 'SHARED-L1').getAttribute('aria-pressed')).toBe('true');
      expect(lessonChip('M2', 'SHARED-L1').getAttribute('aria-pressed')).toBe('false');
    });

    it('báo lỗi rõ ràng khi initialPreset cũ chứa lessonExternalId không có trong catalog', async () => {
      await act(async () => {
        root.render(
          <StudySetupPanel
            catalog={SHARED_LESSON_CATALOG}
            sessions={[]}
            practice={null}
            isLoading={false}
            isSubmitting={false}
            errorMessage={null}
            initialPreset={{ mode: 'tutor', pool: 'all', lessonExternalIds: ['MISSING-LEGACY-L'] }}
            onStartSession={vi.fn()}
            onResumeOrOpenSession={vi.fn()}
            onOpenQuickPreview={vi.fn()}
            onRefresh={vi.fn()}
            onClearError={vi.fn()}
          />,
        );
      });

      const alertsText = Array.from(container.querySelectorAll('[role="alert"]'))
        .map((el) => el.textContent ?? '')
        .join(' ');
      expect(alertsText).toContain('MISSING-LEGACY-L');
      expect(container.querySelector<HTMLButtonElement>('.setup-launch-submit')!.disabled).toBe(true);
    });
  });

  it('#503 · mở khóa 2 cột Thiết lập phiên cho tablet ngang (>= 50rem), serif tiêu đề, thanh đáy 1 hàng và vùng chạm --control-min + min-h-touch', async () => {
    const setupSheet = parseCss(readSourceCss('src/features/workbench/studySetup.css'));
    const container50Selectors: string[] = [];
    let found50Container = false;
    setupSheet.walkAtRules('container', (at) => {
      if (at.params.replace(/\s+/g, ' ').trim() !== 'study (width >= 50rem)') return;
      found50Container = true;
      at.walkRules((rule) => {
        for (const sel of rule.selectors) {
          const normalized = sel.replace(/\s+/g, ' ').trim();
          expect(normalized, 'không khóa bố cục 2 cột theo .ash-shell[data-desktop]').not.toContain('.ash-shell[data-desktop]');
          container50Selectors.push(normalized);
        }
      });
    });
    expect(found50Container).toBe(true);
    expect(container50Selectors).toEqual(expect.arrayContaining([
      '.study-setup .setup-layout',
      '.study-setup .setup-launch-slot',
      '.study-setup .setup-launch',
      '.study-setup .setup-launch-body',
      '.study-setup .setup-launch-bar',
      '.study-setup .setup-launch-bar-meta',
      '.study-setup .setup-launch-bar-reset',
      '.study-setup .setup-launch-bar-actions',
      '.study-setup .setup-launch-submit',
    ]));

    const launchMetaDecls = new Map<string, string>();
    const unlayeredControlMins: string[] = [];
    setupSheet.walkRules((rule) => {
      const sel = rule.selector.replace(/\s+/g, ' ').trim();
      if (sel === '.study-setup .setup-launch-bar-meta' && rule.parent?.type === 'root') {
        rule.walkDecls((d) => { launchMetaDecls.set(d.prop, d.value.trim()); });
      }
      if (sel === ':where(.study-setup .setup-module-row, .study-setup .preset-delete)' && rule.parent?.type === 'root') {
        rule.walkDecls('min-height', (d) => { unlayeredControlMins.push(d.value.trim()); });
      }
    });
    expect(launchMetaDecls.get('flex-direction')).toBe('row');
    expect(launchMetaDecls.get('flex-wrap')).toBe('wrap');
    expect(launchMetaDecls.get('align-items')).toBe('baseline');
    expect(launchMetaDecls.get('gap')).toBe('var(--space-2) var(--space-8)');
    expect(unlayeredControlMins).toContain('var(--control-min)');

    const studySetupSheet = parseCss(readSourceCss('src/styles/components/study-setup.css'));
    const dashTitleDecls = new Map<string, string>();
    const panelTitleDecls = new Map<string, string>();
    const moduleRowDecls = new Map<string, string>();
    const studySetupContainers: string[] = [];
    studySetupSheet.walkAtRules('container', (at) => {
      studySetupContainers.push(at.params.replace(/\s+/g, ' ').trim());
    });
    studySetupSheet.walkRules((rule) => {
      const sel = rule.selector.replace(/\s+/g, ' ').trim();
      if (sel === '.study-setup .dash-title') rule.walkDecls((d) => { dashTitleDecls.set(d.prop, d.value.trim()); });
      if (sel === '.study-setup .panel-title') rule.walkDecls((d) => { panelTitleDecls.set(d.prop, d.value.trim()); });
      if (sel === '.setup-module-row') rule.walkDecls((d) => { moduleRowDecls.set(d.prop, d.value.trim()); });
    });
    expect(dashTitleDecls.get('font-family')).toBe('var(--font-serif)');
    expect(dashTitleDecls.get('font-size')).toBe('var(--type-display)');
    expect(dashTitleDecls.get('letter-spacing')).toBe('-0.015em');
    expect(panelTitleDecls.get('font-family')).toBe('var(--font-serif)');
    expect(panelTitleDecls.get('font-size')).toBe('var(--type-title)');
    expect(panelTitleDecls.get('letter-spacing')).toBe('-0.012em');
    expect(moduleRowDecls.get('min-height')).toBe('var(--control-min)');
    expect(studySetupContainers).toContain('(width >= 36rem)');
    expect(studySetupContainers).not.toContain('(min-width: 470px)');

    const presetsSheet = parseCss(readSourceCss('src/styles/components/study-presets.css'));
    const presetDeleteDecls = new Map<string, string>();
    const presetChoicePadding: string[] = [];
    const presetContainers: string[] = [];
    const presetMedia1024: string[] = [];
    presetsSheet.walkAtRules('container', (at) => {
      presetContainers.push(at.params.replace(/\s+/g, ' ').trim());
    });
    presetsSheet.walkAtRules('media', (at) => {
      if (at.params.includes('1024px')) presetMedia1024.push(at.params.trim());
    });
    presetsSheet.walkRules((rule) => {
      const sel = rule.selector.replace(/\s+/g, ' ').trim();
      if (sel === '.preset-delete') rule.walkDecls((d) => { presetDeleteDecls.set(d.prop, d.value.trim()); });
      if (sel === '.preset-card:has(.preset-delete) .preset-choice') {
        rule.walkDecls('padding-inline-end', (d) => { presetChoicePadding.push(d.value.trim()); });
      }
    });
    expect(presetDeleteDecls.get('min-width')).toBe('var(--control-min)');
    expect(presetDeleteDecls.get('min-height')).toBe('var(--control-min)');
    expect(presetDeleteDecls.has('width')).toBe(false);
    expect(presetDeleteDecls.has('height')).toBe(false);
    expect(presetChoicePadding).toContain('calc(var(--control-min) + var(--space-8))');
    expect(presetContainers).toContain('(width < 17rem)');
    expect(presetContainers).not.toContain('(max-width: 360px)');
    expect(presetMedia1024).toEqual([]);

    window.localStorage.setItem(
      'ash.study.customPresets.v2',
      JSON.stringify([
        {
          id: 'custom-touch-check',
          category: 'custom',
          name: 'Mẫu ôn chạm 48dp',
          subtitle: 'Gia sư · 20 câu',
          mode: 'tutor',
          pool: 'all',
          moduleExternalIds: [],
          lessonExternalIds: [],
          difficulties: [],
          questionLimit: 20,
          examMinutes: 20,
          keepCaseOrder: true,
          shuffle: false,
        },
      ]),
    );
    setViewport(1200, 752);
    await act(async () => {
      root.render(
        <StudySetupPanel
          catalog={CATALOG}
          sessions={[makeSession()]}
          practice={null}
          isLoading={false}
          isSubmitting={false}
          errorMessage={null}
          onStartSession={vi.fn()}
          onResumeOrOpenSession={vi.fn()}
          onOpenQuickPreview={vi.fn()}
          onRefresh={vi.fn()}
          onClearError={vi.fn()}
        />,
      );
    });

    await click(
      Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
        b.textContent?.includes('Của tôi (1)'),
      )!,
    );
    const deleteBtn = container.querySelector<HTMLButtonElement>('.preset-delete')!;
    expect(deleteBtn.classList.contains('min-h-touch')).toBe(true);
    expect(deleteBtn.className).not.toMatch(/\bmd:min-h-/);
    const customTitle = container.querySelector<HTMLElement>('[data-testid="study-preset-custom-touch-check"] strong')!;
    expect(customTitle.classList.contains('wrap-anywhere')).toBe(true);
    expect(customTitle.classList.contains('pr-10')).toBe(false);

    await click(switchBtn(/Bộ lọc/));
    const moduleRows = Array.from(container.querySelectorAll<HTMLButtonElement>('.setup-module-row'));
    expect(moduleRows.length).toBeGreaterThanOrEqual(4);
    for (const row of moduleRows) {
      expect(row.classList.contains('min-h-touch')).toBe(true);
      expect(row.className).not.toMatch(/\bmd:min-h-/);
    }

    // Xoay ngang <-> dọc giữ nguyên tab Bộ lọc và utility chạm min-h-touch trên từng dòng chuyên đề/bài.
    await act(async () => setViewport(752, 1200));
    expect(switchBtn(/Bộ lọc/)?.getAttribute('aria-checked')).toBe('true');
    for (const row of Array.from(container.querySelectorAll<HTMLButtonElement>('.setup-module-row'))) {
      expect(row.classList.contains('min-h-touch')).toBe(true);
    }
  });
});
