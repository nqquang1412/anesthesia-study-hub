import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PdfAnnotationSidebar } from '../features/library/PdfAnnotationSidebar';
import { cssSection, tokensCss } from '../styles/testCss';
import { useImeSafeFocus } from './useImeSafeFocus';

const html = document.documentElement;
const css = (key: string) => html.style.getPropertyValue(key);
const scroll = vi.fn();
let host: HTMLElement;
let root: Root;
let field: HTMLInputElement;
let viewport: EventTarget & { height: number; offsetTop: number; scale: number };

function Form() {
  useImeSafeFocus();
  return <div><input defaultValue="Ghi chú" /></div>;
}

function mount(userAgent = 'Android') {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
  act(() => root.render(<Form />));
  field = host.querySelector('input')!;
  field.scrollIntoView = scroll;
  field.getBoundingClientRect = () => new DOMRect(0, 500, 250, 48);
  field.focus();
}

function native(open: boolean, inset: number, height = 1600) {
  window.__ashIme = { open, inset, height };
  window.dispatchEvent(new Event('ash-ime'));
}

function resizeOrPan(height: number, offsetTop: number) {
  const type = viewport.height === height ? 'scroll' : 'resize';
  Object.assign(viewport, { height, offsetTop });
  viewport.dispatchEvent(new Event(type));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('devicePixelRatio', 2);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
  vi.stubGlobal('visualViewport', viewport);
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  scroll.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  delete window.__ashIme;
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('đổi px vật lý sang CSS, không trừ lại IME khi visualViewport và WebView cùng co', () => {
  mount();
  native(true, 600);
  expect(css('--ime-inset')).toBe('300px');
  expect(css('--visible-height')).toBe('500px');
  viewport.height = 500;
  viewport.dispatchEvent(new Event('resize'));
  expect(css('--visible-height')).toBe('500px');
  vi.stubGlobal('innerHeight', 650);
  native(true, 300, 1300);
  expect(css('--ime-inset')).toBe('150px');
  expect(css('--visible-height')).toBe('500px');
  vi.stubGlobal('innerHeight', 500);
  window.dispatchEvent(new Event('resize'));
  expect(css('--ime-inset')).toBe('0px');
  native(true, 0, 1000);
  expect(html.hasAttribute('data-ime-open')).toBe(true);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledWith({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  native(false, 0);
  expect(html.hasAttribute('data-ime-open')).toBe(false);
  expect(css('--ime-inset')).toBe('0px');
  expect(field.value).toBe('Ghi chú');
  expect(document.activeElement).toBe(field);
});

it.each([
  [0, 300],
  [100, 200],
  [300, 0],
])('khi IME native mở và viewport pan %i px, chỉ bù %i px còn bị che', (offsetTop, inset) => {
  mount();
  native(true, 600);
  resizeOrPan(500, 0);
  resizeOrPan(500, offsetTop);
  expect(css('--ime-inset')).toBe(`${inset}px`);
  expect(html.hasAttribute('data-ime-open')).toBe(true);
});

it('dùng visualViewport khi thiếu tín hiệu native, tính offset và ưu tiên cả số 0 từ Kotlin', () => {
  mount();
  expect(css('--android-inset-bottom')).toBe('48px');
  viewport.height = 480;
  viewport.offsetTop = 20;
  viewport.dispatchEvent(new Event('scroll'));
  expect(css('--ime-inset')).toBe('300px');
  expect(css('--visible-top')).toBe('20px');
  expect(css('--visible-height')).toBe('480px');
  native(false, 0);
  vi.advanceTimersToNextFrame();
  expect(scroll).not.toHaveBeenCalled();
  expect(css('--ime-inset')).toBe('0px');
});

it('giữ IME mở khi pan hết phần che và chỉ cuộn nếu ô nằm ngoài vùng nhìn mới', () => {
  mount();
  resizeOrPan(500, 0);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(1);
  resizeOrPan(500, 300);
  vi.advanceTimersToNextFrame();
  expect(html.hasAttribute('data-ime-open')).toBe(true);
  expect(css('--ime-inset')).toBe('0px');
  expect(css('--visible-top')).toBe('300px');
  expect(css('--visible-height')).toBe('500px');
  expect(scroll).toHaveBeenCalledTimes(1);
  resizeOrPan(800, 0);
  vi.advanceTimersToNextFrame();
  expect(html.hasAttribute('data-ime-open')).toBe(false);
  expect(scroll).toHaveBeenCalledTimes(1);
});

it('gộp resize và pan liên tiếp trong một frame, bỏ qua co nhẹ và phóng to', () => {
  mount();
  resizeOrPan(780, 0);
  vi.advanceTimersToNextFrame();
  expect(html.hasAttribute('data-ime-open')).toBe(false);
  viewport.scale = 1.5;
  resizeOrPan(500, 0);
  vi.advanceTimersToNextFrame();
  expect(html.hasAttribute('data-ime-open')).toBe(false);
  expect(scroll).toHaveBeenCalledTimes(0);
  viewport.scale = 1;
  resizeOrPan(450, 0);
  resizeOrPan(450, 30);
  resizeOrPan(500, 30);
  resizeOrPan(500, 40);
  vi.advanceTimersToNextFrame();
  expect(css('--ime-inset')).toBe('260px');
  expect(scroll).toHaveBeenCalledTimes(1);
  resizeOrPan(500, 0);
  resizeOrPan(500, 300);
  vi.advanceTimersToNextFrame();
  expect(html.hasAttribute('data-ime-open')).toBe(true);
  expect(scroll).toHaveBeenCalledTimes(1);
});

it('chỉ cuộn khi còn dưới 8 dp, kể cả đổi focus khi IME đã mở, tôn trọng giảm chuyển động', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  native(true, 488);
  mount();
  vi.advanceTimersToNextFrame();
  expect(scroll).not.toHaveBeenCalled();
  field.blur();
  field.getBoundingClientRect = () => new DOMRect(0, 501, 250, 48);
  field.focus();
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'center', behavior: 'instant' }));
});

