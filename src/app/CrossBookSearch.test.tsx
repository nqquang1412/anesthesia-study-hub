import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { CommandPalette } from './CommandPalette';
import { buildCrossBookClozeSeed, pageTitle } from './CrossBookSearch';
import type { LibraryBook } from '../lib/tauriApi';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));
vi.mock('../lib/tauriApi', () => ({ ashApi: {
  libraryListBooks: async () => [{ id:'a', title:'Giáo trình', authors:'', citationAliases:[], pageLabelOffset:15 }],
  qbankSearchFts: async () => [],
  flashcardListDecks: async () => [{
    id: 'deck-default', name: 'Bộ thẻ mặc định', description: null, colorToken: 'teal',
    sortOrder: 0, isDefault: true, cardCount: 0, createdMs: 0, updatedMs: 0,
  }],
  flashcardCreateCard: vi.fn(),
} }));

const hit = { bookId:'a', version:'v', pageIndex:20, pageLabel:null, parts:[{text:'<b>Tê tủy sống</b>',matched:true}] };
const status = {generation:'first',books:[{bookId:'a',pageCount:100,indexedPageCount:25,empty:0,errors:0}], missing:[]};
const opened = vi.fn();
const closed = vi.fn();
let host: HTMLDivElement;
let root: Root;
let input: HTMLInputElement;
const render = (isOpen = true, strictExam = false) => root.render(
  <CommandPalette isOpen={isOpen} onClose={closed} strictExam={strictExam}
    onOpenPage={opened} onOpenQuestion={vi.fn()} onOpenBook={vi.fn()} onSelectSection={vi.fn()}
    theme="dark" serifReading={false} onToggleTheme={vi.fn()} onToggleSerif={vi.fn()} />,
);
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
it('chế độ thường gộp trang sách và kết quả khác vào một danh sách cuộn (#271)', async () => {
  await type('te tuy song');
  await wait();
  const list = host.querySelector('.cmd-list')!;
  expect(list.contains(host.querySelector('#cb-results'))).toBe(true);
  expect(list.contains(host.querySelector('#cmd-results'))).toBe(true);
  const body = host.querySelector('.cb-body');
  await act(async () => button('.cb-controls button:last-of-type').click());
  expect(host.querySelector('.cmd-list')).toBeNull();
  // Giữ nguyên phần tử để hàng vừa bấm không mất tiêu điểm.
  expect(host.querySelector('.cmd-books .cb-body')).toBe(body);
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

it('RM-16d3 · CrossBookSearch dùng .ash-seg-group/.ash-seg, .ash-btn và tối đa 1 nút primary', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as { requestId: number; target: typeof hit & { requestId: number } };
    if (cmd === 'library_pdf_index_status') return status;
    if (cmd === 'library_resolve_pdf_hit') return { ...a.target, rects: [] };
    if (cmd === 'library_search_pdf_pages') {
      return { generation: 'first', partial: false, requestId: a.requestId, replace: true, hits: [hit], nextCursor: { offset: 1 } };
    }
    throw Error('Unexpected request');
  });

  await type('te tuy song');
  await wait();
  await act(async () => button('.cb-controls button:last-of-type').click());

  const scopeGroup = host.querySelector('.cb-controls .ash-seg-group.cb-scope-group');
  expect(scopeGroup).not.toBeNull();
  const segBtns = [...scopeGroup!.querySelectorAll<HTMLButtonElement>('button.ash-seg')];
  expect(segBtns).toHaveLength(2);
  expect(segBtns.map(b => b.getAttribute('aria-checked'))).toEqual(['false', 'true']);

  const refreshBtn = host.querySelector<HTMLButtonElement>('.cb-status button[aria-label="Làm mới"]')!;
  expect(refreshBtn.classList.contains('ash-btn')).toBe(true);
  expect(refreshBtn.dataset.size).toBe('icon');

  const moreBtn = host.querySelector<HTMLButtonElement>('.cb-more')!;
  expect(moreBtn.classList.contains('ash-btn')).toBe(true);
  expect(moreBtn.dataset.variant).toBe('secondary');
  // #cb-results (role="listbox") chỉ chứa role="option", nút Xem thêm nằm ngoài listbox (WCAG 1.3.1).
  const listbox = host.querySelector('#cb-results[role="listbox"]')!;
  expect(listbox.contains(moreBtn)).toBe(false);
  expect([...listbox.children].every(el => el.getAttribute('role') === 'option')).toBe(true);

  // Mở khung xem trước để kiểm tra .cb-back, .cb-page focusable (WCAG 2.1.1) và nút primary duy nhất "Mở trang".
  await act(async () => button('.cb-hit').click());
  const backBtn = host.querySelector<HTMLButtonElement>('.cb-back')!;
  const openBtn = host.querySelector<HTMLButtonElement>('.cb-open-btn')!;
  expect(host.querySelector('.cb-page')?.getAttribute('tabindex')).toBe('0');
  expect(backBtn.classList.contains('ash-btn')).toBe(true);
  expect(backBtn.dataset.size).toBe('icon');
  expect(openBtn.classList.contains('ash-btn')).toBe(true);
  expect(openBtn.dataset.variant).toBe('primary');

  // Tối đa 1 nút primary trong dialog và 0 lớp nút cũ / disabled:opacity-* / md:min-h-*.
  expect(host.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(1);
  for (const el of host.querySelectorAll<HTMLElement>('button, select, input')) {
    const cls = el.getAttribute('class') ?? '';
    expect(cls).not.toMatch(/\b(?:primary|secondary|ghost|icon|segmented)-btn\b|disabled:opacity-|md:min-h-/);
  }
});

