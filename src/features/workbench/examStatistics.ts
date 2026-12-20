import type { StudySessionItemNavDto } from '../../lib/tauriApi';
import { submittedStatus } from './QuestionNav';

// Phần mở rộng chỉ đọc của navItems, chỉ có khi Thi thử đã nộp.
export interface ExamItem extends StudySessionItemNavDto {
  examTopic?: {
    moduleExternalId: string;
    moduleName: string;
    activeFocusMs: number | null;
  };
}

export function reviewGroups(items: readonly ExamItem[]) {
  const wrong = items.filter(item => submittedStatus(item) === 'wrong');
  const unanswered = items.filter(item => submittedStatus(item) === 'unanswered');
  const missed = items.filter(item => {
    const status = submittedStatus(item);
    return status === 'wrong' || status === 'unanswered';
  });
  return { all: items, missed, wrong, unanswered, flagged: items.filter(item => item.isFlagged) };
}

export type ReviewGroups = ReturnType<typeof reviewGroups>;
export type ReviewFilter = keyof ReviewGroups;

export interface TopicScore {
  id: string;
  name: string;
  total: number;
  correct: number;
  focusMs: number;
  timed: number;
}

function compareAccuracy(a: TopicScore, b: TopicScore) {
  // So sánh phân số gốc để xếp hạng và nhận diện đồng hạng trước khi làm tròn.
  return a.correct * b.total - b.correct * a.total;
}

export function weakestTopics(sorted: readonly TopicScore[]) {
  if (sorted.length < 2) return [];
  const weakest = sorted.filter(row => compareAccuracy(row, sorted[0]) === 0);
  // Mọi chuyên đề đồng hạng thì không có chuyên đề nào "yếu nhất".
  return weakest.length === sorted.length ? [] : weakest;
}

export function topicScores(items: readonly ExamItem[]) {
  const groups = new Map<string, TopicScore>();
  for (const item of items) {
    const topic = item.examTopic;
    const status = submittedStatus(item);
    // Không công bố tỷ lệ trên một phần chuyên đề nếu phiên thiếu dữ liệu.
    if (!topic || !status) return [];
    const { moduleExternalId: id, moduleName: name, activeFocusMs } = topic;
    const row = groups.get(id) ?? { id, name, total: 0, correct: 0, focusMs: 0, timed: 0 };
    row.total++;
    if (status === 'correct') row.correct++;
    if (activeFocusMs != null && activeFocusMs > 0) {
      row.focusMs += activeFocusMs;
      row.timed++;
    }
    groups.set(id, row);
  }
  return [...groups.values()].sort((a, b) =>
    compareAccuracy(a, b) || a.name.localeCompare(b.name, 'vi'));
}

export function seconds(ms: number) {
  return ms > 0 && ms < 100 ? 'dưới 0,1 giây' :
    (ms / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + ' giây';
}
