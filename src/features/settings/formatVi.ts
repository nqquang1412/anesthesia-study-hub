const numbers = [0, 1, 2].map(digits =>
  new Intl.NumberFormat('vi-VN', { minimumFractionDigits: digits, maximumFractionDigits: digits }),
);

export function formatVi(value: number, digits: 0 | 1 | 2 = 0) {
  return numbers[digits].format(value);
}