it('RM-16d3 · nút Thử lại trong thanh trạng thái CrossBookSearch dùng .ash-btn (không lớp cũ/disabled:opacity)', async () => {
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as { requestId: number };
    if (cmd === 'library_pdf_index_status') {
      return { generation: 'err', books: [{ bookId: 'a', pageCount: 100, indexedPageCount: 25, empty: 0, errors: 2 }], missing: ['a'], blocked: [] };
    }
    if (cmd === 'library_search_pdf_pages') {
      return { generation: 'err', partial: true, requestId: a.requestId, replace: true, hits: [], nextCursor: null };
    }
    if (cmd === 'library_retry_pdf_index') return null;
    throw Error('Unexpected request');
  });

  await act(async () => render(false));
  await act(async () => render(true));
  input = host.querySelector('input')!;
  await type('propofol');
  await wait();
  await act(async () => button('.cb-controls button:last-of-type').click());

  const retryBtn = host.querySelector<HTMLButtonElement>('.cb-status button')!;
  expect(retryBtn).not.toBeNull();
  expect(retryBtn.textContent?.trim()).toBe('Thử lại');
  expect(retryBtn.classList.contains('ash-btn')).toBe(true);
  expect(retryBtn.dataset.variant).toBe('secondary');
  expect(retryBtn.dataset.size).toBe('sm');
  expect(retryBtn.className).not.toMatch(/\b(?:primary|secondary|ghost|icon|segmented)-btn\b|disabled:opacity-|md:min-h-/);
});

