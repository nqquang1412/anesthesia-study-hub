import { invoke } from '@tauri-apps/api/core';
export const uid = () => crypto.randomUUID();
export const banner = 'Phục vụ học tập, không thay thế phác đồ lâm sàng';
export const kinds = {
  osce: 'Lưu đồ OSCE',
  formula: 'Công thức',
  score: 'Thang điểm',
  drug: 'Thẻ thuốc',
};
export type Kind = keyof typeof kinds;
export const sourceFields = {
  author: 'Tác giả hoặc tổ chức',
  title: 'Tên nguồn',
  version: 'Năm hoặc phiên bản',
  edition: 'Ấn bản',
  location: 'Chương, mục, trang in hoặc trang PDF',
  checked: 'Ngày đối chiếu',
  rights: 'Quyền sử dụng',
  url: 'DOI hoặc URL (nếu có)',
};
export const drugFields = {
  form: 'Dạng và hàm lượng',
  group: 'Nhóm',
  mechanism: 'Cơ chế',
  notes: 'Điểm cần nhớ',
  contexts: 'Thông tin học thuật theo bối cảnh và nguồn',
};
export type Source = Record<keyof typeof sourceFields, string> & { sourceId: string };
export type Edge = { target: string; label: string; reason: string };
export type Step = {
  id: string;
  kind: string;
  source: string;
  prompt: string;
  answer: string;
  edges: Edge[];
};
export type Expr =
  | { op: 'var'; id: string }
  | { op: 'const'; unit: string; value: string }
  | { op: '+' | '-' | '*' | '/'; left: Expr; right: Expr };
export type Inputs = Record<string, { unit: string; value: string }>;
export type Variable = { id: string; unit: string; label: string; min: string; max: string };
export type Formula = {
  version: number;
  vars: Variable[];
  unit: string;
  digits: number;
  expr: Expr;
  examples: { inputs: Inputs; expected: string }[];
};
export type Body = {
  title: string;
  scope: string;
  kind: Kind;
  tags: string;
  sources: Source[];
  nodes: Step[];
  origin?: string;
  formula?: Formula;
  drug?: Record<keyof typeof drugFields, string>;
};
export type Draft = { itemId: string; baseRevisionId: string | null; payload: Body };
export type Head<T> = { revisionId: string; payload: T; deleted: boolean; updated: number };
export type InputChoices = Record<string, { value: string; label: string }[]>;
export type Detail = {
  pack?: { packVersion: string; itemId?: string; revisionId?: string; sha256?: string; reviewer?: string; reviewedOn: string; inputChoices?: InputChoices };
  itemId: string;
  heads: Head<Body>[];
  notes: Head<{ text: string; saved: boolean }>[];
  due: number | null;
  history: { id: string; updated: number }[];
};
/** Kênh đang có nhiều phiên bản; phải so sánh xong mới luyện hoặc xếp lịch được. */
export const conflictOf = (d: Detail) =>
  d.heads.length > 1 ? 'body' : d.notes.length > 1 ? 'note' : null;
export type Catalog = {
  pending: number;
  packErrors: string[];
  active?: string;
  drafts: { itemId: string; title: string }[];
  items: {
    builtin: boolean;
    itemId: string;
    kind: Kind;
    title: string;
    source: string;
    version: string;
    conflict: boolean;
    saved: boolean;
    due: number | null;
    last: number | null;
  }[];
  total: number;
};
export type Mark = 'known' | 'again' | 'skip';
export type RecordStep = {
  prompt: string;
  ordinal: number;
  revealed: boolean;
  mark: Mark;
  choice: string;
  elapsed: number | null;
};
export type Run = {
  itemId: string;
  revisionId: string;
  runId: string;
  seq: number;
  title: string;
  scope: string;
  sourceLabel: string;
  paused: boolean;
  scheduled: boolean;
  status: 'open' | 'done' | 'abandoned';
  canSkip: boolean;
  /** Số bước đã qua cộng đường dài nhất còn lại; chỉ là tổng chắc chắn khi `stepTotalExact`. */
  stepTotal?: number;
  stepTotalExact?: boolean;
  step: RecordStep;
  prompt: string;
  answer?: string;
  edges?: Edge[];
  source?: Source;
  steps?: RecordStep[];
  intervals?: { rating: number; labelVi: string }[];
  log?: string;
  due?: number;
};
export const date = (t: number) =>
  new Date(t).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