it('lấy giao cả hai khung cuộn khi khung ngoài che mép trên hoặc dưới của ô', () => {
  mount();
  const inner = field.parentElement!;
  inner.style.overflowY = 'auto';
  inner.getBoundingClientRect = () => new DOMRect(0, 400, 250, 200);
  host.style.overflowY = 'scroll';
  host.getBoundingClientRect = () => new DOMRect(0, 0, 250, 550);
  native(true, 400);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(1);
  host.getBoundingClientRect = () => new DOMRect(0, 510, 250, 90);
  window.dispatchEvent(new Event('resize'));
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(2);
  host.getBoundingClientRect = () => new DOMRect(0, 500, 250, 56);
  window.dispatchEvent(new Event('resize'));
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(2);
});

function mountTouchReader(children: ReactNode) {
  const imeCss = cssSection(tokensCss, ':root[data-ime-open]');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Android');
  function Reader() {
    useImeSafeFocus();
    return (
      <div className="pdf-reader" data-immersive="true">
        <style>{imeCss}</style>
        {children}
      </div>
    );
  }
  act(() => root.render(<Reader />));
}

it('giữ ô nhảy trang khi chính ô này mở IME trong Reader cảm ứng', () => {
  mountTouchReader(
    <div className="pdf-scrubber-bar"><form className="pdf-scrubber-jump"><input /></form></div>,
  );
  const jump = host.querySelector('input')!;
  jump.focus();
  native(true, 550);
  expect(html.hasAttribute('data-ime-open')).toBe(true);
  expect(getComputedStyle(host.querySelector('.pdf-scrubber-bar')!).display).not.toBe('none');
  expect(document.activeElement).toBe(jump);
});

