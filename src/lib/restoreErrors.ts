import { STORE_CHANGED_MESSAGE } from './storeGeneration';

const bytesIntVi = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const bytesOneDigitVi = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const bytesTwoDigitsVi = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatBytesVi(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${bytesIntVi.format(Math.trunc(bytes))} B`;
  }
  const kib = bytes / 1024;
  if (kib < 1024) {
    return `${bytesOneDigitVi.format(kib)} KiB`;
  }
  const mib = kib / 1024;
  if (mib < 1024) {
    return `${bytesOneDigitVi.format(mib)} MiB`;
  }
  return `${bytesTwoDigitsVi.format(mib / 1024)} GiB`;
}

export function extractErrorRawString(err: unknown): string {
  if (typeof err === 'string') {
    return err;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return String(err ?? '');
}

const SAFE_BOOK_LABEL_RE = /^[\p{L}\p{N} ._\-()&,'+–—]{1,120}$/u;

export function sanitizeBookLabel(raw: string): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean || clean.includes('..') || !SAFE_BOOK_LABEL_RE.test(clean)) {
    return 'tệp sách';
  }
  return clean;
}

export const RESTORE_CLEANUP_WARNING_VI =
  'Khôi phục đã hoàn tất nhưng chưa dọn được một số tệp tạm trên thiết bị. Dữ liệu đã được lưu an toàn; bạn có thể khởi động lại ứng dụng sau.';

const ANDROID_SAF_INTERRUPTED_MESSAGES: Record<string, string> = {
  backup_restore:
    'Chưa khôi phục gì. Android đã tải lại ứng dụng khi bạn đang chọn tệp. Hãy chọn lại tệp.',
  pdf_import:
    'Chưa nhập sách PDF nào. Android đã tải lại ứng dụng khi bạn đang chọn tệp. Hãy chọn lại tệp.',
  qbank_import:
    'Chưa nhập bộ câu hỏi nào. Android đã tải lại ứng dụng khi bạn đang chọn tệp. Hãy chọn lại tệp.',
  sync_import:
    'Chưa nhập gói đồng bộ nào. Android đã tải lại ứng dụng khi bạn đang chọn tệp. Hãy chọn lại tệp.',
  backup_export:
    'Chưa xuất bản sao lưu. Android đã tải lại ứng dụng khi bạn đang chọn nơi lưu. Tệp vừa tạo có thể trống và chưa phải bản sao lưu. Hãy xuất lại.',
  sync_export:
    'Chưa xuất gói đồng bộ. Android đã tải lại ứng dụng khi bạn đang chọn nơi lưu. Tệp vừa tạo có thể trống và chưa phải gói đồng bộ. Hãy xuất lại.',
  flashcard_image_pick:
    'Chưa thêm ảnh vào thẻ. Android đã tải lại ứng dụng khi bạn đang chọn ảnh nên thẻ đang soạn chưa lưu đã bị đóng. Hãy mở lại mục Thẻ ghi nhớ và chọn lại ảnh.',
  flashcard_image_capture:
    'Chưa thêm ảnh vào thẻ. Android đã tải lại ứng dụng khi bạn đang chụp ảnh nên thẻ đang soạn chưa lưu đã bị đóng. Hãy mở lại mục Thẻ ghi nhớ và chụp lại ảnh.',
};

export function formatAndroidSafInterruptedNotice(kind: string | null | undefined): string | null {
  if (!kind) return null;
  return Object.hasOwn(ANDROID_SAF_INTERRUPTED_MESSAGES, kind)
    ? ANDROID_SAF_INTERRUPTED_MESSAGES[kind]
    : null;
}

const androidSafPickerStartListeners = new Set<() => void>();

export function notifyAndroidSafPickerStart(): void {
  for (const listener of [...androidSafPickerStartListeners]) {
    listener();
  }
}

export function subscribeAndroidSafPickerStart(listener: () => void): () => void {
  androidSafPickerStartListeners.add(listener);
  return () => {
    androidSafPickerStartListeners.delete(listener);
  };
}

const restoreMessages = {
  exam_active: 'Đang có bài thi chưa kết thúc. Hãy nộp bài hoặc chờ hết giờ rồi thử lại.',
  storage_busy: 'Kho dữ liệu đang bận hoặc có tệp đang bị khóa. Hãy đóng tệp đang mở rồi thử lại.',
  preflight_superseded: 'Đã hủy lượt kiểm tra cũ. Hãy xem kết quả kiểm tra mới nhất.',
  restore_ticket_not_found: 'Phiếu xác nhận không còn hợp lệ hoặc đã được sử dụng. Hãy kiểm tra lại bản sao lưu.',
  restore_ticket_expired: 'Phiếu xác nhận đã hết hạn sau 10 phút. Hãy kiểm tra lại bản sao lưu.',
  restore_cancelled: 'Đã hủy khôi phục và giữ nguyên kho hiện tại. Hãy chọn lại bản sao lưu nếu muốn tiếp tục.',
  not_backup_qbank_zip: 'Đây là bộ câu hỏi GMHS. Hãy nhập ở Cài đặt, mục Bộ câu hỏi hoặc chọn tệp ZIP sao lưu toàn kho.',
  not_backup_sync_zip: 'Đây là gói đồng bộ. Hãy chọn tệp ZIP sao lưu toàn kho để khôi phục.',
  invalid_backup_archive: 'Tệp ZIP sao lưu không hợp lệ hoặc đã bị thay đổi. Hãy chọn bản sao lưu khác.',
  corrupt_backup_database: 'Dữ liệu trong bản sao lưu bị hỏng hoặc sai cấu trúc. Hãy chọn bản sao lưu khác.',
  unsupported_schema_version: 'Bản sao lưu dùng cấu trúc dữ liệu chưa được hỗ trợ. Hãy cập nhật ứng dụng hoặc chọn bản tương thích.',
  archive_changed_since_preflight: 'Tệp ZIP sao lưu đã thay đổi sau khi kiểm tra. Hãy kiểm tra lại tệp trước khi khôi phục.',
  live_store_changed_recheck: 'Dữ liệu trên máy vừa thay đổi. Hãy kiểm tra lại để xem đối chiếu mới nhất.',
  insufficient_disk_space: 'Thiết bị không đủ dung lượng trống. Hãy giải phóng dung lượng rồi thử lại.',
  pre_restore_backup_failed: 'Không tạo hoặc xác minh được bản sao lưu trước khi khôi phục. Kho hiện tại được giữ nguyên. Hãy kiểm tra dung lượng trống rồi thử lại.',
  overwrite_ack_required: 'Kho hiện tại cần xác nhận ghi đè. Hãy đánh dấu ô xác nhận nếu bạn muốn thay thế dữ liệu.',
  rescue_copy_failed: 'Không sao chép được kho đang bị khóa. Dữ liệu gốc chưa thay đổi. Hãy kiểm tra dung lượng trống rồi thử lại.',
  rescue_commit_failed: 'Không ghi được dữ liệu cứu hộ. Bản sao vẫn được giữ nguyên. Hãy giữ lại bản sao và liên hệ hỗ trợ.',
  reserved_backup_name: 'Tên hoặc nơi lưu tệp được dành riêng cho ứng dụng. Hãy chọn tên khác và lưu ngoài thư mục dữ liệu.',
  swap_failed_rolled_back: 'Khôi phục không thành công. Đã hoàn nguyên kho ban đầu. Hãy đóng các tệp đang mở rồi thử lại.',
  rollback_failed_rescue_preserved: 'Không thể hoàn nguyên kho dữ liệu. Ứng dụng đã khóa ghi và chuyển sang chế độ Cứu hộ. Hãy giữ nguyên thư mục cứu hộ và liên hệ hỗ trợ.',
  recovery_required: 'Kho dữ liệu đang bị khóa ở chế độ Cứu hộ. Hãy chọn bản sao lưu đã xác minh hoặc tệp ZIP sao lưu toàn kho để khôi phục.',
  book_pdf_missing: 'Không tìm thấy tệp PDF gốc của sách trên thiết bị. Hãy kiểm tra lại hoặc nhập lại tệp PDF.',
  book_pdf_mismatch: 'Nội dung tệp PDF không khớp với sách trong kho. Hãy chọn đúng bản PDF gốc rồi nhập lại.',
  stale_store_generation: 'Kho dữ liệu vừa chuyển sang thế hệ mới sau khi khôi phục. Hãy mở lại sách hoặc tải lại danh sách.',
};

export const RESTORE_ERROR_CODES = Object.keys(restoreMessages) as (keyof typeof restoreMessages)[];

const importMessages = {
  invalid_zip: 'Tệp ZIP không hợp lệ hoặc đã bị hỏng. Hãy tải lại gói GMHS hoặc chọn tệp ZIP khác.',
  picker: 'Không mở được hộp thoại chọn tệp. Hãy thử lại hoặc nhập đường dẫn đến tệp ZIP.',
  open_dialog: 'Không mở được hộp thoại chọn tệp. Hãy mở lại ứng dụng rồi chọn tệp một lần nữa.',
  too_many_files: 'Đã chọn quá nhiều tệp cùng lúc. Hãy chọn ít tệp hơn mỗi lượt.',
  encrypted_entry: 'Gói ZIP có tệp được mã hóa. Hãy chọn gói GMHS không đặt mật khẩu.',
  unsupported_compression: 'Cách nén của tệp ZIP chưa được hỗ trợ. Hãy chọn gói GMHS gốc.',
  archive_size: 'Kích thước gói ZIP không hợp lệ. Hãy kiểm tra lại tệp hoặc chọn gói khác.',
  invalid_archive: 'Cấu trúc gói GMHS không hợp lệ. Hãy chọn tệp ZIP gốc, chưa giải nén hoặc chỉnh sửa.',
  invalid_content: 'Nội dung bộ câu hỏi GMHS không hợp lệ. Hãy tải lại bộ câu hỏi từ nguồn cung cấp.',
  invalid_image: 'Hình minh họa trong gói GMHS không hợp lệ. Hãy chọn bản đầy đủ của bộ câu hỏi.',
  installed: 'Bộ câu hỏi đã có trên máy. Hãy mở Bàn học để sử dụng.',
  conflict: 'Kho đã có bộ câu hỏi khác cùng phiên bản. Hãy kiểm tra nguồn và chọn đúng gói cập nhật.',
  downgrade: 'Gói GMHS cũ hơn bộ câu hỏi trên máy. Hãy chọn phiên bản mới hơn.',
  invalid_pdf: 'Tệp không đúng định dạng PDF hoặc đã bị hỏng. Hãy tải lại hoặc chọn tệp PDF khác.',
  pdf_engine: 'Không thể mở tệp PDF. Hãy kiểm tra xem tệp có bị hỏng hoặc cần mật khẩu rồi chọn lại.',
  pdf_unavailable: 'Không khởi động được trình đọc PDF. Hãy mở lại ứng dụng rồi thử lại.',
  local_file: 'Không đọc được tệp đã chọn. Hãy lưu tệp vào bộ nhớ trong và chọn lại từ mục Tải xuống.',
  path: 'Không truy cập được tệp. Hãy chọn lại tệp gốc trên máy và kiểm tra quyền đọc.',
  storage: 'Không ghi được dữ liệu vào kho. Hãy kiểm tra dung lượng trống và quyền ghi rồi thử lại.',
  too_large: 'Tệp vượt quá giới hạn dung lượng. Hãy chọn tệp nhỏ hơn.',
  gmhs: 'Không nhập được bộ câu hỏi. Hãy kiểm tra tệp ZIP của gói GMHS rồi thử lại.',
  pdf: 'Không nhập được sách. Hãy kiểm tra tệp PDF hoặc chọn tệp khác.',
  builtin: 'Không nạp được gói đi kèm. Hãy nhấn “Làm mới” để kiểm tra lại.',
  builtin_conflict: 'Kho đã có phiên bản khác. Hãy dùng bộ câu hỏi hiện có hoặc chọn đúng gói cập nhật.',
  builtin_invalid: 'Gói đi kèm không có hoặc không hợp lệ. Hãy chọn tệp ZIP của bộ câu hỏi GMHS.',
};

const contextMessages = {
  oauth_cancelled: 'Đã hủy đăng nhập Google Drive. Hãy bấm đăng nhập lại nếu muốn tiếp tục.',
  oauth_not_configured: 'Ứng dụng chưa được cấu hình đăng nhập Google Drive. Hãy xem hướng dẫn cấu hình hoặc dùng gói đồng bộ ngoại tuyến.',
  paused_after_restore: 'Đồng bộ đang tạm dừng sau khi khôi phục. Hãy xác nhận tiếp tục đồng bộ rồi thử lại.',
  auth_required: 'Phiên đăng nhập Google Drive đã hết hạn hoặc không hợp lệ. Hãy đăng nhập lại rồi thử lại.',
  oauth_failed: 'Không thể đăng nhập Google Drive lúc này. Hãy kiểm tra kết nối mạng và đăng nhập lại.',
  saf_write: 'Không ghi được tệp ra vị trí đã chọn. Hãy chọn lại thư mục lưu trên máy và kiểm tra dung lượng trống.',
  unsupported_platform: 'Tính năng này chưa được hỗ trợ trên thiết bị hiện tại. Hãy thử lại trên nền tảng được hỗ trợ.',
  digest_mismatch: 'Nội dung tệp đồng bộ không khớp mã kiểm tra toàn vẹn. Hãy kiểm tra mạng và thử tải lại.',
  forbidden_content: 'Gói đồng bộ chứa nội dung không hợp lệ hoặc không được hỗ trợ. Hãy kiểm tra lại gói rồi thử lại.',
  missing_blob: 'Gói đồng bộ thiếu tệp dữ liệu cần thiết. Hãy đồng bộ lại từ thiết bị gốc rồi thử lại.',
  unsafe_url: 'Địa chỉ máy chủ đồng bộ không hợp lệ. Hãy cập nhật ứng dụng rồi thử lại.',
  window_closed: 'Cửa sổ thao tác đã đóng trước khi hoàn tất. Hãy mở lại và thử lại.',
  drive_network: 'Không thể kết nối hoặc đồng bộ với Google Drive lúc này. Hãy kiểm tra kết nối mạng rồi thử lại.',
  invalid_sync: 'Gói đồng bộ không hợp lệ hoặc đã bị hỏng. Hãy kiểm tra lại gói rồi thử lại.',
  generic: 'Không thể hoàn tất thao tác. Hãy kiểm tra tệp đã chọn rồi thử lại.',
};

// Danh sách cho phép toàn chuỗi các câu tiếng Việt do chính mã Rust/Kotlin/UI của ứng dụng sinh ra.
const APP_VIETNAMESE_MESSAGES = new Set<string>([
  STORE_CHANGED_MESSAGE,
  ...Object.values(restoreMessages),
  ...Object.values(importMessages),
  ...Object.values(contextMessages),
  RESTORE_CLEANUP_WARNING_VI,
  // crates/ash-sync/src/drive.rs (OSCE & Sổ tay + tải lên Google Drive)
  'OSCE & Sổ tay: Đã đồng bộ v1. Chưa thể đồng bộ học liệu, hãy thử lại.',
  'OSCE & Sổ tay: Còn học liệu chưa gửi. Hãy đồng bộ trước khi tải lại.',
  'OSCE & Sổ tay: Có học liệu mới trong lúc tải lại, hãy đồng bộ trước.',
  'OSCE & Sổ tay: Vượt dung lượng đồng bộ',
  'OSCE & Sổ tay: Sai SHA-256',
  'Đã đồng bộ v1. Chưa thể đồng bộ học liệu, hãy thử lại.',
  'Còn học liệu chưa gửi. Hãy đồng bộ trước khi tải lại.',
  'Có học liệu mới trong lúc tải lại, hãy đồng bộ trước.',
  'Địa chỉ phiên tải lên không hợp lệ.',
  'Tải lên bị gián đoạn. Hãy kiểm tra mạng và thử lại.',
  'Phiên tải lên đã hết hạn. Hãy tải lại sách.',
  'Drive không xác nhận tải lên.',
  'Kích thước tệp trên Drive không khớp.',
  'Drive trả về phạm vi dữ liệu không hợp lệ.',
  // src-tauri/src/commands/sync.rs, library/, flashcards.rs, qbank/preview.rs, runtime/state.rs & ash-android-bridge
  'Đang chờ một lần đăng nhập khác.',
  'Đã hủy đăng nhập Google.',
  'Đăng nhập Google Drive chỉ hỗ trợ trên Windows và Android',
  'Chưa hỗ trợ hộp thoại lưu tệp trên nền tảng này',
  'Chưa hỗ trợ hộp thoại chọn tệp trên nền tảng này',
  'Cửa sổ đăng nhập Google đã đóng. Vui lòng thử lại.',
  'Cửa sổ chọn tệp đã đóng. Vui lòng thử lại.',
  'Thông tin niêm phong không hợp lệ.',
  'Chưa thể giải niêm phong.',
  'Chưa thể giải niêm phong. Vui lòng thử lại.',
  'Liên kết ngoài không hợp lệ hoặc không được phép mở.',
  'Không tìm thấy ứng dụng hỗ trợ mở liên kết ngoài trên thiết bị.',
  'Không thể mở liên kết ngoài trong trình duyệt mặc định.',
  'Mở liên kết ngoài trực tiếp hiện hỗ trợ trên Windows và Android.',
  'Đang thi thử, không thể xem trước đáp án QBank.',
  'Vùng cắt không hợp lệ',
  'Hãy thu nhỏ vùng cắt.',
  'Hãy sửa thẻ trong trình chỉnh vùng che.',
  'Hãy lật lại thẻ trước khi chấm.',
  'Hãy kết thúc bài thi thử nháp trước khi mở phiên khác.',
  // src-tauri/src/commands/study/, studio.rs & crates/ash-core/src/flashcards
  'Hãy kết thúc hoặc đóng phiên luyện nháp trước.',
  'Hãy nộp bài thi thử trước khi luyện nháp.',
  'Không thể tạo phiên nháp.',
  'Không thể tạo phiên ôn cấp tốc.',
  'Hãy kết thúc bài thi trước.',
  'Danh sách đã thay đổi. Hãy chọn lại.',
  'Thẻ đã thay đổi.',
  'Giáo trình đã thay đổi.',
  'Nhóm đã thay đổi hoặc cần xác nhận xóa vùng.',
  'Dữ liệu thẻ ảnh không hợp lệ. Hãy khôi phục từ bản sao lưu.',
  'Hãy mở trạm OSCE.',
  'Bộ lọc không khớp loại nội dung.',
  'Chỉ gắn nhãn cho câu sai trong bài đã nộp.',
  // crates/ash-core/src/cram.rs, qbank/session.rs & qbank/session/practice.rs
  'Hãy kết thúc phiên đang mở.',
  'Chỉ hỗ trợ ôn thẻ từ bài thi thử chính thức đã nộp.',
  'Danh sách thẻ đã thay đổi. Hãy xem lại.',
  'Hãy mở lại hoặc đóng phiên nháp hiện tại.',
  'Lượt ôn đã thay đổi.',
  'Hãy lật thẻ trước.',
  'Danh sách câu hỏi ôn tập không được để trống.',
  'Không tìm thấy câu hỏi hợp lệ hoặc đang hoạt động trong danh sách đã chọn.',
  'Không phải bước của ca lâm sàng.',
  // crates/ash-android-bridge: AshMediaCapturePlugin.kt
  'Cửa sổ chọn hoặc chụp ảnh đã đóng. Vui lòng thử lại.',
  'Thiết bị không có ứng dụng camera khả dụng.',
  // src/features/workbench/sessionDrafts.ts, useWorkbenchSession.ts
  'Chưa lưu được đáp án hoặc cờ. Hãy thử lại để lưu trước khi tiếp tục.',
  'Không đủ dữ liệu để kiểm tra bài. Hãy thử lại.',
  'Phiên luyện nháp không còn khả dụng.',
  'Phiên đã thay đổi.',
  'Bài làm đã thay đổi. Hãy kiểm tra lại trước khi nộp.',
  // src/features/settings/SyncAndBackupPanel.tsx
  'Chưa kiểm tra được hàng đợi đồng bộ. Hãy thử lại.',
  'Trạng thái đồng bộ đã thay đổi. Hãy kiểm tra và xác nhận lại.',
]);

// Chỉ khớp toàn chuỗi các mẫu có phần biến số đã kiểm chặt ký tự.
const APP_VIETNAMESE_PATTERNS: readonly RegExp[] = [
  /^Không thể nạp ảnh trang \d+$/,
  /^Không thể nạp mảnh trang \d+ \(\d+_\d+\)$/,
  /^Kho hiện tại dùng cấu trúc dữ liệu(?: phiên bản \d+)? chưa được hỗ trợ\. Ứng dụng đã khóa ghi để bảo vệ dữ liệu\. Hãy cập nhật ứng dụng hoặc dùng chế độ cứu hộ với bản sao lưu tương thích\.$/,
  /^Bản sao lưu dùng cấu trúc dữ liệu phiên bản \d+ mới hơn\. Hãy cập nhật ứng dụng hoặc chọn bản tương thích\.$/,
  /^Cần ít nhất \d[\d.,]* (?:B|KiB|MiB|GiB), hiện còn \d[\d.,]* (?:B|KiB|MiB|GiB)\. Hãy giải phóng dung lượng rồi thử lại\.$/,
];

const fileAccessError = /^(io error|cannot inspect file|resolve path failed|empty or invalid file path|UNC paths|parent path|symlinked parent|target must be|Android path|(?:pdf engine error: )?PDF file not found)/i;
const filePickerError = /^(Win32 GetOpenFileNameW failed|join pick_\w+_dialog failed|Không mở được hộp thoại|file dialog|picker)/i;

interface ErrorContext {
  body: string;
  httpStatus: number | null;
  syncEnvelope: boolean;
  drive: boolean;
  oauth: boolean;
  bridge: boolean;
  bridgeCode: string | null;
}

const ENVELOPE_WRAPPERS: readonly [RegExp, (m: RegExpMatchArray, ctx: ErrorContext) => string][] = [
  [/^plugin invoke failed:\s*(.*)$/is, (m, c) => ((c.bridge = true), m[1])],
  [/^invoke rejected:\s*(.*)$/is, (m, c) => ((c.bridge = true), m[1])],
  [/^\[([A-Z0-9_]+)\](?:\s*-\s*(.*))?$/s, (m, c) => ((c.bridge = true), (c.bridgeCode = m[1]), m[2] ?? '')],
  [/^invalid sync envelope or archive:\s*(.*)$/is, (m, c) => ((c.syncEnvelope = true), m[1])],
  [/^Google Drive API error:\s*(.*)$/is, (m, c) => ((c.drive = true), m[1])],
  [/^HTTP request failed \(status=(\d+)\):\s*(.*)$/is, (m, c) => ((c.drive = true), (c.httpStatus = Number(m[1])), m[2])],
  [/^HTTP_ERROR:\s*(.*)$/is, (m, c) => ((c.drive = true), m[1])],
  [/^Google OAuth failed:\s*(.*)$/is, (m, c) => ((c.oauth = true), m[1])],
  [/^(?:library error|flashcard error|SRS error):\s*(.*)$/is, (m) => m[1]],
];

function unwrapErrorEnvelope(raw: string): ErrorContext {
  const ctx: ErrorContext = {
    body: raw.trim(),
    httpStatus: null,
    syncEnvelope: false,
    drive: false,
    oauth: false,
    bridge: false,
    bridgeCode: null,
  };
  for (let depth = 0; depth < 8; depth += 1) {
    let peeled = false;
    for (const [pattern, extract] of ENVELOPE_WRAPPERS) {
      const m = ctx.body.match(pattern);
      if (m) {
        ctx.body = extract(m, ctx).trim();
        peeled = true;
        break;
      }
    }
    if (!peeled) break;
  }
  return ctx;
}

function findRestoreCode(text: string): string | undefined {
  const head = text.split(':', 1)[0].trim();
  if (Object.hasOwn(restoreMessages, head)) return head;
  return RESTORE_ERROR_CODES.find(code => new RegExp(`(?:^|[^a-z0-9_])${code}(?:$|[^a-z0-9_])`).test(text));
}

export function parseRestoreErrorCode(err: unknown): string {
  const raw = extractErrorRawString(err).trim();
  const { body } = unwrapErrorEnvelope(raw);
  return findRestoreCode(body) ?? findRestoreCode(raw) ?? raw;
}

export function isStoreLockedError(err: unknown): boolean {
  const code = parseRestoreErrorCode(err);
  return (
    code === 'recovery_required' ||
    code === 'rollback_failed_rescue_preserved' ||
    code === 'unsupported_schema_version'
  );
}

function isAllowedAppVietnamese(text: string): boolean {
  return APP_VIETNAMESE_MESSAGES.has(text) || APP_VIETNAMESE_PATTERNS.some(pattern => pattern.test(text));
}

const CLASSIFIED_PATTERNS: readonly [RegExp, string][] = [
  [fileAccessError, importMessages.path],
  [filePickerError, importMessages.open_dialog],
  [/^oauth_cancelled\b|Google sign-in was cancelled/i, contextMessages.oauth_cancelled],
  [/^oauth_not_configured\b|Google OAuth client is not configured/i, contextMessages.oauth_not_configured],
  [/^paused_after_restore\b|sync is paused after backup restore/i, contextMessages.paused_after_restore],
  [/^(?:http_401|auth_required)\b|Google Drive sign-in or re-authorization is required|\binvalid_grant\b/i, contextMessages.auth_required],
  [/^(?:oauth_error|oauth_failed)\b/i, contextMessages.oauth_failed],
  [/vượt quá giới hạn|too large/i, importMessages.too_large],
  [/^(?:Lỗi ghi tệp ZIP qua SAF|Không thể mở đích lưu ZIP qua SAF|Thiếu đường dẫn tệp ZIP nguồn|Đường dẫn xuất ZIP không hợp lệ|Tên tệp ZIP không hợp lệ|Tệp ZIP nguồn không)/i, contextMessages.saf_write],
  [/^(?:Không nhận được URI|Không đọc được tệp|Hãy tải tệp|Lỗi sao chép|Lỗi tiếp nhận|remote uri)/i, importMessages.local_file],
  [/^Android bridge unavailable/i, contextMessages.unsupported_platform],
  [/(?:^|[\s:(])(?:database error|storage error|sqlite error)|SQLITE_/i, importMessages.storage],
  [/failed to bind PDFium|PDFium worker closed/i, importMessages.pdf_unavailable],
  [/PDFium render failed: Hãy thu nhỏ vùng cắt\.$/, 'Hãy thu nhỏ vùng cắt.'],
  [/PDFium render failed: Vùng cắt không hợp lệ$/, 'Vùng cắt không hợp lệ'],
  [/(?:^|[\s:(])(?:pdf engine error|PDFium render failed)/i, importMessages.pdf_engine],
  [/^sync digest mismatch\b|\b(?:digest mismatch|SHA-256 mismatch)\b/i, contextMessages.digest_mismatch],
  [/^forbidden sync content rejected:/i, contextMessages.forbidden_content],
  [/^missing required flashcard blob:/i, contextMessages.missing_blob],
  [/^unsafe sync URL rejected:/i, contextMessages.unsafe_url],
];

export function formatRestoreErrorVi(err: unknown, opts?: { startupContext?: boolean }): string {
  const raw = extractErrorRawString(err).trim();
  const ctx = unwrapErrorEnvelope(raw);
  const { body } = ctx;
  const code = parseRestoreErrorCode(raw);

  if (Object.hasOwn(restoreMessages, code)) {
    const [, first, second] = raw.slice(raw.indexOf(code)).split(':');
    if (code === 'unsupported_schema_version') {
      const version = /^\d+$/.test(first?.trim()) ? ' phiên bản ' + first.trim() : '';
      if (opts?.startupContext) {
        return `Kho hiện tại dùng cấu trúc dữ liệu${version} chưa được hỗ trợ. Ứng dụng đã khóa ghi để bảo vệ dữ liệu. Hãy cập nhật ứng dụng hoặc dùng chế độ cứu hộ với bản sao lưu tương thích.`;
      }
      if (version) return `Bản sao lưu dùng cấu trúc dữ liệu${version} mới hơn. Hãy cập nhật ứng dụng hoặc chọn bản tương thích.`;
    }
    if (code === 'insufficient_disk_space') {
      const required = Number(first);
      const available = Number(second);
      if (Number.isFinite(required) && required > 0 && Number.isFinite(available) && available >= 0) {
        return `Cần ít nhất ${formatBytesVi(required)}, hiện còn ${formatBytesVi(available)}. Hãy giải phóng dung lượng rồi thử lại.`;
      }
    }
    return restoreMessages[code as keyof typeof restoreMessages];
  }

  if (ctx.httpStatus === 401 || ctx.bridgeCode === 'SECRET_INVALID') return contextMessages.auth_required;
  if (ctx.bridge && (/\bENOSPC\b/i.test(body) || /không đủ dung lượng/i.test(body))) return restoreMessages.insufficient_disk_space;
  for (const [pattern, message] of CLASSIFIED_PATTERNS) {
    if (pattern.test(body)) return message;
  }
  if (ctx.oauth) return contextMessages.oauth_failed;
  if (isAllowedAppVietnamese(body)) return body;
  if (ctx.bridgeCode === 'ORIGIN_UNAVAILABLE') return contextMessages.window_closed;
  if (ctx.drive || ctx.httpStatus !== null || /\bHTTP\s+[45]\d\d\b/i.test(body)) return contextMessages.drive_network;
  if (ctx.syncEnvelope) return contextMessages.invalid_sync;
  return contextMessages.generic;
}

// Thiết lập phiên học so đúng câu này để hiện nút đặt lại bộ lọc.
export const NO_MATCHING_QUESTIONS_VI = 'Không có câu hỏi phù hợp. Hãy đổi nhóm hoặc đặt lại bộ lọc.';
export const FLASHCARD_IMAGE_TOO_LARGE_VI =
  'Ảnh vượt quá giới hạn 5 MiB. Vui lòng chọn tệp nhỏ hơn hoặc nén ảnh trước khi đính kèm.';

// Lỗi của SQLite, FlashcardError (flashcards/store.rs) và StudySessionError (qbank/session.rs).
const ACTION_PATTERNS: readonly [RegExp, string][] = [
  [/\bdatabase (?:table |schema )?is locked\b|\bSQLITE_(?:BUSY|LOCKED)\b/i, 'Kho dữ liệu đang bận. Hãy thử lại sau giây lát.'],
  [/\bdatabase or disk is full\b|\bSQLITE_FULL\b|\bENOSPC\b|\bos error (?:28|112)\b/i, restoreMessages.insufficient_disk_space],
  [/^no active questions matched\b/, NO_MATCHING_QUESTIONS_VI],
  [/^study session (?:not found|is not active)\b/, 'Phiên học này không còn mở. Hãy quay lại Bàn học và chọn phiên khác.'],
  [/^study session item \S+ has already been submitted$/, 'Câu này đã được nộp. Hãy mở lại phiên để xem kết quả.'],
  [/^study session item \S+ is locked until\b/, 'Hãy trả lời bước trước của ca lâm sàng rồi mới mở bước này.'],
  [/^exam sessions cannot be paused$/, 'Không thể tạm dừng bài thi thử.'],
  [/^flashcard deck still contains\b/, 'Bộ thẻ vẫn còn thẻ. Hãy chuyển hoặc xóa các thẻ đó trước khi xóa bộ.'],
  [/^cannot delete default flashcard deck$/, 'Không thể xóa bộ thẻ mặc định.'],
  [/^flashcard deck not found\b/, 'Bộ thẻ không còn trong kho. Hãy mở lại mục Thẻ ghi nhớ.'],
  [/^flashcard not found\b/, 'Thẻ không còn trong kho. Hãy mở lại mục Thẻ ghi nhớ.'],
  [/^flashcard media blob not found\b/, 'Không tìm thấy ảnh của thẻ trong kho. Hãy đính kèm lại ảnh.'],
  [/^source question not found\b/, 'Câu hỏi nguồn không còn trong kho nên chưa lưu được thẻ.'],
  [/^source highlight not found\b/, 'Đoạn đánh dấu nguồn không còn trong sách nên chưa lưu được thẻ.'],
  [/^flashcard image exceeds maximum size\b/, FLASHCARD_IMAGE_TOO_LARGE_VI],
  [/^flashcard image dimensions\b/, 'Kích thước ảnh không phù hợp. Hãy chọn ảnh khác.'],
  [/^invalid flashcard image:/, 'Không đọc được ảnh. Hãy chọn tệp PNG, JPEG hoặc WebP khác.'],
  [/^invalid cloze template: cloze_template must be\b/, 'Nội dung điền khuyết cần từ 1 đến 8.000 ký tự.'],
  [/^invalid cloze template:/, 'Phần điền khuyết chưa hợp lệ. Hãy kiểm tra lại các chỗ trống trong thẻ.'],
  [/^invalid flashcard input: deck name\b/, 'Tên bộ thẻ cần từ 1 đến 120 ký tự.'],
  [/^invalid flashcard input: deck description\b/, 'Mô tả bộ thẻ dài quá 500 ký tự.'],
  [/^invalid flashcard input: flashcard front\b/, 'Mặt trước cần từ 1 đến 8.000 ký tự.'],
  [/^invalid flashcard input: flashcard back\b/, 'Mặt sau dài quá 8.000 ký tự.'],
  [/^invalid flashcard input: flashcard extra_note\b/, 'Ghi chú dài quá 4.000 ký tự.'],
  [/^invalid flashcard input: cannot review a suspended\b/, 'Thẻ đang tạm hoãn nên chưa chấm được.'],
];

/**
 * Lỗi của một thao tác học tập (thẻ, phiên học, tra cứu). Không nhận ra nguyên nhân thì báo
 * `fallback`, tức đúng việc vừa hỏng, thay vì đoán rằng kho không ghi được hay tệp có lỗi.
 */
export function formatActionErrorVi(err: unknown, fallback: string): string {
  const raw = extractErrorRawString(err).trim();
  if (Object.hasOwn(restoreMessages, parseRestoreErrorCode(raw))) return formatRestoreErrorVi(raw);
  const { body } = unwrapErrorEnvelope(raw);
  const detail = body.replace(/^invalid (?:flashcard (?:input|image)|study session input):\s*/, '');
  if (isAllowedAppVietnamese(detail)) return detail;
  return ACTION_PATTERNS.find(([pattern]) => pattern.test(body))?.[1] ?? fallback;
}

// Chỉ phân loại nguyên nhân. Chi tiết từ hệ điều hành có thể chứa đường dẫn cá nhân.
export function formatImportErrorVi(err: unknown, kind: 'gmhs' | 'pdf' | 'builtin'): string {
  const raw = extractErrorRawString(err)
    .trim()
    .replace(/^plugin invoke failed:\s*/i, '')
    .replace(/^\[[A-Z0-9_]+\]\s*-\s*/, '');
  if (raw === STORE_CHANGED_MESSAGE) return STORE_CHANGED_MESSAGE;
  const code = parseRestoreErrorCode(raw);
  if (Object.hasOwn(restoreMessages, code)) return formatRestoreErrorVi(raw);
  if (kind === 'builtin') {
    if (raw === 'builtin_installed') return importMessages.installed;
    if (raw === 'builtin_conflict') return importMessages.builtin_conflict;
    if (raw === 'builtin_invalid' || raw === 'builtin_unavailable') return importMessages.builtin_invalid;
    return importMessages.builtin;
  }
  if (/vượt quá giới hạn|too large/i.test(raw)) return importMessages.too_large;
  if (/^(Không nhận được URI|Không đọc được tệp|Hãy tải tệp|Lỗi sao chép|remote uri)/i.test(raw)) return importMessages.local_file;
  if (/^(database error|storage error)/i.test(raw)) return importMessages.storage;
  if (fileAccessError.test(raw)) return importMessages.path;
  if (filePickerError.test(raw)) return kind === 'gmhs' ? importMessages.picker : importMessages.open_dialog;
  if (kind === 'pdf') {
    if (/^Đã chọn quá nhiều tệp/i.test(raw)) return importMessages.too_many_files;
    if (/invalid PDF|missing %PDF|PDF không hợp lệ/i.test(raw)) return importMessages.invalid_pdf;
    if (/failed to bind PDFium|PDFium worker closed/i.test(raw)) return importMessages.pdf_unavailable;
    if (/pdf engine error|PDFium render failed/i.test(raw)) return importMessages.pdf_engine;
    return importMessages.pdf;
  }
  const reason = raw.replace(/^invalid GMHS archive:\s*/i, '');
  switch (reason) {
    case 'ZIP không hợp lệ':
    case 'invalid_zip':
    case 'invalid_zip_entry':
    case 'corrupt_entry':
      return importMessages.invalid_zip;
    case 'encrypted_entry':
    case 'archive_size':
    case 'unsupported_compression':
      return importMessages[reason];
  }
  if (reason !== raw) return importMessages.invalid_archive;
  if (/^invalid (JSON in GMHS archive|GMHS payload)/i.test(raw)) return importMessages.invalid_content;
  if (/^invalid SVG asset/i.test(raw)) return importMessages.invalid_image;
  if (raw === 'GMHS package is already installed') return importMessages.installed;
  if (raw.startsWith('GMHS catalog edition conflict')) return importMessages.conflict;
  if (raw.startsWith('GMHS catalog edition downgrade')) return importMessages.downgrade;
  return importMessages.gmhs;
}
