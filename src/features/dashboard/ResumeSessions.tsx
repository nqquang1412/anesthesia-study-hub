import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getStoreGeneration, isStoreGenerationCurrent, runStoreWrite } from '../../lib/storeGeneration';
import { ashApi, type ActiveSessionCard } from '../../lib/tauriApi';
import { formatIntVi } from './DashboardCharts';
import {
  EXAM_LOCK_NOTE_ID,
  EXAM_LOCK_TITLE,
  formatRemainingMinutesVi,
  isActiveExamSession,
} from './dashboardHelpers';

function updatedTime(session: ActiveSessionCard) {
  const ms = Date.parse(session.updatedAtUtc);
  return Number.isFinite(ms) ? ms : -Infinity;
}

export function compareSessionsByUpdatedDesc(a: ActiveSessionCard, b: ActiveSessionCard): number {
  const timeA = updatedTime(a);
  const timeB = updatedTime(b);
  return timeA < timeB ? 1 : timeA > timeB ? -1 : 0;
}

export function recentSessions(sessions: ActiveSessionCard[], examLocked: boolean) {
  const seen = new Set<string>();
  const deduped = [...sessions]
    .sort(compareSessionsByUpdatedDesc)
    .filter(({ id }) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  if (!examLocked) {
    return deduped;
  }
  return deduped.sort((a, b) => Number(isActiveExamSession(b)) - Number(isActiveExamSession(a)));
}

function TutorTopic({ session }: { session: ActiveSessionCard }) {
  const [topic, setTopic] = useState('');
  useEffect(() => {
    let cancelled = false;
    const gen = getStoreGeneration();
    // Chỉ đọc câu hiện tại của Gia sư, không truyền vị trí mới; vẫn đi qua cổng thế hệ
    // để lời gọi từ kho cũ không ghi vào kho mới và không hiển thị kết quả trễ.
    async function loadTopic() {
      try {
        const res = await runStoreWrite(
          gen,
          () => ashApi.studyGetSessionState(session.id),
          () => !cancelled,
        );
        if (!res.executed || cancelled || !isStoreGenerationCurrent(gen)) {
          return;
        }
        const { session: current, activeItem } = res.value;
        if (current.id === session.id && activeItem.itemOrdinal === session.currentItemOrdinal) {
          setTopic(activeItem.moduleName);
        }
      } catch {
        // Vẫn cho tiếp tục từ dữ liệu Hôm nay nếu chưa đọc được chuyên đề.
      }
    }
    void loadTopic();
    return () => { cancelled = true; };
  }, [session.id, session.currentItemOrdinal]);

  return topic ? <p className="dash-session-topic text-label">Chuyên đề câu {session.currentItemOrdinal}, {topic}</p> : null;
}

interface ResumeSessionsProps {
  sessions: ActiveSessionCard[];
  canReadTopic: boolean;
  examLocked?: boolean;
  onResume: (id: string) => void;
}

export function ResumeSessions({
  sessions,
  canReadTopic,
  examLocked = false,
  onResume,
}: ResumeSessionsProps) {
  const [expanded, setExpanded] = useState(false);
  const recent = recentSessions(sessions, examLocked);
  if (!recent.length) return null;

  const times = recent.map((session) => {
    const ms = updatedTime(session);
    return Number.isFinite(ms)
      ? new Date(ms).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
      : null;
  });

  const renderSession = (session: ActiveSessionCard, index: number) => {
    const time = times[index];
    const mode = session.mode === 'exam' ? 'Thi thử' : 'Gia sư';
    const title = session.title || mode;
    const progress = `${formatIntVi(session.answeredCount)}/${formatIntVi(session.totalItems)} câu`;
    const updated = time ? `cập nhật ${time}` : 'chưa rõ thời điểm cập nhật';
    const isPrimary = index === 0;
    const rowLocked = examLocked && !isActiveExamSession(session);
    // Hai phiên thật có thể trùng cả tên, tiến độ và phút cập nhật.
    const prefix = times.some((other, i) => i !== index && other === time)
      ? `Phiên ${index + 1}, `
      : '';
    const summaryParts = [
      title.startsWith(mode) ? `Đã làm ${progress}` : `${mode}, đã làm ${progress}`,
    ];
    if (session.remainingMs !== null) {
      summaryParts.push(formatRemainingMinutesVi(session.remainingMs));
    }
    if (!isPrimary) {
      summaryParts.push(updated);
    }
    const summaryText = summaryParts.join(', ');
    const showTopic = canReadTopic && session.mode === 'tutor' && !isPrimary;

    return (
      <div className="resumable-card" key={session.id}>
        <div className="today-item-copy">
          <p className="today-item-title line-clamp-2 text-body font-semibold" title={title}>
            {prefix}{title}
          </p>
          {showTopic && (
            <TutorTopic key={`${session.updatedAtUtc}/${session.currentItemOrdinal}`} session={session} />
          )}
          <div className="today-session-meta-row">
            <p className="panel-sub today-meta text-label">{summaryText}</p>
            {isPrimary && recent.length > 1 && (
              <button
                className="dash-more-sessions today-more-link min-h-touch md:min-h-0 text-label"
                type="button"
                aria-expanded={expanded}
                aria-controls={expanded ? 'dash-other-sessions' : undefined}
                onClick={() => setExpanded(!expanded)}
              >
                <span>Và {formatIntVi(recent.length - 1)} phiên khác</span>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
            )}
          </div>
          {session.totalItems > 0 && (
            <progress
              className="today-progress"
              aria-label="Số câu đã trả lời"
              value={session.answeredCount}
              max={session.totalItems}
            />
          )}
        </div>
        <button
          type="button"
          className="ash-btn min-h-touch"
          data-variant="secondary"
          disabled={rowLocked}
          aria-describedby={rowLocked ? EXAM_LOCK_NOTE_ID : undefined}
          title={rowLocked ? EXAM_LOCK_TITLE : undefined}
          aria-label={`Tiếp tục: ${prefix}${title}, ${progress}, ${updated}`}
          onClick={() => onResume(session.id)}
        >
          Tiếp tục
        </button>
      </div>
    );
  };

  return (
    <div className="dash-sessions today-sessions-embedded" aria-label="Phiên đang dở">
      {renderSession(recent[0], 0)}
      {recent.length > 1 && expanded && (
        <div id="dash-other-sessions" className="today-other-sessions">
          {recent.slice(1).map((session, index) => renderSession(session, index + 1))}
        </div>
      )}
    </div>
  );
}
