import { Check, Circle, CircleDot, Flag, Lock, Minus, Pencil, X } from 'lucide-react';
import type { StudySessionItemNavDto, StudySessionStateDto } from '../../lib/tauriApi';
import './questionNav.css';

const indicators = {
  pending: { label: 'Chưa trả lời', Icon: Minus },
  draft: { label: 'Đang nháp', Icon: Pencil },
  answered: { label: 'Đã trả lời', Icon: CircleDot },
  correct: { label: 'Đúng', Icon: Check },
  wrong: { label: 'Sai', Icon: X },
  unanswered: { label: 'Bỏ trống', Icon: Circle },
  locked: { label: 'Đã khóa', Icon: Lock },
};

export function submittedStatus(item: StudySessionItemNavDto) {
  // Câu bỏ trống cũng có thể mang isCorrect = false.
  if (item.isUnanswered || (item.isUnanswered === null && item.isCorrect === null)) return 'unanswered';
  if (item.isCorrect !== null) return item.isCorrect ? 'correct' : 'wrong';
  return null;
}

function questionStatus(item: StudySessionItemNavDto, showResult: boolean, hasSelection: boolean) {
  if (item.isLocked) return 'locked';
  const result = showResult && submittedStatus(item);
  if (result) return result;
  if (item.isSubmitted) return 'answered';
  if (hasSelection || item.hasDraft || item.draftOptionOrdinal !== null) return 'draft';
  return 'pending';
}

// Chỉ cuộn khi mở danh sách hoặc đổi câu, giữ nguyên tiêu điểm bàn phím.
function revealCurrent(button: HTMLButtonElement | null) {
  button?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

interface QuestionNavProps {
  state: StudySessionStateDto;
  items?: readonly StudySessionItemNavDto[];
  overview?: boolean;
  isStrictExam: boolean;
  selectedOptionOrdinal: number | null;
  disabled: boolean;
  onJump: (ordinal: number) => void;
}

export function QuestionNav({
  state: { session, navItems, activeItem }, isStrictExam, selectedOptionOrdinal, disabled, onJump,
  items = navItems, overview = false,
}: QuestionNavProps) {
  return (
    <nav className="q-nav-rail" aria-label="Danh sách câu hỏi">
      {items.map(item => {
        const current = !overview && item.itemOrdinal === activeItem.itemOrdinal;
        const showResult = !isStrictExam && (session.status === 'submitted' ||
          (session.mode === 'tutor' && item.isSubmitted));
        const status = questionStatus(item, showResult, current && selectedOptionOrdinal !== null);
        const { Icon, label } = indicators[status];
        const description = status === 'draft' && session.mode === 'exam' ? 'Đã trả lời (nháp)' : label;
        const name = `Câu ${item.itemOrdinal}: ${description}${item.isFlagged ? ', Đã gắn cờ' : ''}`;
        return (
          <button
            key={item.sessionItemId}
            ref={current ? revealCurrent : undefined}
            type="button"
            disabled={disabled}
            aria-label={name}
            aria-description={item.isLocked ? 'Xem điều kiện mở khóa' : undefined}
            aria-current={current ? 'step' : undefined}
            title={name}
            onClick={() => onJump(item.itemOrdinal)}
            className={`q-nav-item${overview ? ' min-h-touch' : ''} is-${status}${item.isFlagged ? ' is-flagged' : ''}`}
          >
            <span>{item.itemOrdinal}</span>
            <span className="q-nav-marks" aria-hidden="true">
              <Icon size={14} strokeWidth={2.75} />
              {item.isFlagged && <Flag size={14} fill="currentColor" className="q-nav-flag" />}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
