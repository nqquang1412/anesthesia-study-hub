import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/tauriApi', () => ({
  ashApi: {
    flashcardCountsByQuestions: vi.fn(),
    studioExamMissedCardsCram: vi.fn(),
  },
}));

import { __resetStoreGenerationForTest, invalidateStoreGeneration } from '../../lib/storeGeneration';
import { ashApi, type StudySessionItemNavDto, type StudySessionStateDto, type StudySessionSummaryDto } from '../../lib/tauriApi';
import { ExamResults } from './ExamResults';
import { reviewGroups } from './examStatistics';
import { MissedItems, SubmittedSessionSummary } from './SubmittedSessionSummary';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockedApi = vi.mocked(ashApi);

function makeItem(itemOrdinal: number, questionId: number, overrides: Partial<StudySessionItemNavDto> = {}): StudySessionItemNavDto {
  return {
    sessionItemId: itemOrdinal * 10,
    itemOrdinal,
    questionId,
    externalId: `AW-${questionId}`,
    isLocked: false,
    isFlagged: false,
    isSubmitted: true,
    hasDraft: true,
    draftOptionOrdinal: 1,
    isCorrect: false,
    isUnanswered: false,
    caseStepOrdinal: null,
    caseTotalSteps: null,
    ...overrides,
  };
}

function makeSession(overrides: Partial<StudySessionSummaryDto> = {}): StudySessionSummaryDto {
  return {
    id: 'sess-missed-1',
    mode: 'tutor',
    status: 'submitted',
    title: 'Phiên ôn',
    keepCaseOrder: false,
    totalItems: 3,
    currentItemOrdinal: 1,
    timeLimitSeconds: null,
    startedEpochMs: 1000,
    deadlineEpochMs: null,
    lastObservedEpochMs: 2000,
    remainingMs: null,
    pausedEpochMs: null,
    submittedEpochMs: 2000,
    abandonedEpochMs: null,
    submissionReason: 'completed',
    answeredCount: 2,
    correctCount: 1,
    incorrectCount: 1,
    unansweredCount: 1,
    scorePercent: 33.3,
    createdAtUtc: '',
    updatedAtUtc: '',
    ...overrides,
  };
}

const flush = async () => act(async () => {
  await Promise.resolve();
  await Promise.resolve();
});

