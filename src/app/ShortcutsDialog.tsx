import { X } from 'lucide-react';
import { createContext, Fragment } from 'react';
import { useSingleKeyShortcuts, useWindowsPrefs } from '../lib/uiPrefs';
import { desktopHost } from '../lib/layout';
import { useModal } from '../lib/useModal';
import './shortcuts.css';

export const ShortcutsContext = createContext<(() => void) | null>(null);

// Android chỉ có lối vào khi đã nhận bàn phím rời.
export const hasKeyboard = () => desktopHost() || document.documentElement.dataset.kbd === '1';

type Shortcut = {
  keys: string[];
  label: string;
  // Cả dãy từ phím đầu tới phím cuối.
  range?: true;
  // Phím một ký tự, tắt được trong Cài đặt.
  single?: true;
  only?: 'windows' | 'desktop' | 'touch';
};

export const SHORTCUTS: { title: string; items: Shortcut[] }[] = [
  { title: 'Chung', items: [
    { keys: ['Ctrl+K'], label: 'Tìm nhanh' },
    { keys: ['Alt+1', 'Alt+7'], label: 'Chuyển mục', range: true },
    { keys: ['F6', 'Shift+F6'], label: 'Chuyển vùng' },
    { keys: ['Esc'], label: 'Đóng hoặc quay lại' },
    { keys: ['Ctrl+/'], label: 'Phím tắt' },
    { keys: ['Ctrl++', 'Ctrl+-', 'Ctrl+0'], label: 'Cỡ chữ giao diện', only: 'windows' },
  ] },
  { title: 'Bàn học', items: [
    { keys: ['1', '4'], label: 'Chọn đáp án, chấm mức nhớ', range: true, single: true },
    { keys: ['Enter'], label: 'Kiểm tra đáp án' },
    { keys: ['H'], label: 'Bật/tắt manh mối', single: true },
    { keys: ['C'], label: 'Tạo thẻ Cloze', single: true },
    { keys: ['Ctrl+\\'], label: 'Mở sách PDF' },
    { keys: ['Alt+S'], label: 'Đổi bên' },
  ] },
  { title: 'Đọc sách', items: [
    { keys: ['Ctrl+F'], label: 'Tìm trong sách' },
    { keys: ['Ctrl++', 'Ctrl+-', 'Ctrl+0'], label: 'Thu phóng' },
    { keys: ['Alt+←', 'Alt+→'], label: 'Vị trí đọc trước, sau' },
    { keys: ['B'], label: 'Đánh dấu trang', single: true },
    { keys: ['1', '5'], label: 'Màu đánh dấu', range: true, single: true },
    { keys: ['Ctrl+Z', 'Ctrl+Y'], label: 'Hoàn tác, làm lại' },
    { keys: ['H'], label: 'Hiện thanh công cụ', single: true, only: 'touch' },
  ] },
  { title: 'Thẻ ghi nhớ', items: [
    { keys: ['Space'], label: 'Lật thẻ' },
    { keys: ['1', '4'], label: 'Chấm mức nhớ', range: true, single: true },
  ] },
  { title: 'Danh sách thẻ gọn', items: [
    { keys: ['↑', '↓'], label: 'Chọn thẻ', only: 'desktop' },
    { keys: ['Shift+↑', 'Shift+↓'], label: 'Chọn nhiều thẻ', only: 'desktop' },
    { keys: ['Ctrl+A'], label: 'Chọn tất cả', only: 'desktop' },
    { keys: ['Delete'], label: 'Xóa thẻ đã chọn', only: 'desktop' },
  ] },
  { title: 'OSCE', items: [{ keys: ['Space'], label: 'Đối chiếu' }] },
];

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const dialog = useModal(true, onClose);
  const single = useSingleKeyShortcuts();
  const windows = useWindowsPrefs() !== null;
  const host = { windows, desktop: desktopHost(), touch: !desktopHost() };
  const groups = SHORTCUTS.map(({ title, items }) => ({
    title,
    items: items.filter(item => (single || !item.single) && (!item.only || host[item.only])),
  })).filter(group => group.items.length > 0);
  return (
    <dialog ref={dialog} className="cmd-dialog shortcuts-dialog" aria-labelledby="shortcuts-title"
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <header className="flex items-center justify-between gap-2 border-b px-4 py-1">
        <h2 id="shortcuts-title" className="m-0 text-title font-semibold">Phím tắt</h2>
        <button type="button" data-initial-focus className="ash-btn min-h-touch min-w-12" data-variant="ghost"
          data-size="icon" aria-label="Đóng bảng phím tắt" onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <div className="shortcuts-body overflow-y-auto" tabIndex={0} role="region" aria-labelledby="shortcuts-title">
        {groups.map(({ title, items }) => (
          <section key={title}>
            <h3>{title}</h3>
            <dl>
              {items.map(({ keys, label, range }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    {keys.map((key, i) => (
                      <Fragment key={key}>
                        {i > 0 && (range ? <span>đến</span> : ' ')}
                        <kbd className="keycap">{key}</kbd>
                      </Fragment>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        {!single && <p>Phím một ký tự đang tắt trong Cài đặt.</p>}
      </div>
    </dialog>
  );
}
