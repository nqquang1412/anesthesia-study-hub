// @vitest-environment node
import { invoke } from '@tauri-apps/api/core';
import { expect, it, vi } from 'vitest';
import { quickGet, quickList, quickSource } from './model';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

it('chỉ gửi khóa của gói, không chuyển đường dẫn, băm hoặc số trang từ bên gọi', async () => {
  const key = { itemId: 'quick-flow', revisionId: 'rev' };
  const input = { ...key, path: 'qa.pdf', fileSha256: 'qa', pageIndex: 5 };
  vi.mocked(invoke).mockResolvedValueOnce({ items: [], skipped: 0 });
  expect(await quickList()).toEqual({ items: [], skipped: 0 });
  await quickGet(input);
  await quickSource(input, 'a1');
  expect(vi.mocked(invoke).mock.calls).toEqual([
    ['quick_list'],
    ['quick_get', key],
    ['quick_source', { ...key, anchorId: 'a1' }],
  ]);
});
