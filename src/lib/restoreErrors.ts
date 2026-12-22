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

const restoreMessages = {
  exam_active: 'Đang có bài thi chưa kết thúc. Hãy nộp bài hoặc chờ hết giờ rồi thử lại.',
  storage_busy: 'Kho dữ liệu đang bận hoặc có tệp đang bị khóa. Hãy đóng tệp đang mở rồi thử lại.',
  preflight_superseded: 'Đã hủy lượt kiểm tra cũ. Hãy xem kết quả kiểm tra mới nhất.',
  restore_ticket_not_found: 'Phiếu xác nhận không còn hợp lệ hoặc đã được sử dụng. Hãy kiểm tra lại bản sao lưu.',
  restore_ticket_expired: 'Phiếu xác nhận đã hết hạn sau 10 phút. Hãy kiểm tra lại bản sao lưu.',
  restore_cancelled: 'Đã hủy khôi phục và giữ nguyên kho hiện tại. Hãy chọn lại bản sao lưu nếu muốn tiếp tục.',
  not_backup_qbank_zip: 'Đây là bộ câu hỏi GMHS. Hãy nhập ở mục Học liệu hoặc chọn tệp ZIP sao lưu toàn kho.',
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

// Kiểm tra đường dẫn và hộp thoại chọn tệp diễn ra trước cả nhập lẫn khôi phục.
const fileAccessError = /^(io error|cannot inspect file|resolve path failed|empty or invalid file path|UNC paths|parent path|symlinked parent|target must be|Android path|(?:pdf engine error: )?PDF file not found)/i;
const filePickerError = /^(Win32 GetOpenFileNameW failed|join pick_\w+_dialog failed|Không mở được hộp thoại|file dialog|picker)/i;
const vietnameseDiacriticRe = /[À-ÃÈ-ÊÌ-ÍÒ-ÕÙ-ÚÝà-ãè-êì-íò-õù-úýĂăĐđĨĩŨũƠơƯưẠ-ỹ]/;
const technicalExceptionNameRe = /\b[A-Z][A-Za-z0-9]*(?:Exception|Error)\b/;
// Chặn tiền tố kỹ thuật, URI (content://, file://, http(s)://), Bearer/token bí mật,
// mã os error, gói java.* / android.*, đường dẫn và mã snake_case ở bất kỳ vị trí nào trong câu.
const rawTechnicalLeakRe = new RegExp(
  [
    '\\b(?:plugin invoke failed|invoke rejected|Google Drive API error|Google OAuth failed|HTTP request failed|forbidden sync content rejected|sync digest mismatch|missing required flashcard blob|unsafe sync URL rejected|Android bridge unavailable|io error|database error|storage error|json error|flashcard error|library error|SRS error|pdf engine error|sqlite error|jni error|failed to|cannot|unable to)\\b',
    '\\b(?:join\\s+[a-z0-9_]+\\s+failed|invalid\\s+[a-z][a-z0-9_-]*|panic(?:ked)?|thread\\s+\'[^\']*\'\\s+panicked)\\b',
    '(?:^|[\\s:(\\[;,-])(?:error|err):',
    '\\b(?:WinHTTP|Win32|CommDlgExtendedError|HTTP_ERROR|AUTH_REQUIRED|OAUTH_CANCELLED|OAUTH_FAILED|OAUTH_NOT_CONFIGURED|ORIGIN_UNAVAILABLE|SECRET_INVALID|RESULT_PENDING)\\b',
    '\\bHTTP\\s+[45]\\d\\d\\b',
    '\\bstatus=\\d{3}\\b',
    '(?:content|file|https?|android-app):\\/\\/',
    '\\bBearer\\b',
    '\\bAuthorization\\s*:',
    '\\bya29\\.[A-Za-z0-9._-]+',
    '\\bGOCSPX-[A-Za-z0-9._-]+',
    '\\bAIza[0-9A-Za-z_-]{10,}',
    '\\b(?:access_token|refresh_token|client_secret)\\b',
    '\\bos error(?:\\s+\\d+)?\\b',
    '\\b(?:java|javax|android|androidx|kotlin|kotlinx|com\\.google|org\\.json)\\.[A-Za-z0-9_.$]+',
    '[a-zA-Z]:\\\\|\\\\\\\\',
    '(?:^|[\\s:(])(?:\\.\\.?\\/|\\/[a-zA-Z0-9._-]+)',
    '[a-zA-Z0-9._-]+\\/[a-zA-Z0-9._-]+\\.[a-zA-Z0-9]+',
    '(?:^|[\\s:(])[a-z][a-z0-9._-]*\\/[a-z][a-z0-9._-]*',
    '\\b[a-z]+_[a-z0-9_]+\\b',
    '\\b(?:SQLite|SQLITE_[A-Z]+|rusqlite|tauri|tokio|reqwest|Errno|ENOENT|EACCES|EBUSY|ENOSPC|EPERM|AndroidKeyStore|FileProvider|HttpsURLConnection)\\b',
    '%PDF',
  ].join('|'),
  'i',
);

interface UnwrappedError {
  body: string;
  httpStatus: number | null;
  fromSyncEnvelope: boolean;
  fromDriveApi: boolean;
  fromOAuth: boolean;
  fromBridge: boolean;
  bridgeCode: string | null;
}

function unwrapErrorEnvelope(raw: string): UnwrappedError {
  let body = raw.trim();
  let httpStatus: number | null = null;
  let fromSyncEnvelope = false;
  let fromDriveApi = false;
  let fromOAuth = false;
  let fromBridge = false;
  let bridgeCode: string | null = null;

  for (let depth = 0; depth < 8; depth += 1) {
    let matched: RegExpMatchArray | null;
    if ((matched = body.match(/^plugin invoke failed:\s*(.*)$/is))) {
      fromBridge = true;
      body = matched[1].trim();
      continue;
    }
    if ((matched = body.match(/^invoke rejected:\s*(.*)$/is))) {
      fromBridge = true;
      body = matched[1].trim();
      continue;
    }
    if ((matched = body.match(/^\[([A-Z0-9_]+)\](?:\s*-\s*(.*))?$/s))) {
      fromBridge = true;
      bridgeCode = matched[1];
      body = (matched[2] ?? '').trim();
      continue;
    }
    if ((matched = body.match(/^invalid sync envelope or archive:\s*(.*)$/is))) {
      fromSyncEnvelope = true;
      body = matched[1].trim();
      continue;
    }
    if ((matched = body.match(/^Google Drive API error:\s*(.*)$/is))) {
      fromDriveApi = true;
      body = matched[1].trim();
      continue;
    }
    if ((matched = body.match(/^HTTP request failed \(status=(\d+)\):\s*(.*)$/is))) {
      httpStatus = Number(matched[1]);
      fromDriveApi = true;
      body = matched[2].trim();
      continue;
    }
    if ((matched = body.match(/^HTTP_ERROR:\s*(.*)$/is))) {
      fromDriveApi = true;
      body = matched[1].trim();
      continue;
    }
    if ((matched = body.match(/^Google OAuth failed:\s*(.*)$/is))) {
      fromOAuth = true;
      body = matched[1].trim();
      continue;
    }
    if ((matched = body.match(/^(?:library error|flashcard error|SRS error):\s*(.*)$/is))) {
      body = matched[1].trim();
      continue;
    }
    break;
  }

  return {
    body,
    httpStatus,
    fromSyncEnvelope,
    fromDriveApi,
    fromOAuth,
    fromBridge,
    bridgeCode,
  };
}

function isSafeVietnameseMessage(raw: string): boolean {
  return (
    Boolean(raw) &&
    vietnameseDiacriticRe.test(raw) &&
    !rawTechnicalLeakRe.test(raw) &&
    !technicalExceptionNameRe.test(raw)
  );
}

export function parseRestoreErrorCode(err: unknown): string {
  const raw = extractErrorRawString(err).trim();
  const { body } = unwrapErrorEnvelope(raw);
  const head = body.split(':', 1)[0].trim();
  if (Object.hasOwn(restoreMessages, head)) return head;
  return (
    RESTORE_ERROR_CODES.find(code => body.includes(code)) ??
    RESTORE_ERROR_CODES.find(code => raw.includes(code)) ??
    raw
  );
}

export function isStoreLockedError(err: unknown): boolean {
  const code = parseRestoreErrorCode(err);
  return (
    code === 'recovery_required' ||
    code === 'rollback_failed_rescue_preserved' ||
    code === 'unsupported_schema_version'
  );
}

export function formatRestoreErrorVi(err: unknown, opts?: { startupContext?: boolean }): string {
  const raw = extractErrorRawString(err).trim();
  const unwrapped = unwrapErrorEnvelope(raw);
  const { body, httpStatus, fromSyncEnvelope, fromDriveApi, fromOAuth, fromBridge, bridgeCode } = unwrapped;
  const code = parseRestoreErrorCode(raw);
  if (!Object.hasOwn(restoreMessages, code)) {
    if (fileAccessError.test(body)) return importMessages.path;
    if (filePickerError.test(body)) return importMessages.open_dialog;
    if (/^oauth_cancelled\b|Google sign-in was cancelled/i.test(body)) {
      return 'Đã hủy đăng nhập Google Drive. Hãy bấm đăng nhập lại nếu muốn tiếp tục.';
    }
    if (/^oauth_not_configured\b|Google OAuth client is not configured/i.test(body)) {
      return 'Ứng dụng chưa được cấu hình đăng nhập Google Drive. Hãy xem hướng dẫn cấu hình hoặc dùng gói đồng bộ ngoại tuyến.';
    }
    if (/^paused_after_restore\b|sync is paused after backup restore/i.test(body)) {
      return 'Đồng bộ đang tạm dừng sau khi khôi phục. Hãy xác nhận tiếp tục đồng bộ rồi thử lại.';
    }
    if (
      /^(?:http_401|auth_required)\b|Google Drive sign-in or re-authorization is required|\binvalid_grant\b/i.test(body) ||
      httpStatus === 401 ||
      bridgeCode === 'SECRET_INVALID'
    ) {
      return 'Phiên đăng nhập Google Drive đã hết hạn hoặc không hợp lệ. Hãy đăng nhập lại rồi thử lại.';
    }
    if (/^(?:oauth_error|oauth_failed)\b/i.test(body) || fromOAuth) {
      return 'Không thể đăng nhập Google Drive lúc này. Hãy kiểm tra kết nối mạng và đăng nhập lại.';
    }
    if (fromBridge && (/\bENOSPC\b/i.test(body) || /không đủ dung lượng/i.test(body))) {
      return restoreMessages.insufficient_disk_space;
    }
    if (/vượt quá giới hạn|too large/i.test(body)) {
      return importMessages.too_large;
    }
    if (/^(?:Lỗi ghi tệp ZIP qua SAF|Không thể mở đích lưu ZIP qua SAF|Thiếu đường dẫn tệp ZIP nguồn|Đường dẫn xuất ZIP không hợp lệ|Tên tệp ZIP không hợp lệ|Tệp ZIP nguồn không)/i.test(body)) {
      return 'Không ghi được tệp ra vị trí đã chọn. Hãy chọn lại thư mục lưu trên máy và kiểm tra dung lượng trống.';
    }
    if (/^(?:Không nhận được URI|Không đọc được tệp|Hãy tải tệp|Lỗi sao chép|Lỗi tiếp nhận|remote uri)/i.test(body)) {
      return importMessages.local_file;
    }
    if (/^Android bridge unavailable/i.test(body)) {
      return 'Tính năng này chưa được hỗ trợ trên thiết bị hiện tại. Hãy thử lại trên nền tảng được hỗ trợ.';
    }
    if (/(?:^|[\s:(])(?:database error|storage error|sqlite error)|SQLITE_/i.test(body)) return importMessages.storage;
    if (/failed to bind PDFium|PDFium worker closed/i.test(body)) return importMessages.pdf_unavailable;
    if (/(?:^|[\s:(])(?:pdf engine error|PDFium render failed)/i.test(body)) return importMessages.pdf_engine;
    if (/^sync digest mismatch\b|\b(?:digest mismatch|SHA-256 mismatch)\b/i.test(body)) {
      return 'Nội dung tệp đồng bộ không khớp mã kiểm tra toàn vẹn. Hãy kiểm tra mạng và thử tải lại.';
    }
    if (/^forbidden sync content rejected:/i.test(body)) {
      return 'Gói đồng bộ chứa nội dung không hợp lệ hoặc không được hỗ trợ. Hãy kiểm tra lại gói rồi thử lại.';
    }
    if (/^missing required flashcard blob:/i.test(body)) {
      return 'Gói đồng bộ thiếu tệp dữ liệu cần thiết. Hãy đồng bộ lại từ thiết bị gốc rồi thử lại.';
    }
    if (/^unsafe sync URL rejected:/i.test(body)) {
      return 'Địa chỉ máy chủ đồng bộ không hợp lệ. Hãy cập nhật ứng dụng rồi thử lại.';
    }
    // Sau khi bóc vỏ SyncError/BridgeError/plugin invoke, giữ lại thông báo tiếng Việt an toàn (OSCE, tải lên, cửa sổ đóng); chặn mọi chuỗi lộ chi tiết kỹ thuật.
    if (isSafeVietnameseMessage(body)) return body;
    if (bridgeCode === 'ORIGIN_UNAVAILABLE') {
      return 'Cửa sổ thao tác đã đóng trước khi hoàn tất. Hãy mở lại và thử lại.';
    }
    if (fromDriveApi || httpStatus !== null || /\bHTTP\s+[45]\d\d\b/i.test(body)) {
      return 'Không thể kết nối hoặc đồng bộ với Google Drive lúc này. Hãy kiểm tra kết nối mạng rồi thử lại.';
    }
    if (fromSyncEnvelope) {
      return 'Gói đồng bộ không hợp lệ hoặc đã bị hỏng. Hãy kiểm tra lại gói rồi thử lại.';
    }
    return 'Không thể hoàn tất thao tác. Hãy kiểm tra tệp đã chọn rồi thử lại.';
  }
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

// Chỉ phân loại nguyên nhân. Chi tiết từ hệ điều hành có thể chứa đường dẫn cá nhân.
export function formatImportErrorVi(err: unknown, kind: 'gmhs' | 'pdf' | 'builtin'): string {
  const raw = extractErrorRawString(err)
    .trim()
    .replace(/^plugin invoke failed:\s*/i, '')
    .replace(/^\[[A-Z0-9_]+\]\s*-\s*/, '');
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
