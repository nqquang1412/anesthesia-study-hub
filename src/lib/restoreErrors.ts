export function formatBytesVi(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  if (mb < 1024) {
    return `${mb.toFixed(1)} MB`;
  }
  return `${(mb / 1024).toFixed(2)} GB`;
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

const KNOWN_ERROR_PREFIXES = [
  'exam_active',
  'storage_busy',
  'preflight_superseded',
  'restore_ticket_not_found',
  'restore_ticket_expired',
  'restore_cancelled',
  'not_backup_qbank_zip',
  'not_backup_sync_zip',
  'invalid_backup_archive',
  'corrupt_backup_database',
  'unsupported_schema_version',
  'archive_changed_since_preflight',
  'live_store_changed_recheck',
  'insufficient_disk_space',
  'pre_restore_backup_failed',
  'overwrite_ack_required',
  'rescue_copy_failed',
  'rescue_commit_failed',
  'reserved_backup_name',
  'swap_failed_rolled_back',
  'rollback_failed_rescue_preserved',
  'recovery_required',
  'book_pdf_missing',
  'book_pdf_mismatch',
  'stale_store_generation',
] as const;

export function parseRestoreErrorCode(err: unknown): string {
  const raw = extractErrorRawString(err).trim();
  const colonIdx = raw.indexOf(':');
  const head = colonIdx >= 0 ? raw.slice(0, colonIdx).trim() : raw;
  if ((KNOWN_ERROR_PREFIXES as readonly string[]).includes(head)) {
    return head;
  }
  for (const prefix of KNOWN_ERROR_PREFIXES) {
    if (raw.includes(prefix)) {
      return prefix;
    }
  }
  return raw;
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
  const code = parseRestoreErrorCode(err);
  const parts = raw.split(':');

  switch (code) {
    case 'exam_active':
      return 'Đang có bài thi (Exam) chưa kết thúc. Hãy nộp bài hoặc chờ hết giờ trước khi thao tác sao lưu hoặc khôi phục.';
    case 'storage_busy':
      return 'Hệ thống lưu trữ đang bận hoặc có tệp đang bị khóa bởi tác vụ khác. Hãy đóng tệp đang mở rồi thử lại.';
    case 'preflight_superseded':
      return 'Đã có lượt kiểm tra bản sao lưu mới hơn; yêu cầu cũ đã được hủy an toàn.';
    case 'restore_ticket_not_found':
      return 'Phiếu xác nhận khôi phục không còn hợp lệ hoặc đã được sử dụng. Hãy kiểm tra lại bản sao lưu.';
    case 'restore_ticket_expired':
      return 'Phiếu xác nhận khôi phục đã hết hạn (10 phút). Hãy kiểm tra lại bản sao lưu trước khi tiếp tục.';
    case 'restore_cancelled':
      return 'Đã hủy khôi phục dữ liệu theo yêu cầu. Kho hiện tại được giữ nguyên.';
    case 'not_backup_qbank_zip':
      return 'Tệp vừa chọn là gói bộ câu hỏi GMHS (.zip), không phải gói sao lưu toàn kho.';
    case 'not_backup_sync_zip':
      return 'Tệp vừa chọn là gói đồng bộ Sync cục bộ, không phải gói sao lưu toàn kho.';
    case 'invalid_backup_archive':
      return 'Tệp ZIP sao lưu không hợp lệ hoặc sai chữ ký toàn vẹn.';
    case 'corrupt_backup_database':
      return 'Cơ sở dữ liệu SQLite bên trong bản sao lưu bị hỏng hoặc không đáp ứng cấu trúc an toàn.';
    case 'unsupported_schema_version': {
      const ver = parts[1]?.trim();
      if (opts?.startupContext) {
        return ver
          ? `Kho dữ liệu hiện tại dùng cấu trúc phiên bản ${ver}, mới hơn phiên bản ứng dụng này. Hệ thống đã khóa ghi để bảo vệ dữ liệu; bạn chỉ có thể dùng chế độ cứu hộ với bản sao lưu tương thích.`
          : 'Kho dữ liệu hiện tại dùng cấu trúc mới hơn phiên bản ứng dụng này. Hệ thống đã chuyển sang chế độ cứu hộ.';
      }
      return ver
        ? `Bản sao lưu dùng cấu trúc dữ liệu phiên bản ${ver}, mới hơn phiên bản ứng dụng đang hỗ trợ. Hãy cập nhật ứng dụng phù hợp.`
        : 'Bản sao lưu dùng phiên bản cấu trúc dữ liệu không được hỗ trợ.';
    }
    case 'archive_changed_since_preflight':
      return 'Tệp ZIP sao lưu đã bị thay đổi sau bước kiểm tra trước (Preflight). Hãy kiểm tra lại tệp trước khi khôi phục.';
    case 'live_store_changed_recheck':
      return 'Dữ liệu trên máy vừa thay đổi (bản nháp, hàng đợi đồng bộ hoặc tệp PDF) sau khi kiểm tra. Hãy kiểm tra lại để xem đối chiếu mới nhất.';
    case 'insufficient_disk_space': {
      const req = Number(parts[1]);
      const avail = Number(parts[2]);
      if (Number.isFinite(req) && Number.isFinite(avail) && req > 0) {
        return `Không đủ dung lượng đĩa trống: cần tối thiểu ${formatBytesVi(req)}, hiện còn ${formatBytesVi(avail)}.`;
      }
      return 'Không đủ dung lượng đĩa trống trên thiết bị để thực hiện thao tác an toàn.';
    }
    case 'pre_restore_backup_failed':
      return 'Không thể tạo hoặc xác minh bản sao lưu bảo hiểm trước khi khôi phục. Dữ liệu hiện tại được giữ nguyên.';
    case 'overwrite_ack_required':
      return 'Kho hiện tại đang có dữ liệu hoặc cần xác nhận ghi đè. Hãy tích ô xác nhận trước khi khôi phục.';
    case 'rescue_copy_failed':
      return 'Không thể sao chép bảo tồn hiện trường dữ liệu bị khóa. Dữ liệu gốc chưa bị thay đổi.';
    case 'rescue_commit_failed':
      return 'Không thể hoàn tất ghi dữ liệu cứu hộ đã kiểm chứng. Bản sao hiện trường vẫn được giữ nguyên.';
    case 'reserved_backup_name':
      return 'Tên hoặc đường dẫn đích nằm trong vùng dữ liệu nội bộ hoặc tiền tố hệ thống được bảo vệ.';
    case 'swap_failed_rolled_back':
      return 'Khôi phục gặp sự cố khi chuyển đổi dữ liệu; hệ thống đã hoàn nguyên đầy đủ về kho ban đầu.';
    case 'rollback_failed_rescue_preserved': {
      const dirName = parts[1]?.trim() || 'rescue';
      return `Cảnh báo nghiêm trọng: Hoàn nguyên sau lỗi thất bại (thư mục bảo tồn: ${dirName}). Ứng dụng đã khóa các thao tác ghi và chuyển sang chế độ Cứu hộ — không tự xóa thư mục tạm.`;
    }
    case 'recovery_required': {
      const reason = parts[1]?.trim() || 'locked';
      const dirName = parts[2]?.trim() || 'none';
      const rescueHint = dirName !== 'none' ? ` — thư mục bảo tồn: ${dirName}` : '';
      return `Kho dữ liệu đang ở chế độ Khóa / Cứu hộ (${reason}${rescueHint}). Vui lòng chọn một bản sao lưu đã xác minh hoặc tệp ZIP ngoài để khôi phục.`;
    }
    case 'book_pdf_missing':
      return 'Không tìm thấy tệp PDF gốc của sách trên thiết bị. Hãy kiểm tra lại hoặc nhập lại tệp PDF.';
    case 'book_pdf_mismatch':
      return 'Tệp PDF trên đĩa không khớp mã SHA-256 của sách trong cơ sở dữ liệu (khác phiên bản hoặc đã bị thay đổi).';
    case 'stale_store_generation':
      return 'Kho dữ liệu vừa chuyển sang thế hệ mới sau khi khôi phục. Vui lòng mở lại sách hoặc tải lại danh sách.';
    default:
      return raw || 'Đã xảy ra lỗi không xác định.';
  }
}
