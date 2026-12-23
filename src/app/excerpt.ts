type Part = { text: string; matched: boolean };

const chars = (text: string) => Array.from(text.replace(/\s+/g, ' '));

// Cắt ở khoảng trắng. Từ dài hơn giới hạn thì không tách dấu khỏi chữ.
function cutEnd(text: string, max: number) {
  const all = chars(text);
  if (all.length <= max) return all.join('');
  let end = all.lastIndexOf(' ', max);
  if (end < 0) for (end = max; /\p{M}/u.test(all[end] ?? ''); end++);
  return all.slice(0, end).join('').replace(/[\s,;:·(]+$/, '') + '…';
}

function cutStart(text: string, max: number) {
  const all = chars(text);
  if (all.length <= max) return all.join('');
  const space = all.indexOf(' ', all.length - max);
  return '…' + (space < 0 ? '' : all.slice(space + 1).join(''));
}

export const clipWords = (text: string, max: number) =>
  cutEnd(text.trim().replace(/^\.{3}\s*/, '…').replace(/\s*\.{3}$/, '…'), max);

// Rust gửi tối đa 80 ký tự trước cụm khớp và 240 ký tự tổng, có thể đứt giữa từ.
// Giới hạn ở đây thấp hơn nên mọi mép bị đứt đều được cắt lại.
export function clipParts(parts: Part[], max = 150): Part[] {
  const at = parts.findIndex(part => part.matched);
  if (at < 0) return [{ text: clipWords(parts.map(part => part.text).join(''), max), matched: false }];
  const join = (list: Part[]) => list.map(part => part.text).join('');
  const left = cutStart(join(parts.slice(0, at)).trimStart(), 40);
  const hit = cutEnd(parts[at].text, max);
  // Cụm khớp đã bị cắt thì dừng ở đó, không nối phần sau vào chỗ hụt.
  if (chars(parts[at].text).length > max) {
    return [{ text: left, matched: false }, { text: hit, matched: true }].filter(part => part.text);
  }
  const room = Math.max(0, max - chars(left).length - chars(hit).length);
  const right = cutEnd(join(parts.slice(at + 1)).trimEnd(), room);
  return [{ text: left, matched: false }, { text: hit, matched: true }, { text: right, matched: false }]
    .filter(part => part.text);
}
