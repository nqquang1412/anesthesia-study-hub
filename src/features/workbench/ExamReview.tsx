import { ArrowLeft, ChevronLeft, ChevronRight, PanelLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SrsRatingCode, StudySessionStateDto } from '../../lib/tauriApi';
import { ExamInsights } from './ExamInsights';
import { ExamFilters } from './ExamResults';
import { submittedStatus } from './QuestionNav';
import type { ReviewFilter, ReviewGroups } from './examStatistics';
import { SavedRatingAnnouncement, WorkbenchFsrsBar } from './WorkbenchFsrsBar';
import { makeSrsOverrideKey } from './workbenchHelpers';

interface ReviewProps {
  state: StudySessionStateDto;
  groups: ReviewGroups;
  filter: ReviewFilter;
  busy: boolean;
  onResults: () => void;
}

export function ExamReviewBar({
  state, groups, filter, busy, onResults, navOpen, onToggleNav, onFilter, compact, children,
}: ReviewProps & {
  navOpen: boolean;
  onToggleNav: () => void;
  onFilter: (filter: ReviewFilter) => void;
  compact?: boolean;
  children: ReactNode;
}) {
  const { activeItem, session } = state;
  const current = groups.all.find(item => item.itemOrdinal === activeItem.itemOrdinal);
  const status = current && submittedStatus(current);
  return (
    <div className="workbench-subbar exam-review-bar" data-compact={compact || undefined}>
      <div className="flex items-center gap-1">
        <button type="button" className="ash-btn min-h-touch" data-variant="ghost" data-size="sm" disabled={busy} onClick={onResults}>
          <ArrowLeft size={16} aria-hidden="true" /> Kết quả
        </button>
        <button type="button" className="ash-btn min-h-touch tabular-nums" data-variant="ghost" data-size="sm" aria-expanded={navOpen}
          title="Ẩn/hiện danh sách câu hỏi" onClick={onToggleNav}>
          <PanelLeft size={16} aria-hidden="true" /> Câu {activeItem.itemOrdinal}/{session.totalItems}
        </button>
        <span role="heading" aria-level={2} tabIndex={-1} className="text-body font-semibold">
          <span className="sr-only">Xem lại câu {activeItem.itemOrdinal}. </span>
          {status === 'correct' ? 'Đúng' : status === 'wrong' ? 'Sai' : status === 'unanswered' ? 'Bỏ trống' : 'Xem lại'}
          {current?.isFlagged && ' · Cờ'}
        </span>
        <span className="question-meta text-label">{activeItem.moduleName} · {activeItem.externalId}</span>
      </div>
      <div className="flex items-center gap-1">
        <ExamInsights key={session.id} state={state} />
        {children}
      </div>
      {navOpen && <ExamFilters groups={groups} selected={filter} onSelect={onFilter} disabled={busy} compact={compact} />}
    </div>
  );
}

export function ExamReviewActions({
  state, groups, filter, busy, onResults, onJump, onRate, saving, overridingSrsKey, compactFsrs = false,
}: ReviewProps & {
  onJump: (ordinal: number) => void;
  onRate: (code: SrsRatingCode) => void;
  saving: boolean;
  overridingSrsKey?: string | null;
  compactFsrs?: boolean;
}) {
  const { activeItem } = state;
  const activeSrsKey = makeSrsOverrideKey(
    state.session.id,
    activeItem.sessionItemId,
    activeItem.srs?.lastLogId,
  );
  const isSavingCurrent =
    overridingSrsKey !== undefined
      ? Boolean(activeSrsKey && overridingSrsKey === activeSrsKey)
      : saving;
  const items = groups[filter];
  const index = items.findIndex(item => item.itemOrdinal === activeItem.itemOrdinal);
  const previous = items[index - 1];
  const next = items[index + 1];
  return (
    <footer className="workbench-action-bar study-dock">
      <SavedRatingAnnouncement itemKey={`${state.session.id}:${activeItem.sessionItemId}`} srs={activeItem.srs}
        isSaving={isSavingCurrent} compact={compactFsrs} />
      <div className="study-dock-inner">
        <div className="study-dock-lead">
          <WorkbenchFsrsBar isStrictExam={false} srs={activeItem.srs}
            isOverridingSrs={isSavingCurrent} compact={compactFsrs} onOverrideSrsRating={onRate} />
        </div>
        <div className="study-steps">
          <button type="button" aria-label="Câu trước" className="ash-btn study-step-prev min-h-touch" data-variant="ghost" disabled={busy || !previous}
            onClick={() => onJump(previous.itemOrdinal)}>
            <ChevronLeft size={16} aria-hidden="true" />
            <span className="study-step-prev-label">Trước</span>
          </button>
          <span role="status" className="num text-label">{index + 1}/{items.length} câu</span>
          {next ? (
            <button type="button" className="ash-btn study-step-next min-h-touch" data-variant="primary" disabled={busy}
              onClick={() => onJump(next.itemOrdinal)}>
              Câu tiếp theo <ChevronRight size={16} aria-hidden="true" />
            </button>
          ) : (
            <button type="button" className="ash-btn study-step-next min-h-touch" data-variant="secondary" disabled={busy} onClick={onResults}>
              Về kết quả
            </button>
          )}
        </div>
      </div>
    </footer>
  );
}