it('chỉ ghim cả hàng thao tác highlight ngoài vùng cuộn khi mở IME', () => {
  mountTouchReader(
    <PdfAnnotationSidebar
      highlightDraft={{
        mode: 'create', pageIndex: 0, rects: [], quotedText: 'QA', colorKey: 'amber',
        noteText: '', termTags: [], suggestedTags: [], base: { colorKey: 'amber', noteText: '', termTags: [] },
      }}
      customTagInput="" isSavingHighlight={false} canCreateCloze
      composingRef={{ current: false }} isComposing={false} onSetComposingState={vi.fn()}
      onCloseDraft={vi.fn()} onSelectColor={vi.fn()} onNoteChange={vi.fn()}
      onToggleTag={vi.fn()} onCustomTagInputChange={vi.fn()} onAddCustomTag={vi.fn()}
      onDeleteHighlight={vi.fn()} onCreateClozeFromDraft={vi.fn()} onSaveHighlight={vi.fn()}
    />,
  );
  const actions = host.querySelector('.pdf-annotation > .ime-actions')!;
  const fields = host.querySelector('.pdf-annotation > .annotation-fields')!;
  expect([...actions.querySelectorAll('button')].map(button => button.textContent))
    .toEqual(['Lưu & Tạo Cloze', 'Hủy', 'Lưu highlight']);
  expect(fields.querySelectorAll('textarea, input')).toHaveLength(2);
  expect(getComputedStyle(actions).position).not.toBe('sticky');
  native(true, 550);
  expect(html.hasAttribute('data-ime-open')).toBe(true);
  expect(getComputedStyle(fields).overflowY).toBe('auto');
  expect(getComputedStyle(actions).position).toBe('sticky');
  expect(getComputedStyle(actions).bottom).toBe('0px');
  expect(getComputedStyle(actions).flexShrink).toBe('0');
  native(false, 0);
  expect(getComputedStyle(actions).position).not.toBe('sticky');
  expect(getComputedStyle(fields).overflowY).not.toBe('auto');
});

it('tính cả nút ghim trong form khi mép IME còn xa', () => {
  mount();
  host.className = 'ime-form';
  const actions = document.createElement('div');
  actions.className = 'ime-actions';
  actions.getBoundingClientRect = () => new DOMRect(0, 536, 250, 64);
  host.append(actions);
  native(true, 400);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledOnce();
});

it('NP05J · cập nhật hai inset khi xoay, không trừ thêm thanh điều hướng khỏi chiều cao IME', () => {
  vi.stubGlobal('devicePixelRatio', 2.25);
  window.__ashIme = { open: true, height: 1504, inset: 657, top: 68, bottom: 72 };
  mount();
  resizeOrPan(376, 120);
  expect(css('--android-inset-top')).toBe('31px');
  expect(css('--android-inset-bottom')).toBe('32px');
  expect(css('--visible-top')).toBe('120px');
  expect(css('--visible-height')).toBe('376px');
  expect(html.hasAttribute('data-ime-open')).toBe(true);
  window.__ashIme = { open: false, height: 2400, inset: 0, top: 90, bottom: 0 };
  window.dispatchEvent(new Event('ash-ime'));
  expect(css('--android-inset-top')).toBe('40px');
  expect(css('--android-inset-bottom')).toBe('0px');
  expect(html.hasAttribute('data-ime-open')).toBe(false);
});

it('cuộn textarea khỏi hàng Kiểm tra và Lưu, giữ khoảng 8 px và không kéo cả trang', () => {
  mount();
  const panel = field.parentElement!;
  panel.className = 'rs-editor ime-form';
  panel.style.overflowY = 'auto';
  panel.getBoundingClientRect = () => new DOMRect(0, 112, 800, 254);
  Object.defineProperties(panel, { scrollHeight: { value: 1200 }, clientHeight: { value: 254 } });
  panel.scrollTop = 200;
  const textarea = document.createElement('textarea');
  textarea.scrollIntoView = scroll;
  textarea.getBoundingClientRect = () => new DOMRect(0, 490 - panel.scrollTop, 800, 88);
  const actions = document.createElement('div');
  actions.className = 'ime-actions';
  actions.getBoundingClientRect = () => new DOMRect(0, 306, 800, 52);
  panel.append(textarea, actions);
  textarea.focus();
  native(true, 848);
  vi.advanceTimersToNextFrame();
  expect(textarea.getBoundingClientRect().bottom).toBe(298);
  expect(textarea.getBoundingClientRect().top).toBeGreaterThanOrEqual(112);
  expect(scroll).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(textarea);
});

