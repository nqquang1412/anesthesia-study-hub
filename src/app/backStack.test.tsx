import { act, StrictMode, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BackLayersInert, handleBack, registerBackLayer, useBackLayer, useBackNavigation } from './backStack';
import { useDraftBack } from './ConfirmDialog';
import { openModal, useModal } from './useModal';

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  expect(window.__ashHandleBack).toBeUndefined();
  expect(handleBack()).toBe(false);
});

it('LIFO, pass, gỡ giữa ngăn xếp và không đóng lớp vừa mở trong cùng một lần Back', () => {
  const log: string[] = [];
  const first = registerBackLayer(() => { log.push('gốc'); return 'handled'; });
  const middle = registerBackLayer(() => { throw Error('lớp đã gỡ'); });
  let last: () => void = () => {};
  const top = registerBackLayer(() => {
    log.push('trên');
    last = registerBackLayer(() => { log.push('mới'); return 'handled'; });
    return 'pass';
  });
  middle();
  middle();
  expect(handleBack()).toBe(true);
  expect(log).toEqual(['trên', 'gốc']);
  expect(handleBack()).toBe(true);
  expect(log).toEqual(['trên', 'gốc', 'mới']);
  first();
  top();
  last();
});

it('giữ thứ tự khi render lại, dùng callback mới và gỡ đúng khi unmount trong StrictMode', () => {
  const called = vi.fn();
  function Layers({ nested, version }: { nested: boolean; version: number }) {
    useBackLayer(true, () => { called('nền', version); return 'handled'; });
    useBackLayer(nested, () => { called('trên', version); return 'handled'; });
    return null;
  }
  const render = (nested: boolean, version: number) =>
    act(() => root.render(<StrictMode><Layers nested={nested} version={version} /></StrictMode>));
  render(false, 1);
  render(true, 2);
  render(true, 3);
  expect(handleBack()).toBe(true);
  expect(called).toHaveBeenCalledExactlyOnceWith('trên', 3);
  render(false, 4);
  handleBack();
  expect(called).toHaveBeenLastCalledWith('nền', 4);
});

it('màn inert nhường Back, chỉ mở lại lớp mới đổi thứ tự cha và con', () => {
  const called = vi.fn();
  function Child({ active }: { active: boolean }) {
    useBackLayer(active, () => { called('con'); return 'handled'; });
    return null;
  }
  function Parent({ parent, child }: { parent: boolean; child: boolean }) {
    useBackLayer(parent, () => { called('cha'); return 'handled'; });
    return <Child active={child} />;
  }
  const render = (parent: boolean, child: boolean, inert = false) => act(() => root.render(
    <BackLayersInert.Provider value={inert}><Parent parent={parent} child={child} /></BackLayersInert.Provider>,
  ));
  render(true, false);
  render(true, true);
  render(true, true, true);
  expect(handleBack()).toBe(false);
  render(true, true);
  expect(handleBack()).toBe(true);
  expect(called).toHaveBeenCalledExactlyOnceWith('con');
  render(false, true);
  render(true, true);
  expect(handleBack()).toBe(true);
  expect(called).toHaveBeenLastCalledWith('cha');
});

function Demo() {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(false);
  const dialog = useModal(open);
  useDraftBack(draft, true, () => setDraft(false));
  useBackNavigation(() => false);
  return <>
    <button onClick={() => setOpen(true)}>Mở</button>
    <dialog ref={dialog} onCancel={e => { e.preventDefault(); setOpen(false); }}>
      <button data-initial-focus onClick={() => setDraft(true)}>Sửa</button>
      {draft && <textarea defaultValue="Đường thở" />}
    </dialog>
  </>;
}

it('dialog phát sinh dưới lớp phủ chờ tới khi hết inert, giữ đúng thứ tự nháp', async () => {
  const render = (inert: boolean) => act(async () => {
    root.render(<BackLayersInert.Provider value={inert}><Demo /></BackLayersInert.Provider>);
  });
  await render(true);
  await act(async () => host.querySelector('button')!.click());
  expect(host.querySelector('dialog')!.open).toBe(false);
  expect(handleBack()).toBe(false);
  await render(false);
  expect(host.querySelector('dialog')!.open).toBe(true);
  await act(async () => host.querySelector<HTMLButtonElement>('dialog button')!.click());
  await render(true);
  await render(false);
  await act(async () => { expect(handleBack()).toBe(true); });
  expect(host.querySelector('dialog')!.open).toBe(true);
  expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
  await act(async () => { expect(handleBack()).toBe(true); });
});