it('#534 · buildCrossBookClozeSeed và Tạo thẻ Cloze trong Preview hạ Mở trang về secondary và đóng trước khi đóng Palette', async () => {
  expect(buildCrossBookClozeSeed({ ...hit, parts: [{ text: '   ', matched: false }] })).toBeNull();
  const seed = buildCrossBookClozeSeed(hit, { id: 'a', title: 'Miller', authors: '', citationAliases: [], pageLabelOffset: 15 } as unknown as LibraryBook);
  expect(seed?.sourceKind).toBe('manual');
  expect(seed?.allowBasicToggle).toBe(true);
  expect(seed?.extraNote).toContain('non-CDS');
  expect(seed?.extraNote).toContain('Miller');

  await type('te tuy song');
  await wait();
  await act(async () => button('.cb-hit').click());
  const createBtn = host.querySelector<HTMLButtonElement>('[data-testid="cb-create-cloze-btn"]')!;
  const openBtn = host.querySelector<HTMLButtonElement>('.cb-open-btn')!;
  expect(createBtn).not.toBeNull();
  expect(createBtn.dataset.variant).toBe('secondary');
  expect(openBtn.dataset.variant).toBe('primary');

  await act(async () => createBtn.click());
  expect(createBtn.getAttribute('aria-expanded')).toBe('true');
  expect(host.querySelector('[data-testid="cb-cloze-drawer-wrap"]')).not.toBeNull();
  expect(openBtn.dataset.variant).toBe('secondary');
  expect(host.querySelectorAll('.ash-btn[data-variant="primary"]')).toHaveLength(0);
  expect(host.querySelector('[data-testid="cb-cloze-drawer-wrap"]')?.textContent).toContain('Lưu vào FSRS');

  // ArrowDown / Enter bị chặn khi drawer Cloze đang mở.
  await press('ArrowDown');
  await press('Enter');
  expect(opened).not.toHaveBeenCalled();

  // dialog cancel lần 1 đóng drawer Cloze mà chưa đóng CommandPalette hay thoát chi tiết xem trước.
  await act(async () => {
    host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }));
  });
  expect(host.querySelector('[data-testid="cb-cloze-drawer-wrap"]')).toBeNull();
  expect(createBtn.getAttribute('aria-expanded')).toBe('false');
  expect(host.querySelector('.cb-preview')).not.toBeNull();
  expect(closed).not.toHaveBeenCalled();
  expect(openBtn.dataset.variant).toBe('primary');
});

it('#534 · bảo vệ bản nháp dirty khi nhấn Esc trong textarea, báo đã lưu sau onSaved và ẩn nút khi strictExam', async () => {
  await type('te tuy song');
  await wait();
  await act(async () => button('.cb-hit').click());
  const createBtn = host.querySelector<HTMLButtonElement>('[data-testid="cb-create-cloze-btn"]')!;
  await act(async () => createBtn.click());

  const textarea = host.querySelector<HTMLTextAreaElement>('[data-testid="cb-cloze-drawer-wrap"] textarea')!;
  expect(textarea).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea, '{{c1::Bupivacaine}} gây ngộ độc tim');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });

  // Esc từ bên trong textarea -> hỏi xác nhận Bỏ thẻ chưa lưu?, không đóng drawer/Palette.
  await act(async () => {
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  let confirmDlg = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]');
  expect(confirmDlg).not.toBeNull();
  expect(confirmDlg!.textContent).toContain('Bỏ thẻ chưa lưu?');
  expect(host.querySelector('[data-testid="cb-cloze-drawer-wrap"]')).not.toBeNull();
  expect(closed).not.toHaveBeenCalled();

  // Chọn "Tiếp tục sửa" -> giữ nguyên nội dung nháp.
  await act(async () => {
    confirmDlg!.querySelector<HTMLButtonElement>('[data-confirm="cancel"]')!.click();
  });
  expect(host.querySelector('[data-testid="cb-cloze-drawer-wrap"]')).not.toBeNull();
  expect(textarea.value).toContain('Bupivacaine');

  // Esc lần nữa và chấp nhận bỏ -> đóng drawer Cloze, giữ Preview & Palette.
  await act(async () => {
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  confirmDlg = document.querySelector<HTMLDialogElement>('dialog.ash-confirm[open]');
  expect(confirmDlg).not.toBeNull();
  await act(async () => {
    confirmDlg!.querySelector<HTMLButtonElement>('[data-confirm="accept"]')!.click();
  });
  expect(host.querySelector('[data-testid="cb-cloze-drawer-wrap"]')).toBeNull();
  expect(host.querySelector('.cb-preview')).not.toBeNull();
  expect(closed).not.toHaveBeenCalled();

  // strictExam={true} ẩn hoàn toàn nút Tạo thẻ Cloze.
  await act(async () => render(true, true));
  expect(host.querySelector('[data-testid="cb-create-cloze-btn"]')).toBeNull();
});
