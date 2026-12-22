import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { CommandPalette } from './CommandPalette';
import { pageTitle } from './CrossBookSearch';
import type { LibraryBook } from '../lib/tauriApi';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../lib/tauriApi', () => ({ ashApi: {
  libraryListBooks: async () => [{ id:'a', title:'Giáo trình', authors:'', citationAliases:[], pageLabelOffset:15 }],
  qbankSearchFts: async () => [],
} }));

const hit = { bookId:'a', version:'v', pageIndex:20, pageLabel:null, parts:[{text:'<b>Tê tủy sống</b>',matched:true}] };
const status = {generation:'first',books:[{bookId:'a',pageCount:100,indexedPageCount:25,empty:0,errors:0}], missing:[]};
const opened = vi.fn();
const closed = vi.fn();
let host: HTMLDivElement;
let root: Root;
let input: HTMLInputElement;
const render = (isOpen = true) => root.render(<CommandPalette isOpen={isOpen} onClose={closed}
  onOpenPage={opened} onOpenQuestion={vi.fn()} onOpenBook={vi.fn()} onSelectSection={vi.fn()}
  theme="dark" serifReading={false} onToggleTheme={vi.fn()} onToggleSerif={vi.fn()} />);
const type = async (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input,value);
  input.dispatchEvent(new Event('input',{bubbles:true}));
});
const wait = async () => act(async () => { await vi.advanceTimersByTimeAsync(180); });
const button = (s:string) => host.querySelector<HTMLButtonElement>(s)!;
const press = async (k:string, code=0) => act(async () => {
  input.dispatchEvent(new KeyboardEvent('keydown',{key:k,keyCode:code,bubbles:true,cancelable:true}));
});
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT=true;
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.spyOn(window,'innerWidth','get').mockReturnValue(390);
  host=document.createElement('div');
  document.body.append(host);
  root=createRoot(host);
  vi.mocked(invoke).mockImplementation(async (cmd,args) => {
    const a=args as {requestId:number;target:typeof hit & {requestId:number}};
    if(cmd==='library_pdf_index_status') return status;
    if(cmd==='library_resolve_pdf_hit') return {...a.target,rects:[]};
    if(cmd==='library_search_pdf_pages') return {generation:'first',partial:true,requestId:a.requestId,replace:true,hits:[hit,{...hit,pageIndex:21}]};
    throw Error('Unexpected request');
  });
  await act(async()=>render());
  input=host.querySelector('input')!;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
it('chặn IME, dùng chỉ số trang vật lý và giữ nguyên văn bản an toàn', async () => {
  await act(async () => {input.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));});
  await type('te tuy song');
  await wait();
  expect(vi.mocked(invoke).mock.calls.some(c=>c[0]==='library_search_pdf_pages')).toBe(false);
  await act(async () => {input.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));});
  await wait();
  await act(async () => button('.cb-controls button:last-of-type').click());
  expect(host.querySelector('mark')?.textContent).toBe(hit.parts[0].text);
  expect(host.querySelector('mark b')).toBeNull();
  expect(host.textContent).toContain('Trang 6 · PDF 21');
  await press('Enter',229);
  expect(opened).not.toHaveBeenCalled();
  await press('ArrowDown');
  await press('Enter');
  expect(opened).toHaveBeenCalledWith('a',21,null,[]);
});
it('quay lại từ xem trước giữ cụm từ và danh sách, đóng xóa dữ liệu', async () => {
  await type('te tuy song');
  await wait();
  await act(async()=>button('.cb-hit').click());
  expect(host.querySelector('.cb-detail')).toBeTruthy();
  await act(async()=>{host.querySelector('dialog')!.dispatchEvent(new Event('cancel',{cancelable:true}));});
  expect(host.querySelector('.cb-detail')).toBeNull();
  expect(input.value).toBe('te tuy song');
  expect(closed).not.toHaveBeenCalled();
  await act(async()=>render(false));
  expect(host.querySelector('.cb-hit')).toBeNull();
  expect(pageTitle({...hit,pageLabel:'vii'})).toBe('Trang vii · PDF 21');
  expect(pageTitle(hit,{pageLabelOffset:30} as LibraryBook)).toBe('PDF trang 21');
});
it('bỏ phản hồi truy vấn cũ khi xóa ô tìm', async () => {
  let finish!: (v:unknown)=>void;
  vi.mocked(invoke).mockImplementation(async cmd=>cmd==='library_pdf_index_status' ? status : new Promise(resolve=>{finish=resolve;}));
  await type('te');
  await wait();
  await type('');
  await act(async()=>finish({generation:'first',requestId:1,hits:[hit],replace:true}));
  expect(host.querySelector('.cb-hit')).toBeNull();
});

it('rời giáo trình khi yêu cầu mở trang đang chờ không được chuyển màn hình muộn', async () => {
  await type('te tuy song');
  await wait();
  await act(async () => button('.cb-controls button:last-of-type').click());
  let finish!: () => void;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd !== 'library_resolve_pdf_hit') return status;
    const { target } = args as { target: object };
    return new Promise(resolve => { finish = () => resolve({ ...target, rects: [] }); });
  });
  await press('Enter');
  await act(async () => button('.cb-controls button:first-of-type').click());
  await act(async () => finish());
  expect(opened).not.toHaveBeenCalled();
  expect(button('.cb-hit').textContent).toContain('PDF 21 <b>');
});

it('bỏ phản hồi mở trang sai sách hoặc sai số trang dù cùng mã yêu cầu', async () => {
  await type('te tuy song');
  await wait();
  await act(async () => button('.cb-controls button:last-of-type').click());
  vi.mocked(invoke).mockImplementation(async (_, args) => ({
    ...(args as {target: object}).target, bookId: 'b', pageIndex: 2, rects: [],
  }));
  await press('Enter');
  expect(opened).not.toHaveBeenCalled();
});

it('ở bề rộng lẻ 1023.5px (innerWidth làm tròn 1024) chỉ hiện một khung và nút Về danh sách hoạt động', async () => {
  vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1024);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(width < 1024px)',
  }));
  await act(async () => { window.dispatchEvent(new Event('resize')); });

  await type('te tuy song');
  await wait();
  await act(async () => button('.cb-controls button:last-of-type').click());

  // Đang ở danh sách: không hiện khung xem trước song song.
  expect(host.querySelector('.cb-detail')).toBeNull();
  expect(host.querySelector('.cb-preview')).toBeNull();

  // Chọn một kết quả: chuyển sang khung xem trước đơn và nút "Về danh sách" hoạt động.
  await act(async () => button('.cb-hit').click());
  expect(host.querySelector('.cb-detail')).toBeTruthy();
  expect(host.querySelector('.cb-preview')).toBeTruthy();
  await act(async () => button('.cb-back').click());
  expect(host.querySelector('.cb-detail')).toBeNull();
  expect(host.querySelector('.cb-preview')).toBeNull();

  // Khi bề rộng đạt đúng 1024px: mở lại khung xem trước hai cột.
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  await act(async () => { window.dispatchEvent(new Event('resize')); });
  expect(host.querySelector('.cb-preview')).toBeTruthy();
  vi.unstubAllGlobals();
});