it('bridge boolean đồng bộ, dialog gốc → nháp → xác nhận → ở lại hoặc bỏ, trả focus từng lớp', async () => {
  act(() => root.render(<Demo />));
  const back = () => act(() => {
    expect(window.dispatchEvent(new Event('resource-back', { cancelable: true }))).toBe(false);
  });
  const trigger = host.querySelector('button')!;
  const dialog = host.querySelector('dialog')!;
  const edit = dialog.querySelector('button')!;
  expect(window.__ashHandleBack!()).toBe(false);
  trigger.focus();
  act(() => trigger.click());
  act(() => edit.click());
  const input = host.querySelector('textarea')!;
  input.focus();
  act(() => { expect(window.__ashHandleBack!()).toBe(true); });
  expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
  await back();
  expect(document.querySelector('.ash-confirm')).toBeNull();
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe('Đường thở');
  await back();
  await act(async () => document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click());
  expect(host.querySelector('textarea')).toBeNull();
  expect(dialog.open).toBe(true);
  expect(document.activeElement).toBe(edit);
  await back();
  expect(dialog.open).toBe(false);
  expect(document.activeElement).toBe(trigger);
  expect(window.__ashHandleBack!()).toBe(false);
});

it('Back và Esc hoàn toàn đồng bộ với hai dialog gốc lồng nhau', () => {
  const outer = document.createElement('dialog');
  const inner = document.createElement('dialog');
  const trigger = document.createElement('button');
  host.append(outer);
  outer.append(trigger, inner);
  const closeOuter = openModal(outer, trigger);
  const closeInner = openModal(inner);
  try {
    expect(handleBack()).toBe(true);
    expect(inner.open).toBe(false);
    expect(outer.open).toBe(true);
    closeInner();
    expect(document.activeElement).toBe(trigger);
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(outer.open).toBe(false);
  } finally {
    closeInner();
    closeOuter();
  }
});

it('Esc bỏ qua IME, 229, phím lặp, ô nhập và con của contenteditable', () => {
  const back = vi.fn(() => true);
  function Screen() {
    useBackNavigation(back);
    return <><input /><textarea /><select /><div contentEditable suppressContentEditableWarning>
      <span tabIndex={0}>Sửa</span>
    </div><button>Đóng</button></>;
  }
  act(() => root.render(<Screen />));
  const esc = (init: KeyboardEventInit = {}) => document.activeElement!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init }));
  host.querySelectorAll<HTMLElement>('input,textarea,select,span').forEach(el => { el.focus(); esc(); });
  host.querySelector('button')!.focus();
  esc({ isComposing: true });
  esc({ keyCode: 229 });
  esc({ repeat: true });
  window.dispatchEvent(new CompositionEvent('compositionstart'));
  expect(window.__ashHandleBack!()).toBe(true);
  esc();
  window.dispatchEvent(new CompositionEvent('compositionend'));
  expect(back).not.toHaveBeenCalled();
  expect(esc()).toBe(false);
  expect(back).toHaveBeenCalledTimes(1);
});

it('Esc trong ô nhập đóng khung, hỏi khi có nháp, không đóng khi đang ghép chữ (#271)', async () => {
  const route = vi.fn(() => true);
  const screen = vi.fn(() => 'handled' as const);
  function Screen() {
    const [open, setOpen] = useState(true);
    const [text, setText] = useState('');
    const dialog = useModal(true);
    useBackNavigation(route);
    useBackLayer(true, screen);
    useDraftBack(open, !!text, () => setOpen(false));
    return <>
      {open && <section className="inline-cloze-drawer">
        <textarea value={text} onChange={e => setText(e.target.value)} />
        <input type="search" defaultValue="mê" /><select /><input type="checkbox" />
      </section>}
      <dialog ref={dialog} />
    </>;
  }
  act(() => root.render(<Screen />));
  host.querySelector('dialog')!.open = false;
  const area = host.querySelector('textarea')!;
  const esc = async (el: Element, init: KeyboardEventInit = {}) => {
    (el as HTMLElement).focus();
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init });
    await act(async () => { el.dispatchEvent(event); });
    return event.defaultPrevented;
  };
  expect(await esc(area, { isComposing: true })).toBe(false);
  expect(await esc(area, { keyCode: 229 })).toBe(false);
  area.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  expect(await esc(area)).toBe(false);
  area.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  // Esc đầu tiên trong ô tìm kiếm có chữ thuộc về trình duyệt.
  expect(await esc(host.querySelector('[type=search]')!)).toBe(false);
  expect(host.querySelector('section')).toBeTruthy();

  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area, 'Đường thở');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(await esc(area)).toBe(true);
  expect(document.querySelector('.ash-confirm[open]')).toBeTruthy();
  expect(area.value).toBe('Đường thở');
  await act(async () => { document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="cancel"]')!.click(); });
  expect(document.activeElement).toBe(area);
  await esc(area);
  await act(async () => { document.querySelector<HTMLButtonElement>('.ash-confirm [data-confirm="accept"]')!.click(); });
  expect(host.querySelector('section')).toBeNull();
  expect(screen).not.toHaveBeenCalled();
  expect(route).not.toHaveBeenCalled();
});