describe('#496 · MissedItems & SubmittedSessionSummary', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    __resetStoreGenerationForTest();
    vi.clearAllMocks();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('hiện huy hiệu Đã có N thẻ, lọc Chưa có thẻ, trạng thái rỗng và đồng bộ lại khi refreshSeq tăng', async () => {
    mockedApi.flashcardCountsByQuestions
      .mockResolvedValueOnce({ '101': 2 })
      .mockResolvedValueOnce({ '101': 2, '102': 1 });
    const items = [
      makeItem(1, 101),
      makeItem(2, 102, { hasDraft: false, draftOptionOrdinal: null, isUnanswered: true }),
    ];

    const renderSummary = (refreshSeq: number) => act(async () => {
      root.render(
        <SubmittedSessionSummary
          session={makeSession()}
          navItems={[makeItem(3, 103, { isCorrect: true }), ...items]}
          activeOrdinal={1}
          isSessionBusy={false}
          refreshSeq={refreshSeq}
          onJumpToItem={vi.fn()}
          onCreateClozeForItem={vi.fn()}
          onStartCramMissed={vi.fn()}
          onStartTutorMissed={vi.fn()}
        />,
      );
    });

    await renderSummary(0);
    await flush();

    // Chỉ đếm các câu sai/bỏ trống, không gọi cho câu đúng 103.
    expect(mockedApi.flashcardCountsByQuestions).toHaveBeenCalledWith([101, 102]);
    host.querySelector<HTMLDetailsElement>('[data-testid="submitted-missed-drawer"]')!.open = true;
    expect(host.querySelector('[data-testid="missed-item-card-count-1"]')?.textContent).toBe('Đã có 2 thẻ');
    expect(host.querySelector('[data-testid="missed-item-card-count-2"]')).toBeNull();

    const [, withoutRadio] = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Lọc câu sai theo thẻ FSRS-5"] button')];
    expect(withoutRadio.textContent).toContain('Chưa có thẻ (1)');
    await act(async () => withoutRadio.click());
    expect(host.querySelectorAll('[data-testid^="missed-item-"]')).toHaveLength(1);
    expect(host.querySelector('[data-testid="missed-item-2"]')).not.toBeNull();

    // Sau khi lưu Cloze -> refreshSeq tăng -> câu 102 đã có thẻ -> hiện trạng thái lọc rỗng + Hiện tất cả.
    await renderSummary(1);
    await flush();
    expect(mockedApi.flashcardCountsByQuestions).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('Tất cả câu sai và bỏ trống đều đã có thẻ FSRS-5.');
    const showAllBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Hiện tất cả')!;
    await act(async () => showAllBtn.click());
    expect(host.querySelector('[data-testid="missed-item-card-count-2"]')?.textContent).toBe('Đã có 1 thẻ');
  });

  it('báo lỗi trung thực khi IPC lỗi/sai kiểu, giữ đủ danh sách, bỏ qua kết quả kho cũ và phục hồi khi Thử lại', async () => {
    let resolveStale!: (value: Record<string, number>) => void;
    mockedApi.flashcardCountsByQuestions
      .mockReturnValueOnce(new Promise((resolve) => { resolveStale = resolve; }))
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ '101': 3 });
    const items = [makeItem(1, 101), makeItem(2, 102)];

    await act(async () => {
      root.render(
        <MissedItems
          items={items}
          isSessionBusy={false}
          onJumpToItem={vi.fn()}
          onCreateClozeForItem={vi.fn()}
        />,
      );
    });
    // Đổi thế hệ kho trước khi promise cũ trả về -> bỏ qua.
    invalidateStoreGeneration();
    resolveStale({ '101': 99 });
    await flush();
    expect(host.querySelector('[data-testid="missed-item-card-count-1"]')).toBeNull();

    // Rerender với refreshSeq mới để tải theo kho mới -> gặp lỗi.
    await act(async () => {
      root.render(
        <MissedItems
          items={items}
          isSessionBusy={false}
          refreshSeq={1}
          onJumpToItem={vi.fn()}
          onCreateClozeForItem={vi.fn()}
        />,
      );
    });
    await flush();
    expect(host.textContent).toContain('Chưa xác định số thẻ.');
    const withoutRadio = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Lọc câu sai theo thẻ FSRS-5"] button')][1];
    expect(withoutRadio.textContent).toContain('Chưa có thẻ (—)');
    expect(withoutRadio.disabled).toBe(true);
    expect(host.querySelectorAll('[data-testid^="missed-item-"]')).toHaveLength(2);

    const retryBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Thử lại')!;
    await act(async () => retryBtn.click());
    await flush();
    expect(host.querySelector('[data-testid="missed-item-card-count-1"]')?.textContent).toBe('Đã có 3 thẻ');
    expect(withoutRadio.disabled).toBe(false);
    expect(withoutRadio.textContent).toContain('Chưa có thẻ (1)');
  });

  it('từ chối payload sai kiểu (null, số thực, số âm), báo trung thực và khóa lọc Chưa có thẻ', async () => {
    const invalidPayloads: unknown[] = [null, { '101': 1.5 }, { '101': -1 }];
    const items = [makeItem(1, 101), makeItem(2, 102)];

    for (let i = 0; i < invalidPayloads.length; i += 1) {
      mockedApi.flashcardCountsByQuestions.mockResolvedValueOnce(
        invalidPayloads[i] as Record<string, number>,
      );
      await act(async () => {
        root.render(
          <MissedItems
            key={`invalid-${i}`}
            items={items}
            isSessionBusy={false}
            onJumpToItem={vi.fn()}
            onCreateClozeForItem={vi.fn()}
          />,
        );
      });
      await flush();

      expect(host.textContent).toContain('Chưa xác định số thẻ.');
      const withoutRadio = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Lọc câu sai theo thẻ FSRS-5"] button')][1];
      expect(withoutRadio.textContent).toContain('Chưa có thẻ (—)');
      expect(withoutRadio.disabled).toBe(true);
      expect(host.querySelectorAll('[data-testid^="missed-item-"]')).toHaveLength(2);
    }
  });

  it('ExamResults truyền missedCardsRefreshSeq xuống MissedItems', async () => {
    mockedApi.flashcardCountsByQuestions
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ '102': 1 });
    const navItems = [makeItem(1, 101, { isCorrect: true }), makeItem(2, 102)];
    const state = {
      session: makeSession({ mode: 'exam', totalItems: 2, correctCount: 1, incorrectCount: 1, unansweredCount: 0, answeredCount: 2 }),
      activeItem: null,
      navItems,
    } as unknown as StudySessionStateDto;
    const groups = reviewGroups(navItems);
    const renderResults = (seq: number) => act(async () => {
      root.render(
        <ExamResults
          state={state}
          groups={groups}
          isSessionBusy={false}
          missedCardsRefreshSeq={seq}
          onSetup={vi.fn()}
          onReview={vi.fn()}
          onCreateClozeForItem={vi.fn()}
          onStartTutorMissed={vi.fn()}
          onStartCramMissed={vi.fn()}
        />,
      );
    });

    await renderResults(0);
    const details = host.querySelector<HTMLDetailsElement>('.submitted-summary-details')!;
    await act(async () => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    await flush();
    expect(host.querySelector('[data-testid="missed-item-card-count-2"]')).toBeNull();

    await renderResults(1);
    await flush();
    expect(host.querySelector('[data-testid="missed-item-card-count-2"]')?.textContent).toBe('Đã có 1 thẻ');
  });
});
