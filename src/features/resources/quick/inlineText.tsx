// Chỉ bảo vệ chỗ xuống dòng. Không tách liều, đổi đơn vị hay diễn giải nội dung.
const keepTogether = /(\bN2O\b|\d+(?:[.,]\d+)?(?:[ \u00a0]*[–—−-][ \u00a0]*\d+(?:[.,]\d+)?)+|đơn[ \u00a0]vị(?:\/[\p{L}²\d]+)*|[\p{L}µμ%]+(?:\/[\p{L}µμ²\d]+)+|\d+[.,]\d+)/gu;

export function inlineText(text: string) {
  return text.split(keepTogether).map((part, i) => i % 2 === 0 ? part : (
    <span key={i} className="quick-unbroken">{part === 'N2O' ? <>N<sub>2</sub>O</> : part}</span>
  ));
}
