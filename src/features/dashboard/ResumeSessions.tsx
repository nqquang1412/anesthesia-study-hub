import { ChevronDown, History } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ashApi, type ActiveSessionCard } from '../../lib/tauriApi';
import { formatIntVi } from './DashboardCharts';

function updatedTime(session: ActiveSessionCard) {
  const ms = Date.parse(session.updatedAtUtc);
  return Number.isFinite(ms) ? ms : -Infinity;
}

function recentSessions(sessions: ActiveSessionCard[]) {
  const seen = new Set<string>();
  return [...sessions]
    .sort((a, b) => updatedTime(b) - updatedTime(a))
    .filter(({ id }) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
}

function TutorTopic({ session }: { session: ActiveSessionCard }) {
  const [topic, setTopic] = useState('');
  useEffect(() => {
    let cancelled = false;
    // Chỉ đọc câu hiện tại của Gia sư, không truyền vị trí mới.
    // Với Thi thử, lệnh này có thể cập nhật đồng hồ hoặc tự nộp bài.
    async function loadTopic() {
      try {
        const { session: current, activeItem } = await ashApi.studyGetSessionState(session.id);
        if (!cancelled && current.id === session.id && activeItem.itemOrdinal === session.currentItemOrdinal) {
          setTopic(activeItem.moduleName);
        }
      } catch {
        // Vẫn cho tiếp tục từ dữ liệu Tổng quan nếu chưa đọc được chuyên đề.
      }
    }
    void loadTopic();
    return () => { cancelled = true; };
  }, [session.id, session.currentItemOrdinal]);

  return topic ? <p className="dash-session-topic text-xs">Chuyên đề câu {session.currentItemOrdinal}, {topic}</p> : null;
}

interface ResumeSessionsProps {
  sessions: ActiveSessionCard[];
  canReadTopic: boolean;
  onResume: (id: string) => void;
  embedded?: boolean;
}

export function ResumeSessions({
  sessions,
  canReadTopic,
  onResume,
  embedded = false,
}: ResumeSessionsProps) {
  const [expanded, setExpanded] = useState(false);
  const recent = recentSessions(sessions);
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
    const isPrimaryEmbedded = embedded && index === 0;
    // Hai phiên thật có thể trùng cả tên, tiến độ và phút cập nhật.
    const prefix = times.some((other, i) => i !== index && other === time)
      ? `Phiên ${index + 1}, `
      : '';
    const summaryParts = [
      title.startsWith(mode) ? `Đã làm ${progress}` : `${mode}, đã làm ${progress}`,
    ];
    if (session.remainingMs !== null) {
      summaryParts.push(`còn ${Math.ceil(session.remainingMs / 60000)} phút`);
    }
    if (!isPrimaryEmbedded) {
      summaryParts.push(updated);
    }
    const summaryText = summaryParts.join(', ');
    const showTopic = canReadTopic && session.mode === 'tutor' && !isPrimaryEmbedded;

    return (
      <div className="resumable-card" key={session.id}>
        <div className="today-item-copy">
          <p className="today-item-title line-clamp-2 text-sm font-semibold" title={title}>
            {prefix}{title}
          </p>
          {showTopic && (
            <TutorTopic key={`${session.updatedAtUtc}/${session.currentItemOrdinal}`} session={session} />
          )}
          <div className="today-session-meta-row">
            <p className="panel-sub today-meta text-sm">{summaryText}</p>
            {isPrimaryEmbedded && recent.length > 1 && (
              <button
                className="dash-more-sessions today-more-link min-h-touch md:min-h-0 text-sm"
                type="button"
                aria-expanded={expanded}
                aria-controls="dash-other-sessions"
                onClick={() => setExpanded(!expanded)}
              >
                <span>Và {formatIntVi(recent.length - 1)} phiên khác</span>
                <ChevronDown size={14} aria-hidden="true" />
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
          className="secondary-btn min-h-touch md:min-h-11"
          aria-label={`Tiếp tục: ${prefix}${title}, ${progress}, ${updated}`}
          onClick={() => onResume(session.id)}
        >
          Tiếp tục
        </button>
      </div>
    );
  };

  return (
    <div
      className={embedded ? 'dash-sessions today-sessions-embedded' : 'dash-sessions'}
      aria-label={embedded ? 'Phiên đang dở' : undefined}
      aria-labelledby={embedded ? undefined : 'dash-sessions-title'}
    >
      {!embedded && (
        <h2 id="dash-sessions-title" className="panel-title">
          <History size={17} aria-hidden="true" /> Tiếp tục học
        </h2>
      )}
      {renderSession(recent[0], 0)}
      {recent.length > 1 && (
        <>
          {!embedded && (
            <button
              className="dash-more-sessions ghost-btn min-h-touch md:min-h-8 text-xs"
              type="button"
              aria-expanded={expanded}
              aria-controls="dash-other-sessions"
              onClick={() => setExpanded(!expanded)}
            >
              <ChevronDown size={15} aria-hidden="true" />
              Và {formatIntVi(recent.length - 1)} phiên khác
            </button>
          )}
          <div id="dash-other-sessions" className="today-other-sessions" hidden={!expanded}>
            {expanded && recent.slice(1).map((session, index) => renderSession(session, index + 1))}
          </div>
        </>
      )}
    </div>
  );
}