it('Esc trong ô nhập ngoài khung không rời phiên, ô có Esc riêng giữ quyền xử lý (#271)', () => {
  const route = vi.fn(() => true);
  const screen = vi.fn(() => 'handled' as const);
  const own = vi.fn();
  function Screen() {
    useBackNavigation(route);
    useBackLayer(true, screen);
    const dialog = useModal(true);
    return <><select className="study-qpick" /><input type="text" /><textarea />
      <dialog ref={dialog}>
        <div className="pdf-toolbar"><form><input id="page" onKeyDown={own} /></form></div>
        <input className="pdf-search-input" onKeyDown={own} />
      </dialog></>;
  }
  act(() => root.render(<Screen />));
  for (const el of host.querySelectorAll<HTMLElement>('input, select, textarea')) {
    el.focus();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  }
  expect(own).toHaveBeenCalledTimes(2);
  expect(host.querySelector('dialog')!.open).toBe(true);
  expect(screen).not.toHaveBeenCalled();
  expect(route).not.toHaveBeenCalled();
});

it('không khóa Back nếu ô đang ghép chữ mất focus hoặc bị gỡ trước compositionend', () => {
  const back = vi.fn(() => false);
  function Screen({ open }: { open: boolean }) {
    useBackNavigation(back);
    return open ? <input /> : null;
  }
  act(() => root.render(<Screen open />));
  const input = host.querySelector('input')!;
  for (const end of ['blur', 'unmount']) {
    input.focus();
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    expect(window.__ashHandleBack!()).toBe(true);
    if (end === 'blur') input.blur();
    else act(() => root.render(<Screen open={false} />));
    expect(window.__ashHandleBack!()).toBe(false);
  }
  expect(back).toHaveBeenCalledTimes(2);
});

it('chốt layout trước showModal để tránh kẹt 0×0 trên WebView 124 khi DOM cùng nhịp vừa thay đổi (#237)', () => {
  const order: string[] = [];
  const dialog = document.createElement('dialog');
  host.append(dialog);
  dialog.getBoundingClientRect = vi.fn(() => {
    order.push('getBoundingClientRect');
    return new DOMRect(0, 0, 0, 0);
  });
  dialog.showModal = vi.fn(() => {
    order.push('showModal');
    dialog.open = true;
  });

  const close = openModal(dialog);
  try {
    expect(order).toEqual(['getBoundingClientRect', 'showModal']);
  } finally {
    close();
  }

  // Không ép chốt layout dư thừa nếu dialog đã ở trạng thái mở.
  order.length = 0;
  dialog.open = true;
  const closeAlreadyOpen = openModal(dialog);
  try {
    expect(order).toEqual(['showModal']);
  } finally {
    closeAlreadyOpen();
  }
});

it.each(['openModal', 'useModal'] as const)('%s đánh dấu đích focus thật trước showModal để hộp không cuộn tới ô chọn đầu tiên', (kind) => {
  const seen: (string | undefined)[] = [];
  const original = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    seen.push(this.querySelector<HTMLElement>('[autofocus]')?.id);
    this.open = true;
  };
  const body = <><input type="checkbox" id="ack" /><button type="button" id="cancel" data-initial-focus>Hủy</button></>;
  function Hook() {
    return <dialog ref={useModal(true)}>{body}</dialog>;
  }
  let close: (() => void) | undefined;
  try {
    act(() => root.render(kind === 'useModal' ? <Hook /> : <dialog>{body}</dialog>));
    if (kind === 'openModal') close = openModal(host.querySelector('dialog')!, host.querySelector<HTMLElement>('#cancel'));
    expect(seen).toEqual(['cancel']);
    expect(host.querySelector('[autofocus]')).toBeNull();
    expect(document.activeElement?.id).toBe('cancel');
  } finally {
    close?.();
    act(() => root.render(null));
    HTMLDialogElement.prototype.showModal = original;
  }
});
