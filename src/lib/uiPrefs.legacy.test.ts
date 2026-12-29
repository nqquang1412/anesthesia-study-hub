import { afterEach, expect, it, vi } from 'vitest';
import { loadCustomStudyPresets, saveCustomStudyPresets, type StudyPreset } from './customStudyPresets';
import { exportLegacyPrefs } from './uiPrefs';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke }));
vi.mock('@tauri-apps/api/webview', () => ({ getCurrentWebview: () => ({ label: 'legacy-prefs' }) }));

// Bất kỳ import giá trị nào đến các mô-đun này trong cửa sổ di trú đều làm kiểm thử thất bại.
vi.mock('./layout', () => { throw Error('Đã nạp layout từ lib'); });
vi.mock('../app/layout', () => { throw Error('Đã nạp layout'); });
vi.mock('../features/library/pdfReadingTone', () => { throw Error('Đã nạp giao diện đọc PDF'); });
vi.mock('../features/workbench/studyPresets', () => { throw Error('Đã nạp danh mục mẫu học'); });

const v1 = 'ash.study.customPresets.v1';
const v2 = 'ash.study.customPresets.v2';
const basic: StudyPreset = {
  id: 'p1', category: 'custom', name: 'Mẫu riêng', subtitle: '', mode: 'tutor', pool: 'all',
  moduleExternalIds: [], difficulties: [], questionLimit: null, examMinutes: 15,
  keepCaseOrder: true, shuffle: false,
};

afterEach(() => {
  vi.restoreAllMocks();
  invoke.mockClear();
  localStorage.clear();
  history.replaceState(null, '', '/');
});

it('legacy-prefs đọc hai phiên bản mẫu và màu PDF mà không nạp các màn hình', async () => {
  history.replaceState(null, '', '/index.html?ashLegacyPrefsExport=1');
  const mastered: StudyPreset = { ...basic, id: 'p2', pool: 'mastered' };
  const byLesson = { ...basic, id: 'p3', lessonExternalIds: ['L1'] };
  expect(saveCustomStudyPresets([basic, mastered, byLesson])).toBe(true);
  expect(JSON.parse(localStorage.getItem(v1)!)).toEqual([basic]);
  expect(JSON.parse(localStorage.getItem(v2)!)).toEqual([mastered, byLesson]);
  localStorage.setItem('ash-pdf-reading-tone', 'night');
  await import('../main');
  expect(invoke.mock.calls).toEqual([['ui_prefs_set', {
    patch: { webview2LegacyMigration: 'done', pdfReadingTone: 'night', customStudyPresets: [mastered, byLesson, basic] },
    sequence: expect.any(Number),
  }]]);
});

it('ưu tiên mẫu v1 khi trùng ID với v2 và chỉ bỏ qua khóa có JSON hỏng', () => {
  const other = { ...basic, id: 'p2', lessonExternalIds: ['L1'] };
  localStorage.setItem(v2, JSON.stringify([{ ...basic, pool: 'mastered' }, other]));
  localStorage.setItem(v1, JSON.stringify([basic]));
  expect(loadCustomStudyPresets()).toEqual([basic, other]);
  localStorage.setItem(v1, '{');
  expect(loadCustomStudyPresets(true)).toEqual([{ ...basic, pool: 'mastered' }, other]);
});

it('khi bị chặn đọc mẫu, phiên thường trả danh sách trống còn di trú báo lỗi và bỏ dữ liệu dở dang', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(key => {
    if (key === v2) throw Error('blocked');
    return key === 'ash-pdf-reading-tone' ? 'sepia' : null;
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error('blocked'); });
  expect(loadCustomStudyPresets()).toEqual([]);
  expect(saveCustomStudyPresets([basic])).toBe(false);
  await exportLegacyPrefs();
  expect(invoke.mock.calls).toEqual([['ui_prefs_set', {
    patch: { webview2LegacyMigration: 'failed' }, sequence: expect.any(Number),
  }]]);
});
