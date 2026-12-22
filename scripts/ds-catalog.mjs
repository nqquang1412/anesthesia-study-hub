import { readFileSync, writeFileSync } from 'node:fs';
import { isMainEntry } from './check-tracked-secrets.mjs';
import { measure } from './ds-measure.mjs';
import { readSources } from './ds-source.mjs';
import { definition, namesIn, resolve, themes, variant } from './ds-tokens.mjs';

export const catalogFile = 'docs/design/TOKENS.md';
const roles = [
  [/^--space-/, 'Khoảng cách'], [/^--radius-/, 'Bo góc'], [/^--z-/, 'Thứ tự lớp'],
  [/^--motion-/, 'Thời lượng chuyển động'], [/^--ease-/, 'Đường cong chuyển động'],
  [/^--(?:android-|visible-|ime-)/, 'Vùng nhìn và bàn phím'],
  [/^--(?:safe-|status-|dock-)/, 'Vùng an toàn'], [/^--(?:dialog-|sheet-|palette-)/, 'Giới hạn hộp thoại'],
  [/^--(?:font-|reading-|type-|text-(?:caption|label|body|reading|title|headline|display)(?:--line-height)?$)/, 'Kiểu chữ'], [/^--text-/, 'Màu chữ'],
  [/^--(?:control-|spacing-touch)/, 'Kích thước điều khiển'], [/^--icon-/, 'Kích thước biểu tượng'], [/^--btn-/, 'Nút chính'],
  [/^--monitor-/, 'Bảng màu Monitor'], [/^--surface-paper-/, 'Bề mặt giấy'],
  [/^--(?:ash-|border)/, 'Bề mặt và viền'], [/^--bg-/, 'Màu nền'],
  [/^--(?:accent|terracotta|coral)/, 'Màu nhấn'], [/^--(?:shadow-|inset-)/, 'Đổ bóng'],
  [/^--(?:mark-|reader-|pdf-)/, 'Đọc và đánh dấu'], [/^--(?:mask-|oc-)/, 'Che ảnh'],
  [/^--deck-/, 'Màu bộ thẻ'], [/^--scrim/, 'Màn che'],
  [/^--(?:focus-|disabled-|active-)/, 'Trạng thái điều khiển'],
  [/^--(?:danger|due|info|ok|warn)/, 'Trạng thái phản hồi'],
];
const code = value => '`' + value.replaceAll('|', '\\|').replaceAll('`', "'") + '`';
const table = (columns, rows) => [
  '| ' + columns.join(' | ') + ' |',
  '| ' + columns.map(() => '---').join(' | ') + ' |',
  ...rows.map(row => '| ' + row.join(' | ') + ' |'),
].join('\n');

function mappings(data) {
  const links = new Map();
  const link = (name, utility) => {
    if (!links.has(name)) links.set(name, new Set());
    links.get(name).add(utility);
  };
  for (const [name, refs] of data.uses) {
    for (const ref of refs) if (ref.kind === 'utility') link(name, ref.value);
  }
  for (const [name, sites] of data.defs) {
    for (const site of sites) {
      if (site.context === '@theme inline') {
        for (const key of namesIn(site.value)) for (const utility of links.get(name) ?? []) link(key, utility);
      }
    }
  }
  return links;
}

