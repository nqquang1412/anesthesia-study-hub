import { inlineText } from './inlineText';

// Giữ cả khoảng giá trị, dấu so sánh và đơn vị ngắn trong một cụm có thể xuống dòng.
const quantity = /((?:[<>≤≥][ \u00a0]*)?\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)?(?:[ \u00a0]*[–—−-][ \u00a0]*\d+(?:[.,]\d+)?)?[ \u00a0]*(?:mmHg|cmH₂O|°C|%|mcg|[µμmk]?g|m?L|đơn vị|nhát|giây|phút|giờ|tuổi)(?:\/(?:kg|phút|giờ|dL))*(?![\p{L}\d/]))/gu;

export function quantityText(text: string) {
  return text.split(quantity).map((part, i) => i % 2 === 0 ? inlineText(part) : (
    <span key={i} className="quick-quantity-text">{part}</span>
  ));
}