export const source = (): Source => ({
  sourceId: uid(),
  title: '',
  version: '',
  author: '',
  edition: '',
  location: '',
  checked: '',
  rights: '',
  url: '',
});
export const step = (source: string): Step => ({
  id: uid(),
  kind: 'end',
  prompt: '',
  answer: '',
  source,
  edges: [],
});
export const variable = (id: string, score: boolean): Variable => ({
  id,
  label: '',
  unit: score ? 'điểm' : '1',
  min: '0',
  max: score ? '1' : '100',
});
export function formula(score: boolean): Formula {
  return {
    version: 1,
    vars: [variable('x', score)],
    unit: score ? 'điểm' : '1',
    digits: score ? 0 : 2,
    expr: { op: 'var', id: 'x' },
    examples: [
      { inputs: {}, expected: '' },
      { inputs: {}, expected: '' },
    ],
  };
}
export function create(kind: Kind): Draft {
  const s = source();
  const payload: Body = {
    kind,
    title: '',
    tags: '',
    scope: '',
    sources: [s],
    nodes: kind === 'osce' ? [step(s.sourceId)] : [],
  };
  if (kind === 'drug') payload.drug = { form: '', group: '', mechanism: '', notes: '', contexts: '' };
  if (kind === 'formula' || kind === 'score') payload.formula = formula(kind === 'score');
  return { itemId: uid(), baseRevisionId: null, payload };
}
export const request = <T>(op: string, data: object = {}) =>
  invoke<T>(op, { request: { requestId: uid(), ...data } });
const errors: Record<string, string> = {
  exam_active: 'Kết thúc bài thi để mở học liệu.',
  stale: 'Kho đã thay đổi. Hãy mở lại học liệu.',
  conflict: 'Có nhiều phiên bản. Hãy so sánh trước khi tiếp tục.',
  stale_revision: 'Phiên bản đã thay đổi. Mở lại mục để kiểm tra. Bản nháp vẫn được giữ.',
  stale_step: 'Bước đã thay đổi. Hãy mở lại lượt luyện.',
  missing_resource: 'Chưa có học liệu tương ứng. Hãy đồng bộ hoặc bỏ qua thẻ này.',
  missing_source: 'Hãy điền đủ nguồn và xác nhận đã đối chiếu.',
  invalid_graph: 'Kiểm tra lưu đồ',
  invalid_examples: 'Cần ít nhất hai ví dụ khác nhau, đủ biến, tối đa 16 biến.',
  invalid_variable: 'Kiểm tra tên và mã biến.',
  wrong_example: 'Kết quả không khớp ở ví dụ',
  missing_field: 'Còn thiếu',
  invalid_unit: 'Đơn vị không tương thích',
  invalid_number: 'Số thập phân không hợp lệ',
  division_by_zero: 'Không thể chia cho 0.',
  out_of_range: 'Ngoài miền áp dụng',
  overflow: 'Số quá lớn.',
  expression_limit: 'Biểu thức vượt 64 nút hoặc sâu quá 12 mức.',
  run_active: 'Hãy tiếp tục hoặc bỏ lượt luyện đang mở.',
  pause_first: 'Tạm dừng lượt luyện trước khi xem trạm.',
  not_due: 'Trạm chưa đến hạn ôn.',
  missing_choice: 'Hãy chọn tình tiết.',
  unknown_variable: 'Hãy chọn lại biến trong biểu thức.',
  invalid_choice: 'Hãy chọn một hệ số trong danh sách.',
  invalid_score: 'Mỗi tiêu chí cần lựa chọn Có hoặc Không.',
};
export function message(e: unknown) {
  const [k, ...rest] = String(e).split(': ');
  return errors[k]
    ? [errors[k], ...rest].join(' · ')
    : 'Không thể hoàn tất. Hãy kiểm tra dữ liệu rồi thử lại.';
}
export const keys = <T extends object>(v: T) => Object.keys(v) as (keyof T)[];
export function expression(e: Expr): string {
  if (e.op === 'var') return e.id;
  if (e.op === 'const') return e.value + ' ' + e.unit;
  return '(' + expression(e.left) + ' ' + e.op + ' ' + expression(e.right) + ')';
}
