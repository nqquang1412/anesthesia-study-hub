import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { Studio } from './Studio';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../../lib/tauriApi', () => ({ ashApi: { practiceGetSession: async () => null } }));
vi.mock('./ImageReview', () => ({ ImageReview: () => null }));

let host: HTMLElement;
let root: Root;
const click = async (label: string) => act(async () => {
  const button = [...host.querySelectorAll('button')].find(b => b.textContent === label);
  expect(button?.disabled).toBe(false);
  button!.click();
});

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.clearAllMocks();
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === 'studio_card_action') return null;
    if (cmd === 'studio_cram') return { items: [], removed: 0, added: 0 };
    const { filter } = args as { filter: { offset: number } };
    const ids = filter.offset ? ['b', 'c'] : ['a', 'a', 'b', ''];
    return { total: 51, topics: {}, lessons: {}, samples: 5, asOf: 100,
      rows: ids.map(id => ({ id, title: id, topic: 'A', reasons: [] })) };
  });
  await act(async () => root.render(<Studio resume={vi.fn()} />));
  host.querySelector('dialog')!.showModal = vi.fn();
  await click('Điểm yếu');
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it('chọn trang loại trùng, giữ mục ngoài trang và chỉ gửi mỗi ID một lần', async () => {
  expect(host.querySelectorAll('.studio-list article')).toHaveLength(2);
  await click('Chọn cả trang');
  await click('Sau');
  await click('Chọn cả trang');
  expect(host.textContent).toContain('Đã chọn 3');
  await click('Bỏ chọn trang');
  expect(host.textContent).toContain('Đã chọn 1');
  await click('Trước');
  await click('Chọn cả trang');
  await click('Ôn cấp tốc');
  expect(invoke).toHaveBeenCalledWith('studio_cram', expect.objectContaining({ ids: ['a', 'b'] }));
});

it('xóa lựa chọn khi đổi bộ lọc hoặc loại học liệu', async () => {
  await click('Chọn cả trang');
  await click('Hay sai');
  expect(host.textContent).toContain('Đã chọn 0');
  await click('Chọn cả trang');
  await click('Thẻ');
  expect(host.textContent).toContain('Đã chọn 0');
});
