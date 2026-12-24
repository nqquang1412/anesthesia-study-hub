import { invoke } from '@tauri-apps/api/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsView } from './SettingsView';
import { beginStoreRestore } from '../../lib/storeGeneration';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const read = vi.fn<() => Promise<unknown>>();
const write = vi.fn<() => Promise<unknown>>();
const stats = vi.fn<() => Promise<unknown>>();
const info = { status: 'available', questionCount: 1234, sha256: 'a'.repeat(64) };
const receipt = {
  runId: 'test', releaseId: 1, catalogId: 'test', catalogVersion: 1, replay: false,
  newCount: 1234, changedCount: 0, unchangedCount: 0, svgAssetCount: 0, srsCardsReset: 0,
};
let platform: 'windows' | 'android';
let container: HTMLDivElement;
let root: Root;
const mount = (key = 0) => act(async () => root.render(<SettingsView key={key} initialTab="content" />));
const button = (label: string) => Array.from(container.querySelectorAll('button')).find(b => b.textContent === label);
const load = () => button('Nạp 1.234 câu');
const status = () => container.querySelector('#settings-import-status')!;
const click = (label: string) => act(async () => button(label)!.click());

beforeEach(() => {
  platform = 'windows';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  read.mockReset().mockResolvedValue(info);
  write.mockReset().mockResolvedValue(receipt);
  stats.mockReset().mockResolvedValue({ ...info, moduleCount: 0, caseCount: 0, svgAssetCount: 0 });
  vi.mocked(invoke).mockReset().mockImplementation(async <T,>(cmd: string) => {
    switch (cmd) {
      case 'spike_get_runtime_info': return { platform } as T;
      case 'spike_get_pdf_metrics': return { tile_cache_bytes: 0, tile_cache_entries: 0 } as T;
      case 'library_list_books': case 'backup_list_verified': return [] as T;
      case 'qbank_get_stats': return await stats() as T;
      case 'gmhs_builtin_qbank_info': return await read() as T;
      case 'gmhs_import_builtin_qbank': return await write() as T;
      case 'qbank_pick_and_import_gmhs_zip_android': throw 'Người dùng đã hủy chọn tệp ZIP';
      case 'qbank_pick_gmhs_zip_windows': return 'test.zip' as T;
      case 'qbank_import_gmhs_zip': return receipt as T;
      default: return null as T;
    }
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('Gói đi kèm trong Cài đặt → Bộ câu hỏi', () => {
  it.each([true, false])('#211: chờ khôi phục trước khi nạp gói đi kèm, đổi kho = %s', async changed => {
    await mount();
    const guard = await beginStoreRestore();
    await click('Nạp 1.234 câu');
    const callsWhileHeld = write.mock.calls.length;
    await act(async () => { if (changed) guard.commit(); else guard.abort(); });
    expect(callsWhileHeld).toBe(0);
    expect(write).toHaveBeenCalledTimes(changed ? 0 : 1);
    expect(container.textContent).toContain(changed ? 'Kho dữ liệu đã thay đổi' : 'Đã nạp 1.234 câu');
  });

  it('chỉ kiểm tra khi mở Bộ câu hỏi; bản thường giữ nguyên luồng tệp', async () => {
    await act(async () => root.render(<SettingsView />));
    expect(read).not.toHaveBeenCalled();
    expect(container.querySelector('#settings-tab-content')?.textContent).toBe('Bộ câu hỏi');
    read.mockResolvedValueOnce({ status: 'unavailable', questionCount: 0, sha256: null });
    await click('Bộ câu hỏi');
    expect(container.textContent).not.toContain('đi kèm');
    expect(button('Chọn tệp .zip')!.disabled).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it.each(['installed', 'conflict'])('không cho nạp đè khi %s', async (state) => {
    read.mockResolvedValue({ ...info, status: state });
    await mount();
    expect(container.textContent).toContain(state === 'installed' ? 'Đã có trên máy' : 'phiên bản khác');
    expect(load()).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  });

  it('từ chối lỗi xác minh, sai mã băm, số câu và trạng thái; làm mới chỉ đọc', async () => {
    read.mockRejectedValueOnce('builtin_invalid')
      .mockResolvedValueOnce({ ...info, sha256: null })
      .mockResolvedValueOnce({ ...info, questionCount: -1 })
      .mockResolvedValueOnce({ ...info, status: 'bad' });
    await mount();
    for (let i = 0; i < 4; i++) {
      expect(container.textContent).toContain('Chưa xác minh');
      expect(load()).toBeUndefined();
      await click('Làm mới');
    }
    expect(load()!.disabled).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it('bỏ phản hồi đọc cũ sau khi đã làm mới', async () => {
    let resolve!: (result: unknown) => void;
    read.mockImplementationOnce(() => new Promise(r => { resolve = r; }))
      .mockResolvedValueOnce({ ...info, status: 'conflict' });
    await mount();
    await click('Làm mới');
    await act(async () => resolve(info));
    expect(container.textContent).toContain('phiên bản khác');
    expect(load()).toBeUndefined();
  });

  it('giữ tệp đã chọn, chặn bấm kép, không mất kết quả khi đọc thống kê lỗi', async () => {
    read.mockResolvedValueOnce(info).mockResolvedValue({ ...info, status: 'installed' });
    stats.mockResolvedValueOnce({ questionCount: 0 }).mockRejectedValueOnce('test');
    await mount();
    await click('Chọn tệp .zip');
    expect(write).not.toHaveBeenCalled();
    const trigger = load()!;
    trigger.focus();
    await act(async () => { trigger.click(); trigger.click(); button('Nhập gói')!.click(); });
    expect(document.activeElement).toBe(status());
    expect(status().textContent).toContain('Đã nạp 1.234 câu');
    expect(container.querySelector('input')?.value).toBe('test.zip');
    expect(container.textContent).toContain('Chưa tải được thống kê');
    expect(container.textContent).not.toContain('Chưa nhập bộ câu hỏi');
    expect(load()).toBeUndefined();
    await click('Làm mới');
    expect(container.textContent).not.toContain('Chưa tải được thống kê');
    expect(container.querySelector('.settings-stat-num')?.textContent).toBe('1.234');
    expect(write).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('gmhs_builtin_qbank_info');
    expect(invoke).toHaveBeenCalledWith('gmhs_import_builtin_qbank');
    expect(invoke).not.toHaveBeenCalledWith('qbank_import_gmhs_zip', expect.anything());
  });

  it('hủy SAF không ghi; theo dõi cùng lượt qua đổi tab và mở lại màn hình', async () => {
    platform = 'android';
    let resolve!: (result: unknown) => void;
    write.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    await mount();
    await click('Chọn bộ câu hỏi (.zip)');
    expect(status().textContent).toContain('Đã hủy chọn tệp.');
    expect(write).not.toHaveBeenCalled();
    await click('Nạp 1.234 câu');
    expect(button('Chọn bộ câu hỏi (.zip)')!.disabled).toBe(true);
    await click('Đồng bộ & Sao lưu');
    expect(container.querySelector('[data-testid="sync-and-backup-panel"]')).toBeNull();
    await mount(1);
    expect(load()!.disabled).toBe(true);
    expect(button('Làm mới')!.disabled).toBe(true);
    await click('Nạp 1.234 câu');
    await click('Chung');
    button('Chung')!.focus();
    read.mockResolvedValue({ ...info, status: 'installed' });
    await act(async () => resolve(receipt));
    expect(document.activeElement).toBe(button('Chung'));
    expect(container.querySelector('#settings-panel-content')).toBeNull();
    await click('Bộ câu hỏi');
    expect(status().textContent).toContain('Đã nạp 1.234 câu');
    expect(write).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['builtin_installed', 'đã có trên máy', 'installed'],
    ['builtin_conflict', 'phiên bản khác', 'conflict'],
    ['builtin_invalid', 'không hợp lệ', 'unavailable'],
    ['builtin_unavailable', 'không có', 'unavailable'],
    ['private/path/test.zip', 'Không nạp được', 'available'],
  ])('xử lý thay đổi sau khi mở: %s', async (error, expected, next) => {
    read.mockResolvedValueOnce(info).mockResolvedValue({ ...info, status: next });
    write.mockRejectedValueOnce(error);
    await mount();
    await click('Nạp 1.234 câu');
    expect(status().textContent).toContain(expected);
    expect(container.textContent).not.toContain(error);
    expect(Boolean(load())).toBe(next === 'available');
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('cập nhật trạng thái sau khi nhập thủ công', async () => {
    read.mockResolvedValueOnce(info).mockResolvedValue({ ...info, status: 'installed' });
    await mount();
    await click('Chọn tệp .zip');
    await click('Nhập gói');
    expect(load()).toBeUndefined();
    expect(status().textContent).toContain('Đã nhập test v1');
    expect(write).not.toHaveBeenCalled();
  });
});