it('#266 · ô trong hộp nổi không bị tính theo khung cuộn của màn nằm phía sau', () => {
  mount();
  const page = document.createElement('div');
  page.style.overflowY = 'auto';
  page.getBoundingClientRect = () => new DOMRect(0, 136, 914, 40);
  const dialog = document.createElement('div');
  dialog.style.position = 'fixed';
  const body = document.createElement('div');
  body.style.overflowY = 'auto';
  body.getBoundingClientRect = () => new DOMRect(0, 82, 800, 85);
  Object.defineProperties(body, { scrollHeight: { value: 716 }, clientHeight: { value: 85 } });
  const textarea = document.createElement('textarea');
  textarea.getBoundingClientRect = () => new DOMRect(0, 276 - body.scrollTop, 800, 70);
  body.append(textarea); dialog.append(body); page.append(dialog); host.append(page);
  viewport.height = 176;
  native(true, 1248);
  textarea.focus();
  act(() => vi.runAllTimers());
  expect(textarea.getBoundingClientRect().top).toBe(89);
});

it('không cuộn khi resize giữa phiên ghép, cuộn sau compositionend và keyup 229 cùng frame', () => {
  mount();
  native(true, 600);
  field.setSelectionRange(1, 4);
  field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
  for (const height of [480, 460]) {
    resizeOrPan(height, 0);
    vi.advanceTimersToNextFrame();
    expect(scroll).toHaveBeenCalledTimes(0);
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([1, 4]);
  }
  field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 229, bubbles: true }));
  expect(scroll).toHaveBeenCalledTimes(0);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(1);
});

it('chuỗi toàn 229 không có phiên ghép vẫn cuộn được trước và sau khi đóng mở IME', () => {
  mount();
  native(true, 600);
  for (let i = 0; i < 3; i++) {
    field.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 229, bubbles: true }));
    field.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 229, bubbles: true }));
  }
  expect(scroll).toHaveBeenCalledTimes(0);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(1);
  native(false, 0);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(1);
  native(true, 600);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(2);
  resizeOrPan(480, 0);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(3);
});

it.each(['compositionend', 'focusout', 'đóng mở IME'])('kết thúc hoãn cuộn khi có %s', release => {
  mount();
  native(true, 600);
  field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 229, bubbles: true }));
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(0);
  if (release === 'compositionend') {
    field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  } else if (release === 'focusout') {
    field.blur();
    field.focus();
  } else {
    native(false, 0);
    native(true, 600);
  }
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(1);
});

// Các tổ hợp IME của keyboard.json, đo riêng tác động của hook lên ô nhập.
it.each([
  { key: '1', isComposing: true },
  { key: '2', keyCode: 229 },
  { key: 'h', isComposing: true },
  { key: 'c', keyCode: 229 },
  { key: 'k', ctrlKey: true, isComposing: true },
  { key: '1', altKey: true, keyCode: 229 },
])('chỉ lên lịch cuộn ở frame sau khi nhận %o ngoài phiên ghép', flags => {
  mount();
  native(true, 600);
  vi.advanceTimersToNextFrame();
  scroll.mockClear();
  const key = new KeyboardEvent('keydown', { ...flags, bubbles: true, cancelable: true });
  field.dispatchEvent(key);
  expect(key.defaultPrevented).toBe(false);
  expect(scroll).toHaveBeenCalledTimes(0);
  expect(document.activeElement).toBe(field);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(1);
  field.dispatchEvent(new KeyboardEvent('keyup', { ...flags, bubbles: true }));
  expect(scroll).toHaveBeenCalledTimes(1);
  vi.advanceTimersToNextFrame();
  expect(scroll).toHaveBeenCalledTimes(2);
});

it('phím 1 bình thường không trì hoãn cuộn và không bị hook chặn', () => {
  mount();
  const key = new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true });
  field.dispatchEvent(key);
  native(true, 600);
  vi.advanceTimersToNextFrame();
  expect(key.defaultPrevented).toBe(false);
  expect(scroll).toHaveBeenCalledOnce();
});

it('desktop vẫn cập nhật chiều cao dialog, không bật bù IME hoặc cuộn ô nhập', () => {
  mount('Windows NT 10.0');
  viewport.height = 400;
  viewport.dispatchEvent(new Event('resize'));
  native(true, 800);
  vi.advanceTimersToNextFrame();
  expect(css('--visible-height')).toBe('400px');
  expect(css('--ime-inset')).toBe('');
  expect(css('--android-inset-bottom')).toBe('');
  expect(html.hasAttribute('data-ime-open')).toBe(false);
  expect(scroll).not.toHaveBeenCalled();
});

