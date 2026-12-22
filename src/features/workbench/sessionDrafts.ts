import type { StudySessionStateDto } from '../../lib/tauriApi';
import {
  getStoreGeneration,
  isStoreGenerationCurrent,
  runStoreWrite,
} from '../../lib/storeGeneration';

type Write = () => Promise<void>;
interface Queue {
  gen: number;
  tail: Promise<void>;
  failed: Map<string, Write>;
  reported: boolean;
}

// Các IPC chỉ tuần tự trong cùng phiên. Ghi mới thay thế lỗi của cùng trường.
const queues = new Map<string, Queue>();

export function writeDraft(
  id: string,
  field: string,
  write: Write,
  isStillValid?: () => boolean,
) {
  const gen = getStoreGeneration();
  const existing = queues.get(id);
  const queue: Queue = existing && existing.gen === gen ? existing : {
    gen, tail: Promise.resolve(), failed: new Map(), reported: false,
  };
  queues.set(id, queue);
  const stillLive = () =>
    queues.get(id) === queue &&
    isStoreGenerationCurrent(gen) &&
    (isStillValid ? isStillValid() : true);
  const result = queue.tail.then(() => {
    if (!stillLive()) return;
    return runStoreWrite(gen, write, stillLive).then(() => undefined);
  });
  const tail = result.then(() => {
    if (queues.get(id) === queue) queue.failed.delete(field);
  }, () => {
    if (stillLive()) {
      queue.failed.set(field, write);
      queue.reported = false;
    }
  }).then(() => {
    if (queue.tail === tail && !queue.failed.size && queues.get(id) === queue) queues.delete(id);
  });
  queue.tail = tail;
  return result;
}

export async function flushDrafts(id: string) {
  const queue = queues.get(id);
  if (!queue) return;
  if (!isStoreGenerationCurrent(queue.gen)) {
    queues.delete(id);
    return;
  }
  if (queue.reported) {
    for (const [field, write] of queue.failed) {
      void writeDraft(id, field, write).catch(() => {});
    }
  }
  let pending;
  do {
    pending = queue.tail;
    await pending;
  } while (pending !== queue.tail && queues.get(id) === queue && isStoreGenerationCurrent(queue.gen));
  if (queues.get(id) !== queue || !isStoreGenerationCurrent(queue.gen)) {
    if (queues.get(id) === queue) queues.delete(id);
    return;
  }
  if (queue.failed.size) {
    queue.reported = true;
    throw new Error('Chưa lưu được đáp án hoặc cờ. Hãy thử lại để lưu trước khi tiếp tục.');
  }
}

export function clearDrafts(id: string) {
  queues.delete(id);
}

export function clearAllDrafts() {
  queues.clear();
}

export function submissionSummary(state: StudySessionStateDto) {
  const { navItems, session } = state;
  if (navItems.length !== session.totalItems ||
      new Set(navItems.map(item => item.itemOrdinal)).size !== session.totalItems) {
    throw new Error('Không đủ dữ liệu để kiểm tra bài. Hãy thử lại.');
  }
  const answered = navItems.filter(item => {
    if (item.isUnanswered === true) return false;
    if (session.mode === 'tutor') return item.isSubmitted && item.isUnanswered === false;
    // Rust giữ draft khi chốt bước Exam, kể cả khi đã ẩn phương án của bước khóa.
    return item.draftOptionOrdinal != null || item.hasDraft ||
      (item.itemOrdinal === state.activeItem.itemOrdinal && state.activeItem.selectedOptionOrdinal != null);
  }).length;
  const flagged = navItems.filter(item => item.isFlagged).length;
  return 'Đã làm ' + answered + '/' + session.totalItems + ' · Bỏ trống ' +
    (session.totalItems - answered) + ' · Gắn cờ ' + flagged;
}