function contrast(a, b) {
  if (![a, b].every(s => /^#[\da-f]{6}$/i.test(s))) return '—';
  const luminance = hex => hex.slice(1).match(/../g).reduce((sum, pair, i) => {
    const c = Number.parseInt(pair, 16) / 255;
    const linear = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][i];
  }, 0);
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return ((high + 0.05) / (low + 0.05)).toFixed(2).replace('.', ',') + ':1';
}

function pairs(data) {
  const groups = new Map(), found = new Set();
  for (const d of data.decls) {
    if (!/^(?:color|background(?:-color)?)$/.test(d.prop)) continue;
    const key = d.file + ' ' + d.context.replace(/ > (?:color|background(?:Color)?)$/, '');
    const group = groups.get(key) ?? {};
    const token = d.value.match(/^var\(\s*(--[\w-]+)\s*(?:,.*)?\)$/)?.[1];
    if (data.defs.has(token)) group[d.prop === 'color' ? 'fg' : 'bg'] = token;
    groups.set(key, group);
  }
  for (const { fg, bg } of groups.values()) if (fg && bg) found.add(fg + ' ' + bg);
  return [...found].sort().map(pair => {
    const [fg, bg] = pair.split(' ');
    const color = (name, theme) => {
      if (theme === 'paper') {
        const local = data.defs.get(name).find(d => d.context.includes('.ash-paper-surface') && variant(d) === 'Ivory');
        if (local) return resolve(data.defs, local.value, 'Ivory');
        theme = 'Hybrid';
      }
      return resolve(data.defs, `var(${name})`, theme);
    };
    return [code(fg), code(bg), ...[...themes, 'paper'].map(t => contrast(color(fg, t), color(bg, t)))];
  });
}

export function catalog(data) {
  const links = mappings(data);
  const rows = [], locals = [], runtime = [], paper = [];
  for (const name of [...data.defs.keys()].sort()) {
    const entries = data.defs.get(name);
    const role = roles.find(([pattern]) => pattern.test(name))?.[1] ?? 'Biến giao diện';
    const values = themes.map(theme => {
      const d = definition(data.defs, name, theme);
      if (!d) return '—';
      if (d.kind === 'runtime') return 'Khi chạy';
      return code(resolve(data.defs, d.value, theme));
    });
    const sources = [...new Set(entries.map(d => d.file))].sort().map(code).join('<br>');
    rows.push([code(name), role, ...values, [...links.get(name) ?? []].sort().map(code).join('<br>') || '—', sources]);
    for (const d of entries) {
      if (variant(d) === 'local') locals.push([code(name), code(d.context), code(d.value)]);
      if (d.kind === 'runtime') runtime.push([code(name), code(d.value.slice(1, -1)), code(d.file)]);
      if (d.context.includes('.ash-paper-surface') && variant(d) === 'Ivory') {
        paper.push([code(name), code(d.value), code(resolve(data.defs, d.value, 'Ivory'))]);
      }
    }
  }
  const sections = [
    '# Danh mục token giao diện',
    'Sinh từ ' + code('src/') + ' bằng ' + code('npm run ds:catalog') + '. Chạy ' + code('npm run ds:check') + ' để kiểm nguồn, stylelint, mốc nợ, test và danh mục.',
    `## ${rows.length} token theo giao diện`,
    'Mỗi cột ghi giá trị mặc định của trang sau khi tra alias. Hybrid dùng nền tối và vùng giấy riêng. Các biểu thức phụ thuộc viewport, env() hoặc IME giữ nguyên trong bảng. Utility lấy từ cách dùng trong mã và @source inline.',
    table(['Token', 'Vai trò', ...themes, 'Utility', 'Nguồn'], rows),
    '## Vùng giấy của Hybrid',
    'Các khai báo chung với Ivory áp dụng trong ' + code('.ash-paper-surface') + '.',
    table(['Token', 'Khai báo', 'Giá trị'], paper),
    '## Biến thể theo ngữ cảnh',
    table(['Token', 'Điều kiện và selector', 'Khai báo'], locals),
    '## Biến do IME và viewport cấp khi chạy',
    table(['Token', 'Giá trị từ setProperty', 'Nguồn'], runtime),
    '## Cặp màu chữ và nền',
    'Các cặp token cùng xuất hiện trong một selector CSS hoặc style. Tỉ số dựa trên độ chói tương đối sRGB của hai màu đục. Cột Hybrid dùng nền mặc định của trang, cột Hybrid trên giấy dùng màu trong vùng giấy. Một cặp có thể chỉ xuất hiện ở một trong hai vùng. Dấu — chỉ cặp cần biết thêm nền bên dưới. Cần kiểm riêng các trạng thái và ảnh thực tế.',
    table(['Chữ', 'Nền', ...themes, 'Hybrid trên giấy'], pairs(data)),
  ];
  if (data.exceptions.length) sections.push('## Tham chiếu chưa có định nghĩa', table(
    ['Biến', 'Tệp', 'Vị trí', 'Phụ trách', 'Hạn'],
    data.exceptions.map(e => [code(e.name), code(e.file), code(e.context), e.owner, e.expires]),
  ));
  sections.push('## Cách giảm nợ',
    'So sánh từng vị trí dựa trên tệp, selector hoặc cấu trúc JSX, thuộc tính và giá trị vi phạm. Với style, mốc khóa vị trí để cho phép thay giá trị tại chỗ. Chỉ khi đối chiếu nền phiên bản 2 lên 3 mới bỏ trị số width trong ngữ cảnh @media và vẫn giữ chiều biên (trên, dưới, hai đầu); mốc phiên bản 3 so với 3 khớp chính xác toàn bộ chuỗi. Các dấu vết giống nhau được đếm riêng.',
    'CI đối chiếu SHA nền của PR hoặc SHA trước push. Khi chạy thủ công, cục bộ hoặc không có SHA hợp lệ, bộ kiểm tìm tổ tiên chung với origin/main. Nếu tổ tiên là HEAD, bộ kiểm dùng cha thứ nhất. Thiếu lịch sử tin cậy sẽ làm kiểm tra thất bại. Lần khởi tạo #181 dùng cây src đã xác minh của RM-15b.',
    'Tỷ lệ spacing D2 tính mọi khai báo margin, padding và gap trong CSS, kể cả reset. Trần vẫn là 20%. Khai báo có cả biến và số được báo riêng. Mốc theo vị trí bỏ qua reset như 0, auto, inherit, env(safe-area-inset-top, 0px) và 0 var(--space-4). Số đo khác 0 trong hàm hoặc fallback vẫn bị kiểm.',
    'Mẫu số vùng chạm gồm min-height 48 px trong CSS, style và utility tương đương, kể cả min-h-12 và min-h-[48px]. Chỉ lớp min-h-touch được dùng thật mới tính vào tử số.',
    'Xem vị trí bằng ' + code('node scripts/ds-metrics.mjs --details') + '. Sau khi xóa nợ, chạy ' +
    code('node scripts/ds-metrics.mjs --prune') + ' để thu hẹp mốc đã đối chiếu với Git.',
    '## Khi bắt đầu RM-31',
    'Ngay trong thay đổi mở đầu RM-31, xóa các tham chiếu đến hạn rồi chạy lệnh sau trong PowerShell. Đưa cả ' +
    code('scripts/ds-debt.json') + ' và catalog đã sinh vào cùng PR. Danh sách ' + code('started') +
    ' của mốc phiên bản 3 chỉ được bổ sung. Mỗi ngoại lệ hết hạn khi mã trong ' + code('expires') +
    ' đã xuất hiện. W3 có thể thực hiện RM-32 trước RM-31.',
    '```powershell\n' + `$previousMilestone = $env:DS_MILESTONE
try {
  $env:DS_MILESTONE = 'RM-31'
  node scripts/ds-metrics.mjs --prune
  if ($LASTEXITCODE -ne 0) { throw 'Chưa xử lý hết nợ đến hạn' }
  npm run ds:catalog
  if ($LASTEXITCODE -ne 0) { throw 'Lỗi sinh catalog' }
  npm run ds:check
  if ($LASTEXITCODE -ne 0) { throw 'Lỗi kiểm giao diện' }
} finally {
  $env:DS_MILESTONE = $previousMilestone
}` + '\n```',
    'Bộ kiểm cũng nhận mã công việc ở đầu tên nhánh sau tiền tố, đầu tiêu đề PR hoặc đầu dòng đầu tiên của thông điệp push. Tín hiệu RM-31 ở bất kỳ nguồn nào cũng buộc ghi mốc và xóa nợ, kể cả khi nguồn khác ghi mã khác. Nhắc hạn ở phần mô tả không kích hoạt mốc.',
    'Khi nhánh chỉ ghi số Issue hoặc mất metadata, CI ngoại tuyến chỉ biết mốc đã lưu. Nếu chưa ghi mốc và thiếu cả tín hiệu RM-31, bộ kiểm không thể tự biết thời điểm đội bắt đầu công việc. Thay đổi Settings không tự kích hoạt hạn.',
    'Trần theo D2 cho width @media là 6 (đạt #186), radius là 7 (đạt #226) và duration là 5 (đạt RM-19); @container có trần riêng 24. Các mục tiêu còn mở gồm tối đa 60 style động tại RM-17d và min-h-touch ≥ 90% khai báo 48 px.',
    'Danh sách cho phép dùng chung cho ' + code('@media') + ' (thang 6 mốc ' + code('{375,480,600,768,900,1024}px') + ') và ' + code('@container') + ' (thang 3 mốc ' + code('{17,36,50}rem') + '): chỉ miễn nợ khi nguồn là tệp CSS viết thường, không chú thích chen, mọi tổ tiên ' + code('@media') + '/' + code('@container') + ' có bề rộng đều chuẩn, và biểu thức bề rộng đúng dạng khoảng không hở ' + code('width < N') + ', ' + code('width >= N') + ' hoặc ' + code('N <= width < M') + ' (' + code('N < M') + '). Riêng ' + code('@media') + ' cho phép một hay nhiều vế cách nhau bằng dấu phẩy, mỗi vế nối bằng ' + code('and') + ' với tối đa một biểu thức ' + code('width') + ' (ít nhất một vế có ' + code('width') + ') và phần còn lại chỉ gồm ' + code('pointer') + ', ' + code('any-pointer') + ', ' + code('hover') + ', ' + code('any-hover') + ', ' + code('orientation') + ', ' + code('prefers-*') + ' (không media type, ' + code('not') + ', ' + code('only') + ', ' + code('or') + '); riêng ' + code('@container') + ' chỉ gồm tên tùy chọn và đúng một biểu thức ' + code('width') + ' (không ' + code('style()') + ', ' + code('not') + ', ' + code('or') + ', ' + code('and') + '). Mọi dạng khác (gồm ' + code('sm:') + '/' + code('max-sm:') + '/' + code('xl:') + '/' + code('2xl:') + ', biến thể Tailwind tùy ý, ' + code('@xs:') + '..' + code('@7xl:') + ', ' + code('@import') + ' kèm width và ' + code('inline-size') + ') vẫn bị tính là nợ và chặn; trần 6 mốc ' + code('@media') + ' và 24 mốc ' + code('@container') + ' giữ nguyên.',
  );
  return sections.join('\n\n') + '\n';
}

export function verifyCatalog(data, text) {
  if (catalog(data) !== text.replaceAll('\r\n', '\n')) throw Error('Danh mục token đã cũ. Chạy npm run ds:catalog');
}

if (isMainEntry(import.meta.url, process.argv[1])) {
  const data = await measure(readSources());
  if (process.argv.includes('--check')) {
    verifyCatalog(data, readFileSync(catalogFile, 'utf8'));
    console.log(`${catalogFile} khớp nguồn (${data.defs.size} token).`);
  } else writeFileSync(catalogFile, catalog(data));
}