it('co hộp Bảng lệnh và Tạo thẻ theo --visible-height khi :root[data-ime-open] kể cả tablet ngang >= 768 px', () => {
  vi.stubGlobal('innerHeight', 669);
  vi.stubGlobal('devicePixelRatio', 2.25);
  mountTouchReader(
    <>
      <dialog open data-palette className="cmd-dialog">
        <div className="cmd-search"><input id="cmdSearchInput" /></div>
        <div className="cmd-meta">3 kết quả</div>
        <div className="cb-body"><div className="cb-list" /></div>
        <div className="cmd-list" />
      </dialog>
      <dialog open className="cmd-dialog flashcard-editor">
        <div className="overflow-y-auto"><input aria-label="Ghi chú bổ sung" /></div>
      </dialog>
    </>,
  );
  const palette = host.querySelector('dialog.cmd-dialog[data-palette]')!;
  const cmdList = palette.querySelector('.cmd-list')!;
  const cbBody = palette.querySelector('.cb-body')!;
  const editor = host.querySelector('dialog.flashcard-editor')!;
  const editorBody = editor.querySelector('.overflow-y-auto')!;

  expect(getComputedStyle(editor).position).not.toBe('fixed');

  native(true, 720, 1504);
  expect(html.hasAttribute('data-ime-open')).toBe(true);
  expect(css('--visible-height')).toBe('349px');
  expect(getComputedStyle(palette).position).toBe('fixed');
  expect(getComputedStyle(palette).overflow).toBe('clip');
  expect(getComputedStyle(cmdList).flexGrow).toBe('1');
  expect(getComputedStyle(cmdList).minHeight).toBe('0px');
  expect(getComputedStyle(cbBody).flexShrink).toBe('1');
  expect(getComputedStyle(editor).position).toBe('fixed');
  expect(getComputedStyle(editor).overflow).toBe('clip');
  expect(getComputedStyle(editorBody).flexGrow).toBe('1');

  native(false, 0, 1504);
  expect(html.hasAttribute('data-ime-open')).toBe(false);
  expect(getComputedStyle(editor).position).not.toBe('fixed');
});

it('#486 · giữ rãnh cuộn ổn định trên .annotation-fields và mở khóa sticky .ime-actions cho máy tính Sổ tay màn ngang', () => {
  expect(tokensCss).toMatch(/\.pdf-annotation\s*>\s*\.annotation-fields\s*\{[^}]*scrollbar-gutter:\s*stable;/);

  mountTouchReader(
    <div className="rs-root">
      <div className="rs-panel">
        <div className="rs-calculator ime-form">
          <div className="rs-calc-inputs">
            <input aria-label="Chiều cao" />
            <div className="rs-calc-toolbar">
              <div className="rs-row ime-actions">
                <button type="button">Tính kết quả</button>
              </div>
            </div>
          </div>
          <div className="rs-result">Kết quả</div>
        </div>
      </div>
    </div>,
  );

  const calcInputs = host.querySelector('.rs-calc-inputs')!;
  const calcToolbar = host.querySelector('.rs-calc-toolbar')!;
  const calcActions = host.querySelector('.rs-row.ime-actions')!;

  expect(getComputedStyle(calcInputs).display).not.toBe('contents');
  expect(getComputedStyle(calcToolbar).display).not.toBe('contents');
  expect(getComputedStyle(calcActions).position).not.toBe('sticky');

  native(true, 657, 1504);
  expect(html.hasAttribute('data-ime-open')).toBe(true);
  expect(getComputedStyle(calcInputs).display).toBe('contents');
  expect(getComputedStyle(calcToolbar).display).toBe('contents');
  expect(getComputedStyle(calcActions).position).toBe('sticky');
  expect(getComputedStyle(calcActions).bottom).toBe('0px');

  native(false, 0, 1504);
  expect(getComputedStyle(calcInputs).display).not.toBe('contents');
  expect(getComputedStyle(calcToolbar).display).not.toBe('contents');
  expect(getComputedStyle(calcActions).position).not.toBe('sticky');
});
