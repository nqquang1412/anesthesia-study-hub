import assert from 'node:assert/strict';

// Vai trò thật của các điều khiển mà harness tìm theo tên. Tên không có ở đây là nút thường.
export const radiogroups = {
  'Chọn giao diện': 'settings/SettingsView.tsx',
  'Nền khi dùng giao diện tối': 'settings/SettingsView.tsx',
  'Tác vụ đồng bộ và sao lưu': 'settings/SyncAndBackupPanel.tsx',
  'Số lượng câu': 'workbench/StudySetupPanel.tsx',
  'Cách chọn câu hỏi': 'workbench/StudySetupPanel.tsx',
  'Chế độ thẻ': 'flashcards/FlashcardsView.tsx',
  'Loại học liệu': 'resources/Resources.tsx',
};
const names = {
  radiogroup: Object.keys(radiogroups),
  radio: ['Sáng', 'Tối', 'Giấy ngà', 'Thuần tối', 'Sao lưu', 'Mẫu đề', 'Bộ lọc', 'Tất cả', 'Ôn tập (1)', 'Quản lý thẻ (1)'],
  tab: ['Chung', 'Đồng bộ & Sao lưu'],
};

export function checkRole(role, name) {
  const expected = Object.keys(names).find(key =>
    names[key].some(s => name instanceof RegExp ? name.test(s) : name === s)) ?? 'button';
  assert.equal(role, expected, 'Sai role của ' + name);
}
