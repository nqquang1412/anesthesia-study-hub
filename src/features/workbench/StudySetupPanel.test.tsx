import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
});
