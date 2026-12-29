import { delay, need } from '../shared/common.mjs';

// NP05J, Gboard tiếng Việt QWERTY dọc, đo ngày 20/12. Tọa độ y bám theo mép trên IME.
const row = (dy, keys, xs) => [...keys].map((key, i) => [key, Object.freeze({ x: xs[i], dy })]);
export const gboardProfile = Object.freeze({
  id: 'np05j-gboard-qwerty-portrait',
  width: 1504, height: 2400, dpi: 360,
  imeTopPx: 1743, tolerancePx: 24, longPressMs: 700,
  keys: Object.freeze(Object.fromEntries([
    ...row(167, 'qwertyuiop', [94, 240, 386, 530, 676, 822, 968, 1114, 1260, 1406]),
    ...row(291, 'asdfghjkl', [168, 314, 458, 604, 750, 896, 1042, 1188, 1332]),
    ...row(417, ['shift', 'z', 'x', 'c', 'v', 'b', 'n', 'm', 'backspace'], [132, 314, 458, 604, 750, 896, 1042, 1188, 1368]),
    ...row(543, ' ', [822]),
  ])),
});

export function checkGboardCalibration(info, { frame, keyboard, value }, expected = '') {
  const p = gboardProfile;
  need(info?.width === p.width && info.height === p.height && info.dpi === p.dpi,
    'Tự gõ cần NP05J dọc 1504×2400 @360 dpi');
  need(frame?.open && Number.isInteger(frame.imeTopPx), 'Chưa xác nhận được IME đang mở để tự gõ');
  need(Math.abs(frame.imeTopPx - p.imeTopPx) <= p.tolerancePx,
    `imeTopPx=${frame.imeTopPx} ngoài hiệu chuẩn Gboard ${p.imeTopPx} ± ${p.tolerancePx} px`);
  need(/^com\.google\.android\.inputmethod\.latin\/[\w.$]+$/.test(keyboard), 'IME mặc định không phải Gboard');
  need(value === expected, expected === '' ? 'Ô nhập chưa rỗng trước khi tự gõ' : 'Nội dung ô đã đổi trước khi xóa để tự gõ lại');
  return frame.imeTopPx;
}

function action(key, top) {
  const digit = '1234567890'.indexOf(key);
  const base = digit < 0 ? key.toLowerCase() : 'qwertyuiop'[digit];
  const { x, dy } = gboardProfile.keys[base];
  return { key, x, y: top + dy, type: digit < 0 ? 'tap' : 'long-press' };
}

export function buildGboardActions(sequence, layout, imeTopPx) {
  need((layout === 'telex' && /^[a-z ]+$/i.test(sequence)) ||
    (layout === 'vni' && /^[a-z0-9 ]+$/i.test(sequence)), 'Chuỗi phím ngoài bố cục Gboard Telex/VNI');
  return [...sequence].map(key => action(key, imeTopPx));
}

export async function typeGboard(a, sequence, layout, readInput, {
  previous = null, pause = delay, keyDelayMs = 150,
} = {}) {
  const press = async ({ type, x, y }) => {
    if (type === 'long-press') a.shell('input', 'swipe', x, y, x, y, gboardProfile.longPressMs);
    else a.tapXY([x, y, x, y]);
    await pause(keyDelayMs);
  };
  if (previous) {
    const top = checkGboardCalibration(a.info, await readInput(), previous);
    const backspace = action('backspace', top);
    for (const _ of previous) await press(backspace);
  }
  const top = checkGboardCalibration(a.info, await readInput());
  const actions = buildGboardActions(sequence, layout, top);
  for (const op of actions) {
    await press(op);
    if (!/^[A-Z]$/.test(op.key)) continue;
    // Gboard có thể tự bật Shift. Đọc ký tự cuối vì Telex có thể đã ghép các phím trước.
    const actual = (await readInput()).value?.at(-1);
    if (actual === op.key) continue;
    need(actual === op.key.toLowerCase(), 'Không xác nhận được phím chữ hoa ' + op.key);
    await press(action('backspace', top));
    await press(action('shift', top));
    await press(op);
    need((await readInput()).value?.at(-1) === op.key, 'Không sửa được chữ hoa ' + op.key + ' trên Gboard');
  }
}
