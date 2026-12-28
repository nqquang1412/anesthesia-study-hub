import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readSourceCss } from '../../../styles/testCss';
import { ReferenceProvider, References, type ReferenceProps } from './References';
import type { PageLabel, QuickDetail } from './model';

const viPage: PageLabel = { editionId: 'vi', edition: '10', language: 'vi', number: 751 };
const book = {
  sourceId: 'book', title: 'Sách thử', edition: '10', version: '', author: '', location: '',
  rights: '', checked: '', url: '',
};
const onSelect = vi.fn<ReferenceProps['onSelect']>();
let host: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('article');
  document.body.append(host);
  root = createRoot(host);
  onSelect.mockClear();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function show(anchors: QuickDetail['anchors'], active?: string) {
  const item: QuickDetail = {
    itemId: 'test', revisionId: 'v1', title: 'Bài thử', aliases: [], group: 'QA', scope: 'Kiểm thử',
    kind: 'score', content: { kind: 'score', criteria: [], total: '', interpretations: [] },
    reviewedOn: '', language: 'vi', r1: null, sources: [book, { ...book, sourceId: 'other' }], anchors,
  };
  act(() => root.render(
    <ReferenceProvider item={item} active={active} onSelect={onSelect}>
      <References ids={anchors.map(a => a.anchorId)} rowId="note:0" context="Ghi chú" />
    </ReferenceProvider>,
  ));
  return Array.from(host.querySelectorAll('button'));
}

it('dùng chung một nhãn trang, từng đoạn giữ đúng đích, bản dịch, phím di chuyển và tiêu điểm', () => {
  const anchors = ['a5', 'a6', 'a7', 'a8'].map((anchorId, i) => ({
    anchorId, sourceId: 'book', location: 'Cùng trang',
    labels: [{ ...viPage, editionId: 'en', language: 'en' as const, number: 890 + i }, viPage],
  }));
  const buttons = show(anchors);
  expect(host.textContent?.match(/Sách thử 10 · tr\. 751/g)).toHaveLength(1);
  expect(buttons.map(b => b.textContent)).toEqual(['1', '2', '3', '4']);
  expect(new Set(buttons.map(b => b.id)).size).toBe(4);
  buttons[0].focus();
  buttons[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight', isComposing: true }));
  expect(document.activeElement).toBe(buttons[0]);
  buttons[0].dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
  expect(document.activeElement).toBe(buttons[1]);
  show(anchors, buttons[1].id);
  expect(document.activeElement).toBe(buttons[1]);
  expect(host.querySelector('[aria-current]')).toBe(buttons[1]);
  buttons.forEach((button, i) => {
    expect(button.getAttribute('aria-label')).toContain('Đoạn ' + (i + 1));
    button.click();
    expect(onSelect).toHaveBeenNthCalledWith(i + 1, expect.objectContaining({
      anchorId: anchors[i].anchorId, triggerId: button.id, rowId: 'note:0', labels: anchors[i].labels, page: viPage,
    }));
  });
});

it('không gom theo văn bản khi khác sách, bản, trang hoặc có nhiều trang', () => {
  const anchor = { sourceId: 'book', location: 'Vị trí', labels: [viPage] };
  const buttons = show([
    { ...anchor, anchorId: 'a' },
    { ...anchor, anchorId: 'b', sourceId: 'other' },
    { ...anchor, anchorId: 'c', sourceId: 'other', labels: [{ ...viPage, editionId: 'vi2' }] },
    { ...anchor, anchorId: 'd', sourceId: 'other', labels: [{ ...viPage, editionId: 'vi2', number: 752 }] },
    { ...anchor, anchorId: 'e', labels: [viPage, { ...viPage, number: 752 }] },
  ]);
  expect(host.querySelector('.quick-ref-shared')).toBeNull();
  expect(buttons.map(b => b.dataset.anchor)).toEqual(['a', 'b', 'c', 'd', 'e', 'e']);
});

it('cho phép mã DOI dài xuống dòng và không tạo đích PDF khi chỉ có trích dẫn', () => {
  const location = 'DOI 10.1097/00000542-199909000-00022';
  expect(show([{ sourceId: 'book', anchorId: 'doi', location }])).toHaveLength(0);
  const style = document.createElement('style');
  style.textContent = readSourceCss('src/features/resources/quick/references.css');
  host.append(style);
  const citation = host.querySelector('.quick-ref-location')!;
  expect(citation.textContent).toContain(location);
  expect(citation.querySelector('.quick-unbroken')).toBeNull();
  expect(getComputedStyle(citation).overflowWrap).toBe('anywhere');
});
